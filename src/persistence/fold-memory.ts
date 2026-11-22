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
 * label, the pointer tags it asked for, the bytes it submitted where they
 * differ from the survivor's (a fingerprint folds text that differs in
 * whitespace that may matter), and the row options it asked for
 * (`decay_exempt`, `read_only`, a decay rate). The memory also keeps the
 * survivor's pointer tags as they were before its first pending fold
 * (`before`): what every settlement reconciles the survivor's tags against
 * (D802).
 *
 * Each entry is settled once both readings are:
 *  - the folded call's own echo (a dedup echo naming the survivor) names
 *    the fold's writer exactly, matched by the client's call id where both
 *    carry it (D837), else to the entry of the same session nearest the
 *    echo's moment within the echo window;
 *  - the survivor's own echo settles its lane;
 *  - an entry whose stamp no echo can correct is settled as read.
 * A settled entry whose writer is of another lane than the survivor's is
 * landed again as its own row in that lane (`restore`): a fresh id, the
 * survivor's text, the fold's metadata (the echo's exact stamp where it
 * came), the moment the fold was made, and `_restored_after_fold: { from:
 * <survivor id>, at }`; the survivor gains the id of the row that holds
 * the note now in `_restored_to`, so a reader told `deduplicated` with the
 * survivor's id finds the note from it. Where its lane already holds the
 * text, that row is the one named, and the tags the note asked for are
 * armed on it, as a dedup hit in its own lane arms them (D391). On every
 * settlement the survivor's pointer tags are reconciled against `before`:
 * a tag it did not have before is taken off it unless something of the
 * survivor's own lane asks for it (a fold that stayed, a fold of its own
 * lane no echo could correct, one still waiting); a tag it had before is
 * never taken off. A settled entry of the survivor's lane is dropped, its
 * asked tags kept on the memory while other entries remain.
 *
 * A row landed again with a stamp an echo may still correct is healed by
 * that echo when it comes (writer-heal.ts, a dedup echo that matches no
 * entry): it finds the row through the survivor's `_restored_to`.
 *
 * Past the echo window nothing more can settle a reading: the retention
 * sweep (FlatStore.retentionSweep, every `retentionInterval` inserts) and a
 * server's drain, the first time it finds nothing to claim
 * (IngestionLoop), land or drop each such entry as read, by the same rule,
 * and clear the memory, and the memory of a row that no longer exists;
 * never an entry whose session, or its survivor's, still has rows staged
 * or events pending beside the store: its echo may be among them.
 *
 * At most FOLDS_KEPT entries are remembered whole for one survivor. A fold
 * past that keeps its moment, call id and session only (`given_up_folds`,
 * `given_up` counting them): an echo that names it by its call id lands it
 * in its writer's lane, its tags lost and the mark saying so; with no call
 * id it stays folded as read. An echo carrying a call id is matched only by
 * it, and one already settled (`settled_ids`) is refused when drained
 * again.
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
  /** The bytes the folded call submitted, kept only where they differ from
   *  the survivor's (D802): a restore lands these, never the survivor's. */
  content?: string
  /** D930: the folded call's bytes differed from the survivor's past
   *  CHECKPOINT_CAP_CHARS and were not kept: a restore lands the
   *  survivor's, its mark saying so. */
  bytes_not_kept?: true
  /** The row options the folded call asked for (D802). */
  options?: RowOptions
  /** The writer the folded call's own echo named, once it came. */
  known?: { agent: string | null; meta: Record<string, unknown> }
}

/** A fold past the cap, not remembered whole: its moment, its call id and
 *  its session are kept (at most FOLDS_KEPT of them), so its echo is never
 *  taken for a remembered fold's, and an echo that names it by its id can
 *  still land it in its true lane (its tags are what is lost). */
interface GivenUp { at: number; call_id?: string; session?: string; asked?: Tags; known?: { agent: string | null; meta: Record<string, unknown> } }

/** The row options an insert may ask for, kept for a restore. */
export interface RowOptions { decay_exempt?: true; read_only?: true; decay_rate?: number }

/** The survivor's pointer tags before its first pending fold. */
export interface TagBaseline {
  next_session: boolean; status: string | null
  /** The row that had retired it then, where one had (D169's trace). */
  superseded_by?: string
}

/** The call ids of the echoes already settled, kept while the memory is, so
 *  an echo drained again (a staging claim that expired and re-ran) is
 *  refused by its id. */
export const SETTLED_IDS_KEPT = 64

interface Memory { entries: FoldEntry[]; lane_asked?: Tags; before?: TagBaseline; given_up?: number; given_up_folds?: GivenUp[]; settled_ids?: string[] }

/** Whether a fold given up past the cap still waits for its echo. */
const unnamedGivenUp = (m: Memory): boolean => (m.given_up_folds ?? []).some((g) => g.known === undefined)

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
  if (m.entries.length === 0 && (m.given_up_folds ?? []).length === 0 && (m.settled_ids ?? []).length === 0) db.prepare('DELETE FROM store_config WHERE key = ?').run(`${FOLD_MEMORY_PREFIX}${id}`)
  else db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(`${FOLD_MEMORY_PREFIX}${id}`, JSON.stringify(m))
}

/** Remember one fold (inside the insert's write transaction). `before`
 *  is the survivor's tags as they were before this fold armed any: kept
 *  when no pending fold set it already. The entry's content is dropped
 *  where it is the survivor's own. Returns false when the cap was reached
 *  and the fold was not remembered. */
export function recordFold(db: Database, survivorId: string, entry: FoldEntry, before: TagBaseline): boolean {
  const m = readMemory(db, survivorId) ?? { entries: [] }
  m.before ??= before
  if (m.entries.length >= FOLDS_KEPT) {
    m.given_up = (m.given_up ?? 0) + 1
    const sess = sessionOf(entry.meta)
    m.given_up_folds = [...(m.given_up_folds ?? []), { at: entry.at, ...(entry.call_id !== undefined ? { call_id: entry.call_id } : {}), ...(sess !== NO_SESSION ? { session: sess } : {}), ...(entry.asked !== undefined ? { asked: entry.asked } : {}) }].slice(-FOLDS_KEPT)
    writeMemory(db, survivorId, m)
    return false
  }
  if (entry.content !== undefined && entry.content === survivorOf(db, survivorId)?.content) delete entry.content
  m.entries.push(entry)
  writeMemory(db, survivorId, m)
  return true
}

/** A fold into the survivor of a note of its own lane that no echo can
 *  correct, made while other folds wait: its asks are the lane's, so no
 *  settlement takes them off (D802). Nothing is kept where nothing waits. */
export function recordLaneAsk(db: Database, survivorId: string, asked: Tags): void {
  if (Object.keys(asked).length === 0) return
  const m = readMemory(db, survivorId)
  if (!m || (m.entries.length === 0 && !unnamedGivenUp(m))) return
  m.lane_asked = { ...m.lane_asked, ...asked }
  writeMemory(db, survivorId, m)
}

/** The working memory of one survivor, for a test or a reader of the
 *  store's own state; never part of the row. */
export function foldMemoryOf(db: Database, survivorId: string): Memory | null {
  return readMemory(db, survivorId)
}

/** A restored note as the store writes it: a new row in its own lane. */
export interface RestoredNote {
  treeId: number; content: string; meta: Record<string, unknown>; createdAt: number; source: string | null
  /** The row options the note asked for. */
  options?: RowOptions
  /** The pointer tags the note asked for: armed on its lane's row where
   *  that row already held the text (D391). */
  asked?: Tags
}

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
function judge(survivorId: string, s: Survivor, e: FoldEntry, m: Memory, ctx: FoldContext): boolean {
  if (entryLane(e) === laneKey(subagentLaneOf(s.meta))) {
    m.lane_asked = { ...m.lane_asked, ...e.asked }
    return false
  }
  const base = { ...(e.known?.meta ?? e.meta) }
  base[RESTORED_KEY] = { from: survivorId, at: ctx.now, ...(e.bytes_not_kept === true ? { bytes_not_kept: true } : {}) }
  const id = ctx.restore({
    treeId: s.treeId, content: e.content ?? s.content, meta: base, createdAt: e.at, source: e.source,
    ...(e.options !== undefined ? { options: e.options } : {}), ...(e.asked !== undefined ? { asked: e.asked } : {}),
  })
  if (id !== null) {
    const to = Array.isArray(s.meta[RESTORED_TO_KEY]) ? (s.meta[RESTORED_TO_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : []
    if (!to.includes(id)) s.meta[RESTORED_TO_KEY] = [...to, id]
  }
  return true
}

/** D802: the survivor's pointer tags against the baseline from before its
 *  first pending fold. A tag it had then stays; one gained since comes off
 *  unless its own lane asks for it: a fold kept as the lane's, a fold of
 *  the lane no echo could correct (`lane_asked`), or a fold still waiting
 *  (an entry, or one given up past the cap whose writer is not named).
 *  Returns whether the survivor's metadata changed. */
function reconcileTags(s: Survivor, m: Memory, waiting: FoldEntry[]): boolean {
  const before = m.before
  if (before === undefined) return false
  const stillAsked = (k: keyof Tags): boolean => asks(m.lane_asked, k) || waiting.some((o) => asks(o.asked, k))
    || (m.given_up_folds ?? []).some((g) => g.known === undefined && asks(g.asked, k))
  let changed = false
  if (!before.next_session && s.meta['next_session'] === true && !stillAsked('next_session')) { delete s.meta['next_session']; changed = true }
  if (before.status !== 'active' && s.meta['status'] === 'active' && !stillAsked('status_active')) {
    if (before.status === null) delete s.meta['status']
    else s.meta['status'] = before.status
    changed = true
  }
  // Retired since its first pending fold: the retirement's trace keeps
  // what the row was (writer-heal.ts retireMeta), the fold's tags among it,
  // so a later un-retire would arm them again; they come off the trace by
  // the same rule, and the `superseded` it took for an armed `active` goes
  // back to the status it had before.
  const prior = s.meta['_superseded_prior']
  if (typeof s.meta['superseded_by'] === 'string' && s.meta['superseded_by'] !== before.superseded_by
    && prior !== null && typeof prior === 'object' && !Array.isArray(prior)) {
    const p = prior as Record<string, unknown>
    if (!before.next_session && p['next_session'] === true && !stillAsked('next_session')) { delete p['next_session']; changed = true }
    if (before.status !== 'active' && p['status'] === 'active' && !stillAsked('status_active')) {
      delete p['status']
      if (s.meta['status'] === 'superseded') { if (before.status === null) delete s.meta['status']; else s.meta['status'] = before.status }
      changed = true
    }
  }
  return changed
}

function writeSurvivor(db: Database, id: string, s: Survivor): void {
  db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify(s.meta), id)
}

/** Land again a fold given up at the cap whose echo named its writer, when
 *  that writer is of another lane than the survivor's: its moment and
 *  writer are known, its tags are not, and the mark says so. */
function judgeGivenUp(survivorId: string, s: Survivor, g: GivenUp, m: Memory, ctx: FoldContext): boolean {
  if (g.known === undefined) return false
  if (laneKey(g.known.agent) === laneKey(subagentLaneOf(s.meta))) {
    m.lane_asked = { ...m.lane_asked, ...g.asked }
    return false
  }
  const meta = { ...g.known.meta, [RESTORED_KEY]: { from: survivorId, at: ctx.now, tags_lost: true } }
  const id = ctx.restore({ treeId: s.treeId, content: s.content, meta, createdAt: g.at, source: null })
  if (id === null) return false
  const to = Array.isArray(s.meta[RESTORED_TO_KEY]) ? (s.meta[RESTORED_TO_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : []
  if (!to.includes(id)) s.meta[RESTORED_TO_KEY] = [...to, id]
  return true
}

/** Settle what can be settled now, the survivor's lane being settled:
 *  every settled entry is judged, and every given-up fold its echo named;
 *  the others wait. */
function settleAll(db: Database, survivorId: string, s: Survivor, m: Memory, ctx: FoldContext, settledNow: (e: FoldEntry) => boolean): void {
  const waiting = m.entries.filter((e) => !settledNow(e))
  let changed = false
  for (const e of m.entries.filter(settledNow)) changed = judge(survivorId, s, e, m, ctx) || changed
  m.entries = waiting
  const named = (m.given_up_folds ?? []).filter((g) => g.known !== undefined)
  for (const g of named) changed = judgeGivenUp(survivorId, s, g, m, ctx) || changed
  if (named.length > 0) m.given_up_folds = (m.given_up_folds ?? []).filter((g) => g.known === undefined)
  changed = reconcileTags(s, m, waiting) || changed
  // The baseline and the lane's asks are kept while anything may still
  // settle: an entry, or a fold given up past the cap whose echo has not
  // named it.
  if (waiting.length === 0 && !unnamedGivenUp(m)) { delete m.lane_asked; delete m.before }
  if (changed) writeSurvivor(db, survivorId, s)
  writeMemory(db, survivorId, m)
}

export type EchoMatch = 'matched' | 'replay' | 'none'

/**
 * A dedup echo of a folded call: `exact` is the writer it names (the stamp
 * the echo heal gives a row of its own). Matched by matchEntry. Returns
 * 'matched', 'replay' (an echo whose call id was already settled here:
 * drained again, refused) or 'none'.
 */
export function settleFoldByItsEcho(db: Database, survivorId: string, echo: { sessionId: string; at: number; windowSecs: number; exact: Record<string, unknown>; callId?: string | null }, ctx: FoldContext): EchoMatch {
  const m = readMemory(db, survivorId)
  if (!m) return 'none'
  const id = typeof echo.callId === 'string' && echo.callId !== '' ? echo.callId : null
  if (id !== null && (m.settled_ids ?? []).includes(id)) return 'replay'
  const meta = (base: Record<string, unknown>): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...base, ...echo.exact }
    if (!echo.exact['_writer_agent_id']) delete out['_writer_agent_id']
    if (!echo.exact['_writer_run']) delete out['_writer_run']
    delete out['_writer_candidates']
    return out
  }
  const hit = matchEntry(m, echo)
  if (hit.kind === 'none') return 'none'
  if (id !== null) m.settled_ids = [...(m.settled_ids ?? []), id].slice(-SETTLED_IDS_KEPT)
  if (hit.kind === 'given') {
    const g = m.given_up_folds![hit.i]!
    g.known = { agent: subagentLaneOf(echo.exact), meta: meta({ _cc_session_id: g.session ?? echo.sessionId }) }
  } else {
    const e = m.entries[hit.i]!
    e.known = { agent: subagentLaneOf(echo.exact), meta: meta(e.meta) }
  }
  const s = survivorOf(db, survivorId)
  if (s && settled(s.meta)) settleAll(db, survivorId, s, m, ctx, entrySettled)
  else writeMemory(db, survivorId, m)
  return 'matched'
}

/**
 * Which remembered fold an echo is of (D837). An echo carrying the
 * client's call id matches only by that id: the entry carrying it, or the
 * fold given up at the cap carrying it, or nothing; it never falls back to
 * a moment. Only an echo with no id is matched by session and the nearest
 * moment within the window, among entries with no id; and not even then
 * where a fold given up past the cap is nearer the echo's moment than
 * every remembered one (the echo is that fold's, and an echo with no id
 * cannot land it).
 */
function matchEntry(m: Memory, echo: { sessionId: string; at: number; windowSecs: number; callId?: string | null }): { kind: 'entry' | 'given'; i: number } | { kind: 'none' } {
  const id = typeof echo.callId === 'string' && echo.callId !== '' ? echo.callId : null
  if (id !== null) {
    const exact = m.entries.findIndex((e) => e.known === undefined && e.call_id === id)
    if (exact !== -1) return { kind: 'entry', i: exact }
    const given = (m.given_up_folds ?? []).findIndex((g) => g.known === undefined && g.call_id === id)
    if (given !== -1) return { kind: 'given', i: given }
    return { kind: 'none' }
  }
  let best = -1
  for (let i = 0; i < m.entries.length; i++) {
    const e = m.entries[i]!
    if (e.known !== undefined || e.call_id !== undefined) continue
    const sess = sessionOf(e.meta)
    if (sess !== NO_SESSION && sess !== echo.sessionId) continue
    const d = Math.abs(echo.at - e.at)
    if (d > echo.windowSecs) continue
    if (best === -1 || d < Math.abs(echo.at - m.entries[best]!.at)) best = i
  }
  if (best === -1) return { kind: 'none' }
  const nearest = Math.abs(echo.at - m.entries[best]!.at)
  const givenUpNearer = (m.given_up_folds ?? []).some((g) => g.call_id === undefined && Math.abs(echo.at - g.at) < nearest)
  return givenUpNearer ? { kind: 'none' } : { kind: 'entry', i: best }
}

/** The survivor's own echo settled its lane: every remembered fold whose
 *  writer is settled is judged against it now; one whose own echo may
 *  still come waits for it. */
export function settleFoldsOfSurvivor(db: Database, survivorId: string, ctx: FoldContext): void {
  const m = readMemory(db, survivorId)
  if (!m || (m.entries.length === 0 && !(m.given_up_folds ?? []).some((g) => g.known !== undefined))) return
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
 * remembered fold whose readings can no longer change is judged as read:
 * the survivor settled or older than the window, the entry settled or
 * older than the window, and neither the survivor's session nor the
 * fold's holding an echo that may still be drained (`waiting`: the
 * sessions with captured rows not yet drained, or events held beside the
 * store, an outage's or the upgrade window's). The memory of a row that no
 * longer exists is dropped, and a memory with nothing left to judge is
 * cleared. Returns how many entries were judged.
 */
export function expireFoldMemories(db: Database, windowSecs: number, ctx: FoldContext, waiting: ReadonlySet<string> = new Set()): number {
  const keys = db.prepare('SELECT key FROM store_config WHERE key LIKE ?').all(`${FOLD_MEMORY_PREFIX}%`) as Array<{ key: string }>
  if (keys.length === 0) return 0
  const busy = new Set<string>(waiting)
  try {
    for (const r of db.prepare('SELECT DISTINCT session_id AS s FROM staging WHERE processed = 0 AND session_id IS NOT NULL').all() as Array<{ s: string }>) busy.add(r.s)
  } catch { /* no staging table: nothing waits there */ }
  let judged = 0
  for (const { key } of keys) {
    const id = key.slice(FOLD_MEMORY_PREFIX.length)
    const m = readMemory(db, id)
    const s = survivorOf(db, id)
    if (!m || !s) { db.prepare('DELETE FROM store_config WHERE key = ?').run(key); continue }
    if (busy.has(sessionOf(s.meta))) continue
    if (!(settled(s.meta) || ctx.now - s.createdAt > windowSecs)) continue
    const done = (e: FoldEntry): boolean => !busy.has(sessionOf(e.meta)) && (entrySettled(e) || ctx.now - e.at > windowSecs)
    judged += m.entries.filter(done).length
    settleAll(db, id, s, m, ctx, done)
    // Past the window the folds given up and the settled ids have no echo
    // left to wait for either.
    if (m.entries.length === 0) db.prepare('DELETE FROM store_config WHERE key = ?').run(key)
  }
  return judged
}
