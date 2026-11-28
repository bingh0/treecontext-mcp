/**
 * journal-workflows, unit fx17-workflows (debt round 7).
 *
 * - D494's outline, its lane Then (D1400, D401): `r10-unstopped-plus-turn-limited`
 *   (2.1.332). The subagent "a2" is told to run a bare `sleep 30`; the client
 *   refuses it with no event of the call's own, and the call and its "Blocked"
 *   words reach the journal only through the PostToolBatch of the subagent.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { clientRunFilesBeside, recordedSession, replayRecordedSession } from '../standins.js'
import { OUTCOME_NO_STOP, OUTCOME_LIVE, NOTICED_BY_FAILURE_EVENT, NOTICED_BY_WORKFLOW_RESULT, ENDED_NO_STOP } from '../../../src/subagent-endings.js'
import { WORKFLOW_SUBAGENT_TYPE } from '../../../src/workflow-runs.js'
import { WORKFLOW_SUBAGENT_START_LINE } from '../../../src/hooks/subagent-start.js'
import {
  type WorkflowsWorld, type LaneOfRead, sql, agentReadsRunWhole, laneOfRead, recordedWorkflow, runFileLabels, hookClockAt, yesterdayAt,
} from './journal-workflows.steps.js'
import { startContext } from '../run-world.js'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RECORDED_HOOK_EVENTS } from '../standins.js'
import { OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY } from '../../../src/subagent-endings.js'
import { namedByLabel, replayUntilResult } from './journal-workflows.steps.js'

interface BatchCall { tool_name: string; tool_input: Record<string, unknown>; tool_response: unknown; tool_use_id: string }

export const workflowsFx17Definer = (reg: Registry<WorkflowsWorld>): void => {
  // ── D494's outline: the lane of the subagent refused its command ──
  reg.define(/^an agent that reads the lane of "(a2)" sees it hold one row, the command the client refused, with the client's words as its output, and no other row$/, async (w: WorkflowsWorld, a2: unknown) => {
    w.runRead ??= await agentReadsRunWhole(w, w.wf!.run)
    const id = w.named![String(a2)]!
    // What the client sent of the refused command: only the batch of the subagent carries it, with the client's words.
    const batches = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolBatch' && e['agent_id'] === id)
    expect(batches, 'the subagent sent one batch').toHaveLength(1)
    const calls = batches[0]!['tool_calls'] as BatchCall[]
    expect(calls, 'the batch holds the one refused call').toHaveLength(1)
    const refused = calls[0]!
    const command = String(refused.tool_input['command'])
    expect(command).toBe('sleep 30')
    const clientWords = String(refused.tool_response)
    expect(clientWords).toMatch(/^<tool_use_error>Blocked: standalone sleep 30/)
    // The agent reads the lane through the journal's query, the lane named by its writer.
    const client = w.client ?? await mcpOver(w)
    const read = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'Tool Bash sleep Blocked', top_k: 20, scope: 'all', sort_by: 'chronological', metadata_filter: { _writer_agent_id: id } } }))
    const rows = (read['results'] ?? []) as Array<{ content: string; metadata: Record<string, unknown> }>
    expect(rows, 'the lane reads as one row').toHaveLength(1)
    expect(rows[0]!.metadata['tool_use_id'], 'the row is the refused call, by the client\'s id for it').toBe(refused.tool_use_id)
    expect(rows[0]!.content).toContain(`command:\n${command}\n`)
    expect(rows[0]!.content, 'the client\'s words are the row\'s output').toContain(`Output:\n${clientWords}`)
    // No other row: by plain SQL, every row under the subagent's id is that one.
    const all = sql<{ text: string }>(w, "SELECT CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
    expect(all.map((r) => r.text), 'no other row in the lane').toEqual([rows[0]!.content])
    // And the read of the run says the lane holds that one call.
    const entry = ((w.runRead!['run_read'] as { named: Array<Record<string, unknown>> }).named).find((x) => x['agent_id'] === id)!
    expect(entry['lane_holds']).toBe('its lane holds 1 tool call')
    expect(laneOfRead(w, String(a2)).agent_id).toBe(id)
  })

  // ── D607: the client's failure event settles a subagent at once ──
  // workflow-subagent-endings (2.1.327): a workflow of 8, "a2" being the
  // one refused before its first turn (StopFailure, no stop, no call), and
  // r13-refused-explorer (2.1.332): an Agent-tool subagent of the type
  // flaky, refused the same way. Each is replayed through the real hooks
  // into one store, each event at a moment of yesterday's (the hook's clock
  // frozen at it), up to the line before its failure event; the failure
  // events are the When.
  interface FailureCase { workflowLine: number; workflowAt: number; explorer: string; explorerLine: number; explorerAt: number; explorerEvents: Array<Record<string, unknown>>; sessionStartsAfter: number }
  const cases = new WeakMap<WorkflowsWorld, FailureCase>()
  const caseOf = (w: WorkflowsWorld): FailureCase => cases.get(w)!

  reg.define(/^a workflow of (8) subagents still running, whose subagent "(a2)" is refused by the model before its first turn$/, async (w: WorkflowsWorld, n: unknown, a2: unknown) => {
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
    const base = yesterdayAt('10:15:00')
    await openCaptureWorld(w)
    clientRunFilesBeside(w, version, w.wf.file)
    for (let i = 0; i < line; i++) replayRecordedSession(w, w.wf.events, { lines: (l) => l === i, env: { ...hookClockAt(base + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    const read = await agentReadsRunWhole(w, w.wf.run)
    const lanes = (read['lanes'] ?? []) as LaneOfRead[]
    expect(lanes.length).toBeGreaterThan(1)
    for (const l of lanes) expect(l.outcome, `${l.agent_id} still running`).toBe(OUTCOME_LIVE)
    cases.set(w, { workflowLine: line, workflowAt: base + line, explorer: '', explorerLine: -1, explorerAt: 0, explorerEvents: [], sessionStartsAfter: 0 })
  })

  reg.define(/^a subagent "(explorer)" the main agent started with the Agent tool, which is refused by the model before its first turn$/, async (w: WorkflowsWorld, _name: unknown) => {
    const c = caseOf(w)
    const events = recordedSession('2.1.332', 'r13-refused-explorer.ndjson')
    const launch = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent')
    expect(launch).toBeGreaterThan(-1)
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    expect(failure).toBeGreaterThan(launch)
    const id = String(events[failure]!['agent_id'])
    expect(events[failure]!['error']).toBe('model_not_found')
    expect(events.slice(0, failure).filter((e) => e['agent_id'] === id && ['PreToolUse', 'PostToolUse', 'SubagentStop'].includes(String(e['hook_event_name']))), 'it made no call and sent no stop').toEqual([])
    const base = yesterdayAt('10:30:00')
    for (let i = 0; i < failure; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: { ...hookClockAt(base + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    await drainStaging(w)
    // Started and live; the workflow's subagents are still live beside it.
    expect(w.store!.subagentLanes().filter((l) => l.agent_id === id).map((l) => l.outcome)).toEqual([OUTCOME_LIVE])
    cases.set(w, { ...c, explorer: id, explorerLine: failure, explorerAt: base + failure, explorerEvents: events })
  })

  reg.define(/^the client's failure events arrive, one naming "(a2)" and the error "(model_not_found)", one naming "(explorer)" and the error "(model_not_found)"$/, async (w: WorkflowsWorld, a2: unknown, e1: unknown, _ex: unknown, e2: unknown) => {
    const c = caseOf(w)
    const first = w.wf!.events[c.workflowLine]!
    expect([first['agent_id'], first['error']]).toEqual([w.named![String(a2)], String(e1)])
    const second = c.explorerEvents[c.explorerLine]!
    expect([second['agent_id'], second['error']]).toEqual([c.explorer, String(e2)])
    const one = replayRecordedSession(w, w.wf!.events, { lines: (l) => l === c.workflowLine, env: { ...hookClockAt(c.workflowAt), TC_HOOK_CLOCK_FROZEN: '1' } })
    const two = replayRecordedSession(w, c.explorerEvents, { lines: (l) => l === c.explorerLine, env: { ...hookClockAt(c.explorerAt), TC_HOOK_CLOCK_FROZEN: '1' } })
    expect([...one, ...two].map((f) => f.hooks)).toEqual([['stop-failure'], ['stop-failure']])
    await drainStaging(w)
  })

  type Head = { facts: { state: string }; named: Array<Record<string, unknown> & { agent_id: string }> }
  reg.define(/^an agent that reads the run, before the workflow's result arrives, sees "(a2)" read as "ended without a stop event", with "(model_not_found)" marked as the client's words$/, async (w: WorkflowsWorld, a2: unknown, error: unknown) => {
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'"), 'no result has arrived').toEqual([])
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lane = laneOfRead(w, String(a2))
    expect([lane.outcome, lane.clientWords]).toEqual([OUTCOME_NO_STOP, String(error)])
    const entry = (w.runRead['run_read'] as Head).named.find((x) => x.agent_id === w.named![String(a2)])!
    expect([entry['clientWords'], entry['client_words_mark']]).toEqual([String(error), "the client's words"])
    expect((w.runRead['run_read'] as Head).facts.state, 'the run is still open').toBe('open')
  })

  reg.define(/^the agent sees no reason beside "(a2)" other than the client's$/, (w: WorkflowsWorld, a2: unknown) => {
    const id = w.named![String(a2)]!
    const entry = (w.runRead!['run_read'] as Head).named.find((x) => x.agent_id === id)!
    expect(Object.keys(entry).sort(), 'the client\'s words, marked, and nothing said of why beside them').toEqual(['agent_id', 'clientWords', 'client_words_mark', 'label', 'lane_holds', 'outcome', 'saw'])
    const [row] = sql<{ client_error: string | null; noticed_by: string | null }>(w, 'SELECT client_error, noticed_by FROM session_registry WHERE agent_id = ?', id)
    expect(row).toEqual({ client_error: 'model_not_found', noticed_by: NOTICED_BY_FAILURE_EVENT })
  })

  reg.define(/^a reader of the store by plain SQL, before any session start, finds "(explorer)" settled as "ended without a stop event" with "(model_not_found)" as the client's words$/, (w: WorkflowsWorld, _name: unknown, error: unknown) => {
    const c = caseOf(w)
    // No session has started since the failure events: none was replayed after them.
    const [row] = sql<{ ended: string | null; client_error: string | null; noticed_by: string | null; noticed_at: number | null; stopped_at: number | null }>(w,
      'SELECT ended, client_error, noticed_by, noticed_at, stopped_at FROM session_registry WHERE agent_id = ?', c.explorer)
    expect(row).toEqual({ ended: ENDED_NO_STOP, client_error: String(error), noticed_by: NOTICED_BY_FAILURE_EVENT, noticed_at: c.explorerAt, stopped_at: null })
    expect(w.store!.subagentLanes().filter((l) => l.agent_id === c.explorer).map((l) => l.outcome)).toEqual([OUTCOME_NO_STOP])
  })

  // ── workflows:468 (D594): no workflow subagent told to skip the orientation routine spends its first calls on it ──
  // skip-orientation (2.1.332, script fx16-skip-orientation.py; this build
  // installed in a scratch home): session 1 inserts two resume pointers then
  // /clear; session 2 runs a workflow of 3 plain tasks. The two inserts go
  // through this build's server at the recorded moment (the recording's
  // server was the probe machine's; its echo carries this build's reply),
  // everything else is the recorded events through the real hooks.
  interface Orient { events: Array<Record<string, unknown>>; clearLine: number; agents: string[]; starts: Map<string, string[]> }
  const orients = new WeakMap<WorkflowsWorld, Orient>()
  const orientOf = (w: WorkflowsWorld): Orient => orients.get(w)!
  const TREECONTEXT_ORIENTATION_TOOLS = new Set(['mcp__treecontext__treecontext_status', 'mcp__treecontext__treecontext_export', 'mcp__treecontext__treecontext_query', 'treecontext_status', 'treecontext_export', 'treecontext_query'])

  reg.define(/^a session whose instructions tell every session to orient first, and a main lane holding (2) resume pointers$/, async (w: WorkflowsWorld, n: unknown) => {
    const events = recordedSession('2.1.332', 'skip-orientation.ndjson')
    const clearLine = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    const inserts = events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' ? [i] : []))
    expect(inserts).toHaveLength(Number(n))
    const session = String(events[0]!['session_id'])
    await openCaptureWorld(w)
    const client = await mcpOver(w, { ccSessionId: session, projectDir: w.proj! })
    const replies: Record<string, string> = {}
    let upTo = -1
    const replayTo = (to: number): ReturnType<typeof replayRecordedSession> => {
      const out = replayRecordedSession(w, events, { lines: (l) => l > upTo && l <= to, insertReplies: replies })
      upTo = to
      return out
    }
    for (const line of inserts) {
      replayTo(line)
      const pre = events[line]!
      const input = pre['tool_input'] as Record<string, unknown>
      const res = await client.callTool({ name: 'treecontext_insert', arguments: { content: input['content'], metadata: input['metadata'] } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
    }
    const fired = replayTo(clearLine)
    await drainStaging(w)
    // The session's instructions: the server's own, which every session's client reads, open with the routine.
    // (The install's reminder script is a shell command no replay runs; the hook's own start output is the packet.)
    expect(fired.some((f) => f.line === clearLine && f.hooks.includes('session-start')), 'the session after the /clear started through the hook').toBe(true)
    const instructions = client.getInstructions() ?? ''
    expect(instructions, 'the server\'s instructions tell every session to run the routine first').toMatch(/SESSION START — do this BEFORE any other work/)
    expect(instructions).toContain('treecontext_status')
    // The main lane holds the two resume pointers, the recorded inserts' words.
    const pointers = sql<{ text: string; writer: string | null }>(w,
      "SELECT CAST(content AS TEXT) AS text, json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE json_extract(metadata_json, '$.next_session') = 1 AND json_extract(metadata_json, '$.kind') = 'plan' ORDER BY created_at, rowid")
    expect(pointers.map((p) => p.text)).toEqual(inserts.map((i) => String((events[i]!['tool_input'] as Record<string, unknown>)['content'])))
    expect(pointers.map((p) => p.writer)).toEqual(inserts.map(() => 'main'))
    orients.set(w, { events, clearLine, agents: [], starts: new Map() })
  })

  reg.define(/^a recorded run of a workflow of (3) subagents, each told at its start that it need not run the orientation routine, in which every one of the subagents made at least 1 captured tool call$/, async (w: WorkflowsWorld, n: unknown) => {
    const o = orientOf(w)
    const startLines = o.events.flatMap((e, i) => (i > o.clearLine && e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    expect(startLines).toHaveLength(Number(n))
    for (const i of startLines) expect(o.events[i]!['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    o.agents = startLines.map((i) => String(o.events[i]!['agent_id']))
    // Each made a working call of its own, and none was told by its prompt to skip anything: the script names no treecontext line.
    for (const id of o.agents) expect(o.events.filter((e) => e['agent_id'] === id && e['hook_event_name'] === 'PostToolUse' && e['tool_name'] !== 'SubagentHandback').length, id).toBeGreaterThanOrEqual(1)
    const launch = o.events.find((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Workflow')!
    const prompts = [...String((launch['tool_input'] as Record<string, unknown>)['script']).matchAll(/agent\('([^']*)'/g)].map((m) => m[1]!)
    expect(prompts.map((x) => x.split(' ').slice(0, 3).join(' ')), 'the three prompts are plain tasks: a read, a command, a search').toEqual(['Read the file', 'Run this one', 'Find the files'])
    const fired = replayRecordedSession(w, o.events, { lines: (l) => l > o.clearLine })
    await drainStaging(w)
    for (const f of fired.filter((x) => x.event === 'SubagentStart')) {
      expect(f.hooks, 'a subagent start reached no hook install wires').toContain('subagent-start')
      o.starts.set(String(f.payload['agent_id']), f.stdout)
    }
    expect([...o.starts.keys()].sort()).toEqual([...o.agents].sort())
  })

  const laneCalls = new WeakMap<WorkflowsWorld, Map<string, Array<{ tool: string | null; text: string }>>>()
  reg.define(/^a reader of the store by plain SQL reads the lanes of those (3) subagents$/, (w: WorkflowsWorld, n: unknown) => {
    const o = orientOf(w)
    expect(o.agents).toHaveLength(Number(n))
    const lanes = new Map<string, Array<{ tool: string | null; text: string }>>()
    for (const id of o.agents) {
      lanes.set(id, sql(w, "SELECT json_extract(metadata_json, '$.tool_name') AS tool, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL ORDER BY created_at, rowid", id))
    }
    laneCalls.set(w, lanes)
  })

  reg.define(/^the reader finds at least 1 captured tool call in each of the (3) lanes$/, (w: WorkflowsWorld, n: unknown) => {
    const lanes = laneCalls.get(w)!
    expect(lanes.size).toBe(Number(n))
    for (const [id, calls] of lanes) expect(calls.length, `the lane of ${id}`).toBeGreaterThanOrEqual(1)
  })

  reg.define(/^the reader finds that in every one of those lanes the first captured tool call is a call to some tool other than the journal's status tool, export tool or query tool$/, (w: WorkflowsWorld) => {
    const o = orientOf(w)
    for (const [id, calls] of laneCalls.get(w)!) {
      const first = calls[0]!
      expect(TREECONTEXT_ORIENTATION_TOOLS.has(String(first.tool)), `${id}: its first call is ${String(first.tool)}`).toBe(false)
      // It is the first call the client recorded for it.
      const recorded = o.events.find((e) => e['agent_id'] === id && e['hook_event_name'] === 'PostToolUse')!
      expect(first.tool).toBe(recorded['tool_name'])
      expect(first.text.startsWith(`Tool: ${String(recorded['tool_name'])}`)).toBe(true)
    }
  })

  reg.define(/^the context the subagent-start hook emitted for each of those (3) subagents carries the one line saying it need not run the orientation routine$/, (w: WorkflowsWorld, n: unknown) => {
    const o = orientOf(w)
    expect(o.starts.size).toBe(Number(n))
    for (const [id, out] of o.starts) {
      const context = startContext(out.filter((x) => x.trim() !== '').join(''))
      expect(context, `${id}: the hook emitted a context`).not.toBeNull()
      const lines = context!.split('\n').filter((l) => /need not run/i.test(l))
      expect(lines, `${id}: exactly one line says it need not run the routine`).toEqual([WORKFLOW_SUBAGENT_START_LINE])
    }
  })

  // ── D492: a structured reply or a plain final message is the summary, found through the run ──
  // headless-two-replies (2.1.332, script drive/scenarios/headless-two-replies.py,
  // headless): a workflow `wtwo` of 2, "a1" (schema {verdict}) writes a remark
  // then gives its structured reply, "a2" (no schema) ends with a plain final
  // message. The subagents' transcripts are the DERIVED files the README names.
  const TWO = 'headless-two-replies.ndjson'
  const VERSION = '2.1.332'
  const transcriptOf = (w: WorkflowsWorld, id: string): Array<{ type: string; text?: string; name?: string; input?: unknown }> => {
    const session = String(w.wf!.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
    const file = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', TWO.replace(/\.ndjson$/, ''), session, 'subagents', 'workflows', w.wf!.run, `agent-${id}.jsonl`)
    return readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => (JSON.parse(l) as { message: { content: Array<{ type: string; text?: string; name?: string; input?: unknown }> } }).message.content)
  }
  const runResult = (w: WorkflowsWorld, id: string): unknown => {
    const session = String(w.wf!.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
    const file = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', TWO.replace(/\.ndjson$/, ''), session, 'subagents', 'workflows', w.wf!.run, 'journal.jsonl')
    const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { type: string; agentId?: string; result?: unknown })
    const mine = rows.filter((r) => r.type === 'result' && r.agentId === id)
    expect(mine, `the client's run file holds one result for ${id}`).toHaveLength(1)
    return mine[0]!.result
  }
  const summariesOf = (w: WorkflowsWorld, id: string): Array<{ text: string }> => sql(w, "SELECT CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", id)

  reg.define(/^a workflow whose script asks the subagent "(a1)" for a structured reply$/, async (w: WorkflowsWorld, a1: unknown) => {
    w.wf = recordedWorkflow(TWO, VERSION)
    w.named = namedByLabel(VERSION, w.wf, ['a1', 'a2'])
    const script = String((w.wf.events[w.wf.launchLine - 1]!['tool_input'] as Record<string, unknown>)['script'])
    const agents = [...script.matchAll(/agent\('[^']*', \{([^}]*)\}/g)].map((m) => m[1]!)
    expect(agents.map((x) => [/label: '(\w+)'/.exec(x)![1], /schema: S/.test(x)])).toEqual([['a1', true], ['a2', false]])
    expect(String(a1)).toBe('a1')
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, w.wf.file)
  })

  reg.define(/^"(a1)" first writes the remark "(checking the login form\.)" and then gives the structured reply with the field "(verdict)" set to "(CSRF token mismatch)"$/, (w: WorkflowsWorld, a1: unknown, remark: unknown, field: unknown, value: unknown) => {
    const id = w.named![String(a1)]!
    const t = transcriptOf(w, id)
    expect(t.map((b) => (b.type === 'text' ? b.text : b.name))).toEqual([String(remark), 'StructuredOutput'])
    expect(t[1]!.input).toEqual({ [String(field)]: String(value) })
    const mine = w.wf!.events.filter((e) => e['agent_id'] === id)
    expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse').map((e) => e['tool_name'])).toEqual(['StructuredOutput'])
    expect(mine.find((e) => e['hook_event_name'] === 'SubagentStop')!['last_assistant_message'], 'its stop carries no message').toBeUndefined()
    expect(JSON.stringify(mine).includes(String(remark)), 'no hook event of the subagent holds the remark').toBe(false)
  })

  reg.define(/^the subagent "(a2)" ends with the final message "(no issues found)" and no structured reply$/, (w: WorkflowsWorld, a2: unknown, message: unknown) => {
    const id = w.named![String(a2)]!
    const mine = w.wf!.events.filter((e) => e['agent_id'] === id)
    expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse' || e['hook_event_name'] === 'PreToolUse'), 'it called no tool, the structured reply included').toEqual([])
    expect(mine.find((e) => e['hook_event_name'] === 'SubagentStop')!['last_assistant_message']).toBe(String(message))
    expect(transcriptOf(w, id).map((b) => [b.type, b.text])).toEqual([['text', String(message)]])
    expect(runResult(w, id)).toBe(String(message))
  })

  reg.define(/^"(?:a1)" and "(?:a2)" stop$/, async (w: WorkflowsWorld) => {
    const stops = w.wf!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' && Object.values(w.named!).includes(String(e['agent_id'])) ? [i] : []))
    expect(stops).toHaveLength(2)
    expect(Math.max(...stops)).toBeLessThan(w.wf!.resultLine)
    replayUntilResult(w)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the summary row of "(a1)" holding that structured reply whole, byte for byte as the script received it$/, (w: WorkflowsWorld, a1: unknown) => {
    const rows = summariesOf(w, w.named![String(a1)]!)
    expect(rows).toHaveLength(1)
    // The script received the reply as the client's run file holds it, and the reply call's own input is the same.
    const reply = w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === w.named![String(a1)] && e['tool_name'] === 'StructuredOutput')!
    expect(rows[0]!.text).toBe(JSON.stringify(runResult(w, w.named![String(a1)]!)))
    expect(rows[0]!.text).toBe(JSON.stringify(reply['tool_input']))
    expect(rows[0]!.text).toBe('{"verdict":"CSRF token mismatch"}')
  })

  reg.define(/^a reader of the store by plain SQL finds the remark "(checking the login form\.)" in the lane of "(a1)" as part of its history$/, (w: WorkflowsWorld, remark: unknown, a1: unknown) => {
    const rows = sql<{ kind: string | null; text: string }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-remarks'", w.named![String(a1)]!)
    expect(rows.map((r) => r.text)).toEqual([String(remark)])
  })

  reg.define(/^the reader finds the summary row of "(a1)" not holding the remark$/, (w: WorkflowsWorld, a1: unknown) => {
    const rows = summariesOf(w, w.named![String(a1)]!)
    expect(rows).toHaveLength(1)
    // The row is the reply and nothing else: its text parses to the one field the reply gave.
    expect(JSON.parse(rows[0]!.text)).toEqual({ verdict: 'CSRF token mismatch' })
  })

  reg.define(/^a reader of the store by plain SQL finds the summary row of "(a2)" holding "(no issues found)"$/, (w: WorkflowsWorld, a2: unknown, text: unknown) => {
    expect(summariesOf(w, w.named![String(a2)]!).map((r) => r.text)).toEqual([String(text)])
  })

  reg.define(/^an agent that reads the run sees "(a1)" and "(a2)" listed as ended with a summary$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lanes = (w.runRead['lanes'] ?? []) as LaneOfRead[]
    expect(lanes).toHaveLength(names.length)
    for (const n of names) expect(laneOfRead(w, String(n)).outcome, String(n)).toBe(OUTCOME_WITH_SUMMARY)
  })

  reg.define(/^the agent, following each summary's pointer, reaches the structured reply as the summary of "(a1)" and "(no issues found)" as the summary of "(a2)"$/, async (w: WorkflowsWorld, a1: unknown, text: unknown, a2: unknown) => {
    const client = w.client ?? await mcpOver(w)
    const expected: Array<[string, string]> = [[String(a1), '{"verdict":"CSRF token mismatch"}'], [String(a2), String(text)]]
    for (const [name, content] of expected) {
      const lane = laneOfRead(w, name)
      expect(lane.summary, `${name} has a summary pointer`).toEqual(expect.any(String))
      const row = (parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: lane.summary! } }))['nodes'] as Array<{ content: string; metadata: Record<string, unknown> }>)[0]!
      expect(row.content).toBe(content)
      expect(row.metadata['_writer_agent_id']).toBe(w.named![name])
      expect(row.metadata['kind']).toBe('subagent-summary')
    }
  })

  // ── D536: a stalled subagent and one that stopped leaving no summary, read by the same test ──
  // stalled-and-no-summary (2.1.332, script drive/scenarios/stalled-and-no-summary.py):
  // one workflow of 3 (labels a1, a2, a3). "a1" ends "no issues found". "a2"
  // makes 4 Bash calls, then its 5 structured replies all fail the schema and
  // it stops with no final message. "a3" (stallMs 300) stalls on all 6 attempts
  // the client allows (the first and 5 restarts, 6 agent ids, one label), none
  // sending a stop event.
  const STALL = 'stalled-and-no-summary.ndjson'
  const stalled = new WeakMap<WorkflowsWorld, string[]>()

  reg.define(/^a workflow subagent "(a2)" that made (4) tool calls, gave (5) structured replies the schema refused, and stopped having left no final message and no structured reply$/, async (w: WorkflowsWorld, a2: unknown, calls: unknown, refused: unknown) => {
    w.wf = recordedWorkflow(STALL, VERSION)
    const labels = runFileLabels(VERSION, w.wf)
    const ids = [...labels].filter(([, l]) => l === String(a2)).map(([id]) => id)
    expect(ids, 'the run file labels exactly one subagent "a2"').toHaveLength(1)
    const id = ids[0]!
    w.named = { [String(a2)]: id }
    const mine = w.wf.events.filter((e) => e['agent_id'] === id)
    expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse').map((e) => e['tool_name']), 'its working calls').toEqual(Array.from({ length: Number(calls) }, () => 'Bash'))
    // Its structured replies were every one refused by the schema: none was given.
    const replies = mine.filter((e) => e['tool_name'] === 'StructuredOutput')
    expect(replies.filter((e) => e['hook_event_name'] === 'PostToolUseFailure'), 'each refused by the schema').toHaveLength(Number(refused))
    expect(replies.filter((e) => e['hook_event_name'] === 'PostToolUse'), 'no structured reply succeeded').toEqual([])
    const stops = mine.filter((e) => e['hook_event_name'] === 'SubagentStop')
    expect(stops).toHaveLength(1)
    expect(stops[0]!['last_assistant_message'], 'its stop carries no final message').toBeUndefined()
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, w.wf.file)
  })

  reg.define(/^a workflow subagent "(a3)" that stalled, and each restart the client made of it, up to the attempts the client allows, stalled too, none of them sending a stop event$/, (w: WorkflowsWorld, a3: unknown) => {
    const labels = runFileLabels(VERSION, w.wf!)
    const ids = [...labels].filter(([, l]) => l === String(a3)).map(([id]) => id)
    // The client made 5 restarts of the first attempt, and the run record's log says each stalled.
    expect(ids, 'the first attempt and its 5 restarts, one label').toHaveLength(6)
    for (const id of ids) {
      const mine = w.wf!.events.filter((e) => e['agent_id'] === id)
      expect(mine.map((e) => e['hook_event_name']), `${id}: started, and nothing else`).toEqual(['SubagentStart'])
    }
    const session = String(w.wf!.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
    const record = JSON.parse(readFileSync(join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', STALL.replace(/\.ndjson$/, ''), session, 'workflows', `${w.wf!.run}.json`), 'utf8')) as { logs: string[] }
    expect(record.logs.flatMap((l) => (/retrying \((\d)\/5\)/.exec(l)?.[1] ?? [])), 'the client\'s log: 5 restarts after the first stall').toEqual(['1', '2', '3', '4', '5'])
    stalled.set(w, ids)
    replayUntilResult(w)
  })

  reg.define(/^a reader of the store by plain SQL finds no summary row for "(a2)", its (4) tool call rows and the (5) refused replies in its lane$/, async (w: WorkflowsWorld, a2: unknown, calls: unknown, refused: unknown) => {
    await drainStaging(w)
    const id = w.named![String(a2)]!
    expect(summariesOf(w, id)).toEqual([])
    const rows = sql<{ tool: string | null; use: string | null; outcome: string | null }>(w, "SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.tool_use_id') AS use, json_extract(metadata_json, '$.outcome') AS outcome FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL ORDER BY created_at, rowid", id)
    const events = w.wf!.events.filter((e) => e['agent_id'] === id)
    const callsOf = (name: string): string[] => events.filter((e) => e['hook_event_name'] === name).map((e) => String(e['tool_use_id']))
    const worked = rows.filter((r) => r.outcome === null)
    expect(worked.map((r) => [r.tool, r.use]).sort(), 'its working calls, each as the client recorded it').toEqual(callsOf('PostToolUse').map((u) => ['Bash', u]).sort())
    expect(worked).toHaveLength(Number(calls))
    const failed = rows.filter((r) => r.outcome === 'failed')
    expect(failed.map((r) => [r.tool, r.use]).sort(), 'its refused replies, each marked failed').toEqual(callsOf('PostToolUseFailure').map((u) => ['StructuredOutput', u]).sort())
    expect(failed).toHaveLength(Number(refused))
    expect(rows, 'and no other row of a call').toHaveLength(Number(calls) + Number(refused))
  })

  reg.define(/^an agent that reads the lane of "(a2)" sees it say "(stopped leaving no summary)"$/, async (w: WorkflowsWorld, a2: unknown, words: unknown) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    expect(laneOfRead(w, String(a2)).outcome).toBe(String(words))
    expect(laneOfRead(w, String(a2)).outcome).toBe(OUTCOME_NO_SUMMARY)
  })

  reg.define(/^an agent that reads the run sees "(a3)" and every restart of it each read as "(ended without a stop event)" and as no other outcome$/, (w: WorkflowsWorld, _a3: unknown, words: unknown) => {
    const ids = stalled.get(w)!
    const lanes = (w.runRead!['lanes'] ?? []) as LaneOfRead[]
    for (const id of ids) {
      const mine = lanes.filter((l) => l.agent_id === id)
      expect(mine.map((l) => l.outcome), id).toEqual([String(words)])
      // Settled by the workflow's result, not by the session ending after it.
      expect((mine[0] as LaneOfRead & { settledBy?: string }).settledBy, `${id} settled by the workflow finishing`).toBe(NOTICED_BY_WORKFLOW_RESULT)
    }
    // Every outcome of the run, counted: the 6 attempts are the "ended without a stop event" and nothing else is.
    const counts = (w.runRead!['run_read'] as { counts: Record<string, number> }).counts
    expect(counts).toMatchObject({ subagents: 8, ended_with_a_summary: 1, stopped_leaving_no_summary: 1, ended_without_a_stop_event: 6, 'not yet ended': 0 })
  })
}
