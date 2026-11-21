/**
 * The folds a note's row absorbed while its lane was not yet settled
 * (D802, the owner's test: "reliably record the full journal regardless of
 * how the subagents were created, with enough data to keep lanes straight").
 *
 * A note folds only into a row of its own lane whose writer is known
 * (flat-store.ts noteFoldOf). Two readings can still be wrong when the
 * fold is made, each needing a stamp the registry got wrong:
 *  - the survivor's own stamp (`self`, say: the session's own agent) is one
 *    its call's echo may still correct, and the echo names a subagent: the
 *    row moves to the subagent's lane, and the notes folded into it on the
 *    strength of the first reading would be left in no lane of theirs;
 *  - the incoming note's stamp is a guess (`provisional`: the one subagent
 *    live, the main agent silent since it started) that names the
 *    survivor's lane, and its own echo names another writer.
 * So, while either reading is unconfirmed, the survivor remembers the fold
 * on its own metadata (`_folds_unconfirmed`, no table): when it was made,
 * the incoming note's metadata as the store read it (its writer and stamp,
 * its session, its tags), its source label, and the pointer tags the fold
 * armed on the survivor. Each entry is settled by an echo:
 *  - the folded call's own echo (a dedup echo naming the survivor) names
 *    the fold's writer exactly; where the survivor's lane is settled and
 *    differs, the note is landed again as its own row in the writer's lane
 *    (`restore`); where it is not settled yet, the exact writer is kept on
 *    the entry for the survivor's own echo to judge;
 *  - the survivor's own echo settles its lane; every entry whose writer is
 *    known (exactly, or as read when nothing about it was a guess) and
 *    whose lane differs is landed again; entries of the survivor's lane are
 *    dropped; a guessed entry naming the survivor's lane waits for its own
 *    echo.
 * A note landed again is a new row with a fresh id, the survivor's text,
 * the fold's metadata, the moment the fold was made, and
 * `_restored_after_fold: { from: <survivor id>, at }`; the pointer tags
 * the fold armed on the survivor are taken off it. The caller of the
 * folded insert was told `deduplicated` with the survivor's id: reading
 * that id gives the survivor, now in its true lane, and the note the
 * caller wrote is the restored row that names it.
 */
import type { Database } from './database.js'
import { decodeContent } from './content-codec.js'
import { subagentLaneOf, sessionOf, NO_SESSION } from '../dedup-identity.js'

export const FOLDS_KEY = '_folds_unconfirmed'
export const RESTORED_KEY = '_restored_after_fold'

/** At most this many unsettled folds are remembered on one row; past it the
 *  oldest are dropped (an echo that never came). */
export const FOLDS_KEPT = 32

/** The stamps a call's echo may still correct (D240; the tools door's
 *  readings that are not the worker's own lane). */
const UNSETTLED_SRC: ReadonlySet<string> = new Set(['self', 'provisional', 'concurrent', 'ambiguous', 'unregistered'])

export interface FoldEntry {
  at: number
  source: string | null
  meta: Record<string, unknown>
  /** What the fold armed on the survivor: the pointer tag, and the status
   *  the survivor had before `active` was armed (null: none). */
  armed?: { next_session?: true; status_was?: string | null }
  /** The writer the folded call's own echo named, once it came. */
  known?: { agent: string | null; meta: Record<string, unknown> }
}

/** Whether a fold into a row stamped `survivor` of a note stamped
 *  `incoming` is one an echo may still prove wrong. */
export function foldIsUnsettled(survivor: Record<string, unknown> | null, incoming: Record<string, unknown> | null): boolean {
  const s = survivor?.['_writer_src']
  const i = incoming?.['_writer_src']
  return (typeof s === 'string' && UNSETTLED_SRC.has(s)) || i === 'provisional' || i === 'concurrent' || i === 'ambiguous'
}

const laneKey = (agent: string | null): string => agent ?? '\0session-own'

const parse = (raw: string | null): Record<string, unknown> | null => {
  if (!raw) return null
  try { const v = JSON.parse(raw) as unknown; return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null } catch { return null }
}

const entriesOf = (meta: Record<string, unknown> | null): FoldEntry[] =>
  Array.isArray(meta?.[FOLDS_KEY]) ? (meta![FOLDS_KEY] as FoldEntry[]).filter((e) => e !== null && typeof e === 'object' && typeof e.at === 'number') : []

/** Remember one fold on the survivor (called inside the insert's write
 *  transaction, after the pointer tags were merged). */
export function recordFold(db: Database, survivorId: string, entry: FoldEntry): void {
  const r = db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(survivorId) as { metadata_json: string | null } | undefined
  if (!r) return
  const meta = parse(r.metadata_json) ?? {}
  const kept = [...entriesOf(meta), entry].slice(-FOLDS_KEPT)
  meta[FOLDS_KEY] = kept
  db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify(meta), survivorId)
}

/** A restored note as the store writes it: a new row in its own lane. */
export interface RestoredNote { treeId: number; content: string; meta: Record<string, unknown>; createdAt: number; source: string | null }

export interface FoldContext {
  /** Lands a note again as its own row; returns whether a row landed. */
  restore: (note: RestoredNote) => boolean
  now: number
}

interface Survivor { treeId: number; content: string; meta: Record<string, unknown> }

function survivorOf(db: Database, id: string): Survivor | null {
  const r = db.prepare('SELECT tree_id, content, metadata_json FROM nodes WHERE node_id = ?').get(id) as { tree_id: number; content: string | Uint8Array | null; metadata_json: string | null } | undefined
  if (!r) return null
  let content: string
  try { content = decodeContent(r.content as never) } catch { return null }
  return { treeId: r.tree_id, content, meta: parse(r.metadata_json) ?? {} }
}

/** The survivor's lane is settled: its own stamp is not one an echo may
 *  still correct. */
const settled = (meta: Record<string, unknown>): boolean => {
  const s = meta['_writer_src']
  return !(typeof s === 'string' && UNSETTLED_SRC.has(s))
}

/** Land one entry again, taking off the survivor what it armed. */
function landAgain(survivorId: string, s: Survivor, e: FoldEntry, ctx: FoldContext): void {
  const base = { ...(e.known?.meta ?? e.meta) }
  delete base[FOLDS_KEY]
  base[RESTORED_KEY] = { from: survivorId, at: ctx.now }
  ctx.restore({ treeId: s.treeId, content: s.content, meta: base, createdAt: e.at, source: e.source })
  if (e.armed?.next_session === true) delete s.meta['next_session']
  if (e.armed !== undefined && 'status_was' in e.armed) {
    if (e.armed.status_was === null || e.armed.status_was === undefined) delete s.meta['status']
    else s.meta['status'] = e.armed.status_was
  }
}

function write(db: Database, id: string, s: Survivor, entries: FoldEntry[]): void {
  if (entries.length > 0) s.meta[FOLDS_KEY] = entries
  else delete s.meta[FOLDS_KEY]
  db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify(s.meta), id)
}

/**
 * A dedup echo of a folded call: `exact` is the writer it names (the
 * stamp the echo heal would give a row of its own). Matched to the
 * remembered fold of the same session nearest the echo's moment within
 * `windowSecs`. Returns whether a remembered fold was matched.
 */
export function settleFoldByItsEcho(db: Database, survivorId: string, echo: { sessionId: string; at: number; windowSecs: number; exact: Record<string, unknown> }, ctx: FoldContext): boolean {
  const s = survivorOf(db, survivorId)
  if (!s) return false
  const entries = entriesOf(s.meta)
  let best = -1
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!
    if (e.known !== undefined) continue
    const sess = sessionOf(e.meta)
    if (sess !== NO_SESSION && sess !== echo.sessionId) continue
    const d = Math.abs(echo.at - e.at)
    if (d > echo.windowSecs) continue
    if (best === -1 || d < Math.abs(echo.at - entries[best]!.at)) best = i
  }
  if (best === -1) return false
  const e = entries[best]!
  const agent = subagentLaneOf(echo.exact)
  e.known = { agent, meta: { ...e.meta, ...echo.exact } }
  if (!echo.exact['_writer_agent_id']) delete e.known.meta['_writer_agent_id']
  delete e.known.meta['_writer_candidates']
  if (settled(s.meta)) {
    if (laneKey(agent) !== laneKey(subagentLaneOf(s.meta))) landAgain(survivorId, s, e, ctx)
    entries.splice(best, 1)
  }
  write(db, survivorId, s, entries)
  return true
}

/** The survivor's own echo settled its lane: every remembered fold whose
 *  writer is known is judged against it now. */
export function settleFoldsOfSurvivor(db: Database, survivorId: string, ctx: FoldContext): void {
  const s = survivorOf(db, survivorId)
  if (!s) return
  const entries = entriesOf(s.meta)
  if (entries.length === 0) return
  const lane = laneKey(subagentLaneOf(s.meta))
  const left: FoldEntry[] = []
  for (const e of entries) {
    const src = e.meta['_writer_src']
    const guessed = e.known === undefined && (src === 'provisional' || src === 'concurrent' || src === 'ambiguous')
    const agent = e.known !== undefined ? e.known.agent : subagentLaneOf(e.meta)
    if (laneKey(agent) === lane) { if (guessed) left.push(e); continue }
    landAgain(survivorId, s, e, ctx)
  }
  write(db, survivorId, s, left)
}
