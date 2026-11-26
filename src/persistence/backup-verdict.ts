/**
 * Pre-migration backup discovery and the migration verdict sidecar.
 *
 * Shared by the migration runner (writes verdicts), stores rm/prune
 * (spare failed/missing-verdict backups), doctor (reports backups), and
 * the sweep (deletes verified ones). Contract: tests/server/
 * backup-{visibility,sweep,lifecycle}.feature; storage decision:
 * tests/server/design/verdict-record.md.
 */
import {
  chmodSync, closeSync, openSync, readdirSync, readFileSync, readSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { dbg } from '../debug.js'
import { openRaw } from './node-sqlite.js'

/**
 * The exact filename doctor and the sweep recognize, database prefix
 * included — a bare `pre-migration-v12.bak` is a foreign file (fence,
 * ratified). The migration runner derives the name from the db path, so
 * only stores whose database is `treecontext.db` produce recognized
 * backups; that is every store the stores directory can hold.
 */
export const MIGRATION_BACKUP_RE = /^treecontext\.db\.pre-migration-v(\d+)\.bak$/

/** Exact filename of a quarantined suspect backup produced by quarantineSuspectBackup (D995). */
export const SUSPECT_BACKUP_RE = /^treecontext\.db\.pre-migration-v(\d+)\.bak\.suspect-\d+-[0-9a-f]{8}$/

/** Exact filename of a valid backup set aside by a later migration run under its earlier name (D1160). */
export const EARLIER_BACKUP_RE = /^treecontext\.db\.pre-migration-v(\d+)\.bak\.earlier-\d+-[0-9a-f]{8}$/

/** Exact filename of a pre-migration VACUUM INTO temp file produced by prepareMigrationBackup (D995). */
export const BACKUP_TMP_RE = /^treecontext\.db\.pre-migration-v(\d+)\.bak\.\d+\.[0-9a-f]{12}\.tmp$/

const SHA256_HEX_RE = /^[0-9a-f]{64}$/
const HASH_CHUNK_BYTES = 256 * 1024

export interface ReadVerdictOptions {
  /**
   * When true, verify the backup's contents against the verdict before
   * trusting it (full SHA-256 for bound verdicts; `SELECT COUNT(*) FROM nodes`
   * against `backupEntries` for legacy verdicts without identity fields).
   * Default false: listing and doctor paths only stat the recorded byte
   * length so they stay O(1) and never open or hash backups.
   */
  verifyContent?: boolean
}

export interface MigrationLeftover {
  kind: 'suspect' | 'earlier' | 'tmp'
  fileName: string
  path: string
  sizeBytes: number
  mtimeMs: number
}

export type Verdict = 'success' | 'failed'

export interface BackupIdentity {
  sizeBytes: number
  sha256: string
}

export interface VerdictRecord {
  version: 1
  verdict: Verdict
  backupEntries: number
  migratedEntries: number
  /** Backup entries absent from the migrated store (D256 containment);
   *  present only on a failed verdict. */
  missingEntries?: number
  from: number
  to: number
  recordedAt: number
  /** Byte length of the completed backup snapshot this verdict judges.
   *  Present on every verdict written with snapshot binding; a verdict
   *  whose identity disagrees with the backup on disk is rejected so the
   *  backup is kept as unverified. */
  backupSizeBytes?: number
  /** SHA-256 hex digest of the completed backup snapshot this verdict judges. */
  backupSha256?: string
}

export interface MigrationBackup {
  /** e.g. `treecontext.db.pre-migration-v17.bak` */
  fileName: string
  /** Absolute path to the backup file. */
  path: string
  /** Schema version the store held before the migration (from the name). */
  sourceVersion: number
  sizeBytes: number
  /** null = no sidecar = "no migration verdict". */
  verdict: Verdict | null
}

export function verdictPathFor(backupPath: string): string {
  return `${backupPath}.verdict.json`
}

/**
 * Indirection for whole-file snapshot hashing so tests can count SHA-256
 * passes without mocking `node:crypto`.
 */
export const backupIdentity = {
  of(backupPath: string): BackupIdentity {
    const fd = openSync(backupPath, 'r')
    try {
      const hash = createHash('sha256')
      const buf = Buffer.allocUnsafe(HASH_CHUNK_BYTES)
      let sizeBytes = 0
      for (;;) {
        const n = readSync(fd, buf, 0, buf.length, null)
        if (n === 0) break
        hash.update(n === buf.length ? buf : buf.subarray(0, n))
        sizeBytes += n
      }
      return { sizeBytes, sha256: hash.digest('hex') }
    } finally {
      closeSync(fd)
    }
  },
}

/**
 * Compute the immutable content identity (exact byte count + SHA-256 hex
 * digest) of a completed backup snapshot in one streaming pass. Content
 * identity (unlike inode/mtime) survives directory moves and machine copies
 * (verdict-record.md) and is immune to inode reuse after sweep deletion.
 */
export function backupIdentityOf(backupPath: string): BackupIdentity {
  return backupIdentity.of(backupPath)
}

/**
 * Verify that a legacy v1 verdict (written before snapshot identity binding)
 * matches the backup's own `nodes` row count via one read-only COUNT query.
 * Only called on delete paths (`verifyContent: true`).
 */
function legacyVerdictMatchesNodeCount(backupPath: string, record: VerdictRecord): boolean {
  if (
    typeof record.backupEntries !== 'number' ||
    !Number.isInteger(record.backupEntries) ||
    record.backupEntries < 0
  ) {
    return false
  }
  try {
    const bak = openRaw(backupPath, { readOnly: true, mustExist: true, timeoutMs: 500 })
    try {
      const row = bak.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c?: number } | undefined
      return row?.c === record.backupEntries
    } finally {
      bak.close()
    }
  } catch {
    return false
  }
}

/**
 * Verify that `record` binds to the backup file currently at `backupPath`.
 *
 * - Listing / doctor reads (`verifyContent` false/omitted): checks only the
 *   recorded byte length via `statSync` for bound verdicts and does not open
 *   or hash the backup.
 * - Delete paths (`verifyContent: true`): verifies the full SHA-256 digest
 *   for bound verdicts, and checks `SELECT COUNT(*) FROM nodes === backupEntries`
 *   for legacy verdicts written before snapshot binding.
 */
export function verdictMatchesBackup(
  backupPath: string,
  record: VerdictRecord,
  opts: ReadVerdictOptions = {},
): boolean {
  const verifyContent = opts.verifyContent === true
  if (record.backupSha256 === undefined && record.backupSizeBytes === undefined) {
    return verifyContent ? legacyVerdictMatchesNodeCount(backupPath, record) : true
  }
  if (
    typeof record.backupSha256 !== 'string' ||
    !SHA256_HEX_RE.test(record.backupSha256) ||
    typeof record.backupSizeBytes !== 'number' ||
    !Number.isInteger(record.backupSizeBytes) ||
    record.backupSizeBytes < 0
  ) {
    return false
  }
  try {
    const st = statSync(backupPath)
    if (!st.isFile() || st.size !== record.backupSizeBytes) return false
    if (!verifyContent) return true
    const actual = backupIdentityOf(backupPath)
    return actual.sizeBytes === record.backupSizeBytes && actual.sha256 === record.backupSha256
  } catch {
    return false
  }
}

/**
 * Read a backup's verdict sidecar; null when absent, unparseable, or bound
 * to a different backup snapshot than the file currently at `backupPath`.
 * Pass `{ verifyContent: true }` on delete paths to verify full SHA-256
 * (or legacy `backupEntries` node count) before deleting a backup.
 */
export function readVerdict(backupPath: string, opts: ReadVerdictOptions = {}): VerdictRecord | null {
  try {
    const raw = JSON.parse(readFileSync(verdictPathFor(backupPath), 'utf8')) as VerdictRecord
    if (!raw || (raw.verdict !== 'success' && raw.verdict !== 'failed')) return null
    if (!verdictMatchesBackup(backupPath, raw, opts)) {
      dbg('backup-verdict', 'verdict snapshot identity mismatch — treating backup as unverified', {
        backupPath,
        expectedSize: raw.backupSizeBytes,
        verifyContent: opts.verifyContent === true,
      })
      return null
    }
    return raw
  } catch {
    return null
  }
}

export function writeVerdict(backupPath: string, record: VerdictRecord): void {
  // Mode applies on create — the verdict sits beside the backup it judges
  // and is private like it (docs/security.md §3). Write via temp + rename
  // so an interrupted write never leaves a half-written sidecar behind.
  const target = verdictPathFor(backupPath)
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    try { chmodSync(tmp, 0o600) } catch { /* best-effort */ }
    renameSync(tmp, target)
  } catch (err) {
    try { unlinkSync(tmp) } catch { /* ignore */ }
    throw err
  }
}

/**
 * Enumerate the pre-migration backups inside one store directory.
 * Unreadable directories yield an empty list — a backup that cannot be
 * enumerated cannot be reported or swept, and the store checks elsewhere
 * in doctor will say why the directory is sick.
 */
export function listMigrationBackups(storeDir: string): MigrationBackup[] {
  let names: string[]
  try {
    names = readdirSync(storeDir)
  } catch {
    return []
  }
  const out: MigrationBackup[] = []
  for (const name of names.sort()) {
    const m = MIGRATION_BACKUP_RE.exec(name)
    if (!m) continue
    const path = join(storeDir, name)
    let sizeBytes = 0
    try {
      sizeBytes = statSync(path).size
    } catch {
      continue // vanished between readdir and stat
    }
    out.push({
      fileName: name,
      path,
      sourceVersion: Number(m[1]),
      sizeBytes,
      verdict: readVerdict(path)?.verdict ?? null,
    })
  }
  return out
}

/**
 * Verdict sidecars whose backup no longer exists in `storeDir`. The
 * design invariant is "the sidecar dies with its backup"; hand-deletion
 * of the `.bak` alone, or a sweep whose backup delete succeeded but
 * whose sidecar delete threw, strands one. A sidecar is derived
 * metadata — meaningless without the file it judges — so the sweep
 * reclaims these (fence amendment 2026-08-11). Only names matching the
 * exact `<recognized backup>.verdict.json` shape are ours to take.
 */
export function listOrphanVerdictSidecars(storeDir: string): string[] {
  let names: string[]
  try {
    names = readdirSync(storeDir)
  } catch {
    return []
  }
  const present = new Set(names)
  const out: string[] = []
  const SUFFIX = '.verdict.json'
  for (const name of names.sort()) {
    if (!name.endsWith(SUFFIX)) continue
    const backupName = name.slice(0, -SUFFIX.length)
    if (!MIGRATION_BACKUP_RE.test(backupName)) continue
    if (!present.has(backupName)) out.push(name)
  }
  return out
}

/**
 * Enumerate migration-backup leftover files in one store directory (D995):
 * quarantined suspect backups (`*.suspect-*`) and crashed VACUUM INTO temp
 * files matching this code's own temp pattern. Foreign files are ignored.
 */
export function listMigrationLeftovers(storeDir: string): MigrationLeftover[] {
  let names: string[]
  try {
    names = readdirSync(storeDir)
  } catch {
    return []
  }
  const out: MigrationLeftover[] = []
  for (const name of names.sort()) {
    const kind: MigrationLeftover['kind'] | null = SUSPECT_BACKUP_RE.test(name)
      ? 'suspect'
      : EARLIER_BACKUP_RE.test(name)
        ? 'earlier'
      : BACKUP_TMP_RE.test(name)
        ? 'tmp'
        : null
    if (kind === null) continue
    const path = join(storeDir, name)
    try {
      const st = statSync(path)
      if (!st.isFile()) continue
      out.push({ kind, fileName: name, path, sizeBytes: st.size, mtimeMs: st.mtimeMs })
    } catch {
      continue // vanished between readdir and stat
    }
  }
  return out
}
