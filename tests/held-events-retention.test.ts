/**
 * Held client events and the store's bounds (D519, D607; the gate's ruling
 * of the unit 0c review, S1, S2, S8): a session's held events leave with
 * the session when the retention valve evicts it, archived in the same
 * file and deleted in the same transaction; their bytes count in the byte
 * budget beside the rows; the ledger they wait in beside the store is
 * bounded (kept whole, then cut, then a gap); stores merge carries them,
 * each once; an unreadable pending line is identified by the whole line.
 * Every claim is read back from the SQLite file, the archive and the
 * ledger on disk.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import {
  HELD_EVENTS_TABLE, HELD_PENDING_DIR, HELD_PENDING_FILE, pendingLedgerExists, insertHeldEvent, pendHeldEvent, pendingBytes, settlePendingHeldEvents, heldEventOfLine,
  readPendingLines, newHeldLedgerId, HELD_LAND_ATTEMPTS, HELD_SET_ASIDE_FILE, type HeldEvent,
} from '../src/persistence/held-events.js'
import { claimHookGaps } from '../src/hooks/gap-ledger.js'
import { heldEventContent } from '../src/hooks/held-event.js'
import { registerSubagent, registerSelf, type GitSelf } from '../src/persistence/session-registry.js'
import { laneOfRow, MAIN_LANE, UNKNOWN_LANE } from '../src/references.js'
import { placementsOf } from '../src/persistence/lane-scope.js'
import { hostname } from 'node:os'
import { joinWorkflowRun, markWaiting, workflowRunOfTask } from '../src/workflow-runs.js'
import { importToldMessage } from '../src/handoff.js'
import { unsettledLine } from '../src/persistence/held-events.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
import { mergeStores } from '../src/tools/store-merge.js'

let tmpDir: string
beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'tc-held-bounds-')) })
afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

const dbOf = (name: string): string => join(tmpDir, name, 'treecontext.db')
const archiveOf = (name: string): string => join(tmpDir, `${name}-archive`)
const open = (name: string, knobs: { maxSessions?: number; maxStoreBytes?: number } = {}): Promise<FlatStore> => {
  mkdirSync(dirname(dbOf(name)), { recursive: true })
  return FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbOf(name))), retentionInterval: 1_000_000_000, archiveDir: archiveOf(name), ...knobs })
}
function raw<T>(name: string, sql: string, ...params: unknown[]): T[] {
  const db = new DatabaseSync(dbOf(name), { readOnly: true })
  try { return db.prepare(sql).all(...(params as never[])) as T[] } finally { db.close() }
}
const hex = (chars: number): string => randomBytes(Math.ceil(chars / 2)).toString('hex').slice(0, chars)
const prose = (s: FlatStore, session: string, at: number, chars = 2_000): Promise<{ nodeId: string }> =>
  s.insert(`the developer asks: ${hex(chars)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: session }, createdAt: at })
const hold = (s: FlatStore, session: string, kind: string, payload: string, at: number): boolean =>
  insertHeldEvent(s.store.database, { kind, sessionId: session, payload, receivedAt: at })

describe('the retention valve: a session\'s held events leave with the session (S1 a)', () => {
  it('an evicted session\'s held events are archived in its archive and deleted with its rows; the kept sessions\' stay', async () => {
    const s = await open('valve', { maxSessions: 2 })
    try {
      await prose(s, 'old', 100)
      hold(s, 'old', 'session-end', '{"hook_event_name":"SessionEnd","session_id":"old","reason":"other"}', 101)
      hold(s, 'old', 'stop-failure', '{"hook_event_name":"StopFailure","session_id":"old","error":"model_not_found"}', 100.5)
      await prose(s, 'mid', 200)
      hold(s, 'mid', 'session-end', '{"hook_event_name":"SessionEnd","session_id":"mid","reason":"clear"}', 201)
      await prose(s, 'new', 300)
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw<{ session_id: string }>('valve', `SELECT session_id FROM ${HELD_EVENTS_TABLE} ORDER BY id`).map((r) => r.session_id)).toEqual(['mid'])
    const files = readdirSync(archiveOf('valve'))
    expect(files).toHaveLength(1)
    const archive = JSON.parse(readFileSync(join(archiveOf('valve'), files[0]!), 'utf8')) as { nodes: unknown[]; held_events: Array<Record<string, unknown>> }
    expect(archive.nodes).toHaveLength(1)
    expect(archive.held_events.map((h) => [h['session_id'], h['kind']])).toEqual([['old', 'session-end'], ['old', 'stop-failure']])
    expect(JSON.parse(String(archive.held_events[0]!['payload']))).toEqual({ hook_event_name: 'SessionEnd', session_id: 'old', reason: 'other' })
    const tomb = raw<{ metadata_json: string }>('valve', "SELECT metadata_json FROM nodes WHERE json_extract(metadata_json, '$._tombstone') = 1")
    expect(tomb).toHaveLength(1)
    expect(JSON.parse(tomb[0]!.metadata_json)['_archive_held_events']).toBe(2)
  })

  it('a worker\'s rows take the held events of the client session they keep beside their lane', async () => {
    const s = await open('worker', { maxSessions: 1 })
    try {
      await s.insert(`worker output ${hex(100)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'lane-1', _client_session_id: 'child-1' }, createdAt: 100 })
      hold(s, 'child-1', 'session-end', '{"reason":"other"}', 101)
      await prose(s, 'new', 300)
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw('worker', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toEqual([])
  })
})

describe('the byte budget counts held events (S1 a)', () => {
  it('status reads the rows and the sessions\' held events as one gauge', async () => {
    const s = await open('gauge')
    try {
      await prose(s, 'a', 100, 200)
      const before = s.status().retention!.storeBytes
      const payload = JSON.stringify({ hook_event_name: 'StopFailure', last_assistant_message: 'x'.repeat(10_000) })
      hold(s, 'a', 'stop-failure', payload, 101)
      expect(s.status().retention!.storeBytes - before).toBe(Buffer.byteLength(payload))
      // a held event of a session with no row in any tree is counted by the
      // default namespace's gauge (T1), once
      hold(s, 'nowhere', 'stop-failure', payload, 102)
      expect(s.status().retention!.storeBytes - before).toBe(2 * Buffer.byteLength(payload))
      const other = await FlatStore.open({ database: s.store.database, ownsDatabase: false, namespace: 'agent-x', retentionInterval: 1_000_000_000 })
      expect(other.status().retention!.storeBytes).toBe(0)
    } finally { await s.close() }
  })

  it('the valve demotes rows when the rows fit the budget but the rows and the held events do not', async () => {
    const s = await open('budget')
    let rowBytes = 0
    try {
      await s.insert(`Tool: Bash — ${hex(20_000)}`, { metadata: { source: 'auto-capture', role: 'tool', session_id: 'a', _index_len: 40 }, createdAt: 100 })
      await prose(s, 'b', 200, 100)
      rowBytes = s.status().retention!.storeBytes
      hold(s, 'b', 'stop-failure', JSON.stringify({ last_assistant_message: 'y'.repeat(30_000) }), 201)
    } finally { await s.close() }
    const t = await open('budget', { maxStoreBytes: rowBytes + 1_000 })
    try {
      expect(t.status().retention!.overBudget).toBe(true)
      const r = t.retentionSweep()
      expect(r.demoted).toBeGreaterThan(0)
    } finally { await t.close() }
    expect(raw<{ n: number }>('budget', `SELECT COUNT(*) AS n FROM ${HELD_EVENTS_TABLE}`)[0]!.n).toBe(1)
  })
})

describe('the pending ledger is bounded (S1 b)', () => {
  const event = (i: number, msg = 'm'.repeat(800)) => ({
    kind: 'stop-failure', sessionId: 's1', agentId: `agent-${i}`, agentType: 'workflow-subagent',
    payload: JSON.stringify({ hook_event_name: 'StopFailure', session_id: 's1', agent_id: `agent-${i}`, agent_type: 'workflow-subagent', error: 'rate_limit', last_assistant_message: msg }),
    receivedAt: 1000 + i,
  })
  it('whole below the soft bound, cut past it naming the session, the event, the agent and the error, not kept past the ceiling', () => {
    const dbPath = dbOf('pending')
    mkdirSync(dirname(dbPath), { recursive: true })
    const bounds = { soft: 4_000, hard: 6_000 }
    const kept: string[] = []
    const before: number[] = []
    for (let i = 0; i < 40; i++) { before.push(pendingBytes(dbPath)); kept.push(pendHeldEvent(dbPath, event(i), bounds)) }
    expect(kept.slice(0, 3)).toEqual(['whole', 'whole', 'whole'])
    // The first event past the soft bound is the first one cut (T2): the
    // ledger held no more than the soft bound before it, and that event
    // whole would have taken it past.
    const firstCut = kept.indexOf('cut')
    const wholeLine = JSON.stringify({ ...event(firstCut), ledgerId: 'x'.repeat(20) }).length
    expect(before[firstCut]!).toBeLessThanOrEqual(bounds.soft)
    expect(before[firstCut]! + wholeLine).toBeGreaterThan(bounds.soft)
    expect(before[firstCut - 1]! + wholeLine).toBeLessThanOrEqual(bounds.soft + 40)
    expect(kept).toContain('cut')
    expect(kept.at(-1)).toBe('not-kept')
    // whole, then cut, then not kept: never back
    const order = kept.map((k) => ['whole', 'cut', 'not-kept'].indexOf(k))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // the file stays under the ceiling plus one cut line
    expect(pendingBytes(dbPath)).toBeLessThan(bounds.hard + 1_000)
    const lines = readPendingLines(dbPath).map((l) => heldEventOfLine(l))
    const cut = lines.find((l) => l.cut != null)!
    expect(JSON.parse(cut.payload)).toEqual({ hook_event_name: 'StopFailure', session_id: 's1', agent_id: cut.agentId, agent_type: 'workflow-subagent', error: 'rate_limit' })
    expect(JSON.parse(cut.cut!)).toEqual({ '*': event(0).payload.length, pending_over: bounds.soft })
  })
  it('the bounds are those stated, and a long outage of a thousand failing subagents stays whole', () => {
    const dbPath = dbOf('outage')
    mkdirSync(dirname(dbPath), { recursive: true })
    const kept = Array.from({ length: 1000 }, (_, i) => pendHeldEvent(dbPath, event(i)))
    expect(kept.every((k) => k === 'whole')).toBe(true)
    expect(pendingBytes(dbPath)).toBeLessThan(8 * 1024 * 1024)
  })
})

describe('settling the pending ledger', () => {
  it('leaves no pending file, live or claimed, once it has moved the events in (Y4)', async () => {
    const s = await open('settle')
    try {
      pendHeldEvent(dbOf('settle'), { kind: 'session-end', sessionId: 's1', payload: '{"reason":"other"}', receivedAt: 1 })
      expect(settlePendingHeldEvents(s.store.database, dbOf('settle'), { graceMs: 0 })).toBe(1)
      expect(readdirSync(dirname(dbOf('settle'))).filter((f) => f.startsWith(HELD_PENDING_FILE) || f === HELD_PENDING_DIR)).toEqual([])
      expect(pendingLedgerExists(dbOf('settle'))).toBe(false)
    } finally { await s.close() }
  })
  it('two torn lines of the same length and prefix are two events (S8)', async () => {
    const s = await open('torn')
    try {
      const prefix = '{"kind":"session-end","sessionId":"s1","payload":"' + 'p'.repeat(80)
      appendFileSync(join(dirname(dbOf('torn')), HELD_PENDING_FILE), `${prefix}AAAA\n${prefix}BBBB\n`)
      expect(settlePendingHeldEvents(s.store.database, dbOf('torn'), { graceMs: 0 })).toBe(2)
      const rows = raw<{ kind: string; ledger_id: string }>('torn', `SELECT kind, ledger_id FROM ${HELD_EVENTS_TABLE}`)
      expect(rows.map((r) => r.kind)).toEqual(['unreadable', 'unreadable'])
      expect(new Set(rows.map((r) => r.ledger_id)).size).toBe(2)
    } finally { await s.close() }
  })
})

describe('stores merge carries the source\'s held events, each once (S2)', () => {
  it('the source\'s table and its pending ledger land in the destination; a re-run copies none again; the source is left as it was', async () => {
    const src = await open('src')
    try {
      await prose(src, 'a', 100, 100)
      hold(src, 'a', 'session-end', '{"reason":"other"}', 101)
      hold(src, 'a', 'stop-failure', '{"error":"model_not_found"}', 102)
      launch(src, 'task-1', 'a', 100, false)
    } finally { await src.close() }
    expect(pendHeldEvent(dbOf('src'), { kind: 'stop-failure', sessionId: 'a', agentId: 'ag1', payload: '{"error":"rate_limit"}', receivedAt: 103 })).toBe('whole')
    const pendingBefore = readPendingLines(dbOf('src'))
    expect(pendingBefore).toHaveLength(1)
    const dst = await open('dst')
    await dst.close()
    const log: string[] = []
    const merge = (backup: boolean) => mergeStores({ src: 'src', dst: 'dst', storesDir: tmpDir, yes: true, backup, repoint: false, log: (l) => log.push(l), countBindings: () => 0 })
    const first = await merge(true)
    expect(first.status, log.join('\n')).toBe('merged')
    const held = raw<{ kind: string; session_id: string; agent_id: string | null }>('dst', `SELECT kind, session_id, agent_id FROM ${HELD_EVENTS_TABLE} ORDER BY id`)
    expect(held.map((h) => h.kind)).toEqual(['session-end', 'stop-failure', 'stop-failure'])
    expect(held[2]!.agent_id).toBe('ag1')
    expect(log.some((l) => /Held client events: 2 copied from src's table and 1 from the events pending beside it .*; 1 workflow launch\(es\) copied/.test(l))).toBe(true)
    // a re-run copies none again
    // (today's backups, taken by the first run, satisfy the second)
    const again = await merge(false)
    expect(again.status).toBe('merged')
    expect(raw('dst', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(3)
    expect(raw<{ task_id: string; run: string }>('dst', 'SELECT task_id, run FROM workflow_launches')).toEqual([{ task_id: 'task-1', run: 'run-task-1' }])
    // the source as it was: its table and its pending ledger
    expect(raw('src', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(2)
    expect(readPendingLines(dbOf('src'))).toEqual(pendingBefore)
    expect(existsSync(dbOf('src'))).toBe(true)
  })
})

const launch = (s: FlatStore, task: string, session: string, at: number, ended: boolean, unlistedAt: number | null = null): void => {
  s.store.database.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at, ended_at, client_status, unlisted_at, unlisted_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(task, `run-${task}`, session, at, ended ? at + 1 : null, ended ? 'completed' : null, unlistedAt, unlistedAt === null ? null : 'Stop')
}
/** A lane of a launch's run in the registry, live or ended as unit 2's
 *  reading has it (subagent-endings.ts): `no-stop` ends it with no stop. */
const lane = (s: FlatStore, session: string, agent: string, run: string, at: number, ended: 'live' | 'no-stop' | 'stopped'): void => {
  registerSubagent(s.store.database as never, session, agent, 'workflow-subagent', MAIN, at)
  joinWorkflowRun(s.store.database as never, session, agent, run, 'start', 1)
  if (ended === 'no-stop') s.store.database.prepare("UPDATE session_registry SET ended = 'no-stop', noticed_at = ?, noticed_by = 'test' WHERE session_id = ? AND agent_id = ?").run(at + 1, session, agent)
  if (ended === 'stopped') s.store.database.prepare('UPDATE session_registry SET stopped_at = ? WHERE session_id = ? AND agent_id = ?').run(at + 1, session, agent)
}
const NOW = Date.now() / 1000
const DAY = 86_400

describe('what no session takes with it (T1, W1, W2)', () => {
  it('a ghost session\'s held event and an unreadable one, older than the oldest session kept, are archived and deleted; a newer ghost stays; the default namespace\'s gauge counts them', async () => {
    const s = await open('ghosts', { maxSessions: 2 })
    try {
      await prose(s, 'old', NOW - 300)
      await prose(s, 'kept', NOW - 200)
      await prose(s, 'new', NOW - 100)
      const before = s.status().retention!.storeBytes
      const ghost = JSON.stringify({ hook_event_name: 'SessionEnd', session_id: 'ghost', reason: 'prompt_input_exit', pad: 'g'.repeat(50_000) })
      hold(s, 'ghost', 'session-end', ghost, NOW - 250)
      hold(s, '', 'unreadable', '{"line":"torn"}', NOW - 250)
      hold(s, 'ghost-late', 'session-end', '{"reason":"other"}', NOW - 150)
      expect(s.status().retention!.storeBytes - before).toBe(Buffer.byteLength(ghost) + '{"line":"torn"}'.length + '{"reason":"other"}'.length)
      s.retentionSweep()
    } finally { await s.close() }
    // 'old' evicted; the oldest kept session is 'kept' (latest activity NOW - 200)
    expect(raw<{ session_id: string }>('ghosts', `SELECT session_id FROM ${HELD_EVENTS_TABLE}`).map((r) => r.session_id)).toEqual(['ghost-late'])
    const stranded = readdirSync(archiveOf('ghosts')).filter((f) => f.startsWith('held-unplaced'))
    expect(stranded).toHaveLength(1)
    const a = JSON.parse(readFileSync(join(archiveOf('ghosts'), stranded[0]!), 'utf8')) as { note: string; held_events: Array<Record<string, unknown>>; nodes: unknown[] }
    expect(a.nodes).toEqual([])
    expect(a.held_events.map((h) => h['session_id'])).toEqual(['ghost', ''])
    expect(a.note).toMatch(/the later of the latest activity of the oldest session kept and 30 days before the sweep/)
  })

  it('a launch with a result leaves with its session; an unlisted one only when its mark is a day old and no lane of its run is live (W1)', async () => {
    const s = await open('launches', { maxSessions: 2 })
    try {
      await prose(s, 'old', NOW - 300)
      launch(s, 't-ended', 'old', NOW - 300, true)
      launch(s, 't-running', 'old', NOW - 299, false)
      // unlisted a day ago, its lanes ended (one with no stop, one stopped): taken
      launch(s, 't-unlisted-old', 'old', NOW - 2 * DAY, false, NOW - DAY - 60)
      lane(s, 'old', 'a1', 'run-t-unlisted-old', NOW - 2 * DAY, 'no-stop')
      lane(s, 'old', 'a2', 'run-t-unlisted-old', NOW - 2 * DAY, 'stopped')
      // unlisted a day ago but a lane of its run still live: stays (the mark was wrong)
      launch(s, 't-unlisted-live', 'old', NOW - 2 * DAY, false, NOW - DAY - 60)
      lane(s, 'old', 'a3', 'run-t-unlisted-live', NOW - 2 * DAY, 'live')
      // unlisted an hour ago, no lane live: stays (a later list may clear it)
      launch(s, 't-unlisted-fresh', 'old', NOW - 2 * DAY, false, NOW - 3600)
      await prose(s, 'kept', NOW - 200)
      await prose(s, 'new', NOW - 100)
      s.retentionSweep()
      // the wrongly unlisted launch still names its run: its result can close it
      expect(workflowRunOfTask(s.store.database as never, 't-unlisted-live', 'old')).toBe('run-t-unlisted-live')
    } finally { await s.close() }
    expect(raw<{ task_id: string }>('launches', 'SELECT task_id FROM workflow_launches ORDER BY task_id').map((r) => r.task_id))
      .toEqual(['t-running', 't-unlisted-fresh', 't-unlisted-live'])
    const files = readdirSync(archiveOf('launches'))
    const session = JSON.parse(readFileSync(join(archiveOf('launches'), files.find((f) => f.startsWith('old'))!), 'utf8')) as { workflow_launches: Array<Record<string, unknown>> }
    expect(session.workflow_launches.map((l) => l['task_id']).sort()).toEqual(['t-ended', 't-unlisted-old'])
  })

  it('R7: a launch whose run a lane still waits on stays, ended or unlisted a day ago, while one no lane waits on leaves (D669)', async () => {
    const s = await open('awaited', { maxSessions: 2 })
    try {
      await prose(s, 'old', NOW - 300)
      launch(s, 't-ended-awaited', 'old', NOW - 300, true)
      launch(s, 't-unlisted-awaited', 'old', NOW - 2 * DAY, false, NOW - DAY - 60)
      launch(s, 't-ended-plain', 'old', NOW - 300, true)
      // A subagent of the session waiting for its run, the two awaited runs
      // the ones its session could hold it in when it began to wait.
      registerSubagent(s.store.database as never, 'old', 'w1', 'reviewer', MAIN, NOW - 2 * DAY)
      markWaiting(s.store.database as never, 'old', 'w1', NOW - 2 * DAY, ['run-t-ended-awaited', 'run-t-unlisted-awaited'])
      await prose(s, 'kept', NOW - 200)
      await prose(s, 'new', NOW - 100)
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw<{ task_id: string }>('awaited', 'SELECT task_id FROM workflow_launches ORDER BY task_id').map((r) => r.task_id))
      .toEqual(['t-ended-awaited', 't-unlisted-awaited'])
  })

  it('a stranded launch is gated alike: with a result it goes, unlisted with a live lane it stays (W1)', async () => {
    const s = await open('ghost-launches')
    try {
      await prose(s, 'kept', NOW - 100)
      launch(s, 'g-ended', 'ghost', NOW - 40 * DAY, true)
      launch(s, 'g-unlisted-live', 'ghost', NOW - 40 * DAY, false, NOW - 39 * DAY)
      lane(s, 'ghost', 'b1', 'run-g-unlisted-live', NOW - 40 * DAY, 'live')
      launch(s, 'g-unlisted-ended', 'ghost', NOW - 40 * DAY, false, NOW - 39 * DAY)
      lane(s, 'ghost', 'b2', 'run-g-unlisted-ended', NOW - 40 * DAY, 'no-stop')
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw<{ task_id: string }>('ghost-launches', 'SELECT task_id FROM workflow_launches').map((r) => r.task_id)).toEqual(['g-unlisted-live'])
  })

  it('runs from another namespace\'s sweep, with only ghosts ever written, and once per store within its interval (W2)', async () => {
    mkdirSync(dirname(dbOf('ns')), { recursive: true })
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbOf('ns'))), retentionInterval: 1_000_000_000, archiveDir: archiveOf('ns'), namespace: 'agent-x' })
    try {
      // no session row anywhere: the fixed age alone is the cutoff
      hold(s, 'ghost-old', 'session-end', '{"reason":"other"}', NOW - 31 * DAY)
      hold(s, 'ghost-young', 'session-end', '{"reason":"other"}', NOW - 29 * DAY)
      s.retentionSweep()
      expect(raw<{ session_id: string }>('ns', `SELECT session_id FROM ${HELD_EVENTS_TABLE}`).map((r) => r.session_id)).toEqual(['ghost-young'])
      // a second sweep within the interval does not run the pass again
      hold(s, 'ghost-later', 'session-end', '{"reason":"other"}', NOW - 32 * DAY)
      s.retentionSweep()
      expect(raw<{ session_id: string }>('ns', `SELECT session_id FROM ${HELD_EVENTS_TABLE} ORDER BY id`).map((r) => r.session_id)).toEqual(['ghost-young', 'ghost-later'])
    } finally { await s.close() }
  })

  it('a session holding only protected rows is a kept session for the cutoff (W4)', async () => {
    const s = await open('protected')
    try {
      // a curated note in its own session, 10 days ago: the oldest kept
      await s.insert('a decision worth keeping', { metadata: { session_id: 'curated-session' }, createdAt: NOW - 10 * DAY })
      hold(s, 'ghost-older', 'session-end', '{"reason":"other"}', NOW - 11 * DAY)
      hold(s, 'ghost-newer', 'session-end', '{"reason":"other"}', NOW - 9 * DAY)
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw<{ session_id: string }>('protected', `SELECT session_id FROM ${HELD_EVENTS_TABLE}`).map((r) => r.session_id)).toEqual(['ghost-newer'])
  })
})

describe('a stranded set imported back is not restored where no row places it (W5)', () => {
  it('the import leaves it in the file and says how many, so no sweep archives it again', async () => {
    const s = await open('w5')
    try {
      await prose(s, 'kept', NOW - 100)
      hold(s, 'ghost', 'session-end', '{"reason":"other"}', NOW - 40 * DAY)
      s.retentionSweep()
    } finally { await s.close() }
    const file = readdirSync(archiveOf('w5')).find((f) => f.startsWith('held-unplaced'))!
    const t = await open('w5')
    try {
      const r = await t.importJson(readFileSync(join(archiveOf('w5'), file), 'utf8'), { fromFile: true })
      expect(r.heldRestored).toEqual({ held: 0, launches: 0, present: 0, unplaced: 1 })
      expect(importToldMessage(r)).toMatch(/1 held event\(s\) or launch\(es\) were not restored: their session is in no row of this store/)
    } finally { await t.close() }
    expect(raw('w5', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toEqual([])
  })
})

describe('importing an archive restores its held events and launches, each once (T4)', () => {
  it('a plain import restores them and says so; a second import finds them held; a handoff says what it did not restore', async () => {
    const s = await open('restore', { maxSessions: 1 })
    try {
      await prose(s, 'old', 100)
      hold(s, 'old', 'stop-failure', '{"error":"model_not_found"}', 101)
      launch(s, 't1', 'old', 100, true)
      await prose(s, 'new', 300)
      s.retentionSweep()
    } finally { await s.close() }
    expect(raw('restore', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toEqual([])
    const file = readdirSync(archiveOf('restore')).find((f) => f.startsWith('old'))!
    const json = readFileSync(join(archiveOf('restore'), file), 'utf8')
    const t = await open('restore')
    try {
      const r1 = await t.importJson(json, { fromFile: true })
      expect(r1.heldRestored).toEqual({ held: 1, launches: 1, present: 0, unplaced: 0 })
      const r2 = await t.importJson(json, { fromFile: true })
      expect(r2.heldRestored).toEqual({ held: 0, launches: 0, present: 2, unplaced: 0 })
      const h = await t.importJson(json, { fromFile: true, handoff: { file: 'x.json', importer: null } })
      expect(h.heldNotRestored).toBe(2)
      expect(h.heldRestored).toBeUndefined()
    } finally { await t.close() }
    expect(raw<{ payload: string }>('restore', `SELECT payload FROM ${HELD_EVENTS_TABLE}`).map((r) => r.payload)).toEqual(['{"error":"model_not_found"}'])
    expect(raw<{ task_id: string }>('restore', 'SELECT task_id FROM workflow_launches').map((r) => r.task_id)).toEqual(['t1'])
  })
})

describe('the cut keeps the longest prefix that fits (T7)', () => {
  it('equals a brute-force search over every cap, on a string of emoji, ordinary and escaped characters', () => {
    let seed = 11
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const parts = ['😀', 'a', '"', '\\', '\n', '\u0001', 'é', '𝄞']
    let value = ''
    for (let i = 0; i < 160; i++) value += parts[Math.floor(rnd() * parts.length)]
    const base = JSON.stringify({ e: 'StopFailure', m: '' }).length
    const whole = JSON.stringify({ e: 'StopFailure', m: value }).length
    let checked = 0
    for (let cap = base; cap < whole; cap++) {
      let best = 0
      for (let k = 0; k <= value.length; k++) {
        const c = value.charCodeAt(k - 1)
        const d = value.charCodeAt(k)
        if (c >= 0xd800 && c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) continue
        if (JSON.stringify({ e: 'StopFailure', m: value.slice(0, k) }).length <= cap) best = k
      }
      const got = (JSON.parse(heldEventContent({ e: 'StopFailure', m: value }, cap).payload) as { m: string }).m
      expect(got.length, `cap ${cap}`).toBe(best)
      checked++
    }
    expect(checked).toBeGreaterThan(200)
  })
})

describe('the cut of nested values, at every cap (T6, T7)', () => {
  const shapes: Array<Record<string, unknown>> = [
    { verdict: 'ok', findings: Array.from({ length: 4000 }, (_, i) => ({ file: `src/f${i}.ts`, line: i, note: 'unchecked token' })) },
    { a: { b: { c: 'deep'.repeat(50) }, d: [1, 2, 3] }, e: 'tail', f: [[1, 2], [3, 4], ['x'.repeat(40)]] },
    { k: '😀'.repeat(30), list: ['"', '\\', 'é'.repeat(20)], n: null, t: true },
  ]
  it('a structured reply whose bulk is nested keeps its top-level strings and the leading elements of its arrays, naming what it pruned', () => {
    const r = heldEventContent(shapes[0]!, 20_000)
    expect(r.payload.length).toBeLessThanOrEqual(20_000)
    const kept = JSON.parse(r.payload) as { verdict: string; findings: unknown[] }
    expect(kept.verdict).toBe('ok')
    expect(kept.findings.length).toBeGreaterThan(100)
    expect(kept.findings).toEqual((shapes[0]!['findings'] as unknown[]).slice(0, kept.findings.length))
    // The most that fits (U4): one element more would pass the cap.
    expect(JSON.stringify({ ...kept, findings: (shapes[0]!['findings'] as unknown[]).slice(0, kept.findings.length + 1) }).length).toBeGreaterThan(20_000)
    expect(JSON.parse(r.cut!)).toEqual({ findings: JSON.stringify(shapes[0]!['findings']).length })
  })
  it('is valid JSON within the cap at every cap from the smallest up, on nested shapes', () => {
    let checked = 0
    for (const shape of shapes) {
      const whole = JSON.stringify(shape).length
      for (let cap = 0; cap <= Math.min(whole, 600); cap++) {
        const r = heldEventContent(shape, cap)
        expect(r.payload.length, `cap ${cap}`).toBeLessThanOrEqual(Math.max(cap, 2))
        expect(() => JSON.parse(r.payload), `cap ${cap}`).not.toThrow()
        expect(r.payload, `cap ${cap}`).not.toMatch(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/i)
        checked++
      }
    }
    expect(heldEventContent(shapes[1]!, 1).payload).toBe('{}')
    expect(checked).toBeGreaterThan(1000)
  })
})

describe('the journal\'s own lines and a subagent\'s remarks are captured events (T3, T1)', () => {
  const laneIn = (s: FlatStore, session: string, agent: string, run: string, at: number): void => {
    registerSubagent(s.store.database as never, session, agent, 'workflow-subagent', MAIN, at)
    joinWorkflowRun(s.store.database as never, session, agent, run, 'start', 1)
  }
  const rowsOfKind = (name: string, kind: string): Array<{ dedup_class: string; index_col: number; source_label: string | null; session_key: string }> =>
    raw(name, "SELECT dedup_class, index_col, source_label, session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? ORDER BY rowid", kind)

  it('remarks are the subagent\'s assistant text, the marks rank as a tool event; each dedups in its lane as capture, and the valve takes all three with their session', async () => {
    const s = await open('lines', { maxSessions: 1 })
    try {
      laneIn(s, 'old', 'a1', 'r1', 100)
      expect(s.retireWorkflowLane({ sessionId: 'old', agentId: 'a1' }, { report: '{"answer":"x"}', at: 101, remarks: ['checking the login form'] })?.remarksId).toBeTruthy()
      s.markResumed({ sessionId: 'old', agentId: 'a1', agentType: 'workflow-subagent', run: 'r1', at: 102 })
      s.landHeldEvent({ kind: 'stop-failure', sessionId: 'old', payload: '{"error":"model_not_found"}', receivedAt: 103, ledgerId: 'l-1' })
      const assistant = 1, tool = 2
      for (const [kind, col] of [['subagent-remarks', assistant], ['subagent-resumed', tool], ['turn-failed', tool]] as const) {
        const r = rowsOfKind('lines', kind)
        expect(r, kind).toHaveLength(1)
        expect([r[0]!.dedup_class, r[0]!.index_col, r[0]!.source_label], kind).toEqual(['auto', col, 'auto-capture'])
      }
      await prose(s, 'new', 300)
      s.retentionSweep()
    } finally { await s.close() }
    for (const kind of ['subagent-remarks', 'subagent-resumed', 'turn-failed']) expect(rowsOfKind('lines', kind), kind).toEqual([])
  })

  it('T1: two lanes whose remarks read alike each end with their summary row and keep their own remarks', async () => {
    const s = await open('alike')
    try {
      laneIn(s, 's1', 'a1', 'r1', 100)
      laneIn(s, 's1', 'a2', 'r1', 100)
      const one = s.retireWorkflowLane({ sessionId: 's1', agentId: 'a1' }, { report: 'same', at: 101, remarks: ['the same remark'] })
      const two = s.retireWorkflowLane({ sessionId: 's1', agentId: 'a2' }, { report: 'same', at: 101, remarks: ['the same remark'] })
      for (const r of [one, two]) expect([r?.summaryId != null, r?.remarksId != null]).toEqual([true, true])
    } finally { await s.close() }
    expect(raw('alike', "SELECT json_extract(metadata_json, '$._writer_agent_id') AS a, json_extract(metadata_json, '$.kind') AS k FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('subagent-summary', 'subagent-remarks') ORDER BY a, k"))
      .toEqual([{ a: 'a1', k: 'subagent-remarks' }, { a: 'a1', k: 'subagent-summary' }, { a: 'a2', k: 'subagent-remarks' }, { a: 'a2', k: 'subagent-summary' }])
    expect(raw('alike', "SELECT agent_id FROM session_registry WHERE stopped_at IS NOT NULL ORDER BY agent_id")).toEqual([{ agent_id: 'a1' }, { agent_id: 'a2' }])
  })

  it('T1: a remarks row the store refuses costs the lane neither its summary nor its end', async () => {
    const s = await open('refused')
    try {
      laneIn(s, 's1', 'a1', 'r1', 100)
      const db = new DatabaseSync(dbOf('refused'))
      try { db.exec("CREATE TRIGGER no_remarks BEFORE INSERT ON nodes WHEN json_extract(NEW.metadata_json, '$.kind') = 'subagent-remarks' BEGIN SELECT RAISE(ABORT, 'refused'); END") } finally { db.close() }
      const r = s.retireWorkflowLane({ sessionId: 's1', agentId: 'a1' }, { report: 'done', at: 101, remarks: ['a remark'] })
      expect([r?.summaryId != null, r?.remarksId]).toEqual([true, null])
    } finally { await s.close() }
    expect(raw('refused', "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")).toEqual([{ content: 'done' }])
    expect(raw('refused', "SELECT stopped_at FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ stopped_at: 101 }])
  })
})

/** The reviewer's replay (unit 13's confirmation): a workflow running in a
 *  session (workflow-main-agent-works-alongside, 2.1.328, through line 8,
 *  its three subagents started), then an Agent-tool subagent started in the
 *  same session (agent-tool-background-return, 2.1.327, its Agent call and
 *  its SubagentStart, type general-purpose). Its lane waits for a run
 *  (workflow_wait 1): it may be the workflow's, and is not. */
async function waitingAgentToolSubagent(): Promise<{ w: CaptureWorld; sessionId: string; agentId: string; done: () => Promise<void> }> {
  const defers: Array<() => unknown> = []
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const host = recordedSession('2.1.328', 'workflow-main-agent-works-alongside.ndjson')
  const sessionId = String(host[0]!['session_id'])
  replayRecordedSession(w, host, { lines: (l) => l <= 8 })
  const tool = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
  const start = tool.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
  expect(tool[start]!['agent_type']).toBe('general-purpose')
  replayRecordedSession(w, tool, { sessionId, lines: (l, e) => l <= start && !['SessionStart', 'SessionEnd', 'InstructionsLoaded'].includes(String(e['hook_event_name'])) })
  const agentId = String(tool[start]!['agent_id'])
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    expect(db.prepare('SELECT agent_type, workflow_run, workflow_wait FROM session_registry WHERE agent_id = ?').all(agentId).map((r) => ({ ...r })))
      .toEqual([{ agent_type: 'general-purpose', workflow_run: null, workflow_wait: 1 }])
  } finally { db.close() }
  return { w, sessionId, agentId, done: async () => { for (const f of defers.splice(0).reverse()) await f() } }
}

describe('what a set-aside failure says of a subagent whose lane only waits for its run', () => {
  it('an Agent-tool subagent started while a workflow runs: not settled, and not yet known to be a workflow\'s; never "not yet ended" (REPLAYED)', async () => {
    const r = await waitingAgentToolSubagent()
    try {
      const db = new DatabaseSync(r.w.dbPath!, { readOnly: true })
      try {
        expect(unsettledLine(db as never, r.sessionId, r.agentId, 'general-purpose'))
          .toBe(`The subagent it names (agent ${r.agentId}) is not settled, and whether it is a workflow's subagent is not yet known.`)
      } finally { db.close() }
    } finally { await r.done() }
  }, 120_000)
})

describe('one pending event that will not land holds up no other (T2)', () => {
  it('head of line: the failing line is put back and the rest land; after the stated attempts it is set aside with a gap record, never retried forever', async () => {
    const s = await open('hol')
    const path = dbOf('hol')
    try {
      for (const [i, kind] of [[1, 'stop-failure'], [2, 'session-end'], [3, 'session-end']] as const) {
        expect(pendHeldEvent(path, { kind, sessionId: `s${i}`, payload: `{"n":${i}}`, receivedAt: 100 + i, ledgerId: `bad-or-good-${i}` })).toBe('whole')
      }
      const land = (e: HeldEvent): boolean => {
        if (e.ledgerId === 'bad-or-good-1') throw new Error('this one will not land')
        return s.landHeldEvent(e)
      }
      expect(settlePendingHeldEvents(s.store.database, path, { graceMs: 0, land })).toBe(2)
      expect(raw<{ session_id: string }>('hol', `SELECT session_id FROM ${HELD_EVENTS_TABLE} ORDER BY session_id`).map((r) => r.session_id)).toEqual(['s2', 's3'])
      for (let tick = 2; tick <= HELD_LAND_ATTEMPTS; tick++) settlePendingHeldEvents(s.store.database, path, { graceMs: 0, land })
      // Set aside after the stated attempts: out of the pending ledger,
      // whole in its own file, and a gap record saying what and why.
      expect(readPendingLines(path)).toEqual([])
      const aside = readFileSync(join(dirname(path), HELD_SET_ASIDE_FILE), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
      expect(aside.map((a) => [a['ledgerId'], a['attempts'], a['last_error']])).toEqual([['bad-or-good-1', HELD_LAND_ATTEMPTS, 'this one will not land']])
      const gaps = claimHookGaps(path, { graceMs: 0 }).gaps
      expect(gaps.map((g) => [g.hook, g.sessionId])).toEqual([['held-events', 's1']])
      expect(gaps[0]!.lost).toContain(HELD_SET_ASIDE_FILE)
      settlePendingHeldEvents(s.store.database, path, { graceMs: 0, land })
      expect(raw(`hol`, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(2)
    } finally { await s.close() }
  })

  it('a set-aside failure names what it leaves unsettled: an Agent-tool subagent "live" until its session next starts, a workflow subagent "not yet ended" until its workflow\'s end', async () => {
    const s = await open('kinds')
    const path = dbOf('kinds')
    try {
      registerSelf(s.store.database as never, 's1', MAIN, 1)
      // An Agent-tool subagent; a workflow subagent of a named type, known
      // as one by its lane; a default workflow subagent, by its type alone.
      registerSubagent(s.store.database as never, 's1', 'agent-tool', 'Explore', MAIN, 2)
      registerSubagent(s.store.database as never, 's1', 'wf-named', 'reviewer', MAIN, 2)
      joinWorkflowRun(s.store.database as never, 's1', 'wf-named', 'r1', 'start', 1)
      const cases = [['agent-tool', 'Explore'], ['wf-named', 'reviewer'], ['wf-default', 'workflow-subagent']] as const
      for (const [i, [agent, type]] of cases.entries()) {
        expect(pendHeldEvent(path, { kind: 'stop-failure', sessionId: 's1', agentId: agent, agentType: type, payload: '{}', receivedAt: 100 + i, ledgerId: `fail-${agent}` })).toBe('whole')
      }
      const land = (): boolean => { throw new Error('refused for the test') }
      for (let tick = 1; tick <= HELD_LAND_ATTEMPTS * cases.length; tick++) settlePendingHeldEvents(s.store.database, path, { graceMs: 0, land })
      const lost = new Map(claimHookGaps(path, { graceMs: 0 }).gaps.map((g) => [g.agentId, g.lost]))
      expect(lost.get('agent-tool')).toContain(' The subagent it names (agent agent-tool) reads as live until its session next starts.')
      for (const agent of ['wf-named', 'wf-default']) {
        expect(lost.get(agent)).toContain(` The workflow subagent it names (agent ${agent}) reads as not yet ended until its workflow's end settles it.`)
        expect(lost.get(agent)).not.toMatch(/\blive\b|until its session next starts/)
      }
    } finally { await s.close() }
  })

  it('land then pend: an event the hook landed and then pended again, under the ledger id it made first, lands and acts once', async () => {
    const s = await open('twice')
    const path = dbOf('twice')
    try {
      const e = { kind: 'stop-failure', sessionId: 's1', payload: '{"error":"model_not_found"}', receivedAt: 100, ledgerId: newHeldLedgerId(100) }
      expect(s.landHeldEvent(e)).toBe(true)
      expect(pendHeldEvent(path, e)).toBe('whole')
      expect(settlePendingHeldEvents(s.store.database, path, { graceMs: 0, land: (x) => s.landHeldEvent(x) })).toBe(1)
      expect(readPendingLines(path)).toEqual([])
    } finally { await s.close() }
    expect(raw(`twice`, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(1)
    expect(raw(`twice`, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'turn-failed'")).toHaveLength(1)
  })
})

describe('a failed turn lands in the lane of the agent whose turn it was (T4)', () => {
  it('a ticket-door worker\'s session: the worker\'s lane, never main\'s; a session no hook registered: the unknown lane; a registered self: main', async () => {
    const s = await open('turns')
    try {
      await s.registerWorker({ sessionId: 'w1', door: 'library', ticket: { parent: { id: 's1' }, run: 'r1', key: 'k', role: 'reviewer' }, process: { pid: process.pid, start: null, host: hostname() } })
      registerSelf(s.store.database as never, 's1', MAIN, 90)
      for (const [session, id] of [['w1', 'l-w'], ['nobody', 'l-n'], ['s1', 'l-s']] as const) {
        s.landHeldEvent({ kind: 'stop-failure', sessionId: session, payload: '{"error":"model_not_found"}', receivedAt: 100, ledgerId: id })
      }
    } finally { await s.close() }
    const rows = raw<{ m: string; session_key: string }>('turns', "SELECT metadata_json AS m, session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'turn-failed' ORDER BY session_key")
    const db = new DatabaseSync(dbOf('turns'), { readOnly: true })
    try {
      const lanes = rows.map((r) => {
        const meta = JSON.parse(r.m) as Record<string, unknown>
        return [r.session_key, laneOfRow(meta, placementsOf(db as never, [r.session_key]).get(r.session_key) ?? null)]
      })
      expect(lanes).toEqual([['nobody', UNKNOWN_LANE], ['s1', MAIN_LANE], ['w1', 'reviewer']])
    } finally { db.close() }
  })
})

describe('a merged or restored launch keeps the /clear carrier of its source, never the destination\'s mark (D969), and the moment of the newest list that applied to it (D913)', () => {
  const marked = (s: FlatStore): void => {
    registerSelf(s.store.database as never, 'S1', MAIN, 1)
    s.store.database.prepare("UPDATE session_registry SET carried_by = 'DST2' WHERE session_id = 'S1' AND agent_id = ''").run()
  }
  const mergeTwo = async (name: string, carrierHeld: boolean): Promise<unknown> => {
    const { mergeHeldEvents } = await import('../src/persistence/held-events.js')
    const src = await open(`${name}-src`)
    try {
      for (const [task, carried, seen] of [['m_own', null, 7], ['m_car', 'SRC2', null]] as const) {
        src.store.database.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at, carried_by, list_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(task, `run-${task}`, 'S1', 5, carried, seen)
      }
    } finally { await src.close() }
    const dst = await open(`${name}-dst`)
    try {
      marked(dst)
      if (carrierHeld) registerSelf(dst.store.database as never, 'SRC2', MAIN, 1)
      const db = dst.store.database
      db.prepare('ATTACH DATABASE ? AS src').run(dbOf(`${name}-src`))
      try { expect(mergeHeldEvents(db as never, 'src', `${name}-src`, dbOf(`${name}-src`)).launches).toBe(2) } finally { db.prepare('DETACH DATABASE src').run() }
    } finally { await dst.close() }
    return raw(`${name}-dst`, 'SELECT task_id, carried_by, list_seen_at FROM workflow_launches ORDER BY task_id')
  }
  it('a merge copies each launch\'s carrier as its source had it, where the destination holds the carrier\'s own session', async () => {
    expect(await mergeTwo('m1', true)).toEqual([{ task_id: 'm_car', carried_by: 'SRC2', list_seen_at: null }, { task_id: 'm_own', carried_by: null, list_seen_at: 7 }])
  })
  it('a merged launch whose carrier\'s session is absent from the destination is its own session\'s again (NULL)', async () => {
    expect(await mergeTwo('m2', false)).toEqual([{ task_id: 'm_car', carried_by: null, list_seen_at: null }, { task_id: 'm_own', carried_by: null, list_seen_at: 7 }])
  })
  const restoreTwo = async (name: string, carrierHeld: boolean): Promise<unknown> => {
    const { restoreArchivedHeldRows } = await import('../src/persistence/held-events.js')
    const s = await open(name)
    try {
      marked(s)
      if (carrierHeld) registerSelf(s.store.database as never, 'SRC2', MAIN, 1)
      await prose(s, 'S1', 100)
      const r = restoreArchivedHeldRows(s.store.database as never, [], [
        { task_id: 'r_own', run: 'run-r_own', session_id: 'S1', launched_at: 5, carried_by: null, list_seen_at: 7 },
        { task_id: 'r_car', run: 'run-r_car', session_id: 'S1', launched_at: 5, carried_by: 'SRC2' },
      ])
      expect(r.launches).toBe(2)
    } finally { await s.close() }
    return raw(name, 'SELECT task_id, carried_by, list_seen_at FROM workflow_launches ORDER BY task_id')
  }
  it('a restore from an archive keeps the carrier the archive recorded, where the store holds the carrier\'s own session', async () => {
    expect(await restoreTwo('r1-dst', true)).toEqual([{ task_id: 'r_car', carried_by: 'SRC2', list_seen_at: null }, { task_id: 'r_own', carried_by: null, list_seen_at: 7 }])
  })
  it('a restored launch whose carrier\'s session is absent from the store is NULL', async () => {
    expect(await restoreTwo('r2-dst', false)).toEqual([{ task_id: 'r_car', carried_by: null, list_seen_at: null }, { task_id: 'r_own', carried_by: null, list_seen_at: 7 }])
  })
})
