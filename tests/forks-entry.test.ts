/**
 * The fork unit's owner rows through the REAL entry paths (round seven):
 * the hook dispatcher as install runs it (`treecontext hook <event>`, a
 * child process), the held replay (DoorReplayer over the store) and the
 * drain (IngestionLoop, through drainStaging). The rows' events are
 * TEST-MADE payloads in the client's shape (each says what it stands for);
 * the store's rows are set up by the product's own registry functions.
 *
 * The rule under test (D904 as round seven reads it): an event's session is
 * never changed. Its staged row, its journal row and its list keep the
 * session the client sent; only a registry lane or a launch the event names
 * is acted on at its present owner, and only where a fork's link moved it.
 * With no fork link in the store every row here reads as at f3dd1ca.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { nodeTsArgs, CLI_TS, sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { registerSelf, registerSubagent } from '../src/persistence/session-registry.js'
import { forkLinkOf, recordForkLink, type ForkLink } from '../src/persistence/fork-links.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND } from '../src/persistence/held-events.js'
import { maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { sessionsDir } from '../src/session-beacon.js'
import { redirectHome } from './helpers/home.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = async (): Promise<CaptureWorld> => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  return w
}
const self = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
const T0 = Math.floor(Date.now() / 1000) - 3600

/** A write on the store's file, closed after. */
function onStore<T>(w: CaptureWorld, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(w.dbPath!)
  try { return fn(db) } finally { db.close() }
}
const sql = <R>(w: CaptureWorld, q: string, ...p: Array<string | number>): R[] => onStore(w, (db) => db.prepare(q).all(...p) as R[])
const launch = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
  db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
}
const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
  registerSubagent(db as never, session, agent, 'workflow-subagent', self, at)
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
}
const end = (db: DatabaseSync, session: string, reason: string, at: number): void =>
  actOnSessionEnd(db as never, { sessionId: session, payload: JSON.stringify({ session_id: session, reason, hook_event_name: 'SessionEnd' }), receivedAt: at })
const note = (task: string): string => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>completed</status>\n<summary>Workflow done</summary>\n</task-notification>`

/** The dispatcher as install runs it, one event, the client's payload. */
function dispatch(w: CaptureWorld, event: string, payload: Record<string, unknown>): { stdout: string } {
  const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', event]), {
    input: JSON.stringify({ cwd: w.proj, ...payload }),
    env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
    cwd: w.proj, encoding: 'utf8', timeout: 60_000,
  })
  expect(r.status, `hook ${event}: ${r.stderr}`).toBe(0)
  return { stdout: r.stdout ?? '' }
}

/** A held event replayed by the server's replayer, at its recorded moment. */
async function replay(w: CaptureWorld, hook: string, payload: Record<string, unknown>, at: number, id: string): Promise<void> {
  const raw = new DatabaseSync(w.dbPath!)
  const r = new DoorReplayer(raw, w.dbPath!)
  try {
    expect(await r.replay({
      kind: DOOR_EVENT_KIND, sessionId: String(payload['session_id']), payload: JSON.stringify({ cwd: w.proj, ...payload }),
      receivedAt: at, ledgerId: id, door: { hook, shape: 'whole', namespace: null, client: 'claude', schema: maxSupportedVersion } as never,
    })).toBe(true)
  } finally { await r.close(); raw.close() }
}

const stagedSessions = (w: CaptureWorld, like: string): string[] =>
  sql<{ session_id: string }>(w, 'SELECT session_id FROM staging WHERE content LIKE ? ORDER BY id', `%${like}%`).map((r) => r.session_id)
const closeRows = (w: CaptureWorld, run: string): string[] =>
  sql<{ s: string }>(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS s FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run).map((r) => r.s)

/** An ordinary /clear line, no fork: S0 launched t1, a /clear started S1. */
function clearLine(w: CaptureWorld): void {
  onStore(w, (db) => {
    registerSelf(db as never, 'S0', self, T0)
    launch(db, 't1', 'r1', 'S0', T0 + 5)
    end(db, 'S0', 'clear', T0 + 10)
    registerSelf(db as never, 'S1', self, T0 + 11)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
  })
}

/** S1 launched t1 (lanes a2 live, s1 stopped), ended at a /branch into S2 (the move). */
function branched(w: CaptureWorld): ForkLink {
  return onStore(w, (db) => {
    registerSelf(db as never, 'S1', self, T0)
    launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
    end(db, 'S1', 'resume', T0 + 20)
    registerSelf(db as never, 'S2', self, T0 + 21)
    return recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' })
  })
}

describe('K1: an ordinary session, no fork, at every entry path', () => {
  it('a held notification of an ordinary /clear line, replayed, closes the run in the session that received it', async () => {
    const w = await world()
    clearLine(w)
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') }, T0 + 30, 'k1-replay')
    expect(stagedSessions(w, '<task-id>t1</task-id>')).toEqual(['S1'])
    expect(sql(w, 'SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches')).toEqual([{ session_id: 'S0', ended: 1 }])
    expect(closeRows(w, 'r1')).toEqual(['S1'])
  }, 120_000)
  it('live: a /clear successor that once ended by /resume, resumed, receiving its result through the dispatcher', async () => {
    const w = await world()
    clearLine(w)
    onStore(w, (db) => { end(db, 'S1', 'resume', T0 + 20); db.prepare("UPDATE session_registry SET resumed_at = ?, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run(T0 + 25) })
    dispatch(w, 'session-end', { session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume' })
    dispatch(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') })
    expect(stagedSessions(w, '<task-id>t1</task-id>')).toEqual(['S1'])
    expect(closeRows(w, 'r1')).toEqual(['S1'])
  }, 120_000)
  it('a notification naming an unrelated session\'s task closes nothing of it', async () => {
    const w = await world()
    clearLine(w)
    onStore(w, (db) => registerSelf(db as never, 'S7', self, T0 + 40))
    dispatch(w, 'user-prompt-submit', { session_id: 'S7', hook_event_name: 'UserPromptSubmit', prompt: note('t1') })
    expect(stagedSessions(w, '<task-id>t1</task-id>')).toEqual(['S7'])
    expect(sql(w, 'SELECT ended_at FROM workflow_launches')).toEqual([{ ended_at: null }])
    expect(closeRows(w, 'r1')).toEqual([])
  }, 120_000)
})

describe('K2 and Neon 3: after a move, an event under the original\'s id keeps it; the lane it names is acted on at its owner', () => {
  it('a pre-fork call of a moved subagent, replayed after the move: staged and journalled under the original, stamped with its run by the real drain', async () => {
    const w = await world()
    branched(w)
    await replay(w, 'post-tool-use', { session_id: 'S1', hook_event_name: 'PostToolUse', agent_id: 'a2', agent_type: 'workflow-subagent', tool_name: 'Bash', tool_input: { command: 'echo pre-fork' }, tool_response: { stdout: 'pre-fork', stderr: '', interrupted: false }, tool_use_id: 'toolu_pre' }, T0 + 15, 'k2-replay')
    expect(stagedSessions(w, 'pre-fork')).toEqual(['S1'])
    await drainStaging(w)
    const rows = sql<{ session_key: string; run: string | null }>(w, "SELECT session_key, json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE content LIKE '%pre-fork%'")
    expect(rows).toEqual([{ session_key: 'S1', run: 'r1' }])
  }, 120_000)
  it('a late SubagentStop under the original through the dispatcher settles the lane at the branch, keeps its row under the original, and its list never judges the branch\'s own launches (Neon 3 B)', async () => {
    const w = await world()
    branched(w)
    onStore(w, (db) => { launch(db, 't3', 'r3', 'S2', T0 + 30); lane(db, 'S2', 'b3', 'r3', T0 + 31) })
    dispatch(w, 'subagent-stop', {
      session_id: 'S1', hook_event_name: 'SubagentStop', agent_id: 'a2', agent_type: 'workflow-subagent', stop_hook_active: false,
      last_assistant_message: 'late stop of a2', background_tasks: [{ id: 't1', type: 'workflow', status: 'running', description: 'r1' }],
    })
    expect(sql(w, "SELECT session_id, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = 'a2'")).toEqual([{ session_id: 'S2', stopped: 1 }])
    const where = [...stagedSessions(w, 'late stop of a2'), ...sql<{ s: string }>(w, "SELECT session_key AS s FROM nodes WHERE content LIKE '%late stop of a2%'").map((r) => r.s)]
    expect(where.length).toBeGreaterThan(0)
    expect(new Set(where)).toEqual(new Set(['S1']))
    expect(sql(w, "SELECT unlisted_at FROM workflow_launches WHERE task_id = 't3'")).toEqual([{ unlisted_at: null }])
    expect(sql(w, "SELECT ended FROM session_registry WHERE agent_id = 'b3'")).toEqual([{ ended: null }])
  }, 120_000)
  it('K4: a live SubagentStart under the original after the move registers at the branch, and the moved set names it', async () => {
    const w = await world()
    branched(w)
    dispatch(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 's4', agent_type: 'workflow-subagent' })
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 's4'")).toEqual([{ session_id: 'S2' }])
    const link = onStore(w, (db) => forkLinkOf(db as never, 'S2'))
    expect(link!.moved!.lanes).toEqual(expect.arrayContaining([{ agent: 's4', from: 'S1' }]))
  }, 120_000)
  it('a pre-fork Workflow launch, replayed after the move, is the branch\'s launch; its open row keeps the original', async () => {
    const w = await world()
    branched(w)
    await replay(w, 'post-tool-use', {
      session_id: 'S1', hook_event_name: 'PostToolUse', tool_name: 'Workflow', tool_input: {}, tool_use_id: 'toolu_wf',
      tool_response: { status: 'async_launched', taskType: 'local_workflow', runId: 'r9', taskId: 't9', workflowName: 'w9' },
    }, T0 + 15, 'launch-replay')
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't9'")).toEqual([{ session_id: 'S2' }])
    expect(sql<{ s: string }>(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS s FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = 'r9'").map((r) => r.s)).toEqual(['S1'])
  }, 120_000)
  it('Neon 2: a replayed Codex event is never looked at for a fork', async () => {
    const w = await world()
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); lane(db, 'S1', 'a2', 'r1', T0 + 1); launch(db, 't1', 'r1', 'S1', T0) })
    const raw = new DatabaseSync(w.dbPath!)
    const r = new DoorReplayer(raw, w.dbPath!)
    try {
      await r.replay({
        kind: DOOR_EVENT_KIND, sessionId: 'CX', payload: JSON.stringify({ cwd: w.proj, session_id: 'CX', hook_event_name: 'PostToolUse', agent_id: 'a2', tool_name: 'Bash', tool_input: {}, tool_response: {} }),
        receivedAt: T0 + 5, ledgerId: 'codex-1', door: { hook: 'post-tool-use', shape: 'whole', namespace: null, client: 'codex', schema: maxSupportedVersion } as never,
      })
    } finally { await r.close(); raw.close() }
    expect(onStore(w, (db) => forkLinkOf(db as never, 'CX'))).toBeNull()
  }, 120_000)
})

describe('N1: a notification held under the original before the /branch and replayed after the move', () => {
  it('a workflow\'s result closes the one run at its owner; the prompt\'s row and the run\'s close row stay with the original', async () => {
    const w = await world()
    branched(w)
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') }, T0 + 15, 'n1-result')
    expect(stagedSessions(w, '<task-id>t1</task-id>')).toEqual(['S1'])
    expect(sql(w, "SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2', ended: 1 }])
    // D910, finding 56 of the beta.5 review: the close row is a journal row
    // the event writes, under the session it came in (this row said 'S2').
    expect(closeRows(w, 'r1')).toEqual(['S1'])
  }, 120_000)
  it('an Agent-tool subagent\'s notification settles its moved lane at the owner', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      registerSubagent(db as never, 'S1', 'g1', 'Explore', self, T0 + 5)
      end(db, 'S1', 'resume', T0 + 20)
      registerSelf(db as never, 'S2', self, T0 + 21)
      recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' })
    })
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'g1'")).toEqual([{ session_id: 'S2' }])
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('g1') }, T0 + 15, 'n1-agent')
    expect(sql(w, "SELECT session_id, (ended IS NOT NULL OR stopped_at IS NOT NULL) AS over FROM session_registry WHERE agent_id = 'g1'")).toEqual([{ session_id: 'S2', over: 1 }])
  }, 120_000)
})

describe('5a: the echo heal of a note a moved subagent wrote before the branch, through the real drain', () => {
  const echo = (nodeId: string): string => `Tool: mcp__treecontext__treecontext_insert\nInput:\n${JSON.stringify({ content: 'a2 note' })}\nOutput:\n${JSON.stringify([{ type: 'text', text: JSON.stringify({ node_id: nodeId, path: [nodeId], depth: 0, deduplicated: false }, null, 2) }])}`
  for (const order of ['staged before the branch, drained after', 'the echo arriving after the branch'] as const) {
    it(`${order}: the note's writer heals to the subagent, in its one lane, with its run; the note stays the original's`, async () => {
      const w = await world()
      onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11) })
      const note = await w.store!.insert('a2 note written before the branch', { createdAt: T0 + 15, metadata: { _cc_session_id: 'S1', _cc_session_src: 'pid', _writer: 'claude-code', _writer_src: 'provisional' } })
      const stage = (): void => { w.store!.store.insertStaging({ sessionId: 'S1', role: 'assistant', content: echo(note.nodeId), toolName: 'mcp__treecontext__treecontext_insert', timestamp: T0 + 15.1, priority: 3, agentId: 'a2', agentType: 'workflow-subagent' } as never) }
      const move = (): void => onStore(w, (db) => {
        end(db, 'S1', 'resume', T0 + 20); registerSelf(db as never, 'S2', self, T0 + 21)
        recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' })
      })
      if (order === 'staged before the branch, drained after') { stage(); move() } else { move(); stage() }
      await drainStaging(w)
      const [row] = sql<{ session_key: string; meta: string }>(w, 'SELECT session_key, metadata_json AS meta FROM nodes WHERE node_id = ?', note.nodeId)
      const meta = JSON.parse(row!.meta) as Record<string, unknown>
      expect([row!.session_key, meta['_writer_agent_id'], meta['_writer_run'], meta['_writer_src']]).toEqual(['S1', 'a2', 'r1', 'echo'])
      expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a2'")).toEqual([{ session_id: 'S2' }])
    }, 120_000)
  }
})

describe('K5: a fork\'s link whose write fails at its start is linked at its next event', () => {
  it('the start leaves the pending marker; the next event links it, moving the work', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0); launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
      end(db, 'S1', 'resume', T0 + 20)
      // TEST-MADE stand-in for a concurrent writer making the link's write fail
      db.exec("CREATE TRIGGER no_link BEFORE INSERT ON store_config WHEN NEW.key = 'session_fork:S2' BEGIN SELECT RAISE(ABORT, 'busy'); END")
    })
    const t = join(w.proj!, 'S2.jsonl')
    writeFileSync(t, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: 'S2', sessions: [{ type: 'claude_code_session', id: 'S1', via: 'branch' }] })}\n`)
    dispatch(w, 'session-start', { session_id: 'S2', hook_event_name: 'SessionStart', source: 'fork', transcript_path: t })
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toBeNull()
    expect(readdirSync(sessionsDir(w.dbPath!))).toContain('fork-pending-S2')
    onStore(w, (db) => db.exec('DROP TRIGGER no_link'))
    dispatch(w, 'post-tool-use', { session_id: 'S2', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '' }, transcript_path: t })
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2' }])
  }, 120_000)
})

// K6 kept a moved-from marker beside the store and pruned it at a start;
// finding 41 of the beta.5 review retired it (the owner is read from the
// link the move committed). What stays: no file beside the store stands
// for the move, at a link through the dispatcher or at a start again.
describe('K6, finding 41: no marker beside the store stands for a move', () => {
  it('a branch linked at its start through the dispatcher writes none, and an event under the original reads the move from the link', async () => {
    const w = await world()
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11); end(db, 'S1', 'resume', T0 + 20) })
    const t = join(w.proj!, 'S2.jsonl')
    writeFileSync(t, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: 'S2', sessions: [{ type: 'claude_code_session', id: 'S1', via: 'branch' }] })}\n`)
    dispatch(w, 'session-start', { session_id: 'S2', hook_event_name: 'SessionStart', source: 'fork', transcript_path: t })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2' }])
    expect(readdirSync(sessionsDir(w.dbPath!)).filter((f) => f.startsWith('fork-moved-from-'))).toEqual([])
    dispatch(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') })
    expect(sql(w, "SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2', ended: 1 }])
  }, 120_000)
})

describe('Argon 14 and 15B by behaviour', () => {
  it('Argon 14: a /clear in a copy linked late points to the original\'s chapter as of the copy\'s start, not the linking event', async () => {
    const { copyPointerOf } = await import('../src/hooks/session-start.js')
    const w = await world()
    const line = onStore(w, (db) => {
      recordForkLink(db as never, 'C1', { origin: 'O1', kind: 'copy', at: T0 + 500, startedAt: T0 + 100, start: 'seen', sign: 'test' })
      return copyPointerOf(db as never, ['C2', 'C1'])
    })
    expect(line).toContain(new Date((T0 + 100) * 1000).toISOString())
    expect(line).not.toContain(new Date((T0 + 500) * 1000).toISOString())
  }, 120_000)
  it('Argon 15B: below the worker schema a ticketed session\'s event writes no worker marker', async () => {
    const { linkForkAtEvent } = await import('../src/hooks/fork-event.js')
    const w = await world()
    // A store as an earlier schema left it: the worker columns' marker
    // column (run_key) and the indexes over it taken out.
    onStore(w, (db) => {
      for (const r of db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'session_registry' AND sql LIKE '%run_key%'").all() as Array<{ name: string }>) db.exec(`DROP INDEX "${r.name}"`)
      try { db.exec('ALTER TABLE session_registry DROP COLUMN run_key') } catch { /* the row says so below */ }
    })
    const dropped = sql<{ name: string }>(w, 'PRAGMA table_info(session_registry)').every((c) => c.name !== 'run_key')
    expect(dropped, 'the test store lost its worker column').toBe(true)
    const undoHome = redirectHome(w.home!)
    const prev = { b: process.env['TREECONTEXT_BINDINGS_FILE'], t: process.env['TREECONTEXT_TICKET'] }
    process.env['TREECONTEXT_BINDINGS_FILE'] = join(w.home!, '.treecontext', 'bindings.json')
    process.env['TREECONTEXT_TICKET'] = JSON.stringify({ v: 1, run: 'r', no_key: true, role: 'x', parent: { id: 'p' }, minted_at: 1 })
    try { linkForkAtEvent({ session_id: 'W1', cwd: w.proj, hook_event_name: 'Stop' }) } finally {
      for (const [k, v] of [['TREECONTEXT_BINDINGS_FILE', prev.b], ['TREECONTEXT_TICKET', prev.t]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
      undoHome()
    }
    expect(existsSync(join(sessionsDir(w.dbPath!), 'worker-linked-W1'))).toBe(false)
  }, 120_000)
})
