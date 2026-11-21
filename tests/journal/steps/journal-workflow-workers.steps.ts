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
import { OUTCOME_LIVE, OUTCOME_WITH_SUMMARY } from '../../../src/subagent-endings.js'
import type { TicketFields } from '../../../src/ticket.js'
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
    const m = typeof out === 'string' ? /\(session (worker-[0-9a-f]+)\)/.exec(out) : null
    return [{ line, agent: String(e['agent_id']), session: String(e['session_id']), recordedWorker: m?.[1] ?? null, command }]
  })
}

/** The recording's worker sessions: a `claude -p` the door framed, by its
 *  first prompt ("treecontext: you are a one-off ... worker of the run"). */
function workerSessionsOf(events: Array<Record<string, unknown>>): Set<string> {
  return new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are a'))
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
    expect(r.worker_of_run).toBe(w.wk!.run)
  })

  define(/^the same reader finds the second worker's lane naming the subagent "(agent-a\d)" and the workflow's run$/, (w, name) => {
    expect(w.wk!.workers[1]).toBe(w.wk!.byName![name!])
    const r = registration(w, w.wk!.workers[1]!)
    expect(r.started_by).toBe(named(w, name!))
    expect(r.worker_of_run).toBe(w.wk!.run)
  })

  define(/^the same reader finds (\d+) worker lanes naming the one workflow's run$/, (w, n) => {
    const rows = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE kind = 'worker' AND agent_id = 'worker' AND worker_of_run = ?", w.wk!.run)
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

  define(/^a reader of the worker's registration by plain SQL finds (the session "s\d"|the name "[^"]+") as its parent, unchanged and marked declared$/, (w, declared) => {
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
