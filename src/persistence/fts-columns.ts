/**
 * Role-weighted FTS — column attribution.
 *
 * `nodes_fts` is a 4-column contentless FTS5 table (user_text, assistant_text,
 * tool_text, note_text). Each node's index text lands in EXACTLY ONE column,
 * chosen once by `attributeColumn` at insert time and persisted on the node
 * row (`index_col`). Delete/update must read that persisted value back and
 * never recompute it from (mutable) metadata — supersede/demotion rewrite
 * `status`/`_demoted` after insert, so re-deriving later would silently
 * target the wrong column and leave ghost index entries (FG-2).
 */

import { ARCHIVED_RUN_KEY, JOURNAL_LINE_KINDS, SUBAGENT_SUMMARY_KIND, RUN_OPEN_KIND, RUN_CLOSE_KIND, runRowKindOf } from '../run-kinds.js'
import { RECOVERY_SNAPSHOT_SOURCE } from './recovery-snapshot.js'
import { CLIENT_ENVELOPE_KIND, isToolsDoorRow, toolsDoorSql, writtenThrough } from './capture-marks.js'

export const FTS_COLUMNS = ['user_text', 'assistant_text', 'tool_text', 'note_text'] as const

export type FtsColumn = (typeof FTS_COLUMNS)[number]

/** D1825: the kind of the store's own notice that it moved rows out to an
 *  archive (a session evicted, a workflow run's captured calls moved out to
 *  make room): FlatStore's two tombstone writers set it, so a reader can
 *  filter by it. No rule below reads it: a notice an earlier release wrote
 *  carries none, and every release's is known by the store's own mark
 *  (isArchiveNotice). */
export const ARCHIVE_NOTICE_KIND = 'archive-notice'

/** Whether a row is a captured prompt (`source` `auto-capture`, `role`
 *  `user`) and not a row written through the insert tool, whose words are
 *  its caller's whatever label it carries. In any lane: an import's or a
 *  merge's copy of a prompt is a prompt. */
function isPromptRow(meta: Record<string, unknown> | null | undefined, sourceLabel?: string | null): boolean {
  return (sourceLabel ?? meta?.['source']) === 'auto-capture' && meta?.['role'] === 'user' && !isToolsDoorRow(meta)
}

/** D1823: what Claude Code delivered into the conversation (a subagent's
 *  report, a task's result), by the prompt hook's own mark (D1570). A
 *  message another Claude session sent carries another kind (`peer-message`,
 *  D1767) and is never one. */
export function isMarkedDelivery(meta: Record<string, unknown> | null | undefined, sourceLabel?: string | null): boolean {
  return meta?.['kind'] === CLIENT_ENVELOPE_KIND && isPromptRow(meta, sourceLabel)
}

/** D1823: a prompt that nothing marks as anyone's: the developer's own, and
 *  every delivery staged before the hook marked them. Migration 056 reads
 *  the text of these with the hook's own test. */
export function isUnmarkedPrompt(meta: Record<string, unknown> | null | undefined, sourceLabel?: string | null): boolean {
  return meta?.['kind'] == null && isPromptRow(meta, sourceLabel)
}

/** D1826: a delivery as retention reads one: by the hook's mark, or, for a
 *  row no kind marks, by the column migration 056 moved its words to (the
 *  only sign such a row carries, D1823). The mark is read wherever the row
 *  sits, since it is the prompt hook's own word (D1828). */
export function isDeliveryRow(meta: Record<string, unknown> | null | undefined, indexCol: number | null, sourceLabel?: string | null): boolean {
  return isMarkedDelivery(meta, sourceLabel) || (isUnmarkedPrompt(meta, sourceLabel) && columnForIndex(indexCol) === 'tool_text')
}

/**
 * D1824: a subagent's summary, whichever door wrote it: the drain's row of
 * a SubagentStop report, the hooks door's summary of a leg or of a
 * workflow's lane, the ticket door's row of a worker's last output, and a
 * copy of one an import or a merge brought in. Never a row written through
 * the insert tool, which is its caller's own note whatever kind it names
 * (AGENTS.md). So the kind alone is not enough (D1827): the row must be the
 * drain's capture, or name a door that is not the tools'. The insert tool of
 * 0.1.0-beta.1 and beta.2 stamped no door, and their summaries were all
 * captures; every door since beta.3 stamps itself.
 */
export function isSummaryRow(meta: Record<string, unknown> | null | undefined): boolean {
  if (meta?.['kind'] !== SUBAGENT_SUMMARY_KIND) return false
  const door = writtenThrough(meta)
  return door === null ? meta['source'] === 'auto-capture' : door !== 'tools'
}

/**
 * `isSummaryRow` as SQL (D1916), for a row whose words sit in the prose
 * column and whose metadata `m` is valid JSON: the search reads a subagent's
 * report by the row's own marks, so its weight is a number of its own with
 * no column of its own and no migration.
 *
 * Why the kind and the door are enough there. A row is in the prose column
 * by rule 0a below (it is a summary) or by rule 4 (a capture, an agent's
 * reply with no tool). One that names the summary's kind and is no summary
 * came by rule 4, so it is a capture; and a capture that names the kind is a
 * summary unless it was written through the insert tool. So: the kind, and
 * not the insert tool's door (`toolsDoorSql`, with its limit).
 */
export function summaryRowSql(m: string): string {
  return `(json_extract(${m}, '$.kind') = '${SUBAGENT_SUMMARY_KIND}' AND NOT ${toolsDoorSql(m)})`
}

/** The store's own notice that it archived a session's rows or a workflow
 *  run's calls, by the mark every release's two writers have put on it
 *  (`_tombstone`, with what was archived) and no source: read so at the
 *  insert, by migration 056, and on a copy an import or a merge brings in. */
function isArchiveNotice(meta: Record<string, unknown>): boolean {
  return meta['_tombstone'] === true && (meta['_archived_session'] != null || meta[ARCHIVED_RUN_KEY] != null) && meta['source'] == null
}

/**
 * D1825: the store's own notices. The writers, listed from the source:
 *  - a session archived, a workflow run's calls archived (isArchiveNotice;
 *    flat-store.ts insertTombstone, insertRunTombstone);
 *  - a run opened at its first leg's registration (openRunOnRegistrationSync,
 *    the store on the registering door's behalf), at a workflow's launch
 *    (openWorkflowRun, the hooks door), or by the library's `openRun` (a
 *    harness's call, the line the store composes);
 *  - a run closed at its workflow's result (closeWorkflowRun, the store) or
 *    by the library's `closeRun`.
 * A run row names its run (run-kinds.ts runRowKindOf) and the door that
 * wrote it, as each of those writers has since runs exist (0.1.0-beta.3): a
 * note that merely says `kind: "run-open"` is a note. A run opened or closed
 * through the insert tool (`_door` `tools`) carries the agent's own words
 * after the line and is the agent's write: it is no notice and keeps the
 * note column.
 */
export function isStoreNotice(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta || isToolsDoorRow(meta)) return false
  if (isArchiveNotice(meta)) return true
  const run = runRowKindOf(meta)
  return (run === RUN_OPEN_KIND || run === RUN_CLOSE_KIND) && writtenThrough(meta) !== null
}

/**
 * First-match attribution rule (spec table):
 *   0. source === 'recovery-snapshot' (machine output)  -> tool_text
 *   0a. a subagent's summary, whichever door wrote it   -> assistant_text
 *   0b. the store's own notice (archive, run open/close) -> tool_text
 *   1. source !== 'auto-capture' (agent-authored)      -> note_text
 *   1a. captured, kind 'client-envelope'               -> tool_text
 *   2. role === 'user'                                 -> user_text
 *   3. role === 'assistant' AND tool_name present       -> tool_text
 *   4. role === 'assistant'                             -> assistant_text
 *   5. anything else (legacy/unknown)                   -> user_text (conservative)
 *  The journal's own captured lines (run-kinds.ts JOURNAL_LINE_KINDS: a
 *  resume's mark, a failed turn's row) rank as a tool event does (T3).
 *  A recovery snapshot is the store's own machine output quoting the
 *  journal: it ranks as a tool event does too, down-ranked, never dropped
 *  (D909, amending D286; migration 048 moves the rows already indexed).
 *  D1823 to D1825 (the owner's ruling of 2026-12-02, closing D1668's column
 *  item by D909's reasoning): what Claude Code delivered into the
 *  conversation (a subagent's report, a task's result: the prompt hook's
 *  kind `client-envelope`, on a captured row) ranks as tool output; a
 *  subagent's summary ranks as an agent's prose, as the drain's always did
 *  (D263), where the doors' summaries sat at the note weight by how they
 *  were written; the store's own notices rank as tool output. A capture-gap
 *  row keeps the note column: it is a warning to heed. A message another
 *  Claude session sent (`peer-message`, D1767) keeps the user column. No
 *  row is dropped and no text changes; migration 056 moves the rows a
 *  store already holds.
 */
export function attributeColumn(meta: Record<string, unknown> | null | undefined): FtsColumn {
  if (!meta) return 'user_text'
  if (meta['source'] === RECOVERY_SNAPSHOT_SOURCE) return 'tool_text'
  if (isSummaryRow(meta)) return 'assistant_text'
  if (isStoreNotice(meta)) return 'tool_text'
  if (meta['source'] !== 'auto-capture') return 'note_text'
  if (typeof meta['kind'] === 'string' && JOURNAL_LINE_KINDS.includes(meta['kind'])) return 'tool_text'
  if (isMarkedDelivery(meta)) return 'tool_text'
  const role = meta['role']
  if (role === 'user') return 'user_text'
  if (role === 'assistant') return meta['tool_name'] != null ? 'tool_text' : 'assistant_text'
  return 'user_text'
}

export function columnIndex(col: FtsColumn): number {
  return FTS_COLUMNS.indexOf(col)
}

/** Inverse of columnIndex. Out-of-range/null input falls back to the fixed
 *  constant `user_text` (index 0) — a fallback, never a metadata recompute. */
export function columnForIndex(i: number | null | undefined): FtsColumn {
  if (i == null || i < 0 || i >= FTS_COLUMNS.length) return 'user_text'
  return FTS_COLUMNS[i]!
}

/** Build the full 4-value row for a contentless nodes_fts insert/delete:
 *  `text` in `col`'s slot, empty string everywhere else. Column order
 *  matches FTS_COLUMNS / the CREATE VIRTUAL TABLE declaration. */
export function ftsColumnValues(col: FtsColumn, text: string): [string, string, string, string] {
  return FTS_COLUMNS.map((c) => (c === col ? text : '')) as [string, string, string, string]
}
