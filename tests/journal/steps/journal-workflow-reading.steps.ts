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
import { openCaptureWorld, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'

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
}
