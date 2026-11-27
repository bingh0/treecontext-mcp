/**
 * D1160 (gate finding A-1): a migration never runs without a copy of the store
 * as it is (D256). A copy from an earlier run is set aside under an earlier
 * name, nothing deleted, and a fresh copy takes its place with its own verdict.
 * D1163 (A-2): migration 045 applies twice.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redirectHome } from '../helpers/home.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { runMigrations, _backupPublish } from '../../src/persistence/migrations.js'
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
/**
 * A row the beta.4 server drains into its store at schema 37 (no capture
 * number). Hand-written SQL standing in for beta.4's insert (review N4): the
 * same shape as the gate probe's, on the columns the recorded fixture has at 37.
 */
function beta4Writes(path: string, nodeId: string, at = 1795200000): void {
  const db = new DatabaseSync(path)
  try {
    const meta = JSON.stringify({ source: 'auto-capture', role: 'user', session_id: 'cc-later', priority: 1 })
    const r = db.prepare(
      "INSERT INTO nodes (node_id, tree_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, summary_stale, read_only, decay_exempt, utility_score, source_label, metadata_json, index_col, fingerprint, dedup_class, session_key, relied_count) " +
        "VALUES (?, 1, NULL, 0, 1, ?, '', ?, ?, 0, 0, 0, 0.5, 'auto-capture', ?, 0, ?, 'auto', 'cc-later', 0)",
    ).run(nodeId, `a prompt written after the copy was taken ${nodeId}`, at, at, meta, nodeId) as { lastInsertRowid: number | bigint }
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

/** A beta.4 store already upgraded once, then gone back to by restoring its copy, and written since. */
function wentBackAndWrote(
  nodeId: string,
  write: (path: string) => void = (p) => beta4Writes(p, nodeId),
): { path: string; backup: string; firstBytes: Buffer } {
  const path = storeFromBeta4()
  const backup = `${path}.pre-migration-v37.bak`
  migrate(path)
  for (const side of ['-wal', '-shm']) rmSync(`${path}${side}`, { force: true })
  copyFileSync(backup, path)
  write(path)
  const d = new DatabaseSync(path); d.exec('PRAGMA journal_mode = WAL'); d.close()
  return { path, backup, firstBytes: readFileSync(backup) }
}
const earlierNames = (path: string): string[] =>
  readdirSync(dirname(path)).filter((f) => /\.bak\.earlier-\d+-[0-9a-f]{8}$/.test(f))
const tmpNames = (path: string): string[] => readdirSync(dirname(path)).filter((f) => f.endsWith('.tmp'))
const withExec = <T extends object>(t: T, onExec: (sql: string, real: (s: string) => void) => void): T => new Proxy(t, {
  get(target, prop) {
    if (prop === 'exec') return (sql: string) => onExec(sql, (q) => (target as unknown as { exec(q: string): void }).exec(q))
    const v = Reflect.get(target, prop) as unknown
    return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v
  },
})

describe('D1160, D1162: two starters, and a copy that holds the store as it is (review fx6-backup R1, R2)', () => {
  it('a copy of a store not written since is kept, not set aside, and gets this run\'s verdict', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`
    // A first attempt took its copy and met a busy store; nothing written since.
    const holder = new DatabaseSync(path)
    holder.exec('PRAGMA journal_mode = WAL')
    holder.exec('BEGIN IMMEDIATE')
    const db = openNodeSqlite(path, { timeoutMs: 300 })
    expect(() => Persistence.openLexical(db, { migrate: true })).toThrow(StoreBusyError)
    db.close()
    holder.exec('ROLLBACK')
    holder.close()
    const firstBytes = readFileSync(backup)
    migrate(path)
    expect(versionOf(path)).toBe(52)
    expect(earlierNames(path)).toEqual([])
    expect(readFileSync(backup).equals(firstBytes)).toBe(true)
    expect(readVerdict(backup)?.verdict).toBe('success')
    expect(tmpNames(path)).toEqual([])
  })

  it('(a) a second starter whose first look follows the first one\'s publish keeps that copy: no earlier copy of the same moment', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`
    const orig = _backupPublish.publishExclusive
    let fired = false
    let copyA: Buffer | undefined
    _backupPublish.publishExclusive = (tmp, bak) => {
      const ok = orig(tmp, bak)
      if (ok && !fired) {
        fired = true
        copyA = readFileSync(bak)
        const b = openNodeSqlite(path)
        try { runMigrations(b, { migrate: true }) } finally { b.close() }
      }
      return ok
    }
    try {
      const a = openNodeSqlite(path)
      try { runMigrations(a, { migrate: true }) } finally { a.close() }
    } finally { _backupPublish.publishExclusive = orig }
    expect(fired).toBe(true)
    expect(versionOf(path)).toBe(52)
    expect(earlierNames(path), 'a concurrent starter\'s same-moment copy was set aside as an earlier one').toEqual([])
    expect(readFileSync(backup).equals(copyA!)).toBe(true)
    expect(listMigrationBackups(dirname(path))).toHaveLength(1)
    expect(tmpNames(path)).toEqual([])
  })

  it('(b) a second starter that dies taking its copy leaves the first one\'s copy at the name, and the first records its verdict', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`
    const orig = _backupPublish.publishExclusive
    let fired = false
    _backupPublish.publishExclusive = (tmp, bak) => {
      const ok = orig(tmp, bak)
      if (ok && !fired) {
        fired = true
        const raw = openNodeSqlite(path)
        // B's copy step fails (killed, disk full).
        const b = withExec(raw, (sql, real) => { if (sql.startsWith('VACUUM INTO')) throw new Error('B killed'); real(sql) })
        try { expect(() => runMigrations(b, { migrate: true })).toThrow(/B killed/) } finally { raw.close() }
      }
      return ok
    }
    let report
    try {
      const a = openNodeSqlite(path)
      try { report = runMigrations(a, { migrate: true }) } finally { a.close() }
    } finally { _backupPublish.publishExclusive = orig }
    expect(fired).toBe(true)
    expect(versionOf(path)).toBe(52)
    expect(existsSync(backup), 'the migration ran with no copy at the backup name').toBe(true)
    expect(report!.verdict).toBe('success')
    expect(readVerdict(backup)?.verdict).toBe('success')
    expect(earlierNames(path)).toEqual([])
    expect(tmpNames(path)).toEqual([])
  })

  it('(c) a second starter that reads the schema before the first commits and copies after gets "advanced" and leaves the first one\'s copy and verdict', () => {
    const path = storeFromBeta4()
    const backup = `${path}.pre-migration-v37.bak`
    const aRaw = openNodeSqlite(path)
    let fired = false
    let bReport
    const a = withExec(aRaw, (sql, real) => {
      if (sql === 'COMMIT' && !fired) {
        fired = true
        // B starts while A's ladder is open: it reads 37 (A not committed) ...
        const bRaw = openNodeSqlite(path)
        const b = withExec(bRaw, (bsql, breal) => {
          // ... and A's COMMIT lands before B's snapshot begins.
          if (bsql.startsWith('VACUUM INTO')) real('COMMIT')
          breal(bsql)
        })
        try { bReport = runMigrations(b, { migrate: true }) } finally { bRaw.close() }
        return
      }
      real(sql)
    })
    let report
    try { report = runMigrations(a, { migrate: true }) } finally { aRaw.close() }
    expect(fired).toBe(true)
    expect(versionOf(path)).toBe(52)
    expect(bReport!.applied).toEqual([])
    expect(existsSync(backup), 'the store migrated with nothing at the backup name').toBe(true)
    expect(report!.applied.length).toBeGreaterThan(0)
    expect(report!.verdict).toBe('success')
    expect(earlierNames(path)).toEqual([])
    expect(tmpNames(path)).toEqual([])
  })

  it('two starters that both find the same earlier copy: one sets it aside, the other keeps the first one\'s fresh copy, and both open', () => {
    const { path, backup, firstBytes } = wentBackAndWrote('written-before-two-starters')
    const orig = _backupPublish.setAsideAndReplace
    let fired = false
    let aReport
    let bReport
    // B has validated and measured the earlier copy; before it links it
    // aside, A starts, finds the same earlier copy, sets it aside and migrates.
    _backupPublish.setAsideAndReplace = (tmp, bak, identity) => {
      if (!fired) {
        fired = true
        const a = openNodeSqlite(path)
        try { aReport = runMigrations(a, { migrate: true }) } finally { a.close() }
      }
      return orig(tmp, bak, identity)
    }
    try {
      const b = openNodeSqlite(path)
      try { bReport = runMigrations(b, { migrate: true }) } finally { b.close() }
    } finally { _backupPublish.setAsideAndReplace = orig }
    expect(fired).toBe(true)
    expect(versionOf(path)).toBe(52)
    expect(aReport!.verdict).toBe('success')
    expect(bReport!.applied).toEqual([])
    const earlier = earlierNames(path)
    expect(earlier, 'the second starter set the first one\'s fresh copy aside too').toHaveLength(1)
    expect(readFileSync(join(dirname(path), earlier[0]!)).equals(firstBytes)).toBe(true)
    expect(holds(backup, 'written-before-two-starters')).toBe(true)
    expect(readVerdict(backup)?.verdict).toBe('success')
    expect(tmpNames(path)).toEqual([])
  })

  it('an earlier copy moved away while a starter checks it: the starter publishes its fresh copy at the empty name', () => {
    const { path, backup, firstBytes } = wentBackAndWrote('written-before-the-move')
    const movedTo = `${path}.moved-by-hand`
    const orig = _backupPublish.setAsideAndReplace
    let fired = false
    _backupPublish.setAsideAndReplace = (tmp, bak, identity) => {
      if (!fired) { fired = true; renameSync(bak, movedTo) }
      return orig(tmp, bak, identity)
    }
    let report
    try {
      const db = openNodeSqlite(path)
      try { report = runMigrations(db, { migrate: true }) } finally { db.close() }
    } finally { _backupPublish.setAsideAndReplace = orig }
    expect(fired).toBe(true)
    expect(versionOf(path)).toBe(52)
    expect(report!.verdict).toBe('success')
    expect(holds(backup, 'written-before-the-move')).toBe(true)
    expect(readFileSync(movedTo).equals(firstBytes)).toBe(true)
    expect(earlierNames(path)).toEqual([])
    expect(tmpNames(path)).toEqual([])
  })

  it('a run that finds the store advanced leaves an earlier copy where it was', () => {
    const { path, backup, firstBytes } = wentBackAndWrote('written-before-a-racing-migrator')
    const raw = openNodeSqlite(path)
    // Another migrator commits the whole ladder after this run read 37 and
    // before its snapshot: the snapshot is at the head.
    const db = withExec(raw, (sql, real) => {
      if (sql.startsWith('VACUUM INTO') && versionOf(path) === 37) {
        const other = openNodeSqlite(path)
        try { runMigrations(other, { migrate: true }) } finally { other.close() }
      }
      real(sql)
    })
    let report
    try { report = runMigrations(db, { migrate: true }) } finally { raw.close() }
    expect(versionOf(path)).toBe(52)
    expect(report!.applied).toEqual([])
    // The other migrator set the earlier copy aside and took its own; this
    // run touched nothing at the name.
    const earlier = earlierNames(path)
    expect(earlier).toHaveLength(1)
    expect(readFileSync(join(dirname(path), earlier[0]!)).equals(firstBytes)).toBe(true)
    expect(holds(backup, 'written-before-a-racing-migrator')).toBe(true)
    expect(readVerdict(backup)?.verdict).toBe('success')
    expect(tmpNames(path)).toEqual([])
  })
})

describe('D1162: the three measures that tell a copy of the store as it is', () => {
  const setAsideAfter = (write: (path: string) => void): void => {
    const { path, firstBytes } = wentBackAndWrote('unused', write)
    migrate(path)
    const earlier = earlierNames(path)
    expect(earlier, 'a copy that differs from the store was kept as if it held the store as it is').toHaveLength(1)
    expect(readFileSync(join(dirname(path), earlier[0]!)).equals(firstBytes)).toBe(true)
  }

  it('a row edited since (same count, same highest rowid, newer update): the copy is set aside', () => {
    setAsideAfter((path) => {
      const db = new DatabaseSync(path)
      try { db.prepare("UPDATE nodes SET summary = 'edited on beta.4', updated_at = 1795200000 WHERE rowid = 1").run() } finally { db.close() }
    })
  })

  it('a row deleted and another written with an older time (same count, same newest update, higher rowid): the copy is set aside', () => {
    setAsideAfter((path) => {
      const db = new DatabaseSync(path)
      try { db.prepare('DELETE FROM nodes WHERE rowid = 1').run() } finally { db.close() }
      beta4Writes(path, 'written-in-place-of-a-deleted-row', 1795186422.5)
    })
  })
})

describe('D1164: the backup name is never empty', () => {
  it('a set-aside that fails before the fresh copy lands leaves the earlier copy at the name, and the store unmigrated', () => {
    const { path, backup, firstBytes } = wentBackAndWrote('written-before-a-failed-set-aside')
    const firstVerdict = readFileSync(verdictPathFor(`${backup}`), 'utf8')
    const orig = _backupPublish.setAsideAndReplace
    // The fresh copy vanishes (disk trouble) between its validation and its rename.
    _backupPublish.setAsideAndReplace = (tmp, bak, identity) => { rmSync(tmp); return orig(tmp, bak, identity) }
    try {
      const db = openNodeSqlite(path)
      try { expect(() => runMigrations(db, { migrate: true })).toThrow(/ENOENT/) } finally { db.close() }
    } finally { _backupPublish.setAsideAndReplace = orig }
    expect(versionOf(path)).toBe(37)
    expect(existsSync(backup), 'the backup name was left empty').toBe(true)
    expect(readFileSync(backup).equals(firstBytes)).toBe(true)
    // The earlier name is a link to the same copy and carries its verdict.
    const earlier = earlierNames(path)
    expect(earlier).toHaveLength(1)
    expect(readFileSync(verdictPathFor(join(dirname(path), earlier[0]!)), 'utf8')).toBe(firstVerdict)
    expect(tmpNames(path)).toEqual([])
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
