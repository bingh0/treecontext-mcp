/**
 * journal-workflows, unit fx9-bind-workflows (2026-11-27): the rows that
 * waited for a recording, bound from the 25 sessions typed by a script
 * (D1223) and ingested under tests/fixtures/claude-code-hooks/2.1.332
 * (README there: each entry names its script, drive/scenarios/<name>.py).
 *
 * Every Given is what Claude Code 2.1.332 did, replayed event by event
 * through the commands of the block install writes; no payload is written
 * by hand and none is repeated. Where a recording holds more than one
 * launch in turns of its own, a scenario is bound to one turn: the events
 * before the first prompt (the session's start) and the turn's own events,
 * each fired as recorded. Nothing the client sent is changed.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { openRunWorld, briefFor } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS, type ReplayedEvent } from '../standins.js'
import { NOTICED_BY_FAILURE_EVENT, NOTICED_BY_WORKFLOW_RESULT, OUTCOME_NO_STOP, OUTCOME_LIVE, RESUMED_KIND } from '../../../src/subagent-endings.js'
import { WORKFLOW_SUBAGENT_TYPE, workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import {
  type WorkflowsWorld, type RecordedWorkflow, type LaneOfRead, startedAgents, sql, runFileLabels, namedByLabel, agentReadsRunWhole,
  laneOfRead, replayUntilResult, replayFromResult, hookClockAt, yesterdayAt, timeOfDay, emittedBeside,
} from './journal-workflows.steps.js'

export const FX9_VERSION = '2.1.332'

/** The turns of a recorded session: the lines of its UserPromptSubmit events
 *  that a developer (a script typing at the terminal) made, never a
 *  notification the client delivered. */
export const turnLines = (events: Array<Record<string, unknown>>): number[] => events.flatMap((e, i) => (
  e['hook_event_name'] === 'UserPromptSubmit' && !/^\s*<(task-notification|agent-message)/.test(String(e['prompt'])) ? [i] : []))

/**
 * The recording's `k`th turn that launches a workflow, as one recorded
 * workflow: the session's start (the events before the first prompt) and
 * that turn's events, the launch and its result among them. A recording of
 * one turn is itself. `launchOf` picks the `j`th launch of the turn.
 */
export function turnWindow(file: string, k: number, j = 0): RecordedWorkflow {
  const all = recordedSession(FX9_VERSION, file)
  const turns = turnLines(all)
  const hasLaunch = (from: number, to: number): number[] => all.flatMap((e, i) => (i >= from && i < to && e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
  const spans = turns.map((t, n) => ({ from: t, to: turns[n + 1] ?? all.length })).filter((s) => hasLaunch(s.from, s.to).length > 0)
  expect(spans.length, `${file}: turn ${k} launches no workflow`).toBeGreaterThan(k)
  const span = spans[k]!
  const events = [...all.slice(0, turns[0]!), ...all.slice(span.from, span.to)]
  const offset = turns[0]! - span.from
  const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
  expect(launches.length, `${file}: turn ${k} launches ${launches.length} workflows, j = ${j}`).toBeGreaterThan(j)
  const launch = workflowLaunchOf(events[launches[j]!]!['tool_name'], events[launches[j]!]!['tool_response'])!
  const results = events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId ? [i] : []))
  expect(results, `${file}: not one result for the launch's task`).toHaveLength(1)
  void offset
  return { file, events, launchLine: launches[j]!, resultLine: results[0]!, run: launch.run, taskId: launch.taskId!, label: launch.label! }
}

/** Every event of a window fired through install's commands, each at its own
 *  moment of the hook's clock (a second after the one before it, yesterday),
 *  so a row's event time is told from the moment the journal stored it.
 *  `to` is exclusive. */
export function replayClocked(w: WorkflowsWorld, from: number, to: number): ReplayedEvent[] {
  const wf = w.wf!
  const base = yesterdayAt('10:00:00')
  const out: ReplayedEvent[] = []
  for (let i = from; i < to && i < wf.events.length; i++) {
    out.push(...replayRecordedSession(w, wf.events, { lines: (l) => l === i, env: { ...hookClockAt(base + i), TC_HOOK_CLOCK_FROZEN: '1' } }))
  }
  w.fired = [...(w.fired ?? []), ...out]
  return out
}
export const clockOf = (line: number): number => yesterdayAt('10:00:00') + line

const eventsOf = (wf: RecordedWorkflow, name: string, agent?: string | null): Array<Record<string, unknown>> => wf.events.filter((e) => e['hook_event_name'] === name
  && (agent === undefined || (agent === null ? e['agent_id'] === undefined : e['agent_id'] === agent)))

/** What a subagent ended with, as the client gave it: the `message` of its
 *  SubagentHandback call (how 2.1.332 delivers a report, the stop's own
 *  text being only its closing words, if any) or, with none, the text of
 *  its stop. Null where it left neither. */
export const finalMessageOf = (wf: RecordedWorkflow, id: string): string | null => {
  const handback = wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === id)
  const said = handback.length > 0 ? String((handback[handback.length - 1]!['tool_input'] as Record<string, unknown>)['message'] ?? '') : ''
  if (said.trim() !== '') return said
  const stops = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
  const text = stops.length > 0 ? String(stops[stops.length - 1]!['last_assistant_message'] ?? '') : ''
  return text.trim() !== '' ? text : null
}

export const workflowsFx9Definer = (reg: Registry<WorkflowsWorld>): void => {
  // ── D509: subagents making the identical call keep a row each ───────
  // r2-identical-read-twice: a workflow of 2 (wread2) and then one of 3
  // (wread3), one session, two turns. In each, every subagent reads
  // /probe/work/src/auth.ts, "a1" a second time (its calls: Read, a Bash
  // echo, Read), and the main agent reads it once; every Read has the same
  // input. The label of each subagent is the script's, read from the
  // client's own run file.
  reg.define(/^a workflow of (2|3) default subagents, each of which reads the file "(src\/auth\.ts)" with the identical tool call and ends with a final message$/, async (w: WorkflowsWorld, n: unknown, file: unknown) => {
    const size = Number(n)
    const wf = turnWindow('r2-identical-read-twice.ndjson', size === 2 ? 0 : 1)
    w.wf = wf
    const starts = eventsOf(wf, 'SubagentStart')
    expect(starts).toHaveLength(size)
    for (const e of starts) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    w.named = namedByLabel(FX9_VERSION, wf, Array.from({ length: size }, (_, i) => `a${i + 1}`))
    const reads = wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read')
    const inputs = new Set(reads.map((e) => JSON.stringify(e['tool_input'])))
    expect([...inputs], 'every Read has the one input').toEqual([JSON.stringify({ file_path: `/probe/work/${String(file)}` })])
    for (const id of Object.values(w.named)) {
      expect(reads.filter((e) => e['agent_id'] === id).length, id).toBeGreaterThanOrEqual(1)
      const stops = eventsOf(wf, 'SubagentStop', id)
      expect(stops).toHaveLength(1)
      expect(finalMessageOf(wf, id), `${id} ended with a final message`).not.toBeNull()
    }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, FX9_VERSION, wf.file)
    w.fired = []
    replayClocked(w, 0, wf.resultLine)
  })

  reg.define(/^the main agent reads "(src\/auth\.ts)" with the identical tool call within the dedup window$/, (w: WorkflowsWorld, file: unknown) => {
    const wf = w.wf!
    const main = wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === undefined)
    expect(main, 'the main agent made one Read').toHaveLength(1)
    expect(main[0]!['tool_input']).toEqual({ file_path: `/probe/work/${String(file)}` })
    expect(wf.events.indexOf(main[0]!)).toBeLessThan(wf.resultLine)
  })

  reg.define(/^the subagent "(a1)" reads "(src\/auth\.ts)" with the identical tool call a second time within the dedup window$/, (w: WorkflowsWorld, name: unknown, file: unknown) => {
    const id = w.named![String(name)]!
    const mine = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === id)
    expect(mine).toHaveLength(2)
    for (const e of mine) expect(e['tool_input']).toEqual({ file_path: `/probe/work/${String(file)}` })
    expect(new Set(mine.map((e) => e['tool_use_id'])).size, 'two calls, two call ids').toBe(2)
  })

  interface ReadRow { agent: string | null; writer: string | null; use: string; at: number }
  const readRows = (w: WorkflowsWorld): ReadRow[] => sql<ReadRow>(w,
    `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
            json_extract(metadata_json, '$.tool_use_id') AS use, created_at AS at
       FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Read' ORDER BY created_at, rowid`)

  reg.define(/^a reader of the store by plain SQL finds a row for that call in each of the (2|3) subagents' lanes, each naming its own subagent as the writer and carrying its own time$/, async (w: WorkflowsWorld, n: unknown) => {
    await drainStaging(w)
    const rows = readRows(w)
    const ids = Object.values(w.named!)
    expect(ids).toHaveLength(Number(n))
    for (const id of ids) {
      const mine = rows.filter((r) => r.agent === id)
      expect(mine.length, `a row of ${id}`).toBeGreaterThanOrEqual(1)
      for (const r of mine) {
        expect(r.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id}`)
        // The moment its event happened, the hook's, never the drain's.
        const line = w.wf!.events.findIndex((e) => e['tool_use_id'] === r.use && e['hook_event_name'] === 'PostToolUse')
        expect(line, `the recorded call of ${r.use}`).toBeGreaterThan(-1)
        expect(timeOfDay(r.at)).toBe(timeOfDay(clockOf(line)))
      }
    }
    // No row of the call in a lane no subagent of the run has.
    expect(rows.filter((r) => r.agent !== null && !ids.includes(r.agent))).toEqual([])
  })

  reg.define(/^the reader finds one row for that call in the main agent's lane and two in the lane of "(a1)", each with its own call id$/, (w: WorkflowsWorld, a1: unknown) => {
    const rows = readRows(w)
    const main = rows.filter((r) => r.agent === null)
    expect(main).toHaveLength(1)
    const mainCall = w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === undefined)!
    expect(main[0]!.use).toBe(String(mainCall['tool_use_id']))
    // The main agent's row names no subagent as its writer (its rows carry none, src/references.ts).
    expect(main[0]!.writer).toBeNull()
    const id = w.named![String(a1)]!
    const mine = rows.filter((r) => r.agent === id)
    expect(mine).toHaveLength(2)
    const recorded = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === id).map((e) => String(e['tool_use_id'])).sort()
    expect(mine.map((r) => r.use).sort()).toEqual(recorded)
    // Every other subagent: its one row.
    for (const other of Object.values(w.named!).filter((x) => x !== id)) expect(rows.filter((r) => r.agent === other), other).toHaveLength(1)
  })

  // ── D525: two overlapping workflows keep identical calls apart ──────
  // r6-two-workflows-identical-read (2.1.332): A of 3 (a1..a3) and B of 2
  // (b1, b2) launched in one message; a1 and b1 each pause 3 s, then Read
  // /probe/work/src/auth.ts with the same input, about a second apart and
  // no other Read between; B's result arrives first, then A's.
  interface Two { a: { run: string; task: string; label: string; line: number }; b: { run: string; task: string; label: string; line: number }; resA: number; resB: number }
  const twoOf = (w: WorkflowsWorld): Two => (w as WorkflowsWorld & { two?: Two }).two!
  reg.define(/^workflow "A" with (3) subagents and workflow "B" with (2) subagents running at once$/, async (w: WorkflowsWorld, na: unknown, nb: unknown) => {
    const file = 'r6-two-workflows-identical-read.ndjson'
    const events = recordedSession(FX9_VERSION, file)
    const ls = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [{ i, l: workflowLaunchOf(e['tool_name'], e['tool_response'])! }] : []))
    expect(ls.map((x) => x.l.label)).toEqual(['wa3', 'wb2'])
    const res = (t: string | null): number => events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === t)
    const two: Two = {
      a: { run: ls[0]!.l.run, task: ls[0]!.l.taskId!, label: ls[0]!.l.label!, line: ls[0]!.i }, b: { run: ls[1]!.l.run, task: ls[1]!.l.taskId!, label: ls[1]!.l.label!, line: ls[1]!.i },
      resA: res(ls[0]!.l.taskId), resB: res(ls[1]!.l.taskId),
    }
    expect(two.resB, 'B finishes first').toBeGreaterThan(-1)
    expect(two.resA).toBeGreaterThan(two.resB)
    ;(w as WorkflowsWorld & { two?: Two }).two = two
    w.wf = { file, events, launchLine: two.b.line, resultLine: two.resB, run: two.b.run, taskId: two.b.task, label: two.b.label }
    w.runA = two.a.run
    const labels = (run: string): Map<string, string> => runFileLabels(FX9_VERSION, { ...w.wf!, run })
    expect(labels(two.a.run).size).toBe(Number(na))
    expect(labels(two.b.run).size).toBe(Number(nb))
    const ids = new Map([...labels(two.a.run), ...labels(two.b.run)].map(([id, label]) => [label, id]))
    w.named = Object.fromEntries(['a1', 'a2', 'a3', 'b1', 'b2'].map((n) => [n, ids.get(n)!]))
    await openCaptureWorld(w)
    clientRunFilesBeside(w, FX9_VERSION, file)
  })

  reg.define(/^the subagent "(a1)" of "A" and the subagent "(b1)" of "B" read the file "(src\/auth\.ts)" with the identical tool call at the same moment$/, (w: WorkflowsWorld, a: unknown, b: unknown, file: unknown) => {
    const events = w.wf!.events
    const reads = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' ? [i] : []))
    expect(reads, 'two Reads in the session, nothing between them').toHaveLength(2)
    expect(reads.map((i) => events[i]!['agent_id'])).toEqual([w.named![String(a)], w.named![String(b)]].sort((x, y) => (events.findIndex((e) => e['agent_id'] === x && e['tool_name'] === 'Read') - events.findIndex((e) => e['agent_id'] === y && e['tool_name'] === 'Read'))))
    for (const i of reads) expect(events[i]!['tool_input']).toEqual({ file_path: `/probe/work/${String(file)}` })
    // Both still before B's result, so both launches are open when they read.
    expect(Math.max(...reads)).toBeLessThan(twoOf(w).resB)
    replayRecordedSession(w, events, { lines: (l) => l < twoOf(w).resB })
  })

  reg.define(/^the result of "B" arrives, and then the result of "A"$/, async (w: WorkflowsWorld) => {
    const two = twoOf(w)
    const fired = replayRecordedSession(w, w.wf!.events, { lines: (l) => l >= two.resB })
    ;(w as WorkflowsWorld & { besideA?: string | null }).besideA = emittedBeside(fired, two.resA)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds one row for that call in the lane of "(a1)" and one in the lane of "(b1)"$/, (w: WorkflowsWorld, a: unknown, b: unknown) => {
    const two = twoOf(w)
    const rows = sql<{ agent: string; writer: string; run: string; use: string }>(w,
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
              json_extract(metadata_json, '$._writer_run') AS run, json_extract(metadata_json, '$.tool_use_id') AS use
         FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Read'`)
    expect(rows).toHaveLength(2)
    for (const [name, run] of [[String(a), two.a.run], [String(b), two.b.run]] as const) {
      const id = w.named![name]!
      const mine = rows.filter((r) => r.agent === id)
      expect(mine, name).toHaveLength(1)
      expect(mine[0]!.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id}`)
      expect(mine[0]!.run).toBe(run)
      const recorded = w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === id)!
      expect(mine[0]!.use).toBe(String(recorded['tool_use_id']))
    }
  })

  reg.define(/^an agent that reads the run for "A" sees it closed, listing (3) subagents ended$/, async (w: WorkflowsWorld, n: unknown) => {
    const read = await agentReadsRunWhole(w, twoOf(w).a.run)
    const lanes = (read['lanes'] ?? []) as LaneOfRead[]
    expect(lanes.map((l) => l.agent_id).sort()).toEqual(['a1', 'a2', 'a3'].map((x) => w.named![x]!).sort())
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect(l.outcome, l.agent_id).toBe('ended with a summary')
    expect((read['run_read'] as { facts: { state: string } }).facts.state).toBe('closed')
    // Each run closed by its own result: two close rows, one for each launch's task, B's first.
    const closes = sql<{ run: string; task: string; at: number }>(w, "SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.task_id') AS task, created_at AS at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' ORDER BY created_at, rowid")
    const two = twoOf(w)
    expect(closes.map((c) => [c.run, c.task])).toEqual([[two.b.run, two.b.task], [two.a.run, two.a.task]])
  })

  reg.define(/^the line the journal emits beside the result of "A" counts (3) subagents$/, (w: WorkflowsWorld, n: unknown) => {
    const line = (w as WorkflowsWorld & { besideA?: string | null }).besideA
    expect(line, 'a line beside A\'s result').toEqual(expect.any(String))
    expect(line!.split('\n')).toHaveLength(1)
    const two = twoOf(w)
    expect(line!.startsWith(`treecontext: workflow run "${two.a.run}" (label "${two.a.label}"): ${String(n)} subagents, `)).toBe(true)
    expect(line).not.toContain(two.b.run)
  })

  // ── D527: a workflow running a saved workflow is one run ────────────
  // r7-nested-0-1-and-1-0 (2.1.332): turn 1 launches parent0, which starts
  // no subagent of its own and runs child1.js (1 subagent); turn 2 launches
  // parent1 (1 subagent) running child0.js (0). The client's run record
  // (read as a file) groups the subagents by phase: the script's own phase,
  // and "▸ child..." for the saved workflow's. One launch each.
  const runRecordPhases = (version: string, wf: RecordedWorkflow): string[] => {
    const base = join(RECORDED_HOOK_EVENTS, version, 'run-files', wf.file.replace(/\.ndjson$/, ''))
    const session = readdirSync(base)[0]!
    const record = JSON.parse(readFileSync(join(base, session, 'workflows', `${wf.run}.json`), 'utf8')) as { workflowProgress: Array<Record<string, unknown>> }
    return record.workflowProgress.filter((p) => p['type'] === 'workflow_agent').map((p) => String(p['phaseTitle']))
  }
  reg.define(/^workflow "(A)" that starts (0|1) subagents of its own and runs the saved workflow "B" as one of its steps, which starts (1|0)$/, async (w: WorkflowsWorld, _name: unknown, outer: unknown, inner: unknown) => {
    const wf = turnWindow('r7-nested-0-1-and-1-0.ndjson', Number(outer) === 0 ? 0 : 1)
    w.wf = wf
    const phases = runRecordPhases(FX9_VERSION, wf)
    expect(phases.filter((p) => !p.startsWith('▸')), 'the launch\'s own subagents').toHaveLength(Number(outer))
    expect(phases.filter((p) => p.startsWith('▸')), 'the saved workflow\'s subagents').toHaveLength(Number(inner))
    expect(startedAgents(wf)).toHaveLength(Number(outer) + Number(inner))
    for (const e of eventsOf(wf, 'SubagentStart')) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    expect(wf.events.filter((e) => e['tool_name'] === 'Workflow' && e['hook_event_name'] === 'PostToolUse'), 'one launch').toHaveLength(1)
    // No run file is placed in the world: the one run comes from the hooks' events alone (D527).
    await openCaptureWorld(w)
    replayUntilResult(w)
  })

  // ── D483, D484: a subagent's final message alone is its summary; its lane can be queried ──
  // r9-four-calls-and-chapter (2.1.332): one workflow of 2. "a1" makes 4
  // Bash calls (echo step1 .. step4) and ends "2 files changed" (its
  // SubagentHandback report); "a2" makes one treecontext_insert with the
  // metadata {"kind": "chapter", "next_session": true} and the content
  // "auth reviewed; CSRF gap found", then ends "CSRF token mismatch". The
  // insert is made through this build's server at the recorded moment, as
  // the notes bindings do (the recording's reply is the probe machine's),
  // and the client's echo of it carries this build's reply.
  const R9 = 'r9-four-calls-and-chapter.ndjson'
  interface R9World { replies: Record<string, string>; session: string }
  const insertLines = (wf: RecordedWorkflow): number[] => wf.events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' ? [i] : []))

  /** The whole recorded session, each line fired through install's commands
   *  at the clock `at(i)` (null: real time); the recorded inserts are made
   *  through this build's server just after their PreToolUse. */
  const r9Replay = async (w: WorkflowsWorld, at: ((i: number) => number) | null): Promise<void> => {
    const wf = w.wf!
    const session = String(wf.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
    const state: R9World = { replies: {}, session }
    ;(w as WorkflowsWorld & { r9?: R9World }).r9 = state
    await mcpOver(w, { ccSessionId: session, projectDir: w.proj! })
    const inserts = new Set(insertLines(wf))
    for (let i = 0; i < wf.events.length; i++) {
      replayRecordedSession(w, wf.events, { lines: (l) => l === i, insertReplies: state.replies, ...(at !== null ? { env: { ...hookClockAt(at(i)), TC_HOOK_CLOCK_FROZEN: '1' } } : {}) })
      if (inserts.has(i)) {
        const pre = wf.events[i]!
        const res = await w.client!.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown> }) as { content: Array<{ text: string }> }
        state.replies[String(pre['tool_use_id'])] = res.content[0]!.text
      }
    }
    await drainStaging(w)
  }

  const r9Given = async (w: WorkflowsWorld, hourAgo: boolean): Promise<void> => {
    const wf = turnWindow(R9, 0)
    w.wf = wf
    const labels = namedByLabel(FX9_VERSION, wf, ['a1', 'a2'])
    w.named = labels
    // By the client's events: a1 four Bash calls, no chapter or checkpoint, ending "2 files changed".
    const calls = (id: string): Array<Record<string, unknown>> => wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id && e['tool_name'] !== 'SubagentHandback' && e['tool_name'] !== 'ToolSearch')
    expect(calls(labels['a1']!).map((e) => e['tool_name'])).toEqual(['Bash', 'Bash', 'Bash', 'Bash'])
    expect(finalMessageOf(wf, labels['a1']!)).toBe('2 files changed')
    expect(finalMessageOf(wf, labels['a2']!)).toBe('CSRF token mismatch')
    const writes = insertLines(wf).map((i) => wf.events[i]!)
    expect(writes).toHaveLength(1)
    expect(writes[0]!['agent_id']).toBe(labels['a2'])
    expect(writes[0]!['tool_input']).toEqual({ content: 'auth reviewed; CSRF gap found', metadata: { kind: 'chapter', next_session: true } })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, FX9_VERSION, wf.file)
    const n = wf.events.length
    const now = Math.floor(Date.now() / 1000)
    await r9Replay(w, hourAgo ? (i) => now - 3600 - (n - i) : null)
  }

  reg.define(/^a workflow subagent "(a1)" that made (4) tool calls and ended with the final message "(2 files changed)", writing no chapter and no checkpoint$/, async (w: WorkflowsWorld, ..._g: unknown[]) => { await r9Given(w, false) })

  reg.define(/^a workflow subagent "(a2)" that wrote a chapter summary reading "(auth reviewed; CSRF gap found)" and then ended with the final message "(CSRF token mismatch)"$/, (w: WorkflowsWorld, _n: unknown, chapter: unknown, final: unknown) => {
    // The session replayed for a1 holds a2: its chapter and its end, as recorded.
    const id = w.named!['a2']!
    expect(finalMessageOf(w.wf!, id)).toBe(String(final))
    const mine = sql<{ kind: string | null; text: string }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
    expect(mine.some((r) => r.kind === 'chapter' && r.text === String(chapter)), 'the chapter row of a2').toBe(true)
  })

  reg.define(/^a workflow subagent "(a1)" that made (4) tool calls and ended with the final message "(2 files changed)" an hour ago$/, async (w: WorkflowsWorld, ..._g: unknown[]) => { await r9Given(w, true) })

  /** A later session's query of one lane: scope all, the lane's id, oldest first. */
  const laneQuery = async (w: WorkflowsWorld, name: string): Promise<Array<Record<string, unknown>>> => {
    const later = await mcpOver(w, { ccSessionId: 'a-later-session-0001', projectDir: w.proj! })
    const read = parseTool(await later.callTool({ name: 'treecontext_query', arguments: { query: 'step 2 files changed Bash echo', top_k: 20, scope: 'all', sort_by: 'chronological', metadata_filter: { _writer_agent_id: w.named![name]! } } }))
    return (read['results'] ?? []) as Array<Record<string, unknown>>
  }
  const textOf = (h: Record<string, unknown>): string => `${String(h['content'] ?? h['preview'] ?? h['text'] ?? '')}`
  /** The commands of a1's calls in the order the client's events came (the client ran them side by side, so not always step1 first). */
  const a1CallOrder = (w: WorkflowsWorld): string[] => w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === w.named!['a1'] && e['tool_name'] === 'Bash')
    .map((e) => /echo (step\d)/.exec(String((e['tool_input'] as Record<string, unknown>)['command']))![1]!)
  const asked = new WeakMap<object, Array<Record<string, unknown>>>()

  reg.define(/^a later session queries the lane of "(a1)" and exports its last row$/, async (w: WorkflowsWorld, name: unknown) => {
    const hits = await laneQuery(w, String(name))
    asked.set(w, hits)
    const last = hits[hits.length - 1]!
    const exported = parseTool(await w.client!.callTool({ name: 'treecontext_export', arguments: { node_id: String(last['nodeId'] ?? last['node_id']) } }))
    ;(w as WorkflowsWorld & { exportedLast?: Record<string, unknown> }).exportedLast = exported
  })
  reg.define(/^a reader of the store by plain SQL reads the lane of "(a2)"$/, (w: WorkflowsWorld, name: unknown) => {
    w.reads = sql<{ kind: string | null; text: string }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind, CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", w.named![String(name)]!)
  })
  reg.define(/^the later session's query reply holds the (4) tool calls and the summary "(2 files changed)"$/, (w: WorkflowsWorld, n: unknown, summary: unknown) => {
    const hits = asked.get(w)!
    const tool = hits.filter((h) => /echo step\d/.test(textOf(h)))
    expect(tool).toHaveLength(Number(n))
    expect(tool.map((h) => /echo (step\d)/.exec(textOf(h))![1])).toEqual(a1CallOrder(w))
    expect(hits.filter((h) => textOf(h).includes(String(summary))).length).toBeGreaterThanOrEqual(1)
    expect(textOf(hits[hits.length - 1]!)).toContain(String(summary))
  })
  reg.define(/^the exported last row holds the final message "(2 files changed)"$/, (w: WorkflowsWorld, final: unknown) => {
    const x = (w as WorkflowsWorld & { exportedLast?: Record<string, unknown> }).exportedLast!
    const nodes = (x['nodes'] ?? (x['handoff'] as Record<string, unknown> | undefined)?.['nodes']) as Array<Record<string, unknown>>
    expect(nodes).toHaveLength(1)
    expect(String(nodes[0]!['content'])).toContain(String(final))
    expect((nodes[0]!['metadata'] as Record<string, unknown>)['kind']).toBe('subagent-summary')
  })
  reg.define(/^the reader finds the chapter "(auth reviewed; CSRF gap found)" and the summary "(CSRF token mismatch)" both in the lane$/, (w: WorkflowsWorld, chapter: unknown, summary: unknown) => {
    const rows = w.reads as Array<{ kind: string | null; text: string }>
    expect(rows.filter((r) => r.kind === 'chapter').map((r) => r.text)).toEqual([String(chapter)])
    expect(rows.filter((r) => r.kind === 'subagent-summary').map((r) => r.text)).toEqual([String(summary)])
  })

  reg.define(/^a later session queries the lane of "(a1)"$/, async (w: WorkflowsWorld, name: unknown) => { asked.set(w, await laneQuery(w, String(name))) })
  reg.define(/^the later session's query reply holds the (4) tool call rows of "(a1)", then the row of the client's hand-back call, and, after them, the row with "(2 files changed)", the last the lane holds$/, (w: WorkflowsWorld, n: unknown, _a1: unknown, summary: unknown) => {
    const hits = asked.get(w)!
    // The lane: the 4 Bash calls, then the call of the client's hand-back tool
    // (how 2.1.332 delivers the report: one more tool row, kept as captured),
    // then the summary row, the last the lane holds.
    expect(hits.map((h) => textOf(h).split('\n')[0]), 'the lane, oldest first').toEqual([...Array.from({ length: Number(n) }, () => 'Tool: Bash'), 'Tool: SubagentHandback', String(summary)])
    expect(hits.slice(0, Number(n)).map((h) => /echo (step\d)/.exec(textOf(h))?.[1])).toEqual(a1CallOrder(w))
    expect(textOf(hits[hits.length - 1]!)).toBe(String(summary))
    // An hour ago: the moments of the client's events, never the moment the journal stored them.
    for (const h of hits) expect(Date.now() / 1000 - Number(h['createdAt']), String(h['content']).slice(0, 30)).toBeGreaterThan(3500)
    expect(sql<{ kind: string | null }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE node_id = ?", String(hits[hits.length - 1]!['nodeId']))).toEqual([{ kind: 'subagent-summary' }])
  })

  // ── D495: a subagent that never sent a stop event ───────────────────
  // r11-one-never-stops (2.1.332): a workflow of 3. a1 and a3 end with a
  // final message; a2 (agent type limited1, maxTurns 1) makes its one call
  // and sends no stop and no failure event. The labels are the script's.
  reg.define(/^a workflow of (3) subagents: "(a1)" and "(a3)" end with a final message, and "(a2)" never sent a stop event, the client stating no reason$/, async (w: WorkflowsWorld, n: unknown, ..._names: unknown[]) => {
    const wf = turnWindow('r11-one-never-stops.ndjson', 0)
    w.wf = wf
    w.named = namedByLabel(FX9_VERSION, wf, ['a1', 'a2', 'a3'])
    expect(startedAgents(wf)).toHaveLength(Number(n))
    for (const id of [w.named['a1']!, w.named['a3']!]) {
      expect(eventsOf(wf, 'SubagentStop', id)).toHaveLength(1)
      expect(finalMessageOf(wf, id), id).not.toBeNull()
    }
    expect(eventsOf(wf, 'SubagentStop', w.named['a2']!), 'a2 sent no stop event').toEqual([])
    expect(eventsOf(wf, 'StopFailure'), 'and the client stated no reason').toEqual([])
    await openCaptureWorld(w)
    clientRunFilesBeside(w, FX9_VERSION, wf.file)
    replayUntilResult(w)
  })

  reg.define(/^the workflow's result arrives and an agent reads the run a day later$/, async (w: WorkflowsWorld) => {
    replayFromResult(w)
    await drainStaging(w)
    const real = Date.now()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(real + 86_400_000))
      w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    } finally { vi.useRealTimers() }
  })

  reg.define(/^the agent that reads the run sees "(a2)" read as "ended without a stop event", the run counting (2) ended with a summary and (1) ended without a stop event$/, (w: WorkflowsWorld, a2: unknown, sum: unknown, nostop: unknown) => {
    const l = laneOfRead(w, String(a2))
    expect([l.outcome, l.summary, l.clientWords]).toEqual(['ended without a stop event', null, null])
    expect(w.runRead!['outcomes']).toMatchObject({ 'ended with a summary': Number(sum), 'ended without a stop event': Number(nostop), 'not yet ended': 0 })
  })

  reg.define(/^a reader of the store by plain SQL finds (2) summary rows in the run, those of "(a1)" and "(a3)"$/, (w: WorkflowsWorld, n: unknown, a1: unknown, a3: unknown) => {
    const rows = sql<{ agent: string; run: string }>(w, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")
    expect(rows).toHaveLength(Number(n))
    expect(rows.map((r) => r.agent).sort()).toEqual([w.named![String(a1)]!, w.named![String(a3)]!].sort())
    for (const r of rows) expect(r.run).toBe(w.wf!.run)
  })

  reg.define(/^the reader finds the record of "(a2)" carrying its outcome "ended without a stop event" with no reason recorded beside it$/, (w: WorkflowsWorld, a2: unknown) => {
    const id = w.named![String(a2)]!
    const [r] = sql<{ ended: string | null; stopped_at: number | null; noticed_by: string | null; client_error: string | null }>(w,
      'SELECT ended, stopped_at, noticed_by, client_error FROM session_registry WHERE agent_id = ?', id)
    expect(r).toMatchObject({ ended: 'no-stop', stopped_at: null, client_error: null })
    expect(r!.noticed_by, 'settled by the workflow finishing, not by a failure event').toBe(NOTICED_BY_WORKFLOW_RESULT)
  })

  // ── D607, D608: a subagent settled by a failure event that acts again ──
  // r13-resume-after-failure (2.1.332): an Agent-tool subagent
  // (general-purpose, background) told to write a long essay under
  // CLAUDE_CODE_MAX_OUTPUT_TOKENS=400: StopFailure `max_output_tokens` naming
  // its agent id, no stop. The main agent then calls SendMessage to that id;
  // the client starts it again (a second SubagentStart, same id) and it makes
  // one Bash call. "explorer" is the scenario's handle for it.
  const resumeOf = (w: WorkflowsWorld): NonNullable<WorkflowsWorld['resume']> => w.resume!
  reg.define(/^an Agent-tool subagent "(explorer)" settled as "ended without a stop event" by the client's failure event$/, async (w: WorkflowsWorld, ..._n: unknown[]) => {
    const events = recordedSession(FX9_VERSION, 'r13-resume-after-failure.ndjson')
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    expect(failure).toBeGreaterThan(-1)
    const agent = String(events[failure]!['agent_id'])
    expect(events[failure]!['error']).toBe('max_output_tokens')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === agent ? [i] : []))
    expect(starts).toHaveLength(2)
    expect(starts[0]!).toBeLessThan(failure)
    expect(starts[1]!).toBeGreaterThan(failure)
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent).map((e) => events.indexOf(e)).filter((i) => i < starts[1]!), 'no stop before the failure settled it').toEqual([])
    const after = events.filter((e, i) => i >= starts[1]! && e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent && e['tool_name'] === 'Bash')
    expect(after.length, 'one call after the resume').toBeGreaterThanOrEqual(1)
    w.resume = { events, agent, session: String(events[0]!['session_id']), secondStart: starts[1]!, secondStop: null, calls: [] }
    await openCaptureWorld(w)
    replayRecordedSession(w, events, { lines: (l) => l < starts[1]! })
    await drainStaging(w)
    const lane = w.store!.subagentLanes().filter((l) => l.agent_id === agent)
    expect(lane.map((l) => l.outcome), 'settled by the failure event').toEqual([OUTCOME_NO_STOP])
    const [reg1] = sql<{ client_error: string | null; noticed_by: string | null }>(w, 'SELECT client_error, noticed_by FROM session_registry WHERE agent_id = ?', agent)
    expect(reg1).toEqual({ client_error: 'max_output_tokens', noticed_by: NOTICED_BY_FAILURE_EVENT })
  })

  reg.define(/^the client starts "(explorer)" again under the same id and it makes a tool call$/, async (w: WorkflowsWorld, ..._n: unknown[]) => {
    const r = resumeOf(w)
    const call = r.events.findIndex((e, i) => i >= r.secondStart && e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === r.agent && e['tool_name'] === 'Bash')
    r.calls = [String(r.events[call]!['tool_use_id'])]
    replayRecordedSession(w, r.events, { lines: (l) => l >= r.secondStart && l <= call })
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the lane of "(explorer)" sees it live, with the new tool call after a marked point where it was resumed$/, async (w: WorkflowsWorld, ..._n: unknown[]) => {
    const r = resumeOf(w)
    const client = w.client ?? await mcpOver(w)
    const list = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { outcome: OUTCOME_LIVE } } }))
    const lanes = ((list['list_lanes_with_no_summary'] as Record<string, unknown> | undefined)?.['lanes'] ?? []) as Array<{ agent_id: string; outcome: string }>
    expect(lanes.find((l) => l.agent_id === r.agent)?.outcome, JSON.stringify(list).slice(0, 300)).toBe(OUTCOME_LIVE)
    const lane = sql<{ use: string | null; kind: string | null }>(w, "SELECT json_extract(metadata_json, '$.tool_use_id') AS use, json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? OR json_extract(metadata_json, '$.resumed_agent_id') = ? ORDER BY created_at, insert_generation", r.agent, r.agent)
    const mark = lane.findIndex((x) => x.kind === RESUMED_KIND)
    expect(mark, 'the mark of the resume is in the lane').toBeGreaterThan(-1)
    expect(lane.slice(mark + 1).map((x) => x.use)).toEqual(r.calls)
    expect(lane.slice(0, mark).map((x) => x.use)).not.toContain(r.calls[0])
  })

  // ── D328: a briefed leg whose stop event never came reads as live ───
  // r-legs (2.1.332): the Agent-tool builder (subagent_type builder, a
  // 30 s pause) starts and makes its first call; its stop is not replayed.
  // The run "login-rework", its key "build" and the brief for the builder
  // role are the recording's own (the brief the main agent wrote in the
  // session, line 12: its content and metadata), written through the
  // library, the run world having no server to insert through. Each replayed line
  // is received by its hook at the moment the scenario names: the start
  // 2 hours ago, the call (its last write) 90 minutes ago.
  reg.define(/^a builder leg under the run "(login-rework)" and the key "(build)", started (2) hours ago with its last write (90) minutes ago, no stop event sent and nothing yet showing it is no longer running$/, async (w: WorkflowsWorld, run: unknown, key: unknown, hours: unknown, minutes: unknown) => {
    const events = recordedSession(FX9_VERSION, 'r-legs.ndjson')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'builder')
    expect(start).toBeGreaterThan(-1)
    const agent = String(events[start]!['agent_id'])
    const launch = events.findIndex((e, i) => i < start && e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent' && (e['tool_input'] as Record<string, unknown>)['subagent_type'] === 'builder')
    const launched = events.findIndex((e, i) => i > start && e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent' && (e['tool_input'] as Record<string, unknown>)['subagent_type'] === 'builder')
    const callPre = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === agent && e['tool_name'] === 'Bash')
    const callPost = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent && e['tool_name'] === 'Bash')
    expect([launch, launched, callPre, callPost].every((i) => i > -1)).toBe(true)
    expect(events.some((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent), 'the recording ends it later; its stop is not replayed here').toBe(true)
    const now = Math.floor(Date.now() / 1000)
    const startAt = now - Number(hours) * 3600
    const lastAt = now - Number(minutes) * 60
    const at: Record<number, number> = { [launch]: startAt - 1, [start]: startAt, [launched]: startAt + 1, [callPre]: startAt + 2, [callPost]: lastAt }
    await openRunWorld(w)
    await w.store!.openRun({ run: String(run), by: 'harness', at: startAt - 600 })
    // The brief the recording's main agent wrote for the builder: its run, key and words.
    const brief = events.find((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === undefined && e['tool_name'] === 'mcp__treecontext__treecontext_insert'
      && ((e['tool_input'] as Record<string, unknown>)['metadata'] as Record<string, unknown>)['brief_for'] === 'builder')!
    const bi = brief['tool_input'] as { content: string; metadata: Record<string, unknown> }
    expect([bi.metadata['run'], bi.metadata['key'], bi.metadata['checkpointer']]).toEqual([String(run), String(key), 'builder'])
    await briefFor(w, 'builder', String(run), String(key), { content: bi.content, checkpointer: 'builder', at: startAt - 300 })
    for (const i of [0, 1, launch, start, launched, callPre, callPost]) {
      replayRecordedSession(w, events, { lines: (l) => l === i, env: { ...hookClockAt(i in at ? at[i]! : startAt - 400 + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    }
    await drainStaging(w)
    ;(w as WorkflowsWorld & { leg?: { agent: string; startAt: number; lastAt: number; run: string; key: string } }).leg = { agent, startAt, lastAt, run: String(run), key: String(key) }
  })

  reg.define(/^the harness looks up the key "(build)" on the run "(login-rework)"$/, (w: WorkflowsWorld, key: unknown, run: unknown) => {
    ;(w as WorkflowsWorld & { lookup?: unknown }).lookup = w.store!.lookupKey({ run: String(run), key: String(key) })
  })

  reg.define(/^the harness sees the builder leg as live, with its start (2) hours ago and its last write (90) minutes ago in the run's facts$/, (w: WorkflowsWorld, hours: unknown, minutes: unknown) => {
    const leg = (w as WorkflowsWorld & { leg?: { agent: string; startAt: number; lastAt: number } }).leg!
    const l = (w as WorkflowsWorld & { lookup?: { legs: Array<{ agentId: string; state: string; startedAt: number; lastWriteAt: number | null }>; facts: { asOf: number } } }).lookup!
    const found = l.legs.filter((g) => g.agentId === leg.agent)
    expect(found, 'the builder leg is one of the run\'s legs').toHaveLength(1)
    expect([found[0]!.state, found[0]!.startedAt, found[0]!.lastWriteAt]).toEqual(['live', leg.startAt, leg.lastAt])
    expect(Math.abs(l.facts.asOf - found[0]!.startedAt - Number(hours) * 3600)).toBeLessThan(60)
    expect(Math.abs(l.facts.asOf - found[0]!.lastWriteAt! - Number(minutes) * 60)).toBeLessThan(60)
    // The file: no stop, no ending, and the lane's newest row is the call the client made 90 minutes ago.
    const [r] = sql<{ started_at: number; stopped_at: number | null; ended: string | null }>(w, 'SELECT started_at, stopped_at, ended FROM session_registry WHERE agent_id = ?', leg.agent)
    expect([r!.started_at, r!.stopped_at, r!.ended]).toEqual([leg.startAt, null, null])
    expect(sql<{ t: number }>(w, "SELECT MAX(created_at) AS t FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", leg.agent)[0]!.t).toBe(leg.lastAt)
  })
}

// Used by the bindings below as they are added.
void readFileSync; void readdirSync; void join; void mcpOver; void parseTool; void RECORDED_HOOK_EVENTS; void runFileLabels; void agentReadsRunWhole; void laneOfRead; void startedAgents
export type { LaneOfRead }
