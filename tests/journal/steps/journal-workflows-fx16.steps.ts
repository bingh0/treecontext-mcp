/**
 * journal-workflows, unit fx16-bind (debt round 7): the scenarios the owner's
 * decisions reworded (report5-text-workflows.md), bound from the recordings
 * that hold them.
 *
 * - D494's outline (D1281): `r10-unstopped-plus-turn-limited` (2.1.332,
 *   script `drive/scenarios/r10-unstopped-plus-turn-limited.py`): two
 *   workflows of 3, in two turns of one session. In each, "a1" ends with a
 *   final message; "a2" (type limited1) is told to run a bare `sleep 30`,
 *   which the client refuses (no hook event for the call, no stop, no
 *   failure); "a3" is turn-limited: 1 Bash call in the first launch, 4 in the
 *   second (each needing the last one's output), no stop, no failure. The
 *   labels are the script's, from the client's run file. How each subagent's
 *   own transcript ended is read from the derived transcripts the README names
 *   (derive-transcript-ends.mjs).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { clientRunFilesBeside, RECORDED_HOOK_EVENTS, recordedSession, replayRecordedSession } from '../standins.js'
import { OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY, OUTCOME_LIVE, NOTICED_BY_WORKFLOW_RESULT } from '../../../src/subagent-endings.js'
import {
  type WorkflowsWorld, type RecordedWorkflow, type LaneOfRead, startedAgents, sql, namedByLabel, agentReadsRunWhole, laneOfRead,
} from './journal-workflows.steps.js'
import { turnWindow, replayClocked, clockOf, finalMessageOf } from './journal-workflows-fx9.steps.js'
import { RESUMED_KIND } from '../../../src/subagent-endings.js'

const VERSION = '2.1.332'
const R10 = 'r10-unstopped-plus-turn-limited.ndjson'

const eventsOf = (wf: RecordedWorkflow, name: string, agent: string): Array<Record<string, unknown>> => wf.events.filter((e) => e['hook_event_name'] === name && e['agent_id'] === agent)
const callsBy = (wf: RecordedWorkflow, agent: string): Array<Record<string, unknown>> => wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent)

/** A subagent's transcript as the README's derived files hold it: the rows of
 *  its calls and what answered them, as [role, kind] pairs, oldest first. */
const transcriptShape = (wf: RecordedWorkflow, agent: string): Array<{ role: string; kind: string; text: string }> => {
  const session = String(wf.events[0]!['session_id'])
  const file = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', R10.replace(/\.ndjson$/, ''), session, 'subagents', 'workflows', wf.run, `agent-${agent}.jsonl`)
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
    const row = JSON.parse(l) as { type: string; message: { content: Array<{ type: string; text?: string; content?: string; name?: string }> } }
    const b = row.message.content[0]!
    return { role: row.type, kind: b.type, text: b.type === 'tool_result' ? String(b.content) : String(b.text ?? b.name ?? '') }
  })
}

/** The result the client's own run file holds for a subagent (empty where it left no final message). */
const runFileResult = (wf: RecordedWorkflow, agent: string): string => {
  const session = String(wf.events[0]!['session_id'])
  const file = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', R10.replace(/\.ndjson$/, ''), session, 'subagents', 'workflows', wf.run, 'journal.jsonl')
  const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { type: string; agentId?: string; result?: string })
  const mine = rows.filter((r) => r.type === 'result' && r.agentId === agent)
  expect(mine, `the client's run file holds one result row for ${agent}`).toHaveLength(1)
  return String(mine[0]!.result)
}

interface RunReadHead { facts: { state: string }; counts: Record<string, number>; named: Array<Record<string, unknown> & { agent_id: string; outcome: string }> }

/**
 * HELD, not registered in the shard (the D494 outline stays on the debt
 * register): every step of the outline written as the scenario says it, and
 * every one runs and passes against r10 but "an agent that reads the lane of
 * "a2" sees it hold no row and say it is empty". The recording shows the
 * journal DOES hold a row for the command the client refused: the client's
 * PostToolBatch of "a2" (line 14 of the first launch) carries the call and
 * its "Blocked: standalone sleep 30" error, and the build stores it as a
 * tool call row (captured_from "batch"); the run read says "its lane holds 1
 * tool call" and the line beside the result says "1 tool call in its lane".
 * The scenario (D1281) says the refused command is no tool call and the lane
 * empty. For the owner: either the build leaves a refused call out of the
 * lane, or the scenario says the lane holds the one refused call.
 */
export const workflowsFx16HeldDefiner = (reg: Registry<WorkflowsWorld>): void => {
  // ── D494 outline: a turn-limited subagent and one that ended before any call ──
  reg.define(/^a workflow of (3) subagents: "(a1)" ends with a final message; "(a2)" is refused the command it was told to run, so makes no tool call, with no stop event and no failure event sent, for a cause the client does not state; "(a3)" makes (\d+) tool calls?, hits its turn limit, and no stop event is sent, its transcript ending with the result of its last tool call$/, async (w: WorkflowsWorld, n: unknown, a1: unknown, a2: unknown, a3: unknown, calls: unknown) => {
    // The launch of the recording whose turn-limited subagent made that many calls.
    const k = [0, 1].find((i) => {
      const wf = turnWindow(R10, i)
      const labelled = namedByLabel(VERSION, wf, ['a1', 'a2', 'a3'])
      return callsBy(wf, labelled['a3']!).filter((e) => e['tool_name'] === 'Bash').length === Number(calls)
    })
    expect(k, `a launch of ${String(calls)} calls in ${R10}`).toBeDefined()
    // The session as far as the result: the events after it are not this scenario's.
    const whole = turnWindow(R10, k!)
    const wf: RecordedWorkflow = { ...whole, events: whole.events.slice(0, whole.resultLine + 1) }
    w.wf = wf
    w.resultClock = clockOf(wf.resultLine)
    w.named = namedByLabel(VERSION, wf, [String(a1), String(a2), String(a3)])
    expect(startedAgents(wf)).toHaveLength(Number(n))
    const [id1, id2, id3] = [w.named[String(a1)]!, w.named[String(a2)]!, w.named[String(a3)]!]
    // a1: a final message and its stop.
    expect(eventsOf(wf, 'SubagentStop', id1)).toHaveLength(1)
    expect(finalMessageOf(wf, id1), 'a1 ended with a final message').not.toBeNull()
    // a2: no call event, no stop, no failure; its own transcript shows the one command the client refused.
    for (const name of ['PreToolUse', 'PostToolUse', 'SubagentStop', 'StopFailure', 'PostToolUseFailure']) expect(eventsOf(wf, name, id2), `a2: no ${name}`).toEqual([])
    const t2 = transcriptShape(wf, id2)
    expect(t2.map((r) => [r.role, r.kind])).toEqual([['assistant', 'tool_use'], ['user', 'tool_result']])
    expect(t2[0]!.text, 'the tool it called').toBe('Bash')
    expect(t2[1]!.text, 'the client refused the command').toMatch(/^<tool_use_error>Blocked: standalone sleep/)
    // a3: its calls, no stop, no failure; its transcript ends with the result of its last call and holds no assistant text.
    for (const name of ['SubagentStop', 'StopFailure', 'PostToolUseFailure']) expect(eventsOf(wf, name, id3), `a3: no ${name}`).toEqual([])
    expect(callsBy(wf, id3).map((e) => e['tool_name'])).toEqual(Array.from({ length: Number(calls) }, () => 'Bash'))
    const t3 = transcriptShape(wf, id3)
    expect(t3.at(-1)).toMatchObject({ role: 'user', kind: 'tool_result' })
    expect(t3.filter((r) => r.kind === 'text'), 'no final message in the transcript').toEqual([])
    expect(t3.filter((r) => r.kind === 'tool_use')).toHaveLength(Number(calls))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, wf.file)
    w.fired = []
    replayClocked(w, 0, wf.resultLine)
  })

  reg.define(/^the client states no reason for "(a2)" or "(a3)"$/, (w: WorkflowsWorld, a2: unknown, a3: unknown) => {
    const wf = w.wf!
    expect(wf.events.filter((e) => e['hook_event_name'] === 'StopFailure'), 'no failure event of the client in the whole launch').toEqual([])
    // The client's own run file holds no result for either: it states no reason and no message.
    for (const name of [a2, a3]) expect(runFileResult(wf, w.named![String(name)]!), String(name)).toBe('')
    expect(runFileResult(wf, w.named!['a1']!)).not.toBe('')
  })

  /** What the agent reads of the run, once the result has arrived. */
  const readRun = async (w: WorkflowsWorld): Promise<void> => { w.runRead ??= await agentReadsRunWhole(w, w.wf!.run) }

  const head = (w: WorkflowsWorld): RunReadHead => w.runRead!['run_read'] as RunReadHead

  reg.define(/^an agent that reads the run sees "(a1)" ended with a summary, and "(a2)" and "(a3)" each "ended without a stop event", settled at the moment the workflow finished$/, async (w: WorkflowsWorld, a1: unknown, a2: unknown, a3: unknown) => {
    await readRun(w)
    expect(laneOfRead(w, String(a1)).outcome).toBe(OUTCOME_WITH_SUMMARY)
    for (const name of [a2, a3]) {
      const lane = laneOfRead(w, String(name)) as LaneOfRead & { settledAt?: number; settledBy?: string }
      expect(lane.outcome, String(name)).toBe(OUTCOME_NO_STOP)
      expect(lane.settledAt, `${String(name)} settled at the moment of the result`).toBe(clockOf(w.wf!.resultLine))
      expect(lane.settledBy, `${String(name)} settled by the workflow finishing`).toBe(NOTICED_BY_WORKFLOW_RESULT)
    }
  })

  reg.define(/^the agent sees none of the (3) reading as running$/, async (w: WorkflowsWorld, n: unknown) => {
    await readRun(w)
    const lanes = (w.runRead!['lanes'] ?? []) as LaneOfRead[]
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect(l.outcome, l.agent_id).not.toBe(OUTCOME_LIVE)
    expect(head(w).counts['not yet ended']).toBe(0)
    expect(head(w).named.map((x) => x.outcome)).not.toContain(OUTCOME_LIVE)
  })

  /** The rows a writer holds, by plain SQL: its tool call rows. */
  const callRows = (w: WorkflowsWorld, id: string): Array<{ tool: string | null; use: string | null; text: string }> => sql(w,
    "SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.tool_use_id') AS use, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL ORDER BY created_at, rowid", id)

  reg.define(/^a reader of the store by plain SQL finds the lane of "(a3)" still holding its (\d+) tool call rows$/, (w: WorkflowsWorld, a3: unknown, calls: unknown) => {
    const rows = callRows(w, w.named![String(a3)]!)
    expect(rows.map((r) => r.use), 'the recorded calls, each its own row, in order').toEqual(callsBy(w.wf!, w.named![String(a3)]!).map((e) => e['tool_use_id']))
    expect(rows).toHaveLength(Number(calls))
    // They are the commands the client recorded, in order.
    expect(rows.map((r) => /echo (\d)/.exec(r.text)?.[1])).toEqual(callsBy(w.wf!, w.named![String(a3)]!).map((e) => /echo (\d)/.exec(String((e['tool_input'] as Record<string, unknown>)['command']))![1]))
  })

  reg.define(/^an agent that reads the lane of "(a2)" sees it hold no row and say it is empty$/, async (w: WorkflowsWorld, a2: unknown) => {
    await readRun(w)
    const id = w.named![String(a2)]!
    // The lane exists (the subagent started) and holds nothing; the same query finds a3's rows.
    expect(sql(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', id), 'the lane of a2 is registered').toHaveLength(1)
    const client = w.client ?? await mcpOver(w)
    const ask = async (agent: string): Promise<unknown[]> => ((parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'Bash echo sleep', top_k: 20, scope: 'all', sort_by: 'chronological', metadata_filter: { _writer_agent_id: agent } } }))['results'] ?? []) as unknown[])
    expect((await ask(w.named!['a3']!)).length, 'the same query finds the rows of a3').toBeGreaterThan(0)
    expect(await ask(id)).toEqual([])
    const entry = head(w).named.find((x) => x.agent_id === id)!
    expect(entry['lane_holds']).toBe('its lane is empty')
  })

  const summaryRows = (w: WorkflowsWorld, id: string): unknown[] => sql(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", id)

  reg.define(/^a reader of the store by plain SQL finds no summary row for "(a2)"$/, (w: WorkflowsWorld, a2: unknown) => {
    expect(summaryRows(w, w.named!['a1']!), 'the reader finds the summary row a1 left').toHaveLength(1)
    expect(summaryRows(w, w.named![String(a2)]!)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds no summary row for "(a3)", its transcript ending with the result of its last tool call and holding no final message$/, (w: WorkflowsWorld, a3: unknown) => {
    expect(summaryRows(w, w.named!['a1']!), 'the reader finds the summary row a1 left').toHaveLength(1)
    const id = w.named![String(a3)]!
    expect(summaryRows(w, id)).toEqual([])
    // Its transcript (the derived file) ends with a tool result and holds no text of the assistant's.
    const t = transcriptShape(w.wf!, id)
    expect(t.at(-1)).toMatchObject({ role: 'user', kind: 'tool_result' })
    expect(t.some((r) => r.role === 'assistant' && r.kind === 'text')).toBe(false)
    expect(runFileResult(w.wf!, id), 'and the client\'s run record holds no result of it').toBe('')
  })

  reg.define(/^an agent that reads the run sees "(a2)" and "(a3)" each as having no summary because it ended without a stop event$/, async (w: WorkflowsWorld, a2: unknown, a3: unknown) => {
    await readRun(w)
    for (const name of [a2, a3]) {
      const id = w.named![String(name)]!
      const lane = laneOfRead(w, String(name))
      expect([lane.outcome, lane.summary], String(name)).toEqual([OUTCOME_NO_STOP, null])
      const entry = head(w).named.find((x) => x.agent_id === id)!
      expect(entry['saw'], String(name)).toMatchObject({ stop: 'did not arrive', summary: 'none' })
    }
    // a1, which stopped, shows the other side of both.
    const l1 = laneOfRead(w, 'a1')
    expect([l1.outcome, typeof l1.summary]).toEqual([OUTCOME_WITH_SUMMARY, 'string'])
  })

  reg.define(/^an agent that reads the run sees the run closed, counting (1) ended with a summary and (2) ended without a stop event$/, async (w: WorkflowsWorld, sum: unknown, nostop: unknown) => {
    await readRun(w)
    expect(head(w).facts.state).toBe('closed')
    expect(head(w).counts).toMatchObject({ subagents: 3, ended_with_a_summary: Number(sum), stopped_leaving_no_summary: 0, ended_without_a_stop_event: Number(nostop), 'not yet ended': 0 })
    expect(w.runRead!['outcomes']).toMatchObject({ [OUTCOME_WITH_SUMMARY]: Number(sum), [OUTCOME_NO_STOP]: Number(nostop), 'not yet ended': 0 })
  })

  reg.define(/^an agent that reads the run sees "(a2)" and "(a3)" each read as "ended without a stop event" with no reason beside either$/, async (w: WorkflowsWorld, a2: unknown, a3: unknown) => {
    await readRun(w)
    for (const name of [a2, a3]) {
      const id = w.named![String(name)]!
      const lane = laneOfRead(w, String(name))
      expect([lane.outcome, lane.clientWords], String(name)).toEqual([OUTCOME_NO_STOP, null])
      const entry = head(w).named.find((x) => x.agent_id === id)!
      expect(Object.keys(entry).sort(), 'what the read says of it, and no client words beside it').toEqual(['agent_id', 'label', 'lane_holds', 'outcome', 'saw'])
      expect(sql(w, 'SELECT client_error FROM session_registry WHERE agent_id = ?', id)).toEqual([{ client_error: null }])
    }
  })
}

/**
 * D608 (a resumed subagent keeps its one lane, the Agent-tool half, D1284):
 * `agent-tool-resumed-after-summary` (2.1.328): "explorer" (general-purpose,
 * the Agent tool's) ends with "found 2 callers" (a SubagentStop carrying it),
 * the main agent calls SendMessage to its id, and the client starts it again
 * under the same id (a second SubagentStart, line 16). Only the resume is
 * this scenario's: the replay stops at the second start.
 */
export const workflowsFx16Definer = (reg: Registry<WorkflowsWorld>): void => {
  const resumeOf = (w: WorkflowsWorld): NonNullable<WorkflowsWorld['resume']> => w.resume!

  reg.define(/^a subagent "(explorer)" the Agent tool started, that ended with the summary "(found 2 callers)" and is settled$/, async (w: WorkflowsWorld, name: unknown, first: unknown) => {
    const events = recordedSession('2.1.328', 'agent-tool-resumed-after-summary.ndjson')
    const launch = events.find((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent')!
    expect((launch['tool_input'] as Record<string, unknown>)['description']).toBe(String(name))
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' ? [i] : []))
    expect([starts.length, stops.length], 'two lives, each with its stop').toEqual([2, 2])
    const agent = String(events[starts[0]!]!['agent_id'])
    expect(events[starts[1]!]!['agent_id'], 'the second start is under the same id').toBe(agent)
    expect(events[stops[0]!]!['last_assistant_message']).toBe(String(first))
    expect(starts[1]!, 'the resume comes after the first stop').toBeGreaterThan(stops[0]!)
    w.resume = { events, agent, session: String(events[0]!['session_id']), secondStart: starts[1]!, secondStop: stops[1]!, calls: [] }
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < starts[1]! - 2 })
    await drainStaging(w)
    const lane = w.store!.subagentLanes().filter((l) => l.agent_id === agent)
    expect(lane.map((l) => l.outcome), 'settled, with its summary').toEqual([OUTCOME_WITH_SUMMARY])
  })

  reg.define(/^the main agent sends "(explorer)" a message and the client starts it again under the same id$/, async (w: WorkflowsWorld, ..._n: unknown[]) => {
    const r = resumeOf(w)
    // The main agent's SendMessage to that id (its call and its answer), then the second start.
    const sent = r.events.findIndex((e, i) => i > r.secondStart - 3 && e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'SendMessage')
    expect(sent).toBe(r.secondStart - 2)
    expect((r.events[sent]!['tool_input'] as Record<string, unknown>)['to']).toBe(r.agent)
    expect(r.events[sent]!['agent_id'], 'the main agent sent it').toBeUndefined()
    replayRecordedSession(w, r.events, { lines: (l) => l >= sent && l <= r.secondStart })
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds one lane for "(explorer)", holding a marked point where it was resumed$/, (w: WorkflowsWorld, ..._n: unknown[]) => {
    const r = resumeOf(w)
    expect(sql(w, 'SELECT session_id FROM session_registry WHERE agent_id = ?', r.agent), 'one registration of the id').toHaveLength(1)
    const lane = sql<{ kind: string | null; writer: string | null; text: string }>(w,
      "SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$._writer_agent_id') AS writer, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? OR json_extract(metadata_json, '$.resumed_agent_id') = ? ORDER BY created_at, rowid", r.agent, r.agent)
    const mark = lane.flatMap((x, i) => (x.kind === RESUMED_KIND ? [i] : []))
    expect(mark, `the one mark of the resume is in the lane: ${JSON.stringify(lane.map((x) => x.kind))}`).toHaveLength(1)
    // The first life's summary is before it, in the same lane.
    expect(lane.slice(0, mark[0]!).some((x) => x.kind === 'subagent-summary' && x.text.includes('found 2 callers'))).toBe(true)
    // No row of the subagent is under another writer's id.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL AND json_extract(metadata_json, '$._writer_agent_id') != ?", r.agent)).toEqual([])
  })

  reg.define(/^an agent that reads the session's subagents sees "(explorer)" counted once, as live$/, async (w: WorkflowsWorld, ..._n: unknown[]) => {
    const r = resumeOf(w)
    const client = w.client ?? await mcpOver(w)
    const list = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: {} } }))['list_lanes_with_no_summary'] as { count: number; of: number; lanes: Array<{ agent_id: string; outcome: string }> }
    expect(list.lanes.filter((l) => l.agent_id === r.agent), JSON.stringify(list).slice(0, 300)).toEqual([expect.objectContaining({ outcome: OUTCOME_LIVE })])
    expect([list.count, list.of], 'one subagent in all').toEqual([1, 1])
    expect(w.store!.subagentLanes().filter((l) => l.agent_id === r.agent)).toHaveLength(1)
  })
}
