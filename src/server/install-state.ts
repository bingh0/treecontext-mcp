import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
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
  unknown?: Record<string, { at: string; backup: string | null }>
  /** What install wrote, per client slug and file. */
  written?: Record<string, Record<string, WrittenApprovals>>
}

export interface InstallState {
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

/** How long an update waits for another writer's transaction: the lock file's wait it replaces. */
const RECORD_BUSY_MS = 10_000

/** SQLite's extended result codes this module tells apart. */
const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26
const SQLITE_READONLY_ROLLBACK = 776

const SCHEMA = 'CREATE TABLE IF NOT EXISTS record (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL, imported_from TEXT)'

/**
 * Write a file whole or not at all: a temporary file beside it, then a
 * rename over it, so a reader never sees it missing or half written. On
 * Windows a rename onto an existing file can fail, so there the old file
 * goes first, as atomicWrite in installer.ts does. (The client files
 * install writes: Codex's and Antigravity CLI's hooks files, Claude Code's
 * settings.)
 */
export function writeAtomic(file: string, content: string, mode: number): void {
  mkdirSync(dirname(file), { recursive: true })
  sweepTemps(file)
  const tmp = `${file}.tmp.${process.pid}`
  writeFileSync(tmp, content, { mode })
  if (process.platform === 'win32') {
    try { unlinkSync(file) } catch { /* may not exist yet */ }
  }
  renameSync(tmp, file)
}

/** Whether a process of this id is running here (EPERM: running, another user's). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Leftover `<file>.tmp.<pid>` files of a process that died between its write and its rename. */
function sweepTemps(file: string): void {
  const prefix = `${basename(file)}.tmp.`
  let names: string[] = []
  try { names = readdirSync(dirname(file)) } catch { return }
  for (const name of names) {
    if (!name.startsWith(prefix)) continue
    const pid = Number(name.slice(prefix.length))
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || processAlive(pid)) continue
    try { unlinkSync(join(dirname(file), name)) } catch { /* gone */ }
  }
}

function unknownFor(backup: string | null): InstallState {
  const at = new Date().toISOString()
  return { toolApprovals: { unknown: Object.fromEntries(RECORDED_CLIENTS.map(c => [c, { at, backup }])) } }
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

/** install-state.json parsed: {} when absent, null when it is there and is not a record. */
function parseLegacy(): InstallState | null {
  const file = legacyInstallStatePath()
  if (!existsSync(file)) return {}
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return null }
  return parseDoc(text)
}

const errcode = (e: unknown): number | undefined => (e as { errcode?: number }).errcode

/**
 * The record as the database holds it: 'absent' when there is no database
 * or no record in it yet (an older build's install-state.json then
 * answers), null when the database or its record cannot be read as one.
 * Read only: opened read-only, no file is made beside it. A transaction a
 * killed writer left (a hot journal) is rolled back by a read-write open,
 * which SQLite does on any open that may write; nothing else is written.
 */
function readDb(): InstallState | null | 'absent' {
  const file = installStatePath()
  if (!existsSync(file)) return 'absent'
  const select = (db: DatabaseSync): InstallState | null | 'absent' => {
    const table = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'record'").get()
    if (table === undefined) return 'absent'
    const row = db.prepare('SELECT doc FROM record WHERE id = 1').get() as { doc: string } | undefined
    return row === undefined ? 'absent' : parseDoc(row.doc)
  }
  const open = (readOnly: boolean): InstallState | null | 'absent' => {
    const db = new DatabaseSync(file, { readOnly, timeout: RECORD_BUSY_MS })
    try { return select(db) } finally { db.close() }
  }
  try {
    return open(true)
  } catch (e) {
    if (errcode(e) === SQLITE_READONLY_ROLLBACK) {
      try { return open(false) } catch { return null }
    }
    return null
  }
}

/**
 * The record as it stands. A record that cannot be read reads as one whose
 * tool approvals are unknown for every client (never as empty); nothing is
 * moved by a read, so doctor can read it without changing it.
 */
export function readInstallState(): InstallState {
  const db = readDb()
  if (db !== 'absent') return db ?? unknownFor(null)
  return parseLegacy() ?? unknownFor(null)
}

/** The UTC moment a backup is named by: YYYYMMDDTHHMMSSZ. */
function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

const warnUnknown = (file: string, backup: string, moved: boolean): void => {
  console.error(`[warn] treecontext's install record ${file} could not be read; ${moved ? `it was moved to ${backup}` : `it is left where it is`}. `
    + 'Whether you turned tool approvals off is no longer known, so install writes none until you choose: '
    + 'treecontext config tool-approvals on, or off.')
}

/** The inode of a file, or null: what a corrupt database is judged by, so another process's fresh one is never moved. */
function inodeOf(file: string): number | null {
  let fd: number | null = null
  try {
    fd = openSync(file, 'r')
    return fstatSync(fd).ino
  } catch { return null } finally { if (fd !== null) closeSync(fd) }
}

/** Whether `file`'s first bytes are SQLite's header: an empty file is a database not yet written. */
function looksLikeDatabase(file: string): boolean {
  let fd: number | null = null
  try {
    fd = openSync(file, 'r')
    const buf = Buffer.alloc(16)
    const n = readSync(fd, buf, 0, 16, 0)
    return n === 0 || buf.subarray(0, n).toString('latin1') === 'SQLite format 3\u0000'
  } catch { return true } finally { if (fd !== null) closeSync(fd) }
}

/**
 * Run `fn` inside one write transaction on the record: the table made and
 * install-state.json imported first where there is no record yet, a record
 * that does not parse replaced by one whose approvals are unknown. `fn`
 * returns what the record becomes, or false for no change. Returns `fn`'s
 * result and where a record that could not be read went (null if none).
 */
function transact(fn: (state: InstallState) => InstallState | false | void): { backup: string | null } {
  const file = installStatePath()
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  for (let attempt = 0; ; attempt++) {
    const ino = existsSync(file) ? inodeOf(file) : null
    let db: DatabaseSync | null = null
    let backup: string | null = null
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
          // The one import of an older build's record, in the transaction
          // that makes the table: a second process waits on BEGIN IMMEDIATE
          // and then finds the row.
          const legacy = parseLegacy()
          if (legacy === null) {
            backup = legacyInstallStatePath()
            warnUnknown(backup, backup, false)
            state = unknownFor(backup)
          } else {
            state = legacy
          }
          stored = null
          db.prepare('INSERT INTO record (id, doc, imported_from) VALUES (1, ?, ?)')
            .run(JSON.stringify(state), existsSync(legacyInstallStatePath()) ? 'install-state.json' : null)
        } else {
          const parsed = parseDoc(row.doc)
          if (parsed === null) {
            // A record row that is not a record: kept beside the database, loudly.
            backup = `${file}.corrupt-${stamp()}`
            writeFileSync(backup, row.doc, { mode: 0o600 })
            warnUnknown(file, backup, true)
            state = unknownFor(backup)
            stored = null
          } else {
            state = parsed
            stored = row.doc
          }
        }
        const next = fn(state)
        const out = next === false ? state : (next ?? state)
        const text = JSON.stringify(out)
        if (text !== stored && (next !== false || stored === null)) {
          db.prepare('UPDATE record SET doc = ? WHERE id = 1').run(text)
        }
        db.exec('COMMIT')
      } catch (e) {
        try { db.exec('ROLLBACK') } catch { /* not in a transaction */ }
        throw e
      }
      return { backup }
    } catch (e) {
      const code = errcode(e)
      try { db?.close() } catch { /* closed */ }
      db = null
      const notADatabase = code === SQLITE_NOTADB || code === SQLITE_CORRUPT || !looksLikeDatabase(file)
      if (!notADatabase || attempt > 0) throw e
      // Not a database: moved aside, unless it is no longer the file judged
      // (another process moved it and made a fresh one in between).
      if (inodeOf(file) !== ino) continue
      const moved = `${file}.corrupt-${stamp()}`
      try { renameSync(file, moved) } catch { continue }
      try { renameSync(`${file}-journal`, `${moved}-journal`) } catch { /* none */ }
      warnUnknown(file, moved, true)
      transactFresh(moved)
      continue
    } finally {
      try { db?.close() } catch { /* closed */ }
    }
  }
}

/** A fresh record after a database that was not one: approvals unknown, the older record never imported over it. */
function transactFresh(backup: string): void {
  const file = installStatePath()
  const db = new DatabaseSync(file, { timeout: RECORD_BUSY_MS })
  try {
    db.exec('PRAGMA journal_mode = DELETE')
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(SCHEMA)
      db.prepare('INSERT OR IGNORE INTO record (id, doc, imported_from) VALUES (1, ?, NULL)').run(JSON.stringify(unknownFor(backup)))
      db.exec('COMMIT')
    } catch (e) {
      try { db.exec('ROLLBACK') } catch { /* none */ }
      throw e
    }
  } finally {
    db.close()
  }
}

/** Whether the record cannot be read: what install wrote can no longer be told from the developer's own. */
export function installStateUnreadable(): boolean {
  const db = readDb()
  return db === null || (db === 'absent' && parseLegacy() === null)
}

/**
 * Settle a record that cannot be read (install, uninstall and the config
 * command do this first): a database that is not one moved aside, a record
 * that does not parse replaced, each by a record whose approvals are
 * unknown. Returns where the unreadable record is, or null when it read.
 */
export function repairInstallState(): string | null {
  if (!installStateUnreadable()) return null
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
