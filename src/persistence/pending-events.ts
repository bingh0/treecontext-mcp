/**
 * Where a held event waits beside the store, as files (#22, #6, #26): each
 * event is its own file in a directory of its session,
 * `held-events-kept.d/<session>/`, beside the store, or, where that
 * directory takes no file, under the temp directory's name keyed by the
 * store's path (hooks/gap-ledger.ts ledgerPaths).
 *
 * Publication. A hook writes the event under a private `.tmp-` name inside
 * its session's directory, flushes it to disk, then links it to its final
 * name; the temp name is unlinked after. A reader never sees a half-written
 * event: a final name exists only once its whole text is on disk. Where the
 * filesystem has no hard links, the final name is created exclusively and
 * written in place, and every reader takes a file that does not parse for
 * one not yet published (skipped, never deleted while its writer lives).
 *
 * Order. A final name begins with the event's sequence in its session: one
 * more than the highest the session has in either place, so an event kept
 * in the temp directory and a later one kept beside the store keep their
 * order (#26), whatever the clock said. A hook that has published lists
 * before any later hook of its session picks a number, so a later event
 * always sorts after an earlier one still waiting. Two hooks of one session
 * publishing at the same moment may take the same number: their events are
 * concurrent, and the rest of the name (the moment, the process, a random
 * tag) orders them the same way for every reader.
 *
 * The waiting signal. A session's directory existing is what says it has
 * an event waiting (door-wait.ts): the drain removes the directory with
 * rmdir, which fails while any file, a temp included, is inside it, so a
 * directory never goes while an event of it is being published (#6); a
 * hook whose write meets a directory removed meanwhile makes it again and
 * writes again. Nothing is read before it is published, nothing published
 * is in a file the drain already let go (#22), and no grace period is
 * waited.
 *
 * A crash. A temp name left by a hook that died after writing is adopted by
 * the drain (linked to a final name as the hook would have, under the
 * sequence the hook took when it made the temp, so the event keeps its place
 * ahead of those its session published since); one already linked (its link
 * count above one) is only unlinked; one cut short, never published, is a
 * gap record. A writer is taken as gone by its file's age alone
 * (PENDING_WRITER_GONE_MS), never by its process id, which a process in
 * another PID namespace cannot see. An event is landed by its ledger id, so
 * one adopted twice (a writer suspended past that age, publishing after the
 * drain adopted its temp) lands once.
 */
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
import { ledgerPaths, rawLedgerPaths, tempPlaceTrusted, tempStatTrusted } from '../hooks/gap-ledger.js'

/** The directory beside the store each waiting event's file is kept in,
 *  under a directory of its session. */
export const HELD_PENDING_DIR = 'held-events-kept.d'

/**
 * The names an earlier build keeps the same things under (D1865). The drain
 * of 0.1.0-beta.5, the first that replays, takes every event it finds under
 * its own name, whatever build kept it, and lets its marks go; so this build
 * keeps nothing new there, and still reads all that is there. The rule that
 * makes another change of name needless is in each event: the schema it
 * waits for (held-events.ts HeldEvent.needs).
 */
const EARLIER_NAME: Readonly<Record<string, string>> = {
  [HELD_PENDING_DIR]: 'held-events-pending.d', 'held-events-kept-outage': 'held-events-outage', 'held-events-kept-told': 'held-events-told',
}

/** Every name a thing beside the store may be found under: this build's,
 *  then the earlier one. */
export const heldNames = (name: string): string[] => (EARLIER_NAME[name] === undefined ? [name] : [name, EARLIER_NAME[name]])

/** The places to read a thing beside the store from, this build's first
 *  (written to alone: ledgerPaths of its own name). */
export function heldPlaces(dbPath: string, name: string): string[] {
  return heldNames(name).flatMap((n) => ledgerPaths(dbPath, n))
}

/** The places a store's pending events may be found: this build's own, in
 *  the order a hook tries them, then an earlier build's. */
export function pendingRoots(dbPath: string): string[] {
  return heldPlaces(dbPath, HELD_PENDING_DIR)
}

/** A session's directory name: a hash of its id (an id is the client's,
 *  and may hold anything). The outage marks are named the same. */
export function sessionDirName(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 20)
}

/** What a final name says. `seq`: the event's place in its session (0 for
 *  a line moved from the ledger file earlier builds wrote, which comes
 *  ahead of every event published since); `us`: when it was published, in
 *  microseconds (a moved line: when its ledger was claimed); `sub`: a moved line's place in
 *  that claim; `bytes`: its text's length, so the bound is read from the
 *  names alone. */
export interface PendingName { seq: number; sub: number; us: number; pid: number; tag: string; bytes: number }

const NAME_RE = /^(\d+)-(\d+)-(\d+)-(\d+)-([0-9a-f]+)-(\d+)\.json$/

export function parsePendingName(name: string): PendingName | null {
  const m = NAME_RE.exec(name)
  if (!m) return null
  return { seq: Number(m[1]), sub: Number(m[2]), us: Number(m[3]), pid: Number(m[4]), tag: m[5]!, bytes: Number(m[6]) }
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0')

/** The moment of a publication, in microseconds of the real clock (never
 *  a test's stand-in for Date.now), strictly increasing within a process:
 *  the order a ledger appended to would have held, at a resolution that
 *  tells two events of one tight loop apart. */
let lastUs = 0
function publicationMoment(): number {
  const us = Math.round((performance.timeOrigin + performance.now()) * 1000)
  lastUs = Math.max(us, lastUs + 1)
  return lastUs
}

export function formatPendingName(n: PendingName): string {
  return `${pad(n.seq, 10)}-${pad(n.sub, 10)}-${pad(n.us, 16)}-${n.pid}-${n.tag}-${n.bytes}.json`
}

/** The private name an event is written under before it is published:
 *  `.tmp-<seq>-<pid>-<random>`, the sequence taken when it was made (the
 *  process id only keeps two writers' names apart). A drain's rewrite of a
 *  published file uses `.tmp-rw-`, never adopted. */
const TEMP = '.tmp-'
const REWRITE_TEMP = '.tmp-rw-'
const TEMP_RE = /^\.tmp-(\d+)-(\d+)-[0-9a-f]+$/

/** The sequence a temp name carries, or null (a rewrite's, or a name an
 *  earlier build wrote with none). */
function tempSeqOf(name: string): number | null {
  const m = TEMP_RE.exec(name)
  return m ? Number(m[1]) : null
}

/** How old a temp name, or a final name, that does not parse must be before
 *  its writer is taken as gone and it is a gap: by its age alone, never its
 *  process id (a process in another PID namespace sees none of it). A temp
 *  whose text is whole is adopted sooner (PENDING_WHOLE_TEMP_MS). A hook's waits on
 *  the store end at its budget (HOOK_DB_TIMEOUT_MS, 7 s, against the clock,
 *  hooks/hook-deadline.ts) and the client ends a hook at its own timeout
 *  (Claude Code's default 60 s, VS Code's 15 s); a hook still writing two
 *  minutes after its file was last written is one stopped by the system,
 *  and an adopted event it publishes after all lands once, by its ledger
 *  id. */
export const PENDING_WRITER_GONE_MS = 120_000

/** How old a temp whose text is whole must be before the drain adopts it: a
 *  writer links its temp as soon as it is flushed (milliseconds), so a whole
 *  temp this old is one whose writer died or was stopped between the two,
 *  and its session's later events wait behind it no longer than this. A
 *  writer still running that then finds it gone writes again, and the event
 *  lands once by its ledger id. */
export const PENDING_WHOLE_TEMP_MS = 10_000

/** Test seams: a step of publication at which a test's child process dies
 *  (tests/held-events-publication.test.ts). Never set in production. */
export const publicationSeams: {
  /** Before a place's directory is made (a test makes the place by another hand here, R-1). */
  beforeMkdir?: (root: string) => void
  beforeTemp?: () => void; afterTemp?: () => void; afterLink?: () => void; beforeUnlink?: () => void
  /** Between a file's write and its flush, with its path. */
  midWrite?: (path: string) => void
  /** Links refused, as on a filesystem with none. */
  noLinks?: boolean
} = {}

/** Write a file whole and flush it to disk before returning, through the
 *  one descriptor it was created with: a file the drain took away meanwhile
 *  (a writer stopped past the age, its file a gap) is never written or
 *  created again under its name. */
function writeDurable(path: string, text: string, flag: 'wx' | 'w'): void {
  const fd = openSync(path, flag, 0o600)
  try {
    writeFileSync(fd, text)
    publicationSeams.midWrite?.(path)
    fsyncSync(fd)
  } finally { closeSync(fd) }
}

function syncDir(dir: string): void {
  try { const fd = openSync(dir, 'r'); try { fsyncSync(fd) } finally { closeSync(fd) } } catch { /* a platform that cannot flush a directory */ }
}

const tryUnlink = (path: string): void => { try { unlinkSync(path) } catch { /* gone */ } }
const codeOf = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | null)?.code
/** A link refused because the filesystem has no hard links. */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK', 'EXDEV'])

/** The next sequence for a session: one more than the highest it has in
 *  any place, an earlier build's among them, a temp name's included (an event being published, or one
 *  a crashed writer left for the drain to adopt, keeps its place). */
function nextSeq(dbPath: string, sessionId: string): number {
  let max = 0
  const dir = sessionDirName(sessionId)
  for (const root of pendingRoots(dbPath)) {
    let names: string[] = []
    try { names = readdirSync(join(root, dir)) } catch { continue }
    for (const n of names) { const seq = parsePendingName(n)?.seq ?? tempSeqOf(n); if (seq !== null && seq > max) max = seq }
  }
  return max + 1
}

/** After a directory is made in `root`: the place in the shared temp
 *  directory is checked again, for another user may have made it between
 *  the first check and the mkdir (R-1). */
function stillTrusted(root: string, dbPath: string): boolean {
  return root !== rawLedgerPaths(dbPath, HELD_PENDING_DIR)[1] || tempPlaceTrusted(root)
}

/** Make a session's directory (its waiting signal) in the first place that
 *  takes it. Returns the place, or null. */
export function makeSessionDir(dbPath: string, sessionId: string): string | null {
  for (const root of ledgerPaths(dbPath, HELD_PENDING_DIR)) {
    try {
      publicationSeams.beforeMkdir?.(root)
      mkdirSync(join(root, sessionDirName(sessionId)), { recursive: true, mode: 0o700 })
      if (!stillTrusted(root, dbPath)) continue
      return root
    } catch { /* the next place */ }
  }
  return null
}

/** Link `temp` (whole on disk) to a final name in `dir` under `seq`, the
 *  sequence taken when the temp was made. `fixed`: a moved line's own name
 *  (seq 0), whose link finding the name taken means it was moved already.
 *  Returns true once published, false when the temp vanished (the caller
 *  writes again), 'no-links' where the filesystem has none. */
function linkPublished(seq: number, dir: string, temp: string, bytes: number, fixed?: PendingName, us?: number): boolean | 'no-links' {
  for (let k = 0; k < 1000; k++) {
    const name = fixed ?? { seq, sub: 0, us: us ?? publicationMoment(), pid: process.pid, tag: randomBytes(4).toString('hex'), bytes }
    try {
      if (publicationSeams.noLinks === true) throw Object.assign(new Error('no links'), { code: 'ENOTSUP' })
      linkSync(temp, join(dir, formatPendingName(name)))
    } catch (err) {
      const code = codeOf(err)
      if (code === 'EEXIST') { if (fixed) { tryUnlink(temp); return true } continue }
      if (code !== undefined && NO_LINKS.has(code)) return 'no-links'
      if (code === 'ENOENT') return false
      throw err
    }
    publicationSeams.afterLink?.()
    syncDir(dir)
    publicationSeams.beforeUnlink?.()
    tryUnlink(temp)
    return true
  }
  throw new Error('no sequence could be taken for the event')
}

/** Where links are refused: the final name created exclusively, written in
 *  place (a reader skips it until it parses). */
function createPublished(seq: number, dir: string, text: string, fixed?: PendingName, us?: number): boolean {
  for (let k = 0; k < 1000; k++) {
    const name = fixed ?? { seq, sub: 0, us: us ?? publicationMoment(), pid: process.pid, tag: randomBytes(4).toString('hex'), bytes: Buffer.byteLength(text) }
    const path = join(dir, formatPendingName(name))
    try { writeDurable(path, text, 'wx') } catch (err) {
      const code = codeOf(err)
      if (code === 'EEXIST') { if (fixed) return true; continue }
      if (code === 'ENOENT') return false
      tryUnlink(path)
      throw err
    }
    syncDir(dir)
    return true
  }
  throw new Error('no sequence could be taken for the event')
}

/** Publish one event's text in `root` (see the module comment). Returns
 *  whether it was published there. */
function publishIn(root: string, dbPath: string, sessionId: string, text: string, fixed?: PendingName): boolean {
  const dir = join(root, sessionDirName(sessionId))
  // The text published: the caller's, and, once a temp of this writer was
  // taken by the drain as cut short (its gap recorded), naming that gap, so
  // the event landing marks it as kept after all.
  let body = text
  const taken: string[] = []
  const notTaken = (temp: string): void => {
    taken.push(cutShortGapId(sessionDirName(sessionId), basename(temp)))
    try {
      const e = JSON.parse(text) as Record<string, unknown>
      body = JSON.stringify({ ...e, cutShortGaps: [...taken] })
    } catch { /* not an event: published as it is */ }
  }
  for (let tries = 0; tries < 100; tries++) {
    const bytes = Buffer.byteLength(body)
    try {
      publicationSeams.beforeMkdir?.(root)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch { return false }
    if (!stillTrusted(root, dbPath)) return false
    publicationSeams.beforeTemp?.()
    // The event's place in its session, taken as its temp is made (a temp
    // counts in nextSeq): adopted after a crash, it keeps that place.
    const seq = fixed?.seq ?? nextSeq(dbPath, sessionId)
    const temp = join(dir, `${TEMP}${seq}-${process.pid}-${randomBytes(6).toString('hex')}`)
    try {
      writeDurable(temp, body, 'wx')
    } catch (err) {
      tryUnlink(temp)
      // The directory was let go between the mkdir and the write: again.
      if (codeOf(err) === 'ENOENT') continue
      return false
    }
    publicationSeams.afterTemp?.()
    try {
      const r = linkPublished(seq, dir, temp, bytes, fixed)
      if (r === true) return true
      // The temp vanished: taken by the drain (a writer stopped past the
      // age, its file a gap), or its directory let go.
      if (r === false) notTaken(temp)
      if (r === 'no-links') {
        const gone = !existsSync(temp)
        tryUnlink(temp)
        if (gone) notTaken(temp)
        if (createPublished(seq, dir, body, fixed)) return true
      }
    } catch {
      tryUnlink(temp)
      return false
    }
  }
  return false
}

/** Publish one event of `sessionId` in the first place that takes it. */
export function publishPending(dbPath: string, sessionId: string, text: string): boolean {
  for (const root of ledgerPaths(dbPath, HELD_PENDING_DIR)) if (publishIn(root, dbPath, sessionId, text)) return true
  return false
}

/** Publish a line moved from an earlier build's ledger file under its own
 *  name (seq 0, the claim's moment and its place in it): moved again after
 *  a crash, its name is found taken. */
export function publishMovedLine(dbPath: string, sessionId: string, text: string, claimedAt: number, index: number): boolean {
  const fixed: PendingName = { seq: 0, sub: index, us: Math.max(0, Math.floor(claimedAt * 1000)), pid: 0, tag: createHash('sha1').update(text).digest('hex').slice(0, 12), bytes: Buffer.byteLength(text) }
  for (const root of ledgerPaths(dbPath, HELD_PENDING_DIR)) if (publishIn(root, dbPath, sessionId, text, fixed)) return true
  return false
}

/** One published event file. */
export interface PendingFile { root: number; dir: string; session: string; path: string; name: PendingName; text: string }

/** The published files of every session, in each place: each session's in
 *  its order (sequence, then the rest of the name), a file that does not
 *  parse skipped (not yet published). */
function sessionsOnDisk(dbPath: string, includeWaiting = false): Map<string, PendingFile[]> {
  const out = new Map<string, PendingFile[]>()
  // A session's lowest sequence a temp still holds (an event being written,
  // or one a writer cut short that is not yet old enough to be a gap): its
  // events from that place on wait behind it, so none is read ahead of an
  // event its session received earlier.
  const holdAt = new Map<string, number>()
  pendingRoots(dbPath).forEach((root, ri) => {
    let sessions: string[] = []
    try { sessions = readdirSync(root) } catch { return }
    for (const s of sessions) {
      const dir = join(root, s)
      let names: string[] = []
      try { names = readdirSync(dir) } catch { continue }
      for (const n of names) {
        const t = tempSeqOf(n)
        if (t !== null) holdAt.set(s, Math.min(holdAt.get(s) ?? Infinity, t))
      }
      for (const n of names) {
        const name = parsePendingName(n)
        if (name === null) continue
        let text: string
        try { text = readFileSync(join(dir, n), 'utf8') } catch { continue }
        try { JSON.parse(text) } catch { continue }
        const list = out.get(s) ?? []
        list.push({ root: ri, dir, session: s, path: join(dir, n), name, text })
        out.set(s, list)
      }
    }
  })
  for (const [s, list] of out) {
    const at = holdAt.get(s)
    if (!includeWaiting && at !== undefined) out.set(s, list.filter((f) => f.name.seq === 0 || f.name.seq < at))
  }
  const key = (f: PendingFile): string => `${pad(f.name.seq, 10)}-${pad(f.name.us, 16)}-${pad(f.name.sub, 10)}-${f.root}-${f.name.pid}-${f.name.tag}`
  for (const list of out.values()) list.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
  return out
}

/**
 * Every published event, in the order the drain reads them: the lines
 * moved from an earlier build's ledger first (in their ledger's order);
 * then each session's events in its own order, sessions interleaved by the
 * moment each next event was published (the order the hooks kept them in,
 * as a ledger appended to would hold it).
 *
 * The drain reads them as they stand, a session's files behind an unresolved
 * temp left out (they wait for it). A caller that counts or moves them
 * (`includeWaiting`: doctor, a session start's waiting line, a store merge)
 * takes those too: they are pending, only not yet to be acted on.
 */
export function listPendingFiles(dbPath: string, opts: { includeWaiting?: boolean } = {}): PendingFile[] {
  const sessions = sessionsOnDisk(dbPath, opts.includeWaiting === true)
  const moved: PendingFile[] = []
  const heads: PendingFile[][] = []
  for (const list of sessions.values()) {
    const rest = list.filter((f) => f.name.seq !== 0)
    moved.push(...list.filter((f) => f.name.seq === 0))
    if (rest.length > 0) heads.push(rest)
  }
  moved.sort((a, b) => (a.name.us - b.name.us) || (a.name.sub - b.name.sub))
  const out = [...moved]
  // A merge of the sessions' lists by each next event's publication.
  const at = heads.map(() => 0)
  for (;;) {
    let best = -1
    for (let i = 0; i < heads.length; i++) {
      const f = heads[i]![at[i]!]
      if (f === undefined) continue
      const b = best >= 0 ? heads[best]![at[best]!]! : null
      if (b === null || f.name.us < b.name.us || (f.name.us === b.name.us && f.path < b.path)) best = i
    }
    if (best < 0) break
    out.push(heads[best]![at[best]!]!)
    at[best]!++
  }
  return out
}

/** The bytes the published and unpublished event files hold, read from
 *  their names (no file opened). */
export function pendingFileBytes(dbPath: string): number {
  let total = 0
  for (const root of pendingRoots(dbPath)) {
    let sessions: string[] = []
    try { sessions = readdirSync(root) } catch { continue }
    for (const s of sessions) {
      let names: string[] = []
      try { names = readdirSync(join(root, s)) } catch { continue }
      for (const n of names) { const p = parsePendingName(n); if (p !== null) total += p.bytes }
    }
  }
  return total
}

/** Whether any place holds a pending directory at all. */
export function pendingDirExists(dbPath: string): boolean {
  // One look at each place: for the one in the shared temp directory the
  // same lstat gives the trust test (P3-1: no extra call on a hook's fire).
  for (const name of heldNames(HELD_PENDING_DIR)) {
    const [beside, inTemp] = rawLedgerPaths(dbPath, name) as [string, string]
    try { if (statSync(beside).isDirectory()) return true } catch { /* none */ }
    try { const st = lstatSync(inTemp); if (st.isDirectory() && tempStatTrusted(st)) return true } catch { /* none */ }
  }
  return false
}

/** Whether any of these sessions has its directory in any place. */
export function sessionDirExists(dbPath: string, sessionIds: readonly string[]): boolean {
  for (const root of pendingRoots(dbPath)) {
    for (const s of sessionIds) { try { if (statSync(join(root, sessionDirName(s))).isDirectory()) return true } catch { /* not here */ } }
  }
  return false
}

/** Rewrite a published file in place (a line that failed, its attempts
 *  counted): a temp beside it, renamed over it. Returns whether it holds
 *  the new text. */
export function rewritePending(path: string, text: string): boolean {
  const dir = join(path, '..')
  const temp = join(dir, `${REWRITE_TEMP}${process.pid}-${randomBytes(6).toString('hex')}`)
  try {
    writeDurable(temp, text, 'wx')
    renameSync(temp, path)
    syncDir(dir)
    return true
  } catch {
    tryUnlink(temp)
    return false
  }
}

/** Let a published file go, once its event landed or has its durable
 *  replacement. */
export function releasePending(path: string): void {
  tryUnlink(path)
}

/** The id of the gap record a drain makes of a file cut short: of the
 *  session's directory and the file's own name (a temp's is unique to its
 *  writer's one write), never of its text, so the writer, finding its temp
 *  taken, names the record in the copy it publishes after all. */
export function cutShortGapId(sessionDir: string, fileName: string): string {
  return `held-cut-short-${createHash('sha1').update(`${sessionDir}/${fileName}`).digest('hex').slice(0, 16)}`
}

/** What the drain's sweep found of a crashed writer: the text of an event a
 *  hook cut short (a gap record says so), with the session's directory. */
export interface CutShort { path: string; text: string; at: number; id: string }

/**
 * The drain's sweep of what a crash left (before it reads the events):
 *  - a temp name already linked (its link count above one): unlinked;
 *  - a temp name of a writer gone (older than PENDING_WRITER_GONE_MS) whose
 *    text parses: published as its hook would have, under the sequence its
 *    name carries;
 *  - one that does not parse, or a final name that never came to parse,
 *    of a writer gone: returned, for the drain to record its gap and then
 *    remove it (releasePending);
 *  - a drain's own rewrite temp of a writer gone: removed (the file it
 *    would have replaced still holds the event).
 * `nowMs` is the real clock's, never a test's tick moment.
 */
export function sweepPendingTemps(dbPath: string, nowMs: number = Date.now()): CutShort[] {
  const cut: CutShort[] = []
  for (const root of pendingRoots(dbPath)) {
    let sessions: string[] = []
    try { sessions = readdirSync(root) } catch { continue }
    for (const s of sessions) {
      const dir = join(root, s)
      let names: string[] = []
      try { names = readdirSync(dir) } catch { continue }
      for (const n of names) {
        const path = join(dir, n)
        const final = parsePendingName(n)
        if (final === null && !n.startsWith(TEMP)) continue
        let st: ReturnType<typeof lstatSync>
        try { st = lstatSync(path) } catch { continue }
        if (final === null && st.nlink > 1) { tryUnlink(path); continue }
        // Its writer gone by the file's age alone (PENDING_WRITER_GONE_MS),
        // for a file that is not whole; a whole temp sooner.
        const age = nowMs - st.mtimeMs
        const old = age > PENDING_WRITER_GONE_MS
        if (!old && (final !== null || n.startsWith(REWRITE_TEMP) || age <= PENDING_WHOLE_TEMP_MS)) continue
        let text = ''
        try { text = readFileSync(path, 'utf8') } catch { continue }
        let parses = true
        try { JSON.parse(text) } catch { parses = false }
        if (final !== null) {
          // A final name: only one that never came to parse is the sweep's.
          if (!parses) cut.push({ path, text, at: st.mtimeMs / 1000, id: cutShortGapId(s, n) })
          continue
        }
        if (n.startsWith(REWRITE_TEMP)) { tryUnlink(path); continue }
        if (!parses) { if (old) cut.push({ path, text, at: st.mtimeMs / 1000, id: cutShortGapId(s, n) }); continue }
        let session = ''
        try { session = String((JSON.parse(text) as { sessionId?: unknown }).sessionId ?? '') } catch { /* parsed above */ }
        // Its own place, where its name carries one (an earlier build's
        // temp has none: the next), and, among events of that place, the
        // moment it was written, not the moment it was adopted.
        const seq = tempSeqOf(n) ?? nextSeq(dbPath, session)
        const us = Math.round(st.mtimeMs * 1000)
        try {
          const r = linkPublished(seq, dir, path, Buffer.byteLength(text), undefined, us)
          if (r === 'no-links' && createPublished(seq, dir, text, undefined, us)) tryUnlink(path)
        } catch { /* adopted at a later tick */ }
      }
    }
  }
  return cut
}

/** Remove every session directory with nothing in it, then each place's
 *  own directory if empty: rmdir, which fails while anything, a temp
 *  included, is inside. `beforeRemove`: a test's seam. Returns the session
 *  directory names removed and how many remain. */
export function removeEmptySessionDirs(dbPath: string, seam: { beforeRemove?: () => void } = {}): { removed: string[]; remaining: Set<string> } {
  const removed: string[] = []
  seam.beforeRemove?.()
  for (const root of pendingRoots(dbPath)) {
    let sessions: string[] = []
    try { sessions = readdirSync(root) } catch { continue }
    for (const s of sessions) { try { rmdirSync(join(root, s)); removed.push(s) } catch { /* an event in it, or one being published */ } }
    try { rmdirSync(root) } catch { /* a session still waits */ }
  }
  const remaining = new Set<string>()
  for (const root of pendingRoots(dbPath)) {
    let sessions: string[] = []
    try { sessions = readdirSync(root) } catch { continue }
    for (const s of sessions) remaining.add(s)
  }
  return { removed: removed.filter((s) => !remaining.has(s)), remaining }
}
