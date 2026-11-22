import type { Migration } from '../migrations.js'
import type { Database } from '../database.js'
import { hasTable } from './guards.js'
import { decodeContent } from '../content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from '../index-text.js'
import { columnForIndex, columnIndex, ftsColumnValues, FTS_COLUMNS } from '../fts-columns.js'
import { parseMeta } from '../../dedup-identity.js'
import { RECOVERY_SNAPSHOT_SOURCE } from '../recovery-snapshot.js'

/**
 * D909 (the owner's ruling of 2026-11-22, amending D286): a recovery
 * snapshot row ranks like tool output. Until this rung the drain's rows
 * were indexed in the note column at the note weight (1.0), the weight of
 * the developer's decisions, so a snapshot quoting an old finding ranked
 * first for the orientation search on the owner's store. The insert now
 * attributes them to the tool column (fts-columns.ts attributeColumn);
 * this rung moves the rows a store already holds the same way.
 *
 * Down-ranked, never dropped: each row's index text is taken out of its
 * old column (the contentless-FTS delete form, from its own boundaries)
 * and put back, the same text, in the tool column, and `index_col` says
 * so. Content, metadata and boundaries are untouched and no row is
 * removed, so an exact phrase still finds it, a `source` filter and export
 * still return it. A row already in the tool column is left alone, so the
 * pass is idempotent. Additive, behind the backup the runner takes before
 * any pending rung, inside the ladder's one transaction. Hooks never
 * migrate (hooks/door-wait.ts).
 */
export interface RecoveryColumnPass { scanned: number; moved: number }

export function moveRecoverySnapshotsToToolColumn(db: Database): RecoveryColumnPass {
  const tool = columnIndex('tool_text')
  const rows = db.prepare(
    'SELECT rowid, content, metadata_json, index_col, index_len, preview_len FROM nodes ' +
      "WHERE json_valid(metadata_json) AND json_extract(metadata_json, '$.source') = ? ORDER BY rowid",
  ).all(RECOVERY_SNAPSHOT_SOURCE) as Array<{
    rowid: number; content: unknown; metadata_json: string; index_col: number | null
    index_len: number | null; preview_len: number | null
  }>
  const write = db.prepare('UPDATE nodes SET index_col = ? WHERE rowid = ?')
  const ftsDelete = db.prepare(
    `INSERT INTO nodes_fts(nodes_fts, rowid, ${FTS_COLUMNS.join(', ')}) VALUES ('delete', ?, ?, ?, ?, ?)`,
  )
  const ftsInsert = db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
  let moved = 0
  for (const r of rows) {
    if (r.index_col === tool) continue
    const stored = parseMeta(r.metadata_json)
    if (!stored) continue
    let content: string
    try { content = decodeContent(r.content as string | Buffer | null) } catch { continue }
    if (content) {
      const text = indexTextFor(content, applyLiftedBoundaries(stored, r.index_len, r.preview_len))
      ftsDelete.run(r.rowid, ...ftsColumnValues(columnForIndex(r.index_col), text))
      ftsInsert.run(r.rowid, ...ftsColumnValues('tool_text', text))
    }
    write.run(tool, r.rowid)
    moved++
  }
  return { scanned: rows.length, moved }
}

const migration: Migration = {
  version: 48,
  kind: 'additive',
  description: 'Index every recovery-snapshot row in the tool column, so it ranks like tool output (D909)',
  up(db) {
    if (!hasTable(db, 'nodes') || !hasTable(db, 'nodes_fts')) return
    moveRecoverySnapshotsToToolColumn(db)
  },
}

export default migration
