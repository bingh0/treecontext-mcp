/**
 * The hooks' gap ledger (D314, D279, D2): an event a hook could not write
 * because the store refused it (locked past the hook's budget, read-only,
 * unreachable) is recorded OUTSIDE the store, beside it, and the next
 * writer of the store, the drain, turns each record into a capture-gap
 * row at the moment the event was dropped. So a hooks-door leg that
 * started cold, or a stop whose summary could not land, is visibly so in
 * the journal once the store takes writes again ("the gap is marked when
 * the store is next written").
 *
 * The ledger is one JSON line per dropped event in `hook-gaps.jsonl` in
 * the store's directory, or, when that directory takes no file, in the
 * temp directory under a name keyed by the store's path. A record keeps
 * what a reader needs to name the dropped event: the hook, the session,
 * the agent, the moment, the error, and a bounded prefix of the payload's
 * text, and an id of its own, so the capture-gap row written from it is
 * written once however many times the record is read.
 *
 * The claim (claimHookGaps) is two-phase, so no line is lost to a race:
 *  - a tick renames the live ledger aside as `<ledger>.claimed-<ms>-<pid>`;
 *    a hook appends with O_APPEND to the live name only (appendFileSync
 *    opens, writes and closes in one call), so a hook that starts after the
 *    rename creates a fresh live ledger;
 *  - a claimed file is read only once it is older than the grace
 *    (GAP_CLAIM_GRACE_MS, by the moment in its name), so a hook that opened
 *    the ledger just before the rename has finished its one write into the
 *    claimed file by then. The window that remains: a hook stalled for
 *    longer than the grace between the open and the write of a single
 *    appendFileSync call, which no hook's code allows for;
 *  - the claimed file is unlinked only after the drain's rows for it have
 *    landed (the claim's `done`), and a claimed file that was not read,
 *    or whose rows did not land, or whose unlink failed, is read again by
 *    the next tick, the gap ids keeping its rows single.
 */
import { openSync, closeSync, writeFileSync, readFileSync, renameSync, unlinkSync, existsSync, readdirSync, lstatSync, constants as fsConstants } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { replaying } from './replay-context.js'
import { noteGapRecorded, refusedAtAdmission } from './admission.js'

/** The ledger's file name beside the store. */
export const GAP_LEDGER_FILE = 'hook-gaps.jsonl'

/** How much of a dropped event's own text a record keeps (the dead-letter
 *  path's prefix, JF-7). */
export const GAP_TEXT_PREFIX = 500

/** How old a claimed ledger must be before it is read: time for a hook
 *  that opened the ledger just before the rename to finish its write. */
export const GAP_CLAIM_GRACE_MS = 1000

/** One dropped event. */
export interface HookGap {
  /** The record's own id: the capture-gap row written from it is written
   *  once (claims are read again until their rows land). */
  id?: string
  /** The hook whose write was refused (`subagent-start`, `subagent-stop`,
   *  `stop`, ...). */
  hook: string
  /** The platform's session id the event belongs to. */
  sessionId: string | null
  agentId?: string | null
  agentType?: string | null
  /** When the event happened, unix seconds. */
  at: number
  /** Why the write was refused, as the store said it. */
  error: string
  /** What happened to the event, in the gap row's words, where it is not
   *  that the store could not be written (an event set aside after its
   *  attempts to land failed, one replayed after its moment had passed). */
  cause?: string
  /** An event that could not even wait for this build's door (door-wait.ts,
   *  held-event.ts): counted in the upgrade window's report. */
  notKept?: boolean
  /** An event lost while the store could not be written (D564, D565):
   *  the drain marks the lost events of one lane as one gap in that lane,
   *  with the span they cover, and counts them for the line beside the
   *  run's result (hooks/outage.ts). */
  outage?: boolean
  /** Which outage of its session (held-events.ts markSessionOutage). */
  outageId?: string | null
  /** What was lost, in words (no registration, no first moment, no
   *  summary row). */
  lost: string
  /** A bounded prefix of the event's own text, when it had one. */
  text?: string | null
  /** The client's id for the tool call the dropped event carried (D408:
   *  a call whose result was ledgered is never journaled as one the
   *  client reported no result for). */
  toolUseId?: string | null
  /** The client a hook's command named, where its hooks register no self
   *  (D421, hooks/hook-client.ts CLIENTS_REGISTERING_NO_SELF): the drain
   *  files the gap row as it files that client's captured rows (a worker's
   *  lane, else writer unknown). */
  client?: string | null
}

/** The ledger paths for a store, in the order a hook tries them. */
export function gapLedgerPaths(dbPath: string): string[] {
  return ledgerPaths(dbPath, GAP_LEDGER_FILE)
}

/** Whether a thing in the shared temp directory is this user's own and
 *  closed to others (C-3): not a link, owned by this user, no group or
 *  other write bit. Absent counts as fine (it will be made, 0700); where
 *  the platform has no uid (Windows, whose temp directory is per user) the
 *  check holds. */
export function tempPlaceTrusted(path: string): boolean {
  if (typeof process.getuid !== 'function') return true
  let st
  try { st = lstatSync(path) } catch { return true }
  return tempStatTrusted(st)
}

/** The same test on an lstat the caller already holds (one lstat serves the
 *  existence check and the trust check: P3-1). */
export function tempStatTrusted(st: { isSymbolicLink(): boolean; uid: number; mode: number }): boolean {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null
  if (uid === null) return true
  return !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o022) === 0
}

/** The places a ledger `file` of a store may be kept, trusted or not: the
 *  store's own directory, then the temp directory under a name keyed by the
 *  store's path. For an existence check only; what is read, replayed or
 *  written goes through ledgerPaths. */
export function rawLedgerPaths(dbPath: string, file: string): string[] {
  const keyed = createHash('sha1').update(dbPath).digest('hex').slice(0, 12)
  return [join(dirname(dbPath), file), join(tmpdir(), `treecontext-${keyed}-${file}`)]
}

/** A ledger kept beside a store under `file` (the gap ledger's, or the
 *  held events' pending one, persistence/held-events.ts): beside the store,
 *  else in the temp directory under a name keyed by the store's path, and
 *  there only where tempPlaceTrusted (C-3: a place another user made, or a
 *  link, is not read, replayed or written; the doctor says so). */
export function ledgerPaths(dbPath: string, file: string): string[] {
  const [beside, inTemp] = rawLedgerPaths(dbPath, file) as [string, string]
  return tempPlaceTrusted(inTemp) ? [beside, inTemp] : [beside]
}

/** The temp places of a store's ledgers that exist and fail the check. */
export function untrustedTempPlaces(dbPath: string, files: readonly string[]): string[] {
  const out: string[] = []
  for (const file of files) {
    const inTemp = rawLedgerPaths(dbPath, file)[1]!
    if (!tempPlaceTrusted(inTemp)) out.push(inTemp)
  }
  return out
}

/** Append one line to the first of a store's ledgers that takes it. */
export function appendLedgerLine(dbPath: string, file: string, line: string): boolean {
  const inTemp = rawLedgerPaths(dbPath, file)[1]
  for (const path of ledgerPaths(dbPath, file)) {
    try {
      // In the shared temp directory a link planted after the check is not
      // followed (R-1).
      const nofollow = path === inTemp && typeof fsConstants.O_NOFOLLOW === 'number'
      const fd = nofollow
        ? openSync(path, fsConstants.O_APPEND | fsConstants.O_CREAT | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW, 0o600)
        : openSync(path, 'a', 0o600)
      try { writeFileSync(fd, line.endsWith('\n') ? line : `${line}\n`) } finally { closeSync(fd) }
      return true
    } catch { /* the next place */ }
  }
  return false
}

/** Claim a store's ledger `file` as claimHookGaps claims the gap ledger
 *  (the module comment): the live file renamed aside, every claimed file
 *  older than the grace read; its lines, and `done` to unlink what was read
 *  once the lines have landed. */
export function claimLedgerLines(dbPath: string, file: string, opts: { graceMs?: number; now?: number } = {}): { lines: string[]; claims: Array<{ at: number; lines: string[] }>; done: () => void } {
  const grace = opts.graceMs ?? GAP_CLAIM_GRACE_MS
  const now = opts.now ?? Date.now()
  const lines: string[] = []
  const claims: Array<{ at: number; lines: string[] }> = []
  const read: string[] = []
  for (const path of ledgerPaths(dbPath, file)) {
    if (existsSync(path)) {
      try { renameSync(path, `${path}${CLAIMED}${now}-${process.pid}`) } catch { /* another claimed it */ }
    }
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    const prefix = `${basename(path)}${CLAIMED}`
    // Oldest claim first, so the lines are read in the order they were
    // appended (the pending ledger's order is its events' arrival order).
    const atOf = (n: string): number => Number(n.slice(prefix.length).split('-')[0])
    for (const name of names.filter((n) => n.startsWith(prefix)).sort((a, b) => (atOf(a) - atOf(b)) || (a < b ? -1 : a > b ? 1 : 0))) {
      const at = Number(name.slice(prefix.length).split('-')[0])
      if (!Number.isFinite(at) || now - at < grace) continue
      const f = join(dirname(path), name)
      if (path !== join(dirname(dbPath), file) && !tempPlaceTrusted(f)) continue
      let text: string
      try { text = readFileSync(f, 'utf8') } catch { continue }
      read.push(f)
      const of = text.split('\n').filter((line) => line.trim() !== '')
      lines.push(...of)
      claims.push({ at, lines: of })
    }
  }
  return { lines, claims, done: () => { for (const f of read) { try { unlinkSync(f) } catch { /* read again next tick */ } } } }
}

/** Whether a record with this id is still waiting in a store's gap ledger,
 *  live or claimed and not yet let go (its row not yet written, or written
 *  and the claim not finished). */
export function gapRecordWaits(dbPath: string, id: string): boolean {
  const needle = JSON.stringify(id)
  for (const path of gapLedgerPaths(dbPath)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    for (const name of names) {
      if (name !== basename(path) && !name.startsWith(`${basename(path)}${CLAIMED}`)) continue
      try { if (readFileSync(join(dirname(path), name), 'utf8').split('\n').some((l) => l.includes(`"id":${needle}`))) return true } catch { /* gone meanwhile */ }
    }
  }
  return false
}

/** Record a dropped event. Best-effort: a ledger nobody can write leaves
 *  the debug log's line as the only trace, and the hook still exits 0. */
export function recordHookGap(dbPath: string, gap: HookGap): boolean {
  const replay = replaying()
  // D912: a write of a replayed event that failed is no gap while the event
  // can still be kept: the replay rolls back (door-replay.ts) and the event
  // spends an attempt, set aside whole after its budget. What a replay
  // could no longer do in time is a gap of its own (replayGap).
  if (replay !== null) { replay.failed ??= gap.error || 'a write of the replayed event failed'; return true }
  // Admission by the event's own write (admission.ts): a write of the
  // event refused by an outage before any of it landed is no gap; the hook
  // keeps the whole event beside the store. A record of an event that could
  // not even be kept says so itself (`notKept`) and is always written.
  if (gap.notKept !== true && refusedAtAdmission(gap.error)) return true
  noteGapRecorded()
  const id = gap.id ?? `${Math.round(gap.at * 1000).toString(36)}-${process.pid.toString(36)}-${randomBytes(4).toString('hex')}`
  return appendLedgerLine(dbPath, GAP_LEDGER_FILE, JSON.stringify({ ...gap, id, ...(gap.text ? { text: gap.text.slice(0, GAP_TEXT_PREFIX) } : {}) }))
}

/** What a claim found, and how to let go of it once its rows landed. */
export interface GapClaim {
  gaps: HookGap[]
  /** Unlink the claimed files read; call only once every gap's row landed. */
  done: () => void
}

const CLAIMED = '.claimed-'

/** Claim the ledgers of a store (see the module comment): the live ledger
 *  renamed aside, and every claimed file older than the grace read. */
export function claimHookGaps(dbPath: string, opts: { graceMs?: number; now?: number } = {}): GapClaim {
  const now = opts.now ?? Date.now()
  const { lines, done } = claimLedgerLines(dbPath, GAP_LEDGER_FILE, { ...opts, now })
  const gaps: HookGap[] = lines.map((line) => {
    try {
      const g = JSON.parse(line) as HookGap
      return { ...g, id: g.id ?? createHash('sha1').update(line).digest('hex').slice(0, 16) }
    } catch {
      return { id: createHash('sha1').update(line).digest('hex').slice(0, 16), hook: 'unknown', sessionId: null, at: now / 1000, error: 'unreadable ledger line', lost: 'an event', text: line.slice(0, GAP_TEXT_PREFIX) }
    }
  })
  // read again next tick when an unlink fails; the ids keep it single
  return { gaps, done }
}

/** The capture-gap row's text for a dropped hook event. */
export function hookGapText(g: HookGap): string {
  const who = g.agentId ? `the ${g.agentType ?? 'untyped'} subagent (agent ${g.agentId}) of session ${g.sessionId ?? 'unknown'}` : `session ${g.sessionId ?? 'unknown'}`
  return `[capture gap] The ${g.hook} event of ${who} at ${new Date(g.at * 1000).toISOString()}: `
    + `${g.cause ?? `the store could not be written (${g.error})`}. ${g.lost}`
    + (g.text ? `\nText prefix: ${g.text}` : '')
}

/** The span of the events an outage lost in one lane. */
export interface OutageSpan { from: number; to: number; events: number }

/** A claim's gaps as the drain writes them (D564, D565): the events an
 *  outage lost (`outage`) of one lane, a session and its agent, are one
 *  gap in that lane with the span they cover and their count, under the
 *  first one's id; every other gap is its own, as before. In the claim's
 *  order, each lane's at the place of its first. */
export function outageGapsByLane(gaps: readonly HookGap[]): Array<{ g: HookGap; span: OutageSpan | null }> {
  const out: Array<{ g: HookGap; span: OutageSpan | null }> = []
  const lanes = new Map<string, { g: HookGap; span: OutageSpan }>()
  for (const g of gaps) {
    if (g.outage !== true) { out.push({ g, span: null }); continue }
    const key = `${g.sessionId ?? ''}\n${g.agentId ?? ''}\n${g.outageId ?? ''}`
    const lane = lanes.get(key)
    if (lane) {
      lane.span.from = Math.min(lane.span.from, g.at)
      lane.span.to = Math.max(lane.span.to, g.at)
      lane.span.events++
      continue
    }
    const entry = { g, span: { from: g.at, to: g.at, events: 1 } }
    lanes.set(key, entry)
    out.push(entry)
  }
  return out
}

/** The capture-gap row's text for the events an outage lost in one lane. */
export function outageGapText(g: HookGap, span: OutageSpan): string {
  const who = g.agentId ? `the ${g.agentType ?? 'untyped'} subagent (agent ${g.agentId}) of session ${g.sessionId ?? 'unknown'}` : `session ${g.sessionId ?? 'unknown'}`
  const iso = (t: number): string => new Date(t * 1000).toISOString()
  return `[capture gap] ${span.events} event${span.events === 1 ? '' : 's'} of ${who} lost from ${iso(span.from)} to ${iso(span.to)}, `
    + `while the store could not be written (${g.error}) and ${span.events === 1 ? 'it' : 'they'} could not wait beside it. `
    + 'Nothing they carried was journaled and nothing the journal does with them was done.'
}

/** The key a ledgered call is named by: its client session and its id, so
 *  that a line of one session never answers for another's call. */
export function ledgeredCallKey(sessionId: string, toolUseId: string): string {
  return `${sessionId}\n${toolUseId}`
}

/** The client's calls the store's ledgers name, live or claimed and not
 *  yet written (D408), each by its session and id (ledgeredCallKey). A
 *  read: a ledger nobody can read names none. */
export function ledgeredCallIds(dbPath: string): Set<string> {
  const ids = new Set<string>()
  for (const path of gapLedgerPaths(dbPath)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    for (const name of names) {
      if (name !== basename(path) && !name.startsWith(`${basename(path)}${CLAIMED}`)) continue
      let text = ''
      try { text = readFileSync(join(dirname(path), name), 'utf8') } catch { continue }
      for (const line of text.split('\n')) {
        try { const g = JSON.parse(line) as HookGap; if (g.toolUseId && g.sessionId) ids.add(ledgeredCallKey(g.sessionId, g.toolUseId)) } catch { /* a torn line */ }
      }
    }
  }
  return ids
}
