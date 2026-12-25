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
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedTranscriptPath, clientRunFilesBeside } from './journal/standins.js'
import {
  subagentOutcomeOf, outcomeCounts, endingOf, settleSubagent, replyOfCall, lanesOfRun, startOrResume, remarksBeforeReply, REMARKS_TRANSCRIPT_MAX_BYTES, REMARKS_UNKNOWN, EXTRA_DETAIL_MARK, readRunFile, readClientFile, readClientFileWith, recordReply, replyOf, releaseReply, replyCutMark,
  OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_CUT, ENDED_NO_STOP,
  NOTICED_BY_FAILURE_EVENT, NOTICED_BY_WORKFLOW_RESULT, NOTICED_BY_RELAUNCH, RESUMED_KIND, RESUMED_MARK, TURN_FAILED_KIND, CLIENT_WORDS_MARK, noticedByUnlisted, type EndingEvidence,
} from '../src/subagent-endings.js'
import { registerSubagent, retireSubagent, retireAllSubagents, carryHeldWork, SESSION_LINK_PREFIX, MAIN_WRITER, type GitSelf } from '../src/persistence/session-registry.js'
import { placementsOf } from '../src/persistence/lane-scope.js'
import { laneOfRow, MAIN_LANE } from '../src/references.js'
import { columnIndex } from '../src/persistence/fts-columns.js'
import { endedLineOf, registrationText } from '../src/run-export.js'
import type { LegRegistration } from '../src/persistence/leg-registry.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { HELD_EVENTS_TABLE, pendHeldEvent, readPendingLines, heldEventOfLine, STOP_FAILURE_KIND } from '../src/persistence/held-events.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { noteListedTasks } from '../src/workflow-runs.js'
import { stopCarriedBy, sessionEndNoticer, EXIT_REASON } from '../src/session-ends.js'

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
    expect(replyOfCall('StructuredOutput', input)).toEqual({ tool: 'StructuredOutput', text: JSON.stringify(input), cut: null })
    expect(replyOfCall('SubagentHandback', { message: 'done' })).toEqual({ tool: 'SubagentHandback', text: 'done', cut: null })
    expect(replyOfCall('SubagentHandback', { message: '  ' })).toBeNull()
    expect(replyOfCall('Bash', { command: 'ls' })).toBeNull()
    expect(replyOfCall('toString', {})).toBeNull()
  })

  it('a reply past the hold\'s cap is cut at it, stays valid JSON where it was JSON, and the cut is named (R8)', () => {
    const big = { verdict: 'x'.repeat(5_000), n: 2 }
    const r = replyOfCall('StructuredOutput', big, 1_000)!
    expect(r.text.length).toBeLessThanOrEqual(1_000)
    expect(JSON.parse(r.text)).toMatchObject({ n: 2 })
    expect(r.cut).toEqual({ verdict: 5_000 })
    const h = replyOfCall('SubagentHandback', { message: 'y'.repeat(3_000) }, 1_000)!
    expect([h.text.length, h.cut]).toEqual([1_000, { message: 3_000 }])
    expect(replyCutMark(h.cut!, 1_000)).toBe("[the reply was cut at the store's 1000-character cap: message held 3000 characters]")
  })

  it('a reply held is released once read: a held reply from before a resume is no reply of the resumed life (M26)', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, 's1', 'a1', 'workflow-subagent', MAIN, 10)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, { tool: 'SubagentHandback', text: 'first', cut: null }, 20)).toBe(true)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })?.text).toBe('first')
      db.prepare("UPDATE session_registry SET resumed_at = 30 WHERE agent_id = 'a1'").run()
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toBeNull()
      releaseReply(db, { sessionId: 's1', agentId: 'a1' })
      expect(db.prepare("SELECT reply, reply_at FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ reply: null, reply_at: null })
    })
  })

  it('a run file is read only as a regular file of this run\'s, never a FIFO, a symlink or another run\'s, within its cap (R7, M29)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'runfile-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const lines = [{ type: 'launched' }, { type: 'started', key: 'k1', agentId: 'a1', label: 'L' }, { type: 'started', key: 'k1', agentId: 'a2', label: 'L' }]
      .map((l) => JSON.stringify(l)).join('\n') + '\n'
    const ok = join(dir, 'ok.jsonl')
    writeFileSync(ok, lines)
    const at = (...paths: string[]): { root: string; paths: string[] } => ({ root: dir, paths })
    expect(readRunFile(at(ok), new Set(['a1']))?.byKey.get('k1')).toEqual(['a1', 'a2'])
    // Some other run's file: none of its subagents is a lane of this run.
    expect(readRunFile(at(ok), new Set(['z9']))).toBeNull()
    // Past the cap: not read.
    expect(readRunFile(at(ok), new Set(['a1']), 10)).toBeNull()
    // A symlink, even to a file this run's lines would match, is never followed.
    const link = join(dir, 'link.jsonl')
    symlinkSync(ok, link)
    expect(readRunFile(at(link), new Set(['a1']))).toBeNull()
    const secret = join(dir, 'passwd')
    writeFileSync(secret, 'root:x:0:0:root:/root:/bin/bash\n')
    const out = join(dir, 'out.jsonl')
    symlinkSync(secret, out)
    expect(readClientFile(out, 1_000, dir)).toBeNull()
    // A FIFO with no writer: answered at once, never waited on. Windows
    // makes no FIFO in a directory (it has no mkfifo), so this part alone
    // runs only where one can be made; the rest runs everywhere.
    if (process.platform !== 'win32') {
      const fifo = join(dir, 'fifo.jsonl')
      execFileSync('mkfifo', [fifo])
      const t0 = Date.now()
      expect(readRunFile(at(fifo), new Set(['a1']))).toBeNull()
      expect(readClientFile(fifo, 1_000, dir)).toBeNull()
      expect(Date.now() - t0).toBeLessThan(1_000)
    }
    expect(readClientFile(dir, 1_000, dir)).toBeNull()
    expect(readRunFile(at(join(dir, 'nonexistent', 'journal.jsonl')), new Set(['a1']))).toBeNull()
    // T8: confined to the root, the directory of the session's own
    // transcript: a path outside it is never read, nor one reached through
    // a symlinked parent directory, nor one with no root at all.
    expect(readClientFile(ok, 1_000, dir)).toBe(lines)
    const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-'))
    defers.push(() => rmSync(elsewhere, { recursive: true, force: true }))
    const outside = join(elsewhere, 'journal.jsonl')
    writeFileSync(outside, lines)
    expect(readClientFile(outside, 1_000, dir)).toBeNull()
    expect(readClientFile(join(dir, '..', basename(elsewhere), 'journal.jsonl'), 1_000, dir)).toBeNull()
    symlinkSync(elsewhere, join(dir, 'linked-dir'))
    expect(readClientFile(join(dir, 'linked-dir', 'journal.jsonl'), 1_000, dir)).toBeNull()
    expect(readClientFile(ok, 1_000, null)).toBeNull()
    expect(readRunFile(null, new Set(['a1']))).toBeNull()
    mkdirSync(join(dir, 'real-dir'))
    writeFileSync(join(dir, 'real-dir', 'journal.jsonl'), lines)
    expect(readClientFile(join(dir, 'real-dir', 'journal.jsonl'), 1_000, dir)).toBe(lines)
  })

  it('where the host has no O_NOFOLLOW (Windows), a final symlink is refused by lstat before the open (R7, T8)', () => {
    // readClientFileWith(0, …) is the read a Windows host makes; run here on
    // any host, so the fallback holds where it can be run every day.
    const dir = mkdtempSync(join(tmpdir(), 'runfile-nofollow-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const lines = `${JSON.stringify({ type: 'started', key: 'k1', agentId: 'a1', label: 'L' })}\n`
    const ok = join(dir, 'ok.jsonl')
    writeFileSync(ok, lines)
    expect(readClientFileWith(0, ok, 1_000, dir)).toBe(lines)
    expect(readClientFileWith(0, ok, 10, dir, 'head')).toBe(lines.slice(0, 10))
    // A link at the last part of the path, to a file inside the root or out of it: never followed.
    const link = join(dir, 'link.jsonl')
    symlinkSync(ok, link)
    expect(readClientFileWith(0, link, 1_000, dir)).toBeNull()
    const elsewhere = mkdtempSync(join(tmpdir(), 'elsewhere-nofollow-'))
    defers.push(() => rmSync(elsewhere, { recursive: true, force: true }))
    const secret = join(elsewhere, 'passwd')
    writeFileSync(secret, 'root:x:0:0:root:/root:/bin/bash\n')
    const out = join(dir, 'out.jsonl')
    symlinkSync(secret, out)
    expect(readClientFileWith(0, out, 1_000, dir)).toBeNull()
    expect(readClientFileWith(0, out, 1_000, dir, 'tail')).toBeNull()
    // A directory at the path, and a path that is not there: null, as on every host.
    mkdirSync(join(dir, 'sub'))
    expect(readClientFileWith(0, join(dir, 'sub'), 1_000, dir)).toBeNull()
    expect(readClientFileWith(0, join(dir, 'absent.jsonl'), 1_000, dir)).toBeNull()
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
  it('(constructed: the recorded subagent failure with its agent fields taken out; a real main-turn failure is among 2.1.328\'s recordings, not yet committed) a failure naming no subagent leaves one row of the store\'s in the main agent\'s session, the error as the client\'s words, and settles nothing', async () => {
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
    // T2: the hook made the event's ledger id before it landed it, so a re-pend of it is known as held.
    expect(rows<{ id: string | null }>(w.dbPath!, `SELECT ledger_id AS id FROM ${HELD_EVENTS_TABLE}`)[0]!.id).toMatch(/^[0-9a-z]+-[0-9a-z]+-[0-9a-z]+$/)
    // The row is in the store when the hook returns, the store's own row:
    // its writer is the store, it has no role, and it is indexed as a note,
    // never ranked as the agent's prose (R10).
    const turn = rows<{ content: string; writer: string | null; src: string | null; agent: string | null; role: string | null; session: string; col: number }>(w.dbPath!,
      `SELECT content, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_src') AS src,
              json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$.role') AS role, session_key AS session, index_col AS col
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?`, TURN_FAILED_KIND)
    expect(turn).toHaveLength(1)
    expect(turn[0]!.content).toContain(`"model_not_found" (${CLIENT_WORDS_MARK})`)
    expect([turn[0]!.writer, turn[0]!.src, turn[0]!.agent, turn[0]!.role]).toEqual([MAIN_WRITER, 'store', null, null])
    expect(turn[0]!.col).not.toBe(columnIndex('assistant_text'))
    expect(turn[0]!.session).toBe(String(mainFailure['session_id']))
    // The lane a reader reads it in (references.ts laneOfRow over the
    // session's placement, the one rule status, the packet and search use):
    // the main agent's (A).
    const meta = JSON.parse(rows<{ m: string }>(w.dbPath!, 'SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, \'$.kind\') = ?', TURN_FAILED_KIND)[0]!.m) as Record<string, unknown>
    const placement = withDb(w.dbPath!, (db) => placementsOf(db as never, [turn[0]!.session]).get(turn[0]!.session) ?? null)
    expect(placement).toBe(MAIN_WRITER)
    expect(laneOfRow(meta, placement)).toBe(MAIN_LANE)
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

  it('a failure whose act the store refuses once lands with its act, or not at all: the ledger is kept and the next drain settles it, exactly once (R3, probes A and B)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    replayRecordedSession(w, events, { lines: (l) => l < failure })
    const p = events[failure]!
    const agent = String(p['agent_id'])
    const e = { kind: STOP_FAILURE_KIND, sessionId: String(p['session_id']), agentId: agent, agentType: String(p['agent_type']), payload: JSON.stringify(p), receivedAt: Date.now() / 1000 }
    expect(pendHeldEvent(w.dbPath!, e)).toBe('whole')
    // The act refused (a write of the registry aborts): the event's insert
    // is rolled back with it, nothing of it lands, the ledger stays.
    withDb(w.dbPath!, (db) => { db.exec("CREATE TRIGGER refuse_settle BEFORE UPDATE OF ended ON session_registry BEGIN SELECT RAISE(ABORT, 'refused'); END") })
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    await loop.ingestBatch()
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toEqual([])
    expect(endingOf(w.store!.store.database as never, e.sessionId, agent)?.outcome).toBe(OUTCOME_LIVE)
    expect(readPendingLines(w.dbPath!)).toHaveLength(1)
    // The store takes writes again: the next drain lands and acts, once.
    withDb(w.dbPath!, (db) => { db.exec('DROP TRIGGER refuse_settle') })
    await loop.ingestBatch()
    const read = endingOf(w.store!.store.database as never, e.sessionId, agent)!
    expect([read.outcome, read.settledBy, read.clientWords]).toEqual([OUTCOME_NO_STOP, NOTICED_BY_FAILURE_EVENT, 'model_not_found'])
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(1)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Landing the same ledger id again holds and acts on nothing.
    expect(w.store!.landHeldEvent({ ...heldEventOfLine(JSON.stringify({ ...e, ledgerId: rows<{ ledger_id: string }>(w.dbPath!, `SELECT ledger_id FROM ${HELD_EVENTS_TABLE}`)[0]!.ledger_id })) })).toBe(false)
  }, 60_000)

  it('the client\'s failure event outranks a list\'s settling: a later list naming the task again brings back no subagent the failure named (R4; constructed order: the stopped-by-tool recording, then a failure event naming one of its settled lanes)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events)
    const session = String(events[0]!['session_id'])
    const settled = rows<{ agent_id: string; noticed_at: number }>(w.dbPath!, "SELECT agent_id, noticed_at FROM session_registry WHERE ended = ? ORDER BY agent_id", ENDED_NO_STOP)
    expect(settled).toHaveLength(2)
    const named = settled[0]!.agent_id
    const at = settled[0]!.noticed_at + 1
    expect(w.store!.landHeldEvent({ kind: STOP_FAILURE_KIND, sessionId: session, agentId: named, agentType: 'workflow-subagent', payload: JSON.stringify({ error: 'model_not_found' }), receivedAt: at })).toBe(true)
    let read = endingOf(w.store!.store.database as never, session, named)!
    expect([read.settledBy, read.clientWords, read.settledAt]).toEqual([NOTICED_BY_FAILURE_EVENT, 'model_not_found', at])
    const task = rows<{ task_id: string }>(w.dbPath!, 'SELECT task_id FROM workflow_launches')[0]!.task_id
    withDb(w.dbPath!, (db) => { noteListedTasks(db, session, [task], at + 1, 'Stop') })
    read = endingOf(w.store!.store.database as never, session, named)!
    expect([read.outcome, read.settledBy, read.clientWords]).toEqual([OUTCOME_NO_STOP, NOTICED_BY_FAILURE_EVENT, 'model_not_found'])
    // The other lane, settled by the list alone, is live again.
    expect(endingOf(w.store!.store.database as never, session, settled[1]!.agent_id)?.outcome).toBe(OUTCOME_LIVE)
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
    const lane = rows<{ kind: string | null; tool: string | null; content: string; writer: string | null; role: string | null; col: number }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.tool_name') AS tool, content,
              json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.role') AS role, index_col AS col FROM nodes
        WHERE json_extract(metadata_json, '$._writer_agent_id') = ? OR json_extract(metadata_json, '$.resumed_agent_id') = ? ORDER BY created_at, rowid`, agent, agent)
    expect(lane.map((r) => r.kind === RESUMED_KIND ? 'resumed' : r.tool)).toEqual(['Bash', 'resumed', 'Bash'])
    expect(lane[1]!.content).toContain(RESUMED_MARK)
    // In its lane, written by the store, never the subagent's words (R10).
    expect([lane[1]!.writer, lane[1]!.role]).toEqual([`limited`, null])
    expect(rows(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer_src') AS src FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?", RESUMED_KIND)).toEqual([{ src: 'store' }])
    expect(lane[1]!.col).not.toBe(columnIndex('assistant_text'))
    replayRecordedSession(w, events, { lines: (l) => l > secondCall })
    expect(endingOf(w.store!.store.database as never, session, agent)?.outcome).toBe(OUTCOME_NO_STOP)
    expect(rows(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ n: 1 }])
  }, 60_000)
})

describe('a notification arriving after a resume (R9)', () => {
  it('(constructed: the recorded resume with its notification moved to just after the second start) a notification before the resumed life acted settles nothing; the resumed subagent reads live', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'agent-tool-resumed-subagent.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    const agent = String(events[starts[0]!]!['agent_id'])
    const session = String(events[0]!['session_id'])
    const note = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>'))
    expect(note).toBeGreaterThan(starts[1]!)
    replayRecordedSession(w, events, { lines: (l) => l <= starts[1]! })
    replayRecordedSession(w, events, { lines: (l) => l === note })
    expect(endingOf(w.store!.store.database as never, session, agent)?.outcome).toBe(OUTCOME_LIVE)
    // In the recorded order, after its resumed life acted, the same
    // notification settles it (the census holds that order).
  }, 60_000)
})

describe('a /clear leaves a workflow\'s subagents as they were, a lane or not, and the Agent tool\'s too (D490, D1261 re-ruling D637)', () => {
  it('the terminal recording up to its /clear, with one more workflow subagent registered with no lane: the three lanes and it are left live; an Agent-tool subagent is left live too', async () => {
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
    // D1261: the client does not stop an Agent-tool subagent at a /clear (agent-alone-across-clear, 2.1.332).
    expect(reg.find((x) => x.agent_id === 'explorer')).toMatchObject({ stopped_at: null, ended: null })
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

describe('a store an earlier build left below 041 still opens and climbs (R11 a)', () => {
  it('a store at 040 without the ending columns climbs to 041 with them, its registrations kept with NULLs', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, 's1', 'a1', 'Explore', MAIN, 10)
      for (const c of ['client_error', 'reply', 'reply_at', 'resumed_at']) db.exec(`ALTER TABLE session_registry DROP COLUMN ${c}`)
      db.exec('PRAGMA user_version = 40')
      expect(db.prepare('PRAGMA table_info(session_registry)').all().map((c) => (c as { name: string }).name)).not.toContain('resumed_at')
      const report = runMigrations(openNodeSqlite(db), { migrate: true })
      expect(report.applied.map((a) => [a.version, a.kind])).toEqual([[41, 'additive'], [42, 'additive'], [43, 'additive'], [44, 'additive'], [45, 'additive'], [46, 'additive'], [47, 'additive'], [48, 'additive'], [49, 'additive'], [50, 'additive'], [51, 'additive'], [52, 'additive'], [53, 'additive'], [54, 'additive'], [55, 'additive'], [56, 'additive']])
      expect(db.prepare('PRAGMA table_info(session_registry)').all().map((c) => (c as { name: string }).name)).toEqual(expect.arrayContaining(['client_error', 'reply', 'reply_at', 'resumed_at']))
      expect(db.prepare("SELECT agent_type, client_error, reply, resumed_at FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ agent_type: 'Explore', client_error: null, reply: null, resumed_at: null })
    })
  })
})

describe('the review\'s survivors, each pinned', () => {
  const launch = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
    db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
  }
  const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
    registerSubagent(db, session, agent, 'workflow-subagent', MAIN, at)
    db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
  }

  it('M15: only the launching session\'s own list settles a run\'s lanes; a list of a session that continues it across a /clear does not', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:s2', '\"s1\"')").run()
      // The /clear's link carries the open launch on in the same write (D966).
      carryHeldWork(db as never, 's1', 's2', null)
      expect(noteListedTasks(db, 's2', [], 20, 'Stop')).toBe(1)
      expect(db.prepare("SELECT ended FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ ended: null })
      // The launching session's own list does, where it holds its launch (no /clear carried it on).
      db.prepare("UPDATE workflow_launches SET unlisted_at = NULL, unlisted_by = NULL, carried_by = NULL").run()
      expect(noteListedTasks(db, 's1', [], 21, 'Stop')).toBe(1)
      expect(db.prepare("SELECT ended FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ ended: ENDED_NO_STOP })
    })
  })

  it('M17: a result settles nothing while another launch of the run is live; the last launch\'s result settles its lanes', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's1', 12)
      lane(db, 's1', 'a1', 'r1', 13)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 20 })
    expect(endingOf(w.store!.store.database as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't2', status: 'completed', at: 30 })
    expect(endingOf(w.store!.store.database as never, 's1', 'a1')).toMatchObject({ outcome: OUTCOME_NO_STOP, settledAt: 30 })
  })

  it('a replayed start carries on the registration only where its own held event says that registration landed (admission.ts), never by a moment that happens to be equal: a repeat start in the same moment is a repeat', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db as never, 's1', 'a1', 'limited', MAIN, 10)
      db.prepare("UPDATE session_registry SET stopped_at = 20 WHERE agent_id = 'a1'").run()
      const o = { sessionId: 's1', agentId: 'a1', agentType: 'limited', where: MAIN, at: 30 }
      expect(startOrResume(db as never, o).began).toBe('resumed')
      // Another start of it at the same moment, held and replayed: a repeat.
      expect(startOrResume(db as never, { ...o }).began).toBe('again')
      // The held start whose own resume landed before the outage: carried on.
      expect(startOrResume(db as never, { ...o, own: 'resumed' }).began).toBe('resumed')
      registerSubagent(db as never, 's1', 'a2', 'limited', MAIN, 40)
      expect(startOrResume(db as never, { ...o, agentId: 'a2', at: 40 }).began).toBe('again')
      expect(startOrResume(db as never, { ...o, agentId: 'a2', at: 40, own: 'started' }).began).toBe('started')
    })
  })

  it('M31: a lane\'s summary pointer is its latest ending\'s only: a summary from before a resume is no pointer of the live lane', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => { launch(db, 't1', 'r1', 's1', 10); lane(db, 's1', 'a1', 'r1', 11) })
    expect(w.store!.retireWorkflowLane({ sessionId: 's1', agentId: 'a1' }, { report: 'found 2 callers', at: 20 })?.summaryId).toBeTruthy()
    expect(lanesOfRun(w.store!.store.database as never, 'r1')[0]).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY })
    withDb(w.dbPath!, (db) => { startOrResume(db as never, { sessionId: 's1', agentId: 'a1', agentType: 'workflow-subagent', where: MAIN, at: 30 }) })
    expect(lanesOfRun(w.store!.store.database as never, 'r1')[0]).toMatchObject({ outcome: OUTCOME_LIVE, summary: null })
  })

  it('M24: a workflow subagent that stopped with no reply and no final message leaves no summary, whatever its transcript\'s last text (constructed transcript beside the validation recording)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-structured-reply-fails-validation.ndjson')
    const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop' && !Object.hasOwn(e, 'last_assistant_message'))!
    const agent = String(stop['agent_id'])
    mkdirSync(dirname(replayedTranscriptPath(w, stop, 'agent_transcript_path')), { recursive: true })
    writeFileSync(replayedTranscriptPath(w, stop, 'agent_transcript_path'),
      `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'the reply did not validate, giving up' }] } })}\n`)
    replayRecordedSession(w, events)
    expect(rows(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", agent)).toEqual([])
    expect(endingOf(w.store!.store.database as never, String(stop['session_id']), agent)?.outcome).toBe(OUTCOME_NO_SUMMARY)
  }, 60_000)
})

describe('a subagent\'s remarks before its reply, from its transcript, as extra detail (D690)', () => {
  it('(constructed transcript: the recordings hold none) the remarks land in the lane as extra detail, apart from the summary; a transcript that cannot be read leaves them "unknown"', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const replies = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'StructuredOutput')
    const [withT, without] = replies.map((r) => events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === r['agent_id'])!) as [Record<string, unknown>, Record<string, unknown>]
    const transcript = [
      { type: 'user', message: { content: 'check the login form' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'checking the login form' }, { type: 'tool_use', name: 'Bash', input: {} }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'the token is not compared' }, { type: 'tool_use', name: 'StructuredOutput', input: { answer: 'x' } }] } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'after the reply: not a remark before it' }] } },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n'
    mkdirSync(dirname(replayedTranscriptPath(w, withT, 'agent_transcript_path')), { recursive: true })
    writeFileSync(replayedTranscriptPath(w, withT, 'agent_transcript_path'), transcript)
    replayRecordedSession(w, events)
    const of = (agent: unknown): Array<{ kind: string; content: string; extra: string | null; remarks: string | null; writer: string }> => rows(w.dbPath!,
      `SELECT json_extract(metadata_json, '$.kind') AS kind, content, json_extract(metadata_json, '$.extra_detail') AS extra,
              json_extract(metadata_json, '$.remarks') AS remarks, json_extract(metadata_json, '$._writer') AS writer FROM nodes
        WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') IN ('subagent-summary', 'subagent-remarks') ORDER BY created_at, rowid`, String(agent))
    const a = of(withT['agent_id'])
    // The summary first, the remarks after it (T1: written once the summary
    // and the end have committed), at the stop's moment.
    expect(a.map((r) => r.kind)).toEqual(['subagent-summary', 'subagent-remarks'])
    expect(a[1]!.content).toBe('checking the login form\n\nthe token is not compared')
    expect(a[1]!.extra).toBe(EXTRA_DETAIL_MARK)
    expect(a[0]!.content).toBe('{"answer":"x"}')
    expect(a[0]!.content).not.toContain('checking')
    const b = of(without['agent_id'])
    expect(b.map((r) => [r.kind, r.remarks])).toEqual([['subagent-summary', REMARKS_UNKNOWN]])
  }, 60_000)

  it('reading a transcript at the cap costs little inside a hook: a 4 MiB transcript of realistic lines is read and parsed well under a second', () => {
    const dir = mkdtempSync(join(tmpdir(), 'remarks-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const line = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'r'.repeat(900) }, { type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } })
    const n = Math.floor((REMARKS_TRANSCRIPT_MAX_BYTES - 1024) / (line.length + 1))
    const p = join(dir, 't.jsonl')
    writeFileSync(p, `${Array.from({ length: n }, () => line).join('\n')}\n`)
    const t0 = performance.now()
    const r = remarksBeforeReply(p, join(dir, 'session.jsonl'))
    const ms = performance.now() - t0
    expect(r).not.toBeNull()
    expect(r!.join('').length).toBeLessThanOrEqual(16_000)
    if (process.env['REMARKS_COST_OUT']) writeFileSync(process.env['REMARKS_COST_OUT'], `${ms.toFixed(1)} ms for ${n} lines\n`)
    expect(ms).toBeLessThan(1_000)
    // Past the cap: unknown, not read.
    writeFileSync(p, 'x'.repeat(REMARKS_TRANSCRIPT_MAX_BYTES + 1))
    expect(remarksBeforeReply(p, join(dir, 'session.jsonl'))).toBeNull()
  })
})

describe('a stop that comes after its lane was settled decides its reading (C: the latest ending decides)', () => {
  it('(constructed: the launch-and-result recording with the second subagent\'s stop moved after the result) settled by the result, then its stop with its final message: it reads ended with a summary, by its stop', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-launch-and-result.ndjson')
    const result = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>'))
    const lateStop = events.findIndex((e, i) => i < result && e['hook_event_name'] === 'SubagentStop' && e['last_assistant_message'] === 'beta')
    const agent = String(events[lateStop]!['agent_id'])
    const session = String(events[0]!['session_id'])
    replayRecordedSession(w, events, { lines: (l) => l <= result && l !== lateStop })
    expect(endingOf(w.store!.store.database as never, session, agent)).toMatchObject({ outcome: OUTCOME_NO_STOP, settledBy: NOTICED_BY_WORKFLOW_RESULT })
    replayRecordedSession(w, events, { lines: (l) => l === lateStop })
    expect(endingOf(w.store!.store.database as never, session, agent)).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY, settledBy: 'its stop event' })
    const run = String((events.find((e) => e['tool_name'] === 'Workflow' && e['hook_event_name'] === 'PostToolUse')!['tool_response'] as Record<string, unknown>)['runId'])
    const l = lanesOfRun(w.store!.store.database as never, run).find((x) => x.agent_id === agent)!
    expect(rows(w.dbPath!, 'SELECT content FROM nodes WHERE node_id = ?', l.summary!)).toEqual([{ content: 'beta' }])
  }, 60_000)
})

describe('a leg\'s ending put into words reads as its ending is read (R5, D547, D655)', () => {
  it('an earlier build\'s cut on a subagent and this build\'s no-stop both say "ended without a stop event"; only a worker the door cut "was cut"', () => {
    expect(endedLineOf({ ended: 'cut', kind: 'subagent', stoppedAt: null })).toBe(`it ${OUTCOME_NO_STOP}`)
    expect(endedLineOf({ ended: 'cut', kind: null, stoppedAt: null })).toBe(`it ${OUTCOME_NO_STOP}`)
    expect(endedLineOf({ ended: ENDED_NO_STOP, kind: 'subagent', stoppedAt: null })).toBe(`it ${OUTCOME_NO_STOP}`)
    expect(endedLineOf({ ended: 'cut', kind: 'worker', stoppedAt: 7 })).toBe('it was cut')
    const text = registrationText({ ended: 'cut', kind: 'subagent', stoppedAt: null, key: 'k', run: 'r1', role: 'builder', agentId: 'a1', door: 'hooks', parentSession: null } as unknown as LegRegistration)
    expect(text).toMatch(/; it ended without a stop event\.$/)
    expect(text).not.toMatch(/ended cut|ended no-stop/)
  })
})

describe('the remarks kept are held to their cap (T8)', () => {
  it('remarks past REMARKS_MAX_CHARS are cut at it exactly, the last one to the prefix that fits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'remarks-cap-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const p = join(dir, 'agent.jsonl')
    const block = (i: number): string => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: String(i % 10).repeat(900) }] } })
    writeFileSync(p, `${Array.from({ length: 30 }, (_, i) => block(i)).join('\n')}\n`)
    const r = remarksBeforeReply(p, join(dir, 'session.jsonl'))!
    expect(r.join('').length).toBe(16_000)
    expect(r).toHaveLength(18)
    expect(r[17]!.length).toBe(700)
    // Outside the session transcript's directory: unknown, not read.
    expect(remarksBeforeReply(p, join(tmpdir(), 'elsewhere', 'session.jsonl'))).toBeNull()
  })
})

describe('a held reply is released wherever the subagent ends, and none is held after (T5)', () => {
  it('(a) the session start that settles a subagent releases its reply; (b) a reply recorded after a settling, or after a workflow lane\'s stop, is refused, and a hand-back after an Agent-tool subagent\'s own stop is held (D1360)', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSubagent(db, 's1', 'a1', 'Explore', MAIN, 10)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, { tool: 'SubagentHandback', text: 'held', cut: null }, 20)).toBe(true)
      expect(retireAllSubagents(db, 's1', 30)).toBe(1)
      expect(db.prepare("SELECT reply, reply_at FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ reply: null, reply_at: null })
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, { tool: 'SubagentHandback', text: 'late', cut: null }, 40)).toBe(false)
      registerSubagent(db, 's1', 'a2', 'Explore', MAIN, 10)
      db.prepare("UPDATE session_registry SET stopped_at = 25 WHERE agent_id = 'a2'").run()
      // D1360: a structured reply after its stop is refused; a hand-back after
      // its own stop is held for the stop that follows it, for a subagent of
      // no workflow (agent-tool-handback-return.test.ts replays the recording).
      expect(recordReply(db, { sessionId: 's1', agentId: 'a2' }, { tool: 'StructuredOutput', text: '{}', cut: null }, 40)).toBe(false)
      expect(db.prepare("SELECT reply FROM session_registry WHERE agent_id = 'a2'").get()).toEqual({ reply: null })
      expect(recordReply(db, { sessionId: 's1', agentId: 'a2' }, { tool: 'SubagentHandback', text: 'after its stop', cut: null }, 40)).toBe(true)
      registerSubagent(db, 's1', 'a3', 'workflow-subagent', MAIN, 10)
      db.prepare("UPDATE session_registry SET stopped_at = 25, workflow_run = 'wf_x' WHERE agent_id = 'a3'").run()
      expect(recordReply(db, { sessionId: 's1', agentId: 'a3' }, { tool: 'SubagentHandback', text: 'after its stop', cut: null }, 40)).toBe(false)
      expect(db.prepare("SELECT reply FROM session_registry WHERE agent_id = 'a3'").get()).toEqual({ reply: null })
    })
  })

  it('(c) a workflow lane stopped through the door releases its held reply: none is held once the recorded endings are replayed', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const reply = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'StructuredOutput')
    const agent = String(events[reply]!['agent_id'])
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    replayRecordedSession(w, events, { lines: (l) => l < stop })
    expect(rows(w.dbPath!, 'SELECT reply IS NOT NULL AS held FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ held: 1 }])
    replayRecordedSession(w, events, { lines: (l) => l === stop })
    expect(rows(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", agent)).toHaveLength(1)
    expect(rows(w.dbPath!, 'SELECT reply, reply_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ reply: null, reply_at: null }])
  }, 60_000)
})

// Fix round, second pass (findings 35 and 53): who holds a subagent across a
// /clear is read from the store (`carried_by`, D966, D969), never by walking
// the /clear chain past what the event's own session holds.
describe('the registration an event acts on across a /clear is the one the store holds', () => {
  const at = { s1: 1, s2: 10 }
  const fresh = async (fn: (db: DatabaseSync) => void | Promise<void>): Promise<void> => {
    const w = world()
    await openCaptureWorld(w)
    const db = new DatabaseSync(w.dbPath!)
    try { await fn(db) } finally { db.close() }
  }
  const clear = async (db: DatabaseSync, from: string, to: string, when: number): Promise<void> => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    registerSelf(db, to, MAIN, when)
    recordClearLink(db as never, to, from, { met: null })
  }
  const withDbA = async (path: string, fn: (db: DatabaseSync) => Promise<void>): Promise<void> => {
    const db = new DatabaseSync(path)
    try { await fn(db) } finally { db.close() }
  }
  const reg = (db: DatabaseSync, agent: string): Array<Record<string, unknown>> =>
    db.prepare('SELECT session_id, workflow_run, workflow_wait, stopped_at IS NOT NULL AS stopped, ended, carried_by FROM session_registry WHERE agent_id = ? ORDER BY session_id').all(agent) as Array<Record<string, unknown>>

  it('a registration of the event\'s own session that is no workflow\'s lane is that subagent\'s, never passed over for an earlier session\'s lane', async () => {
    const { registerSelf, laneRegistrationOf, workflowLaneStateOf } = await import('../src/persistence/session-registry.js')
    await fresh(async (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'A', 'reviewer', MAIN, 2)
      db.prepare("UPDATE session_registry SET workflow_run = 'R', stopped_at = 3 WHERE session_id = 'S1' AND agent_id = 'A'").run()
      await clear(db, 'S1', 'S2', at.s2)
      registerSubagent(db, 'S2', 'A', 'reviewer', MAIN, 11)
      expect(laneRegistrationOf(db as never, 'S2', 'A')?.sessionId).toBe('S2')
      expect(workflowLaneStateOf(db as never, 'S2', 'A')).toBeNull()
      expect(settleSubagent(db as never, { sessionId: 'S2', agentId: 'A' }, { at: 12, by: 'test' })).toBe(true)
      expect(reg(db, 'A')).toEqual([
        { session_id: 'S1', workflow_run: 'R', workflow_wait: null, stopped: 1, ended: null, carried_by: null },
        { session_id: 'S2', workflow_run: null, workflow_wait: null, stopped: 0, ended: ENDED_NO_STOP, carried_by: null },
      ])
    })
  })

  it('a lane of an earlier session that only waited for its run and has ended is not revived by a start under the continuing session (D637); a workflow run\'s lane is, and is held there from then (D608)', async () => {
    const { registerSelf, laneRegistrationOf } = await import('../src/persistence/session-registry.js')
    const { markWaiting } = await import('../src/workflow-runs.js')
    await fresh(async (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'W', 'reviewer', MAIN, 2)
      markWaiting(db as never, 'S1', 'W', 2, ['R'])
      registerSubagent(db, 'S1', 'L', 'workflow-subagent', MAIN, 2)
      db.prepare("UPDATE session_registry SET workflow_run = 'R' WHERE session_id = 'S1' AND agent_id = 'L'").run()
      db.prepare("UPDATE session_registry SET stopped_at = 3 WHERE session_id = 'S1' AND agent_id IN ('W', 'L')").run()
      await clear(db, 'S1', 'S2', at.s2)
      expect(startOrResume(db as never, { sessionId: 'S2', agentId: 'W', agentType: 'reviewer', where: MAIN, at: 11 })).toEqual({ began: 'started' })
      expect(reg(db, 'W').map((r) => [r['session_id'], r['stopped']])).toEqual([['S1', 1], ['S2', 0]])
      expect(startOrResume(db as never, { sessionId: 'S2', agentId: 'L', agentType: 'workflow-subagent', where: MAIN, at: 12 })).toEqual({ began: 'resumed', laneSession: 'S1', run: 'R' })
      expect(reg(db, 'L')).toEqual([{ session_id: 'S1', workflow_run: 'R', workflow_wait: null, stopped: 0, ended: null, carried_by: 'S2' }])
      expect(laneRegistrationOf(db as never, 'S2', 'L')?.sessionId).toBe('S1')
    })
  })

  it('the Agent tool naming a waiting lane the /clear carried, under the continuing session, unwaits and then settles that one registration', async () => {
    const { registerSelf, laneRegistrationOf } = await import('../src/persistence/session-registry.js')
    const { markWaiting, unwaitAgentToolSubagent } = await import('../src/workflow-runs.js')
    await fresh(async (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'A', 'reviewer', MAIN, 2)
      markWaiting(db as never, 'S1', 'A', 2, ['R'])
      await clear(db, 'S1', 'S2', at.s2)
      expect(reg(db, 'A')).toEqual([{ session_id: 'S1', workflow_run: null, workflow_wait: 1, stopped: 0, ended: null, carried_by: 'S2' }])
      expect(unwaitAgentToolSubagent(db as never, 'S2', 'A', 11)).toBe(true)
      // Unwaited, it is still the registration the /clear carried.
      expect(laneRegistrationOf(db as never, 'S2', 'A')?.sessionId).toBe('S1')
      expect(settleSubagent(db as never, { sessionId: 'S2', agentId: 'A' }, { at: 12, by: 'test' })).toBe(true)
      // D1351: unwaited, it carries the Agent tool's mark (0, read as not waiting).
      expect(reg(db, 'A')).toEqual([{ session_id: 'S1', workflow_run: null, workflow_wait: 0, stopped: 0, ended: ENDED_NO_STOP, carried_by: 'S2' }])
    })
  })

  it('a resumed lane\'s own event under the middle session of a /clear line shows its latest life acted, read from the last', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { latestLifeActed } = await import('../src/subagent-endings.js')
    const { writeStaging } = await import('../src/hooks/shared.js')
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'L', 'workflow-subagent', MAIN, 2)
      db.prepare("UPDATE session_registry SET workflow_run = 'R', resumed_at = 5 WHERE session_id = 'S1' AND agent_id = 'L'").run()
    })
    await withDbA(w.dbPath!, async (db) => { await clear(db, 'S1', 'S2', at.s2) })
    writeStaging(w.dbPath!, { sessionId: 'S2', role: 'assistant', content: 'its own words', timestamp: 11, priority: 1, indexLen: 13, agentId: 'L', agentType: 'workflow-subagent' })
    await drainStaging(w)
    await withDbA(w.dbPath!, async (db) => {
      db.exec('DELETE FROM staging')
      await clear(db, 'S2', 'S3', 20)
      expect(db.prepare("SELECT session_key FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'L'").all()).toEqual([{ session_key: 'S2' }])
      expect(latestLifeActed(db as never, { sessionId: 'S3', agentId: 'L' })).toBe(true)
    })
  })

  // The review's item 4 (fix round 1, third pass): a lane with no run that
  // a /clear carried (waiting for its run) stops under the continuing
  // session; its report, staged and drained there, is its summary. Its
  // ending and the store's lane list read its whole line (continuesAcrossClear).
  it('a waiting lane the /clear carried, stopped under the continuing session with its summary there and no transcript, reads as stopped with that summary', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { markWaiting } = await import('../src/workflow-runs.js')
    const { subagentLanesOfStore } = await import('../src/subagent-endings.js')
    const w = world()
    await openCaptureWorld(w)
    await withDbA(w.dbPath!, async (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'A', 'reviewer', MAIN, 2)
      markWaiting(db as never, 'S1', 'A', 2, ['R'])
      await clear(db, 'S1', 'S2', at.s2)
      expect(reg(db, 'A')).toEqual([{ session_id: 'S1', workflow_run: null, workflow_wait: 1, stopped: 0, ended: null, carried_by: 'S2' }])
    })
    // The recorded stop's shape (2.1.327), under the continuing session,
    // with no transcript: its report is the payload's text.
    const recorded = recordedSession(VERSION, 'workflow-subagent-endings.ndjson').find((e) => e.hook_event_name === 'SubagentStop' && typeof e.agent_type === 'string' && e.agent_type !== '')!
    const { transcript_path: _t, agent_transcript_path: _a, ...stop } = recorded
    runHook(w, 'subagent-stop', { ...stop, session_id: 'S2', cwd: w.proj, agent_id: 'A', agent_type: 'reviewer', last_assistant_message: 'the waiting lane\'s report', stop_hook_active: false })
    await drainStaging(w)
    expect(rows(w.dbPath!, "SELECT session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = 'A'")).toEqual([{ session_key: 'S2' }])
    withDb(w.dbPath!, (db) => {
      expect(reg(db, 'A').map((r) => [r['session_id'], r['workflow_run'], r['stopped']])).toEqual([['S1', null, 1]])
      expect(endingOf(db as never, 'S2', 'A')?.outcome).toBe(OUTCOME_WITH_SUMMARY)
      expect(endingOf(db as never, 'S1', 'A')?.outcome).toBe(OUTCOME_WITH_SUMMARY)
      const lane = subagentLanesOfStore(db as never).find((l) => l.agent_id === 'A')
      expect(lane).toMatchObject({ session_id: 'S1', sessions: ['S1', 'S2'], run: null, outcome: OUTCOME_WITH_SUMMARY })
    })
  }, 60_000)

  // The review's item 5: a lane waiting for its run is its own writer
  // (D669), and the mark of its resume (FlatStore.markResumed, written by
  // the start hook) says so, never its type's writer.
  it('a lane waiting for its run, started again after its stop, is marked resumed under its own writer', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { markWaiting } = await import('../src/workflow-runs.js')
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSubagent(db, 'S1', 'A', 'reviewer', MAIN, 2)
      markWaiting(db as never, 'S1', 'A', 2, ['R'])
      db.prepare("UPDATE session_registry SET stopped_at = 3 WHERE session_id = 'S1' AND agent_id = 'A'").run()
    })
    const recorded = recordedSession(VERSION, 'workflow-subagent-endings.ndjson').find((e) => e.hook_event_name === 'SubagentStart')!
    runHook(w, 'subagent-start', { ...recorded, session_id: 'S1', cwd: w.proj, agent_id: 'A', agent_type: 'reviewer' })
    expect(rows(w.dbPath!, 'SELECT session_id, workflow_wait, resumed_at IS NOT NULL AS resumed FROM session_registry WHERE agent_id = ?', 'A')).toEqual([{ session_id: 'S1', workflow_wait: 1, resumed: 1 }])
    expect(rows(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?", RESUMED_KIND)).toEqual([{ writer: 'reviewer@A' }])
  }, 60_000)

  // The review's item 7: the Agent tool's word on its own plain subagent
  // (S2, A) unwaits only the registration the store holds for that event,
  // the event's own; a lane of the same id waiting in S1 that no /clear
  // carried (S1 was started again elsewhere before the link was written,
  // and began it after) is S1's own and keeps waiting.
  it('the Agent tool naming its own plain subagent under the continuing session leaves an uncarried waiting lane of the same id in the earlier session waiting', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { markWaiting, unwaitAgentToolSubagent } = await import('../src/workflow-runs.js')
    await fresh(async (db) => {
      registerSelf(db, 'S1', MAIN, at.s1)
      registerSelf(db, 'S2', MAIN, at.s2)
      // S1 recorded as started again after S2's start: the link bounds what
      // it carries to the work begun by then (recordClearLink).
      db.prepare("UPDATE session_registry SET resumed_at = 11 WHERE session_id = 'S1' AND agent_id = ''").run()
      await clear(db, 'S1', 'S2', at.s2)
      registerSubagent(db, 'S1', 'A', 'reviewer', MAIN, 12)
      markWaiting(db as never, 'S1', 'A', 12, ['R'])
      registerSubagent(db, 'S2', 'A', 'reviewer', MAIN, 13)
      expect(reg(db, 'A')).toEqual([
        { session_id: 'S1', workflow_run: null, workflow_wait: 1, stopped: 0, ended: null, carried_by: null },
        { session_id: 'S2', workflow_run: null, workflow_wait: null, stopped: 0, ended: null, carried_by: null },
      ])
      expect(unwaitAgentToolSubagent(db as never, 'S2', 'A', 14)).toBe(false)
      // D1351: the plain subagent the Agent tool named carries its mark (0); the earlier session's lane still waits.
      expect(reg(db, 'A').map((r) => [r['session_id'], r['workflow_wait']])).toEqual([['S1', 1], ['S2', 0]])
    })
  })
})

describe('the client\'s lists of background tasks in either order, each applied in one transaction, a reply kept through a settlement a list may undo (#42, #43, #36; D615, D608, D913, D914)', () => {
  const launch = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
    db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
  }
  const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
    registerSubagent(db, session, agent, 'workflow-subagent', MAIN, at)
    db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
  }
  const state = (db: DatabaseSync) => ({
    launch: db.prepare('SELECT unlisted_at, list_seen_at FROM workflow_launches').get(),
    lane: db.prepare("SELECT ended, noticed_at FROM session_registry WHERE agent_id = 'a1'").get(),
  })

  it('#42: a newer list naming a listed run, then an older list without it landing last, leaves the run listed and its lane live', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      expect(noteListedTasks(db, 's1', ['t1'], 20, 'SubagentStop')).toBe(0)
      expect(noteListedTasks(db, 's1', [], 15, 'Stop')).toBe(0)
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: 20 }, lane: { ended: null, noticed_at: null } })
      // A list newer than both still drops it, and settles its lane then.
      expect(noteListedTasks(db, 's1', [], 25, 'Stop')).toBe(1)
      expect(state(db)).toEqual({ launch: { unlisted_at: 25, list_seen_at: 25 }, lane: { ended: ENDED_NO_STOP, noticed_at: 25 } })
      // An older list naming it, landing after, changes nothing (as before).
      noteListedTasks(db, 's1', ['t1'], 22, 'SubagentStop')
      expect(state(db)).toEqual({ launch: { unlisted_at: 25, list_seen_at: 25 }, lane: { ended: ENDED_NO_STOP, noticed_at: 25 } })
    })
  })

  it('#42: a list newer than a relisting, naming the run, then the older dropping list landing last: still listed', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      expect(noteListedTasks(db, 's1', [], 20, 'Stop')).toBe(1)
      noteListedTasks(db, 's1', ['t1'], 30, 'Stop')
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: 30 }, lane: { ended: null, noticed_at: null } })
      expect(noteListedTasks(db, 's1', [], 25, 'SubagentStop')).toBe(0)
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: 30 }, lane: { ended: null, noticed_at: null } })
    })
  })

  it('#43: a failure while a dropped run\'s lanes are settled leaves the launch listed, and the next list drops it and settles them', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      db.exec("CREATE TRIGGER refuse_settle BEFORE UPDATE OF ended ON session_registry BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
      expect(() => noteListedTasks(db, 's1', [], 20, 'Stop')).toThrow(/injected failure/)
      expect(db.isTransaction).toBe(false)
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: null }, lane: { ended: null, noticed_at: null } })
      db.exec('DROP TRIGGER refuse_settle')
      expect(noteListedTasks(db, 's1', [], 21, 'Stop')).toBe(1)
      expect(state(db)).toEqual({ launch: { unlisted_at: 21, list_seen_at: 21 }, lane: { ended: ENDED_NO_STOP, noticed_at: 21 } })
    })
  })

  it('#43: a failure while a relisted run\'s lanes are made live again leaves it unlisted, and the next list naming it relists it', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      expect(noteListedTasks(db, 's1', [], 20, 'Stop')).toBe(1)
      db.exec("CREATE TRIGGER refuse_unsettle BEFORE UPDATE OF ended ON session_registry BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
      expect(() => noteListedTasks(db, 's1', ['t1'], 30, 'Stop')).toThrow(/injected failure/)
      expect(state(db)).toEqual({ launch: { unlisted_at: 20, list_seen_at: 20 }, lane: { ended: ENDED_NO_STOP, noticed_at: 20 } })
      db.exec('DROP TRIGGER refuse_unsettle')
      noteListedTasks(db, 's1', ['t1'], 31, 'Stop')
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: 31 }, lane: { ended: null, noticed_at: null } })
    })
  })

  it('#36: a reply held through a list\'s settlement is the agent\'s again when a list names its run again; the run\'s result releases it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 12)).toBe(true)
      expect(noteListedTasks(db, 's1', [], 20, 'Stop')).toBe(1)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      noteListedTasks(db, 's1', ['t1'], 30, 'Stop')
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      // Dropped again, then its result: the settlement is the result's to
      // keep, and the reply nothing will read is released.
      expect(noteListedTasks(db, 's1', [], 40, 'Stop')).toBe(1)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 50 })
    expect(rows(w.dbPath!, "SELECT reply, reply_at, ended FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ reply: null, reply_at: null, ended: ENDED_NO_STOP }])
    // A list naming the task after its result brings back nothing (D615).
    withDb(w.dbPath!, (db) => { noteListedTasks(db, 's1', ['t1'], 60, 'Stop') })
    expect(rows(w.dbPath!, "SELECT ended, noticed_at FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ ended: ENDED_NO_STOP, noticed_at: 40 }])
  })

  it('#36: a reply held through its session\'s stop (an exit), which a later list naming the run undoes, is the agent\'s again; the run\'s result releases it (D914, D991)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 12)).toBe(true)
      expect(stopCarriedBy(db as never, 's1', 20, sessionEndNoticer(EXIT_REASON))).toEqual(['r1'])
      expect(endingOf(db as never, 's1', 'a1')?.outcome).not.toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      // The session resumed under its id: its list names the run again.
      noteListedTasks(db, 's1', ['t1'], 30, 'Stop')
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      expect(stopCarriedBy(db as never, 's1', 40, sessionEndNoticer(EXIT_REASON))).toEqual(['r1'])
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 50 })
    expect(rows(w.dbPath!, "SELECT reply, reply_at, ended FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ reply: null, reply_at: null, ended: ENDED_NO_STOP }])
  })

  it('#36: an earlier launch\'s late result, while the relaunch is only dropped by a list, keeps the reply; a list naming the relaunch makes the lane live with it; the relaunch\'s result releases it (D914, D913)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's1', 15)
      lane(db, 's1', 'a1', 'r1', 16)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 17)).toBe(true)
      expect(noteListedTasks(db, 's1', [], 20, 'Stop')).toBe(2)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 25 })
    withDb(w.dbPath!, (db) => {
      // The relaunch has no result: a later list may still name it.
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      noteListedTasks(db, 's1', ['t2'], 30, 'Stop')
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't2', status: 'completed', at: 40 })
    expect(rows(w.dbPath!, "SELECT reply, reply_at, ended FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ reply: null, reply_at: null, ended: ENDED_NO_STOP }])
  })

  it('#36: an earlier launch\'s result settling a live lane while the relaunch is only dropped by a list keeps the reply, and a list naming the relaunch makes the lane live again (D914, D615, D608)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's1', 15)
      lane(db, 's1', 'a1', 'r1', 16)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 17)).toBe(true)
      // The list names the earlier launch only: the run is still live.
      expect(noteListedTasks(db, 's1', ['t1'], 20, 'Stop')).toBe(1)
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 25 })
    withDb(w.dbPath!, (db) => {
      expect(endingOf(db as never, 's1', 'a1')?.outcome).not.toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      noteListedTasks(db, 's1', ['t2'], 30, 'Stop')
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't2', status: 'completed', at: 40 })
    expect(rows(w.dbPath!, "SELECT reply, reply_at, ended FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ reply: null, reply_at: null, ended: ENDED_NO_STOP }])
  })

  it('#36: a session\'s stop settling its lane of a run another session\'s launch keeps live keeps the reply, which a list naming its own launch again gives back (D991)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's2', 15)
      lane(db, 's1', 'a1', 'r1', 16)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 17)).toBe(true)
      // s2's launch is live: the run is not stopped, but s1's lane ends with s1.
      expect(stopCarriedBy(db as never, 's1', 20, sessionEndNoticer(EXIT_REASON))).toEqual([])
      expect(endingOf(db as never, 's1', 'a1')?.outcome).not.toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
      // s1 resumed under its id: its list names its launch again.
      noteListedTasks(db, 's1', ['t1'], 30, 'Stop')
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_LIVE)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
  })

  it('#36 (D991): a session\'s stop releases the reply of a subagent with no run, however it keeps those of a run\'s lanes: no list can undo the stop of a subagent no run names', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's2', 15)
      lane(db, 's1', 'a1', 'r1', 16)
      // An Agent-tool subagent of s1 (no run), holding a reply of its own.
      registerSubagent(db, 's1', 'a2', 'Explore', MAIN, 16)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 17)).toBe(true)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a2' }, reply, 17)).toBe(true)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a2' })).toEqual(reply)
      // s2's launch keeps the run live; s1's stop settles both of s1's.
      expect(stopCarriedBy(db as never, 's1', 20, sessionEndNoticer(EXIT_REASON))).toEqual([])
    })
    expect(rows(w.dbPath!, "SELECT agent_id, ended, reply IS NOT NULL AS held, reply_at IS NOT NULL AS held_at FROM session_registry WHERE agent_id IN ('a1', 'a2') ORDER BY agent_id")).toEqual([
      { agent_id: 'a1', ended: ENDED_NO_STOP, held: 1, held_at: 1 },
      { agent_id: 'a2', ended: ENDED_NO_STOP, held: 0, held_at: 0 },
    ])
  })

  it('#36: the relaunch\'s result settles the run; a list naming the earlier launch after it brings no lane back, and the earlier launch\'s own result releases the reply (D524, D913, D914)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      launch(db, 't2', 'r1', 's1', 15)
      lane(db, 's1', 'a1', 'r1', 16)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 17)).toBe(true)
      expect(noteListedTasks(db, 's1', ['t2'], 20, 'Stop')).toBe(1)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't2', status: 'completed', at: 25 })
    withDb(w.dbPath!, (db) => {
      noteListedTasks(db, 's1', ['t1'], 30, 'Stop')
      expect(db.prepare("SELECT ended, noticed_at FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ ended: ENDED_NO_STOP, noticed_at: 25 })
      // The earlier launch has no result yet: the reply is kept for it.
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
    w.store!.closeWorkflowRun({ sessionId: 's1', taskId: 't1', status: 'completed', at: 40 })
    expect(rows(w.dbPath!, "SELECT reply, reply_at, ended FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ reply: null, reply_at: null, ended: ENDED_NO_STOP }])
  })

  // A /clear's link carries the earlier session's open work to its successor
  // in the same write (D966, carryHeldWork): from then the list that judges a
  // launch is its holder's, never another session's (one session's event
  // never stops another's work).
  const clearLink = (db: DatabaseSync, from: string, to: string): void => {
    db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(SESSION_LINK_PREFIX + to, JSON.stringify(from))
    carryHeldWork(db as never, from, to, null)
  }

  it('#42, held: a list of the earlier session, started again after a /clear carried its launch on, neither drops nor stamps that launch, and settles none of its lanes (D966, D913)', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      lane(db, 's1', 'a1', 'r1', 11)
      clearLink(db, 's1', 's2')
      expect(db.prepare('SELECT carried_by FROM workflow_launches').get()).toEqual({ carried_by: 's2' })
      // s1 started again in another process: its client runs no t1.
      expect(noteListedTasks(db, 's1', [], 20, 'Stop')).toBe(0)
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: null }, lane: { ended: null, noticed_at: null } })
      noteListedTasks(db, 's1', ['t1'], 22, 'Stop')
      expect(state(db)).toEqual({ launch: { unlisted_at: null, list_seen_at: null }, lane: { ended: null, noticed_at: null } })
      // Its holder's own list still judges it (D610: the run's lanes stay).
      expect(noteListedTasks(db, 's2', [], 25, 'Stop')).toBe(1)
      expect(state(db)).toEqual({ launch: { unlisted_at: 25, list_seen_at: 25 }, lane: { ended: null, noticed_at: null } })
      // The relist: s1, started again, lists t1 after its holder dropped it
      // at 25. The launch is s2's, so s1's list never reopens it (nor its
      // run's lanes). s1 holds a launch of its own by then (t3), so its list
      // is read past the early return of a list with nothing open (D1100).
      launch(db, 't3', 'r3', 's1', 26)
      noteListedTasks(db, 's1', ['t1', 't3'], 27, 'Stop')
      expect(state(db)).toEqual({ launch: { unlisted_at: 25, list_seen_at: 25 }, lane: { ended: null, noticed_at: null } })
      expect(db.prepare("SELECT list_seen_at FROM workflow_launches WHERE task_id = 't3'").get()).toEqual({ list_seen_at: 27 })
    })
  })

  it('#42, held: a list of the session that continues a /clear neither drops nor stamps a launch the earlier session made after the link, started again elsewhere (D966: its own, judged for itself)', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => {
      launch(db, 't1', 'r1', 's1', 10)
      clearLink(db, 's1', 's2')
      launch(db, 't2', 'r2', 's1', 15)
      lane(db, 's1', 'a1', 'r2', 16)
      expect(db.prepare('SELECT task_id, carried_by FROM workflow_launches ORDER BY task_id').all()).toEqual([{ task_id: 't1', carried_by: 's2' }, { task_id: 't2', carried_by: null }])
      expect(noteListedTasks(db, 's2', [], 20, 'Stop')).toBe(1)
      expect(db.prepare('SELECT task_id, unlisted_at, list_seen_at FROM workflow_launches ORDER BY task_id').all())
        .toEqual([{ task_id: 't1', unlisted_at: 20, list_seen_at: 20 }, { task_id: 't2', unlisted_at: null, list_seen_at: null }])
      noteListedTasks(db, 's2', ['t2'], 22, 'Stop')
      expect(db.prepare("SELECT list_seen_at FROM workflow_launches WHERE task_id = 't2'").get()).toEqual({ list_seen_at: null })
      // s1's own list judges its own launch.
      expect(noteListedTasks(db, 's1', [], 25, 'Stop')).toBe(1)
      expect(state(db).lane).toEqual({ ended: ENDED_NO_STOP, noticed_at: 25 })
    })
  })

  it('#36, recorded (workflow-subagent-endings, 2.1.327): the structured reply, a list without the run then one naming it again, then the stop: the summary is the reply', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const agent = String(events[5]!['agent_id'])
    replayRecordedSession(w, events, { lines: (l) => [1, 2, 4, 5, 20].includes(l) })
    expect(rows(w.dbPath!, 'SELECT reply IS NOT NULL AS held, ended FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ held: 1, ended: null }])
    // Constructed order: the empty list the recording ends with, then a
    // list from before naming the run, each at its own (later) moment.
    replayRecordedSession(w, events, { lines: (l) => l === 46 })
    expect(rows(w.dbPath!, 'SELECT reply IS NOT NULL AS held, ended FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ held: 1, ended: ENDED_NO_STOP }])
    replayRecordedSession(w, events, { lines: (l) => l === 38 })
    expect(rows(w.dbPath!, 'SELECT reply IS NOT NULL AS held, ended FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ held: 1, ended: null }])
    replayRecordedSession(w, events, { lines: (l) => l === 22 })
    await drainStaging(w)
    const run = (events[4]!['tool_response'] as { runId: string }).runId
    const summary = w.store!.runCensus(run)?.lanes.find((l) => l.agent_id === agent)?.summary ?? null
    expect(summary).not.toBeNull()
    expect(rows(w.dbPath!, 'SELECT reply, reply_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ reply: null, reply_at: null }])
  }, 120_000)
})

describe('a workflow lane\'s start held through the upgrade, its session cleared before the store was migrated (D988, D966, D968, D265)', () => {
  // terminal-clear-stop-restart (2.1.327): session S1 launches a workflow
  // and its subagent starts (lines 13 to 16), S1 is cleared and S2 continues
  // it (26, 27), and the subagent's call and its stop arrive under S2 (38,
  // 39, 42). On a store at schema 42 this build's hooks record the /clear's
  // link at once, while the subagent's start waits beside the store; the
  // migration carries the link's open work before the drain replays that
  // start.
  const FILE = 'terminal-clear-stop-restart.ndjson'
  const LINES = new Set([0, 13, 14, 15, 16, 26, 27, 38, 39, 42])
  const events = recordedSession(VERSION, FILE)
  const S1 = String(events[0]!['session_id'])
  const S2 = String(events[27]!['session_id'])
  const AGENT = String(events[16]!['agent_id'])

  function storeAtSchema(dbPath: string, version: number): void {
    mkdirSync(dirname(dbPath), { recursive: true })
    const all = migrations.slice()
    migrations.length = migrations.findIndex((m) => m.version === version) + 1
    try {
      const db = openNodeSqlite(new DatabaseSync(dbPath))
      try { runMigrations(db, {}) } finally { db.close() }
    } finally { migrations.splice(0, migrations.length, ...all) }
    // One row from before, so no hook takes it for a fresh store to bring up.
    withDb(dbPath, (db) => db.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before-the-upgrade', 'user', 'a turn from before', 1, 1, 1, 1)").run())
  }
  async function drainAll(w: CaptureWorld): Promise<void> {
    const handles = new Map<string, FlatStore>([[w.store!.namespace, w.store!]])
    const storeFor = async (ns: string): Promise<FlatStore> => {
      let h = handles.get(ns)
      if (!h) {
        h = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, namespace: ns })
        handles.set(ns, h)
        defers.push(() => h!.close())
      }
      return h
    }
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storeFor, storePath: w.dbPath!, hookGapGraceMs: 0 })
    for (let i = 0; i < 40; i++) {
      await loop.ingestBatch()
      if (i > 3 && w.store!.store.countUnprocessedStaging() === 0 && readPendingLines(w.dbPath!).length === 0) break
    }
    for (let i = 0; i < 3; i++) await loop.ingestBatch()
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }
  const laneOf = (w: CaptureWorld): unknown => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const r = db.prepare('SELECT carried_by, stopped_at IS NOT NULL AS stopped, ended, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ?').get(S1, AGENT) as Record<string, unknown>
      const launch = db.prepare('SELECT carried_by, ended_at IS NOT NULL AS ended FROM workflow_launches WHERE session_id = ?').all(S1)
      return { ...r, outcome: endingOf(db, S1, AGENT)?.outcome ?? null, launch }
    } finally { db.close() }
  }

  it('the start and the launch replayed after the migration are carried to the continuing session as the link carried them live, and the stop there retires the lane with its summary', async () => {
    const live = world()
    await openCaptureWorld(live)
    clientRunFilesBeside(live, VERSION, FILE)
    replayRecordedSession(live, events, { lines: (i) => LINES.has(i) })
    await drainAll(live)
    const want = { carried_by: S2, stopped: 1, ended: null, noticed_by: null, outcome: OUTCOME_WITH_SUMMARY, launch: [{ carried_by: S2, ended: 0 }] }
    expect(laneOf(live)).toEqual(want)

    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 42)
    clientRunFilesBeside(w, VERSION, FILE)
    replayRecordedSession(w, events, { lines: (i) => LINES.has(i) })
    // The start and the stop waited; the link did not.
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.agentId === AGENT).length).toBeGreaterThan(1)
    expect(rows(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', 'session_chain:' + S2)).toEqual([{ value: JSON.stringify(S1) }])
    await adoptCaptureStore(w)
    await drainAll(w)
    expect(laneOf(w)).toEqual(want)
  }, 300_000)
})

describe('a relaunch settles the earlier launch\'s unfinished subagents at its moment, and nothing that is not that launch\'s (D616, D625; unit fx9-fix)', () => {
  // Below the charter, where the recordings hold no such case: a lane of the
  // new launch whose start reached the store before the launch's own row, a
  // lane of another run, a lane of the run under a session outside the
  // relauncher's /clear chain, a held reply, the relaunch's launch delivered
  // twice. The charter binds the recorded case (workflow-stopped-and-
  // relaunched, 2.1.327: journal-workflow-continuity's D616 row 3|1|2).
  const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
    registerSubagent(db, session, agent, 'workflow-subagent', MAIN, at)
    db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
  }
  const endings = (path: string) => rows<{ agent_id: string; ended: string | null; noticed_at: number | null; noticed_by: string | null }>(path, "SELECT agent_id, ended, noticed_at, noticed_by FROM session_registry WHERE agent_id != '' ORDER BY agent_id")
  const launchOf = (w: CaptureWorld, session: string, run: string, task: string, at: number): void => {
    w.store!.openWorkflowRun({ sessionId: session, launch: { run, taskId: task, label: run, transcriptDir: null }, at })
  }

  it('the earlier launch\'s live lanes are settled at the relaunch by it; a stopped lane, a lane of the new launch (one starting at the relaunch\'s own moment too), another run\'s and another session\'s are left as they were; the reply is kept', async () => {
    const w = world()
    await openCaptureWorld(w)
    const reply = { tool: 'StructuredOutput', text: '{"answer":42}', cut: null }
    launchOf(w, 's1', 'r1', 't1', 10)
    launchOf(w, 's1', 'r2', 'u1', 10.5)
    withDb(w.dbPath!, (db) => {
      lane(db, 's1', 'a1', 'r1', 11)
      lane(db, 's1', 'a2', 'r1', 12)
      lane(db, 's1', 'a3', 'r1', 13)
      lane(db, 's1', 'b1', 'r2', 13.5)
      lane(db, 's9', 'c1', 'r1', 14)
      expect(retireSubagent(db, 's1', 'a3', 15)).toBe(true)
      expect(recordReply(db, { sessionId: 's1', agentId: 'a1' }, reply, 16)).toBe(true)
      // A start of the new launch that reached the store before the launch's row.
      lane(db, 's1', 'n1', 'r1', 20.5)
      // A start at exactly the relaunch's moment is the new launch's, not the earlier one's: the boundary is strict.
      lane(db, 's1', 'n0', 'r1', 20)
    })
    launchOf(w, 's1', 'r1', 't2', 20)
    expect(endings(w.dbPath!)).toEqual([
      { agent_id: 'a1', ended: ENDED_NO_STOP, noticed_at: 20, noticed_by: NOTICED_BY_RELAUNCH },
      { agent_id: 'a2', ended: ENDED_NO_STOP, noticed_at: 20, noticed_by: NOTICED_BY_RELAUNCH },
      { agent_id: 'a3', ended: null, noticed_at: null, noticed_by: null },
      { agent_id: 'b1', ended: null, noticed_at: null, noticed_by: null },
      { agent_id: 'c1', ended: null, noticed_at: null, noticed_by: null },
      { agent_id: 'n0', ended: null, noticed_at: null, noticed_by: null },
      { agent_id: 'n1', ended: null, noticed_at: null, noticed_by: null },
    ])
    withDb(w.dbPath!, (db) => {
      expect(endingOf(db as never, 's1', 'a1')?.outcome).toBe(OUTCOME_NO_STOP)
      expect(replyOf(db, { sessionId: 's1', agentId: 'a1' })).toEqual(reply)
    })
  })

  it('the relaunch\'s launch delivered again, and a first launch, settle nothing', async () => {
    const w = world()
    await openCaptureWorld(w)
    withDb(w.dbPath!, (db) => { lane(db, 's1', 'a0', 'r1', 9) })
    // A first launch of a run with a live lane already placed in it.
    launchOf(w, 's1', 'r1', 't1', 10)
    launchOf(w, 's1', 'r1', 't2', 20)
    withDb(w.dbPath!, (db) => { lane(db, 's1', 'n1', 'r1', 21) })
    launchOf(w, 's1', 'r1', 't2', 22)
    expect(endings(w.dbPath!).map((e) => [e.agent_id, e.ended, e.noticed_at])).toEqual([['a0', ENDED_NO_STOP, 20], ['n1', null, null]])
  })

  it('a launch of the run from a session outside the launcher\'s /clear chain settles nothing of it', async () => {
    const w = world()
    await openCaptureWorld(w)
    launchOf(w, 's1', 'r1', 't1', 10)
    withDb(w.dbPath!, (db) => { lane(db, 's1', 'a1', 'r1', 11); lane(db, 's9', 'c1', 'r1', 12) })
    launchOf(w, 's9', 'r1', 't9', 20)
    expect(endings(w.dbPath!).map((e) => [e.agent_id, e.ended])).toEqual([['a1', null], ['c1', null]])
  })
})
