/**
 * The journal when its store cannot be written (D563, D564, D565, D588),
 * beside the charter's scenarios (journal-workflow-continuity, unit 9):
 * what tells an outage from a busy store, what an outage drops and how the
 * line says so, what the next session is told, each outage kept apart, the
 * session's mark let go, and the store making room. The client's events are
 * the recordings' (2.1.328), fired through the real hooks; the condition is
 * made by the test as the comment of each says.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { nodeTsArgs } from './helpers/cli-spawn.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { resolveDbPath, HOOK_DB_TIMEOUT_MS } from '../src/hooks/shared.js'
import { claimHookGaps, gapLedgerPaths, recordHookGap } from '../src/hooks/gap-ledger.js'
import { admitByWrite, admissionRefusal, refusedAtAdmission, takeAdmissionRefusal } from '../src/hooks/admission.js'
import { readTicket, mintTicket } from '../src/ticket.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { recordedSession, replayRecordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf } from './journal/standins.js'
import { DOOR_EVENT_KIND, DOOR_REPLAY_REPORT_KEY, heldEventOfLine, markSessionOutage, markSessionWaiting, readPendingLines } from '../src/persistence/held-events.js'
import { noteOutage, downDuring, LATE_RUN_KEY_PREFIX } from '../src/persistence/outage.js'
import { UNAVAILABLE_RESULT_LINE } from '../src/hooks/workflow-result.js'
import { mcpOver, parseTool } from './journal/world.js'
import { runHook } from './journal/capture-harness.js'
import { workflowRunOfTranscriptPath } from '../src/workflow-runs.js'
import {
  openWorkflow, fire, lockWrites, unlock, drain, wiredLines, contextOf, rowsOf, runCalls, tombstonesOf, autoEntries,
  type WorkflowOutageWorld,
} from './journal/steps/journal-workflow-outage.steps.js'
import { homeEnv } from './helpers/home.js'
import { itPosix } from './helpers/platform.js'

const defers: Array<() => unknown> = []
// The cleanup kills a child that holds the store's lock and closes the store; on a
// loaded Windows runner it passed vitest's default 10 s hook limit twice running
// (matrix 47176806567), at well under 1 s on Linux. A load-timing limit (D1713), not a fault.
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() }, 60_000)
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })

const LONG = 180_000

/** The session's events kept waiting beside the store, with why. */
const waiting = (w: WorkflowOutageWorld): Array<{ hook: string; outage: string | undefined }> =>
  readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND).map((e) => ({ hook: e.door!.hook, outage: e.door!.outage }))

/** A workflow session's start, its prompt and its first calls, written:
 *  the store exists and holds the session. */
async function started(w: WorkflowOutageWorld, subagents: number): Promise<number> {
  const wo = await openWorkflow(w, subagents)
  const pre = wiredLines(wo, 0, wo.outageFrom)
  fire(w, pre.slice(0, 2))
  return pre[2]!
}

describe('what tells an outage from a store that takes writes (D564: "locked or unreadable"): the event\'s own write (hooks/admission.ts)', () => {
  it('a store that takes the call\'s row: it is staged, nothing waits, and the hook writes nothing of its own beside it', async () => {
    const w = world()
    const line = await started(w, 1)
    const staged = Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
    fire(w, [line])
    expect(waiting(w)).toEqual([])
    expect(Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged + 1)
  }, LONG)

  it('#58: a store with room for the prompt\'s short row and no more takes it: no false outage, nothing waits', async () => {
    const root = mkdtempSync(join(tmpdir(), 'outage-room-'))
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    try {
      const path = resolveDbPath(root)
      mkdirSync(dirname(path), { recursive: true })
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true })
      await s.close()
      // Every connection the hook opens may grow the file by two pages: room
      // for a short row, none for a write larger than a page.
      const prepare = DatabaseSync.prototype.prepare
      vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
        if (/^\s*INSERT/i.test(sql)) {
          const pages = Number((prepare.call(this, 'PRAGMA page_count').get() as { page_count: number }).page_count)
          this.exec(`PRAGMA max_page_count = ${pages + 2}`)
        }
        return prepare.call(this, sql)
      })
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: prompt } = await import('../src/hooks/user-prompt-submit.js')
      await prompt({ hook_event_name: 'UserPromptSubmit', session_id: 'S1', cwd: root, prompt: 'ok' })
      vi.restoreAllMocks()
      expect(readPendingLines(path)).toEqual([])
      expect(rowsOf(path, "SELECT CAST(content AS TEXT) AS c FROM staging WHERE role = 'user'")).toEqual([{ c: 'ok' }])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  }, LONG)

  it('#15: a lock taken as the call\'s row is written keeps the whole call beside the store, its 30,000-character result with it, and no gap', async () => {
    const root = mkdtempSync(join(tmpdir(), 'outage-lock-'))
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    const path = resolveDbPath(root)
    mkdirSync(dirname(path), { recursive: true })
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true })
    await s.close()
    const other = new DatabaseSync(path)
    try {
      const e = recordedSession('2.1.319', 'repo-reading-and-long-output.ndjson')
        .find((x) => x['tool_use_id'] === 'toolu_01KWsBjqjekfAv6vNyUA8d58' && x['hook_event_name'] === 'PostToolUse')!
      expect(JSON.stringify(e['tool_response']).length).toBeGreaterThan(30000)
      const prepare = DatabaseSync.prototype.prepare
      let locked = false
      vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
        if (!locked && /INSERT INTO staging/.test(sql)) { other.exec('BEGIN IMMEDIATE'); locked = true }
        return prepare.call(this, sql)
      })
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: post } = await import('../src/hooks/post-tool-use.js')
      const entered = Date.now() / 1000
      await post({ ...e, session_id: 'S1', cwd: root })
      const left = Date.now() / 1000
      vi.restoreAllMocks()
      expect(locked).toBe(true)
      other.exec('COMMIT')
      const held = readPendingLines(path).map(heldEventOfLine)
      expect(held.map((h) => ({ hook: h.door?.hook, outage: h.door?.outage }))).toEqual([{ hook: 'post-tool-use', outage: expect.stringMatching(/locked/i) }])
      expect((JSON.parse(held[0]!.payload) as Record<string, unknown>)['tool_response']).toEqual(e['tool_response'])
      // Its moment is the hook's entry, before the wait on the lock, never
      // a moment read again after it.
      expect(left - entered).toBeGreaterThan(1)
      expect(held[0]!.receivedAt).toBeGreaterThanOrEqual(entered - 0.01)
      expect(held[0]!.receivedAt).toBeLessThan(entered + 0.5)
      expect(gapLedgerPaths(path).some((p) => existsSync(p))).toBe(false)
      expect(rowsOf(path, 'SELECT COUNT(*) AS n FROM staging')).toEqual([{ n: 0 }])
      await drain(path)
      expect(rowsOf(path, "SELECT source_label AS label FROM nodes WHERE session_key = 'S1'")).toEqual([{ label: 'auto-capture' }])
    } finally {
      vi.restoreAllMocks()
      try { other.close() } catch { /* closed */ }
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  }, LONG)

  it('a stop whose row landed, then a lock before its background-task list: the stop is not kept again, one assistant row after the drain', async () => {
    const root = mkdtempSync(join(tmpdir(), 'outage-landed-'))
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    const path = resolveDbPath(root)
    mkdirSync(dirname(path), { recursive: true })
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true })
    await s.close()
    const other = new DatabaseSync(path)
    try {
      const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
      const e = events.find((x) => x['hook_event_name'] === 'Stop' && x['last_assistant_message'] !== 'DONE')!
      // The session's workflow launch, open, recorded by the hook's door
      // half (its captured row is not this test's): a list with no open
      // launch of its session takes no write lock at all (D1100).
      const launch = events.find((x) => x['hook_event_name'] === 'PostToolUse' && x['tool_name'] === 'Workflow')!
      const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
      await handlePostToolUse({ ...launch, session_id: 'S1', cwd: root }, 'door')
      expect(rowsOf(path, 'SELECT COUNT(*) AS n FROM workflow_launches WHERE ended_at IS NULL')).toEqual([{ n: 1 }])
      const prepare = DatabaseSync.prototype.prepare
      let locked = false
      vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
        // The list's first read, before its write transaction takes the
        // lock (workflow-runs.ts noteListedTasks, #43): the lock is met there.
        if (!locked && /SELECT DISTINCT run FROM workflow_launches/.test(sql)) { other.exec('BEGIN IMMEDIATE'); locked = true }
        return prepare.call(this, sql)
      })
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: stop } = await import('../src/hooks/stop.js')
      await stop({ ...e, session_id: 'S1', cwd: root, transcript_path: join(root, 'none.jsonl') })
      vi.restoreAllMocks()
      expect(locked).toBe(true)
      other.exec('COMMIT')
      expect(readPendingLines(path)).toEqual([])
      expect(rowsOf(path, "SELECT COUNT(*) AS n FROM staging WHERE role = 'assistant'")).toEqual([{ n: 1 }])
      await drain(path)
      expect(rowsOf(path, "SELECT COUNT(*) AS n FROM nodes WHERE session_key = 'S1' AND json_extract(metadata_json, '$.role') = 'assistant'")).toEqual([{ n: 1 }])
      expect(readPendingLines(path)).toEqual([])
    } finally {
      vi.restoreAllMocks()
      try { other.close() } catch { /* closed */ }
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  }, LONG)

  for (const [what, make, refusal] of [
    ['locked by a second process', async (w: WorkflowOutageWorld) => { await lockWrites(w) }, /locked/i],
    ['read-only (chmod 0444)', (w: WorkflowOutageWorld) => { chmodSync(w.dbPath!, 0o444); defers.push(() => chmodSync(w.dbPath!, 0o600)) }, /readonly/i],
    // On Windows chmod sets only the read-only attribute, so a store chmod 000 is a read-only one there.
    ['unopenable (chmod 000)', (w: WorkflowOutageWorld) => { chmodSync(w.dbPath!, 0o000); defers.push(() => chmodSync(w.dbPath!, 0o600)) }, process.platform === 'win32' ? /readonly/i : /unable to open/i],
  ] as const) {
    it(`through a hook: the main agent's call met by a store ${what} waits whole beside it, marked with the outage, and is not staged`, async () => {
      const w = world()
      const line = await started(w, 1)
      const staged = Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
      await make(w)
      const [f] = fire(w, [line])
      expect(f!.event).toBe('PostToolUse')
      await unlock(w)
      chmodSync(w.dbPath!, 0o600)
      expect(waiting(w)).toEqual([{ hook: 'post-tool-use', outage: expect.stringMatching(refusal) }])
      expect(Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged)
    }, LONG)
  }
})

/** A preload that lets a hook's first statement matching a pattern land
 *  and then takes the store's write lock on a second connection, held till
 *  the hook exits (tests/helpers/lock-after-sql.mjs). */
const LOCK_AFTER_SQL = new URL('./helpers/lock-after-sql.mjs', import.meta.url).href
const lockAfter = (w: WorkflowOutageWorld, sql: RegExp): Record<string, string> => {
  const mark = join(w.home!, `lock-mark-${Math.random().toString(36).slice(2)}`)
  return { NODE_OPTIONS: `--import=${LOCK_AFTER_SQL}`, TC_LOCK_AFTER_SQL: sql.source, TC_LOCK_DB: w.dbPath!, TC_LOCK_MARK: mark }
}
const lockTaken = (env: Record<string, string>): boolean => existsSync(env['TC_LOCK_MARK']!)

/** What a subagent's events came to in the store, its moments named by
 *  which of its own they equal (its start, its stop), so two worlds fired
 *  at different times compare: its registration, its lane's rows, the
 *  store's gaps, the events still waiting. */
function laneOutcome(w: WorkflowOutageWorld, agent: string): Record<string, unknown> {
  const [reg] = rowsOf(w.dbPath!, 'SELECT * FROM session_registry WHERE agent_id = ?', agent)
  expect(reg, `a registration of ${agent}`).toBeDefined()
  const regs = rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ?', agent)[0]!['n']
  const moments: Array<[string, unknown]> = [['start', reg!['started_at']], ['stop', reg!['stopped_at']], ['resume', reg!['resumed_at']]]
  const named = (v: unknown): unknown => {
    // A moment a row's text names (the mark of a resume says when).
    if (typeof v === 'string') return moments.reduce((t, [name, m]) => (typeof m === 'number' ? t.split(new Date(m * 1000).toISOString()).join(`<${name}>`) : t), v)
    if (typeof v !== 'number') return v
    return moments.find(([, m]) => typeof m === 'number' && Math.abs(m - v) < 1e-6)?.[0] ?? 'another moment'
  }
  const registry = Object.fromEntries(Object.entries(reg!).map(([k, v]) => [k, /_at$|restamp/.test(k) ? named(v) : v]))
  const rows = rowsOf(w.dbPath!, `SELECT content, created_at, json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.role') AS role,
      json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, source_label AS label
      FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, agent).map((r) => ({ ...r, content: named(decodeContent(r['content'] as never)), created_at: named(r['created_at']) }))
  const outcome = {
    regs, registry, rows,
    gaps: rowsOf(w.dbPath!, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").map((r) => ({ content: decodeContent(r['content'] as never) })),
    pending: readPendingLines(w.dbPath!),
  }
  // The world's own directories, session and node ids named as such.
  // A path as JSON spells it: on Windows each backslash is escaped.
  const inJson = (path: string): string => JSON.stringify(path).slice(1, -1)
  return JSON.parse(JSON.stringify(outcome).split(inJson(w.proj!)).join('<project>').split(inJson(w.home!)).join('<home>').split(inJson(w.sessionId!)).join('<session>')
    .replace(/\b[0-9a-f]{32}\b/g, '<node>')) as Record<string, unknown>
}

describe('admission counts only the event\'s own row: a hook\'s bookkeeping ahead of it that landed is replayed to the same store (D912, the coordinator\'s decision under D564)', () => {
  it('a named-type subagent\'s stop (line 20): its placement by its transcript path lands (D669), then a lock refuses its summary: the whole stop waits, and the drain comes to what the unrefused stop came to', async () => {
    const control = world()
    const wc = await openWorkflow(control, 2)
    const agent = wc.agents[0]!
    expect(wc.events[20]!['hook_event_name']).toBe('SubagentStop')
    fire(control, wiredLines(wc, 0, 21))
    await drain(control.dbPath!)

    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 20))
    const env = lockAfter(w, /^\s*UPDATE session_registry SET workflow_run = \?, workflow_wait = NULL, workflow_placed_by/)
    fire(w, [20], { env })
    expect(lockTaken(env), 'the placement landed before the lock').toBe(true)
    // the placement is in the store; the stop is not, and waits whole
    expect(rowsOf(w.dbPath!, 'SELECT workflow_run, stopped_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: wo.run, stopped_at: null }])
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    expect(gapLedgerPaths(w.dbPath!).some((p) => existsSync(p))).toBe(false)
    const held = readPendingLines(w.dbPath!).map(heldEventOfLine)[0]!
    // placed at the stop's one moment, the one its held line keeps
    expect(rowsOf(w.dbPath!, 'SELECT workflow_restamp FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_restamp: held.receivedAt }])
    await drain(w.dbPath!)

    const got = laneOutcome(w, agent)
    expect(got).toEqual(laneOutcome(control, agent))
    // placed once, stopped once, at the stop's one moment
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped_at: held.receivedAt }])
    const summaries = (got['rows'] as Array<{ kind: string; content: string }>).filter((r) => r.kind === 'subagent-summary')
    expect(summaries).toHaveLength(1)
  }, LONG)

  it('a default workflow subagent\'s start (line 11): its registration lands, then a lock refuses its placement in the run: the whole start waits, is told its one line, and the drain and the rest of the session come to what the unrefused start came to', async () => {
    const control = world()
    const wc = await openWorkflow(control, 1)
    const agent = wc.agents[0]!
    expect(wc.events[11]!['hook_event_name']).toBe('SubagentStart')
    const said = fire(control, wiredLines(wc, 0, 12)).at(-1)!.stdout
    await drain(control.dbPath!)
    fire(control, wiredLines(wc, 12, 19))
    await drain(control.dbPath!)

    const w = world()
    const wo = await openWorkflow(w, 1)
    fire(w, wiredLines(wo, 0, 11))
    const env = lockAfter(w, /^\s*INSERT INTO session_registry/)
    const [start] = fire(w, [11], { env })
    expect(lockTaken(env), 'the registration landed before the lock').toBe(true)
    expect(rowsOf(w.dbPath!, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: null }])
    expect(waiting(w)).toEqual([{ hook: 'subagent-start', outage: expect.stringMatching(/locked/i) }])
    expect(gapLedgerPaths(w.dbPath!).some((p) => existsSync(p))).toBe(false)
    expect(start!.stdout).toBe(said)
    const held = readPendingLines(w.dbPath!).map(heldEventOfLine)[0]!
    expect(rowsOf(w.dbPath!, 'SELECT started_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ started_at: held.receivedAt }])
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: wo.run }])
    fire(w, wiredLines(wo, 12, 19))
    await drain(w.dbPath!)
    expect(laneOutcome(w, agent)).toEqual(laneOutcome(control, agent))
  }, LONG)

  it('a subagent started again under its id (agent-tool-resumed-subagent, its second start): the resume lands on its registration, then a lock refuses the mark of the point: the whole start waits, and the drain writes the one mark at the start\'s moment', async () => {
    const events = recordedSession('2.1.327', 'agent-tool-resumed-subagent.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    expect(starts).toHaveLength(2)
    const agent = String(events[starts[1]!]!['agent_id'])
    const control = world()
    await openCaptureWorld(control)
    replayRecordedSession(control, events, { lines: (l) => l <= starts[1]! })
    await drain(control.dbPath!)
    replayRecordedSession(control, events, { lines: (l) => l > starts[1]! })
    await drain(control.dbPath!)

    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < starts[1]! })
    const env = lockAfter(w, /^\s*UPDATE session_registry SET stopped_at = NULL, ended = NULL/)
    replayRecordedSession(w, events, { lines: (l) => l === starts[1]!, env })
    expect(lockTaken(env), 'the resume landed before the lock').toBe(true)
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-resumed'")).toEqual([{ n: 0 }])
    const pending = readPendingLines(w.dbPath!).map(heldEventOfLine)
    expect(pending.map((e) => e.door?.hook)).toEqual(['subagent-start'])
    expect(gapLedgerPaths(w.dbPath!).some((p) => existsSync(p))).toBe(false)
    expect(rowsOf(w.dbPath!, 'SELECT resumed_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ resumed_at: pending[0]!.receivedAt }])
    await drain(w.dbPath!)
    replayRecordedSession(w, events, { lines: (l) => l > starts[1]! })
    await drain(w.dbPath!)
    const got = laneOutcome(w, agent)
    expect(got).toEqual(laneOutcome(control, agent))
    expect((got['rows'] as Array<{ created_at: unknown; content: string }>).filter((r) => r.created_at === 'resume')).toHaveLength(1)
  }, LONG)

  /** A leg of the hooks door (D305): its role's brief in effect, its start
   *  through the real hook (its key inferred), a checkpoint under its key
   *  since, by it, whose insert's echo is staged as its PostToolUse stages
   *  one: its stop settles its key from that echo (D320) before its return. */
  async function legWorld(shape: 'plain' | 'ambiguous' | 'owed' = 'plain'): Promise<WorkflowOutageWorld> {
    const w = world()
    await openCaptureWorld(w)
    // ambiguous: two briefs of its role on two runs, so it starts with no run
    // of its own until its write settles one (D320); owed: its write under
    // the key is no checkpoint, so its stop owes its one send-back (D279).
    const [run, key] = shape === 'ambiguous' ? ['r2', 'k2'] : ['r1', 'k']
    await w.store!.writeBrief('wire the submit', { run: shape === 'ambiguous' ? 'r1' : 'r1', key: shape === 'ambiguous' ? 'k1' : 'k', role: 'builder', checkpointer: 'builder', by: 'harness' })
    if (shape === 'ambiguous') await w.store!.writeBrief('wire the search', { run: 'r2', key: 'k2', role: 'builder', checkpointer: 'builder', by: 'harness' })
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'a-builder', agent_type: 'builder' })
    expect(rowsOf(w.dbPath!, "SELECT key_src, run FROM session_registry WHERE agent_id = 'a-builder'")).toEqual([shape === 'ambiguous' ? { key_src: 'ambiguous', run: null } : { key_src: 'inferred', run: 'r1' }])
    const cp = shape === 'owed'
      ? await w.store!.insert('a note under the key, no checkpoint', { metadata: { run, key } })
      : await w.store!.writeCheckpoint('state: the submit is wired', { run, key, declared: { role: 'builder' } })
    const reply = JSON.stringify([{ type: 'text', text: JSON.stringify({ node_id: cp.nodeId, deduplicated: false }, null, 2) }])
    w.store!.store.insertStaging({
      sessionId: w.sessionId!, role: 'assistant', toolName: 'mcp__treecontext__treecontext_insert', timestamp: Date.now() / 1000,
      content: `Tool: mcp__treecontext__treecontext_insert\nInput:\n{}\nOutput:\n${reply}`, agentId: 'a-builder', agentType: 'builder',
    })
    return w
  }
  const runOpens = (w: WorkflowOutageWorld): unknown[] => rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' ORDER BY run")
  const LEG_REPORT = `The submit is wired. ${'Each step of it checked against the brief. '.repeat(60)}`

  it('a leg\'s stop: its key settled from its staged echo lands, then a lock refuses its return: the whole stop waits, and the drain comes to what the unrefused stop came to, the report whole', async () => {
    expect(LEG_REPORT.length).toBeGreaterThan(2000)
    const stop = { hook_event_name: 'SubagentStop', agent_id: 'a-builder', agent_type: 'builder', stop_hook_active: false, last_assistant_message: LEG_REPORT }
    const control = await legWorld()
    expect(runHook(control, 'subagent-stop', stop).stdout).toBe('')
    await drain(control.dbPath!)

    const w = await legWorld()
    const env = lockAfter(w, /^\s*UPDATE session_registry SET run = \?, run_key = \?, key_src = 'own'/)
    expect(runHook(w, 'subagent-stop', stop, env).stdout).toBe('')
    expect(lockTaken(env), 'the key was settled before the lock').toBe(true)
    expect(rowsOf(w.dbPath!, "SELECT key_src, stopped_at FROM session_registry WHERE agent_id = 'a-builder'")).toEqual([{ key_src: 'own', stopped_at: null }])
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    expect(gapLedgerPaths(w.dbPath!).some((p) => existsSync(p))).toBe(false)
    const held = readPendingLines(w.dbPath!).map(heldEventOfLine)[0]!
    await drain(w.dbPath!)

    const got = laneOutcome(w, 'a-builder')
    expect(got).toEqual(laneOutcome(control, 'a-builder'))
    expect(rowsOf(w.dbPath!, "SELECT stopped_at FROM session_registry WHERE agent_id = 'a-builder'")).toEqual([{ stopped_at: held.receivedAt }])
    const summaries = (got['rows'] as Array<{ kind: string; content: string }>).filter((r) => r.kind === 'subagent-summary')
    expect(summaries.map((r) => r.content)).toEqual([LEG_REPORT])
  }, LONG)

  it('a leg with no run of its own (its key ambiguous across runs) settles the run at its stop, then a lock refuses the run\'s open: the whole stop waits, and the drain opens the run (D302) as the unrefused stop did', async () => {
    const stop = { hook_event_name: 'SubagentStop', agent_id: 'a-builder', agent_type: 'builder', stop_hook_active: false, last_assistant_message: LEG_REPORT }
    const control = await legWorld('ambiguous')
    expect(runHook(control, 'subagent-stop', stop).stdout).toBe('')
    await drain(control.dbPath!)
    expect(runOpens(control)).toEqual([{ run: 'r2' }])

    const w = await legWorld('ambiguous')
    const env = lockAfter(w, /^\s*UPDATE session_registry SET run = \?, run_key = \?, key_src = 'own'/)
    expect(runHook(w, 'subagent-stop', stop, env).stdout).toBe('')
    expect(lockTaken(env), 'the key was settled before the lock').toBe(true)
    expect(runOpens(w)).toEqual([])
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    await drain(w.dbPath!)
    expect(runOpens(w)).toEqual(runOpens(control))
    expect(laneOutcome(w, 'a-builder')).toEqual(laneOutcome(control, 'a-builder'))
  }, LONG)

  it('a leg owed its send-back, its key settled, then a lock refuses the send-back: the whole stop waits; the replay retires it with its report whole and records one gap saying the send-back was owed and not made because the stop was replayed late', async () => {
    const stop = { hook_event_name: 'SubagentStop', agent_id: 'a-builder', agent_type: 'builder', stop_hook_active: false, last_assistant_message: LEG_REPORT }
    const w = await legWorld('owed')
    const env = lockAfter(w, /^\s*UPDATE session_registry SET run = \?, run_key = \?, key_src = 'own'/)
    expect(runHook(w, 'subagent-stop', stop, env).stdout).toBe('')
    expect(lockTaken(env), 'the key was settled before the lock').toBe(true)
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(rowsOf(w.dbPath!, "SELECT stopped_at IS NOT NULL AS stopped, send_backs FROM session_registry WHERE agent_id = 'a-builder'")).toEqual([{ stopped: 1, send_backs: 0 }])
    const got = laneOutcome(w, 'a-builder')
    expect((got['rows'] as Array<{ kind: string; content: string }>).filter((r) => r.kind === 'subagent-summary').map((r) => r.content)).toEqual([LEG_REPORT])
    const gaps = got['gaps'] as Array<{ content: string }>
    expect(gaps).toHaveLength(1)
    expect(gaps[0]!.content).toContain('owed its one send-back')
    expect(gaps[0]!.content).toContain('waited beside the store')
  }, LONG)

  it('a worker\'s stop owed its send-back, with no turn text: a lock refusing the send-back after the journal\'s open is a gap of it, never a stop kept whole whose replay could not send it back', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('BRIEF', { run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder', by: 'harness' })
    w.store!.startWorker({ reading: readTicket(mintTicket({ run: 'r1', key: 'k', role: 'builder', parent: { id: 'p1' } })), prompt: 'go', sessionId: 'cc-worker', host: hostname() })
    const env = lockAfter(w, /^\s*INSERT OR REPLACE INTO schema_meta/)
    const r = runHook(w, 'stop', { hook_event_name: 'Stop', session_id: 'cc-worker', stop_hook_active: false, transcript_path: join(w.home!, 'none.jsonl') }, env)
    expect(lockTaken(env), 'the journal was opened before the lock').toBe(true)
    expect(r.stdout).toBe('')
    expect(waiting(w)).toEqual([])
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.hook, g.lost])).toEqual([['stop', expect.stringContaining('was owed its one send-back')]])
  }, LONG)
})

describe('R-2 (live): a plain subagent\'s stop with no report met by a lock outage', () => {
  it('no report: the stop is kept whole beside the store, no gap, and the drain records it, the subagent no longer live', async () => {
    const w = world()
    await openWorkflow(w, 1)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'anoreportlive', agent_type: 'general-purpose' })
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM session_registry WHERE agent_id = 'anoreportlive'")).toHaveLength(1)
    await lockWrites(w)
    runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'anoreportlive', agent_type: 'general-purpose', last_assistant_message: '', stop_hook_active: false })
    await unlock(w)
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    expect(gapLedgerPaths(w.dbPath!).some((p) => existsSync(p))).toBe(false)
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, "SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = 'anoreportlive'")).toEqual([{ stopped: 1 }])
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, LONG)
})

describe('R-2 (live): a no-report stop whose retirement the store refuses for a reason that is no outage', () => {
  it('no report: the refusal of the stop\'s retirement is a gap with the retire-only words, never a silent log line (D564)', async () => {
    const w = world()
    await openWorkflow(w, 1)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'anoreportrefused', agent_type: 'general-purpose' })
    const db = new DatabaseSync(w.dbPath!)
    try {
      db.exec("CREATE TRIGGER no_retire BEFORE UPDATE OF stopped_at ON session_registry WHEN NEW.agent_id = 'anoreportrefused' AND NEW.stopped_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END")
    } finally { db.close() }
    runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'anoreportrefused', agent_type: 'general-purpose', last_assistant_message: '', stop_hook_active: false })
    expect(waiting(w)).toEqual([])
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.hook, g.lost])).toEqual([
      ['subagent-stop', 'It stopped with no report, and its stop was not recorded, so it reads as live until its session next starts.'],
    ])
  }, LONG)
})

/** A recorded line fired through the installed hook with a lock taken
 *  right after its staged row landed, held till the hook exits; the hook's
 *  wall time. */
const firedAfterRow = (w: CaptureWorld, events: Array<Record<string, unknown>>, line: number): number => {
  const env = lockAfter(w as WorkflowOutageWorld, /^\s*INSERT INTO staging/)
  const t0 = Date.now()
  replayRecordedSession(w, events, { lines: (l) => l === line, env })
  const ms = Date.now() - t0
  expect(lockTaken(env), 'the row landed before the lock').toBe(true)
  return ms
}

describe('R-3: a lock met after the event\'s own row landed: each later open takes what is left of the hook\'s budget, and a registry note it loses is a gap', () => {
  it('R-3: the Agent tool\'s return (2.1.328 agent-tool-turn-limit-6, line 23): the unwait and the settlement it could not note are two gaps, and the hook ends within one budget', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson')
    expect(events[23]!['tool_name']).toBe('Agent')
    const agent = String((events[23]!['tool_response'] as Record<string, unknown>)['agentId'])
    replayRecordedSession(w, events, { lines: (l) => l < 23 })
    const ms = firedAfterRow(w, events, 23)
    expect(ms, `the hook took ${ms} ms`).toBeLessThan(HOOK_DB_TIMEOUT_MS + 3500)
    expect(waiting(w as WorkflowOutageWorld)).toEqual([])
    const gaps = claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.hook, g.lost])
    expect(gaps).toEqual([
      ['post-tool-use', `The subagent ${agent} the Agent tool's result names was not marked as the Agent tool's, so it may still read as waiting for a workflow's run.`],
      ['post-tool-use', `The subagent ${agent} the Agent tool ran was not settled at its return, so it reads as live until its session next starts.`],
    ])
  }, LONG)

  it('R-3: a subagent\'s structured reply (2.1.327 workflow-subagent-endings, line 20): the registration note it could not keep is one gap, with the reply\'s own words', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
    expect(events[20]!['tool_name']).toBe('StructuredOutput')
    replayRecordedSession(w, events, { lines: (l) => l < 20 })
    firedAfterRow(w, events, 20)
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.hook, g.lost])).toEqual([
      ['post-tool-use', 'The reply it gave through its StructuredOutput call was not kept on its registration, so its stop has no reply to write as its summary; the call\'s own row holds it.'],
    ])
  }, LONG)

  it('R-3: a worker\'s starting call (2.1.330 workflow-1-subagent-1-worker, line 18): the note on its registration it could not keep is one gap', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.330', 'workflow-1-subagent-1-worker.ndjson')
    expect(events[18]!['tool_name']).toBe('Bash')
    replayRecordedSession(w, events, { lines: (l) => l < 18 })
    firedAfterRow(w, events, 18)
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.hook, g.lost])).toEqual([
      ['post-tool-use', 'Its Bash call that started a headless worker was not noted on its registration, so the worker is not tied to the call that started it.'],
    ])
  }, LONG)

  it('R-3: a workflow\'s launch (2.1.328 workflow-1-subagent-1-call, line 10): its field check and its run\'s open share one budget, and the launch it could not record waits beside the store', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    expect(events[10]!['tool_name']).toBe('Workflow')
    replayRecordedSession(w, events, { lines: (l) => l < 10 })
    const ms = firedAfterRow(w, events, 10)
    expect(ms, `the hook took ${ms} ms`).toBeLessThan(HOOK_DB_TIMEOUT_MS + 3500)
    // D1934: the launch waits beside the store, its own row staged already, and no gap says it was lost.
    expect(waiting(w as WorkflowOutageWorld)).toEqual([{ hook: 'post-tool-use', outage: expect.stringMatching(/locked/i) }])
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l).door!.shape)).toEqual(['door'])
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps).toEqual([])
  }, LONG)

  it('R-3: a workflow\'s result (2.1.328 workflow-1-subagent-1-call, line 19): its run\'s close and the field check at it share one budget', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    expect(events[19]!['hook_event_name']).toBe('UserPromptSubmit')
    replayRecordedSession(w, events, { lines: (l) => l < 19 })
    const ms = firedAfterRow(w, events, 19)
    expect(ms, `the hook took ${ms} ms`).toBeLessThan(HOOK_DB_TIMEOUT_MS + 3500)
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => g.lost)).toEqual([expect.stringContaining('was not closed at its result')])
  }, LONG)
})

describe('a workflow\'s launch refused after its call\'s row landed waits beside the store and is replayed (D1934; 2.1.328 two-workflows-at-once)', () => {
  const FILE = 'two-workflows-at-once.ndjson'
  /** The session one event at a time through the installed hooks, `line`
   *  met by `outage`, then the drain: each lane's run, as its registration
   *  and every row of it say. */
  async function lanesAfter(line: number, outage: (w: WorkflowOutageWorld, events: Array<Record<string, unknown>>) => Promise<void> | void): Promise<WorkflowOutageWorld> {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', FILE)
    expect([events[line]!['hook_event_name'], events[line]!['tool_name']]).toEqual(['PostToolUse', 'Workflow'])
    replayRecordedSession(w, events, { lines: (l) => l < line })
    await outage(w, events)
    replayRecordedSession(w, events, { lines: (l) => l > line })
    await drain(w.dbPath!)
    // The run each subagent's own stop names, by the client's word.
    const named = Object.fromEntries(events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => [String(e['agent_id']), workflowRunOfTranscriptPath(e['agent_transcript_path'])]))
    expect(Object.keys(named)).toHaveLength(5)
    expect(new Set(Object.values(named)).size).toBe(2)
    expect(Object.fromEntries(rowsOf(w.dbPath!, "SELECT agent_id, workflow_run FROM session_registry WHERE agent_id != ''").map((r) => [r['agent_id'], r['workflow_run']]))).toEqual(named)
    const rows = rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL")
    expect(new Set(rows.map((r) => r['agent']))).toEqual(new Set(Object.keys(named)))
    for (const r of rows) expect(r['run'], String(r['agent'])).toBe(named[String(r['agent'])])
    // Both launches on record at their own calls, the call's row once, no gap, nothing waiting.
    expect(rowsOf(w.dbPath!, 'SELECT COUNT(DISTINCT run) AS n FROM workflow_launches')).toEqual([{ n: 2 }])
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", String(events[line]!['tool_use_id']))).toEqual([{ n: 1 }])
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([{ n: 0 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
    return w
  }

  for (const line of [4, 7]) {
    it(`a lock begun just after the row of the launch at line ${line} is staged: all five subagents end in the run their stops name, and no gap`, async () => {
      await lanesAfter(line, (w, events) => {
        firedAfterRow(w, events, line)
        expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l).door).map((d) => [d!.hook, d!.shape])).toEqual([['post-tool-use', 'door']])
      })
    }, LONG)
  }

  it('a lock begun before the hook of the launch at line 4: the launch waits whole, and the five end the same', async () => {
    await lanesAfter(4, async (w, events) => {
      w.wo = { events, file: FILE, run: '', task: '', locker: null, fired: [], outageFrom: 4, resultLine: -1, agents: [] }
      await lockWrites(w)
      replayRecordedSession(w, events, { lines: (l) => l === 4 })
      await unlock(w)
      expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l).door).map((d) => [d!.hook, d!.shape])).toEqual([['post-tool-use', 'whole']])
    })
  }, LONG)

  it('the one subagent of the only workflow open starts and stops before its launch is refused: the replayed launch places it by the run its stop named (2.1.328 workflow-1-subagent-1-call, line 10 fired last)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    expect([events[10]!['tool_name'], events[18]!['hook_event_name']]).toEqual(['Workflow', 'SubagentStop'])
    const run = workflowRunOfTranscriptPath(events[18]!['agent_transcript_path'])
    expect(run).not.toBeNull()
    replayRecordedSession(w, events, { lines: (l) => l <= 18 && l !== 10 })
    firedAfterRow(w, events, 10)
    expect(readPendingLines(w.dbPath!)).toHaveLength(1)
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, "SELECT workflow_run AS run, workflow_wait AS wait, workflow_placed_by AS placed FROM session_registry WHERE agent_id != ''")).toEqual([{ run, wait: null, placed: 'stop-path' }])
    const rows = rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL")
    expect(rows.length).toBeGreaterThan(1)
    expect(new Set(rows.map((r) => r['run']))).toEqual(new Set([run]))
  }, LONG)

  it('a launch the store refuses for itself, no outage, is not kept: one gap, and nothing waits (a trigger of the test that refuses the launch\'s row)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', FILE)
    replayRecordedSession(w, events, { lines: (l) => l < 4 })
    const db = new DatabaseSync(w.dbPath!)
    try { db.exec("CREATE TRIGGER no_launch BEFORE INSERT ON workflow_launches BEGIN SELECT RAISE(ABORT, 'refused for the test'); END") } finally { db.close() }
    replayRecordedSession(w, events, { lines: (l) => l === 4 })
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps.map((g) => [g.error, g.lost])).toEqual([['refused for the test', expect.stringContaining('Its workflow\'s run was not opened')]])
  }, LONG)

  it('a kept launch whose replay the store refuses too stays the one event waiting, with no gap, and a later drain opens its run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', FILE)
    replayRecordedSession(w, events, { lines: (l) => l < 4 })
    firedAfterRow(w, events, 4)
    const [kept] = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l))
    const open = vi.spyOn(FlatStore.prototype, 'openWorkflowRun').mockImplementation(() => { throw new Error('database is locked') })
    try { await drain(w.dbPath!); expect(open).toHaveBeenCalled() } finally { vi.restoreAllMocks() }
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).map((e) => [e.ledgerId, e.receivedAt, e.door!.shape])).toEqual([[kept!.ledgerId, kept!.receivedAt, 'door']])
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM workflow_launches')).toEqual([{ n: 1 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([{ n: 0 }])
  }, LONG)

  it('a launch already in the store when a later step of its hook meets the lock is not kept to be opened again: a gap, as before', async () => {
    const { toolCallAtDoor } = await import('../src/hooks/post-tool-door.js')
    const w = world()
    await openCaptureWorld(w)
    const e = recordedSession('2.1.328', FILE)[4]!
    const open = FlatStore.prototype.openWorkflowRun
    vi.spyOn(FlatStore.prototype, 'openWorkflowRun').mockImplementation(function (this: FlatStore, o) {
      vi.spyOn(this, 'close').mockRejectedValueOnce(new Error('database is locked'))
      return open.call(this, o)
    })
    try {
      await toolCallAtDoor({ input: { ...e, cwd: w.proj }, failed: false, sessionId: e['session_id'], toolName: 'Workflow', toolInput: e['tool_input'], toolOutput: e['tool_response'], dbPath: w.dbPath!, toolUseId: String(e['tool_use_id']), at: 1000 })
    } finally { vi.restoreAllMocks() }
    expect(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM workflow_launches')).toEqual([{ n: 1 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps).toHaveLength(1)
  }, LONG)
})

describe('a named-type subagent\'s start and stop wait out an outage like a default subagent\'s, and nothing is lost (2.1.328 workflow-named-agent-type; the owner\'s ruling of 2026-11-20 over choice 6)', () => {
  it('locked from the first SubagentStart (line 12) to line 24, then drained, then the result', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    expect(wo.file).toBe('workflow-named-agent-type.ndjson')
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const held = fire(w, wiredLines(wo, 12, 25))
    await unlock(w)
    const first = wo.agents[0]!
    const types = new Set(wo.events.slice(12, 25).filter((e) => e['agent_id'] === first).map((e) => e['agent_type']))
    expect([...types].filter((t) => t !== undefined && t !== 'workflow-subagent')).not.toEqual([])
    // the first reviewer's start met the store first: it waits whole, as
    // its later events do, beside the store; no gap, nothing printed to it
    const startLine = wiredLines(wo, 12, 25).find((l) => wo.events[l]!['hook_event_name'] === 'SubagentStart' && wo.events[l]!['agent_id'] === first)!
    expect(held[wiredLines(wo, 12, 25).indexOf(startLine)]!.stdout.trim()).toBe('')
    expect(waiting(w).filter((e) => e.hook === 'subagent-start').length).toBeGreaterThanOrEqual(1)
    expect(waiting(w).every((e) => e.outage !== undefined)).toBe(true)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const [result] = fire(w, [wo.resultLine])
    expect(wo.resultLine).toBe(25)
    const gaps = rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.hook') AS hook FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")
    expect(gaps).toEqual([])
    // replayed at its moment: registered, its lane in the store
    expect(rowsOf(w.dbPath!, 'SELECT agent_type FROM session_registry WHERE agent_id = ?', first).map((r) => r['agent_type'])).toEqual([wo.events[startLine]!['agent_type']])
    const line = contextOf(result!.stdout)!
    expect(line).toContain('during the run; nothing was lost.')
    expect(line).not.toContain('may be short')
    const client = await mcpOver(w)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: wo.run } }))['run_read'] as Record<string, { lost: number; says: string }>
    expect(read['journal_down']!.lost).toBe(0)
  }, LONG)

  it('a named-type stop met first by the outage (line 20) waits whole and lands at the drain; a stop naming no agent type (the client\'s own internal agent, D263) is never probed and is not held', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 20))
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const first = wo.agents[0]!
    expect(wo.events[20]!['hook_event_name']).toBe('SubagentStop')
    expect(wo.events[20]!['agent_id']).toBe(first)
    await lockWrites(w)
    // The untyped stop first: no event of its session waits yet, and it is
    // not probed, so it meets the store at its own moment and is not held.
    const internal = runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'internal-agent-1', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(internal.status).toBe(0)
    expect(waiting(w)).toEqual([])
    // The reviewer's stop: probed, refused, held whole with the outage.
    fire(w, [20])
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Replayed: the reviewer's stop is recorded, nothing of it a gap.
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at IS NOT NULL AS s FROM session_registry WHERE agent_id = ?', first)).toEqual([{ s: 1 }])
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' AND json_extract(metadata_json, '$.agent_id') = ?", first)).toEqual([])
  }, LONG)

  /** What an untyped stop came to: held or not, then its rows once drained. */
  const untypedOutcome = (w: WorkflowOutageWorld, agent: string): Record<string, unknown> => ({
    rows: rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY rowid", agent),
    gaps: rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.hook') AS hook FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' AND json_extract(metadata_json, '$.agent_id') = ?", agent),
  })
  const sessionOfAgent = (w: WorkflowOutageWorld, agent: string): string => String(rowsOf(w.dbPath!, 'SELECT session_id AS s FROM session_registry WHERE agent_id = ?', agent)[0]!['s'])

  it('D263: a stop naming no agent type, in the recorded workflow\'s own session, under a lock no event of the session met yet: not held, and it comes to what it came to before every subagent waited out an outage', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 20))
    const session = sessionOfAgent(w, wo.agents[0]!)
    await lockWrites(w)
    const internal = runHook(w, 'subagent-stop', { session_id: session, hook_event_name: 'SubagentStop', agent_id: 'internal-agent-2', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(internal.status).toBe(0)
    expect(waiting(w)).toEqual([])
    await unlock(w)
    await drain(w.dbPath!)
    // As at 5d82e1c, before every subagent waited out an outage: its staging
    // write meets the lock past its budget and the stop is a gap, nothing held.
    expect(untypedOutcome(w, 'internal-agent-2')).toEqual({ rows: [], gaps: [{ hook: 'subagent-stop' }] })
  }, LONG)

  it('D263: a stop naming no agent type, in the session of a named start held by the outage, is held behind it and drains after it, in order', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    fire(w, [12])
    expect(waiting(w)).toEqual([{ hook: 'subagent-start', outage: expect.stringMatching(/locked/i) }])
    const session = String(readPendingLines(w.dbPath!).map(heldEventOfLine)[0]!.sessionId)
    runHook(w, 'subagent-stop', { session_id: session, hook_event_name: 'SubagentStop', agent_id: 'internal-agent-3', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(waiting(w).map((e) => e.hook)).toEqual(['subagent-start', 'subagent-stop'])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const order = rowsOf(w.dbPath!, `SELECT json_extract(payload, '$.agent_id') AS agent FROM held_events WHERE kind = ? AND session_id = ? ORDER BY id`, DOOR_EVENT_KIND, session).map((r) => r['agent'])
    expect(order).toEqual([wo.agents[0], 'internal-agent-3'])
    // Replayed after the start it waited behind: the client's side call (D1612), no gap.
    expect(untypedOutcome(w, 'internal-agent-3')).toEqual({ rows: [{ kind: 'client-side-call', writer: 'claude-code' }], gaps: [] })
  }, LONG)
})

describe('after an outage', () => {
  /** workflow-1-subagent-1-call with the store locked from the subagent's
   *  start to its stop. */
  async function outage(w: WorkflowOutageWorld): Promise<NonNullable<WorkflowOutageWorld['wo']>> {
    const wo = await openWorkflow(w, 1)
    fire(w, wiredLines(wo, 0, wo.outageFrom))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom, wo.resultLine))
    await unlock(w)
    return wo
  }

  it('leaves beside the store, once drained, the files a healthy run of the same session leaves: no marker of the replay\'s fork pre-step', async () => {
    const files = (w: WorkflowOutageWorld): string[] => {
      const root = dirname(w.dbPath!)
      const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name).slice(root.length + 1)]))
      return walk(root).filter((f) => !/^treecontext\.db(-wal|-shm)?$/.test(f)).sort()
    }
    const healthy = world()
    const wh = await openWorkflow(healthy, 1)
    fire(healthy, wiredLines(wh, 0, wh.resultLine + 1))
    await drain(healthy.dbPath!)
    const w = world()
    const wo = await outage(w)
    await drain(w.dbPath!)
    fire(w, [wo.resultLine])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(files(w)).toEqual(files(healthy))
  }, LONG)

  it('the next session is told nothing of an upgrade, and the upgrade\'s report holds nothing', async () => {
    const w = world()
    const wo = await outage(w)
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', DOOR_REPLAY_REPORT_KEY)).toEqual([])
    const start = wo.events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const [next] = fire(w, [start], { sessionId: `${String(wo.events[start]!['session_id'])}-next` })
    expect(next!.stdout).toContain('journals into store')
    expect(next!.stdout).not.toMatch(/upgrade/i)
  }, LONG)

  it('once drained, the session\'s next event is written straight to the store: nothing of it waits', async () => {
    const w = world()
    const wo = await outage(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const staged = Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
    // the main agent's stop after the result, as the client sent it
    const lastStop = wo.events.map((e, i) => (e['hook_event_name'] === 'Stop' ? i : -1)).filter((i) => i > wo.resultLine)[0]!
    fire(w, [lastStop])
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged + 1)
  }, LONG)

  it('a result that arrives once the lock is gone but before the drain is told the journal is unavailable, and the next session is told the run was completed late', async () => {
    const w = world()
    const wo = await outage(w)
    const [result] = fire(w, [wo.resultLine])
    expect(contextOf(result!.stdout)).toBe(UNAVAILABLE_RESULT_LINE)
    await drain(w.dbPath!)
    const start = wo.events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const [next] = fire(w, [start], { sessionId: `${String(wo.events[start]!['session_id'])}-next` })
    const packet = contextOf(next!.stdout) ?? ''
    expect(packet).toContain(`The record of workflow run "${wo.run}" was completed late: its result arrived at `)
    // said once: the mark went with the packet that carried it
    expect(rowsOf(w.dbPath!, 'SELECT key FROM store_config WHERE key = ?', `${LATE_RUN_KEY_PREFIX}${wo.run}`)).toEqual([])
  }, LONG)

  it('a result replayed after waiting for an upgrade, not an outage, marks no run late', async () => {
    const w = world()
    const wo = await openWorkflow(w, 1)
    fire(w, wiredLines(wo, 0, wo.resultLine))
    await drain(w.dbPath!)
    // an event of the session waits for this build's door (the upgrade's
    // window's mark, no outage): the result waits behind it
    markSessionWaiting(w.dbPath!, String(wo.events[wo.resultLine]!['session_id']))
    fire(w, [wo.resultLine])
    expect(waiting(w)).toEqual([{ hook: 'user-prompt-submit', outage: undefined }])
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)[0]!['ended_at']).not.toBeNull()
    expect(rowsOf(w.dbPath!, 'SELECT key FROM store_config WHERE key = ?', `${LATE_RUN_KEY_PREFIX}${wo.run}`)).toEqual([])
  }, LONG)
})

describe('each outage is its own, and counts only inside the run (persistence/outage.ts)', () => {
  const h = (hh: number, mm: number): number => Date.UTC(2026, 10, 19, hh, mm) / 1000
  function store(): DatabaseSync {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT)')
    return db
  }

  it('outages at 09:00 and 11:00 say nothing of a run from 10:00 to 10:30', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(9, 0), to: h(9, 10), lost: 2 })
    noteOutage(db as never, 's', '2', { from: h(11, 0), to: h(11, 10), held: 3 })
    expect(downDuring(db as never, ['s'], h(10, 0), h(10, 30))).toBeNull()
  })

  it('an outage that began before the run counts only its time inside the run', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(9, 50), to: h(10, 10), lost: 1 })
    expect(downDuring(db as never, ['s'], h(10, 0), h(10, 30))).toEqual({ seconds: 600, lost: 1 })
  })

  it('two outages inside one run are summed, not spanned', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(10, 0), to: h(10, 5) })
    noteOutage(db as never, 's', '2', { from: h(10, 20), to: h(10, 25) })
    expect(downDuring(db as never, ['s'], h(9, 0), h(11, 0))).toEqual({ seconds: 600, lost: 0 })
  })
})

describe('the store making room under its byte budget takes a finished run\'s calls, never an open run\'s (D579)', () => {
  it('a run with no result yet keeps its calls under byte pressure, and gives them up under the count of entries (D645)', async () => {
    const w = world()
    const wo = await openWorkflow(w, 1)
    // the session up to the subagent's stop: the run is open
    fire(w, wiredLines(wo, 0, wo.resultLine))
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)[0]!['ended_at']).toBeNull()
    const calls = runCalls(w, wo.run)
    expect(calls.length).toBeGreaterThan(0)
    const total = Number(rowsOf(w.dbPath!, 'SELECT SUM(LENGTH(CAST(content AS BLOB))) AS b FROM nodes')[0]!['b'])
    const sweep = async (opts: Record<string, number>): Promise<void> => {
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, ...opts })
      try { s.retentionSweep() } finally { await s.close() }
    }
    await sweep({ maxStoreBytes: total - 1 })
    expect(tombstonesOf(w, wo.run)).toEqual([])
    expect(runCalls(w, wo.run).map((c) => c.node_id)).toEqual(calls.map((c) => c.node_id))
    await sweep({ maxAutoEntries: autoEntries(w) - 1 })
    expect(tombstonesOf(w, wo.run)).toHaveLength(1)
    expect(existsSync(tombstonesOf(w, wo.run)[0]!.path)).toBe(true)
    expect(runCalls(w, wo.run)).toEqual([])
  }, LONG)
})


/** A recorded event fired through the command install wrote for it, as the
 *  client fires it (a hook process of its own). */
function fireInstalled(w: CaptureWorld, recorded: Record<string, unknown>): void {
  const payload = { ...recorded, cwd: w.proj, transcript_path: join(w.proj!, 'session.jsonl') }
  const commands = installedCommandsFor(payload).filter((c) => hookDispatchOf(c) !== null)
  expect(commands).toHaveLength(1)
  const cmd = commands[0]!
  const input = join(w.home!, 'input.json')
  writeFileSync(input, JSON.stringify(payload))
  const fd = openSync(input, 'r')
  try {
    const args = nodeTsArgs(resolve('src/server/cli.ts'), ['hook', hookDispatchOf(cmd)!, ...hookArgsOf(cmd)])
    const r = spawnSync(process.execPath, args, {
      cwd: w.proj, env: { ...homeEnv(w.home!), TMPDIR: process.env['TMPDIR'], PATH: process.env['PATH'] },
      stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 15_000,
    })
    expect(r.status, r.stderr).toBe(0)
  } finally { closeSync(fd) }
}

describe('an outage met first by an event that is not a capture (2.1.328 main-turn-refused, through the installed hooks)', () => {
  const cw = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

  it('#23: a StopFailure first, then a prompt, under a read-only store: both wait whole, and the drain lands the failure and journals the prompt, no gap', async () => {
    const w = cw()
    await openCaptureWorld(w)
    const db = w.dbPath!
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    const send = (kind: string): void => fireInstalled(w, events.find((e) => e['hook_event_name'] === kind)!)
    send('SessionStart')
    chmodSync(db, 0o444)
    try {
      send('StopFailure')
      send('UserPromptSubmit')
      expect(readPendingLines(db).map((l) => heldEventOfLine(l)).map((e) => e.door?.hook ?? e.kind)).toEqual(['stop-failure', 'user-prompt-submit'])
    } finally { chmodSync(db, 0o600) }
    await drain(db)
    expect(rowsOf(db, 'SELECT kind FROM held_events ORDER BY id')).toEqual([{ kind: 'stop-failure' }, { kind: DOOR_EVENT_KIND }])
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.role') = 'user'")).toHaveLength(1)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  }, LONG)

  // chmod 000 on a directory does nothing on Windows (no POSIX modes; NTFS
  // permissions are ACLs), so the directory the hook cannot enter is made on
  // Linux and macOS only.
  itPosix('#24: a store directory the hook cannot enter is no fresh store: the prompt waits whole in the temp directory, and the drain journals it, no gap', async () => {
    const w = cw()
    await openCaptureWorld(w)
    const db = w.dbPath!
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    chmodSync(dirname(db), 0o000)
    try {
      fireInstalled(w, events.find((e) => e['hook_event_name'] === 'UserPromptSubmit')!)
    } finally { chmodSync(dirname(db), 0o700) }
    expect(readPendingLines(db).map((l) => heldEventOfLine(l).door?.hook)).toEqual(['user-prompt-submit'])
    expect(gapLedgerPaths(db).some((p) => existsSync(p))).toBe(false)
    await drain(db)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.role') = 'user'")).toHaveLength(1)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  }, LONG)

  // #24 on every system (D1715, beta.6 u2-windows): the store directory's
  // place is a file, so no hook can enter it or make it, with no mode or
  // ACL to set; the error the hook meets is not #24's (a path through a
  // file, not a refused entry), and the claim is the same: no fresh store,
  // the prompt waits whole and the drain journals it.
  it('#24b: a store directory whose place is a file, which no hook can enter, is no fresh store: the prompt waits whole in the temp directory, and the drain journals it, no gap', async () => {
    const w = cw()
    await openCaptureWorld(w)
    const db = w.dbPath!
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    // An open store holds its directory in place on Windows: closed first.
    await w.store!.close()
    delete w.store
    const dir = dirname(db)
    const aside = `${dir}.aside`
    renameSync(dir, aside)
    writeFileSync(dir, 'not a directory')
    try {
      fireInstalled(w, events.find((e) => e['hook_event_name'] === 'UserPromptSubmit')!)
      expect(statSync(dir).isFile(), 'the hook made nothing in the file\'s place').toBe(true)
    } finally {
      rmSync(dir, { force: true })
      renameSync(aside, dir)
    }
    expect(readPendingLines(db).map((l) => heldEventOfLine(l).door?.hook)).toEqual(['user-prompt-submit'])
    expect(gapLedgerPaths(db).some((p) => existsSync(p))).toBe(false)
    await drain(db)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.role') = 'user'")).toHaveLength(1)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  }, LONG)

  // G-7 (Neon's second outside review, triage-G-notes; open note 5): a store
  // made read-only while no treecontext process has it open has no -shm; the
  // first hook's read-only read makes one (and a -wal) at the store's own
  // read-only mode, and they outlive it. Made writable again, the store kept
  // refusing every write through them, and nothing said why. A read-write
  // open gives a sidecar of this user's that lacks owner write that write
  // back, while the store file has it, so the next turn lands and the drain
  // replays what waited.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('G-7: a store made read-only with no -shm, a turn, then made writable again: the next turn lands, and the drain replays the one that waited', async () => {
    const w = cw()
    await openCaptureWorld(w)
    const db = w.dbPath!
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    const prompt = events.find((e) => e['hook_event_name'] === 'UserPromptSubmit')!
    fireInstalled(w, events.find((e) => e['hook_event_name'] === 'SessionStart')!)
    await w.store!.close()
    delete w.store
    expect(existsSync(`${db}-shm`), 'no treecontext process has the store open').toBe(false)
    chmodSync(db, 0o444)
    try {
      fireInstalled(w, prompt)
    } finally { chmodSync(db, 0o600) }
    expect(readPendingLines(db).map((l) => heldEventOfLine(l).door?.outage)).toEqual([expect.stringMatching(/readonly/i)])
    expect(statSync(`${db}-shm`).mode & 0o200, 'the read left a -shm without owner write').toBe(0)
    const staged = Number(rowsOf(db, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
    // Another session's turn, whose events wait behind no outage of its own.
    fireInstalled(w, { ...prompt, session_id: 'a-session-after-the-chmod-back', prompt: 'the turn after' })
    expect(readPendingLines(db)).toHaveLength(1)
    expect(Number(rowsOf(db, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged + 1)
    await drain(db)
    expect(readPendingLines(db)).toEqual([])
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.role') = 'user'")).toHaveLength(2)
    expect(rowsOf(db, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  }, LONG)
})

describe('what a held event keeps of its receipt (D653)', () => {
  /** An isolated home with a store at this build's schema. */
  async function home(prefix: string): Promise<{ root: string; path: string; done: () => void }> {
    const root = mkdtempSync(join(tmpdir(), prefix))
    vi.stubEnv('HOME', root)
    vi.stubEnv('USERPROFILE', root)
    const path = resolveDbPath(root)
    mkdirSync(dirname(path), { recursive: true })
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true })
    await s.close()
    return { root, path, done: () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) } }
  }
  /** Date.now stepping 10 ms each time it is read, from `t0`. */
  const stepping = (t0: number): void => { let n = 0; vi.spyOn(Date, 'now').mockImplementation(() => t0 + 10 * n++) }

  it('#38: a tool call written live carries the moment its hook received it, read once at entry, however long the hook took after', async () => {
    const h = await home('moment-post-')
    try {
      const e = recordedSession('2.1.319', 'repo-reading-and-long-output.ndjson').find((x) => x['hook_event_name'] === 'PostToolUse' && !x['agent_id'])!
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const t0 = Date.now()
      stepping(t0)
      const { main: post } = await import('../src/hooks/post-tool-use.js')
      await post({ ...e, session_id: 'S1', cwd: h.root })
      vi.restoreAllMocks()
      expect(rowsOf(h.path, 'SELECT timestamp FROM staging')).toEqual([{ timestamp: t0 / 1000 }])
    } finally { h.done() }
  }, LONG)

  it('#38: a stop written live carries the moment its hook received it', async () => {
    const h = await home('moment-stop-')
    try {
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const t0 = Date.now()
      stepping(t0)
      const { main: stop } = await import('../src/hooks/stop.js')
      await stop({ hook_event_name: 'Stop', session_id: 'S1', cwd: h.root, last_assistant_message: 'done', stop_hook_active: true })
      vi.restoreAllMocks()
      expect(rowsOf(h.path, "SELECT timestamp FROM staging WHERE role = 'assistant'")).toEqual([{ timestamp: t0 / 1000 }])
    } finally { h.done() }
  }, LONG)

  it('a main agent\'s stop that is the first event to meet a locked store waits whole beside it with its turn text, marked with the outage, and the drain lands it', async () => {
    const h = await home('first-held-stop-')
    const other = new DatabaseSync(h.path)
    try {
      other.exec('BEGIN IMMEDIATE')
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: stop } = await import('../src/hooks/stop.js')
      await stop({ hook_event_name: 'Stop', session_id: 'S1', cwd: h.root, last_assistant_message: 'done', stop_hook_active: true })
      vi.restoreAllMocks()
      other.exec('ROLLBACK')
      const held = readPendingLines(h.path).map(heldEventOfLine)
      expect(held.map((e) => ({ hook: e.door?.hook, outage: e.door?.outage, extra: e.door?.extra }))).toEqual([
        { hook: 'stop', outage: expect.stringMatching(/locked/i), extra: expect.objectContaining({ text: 'done' }) },
      ])
      expect(rowsOf(h.path, "SELECT 1 FROM staging WHERE role = 'assistant'")).toEqual([])
      await drain(h.path)
      expect(rowsOf(h.path, "SELECT CAST(content AS TEXT) AS text FROM nodes WHERE session_key = 'S1' AND json_extract(metadata_json, '$.role') = 'assistant'"))
        .toEqual([{ text: 'done' }])
      expect(readPendingLines(h.path)).toEqual([])
    } finally { try { other.close() } catch { /* closed */ } h.done() }
  }, LONG)

  it('#17: a held stop keeps the turn text its hook read from the transcript; the next turn written there meanwhile is not taken for it', async () => {
    const h = await home('held-stop-')
    try {
      const e = recordedSession('2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson').find((x) => x['hook_event_name'] === 'Stop')!
      // The older payload with no `last_assistant_message` (tests/hooks/stop-payload.test.ts, D249).
      const payload: Record<string, unknown> = { ...e, cwd: h.root, session_id: 'S1', transcript_path: join(h.root, 'session.jsonl') }
      delete payload['last_assistant_message']
      const reply = (text: string): string => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }) + '\n'
      writeFileSync(payload['transcript_path'] as string, reply('first answer'))
      markSessionWaiting(h.path, 'S1')
      markSessionOutage(h.path, 'S1', 'database is locked', Date.now())
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: stop } = await import('../src/hooks/stop.js')
      await stop(payload)
      vi.restoreAllMocks()
      expect(readPendingLines(h.path)).toHaveLength(1)
      appendFileSync(payload['transcript_path'] as string, reply('second answer'))
      await drain(h.path)
      expect(rowsOf(h.path, "SELECT CAST(content AS TEXT) AS text FROM nodes WHERE session_key = 'S1' AND json_extract(metadata_json, '$.role') = 'assistant'"))
        .toEqual([{ text: 'first answer' }])
    } finally { h.done() }
  }, LONG)

  it('a held stop whose hook read no turn text keeps that it read none: the replay stages none, whatever the transcript says by then', async () => {
    const h = await home('held-stop-none-')
    try {
      const e = recordedSession('2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson').find((x) => x['hook_event_name'] === 'Stop')!
      const payload: Record<string, unknown> = { ...e, cwd: h.root, session_id: 'S1', transcript_path: join(h.root, 'session.jsonl') }
      delete payload['last_assistant_message']
      writeFileSync(payload['transcript_path'] as string, '')
      markSessionWaiting(h.path, 'S1')
      markSessionOutage(h.path, 'S1', 'database is locked', Date.now())
      vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const { main: stop } = await import('../src/hooks/stop.js')
      await stop(payload)
      vi.restoreAllMocks()
      const held = readPendingLines(h.path).map(heldEventOfLine)
      expect(held).toHaveLength(1)
      expect(held[0]!.door?.extra).toMatchObject({ text: null })
      const reply = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'a later answer' }] } }) + '\n'
      appendFileSync(payload['transcript_path'] as string, reply)
      await drain(h.path)
      expect(rowsOf(h.path, "SELECT 1 FROM nodes WHERE session_key = 'S1' AND json_extract(metadata_json, '$.role') = 'assistant'")).toEqual([])
      expect(readPendingLines(h.path)).toEqual([])
    } finally { h.done() }
  }, LONG)
})

describe('once a gap of the event is recorded, a later outage keeps nothing whole beside it (hooks/gap-ledger.ts noteGapRecorded)', () => {
  it('a hook records a gap for a write refused for a reason that is no outage, then meets an outage on a later write: the event is not kept whole, nothing waits, the gap is its only trace', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gap-then-outage-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const dbPath = join(dir, 'treecontext.db')
    admitByWrite()
    // The event's own write fails for a reason that is no outage: a gap, as before.
    expect(refusedAtAdmission('NOT NULL constraint failed: nodes.content')).toBe(false)
    expect(recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId: 'S1', at: 1, error: 'NOT NULL constraint failed: nodes.content', lost: 'the prompt' })).toBe(true)
    // A later write of the same event meets the outage: part of the gap, never a reason to keep the whole event too.
    expect(refusedAtAdmission('database is locked')).toBe(false)
    expect(admissionRefusal()).toBeNull()
    expect(takeAdmissionRefusal()).toBeNull()
    expect(readPendingLines(dbPath)).toEqual([])
    expect(claimHookGaps(dbPath, { graceMs: 0 }).gaps.map((g) => g.hook)).toEqual(['user-prompt-submit'])
  })
})
