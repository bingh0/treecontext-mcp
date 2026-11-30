/**
 * The capture sequence number (owner ruling 15, migration 45,
 * persistence/capture-seq.ts) and the doctor's beta.5 marker (ruling 20):
 *  - migration 45 on a store at 44 with same-instant rows: behind the
 *    backup, rows from before keep the order they had (their rowid), the
 *    number is unique, a kill before the commit leaves the store at 44 as
 *    it was, and the next open does it whole;
 *  - a property: for random interleavings of same-instant captures from
 *    two connections, export, then import, then a stores merge keep the
 *    order of capture, whatever order the file lists its rows in;
 *  - a file an older build wrote (no number) imports in its own order;
 *  - the doctor's "Session ends" row counts only sessions whose start a
 *    build of schema 45 or later recorded.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { MERGE_SRC_ALIAS } from '../src/persistence/merge-source.js'
import { importOrder } from '../src/persistence/capture-seq.js'
import { registerSelf } from '../src/persistence/session-registry.js'
import { unwatchedSessions } from '../src/session-ends.js'
import { spawnNodeTs, spawnNodeTsAsync } from './helpers/cli-spawn.js'
import { KILLED_STATUS, OPENER_KILL_MARK } from './helpers/opener-killed.js'
import { WORKER_AGENT_ID } from '../src/persistence/leg-registry.js'
import { TS_ROOT } from './journal/proc.js'
import { climbTo44, write44, type Row44 } from './helpers/store-at-44.js'

const OPENER = join(TS_ROOT, 'tests', 'helpers', 'store-opener.ts')
const WRITER = join(TS_ROOT, 'tests', 'helpers', 'seq-writer.ts')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-capture-seq-')); dirs.push(d); return d }

const open = (path: string): Promise<FlatStore> =>
  FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
const read = <T>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const version = (path: string): number => read<{ user_version: number }>(path, 'PRAGMA user_version')[0]!.user_version
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
/** The store's rows in the order of capture, as its readers order them
 *  (created_at, then rowid: capture-seq.ts). */
const inOrder = (path: string, namespace = 'project'): string[] =>
  read<{ c: string }>(path, `SELECT CAST(n.content AS TEXT) AS c FROM nodes n JOIN trees t ON t.tree_id = n.tree_id
    WHERE t.namespace = ? ORDER BY n.created_at, n.rowid`, namespace).map((r) => r.c)

/** A seeded generator, so a failing case names its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

const T = 1_790_000_000.25
const SESSION = 's-0001'
const captured = (content: string, at: number, id: string, extra: Record<string, unknown> = {}): Row44 => ({
  nodeId: randomUUID().replace(/-/g, ''), content, createdAt: at,
  meta: { source: 'auto-capture', role: 'tool', tool_name: 'Bash', session_id: SESSION, tool_use_id: id, created_at: at, ...extra },
})

/** A store at 44 whose same-instant rows were written in the order
 *  first, second, third, with node ids that sort otherwise. */
function store44(dir: string): { path: string; rows: Row44[] } {
  const path = join(dir, 'treecontext.db')
  climbTo44(path)
  const rows: Row44[] = [
    captured('an earlier call', T - 5, 'toolu_a'),
    { ...captured('first', T, 'toolu_b'), nodeId: 'ffff' + randomUUID().replace(/-/g, '').slice(4) },
    { ...captured('second', T, 'toolu_c'), nodeId: '0000' + randomUUID().replace(/-/g, '').slice(4) },
    { ...captured('third', T, 'toolu_d'), nodeId: '8888' + randomUUID().replace(/-/g, '').slice(4) },
    { nodeId: randomUUID().replace(/-/g, ''), content: 'a note at the same instant', createdAt: T,
      meta: { _cc_session_id: SESSION, _writer: 'main', _writer_src: 'echo', _door: 'tools' } },
    captured('a later call', T + 5, 'toolu_e'),
  ]
  write44(path, rows)
  const raw = new DatabaseSync(path)
  try {
    raw.prepare(`INSERT INTO session_registry (session_id, agent_id, started_at) VALUES (?, '', ?)`).run('s-before-45', T - 100)
  } finally { raw.close() }
  return { path, rows }
}

describe('migration 45 on a store at 44 (ruling 15)', () => {
  it('numbers every row by its rowid behind the backup, so rows of one instant keep their order; a new row at that instant follows them', async () => {
    const { path } = store44(tmp())
    const before = read<{ node_id: string; content: unknown }>(path, 'SELECT node_id, content FROM nodes ORDER BY rowid')
    expect(read(path, 'SELECT insert_generation AS g FROM nodes WHERE insert_generation IS NOT NULL')).toEqual([])
    const store = await open(path)
    try {
      expect(version(path)).toBe(54)
      const backup = `${path}.pre-migration-v44.bak`
      expect(existsSync(backup)).toBe(true)
      expect(version(backup)).toBe(44)
      expect(read(backup, 'SELECT node_id, content FROM nodes ORDER BY rowid')).toEqual(before)
      expect(read<{ rid: number; g: number }>(path, 'SELECT rowid AS rid, insert_generation AS g FROM nodes').every((r) => r.g === r.rid)).toBe(true)
      expect(read(path, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_nodes_capture_seq'")).toHaveLength(1)
      expect(inOrder(path)).toEqual(['an earlier call', 'first', 'second', 'third', 'a note at the same instant', 'a later call'])
      await store.insert('fourth', { createdAt: T, metadata: { source: 'auto-capture', role: 'tool', tool_name: 'Bash', session_id: SESSION, tool_use_id: 'toolu_f' } })
      expect(inOrder(path)).toEqual(['an earlier call', 'first', 'second', 'third', 'a note at the same instant', 'fourth', 'a later call'])
      const file = JSON.parse(store.exportJson({ maxExportNodes: 100 })) as { nodes: Array<{ content: string; captureSeq?: number }> }
      expect(file.nodes.map((n) => n.content)).toEqual(['an earlier call', 'first', 'second', 'third', 'a note at the same instant', 'fourth', 'a later call'])
      expect(file.nodes.every((n) => typeof n.captureSeq === 'number')).toBe(true)
      // The number is unique by construction: a second row cannot take one held.
      const raw = new DatabaseSync(path)
      try {
        expect(() => raw.prepare('UPDATE nodes SET insert_generation = (SELECT MIN(insert_generation) FROM nodes) WHERE insert_generation = (SELECT MAX(insert_generation) FROM nodes)').run()).toThrow(/UNIQUE/)
      } finally { raw.close() }
    } finally { await store.close() }
  })

  it('killed after numbering, before the commit: the store is at 44 as it was and the backup kept; the next open does it whole and keeps that backup as it lay', () => {
    const dir = tmp()
    const { path } = store44(dir)
    const before = read(path, 'SELECT node_id, insert_generation FROM nodes ORDER BY rowid')
    const killed = spawnNodeTs(OPENER, [path, '--die-in-capture-seq'], { home: dir })
    expect(killed.stderr).toContain(OPENER_KILL_MARK)
    expect(killed.status, killed.stderr).toBe(KILLED_STATUS)
    expect(version(path)).toBe(44)
    expect(read(path, 'SELECT node_id, insert_generation FROM nodes ORDER BY rowid')).toEqual(before)
    expect(read(path, "SELECT name FROM sqlite_master WHERE name = 'idx_nodes_capture_seq'")).toEqual([])
    const backup = `${path}.pre-migration-v44.bak`
    expect(existsSync(backup)).toBe(true)
    const bak = sha(backup)
    const again = spawnNodeTs(OPENER, [path], { home: dir })
    expect(again.status, again.stderr).toBe(0)
    expect(version(path)).toBe(54)
    expect(sha(backup)).toBe(bak)
    expect(inOrder(path)).toEqual(['an earlier call', 'first', 'second', 'third', 'a note at the same instant', 'a later call'])
  }, 120_000)
})

describe('the doctor\'s "Session ends" row counts only sessions a build of schema 45 or later started (ruling 20)', () => {
  it('a session registered before 45 is left out; one registered since is counted', async () => {
    const { path } = store44(tmp())
    const store = await open(path)
    await store.close()
    expect(read(path, "SELECT started_schema FROM session_registry WHERE session_id = 's-before-45'")).toEqual([{ started_schema: null }])
    const raw = new DatabaseSync(path)
    try {
      expect(unwatchedSessions(raw as never)).toEqual({ open: 0, unwatched: 0 })
      registerSelf(raw as never, 's-after-45', { worktree: null, branch: 'main', cwd: '/p', toplevel: '/p', commonDir: '/p/.git' } as never, T, 45)
      expect(raw.prepare("SELECT started_schema FROM session_registry WHERE session_id = 's-after-45'").get()).toEqual({ started_schema: 45 })
      // A resume re-registers the id and keeps the schema it started under.
      registerSelf(raw as never, 's-after-45', { worktree: null, branch: 'main', cwd: '/p', toplevel: '/p', commonDir: '/p/.git' } as never, T + 1, 46)
      expect(raw.prepare("SELECT started_schema FROM session_registry WHERE session_id = 's-after-45'").get()).toEqual({ started_schema: 45 })
      expect(unwatchedSessions(raw as never)).toEqual({ open: 1, unwatched: 1 })
    } finally { raw.close() }
  })
})

describe('the order of capture travels through export, import and a stores merge (ruling 15)', () => {
  it('property: random interleavings of same-instant captures through two connections of one process (each insert awaited in turn) keep their order through export, import and merge, whatever order the file lists them in', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed)
      const dir = tmp()
      const src = join(dir, 'src.db')
      const a = await open(src)
      const b = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(src)), ownsDatabase: true, retentionInterval: 1_000_000 })
      const order: string[] = []
      const instants = [T, T + 1, T + 1.5].slice(0, 1 + Math.floor(r() * 3))
      const n = 4 + Math.floor(r() * 16)
      try {
        for (let i = 0; i < n; i++) {
          const via = r() < 0.5 ? a : b
          const at = instants[Math.floor(r() * instants.length)]!
          const content = `seed ${seed} row ${i} via ${via === a ? 'a' : 'b'}`
          const note = r() < 0.3
          await via.insert(content, {
            createdAt: at,
            metadata: note
              ? { _cc_session_id: SESSION, kind: 'finding' }
              : { source: 'auto-capture', role: 'tool', tool_name: 'Bash', session_id: SESSION, tool_use_id: `toolu_${seed}_${i}` },
          })
          order.push(content)
        }
      } finally { await a.close(); await b.close() }
      const expected = [...order].sort((x, y) => atOf(x) - atOf(y))
      function atOf(c: string): number {
        return read<{ at: number }>(src, 'SELECT created_at AS at FROM nodes WHERE CAST(content AS TEXT) = ?', c)[0]!.at
      }
      expect(inOrder(src), `seed ${seed}`).toEqual(expected)

      // Export, then list the file's rows in a shuffled order: the number
      // the file carries, not its position, is what keeps the order.
      const exporter = await open(src)
      const file = JSON.parse(exporter.exportJson({ maxExportNodes: 1000 })) as { nodes: unknown[] }
      await exporter.close()
      for (let i = file.nodes.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [file.nodes[i], file.nodes[j]] = [file.nodes[j], file.nodes[i]] }
      const mid = join(dir, 'mid.db')
      const importer = await open(mid)
      // Rows already present at the same instant land before the import's.
      await importer.insert('already here', { createdAt: T, metadata: { source: 'auto-capture', role: 'tool', session_id: 'other', tool_use_id: 'toolu_x' } })
      const result = await importer.importJson(JSON.stringify(file))
      await importer.close()
      expect(result.importedCount, `seed ${seed}`).toBe(n)
      expect(inOrder(mid).filter((c) => c !== 'already here'), `seed ${seed}`).toEqual(expected)

      // A stores merge of that store into a third.
      const dstPath = join(dir, 'dst.db')
      const dstDb = openNodeSqlite(new DatabaseSync(dstPath))
      const dst = await FlatStore.open({ database: dstDb, ownsDatabase: false, retentionInterval: 1_000_000 })
      dstDb.prepare(`ATTACH DATABASE ? AS ${MERGE_SRC_ALIAS}`).run(mid)
      try {
        dst.mergeFromAttachedStore({ label: 'seq', sourceStore: 'mid' })
      } finally { dstDb.prepare(`DETACH DATABASE ${MERGE_SRC_ALIAS}`).run() }
      await dst.close()
      dstDb.close()
      expect(inOrder(dstPath).filter((c) => c !== 'already here'), `seed ${seed}`).toEqual(expected)
      rmSync(dir, { recursive: true, force: true })
    }
  }, 300_000)

  it('a file an older build wrote carries no number: its rows land in the file\'s own order at each instant', async () => {
    const dir = tmp()
    const store = await open(join(dir, 'treecontext.db'))
    try {
      const node = (content: string, at: number): Record<string, unknown> => ({ nodeId: randomUUID().replace(/-/g, ''), content, createdAt: at, metadata: { source: 'auto-capture', role: 'tool', session_id: SESSION } })
      const res = await store.importJson(JSON.stringify({ version: 1, nodes: [node('z later', T + 1), node('b', T), node('a', T), node('c', T)] }))
      expect(res.importedCount).toBe(4)
      expect(inOrder(join(dir, 'treecontext.db'))).toEqual(['b', 'a', 'c', 'z later'])
    } finally { await store.close() }
  })

  it('importOrder is total: numbered rows first in their order, unnumbered ones after in file order, a row with no moment last', () => {
    const nodes = [
      { createdAt: T, content: 'u1' },
      { createdAt: T, captureSeq: 9, content: 's9' },
      { content: 'no moment' },
      { createdAt: T, captureSeq: 3, content: 's3' },
      { createdAt: T - 1, content: 'earlier' },
      { createdAt: T, content: 'u2' },
    ]
    expect(importOrder(nodes).map((i) => nodes[i]!.content)).toEqual(['earlier', 's3', 's9', 'u1', 'u2', 'no moment'])
  })
})


describe('inside a store the number orders the rows as rowid does (ruling 15, capture-seq.ts)', () => {
  it('over random inserts and deletes from two processes at once, with an older server\'s unnumbered rows among them: the numbered rows read in rowid order, and an export, then an import, keep every row\'s place, the unnumbered ones included', async () => {
    for (const seed of [11, 12, 13]) {
      const dir = tmp()
      const path = join(dir, 'treecontext.db')
      await (await open(path)).close()
      const run = (tag: string, sd: number): Promise<{ code: number | null; err: string }> => new Promise((done) => {
        const c = spawnNodeTsAsync(WRITER, [path, String(sd), '150', tag], { home: dir })
        let err = ''
        c.stderr.on('data', (d: Buffer) => { err += d.toString() })
        c.on('exit', (code) => done({ code, err }))
      })
      const [a, b] = await Promise.all([run('a', seed), run('b', seed * 7 + 1)])
      expect(a.code, a.err).toBe(0)
      expect(b.code, b.err).toBe(0)
      const numbered = read<{ g: number }>(path, 'SELECT insert_generation AS g FROM nodes WHERE insert_generation IS NOT NULL ORDER BY rowid').map((r) => r.g)
      expect(numbered.every((g, i) => i === 0 || g > numbered[i - 1]!), `seed ${seed}`).toBe(true)
      expect(read<{ n: number }>(path, 'SELECT COUNT(*) AS n FROM nodes WHERE insert_generation IS NULL')[0]!.n, `seed ${seed}`).toBeGreaterThan(0)
      const byRowid = inOrder(path)
      // What leaves the store carries every row's place, numbered or not:
      // a shuffled export imported elsewhere reads in the same order.
      const exporter = await open(path)
      const file = JSON.parse(exporter.exportJson({ maxExportNodes: 10_000 })) as { nodes: Array<{ captureSeq?: number }> }
      await exporter.close()
      expect(file.nodes.every((n) => typeof n.captureSeq === 'number'), `seed ${seed}`).toBe(true)
      const r = rng(seed)
      for (let i = file.nodes.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [file.nodes[i], file.nodes[j]] = [file.nodes[j]!, file.nodes[i]!] }
      const other = join(dir, 'other.db')
      const importer = await open(other)
      await importer.importJson(JSON.stringify(file))
      await importer.close()
      expect(inOrder(other), `seed ${seed}`).toEqual(byRowid)
    }
  }, 300_000)
})

describe('the files a store writes list rows of one instant in the order of capture (ruling 15)', () => {
  it('a run\'s whole export lists a leg\'s same-instant calls in the order they were captured', async () => {
    const path = join(tmp(), 'treecontext.db')
    const s = await open(path)
    try {
      await s.openRun({ run: 'r1', by: 'harness', at: T - 10 })
      const leg = await s.registerWorker({
        door: 'library', ticket: { parent: { id: 'p1' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder', mintedAt: T - 6 },
        process: { pid: process.pid, start: null, host: hostname() }, at: T - 5, startCheckpoints: [],
      })
      const ref = { sessionId: leg.sessionId, agentId: WORKER_AGENT_ID }
      const order: string[] = []
      for (let i = 0; i < 16; i++) {
        const content = `call ${i} of the leg`
        await s.insert(content, { leg: ref, createdAt: T, metadata: { source: 'auto-capture', role: 'tool', tool_name: 'Bash', tool_use_id: `toolu_leg_${i}` } })
        order.push(content)
      }
      const listed = s.runRows('r1', 'whole').nodes.map((n) => n.content).filter((c) => c.endsWith(' of the leg'))
      expect(listed).toEqual(order)
    } finally { await s.close() }
  })

  it('an archive file lists rows of one instant in the order they were captured, across the 900-id chunks its read is cut into, whatever order it is handed the ids in', async () => {
    const dir = tmp()
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db'))), retentionInterval: 1_000_000, archiveDir: join(dir, 'archive') })
    try {
      const ids: string[] = []
      for (let i = 0; i < 950; i++) {
        const r = await s.insert(`archived ${i}`, { createdAt: T, metadata: { source: 'auto-capture', role: 'tool', session_id: SESSION, tool_use_id: `toolu_ar_${i}` } })
        ids.push(r.nodeId)
      }
      const file = (s as unknown as { writeNodesArchive(base: string, ids: string[]): string }).writeNodesArchive('order', [...ids].reverse())
      const nodes = (JSON.parse(readFileSync(file, 'utf8')) as { nodes: Array<{ nodeId: string; captureSeq?: number }> }).nodes
      expect(nodes.map((n) => n.nodeId)).toEqual(ids)
      expect(nodes.every((n) => typeof n.captureSeq === 'number')).toBe(true)
      expect(readdirSync(join(dir, 'archive'))).toContain('order.json')
    } finally { await s.close() }
  })
})

describe('no open rewrites the store for a row with no number (ruling 15, capture-seq.ts)', () => {
  it('a hook\'s open of a store of 100,000 rows holding an older server\'s unnumbered row writes nothing', async () => {
    const { hookStoreOn } = await import('../src/hooks/hook-store.js')
    const path = join(tmp(), 'treecontext.db')
    await (await open(path)).close()
    const raw = new DatabaseSync(path)
    try {
      raw.exec('BEGIN')
      raw.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
        INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at, source_label, metadata_json, insert_generation)
        SELECT 'r' || i, 1, 'row ' || i, '', ${T} + i / 4, ${T}, 'auto-capture', '{"source":"auto-capture","session_id":"s1"}', i FROM n`)
      // An older server's row (no number), then this build's next row.
      raw.exec(`INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at, source_label) VALUES ('old', 1, 'old', '', ${T + 30000}, ${T}, 'auto-capture')`)
      raw.exec(`INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at, source_label, insert_generation) VALUES ('new', 1, 'new', '', ${T + 30000}, ${T}, 'auto-capture', (SELECT MAX(insert_generation) + 1 FROM nodes))`)
      raw.exec('COMMIT')
    } finally { raw.close() }
    // What the hook's own connection changed, counted by SQLite: an open's
    // bookkeeping is a handful of rows; a renumbering of the table is every
    // row's, twice.
    const db = new DatabaseSync(path)
    const t0 = Date.now()
    const h = await hookStoreOn(db, path, 's1')
    const ms = Date.now() - t0
    const changed = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    if (h && 'store' in h) await h.store.close()
    db.close()
    console.log(`[capture-seq] a hook's open of 100,002 rows with one unnumbered: ${ms} ms, ${changed} rows changed`)
    expect(h !== null && 'store' in h).toBe(true)
    expect(changed).toBeLessThan(100)
    expect(read(path, "SELECT node_id, insert_generation AS g FROM nodes WHERE node_id IN ('old', 'new') ORDER BY rowid")).toEqual([{ node_id: 'old', g: null }, { node_id: 'new', g: 100001 }])
  }, 120_000)
})

describe('the rules a merge and the id lookup keep (rulings 14 and 15)', () => {
  it('a namespace merge copies rows of one instant in their order of capture', async () => {
    const path = join(tmp(), 'treecontext.db')
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000, namespace: 'side' })
    const order: string[] = []
    try {
      for (let i = 0; i < 12; i++) {
        const c = `side row ${i}`
        await side.insert(c, { createdAt: T, metadata: { source: 'auto-capture', role: 'tool', session_id: SESSION, tool_use_id: `toolu_side_${i}` } })
        order.push(c)
      }
    } finally { await side.close() }
    const project = await open(path)
    try { project.mergeFromNamespace('side', { label: 'm' }) } finally { await project.close() }
    expect(inOrder(path)).toEqual(order)
  })
})
