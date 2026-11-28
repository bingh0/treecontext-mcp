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
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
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
  legs?: { events: Events; reviewer: string; builder: string; reviewerReturn: number; builderReturn: number; fired: Array<{ line: number; stdout: string[] }> }
}

const idsOf = (events: Events): { starts: string[]; stopped: string[] } => {
  const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  const stopped = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && starts.includes(String(e['agent_id']))).map((e) => String(e['agent_id'])))]
  return { starts, stopped }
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
    expect(line).not.toContain('Worth a look')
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
    expect(line).toMatch(new RegExp(`Worth a look: "${attempt}" \\(label "[^"]+"\\) ended without a stop event, its lane empty\\.`))
    expect(line).not.toContain("the client stated")
  })

  reg.define(/^that line counts (3) ended with a summary and names none of them, "agent-a01" among them$/, (w: Fx13World, _n: unknown) => {
    const line = oneLineBeside(w)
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
  const open = async (w: Fx13World): Promise<NonNullable<Fx13World['legs']>> => {
    if (w.legs) return w.legs
    const events = recordedSession(R_LEGS.version, R_LEGS.file)
    const typeOf = (t: string): string => String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
    const returnOf = (id: string): number => events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(`<agent-message from="${id}">`))
    const reviewer = typeOf('reviewer'), builder = typeOf('builder')
    w.legs = { events, reviewer, builder, reviewerReturn: returnOf(reviewer), builderReturn: returnOf(builder), fired: [] }
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r1', key: 'login-form', role: 'reviewer', by: 'main' })
    await w.store!.writeBrief('build the login form', { run: 'r1', key: 'login-form', role: 'builder', by: 'main' })
    return w.legs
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
    const l = w.legs!
    l.fired.push(...replayRecordedSession(w, l.events, { lines: (n) => n <= l.reviewerReturn }))
    await drainStaging(w)
  })

  const addedAt = (l: NonNullable<Fx13World['legs']>, line: number): string | null => {
    const f = l.fired.find((x) => x.line === line)
    const out = f?.stdout.join('').trim() ?? ''
    return out === '' ? null : String(((JSON.parse(out) as Record<string, Record<string, unknown>>)['hookSpecificOutput'] ?? {})['additionalContext'] ?? '')
  }

  reg.define(/^the main agent receives, beside the reviewer's return, one added line naming the summary row, its writer "reviewer", the run "r1" and the key "login-form"$/, (w: Fx13World) => {
    const l = w.legs!
    const added = addedAt(l, l.reviewerReturn)
    expect(added, 'a line beside the reviewer\'s return').not.toBeNull()
    expect(added).toBe(legPointerFor(w.dbPath!, String(l.events[0]!['session_id']), l.reviewer))
    expect(added).toMatch(/writer "reviewer", run "r1"/)
    expect(added).toContain('"login-form"')
  })

  reg.define(/^the builder leg's return arrives later in the conversation as a notification$/, async (w: Fx13World) => {
    const l = w.legs!
    l.fired.push(...replayRecordedSession(w, l.events, { lines: (n) => n > l.reviewerReturn && n <= l.builderReturn }))
    await drainStaging(w)
  })

  reg.define(/^the main agent receives, beside the builder's return when it arrives, the same one added line, naming the summary row, its writer "builder", the run "r1" and the key "login-form"$/, (w: Fx13World) => {
    const l = w.legs!
    const added = addedAt(l, l.builderReturn)
    expect(added, 'a line beside the builder\'s return').not.toBeNull()
    expect(added).toMatch(/writer "builder", run "r1"/)
    expect(added).toContain('"login-form"')
  })
}
