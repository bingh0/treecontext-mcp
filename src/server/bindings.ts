/**
 * Project-fingerprint → store-name bindings.
 *
 * Before: store selection used a `.treecontext-store` file inside the
 * repository itself. A malicious checkout could ship that file and
 * redirect the local treecontext daemon to attach to somebody else's
 * store (security finding S3).
 *
 * Now: bindings live in `~/.treecontext/bindings.d/`, one file per
 * project named by a fingerprint derived from the project's git remote
 * URL (preferred) or the realpath of the project root (fallback); an
 * older build's `~/.treecontext/bindings.json` is read, never written
 * (D970 to D975). The repo contents are no longer part of the
 * store-selection trust boundary.
 *
 * Legacy sticky files are migrated one-time — see `maybeMigrateSticky`.
 * After migration they are not written again.
 */

import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import { execSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { dbg } from '../debug.js'

import { SAFE_STORE_RE } from '../tools/store-name.js'

const LEGACY_STICKY = '.treecontext-store'

/** At most this many bytes of a small file git reads (HEAD, commondir, a
 *  gitfile): git's own are a line long. */
const SMALL_FILE_BYTES = 4096

/**
 * The text of a small regular file, at most SMALL_FILE_BYTES read, or null:
 * a FIFO, a device (a symlink to /dev/zero), a directory, or a file that
 * does not open is never read (D419: validate before assuming).
 */
function readSmallFile(path: string): string | null {
  let fd: number | null = null
  try {
    fd = openSync(path, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0))
    if (!fstatSync(fd).isFile()) return null
    const buf = Buffer.alloc(SMALL_FILE_BYTES)
    const n = readSync(fd, buf, 0, SMALL_FILE_BYTES, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch {
    return null
  } finally {
    if (fd !== null) { try { closeSync(fd) } catch { /* already closed */ } }
  }
}

/**
 * Whether `dir` is a git directory as git itself judges one (D419; git's
 * `is_git_directory`): a HEAD that is a symbolic ref or an object name, and
 * an `objects` and a `refs` directory, read through `commondir` for a
 * linked worktree's git directory. A shape check, so no git binary is
 * needed and no subprocess is spent: the walk below runs where git itself
 * already answered nothing. Every file it reads is read bounded.
 */
function isGitDirectory(dir: string): boolean {
  try {
    if (!statSync(dir).isDirectory()) return false
    const headPath = join(dir, 'HEAD')
    if (!lstatSync(headPath).isSymbolicLink()) {
      const text = readSmallFile(headPath)?.trim()
      // git accepts `ref:` with or without the space before the ref.
      if (text === undefined || (!/^ref:\s*refs\//.test(text) && !/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(text))) return false
    }
    let common = dir
    const commondirFile = join(dir, 'commondir')
    if (existsSync(commondirFile)) {
      const raw = readSmallFile(commondirFile)?.trim()
      if (!raw) return false
      common = resolvePath(dir, raw)
    }
    return statSync(join(common, 'objects')).isDirectory() && statSync(join(common, 'refs')).isDirectory()
  } catch {
    return false
  }
}

/**
 * Whether the `.git` in `dir` is a repository git accepts (D419): a git
 * directory, or a gitfile whose `gitdir:` line names one. An empty
 * directory (Codex CLI's sandbox leaves those as mount points), a file of
 * anything else, or a gitfile naming nothing is no repository, whatever its
 * name.
 */
export function holdsRepository(dir: string): boolean {
  const entry = join(dir, '.git')
  try {
    if (statSync(entry).isDirectory()) return isGitDirectory(entry)
    const text = readSmallFile(entry)
    if (text === null) return false
    const first = text.split(/\r?\n/, 1)[0] ?? ''
    const m = /^gitdir: (.+)$/.exec(first)
    if (!m) return false
    return isGitDirectory(resolvePath(dir, m[1]!.trim()))
  } catch {
    return false
  }
}

/** Whether `dir` holds anything named `.git` at all. */
function holdsGitEntry(dir: string): boolean {
  try { lstatSync(join(dir, '.git')); return true } catch { return false }
}

/**
 * treecontext's own look upward, for where git named no repository: the
 * nearest directory whose `.git` is a repository git accepts (D419), never
 * one merely holding something named `.git`; null when there is none.
 */
function findRepositoryRoot(startDir: string): string | null {
  let current = startDir
  while (true) {
    if (holdsRepository(current)) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/**
 * The project root resolution of `cwd` reaches, whether a repository is
 * there, and every `.git` it passed over because it is no repository
 * (D419), for doctor to name: from `cwd` up to the root, and, where the
 * root is no repository's, all the way up. Read-only: nothing is bound.
 */
export function projectRootReport(cwd: string): {
  root: string; repository: boolean; passedOver: string[]
  /** A binding an earlier build made for a passed-over `.git`'s directory
   *  (the stub taken for a root, D419): that directory and its store, left
   *  as they were. Read from the bindings only; nothing is written. */
  priorBindings: Array<{ dir: string; store: string }>
  /** The store this directory is bound to now, if recorded. */
  boundStore: string | null
} {
  const facts = gitFacts(cwd)
  const { root, identity } = identityFrom(cwd, facts)
  const stops = [facts.primaryRoot, facts.toplevel, facts.walkedRoot]
    .filter((r): r is string => r !== null).map(realpathOr)
  const passedOver: string[] = []
  let current = realpathOr(cwd)
  while (true) {
    if (stops.some((s) => samePath(current, s))) break
    if (holdsGitEntry(current) && !holdsRepository(current)) passedOver.push(join(current, '.git'))
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  const view = new BindingsView()
  const storeOf = (fp: string): string | undefined => view.lookup(fp).entry?.store
  const boundStore = storeOf(fingerprint(identity)) ?? null
  const priorBindings: Array<{ dir: string; store: string }> = []
  // The spellings a binding of a stub's directory may be keyed under: its
  // real path, and every rung of the realpath ladder (§3.5) of each spelling
  // `cwd` reached it by, a symlinked ancestor's among them.
  const lexical: string[] = []
  for (let cur = resolvePath(cwd); ; cur = dirname(cur)) {
    lexical.push(cur)
    if (dirname(cur) === cur) break
  }
  for (const entry of passedOver) {
    const dir = dirname(entry)
    const spellings = lexical.filter((l) => samePath(realpathOr(l), dir))
    const store = [realpathOr(dir), ...pathSpellingVariants(dir), ...spellings.flatMap((l) => pathSpellingVariants(l))]
      .map((p) => storeOf(fingerprint(`path:${p}`)))
      .find((s): s is string => typeof s === 'string')
    if (store !== undefined && store !== boundStore) priorBindings.push({ dir, store })
  }
  return { root, repository: stops.length > 0, passedOver, priorBindings, boundStore }
}

// ── Where bindings live (D970 to D975) ────────────────────────────────
//
// One file per binding, `<fingerprint>.json`, in the bindings directory
// beside where bindings.json is (`bindings.d`; for a TREECONTEXT_BINDINGS_FILE
// naming `x.json`, `x.d` beside it). Nothing is locked (the owner's rulings
// of 2026-11-22 and 2026-11-23 on findings 46 and 66 of the beta.5 gate
// review, which retired the lock file of D729):
//
// - a NEW binding is made by exclusive creation of a complete file: written
//   under a temporary name in the directory, fsynced, hard-linked to its
//   final name (the link fails when the name exists), the temporary name
//   unlinked, the directory fsynced. The first writer wins; a writer that
//   loses reads the winner's file and answers with the winner's store. Two
//   projects never share a file, so they never contend at all.
// - a CHANGE (a repoint, the only writer that changes a binding) is a
//   temporary file, fsynced, renamed over the binding.
// - a filesystem without hard links takes an exclusive create of the final
//   name instead, so a reader can meet a file still being written: every
//   reader treats a file it cannot parse as not yet published, re-reads it
//   a short bounded while, and then takes it as absent for that call. Such a
//   file is never deleted and never side-filed by a reader; only a writer
//   side-files it, and only once it has stood past PUBLISH_GRACE_MS.
// - bindings.json, the one file older builds wrote whole under a lock, is
//   FROZEN: never written, read only for a fingerprint that has no file yet.
//   The resolver then publishes that entry as its file, by the same
//   exclusive creation, so the next read of it is the one small file.
//
// A writer that dies leaves at most a temporary file, which no reader reads
// and nothing waits on; the publishing path sweeps temporary files older
// than TEMP_SWEEP_MS. There is no holder to judge alive or dead.

function bindingsFilePath(): string {
  const override = process.env.TREECONTEXT_BINDINGS_FILE
  if (override) return override
  return join(homedir(), '.treecontext', 'bindings.json')
}

/** The bindings directory: beside the bindings file, `bindings.json` giving
 *  `bindings.d`, any other name `<name>.d`. */
export function bindingsDirPath(): string {
  const file = bindingsFilePath()
  return `${file.endsWith('.json') ? file.slice(0, -'.json'.length) : file}.d`
}

const FINGERPRINT_FILE_RE = /^[0-9a-f]{16}\.json$/
const FINGERPRINT_RE = /^[0-9a-f]{16}$/
const TEMP_PREFIX = '.tmp-'
/** How long a file that does not parse is re-read before it counts as absent for the call. */
const UNPUBLISHED_RETRIES = 5
const UNPUBLISHED_RETRY_MS = 20
/** How long a file that does not parse may still be a writer's, on a filesystem without hard links. */
const PUBLISH_GRACE_MS = 2_000
/** A temporary file older than this is a dead writer's: the publishing path removes it. */
const TEMP_SWEEP_MS = 60 * 60 * 1000
/** A binding file is a line of JSON; anything past this is not one. */
const ENTRY_MAX_BYTES = 64 * 1024
/** A repoint repeats its pass over the directory until a pass changes nothing, at most this many times. */
const REPOINT_MAX_PASSES = 8

const NOFOLLOW = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
const NONBLOCK = typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0

export interface BindingEntry {
  store: string
  updatedAt: number
  source: BindingSource
  /** A carried-forward binding's predecessors: the fingerprints whose
   *  bindings named the store it adopted. Doctor reads them to find a
   *  binding a repoint went past (D973). */
  from?: string[]
}

export interface Bindings {
  /**
   * `version` lets future migrations spot the shape. We ship v1; bump on
   * incompatible changes. Missing = legacy pre-file install.
   */
  version: 1
  projects: Record<string, BindingEntry>
}

/**
 * `carried-forward` is succession's own audit trail (§3, amended
 * 2026-08-20): a binding this machine wrote without the user asking,
 * because the project's identity source changed under it. Kept distinct
 * from 'git'/'path' so `stores list` and the detector can tell an
 * adopted binding from a first one (O3).
 */
export type BindingSource = 'git' | 'path' | 'migrated-sticky' | 'explicit' | 'carried-forward'

/**
 * How a read went. Writers must know: an empty result from a corrupt or
 * symlinked file used to be indistinguishable from an empty file, and the
 * next write lost every other project's binding (ruling 2026-08-15:
 * preserve, never clobber).
 *
 * 'corrupt' means the BYTES are bad (unparseable past the re-read, wrong
 * shape, a future version). 'unreadable' means the READ failed (EACCES,
 * EMFILE, EIO): the file may be healthy, so nothing is side-filed or
 * written on its account. 'symlink' is a link, or anything that is not a
 * regular file or directory, at the path: refused, never followed (S3).
 */
export type BindingsHealth = 'ok' | 'absent' | 'symlink' | 'corrupt' | 'unreadable'

/** The bindings directory's own state. A link or a non-directory there is refused (S3). */
function dirHealth(dir: string): BindingsHealth {
  try {
    const st = lstatSync(dir)
    if (st.isSymbolicLink()) {
      dbg('bindings', 'bindings directory is a symlink; refusing it', { dir })
      return 'symlink'
    }
    return st.isDirectory() ? 'ok' : 'symlink'
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'absent'
    dbg('bindings', 'bindings directory unreadable', { error: String(err) })
    return 'unreadable'
  }
}

type FileRead =
  | { state: 'ok'; entry: BindingEntry; raw: Record<string, unknown> }
  /** Parsed, but a store name out of the safe class: dropped, the project re-derives. */
  | { state: 'unsafe'; raw: Record<string, unknown>; judged: Judged }
  /** Parsed, but not a version-1 binding: somebody else's data, side-filed, never eaten. */
  | { state: 'corrupt'; raw: Record<string, unknown> | null; judged: Judged }
  /** Does not parse: maybe a writer still writing it (no hard links). */
  | { state: 'unpublished'; mtimeMs: number; judged: Judged }
  | { state: 'absent' }
  | { state: 'symlink' }
  | { state: 'unreadable' }

/** The file a read judged damaged: its inode and its bytes, so only that file is ever moved aside. */
interface Judged { ino: number; text: string }

function readEntryOnce(path: string): FileRead {
  let fd: number
  try {
    if (NOFOLLOW === 0 && lstatSync(path).isSymbolicLink()) return { state: 'symlink' }
    fd = openSync(path, fsConstants.O_RDONLY | NOFOLLOW | NONBLOCK)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { state: 'absent' }
    // O_NOFOLLOW on a link: ELOOP on Linux and macOS, EMLINK on FreeBSD.
    if (code === 'ELOOP' || code === 'EMLINK') {
      dbg('bindings', 'binding file is a symlink; refusing to read', { path })
      return { state: 'symlink' }
    }
    dbg('bindings', 'binding file unreadable', { path, error: String(err) })
    return { state: 'unreadable' }
  }
  let text: string
  let mtimeMs: number
  let ino: number
  try {
    const st = fstatSync(fd)
    // A FIFO or a device at the name is never read (D419).
    if (!st.isFile()) return { state: 'symlink' }
    if (st.size > ENTRY_MAX_BYTES) return { state: 'corrupt', raw: null, judged: { ino: st.ino, text: `<${st.size} bytes>` } }
    mtimeMs = st.mtimeMs
    ino = st.ino
    const buf = Buffer.alloc(Math.max(1, st.size))
    let n = 0
    while (n < buf.length) {
      const got = readSync(fd, buf, n, buf.length - n, n)
      if (got === 0) break
      n += got
    }
    text = buf.subarray(0, n).toString('utf8')
  } catch (err) {
    dbg('bindings', 'binding file unreadable', { path, error: String(err) })
    return { state: 'unreadable' }
  } finally {
    try { closeSync(fd) } catch { /* already closed */ }
  }
  const judged: Judged = { ino, text }
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return { state: 'unpublished', mtimeMs, judged } }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { state: 'corrupt', raw: null, judged }
  const raw = parsed as Record<string, unknown>
  if (raw['version'] !== 1 || typeof raw['store'] !== 'string') return { state: 'corrupt', raw, judged }
  if (!SAFE_STORE_RE.test(raw['store'])) {
    dbg('bindings', 'dropping binding with unsafe store value', { path })
    return { state: 'unsafe', raw, judged }
  }
  return { state: 'ok', entry: entryOf(raw), raw }
}

function entryOf(raw: Record<string, unknown>): BindingEntry {
  const entry: BindingEntry = {
    store: raw['store'] as string,
    updatedAt: typeof raw['updatedAt'] === 'number' ? raw['updatedAt'] : 0,
    source: (typeof raw['source'] === 'string' ? raw['source'] : 'path') as BindingSource,
  }
  const from = raw['from']
  if (Array.isArray(from) && from.every((f) => typeof f === 'string')) entry.from = from as string[]
  return entry
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** A binding file's read, a file that does not parse re-read a short bounded while first. */
function readEntry(path: string): FileRead {
  let r = readEntryOnce(path)
  for (let i = 0; r.state === 'unpublished' && i < UNPUBLISHED_RETRIES; i++) {
    sleepMs(UNPUBLISHED_RETRY_MS)
    r = readEntryOnce(path)
  }
  return r
}

function entryPath(dir: string, fp: string): string {
  return join(dir, `${fp}.json`)
}

/** What a binding file holds: one version-1 object, a line of JSON. */
function entryBody(raw: Record<string, unknown>): string {
  return JSON.stringify({ ...raw, version: 1 }) + '\n'
}

/** Fsync a directory, so a name just linked or renamed survives a power loss. Windows cannot open one: skipped. */
function fsyncDir(dir: string): void {
  let fd: number | null = null
  try {
    fd = openSync(dir, fsConstants.O_RDONLY)
    fsyncSync(fd)
  } catch { /* not supported here */ } finally {
    if (fd !== null) { try { closeSync(fd) } catch { /* closed */ } }
  }
}

/** A complete, fsynced file under a fresh temporary name in `dir`. */
function writeTemp(dir: string, body: string): string {
  const tmp = join(dir, `${TEMP_PREFIX}${process.pid}-${randomBytes(6).toString('hex')}`)
  const fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600)
  try {
    writeSync(fd, body)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  return tmp
}

/** The link failures that mean this filesystem has no hard links. */
const NO_LINK_CODES = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

/**
 * Publish `body` at `final` only if nothing is there: 'published', or
 * 'exists' when another writer's file holds the name. The temporary file is
 * always removed; a temporary file swept from under this writer (it stood
 * past TEMP_SWEEP_MS, a machine asleep) is written again, once. Throws on
 * any other failure.
 */
function publishExclusive(dir: string, final: string, body: string): 'published' | 'exists' {
  for (let attempt = 0; ; attempt++) {
    const tmp = writeTemp(dir, body)
    try {
      try {
        linkSync(tmp, final)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? ''
        if (code === 'EEXIST') return 'exists'
        if (code === 'ENOENT' && attempt === 0 && !existsSync(tmp)) continue
        if (!NO_LINK_CODES.has(code)) throw err
        return createInPlace(dir, final, body)
      }
      fsyncDir(dir)
      return 'published'
    } finally {
      try { unlinkSync(tmp) } catch { /* gone */ }
    }
  }
}

/**
 * No hard links here: an exclusive create of the final name. A reader
 * meeting it before the write lands reads it as not yet published. A writer
 * slower than a side-filer's grace (or a clock step) may find its file moved
 * aside and another published: it then reports the name taken, never a win
 * the name does not hold.
 */
function createInPlace(dir: string, final: string, body: string): 'published' | 'exists' {
  dbg('bindings', 'no hard links on this filesystem; exclusive create of the binding', { final })
  let fd: number
  try {
    fd = openSync(final, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, 0o600)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return 'exists'
    throw e
  }
  let mine: number
  try {
    writeSync(fd, body)
    fsyncSync(fd)
    mine = fstatSync(fd).ino
  } finally {
    closeSync(fd)
  }
  fsyncDir(dir)
  try {
    if (lstatSync(final).ino === mine) return 'published'
  } catch { /* moved and nothing there */ }
  dbg('bindings', 'the binding this writer created was moved aside before it was whole', { final })
  return 'exists'
}

/** Replace `final` with `body`: a temporary file, fsynced, renamed over it (written again once if swept). */
function replaceEntry(dir: string, final: string, body: string): void {
  for (let attempt = 0; ; attempt++) {
    const tmp = writeTemp(dir, body)
    try {
      if (process.platform === 'win32') {
        // Windows rename refuses an existing destination held open by a reader
        // only transiently; a retry or two rides it out.
        for (let i = 0; ; i++) {
          try { renameSync(tmp, final); break } catch (e) { if (i >= 3) throw e; sleepMs(20) }
        }
      } else {
        renameSync(tmp, final)
      }
      fsyncDir(dir)
      return
    } catch (err) {
      try { unlinkSync(tmp) } catch { /* gone */ }
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' && attempt === 0 && existsSync(final)) continue
      throw err
    }
  }
}

/** Temporary files a dead writer left, past TEMP_SWEEP_MS: removed. A live writer's is minutes younger. */
function sweepTemps(dir: string): void {
  let names: string[]
  try { names = readdirSync(dir) } catch { return }
  const now = Date.now()
  for (const name of names) {
    if (!name.startsWith(TEMP_PREFIX)) continue
    const path = join(dir, name)
    try {
      const st = lstatSync(path)
      if (st.isFile() && now - st.mtimeMs > TEMP_SWEEP_MS) unlinkSync(path)
    } catch { /* gone */ }
  }
}

/** The UTC moment a side-file is named by. */
function stamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

/** The bytes and inode at a path now, never through a link; null when nothing readable is there. */
function judgeNow(path: string): Judged | null {
  const r = readEntryOnce(path)
  if (r.state === 'corrupt' || r.state === 'unsafe' || r.state === 'unpublished') return r.judged
  if (r.state === 'ok') {
    try { return { ino: lstatSync(path).ino, text: entryBody(r.raw) } } catch { return null }
  }
  return null
}

/**
 * Move the damaged binding file a read judged aside, to
 * `<fp>.json.corrupt-<moment>-<pid>-<random>`, a name no other side-file
 * takes, so no bytes are ever overwritten. Only the file judged is moved: its
 * inode and bytes are checked again first ('changed' when they differ: a
 * writer finished it, or another side-filer replaced it); and when the file
 * moved is still not the one judged (replaced in the instant between), it
 * is linked back under its name, or kept aside where the name is taken
 * again. 'freed' when the name is free to publish at; 'refused' when the
 * move failed. The caller re-reads the name after anything but 'freed'.
 */
function sideFile(dir: string, fp: string, judged: Judged): 'freed' | 'changed' | 'refused' {
  const final = entryPath(dir, fp)
  const now = judgeNow(final)
  if (now === null || now.ino !== judged.ino || now.text !== judged.text) return 'changed'
  const aside = `${final}.corrupt-${stamp()}-${process.pid}-${randomBytes(3).toString('hex')}`
  try {
    renameSync(final, aside)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'changed'
    dbg('bindings', 'could not side-file a damaged binding; skipping write', { error: String(err) })
    return 'refused'
  }
  fsyncDir(dir)
  let movedIno: number | null = null
  try { movedIno = lstatSync(aside).ino } catch { /* gone */ }
  if (movedIno === judged.ino) {
    dbg('bindings', 'side-filed a damaged binding', { path: aside })
    return 'freed'
  }
  // Not the file judged: it goes back under its name, unless a binding is there now.
  try {
    linkSync(aside, final)
    try { unlinkSync(aside) } catch { /* gone */ }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? ''
    if (NO_LINK_CODES.has(code)) {
      const moved = readEntryOnce(aside)
      if (moved.state === 'ok') {
        try { if (publishExclusive(dir, final, entryBody(moved.raw)) === 'published') unlinkSync(aside) } catch { /* the side-file keeps it */ }
      }
    }
    // EEXIST: another binding holds the name now; the moved file is kept aside, whole.
  }
  fsyncDir(dir)
  return 'changed'
}

// ── bindings.json, frozen (D975) ──────────────────────────────────────

interface Legacy {
  health: BindingsHealth
  /** Entries that pass the safe-name gate. */
  projects: Record<string, BindingEntry>
  /** Every entry as written, the unsafe ones included: a repoint carries them as they are (B3). */
  raw: Record<string, Record<string, unknown>>
}

/** bindings.json is a few kilobytes per hundred projects; past this it is not one. */
const LEGACY_MAX_BYTES = 16 * 1024 * 1024

/**
 * bindings.json's bytes, never through a link and never a FIFO or device:
 * undefined when absent, 'symlink' when refused, 'unreadable' when the read failed.
 */
function legacyText(): string | 'symlink' | 'unreadable' | undefined {
  const path = bindingsFilePath()
  let fd: number
  try {
    if (NOFOLLOW === 0 && lstatSync(path).isSymbolicLink()) return 'symlink'
    fd = openSync(path, fsConstants.O_RDONLY | NOFOLLOW | NONBLOCK)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return undefined
    if (code === 'ELOOP' || code === 'EMLINK') return 'symlink'
    dbg('bindings', 'bindings file unreadable', { error: String(err) })
    return 'unreadable'
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) return 'symlink'
    if (st.size > LEGACY_MAX_BYTES) return 'unreadable'
    const buf = Buffer.alloc(st.size)
    let n = 0
    while (n < buf.length) {
      const got = readSync(fd, buf, n, buf.length - n, n)
      if (got === 0) break
      n += got
    }
    return buf.subarray(0, n).toString('utf8')
  } catch (err) {
    dbg('bindings', 'bindings file unreadable', { error: String(err) })
    return 'unreadable'
  } finally {
    try { closeSync(fd) } catch { /* closed */ }
  }
}

/** bindings.json's entries parsed from its text; null when it is not a version-1 bindings file. */
function parseLegacy(text: string): Pick<Legacy, 'projects' | 'raw'> | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown; projects?: unknown }
    if (!(parsed && parsed.version === 1 && parsed.projects && typeof parsed.projects === 'object' && !Array.isArray(parsed.projects))) return null
    const raw: Legacy['raw'] = {}
    const projects: Legacy['projects'] = {}
    for (const [fp, entry] of Object.entries(parsed.projects as Record<string, unknown>)) {
      // A key that is no fingerprint never becomes a file name (D972).
      if (!FINGERPRINT_RE.test(fp)) continue
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      raw[fp] = entry as Record<string, unknown>
      const store = (entry as { store?: unknown }).store
      if (typeof store === 'string' && SAFE_STORE_RE.test(store)) projects[fp] = entryOf(entry as Record<string, unknown>)
      else dbg('bindings', 'dropping binding with unsafe store value', { fingerprint: fp })
    }
    return { projects, raw }
  } catch {
    return null
  }
}

/** bindings.json as an older build left it. Read only: no build from this one writes it. */
function readLegacy(): Legacy {
  const none = (health: BindingsHealth): Legacy => ({ health, projects: {}, raw: {} })
  const text = legacyText()
  if (text === undefined) return none('absent')
  if (text === 'symlink') {
    dbg('bindings', 'bindings file is a symlink; refusing to read', { path: bindingsFilePath() })
    return none('symlink')
  }
  if (text === 'unreadable') return none('unreadable')
  const parsed = parseLegacy(text)
  return parsed === null ? none('corrupt') : { health: 'ok', ...parsed }
}

/** Where this build keeps bindings.json as it first read it, frozen (D975): inside the bindings directory, no fingerprint's name. */
function frozenCopyPath(dir: string): string {
  return join(dir, '.frozen-bindings.json')
}

/**
 * Keep bindings.json as this build first read it, once, beside the bindings
 * (its bytes, or that it was absent): doctor compares the file with it to
 * say when an older treecontext still writes the file (D975).
 */
function keepFrozenCopy(dir: string): void {
  const copy = frozenCopyPath(dir)
  if (existsSync(copy)) return
  const text = legacyText()
  if (text === 'symlink' || text === 'unreadable') return
  try {
    publishExclusive(dir, copy, JSON.stringify({ version: 1, at: Date.now(), present: text !== undefined, bytes: text ?? null }) + '\n')
  } catch (err) {
    dbg('bindings', 'could not keep the frozen copy of bindings.json', { error: String(err) })
  }
}

/**
 * bindings.json beside what this build kept of it (D975): null when it has
 * not changed, or nothing was kept; else the fingerprints whose entries
 * differ, each with the store bindings.json names now (null where it no
 * longer names one) and whether a binding file shadows it. Read only.
 */
export function frozenBindingsChange(): { since: number; changed: Array<{ fingerprint: string; store: string | null; shadowed: boolean }> } | null {
  const dir = bindingsDirPath()
  if (dirHealth(dir) !== 'ok') return null
  const kept = readEntryOnceText(frozenCopyPath(dir))
  if (kept === null) return null
  let was: { at?: number; bytes?: string | null }
  try { was = JSON.parse(kept) as typeof was } catch { return null }
  const nowText = legacyText()
  const now = typeof nowText === 'string' ? nowText : null
  if ((was.bytes ?? null) === now) return null
  const a = was.bytes ? parseLegacy(was.bytes)?.raw ?? {} : {}
  const b = now ? parseLegacy(now)?.raw ?? {} : {}
  const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((fp) => JSON.stringify(a[fp]) !== JSON.stringify(b[fp])).sort()
    .map((fp) => ({
      fingerprint: fp,
      store: typeof b[fp]?.['store'] === 'string' ? b[fp]!['store'] as string : null,
      shadowed: existsSync(entryPath(dir, fp)),
    }))
  return { since: typeof was.at === 'number' ? was.at : 0, changed }
}

/** A small regular file's text, never through a link; null when absent or refused. */
function readEntryOnceText(path: string): string | null {
  let fd: number
  try { fd = openSync(path, fsConstants.O_RDONLY | NOFOLLOW | NONBLOCK) } catch { return null }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.size > LEGACY_MAX_BYTES * 2) return null
    const buf = Buffer.alloc(st.size)
    let n = 0
    while (n < buf.length) { const got = readSync(fd, buf, n, buf.length - n, n); if (got === 0) break; n += got }
    return buf.subarray(0, n).toString('utf8')
  } catch { return null } finally { try { closeSync(fd) } catch { /* closed */ } }
}

/**
 * Side-files that read as a healthy binding (D972's disclosed bound): a
 * binding moved aside as damaged by a writer whose judgment another
 * writer's publish overtook in the same instant. Each with its
 * fingerprint, the store it names and the store the live binding names
 * (null where none is there). Read only.
 */
export function healthySideFiles(): Array<{ fingerprint: string; file: string; store: string; liveStore: string | null }> {
  const dir = bindingsDirPath()
  if (dirHealth(dir) !== 'ok') return []
  let names: string[] = []
  try { names = readdirSync(dir) } catch { return [] }
  const out: Array<{ fingerprint: string; file: string; store: string; liveStore: string | null }> = []
  for (const name of names.sort()) {
    const m = /^([0-9a-f]{16})\.json\.corrupt-/.exec(name)
    if (!m) continue
    const aside = readEntryOnce(join(dir, name))
    if (aside.state !== 'ok') continue
    const live = readEntryOnce(entryPath(dir, m[1]!))
    out.push({ fingerprint: m[1]!, file: join(dir, name), store: aside.entry.store, liveStore: live.state === 'ok' ? live.entry.store : null })
  }
  return out
}

/** The bindings directory's mode where it lets another user write it (a group- or world-writable directory), else null. POSIX only. */
export function looseBindingsDirMode(): { dir: string; mode: number } | null {
  if (process.platform === 'win32') return null
  const dir = bindingsDirPath()
  try {
    const st = lstatSync(dir)
    if (!st.isDirectory()) return null
    return (st.mode & 0o022) !== 0 ? { dir, mode: st.mode & 0o7777 } : null
  } catch { return null }
}

// ── Reading a binding ─────────────────────────────────────────────────

/**
 * What one resolution reads: the directory's state once, each fingerprint's
 * file on demand, and bindings.json only when a fingerprint has no file, at
 * most once.
 */
class BindingsView {
  readonly dir = bindingsDirPath()
  readonly dirState: BindingsHealth
  private legacyRead: Legacy | null = null

  constructor() {
    this.dirState = dirHealth(this.dir)
  }

  legacy(): Legacy {
    return (this.legacyRead ??= readLegacy())
  }

  /** The fingerprint's file, read; a refused or absent directory reads as no file. */
  file(fp: string): FileRead {
    if (this.dirState === 'absent') return { state: 'absent' }
    if (this.dirState !== 'ok') return { state: 'unreadable' }
    return readEntry(entryPath(this.dir, fp))
  }

  /** The binding of `fp`: its file, else bindings.json's entry where it has no file. */
  lookup(fp: string): { entry: BindingEntry | null; from: 'file' | 'legacy' | null; file: FileRead } {
    const file = this.file(fp)
    if (file.state === 'ok') return { entry: file.entry, from: 'file', file }
    // bindings.json answers for a fingerprint with no file, for one whose
    // file is damaged or not yet whole (before a fresh store is derived), and
    // where the directory itself is refused (the answer then unpersisted).
    if (file.state === 'absent' || file.state === 'corrupt' || file.state === 'unsafe' || file.state === 'unpublished' || this.dirState !== 'ok') {
      const legacy = this.legacy().projects[fp]
      if (legacy) return { entry: legacy, from: 'legacy', file }
    }
    return { entry: null, from: null, file }
  }
}

/**
 * Write the binding of `fp` by exclusive creation (D971). 'won' when this
 * call's file is the binding; 'lost' with the winner's entry when another
 * writer's file holds the name; 'refused' when nothing may be written here
 * (a refused directory, a refused or unreadable file at the name, a file
 * that may still be a writer's), the caller's answer then unpersisted.
 */
function publishBinding(view: BindingsView, fp: string, raw: Record<string, unknown>):
  { outcome: 'won' } | { outcome: 'lost'; winner: BindingEntry } | { outcome: 'refused' } {
  const dir = view.dir
  if (view.dirState === 'symlink' || view.dirState === 'unreadable') return { outcome: 'refused' }
  if (!ensureDir(dir)) return { outcome: 'refused' }
  sweepTemps(dir)
  const r = publishInto(dir, fp, raw)
  // After the binding, so the binding is never the one held up.
  keepFrozenCopy(dir)
  return r
}

function publishInto(dir: string, fp: string, raw: Record<string, unknown>):
  { outcome: 'won' } | { outcome: 'lost'; winner: BindingEntry } | { outcome: 'refused' } {
  const final = entryPath(dir, fp)
  for (let attempt = 0; attempt < 4; attempt++) {
    let outcome: 'published' | 'exists'
    try {
      outcome = publishExclusive(dir, final, entryBody(raw))
    } catch (err) {
      dbg('bindings', 'could not publish binding; resolution continues unpersisted', { error: String(err) })
      return { outcome: 'refused' }
    }
    if (outcome === 'published') return { outcome: 'won' }
    const there = readEntry(final)
    if (there.state === 'ok') return { outcome: 'lost', winner: there.entry }
    if (there.state === 'absent') continue // side-filed in between: try again
    if (there.state === 'symlink' || there.state === 'unreadable') return { outcome: 'refused' }
    if (there.state === 'unpublished' && Date.now() - there.mtimeMs < PUBLISH_GRACE_MS) return { outcome: 'refused' }
    // Damaged and no writer's: side-filed (only the file judged), then the name is read again.
    if (sideFile(dir, fp, there.judged) === 'refused') return { outcome: 'refused' }
  }
  return { outcome: 'refused' }
}

/** Make the bindings directory 0700 if it is not there, fsyncing its parent so the new name survives a power loss; false when it is refused. */
function ensureDir(dir: string): boolean {
  try {
    const made = mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (made !== undefined) fsyncDir(dirname(dir))
    // Made or found: it must be a directory, not a link planted in between.
    return dirHealth(dir) === 'ok'
  } catch (err) {
    dbg('bindings', 'could not make the bindings directory; resolution continues unpersisted', { error: String(err) })
    return false
  }
}

/**
 * Point every binding that names `from` at `to` (docs/project-identity.md
 * §11c, `stores merge --repoint`): the second half of collapsing a split
 * pair, after the journals have already been merged.
 *
 * One file at a time (D972): each binding naming `from` is replaced by its
 * own temporary file renamed over it, its `source`, `updatedAt` and every
 * other field carried through; an entry bindings.json still holds for a
 * fingerprint with no file is published as its file, naming `to`. The pass
 * repeats until a pass changes nothing (at most REPOINT_MAX_PASSES), so a
 * binding another process published while a pass ran is caught by the next;
 * a repoint that stopped (a crash, a kill) is finished by running it again.
 * No fingerprint is computed and no succession probed.
 *
 * `persisted` is false when a write failed, when the passes did not settle,
 * or when a binding could not be read (it may name `from`): `health` then
 * names the worst read, and `unreadable` counts them.
 */
export function repointBindings(
  from: string, to: string,
): { changed: number; persisted: boolean; health: BindingsHealth; unreadable?: number } {
  // The destination has to survive the safe-name gate on the next read, or
  // the repoint would silently drop the very bindings it moved.
  if (!SAFE_STORE_RE.test(to)) throw new Error(`Refusing to repoint bindings at unsafe store name '${to}'`)
  const dir = bindingsDirPath()
  const dirState = dirHealth(dir)
  if (dirState === 'symlink' || dirState === 'unreadable') return { changed: 0, persisted: false, health: dirState }
  const legacy = readLegacy()
  let changed = 0
  let failed = false
  for (let pass = 0; pass < REPOINT_MAX_PASSES; pass++) {
    // Another pass follows any pass that wrote, or that met a name it had
    // not read yet: a binding published while this one ran is read by it.
    let again = false
    const bad: BindingsHealth[] = []
    if (legacy.health === 'corrupt' || legacy.health === 'unreadable' || legacy.health === 'symlink') bad.push(legacy.health)
    let names: string[] = []
    const state = dirHealth(dir)
    if (state === 'symlink' || state === 'unreadable') return { changed, persisted: false, health: state }
    if (state === 'ok') {
      try { names = readdirSync(dir) } catch (err) {
        dbg('bindings', 'bindings directory unreadable for repoint', { error: String(err) })
        return { changed, persisted: false, health: 'unreadable' }
      }
    }
    const withFile = new Set<string>()
    for (const name of names) {
      if (!FINGERPRINT_FILE_RE.test(name)) continue
      const path = join(dir, name)
      const r = readEntry(path)
      if (r.state === 'absent') continue
      withFile.add(name.slice(0, 16))
      if (r.state === 'symlink' || r.state === 'unreadable') { bad.push(r.state); continue }
      // Not yet whole, or not a version-1 binding (a future build's, say): never
      // rewritten as one; it may name the source, so the repoint cannot claim it.
      if (r.state === 'unpublished' || r.state === 'corrupt') { bad.push('corrupt'); continue }
      if (r.raw['store'] !== from) continue
      try {
        replaceEntry(dir, path, entryBody({ ...r.raw, store: to }))
        changed++
        again = true
      } catch (err) {
        dbg('bindings', 'could not repoint a binding', { path, error: String(err) })
        failed = true
      }
    }
    // Entries only bindings.json holds: published as their files, naming `to`.
    for (const [fp, raw] of Object.entries(legacy.raw)) {
      if (raw['store'] !== from || withFile.has(fp) || !/^[0-9a-f]{16}$/.test(fp)) continue
      try {
        if (!ensureDir(dir)) return { changed, persisted: false, health: 'symlink' }
        keepFrozenCopy(dir) // D979: before a repoint's first publish
        if (publishExclusive(dir, entryPath(dir, fp), entryBody({ ...raw, store: to })) === 'published') changed++
        again = true
      } catch (err) {
        dbg('bindings', 'could not publish a repointed binding', { fingerprint: fp, error: String(err) })
        failed = true
      }
    }
    if (!again) {
      const health: BindingsHealth = bad.includes('symlink') ? 'symlink' : bad.includes('unreadable') ? 'unreadable'
        : bad.length > 0 ? 'corrupt' : (state === 'absent' && legacy.health === 'absent' ? 'absent' : 'ok')
      return bad.length > 0
        ? { changed, persisted: false, health, unreadable: bad.length }
        : { changed, persisted: !failed, health }
    }
  }
  // The passes never settled: something keeps binding `from`. Run it again.
  return { changed, persisted: false, health: 'ok' }
}

/**
 * Every binding on the machine, read file by file (D974), with bindings.json's
 * entries for the fingerprints that have no file. Not a point-in-time
 * snapshot: each file is read whole, but a repoint running beside the read
 * can show some bindings before it and some after. Damaged, refused and
 * unsafe files are left out, as an unsafe entry always was.
 */
function readAllBindings(): Bindings {
  const dir = bindingsDirPath()
  const projects: Bindings['projects'] = {}
  const withFile = new Set<string>()
  if (dirHealth(dir) === 'ok') {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { /* reads as no files */ }
    for (const name of names) {
      if (!FINGERPRINT_FILE_RE.test(name)) continue
      const fp = name.slice(0, 16)
      const r = readEntry(join(dir, name))
      if (r.state === 'absent') continue
      withFile.add(fp)
      if (r.state === 'ok') projects[fp] = r.entry
    }
  }
  for (const [fp, entry] of Object.entries(readLegacy().projects)) {
    if (!withFile.has(fp) && projects[fp] === undefined) projects[fp] = entry
  }
  return { version: 1, projects }
}

/** SHA-256(hex, 16-char prefix) of the canonical project identity. */
function fingerprint(identity: string): string {
  return createHash('sha256').update(identity).digest('hex').slice(0, 16)
}

/**
 * Every OTHER spelling of the same root (§3.5, added 2026-08-24): the
 * rungs of `realpathOr`'s ladder — native realpath, JS realpath, the
 * raw path as received — minus the rung the current identity hashed.
 * A binding minted while the ladder was degraded (native realpath
 * failing on a network share; an 8.3 short-form cwd; the pre-rc.2
 * JS-only canonicalization) lives under one of these, and probing
 * them is what lets the journal survive the degradation ending.
 */
function pathSpellingVariants(root: string): string[] {
  const variants = new Set<string>()
  try { variants.add(realpathSync.native(root)) } catch { /* unavailable for this path */ }
  try { variants.add(realpathSync(root)) } catch { /* unavailable for this path */ }
  variants.add(root)
  variants.delete(realpathOr(root))
  return [...variants]
}

/**
 * The environment identity reads run under. EVERY GIT_* variable is
 * scrubbed — the earlier three-var scrub missed the ones that actually
 * redirect git (GIT_CONFIG_COUNT/KEY_n/VALUE_n inject config pairs,
 * GIT_CONFIG_GLOBAL/SYSTEM swap config files; Phase-3 review S2, and
 * repo-controlled env blocks are a real carrier here). The wholesale
 * GIT_* deny-list is what closes S2: every injection vector S2 targets is
 * an environment variable, and all of them are removed here.
 *
 * Global and system config are DELIBERATELY NOT suppressed (M7). Pinning
 * GIT_CONFIG_GLOBAL=/dev/null + GIT_CONFIG_NOSYSTEM=1 would break
 * `safe.directory`, which lives only in global/system config — so a
 * root-owned, bind-mounted, or NFS checkout would fail `rev-parse` with
 * "dubious ownership", identity would silently degrade git→path, and a
 * fresh empty store would be minted: the exact split this program exists
 * to kill. The config files are not an injection carrier the env scrub
 * leaves open, so suppressing them bought nothing and cost the
 * safe.directory escape hatch.
 */
export function identityEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('GIT_')) env[k] = v
  }
  return env
}

function gitRemoteUrl(cwd: string): string | null {
  try {
    const out = execSync('git config --get remote.origin.url', {
      cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: identityEnv(),
    }).trim()
    return out || null
  } catch { return null }
}

/**
 * All three roots from ONE `rev-parse` (§3.4, amended 2026-08-20). The
 * worktree fix must not add a subprocess: `resolveDbPath` runs per hook
 * fire in a fresh process inside the 8s budget (finding A1), and
 * `rev-parse` answers every question from the same process.
 *
 * `--git-dir` and `--git-common-dir` are printed RELATIVE to git's
 * PHYSICAL cwd from a primary checkout ('.git' at the top level,
 * '../.git' one directory down) and absolute from a linked worktree —
 * so they are meaningful only once resolved, and only against
 * `realpath(cwd)`: the caller's cwd is lexical (hook payloads carry
 * whatever the host sent), and resolving a relative offset against a
 * SYMLINKED cwd of different depth lands in an arbitrary ancestor —
 * two unrelated repos then collapse onto one identity (Phase-1 review
 * 2026-08-20, F1 — reproduced, data-corrupting).
 */
export function gitRoots(cwd: string): {
  toplevel: string
  gitDir: string | null
  commonDir: string | null
  /** Where `<gitDir>/gitdir` says the registered worktree lives —
   *  git's own back-pointer, read only when gitDir wears the
   *  worktrees/ shape. Null when absent or unreadable: fail closed. */
  backPointerRoot: string | null
} | null {
  try {
    const out = execSync('git rev-parse --show-toplevel --git-dir --git-common-dir', {
      cwd, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: identityEnv(),
    })
    const lines = out.split('\n').map((l) => l.trim())
    const toplevel = lines[0]
    if (!toplevel) return null
    const physicalCwd = realpathOr(cwd)
    // Distrust a toplevel that does not CONTAIN the cwd it came from
    // (Phase-3 review S1, reproduced): a repo-local `core.worktree` in
    // a hostile tarball's own .git/config makes rev-parse print any
    // path the attacker names — before any worktree guard can fire.
    // Whatever git claims, this process is standing in `cwd`; a
    // toplevel that is not an ancestor of it is a forgery or a
    // misconfiguration, and both fall back to the walk (findRepositoryRoot)
    // — the hostile directory itself, which is the correct answer.
    const rel = relative(realpathOr(toplevel), physicalCwd)
    if (rel.startsWith('..') || isAbsolute(rel)) return null
    const at = (raw: string | undefined): string | null => (raw ? resolvePath(physicalCwd, raw) : null)
    const gitDir = at(lines[1])
    const commonDir = at(lines[2])
    let backPointerRoot: string | null = null
    if (gitDir && basename(dirname(gitDir)) === 'worktrees') {
      try {
        const registered = readFileSync(join(gitDir, 'gitdir'), 'utf8').trim()
        // Resolved against gitDir: worktree.useRelativePaths registers
        // a relative path; absolute registrations pass through resolve.
        if (registered) backPointerRoot = realpathOr(dirname(resolvePath(gitDir, registered)))
      } catch (err) {
        // ENOENT is "no registration" — no redirect, roots still usable.
        // Any OTHER errno (EACCES, EMFILE, EIO) is a read that may have
        // failed transiently: treat the whole probe as failed rather
        // than mint a permanent second binding off a fd-exhaustion blip
        // (Phase-3 review F4 — the same corrupt-vs-unreadable doctrine
        // the bindings reader lives by).
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          dbg('bindings', 'worktree back-pointer unreadable; identity probe abandoned', { error: String(err) })
          return null
        }
      }
    }
    return { toplevel, gitDir, commonDir, backPointerRoot }
  } catch { return null }
}

/** Path comparison for the worktree test only: git prints POSIX
 *  separators even on Windows, while `resolve` yields native ones, so a
 *  raw `===` would read every Windows checkout as a linked worktree and
 *  re-key its binding. */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    let s = p.replace(/[\\/]+/g, '/')
    // (a loop, not a pattern: a pattern that trims trailing slashes rescans the text.)
    while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1)
    return process.platform === 'win32' ? s.toLowerCase() : s
  }
  return norm(a) === norm(b)
}

/**
 * The PRIMARY repository root of a checkout (§3.4, amended 2026-08-20).
 * Pure — every shape is pinned without git fixtures.
 *
 * Redirect ONLY on the genuine linked-worktree signature, which needs
 * BOTH dirs (Phase-1 review 2026-08-20, F2/F4 — the bare
 * common-dir-parent inference reopened S3): a real linked worktree has
 * `gitDir = <common>/worktrees/<name>` under `commonDir =
 * <primary>/.git`. A hand-written `.git` FILE saying `gitdir:
 * /victim/.git` — one attacker-authored line in an unpacked tarball —
 * yields gitDir === commonDir and fails the worktrees test, so a
 * hostile checkout keeps its own toplevel instead of adopting a
 * victim's journal (the exact redirect the S3 bindings move exists to
 * prevent). `--separate-git-dir` fails it the same way. The
 * `basename(commonDir) === '.git'` guard then keeps SUBMODULE
 * worktrees (common dir `<super>/.git/modules/<name>`) and bare-repo
 * worktrees (common dir `proj.git`) on their own toplevel.
 */
export function primaryRepoRoot(
  toplevel: string,
  gitDirResolved: string | null,
  commonDirResolved: string | null,
  /** The worktree top that `<gitDir>/gitdir` — git's own registration
   *  back-pointer — says this gitDir belongs to. REQUIRED to match the
   *  toplevel (Phase-2 review S1): a `.git` file chained to a REAL
   *  worktree's gitdir (`gitdir: /victim/.git/worktrees/name`) wears
   *  the full worktrees/ signature, but the back-pointer names the
   *  victim's genuine worktree, not the impostor directory. Null —
   *  absent, unreadable — never redirects: fail closed. */
  backPointerRoot: string | null,
): string {
  if (!commonDirResolved || !gitDirResolved) return toplevel
  if (basename(commonDirResolved) !== '.git') return toplevel
  if (basename(dirname(gitDirResolved)) !== 'worktrees') return toplevel
  if (!samePath(dirname(dirname(gitDirResolved)), commonDirResolved)) return toplevel
  if (!backPointerRoot || !samePath(backPointerRoot, toplevel)) return toplevel
  const parent = dirname(commonDirResolved)
  return samePath(parent, toplevel) ? toplevel : parent
}

/**
 * The git facts identity is derived from, fetched once. Succession
 * (§3) reads only these and the filesystem — no probe may fetch more
 * (R3, and S3's boundary in §3.3).
 */
interface GitFacts {
  url: string | null
  /** primary root per §3.4; null outside a repository */
  primaryRoot: string | null
  /** the checkout git named (a linked worktree's own top), null when none */
  toplevel: string | null
  /** where treecontext's own walk found a repository git did not name at
   *  `cwd` (D419: a `.git` file git cannot read stops git's discovery);
   *  null when git named one or the walk found none */
  walkedRoot: string | null
}

/**
 * The one resolution of where git stands for `cwd` (D419), which the store
 * binding, the config file and a session's placement (hooks/git-self.ts)
 * all read, so they never disagree: git's own roots from `cwd`; where git
 * names none, the nearest repository git accepts above (a `.git` file git
 * cannot read stops git's own discovery), asked again from there. `from`
 * is the directory git was asked from; `walkedRoot` is a repository the
 * walk found that git still would not name.
 */
export function resolvedGitRoots(cwd: string): {
  roots: ReturnType<typeof gitRoots>
  from: string
  walkedRoot: string | null
} {
  const roots = gitRoots(cwd)
  if (roots) return { roots, from: cwd, walkedRoot: null }
  const walkedRoot = findRepositoryRoot(cwd)
  if (walkedRoot !== null && !samePath(walkedRoot, cwd)) {
    const again = gitRoots(walkedRoot)
    return { roots: again, from: walkedRoot, walkedRoot: again ? null : walkedRoot }
  }
  return { roots: null, from: cwd, walkedRoot }
}

function gitFacts(cwd: string): GitFacts {
  const { roots, from, walkedRoot } = resolvedGitRoots(cwd)
  const url = gitRemoteUrl(from)
  return {
    url,
    primaryRoot: roots
      ? primaryRepoRoot(roots.toplevel, roots.gitDir, roots.commonDir, roots.backPointerRoot)
      : null,
    toplevel: roots ? roots.toplevel : null,
    walkedRoot,
  }
}

function realpathOr(p: string): string {
  // `.native` because git canonicalizes: on Windows, `--show-toplevel`
  // prints the expanded long path while the JS realpath preserves 8.3
  // short names (`RUNNER~1`), so a cwd that ARRIVES in short form —
  // %TEMP% is one on every GitHub runner — never contains-compares or
  // samePath-compares equal to any git-derived path. Every identity
  // then falls through the §3.4 containment guard to the lexical
  // fallback: stickies unread, worktrees minting their own stores
  // (v0.1.0-rc.1's Windows lane, all five failures). POSIX output is
  // identical between the two implementations, so no existing binding
  // re-keys.
  try { return realpathSync.native(p) } catch {
    try { return realpathSync(p) } catch { return p }
  }
}

function identityFrom(cwd: string, facts: GitFacts): { identity: string; source: 'git' | 'path'; root: string } {
  const root = facts.primaryRoot ?? facts.walkedRoot ?? cwd
  if (facts.url) return { identity: `git:${facts.url}`, source: 'git', root }
  return { identity: `path:${realpathOr(root)}`, source: 'path', root }
}

/**
 * The project root a store binding resolves `cwd` to: the primary
 * repository root (worktrees fold to it), else the nearest directory whose
 * `.git` is a repository git accepts, else `cwd` itself. A `.git` that is
 * no repository (an empty directory, a file git cannot read) is passed
 * over wherever it lies (D419). The config loader discovers the
 * project's `treecontext.toml` here, so a server started from a
 * subdirectory reads the same file as one started from the root — the
 * file and the store follow one project directory (D255).
 */
export function projectRootFor(cwd: string): string {
  return identityFrom(cwd, gitFacts(cwd)).root
}

/**
 * Canonical identity for a project directory. Prefers the git remote URL
 * (stable across renames, clones, and machines). Falls back to the
 * realpath of the repo/working root so a directory move is detected as
 * a new project rather than silently attaching to a stale store.
 */
export function projectIdentity(cwd: string): { identity: string; source: 'git' | 'path' } {
  const { identity, source } = identityFrom(cwd, gitFacts(cwd))
  return { identity, source }
}

/**
 * One-time migration, read side: if a legacy `.treecontext-store` exists
 * at the repo root, contains a safe name, and is not a symlink, return
 * its value for adoption into bindings.json. Deleting the sticky is the
 * CALLER's job, and only after the binding actually persisted — when the
 * bindings file cannot be written (symlink refusal), the sticky must
 * survive as the source of the name, or the next run derives a different
 * store and the data splits.
 */
function readLegacySticky(projectRoot: string): string | null {
  const target = join(projectRoot, LEGACY_STICKY)
  if (!existsSync(target)) return null
  try {
    const st = lstatSync(target)
    if (st.isSymbolicLink()) return null
    const name = readFileSync(target, 'utf8').trim()
    if (!name || !SAFE_STORE_RE.test(name)) return null
    return name
  } catch {
    return null
  }
}

// ── Succession (§3, amended 2026-08-20) ──────────────────────────────

/**
 * Every RAW spelling of one remote URL (§3.2, amended 2026-08-20).
 *
 * The probe must emit raw spellings, not canonical ones: a predecessor's
 * fingerprint hashes the URL string it was bound under, so probing two
 * canonical forms would miss the commonest clone URL of all
 * (`https://host/org/repo.git`). The stored identity stays the raw URL —
 * normalizing THAT would re-key every existing git binding.
 *
 * The current spelling is excluded: its fingerprint is the miss that
 * started the probe. Renames and org moves are NOT covered — they change
 * the host/org/repo triple itself, so no spelling of it can find the old
 * binding (§3.2's disclosed residual, same class as A11).
 */
export function gitUrlVariants(rawUrl: string): string[] {
  const parsed = parseRemoteUrl(rawUrl)
  if (!parsed) return []
  const { host, path } = parsed
  const https = `https://${host}/${path}`
  const scp = `git@${host}:${path}`
  const ssh = `ssh://git@${host}/${path}`
  const forms = [
    https, `${https}.git`, `${https}/`, `${https}.git/`,
    scp, `${scp}.git`,
    ssh, `${ssh}.git`,
  ]
  return [...new Set(forms)].filter((f) => f !== rawUrl)
}

/** host/org-path/repo triple, or null when the remote is not a
 *  host-addressed URL (a local path, a `file://` remote, garbage). */
function parseRemoteUrl(rawUrl: string): { host: string; path: string } | null {
  const url = rawUrl.trim()
  if (!url) return null
  let host: string
  let path: string
  const schemed = url.match(/^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/]*)\/(.*)$/)
  if (schemed) {
    host = schemed[1] ?? ''
    path = schemed[2] ?? ''
  } else {
    // scp-style `[user@]host:path`. A Windows drive letter wears the same
    // shape (`C:\src\repo`) and is not a remote host.
    if (/^[A-Za-z]:[\\/]/.test(url)) return null
    const scp = url.match(/^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/)
    if (!scp) return null
    host = scp[1] ?? ''
    path = scp[2] ?? ''
  }
  host = host.replace(/^[^@]*@/, '').replace(/:\d+$/, '')
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '').replace(/\/+$/, '')
  if (!host || !path) return null
  // A multi-segment path (gitlab subgroups) is preserved whole.
  if (!/^[A-Za-z0-9._-]+$/.test(host)) return null
  return { host, path }
}

/**
 * Bound predecessors of a successor identity, in the two classes §3
 * gives different powers.
 */
export interface SuccessionCandidates {
  /** Bound predecessors naming the SAME directory the successor identity
   *  names — root-identical, so no sibling can be hiding behind them. */
  adoptable: { identitySource: 'git' | 'path'; store: string; fingerprint?: string }[]
  /** Bound predecessors in strict subdirectories: disclosed, never
   *  adopted (§3.1 — a subdirectory predecessor can always have an
   *  unseen twin, and bindings hold no identity to rule one out). */
  disclosed: { dir: string; store: string }[]
}

export type SuccessionDecision =
  | { action: 'adopt'; store: string; fromIdentitySource: 'git' | 'path'; disclosed: { dir: string; store: string }[] }
  | { action: 'derive'; conflict: string[] | null; disclosed: { dir: string; store: string }[] }

/**
 * §3's resolution rule, pure so it is pinned without git fixtures:
 * zero bound adoptable predecessors derive fresh, one store among them
 * is adopted, and two or more fail CLOSED (R4) — a project's journal is
 * never guessed at. Disclosures ride along in every branch: a
 * predecessor journal exists whatever this resolution did with it.
 */
export function decideSuccession(candidates: SuccessionCandidates): SuccessionDecision {
  const { adoptable, disclosed } = candidates
  const stores = [...new Set(adoptable.map((a) => a.store))].sort()
  const only = stores[0]
  if (stores.length === 1 && only) {
    const winner = adoptable.find((a) => a.store === only)!
    return { action: 'adopt', store: only, fromIdentitySource: winner.identitySource, disclosed }
  }
  return { action: 'derive', conflict: stores.length > 1 ? stores : null, disclosed }
}

/**
 * The directories whose path identities are strict-subdirectory
 * predecessors: `cwd` itself and every ancestor below the primary root
 * (trigger 2 — `git init` above a directory that bound before it).
 * Empty when cwd IS the root, and empty when cwd is not under the root
 * at all rather than walking to the filesystem root.
 */
function subdirectoryPredecessors(cwd: string, root: string): string[] {
  const stop = realpathOr(root)
  let cur = realpathOr(cwd)
  const dirs: string[] = []
  while (!samePath(cur, stop)) {
    const parent = dirname(cur)
    if (parent === cur) return []
    dirs.push(cur)
    cur = parent
  }
  return dirs
}

/**
 * Collect bound predecessors. Reads ONLY the already-fetched remote URL
 * and the filesystem (realpath) — both already inputs to
 * `projectIdentity`, so the store-selection trust boundary is unchanged
 * (R3, §3.3). No subprocess is spawned here: url and root arrive from
 * the two git calls resolution already pays for, and the probe's whole
 * cost is a realpath and a sha256 per candidate (bounding A1).
 */
function probeSuccession(
  cwd: string,
  source: 'git' | 'path',
  facts: GitFacts,
  root: string,
  view: BindingsView,
): SuccessionCandidates {
  const boundStore = (identity: string): string | null =>
    view.lookup(fingerprint(identity)).entry?.store ?? null

  const adoptable: SuccessionCandidates['adoptable'] = []
  // Path-source adoptable predecessors are the OTHER SPELLINGS of the
  // same root (§3.5, added 2026-08-24): every rung of realpathOr's
  // ladder names the one directory the resolver is standing in, so each
  // is root-identical by construction — the directory-vs-subdirectory
  // hazard §3.1 guards against cannot arise. Trigger 2 (a subdirectory
  // predecessor) stays disclosure-only.
  if (source === 'path') {
    for (const spelling of pathSpellingVariants(root)) {
      const bySpelling = boundStore(`path:${spelling}`)
      if (bySpelling) adoptable.push({ identitySource: 'path', store: bySpelling, fingerprint: fingerprint(`path:${spelling}`) })
    }
  }
  if (source === 'git' && facts.url) {
    // The path-fallback predecessor is probed under every spelling too
    // (§3.5): a project bound while realpath was degraded, then given a
    // remote, is the same directory under a different rung.
    for (const p of [realpathOr(root), ...pathSpellingVariants(root)]) {
      const byPath = boundStore(`path:${p}`)
      if (byPath) adoptable.push({ identitySource: 'path', store: byPath, fingerprint: fingerprint(`path:${p}`) })
    }
    for (const variant of gitUrlVariants(facts.url)) {
      const byUrl = boundStore(`git:${variant}`)
      if (byUrl) adoptable.push({ identitySource: 'git', store: byUrl, fingerprint: fingerprint(`git:${variant}`) })
    }
  }

  const disclosed: SuccessionCandidates['disclosed'] = []
  for (const dir of subdirectoryPredecessors(cwd, root)) {
    const store = boundStore(`path:${dir}`)
    if (store) disclosed.push({ dir, store })
  }
  return { adoptable, disclosed }
}

/**
 * What succession did, for the caller to say out loud. Silence is the
 * whole failure mode this program exists to kill (R2).
 */
export type SuccessionEvent =
  | { kind: 'adopted'; store: string; fromIdentitySource: 'git' | 'path' }
  | { kind: 'predecessorDisclosed'; dir: string; store: string }
  | { kind: 'conflict'; stores: string[] }

export interface ResolveOptions {
  /**
   * Called when a binding is first written. Receives the derived name
   * so callers can log the decision to stderr.
   */
  onNewBinding?(info: { fingerprint: string; store: string; source: string }): void
  /**
   * Called when a legacy sticky is successfully migrated.
   */
  onStickyMigrated?(info: { projectRoot: string; store: string }): void
  /**
   * Called when a predecessor identity is adopted, disclosed, or found
   * ambiguous (§3). A caller that passes nothing still gets the
   * succession — the binding records it as 'carried-forward' — but says
   * nothing about it.
   */
  onSuccession?(info: SuccessionEvent): void
}

export interface ResolveResult {
  storeName: string
  fingerprint: string
  source: 'binding' | 'git' | 'path' | 'migrated-sticky' | 'carried-forward'
}

/**
 * Report the store already bound to `cwd`, or null if none is recorded.
 *
 * resolveStoreName is a write-through resolver: on a miss it derives a
 * name and persists the binding. That is correct for anything about to
 * open a store and wrong for anything merely describing the setup —
 * `doctor` used it once and left a binding behind for every directory it
 * was run from. Read-only callers want this instead: it answers only from
 * what is already recorded and never writes.
 */
export function lookupStoreName(cwd: string): string | null {
  const facts = gitFacts(cwd)
  const { identity } = identityFrom(cwd, facts)
  const bound = new BindingsView().lookup(fingerprint(identity)).entry?.store
  if (bound) return bound
  // A legacy project whose one-time sticky migration has not fired yet
  // HAS a store — refusing to see it misdiagnoses the project as never
  // having used treecontext (F review 2026-08-15). Read-only: the
  // sticky is left in place for the write-through path to migrate.
  // Deliberately probe-free (§4): diagnosing a split is doctor's job,
  // and this surface must never even hint at a binding it did not find.
  const repoRoot = facts.primaryRoot
  return repoRoot ? readLegacySticky(repoRoot) : null
}

/**
 * The recorded bindings, for reporting surfaces only (§4, amended
 * 2026-08-20). The split detector must see what is WRITTEN DOWN, not
 * what resolution would write down: it takes the bindings' parse, their
 * symlink refusal (S3), and their safe-name gate, and nothing else — no
 * identity derivation, no git subprocess, no write-through. Even
 * `lookupStoreName` is too much for it, because that resolves an
 * identity for one directory; a detector describing the whole machine
 * has no directory and no business deriving one.
 *
 * The result is a copy: mutating it cannot reach the files. Read file by
 * file, so it is no point-in-time snapshot (readAllBindings, D974).
 */
export function readBindingsSnapshot(): Bindings {
  return readAllBindings()
}

/**
 * A carried-forward binding just published, checked against the
 * predecessors it was carried from (D972, attack A1 of the redesign's
 * review): a repoint may have moved them between this resolution's read of
 * them and its link. When every one of them now names one other store and
 * none still names the adopted one, the new binding follows them there.
 * While any still names the adopted store, a repoint running now has a pass
 * still to make, and that pass lists the directory after this binding's
 * link, so it moves this binding with them. Returns the store the binding
 * names.
 */
function followRepointedPredecessors(fp: string, adopted: string, predecessors: string[]): string {
  if (predecessors.length === 0) return adopted
  // Read fresh: the bindings directory may have been made since this
  // resolution first looked (a repoint publishing bindings.json's entries).
  const view = new BindingsView()
  const now = predecessors.map((p) => view.lookup(p).entry?.store ?? null)
  if (now.some((st) => st === adopted || st === null)) return adopted
  const moved = [...new Set(now as string[])]
  if (moved.length !== 1) return adopted // moved to two stores: doctor names it
  const target = moved[0]!
  if (view.dirState !== 'ok') return adopted
  const path = entryPath(view.dir, fp)
  const mine = readEntry(path)
  if (mine.state !== 'ok' || mine.entry.store !== adopted) return mine.state === 'ok' ? mine.entry.store : adopted
  try {
    replaceEntry(view.dir, path, entryBody({ ...mine.raw, store: target }))
    dbg('bindings', 'carried-forward binding follows its repointed predecessors', { from: adopted, to: target })
    return target
  } catch (err) {
    dbg('bindings', 'could not follow repointed predecessors', { error: String(err) })
    return adopted
  }
}

/**
 * Resolve the store name for `cwd`. Looks up the fingerprint's binding;
 * on a miss, derives a name, publishes a new binding, and returns it. This
 * replaces the repo-local sticky-file resolution path.
 *
 * A hit reads the bindings directory's own state and one small file, and
 * nothing else: no listing, no other project's binding (the hook path's
 * cost, every event). A fingerprint with no file reads bindings.json once
 * and, when it holds the entry, publishes it as the file.
 */
export function resolveStoreName(cwd: string, opts?: ResolveOptions): ResolveResult {
  const facts = gitFacts(cwd)
  const { identity, source, root } = identityFrom(cwd, facts)
  const repoRoot = facts.primaryRoot
  const fp = fingerprint(identity)
  dbg('bindings', 'resolving store', { cwd, source, fingerprint: fp, hasRepoRoot: !!repoRoot })

  const view = new BindingsView()
  const found = view.lookup(fp)
  if (found.entry) {
    // FIRST, always: a project that already has a binding is never
    // re-pointed by succession (§7). Repairing the splits that predate
    // this rule is parts 2 and 3's job, under backup and disclosure.
    dbg('bindings', 'found existing binding', { store: found.entry.store, source: found.entry.source, from: found.from })
    if (found.from === 'legacy') {
      // bindings.json is frozen (D975): its entry becomes this fingerprint's
      // file, so the next read is the one small file. A file another
      // writer published in between (a repoint's) is the answer.
      const raw = view.legacy().raw[fp]!
      const r = publishBinding(view, fp, raw)
      if (r.outcome === 'lost') return { storeName: r.winner.store, fingerprint: fp, source: 'binding' }
    }
    return { storeName: found.entry.store, fingerprint: fp, source: 'binding' }
  }

  // Whether this resolution may write. A read failure earns no write (the
  // file may be healthy, F review 2026-08-15): an unreadable or refused
  // file at this fingerprint's name, a refused directory, or a bindings.json
  // that could not be read (it may hold this fingerprint's binding). A
  // file that does not parse yet may be a writer's still (no hard links):
  // publishBinding leaves it alone until it has stood past the grace.
  const legacyHealth = view.legacy().health
  const mayPersist = !(found.file.state === 'symlink' || found.file.state === 'unreadable'
    || view.dirState === 'symlink' || view.dirState === 'unreadable' || legacyHealth === 'unreadable')
  /** Publish this resolution's binding: the store the binding names afterwards, and whether this call wrote it. */
  const persist = (entry: BindingEntry): { store: string; won: boolean; winner?: BindingEntry } => {
    if (!mayPersist) {
      dbg('bindings', 'bindings unreadable or refused here; resolution continues unpersisted', { fingerprint: fp })
      return { store: entry.store, won: false }
    }
    const r = publishBinding(view, fp, { version: 1, ...entry })
    if (r.outcome === 'won') return { store: entry.store, won: true }
    if (r.outcome === 'lost') {
      dbg('bindings', 'another writer bound this project first; its store is the answer', { store: r.winner.store })
      return { store: r.winner.store, won: false, winner: r.winner }
    }
    return { store: entry.store, won: false }
  }

  // The probe is the same answer for both branches below; compute it at
  // most once (its cost is realpath + sha256 + one file read per candidate — A1).
  let probed: SuccessionCandidates | null = null
  const candidates = (): SuccessionCandidates =>
    (probed ??= probeSuccession(cwd, source, facts, root, view))
  // Disclosures ride EVERY branch — the sticky branch included
  // (Phase-1 review 2026-08-20, F3: it returned before the disclosure
  // loop, so a legacy project with a bound subdirectory predecessor
  // migrated in silence, the exact failure mode R2 exists to kill).
  const disclosePredecessors = (): void => {
    for (const pred of candidates().disclosed) {
      dbg('bindings', 'predecessor journal in a subdirectory; disclosed, not adopted', pred)
      opts?.onSuccession?.({ kind: 'predecessorDisclosed', dir: pred.dir, store: pred.store })
    }
  }

  // Try legacy sticky migration before falling back to derived names.
  const migrated = repoRoot ? readLegacySticky(repoRoot) : null
  if (migrated) {
    // The sticky is the same directory's own legacy record, so it wins
    // over any predecessor identity. When they disagree the project has
    // two journals — logged here, reported by the detector (§4).
    const disagreeing = candidates().adoptable.filter((a) => a.store !== migrated)
    if (disagreeing.length) {
      dbg('bindings', 'sticky and predecessor identity name different stores; sticky wins (§3, amended 2026-08-20)',
        { sticky: migrated, predecessors: [...new Set(disagreeing.map((a) => a.store))] })
    }
    disclosePredecessors()
    const p = persist({ store: migrated, updatedAt: Date.now(), source: 'migrated-sticky' })
    if (p.won) {
      try { unlinkSync(join(repoRoot!, LEGACY_STICKY)) } catch { /* best-effort cleanup */ }
      opts?.onStickyMigrated?.({ projectRoot: repoRoot!, store: migrated })
      opts?.onNewBinding?.({ fingerprint: fp, store: migrated, source: 'migrated-sticky' })
    }
    return { storeName: p.store, fingerprint: fp, source: p.won || p.store === migrated ? 'migrated-sticky' : 'binding' }
  }

  // Succession (§3): this identity is new, but the project it names may
  // not be. Announced at THIS moment and only this one — after the
  // binding lands, the fingerprint hits the existing binding above and
  // the probe never runs again for this identity.
  const decision = decideSuccession(candidates())
  disclosePredecessors()
  if (decision.action === 'adopt') {
    // The predecessor binding is left exactly as it is: both keys
    // resolve to one journal, and no byte moves (§3.1).
    dbg('bindings', 'carrying the journal forward to a new identity', { store: decision.store, source })
    const predecessors = [...new Set(candidates().adoptable
      .filter((a) => a.store === decision.store && a.fingerprint !== undefined)
      .map((a) => a.fingerprint!))]
    // Announcements are guarded on the persist, like the sticky
    // branch's (Phase-1 review 2026-08-20, F7): on an unwritable
    // bindings directory this branch re-runs every hook fire, and
    // announcing "carried forward" for a binding that was never
    // recorded would log a falsehood forever. Resolution still
    // returns the adopted store — unpersisted degradation, as
    // everywhere else in this file.
    const p = persist({ store: decision.store, updatedAt: Date.now(), source: 'carried-forward', from: predecessors })
    // Checked against its predecessors (or the winner's against its own)
    // before it is announced: a repoint may have moved them between this
    // resolution's read and its link (A1). One function for the resolver and
    // publishFirstBinding, so the follow cannot drift between them.
    const settled = settleCarriedForward(fp, decision.store, predecessors, p)
    const store = settled.store
    if (!p.won) return { storeName: store, fingerprint: fp, source: store === decision.store ? 'carried-forward' : 'binding' }
    opts?.onSuccession?.({
      kind: 'adopted', store, fromIdentitySource: decision.fromIdentitySource,
    })
    opts?.onNewBinding?.({ fingerprint: fp, store, source: 'carried-forward' })
    return { storeName: store, fingerprint: fp, source: 'carried-forward' }
  }
  if (decision.conflict) {
    dbg('bindings', 'predecessor identities name different stores; deriving fresh (R4)', { stores: decision.conflict })
    opts?.onSuccession?.({ kind: 'conflict', stores: decision.conflict })
  }

  // Derive a fresh name: git slug preferred, else basename + identity hash.
  const derived = deriveName(root, identity)
  dbg('bindings', 'creating new binding', { store: derived, source })
  // Guarded on the persist like every other branch's announcement (F7
  // doctrine): on a deferred or refused write this branch re-runs next
  // fire, and announcing a binding that never reached disk each time
  // would log the same falsehood forever.
  const p = persist({ store: derived, updatedAt: Date.now(), source })
  if (p.won) opts?.onNewBinding?.({ fingerprint: fp, store: derived, source })
  return { storeName: p.store, fingerprint: fp, source: p.won || p.store === derived ? source : 'binding' }
}

/**
 * Publish a first binding for `fingerprint` naming `store`, as the resolver
 * does (exclusive creation, D971), and answer with the store the binding
 * names afterwards: `store` when this call won, the winner's otherwise.
 * For the concurrency proofs, which need several writers proposing
 * different stores for one project; resolution itself derives one name
 * per project and cannot show who won.
 */
export function publishFirstBinding(fp: string, store: string, from?: string[]): { store: string; won: boolean } {
  if (!/^[0-9a-f]{16}$/.test(fp)) throw new Error(`not a fingerprint: ${fp}`)
  if (!SAFE_STORE_RE.test(store)) throw new Error(`unsafe store name '${store}'`)
  const view = new BindingsView()
  const found = view.lookup(fp)
  if (found.entry && found.from === 'file') return { store: found.entry.store, won: false }
  const entry: BindingEntry = { store, updatedAt: Date.now(), source: from ? 'carried-forward' : 'path', ...(from ? { from } : {}) }
  const r = publishBinding(view, fp, { version: 1, ...entry })
  if (r.outcome === 'lost') return { store: settleCarriedForward(fp, store, from, { store: r.winner.store, won: false, winner: r.winner }).store, won: false }
  if (r.outcome !== 'won') return { store, won: false }
  return { store: settleCarriedForward(fp, store, from, { store, won: true }).store, won: true }
}

/**
 * What a carried-forward link answers with once it is published (A1): the
 * store it carried, followed to where a repoint moved the predecessors it
 * was read from in the meantime; when another writer's binding won, that
 * binding's store, followed the same way for its own predecessors (it may
 * have been killed before its own check).
 */
function settleCarriedForward(fp: string, adopted: string, predecessors: string[] | undefined,
  p: { store: string; won: boolean; winner?: BindingEntry }): { store: string } {
  if (!p.won) {
    const w = p.winner
    return { store: w && w.source === 'carried-forward' && w.from ? followRepointedPredecessors(fp, w.store, w.from) : p.store }
  }
  return { store: predecessors ? followRepointedPredecessors(fp, adopted, predecessors) : adopted }
}

/** `projectRoot` is passed in rather than re-derived: it costs a
 *  subprocess, and the resolver already holds the primary root (§3.4). */
function deriveName(projectRoot: string, identity: string): string {
  const url = identity.startsWith('git:') ? identity.slice(4) : null
  if (url) {
    const slug = slugFromGitUrl(url)
    if (slug) return slug
  }
  const base = projectRoot.split(/[\\/]/).filter(Boolean).pop() ?? 'unnamed'
  const safeBase = base.replace(/[^A-Za-z0-9._-]/g, '-') || 'unnamed'
  const hash = createHash('sha1').update(identity).digest('hex').slice(0, 6)
  return `${safeBase}-${hash}`
}

function slugFromGitUrl(url: string): string | null {
  // Operates on the URL we already captured — deriving a name never
  // re-runs git. (cli.ts once had a subprocess twin, gitRemoteSlug,
  // retired 2026-08-24 as dead code.)
  const m = url.match(/[/:]([A-Za-z0-9._-]+?)(?:\.git)?\/?$/)
  if (!m) return null
  const name = m[1]
  if (!name || !SAFE_STORE_RE.test(name)) return null
  return name
}
