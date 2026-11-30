import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync,
  writeFileSync, readFileSync, readdirSync, statSync, copyFileSync,
  linkSync, unlinkSync, utimesSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { openNodeSqlite, pragmaRows, pragmaValue, setPragma } from '../../src/persistence/node-sqlite.js'
import { runMigrations, _backupPublish } from '../../src/persistence/migrations.js'
import { migrations, maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import {
  backupIdentity, readVerdict, writeVerdict, verdictPathFor, listMigrationBackups,
} from '../../src/persistence/backup-verdict.js'
import {
  listStores, describeStore, sweepMigrationBackups, removeStore, pruneStrayStores,
} from '../../src/tools/stores.js'
import { climbTo44 } from '../helpers/store-at-44.js'
import { spawnNodeTs } from '../helpers/cli-spawn.js'
import { KILLED_STATUS, OPENER_KILL_MARK } from '../helpers/opener-killed.js'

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

  it('never destroys a concurrent starter’s completed backup: one that differs from the store as this run copied it is set aside whole (#3, D1160)', () => {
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
              // Simulate a concurrent starter publishing a valid backup atomically
              // via link+unlink right before our own publish step.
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
              linkSync(compTmp, backup)
              unlinkSync(compTmp)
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
      expect(competitorBytes).toBeDefined()
      // The competitor's copy lacks a row the store holds: it is kept
      // byte-for-byte under an earlier name, and this run's copy, with its
      // verdict, takes the backup name.
      const earlier = readdirSync(dir).filter((f) => f.includes('.bak.earlier-'))
      expect(earlier).toHaveLength(1)
      expect(readFileSync(join(dir, earlier[0]!)).equals(competitorBytes!)).toBe(true)
      expect(readFileSync(backup).equals(competitorBytes!)).toBe(false)
      expect(report.verdict).toBe('success')
      expect(readdirSync(dir).filter((f) => f.includes('.suspect-'))).toEqual([])
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    } finally {
      raw.close()
    }
  })

  it('rejects and quarantines an invalid concurrent starter’s linked backup instead of relying on it unvalidated', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    const backup = `${path}.pre-migration-v${from}.bak`
    const bogusContent = Buffer.from('corrupt competitor backup payload')
    let injected = false

    const racing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            target.exec(sql)
            if (sql.startsWith('VACUUM INTO') && !injected) {
              injected = true
              // Competitor atomically links an INVALID file at backupPath
              // right before our publish; the loser must validate it on retry,
              // quarantine it as suspect, and publish its own valid backup.
              const compTmp = `${backup}.competitor-bad`
              writeFileSync(compTmp, bogusContent)
              linkSync(compTmp, backup)
              unlinkSync(compTmp)
            }
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })

    try {
      const report = runMigrations(racing, { migrate: true })
      expect(injected).toBe(true)
      expect(pragmaValue(raw, 'user_version')).toBe(maxSupportedVersion)
      expect(report.backupPath).toBe(backup)
      expect(report.verdict).toBe('success')
      // Published backup is a valid snapshot with all 7 rows, NOT the competitor's junk.
      const bak = new DatabaseSync(backup, { readOnly: true })
      try {
        expect(pragmaValue(bak, 'user_version')).toBe(from)
        expect(pragmaRows(bak, 'integrity_check')).toEqual([{ integrity_check: 'ok' }])
        expect((bak.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c).toBe(7)
      } finally {
        bak.close()
      }
      // Competitor's invalid file was quarantined, not deleted.
      const suspects = readdirSync(dir).filter((f) => f.startsWith(`treecontext.db.pre-migration-v${from}.bak.suspect-`))
      expect(suspects).toHaveLength(1)
      expect(readFileSync(join(dir, suspects[0]!)).equals(bogusContent)).toBe(true)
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
    const killed = spawnNodeTs(opener, [path, '--die-in-capture-seq'], { home })
    expect(killed.stderr).toContain(OPENER_KILL_MARK)
    expect(killed.status, killed.stderr).toBe(KILLED_STATUS)

    const copy = new DatabaseSync(backup, { readOnly: true })
    try { expect(copy.prepare('SELECT count(*) AS n FROM nodes').get()).toEqual({ n: 20 }) } finally { copy.close() }
    // The orphan sidecar from generation 1 was cleared before publishing generation 2's backup.
    expect(existsSync(verdictPathFor(backup))).toBe(false)

    // Nothing was written since generation 2's copy: it holds the store as
    // it is (D1162), so the retry keeps it byte for byte and records its
    // verdict against it; nothing is set aside.
    const gen2Bytes = readFileSync(backup)
    const retry = openNodeSqlite(path)
    try {
      expect(retry.prepare('PRAGMA user_version').get()).toEqual({ user_version: 37 })
      expect(runMigrations(retry).verdict).toBe('success')
    } finally { retry.close() }

    expect(readFileSync(backup).equals(gen2Bytes)).toBe(true)
    expect(readVerdict(backup)).toMatchObject({ verdict: 'success', backupEntries: 20 })
    expect(readdirSync(dirname(path)).filter((f) => f.includes('.bak.earlier-'))).toEqual([])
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
    // (different file size) while leaving the earlier bound verdict file on disk.
    copyFileSync(join(fixtureDir, 'runs-mixed', 'treecontext.db'), backup)

    const sizeCheckHashSpy = vi.spyOn(backupIdentity, 'of')
    try {
      expect(readVerdict(backup)).toBeNull()
      expect(listMigrationBackups(storeA)[0]?.verdict).toBeNull()
      expect(sizeCheckHashSpy).toHaveBeenCalledTimes(0)
    } finally {
      sizeCheckHashSpy.mockRestore()
    }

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

  // ── Round-2 review items 1–6 ──────────────────────────────────────────

  it('listings hash nothing and a deleting sweep hashes each deleted backup exactly once (item 1)', () => {
    const fixtureDir = resolve('tests/fixtures/installs/0.1.0-beta.4/unnamed-runs')
    const stores = join(dir, 'stores-cost')
    const storeA = join(stores, 'alpha')
    const storeB = join(stores, 'beta')
    const storeC = join(stores, 'gamma')
    for (const s of [storeA, storeB, storeC]) {
      mkdirSync(s, { recursive: true })
      copyFileSync(join(fixtureDir, 'runs-1-named-1', 'treecontext.db'), join(s, 'treecontext.db'))
      const d = openNodeSqlite(join(s, 'treecontext.db'))
      try { expect(runMigrations(d).verdict).toBe('success') } finally { d.close() }
    }
    // Make gamma unverified (no sidecar) so sweep refuses it without hashing it.
    rmSync(verdictPathFor(join(storeC, 'treecontext.db.pre-migration-v37.bak')))

    const hashSpy = vi.spyOn(backupIdentity, 'of')
    try {
      // Every read/listing path checks size only — zero SHA-256 passes.
      expect(listMigrationBackups(storeA)[0]?.verdict).toBe('success')
      expect(listStores(stores)).toHaveLength(3)
      expect(describeStore(storeB, 'beta').backups[0]?.verdict).toBe('success')
      const dry = sweepMigrationBackups(stores, { dryRun: true })
      expect(dry.items.filter((i) => i.eligible)).toHaveLength(2)
      expect(hashSpy).toHaveBeenCalledTimes(0)

      // Deleting sweep hashes each deleted backup (alpha and beta) exactly once,
      // and never hashes the refused backup (gamma).
      const swept = sweepMigrationBackups(stores, { dryRun: false })
      expect(swept.deleted).toHaveLength(2)
      expect(hashSpy).toHaveBeenCalledTimes(2)
    } finally {
      hashSpy.mockRestore()
    }
  })

  it('same-size different-bytes swap passes cheap listing and is blocked by SHA-256 on sweep, rm, and prune (items 1 & 2)', () => {
    const stores = join(dir, 'stores-samesize')
    const homeBase = 'testhome'
    const strayName = `${homeBase}-abc123`
    const makeMigratedStore = (name: string): { storeDir: string; dbPath: string; bakPath: string } => {
      const storeDir = join(stores, name)
      mkdirSync(storeDir, { recursive: true })
      const dbPath = join(storeDir, 'treecontext.db')
      const lastDestructive = Math.max(...migrations.filter((m) => m.kind === 'destructive').map((m) => m.version))
      const raw = new DatabaseSync(dbPath)
      runMigrations(openNodeSqlite(raw), { migrate: true })
      rmSync(`${dbPath}.pre-migration-v0.bak`, { force: true })
      rmSync(verdictPathFor(`${dbPath}.pre-migration-v0.bak`), { force: true })
      raw.prepare("INSERT INTO trees (tree_id, namespace, ensemble_index, created_at) VALUES (1, 'project', 0, 0)").run()
      raw.prepare("INSERT INTO nodes (node_id, tree_id, is_leaf, content, summary, created_at, updated_at) VALUES ('n-0', 1, 0, 'original-payload-AAAA', '', 0, 0)").run()
      setPragma(raw, `user_version = ${lastDestructive}`)
      raw.close()

      const mig = openNodeSqlite(dbPath)
      let bakPath: string
      try {
        const rep = runMigrations(mig, { migrate: true })
        expect(rep.verdict).toBe('success')
        bakPath = rep.backupPath!
      } finally {
        mig.close()
      }
      return { storeDir, dbPath, bakPath }
    }

    const swapSameSize = (bakPath: string): Buffer => {
      const origSize = statSync(bakPath).size
      const copy = `${bakPath}.swap`
      copyFileSync(bakPath, copy)
      const edit = new DatabaseSync(copy)
      edit.prepare("UPDATE nodes SET content = 'tampered-payload-ZZZZ' WHERE node_id = 'n-0'").run()
      pragmaRows(edit, 'wal_checkpoint(TRUNCATE)')
      edit.close()
      expect(statSync(copy).size).toBe(origSize)
      const swappedBytes = readFileSync(copy)
      copyFileSync(copy, bakPath)
      rmSync(copy, { force: true })
      return swappedBytes
    }

    const s1 = makeMigratedStore('alpha')
    const s2 = makeMigratedStore(strayName)
    const swapped1 = swapSameSize(s1.bakPath)
    const swapped2 = swapSameSize(s2.bakPath)

    const hashSpy = vi.spyOn(backupIdentity, 'of')
    try {
      // Cheap listing sees matching size and hashes nothing.
      expect(listMigrationBackups(s1.storeDir)[0]?.verdict).toBe('success')
      expect(hashSpy).toHaveBeenCalledTimes(0)

      // Sweep --yes runs SHA-256 right before unlink, catches the mismatch, and spares the backup.
      const swept = sweepMigrationBackups(stores, { dryRun: false, store: 'alpha' })
      expect(swept.deleted).toEqual([])
      expect(swept.failed).toHaveLength(1)
      expect(existsSync(s1.bakPath)).toBe(true)
      expect(readFileSync(s1.bakPath).equals(swapped1)).toBe(true)
      expect(hashSpy).toHaveBeenCalledTimes(1)

      // stores rm runs SHA-256 before deleting and spares the tampered backup.
      hashSpy.mockClear()
      const rm = removeStore(s1.storeDir, stores)
      expect(rm.took).toEqual([])
      expect(rm.spared.map((b) => b.path)).toEqual([s1.bakPath])
      expect(existsSync(s1.bakPath)).toBe(true)
      expect(hashSpy).toHaveBeenCalledTimes(1)

      // stores prune (dry-run hashes nothing; --yes hashes once and spares the tampered backup).
      hashSpy.mockClear()
      const pruneDry = pruneStrayStores(stores, { dryRun: true, homeBasename: homeBase })
      expect(pruneDry.candidates.map((c) => c.name)).toEqual([strayName])
      expect(hashSpy).toHaveBeenCalledTimes(0)

      const pruned = pruneStrayStores(stores, { dryRun: false, homeBasename: homeBase })
      expect(pruned.deleted).toEqual([])
      expect(pruned.spared).toHaveLength(1)
      expect(pruned.spared[0]!.backups.map((b) => b.path)).toEqual([s2.bakPath])
      expect(existsSync(s2.bakPath)).toBe(true)
      expect(readFileSync(s2.bakPath).equals(swapped2)).toBe(true)
      expect(hashSpy).toHaveBeenCalledTimes(1)
    } finally {
      hashSpy.mockRestore()
    }
  })

  it('old verdicts without size/hash require backupEntries to match backup node count on the delete path only (item 3)', () => {
    const fixtureDir = resolve('tests/fixtures/installs/0.1.0-beta.4/unnamed-runs')
    const stores = join(dir, 'stores-legacy')
    const mismatchDir = join(stores, 'legacy-mismatch')
    const matchDir = join(stores, 'legacy-match')
    mkdirSync(mismatchDir, { recursive: true })
    mkdirSync(matchDir, { recursive: true })

    // Seed two migrated stores, then replace each sidecar with a 71e09c5-era
    // legacy verdict (no backupSizeBytes, no backupSha256).
    const setupLegacy = (storeDir: string, fixture: string, recordedEntries: number): string => {
      const dbPath = join(storeDir, 'treecontext.db')
      copyFileSync(join(fixtureDir, fixture, 'treecontext.db'), dbPath)
      const d = openNodeSqlite(dbPath)
      let bakPath: string
      try {
        bakPath = runMigrations(d).backupPath!
      } finally {
        d.close()
      }
      // Overwrite sidecar with exact 71e09c5 legacy shape (no backupSizeBytes/backupSha256).
      writeVerdict(bakPath, {
        version: 1,
        verdict: 'success',
        backupEntries: recordedEntries,
        migratedEntries: recordedEntries,
        from: 37,
        to: maxSupportedVersion,
        recordedAt: 1700000000,
      })
      return bakPath
    }

    // runs-mixed has 20 entries; legacy verdict falsely claims 4 (as if left from runs-1-named-1).
    const mismatchBak = setupLegacy(mismatchDir, 'runs-mixed', 4)
    // runs-1-named-1 has 4 entries; legacy verdict accurately records 4.
    const matchBak = setupLegacy(matchDir, 'runs-1-named-1', 4)

    const hashSpy = vi.spyOn(backupIdentity, 'of')
    try {
      // Cheap read path does NOT open SQLite or hash — both list as success.
      expect(listMigrationBackups(mismatchDir)[0]?.verdict).toBe('success')
      expect(listMigrationBackups(matchDir)[0]?.verdict).toBe('success')
      expect(hashSpy).toHaveBeenCalledTimes(0)

      // Delete path checks SELECT COUNT(*) FROM nodes against backupEntries (no SHA-256).
      expect(readVerdict(mismatchBak, { verifyContent: true })).toBeNull()
      expect(readVerdict(matchBak, { verifyContent: true })?.verdict).toBe('success')
      expect(hashSpy).toHaveBeenCalledTimes(0)

      // Sweep --yes deletes the matching legacy backup and refuses the mismatched one.
      const swept = sweepMigrationBackups(stores, { dryRun: false })
      expect(swept.deleted.map((i) => i.store)).toEqual(['legacy-match'])
      expect(swept.failed.map((f) => f.item.store)).toEqual(['legacy-mismatch'])
      expect(existsSync(matchBak)).toBe(false)
      expect(existsSync(mismatchBak)).toBe(true)

      // stores rm also refuses to delete the mismatched legacy backup and spares it.
      const rm = removeStore(mismatchDir, stores)
      expect(rm.took).toEqual([])
      expect(rm.spared.map((b) => b.path)).toEqual([mismatchBak])
      expect(existsSync(mismatchBak)).toBe(true)
      expect(hashSpy).toHaveBeenCalledTimes(0)
    } finally {
      hashSpy.mockRestore()
    }
  })

  it('cleans stale own-pattern .tmp leftovers older than 1 day at next backup, keeping recent .tmp, foreign .tmp, and suspects (item 4)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const staleOwnTmp = join(dir, `treecontext.db.pre-migration-v${from}.bak.99999.aabbccddeeff.tmp`)
    const recentOwnTmp = join(dir, `treecontext.db.pre-migration-v${from}.bak.88888.112233445566.tmp`)
    const foreignTmp = join(dir, 'treecontext.db.pre-migration-v37.bak.tmp')
    const oldSuspect = join(dir, `treecontext.db.pre-migration-v${from}.bak.suspect-1700000000000-deadbeef`)

    writeFileSync(staleOwnTmp, 'stale crashed vacuum')
    writeFileSync(recentOwnTmp, 'recent vacuum in progress')
    writeFileSync(foreignTmp, 'unrelated temp file')
    writeFileSync(oldSuspect, 'old suspect copy')

    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000)
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000)
    utimesSync(staleOwnTmp, twoDaysAgo, twoDaysAgo)
    utimesSync(recentOwnTmp, oneHourAgo, oneHourAgo)
    utimesSync(foreignTmp, twoDaysAgo, twoDaysAgo)
    utimesSync(oldSuspect, twoDaysAgo, twoDaysAgo)

    const raw = new DatabaseSync(path)
    try {
      const report = runMigrations(openNodeSqlite(raw), { migrate: true })
      expect(report.verdict).toBe('success')
    } finally {
      raw.close()
    }

    expect(existsSync(staleOwnTmp), 'stale own-pattern .tmp > 1 day must be cleaned').toBe(false)
    expect(existsSync(recentOwnTmp), 'recent own-pattern .tmp <= 1 day must be kept').toBe(true)
    expect(existsSync(foreignTmp), 'foreign .tmp must never be deleted').toBe(true)
    expect(existsSync(oldSuspect), 'suspect files must never be deleted automatically').toBe(true)

    // Sweep --yes also never touches suspect files or temp files.
    const stores = join(dir, 'stores-leftovers')
    const sDir = join(stores, 'alpha')
    mkdirSync(sDir, { recursive: true })
    copyFileSync(path, join(sDir, 'treecontext.db'))
    const sweepSuspect = join(sDir, `treecontext.db.pre-migration-v${from}.bak.suspect-1700000000000-deadbeef`)
    writeFileSync(sweepSuspect, 'old suspect copy')
    utimesSync(sweepSuspect, twoDaysAgo, twoDaysAgo)
    sweepMigrationBackups(stores, { dryRun: false })
    expect(existsSync(sweepSuspect), 'sweep must never delete suspect files').toBe(true)
  })

  it('pre-publish unlink removes an existing orphan verdict BEFORE backupPath is linked (item 5)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const backup = `${path}.pre-migration-v${from}.bak`
    const sidecar = verdictPathFor(backup)
    writeVerdict(backup, {
      version: 1, verdict: 'success', backupEntries: 1, migratedEntries: 1,
      from, to: maxSupportedVersion, recordedAt: 0,
    })
    expect(existsSync(sidecar)).toBe(true)

    let sidecarPresentAtPublish: boolean | undefined
    const origPublish = _backupPublish.publishExclusive
    const spy = vi.spyOn(_backupPublish, 'publishExclusive').mockImplementation((tmpPath, target) => {
      sidecarPresentAtPublish = existsSync(verdictPathFor(target))
      return origPublish(tmpPath, target)
    })

    const raw = new DatabaseSync(path)
    try {
      const report = runMigrations(openNodeSqlite(raw), { migrate: true })
      expect(report.verdict).toBe('success')
      expect(sidecarPresentAtPublish, 'orphan sidecar must already be gone before linkSync publishes backupPath').toBe(false)
    } finally {
      spy.mockRestore()
      raw.close()
    }
  })

  it('post-link unlink removes a stale verdict written in the window between pre-publish cleanup and linkSync (item 5)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const backup = `${path}.pre-migration-v${from}.bak`
    const sidecar = verdictPathFor(backup)

    const origPublish = _backupPublish.publishExclusive
    const spy = vi.spyOn(_backupPublish, 'publishExclusive').mockImplementation((tmpPath, target) => {
      // Simulate a delayed writer from an earlier generation dropping a stale
      // sidecar AFTER the pre-publish removeOrphanVerdict ran and BEFORE our link.
      writeVerdict(target, {
        version: 1, verdict: 'success', backupEntries: 1, migratedEntries: 1,
        from, to: maxSupportedVersion, recordedAt: 0,
      })
      return origPublish(tmpPath, target)
    })

    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    // Abort right when the migration transaction begins, so recordCompletionVerdict
    // never runs and any surviving stale sidecar stays visible on disk.
    const aborting = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            if (sql.startsWith('BEGIN')) throw new Error('simulated crash mid-migration')
            target.exec(sql)
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })

    try {
      expect(() => runMigrations(aborting, { migrate: true })).toThrow(/simulated crash mid-migration/)
      expect(existsSync(backup)).toBe(true)
      expect(existsSync(sidecar), 'post-link unlink must clear a sidecar that arrived before linkSync').toBe(false)
    } finally {
      spy.mockRestore()
      raw.close()
    }
  })

  it('stops with a clear error naming the store, unchanged state, and treecontext doctor when the fresh backup fails integrity_check (item 6)', () => {
    const { path, from } = storeWithAdditiveOnlyPending()
    const raw = new DatabaseSync(path)
    const db = openNodeSqlite(raw)
    const backup = `${path}.pre-migration-v${from}.bak`

    const corrupting = new Proxy(db, {
      get(target, prop) {
        if (prop === 'exec') {
          return (sql: string): void => {
            target.exec(sql)
            if (sql.startsWith('VACUUM INTO')) {
              const m = /VACUUM INTO '([^']+)'/.exec(sql)
              if (m) {
                const tmpPath = m[1]!
                const buf = readFileSync(tmpPath)
                buf.fill(0x55, 8192, 12288) // corrupt b-tree page → integrity_check fails
                writeFileSync(tmpPath, buf)
              }
            }
          }
        }
        const v = Reflect.get(target, prop) as unknown
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
      },
    })

    try {
      let caught: unknown
      try {
        runMigrations(corrupting, { migrate: true })
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(Error)
      const msg = (caught as Error).message
      expect(msg).toContain(path)
      expect(msg).toMatch(/nothing was changed/i)
      expect(msg).toContain('treecontext doctor')
      expect(msg).toMatch(/integrity_check/i)

      // Store untouched at original schema version with all 7 rows intact.
      expect(pragmaValue(raw, 'user_version')).toBe(from)
      expect((raw.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c).toBe(7)
      // No backup published, no temp file left behind, no verdict sidecar written.
      expect(existsSync(backup)).toBe(false)
      expect(existsSync(verdictPathFor(backup))).toBe(false)
      expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([])
    } finally {
      raw.close()
    }
  })
})
