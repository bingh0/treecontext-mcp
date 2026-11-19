/**
 * What a subagent's ending is (src/subagent-endings.ts; D492, D493, D494 as
 * D635 amends it, D536, D547, D607, D608, D609, D611, D647), below the
 * charter: the reading itself, and the hooks' evidence where the charter's
 * scenarios stay unbound for want of a recording. Payloads are the
 * client's own, recorded from Claude Code 2.1.327, wherever a recording
 * holds the case; where none does (a failure naming no subagent, D647),
 * the payload is a recorded one with the fields that case lacks taken out,
 * and the test says so. The census of every recording is in
 * subagent-endings-census.test.ts.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, runHook, adoptCaptureStore, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import {
  subagentOutcomeOf, outcomeCounts, endingOf, settleSubagent, replyOfCall, readRunFile,
  OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_CUT, ENDED_NO_STOP,
  NOTICED_BY_FAILURE_EVENT, RESUMED_KIND, RESUMED_MARK, TURN_FAILED_KIND, CLIENT_WORDS_MARK, noticedByUnlisted, type EndingEvidence,
} from '../src/subagent-endings.js'
import { registerSubagent, retireAllSubagents, type GitSelf } from '../src/persistence/session-registry.js'
import { HELD_EVENTS_TABLE, pendHeldEvent, STOP_FAILURE_KIND } from '../src/persistence/held-events.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { noteListedTasks } from '../src/workflow-runs.js'

const VERSION = '2.1.327'
const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const rows = <T = Record<string, unknown>>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const withDb = <T>(path: string, fn: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(path)
  try { return fn(db) } finally { db.close() }
}
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/p', toplevel: '/p', commonDir: '/p/.git' }

const ev = (o: Partial<EndingEvidence> = {}): EndingEvidence => ({
  kind: null, startedAt: 10, resumedAt: null, stoppedAt: null, ended: null, noticedAt: null, noticedBy: null, clientError: null, summaryAt: null, ...o,
})

describe('the reading of an ending from its evidence (pure)', () => {
  it('a stop with a summary of its latest life, a stop with none, an end noticed without a stop, and live', () => {
    expect(subagentOutcomeOf(ev({ stoppedAt: 20, summaryAt: 20 }))).toEqual({ outcome: OUTCOME_WITH_SUMMARY, settledAt: 20, settledBy: 'its stop event', clientWords: null })
    expect(subagentOutcomeOf(ev({ stoppedAt: 20 })).outcome).toBe(OUTCOME_NO_SUMMARY)
    expect(subagentOutcomeOf(ev({ ended: ENDED_NO_STOP, noticedAt: 30, noticedBy: NOTICED_BY_FAILURE_EVENT, clientError: 'model_not_found' })))
      .toEqual({ outcome: OUTCOME_NO_STOP, settledAt: 30, settledBy: NOTICED_BY_FAILURE_EVENT, clientWords: 'model_not_found' })
    expect(subagentOutcomeOf(ev())).toEqual({ outcome: OUTCOME_LIVE, settledAt: null, settledBy: null, clientWords: null })
  })

  it('an earlier build\'s cut reads as no stop event on a subagent and as cut on a worker (D547)', () => {
    expect(subagentOutcomeOf(ev({ kind: 'subagent', ended: 'cut', noticedAt: 5, noticedBy: 'session-start hook' })).outcome).toBe(OUTCOME_NO_STOP)
    expect(subagentOutcomeOf(ev({ ended: 'cut', noticedAt: 5 })).outcome).toBe(OUTCOME_NO_STOP)
    expect(subagentOutcomeOf(ev({ kind: 'worker', ended: 'cut', stoppedAt: 7 })).outcome).toBe(OUTCOME_CUT)
  })

  it('the latest ending decides: a summary or a stop from before a resume is history (D608)', () => {
    // Resumed at 50 after a summary at 20; live now.
    expect(subagentOutcomeOf(ev({ resumedAt: 50, summaryAt: 20 })).outcome).toBe(OUTCOME_LIVE)
    // Stopped again at 60 with no new summary: the old one is not its summary.
    expect(subagentOutcomeOf(ev({ resumedAt: 50, stoppedAt: 60, summaryAt: 20 })).outcome).toBe(OUTCOME_NO_SUMMARY)
    expect(subagentOutcomeOf(ev({ resumedAt: 50, stoppedAt: 60, summaryAt: 60 })).outcome).toBe(OUTCOME_WITH_SUMMARY)
    // A stop recorded before the resume does not end the resumed life.
    expect(subagentOutcomeOf(ev({ resumedAt: 50, stoppedAt: 40 })).outcome).toBe(OUTCOME_LIVE)
  })

  it('counts the three outcomes apart, and the live', () => {
    expect(outcomeCounts([{ outcome: OUTCOME_WITH_SUMMARY }, { outcome: OUTCOME_NO_STOP }, { outcome: OUTCOME_NO_STOP }, { outcome: OUTCOME_LIVE }]))
      .toEqual({ [OUTCOME_WITH_SUMMARY]: 1, [OUTCOME_NO_SUMMARY]: 0, [OUTCOME_NO_STOP]: 2, [OUTCOME_LIVE]: 1 })
  })

  it('a reply is the structured reply\'s input whole, or the hand-back\'s message; any other call is none', () => {
    const input = { verdict: 'CSRF token mismatch', n: 2 }
    expect(replyOfCall('StructuredOutput', input)).toEqual({ tool: 'StructuredOutput', text: JSON.stringify(input) })
    expect(replyOfCall('SubagentHandback', { message: 'done' })).toEqual({ tool: 'SubagentHandback', text: 'done' })
    expect(replyOfCall('SubagentHandback', { message: '  ' })).toBeNull()
    expect(replyOfCall('Bash', { command: 'ls' })).toBeNull()
    expect(replyOfCall('toString', {})).toBeNull()
  })

  it('a run file joins attempts by key; a line that is no start, or does not parse, is passed over; no file is null', () => {
    expect(readRunFile(['/nonexistent/journal.jsonl'])).toBeNull()
  })
})

describe('the structured reply is the summary, whole (D492, D493), from the recorded endings', () => {
  it('each structured reply\'s summary row is the reply as the client\'s call carried it, byte for byte', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    replayRecordedSession(w, events)
    const replies = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'StructuredOutput')
    expect(replies).toHaveLength(2)
    for (const r of replies) {
      // The stop carried no final message at all (absent, not null).
      const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === r['agent_id'])!
      expect(Object.hasOwn(stop, 'last_assistant_message')).toBe(false)
      const sums = rows<{ content: string }>(w.dbPath!, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", String(r['agent_id']))
      expect(sums).toEqual([{ content: JSON.stringify(r['tool_input']) }])
    }
  }, 60_000)
})

describe('the failure event (D607, D647)', () => {
  it('a failure naming no subagent leaves one row in the main agent\'s lane, the error as the client\'s words, and settles nothing (payload: the recorded failure with its agent fields taken out; no recording holds this case)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    // The workflow launched and its subagents started, none stopped yet.
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    replayRecordedSession(w, events, { lines: (l) => l < failure && events[l]!['hook_event_name'] !== 'SubagentStop' })
    const live = rows<{ agent_id: string }>(w.dbPath!, "SELECT agent_id FROM session_registry WHERE agent_id != '' AND stopped_at IS NULL AND ended IS NULL")
    expect(live.length).toBeGreaterThan(0)
    const { agent_id: _a, agent_type: _t, ...mainFailure } = events[failure]!
    const r = runHook(w, 'stop-failure', { ...mainFailure, cwd: w.proj })
    expect([r.status, r.stdout]).toEqual([0, ''])
    // Nothing settled: every subagent live before is live still.
    expect(rows(w.dbPath!, "SELECT agent_id FROM session_registry WHERE agent_id != '' AND stopped_at IS NULL AND ended IS NULL")).toEqual(live)
    expect(rows(w.dbPath!, `SELECT kind, agent_id FROM ${HELD_EVENTS_TABLE}`)).toEqual([{ kind: STOP_FAILURE_KIND, agent_id: null }])
    await drainStaging(w)
    const turn = rows<{ content: string; writer: string | null; agent: string | null; session: string }>(w.dbPath!,
      `SELECT content, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_agent_id') AS agent, session_key AS session
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?`, TURN_FAILED_KIND)
    expect(turn).toHaveLength(1)
    expect(turn[0]!.content).toContain(`"model_not_found" (${CLIENT_WORDS_MARK})`)
    expect(turn[0]!.agent).toBeNull()
    expect(turn[0]!.session).toBe(String(mainFailure['session_id']))
  }, 60_000)

  it('a failure the hook could not hold is acted on by the drain that moves it in, once', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    replayRecordedSession(w, events, { lines: (l) => l < failure })
    const p = events[failure]!
    const agent = String(p['agent_id'])
    expect(endingOf(w.store!.store.database as never, String(p['session_id']), agent)?.outcome).toBe(OUTCOME_LIVE)
    const e = { kind: STOP_FAILURE_KIND, sessionId: String(p['session_id']), agentId: agent, agentType: String(p['agent_type']), payload: JSON.stringify(p), receivedAt: Date.now() / 1000 }
    expect(pendHeldEvent(w.dbPath!, e)).toBe('whole')
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    await loop.ingestBatch()
    const read = endingOf(w.store!.store.database as never, e.sessionId, agent)!
    expect([read.outcome, read.settledBy, read.clientWords, read.settledAt]).toEqual([OUTCOME_NO_STOP, NOTICED_BY_FAILURE_EVENT, 'model_not_found', e.receivedAt])
    await loop.ingestBatch()
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(1)
  }, 60_000)

  it('a failure received before the subagent was started again ends nothing of its resumed life', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, 's1', 'a1', 'limited', MAIN, 10)
      db.prepare("UPDATE session_registry SET resumed_at = 50 WHERE agent_id = 'a1'").run()
      expect(settleSubagent(db, { sessionId: 's1', agentId: 'a1' }, { at: 40, by: NOTICED_BY_FAILURE_EVENT, clientError: 'x' })).toBe(false)
      expect(settleSubagent(db, { sessionId: 's1', agentId: 'a1' }, { at: 60, by: NOTICED_BY_FAILURE_EVENT, clientError: 'x' })).toBe(true)
      // Settled once; a second event settles nothing again.
      expect(settleSubagent(db, { sessionId: 's1', agentId: 'a1' }, { at: 70, by: NOTICED_BY_FAILURE_EVENT })).toBe(false)
    })
  })
})

describe('a subagent started again under the same id (D608, D609), from the recorded resume', () => {
  it('one registration, live again when it acts, a marked point in its lane between its two calls, settled at its notification', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'agent-tool-resumed-subagent.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    expect(starts).toHaveLength(2)
    const agent = String(events[starts[0]!]!['agent_id'])
    const session = String(events[0]!['session_id'])
    expect(events[starts[1]!]!['agent_id']).toBe(agent)
    const secondCall = events.findIndex((e, i) => i > starts[1]! && e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent)
    // Up to the second start: the Agent tool returned at its turn limit
    // with no stop event, so it was settled at the return.
    replayRecordedSession(w, events, { lines: (l) => l < starts[1]! })
    expect(endingOf(w.store!.store.database as never, session, agent)?.outcome).toBe(OUTCOME_NO_STOP)
    // Started again and its first call captured: live, in its one lane.
    replayRecordedSession(w, events, { lines: (l) => l >= starts[1]! && l <= secondCall })
    expect(endingOf(w.store!.store.database as never, session, agent)?.outcome).toBe(OUTCOME_LIVE)
    expect(rows(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ n: 1 }])
    await drainStaging(w)
    const lane = rows<{ kind: string | null; tool: string | null; content: string }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.tool_name') AS tool, content FROM nodes
        WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, agent)
    expect(lane.map((r) => r.kind === RESUMED_KIND ? 'resumed' : r.tool)).toEqual(['Bash', 'resumed', 'Bash'])
    expect(lane[1]!.content).toContain(RESUMED_MARK)
    replayRecordedSession(w, events, { lines: (l) => l > secondCall })
    expect(endingOf(w.store!.store.database as never, session, agent)?.outcome).toBe(OUTCOME_NO_STOP)
    expect(rows(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ n: 1 }])
  }, 60_000)
})

describe('a /clear leaves a workflow\'s subagents as they were, a lane or not (D490, D637)', () => {
  it('the terminal recording up to its /clear, with one more workflow subagent registered with no lane: the three lanes and it are left live; an Agent-tool subagent is settled', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'terminal-clear-stop-restart.ndjson')
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    const before = String(events[0]!['session_id'])
    replayRecordedSession(w, events, { lines: (l) => l < clearAt })
    // One the registry holds as a workflow subagent with no lane (it
    // started while no run was joinable), and one of the Agent tool.
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, before, 'unlaned', 'workflow-subagent', MAIN, Date.now() / 1000)
      registerSubagent(db, before, 'explorer', 'Explore', MAIN, Date.now() / 1000)
    })
    replayRecordedSession(w, events, { lines: (l) => l === clearAt })
    const reg = rows<{ agent_id: string; workflow_run: string | null; stopped_at: number | null; ended: string | null }>(w.dbPath!,
      "SELECT agent_id, workflow_run, stopped_at, ended FROM session_registry WHERE session_id = ? AND agent_id != '' ORDER BY agent_id", before)
    const laned = reg.filter((r) => r.workflow_run !== null)
    expect(laned).toHaveLength(3)
    for (const r of [...laned, reg.find((x) => x.agent_id === 'unlaned')!]) expect([r.stopped_at, r.ended]).toEqual([null, null])
    expect(reg.find((x) => x.agent_id === 'explorer')).toMatchObject({ stopped_at: null, ended: ENDED_NO_STOP })
  }, 60_000)

  it('retireAllSubagents at a /clear keeps a workflow subagent with no lane; at a start it settles it', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, 's1', 'wf', 'workflow-subagent', MAIN, 1)
      expect(retireAllSubagents(db, 's1', 5, undefined, { keepWorkflowLanes: true })).toBe(0)
      expect(retireAllSubagents(db, 's1', 6)).toBe(1)
    })
  })
})

describe('a run the client stops listing settles its live lanes, and a list naming it again undoes that (D610\'s part, D608\'s rule)', () => {
  it('stopped by the tool: two lanes settled by the list; a later list naming the task again makes them live', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events)
    const session = String(events[0]!['session_id'])
    const settled = rows<{ agent_id: string; noticed_by: string; noticed_at: number }>(w.dbPath!,
      "SELECT agent_id, noticed_by, noticed_at FROM session_registry WHERE ended = ? ORDER BY agent_id", ENDED_NO_STOP)
    expect(settled).toHaveLength(2)
    for (const s of settled) expect(s.noticed_by).toBe(noticedByUnlisted('Stop'))
    const task = rows<{ task_id: string }>(w.dbPath!, 'SELECT task_id FROM workflow_launches')[0]!.task_id
    withDb(w.dbPath!, (db) => { noteListedTasks(db, session, [task], settled[0]!.noticed_at + 1, 'Stop') })
    expect(rows(w.dbPath!, 'SELECT agent_id FROM session_registry WHERE ended = ?', ENDED_NO_STOP)).toEqual([])
  }, 60_000)
})

describe('a store an earlier build left below 041 still opens and climbs', () => {
  it('this build\'s server takes it to 041 with the ending columns', async () => {
    const w = world()
    await openCaptureWorld(w)
    const cols = rows<{ name: string }>(w.dbPath!, 'PRAGMA table_info(session_registry)').map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['client_error', 'reply', 'reply_at', 'resumed_at']))
    await adoptCaptureStore(w)
  })
})
