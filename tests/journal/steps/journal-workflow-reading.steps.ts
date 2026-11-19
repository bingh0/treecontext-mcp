/**
 * journal-workflow-reading: the line beside a workflow's result (unit 11 of
 * the beta.5 build, src/hooks/workflow-result.ts). The rest of the feature
 * is held open in tests/journal/wip-register.ts, each with why.
 *
 * Bound here: a workflow's result arrives with one line from treecontext
 * beside it, naming the run (D497), and a result arriving in the session a
 * /clear began gets the same line, its counts and how to read it (D496,
 * D497).
 *
 * As in journal-workflows.steps.ts, every Given is a session recorded from
 * Claude Code (tests/fixtures/claude-code-hooks), replayed event by event
 * through the commands install wires; no payload is written by hand. The
 * scenario's run "r7" is a name for the recorded run, as that file's
 * RECORDED_AS holds "audit" to a recorded workflow: the run's id is the
 * client's, and nothing a Then asserts depends on it but which run is
 * meant. "The line beside the result" is the prompt hook's added context,
 * its whole output.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { mcpOver, parseTool } from '../world.js'

export interface WorkflowReadingWorld extends CaptureWorld {
  /** The recorded run the scenario's "r7" stands for. */
  run?: string
  label?: string
  events?: Array<Record<string, unknown>>
  resultAt?: number
  /** The session the result arrived in, and the launch's session. */
  resultSession?: string
  launchSession?: string
  /** The line the prompt hook emitted beside the result, or null. */
  beside?: string | null
  /** What an agent's read of the run returned (the export tool's reply). */
  read?: Record<string, unknown>
  /** The recorded file the run is, and its client version. */
  recorded?: { file: string; version: string }
  /** The subagents the recording started, and those that sent a stop. */
  started?: string[]
  stopped?: string[]
}

/** A label as the read gives it: quoted, cut, marked as the client's. */
interface ClientLabel { text: string; mark: string }

/** The shape of a read's `run_read` section, as the steps read it. */
export interface RunReadOf {
  facts: { run: string; label: ClientLabel | null; state: string; launched: string }
  counts: Record<string, number>
  counts_of: string
  workers: string
  named: Array<{ agent_id: string; label: ClientLabel | null; outcome: string; lane_holds: string; saw: Record<string, string> }>
  under_a_brief: Array<{ agent_id: string; label: ClientLabel | null; brief_run: string }>
  ended_with_a_summary: { count: number; listed: unknown }
}


const READING = (run: string): string =>
  ` Read the run: treecontext_export with run "${run}"; one subagent's lane: treecontext_export with writer set to its id.`

export const workflowReadingDefiner = (reg: Registry<WorkflowReadingWorld>): void => {
  // D497: workflow-3-subagents-2-calls.ndjson (2.1.328), a workflow of 3
  // default subagents launched by the main agent.
  reg.define(/^the main agent launched the workflow run "r7" of (3) subagents$/, async (w: WorkflowReadingWorld, n: unknown) => {
    const wf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', '2.1.328')
    expect(wf.events[wf.launchLine]!['agent_id']).toBeUndefined()
    expect(wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')).toHaveLength(Number(n))
    Object.assign(w, { run: wf.run, label: wf.label, events: wf.events, resultAt: wf.resultLine })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', wf.file)
    replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine })
  })

  reg.define(/^the workflow's result arrives in the conversation$/, (w: WorkflowReadingWorld) => {
    const fired = replayRecordedSession(w, w.events!, { lines: (l) => l === w.resultAt })
    w.beside = emittedBeside(fired, w.resultAt!)
  })

  reg.define(/^the main agent receives beside the result exactly (1) line from treecontext, naming the run "r7"$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(Number(n)).toBe(1)
    const line = oneLineBeside(w)
    expect(line.startsWith(`treecontext: workflow run "${w.run!}" `)).toBe(true)
  })

  // D496, D497 after a /clear: terminal-clear-stop-restart.ndjson (2.1.327,
  // typed at the terminal), its step A: a workflow of 3 launched, then
  // /clear while its subagents sleep; the result lands in the session the
  // /clear began. Only step A is fired (its later steps, a second workflow
  // and a /restart, are after the result).
  reg.define(/^the main agent launched the workflow run "r7" of (3) subagents, and the developer then typed \/clear$/, async (w: WorkflowReadingWorld, n: unknown) => {
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    const clearAt = events.findIndex((e, i) => i > launchAt && e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(launchAt).toBeGreaterThan(-1)
    expect(clearAt).toBeGreaterThan(launchAt)
    expect(resultAt).toBeGreaterThan(clearAt)
    expect(events[launchAt]!['agent_id']).toBeUndefined()
    // 3 subagents, all started under the launch's run (their stops' paths).
    const started = events.slice(launchAt, resultAt).filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(started).toHaveLength(Number(n))
    Object.assign(w, {
      run: launch.run, label: launch.label, events, resultAt,
      launchSession: String(events[launchAt]!['session_id']), resultSession: String(events[resultAt]!['session_id']),
    })
    expect(w.resultSession).not.toBe(w.launchSession)
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < resultAt })
  })

  reg.define(/^the workflow's result arrives in the session that began after the \/clear$/, (w: WorkflowReadingWorld) => {
    const fired = replayRecordedSession(w, w.events!, { lines: (l) => l === w.resultAt })
    expect(fired[0]!.payload['session_id']).toBe(w.resultSession)
    w.beside = emittedBeside(fired, w.resultAt!)
  })

  reg.define(/^the new session's agent receives beside the result the same line naming the run "r7", its counts and how to read it$/, (w: WorkflowReadingWorld) => {
    const line = oneLineBeside(w)
    // The same line a result gets in the session that launched the run
    // (D496): the run, its counts, the reading line; with the moment it was
    // opened, before this session's /clear (D498 as D642 amends it).
    expect(line).toMatch(new RegExp(`^treecontext: workflow run "${w.run!}" \\(label "${w.label!}"\\), opened at \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z before this session's /clear: `))
    expect(line).toContain(': 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.')
    expect(line.endsWith(READING(w.run!))).toBe(true)
  })

  reg.define(/^the new session's agent receives beside the result (1) line from treecontext naming the run "r7" and how to read it$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(Number(n)).toBe(1)
    const line = oneLineBeside(w)
    expect(line.startsWith(`treecontext: workflow run "${w.run!}" `)).toBe(true)
    expect(line.endsWith(READING(w.run!))).toBe(true)
  })

  // ── D522, row 1|0|1|0|0: workflow-1-subagent-1-call.ndjson (2.1.328) ──
  // One default subagent that ran `echo one` and ended with its reply. The
  // recording holds no worker (every event of an agent is that subagent's
  // own, and it started nothing), and no brief (checked in the journal
  // after the replay). Another row of the outline needs a recording with
  // workers, a subagent with no stop and a brief of another run: none is
  // recorded, so that row's Given matches no definition and stays held.
  const startedAndStopped = (events: Array<Record<string, unknown>>): { started: string[]; stopped: string[] } => ({
    started: events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])),
    stopped: events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id'])),
  })
  const readTheRun = async (w: WorkflowReadingWorld): Promise<Record<string, unknown>> => {
    const client = w.client ?? await mcpOver(w)
    w.read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: w.run! } }))
    return w.read
  }
  const runReadOf = (w: WorkflowReadingWorld): RunReadOf => {
    const rr = w.read!['run_read'] as RunReadOf | undefined
    expect(rr, 'the read of the run carries no run_read section').toBeDefined()
    return rr!
  }
  const recordedRun = async (w: WorkflowReadingWorld, file: string, version: string): Promise<void> => {
    const wf = recordedWorkflow(file, version)
    Object.assign(w, { run: wf.run, label: wf.label, events: wf.events, resultAt: wf.resultLine, recorded: { file, version }, ...startedAndStopped(wf.events) })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, version, wf.file)
    replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine })
    // The result arrives: the line the journal emits beside it is kept, for
    // the steps that compare the read's counts with the line's.
    w.beside = emittedBeside(replayRecordedSession(w, wf.events, { lines: (l) => l === wf.resultLine }), wf.resultLine)
  }

  reg.define(/^the workflow run "r7" of (1) subagents and (0) workers: (1) ended with a summary and (0) ended without a stop event, (0) of the (1) having worked under a brief of the run "r2"$/, async (w: WorkflowReadingWorld, subagents: unknown, workers: unknown, summarized: unknown, nostop: unknown, briefed: unknown, _of: unknown) => {
    await recordedRun(w, 'workflow-1-subagent-1-call.ndjson', '2.1.328')
    expect(w.started).toHaveLength(Number(subagents))
    expect(w.stopped).toHaveLength(Number(summarized))
    expect(w.started!.filter((id) => !w.stopped!.includes(id))).toHaveLength(Number(nostop))
    // No worker: no event of the recording is a worker's, and the one
    // subagent only ran a shell command.
    expect(w.events!.filter((e) => e['agent_id'] !== undefined && e['hook_event_name'] === 'PostToolUse').map((e) => e['tool_name'])).toEqual(['Bash'])
    expect(Number(workers)).toBe(0)
    // No brief anywhere: the recording's session wrote none.
    await drainStaging(w)
    expect(rawJournal(w).filter((n) => n.metadata['kind'] === 'brief')).toHaveLength(Number(briefed))
  })

  reg.define(/^an agent reads the run "r7" in the conversation$/, async (w: WorkflowReadingWorld) => {
    await readTheRun(w)
  })

  reg.define(/^the agent that reads the run sees the run's facts and its counts for the whole run: (1) subagents, (1) ended with a summary, (0) ended without a stop event, (0) under a brief and (0) workers$/, (w: WorkflowReadingWorld, subagents: unknown, summarized: unknown, nostop: unknown, briefed: unknown, workers: unknown) => {
    const rr = runReadOf(w)
    // The facts: the run, its label and whether it is open.
    expect(rr.facts).toMatchObject({ run: w.run!, label: { text: `"${w.label!}"`, mark: "the client's words" }, state: 'closed', launched: 'once' })
    expect(rr.counts).toEqual({
      subagents: Number(subagents), ended_with_a_summary: Number(summarized), stopped_leaving_no_summary: 0,
      ended_without_a_stop_event: Number(nostop), 'not yet ended': 0, under_a_brief: Number(briefed), workers: Number(workers),
    })
    // The counts are the line's: the one the hook put beside the result.
    expect(oneLineBeside(w)).toContain(`: ${String(subagents)} subagent${Number(subagents) === 1 ? '' : 's'}, ${String(summarized)} ended with a summary, 0 stopped leaving no summary, ${String(nostop)} ended without a stop event; ${String(workers)} workers apart from them.`)
  })

  reg.define(/^the agent sees each of the (0) that ended without a stop event named with its id, its label when known and what its lane holds$/, (w: WorkflowReadingWorld, nostop: unknown) => {
    const rr = runReadOf(w)
    const expected = w.started!.filter((id) => !w.stopped!.includes(id))
    expect(expected).toHaveLength(Number(nostop))
    expect(rr.named.map((n) => n.agent_id).sort()).toEqual(expected.sort())
    for (const n of rr.named) expect(Object.keys(n)).toEqual(expect.arrayContaining(['agent_id', 'label', 'lane_holds']))
  })

  reg.define(/^the agent sees each of the (0) that worked under a brief named with the run "r2"$/, (w: WorkflowReadingWorld, briefed: unknown) => {
    expect(runReadOf(w).under_a_brief).toHaveLength(Number(briefed))
  })

  reg.define(/^the agent sees each of the (0) workers under the subagent that started it$/, (w: WorkflowReadingWorld, workers: unknown) => {
    // The recording holds none (the Given); the read counts none and says
    // that workers are not built, never listing one it could not know.
    const rr = runReadOf(w)
    expect(rr.counts['workers']).toBe(Number(workers))
    expect(rr.workers).toMatch(/^not built/)
  })

  // ── D573, row 1|1: the same recording ─────────────────────────────

  reg.define(/^the developer launched a workflow of (1) subagents, and the client's recorded events carried (1) subagent start events for the run "r7"$/, async (w: WorkflowReadingWorld, launched: unknown, seen: unknown) => {
    await recordedRun(w, 'workflow-1-subagent-1-call.ndjson', '2.1.328')
    // What the script meant to start: its own agent() calls, as the launch
    // carries the script; and what the client's events showed start.
    const launch = w.events!.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
    const script = String((launch['tool_input'] as Record<string, unknown>)['script'])
    expect(script.match(/\bagent\(/g)).toHaveLength(Number(launched))
    expect(w.started).toHaveLength(Number(seen))
  })

  reg.define(/^an agent reads the run "r7"$/, async (w: WorkflowReadingWorld) => {
    await readTheRun(w)
  })

  reg.define(/^the agent that reads the run sees (1) subagents, and the read says the count is of the subagents the journal saw start$/, (w: WorkflowReadingWorld, seen: unknown) => {
    const rr = runReadOf(w)
    expect(rr.counts['subagents']).toBe(Number(seen))
    expect(rr.counts_of).toMatch(/^the subagents the journal saw start;/)
  })

  reg.define(/^the agent sees no number of subagents the workflow's script meant to start$/, (w: WorkflowReadingWorld) => {
    // The read gives one count of subagents, the journal's: the facts and
    // the counts hold exactly the fields below, none of them a number the
    // script meant, and the words that say whose count it is disown one.
    const rr = runReadOf(w)
    expect(rr.counts_of).toContain("nothing is said of how many subagents the workflow's script meant to start")
    expect(Object.keys(rr.counts).sort()).toEqual(['ended_with_a_summary', 'ended_without_a_stop_event', 'not yet ended', 'stopped_leaving_no_summary', 'subagents', 'under_a_brief', 'workers'])
    expect(Object.keys(rr.facts).sort()).toEqual(['closed_at', 'label', 'launched', 'opened_at', 'run', 'state'])
  })
}
