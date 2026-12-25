/**
 * Checkpoints: the two kinds, the interval that asks for a bookmark, and
 * the packet a /clear hands the agent (features/journal-reorientation.feature,
 * rulings D156-D163, D166, D183, D187, D198, D206, D207).
 *
 * Two kinds, one mechanism. A CHAPTER SUMMARY is a curated entry carrying
 * `next_session = true` — the resume pointer the journal has always had. A
 * BOOKMARK is the same with `kind = "bookmark"`, written by the agent when
 * the Stop hook asks for one. Everything here reads the store through a raw
 * raw node:sqlite handle, because the hooks that call it hold exactly that:
 * no FlatStore, no migrations, nothing a short-lived hook process cannot
 * afford. Content may be zstd-encoded and is always decoded through the
 * production codec.
 *
 * Nothing in this module decides on the agent's behalf (D187: the packet
 * discloses rather than decides): every count it knows is stated.
 */
import type { SqlHandle as DatabaseType } from './persistence/node-sqlite.js'
import { decodeContent } from './persistence/content-codec.js'
import { referencedBy, entryNamed, retirementsOf, ageText, plural, firstLineOf as firstLine, CREATED_AT_READ, laneOfRow, summarizeLanes, pointerLabel, MAIN_LANE, OTHER_LANES_NAMED, type LaneSummary, type Retirement } from './references.js'
import { MAIN_WRITER, placeInWords, sessionChainWith, clientFenceSql, FENCED_KINDS } from './persistence/session-registry.js'
import { packetRoom, printedId, printedName } from './packet-limit.js'
import { peerMessageShownOf, PEER_MESSAGES_HEADING } from './door-tools.js'
import { placementsOf } from './persistence/lane-scope.js'
import { replaying } from './hooks/replay-context.js'
import { PRE_TOOL_USE_MARK, AGY_CALL_MARK, UNRESOLVED_CALL_MARKS, CLIENT_ENVELOPE_KIND, PEER_MESSAGE_KIND, resolvedCallEntrySql, developerTurnSql, turnOpenerSql, turnBoundarySql } from './persistence/capture-marks.js'

export { ageText, plural }

// ── Kinds ──────────────────────────────────────────────────────────

export type CheckpointKind = 'chapter' | 'bookmark'

/** The metadata value that marks a bookmark. A chapter summary carries no
 *  kind (or any other value): it is today's resume pointer, unchanged. */
export const BOOKMARK_KIND = 'bookmark'

export function checkpointKindOf(meta: Record<string, unknown> | null | undefined): CheckpointKind {
  return meta?.['kind'] === BOOKMARK_KIND ? 'bookmark' : 'chapter'
}

/** A search hit's checkpoint kind, for the chapter-over-bookmark placement
 *  of search (D183, D275), or null for a row the placement leaves where
 *  fusion put it. A curated row only (never an auto-capture): a bookmark
 *  is one whose `kind` is `bookmark`, live or superseded; a chapter
 *  summary is a LIVE resume pointer that is not a bookmark (D158:
 *  `next_session`, or `status: active`). A superseded chapter is not
 *  lifted (D275 as clarified): it ranks as fusion left it. */
export function searchCheckpointKindOf(
  meta: Record<string, unknown> | null | undefined,
  sourceLabel: string | null | undefined,
): CheckpointKind | null {
  if (!meta || sourceLabel === 'auto-capture') return null
  if (checkpointKindOf(meta) === 'bookmark') return 'bookmark'
  return meta['next_session'] === true || meta['status'] === 'active' ? 'chapter' : null
}

/** The chapter-over-bookmark placement (D275, amending D262): over an
 *  ordered candidate list. It reaches as far as the candidate pool the
 *  query fetched and no further: max(4 × top_k, 50) rows for an
 *  unfiltered search (more under adaptive), max(5 × top_k, 200) when a
 *  residue metadata key, a namespace exclusion or a media filter sifts the
 *  pool, so the same words can place a deep chapter differently by the
 *  filter's shape. Over that list, each chapter summary that some bookmark
 *  precedes is moved to just above the first bookmark that precedes it;
 *  everything else keeps its relative order (a stable pass: bookmarks and
 *  the rows between shift down by one). Returns a new array; scores are
 *  untouched, only order changes. */
export function placeChaptersAboveBookmarks<T>(items: readonly T[], kindOf: (item: T) => CheckpointKind | null): T[] {
  const out: T[] = []
  let firstBookmark = -1
  for (const item of items) {
    const kind = kindOf(item)
    if (kind === 'chapter' && firstBookmark >= 0) {
      out.splice(firstBookmark, 0, item)
      firstBookmark++
      continue
    }
    if (kind === 'bookmark' && firstBookmark < 0) firstBookmark = out.length
    out.push(item)
  }
  return out
}

/** A checkpoint kind in words: the packet's later lines and the stop hook's
 *  request. Status, the packet's opening line and a fresh start's own lines
 *  print `pointerLabel`. */
export function checkpointKindLabel(kind: CheckpointKind): string {
  return kind === 'bookmark' ? 'bookmark' : 'chapter summary'
}

// ── The interval (D156, D157, D163, D207) ──────────────────────────

/** Where the interval lives: a row of the store's own `store_config`
 *  table, so the setting is per store and the Stop hook reads it on the
 *  connection it already holds. */
export const CHECKPOINT_INTERVAL_KEY = 'checkpoint_interval'

/** `null` on a component means that component never trips. Both null is off. */
export interface CheckpointInterval {
  rounds: number | null
  minutes: number | null
}

/** D157: 20 rounds or 45 minutes, whichever comes first. */
export const DEFAULT_CHECKPOINT_INTERVAL: CheckpointInterval = { rounds: 20, minutes: 45 }

/** The sprint D157's arithmetic was done for: about 300 rounds in a day.
 *  An interval no component of which can trip inside one is honored and
 *  said to be effectively off (D163). */
const SPRINT_ROUNDS = 300
const SPRINT_MINUTES = 24 * 60

const UNIT_MINUTES: Array<[RegExp, number]> = [
  [/^(?:m|mins?|minutes?)$/, 1],
  [/^(?:h|hrs?|hours?)$/, 60],
  [/^(?:d|days?)$/, 24 * 60],
  [/^(?:w|wks?|weeks?)$/, 7 * 24 * 60],
]

/**
 * Parse an interval as a developer would say it: "20 rounds", "45 minutes",
 * "20 rounds or 45 minutes", "1000 rounds and 1 week", "off". "or" and
 * "and" both join limits, and whichever is reached first trips (D207). A
 * zero component is that component switched off; no value is refused
 * (D163). Returns null only for text that names no interval at all.
 */
export function parseCheckpointInterval(text: string): CheckpointInterval | null {
  const t = text.trim().toLowerCase()
  if (t === '') return null
  if (t === 'off' || t === 'none' || t === 'never' || t === 'disabled') return { rounds: null, minutes: null }
  const parts = t.split(/\s*(?:,|\+|\bor\b|\band\b|\bwhichever(?:\s+comes)?\s+first\b)\s*/).filter((p) => p !== '')
  if (parts.length === 0) return null
  let rounds: number | null | undefined
  let minutes: number | null | undefined
  for (const part of parts) {
    const m = /^(\d+(?:\.\d+)?)\s*([a-z]+)$/.exec(part)
    if (!m) return null
    const n = Number(m[1])
    const unit = m[2]!
    if (/^(?:rounds?|turns?|stops?)$/.test(unit)) {
      rounds = n > 0 ? Math.ceil(n) : null
      continue
    }
    const scale = UNIT_MINUTES.find(([re]) => re.test(unit))?.[1]
    if (scale === undefined) return null
    minutes = n > 0 ? n * scale : null
  }
  return { rounds: rounds ?? null, minutes: minutes ?? null }
}

function minutesPhrase(minutes: number): string {
  const week = 7 * 24 * 60
  if (minutes % week === 0) return plural(minutes / week, 'week')
  if (minutes % (24 * 60) === 0) return plural(minutes / (24 * 60), 'day')
  if (minutes % 60 === 0 && minutes >= 120) return plural(minutes / 60, 'hour')
  return plural(minutes, 'minute')
}

/** The interval echoed back as it will behave (D163). */
export function describeCheckpointInterval(i: CheckpointInterval): string {
  if (i.rounds === null && i.minutes === null) return 'off'
  if (i.rounds === 1) return 'a bookmark at every stop'
  if ((i.rounds === null || i.rounds > SPRINT_ROUNDS) && (i.minutes === null || i.minutes > SPRINT_MINUTES)) {
    return 'honored, which is effectively off'
  }
  const limits: string[] = []
  if (i.rounds !== null) limits.push(plural(i.rounds, 'round'))
  if (i.minutes !== null) limits.push(minutesPhrase(i.minutes))
  return `a bookmark when the newest checkpoint is ${limits.join(' or ')} old${limits.length > 1 ? ', whichever comes first' : ''}`
}

/** The store's interval, or the default when none was ever set (or the row
 *  is unreadable — a broken setting must not switch bookmarks off). */
export function readCheckpointInterval(db: DatabaseType): CheckpointInterval {
  try {
    const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(CHECKPOINT_INTERVAL_KEY) as
      | { value: string }
      | undefined
    if (!row) return DEFAULT_CHECKPOINT_INTERVAL
    const v = JSON.parse(row.value) as Record<string, unknown>
    const comp = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null)
    return { rounds: comp(v['rounds']), minutes: comp(v['minutes']) }
  } catch {
    return DEFAULT_CHECKPOINT_INTERVAL
  }
}

export function writeCheckpointInterval(db: DatabaseType, interval: CheckpointInterval, said: string): void {
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(
    CHECKPOINT_INTERVAL_KEY,
    JSON.stringify({ rounds: interval.rounds, minutes: interval.minutes, said }),
  )
}

// ── The session chain (D216) ───────────────────────────────────────
//
// A /clear mints a NEW Claude Code session id. What the developer thinks
// of as "this session" is therefore a chain: the id after the latest
// clear, the one before it, and so on back to the session's start. The
// session-start hook learns each link from the pid beacon (which still
// names the predecessor when the clear's SessionStart fires) and records
// it here, in the store, so every reader — the packet, the Stop hook,
// the bookmark supersession — walks the same chain.

// The link key and the walk live in the registry's leaf module, so the
// writer stamp of a workflow lane reads the same chain (session-registry.ts).
export { SESSION_LINK_PREFIX, sessionChainWith } from './persistence/session-registry.js'

// A /clear's link is written by session-ends.ts recordClearLink only: the
// link and, in the same write, who holds the earlier session's open work
// (D966). No link is written without it.

export function sessionChain(db: DatabaseType, sessionId: string): string[] {
  const stmt = db.prepare('SELECT value FROM store_config WHERE key = ?')
  return sessionChainWith((k) => (stmt.get(k) as { value: string } | undefined)?.value, sessionId)
}

// ── Session reads ──────────────────────────────────────────────────

// Every session read names tree_id through the trees table so the
// (tree_id, session_key, created_at) index serves it: a hook does not
// know its namespace, and a session id is unique across them anyway.
const IN_TREES = 'tree_id IN (SELECT tree_id FROM trees)'
const inList = (n: number): string => `(${Array.from({ length: n }, () => '?').join(',')})`

/** A curated row of one of the two kinds (D158): a bookmark, live or
 *  superseded, or a chapter summary — a pointer, live or since
 *  superseded by another pointer. A superseded plain note is neither. */
// D1615: a row of a fenced kind is never a pointer, whatever flag a file
// or a restore carried onto it.
const CHECKPOINT_ROW = `COALESCE(source_label, '') != 'auto-capture' AND (
  json_extract(metadata_json, '$.kind') = '${BOOKMARK_KIND}'
  OR json_extract(metadata_json, '$.next_session') = 1
  OR json_extract(metadata_json, '$.status') IN ('active', 'superseded')) AND ${clientFenceSql('metadata_json')}`

const LIVE_POINTER = `COALESCE(source_label, '') != 'auto-capture' AND (
  json_extract(metadata_json, '$.next_session') = 1
  OR json_extract(metadata_json, '$.status') = 'active') AND ${clientFenceSql('metadata_json')}`

/** Not a subagent's row (D169: a subagent's checkpoints are always marked
 *  as its own). A subagent shares its orchestrator's session id, so the
 *  session chain alone would hand the orchestrator a subagent's pointer as
 *  its own chapter; the store's stamp keeps them apart: every row stamped
 *  as a subagent's — by its hook, by the registry's provisional reading or
 *  by its insert's echo — names the subagent's agent id, and a row the
 *  echo moves back to the session's own agent loses it. */
const NOT_SUBAGENT = `json_extract(metadata_json, '$._writer_agent_id') IS NULL`

export interface CheckpointRow {
  nodeId: string
  kind: CheckpointKind
  createdAt: number
  content: string
  metadata: Record<string, unknown>
}

interface RawRow { node_id: string; created_at: number; metadata_json: string | null; content: unknown }

/** A row's metadata, empty where it is none that reads. */
function metaOf(json: string | null): Record<string, unknown> {
  try { return (JSON.parse(json ?? '{}') ?? {}) as Record<string, unknown> } catch { return {} /* metadata is advisory */ }
}

function toCheckpoint(r: RawRow): CheckpointRow {
  const meta = metaOf(r.metadata_json)
  return {
    nodeId: r.node_id,
    kind: checkpointKindOf(meta),
    createdAt: r.created_at,
    content: decodeContent(r.content as string | Buffer | null),
    metadata: meta,
  }
}

/** The chain's newest checkpoint of either kind, live or superseded. (A
 *  superseded `next_session` chapter loses its flag. Where the chain's own
 *  newer checkpoint superseded it, that one is the newest. Where another
 *  session's entry did, or a plain note, the chapter is missed, and the
 *  bookmark interval counts from an older checkpoint or from the session's
 *  start: docs/build/beta.6/u25-packet-chapter.md, "For the owner".) */
export function newestCheckpoint(db: DatabaseType, chain: string[]): CheckpointRow | null {
  const r = db.prepare(
    `SELECT node_id, created_at, metadata_json, content FROM nodes
      WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND ${CHECKPOINT_ROW} AND ${NOT_SUBAGENT}
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(...chain) as RawRow | undefined
  return r ? toCheckpoint(r) : null
}

/** The rows of one of the two kinds (D158), as a predicate on a row's
 *  metadata: a retired bookmark keeps its kind. */
function kindClauseOf(kind: CheckpointKind): string {
  return kind === 'bookmark'
    ? `json_extract(metadata_json, '$.kind') = '${BOOKMARK_KIND}'`
    : `COALESCE(json_extract(metadata_json, '$.kind'), '') != '${BOOKMARK_KIND}'`
}

/** The chain's newest LIVE pointer of one kind, never a subagent's. */
export function newestLive(db: DatabaseType, chain: string[], kind: CheckpointKind): CheckpointRow | null {
  const kindClause = kindClauseOf(kind)
  const r = db.prepare(
    `SELECT node_id, created_at, metadata_json, content FROM nodes
      WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND ${LIVE_POINTER} AND ${kindClause} AND ${NOT_SUBAGENT}
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(...chain) as RawRow | undefined
  return r ? toCheckpoint(r) : null
}

// ── A session's own pointer after a /clear (D1830 to D1832) ────────
//
// Sessions of one checkout share a lane, so one of them may retire
// another's chapter or bookmark (it tidies the lane's list, or the server
// filed a session's own new entry under another session). The packet after
// a /clear still hands a session its own: the pointer its chain wrote that
// only entries OUTSIDE the chain retired, with the entry that replaced it
// named. Read at the read, from the rows as they stand, so a retirement the
// echo heal later moves or undoes is followed with no second rule. The
// fresh start (selfLines) and status read the lane's live pointers and none
// of this.

/** The pointer the packet after a /clear shows a session as its own: a
 *  live one, or one retired from outside its chain with the id of the
 *  entry that replaced it in the lane's list. */
export interface OwnPointer {
  row: CheckpointRow
  /** The entry that retired it last, when no entry of the chain had a hand
   *  in what became of it since it was last live; null for a live pointer. */
  replacedBy: string | null
}

/**
 * The chain's newest pointer of one kind as its own packet shows it
 * (D1830): the newest live one, or a newer one that only entries of
 * sessions outside the chain retired, with the entry that retired it last.
 * A pointer any entry of the chain itself retired stays retired, whoever
 * retired it again later (D1832), until a write arms it again; so does one
 * whose retiring entry the store no longer holds, since nothing says then
 * whose it was. So does one the session has itself moved past: an entry of
 * the chain has since retired the entry that replaced it, or the entry that
 * replaced that one in its turn; or, for a bookmark, the chain has written a
 * newer one, which takes its place whoever retired either (D166: a session
 * holds one live bookmark). "Outside" is the retiring entry's session as the
 * store holds it at this read, whatever resolved it: an entry filed under a
 * guessed session, or under none, is outside (D1831). Never a subagent's
 * row, never a fenced one.
 */
export function newestOwn(db: DatabaseType, chain: string[], kind: CheckpointKind): OwnPointer | null {
  const live = newestLive(db, chain, kind)
  // The rows to judge, newest first: only one newer than the live pointer can
  // take its place, and at the same moment the live one stands. Of bookmarks
  // the newest alone, live or retired (D166, D1832).
  const which = kind === 'bookmark'
    ? { only: '', most: 'LIMIT 1' }
    : { only: "AND json_extract(metadata_json, '$.superseded_by') IS NOT NULL", most: '' }
  const rows = db.prepare(
    `SELECT node_id, created_at, metadata_json, content FROM nodes
      WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND created_at > ?
        AND COALESCE(source_label, '') != 'auto-capture' AND ${clientFenceSql('metadata_json')}
        AND ${kindClauseOf(kind)} AND ${NOT_SUBAGENT} ${which.only}
      ORDER BY created_at DESC, rowid DESC ${which.most}`,
  ).all(...chain, live?.createdAt ?? -1e15) as unknown as RawRow[]
  const entry = db.prepare('SELECT session_key, metadata_json FROM nodes WHERE node_id = ?')
  const entryOf = (id: string): { session_key: string | null; metadata_json: string | null } | undefined =>
    entry.get(id) as { session_key: string | null; metadata_json: string | null } | undefined
  /** Whether the chain had a hand in what became of a pointer: an entry of
   *  it made one of these retirements, or has since retired the entry that
   *  made one, or the entry that replaced that one, and so on. A retirement
   *  counts only when made after the one it follows: an entry the chain had
   *  put aside before says nothing of what that entry then replaced. */
  const chainsDoing = (by: readonly Retirement[]): boolean => {
    const seen = new Set<string>()
    const todo = [...by]
    for (let r = todo.pop(); r !== undefined; r = todo.pop()) {
      const since = r.at
      const e = seen.has(r.id) ? undefined : entryOf(r.id)
      seen.add(r.id)
      if (e === undefined) continue
      if (chain.includes(e.session_key ?? '')) return true
      todo.push(...retirementsOf(metaOf(e.metadata_json)).by.filter((n) => !(n.at < since)))
    }
    return false
  }
  for (const r of rows) {
    const { by, wasPointer } = retirementsOf(metaOf(r.metadata_json))
    if (!wasPointer || by.length === 0) continue
    if (by.some((b) => entryOf(b.id) === undefined)) continue
    if (chainsDoing(by)) continue
    return { row: toCheckpoint(r), replacedBy: by[0]!.id }
  }
  return live ? { row: live, replacedBy: null } : null
}

function hasTable(db: DatabaseType, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined
}

/** Entries of the chain strictly after `after` (and before `before`):
 *  journal rows plus staged rows the drain has not reached yet, so a
 *  count never waits on the server. A call is one entry (D408): a staged
 *  PreToolUse account is never an entry of its own, a staged no-result or
 *  no-turn-end row whose call's own result is staged beside it is one the
 *  drain skips, and a no-result or no-turn-end entry a later entry
 *  resolved is counted in its resolver. */
export function countSessionEntries(db: DatabaseType, chain: string[], after: number, before = Infinity): number {
  const hi = Number.isFinite(before) ? before : 1e15
  // D1615: the client's side calls are no entries of the session's work: a
  // prompt suggestion after every turn would raise the count by one a turn
  // (attack F14). Fenced in the journal and in staging alike.
  const nodes = (db.prepare(
    `SELECT COUNT(*) AS n FROM nodes WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND created_at > ? AND created_at < ?
        AND NOT ${resolvedCallEntrySql()} AND ${clientFenceSql('metadata_json')}`,
  ).get(...chain, after, hi) as { n: number }).n
  let staged = 0
  if (hasTable(db, 'staging')) {
    const columns = (db.prepare('PRAGMA table_info(staging)').all() as Array<{ name: string }>).map((c) => c.name)
    const marks = columns.includes('captured_from')
    const notFenced = columns.includes('kind') ? `AND COALESCE(s.kind, '') NOT IN (${FENCED_KINDS.map((k) => `'${k}'`).join(', ')})` : ''
    const notCalls = marks
      ? `AND (s.captured_from IS NULL OR s.captured_from NOT IN ('${PRE_TOOL_USE_MARK}', '${AGY_CALL_MARK}'))
         AND NOT (s.captured_from IN (${UNRESOLVED_CALL_MARKS.map((m) => `'${m}'`).join(', ')}) AND EXISTS (
               SELECT 1 FROM staging o WHERE o.session_id = s.session_id AND o.tool_use_id = s.tool_use_id
                 AND (o.captured_from IS NULL OR o.captured_from NOT IN ('${PRE_TOOL_USE_MARK}', ${UNRESOLVED_CALL_MARKS.map((m) => `'${m}'`).join(', ')}))))`
      : ''
    staged = (db.prepare(
      `SELECT COUNT(*) AS n FROM staging s WHERE s.session_id IN ${inList(chain.length)} AND s.processed = 0 AND s.timestamp > ? AND s.timestamp < ? ${notCalls} ${notFenced}`,
    ).get(...chain, after, hi) as { n: number }).n
  }
  return Number(nodes) + Number(staged)
}

// D1570: a prompt that is wholly the client's envelope (a subagent's
// `<agent-message>` report, a task notification) is a row of the journal
// but no turn of the developer's: its staged kind leaves it out. D1661: a
// turn is a row the hooks captured in this store (capture-marks.ts
// developerTurnSql): never a row the insert tool wrote, whatever label it
// claims, nor an imported row or a namespace merge's copy (which listed
// each merged turn twice, attack2 F5), nor a door's row in a leg's lane.
const USER_TURN = developerTurnSql()
const STAGED_USER_TURN = `role = 'user' AND COALESCE(kind, '') NOT IN ('${CLIENT_ENVELOPE_KIND}', '${PEER_MESSAGE_KIND}')`
// D1767: a turn the agent was given, the developer's or another Claude
// session's message (capture-marks.ts turnOpenerSql): the bookmark ask's
// rounds.
const TURN_OPENER = turnOpenerSql()
const STAGED_TURN_OPENER = `role = 'user' AND COALESCE(kind, '') != '${CLIENT_ENVELOPE_KIND}'`
// D1767: another Claude session's message, as the packet's group lists it.
const PEER_MESSAGE = `(${turnBoundarySql()} AND json_extract(metadata_json, '$.kind') = '${PEER_MESSAGE_KIND}')`
const STAGED_PEER_MESSAGE = `role = 'user' AND kind = '${PEER_MESSAGE_KIND}'`

/** A staged read of the developer's turns, on a staging table too old to
 *  carry the row's kind (before migration 027) read without it (`old`;
 *  none there for a read of one kind alone). */
function stagedTurnsRead<T>(read: (turn: string) => T, turn = STAGED_USER_TURN, old: string | null = `role = 'user'`, none?: T): T {
  try { return read(turn) } catch (err) {
    if (err instanceof Error && /no such column/i.test(err.message)) return old !== null ? read(old) : none as T
    throw err
  }
}

/** The developer's own captured turns since `after`. */
export function countUserTurns(db: DatabaseType, chain: string[], after: number): number {
  return countTurnsOf(db, chain, after, USER_TURN, STAGED_USER_TURN)
}

/** D1767: the turns the agent was given since `after`, the developer's and
 *  other Claude sessions' messages: a round of the bookmark ask is one. */
export function countTurnOpeners(db: DatabaseType, chain: string[], after: number): number {
  return countTurnsOf(db, chain, after, TURN_OPENER, STAGED_TURN_OPENER)
}

function countTurnsOf(db: DatabaseType, chain: string[], after: number, journaled: string, staged: string): number {
  const nodes = (db.prepare(
    `SELECT COUNT(*) AS n FROM nodes WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND created_at > ? AND ${journaled}`,
  ).get(...chain, after) as { n: number }).n
  const held = hasTable(db, 'staging')
    ? stagedTurnsRead((turn) => (db.prepare(
      `SELECT COUNT(*) AS n FROM staging WHERE session_id IN ${inList(chain.length)} AND processed = 0 AND ${turn} AND timestamp > ?`,
    ).get(...chain, after) as { n: number }).n, staged)
    : 0
  return Number(nodes) + Number(held)
}

export interface UserTurn { at: number; content: string }

/** The newest `limit` developer turns since `after`, oldest first. */
export function newestUserTurns(db: DatabaseType, chain: string[], after: number, limit: number): UserTurn[] {
  return newestTurnsOf(db, chain, after, limit, USER_TURN, STAGED_USER_TURN, `role = 'user'`)
}

/** D1767: the newest `limit` messages other Claude sessions sent since
 *  `after`, oldest first. A staging table with no kind holds none. */
export function newestPeerMessages(db: DatabaseType, chain: string[], after: number, limit: number): UserTurn[] {
  return newestTurnsOf(db, chain, after, limit, PEER_MESSAGE, STAGED_PEER_MESSAGE, null)
}

/** D1767: how many messages other Claude sessions sent since `after`. */
export function countPeerMessages(db: DatabaseType, chain: string[], after: number): number {
  const nodes = (db.prepare(
    `SELECT COUNT(*) AS n FROM nodes WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND created_at > ? AND ${PEER_MESSAGE}`,
  ).get(...chain, after) as { n: number }).n
  const held = hasTable(db, 'staging')
    ? stagedTurnsRead((turn) => (db.prepare(
      `SELECT COUNT(*) AS n FROM staging WHERE session_id IN ${inList(chain.length)} AND processed = 0 AND ${turn} AND timestamp > ?`,
    ).get(...chain, after) as { n: number }).n, STAGED_PEER_MESSAGE, null, 0)
    : 0
  return Number(nodes) + Number(held)
}

function newestTurnsOf(db: DatabaseType, chain: string[], after: number, limit: number, journaled: string, staged: string, old: string | null): UserTurn[] {
  const turns: UserTurn[] = (db.prepare(
    `SELECT created_at, content FROM nodes WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)} AND created_at > ? AND ${journaled}
      ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  ).all(...chain, after, limit) as Array<{ created_at: number; content: unknown }>)
    .map((r) => ({ at: r.created_at, content: decodeContent(r.content as string | Buffer | null) }))
  if (hasTable(db, 'staging')) {
    for (const r of stagedTurnsRead((turn) => db.prepare(
      `SELECT timestamp, content FROM staging WHERE session_id IN ${inList(chain.length)} AND processed = 0 AND ${turn} AND timestamp > ?
        ORDER BY timestamp DESC, id DESC LIMIT ?`,
    ).all(...chain, after, limit) as Array<{ timestamp: number; content: string }>, staged, old, [])) {
      turns.push({ at: r.timestamp, content: r.content })
    }
  }
  return turns.sort((a, b) => b.at - a.at).slice(0, limit).reverse()
}

/** The moment the chain's record begins — what a checkpoint's age is
 *  measured from when the session never wrote one. */
export function sessionStart(db: DatabaseType, chain: string[]): number | null {
  const n = (db.prepare(
    `SELECT MIN(created_at) AS t FROM nodes WHERE ${IN_TREES} AND session_key IN ${inList(chain.length)}`,
  ).get(...chain) as { t: number | null }).t
  const s = hasTable(db, 'staging')
    ? (db.prepare(`SELECT MIN(timestamp) AS t FROM staging WHERE session_id IN ${inList(chain.length)}`).get(...chain) as { t: number | null }).t
    : null
  if (n === null) return s
  if (s === null) return n
  return Math.min(n, s)
}

// ── The Stop hook's second duty (D156, D207, D216) ─────────────────

/** store_config key of the moment the Stop hook last asked this session
 *  for a bookmark. An ask restarts the interval like a checkpoint does, so
 *  the hook never asks twice within one interval — whether the agent
 *  ignored the ask or its bookmark landed somewhere the chain cannot see. */
export const BOOKMARK_ASKED_PREFIX = 'bookmark_asked:'

export function markBookmarkAsked(db: DatabaseType, sessionId: string, atSec: number): void {
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(BOOKMARK_ASKED_PREFIX + sessionId, JSON.stringify(atSec))
}

function newestAsk(db: DatabaseType, chain: string[]): number | null {
  const rows = db.prepare(`SELECT value FROM store_config WHERE key IN ${inList(chain.length)}`)
    .all(...chain.map((s) => BOOKMARK_ASKED_PREFIX + s)) as Array<{ value: string }>
  let best: number | null = null
  for (const r of rows) {
    const v = Number(JSON.parse(r.value))
    if (Number.isFinite(v) && (best === null || v > best)) best = v
  }
  return best
}

export interface CheckpointDue {
  due: boolean
  rounds: number
  minutes: number
  /** What the age is measured from: a kind of checkpoint, the previous
   *  ask, or null when the session has neither. */
  since: CheckpointKind | 'ask' | null
  interval: CheckpointInterval
}

/** Is a bookmark due at this stop? At or beyond either limit (D207),
 *  measured from the later of the chain's newest checkpoint and the
 *  newest ask. */
export function checkpointDue(db: DatabaseType, sessionId: string, nowSec: number): CheckpointDue {
  const interval = readCheckpointInterval(db)
  const chain = sessionChain(db, sessionId)
  const cp = newestCheckpoint(db, chain)
  const asked = newestAsk(db, chain)
  let from = cp?.createdAt ?? null
  let since: CheckpointDue['since'] = cp?.kind ?? null
  if (asked !== null && (from === null || asked > from)) { from = asked; since = 'ask' }
  // A session with neither counts from just before its first entry, so
  // that first entry's turn is a round.
  if (from === null) {
    const start = sessionStart(db, chain)
    if (start === null) return { due: false, rounds: 0, minutes: 0, since: null, interval }
    from = start - 1e-6
  }
  const rounds = countTurnOpeners(db, chain, from)
  const minutes = Math.max(0, (nowSec - from) / 60)
  const due = (interval.rounds !== null && rounds >= interval.rounds)
    || (interval.minutes !== null && minutes >= interval.minutes)
  return { due, rounds, minutes, since, interval }
}

export function bookmarkRequest(d: CheckpointDue): string {
  const age = `${plural(d.rounds, 'round')} and ${plural(Math.floor(d.minutes), 'minute')}`
  const since = d.since === null
    ? 'since this session began, with no checkpoint yet'
    : d.since === 'ask' ? 'since treecontext last asked for a bookmark' : `since this session's newest ${checkpointKindLabel(d.since)}`
  // Routine housekeeping, read by two audiences at once: the agent, who
  // acts on it, and the developer, to whom Claude Code shows every block
  // reason as a "Stop hook blocking error". Nothing is wrong, and the
  // developer has nothing to do — the text says both.
  return `treecontext housekeeping: ${age} ${since}, so a routine bookmark is due. Agent: write a bookmark now — one short treecontext_insert saying where the work stands and the next step, with metadata {"kind": "bookmark", "next_session": true} — then finish the turn as planned. Nothing is wrong, and the developer has nothing to do.`
}

/** The clock the Stop hook reads. TREECONTEXT_TEST_NOW (unix seconds) is
 *  honored only under the test runner (VITEST set), so the interval's
 *  minute boundary can be bound exactly; production always reads the
 *  wall clock. */
export function hookNowSec(): number {
  // A replayed event's moment is the one recorded at its receipt.
  const replay = replaying()
  if (replay !== null) return replay.at
  const injected = process.env['VITEST'] ? Number(process.env['TREECONTEXT_TEST_NOW']) : NaN
  return Number.isFinite(injected) && injected > 0 ? injected : Date.now() / 1000
}

// ── The /clear packet (D187, D162, D198, D206) ─────────────────────

export const PACKET_BUDGET_CHARS = 3000
/** The most characters a clear packet's text may hold (D630: under its budget). */
const PACKET_MOST = packetRoom(PACKET_BUDGET_CHARS)
export const PACKET_TURNS = 5
/** D1767: the messages from other sessions the packet lists, newest first
 *  kept. */
export const PACKET_PEER_MESSAGES = 3
// The clips that keep the packet inside its budget by construction. Worst
// case, every piece at its clip (two referrer lines, five turns, the
// handoff lines and the reminder) sums to about 2700 characters; the
// final cut below is a backstop for longer ones (ids past the store's own 32
// characters, a long kind word), and leaves the packet's end whole (D1862).
// D1830, D1833: the two lines naming what replaced a chapter and a bookmark
// another session retired add up to about 550 characters at their clips,
// which passes the budget beside every other piece at its clip; there they
// give way to their id form, about 190 characters for the two, and the
// packet is whole at 2983 under the shortest label. Under a long one, or
// beside the one line on other sessions' messages, the handoffs give way to
// their count (measured, tests/packet-own-chapter.test.ts).
const CHAPTER_LINE_CHARS = 280
const BOOKMARK_LINE_CHARS = 200
const TURN_LINE_CHARS = 100
// D1767: a message from another session is listed shorter than a turn. Its
// group of three does not fit beside every other piece at its clip, so where
// the packet would pass its budget the group gives way to one line
// (peerMessagesOneLine) before anything else is cut.
const PEER_LINE_CHARS = 60
const PEER_NAME_CHARS = 20
const HANDOFF_NAME_CHARS = 40
const MAX_HANDOFF_LINES = 2
const HANDOFF_CHAPTER_CHARS = 60
/** How far ahead of this machine's clock a sender's timestamp may sit
 *  before the packet calls it the future: ordinary clock jitter is not
 *  skew worth a sentence. */
export const FUTURE_SLACK_SECS = 5 * 60

/** The one-line reminder, verbatim wherever it appears. */
export const CHAPTER_HOWTO =
  'To leave a chapter summary, ask the agent to "write a chapter summary": one treecontext_insert with metadata.next_session=true saying where the work stands and the next step.'

/** The once-a-day nudge for a session with no chapter summary (D198). */
export const CHAPTER_NUDGE = `Tip for the developer, once today: before the next clear, leave a chapter summary. ${CHAPTER_HOWTO}`

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** A checkpoint's body as the packet shows it: its first line, clipped,
 *  with what was left out said and the id to fetch it by. */
function checkpointBody(cp: CheckpointRow): string {
  const line = clip(firstLine(cp.content), cp.kind === 'bookmark' ? BOOKMARK_LINE_CHARS : CHAPTER_LINE_CHARS)
  const rest = cp.content.length - line.length
  return rest > 0 ? `${line} [${plural(cp.content.length, 'character')} in full; treecontext_export("${printedId(cp.nodeId)}")]` : line
}

/** "referenced by", one hop deep (D186, D187): the entries whose refs
 *  name this one, read from the store's reverse index — the newest one's
 *  id, writer, age and first line, and the count when there are more.
 *  Never the referrer in full, and never what refers to the referrer. */
function referencedByLine(db: DatabaseType, cp: CheckpointRow, nowSec: number): string {
  const by = referencedBy(db, cp.nodeId, nowSec)
  if (!by) return '  referenced by: none'
  const top = by.newest
  const more = by.count > 1 ? ` (newest of ${by.count})` : ''
  return `  referenced by: ${printedId(top.nodeId)}${more}, ${printedName(top.writer, HANDOFF_NAME_CHARS)}, ${top.age} old: "${top.firstLine}"`
}

/** D1830: the line after a chapter or a bookmark another session retired:
 *  the entry that replaced it in the lane's list, in the form of the
 *  "referenced by" line (id, writer, age, first line), the writer never a
 *  session id, and the ask to read it. Where that entry is a pointer, or
 *  was one, its label stands before its id, the one the packet's opening
 *  line would give it (D1788, D1831): a plan that took this one's place
 *  reads apart from a note that tidied the list. One hop: never the entry
 *  in full, never what replaced IT. */
function replacedByLine(db: DatabaseType, by: string, nowSec: number): string {
  const e = entryNamed(db, by, nowSec)
  // newestOwn read the entry a moment ago; one deleted between the two
  // reads is named by its id alone.
  if (!e) return replacedByIdLine(by)
  const label = e.label === null ? '' : `${clip(e.label, HANDOFF_NAME_CHARS)} `
  return `  replaced in the lane's list by: ${label}${printedId(e.nodeId)}, ${printedName(e.writer, HANDOFF_NAME_CHARS)}, ${e.age} old: "${e.firstLine}". Read it before you resume.`
}

/** D1833: the same line at the packet's budget: the entry's id and the ask
 *  alone, its label, writer, age and first line one fetch away. */
function replacedByIdLine(by: string): string {
  return `  replaced in the lane's list by: ${printedId(by)}. Read it before you resume.`
}

function turnLines(turns: UserTurn[]): string[] {
  return turns.map((t) => `  - "${clip(firstLine(t.content), TURN_LINE_CHARS)}" (${plural(t.content.length, 'character')})`)
}

/** D1767: the heading of the packet's group of messages from other
 *  sessions, ahead of its count (door-tools.ts holds it, so the session
 *  start's text after a compaction, D1773, says the same words). */
export { PEER_MESSAGES_HEADING }

/** D1767: the packet's group of messages other Claude sessions sent, after
 *  the developer's turns: a heading with the count, then each message as
 *  the sender's name and its body's first line, clipped as a turn's is,
 *  with the body's length. Nothing when none arrived. */
function peerMessageLines(messages: UserTurn[], total: number): string[] {
  if (messages.length === 0) return []
  const omitted = total - messages.length
  return [
    `${PEER_MESSAGES_HEADING}: the newest ${messages.length} of ${total}, oldest first (${omitted} older omitted):`,
    ...messages.map((m) => {
      // Leading whitespace is skipped, as the prompt hook's scan skips it
      // (D1570), so such a message still shows its sender (review u12 N4).
      const shown = peerMessageShownOf(m.content.trimStart())
      const body = shown?.body ?? m.content
      const from = shown !== null ? `from "${printedName(shown.fromName, PEER_NAME_CHARS)}": ` : ''
      return `  - ${from}"${clip(firstLine(body), PEER_LINE_CHARS)}" (${plural(body.length, 'character')})`
    }),
  ]
}

/** D1767: the group in one line, where it would pass the packet's budget
 *  whole: how many arrived since the checkpoint (`label`, null for none),
 *  and that a search finds them. */
function peerMessagesOneLine(total: number, label: string | null): string {
  return `${PEER_MESSAGES_HEADING}: ${plural(total, 'message')} ${label !== null ? `since ${label}` : 'in this session'}, not listed for the packet's room; search for them.`
}

/** One line per handoff present (D206): entries an import marked with the
 *  file they came from, grouped by that file, each naming the sender the
 *  file claims, the count, and the newest entry the file claims as a
 *  chapter summary (its `next_session`, kept among the claims — never a
 *  pointer of this store's, D221) with its
 *  universal time as the sender's clock wrote it. A time ahead of this
 *  machine's clock is disclosed, never corrected (D184). At most `most`
 *  are named, the rest counted. */
function handoffLines(db: DatabaseType, nowSec: number, most: number = MAX_HANDOFF_LINES): string[] {
  const groups = db.prepare(
    `SELECT json_extract(metadata_json, '$._handoff_file') AS file,
            MAX(json_extract(metadata_json, '$._handoff_sender')) AS sender,
            COUNT(*) AS n
       FROM nodes WHERE json_extract(metadata_json, '$._handoff_file') IS NOT NULL
      GROUP BY file ORDER BY MAX(created_at) DESC`,
  ).all() as Array<{ file: string; sender: string | null; n: number }>
  const lines: string[] = []
  for (const g of groups.slice(0, most)) {
    const chapter = db.prepare(
      `SELECT node_id, ${CREATED_AT_READ}, content FROM nodes WHERE json_extract(metadata_json, '$._handoff_file') = ?
          AND json_extract(metadata_json, '$._handoff_claims.next_session') = 1
          AND COALESCE(json_extract(metadata_json, '$.kind'), '') != '${BOOKMARK_KIND}'
          AND ${clientFenceSql('metadata_json')}
        ORDER BY nodes.created_at DESC, rowid DESC LIMIT 1`,
    ).get(g.file) as { node_id: string; created_at: number; content: unknown } | undefined
    let when = 'no chapter summary'
    if (chapter) {
      // D1863: a date past what a calendar holds is not shown, and says so.
      const at = new Date(chapter.created_at * 1000)
      const utc = Number.isNaN(at.getTime()) ? null : `${at.toISOString().slice(0, 16)}Z`
      const text = clip(firstLine(decodeContent(chapter.content as string | Buffer | null)), HANDOFF_CHAPTER_CHARS)
      const ahead = utc !== null && chapter.created_at - nowSec > FUTURE_SLACK_SECS
        ? ` It is timestamped ${ageText(nowSec, chapter.created_at)} in the future by the sender's clock, shown as written, not corrected.`
        : ''
      when = `newest chapter summary${utc !== null ? ` ${utc}` : ', its date unreadable'} (id ${printedId(chapter.node_id)}): "${text}".${ahead}`
    }
    // The sender is the file's claim (D165), and the line says so.
    const sender = printedName(g.sender, HANDOFF_NAME_CHARS)
    lines.push(`Handoff ${sender ? `claimed from ${sender}` : 'from an unnamed sender'} (${printedName(g.file, HANDOFF_NAME_CHARS)}): ${plural(g.n, 'entry', 'entries')}, ${chapter ? when : `${when}.`}`)
  }
  if (groups.length > most) lines.push(most === 0 ? `${plural(groups.length, 'handoff')}, not named for the packet's room; search for them.` : `…and ${groups.length - most} more handoffs; search for them.`)
  return lines
}

/** The store_config key of the once-a-day nudge mark: session and the
 *  machine's local calendar day (D198). */
export function nudgeMarkKey(sessionId: string, localDate: string): string {
  return `reorient_nudge:${sessionId}:${localDate}`
}

/** The machine's local calendar day, YYYY-MM-DD. */
export function localDateOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** What the packet needs to place the section on open runs (D643): the
 *  section composed in a room (packet-runs.ts composeRunsSection), and the
 *  size of the briefs in effect in full and as the one line they give way
 *  to, which come after it. */
export interface PacketRunsPlacement {
  compose: (room: number) => string[]
  briefs: { full: number; one: number }
}

const linesLen = (ls: readonly string[]): number => ls.reduce((n, l) => n + l.length + 1, 0)

/**
 * The packet when it carries a section on runs (D643's order): the chapter
 * summary and the bookmark (`head` lines, never reduced), the lines that
 * never give way, the runs, then the rest of the re-orientation (the
 * developer's recent turns and the way to checkpoint), then the briefs,
 * which the caller adds. When all of it would pass the packet's limit the
 * briefs give way first (their one line is kept room for), then the runs'
 * named subagents to counts, then the runs to one line. The turns and the
 * way to checkpoint stay whole and are never cut.
 */
function placeRuns(lines: readonly string[], head: number, kept: readonly string[], runs: PacketRunsPlacement): string {
  const opening = lines.slice(0, head)
  const rest = lines.slice(head)
  const fixed = linesLen(opening) + linesLen(kept)
  const everything = runs.compose(Infinity)
  let reserve = 0
  if (fixed + linesLen(everything) + linesLen(rest) + runs.briefs.full > PACKET_BUDGET_CHARS) reserve = runs.briefs.one
  // D630: every length here counts each line with its newline, one more than
  // the text it makes (n lines hold the sum less one), so "the sum is at most
  // the budget" is "the packet is under it": no further allowance.
  const room = PACKET_BUDGET_CHARS - fixed - reserve
  // The re-orientation after the section (the developer's turns, the way to
  // checkpoint) never gives way to the runs: D162, D187. The section is
  // composed in the room it leaves, so the named subagents give way first.
  const section = runs.compose(room - linesLen(rest))
  const tail = [...rest]
  return [...opening, ...kept, ...section, ...tail].join('\n')
}

export interface ClearPacket {
  text: string
  /** True when the packet carries the nudge, so the caller can mark it. */
  nudged: boolean
}

/**
 * The packet after a /clear, in the order D187 rules: the chapter with its
 * age and referrers; the bookmark with its age, the entries between, and
 * its referrers; the newest developer turns since the newest checkpoint,
 * each its first line and length, the omitted count stated; one line per
 * handoff; the reminder. Bounded by PACKET_BUDGET_CHARS by construction —
 * every variable-length line is clipped — with a final cut as a backstop,
 * which leaves the lines after the handoffs whole (D1862).
 */
export function buildClearPacket(
  db: DatabaseType, chain: string[], nowSec: number, localDate: string, oneLiners: readonly string[] = [], runs?: PacketRunsPlacement,
  /** D892: where the chain holds no chapter summary, the line said in place
   *  of "no chapter summary exists" (a copy's pointer to its original's).
   *  D1644, D1848: the line that a record authorises nothing new, given the
   *  label of the pointer the packet opens with (null for none). */
  opts: { noChapterLine?: string; recordLine?: (opensWith: string | null) => string } = {},
): ClearPacket {
  // The chain's root names "this session" for the once-a-day nudge: every
  // clear mints a new id, and a mark keyed on the newest would never be
  // found again (D216).
  const root = chain.at(-1)!
  const lines: string[] = []
  // D1830, D1831: the session's own chapter and bookmark, each kept though
  // another session retired it, with the entry that replaced it named on the line
  // after it.
  const ownChapter = newestOwn(db, chain, 'chapter')
  const ownBookmark = newestOwn(db, chain, 'bookmark')
  const chapter = ownChapter?.row ?? null
  const bookmark = ownBookmark?.row ?? null
  /** Where each such line stands, and the entry it names. */
  const replaced: Array<{ at: number; by: string }> = []
  const pushReplaced = (by: string | null): void => {
    if (by === null) return
    replaced.push({ at: lines.length, by })
    lines.push(replacedByLine(db, by, nowSec))
  }
  let nudged = false

  if (chapter) {
    // D1788: the opening line names the pointer by the kind its writer gave it.
    const name = pointerLabel(chapter.metadata)
    lines.push(`${name.charAt(0).toUpperCase()}${name.slice(1)}, ${ageText(chapter.createdAt, nowSec)} old (id ${printedId(chapter.nodeId)}): ${checkpointBody(chapter)}`)
    pushReplaced(ownChapter!.replacedBy)
    lines.push(referencedByLine(db, chapter, nowSec))
  }
  if (bookmark) {
    const between = chapter
      ? `, ${plural(countSessionEntries(db, chain, Math.min(chapter.createdAt, bookmark.createdAt), Math.max(chapter.createdAt, bookmark.createdAt)), 'entry', 'entries')} between it and the chapter summary`
      : ''
    lines.push(`Bookmark, ${ageText(bookmark.createdAt, nowSec)} old (id ${printedId(bookmark.nodeId)})${between}: ${checkpointBody(bookmark)}`)
    pushReplaced(ownBookmark!.replacedBy)
    lines.push(referencedByLine(db, bookmark, nowSec))
  }
  if (!chapter && bookmark) lines.push(opts.noChapterLine ?? 'No chapter summary exists for this session.')
  // D643: after the chapter and the bookmark, each one line and none of
  // them giving way to the budget: the lines of the field check and the
  // like, which the caller hands in. They are spliced in below, after the
  // budget's cut, so the cut never takes them.
  const head = lines.length

  // The tail runs from the newer of the two checkpoints.
  const anchor = [chapter, bookmark].filter((c): c is CheckpointRow => c !== null)
    .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
  const after = anchor?.createdAt ?? -Infinity
  const afterSql = Number.isFinite(after) ? after : -1e15
  const label = anchor ? `the ${checkpointKindLabel(anchor.kind)}` : null
  const turnsTotal = countUserTurns(db, chain, afterSql)
  const turns = newestUserTurns(db, chain, afterSql, PACKET_TURNS)
  const omitted = turnsTotal - turns.length

  if (!anchor) {
    const entries = countSessionEntries(db, chain, -1e15)
    lines.push(opts.noChapterLine !== undefined
      ? `${opts.noChapterLine} This packet is re-oriented from this session's ${plural(entries, 'recent entry', 'recent entries')}.`
      : `No chapter summary or bookmark exists for this session; re-oriented from its ${plural(entries, 'recent entry', 'recent entries')}.`)
    if (turns.length === 0) lines.push('No developer turn is in the journal for this session yet.')
    else lines.push(`Your newest ${turns.length} of ${plural(turnsTotal, 'turn')}, oldest first (${omitted} older turns omitted):`)
  } else if (turns.length === 0) {
    lines.push(`No developer turn has arrived since ${label} (${plural(countSessionEntries(db, chain, afterSql), 'entry', 'entries')} since it).`)
  } else {
    const entries = countSessionEntries(db, chain, afterSql)
    lines.push(`Since ${label}: ${plural(entries, 'entry', 'entries')}, ${turnsTotal} of them your turns. The newest ${turns.length}, oldest first (${omitted} older turns omitted):`)
  }
  lines.push(...turnLines(turns))
  // D1767: after the developer's turns, the messages other Claude sessions
  // sent since the same checkpoint, in a group of their own: listed, never
  // as his, and never pushing his out.
  const peerAt = lines.length
  const peerTotal = countPeerMessages(db, chain, afterSql)
  lines.push(...peerMessageLines(newestPeerMessages(db, chain, afterSql, PACKET_PEER_MESSAGES), peerTotal))
  const peerLines = lines.length - peerAt

  const handoffs = handoffLines(db, nowSec)
  lines.push(...handoffs)
  const handoffsEnd = lines.length
  // D1644: the caller's line that a record authorises nothing new, after
  // everything the packet hands the agent and before the closing reminder
  // (session-start.ts passes record-guidance.ts packetRecordLine; this
  // module, which the stop hook loads, imports nothing more for it).
  if (opts.recordLine !== undefined) lines.push(opts.recordLine(chapter ? pointerLabel(chapter.metadata) : bookmark ? pointerLabel(bookmark.metadata) : null))

  if (chapter) {
    lines.push(CHAPTER_HOWTO)
  } else {
    const marked = db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(nudgeMarkKey(root, localDate)) !== undefined
    if (!marked) {
      lines.push(CHAPTER_NUDGE)
      nudged = true
    }
  }

  const afterHandoffs = lines.length - handoffsEnd

  // D1767: the group of messages from other sessions is the one piece that
  // gives way to the budget here: where the packet with it whole (and, with
  // a section on runs, the lines that never give way and the briefs' one
  // line) would pass the budget, it is one line saying how many there are.
  const committed = linesLen(lines) - 1 + (runs !== undefined ? linesLen(oneLiners) + runs.briefs.one : 0)
  if (peerLines > 0 && committed > PACKET_MOST) lines.splice(peerAt, peerLines, peerMessagesOneLine(peerTotal, label))
  // D1833: next, the lines naming what replaced the chapter and the bookmark
  // give way, to the entry's id and the ask alone, so that neither they nor
  // the cut below take a line after them (the line that a record authorises
  // nothing new, D1690, the way to checkpoint). With a section on runs the
  // least it takes is counted too: a run's own line with its counts never
  // gives way (D539). They stand among the opening lines, ahead of the
  // group above, so its splice moved neither.
  if (replaced.length > 0) {
    const besides = runs !== undefined ? linesLen(oneLiners) + linesLen(runs.compose(0)) + runs.briefs.one : 0
    if (linesLen(lines) - 1 + besides > PACKET_MOST) for (const r of replaced) lines[r.at] = replacedByIdLine(r.by)
    // Where the cut below would still take the packet's end (a long kind
    // word on the opening line, the line on other sessions' messages), the
    // handoffs give way to their count, the older named one first. A packet
    // with a section on runs is never cut, so there they stay. Only where
    // one of the two lines stands: what a packet without them does at its
    // limit is as it was.
    let named = handoffs.length
    for (let most = MAX_HANDOFF_LINES - 1; most >= 0 && named > 0 && runs === undefined && linesLen(lines) - 1 > PACKET_MOST; most--) {
      const fewer = handoffLines(db, nowSec, most)
      lines.splice(lines.length - afterHandoffs - named, named, ...fewer)
      named = fewer.length
    }
  }

  if (runs !== undefined) return { text: placeRuns(lines, head, oneLiners, runs), nudged }
  // The nudge is marked as said only when it is in the packet.
  let text = lines.join('\n')
  if (text.length > PACKET_MOST) {
    // D1862: the cut takes the end of what stands before them (the handoffs,
    // then the line on other sessions' messages), never the lines after the
    // handoffs: that a record authorises nothing new, the way to checkpoint.
    const end = lines.slice(lines.length - afterHandoffs)
    const before = lines.slice(0, lines.length - afterHandoffs).join('\n')
    text = [before.slice(0, PACKET_BUDGET_CHARS - 40 - linesLen(end)), '… (packet cut at its budget)', ...end].join('\n')
  }
  if (oneLiners.length > 0) {
    const opening = lines.slice(0, head).join('\n')
    // Where the cut left the chapter and the bookmark whole, the lines
    // follow them; a cut that reached them leaves the lines at the end.
    text = head > 0 && text.startsWith(opening)
      ? [opening, ...oneLiners, ...(text.length > opening.length ? [text.slice(opening.length + 1)] : [])].join('\n')
      : [text, ...oneLiners].join('\n')
  }
  return { text, nudged: nudged && text.includes(CHAPTER_NUDGE) }
}

/** Record that today's nudge was shown. Best effort: a store that cannot
 *  take the mark repeats the nudge, which is the harmless failure. */
export function markNudged(db: DatabaseType, chain: string[], localDate: string): void {
  const sessionId = chain.at(-1)!
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(
    nudgeMarkKey(sessionId, localDate),
    JSON.stringify(Date.now() / 1000),
  )
}

// ── Self on a fresh start (D167, D190, D373) ───────────────────────
//
// A session that starts in a linked worktree or in the main checkout, by
// restart or brand new, orients on its self: the checkout it runs in,
// whatever its process or session id. Its own thread is the newest live
// chapter summary of its own lane (the lane key, references.ts
// laneOfRow, D379: the session's own agent's chapter in a session the
// registry places in that checkout, whatever its stamp; otherwise its
// stamp, `_writer` `worktree:<name>` for a worktree, `main` or no stamp at
// all from a session the registry never held for the main checkout; no
// stamp from a session it holds but places nowhere is writer unknown),
// across every session that ever ran there; a chapter of another lane, or
// one whose writer could not be identified, is never its own. A lane with
// no chapter but a live bookmark is handed the bookmark, named as one; a
// lane whose newest live bookmark is newer than its chapter is handed both,
// the chapter first, as the /clear packet orders them (D908). A new worktree has no
// chapter yet and is a new subagent process: it orients on the brief
// addressed to it, an entry whose `brief_for` names the worktree (or
// `main` for the main checkout), written by the orchestrator, typically
// before the worktree's first session starts. The other lanes holding
// live pointers are counted and at most three named, each with its newest
// pointer's label and age (D1848), never that pointer's text or id (D373).

/** The metadata key that addresses an entry to a worktree or a subagent
 *  role as its brief. */
export const BRIEF_FOR_KEY = 'brief_for'

/** Every live pointer of the store with its lane key, newest first: the
 *  lane every reader reads (D379, references.ts laneOfRow), the placement
 *  of the pointers' sessions read once. */
function livePointers(db: DatabaseType): Array<CheckpointRow & { laneKey: string }> {
  const rows = db.prepare(
    `SELECT node_id, created_at, metadata_json, content, session_key FROM nodes
      WHERE ${IN_TREES} AND ${LIVE_POINTER}
      ORDER BY created_at DESC, rowid DESC`,
  ).all() as unknown as Array<RawRow & { session_key: string | null }>
  const placed = placementsOf(db, rows.map((r) => r.session_key))
  return rows.map((r) => {
    const cp = toCheckpoint(r)
    return { ...cp, laneKey: laneOfRow(cp.metadata, placed.get(r.session_key ?? '')) }
  })
}

function newestBrief(db: DatabaseType, addressee: string): CheckpointRow | null {
  const r = db.prepare(
    `SELECT node_id, ${CREATED_AT_READ}, metadata_json, content FROM nodes
      WHERE ${IN_TREES} AND COALESCE(source_label, '') != 'auto-capture'
        AND json_extract(metadata_json, '$.${BRIEF_FOR_KEY}') = ?
        AND ${clientFenceSql('metadata_json')}
      ORDER BY nodes.created_at DESC, rowid DESC LIMIT 1`,
  ).get(addressee) as RawRow | undefined
  return r ? toCheckpoint(r) : null
}

/** The lines a fresh start in a linked worktree or the main checkout
 *  opens its packet with (D167, D373): where it runs, its lane's own
 *  chapter labeled as its own (or its live bookmark, named as one), then
 *  its live bookmark when newer than that chapter (D908), the brief
 *  addressed to it, and the other lanes holding live pointers,
 *  counted and at most three named. Kept outside the start's budget by
 *  the caller; each line is bounded by its own clip. */
export function selfLines(
  db: DatabaseType, self: { worktree: string | null; branch: string | null; toplevel?: string | null }, nowSec: number,
): string[] {
  return selfThread(db, self, nowSec).lines
}

/** `selfLines`, with the label of the pointer they hand over first (D1848:
 *  the packet's record line names it), null where the lane has none. */
export function selfThread(
  db: DatabaseType, self: { worktree: string | null; branch: string | null; toplevel?: string | null }, nowSec: number,
): { lines: string[]; opensWith: string | null } {
  const lines: string[] = []
  const name = self.worktree
  const own = name ? `worktree:${name}` : MAIN_LANE
  if (name) lines.push(`This session runs ${placeInWords(name, self.branch)}; it re-orients on that worktree's own thread.`)
  else if (self.toplevel === null) lines.push('This session runs outside any git checkout, in the main lane; it re-orients on the main lane\'s own thread.')
  else lines.push(`This session runs ${placeInWords(null, self.branch)}; it re-orients on the main lane's own thread.`)
  const pointers = livePointers(db)
  const mine = pointers.filter((p) => p.laneKey === own)
  const chapterAt = mine.findIndex((p) => p.kind === 'chapter')
  const chapter = chapterAt >= 0 ? mine[chapterAt]! : null
  // D908: the lane's newest live bookmark, beside its chapter only when it
  // is the newer of the two (`mine` is newest first, the store's order).
  const bookmarkAt = mine.findIndex((p) => p.kind === 'bookmark')
  const bookmark = bookmarkAt >= 0 && (chapterAt < 0 || bookmarkAt < chapterAt) ? mine[bookmarkAt]! : null
  const whose = name ? "The worktree's own" : "The main lane's own"
  // D1848: the lane's own pointer by the label status gives it.
  const label = chapter ? pointerLabel(chapter.metadata) : null
  if (chapter) {
    lines.push(`${whose} ${label}, ${ageText(chapter.createdAt, nowSec)} old (id ${printedId(chapter.nodeId)}): ${checkpointBody(chapter)}`)
    lines.push(referencedByLine(db, chapter, nowSec))
    if (bookmark) {
      lines.push(`${whose} live bookmark, newer than that ${label}, ${ageText(bookmark.createdAt, nowSec)} old (id ${printedId(bookmark.nodeId)}): ${checkpointBody(bookmark)}`)
      lines.push(referencedByLine(db, bookmark, nowSec))
    }
  } else if (bookmark) {
    lines.push(`${name ? `The worktree "${name}"` : 'The main lane'} has no chapter summary of its own; its live bookmark, ${ageText(bookmark.createdAt, nowSec)} old (id ${printedId(bookmark.nodeId)}): ${checkpointBody(bookmark)}`)
  }
  const brief = newestBrief(db, name ?? MAIN_WRITER)
  if (brief) {
    lines.push(`Brief for this ${name ? 'worktree' : 'checkout'} from ${printedName(brief.metadata['_writer'] ?? 'an unnamed writer', HANDOFF_NAME_CHARS)}, ${ageText(brief.createdAt, nowSec)} old (id ${printedId(brief.nodeId)}): ${checkpointBody({ ...brief, kind: 'chapter' })}`)
  }
  if (!chapter && !bookmark) {
    if (name) {
      if (!brief) lines.push(`No chapter summary or brief exists for the worktree "${name}" yet; it starts fresh.`)
      else lines.push(`The worktree "${name}" has no chapter summary of its own yet; it starts from the brief.`)
    } else if (!brief) lines.push('No chapter summary, bookmark or brief exists for the main lane yet; it starts fresh.')
    else lines.push('The main lane has no chapter summary of its own yet; it starts from the brief.')
  }
  const others = summarizeLanes(pointers.filter((p) => p.laneKey !== own).map((p) => ({ laneKey: p.laneKey, kind: p.kind, label: pointerLabel(p.metadata), createdAt: p.createdAt })))
  if (others.length > 0) lines.push(otherLanesLine(others, nowSec))
  return { lines, opensWith: label ?? (bookmark ? pointerLabel(bookmark.metadata) : null) }
}

/** The packet's one line about the other lanes (D373): how many hold live
 *  pointers, at most three named, the most recently active first, each
 *  with the label (D1848) and age of its newest pointer and its pointer count, and
 *  where to look. Never a pointer's text or id. */
export function otherLanesLine(others: LaneSummary[], nowSec: number): string {
  const named = others.slice(0, OTHER_LANES_NAMED).map((l) =>
    `${clip(l.lane, HANDOFF_NAME_CHARS)} (${l.newestLabel}, ${ageText(l.newestAt, nowSec)} old, ${plural(l.pointers, 'live pointer')})`)
  const rest = others.length - named.length
  const holds = others.length === 1 ? '1 other lane holds a live pointer' : `${others.length} other lanes hold live pointers`
  return `${holds}, not shown here; the most recent: ${named.join('; ')}${rest > 0 ? `; and ${rest} more` : ''}. `
    + 'To look: treecontext_status with scope "all", or treecontext_export with writer naming the lane.'
}
