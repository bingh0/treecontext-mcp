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
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS, type ReplayedEvent } from '../standins.js'
import { WORKFLOW_SUBAGENT_TYPE, workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import {
  type WorkflowsWorld, type RecordedWorkflow, type LaneOfRead, startedAgents, sql, runFileLabels, namedByLabel, agentReadsRunWhole,
  laneOfRead, hookClockAt, yesterdayAt, timeOfDay,
} from './journal-workflows.steps.js'

export const FX9_VERSION = '2.1.332'

/** The turns of a recorded session: the lines of its UserPromptSubmit events
 *  that a developer (a script typing at the terminal) made, never a
 *  notification the client delivered. */
const turnLines = (events: Array<Record<string, unknown>>): number[] => events.flatMap((e, i) => (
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
    out.push(...replayRecordedSession(w, wf.events, { lines: (l) => l === i, env: hookClockAt(base + i) }))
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
}

// Used by the bindings below as they are added.
void readFileSync; void readdirSync; void join; void mcpOver; void parseTool; void RECORDED_HOOK_EVENTS; void runFileLabels; void agentReadsRunWhole; void laneOfRead; void startedAgents
export type { LaneOfRead }
