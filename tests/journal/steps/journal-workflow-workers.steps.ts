/**
 * journal-workflow-briefs, the workers a workflow's subagent starts (unit
 * 18: D508, D530, D531, D633). Registered beside the briefs' own steps in
 * the feature's shard.
 *
 * Every workflow is a session recorded from Claude Code 2.1.330
 * (tests/fixtures/claude-code-hooks/2.1.330, its README's section), replayed
 * event by event through the commands install wires (`replayRecordedSession`):
 * the subagent's Bash call that ran `treecontext run`, its PostToolUse with
 * the command and the output, the subagent's start and stop, the /clear,
 * the result. The worker itself is the journal's own: the test mints its
 * ticket with the scenario's role, key and parent and runs the real door
 * (`treecontext run`, through `runWorker`) with the hook-less stand-in
 * worker, at the place in the recording where the client ran it: before
 * the PostToolUse of a call that waited for it, after the PostToolUse of a
 * call that left it running detached. The worker's own Claude Code session
 * in the recording (a `claude -p` process: SessionStart to SessionEnd under
 * its own session id) is not replayed: the stand-in is that worker.
 *
 * The bridge (standins.ts, `doorWorkerSessions`): a waited call's recorded
 * output names the recording's worker session in the door's line; the test's
 * door minted another, so that one id is replaced in the call's reported
 * output and nowhere else.
 *
 * A subagent the scenario names ("agent-a2") is the recording's subagent
 * that made the call, by its agent id; "the session s1" is the recording's
 * launching session, which a subagent's shell gives a worker as
 * `$CLAUDE_CODE_SESSION_ID` (the README's new facts of 2.1.330).
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { type RunWorld, stringSteps, openRunWorld } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, runWorker, type ReplayedEvent, type Outcome, type WorkerSpec } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_WITH_SUMMARY, OUTCOME_PHANTOM } from '../../../src/subagent-endings.js'
import { runInvocationsOf } from '../../../src/worker-starts.js'
import { drainStaging } from '../capture-harness.js'
import { mintTicket, TICKET_ENV, type TicketFields } from '../../../src/ticket.js'
import { NOTICED_BY_STATUS } from '../../../src/persistence/leg-registry.js'
import { hostProbe } from '../../../src/persistence/process-probe.js'
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { parentsDifferLine } from '../../../src/run-read.js'

const VERSION = '2.1.330'

export interface WorkflowWorkersWorld extends RunWorld {
  /** The subagent a first Given names, before the workflow is replayed. */
  pendingStarter?: string
  wk?: {
    file: string
    events: Array<Record<string, unknown>>
    /** The workflow's run, its launch's task and the result's line. */
    run: string
    resultAt: number
    /** The recorded starting calls, in order. */
    calls: StartingCallAt[]
    /** Names the scenario gives, to the recording's ids. */
    names: Record<string, string>
    /** The workers the test's door ran, in the order of their calls. */
    workers: string[]
    /** What the replay fired, and the line beside the result. */
    fired: ReplayedEvent[]
    beside?: string
    read?: Record<string, unknown>
    /** The worker each named subagent started. */
    byName?: Record<string, string>
    /** A worker still running: lets it finish. */
    finish?: () => Promise<Outcome>
    /** The bridge a scenario set for its later lines. */
    bridge?: Record<string, string>
    /** The moments just before and after the status call read the registry. */
    statusAt?: number[]
    next: number
  }
}

interface StartingCallAt { line: number; agent: string; session: string; recordedWorker: string | null; command: string }

const sql = <T>(w: RunWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** The recording's calls that ran `treecontext run` from a subagent's lane. */
function startingCallsOf(events: Array<Record<string, unknown>>): StartingCallAt[] {
  return events.flatMap((e, line) => {
    if (e['hook_event_name'] !== 'PostToolUse' || e['tool_name'] !== 'Bash' || typeof e['agent_id'] !== 'string') return []
    const command = String((e['tool_input'] as Record<string, unknown>)['command'] ?? '')
    if (!/\btreecontext run\b/.test(command)) return []
    const out = (e['tool_response'] as Record<string, unknown>)['stdout']
    const m = typeof out === 'string' ? /\(session (worker-[0-9a-f]+)[,)]/.exec(out) : null
    return [{ line, agent: String(e['agent_id']), session: String(e['session_id']), recordedWorker: m?.[1] ?? null, command }]
  })
}

/** The recording's worker sessions: a `claude -p` the door framed, by its
 *  first prompt ("treecontext: you are a one-off ... worker of the run", or
 *  for a keyed ticket "treecontext: you are the builder worker of the run"). */
function workerSessionsOf(events: Array<Record<string, unknown>>): Set<string> {
  return new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are '))
    .map((e) => String(e['session_id'])))
}

function launchOf(events: Array<Record<string, unknown>>): { run: string; taskId: string | null } {
  const at = events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
  return workflowLaunchOf(at['tool_name'], at['tool_response'])!
}

async function recordWorkflow(w: WorkflowWorkersWorld, file: string): Promise<void> {
  await openRunWorld(w, { sessionStart: false })
  const events = recordedSession(VERSION, file)
  const launch = launchOf(events)
  const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(resultAt, `${file} holds the workflow's result`).toBeGreaterThan(-1)
  try { clientRunFilesBeside(w, VERSION, file) } catch { /* a recording with no run files */ }
  w.wk = { file, events, run: launch.run, resultAt, calls: startingCallsOf(events), names: {}, workers: [], fired: [], next: 0 }
}

/** Replay the recording's lines from where the last replay stopped up to
 *  `until` (not included), the worker sessions left out. */
function replayUntil(w: WorkflowWorkersWorld, until: number, bridge: Record<string, string> = {}): void {
  const wk = w.wk!
  const skip = workerSessionsOf(wk.events)
  const from = wk.next
  wk.fired.push(...replayRecordedSession(w, wk.events, {
    lines: (l, e) => l >= from && l < until && !skip.has(String(e['session_id'])),
    doorWorkerSessions: bridge,
  }))
  wk.next = Math.max(from, until)
}

function bridgeOf(w: WorkflowWorkersWorld): Record<string, string> {
  const out: Record<string, string> = { ...w.wk!.bridge }
  w.wk!.calls.forEach((c, i) => { if (c.recordedWorker !== null && w.wk!.workers[i] !== undefined) out[c.recordedWorker] = w.wk!.workers[i]! })
  return out
}

const spec = (ticket: TicketFields, plan: WorkerSpec['plan'] = { first: { notes: 1, label: 'worker note', print: 'done' } }): WorkerSpec =>
  ({ spawner: 'wrapper', ticket, prompt: 'Reply with only the word ok.', plan })

/** A waited call: the door runs its worker to its end before the call's
 *  PostToolUse, which is then replayed with the bridge. */
async function waitedWorker(w: WorkflowWorkersWorld, call: StartingCallAt, ticket: TicketFields): Promise<string> {
  replayUntil(w, call.line, bridgeOf(w))
  expect(call.recordedWorker, 'a waited call: its output names the worker').not.toBeNull()
  const out = await runWorker(w, spec(ticket), `worker-${w.wk!.workers.length + 1}`)
  expect(out.exitCode, out.stderr).toBe(0)
  expect(out.sessionId).toMatch(/^worker-[0-9a-f]+$/)
  w.wk!.workers.push(out.sessionId!)
  replayUntil(w, call.line + 1, bridgeOf(w))
  return out.sessionId!
}

/** A worker the door starts now and that runs until `finish`: the stand-in
 *  writes its rows, then waits on a gate file; `registered` resolves once
 *  it waits (its door registered it before it ran). */
function runningWorker(w: WorkflowWorkersWorld, ticket: TicketFields, name: string, label: string, print: string): { registered: Promise<string>; finish: () => Promise<Outcome> } {
  const gate = join(w.home!, `gate-${name}`)
  let release!: () => void
  const released = new Promise<void>((r) => { release = r })
  let ready!: () => void
  const waiting = new Promise<void>((r) => { ready = r })
  const outcome = runWorker(w, spec(ticket, { first: { notes: 1, label, waitFor: gate, print } }), name, async () => {
    const until = Date.now() + 60_000
    while (!existsSync(`${gate}.ready`) && Date.now() < until) await new Promise((r) => setTimeout(r, 25))
    ready()
    await released
  })
  let finished: Promise<Outcome> | null = null
  const finish = (): Promise<Outcome> => { finished ??= (writeFileSync(gate, ''), release(), outcome); return finished }
  w.defer(() => { void finish().catch(() => undefined) })
  const registered = waiting.then(() => {
    const rows = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE kind = 'worker' AND agent_id = 'worker' AND run = ? ORDER BY started_at DESC LIMIT 1", ticket.run)
    expect(rows, 'the door registered the worker').toHaveLength(1)
    return rows[0]!.session_id
  })
  return { registered, finish }
}

/** The process that started `pid` (its parent), as the OS reports it. */
function parentOf(pid: number): number {
  const out = process.platform === 'win32'
    ? execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").ParentProcessId`], { encoding: 'utf8' })
    : execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' })
  const ppid = Number(out.trim())
  expect(ppid, `the parent of ${pid}`).toBeGreaterThan(1)
  return ppid
}

/** The added context the prompt hook gave beside the result. */
function besideOf(fired: ReplayedEvent[], line: number): string {
  const f = fired.find((x) => x.line === line)
  expect(f, 'the result reached the prompt hook').toBeDefined()
  for (const out of f!.stdout) {
    for (const l of out.split('\n')) {
      try {
        const ctx = ((JSON.parse(l) as Record<string, unknown>)['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
        if (typeof ctx === 'string') return ctx
      } catch { /* not the hook's JSON */ }
    }
  }
  throw new Error('no line beside the result')
}

function resultArrives(w: WorkflowWorkersWorld): void {
  replayUntil(w, w.wk!.resultAt + 1, bridgeOf(w))
  w.wk!.beside = besideOf(w.wk!.fired, w.wk!.resultAt)
}

async function readTheRun(w: WorkflowWorkersWorld): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  w.wk!.read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: w.wk!.run } }))
  return w.wk!.read
}

interface TreeWorker {
  lane: string; marked: string; started_by: string; started_by_marked: string; placed_by: string; placed_by_mark?: string
  parent: { declared: string | null; mark: string }; parents_differ?: string; reading: string; summary_pointer?: string; workers?: TreeWorker[]
}
interface Tree { count: number; tree: Array<{ lane: string; marked: string; workers: TreeWorker[] }> }

function treeOf(w: WorkflowWorkersWorld): Tree {
  const rr = w.wk!.read?.['run_read'] as Record<string, unknown> | undefined
  expect(rr, `the read carries run_read: ${JSON.stringify(w.wk!.read).slice(0, 300)}`).toBeDefined()
  return rr!['workers'] as Tree
}

/** Every worker the reply lists, wherever in the tree, with the lane it is under. */
function listed(w: WorkflowWorkersWorld): Array<{ under: string; entry: TreeWorker }> {
  const out: Array<{ under: string; entry: TreeWorker }> = []
  const walk = (under: string, ws: TreeWorker[]): void => { for (const e of ws) { out.push({ under, entry: e }); walk(e.lane, e.workers ?? []) } }
  for (const top of treeOf(w).tree) walk(top.lane, top.workers)
  return out
}

const named = (w: WorkflowWorkersWorld, name: string): string => {
  const id = w.wk!.names[name]
  expect(id, `the scenario's "${name}" names a lane of the recording`).toBeDefined()
  return id!
}

// D507, D1004: a worker's lane names the lane that started it; the run is
// that starter's, which plain SQL reads by following the ties up to the
// workflow's subagent (a worker's starter may be a worker) and reading the
// run its registration names. No copy of the run sits on the worker's row.
const RUN_THROUGH_TIES = `WITH RECURSIVE up(lane, depth) AS (
    SELECT started_by, 0 FROM session_registry WHERE session_id = ? AND agent_id = 'worker' AND kind = 'worker'
    UNION ALL SELECT r.started_by, up.depth + 1 FROM session_registry r JOIN up ON r.session_id = up.lane AND r.agent_id = 'worker' AND r.kind = 'worker' WHERE up.depth < 64)
  SELECT s.workflow_run AS run FROM up JOIN session_registry s ON s.agent_id = up.lane AND s.agent_id != '' AND s.workflow_run IS NOT NULL LIMIT 1`
const WORKERS_THROUGH_TIES = `WITH RECURSIVE down(id) AS (
    SELECT r.session_id FROM session_registry r JOIN session_registry s ON r.started_by = s.agent_id AND s.agent_id != '' WHERE s.workflow_run = ? AND r.kind = 'worker' AND r.agent_id = 'worker'
    UNION SELECT r.session_id FROM session_registry r JOIN down ON r.started_by = down.id AND r.kind = 'worker' AND r.agent_id = 'worker')
  SELECT id AS session_id FROM down`
const runThroughTies = (w: RunWorld, worker: string): string | null => sql<{ run: string }>(w, RUN_THROUGH_TIES, worker)[0]?.run ?? null

const registration = (w: RunWorld, worker: string): { started_by: string | null; worker_of_run: string | null; parent_session: string | null; parent_src: string | null; parent_declared: string | null; ended: string | null; noticed_at: number | null; noticed_by: string | null; stopped_at: number | null } => {
  const rows = sql<ReturnType<typeof registration>>(w, "SELECT started_by, worker_of_run, parent_session, parent_src, parent_declared, ended, noticed_at, noticed_by, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = 'worker' AND kind = 'worker'", worker)
  expect(rows, `the worker ${worker} is registered`).toHaveLength(1)
  return rows[0]!
}

export const workflowWorkersDefiner = (reg: Registry<WorkflowWorkersWorld>): void => {
  const define = stringSteps(reg)

  // ── D508: a worker either side of a /clear ───────────────────────────
  // workflow-worker-before-and-after-clear (2.1.330): the subagent "before"
  // starts a worker that runs across the /clear (its call's PostToolUse
  // arrives under the new session), the subagent "after" waits out the
  // /clear and then starts its worker, in the new session.

  define(/^a workflow whose subagent "(agent-a\d)" starts one headless worker before a `\/clear` and whose subagent "(agent-a\d)" starts one after it$/, async (w, first, second) => {
    await recordWorkflow(w, 'workflow-worker-before-and-after-clear.ndjson')
    const { events, calls } = w.wk!
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(clearAt).toBeGreaterThan(-1)
    expect(calls).toHaveLength(2)
    // Each call by the line its PreToolUse was sent at (the hooks install
    // writes do not register PreToolUse: it is read here, never replayed).
    const pre = (c: StartingCallAt): number => events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === c.agent && (e['tool_input'] as Record<string, unknown>)?.['command'] === c.command)
    const before = calls.find((c) => pre(c) < clearAt)!
    const after = calls.find((c) => pre(c) > clearAt)!
    expect(before, 'a call made before the /clear').toBeDefined()
    expect(after, 'a call made after the /clear').toBeDefined()
    expect(before.agent).not.toBe(after.agent)
    // The first call reports after the /clear, under the new session id.
    expect(before.line).toBeGreaterThan(clearAt)
    expect(before.session).not.toBe(String(events[0]!['session_id']))
    w.wk!.names[first!] = before.agent
    w.wk!.names[second!] = after.agent
    const ticket = (run: string): TicketFields => ({ run, role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } })
    // The first worker starts when its call is made, before the /clear, and
    // runs across it; the second is run when its call is made, after.
    replayUntil(w, pre(before) + 1)
    const one = runningWorker(w, ticket('wfw1e'), 'before-clear', 'one', 'one')
    const oneId = await one.registered
    replayUntil(w, after.line)
    const twoOut = await runWorker(w, spec(ticket('wfw1e')), 'after-clear')
    expect(twoOut.exitCode, twoOut.stderr).toBe(0)
    const bridge: Record<string, string> = { [before.recordedWorker!]: oneId, [after.recordedWorker!]: twoOut.sessionId! }
    replayUntil(w, after.line + 1, bridge)
    replayUntil(w, before.line, bridge)
    expect((await one.finish()).exitCode).toBe(0)
    replayUntil(w, before.line + 1, bridge)
    w.wk!.byName = { [first!]: oneId, [second!]: twoOut.sessionId! }
    w.wk!.workers.push(oneId, twoOut.sessionId!)
    w.wk!.bridge = bridge
  })

  define(/^the workflow's result arrives$/, (w) => {
    resultArrives(w)
  })

  define(/^a reader of the store by plain SQL finds the (first|second) worker's lane naming the subagent "(agent-a\d)" and the workflow's run$/, (w, which, name) => {
    const worker = w.wk!.workers[which === 'first' ? 0 : 1]!
    expect(worker).toBe(w.wk!.byName![name!])
    const r = registration(w, worker)
    expect(r.started_by).toBe(named(w, name!))
    expect(runThroughTies(w, worker)).toBe(w.wk!.run)
    expect(r.worker_of_run, 'no second copy of the run on the worker\'s row').toBeNull()
  })

  define(/^the same reader finds the second worker's lane naming the subagent "(agent-a\d)" and the workflow's run$/, (w, name) => {
    expect(w.wk!.workers[1]).toBe(w.wk!.byName![name!])
    const r = registration(w, w.wk!.workers[1]!)
    expect(r.started_by).toBe(named(w, name!))
    expect(runThroughTies(w, w.wk!.workers[1]!)).toBe(w.wk!.run)
    expect(r.worker_of_run).toBeNull()
  })

  define(/^the same reader finds (\d+) worker lanes naming the one workflow's run$/, (w, n) => {
    const rows = sql<{ session_id: string }>(w, WORKERS_THROUGH_TIES, w.wk!.run)
    expect(rows.map((r) => r.session_id).sort()).toEqual([...w.wk!.workers].sort())
    expect(rows).toHaveLength(Number(n))
  })

  // ── D530: the run closes at its result with a worker still going ─────
  // workflow-detached-worker-alive-at-result (2.1.330): the subagent starts
  // a worker with `nohup treecontext run ... > /dev/null 2>&1 &`; its call
  // returns at once with no output, so nothing in it names the worker. The
  // test's door is started right after that PostToolUse, with the ticket the
  // command spells, and is still running when the result is replayed.

  define(/^a workflow subagent "(agent-a\d)" that started a headless worker left running detached$/, async (w, name) => {
    await recordWorkflow(w, 'workflow-detached-worker-alive-at-result.ndjson')
    const { calls } = w.wk!
    expect(calls).toHaveLength(1)
    const call = calls[0]!
    expect(call.command).toMatch(/^nohup treecontext run --run wfw1d --role probe-worker --no-key --parent probe-parent .*&$/)
    expect(call.recordedWorker).toBeNull()
    expect((w.wk!.events[call.line]!['tool_response'] as Record<string, unknown>)['stdout']).toBe('')
    w.wk!.names[name!] = call.agent
    replayUntil(w, call.line + 1)
    const worker = runningWorker(w, { run: 'wfw1d', role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } }, 'detached', 'detached note', 'late')
    w.wk!.workers.push(await worker.registered)
    w.wk!.finish = worker.finish
  })

  define(/^the workflow's result arrives with that worker still going$/, (w) => {
    resultArrives(w)
    const r = registration(w, w.wk!.workers[0]!)
    expect(r.stopped_at, 'the worker is still going at the result').toBeNull()
    expect(r.ended).toBeNull()
  })

  define(/^an agent that reads the workflow's run sees the run closed$/, async (w) => {
    await readTheRun(w)
    expect((w.wk!.read!['run_read'] as { facts: { state: string } }).facts.state).toBe('closed')
  })

  define(/^the agent sees the worker under "(agent-a\d)" reading "not yet ended"$/, (w, name) => {
    const all = listed(w)
    expect(all).toHaveLength(1)
    expect(all[0]!.under).toBe(named(w, name!))
    expect(all[0]!.entry.lane).toBe(w.wk!.workers[0])
    expect(all[0]!.entry.reading).toBe(OUTCOME_LIVE)
  })

  define(/^the line beside the workflow's result says a worker is still going$/, (w) => {
    const agent = w.wk!.calls[0]!.agent
    expect(w.wk!.beside).toContain(`; 1 worker apart from them.`)
    expect(w.wk!.beside).toContain(`a worker of "${agent}" is still going`)
  })

  // ── D507: workers among default subagents, waited for ────────────────
  // workflow-3-subagents-second-starts-1-worker and ...-2-workers (2.1.330,
  // recordings 1g and 1h, D811): three default subagents, only the second
  // runs `treecontext run --run login-rework --role builder --key
  // login-form --parent "$CLAUDE_CODE_SESSION_ID" ... -- claude -p` and
  // waits, once or twice one after the other; workflow-1-subagent-1-worker
  // (2.1.330): one subagent, one worker. Each worker is the test's door
  // run with the ticket the recorded command spells, the parent the
  // launching session as the subagent's shell gives it, before the call's
  // PostToolUse; a keyed worker writes its checkpoint, as each recorded one
  // did.

  const WAITED: Record<string, string> = {
    '3|1': 'workflow-3-subagents-second-starts-1-worker.ndjson',
    '1|1': 'workflow-1-subagent-1-worker.ndjson',
    '3|2': 'workflow-3-subagents-second-starts-2-workers.ndjson',
  }

  const waitedWorkflow = async (w: WorkflowWorkersWorld, subagents: number, workers: number): Promise<string> => {
    const file = WAITED[`${subagents}|${workers}`]
    expect(file, `no recording of ${subagents} subagents and ${workers} workers`).toBeDefined()
    await recordWorkflow(w, file!)
    const { events, calls } = w.wk!
    const main = String(events[0]!['session_id'])
    const started = events.filter((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'workflow-subagent').map((e) => String(e['agent_id']))
    expect(started, 'the default subagents the recording starts').toHaveLength(subagents)
    expect(calls, 'the starting calls').toHaveLength(workers)
    const starters = [...new Set(calls.map((c) => c.agent))]
    expect(starters, 'one subagent starts them all').toHaveLength(1)
    started.forEach((id, i) => { w.wk!.names[`subagent ${i + 1}`] = id })
    for (const call of calls) {
      const inv = runInvocationsOf(call.command)
      expect(inv).toHaveLength(1)
      const parent = inv[0]!.parent === '$CLAUDE_CODE_SESSION_ID' ? main : inv[0]!.parent!
      const ticket: TicketFields = inv[0]!.key !== null
        ? { run: inv[0]!.run!, role: inv[0]!.role!, key: inv[0]!.key, parent: { id: parent } }
        : { run: inv[0]!.run!, role: inv[0]!.role!, noKey: true, parent: { id: parent } }
      replayUntil(w, call.line, bridgeOf(w))
      expect(call.recordedWorker, 'a waited call: its output names the worker').not.toBeNull()
      const plan = { first: { notes: 1, label: 'worker note', ...(inv[0]!.key !== null ? { checkpoint: 'built: ok' } : {}), print: 'ok' } }
      const out = await runWorker(w, spec(ticket, plan), `worker-${w.wk!.workers.length + 1}`)
      expect(out.exitCode, out.stderr).toBe(0)
      w.wk!.workers.push(out.sessionId!)
      replayUntil(w, call.line + 1, bridgeOf(w))
    }
    return starters[0]!
  }

  define(/^a workflow of (3) default subagents whose second subagent starts (1) headless worker through `treecontext run` with a ticket naming the role "(builder)" and the key "(login-form)", waits for it, and ends with a final message$/, async (w, n, k, role, key) => {
    const starter = await waitedWorkflow(w, Number(n), Number(k))
    expect(starter, 'the second subagent started is the one that starts the worker').toBe(w.wk!.names['subagent 2'])
    w.wk!.names['the second subagent'] = starter
    const inv = runInvocationsOf(w.wk!.calls[0]!.command)[0]!
    expect([inv.role, inv.key]).toEqual([role, key])
    const stop = w.wk!.events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === starter)
    expect(stop?.['last_assistant_message'], 'it ends with a final message').toMatch(/\S/)
  })

  define(/^the workflow's result arrives and the agent that launched the workflow reads the workflow's run$/, async (w) => {
    resultArrives(w)
    // What the server's drain does before any agent reads: the staged
    // calls land in their lanes.
    await drainStaging(w)
    await readTheRun(w)
  })

  define(/^a reader of the store by plain SQL finds the worker's lane holding its own rows and its summary and no row of the subagent$/, (w) => {
    const worker = w.wk!.workers[0]!
    const rows = sql<{ kind: string | null; agent: string | null }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes WHERE session_key = ?", worker)
    expect(rows.filter((r) => r.kind === 'subagent-summary'), 'its summary').toHaveLength(1)
    expect(rows.filter((r) => r.kind !== 'subagent-summary').length, 'its own rows').toBeGreaterThan(0)
    const subagent = named(w, 'the second subagent')
    expect(rows.filter((r) => r.agent === subagent), 'no row of the subagent').toEqual([])
  })

  define(/^a reader of the store by plain SQL finds the worker's lane naming the second subagent as the one that started it and the workflow's run$/, (w) => {
    const r = registration(w, w.wk!.workers[0]!)
    expect([r.started_by, runThroughTies(w, w.wk!.workers[0]!), r.worker_of_run]).toEqual([named(w, 'the second subagent'), w.wk!.run, null])
  })

  define(/^a reader of the store by plain SQL finds the second subagent's lane holding the call that started the worker and no row whose writer is the worker$/, (w) => {
    const subagent = named(w, 'the second subagent')
    const rows = sql<{ tool_use_id: string | null; session_key: string }>(w, "SELECT json_extract(metadata_json, '$.tool_use_id') AS tool_use_id, session_key FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", subagent)
    // The call by its id: the recorded PostToolUse that ran `treecontext run`.
    const call = w.wk!.events[w.wk!.calls[0]!.line]!
    expect(rows.filter((r) => r.tool_use_id === call['tool_use_id']), 'the starting call').toHaveLength(1)
    const worker = w.wk!.workers[0]!
    expect(rows.filter((r) => r.session_key === worker), 'no row of the worker').toEqual([])
  })

  define(/^the agent sees (4) lanes, (3) marked subagent and (1) marked worker, the worker listed under the second subagent and naming it as its starter, without opening any lane's rows$/, (w, all, subagents, workers) => {
    const read = w.wk!.read!
    const lanes = (read['lanes'] ?? []) as Array<{ agent_id: string }>
    expect(lanes.map((l) => l.agent_id).sort(), 'the subagents\' lanes').toEqual([w.wk!.names['subagent 1'], w.wk!.names['subagent 2'], w.wk!.names['subagent 3']].sort())
    const counts = (read['run_read'] as { counts: { subagents: number; workers: number } }).counts
    expect([counts.subagents, counts.workers]).toEqual([Number(subagents), Number(workers)])
    expect(counts.subagents + counts.workers).toBe(Number(all))
    const tree = treeOf(w).tree
    expect(tree.map((t) => [t.lane, t.marked])).toEqual([[named(w, 'the second subagent'), 'subagent']])
    const entry = tree[0]!.workers
    expect(entry.map((x) => [x.lane, x.marked, x.started_by, x.started_by_marked])).toEqual([[w.wk!.workers[0], 'worker', named(w, 'the second subagent'), 'subagent']])
    // The read is the run's skeleton: no captured tool call of any lane in it.
    const nodes = (read['nodes'] ?? []) as Array<{ content?: string }>
    expect(nodes.filter((x) => String(x.content ?? '').startsWith('Tool: ')).length, 'a lane\'s rows opened').toBe(0)
    expect(read['form']).toBe('skeleton')
  })

  define(/^a reader of the store by plain SQL finds the worker's registration carrying the role "(builder)" and the key "(login-form)" marked declared, unchanged from the ticket$/, (w, role, key) => {
    const [r] = sql<{ agent_type: string; run: string; run_key: string; key_src: string }>(w, "SELECT agent_type, run, run_key, key_src FROM session_registry WHERE session_id = ? AND agent_id = 'worker'", w.wk!.workers[0]!)
    expect(r).toEqual({ agent_type: role, run: 'login-rework', run_key: key, key_src: 'declared' })
  })

  define(/^a workflow of (\d+) default subagents?, one of which starts (\d+) headless workers? through `treecontext run` and waits for them$/, async (w, n, k) => {
    const starter = await waitedWorkflow(w, Number(n), Number(k))
    w.wk!.names['the starter'] = starter
  })

  define(/^the line beside the workflow's result counts (\d+) subagents? and, apart from them, (\d+) workers?$/, (w, n, k) => {
    const beside = w.wk!.beside!
    expect(beside, beside).toMatch(new RegExp(`: ${n} subagents?, `))
    expect(beside).toContain(`; ${k} worker${Number(k) === 1 ? '' : 's'} apart from them.`)
  })

  define(/^an agent that reads the workflow's run sees the (\d+) workers? listed under the subagent that started them$/, async (w, k) => {
    await readTheRun(w)
    const all = listed(w)
    expect(all.map((x) => x.entry.lane)).toEqual(w.wk!.workers)
    expect(all).toHaveLength(Number(k))
    for (const x of all) expect([x.under, x.entry.started_by]).toEqual([named(w, 'the starter'), named(w, 'the starter')])
  })

  // ── D530: a chain of workers ─────────────────────────────────────────
  // workflow-worker-starts-a-worker (2.1.330): the subagent's Bash call runs
  // `treecontext run` (the outer worker, its ticket declaring the launching
  // session, as `$CLAUDE_CODE_SESSION_ID` gives it); the outer worker's own
  // Claude Code session makes a Bash call that runs `treecontext run` again
  // (the inner worker, declaring the outer worker's client session); the
  // inner answers, then the outer, then the subagent stops. The outer
  // worker's recorded events are replayed as its client sent them, with the
  // ticket and lane the test's door handed it; the inner worker's are not
  // (the stand-in is that worker).

  define(/^a workflow subagent "(agent-a\d)" that starts a headless worker, that worker starting the next, (2) workers in all$/, async (w, name, n) => {
    await recordWorkflow(w, 'workflow-worker-starts-a-worker.ndjson')
    const { events } = w.wk!
    const main = String(events[0]!['session_id'])
    // The calls that ran `treecontext run` from the subagent's lane or a
    // worker's session (the main agent's own `treecontext run --help`
    // before the launch started nothing).
    const bash = events.flatMap((e, line) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && /\btreecontext run\b/.test(String((e['tool_input'] as Record<string, unknown>)['command']))
      && (typeof e['agent_id'] === 'string' || e['session_id'] !== main) ? [{ line, e }] : []))
    expect(bash, 'two starting calls: the subagent\'s and its worker\'s').toHaveLength(Number(n))
    const outerCall = bash.find((c) => typeof c.e['agent_id'] === 'string')!
    const innerCall = bash.find((c) => c.e['agent_id'] === undefined && c.e['session_id'] !== main)!
    const outerClient = String(innerCall.e['session_id'])
    const innerClient = [...workerSessionsOf(events)].find((x) => x !== outerClient)!
    expect(innerClient).toBeDefined()
    const outerStart = events.findIndex((e) => e['session_id'] === outerClient)
    const doorLine = (e: Record<string, unknown>): string => /\(session (worker-[0-9a-f]+)\)/.exec(String((e['tool_response'] as Record<string, unknown>)['stdout'] ?? ''))![1]!
    w.wk!.names[name!] = String(outerCall.e['agent_id'])
    let next = 0
    const bridge: Record<string, string> = {}
    const until = (to: number, env?: Record<string, string>, only?: (x: string) => boolean): void => {
      const from = next
      w.wk!.fired.push(...replayRecordedSession(w, events, { lines: (l, e) => l >= from && l < to && String(e['session_id']) !== innerClient && (only === undefined || only(String(e['session_id']))), doorWorkerSessions: bridge, ...(env ? { env } : {}) }))
      next = to
    }
    until(outerStart)
    // The outer worker: the real door, left running until its client's
    // recorded events have made the inner call.
    const outerTicket: TicketFields = { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: main } }
    const outer = runningWorker(w, outerTicket, 'outer', 'outer note', 'outer')
    const outerId = await outer.registered
    const outerEnv = { [TICKET_ENV]: mintTicket(outerTicket), TREECONTEXT_WORKER_SESSION: outerId }
    until(innerCall.line, outerEnv, (x) => x === outerClient)
    next = outerStart
    until(innerCall.line, undefined, (x) => x !== outerClient)
    // The inner worker, its ticket declaring the outer worker's client
    // session, as the outer worker's shell gives it.
    const inner = await runWorker(w, spec({ run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: outerClient } }), 'inner')
    expect(inner.exitCode, inner.stderr).toBe(0)
    bridge[doorLine(innerCall.e)] = inner.sessionId!
    const mark = next
    until(outerCall.line, outerEnv, (x) => x === outerClient)
    next = mark
    until(outerCall.line, undefined, (x) => x !== outerClient)
    expect((await outer.finish()).exitCode).toBe(0)
    bridge[doorLine(outerCall.e)] = outerId
    w.wk!.workers.push(outerId, inner.sessionId!)
    w.wk!.bridge = bridge
    // The rest replays from the subagent's call on, the two worker sessions
    // left out as replayUntil leaves them.
    w.wk!.next = next
  })

  define(/^the workflow's result arrives and an agent reads the workflow's run from the top$/, async (w) => {
    resultArrives(w)
    await readTheRun(w)
  })

  define(/^the agent's reply carries all (2) workers, each with its own lane and summary, each saying it is a worker and naming the lane that started it$/, (w, n) => {
    const all = listed(w)
    expect(all.map((x) => x.entry.lane).sort()).toEqual([...w.wk!.workers].sort())
    expect(all).toHaveLength(Number(n))
    expect(treeOf(w).count).toBe(Number(n))
    for (const { under, entry } of all) {
      expect(entry.marked).toBe('worker')
      expect(entry.started_by, `${entry.lane} names the lane that started it`).toBe(under)
      expect([entry.reading, typeof entry.summary_pointer], `${entry.lane}'s summary`).toEqual([OUTCOME_WITH_SUMMARY, 'string'])
      expect(sql(w, "SELECT 1 FROM nodes WHERE node_id = ? AND session_key = ?", entry.summary_pointer!, entry.lane), `${entry.lane}'s summary is in its own lane`).toHaveLength(1)
    }
  })

  define(/^the agent sees the first worker under "(agent-a\d)" and worker number (2) under worker number (1)$/, (w, name, last, parent) => {
    const tree = treeOf(w).tree
    expect(tree.map((t) => t.lane)).toEqual([named(w, name!)])
    const first = tree[0]!.workers
    expect(first.map((x) => x.lane)).toEqual([w.wk!.workers[Number(parent) - 1]])
    expect((first[0]!.workers ?? []).map((x) => x.lane)).toEqual([w.wk!.workers[Number(last) - 1]])
  })

  // ── D530, D633: a worker that outlived the result ────────────────────
  // workflow-detached-worker-alive-at-result (2.1.330), as for the run that
  // closes with a worker still going: the result is replayed while the
  // test's door runs its worker.

  define(/^a closed workflow run whose worker under "(agent-a\d)" reads "not yet ended", on this host$/, async (w, name) => {
    await recordWorkflow(w, 'workflow-detached-worker-alive-at-result.ndjson')
    const [call] = w.wk!.calls
    expect(w.wk!.calls).toHaveLength(1)
    w.wk!.names[name!] = call!.agent
    replayUntil(w, call!.line + 1)
    const worker = runningWorker(w, { run: 'wfw1d', role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } }, 'outlived', 'outlived note', 'lint clean')
    w.wk!.workers.push(await worker.registered)
    w.wk!.finish = worker.finish
    resultArrives(w)
    await readTheRun(w)
    expect((w.wk!.read!['run_read'] as { facts: { state: string } }).facts.state).toBe('closed')
    const all = listed(w)
    expect(all.map((x) => [x.under, x.entry.lane, x.entry.reading])).toEqual([[call!.agent, w.wk!.workers[0], OUTCOME_LIVE]])
    // Registered on this host, by its process.
    expect(sql(w, "SELECT host FROM session_registry WHERE session_id = ? AND agent_id = 'worker'", w.wk!.workers[0]!)).toEqual([{ host: hostname() }])
  })

  define(/^the worker finishes with its last output "lint clean"$/, async (w) => {
    const out = await w.wk!.finish!()
    expect(out.exitCode, out.stderr).toBe(0)
  })

  define(/^an agent that reads the workflow's run sees the worker under "(agent-a\d)" with its summary "lint clean", no longer reading "not yet ended"$/, async (w, name) => {
    await readTheRun(w)
    const all = listed(w)
    expect(all).toHaveLength(1)
    expect([all[0]!.under, all[0]!.entry.lane]).toEqual([named(w, name!), w.wk!.workers[0]])
    expect(all[0]!.entry.reading).toBe(OUTCOME_WITH_SUMMARY)
    expect(all[0]!.entry.reading).not.toBe(OUTCOME_LIVE)
    const [row] = sql<{ content: string }>(w, 'SELECT content FROM nodes WHERE node_id = ?', all[0]!.entry.summary_pointer!)
    expect(row?.content).toContain('lint clean')
  })

  // Its door is gone first (killed from outside, nothing of it left to
  // write the worker's end), then the worker's process exits on its own:
  // no summary, no exit time, its registration as the door left it.
  define(/^the worker's process exits without a summary and the status call next reads the registry on this host$/, async (w) => {
    const worker = w.wk!.workers[0]!
    const [reg] = sql<{ pid: number | null }>(w, 'SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = \'worker\'', worker)
    expect(reg?.pid, 'the worker\'s process is on record').not.toBeNull()
    const door = parentOf(reg!.pid!)
    process.kill(door, 'SIGKILL')
    const until = Date.now() + 30_000
    while (hostProbe.exists(door) && Date.now() < until) await new Promise((r) => setTimeout(r, 25))
    await w.wk!.finish!().catch(() => undefined)
    while (hostProbe.exists(reg!.pid!) && Date.now() < until + 30_000) await new Promise((r) => setTimeout(r, 25))
    expect(hostProbe.exists(reg!.pid!), 'the worker\'s process has exited').toBe(false)
    expect(registration(w, worker).ended, 'nothing retired it yet').toBeNull()
    w.wk!.statusAt = [Date.now() / 1000]
    const client = w.client ?? await mcpOver(w)
    parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
    w.wk!.statusAt.push(Date.now() / 1000)
  })

  define(/^an agent that reads the workflow's run sees the worker under "(agent-a\d)" no longer reading "not yet ended"$/, async (w, name) => {
    await readTheRun(w)
    const all = listed(w)
    expect(all.map((x) => [x.under, x.entry.lane])).toEqual([[named(w, name!), w.wk!.workers[0]]])
    expect(all[0]!.entry.reading).toBe(OUTCOME_PHANTOM)
  })

  define(/^a reader of the worker's registration by plain SQL finds it retired as a phantom, with the moment it was noticed, the status call as what noticed it, and no summary row and no exit time$/, (w) => {
    const worker = w.wk!.workers[0]!
    const r = registration(w, worker)
    expect([r.ended, r.noticed_by, r.stopped_at]).toEqual(['phantom', NOTICED_BY_STATUS, null])
    const [from, to] = w.wk!.statusAt!
    expect(r.noticed_at!).toBeGreaterThanOrEqual(from! - 1)
    expect(r.noticed_at!).toBeLessThanOrEqual(to! + 1)
    expect(sql(w, "SELECT 1 FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", worker)).toEqual([])
  })

  // ── D531, D633: the call and the ticket's declared parent ────────────
  // workflow-1-subagent-1-worker (2.1.330): the subagent's Bash call runs
  // `treecontext run` and waits; its output's door line names the worker.

  const oneCallWorkflow = async (w: WorkflowWorkersWorld, name: string, parent: string): Promise<void> => {
    await recordWorkflow(w, 'workflow-1-subagent-1-worker.ndjson')
    const { calls } = w.wk!
    expect(calls).toHaveLength(1)
    w.wk!.names[name] = calls[0]!.agent
    w.wk!.names['the launching session'] = String(w.wk!.events[0]!['session_id'])
    const id = parent === 'subagent' ? calls[0]!.agent : parent === 'session' ? String(w.wk!.events[0]!['session_id']) : parent
    await waitedWorker(w, calls[0]!, { run: 'wfw1a', role: 'probe-worker', noKey: true, parent: { id } })
    // The workflow's result arrives: the run is read after it.
    resultArrives(w)
  }

  define(/^a workflow subagent "(agent-a\d)" whose lane holds the captured call that started a headless worker$/, (w, name) => {
    w.pendingStarter = name!
  })

  define(/^the worker's ticket declares as its parent the session "(s\d)"$/, async (w, s) => {
    // The session a subagent's shell names (`$CLAUDE_CODE_SESSION_ID`): the
    // recording's launching session.
    await oneCallWorkflow(w, w.pendingStarter!, 'session')
    w.wk!.names[s!] = w.wk!.names['the launching session']!
  })

  define(/^the worker's ticket declares as its parent the name "([^"]+)"$/, async (w, name) => {
    await oneCallWorkflow(w, w.pendingStarter!, name!)
    w.wk!.names[name!] = name!
  })

  define(/^the worker's ticket declares as its parent the subagent "(agent-a\d)"$/, async (w, name) => {
    expect(name).toBe(w.pendingStarter)
    await oneCallWorkflow(w, name!, 'subagent')
  })

  define(/^an agent reads the workflow's run$/, async (w) => {
    await readTheRun(w)
  })

  define(/^the agent sees the worker under "(agent-a\d)"$/, (w, name) => {
    const all = listed(w)
    expect(all.map((x) => x.entry.lane)).toEqual([w.wk!.workers[0]])
    expect(all[0]!.under).toBe(named(w, name!))
    expect(all[0]!.entry.started_by).toBe(named(w, name!))
    expect(all[0]!.entry.placed_by_mark).toBeUndefined()
  })

  define(/^the agent sees (the session "s\d"|the name "[^"]+") beside the worker as its parent marked declared, and a line saying the two parents differ$/, (w, declared) => {
    const id = named(w, /"([^"]+)"/.exec(declared!)![1]!)
    const e = listed(w)[0]!.entry
    expect(e.parent).toEqual({ declared: id, mark: 'declared' })
    expect(e.parents_differ).toBeDefined()
    expect(e.parents_differ).toContain(`its ticket declares the parent "${id}", marked declared`)
    expect(e.parents_differ).toMatch(/the two parents differ$/)
  })

  define(/^a reader of the worker's registration by plain SQL finds (the session "s\d"|the name "[^"]+") as its parent, unchanged, as the ticket declared it$/, (w, declared) => {
    const id = named(w, /"([^"]+)"/.exec(declared!)![1]!)
    const r = registration(w, w.wk!.workers[0]!)
    // Unchanged: the id the ticket declared, never the subagent the read
    // places it under; and the declaration kept whole as the ticket made it
    // (D294's `parent_declared`, the parent marked declared). A session a
    // hook registered is also linked by that same id (D294: `parent_src`
    // reads `hook` for the session, `declared` for a name no hook knew).
    expect(r.parent_session).toBe(id)
    expect(r.started_by).not.toBe(id)
    expect((JSON.parse(r.parent_declared!) as Record<string, unknown>)['id']).toBe(id)
    expect(r.parent_src).toBe(declared!.startsWith('the session') ? 'hook' : 'declared')
  })

  define(/^the agent's reply lists the worker exactly once, under "(agent-a\d)"$/, (w, name) => {
    const text = JSON.stringify(w.wk!.read)
    const all = listed(w)
    expect(all).toHaveLength(1)
    expect(all[0]!.under).toBe(named(w, name!))
    expect(all[0]!.entry.lane).toBe(w.wk!.workers[0])
    expect(treeOf(w).count).toBe(1)
    // Once in the whole reply's tree: no second entry for the declared parent.
    expect(text.split(`"lane":"${w.wk!.workers[0]!}"`)).toHaveLength(2)
  })

  define(/^the agent's reply carries no line saying the worker's two parents differ$/, (w) => {
    // The needle is the line's own ending, as the read composes it.
    expect(parentsDifferLine(w.wk!.workers[0]!, named(w, 'agent-a2'))).toMatch(/the two parents differ$/)
    // step-lint: allow unearned-absence -- the line above proves the needle is the ending the read's own composer writes
    expect(JSON.stringify(w.wk!.read)).not.toContain('the two parents differ')
    expect(listed(w)[0]!.entry.parents_differ).toBeUndefined()
  })

  // ── D531: a worker whose starting call no lane holds ─────────────────
  // workflow-1-subagent-1-call (2.1.328): one default subagent that ran
  // `echo one` and started nothing. The worker is the journal's: its ticket
  // declares the subagent as its parent, and no lane holds its call.

  define(/^a headless worker whose ticket declares the parent "(agent-a\d)" and whose starting call no lane of the workflow holds$/, async (w, name) => {
    await openRunWorld(w, { sessionStart: false })
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const launch = launchOf(events)
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    try { clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson') } catch { /* none */ }
    const subagent = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_id'])
    w.wk = { file: 'workflow-1-subagent-1-call.ndjson', events, run: launch.run, resultAt, calls: [], names: { [name!]: subagent }, workers: [], fired: [], next: 0 }
    expect(events.filter((e) => e['hook_event_name'] === 'PostToolUse' && /treecontext run/.test(JSON.stringify(e['tool_input'] ?? '')))).toEqual([])
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === subagent)
    replayUntil(w, stop)
    const out = await runWorker(w, spec({ run: 'night-build', role: 'builder', key: 'login-form', parent: { id: subagent } }), 'by-ticket')
    expect(out.exitCode, out.stderr).toBe(0)
    w.wk.workers.push(out.sessionId!)
    replayUntil(w, resultAt + 1)
  })

  define(/^the agent sees the worker under "(agent-a\d)", marked declared$/, (w, name) => {
    const all = listed(w)
    expect(all).toHaveLength(1)
    expect(all[0]!.under).toBe(named(w, name!))
    expect(all[0]!.entry.lane).toBe(w.wk!.workers[0])
    expect(all[0]!.entry.placed_by_mark).toBe('declared')
    expect(all[0]!.entry.reading).toBe(OUTCOME_WITH_SUMMARY)
    expect(registration(w, w.wk!.workers[0]!).started_by).toBeNull()
  })

}
