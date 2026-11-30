/**
 * journal-workflow-continuity: the scenarios bound in the fx8 round, every
 * one from a recording that already existed (D634, D664). Held to the
 * recordings: a scenario whose numbers the recording does not hold is not
 * bound here (tests/journal/wip-register.ts says which, and why).
 *
 * Every Given is a recorded session (tests/fixtures/claude-code-hooks)
 * replayed event by event through the commands install wires
 * (`replayRecordedSession`), the recorded line `i` of a scenario received
 * at the hook's own clock BASE + i (10:00 yesterday and on), so a moment the
 * store holds names the line that caused it. A prefix of a recording is a
 * session that has not got further. No payload is written by hand.
 *
 *  - stop family (D610, D615, D632): 2.1.327 workflow-stopped-by-tool (a
 *    workflow of 3, "s1" stopped at line 10, "s2" and "s3" each inside a
 *    call, the main agent's TaskStop at 18, the next Stop at 25 listing no
 *    task); 2.1.328 two-workflows-one-name-one-stopped (two workflows named
 *    "audit-sweep", TaskStop of the first at 20, the Stop at 24 listing the
 *    second's task only); 2.1.327 terminal-clear-stop-restart step A (the
 *    /clear at 26 and 27, the new session's Stop at 34 still listing the
 *    workflow); 2.1.327 workflow-stopped-and-relaunched (the relaunch's
 *    task listed by the Stop at 35);
 *  - relaunch family (D524, D616): 2.1.327 workflow-stopped-and-relaunched
 *    (1 finished, 2 mid call; TaskStop at 21, relaunch at 27 and 28, no Stop
 *    between), 2.1.328 workflow-relaunch-2-replayed-1-ran and
 *    workflow-relaunch-of-finished-run (3 finished, relaunched at 15 and 16,
 *    no subagent event for the replayed);
 *  - who may close a workflow's run (D543): the library's and the tools'
 *    refusal, over 2.1.328 workflow-main-agent-works-alongside.
 *
 * An agent reading a run reads it through the export tool's `run`, served
 * over the store (`mcpOver`), with the reader's clock (only Date) set to a
 * moment named. A reader of the store by plain SQL reads the file with
 * node:sqlite, read-only. "r1" and "s2" are handles for the client's ids.
 */
import { DatabaseSync } from 'node:sqlite'
import { MOMENT_SLACK_S } from '../../helpers/platform.js'
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, drainStaging, hookJson, type CaptureWorld } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { TS_ROOT } from '../proc.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { runMigrations } from '../../../src/persistence/migrations.js'
import { migrations } from '../../../src/persistence/migrations/index.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { endingOf } from '../../../src/subagent-endings.js'
import { readPendingLines, heldEventOfLine, DOOR_EVENT_KIND } from '../../../src/persistence/held-events.js'
import { CHAPTER_HOWTO, CHAPTER_NUDGE } from '../../../src/checkpoints.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY } from '../../../src/subagent-endings.js'
import { WORKFLOW_RUN_CLOSE_REFUSAL, WORKFLOW_RUN_CLOSE_REFUSAL_KIND } from '../../../src/workflow-run-close.js'
import {
  type WorkflowEndsWorld, yesterdayLocal, sql, fire, contextOf, readRunAt, headOf, lanesOf, laneRowsOf, oneLaneOf,
} from './journal-workflow-continuity-ends.steps.js'

/** A launch of a recording: the client's run and task ids, the line it was
 *  received at, and the agents the recording starts after it, in order. */
interface Launch { run: string; task: string; line: number; agents: string[]; version: string }

export interface Fx8World extends WorkflowEndsWorld {
  /** The recording a scenario replays. */
  fxRec?: { version: string; file: string; events: Array<Record<string, unknown>> }
  /** The launches of the recording, in the order the client made them. */
  fxLaunches?: Launch[]
  /** Recorded lines the steps name: what each fires (by what it stands for). */
  fxLine?: Record<string, number>
  /** Moments of the lines the steps fired (unix seconds), by name. */
  fxAt?: Record<string, number>
  /** What the replayed subagents' rows were before the relaunch. */
  fxBefore?: Record<string, string>
  /** The lines a hook printed beside the relaunched workflow's result. */
  fxBeside?: string[]
  /** What the close refused: the library's error. */
  fxRefusal?: unknown
  /** The upgrade window: what the store at this build's schema from the start holds, what waited, what the next start said. */
  fxUpgrade?: { want: JournalDigest; waiting: number; next: string; drainStart: number }
  /** The 40 sessions of the store from before beta.5, and what the first beta.5 start handed its agent. */
  fxOld?: { sessions: string[]; started: string; newSession: string }
  /** A /restart scenario: what its session's start handed the agent, the moments, the checkpoints' texts. */
  fxRestart?: { context: string; at: Record<string, number>; chapter?: string; bookmark?: string; turn?: string; lastPrompt: string; out?: string[] }
}

/** The journal of one recorded session as comparable facts: its rows (what,
 *  by whom, in which run, content as a hash), its lanes with their outcomes,
 *  its launches. What a store at this build's schema from the start holds
 *  and what an upgraded one holds are compared by it (tests/upgrade-window.test.ts
 *  compares the same). */
interface JournalDigest { rows: string[]; gaps: string[]; lanes: string[]; launches: string[]; newest: number }

function journalDigest(w: CaptureWorld, events: Array<Record<string, unknown>>): JournalDigest {
  const S = [...new Set(events.map((e) => String(e['session_id'])))]
  const inl = S.map(() => '?').join(',')
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const norm = (t: string): string => t.split(w.proj!).join('<PROJ>').split(w.home!).join('<HOME>')
      .replace(/\b[0-9a-f]{32}\b/g, '<NODE>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<T>')
    const raw = db.prepare(`SELECT content, created_at, source_label, metadata_json FROM nodes WHERE session_key IN (${inl}) OR json_extract(metadata_json, '$._client_session_id') IN (${inl})`)
      .all(...S, ...S) as Array<{ content: string | Uint8Array; created_at: number; source_label: string | null; metadata_json: string }>
    const rows: string[] = []
    const gaps: string[] = []
    let newest = 0
    for (const r of raw) {
      const m = JSON.parse(r.metadata_json) as Record<string, unknown>
      const text = norm(decodeContent(r.content as string))
      if (m['source'] === 'capture-gap') { gaps.push(text); continue }
      newest = Math.max(newest, r.created_at)
      rows.push([m['session_id'], m['kind'], r.source_label, m['role'], m['tool_use_id'], m['_writer'], m['_writer_run'], m['run'], m['_writer_agent_id'],
        createHash('sha1').update(text).digest('hex').slice(0, 12)].map((x) => (x ?? '') as string).join('|'))
    }
    const regs = db.prepare(`SELECT session_id, agent_id, agent_type, workflow_run, workflow_wait, workflow_placed_by, workflow_candidates, ended, noticed_by, client_error,
        stopped_at IS NOT NULL AS stopped, resumed_at IS NOT NULL AS resumed FROM session_registry WHERE session_id IN (${inl}) ORDER BY session_id, agent_id`).all(...S) as Array<Record<string, unknown>>
    const lanes = regs.map((r) => JSON.stringify({ ...r, outcome: r['agent_id'] ? endingOf(db, String(r['session_id']), String(r['agent_id']))?.outcome ?? null : null }))
    const launches = (db.prepare(`SELECT task_id, run, session_id, ended_at IS NOT NULL AS ended, client_status, unlisted_at IS NOT NULL AS unlisted FROM workflow_launches WHERE session_id IN (${inl}) ORDER BY task_id`)
      .all(...S) as Array<Record<string, unknown>>).map((x) => JSON.stringify(x))
    return { rows: rows.sort(), gaps: gaps.sort(), lanes, launches, newest }
  } finally { db.close() }
}

/** A store at the schema of the published 0.1.0-beta.4 (37): the ladder run
 *  up to it and no further, and one row in staging so that no hook takes it
 *  for a fresh store to bring up to this build's schema (hooks never migrate). */
function storeAtSchema(dbPath: string, version: number): void {
  mkdirSync(dirname(dbPath), { recursive: true })
  const all = migrations.slice()
  migrations.length = migrations.findIndex((m) => m.version === version) + 1
  try {
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    try { runMigrations(db, {}) } finally { db.close() }
  } finally { migrations.splice(0, migrations.length, ...all) }
  const raw = new DatabaseSync(dbPath)
  try {
    raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before-the-upgrade', 'user', 'a turn from before', 1, 1, 1, 1)").run()
    expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(version)
  } finally { raw.close() }
}

export const BASE = (): number => yesterdayLocal(10)
/** The moment line `i` of a scenario's recording is received. */
export const momentOf = (i: number): number => BASE() + i
/** Claude Code firing the recorded lines `from` to `to`, line i at BASE + i. */
export const fireLines = (w: Fx8World, from: number, to: number): string[] => fire(w, w.fxRec!.events, from, to, momentOf(from))

export function open(version: string, file: string): { version: string; file: string; events: Array<Record<string, unknown>> } {
  return { version, file, events: recordedSession(version, file) }
}

/** Every launch of the recording up to a line, with the agents it starts
 *  before the next launch (or the line). */
export function launchesOf(events: Array<Record<string, unknown>>, version: string): Launch[] {
  const out: Launch[] = []
  events.forEach((e, i) => {
    if (e['hook_event_name'] === 'PostToolUse') {
      const l = workflowLaunchOf(e['tool_name'], e['tool_response'])
      if (l !== null) out.push({ run: l.run, task: l.taskId!, line: i, agents: [], version })
    }
    if (e['hook_event_name'] === 'SubagentStart' && out.length > 0) out[out.length - 1]!.agents.push(String(e['agent_id']))
  })
  return out
}

/** The first line at or after `from` of an event name. */
export function lineOf(events: Array<Record<string, unknown>>, name: string, from = 0, pick: (e: Record<string, unknown>) => boolean = () => true): number {
  const i = events.findIndex((e, n) => n >= from && e['hook_event_name'] === name && pick(e))
  expect(i, `the recording holds no ${name} from line ${from}`).toBeGreaterThan(-1)
  return i
}

export const listOf = (e: Record<string, unknown>): string[] =>
  (Array.isArray(e['background_tasks']) ? (e['background_tasks'] as Array<Record<string, unknown>>) : []).map((t) => String(t['id']))

/** The moment the store holds for a line is the hook's clock reading when
 *  it ran: the nominal moment of the line, to within a second or two. */
export const near = (actual: number | null | undefined, nominal: number, what: string): number => {
  expect(actual, `${what}: the store holds a moment`).toBeTypeOf('number')
  expect(actual! - nominal, `${what} is the moment of its line`).toBeGreaterThanOrEqual(0)
  expect(actual! - nominal, `${what} is the moment of its line`).toBeLessThan(MOMENT_SLACK_S)
  return actual!
}

export const isoOf = (t: number): string => new Date(t * 1000).toISOString()

/** Lines [from, to] of a recording hold no event of a kind. */
const holdsNone = (events: Array<Record<string, unknown>>, from: number, to: number, ...names: string[]): boolean =>
  !events.slice(from, to + 1).some((e) => names.includes(String(e['hook_event_name'])))

/** Everything the registry holds of a lane, with its rows, as one string
 *  (what "the same rows as before" compares). */
export function laneImage(w: Fx8World, agent: string): string {
  const reg = sql(w, 'SELECT * FROM session_registry WHERE agent_id = ?', agent)
  const rows = sql(w, "SELECT node_id, content, created_at, session_key, metadata_json FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", agent)
  return JSON.stringify({ reg, rows })
}

const runStateOf = async (w: Fx8World, run: string, at: number): Promise<string> => {
  const read = await readRunAt(w, run, at)
  expect(read['run_read'], `no run_read: ${JSON.stringify(sql(w, 'SELECT agent_id, workflow_run, session_id, stopped_at, ended FROM session_registry'))} ${JSON.stringify(sql(w, 'SELECT run, task_id, ended_at, unlisted_at FROM workflow_launches'))}`).toBeDefined()
  return String(headOf(read).facts['state'])
}

/** A Given that replays a recording from its first line to `upTo` and keeps
 *  the launches. The names "s1", "s2", "s3" are the first launch's agents,
 *  in the order the recording starts them. */
export async function replayUpTo(w: Fx8World, version: string, file: string, upTo: number, o: { runFiles?: boolean } = {}): Promise<void> {
  await openCaptureWorld(w)
  // Two workflows at once in one session: the client's run files beside the session are what tell their subagents apart (workflow-placement).
  if (o.runFiles === true) clientRunFilesBeside(w, version, file)
  w.fxRec = open(version, file)
  w.fxLaunches = launchesOf(w.fxRec.events, version)
  w.fxLine = {}
  w.fxAt = {}
  fireLines(w, 0, upTo)
  await drainStaging(w)
  const first = w.fxLaunches[0]!
  w.weRun = { run: first.run, task: first.task, names: Object.fromEntries(first.agents.map((id, i) => [`s${i + 1}`, id])), events: w.fxRec.events }
  w.weSessions = { S1: String(w.fxRec.events[0]!['session_id']) }
}

export const launchRows = (w: Fx8World, run: string): Array<{ task_id: string; launched_at: number; ended_at: number | null; unlisted_at: number | null; unlisted_by: string | null }> =>
  sql(w, 'SELECT task_id, launched_at, ended_at, unlisted_at, unlisted_by FROM workflow_launches WHERE run = ? ORDER BY launched_at, rowid', run)

export const kindRows = (w: Fx8World, kind: string, run: string): Array<{ created_at: number; session_key: string; metadata_json: string }> =>
  sql(w, "SELECT created_at, session_key, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.run') = ? ORDER BY created_at, rowid", kind, run)

/** The lines of a re-orientation packet (D187's): the chapter summary, the
 *  bookmark, the developer's turns, and the reminder to checkpoint. */
const packetLinesIn = (ctx: string): { chapters: number; bookmarks: number; turns: number; other: string[] } => {
  const lines = ctx.split('\n')
  const chapters = lines.filter((l) => l.startsWith('Chapter summary, ')).length
  const bookmarks = lines.filter((l) => l.startsWith('Bookmark, ')).length
  const turns = lines.filter((l) => /^ {2}- ".*" \(\d+ characters?\)$/.test(l)).length
  const other = lines.filter((l) => /^(Since the (bookmark|chapter summary):|No developer turn has arrived since|No chapter summary or bookmark exists for this session)/.test(l)
    || l === CHAPTER_HOWTO || l === CHAPTER_NUDGE || l.startsWith('Handoff '))
  return { chapters, bookmarks, turns, other }
}

export const workflowContinuityFx8Definer = (reg: Registry<Fx8World>): void => {
  // ── a stop by the main agent (D610, D615) ─────────────────────────
  // workflow-stopped-by-tool (2.1.327): the launch at line 4, "s1" stopping
  // at 10, "s2" and "s3" inside a call (12 and 11), the main agent's
  // TaskStop at 18 and 19, the next Stop at 25 listing no task.
  const STOPPED = { version: '2.1.327', file: 'workflow-stopped-by-tool.ndjson' }

  reg.define(/^a workflow whose run "r1" has 3 subagents, "s1" ended and "s2" and "s3" not yet ended, running in the session that launched it$/, async (w: Fx8World) => {
    const events = recordedSession(STOPPED.version, STOPPED.file)
    const stop = lineOf(events, 'PreToolUse', 0, (e) => e['tool_name'] === 'TaskStop')
    await replayUpTo(w, STOPPED.version, STOPPED.file, stop - 1)
    w.fxLine = { stop, list: lineOf(events, 'Stop', stop) }
    const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w, 'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ?', w.weRun!.run)
    expect(lanes).toHaveLength(3)
    expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id)).toEqual([w.weRun!.names['s1']])
    expect(lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id).sort()).toEqual([w.weRun!.names['s2']!, w.weRun!.names['s3']!].sort())
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
  })

  reg.define(/^the main agent stops the workflow before it finishes$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const stop = w.fxLine!['stop']!, list = w.fxLine!['list']!
    // The main agent's own call of the client's stop tool, naming the workflow's task.
    expect(events[stop]).toMatchObject({ tool_name: 'TaskStop', tool_input: { task_id: w.weRun!.task } })
    expect(events[stop]!['agent_id']).toBeUndefined()
    fireLines(w, stop, list - 1)
    await drainStaging(w)
    w.fxAt!['stop'] = momentOf(stop + 1)
    // The journal has not noticed anything yet: the call is not a list.
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
  })

  reg.define(/^the client's next list of what runs in the background no longer names that workflow and no result has arrived for it$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const list = w.fxLine!['list']!
    expect(events[list]!['hook_event_name']).toBe('Stop')
    expect(listOf(events[list]!), 'the list names no task').toEqual([])
    expect(events.slice(0, list + 1).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === w.weRun!.task), 'no result has arrived').toBe(false)
    fireLines(w, list, list)
    await drainStaging(w)
    w.weAt = { ...w.weAt, noticed: near(launchRows(w, w.weRun!.run)[0]!.unlisted_at, momentOf(list), 'the launch\'s unlisting') }
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped before finishing", at the moment the journal noticed that list$/, async (w: Fx8World) => {
    const head = headOf(await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe('stopped before finishing')
    expect(head.facts['noticed_at']).toBe(isoOf(w.weAt!['noticed']!))
    // Not closed: no result came.
    expect(kindRows(w, 'run-close', w.weRun!.run)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds no time recorded for the stop other than that moment$/, (w: Fx8World) => {
    const [launch] = launchRows(w, w.weRun!.run)
    expect(launch!.unlisted_at, 'the launch says it was dropped from the list at the moment of the list').toBe(w.weAt!['noticed'])
    // The moment of the stop call (the TaskStop's own events, a second or
    // two earlier) is in no column of the run's launch or of its lanes.
    // A stop the developer made from the client's own view sends no event at
    // all (D1302): nothing is left of the stop to find, and what is read is
    // that the launch's row holds no moment between the last list that named
    // the workflow and the list that dropped it, other than the list's.
    if (w.fxLine!['stop'] === undefined) {
      const last = w.fxLine!['lastNamed']!
      const launchCells = Object.values(sql<Record<string, unknown>>(w, 'SELECT * FROM workflow_launches WHERE run = ?', w.weRun!.run)[0]!)
      expect(launchCells.filter((c) => typeof c === 'number' && c > momentOf(last) + 1.5 && c < w.weAt!['noticed']!), 'a moment of the launch between the last list that named it and the list that dropped it').toEqual([])
      return
    }
    const stopMoments = [momentOf(w.fxLine!['stop']!), momentOf(w.fxLine!['stop']! + 1)]
    const cells = [
      ...Object.values(sql<Record<string, unknown>>(w, 'SELECT * FROM workflow_launches WHERE run = ?', w.weRun!.run)[0]!),
      ...sql<Record<string, unknown>>(w, 'SELECT * FROM session_registry WHERE workflow_run = ?', w.weRun!.run).flatMap((r) => Object.values(r)),
    ]
    for (const m of stopMoments) expect(cells.filter((c) => typeof c === 'number' && c >= m && c < m + 1.5), `a cell holds the moment of the stop call ${m}`).toEqual([])
  })

  reg.define(/^an agent that reads the run "r1" sees "s2" and "s3" "ended without a stop event", each settled at the moment the journal noticed that list$/, async (w: Fx8World) => {
    const read = await readRunAt(w, w.weRun!.run, w.weAt!['noticed']! + 600)
    const lanes = lanesOf(read)
    expect(lanes).toHaveLength(3)
    for (const n of ['s2', 's3']) {
      const lane = lanes.find((l) => l.agent_id === w.weRun!.names[n])
      expect([n, lane?.outcome, lane?.settledAt]).toEqual([n, OUTCOME_NO_STOP, w.weAt!['noticed']])
    }
    // "s1" ended by its own stop, long before: not settled by the list.
    expect(lanes.find((l) => l.agent_id === w.weRun!.names['s1'])?.outcome).toBe(OUTCOME_WITH_SUMMARY)
  })

  // ── two workflows of one name (D632) ─────────────────────────────
  // two-workflows-one-name-one-stopped (2.1.328): "audit-sweep" launched
  // at 4 (task wnco7vs10) and at 9 (task wtohrsu3l); the main agent's
  // TaskStop of the first at 20; the next Stop (24) lists the second only.
  const TWO = { version: '2.1.328', file: 'two-workflows-one-name-one-stopped.ndjson' }

  reg.define(/^two workflows named "audit-sweep" running in one session, the run "r1" under the task id "t1" and the run "r2" under the task id "t2"$/, async (w: Fx8World) => {
    const events = recordedSession(TWO.version, TWO.file)
    const stop = lineOf(events, 'PreToolUse', 0, (e) => e['tool_name'] === 'TaskStop')
    await replayUpTo(w, TWO.version, TWO.file, stop - 1, { runFiles: true })
    w.fxLine = { stop, list: lineOf(events, 'Stop', stop) }
    expect(w.fxLaunches).toHaveLength(2)
    const [a, b] = w.fxLaunches!
    expect(a!.run).not.toBe(b!.run)
    for (const l of w.fxLaunches!) {
      expect(events[l.line]!['tool_response']).toMatchObject({ workflowName: 'audit-sweep' })
      expect(launchRows(w, l.run).map((r) => [r.task_id, r.ended_at, r.unlisted_at])).toEqual([[l.task, null, null]])
    }
  })

  reg.define(/^the workflow under the task id "t1" is stopped before it finishes$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const stop = w.fxLine!['stop']!, list = w.fxLine!['list']!
    expect(events[stop]).toMatchObject({ tool_name: 'TaskStop', tool_input: { task_id: w.fxLaunches![0]!.task } })
    fireLines(w, stop, list - 1)
    await drainStaging(w)
  })

  reg.define(/^the client's next list of what runs in the background carries the task id "t2" and not "t1", and no result has arrived for either$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const list = w.fxLine!['list']!
    expect(listOf(events[list]!)).toEqual([w.fxLaunches![1]!.task])
    expect(events.slice(0, list + 1).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null), 'no result has arrived').toBe(false)
    fireLines(w, list, list)
    await drainStaging(w)
    w.weAt = { ...w.weAt, noticed: momentOf(list) }
  })

  reg.define(/^an agent that reads the run "(r1|r2)" sees it "stopped before finishing"$/, async (w: Fx8World, which: unknown) => {
    const l = w.fxLaunches![which === 'r1' ? 0 : 1]!
    expect(w.fxLaunches!.length).toBe(2)
    expect(await runStateOf(w, l.run, w.weAt!['noticed']! + 600)).toBe('stopped before finishing')
  })

  reg.define(/^an agent that reads the run "r2" sees it open, not "stopped before finishing"$/, async (w: Fx8World) => {
    const l = w.fxLaunches![1]!
    const head = headOf(await readRunAt(w, l.run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe('open')
    expect(head.facts['noticed_at']).toBeUndefined()
    // Its own subagents were not settled by a list that named it.
    expect(sql<{ ended: string | null }>(w, 'SELECT ended FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL', l.run).map((r) => r.ended)).not.toEqual([])
    for (const r of sql<{ ended: string | null }>(w, 'SELECT ended FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL', l.run)) expect(r.ended).toBeNull()
  })

  // ── a relaunch whose run the list names under its new task (D632) ────
  const RELAUNCHED = { version: '2.1.327', file: 'workflow-stopped-and-relaunched.ndjson' }

  reg.define(/^a workflow whose run "r1" was stopped and relaunched, the relaunch running under the new task id "t2"$/, async (w: Fx8World) => {
    const events = recordedSession(RELAUNCHED.version, RELAUNCHED.file)
    const launches = launchesOf(events, RELAUNCHED.version)
    expect(launches).toHaveLength(2)
    const list = lineOf(events, 'Stop', launches[1]!.line)
    await replayUpTo(w, RELAUNCHED.version, RELAUNCHED.file, list - 1)
    w.fxLine = { list }
    expect(launches[1]!.run).toBe(launches[0]!.run)
    expect(launches[1]!.task).not.toBe(launches[0]!.task)
    expect(launchRows(w, launches[0]!.run).map((l) => l.task_id)).toEqual([launches[0]!.task, launches[1]!.task])
  })

  reg.define(/^the client's next list of what runs in the background names the workflow under the task id "t2" and no result has arrived for it$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const list = w.fxLine!['list']!
    const [first, second] = w.fxLaunches!
    expect(listOf(events[list]!)).toEqual([second!.task])
    expect(events.slice(0, list + 1).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null), 'no result has arrived').toBe(false)
    fireLines(w, list, list)
    await drainStaging(w)
    w.weAt = { ...w.weAt, noticed: momentOf(list) }
    // The list dropped the stopped launch's task: that launch reads unlisted.
    const rows = launchRows(w, first!.run)
    expect(rows.map((r) => [r.task_id, r.unlisted_at !== null, r.ended_at])).toEqual([[first!.task, true, null], [second!.task, false, null]])
  })

  reg.define(/^an agent that reads the run "r1" sees it open, not "stopped before finishing"$/, async (w: Fx8World) => {
    const run = w.weRun?.run ?? w.fxLaunches![0]!.run
    const head = headOf(await readRunAt(w, run, w.weAt!['noticed']! + 600))
    expect(head.facts['state']).toBe('open')
    expect(head.facts['noticed_at']).toBeUndefined()
  })

  // ── a /clear's session whose list still names the workflow (D610) ────
  // terminal-clear-stop-restart step A (2.1.327): launch at 15, the three
  // subagents each inside a call, SessionEnd "clear" at 26, the new session's
  // start at 27, its Stop at 34 still listing the workflow under its task.
  const CLEARED_STEP_A = { version: '2.1.327', file: 'terminal-clear-stop-restart.ndjson' }
  // The row that stops the workflow in "S2" (D610) is the recording made for
  // it (2.1.332 clear-then-stop: launched in S1, /clear at 18 and 19, the
  // TaskStop in S2 at 25, the Stop at 29 listing no task): the 2.1.327
  // session starts its second workflow in S2, it stops none that S1 launched.
  // One Given serves both rows of the outline, so the row's own title picks
  // the recording (the test's name, which holds the example's words).
  const STOPPED_IN_S2 = { version: '2.1.332', file: 'clear-then-stop.ndjson' }
  const stoppedInS2Row = (): boolean => (expect.getState().currentTestName ?? '').includes('is stopped in the session "S2" before it finishes')

  reg.define(/^a workflow whose run "r1" was launched in the session "S1" and is still running after a \/clear started the session "S2"$/, async (w: Fx8World) => {
    const rec = stoppedInS2Row() ? STOPPED_IN_S2 : CLEARED_STEP_A
    const events = recordedSession(rec.version, rec.file)
    const end = lineOf(events, 'SessionEnd', 0, (e) => e['reason'] === 'clear')
    expect(events[end + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    // S1 up to the /clear, then the /clear's end and the new session's start.
    await replayUpTo(w, rec.version, rec.file, end + 1)
    w.weSessions = { S1: String(events[0]!['session_id']), S2: String(events[end + 1]!['session_id']) }
    expect(w.weSessions['S1']).not.toBe(w.weSessions['S2'])
    // The workflow's first list in S2 is the Stop after the new session's prompt.
    w.fxLine = { end, list: lineOf(events, 'Stop', end + 1) }
    // The recording goes on to a second workflow (marker B, after a stop): not part of this Given.
    w.fxLaunches = w.fxLaunches!.filter((l) => l.line < end)
    expect(w.fxLaunches).toHaveLength(1)
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
    expect(sql<{ session_id: string }>(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', w.weRun!.run)).toEqual([{ session_id: w.weSessions['S1'] }])
  })

  reg.define(/^the workflow goes on running$/, async (w: Fx8World) => {
    // The new session works and the workflow's subagents are still inside
    // their calls: the recording's lines after the /clear's start, up to
    // the list, none of them a result or a subagent's stop.
    const events = w.fxRec!.events
    const end = w.fxLine!['end']!, list = w.fxLine!['list']!
    expect(holdsNone(events, end + 2, list - 1, 'SubagentStop')).toBe(true)
    expect(events.slice(0, list).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null)).toBe(false)
    fireLines(w, end + 2, list - 1)
    await drainStaging(w)
  })

  reg.define(/^the client's next list in the session "S2" still names that workflow$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const list = w.fxLine!['list']!
    expect(events[list]!['session_id']).toBe(w.weSessions!['S2'])
    expect(listOf(events[list]!)).toEqual([w.weRun!.task])
    fireLines(w, list, list)
    await drainStaging(w)
    w.weAt = { ...w.weAt, noticed: momentOf(list) }
  })

  // ── a relaunch (D524, D616) ───────────────────────────────────────

  /** What a relaunch scenario needs of its recording: its two launches,
   *  the stop and the relaunch's lines, the result's line. */
  const relaunchLines = (events: Array<Record<string, unknown>>, version: string): { launches: Launch[]; result: number } => {
    const launches = launchesOf(events, version)
    expect(launches).toHaveLength(2)
    const result = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launches[1]!.task)
    expect(result, 'the relaunch\'s result is in the recording').toBeGreaterThan(launches[1]!.line)
    return { launches, result }
  }

  // 2.1.328 workflow-relaunch-2-replayed-1-ran: the launch at 4, "s1" and
  // "s2" stopped (9, 11), "s3" inside a call (12), the TaskStop at 18, the
  // relaunch at 24 and 25 (the new task), one new start (26) and its stop
  // (33), the result at 34. The two replayed send no event.
  const TWO_REPLAYED = { version: '2.1.328', file: 'workflow-relaunch-2-replayed-1-ran.ndjson' }

  reg.define(/^a workflow whose run "r1" of (?:3) subagents was stopped with (?:2) finished, each with a lane and a summary, and (?:1) unfinished$/, async (w: Fx8World) => {
    const events = recordedSession(TWO_REPLAYED.version, TWO_REPLAYED.file)
    const { launches, result } = relaunchLines(events, TWO_REPLAYED.version)
    const relaunch = launches[1]!.line - 1
    // Replayed up to the line before the relaunch's own call.
    await replayUpTo(w, TWO_REPLAYED.version, TWO_REPLAYED.file, relaunch - 1)
    w.fxLine = { relaunch, result }
    expect(launches[0]!.agents).toHaveLength(3)
    // "s1" and "s2" ended with a stop (and so a summary row), "s3" inside a call.
    const lanes = sql<{ agent_id: string; stopped_at: number | null }>(w, 'SELECT agent_id, stopped_at FROM session_registry WHERE workflow_run = ?', w.weRun!.run)
    expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id).sort()).toEqual([w.weRun!.names['s1']!, w.weRun!.names['s2']!].sort())
    expect(lanes.filter((l) => l.stopped_at === null)).toHaveLength(1)
    for (const n of ['s1', 's2']) expect(laneRowsOf(w, w.weRun!.names[n]!).map((r) => r.what), `${n}'s lane`).toEqual(['summary'])
    w.fxBefore = Object.fromEntries(['s1', 's2'].map((n) => [n, laneImage(w, w.weRun!.names[n]!)]))
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
  })

  reg.define(/^the workflow is relaunched, the client replaying the (?:2) from their saved results with no event for them, and the (?:1) running and ending with a final message$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const relaunch = w.fxLine!['relaunch']!, result = w.fxLine!['result']!
    const [first, second] = w.fxLaunches!
    // The relaunch names the run it resumes; the client's events after it: one start and its stop, none for the replayed.
    expect(events[relaunch]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Workflow', tool_input: { resumeFromRunId: first!.run } })
    expect(second!.agents).toHaveLength(1)
    expect(second!.agents).not.toContain(first!.agents[0])
    expect(events.slice(second!.line, result).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => e['agent_id'])).toEqual(second!.agents)
    fireLines(w, relaunch, result - 1)
    await drainStaging(w)
    w.fxAt!['relaunch'] = near(launchRows(w, first!.run)[1]?.launched_at, momentOf(second!.line), 'the relaunch\'s launch')
    // Reopened and open: the relaunch's launch has no result yet.
    expect(launchRows(w, first!.run).map((l) => [l.task_id, l.ended_at])).toEqual([[first!.task, null], [second!.task, null]])
  })

  reg.define(/^the relaunched workflow's result arrives$/, async (w: Fx8World) => {
    const result = w.fxLine!['result']!
    const events = w.fxRec!.events
    w.fxBeside = fireLines(w, result, result)
    await drainStaging(w)
    w.fxAt!['result'] = near(launchRows(w, w.fxLaunches![0]!.run)[w.fxLaunches!.length - 1]?.ended_at, momentOf(result), 'the relaunch\'s result')
    // The rest of the session after the result: its reply and its Stop.
    const stop = lineOf(events, 'Stop', result)
    fireLines(w, result + 1, stop)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1", reopened at the relaunch and closed again when the result arrived$/, (w: Fx8World) => {
    const [first, second] = w.fxLaunches!
    const runs = sql<{ run: string }>(w, 'SELECT DISTINCT run FROM workflow_launches')
    expect(runs).toEqual([{ run: first!.run }])
    const rows = launchRows(w, first!.run)
    expect(rows.map((l) => l.task_id)).toEqual([first!.task, second!.task])
    // The relaunch's launch began at the relaunch and ended at the result.
    expect(rows[1]!.launched_at).toBe(w.fxAt!['relaunch'])
    expect(rows[1]!.ended_at).toBe(w.fxAt!['result'])
    expect(kindRows(w, 'run-open', first!.run), 'one open row for the one run').toHaveLength(1)
    // The close row, the newest, is the relaunch's result's, naming its task.
    const closes = kindRows(w, 'run-close', first!.run)
    const newest = closes[closes.length - 1]!
    expect(newest.created_at).toBe(w.fxAt!['result'])
    expect(JSON.parse(newest.metadata_json)['task_id']).toBe(second!.task)
  })


  reg.define(/^a reader of the store by plain SQL finds one lane and one summary (?:each for the|for each of the) (\d+) replayed subagents, the same rows as before the relaunch$/, (w: Fx8World, n: unknown) => {
    const replayed = Object.keys(w.fxBefore!)
    expect(replayed).toHaveLength(Number(n))
    for (const name of replayed) {
      const id = w.weRun!.names[name]!
      expect(sql(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', id), `${name} has one lane`).toHaveLength(1)
      expect(laneRowsOf(w, id).filter((r) => r.what === 'summary'), `${name} has one summary`).toHaveLength(1)
      expect(laneImage(w, id), `${name}'s rows are as before the relaunch`).toBe(w.fxBefore![name])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds each of the (\d+) subagents that ran again as a new subagent with a lane of its own$/, (w: Fx8World, n: unknown) => {
    const [first, second] = w.fxLaunches!
    expect(second!.agents).toHaveLength(Number(n))
    for (const id of second!.agents) {
      expect(first!.agents, 'a new agent id').not.toContain(id)
      const lane = oneLaneOf(w, id)
      expect(lane.started_at).toBeGreaterThanOrEqual(w.fxAt!['relaunch']!)
      expect(sql(w, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', id)).toEqual([{ workflow_run: first!.run }])
      expect(laneRowsOf(w, id).map((r) => r.what), 'its own calls and its summary').toContain('summary')
    }
    // Every lane of the run: the 3 of the earlier launch and the new ones, each its own.
    expect(sql(w, 'SELECT DISTINCT agent_id FROM session_registry WHERE workflow_run = ?', first!.run)).toHaveLength(first!.agents.length + second!.agents.length)
  })

  reg.define(/^the line the journal puts beside the workflow's result says (\d+) subagents were replayed from saved results and (\d+) ran$/, (w: Fx8World, replayed: unknown, ran: unknown) => {
    const line = contextOf(w.fxBeside ?? [])
    expect(line.startsWith(`treecontext: workflow run "${w.fxLaunches![0]!.run}" `), `the result's hook printed: ${JSON.stringify(w.fxBeside)}`).toBe(true)
    expect(line).toContain(`Launched 2 times: ${String(replayed)} subagents were replayed and ${String(ran)} ran.`)
  })

  // 2.1.328 workflow-relaunch-of-finished-run: the launch at 4 and its
  // 3 subagents, all stopped (9 to 11), the result at 14, the relaunch at
  // 15 and 16 (a new task), no subagent event for it, its result at 18.
  const FINISHED = { version: '2.1.328', file: 'workflow-relaunch-of-finished-run.ndjson' }

  reg.define(/^a workflow whose run "r1" of (?:3) subagents finished with all (?:3) ended with a summary, and is relaunched$/, async (w: Fx8World) => {
    const events = recordedSession(FINISHED.version, FINISHED.file)
    const { launches, result } = relaunchLines(events, FINISHED.version)
    const firstResult = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launches[0]!.task)
    expect(firstResult).toBeGreaterThan(-1)
    await replayUpTo(w, FINISHED.version, FINISHED.file, firstResult)
    w.fxLine = { relaunch: launches[1]!.line - 1, result, firstResult }
    expect(launches[0]!.agents).toHaveLength(3)
    // Finished: closed, every lane ended with its summary.
    expect(launchRows(w, w.weRun!.run).map((l) => l.ended_at !== null)).toEqual([true])
    for (const n of ['s1', 's2', 's3']) expect(laneRowsOf(w, w.weRun!.names[n]!).map((r) => r.what), `${n}'s lane`).toEqual(['summary'])
    w.fxBefore = Object.fromEntries(['s1', 's2', 's3'].map((n) => [n, laneImage(w, w.weRun!.names[n]!)]))
    expect(await runStateOf(w, w.weRun!.run, momentOf(firstResult) + 1)).toBe('closed')
    // The relaunch (the call and its result) is what the Given then fires.
    fireLines(w, firstResult + 1, launches[1]!.line + 1)
    await drainStaging(w)
    w.fxAt!['relaunch'] = near(launchRows(w, w.weRun!.run)[1]?.launched_at, momentOf(launches[1]!.line), 'the relaunch\'s launch')
  })

  reg.define(/^the client replays the (?:3) from their saved results with no event for them$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const result = w.fxLine!['result']!
    const second = w.fxLaunches![1]!
    // Not one subagent event between the relaunch and its result.
    expect(second.agents).toEqual([])
    expect(holdsNone(events, second.line, result, 'SubagentStart', 'SubagentStop')).toBe(true)
    expect(await runStateOf(w, w.weRun!.run, w.fxAt!['relaunch']! + 1), 'the relaunch reopened the finished run').toBe('open')
    fireLines(w, second.line + 2, result - 1)
    await drainStaging(w)
  })

  // ── a relaunch before any list without the workflow (D616) ─────────
  // workflow-stopped-and-relaunched (2.1.327): the launch at 10, "s1" stopped
  // at 16, "s2" and "s3" each inside a call (17, 18), the main agent's
  // TaskStop at 21, the relaunch at 27 and 28 (a new task, the same run),
  // the two interrupted pieces of work started again at 29 and 30, the
  // Stop at 35 listing the relaunch's task. No Stop falls between the stop
  // and the relaunch, so no list has been seen without the workflow.
  const STOPPED_RELAUNCHED = { version: '2.1.327', file: 'workflow-stopped-and-relaunched.ndjson' }

  reg.define(/^a workflow whose run "r1" of (?:3) subagents was stopped with (?:1) finished, each with a summary, and (?:2) in the middle of their work$/, async (w: Fx8World) => {
    const events = recordedSession(STOPPED_RELAUNCHED.version, STOPPED_RELAUNCHED.file)
    const launches = launchesOf(events, STOPPED_RELAUNCHED.version)
    expect(launches).toHaveLength(2)
    const stop = lineOf(events, 'PreToolUse', 0, (e) => e['tool_name'] === 'TaskStop')
    // The relaunch's own call (its PreToolUse) is the line before its result.
    const relaunch = lineOf(events, 'PreToolUse', stop, (e) => e['tool_name'] === 'Workflow')
    await replayUpTo(w, STOPPED_RELAUNCHED.version, STOPPED_RELAUNCHED.file, relaunch - 1)
    w.fxLine = { stop, relaunch, list: lineOf(events, 'Stop', launches[1]!.line) }
    expect(events[stop]).toMatchObject({ tool_name: 'TaskStop', tool_input: { task_id: launches[0]!.task } })
    expect(launches[0]!.agents).toHaveLength(3)
    const lanes = sql<{ agent_id: string; stopped_at: number | null }>(w, 'SELECT agent_id, stopped_at FROM session_registry WHERE workflow_run = ?', w.weRun!.run)
    expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id)).toEqual([w.weRun!.names['s1']])
    for (const n of ['s2', 's3']) expect(laneRowsOf(w, w.weRun!.names[n]!), `${n} is inside a call that never returned`).toEqual([])
    expect(laneRowsOf(w, w.weRun!.names['s1']!).map((r) => r.what), 's1 ended with its summary').toEqual(['summary'])
    w.fxBefore = { s1: laneImage(w, w.weRun!.names['s1']!) }
  })

  reg.define(/^no list of what runs in the background has been seen without that workflow$/, (w: Fx8World) => {
    const events = w.fxRec!.events
    const { stop, relaunch } = { stop: w.fxLine!['stop']!, relaunch: w.fxLine!['relaunch']! }
    // No Stop (the event that carries a list) between the stop and the relaunch, and the store has the launch listed still.
    expect(holdsNone(events, stop, relaunch, 'Stop', 'SubagentStop')).toBe(true)
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at, l.unlisted_by])).toEqual([[null, null, null]])
  })

  reg.define(/^the relaunch arrives, naming the run "r1", and the client starts the (?:2) interrupted pieces of work again and replays the (?:1) from their saved results$/, async (w: Fx8World) => {
    const events = w.fxRec!.events
    const relaunch = w.fxLine!['relaunch']!
    const [first, second] = w.fxLaunches!
    expect(events[relaunch]).toMatchObject({ tool_name: 'Workflow', tool_input: { resumeFromRunId: first!.run } })
    expect(second!.agents).toHaveLength(2)
    // The client starts two new pieces of work, the finished one sends nothing.
    expect(second!.agents.filter((id) => first!.agents.includes(id))).toEqual([])
    const lastStart = Math.max(...second!.agents.map((id) => events.findIndex((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === id)))
    fireLines(w, relaunch, lastStart)
    await drainStaging(w)
    w.fxAt!['relaunch'] = near(launchRows(w, first!.run)[1]?.launched_at, momentOf(second!.line), 'the relaunch\'s launch')
  })

  reg.define(/^a reader of the store by plain SQL finds the run "r1" reopened, and no second run$/, async (w: Fx8World) => {
    const [first, second] = w.fxLaunches!
    expect(sql<{ run: string }>(w, 'SELECT DISTINCT run FROM workflow_launches')).toEqual([{ run: first!.run }])
    expect(launchRows(w, first!.run).map((l) => [l.task_id, l.ended_at])).toEqual([[first!.task, null], [second!.task, null]])
    expect(kindRows(w, 'run-open', first!.run), 'one open row, no second run').toHaveLength(1)
    expect(sql(w, "SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")).toEqual([{ run: first!.run }])
    expect(await runStateOf(w, first!.run, w.fxAt!['relaunch']! + 600), 'the run reads open at the relaunch').toBe('open')
  })


  reg.define(/^a reader of the store by plain SQL finds each of the (\d+) pieces of work started again as a new subagent with a lane of its own, apart from the lanes of the earlier launch$/, (w: Fx8World, n: unknown) => {
    const [first, second] = w.fxLaunches!
    expect(second!.agents).toHaveLength(Number(n))
    const earlier = new Set(first!.agents)
    for (const id of second!.agents) {
      expect(earlier.has(id), 'a new agent id').toBe(false)
      expect(oneLaneOf(w, id).started_at).toBeGreaterThanOrEqual(w.fxAt!['relaunch']!)
      expect(sql<{ ended: string | null; stopped_at: number | null }>(w, 'SELECT ended, stopped_at FROM session_registry WHERE agent_id = ?', id), 'working, settled by nothing').toEqual([{ ended: null, stopped_at: null }])
    }
    // Every lane of the run: the 3 of the earlier launch and the 2 new ones, each its own.
    expect(sql(w, 'SELECT DISTINCT agent_id FROM session_registry WHERE workflow_run = ?', first!.run)).toHaveLength(first!.agents.length + second!.agents.length)
    // The earlier launch's two interrupted lanes still read as theirs: not reused for the new work.
    for (const name of ['s2', 's3']) expect(sql(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', w.weRun!.names[name]!)).toHaveLength(1)
  })

  // ── a /restart (D603, D604) ───────────────────────────────────────
  // terminal-clear-stop-restart (2.1.327), the whole recording up to step C:
  // the session "S1" is the one the /clear at line 27 started (675f18), its
  // marker B workflow stopped from the /workflows view, the Stop at 97 listing
  // no task; step C's /restart is line 99, SessionStart with the source
  // "resume" and the same session id, with no SessionEnd before it. Lines 100
  // to 104 are the resumed session's next turn (marker C2).
  const RESTARTED = { version: '2.1.327', file: 'terminal-clear-stop-restart.ndjson' }
  const RESTART_LINE = 99
  const RESTART_AFTER = 104

  /** The recorded lines `from` to `to`, line i received at `t0 + i - from + offset`. */
  const fireFrom = (w: Fx8World, from: number, to: number, at: number): string[] => fire(w, w.fxRec!.events, from, to, at)

  /** S1 as step C finds it: the recording up to the line before the
   *  restart. `checkpoints` puts a chapter summary and a bookmark into the
   *  history after marker B and before marker C's turn; `staged` leaves the
   *  last captured events (the lines of marker C and what the client sent
   *  after) in the staging place, not yet in the store. */
  async function restartableSession(w: Fx8World, o: { checkpoints: boolean; staged: boolean }): Promise<void> {
    await openCaptureWorld(w)
    w.fxRec = open(RESTARTED.version, RESTARTED.file)
    const events = w.fxRec.events
    // The recording as the client sent it: the restart is a resume under the same session id, after a Stop that lists no task.
    expect(events[RESTART_LINE]).toMatchObject({ hook_event_name: 'SessionStart', source: 'resume' })
    expect(events[RESTART_LINE]!['session_id']).toBe(events[RESTART_LINE - 1]!['session_id'])
    expect(events.slice(RESTART_LINE - 6, RESTART_LINE).some((e) => e['hook_event_name'] === 'SessionEnd'), 'no end event before a restart').toBe(false)
    expect(listOf(events[97]!), 'no work running in the background').toEqual([])
    const lastPrompt = String(events[95]!['prompt'])
    expect(lastPrompt).toContain('marker C')
    const T0 = Math.floor(Date.now() / 1000)
    w.weSessions = { S1: String(events[RESTART_LINE]!['session_id']) }
    w.fxRestart = { context: '', at: { t0: T0 }, lastPrompt }
    const early = o.staged ? 92 : 94
    fireFrom(w, 0, early, T0 - 400)
    await drainStaging(w)
    if (o.checkpoints) {
      // The agent's own tool calls, as a developer's session makes them.
      const client = await mcpOver(w, { ccSessionId: w.weSessions['S1']! })
      w.fxRestart.chapter = 'chapter fx8: the three-subagent sleep probes are done, marker B stopped from the workflows view; next, the restart probe'
      w.fxRestart.bookmark = 'bookmark fx8: after marker B4, going on to marker C'
      const chapter = parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content: w.fxRestart.chapter, metadata: { next_session: true } } }))
      expect(chapter['nodeId'] ?? chapter['node_id'] ?? chapter['id'], `the chapter summary was stored: ${JSON.stringify(chapter)}`).toBeDefined()
      const bookmark = parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content: w.fxRestart.bookmark, metadata: { kind: 'bookmark' } } }))
      expect(bookmark['nodeId'] ?? bookmark['node_id'] ?? bookmark['id'], `the bookmark was stored: ${JSON.stringify(bookmark)}`).toBeDefined()
    }
    // The turn after the checkpoints (marker C), received after them.
    fireFrom(w, early + 1, RESTART_LINE - 1, T0 + 10 + (early + 1))
    if (!o.staged) await drainStaging(w)
    w.fxRestart.at['before'] = T0 + 10 + (RESTART_LINE - 1)
    const left = w.store!.store.countUnprocessedStaging()
    if (o.staged) {
      expect(left, 'the last captured events wait in the staging place').toBeGreaterThan(0)
      expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%${lastPrompt.slice(0, 40)}%`), 'the last prompt is not in the store yet').toEqual([])
    } else {
      expect(left).toBe(0)
      expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%${lastPrompt.slice(0, 40)}%`).length, 'the history is in the journal').toBeGreaterThan(0)
    }
    expect(sql(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", w.weSessions['S1']!)).toEqual([{ ended: null }])
  }

  /** The developer runs /restart: the client's resume start under the same
   *  id, then the resumed session's next turn; the server (restarted with
   *  the client) drains. Keeps what the start handed the agent. */
  async function restartFires(w: Fx8World): Promise<void> {
    const T0 = w.fxRestart!.at['t0']!
    const at = T0 + 10 + RESTART_LINE
    w.fxRestart!.at['resume'] = at
    const out = fireFrom(w, RESTART_LINE, RESTART_LINE, at)
    w.fxRestart!.context = contextOf(out)
    w.fxRestart!.out = out
    fireFrom(w, RESTART_LINE + 1, RESTART_AFTER, at + 1)
    await drainStaging(w)
  }


  reg.define(/^a Claude Code session "S1" with history in the journal, a chapter summary and a bookmark, and no work running in the background$/, async (w: Fx8World) => {
    await restartableSession(w, { checkpoints: true, staged: false })
    // The store holds what a /clear's packet would be made of: both checkpoints and a turn after them.
    const noted = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE content LIKE 'chapter fx8:%' OR content LIKE 'bookmark fx8:%'")
    expect(noted).toHaveLength(2)
    expect(sql(w, "SELECT 1 FROM nodes WHERE source_label = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user'").length, 'developer turns are in the journal').toBeGreaterThan(0)
  })

  reg.define(/^the developer runs \/restart to apply an update of the client and the client resumes the session under the same session id "S1"$/, async (w: Fx8World) => {
    const resume = w.fxRec!.events[RESTART_LINE]!
    expect(resume['session_id']).toBe(w.weSessions!['S1'])
    expect(resume).toHaveProperty('seconds_since_last_response')
    await restartFires(w)
    // The resumed session is the same: its events carry the id S1.
    expect(new Set(w.fxRec!.events.slice(RESTART_LINE, RESTART_AFTER + 1).map((e) => e['session_id']))).toEqual(new Set([w.weSessions!['S1']]))
  })


  reg.define(/^a reader of the store by plain SQL finds the rows from before and after the restart under the session "S1"$/, (w: Fx8World) => {
    const S1 = w.weSessions!['S1']!
    const resume = w.fxRestart!.at['resume']!
    const rows = sql<{ session_key: string; created_at: number }>(w, "SELECT session_key, created_at FROM nodes WHERE json_extract(metadata_json, '$._cc_session_id') = ? OR session_key = ?", S1, S1)
    const before = rows.filter((r) => r.created_at < resume)
    const after = rows.filter((r) => r.created_at >= resume)
    expect(before.length, 'rows from before the restart under S1').toBeGreaterThan(0)
    expect(after.length, 'rows from after the restart under S1').toBeGreaterThan(0)
    // One thread: the resumed turn's prompt is a row of S1, and no row of the resumed turn is under another session.
    const turn = String(w.fxRec!.events[RESTART_LINE + 2]!['prompt'])
    expect(sql<{ session_key: string }>(w, 'SELECT session_key FROM nodes WHERE content LIKE ?', `%${turn.slice(0, 30)}%`)).toEqual([{ session_key: S1 }])
    expect(sql(w, 'SELECT session_id FROM session_registry WHERE session_id = ? AND agent_id = ?', S1, '')).toHaveLength(1)
  })

  reg.define(/^a Claude Code session "S1" with history in the journal, no work running in the background, an update of the client installed, and its last captured events staged and not yet in the store$/, async (w: Fx8World) => {
    await restartableSession(w, { checkpoints: false, staged: true })
    // The update installed: the resume the client will send is one a restart sends (it reports how long since the last reply).
    expect(w.fxRec!.events[RESTART_LINE]).toHaveProperty('prompt_cache_likely_expired')
  })

  reg.define(/^the developer runs \/restart and the client restarts and resumes the session, reporting the same session id$/, async (w: Fx8World) => {
    expect(w.fxRec!.events[RESTART_LINE]!['session_id']).toBe(w.weSessions!['S1'])
    await restartFires(w)
  })


  reg.define(/^a reader of the store by plain SQL finds nothing of the session "S1"'s thread recorded as ended at the restart$/, (w: Fx8World) => {
    const S1 = w.weSessions!['S1']!
    expect(sql(w, "SELECT ended, noticed_at, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", S1)).toEqual([{ ended: null, noticed_at: null, noticed_by: null }])
    // S1's own: the session the recording's /clear ended (step A) has its end, as it should.
    expect(sql(w, "SELECT 1 FROM held_events WHERE kind = 'session-end' AND session_id = ?", S1)).toEqual([])
    // Nothing of its lanes retired at the restart either (its lanes of steps
    // A and B ended before it: a workflow's result, a stop from the view).
    const resume = w.fxRestart!.at['resume']!
    const lanes = sql<{ agent_id: string; ended: string | null; noticed_at: number | null; stopped_at: number | null }>(w, "SELECT agent_id, ended, noticed_at, stopped_at FROM session_registry WHERE session_id = ? AND agent_id != ''", S1)
    expect(lanes.length, 'S1 holds lanes from before the restart').toBeGreaterThan(0)
    expect(lanes.filter((l) => (l.noticed_at ?? 0) >= resume || (l.stopped_at ?? 0) >= resume), `lanes settled at or after the restart: ${JSON.stringify(lanes)}`).toEqual([])
  })

  reg.define(/^an agent that reads the session's history sees the rows from before and after the restart as one thread, under the session "S1"$/, async (w: Fx8World) => {
    const S1 = w.weSessions!['S1']!
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session: S1 } }))
    const read = reply['session_read'] as Record<string, unknown> | undefined
    expect(read, `the read of the session: ${JSON.stringify(reply).slice(0, 600)}`).toBeDefined()
    expect(read!['state'], 'the session reads as live, not ended').not.toBe('ended')
    // The history: a query for the turn before and the turn after reaches both, each under S1.
    const before = String(w.fxRec!.events[95]!['prompt']).slice(0, 12)
    const after = String(w.fxRec!.events[RESTART_LINE + 2]!['prompt']).slice(0, 12)
    for (const marker of [before, after]) {
      const found = sql<{ session_key: string }>(w, 'SELECT session_key FROM nodes WHERE content LIKE ?', `%${marker}%`)
      expect(found.length, `a row holds ${marker}`).toBeGreaterThan(0)
      for (const f of found) expect(f.session_key).toBe(S1)
    }
  })

  reg.define(/^a reader of the store by plain SQL finds every event captured before the restart in the store before any event of the resumed session$/, (w: Fx8World) => {
    const resume = w.fxRestart!.at['resume']!
    expect(w.store!.store.countUnprocessedStaging(), 'nothing is left waiting').toBe(0)
    const rows = sql<{ rid: number; created_at: number }>(w, "SELECT rowid AS rid, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') IS NULL AND created_at IS NOT NULL ORDER BY rowid")
    const pre = rows.filter((r) => r.created_at < resume)
    const post = rows.filter((r) => r.created_at >= resume)
    expect(pre.length, 'events captured before the restart').toBeGreaterThan(0)
    expect(post.length, 'events of the resumed session').toBeGreaterThan(0)
    // The ones that waited in staging are among them: the last captured prompt is a row.
    const lastPre = sql<{ rid: number }>(w, 'SELECT rowid AS rid FROM nodes WHERE content LIKE ?', `%${w.fxRestart!.lastPrompt.slice(0, 40)}%`)
    expect(lastPre).toHaveLength(1)
    expect(Math.max(...pre.map((r) => r.rid))).toBeLessThan(Math.min(...post.map((r) => r.rid)))
    expect(lastPre[0]!.rid).toBeLessThan(Math.min(...post.map((r) => r.rid)))
  })

  // ── an upgrade while an older server holds the store (D706, D695) ───
  // workflow-3-subagents-2-calls (2.1.328): a workflow of 3 whose subagents
  // each make 2 calls and end with a final message, its result, the
  // session's end. Its hooks are the ones install writes (the harness holds
  // the installed settings equal to install's block, as
  // tests/upgrade-window.test.ts does); the store is at schema 37, the
  // published 0.1.0-beta.4's, so every event this build's door acts on
  // waits whole beside the store until this build's server migrates it.
  const UPGRADED = { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' }
  /** The next session's start: another recording's first start event. */
  const NEXT_START = { version: '2.1.328', file: 'workflow-1-subagent-1-call.ndjson' }

  reg.define(/^a store at the schema of 0\.1\.0-beta\.4, still held by its 0\.1\.0-beta\.4 server, and this build's hooks installed over it by treecontext install --force$/, async (w: Fx8World) => {
    // The baseline: the same session at this build's schema from the start.
    const events = recordedSession(UPGRADED.version, UPGRADED.file)
    const b: CaptureWorld = { defer: (f) => w.defer(f) }
    await openCaptureWorld(b)
    replayRecordedSession(b, events)
    await drainStaging(b)
    const want = journalDigest(b, events)
    expect(want.gaps, 'the baseline holds no gap').toEqual([])
    expect(want.lanes.length, 'the session holds its main agent and 3 subagents').toBe(4)
    // The upgrade's store: schema 37 (a published beta.4's), this build's door waiting.
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    w.fxRec = open(UPGRADED.version, UPGRADED.file)
    w.fxUpgrade = { want, waiting: 0, next: '', drainStart: 0 }
  })

  reg.define(/^the recorded session in which the main agent launches a workflow of 3 subagents that each make 2 tool calls and end with a final message, and the workflow's result arrives$/, (w: Fx8World) => {
    const events = w.fxRec!.events
    const launch = launchesOf(events, UPGRADED.version)
    expect(launch).toHaveLength(1)
    expect(launch[0]!.agents).toHaveLength(3)
    for (const id of launch[0]!.agents) {
      expect(events.filter((e) => e['agent_id'] === id && e['hook_event_name'] === 'PostToolUse'), `${id} makes 2 tool calls`).toHaveLength(2)
      expect(events.filter((e) => e['agent_id'] === id && e['hook_event_name'] === 'SubagentStop'), `${id} ends with its stop`).toHaveLength(1)
    }
    expect(events.some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch[0]!.task), 'the result arrives').toBe(true)
  })

  reg.define(/^that session's hook events arrive while the older server still holds the store, and then this build's server opens the store, migrates it and drains it$/, async (w: Fx8World) => {
    replayRecordedSession(w, w.fxRec!.events)
    // While it waits: still at its schema, no subagent's row in staging (the older server's drain would journal it under the writer every subagent of its type shares), the events beside the store.
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(37)
      expect((raw.prepare('SELECT COUNT(*) AS n FROM staging WHERE agent_id IS NOT NULL').get() as { n: number }).n).toBe(0)
    } finally { raw.close() }
    const waiting = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND)
    expect(waiting.length, 'the events wait beside the store').toBeGreaterThan(20)
    w.fxUpgrade!.waiting = waiting.length
    // This build's server opens the store, migrates it, and drains it.
    w.fxUpgrade!.drainStart = Date.now() / 1000
    await adoptCaptureStore(w)
    await drainStaging(w)
    for (let i = 0; i < 4; i++) await drainStaging(w)
    expect(readPendingLines(w.dbPath!), 'nothing waits any longer').toEqual([])
    // The next session starts in the checkout: its start's context.
    const next = recordedSession(NEXT_START.version, NEXT_START.file)
    const start = lineOf(next, 'SessionStart')
    // What the start emitted to the session: its message (shown to the developer, with the line about the window) and its context (to the agent).
    const out = replayRecordedSession(w, next, { lines: (l) => l === start }).flatMap((r) => r.stdout).map((o) => hookJson(o)).filter((j) => j !== null)
    w.fxUpgrade!.next = out.flatMap((j) => [String(j!['systemMessage'] ?? ''), String((j!['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext'] ?? '')]).join('\n')
  })

  reg.define(/^a reader of the store by plain SQL finds the same run, the same 3 lanes with their outcomes and summaries, and the same tool call rows as a store at this build's schema from the start holds for the same session$/, (w: Fx8World) => {
    const got = journalDigest(w, w.fxRec!.events)
    const want = w.fxUpgrade!.want
    expect(got.launches, 'the same run').toEqual(want.launches)
    expect(got.launches).toHaveLength(1)
    expect(got.lanes, 'the same lanes, outcomes, placement').toEqual(want.lanes)
    expect(got.rows, 'the same rows: calls, summaries, writers').toEqual(want.rows)
    // The 3 lanes with their summaries and the 6 calls are there, not an equal emptiness.
    expect(got.lanes.filter((l) => (JSON.parse(l) as Record<string, unknown>)['agent_id'] !== '')).toHaveLength(3)
    expect(got.rows.filter((r) => r.split('|')[1] === 'subagent-summary')).toHaveLength(3)
    expect(got.rows.filter((r) => r.split('|')[1] === undefined || r.split('|')[1] === '').length, 'tool call rows').toBeGreaterThanOrEqual(6)
    // Each row carries its event's moment, never the drain's.
    expect(got.newest).toBeLessThan(w.fxUpgrade!.drainStart)
  })

  reg.define(/^a reader of the store by plain SQL finds no capture-gap row$/, (w: Fx8World) => {
    expect(journalDigest(w, w.fxRec!.events).gaps).toEqual([])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([])
  })

  reg.define(/^the context the session-start hook emits for the next session to start says in one line how many events waited and were replayed$/, (w: Fx8World) => {
    const lines = w.fxUpgrade!.next.split('\n').filter((l) => /waited for this version's upgrade/.test(l))
    expect(lines, `the next start said: ${w.fxUpgrade!.next}`).toHaveLength(1)
    const m = /^treecontext: (\d+) events? (?:of \d+ sessions?(?:, this one among them,|, this one,)? )?that waited for this version's upgrade (?:was|were) replayed in order\.$/.exec(lines[0]!)
    expect(m, `the line: ${lines[0]}`).not.toBeNull()
    expect(Number(m![1]), 'the count of the events that waited').toBe(w.fxUpgrade!.waiting)
  })

  // ── sessions from before beta.5 (D648) ─────────────────────────────
  // tests/fixtures/installs/0.1.0-beta.4/sessions-40/treecontext.db: a store
  // the published 0.1.0-beta.4's own session-start hook wrote, run once for
  // each of 40 recorded sessions' first event (make-sessions-store.mjs, the
  // README beside it). 0.1.0-beta.4 wires no end event and records no client
  // process, so no session in it has an end recorded and none a process.
  const OLD_STORE = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'sessions-40', 'treecontext.db')
  /** The recorded session whose start is this build's first: the last of the
   *  recordings (in the order the generator took them) whose session is none of the 40. */
  const firstStartOf = (old: readonly string[]): { version: string; file: string } => {
    const all = readdirSync(RECORDED_HOOK_EVENTS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
      .flatMap((v) => readdirSync(join(RECORDED_HOOK_EVENTS, v)).filter((f) => f.endsWith('.ndjson')).sort().map((file) => ({ version: v, file })))
    const fresh = all.filter((r) => !old.includes(String(recordedSession(r.version, r.file)[0]!['session_id'])))
    expect(fresh.length, 'a recording outside the 40').toBeGreaterThan(0)
    return fresh[fresh.length - 1]!
  }

  reg.define(/^a store written before 0\.1\.0-beta\.5 holding (?:40) sessions with no end recorded$/, (w: Fx8World) => {
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(OLD_STORE, w.dbPath!)
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 'a store of the published 0.1.0-beta.4 (schema 37)').toBe(37)
      const sessions = raw.prepare("SELECT session_id, ended, noticed_at, pid FROM session_registry WHERE agent_id = '' ORDER BY session_id").all() as Array<{ session_id: string; ended: string | null; noticed_at: number | null; pid: number | null }>
      expect(sessions).toHaveLength(40)
      for (const r of sessions) expect([r.ended, r.noticed_at, r.pid], `${r.session_id} has no end recorded`).toEqual([null, null, null])
      w.fxOld = { sessions: sessions.map((r) => r.session_id), started: '', newSession: '' }
    } finally { raw.close() }
  })

  reg.define(/^0\.1\.0-beta\.5 first starts a session on that store$/, async (w: Fx8World) => {
    // The server of this build opens the store (migrating it), then a session starts under a client the hook recognises, which is what runs the pass that notices sessions gone.
    await adoptCaptureStore(w)
    const first = firstStartOf(w.fxOld!.sessions)
    const events = recordedSession(first.version, first.file)
    const start = lineOf(events, 'SessionStart')
    expect(w.fxOld!.sessions).not.toContain(String(events[start]!['session_id']))
    const out = replayRecordedSession(w, events, { lines: (l) => l === start, lingering: { onClient: (pid) => w.defer(() => { try { process.kill(pid) } catch { /* ended */ } }) } })
    w.fxOld!.started = out.flatMap((r) => r.stdout).join('\n')
    w.fxOld!.newSession = String(events[start]!['session_id'])
    await drainStaging(w)
    // This build's start did run its pass: it registered its own session
    // with the client's process (on Windows with none: no client process is
    // recorded there, and the pass runs all the same).
    const [own] = sql<{ pid: number | null }>(w, "SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = ''", w.fxOld!.newSession)
    expect(own, 'the new session is registered').toBeDefined()
    expect(own!.pid === null, 'the new session has its client process recorded, wherever one is').toBe(process.platform === 'win32')
  })

  reg.define(/^an agent that reads each of the (?:40) sessions sees it as having no end recorded, from before 0\.1\.0-beta\.5$/, async (w: Fx8World) => {
    const client = await mcpOver(w)
    for (const id of w.fxOld!.sessions) {
      const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session: id } }))
      const read = reply['session_read'] as Record<string, unknown> | undefined
      expect(read, `no read of ${id}: ${JSON.stringify(reply).slice(0, 300)}`).toBeDefined()
      // The scenario's own words, not the product's constant: a read that said anything else ("live", "unknown") fails here.
      expect(read!['state'], id).toBe('no end recorded')
      expect(String(read!['checked']), id).toMatch(/a session registered before 0\.1\.0-beta\.5.*so it is never found gone/)
      expect(read!['ended_at'], `${id} reads no end`).toBeUndefined()
    }
  })

  reg.define(/^a reader of the store by plain SQL finds (?:0) of the (?:40) sessions recorded as noticed gone at that start$/, (w: Fx8World) => {
    const marks = w.fxOld!.sessions.map(() => '?').join(',')
    expect(sql(w, `SELECT session_id FROM session_registry WHERE agent_id = '' AND session_id IN (${marks}) AND (ended IS NOT NULL OR noticed_at IS NOT NULL OR noticed_by IS NOT NULL)`, ...w.fxOld!.sessions)).toEqual([])
    expect(sql(w, `SELECT session_id FROM session_registry WHERE agent_id = '' AND session_id IN (${marks})`, ...w.fxOld!.sessions)).toHaveLength(40)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE ended = 'gone'")).toEqual([])
  })

  // ── who may not close a workflow's run (D543) ─────────────────────
  // workflow-main-agent-works-alongside (2.1.328), cut at its first
  // subagent stop with the workflow still listed, as D542's rows are.
  const ALONGSIDE = { version: '2.1.328', file: 'workflow-main-agent-works-alongside.ndjson' }

  reg.define(/^a workflow whose run "r1" is open$/, async (w: Fx8World) => {
    const events = recordedSession(ALONGSIDE.version, ALONGSIDE.file)
    const cut = lineOf(events, 'SubagentStop')
    expect(listOf(events[cut]!), 'the list at the cut names the workflow').toContain(launchesOf(events, ALONGSIDE.version)[0]!.task)
    await replayUpTo(w, ALONGSIDE.version, ALONGSIDE.file, cut)
    // The close steps' own world: the run and the session whose main agent asks.
    const wcl = w as unknown as { wclRun?: unknown; wclSession?: string }
    wcl.wclRun = { run: w.weRun!.run, task: w.weRun!.task, names: w.weRun!.names, version: ALONGSIDE.version, file: ALONGSIDE.file }
    wcl.wclSession = w.weSessions!['S1']!
    expect(launchRows(w, w.weRun!.run).map((l) => [l.ended_at, l.unlisted_at])).toEqual([[null, null]])
    // Its rows as the store holds them now: what a refusal must leave alone.
    w.fxBefore = { rows: JSON.stringify(sql(w, "SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY node_id", w.weRun!.run)) }
    expect(JSON.parse(w.fxBefore['rows']!).length, 'the run has rows to compare').toBeGreaterThan(1)
  })

  reg.define(/^an external harness asks through the library to close the run "r1"$/, async (w: Fx8World) => {
    // A harness has no session: it names itself, as it does opening a run.
    w.fxRefusal = await w.store!.closeRun({ run: w.weRun!.run, reason: 'the work is done', by: 'harness' }).then(() => null, (e: unknown) => e)
  })

  reg.define(/^an external harness receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends$/, (w: Fx8World) => {
    const err = w.fxRefusal as Error | null
    expect(err, 'the library refused the close').not.toBeNull()
    expect(err!.name).toBe('WorkflowRunCloseRefusedError')
    expect(err!.message).toBe(WORKFLOW_RUN_CLOSE_REFUSAL)
    expect(err!.message).toMatch(/never closed by hand.*when the workflow finishes, when it is stopped, or when its session ends/)
  })

  reg.define(/^an agent receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends$/, (w: Fx8World) => {
    const reply = (w as unknown as { wclClosed?: { reply: Record<string, unknown> } }).wclClosed?.reply
    expect(reply, 'the tools answered').toBeDefined()
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run: w.weRun!.run, reason: WORKFLOW_RUN_CLOSE_REFUSAL })
    expect(String(reply!['reason'])).toMatch(/never closed by hand.*when the workflow finishes, when it is stopped, or when its session ends/)
  })

  reg.define(/^a reader of the store by plain SQL finds the run "r1" open$/, (w: Fx8World) => {
    const run = w.weRun!.run
    expect(kindRows(w, 'run-close', run), 'no close row was written').toEqual([])
    expect(launchRows(w, run).map((l) => [l.ended_at, l.unlisted_at]), 'the launch is still open').toEqual([[null, null]])
    expect(JSON.stringify(sql(w, "SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY node_id", run))).toBe(w.fxBefore!['rows'])
  })

  // ── held until the build met D524 and D616 (unit fx9-fix) ─────────
  // Written by unit fx8-bind-continuity as the rulings say them, and
  // registered unchanged once the run read gave the moment of each launch
  // and a relaunch settled the earlier launch's unfinished subagents.
  reg.define(/^an agent that reads the run "r1" sees it launched twice, with the moment of each launch$/, async (w: Fx8World) => {
    const read = await readRunAt(w, w.fxLaunches![0]!.run, w.fxAt!['result']! + 600)
    const head = headOf(read)
    expect(head.facts['launched']).toBe('2 times')
    // The moment of each launch: what the read says of the run, its facts and
    // its counts, holds the moment of the first launch and the moment of the
    // relaunch (to the second: the read's own form is an ISO time).
    const rows = launchRows(w, w.fxLaunches![0]!.run)
    expect(rows).toHaveLength(2)
    const said = JSON.stringify(head)
    for (const [i, l] of rows.entries()) expect(said, `the read names the moment of launch ${i + 1} (${isoOf(l.launched_at)})`).toContain(isoOf(l.launched_at).slice(0, 19))
  })
}

/**
 * The steps of the scenarios the build does not meet yet, written as the
 * rulings say them and NOT registered: a scenario with its held step
 * unbound stays on the debt register (tests/journal/wip-register.ts says
 * why, ruling by ruling), and the steps before it are registered and
 * checked by running them with the held step relaxed. Call this from
 * workflowContinuityFx8Definer, and take the scenario off the register,
 * when the build does what its rulings say (D524's and D616's held steps
 * were registered by unit fx9-fix, the build meeting them):
 *  - D603, D604, D789 against D373: a /restart (a resume) hands the agent
 *    no re-orientation, where D373 has a resume's start open with its lane's
 *    own thread.
 */
export const workflowContinuityFx8HeldDefiner = (reg: Registry<Fx8World>): void => {
  reg.define(/^the context the session-start hook emits after the restart carries (?:0) chapter summaries, (?:0) bookmarks and (?:0) recent developer turns$/, (w: Fx8World) => {
    const ctx = w.fxRestart!.context
    const found = packetLinesIn(ctx)
    // step-lint: allow unearned-absence -- the needle is the words of a /clear's packet (checkpoints.ts buildClearPacket and selfLines), and the same step shows the store holds the chapter, the bookmark and the turn they would be made from
    expect(ctx, `the start said: ${ctx}`).not.toMatch(/chapter summary|bookmark/i)
    expect([found.chapters, found.bookmarks, found.turns], 'no checkpoint and no turn in the context').toEqual([0, 0, 0])
    expect(found.other).toEqual([])
    // The text of the checkpoints and of the turn after them is not in it.
    for (const text of [w.fxRestart!.chapter!, w.fxRestart!.bookmark!, w.fxRestart!.lastPrompt.slice(0, 40)]) expect(ctx).not.toContain(text)
    // And the store holds all three: a /clear would have carried them.
    for (const text of [w.fxRestart!.chapter!, w.fxRestart!.bookmark!]) expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `${text}%`)).toHaveLength(1)
    expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ? AND created_at > (SELECT MAX(created_at) FROM nodes WHERE content LIKE ?)', `%${w.fxRestart!.lastPrompt.slice(0, 40)}%`, `${w.fxRestart!.bookmark!}%`)).toHaveLength(1)
  })

  reg.define(/^the context the session-start hook emits after the restart carries no re-orientation packet$/, (w: Fx8World) => {
    const ctx = w.fxRestart!.context
    const found = packetLinesIn(ctx)
    // The history it would have been made from is in the store, so the absence is the hook's.
    expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%${w.fxRestart!.lastPrompt.slice(0, 40)}%`).length).toBeGreaterThan(0)
    // No re-orientation of any kind: neither a /clear's packet (D187) nor the lane's own thread a fresh start opens with (D373).
    // step-lint: allow unearned-absence -- the needle is the words of a /clear's packet (checkpoints.ts buildClearPacket and selfLines), and the same step shows the store holds the chapter, the bookmark and the turn they would be made from
    expect(ctx, `the start said: ${ctx}`).not.toMatch(/re-orients on|re-oriented from|starts fresh|chapter summary|bookmark/i)
    expect(found).toEqual({ chapters: 0, bookmarks: 0, turns: 0, other: [] })
    expect(ctx).not.toContain(w.fxRestart!.lastPrompt.slice(0, 40))
  })
}
