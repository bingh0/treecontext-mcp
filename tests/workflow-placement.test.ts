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
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import {
  workflowRunOfTranscriptPath, placementOf, placeAtStop, workflowLaunchOf, PLACED_BY_STOP_PATH, PLACED_BY_RUN_FILE, PLACED_BY_START, PLACED_BY_LAUNCH,
  RUN_NOT_YET_KNOWN, WORKFLOW_SUBAGENT_TYPE,
} from '../src/workflow-runs.js'
import { OUTCOME_WITH_SUMMARY as S, OUTCOME_NO_STOP as X, PLACED_BY_WORDS, EXTRA_DETAIL_MARK } from '../src/subagent-endings.js'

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
    // The last pair counts: a project directory that happens to hold the words.
    expect(workflowRunOfTranscriptPath('/w/subagents/workflows/old/p/s/subagents/workflows/wf_2/agent-a.jsonl')).toBe('wf_2')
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
      // Only a subagent nothing of the Agent tool's names afterwards (one the
      // client refused in the foreground: its failure, then the Agent call's
      // failure, which names no agent) is left waiting, counted by the run's
      // read; every other is the Agent tool's again.
      const left = tool.filter((a) => byId.get(a)!.workflow_wait === 1)
      expect(read.run_not_yet_known.lanes).toBe(left.length)
      const namedByAgentTool = new Set(inserted.flatMap((e) => {
        const r = e['tool_response'] as Record<string, unknown> | undefined
        const fromReturn = e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent' && typeof r?.['agentId'] === 'string' ? [String(r['agentId'])] : []
        const fromNote = e['hook_event_name'] === 'UserPromptSubmit' ? [/<task-id>([^<]+)<\/task-id>/.exec(String(e['prompt']))?.[1]].filter((x): x is string => x !== undefined) : []
        return [...fromReturn, ...fromNote]
      }))
      expect(left.sort()).toEqual(tool.filter((a) => !namedByAgentTool.has(a)).sort())
    }, 180_000)
  }
})
