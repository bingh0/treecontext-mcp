/**
 * Forward-only, per-migration classified migration runner.
 *
 * - Additive migrations auto-apply in a normal transaction.
 * - Destructive migrations back the store up, then apply under an
 *   exclusive lock, then VACUUM. Only an explicit opts.migrate=false
 *   (read-only opens) refuses.
 *
 * See planning/04-persistence-and-schemas.md for the behavior table.
 */

import {
  chmodSync, closeSync, constants as fsConstants, copyFileSync, fsyncSync, linkSync, lstatSync, openSync,
  readdirSync, renameSync, unlinkSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { openRaw, isBusyError, pragmaRows, pragmaValue } from './node-sqlite.js'

import type { Database } from './database.js'
import {
  backupIdentityOf, verdictPathFor, writeVerdict,
  type BackupIdentity, type Verdict,
} from './backup-verdict.js'
import {
  SchemaVersionError,
  MigrationRequiredError,
  StoreBusyError,
} from '../errors/index.js'
import { migrations, maxSupportedVersion } from './migrations/index.js'
import { SCHEMA_SQL } from './schema.js'
import { dbg, warn } from '../debug.js'
import { readRunByPassReport, runByPassLine, RUN_BY_PASS_VERSION } from './run-by-names.js'
import { provideLadder } from './schema-head.js'

export type MigrationKind = 'additive' | 'destructive'

export interface Migration {
  version: number
  kind: MigrationKind
  description: string
  /**
   * When true, the runner will NOT wrap `up()` in a transaction and will
   * leave FK enforcement off for the duration. Migrations that need to
   * rebuild a referenced table (SQLite's 12-step ALTER recipe) must use
   * this — `PRAGMA foreign_keys` cannot toggle inside a transaction, and
   * `ON DELETE CASCADE` actions still fire even with `defer_foreign_keys`.
   * The migration is responsible for its own atomicity when set.
   */
  manualTransaction?: boolean
  up(db: Database): void
}

export interface MigrationOptions {
  /** Opt-in flag for destructive migrations. */
  migrate?: boolean
  /** TEST-ONLY schema ceiling override (D265; precedent: the ingestion
   *  loop's `stagingMaxBytes`). The highest store version this open
   *  accepts; default `maxSupportedVersion`. The charter's "newer server"
   *  is this one binary told it understands one version more, so it
   *  opens and drains a store an older build must step aside from.
   *  Production never sets it. */
  schemaCeiling?: number
}

/** The one line a server says when its store is newer than its build
 *  (D265, D928): defined once, beside SchemaVersionError, which carries it;
 *  re-exported here for the callers that read it with the migrations. */
export { newerSchemaLine } from '../errors/index.js'

export interface MigrationReport {
  from: number
  to: number
  applied: Array<{ version: number; description: string; kind: MigrationKind }>
  /**
   * Where the pre-migration store was copied before a destructive migration
   * ran. Absent when nothing destructive was pending, or when the store has
   * no file to copy (in-memory).
   */
  backupPath?: string
  /**
   * Completion-comparison verdict recorded for that backup while backup
   * and migrated store were still twins. Absent when no backup was taken,
   * when the run kept a backup a concurrent starter published (not this run's twin —
   * no comparison is honest), or when either side could not be counted —
   * the sidecar is then not written and the backup carries "no migration
   * verdict".
   */
  verdict?: Verdict
}

/**
 * Compare the backup against the just-migrated store and record the
 * verdict in the backup's sidecar. Runs at migration completion, under the
 * open that ran the ladder (design: tests/server/design/verdict-record.md).
 *
 * CONTAINMENT, not equality (D256, review 2026-10-08): the verdict is
 * success when every `node_id` the backup holds is present in the
 * migrated store and the migrated count is at least the backup's. An
 * additive batch takes no exclusive lock, so a writer active between the
 * `VACUUM INTO` and this comparison adds rows — equality read that as a
 * failure, and the advice to restore the backup would have lost every row
 * written in the window. No ladder migration deletes `nodes` rows
 * (verified 2026-08-06); a future one that legitimately prunes must carry
 * its own expected-loss adjustment rather than loosen this check.
 *
 * Never throws: a store that migrated correctly must not fail to open
 * because its verdict could not be recorded. Degradation is "no verdict"
 * (sweep refuses, doctor labels), never a guess.
 */
export function recordCompletionVerdict(db: Database, backupPath: string, from: number): Verdict | undefined {
  let backupIds: string[]
  let identity: BackupIdentity
  try {
    identity = backupIdentityOf(backupPath)
    const bak = openRaw(backupPath, { readOnly: true, mustExist: true })
    try {
      backupIds = (bak.prepare('SELECT node_id FROM nodes').all() as Array<{ node_id: unknown }>).map((r) => String(r.node_id))
    } finally {
      bak.close()
    }
  } catch (err) {
    dbg('migration', 'verdict NOT recorded — backup could not be read', {
      backupPath, error: err instanceof Error ? err.message : String(err),
    })
    return undefined
  }
  const backupEntries = backupIds.length
  let migratedEntries: number
  let missing = 0
  try {
    migratedEntries = (db.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c
    const present = db.prepare('SELECT 1 AS p FROM nodes WHERE node_id = ?')
    for (const id of backupIds) if (present.get(id) === undefined) missing++
  } catch (err) {
    dbg('migration', 'verdict NOT recorded — migrated store could not be read', {
      error: err instanceof Error ? err.message : String(err),
    })
    return undefined
  }

  const verdict: Verdict = missing === 0 && migratedEntries >= backupEntries ? 'success' : 'failed'
  try {
    writeVerdict(backupPath, {
      version: 1, verdict, backupEntries, migratedEntries,
      ...(missing > 0 ? { missingEntries: missing } : {}),
      from, to: maxSupportedVersion, recordedAt: Math.floor(Date.now() / 1000),
      backupSizeBytes: identity.sizeBytes,
      backupSha256: identity.sha256,
    })
  } catch (err) {
    dbg('migration', 'verdict NOT recorded — sidecar write failed', {
      backupPath, error: err instanceof Error ? err.message : String(err),
    })
    return undefined
  }

  if (verdict === 'failed') {
    // Loud, at migration time, naming the intact copy. The advice is to
    // recover the MISSING entries from it, never to copy it over the live
    // store wholesale: rows written since the migration began are in the
    // live store only, and a wholesale restore would lose them.
    warn(
      `[treecontext] MIGRATION VERIFICATION FAILED: ${missing} of the backup's ${backupEntries} ` +
        `entries are missing from the migrated store (which holds ${migratedEntries}). The intact ` +
        `pre-migration copy is ${backupPath} — restore the missing entries from it by ` +
        `exporting them from a copy of it and importing that file; copy it over treecontext.db ` +
        `only if nothing has been written since the migration began, or those writes are lost.`,
    )
  }
  dbg('migration', 'completion verdict recorded', { backupPath, verdict, backupEntries, migratedEntries, missing })
  return verdict
}


export function currentSchemaVersion(db: Database): number {
  const raw = db.pragma('user_version')
  if (typeof raw === 'number') return raw
  if (Array.isArray(raw) && raw.length > 0) {
    const first = raw[0] as { user_version?: number } | number
    if (typeof first === 'number') return first
    if (first && typeof first === 'object' && typeof first.user_version === 'number') {
      return first.user_version
    }
  }
  return 0
}

/**
 * Run all pending migrations.
 *
 * - Throws SchemaVersionError if the store is newer than this build.
 * - Throws MigrationRequiredError if ANY migration is pending and the
 *   caller explicitly opted OUT (`opts.migrate === false`, which is what
 *   a read-only open passes). Otherwise the store is copied aside, the
 *   full ladder runs, and the freed pages are VACUUMed back.
 * - Throws StoreBusyError whenever another process's lock blocks the
 *   run — destructive batches behind `BEGIN EXCLUSIVE`, additive
 *   batches behind `BEGIN IMMEDIATE`, and manual-transaction
 *   migrations alike. Every caller that migrates on open must be
 *   prepared to surface it (retry guidance, not an internal error).
 * - Wraps additive-only runs in `BEGIN IMMEDIATE TRANSACTION` (the
 *   batch reads user_version and writes schema — the write lock is
 *   taken at BEGIN so contention waits under busy_timeout), and
 *   destructive runs in `BEGIN EXCLUSIVE TRANSACTION`.
 */
/**
 * Apply the base schema to a BRAND-NEW database — version 0 AND an
 * empty sqlite_master, decided and applied under one immediate
 * transaction. Returns true when this call created the schema.
 *
 * The ONE definition of "fresh" (pass-2 review 2026-08-15): the serve
 * path and Persistence.openLexical previously carried divergent
 * guards — openLexical's version-0-only check would have stamped
 * `user_version = 5` onto a genuine v0-era store WITH data, silently
 * skipping migrations 1–5's data transforms; and the serve path's
 * unguarded exec let a second concurrent starter's trailing
 * `PRAGMA user_version = 5` land AFTER the first starter's ladder
 * reached the max, downgrading the recorded version. The transaction
 * closes the race (the loser re-checks under the write lock and
 * no-ops); the sqlite_master check protects the v0-era store.
 */
export function ensureBaseSchema(db: Database): boolean {
  if (currentSchemaVersion(db) !== 0) return false
  let applied = false
  db.transaction(() => {
    if (currentSchemaVersion(db) !== 0) return
    const tables = db
      .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'")
      .get() as { c: number }
    if (tables.c !== 0) return // genuine v0-era store with data: the ladder's job
    db.exec(SCHEMA_SQL)
    applied = true
  })
  return applied
}

type BackupCheck =
  | { ok: true }
  | { ok: false; busy?: true; reason: string }

function pathExists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return false
    return true
  }
}

/**
 * Validate a candidate pre-migration backup snapshot: must be a non-empty
 * regular file that opens read-only as SQLite, holds `expectedVersion`,
 * carries the `nodes` table when expected, and passes `integrity_check`.
 * SQLite treats a 0-byte file as an empty v0 database, so the size check
 * catches empty remnants even when migrating from v0.
 */
function validateMigrationBackup(
  path: string,
  expectedVersion: number,
  expectNodesTable: boolean,
): BackupCheck {
  try {
    const st = lstatSync(path)
    if (!st.isFile()) return { ok: false, reason: 'not a regular file' }
    if (st.size === 0) return { ok: false, reason: 'empty file (0 bytes)' }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
  try {
    const bak = openRaw(path, { readOnly: true, mustExist: true, timeoutMs: 500 })
    try {
      const version = pragmaValue(bak, 'user_version')
      if (version !== expectedVersion) {
        return { ok: false, reason: `schema version ${String(version)} !== expected ${expectedVersion}` }
      }
      if (expectNodesTable) {
        const hasNodes = bak
          .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'nodes'")
          .get()
        if (hasNodes === undefined) {
          return { ok: false, reason: 'missing nodes table' }
        }
      }
      const rows = pragmaRows(bak, 'integrity_check') as Array<{ integrity_check: string }>
      if (rows.length !== 1 || rows[0]?.integrity_check !== 'ok') {
        return { ok: false, reason: `integrity_check failed: ${rows[0]?.integrity_check ?? 'empty'}` }
      }
      return { ok: true }
    } finally {
      bak.close()
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    if (isBusyError(err)) return { ok: false, busy: true, reason }
    return { ok: false, reason }
  }
}

/**
 * Move an invalid pre-existing file at `backupPath` aside under a suspect
 * name rather than deleting it, so nothing on disk is destroyed while a
 * fresh validated backup takes its place.
 */
function quarantineSuspectBackup(backupPath: string, reason: string): string | null {
  const suspectPath = `${backupPath}.suspect-${Date.now()}-${randomBytes(4).toString('hex')}`
  try {
    renameSync(backupPath, suspectPath)
    dbg('migration', 'existing backup failed validation — kept aside as suspect', {
      backupPath, suspectPath, reason,
    })
    return suspectPath
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null
    throw err
  }
}

/**
 * What a copy holds, by the measures D1162 compares: the number of
 * `nodes` rows, the highest rowid and the newest `updated_at`, and, where a
 * `staging` table exists, its row count and highest id (an event a hook
 * captured and no server has drained yet is in no `nodes` row). Two copies
 * with the same measures hold the same store as of the same moment. `null`
 * when the copy cannot be read (then nothing counts as the same).
 */
function measureCopy(path: string): string | null {
  try {
    const bak = openRaw(path, { readOnly: true, mustExist: true, timeoutMs: 500 })
    try {
      const hasNodes = bak
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'nodes'")
        .get() !== undefined
      if (!hasNodes) return 'no nodes table'
      const row = bak
        .prepare('SELECT COUNT(node_id) AS n, MAX(rowid) AS r, MAX(updated_at) AS u FROM nodes')
        .get() as { n: number; r: number | null; u: number | string | null }
      const hasStaging = bak
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'staging'")
        .get() !== undefined
      if (!hasStaging) return JSON.stringify([row.n, row.r, row.u])
      const st = bak
        .prepare('SELECT COUNT(*) AS n, MAX(rowid) AS r FROM staging')
        .get() as { n: number; r: number | null }
      return JSON.stringify([row.n, row.r, row.u, st.n, st.r])
    } finally {
      bak.close()
    }
  } catch {
    return null
  }
}

function sameCopy(a: string, b: string): boolean {
  const ma = measureCopy(a)
  return ma !== null && ma === measureCopy(b)
}

type FileIdentity = { dev: number; ino: number }

function identityOf(path: string): FileIdentity | null {
  try {
    const st = lstatSync(path)
    return { dev: st.dev, ino: st.ino }
  } catch {
    return null
  }
}

const sameIdentity = (a: FileIdentity | null, b: FileIdentity | null): boolean =>
  a !== null && b !== null && a.dev === b.dev && a.ino === b.ino

/**
 * Put a fresh, validated copy at `backupPath` in place of a valid copy from an
 * earlier run (D1160), the name never empty: the earlier copy is first linked
 * under `<backup>.earlier-<ms>-<8hex>` (copied where the filesystem has no hard
 * links), its verdict sidecar goes with it, and the fresh copy is then renamed
 * over the name in one step. Nothing is deleted.
 *
 * `validated` is the identity of the file this run validated and measured at
 * `backupPath`. If the name now holds another file (a concurrent starter put
 * its own copy there meanwhile) or none, the earlier name is withdrawn and
 * `null` returned, the fresh copy untouched: the caller looks again.
 */
function setAsideAndReplace(tmpPath: string, backupPath: string, validated: FileIdentity): string | null {
  const earlierPath = `${backupPath}.earlier-${Date.now()}-${randomBytes(4).toString('hex')}`
  let linked = true
  try {
    linkSync(backupPath, earlierPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT') return null
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'ENOSYS') throw err
    linked = false
    try {
      copyFileSync(backupPath, earlierPath, fsConstants.COPYFILE_EXCL)
    } catch (copyErr) {
      if ((copyErr as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null
      throw copyErr
    }
  }
  if (!sameIdentity(identityOf(linked ? earlierPath : backupPath), validated)) {
    // Not the copy this run looked at: withdraw the name, nothing else moved.
    try { unlinkSync(earlierPath) } catch { /* best-effort */ }
    dbg('migration', 'the copy at the backup name changed while it was checked — looking again', { backupPath })
    return null
  }
  try {
    renameSync(verdictPathFor(backupPath), verdictPathFor(earlierPath))
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err
  }
  renameSync(tmpPath, backupPath)
  // A lingering process of an earlier generation may have written a sidecar
  // at the name since; the fresh copy has no verdict yet.
  try { unlinkSync(verdictPathFor(backupPath)) } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err
  }
  dbg('migration', 'existing backup is the store as it was, not as it is — kept aside as the earlier copy', {
    backupPath, earlierPath,
  })
  return earlierPath
}

/**
 * Remove an orphaned verdict sidecar sitting at `verdictPathFor(backupPath)`
 * when no backup exists at `backupPath`. Leaves any sidecar beside an
 * existing backup untouched. Only `ENOENT` is ignored: an unremovable
 * orphan sidecar must not be silently inherited by a newly published backup.
 */
function removeOrphanVerdict(backupPath: string): void {
  if (pathExists(backupPath)) return
  const sidecar = verdictPathFor(backupPath)
  try {
    unlinkSync(sidecar)
    dbg('migration', 'removed orphan verdict sidecar before publishing new backup', {
      backupPath, sidecar,
    })
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
    throw err
  }
}

/**
 * Publish a completed, validated temporary snapshot at `backupPath`
 * atomically without ever replacing a file already there. Uses hard-link
 * (`linkSync`) + temp unlink on POSIX/NTFS; falls back to an existence-
 * guarded rename only on filesystems that do not support hard links.
 */
function publishBackupExclusive(tmpPath: string, backupPath: string): boolean {
  try {
    linkSync(tmpPath, backupPath)
    try { unlinkSync(tmpPath) } catch { /* best-effort */ }
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'EEXIST') return false
    if (code === 'EPERM' || code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'ENOSYS') {
      if (pathExists(backupPath)) return false
      renameSync(tmpPath, backupPath)
      return true
    }
    throw err
  }
}

/**
 * Internal seam around atomic backup publication so tests can stage the
 * narrow interleavings around the pre-publish and post-link orphan-verdict
 * unlinks deterministically.
 */
export const _backupPublish = {
  publishExclusive: publishBackupExclusive,
  setAsideAndReplace,
}

type BackupPrepResult =
  | { kind: 'created'; backupPath: string }
  | { kind: 'kept'; backupPath: string }
  | { kind: 'advanced'; nowVersion: number }

const MAX_BACKUP_PUBLISH_ATTEMPTS = 3
const STALE_BACKUP_TMP_MS = 24 * 60 * 60 * 1000

/**
 * Remove crashed VACUUM INTO temp files older than one day whose name matches
 * this code's own temp pattern (`<db>.pre-migration-v<N>.bak.<pid>.<12hex>.tmp`,
 * D995). Never touches suspect files, recent temp files (a concurrent backup may
 * still be writing them), or foreign `.tmp` files. Best-effort: cleanup errors
 * never block a migration.
 */
function cleanupStaleBackupTmps(dbPath: string): void {
  const dir = dirname(dbPath)
  const escapedBase = basename(dbPath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const ownTmpRe = new RegExp(`^${escapedBase}\\.pre-migration-v\\d+\\.bak\\.\\d+\\.[0-9a-f]{12}\\.tmp$`)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const cutoffMs = Date.now() - STALE_BACKUP_TMP_MS
  for (const name of names) {
    if (!ownTmpRe.test(name)) continue
    const candidate = join(dir, name)
    try {
      const st = lstatSync(candidate)
      if (!st.isFile() || st.mtimeMs >= cutoffMs) continue
      unlinkSync(candidate)
      dbg('migration', 'removed stale pre-migration backup temp file', { candidate })
    } catch {
      /* best-effort */
    }
  }
}

function prepareMigrationBackup(db: Database, current: number): BackupPrepResult {
  const backupPath = `${db.path!}.pre-migration-v${current}.bak`
  cleanupStaleBackupTmps(db.path!)
  const sourceHasNodes = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'nodes'")
    .get() !== undefined
  const expectNodesTable = current >= 1 || sourceHasNodes

  // The fresh copy is taken and validated FIRST, before anything at the
  // backup name is touched (D1160, review fx6-backup R1): a run that finds
  // the store advanced, or fails, leaves what was there.
  const tmpPath = `${backupPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    db.exec(`VACUUM INTO '${tmpPath.replaceAll("'", "''")}'`)
    // SQLite creates the destination with its own default file
    // permissions; the backup is the pre-migration journal and lands
    // private like every other regular file under ~/.treecontext
    // (docs/security.md §3). Set mode and sync before publishing so
    // `backupPath` never appears half-written or world-readable.
    try { chmodSync(tmpPath, 0o600) } catch { /* best-effort */ }
    try {
      const fd = openSync(tmpPath, 'r+')
      try { fsyncSync(fd) } finally { closeSync(fd) }
    } catch { /* best-effort */ }

    const fresh = validateMigrationBackup(tmpPath, current, expectNodesTable)
    if (!fresh.ok) {
      try { unlinkSync(tmpPath) } catch { /* ignore */ }
      const nowVersion = currentSchemaVersion(db)
      if (nowVersion > current) {
        dbg('migration', 'store advanced while snapshotting — concurrent migrator ran ahead', {
          from: current, nowVersion,
        })
        return { kind: 'advanced', nowVersion }
      }
      throw new Error(
        `Pre-migration backup validation failed for store ${db.path!} (${fresh.reason}). ` +
          'Nothing was changed — the store was not migrated. Run `treecontext doctor` to inspect the store.',
      )
    }

    for (let attempt = 0; attempt < MAX_BACKUP_PUBLISH_ATTEMPTS; attempt++) {
      if (pathExists(backupPath)) {
        const identity = identityOf(backupPath)
        const check = validateMigrationBackup(backupPath, current, expectNodesTable)
        if (check.ok) {
          if (sameCopy(backupPath, tmpPath)) {
            // Holds what the store holds now (D1162): a concurrent
            // starter's copy of this same moment, or an earlier run's of a
            // store not written since. Kept; this run's copy is dropped.
            try { unlinkSync(tmpPath) } catch { /* ignore */ }
            dbg('migration', 'existing backup holds the store as it is — keeping it', { backupPath })
            return { kind: 'kept', backupPath }
          }
          // A copy of the store as it was THEN; the store has been written
          // since (a go-back to the earlier build, a server not yet
          // restarted), and no migration runs without a copy of it as it
          // is (D256, D1160). Set aside under an earlier name, nothing
          // deleted, and the fresh copy takes the name in one step.
          if (identity !== null && _backupPublish.setAsideAndReplace(tmpPath, backupPath, identity) !== null) {
            dbg('migration', 'backed up before migrating', {
              backupPath, from: current, to: maxSupportedVersion,
            })
            return { kind: 'created', backupPath }
          }
          continue
        }
        if (check.busy) {
          throw new StoreBusyError(
            'Cannot validate existing pre-migration backup: another process is using it. ' +
              'Close all other treecontext instances and retry.',
          )
        }
        quarantineSuspectBackup(backupPath, check.reason)
      }

      // Unlink #1 (pre-publish): remove any pre-existing orphan sidecar BEFORE
      // `linkSync` makes `backupPath` visible on disk, so a crash or concurrent
      // reader immediately after the link never sees our new backup paired with
      // an earlier generation's sidecar.
      removeOrphanVerdict(backupPath)
      if (_backupPublish.publishExclusive(tmpPath, backupPath)) {
        // Unlink #2 (post-link): closes the narrow race window between Unlink #1
        // and `linkSync` — if a lingering process from an earlier generation
        // wrote a sidecar in that gap, we are now the sole publisher of
        // `backupPath` and have not migrated yet, so clear it immediately.
        try { unlinkSync(verdictPathFor(backupPath)) } catch (err) {
          if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err
        }
        dbg('migration', 'backed up before migrating', {
          backupPath, from: current, to: maxSupportedVersion,
        })
        return { kind: 'created', backupPath }
      }

      // A concurrent starter published a file at `backupPath` first; keep
      // our temp copy and loop to look at the winner's file.
      dbg('migration', 'concurrent starter published at backupPath — validating theirs', { backupPath })
    }

    throw new Error(`Could not publish a validated pre-migration backup at ${backupPath} after ${MAX_BACKUP_PUBLISH_ATTEMPTS} attempts`)
  } catch (err) {
    try { unlinkSync(tmpPath) } catch { /* ignore */ }
    if (!(err instanceof StoreBusyError) && isBusyError(err)) {
      throw new StoreBusyError(
        'Cannot back up before migrating: another process is using the store. ' +
          'Close all other treecontext instances and retry.',
        { cause: err },
      )
    }
    throw err
  }
}

export function runMigrations(
  db: Database,
  opts: MigrationOptions = {},
): MigrationReport {
  const current = currentSchemaVersion(db)
  const ceiling = opts.schemaCeiling ?? maxSupportedVersion
  dbg('migration', 'schema check', { current, max: maxSupportedVersion })

  if (current > ceiling) {
    throw new SchemaVersionError(
      `Store schema version ${current} is newer than this build's max ${ceiling}. ` +
        'Upgrade treecontext to open this store.',
    )
  }
  // `>=`, not `===`: only the test-only ceiling admits a store past the
  // ladder's head, and such a store has nothing this build could apply.
  if (current >= maxSupportedVersion) {
    dbg('migration', 'schema up to date')
    return { from: current, to: current, applied: [] }
  }

  const pending = migrations.filter((m) => m.version > current)
  const destructive = pending.filter((m) => m.kind === 'destructive')
  dbg('migration', 'pending migrations', { count: pending.length, destructive: destructive.length })

  // Owner ruling 2026-08-05: with the store copied aside first, go all the
  // way to the current schema and reclaim the space — "it's tidy, up to date,
  // restores disk space, and you can always go back to the backup."
  //
  // So a pending destructive migration no longer blocks by default. It used
  // to require opts.migrate===true, which had two costs. It gated every
  // pending ADDITIVE migration alongside it, and because #19 is the newest
  // migration there is no version below current whose pending set is
  // additive-only — so no real store could reach the current schema without
  // an opt-in the library API never advertised. `serve` passed the flag, so
  // this was invisible on the normal path and total for everyone else.
  //
  // What still refuses is an EXPLICIT opt-out (migrate === false), which is
  // what a read-only open passes: it cannot write, so the honest failure is
  // "migrations pending" rather than a half-applied ladder.
  //
  // The opt-out covers ADDITIVE migrations too (program-C review, finding
  // 1): the destructive-only gate let a pending additive ladder run over a
  // readonly connection — migration 020 was the first additive migration
  // to sit newest on the ladder since the gate was written, and every
  // read-only open of a v19 store died mid-ALTER with SQLITE_READONLY
  // instead of the promised clean refusal. An opt-out is an opt-out.
  if (pending.length > 0 && opts.migrate === false) {
    if (destructive.length === 0) {
      dbg('migration', 'BLOCKED: migrations pending and the caller opted out', {
        current,
        target: maxSupportedVersion,
        blockedBy: pending.map((m) => m.version),
      })
      throw new MigrationRequiredError(
        `Store at version ${current} has pending migration(s) to reach ${maxSupportedVersion}: ` +
          pending.map((m) => `#${m.version} ${m.description}`).join('; ') +
          '. This open passed { migrate: false } (a read-only open cannot ' +
          'migrate); re-open writable to apply.',
      )
    }
    // Log the refusal, not just the intent. This gate is reached during
    // server startup, where the throw becomes a bare "Connection closed"
    // at the host; without this line the log simply stopped after
    // "pending migrations" and gave a reader nothing to go on.
    dbg('migration', 'BLOCKED: destructive migration pending and the caller opted out', {
      current,
      target: maxSupportedVersion,
      blockedBy: destructive.map((m) => m.version),
    })
    throw new MigrationRequiredError(
      `Store at version ${current} requires destructive migration(s) to reach ${maxSupportedVersion}: ` +
        destructive.map((m) => `#${m.version} ${m.description}`).join('; ') +
        '. This open passed { migrate: false } (a read-only open cannot ' +
        'migrate); re-open writable to apply — the store is copied to ' +
        `<store>.pre-migration-v${current}.bak first.`,
    )
  }

  const applied: MigrationReport['applied'] = []
  let passReport: ReturnType<typeof readRunByPassReport> = null
  const useExclusive = destructive.length > 0

  // The store is copied aside before any pending migration starts. A
  // destructive one cannot be undone by re-running anything; an additive
  // one rewrites schema the older build reads, and the owner's rule makes
  // no distinction (D59, D256).
  // Owner ruling 2026-08-05: back the legacy store up, then migrate — chosen
  // over export-and-reimport, which would round-trip every row through the
  // journal format and stand up a second store to achieve the same thing.
  //
  // The copy is taken BEFORE `BEGIN EXCLUSIVE`: `wal_checkpoint` cannot run
  // inside a transaction, and without the checkpoint the copy would miss
  // everything still sitting in the -wal file — a backup that silently omits
  // the most recent writes is worse than none, because it looks complete.
  //
  // A copy already at the backup name is never destroyed (D1160, D1162):
  // one that holds what the store holds now is kept; one that does not (an
  // earlier run's, the store written since) is set aside under an earlier
  // name and the fresh copy takes the name in one rename, so the name is
  // never empty. The fresh copy is taken first, so a run that finds the
  // store advanced, or fails, leaves what was there.
  // The backup is `VACUUM INTO` (pass-3 review 2026-08-15, replacing
  // two generations of copy mechanics): a transactionally consistent
  // page-level snapshot taken under SQLite's own read transaction —
  // immune to a concurrent migrator's checkpoints writing the main
  // file mid-copy (which tore the checkpoint+copyFileSync approach:
  // "concurrent writes land in the -wal file" is false for
  // checkpoints), and reads through the WAL so nothing committed is
  // missed. It is published by hard link, which refuses an existing
  // destination: a concurrent starter that published first wins, and
  // this run looks at the winner's copy by the same rule. The snapshot
  // is compacted as a side effect; the verdict compares row counts, not
  // bytes.
  let backupPath: string | undefined
  // EVERY pending migration runs behind the copy, additive included (D59,
  // restated by the owner 2026-10-08, D256: "the goal is to always have a
  // backup before any migration or schema update"). The copy used to be
  // taken only ahead of a destructive step, so the additive 025-027 ran
  // bare on every store that crossed them — the gap the ruling names an
  // oversight, not a policy. An in-memory database has no path to copy
  // beside and is the one exemption.
  if (pending.length > 0 && db.path) {
    const prep = prepareMigrationBackup(db, current)
    if (prep.kind === 'advanced') {
      if (prep.nowVersion >= maxSupportedVersion) {
        return { from: current, to: prep.nowVersion, applied: [] }
      }
      return runMigrations(db, opts)
    }
    backupPath = prep.backupPath
  }

  // Process pending migrations in order, batching consecutive
  // auto-transaction migrations into a single BEGIN/COMMIT and running
  // manualTransaction migrations on their own (with FK off, outside any
  // enclosing txn).
  let i = 0
  while (i < pending.length) {
    const m = pending[i]!
    if (m.manualTransaction) {
      // Same concurrent-ladder skip as the batched path below — checked
      // lock-free here (the migration owns its own atomicity), which
      // narrows the race without claiming to close it.
      if (currentSchemaVersion(db) >= m.version) {
        dbg('migration', 'skipping — already applied by a concurrent process', { version: m.version })
        i++
        continue
      }
      // Migration owns its own atomicity. PRAGMA foreign_keys cannot
      // toggle inside a transaction, so we flip it here.
      const fkPrev = db.pragma('foreign_keys')
      const fkOn =
        typeof fkPrev === 'number'
          ? fkPrev === 1
          : Array.isArray(fkPrev) && fkPrev.length > 0
            ? ((fkPrev[0] as { foreign_keys?: number })?.foreign_keys ?? 0) === 1
            : true
      if (fkOn) db.pragma('foreign_keys = OFF')
      try {
        m.up(db)
        db.pragma('user_version', m.version)
      } catch (err) {
        // Manual migrations run outside the batch transaction below, so
        // they need their own busy → StoreBusyError conversion.
        if (isBusyError(err)) {
          throw new StoreBusyError(
            'Cannot run migration: another process is using the store. ' +
              'Close all other treecontext instances and retry.',
            { cause: err },
          )
        }
        throw err
      } finally {
        if (fkOn) db.pragma('foreign_keys = ON')
      }
      applied.push({ version: m.version, description: m.description, kind: m.kind })
      i++
      continue
    }

    // Collect a batch of auto-transaction migrations.
    const batch: Migration[] = []
    while (i < pending.length && !pending[i]!.manualTransaction) {
      batch.push(pending[i]!)
      i++
    }

    const batchDestructive = batch.some((x) => x.kind === 'destructive')
    const exclusive = useExclusive || batchDestructive
    try {
      if (exclusive) {
        db.exec('BEGIN EXCLUSIVE TRANSACTION')
      } else {
        // Immediate, not deferred: the batch reads user_version and writes
        // schema — a read-then-write that must take the write lock at BEGIN
        // so contention waits under busy_timeout instead of failing with
        // SQLITE_BUSY_SNAPSHOT mid-batch.
        db.exec('BEGIN IMMEDIATE TRANSACTION')
      }
    } catch (err) {
      dbg('migration', 'FAILED to open migration transaction', {
        exclusive,
        batch: batch.map((x) => x.version),
        error: err instanceof Error ? err.message : String(err),
      })
      if (isBusyError(err)) {
        throw new StoreBusyError(
          exclusive
            ? 'Cannot run destructive migration: another process has the store open. ' +
              'Close all other treecontext instances and retry.'
            : 'Cannot run migration: another process is writing to the store. ' +
              'Retry when it is idle.',
          { cause: err },
        )
      }
      throw err
    }

    try {
      // `pending` was computed before this BEGIN, and two same-store
      // servers starting together are a supported shape: re-read the
      // version UNDER the write lock and skip whatever a concurrent
      // ladder already applied — the alternative was silently replaying
      // a whole-store backfill pass (release-diff review 2026-08-15).
      const versionInTxn = currentSchemaVersion(db)
      for (const bm of batch) {
        if (bm.version <= versionInTxn) {
          dbg('migration', 'skipping — already applied by a concurrent process', { version: bm.version })
          continue
        }
        dbg('migration', 'applying', { version: bm.version, kind: bm.kind, description: bm.description })
        bm.up(db)
        // D541, D548: the pass's report is read here, inside the transaction
        // that wrote it, and said after COMMIT: a hook that claims the
        // persisted notice while the verdict or VACUUM runs cannot silence
        // the first open's line.
        if (bm.version === RUN_BY_PASS_VERSION) passReport = readRunByPassReport(db)
        db.pragma('user_version', bm.version)
        applied.push({ version: bm.version, description: bm.description, kind: bm.kind })
      }
      db.exec('COMMIT')
    } catch (err) {
      dbg('migration', 'FAILED mid-batch — rolling back', {
        applied: applied.map((x) => x.version),
        error: err instanceof Error ? err.message : String(err),
      })
      try {
        db.exec('ROLLBACK')
      } catch {
        /* swallow — if the transaction is already gone, nothing to roll back */
      }
      throw err
    }
  }

  // Verdict at completion, while backup and store are twins — under the
  // same open that ran the ladder, before any other writer can touch
  // either side, and before the VACUUM below: VACUUM never changes the
  // row count but can run for minutes on a large store, and a crash in
  // that window must not cost the verdict.
  //
  // The copy at the backup name is always a twin of the store as this run
  // found it (D1160, D1162): taken this run, or kept because it holds what
  // the store held (a concurrent starter's of the same moment); a copy that
  // does not was set aside before the ladder. Judging a stranger against
  // today's store would give a false 'failed' verdict that advises
  // restoring a stale copy — following that advice IS data loss.
  let verdict: Verdict | undefined
  // Any applied migration, additive included: the backup was taken for
  // the whole pending set, and no ladder migration deletes nodes rows, so
  // the count comparison is as honest after an additive run as after a
  // destructive one — and the sweep reclaims only what carries a verdict.
  if (backupPath && applied.length > 0) {
    verdict = recordCompletionVerdict(db, backupPath, current)
  }

  // Reclaim what the destructive migrations freed. Dropping a table returns
  // its pages to SQLite's freelist; it does NOT shrink the file, so without
  // this the migration classified as reclaiming space reclaims none of it —
  // 65% of the pre-19 stores measured on the owner's machine was dead-table
  // pages that a drop alone would have left exactly where they were.
  //
  // VACUUM cannot run inside a transaction, which is why it is here and not
  // in migration 019's own body (019 is batched with the auto-transaction
  // migrations). Failure is logged and swallowed: the schema is already
  // correct at this point and the rows are safe, so refusing to open a
  // perfectly good store because it could not be compacted would trade a
  // working journal for a tidy one.
  if (applied.some((a) => a.kind === 'destructive')) {
    try {
      db.exec('VACUUM')
      db.pragma('wal_checkpoint(TRUNCATE)')
      dbg('migration', 'vacuumed after destructive migration', { from: current })
    } catch (err) {
      dbg('migration', 'VACUUM failed — schema is current, space not reclaimed', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // D541, D548: the run that applied the upgrade's pass over runs recorded
  // as "unnamed" says what it did, once, whoever the caller is (`serve`
  // migrates before its own open, so the open that follows never applies
  // it): the persisted notice for the session hook stays as it is.
  if (passReport !== null) warn(runByPassLine(passReport))

  // Terminal line: every run now ends in either 'complete' or a FAILED/
  // BLOCKED record above, so a log that stops after 'pending migrations'
  // is unambiguous evidence the process died inside this function.
  dbg('migration', 'complete', { from: current, to: maxSupportedVersion, applied: applied.length })
  return {
    from: current, to: maxSupportedVersion, applied,
    ...(backupPath ? { backupPath } : {}),
    ...(verdict ? { verdict } : {}),
  }
}

// A hook that bootstraps a fresh store finds the ladder here once any module
// of its process has loaded it (schema-head.ts, #65).
provideLadder({ ensureBaseSchema, runMigrations })
