/**
 * journal-workflow-reading, unit fx11-search.
 *
 * Bound here: the line beside a result says when the journal was down or
 * cannot be read (D498, reading:89), reworded under D693 to two recorded runs
 * of 3 subagents:
 *  - "r7": workflow-3-subagents-2-calls (2.1.328), its events from the launch
 *    to the subagents' stops fired while the store is locked (nothing can be
 *    saved from 14:10 to 14:14 by the hook's clock, as the continuity
 *    feature's outage world makes it), the store then written again and the
 *    held events written; its result arrives after.
 *  - "r8": workflow-main-agent-works-alongside (2.1.328), in the same store
 *    and session of its own, its events fired before its result; the store is
 *    locked again at the moment its result arrives.
 * Each is a recording replayed through the real hooks; the outage is the
 * test's (tests/helpers/store-write-locker.cjs holds the write lock), the
 * recorded events are untouched. The outage helpers are the continuity
 * feature's (journal-workflow-outage.steps.ts).
 *
 * Not bound here: the five R-search rows (reading:250, 269, 276, 365, 378).
 * The recording r-search (2.1.332) shows that no search a subagent makes in
 * it can be told apart from the session's own agent by the registry: see
 * tests/search-caller-recorded.test.ts and the unit's report.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, type CaptureWorld } from '../capture-harness.js'
import { recordedSession } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import {
  type WorkflowOutageWorld, at, clockThrough, fire, wiredLines, lockWrites, unlock, drain, contextOf, summariesNow, rowsOf,
} from './journal-workflow-outage.steps.js'

type Wo = NonNullable<WorkflowOutageWorld['wo']>

interface Fx11World extends CaptureWorld {
  wo?: Wo
  /** The two runs of reading:89, by the scenario's names. */
  runs?: { r7: Wo; r8: Wo }
  /** What the hook printed at each run's result, by the scenario's names. */
  lines?: Record<'r7' | 'r8', string | null>
}

const VERSION = '2.1.328'

/** A recorded workflow session, its launch and its result found in it; the
 *  world is not opened here (two recordings share one store). */
const recorded = (file: string): Wo => {
  const events = recordedSession(VERSION, file)
  const launchLine = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
  const launch = workflowLaunchOf(events[launchLine]!['tool_name'], events[launchLine]!['tool_response'])!
  const resultLine = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(resultLine).toBeGreaterThan(launchLine)
  const agents = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))]
  expect(agents).toHaveLength(3)
  return { events, file, run: launch.run, task: launch.taskId!, locker: null, fired: [], outageFrom: launchLine + 1, resultLine, agents }
}

/** The outage helpers read the run they are working on from `w.wo`. */
const on = <T>(w: Fx11World, wo: Wo, fn: () => T): T => {
  w.wo = wo
  return fn()
}

export const workflowReadingFx11SearchDefiner = (reg: Registry<Fx11World>): void => {
  reg.define(/^the workflow run "r7" of (3) subagents, during which the journal could not save from 14:10 to 14:14, and nothing was lost$/, async (w: Fx11World, n: unknown) => {
    await openCaptureWorld(w)
    const r7 = recorded('workflow-3-subagents-2-calls.ndjson')
    expect(r7.agents).toHaveLength(Number(n))
    w.runs = { r7, r8: undefined as never }
    // The hook's clock: the session from 14:08, the outage's first event at
    // 14:10 and its last (the subagents' stops) at 14:14, the events between
    // in step, the result a minute after the store is written again.
    const all = wiredLines(r7, 0, r7.events.length)
    const outage = wiredLines(r7, r7.outageFrom, r7.resultLine)
    const inOutage = clockThrough(outage, outage[0]!, at('14:10'), outage[outage.length - 1]!, at('14:14'))
    r7.clock = (l) => (l < r7.outageFrom ? at('14:08') + all.indexOf(l) : l < r7.resultLine ? inOutage(l) : at('14:15') + all.indexOf(l))
    on(w, r7, () => fire(w as never, wiredLines(r7, 0, r7.outageFrom), { clock: r7.clock! }))
    await on(w, r7, () => lockWrites(w as never))
    // The outage: everything from the launch to the subagents' stops, none lost.
    on(w, r7, () => fire(w as never, outage, { clock: r7.clock! }))
    // The summaries cannot be in the store while it is locked.
    expect(summariesNow(w as never)).toEqual([])
    await on(w, r7, () => unlock(w as never))
    await drain(w.dbPath!)
    // The held events are written now, each by its own moment.
    expect(summariesNow(w as never).map((s) => s.agent).sort()).toEqual([...r7.agents].sort())
  })

  reg.define(/^the workflow run "r8" of (3) subagents, whose result arrives while the journal cannot be read$/, async (w: Fx11World, n: unknown) => {
    const r8 = recorded('workflow-main-agent-works-alongside.ndjson')
    expect(r8.agents).toHaveLength(Number(n))
    expect(r8.run).not.toBe(w.runs!.r7.run)
    expect(String(r8.events[0]!['session_id'])).not.toBe(String(w.runs!.r7.events[0]!['session_id']))
    w.runs!.r8 = r8
    // Its events up to the result arrive while the store can be written.
    on(w, r8, () => fire(w as never, wiredLines(r8, 0, r8.resultLine)))
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', r8.run), 'r8 is open until its result').toEqual([{ ended_at: null }])
  })

  reg.define(/^each workflow's result arrives in the conversation$/, async (w: Fx11World) => {
    const { r7, r8 } = w.runs!
    w.lines = { r7: null, r8: null }
    // r7's result: the store can be written and read.
    w.lines.r7 = contextOf(on(w, r7, () => fire(w as never, [r7.resultLine], { clock: r7.clock! }))[0]!.stdout)
    // r8's result: the journal cannot be read (the write lock held by
    // another process, as in the continuity feature's unreadable world).
    await on(w, r8, () => lockWrites(w as never))
    w.lines.r8 = contextOf(on(w, r8, () => fire(w as never, [r8.resultLine]))[0]!.stdout)
    await on(w, r8, () => unlock(w as never))
  })

  reg.define(/^the main agent receives beside the result of "r7" one line that says the journal was down, for (4) minutes, and that nothing was lost$/, (w: Fx11World, minutes: unknown) => {
    const line = w.lines!.r7
    expect(line, 'a line beside the result of r7').not.toBeNull()
    expect(line!.includes('\n'), 'one line').toBe(false)
    expect(line!.startsWith(`treecontext: workflow run "${w.runs!.r7.run}" `)).toBe(true)
    expect(line).toContain(` The journal was down for ${String(minutes)} minutes during the run; nothing was lost.`)
  })

  reg.define(/^the main agent receives beside the result of "r8" one line that says only that the journal is unavailable$/, (w: Fx11World) => {
    const line = w.lines!.r8
    expect(line, 'a line beside the result of r8').not.toBeNull()
    expect(line!.includes('\n'), 'one line').toBe(false)
    // Only that: the whole line says the journal is unavailable and where to
    // look (the doctor), and names no run.
    expect(line).toMatch(/^treecontext: the journal is unavailable; treecontext doctor says why\.$/)
    expect(line).not.toContain(w.runs!.r8.run)
  })

  reg.define(/^the line beside the result of "r8" gives no counts$/, (w: Fx11World) => {
    // A run's line carries its counts as digits; this one carries none.
    expect([...w.lines!.r8!].filter((c) => c >= '0' && c <= '9')).toEqual([])
    // And the line beside r7's does, so a line without digits is not just
    // what every line of the hook looks like.
    expect([...w.lines!.r7!].some((c) => c >= '0' && c <= '9')).toBe(true)
  })
}
