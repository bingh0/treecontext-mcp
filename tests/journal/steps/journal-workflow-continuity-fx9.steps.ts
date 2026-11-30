/**
 * journal-workflow-continuity: the scenarios bound in the fx9 round, each
 * from a recording made by driving the client with a script (D1223: a
 * session typed by a script is a recording), ingested under
 * tests/fixtures/claude-code-hooks/2.1.332 (its README table names the
 * script of each, `drive/scenarios/<name>.py`).
 *
 * As the fx8 steps: every Given is a recorded session replayed event by
 * event through the commands install wires (`replayRecordedSession`), the
 * recorded line `i` of a scenario received at the hook's own clock
 * BASE + i, so a moment the store holds names the line that caused it. A
 * prefix of a recording is a session that has not got further. No payload
 * is written by hand.
 *
 *  - compact-during-workflow (D650): a workflow of 3, "fast" ended at
 *    line 20, "slow1" and "slow2" inside a call; /compact typed: PreCompact
 *    at 21, the client's summarizer stopping at 22 (agent_type ""),
 *    SessionStart (source compact) at 23, PostCompact at 24;
 *  - clear-then-stop (D610): a workflow of 3 launched in S1, "fast" ended
 *    at 16, the /clear at 18 and 19 (S2 starts), the main agent's TaskStop
 *    in S2 at 25 and 26, the Stop at 29 listing no task, no result;
 *  - stop-turn-relaunch (D540): a workflow of 3 ("fast" ended at 20), the
 *    main agent's TaskStop at 25 and 26, the turn's Stop at 29 listing no
 *    task (the run reads stopped before finishing), then the relaunch in a
 *    turn of its own: Workflow with `resumeFromRunId` at 32 and 33, the same
 *    run under a new task id;
 *  - workflow-relaunched-twice-none-replayed (2.1.328, D616): a workflow of 3
 *    ("wrel03"), all three inside a call, the main agent's TaskStop at 18
 *    and 19, no Stop at all until the relaunch (Workflow with
 *    `resumeFromRunId` at 24 and 25), the 3 interrupted pieces of work
 *    started again at 26 to 28. The recording goes on to stop and relaunch a
 *    second time (36, 42): not part of this row.
 */
import { expect } from 'vitest'
import { MOMENT_SLACK_S } from '../../helpers/platform.js'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { OUTCOME_NO_STOP } from '../../../src/subagent-endings.js'
import { recordedSession, RECORDED_HOOK_EVENTS } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_WITH_SUMMARY } from '../../../src/subagent-endings.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { type Fx8World } from './journal-workflow-continuity-fx8.steps.js'
import { yesterdayLocal, sql, fire, readRunAt, headOf, lanesOf, laneRowsOf } from './journal-workflow-continuity-ends.steps.js'

void RECORDED_HOOK_EVENTS

export interface Fx9World extends Fx8World {
  /** The recording a fx9 scenario replays, its first lines, and the moments the steps fired them at. */
  f9?: { version: string; file: string; events: Array<Record<string, unknown>>; run: string; names: Record<string, string>; at: Record<string, number>; before?: Record<string, unknown> }
}

const V332 = '2.1.332'
const BASE = (): number => yesterdayLocal(10)
const momentOf = (i: number): number => BASE() + i

/** Replay a recording's lines 0 to `upTo` as the client sent them, line i at BASE + i, and keep its one workflow's ids ("s1".. in the order it starts them). */
async function replayFirst(w: Fx9World, file: string, upTo: number): Promise<NonNullable<Fx9World['f9']>> {
  await openCaptureWorld(w)
  const events = recordedSession(V332, file)
  fire(w, events, 0, upTo, momentOf(0))
  await drainStaging(w)
  const launches = events.slice(0, upTo + 1).flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launches, 'one workflow launch in the replayed part').toHaveLength(1)
  const started = events.slice(0, upTo + 1).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  const f9 = { version: V332, file, events, run: launches[0]!.run, names: Object.fromEntries(started.map((id, i) => [`s${i + 1}`, id])), at: {} as Record<string, number> }
  w.f9 = f9
  return f9
}

/** The first line at or after `from` whose event is `name` (and which `pick` takes). */
function lineOf(events: Array<Record<string, unknown>>, name: string, from = 0, pick: (e: Record<string, unknown>) => boolean = () => true): number {
  const i = events.findIndex((e, n) => n >= from && e['hook_event_name'] === name && pick(e))
  expect(i, `the recording holds no ${name} from line ${from}`).toBeGreaterThan(-1)
  return i
}

const listOf = (e: Record<string, unknown>): string[] =>
  (Array.isArray(e['background_tasks']) ? (e['background_tasks'] as Array<Record<string, unknown>>) : []).map((t) => String(t['id']))

export const workflowContinuityFx9Definer = (reg: Registry<Fx9World>): void => {
  // ── a compaction while a workflow runs (D650) ─────────────────────
  const COMPACT = 'compact-during-workflow.ndjson'

  reg.define(/^a workflow whose run "r1" has 3 subagents, 1 ended and 2 not yet ended, each with a lane$/, async (w: Fx9World) => {
    const events = recordedSession(V332, COMPACT)
    const f9 = await replayFirst(w, COMPACT, lineOf(events, 'PreCompact') - 1)
    const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w, 'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ?', f9.run)
    expect(lanes.map((l) => l.agent_id).sort()).toEqual(Object.values(f9.names).sort())
    expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id)).toEqual([f9.names['s1']])
    expect(lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id).sort()).toEqual([f9.names['s2']!, f9.names['s3']!].sort())
    // Each has a lane of its own: its registration, and rows written under it (the fast one's call and hand-back).
    expect(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", f9.names['s1']!)[0]!.n).toBeGreaterThan(0)
    f9.at['read'] = momentOf(lineOf(events, 'PostCompact')) + 600
    f9.before = await readRunAt(w, f9.run, f9.at['read']!)
  })

  reg.define(/^the conversation is compacted and the compaction ends, the client's summarizer making its report$/, async (w: Fx9World) => {
    const f9 = w.f9!
    const pre = lineOf(f9.events, 'PreCompact')
    const post = lineOf(f9.events, 'PostCompact')
    // PreCompact, the summarizer's SubagentStop (agent_type ""), SessionStart (compact), PostCompact: the client's own events.
    expect(f9.events.slice(pre, post + 1).map((e) => [e['hook_event_name'], e['agent_type'] ?? null, e['source'] ?? null])).toEqual([
      ['PreCompact', null, null], ['SubagentStop', '', null], ['SessionStart', null, 'compact'], ['PostCompact', null, null]])
    fire(w, f9.events, pre, post, momentOf(pre))
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the run "r1" sees the same 3 lanes and the counts 1 ended and 2 "not yet ended" as before the compaction$/, async (w: Fx9World) => {
    const f9 = w.f9!
    const read = await readRunAt(w, f9.run, f9.at['read']!)
    const head = headOf(read) as unknown as { counts: Record<string, number> }
    const before = f9.before!
    // What the read says now is what it said before the compaction ...
    expect(JSON.stringify(read)).toBe(JSON.stringify(before))
    // ... and that was the 3 lanes of the run's 3 subagents, 1 ended with its reply, 2 not yet ended.
    expect(head.counts['subagents']).toBe(3)
    expect(head.counts['ended_with_a_summary']).toBe(1)
    expect(head.counts[OUTCOME_LIVE]).toBe(2)
    const lanes = lanesOf(read)
    expect(lanes.map((l) => [l.agent_id, l.outcome]).sort()).toEqual([
      [f9.names['s1']!, OUTCOME_WITH_SUMMARY], [f9.names['s2']!, OUTCOME_LIVE], [f9.names['s3']!, OUTCOME_LIVE]].sort())
  })

  reg.define(/^a reader of the store by plain SQL finds the summarizer's report marked as the client's side call, the compaction's summary as one entry of the client's own, and neither among the 3 subagents of "r1"$/, (w: Fx9World) => {
    const f9 = w.f9!
    const summarizer = f9.events[lineOf(f9.events, 'PreCompact') + 1]!
    expect(summarizer['hook_event_name']).toBe('SubagentStop')
    const report = String(summarizer['last_assistant_message'])
    expect(report.length).toBeGreaterThan(200)
    const rows = sql<{ content: string; metadata_json: string }>(w, "SELECT content, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'client-side-call'")
      .map((r) => ({ text: decodeContent(r.content), meta: JSON.parse(r.metadata_json) as Record<string, unknown> }))
    // The report is kept whole, fenced as the client's side call, written by the client (so is the one-word report of the client's other helper, "/compact", at line 12; D1612).
    const internal = f9.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === '').map((e) => String(e['last_assistant_message']))
    expect(internal).toHaveLength(2)
    expect(rows.map((r) => r.text).sort()).toEqual(internal.sort())
    expect(rows.map((r) => r.text)).toContain(report)
    for (const r of rows) expect(r.meta['_writer']).toBe('claude-code')
    // D1640: the compaction's own summary, from PostCompact alone, is ONE
    // row beside them: the client's text, written by the client, no agent
    // id, the summarizer's stop left as it was (nothing joined the two).
    const post = f9.events[lineOf(f9.events, 'PostCompact')]!
    expect(String(post['compact_summary'])).toBe(report)
    const summaries = sql<{ content: string; metadata_json: string }>(w, "SELECT content, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'compaction-summary'")
      .map((r) => ({ text: decodeContent(r.content), meta: JSON.parse(r.metadata_json) as Record<string, unknown> }))
    expect(summaries.map((r) => r.text)).toEqual([String(post['compact_summary'])])
    expect(summaries[0]!.meta['_writer']).toBe('claude-code')
    expect(summaries[0]!.meta['_writer_agent_id']).toBeUndefined()
    // No subagent summary holds it, and it is no lane of the run: the run's lanes are the 3 it started.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND content LIKE '<analysis>%'")).toEqual([])
    const lanes = sql<{ agent_id: string }>(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ?', f9.run)
    expect(lanes.map((l) => l.agent_id).sort()).toEqual(Object.values(f9.names).sort())
    expect(sql(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', String(summarizer['agent_id']))).toEqual([])
  })

  // ── a workflow launched before a /clear, stopped in the new session (D610) ──
  // The Given and the Then are the outline's, bound in the fx8 steps (the
  // Given takes this recording for this row).

  reg.define(/^the workflow is stopped in the session "S2" before it finishes$/, async (w: Fx9World) => {
    const events = w.fxRec!.events
    const { end, list } = w.fxLine! as { end: number; list: number }
    const stop = lineOf(events, 'PreToolUse', end, (e) => e['tool_name'] === 'TaskStop')
    // The main agent's own call of the client's stop tool, in S2, naming the workflow's task.
    expect(events[stop]).toMatchObject({ session_id: w.weSessions!['S2'], tool_name: 'TaskStop', tool_input: { task_id: w.weRun!.task } })
    expect(events[stop]!['agent_id']).toBeUndefined()
    expect(events[stop + 1]).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'TaskStop', tool_response: { task_id: w.weRun!.task, task_type: 'local_workflow' } })
    // Up to the list: the S2 turn, the call, its answer. No subagent stops, no result.
    expect(events.slice(end + 2, list).some((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === 'workflow-subagent')).toBe(false)
    fire(w, events, end + 2, list - 1, momentOf(end + 2))
    await drainStaging(w)
    // The call is not a list: the journal has noticed nothing yet, and "s2" and "s3" are not yet ended.
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ ended_at: null, unlisted_at: null }])
    const working = sql<{ agent_id: string }>(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL AND ended IS NULL', w.weRun!.run)
    expect(working.map((l) => l.agent_id).sort()).toEqual([w.weRun!.names['s2']!, w.weRun!.names['s3']!].sort())
  })

  reg.define(/^the client's next list in the session "S2" no longer names that workflow and no result has arrived for it$/, async (w: Fx9World) => {
    const events = w.fxRec!.events
    const list = w.fxLine!['list']!
    expect(events[list]).toMatchObject({ hook_event_name: 'Stop', session_id: w.weSessions!['S2'] })
    expect(listOf(events[list]!), 'the list names no task').toEqual([])
    expect(events.slice(0, list + 1).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null), 'no result has arrived').toBe(false)
    fire(w, events, list, list, momentOf(list))
    await drainStaging(w)
    const [launch] = sql<{ unlisted_at: number | null }>(w, 'SELECT unlisted_at FROM workflow_launches WHERE run = ?', w.weRun!.run)
    expect(launch!.unlisted_at, 'the launch was dropped at the list').toBeTypeOf('number')
    expect(launch!.unlisted_at! - momentOf(list), 'the moment is the list\'s').toBeGreaterThanOrEqual(0)
    expect(launch!.unlisted_at! - momentOf(list)).toBeLessThan(MOMENT_SLACK_S)
    w.weAt = { ...w.weAt, noticed: launch!.unlisted_at! }
  })

  // ── a run that has ended, relaunched (D540) ───────────────────────

  const RELAUNCH = 'stop-turn-relaunch.ndjson'
  const stateOf = async (w: Fx9World, at: number): Promise<{ state: unknown; noticed: unknown }> => {
    const facts = headOf(await readRunAt(w, w.f9!.run, at)).facts
    return { state: facts['state'], noticed: facts['noticed_at'] }
  }

  reg.define(/^a workflow's run "r1" that reads "stopped before finishing"$/, async (w: Fx9World) => {
    const events = recordedSession(V332, RELAUNCH)
    const stop = lineOf(events, 'PreToolUse', 0, (e) => e['tool_name'] === 'TaskStop')
    const list = lineOf(events, 'Stop', stop)
    expect(listOf(events[list]!), 'the turn after the stop lists no task').toEqual([])
    const f9 = await replayFirst(w, RELAUNCH, list)
    f9.at['list'] = momentOf(list)
    // The run reads as stopped, at the moment of the list: no result arrived, no relaunch yet.
    const stopped = await stateOf(w, momentOf(list) + 600)
    expect(stopped.state).toBe('stopped before finishing')
    const noticedAt = Date.parse(String(stopped.noticed)) / 1000
    expect(noticedAt - momentOf(list), 'noticed at the list\'s moment').toBeGreaterThanOrEqual(0)
    expect(noticedAt - momentOf(list)).toBeLessThan(MOMENT_SLACK_S)
    expect(sql(w, 'SELECT task_id, ended_at FROM workflow_launches WHERE run = ?', f9.run)).toEqual([{ task_id: expect.any(String), ended_at: null }])
  })

  reg.define(/^the workflow is relaunched, naming the run "r1"$/, async (w: Fx9World) => {
    const f9 = w.f9!
    const first = lineOf(f9.events, 'UserPromptSubmit', f9.at['list']! - momentOf(0) + 1)
    const launch = lineOf(f9.events, 'PostToolUse', first, (e) => e['tool_name'] === 'Workflow')
    // The main agent's own call of the client's workflow tool, naming the run it resumes.
    expect(f9.events[launch - 1]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Workflow', tool_input: { resumeFromRunId: f9.run } })
    const again = workflowLaunchOf(f9.events[launch]!['tool_name'], f9.events[launch]!['tool_response'])
    expect(again, 'the relaunch answered with a launch').not.toBeNull()
    expect(again!.run, 'the same run').toBe(f9.run)
    expect(again!.taskId, 'under a task of its own').not.toBe(sql<{ task_id: string }>(w, 'SELECT task_id FROM workflow_launches WHERE run = ?', f9.run)[0]!.task_id)
    fire(w, f9.events, first - 1, launch, momentOf(first - 1))
    await drainStaging(w)
    f9.at['relaunch'] = momentOf(launch)
  })

  reg.define(/^an agent that reads the run "r1" sees it open again$/, async (w: Fx9World) => {
    const f9 = w.f9!
    expect(await stateOf(w, f9.at['relaunch']! + 600)).toEqual({ state: 'open', noticed: undefined })
    // The run is one run, launched twice: the first launch still has its stop, the relaunch is the open one.
    const launches = sql<{ task_id: string; unlisted_at: number | null; ended_at: number | null }>(w, 'SELECT task_id, unlisted_at, ended_at FROM workflow_launches WHERE run = ? ORDER BY launched_at, rowid', f9.run)
    expect(launches).toHaveLength(2)
    expect(launches.map((l) => [l.unlisted_at !== null, l.ended_at])).toEqual([[true, null], [false, null]])
  })

  // ── a relaunch before any list, 3 unfinished (D616) ───────────────
  // The shared steps of the outline (no list seen, the run reopened and no
  // second run, each piece of work started again as a new subagent, the
  // replayed ones' rows) are the fx8 steps, over the world fields set here.

  const TWICE = { version: '2.1.328', file: 'workflow-relaunched-twice-none-replayed.ndjson' }

  reg.define(/^a workflow whose run "r1" of (?:3) subagents was stopped with (?:0) finished, each with a summary, and (?:3) in the middle of their work$/, async (w: Fx9World) => {
    await openCaptureWorld(w)
    const events = recordedSession(TWICE.version, TWICE.file)
    // The launches of the recording, each with the agents started after it before the next launch.
    const launches: Array<{ run: string; task: string; line: number; agents: string[]; version: string }> = []
    events.forEach((e, i) => {
      if (e['hook_event_name'] === 'PostToolUse') {
        const l = workflowLaunchOf(e['tool_name'], e['tool_response'])
        if (l !== null) launches.push({ run: l.run, task: l.taskId!, line: i, agents: [], version: TWICE.version })
      }
      if (e['hook_event_name'] === 'SubagentStart' && launches.length > 0) launches[launches.length - 1]!.agents.push(String(e['agent_id']))
    })
    expect(launches.length, 'the recording launches the run, then relaunches it twice').toBe(3)
    expect(new Set(launches.map((l) => l.run)).size, 'one run').toBe(1)
    const stop = lineOf(events, 'PreToolUse', 0, (e) => e['tool_name'] === 'TaskStop')
    expect(events[stop]).toMatchObject({ tool_input: { task_id: launches[0]!.task } })
    // The relaunch's own call (its PreToolUse) is the line before its result.
    const relaunch = launches[1]!.line - 1
    expect(events[relaunch]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Workflow', tool_input: { resumeFromRunId: launches[0]!.run } })
    fire(w, events, 0, relaunch - 1, momentOf(0))
    await drainStaging(w)
    w.fxRec = { version: TWICE.version, file: TWICE.file, events }
    w.fxLaunches = launches
    w.fxLine = { stop, relaunch }
    w.fxAt = {}
    w.fxBefore = {}
    w.weRun = { run: launches[0]!.run, task: launches[0]!.task, names: Object.fromEntries(launches[0]!.agents.map((id, i) => [`s${i + 1}`, id])), events }
    w.weSessions = { S1: String(events[0]!['session_id']) }
    // 0 finished: no lane has stopped, none holds a row (each is inside a call that never returned); the launch is open.
    expect(launches[0]!.agents).toHaveLength(3)
    const lanes = sql<{ agent_id: string; stopped_at: number | null }>(w, 'SELECT agent_id, stopped_at FROM session_registry WHERE workflow_run = ?', w.weRun.run)
    expect(lanes).toHaveLength(3)
    expect(lanes.filter((l) => l.stopped_at !== null)).toEqual([])
    for (const n of ['s1', 's2', 's3']) expect(laneRowsOf(w, w.weRun.names[n]!), `${n} is inside a call that never returned`).toEqual([])
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', w.weRun.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  })

  reg.define(/^the relaunch arrives, naming the run "r1", and the client starts the (?:3) interrupted pieces of work again and replays the (?:0) from their saved results$/, async (w: Fx9World) => {
    const events = w.fxRec!.events
    const relaunch = w.fxLine!['relaunch']!
    const [first, second] = w.fxLaunches!
    expect(events[relaunch]).toMatchObject({ tool_name: 'Workflow', tool_input: { resumeFromRunId: first!.run } })
    // The client starts three new pieces of work; none of the earlier launch's agents is among them and nothing is replayed (no stop between the relaunch and its starts).
    expect(second!.agents).toHaveLength(3)
    expect(second!.agents.filter((id) => first!.agents.includes(id))).toEqual([])
    const lastStart = Math.max(...second!.agents.map((id) => events.findIndex((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === id)))
    expect(events.slice(relaunch, lastStart + 1).some((e) => e['hook_event_name'] === 'SubagentStop')).toBe(false)
    fire(w, events, relaunch, lastStart, momentOf(relaunch))
    await drainStaging(w)
    const [, launch] = sql<{ launched_at: number }>(w, 'SELECT launched_at FROM workflow_launches WHERE run = ? ORDER BY launched_at, rowid', first!.run)
    expect(launch!.launched_at - momentOf(second!.line), 'the relaunch\'s launch is at its line\'s moment').toBeGreaterThanOrEqual(0)
    expect(launch!.launched_at - momentOf(second!.line)).toBeLessThan(MOMENT_SLACK_S)
    w.fxAt!['relaunch'] = launch!.launched_at
  })
}

/**
 * D616's sentence, for any number of unfinished subagents (rows 3|1|2 and
 * 3|0|3 of the outline): a relaunch before any list settles the earlier
 * launch's unfinished subagents at the relaunch, each "ended without a stop
 * event", and settles no other. The earlier launch's lanes are all read:
 * exactly `n` of them read as settled at the relaunch, and every other lane
 * of that launch (the finished ones) still reads with its summary.
 */
export const workflowContinuityFx9HeldDefiner = (reg: Registry<Fx9World>): void => {
  reg.define(/^an agent that reads the run "r1" sees the (\d+) subagents of the earlier launch "ended without a stop event", each settled at the moment of the relaunch$/, async (w: Fx9World, n: unknown) => {
    const first = w.fxLaunches![0]!
    const read = await readRunAt(w, first.run, w.fxAt!['relaunch']! + 600)
    const lanes = first.agents.map((id) => {
      const lane = lanesOf(read).find((l) => l.agent_id === id)
      expect(lane, `the read names the earlier launch's lane ${id}`).toBeDefined()
      return lane!
    })
    const settled = lanes.filter((l) => l.outcome === OUTCOME_NO_STOP)
    expect(settled).toHaveLength(Number(n))
    for (const lane of settled) expect(lane.settledAt).toBe(w.fxAt!['relaunch'])
    // Every other lane of the earlier launch finished before the relaunch and is not settled by it.
    for (const lane of lanes.filter((l) => !settled.includes(l))) expect(lane.outcome).toBe(OUTCOME_WITH_SUMMARY)
  })
}
