import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync,
  writeFileSync, readFileSync, readdirSync, statSync, copyFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openNodeSqlite, pragmaRows, pragmaValue, setPragma } from '../../src/persistence/node-sqlite.js'
import { runMigrations } from '../../src/persistence/migrations.js'
import { migrations, maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import {
  readVerdict, verdictPathFor, listMigrationBackups,
} from '../../src/persistence/backup-verdict.js'
import { sweepMigrationBackups, removeStore } from '../../src/tools/stores.js'
import { climbTo44 } from '../helpers/store-at-44.js'
import { spawnNodeTs } from '../helpers/cli-spawn.js'

// D59, restated by the owner 2026-10-08 (D256): "the goal is to always
// have a backup before any migration or schema update." The copy used to
// be taken only ahead of a destructive step, so the additive 025-027 ran
// bare on every store that crossed them.
describe('every pending migration runs behind a backup (D59, D256)', () => {
  let dir: string
  // realpath: a wrapped DatabaseSync reports location(), which resolves
  // symlinks (macOS /var -> /private/var), so name the dir as it resolves.
  beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-migbak-'))) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  /** A store with journal rows whose pending set is ADDITIVE ONLY: the
   *  head schema rewound to the newest destructive step. Every migration
   *  above it is idempotent DDL, so replaying them is the real ladder. */
  function storeWithAdditiveOnlyPending(): { path: string; from: number } {
    const lastDestructive = Math.max(...migrations.filter((m) => m.kind === 'destructive').map((m) => m.version))
    expect(lastDestructive, 'no additive migration sits above the newest destructive one').toBeLessThan(maxSupportedVersion)
    const path = join(dir, 'treecontext.db')
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    runMigrations(db, { migrate: true })
    for (const f of [`${path}.pre-migration-v0.bak`]) rmSync(f, { force: true })
    raw.prepare("INSERT INTO trees (tree_id, namespace, ensemble_index, created_at) VALUES (1, 'project', 0, 0)").run()
    const ins = raw.prepare("INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at) VALUES (?, 1, ?, '', 0, 0)")
    for (let i = 0; i < 7; i++) ins.run(`n-${i}`, `entry ${i}`)
    setPragma(raw, `user_version = ${lastDestructive}`)
    raw.close()
    return { path, from: lastDestructive }
  }

  it('an additive-only pending set is copied aside first, with a success verdict', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const report = runMigrations(openNodeSqlite(raw), { migrate: true })
    raw.close()
    expect(report.applied.length).toBeGreaterThan(0)
    expect(report.applied.every((a) => a.kind === 'additive')).toBe(true)
    expect(report.backupPath, 'additive runs bare again').toBe(`${path}.pre-migration-v${from}.bak`)
    expect(existsSync(report.backupPath!)).toBe(true)
    // The copy is the PRE-migration state, rows and all.
    const bak = new DatabaseSync(report.backupPath!, { readOnly: true })
    try {
      expect(pragmaValue(bak, 'user_version')).toBe(from)
      expect((bak.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c).toBe(7)
    } finally {
      bak.close()
    }
    // A verdict, so the sweep can reclaim it like any other backup.
    expect(report.verdict).toBe('success')
    expect(readVerdict(report.backupPath!)?.verdict).toBe('success')
  })

  it('a writer active between the backup and the verdict costs no row and fails no verdict', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    // A second connection writes the moment the backup is taken — the
    // window an additive (non-exclusive) run leaves open.
    let wrote = 0
    const writer = (): void => {
      const w2 = new DatabaseSync(path)
      try {
        const ins = w2.prepare("INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at) VALUES (?, 1, ?, '', 0, 0)")
        for (let i = 0; i < 5; i++) { ins.run(`late-${i}`, `written during the migration ${i}`); wrote++ }
      } finally {
        w2.close()
      }
    }
    const watched = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            target.exec(sql)
            if (sql.startsWith('VACUUM INTO')) writer()
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })
    const report = runMigrations(watched, { migrate: true })
    expect(wrote).toBe(5)
    expect(report.backupPath).toBe(`${path}.pre-migration-v${from}.bak`)
    expect(report.verdict, 'a session writing through the window was read as a loss').toBe('success')
    expect((raw.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c).toBe(12)
    raw.close()
    const record = readVerdict(report.backupPath!)
    expect(record).toMatchObject({ verdict: 'success', backupEntries: 7, migratedEntries: 12 })
  })

  it('a backup row missing from the migrated store fails the verdict, counts notwithstanding', async () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    runMigrations(openNodeSqlite(raw), { migrate: true })
    // One row gone, two others added: equal-or-greater count, not contained.
    raw.prepare("DELETE FROM nodes WHERE node_id = 'n-0'").run()
    raw.prepare("INSERT INTO nodes (node_id, tree_id, content, summary, created_at, updated_at) VALUES ('x-1', 1, 'a', '', 0, 0), ('x-2', 1, 'b', '', 0, 0)").run()
    const { recordCompletionVerdict } = await import('../../src/persistence/migrations.js')
    const errors: string[] = []
    const orig = console.error
    console.error = (...a: unknown[]) => { errors.push(a.join(' ')) }
    try {
      expect(recordCompletionVerdict(openNodeSqlite(raw), `${path}.pre-migration-v${from}.bak`, from)).toBe('failed')
    } finally {
      console.error = orig
      raw.close()
    }
    expect(readVerdict(`${path}.pre-migration-v${from}.bak`)).toMatchObject({ verdict: 'failed', missingEntries: 1 })
    // The advice never sends the operator to overwrite rows written since.
    expect(errors.join('\n')).toMatch(/only if nothing has been written since the migration began/)
  })

  it('a store at the head takes no backup', () => {
    const path = join(dir, 'treecontext.db')
    const raw = new DatabaseSync(path)
    runMigrations(openNodeSqlite(raw), { migrate: true })
    const report = runMigrations(openNodeSqlite(raw), { migrate: true })
    raw.close()
    expect(report.applied).toEqual([])
    expect(report.backupPath).toBeUndefined()
  })

  it('an in-memory database has nothing to copy beside and still migrates', () => {
    const raw = new DatabaseSync(':memory:')
    const report = runMigrations(openNodeSqlite(raw), { migrate: true })
    raw.close()
    expect(report.to).toBe(maxSupportedVersion)
    expect(report.backupPath).toBeUndefined()
  })

  // ── Finding #3: pre-migration backup validation & atomic publication ──

  it('keeps an empty 0-byte remnant aside as suspect and writes a valid v37 backup (#3)', () => {
    const path = join(dir, 'treecontext.db')
    climbTo44(path, 37)
    const db = openNodeSqlite(path)
    try {
      db.exec("INSERT INTO trees(tree_id,namespace,ensemble_index,created_at) VALUES(99,'probe',0,1)")
      db.exec(`WITH RECURSIVE nums(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM nums WHERE n<200)
        INSERT INTO nodes(node_id,tree_id,created_at,updated_at,content) SELECT 'S1-'||n,99,n,n,'note '||n FROM nums`)
      const backup = `${path}.pre-migration-v37.bak`
      writeFileSync(backup, '')

      const report = runMigrations(db, {})

      expect(pragmaValue(db, 'user_version')).toBe(maxSupportedVersion)
      expect((db.prepare('SELECT count(*) AS n FROM nodes').get() as { n: number }).n).toBe(200)
      expect(report.backupPath).toBe(backup)
      expect(report.verdict).toBe('success')

      // The published backup is a valid v37 snapshot holding all 200 rows.
      expect(statSync(backup).size).toBeGreaterThan(0)
      const bak = new DatabaseSync(backup, { readOnly: true })
      try {
        expect(pragmaValue(bak, 'user_version')).toBe(37)
        expect(pragmaRows(bak, 'integrity_check')).toEqual([{ integrity_check: 'ok' }])
        expect((bak.prepare('SELECT count(*) AS n FROM nodes').get() as { n: number }).n).toBe(200)
      } finally {
        bak.close()
      }

      // The 0-byte remnant was kept aside under a suspect name, never deleted.
      const suspects = readdirSync(dir).filter((f) => f.startsWith('treecontext.db.pre-migration-v37.bak.suspect'))
      expect(suspects).toHaveLength(1)
      expect(statSync(join(dir, suspects[0]!)).size).toBe(0)
      // No temp files left behind.
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    } finally {
      db.close()
    }
  })

  it('keeps corrupt, wrong-version, missing-schema, and integrity-failing remnants aside as suspect (#3)', () => {
    for (const [label, poison] of [
      ['garbage bytes', (bak: string) => { writeFileSync(bak, 'not a sqlite file') }],
      ['wrong schema version', (bak: string, src: string) => {
        copyFileSync(src, bak)
        const d = new DatabaseSync(bak)
        setPragma(d, `user_version = ${maxSupportedVersion}`)
        d.close()
      }],
      ['missing nodes table', (bak: string) => {
        const d = new DatabaseSync(bak)
        d.exec('CREATE TABLE other (x TEXT); PRAGMA user_version = 37')
        d.close()
      }],
      ['corrupt b-tree page (opens, fails integrity_check)', (bak: string, src: string) => {
        const s = new DatabaseSync(src)
        s.exec(`VACUUM INTO '${bak.replaceAll("'", "''")}'`)
        s.close()
        const buf = readFileSync(bak)
        buf.fill(0x55, 8192, 12288)
        writeFileSync(bak, buf)
      }],
    ] as Array<[string, (bak: string, src: string) => void]>) {
      const sub = mkdtempSync(join(dir, 'suspect-'))
      const path = join(sub, 'treecontext.db')
      climbTo44(path, 37)
      const seed = new DatabaseSync(path)
      seed.exec("INSERT INTO trees(tree_id,namespace,ensemble_index,created_at) VALUES(1,'project',0,1)")
      seed.exec("INSERT INTO nodes(node_id,tree_id,created_at,updated_at,content) VALUES('n1',1,1,1,'hello')")
      pragmaRows(seed, 'wal_checkpoint(TRUNCATE)')
      seed.close()

      const backup = `${path}.pre-migration-v37.bak`
      poison(backup, path)
      const originalSuspectBytes = readFileSync(backup)

      const db = openNodeSqlite(path)
      try {
        const report = runMigrations(db, {})
        expect(report.verdict, label).toBe('success')
        const bak = new DatabaseSync(backup, { readOnly: true })
        try {
          expect(pragmaValue(bak, 'user_version'), label).toBe(37)
          expect(pragmaRows(bak, 'integrity_check'), label).toEqual([{ integrity_check: 'ok' }])
        } finally {
          bak.close()
        }
        const suspects = readdirSync(sub).filter((f) => f.startsWith('treecontext.db.pre-migration-v37.bak.suspect'))
        expect(suspects, label).toHaveLength(1)
        expect(readFileSync(join(sub, suspects[0]!)).equals(originalSuspectBytes), label).toBe(true)
      } finally {
        db.close()
      }
    }
  })

  it('refuses to migrate when VACUUM INTO fails, even if a partial file was created (#3)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    const backup = `${path}.pre-migration-v${from}.bak`
    const failing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            if (sql.startsWith('VACUUM INTO')) {
              const m = /VACUUM INTO '([^']+)'/.exec(sql)
              if (m) writeFileSync(m[1]!, '') // partial target left by failing VACUUM
              throw Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 })
            }
            target.exec(sql)
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })
    try {
      expect(() => runMigrations(failing, { migrate: true })).toThrow(/disk is full/)
      expect(pragmaValue(raw, 'user_version')).toBe(from)
      expect(existsSync(backup)).toBe(false)
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    } finally {
      raw.close()
    }
  })

  it('publishes atomically without overwriting a concurrent starter’s completed backup (#3)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    const backup = `${path}.pre-migration-v${from}.bak`
    let competitorBytes: Buffer | undefined

    const racing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            target.exec(sql)
            if (sql.startsWith('VACUUM INTO')) {
              // Simulate a concurrent starter publishing a valid backup right
              // before our own atomic publish step.
              const compTmp = `${backup}.competitor`
              const cdb = new DatabaseSync(path)
              cdb.exec(`VACUUM INTO '${compTmp.replaceAll("'", "''")}'`)
              cdb.close()
              // Modify one node in the competitor copy so bytes differ from ours.
              const edit = new DatabaseSync(compTmp)
              edit.prepare("DELETE FROM nodes WHERE node_id = 'n-0'").run()
              pragmaRows(edit, 'wal_checkpoint(TRUNCATE)')
              edit.close()
              competitorBytes = readFileSync(compTmp)
              copyFileSync(compTmp, backup)
              rmSync(compTmp, { force: true })
            }
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })

    try {
      const report = runMigrations(racing, { migrate: true })
      expect(pragmaValue(raw, 'user_version')).toBe(maxSupportedVersion)
      expect(report.backupPath).toBe(backup)
      expect(report.verdict).toBeUndefined()
      expect(competitorBytes).toBeDefined()
      // The competitor's completed backup was kept byte-for-byte.
      expect(readFileSync(backup).equals(competitorBytes!)).toBe(true)
      expect(existsSync(verdictPathFor(backup))).toBe(false)
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    } finally {
      raw.close()
    }
  })

  // ── Finding #10: orphan verdict cleanup & snapshot identity binding ──

  it('removes a stranded orphan verdict before publishing a replacement backup (#10)', () => {
    const fixtureDir = resolve('tests/fixtures/installs/0.1.0-beta.4/unnamed-runs')
    const home = mkdtempSync(join(dir, 'home-'))
    const stores = join(home, '.treecontext', 'stores')
    const path = join(stores, 'review', 'treecontext.db')
    const backup = `${path}.pre-migration-v37.bak`
    mkdirSync(dirname(path), { recursive: true })
    copyFileSync(join(fixtureDir, 'runs-1-named-1', 'treecontext.db'), path)

    // Generation 1 succeeds and writes a bound success verdict.
    const first = openNodeSqlite(path)
    try { expect(runMigrations(first).verdict).toBe('success') } finally { first.close() }
    const v1 = readVerdict(backup)
    expect(v1?.verdict).toBe('success')
    expect(v1?.backupEntries).toBe(4)
    expect(v1?.backupSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(v1?.backupSizeBytes).toBe(statSync(backup).size)

    // A sweep removed generation 1's backup, then stopped before unlinking its sidecar.
    rmSync(backup)
    expect(existsSync(verdictPathFor(backup))).toBe(true)

    // Operator restores a different, 20-entry v37 store; upgrade dies mid-migration.
    copyFileSync(join(fixtureDir, 'runs-mixed', 'treecontext.db'), path)
    const opener = resolve('tests/helpers/store-opener.ts')
    expect(spawnNodeTs(opener, [path, '--die-in-capture-seq'], { home }).status).toBeNull()

    const copy = new DatabaseSync(backup, { readOnly: true })
    try { expect(copy.prepare('SELECT count(*) AS n FROM nodes').get()).toEqual({ n: 20 }) } finally { copy.close() }
    // The orphan sidecar from generation 1 was cleared before publishing generation 2's backup.
    expect(existsSync(verdictPathFor(backup))).toBe(false)

    // Retry keeps generation 2's backup and records no verdict.
    const retry = openNodeSqlite(path)
    try {
      expect(retry.prepare('PRAGMA user_version').get()).toEqual({ user_version: 37 })
      expect(runMigrations(retry).verdict).toBeUndefined()
    } finally { retry.close() }

    expect(readVerdict(backup)).toBeNull()
    const dry = sweepMigrationBackups(stores)
    const item = dry.items.find((i) => i.backup.path === backup)
    expect(item?.eligible).toBe(false)
    expect(item?.reason).toBe('no migration verdict')
    // A --yes sweep keeps the unverified replacement backup intact.
    const swept = sweepMigrationBackups(stores, { dryRun: false })
    expect(swept.deleted).toEqual([])
    expect(existsSync(backup)).toBe(true)
  })

  it('rejects a bound success verdict whose snapshot identity does not match the backup (#10)', () => {
    const fixtureDir = resolve('tests/fixtures/installs/0.1.0-beta.4/unnamed-runs')
    const stores = join(dir, 'stores')
    const storeA = join(stores, 'alpha')
    const storeCopy = join(stores, 'copied')
    mkdirSync(storeA, { recursive: true })
    mkdirSync(storeCopy, { recursive: true })
    const dbPath = join(storeA, 'treecontext.db')
    const backup = `${dbPath}.pre-migration-v37.bak`
    copyFileSync(join(fixtureDir, 'runs-1-named-1', 'treecontext.db'), dbPath)

    const db = openNodeSqlite(dbPath)
    try { expect(runMigrations(db).verdict).toBe('success') } finally { db.close() }

    // Copying the backup + verdict pair to another directory preserves the
    // content identity (travels under move/copy).
    const copiedDb = join(storeCopy, 'treecontext.db')
    const copiedBak = `${copiedDb}.pre-migration-v37.bak`
    copyFileSync(dbPath, copiedDb)
    copyFileSync(backup, copiedBak)
    copyFileSync(verdictPathFor(backup), verdictPathFor(copiedBak))
    expect(readVerdict(copiedBak)?.verdict).toBe('success')
    expect(sweepMigrationBackups(stores, { store: 'copied' }).items[0]?.eligible).toBe(true)

    // Replace the backup bytes at `backup` with a different valid v37 snapshot
    // while leaving the earlier bound verdict file on disk.
    copyFileSync(join(fixtureDir, 'runs-mixed', 'treecontext.db'), backup)

    expect(readVerdict(backup)).toBeNull()
    expect(listMigrationBackups(storeA)[0]?.verdict).toBeNull()

    const dry = sweepMigrationBackups(stores, { store: 'alpha' })
    expect(dry.items).toHaveLength(1)
    expect(dry.items[0]!.eligible).toBe(false)
    expect(dry.items[0]!.reason).toBe('no migration verdict')

    const swept = sweepMigrationBackups(stores, { dryRun: false, store: 'alpha' })
    expect(swept.deleted).toEqual([])
    expect(existsSync(backup)).toBe(true)

    // stores rm also treats a mismatched-verdict backup as a live rollback and spares it.
    const rm = removeStore(storeA, stores)
    expect(rm.took).toEqual([])
    expect(rm.spared.map((b) => b.path)).toEqual([backup])
    expect(existsSync(backup)).toBe(true)
  })
})
