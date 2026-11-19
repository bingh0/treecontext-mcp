/**
 * journal-workflows: the scenarios of the beta.5 workflow cut bound so far.
 * The rest of the feature is held open in tests/journal/wip-register.ts,
 * each with why.
 *
 * Bound here (unit 1, the run and its lanes): a workflow's run names the
 * main agent as its opener and no agent as its closer (D517), and a launch
 * whose script runs a saved workflow is one run of every subagent it
 * started, no run opened for the inner one (D527), at the one size a
 * recording holds.
 *
 * Every Given here is what Claude Code did, and every one is a session
 * recorded from Claude Code 2.1.327 (tests/fixtures/claude-code-hooks/2.1.327,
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
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY, EXTRA_DETAIL_MARK, RUN_FILE_SOURCE } from '../../../src/subagent-endings.js'
import { MAIN_WRITER, STORE_WRITER } from '../../../src/persistence/session-registry.js'
import {
  OPENED_VIA_WORKFLOW, CLOSED_VIA_KEY, CLOSED_BY_WORKFLOW_FINISHING, WORKFLOW_LABEL_KEY, WORKFLOW_TASK_KEY,
  WORKFLOW_SUBAGENT_TYPE, workflowLaunchOf, taskNotificationOf,
} from '../../../src/workflow-runs.js'
import { OPENED_BY_KEY, OPENED_VIA_KEY, CLOSED_BY_KEY } from '../../../src/runs.js'

const VERSION = '2.1.327'

/** A recorded workflow session, split where the workflow's result arrives:
 *  every event before it, and the result and what follows. */
interface RecordedWorkflow {
  file: string
  events: Array<Record<string, unknown>>
  /** The line of the launch's PostToolUse, and of the result's prompt. */
  launchLine: number
  resultLine: number
  run: string
  taskId: string
  label: string
}

export interface WorkflowsWorld extends CaptureWorld {
  wf?: RecordedWorkflow
  /** The scenario's names for recorded subagents ("a1"), by agent id. */
  named?: Record<string, string>
  /** What the agent's read of the run returned (the export tool's reply). */
  runRead?: Record<string, unknown>
}

/** The recorded session, its launch and its result, read from the events
 *  themselves; a recording that holds no launch or no result fails here. */
function recordedWorkflow(file: string): RecordedWorkflow {
  const events = recordedSession(VERSION, file)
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
function replayUntilResult(w: WorkflowsWorld): void {
  const wf = w.wf!
  const fired = replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine })
  expect(fired.find((f) => f.line === wf.launchLine)?.hooks, 'the launch reached no hook install wires').toEqual(['post-tool-use'])
}
function replayFromResult(w: WorkflowsWorld): void {
  const wf = w.wf!
  const fired = replayRecordedSession(w, wf.events, { lines: (l) => l >= wf.resultLine })
  expect(fired.find((f) => f.line === wf.resultLine)?.hooks, 'the result reached no hook install wires').toEqual(['user-prompt-submit'])
}

/** The agent ids of the subagents the recording started, in its order. */
const startedAgents = (wf: RecordedWorkflow): string[] =>
  wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))

const sql = <T>(w: WorkflowsWorld, query: string, ...params: Array<string | number>): T[] => {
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
async function agentReadsRunWhole(w: WorkflowsWorld, run: string): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
}

interface LaneOfRead { agent_id: string; writer: string; outcome: string; clientWords: string | null; summary: string | null; extra_detail?: { mark: string; from: string; key: string; label: string | null; one_piece_of_work_with: string[] } }
const laneOfRead = (w: WorkflowsWorld, name: string): LaneOfRead => {
  const id = w.named![name]!
  const lanes = (w.runRead!['lanes'] ?? []) as LaneOfRead[]
  const l = lanes.find((x) => x.agent_id === id)
  expect(l, `the read of the run lists no lane for "${name}" (${id})`).toBeDefined()
  return l!
}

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
    expect(w.runRead!['run_file']).toEqual({ mark: EXTRA_DETAIL_MARK, from: RUN_FILE_SOURCE, found: true })
  })

  reg.define(/^the agent sees "(a1)" still read as "ended without a stop event" and "(a1-retry)" with its own lane$/, (w: WorkflowsWorld, first: unknown, retry: unknown) => {
    const x = laneOfRead(w, String(first))
    expect([x.outcome, x.summary, x.clientWords]).toEqual([OUTCOME_NO_STOP, null, null])
    const y = laneOfRead(w, String(retry))
    expect(y.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${y.agent_id}`)
    expect(y.writer).not.toBe(x.writer)
    expect(y.outcome).toBe(OUTCOME_WITH_SUMMARY)
    // Its own lane: its summary row is in the run's entries, written by it.
    const nodes = ((w.runRead!['nodes'] ?? []) as Array<{ nodeId: string; metadata: Record<string, unknown> }>)
    const summary = nodes.find((n) => n.nodeId === y.summary)
    expect(summary?.metadata['_writer']).toBe(y.writer)
    expect(nodes.filter((n) => n.metadata['_writer'] === x.writer)).toEqual([])
  })
}
