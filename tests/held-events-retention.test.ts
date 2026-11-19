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
const hold = (s: FlatStore, session: string, kind: string, payload: string, at: number): void =>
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
      // a held event of a session with no row in the tree is counted by none
      hold(s, 'nowhere', 'stop-failure', payload, 102)
      expect(s.status().retention!.storeBytes - before).toBe(Buffer.byteLength(payload))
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
    for (let i = 0; i < 40; i++) kept.push(pendHeldEvent(dbPath, event(i), bounds))
    expect(kept.slice(0, 3)).toEqual(['whole', 'whole', 'whole'])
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
    expect(log.some((l) => /Held client events: 2 copied from src's table and 1 from the events pending beside it/.test(l))).toBe(true)
    // a re-run copies none again
    // (today's backups, taken by the first run, satisfy the second)
    const again = await merge(false)
    expect(again.status).toBe('merged')
    expect(raw('dst', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(3)
    // the source as it was: its table and its pending ledger
    expect(raw('src', `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(2)
    expect(readFileSync(join(dirname(dbOf('src')), HELD_PENDING_FILE), 'utf8')).toBe(pendingBefore)
    expect(existsSync(dbOf('src'))).toBe(true)
  })
})
