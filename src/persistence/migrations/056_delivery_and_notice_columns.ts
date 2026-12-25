import type { Migration } from '../migrations.js'
import type { Database } from '../database.js'
import { hasTable } from './guards.js'
import { decodeContent } from '../content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from '../index-text.js'
import {
  columnForIndex, columnIndex, ftsColumnValues, isMarkedDelivery, isUnmarkedPrompt, isSummaryRow, isStoreNotice,
  FTS_COLUMNS, ARCHIVE_NOTICE_OPENINGS, type FtsColumn,
} from '../fts-columns.js'
import { parseMeta } from '../../dedup-identity.js'
import { isToolsDoorRow } from '../capture-marks.js'
import { SUBAGENT_SUMMARY_KIND, RUN_OPEN_KIND, RUN_CLOSE_KIND } from '../../run-kinds.js'
import { isClientEnvelope } from '../../prompt-kind.js'
import { readTaskNotificationOf } from '../../workflow-runs.js'

/**
 * D1823 to D1825 (the owner's ruling of 2026-12-02, closing D1668's column
 * item): what Claude Code delivered into the conversation and the store's
 * own notices rank like tool output, and a subagent's summary like an
 * agent's prose. The insert attributes them so from this build on
 * (fts-columns.ts attributeColumn); this rung moves the rows a store
 * already holds, in three moves:
 *
 *  (a) a captured prompt in the user column (`auto-capture`, `role`
 *      `user`, never `_door` `tools`; an import's or a merge's copy is
 *      one too) that is wholly the client's goes to the tool column: one
 *      the prompt hook marked `client-envelope` (the insert's own rule),
 *      and one with no kind that the hook's own test reads as wholly the
 *      client's today (prompt-kind.ts isClientEnvelope with the
 *      notification's reader: the prompts staged before the mark existed).
 *      A message another Claude session sent (`peer-message`, D1767) is
 *      never moved: the test reads it as that, not as the client's. A
 *      prompt the test cannot read whole stays the developer's (D1570's
 *      tie), a quoted report and a text cut at capture among them;
 *  (b) a subagent's summary outside the assistant column goes there
 *      (fts-columns.ts isSummaryRow): the doors' summaries, which sat in
 *      the note column by how they were written;
 *  (c) the store's own notice outside the tool column goes there
 *      (fts-columns.ts isStoreNotice: a run's open and close), and so does
 *      an archive notice an earlier release wrote with no kind, found by
 *      the store's own mark and its fixed opening. Never a row written
 *      through the insert tool (`_door` `tools`), which (b) and (c) leave
 *      where its writer put it. A capture-gap row is no notice and stays.
 *
 * Down-ranked, never dropped, never relabelled: each row's index text is
 * taken out of its old column (the contentless-FTS delete form, the same
 * text recomputed from its own boundaries, as migration 048 does) and put
 * back in the new one, and `index_col` says so. Content, metadata and
 * boundaries are untouched and no row is removed: no kind is stamped on a
 * row the text test moved (D1570's last clause stands: a packet that
 * reaches back to it lists it as before), so a later, better test can move
 * it back. A row already in its column is left alone, so the pass is
 * idempotent, and a store with nothing to move is not written. Additive,
 * behind the copy the runner takes before any pending rung, inside the
 * ladder's one transaction. Hooks never migrate (hooks/door-wait.ts).
 *
 * THIS MIGRATION CHANGES ROWS ALREADY IN A STORE (which index column
 * their words are in), and nothing else of them.
 */
export interface ColumnMovePass {
  /** Rows read as candidates of any of the three moves. */
  scanned: number
  /** (a): by the hook's mark, and by the text test alone. */
  deliveriesByKind: number
  deliveriesByText: number
  /** (b) */
  summaries: number
  /** (c): a run's open or close, and an archive notice. */
  runNotices: number
  archiveNotices: number
}

interface Row {
  rowid: number; content: unknown; metadata_json: string; source_label: string | null
  index_col: number | null; index_len: number | null; preview_len: number | null
}

/** Whether `content` is an archive notice as the store has always opened
 *  one, on a row carrying the store's tombstone mark and no source. */
function isEarlierArchiveNotice(meta: Record<string, unknown>, sourceLabel: string | null, content: string): boolean {
  if (meta['_tombstone'] !== true || isToolsDoorRow(meta)) return false
  if ((sourceLabel ?? meta['source']) != null) return false
  return ARCHIVE_NOTICE_OPENINGS.some((o) => content.startsWith(o))
}

export function moveDeliveriesSummariesAndNotices(db: Database): ColumnMovePass {
  const user = columnIndex('user_text')
  const assistant = columnIndex('assistant_text')
  const tool = columnIndex('tool_text')
  // The candidates, by what SQLite can tell cheaply: a captured `user` row
  // still in the user column; a summary outside the assistant column; a
  // run's open or close, or a tombstone, outside the tool column. Whether a
  // candidate moves is decided below by the rules the insert reads.
  const rows = db.prepare(
    'SELECT rowid, content, metadata_json, source_label, index_col, index_len, preview_len FROM nodes ' +
      'WHERE json_valid(metadata_json) AND (' +
      `(COALESCE(index_col, ${user}) = ${user} AND COALESCE(source_label, json_extract(metadata_json, '$.source'), '') = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user') ` +
      `OR (COALESCE(index_col, ${user}) != ${assistant} AND json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}') ` +
      `OR (COALESCE(index_col, ${user}) != ${tool} AND (json_extract(metadata_json, '$.kind') IN ('${RUN_OPEN_KIND}', '${RUN_CLOSE_KIND}') OR json_extract(metadata_json, '$._tombstone') = 1))` +
      ') ORDER BY rowid',
  ).all() as unknown as Row[]
  const write = db.prepare('UPDATE nodes SET index_col = ? WHERE rowid = ?')
  const ftsDelete = db.prepare(
    `INSERT INTO nodes_fts(nodes_fts, rowid, ${FTS_COLUMNS.join(', ')}) VALUES ('delete', ?, ?, ?, ?, ?)`,
  )
  const ftsInsert = db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
  const pass: ColumnMovePass = { scanned: rows.length, deliveriesByKind: 0, deliveriesByText: 0, summaries: 0, runNotices: 0, archiveNotices: 0 }
  for (const r of rows) {
    const stored = parseMeta(r.metadata_json)
    if (!stored) continue
    let content: string
    try { content = decodeContent(r.content as string | Buffer | null) } catch { continue }
    const from = columnForIndex(r.index_col)
    let to: FtsColumn | null = null
    let count: keyof Omit<ColumnMovePass, 'scanned'> | null = null
    if (isSummaryRow(stored)) { to = 'assistant_text'; count = 'summaries' }
    else if (isStoreNotice(stored)) { to = 'tool_text'; count = stored['kind'] === RUN_OPEN_KIND || stored['kind'] === RUN_CLOSE_KIND ? 'runNotices' : 'archiveNotices' }
    else if (isEarlierArchiveNotice(stored, r.source_label, content)) { to = 'tool_text'; count = 'archiveNotices' }
    // (a) The hook's mark, as the insert reads it now; and, where no kind
    // names whose words the prompt is, the hook's own test of its text.
    else if (isMarkedDelivery(stored, r.source_label)) { to = 'tool_text'; count = 'deliveriesByKind' }
    else if (from === 'user_text' && isUnmarkedPrompt(stored, r.source_label) && isClientEnvelope(content, readTaskNotificationOf)) { to = 'tool_text'; count = 'deliveriesByText' }
    if (to === null || count === null || to === from) continue
    if (content) {
      const text = indexTextFor(content, applyLiftedBoundaries(stored, r.index_len, r.preview_len))
      ftsDelete.run(r.rowid, ...ftsColumnValues(from, text))
      ftsInsert.run(r.rowid, ...ftsColumnValues(to, text))
    }
    write.run(columnIndex(to), r.rowid)
    pass[count]++
  }
  return pass
}

const migration: Migration = {
  version: 56,
  kind: 'additive',
  description: "Index what Claude Code delivered and the store's own notices in the tool column and every subagent's summary in the assistant column (D1823 to D1825)",
  up(db) {
    if (!hasTable(db, 'nodes') || !hasTable(db, 'nodes_fts')) return
    moveDeliveriesSummariesAndNotices(db)
  },
}

export default migration
