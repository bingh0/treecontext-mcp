/**
 * Workers a workflow's subagent starts (unit 18, src/worker-starts.ts):
 *  - the starting call read from its command and its output: the recorded
 *    commands of 2.1.330, waited, detached (`nohup ... &`) and nested
 *    (`--parent "$CLAUDE_CODE_SESSION_ID"`);
 *  - the tie on a registry: by the door's line, by the command for a call
 *    whose output named nobody, never where two could match, never outside
 *    the call's window, and the workflow run given down a chain;
 *  - the read of a run's workers: tied, placed by the ticket alone, once;
 *  - migration 46 on a store at 45, behind the backup, and idempotent;
 *  - the recordings with more than one worker (two subagents with one each;
 *    two with two and three one after another) and the nested one (a
 *    worker that starts a worker), replayed through the hooks install wires
 *    with the real door running the stand-in worker where the client ran
 *    the recorded one (the bridge of standins.ts, `doorWorkerSessions`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import {
  runInvocationsOf, doorLineWorkersOf, startingCallOf, noteStartingCall, tieWorkerStarts, workersOfRun, workerStillGoing, DOOR_LINE_OPENS,
  TIED_BY_DOOR_LINE, TIED_BY_COMMAND, TIE_WINDOW_AFTER_SEC, type StartingCall,
} from '../src/worker-starts.js'
import { DOOR_LINE_PREFIX } from '../src/ticket-door.js'
import { legFactsOf, legFromFacts } from '../src/run-export.js'
import { legOf } from '../src/persistence/leg-registry.js'
import { readFindings } from '../src/field-check.js'
import migration46 from '../src/persistence/migrations/046_worker_starters.js'
import { climbTo44 } from './helpers/store-at-44.js'
import { recordedSession, replayRecordedSession, runWorker, type Outcome, type ReplayedEvent } from './journal/standins.js'
import { openRunWorld, type RunWorld } from './journal/run-world.js'
import { mcpOver, parseTool } from './journal/world.js'
import { workflowLaunchOf, taskNotificationOf } from '../src/workflow-runs.js'
import { mintTicket, type TicketFields } from '../src/ticket.js'

const dirs: string[] = []
const defers: Array<() => unknown> = []
afterEach(async () => {
  for (const f of defers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-worker-starts-')); dirs.push(d); return d }

type Events = Array<Record<string, unknown>>
const commandOf = (e: Record<string, unknown>): string => String((e['tool_input'] as Record<string, unknown>)['command'])
const bashCalls = (events: Events): Array<{ line: number; e: Record<string, unknown> }> =>
  events.flatMap((e, line) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && /treecontext run/.test(commandOf(e)) ? [{ line, e }] : []))

describe('a starting call, read from the recorded command and output (2.1.330)', () => {
  it('the door line opens as the door writes it', () => {
    expect(DOOR_LINE_OPENS).toBe(DOOR_LINE_PREFIX)
  })

  it('a waited call: the flags, and the worker its door line names', () => {
    const [c] = bashCalls(recordedSession('2.1.330', 'workflow-1-subagent-1-worker.ndjson'))
    const call = startingCallOf({ toolName: 'Bash', toolInput: c!.e['tool_input'], response: c!.e['tool_response'], callId: String(c!.e['tool_use_id']), at: 100, durationMs: c!.e['duration_ms'] })!
    expect(call.invocations).toEqual([{ run: 'wfw1a', role: 'probe-worker', key: null, noKey: true, parent: 'probe-parent', expanded: [] }])
    expect(call.workers).toEqual(['worker-d56b769f19d04e12'])
    expect(call.began).toBeCloseTo(100 - 4.422, 5)
  })

  it('a detached call: the flags before the redirection, and no worker named', () => {
    const [c] = bashCalls(recordedSession('2.1.330', 'workflow-detached-worker-alive-at-result.ndjson'))
    const call = startingCallOf({ toolName: 'Bash', toolInput: c!.e['tool_input'], response: c!.e['tool_response'], callId: 'x', at: 100, durationMs: c!.e['duration_ms'] })!
    expect(call.invocations).toEqual([{ run: 'wfw1d', role: 'probe-worker', key: null, noKey: true, parent: 'probe-parent', expanded: [] }])
    expect(call.workers).toEqual([])
  })

  it('a nested call: the parent the shell expands is not known', () => {
    const events = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
    const calls = bashCalls(events)
    // The main agent's `treecontext run --help`, the subagent's call and the
    // outer worker's.
    expect(calls).toHaveLength(3)
    const outer = runInvocationsOf(commandOf(calls.find((c) => typeof c.e['agent_id'] === 'string')!.e))
    expect(outer).toHaveLength(1)
    expect(outer[0]!.run).toBe('wfw1f')
    expect(outer[0]!.parent).toBeNull()
    expect(outer[0]!.expanded).toEqual(['parent'])
  })

  it('reads several runs in one command, flags with =, and no other tool', () => {
    expect(runInvocationsOf("cd x && treecontext run --run=a --role r --key k -- claude -p; /usr/bin/treecontext run --run 'b c' --role \"q\" --no-key -- x").map((i) => [i.run, i.role, i.key, i.noKey]))
      .toEqual([['a', 'r', 'k', false], ['b c', 'q', null, true]])
    // A mention is no invocation: another command's argument.
    expect(runInvocationsOf('echo treecontext run --run a')).toEqual([])
    expect(startingCallOf({ toolName: 'Read', toolInput: { command: 'treecontext run --run a' }, response: '', callId: 'x', at: 1, durationMs: 1 })).toBeNull()
    expect(doorLineWorkersOf('ok\ntreecontext: the a worker of the run "r" (session worker-0123456789abcdef, key "k") exited\nnot treecontext: (session worker-ffffffffffffffff)')).toEqual(['worker-0123456789abcdef'])
  })
})

// ── The tie, on a registry ──────────────────────────────────────────────

const T = 1_790_000_000
interface Reg { db: DatabaseSync; path: string }
async function registry(): Promise<Reg> {
  const path = join(tmp(), 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  await store.close()
  const db = new DatabaseSync(path)
  defers.push(() => db.close())
  return { db, path }
}
const subagent = (r: Reg, session: string, agent: string, run: string | null, at = T): void => {
  r.db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run) VALUES (?, ?, 'workflow-subagent', ?, ?)").run(session, agent, at, run)
}
const worker = (r: Reg, id: string, t: { run: string; role: string; key?: string | null; parent: string }, at: number, extra: { client?: string } = {}): void => {
  r.db.prepare(`INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, door, identity, run, run_key, parent_session, parent_src, parent_declared, client_sessions)
    VALUES (?, 'worker', ?, ?, 'worker', 'ticket', 'declared', ?, ?, ?, 'declared', ?, ?)`)
    .run(id, t.role, at, t.run, t.key ?? null, t.parent, JSON.stringify({ id: t.parent }), extra.client ? JSON.stringify([{ id: extra.client, linked_by: 'session-start hook', at }]) : null)
}
const call = (id: string, at: number, inv: { run: string; role: string; noKey?: boolean; key?: string; parent?: string }, workers: string[] = [], began: number | null = at - 1): StartingCall =>
  ({ call: id, at, began, invocations: [{ run: inv.run, role: inv.role, key: inv.key ?? null, noKey: inv.noKey ?? false, parent: inv.parent ?? null, expanded: [] }], workers })
// The tie as the registry holds it, and the run its registration reads
// through the tie (D1004): never a copy on the worker's row, which stays null.
const tieOf = (r: Reg, id: string): { started_by: string | null; started_by_src: string | null; started_by_call: string | null; run_of_starter: string | null } => {
  const row = r.db.prepare("SELECT started_by, started_by_src, started_by_call, worker_of_run FROM session_registry WHERE session_id = ? AND agent_id = 'worker'").get(id) as { started_by: string | null; started_by_src: string | null; started_by_call: string | null; worker_of_run: string | null }
  expect(row.worker_of_run, 'no copy of the run on the worker\'s row').toBeNull()
  const { worker_of_run: _copy, ...tie } = row
  return { ...tie, run_of_starter: legOf(r.db as never, { sessionId: id, agentId: 'worker' })?.startedBy?.workflowRun ?? null }
}

describe('the tie of a worker to the call that started it', () => {
  it('by the door line: the worker it names, of the run and role the command spells, started while the call ran; and the run of the subagent', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', 'wf_1')
    worker(r, 'worker-aaaaaaaaaaaaaaaa', { run: 'wfw', role: 'probe', parent: 's1' }, T + 1)
    expect(noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: call('toolu_1', T + 5, { run: 'wfw', role: 'probe' }, ['worker-aaaaaaaaaaaaaaaa'], T) })).toBe(true)
    expect(tieOf(r, 'worker-aaaaaaaaaaaaaaaa')).toEqual({ started_by: 'a1', started_by_src: TIED_BY_DOOR_LINE, started_by_call: 'toolu_1', run_of_starter: 'wf_1' })
  })

  it('by the command, for a call whose output named nobody: the one worker its window and ticket allow, registered after the call returned', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', 'wf_1')
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: { ...call('toolu_1', T, { run: 'wfw1d', role: 'probe-worker', noKey: true, parent: 'p' }), background: true } })
    worker(r, 'worker-bbbbbbbbbbbbbbbb', { run: 'wfw1d', role: 'probe-worker', parent: 'p' }, T + 2)
    // Another worker of another ticket, and one too late, are not it.
    worker(r, 'worker-cccccccccccccccc', { run: 'wfw1d', role: 'other', parent: 'p' }, T + 2)
    expect(tieOf(r, 'worker-bbbbbbbbbbbbbbbb').started_by).toBeNull()
    expect(tieWorkerStarts(r.db as never, T + 3)).toBe(1)
    expect(tieOf(r, 'worker-bbbbbbbbbbbbbbbb')).toEqual({ started_by: 'a1', started_by_src: TIED_BY_COMMAND, started_by_call: 'toolu_1', run_of_starter: 'wf_1' })
    expect(tieOf(r, 'worker-cccccccccccccccc').started_by).toBeNull()
    // Idempotent: a second pass ties nothing more and changes nothing.
    expect(tieWorkerStarts(r.db as never, T + 4)).toBe(0)
  })

  it('never by the command where two calls could each have started either worker, nor outside the window', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', 'wf_1')
    subagent(r, 's1', 'a2', 'wf_1')
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: call('toolu_1', T, { run: 'w', role: 'r', noKey: true }) })
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a2', call: call('toolu_2', T, { run: 'w', role: 'r', noKey: true }) })
    worker(r, 'worker-1111111111111111', { run: 'w', role: 'r', parent: 'x' }, T + 1)
    worker(r, 'worker-2222222222222222', { run: 'w', role: 'r', parent: 'x' }, T + 1)
    worker(r, 'worker-3333333333333333', { run: 'z', role: 'r', parent: 'x' }, T + TIE_WINDOW_AFTER_SEC + 5)
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: call('toolu_3', T, { run: 'z', role: 'r', noKey: true }) })
    expect(tieWorkerStarts(r.db as never, T + 200)).toBe(0)
    for (const id of ['worker-1111111111111111', 'worker-2222222222222222', 'worker-3333333333333333']) expect(tieOf(r, id).started_by).toBeNull()
  })

  it('a worker that starts a worker: its client session is the starter, and the run goes down the chain once the outer is tied', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', null)
    worker(r, 'worker-0000000000000001', { run: 'c', role: 'outer', parent: 's1' }, T + 1, { client: 'claude-outer' })
    worker(r, 'worker-0000000000000002', { run: 'c', role: 'inner', parent: 'claude-outer' }, T + 2)
    // The inner call comes from the outer worker's own client session.
    expect(noteStartingCall(r.db as never, { sessionId: 'claude-outer', agentId: null, call: call('toolu_in', T + 3, { run: 'c', role: 'inner' }, ['worker-0000000000000002']) })).toBe(true)
    expect(tieOf(r, 'worker-0000000000000002')).toEqual({ started_by: 'worker-0000000000000001', started_by_src: TIED_BY_DOOR_LINE, started_by_call: 'toolu_in', run_of_starter: null })
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: call('toolu_out', T + 4, { run: 'c', role: 'outer' }, ['worker-0000000000000001']) })
    expect(tieOf(r, 'worker-0000000000000001').run_of_starter).toBeNull()
    // The subagent is placed in its run later (D669): both workers read that
    // run through their ties at once, no pass needed (D1004).
    r.db.prepare("UPDATE session_registry SET workflow_run = 'wf_9' WHERE agent_id = 'a1'").run()
    expect(tieOf(r, 'worker-0000000000000001').run_of_starter).toBe('wf_9')
    expect(tieOf(r, 'worker-0000000000000002').run_of_starter).toBe('wf_9')
    const ws = workersOfRun(r.db as never, 'wf_9', ['a1'])
    expect(ws.map((w) => [w.id, w.under, w.underKind, w.parentsDiffer])).toEqual([
      ['worker-0000000000000001', 'a1', 'subagent', true],
      // Its ticket declares the outer worker's client session: the same parent.
      ['worker-0000000000000002', 'worker-0000000000000001', 'worker', false],
    ])
  })

  it('D1004: a copy of the run an earlier build of beta.5 kept on a worker\'s row is cleared by the next pass, and was never what the run read', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', 'wf_new')
    worker(r, 'worker-0000000000000009', { run: 'c', role: 'r', parent: 'x' }, T + 1)
    r.db.prepare("UPDATE session_registry SET started_by = 'a1', started_by_src = ?, worker_of_run = 'wf_old' WHERE session_id = 'worker-0000000000000009'").run(TIED_BY_DOOR_LINE)
    expect(workersOfRun(r.db as never, 'wf_old', []).map((w) => w.id)).toEqual([])
    expect(workersOfRun(r.db as never, 'wf_new', ['a1']).map((w) => w.id)).toEqual(['worker-0000000000000009'])
    expect(tieWorkerStarts(r.db as never, T + 2)).toBe(0)
    expect(tieOf(r, 'worker-0000000000000009').run_of_starter).toBe('wf_new')
  })

  it('the field check of the door line: a foreground call that waited for its worker and reported no door line raises it; a door line clears it', async () => {
    const r = await registry()
    subagent(r, 's1', 'a1', 'wf_1')
    worker(r, 'worker-1212121212121212', { run: 'w', role: 'r', parent: 'x' }, T + 1)
    r.db.prepare("UPDATE session_registry SET stopped_at = ? WHERE session_id = 'worker-1212121212121212'").run(T + 3)
    // A detached call (its output sent elsewhere) owes no door line: nothing raised.
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: { ...call('toolu_d', T + 4, { run: 'w', role: 'r' }), detaches: true } })
    expect(tieOf(r, 'worker-1212121212121212').started_by_src).toBe(TIED_BY_COMMAND)
    expect(readFindings(r.db as never)).toEqual([])
    worker(r, 'worker-3434343434343434', { run: 'v', role: 'r', parent: 'x' }, T + 10)
    r.db.prepare("UPDATE session_registry SET stopped_at = ? WHERE session_id = 'worker-3434343434343434'").run(T + 12)
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: { ...call('toolu_f', T + 13, { run: 'v', role: 'r' }, [], T + 9), detaches: false } })
    expect(readFindings(r.db as never).map((f) => [f.id, f.at, f.task, f.clearedAt])).toEqual([['worker-door-line', T + 13, 'toolu_f', null]])
    worker(r, 'worker-5656565656565656', { run: 'u', role: 'r', parent: 'x' }, T + 20)
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a1', call: call('toolu_l', T + 25, { run: 'u', role: 'r' }, ['worker-5656565656565656'], T + 19) })
    expect(readFindings(r.db as never)[0]!.clearedAt).toBe(T + 25)
  })

  it('the main agent\'s own call starts no workflow\'s worker', async () => {
    const r = await registry()
    expect(noteStartingCall(r.db as never, { sessionId: 's1', agentId: null, call: call('toolu_1', T, { run: 'w', role: 'r' }) })).toBe(false)
  })
})

describe('the read of a run\'s workers', () => {
  it('a worker no call was tied to sits under the lane its ticket declares, marked declared, and a tied worker is listed once', async () => {
    const r = await registry()
    subagent(r, 's1', 'a2', 'wf_1')
    worker(r, 'worker-dddddddddddddddd', { run: 'n', role: 'builder', parent: 'a2' }, T + 1)
    worker(r, 'worker-eeeeeeeeeeeeeeee', { run: 'n', role: 'builder', parent: 'a2' }, T + 2)
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a2', call: call('toolu_1', T + 3, { run: 'n', role: 'builder' }, ['worker-eeeeeeeeeeeeeeee']) })
    const ws = workersOfRun(r.db as never, 'wf_1', ['a2'])
    expect(ws.map((w) => [w.id, w.under, w.placedBy, w.parentsDiffer])).toEqual([
      ['worker-dddddddddddddddd', 'a2', 'declared', false],
      ['worker-eeeeeeeeeeeeeeee', 'a2', TIED_BY_DOOR_LINE, false],
    ])
    expect(ws.every(workerStillGoing)).toBe(true)
    // A worker whose declared parent is no lane of the run is not the run's.
    worker(r, 'worker-ffffffffffffffff', { run: 'n', role: 'builder', parent: 'elsewhere' }, T + 4)
    expect(workersOfRun(r.db as never, 'wf_1', ['a2'])).toHaveLength(2)
  })

  it('the starter travels with a worker\'s registration through a run\'s export facts', async () => {
    const r = await registry()
    subagent(r, 's1', 'a2', 'wf_1')
    worker(r, 'worker-abababababababab', { run: 'n', role: 'builder', parent: 's1' }, T + 1)
    noteStartingCall(r.db as never, { sessionId: 's1', agentId: 'a2', call: call('toolu_1', T + 3, { run: 'n', role: 'builder' }, ['worker-abababababababab']) })
    const leg = legOf(r.db as never, { sessionId: 'worker-abababababababab', agentId: 'worker' })!
    expect(leg.startedBy).toEqual({ lane: 'a2', src: TIED_BY_DOOR_LINE, call: 'toolu_1', workflowRun: 'wf_1' })
    const facts = JSON.parse(JSON.stringify(legFactsOf(leg))) as Record<string, unknown>
    expect(facts['started_by']).toEqual({ lane: 'a2', src: TIED_BY_DOOR_LINE, call: 'toolu_1', workflow_run: 'wf_1' })
    expect(legFromFacts(facts)!.startedBy).toEqual(leg.startedBy)
  })
})

describe('migration 46 on a store at 45', () => {
  it('adds the columns behind the backup, keeps every registration as it was with nothing tied, and is idempotent', async () => {
    const dir = tmp()
    const path = join(dir, 'treecontext.db')
    climbTo44(path, 45)
    const raw = new DatabaseSync(path)
    try {
      expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(45)
      raw.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, run) VALUES ('worker-1', 'worker', 'builder', ?, 'worker', 'r')").run(T)
    } finally { raw.close() }
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    await store.close()
    const db = new DatabaseSync(path)
    try {
      expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(54)
      expect(existsSync(`${path}.pre-migration-v45.bak`)).toBe(true)
      const cols = (db.prepare('PRAGMA table_info(session_registry)').all() as Array<{ name: string }>).map((c) => c.name)
      expect(cols).toEqual(expect.arrayContaining(['worker_calls', 'started_by', 'started_by_src', 'started_by_call', 'worker_of_run']))
      expect(db.prepare("SELECT agent_type, run, started_by, worker_of_run, worker_calls FROM session_registry WHERE session_id = 'worker-1'").get())
        .toEqual({ agent_type: 'builder', run: 'r', started_by: null, worker_of_run: null, worker_calls: null })
      // Done again (a marker rolled back), it changes nothing.
      const again = openNodeSqlite(path)
      try { migration46.up(again as never) } finally { again.close() }
      expect((db.prepare('PRAGMA table_info(session_registry)').all() as unknown[]).length).toBe(cols.length)
    } finally { db.close() }
    const bak = new DatabaseSync(`${path}.pre-migration-v45.bak`, { readOnly: true })
    try { expect((bak.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(45) } finally { bak.close() }
  })
})

// ── Recordings with more than one worker, through the hooks ─────────────

const world = (): RunWorld => ({ defer: (f: () => unknown) => { defers.push(f) } }) as RunWorld
const workerSessions = (events: Events): Set<string> => new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are a')).map((e) => String(e['session_id'])))
const doorLine = (e: Record<string, unknown>): string | null => /\(session (worker-[0-9a-f]+)\)/.exec(String((e['tool_response'] as Record<string, unknown>)['stdout'] ?? ''))?.[1] ?? null
const ticketOf = (command: string, parent: string): TicketFields => {
  const inv = runInvocationsOf(command)[0]!
  return { run: inv.run!, role: inv.role!, noKey: true, parent: { id: inv.parent ?? parent } }
}

/** Replay a recording, running the real door with the stand-in before each
 *  waited subagent call's PostToolUse, the recorded worker sessions left
 *  out; the bridge gives each call's output the test door's worker. */
async function replayWithWaitedWorkers(w: RunWorld, file: string): Promise<{ events: Events; fired: ReplayedEvent[]; byAgent: Map<string, string[]>; run: string; resultAt: number }> {
  await openRunWorld(w, { sessionStart: false })
  const events = recordedSession('2.1.330', file)
  const skip = workerSessions(events)
  const launch = workflowLaunchOf(events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_name'], events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_response'])!
  const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  const bridge: Record<string, string> = {}
  const byAgent = new Map<string, string[]>()
  const fired: ReplayedEvent[] = []
  let next = 0
  const until = (to: number): void => {
    const from = next
    fired.push(...replayRecordedSession(w, events, { lines: (l, e) => l >= from && l < to && !skip.has(String(e['session_id'])), doorWorkerSessions: bridge }))
    next = to
  }
  let n = 0
  for (const c of bashCalls(events).filter((x) => typeof x.e['agent_id'] === 'string')) {
    until(c.line)
    const out = await runWorker(w, { spawner: 'wrapper', ticket: ticketOf(commandOf(c.e), 'probe-parent'), prompt: 'ok', plan: { first: { notes: 1, print: 'ok' } } }, `w${++n}`)
    expect(out.exitCode, out.stderr).toBe(0)
    bridge[doorLine(c.e)!] = out.sessionId!
    byAgent.set(String(c.e['agent_id']), [...(byAgent.get(String(c.e['agent_id'])) ?? []), out.sessionId!])
  }
  until(resultAt + 1)
  return { events, fired, byAgent, run: launch.run, resultAt }
}

const besideOf = (fired: ReplayedEvent[], line: number): string => {
  const out = fired.find((f) => f.line === line)!.stdout.join('').trim()
  return (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
}
async function readRun(w: RunWorld, run: string): Promise<{ count: number; tree: Array<{ lane: string; marked: string; workers: Array<{ lane: string; started_by: string; reading: string; summary_pointer?: string; workers?: unknown[] }> }> }> {
  const client = await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  return (reply['run_read'] as Record<string, unknown>)['workers'] as never
}

describe('recorded workflows with workers, through the hooks (2.1.330)', () => {
  it('two subagents with one worker each: each worker under its own subagent, and the line counts 2 workers apart from them', async () => {
    const w = world()
    const { fired, byAgent, run, resultAt } = await replayWithWaitedWorkers(w, 'workflow-2-subagents-1-worker-each.ndjson')
    expect([...byAgent.values()].map((ws) => ws.length)).toEqual([1, 1])
    expect(besideOf(fired, resultAt)).toContain('; 2 workers apart from them.')
    const tree = await readRun(w, run)
    expect(tree.count).toBe(2)
    expect(new Map(tree.tree.map((t) => [t.lane, t.workers.map((x) => x.lane)]))).toEqual(byAgent)
    for (const t of tree.tree) {
      expect(t.marked).toBe('subagent')
      for (const x of t.workers) { expect(x.reading).toBe('ended with a summary'); expect(x.summary_pointer).toEqual(expect.any(String)) }
    }
  }, 240_000)

  it('two subagents running 2 and 3 workers one after another: 5 workers, each under the subagent that ran it', async () => {
    const w = world()
    const { fired, byAgent, run, resultAt } = await replayWithWaitedWorkers(w, 'workflow-2-subagents-chains-of-2-and-3-workers.ndjson')
    expect([...byAgent.values()].map((ws) => ws.length).sort()).toEqual([2, 3])
    expect(besideOf(fired, resultAt)).toContain('; 5 workers apart from them.')
    const tree = await readRun(w, run)
    expect(tree.count).toBe(5)
    expect(new Map(tree.tree.map((t) => [t.lane, t.workers.map((x) => x.lane)]))).toEqual(byAgent)
  }, 300_000)

  it('a worker that starts a worker: the inner one under the outer, the outer under the subagent, both of the workflow\'s run', async () => {
    const w = world()
    await openRunWorld(w, { sessionStart: false })
    const events = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
    const launchEvent = events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
    const launch = workflowLaunchOf(launchEvent['tool_name'], launchEvent['tool_response'])!
    const calls = bashCalls(events)
    const outerCall = calls.find((c) => typeof c.e['agent_id'] === 'string')!
    const innerCall = calls.find((c) => c.e['agent_id'] === undefined && c.e['session_id'] !== events[0]!['session_id'])!
    const outerClient = String(innerCall.e['session_id'])
    const innerClient = [...workerSessions(events)].find((s) => s !== outerClient)!
    const outerStart = events.findIndex((e) => e['session_id'] === outerClient)
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    const subagent = String(outerCall.e['agent_id'])
    const main = String(events[0]!['session_id'])
    let next = 0
    const bridge: Record<string, string> = {}
    const until = (to: number, env?: Record<string, string>, only?: (s: string) => boolean): void => {
      const from = next
      replayRecordedSession(w, events, { lines: (l, e) => l >= from && l < to && String(e['session_id']) !== innerClient && (only === undefined || only(String(e['session_id']))), doorWorkerSessions: bridge, ...(env ? { env } : {}) })
      next = to
    }
    until(outerStart)
    // The outer worker: the real door, its ticket declaring the launching
    // session as the subagent's shell would ($CLAUDE_CODE_SESSION_ID); it
    // runs until its own client's events (the recorded outer worker, linked
    // to its lane by its session-start hook through the ticket and lane the
    // door handed it) have made the inner call.
    const gate = join(w.home!, 'outer-gate')
    let release!: () => void
    const released = new Promise<void>((r) => { release = r })
    let ready!: () => void
    const waiting = new Promise<void>((r) => { ready = r })
    const outerTicket: TicketFields = { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: main } }
    const outer: Promise<Outcome> = runWorker(w, { spawner: 'wrapper', ticket: outerTicket, prompt: 'outer', plan: { first: { notes: 1, waitFor: gate, print: 'outer' } } }, 'outer', async () => {
      const t = Date.now() + 60_000
      while (!existsSync(`${gate}.ready`) && Date.now() < t) await new Promise((r) => setTimeout(r, 25))
      ready(); await released
    })
    defers.push(() => { writeFileSync(gate, ''); release(); return outer.catch(() => undefined) })
    await waiting
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    const outerReg = db.prepare("SELECT session_id FROM session_registry WHERE kind = 'worker' AND run = 'wfw1f'").get() as { session_id: string }
    db.close()
    // What the door hands its worker's client: the ticket its flags minted
    // (the same fields) and the lane it registered.
    const outerEnv = { TREECONTEXT_TICKET: mintTicket(outerTicket), TREECONTEXT_WORKER_SESSION: outerReg.session_id }
    until(innerCall.line, outerEnv, (s) => s === outerClient)
    next = outerStart
    until(innerCall.line, undefined, (s) => s !== outerClient)
    // The inner worker, its ticket declaring the outer worker's own client
    // session, as the outer worker's shell would.
    const inner = await runWorker(w, { spawner: 'wrapper', ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: outerClient } }, prompt: 'inner', plan: { first: { notes: 1, print: 'inner' } } }, 'inner')
    expect(inner.exitCode, inner.stderr).toBe(0)
    bridge[doorLine(innerCall.e)!] = inner.sessionId!
    const mark = next
    until(outerCall.line, outerEnv, (s) => s === outerClient)
    next = mark
    until(outerCall.line, undefined, (s) => s !== outerClient)
    writeFileSync(gate, ''); release()
    const outerOut = await outer
    expect(outerOut.exitCode, outerOut.stderr).toBe(0)
    bridge[doorLine(outerCall.e)!] = outerOut.sessionId!
    until(resultAt + 1, undefined, (s) => s !== outerClient)
    const tree = await readRun(w, launch.run)
    expect(tree.count).toBe(2)
    expect(tree.tree).toHaveLength(1)
    expect(tree.tree[0]!.lane).toBe(subagent)
    expect(tree.tree[0]!.workers.map((x) => x.lane)).toEqual([outerOut.sessionId])
    const nested = tree.tree[0]!.workers[0]!.workers as Array<{ lane: string; started_by: string; parents_differ?: string }>
    expect(nested.map((x) => [x.lane, x.started_by])).toEqual([[inner.sessionId, outerOut.sessionId]])
    // Its ticket declares the outer worker's client session: the same lane.
    expect(nested[0]!.parents_differ).toBeUndefined()
  }, 300_000)
})

describe('a detached worker, tied where its evidence is complete (workflow-detached-worker-alive-at-result, 2.1.330)', () => {
  /** The recording to its result, the door started (and left running)
   *  right after the call's PostToolUse or after the subagent's stop; the
   *  worker's tie after the stop and after the result. */
  async function detached(startAfter: 'call' | 'stop'): Promise<{ afterStop: string | null; afterResult: string | null }> {
    const w = world()
    await openRunWorld(w, { sessionStart: false })
    const events = recordedSession('2.1.330', 'workflow-detached-worker-alive-at-result.ndjson')
    const skip = workerSessions(events)
    const [c] = bashCalls(events)
    const agent = String(c!.e['agent_id'])
    const stopAt = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null)
    let next = 0
    const until = (to: number): void => { const from = next; replayRecordedSession(w, events, { lines: (l, e) => l >= from && l < to && !skip.has(String(e['session_id'])) }); next = to }
    const gate = join(w.home!, 'gate')
    let release!: () => void
    const released = new Promise<void>((r) => { release = r })
    let ready!: () => void
    const waiting = new Promise<void>((r) => { ready = r })
    const start = (): Promise<Outcome> => runWorker(w, { spawner: 'wrapper', ticket: ticketOf(commandOf(c!.e), 'probe-parent'), prompt: 'late', plan: { first: { notes: 1, waitFor: gate } } }, 'detached', async () => {
      const t = Date.now() + 60_000
      while (!existsSync(`${gate}.ready`) && Date.now() < t) await new Promise((r) => setTimeout(r, 25))
      ready(); await released
    })
    let run: Promise<Outcome> | null = null
    defers.push(() => { writeFileSync(gate, ''); release(); return run?.catch(() => undefined) })
    until(c!.line + 1)
    if (startAfter === 'call') { run = start(); await waiting }
    until(stopAt + 1)
    if (startAfter === 'stop') { run = start(); await waiting }
    const tie = (): string | null => {
      const d = new DatabaseSync(w.dbPath!, { readOnly: true })
      try { return (d.prepare("SELECT started_by FROM session_registry WHERE kind = 'worker'").get() as { started_by: string | null }).started_by } finally { d.close() }
    }
    const afterStop = tie()
    until(resultAt + 1)
    return { afterStop, afterResult: tie() }
  }
  const starter = (): string => String(bashCalls(recordedSession('2.1.330', 'workflow-detached-worker-alive-at-result.ndjson'))[0]!.e['agent_id'])

  it('a worker registered after its call returned is tied at its subagent\'s stop', async () => {
    expect(await detached('call')).toEqual({ afterStop: starter(), afterResult: starter() })
  }, 120_000)

  it('one registered only after the stop (an order no recording holds, constructed) is tied at the result', async () => {
    expect(await detached('stop')).toEqual({ afterStop: null, afterResult: starter() })
  }, 120_000)
})
