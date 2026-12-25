/**
 * node:sqlite adapter implementing the Database interface (D278).
 *
 * Node's built-in SQLite is a synchronous binding with no native
 * dependency of ours: the SQLite is the one the running Node carries,
 * so the version and the FTS5 flag are read from the process, never
 * assumed (`sqliteVersion`, `hasFts5`). The floor is Node 24.16 — the
 * first build whose text reads round-trip an embedded NUL and whose
 * `node:sqlite` loads without an experimental warning.
 *
 * What this adapter owns that better-sqlite3 gave for free:
 * - `transaction()`: BEGIN IMMEDIATE / DEFERRED at the top, SAVEPOINT
 *   nesting below it, keyed on `isTransaction`.
 * - `pragma()`: a read returns `[{ <name>: value }]` rows, the array
 *   shape every consumer already reads; a write is `PRAGMA k = v`.
 * - the defaults: node:sqlite opens with `synchronous = FULL`, which is
 *   twenty-five times slower per single-row transaction than NORMAL on
 *   this schema (research of 2026-10-11); DEFAULT_PRAGMAS sets NORMAL,
 *   and every raw opener that bypasses the wrapper must set its own.
 * - the error vocabulary: errors are `ERR_SQLITE_ERROR` with `errcode`
 *   and `errstr`, never `SQLITE_BUSY` strings. `errcode` is the EXTENDED
 *   result code (SQLITE_BUSY_SNAPSHOT is 517, SQLITE_READONLY_DIRECTORY
 *   1544); the primary code is its low byte, which is what `isBusyError`
 *   and `isCantOpenError` compare, falling back to the message.
 *
 * Known deltas a consumer can observe: rows have a null prototype, a
 * BLOB reads as a Uint8Array (the content codec accepts either), there is
 * no `fileMustExist` (`openRaw` emulates it with an existence check). An
 * integer past 2^53, which node:sqlite refuses to hand over, is rounded to
 * the nearest number (`roundedRead`, D1887).
 */

import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { chmodSync, existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Database, Statement, RunResult } from './database.js'
import { SchemaVersionError, newerSchemaLine } from '../errors/index.js'
import { dbg, warn } from '../debug.js'

/** The raw handle this adapter wraps; what the hooks hold directly. */
export type RawDatabase = DatabaseSync

/** The slice of a handle that read-mostly helpers (checkpoints, the
 *  registry, references) need: a raw DatabaseSync and a wrapped Database
 *  both satisfy it, so a helper typed on it serves hooks and the store
 *  alike without either driver's full surface. */
export interface SqlHandle {
  prepare(sql: string): {
    run(...params: unknown[]): unknown
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
  exec(sql: string): unknown
}

/** Pragmas applied on every wrapped open. Aligned with planning/04. */
export const DEFAULT_PRAGMAS: Array<[string, string]> = [
  ['journal_mode', 'WAL'],
  ['synchronous', 'NORMAL'],
  ['foreign_keys', 'ON'],
  ['mmap_size', '268435456'], // 256 MB
  ['temp_store', 'MEMORY'],
  ['busy_timeout', '10000'], // ms
]

// ── SQLite result codes this adapter names ──────────────────────────────
/** Marks an error a statement met inside a transaction whose BEGIN had
 *  already taken the write lock (#27 of the beta.5 review): a lock refusal
 *  then is the work's own (another connection the work wrote through, a
 *  table lock), never the store refusing every writer. */
const AFTER_BEGIN = Symbol.for('treecontext.afterBegin')
export function markAfterBegin(err: unknown): unknown {
  if (err !== null && typeof err === 'object') { try { Object.defineProperty(err, AFTER_BEGIN, { value: true }) } catch { /* frozen */ } }
  return err
}
/** Whether `err` was met after its transaction's BEGIN took the lock. */
export function metAfterBegin(err: unknown): boolean {
  return err !== null && typeof err === 'object' && (err as Record<symbol, unknown>)[AFTER_BEGIN] === true
}

export const SQLITE_BUSY = 5
export const SQLITE_LOCKED = 6
export const SQLITE_CANTOPEN = 14

/** The shape node:sqlite throws: an Error with the Node code and the
 *  SQLite EXTENDED result code beside it (`primaryCode` takes the low byte). */
export interface SqliteError extends Error {
  code?: string
  errcode?: number
  errstr?: string
}

/** The primary SQLite result code of an error's `errcode` (its low byte:
 *  517 SQLITE_BUSY_SNAPSHOT → 5), or undefined when there is none. */
export function primaryCode(err: unknown): number | undefined {
  const c = (err as SqliteError | null)?.errcode
  return typeof c === 'number' ? c & 0xff : undefined
}

/** True if `err` is a SQLITE_BUSY / SQLITE_LOCKED error (any extended form:
 *  BUSY_SNAPSHOT, BUSY_RECOVERY, LOCKED_SHAREDCACHE…), by primary code first
 *  and by message as the fallback (a wrapped or re-thrown error may have
 *  lost its errcode but keeps its text). */
export function isBusyError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const e = err as SqliteError
  const p = primaryCode(e)
  if (p === SQLITE_BUSY || p === SQLITE_LOCKED) return true
  return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i.test(
    (e.code ?? '') + ' ' + e.message,
  )
}

/** True if `err` is SQLite's "unable to open database file" (any extended form). */
export function isCantOpenError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return primaryCode(err) === SQLITE_CANTOPEN || /unable to open database file/i.test((err as Error).message)
}

function cantOpen(path: string): SqliteError {
  const e = new Error(`unable to open database file: ${path}`) as SqliteError
  e.code = 'ERR_SQLITE_ERROR'
  e.errcode = SQLITE_CANTOPEN
  e.errstr = 'unable to open database file'
  return e
}

export interface OpenRawOptions {
  /** Open read-only (SQLITE_OPEN_READONLY). A missing file is an error. */
  readOnly?: boolean
  /** Refuse to create the file: a missing path throws SQLITE_CANTOPEN
   *  (errcode 14), as better-sqlite3's `fileMustExist` did. */
  mustExist?: boolean
  /** busy_timeout in milliseconds, set at open. Default
   *  DEFAULT_RAW_TIMEOUT_MS: node:sqlite's own default is 0, so a raw
   *  reader opened beside a transient exclusive window (WAL recovery after
   *  a crash, a checkpoint at shutdown) would fail at once where the old
   *  driver waited 5 s; the wrapped door sets busy_timeout again from
   *  DEFAULT_PRAGMAS. */
  timeoutMs?: number
}

/** The raw opener's default busy wait, what better-sqlite3's constructor
 *  defaulted `timeout` to. */
export const DEFAULT_RAW_TIMEOUT_MS = 5000

/** A path SQLite reads as something other than a plain file: `:memory:`,
 *  the empty string (a private temporary database) and `file:` URIs, whose
 *  query string may itself say `mode=ro` or `mode=memory`. The existence
 *  check below has nothing to say about these. */
function isPlainFilePath(path: string): boolean {
  return path !== '' && path !== ':memory:' && !path.startsWith('file:')
}

/**
 * G-7 (open note 5): a store made read-only while no connection has it open
 * has no -shm; a read-only connection then creates its -shm and -wal at the
 * store's own read-only mode, and they outlive it (SQLite removes them only
 * at a close that checkpointed, which a read-only connection never makes).
 * Made writable again, the store refused every write through them, with no
 * word why. So before a read-write open (the -shm is opened at the first
 * read, after the open is too late for this connection), a sidecar of this
 * user's that lacks owner write is given the store file's own mode, while
 * the store file has owner write: never a mode the store file does not
 * carry (a sidecar left 0444 beside a 0600 store becomes 0600, not 0644),
 * never another user's file (S11: broader permissions are not this opener's
 * to change). Best effort; a sidecar left as it was is reported by the
 * hooks' storeRefusesWrites.
 */
export function repairSidecarModes(dbPath: string): void {
  if (!isPlainFilePath(dbPath) || process.platform === 'win32') return
  let own: number | null = null
  for (const side of [`${dbPath}-shm`, `${dbPath}-wal`]) {
    try {
      const st = statSync(side, { throwIfNoEntry: false })
      if (st === undefined || (st.mode & 0o200) !== 0) continue
      if (process.getuid !== undefined && st.uid !== process.getuid()) continue
      own ??= (statSync(dbPath, { throwIfNoEntry: false })?.mode ?? 0) & 0o777
      if ((own & 0o200) === 0) return
      chmodSync(side, own)
      dbg('sqlite', 'sidecar given owner write back', { sidecar: side })
    } catch { /* left as it was: the store's refusal says so */ }
  }
}

/** The one raw opener. Every site that holds a DatabaseSync directly
 *  (hooks, doctor probes, the stores tools) opens through here so the
 *  open options are spelled once.
 *
 *  `mustExist` is emulated: node:sqlite has no flag that omits
 *  SQLITE_OPEN_CREATE, so a missing plain file is refused by an existence
 *  check before the open. That check is not atomic with the open (a file
 *  unlinked in between is created empty), which better-sqlite3's
 *  `fileMustExist` was; every caller passing it also passes `readOnly`
 *  except the merge destination, which holds a lease. */
export function openRaw(path: string, opts: OpenRawOptions = {}): DatabaseSync {
  if ((opts.mustExist || opts.readOnly) && isPlainFilePath(path) && !existsSync(path)) {
    throw cantOpen(path)
  }
  if (!opts.readOnly) repairSidecarModes(path)
  const ctor: { readOnly?: boolean; timeout?: number } = {}
  if (opts.readOnly) ctor.readOnly = true
  ctor.timeout = opts.timeoutMs ?? DEFAULT_RAW_TIMEOUT_MS
  return new RawConnection(path, ctor)
}

// ── an integer past 2^53 (D1887) ────────────────────────────────────────

/** The row with every bigint a number again, rounded to the nearest. */
function inNumbers<T>(row: T): T {
  const r = row as Record<string, unknown>
  for (const k in r) if (typeof r[k] === 'bigint') r[k] = Number(r[k])
  return row
}

/**
 * One read, where an integer past 2^53 costs nothing but its last digits.
 * An imported entry's date, or a number in its metadata, may be one: the
 * column takes 1e18 as an integer, and node:sqlite then throws at the read,
 * so one entry failed every search, export and merge that met it. The read
 * is run again with the integers whole, and they are rounded, which gives
 * back exactly the number a file held: a number in JSON was one of
 * JavaScript's to begin with. Only a read is run again: a write that returns
 * such an integer has been done, and throws as before.
 */
function roundedRead<T>(stmt: StatementSync, writes: () => boolean, read: () => T): T {
  try {
    return read()
  } catch (err) {
    if ((err as SqliteError | null)?.code !== 'ERR_OUT_OF_RANGE' || writes()) throw err
    stmt.setReadBigInts(true)
    try {
      const out = read()
      if (Array.isArray(out)) for (const row of out) inNumbers(row)
      return Array.isArray(out) ? out : inNumbers(out)
    } finally {
      stmt.setReadBigInts(false)
    }
  }
}

/** What `openRaw` hands out: a DatabaseSync whose reads round. */
class RawConnection extends DatabaseSync {
  override prepare(...args: Parameters<DatabaseSync['prepare']>): StatementSync {
    const stmt = super.prepare(...args)
    const { get, all } = stmt
    const writes = (): boolean => WRITES_RE.test(args[0])
    stmt.get = (...p: unknown[]) => roundedRead(stmt, writes, () => get.apply(stmt, p as never))
    stmt.all = (...p: unknown[]) => roundedRead(stmt, writes, () => all.apply(stmt, p as never))
    return stmt
  }
}

// ── pragma helpers for raw handles ──────────────────────────────────────

/** `PRAGMA <source>` as rows: `[{ <name>: value }]`, or `[]` for a pragma
 *  that returns nothing (most writes). The shape better-sqlite3's
 *  `pragma()` returned. */
export function pragmaRows(db: SqlHandle, source: string): Array<Record<string, unknown>> {
  return db.prepare(`PRAGMA ${source}`).all() as Array<Record<string, unknown>>
}

/** The first column of the first row of `PRAGMA <source>`, or undefined:
 *  what better-sqlite3's `pragma(x, { simple: true })` returned. */
export function pragmaValue(db: SqlHandle, source: string): unknown {
  const row = pragmaRows(db, source)[0]
  if (row === undefined) return undefined
  for (const k in row) return row[k]
  return undefined
}

/** Write a pragma: `PRAGMA <source>`, result discarded. */
export function setPragma(db: SqlHandle, source: string): void {
  db.prepare(`PRAGMA ${source}`).all()
}

/** The SQLite version the running Node carries. */
export function sqliteVersion(): string {
  return process.versions.sqlite ?? 'unknown'
}

/** Whether this Node's SQLite was compiled with FTS5, read from an open
 *  database's compile options — a distro Node built against a system
 *  SQLite may lack it at any version. */
export function hasFts5(db?: SqlHandle): boolean {
  const own = db === undefined ? new DatabaseSync(':memory:') : null
  try {
    const rows = pragmaRows(db ?? own!, 'compile_options')
    return rows.some(r => Object.values(r).some(v => v === 'ENABLE_FTS5'))
  } finally {
    own?.close()
  }
}

// ── the Database adapter ────────────────────────────────────────────────

// ── the write schema check (D928, amending D265) ─────────────────────────

/** The ceiling each checked connection carries, by its raw handle, so a
 *  caller holding only the raw handle (the drain's replay of waiting
 *  events, hooks/door-replay.ts) checks against the same ceiling the
 *  store's open set. A handle not here is unchecked (hooks, migrations,
 *  doctor probes). */
const ceilings = new WeakMap<DatabaseSync, number>()

/** The write schema ceiling set on this raw handle's store, or null. */
export function writeSchemaCeilingOf(raw: DatabaseSync): number | null {
  return ceilings.get(raw) ?? null
}

const userVersionStmts = new WeakMap<DatabaseSync, StatementSync>()

/** Throws SchemaVersionError when the store behind `raw` is newer than the
 *  ceiling its open set (D928). Call it inside a write transaction, after
 *  its BEGIN IMMEDIATE holds the write lock, so no upgrade can commit
 *  between the check and the write. A handle with no ceiling passes. */
export function checkWriteSchema(raw: DatabaseSync): void {
  const ceiling = ceilings.get(raw)
  if (ceiling === undefined) return
  let stmt = userVersionStmts.get(raw)
  if (stmt === undefined) { stmt = raw.prepare('PRAGMA user_version'); userVersionStmts.set(raw, stmt) }
  const row = stmt.get() as { user_version?: unknown } | undefined
  const live = Number(row?.user_version ?? 0)
  if (live > ceiling) {
    throw new SchemaVersionError(newerSchemaLine(live, ceiling), { storeVersion: live, ceiling })
  }
}

/** A write on a raw handle outside any transaction, made one checked write
 *  transaction (BEGIN IMMEDIATE, the check, `fn`, COMMIT) when the handle
 *  has a ceiling; inside a transaction (whose BEGIN checked) or on an
 *  unchecked handle, `fn` alone, exactly as before. */
export function inCheckedWrite<T>(db: unknown, fn: () => T): T {
  const raw = db as DatabaseSync
  if (!(raw instanceof DatabaseSync) || raw.isTransaction || !ceilings.has(raw)) return fn()
  raw.exec('BEGIN IMMEDIATE')
  try {
    checkWriteSchema(raw)
    const out = fn()
    raw.exec('COMMIT')
    return out
  } catch (err) {
    if (raw.isTransaction) { try { raw.exec('ROLLBACK') } catch { /* already gone */ } }
    throw markAfterBegin(err)
  }
}

/** A statement that writes the store (DML, with or without RETURNING), by
 *  its text: such a statement run outside a transaction on a checked
 *  connection is run as its own checked write transaction. */
const WRITES_RE = /^(?:\s|--[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*(?:INSERT|UPDATE|DELETE|REPLACE)\b|^(?:\s|--[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*WITH\b[\s\S]*\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO|UPDATE\b[\s\S]*?\bSET|DELETE\s+FROM)\b/i

const SKIP = String.raw`(?:\s|--[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*`

/** A statement leading the text that opens a transaction outside one: a
 *  SAVEPOINT (SQLite starts the transaction DEFERRED) or a hand-written
 *  BEGIN. Run on a checked connection it is made a checked begin. Group 1 is
 *  the statement itself, to its `;` or the end; group 2 is the BEGIN's mode
 *  where it names one. */
const OPENS_RE = new RegExp(
  `^(${SKIP}(?:SAVEPOINT\\s+(?:"(?:[^"]|"")*"|\\[[^\\]]*\\]|\`[^\`]*\`|'(?:[^']|'')*'|[\\w$]+)|BEGIN(?:\\s+(DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\\s+TRANSACTION)?)\\s*)(?:;|$)`,
  'i',
)

/** How a leading statement opens a transaction: `lock` where it holds no
 *  write lock once it has run (a SAVEPOINT, BEGIN, BEGIN DEFERRED), `held`
 *  where it took it (BEGIN IMMEDIATE, BEGIN EXCLUSIVE), `null` where it is
 *  no opening. */
function openingOf(sql: string): { text: string; rest: string; lock: boolean } | null {
  const m = OPENS_RE.exec(sql)
  if (m === null) return null
  const mode = (m[2] ?? '').toUpperCase()
  return { text: m[1]!, rest: sql.slice(m[0].length), lock: mode !== 'IMMEDIATE' && mode !== 'EXCLUSIVE' }
}

class NodeSqliteStatement implements Statement {
  constructor(private readonly stmt: StatementSync, private readonly owner: NodeSqliteDatabase, private readonly writes: boolean, private readonly opens: { lock: boolean } | null) {}

  private readonly isWrite = (): boolean => this.writes

  /** A write outside any transaction on a checked connection runs as its
   *  own checked transaction (D928): the autocommit write an upgrade could
   *  slip under is gone. A SAVEPOINT or a BEGIN there opens the transaction
   *  and is checked once it holds the write lock. Otherwise exactly the
   *  statement. */
  private guarded<T>(fn: () => T): T {
    if (!this.owner.checksAutocommitWrites()) return fn()
    if (this.writes) return this.owner.transaction(fn)
    if (this.opens !== null) return this.owner.checkedOpening(fn, this.opens.lock)
    return fn()
  }

  run(...params: unknown[]): RunResult {
    const r = this.guarded(() => this.stmt.run(...(params as never[])))
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid }
  }

  get(...params: unknown[]): Record<string, unknown> | undefined {
    return this.guarded(() => roundedRead(this.stmt, this.isWrite, () => this.stmt.get(...(params as never[])))) as Record<string, unknown> | undefined
  }

  all(...params: unknown[]): Array<Record<string, unknown>> {
    return this.guarded(() => roundedRead(this.stmt, this.isWrite, () => this.stmt.all(...(params as never[])))) as Array<Record<string, unknown>>
  }

  iterate(...params: unknown[]): IterableIterator<Record<string, unknown>> {
    // B-3.5: a write (or a transaction's opening) is run whole inside the
    // check, as run/get/all are; a read stays lazy and unchecked.
    if (this.writes || this.opens !== null) return this.guarded(() => [...this.stmt.iterate(...(params as never[]))])[Symbol.iterator]() as IterableIterator<Record<string, unknown>>
    return this.rows(params)
  }

  /** A read's rows one at a time. A read half done cannot be run again, so
   *  its integers are read whole from the start (D1887). */
  private *rows(params: unknown[]): IterableIterator<Record<string, unknown>> {
    this.stmt.setReadBigInts(true)
    try {
      for (const row of this.stmt.iterate(...(params as never[]))) yield inNumbers(row as Record<string, unknown>)
    } finally {
      this.stmt.setReadBigInts(false)
    }
  }
}

export class NodeSqliteDatabase implements Database {
  private closed = false
  private savepointDepth = 0
  private writeSchemaCeiling: number | null = null
  readonly secureDelete: boolean
  /** The path the caller opened, as spelled (made absolute), when the
   *  opener had one: node:sqlite's location() resolves symlinks (macOS's
   *  /var → /private/var), better-sqlite3's name kept the caller's
   *  spelling, and the store's backups and paths are named from this. */
  private readonly openedPath: string | undefined

  constructor(
    private readonly db: DatabaseSync,
    opts?: { secureDelete?: boolean | undefined; readOnly?: boolean | undefined; timeoutMs?: number | undefined; openedPath?: string | undefined },
  ) {
    this.secureDelete = opts?.secureDelete ?? false
    this.openedPath = opts?.openedPath
    // busy_timeout FIRST, at the raw opener's wait (or the caller's), for
    // the pragmas below. A DatabaseSync the caller built with node:sqlite's
    // own default has a busy timeout of 0, and `journal_mode = WAL` (a lock,
    // and the first open after a crash or a last-close is WAL recovery) used
    // to run before any wait was set: with several processes opening one
    // store at the same instant a loser threw "database is locked" at once
    // instead of waiting its turn (the checkpoint race stress: 12 of 20
    // rounds of six writers failed here). The wrapper's own 10 s default is
    // set LAST, as it always was, so it never lengthens the wait of the
    // open itself; a caller's busy timeout outranks it.
    const openWait = opts?.timeoutMs ?? DEFAULT_RAW_TIMEOUT_MS
    setPragma(this.db, `busy_timeout = ${openWait}`)
    for (const [key, value] of DEFAULT_PRAGMAS) {
      // journal_mode is a write when it changes the mode: a read-only handle
      // on a rollback-journal file would throw here (WAL is already the
      // store's recorded mode). The other defaults are no-ops on a read-only
      // handle. A caller's busy timeout outranks the default.
      if (opts?.readOnly && key === 'journal_mode') continue
      if (key === 'busy_timeout' && opts?.timeoutMs !== undefined) {
        setPragma(this.db, `busy_timeout = ${opts.timeoutMs}`)
        continue
      }
      setPragma(this.db, `${key} = ${value}`)
    }
    // Security S6: opt-in secure delete
    if (this.secureDelete) setPragma(this.db, 'secure_delete = ON')
  }

  /** The wrapped handle, for callers that need the driver's own surface
   *  (the backup call, the hooks' raw reads). */
  get raw(): DatabaseSync {
    return this.db
  }

  prepare(sql: string): Statement {
    return new NodeSqliteStatement(this.db.prepare(sql), this, WRITES_RE.test(sql), openingOf(sql))
  }

  exec(sql: string): void {
    if (this.checksAutocommitWrites()) {
      if (WRITES_RE.test(sql)) { this.transaction(() => this.db.exec(sql)); return }
      // A leading SAVEPOINT or BEGIN opens the transaction: it alone first,
      // checked, then the rest of the text inside the transaction it opened.
      const opening = openingOf(sql)
      if (opening !== null) {
        this.checkedOpening(() => this.db.exec(opening.text), opening.lock)
        if (opening.rest.trim() !== '') this.db.exec(opening.rest)
        return
      }
    }
    this.db.exec(sql)
  }

  /** The one door every top-level opening of a transaction goes through on a
   *  checked connection (D928): `transaction()`'s BEGIN IMMEDIATE, a
   *  hand-written BEGIN, a top-level SAVEPOINT. `open` opens the transaction;
   *  where it holds no write lock yet (`lock`: a SAVEPOINT, BEGIN DEFERRED)
   *  the lock is taken at once, by a write that changes nothing; then the
   *  schema is checked under the lock, so no upgrade can commit between the
   *  check and the write. Refused, or the lock not got, the transaction it
   *  opened is rolled back. A SAVEPOINT stays SQLite's own: its RELEASE
   *  commits, ROLLBACK TO keeps the transaction. */
  checkedOpening<T>(open: () => T, lock: boolean, check = true): T {
    if (lock) this.findLockTable()
    const out = open()
    if (!this.db.isTransaction) return out
    if (lock) {
      try {
        this.takeWriteLock()
      } catch (err) {
        this.lockTable = null
        try { this.db.exec('ROLLBACK') } catch { /* already gone */ }
        // A store a newer build changed (the lock table gone with it) answers
        // as the schema check does, with the restart line, not as the lock's
        // own failure; the transaction is rolled back, so the check reads
        // the store's version alone.
        if (check) {
          try { checkWriteSchema(this.db) } catch (refused) {
            // Only the schema's own refusal replaces the lock's failure; any
            // other error of the version read leaves the lock's error as it was.
            if (refused instanceof SchemaVersionError) throw markAfterBegin(refused)
          }
        }
        throw err
      }
    }
    if (check) {
      try {
        checkWriteSchema(this.db)
      } catch (err) {
        try { this.db.exec('ROLLBACK') } catch { /* already gone */ }
        throw markAfterBegin(err)
      }
    }
    return out
  }

  /** Takes the write lock of the transaction open now, changing no data: a
   *  DELETE that matches no row, on a table of the store (SQLite takes the
   *  lock when it starts the statement, as it does for any write). The table
   *  is named before the transaction opens, by `writeLockTable`; a store with
   *  none has nothing to protect and falls back to `incremental_vacuum(0)`,
   *  the one other write with no data to change, which on an
   *  auto_vacuum=INCREMENTAL store empties the freelist (D928). */
  private takeWriteLock(): void {
    if (this.lockTable !== null) {
      this.db.exec(`DELETE FROM "${this.lockTable.replace(/"/g, '""')}" WHERE 0`)
      return
    }
    this.db.prepare('PRAGMA main.incremental_vacuum(0)').all()
  }

  /** A real, non-virtual table of the store, read outside any transaction so
   *  that the read leaves no snapshot behind the lock to be taken. */
  private lockTable: string | null = null
  private findLockTable(): void {
    if (this.lockTable !== null) return
    const row = this.db.prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY rootpage LIMIT 1",
    ).get() as { name?: unknown } | undefined
    if (typeof row?.name === 'string') this.lockTable = row.name
  }

  setWriteSchemaCeiling(ceiling: number | null): void {
    this.writeSchemaCeiling = ceiling
    if (ceiling === null) ceilings.delete(this.db)
    else ceilings.set(this.db, ceiling)
  }

  /** Whether a write statement run now, outside any transaction, is made
   *  its own checked transaction: a ceiling is set and none is open. */
  checksAutocommitWrites(): boolean {
    return this.writeSchemaCeiling !== null && !this.db.isTransaction
  }

  transaction<T>(fn: () => T, opts?: { mode?: 'deferred' | 'immediate'; bypassSchemaCheck?: boolean }): T {
    // Immediate by default — see the Database interface note on
    // SQLITE_BUSY_SNAPSHOT. Nested calls become savepoints regardless of
    // mode, so the default is safe inside an outer transaction.
    if (this.db.isTransaction) {
      const name = `tc_sp_${this.savepointDepth + 1}`
      this.db.exec(`SAVEPOINT ${name}`)
      this.savepointDepth++
      try {
        const out = fn()
        this.db.exec(`RELEASE SAVEPOINT ${name}`)
        return out
      } catch (err) {
        try { this.db.exec(`ROLLBACK TO SAVEPOINT ${name}`); this.db.exec(`RELEASE SAVEPOINT ${name}`) } catch { /* the outer transaction decides */ }
        throw err
      } finally {
        this.savepointDepth--
      }
    }
    const mode = opts?.mode ?? 'immediate'
    // D928 (amending D265): check the live schema version INSIDE the write
    // transaction, after BEGIN IMMEDIATE holds the write lock, so no
    // concurrent upgrade can commit between the check and the write. The
    // opening is the one door a hand-written BEGIN and a SAVEPOINT use too.
    const check = mode !== 'deferred' && !opts?.bypassSchemaCheck && this.writeSchemaCeiling !== null
    this.checkedOpening(() => this.db.exec(mode === 'deferred' ? 'BEGIN DEFERRED' : 'BEGIN IMMEDIATE'), false, check)
    try {
      const out = fn()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      // fn may have ended the transaction itself (a ROLLBACK in SQL);
      // only roll back what is still open.
      if (this.db.isTransaction) {
        try { this.db.exec('ROLLBACK') } catch { /* already gone */ }
      }
      throw markAfterBegin(err)
    }
  }

  pragma(key: string, value?: unknown): unknown {
    if (value === undefined) return pragmaRows(this.db, key)
    return pragmaRows(this.db, `${key} = ${String(value)}`)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.db.isOpen) this.db.close()
  }

  /**
   * Security S6: run VACUUM + WAL checkpoint (TRUNCATE) to scrub deleted
   * data from the database file. Only meaningful when secure_delete is
   * ON; called after clear() and bulk deletes. VACUUM cannot run inside
   * a transaction, so there is a small window between the DELETE and the
   * VACUUM where new writes could land — accepted per SQLite design.
   */
  secureWipe(): void {
    if (!this.secureDelete) return
    setPragma(this.db, 'wal_checkpoint(TRUNCATE)')
    this.db.exec('VACUUM')
  }

  get inTransaction(): boolean {
    return this.db.isTransaction
  }

  get path(): string | undefined {
    // location() is null for an in-memory or temporary database.
    const loc = this.db.location()
    if (!loc) return undefined
    return this.openedPath ?? loc
  }
}

export interface OpenNodeSqliteOptions extends OpenRawOptions {
  secureDelete?: boolean
}

/**
 * The library door (D278, D7): open a Database on a file path, or wrap a
 * DatabaseSync the caller already holds. Replaces `openBetterSqlite` and
 * `wrapBetterSqlite`. Synchronous: node:sqlite needs no dynamic import.
 */
export function openNodeSqlite(pathOrDb: string | DatabaseSync, opts: OpenNodeSqliteOptions = {}): Database {
  const wrapOpts = { secureDelete: opts.secureDelete, readOnly: opts.readOnly, timeoutMs: opts.timeoutMs }
  if (typeof pathOrDb === 'string') {
    dbg('sqlite', 'opening', { path: pathOrDb })
    const raw = openRaw(pathOrDb, opts)
    let db: NodeSqliteDatabase
    try {
      db = new NodeSqliteDatabase(raw, { ...wrapOpts, openedPath: resolve(pathOrDb) })
    } catch (err) {
      // The handle this call opened is this call's to close on the way out.
      try { raw.close() } catch { /* already gone */ }
      throw err
    }
    ensureDbFileMode(pathOrDb)
    dbg('sqlite', 'opened', { path: pathOrDb, wal: !opts.readOnly })
    return db
  }
  return new NodeSqliteDatabase(pathOrDb, wrapOpts)
}

/**
 * Security S11: ensure the database file has restrictive permissions.
 * On create, chmod to 0o600 (owner read/write only). On open, warn to
 * stderr if permissions are broader (but do not auto-fix — the user
 * may have intentionally set group-share).
 */
export function ensureDbFileMode(dbPath: string): void {
  try {
    const st = statSync(dbPath)
    const mode = st.mode & 0o777
    if (mode === 0o600) return
    if (mode > 0o600) {
      try {
        chmodSync(dbPath, 0o600)
      } catch {
        warn(
          `[treecontext] Warning: could not set ${dbPath} to mode 0600. ` +
          `Current mode: ${mode.toString(8)}. Consider tightening permissions manually.`,
        )
      }
    }
  } catch {
    // File may not exist yet (e.g. in-memory DB path) — ignore.
  }
}
