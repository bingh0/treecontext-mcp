/**
 * D1160 (gate finding A-1): a migration never runs without a copy of the store
 * as it is (D256). A copy from an earlier run is set aside under an earlier
 * name, nothing deleted, and a fresh copy takes its place with its own verdict.
 * D1163 (A-2): migration 045 applies twice.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redirectHome } from '../helpers/home.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { Persistence } from '../../src/persistence/store.js'
import { StoreBusyError } from '../../src/errors/index.js'
import {
  listMigrationBackups, listMigrationLeftovers, readVerdict, verdictPathFor,
} from '../../src/persistence/backup-verdict.js'

const home = mkdtempSync(join(tmpdir(), 'tc-earlier-home-'))
const restoreHome = redirectHome(home)
const dirs: string[] = [home]
afterAll(() => { restoreHome(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

const FIXTURE = fileURLToPath(new URL('../fixtures/installs/0.1.0-beta.4/unnamed-runs/runs-7-named-5/treecontext.db', import.meta.url))

function storeFromBeta4(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tc-earlier-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  copyFileSync(FIXTURE, path)
  return path
}
const versionOf = (path: string): number => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version } finally { db.close() }
}
const holds = (path: string, nodeId: string): boolean => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare('SELECT 1 AS p FROM nodes WHERE node_id = ?').get(nodeId) !== undefined } finally { db.close() }
}
/** A row the beta.4 server drains into its store at schema 37 (no capture number). */
function beta4Writes(path: string, nodeId: string): void {
  const db = new DatabaseSync(path)
  try {
    const meta = JSON.stringify({ source: 'auto-capture', role: 'user', session_id: 'cc-later', priority: 1 })
    const r = db.prepare(
      "INSERT INTO nodes (node_id, tree_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, summary_stale, read_only, decay_exempt, utility_score, source_label, metadata_json, index_col, fingerprint, dedup_class, session_key, relied_count) " +
        "VALUES (?, 1, NULL, 0, 1, ?, '', ?, ?, 0, 0, 0, 0.5, 'auto-capture', ?, 0, ?, 'auto', 'cc-later', 0)",
    ).run(nodeId, `a prompt written after the copy was taken ${nodeId}`, 1795200000, 1795200000, meta, nodeId) as { lastInsertRowid: number | bigint }
    db.prepare('INSERT INTO nodes_fts(rowid, user_text, assistant_text, tool_text, note_text) VALUES (?, ?, \'\', \'\', \'\')').run(Number(r.lastInsertRowid), `a prompt written after the copy was taken ${nodeId}`)
  } finally { db.close() }
}
const migrate = (path: string, timeoutMs?: number): void => {
  const db = openNodeSqlite(path, timeoutMs === undefined ? {} : { timeoutMs })
  try { Persistence.openLexical(db, { migrate: true }) } finally { db.close() }
}

describe('D1160: the copy a migration runs behind is the store as it is', () => {
  it('upgrade, go back by restoring the copy, work on beta.4, upgrade again: the earlier copy is set aside whole and a fresh one holds the new row', () => {
    const path = storeFromBeta4()
    const dir = dirname(path)
    const backup = `${path}.pre-migration-v37.bak`

    migrate(path)
    expect(versionOf(path)).toBe(52)
    expect(listMigrationBackups(dir)[0]).toMatchObject({ sourceVersion: 37, verdict: 'success' })
    const firstBytes = readFileSync(backup)
    const firstVerdict = readFileSync(verdictPathFor(backup), 'utf8')

    for (const side of ['-wal', '-shm']) rmSync(`${path}${side}`, { force: true })
    copyFileSync(backup, path)
    expect(versionOf(path)).toBe(37)
    beta4Writes(path, 'written-between-the-upgrades')

    migrate(path)
    expect(versionOf(path)).toBe(52)
    expect(holds(path, 'written-between-the-upgrades')).toBe(true)

    // The fresh copy holds the row and has its own verdict.
    expect(holds(backup, 'written-between-the-upgrades'), 'the copy beside the store lacks a row the store held').toBe(true)
    expect(readVerdict(backup)).toMatchObject({ verdict: 'success' })
    // The earlier copy is kept byte for byte under an earlier name, with its verdict.
    const earlier = listMigrationLeftovers(dir).filter((l) => l.kind === 'earlier')
    expect(earlier).toHaveLength(1)
    expect(readFileSync(earlier[0]!.path).equals(firstBytes)).toBe(true)
    expect(readFileSync(verdictPathFor(earlier[0]!.path), 'utf8')).toBe(firstVerdict)
    expect(holds(earlier[0]!.path, 'written-between-the-upgrades')).toBe(false)
    // Only the fresh copy is a recognized backup.
    expect(listMigrationBackups(dir)).toHaveLength(1)
  })

  it('a first attempt that took its copy and met a busy store; beta.4 goes on writing; the next attempt migrates: its copy holds what the store held', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`

    const holder = new DatabaseSync(path)
    holder.exec('PRAGMA journal_mode = WAL')
    holder.exec('BEGIN IMMEDIATE')
    const db = openNodeSqlite(path, { timeoutMs: 300 })
    expect(() => Persistence.openLexical(db, { migrate: true })).toThrow(StoreBusyError)
    db.close()
    holder.exec('ROLLBACK')
    holder.close()
    expect(versionOf(path)).toBe(37)
    expect(existsSync(backup)).toBe(true)
    const firstBytes = readFileSync(backup)

    beta4Writes(path, 'written-after-the-first-attempt')
    migrate(path)
    expect(versionOf(path)).toBe(52)

    expect(holds(backup, 'written-after-the-first-attempt'), 'the copy beside the store lacks a row the store held when it was migrated').toBe(true)
    expect(readVerdict(backup)?.verdict).toBe('success')
    const earlier = readdirSync(dirname(path)).filter((f) => f.includes('.bak.earlier-'))
    expect(earlier).toHaveLength(1)
    expect(readFileSync(join(dirname(path), earlier[0]!)).equals(firstBytes)).toBe(true)
  })

  it('a copy that fails validation is still quarantined as suspect, not as an earlier copy', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`
    // a copy at the wrong schema version: fails validation
    copyFileSync(join(dirname(FIXTURE), '..', 'runs-0', 'treecontext.db'), backup)
    const db = new DatabaseSync(backup)
    db.exec('PRAGMA user_version = 3')
    db.close()
    migrate(path)
    const names = readdirSync(dirname(path))
    expect(names.filter((f) => f.includes('.bak.suspect-'))).toHaveLength(1)
    expect(names.filter((f) => f.includes('.bak.earlier-'))).toHaveLength(0)
  })
})

describe('D1163: migration 045 applies twice', () => {
  it('a store whose marker is set back to 44 after a NULL-numbered insert opens, and keeps one number per row', async () => {
    const path = storeFromBeta4()
    migrate(path)
    expect(versionOf(path)).toBe(52)
    // The older server's insert in its window: no capture number. This
    // build's inserts then number as max + 1, so they stop equalling their rowids.
    beta4Writes(path, 'old-server-row')
    const store = await FlatStore.open({ database: openNodeSqlite(path), ownsDatabase: true, retentionInterval: 1e9 })
    await store.insert('a first note of this build after the older server row', { metadata: { type: 'note' } })
    await store.insert('a second note of this build after the older server row', { metadata: { type: 'note' } })
    await store.close()
    const raw = new DatabaseSync(path)
    try { raw.exec('PRAGMA user_version = 44') } finally { raw.close() }

    expect(() => migrate(path)).not.toThrow()
    expect(versionOf(path)).toBe(52)
    const check = new DatabaseSync(path, { readOnly: true })
    try {
      const dup = check.prepare('SELECT COUNT(*) AS n FROM (SELECT insert_generation FROM nodes GROUP BY insert_generation HAVING COUNT(*) > 1)').get() as { n: number }
      const nulls = check.prepare('SELECT COUNT(*) AS n FROM nodes WHERE insert_generation IS NULL').get() as { n: number }
      const idx = check.prepare("SELECT 1 AS p FROM sqlite_master WHERE name = 'idx_nodes_capture_seq'").get()
      expect(dup.n).toBe(0)
      expect(nulls.n).toBe(0)
      expect(idx).toBeDefined()
    } finally { check.close() }
  })
})
