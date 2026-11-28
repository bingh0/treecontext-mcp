/**
 * journal-workflows: the scenarios of the beta.5 workflow cut bound so far.
 * The rest of the feature is held open in tests/journal/wip-register.ts,
 * each with why.
 *
 * Bound here (unit 1, the run and its lanes): a workflow's run names the
 * main agent as its opener and no agent as its closer (D517), and a launch
 * whose script runs a saved workflow is one run of every subagent it
 * started, no run opened for the inner one (D527), at the one size a
 * recording holds. Unit 2: a stall's restart joined by the run file
 * (D523/D611). Unit 2b, from the 2.1.328 recordings: no two subagents of a
 * workflow under one writer name (D488), and a failure of the main agent's
 * own turn kept as one row in its lane, settling nothing (D647, a composed
 * session, said where it is built). Unit 11, the line beside the result:
 * the D487 outline's rows 1|1 and 3|2 and the D536 outline's row 1|0|0; and,
 * defined but held open (wip-register.ts says which step and why), the
 * D513 outline's row 1|1, D525's row 3|2 and D526.
 *
 * Unit 3 (what a subagent is told at its start): D593's outline at the
 * two sizes the 2.1.328 recordings hold (1 subagent and 3), through the
 * subagent-start hook the block install writes. Not bound, each named in
 * the unit's report: D485's no-brief scenario (no recording ends with "no
 * issues found"), D593's briefed scenario (no recording holds a workflow
 * subagent of a "builder" type), D594 (the recordings were made when no
 * line was said, so no subagent in them was told one) and D533's scenario
 * (no recording holds subagents of 3 calls with the scenario's prompts).
 *
 * Every Given here is what Claude Code did, and every one is a session
 * recorded from Claude Code 2.1.327 or 2.1.328 (tests/fixtures/claude-code-hooks,
 * README there), replayed event by event through the commands of the block
 * install writes (`replayRecordedSession`, standins.ts, D634): no payload
 * here is written by hand, and none is repeated. An outline row at a size
 * no recording holds is left unbound: its Given matches no definition here,
 * so the row stays held open in the register. Repeating a recorded payload
 * would not honour such a row: a subagent is its agent id, and a repeat
 * carries the same id, so a repeated subagent is the same subagent acting
 * again (D608), never another lane.
 *
 * The client's run files (`run-files/`, D527, D572) are read here as files,
 * only to hold a Given to what the recording shows (which subagents an
 * inner workflow started); nothing the journal does is fed from them.
 *
 * A reader by plain SQL reads the store file with node:sqlite, read-only.
 * An agent that reads a run reads it through the tools, the export tool's
 * `run` (the door an agent uses), served over the store as a session's
 * server serves it (`mcpOver`).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { type RunWorld, openRunWorld, briefFor, seedCheckpoints, cpLabel, startContext, blocks } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS, type ReplayedEvent } from '../standins.js'
import { OUTCOME_NO_STOP, OUTCOME_NO_SUMMARY, OUTCOME_WITH_SUMMARY, OUTCOME_LIVE, EXTRA_DETAIL_MARK, RUN_FILE_SOURCE, TURN_FAILED_KIND, CLIENT_WORDS_MARK, RESUMED_KIND, RESUMED_MARK, CLIENT_DETAIL_SAYS } from '../../../src/subagent-endings.js'
import { SESSION_END_KIND } from '../../../src/persistence/held-events.js'
import { MAIN_WRITER, STORE_WRITER } from '../../../src/persistence/session-registry.js'
import {
  OPENED_VIA_WORKFLOW, CLOSED_VIA_KEY, CLOSED_BY_WORKFLOW_FINISHING, WORKFLOW_LABEL_KEY, WORKFLOW_TASK_KEY,
  WORKFLOW_SUBAGENT_TYPE, workflowLaunchOf, taskNotificationOf,
} from '../../../src/workflow-runs.js'
import { OPENED_BY_KEY, OPENED_VIA_KEY, CLOSED_BY_KEY } from '../../../src/runs.js'
import { finalMessageOf, turnWindow } from './journal-workflows-fx9.steps.js'
import { INSTRUCTIONS_CONTENT } from '../../../src/server/installer.js'
import { CALL_RECORD_WHY } from '../../../src/server/server.js'

const VERSION = '2.1.327'

/** A recorded workflow session, split where the workflow's result arrives:
 *  every event before it, and the result and what follows. */
export interface RecordedWorkflow {
  file: string
  events: Array<Record<string, unknown>>
  /** The line of the launch's PostToolUse, and of the result's prompt. */
  launchLine: number
  resultLine: number
  run: string
  taskId: string
  label: string
}

export interface WorkflowsWorld extends RunWorld {
  wf?: RecordedWorkflow
  /** The scenario's names for recorded subagents ("a1"), by agent id. */
  named?: Record<string, string>
  /** What the agent's read of the run returned (the export tool's reply). */
  runRead?: Record<string, unknown>
  /** What a reader's plain-SQL read returned. */
  reads?: unknown[]
  /** The line the journal emitted beside the workflow's result: the
   *  prompt hook's added context, or null when it printed nothing. */
  beside?: string | null
  /** The other workflow's run, where a scenario runs two at once. */
  runA?: string
  /** The recorded project directory, where a scenario replays each
   *  event's recorded cwd (D651: a subagent's temporary worktree). */
  recordedCwdRoot?: string
  /** Where a scenario names the moment the hook receives the result (unix seconds), the replay from the result sets the hook's clock at it. */
  resultClock?: number
  /** The client version of the two-at-once recording in use (fx9: 2.1.332 for the row of 1 and 2). */
  twoVersion?: string

  /** What the subagent-start hook printed for each recorded subagent, by agent id. */
  startContext?: Record<string, string[]>
  /** D802: the notes recording's inserts, replayed so far, and this
   *  build's reply text to each by the client's call id. */
  notes?: { inserts: number[]; agents: string[]; upTo: number; replies: Record<string, string>; session: string }
  /** D653: the call whose row a reader reads, by the client's id, and the
   *  row as read. */
  timedCall?: string
  timedRow?: { created_at: number; stored: number | null; writer: string | null }

  /** Unit fx8: what the replay fired, in order, where a Then reads a hook's output. */
  fired?: ReplayedEvent[]
  /** A failure event's recorded line and the moment its hook received it. */
  failure?: { line: number; at: number }
  /** A resumed Agent-tool subagent: its recording, id and the lines that matter. */
  resume?: { events: Array<Record<string, unknown>>; agent: string; session: string; secondStart: number; secondStop: number | null; calls: string[] }
  /** The scenario's subagents with no brief: the default one and the named one, by agent id. */
  nobrief?: { defaultId: string; reviewerId: string; defaultWf: RecordedWorkflow; reviewerWf: RecordedWorkflow }
  /** D560: each agent's rows as a reader's plain SQL chose them, in the order of their times. */
  hist?: Record<string, HistRow[]>
  /** The client version of the alongside recording in use (D560, fx9). */
  alongsideVersion?: string
  /** D560: the moment each recorded line's hook received its event. */
  clock?: number[]
}

/** One row of the journal as a reader of the store by plain SQL sees it. */
export interface HistRow {
  tool: string | null; use: string | null; kind: string | null; role: string | null; text: string
  writer: string | null; agent: string | null; run: string | null; at: number; stored: number | null; seq: number | null; session: string
}

/** The recorded session, its launch and its result, read from the events
 *  themselves; a recording that holds no launch or no result fails here. */
export function recordedWorkflow(file: string, version: string = VERSION): RecordedWorkflow {
  const events = recordedSession(version, file)
  const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
  expect(launches, `${file}: not one workflow launch`).toHaveLength(1)
  const launch = workflowLaunchOf(events[launches[0]!]!['tool_name'], events[launches[0]!]!['tool_response'])!
  const results = events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId ? [i] : []))
  expect(results, `${file}: not one result for the launch's task`).toHaveLength(1)
  expect(launch.taskId).not.toBeNull()
  expect(launch.label).not.toBeNull()
  return { file, events, launchLine: launches[0]!, resultLine: results[0]!, run: launch.run, taskId: launch.taskId!, label: launch.label! }
}

/** Claude Code firing the recorded session's events up to the result, or
 *  from the result on: every one through the commands install wires. */
export function replayUntilResult(w: WorkflowsWorld): void {
  const wf = w.wf!
  const fired = replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine, ...cwdOpts(w) })
  expect(fired.find((f) => f.line === wf.launchLine)?.hooks, 'the launch reached no hook install wires').toEqual(['post-tool-use'])
}
export function replayFromResult(w: WorkflowsWorld): void {
  const wf = w.wf!
  const fired = replayRecordedSession(w, wf.events, { lines: (l) => l >= wf.resultLine, ...cwdOpts(w), ...(w.resultClock !== undefined ? { env: { ...hookClockAt(w.resultClock), TC_HOOK_CLOCK_FROZEN: '1' } } : {}) })
  w.beside = emittedBeside(fired, wf.resultLine)
}
/** A scenario that replays each event's recorded cwd (D651, finding E-4)
 *  names the recorded project directory in `recordedCwdRoot`. */
const cwdOpts = (w: WorkflowsWorld): { recordedCwd?: { root: string } } => (w.recordedCwdRoot !== undefined ? { recordedCwd: { root: w.recordedCwdRoot } } : {})

/** The line the prompt hook emitted beside the result at `line`: its added
 *  context (the hook's whole output, which carries nothing else), or null
 *  when it printed nothing. */
export function emittedBeside(fired: ReplayedEvent[], line: number): string | null {
  const f = fired.find((x) => x.line === line)
  expect(f?.hooks, 'the result reached no hook install wires').toEqual(['user-prompt-submit'])
  const out = f!.stdout.join('').trim()
  if (out === '') return null
  const parsed = JSON.parse(out) as Record<string, unknown>
  expect(Object.keys(parsed), 'the hook said nothing but its added context').toEqual(['hookSpecificOutput'])
  const h = parsed['hookSpecificOutput'] as Record<string, unknown>
  expect(h).toEqual({ hookEventName: 'UserPromptSubmit', additionalContext: expect.any(String) })
  return String(h['additionalContext'])
}

/** One line from treecontext beside the result, as the hook emitted it. */
export function oneLineBeside(w: { beside?: string | null }): string {
  expect(w.beside, 'nothing from treecontext beside the result').toEqual(expect.any(String))
  expect(w.beside!.split('\n'), 'more than one line beside the result').toHaveLength(1)
  return w.beside!
}

/** The agent ids of the subagents the recording started, in its order. */
export const startedAgents = (wf: RecordedWorkflow): string[] =>
  wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))

export const sql = <T>(w: WorkflowsWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** The client's run record of a recorded workflow (run-files/, read as a
 *  file): each subagent's id and the phase the client grouped it under. */
function runRecordAgents(wf: RecordedWorkflow): Array<{ agentId: string; phase: string }> {
  const base = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', wf.file.replace(/\.ndjson$/, ''))
  const session = readdirSync(base)[0]!
  const record = join(base, session, 'workflows', `${wf.run}.json`)
  expect(existsSync(record), `no run record for ${wf.run}`).toBe(true)
  const progress = (JSON.parse(readFileSync(record, 'utf8')) as { workflowProgress: Array<Record<string, unknown>> }).workflowProgress
  return progress.filter((p) => p['type'] === 'workflow_agent').map((p) => ({ agentId: String(p['agentId']), phase: String(p['phaseTitle']) }))
}

/** The labels the client's own run file gave a recorded workflow's
 *  subagents (`run-files/`, read as a file only to hold a Given's names to
 *  the recording), by agent id. */
export function runFileLabels(version: string, wf: RecordedWorkflow): Map<string, string> {
  const base = join(RECORDED_HOOK_EVENTS, version, 'run-files', wf.file.replace(/\.ndjson$/, ''))
  const session = readdirSync(base)[0]!
  const lines = readFileSync(join(base, session, 'subagents', 'workflows', wf.run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['type'] === 'started')
  return new Map(lines.map((l) => [String(l['agentId']), String(l['label'])]))
}

/** The scenario's names for a recorded workflow's subagents, held to the
 *  labels the client's run file gave them: each name the scenario uses must
 *  be exactly one subagent's label. */
export function namedByLabel(version: string, wf: RecordedWorkflow, names: readonly string[]): Record<string, string> {
  const labels = runFileLabels(version, wf)
  const out: Record<string, string> = {}
  for (const n of names) {
    const ids = [...labels].filter(([, l]) => l === n).map(([id]) => id)
    expect(ids, `the run file labels exactly one subagent "${n}"`).toHaveLength(1)
    out[n] = ids[0]!
  }
  expect(Object.values(out).sort()).toEqual(startedAgents(wf).sort())
  return out
}

/** The workflow a scenario names, as the recording names it. The scenario
 *  words name a workflow by a label of their own ("audit"); the recorded
 *  launch carries the client's (`workflowName`). The label is the client's
 *  enrichment (D572) and nothing the Then asserts depends on it but which
 *  run is meant, so the scenario's name is held to the recording's here,
 *  in words a reader sees, never passed to the client. */
const RECORDED_AS: Record<string, { file: string; label: string }> = {
  audit: { file: 'workflow-launch-and-result.ndjson', label: 'pilot' },
  A: { file: 'workflow-nested.ndjson', label: 'parent' },
}

function recordedAs(name: string): RecordedWorkflow {
  const as = RECORDED_AS[name]
  expect(as, `no recording stands for the workflow "${name}"`).toBeDefined()
  const wf = recordedWorkflow(as!.file)
  expect(wf.label, `the workflow "${name}" is recorded as "${as!.label}"`).toBe(as!.label)
  return wf
}

/** The run an agent reads through the tools: the export tool's run, inline,
 *  through a server over the store. */
async function agentReadsRun(w: WorkflowsWorld, run: string): Promise<Array<{ content: string; metadata: Record<string, unknown> }>> {
  const client = w.client ?? await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  const nodes = (reply['nodes'] ?? (reply['handoff'] as Record<string, unknown> | undefined)?.['nodes']) as Array<Record<string, unknown>> | undefined
  expect(nodes, `the export of the run ${run} returned no entries: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
  return nodes!.map((n) => ({ content: String(n['content']), metadata: (n['metadata'] ?? {}) as Record<string, unknown> }))
}

/** The run an agent reads through the tools, the whole reply: its head
 *  (the lanes, each subagent's outcome, the run file's extra detail) and
 *  its entries. */
export async function agentReadsRunWhole(w: WorkflowsWorld, run: string): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
}

export interface LaneOfRead { agent_id: string; writer: string; outcome: string; clientWords: string | null; summary: string | null; extra_detail?: { mark: string; from: string; key: string; label: string | null; one_piece_of_work_with: string[] } }
export const laneOfRead = (w: WorkflowsWorld, name: string): LaneOfRead => {
  const id = w.named![name]!
  const lanes = (w.runRead!['lanes'] ?? []) as LaneOfRead[]
  const l = lanes.find((x) => x.agent_id === id)
  expect(l, `the read of the run lists no lane for "${name}" (${id})`).toBeDefined()
  return l!
}

/** The hook clock (tests/helpers/hook-clock.mjs): a hook process reads
 *  `at` at the moment its read of the payload returns. */
const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
export const hookClockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at) })
/** A moment of yesterday (UTC) by its time of day, in unix seconds. */
export const yesterdayAt = (hms: string): number => Date.parse(`${new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)}T${hms}Z`) / 1000
export const timeOfDay = (sec: number): string => new Date(sec * 1000).toISOString().slice(11, 19)

/** D802: workflow-identical-notes (2.1.328): three default subagents each
 *  call treecontext_insert with "no issues found". The recording's replies
 *  are the probe machine's server's; each insert is made here through this
 *  build's server at the recorded moment, just after the call's
 *  PreToolUse, as the session's one server serves every agent of it, and
 *  the client's echo carries this build's reply (`insertReplies`, the
 *  standins header's table). Nothing else of the recording changes. */
async function notesOpen(w: WorkflowsWorld): Promise<void> {
  w.wf = recordedWorkflow('workflow-identical-notes.ndjson', '2.1.328')
  const inserts = w.wf.events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' ? [i] : []))
  expect(inserts).toHaveLength(3)
  for (const i of inserts) expect((w.wf.events[i]!['tool_input'] as Record<string, unknown>)['content']).toBe('no issues found')
  const agents = inserts.map((i) => String(w.wf!.events[i]!['agent_id']))
  expect(new Set(agents).size).toBe(3)
  const session = String(w.wf.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
  await openCaptureWorld(w)
  w.notes = { inserts, agents, upTo: -1, replies: {}, session }
  await mcpOver(w, { ccSessionId: session, projectDir: w.proj! })
}

/** The recording replayed through line `to`, in its order. */
export function notesReplay(w: WorkflowsWorld, to: number): void {
  const n = w.notes!
  replayRecordedSession(w, w.wf!.events, { lines: (l) => l > n.upTo && l <= to, insertReplies: n.replies })
  n.upTo = to
}

/** The `k`th recorded insert: its PreToolUse, the call through this
 *  build's server, and, with `echo`, its echo (PostToolUse, PostToolBatch)
 *  carrying this build's reply. */
export async function notesInsert(w: WorkflowsWorld, k: number, opts: { echo: boolean }): Promise<Record<string, unknown>> {
  const n = w.notes!
  const line = n.inserts[k]!
  notesReplay(w, line)
  const pre = w.wf!.events[line]!
  const res = await w.client!.callTool({ name: 'treecontext_insert', arguments: { content: (pre['tool_input'] as Record<string, unknown>)['content'] } }) as { content: Array<{ type: string; text: string }> }
  n.replies[String(pre['tool_use_id'])] = res.content[0]!.text
  if (opts.echo) notesReplay(w, line + 2)
  return JSON.parse(res.content[0]!.text) as Record<string, unknown>
}

/** The notes of "no issues found" by plain SQL, oldest first. */
const notesHeld = (w: WorkflowsWorld): Array<{ node_id: string; agent: string | null; writer: string | null; src: string | null; cls: string }> => sql(w,
  `SELECT node_id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
          json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls
     FROM nodes WHERE dedup_class != 'auto' AND fingerprint = (SELECT fingerprint FROM nodes WHERE node_id = ?) ORDER BY created_at, rowid`,
  Object.keys(w.notes!.replies).length > 0 ? String(JSON.parse(Object.values(w.notes!.replies)[0]!)['node_id']) : '')

export const workflowsDefiner = (reg: Registry<WorkflowsWorld>): void => {
  // ── D517: the run's opener and closer ─────────────────────────────

  reg.define(/^a workflow "(audit)" launched by the main agent$/, async (w: WorkflowsWorld, name: unknown) => {
    w.wf = recordedAs(String(name))
    // The main agent launched it: the launch's payload names no subagent.
    const launch = w.wf.events[w.wf.launchLine]!
    expect(launch['agent_id']).toBeUndefined()
    await openCaptureWorld(w)
    replayUntilResult(w)
    // Open while it runs, with no brief anywhere in the store.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")).toEqual([])
  })

  reg.define(/^the workflow's result arrives$/, (w: WorkflowsWorld) => {
    replayFromResult(w)
  })

  reg.define(/^an agent that reads the run for "(?:audit)" sees the main agent named as its opener$/, async (w: WorkflowsWorld) => {
    const nodes = await agentReadsRun(w, w.wf!.run)
    const opens = nodes.filter((n) => n.metadata['kind'] === 'run-open')
    expect(opens).toHaveLength(1)
    expect(opens[0]!.metadata[OPENED_VIA_KEY]).toBe(OPENED_VIA_WORKFLOW)
    expect(opens[0]!.metadata[OPENED_BY_KEY]).toBe(MAIN_WRITER)
    expect(opens[0]!.metadata[WORKFLOW_LABEL_KEY]).toBe(w.wf!.label)
    expect(opens[0]!.metadata[WORKFLOW_TASK_KEY]).toBe(w.wf!.taskId)
    expect(opens[0]!.content).toBe(`run ${w.wf!.run} opened by ${MAIN_WRITER} at the launch of the workflow "${w.wf!.label}"`)
  })

  reg.define(/^the same agent sees the run read as closed by the workflow finishing, with no agent named as its closer$/, async (w: WorkflowsWorld) => {
    const nodes = await agentReadsRun(w, w.wf!.run)
    const closes = nodes.filter((n) => n.metadata['kind'] === 'run-close')
    expect(closes).toHaveLength(1)
    const close = closes[0]!
    expect(close.metadata[CLOSED_VIA_KEY]).toBe(CLOSED_BY_WORKFLOW_FINISHING)
    expect(close.metadata).not.toHaveProperty(CLOSED_BY_KEY)
    expect(close.metadata).not.toHaveProperty('_by_src')
    // The line's words, as a literal (D655): read as closed by the
    // workflow finishing, no agent named.
    expect(close.content).toBe(`run ${w.wf!.run} closed by the workflow finishing; no agent closed it`)
    // The row's writer is the store recording the result, never an agent:
    // not the main agent that launched it, not a subagent.
    expect(close.metadata['_writer']).toBe(STORE_WRITER)
    expect(close.metadata['_writer_src']).toBe('store')
    expect(close.metadata).not.toHaveProperty('_writer_agent_id')
    // Closed at the result: nothing closed it before the result's event.
    const [row] = sql<{ created_at: number }>(w, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")
    const [open] = sql<{ created_at: number }>(w, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open'")
    expect(row!.created_at).toBeGreaterThan(open!.created_at)
  })

  // ── D527: a workflow running a saved workflow is one run ──────────

  // Bound at the one size a recording holds: an outer workflow of 2
  // subagents running a saved workflow of 3. Every other row's Given
  // matches no definition and stays held open (see the module comment).
  reg.define(/^workflow "(A)" that starts (2) subagents of its own and runs the saved workflow "B" as one of its steps, which starts (3)$/, async (w: WorkflowsWorld, name: unknown, outer: unknown, inner: unknown) => {
    w.wf = recordedAs(String(name))
    // What the recording shows, held from the client's own run record (a
    // file, read here only to check the Given): the launch's own phase
    // started `outer` subagents and the saved workflow's `inner`, and the
    // hooks saw every one of them start as a default workflow subagent.
    const record = runRecordAgents(w.wf)
    const phases = [...new Set(record.map((r) => r.phase))]
    expect(phases).toHaveLength(2)
    expect(record.filter((r) => r.phase === phases[0]).length).toBe(Number(outer))
    expect(record.filter((r) => r.phase === phases[1]).length).toBe(Number(inner))
    expect(startedAgents(w.wf).sort()).toEqual(record.map((r) => r.agentId).sort())
    for (const e of w.wf.events.filter((x) => x['hook_event_name'] === 'SubagentStart')) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    // One launch: the saved workflow sent no launch of its own.
    expect(w.wf.events.filter((e) => e['tool_name'] === 'Workflow' && e['hook_event_name'] === 'PostToolUse')).toHaveLength(1)
    await openCaptureWorld(w)
    replayUntilResult(w)
  })

  reg.define(/^the result of "A" arrives$/, (w: WorkflowsWorld) => {
    replayFromResult(w)
  })

  reg.define(/^a reader of the store by plain SQL finds one run for the launch, listing (\d+) subagents$/, (w: WorkflowsWorld, total: unknown) => {
    const opens = sql<{ run: string; via: string; task: string }>(w,
      `SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.opened_via') AS via, json_extract(metadata_json, '$.task_id') AS task
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open'`)
    expect(opens).toEqual([{ run: w.wf!.run, via: OPENED_VIA_WORKFLOW, task: w.wf!.taskId }])
    const lanes = sql<{ agent_id: string }>(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? ORDER BY started_at, agent_id', w.wf!.run)
    expect(lanes).toHaveLength(Number(total))
    expect(lanes.map((l) => l.agent_id).sort()).toEqual(startedAgents(w.wf!).sort())
    // Every one of them ended with its summary in its own lane, a row of
    // the run naming its own subagent.
    const summaries = sql<{ agent: string; writer: string; run: string }>(w,
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'`)
    expect(summaries.map((s) => s.agent).sort()).toEqual(startedAgents(w.wf!).sort())
    // Every row of every lane names the run it was written in (fx9: held for the saved workflow's subagents too).
    for (const id of startedAgents(w.wf!)) {
      const rows = sql<{ run: string | null }>(w, "SELECT json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
      expect(rows.length, id).toBeGreaterThan(0)
      for (const r of rows) expect(r.run, id).toBe(w.wf!.run)
    }
    for (const s of summaries) {
      expect(s.run).toBe(w.wf!.run)
      expect(s.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${s.agent}`)
    }
    // And the run is closed at the result.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", w.wf!.run)).toHaveLength(1)
  })

  reg.define(/^the reader finds no run opened for "B"$/, (w: WorkflowsWorld) => {
    // The only run in the store is the launch's: no open row names another
    // run, and none is labelled for the saved workflow.
    const runs = sql<{ run: string }>(w,
      `SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes
        WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')`)
    expect(runs.map((r) => r.run)).toEqual([w.wf!.run])
    expect(sql(w, 'SELECT DISTINCT workflow_run FROM session_registry WHERE workflow_run IS NOT NULL')).toEqual([{ workflow_run: w.wf!.run }])
  })

  // ── D523 as D611 amends it: a stall's restart joined by the client's run
  //    file, as extra detail ──

  // Bound from workflow-stall-restarts.ndjson, whose run file gives every
  // attempt of one piece of work the same key and label. "a1" is the first
  // attempt of a piece of work the client started exactly twice, which
  // stalled (no stop event, no failure event), and "a1-retry" its restart,
  // which ended with a final message: chosen from the run file read as a
  // file, the only place that joins them, and held to the events.
  reg.define(/^a stalled workflow subagent "(a1)" and its restart "(a1-retry)", given the same key and label in the client's own run file, and the workflow's result has arrived$/, async (w: WorkflowsWorld, first: unknown, retry: unknown) => {
    const file = 'workflow-stall-restarts.ndjson'
    w.wf = recordedWorkflow(file)
    const base = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', file.replace(/\.ndjson$/, ''))
    const session = readdirSync(base)[0]!
    const started = readFileSync(join(base, session, 'subagents', 'workflows', w.wf.run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['type'] === 'started')
    const byKey = new Map<string, Array<Record<string, unknown>>>()
    for (const s of started) byKey.set(String(s['key']), [...(byKey.get(String(s['key'])) ?? []), s])
    const stopped = new Set(w.wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id'])))
    const failed = new Set(w.wf.events.filter((e) => e['hook_event_name'] === 'StopFailure').map((e) => String(e['agent_id'])))
    const pair = [...byKey.values()].find((a) => a.length === 2 && !stopped.has(String(a[0]!['agentId'])) && stopped.has(String(a[1]!['agentId'])))
    expect(pair, 'a piece of work the client started twice, the first stalled, the second stopped').toBeDefined()
    const [a, b] = pair!.map((x) => String(x['agentId'])) as [string, string]
    expect(failed.has(a)).toBe(false)
    expect(pair![0]!['label']).toBe(pair![1]!['label'])
    // Two subagents by the client's events: two starts, two ids.
    expect(w.wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart' && (e['agent_id'] === a || e['agent_id'] === b))).toHaveLength(2)
    w.named = { [String(first)]: a, [String(retry)]: b }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, file)
    replayUntilResult(w)
    replayFromResult(w)
  })

  reg.define(/^an agent reads the workflow's run$/, async (w: WorkflowsWorld) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
  })

  reg.define(/^the agent sees, as extra detail, that "(a1)" and "(a1-retry)" are one piece of work$/, (w: WorkflowsWorld, first: unknown, retry: unknown) => {
    const x = laneOfRead(w, String(first))
    const y = laneOfRead(w, String(retry))
    for (const [l, other] of [[x, y], [y, x]] as const) {
      expect(l.extra_detail?.mark).toBe(EXTRA_DETAIL_MARK)
      expect(l.extra_detail?.from).toBe(RUN_FILE_SOURCE)
      expect(l.extra_detail?.one_piece_of_work_with).toEqual([other.agent_id])
    }
    expect(x.extra_detail!.key).toBe(y.extra_detail!.key)
    // D572: the run record beside it gives the client's status word for
    // the run; the script ran no saved workflow (fx10-read).
    expect(w.runRead!['run_file']).toEqual({
      mark: EXTRA_DETAIL_MARK, from: RUN_FILE_SOURCE, found: true,
      client_status: { text: '"completed"', mark: "the client's words", detail: EXTRA_DETAIL_MARK, from: "the client's run record" }, inner_workflows: [],
      lanes_say: CLIENT_DETAIL_SAYS,
    })
  })

  reg.define(/^the agent sees "(a1)" still read as "ended without a stop event" and "(a1-retry)" with its own lane$/, async (w: WorkflowsWorld, first: unknown, retry: unknown) => {
    const x = laneOfRead(w, String(first))
    expect([x.outcome, x.summary, x.clientWords]).toEqual([OUTCOME_NO_STOP, null, null])
    const y = laneOfRead(w, String(retry))
    expect(y.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${y.agent_id}`)
    expect(y.writer).not.toBe(x.writer)
    expect(y.outcome).toBe(OUTCOME_WITH_SUMMARY)
    // Its own lane: its summary is a pointer in the read (never its text,
    // D522), and the row the pointer names was written by it.
    const nodes = ((w.runRead!['nodes'] ?? []) as Array<{ nodeId: string; metadata: Record<string, unknown> }>)
    expect(y.summary).toEqual(expect.any(String))
    expect(nodes.find((n) => n.nodeId === y.summary)).toBeUndefined()
    const client = w.client ?? await mcpOver(w)
    const row = (parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: y.summary! } }))['nodes'] as Array<{ metadata: Record<string, unknown> }>)[0]!
    expect(row.metadata['_writer']).toBe(y.writer)
    expect(nodes.filter((n) => n.metadata['_writer'] === x.writer)).toEqual([])
  })

  // ── D488: no two subagents of a workflow under one writer name ─────

  // Bound from workflow-3-subagents-2-calls.ndjson (2.1.328): 3 default
  // subagents, 2 Bash calls each; the client's run file labels them "a1",
  // "a2" and "a3" (read as a file, only to hold the names to the
  // recording). The scenario's "audit" is the recorded workflow "w3x2".
  reg.define(/^the workflow "(audit)" whose (3) default subagents "(a1)", "(a2)" and "(a3)", each of agent type "workflow-subagent", each made (2) tool calls$/, async (w: WorkflowsWorld, _name: unknown, n: unknown, a1: unknown, a2: unknown, a3: unknown, calls: unknown) => {
    const version = '2.1.328'
    w.wf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', version)
    expect(w.wf.label).toBe('w3x2')
    expect(startedAgents(w.wf)).toHaveLength(Number(n))
    for (const e of w.wf.events.filter((x) => x['hook_event_name'] === 'SubagentStart')) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    w.named = namedByLabel(version, w.wf, [String(a1), String(a2), String(a3)])
    // Each made exactly that many calls, by the client's own events.
    for (const id of Object.values(w.named)) {
      expect(w.wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id)).toHaveLength(Number(calls))
    }
    await openCaptureWorld(w)
    replayUntilResult(w)
    replayFromResult(w)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL looks for the rows of "(a3)"$/, (w: WorkflowsWorld, name: unknown) => {
    w.reads = sql<{ tool: string | null; writer: string; agent: string; run: string | null; use: string | null }>(w,
      `SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_agent_id') AS agent,
              json_extract(metadata_json, '$._writer_run') AS run, json_extract(metadata_json, '$.tool_use_id') AS use
         FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, w.named![String(name)]!)
  })

  reg.define(/^the reader finds (2) tool call rows written by "(a3)", each naming "a3" as its writer, and each tool call row of "(a1)" and "(a2)" naming its own subagent$/, (w: WorkflowsWorld, n: unknown, a3: unknown, a1: unknown, a2: unknown) => {
    const toolRows = (id: string): Array<{ tool: string; writer: string; use: string }> => sql<{ tool: string; writer: string; use: string }>(w,
      `SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.tool_use_id') AS use
         FROM nodes WHERE json_extract(metadata_json, '$.tool_name') IS NOT NULL AND json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, id)
    const mine = (w.reads as Array<{ tool: string | null; writer: string; agent: string; use: string | null }>).filter((r) => r.tool !== null)
    const id3 = w.named![String(a3)]!
    expect(mine).toHaveLength(Number(n))
    for (const r of mine) {
      expect(r.agent).toBe(id3)
      expect(r.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id3}`)
    }
    // The rows are its own calls, by the client's call ids.
    const calls = (id: string): string[] => w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id).map((e) => String(e['tool_use_id'])).sort()
    expect(mine.map((r) => String(r.use)).sort()).toEqual(calls(id3))
    const writers = new Set<string>()
    for (const name of [String(a1), String(a2)]) {
      const id = w.named![name]!
      const rs = toolRows(id)
      expect(rs.map((r) => r.use).sort()).toEqual(calls(id))
      for (const r of rs) expect(r.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id}`)
      writers.add(rs[0]!.writer)
    }
    writers.add(mine[0]!.writer)
    // Three writer names, one per subagent; no tool row of the run under
    // the type every one of them shares.
    expect(writers.size).toBe(3)
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_name') IS NOT NULL AND json_extract(metadata_json, '$._writer') = ?", WORKFLOW_SUBAGENT_TYPE)).toEqual([])
  })

  reg.define(/^the reader finds (3) lanes, each naming the run for "(?:audit)"$/, (w: WorkflowsWorld, n: unknown) => {
    const lanes = sql<{ agent_id: string }>(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', w.wf!.run)
    expect(lanes.map((l) => l.agent_id)).toEqual(Object.values(w.named!).sort())
    expect(lanes).toHaveLength(Number(n))
    // Every row of each lane names the run.
    for (const id of Object.values(w.named!)) {
      const rs = sql<{ run: string | null }>(w, "SELECT json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
      expect(rs.length).toBeGreaterThan(0)
      expect(rs.every((r) => r.run === w.wf!.run)).toBe(true)
    }
  })

  // ── D647: a failure naming no subagent ─────────────────────────────

  // COMPOSED, said as such: no recording holds the main agent's own turn
  // failing while a workflow and an Agent-tool subagent run. The session is
  // workflow-3-subagents-2-calls.ndjson (2.1.328: 3 default subagents,
  // labelled "a1".."a3" by the client's run file), fired up to its
  // subagents' first stop, so all three are still working; into it the
  // recorded Agent-tool session agent-tool-background-return.ndjson
  // (2.1.327: a subagent the Agent tool started in the BACKGROUND, the
  // scenario's "explorer") is fired up to the Agent tool's own result
  // (`async_launched`, naming the subagent), before the subagent's stop,
  // its own session start and instructions left out as the host's; then
  // the recorded failure of the main agent's own turn (main-turn-refused,
  // 2.1.328: `StopFailure` with no agent fields, `error`
  // "model_not_found"). An order the client can produce: a background
  // Agent call returns at once and the workflow runs in the background, so
  // the main agent goes on making model calls while both work, and its
  // next turn's call can fail then (a foreground Agent call would hold the
  // main agent's turn, making no model call that could fail). Every
  // payload is the client's own, the inserted ones carrying the host's
  // session id (the replay's one rewrite); only the order is composed.
  // Honest because what the journal does with a failure event reads that
  // event's own fields alone (no agent named: the main agent's turn), and
  // the live subagents are the client's own events.
  reg.define(/^a session whose main agent launched the workflow "(audit)" of (3) subagents, "(a1)", "(a2)" and "(a3)", all still working, and started the subagent "(explorer)" with the Agent tool, still working$/, async (w: WorkflowsWorld, _name: unknown, n: unknown, a1: unknown, a2: unknown, a3: unknown, explorer: unknown) => {
    const version = '2.1.328'
    w.wf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', version)
    expect(w.wf.events[w.wf.launchLine]!['agent_id']).toBeUndefined()
    expect(startedAgents(w.wf)).toHaveLength(Number(n))
    w.named = namedByLabel(version, w.wf, [String(a1), String(a2), String(a3)])
    const firstStop = w.wf.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(w.wf.events.slice(0, firstStop).filter((e) => e['hook_event_name'] === 'SubagentStart')).toHaveLength(Number(n))
    const tool = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
    // The Agent tool's own result: launched in the background, naming the
    // subagent it started; the subagent's stop comes after it.
    const launched = tool.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent')
    const result = tool[launched]!['tool_response'] as Record<string, unknown>
    expect([result['isAsync'], result['status']]).toEqual([true, 'async_launched'])
    const toolStart = tool.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    expect(toolStart).toBeGreaterThan(-1)
    expect(result['agentId']).toBe(tool[toolStart]!['agent_id'])
    const toolStop = tool.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(toolStop).toBeGreaterThan(launched)
    const ret = launched + 1
    w.named[String(explorer)] = String(tool[toolStart]!['agent_id'])
    const session = String(w.wf.events[0]!['session_id'])
    await openCaptureWorld(w)
    replayRecordedSession(w, w.wf.events, { lines: (l) => l < firstStop })
    replayRecordedSession(w, tool, { sessionId: session, lines: (l, e) => l < ret && !['SessionStart', 'InstructionsLoaded'].includes(String(e['hook_event_name'])) })
    w.sessionId = session
  })

  reg.define(/^the client's failure event arrives naming no subagent, the main agent's own turn having failed with the error "(model_not_found)"$/, (w: WorkflowsWorld, error: unknown) => {
    const failed = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    const line = failed.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    const e = failed[line]!
    expect([e['agent_id'], e['agent_type'], e['error']]).toEqual([undefined, undefined, String(error)])
    const fired = replayRecordedSession(w, failed, { sessionId: w.sessionId!, lines: (l) => l === line })
    expect(fired.map((f) => f.hooks)).toEqual([['stop-failure']])
    expect(fired[0]!.stdout).toEqual([''])
  })

  reg.define(/^a reader of the store by plain SQL finds (1) row in the main agent's lane saying the turn failed, with "(model_not_found)" as the client's words$/, (w: WorkflowsWorld, n: unknown, error: unknown) => {
    const rs = sql<{ content: string; writer: string; src: string; session: string; err: string | null; agent: string | null }>(w,
      `SELECT content, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_src') AS src, session_key AS session,
              json_extract(metadata_json, '$.client_error') AS err, json_extract(metadata_json, '$._writer_agent_id') AS agent
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?`, TURN_FAILED_KIND)
    expect(rs).toHaveLength(Number(n))
    const r = rs[0]!
    // The main agent's lane: the session's own, no subagent's.
    expect([r.writer, r.session, r.agent]).toEqual([MAIN_WRITER, w.sessionId, null])
    expect(r.src).toBe('store')
    expect(r.err).toBe(String(error))
    expect(r.content).toContain(`${JSON.stringify(String(error))} (${CLIENT_WORDS_MARK})`)
  })

  reg.define(/^the reader finds the run for "(?:audit)" still open, with "(a1)", "(a2)" and "(a3)" each still live, and "(explorer)" still live, none of them settled or retired$/, (w: WorkflowsWorld, a1: unknown, a2: unknown, a3: unknown, explorer: unknown) => {
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", w.wf!.run)).toEqual([])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?", w.wf!.run)).toHaveLength(1)
    for (const name of [String(a1), String(a2), String(a3), String(explorer)]) {
      const [r] = sql<{ stopped_at: number | null; ended: string | null; noticed_at: number | null; client_error: string | null }>(w,
        'SELECT stopped_at, ended, noticed_at, client_error FROM session_registry WHERE agent_id = ?', w.named![name]!)
      expect(r, `${name} is registered`).toBeDefined()
      expect(r, name).toEqual({ stopped_at: null, ended: null, noticed_at: null, client_error: null })
    }
    for (const name of [String(a1), String(a2), String(a3)]) {
      expect(sql(w, 'SELECT 1 FROM session_registry WHERE agent_id = ? AND workflow_run = ?', w.named![name]!, w.wf!.run)).toHaveLength(1)
    }
  })

  reg.define(/^the reader finds the main agent's session reading as not ended$/, (w: WorkflowsWorld) => {
    // The session's own registration carries no end, and no end of the
    // session is held: the client's failure of a turn is not its end.
    expect(sql(w, "SELECT stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ''", w.sessionId!)).toEqual([{ stopped_at: null }])
    expect(sql(w, 'SELECT 1 FROM held_events WHERE session_id = ? AND kind = ?', w.sessionId!, SESSION_END_KIND)).toEqual([])
    expect(sql(w, "SELECT kind FROM held_events WHERE session_id = ?", w.sessionId!)).toEqual([{ kind: 'stop-failure' }])
  })

  // ── Unit 11: the line beside a workflow's result ───────────────────

  // D487 (rows 1|1 and 3|2): each row's workflow is a recording of that
  // size (2.1.328): workflow-1-subagent-1-call (1 default subagent, 1 Bash
  // call) and workflow-3-subagents-2-calls (3 default subagents, 2 Bash
  // calls each), every one ending with a final message. The scenario's
  // "audit" names the recorded workflow, as RECORDED_AS does above. Row
  // 0|2 matches no definition (no recording launches a workflow that
  // starts no subagent and has subagents making calls) and stays held.
  // fx9: the 0-subagent row is the 2.1.332 recording r1-zero-subagent-workflow
  // (a script that starts no subagent, typed by drive/scenarios, D1223).
  const BY_SIZE: Record<string, { file: string; version: string }> = {
    '1|1': { file: 'workflow-1-subagent-1-call.ndjson', version: '2.1.328' },
    '3|2': { file: 'workflow-3-subagents-2-calls.ndjson', version: '2.1.328' },
    '0|2': { file: 'r1-zero-subagent-workflow.ndjson', version: '2.1.332' },
  }

  /** The recorded workflow of `n` default subagents each making `c` calls
   *  and ending with a final message, held to the recording's own events. */
  const recordedOfSize = (n: number, c: number): RecordedWorkflow => {
    const at = BY_SIZE[`${n}|${c}`]
    expect(at, `no recording holds a workflow of ${n} subagents making ${c} calls each`).toBeDefined()
    const wf = recordedWorkflow(at!.file, at!.version)
    // The main agent launched it: the launch's payload names no subagent.
    expect(wf.events[wf.launchLine]!['agent_id']).toBeUndefined()
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(n)
    for (const e of starts) {
      expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
      const id = e['agent_id']
      expect(wf.events.filter((x) => x['hook_event_name'] === 'PostToolUse' && x['agent_id'] === id)).toHaveLength(c)
      const stops = wf.events.filter((x) => x['hook_event_name'] === 'SubagentStop' && x['agent_id'] === id)
      expect(stops).toHaveLength(1)
      expect(String(stops[0]!['last_assistant_message'] ?? '').trim()).not.toBe('')
    }
    expect(wf.events.filter((e) => e['hook_event_name'] === 'StopFailure')).toEqual([])
    return wf
  }

  reg.define(/^a Claude Code session in the main checkout, with no brief written$/, async (w: WorkflowsWorld) => {
    await openCaptureWorld(w)
  })

  // Row 0 (fx13, D487's zero-subagent scenario of its own, 2d): no subagent, so no
  // calls to name: r1's two calls each of no subagent stay the recording's 0|2 key.
  reg.define(/^the main agent launches the workflow "audit" whose script runs (0|1|3) default subagents of agent type "workflow-subagent"(?:, each making (1|2) tool calls and ending with a final message)?$/, (w: WorkflowsWorld, n: unknown, c0: unknown) => {
    const c = c0 === undefined ? 2 : c0
    w.wf = recordedOfSize(Number(n), Number(c))
    clientRunFilesBeside(w, BY_SIZE[`${n}|${c}`]!.version, w.wf.file)
    replayUntilResult(w)
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")).toEqual([])
  })

  reg.define(/^the workflow's result arrives in the conversation$/, async (w: WorkflowsWorld) => {
    replayFromResult(w)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds exactly one run for "audit", opened at the launch, with no brief$/, (w: WorkflowsWorld) => {
    const opens = sql<{ run: string; via: string; task: string; call: string; brief: string | null }>(w,
      `SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.opened_via') AS via, json_extract(metadata_json, '$.task_id') AS task,
              json_extract(metadata_json, '$.launch_tool_use_id') AS call, json_extract(metadata_json, '$.brief') AS brief
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open'`)
    const launch = w.wf!.events[w.wf!.launchLine]!
    expect(opens).toEqual([{ run: w.wf!.run, via: OPENED_VIA_WORKFLOW, task: w.wf!.taskId, call: String(launch['tool_use_id']), brief: null }])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")).toEqual([])
  })

  reg.define(/^the reader finds that run closed at the result$/, (w: WorkflowsWorld) => {
    const closes = sql<{ at: number; via: string; task: string }>(w,
      `SELECT created_at AS at, json_extract(metadata_json, '$.closed_via') AS via, json_extract(metadata_json, '$.task_id') AS task
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?`, w.wf!.run)
    expect(closes.map((c) => [c.via, c.task])).toEqual([[CLOSED_BY_WORKFLOW_FINISHING, w.wf!.taskId]])
    // At the result: the moment the launch's result ended it.
    expect(sql<{ ended: number }>(w, 'SELECT ended_at AS ended FROM workflow_launches WHERE task_id = ?', w.wf!.taskId)).toEqual([{ ended: closes[0]!.at }])
  })

  reg.define(/^an agent that reads that run sees it list (\d+) lanes(?:, each subagent ended with a summary)?$/, async (w: WorkflowsWorld, n: unknown) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lanes = (w.runRead['lanes'] ?? []) as LaneOfRead[]
    expect(lanes.map((l) => l.agent_id).sort()).toEqual(startedAgents(w.wf!).sort())
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect([l.outcome, typeof l.summary]).toEqual([OUTCOME_WITH_SUMMARY, 'string'])
  })

  reg.define(/^a reader of the store by plain SQL finds in each of those lanes (\d+) tool call rows and one summary row$/, (w: WorkflowsWorld, c: unknown) => {
    for (const id of startedAgents(w.wf!)) {
      const rs = sql<{ tool: string | null; kind: string | null }>(w,
        "SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
      expect(rs.filter((r) => r.tool !== null), id).toHaveLength(Number(c))
      expect(rs.filter((r) => r.kind === 'subagent-summary'), id).toHaveLength(1)
    }
  })

  reg.define(/^the line the journal emits beside the workflow's result says the run has (\d+) subagents$/, (w: WorkflowsWorld, n: unknown) => {
    const line = oneLineBeside(w)
    const count = Number(n)
    expect(line.startsWith(`treecontext: workflow run "${w.wf!.run}" (label "${w.wf!.label}"): ${count} subagent${count === 1 ? '' : 's'}, `)).toBe(true)
  })

  // D536 (row 1|0|0): workflow-1-subagent-1-call (2.1.328), its one
  // subagent ending with a final message, none stopping without one, none
  // refused. The rows 1|1|2 and 0|0|1 match no definition: no recording
  // holds those sizes, and the recorded refusals are in workflows of other
  // shapes.
  reg.define(/^a workflow in which (1|0) subagents end with a final message, (1|0) stop having left no final message and no structured reply, and (0|1|2) are refused by the model before their first turn with no stop event sent, the client stating the reason "(model_not_found)" for each$/, async (w: WorkflowsWorld, summary: unknown, nosummary: unknown, nostop: unknown, _error: unknown) => {
    // Row 1|0|0: workflow-1-subagent-1-call (2.1.328). Rows 0|0|1 and 1|1|2
    // (fx9): r12-refused-mixes (2.1.332), turn 1 (one subagent refused) and
    // turn 2 (a final one, one whose structured reply failed its schema and
    // so left none, and two refused).
    const key = `${String(summary)}|${String(nosummary)}|${String(nostop)}`
    const at = ({ '1|0|0': { file: 'workflow-1-subagent-1-call.ndjson', version: '2.1.328', turn: -1 }, '0|0|1': { file: 'r12-refused-mixes.ndjson', version: '2.1.332', turn: 0 }, '1|1|2': { file: 'r12-refused-mixes.ndjson', version: '2.1.332', turn: 1 } } as Record<string, { file: string; version: string; turn: number }>)[key]
    expect(at, `no recording holds a workflow of ${key}`).toBeDefined()
    w.wf = at!.turn < 0 ? recordedWorkflow(at!.file, at!.version) : turnWindow(at!.file, at!.turn)
    const started = startedAgents(w.wf)
    const stopsOf = (id: string): Array<Record<string, unknown>> => w.wf!.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
    const failed = new Set(w.wf.events.filter((e) => e['hook_event_name'] === 'StopFailure').map((e) => String(e['agent_id'])))
    const said = (id: string): boolean => finalMessageOf(w.wf!, id) !== null
    expect(started.filter((id) => stopsOf(id).length > 0 && said(id))).toHaveLength(Number(summary))
    expect(started.filter((id) => stopsOf(id).length > 0 && !said(id))).toHaveLength(Number(nosummary))
    expect(started.filter((id) => failed.has(id) && stopsOf(id).length === 0)).toHaveLength(Number(nostop))
    for (const e of w.wf.events.filter((x) => x['hook_event_name'] === 'StopFailure')) expect(e['error']).toBe('model_not_found')
    expect(started).toHaveLength(Number(summary) + Number(nosummary) + Number(nostop))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, at!.version, at!.file)
    replayUntilResult(w)
  })

  reg.define(/^the line the journal emits beside the result counts (\d+) "ended with a summary", (\d+) "stopped leaving no summary" and (\d+) "ended without a stop event"$/, (w: WorkflowsWorld, a: unknown, b: unknown, c: unknown) => {
    const line = oneLineBeside(w)
    expect(line).toContain(`, ${String(a)} ended with a summary, ${String(b)} stopped leaving no summary, ${String(c)} ended without a stop event;`)
    expect(line).toContain(`treecontext: workflow run "${w.wf!.run}"`)
  })

  reg.define(/^an agent that reads the run sees the same three counts, (\d+), (\d+) and (\d+)$/, async (w: WorkflowsWorld, a: unknown, b: unknown, c: unknown) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    expect(w.runRead['outcomes']).toMatchObject({ [OUTCOME_WITH_SUMMARY]: Number(a), [OUTCOME_NO_SUMMARY]: Number(b), [OUTCOME_NO_STOP]: Number(c) })
  })

  reg.define(/^the agent sees "(model_not_found)" beside each of the (\d+) refused subagents, marked as the client's words$/, (w: WorkflowsWorld, error: unknown, n: unknown) => {
    const lanes = (w.runRead!['lanes'] ?? []) as LaneOfRead[]
    const refused = lanes.filter((l) => l.outcome === OUTCOME_NO_STOP)
    expect(refused).toHaveLength(Number(n))
    for (const l of refused) expect(l.clientWords).toBe(String(error))
    // No words beside any other lane: nothing the client did not state.
    for (const l of lanes.filter((x) => x.outcome !== OUTCOME_NO_STOP)) expect(l.clientWords).toBeNull()
  })

  // D513 (row 1|1, its first Then): workflow-1-subagent-1-call (2.1.328).
  // Its other Thens read the run "before the next hook event is delivered"
  // and need the subagent's captured call in the journal by then, which
  // this build does not do (the call waits in staging for the server's
  // drain): they stay unbound, so the row stays held.
  reg.define(/^a workflow of (1) default subagent, making (1) tool call and ending with a final message$/, async (w: WorkflowsWorld, n: unknown, c: unknown) => {
    w.wf = recordedOfSize(Number(n), Number(c))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', w.wf.file)
    replayUntilResult(w)
  })

  reg.define(/^the workflow's result arrives and the line beside it is put together$/, (w: WorkflowsWorld) => {
    replayFromResult(w)
  })

  reg.define(/^the line the journal emits beside the workflow's result counts (\d+) subagents? ended with a summary$/, (w: WorkflowsWorld, n: unknown) => {
    const count = Number(n)
    expect(oneLineBeside(w)).toContain(`: ${count} subagent${count === 1 ? '' : 's'}, ${count} ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event;`)
  })

  // D525 (row 3|2) and D526: two-workflows-at-once.ndjson (2.1.328), one
  // message launching "wf-a" (3 subagents labelled a1..a3 in the client's
  // run file, sleeping 8 s) and "wf-b" (2 quick ones, b1 and b2). The
  // scenario's "A" and "B" are those. The Thens reading each subagent of
  // "A" as "not yet ended" are bound below (the owner's ruling of
  // 2026-11-19: that is the one word for a subagent with no stop event
  // at the read). Row 1|2 of D525's outline has no recording (workflow "A"
  // of 1 subagent), so that outline stays listed in the register.
  const twoAtOnce = async (w: WorkflowsWorld, file = 'two-workflows-at-once.ndjson', version = '2.1.328', names = ['wf-a', 'wf-b']): Promise<void> => {
    w.twoVersion = version
    const events = recordedSession(version, file)
    const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [{ i, l: workflowLaunchOf(e['tool_name'], e['tool_response'])! }] : []))
    expect(launches.map((x) => x.l.label)).toEqual(names)
    const b = launches[1]!
    const resultB = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === b.l.taskId)
    expect(resultB).toBeGreaterThan(-1)
    w.wf = { file, events, launchLine: b.i, resultLine: resultB, run: b.l.run, taskId: b.l.taskId!, label: b.l.label! }
    w.runA = launches[0]!.l.run
    await openCaptureWorld(w)
    clientRunFilesBeside(w, version, file)
    replayRecordedSession(w, events, { lines: (l) => l < resultB })
  }
  const labelsOf = (w: WorkflowsWorld, run: string): Map<string, string> => runFileLabels(w.twoVersion ?? '2.1.328', { ...w.wf!, run })

  reg.define(/^the main agent launches workflow "A" with (3|1) subagents and, while it runs, workflow "B" with (2) subagents$/, async (w: WorkflowsWorld, a: unknown, b: unknown) => {
    // Row 3|2: two-workflows-at-once (2.1.328). Row 1|2 (fx9): r5 (2.1.332),
    // A of 1 subagent in a 45 s pause, B of 2 quick ones, one message.
    if (Number(a) === 1) await twoAtOnce(w, 'r5-workflows-1-and-2-at-once.ndjson', '2.1.332', ['wa1', 'wb2'])
    else await twoAtOnce(w)
    expect(labelsOf(w, w.runA!).size).toBe(Number(a))
    expect(labelsOf(w, w.wf!.run).size).toBe(Number(b))
  })

  reg.define(/^workflow "A" with the 3 subagents "(a1)", "(a2)" and "(a3)" and workflow "B" with the 2 subagents "(b1)" and "(b2)" running at once$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    await twoAtOnce(w)
    const ids = new Map([...labelsOf(w, w.runA!), ...labelsOf(w, w.wf!.run)].map(([id, label]) => [label, id]))
    w.named = Object.fromEntries(names.map((n) => [String(n), ids.get(String(n))!]))
    expect(Object.values(w.named).every((id) => typeof id === 'string')).toBe(true)
    expect(Object.values(w.named).sort()).toEqual(startedAgents(w.wf!).sort())
  })

  reg.define(/^every subagent of "A" is still working when the result of "B" arrives$/, (w: WorkflowsWorld) => {
    // By the client's events: each subagent of "A" started before the
    // result of "B", and none stopped or failed before it.
    const before = w.wf!.events.slice(0, w.wf!.resultLine)
    for (const id of labelsOf(w, w.runA!).keys()) {
      expect(before.some((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === id), id).toBe(true)
      expect(before.some((e) => ['SubagentStop', 'StopFailure'].includes(String(e['hook_event_name'])) && e['agent_id'] === id), id).toBe(false)
    }
  })

  reg.define(/^the result of "B" arrives$/, (w: WorkflowsWorld) => {
    const fired = replayRecordedSession(w, w.wf!.events, { lines: (l) => l === w.wf!.resultLine })
    w.beside = emittedBeside(fired, w.wf!.resultLine)
  })

  reg.define(/^a reader of the store by plain SQL finds two runs, each subagent's lane naming its own workflow's run and no other$/, async (w: WorkflowsWorld) => {
    await drainStaging(w)
    const runs = sql<{ run: string }>(w, "SELECT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' ORDER BY run")
    expect(runs.map((r) => r.run).sort()).toEqual([w.runA!, w.wf!.run].sort())
    for (const run of [w.runA!, w.wf!.run]) {
      for (const id of labelsOf(w, run).keys()) {
        expect(sql(w, 'SELECT workflow_run AS run FROM session_registry WHERE agent_id = ?', id), id).toEqual([{ run }])
        const rows = sql<{ run: string | null }>(w, "SELECT json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
        for (const r of rows) expect(r.run, id).toBe(run)
      }
    }
  })

  reg.define(/^the line the journal emits beside the result of "B" counts (2) subagents$/, (w: WorkflowsWorld, n: unknown) => {
    const line = oneLineBeside(w)
    expect(line.startsWith(`treecontext: workflow run "${w.wf!.run}" (label "${w.wf!.label}"): ${String(n)} subagents, `)).toBe(true)
    // Nothing of "A" in it: neither its run nor any of its subagents.
    expect(line).not.toContain(w.runA!)
    for (const id of labelsOf(w, w.runA!).keys()) expect(line).not.toContain(id)
  })

  reg.define(/^the reader of the store by plain SQL finds the run for "B" closed at its result$/, (w: WorkflowsWorld) => {
    const [close] = sql<{ at: number }>(w, "SELECT created_at AS at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", w.wf!.run)
    expect(close).toBeDefined()
    expect(sql(w, 'SELECT ended_at AS ended FROM workflow_launches WHERE task_id = ?', w.wf!.taskId)).toEqual([{ ended: close!.at }])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", w.runA!)).toEqual([])
  })

  reg.define(/^an agent that reads the run for "A" sees exactly 3 subagents listed, "(a1)", "(a2)" and "(a3)"$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    const read = await agentReadsRunWhole(w, w.runA!)
    expect(((read['lanes'] ?? []) as LaneOfRead[]).map((l) => l.agent_id).sort()).toEqual(names.map((n) => w.named![String(n)]!).sort())
  })

  reg.define(/^the same agent reading the run for "B" sees exactly 2 subagents listed, "(b1)" and "(b2)"$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    const read = await agentReadsRunWhole(w, w.wf!.run)
    expect(((read['lanes'] ?? []) as LaneOfRead[]).map((l) => l.agent_id).sort()).toEqual(names.map((n) => w.named![String(n)]!).sort())
  })

  // ── D593: a workflow subagent is told in one line it need not orient ──

  // Bound at the two sizes a recording holds: workflow-1-subagent-1-call and
  // workflow-3-subagents-2-calls (2.1.328). The Given's instructions are the
  // block install writes (its Session Start steps), held to what the
  // recording shows of the client: it loaded the user's instruction file at
  // the session's start (InstructionsLoaded), and in the 1-subagent
  // recording the main agent did run the routine's first call
  // (treecontext_status). The recording's payloads name no instruction
  // text, so the routine's steps are the block's.
  reg.define(/^a session whose instructions tell every session to run the orientation routine first$/, () => {
    const steps = INSTRUCTIONS_CONTENT.split('## Session Start')[1]!.split('## What to Write Manually')[0]!
    expect(steps).toContain('treecontext_status')
    expect(steps).toContain('treecontext_query(')
  })

  const SIZES: Record<string, string> = { '1': 'workflow-1-subagent-1-call.ndjson', '3': 'workflow-3-subagents-2-calls.ndjson' }
  reg.define(/^a workflow of (\d+) subagents starts$/, async (w: WorkflowsWorld, n: unknown) => {
    const file = SIZES[String(n)]
    expect(file, `no recording holds a workflow of ${String(n)} subagents`).toBeDefined()
    w.wf = recordedWorkflow(file!, '2.1.328')
    expect(startedAgents(w.wf)).toHaveLength(Number(n))
    expect(w.wf.events[0]!['hook_event_name']).toBe('InstructionsLoaded')
    for (const e of w.wf.events.filter((x) => x['hook_event_name'] === 'SubagentStart')) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    await openCaptureWorld(w)
    const fired = replayRecordedSession(w, w.wf.events, { lines: (l) => l < w.wf!.resultLine })
    w.startContext = {}
    for (const f of fired.filter((x) => x.event === 'SubagentStart')) {
      expect(f.hooks, 'a subagent start reached no hook install wires').toContain('subagent-start')
      w.startContext[String(f.payload['agent_id'])] = f.stdout
    }
    expect(Object.keys(w.startContext).sort()).toEqual(startedAgents(w.wf).sort())
  })

  reg.define(/^the context the subagent-start hook emits for each of the (\d+) subagents carries one line saying it need not run the orientation routine and to begin from its prompt$/, (w: WorkflowsWorld, n: unknown) => {
    const ids = Object.keys(w.startContext!)
    expect(ids).toHaveLength(Number(n))
    for (const id of ids) {
      const outs = w.startContext![id]!.filter((o) => o.trim() !== '')
      expect(outs, `${id}: the hook printed once`).toHaveLength(1)
      const out = JSON.parse(outs[0]!) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } }
      expect(out.hookSpecificOutput.hookEventName).toBe('SubagentStart')
      const lines = out.hookSpecificOutput.additionalContext.split('\n').filter((l) => /need not run/i.test(l))
      expect(lines, `${id}: exactly one line says it need not run the routine`).toHaveLength(1)
      expect(lines[0]).toMatch(/need not run the Session Start routine/)
      expect(lines[0]).toMatch(/begin from your prompt/)
      // It is the whole of what a subagent with no brief is told.
      expect(out.hookSpecificOutput.additionalContext).toBe(lines[0])
    }
  })

  /** The read's section of a run: its facts and counts, as the steps read it. */
  interface RunReadHead { facts: { state: string }; counts: Record<string, number>; named: Array<{ agent_id: string; outcome: string }> }

  reg.define(/^an agent that reads the run for "A" sees it open, listing (3|1) subagents, each "not yet ended"$/, async (w: WorkflowsWorld, n: unknown) => {
    const read = await agentReadsRunWhole(w, w.runA!)
    const lanes = (read['lanes'] ?? []) as LaneOfRead[]
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect(l.outcome, l.agent_id).toBe('not yet ended')
    // The run is open (its result has not arrived), and its counts say so
    // in the same word: all of them "not yet ended", none settled.
    const rr = read['run_read'] as RunReadHead
    expect(rr.facts.state).toBe('open')
    expect(rr.counts).toMatchObject({ subagents: Number(n), ended_with_a_summary: 0, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': Number(n) })
    expect(read['outcomes']).toMatchObject({ 'not yet ended': Number(n) })
    expect(rr.named.map((x) => x.outcome)).toEqual(Array.from({ length: Number(n) }, () => 'not yet ended'))
  })

  reg.define(/^an agent that reads the run for "A" sees each of "(a1)", "(a2)" and "(a3)" "not yet ended"$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    const read = await agentReadsRunWhole(w, w.runA!)
    const lanes = (read['lanes'] ?? []) as LaneOfRead[]
    const named = (read['run_read'] as RunReadHead).named
    for (const name of names) {
      const id = w.named![String(name)]!
      expect(lanes.find((l) => l.agent_id === id)?.outcome, String(name)).toBe('not yet ended')
      expect(named.find((x) => x.agent_id === id)?.outcome, String(name)).toBe('not yet ended')
    }
  })

  // ── D653: a row's event time is the moment its hook received the event ──

  // From workflow-3-subagents-2-calls (2.1.328): "a7" is the scenario's
  // name for the subagent whose call is the session's first subagent call
  // (choice 1: the name is a handle no Then reads as a label, and no
  // recording labels a subagent "a7"). Each event is fired through the
  // commands install wires with the hook's clock set, at its receipt, a
  // second after the event before it, so that call's hook receives it at
  // the scenario's moment (hook-clock.mjs); the whole session waits in
  // staging, the journal behind, until the drain runs at the stored moment
  // (only Date faked, so its I/O runs as ever).
  reg.define(/^a subagent "(a7)" whose tool call event a hook received at (\d\d:\d\d:\d\d) and whose row the journal stored at (\d\d:\d\d:\d\d) under load$/, async (w: WorkflowsWorld, _name: unknown, received: unknown, stored: unknown) => {
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const line = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && typeof e['agent_id'] === 'string')
    const call = events[line]!
    expect(call['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    w.named = { a7: String(call['agent_id']) }
    w.timedCall = String(call['tool_use_id'])
    const at = yesterdayAt(String(received))
    const drainAt = yesterdayAt(String(stored))
    expect(at + (events.length - 1 - line), 'the session ends before the stored moment').toBeLessThan(drainAt)
    await openCaptureWorld(w)
    for (let i = 0; i < events.length; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: hookClockAt(at + (i - line)) })
    // Behind: nothing of the session is in the journal yet; the call waits
    // in staging with the moment its hook received it.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", w.timedCall)).toEqual([])
    expect(sql<{ t: number }>(w, 'SELECT timestamp AS t FROM staging WHERE tool_use_id = ?', w.timedCall).map((r) => timeOfDay(r.t))).toEqual([String(received)])
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(drainAt * 1000))
      await drainStaging(w)
    } finally { vi.useRealTimers() }
  })

  reg.define(/^a reader of the store by plain SQL reads that row$/, (w: WorkflowsWorld) => {
    const rows = sql<{ created_at: number; stored: number | null; writer: string | null }>(w,
      `SELECT created_at, json_extract(metadata_json, '$.ingested_at') AS stored, json_extract(metadata_json, '$._writer_agent_id') AS writer
         FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?`, w.timedCall!)
    expect(rows).toHaveLength(1)
    w.timedRow = rows[0]!
  })

  reg.define(/^the reader finds the row carrying (\d\d:\d\d:\d\d) as its event time and (\d\d:\d\d:\d\d) as its stored time$/, (w: WorkflowsWorld, received: unknown, stored: unknown) => {
    const r = w.timedRow!
    expect(r.writer).toBe(w.named!['a7'])
    // Its time is the event's, to the second the hook received it on (the
    // journal claims no finer time than that, D653), never the drain's.
    expect(timeOfDay(r.created_at)).toBe(String(received))
    expect(Math.floor(r.created_at)).toBe(yesterdayAt(String(received)))
    expect(r.stored).not.toBeNull()
    expect(timeOfDay(r.stored!)).toBe(String(stored))
  })

  // ── D512, D802: a subagent's note is never left out of its lane ──
  // workflow-identical-notes in its recorded order: "a1"'s insert, its
  // echo and its stop come before "a2"'s insert. The drain runs between
  // them, so "a1"'s writer is confirmed by its echo before "a2" writes:
  // the case D796's first edge lost (notes more than a drain tick apart).
  reg.define(/^the workflow subagent "(?:a1)" whose lane holds the note "no issues found"$/, async (w: WorkflowsWorld) => {
    await notesOpen(w)
    const r = await notesInsert(w, 0, { echo: true })
    // In the recording, a1 stops before a2 writes.
    const stop = w.wf!.events.findIndex((e, i) => i > w.notes!.upTo && e['hook_event_name'] === 'SubagentStop')
    expect(stop).toBeLessThan(w.notes!.inserts[1]!)
    expect(w.wf!.events[stop]!['agent_id']).toBe(w.notes!.agents[0])
    notesReplay(w, w.notes!.inserts[1]! - 1)
    await drainStaging(w)
    // The tools door could not tell the agents of the session apart; the
    // echo named a1.
    expect(r['writer_src']).toBe('concurrent')
    expect(notesHeld(w).map((x) => [x.agent, x.src])).toEqual([[w.notes!.agents[0], 'echo']])
  })

  reg.define(/^the workflow subagent "(?:a2)" inserts the note "no issues found"$/, async (w: WorkflowsWorld) => {
    const r = await notesInsert(w, 1, { echo: true })
    expect(r['deduplicated'] ?? false).toBe(false)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the lane of "(a2)" holding (1) row with "no issues found", written by "a2"$/, (w: WorkflowsWorld, _a2: unknown, n: unknown) => {
    const a2 = w.notes!.agents[1]!
    const rows = notesHeld(w).filter((x) => x.agent === a2)
    expect(rows).toHaveLength(Number(n))
    expect(rows[0]).toMatchObject({ writer: `${WORKFLOW_SUBAGENT_TYPE}@${a2}`, src: 'echo' })
  })

  reg.define(/^the reader finds the lane of "(a1)" still holding its own (1) row with "no issues found", written by "a1"$/, (w: WorkflowsWorld, _a1: unknown, n: unknown) => {
    const a1 = w.notes!.agents[0]!
    const rows = notesHeld(w).filter((x) => x.agent === a1)
    expect(rows).toHaveLength(Number(n))
    expect(rows[0]).toMatchObject({ writer: `${WORKFLOW_SUBAGENT_TYPE}@${a1}`, src: 'echo' })
    // Two rows in all, one in each lane.
    expect(notesHeld(w)).toHaveLength(2)
  })

  // ── D796's third edge, kept by D802: an id-less import lands once ──
  reg.define(/^a store holding the note "no issues found" written by a workflow subagent in a call with no record of its caller, the journal not yet having confirmed who wrote it$/, async (w: WorkflowsWorld) => {
    await notesOpen(w)
    const r = await notesInsert(w, 0, { echo: false })
    await drainStaging(w)
    // D1350: the insert carries no id of the client's, so no record told its writer.
    expect(r['writer_src']).toBe('concurrent')
    expect(r['caller_record']).toBe(CALL_RECORD_WHY.noId)
    expect(notesHeld(w).map((x) => [x.src, x.cls])).toEqual([['concurrent', 'curated_guessed']])
  })

  // The file also holds a note no row of the store holds, the control: a
  // build whose import never lands anything fails on it.
  const CONTROL = 'the import landed this'
  reg.define(/^a file holding the note "no issues found" with no id$/, (w: WorkflowsWorld) => {
    mkdirSync(join(w.proj!, 'handoffs'), { recursive: true })
    const at = Date.now() / 1000
    writeFileSync(join(w.proj!, 'handoffs', 'notes.json'), JSON.stringify({ version: 1, nodes: [{ content: 'no issues found', createdAt: at }, { content: CONTROL, createdAt: at }] }))
  })

  reg.define(/^the file is imported twice$/, async (w: WorkflowsWorld) => {
    const counts: unknown[] = []
    for (let i = 0; i < 2; i++) {
      const r = parseTool(await w.client!.callTool({ name: 'treecontext_import', arguments: { path: 'handoffs/notes.json' } }))
      counts.push(r['imported_count'])
    }
    // The first import lands the control alone, the second nothing.
    expect(counts).toEqual([1, 0])
  })

  reg.define(/^a reader of the store by plain SQL finds one row holding "no issues found"$/, (w: WorkflowsWorld) => {
    expect(notesHeld(w)).toHaveLength(1)
    expect(sql(w, 'SELECT 1 FROM nodes WHERE CAST(content AS TEXT) = ?', CONTROL)).toHaveLength(1)
  })

  // ════════════════════════════════════════════════════════════════════
  // Unit fx8-bind-workflows: seven scenarios whose every step a recording
  // already held. Each Given is a session recorded from Claude Code 2.1.327
  // or 2.1.328, replayed through the commands install wires; the names the
  // scenarios give ("a1", "explorer") are held to the recording's labels
  // where it has them (the client's run file, read as a file) and are
  // handles where it has none, as "a7" is in D653's step above.
  // ════════════════════════════════════════════════════════════════════

  /** The tool call ids a recorded agent made (its PostToolUse events), the
   *  Workflow launch left out; `null` for the main agent (no agent_id). */
  /** A subagent's own calls: every call but the hand-back of its report (2.1.332's way of ending, one more tool row in its lane). */
  const ownCallsOf = (events: Array<Record<string, unknown>>, agent: string): string[] =>
    events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent && e['tool_name'] !== 'SubagentHandback').map((e) => String(e['tool_use_id']))
  const handbacksOf = (events: Array<Record<string, unknown>>, agent: string): number =>
    events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent && e['tool_name'] === 'SubagentHandback').length
  const callsOf = (events: Array<Record<string, unknown>>, agent: string | null): string[] =>
    events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] !== 'Workflow' && (agent === null ? e['agent_id'] === undefined : e['agent_id'] === agent)).map((e) => String(e['tool_use_id']))

  /** The rows a writer holds, as a reader of the store by plain SQL sees them,
   *  in the order of their times (a tie broken by the sequence number the row
   *  was given at capture, D752). `where` names the writer. */
  const rowsWhere = (w: WorkflowsWorld, where: string, ...params: Array<string | number>): HistRow[] => sql<HistRow>(w,
    `SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.tool_use_id') AS use, json_extract(metadata_json, '$.kind') AS kind,
            json_extract(metadata_json, '$.role') AS role, CAST(content AS TEXT) AS text, json_extract(metadata_json, '$._writer') AS writer,
            json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer_run') AS run, created_at AS at,
            json_extract(metadata_json, '$.ingested_at') AS stored, insert_generation AS seq, session_key AS session
       FROM nodes WHERE ${where} ORDER BY created_at, insert_generation`, ...params)
  const laneOf = (w: WorkflowsWorld, agent: string): HistRow[] => rowsWhere(w, "json_extract(metadata_json, '$._writer_agent_id') = ?", agent)
  const rowOfCall = (w: WorkflowsWorld, use: string): HistRow => {
    const rows = rowsWhere(w, "json_extract(metadata_json, '$.tool_use_id') = ?", use)
    expect(rows, `one row for the call ${use}`).toHaveLength(1)
    return rows[0]!
  }

  // ── D487: each subagent's lane is its own, named for the run, closed by nobody's call ──

  const ALONGSIDE_FILE = 'workflow-main-agent-works-alongside.ndjson'

  reg.define(/^a Claude Code session whose main agent makes (3) tool calls of its own while the workflow "(audit)" runs$/, async (w: WorkflowsWorld, n: unknown, _name: unknown) => {
    w.wf = recordedWorkflow(ALONGSIDE_FILE, '2.1.328')
    // The scenario's "audit" is the recorded workflow "wmain" (as RECORDED_AS does above).
    expect(w.wf.label).toBe('wmain')
    expect(w.wf.events[w.wf.launchLine]!['agent_id']).toBeUndefined()
    const mine = callsOf(w.wf.events, null)
    expect(mine).toHaveLength(Number(n))
    // Made while the workflow runs: after its launch, before its result.
    for (const id of mine) {
      const at = w.wf.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === id)
      expect(at).toBeGreaterThan(w.wf.launchLine)
      expect(at).toBeLessThan(w.wf.resultLine)
    }
    await openCaptureWorld(w)
  })

  reg.define(/^the workflow's (3) default subagents "(a1)", "(a2)" and "(a3)" each make (2) tool calls and end with the final messages "(done1)", "(done2)" and "(done3)"$/, (w: WorkflowsWorld, n: unknown, a1: unknown, a2: unknown, a3: unknown, calls: unknown, d1: unknown, d2: unknown, d3: unknown) => {
    const wf = w.wf!
    w.named = namedByLabel('2.1.328', wf, [String(a1), String(a2), String(a3)])
    expect(startedAgents(wf)).toHaveLength(Number(n))
    for (const [name, done] of [[a1, d1], [a2, d2], [a3, d3]] as const) {
      const id = w.named[String(name)]!
      expect(callsOf(wf.events, id), String(name)).toHaveLength(Number(calls))
      const stops = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
      expect(stops.map((e) => [e['agent_type'], e['last_assistant_message']]), String(name)).toEqual([[WORKFLOW_SUBAGENT_TYPE, String(done)]])
    }
  })

  reg.define(/^no agent has made a call to close the run$/, (w: WorkflowsWorld) => {
    // Every call of the session, the main agent's and the subagents', is
    // the Workflow launch or a Bash command: no call of any agent writes to
    // the journal, so none can close a run (the store closes it at the result).
    const tools = new Set(w.wf!.events.filter((e) => ['PreToolUse', 'PostToolUse'].includes(String(e['hook_event_name']))).map((e) => String(e['tool_name'])))
    expect([...tools].sort()).toEqual(['Bash', 'Workflow'])
    replayUntilResult(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the lane of "(a1)" holding its own (2) tool calls and its summary, and no row of "(a2)", "(a3)" or the main agent$/, async (w: WorkflowsWorld, a1: unknown, n: unknown, a2: unknown, a3: unknown) => {
    await drainStaging(w)
    const wf = w.wf!
    const id = w.named![String(a1)]!
    const lane = laneOf(w, id)
    // Its own calls, by the client's call ids, and one summary: nothing else.
    expect(lane.filter((r) => r.tool !== null).map((r) => String(r.use)).sort()).toEqual(callsOf(wf.events, id).sort())
    expect(lane.filter((r) => r.tool !== null)).toHaveLength(Number(n))
    const summaries = lane.filter((r) => r.kind === 'subagent-summary')
    expect(summaries).toHaveLength(1)
    expect(summaries[0]!.text).toContain('done1')
    expect(lane).toHaveLength(Number(n) + 1)
    // The rows of the others sit in lanes of their own.
    for (const other of [w.named![String(a2)]!, w.named![String(a3)]!]) {
      for (const use of callsOf(wf.events, other)) expect(rowOfCall(w, use).agent, `the call ${use}`).toBe(other)
    }
    for (const use of callsOf(wf.events, null)) {
      // The main agent's own row names no subagent: its hook payload names none.
      const r = rowOfCall(w, use)
      expect([r.agent, r.run, r.writer === null || r.writer === MAIN_WRITER], `the main agent's call ${use}`).toEqual([null, null, true])
    }
  })

  reg.define(/^the reader finds each of the (3) rows in the lane of "(a2)" naming its writer as the subagent "a2" of the run for "(?:audit)"$/, (w: WorkflowsWorld, n: unknown, a2: unknown) => {
    const id = w.named![String(a2)]!
    const lane = laneOf(w, id)
    expect(lane).toHaveLength(Number(n))
    for (const r of lane) {
      expect([r.writer, r.agent, r.run], r.use ?? r.kind ?? '').toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${id}`, id, w.wf!.run])
    }
  })

  reg.define(/^an agent that reads the run for "(?:audit)" sees the run list the lanes of "(a1)", "(a2)" and "(a3)"$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    expect(((w.runRead['lanes'] ?? []) as LaneOfRead[]).map((l) => l.agent_id).sort()).toEqual(names.map((n) => w.named![String(n)]!).sort())
  })

  reg.define(/^a reader of the store by plain SQL finds each of those (3) lanes naming the run for "(?:audit)"$/, (w: WorkflowsWorld, n: unknown) => {
    const ids = Object.values(w.named!)
    expect(ids).toHaveLength(Number(n))
    for (const id of ids) {
      expect(sql(w, 'SELECT workflow_run AS run FROM session_registry WHERE agent_id = ?', id), id).toEqual([{ run: w.wf!.run }])
      const lane = laneOf(w, id)
      expect(lane.length).toBeGreaterThan(0)
      for (const r of lane) expect(r.run, id).toBe(w.wf!.run)
    }
  })

  reg.define(/^an agent that reads the run for "(?:audit)" sees it closed, listing "(a1)", "(a2)" and "(a3)" as ended with a summary$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    const read = await agentReadsRunWhole(w, w.wf!.run)
    expect((read['run_read'] as RunReadHead).facts.state).toBe('closed')
    const lanes = (read['lanes'] ?? []) as LaneOfRead[]
    for (const n of names) expect(lanes.find((l) => l.agent_id === w.named![String(n)])?.outcome, String(n)).toBe(OUTCOME_WITH_SUMMARY)
    expect(lanes).toHaveLength(names.length)
  })

  reg.define(/^the agent, following each summary's pointer, reaches the summaries "(done1)", "(done2)" and "(done3)" of "(a1)", "(a2)" and "(a3)"$/, async (w: WorkflowsWorld, d1: unknown, d2: unknown, d3: unknown, a1: unknown, a2: unknown, a3: unknown) => {
    const client = w.client ?? await mcpOver(w)
    for (const [done, name] of [[d1, a1], [d2, a2], [d3, a3]] as const) {
      const lane = laneOfRead(w, String(name))
      expect(lane.summary, `${String(name)} has a summary pointer`).toEqual(expect.any(String))
      const row = (parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: lane.summary! } }))['nodes'] as Array<{ content: string; metadata: Record<string, unknown> }>)[0]!
      expect(row.content).toContain(String(done))
      expect(row.metadata['_writer']).toBe(lane.writer)
      expect(row.metadata['_writer_agent_id']).toBe(w.named![String(name)])
    }
  })

  // ── D494: a failure event settles the subagent it names when it arrives ──

  // workflow-subagent-endings (2.1.327): a workflow of 8 whose "bad-model"
  // subagent is refused before its first turn: `StopFailure` naming it
  // (error "model_not_found"), no stop event, before the result. The
  // scenario's "a2" is the handle for it (no recording labels a subagent
  // "a2" there). The replay stops at the line before the failure, so the
  // workflow is still running; the failure's hook receives its event at a
  // moment the step names (the hook's clock frozen at it).
  reg.define(/^a workflow of (8) subagents still running, whose subagent "(a2)" ends before making any tool call$/, async (w: WorkflowsWorld, n: unknown, a2: unknown) => {
    const version = '2.1.327'
    w.wf = recordedWorkflow('workflow-subagent-endings.ndjson', version)
    expect(runFileLabels(version, w.wf).size).toBe(Number(n))
    const line = w.wf.events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    expect(line).toBeGreaterThan(w.wf.launchLine)
    expect(line).toBeLessThan(w.wf.resultLine)
    const id = String(w.wf.events[line]!['agent_id'])
    expect(w.wf.events.filter((e) => e['agent_id'] === id && ['PreToolUse', 'PostToolUse'].includes(String(e['hook_event_name']))), 'it made no tool call').toEqual([])
    expect(w.wf.events.filter((e) => e['agent_id'] === id && e['hook_event_name'] === 'SubagentStop'), 'and sent no stop event').toEqual([])
    w.named = { [String(a2)]: id }
    // Each event's hook receives it at a moment of yesterday's, a second
    // after the one before (the clock frozen at it), so the failure's moment
    // follows the subagent's start as it does in a session.
    const base = yesterdayAt('10:15:00')
    w.failure = { line, at: base + line }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, version, w.wf.file)
    for (let i = 0; i < line; i++) replayRecordedSession(w, w.wf.events, { lines: (l) => l === i, env: { ...hookClockAt(base + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    // Still running: every subagent started so far is live, the run open.
    const read = await agentReadsRunWhole(w, w.wf.run)
    expect(((read['lanes'] ?? []) as LaneOfRead[]).length).toBeGreaterThan(1)
    for (const l of (read['lanes'] ?? []) as LaneOfRead[]) expect(l.outcome, l.agent_id).toBe(OUTCOME_LIVE)
  })

  reg.define(/^the client's failure event arrives naming "(a2)" and the error "(model_not_found)", before the workflow's result$/, (w: WorkflowsWorld, a2: unknown, error: unknown) => {
    const { line, at } = w.failure!
    const e = w.wf!.events[line]!
    expect([e['agent_id'], e['error']]).toEqual([w.named![String(a2)], String(error)])
    const fired = replayRecordedSession(w, w.wf!.events, { lines: (l) => l === line, env: { ...hookClockAt(at), TC_HOOK_CLOCK_FROZEN: '1' } })
    expect(fired.map((f) => f.hooks)).toEqual([['stop-failure']])
  })

  reg.define(/^an agent that reads the run, before the workflow's result arrives, sees "(a2)" read as "ended without a stop event", settled at the moment the failure event arrived$/, async (w: WorkflowsWorld, a2: unknown) => {
    // Before the result: no result line has been replayed.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lane = laneOfRead(w, String(a2)) as LaneOfRead & { settledAt?: number; settled_at?: number }
    expect(lane.outcome).toBe(OUTCOME_NO_STOP)
    expect(lane.clientWords).toBe('model_not_found')
    expect(lane.summary).toBeNull()
    const settled = lane.settledAt ?? lane.settled_at
    expect(settled, 'the lane says when it was settled').toEqual(expect.anything())
    expect(typeof settled === 'number' ? settled : Date.parse(String(settled)) / 1000).toBe(w.failure!.at)
    // The run is still open and no other subagent is settled with it.
    expect((w.runRead['run_read'] as RunReadHead).facts.state).toBe('open')
    for (const l of (w.runRead['lanes'] ?? []) as LaneOfRead[]) if (l.agent_id !== w.named![String(a2)]) expect(l.outcome, l.agent_id).toBe(OUTCOME_LIVE)
  })

  // ── D608, D609: a subagent the Agent tool started, resumed under the same id ──

  // D608: agent-tool-resumed-after-summary (2.1.328): "explorer" ended with
  // "found 2 callers", was resumed by SendMessage (a second SubagentStart
  // under its id) and ended again with "found 3 callers".
  reg.define(/^a subagent "(explorer)" the Agent tool started, that ended with the summary "(found 2 callers)" and was resumed under the same id$/, async (w: WorkflowsWorld, name: unknown, first: unknown) => {
    const events = recordedSession('2.1.328', 'agent-tool-resumed-after-summary.ndjson')
    const launch = events.find((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent')!
    expect((launch['tool_input'] as Record<string, unknown>)['description']).toBe(String(name))
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' ? [i] : []))
    expect([starts.length, stops.length]).toEqual([2, 2])
    const agent = String(events[starts[0]!]!['agent_id'])
    expect(events[starts[1]!]!['agent_id']).toBe(agent)
    expect(events[stops[0]!]!['last_assistant_message']).toBe(String(first))
    expect(starts[1]).toBeGreaterThan(stops[0]!)
    const resumedBy = events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SendMessage')!
    expect((resumedBy['tool_response'] as Record<string, unknown>)['success']).toBe(true)
    w.resume = { events, agent, session: String(events[0]!['session_id']), secondStart: starts[1]!, secondStop: stops[1]!, calls: [] }
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < stops[1]! })
    await drainStaging(w)
    // Resumed and still working (fx9, WF-R1): the lane reads live, its first ending's
    // summary notwithstanding, so the guard that a summary older than the resume ends nothing is held.
    expect(w.store!.subagentLanes().filter((l) => l.agent_id === agent).map((l) => l.outcome), 'live after the resume').toEqual([OUTCOME_LIVE])
  })

  reg.define(/^"(explorer)" ends again with the final message "(found 3 callers)"$/, async (w: WorkflowsWorld, _name: unknown, again: unknown) => {
    const r = w.resume!
    expect(r.events[r.secondStop!]!['last_assistant_message']).toBe(String(again))
    replayRecordedSession(w, r.events, { lines: (l) => l === r.secondStop })
    await drainStaging(w)
  })

  /** What an agent reads of one subagent's trail through the export tool's
   *  `writer`, oldest first, the mark of a resume (stamped with the
   *  subagent's type, naming its id) included. */
  const trailOf = async (w: WorkflowsWorld, agent: string): Promise<Array<{ content: string; kind: string | null; resumedAgent: string | null }>> => {
    const client = w.client ?? await mcpOver(w)
    const own = (parseTool(await client.callTool({ name: 'treecontext_export', arguments: { writer: agent } }))['nodes'] ?? []) as Array<Record<string, unknown>>
    return own.map((n) => ({ content: String(n['content']), kind: ((n['metadata'] ?? {}) as Record<string, unknown>)['kind'] as string | null ?? null, resumedAgent: ((n['metadata'] ?? {}) as Record<string, unknown>)['resumed_agent_id'] as string | null ?? null }))
  }

  reg.define(/^an agent that reads the lane of "(explorer)" sees it ended with the summary "(found 3 callers)"$/, async (w: WorkflowsWorld, _name: unknown, latest: unknown) => {
    const r = w.resume!
    const lane = w.store!.subagentLanes().filter((l) => l.agent_id === r.agent)
    expect(lane, 'one lane').toHaveLength(1)
    expect(lane[0]!.outcome).toBe(OUTCOME_WITH_SUMMARY)
    const trail = await trailOf(w, r.agent)
    const summaries = trail.filter((t) => t.kind === 'subagent-summary')
    expect(summaries.at(-1)!.content).toContain(String(latest))
  })

  reg.define(/^the agent that reads the lane of "(explorer)" sees "(found 2 callers)" still in the lane as history, before the marked point where it was resumed$/, async (w: WorkflowsWorld, _name: unknown, earlier: unknown) => {
    const trail = await trailOf(w, w.resume!.agent)
    const order = trail.map((t) => (t.kind === RESUMED_KIND ? 'resumed' : t.kind === 'subagent-summary' ? t.content : t.kind))
    const first = trail.findIndex((t) => t.kind === 'subagent-summary' && t.content.includes(String(earlier)))
    const mark = trail.findIndex((t) => t.kind === RESUMED_KIND)
    const last = trail.map((t) => t.kind).lastIndexOf('subagent-summary')
    expect(first, `the earlier summary is in the lane: ${JSON.stringify(order)}`).toBeGreaterThanOrEqual(0)
    expect(mark, `the mark of the resume is in the lane: ${JSON.stringify(order)}`).toBeGreaterThan(first)
    expect(last).toBeGreaterThan(mark)
    expect(trail[mark]!.content).toContain(RESUMED_MARK)
  })

  // D609: agent-tool-resumed-subagent (2.1.327): "explorer" is the
  // recording's turn-limited foreground subagent (type "limited", turn
  // limit 1: its one call, then the Agent tool returned with no stop
  // event), resumed with SendMessage: a second SubagentStart, one more call.
  reg.define(/^a subagent "(explorer)" the Agent tool started, settled after it ended at its turn limit$/, async (w: WorkflowsWorld, _name: unknown) => {
    const events = recordedSession('2.1.327', 'agent-tool-resumed-subagent.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    expect(starts).toHaveLength(2)
    const agent = String(events[starts[0]!]!['agent_id'])
    expect(events[starts[1]!]!['agent_id']).toBe(agent)
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStop'), 'it sent no stop event').toEqual([])
    const before = callsOf(events.slice(0, starts[1]!), agent)
    expect(before, 'its one call before the limit').toHaveLength(1)
    w.resume = { events, agent, session: String(events[0]!['session_id']), secondStart: starts[1]!, secondStop: null, calls: before }
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < starts[1]! })
    await drainStaging(w)
    expect(w.store!.subagentLanes().filter((l) => l.agent_id === agent).map((l) => l.outcome), 'settled').toEqual([OUTCOME_NO_STOP])
  })

  reg.define(/^the client starts "(explorer)" again under the same id and it makes (1) tool call$/, async (w: WorkflowsWorld, _name: unknown, n: unknown) => {
    const r = w.resume!
    const after = callsOf(r.events.slice(r.secondStart), r.agent)
    expect(after).toHaveLength(Number(n))
    const last = r.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === after[0])
    replayRecordedSession(w, r.events, { lines: (l) => l >= r.secondStart && l <= last })
    await drainStaging(w)
    r.calls = [...r.calls, ...after]
  })

  reg.define(/^a reader of the store by plain SQL finds exactly (1) lane for "(explorer)", holding the (1) new tool call after the marked point where it was resumed$/, (w: WorkflowsWorld, one: unknown, _name: unknown, n: unknown) => {
    const r = w.resume!
    expect(sql(w, 'SELECT session_id FROM session_registry WHERE agent_id = ?', r.agent)).toHaveLength(Number(one))
    const lane = rowsWhere(w, "json_extract(metadata_json, '$._writer_agent_id') = ? OR json_extract(metadata_json, '$.resumed_agent_id') = ?", r.agent, r.agent)
    const mark = lane.findIndex((x) => x.kind === RESUMED_KIND)
    expect(mark, `the mark of the resume is in the lane: ${JSON.stringify(lane.map((x) => x.use ?? x.kind))}`).toBeGreaterThan(0)
    expect(lane.slice(0, mark).map((x) => x.use)).toEqual([r.calls[0]])
    const after = lane.slice(mark + 1)
    expect(after.map((x) => x.use)).toEqual(r.calls.slice(1))
    expect(after).toHaveLength(Number(n))
    // Nowhere else: no row of the call under another writer.
    expect(rowOfCall(w, r.calls[1]!).agent).toBe(r.agent)
  })

  reg.define(/^an agent that reads the lane of "(explorer)" when the resumed subagent's first tool call has been captured sees "(explorer)" read as live$/, async (w: WorkflowsWorld, _a: unknown, _b: unknown) => {
    const client = w.client ?? await mcpOver(w)
    const list = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { outcome: OUTCOME_LIVE } } }))
    const lanes = ((list['list_lanes_with_no_summary'] as Record<string, unknown> | undefined)?.['lanes'] ?? []) as Array<{ agent_id: string; outcome: string }>
    expect(lanes.find((l) => l.agent_id === w.resume!.agent)?.outcome, JSON.stringify(list).slice(0, 400)).toBe(OUTCOME_LIVE)
  })

  // ── D485: a workflow subagent with no brief is neither asked for a summary nor sent back ──

  // COMPOSED, said as such: no one recording holds a default workflow
  // subagent and a subagent of a named type together. The default one is
  // the first subagent of workflow-3-subagents-2-calls (2.1.328, final
  // message "done1"), the named one the first reviewer of
  // workflow-named-agent-type (2.1.328, final message "r1"). Each session is
  // replayed as recorded, in a store of its own session id; what the start
  // and stop hooks print for a subagent reads that subagent's own payload
  // and the store's briefs (none is written here), nothing of the other
  // session.
  reg.define(/^a workflow subagent of agent type "(workflow-subagent)" with no brief$/, async (w: WorkflowsWorld, type: unknown) => {
    const defaultWf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', '2.1.328')
    const first = defaultWf.events.find((e) => e['hook_event_name'] === 'SubagentStart')!
    expect(first['agent_type']).toBe(String(type))
    w.nobrief = { defaultId: String(first['agent_id']), reviewerId: '', defaultWf, reviewerWf: defaultWf }
    await openCaptureWorld(w)
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")).toEqual([])
  })

  reg.define(/^a workflow subagent of the named agent type "(reviewer)" with no brief, that ends with the final message "(r1)"$/, (w: WorkflowsWorld, type: unknown, final: unknown) => {
    const reviewerWf = recordedWorkflow('workflow-named-agent-type.ndjson', '2.1.328')
    const stop = reviewerWf.events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['last_assistant_message'] === String(final))!
    expect(stop['agent_type']).toBe(String(type))
    w.nobrief!.reviewerId = String(stop['agent_id'])
    w.nobrief!.reviewerWf = reviewerWf
  })

  reg.define(/^both start and stop without having written a summary of their own$/, (w: WorkflowsWorld) => {
    const n = w.nobrief!
    // Neither wrote a thing to the journal: its calls are Bash commands.
    for (const [wf, id] of [[n.defaultWf, n.defaultId], [n.reviewerWf, n.reviewerId]] as const) {
      const tools = wf.events.filter((e) => e['agent_id'] === id && e['hook_event_name'] === 'PreToolUse').map((e) => e['tool_name'])
      expect(tools.length).toBeGreaterThan(0)
      expect(new Set(tools)).toEqual(new Set(['Bash']))
    }
    w.fired = [
      ...replayRecordedSession(w, n.defaultWf.events),
      ...replayRecordedSession(w, n.reviewerWf.events),
    ]
  })

  const firedFor = (w: WorkflowsWorld, event: string, agent: string): ReplayedEvent => {
    const f = w.fired!.filter((x) => x.event === event && x.payload['agent_id'] === agent)
    expect(f, `one ${event} of ${agent}`).toHaveLength(1)
    return f[0]!
  }
  /** What the subagent-start hook emitted for a subagent: one line that says it need not orient and asks for no summary. */
  const holdsNoAsk = (w: WorkflowsWorld, agent: string): void => {
    const f = firedFor(w, 'SubagentStart', agent)
    expect(f.hooks).toContain('subagent-start')
    const context = startContext(f.stdout.join(''))
    expect(context, 'the hook told the subagent something').not.toBeNull()
    // The whole of what it is told: the one line saying it need not orient
    // and to begin from its prompt, ending there (no line, and no clause
    // after it, asks for a summary).
    expect(context).toMatch(/^treecontext: [^\n]*need not run the Session Start routine[^\n]*begin from your prompt\.$/)
  }
  const stopDoesNotBlock = (w: WorkflowsWorld, agent: string): void => {
    const f = firedFor(w, 'SubagentStop', agent)
    expect(f.hooks).toContain('subagent-stop')
    for (const out of f.stdout) expect(blocks(out), `the stop was blocked: ${out}`).toBe(false)
  }

  reg.define(/^the context the subagent-start hook emits for the "(workflow-subagent)" subagent holds no line asking it for a summary$/, (w: WorkflowsWorld, _type: unknown) => { holdsNoAsk(w, w.nobrief!.defaultId) })
  reg.define(/^the context the subagent-start hook emits for "(reviewer)" holds no line asking it for a summary$/, (w: WorkflowsWorld, _type: unknown) => { holdsNoAsk(w, w.nobrief!.reviewerId) })
  reg.define(/^the subagent-stop hook's output does not block the stop of the "(workflow-subagent)" subagent$/, (w: WorkflowsWorld, _type: unknown) => { stopDoesNotBlock(w, w.nobrief!.defaultId) })
  reg.define(/^the subagent-stop hook's output does not block the stop of "(reviewer)"$/, (w: WorkflowsWorld, _type: unknown) => { stopDoesNotBlock(w, w.nobrief!.reviewerId) })

  reg.define(/^a reader of the store by plain SQL finds the summary row of "(reviewer)" holding "(r1)"$/, async (w: WorkflowsWorld, _type: unknown, final: unknown) => {
    await drainStaging(w)
    const rows = laneOf(w, w.nobrief!.reviewerId).filter((r) => r.kind === 'subagent-summary')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text).toContain(String(final))
    expect(rows[0]!.writer).toBe(`reviewer@${w.nobrief!.reviewerId}`)
  })

  // ── D593: a subagent that works under a brief starts with its brief and the checkpoint in effect ──

  // workflow-named-agent-type (2.1.328): two subagents of the type
  // "reviewer" start; the run, its key's checkpoints and the brief are the
  // harness's, written through the library (the production writers), as
  // journal-workflow-briefs's Givens do.
  reg.define(/^a run "(r1)" whose key "(login-form)" holds checkpoint number (3), and a brief row for the reviewer role naming the run "r1" and the key "login-form"$/, async (w: WorkflowsWorld, run: unknown, key: unknown, n: unknown) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: String(run), by: 'harness', at: Date.now() / 1000 - 7200 })
    await seedCheckpoints(w, String(run), String(key), Number(n), 'reviewer')
    await briefFor(w, 'reviewer', String(run), String(key))
    w.facts = { run: String(run), key: String(key), n: Number(n) }
  })

  reg.define(/^a workflow subagent of the reviewer role starts$/, (w: WorkflowsWorld) => {
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    expect(starts.map((i) => events[i]!['agent_type'])).toEqual(['reviewer', 'reviewer'])
    w.fired = replayRecordedSession(w, events, { lines: (l) => l <= starts.at(-1)! })
  })

  reg.define(/^the context the subagent-start hook emits for the reviewer carries the brief and checkpoint number (3)'s text$/, (w: WorkflowsWorld, n: unknown) => {
    const { run, key } = w.facts as { run: string; key: string }
    const [brief] = sql<{ content: string }>(w, "SELECT CAST(content AS TEXT) AS content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")
    const [cp] = sql<{ content: string }>(w, 'SELECT CAST(content AS TEXT) AS content FROM nodes WHERE node_id = ?', w.cps![cpLabel(run, key, Number(n))]!)
    expect(brief!.content.length).toBeGreaterThan(20)
    expect(cp!.content.length).toBeGreaterThan(20)
    const starts = w.fired!.filter((f) => f.event === 'SubagentStart')
    expect(starts).toHaveLength(2)
    for (const f of starts) {
      expect(f.hooks).toContain('subagent-start')
      const context = startContext(f.stdout.join(''))
      expect(context, 'the reviewer was handed a context').not.toBeNull()
      expect(context).toContain(brief!.content)
      expect(context).toContain(cp!.content)
      expect(context).toContain(`Checkpoint number ${String(n)} is in effect under "${key}"`)
    }
  })

  // ── D560 (row 3|4|2): every agent's history rebuilds from the store alone ──

  // workflow-main-agent-works-alongside (2.1.328): 3 default subagents,
  // 2 calls each, while the main agent makes 3 calls of its own. Every
  // event is fired through the commands install wires with the hook's clock
  // set at its receipt (D653's way): a second after the event before it,
  // except lines 22 to 29, where the three subagents' first calls and "a1"'s
  // second arrive in one instant (the instant is the moment the hook
  // receives an event, D653). The whole session waits in staging, the
  // journal behind, until a drain an hour later. Row 1|2|1 has no
  // recording (one subagent beside a main agent at work), so its Given
  // matches no definition.
  reg.define(/^a main agent that launches a workflow of (1|3) subagents? and makes (3) tool calls of its own while (?:they run|it runs)$/, async (w: WorkflowsWorld, n: unknown, calls: unknown) => {
    // Row 1|2|1 (fx9): r14-one-subagent-beside-main (2.1.332), one subagent and
    // the main agent's three Bash calls between its start and its stop.
    w.wf = Number(n) === 1 ? turnWindow('r14-one-subagent-beside-main.ndjson', 0) : recordedWorkflow(ALONGSIDE_FILE, '2.1.328')
    w.alongsideVersion = Number(n) === 1 ? '2.1.332' : '2.1.328'
    expect(startedAgents(w.wf)).toHaveLength(Number(n))
    expect(callsOf(w.wf.events, null)).toHaveLength(Number(calls))
    await openCaptureWorld(w)
  })

  // Row 1|2|1 (fx13, a scenario of its own, 2d): the one subagent makes its call and
  // there is no "in the same instant" to keep: it holds no order check.
  reg.define(/^the subagent "(a1)" makes (1) tool call and ends with a final message$/, (w: WorkflowsWorld, a1: unknown, calls: unknown) => {
    a1GivenOf(w, a1, 2, calls)
  })
  reg.define(/^every subagent but "(a1)" makes (2) tool calls and ends with a final message, and "a1" makes (2) tool calls in the same instant and ends with a final message$/, (w: WorkflowsWorld, a1: unknown, others: unknown, calls: unknown) => {
    a1GivenOf(w, a1, others, calls)
  })
  const a1GivenOf = (w: WorkflowsWorld, a1: unknown, others: unknown, calls: unknown): void => {
    const wf = w.wf!
    const one = w.alongsideVersion === '2.1.332'
    w.named = namedByLabel(w.alongsideVersion!, wf, one ? ['a1'] : ['a1', 'a2', 'a3'])
    for (const [name, id] of Object.entries(w.named)) {
      expect(ownCallsOf(wf.events, id), name).toHaveLength(name === String(a1) ? Number(calls) : Number(others))
      expect(wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id), name).toHaveLength(1)
      expect(finalMessageOf(wf, id), name).not.toBeNull()
    }
    if (!one) {
      // a1's two calls are received in one instant (below), the other
      // subagents' first calls in it too.
      const a1Calls = callsOf(wf.events, w.named[String(a1)]!).map((use) => wf.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === use))
      expect(a1Calls).toEqual([22, 29])
    }
  }

  reg.define(/^(?:all (4)|both) agents write at once, and some of the journal's writing falls behind$/, async (w: WorkflowsWorld, n0: unknown) => {
    const wf = w.wf!
    const n = n0 === undefined ? 2 : n0
    expect(Object.keys(w.named!).length + 1).toBe(Number(n))
    const base = yesterdayAt('09:14:00')
    // The moment each line's hook receives its event: one second apart,
    // lines 22 to 29 (the subagents' calls) all in the same one.
    w.clock = wf.events.map((_, i) => base + (w.alongsideVersion !== '2.1.332' && i >= 22 && i <= 29 ? 22 : i))
    for (let i = 1; i < w.clock.length; i++) expect(w.clock[i]!).toBeGreaterThanOrEqual(w.clock[i - 1]!)
    for (let i = 0; i < wf.events.length; i++) {
      replayRecordedSession(w, wf.events, { lines: (l) => l === i, env: { ...hookClockAt(w.clock[i]!), TC_HOOK_CLOCK_FROZEN: '1' } })
    }
    // Behind: the subagents' and the main agent's calls are all in staging, none in the journal.
    for (const use of [...callsOf(wf.events, null), ...Object.values(w.named!).flatMap((id) => callsOf(wf.events, id))]) {
      expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", use), use).toEqual([])
      expect(sql(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', use), use).toHaveLength(1)
    }
  })

  reg.define(/^the workflow's result has arrived and a reader of the store chooses each agent's rows by plain SQL and orders them by their times$/, async (w: WorkflowsWorld) => {
    // The journal catches up an hour after the last event (only Date faked, so I/O runs as ever).
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date((w.clock!.at(-1)! + 3600) * 1000))
      await drainStaging(w)
    } finally { vi.useRealTimers() }
    w.hist = { main: rowsWhere(w, "json_extract(metadata_json, '$._writer_agent_id') IS NULL AND (json_extract(metadata_json, '$._writer') IS NULL OR json_extract(metadata_json, '$._writer') = ?)", MAIN_WRITER) }
    for (const [name, id] of Object.entries(w.named!)) w.hist[name] = laneOf(w, id)
  })

  reg.define(/^the reader gets (2|4) histories, each from that agent's start to its end, the main agent's included$/, (w: WorkflowsWorld, n: unknown) => {
    expect(Object.keys(w.hist!)).toHaveLength(Number(n))
    const wf = w.wf!
    for (const [name, rows] of Object.entries(w.hist!)) {
      expect(rows.length, name).toBeGreaterThan(0)
      // In the order of their times, each is the agent's own work in the order it was done.
      const order = rows.filter((r) => r.tool !== null && r.tool !== 'Workflow').map((r) => String(r.use))
      expect(order, name).toEqual(callsOf(wf.events, name === 'main' ? null : w.named![name]!))
    }
    for (const name of Object.keys(w.named!)) {
      const rows = w.hist![name]!
      // From its first call to its summary, the summary its end.
      expect(rows[0]!.tool, name).not.toBeNull()
      expect(rows.at(-1)!.kind, name).toBe('subagent-summary')
    }
    // The main agent's, from the launch it began its work with to its last call.
    const main = w.hist!['main']!.filter((r) => r.tool !== null)
    expect(main[0]!.tool).toBe('Workflow')
    expect(main.at(-1)!.use).toBe(callsOf(wf.events, null).at(-1))
  })

  // Row 1|2|1 (fx13, 3.10): the lane of a 2.1.332 subagent holds the row of its
  // hand-back call between its calls and its summary; the count below is of
  // every row of the lane, so a row of anything else would fail it.
  reg.define(/^the reader finds the main agent's history holding its (3) tool call rows, and the history of "(a1)" holding (1) tool call row, the row of its hand-back call where the client hands its report back by one, and its summary row$/, (w: WorkflowsWorld, mainCalls: unknown, a1: unknown, a1Calls: unknown) => {
    expect(handbacksOf(w.wf!.events, w.named![String(a1)]!), 'the recording holds the hand-back call').toBe(1)
    expect(w.hist![String(a1)]!.filter((r) => r.tool === 'SubagentHandback'), 'its row is in the lane').toHaveLength(1)
    historiesHold(w, mainCalls, a1, a1Calls, 0)
  })
  reg.define(/^the reader finds the main agent's history holding its (3) tool call rows, the history of "(a1)" holding (2) tool call rows and its summary row, and every other subagent's history holding (2) tool call rows and its summary row$/, (w: WorkflowsWorld, mainCalls: unknown, a1: unknown, a1Calls: unknown, others: unknown) => {
    historiesHold(w, mainCalls, a1, a1Calls, others)
  })
  const historiesHold = (w: WorkflowsWorld, mainCalls: unknown, a1: unknown, a1Calls: unknown, others: unknown): void => {
    const tools = (name: string): HistRow[] => w.hist![name]!.filter((r) => r.tool !== null && r.tool !== 'Workflow' && r.tool !== 'SubagentHandback')
    expect(tools('main')).toHaveLength(Number(mainCalls))
    for (const name of Object.keys(w.named!)) {
      expect(tools(name), name).toHaveLength(name === String(a1) ? Number(a1Calls) : Number(others))
      expect(w.hist![name]!.filter((r) => r.kind === 'subagent-summary'), name).toHaveLength(1)
      // Its calls, the hand-back of its report where the client delivers it so (one more tool row), and its summary: nothing else.
      expect(w.hist![name]!, name).toHaveLength(tools(name).length + handbacksOf(w.wf!.events, w.named![name]!) + 1)
    }
    // No row of the main agent stamped as a subagent's, none folded into another's.
    for (const r of w.hist!['main']!) expect([r.agent, r.run, r.writer === null || r.writer === MAIN_WRITER]).toEqual([null, null, true])
    const seen = new Set<string>()
    for (const [name, rows] of Object.entries(w.hist!)) for (const r of rows) {
      if (r.use === null) continue
      expect(seen.has(r.use), `${name}: the call ${r.use} is in one history only`).toBe(false)
      seen.add(r.use)
    }
  }

  reg.define(/^the reader finds every row carrying the time its event happened, its writer, its lane, its run and its content(?:, the main agent's rows naming no subagent as their writer)?$/, (w: WorkflowsWorld) => {
    const wf = w.wf!
    const at = (use: string): number => w.clock![wf.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === use)]!
    for (const [name, rows] of Object.entries(w.hist!)) for (const r of rows) {
      // A subagent's row names its writer; the main agent's names none (D190:
      // a row naming no subagent is the main agent's, in the session's own lane).
      if (name === 'main') expect([r.writer === null || r.writer === MAIN_WRITER, r.agent], 'main: its writer').toEqual([true, null])
      else expect(r.writer, `${name}: its writer`).toEqual(expect.any(String))
      expect(r.text.length, `${name}: its content`).toBeGreaterThan(0)
      expect(r.session, `${name}: its lane's session`).toBe(String(wf.events[0]!['session_id']))
      if (name !== 'main') {
        const id = w.named![name]!
        expect([r.agent, r.writer, r.run], `${name}: writer and run`).toEqual([id, `${WORKFLOW_SUBAGENT_TYPE}@${id}`, wf.run])
      }
      if (r.use !== null && r.tool !== 'Workflow') {
        // The time its event happened (to the second the hook received it), never the moment it was stored.
        expect(Math.floor(r.at), `${name}: ${r.use}`).toBe(at(r.use))
        expect(r.stored, `${name}: stored`).not.toBeNull()
        expect(r.stored!, `${name}: stored late`).toBeGreaterThan(r.at + 3000)
      }
    }
    // A summary row carries the moment of its subagent's stop.
    for (const name of Object.keys(w.named!)) {
      const stop = wf.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === w.named![name])
      expect(Math.floor(w.hist![name]!.at(-1)!.at), name).toBe(w.clock![stop])
    }
  })

  reg.define(/^the reader finds the (1|2) rows of "(a1)" in that instant read back in the same order on every read$/, (w: WorkflowsWorld, n: unknown, a1: unknown) => {
    const id = w.named![String(a1)]!
    const recorded = callsOf(w.wf!.events, id)
    const reads = [0, 1].map(() => laneOf(w, id).filter((r) => r.tool !== null && r.tool !== 'SubagentHandback'))
    for (const rows of reads) {
      expect(rows).toHaveLength(Number(n))
      expect(rows.map((r) => r.use)).toEqual(recorded.filter((u) => ownCallsOf(w.wf!.events, id).includes(u)))
      expect(rows[0]!.seq).not.toBeNull()
      if (Number(n) > 1) {
        // One instant, two rows: the time alone cannot order them.
        expect(rows[0]!.at).toBe(rows[1]!.at)
        // Each carries the sequence number it was given at capture, in the order of capture.
        expect(rows[1]!.seq!).toBeGreaterThan(rows[0]!.seq!)
      }
    }
    expect(reads[1]!.map((r) => r.use)).toEqual(reads[0]!.map((r) => r.use))
  })
}
