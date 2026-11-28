/**
 * journal-workflow-reading, unit fx13-text-reading: the owner's decisions of
 * 2026-11-28 applied to the line beside a workflow's result (D498, D1325,
 * D1332) and the pointer beside a briefed leg's return (D369, D1331).
 *
 * Bound here, each from a recording (tests/fixtures/claude-code-hooks), every
 * event replayed through the commands install wires, none written by hand:
 *  - D498, a run in which every subagent ended with a summary: the run of
 *    workflow-3-subagents-2-calls (2.1.328), labeled "w3x2" by the client.
 *  - D498, a relaunch's line: workflow-relaunch-2-replayed-1-ran (2.1.328).
 *
 * The scenario's "agent-a01" and its like are names for recorded agent ids,
 * as the other steps of this feature use them.
 *
 * Held, written as they should be and not registered (workflowReadingFx13HeldDefiner):
 *  - D369, a briefed leg's pointer: on 2.1.332 (r-legs) the Agent tool's
 *    subagent returns as an `<agent-message>` prompt, and no hook adds the
 *    pointer beside it (see the report of this unit).
 */
import { expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { openRunWorld } from '../run-world.js'
import { mcpOver } from '../world.js'
import { type TicketFields } from '../../../src/ticket.js'
import { runInvocationsOf } from '../../../src/worker-starts.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, runWorker, RECORDED_HOOK_EVENTS } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf, readTaskNotificationOf } from '../../../src/workflow-runs.js'
import { replayedCountOf } from '../../../src/hooks/workflow-result.js'
import { legPointerFor } from '../../../src/hooks/post-tool-door.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'

type Events = Array<Record<string, unknown>>

interface Fx13World extends WorkflowReadingWorld {
  x13?: {
    events: Events
    /** The subagents' ids by start order, those with a stop, the one without. */
    starts: string[]
    stopped: string[]
    unstopped: string[]
  }
  legs13?: { events: Events; reviewer: string; builder: string; reviewerReturn: number; builderReturn: number; fired: Array<{ line: number; stdout: string[] }> }
}

const idsOf = (events: Events): { starts: string[]; stopped: string[] } => {
  const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  const stopped = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && starts.includes(String(e['agent_id']))).map((e) => String(e['agent_id'])))]
  return { starts, stopped }
}

/** The label the client's own journal of a run gave a subagent when it
 *  started it, read as a file only to hold a scenario's name to the recording
 *  (not any label the line prints). */
function recordedLabelOf(version: string, file: string, run: string, agentId: string): string {
  const base = join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, ''))
  const [sessionDir] = readdirSync(base)
  const journal = join(base, sessionDir!, 'subagents', 'workflows', run, 'journal.jsonl')
  const started = readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['type'] === 'started' && l['agentId'] === agentId)
  expect(started, `the run journal records ${agentId}'s start once`).toHaveLength(1)
  const label = String(started[0]!['label'])
  expect(label).not.toBe('')
  return label
}

export const workflowReadingFx13Definer = (reg: Registry<Fx13World>): void => {
  // ── D498: a run in which every subagent ended with a summary ───────────
  // workflow-3-subagents-2-calls (2.1.328): 3 default subagents, each with a
  // stop and a hand-back, the workflow named "w3x2" by the client. The
  // "label unknown" half of the old scenario was dropped (D1332).
  reg.define(/^the workflow run "r7" labeled "(w3x2)" of (3) subagents that all ended with a summary, none under a brief, and no workers$/, async (w: Fx13World, label: unknown, n: unknown) => {
    const wf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', '2.1.328')
    const { starts, stopped } = idsOf(wf.events)
    expect(wf.label).toBe(String(label))
    expect(starts).toHaveLength(Number(n))
    expect(stopped.sort()).toEqual([...starts].sort())
    expect(wf.events.some((e) => e['hook_event_name'] === 'PreToolUse' && String((e['tool_input'] as Record<string, unknown> | undefined)?.['command'] ?? '').includes('treecontext run'))).toBe(false)
    Object.assign(w, { run: wf.run, label: wf.label, events: wf.events, resultAt: wf.resultLine })
    w.x13 = { events: wf.events, starts, stopped, unstopped: [] }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', wf.file)
    replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine })
  })

  reg.define(/^the main agent receives beside the result one line that names the run "r7" and its label "(w3x2)"$/, (w: Fx13World, label: unknown) => {
    const line = oneLineBeside(w)
    expect(line.startsWith(`treecontext: workflow run "${w.run!}" (label "${String(label)}"): `)).toBe(true)
  })

  reg.define(/^that line carries the run's counts and the line on how to read the run and one subagent's lane$/, (w: Fx13World) => {
    const line = oneLineBeside(w)
    expect(line).toContain(': 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.')
    expect(line.endsWith(` Read the run: treecontext_export with run "${w.run!}"; one subagent's lane: treecontext_export with writer set to its id.`)).toBe(true)
  })

  reg.define(/^that line names no subagent$/, (w: Fx13World) => {
    const line = oneLineBeside(w)
    for (const id of w.x13!.starts) expect(line, `the line names ${id}`).not.toContain(id)
    // step-lint: allow unearned-absence -- the needle is the composer's own phrase before the named subagents (src/workflow-result-line.ts); tests/mutants/fx13-text-reading.json row "names every subagent that ended with a summary" makes the line carry it
    expect(line).not.toContain('Worth a look')
  })

  // ── D498: a reviewer under a brief with a worker, a default subagent, a
  // subagent limited to 1 turn ─────────────────────────────────────────────
  // r-mix (2.1.332), replayed as journal-workflow-reading-fx11-mix replays it
  // (D522's row of 3 subagents): the recorded worker session is left out and
  // the worker run through the door this build ships at the moment of the
  // call; the recorded brief and the reviewer's checkpoint are made through
  // this build's server at their recorded moments (D802's bridge).
  const MIX = { version: '2.1.332', file: 'r-mix.ndjson' }
  const mixAgents = (events: Events): Record<'reviewer' | 'default' | 'limited', string> => {
    const typeOf = (t: string): string => String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
    return { reviewer: typeOf('reviewer'), default: typeOf('workflow-subagent'), limited: typeOf('limited1') }
  }

  reg.define(/^the workflow run "r7" of (3) subagents: "agent-a01" labeled "(s1)", a reviewer working under a brief of the run "login-rework", which writes checkpoint number (1) under the key "login-form" there, starts (1) headless worker and ends with a summary$/, async (w: Fx13World, n: unknown, label: unknown, _num: unknown, _workers: unknown) => {
    const wf = recordedWorkflow(MIX.file, MIX.version)
    const events = wf.events
    const agents = mixAgents(events)
    const { starts, stopped } = idsOf(events)
    expect(starts).toHaveLength(Number(n))
    expect(stopped).toContain(agents.reviewer)
    // The reviewer's label, from the client's own journal of the run.
    expect(wf.label).toBe('wmix')
    const skip = new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are ')).map((e) => String(e['session_id'])))
    expect(skip.size, 'the recording holds one worker session').toBe(1)
    const callAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agents.reviewer && e['tool_name'] === 'Bash' && /\btreecontext run\b/.test(String((e['tool_input'] as Record<string, unknown>)['command'])))
    expect(callAt, 'the reviewer started the worker with treecontext run').toBeGreaterThan(-1)
    const inv = runInvocationsOf(String((events[callAt]!['tool_input'] as Record<string, unknown>)['command']))
    expect(inv).toHaveLength(1)
    const ticket: TicketFields = { run: inv[0]!.run!, role: inv[0]!.role!, noKey: true, parent: { id: inv[0]!.parent! } }
    const recordedWorker = /\(session (worker-[0-9a-f]+)[,)]/.exec(String((events[callAt]!['tool_response'] as Record<string, unknown>)['stdout']))![1]!
    const briefAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' && (e['tool_input'] as { metadata?: Record<string, unknown> }).metadata?.['kind'] === 'brief')
    expect((events[briefAt]!['tool_input'] as { metadata: Record<string, unknown> }).metadata).toMatchObject({ brief_for: 'reviewer', run: 'login-rework', key: 'login-form' })
    const checkpointAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === agents.reviewer && e['tool_name'] === 'mcp__treecontext__treecontext_insert')
    expect(checkpointAt).toBeGreaterThan(callAt)
    Object.assign(w, { run: wf.run, label: wf.label, events, resultAt: wf.resultLine })
    w.x13 = { events, starts, stopped, unstopped: starts.filter((id) => !stopped.includes(id)) }
    expect(recordedLabelOf(MIX.version, MIX.file, wf.run, agents.reviewer), 'the label the recording gives the reviewer').toBe(String(label))
    ;(w as Fx13World & { mix13?: Record<string, string> }).mix13 = { ...agents, labelOfReviewer: String(label) }
    await openRunWorld(w, { sessionStart: false })
    clientRunFilesBeside(w, MIX.version, wf.file)
    const main = String(events[0]!['session_id'])
    const client = await mcpOver(w, { ccSessionId: main, projectDir: w.proj! })
    delete w.client
    delete (w as { clientSession?: unknown }).clientSession
    const replies: Record<string, string> = {}
    let from = 0
    const upTo = (to: number, bridge: Record<string, string> = {}): void => {
      const start = from
      replayRecordedSession(w, events, { lines: (l, e) => l >= start && l <= to && !skip.has(String(e['session_id'])), insertReplies: replies, doorWorkerSessions: bridge })
      from = Math.max(from, to + 1)
    }
    const insert = async (line: number): Promise<void> => {
      upTo(line)
      const pre = events[line]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
    }
    await insert(briefAt)
    await drainStaging(w)
    upTo(callAt - 1)
    const out = await runWorker(w, { spawner: 'wrapper', ticket, prompt: 'Reply with only the word ok.', plan: { first: { notes: 1, label: 'worker note', print: 'ok' } } }, 'worker-1')
    expect(out.exitCode, out.stderr).toBe(0)
    upTo(checkpointAt - 1, { [recordedWorker]: out.sessionId! })
    await insert(checkpointAt)
    await drainStaging(w)
    upTo(wf.resultLine - 1)
    await drainStaging(w)
  })

  reg.define(/^"agent-a02" labeled "(s2)", a default subagent that ends with a summary$/, (w: Fx13World, label: unknown) => {
    const x = w.x13!
    const a = (w as Fx13World & { mix13?: Record<string, string> }).mix13!
    expect(x.stopped).toContain(a['default']!)
    expect(recordedLabelOf(MIX.version, MIX.file, String(w.run), a['default']!), 'the label the recording gives the default subagent').toBe(String(label))
  })

  reg.define(/^"agent-a03" labeled "(s3)", of a type limited to 1 turn, which makes (1) tool call and ends without a stop event$/, (w: Fx13World, label: unknown, calls: unknown) => {
    const x = w.x13!
    const a = (w as Fx13World & { mix13?: Record<string, string> }).mix13!
    expect(x.unstopped).toEqual([a['limited']!])
    expect(x.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === a['limited'])).toHaveLength(Number(calls))
    expect(recordedLabelOf(MIX.version, MIX.file, String(w.run), a['limited']!), 'the label the recording gives the limited subagent').toBe(String(label))
  })

  reg.define(/^the main agent receives beside the result one line that counts (3) subagents, (2) ended with a summary, (0) stopped leaving no summary and (1) ended without a stop event$/, (w: Fx13World, total: unknown, withSummary: unknown, noSummary: unknown, noStop: unknown) => {
    expect(oneLineBeside(w)).toContain(`: ${String(total)} subagents, ${String(withSummary)} ended with a summary, ${String(noSummary)} stopped leaving no summary, ${String(noStop)} ended without a stop event;`)
  })

  reg.define(/^that line counts (1) worker apart from the (3) subagents$/, (w: Fx13World, workers: unknown, _total: unknown) => {
    expect(oneLineBeside(w)).toContain(`; ${String(workers)} worker apart from them.`)
  })

  reg.define(/^that line names "agent-a03" with the label "(s3)" and (1) tool call in its lane$/, (w: Fx13World, label: unknown, calls: unknown) => {
    const a = (w as Fx13World & { mix13?: Record<string, string> }).mix13!
    expect(oneLineBeside(w)).toContain(`"${a['limited']}" (label "${String(label)}") ended without a stop event, ${String(calls)} tool call in its lane`)
  })

  reg.define(/^that line names "agent-a01" with the run "login-rework" and the checkpoint number (1) it wrote there$/, (w: Fx13World, num: unknown) => {
    const a = (w as Fx13World & { mix13?: Record<string, string> }).mix13!
    expect(oneLineBeside(w)).toMatch(new RegExp(`"${a['reviewer']}"[^;]*, under the brief of the run "login-rework" and the key "login-form", writing checkpoint ${String(num)} there`))
  })

  reg.define(/^that line does not name "agent-a02"$/, (w: Fx13World) => {
    const a = (w as Fx13World & { mix13?: Record<string, string> }).mix13!
    // step-lint: allow unearned-absence -- tests/mutants/fx13-text-reading.json row "names every subagent under no brief that ended with a summary (a run with a worker)" makes the line name it and turns this red
    expect(oneLineBeside(w)).not.toContain(`"${a['default']}"`)
  })

  // ── D498: a relaunch's line ────────────────────────────────────────────
  // workflow-relaunch-2-replayed-1-ran (2.1.328): 3 subagents, 2 finished
  // and 1 in a Bash call when TaskStop stopped the run; relaunched with the
  // same run id and a new task id: the 2 replayed with no event, the 1 run
  // anew as a new subagent, the earlier attempt never stopping.
  const RELAUNCH = { version: '2.1.328', file: 'workflow-relaunch-2-replayed-1-ran.ndjson' }

  reg.define(/^the workflow run "r7" of (3) subagents relaunched, the client's events showing (2) of them replayed and (1) run anew as a new subagent$/, async (w: Fx13World, n: unknown, replayed: unknown, ran: unknown) => {
    const events = recordedSession(RELAUNCH.version, RELAUNCH.file)
    const launches = events.flatMap((e, i) => {
      const l = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
      return l ? [{ at: i, run: l.run, taskId: l.taskId! }] : []
    })
    expect(launches, 'the run is launched, then relaunched').toHaveLength(2)
    expect(launches[1]!.run).toBe(launches[0]!.run)
    expect(launches[1]!.taskId).not.toBe(launches[0]!.taskId)
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launches[1]!.taskId)
    expect(resultAt).toBeGreaterThan(launches[1]!.at)
    // The client's own count of the replayed, and the starts after the relaunch.
    const note = readTaskNotificationOf(String(events[resultAt]!['prompt']))!
    expect(replayedCountOf(note.diagnostics)).toBe(Number(replayed))
    const { starts } = idsOf(events)
    const anew = events.filter((e, i) => i > launches[1]!.at && e['hook_event_name'] === 'SubagentStart')
    expect(anew).toHaveLength(Number(ran))
    expect(starts.length - anew.length).toBe(Number(n))
    Object.assign(w, { run: launches[1]!.run, events, resultAt })
    w.x13 = { events, starts, stopped: [], unstopped: [] }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, RELAUNCH.version, RELAUNCH.file)
  })

  reg.define(/^its (4) subagents: (3) ended with a summary, among them "agent-a01" and the (1) run anew, and (1) ended without a stop event, that (1) being the earlier attempt of the (1) run anew, its lane empty$/, (w: Fx13World, total: unknown, withSummary: unknown, ran: unknown, noStop: unknown, ..._rest: unknown[]) => {
    const x = w.x13!
    const { starts, stopped } = idsOf(x.events)
    expect(starts).toHaveLength(Number(total))
    expect(stopped).toHaveLength(Number(withSummary))
    x.stopped = stopped
    x.unstopped = starts.filter((id) => !stopped.includes(id))
    expect(x.unstopped).toHaveLength(Number(noStop))
    // The run anew is the last start, and it is among those that stopped.
    expect(stopped).toContain(starts[starts.length - 1]!)
    expect(Number(ran)).toBe(1)
    // The earlier attempt made no call that returned: its lane is empty.
    expect(x.events.filter((e) => e['agent_id'] === x.unstopped[0] && e['hook_event_name'] === 'PostToolUse')).toHaveLength(0)
  })

  reg.define(/^the relaunch's result arrives in the conversation$/, (w: Fx13World) => {
    replayRecordedSession(w, w.events!, { lines: (l) => l < w.resultAt! })
    const fired = replayRecordedSession(w, w.events!, { lines: (l) => l === w.resultAt })
    w.beside = emittedBeside(fired, w.resultAt!)
  })

  reg.define(/^the main agent receives beside the result one line that counts (4) subagents, (3) ended with a summary, (0) stopped leaving no summary and (1) ended without a stop event$/, (w: Fx13World, total: unknown, withSummary: unknown, noSummary: unknown, noStop: unknown) => {
    expect(oneLineBeside(w)).toContain(`: ${String(total)} subagents, ${String(withSummary)} ended with a summary, ${String(noSummary)} stopped leaving no summary, ${String(noStop)} ended without a stop event;`)
  })

  reg.define(/^that line names the (1) that ended without a stop event with its label and its lane empty, and gives no reason for how it ended$/, (w: Fx13World, _n: unknown) => {
    const line = oneLineBeside(w)
    const [attempt] = w.x13!.unstopped
    const label = recordedLabelOf(RELAUNCH.version, RELAUNCH.file, String(w.run), String(attempt))
    expect(line).toContain(`Worth a look: "${attempt}" (label "${label}") ended without a stop event, its lane empty.`)
    // step-lint: allow unearned-absence -- the needle is the composer's own phrase for a client-stated reason (src/workflow-result-line.ts); tests/workflow-result-line-hook.test.ts finds it in the line of the refused subagent of workflow-subagent-endings
    expect(line).not.toContain("the client stated")
  })

  reg.define(/^that line counts (3) ended with a summary and names none of them, "agent-a01" among them$/, (w: Fx13World, _n: unknown) => {
    const line = oneLineBeside(w)
    // step-lint: allow unearned-absence -- the needle is a started agent's id as the line prints it; tests/mutants/fx13-text-reading.json row "a relaunch's line names the subagents that ended with a summary" makes the line name them and turns this red
    for (const id of w.x13!.stopped) expect(line, `the line names ${id}, which ended with a summary`).not.toContain(`"${id}"`)
  })

  reg.define(/^that line says (2) subagents were replayed and (1) ran$/, (w: Fx13World, replayed: unknown, ran: unknown) => {
    expect(oneLineBeside(w)).toContain(` Launched 2 times: ${String(replayed)} subagents were replayed and ${String(ran)} ran.`)
  })
}

// ── D369 (held): a briefed leg's pointer beside its return ──────────────
// Written as the scenario says it, for the day a hook adds the pointer beside
// an `<agent-message>` (r-legs, 2.1.332): the reviewer's return comes within
// the turn, before the main agent's Stop; the builder's after it. Not
// registered: today no line is added beside either return (the report).
export const workflowReadingFx13HeldDefiner = (reg: Registry<Fx13World>): void => {
  const R_LEGS = { version: '2.1.332', file: 'r-legs.ndjson' }
  const open = async (w: Fx13World): Promise<NonNullable<Fx13World["legs13"]>> => {
    if (w.legs13) return w.legs13
    const events = recordedSession(R_LEGS.version, R_LEGS.file)
    const typeOf = (t: string): string => String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
    const returnOf = (id: string): number => events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(`<agent-message from="${id}">`))
    const reviewer = typeOf('reviewer'), builder = typeOf('builder')
    w.legs13 = { events, reviewer, builder, reviewerReturn: returnOf(reviewer), builderReturn: returnOf(builder), fired: [] }
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r1', key: 'login-form', role: 'reviewer', by: 'main' })
    await w.store!.writeBrief('build the login form', { run: 'r1', key: 'login-form', role: 'builder', by: 'main' })
    return w.legs13
  }

  reg.define(/^a reviewer leg under the run "r1" and the key "login-form" that the Agent tool starts in the background and that returns within the turn$/, async (w: Fx13World) => {
    const l = await open(w)
    const stopAt = l.events.findIndex((e, i) => i > 20 && e['hook_event_name'] === 'Stop')
    expect(l.reviewerReturn, 'the reviewer returns before the main agent\'s next stop').toBeLessThan(stopAt)
  })

  reg.define(/^a builder leg under the run "r1" and the key "login-form" that the Agent tool starts in the background and that returns after the turn has ended$/, async (w: Fx13World) => {
    const l = await open(w)
    const stopAt = l.events.findIndex((e, i) => i > 20 && e['hook_event_name'] === 'Stop')
    expect(l.builderReturn, 'the builder returns after the main agent\'s stop').toBeGreaterThan(stopAt)
  })

  reg.define(/^the reviewer leg finishes and its return reaches the main agent within the turn$/, async (w: Fx13World) => {
    const l = w.legs13!
    l.fired.push(...replayRecordedSession(w, l.events, { lines: (n) => n <= l.reviewerReturn }))
    await drainStaging(w)
  })

  const addedAt = (l: NonNullable<Fx13World["legs13"]>, line: number): string | null => {
    const f = l.fired.find((x) => x.line === line)
    const out = f?.stdout.join('').trim() ?? ''
    return out === '' ? null : String(((JSON.parse(out) as Record<string, Record<string, unknown>>)['hookSpecificOutput'] ?? {})['additionalContext'] ?? '')
  }

  reg.define(/^the main agent receives, beside the reviewer's return, one added line naming the summary row, its writer "reviewer", the run "r1" and the key "login-form"$/, (w: Fx13World) => {
    const l = w.legs13!
    const added = addedAt(l, l.reviewerReturn)
    expect(added, 'a line beside the reviewer\'s return').not.toBeNull()
    expect(added).toBe(legPointerFor(w.dbPath!, String(l.events[0]!['session_id']), l.reviewer))
    expect(added).toMatch(/writer "reviewer", run "r1"/)
    expect(added).toContain('"login-form"')
  })

  reg.define(/^the builder leg's return arrives later in the conversation as a notification$/, async (w: Fx13World) => {
    const l = w.legs13!
    l.fired.push(...replayRecordedSession(w, l.events, { lines: (n) => n > l.reviewerReturn && n <= l.builderReturn }))
    await drainStaging(w)
  })

  reg.define(/^the main agent receives, beside the builder's return when it arrives, the same one added line, naming the summary row, its writer "builder", the run "r1" and the key "login-form"$/, (w: Fx13World) => {
    const l = w.legs13!
    const added = addedAt(l, l.builderReturn)
    expect(added, 'a line beside the builder\'s return').not.toBeNull()
    expect(added).toMatch(/writer "builder", run "r1"/)
    expect(added).toContain('"login-form"')
  })
}
