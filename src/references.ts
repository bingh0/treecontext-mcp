/**
 * References and lanes (features/journal-orchestration.feature, rulings
 * D186 and D169).
 *
 * A reference follows git conventions: the new entry names the earlier one
 * by id in `metadata.refs` (one id or a list) and says in its own words
 * what it responds to. Nothing is copied and nothing is modified; the
 * store keeps the reverse index (`node_refs`, see
 * persistence/reference-index.ts), and every read surface shows an
 * entry's "referenced by" ONE hop deep: the newest referrer's id, writer,
 * age and first line, and the count of all of them. Walking further is a
 * deliberate fetch by id, so a trail the agent never asked for never
 * enters its context.
 *
 * The write side is D169's: any writer may append into any lane, but only
 * a lane's own writer retires that lane's pointers. A supersession of an
 * entry another writer owns is turned into a reference on the new entry
 * (FlatStore.insert), never a flag flip on the target.
 *
 * Reads take any handle with `prepare` — a FlatStore's wrapped database
 * and a hook's raw node:sqlite handle alike.
 */
import { decodeContent } from './persistence/content-codec.js'
import { sessionOf } from './dedup-identity.js'
import { HANDOFF_LANE_PREFIX } from './handoff.js'
import { MAIN_WRITER, WORKTREE_WRITER_PREFIX, isFencedKind } from './persistence/session-registry.js'
import { placementsOf } from './persistence/lane-scope.js'
import { printedName } from './packet-limit.js'

interface Prepared { get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] }
/** The one capability the reads need from a database handle. */
export interface ReadHandle { prepare(sql: string): Prepared }

/** The longest first line a referrer is shown with — the packet's clip. */
export const REFERRER_LINE_CHARS = 80

/** The lane key of rows that name no writer of their own: the main lane,
 *  whichever session of the main checkout wrote them (D167: the main
 *  session's self is the main checkout, not the process). */
export const MAIN_LANE = ''

/** The ids an entry's `refs` names: a string or the strings of an array. */
/** A writer-ish value that names something: an empty one names nothing
 *  and falls through to the next key, so `_writer: ""` cannot mask a
 *  claimed `agent_type`. */
function named(v: unknown): string | undefined {
  return v === undefined || v === null || String(v).trim() === '' ? undefined : String(v)
}

export function refIdsOf(meta: Record<string, unknown> | null | undefined): string[] {
  const v = meta?.['refs']
  if (typeof v === 'string' && v !== '') return [v]
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '')
  return []
}

/**
 * The writer an entry is SHOWN with: an imported entry by the importer's
 * mark, never the file's claim (D165); otherwise `_writer` — stamped by
 * the store (D190): by ingestion from a hook payload's agent fields, by
 * the server from the session registry for a tool-written row — then
 * `agent_type` (a claim an older or library-written row may carry), then
 * the session.
 */
export function writerOf(meta: Record<string, unknown> | null | undefined): string {
  const imported = meta?.['_handoff_file']
  if (imported !== undefined && imported !== null) return `imported from ${String(imported)}`
  // D376: an undetermined writer is shown as such, never by the session
  // id that would read like a writer, nor by a role it claims: the claim
  // stays in its metadata, for the reader.
  if (isUnknownWriter(meta)) return UNKNOWN_WRITER_LABEL
  return named(meta?.['_writer']) ?? named(meta?.['agent_type']) ?? named(meta?.['_cc_session_id'])
    ?? named(meta?.['session_id']) ?? 'unknown writer'
}

/** The lane key of a row written while more than one subagent of its
 *  session was live (D190's ambiguity): the store could not tell its
 *  writer, so it owns no lane's pointers and retires none — a
 *  supersession from it is recorded as a reference, never a flag flip. */
export const AMBIGUOUS_LANE = '\u0000ambiguous'

/** The lane key of the undetermined writers (D376): rows written through
 *  the tools while the store recorded writers, by a caller it could not
 *  place (`_writer_src` `unregistered`: no session, a session no hook
 *  registered, an ambiguous beacon). One lane for supersession, so an
 *  unplaced writer's chapter retires that lane's earlier ones and a placed
 *  lane's writer never retires one of them (nor they its); never folded
 *  into main and never any lane's own. Distinct from AMBIGUOUS_LANE, which
 *  retires nothing. A row with no stamp at all (written before the store
 *  recorded writers, or through the library without one) stays main's
 *  where the registry never held its session; where the registry places
 *  its session it is that checkout's, and where it holds the session but
 *  places it nowhere it is this lane too (D379, laneOfRow). */
export const UNKNOWN_LANE = '\u0000unknown'

/** How the undetermined writers' lane is named wherever it is shown. */
export const UNKNOWN_WRITER_LABEL = 'writer unknown'

/** The `_writer_src` of a tool-written row whose caller the store could
 *  not place (session-registry.ts resolveWriter). */
export const UNREGISTERED_SRC = 'unregistered'

/** Whether a row's writer is undetermined (its stamp says `unregistered`). */
export function isUnknownWriter(meta: Record<string, unknown> | null | undefined): boolean {
  return meta?.['_writer_src'] === UNREGISTERED_SRC
}

/** The record a retirement across the pre-stamp boundary leaves on the
 *  retired entry (D378): who (the writer as stamped, its stamp source and
 *  the retiring row's session), what (`by`, the retiring entry), when
 *  (`at`) and how (`pre-stamp`). The store's key, never a caller's. */
export const RETIRED_ACROSS_KEY = '_retired_across'
/** What the retiring entry retired across the boundary (D378), beside
 *  `_supersedes_referenced`. The store's key, never a caller's. */
export const SUPERSEDES_ACROSS_KEY = '_supersedes_across'
/** How a retirement across the pre-stamp boundary was made (D378). */
export const PRE_STAMP_HOW = 'pre-stamp'

/** A lane key as a reader is told it: the main lane `main`, the
 *  undetermined writers "writer unknown", any other lane by its key, whole
 *  and on one line (D1860). */
export function laneLabelOf(laneKey: string): string {
  if (laneKey === MAIN_LANE) return MAIN_WRITER
  if (laneKey === UNKNOWN_LANE) return UNKNOWN_WRITER_LABEL
  if (laneKey === AMBIGUOUS_LANE) return 'ambiguous writer'
  return printedName(laneKey)
}

/**
 * The lane an entry's writer owns, for D169's "only a lane's own writer
 * retires that lane's pointers": an imported entry's lane is its session
 * key, `handoff:<claimed session>` (D223); a row written while the store
 * could not tell its writer apart (`_writer_src` `ambiguous`) owns no
 * lane; a row whose caller could not be placed (`_writer_src`
 * `unregistered`) is the undetermined writers' lane (UNKNOWN_LANE), its
 * claimed `agent_type` notwithstanding; a row naming a writer (`_writer`, else `agent_type`) is that
 * writer's lane; a row naming none is the main lane. The session is NOT
 * part of the key: a new session of the main checkout is the same writer
 * as the last one, and its close-out retiring the previous session's
 * chapter is the resume-pointer lifecycle working, not a cross-lane edit.
 *
 * One main lane across the stamp (D228's reconciliation): a row the
 * server stamped `_writer` `main` (the main agent in the main checkout)
 * and an older row naming no writer at all are the same lane. A linked
 * worktree's main agent is `worktree:<name>`, its own lane (D167).
 *
 * `_writer` is the store's stamp on every row a registered session writes
 * through the tools, and on every row a subagent's hook captured; the
 * insert tool drops a caller's copy. `agent_type` stays a fallback for
 * rows the stamp never reached (library writes, unregistered sessions).
 *
 * This is the STAMP's lane alone. A reader that lists, counts or retires
 * pointers reads laneOfRow, which places the session's own agent's rows
 * by the registry first (D379).
 */
export function laneWriterOf(meta: Record<string, unknown> | null | undefined): string {
  const session = sessionOf(meta ?? null)
  if (session.startsWith(HANDOFF_LANE_PREFIX)) return session
  if (meta?.['_writer_src'] === 'ambiguous') return AMBIGUOUS_LANE
  if (isUnknownWriter(meta)) return UNKNOWN_LANE
  const writer = named(meta?.['_writer']) ?? named(meta?.['agent_type'])
  return writer === undefined || writer === MAIN_WRITER ? MAIN_LANE : writer
}

/**
 * Whether a row is its session's own agent's, the row a checkout's lane
 * owns by its session (D379), read as laneRowsSql's trail reads it: not
 * imported, not stamped `ambiguous` or `unregistered`, no helper's agent
 * id (`_writer_agent_id`: a subagent's, a worker's, the client's own
 * internal agent's), and a writer that is a checkout's (`main`,
 * `worktree:<name>`) or none at all, no role claimed as `agent_type`
 * either (D243: such a row is the role's).
 */
export function isSessionOwnRow(meta: Record<string, unknown> | null | undefined): boolean {
  if (sessionOf(meta ?? null).startsWith(HANDOFF_LANE_PREFIX)) return false
  const src = meta?.['_writer_src']
  if (src === 'ambiguous' || src === UNREGISTERED_SRC) return false
  if (named(meta?.['_writer_agent_id']) !== undefined) return false
  const writer = named(meta?.['_writer'])
  if (writer !== undefined) return writer === MAIN_WRITER || writer.startsWith(WORKTREE_WRITER_PREFIX)
  return named(meta?.['agent_type']) === undefined
}

/**
 * The lane every reader reads a row in (D379, amending D376): the one
 * rule for status, the fresh start's self lines and its other-lanes line,
 * supersession's own and foreign test, the echo heal, the referrer shown
 * and the search's own-chapter seat, with the cuts the search's scope and
 * the writer trail use (lane-scope.ts laneRowsSql). `placement` is the
 * session's, from lane-scope.ts placementsOf (read once per call): a
 * placed lane, null for a session the registry holds but places in no
 * checkout, undefined for a session it never held.
 *
 * A row of its session's own agent (isSessionOwnRow) whose session the
 * registry places is that checkout's lane, `main` (MAIN_LANE) or
 * `worktree:<name>`, its stamp or the lack of one notwithstanding: a
 * chapter a program wrote through the library in a worktree's session is
 * the worktree's. A row naming no writer at all, no stamp and no role,
 * whose session the registry holds but places nowhere (a ticket-door
 * worker's, a session whose self never registered while a subagent's
 * did) is writer unknown (R7): written while writers were recorded, its
 * writer not identified, never main's. Every other row's lane is its
 * writer stamp, exactly as laneWriterOf reads it: an unstamped row whose
 * session the registry never held stays main's (D243, R7a), `unregistered`
 * is writer unknown, `ambiguous` owns no lane, a helper's row is its
 * role's, an import is its handoff lane. Nothing is written: the lane is
 * read.
 */
export function laneOfRow(meta: Record<string, unknown> | null | undefined, placement: string | null | undefined): string {
  if (placement && isSessionOwnRow(meta)) return placement === MAIN_WRITER ? MAIN_LANE : placement
  const lane = laneWriterOf(meta)
  if (placement === null && lane === MAIN_LANE && named(meta?.['_writer']) === undefined) return UNKNOWN_LANE
  return lane
}

/** How many other lanes a status panel or a fresh start's packet names
 *  (D372, D373): the rest are counted, never listed, so a store of a
 *  thousand worktrees costs the same line as one of four. */
export const OTHER_LANES_NAMED = 3

/** One lane holding live pointers, as status and the packet say it: its
 *  name, how many live pointers it holds, and the kind and moment of the
 *  newest. Never a pointer's text or id (D373). */
export interface LaneSummary {
  /** The lane key (laneWriterOf). */
  laneKey: string
  /** The lane as a reader is told it (laneLabelOf). */
  lane: string
  pointers: number
  newestKind: 'chapter' | 'bookmark'
  /** The newest pointer as status labels it (`pointerLabel`, D1788). */
  newestLabel: string
  newestAt: number
}

/** The lanes a set of live pointers belongs to, the most recently active
 *  first (by each lane's newest pointer). */
export function summarizeLanes(
  pointers: ReadonlyArray<{ laneKey: string; kind: 'chapter' | 'bookmark'; label?: string; createdAt: number }>,
): LaneSummary[] {
  const by = new Map<string, LaneSummary>()
  for (const p of pointers) {
    const label = p.label ?? pointerKindWords(p.kind)
    const s = by.get(p.laneKey)
    if (!s) { by.set(p.laneKey, { laneKey: p.laneKey, lane: laneLabelOf(p.laneKey), pointers: 1, newestKind: p.kind, newestLabel: label, newestAt: p.createdAt }); continue }
    s.pointers += 1
    if (p.createdAt > s.newestAt) { s.newestAt = p.createdAt; s.newestKind = p.kind; s.newestLabel = label }
  }
  return [...by.values()].sort((a, b) => b.newestAt - a.newestAt || a.lane.localeCompare(b.lane))
}

/** How many characters of the writer's own kind word a label carries. */
export const POINTER_KIND_WORD_CHARS = 32

/** A live pointer as its readers name it (D1788): status's `kind`, the kind
 *  words of status's block of other lanes, and the opening line of the packet
 *  after a /clear. "bookmark"; "chapter summary" for the kind "chapter" or no
 *  kind; else "resume pointer (<the writer's word>)". A label only: what is
 *  listed, seated or handed off reads the two-valued checkpoint kind. The word
 *  is the writer's, or an import's sender's, so its control, format and line
 *  characters are removed (it is printed on one line of the packet) and it is
 *  cut to 32 code points, the blanks at its ends removed first. A kind that
 *  is no text, or empty once cleaned, is no kind (D1789). */
export function pointerLabel(meta: Record<string, unknown> | null | undefined): string {
  const kind = meta?.['kind']
  if (kind === 'bookmark') return 'bookmark'
  const word = typeof kind === 'string' ? kind.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim() : ''
  if (word === '' || word === 'chapter') return 'chapter summary'
  return `resume pointer (${[...word].slice(0, POINTER_KIND_WORD_CHARS).join('')})`
}

/** A kind of pointer in the two-valued words (D158): the fresh start's line
 *  of other lanes. */
export function pointerKindWords(kind: 'chapter' | 'bookmark'): string {
  return kind === 'bookmark' ? 'bookmark' : 'chapter summary'
}

/** One referrer as every read surface shows it. */
export interface Referrer {
  nodeId: string
  writer: string
  /** The age at the moment of the read, as the packet says it. */
  age: string
  /** The referrer's first line, clipped to REFERRER_LINE_CHARS. */
  firstLine: string
}

/** "referenced by", one hop deep: how many entries refer to this one, and
 *  the one shown — the newest from ANOTHER lane when there is one (the
 *  cross-lane pointer D169 and D187 exist to surface must not be masked by
 *  the owner's own notes), else the newest. Absent (null) when nothing
 *  refers to the entry. */
export interface ReferencedBy {
  count: number
  newest: Referrer
}

export function plural(n: number, unit: string, many = `${unit}s`): string {
  return `${n} ${n === 1 ? unit : many}`
}

/** An age from two universal timestamps (D184), in the coarsest unit that
 *  still says something: minutes under two hours, hours under two days. */
export function ageText(fromSec: number, nowSec: number): string {
  const min = Math.max(0, Math.floor((nowSec - fromSec) / 60))
  if (min < 120) return plural(min, 'minute')
  const h = Math.floor(min / 60)
  if (h < 48) return plural(h, 'hour')
  return plural(Math.floor(h / 24), 'day')
}

/** An entry's moment as a line of the packet reads it (D1863): a file may
 *  date an entry past the largest integer SQLite can hand to JavaScript,
 *  and the read then throws, which cost the whole packet. */
export const CREATED_AT_READ = 'CAST(created_at AS REAL) AS created_at'

/** An entry's first line as a line of the packet, or of any other reader,
 *  quotes it (D1861): up to the first line end Unicode names, so what is
 *  quoted stays on the one line. Nothing else in the text is changed: a
 *  developer's turn keeps the joiners of its emoji. */
export function firstLineOf(text: string): string {
  const nl = text.search(/[\n\v\f\r\u0085\u2028\u2029]/)
  return (nl === -1 ? text : text.slice(0, nl)).trim()
}

export function clipText(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function hasRefIndex(db: ReadHandle): boolean {
  try {
    return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'node_refs'").get() !== undefined
  } catch {
    return false
  }
}

/** D1615: what stands for a fenced referrer's first line. */
export const FENCED_REFERRER_LINE = '(an entry Claude Code wrote by itself; not quoted)'

/**
 * The entries that name `nodeId` in their refs, one hop deep, read from
 * the reverse index: the count, and one referrer's id, writer, age and
 * first line — never its full content, and never what refers to IT.
 * Referrers are read inside the entry's own namespace (its tree): a
 * namespace is the process boundary (D196), and another namespace's text
 * never leaks into this one's read. A store the reverse index has not
 * reached yet (opened by a hook before any migrating open) has no
 * references to show.
 */
export function referencedBy(db: ReadHandle, nodeId: string, nowSec: number = Date.now() / 1000): ReferencedBy | null {
  if (!hasRefIndex(db)) return null
  const target = db.prepare('SELECT tree_id, metadata_json, session_key FROM nodes WHERE node_id = ?').get(nodeId) as
    | { tree_id: number; metadata_json: string | null; session_key: string | null }
    | undefined
  if (!target) return null
  const rows = db.prepare(
    `SELECT n.node_id, CAST(n.created_at AS REAL) AS created_at, n.metadata_json, n.session_key FROM node_refs r JOIN nodes n ON n.node_id = r.node_id
      WHERE r.ref_id = ? AND n.tree_id = ? ORDER BY n.created_at DESC, n.rowid DESC`,
  ).all(nodeId, target.tree_id) as Array<{ node_id: string; created_at: number; metadata_json: string | null; session_key: string | null }>
  if (rows.length === 0) return null
  // D379: "another lane" as every reader reads it, the registry placing
  // the session's own agent's rows, read once for the target and its
  // referrers.
  const placed = placementsOf(db, [target.session_key, ...rows.map((r) => r.session_key)])
  const lane = laneOfRow(parseMetaSafe(target.metadata_json), placed.get(target.session_key ?? ''))
  const all = rows.map((r) => ({ ...r, meta: parseMetaSafe(r.metadata_json) }))
  // D1615: a fenced referrer (a side call) is counted, never quoted: its
  // first line would ride on every hit and every by-id export of the entry
  // it names (attack F7). The newest quoted is an unfenced one; where every
  // referrer is fenced, the newest is named with no line of its text.
  const parsed = all.filter((r) => !isFencedKind(r.meta?.['kind']))
  const pool = parsed.length > 0 ? parsed : all
  const top = pool.find((r) => laneOfRow(r.meta, placed.get(r.session_key ?? '')) !== lane) ?? pool[0]!
  const quoted = parsed.length > 0
  const content = quoted ? (db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(top.node_id) as { content: unknown }).content : null
  return {
    count: rows.length,
    newest: {
      nodeId: top.node_id,
      writer: writerOf(top.meta),
      age: ageText(top.created_at, nowSec),
      firstLine: quoted ? clipText(firstLineOf(decodeContent(content as string | Buffer | null)), REFERRER_LINE_CHARS) : FENCED_REFERRER_LINE,
    },
  }
}

/** The writer an entry is named by where a session id must never stand
 *  for one (D1830: the line of the packet that names the entry which
 *  replaced a session's pointer): `writerOf` without its last resort, the
 *  session the row is keyed to. */
export function writerNamedOf(meta: Record<string, unknown> | null | undefined): string {
  const imported = meta?.['_handoff_file']
  if (imported !== undefined && imported !== null) return `imported from ${String(imported)}`
  if (isUnknownWriter(meta)) return UNKNOWN_WRITER_LABEL
  return named(meta?.['_writer']) ?? named(meta?.['agent_type']) ?? 'unknown writer'
}

/** Whether a row carries the flags of a live resume pointer. */
const isLivePointer = (m: Record<string, unknown>): boolean => m['next_session'] === true || m['status'] === 'active'

/** One retirement a row carries: the entry that made it, and the moment it
 *  was made (NaN where the record holds none). */
export interface Retirement { id: string; at: number }

/** The retirements a row carries since it was last a live pointer, newest
 *  first, and whether it was one at all: `superseded_by`, then the earlier
 *  ones `retireMeta` (writer-heal.ts) keeps under `_superseded_prior`, one
 *  level each, back to the record that holds a live pointer's flags. A
 *  retirement before that record is not the row's any more: a write armed
 *  the pointer again after it (flat-store.ts mergePointerFlags), so a live
 *  pointer carries none. A row with no such record was no pointer as far as
 *  the store can tell. */
export function retirementsOf(meta: Record<string, unknown>): { by: Retirement[]; wasPointer: boolean } {
  const by: Retirement[] = []
  let record: unknown = { ...meta, prior: meta['_superseded_prior'] }
  while (record !== null && typeof record === 'object') {
    const r = record as Record<string, unknown>
    if (isLivePointer(r)) return { by, wasPointer: true }
    if (typeof r['superseded_by'] !== 'string') break
    by.push({ id: r['superseded_by'], at: typeof r['superseded_at'] === 'number' ? r['superseded_at'] : NaN })
    record = r['prior']
  }
  return { by, wasPointer: false }
}

/** An entry named on a line of the packet: a referrer's fields, and its
 *  label where it is a pointer or was one. */
export interface EntryNamed extends Referrer {
  /** `pointerLabel` of a pointer, live or since retired; null for a note
   *  that never was one, and for a fenced entry. */
  label: string | null
}

/** One entry named as a referrer is (D1830): its id, writer, age and first
 *  line, clipped the same way, a fenced entry (D1615) never quoted; the
 *  writer by `writerNamedOf`, never a session id; and a pointer's label
 *  (D1788). Null for an id the store does not hold. */
export function entryNamed(db: ReadHandle, nodeId: string, nowSec: number = Date.now() / 1000): EntryNamed | null {
  const row = db.prepare(`SELECT ${CREATED_AT_READ}, metadata_json, content FROM nodes WHERE node_id = ?`).get(nodeId) as
    | { created_at: number; metadata_json: string | null; content: unknown }
    | undefined
  if (!row) return null
  const meta = parseMetaSafe(row.metadata_json) ?? {}
  const fenced = isFencedKind(meta['kind'])
  return {
    nodeId,
    writer: writerNamedOf(meta),
    age: ageText(row.created_at, nowSec),
    label: !fenced && retirementsOf(meta).wasPointer ? pointerLabel(meta) : null,
    firstLine: fenced ? FENCED_REFERRER_LINE : clipText(firstLineOf(decodeContent(row.content as string | Buffer | null)), REFERRER_LINE_CHARS),
  }
}

function parseMetaSafe(json: string | null): Record<string, unknown> | null {
  try { return JSON.parse(json ?? 'null') as Record<string, unknown> | null } catch { return null }
}
