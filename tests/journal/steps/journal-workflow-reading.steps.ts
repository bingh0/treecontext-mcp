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
import { openCaptureWorld, drainStaging, rawJournal, runHook, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { mcpOver, parseTool } from '../world.js'
import { buildClearPacket, PACKET_BUDGET_CHARS } from '../../../src/checkpoints.js'
import { briefsForPacket } from '../../../src/brief-policy.js'
import { launchesOf } from './journal-workflow-briefs.steps.js'
import { openRunsOf, composeRunsSection } from '../../../src/packet-runs.js'
import { type WorkflowOutageWorld, fire as outageFire, lockWrites, unlock, drain, gapsOfLane, wiredLines } from './journal-workflow-outage.steps.js'

export interface WorkflowReadingWorld extends CaptureWorld {
  /** The recorded run the scenario's "r7" stands for. */
  run?: string
  label?: string
  events?: Array<Record<string, unknown>>
  resultAt?: number
  /** The session the result arrived in, and the launch's session. */
  resultSession?: string
  launchSession?: string
  /** The session the main agent's note is written in when it is not the
   *  launch's, and the rest of the recording replayed after the note. */
  noteSession?: string
  afterNote?: () => Promise<void>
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
  /** D567's rows: the run of the Given, its subagents and how many of them
   *  were briefed, and the briefed subagents' own final messages. */
  handoffRun?: { subagents: number; briefed: number }
  briefedSummaries?: string[]
  /** The summary rows the journal holds of the run of 8 (D568, D589). */
  summaries?: string[]
  /** The moment of the last call a Given replayed (unix seconds). */
  lastCallAt?: number
  /** D539's packet: the packet the real /clear handed the new session, and
   *  the subagents the recording had started and not stopped before it. */
  packet?: string
  notYetEnded?: string[]
  oldestBriefDays?: number
  /** Unit 14: the last search reply, the scenario's agent names for the
   *  recorded ids, another run of the store, and the lanes with no summary
   *  the Given put there. */
  searchReply?: Record<string, unknown>
  agents?: Record<string, string>
  otherRun?: string
  lanesWithout?: string[]
  /** D642's row: the moment the run opened (the test's clock) and the first recorded line not yet fired. */
  openedAt?: number
  /** D554's note, written when the lanes of its scenario are in. */
  pendingNote?: string
  nextLine?: number
}

/** A label as the read gives it: quoted, cut, marked as the client's. */
interface ClientLabel { text: string; mark: string }

/** The shape of a read's `run_read` section, as the steps read it. */
export interface RunReadOf {
  facts: { run: string; label: ClientLabel | null; state: string; launched: string; last_heard?: string }
  counts: Record<string, number>
  counts_of: string
  workers: { count: number; tree: unknown[] }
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

  reg.define(/^the workflow run "r7" of (1) subagents and (0) workers: (1) ended with a summary and (0) ended without a stop event, (0) of the (1) having worked under a brief of the run "login-rework"$/, async (w: WorkflowReadingWorld, subagents: unknown, workers: unknown, summarized: unknown, nostop: unknown, briefed: unknown, _of: unknown) => {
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

  reg.define(/^the agent sees each of the (0) that worked under a brief named with the run "login-rework"$/, (w: WorkflowReadingWorld, briefed: unknown) => {
    expect(runReadOf(w).under_a_brief).toHaveLength(Number(briefed))
  })

  reg.define(/^the agent sees each of the (0) workers under the subagent that started it$/, (w: WorkflowReadingWorld, workers: unknown) => {
    // The recording holds none (the Given); the read counts none and lists
    // none under any subagent, never one it could not know.
    const rr = runReadOf(w)
    expect(rr.counts['workers']).toBe(Number(workers))
    expect(rr.workers.count).toBe(Number(workers))
    expect(rr.workers.tree).toEqual([])
  })

  // ── D573, row 1|1: the same recording ─────────────────────────────

  reg.define(/^the developer launched a workflow of (1) subagent, and the client's recorded events carried (1) subagent start event for the run "r7"$/, async (w: WorkflowReadingWorld, launched: unknown, seen: unknown) => {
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

  reg.define(/^the agent that reads the run sees (1) subagent, and the read says the count is of the subagents the journal saw start$/, (w: WorkflowReadingWorld, seen: unknown) => {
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
    // The chapter summary is the agent's own note, written through the
    // library with the metadata the protocol gives one (`next_session`, no
    // `kind`): an extra `kind` hid a chapter the left-out term read as NULL.
    await w.store!.insert(CHAPTER, { metadata: { next_session: true } })
    const events = await replayWith(w, '2.1.327', 'agent-tool-background-return.ndjson')
    const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === 'general-purpose')
    expect(stop, 'the recording holds a general-purpose subagent').toBeDefined()
    expect(stop!['last_assistant_message']).toBe(AGENT_TOOL_SUMMARY)
    expect(rawJournal(w).filter((n) => n.metadata['kind'] === 'subagent-summary').map((n) => n.content)).toContain(AGENT_TOOL_SUMMARY)
  })

  // D567 outline, row 2 (1 run, 2 subagents, both briefed): the third launch
  // of workflow-reviewers-one-then-one-then-two (2.1.330, wreviewthree): 2
  // reviewers, each ending with a final message, under the brief the main
  // agent wrote (the harness's here: the recorded brief was the probe
  // machine's server's). Only the session's start and that launch are
  // replayed, so the store holds the one run.
  reg.define(/^(1) workflow runs with (1|2) subagents between them, each with a summary, (0|2) of which worked under a brief$/, async (w: WorkflowReadingWorld, runs: unknown, subagents: unknown, briefed: unknown) => {
    const n = Number(subagents)
    expect([n, Number(briefed)], 'the sizes a recording holds').toSatisfy((x: number[]) => (x[0] === 1 && x[1] === 0) || (x[0] === 2 && x[1] === 2))
    let events: Array<Record<string, unknown>>
    if (Number(briefed) === 0) {
      events = await replayWith(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    } else {
      events = recordedSession('2.1.330', 'workflow-reviewers-one-then-one-then-two.ndjson')
      const { head, launches } = launchesOf(events)
      const launch = launches[2]!
      expect(launch.reviewers).toHaveLength(2)
      expect(launch.defaults).toHaveLength(0)
      const now = Date.now() / 1000
      await w.store!.openRun({ run: 'login-rework', by: 'harness', at: now - 86_400 })
      await w.store!.writeBrief('Review the one small item you are given and checkpoint what you found.', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness', at: now - 86_400 })
      clientRunFilesBeside(w, '2.1.330', 'workflow-reviewers-one-then-one-then-two.ndjson')
      replayRecordedSession(w, events, { lines: (l) => l < head || (l >= launch.from && l <= launch.to) })
      await drainStaging(w)
      w.briefedSummaries = events.slice(launch.from, launch.to + 1).filter((e) => e['hook_event_name'] === 'SubagentStop' && launch.reviewers.includes(String(e['agent_id']))).map((e) => String(e['last_assistant_message']))
      expect(w.briefedSummaries).toHaveLength(n)
      events = events.slice(launch.from, launch.to + 1)
    }
    const launches = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
    expect(launches).toHaveLength(Number(runs))
    // A workflow subagent has a type; the client's own helper agents (a prompt
    // suggestion) stop with none and are no subagent of the run.
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] !== '' && e['agent_type'] !== undefined && e['last_assistant_message'] !== '')).toHaveLength(n)
    w.run = launches[0]!.run
    w.label = launches[0]!.label!
    w.handoffRun = { subagents: n, briefed: Number(briefed) }
    if (Number(briefed) === 0) noBrief(w)
  })

  reg.define(/^A exports a handoff without choosing a form$/, async (w: WorkflowReadingWorld) => {
    await exportTo(w, 'handoff', {})
  })

  reg.define(/^the file A commits holds the chapter summary, the general-purpose subagent's summary and the (0|2) briefed subagents' summaries$/, (w: WorkflowReadingWorld, briefed: unknown) => {
    expect(Number(briefed)).toBe(w.handoffRun!.briefed)
    const contents = nodesOf(w, 'handoff').map((n) => n.content)
    expect(contents).toContain(CHAPTER)
    expect(contents).toContain(AGENT_TOOL_SUMMARY)
    // The summaries the file holds are the general-purpose subagent's and
    // exactly the briefed subagents' (the recorded final messages); the
    // workflow subagent's "one" of the unbriefed row is not there.
    expect(nodesOf(w, 'handoff').filter((n) => n.metadata['kind'] === 'subagent-summary').map((n) => n.content).sort())
      .toEqual([AGENT_TOOL_SUMMARY, ...(w.briefedSummaries ?? [])].sort())
  })

  reg.define(/^the file A commits holds (1) run lines, each with the run's id, its label when known, when it ran and its counts$/, (w: WorkflowReadingWorld, runs: unknown) => {
    const head = JSON.parse(fileOf(w, 'handoff')) as { workflow_runs: Array<{ run: string; label?: { text: string }; opened_at?: string; counts: Record<string, number> }> }
    expect(head.workflow_runs).toHaveLength(Number(runs))
    const line = head.workflow_runs[0]!
    expect(line.run).toBe(w.run)
    expect(line.label?.text).toBe(`"${w.label!}"`)
    expect(line.opened_at).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(line.counts).toMatchObject({ subagents: w.handoffRun!.subagents, ended_with_a_summary: w.handoffRun!.subagents, under_a_brief: w.handoffRun!.briefed })
  })

  reg.define(/^the tool's reply says (0|1) workflow subagents' summaries were left out and how to export a run$/, (w: WorkflowReadingWorld, left: unknown) => {
    // The subagents the file does not hold the summary of: those not under a brief.
    expect(Number(left)).toBe(w.handoffRun!.subagents - w.handoffRun!.briefed)
    expect(w.replies!['handoff']!['workflow_summaries']).toBe(
      `${String(left)} workflow subagent${Number(left) === 1 ? "'s summary was" : "s' summaries were"} left out of this handoff: a workflow subagent's summary can quote whatever the subagent saw. `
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

  // ── D568, D589: the run of 8 subagents (workflow-subagent-endings, 2.1.327) ──
  // 8 subagents started; 6 stopped with a summary, 2 of those with a
  // structured reply (a StructuredOutput call, no final message: the
  // summary row holds the reply's JSON); the other 2 never stopped (one
  // type-limited, one refused by the client). None under a brief.
  const STRUCTURED_REPLIES = ['{"answer":"x"}', '{"answer":"y"}']
  const EIGHT = async (w: WorkflowReadingWorld, sizes: unknown[]): Promise<string[]> => {
    expect(sizes.map(Number)).toEqual([8, 6, 2])
    await endingsOf(w)
    const events = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStart')).toHaveLength(8)
    const stops = events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === 'workflow-subagent')
    expect(stops).toHaveLength(6)
    expect(stops.filter((e) => e['last_assistant_message'] === undefined)).toHaveLength(2)
    // The journal holds the 6 summaries, the two structured replies among them.
    const held = rawJournal(w).filter((n) => n.metadata['kind'] === 'subagent-summary').map((n) => n.content)
    expect(held).toHaveLength(6)
    expect(held).toEqual(expect.arrayContaining(STRUCTURED_REPLIES))
    return held
  }

  reg.define(/^developer A's store holding the workflow run "r7" of (8) subagents, (6) of them ending with a summary, (2) of those a structured reply, none under a brief$/, async (w: WorkflowReadingWorld, ...sizes: unknown[]) => {
    w.summaries = await EIGHT(w, sizes)
  })

  reg.define(/^the file A commits holds neither of the (2) structured replies, and the tool's reply says (6) were left out$/, (w: WorkflowReadingWorld, structured: unknown, left: unknown) => {
    expect(Number(structured)).toBe(STRUCTURED_REPLIES.length)
    const contents = nodesOf(w, 'handoff').map((n) => n.content)
    for (const reply of STRUCTURED_REPLIES) {
      expect(contents).not.toContain(reply)
      expect(fileOf(w, 'handoff')).not.toContain(reply)
    }
    // Nor any other of the 6 summaries: each was held, none is in the file.
    expect(contents.filter((c) => w.summaries!.includes(c))).toEqual([])
    const file = JSON.parse(fileOf(w, 'handoff')) as { workflow_summaries_left_out: { count: number } }
    expect(file.workflow_summaries_left_out.count).toBe(Number(left))
    expect(w.replies!['handoff']!['workflow_summaries']).toBe(
      "6 workflow subagents' summaries were left out of this handoff: a workflow subagent's summary can quote whatever the subagent saw. "
      + "Export one run with treecontext_export and run set to its id (the file holds each subagent's summary), or read a run in the conversation the same way without a path.")
  })

  reg.define(/^the workflow run "r7" of (8) subagents, (6) with a summary, (2) of those structured replies$/, async (w: WorkflowReadingWorld, ...sizes: unknown[]) => {
    w.summaries = await EIGHT(w, sizes)
  })

  reg.define(/^an agent exports the run "r7" in its default form through the tools$/, async (w: WorkflowReadingWorld) => {
    await exportTo(w, 'run', { run: w.run! })
  })

  reg.define(/^the file written holds each of the (6) subagents' summaries, as any run's default export does$/, (w: WorkflowReadingWorld, n: unknown) => {
    const held = nodesOf(w, 'run').filter((x) => x.metadata['kind'] === 'subagent-summary').map((x) => x.content)
    expect(held).toHaveLength(Number(n))
    expect([...held].sort()).toEqual([...w.summaries!].sort())
    expect(held).toEqual(expect.arrayContaining(STRUCTURED_REPLIES))
  })

  reg.define(/^the tool's reply says the file holds (6) subagents' summaries, written by the subagents and not for a reader, and that they can quote whatever those subagents saw$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(w.replies!['run']!['workflow_replies']).toBe(
      `This file holds ${String(n)} subagents' summaries, written by the subagents and not for a reader, and they can quote whatever those subagents saw: read them before the file is committed.`)
  })

  reg.define(/^the file is written on that one call and the tool's reply asks no acknowledgement$/, (w: WorkflowReadingWorld) => {
    const reply = w.replies!['run']!
    expect(reply['file']).toBe('handoffs/run.json')
    expect(existsSync(join(projectOf(w), 'handoffs', 'run.json'))).toBe(true)
    expect(reply['warning']).toBeUndefined()
    expect(reply['written']).toBeUndefined()
    expect(reply['message']).toMatch(/^Wrote \d+ entries of the run .* to handoffs\/run\.json\.$/)
  })

  // ── a read of an open run (terminal-clear-with-subagents-running, 2.1.330) ──
  // A workflow of 3 launched, one subagent ending, then /clear while 2 are
  // inside `sh pause.sh`; in the new session the slow subagent "adf8..."
  // ("agent-a09" here) makes its last tool call and the replay stops there,
  // before its stop: the run is open, the client's list (the new session's
  // first Stop) names it running, and the subagent sent no stop. The moments
  // are the test's own, set through the hook clock, one minute apart in
  // each stage so that only the subagent's call can say the run's last
  // moment: the launch and the first stage 10:00, the new session 10:10,
  // the call 10:20.
  const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
  const A09 = 'adf8835b20cee5ad4'
  const stageOf = (): number => {
    const d = new Date(Date.now() - 86_400_000)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10, 0, 0).getTime() / 1000
  }
  reg.define(/^the workflow run "r7" still open after a \/clear, the client listing it as running, its subagent "agent-a09" having sent no stop and the journal last hearing from it at its last tool call after the \/clear$/, async (w: WorkflowReadingWorld) => {
    const file = 'terminal-clear-with-subagents-running.ndjson'
    const events = recordedSession('2.1.330', file)
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    const newList = events.findIndex((e, i) => i > clearAt && e['hook_event_name'] === 'Stop')
    // The new session's first list names the workflow, running.
    expect((events[newList]!['background_tasks'] as Array<Record<string, unknown>>).find((t) => t['id'] === launch.taskId)).toMatchObject({ type: 'workflow', status: 'running' })
    // The subagent's last tool call after the /clear, and no stop of its own before it.
    const lastCall = events.map((e, i) => (i > clearAt && e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === A09 ? i : -1)).reduce((a, b) => Math.max(a, b), -1)
    expect(lastCall).toBeGreaterThan(newList)
    expect(events.findIndex((e, i) => i <= lastCall && e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === A09)).toBe(-1)
    expect(events.findIndex((e, i) => i > lastCall && e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === A09), 'the recording goes on to its stop').toBeGreaterThan(lastCall)
    Object.assign(w, { run: launch.run, label: launch.label, events })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.330', file)
    const t0 = stageOf()
    const at = (line: number): number => (line <= clearAt ? t0 : line < lastCall ? t0 + 600 : t0 + 1200)
    for (let line = 0; line <= lastCall; line++) {
      replayRecordedSession(w, events, { lines: (l) => l === line, env: { NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at(line)), TC_HOOK_CLOCK_FROZEN: '1' } })
    }
    await drainStaging(w)
    w.lastCallAt = t0 + 1200
  })

  reg.define(/^the agent that reads the run sees "agent-a09" as "not yet ended", never "running", and the run last heard from at that call's moment$/, (w: WorkflowReadingWorld) => {
    const rr = runReadOf(w)
    expect(rr.facts.state).toBe('open')
    const named = rr.named.find((n) => n.agent_id === A09)
    expect(named, 'the read names the subagent').toBeDefined()
    expect(named!.outcome).toBe('not yet ended')
    // The client's word for the run was "running": the subagent's entry
    // takes none of it.
    // step-lint: allow unearned-absence -- the Given reads the client's list from the recording and finds the run "running" in it
    expect(JSON.stringify(named)).not.toMatch(/running/i)
    const d = new Date(w.lastCallAt! * 1000)
    const p2 = (n: number): string => String(n).padStart(2, '0')
    expect(rr.facts.last_heard).toBe(`${String(d.getFullYear())}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`)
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
    // The recording's own /clear: its SessionEnd and the SessionStart after it
    // (lines 26 and 27 of terminal-clear-stop-restart, 27 and 28 of
    // terminal-clear-with-subagents-running).
    const end = w.events!.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(w.events![end + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    const fired = replayRecordedSession(w, w.events!, { lines: (l) => l === end || l === end + 1 })
    const start = fired.find((f) => f.line === end + 1)!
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

  // ── Unit 14: what a search returns (src/search-aside.ts, the query ──
  // tool in src/server/server.ts). Every store is recordings replayed
  // through the hooks; every search is a call to the real query tool over
  // the recorded session the scenario's agent is in (the server names the
  // session as Claude Code's connection would, ccSessionId), the caller
  // read from the registry the replay wrote (D240). The scenario's "r7",
  // "r3" and agent names stand for the recorded ones, kept in the world.
  const searchAs = async (w: WorkflowReadingWorld, session: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const client = await mcpOver(w, { ccSessionId: session })
    const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: args }))
    w.searchReply = reply
    return reply
  }
  const hitsOf = (w: WorkflowReadingWorld): Array<{ nodeId: string; content: string; metadata: Record<string, unknown> }> =>
    (w.searchReply!['results'] as Array<{ nodeId: string; content: string; metadata: Record<string, unknown> }>)
  const sessionOf = (events: Array<Record<string, unknown>>): string => String(events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
  const launchOfEvents = (events: Array<Record<string, unknown>>): { run: string; label: string | null } => {
    const l = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((x) => x !== null)!
    return { run: l.run, label: l.label }
  }
  /** The registry's live subagents of a session, read off the store file. */
  const liveOf = (w: WorkflowReadingWorld, session: string): string[] => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return (db.prepare("SELECT agent_id FROM session_registry WHERE session_id = ? AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL").all(session) as Array<{ agent_id: string }>).map((r) => r.agent_id)
    } finally { db.close() }
  }
  const mentions = (text: string, word: string): boolean => new RegExp(`(^|[^\\p{L}\\p{N}])${word}([^\\p{L}\\p{N}]|$)`, 'iu').test(text)

  // D545, asking by name: workflow-3-subagents-2-calls (2.1.328) as "r7",
  // replayed to the moment its third subagent is the one still running
  // ("agent-a05"), the others stopped ("agent-a06" is the first started);
  // workflow-1-subagent-1-call (2.1.328) as "r3", whose one subagent ran
  // `echo one`. Every lane's Bash call echoes, so each mentions "echo".
  reg.define(/^the workflow run "r7" of (3) default subagents, among them "agent-a05" and "agent-a06", whose lane mentions "echo"$/, async (w: WorkflowReadingWorld, n: unknown) => {
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(Number(n))
    for (const s of starts) expect(s['agent_type']).toBe('workflow-subagent')
    // The moment two have stopped and one runs: the last stop's line.
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' ? [i] : []))
    const until = stops[stops.length - 1]!
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l < until })
    await drainStaging(w)
    const session = sessionOf(events)
    const live = liveOf(w, session)
    expect(live).toEqual([String(events[until]!['agent_id'])])
    const a06 = String(starts[0]!['agent_id'])
    expect(a06).not.toBe(live[0])
    const a06Rows = rawJournal(w).filter((r) => r.metadata['_writer_agent_id'] === a06 && r.metadata['tool_name'] === 'Bash')
    expect(a06Rows.some((r) => mentions(r.content, 'echo'))).toBe(true)
    Object.assign(w, { run: launchOfEvents(events).run, launchSession: session, agents: { 'agent-a05': live[0]!, 'agent-a06': a06 } })
  })

  reg.define(/^an earlier workflow run "r3" whose default subagent's lane mentions "echo"$/, async (w: WorkflowReadingWorld) => {
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    replayRecordedSession(w, events)
    await drainStaging(w)
    const r3 = launchOfEvents(events).run
    expect(r3).not.toBe(w.run)
    const lane = rawJournal(w).filter((r) => r.metadata['_writer_run'] === r3 && r.metadata['tool_name'] === 'Bash')
    expect(lane.some((r) => mentions(r.content, 'echo'))).toBe(true)
    w.otherRun = r3
  })

  reg.define(/^"agent-a05" searches "echo" asking for its run "r7" by name$/, async (w: WorkflowReadingWorld) => {
    // The search is made in the session while "agent-a05" is its one
    // running subagent; what it names is the run.
    expect(liveOf(w, w.launchSession!)).toEqual([w.agents!['agent-a05']])
    await searchAs(w, w.launchSession!, { query: 'echo', run: w.run!, top_k: 20 })
    expect(w.searchReply!['scope']).toMatchObject({ run: w.run })
  })

  reg.define(/^the reply "agent-a05" receives carries the row of "agent-a06" that mentions "echo"$/, (w: WorkflowReadingWorld) => {
    expect(hitsOf(w).some((h) => h.metadata['_writer_agent_id'] === w.agents!['agent-a06'] && mentions(h.content, 'echo'))).toBe(true)
  })

  reg.define(/^"agent-a05" searches "echo" asking for the whole store by name$/, async (w: WorkflowReadingWorld) => {
    await searchAs(w, w.launchSession!, { query: 'echo', scope: 'all', top_k: 20 })
  })

  reg.define(/^the reply "agent-a05" receives carries the row of the run "r3" that mentions "echo"$/, (w: WorkflowReadingWorld) => {
    expect(hitsOf(w).some((h) => h.metadata['_writer_run'] === w.otherRun && mentions(h.content, 'echo'))).toBe(true)
  })

  // D552: workflow-subagent-endings (2.1.327), finished. Its "neutral-1"
  // subagent ran `echo "visible: ..."`, the only row of the store with the
  // word; the scenario calls that lane "agent-a17".
  reg.define(/^the finished workflow run "r7" whose subagent "agent-a17" holds the only match for "visible", in a tool call's output$/, async (w: WorkflowReadingWorld) => {
    const events = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    replayRecordedSession(w, events)
    await drainStaging(w)
    const holding = rawJournal(w).filter((r) => mentions(r.content, 'visible'))
    expect(holding).toHaveLength(1)
    expect(holding[0]!.metadata['tool_name']).toBe('Bash')
    expect(holding[0]!.content.slice(holding[0]!.content.indexOf('\nOutput:\n'))).toMatch(/visible/)
    const session = sessionOf(events)
    // Finished: its result arrived and no subagent of it runs.
    expect(liveOf(w, session)).toEqual([])
    Object.assign(w, { run: launchOfEvents(events).run, launchSession: session, agents: { 'agent-a17': String(holding[0]!.metadata['_writer_agent_id']) } })
  })

  // D551 at the recorded run of 3 (read list 2, D800, D834):
  // workflow-3-subagents-2-calls (2.1.328), finished. Only its second
  // subagent ran `echo second2`; no final message holds the word, and the
  // launch's script builds it from parts ("second' + i"), so no row of the
  // main agent's spells it.
  reg.define(/^the finished workflow run "r7" of (3) subagents in which (1) subagent lane holds a tool call whose output mentions "second2"$/, async (w: WorkflowReadingWorld, n: unknown, lanes: unknown) => {
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    expect(starts).toHaveLength(Number(n))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    replayRecordedSession(w, events)
    await drainStaging(w)
    const holding = rawJournal(w).filter((r) => mentions(r.content, 'second2'))
    expect(holding.length).toBeGreaterThan(0)
    const holders = [...new Set(holding.map((r) => String(r.metadata['_writer_agent_id'])))]
    expect(holders).toHaveLength(Number(lanes))
    expect(holders[0]).toBe(starts[1])
    expect(holding.some((r) => r.metadata['tool_name'] === 'Bash' && r.content.slice(r.content.indexOf('\nOutput:\n')).includes('second2'))).toBe(true)
    const session = sessionOf(events)
    expect(liveOf(w, session)).toEqual([])
    Object.assign(w, { run: launchOfEvents(events).run, launchSession: session, agents: { 'the lane': holders[0]! } })
  })

  // D551, the main agent's own rows, the summaries and the trail beyond
  // (D693, fx10): the same recording as a run of 3. The note is the main
  // agent's, written through the tools after the run finished with its
  // PostToolUse echo fired, as the count line's note is; "agent-a01" is the
  // first subagent (summary "done1"), "agent-a17" the second, labeled "a2" by
  // the client's run record, the only lane whose call output holds "second2".
  reg.define(/^the finished workflow run "r7" of (3) subagents$/, async (w: WorkflowReadingWorld, n: unknown) => {
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    expect(starts).toHaveLength(Number(n))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    replayRecordedSession(w, events)
    await drainStaging(w)
    const session = sessionOf(events)
    expect(liveOf(w, session)).toEqual([])
    Object.assign(w, { run: launchOfEvents(events).run, launchSession: session, agents: { 'agent-a01': starts[0]!, 'agent-a17': starts[1]! } })
  })

  reg.define(/^the main agent's note "(done1 seen in staging)" and the subagent "agent-a01"'s summary "(done1)"$/, async (w: WorkflowReadingWorld, note: unknown, summary: unknown) => {
    const session = w.launchSession!
    const client = await mcpOver(w, { ccSessionId: session })
    const input = { content: String(note) }
    const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
    const r = parseTool(res)
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    runHook(w, 'post-tool-use', {
      session_id: session, transcript_path: join(w.proj!, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
      tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content,
    })
    await drainStaging(w)
    const rows = rawJournal(w)
    const noteRow = rows.find((n) => n.nodeId === r['node_id'])!
    expect(noteRow.metadata['_writer_src']).toBe('echo')
    expect(noteRow.metadata['_writer_agent_id']).toBeUndefined()
    const sum = rows.filter((n) => n.metadata['kind'] === 'subagent-summary' && n.metadata['_writer_agent_id'] === w.agents!['agent-a01'])
    expect(sum.map((n) => n.content)).toEqual([String(summary)])
    w.otherRun = String(r['node_id'])
  })

  reg.define(/^the subagent "agent-a17" labeled "(a2)", whose tool call's output holds the only match for "(second2)" in a subagent's trail$/, (w: WorkflowReadingWorld, label: unknown, word: unknown) => {
    const holding = rawJournal(w).filter((r) => mentions(r.content, String(word)))
    expect([...new Set(holding.map((r) => String(r.metadata['_writer_agent_id'])))]).toEqual([w.agents!['agent-a17']])
    expect(holding.some((r) => r.metadata['tool_name'] === 'Bash' && r.content.slice(r.content.indexOf('\nOutput:\n')).includes(String(word)))).toBe(true)
    // The client's run record gives the lane its label.
    const rec = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    expect(rec.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))[1]).toBe(w.agents!['agent-a17'])
    w.lanesWithout = [String(label)]
  })

  reg.define(/^the main agent searches "(done1 second2)" without asking for the whole store$/, async (w: WorkflowReadingWorld, words: unknown) => {
    await searchAs(w, w.launchSession!, { query: String(words) })
    expect(w.searchReply!['scope']).toMatchObject({ lane: 'main' })
  })

  reg.define(/^the main agent's search reply returns the note and the summary as hits$/, (w: WorkflowReadingWorld) => {
    const hits = hitsOf(w)
    expect(hits.find((h) => h.nodeId === w.otherRun)?.content).toBe('done1 seen in staging')
    expect(hits.find((h) => h.metadata['kind'] === 'subagent-summary')).toMatchObject({ content: 'done1', metadata: { _writer_agent_id: w.agents!['agent-a01'] } })
  })

  reg.define(/^the main agent's search reply returns no tool call of "agent-a17" as a hit$/, (w: WorkflowReadingWorld) => {
    const hits = hitsOf(w)
    expect(hits.length, 'the reply returns its hits').toBeGreaterThan(0)
    expect(hits.filter((h) => h.metadata['_writer_agent_id'] === w.agents!['agent-a17'])).toEqual([])
  })

  reg.define(/^the main agent's search reply names "agent-a17" with "(a2)", the way to search that one lane and the way to read the run "r7"$/, (w: WorkflowReadingWorld, label: unknown) => {
    // No lane holds more of the two words than the note and the summary do:
    // "second2" is the word no hit holds, and its best entry lies in that lane.
    expect(w.searchReply!['trails']).toBeUndefined()
    const named = w.searchReply!['words_no_hit_holds'] as Array<Record<string, unknown>>
    expect(named).toHaveLength(1)
    expect(named[0]).toMatchObject({
      words: ['second2'], lies: 'in a trail, which this search does not return', agent_id: w.agents!['agent-a17'],
      label: { text: `"${String(label)}"` }, run: w.run, read_run: `treecontext_export with run "${w.run!}"`,
      search_lane: `treecontext_query with scope "all" and metadata_filter {"_writer_agent_id":"${w.agents!['agent-a17']!}"}`,
    })
    expect(rawJournal(w).find((n) => n.nodeId === named[0]!['best_entry'])!.metadata['_writer_agent_id']).toBe(w.agents!['agent-a17'])
  })

  reg.define(/^no summary and no row of the main agent's mentions it$/, (w: WorkflowReadingWorld) => {
    const holding = rawJournal(w).filter((r) => mentions(r.content, 'second2'))
    expect(holding.filter((r) => r.metadata['kind'] === 'subagent-summary')).toEqual([])
    expect(holding.filter((r) => typeof r.metadata['_writer_agent_id'] !== 'string')).toEqual([])
  })

  reg.define(/^the main agent's search reply returns no hit of its own$/, (w: WorkflowReadingWorld) => {
    expect(hitsOf(w)).toEqual([])
  })

  reg.define(/^the main agent's search reply leaves breadcrumbs naming the run "r7" and the (1) lane that holds a match, by its id and its label when known$/, (w: WorkflowReadingWorld, n: unknown) => {
    const trails = w.searchReply!['trails'] as { lanes: Array<Record<string, unknown>> } | undefined
    expect(trails, 'the reply names no lane').toBeDefined()
    expect(trails!.lanes).toHaveLength(Number(n))
    expect(trails!.lanes[0]).toMatchObject({ run: w.run, agent_id: w.agents!['the lane'], label: { text: '"a2"' } })
  })

  reg.define(/^the main agent searches "(visible|CSRF token mismatch|second2)" without asking for the whole store$/, async (w: WorkflowReadingWorld, words: unknown) => {
    await searchAs(w, w.launchSession!, { query: String(words) })
    // The session's own agent, read so (no subagent of it runs): its lane.
    expect(w.searchReply!['scope']).toMatchObject({ lane: 'main' })
  })

  reg.define(/^the main agent's search reply names the lane "agent-a17" of the run "r7", and says that its best entry holds (1) of the (1) word searched for$/, (w: WorkflowReadingWorld, held: unknown, of: unknown) => {
    expect(hitsOf(w)).toEqual([])
    const trails = w.searchReply!['trails'] as { lanes: Array<Record<string, unknown>> } | undefined
    expect(trails, 'the reply names no lane').toBeDefined()
    expect(trails!.lanes).toHaveLength(1)
    expect(trails!.lanes[0]).toMatchObject({ run: w.run, agent_id: w.agents!['agent-a17'], holds: `${String(held)} of the ${String(of)} word` })
    expect(rawJournal(w).find((n) => n.nodeId === trails!.lanes[0]!['best_entry'])!.metadata['_writer_agent_id']).toBe(w.agents!['agent-a17'])
  })

  // D551, no match anywhere: workflow-1-subagent-1-call (2.1.328), in
  // which no row holds any of the three words.
  reg.define(/^a store in which no row holds "CSRF token mismatch"$/, async (w: WorkflowReadingWorld) => {
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    replayRecordedSession(w, events)
    await drainStaging(w)
    const rows = rawJournal(w)
    expect(rows.length).toBeGreaterThan(0)
    // A search's words match any of them (D554), so none of the three is held.
    for (const word of ['CSRF', 'token', 'mismatch']) expect(rows.filter((r) => mentions(r.content, word))).toEqual([])
    w.launchSession = sessionOf(events)
  })

  reg.define(/^the main agent's search reply says no match lies anywhere in the store$/, (w: WorkflowReadingWorld) => {
    expect(hitsOf(w)).toEqual([])
    expect(w.searchReply!['trails']).toBeUndefined()
    expect(w.searchReply!['nothing_matched']).toBe("Nothing matched anywhere in the store: not in this lane's rows, not in any subagent's trail, not in any other lane.")
  })

  // D556, D631, D662: the count line, rows 0|0 and 3|3. The lanes that
  // have one: workflow-1-subagent-1-call (2.1.328, one subagent ending
  // with its reply), the session the main agent searches from when none
  // lacks one. The 3 not yet ended: terminal-clear-stop-restart (2.1.327)
  // up to the continuing session's first reply, its 3 workflow subagents
  // started before the /clear and none stopped, carried across it by the
  // client's own link (D489, D966); the main agent searches from the
  // continuing session, whose chain holds them. A killed session's lanes
  // linked by hand to another recording's session are a state the client
  // cannot make: a killed session sends no /clear. The recording is
  // replayed up to its workflow's launch here and the rest after the main
  // agent's note (the next step), so the note is written before any
  // subagent is live and is the main agent's beyond doubt (D240).
  reg.define(/^a session whose chain holds (0|3) subagent lanes that have no summary, (?:(0|3) of them|all (3)) not yet ended(?:, among lanes that have one)?$/, async (w: WorkflowReadingWorld, without: unknown, live1: unknown, live2: unknown) => {
    expect(without).toBe(live1 ?? live2)
    await openCaptureWorld(w)
    const done = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    replayRecordedSession(w, done)
    w.launchSession = sessionOf(done)
    const withSummary = done.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    w.lanesWithout = []
    if (Number(without) > 0) {
      const cleared = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
      const clear = cleared.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
      const firstStop = cleared.findIndex((e, i) => i > clear && e['hook_event_name'] === 'Stop' && !e['agent_id'])
      clientRunFilesBeside(w, '2.1.327', 'terminal-clear-stop-restart.ndjson')
      const launch = cleared.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Workflow')
      expect(launch).toBeLessThan(clear)
      replayRecordedSession(w, cleared, { lines: (l) => l < launch })
      w.lanesWithout = cleared.slice(0, clear).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
      expect(cleared.slice(0, firstStop + 1).filter((e) => e['hook_event_name'] === 'SubagentStop' && w.lanesWithout!.includes(String(e['agent_id'])))).toHaveLength(0)
      w.noteSession = String(cleared[0]!['session_id'])
      w.launchSession = String(cleared[clear]!['session_id'])
      w.afterNote = async () => {
        replayRecordedSession(w, cleared, { lines: (l) => l >= launch && l <= firstStop })
        await drainStaging(w)
        expect(liveOf(w, w.noteSession!)).toEqual(expect.arrayContaining(w.lanesWithout!))
        // The client's /clear carried them: the continuing session holds them.
        const db = new DatabaseSync(w.dbPath!, { readOnly: true })
        try {
          expect((db.prepare("SELECT agent_id FROM session_registry WHERE carried_by = ? AND agent_id != '' ORDER BY agent_id").all(w.launchSession!) as Array<{ agent_id: string }>).map((x) => x.agent_id)).toEqual([...w.lanesWithout!].sort())
        } finally { db.close() }
      }
    }
    await drainStaging(w)
    expect(w.lanesWithout).toHaveLength(Number(without))
    expect(withSummary).toHaveLength(1)
    expect(rawJournal(w).filter((r) => r.metadata['kind'] === 'subagent-summary').map((r) => r.metadata['_writer_agent_id'])).toEqual(withSummary)
    // A scenario that names the main agent's note before the lanes (D554's):
    // it is written here, where the note step of the count line writes its own.
    if (w.pendingNote !== undefined) await writeMainNote(w, w.pendingNote)
  })

  // The note is the main agent's as the journal settles it: written through
  // the tools, in the session that later launches the workflow (3|3) or
  // the one that ran it (0|0), with no subagent live, and its PostToolUse
  // echo fired as Claude Code fires it, with no agent fields, then drained.
  const writeMainNote = async (w: WorkflowReadingWorld, text: string): Promise<void> => {
    const session = w.noteSession ?? w.launchSession!
    const client = await mcpOver(w, { ccSessionId: session })
    const input = { content: text }
    const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
    const r = parseTool(res)
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    runHook(w, 'post-tool-use', {
      session_id: session, transcript_path: join(w.proj!, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
      tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content,
    })
    await drainStaging(w)
    // The echo's own capture records the call; it is not a note.
    const notes = rawJournal(w).filter((n) => n.content === text && n.metadata['tool_name'] !== 'mcp__treecontext__treecontext_insert')
    expect(notes.map((n) => n.content)).toEqual([text])
    expect(notes[0]!.nodeId).toBe(r['node_id'])
    expect(notes[0]!.metadata['_writer_agent_id']).toBeUndefined()
    expect(notes[0]!.metadata['_writer_src']).toBe('echo')
    await w.afterNote?.()
  }

  reg.define(/^the main agent's own note "login form wired" is the only row in the store that mentions "login"$/, async (w: WorkflowReadingWorld) => {
    expect(rawJournal(w).filter((r) => mentions(r.content, 'login'))).toEqual([])
    await writeMainNote(w, 'login form wired')
    const notes = rawJournal(w).filter((n) => mentions(n.content, 'login') && n.metadata['tool_name'] !== 'mcp__treecontext__treecontext_insert')
    expect(notes.map((n) => n.content)).toEqual(['login form wired'])
  })

  reg.define(/^the main agent makes an ordinary search for "login"$/, async (w: WorkflowReadingWorld) => {
    await searchAs(w, w.launchSession!, { query: 'login' })
    expect(w.searchReply!['scope']).toMatchObject({ lane: 'main' })
  })

  const COUNT_LINES: Record<string, string> = {
    "that no subagent lane of this session's chain lacks a summary, and nothing on how to list any": "No subagent lane of this session's chain lacks a summary.",
    "3 subagent lanes of this session's chain have no summary, 3 of them not yet ended, and how to list them, the list reaching the whole store":
      '3 subagent lanes of this session\'s chain have no summary, 3 of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.',
  }
  reg.define(/^the main agent's search reply ends with one line saying (that no subagent lane of this session's chain lacks a summary, and nothing on how to list any|3 subagent lanes of this session's chain have no summary, 3 of them not yet ended, and how to list them, the list reaching the whole store)$/, (w: WorkflowReadingWorld, saying: unknown) => {
    const keys = Object.keys(w.searchReply!)
    expect(keys.at(-1)).toBe('lanes_with_no_summary')
    expect(w.searchReply!['lanes_with_no_summary']).toBe(COUNT_LINES[String(saying)])
  })

  // D554 (fx10, D693): a search that misses everywhere. The record is the
  // main agent's own note; the 3 lanes are the count line's 3|3 row's (the
  // Given above). No recorded row holds "login" or "bug": searched first.
  reg.define(/^the record says "(CSRF token mismatch)" and the developer asks about "(the login bug)"$/, (w: WorkflowReadingWorld, record: unknown, _asked: unknown) => {
    // The world is opened by the next step; the note is written there, as the
    // main agent's, with no subagent live (D240).
    w.pendingNote = String(record)
  })

  reg.define(/^the main agent searches "(login bug)" and the search finds no match anywhere in the store$/, async (w: WorkflowReadingWorld, words: unknown) => {
    const rows = rawJournal(w)
    for (const word of String(words).split(' ')) expect(rows.filter((r) => mentions(r.content, word)), `no row holds "${word}"`).toEqual([])
    await searchAs(w, w.launchSession!, { query: String(words) })
    expect(hitsOf(w)).toEqual([])
  })

  reg.define(/^the main agent's search reply says plainly that nothing matched anywhere$/, (w: WorkflowReadingWorld) => {
    expect(w.searchReply!['nothing_matched']).toBe("Nothing matched anywhere in the store: not in this lane's rows, not in any subagent's trail, not in any other lane.")
  })

  reg.define(/^the main agent's search reply ends with the line counting (3) subagent lanes of this session's chain with no summary and (3) not yet ended$/, (w: WorkflowReadingWorld, without: unknown, live: unknown) => {
    expect(Object.keys(w.searchReply!).at(-1)).toBe('lanes_with_no_summary')
    expect(w.searchReply!['lanes_with_no_summary']).toBe(`${String(without)} subagent lanes of this session's chain have no summary, ${String(live)} of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.`)
    expect(w.lanesWithout).toHaveLength(Number(without))
  })

  reg.define(/^the main agent's search reply carries no list of runs or lanes to walk and no other words to search$/, (w: WorkflowReadingWorld) => {
    // What the reply is made of: the nothing-matched line, the scope and the
    // count line; a list of runs or lanes would be `trails` or `words_no_hit_holds`, other words
    // would be a suggestion beside them. (`fence` is the server's one word
    // that this reply opened the fence for nothing, D1623.)
    expect(Object.keys(w.searchReply!).sort()).toEqual(['fence', 'lanes_with_no_summary', 'nothing_matched', 'results', 'scope'].sort())
    expect(w.searchReply!['trails']).toBeUndefined()
    expect(w.lanesWithout!.every((id) => !JSON.stringify(w.searchReply).includes(id))).toBe(true)
  })

  reg.define(/^the main agent searches "(login bug CSRF token)"$/, async (w: WorkflowReadingWorld, words: unknown) => {
    await searchAs(w, w.launchSession!, { query: String(words) })
  })

  reg.define(/^the main agent's search reply returns the row that says "(CSRF token mismatch)"$/, (w: WorkflowReadingWorld, record: unknown) => {
    expect(hitsOf(w).map((h) => h.content)).toEqual([String(record)])
  })

  reg.define(/^the main agent's search reply names none of the (0|3) lanes$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(w.lanesWithout).toHaveLength(Number(n))
    const text = JSON.stringify(w.searchReply)
    for (const id of w.lanesWithout!) expect(text).not.toContain(id)
  })

  reg.define(/^the main agent's search reply returns the note "login form wired" as its (1) hit$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(hitsOf(w).map((h) => h.content)).toEqual(['login form wired'])
    expect(hitsOf(w)).toHaveLength(Number(n))
  })

  reg.define(/^the packet names every one of the (3) subagents not yet ended$/, (w: WorkflowReadingWorld, n: unknown) => {
    expect(w.notYetEnded).toHaveLength(Number(n))
    for (const id of w.notYetEnded!) expect(w.packet).toContain(id)
    expect(w.packet).toMatch(/3 not yet ended/)
    // step-lint: allow unearned-absence -- the needle is the composer's own overflow phrase (src/packet-runs.ts), which tests/packet-runs.test.ts finds in a packet whose names gave way
    expect(w.packet).not.toContain('counted and not named')
  })

  // ── D498/D642: when the run was opened, before this session's /clear ──
  // Step A of terminal-clear-stop-restart (2.1.327), the recording the /clear
  // row above replays, now with the moments the scenario names given to the
  // hooks through the hook clock (TC_HOOK_CLOCK_AT): the launch's result at
  // 14:02 yesterday, the /clear's end at 14:30, the notification's prompt at
  // 15:10. The clock is the test's (the hook receives the recorded payload
  // as it is); every other event of the recording is a second after the one
  // before it.
  // Frozen at the moment given (D1713), so the store holds it exactly.
  const clockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at), TC_HOOK_CLOCK_FROZEN: '1' })
  const yesterday = (h: number, m: number): number => {
    const d = new Date(Date.now() - 86_400_000)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0).getTime() / 1000
  }
  const fireAt = (w: WorkflowReadingWorld, line: number, at: number): ReturnType<typeof replayRecordedSession> =>
    replayRecordedSession(w, w.events!, { lines: (l) => l === line, env: clockAt(at) })

  reg.define(/^the workflow run "r7" opened at 14:02, and the developer typed \/clear at 14:30$/, async (w: WorkflowReadingWorld) => {
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    const clearAt = events.findIndex((e, i) => i > launchAt && e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(events[clearAt + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    Object.assign(w, { run: launch.run, label: launch.label, events, resultAt,
      launchSession: String(events[launchAt]!['session_id']), resultSession: String(events[resultAt]!['session_id']) })
    expect(w.resultSession).not.toBe(w.launchSession)
    await openCaptureWorld(w)
    const open = yesterday(14, 2)
    // the lines up to the launch's result: before it, one a second back from 14:02
    for (let i = 0; i <= launchAt; i++) fireAt(w, i, open - (launchAt - i))
    for (let i = launchAt + 1; i < clearAt; i++) fireAt(w, i, open + (i - launchAt))
    fireAt(w, clearAt, yesterday(14, 30))
    fireAt(w, clearAt + 1, yesterday(14, 30) + 1)
    w.openedAt = open
    w.nextLine = clearAt + 2
    await drainStaging(w)
  })

  reg.define(/^the workflow's result arrives at 15:10 in the session that began after the \/clear$/, (w: WorkflowReadingWorld) => {
    const at = yesterday(15, 10)
    const first = w.nextLine!
    // what the recording sends between the /clear and the result, a second apart from 14:31 on
    for (let i = first; i < w.resultAt!; i++) fireAt(w, i, yesterday(14, 31) + (i - first))
    const fired = fireAt(w, w.resultAt!, at)
    expect(fired[0]!.payload['session_id']).toBe(w.resultSession)
    w.beside = emittedBeside(fired, w.resultAt!)
  })

  reg.define(/^the new session's agent receives beside the result one line that gives 14:02 as the time the run "r7" was opened and says that this was before this session's \/clear$/, (w: WorkflowReadingWorld) => {
    const line = oneLineBeside(w)
    const opened = w.openedAt!
    const m = line.match(/, opened at (\d{4}-\d\d-\d\dT[\d:.]+Z) before this session's \/clear: /)
    expect(m, `the line names no moment of opening before the /clear: ${line}`).not.toBeNull()
    const at = new Date(m![1]!)
    // 14:02 local, to the minute, the moment the launch's result reached the hook
    expect([at.getHours(), at.getMinutes()]).toEqual([14, 2])
    expect(at.getTime() / 1000).toBe(opened)
  })

  // ── D573: what the journal saw of each subagent, with a capture gap ──
  // workflow-subagent-endings (2.1.327), 8 subagents. "agent-a22" is the
  // recording's subagent of the custom type `limited` (maxTurns 1): its
  // start, one Bash call, no stop and no failure. The capture gap is the
  // server's own mark, made by the test as the outage rows do (the store
  // locked and the places a hook keeps a waiting event in unwritable, so the
  // hook loses the event and says what it lost): the call's PostToolUse and
  // PostToolBatch reach the hooks while the journal can save nothing. "agent-a01" is the first subagent of the recording that
  // stopped with a final message.
  const ENDINGS_327 = { version: '2.1.327', file: 'workflow-subagent-endings.ndjson' }
  reg.define(/^the workflow run "r7" whose subagent "agent-a22" sent its start and no stop, left no summary, and whose lane holds a capture gap$/, async (w: WorkflowReadingWorld) => {
    const events = recordedSession(ENDINGS_327.version, ENDINGS_327.file)
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    const limited = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'limited').map((e) => String(e['agent_id'])))]
    expect(limited, 'one subagent of the custom type limited').toHaveLength(1)
    const a22 = limited[0]!
    expect(events.filter((e) => e['agent_id'] === a22).map((e) => e['hook_event_name'])).toEqual(['SubagentStart', 'PreToolUse', 'PostToolUse', 'PostToolBatch'])
    const stopped = events.filter((e) => e['hook_event_name'] === 'SubagentStop' && typeof e['last_assistant_message'] === 'string' && e['last_assistant_message'] !== '')
    const a01 = String(stopped[0]!['agent_id'])
    Object.assign(w, { run: launch.run, label: launch.label, events, resultAt, agents: { 'agent-a22': a22, 'agent-a01': a01 } })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, ENDINGS_327.version, ENDINGS_327.file)
    const ow = w as WorkflowReadingWorld & WorkflowOutageWorld
    ow.wo = { events, file: ENDINGS_327.file, run: launch.run, task: launch.taskId!, locker: null, fired: [], outageFrom: launchAt + 1, resultLine: resultAt,
      agents: [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))] }
    const lostLines = new Set(events.flatMap((e, i) => (e['agent_id'] === a22 && ['PostToolUse', 'PostToolBatch'].includes(String(e['hook_event_name'])) ? [i] : [])))
    expect(lostLines.size).toBe(2)
    const first = Math.min(...lostLines)
    outageFire(ow, wiredLines(ow.wo, 0, first))
    await lockWrites(ow)
    outageFire(ow, [...lostLines].sort((x, y) => x - y), { lost: () => true })
    await unlock(ow)
    await drain(w.dbPath!)
    outageFire(ow, wiredLines(ow.wo, first, resultAt + 1).filter((l) => !lostLines.has(l)))
    await drain(w.dbPath!)
    expect(gapsOfLane(ow, a22), 'the lane of agent-a22 holds a gap').toHaveLength(1)
    expect(ow.wo.fired.filter((f) => f.lost).every((f) => f.agent === a22)).toBe(true)
  })

  reg.define(/^whose subagent "agent-a01" sent its start and its stop and left a summary$/, async (w: WorkflowReadingWorld) => {
    const a01 = w.agents!['agent-a01']!
    expect(w.events!.filter((e) => e['agent_id'] === a01).map((e) => e['hook_event_name'])).toEqual(expect.arrayContaining(['SubagentStart', 'SubagentStop']))
    const rows = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect(rows.prepare("SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?").all(a01), 'its summary row').toHaveLength(1)
    } finally { rows.close() }
  })

  reg.define(/^the agent that reads the run sees for "agent-a22" that its start arrived, its stop did not, it left no summary, and its lane has a gap$/, (w: WorkflowReadingWorld) => {
    const rr = runReadOf(w)
    const entry = rr.named.find((n) => n.agent_id === w.agents!['agent-a22'])
    expect(entry, 'agent-a22 is named').toBeDefined()
    expect(entry!.saw).toEqual({ start: 'arrived', stop: 'did not arrive', summary: 'none', lane: 'has 1 gap' })
  })

  reg.define(/^the agent sees for "agent-a01" that its start and its stop arrived and it left a summary$/, (w: WorkflowReadingWorld) => {
    const rr = runReadOf(w)
    const listed = rr.ended_with_a_summary.listed as Array<{ agent_id: string; saw: Record<string, string> }>
    const entry = listed.find((n) => n.agent_id === w.agents!['agent-a01'])
    expect(entry, 'agent-a01 is listed').toBeDefined()
    expect(entry!.saw).toEqual({ start: 'arrived', stop: 'arrived', summary: 'left', lane: 'has no gap' })
  })
}
