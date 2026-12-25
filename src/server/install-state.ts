import { closeSync, constants as fsConstants, copyFileSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, unlinkSync, writeSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// ── Install's own record (D361, D390, D976) ────────────────────────────
//
// Only install's record can tell what install wrote into a client's file
// from what the developer wrote there: the idle-compaction key (D361) and
// the tool approvals (D390), each read back by uninstall and by `config
// tool-approvals`, which remove what the record names and nothing else. The
// developer's choice to turn the approvals off is kept here too, so every
// later install honours it.
//
// The record is a small SQLite database, `install-state.db` beside where
// install-state.json is (the owner's rulings of 2026-11-22 and 2026-11-23
// on findings 46 and 66 of the beta.5 gate review, which retired the lock
// file beside install-state.json). Every change is one transaction (BEGIN
// IMMEDIATE, waiting up to RECORD_BUSY_MS for another writer): the lock is
// SQLite's own, which the kernel holds and drops when its process dies, so
// there is no holder to judge and nothing to take over. The journal mode is
// DELETE, so a read-only open, doctor's, leaves no file beside it. Only the
// install, uninstall and config commands write it; no hook reads or writes
// it (a test holds the hooks' static imports clear of this module).
//
// install-state.json, which older builds wrote, is imported once, inside
// the transaction that creates the table, so two processes meeting it at
// once import it once; it is then left where it is, never written again.
//
// A record that cannot be read is never read as empty: that would forget an
// off the developer chose and re-approve. A database that is not one is
// moved aside to `install-state.db.corrupt-<UTC moment>`, said loudly, and
// replaced by a record whose tool approvals are unknown for every client,
// so install writes none until the developer chooses again; an
// install-state.json that does not parse is imported the same way, and left
// where it is.

/** One client file's share of the approvals install wrote. */
export interface WrittenApprovals {
  /** What install added: Claude Code's allow rules, or Codex's tool names. */
  items: string[]
  /** Containers install created to hold them (Claude Code: `permissions`, `allow`), removed again only while empty. */
  created?: string[]
  at: string
}

export interface ToolApprovalsState {
  /** A client whose approvals the developer turned off: by `config tool-approvals off` or `install --no-tool-approvals`. */
  off?: Record<string, { at: string; how: 'config' | 'install' }>
  /** A client whose choice is not known: the record did not parse, and was moved to `backup` (null when it has not been moved yet). */
  unknown?: Record<string, { at: string; backup: string | null; why?: 'locked' }>
  /** What install wrote, per client slug and file. */
  written?: Record<string, Record<string, WrittenApprovals>>
}

/** What install put into a file (D1758). */
export type WrittenWhat = 'mcp-entry' | 'hooks-block' | 'instructions-block' | 'approvals' | 'whole-file'

/**
 * One real file install wrote into (D1758). `real` is the path as the file
 * system resolves it, links followed, so profile folders whose `skills` or
 * `settings.json` link to one shared file are one entry and uninstall visits
 * that file once; `shown` is the path install reached it by. `sha256` is a
 * whole file's fingerprint as install wrote it, and only a whole file has one.
 */
export interface WrittenFile {
  real: string
  shown: string
  /** The client slug the file belongs to; `shared` for a file every client's entry uses (the launcher). */
  client: string
  /** The profile folder Claude Code read it from (CLAUDE_CONFIG_DIR, or `~/.claude`); empty for a file that is not a profile's. */
  profile: string
  what: WrittenWhat
  sha256?: string
}

export interface InstallState {
  /** Every file install wrote, by real path and what it put there (D1758): so uninstall reaches a place from any shell. */
  written?: WrittenFile[]
  idleCompaction?: Record<string, { value: false; at: string }>
  toolApprovals?: ToolApprovalsState
  /** Client files install created where none was (Antigravity CLI's): uninstall deletes one it leaves empty, never a file the developer had. */
  createdFiles?: Record<string, { at: string }>
  /** The hooks install wrote into Codex CLI's hooks file (D406, D361): the
   *  file and each hook's command, so a reinstall, a tools-only install and
   *  uninstall take back these and never a hook of the developer's. */
  codexHooks?: { file: string; commands: string[]; at: string }
  /** Every Codex hooks file install has wired and not taken back, by the
   *  directory Codex read it from (CODEX_HOME, or `~/.codex`): so an
   *  uninstall or a doctor run under one CODEX_HOME names another. */
  codexWired?: string[]
  /** The named hook install wrote into Antigravity CLI's hooks file (D413,
   *  D361): the file and each command, so uninstall and a tools-only install
   *  take back that and never a hook of the developer's. */
  agyHooks?: { file: string; commands: string[]; at: string }
}

/** The clients whose approvals a record that did not parse leaves unknown:
 *  every client install approves for (APPROVAL_CLIENTS in tool-approvals.ts;
 *  a test holds the two lists equal, so a client added there is not left "on"
 *  by a corrupt record). */
export const RECORDED_CLIENTS = ['claude', 'codex', 'agy'] as const


/** treecontext's own install record, beside its config. */
export function installStatePath(): string {
  return join(homedir(), '.treecontext', 'install-state.db')
}

/** The record older builds wrote: imported once, never written. */
export function legacyInstallStatePath(): string {
  return join(homedir(), '.treecontext', 'install-state.json')
}

/**
 * The record's durable mark that a database has existed for this home
 * (D976, B-1.2): written, exclusively, after the first transaction commits
 * (a repair of a corrupt database writes it before the name is emptied),
 * and kept beside the database so it outlives the database's own loss. Once it is
 * there an absent or empty database reads as unknown for every client and
 * install-state.json is never imported again: an off, or an unknown, is
 * never read back as on.
 */
export function installStateMarkPath(): string {
  return join(homedir(), '.treecontext', 'install-state.made')
}

/** How long an update waits for another writer's transaction: the lock file's wait it replaces. */
const RECORD_BUSY_MS = 10_000

/** SQLite's result codes this module tells apart. */
const SQLITE_BUSY = 5
const SQLITE_LOCKED = 6
const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26
const SQLITE_READONLY_ROLLBACK = 776
/** SQLITE_IOERR_RDLOCK, _UNLOCK, _CHECKRESERVEDLOCK, _LOCK: the file's lock itself failed. */
const SQLITE_IOERR_LOCKS = new Set([2314, 2058, 3594, 3850])

const SCHEMA = 'CREATE TABLE IF NOT EXISTS record (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL, imported_from TEXT, legacy TEXT)'

const NOFOLLOW = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
const NONBLOCK = typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0
/** install-state.json is a few kilobytes; past this it is not one. */
const LEGACY_MAX_BYTES = 16 * 1024 * 1024
/** A temporary file older than this is a dead writer's, whoever wrote it: no pid is judged. */
const TEMP_SWEEP_MS = 60 * 60 * 1000

const rand = (): string => randomBytes(6).toString('hex')

/** Fsync a directory, so a name just made or renamed survives a power loss. Windows cannot open one: skipped. */
function fsyncDir(dir: string): void {
  let fd: number | null = null
  try { fd = openSync(dir, fsConstants.O_RDONLY); fsyncSync(fd) } catch { /* not supported here */ } finally {
    if (fd !== null) { try { closeSync(fd) } catch { /* closed */ } }
  }
}

/**
 * Write a file whole or not at all: a temporary file beside it, created
 * exclusively under a random name and fsynced, then a rename over it, so a
 * reader never sees it missing or half written. On Windows a rename onto an
 * existing file can fail, so there the old file goes first, as atomicWrite
 * in installer.ts does. (The client files install writes: Codex's and
 * Antigravity CLI's hooks files, Claude Code's settings.)
 */
export function writeAtomic(file: string, content: string, mode: number): void {
  mkdirSync(dirname(file), { recursive: true })
  sweepTemps(file)
  const tmp = `${file}.tmp-${rand()}`
  const fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, mode)
  try {
    writeSync(fd, content)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  if (process.platform === 'win32') {
    try { unlinkSync(file) } catch { /* may not exist yet */ }
  }
  renameSync(tmp, file)
  fsyncDir(dirname(file))
}

/**
 * Leftover temporary files of a writer that died between its write and its
 * rename (`<file>.tmp-<random>`, and an older build's `<file>.tmp.<pid>`),
 * swept by their age alone: a writer's pid may belong to another numbering
 * of processes, where it reads as gone while the writer runs (finding 46).
 */
function sweepTemps(file: string): void {
  const prefixes = [`${basename(file)}.tmp-`, `${basename(file)}.tmp.`]
  let names: string[] = []
  try { names = readdirSync(dirname(file)) } catch { return }
  const now = Date.now()
  for (const name of names) {
    if (!prefixes.some((p) => name.startsWith(p))) continue
    const path = join(dirname(file), name)
    try {
      const st = lstatSync(path)
      if (st.isFile() && now - st.mtimeMs > TEMP_SWEEP_MS) unlinkSync(path)
    } catch { /* gone */ }
  }
}

function unknownFor(backup: string | null, why?: 'locked'): InstallState {
  const at = new Date().toISOString()
  return { toolApprovals: { unknown: Object.fromEntries(RECORDED_CLIENTS.map(c => [c, { at, backup, ...(why ? { why } : {}) }])) } }
}

/** A record's text parsed, or null when it is not a record. */
function parseDoc(text: string): InstallState | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as InstallState : null
  } catch {
    return null
  }
}

/** What is at a path: nothing, a regular file, or something refused (a link, a FIFO, a directory: never followed, S3). */
function pathKind(path: string): 'absent' | 'file' | 'refused' {
  try {
    const st = lstatSync(path)
    return st.isFile() ? 'file' : 'refused'
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'refused'
  }
}

/** A small regular file's text, never through a link and never a FIFO: undefined when absent, null when refused or unreadable. */
function readRegular(path: string, max: number): string | null | undefined {
  let fd: number
  try {
    if (NOFOLLOW === 0 && pathKind(path) === 'refused') return null
    fd = openSync(path, fsConstants.O_RDONLY | NOFOLLOW | NONBLOCK)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.size > max) return null
    const buf = Buffer.alloc(st.size)
    let n = 0
    while (n < buf.length) {
      const got = readSync(fd, buf, n, buf.length - n, n)
      if (got === 0) break
      n += got
    }
    return buf.subarray(0, n).toString('utf8')
  } catch { return null } finally { try { closeSync(fd) } catch { /* closed */ } }
}

/** install-state.json's bytes: undefined when absent, null when refused or unreadable. */
function legacyBytes(): string | null | undefined {
  return readRegular(legacyInstallStatePath(), LEGACY_MAX_BYTES)
}

/** install-state.json parsed: {} when absent, null when it is there and is not a record (or is refused). */
function parseLegacy(): InstallState | null {
  const text = legacyBytes()
  if (text === undefined) return {}
  return text === null ? null : parseDoc(text)
}

/** Whether a database has ever existed for this home (its mark; anything at the mark's name counts). */
function madeBefore(): boolean {
  return pathKind(installStateMarkPath()) !== 'absent'
}

/** Leave the durable mark that a database exists for this home, once. */
function markMade(): void {
  const mark = installStateMarkPath()
  let fd: number
  try {
    fd = openSync(mark, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return
    throw e
  }
  try {
    writeSync(fd, `a database of install's record has existed here since ${new Date().toISOString()}; while this file is here, a missing install-state.db reads as unknown, never as install-state.json\n`)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  fsyncDir(dirname(mark))
}

const errcode = (e: unknown): number | undefined => (e as { errcode?: number }).errcode

/** Whether an error is the file's lock failing or held past the wait (some network mounts lock nothing). */
function lockFailed(e: unknown): boolean {
  const code = errcode(e)
  if (code === undefined) return false
  return (code & 0xff) === SQLITE_BUSY || (code & 0xff) === SQLITE_LOCKED || SQLITE_IOERR_LOCKS.has(code)
}

type DbRead = { state: InstallState } | { unknown: 'unreadable' | 'locked' } | 'absent'

/**
 * The record as the database holds it: 'absent' only where no database
 * has ever existed for this home, or one has no record table and no mark
 * (an older build's install-state.json then answers); unknown when the
 * database is missing after one existed, is empty beside the mark, is no database, is refused (a link), cannot be locked, or its
 * record does not parse. Read only: opened read-only, no file is made
 * beside it. A transaction a killed writer left (a hot journal) is rolled
 * back by a read-write open, as SQLite does on any open that may write:
 * that rewrites the database to its committed state, the only way any
 * reader can read it (D976).
 */
function readDb(): DbRead {
  const file = installStatePath()
  const kind = pathKind(file)
  if (kind === 'absent') return madeBefore() ? { unknown: 'unreadable' } : 'absent'
  if (kind === 'refused') return { unknown: 'unreadable' }
  const select = (db: DatabaseSync): DbRead => {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'record'").get()
    // No table and no mark (B-1.3): no transaction ever committed here (the mark
    // follows the first COMMIT), so this is a first transaction in flight or
    // killed, and the older install-state.json is exactly what will be imported.
    if (table === undefined) return madeBefore() ? { unknown: 'unreadable' } : 'absent'
    const row = db.prepare('SELECT doc FROM record WHERE id = 1').get() as { doc: string } | undefined
    const state = row === undefined ? null : parseDoc(row.doc)
    return state === null ? { unknown: 'unreadable' } : { state }
  }
  const open = (readOnly: boolean): DbRead => {
    const db = new DatabaseSync(file, { readOnly, timeout: RECORD_BUSY_MS })
    try { return select(db) } finally { db.close() }
  }
  try {
    return open(true)
  } catch (e) {
    if (errcode(e) === SQLITE_READONLY_ROLLBACK) {
      try { return open(false) } catch (e2) { return { unknown: lockFailed(e2) ? 'locked' : 'unreadable' } }
    }
    return { unknown: lockFailed(e) ? 'locked' : 'unreadable' }
  }
}

/**
 * The record as it stands. A record that cannot be read reads as one whose
 * tool approvals are unknown for every client (never as empty, never as
 * on); nothing is moved by a read, so doctor can read it without changing it.
 */
export function readInstallState(): InstallState {
  const db = readDb()
  if (db === 'absent') return parseLegacy() ?? unknownFor(null)
  return 'state' in db ? db.state : unknownFor(null, db.unknown === 'locked' ? 'locked' : undefined)
}

/** The UTC moment a backup is named by: YYYYMMDDTHHMMSSZ. */
function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

/** A backup name no other process can take: the moment, this pid and a random part. */
const backupName = (file: string): string => `${file}.corrupt-${stamp()}-${process.pid}-${rand()}`

const warnUnknown = (file: string, backup: string, moved: boolean): void => {
  console.error(`[warn] treecontext's install record ${file} could not be read; ${moved ? `it was kept as ${backup}` : 'it is left where it is'}. `
    + 'Whether you turned tool approvals off is no longer known, so install writes none until you choose: '
    + 'treecontext config tool-approvals on, or off.')
}

/** The record could not be locked, or written: said plainly (D976). */
function lockedError(file: string, e: unknown): Error {
  return new Error(`treecontext's install record ${file} could not be locked or written (${e instanceof Error ? e.message : String(e)}): `
    + 'another treecontext command held it past 10 seconds, or this filesystem does not lock files. Nothing was recorded; run the command again.')
}

/** The inode of a file, never through a link, or null. */
function inodeOf(file: string): number | null {
  try {
    const st = lstatSync(file)
    return st.isFile() ? st.ino : null
  } catch { return null }
}

/** Whether `file`'s first bytes are SQLite's header: an empty file is a database not yet written. */
function looksLikeDatabase(file: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(file, fsConstants.O_RDONLY | NOFOLLOW | NONBLOCK)
    const buf = Buffer.alloc(16)
    const n = readSync(fd, buf, 0, 16, 0)
    return n === 0 || buf.subarray(0, n).toString('latin1') === 'SQLite format 3\u0000'
  } catch { return true } finally { if (fd !== null) closeSync(fd) }
}

/** Create a database file 0600, exclusively, never through a link. False when one is there already. */
function createDbFile(file: string): boolean {
  try {
    closeSync(openSync(file, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600))
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

/**
 * Replace a database that is not one (D976), losing no other writer's
 * update: a complete record whose approvals are unknown is built under a
 * temporary name; the corrupt file is renamed aside, under a name no other
 * process takes, and kept as the backup; only when what was moved is the
 * file judged corrupt is the fresh record linked in, exclusively, so a
 * database another process made in the meantime (a writer that found the
 * name empty, or another repair) is used, never replaced. While the name is
 * empty a reader finds the mark and reads unknown for every client, never
 * the older install-state.json. What was moved by mistake (a healthy
 * database another process put there) is put back.
 */
function replaceCorrupt(file: string, judged: number | null): void {
  if (judged === null || inodeOf(file) !== judged) return
  const fresh = `${file}.fresh-${process.pid}-${rand()}`
  const backup = backupName(file)
  createDbFile(fresh)
  // The journal beside the corrupt database, as it is before the name is
  // emptied: only that file goes with the backup (B-1.4). One a writer opens
  // later, at the empty name, is a new file and its own.
  const journal = `${file}-journal`
  let journalIno: number | null = null
  try {
    const db = new DatabaseSync(fresh, { timeout: RECORD_BUSY_MS })
    try {
      db.exec('PRAGMA journal_mode = DELETE')
      db.exec(SCHEMA)
      db.prepare('INSERT INTO record (id, doc, imported_from, legacy) VALUES (1, ?, NULL, NULL)').run(JSON.stringify(unknownFor(backup)))
    } finally {
      db.close()
    }
    // Before the name is ever empty: from here a missing database reads as unknown.
    markMade()
    journalIno = inodeOf(journal)
    try {
      renameSync(file, backup)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return // moved by another repair
      throw e
    }
    if (inodeOf(backup) !== judged) {
      // A healthy database another process put there: back under its name,
      // unless one is there again (then both are whole; the newer is used).
      try { linkSync(backup, file); unlinkSync(backup) } catch { /* kept aside, whole */ }
      fsyncDir(dirname(file))
      return
    }
    // A journal beside a database that was not one would be played onto the
    // fresh one: it goes with the backup, if it is still the one seen before the move.
    if (journalIno !== null && inodeOf(journal) === journalIno) {
      try { renameSync(journal, `${backup}-journal`) } catch { /* gone */ }
    }
    try {
      linkSync(fresh, file)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (code === 'EEXIST') {
        // Another process made a database meanwhile: theirs is the record.
        warnUnknown(file, backup, true)
        return
      }
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'].includes(code)) throw e
      // No hard links here: an exclusive copy (a reader meeting it half copied reads unknown).
      try { copyFileSync(fresh, file, fsConstants.COPYFILE_EXCL) } catch (e2) {
        if ((e2 as NodeJS.ErrnoException).code !== 'EEXIST') throw e2
      }
    }
    fsyncDir(dirname(file))
  } finally {
    try { unlinkSync(fresh) } catch { /* gone */ }
  }
  warnUnknown(file, backup, true)
}

/**
 * Run `fn` inside one write transaction on the record: the table made and
 * install-state.json imported first where no database ever existed for
 * this home, a record that is missing after one did, or does not parse,
 * replaced by one whose approvals are unknown. `fn` returns what the
 * record becomes, or false for no change.
 */
function transact(fn: (state: InstallState) => InstallState | false | void): void {
  const file = installStatePath()
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  if (pathKind(file) === 'refused') {
    throw new Error(`treecontext's install record ${file} is not a regular file (a link?); refusing to write through it`)
  }
  createDbFile(file)
  for (let attempt = 0; ; attempt++) {
    const ino = inodeOf(file)
    let db: DatabaseSync | null = null
    try {
      db = new DatabaseSync(file, { timeout: RECORD_BUSY_MS })
      db.exec('PRAGMA journal_mode = DELETE')
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec(SCHEMA)
        const row = db.prepare('SELECT doc FROM record WHERE id = 1').get() as { doc: string } | undefined
        let state: InstallState
        let stored: string | null
        if (row === undefined) {
          if (madeBefore()) {
            // A database existed here and its record is gone: never the old file again.
            warnUnknown(file, file, false)
            state = unknownFor(null)
            db.prepare('INSERT INTO record (id, doc, imported_from, legacy) VALUES (1, ?, NULL, NULL)').run(JSON.stringify(state))
          } else {
            // The one import of an older build's record, in the transaction
            // that makes the table: a second process waits on BEGIN IMMEDIATE
            // and then finds the row. Its bytes are kept, so doctor can say
            // when an older build writes the file again (D975).
            const bytes = legacyBytes()
            const legacy = bytes === undefined ? {} : bytes === null ? null : parseDoc(bytes)
            if (legacy === null) {
              const where = legacyInstallStatePath()
              warnUnknown(where, where, false)
              state = unknownFor(where)
            } else {
              state = legacy
            }
            db.prepare('INSERT INTO record (id, doc, imported_from, legacy) VALUES (1, ?, ?, ?)')
              .run(JSON.stringify(state), bytes === undefined ? null : 'install-state.json', typeof bytes === 'string' ? bytes : null)
          }
          stored = null
        } else {
          const parsed = parseDoc(row.doc)
          if (parsed === null) {
            // A record row that is not a record: kept beside the database, loudly.
            const backup = backupName(file)
            const fd = openSync(backup, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600)
            try { writeSync(fd, row.doc); fsyncSync(fd) } finally { closeSync(fd) }
            warnUnknown(file, backup, true)
            state = unknownFor(backup)
            db.prepare('UPDATE record SET doc = ? WHERE id = 1').run(JSON.stringify(state))
          } else {
            state = parsed
          }
          stored = parsed === null ? JSON.stringify(state) : row.doc
        }
        const next = fn(state)
        if (next !== false) {
          const text = JSON.stringify(next ?? state)
          if (text !== stored) db.prepare('UPDATE record SET doc = ? WHERE id = 1').run(text)
        }
        db.exec('COMMIT')
        // After the commit, never before (B-1.2): a writer killed or failing
        // at its first COMMIT leaves no mark, so the next one still imports
        // install-state.json. Idempotent: a crash between the COMMIT and
        // here is healed by the next transaction, which finds the row.
        markMade()
      } catch (e) {
        try { db.exec('ROLLBACK') } catch { /* not in a transaction */ }
        throw e
      }
      return
    } catch (e) {
      try { db?.close() } catch { /* closed */ }
      db = null
      if (lockFailed(e)) throw lockedError(file, e)
      const code = errcode(e)
      const notADatabase = code === SQLITE_NOTADB || code === SQLITE_CORRUPT || (code !== undefined && !looksLikeDatabase(file))
      if (!notADatabase || attempt >= 2) throw e
      replaceCorrupt(file, ino)
    } finally {
      try { db?.close() } catch { /* closed */ }
    }
  }
}

/** Whether the record cannot be read: what install wrote can no longer be told from the developer's own. */
export function installStateUnreadable(): boolean {
  const db = readDb()
  return db === 'absent' ? parseLegacy() === null : !('state' in db)
}

/** Whether this home has no record of any kind: no database, no mark that one existed, no older build's file (D1859). */
export function installStateAbsent(): boolean {
  return readDb() === 'absent' && legacyBytes() === undefined
}

/** Whether the record's database could not be locked (doctor's wording, D976). */
export function installStateLocked(): boolean {
  const db = readDb()
  return db !== 'absent' && 'unknown' in db && db.unknown === 'locked'
}

/**
 * install-state.json as it is now beside what this build imported when it
 * first read it (D975): null when it has not changed, or no database has
 * imported it yet; else the record's top-level keys that differ (an older
 * treecontext still writing here). Read only.
 */
export function frozenInstallStateChange(): { recorded: boolean; present: boolean; keys: string[] } | null {
  const file = installStatePath()
  if (pathKind(file) !== 'file') return null
  let recorded: string | null
  let imported: string | null
  try {
    const db = new DatabaseSync(file, { readOnly: true, timeout: RECORD_BUSY_MS })
    try {
      const row = db.prepare('SELECT legacy, imported_from FROM record WHERE id = 1').get() as { legacy: string | null; imported_from: string | null } | undefined
      if (row === undefined) return null
      recorded = row.legacy
      imported = row.imported_from
    } finally { db.close() }
  } catch { return null }
  const now = legacyBytes()
  const nowText = typeof now === 'string' ? now : null
  if (nowText === recorded && (imported !== null) === (now !== undefined)) return null
  if (recorded === null && now === undefined) return null
  const a = (recorded === null ? {} : parseDoc(recorded) ?? {}) as Record<string, unknown>
  const b = (nowText === null ? {} : parseDoc(nowText) ?? {}) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort()
  return { recorded: recorded !== null, present: now !== undefined, keys }
}

/**
 * Settle a record that cannot be read (install, uninstall and the config
 * command do this first): a database that is not one replaced, a record
 * that does not parse or is missing replaced, each by a record whose
 * approvals are unknown. Returns where the unreadable record is kept, or
 * null when it read.
 */
export function repairInstallState(): string | null {
  if (!installStateUnreadable() || installStateLocked()) return null
  let backup: string | null = null
  transact((state) => {
    backup = Object.values(state.toolApprovals?.unknown ?? {})[0]?.backup ?? null
    return false
  })
  return backup
}

/**
 * Change the record: in one transaction, read it (settling one that cannot
 * be read), let `fn` change it in place or return a new one, and write it.
 * `fn` returning false writes nothing.
 */
export function updateInstallState(fn: (state: InstallState) => InstallState | false | void): void {
  transact(fn)
}

/** Record that install created a file where none was. */
export function recordCreatedFile(file: string): void {
  if (readInstallState().createdFiles?.[file]) return
  updateInstallState((state) => {
    state.createdFiles = { ...state.createdFiles, [file]: { at: new Date().toISOString() } }
    return state
  })
}

/** Whether install's record says install created this file. */
export function installCreated(file: string): boolean {
  return readInstallState().createdFiles?.[file] !== undefined
}

/** Forget that install created a file (deleted, or no longer install's to delete). */
export function forgetCreatedFile(file: string): void {
  if (!installCreated(file)) return
  updateInstallState((state) => {
    const files = { ...state.createdFiles }
    delete files[file]
    if (Object.keys(files).length > 0) state.createdFiles = files
    else delete state.createdFiles
    return state
  })
}

const sameWritten = (a: WrittenFile, b: WrittenFile): boolean => a.real === b.real && a.what === b.what && a.client === b.client

/** Every file install's record says it wrote (D1758): empty where the record names none or cannot be read. */
export function readWritten(): WrittenFile[] {
  const written = readInstallState().written
  return Array.isArray(written) ? written : []
}

/** Record files install wrote: one entry for a real path, what and client, the newest kept. One transaction. */
export function recordWritten(entries: readonly WrittenFile[]): void {
  if (entries.length === 0) return
  updateInstallState((state) => {
    // Each entry in its own place, so a run that wrote nothing new finds the
    // record as it is and leaves the database unwritten (D1858).
    let next = Array.isArray(state.written) ? [...state.written] : []
    for (const e of entries) {
      const at = next.findIndex((w) => sameWritten(e, w))
      if (at < 0) next.push(e)
      else next = next.map((w, i) => i === at ? e : w).filter((w, i) => i === at || !sameWritten(e, w))
    }
    if (JSON.stringify(next) === JSON.stringify(state.written)) return false
    state.written = next
    return state
  })
}

/** Forget the entries `gone` names, in one transaction: a file uninstall took back. */
export function forgetWritten(gone: (entry: WrittenFile) => boolean): void {
  if (!readWritten().some(gone)) return
  updateInstallState((state) => {
    const rest = (Array.isArray(state.written) ? state.written : []).filter((w) => !gone(w))
    if (rest.length > 0) state.written = rest
    else delete state.written
    return state
  })
}
