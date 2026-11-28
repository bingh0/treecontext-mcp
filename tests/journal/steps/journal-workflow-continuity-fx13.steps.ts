/**
 * journal-workflow-continuity, unit fx13-text-continuity (debt round 5, the
 * owner's rulings of 2026-11-28, docket D1300 to D1308): what the reworded
 * scenarios made bindable, each from a recording (D634, D664, D1223).
 *
 * As the fx8 steps: every Given is a recorded session replayed event by
 * event through the commands install wires, the recorded line `i` received
 * at the hook's own clock BASE + i, so a moment the store holds names the
 * line that caused it. No payload is written by hand.
 *
 *  - a workflow stopped by the developer (D610, D1302): 2.1.327
 *    terminal-clear-stop-restart, step B, lines 59 to 94: a workflow of 3
 *    launched at 63 and 64 in the session the /clear started, its 3
 *    subagents started at 65 to 67 and inside a call at 71, 72 and 74,
 *    the Stop at 70 listing it, the developer's stop typed from the
 *    `/workflows` view (no event of it), the Stop at 78 listing no task;
 *  - a relaunch with none replayed, three launches (D524, D1307): 2.1.328
 *    workflow-relaunched-twice-none-replayed, "wrel03": launched at 3 and
 *    4, stopped by the main agent at 18, relaunched at 24 and 25, stopped
 *    at 36, relaunched at 42 and 43, its result at 62.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging } from '../capture-harness.js'
import { OUTCOME_NO_STOP } from '../../../src/subagent-endings.js'
import { recordedSession } from '../standins.js'
import { taskNotificationOf } from '../../../src/workflow-runs.js'
import { contextOf, sql, readRunAt, headOf, lanesOf, laneRowsOf, oneLaneOf } from './journal-workflow-continuity-ends.steps.js'
import { type Fx8World, replayUpTo, launchRows, kindRows, momentOf, fireLines, near, lineOf, listOf, launchesOf, open, isoOf } from './journal-workflow-continuity-fx8.steps.js'

export type Fx13World = Fx8World

export const workflowContinuityFx13Definer = (reg: Registry<Fx13World>): void => {
  // ── a workflow stopped by the developer (D610, D1302) ─────────────
  const STEP_B = { version: '2.1.327', file: 'terminal-clear-stop-restart.ndjson' }

  reg.define(/^a workflow whose run "r1" has 3 subagents, all 3 not yet ended, running in the session that launched it$/, async (w: Fx13World) => {
    const events = recordedSession(STEP_B.version, STEP_B.file)
    // Step B's workflow is the second launch of the recording, in the session the /clear started.
    const launches = launchesOf(events, STEP_B.version)
    expect(launches).toHaveLength(2)
    const launch = launches[1]!
    const lastNamed = lineOf(events, 'Stop', launch.line)
    expect(listOf(events[lastNamed]!), 'the last list before the stop names the workflow').toEqual([launch.task])
    const list = lineOf(events, 'Stop', lastNamed + 1)
    expect(listOf(events[list]!), 'the next list names no task').toEqual([])
    await replayUpTo(w, STEP_B.version, STEP_B.file, list - 1)
    w.weRun = { run: launch.run, task: launch.task, names: Object.fromEntries(launch.agents.map((id, i) => [`s${i + 1}`, id])), events }
    w.fxLine = { list, lastNamed }
    expect(launch.agents, 'a workflow of 3').toHaveLength(3)
    const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w, 'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ?', launch.run)
    expect(lanes.map((l) => l.agent_id).sort()).toEqual([...launch.agents].sort())
    expect(lanes.filter((l) => l.stopped_at !== null || l.ended !== null), 'not one has ended').toEqual([])
    expect(launchRows(w, launch.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
  })

  reg.define(/^the developer stops the workflow before it finishes$/, (w: Fx13World) => {
    // The stop is typed at the client's own view of its workflows and sends no event (the
    // fixtures' README, step B). What the recording holds is its mark: the workflow is
    // named by the last list, and no stop call of the main agent, no result and no
    // subagent's stop of the run comes before the list that no longer names it.
    const events = w.fxRec!.events
    const from = w.fxLine!['lastNamed']!, list = w.fxLine!['list']!
    const between = events.slice(from + 1, list)
    expect(between.some((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'TaskStop'), 'the main agent called no stop').toBe(false)
    expect(between.some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null), 'no result came').toBe(false)
    const own = new Set(Object.values(w.weRun!.names))
    expect(between.some((e) => e['hook_event_name'] === 'SubagentStop' && own.has(String(e['agent_id']))), 'no subagent of the run stopped').toBe(false)
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at]), 'the journal has noticed nothing').toEqual([[null, null]])
  })

  reg.define(/^an agent that reads the run "r1" sees "s1", "s2" and "s3" "ended without a stop event", each settled at the moment the journal noticed that list$/, async (w: Fx13World) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const lanes = lanesOf(read)
    expect(lanes).toHaveLength(3)
    for (const n of ['s1', 's2', 's3']) {
      const lane = lanes.find((l) => l.agent_id === w.weRun!.names[n])
      expect([n, lane?.outcome, lane?.settledAt]).toEqual([n, OUTCOME_NO_STOP, w.weAt!['noticed']])
    }
  })

  // ── a relaunch with none replayed: launched three times (D524, D1307) ──
  const TWICE = { version: '2.1.328', file: 'workflow-relaunched-twice-none-replayed.ndjson' }

  reg.define(/^a workflow whose run "r1" of 3 subagents was stopped with 3 unfinished, relaunched with none of the 3 replayed, and stopped again$/, async (w: Fx13World) => {
    const events = recordedSession(TWICE.version, TWICE.file)
    const launches = launchesOf(events, TWICE.version)
    expect(launches, 'the recording launches the run, then relaunches it twice').toHaveLength(3)
    expect(new Set(launches.map((l) => l.run)).size, 'one run').toBe(1)
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'TaskStop' ? [i] : []))
    expect(stops).toHaveLength(2)
    expect(events[stops[0]!]).toMatchObject({ tool_input: { task_id: launches[0]!.task } })
    expect(events[stops[1]!]).toMatchObject({ tool_input: { task_id: launches[1]!.task } })
    // Up to the line before the second relaunch's own call: the first launch stopped, the first relaunch stopped again.
    const second = launches[2]!.line - 1
    expect(events[second]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Workflow', tool_input: { resumeFromRunId: launches[0]!.run } })
    await replayUpTo(w, TWICE.version, TWICE.file, second - 1)
    const result = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launches[2]!.task)
    expect(result, 'the last launch\'s result is in the recording').toBeGreaterThan(launches[2]!.line)
    w.fxLine = { second, result }
    // Each earlier launch's 3 pieces of work were inside a call; none replayed: the first relaunch's agents are 3 new ones.
    expect(launches[0]!.agents).toHaveLength(3)
    expect(launches[1]!.agents).toHaveLength(3)
    expect(launches[1]!.agents.filter((id) => launches[0]!.agents.includes(id))).toEqual([])
    expect(launchRows(w, launches[0]!.run).map((l) => l.task_id)).toEqual([launches[0]!.task, launches[1]!.task])
  })

  reg.define(/^the workflow is relaunched a second time, the client again replaying none of the 3 from saved results, and the 3 running and ending with a final message$/, async (w: Fx13World) => {
    const events = w.fxRec!.events
    const { second, result } = { second: w.fxLine!['second']!, result: w.fxLine!['result']! }
    const [first, again, last] = w.fxLaunches!
    expect(events[second]).toMatchObject({ tool_input: { resumeFromRunId: first!.run } })
    expect(last!.agents).toHaveLength(3)
    for (const id of last!.agents) expect([...first!.agents, ...again!.agents], 'a new agent').not.toContain(id)
    // None replayed: every subagent event after the relaunch is one of the 3 that started anew.
    const stops = events.slice(last!.line, result).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    expect(stops.sort()).toEqual([...last!.agents].sort())
    fireLines(w, second, result - 1)
    await drainStaging(w)
    w.fxAt!['relaunch'] = near(launchRows(w, first!.run)[2]?.launched_at, momentOf(last!.line), 'the second relaunch\'s launch')
    expect(launchRows(w, first!.run).map((l) => l.task_id)).toEqual([first!.task, again!.task, last!.task])
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1", reopened at each relaunch and closed again when the result arrived$/, (w: Fx13World) => {
    const [first, again, last] = w.fxLaunches!
    expect(sql<{ run: string }>(w, 'SELECT DISTINCT run FROM workflow_launches')).toEqual([{ run: first!.run }])
    const rows = launchRows(w, first!.run)
    expect(rows.map((l) => l.task_id)).toEqual([first!.task, again!.task, last!.task])
    // Each relaunch began at its own line; the last ended at the result.
    expect(rows[1]!.launched_at, 'the first relaunch').toBeGreaterThanOrEqual(momentOf(again!.line))
    expect(rows[1]!.launched_at).toBeLessThan(momentOf(again!.line) + 2)
    expect(rows[2]!.launched_at).toBe(w.fxAt!['relaunch'])
    expect(rows[2]!.ended_at).toBe(w.fxAt!['result'])
    // Only the last launch is closed by a result; the earlier ones were stopped.
    expect(rows[0]!.ended_at).toBeNull()
    expect(rows[1]!.ended_at).toBeNull()
    expect(kindRows(w, 'run-open', first!.run), 'one open row for the one run').toHaveLength(1)
    const closes = kindRows(w, 'run-close', first!.run)
    expect(closes, 'one close, the result\'s').toHaveLength(1)
    expect(closes[0]!.created_at).toBe(w.fxAt!['result'])
    expect(JSON.parse(closes[0]!.metadata_json)['task_id']).toBe(last!.task)
  })

  reg.define(/^an agent that reads the run "r1" sees it launched three times, with the moment of each launch$/, async (w: Fx13World) => {
    const run = w.fxLaunches![0]!.run
    const head = headOf(await readRunAt(w, run, w.fxAt!['result']! + 600))
    expect(head.facts['launched']).toBe('3 times')
    const rows = launchRows(w, run)
    expect(rows).toHaveLength(3)
    const said = JSON.stringify(head)
    for (const [i, l] of rows.entries()) expect(said, `the read names the moment of launch ${i + 1} (${isoOf(l.launched_at)})`).toContain(isoOf(l.launched_at).slice(0, 19))
  })

  reg.define(/^a reader of the store by plain SQL finds each of the 3 subagents that ran the last time as a new subagent with a lane of its own$/, (w: Fx13World) => {
    const [first, again, last] = w.fxLaunches!
    expect(last!.agents).toHaveLength(3)
    for (const id of last!.agents) {
      expect([...first!.agents, ...again!.agents], 'a new agent id').not.toContain(id)
      const lane = oneLaneOf(w, id)
      expect(lane.started_at).toBeGreaterThanOrEqual(w.fxAt!['relaunch']!)
      expect(sql(w, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', id)).toEqual([{ workflow_run: first!.run }])
      expect(laneRowsOf(w, id).map((r) => r.what), 'its own calls and its summary').toContain('summary')
    }
    // Every lane of the run is its own: 3 for each launch.
    expect(sql(w, 'SELECT DISTINCT agent_id FROM session_registry WHERE workflow_run = ?', first!.run)).toHaveLength(9)
  })
}

/**
 * The step of the scenario the build does not meet, written as D524 says it
 * and NOT registered (the scenario stays on the debt register,
 * tests/journal/wip-register.ts says why): a relaunch in which none of the
 * subagents is replayed has its line say "0 subagents were replayed and 3
 * ran"; the build says "Launched 3 times; how many subagents were replayed is
 * not known", because the client's notification of such a result carries no
 * "Resume: N of the journal's M saved results served from cache" line and the
 * build does not read its absence as none (D524: where it cannot be known the
 * line says so and gives no count). The steps before it run, and are checked
 * with this one relaxed. Call it, and take the scenario off the register, when
 * the build says it.
 */
export const workflowContinuityFx13HeldDefiner = (reg: Registry<Fx13World>): void => {
  reg.define(/^the line the journal puts beside the workflow's result says the run was launched (\d+) times, with (\d+) subagents replayed from saved results and (\d+) ran$/, (w: Fx13World, launches: unknown, replayed: unknown, ran: unknown) => {
    const line = contextOf(w.fxBeside ?? [])
    expect(line.startsWith(`treecontext: workflow run "${w.fxLaunches![0]!.run}" `), `the result's hook printed: ${JSON.stringify(w.fxBeside)}`).toBe(true)
    expect(line).toContain(`Launched ${String(launches)} times: ${String(replayed)} subagents were replayed and ${String(ran)} ran.`)
  })
}

void open
