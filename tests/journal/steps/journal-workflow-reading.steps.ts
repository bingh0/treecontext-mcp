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
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { mcpOver, parseTool } from '../world.js'
import { buildClearPacket, PACKET_BUDGET_CHARS } from '../../../src/checkpoints.js'
import { briefsForPacket } from '../../../src/brief-policy.js'
import { openRunsOf, composeRunsSection } from '../../../src/packet-runs.js'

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
  /** Handoff steps (unit 15): the project directory the export tool writes
   *  in, and what each export reply and file said. */
  projectDir?: string
  replies?: Record<string, Record<string, unknown>>
  files?: Record<string, string>
  firstWholeWroteFile?: boolean
  /** D539's packet: the packet the real /clear handed the new session, and
   *  the subagents the recording had started and not stopped before it. */
  packet?: string
  notYetEnded?: string[]
  oldestBriefDays?: number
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
    expect(Object.keys(rr.facts).sort()).toEqual(['closed_at', 'label', 'last_heard', 'launched', 'opened_at', 'run', 'state'])
  })

  // ── Unit 15: what a handoff and an export carry of a run (D567, D591) ──
  // Every export goes through the real export tool, over a project
  // directory of the scenario's own, and every file is read off the disk.
  const projectOf = (w: WorkflowReadingWorld): string => {
    if (w.projectDir === undefined) {
      w.projectDir = mkdtempSync(join(tmpdir(), 'tc-wfr-'))
      w.defer(() => rmSync(w.projectDir!, { recursive: true, force: true }))
    }
    return w.projectDir
  }
  const exportTo = async (w: WorkflowReadingWorld, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const client = w.client ?? await mcpOver(w, { projectDir: projectOf(w) })
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { ...args, path: `handoffs/${name}.json` } }))
    ;(w.replies ??= {})[name] = reply
    const abs = join(projectOf(w), 'handoffs', `${name}.json`)
    if (existsSync(abs)) (w.files ??= {})[name] = readFileSync(abs, 'utf8')
    return reply
  }
  const fileOf = (w: WorkflowReadingWorld, name: string): string => {
    expect(w.files?.[name], `the export "${name}" wrote a file`).toBeDefined()
    return w.files![name]!
  }
  const nodesOf = (w: WorkflowReadingWorld, name: string): Array<{ content: string; metadata: Record<string, unknown> }> =>
    (JSON.parse(fileOf(w, name)) as { nodes: Array<{ content: string; metadata: Record<string, unknown> }> }).nodes
  const replayWith = async (w: WorkflowReadingWorld, version: string, file: string): Promise<Array<Record<string, unknown>>> => {
    const events = recordedSession(version, file)
    try { clientRunFilesBeside(w, version, file) } catch { /* no run files */ }
    replayRecordedSession(w, events)
    await drainStaging(w)
    return events
  }
  const noBrief = (w: WorkflowReadingWorld): void => {
    expect(rawJournal(w).filter((n) => n.metadata['kind'] === 'brief')).toHaveLength(0)
  }
  const AGENT_TOOL_SUMMARY = 'gamma'
  const CHAPTER = 'plan: wire the login form; next: write its tests'

  // D567 outline, the row of 1 run, 1 subagent, 0 briefed, 1 left out:
  // agent-tool-background-return (2.1.327; a general-purpose subagent
  // ending "gamma") and workflow-1-subagent-1-call (2.1.328) replayed as
  // two sessions of one store. The row of 2 runs all briefed has no
  // recording and its Givens match no definition.
  reg.define(/^developer A's store holding the chapter summary "plan: wire the login form; next: write its tests" and the summary "gamma" of a general-purpose subagent the Agent tool started$/, async (w: WorkflowReadingWorld) => {
    await openCaptureWorld(w)
    // The chapter summary is the agent's own note, written through the library.
    await w.store!.insert(CHAPTER, { metadata: { next_session: true, kind: 'chapter' } })
    const events = await replayWith(w, '2.1.327', 'agent-tool-background-return.ndjson')
    const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === 'general-purpose')
    expect(stop, 'the recording holds a general-purpose subagent').toBeDefined()
    expect(stop!['last_assistant_message']).toBe(AGENT_TOOL_SUMMARY)
    expect(rawJournal(w).filter((n) => n.metadata['kind'] === 'subagent-summary').map((n) => n.content)).toContain(AGENT_TOOL_SUMMARY)
  })

  reg.define(/^(1) workflow runs with (1) subagents between them, each with a summary, (0) of which worked under a brief$/, async (w: WorkflowReadingWorld, runs: unknown, subagents: unknown, briefed: unknown) => {
    const events = await replayWith(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const launches = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
    expect(launches).toHaveLength(Number(runs))
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['last_assistant_message'] !== '')).toHaveLength(Number(subagents))
    w.run = launches[0]!.run
    w.label = launches[0]!.label!
    noBrief(w)
    expect(Number(briefed)).toBe(0)
  })

  reg.define(/^A exports a handoff without choosing a form$/, async (w: WorkflowReadingWorld) => {
    await exportTo(w, 'handoff', {})
  })

  reg.define(/^the file A commits holds the chapter summary, the general-purpose subagent's summary and the (0) briefed subagents' summaries$/, (w: WorkflowReadingWorld, briefed: unknown) => {
    expect(Number(briefed)).toBe(0)
    const contents = nodesOf(w, 'handoff').map((n) => n.content)
    expect(contents).toContain(CHAPTER)
    expect(contents).toContain(AGENT_TOOL_SUMMARY)
    // Nothing else of a summary: the workflow subagent's "one" is not there.
    expect(nodesOf(w, 'handoff').filter((n) => n.metadata['kind'] === 'subagent-summary').map((n) => n.content)).toEqual([AGENT_TOOL_SUMMARY])
  })

  reg.define(/^the file A commits holds (1) run lines, each with the run's id, its label when known, when it ran and its counts$/, (w: WorkflowReadingWorld, runs: unknown) => {
    const head = JSON.parse(fileOf(w, 'handoff')) as { workflow_runs: Array<{ run: string; label?: { text: string }; opened_at?: string; counts: Record<string, number> }> }
    expect(head.workflow_runs).toHaveLength(Number(runs))
    const line = head.workflow_runs[0]!
    expect(line.run).toBe(w.run)
    expect(line.label?.text).toBe(`"${w.label!}"`)
    expect(line.opened_at).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(line.counts).toMatchObject({ subagents: 1, ended_with_a_summary: 1, under_a_brief: 0 })
  })

  reg.define(/^the tool's reply says (1) workflow subagents' summaries were left out and how to export a run$/, (w: WorkflowReadingWorld, left: unknown) => {
    expect(Number(left)).toBe(1)
    expect(w.replies!['handoff']!['workflow_summaries']).toBe(
      "1 workflow subagent's summary was left out of this handoff: a workflow subagent's summary can quote whatever the subagent saw. "
      + "Export one run with treecontext_export and run set to its id (the file holds each subagent's summary), or read a run in the conversation the same way without a path.")
  })

  reg.define(/^the tool's reply carries no warning$/, (w: WorkflowReadingWorld) => {
    expect(w.replies!['handoff']!['warning']).toBeUndefined()
    expect(w.replies!['handoff']!['file']).toBe('handoffs/handoff.json')
  })

  // ── D567: structured reply or final message alike (workflow-subagent-endings, 2.1.327) ──
  const ENDINGS = { structured: 'ab3a57088f26d3ff2', plain: 'a0911c81491888c2e' }
  const endingsOf = async (w: WorkflowReadingWorld): Promise<void> => {
    await openCaptureWorld(w)
    const events = await replayWith(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!
    w.run = launch.run
    w.label = launch.label!
    // The structured reply is the subagent's StructuredOutput call, and the
    // other ends with its final message; neither is under a brief.
    const call = events.find((e) => e['agent_id'] === ENDINGS.structured && e['tool_name'] === 'StructuredOutput' && e['hook_event_name'] === 'PostToolUse')!
    expect(call['tool_input']).toEqual({ answer: 'x' })
    expect(events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === ENDINGS.plain)!['last_assistant_message']).toBe('zebra-quartz-71')
    noBrief(w)
    const sums = rawJournal(w).filter((n) => n.metadata['kind'] === 'subagent-summary')
    expect(sums.find((n) => n.metadata['_writer_agent_id'] === ENDINGS.structured)!.content).toBe('{"answer":"x"}')
    expect(sums.find((n) => n.metadata['_writer_agent_id'] === ENDINGS.plain)!.content).toBe('zebra-quartz-71')
  }

  reg.define(/^developer A's store holding the workflow run "r7" whose subagent "agent-a01" ended with a structured reply naming "x" and "agent-a02" with the final message "zebra-quartz-71", neither under a brief$/, endingsOf)

  reg.define(/^the file A commits holds neither the reply of "agent-a01" nor the final message of "agent-a02"$/, (w: WorkflowReadingWorld) => {
    const text = fileOf(w, 'handoff')
    const head = JSON.parse(text) as { workflow_runs?: unknown[]; nodes: Array<{ content: string }> }
    // The run is there, as a line; its replies are not.
    expect(head.workflow_runs).toHaveLength(1)
    // step-lint: allow unearned-absence -- the Given reads both texts from the stored summary rows, so the needles are the rows' own words
    expect(head.nodes.map((n) => n.content)).not.toContain('{"answer":"x"}')
    // step-lint: allow unearned-absence -- the Given reads both texts from the stored summary rows, so the needles are the rows' own words
    expect(text).not.toContain('answer')
    // step-lint: allow unearned-absence -- the Given reads both texts from the stored summary rows, so the needles are the rows' own words
    expect(text).not.toContain('zebra-quartz-71')
  })

  // ── D591: the prompt travels only in a whole export ──────────────
  // The prompt is built from the script's args: it is in no hook event, and
  // only the client's run file holds it (workflow-subagent-endings, 2.1.327).
  const PROMPT = 'Reply with only this word: zebra-quartz-71'
  reg.define(/^a store holding the workflow run "r7" whose subagent "agent-a01" was given the prompt "Reply with only this word: zebra-quartz-71"$/, async (w: WorkflowReadingWorld) => {
    await endingsOf(w)
    expect(JSON.stringify(recordedSession('2.1.327', 'workflow-subagent-endings.ndjson'))).not.toContain(PROMPT)
    // The run's read finds it, in the client's run file.
    const read = await (w.client ?? await mcpOver(w, { projectDir: projectOf(w) })).callTool({ name: 'treecontext_export', arguments: { run: w.run! } })
    const lanes = (parseTool(read)['lanes'] as Array<{ agent_id: string; prompt: { found?: boolean } }>)
    expect(lanes.find((l) => l.agent_id === ENDINGS.plain)!.prompt).toMatchObject({ found: true })
  })

  reg.define(/^the developer exports the whole journal$/, async (w: WorkflowReadingWorld) => {
    const refused = await exportTo(w, 'whole', { form: 'whole' })
    w.firstWholeWroteFile = w.files?.['whole'] !== undefined
    expect(refused['warning']).toBeDefined()
    await exportTo(w, 'whole', { form: 'whole', secrets_acknowledged: true })
  })

  reg.define(/^the tool's reply carries the warning that captured tool output can hold secrets, tokens and keys, and the file is written only after it$/, async (w: WorkflowReadingWorld) => {
    // The first call, with no acknowledgement, said the warning and wrote
    // nothing; the second, with it, wrote the file.
    expect(w.firstWholeWroteFile).toBe(false)
    expect(existsSync(join(projectOf(w), 'handoffs', 'whole.json'))).toBe(true)
    // The reply of the refusal is gone by now (exportTo keeps the last),
    // so ask once more without the acknowledgement for its words.
    const again = parseTool(await w.client!.callTool({ name: 'treecontext_export', arguments: { form: 'whole', path: 'handoffs/whole-again.json' } }))
    expect(String(again['warning'])).toMatch(/^Captured tool output can hold secrets, tokens and keys/)
    expect(again['written']).toBe(false)
    expect(existsSync(join(projectOf(w), 'handoffs', 'whole-again.json'))).toBe(false)
  })

  reg.define(/^the file written holds the prompt "Reply with only this word: zebra-quartz-71"$/, (w: WorkflowReadingWorld) => {
    const head = JSON.parse(fileOf(w, 'whole')) as { workflow_prompts?: Array<{ run: string; agent_id: string; prompt: { text: string } }> }
    expect(head.workflow_prompts).toContainEqual(expect.objectContaining({ run: w.run, agent_id: ENDINGS.plain, prompt: expect.objectContaining({ text: PROMPT }) }))
  })

  reg.define(/^developer A exports a handoff without choosing a form$/, async (w: WorkflowReadingWorld) => {
    await exportTo(w, 'handoff', {})
  })

  reg.define(/^the file A commits does not hold the prompt "Reply with only this word: zebra-quartz-71"$/, (w: WorkflowReadingWorld) => {
    expect(fileOf(w, 'handoff')).not.toContain(PROMPT)
    // step-lint: allow unearned-absence -- the whole journal's file, read in the same scenario, holds the key `workflow_prompts` (its step asserts it)
    expect(fileOf(w, 'handoff')).not.toContain('workflow_prompts')
  })

  reg.define(/^the developer exports the run "r7" in its default form$/, async (w: WorkflowReadingWorld) => {
    await exportTo(w, 'run', { run: w.run! })
    // The same run's skeleton inline, and the status.
    const inline = await w.client!.callTool({ name: 'treecontext_export', arguments: { run: w.run! } })
    w.replies!['inline'] = { text: JSON.stringify(parseTool(inline)) }
    const status = await w.client!.callTool({ name: 'treecontext_status', arguments: {} })
    w.replies!['status'] = { text: JSON.stringify(parseTool(status)) }
  })

  reg.define(/^the file written does not hold the prompt "Reply with only this word: zebra-quartz-71"$/, (w: WorkflowReadingWorld) => {
    expect(fileOf(w, 'run')).not.toContain(PROMPT)
    expect(JSON.parse(fileOf(w, 'run')).nodes.length).toBeGreaterThan(0)
    expect(String(w.replies!['inline']!['text'])).not.toContain(PROMPT)
    expect(String(w.replies!['status']!['text'])).not.toContain(PROMPT)
    expect(JSON.stringify(w.replies!['run'])).not.toContain(PROMPT)
  })

  // ── D539, "the briefs give way first, to one line": step A of ──
  // terminal-clear-stop-restart.ndjson (2.1.327): a workflow of 3 launched,
  // its 3 subagents started and none stopped, then the real /clear (lines 26
  // and 27). The chapter, the bookmark and the 5 briefs are written through
  // the store's own library calls, as the other Givens of this feature's
  // briefs do; the packet is the one the real SessionStart of the recording
  // printed.
  const DAY = 86_400
  const CLEAR_END = 26
  const CLEAR_START = 27
  const CLEAR_LINES = [CLEAR_END, CLEAR_START]
  const FIRST_PRIOR_LINES = (l: number): boolean => l < CLEAR_END

  reg.define(/^(5) briefs in effect, the oldest (9) days old, and the workflow run "r7" still open with (3) subagents not yet ended$/, async (w: WorkflowReadingWorld, briefs: unknown, days: unknown, pending: unknown) => {
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const started = events.slice(0, CLEAR_END).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stopped = events.slice(0, CLEAR_END).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    expect(started).toHaveLength(Number(pending))
    expect(stopped).toHaveLength(0)
    expect(events[CLEAR_END]).toMatchObject({ hook_event_name: 'SessionEnd', reason: 'clear' })
    expect(events[CLEAR_START]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    Object.assign(w, { events, notYetEnded: started, launchSession: String(events[0]!['session_id']), oldestBriefDays: Number(days) })
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: FIRST_PRIOR_LINES })
    const now = Date.now() / 1000
    for (let i = 0; i < Number(briefs); i++) {
      // Each brief's run and key at the length the packet keeps of a name.
      const run = `${'the-login-rework-'.repeat(4)}${String(i)}`.slice(0, 60)
      await w.store!.openRun({ run, by: 'harness' })
      await w.store!.writeBrief(`review the form, part ${String(i)}`, { run, key: `${'login-form-'.repeat(6)}${String(i)}`.slice(0, 60), role: `${'login-form-reviewer-'.repeat(4)}${String(i)}`.slice(0, 60), by: 'harness', at: now - (Number(days) - i) * DAY })
    }
  })

  reg.define(/^the chapter summary, the bookmark, the runs with every subagent not yet ended named and the briefs in full would together pass the packet's limit$/, async (w: WorkflowReadingWorld) => {
    // The first lines of a chapter and a bookmark are kept to 280 and 200
    // characters; these fill them.
    const now = Date.now() / 1000
    await w.store!.insert(`plan: wire the login form and its tests; ${'next: write the CSRF tests for the submit handler; '.repeat(7)}`.slice(0, 279), { metadata: { next_session: true, _cc_session_id: w.launchSession }, createdAt: now - 600 })
    await w.store!.insert(`at: CSRF test failing in login.test; ${'the token is read before the cookie is set; '.repeat(6)}`.slice(0, 199), { metadata: { kind: 'bookmark', _cc_session_id: w.launchSession }, createdAt: now - 300 })
    // The packet as it would be built with the briefs in full and with them
    // as one line, by the production builder over this store.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const briefs = briefsForPacket(db as never, null, now)
      const open = openRunsOf(db as never, null, [w.launchSession!])
      expect(open).toHaveLength(1)
      const packet = buildClearPacket(db as never, [w.launchSession!], now, '2026-11-20', briefs.aside, {
        compose: (room) => composeRunsSection(open, room, now), briefs: { full: 0, one: 0 },
      })
      const withBriefs = packet.text.length + briefs.live.reduce((n, l) => n + l.length + 1, 0)
      const withOneLine = packet.text.length + briefs.oneLine!.length + 1
      expect(withBriefs, 'the briefs in full do not pass the limit').toBeGreaterThan(PACKET_BUDGET_CHARS)
      expect(withOneLine, 'the packet does not fit with the briefs as one line').toBeLessThan(PACKET_BUDGET_CHARS)
    } finally { db.close() }
  })

  reg.define(/^the packet fits once the briefs are one line$/, (_w: WorkflowReadingWorld) => {
    // Held by the step before, by the production builder; the When's packet
    // is asserted under the limit below.
  })

  reg.define(/^the developer types \/clear and sends the next prompt$/, (w: WorkflowReadingWorld) => {
    const fired = replayRecordedSession(w, w.events!, { lines: (l) => CLEAR_LINES.includes(l) })
    const start = fired.find((f) => f.line === CLEAR_START)!
    const out = JSON.parse(start.stdout.join('').trim()) as { hookSpecificOutput: { additionalContext: string } }
    w.packet = out.hookSpecificOutput.additionalContext
  })

  reg.define(/^the packet handed to the new session's agent gives the briefs as one line: (5) in effect, the oldest (9) days old, and that the status lists them$/, (w: WorkflowReadingWorld, n: unknown, days: unknown) => {
    const lines = w.packet!.split('\n')
    expect(lines.filter((l) => l.startsWith('Brief in effect:'))).toHaveLength(0)
    expect(lines.filter((l) => l.startsWith('Briefs in effect:'))).toEqual([`Briefs in effect: ${String(n)}, the oldest written ${String(days)} days ago; the status lists them.`])
    // Last of the packet: the briefs come after the runs and the turns.
    expect(lines.at(-1)).toMatch(/^Briefs in effect:/)
    // Within the limit, the turns whole and the way to checkpoint kept.
    expect(w.packet!.length).toBeLessThan(PACKET_BUDGET_CHARS)
    expect(w.packet).toContain('Since the bookmark')
    expect(w.packet).toContain('To leave a chapter summary')
    // No cut: a cut packet ends with the cut marker, and the last line is the
    // briefs' one line (asserted above).
    expect(w.packet).toContain('plan: wire the login form')
    expect(w.packet).toContain('at: CSRF test failing in login.test')
  })

  reg.define(/^the packet names every one of the (3) subagents not yet ended$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(w.notYetEnded).toHaveLength(Number(n))
    for (const id of w.notYetEnded!) expect(w.packet).toContain(id)
    expect(w.packet).toMatch(/3 not yet ended/)
    // step-lint: allow unearned-absence -- the needle is the composer's own overflow phrase (src/packet-runs.ts), which tests/packet-runs.test.ts finds in a packet whose names gave way
    expect(w.packet).not.toContain('counted and not named')
  })
}
