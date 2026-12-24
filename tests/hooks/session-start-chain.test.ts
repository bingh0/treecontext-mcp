/**
 * The /clear chain (D216) at its edges, against the real session-start
 * hook as a subprocess: a clear mints a new session id, and the packet is
 * built from the session the pid beacon names as the one the clear ends.
 * When no beacon names one, the packet says so — it never claims the
 * session has no checkpoint (the charter scenarios bind the main path in
 * features/journal-reorientation.feature).
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { writeSessionBeacon } from '../../src/session-beacon.js'
import { retireSubagent } from '../../src/persistence/session-registry.js'
import { retireLeg } from '../../src/persistence/leg-registry.js'
import { type CaptureWorld, openCaptureSandbox, runHook, hookJson } from '../journal/capture-harness.js'
import { TS_ROOT } from '../journal/proc.js'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => { while (cleanups.length) await cleanups.pop()!() })

async function world(): Promise<CaptureWorld & { root: string }> {
  const w = { defer: (fn: () => void | Promise<void>) => { cleanups.push(fn) } } as CaptureWorld
  openCaptureSandbox(w)
  mkdirSync(dirname(w.dbPath!), { recursive: true })
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
  cleanups.push(() => store.close())
  w.store = store
  await store.insert('plan: the chapter before the clear; next: its tests', {
    metadata: { next_session: true, _cc_session_id: w.sessionId }, createdAt: Date.now() / 1000 - 600,
  })
  return Object.assign(w, { root: w.sessionId! })
}

function clearAs(w: CaptureWorld, newId: string): string {
  w.sessionId = newId
  const run = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear', transcript_path: join(w.proj!, 't.jsonl') })
  const out = hookJson(run.stdout)?.['hookSpecificOutput'] as Record<string, unknown> | undefined
  return String(out?.['additionalContext'] ?? '')
}

describe('session-start on /clear follows the session chain (D216)', () => {
  it('reads the predecessor named by the pid beacon, across two clears', async () => {
    const w = await world()
    writeSessionBeacon(w.dbPath!, process.pid, w.root, w.proj!, { rewrite: true })
    const first = clearAs(w, `cc-${randomBytes(6).toString('hex')}`)
    expect(first.split('\n')[0]).toMatch(/^Chapter summary, 10 minutes old .*the chapter before the clear/)
    // The second clear's beacon names the first clear's id; the chain
    // still reaches the chapter written two sessions back.
    const second = clearAs(w, `cc-${randomBytes(6).toString('hex')}`)
    expect(second.split('\n')[0]).toMatch(/^Chapter summary, 10 minutes old/)
  })

  it('says it cannot tell which session the clear continues when no beacon names one', async () => {
    const w = await world()
    // No beacon for this process: the startup hook never ran here.
    const packet = clearAs(w, `cc-${randomBytes(6).toString('hex')}`)
    expect(packet).toMatch(/could not tell which session this clear continues/)
    expect(packet).toMatch(/rather than assuming none exist/)
    expect(packet.split('\n').some((l) => l.startsWith('No chapter summary'))).toBe(false)
  })
})

// D395, D396: a self registration's stop moment is declined until beta.5,
// so no writer of the build records one. D637 (beta.5) records a session's
// end on its registration in `ended` and `noticed_at` (session-ends.ts),
// never as a stop moment: these pins stand. Unit 5 had a /clear stop the
// self of the session it continued (stopSelf); that writer is withdrawn,
// and these pin its absence: through the real hooks, and over the source.
describe('a /clear records no stop for the self of the session it continues (D396)', () => {
  const endedOf = (w: CaptureWorld, id: string, agent: string): string | null | undefined => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return (db.prepare('SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ?').get(id, agent) as { ended: string | null } | undefined)?.ended
    } finally { db.close() }
  }
  const row = (w: CaptureWorld, id: string, agent: string): { stopped_at: number | null } | undefined => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return db.prepare('SELECT stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ?').get(id, agent) as { stopped_at: number | null } | undefined
    } finally { db.close() }
  }

  it('the predecessor\'s self keeps stopped_at NULL while the clear carries its live subagent on; a resume leaves it NULL', async () => {
    const w = await world()
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', transcript_path: join(w.proj!, 't.jsonl') })
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'a-helper', agent_type: 'Explore' })
    expect([row(w, w.root, '')?.stopped_at, row(w, w.root, 'a-helper')?.stopped_at]).toEqual([null, null])
    writeSessionBeacon(w.dbPath!, process.pid, w.root, w.proj!, { rewrite: true })
    const next = `cc-${randomBytes(6).toString('hex')}`
    clearAs(w, next)
    // The clear read its predecessor: the predecessor's live subagent is
    // carried to the new session, not settled (D1261, re-ruling D637: the
    // client does not stop an Agent-tool subagent at a /clear).
    expect(endedOf(w, w.root, 'a-helper'), 'a /clear settles no subagent').toBeNull()
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect(db.prepare('SELECT carried_by FROM session_registry WHERE session_id = ? AND agent_id = ?').get(w.root, 'a-helper'), 'the clear did not reach the session it continues').toEqual({ carried_by: next })
    } finally { db.close() }
    // And its self is left as it was, with no stop.
    expect(row(w, w.root, '')).toEqual({ stopped_at: null })
    expect(row(w, next, '')).toEqual({ stopped_at: null })
    w.sessionId = w.root
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'resume', transcript_path: join(w.proj!, 't.jsonl') })
    expect(row(w, w.root, '')).toEqual({ stopped_at: null })
  })

  it('a library retirement named with a self\'s agent id stops no self', async () => {
    const w = await world()
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', transcript_path: join(w.proj!, 't.jsonl') })
    const db = new DatabaseSync(w.dbPath!)
    try {
      expect(retireSubagent(db as never, w.root, '', Date.now() / 1000)).toBe(false)
      expect(retireLeg(db as never, { sessionId: w.root, agentId: '' }, 'retired', Date.now() / 1000)).toBe(false)
    } finally { db.close() }
    expect(row(w, w.root, '')).toEqual({ stopped_at: null })
  })

  it('nothing in src sets stopped_at on a self: every statement that sets it to a moment excludes the self\'s agent id', () => {
    const offenders: string[] = []
    let setters = 0
    for (const file of tsFilesUnder(join(TS_ROOT, 'src'))) {
      for (const sql of sqlLiteralsIn(readFileSync(file, 'utf8'))) {
        const v = stoppedAtVerdict(sql)
        if (v === 'sets-moment') setters++
        if (v === 'self-reachable') offenders.push(`${file}: ${sql.replace(/\s+/g, ' ').slice(0, 160)}`)
      }
    }
    expect(offenders).toEqual([])
    // The guard sees the writers that stop a subagent or a leg (the
    // subagent retirements and retireLeg): it is not looking at nothing.
    expect(setters).toBeGreaterThanOrEqual(3)
    // The wider guard: no line of src names stopped_at outside the
    // allowlist, whatever the way its SQL is built (a concatenation
    // included), and no allowlist entry is left standing for nothing.
    const files = tsFilesUnder(join(TS_ROOT, 'src')).map((f) => ({ file: relative(TS_ROOT, f).split(sep).join('/'), src: readFileSync(f, 'utf8') }))
    expect(stoppedAtUnlisted(files)).toEqual({ unlisted: [], unused: [] })
    const sneaky = [...files, { file: 'src/persistence/session-registry.ts', src: "const q = 'UPDATE session_registry SET ' + 'stopped_at' + ' = ?'" }]
    expect(stoppedAtUnlisted(sneaky).unlisted).toHaveLength(1)
    // And it would see unit 5's withdrawn writer, were it back.
    expect(stoppedAtVerdict("UPDATE session_registry SET stopped_at = ? WHERE session_id = ? AND agent_id = '' AND stopped_at IS NULL")).toBe('self-reachable')
    expect(stoppedAtVerdict('INSERT INTO session_registry (session_id, agent_id, started_at, stopped_at) VALUES (?, \'\', ?, ?)')).toBe('self-reachable')
  })
})

/** Every place in src that names the registry's stopped_at column, by
 *  file and the line's opening text (comments stripped), each with the
 *  reason it may. A new line naming it, SQL built by concatenation
 *  included, fails the guard until it is read and listed here. */
const STOPPED_AT_ALLOWED: Array<{ file: string; line: string; reason: string }> = [
  { file: 'src/persistence/session-registry.ts', line: 'stopped_at REAL,', reason: 'the column\'s definition' },
  { file: 'src/persistence/session-registry.ts', line: 'cwd: string | null; toplevel', reason: 'the row type' },
  { file: 'src/persistence/session-registry.ts', line: 'cwd: r.cwd, toplevel: r.toplevel', reason: 'the row read into the registration' },
  { file: 'src/persistence/session-registry.ts', line: '`INSERT INTO session_registry (session_id, agent_id, agent_type, worktree', reason: 'a registration inserts the column as NULL (checked by the verdict test above)' },
  { file: 'src/persistence/session-registry.ts', line: 'cwd = excluded.cwd, toplevel = excluded.toplevel', reason: 're-registration clears the stop (the resume clear)' },
  { file: 'src/persistence/session-registry.ts', line: 'ON CONFLICT (session_id, agent_id) DO UPDATE SET agent_type', reason: 're-registration of a subagent clears the stop (the resume clear)' },
  { file: 'src/persistence/session-registry.ts', line: '"UPDATE session_registry SET stopped_at = ? WHERE session_id = ? AND agent_id = ? AND agent_id != \'\'', reason: 'the subagent retirement; excludes the self\'s agent id' },
  { file: 'src/persistence/session-registry.ts', line: 'WHERE ${whose} AND agent_id != \'\' AND stopped_at IS NULL AND ended IS NULL${notWorker(db)}${keep}${life}${only}`,', reason: 'the settling of live subagents at a start (D547), now of what the session holds (D966): sets ended, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'session_id: string; agent_id: string; agent_type: string | null; kind?: string | null; started_at: number; stopped_at', reason: 'the row type' },
  { file: 'src/subagent-endings.ts', line: 'kind: r.kind ?? null, startedAt: r.started_at, resumedAt', reason: 'the row read into the evidence' },
  { file: 'src/subagent-endings.ts', line: 'WHERE session_id = ? AND agent_id = ? AND agent_id != \'\' AND stopped_at IS NULL AND ${which}', reason: 'settling one subagent with no stop event: sets ended, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'WHERE workflow_run = ? AND agent_id != \'\' AND stopped_at IS NULL AND ended IS NULL', reason: 'settling a run\'s live lanes: sets ended, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'WHERE workflow_run = ? AND session_id IN (${o.sessions.map(() => \'?\').join(\', \')}) AND agent_id != \'\' AND stopped_at IS NULL AND ended IS NULL', reason: 'settling the earlier launch\'s live lanes at a relaunch (D616): sets ended, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'WHERE workflow_run = ? AND ended = ? AND stopped_at IS NULL', reason: 'undoing a run\'s settling, by its list or session stop, or by an earlier launch\'s result since (D992): a read of stopped_at, sets none' },
  { file: 'src/subagent-endings.ts', line: 'WHERE workflow_run = ? AND agent_id != \'\' AND reply IS NOT NULL AND stopped_at IS NULL AND ended IS NOT NULL', reason: 'releasing the replies a run\'s settled lanes hold at its result (D914): a read of stopped_at, sets none; excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'const r = db.prepare(\'SELECT stopped_at, ended, kind, resumed_at FROM session_registry', reason: 'a read at a subagent\'s start' },
  { file: 'src/subagent-endings.ts', line: '&& r.stopped_at === null && (r.ended ?? null) === null)', reason: 'which lanes may be from before beta.5 (D1781): a read of a row already in hand, sets none' },
  { file: 'src/subagent-endings.ts', line: '? ` OR (stopped_at <= ?', reason: 'which lanes may hold a hand-back made after their own stop (D1360): a read in a WHERE, sets none' },
  { file: 'src/subagent-endings.ts', line: '? ` OR (ended = \'retired\' AND kind = \'subagent\' AND noticed_at IS NULL AND reply IS NULL AND stopped_at <= ?', reason: 'which legs may hold a hand-back made after the first stop that retired them (D1765): a read in a WHERE, sets none' },
  { file: 'src/subagent-endings.ts', line: 'AND ((ended IS NULL AND (stopped_at IS NULL${afterStop}))${legAfterStop})`)', reason: 'the WHERE of the UPDATE that holds a reply for a live subagent, for one sent back after its stop (D1360), or for a leg its own stop retired (D1765), its WHERE split over two lines since D1765; it sets reply and reply_at, never stopped_at; its first line has agent_id != \'\', so it excludes the self\'s agent id' },
  { file: 'src/subagent-endings.ts', line: 'db.prepare("UPDATE session_registry SET stopped_at = ? WHERE session_id = ? AND agent_id = ? AND agent_id != \'\' AND stopped_at = ?', reason: 'the stop after a hand-back moves a subagent\'s own stop to it (D1360): a subagent\'s id, never the self\'s; since D1765 its session may be one found along the /clear chain (handbackRegistrationOf), its agent id still the subagent\'s, and `ended IS NULL` keeps a retired leg\'s first stop (W9)' },
  { file: 'src/subagent-endings.ts', line: 'const r = db.prepare(\'SELECT reply, reply_at, started_at, resumed_at, stopped_at, ended, kind, noticed_at FROM session_registry', reason: 'a read at a subagent\'s stop (D1360), and since D1765 of whether its own stop retired a leg: a SELECT, sets nothing' },
  { file: 'src/subagent-endings.ts', line: '.get(s, ref.agentId) as { reply: string | null; reply_at: number | null; started_at: number; resumed_at: number | null; stopped_at', reason: 'the read\'s type' },
  { file: 'src/subagent-endings.ts', line: 'const after = v.tool === HANDBACK_TOOL_NAME && r.stopped_at !== null', reason: 'whether the hand-back came after the subagent\'s own stop (D1360): a read' },
  { file: 'src/hooks/post-tool-door.ts', line: 'let state: { stopped_at: number | null; ended: string | null; held: number } | undefined', reason: 'the type of a leg\'s state read for its pointer line (D1363)' },
  { file: 'src/hooks/post-tool-door.ts', line: 'state = db.prepare(\'SELECT stopped_at, ended, reply IS NOT NULL AS held FROM session_registry', reason: 'a read of a leg\'s state for its pointer line (D1363)' },
  { file: 'src/hooks/post-tool-door.ts', line: 'if (state !== undefined && state.stopped_at === null && state.ended === null) {', reason: 'a leg not yet stopped is told its row is not written yet (D1363): a read' },
  { file: 'src/hooks/post-tool-door.ts', line: 'const r = db.prepare(\'SELECT reply_at, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ? AND reply IS NOT NULL\')', reason: 'whether a leg its own first stop retired holds a hand-back made after that stop, for its pointer line (D1765): a SELECT, sets nothing' },
  { file: 'src/hooks/post-tool-door.ts', line: '.get(ref.sessionId, ref.agentId) as { reply_at: number | null; stopped_at: number | null }', reason: 'the same read\'s type' },
  { file: 'src/hooks/post-tool-door.ts', line: 'return r !== undefined && r.reply_at !== null && r.stopped_at !== null && r.reply_at >= r.stopped_at', reason: 'the same read, the hand-back\'s moment compared with the stop\'s' },
  { file: 'src/subagent-endings.ts', line: '{ stopped_at: number | null; ended: string | null; kind: string | null; resumed_at: number | null }', reason: 'the read\'s type' },
  { file: 'src/subagent-endings.ts', line: 'if (r.stopped_at === null && r.ended === null) {', reason: 'a live subagent started again changes nothing' },
  { file: 'src/subagent-endings.ts', line: '\'session_id\', \'agent_id\', \'agent_type\', \'kind\', \'started_at\', \'stopped_at\'', reason: 'the columns a store-wide read of the lanes reads (the count line, D556): a read, sets none' },
  { file: 'src/subagent-endings.ts', line: 'const stopped = rows.filter((r) => r.stopped_at !== null && r.stopped_at >= (r.resumed_at', reason: 'which lanes stopped in their latest life, whose summaries the store-wide read reads: a read, sets none' },
  { file: 'src/subagent-endings.ts', line: '`UPDATE session_registry SET stopped_at = NULL, ended = NULL', reason: 'the resume clear of a subagent started again under its id (D608); a subagent\'s id, never the self\'s' },
  { file: 'src/persistence/session-registry.ts', line: '`UPDATE session_registry SET stopped_at = ? WHERE ${whose} AND agent_id != \'\' AND stopped_at IS NULL${notWorker(db)}${keep}${life}${only}`,', reason: 'the retirement of live helpers at a start, of what the session holds (D966); excludes the self\'s agent id' },
  { file: 'src/persistence/session-registry.ts', line: '`SELECT * FROM session_registry WHERE ${held ? heldBySql() : \'session_id = ?\'} AND agent_id != \'\' AND stopped_at IS NULL', reason: 'a registry read of the live subagents a session holds (R-10, D966)' },
  { file: 'src/persistence/session-registry.ts', line: '`SELECT * FROM session_registry WHERE session_id = ? AND agent_id != \'\' AND stopped_at IS NULL${notWorker(db)}', reason: 'a registry read of the live subagents a session started itself, for a launch\'s same-turn loop (N F-8a, D669): sets nothing' },
  { file: 'src/persistence/session-registry.ts', line: 'n += (db.prepare(`UPDATE session_registry SET ${CARRIER_COLUMN} = ? WHERE session_id = ? AND ${CARRIER_COLUMN} = ? AND agent_id != \'\' AND stopped_at IS NULL', reason: 'the replay\'s first hop re-carries live lanes a trigger stamped with the present holder (R-13, D988): sets the carrier, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/persistence/leg-registry.ts', line: 'cwd: string | null; started_at: number; stopped_at', reason: 'the row type' },
  { file: 'src/persistence/leg-registry.ts', line: 'worktree: r.worktree, branch: r.branch, cwd: r.cwd, startedAt', reason: 'the row read into the leg' },
  { file: 'src/persistence/leg-registry.ts', line: '`INSERT INTO session_registry (session_id, agent_id, agent_type, worktree', reason: 'a leg\'s registration inserts the column as NULL (a worker\'s agent id is never the self\'s)' },
  { file: 'src/persistence/leg-registry.ts', line: '`UPDATE session_registry SET stopped_at = NULL', reason: 'the resume clear of a leg' },
  { file: 'src/persistence/leg-registry.ts', line: '`UPDATE session_registry SET stopped_at = ?, ended = ? WHERE session_id = ? AND agent_id = ? AND agent_id != \'\'', reason: 'the leg retirement (a live leg, or one taken for a phantom that its door sets right, D403); excludes the self\'s agent id' },
  { file: 'src/persistence/leg-registry.ts', line: '`SELECT * FROM session_registry WHERE kind = \'worker\'', reason: 'a registry read of live workers' },
  { file: 'src/persistence/leg-registry.ts', line: 'WHERE session_id = ? AND agent_id = ? AND ended IS NULL AND stopped_at IS NULL', reason: 'a registry read of a live leg' },
  { file: 'src/run-export.ts', line: 'worktree: leg.worktree, branch: leg.branch', reason: 'the leg\'s fact written to the export file' },
  { file: 'src/run-export.ts', line: 'startedAt: numOrNull(f[\'started_at\'])', reason: 'the leg\'s fact read back from a claim' },
  { file: 'src/key-lookup.ts', line: 'stopped_at: number | null', reason: 'the reply\'s type' },
  { file: 'src/key-lookup.ts', line: 'stopped_at: g.stoppedAt', reason: 'the leg\'s fact in the reply' },
  { file: 'src/workflow-runs.ts', line: 'AND ((workflow_run IS NULL AND (workflow_wait = 1 OR (stopped_at IS NULL AND ended IS NULL)))', reason: 'a read of the unplaced subagents a run file may place (D669): a SELECT, sets nothing' },
  { file: 'src/workflow-runs.ts', line: 'AND workflow_run IS NULL AND workflow_wait = 1 AND stopped_at IS NOT NULL AND started_at <= ?`,', reason: 'the same read, of the lanes left waiting in a session a branch\'s link moved work from, stopped before the fork started (Neon 2 of the second reading): a SELECT of subagent rows, sets nothing' },
  { file: 'src/workflow-runs.ts', line: 'OR (workflow_run IS NOT NULL AND workflow_placed_by = ? AND stopped_at IS NULL AND ended IS NULL))`,', reason: 'the same read, for the live lanes their start placed by count, which a run file may overrule (unit 4)' },
  { file: 'src/session-ends.ts', line: 'for (const r of db.prepare(`SELECT session_id, agent_id FROM session_registry WHERE ${whose} AND agent_id != \'\' AND stopped_at IS NULL${ended}${kind} AND ${life', reason: 'a read of the live subagents a session holds, its own and those a /clear carried to it (D966)' },
  { file: 'src/session-ends.ts', line: 'for (const r of db.prepare(`SELECT DISTINCT ${holder} AS s FROM session_registry WHERE agent_id != \'\' AND stopped_at IS NULL AND ended IS NULL${kind}`).all() as', reason: 'a read of which sessions hold a live subagent left to settle (D528, D966)' },
  { file: 'src/persistence/session-registry.ts', line: 'const q = db.prepare(`SELECT stopped_at, ${registryHasColumn(db, \'ended\')', reason: 'stoppedRegistrationAlongChain\'s read of a subagent\'s registration along the /clear chain (D1765): a SELECT, sets nothing; the function answers null for the self\'s agent id before it reads' },
  { file: 'src/persistence/session-registry.ts', line: 'type Raw = { stopped_at: number | null; ended: string | null; kind: string | null; noticed_at', reason: 'the same read\'s type' },
  { file: 'src/persistence/session-registry.ts', line: 'return r.stopped_at !== null && ofNoWorkflow && ownStop ? s : null', reason: 'the same read: a registration that stopped by its own stop, of no workflow, is the answer' },
  { file: 'src/persistence/session-registry.ts', line: '"CREATE INDEX IF NOT EXISTS idx_session_registry_live ON session_registry (session_id) WHERE agent_id != \'\' AND stopped_at IS NULL AND ended IS NULL",', reason: 'a partial index over live subagents (migration 050): a read path, sets nothing' },
  { file: 'src/persistence/session-registry.ts', line: '`UPDATE session_registry SET ${CARRIER_COLUMN} = ? WHERE ${heldBySql()} AND agent_id != \'\' AND stopped_at IS NULL${ended}${notWorker(db)}', reason: 'the /clear\'s link stamps the carrier on live subagents (D966): sets the carrier, never stopped_at; excludes the self\'s agent id' },
  { file: 'src/persistence/session-registry.ts', line: 'WHEN NEW.agent_id != \'\' AND NEW.${CARRIER_COLUMN} IS NULL AND COALESCE(NEW.kind, \'\') != \'worker\' AND NEW.stopped_at IS NULL AND NEW.ended IS NULL', reason: 'the condition of the trigger that stamps a late lane\'s carrier (D969): a read of the new row, sets the carrier only' },
  { file: 'src/worker-starts.ts', line: 'const w = db.prepare("SELECT stopped_at, run FROM session_registry WHERE session_id = ? AND agent_id = ?").get(worker, WORKER_AGENT_ID)', reason: 'the field check of a worker\'s starting call (unit 18) reads when the worker stopped; a SELECT of a worker\'s row (agent id `worker`), sets nothing' },
  { file: 'src/worker-starts.ts', line: 'if (!w || w.stopped_at === null || w.stopped_at > c.at) return', reason: 'the same read, compared with the call\'s moment' },
  { file: 'src/worker-starts.ts', line: 'parent_declared: string | null; started_at: number; stopped_at: number | null', reason: 'the row type of a run\'s workers (unit 18)' },
  { file: 'src/worker-starts.ts', line: 'const cols = \'session_id, agent_type, run, run_key, parent_session, parent_declared, started_at, stopped_at', reason: 'the columns a read of a run\'s workers reads (kind `worker`, agent id `worker`): a SELECT, sets nothing' },
  { file: 'src/worker-starts.ts', line: 'startedAt: w.started_at, stoppedAt: w.stopped_at', reason: 'the worker\'s row read into the run\'s reading' },
  { file: 'src/fork-move.ts', line: "const life = new Set(['stopped_at', 'ended', 'noticed_at', 'noticed_by', 'reply', 'reply_at', 'client_error', 'resumed_at'])", reason: 'the columns of a subagent\'s life a merge keeps from the fork\'s row (Neon 6C, its client error and resume moment with it, Neon 11 of the second reading): names only, sets nothing on a self (the merge is of subagent rows, agent_id != \'\')' },
  { file: 'src/fork-move.ts', line: 'const ofRuns = lanesCol && runList.length > 0 ? `workflow_run IN (${inList(runList.length)}) AND stopped_at IS NULL', reason: 'which lanes of a moved run a branch\'s link moves (D904): those not ended by their own stop; a WHERE clause of a SELECT, sets nothing' },
  { file: 'src/fork-move.ts', line: 'const liveTool = `${lanesCol ? \'workflow_run IS NULL AND \' : \'\'}stopped_at IS NULL', reason: 'which live subagents of the Agent tool a branch\'s link moves (D904): a WHERE clause of a SELECT, sets nothing' },
]

/** Lines of a file's code (comments stripped) that name stopped_at. */
function stoppedAtLinesIn(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
  return code.split('\n').map((l) => l.trim()).filter((l) => /\bstopped_at\b/.test(l))
}

/** The lines naming stopped_at that no allowlist entry covers; and the
 *  entries no line used. */
function stoppedAtUnlisted(files: Array<{ file: string; src: string }>): { unlisted: string[]; unused: string[] } {
  const used = new Set<number>()
  const unlisted: string[] = []
  for (const { file, src } of files) {
    for (const line of stoppedAtLinesIn(src)) {
      const i = STOPPED_AT_ALLOWED.findIndex((a) => a.file === file && line.startsWith(a.line))
      if (i === -1) unlisted.push(`${file}: ${line.slice(0, 160)}`)
      else used.add(i)
    }
  }
  return { unlisted, unused: STOPPED_AT_ALLOWED.filter((_, i) => !used.has(i)).map((a) => `${a.file}: ${a.line}`) }
}

function tsFilesUnder(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...tsFilesUnder(p))
    else if (e.name.endsWith('.ts')) out.push(p)
  }
  return out
}

/** The string and template literals of a source file that write the
 *  registry's stopped_at column (an UPDATE or an INSERT naming it). */
function sqlLiteralsIn(src: string): string[] {
  // Comments first, so a backtick or an apostrophe in prose cannot pair
  // with a literal's.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
  return [...code.matchAll(/`[^`]*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g)]
    .map((m) => m[0].slice(1, -1))
    .filter((s) => /\bstopped_at\b/.test(s) && /^\s*(UPDATE|INSERT)\b/i.test(s))
}

/** How a statement writes stopped_at: only to NULL, to a moment on rows
 *  that can never be a self's (its WHERE excludes agent id ''), or to a
 *  moment a self's row can receive. */
function stoppedAtVerdict(sql: string): 'null-only' | 'sets-moment' | 'self-reachable' {
  const flat = sql.replace(/\s+/g, ' ')
  if (/^\s*INSERT\b/i.test(flat)) {
    const cols = /\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i.exec(flat)
    if (!cols) return 'self-reachable'
    const names = cols[1]!.split(',').map((c) => c.trim())
    const values = cols[2]!.split(',').map((c) => c.trim())
    const at = names.indexOf('stopped_at')
    const insertNull = at >= 0 && values[at]?.toUpperCase() === 'NULL'
    const conflict = /ON CONFLICT[\s\S]*\bstopped_at\s*=\s*(\S+)/i.exec(flat)?.[1]
    return insertNull && (conflict === undefined || /^NULL\b/i.test(conflict)) ? 'null-only' : 'self-reachable'
  }
  const w = flat.search(/\bWHERE\b/i)
  const setPart = w === -1 ? flat : flat.slice(0, w)
  const where = w === -1 ? '' : flat.slice(w)
  const assigns = [...setPart.matchAll(/\bstopped_at\s*=\s*([^,\s]+)/gi)].map((m) => m[1]!)
  if (assigns.every((v) => /^NULL$/i.test(v))) return 'null-only'
  return /\bagent_id\s*!=\s*''/.test(where) ? 'sets-moment' : 'self-reachable'
}
