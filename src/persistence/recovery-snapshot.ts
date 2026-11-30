/**
 * The recovery snapshot row — what the drain writes when a session starts
 * after a compaction (D286, the 0.1.0-beta.2.1 hotfix).
 *
 * PreCompact records the recovery queries; the next session-start claims
 * them and stages a `snapshot` row; the drain runs the queries and writes
 * ONE row quoting what they found. From beta.1 to beta.2 that row quoted
 * every hit whole, carried no boundary, and sat in the note column: a
 * curated-looking row that held the literal recovery-query text, so it was
 * the best match for its own queries at the next compaction and quoted
 * itself again. Rows compounded geometrically per compaction (94 K, 370 K,
 * 1.4 M, 5.5 M, 21 M chars on one store, 2026-10-27 to 10-29) until a
 * single treecontext_query reply crossed Claude Code's 16 MB stdio message
 * guard and the client dropped the server.
 *
 * The rules, spelled once for the drain, the migration that heals existing
 * rows, and the tests:
 *  - a recovery row never quotes another recovery row;
 *  - each hit is quoted at its display view and no further than
 *    RECOVERY_QUOTE_CAP, named by its entry id so the quote is followable;
 *  - the query text lives in metadata, never in the indexed content;
 *  - the row carries its own display and index boundaries, so a hit on
 *    it is bounded exactly like a tool event's;
 *  - the row is identified by the snapshot it answers and the session
 *    that claimed it, never by its text (D375): two lanes, or two claims
 *    of one lane, whose recoveries read alike each keep their own row in
 *    the claiming session.
 */
import { INDEX_CAP_TOOL_DEFAULT } from './capture-constants.js'
import { EXPLICIT_INDEX_LEN_KEY, EXPLICIT_PREVIEW_LEN_KEY } from './index-text.js'

/** `metadata.source` of a recovery row. */
export const RECOVERY_SNAPSHOT_SOURCE = 'recovery-snapshot'
/** `metadata.recovery_queries`: the queries the row answers (D286). */
export const RECOVERY_QUERIES_KEY = 'recovery_queries'
/** How much of one hit a recovery row quotes, at most. */
export const RECOVERY_QUOTE_CAP = 2000
/** The display boundary of a recovery row: a hit on it shows this much. */
export const RECOVERY_PREVIEW_LEN = 2000
/** The index boundary of a recovery row: the tool default (D4). */
export const RECOVERY_INDEX_LEN = INDEX_CAP_TOOL_DEFAULT
/** Hits asked for per recovery query. */
export const RECOVERY_HITS_PER_QUERY = 3

/** `metadata.snapshot_id`: the claimed snapshot the row answers (D375). */
export const RECOVERY_SNAPSHOT_ID_KEY = 'snapshot_id'
/** `metadata.staging_id`: the staged row it was drained from, the
 *  identity of a row staged before the claim carried its snapshot's id. */
export const RECOVERY_STAGING_ID_KEY = 'staging_id'

export function isRecoverySnapshot(meta: Record<string, unknown> | null | undefined): boolean {
  return meta?.['source'] === RECOVERY_SNAPSHOT_SOURCE
}

/** A recovery row's identity (D375): the snapshot it answers, or failing
 *  that the staged row it was drained from, and the claiming session.
 *  Null for a recovery row that carries neither (written by a release
 *  before this one, or by a library caller), which keeps the curated
 *  class it always had. */
export function recoveryIdentityOf(
  meta: Record<string, unknown> | null | undefined,
): { by: typeof RECOVERY_SNAPSHOT_ID_KEY | typeof RECOVERY_STAGING_ID_KEY; id: number; session: string } | null {
  if (!isRecoverySnapshot(meta)) return null
  const session = meta!['session_id']
  if (typeof session !== 'string' || session === '') return null
  for (const by of [RECOVERY_SNAPSHOT_ID_KEY, RECOVERY_STAGING_ID_KEY] as const) {
    const id = meta![by]
    if (typeof id === 'number' && Number.isInteger(id)) return { by, id, session }
  }
  return null
}

export interface RecoveryHit {
  nodeId: string
  /** The hit's content as the store presents it (already at its display view). */
  content: string
  metadata: Record<string, unknown> | null
  /** D1617: the hit's line saying whose it is, when it is of a client kind
   *  (a compaction summary: the fence keeps every other client kind out of
   *  the recovery queries). Quoted under the entry's header. */
  whose?: string
}

/** One quoted hit: its id, the line saying whose it is when it has one
 *  (D1617), then its content cut at RECOVERY_QUOTE_CAP with an availability
 *  marker naming the export door. */
export function quoteRecoveryHit(hit: RecoveryHit): string {
  const text = hit.content
  const body = text.length > RECOVERY_QUOTE_CAP
    ? `${text.slice(0, RECOVERY_QUOTE_CAP)}…[quoted to ${RECOVERY_QUOTE_CAP} chars; full content ${text.length} chars via treecontext_export(${hit.nodeId})]`
    : text
  const whose = hit.whose ? `(${hit.whose})\n` : ''
  return `${ENTRY_HEADER}${hit.nodeId}\n${whose}${body}\n\n`
}

/** The header each quoted section opens with, then the entry's id. */
const ENTRY_HEADER = '## entry '
const ENTRY_HEADER_RE = /^## entry (\S+)$/
/** A quote's header in a row from before the quotes were named (beta.1,
 *  beta.2: `## ` and nothing else): an entry no reader can look up. */
const UNNAMED_HEADER_RE = /^##\s*$/
/** A recovery's own header: this build's, or the beta.2 one that named its
 *  query (the developer's recovery query, never a quote). */
const RECOVERY_HEADER_RE = /^# Recovery (\d+ of \d+|Query: .*)$/
const NOTHING_TO_QUOTE = '(nothing to quote)'

/** `metadata._quotes_fenced`: stamped by the drain of a build that quotes
 *  through the fence (D1615), so its recovery row quotes no fenced entry
 *  and is shown as stored. A recovery row without it was written before
 *  (or carried in by a file) and is shown through recoveryReadView. */
export const RECOVERY_QUOTES_FENCED_KEY = '_quotes_fenced'

/** What a section of an old recovery row shows in place of an entry it may
 *  not quote (D1621). */
export const RECOVERY_QUOTE_STAND_IN =
  '(not quoted: an entry Claude Code wrote by itself, or one this store no longer holds)'

/** Whether a row is a recovery row its reader must show through
 *  recoveryReadView: one written before the fence, which may quote the
 *  client's own text word for word (review 12-1 B1). */
export function needsRecoveryReadView(meta: Record<string, unknown> | null | undefined): boolean {
  return isRecoverySnapshot(meta) && meta![RECOVERY_QUOTES_FENCED_KEY] !== true
}

/** The entry ids an old recovery row's sections name, in order, once each. */
export function quotedEntryIdsOf(content: string): string[] {
  const ids = new Set<string>()
  for (const line of content.split('\n')) {
    const m = ENTRY_HEADER_RE.exec(line)
    if (m) ids.add(m[1]!)
  }
  return [...ids]
}

/**
 * D1621 (review 12-1 B1): an old recovery row as a reader shows it. The
 * stored bytes are never changed (D1618); the view is made at each read,
 * as the line saying whose a row is (D1617). Fail closed, the allow-list
 * the owner ruled: a section's body is shown only when its entry is in
 * `shown` (found in the store, and not fenced); any other section's body
 * is one stand-in line. Text outside every section is not shown either,
 * except the row's own headers and "(nothing to quote)". A row from before
 * the sections were named (beta.1, beta.2, `## ` alone) shows its headers
 * and a stand-in for each quote: nothing says whose those quotes were. A
 * section ends at the next entry header; a section held back ends at a
 * recovery header too, so the text of a held entry cannot open a section
 * of its own by holding such a line. Every entry header is read again,
 * nested or not, so a quoted recovery row's own quotes are judged one by
 * one.
 *
 * Review 12-2 N13: a held section's text cannot open a shown section by
 * holding a header line either. `held` maps each quoted entry the store
 * still holds, fenced, to its stored text: while a section is held, a
 * header line (an entry's or a recovery's) that is a line of a held
 * entry's own text is that text, still held. When a held entry's text is
 * unknown (an entry the store no longer holds, or a section of a row from
 * before the sections were named), everything is held to the end of the
 * row (review 12-3 N17, D1623): its text may hold any header, a recovery
 * header among them, so no later line is trusted; the later quotes of that
 * one old row are lost, fail closed.
 */
export function recoveryReadView(content: string, shown: ReadonlySet<string>, held: ReadonlyMap<string, string> = new Map()): string {
  const out: string[] = []
  let state: 'outside' | 'shown' | 'held' = 'outside'
  // The lines of the held entries' own text since the section was held;
  // null when one of them is not known.
  let heldLines: Set<string> | null = null
  const hold = (id: string | null): void => {
    const text = id === null ? undefined : held.get(id)
    if (text === undefined) { heldLines = null; return }
    if (state !== 'held') heldLines = new Set()
    if (heldLines !== null) for (const l of text.split('\n')) heldLines.add(l)
  }
  for (const line of content.split('\n')) {
    const entry = ENTRY_HEADER_RE.exec(line)
    const recovery = RECOVERY_HEADER_RE.test(line)
    if (state === 'held' && (entry || recovery)) {
      const lines = heldLines as Set<string> | null
      if (lines === null || lines.has(line)) continue
    }
    if (entry || UNNAMED_HEADER_RE.test(line)) {
      out.push(line)
      if (entry && shown.has(entry[1]!)) state = 'shown'
      else { hold(entry ? entry[1]! : null); state = 'held'; out.push(RECOVERY_QUOTE_STAND_IN, '') }
      continue
    }
    if (state === 'shown') { out.push(line); continue }
    if (recovery) { state = 'outside'; out.push(line); continue }
    if (state === 'outside' && (line === '' || line === NOTHING_TO_QUOTE)) out.push(line)
  }
  return out.join('\n')
}

/** The row's content: for each query, the hits that are not recovery rows
 *  themselves, quoted. A query with nothing to quote still leaves a line, so
 *  the row says what it looked for and found nothing. */
export function buildRecoveryContent(queries: string[], hitsByQuery: RecoveryHit[][]): string {
  let out = ''
  queries.forEach((_q, i) => {
    const hits = (hitsByQuery[i] ?? []).filter((h) => !isRecoverySnapshot(h.metadata)).slice(0, RECOVERY_HITS_PER_QUERY)
    out += `# Recovery ${i + 1} of ${queries.length}\n\n`
    if (hits.length === 0) out += '(nothing to quote)\n\n'
    for (const h of hits) out += quoteRecoveryHit(h)
  })
  return out
}

/** The boundaries every recovery row carries (D286): display at
 *  RECOVERY_PREVIEW_LEN, index at RECOVERY_INDEX_LEN, each no longer than
 *  the content. Pure, so the drain and the migration stamp identically. */
export function recoverySnapshotBoundaries(contentLength: number): Record<string, number> {
  return {
    [EXPLICIT_INDEX_LEN_KEY]: Math.min(RECOVERY_INDEX_LEN, contentLength),
    [EXPLICIT_PREVIEW_LEN_KEY]: Math.min(RECOVERY_PREVIEW_LEN, contentLength),
  }
}
