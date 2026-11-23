/**
 * D928 (amending D265) — every write transaction checks the live schema
 * version INSIDE the transaction after holding the write lock, closing the
 * upgrade window in both the drain (#4) and the MCP tool server (#8).
 *
 * Reads keep the cached check (SCHEMA_CHECK_TTL_MS).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore } from '../../src/flat-store.js'
import { IngestionLoop } from '../../src/server/ingestion.js'
import { createServer } from '../../src/server/server.js'
import { openNodeSqlite, setPragma } from '../../src/persistence/node-sqlite.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { newerSchemaLine } from '../../src/persistence/migrations.js'
import { LeaseClient, DRAIN_LEASE_TTL_SECS } from '../../src/persistence/leases.js'
import { registerSelf } from '../../src/persistence/session-registry.js'
import { decodeContent } from '../../src/persistence/content-codec.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

const NEXT_VERSION = maxSupportedVersion + 1
const RESTART_LINE = newerSchemaLine(NEXT_VERSION, maxSupportedVersion)
const textOf = (r: unknown): string => (r as { content: Array<{ text: string }> }).content[0]!.text

function tempStorePath(prefix: string): { dir: string; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, dbPath: join(dir, 'treecontext.db') }
}

function raiseSchemaVersion(dbPath: string, version = NEXT_VERSION): void {
  const raw = new DatabaseSync(dbPath)
  try {
    setPragma(raw, `user_version = ${version}`)
  } finally {
    raw.close()
  }
}

function queryRaw<T>(dbPath: string, sql: string, ...params: unknown[]): T[] {
  const raw = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return raw.prepare(sql).all(...(params as never[])) as T[]
  } finally {
    raw.close()
  }
}

describe('D928: in-transaction schema check closes the upgrade window', () => {
  it('drain (#4): an upgrade after the tick\'s lock-free check leaves the staged row unclaimed for the newer build', async () => {
    const { dbPath } = tempStorePath('tc-guard-drain-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    cleanups.push(() => store.close())

    const prompt = 'staged prompt that must wait for the newer build'
    store.store.insertStaging({
      sessionId: 'S1', role: 'user', content: prompt, timestamp: 1700000001,
    })

    const leases = new LeaseClient(store.store.database, { pid: process.pid, host: hostname(), label: 'stale' })
    const loop = new IngestionLoop(store, {
      batchSize: 20,
      drainLease: { client: leases, ttlSecs: DRAIN_LEASE_TTL_SECS },
    })
    cleanups.push(() => loop.stop())

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanups.push(() => errSpy.mockRestore())

    // Simulate the race: the tick's lock-free schema check returns the old
    // version, and a second connection commits the upgrade right after.
    const origLive = store.store.liveSchemaVersion.bind(store.store)
    let raised = false
    store.store.liveSchemaVersion = () => {
      const prior = origLive()
      if (!raised) {
        raised = true
        raiseSchemaVersion(dbPath)
      }
      return prior
    }

    const ingested = await loop.ingestBatch()
    expect(ingested).toBe(0)

    // No row was inserted into nodes; the staged row stays untouched for the newer build.
    expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')).toEqual([{ n: 0 }])
    expect(queryRaw<{ processed: number; claimed_by: string | null; attempts: number }>(
      dbPath, 'SELECT processed, claimed_by, attempts FROM staging',
    )).toEqual([{ processed: 0, claimed_by: null, attempts: 0 }])
    // The stale drain released its lease and stopped.
    expect(queryRaw(dbPath, "SELECT role FROM leases WHERE role = 'drain'")).toEqual([])
    expect(await loop.ingestBatch()).toBe(0)

    // A newer build drains the staged row cleanly.
    const newer = await FlatStore.open({
      database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true,
      schemaCeiling: NEXT_VERSION,
    })
    cleanups.push(() => newer.close())
    const newerLoop = new IngestionLoop(newer, { batchSize: 20, schemaCeiling: NEXT_VERSION })
    cleanups.push(() => newerLoop.stop())
    expect(await newerLoop.ingestBatch()).toBe(1)
    const nodes = queryRaw<{ content: Buffer | string; insert_generation: number | null }>(
      dbPath, 'SELECT content, insert_generation FROM nodes',
    )
    expect(nodes).toHaveLength(1)
    expect(decodeContent(nodes[0]!.content)).toBe(prompt)
    expect(nodes[0]!.insert_generation).not.toBeNull()
  })

  it('drain (#4): an upgrade mid-batch stops before the next row without bumping attempts or writing a gap', async () => {
    const { dbPath } = tempStorePath('tc-guard-drain-mid-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    cleanups.push(() => store.close())

    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'first prompt before upgrade', timestamp: 1700000001 })
    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'second prompt after upgrade', timestamp: 1700000002 })

    const leases = new LeaseClient(store.store.database, { pid: process.pid, host: hostname(), label: 'stale-mid' })
    const loop = new IngestionLoop(store, {
      batchSize: 10,
      drainLease: { client: leases, ttlSecs: DRAIN_LEASE_TTL_SECS },
    })
    cleanups.push(() => loop.stop())

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanups.push(() => errSpy.mockRestore())

    const origInsert = store.insert.bind(store)
    let calls = 0
    store.insert = async (content, opts) => {
      calls++
      if (calls === 2) raiseSchemaVersion(dbPath)
      return origInsert(content, opts)
    }

    await loop.ingestBatch()

    // Only the first row landed; the second was refused without poisoning staging or writing a capture gap.
    const landed = queryRaw<{ content: Buffer | string }>(dbPath, 'SELECT content FROM nodes')
      .map((r) => decodeContent(r.content))
    expect(landed).toEqual(['first prompt before upgrade'])
    const secondStaging = queryRaw<{ processed: number; claimed_by: string | null; attempts: number }>(
      dbPath, "SELECT processed, claimed_by, attempts FROM staging WHERE content = 'second prompt after upgrade'",
    )
    expect(secondStaging).toEqual([{ processed: 0, claimed_by: null, attempts: 0 }])
    expect(queryRaw(dbPath, "SELECT role FROM leases WHERE role = 'drain'")).toEqual([])

    // A newer build drains the remaining row cleanly (and deduplicates the first if still unprocessed).
    const newer = await FlatStore.open({
      database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true,
      schemaCeiling: NEXT_VERSION,
    })
    cleanups.push(() => newer.close())
    const newerLoop = new IngestionLoop(newer, { batchSize: 10, schemaCeiling: NEXT_VERSION })
    cleanups.push(() => newerLoop.stop())
    await newerLoop.ingestBatch()
    const allNodes = queryRaw<{ content: Buffer | string }>(dbPath, 'SELECT content FROM nodes ORDER BY rowid')
      .map((r) => decodeContent(r.content))
    expect(allNodes).toEqual(['first prompt before upgrade', 'second prompt after upgrade'])
  })

  it('tool server (#8): every write tool within a freshly-primed 5-second cache window returns the restart answer and writes nothing', async () => {
    const writeCalls: Array<[string, Record<string, unknown>]> = [
      ['treecontext_insert', { content: 'Independent reviewers both recorded this decision' }],
      ['treecontext_insert', { content: 'brand new note after upgrade' }],
      ['treecontext_insert', { content: 'checkpoint state', metadata: { kind: 'checkpoint', run: 'r1', key: 'k1' } }],
      ['treecontext_insert', { content: 'opening run', metadata: { kind: 'run-open', run: 'r1' } }],
      ['treecontext_insert', { content: 'closing run', metadata: { kind: 'run-close', run: 'r-open', reason: 'done' } }],
      ['treecontext_delete', { node_id: '__EXISTING__' }],
      ['treecontext_clear', {}],
      ['treecontext_import', { data: JSON.stringify({ nodes: [{ content: 'imported after upgrade' }] }), label: 'stale-import.json' }],
      ['treecontext_merge_from_agent', { source_namespace: 'other', label: 'stale-merge' }],
    ]

    for (const [name, rawArgs] of writeCalls) {
      const { dir, dbPath } = tempStorePath('tc-guard-mcp-')
      const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
      const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, namespace: 'other' })
      registerSelf(store.store.database, 'S1', {
        worktree: null, branch: 'main', cwd: dir, toplevel: dir, commonDir: join(dir, '.git'),
      }, 10)
      const sharedText = 'Independent reviewers both recorded this decision'
      const existing = await store.insert(sharedText, {
        metadata: { _cc_session_id: 'S1', _writer: 'agent:reviewer', _writer_agent_id: 'reviewer-1', _writer_src: 'echo' },
      })
      await store.openRun({ run: 'r-open', by: 'main' })
      await other.insert('note from other namespace')

      const server = createServer(store, { projectDir: dir, ccSessionId: 'S1' })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'guard-test', version: '1' })
      await server.connect(st)
      await client.connect(ct)

      try {
        // Prime this server's own 5-second schema cache with status.
        const statusBefore = await client.callTool({ name: 'treecontext_status', arguments: {} })
        expect(statusBefore.isError, `${name} status`).toBeFalsy()

        const countBefore = queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')[0]!.n
        raiseSchemaVersion(dbPath)

        // Immediately (within SCHEMA_CHECK_TTL_MS), call this write tool.
        const args = rawArgs['node_id'] === '__EXISTING__' ? { node_id: existing.nodeId } : rawArgs
        const res = await client.callTool({ name, arguments: args })
        expect(res.isError, `${name} should error`).toBe(true)
        expect(textOf(res), `${name} reply`).toBe(RESTART_LINE)

        // Nothing was written, folded, deleted, cleared, imported or merged.
        expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')[0]!.n, `${name} row count`).toBe(countBefore)
        expect(queryRaw<{ node_id: string }>(dbPath, 'SELECT node_id FROM nodes WHERE node_id = ?', existing.nodeId))
          .toEqual([{ node_id: existing.nodeId }])
      } finally {
        await client.close()
        await server.close()
        await other.close()
        await store.close()
      }
    }
  })

  it('tool server: reads keep the cached check within the 5-second window', async () => {
    const { dir, dbPath } = tempStorePath('tc-guard-read-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    cleanups.push(() => store.close())
    await store.insert('existing searchable note')

    const server = createServer(store, { projectDir: dir })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'guard-read', version: '1' })
    await server.connect(st)
    await client.connect(ct)
    cleanups.push(async () => { await client.close(); await server.close() })

    expect((await client.callTool({ name: 'treecontext_status', arguments: {} })).isError).toBeFalsy()
    raiseSchemaVersion(dbPath)
    // Reads within the cache window still serve from cache (D265 / D928).
    const statusWithin = await client.callTool({ name: 'treecontext_status', arguments: {} })
    expect(statusWithin.isError).toBeFalsy()
    const queryWithin = await client.callTool({ name: 'treecontext_query', arguments: { query: 'searchable' } })
    expect(queryWithin.isError).toBeFalsy()
  })

  it('retention sweep on an upgraded store writes and deletes nothing', async () => {
    const { dir, dbPath } = tempStorePath('tc-guard-retention-')
    const store = await FlatStore.open({
      database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true,
      archiveDir: join(dir, 'archive'), maxSessions: 1, maxAutoEntries: 1,
    })
    cleanups.push(() => store.close())

    await store.insert('old session capture', { createdAt: 1000, metadata: { source: 'auto-capture', session_id: 'old-s' } })
    await store.insert('new session capture', { createdAt: 2000, metadata: { source: 'auto-capture', session_id: 'new-s' } })
    expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')[0]!.n).toBe(2)

    raiseSchemaVersion(dbPath)
    const swept = store.retentionSweep()
    expect(swept).toEqual({ evicted: 0, demoted: 0 })
    expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')[0]!.n).toBe(2)
  })

  it('ordinary case unchanged: drain and tool writes behave identically when no upgrade happens', async () => {
    const { dir, dbPath } = tempStorePath('tc-guard-normal-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, namespace: 'other' })
    cleanups.push(() => other.close())
    cleanups.push(() => store.close())
    await other.insert('mergeable note')

    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'ordinary staged prompt', timestamp: 1700000010 })
    const loop = new IngestionLoop(store, { batchSize: 10 })
    cleanups.push(() => loop.stop())
    expect(await loop.ingestBatch()).toBe(1)

    const server = createServer(store, { projectDir: dir })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'guard-normal', version: '1' })
    await server.connect(st)
    await client.connect(ct)
    cleanups.push(async () => { await client.close(); await server.close() })

    const ins = await client.callTool({ name: 'treecontext_insert', arguments: { content: 'ordinary manual note' } })
    expect(ins.isError).toBeFalsy()
    const insertedId = (JSON.parse(textOf(ins)) as { node_id: string }).node_id
    expect(insertedId).toBeTruthy()

    const runOpen = await client.callTool({ name: 'treecontext_insert', arguments: { content: 'open normal run', metadata: { kind: 'run-open', run: 'r-ok' } } })
    expect(runOpen.isError).toBeFalsy()

    const ckpt = await client.callTool({ name: 'treecontext_insert', arguments: { content: 'checkpoint 1', metadata: { kind: 'checkpoint', run: 'r-ok', key: 'k-ok' } } })
    expect(ckpt.isError).toBeFalsy()

    const imp = await client.callTool({ name: 'treecontext_import', arguments: { data: JSON.stringify({ nodes: [{ content: 'ordinary import' }] }), label: 'ok-import.json' } })
    expect(imp.isError).toBeFalsy()

    const merged = await client.callTool({ name: 'treecontext_merge_from_agent', arguments: { source_namespace: 'other', label: 'ok-merge' } })
    expect(merged.isError).toBeFalsy()

    const del = await client.callTool({ name: 'treecontext_delete', arguments: { node_id: insertedId } })
    expect(del.isError).toBeFalsy()

    const clr = await client.callTool({ name: 'treecontext_clear', arguments: {} })
    expect(clr.isError).toBeFalsy()
    expect(queryRaw<{ n: number }>(dbPath, "SELECT COUNT(*) AS n FROM nodes n JOIN trees t USING(tree_id) WHERE t.namespace = 'project'")[0]!.n).toBe(0)
  })
})
