/**
 * The folds a note's row absorbed while a reading of a writer was not yet
 * settled (D802; the owner's test: "reliably record the full journal
 * regardless of how the subagents were created, with enough data to keep
 * lanes straight").
 *
 * A note folds only into a row of its own lane whose writer is known
 * (flat-store.ts noteFoldOf). A fold can still be wrong when it is made,
 * each case needing a stamp the registry got wrong:
 *  - the survivor's own stamp is one its call's echo may still correct
 *    (`self`, `provisional`, `concurrent`, `ambiguous`, `unregistered`):
 *    the echo may move it to another lane, and the notes folded into it on
 *    the strength of the first reading would be left in no lane of theirs;
 *  - the incoming note's stamp is such a stamp, and its own echo names
 *    another writer than the lane it was folded into.
 * So, while either reading is unsettled, the fold is remembered: not on
 * the row (its metadata is what a hit, an export, the packet, an import
 * and a merge carry) but in the store's own `store_config`, under
 * `fold_memory:<survivor id>`, the store's working memory, no table. Each
 * entry holds when the fold was made, the incoming note's metadata as the
 * store read it (its writer and stamp, its session, its tags), its source
 * label, the pointer tags it asked for, and those it armed on the survivor.
 *
 * Each entry is settled once both readings are:
 *  - the folded call's own echo (a dedup echo naming the survivor) names
 *    the fold's writer exactly, matched to the entry of the same session
 *    nearest the echo's moment within the echo window (the tools door is
 *    not handed the client's call id, so no closer match exists: D802's
 *    gate note);
 *  - the survivor's own echo settles its lane;
 *  - an entry whose stamp no echo can correct is settled as read.
 * A settled entry whose writer is of another lane than the survivor's is
 * landed again as its own row in that lane (`restore`): a fresh id, the
 * survivor's text, the fold's metadata (the echo's exact stamp where it
 * came), the moment the fold was made, and `_restored_after_fold: { from:
 * <survivor id>, at }`; the survivor gains the id of the row that holds
 * the note now in `_restored_to`, so a reader told `deduplicated` with the
 * survivor's id finds the note from it. A tag the fold armed on the
 * survivor is taken off it only when nothing else of the survivor's own
 * lane asked for it (a fold that stayed or one still waiting). A settled
 * entry of the survivor's lane is dropped, its asked tags kept on the
 * memory while other entries remain.
 *
 * A row landed again with a stamp an echo may still correct is healed by
 * that echo when it comes (writer-heal.ts, a dedup echo that matches no
 * entry): it finds the row through the survivor's `_restored_to`.
 *
 * Past the echo window nothing more can settle a reading: the retention
 * sweep (FlatStore.retentionSweep, every `retentionInterval` inserts) lands
 * or drops each such entry as read, by the same rule, and clears the
 * memory, and the memory of a row that no longer exists.
 *
 * At most FOLDS_KEPT entries are remembered for one survivor. A fold past
 * that is made all the same and not remembered (`given_up` counts them on
 * the memory): what is given up is that fold's moment and tags, should an
 * echo later prove it wrong; the note itself is in its lane as read.
 */
import type { Database } from './database.js'
import { decodeContent } from './content-codec.js'
import { subagentLaneOf, sessionOf, NO_SESSION } from '../dedup-identity.js'

export const FOLD_MEMORY_PREFIX = 'fold_memory:'
export const RESTORED_KEY = '_restored_after_fold'
export const RESTORED_TO_KEY = '_restored_to'

/** At most this many unsettled folds are remembered for one row. */
export const FOLDS_KEPT = 32

/** The stamps a call's echo may still correct (D240; the tools door's
 *  readings that are not a worker's own lane). */
const UNSETTLED_SRC: ReadonlySet<string> = new Set(['self', 'provisional', 'concurrent', 'ambiguous', 'unregistered'])

export interface Tags { next_session?: true; status_active?: true }

export interface FoldEntry {
  at: number
  /** The client's id for the folded call, where the request carried one
   *  (D837: Claude Code's `_meta` `claudecode/toolUseId`). */
  call_id?: string
  source: string | null
  meta: Record<string, unknown>
  /** The pointer tags the folded note asked for. */
  asked?: Tags
  /** What the fold armed on the survivor: the pointer tag, and the status
   *  the survivor had before `active` was armed (null: none). */
  armed?: { next_session?: true; status_was?: string | null }
  /** The writer the folded call's own echo named, once it came. */
  known?: { agent: string | null; meta: Record<string, unknown> }
}

/** A fold past the cap, not remembered: its moment and call id are kept
 *  (at most FOLDS_KEPT of them), so its echo is never taken for a
 *  remembered fold's. */
interface GivenUp { at: number; call_id?: string }

interface Memory { entries: FoldEntry[]; lane_asked?: Tags; given_up?: number; given_up_folds?: GivenUp[] }

const correctable = (src: unknown): boolean => typeof src === 'string' && UNSETTLED_SRC.has(src)

/** Whether a fold into a row stamped `survivor` of a note stamped
 *  `incoming` is one an echo may still prove wrong. */
export function foldIsUnsettled(survivor: Record<string, unknown> | null, incoming: Record<string, unknown> | null): boolean {
  return correctable(survivor?.['_writer_src']) || correctable(incoming?.['_writer_src'])
}

/** The pointer tags a note's metadata asks for. */
export function tagsAsked(meta: Record<string, unknown> | null): Tags {
  return { ...(meta?.['next_session'] === true ? { next_session: true as const } : {}), ...(meta?.['status'] === 'active' ? { status_active: true as const } : {}) }
}

const laneKey = (agent: string | null): string => agent ?? '\0session-own'

const parse = (raw: string | null | undefined): Record<string, unknown> | null => {
  if (!raw) return null
  try { const v = JSON.parse(raw) as unknown; return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null } catch { return null }
}

function readMemory(db: Database, id: string): Memory | null {
  const r = db.prepare('SELECT value FROM store_config WHERE key = ?').get(`${FOLD_MEMORY_PREFIX}${id}`) as { value: string } | undefined
  const v = parse(r?.value)
  if (!v || !Array.isArray(v['entries'])) return null
  return v as unknown as Memory
}

function writeMemory(db: Database, id: string, m: Memory): void {
  if (m.entries.length === 0 && (m.given_up ?? 0) === 0) db.prepare('DELETE FROM store_config WHERE key = ?').run(`${FOLD_MEMORY_PREFIX}${id}`)
  else db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(`${FOLD_MEMORY_PREFIX}${id}`, JSON.stringify(m.entries.length === 0 ? { entries: [], given_up: m.given_up } : m))
}

/** Remember one fold (inside the insert's write transaction). Returns
 *  false when the cap was reached and the fold was not remembered. */
export function recordFold(db: Database, survivorId: string, entry: FoldEntry): boolean {
  const m = readMemory(db, survivorId) ?? { entries: [] }
  if (m.entries.length >= FOLDS_KEPT) {
    m.given_up = (m.given_up ?? 0) + 1
    m.given_up_folds = [...(m.given_up_folds ?? []), { at: entry.at, ...(entry.call_id !== undefined ? { call_id: entry.call_id } : {}) }].slice(-FOLDS_KEPT)
    writeMemory(db, survivorId, m)
    return false
  }
  m.entries.push(entry)
  writeMemory(db, survivorId, m)
  return true
}

/** The working memory of one survivor, for a test or a reader of the
 *  store's own state; never part of the row. */
export function foldMemoryOf(db: Database, survivorId: string): Memory | null {
  return readMemory(db, survivorId)
}

/** A restored note as the store writes it: a new row in its own lane. */
export interface RestoredNote { treeId: number; content: string; meta: Record<string, unknown>; createdAt: number; source: string | null }

export interface FoldContext {
  /** Lands a note again as its own row; returns the id of the row that
   *  holds it in its lane (the new row, or the lane's own row of that
   *  text where one already held it), or null. */
  restore: (note: RestoredNote) => string | null
  now: number
}

interface Survivor { treeId: number; content: string; meta: Record<string, unknown>; createdAt: number }

function survivorOf(db: Database, id: string): Survivor | null {
  const r = db.prepare('SELECT tree_id, content, metadata_json, created_at FROM nodes WHERE node_id = ?').get(id) as { tree_id: number; content: string | Uint8Array | null; metadata_json: string | null; created_at: number } | undefined
  if (!r) return null
  let content: string
  try { content = decodeContent(r.content as never) } catch { return null }
  return { treeId: r.tree_id, content, meta: parse(r.metadata_json) ?? {}, createdAt: r.created_at }
}

/** The survivor's lane is settled: its stamp is not one an echo may still
 *  correct. */
const settled = (meta: Record<string, unknown>): boolean => !correctable(meta['_writer_src'])

/** The entry's writer is settled: its own echo came, or its stamp is not
 *  one an echo may still correct. */
const entrySettled = (e: FoldEntry): boolean => e.known !== undefined || !correctable(e.meta['_writer_src'])

const entryLane = (e: FoldEntry): string => laneKey(e.known !== undefined ? e.known.agent : subagentLaneOf(e.meta))

const asks = (t: Tags | undefined, k: keyof Tags): boolean => t?.[k] === true

/** Judge one settled entry against the survivor's settled lane: land it
 *  again when its lane differs, else keep its asks on the memory. Returns
 *  whether the survivor's metadata changed. */
function judge(survivorId: string, s: Survivor, e: FoldEntry, m: Memory, others: FoldEntry[], ctx: FoldContext): boolean {
  if (entryLane(e) === laneKey(subagentLaneOf(s.meta))) {
    m.lane_asked = { ...m.lane_asked, ...e.asked }
    return false
  }
  const base = { ...(e.known?.meta ?? e.meta) }
  base[RESTORED_KEY] = { from: survivorId, at: ctx.now }
  const id = ctx.restore({ treeId: s.treeId, content: s.content, meta: base, createdAt: e.at, source: e.source })
  if (id !== null) {
    const to = Array.isArray(s.meta[RESTORED_TO_KEY]) ? (s.meta[RESTORED_TO_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : []
    if (!to.includes(id)) s.meta[RESTORED_TO_KEY] = [...to, id]
  }
  // A tag the fold armed comes off only when nothing else of the
  // survivor's own lane asked for it: a fold kept as the lane's, or one
  // still waiting to be judged.
  const stillAsked = (k: keyof Tags): boolean => asks(m.lane_asked, k) || others.some((o) => o !== e && asks(o.asked, k))
  if (e.armed?.next_session === true && !stillAsked('next_session')) delete s.meta['next_session']
  if (e.armed !== undefined && 'status_was' in e.armed && !stillAsked('status_active')) {
    if (e.armed.status_was === null || e.armed.status_was === undefined) delete s.meta['status']
    else s.meta['status'] = e.armed.status_was
  }
  return true
}

function writeSurvivor(db: Database, id: string, s: Survivor): void {
  db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify(s.meta), id)
}

/** Settle what can be settled now, the survivor's lane being settled:
 *  every settled entry is judged; the others wait. */
function settleAll(db: Database, survivorId: string, s: Survivor, m: Memory, ctx: FoldContext, settledNow: (e: FoldEntry) => boolean): void {
  const waiting = m.entries.filter((e) => !settledNow(e))
  let changed = false
  for (const e of m.entries.filter(settledNow)) changed = judge(survivorId, s, e, m, waiting, ctx) || changed
  m.entries = waiting
  if (waiting.length === 0) delete m.lane_asked
  if (changed) writeSurvivor(db, survivorId, s)
  writeMemory(db, survivorId, m)
}

/**
 * A dedup echo of a folded call: `exact` is the writer it names (the stamp
 * the echo heal gives a row of its own). Matched to the remembered fold of
 * the same session nearest the echo's moment within `windowSecs`. Returns
 * whether a remembered fold was matched.
 */
export function settleFoldByItsEcho(db: Database, survivorId: string, echo: { sessionId: string; at: number; windowSecs: number; exact: Record<string, unknown>; callId?: string | null }, ctx: FoldContext): boolean {
  const m = readMemory(db, survivorId)
  if (!m) return false
  const best = matchEntry(m, echo)
  if (best === -1) return false
  const e = m.entries[best]!
  const meta: Record<string, unknown> = { ...e.meta, ...echo.exact }
  if (!echo.exact['_writer_agent_id']) delete meta['_writer_agent_id']
  if (!echo.exact['_writer_run']) delete meta['_writer_run']
  delete meta['_writer_candidates']
  e.known = { agent: subagentLaneOf(echo.exact), meta }
  const s = survivorOf(db, survivorId)
  if (s && settled(s.meta)) settleAll(db, survivorId, s, m, ctx, entrySettled)
  else writeMemory(db, survivorId, m)
  return true
}

/**
 * Which remembered fold an echo is of (D837). By the client's call id
 * first: an echo carrying one is matched to the entry carrying the same,
 * and never to an entry carrying another (nor, then, to anything: a fold
 * past the cap carries its id among those given up). Only where the echo
 * or an entry has no id, by session and the nearest moment within the
 * window; and not even then where a fold given up past the cap is nearer
 * the echo's moment than every remembered one (the echo is that fold's).
 * Returns the entry's index, or -1.
 */
function matchEntry(m: Memory, echo: { sessionId: string; at: number; windowSecs: number; callId?: string | null }): number {
  const id = typeof echo.callId === 'string' && echo.callId !== '' ? echo.callId : null
  if (id !== null) {
    const exact = m.entries.findIndex((e) => e.known === undefined && e.call_id === id)
    if (exact !== -1) return exact
    if ((m.given_up_folds ?? []).some((g) => g.call_id === id)) return -1
  }
  let best = -1
  for (let i = 0; i < m.entries.length; i++) {
    const e = m.entries[i]!
    if (e.known !== undefined) continue
    if (id !== null && e.call_id !== undefined) continue
    const sess = sessionOf(e.meta)
    if (sess !== NO_SESSION && sess !== echo.sessionId) continue
    const d = Math.abs(echo.at - e.at)
    if (d > echo.windowSecs) continue
    if (best === -1 || d < Math.abs(echo.at - m.entries[best]!.at)) best = i
  }
  if (best === -1) return -1
  const nearest = Math.abs(echo.at - m.entries[best]!.at)
  const givenUpNearer = (m.given_up_folds ?? []).some((g) => (id === null || g.call_id === undefined) && Math.abs(echo.at - g.at) < nearest)
  return givenUpNearer ? -1 : best
}

/** The survivor's own echo settled its lane: every remembered fold whose
 *  writer is settled is judged against it now; one whose own echo may
 *  still come waits for it. */
export function settleFoldsOfSurvivor(db: Database, survivorId: string, ctx: FoldContext): void {
  const m = readMemory(db, survivorId)
  if (!m || m.entries.length === 0) return
  const s = survivorOf(db, survivorId)
  if (!s) return
  settleAll(db, survivorId, s, m, ctx, entrySettled)
}

/** The rows landed again from a survivor, its forward pointer. */
export function restoredFrom(db: Database, survivorId: string): string[] {
  const r = db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(survivorId) as { metadata_json: string | null } | undefined
  const to = parse(r?.metadata_json)?.[RESTORED_TO_KEY]
  return Array.isArray(to) ? to.filter((x): x is string => typeof x === 'string') : []
}

/**
 * Past the echo window nothing more can settle a reading. Every
 * remembered fold whose readings can no longer change (the survivor
 * settled or older than the window, the entry settled or older than the
 * window) is judged as read; the memory of a row that no longer exists is
 * dropped. Returns how many entries were judged.
 */
export function expireFoldMemories(db: Database, windowSecs: number, ctx: FoldContext): number {
  const keys = db.prepare('SELECT key FROM store_config WHERE key LIKE ?').all(`${FOLD_MEMORY_PREFIX}%`) as Array<{ key: string }>
  let judged = 0
  for (const { key } of keys) {
    const id = key.slice(FOLD_MEMORY_PREFIX.length)
    const m = readMemory(db, id)
    const s = survivorOf(db, id)
    if (!m || !s) { db.prepare('DELETE FROM store_config WHERE key = ?').run(key); continue }
    if (!(settled(s.meta) || ctx.now - s.createdAt > windowSecs)) continue
    const done = (e: FoldEntry): boolean => entrySettled(e) || ctx.now - e.at > windowSecs
    judged += m.entries.filter(done).length
    settleAll(db, id, s, m, ctx, done)
    // Past the window the count of folds given up has no reading left to
    // wait for either.
    if (m.entries.length === 0 && (m.given_up ?? 0) > 0) db.prepare('DELETE FROM store_config WHERE key = ?').run(key)
  }
  return judged
}
