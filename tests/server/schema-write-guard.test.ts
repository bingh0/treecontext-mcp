/**
 * D928 (amending D265) — every write transaction checks the live schema
 * version INSIDE the transaction after holding the write lock, closing the
 * upgrade window in both the drain (#4) and the MCP tool server (#8).
 *
 * Reads keep the cached check (SCHEMA_CHECK_TTL_MS).
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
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
import { SchemaVersionError, newerSchemaLine as errorsNewerSchemaLine } from '../../src/errors/index.js'
import { climbTo44 } from '../helpers/store-at-44.js'
import { claimHookGaps, ledgerPaths } from '../../src/hooks/gap-ledger.js'
import {
  DOOR_EVENT_KIND, HELD_LAND_ATTEMPTS, HELD_SET_ASIDE_FILE, addToReplayReport, countCutEvent, insertHeldEvent, pendHeldEvent,
  readPendingLines, settleCutGaps, settlePendingEvents, settlePendingHeldEvents, takeReplayReport, type HeldEvent,
} from '../../src/persistence/held-events.js'
import { DoorReplayer } from '../../src/hooks/door-replay.js'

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

/** The raw handle's schema read watched, as in the race row above: when
 *  armed, the next read of `user_version` first tries an upgrade on a
 *  second connection that does not wait. Installed before the handle's
 *  first check, which prepares (and keeps) that read. */
function watchSchemaRead(raw: DatabaseSync, dbPath: string): { arm: () => void; tried: Array<'raised' | 'refused'> } {
  const prepare = raw.prepare.bind(raw)
  let armed = false
  const tried: Array<'raised' | 'refused'> = []
  raw.prepare = ((sql: string) => {
    const stmt = prepare(sql)
    if (sql !== 'PRAGMA user_version') return stmt
    const get = stmt.get.bind(stmt)
    stmt.get = ((...args: never[]) => {
      if (armed) {
        armed = false
        const other = new DatabaseSync(dbPath, { timeout: 0 })
        try { setPragma(other, `user_version = ${NEXT_VERSION}`); tried.push('raised') } catch { tried.push('refused') } finally { other.close() }
      }
      return get(...args)
    }) as typeof stmt.get
    return stmt
  }) as typeof raw.prepare
  return { arm: () => { armed = true }, tried }
}

describe('D928: in-transaction schema check closes the upgrade window', () => {
  it('the restart line is defined once: the migrations\' newerSchemaLine is the errors\' own, so the refusal and the tool reply cannot drift apart', () => {
    expect(newerSchemaLine).toBe(errorsNewerSchemaLine)
  })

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
        // The refusal refreshed the cache: a read inside the same window
        // now answers the restart line too.
        const readAfter = await client.callTool({ name: 'treecontext_status', arguments: {} })
        expect(textOf(readAfter), `${name} read after`).toBe(RESTART_LINE)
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

  it('the check runs after BEGIN IMMEDIATE holds the lock: an upgrade tried at the moment of the check waits for the write, never slips under it', async () => {
    const { dbPath } = tempStorePath('tc-guard-race-')
    // The connection's own handle, its schema read watched: at the check an
    // upgrade is tried on a second connection that does not wait. Held
    // under BEGIN IMMEDIATE, the lock refuses it; read before the BEGIN, it
    // commits, and the write would then go in under the newer schema.
    const raw = new DatabaseSync(dbPath)
    const prepare = raw.prepare.bind(raw)
    let armed = false
    const tried: Array<'raised' | 'refused'> = []
    raw.prepare = ((sql: string) => {
      const stmt = prepare(sql)
      if (sql !== 'PRAGMA user_version') return stmt
      const get = stmt.get.bind(stmt)
      stmt.get = ((...args: never[]) => {
        if (armed) {
          armed = false
          const other = new DatabaseSync(dbPath, { timeout: 0 })
          try { setPragma(other, `user_version = ${NEXT_VERSION}`); tried.push('raised') } catch { tried.push('refused') } finally { other.close() }
        }
        return get(...args)
      }) as typeof stmt.get
      return stmt
    }) as typeof raw.prepare
    const store = await FlatStore.open({ database: openNodeSqlite(raw), ownsDatabase: true })
    cleanups.push(() => store.close())

    armed = true
    await store.insert('written before the upgrade')
    expect(tried).toEqual(['refused'])
    expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM nodes')).toEqual([{ n: 1 }])

    // The same through an autocommit write on the connection (D928: a
    // write statement outside a transaction is its own checked one).
    armed = true
    store.store.database.prepare("INSERT INTO store_config (key, value) VALUES ('race-probe', '1')").run()
    expect(tried).toEqual(['refused', 'refused'])
    // The upgrade, once the write is done, is refused its next write.
    raiseSchemaVersion(dbPath)
    expect(() => store.store.database.prepare("INSERT INTO store_config (key, value) VALUES ('after', '1')").run()).toThrow(SchemaVersionError)
    expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'after'")).toEqual([])
    // A write by `exec` outside a transaction is checked the same way.
    expect(() => store.store.database.exec("INSERT INTO store_config (key, value) VALUES ('after-exec', '1')")).toThrow(SchemaVersionError)
    expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'after-exec'")).toEqual([])
    // A staged row is the hooks' write and is kept at any schema (D265).
    store.store.insertStaging({ sessionId: 'S9', role: 'user', content: 'staged on the newer store', timestamp: 1700000009 })
    expect(queryRaw(dbPath, "SELECT content FROM staging WHERE session_id = 'S9'")).toEqual([{ content: 'staged on the newer store' }])
  })

  it('drain: an upgrade between the tick\'s check and its claim leaves the batch unclaimed: no row is handed to the old build', async () => {
    const { dbPath } = tempStorePath('tc-guard-claim-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    cleanups.push(() => store.close())
    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'a prompt the claim must not take', timestamp: 1700000001 })
    const loop = new IngestionLoop(store, { batchSize: 20 })
    cleanups.push(() => loop.stop())
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanups.push(() => errSpy.mockRestore())

    // The claim's own lock-free probe sees the row; the upgrade commits
    // right after it, before the claiming UPDATE.
    const real = store.store.database.prepare('SELECT 1 FROM staging WHERE processed = 0 AND (claimed_by IS NULL OR claimed_at < ?) LIMIT 1')
    ;(store.store as unknown as { sClaimProbe: unknown }).sClaimProbe = {
      get: (...a: unknown[]) => { const out = real.get(...a); raiseSchemaVersion(dbPath); return out },
    }
    let inserts = 0
    const insert = store.insert.bind(store)
    store.insert = async (content, opts) => { inserts++; return insert(content, opts) }
    const released: number[] = []
    const release = store.store.releaseStagingClaims.bind(store.store)
    store.store.releaseStagingClaims = (c) => { const n = release(c); released.push(n); return n }

    expect(await loop.ingestBatch()).toBe(0)
    expect(inserts).toBe(0)
    // Nothing was claimed, so stepping aside had nothing to let go.
    expect(released.every((n) => n === 0)).toBe(true)
    expect(queryRaw(dbPath, 'SELECT processed, claimed_by, claimed_at, attempts FROM staging'))
      .toEqual([{ processed: 0, claimed_by: null, claimed_at: null, attempts: 0 }])
    expect(await loop.ingestBatch()).toBe(0)
  })

  it('sweep: an upgrade after the sweep\'s check purges nothing, and the server steps aside', async () => {
    const { dbPath } = tempStorePath('tc-guard-purge-')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    cleanups.push(() => store.close())
    const old = Date.now() / 1000 - 3 * 86400
    store.store.database.prepare(
      'INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES (?, ?, ?, ?, 3, 1, ?)',
    ).run('S1', 'user', 'an old processed row', old, old)
    const loop = new IngestionLoop(store, { batchSize: 20 })
    cleanups.push(() => loop.stop())
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanups.push(() => errSpy.mockRestore())

    const origLive = store.store.liveSchemaVersion.bind(store.store)
    let raised = false
    store.store.liveSchemaVersion = () => {
      const prior = origLive()
      if (!raised) { raised = true; raiseSchemaVersion(dbPath) }
      return prior
    }
    expect(await loop.runSweep()).toBe(0)
    expect(queryRaw(dbPath, 'SELECT content FROM staging')).toEqual([{ content: 'an old processed row' }])
    // Stepped aside: the drain no longer ticks.
    expect(await loop.ingestBatch()).toBe(0)
    expect(raised).toBe(true)
  })

  describe('the events waiting beside the store (a and b of the review of D928)', () => {
    const FAILURE = { session_id: 'S1', hook_event_name: 'StopFailure', error: 'rate_limit' }

    /** A store at this build's schema, its connection checked as the
     *  server's open checks it, and a second one that upgrades it. */
    function checkedStore(prefix: string): { dbPath: string; raw: DatabaseSync; db: ReturnType<typeof openNodeSqlite> } {
      const { dbPath } = tempStorePath(prefix)
      climbTo44(dbPath, maxSupportedVersion)
      const raw = new DatabaseSync(dbPath)
      const db = openNodeSqlite(raw)
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      return { dbPath, raw, db }
    }

    it('(a) a held event the newer store refuses spends none of its attempts, however many ticks meet it, and the tick stops', async () => {
      const { dbPath, db } = checkedStore('tc-guard-held-')
      expect(pendHeldEvent(dbPath, { kind: 'stop-failure', sessionId: 'S1', receivedAt: 100, payload: JSON.stringify(FAILURE), ledgerId: 'L1' })).toBe('whole')
      raiseSchemaVersion(dbPath)
      const land = (e: HeldEvent): boolean => db.transaction(() => insertHeldEvent(db, e))
      for (let n = 0; n < HELD_LAND_ATTEMPTS + 1; n++) {
        await expect(settlePendingEvents(db, dbPath, { graceMs: 0, now: Date.now() + n * 10_000, land, replay: async () => false })).rejects.toThrow(SchemaVersionError)
        expect(() => settlePendingHeldEvents(db, dbPath, { graceMs: 0, land })).toThrow(SchemaVersionError)
      }
      const lines = readPendingLines(dbPath).map((l) => JSON.parse(l) as HeldEvent)
      expect(lines.map((l) => [l.ledgerId, l.attempts ?? 0])).toEqual([['L1', 0]])
      expect(ledgerPaths(dbPath, HELD_SET_ASIDE_FILE).some((p) => existsSync(p))).toBe(false)
      expect(queryRaw(dbPath, 'SELECT ledger_id FROM held_events')).toEqual([])
    })

    it('(a) the drain meeting a held event on a store upgraded after its check steps aside with the event as it was', async () => {
      const { dbPath } = tempStorePath('tc-guard-held-drain-')
      const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
      cleanups.push(() => store.close())
      expect(pendHeldEvent(dbPath, { kind: 'stop-failure', sessionId: 'S1', receivedAt: 100, payload: JSON.stringify(FAILURE), ledgerId: 'L2' })).toBe('whole')
      const loop = new IngestionLoop(store, { batchSize: 20, storePath: dbPath, hookGapGraceMs: 0 })
      cleanups.push(() => loop.stop())
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      cleanups.push(() => errSpy.mockRestore())
      const origLive = store.store.liveSchemaVersion.bind(store.store)
      let raised = false
      store.store.liveSchemaVersion = () => {
        const prior = origLive()
        if (!raised) { raised = true; raiseSchemaVersion(dbPath) }
        return prior
      }
      expect(await loop.ingestBatch()).toBe(0)
      expect(raised).toBe(true)
      expect(readPendingLines(dbPath).map((l) => (JSON.parse(l) as HeldEvent).attempts ?? 0)).toEqual([0])
      expect(queryRaw(dbPath, 'SELECT ledger_id FROM held_events')).toEqual([])
    })

    it('(b) a waiting event\'s replay, its own transaction on the raw handle, writes nothing on a store upgraded before its BEGIN', async () => {
      const { dbPath, raw } = checkedStore('tc-guard-replay-')
      const replayer = new DoorReplayer(raw, dbPath)
      cleanups.push(() => replayer.close())
      const prompt = { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'a prompt that waited through the upgrade', prompt_id: 'p1' }
      const held: HeldEvent = {
        kind: DOOR_EVENT_KIND, sessionId: 'S1', payload: JSON.stringify(prompt), cut: null, receivedAt: 1, ledgerId: 'door-1',
        door: { hook: 'user-prompt-submit', shape: 'whole', namespace: null, client: 'claude-code', schema: 37 },
      }
      // The ordinary case first: an earlier event replayed at this build's
      // schema lands (and opens the replay's journal, so the refusal below
      // is the replay transaction's own, not its journal's open).
      const earlier: HeldEvent = { ...held, ledgerId: 'door-0', payload: JSON.stringify({ ...prompt, prompt_id: 'p0' }) }
      expect(await replayer.replay(earlier)).toBe(true)
      expect(queryRaw(dbPath, 'SELECT ledger_id FROM held_events')).toEqual([{ ledger_id: 'door-0' }])
      const staged = queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM staging')[0]!.n
      raiseSchemaVersion(dbPath)
      await expect(replayer.replay(held)).rejects.toThrow(SchemaVersionError)
      expect(queryRaw<{ n: number }>(dbPath, 'SELECT COUNT(*) AS n FROM staging')[0]!.n).toBe(staged)
      expect(queryRaw(dbPath, 'SELECT ledger_id FROM held_events')).toEqual([{ ledger_id: 'door-0' }])
      expect(raw.isTransaction).toBe(false)
    })

    it('(b) the cut-field gap and the replay report, written alone on the raw handle, are refused on an upgraded store and kept for the newer build', () => {
      const { dbPath, raw } = checkedStore('tc-guard-cut-')
      countCutEvent(raw, 'S1', ['tool_response'], 10)
      raiseSchemaVersion(dbPath)
      expect(() => settleCutGaps(raw, dbPath)).toThrow(SchemaVersionError)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'door_cut:S1'")).toEqual([{ key: 'door_cut:S1' }])
      const claim = claimHookGaps(dbPath, { graceMs: 0 })
      expect(claim.gaps).toEqual([])
      claim.done()
      expect(() => addToReplayReport(raw, { replayed: 1 })).toThrow(SchemaVersionError)
      const reader = new DatabaseSync(dbPath)
      try { expect(takeReplayReport(reader)).toBeNull() } finally { reader.close() }
      // At this build's schema both are written, as before.
      raiseSchemaVersion(dbPath, maxSupportedVersion)
      settleCutGaps(raw, dbPath)
      addToReplayReport(raw, { replayed: 1 })
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'door_cut:S1'")).toEqual([])
      const after = claimHookGaps(dbPath, { graceMs: 0 })
      expect(after.gaps.map((g) => g.hook)).toEqual(['upgrade-window'])
      after.done()
    })

    it('(b) the replay checks after its own BEGIN IMMEDIATE holds the lock: an upgrade tried at the check is refused, never slips under the replay', async () => {
      const { dbPath, raw } = checkedStore('tc-guard-replay-race-')
      const watch = watchSchemaRead(raw, dbPath)
      const replayer = new DoorReplayer(raw, dbPath)
      cleanups.push(() => replayer.close())
      const prompt = { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'a prompt replayed while an upgrade is tried', prompt_id: 'p1' }
      const held: HeldEvent = {
        kind: DOOR_EVENT_KIND, sessionId: 'S1', payload: JSON.stringify(prompt), cut: null, receivedAt: 1, ledgerId: 'door-1',
        door: { hook: 'user-prompt-submit', shape: 'whole', namespace: null, client: 'claude-code', schema: 37 },
      }
      // An earlier event first: the replayer's store is opened by it (that
      // open reads the schema too), so the armed read below is the replay's
      // own check.
      expect(await replayer.replay({ ...held, ledgerId: 'door-0', payload: JSON.stringify({ ...prompt, prompt_id: 'p0' }) })).toBe(true)
      watch.arm()
      expect(await replayer.replay(held)).toBe(true)
      expect(watch.tried).toEqual(['refused'])
      expect(queryRaw(dbPath, 'PRAGMA user_version')).toEqual([{ user_version: maxSupportedVersion }])
      expect(queryRaw(dbPath, 'SELECT ledger_id FROM held_events ORDER BY ledger_id')).toEqual([{ ledger_id: 'door-0' }, { ledger_id: 'door-1' }])
    })

    it('(b) a write alone on the raw handle (inCheckedWrite: the replay report, the cut-field gap) checks after its BEGIN IMMEDIATE holds the lock', () => {
      const { dbPath, raw } = checkedStore('tc-guard-alone-race-')
      const watch = watchSchemaRead(raw, dbPath)
      watch.arm()
      addToReplayReport(raw, { replayed: 1 })
      expect(watch.tried).toEqual(['refused'])
      countCutEvent(raw, 'S1', ['tool_response'], 10)
      watch.arm()
      settleCutGaps(raw, dbPath)
      expect(watch.tried).toEqual(['refused', 'refused'])
      expect(queryRaw(dbPath, 'PRAGMA user_version')).toEqual([{ user_version: maxSupportedVersion }])
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'door_cut:S1'")).toEqual([])
    })
  })

  describe('a top-level SAVEPOINT on a checked connection is a checked begin (note 2 of the review of D928)', () => {
    function checkedDb(prefix: string): { dbPath: string; db: ReturnType<typeof openNodeSqlite> } {
      const { dbPath } = tempStorePath(prefix)
      climbTo44(dbPath, maxSupportedVersion)
      const db = openNodeSqlite(new DatabaseSync(dbPath))
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      return { dbPath, db }
    }

    it('a SAVEPOINT opened on a store upgraded before it is refused, by prepare or by exec, and leaves no transaction open', () => {
      const { dbPath, db } = checkedDb('tc-guard-sp-')
      raiseSchemaVersion(dbPath)
      expect(() => db.prepare('SAVEPOINT sp').run()).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      expect(() => db.exec('SAVEPOINT sp')).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      // Several statements led by the SAVEPOINT: none after it runs.
      expect(() => db.exec("SAVEPOINT sp; INSERT INTO store_config (key, value) VALUES ('sp-exec', '1'); RELEASE sp")).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'sp-exec'")).toEqual([])
    })

    it('the review\'s probe: an INSERT after a top-level SAVEPOINT is never written on a newer store', () => {
      const { dbPath, db } = checkedDb('tc-guard-sp-probe-')
      raiseSchemaVersion(dbPath)
      try { db.prepare('SAVEPOINT sp').run() } catch { /* refused */ }
      try { db.prepare("INSERT INTO store_config (key, value) VALUES ('sp-probe', '1')").run() } catch { /* refused */ }
      try { db.prepare('RELEASE sp').run() } catch { /* no such savepoint */ }
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'sp-probe'")).toEqual([])
    })

    it('the check runs once the SAVEPOINT\'s transaction holds the write lock: an upgrade tried at the check is refused', () => {
      const { dbPath } = tempStorePath('tc-guard-sp-race-')
      climbTo44(dbPath, maxSupportedVersion)
      const raw = new DatabaseSync(dbPath)
      const watch = watchSchemaRead(raw, dbPath)
      const db = openNodeSqlite(raw)
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      watch.arm()
      db.prepare('SAVEPOINT sp').run()
      db.prepare("INSERT INTO store_config (key, value) VALUES ('sp-race', '1')").run()
      db.prepare('RELEASE sp').run()
      expect(watch.tried).toEqual(['refused'])
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'sp-race'")).toEqual([{ key: 'sp-race' }])
      expect(queryRaw(dbPath, 'PRAGMA user_version')).toEqual([{ user_version: maxSupportedVersion }])
    })

    it('the ordinary case: a top-level SAVEPOINT at this build\'s schema works as SQLite\'s own (RELEASE commits, ROLLBACK TO keeps the transaction), and one inside a transaction is untouched', () => {
      const { dbPath, db } = checkedDb('tc-guard-sp-ok-')
      db.exec('SAVEPOINT a')
      db.prepare("INSERT INTO store_config (key, value) VALUES ('sp-a', '1')").run()
      db.exec('ROLLBACK TO a')
      expect(db.inTransaction).toBe(true)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('sp-b', '1')").run()
      db.exec('RELEASE a')
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key LIKE 'sp-%'")).toEqual([{ key: 'sp-b' }])
      db.transaction(() => {
        db.exec('SAVEPOINT inner')
        db.prepare("INSERT INTO store_config (key, value) VALUES ('sp-c', '1')").run()
        db.exec('RELEASE inner')
      })
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'sp-c'")).toEqual([{ key: 'sp-c' }])
    })

    it('a WITH-led write outside a transaction is a write: refused on a newer store', () => {
      const { dbPath, db } = checkedDb('tc-guard-with-')
      raiseSchemaVersion(dbPath)
      const sql = "WITH k(key) AS (SELECT 'with-led') INSERT INTO store_config (key, value) SELECT key, '1' FROM k"
      expect(() => db.prepare(sql).run()).toThrow(SchemaVersionError)
      expect(() => db.exec(sql)).toThrow(SchemaVersionError)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'with-led'")).toEqual([])
    })

    it('B-3.5: an INSERT ... RETURNING through iterate() is refused on a newer store, and runs as before on this build\'s', () => {
      const { dbPath, db } = checkedDb('tc-guard-iterate-')
      const sql = "INSERT INTO store_config (key, value) VALUES (?, '1') RETURNING key"
      expect([...db.prepare(sql).iterate('iter-ok')]).toEqual([{ key: 'iter-ok' }])
      expect(db.inTransaction).toBe(false)
      raiseSchemaVersion(dbPath)
      expect(() => [...db.prepare(sql).iterate('iter-newer')]).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key LIKE 'iter-%' ORDER BY key")).toEqual([{ key: 'iter-ok' }])
      // A read through iterate() on the newer store still returns its rows
      // (D928: reads keep working). Whether the rows come lazily or whole is
      // not asserted: no state of the store tells the two apart.
      expect([...db.prepare("SELECT key FROM store_config WHERE key = 'iter-ok'").iterate()]).toEqual([{ key: 'iter-ok' }])
    })

    it('B-3.5: a transaction\'s opening through iterate() is refused on a newer store and leaves none open', () => {
      const { dbPath, db } = checkedDb('tc-guard-iterate-begin-')
      raiseSchemaVersion(dbPath)
      expect(() => [...db.prepare('BEGIN IMMEDIATE').iterate()]).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
    })
  })

  describe('a transaction opened by hand, and the lock the opening takes (notes 1 to 4 of the review of the notes pass of D928)', () => {
    function checkedDb(prefix: string, timeoutMs?: number): { dbPath: string; db: ReturnType<typeof openNodeSqlite> } {
      const { dbPath } = tempStorePath(prefix)
      climbTo44(dbPath, maxSupportedVersion)
      const db = openNodeSqlite(new DatabaseSync(dbPath), timeoutMs === undefined ? {} : { timeoutMs })
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      return { dbPath, db }
    }
    const BEGINS = ['BEGIN', 'BEGIN DEFERRED', 'BEGIN IMMEDIATE', 'BEGIN EXCLUSIVE', 'begin transaction', 'BEGIN IMMEDIATE TRANSACTION', '-- a comment\nBEGIN IMMEDIATE'] as const

    it.each(BEGINS)('P1: %s sent by prepare or by exec on a store upgraded before it is refused and leaves no transaction open', (begin) => {
      const { dbPath, db } = checkedDb('tc-guard-begin-')
      raiseSchemaVersion(dbPath)
      expect(() => db.prepare(begin).run()).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      expect(() => db.exec(begin)).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      // The whole text led by the BEGIN: nothing after it runs.
      expect(() => db.exec(`${begin}; INSERT INTO store_config (key, value) VALUES ('begin-exec', '1'); COMMIT`)).toThrow(SchemaVersionError)
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'begin-exec'")).toEqual([])
    })

    it('P1, the review\'s probe: BEGIN, an INSERT, COMMIT through the connection write nothing on a newer store', () => {
      const { dbPath, db } = checkedDb('tc-guard-begin-probe-')
      raiseSchemaVersion(dbPath)
      try { db.exec('BEGIN') } catch { /* refused */ }
      try { db.prepare("INSERT INTO store_config (key, value) VALUES ('begin-probe', '1')").run() } catch { /* refused */ }
      try { db.exec('COMMIT') } catch { /* no transaction */ }
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'begin-probe'")).toEqual([])
    })

    it.each(['BEGIN', 'BEGIN DEFERRED', 'BEGIN IMMEDIATE'])('P1: %s checks once the transaction holds the write lock: an upgrade tried at the check is refused', (begin) => {
      const { dbPath } = tempStorePath('tc-guard-begin-race-')
      climbTo44(dbPath, maxSupportedVersion)
      const raw = new DatabaseSync(dbPath)
      const watch = watchSchemaRead(raw, dbPath)
      const db = openNodeSqlite(raw)
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      watch.arm()
      db.exec(begin)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('begin-race', '1')").run()
      db.exec('COMMIT')
      expect(watch.tried).toEqual(['refused'])
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'begin-race'")).toEqual([{ key: 'begin-race' }])
      expect(queryRaw(dbPath, 'PRAGMA user_version')).toEqual([{ user_version: maxSupportedVersion }])
    })

    it('the ordinary case: a hand-written BEGIN at this build\'s schema is SQLite\'s own, alone or heading a text, and COMMIT / ROLLBACK end it', () => {
      const { dbPath, db } = checkedDb('tc-guard-begin-ok-')
      db.exec('BEGIN IMMEDIATE')
      expect(db.inTransaction).toBe(true)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('b-1', '1')").run()
      db.exec('ROLLBACK')
      expect(db.inTransaction).toBe(false)
      db.exec("BEGIN; INSERT INTO store_config (key, value) VALUES ('b-2', '1'); COMMIT")
      expect(db.inTransaction).toBe(false)
      db.prepare('BEGIN DEFERRED').run()
      db.prepare("INSERT INTO store_config (key, value) VALUES ('b-3', '1')").run()
      db.exec('COMMIT')
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key LIKE 'b-%' ORDER BY key")).toEqual([{ key: 'b-2' }, { key: 'b-3' }])
    })

    it('a BEGIN while a transaction is open is SQLite\'s own refusal, untouched', () => {
      const { db } = checkedDb('tc-guard-begin-nested-')
      db.exec('BEGIN IMMEDIATE')
      expect(() => db.exec('BEGIN')).toThrow(/within a transaction/)
      expect(db.inTransaction).toBe(true)
      db.exec('ROLLBACK')
    })

    it('note 1: a SAVEPOINT heading an exec text on an ordinary store runs the whole text (the rest after the SAVEPOINT is run, not dropped)', () => {
      const { dbPath, db } = checkedDb('tc-guard-sp-text-')
      db.exec("SAVEPOINT sp; INSERT INTO store_config (key, value) VALUES ('sp-text', '1'); RELEASE sp")
      expect(db.inTransaction).toBe(false)
      expect(queryRaw(dbPath, "SELECT key FROM store_config WHERE key = 'sp-text'")).toEqual([{ key: 'sp-text' }])
    })

    it.each(['SAVEPOINT sp', 'BEGIN', 'BEGIN DEFERRED', 'BEGIN IMMEDIATE'])('note 2: %s while another connection holds the write lock fails as the lock does and leaves no transaction open', (open) => {
      const { dbPath, db } = checkedDb('tc-guard-lock-held-', 50)
      const other = new DatabaseSync(dbPath)
      cleanups.push(() => { try { other.close() } catch { /* closed */ } })
      other.exec('BEGIN IMMEDIATE')
      expect(() => db.exec(open)).toThrow(/locked|busy/i)
      expect(db.inTransaction).toBe(false)
      expect(() => db.prepare(open).run()).toThrow(/locked|busy/i)
      expect(db.inTransaction).toBe(false)
      other.exec('ROLLBACK')
      // Once the lock is free the same opening works.
      db.exec(open)
      expect(db.inTransaction).toBe(true)
      db.exec('ROLLBACK')
    })

    it('note 4: the lock a SAVEPOINT or a BEGIN takes changes nothing in the store: an auto_vacuum=INCREMENTAL store keeps its freelist and its rows', () => {
      const { dbPath } = tempStorePath('tc-guard-incr-')
      climbTo44(dbPath, maxSupportedVersion)
      const prep = new DatabaseSync(dbPath)
      prep.exec('PRAGMA auto_vacuum = INCREMENTAL')
      prep.exec('VACUUM')
      const filler = 'x'.repeat(8000)
      prep.exec('BEGIN')
      for (let i = 0; i < 50; i += 1) prep.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`fill-${i}`, filler)
      prep.exec('COMMIT')
      prep.exec("DELETE FROM store_config WHERE key LIKE 'fill-%'")
      const stateOf = (raw: DatabaseSync): { free: number; rows: number } => ({
        free: Number((raw.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count),
        rows: Number((raw.prepare('SELECT count(*) AS n FROM store_config').get() as { n: number }).n),
      })
      const before = stateOf(prep)
      prep.close()
      expect(before.free).toBeGreaterThan(0)
      const db = openNodeSqlite(new DatabaseSync(dbPath))
      db.setWriteSchemaCeiling!(maxSupportedVersion)
      cleanups.push(() => db.close())
      for (const open of ['SAVEPOINT sp', 'BEGIN', 'BEGIN IMMEDIATE']) {
        db.exec(open)
        db.exec('ROLLBACK')
      }
      db.prepare('SAVEPOINT sp').run()
      db.prepare('RELEASE sp').run()
      const check = new DatabaseSync(dbPath, { readOnly: true })
      try { expect(stateOf(check)).toEqual(before) } finally { check.close() }
    })

    it('note 1: a store a newer build changed (the lock table dropped, the schema raised) still answers a SAVEPOINT or a BEGIN with the restart line, not with a plain "no such table"', () => {
      for (const open of ['SAVEPOINT sp', 'BEGIN', 'BEGIN DEFERRED']) {
        const { dbPath, db } = checkedDb('tc-guard-lock-gone-')
        // The lock table is named at the first opening and kept.
        db.exec(open)
        db.exec('ROLLBACK')
        const lockTable = (db as unknown as { lockTable: string | null }).lockTable
        expect(lockTable).not.toBeNull()
        const other = new DatabaseSync(dbPath)
        try {
          other.exec(`DROP TABLE "${lockTable}"`)
          setPragma(other, `user_version = ${NEXT_VERSION}`)
        } finally { other.close() }
        expect(() => db.exec(open), open).toThrow(SchemaVersionError)
        expect(db.inTransaction).toBe(false)
      }
    })

    it('the lock goes on a real table, never a virtual one (the full-text index sorts first by its rootpage, 0): the table named is not a virtual table of the store', () => {
      const { dbPath, db } = checkedDb('tc-guard-lock-real-')
      db.exec('SAVEPOINT sp')
      db.exec('ROLLBACK')
      const lockTable = (db as unknown as { lockTable: string | null }).lockTable
      const check = new DatabaseSync(dbPath, { readOnly: true })
      try {
        expect(queryRaw(dbPath, "SELECT name FROM sqlite_schema WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL%'").length).toBeGreaterThan(0)
        const sql = (check.prepare('SELECT sql FROM sqlite_schema WHERE type = ? AND name = ?').get('table', lockTable) as { sql: string }).sql
        expect(sql).not.toMatch(/^CREATE VIRTUAL/)
      } finally { check.close() }
    })
  })
})
