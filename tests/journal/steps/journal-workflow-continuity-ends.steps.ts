/**
 * journal-workflow-continuity: what happens to a workflow's run and its
 * subagents when the session around it is cleared, ends, or is killed
 * (unit 5: D489, D519, D528, D637, D648, D649, D652, D712; the store's side
 * is src/session-ends.ts). The rest of the feature is held open in
 * tests/journal/wip-register.ts, each with why.
 *
 * Every Given is a session recorded from Claude Code
 * (tests/fixtures/claude-code-hooks) replayed event by event through the
 * commands install wires (`replayRecordedSession`), each event with the
 * hook's own clock set to the moment the scenario's steps name
 * (hook-clock.mjs): no payload is written by hand. A prefix of a recording
 * is a session that has not got further.
 *  - step A of terminal-clear-stop-restart (2.1.327): a workflow of 3
 *    launched at line 15, its subagents started at lines 16, 18 and 19 and
 *    each mid-call when the developer types /clear: the client's session
 *    end event with the reason "clear" at line 26, the new session's start
 *    at line 27;
 *  - session-killed-with-workflow-running (2.1.328): a workflow of 3 whose
 *    subagents are all mid-call (lines 0 to 13) when the session's process
 *    is killed, no end event sent; the next session starts in the same
 *    checkout at line 15. The killed session's client is a stand-in process
 *    that runs its session-start hook and exits (`client: 'passing'`): the
 *    process the hook records as its client is gone afterwards, as a killed
 *    client's is. The next session's client is a stand-in that stays alive
 *    (`lingering`). Both stand-ins are node running a script where Claude
 *    Code's npm install keeps its entry script (standins.ts
 *    clientStandInScript), so the product recognises them as it recognises
 *    a real client; every other hook's parent is this test's own process,
 *    which is no client, and records nothing.
 *
 *  - terminal-exit-with-workflow-running (2.1.330, a terminal session): a
 *    workflow of 3 launched at line 9, its subagents started at lines 10,
 *    15 and 16; the first (s1) finishes at line 22, the other two (s2 and
 *    s3) are each inside a call that has not returned (a PreToolUse and no
 *    PostToolUse, lines 17 and 18); the client's session end event with the
 *    reason "prompt_input_exit" is the last line, 23. The recording holds no
 *    next session, so the session that starts in that checkout is the
 *    startup event of another 2.1.330 recording of the same probe
 *    (terminal-clear-with-subagents-running, line 0), a payload the client
 *    sent and not one written here.
 *
 *  - terminal-clear-with-subagents-running (2.1.330, a terminal session):
 *    a workflow of 3 whose first subagent has stopped and whose other two
 *    are each inside a call (a PreToolUse and no PostToolUse) at the
 *    /clear; their calls and stops, and the result, arrive under the new
 *    session id. Its 3|1|2 row of the D489 outline; step A of
 *    terminal-clear-stop-restart is its 3|0|3 row and D490's Given.
 *  - terminal-two-clears-with-subagents-running (2.1.330): the same with two
 *    /clears, the two still working writing nothing in the middle session
 *    and finishing in the third.
 *
 * An agent reading a run reads it through the export tool's `run`, served
 * over the store (`mcpOver`), with the reader's clock (only Date) set to the
 * moment named. A reader of the store by plain SQL reads the file with
 * node:sqlite, read-only.
 *
 * The scenario's name for a run ("r1") and for a subagent ("s2") is a
 * handle: the client's own run id and agent ids stand behind them, "s<n>"
 * the n-th subagent the recording starts.
 */
import { DatabaseSync } from 'node:sqlite'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY, CLIENT_WORDS_MARK } from '../../../src/subagent-endings.js'
import { STATE_STOPPED_WITH_SESSION } from '../../../src/run-read.js'
import { CLOSED_VIA_KEY, CLOSED_BY_WORKFLOW_FINISHING } from '../../../src/workflow-runs.js'
import { hookJson } from '../capture-harness.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'

export interface WorkflowEndsWorld extends CaptureWorld {
  /** The workflow a scenario replays, by the client's ids. */
  weRun?: { run: string; task: string; names: Record<string, string>; events: Array<Record<string, unknown>> }
  /** The scenario's sessions by their names ("S1"), the client's ids. */
  weSessions?: Record<string, string>
  /** Moments the When steps fired at, by what they name. */
  weAt?: Record<string, number>
  /** The packet the new session's start handed its agent. */
  wePacket?: string
  /** S1's registry rows and launch as SQLite held them before S2's start. */
  weBefore?: string
  /** The recorded lines a /clear scenario names: the /clear's end and the
   *  new session's start, the result. */
  weLines?: { clearEnd: number; clearStart: number; result: number }
  /** The subagents still working at the /clear (or the exit), by name. */
  weWorking?: string[]
  /** What the prompt hook printed for the workflow's result. */
  weBeside?: string[]
}

const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
// The hook clock frozen at the moment given (D1713): the store holds that
// moment exactly, however long the hook took. Not for a hook that meets a
// locked store: it waits for a deadline it reads from Date.now, which a
// frozen clock never reaches (those use the running clock and MOMENT_SLACK_S).
export const clockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at), TC_HOOK_CLOCK_FROZEN: '1' })

/** A moment of yesterday, local time, in unix seconds. */
export const yesterdayLocal = (hour: number, minute = 0): number => {
  const d = new Date(Date.now() - 86_400_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0).getTime() / 1000
}

export const sql = <T>(w: CaptureWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** Claude Code firing the recorded lines `from` to `to` (inclusive), each
 *  received by its hook one second after the one before, the first at `at`. */
export function fire(w: CaptureWorld, events: Array<Record<string, unknown>>, from: number, to: number, at: number, opts: { client?: 'passing'; lingering?: { onClient: (pid: number) => void } } = {}): string[] {
  const out: string[] = []
  for (let i = from; i <= to; i++) out.push(...replayRecordedSession(w, events, { lines: (l) => l === i, env: clockAt(at + (i - from)), ...opts }).flatMap((r) => r.stdout))
  return out
}

/** An agent reading a session through the tools. */
async function readSession(w: CaptureWorld, session: string): Promise<Record<string, unknown>> {
  const client = await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session } }))
  const read = reply['session_read'] as Record<string, unknown> | undefined
  expect(read, `the read of the session holds no session_read: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
  return read!
}

/** The moment the store holds for a session's end event: when its hook
 *  received it (the held event), held to the clock the step set. */
export function endMomentOf(w: CaptureWorld, session: string, clock: number): number {
  const [e] = sql<{ received_at: number }>(w, "SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ?", session)
  expect(e, `the store holds no end event of ${session}`).toBeDefined()
  expect(e!.received_at).toBe(clock)
  return e!.received_at
}

/** The moment of a session's start as the store holds it (its own
 *  registration's), held to the clock the step set. */
export function startMomentOf(w: CaptureWorld, session: string, clock: number): number {
  const [r] = sql<{ started_at: number }>(w, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", session)
  expect(r, `${session} has no registration`).toBeDefined()
  expect(r!.started_at).toBe(clock)
  return r!.started_at
}

/** The context a session start's hook handed the agent, from its output. */
export const contextOf = (stdout: readonly string[]): string => {
  for (const o of stdout) {
    const ctx = (hookJson(o)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
    if (typeof ctx === 'string') return ctx
  }
  return ''
}

/** The recording's one workflow and the agents it starts, named in order. */
export function workflowOf(events: Array<Record<string, unknown>>, upTo: number): { run: string; task: string; names: Record<string, string> } {
  const launches = events.slice(0, upTo + 1).flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launches, 'not one workflow launch in the replayed part').toHaveLength(1)
  const started = events.slice(0, upTo + 1).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  return { run: launches[0]!.run, task: launches[0]!.taskId!, names: Object.fromEntries(started.map((id, i) => [`s${i + 1}`, id])) }
}

/** An agent reading a run through the tools at the moment named. */
export async function readRunAt(w: CaptureWorld, run: string, at: number): Promise<Record<string, unknown>> {
  const client = await mcpOver(w)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(at * 1000))
    return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  } finally { vi.useRealTimers() }
}

export interface RunHead { facts: Record<string, unknown>; named: Array<{ agent_id: string; outcome: string }> }
export const headOf = (read: Record<string, unknown>): RunHead => {
  const head = read['run_read'] as RunHead | undefined
  expect(head, `the read of the run holds no run_read: ${JSON.stringify(read).slice(0, 400)}`).toBeDefined()
  return head!
}
export interface LaneOfRead { agent_id: string; outcome: string; settledAt: number | null; settledBy: string | null }
export const lanesOf = (read: Record<string, unknown>): LaneOfRead[] => (read['lanes'] as LaneOfRead[] | undefined) ?? []

// ── The recordings ────────────────────────────────────────────────

const TERMINAL = { version: '2.1.327', file: 'terminal-clear-stop-restart.ndjson' }
/** Step A's lines: the /clear's end event and the new session's start. */
const CLEAR_END = 26
const CLEAR_START = 27

const KILLED = { version: '2.1.328', file: 'session-killed-with-workflow-running.ndjson' }

/** The D489 outline's rows, by their recording: step A of
 *  terminal-clear-stop-restart (3 working at the /clear) and
 *  terminal-clear-with-subagents-running (1 finished, 2 working). */
const CLEARED: Record<string, { version: string; file: string }> = {
  '3|0|3': TERMINAL,
  '3|1|2': { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' },
}
const TWO_CLEARS = { version: '2.1.330', file: 'terminal-two-clears-with-subagents-running.ndjson' }

const EXITED = { version: '2.1.330', file: 'terminal-exit-with-workflow-running.ndjson' }
const AFTER_EXIT = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }

/** terminal-exit-with-workflow-running's S1 up to the line before its end
 *  event: three subagents, "s1" finished and "s2" and "s3" inside a call, the
 *  run open. The events the world holds end with the startup event of the
 *  session that starts in that checkout afterwards ("S2"). */
export const exitedSession = async (w: WorkflowEndsWorld, client?: 'passing'): Promise<void> => {
  await openCaptureWorld(w)
  const rec = recordedSession(EXITED.version, EXITED.file)
  const end = rec.length - 1
  expect([rec[end]!['hook_event_name'], rec[end]!['reason']]).toEqual(['SessionEnd', 'prompt_input_exit'])
  const startup = recordedSession(AFTER_EXIT.version, AFTER_EXIT.file)[0]!
  expect([startup['hook_event_name'], startup['source']]).toEqual(['SessionStart', 'startup'])
  const events = [...rec, startup]
  // A client that is a passing stand-in is gone once the session's start hook
  // has run, as a killed client is; the session's own events follow.
  if (client === 'passing') { fire(w, events, 0, 0, yesterdayLocal(10), { client }); fire(w, events, 1, end - 1, yesterdayLocal(10) + 1) } else fire(w, events, 0, end - 1, yesterdayLocal(10))
  await drainStaging(w)
  w.weRun = { ...workflowOf(events, end - 1), events }
  w.weSessions = { S1: String(rec[0]!['session_id']), S2: String(startup['session_id']) }
  expect(w.weSessions['S1']).not.toBe(w.weSessions['S2'])
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  // "s1" has stopped, "s2" and "s3" are still working, none settled.
  const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w, 'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ?', w.weRun.run)
  expect(lanes).toHaveLength(3)
  expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id)).toEqual([w.weRun.names['s1']])
  expect(lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id).sort()).toEqual([w.weRun.names['s2']!, w.weRun.names['s3']!].sort())
}

/** A recorded session up to the line before its first /clear: the session
 *  start, the launch and what the subagents sent before it, each received at
 *  10:00 yesterday and on. The scenario's "S1" is the session the recording
 *  starts in, "S2" the one its /clear starts. Which subagents had stopped
 *  before the /clear is read from the recording (their stop events). */
async function upToFirstClear(w: WorkflowEndsWorld, rec: { version: string; file: string }): Promise<void> {
  await openCaptureWorld(w)
  const events = recordedSession(rec.version, rec.file)
  const clearEnd = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
  expect(events[clearEnd + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
  fire(w, events, 0, clearEnd - 1, yesterdayLocal(10))
  await drainStaging(w)
  w.weRun = { ...workflowOf(events, clearEnd - 1), events }
  const result = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === w.weRun!.task)
  expect(result, 'the recording holds the workflow\'s result').toBeGreaterThan(clearEnd)
  w.weLines = { clearEnd, clearStart: clearEnd + 1, result }
  w.weSessions = { S1: String(events[0]!['session_id']), S2: String(events[clearEnd + 1]!['session_id']) }
  expect(w.weSessions['S1']).not.toBe(w.weSessions['S2'])
  const stoppedBefore = new Set(events.slice(0, clearEnd).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id'])))
  w.weWorking = Object.entries(w.weRun.names).filter(([, id]) => !stoppedBefore.has(id)).map(([n]) => n)
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)).toEqual([{ ended_at: null, unlisted_at: null }])
}

/** The developer types /clear: the old session's end and the new one's
 *  start, received at 11:00 yesterday; the packet the start handed its agent
 *  is kept. */
async function clearFires(w: WorkflowEndsWorld): Promise<void> {
  const { clearEnd, clearStart } = w.weLines!
  const at = yesterdayLocal(11)
  fire(w, w.weRun!.events, clearEnd, clearEnd, at)
  w.wePacket = contextOf(fire(w, w.weRun!.events, clearStart, clearStart, at + 1))
  await drainStaging(w)
  w.weAt = { ...w.weAt, clear: endMomentOf(w, w.weSessions!['S1']!, at) }
}

/** The recorded lines after the /clear's start up to `to` (inclusive),
 *  received a second apart from 11:00:02 yesterday on. */
async function afterClearFires(w: WorkflowEndsWorld, to: number): Promise<void> {
  const from = w.weLines!.clearStart + 1
  const at = yesterdayLocal(11) + 2
  const events = w.weRun!.events
  if (to >= w.weLines!.result) {
    fire(w, events, from, w.weLines!.result - 1, at)
    const resultAt = at + (w.weLines!.result - from)
    w.weBeside = fire(w, events, w.weLines!.result, w.weLines!.result, resultAt)
    w.weAt = { ...w.weAt, result: resultAt }
  } else fire(w, events, from, to, at)
  await drainStaging(w)
}

/** A subagent's rows as the store holds them, oldest first: each a tool
 *  call ("Tool: <name>") or its summary row, with its session and moment. */
export function laneRowsOf(w: WorkflowEndsWorld, agent: string): Array<{ what: string; session: string; at: number }> {
  return sql<{ content: string; kind: string | null; session_key: string; created_at: number }>(w,
    "SELECT content, json_extract(metadata_json, '$.kind') AS kind, session_key, created_at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", agent)
    .map((r) => ({ what: r.kind === 'subagent-summary' ? 'summary' : String(r.content).split('\n')[0]!, session: r.session_key, at: r.created_at }))
}

/** What the recording has a subagent send that the store keeps as a row of
 *  its lane, in the order sent, from line `from` on: each call's
 *  PostToolUse and its stop. */
export function recordedLaneOf(events: Array<Record<string, unknown>>, agent: string, from = 0, to = events.length - 1): Array<{ what: string; session: string }> {
  return events.slice(from, to + 1).flatMap((e) => {
    if (e['agent_id'] !== agent) return []
    if (e['hook_event_name'] === 'PostToolUse') return [{ what: `Tool: ${String(e['tool_name'])}`, session: String(e['session_id']) }]
    if (e['hook_event_name'] === 'SubagentStop') return [{ what: 'summary', session: String(e['session_id']) }]
    return []
  })
}

/** The one registration of a subagent: in the session it started in, at
 *  its start. */
export function oneLaneOf(w: WorkflowEndsWorld, agent: string): { session_id: string; started_at: number } {
  const regs = sql<{ session_id: string; started_at: number }>(w, 'SELECT session_id, started_at FROM session_registry WHERE agent_id = ?', agent)
  expect(regs, `${agent} has exactly one lane`).toHaveLength(1)
  return regs[0]!
}

/** The developer exits: the client's session end event, the recording's
 *  last line, received at 10:30 yesterday. */
export const exitFires = async (w: WorkflowEndsWorld): Promise<void> => {
  const events = w.weRun!.events
  const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
  const at = yesterdayLocal(10, 30)
  fire(w, events, end, end, at)
  await drainStaging(w)
  w.weAt = { ...w.weAt, exit: endMomentOf(w, w.weSessions!['S1']!, at) }
}

/** Step A up to the /clear: three subagents each mid-call, the run open. */
async function stepAUpToClear(w: WorkflowEndsWorld): Promise<void> {
  await openCaptureWorld(w)
  const events = recordedSession(TERMINAL.version, TERMINAL.file)
  expect([events[CLEAR_END]!['hook_event_name'], events[CLEAR_END]!['reason'], events[CLEAR_START]!['hook_event_name'], events[CLEAR_START]!['source']])
    .toEqual(['SessionEnd', 'clear', 'SessionStart', 'clear'])
  fire(w, events, 0, CLEAR_END - 1, yesterdayLocal(10))
  await drainStaging(w)
  w.weRun = { ...workflowOf(events, CLEAR_END - 1), events }
  w.weSessions = { S1: String(events[0]!['session_id']), S2: String(events[CLEAR_START]!['session_id']) }
  expect(w.weSessions['S1']).not.toBe(w.weSessions['S2'])
  const [launch] = sql<{ ended_at: number | null; unlisted_at: number | null }>(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)
  expect([launch?.ended_at, launch?.unlisted_at], 'the run is open before the /clear').toEqual([null, null])
  // Its three subagents are all still working: none stopped, none settled.
  expect(sql(w, "SELECT 1 FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL AND ended IS NULL", w.weRun.run)).toHaveLength(3)
}

/** session-killed-with-workflow-running's S1 up to its subagents' calls,
 *  its client a passing stand-in (killed) or one that lingers. Exported
 *  for the run-by steps (D540's ending at a kill). */
export const killedSession = async (w: WorkflowEndsWorld, client: 'passing' | 'lingering' = 'passing'): Promise<void> => {
  await openCaptureWorld(w)
  const events = recordedSession(KILLED.version, KILLED.file)
  const next = events.findIndex((e, i) => i > 1 && e['hook_event_name'] === 'SessionStart')
  expect(next, 'the recording holds the next session\'s start').toBeGreaterThan(1)
  // The killed session sent no end event.
  expect(events.slice(0, next).some((e) => e['hook_event_name'] === 'SessionEnd')).toBe(false)
  const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
  fire(w, events, 0, start - 1, yesterdayLocal(10))
  fire(w, events, start, start, yesterdayLocal(10) + start, client === 'passing' ? { client: 'passing' } : {
    lingering: { onClient: (pid) => w.defer(() => { try { process.kill(pid) } catch { /* ended */ } }) },
  })
  const lastOfS1 = events.findIndex((e, i) => i > start && e['session_id'] !== events[start]!['session_id']) - 1
  fire(w, events, start + 1, lastOfS1, yesterdayLocal(10) + start + 1)
  await drainStaging(w)
  w.weRun = { ...workflowOf(events, lastOfS1), events }
  w.weSessions = { S1: String(events[start]!['session_id']), S2: String(events[next]!['session_id']) }
  const [self] = sql<{ pid: number | null; ended: string | null }>(w, "SELECT pid, ended FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions['S1']!)
  // Windows records no client process (D528, the shard's WIN32_SKIPS): the
  // rows that need one to find the session gone are skipped there; the
  // rest go on from here.
  expect(self?.pid === null, 'the killed session\'s client process was recorded, wherever one is').toBe(process.platform === 'win32')
  expect(self?.ended).toBeNull()
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  expect(sql<{ agent_id: string }>(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL AND ended IS NULL', w.weRun.run).map((r) => r.agent_id))
    .toContain(w.weRun.names['s2'])
}

/** The next session S2 starts in the checkout and notices S1. */
export const nextSessionStarts = async (w: WorkflowEndsWorld): Promise<void> => {
  const events = w.weRun!.events
  const next = events.findIndex((e) => e['session_id'] === w.weSessions!['S2'])
  const start = events.findIndex((e, i) => i >= next && e['hook_event_name'] === 'SessionStart')
  const at = yesterdayLocal(11)
  // S2's client a stand-in that stays alive while the scenario reads.
  w.wePacket = contextOf([
    ...fire(w, events, next, start - 1, at),
    ...fire(w, events, start, start, at + (start - next), { lingering: { onClient: (pid) => w.defer(() => { try { process.kill(pid) } catch { /* ended */ } }) } }),
  ])
  await drainStaging(w)
  w.weAt = { ...w.weAt, noticed: startMomentOf(w, w.weSessions!['S2']!, at + (start - next)) }
}


export const workflowContinuityEndsDefiner = (reg: Registry<WorkflowEndsWorld>): void => {
  // ── a /clear (D637, D519) ───────────────────────────────────────

  reg.define(/^a session "S1" with its own registration and a workflow's run "r1" still open$/, async (w: WorkflowEndsWorld) => {
    await stepAUpToClear(w)
    const self = sql<{ ended: string | null }>(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S1']!)
    expect(self, 'the session has its own registration, with no end recorded').toEqual([{ ended: null }])
  })

  reg.define(/^a workflow whose run "r1" has subagents "s2" and "s3" still working in the session "S1"$/, async (w: WorkflowEndsWorld) => {
    await stepAUpToClear(w)
  })

  reg.define(/^the developer types \/clear and the client's session end event gives the reason "clear"$/, async (w: WorkflowEndsWorld) => {
    const at = yesterdayLocal(11)
    fire(w, w.weRun!.events, CLEAR_END, CLEAR_START, at)
    await drainStaging(w)
    w.weAt = { ...w.weAt, clear: endMomentOf(w, w.weSessions!['S1']!, at) }
  })

  reg.define(/^a reader of the store by plain SQL finds the registration of the session "S1" with an end recorded at the moment of the \/clear, with the reason "clear"$/, (w: WorkflowEndsWorld) => {
    const [self] = sql<{ ended: string | null; noticed_at: number | null; noticed_by: string | null; stopped_at: number | null }>(w,
      "SELECT ended, noticed_at, noticed_by, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S1']!)
    expect(self, 'the session has no registration').toBeDefined()
    expect(self!.ended).toBe('session-end')
    expect(self!.noticed_at).toBe(w.weAt!['clear'])
    expect(self!.noticed_by).toMatch(/\(SessionEnd\), reason "clear"$/)
    // The end is the event's, recorded where an ending is: no stop moment
    // is written on a session's own registration.
    expect(self!.stopped_at).toBeNull()
    // The new session's own registration is not ended.
    expect(sql(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S2']!)).toEqual([{ ended: null }])
  })

  reg.define(/^an agent in the new session that reads the run "r1" sees it open, not "stopped with its session"$/, async (w: WorkflowEndsWorld) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['clear']! + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe('open')
    expect(head.facts['state']).not.toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['noticed_at']).toBeUndefined()
    // The /clear's end event stopped no workflow: its launch is neither
    // finished nor stopped, and "s2" and "s3" are not yet ended.
    expect(sql(w, 'SELECT ended_at, unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ ended_at: null, unlisted_at: null, unlisted_by: null }])
    for (const n of ['s2', 's3']) expect(head.named.find((x) => x.agent_id === w.weRun!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
  })

  // ── a /clear while subagents work (D489, D490) ───────────────────────

  reg.define(/^a workflow whose run "r1" has (\d+) subagents, (\d+) finished and (\d+) still working, launched by the main agent of the session "S1"$/, async (w: WorkflowEndsWorld, total: unknown, finished: unknown, working: unknown) => {
    const rec = CLEARED[`${String(total)}|${String(finished)}|${String(working)}`]
    expect(rec, `no recording of a /clear with ${String(total)} subagents, ${String(finished)} finished`).toBeDefined()
    await upToFirstClear(w, rec!)
    expect(Object.keys(w.weRun!.names)).toHaveLength(Number(total))
    expect(w.weWorking).toHaveLength(Number(working))
    // Launched by S1's main agent: the launch row is S1's, its run open.
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ session_id: w.weSessions!['S1'] }])
    const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w, 'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ?', w.weRun!.run)
    expect(lanes.filter((l) => l.stopped_at !== null)).toHaveLength(Number(finished))
    expect(lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id).sort()).toEqual(w.weWorking!.map((n) => w.weRun!.names[n]!).sort())
  })

  reg.define(/^the developer types \/clear, the packet for the new session "S2" is put together, and the (\d+) subagents still working finish under the session "S2" and the workflow's result arrives there$/, async (w: WorkflowEndsWorld, working: unknown) => {
    expect(w.weWorking).toHaveLength(Number(working))
    await clearFires(w)
    await afterClearFires(w, w.weLines!.result)
    const events = w.weRun!.events
    for (const n of w.weWorking!) {
      const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === w.weRun!.names[n])
      expect(events[stop]!['session_id'], `${n} finishes under S2`).toBe(w.weSessions!['S2'])
    }
    expect(events[w.weLines!.result]!['session_id']).toBe(w.weSessions!['S2'])
  })

  reg.define(/^a reader of the store by plain SQL finds each of the (\d+) subagents with exactly one lane, registered at its start before the \/clear and holding its calls and its stop from after it, in the order their events happened$/, (w: WorkflowEndsWorld, working: unknown) => {
    expect(w.weWorking).toHaveLength(Number(working))
    const clear = w.weAt!['clear']!
    for (const n of w.weWorking!) {
      const id = w.weRun!.names[n]!
      const lane = oneLaneOf(w, id)
      expect([lane.session_id, lane.started_at < clear], `${n} registered in S1 before the /clear`).toEqual([w.weSessions!['S1'], true])
      const rows = laneRowsOf(w, id)
      // Its calls and its stop, all from after the /clear, as the client sent them.
      expect(rows.map((r) => ({ what: r.what, session: r.session }))).toEqual(recordedLaneOf(w.weRun!.events, id))
      expect(rows.filter((r) => r.what.startsWith('Tool: ')).length, `${n} holds its calls`).toBeGreaterThan(0)
      expect(rows[rows.length - 1]!.what, `${n}'s stop is its last row`).toBe('summary')
      for (const r of rows) expect([r.session, r.at > clear], `${n}'s ${r.what}`).toEqual([w.weSessions!['S2'], true])
    }
  })

  reg.define(/^an agent in the session "S2" that reads the run "r1" sees none of the (\d+) subagents ended at the \/clear$/, async (w: WorkflowEndsWorld, working: unknown) => {
    expect(w.weWorking).toHaveLength(Number(working))
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['result']! + 600)
    for (const n of w.weWorking!) {
      const lane = lanesOf(read).find((l) => l.agent_id === w.weRun!.names[n])
      expect(lane, `${n} is read`).toBeDefined()
      // Ended by its own stop, after the /clear: not settled at it.
      expect([lane!.outcome, lane!.settledBy]).toEqual([OUTCOME_WITH_SUMMARY, 'its stop event'])
      expect(lane!.settledAt!).toBeGreaterThan(w.weAt!['clear']!)
    }
  })

  reg.define(/^the packet handed to the session "S2"'s agent names the run "r1" as still open, with (\d+) subagents, (\d+) ended and (\d+) "not yet ended"$/, (w: WorkflowEndsWorld, total: unknown, ended: unknown, working: unknown) => {
    const line = (w.wePacket ?? '').split('\n').find((l) => l.startsWith(`Workflow run "${w.weRun!.run}"`))
    expect(line, `the packet names no run "${w.weRun!.run}":\n${w.wePacket}`).toBeDefined()
    expect(line).toContain(`, still open: ${String(total)} subagents, ${String(ended)} ended, ${String(working)} not yet ended`)
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1", opened in the session "S1" and closed at the moment the result arrived in the session "S2"$/, (w: WorkflowEndsWorld) => {
    const at = w.weAt!['result']!
    const [launch] = sql<{ session_id: string; ended_at: number | null }>(w, 'SELECT session_id, ended_at FROM workflow_launches WHERE run = ?', w.weRun!.run)
    expect(launch!.session_id).toBe(w.weSessions!['S1'])
    expect(launch!.ended_at!).toBe(at)
    const rows = (kind: string): Array<{ session_key: string; created_at: number }> => sql(w, "SELECT session_key, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.run') = ?", kind, w.weRun!.run)
    expect(rows('run-open').map((r) => r.session_key)).toEqual([w.weSessions!['S1']])
    const close = rows('run-close')
    expect(close.map((r) => r.session_key)).toEqual([w.weSessions!['S2']])
    expect(close[0]!.created_at).toBe(launch!.ended_at)
  })

  reg.define(/^a reader of the store by plain SQL finds no second run for that workflow$/, (w: WorkflowEndsWorld) => {
    expect(sql(w, 'SELECT run, task_id FROM workflow_launches')).toEqual([{ run: w.weRun!.run, task_id: w.weRun!.task }])
    expect(sql(w, "SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")).toEqual([{ run: w.weRun!.run }])
    expect(sql(w, 'SELECT DISTINCT workflow_run FROM session_registry WHERE workflow_run IS NOT NULL')).toEqual([{ workflow_run: w.weRun!.run }])
  })

  reg.define(/^an agent in the session "S2" that reads the run "r1" and its lanes sees the main agent's rows of the session "S1" from before the \/clear, each in its own lane$/, async (w: WorkflowEndsWorld) => {
    const clear = w.weAt!['clear']!
    // The run's lanes are its subagents', one each.
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['result']! + 600)
    expect(lanesOf(read).map((l) => l.agent_id).sort()).toEqual(Object.values(w.weRun!.names).sort())
    // The main agent's lane: its own rows of S1, the launch among them,
    // none stamped as a subagent's.
    const client = await mcpOver(w)
    const trail = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { writer: 'main' } }))
    const nodes = (trail['nodes'] ?? []) as Array<{ createdAt: number; metadata: Record<string, unknown> }>
    const s1 = nodes.filter((x) => x.metadata['session_id'] === w.weSessions!['S1'] && x.createdAt < clear)
    expect(s1.map((x) => x.metadata['tool_name']), "the main agent's rows of S1").toContain('Workflow')
    for (const x of nodes) expect(x.metadata['_writer_agent_id'], 'no subagent row in the main agent\'s lane').toBeUndefined()
    // Each subagent's lane holds none of the main agent's rows.
    for (const id of Object.values(w.weRun!.names)) {
      expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND session_key = ? AND created_at < ?", id, w.weSessions!['S1']!, clear).length,
        `${id} holds a row of S1 from before the /clear`).toBe(recordedLaneOf(w.weRun!.events, id, 0, w.weLines!.clearEnd - 1).length)
    }
  })

  // step A of terminal-clear-stop-restart (2.1.327): its 3 subagents each
  // inside their first call at the /clear, none with a row in S1.
  reg.define(/^a workflow whose run "r1" has (3) subagents, all still working, with no row yet written in the session "S1"$/, async (w: WorkflowEndsWorld, total: unknown) => {
    await upToFirstClear(w, CLEARED['3|0|3']!)
    expect(w.weWorking).toHaveLength(Number(total))
    for (const id of Object.values(w.weRun!.names)) expect(laneRowsOf(w, id), `${id} has no row before the /clear`).toEqual([])
  })

  // The /clear, then the recorded lines up to the first stop of a subagent:
  // each has made its calls under S2 and none has stopped.
  reg.define(/^the developer types \/clear, the packet for the session "S2" is put together, and the (3) subagents go on writing rows under the session "S2"$/, async (w: WorkflowEndsWorld, n: unknown) => {
    await clearFires(w)
    const events = w.weRun!.events
    const ids = new Set(Object.values(w.weRun!.names))
    const firstStop = events.findIndex((e, i) => i > w.weLines!.clearStart && e['hook_event_name'] === 'SubagentStop' && ids.has(String(e['agent_id'])))
    await afterClearFires(w, firstStop - 1)
    expect(ids.size).toBe(Number(n))
    for (const id of ids) expect(laneRowsOf(w, id).length, `${id} wrote under S2`).toBeGreaterThan(0)
  })

  reg.define(/^a reader of the store by plain SQL finds each of the (3) subagents still working reading "not yet ended" and holding 1 lane with rows from after the \/clear$/, (w: WorkflowEndsWorld, n: unknown) => {
    const ids = Object.values(w.weRun!.names)
    expect(ids).toHaveLength(Number(n))
    for (const id of ids) {
      const lane = oneLaneOf(w, id)
      expect(lane.session_id).toBe(w.weSessions!['S1'])
      expect(sql(w, 'SELECT stopped_at, ended, noticed_at FROM session_registry WHERE agent_id = ?', id), `${id} not yet ended`).toEqual([{ stopped_at: null, ended: null, noticed_at: null }])
      const rows = laneRowsOf(w, id)
      expect(rows.length).toBeGreaterThan(0)
      for (const r of rows) expect([r.session, r.at > w.weAt!['clear']!], `${id}'s ${r.what}`).toEqual([w.weSessions!['S2'], true])
    }
  })

  reg.define(/^the packet handed to the session "S2"'s agent names the run "r1" with (3) subagents "not yet ended"$/, (w: WorkflowEndsWorld, n: unknown) => {
    const line = (w.wePacket ?? '').split('\n').find((l) => l.startsWith(`Workflow run "${w.weRun!.run}"`))
    expect(line, `the packet names no run "${w.weRun!.run}":\n${w.wePacket}`).toBeDefined()
    expect(line).toContain(`, still open: ${String(n)} subagents, 0 ended, ${String(n)} not yet ended`)
  })

  // ── two /clears (D489) ─────────────────────────────────────────────

  reg.define(/^a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working in the session "S1"$/, async (w: WorkflowEndsWorld) => {
    await upToFirstClear(w, TWO_CLEARS)
    expect(w.weWorking).toEqual(['s2', 's3'])
  })

  reg.define(/^the developer types \/clear twice, starting the session "S2" and then "S3", the 2 subagents still working write nothing in the session "S2" and finish in the session "S3", and the workflow's result arrives in the session "S3"$/, async (w: WorkflowEndsWorld) => {
    const events = w.weRun!.events
    const second = events.findIndex((e, i) => i > w.weLines!.clearStart && e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(events[second + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    w.weSessions = { ...w.weSessions, S3: String(events[second + 1]!['session_id']) }
    await clearFires(w)
    await afterClearFires(w, w.weLines!.result)
    expect(events[w.weLines!.result]!['session_id']).toBe(w.weSessions['S3'])
  })

  reg.define(/^a reader of the store by plain SQL finds each of "s1", "s2" and "s3" with exactly one lane, registered in the session "S1", "s1" holding its rows from the session "S1" and "s2" and "s3" each holding its rows from the session "S3", in the order their events happened$/, (w: WorkflowEndsWorld) => {
    const wrote: Record<string, string> = { s1: 'S1', s2: 'S3', s3: 'S3' }
    for (const [n, session] of Object.entries(wrote)) {
      const id = w.weRun!.names[n]!
      expect(oneLaneOf(w, id).session_id, `${n} registered in S1`).toBe(w.weSessions!['S1'])
      const rows = laneRowsOf(w, id)
      expect(rows.map((r) => ({ what: r.what, session: r.session }))).toEqual(recordedLaneOf(w.weRun!.events, id))
      expect(rows.length).toBeGreaterThan(1)
      expect(rows[rows.length - 1]!.what).toBe('summary')
      for (const r of rows) expect(r.session, `${n}'s ${r.what}`).toBe(w.weSessions![session])
    }
    // The middle session holds no subagent's row.
    expect(sql(w, "SELECT 1 FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL", w.weSessions!['S2']!)).toEqual([])
  })

  reg.define(/^the line the journal puts beside the workflow's result is emitted in the session "S3"$/, (w: WorkflowEndsWorld) => {
    const line = contextOf(w.weBeside ?? [])
    expect(line.startsWith(`treecontext: workflow run "${w.weRun!.run}" `), `the result's hook printed: ${JSON.stringify(w.weBeside)}`).toBe(true)
    expect(w.weRun!.events[w.weLines!.result]!['session_id']).toBe(w.weSessions!['S3'])
  })

  // ── an exit while subagents work (D519) ──────────────────────────────
  // terminal-exit-with-workflow-running: "s1" finished with a final
  // message, "s2" and "s3" each inside the one call they made.

  reg.define(/^a workflow whose run "r1" has 3 subagents, 1 finished with a final message and 2 still working, each inside a tool call that has not returned, in the session "S1"$/, async (w: WorkflowEndsWorld) => {
    await exitedSession(w)
    const events = w.weRun!.events
    const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === w.weRun!.names['s1'])
    expect(stop?.['last_assistant_message'], 's1 finished with a final message').toMatch(/\S/)
    w.weWorking = ['s2', 's3']
    for (const n of w.weWorking) {
      const id = w.weRun!.names[n]
      const sent = events.filter((e) => e['agent_id'] === id).map((e) => String(e['hook_event_name']))
      // One call begun (its PreToolUse, which install does not wire) and never returned.
      expect(sent, `${n} is inside a call that has not returned`).toEqual(['SubagentStart', 'PreToolUse'])
    }
  })

  reg.define(/^the developer exits Claude Code, the client's session end event giving the reason "prompt_input_exit" and stopping the workflow with the session, and the next session starts in that checkout$/, async (w: WorkflowEndsWorld) => {
    await exitFires(w)
    await nextSessionStarts(w)
  })

  reg.define(/^an agent that reads the session "S1" sees it ended at the moment of the exit, with the reason "prompt_input_exit"$/, async (w: WorkflowEndsWorld) => {
    const read = await readSession(w, w.weSessions!['S1']!)
    expect(read['state']).toBe('ended')
    expect(read['ended_at']).toBe(new Date(w.weAt!['exit']! * 1000).toISOString())
    expect(read['reason']).toEqual({ text: 'prompt_input_exit', mark: CLIENT_WORDS_MARK })
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session" and not as finished$/, async (w: WorkflowEndsWorld) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['state']).not.toBe('closed')
    expect(String(head.facts['noticed_by'])).toContain('reason "prompt_input_exit"')
  })

  reg.define(/^a reader of the store by plain SQL finds no line beside a result written for the run "r1"$/, (w: WorkflowEndsWorld) => {
    // No result arrived, so nothing closed the run by its finishing and no
    // prompt carried a notification for its launch.
    expect(sql(w, 'SELECT ended_at, client_status FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ ended_at: null, client_status: null }])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", w.weRun!.run)).toEqual([])
    expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%<task-id>${w.weRun!.task}</task-id>%`)).toEqual([])
  })

  reg.define(/^an agent that reads the run "r1" sees (\d+) subagents? "ended with a summary"$/, async (w: WorkflowEndsWorld, n: unknown) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const summarized = lanesOf(read).filter((l) => l.outcome === OUTCOME_WITH_SUMMARY)
    expect(summarized.map((l) => l.agent_id)).toEqual([w.weRun!.names['s1']])
    expect(summarized).toHaveLength(Number(n))
  })

  reg.define(/^an agent that reads the run "r1" sees (\d+) subagents "ended without a stop event", each settled at the moment the session ended$/, async (w: WorkflowEndsWorld, n: unknown) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const settled = lanesOf(read).filter((l) => l.outcome === OUTCOME_NO_STOP)
    expect(settled.map((l) => l.agent_id).sort()).toEqual(w.weWorking!.map((x) => w.weRun!.names[x]!).sort())
    expect(settled).toHaveLength(Number(n))
    for (const l of settled) expect(l.settledAt).toBe(w.weAt!['exit'])
  })

  reg.define(/^a reader of the store by plain SQL finds the lane of each of the (\d+) subagents holding no tool call row, its one call never having returned, and no summary row$/, (w: WorkflowEndsWorld, n: unknown) => {
    expect(w.weWorking).toHaveLength(Number(n))
    for (const name of w.weWorking!) {
      const id = w.weRun!.names[name]!
      oneLaneOf(w, id)
      expect(laneRowsOf(w, id), `${name}'s lane`).toEqual([])
    }
    // The finished one's lane holds its call and its summary.
    expect(laneRowsOf(w, w.weRun!.names['s1']!).map((r) => r.what)).toEqual(['Tool: Bash', 'summary'])
  })

  // ── a session's end with another reason while its run is open (D649) ──
  // One recording for each reason, the session cut after its SessionEnd:
  //  - "resume": terminal-branch-with-subagents-running (2.1.330): a
  //    workflow of 3, the first subagent stopped and "s2" and "s3" inside a
  //    call, when /branch ends the session (its SessionEnd, line 19). The
  //    branch's own session (its start with the source "fork" and every
  //    event after it) is not replayed, so what is read is the store at the
  //    end of the session the reason ended, before anything of the branch
  //    arrives.
  //  - "logout": logout-with-workflow (2.1.332, typed by a script): a
  //    workflow of 3, "fast" stopped and "slow1" and "slow2" inside a call,
  //    when /logout is typed; its SessionEnd is the last line and nothing
  //    follows it (no stop, no notification).
  // The Given does not know the reason, which only the When names, so the
  // Given opens the world and the When replays the session up to the end,
  // checks the Given's state (the run open, "s2" not yet ended) and then
  // fires the end event.
  const ENDED_BY: Record<string, { version: string; file: string }> = {
    '"resume"': { version: '2.1.330', file: 'terminal-branch-with-subagents-running.ndjson' },
    '"logout"': { version: '2.1.332', file: 'logout-with-workflow.ndjson' },
  }

  reg.define(/^a session "S1" whose workflow's run "r1" is open, with the subagent "s2" "not yet ended"$/, async (w: WorkflowEndsWorld) => {
    await openCaptureWorld(w)
  })

  reg.define(/^the session "S1" ends and the client's session end event gives the reason ("resume"|"logout")$/, async (w: WorkflowEndsWorld, reason: unknown) => {
    const rec = ENDED_BY[String(reason)]!
    const events = recordedSession(rec.version, rec.file)
    const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    expect(events[end]!['session_id']).toBe(events[0]!['session_id'])
    expect(`"${String(events[end]!['reason'])}"`).toBe(String(reason))
    fire(w, events, 0, end - 1, yesterdayLocal(10))
    await drainStaging(w)
    w.weRun = { ...workflowOf(events, end - 1), events: events.slice(0, end + 1) }
    w.weSessions = { S1: String(events[0]!['session_id']) }
    // The Given's state, before the end event arrives.
    expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', w.weRun.names['s2']!)).toEqual([{ stopped_at: null, ended: null }])
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)).toEqual([{ ended_at: null, unlisted_at: null }])
    const at = yesterdayLocal(11)
    fire(w, events, end, end, at)
    await drainStaging(w)
    w.weAt = { ...w.weAt, end: endMomentOf(w, w.weSessions!['S1']!, at) }
  })

  reg.define(/^an agent that reads the session "S1" sees it ended, with the reason "(resume|logout)"$/, async (w: WorkflowEndsWorld, reason: unknown) => {
    const read = await readSession(w, w.weSessions!['S1']!)
    expect(read['state']).toBe('ended')
    expect(read['ended_at']).toBe(new Date(w.weAt!['end']! * 1000).toISOString())
    expect(read['reason']).toEqual({ text: String(reason), mark: CLIENT_WORDS_MARK })
  })

  reg.define(/^an agent that reads the run "r1" sees it open, with "s2" "not yet ended"$/, async (w: WorkflowEndsWorld) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['end']! + 600))
    expect(head.facts['state']).toBe('open')
    expect(head.facts['noticed_at']).toBeUndefined()
    expect(head.named.find((x) => x.agent_id === w.weRun!.names['s2'])?.outcome).toBe(OUTCOME_LIVE)
    expect(sql(w, 'SELECT ended, noticed_at FROM session_registry WHERE agent_id = ?', w.weRun!.names['s2']!)).toEqual([{ ended: null, noticed_at: null }])
  })

  // ── a kill, noticed at the next session's start (D528, D543) ──────

  // session-killed-with-workflow-running: S1 from line 0 to its subagents'
  // calls (line 13), its client a passing stand-in (killed: no end event);
  // the run's result never arrives. "s2" is the second subagent it started.
  // Both rows share terminal-exit-with-workflow-running up to the line before
  // its end event: S1's client a passing stand-in (gone afterwards, as a
  // killed client is), the run open, "s2" (its second subagent) inside a call,
  // its result never sent. The exit row then fires the end event; the kill row
  // sends none and lets the next session's start notice it.
  reg.define(/^a workflow whose run "r1" has the subagent "s2" "not yet ended" and its result never arrives$/, async (w: WorkflowEndsWorld) => {
    await exitedSession(w, 'passing')
    expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', w.weRun!.names['s2']!)).toEqual([{ stopped_at: null, ended: null }])
    expect(sql(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ ended_at: null }])
  })

  // The D528 outline's rows: 3 subagents, none finished, all 3 working when
  // the process is killed (session-killed-with-workflow-running); and 1
  // finished and 2 working, terminal-exit-with-workflow-running cut before
  // its end event, its client a stand-in gone after its start, as the kill
  // row of D543 reads it (D807): a killed session sends nothing more.
  reg.define(/^a workflow whose run "r1" has (3) subagents, (0|1) finished and (3|2) still working, in the session "S1" whose process is then killed, the client sending no end event$/, async (w: WorkflowEndsWorld, total: unknown, finished: unknown, working: unknown) => {
    if (Number(finished) === 0) await killedSession(w)
    else await exitedSession(w, 'passing')
    const lanes = sql<{ stopped_at: number | null; ended: string | null }>(w, 'SELECT stopped_at, ended FROM session_registry WHERE workflow_run = ?', w.weRun!.run)
    expect(lanes).toHaveLength(Number(total))
    expect(lanes.filter((l) => l.stopped_at !== null)).toHaveLength(Number(finished))
    expect(lanes.filter((l) => l.stopped_at === null && l.ended === null)).toHaveLength(Number(working))
  })

  reg.define(/^the next session "S2" starts in that checkout on the same machine$/, async (w: WorkflowEndsWorld) => {
    await nextSessionStarts(w)
  })

  // ── a session still running in another terminal (D528) ────────────

  // session-killed-with-workflow-running's S1 to its subagents' calls, its
  // client a stand-in that stays alive (a node process with real readings,
  // ended when the scenario ends): S1 still runs when S2 starts.
  reg.define(/^a session "S1" still running in another terminal of the checkout, whose workflow's run "r1" has "s2" and "s3" "not yet ended"$/, async (w: WorkflowEndsWorld) => {
    await killedSession(w, 'lingering')
    for (const n of ['s2', 's3']) {
      expect(sql(w, 'SELECT ended, stopped_at FROM session_registry WHERE agent_id = ?', w.weRun!.names[n]!), n).toEqual([{ ended: null, stopped_at: null }])
    }
    w.weBefore = snapshotOfS1(w)
  })

  reg.define(/^the session "S2" starts in that checkout on the same machine$/, async (w: WorkflowEndsWorld) => {
    await nextSessionStarts(w)
  })

  reg.define(/^an agent that reads the session "S1" sees it live, not gone$/, async (w: WorkflowEndsWorld) => {
    const read = await readSession(w, w.weSessions!['S1']!)
    // Windows records no client process, so live is never read there; the
    // read says why (the CHANGELOG's limit), and never gone.
    if (process.platform === 'win32') expect([read['state'], String(read['checked'])]).toEqual(['no end recorded', expect.stringContaining('any session on Windows')])
    else expect(read['state']).toBe('live')
    expect(read['state']).not.toBe('gone')
    expect(read['noticed_by']).toBeUndefined()
  })

  reg.define(/^an agent that reads the run "r1" sees it open, with "s2" and "s3" each "not yet ended" as before, none settled$/, async (w: WorkflowEndsWorld) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe('open')
    for (const n of ['s2', 's3']) expect(head.named.find((x) => x.agent_id === w.weRun!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
    // S2's start wrote nothing of S1: its registrations and its launch are
    // as SQLite held them before, byte for byte.
    expect(snapshotOfS1(w)).toBe(w.weBefore)
  })

  reg.define(/^an agent that reads the session "S1" sees it gone, noticed by the start of the session "S2", at the moment of that start$/, async (w: WorkflowEndsWorld) => {
    const read = await readSession(w, w.weSessions!['S1']!)
    expect(read['state']).toBe('gone')
    expect(read['noticed_at']).toBe(new Date(w.weAt!['noticed']! * 1000).toISOString())
    expect(String(read['noticed_by'])).toBe(`the start of session ${w.weSessions!['S2']!}, which found its process gone`)
    // No time of death is said.
    expect(String(read['ended_at'])).toMatch(/^not known/)
    // The new session reads live: its client's process runs.
    expect((await readSession(w, w.weSessions!['S2']!))['state']).toBe('live')
  })

  reg.define(/^a reader of the store by plain SQL finds no time of death recorded for the session "S1" other than the moment it was noticed$/, (w: WorkflowEndsWorld) => {
    const at = w.weAt!['noticed']!
    const [self] = sql<Record<string, number | string | null>>(w, "SELECT ended, noticed_at, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S1']!)
    expect(self).toEqual({ ended: 'gone', noticed_at: at, stopped_at: null })
    // Its subagents still working and its run carry that moment and no
    // other end; one that had stopped before keeps its own stop.
    const lanes = sql<{ agent_id: string; noticed_at: number | null; stopped_at: number | null }>(w, "SELECT agent_id, noticed_at, stopped_at FROM session_registry WHERE session_id = ? AND agent_id != ''", w.weSessions!['S1']!)
    expect(lanes.length).toBeGreaterThan(0)
    const stoppedBefore = new Set(w.weRun!.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['session_id'] === w.weSessions!['S1']).map((e) => String(e['agent_id'])))
    for (const l of lanes) {
      if (stoppedBefore.has(l.agent_id)) expect(l.noticed_at, `${l.agent_id} stopped before the kill`).toBeNull()
      else expect({ noticed_at: l.noticed_at, stopped_at: l.stopped_at }).toEqual({ noticed_at: at, stopped_at: null })
    }
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ ended_at: null, unlisted_at: at }])
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session", at the moment the start of the session "S2" noticed it$/, async (w: WorkflowEndsWorld) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['noticed_at']).toBe(new Date(w.weAt!['noticed']! * 1000).toISOString())
    expect(String(head.facts['noticed_by'])).toBe(`the start of session ${w.weSessions!['S2']!}, which found its process gone`)
  })

  reg.define(/^an agent that reads the run "r1" sees (\d+) subagents "ended without a stop event", each settled at the moment the new session's start noticed the kill$/, async (w: WorkflowEndsWorld, n: unknown) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const settled = lanesOf(read).filter((l) => l.outcome === OUTCOME_NO_STOP)
    expect(settled).toHaveLength(Number(n))
    for (const l of settled) {
      expect(l.settledAt).toBe(w.weAt!['noticed'])
      expect(l.settledBy).toBe(`the start of session ${w.weSessions!['S2']!}, which found its process gone`)
    }
    expect(headOf(read).named.filter((x) => x.outcome === OUTCOME_NO_STOP)).toHaveLength(Number(n))
  })

  reg.define(/^an agent that reads the run "r1" sees (\d+) subagents "ended with a summary", each with the summary it had$/, async (w: WorkflowEndsWorld, n: unknown) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const lanes = lanesOf(read) as Array<LaneOfRead & { summary: string | null }>
    const summarized = lanes.filter((l) => l.outcome === OUTCOME_WITH_SUMMARY)
    expect(summarized).toHaveLength(Number(n))
    // E-7 (D1183): the summary each keeps is the final message its recorded
    // stop carried, not only some summary; with no such lane the run still has its lanes.
    for (const l of summarized) {
      const stop = w.weRun!.events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.agent_id)
      expect(stop, `${l.agent_id} has a recorded stop`).toBeDefined()
      expect(String(stop!['last_assistant_message']).trim(), `${l.agent_id} keeps the final message its stop carried`).toMatch(/\S/)
      // The lane's summary is the pointer to its summary row; the row holds the final message.
      expect(l.summary, `${l.agent_id} keeps its summary`).not.toBeNull()
      const look = new DatabaseSync(w.dbPath!, { readOnly: true })
      let row: Record<string, unknown> | undefined
      try { row = look.prepare('SELECT content FROM nodes WHERE node_id = ?').get(l.summary as string) as Record<string, unknown> | undefined } finally { look.close() }
      expect(row, `${l.agent_id}'s summary row`).toBeDefined()
      expect(decodeContent(row!['content'] as string | Buffer | null), `${l.agent_id}'s summary row holds its stop's final message`).toContain(String(stop!['last_assistant_message']).trim())
    }
    expect(lanes.length, 'the run has its lanes').toBeGreaterThan(0)
    for (const l of lanes.filter((x) => x.outcome !== OUTCOME_WITH_SUMMARY)) {
      const stop = w.weRun!.events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.agent_id && e['session_id'] === w.weSessions!['S1'])
      expect(stop, `${l.agent_id}, ended another way, had no recorded stop before the kill`).toBeUndefined()
    }
  })

  reg.define(/^the packet handed to the new session's agent says the run "r1" was stopped unfinished, with (\d+) "ended with a summary" and (\d+) "ended without a stop event", and how to read it$/, (w: WorkflowEndsWorld, summary: unknown, noStop: unknown) => {
    const packet = w.wePacket ?? ''
    const line = packet.split('\n').find((l) => l.startsWith(`Workflow run "${w.weRun!.run}"`))
    expect(line, `the packet names no run "${w.weRun!.run}":\n${packet}`).toBeDefined()
    expect(line).toContain(' stopped unfinished with its session: ')
    expect(line).toContain(`${String(summary)} ended with a summary`)
    expect(line).toContain(`${String(noStop)} ended without a stop event`)
    expect(line).toMatch(new RegExp(`Read the run: treecontext_export with run "${w.weRun!.run}"\\.$`))
  })

  // ── a headless session's end after its result (D519) ──────────────

  // workflow-3-subagents-2-calls (2.1.328, headless): its result at line 32,
  // the session's end with the reason "other" at line 35.
  reg.define(/^a headless session "H1" whose workflow's run "r1" closed when its result arrived$/, async (w: WorkflowEndsWorld) => {
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    expect(events[end]!['reason']).toBe('other')
    fire(w, events, 0, end - 1, yesterdayLocal(10))
    await drainStaging(w)
    w.weRun = { ...workflowOf(events, end - 1), events }
    w.weSessions = { H1: String(events[0]!['session_id']) }
    expect(sql<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', w.weRun.run)[0]?.ended_at, 'the result closed it').not.toBeNull()
  })

  reg.define(/^the session "H1" ends and the client's session end event gives the reason "other"$/, async (w: WorkflowEndsWorld) => {
    const events = w.weRun!.events
    const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    const at = yesterdayLocal(11)
    fire(w, events, end, end, at)
    await drainStaging(w)
    w.weAt = { ...w.weAt, end: endMomentOf(w, w.weSessions!['H1']!, at) }
  })

  reg.define(/^an agent that reads the session "H1" sees it ended, with the reason "other"$/, async (w: WorkflowEndsWorld) => {
    const read = await readSession(w, w.weSessions!['H1']!)
    expect(read['state']).toBe('ended')
    expect(read['ended_at']).toBe(new Date(w.weAt!['end']! * 1000).toISOString())
    expect(read['reason']).toEqual({ text: 'other', mark: CLIENT_WORDS_MARK })
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, not "stopped with its session"$/, async (w: WorkflowEndsWorld) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['end']! + 600))
    expect(head.facts['state']).toBe('closed')
    expect(head.facts['noticed_by']).toBeUndefined()
    // Closed by the workflow finishing, its result: the one close row.
    expect(sql<{ via: string }>(w, `SELECT json_extract(metadata_json, '$.${CLOSED_VIA_KEY}') AS via FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?`, w.weRun!.run))
      .toEqual([{ via: CLOSED_BY_WORKFLOW_FINISHING }])
    expect(sql(w, 'SELECT unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ unlisted_at: null, unlisted_by: null }])
  })

  // (kept for the Given above)
  /** S1's registry rows (its own and its subagents') and its launches, whole. */
  const snapshotOfS1 = (w: WorkflowEndsWorld): string => JSON.stringify([
    sql(w, 'SELECT * FROM session_registry WHERE session_id = ? ORDER BY agent_id', w.weSessions!['S1']!),
    sql(w, 'SELECT * FROM workflow_launches WHERE session_id = ? ORDER BY task_id', w.weSessions!['S1']!),
  ])

  reg.define(/^its session is noticed gone at the next session's start$/, async (w: WorkflowEndsWorld) => {
    await nextSessionStarts(w)
  })

  // terminal-exit-with-workflow-running: "s2" is the second subagent it
  // starts, inside a call at the exit.
  reg.define(/^its session ends by an exit$/, async (w: WorkflowEndsWorld) => {
    await exitFires(w)
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session" and "s2" "ended without a stop event"$/, async (w: WorkflowEndsWorld) => {
    const exited = w.weAt!['exit'] !== undefined
    const at = exited ? w.weAt!['exit']! : w.weAt!['noticed']!
    const read = await readRunAt(w, w.weRun!.run, at + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['noticed_at']).toBe(new Date(at * 1000).toISOString())
    expect(String(head.facts['noticed_by'])).toContain(exited ? 'reason "prompt_input_exit"' : `the start of session ${w.weSessions!['S2']!}`)
    expect(head.named.find((x) => x.agent_id === w.weRun!.names['s2'])?.outcome).toBe(OUTCOME_NO_STOP)
    const s2 = lanesOf(read).find((l) => l.agent_id === w.weRun!.names['s2'])
    expect(s2?.settledAt, 's2 settled at the moment the session ended or was noticed gone').toBe(at)
    // Nothing closed it: no result, no close row.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
  })

  // ── an exit (D520) ─────────────────────────────────────────────────

  reg.define(/^a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working, in the session "S1"$/, async (w: WorkflowEndsWorld) => {
    await exitedSession(w)
  })

  // The client's session end event, then the next session's start in the
  // checkout (the startup event of another recording of the same probe).
  reg.define(/^the developer exits Claude Code and the next session starts in that checkout$/, async (w: WorkflowEndsWorld) => {
    await exitFires(w)
    await nextSessionStarts(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S1" with an end recorded at the moment of the exit$/, (w: WorkflowEndsWorld) => {
    const [self] = sql<{ ended: string | null; noticed_at: number | null; noticed_by: string | null; stopped_at: number | null }>(w,
      "SELECT ended, noticed_at, noticed_by, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S1']!)
    expect(self, 'the session has no registration').toBeDefined()
    expect(self!.ended).toBe('session-end')
    expect(self!.noticed_at).toBe(w.weAt!['exit'])
    expect(self!.noticed_by).toMatch(/\(SessionEnd\), reason "prompt_input_exit"$/)
    // The end is the event's: no stop moment is written on a session's own registration.
    expect(self!.stopped_at).toBeNull()
    // The next session's own registration is not ended.
    expect(sql(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions!['S2']!)).toEqual([{ ended: null }])
  })

  reg.define(/^an agent that reads the run "r1" afterwards sees "s2" and "s3" each "ended without a stop event"$/, async (w: WorkflowEndsWorld) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    for (const n of ['s2', 's3']) {
      expect(headOf(read).named.find((x) => x.agent_id === w.weRun!.names[n])?.outcome, n).toBe(OUTCOME_NO_STOP)
      expect(lanesOf(read).find((l) => l.agent_id === w.weRun!.names[n])?.settledAt, `${n} settled at the exit`).toBe(w.weAt!['exit'])
    }
    // "s1" had stopped before the exit and is not settled by it.
    expect(lanesOf(read).find((l) => l.agent_id === w.weRun!.names['s1'])?.outcome).toBe(OUTCOME_WITH_SUMMARY)
  })

  reg.define(/^the packet handed to the new session's agent names the run "r1" as stopped unfinished$/, (w: WorkflowEndsWorld) => {
    const line = (w.wePacket ?? '').split('\n').find((l) => l.startsWith(`Workflow run "${w.weRun!.run}"`))
    expect(line, `the packet names no run "${w.weRun!.run}":\n${w.wePacket}`).toBeDefined()
    expect(line).toContain(' stopped unfinished with its session: ')
  })
}
