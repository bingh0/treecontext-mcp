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
  HELD_EVENTS_TABLE, HELD_PENDING_FILE, insertHeldEvent, pendHeldEvent, pendingBytes, settlePendingHeldEvents, heldEventOfLine,
} from '../src/persistence/held-events.js'
import { heldEventContent } from '../src/hooks/held-event.js'
import { registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { joinWorkflowRun, workflowRunOfTask } from '../src/workflow-runs.js'
import { importToldMessage } from '../src/handoff.js'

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
    const lines = readFileSync(join(dirname(dbPath), HELD_PENDING_FILE), 'utf8').split('\n').filter(Boolean).map((l) => heldEventOfLine(l))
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
      expect(readdirSync(dirname(dbOf('settle'))).filter((f) => f.startsWith(HELD_PENDING_FILE))).toEqual([])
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
    const pendingBefore = readFileSync(join(dirname(dbOf('src')), HELD_PENDING_FILE), 'utf8')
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
    expect(readFileSync(join(dirname(dbOf('src')), HELD_PENDING_FILE), 'utf8')).toBe(pendingBefore)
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
  joinWorkflowRun(s.store.database as never, session, agent, run)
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
      expect(workflowRunOfTask(s.store.database as never, 't-unlisted-live')).toBe('run-t-unlisted-live')
    } finally { await s.close() }
    expect(raw<{ task_id: string }>('launches', 'SELECT task_id FROM workflow_launches ORDER BY task_id').map((r) => r.task_id))
      .toEqual(['t-running', 't-unlisted-fresh', 't-unlisted-live'])
    const files = readdirSync(archiveOf('launches'))
    const session = JSON.parse(readFileSync(join(archiveOf('launches'), files.find((f) => f.startsWith('old'))!), 'utf8')) as { workflow_launches: Array<Record<string, unknown>> }
    expect(session.workflow_launches.map((l) => l['task_id']).sort()).toEqual(['t-ended', 't-unlisted-old'])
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
