/**
 * Where the documented rule cannot say which workflow run a subagent belongs
 * to (D668 to D671): the subagent is a lane of its own whose run is not yet
 * known until its stop event's transcript path or the client's run file
 * places it, never a guessed run (src/workflow-runs.ts placementOf,
 * placeAtStop, placeFromRunFile, restampPlacedLanes).
 *
 * The pure rules first, by example; then the recordings of Claude Code
 * 2.1.328 that hold the cases, replayed through the commands install wires,
 * with the client's run files where the client keeps them. One session here
 * is composed (the Agent tool's recorded subagents fired inside a recorded
 * workflow's session), said where it is built.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { registerSubagent, ENDED_NO_STOP } from '../src/persistence/session-registry.js'
import { RUN_ROWS_SQL } from '../src/runs.js'
import {
  workflowRunOfTranscriptPath, placementOf, placeAtStop, placeAtPacket, joinWorkflowRun, restampPlacedLanes, markWaiting, runFileIsWhole, workflowLaunchOf, PLACED_BY_STOP_PATH, PLACED_BY_RUN_FILE, PLACED_BY_START, PLACED_BY_LAUNCH,
  RUN_NOT_YET_KNOWN, WORKFLOW_SUBAGENT_TYPE,
} from '../src/workflow-runs.js'
import { OUTCOME_WITH_SUMMARY as S, OUTCOME_NO_STOP as X, PLACED_BY_WORDS, EXTRA_DETAIL_MARK, NOTICED_BY_CANDIDATE_RUNS_ENDED } from '../src/subagent-endings.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const rows = <T = Record<string, unknown>>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const V = '2.1.328'
const launchesOf = (events: Array<Record<string, unknown>>): [{ run: string; label: string | null }, { run: string; label: string | null }] =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])].filter((l) => l !== null) : []))
    .map((l) => ({ run: l!.run, label: l!.label })) as never
interface Reg { agent_id: string; agent_type: string | null; workflow_run: string | null; workflow_wait: number | null; workflow_placed_by: string | null; workflow_restamp: number | null }
const regs = (w: CaptureWorld): Reg[] => rows<Reg>(w.dbPath!, "SELECT agent_id, agent_type, workflow_run, workflow_wait, workflow_placed_by, workflow_restamp FROM session_registry WHERE agent_id != '' ORDER BY started_at, agent_id")
/** Each agent's rows: writer and run, by its id. */
const laneRows = (w: CaptureWorld, agent: string): Array<{ writer: string; run: string | null; kind: string | null; restamped: string | null }> => rows(w.dbPath!,
  `SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_run') AS run, json_extract(metadata_json, '$.kind') AS kind,
          json_extract(metadata_json, '$._writer_restamped') AS restamped FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, agent)

describe('the run a transcript path names (D669, D670: assumed, never documented)', () => {
  it('reads the directory below the last subagents/workflows pair, a file below it', () => {
    expect(workflowRunOfTranscriptPath('/home/dev/.claude/projects/-probe-work/488aa0b5/subagents/workflows/wf_a286fd37-9a9/agent-a397b88.jsonl')).toBe('wf_a286fd37-9a9')
    expect(workflowRunOfTranscriptPath('C:\\Users\\dev\\.claude\\projects\\p\\s\\subagents\\workflows\\wf_1\\agent-a.jsonl')).toBe('wf_1')
    // An Agent-tool subagent's transcript sits under no run.
    expect(workflowRunOfTranscriptPath('/home/dev/.claude/projects/-probe-work/77a5153b/subagents/agent-a750250.jsonl')).toBeNull()
    // No file below the run's directory, a dot name, an empty name, no path.
    expect(workflowRunOfTranscriptPath('/x/subagents/workflows/wf_1')).toBeNull()
    expect(workflowRunOfTranscriptPath('/x/subagents/workflows/../agent.jsonl')).toBeNull()
    expect(workflowRunOfTranscriptPath('/x/subagents/workflows/./agent.jsonl')).toBeNull()
    expect(workflowRunOfTranscriptPath('')).toBeNull()
    expect(workflowRunOfTranscriptPath(undefined)).toBeNull()
    expect(workflowRunOfTranscriptPath(42)).toBeNull()
    // The LAST `subagents` name alone decides: an outer directory that
    // happens to hold the words is never read (R3).
    expect(workflowRunOfTranscriptPath('/w/subagents/workflows/old/p/s/subagents/workflows/wf_2/agent-a.jsonl')).toBe('wf_2')
    expect(workflowRunOfTranscriptPath('/w/subagents/workflows/old/a/subagents/workflows')).toBeNull()
    expect(workflowRunOfTranscriptPath('/w/subagents/workflows/old/a/subagents/workflows/')).toBeNull()
    // An Agent-tool subagent's transcript under a project directory that
    // itself holds `subagents/workflows`: its own `subagents` is the last,
    // followed by its file, so no run.
    expect(workflowRunOfTranscriptPath('/home/u/subagents/workflows/proj/s/subagents/agent-x.jsonl')).toBeNull()
    // Repeated separators count as one; a trailing one leaves no file.
    expect(workflowRunOfTranscriptPath('/p//s/subagents//workflows//wf_3///agent-a.jsonl')).toBe('wf_3')
    expect(workflowRunOfTranscriptPath('/p/s/subagents/workflows/wf_3/')).toBeNull()
  })

  it('places by the path over a start\'s count, by one run file, never by a guess', () => {
    const launched = new Set(['A', 'B'])
    const none = { run: null, by: null }
    expect(placementOf({ current: none, stopPath: 'A', runFiles: [], launched })).toEqual({ run: 'A', by: PLACED_BY_STOP_PATH })
    // The path outranks a join made by counting the runs open.
    expect(placementOf({ current: { run: 'B', by: PLACED_BY_START }, stopPath: 'A', runFiles: [], launched })).toEqual({ run: 'A', by: PLACED_BY_STOP_PATH })
    expect(placementOf({ current: { run: 'A', by: PLACED_BY_START }, stopPath: 'A', runFiles: [], launched })).toBeNull()
    expect(placementOf({ current: { run: 'A', by: PLACED_BY_STOP_PATH }, stopPath: 'A', runFiles: [], launched })).toBeNull()
    // A path agreeing with a run file's placement: the lane's own signal named.
    expect(placementOf({ current: { run: 'A', by: PLACED_BY_RUN_FILE }, stopPath: 'A', runFiles: [], launched })).toEqual({ run: 'A', by: PLACED_BY_STOP_PATH })
    // A run the session never launched places nothing, by either signal.
    expect(placementOf({ current: none, stopPath: 'Z', runFiles: ['Z'], launched })).toBeNull()
    expect(placementOf({ current: { run: 'A', by: PLACED_BY_LAUNCH }, stopPath: 'Z', runFiles: [], launched })).toBeNull()
    // One run file names it: that run; two: nowhere; a placed lane keeps its run.
    expect(placementOf({ current: none, stopPath: null, runFiles: ['B'], launched })).toEqual({ run: 'B', by: PLACED_BY_RUN_FILE })
    expect(placementOf({ current: none, stopPath: null, runFiles: ['A', 'B'], launched })).toBeNull()
    expect(placementOf({ current: none, stopPath: null, runFiles: ['B', 'B'], launched })).toEqual({ run: 'B', by: PLACED_BY_RUN_FILE })
    expect(placementOf({ current: { run: 'A', by: PLACED_BY_START }, stopPath: null, runFiles: ['B'], launched })).toBeNull()
    expect(placementOf({ current: none, stopPath: null, runFiles: [], launched })).toBeNull()
  })
})

describe('two workflows at once (two-workflows-at-once.ndjson, 2.1.328)', () => {
  const file = 'two-workflows-at-once.ndjson'

  it('each subagent waits for its run until its stop\'s path places it; rows drained before are stamped anew by the drain', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, file)
    const [a, b] = launchesOf(events)
    const firstStop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    // Up to the first stop, and the drain runs then: the rows already
    // written name each subagent as its own writer and no run.
    replayRecordedSession(w, events, { lines: (l) => l < firstStop })
    await drainStaging(w)
    const before = regs(w)
    expect(before).toHaveLength(5)
    expect(before.every((r) => r.workflow_run === null && r.workflow_wait === 1)).toBe(true)
    const early = before.flatMap((r) => laneRows(w, r.agent_id))
    expect(early.length).toBeGreaterThan(0)
    for (const r of before) for (const x of laneRows(w, r.agent_id)) expect([x.writer, x.run]).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}`, null])
    // The run's read says how many lanes of its session wait.
    expect(w.store!.runLanes(b.run)!.run_not_yet_known).toEqual({ lanes: 5, reads: RUN_NOT_YET_KNOWN })
    // The rest, and the drain.
    replayRecordedSession(w, events, { lines: (l) => l >= firstStop })
    await drainStaging(w)
    // Each placed in the run its own transcript path names.
    const byPath = new Map(events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => [String(e['agent_id']), workflowRunOfTranscriptPath(e['agent_transcript_path'])]))
    const after = regs(w)
    for (const r of after) {
      expect(r.workflow_run, r.agent_id).toBe(byPath.get(r.agent_id))
      expect(r.workflow_wait).toBeNull()
      expect(r.workflow_restamp).toBeNull()
    }
    expect(w.store!.runLanes(a.run)!.lanes).toHaveLength(3)
    expect(w.store!.runLanes(b.run)!.lanes).toHaveLength(2)
    expect(w.store!.runLanes(a.run)!.run_not_yet_known.lanes).toBe(0)
    // Every row of every lane names its run now, those drained before the
    // placement stamped anew with the stamp they replaced kept.
    for (const r of after) {
      const xs = laneRows(w, r.agent_id)
      expect(xs.every((x) => x.writer === `${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}` && x.run === r.workflow_run), r.agent_id).toBe(true)
    }
    const restamped = after.flatMap((r) => laneRows(w, r.agent_id)).filter((x) => x.restamped !== null)
    expect(restamped.length).toBe(early.length)
    for (const x of restamped) expect(JSON.parse(x.restamped!)).toMatchObject({ run: null })
    // All five ended with their summaries.
    for (const run of [a.run, b.run]) expect(w.store!.runLanes(run)!.lanes.every((l) => l.outcome === S && l.placed_by === PLACED_BY_WORDS['stop-path'])).toBe(true)
  }, 180_000)

  it('a path with no run directory, or naming a run the session never launched, places nothing; the lanes stay "run not yet known" and nothing throws (D670)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, file)
    const [, b] = launchesOf(events)
    const firstStop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    replayRecordedSession(w, events, { lines: (l) => l < firstStop })
    const session = String(events[0]!['session_id'])
    const agent = regs(w)[0]!.agent_id
    // What a stop does with a path the client laid out otherwise: the
    // placement read on the store's own handle, as the stop's hook runs it.
    const db = new DatabaseSync(w.dbPath!)
    try {
      expect(placeAtStop(db as never, session, agent, '/home/dev/.claude/projects/p/s/subagents/agent-x.jsonl', 1)).toBeNull()
      expect(placeAtStop(db as never, session, agent, '/home/dev/.claude/projects/p/s/subagents/workflows/wf_never_launched/agent-x.jsonl', 1)).toBeNull()
      expect(placeAtStop(db as never, session, agent, 'not a path at all', 1)).toBeNull()
      expect(placeAtStop(db as never, session, agent, null, 1)).toBeNull()
    } finally { db.close() }
    expect(regs(w).every((r) => r.workflow_run === null && r.workflow_wait === 1)).toBe(true)
    expect(w.store!.runLanes(b.run)!.run_not_yet_known.lanes).toBe(5)
    expect(w.store!.runLanes(b.run)!.lanes).toEqual([])
  }, 180_000)
})

describe('a stop whose path names a run with no launch on record, its lane standing in another run by counting (D669: never a guessed run)', () => {
  // two-workflows-at-once with its first launch's hook left out until every
  // subagent has stopped: the launch the store never took. The five starts
  // then find one launch open, or are joined by it.
  it('the lane goes back to waiting with that run as its candidate and its rows lose the wrong run; a stop that agrees changes nothing; the launch arriving later places it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-at-once.ndjson')
    const [a, b] = launchesOf(events)
    const late = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response'])?.run === a.run)
    const firstStop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    const lastStop = events.reduce((n, e, i) => (e['hook_event_name'] === 'SubagentStop' ? i : n), -1)
    replayRecordedSession(w, events, { lines: (l) => l < firstStop && l !== late })
    await drainStaging(w)
    // All five stand in the one run on record, some by their start, one by its launch.
    expect(new Set(regs(w).map((r) => r.workflow_run))).toEqual(new Set([b.run]))
    expect(new Set(regs(w).map((r) => r.workflow_placed_by))).toEqual(new Set([PLACED_BY_START, PLACED_BY_LAUNCH]))
    const by = new Map(regs(w).map((r) => [r.agent_id, r.workflow_placed_by]))
    // Each event drained before the next: a lane's calls are rows of the wrong run before its stop.
    const wrong = new Set<string>()
    for (let i = firstStop; i <= lastStop; i++) {
      replayRecordedSession(w, events, { lines: (l) => l === i })
      if (events[i]!['hook_event_name'] === 'SubagentStop') continue
      await drainStaging(w)
      for (const x of rows<{ agent: string }>(w.dbPath!, "SELECT DISTINCT json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes WHERE json_extract(metadata_json, '$._writer_run') = ?", b.run)) wrong.add(x.agent)
    }
    await drainStaging(w)
    const named = new Map(events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => [String(e['agent_id']), workflowRunOfTranscriptPath(e['agent_transcript_path'])]))
    const ofA = regs(w).filter((r) => named.get(r.agent_id) === a.run)
    const ofB = regs(w).filter((r) => named.get(r.agent_id) === b.run)
    expect([ofA.length, ofB.length]).toEqual([3, 2])
    expect(ofA.every((r) => wrong.has(r.agent_id)), 'every lane of the lost launch had a row naming the other run before its stop').toBe(true)
    for (const r of ofA) {
      expect([r.workflow_run, r.workflow_wait, r.workflow_placed_by, r.workflow_restamp], r.agent_id).toEqual([null, 1, null, null])
      expect(rows(w.dbPath!, 'SELECT workflow_candidates AS c FROM session_registry WHERE agent_id = ?', r.agent_id)).toEqual([{ c: JSON.stringify([a.run]) }])
      const xs = laneRows(w, r.agent_id)
      expect(xs.length).toBeGreaterThan(1)
      for (const x of xs) expect([x.writer, x.run], r.agent_id).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}`, null])
    }
    for (const r of ofB) {
      expect([r.workflow_run, r.workflow_wait, r.workflow_placed_by], r.agent_id).toEqual([b.run, null, by.get(r.agent_id)])
      for (const x of laneRows(w, r.agent_id)) expect([x.run, x.restamped]).toEqual([b.run, null])
    }
    expect(w.store!.runLanes(b.run)!.lanes.map((l) => l.agent_id).sort()).toEqual(ofB.map((r) => r.agent_id).sort())
    expect(w.store!.runLanes(b.run)!.run_not_yet_known.lanes).toBe(0)
    // The launch arrives at last: each is placed in it, by the path its stop named.
    replayRecordedSession(w, events, { lines: (l) => l === late })
    await drainStaging(w)
    for (const r of regs(w).filter((x) => named.get(x.agent_id) === a.run)) {
      expect([r.workflow_run, r.workflow_wait, r.workflow_placed_by], r.agent_id).toEqual([a.run, null, PLACED_BY_STOP_PATH])
      for (const x of laneRows(w, r.agent_id)) expect(x.run, r.agent_id).toBe(a.run)
    }
    expect(w.store!.runLanes(a.run)!.lanes).toHaveLength(3)
    expect(regs(w).filter((r) => r.workflow_run === b.run)).toHaveLength(2)
  }, 180_000)

  /** One session with wf_B launched and a lane in it, placed by `by`. */
  async function inB(by: string | null): Promise<{ w: CaptureWorld; db: never; reg: () => unknown[] }> {
    const w = world()
    await openCaptureWorld(w)
    const s = w.store!
    s.openWorkflowRun({ sessionId: 's1', launch: { run: 'wf_B', taskId: 't-B', label: 'B', transcriptDir: null }, at: 10 })
    registerSubagent(s.store.database as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    s.store.database.prepare("UPDATE session_registry SET workflow_run = 'wf_B', workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = NULL WHERE agent_id = 'a1'").run(by)
    return { w, db: s.store.database as never, reg: () => { const r = regs(w)[0]!; return [r.workflow_run, r.workflow_wait, r.workflow_placed_by, r.workflow_restamp] } }
  }
  const stopIn = (run: string): string => `/p/s1/subagents/workflows/${run}/agent-a1.jsonl`

  it('only a join by counting gives way: a lane its stop\'s path or the client\'s run file placed keeps its run, one an earlier build joined with no word of how does not', async () => {
    for (const by of [PLACED_BY_STOP_PATH, PLACED_BY_RUN_FILE]) {
      const t = await inB(by)
      expect(placeAtStop(t.db, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
      expect(t.reg(), by).toEqual(['wf_B', null, by, null])
    }
    for (const by of [PLACED_BY_START, PLACED_BY_LAUNCH, null]) {
      const t = await inB(by)
      expect(placeAtStop(t.db, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
      expect(t.reg(), String(by)).toEqual([null, 1, null, 13])
      // The same stop again (a replay of it) changes nothing.
      expect(placeAtStop(t.db, 's1', 'a1', stopIn('wf_A'), 14)).toBeNull()
      expect(t.reg(), String(by)).toEqual([null, 1, null, 13])
    }
  })

  it('a stop that agrees, or names no run, changes nothing', async () => {
    const t = await inB(PLACED_BY_START)
    for (const p of [stopIn('wf_B'), '/p/s1/subagents/agent-a1.jsonl', null]) {
      expect(placeAtStop(t.db, 's1', 'a1', p, 13)).toBeNull()
      expect(t.reg()).toEqual(['wf_B', null, PLACED_BY_START, null])
    }
  })

  it('the launch landing between the stop\'s read of the launches and its write: the lane is placed in it, not left waiting', async () => {
    const t = await inB(PLACED_BY_START)
    const s = t.w.store!
    let opened = false
    const real = s.store.database
    const staged = { prepare: (sql: string) => {
      if (!opened && sql.startsWith('UPDATE session_registry SET workflow_run = NULL')) {
        opened = true
        s.openWorkflowRun({ sessionId: 's1', launch: { run: 'wf_A', taskId: 't-A', label: 'A', transcriptDir: null }, at: 12 })
      }
      return real.prepare(sql)
    } }
    expect(placeAtStop(staged as never, 's1', 'a1', stopIn('wf_A'), 13)).toBe('wf_A')
    expect(opened).toBe(true)
    expect(t.reg()).toEqual(['wf_A', null, PLACED_BY_STOP_PATH, 13])
  })

  // One workflow, its launch's hook left out until its subagents have
  // stopped: nothing was open at their starts, so no join is undone.
  for (const [file, launch, stopped] of [['workflow-1-subagent-1-call.ndjson', 10, 1], ['two-workflows-at-once.ndjson', -1, 5]] as const) {
    it(`a subagent that stood in no run when it stopped waits for the run its stop names, and that run's launch, recorded later, places it (${file})`, async () => {
      const w = world()
      await openCaptureWorld(w)
      const events = recordedSession(V, file)
      const isLaunch = (e: Record<string, unknown>): boolean => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null
      const late = events.flatMap((e, i) => (isLaunch(e) ? [i] : []))
      if (launch !== -1) expect(late).toEqual([launch])
      const lastStop = events.reduce((n, e, i) => (e['hook_event_name'] === 'SubagentStop' ? i : n), -1)
      const named = new Map(events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => [String(e['agent_id']), workflowRunOfTranscriptPath(e['agent_transcript_path'])]))
      expect(named.size).toBe(stopped)
      replayRecordedSession(w, events, { lines: (l) => l <= lastStop && !late.includes(l) })
      await drainStaging(w)
      expect(regs(w)).toHaveLength(stopped)
      for (const r of regs(w)) {
        expect([r.workflow_run, r.workflow_wait], r.agent_id).toEqual([null, 1])
        expect(rows(w.dbPath!, 'SELECT workflow_candidates AS c FROM session_registry WHERE agent_id = ?', r.agent_id)).toEqual([{ c: JSON.stringify([named.get(r.agent_id)]) }])
      }
      replayRecordedSession(w, events, { lines: (l) => late.includes(l) })
      await drainStaging(w)
      for (const r of regs(w)) {
        expect([r.workflow_run, r.workflow_wait, r.workflow_placed_by, r.workflow_restamp], r.agent_id).toEqual([named.get(r.agent_id), null, PLACED_BY_STOP_PATH, null])
        const xs = laneRows(w, r.agent_id)
        expect(xs.length).toBeGreaterThan(0)
        for (const x of xs) expect([x.writer, x.run], r.agent_id).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}`, named.get(r.agent_id)])
      }
    }, 180_000)
  }

  /** a1 of s1, of a type, standing in no run: waiting with `candidates`, or not waiting (null). */
  async function unplaced(type: string, wait: number | null, candidates: string[] | null): Promise<{ w: CaptureWorld; db: never; reg: () => unknown[]; candidates: () => unknown }> {
    const t = await inB(null)
    t.w.store!.store.database.prepare("UPDATE session_registry SET agent_type = ?, workflow_run = NULL, workflow_placed_by = NULL, workflow_wait = ?, workflow_candidates = ?, workflow_restamp = NULL WHERE agent_id = 'a1'")
      .run(type, wait, candidates === null ? null : JSON.stringify(candidates))
    return { ...t, candidates: () => JSON.parse(rows<{ c: string }>(t.w.dbPath!, "SELECT workflow_candidates AS c FROM session_registry WHERE agent_id = 'a1'")[0]!.c ?? 'null') }
  }
  const launchA = (w: CaptureWorld, session = 's1'): void => { w.store!.openWorkflowRun({ sessionId: session, launch: { run: 'wf_A', taskId: 't-A', label: 'A', transcriptDir: null }, at: 20 }) }

  it('one that waits with another run among its candidates keeps that one and gains the run its stop names, whose launch places it', async () => {
    const t = await unplaced(WORKFLOW_SUBAGENT_TYPE, 1, ['wf_B'])
    expect(placeAtStop(t.db, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
    expect(t.candidates()).toEqual(['wf_B', 'wf_A'])
    launchA(t.w)
    expect(t.reg()).toEqual(['wf_A', null, PLACED_BY_STOP_PATH, 20])
    expect(t.w.store!.runLanes('wf_B')!.run_not_yet_known.lanes).toBe(0)
  })

  it('a named type started with no workflow on record waits from its stop on; one the Agent tool named never does', async () => {
    const t = await unplaced('limited3', null, null)
    expect(placeAtStop(t.db, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
    expect(t.reg()).toEqual([null, 1, null, 13])
    launchA(t.w)
    expect(t.reg()).toEqual(['wf_A', null, PLACED_BY_STOP_PATH, 20])
    const own = await unplaced('limited3', 0, null)
    expect(placeAtStop(own.db, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
    expect(own.reg()).toEqual([null, 0, null, null])
    launchA(own.w)
    expect(own.reg()).toEqual([null, 0, null, null])
  })

  it('the client\'s run file placing the lane between the stop\'s read and its write: that placement stands, the stop clears only the run it read', async () => {
    const t = await inB(PLACED_BY_START)
    const real = t.w.store!.store.database
    let moved = false
    const staged = { prepare: (sql: string) => {
      if (!moved && sql.startsWith('UPDATE session_registry SET workflow_run = NULL')) {
        moved = true
        real.prepare("UPDATE session_registry SET workflow_run = 'wf_C', workflow_placed_by = ? WHERE agent_id = 'a1'").run(PLACED_BY_RUN_FILE)
      }
      return real.prepare(sql)
    } }
    expect(placeAtStop(staged as never, 's1', 'a1', stopIn('wf_A'), 13)).toBeNull()
    expect(moved).toBe(true)
    expect(t.reg()).toEqual(['wf_C', null, PLACED_BY_RUN_FILE, null])
  })

  it('a launch places only what waits in its own session or one a /clear links to it: another session\'s lane waiting for a run of that id stays', async () => {
    const t = await unplaced(WORKFLOW_SUBAGENT_TYPE, 1, ['wf_A'])
    launchA(t.w, 's2')
    expect(t.reg()).toEqual([null, 1, null, null])
  })

  it('a relaunch of a run on record places no waiting lane: what waits for that run was never named by a stop', async () => {
    const t = await inB(null)
    t.w.store!.store.database.prepare("UPDATE session_registry SET workflow_run = NULL, workflow_wait = 1, workflow_candidates = '[\"wf_B\"]', stopped_at = 12 WHERE agent_id = 'a1'").run()
    t.w.store!.openWorkflowRun({ sessionId: 's1', launch: { run: 'wf_B', taskId: 't-B2', label: 'B', transcriptDir: null }, at: 20 })
    expect(t.reg()).toEqual([null, 1, null, null])
  })
})

describe('two workflows of one name, one stopped (two-workflows-one-name-one-stopped.ndjson, 2.1.328)', () => {
  const file = 'two-workflows-one-name-one-stopped.ndjson'

  it('with the client\'s run files, the stopped run\'s two are placed by its file when the list drops it and settled; the finishing run\'s two by their stops', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, file)
    const [stopped, finishing] = launchesOf(events)
    clientRunFilesBeside(w, V, file)
    replayRecordedSession(w, events)
    await drainStaging(w)
    const s = w.store!.runLanes(stopped.run)!
    expect(s.lanes).toHaveLength(2)
    for (const l of s.lanes) {
      expect([l.outcome, l.placed_by, l.placed_by_mark]).toEqual([X, PLACED_BY_WORDS['run-file'], EXTRA_DETAIL_MARK])
      // its rows (its PreToolUse alone was sent: none) and its registration name the run
    }
    const f = w.store!.runLanes(finishing.run)!
    expect(f.lanes.map((l) => [l.outcome, l.placed_by])).toEqual([[S, PLACED_BY_WORDS['stop-path']], [S, PLACED_BY_WORDS['stop-path']]])
    expect(f.run_not_yet_known.lanes).toBe(0)
  }, 180_000)

  it('without the run files, the stopped run\'s two stay "run not yet known", counted by the run\'s read, and are never put in the other run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, file)
    const [stopped, finishing] = launchesOf(events)
    replayRecordedSession(w, events)
    await drainStaging(w)
    expect(w.store!.runLanes(stopped.run)!.lanes).toEqual([])
    expect(w.store!.runLanes(stopped.run)!.run_not_yet_known).toEqual({ lanes: 2, reads: RUN_NOT_YET_KNOWN })
    expect(w.store!.runLanes(finishing.run)!.lanes).toHaveLength(2)
    expect(w.store!.runLanes(finishing.run)!.run_not_yet_known.lanes).toBe(2)
    const waiting = regs(w).filter((r) => r.workflow_wait === 1)
    expect(waiting).toHaveLength(2)
    for (const r of waiting) {
      expect(r.workflow_run).toBeNull()
      // Its own writer, no run, on every row it has.
      for (const x of laneRows(w, r.agent_id)) expect([x.writer, x.run]).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}`, null])
    }
  }, 180_000)
})

/**
 * (D669, D671's other side) An Agent-tool subagent the main agent started
 * while a workflow runs is never put in the workflow's run: its transcript
 * path is under no run, and the workflow's run file does not name it.
 *
 * COMPOSED SESSIONS, said as such: no recording holds the Agent tool and a
 * workflow in one session, so each of the five recorded Agent-tool sessions
 * (2.1.327 and 2.1.328) is fired inside the recorded workflow session of
 * workflow-named-agent-type.ndjson, after both of its `reviewer` subagents
 * started (a named type, so nothing at a start says which is the
 * workflow's) and before the workflow's own next Stop: every payload is the
 * client's own and unchanged but for the session id the replay puts in (the
 * Agent-tool session's events carry the host's), and only the order is
 * composed. Left out of the inserted session are its own session start,
 * session end and instructions events, which belong to the host session (a
 * second session start would settle the host's subagents). Its lists of
 * background tasks are fired as recorded: taken where no workflow ran, they
 * drop the workflow for a moment, settling and run-file-placing what the
 * drop allows, until the host's next Stop names it again and the settling
 * is undone (D608's rule); the end state is what is asserted. Honest
 * because every decision under test reads only one subagent's own events
 * (its start, its stop's path, the Agent tool's return or notification
 * naming it) and the workflow's run file, all as the client wrote them.
 */
describe('an Agent-tool subagent started while a workflow runs is never placed in the workflow\'s run (composed sessions)', () => {
  const HOST = 'workflow-named-agent-type.ndjson'
  const INSERTED: Array<[string, string]> = [
    ['2.1.327', 'agent-tool-background-return.ndjson'],
    ['2.1.327', 'agent-tool-failures-and-turn-limits.ndjson'],
    ['2.1.327', 'agent-tool-resumed-subagent.ndjson'],
    ['2.1.328', 'agent-tool-resumed-after-summary.ndjson'],
    ['2.1.328', 'agent-tool-turn-limit-6.ndjson'],
  ]
  for (const [v, f] of INSERTED) {
    it(`${v}/${f} inside a workflow of two reviewers`, async () => {
      const w = world()
      await openCaptureWorld(w)
      const host = recordedSession(V, HOST)
      const [wf] = launchesOf(host)
      const session = String(host[0]!['session_id'])
      const reviewers = host.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
      const afterStarts = host.reduce((n, e, i) => (e['hook_event_name'] === 'SubagentStart' ? i : n), -1)
      const inserted = recordedSession(v, f)
      const tool = [...new Set(inserted.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))]
      expect(tool.length).toBeGreaterThan(0)
      // Every recorded stop of these subagents names a transcript under no run.
      for (const e of inserted.filter((x) => x['hook_event_name'] === 'SubagentStop')) expect(workflowRunOfTranscriptPath(e['agent_transcript_path'])).toBeNull()
      clientRunFilesBeside(w, V, HOST)
      replayRecordedSession(w, host, { lines: (l) => l <= afterStarts })
      const own = (l: number, e: Record<string, unknown>): boolean => !['SessionStart', 'SessionEnd', 'InstructionsLoaded'].includes(String(e['hook_event_name'])) && l >= 0
      const firstStart = inserted.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
      replayRecordedSession(w, inserted, { sessionId: session, lines: (l, e) => own(l, e) && l <= firstStart })
      // At its start, with the workflow running, nothing says whose it is:
      // its run is not yet known, and the workflow's read counts it.
      expect(regs(w).find((r) => r.agent_id === String(inserted[firstStart]!['agent_id']))?.workflow_wait).toBe(1)
      expect(w.store!.runLanes(wf.run)!.run_not_yet_known.lanes).toBeGreaterThanOrEqual(1)
      replayRecordedSession(w, inserted, { sessionId: session, lines: (l, e) => own(l, e) && l > firstStart })
      replayRecordedSession(w, host, { lines: (l) => l > afterStarts })
      await drainStaging(w)
      const read = w.store!.runLanes(wf.run)!
      // The run lists its two reviewers and nobody else, each ended with its summary.
      expect(read.lanes.map((l) => l.agent_id).sort()).toEqual([...reviewers].sort())
      expect(read.lanes.every((l) => l.outcome === S && l.placed_by === PLACED_BY_WORDS['stop-path'])).toBe(true)
      const byId = new Map(regs(w).map((r) => [r.agent_id, r]))
      for (const a of tool) {
        const r = byId.get(a)!
        expect(r.workflow_run, `${a} was put in the workflow's run`).toBeNull()
        // Its rows carry its type's writer and no run, as any Agent-tool subagent's.
        for (const x of laneRows(w, a)) {
          expect(x.run, `${a}: a row naming a run`).toBeNull()
          if (r.workflow_wait !== 1) expect(x.writer).toBe(r.agent_type)
        }
      }
      // None is left waiting: the Agent tool named each of its own, and one
      // nothing of the Agent tool's names (one the client refused in the
      // foreground: its failure, then the Agent call's failure, naming no
      // agent) is ruled out once the workflow ended with its run file found
      // naming it nowhere (R2). The run's read counts none.
      expect(tool.filter((a) => byId.get(a)!.workflow_wait === 1)).toEqual([])
      expect(read.run_not_yet_known.lanes).toBe(0)
    }, 180_000)
  }
})

// ── Unit 2b's review: R1, R2, R5, R4's probes ──────────────────────────

/** Fire events one at a time, the drain run after each, as a serving
 *  process drains between hooks: the order is the array's. */
async function replayDraining(w: CaptureWorld, events: Array<Record<string, unknown>>, opts: { sessionId?: string } = {}): Promise<void> {
  for (let i = 0; i < events.length; i++) {
    replayRecordedSession(w, events, { ...opts, lines: (l) => l === i })
    await drainStaging(w)
  }
}
const without = (events: Array<Record<string, unknown>>, names: string[]): Array<Record<string, unknown>> =>
  events.filter((e) => !names.includes(String(e['hook_event_name'])))

describe('R1: a lane its launch\'s open joins after a row of it drained keeps no row without its run', () => {
  // COMPOSED, said as such: workflow-3-subagents-2-calls.ndjson (2.1.328)
  // with its first SubagentStart and that subagent's first Bash call moved
  // ahead of the Workflow tool's PostToolUse, the drain run after every
  // event. The client runs the hooks of a launch and of its subagents at
  // once (README, 2.1.327: several starts in one millisecond), so a
  // subagent's start and first call reaching the store before its launch's
  // hook is an order it can produce; every payload is the client's own.
  it('every row of every lane names the run once the drain has run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'workflow-3-subagents-2-calls.ndjson')
    const launch = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const agent = String(events[start]!['agent_id'])
    const call = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent)
    expect(start).toBeGreaterThan(launch)
    const moved = [...events.slice(0, launch), events[start]!, events[call]!, ...events.slice(launch).filter((e) => e !== events[start] && e !== events[call])]
    await replayDraining(w, moved)
    const [wf] = launchesOf(events)
    const lanes = regs(w)
    expect(lanes.map((r) => r.workflow_run)).toEqual([wf.run, wf.run, wf.run])
    expect(lanes.find((r) => r.agent_id === agent)!.workflow_placed_by).toBe(PLACED_BY_LAUNCH)
    for (const r of lanes) {
      const xs = laneRows(w, r.agent_id)
      expect(xs.length).toBeGreaterThan(0)
      for (const x of xs) expect([x.writer, x.run], r.agent_id).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${r.agent_id}`, wf.run])
      expect(r.workflow_restamp).toBeNull()
    }
  }, 300_000)
})

describe('R5: a lane\'s rows follow the lane, the run its summary carries included', () => {
  it('a lane with a summary row re-placed by a later stop\'s path: the summary\'s run and stamp are the new run\'s, the old run kept beside', async () => {
    // Library level, the store's own inputs: two launches of one session,
    // a lane joined to the first at its start and ended with its summary,
    // then a stop naming the second run (a path no recording holds for a
    // lane already summarized: the rule, not the client, is under test).
    const w = world()
    await openCaptureWorld(w)
    const s = w.store!
    const db = s.store.database
    for (const r of ['wf_A', 'wf_B']) s.openWorkflowRun({ sessionId: 's1', launch: { run: r, taskId: `t-${r}`, label: r, transcriptDir: null }, at: 10 })
    registerSubagent(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    joinWorkflowRun(db as never, 's1', 'a1', 'wf_A', PLACED_BY_START, 11)
    expect(s.retireWorkflowLane({ sessionId: 's1', agentId: 'a1' }, { report: 'found 3 callers', at: 12 })?.summaryId).toBeTruthy()
    expect(placeAtStop(db as never, 's1', 'a1', '/p/s1/subagents/workflows/wf_B/agent-a1.jsonl', 13)).toBe('wf_B')
    db.transaction(() => restampPlacedLanes(db as never), { mode: 'immediate' })
    const [row] = rows<{ run: string; wrun: string; was: string }>(w.dbPath!,
      "SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$._writer_run') AS wrun, json_extract(metadata_json, '$._writer_restamped') AS was FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")
    expect([row!.run, row!.wrun]).toEqual(['wf_B', 'wf_B'])
    expect(JSON.parse(row!.was)).toMatchObject({ run: 'wf_A', row_run: 'wf_A' })
    // The plain-SQL read of each run (RUN_ROWS_SQL reads `$.run` first).
    const kinds = (run: string): string[] => rows<{ kind: string }>(w.dbPath!, `SELECT kind FROM (${RUN_ROWS_SQL})`, run, run).map((r) => String(r.kind))
    expect(kinds('wf_B')).toContain('subagent-summary')
    expect(kinds('wf_A')).not.toContain('subagent-summary')
  })

  it('a read error leaves a lane\'s restamp mark for the next tick (the shadow review\'s (i))', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.store!.store.database
    registerSubagent(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    joinWorkflowRun(db as never, 's1', 'a1', 'wf_A', PLACED_BY_START, 11)
    // A handle whose read of the journal's rows fails, as a busy or damaged
    // store's would; every other statement is the store's own.
    const failing = { prepare: (sql: string) => (/FROM nodes/.test(sql) ? { all: () => { throw new Error('disk I/O error') }, get: () => undefined, run: () => ({}) } : db.prepare(sql)) }
    expect(restampPlacedLanes(failing as never)).toBe(0)
    expect(rows(w.dbPath!, "SELECT workflow_restamp FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ workflow_restamp: 11 }])
    // The store's own handle then clears it (no row is out of step).
    db.transaction(() => restampPlacedLanes(db as never), { mode: 'immediate' })
    expect(rows(w.dbPath!, "SELECT workflow_restamp FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ workflow_restamp: null }])
  })
})

describe('R2: a run counts only the lanes that waited on it; one its runs\' files rule out is no workflow\'s', () => {
  // COMPOSED, said as such: workflow-1-subagent-1-call.ndjson (2.1.328) as
  // the session; while its workflow runs, the foreground Agent-tool
  // subagent `broken` the client refused (2.1.327
  // agent-tool-failures-and-turn-limits.ndjson, its prompt, the Agent
  // call, the start, the failure and the call's failure); after the
  // workflow's result, a later workflow (2.1.328
  // workflow-2-subagents-no-calls.ndjson). Every payload is the client's
  // own, the inserted ones under the host's session id; their own session
  // start, end and instruction events are the host's and left out.
  const build = async (files: boolean): Promise<{ w: CaptureWorld; first: string; later: string; broken: string; counts: number[] }> => {
    const w = world()
    await openCaptureWorld(w)
    const host = recordedSession(V, 'workflow-1-subagent-1-call.ndjson')
    const session = String(host[0]!['session_id'])
    const [first] = launchesOf(host)
    const result = host.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>'))
    const failures = recordedSession('2.1.327', 'agent-tool-failures-and-turn-limits.ndjson')
    const refusal = failures.findIndex((e) => e['hook_event_name'] === 'PostToolUseFailure' && e['tool_name'] === 'Agent')
    const brokenStart = failures.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const broken = String(failures[brokenStart]!['agent_id'])
    expect(failures.slice(brokenStart, refusal + 1).map((e) => e['hook_event_name'])).toEqual(['SubagentStart', 'StopFailure', 'PostToolUseFailure'])
    const later = recordedSession(V, 'workflow-2-subagents-no-calls.ndjson')
    const [second] = launchesOf(later)
    if (files) clientRunFilesBeside(w, V, 'workflow-1-subagent-1-call.ndjson')
    const counts: number[] = []
    const count = (): number => w.store!.runLanes(first.run)!.run_not_yet_known.lanes
    replayRecordedSession(w, host, { lines: (l) => l < result })
    replayRecordedSession(w, failures, { sessionId: session, lines: (l, e) => l <= refusal && !['SessionStart', 'SessionEnd', 'InstructionsLoaded'].includes(String(e['hook_event_name'])) })
    counts.push(count())
    replayRecordedSession(w, host, { lines: (l, e) => l >= result && e['hook_event_name'] !== 'SessionEnd' })
    counts.push(count())
    replayRecordedSession(w, without(later, ['SessionStart', 'SessionEnd', 'InstructionsLoaded']), { sessionId: session })
    expect(w.store!.runLanes(second.run)!.run_not_yet_known.lanes).toBe(0)
    return { w, first: first.run, later: second.run, broken, counts }
  }

  it('with the first run\'s file where the client keeps it: 1 until its result, then 0, the refused subagent no workflow\'s', async () => {
    const r = await build(true)
    expect(r.counts).toEqual([1, 0])
    const b = regs(r.w).find((x) => x.agent_id === r.broken)!
    expect([b.workflow_run, b.workflow_wait]).toEqual([null, null])
  }, 180_000)

  it('with no run file: 1 before and after its result; the absent file rules nothing out, and the lane, already ended by the client\'s failure event, keeps that ending when its one candidate run ends (the owner\'s ruling of 2026-11-20 settles only a lane still live)', async () => {
    const r = await build(false)
    // Never placed and never made a plain subagent: still counted as a lane
    // that may be the run's.
    expect(r.counts).toEqual([1, 1])
    expect(regs(r.w).find((x) => x.agent_id === r.broken)!.workflow_wait).toBe(1)
    expect(rows(r.w.dbPath!, 'SELECT workflow_run AS run, ended, noticed_by AS by FROM session_registry WHERE agent_id = ?', r.broken))
      .toEqual([{ run: null, ended: ENDED_NO_STOP, by: "the client's failure event (StopFailure)" }])
  }, 180_000)
})

describe('R4: the review\'s silent probes, one composed session each', () => {
  it('M5: at one run\'s result a still-running sibling\'s lanes are placed by the sibling\'s run file', async () => {
    const w = world()
    await openCaptureWorld(w)
    const file = 'two-workflows-at-once.ndjson'
    const events = recordedSession(V, file)
    const [a, b] = launchesOf(events)
    const bResult = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).includes('<task-notification>'))
    clientRunFilesBeside(w, V, file)
    replayRecordedSession(w, events, { lines: (l) => l <= bResult })
    const stoppedAlready = new Set(events.slice(0, bResult).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id'])))
    const aLanes = regs(w).filter((r) => !stoppedAlready.has(r.agent_id))
    expect(aLanes).toHaveLength(3)
    for (const r of aLanes) expect([r.workflow_run, r.workflow_placed_by], r.agent_id).toEqual([a.run, PLACED_BY_RUN_FILE])
    expect(w.store!.runLanes(b.run)!.lanes).toHaveLength(2)
  }, 180_000)

  // COMPOSED, said as such: the terminal session of 2.1.327
  // (terminal-clear-stop-restart.ndjson), whose first workflow runs across a
  // /clear, with a second workflow launched in the same turn right after the
  // first (2.1.328 workflow-turn-limits-3-and-6.ndjson's launch and its two
  // subagents of the named types `limited3` and `limited6`): one message may
  // launch two workflows (two-workflows-at-once). So every subagent of
  // either waits for its run. Payloads are the client's own, the inserted
  // ones under the terminal session's id.
  const terminalWithSecondWorkflow = (): { host: Array<Record<string, unknown>>; inserted: Array<Record<string, unknown>>; hostLaunch: number; clearStart: number; firstSession: string; tl: Array<Record<string, unknown>> } => {
    const host = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const hostLaunch = host.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const clearStart = host.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    const tl = recordedSession(V, 'workflow-turn-limits-3-and-6.ndjson')
    const tlLaunch = tl.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const inserted = tl.filter((e, i) => i === tlLaunch || (i > tlLaunch && e['hook_event_name'] === 'SubagentStart'))
    expect(inserted.map((e) => e['hook_event_name'])).toEqual(['PostToolUse', 'SubagentStart', 'SubagentStart'])
    return { host, inserted, hostLaunch, clearStart, firstSession: String(host[0]!['session_id']), tl }
  }

  it('M18: a lane waiting for its run is left as it is at a /clear', async () => {
    const w = world()
    await openCaptureWorld(w)
    const c = terminalWithSecondWorkflow()
    replayRecordedSession(w, c.host, { lines: (l) => l <= c.hostLaunch })
    replayRecordedSession(w, c.inserted, { sessionId: c.firstSession })
    replayRecordedSession(w, c.host, { lines: (l) => l > c.hostLaunch && l <= c.clearStart })
    const named = c.inserted.slice(1).map((e) => String(e['agent_id']))
    for (const a of named) {
      const [r] = rows<{ ended: string | null; wait: number | null }>(w.dbPath!, 'SELECT ended, workflow_wait AS wait FROM session_registry WHERE agent_id = ?', a)
      expect(r, a).toEqual({ ended: null, wait: 1 })
    }
  }, 180_000)

  it('M22: a stop in the session after the /clear places its lane by a run the session before it launched', async () => {
    const w = world()
    await openCaptureWorld(w)
    const c = terminalWithSecondWorkflow()
    replayRecordedSession(w, c.host, { lines: (l) => l <= c.hostLaunch })
    replayRecordedSession(w, c.inserted, { sessionId: c.firstSession })
    const firstStop = c.host.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && workflowRunOfTranscriptPath(e['agent_transcript_path']) !== null)
    replayRecordedSession(w, c.host, { lines: (l) => l > c.hostLaunch && l < firstStop })
    const [hostRun] = launchesOf(c.host)
    const stops = c.host.filter((e) => e['hook_event_name'] === 'SubagentStop' && workflowRunOfTranscriptPath(e['agent_transcript_path']) === hostRun.run)
    expect(stops.length).toBe(3)
    // Its subagents wait across the /clear, the stops come in the new session.
    for (const e of stops) {
      expect(e['session_id']).not.toBe(c.firstSession)
      expect(regs(w).find((r) => r.agent_id === e['agent_id'])!.workflow_wait).toBe(1)
    }
    replayRecordedSession(w, c.host, { lines: (l) => l >= firstStop })
    for (const e of stops) {
      const r = regs(w).find((x) => x.agent_id === e['agent_id'])!
      expect([r.workflow_run, r.workflow_placed_by]).toEqual([hostRun.run, PLACED_BY_STOP_PATH])
    }
  }, 180_000)

  it('M21: a lane its start joined, demoted by a second launch of its turn and never placed again, keeps no row in the first run', async () => {
    // COMPOSED, said as such: two-workflows-at-once.ndjson with `wf-a`'s
    // first subagent's first Bash call moved ahead of `wf-b`'s launch (the
    // client runs a launch's hook and a subagent's beside each other), and
    // that subagent's stop left out, so nothing places it again (no run
    // files either); the drain runs after every event.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-at-once.ndjson')
    const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow' ? [i] : []))
    const first = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    expect(first).toBeLessThan(launches[1]!)
    const agent = String(events[first]!['agent_id'])
    const call = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent)
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    const before = events.slice(0, launches[1]!).concat([events[call]!])
    const after = events.slice(launches[1]!).filter((e) => e !== events[call] && e !== events[stop])
    await replayDraining(w, before)
    const [a] = launchesOf(events)
    expect(laneRows(w, agent).map((x) => x.run)).toEqual([a.run])
    await replayDraining(w, after)
    const r = regs(w).find((x) => x.agent_id === agent)!
    expect([r.workflow_run, r.workflow_wait]).toEqual([null, 1])
    const xs = laneRows(w, agent)
    expect(xs.length).toBeGreaterThan(0)
    for (const x of xs) expect([x.writer, x.run]).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${agent}`, null])
  }, 300_000)

  it('a lane of the turn its stop\'s path already placed is never demoted by a second launch of that turn (unit 4\'s "placed by start" condition)', async () => {
    // COMPOSED, said as such: two-workflows-at-once.ndjson to its first
    // subagent's start (line 5, joined to `wf-a` by its start's count, the
    // one run joinable); then that lane is placed in `wf-a` by its stop's
    // path (its own recorded stop, line 32, names `wf-a`), written through
    // the store's placement (joinWorkflowRun with PLACED_BY_STOP_PATH: a
    // stop confirming its start's run keeps "start", so placeAtStop cannot
    // stage this state before the second launch); then the second launch
    // (line 7). The open demotes a join of its turn made by count (M21),
    // never one the stop's path made.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-at-once.ndjson')
    const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow' ? [i] : []))
    const first = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    expect([launches[0]! < first, first < launches[1]!]).toEqual([true, true])
    const agent = String(events[first]!['agent_id'])
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    const [a] = launchesOf(events)
    expect(workflowRunOfTranscriptPath(events[stop]!['agent_transcript_path'])).toBe(a.run)
    replayRecordedSession(w, events, { lines: (l) => l <= first })
    expect(regs(w).find((x) => x.agent_id === agent)).toMatchObject({ workflow_run: a.run, workflow_placed_by: PLACED_BY_START })
    const db = new DatabaseSync(w.dbPath!)
    try { joinWorkflowRun(db as never, String(events[0]!['session_id']), agent, a.run, PLACED_BY_STOP_PATH, Date.now() / 1000) } finally { db.close() }
    replayRecordedSession(w, events, { lines: (l) => l > first && l <= launches[1]! })
    const r = regs(w).find((x) => x.agent_id === agent)!
    expect([r.workflow_run, r.workflow_wait, r.workflow_placed_by]).toEqual([a.run, null, PLACED_BY_STOP_PATH])
  }, 180_000)

  it('M23: a live subagent no run names and none marked is placed by the run file at the result', async () => {
    // COMPOSED, said as such: workflow-turn-limits-3-and-6.ndjson with its
    // two subagents' starts moved ahead of the Workflow tool's PostToolUse
    // (the hooks run beside each other) and the session's prompt never
    // reaching the store (its hook's write lost: the launch's open then
    // finds no turn to join a start in, D669's fail-closed), so the two
    // named-type subagents are live, in no run and not marked; the client's
    // run file names both.
    const w = world()
    await openCaptureWorld(w)
    const file = 'workflow-turn-limits-3-and-6.ndjson'
    const events = recordedSession(V, file)
    const launch = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    const prompt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit')
    const moved = [...events.slice(0, launch).filter((_e, i) => i !== prompt), ...starts, ...events.slice(launch).filter((e) => !starts.includes(e))]
    clientRunFilesBeside(w, V, file)
    const result = moved.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit')
    replayRecordedSession(w, moved, { lines: (l) => l < result })
    for (const s of starts) expect(regs(w).find((r) => r.agent_id === s['agent_id'])).toMatchObject({ workflow_run: null, workflow_wait: null })
    replayRecordedSession(w, moved, { lines: (l) => l >= result })
    const [wf] = launchesOf(events)
    for (const s of starts) expect(regs(w).find((r) => r.agent_id === s['agent_id'])).toMatchObject({ workflow_run: wf.run, workflow_placed_by: PLACED_BY_RUN_FILE })
  }, 180_000)
})

describe('C1, C2: what a run file must be before its silence rules a lane out, and a leg\'s own run on a row', () => {
  // Library level, the store's own inputs: two launches of one session,
  // each with the client's run file where the launch says it is kept
  // (constructed files, shaped as the recorded ones: a `launched` line
  // first, one JSON object a line, each line ended), and a subagent
  // waiting with both runs as its candidates.
  const WHOLE = '{"type":"launched"}\n{"type":"started","key":"k1","agentId":"other1","label":"x"}\n{"type":"result","key":"k1","agentId":"other1","result":"r"}\n'
  const setUp = async (files: Record<string, string>, candidates: readonly string[] = ['wf_A', 'wf_B']): Promise<{
    w: CaptureWorld; close: (run: string, at: number) => void; wait: () => number | null; ending: () => { ended: string | null; at: number | null; by: string | null }
  }> => {
    const w = world()
    await openCaptureWorld(w)
    const s = w.store!
    const db = s.store.database
    for (const r of ['wf_A', 'wf_B']) {
      s.openWorkflowRun({ sessionId: 's1', launch: { run: r, taskId: `t-${r}`, label: r, transcriptDir: null }, at: 10, sessionTranscript: join(w.proj!, 's1.jsonl') })
      const dir = join(w.proj!, 's1', 'subagents', 'workflows', r)
      mkdirSync(dir, { recursive: true })
      if (files[r] !== undefined) writeFileSync(join(dir, 'journal.jsonl'), files[r]!)
    }
    registerSubagent(db as never, 's1', 'w1', 'broken', { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    expect(markWaiting(db as never, 's1', 'w1', 11, candidates)).toBe(true)
    return {
      w,
      close: (run, at) => { expect(s.closeWorkflowRun({ sessionId: 's1', taskId: `t-${run}`, status: 'completed', at })).not.toBeNull() },
      wait: () => rows<{ wait: number | null }>(w.dbPath!, "SELECT workflow_wait AS wait FROM session_registry WHERE agent_id = 'w1'")[0]!.wait,
      ending: () => rows<{ ended: string | null; at: number | null; by: string | null }>(w.dbPath!, "SELECT ended, noticed_at AS at, noticed_by AS by FROM session_registry WHERE agent_id = 'w1'")[0]!,
    }
  }
  const LIVE = { ended: null, at: null, by: null }
  const settledAt = (at: number): { ended: string; at: number; by: string } => ({ ended: ENDED_NO_STOP, at, by: NOTICED_BY_CANDIDATE_RUNS_ENDED })

  it('the rule: whole is non-empty, `launched` first, every line JSON, a newline at the end; every recorded run file is whole', () => {
    expect(runFileIsWhole(WHOLE)).toBe(true)
    expect(runFileIsWhole('')).toBe(false)
    expect(runFileIsWhole(WHOLE.slice(0, -1))).toBe(false)
    expect(runFileIsWhole(`${WHOLE}{"type":"started","key":"k2","agentId":"w1"`)).toBe(false)
    expect(runFileIsWhole('{"type":"started","key":"k1","agentId":"a"}\n')).toBe(false)
    expect(runFileIsWhole(`${WHOLE}not json\n`)).toBe(false)
  })

  it('both runs ended, both files whole and naming it nowhere: it stops waiting (the control)', async () => {
    const t = await setUp({ wf_A: WHOLE, wf_B: WHOLE })
    t.close('wf_A', 20)
    t.close('wf_B', 21)
    expect(t.wait()).toBeNull()
  })

  // The owner's ruling of 2026-11-20 supersedes D670 only once every
  // candidate run has ended: an empty or cut file still rules nothing out
  // (the lane keeps its wait mark, never guessed into a run), and the lane
  // is settled at the last candidate's end, ended without a stop event, its
  // run not known.
  it('C1: an empty run file is unknown: the lane keeps waiting, and is settled, run not known, once both candidate runs have ended', async () => {
    const t = await setUp({ wf_A: '', wf_B: WHOLE })
    t.close('wf_A', 20)
    expect(t.ending()).toEqual(LIVE)
    t.close('wf_B', 21)
    expect(t.wait()).toBe(1)
    expect(t.ending()).toEqual(settledAt(21))
  })

  it('C1: a run file whose last line, the lane\'s own start, is cut mid-write is unknown: the lane keeps waiting, and is settled, run not known, once both candidate runs have ended', async () => {
    const t = await setUp({ wf_A: `${WHOLE}{"type":"started","key":"k2","agentId":"w1","lab`, wf_B: WHOLE })
    t.close('wf_A', 20)
    t.close('wf_B', 21)
    expect(t.wait()).toBe(1)
    expect(t.w.store!.runLanes('wf_A')!.run_not_yet_known.lanes).toBe(1)
    expect(t.ending()).toEqual(settledAt(21))
  })

  it('C2(a): one candidate run ended, the other still live: the lane keeps waiting though both files name it nowhere so far, and is not settled', async () => {
    const t = await setUp({ wf_A: WHOLE, wf_B: WHOLE })
    t.close('wf_A', 20)
    expect(t.wait()).toBe(1)
    expect(t.ending()).toEqual(LIVE)
    t.close('wf_B', 21)
    expect(t.wait()).toBeNull()
    // ruled out by both whole files: a plain subagent, live as it was
    expect(t.ending()).toEqual(LIVE)
  })

  it('C2(a): no file at all, one candidate run still live: the lane keeps waiting and is not settled', async () => {
    const t = await setUp({})
    t.close('wf_A', 20)
    expect([t.wait(), t.ending()]).toEqual([1, LIVE])
    t.close('wf_B', 21)
    expect([t.wait(), t.ending()]).toEqual([1, settledAt(21)])
  })

  it('both candidate runs\' files name the lane, so neither places it: once both runs have ended it is settled, its run not known, never guessed into either', async () => {
    const NAMES = `${WHOLE}{"type":"started","key":"k2","agentId":"w1","label":"y"}\n`
    const t = await setUp({ wf_A: NAMES, wf_B: NAMES })
    t.close('wf_A', 20)
    expect([t.wait(), t.ending()]).toEqual([1, LIVE])
    t.close('wf_B', 21)
    expect(rows(t.w.dbPath!, "SELECT workflow_run AS run, workflow_wait AS wait FROM session_registry WHERE agent_id = 'w1'")).toEqual([{ run: null, wait: 1 }])
    expect(t.ending()).toEqual(settledAt(21))
  })

  it('a waiting lane with no candidate run known keeps waiting, never settled, though every run of its session has ended', async () => {
    const t = await setUp({}, [])
    t.close('wf_A', 20)
    t.close('wf_B', 21)
    expect([t.wait(), t.ending()]).toEqual([1, LIVE])
  })

  it('C2(b): a lane re-placed by a later stop: a row carrying a leg\'s own run keeps it (D499), only its stamp follows the lane', async () => {
    const w = world()
    await openCaptureWorld(w)
    const s = w.store!
    const db = s.store.database
    for (const r of ['wf_A', 'wf_B']) s.openWorkflowRun({ sessionId: 's1', launch: { run: r, taskId: `t-${r}`, label: r, transcriptDir: null }, at: 10 })
    registerSubagent(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    joinWorkflowRun(db as never, 's1', 'a1', 'wf_A', PLACED_BY_START, 11)
    const summary = s.retireWorkflowLane({ sessionId: 's1', agentId: 'a1' }, { report: 'done', at: 12 })!.summaryId!
    // A briefed subagent of a workflow belongs to both (D499): its summary
    // here carries the leg's own run, which is not the workflow's.
    db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.run', 'r-leg') WHERE node_id = ?").run(summary)
    expect(placeAtStop(db as never, 's1', 'a1', '/p/s1/subagents/workflows/wf_B/agent-a1.jsonl', 13)).toBe('wf_B')
    db.transaction(() => restampPlacedLanes(db as never), { mode: 'immediate' })
    expect(rows(w.dbPath!, "SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$._writer_run') AS wrun FROM nodes WHERE node_id = ?", summary))
      .toEqual([{ run: 'r-leg', wrun: 'wf_B' }])
  })
})

describe('C F-9: a branch\'s result places a waiting lane that stopped before the /clear before it (D904)', () => {
  // The store's writers in the order the hooks make them: R1 runs in S0 and
  // a named-type subagent started then waits for it (placeAtStart's count)
  // and stops; the /clear to S1 (S1 registered, its link); the run is
  // stopped (S1's list drops it) and relaunched in S1 (resumeFromRunId: the same run id, a new
  // task id, workflow-stopped-and-relaunched); a /branch of S1 moves its
  // open work (recordForkLinkMoving); the run's result in the branch with
  // its run file naming the lane. The control: no relaunch, the S0 launch
  // carried to S1 and moved.
  async function run(relaunch: boolean): Promise<{ wait: unknown; moved: string[]; placed: string | null }> {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    const { FlatStore } = await import('../src/flat-store.js')
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const { registerSelf, retireSubagent } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const { startOrResume } = await import('../src/subagent-endings.js')
    const { placeAtStart, noteListedTasks } = await import('../src/workflow-runs.js')
    const { recordForkLinkMoving } = await import('../src/fork-move.js')
    const store = await FlatStore.open({ database: openNodeSqlite(join(w.proj!, 'f9.db')) })
    defers.push(() => store.close())
    const db = store.store.database
    const where = { worktree: null, branch: 'main', cwd: w.proj!, toplevel: w.proj!, commonDir: w.proj! }
    const wfDir = join(w.proj!, 'S0', 'subagents', 'workflows', 'R1')
    mkdirSync(wfDir, { recursive: true })
    const sT = join(w.proj!, 'S0.jsonl'); writeFileSync(sT, '')
    registerSelf(db, 'S0', where, 5)
    store.openWorkflowRun({ sessionId: 'S0', launch: { run: 'R1', taskId: 'T0', label: 'r1', transcriptDir: wfDir }, at: 5.5, agentId: null, agentType: null, launchCallId: 'c0', sessionTranscript: sT })
    startOrResume(db, { sessionId: 'S0', agentId: 'Aw', agentType: 'reviewer', where, at: 6 })
    placeAtStart(db, 'S0', 'Aw', 'reviewer', 6, true)
    const wait = db.prepare("SELECT workflow_wait, workflow_run FROM session_registry WHERE session_id = 'S0' AND agent_id = 'Aw'").get()
    retireSubagent(db, 'S0', 'Aw', 8)
    registerSelf(db, 'S1', where, 10)
    recordClearLink(db, 'S1', 'S0')
    // The stop of the run first: S1's next list no longer names T0 (the
    // client's TaskStop; workflow-stopped-and-relaunched), then the relaunch.
    if (relaunch) noteListedTasks(db, 'S1', [], 11, 'stop hook')
    if (relaunch) store.openWorkflowRun({ sessionId: 'S1', launch: { run: 'R1', taskId: 'T1', label: 'r1', transcriptDir: wfDir }, at: 12, agentId: null, agentType: null, launchCallId: 'c1', sessionTranscript: sT })
    registerSelf(db, 'S2', where, 20)
    const link = recordForkLinkMoving(db, 'S2', { origin: 'S1', kind: 'branch', sign: 'prompt_id', at: 20, startedAt: 20, start: 'seen' })
    writeFileSync(join(wfDir, 'journal.jsonl'), [JSON.stringify({ type: 'launched' }), JSON.stringify({ type: 'started', agentId: 'Aw' })].join('\n') + '\n')
    store.closeWorkflowRun({ sessionId: 'S2', taskId: relaunch ? 'T1' : 'T0', status: 'completed', at: 25 })
    const row = db.prepare("SELECT workflow_run FROM session_registry WHERE session_id = 'S0' AND agent_id = 'Aw'").get() as { workflow_run: string | null }
    return { wait, moved: link.moved?.tasks.map((t) => `${t.task}<-${t.from}`) ?? [], placed: row.workflow_run }
  }
  it('control, no relaunch: the moved launch came from S0, and the S0 lane is placed in R1', async () => {
    expect(await run(false)).toEqual({ wait: { workflow_wait: 1, workflow_run: null }, moved: ['T0<-S0'], placed: 'R1' })
  })
  it('the run relaunched in S1 after the /clear (only T1 moved, from S1): the S0 lane is placed in R1 all the same', async () => {
    expect(await run(true)).toEqual({ wait: { workflow_wait: 1, workflow_run: null }, moved: ['T1<-S1'], placed: 'R1' })
  })
})

// fx14-place (D1370): the packet after a /clear places a lane still waiting
// for its run by the client's run file, before any stop or result, from
// stuck-runs-turns (2.1.332): two workflows of one subagent each, each
// launched in its own turn, both open at the first /clear, no stop, no
// result; the second's subagent waits (two runs were open at its start).
describe('the packet places a waiting lane by the client run file (D669, D1370)', () => {
  const V332 = '2.1.332'
  const STUCK = 'stuck-runs-turns.ndjson'
  const setUp = async (o: { compose?: (proj: string, events: Array<Record<string, unknown>>) => void } = {}): Promise<{ w: CaptureWorld; session: string; second: string; secondRun: string }> => {
    const w = world()
    await openCaptureWorld(w)
    clientRunFilesBeside(w, V332, STUCK)
    const events = recordedSession(V332, STUCK)
    o.compose?.(w.proj!, events)
    const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    replayRecordedSession(w, events, { lines: (l) => l < end })
    const starts = events.slice(0, end).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const runs = events.slice(0, end).flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])].filter((l) => l !== null) : [])).map((l) => l!.run)
    expect(starts).toHaveLength(2)
    expect(runs).toHaveLength(2)
    const waiting = regs(w).find((r) => r.agent_id === starts[1])!
    expect(waiting).toMatchObject({ workflow_run: null, workflow_wait: 1 })
    return { w, session: String(events[0]!['session_id']), second: starts[1]!, secondRun: runs[1]! }
  }
  const place = (w: CaptureWorld, session: string, at: number): number => {
    const db = new DatabaseSync(w.dbPath!)
    try { return placeAtPacket(db as never, session, at) } finally { db.close() }
  }

  it('places the lane in the one run whose file names it, said to rest on the client\'s run file, once', async () => {
    const { w, session, second, secondRun } = await setUp()
    expect(place(w, session, 500)).toBe(1)
    expect(regs(w).find((r) => r.agent_id === second)).toMatchObject({ workflow_run: secondRun, workflow_wait: null, workflow_placed_by: PLACED_BY_RUN_FILE, workflow_restamp: 500 })
    expect(PLACED_BY_WORDS[PLACED_BY_RUN_FILE]).toBe("the client's run file")
    expect(place(w, session, 501)).toBe(0)
  })

  it('leaves the lane not yet known when its run file is absent', async () => {
    const { w, session, second, secondRun } = await setUp()
    rmSync(join(w.proj!, session, 'subagents', 'workflows', secondRun, 'journal.jsonl'))
    expect(place(w, session, 500)).toBe(0)
    expect(regs(w).find((r) => r.agent_id === second)).toMatchObject({ workflow_run: null, workflow_wait: 1 })
  })

  it('places the lane nowhere when two runs\' files name it (composed: the first run\'s file given the second\'s start line)', async () => {
    const { w, session, second } = await setUp({ compose: (proj, events) => {
      const s = String(events[0]!['session_id'])
      const runs = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])].filter((l) => l !== null) : [])).map((l) => l!.run)
      const dir = join(proj, s, 'subagents', 'workflows')
      const secondStarted = readFileSync(join(dir, runs[1]!, 'journal.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"started"'))
      writeFileSync(join(dir, runs[0]!, 'journal.jsonl'), `${readFileSync(join(dir, runs[0]!, 'journal.jsonl'), 'utf8')}${secondStarted.join('\n')}\n`)
    } })
    expect(place(w, session, 500)).toBe(0)
    expect(regs(w).find((r) => r.agent_id === second)).toMatchObject({ workflow_run: null, workflow_wait: 1 })
  })
})
