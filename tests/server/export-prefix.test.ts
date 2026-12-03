/**
 * D1750 (amending D1712 item 1): an entry or a session asked for by the first
 * characters of its id, through `treecontext_export` alone. The rule (the
 * characters, the minimum, exact first, the tree), the reply's shape (one, many,
 * none), what a read records (reliance, referencedBy) and the plan of the lookup.
 * The charter scenarios (journal-recall, journal-workflow-continuity and
 * journal-workers) bind the same through the recorded sessions and the stores
 * the hooks write; this file holds the edges.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { createServer } from '../../src/server/server.js'
import { isPrefixCandidate, NODE_PREFIX_SQL, PREFIX_CANDIDATES_MAX } from '../../src/id-prefix.js'

let tmpDir: string
let dbFile: string
beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'tc-prefix-')); dbFile = join(tmpDir, 'p.db') })
afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const parse = (res: any): any => JSON.parse(res.content[0].text)

async function harness(opts: { policy?: 'full' | 'read_only' } = {}) {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbFile)), ownsDatabase: true })
  const server = createServer(store, opts.policy ? { policy: opts.policy } : {})
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 't', version: '0' })
  await server.connect(st); await client.connect(ct)
  const raw = new DatabaseSync(dbFile)
  const exp = async (args: Record<string, unknown>) => parse(await client.callTool({ name: 'treecontext_export', arguments: args }))
  return {
    store, client, raw, exp,
    close: async () => { raw.close(); await client.close(); await server.close(); await store.close() },
  }
}

/** Renames a row's id as test setup (ids are random; the lookup under test only reads them). */
const rename = (raw: DatabaseSync, from: string, to: string): void => { raw.prepare('UPDATE nodes SET node_id = ? WHERE node_id = ?').run(to, from) }
const relied = (raw: DatabaseSync, id: string): number => (raw.prepare('SELECT relied_count AS n FROM nodes WHERE node_id = ?').get(id) as { n: number }).n

describe('which characters may be a prefix (W2, W3)', () => {
  it.each([
    ['abcdef12', true], ['abcdefg', false], ['0123-4567', true], ['0123-456', false], ['-0123-4567-', true],
    ['worker-abcdefgh', true], ['worker-abcdefg', false], ['worker-worker-abcd', true], ['xworker-abcdefg', true], ['worker-1234-567', false],
    ['01a1c284-1866', true], ['ABCDEF12', true],
    ['abcdef1*', false], ['abcdef1?', false], ['abcdef[1]2', false], ['abcdef12 ', false], ['abcdef_12', false], ['abcdéf12', false], ['abcdef12\n', false],
  ])('%j is %s', (given, ok) => { expect(isPrefixCandidate(given)).toBe(ok) })
})

describe('an entry by its first characters', () => {
  it('one match: the whole-id read with resolved_from, and the reliance and the referrer of a whole-id read', async () => {
    const h = await harness()
    const target = await h.store.insert('the valve archives first', {})
    await h.store.insert('so the archive step is tested first', { metadata: { refs: [target.nodeId] } })
    const byPrefix = await h.exp({ node_id: target.nodeId.slice(0, 8) })
    expect(byPrefix.resolved_from).toBe(target.nodeId.slice(0, 8))
    expect(byPrefix.nodes).toHaveLength(1)
    expect(byPrefix.nodes[0].nodeId).toBe(target.nodeId)
    expect(byPrefix.nodes[0].referencedBy.count).toBe(1)
    expect(relied(h.raw, target.nodeId)).toBe(1)
    const whole = await h.exp({ node_id: target.nodeId })
    expect(whole.resolved_from, 'a whole id adds no key').toBeUndefined()
    expect(whole.nodes[0].referencedBy).toEqual(byPrefix.nodes[0].referencedBy)
    expect(relied(h.raw, target.nodeId)).toBe(2)
    await h.close()
  })

  it('the fence and the whose label are those of the resolved entry (D1617, D1623)', async () => {
    const h = await harness()
    const side = await h.store.insert('what the client wrote by itself', { metadata: { kind: 'internal-summary', _writer: 'claude-code' } })
    const byPrefix = await h.exp({ node_id: side.nodeId.slice(0, 8) })
    const whole = await h.exp({ node_id: side.nodeId })
    const keys = (r: Record<string, unknown>): string[] => Object.keys(r).sort()
    expect(keys(byPrefix)).toEqual([...keys(whole), 'resolved_from'].sort())
    for (const k of Object.keys(whole)) if (k !== 'nodes') expect(byPrefix[k], k).toEqual(whole[k])
    expect(JSON.stringify(byPrefix.nodes[0].whose)).toBe(JSON.stringify(whole.nodes[0].whose))
    await h.close()
  })

  it('several match: nothing read and nothing counted, up to ten listed newest first, the rest counted in more', async () => {
    const h = await harness()
    const ids: string[] = []
    for (let i = 0; i < PREFIX_CANDIDATES_MAX + 2; i++) {
      const r = await h.store.insert(`an entry that shares a start, number ${i}`, {})
      rename(h.raw, r.nodeId, `aaaaaaaa${String(i).padStart(24, '0')}`)
      h.raw.prepare('UPDATE nodes SET created_at = ? WHERE node_id = ?').run(1_700_000_000 + i, `aaaaaaaa${String(i).padStart(24, '0')}`)
      ids.push(`aaaaaaaa${String(i).padStart(24, '0')}`)
    }
    const r = await h.exp({ node_id: 'aaaaaaaa' })
    expect(r).toMatchObject({ found: false, ambiguous: true, given: 'aaaaaaaa', more: 2 })
    expect(r.nodes).toBeUndefined()
    expect(r.candidates.map((c: { id: string }) => c.id)).toEqual(ids.slice(2).reverse())
    expect(r.message).toMatch(/12 entries start with "aaaaaaaa"/)
    for (const id of ids) expect(relied(h.raw, id)).toBe(0)
    await h.close()
  })

  it('a whole id that exists wins over a longer id it begins', async () => {
    const h = await harness()
    const a = await h.store.insert('the short one', {})
    const b = await h.store.insert('the long one', {})
    rename(h.raw, a.nodeId, 'bbbbbbbb')
    rename(h.raw, b.nodeId, 'bbbbbbbbcccccccc')
    const r = await h.exp({ node_id: 'bbbbbbbb' })
    expect(r.resolved_from).toBeUndefined()
    expect(r.nodes[0].content).toBe('the short one')
    await h.close()
  })

  it('too few characters, a glob character, another case: today\'s words, no guess', async () => {
    const h = await harness()
    const t = await h.store.insert('only entry', {})
    const id = t.nodeId.replace(/[a-f]/, 'a')
    rename(h.raw, t.nodeId, `abcdef0123456789${id.slice(16)}`)
    for (const given of ['abcdef0', 'abcdef01*', 'abcdef0?', 'abcdef01[2]', 'ABCDEF01']) {
      const res = await h.client.callTool({ name: 'treecontext_export', arguments: { node_id: given } }) as { isError?: boolean }
      expect(res.isError, given).toBe(true)
      expect(JSON.stringify(res), given).toMatch(/not found/)
    }
    expect((await h.exp({ node_id: 'abcdef01' })).resolved_from).toBe('abcdef01')
    await h.close()
  })

  it('stays inside the caller\'s tree: another namespace\'s entry is not matched', async () => {
    const h = await harness()
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbFile)), namespace: 'other-ns', ownsDatabase: true })
    const theirs = await other.insert('belongs to the other namespace', {})
    const res = await h.client.callTool({ name: 'treecontext_export', arguments: { node_id: theirs.nodeId.slice(0, 8) } }) as { isError?: boolean }
    expect(res.isError).toBe(true)
    await other.close()
    await h.close()
  })

  it('a read_only server resolves a prefix and records no reliance', async () => {
    const h = await harness({ policy: 'read_only' })
    const t = await h.store.insert('read, never counted', {})
    const r = await h.exp({ node_id: t.nodeId.slice(0, 8) })
    expect(r.resolved_from).toBe(t.nodeId.slice(0, 8))
    expect(relied(h.raw, t.nodeId)).toBe(0)
    await h.close()
  })

  it('supersedes and refs never take a prefix; a delete by one removes nothing', async () => {
    const h = await harness()
    const plan = await h.store.insert('a plan', { metadata: { next_session: true } })
    const res = await h.store.insert('a close-out', { supersedes: [plan.nodeId.slice(0, 8)] })
    expect(res.supersedeMisses).toEqual([{ nodeId: plan.nodeId.slice(0, 8), reason: 'not_found' }])
    const meta = (h.raw.prepare('SELECT metadata_json AS m FROM nodes WHERE node_id = ?').get(plan.nodeId) as { m: string }).m
    expect(JSON.parse(meta).next_session, 'the plan is still a resume pointer').toBe(true)
    await h.client.callTool({ name: 'treecontext_delete', arguments: { node_id: plan.nodeId.slice(0, 8) } })
    expect((h.raw.prepare('SELECT COUNT(*) AS n FROM nodes WHERE node_id = ?').get(plan.nodeId) as { n: number }).n).toBe(1)
    await h.close()
  })
})

describe('the plan of the lookup (W2: is it fast?)', () => {
  it('uses the primary key\'s range for the literal prefix, never a scan of the tree', async () => {
    const h = await harness()
    const plan = (sql: string): string => (h.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1, 'abcdef12*', 11) as Array<{ detail: string }>).map((r) => r.detail).join(' | ')
    expect(plan(NODE_PREFIX_SQL)).toMatch(/SEARCH nodes USING INDEX sqlite_autoindex_nodes_1 \(node_id>\? AND node_id<\?\)/)
    // Why `+tree_id`: without it, with no ANALYZE on a store, SQLite picks the tree's index.
    expect(plan(NODE_PREFIX_SQL.replace('+tree_id', 'tree_id'))).toMatch(/idx_nodes_tree_leaf/)
    await h.close()
  })
})

describe('a session by its first characters (W4)', () => {
  const at = Date.now() / 1000
  const self = (raw: DatabaseSync, id: string, ageSec: number): void => {
    raw.prepare("INSERT INTO session_registry (session_id, agent_id, started_at) VALUES (?, '', ?)").run(id, at - ageSec)
  }
  const worker = (raw: DatabaseSync, lane: string, client: string, ageSec: number): void => {
    raw.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, client_sessions) VALUES (?, 'worker', 'builder', ?, 'worker', ?)")
      .run(lane, at - ageSec, JSON.stringify([{ id: client, linked_by: 'session-start hook', at: at - ageSec }]))
  }

  it('self sessions and workers\' client sessions in one list, newest first; one match reads as the whole id', async () => {
    const h = await harness()
    self(h.raw, '01a1c284-1866-79b2-9421-e8380a841928', 300)
    self(h.raw, '01a1c284-b224-7d70-903a-4afeececd094', 200)
    worker(h.raw, 'worker-aaaa', '01a1c284-e515-71b1-a4c2-e45816d23d79', 100)
    const r = await h.exp({ session: '01a1c284' })
    expect(r).toMatchObject({ found: false, ambiguous: true, given: '01a1c284', more: 0 })
    expect(r.session_read).toBeUndefined()
    expect(r.candidates.map((c: { id: string; kind: string }) => [c.id, c.kind])).toEqual([
      ['01a1c284-e515-71b1-a4c2-e45816d23d79', 'worker'],
      ['01a1c284-b224-7d70-903a-4afeececd094', 'main'],
      ['01a1c284-1866-79b2-9421-e8380a841928', 'main'],
    ])
    const one = await h.exp({ session: '01a1c284-1' })
    expect(one.resolved_from).toBe('01a1c284-1')
    expect(one.session_read.session_id).toBe('01a1c284-1866-79b2-9421-e8380a841928')
    const w = await h.exp({ session: '01a1c284-e5' })
    expect(w.session_read).toMatchObject({ session_id: '01a1c284-e515-71b1-a4c2-e45816d23d79', state: 'worker' })
    await h.close()
  })

  it('a whole id that is registered wins; none and too few characters say what a missing session says today', async () => {
    const h = await harness()
    self(h.raw, 'abcdefgh', 10)
    self(h.raw, 'abcdefgh-and-a-longer-one', 5)
    const exact = await h.exp({ session: 'abcdefgh' })
    expect(exact.resolved_from).toBeUndefined()
    expect(exact.session_read.session_id).toBe('abcdefgh')
    for (const given of ['zzzzzzzz', 'abcdefg', 'abcdefg*']) {
      expect(await h.exp({ session: given }), given).toEqual({ session_id: given, found: false, message: 'No session of this id is registered in this store.' })
    }
    await h.close()
  })

  it('lists at most ten and counts the rest', async () => {
    const h = await harness()
    for (let i = 0; i < 13; i++) self(h.raw, `sess-aaaa-${String(i).padStart(2, '0')}`, 1000 - i)
    const r = await h.exp({ session: 'sess-aaaa' })
    expect(r.candidates).toHaveLength(10)
    expect(r.more).toBe(3)
    expect(r.candidates[0].id).toBe('sess-aaaa-12')
    await h.close()
  })
})
