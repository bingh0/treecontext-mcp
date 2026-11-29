/**
 * Migration 048 (D909, amending D286): every recovery-snapshot row a store
 * already holds moves from the note column to the tool column of the
 * index, so it ranks like tool output. Content, metadata and boundaries
 * are untouched, no row is removed, and the pass runs behind the backup.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { columnIndex, ftsColumnValues, FTS_COLUMNS } from '../../src/persistence/fts-columns.js'
import { decodeContent } from '../../src/persistence/content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from '../../src/persistence/index-text.js'
import { parseMeta } from '../../src/dedup-identity.js'
import { RECOVERY_SNAPSHOT_SOURCE } from '../../src/persistence/recovery-snapshot.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })

/** The rowids the index finds `term` in, within one column. */
function inColumn(path: string, col: string, term: string): number[] {
  const db = new DatabaseSync(path)
  try {
    return (db.prepare(`SELECT rowid FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rowid`).all(`${col} : "${term}"`) as Array<{ rowid: number }>).map((r) => r.rowid)
  } finally { db.close() }
}

describe('migration 048: recovery snapshots rank like tool output (D909)', () => {
  it('moves the rows an earlier build indexed as notes to the tool column, behind the backup, content untouched; again after a roll back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-m048-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    let s = await open(path)
    const text = 'Recovery quote: the zorblat finding of 10-31 and its next step'
    const snap = (await s.insert(text, { metadata: { source: RECOVERY_SNAPSHOT_SOURCE, original_session_id: 's-old', recovered_at: 1 } })).nodeId
    const note = (await s.insert('a note about the zorblat finding', { metadata: { type: 'note' } })).nodeId
    await s.close()
    // The earlier build's shape: the snapshot's index text in the note
    // column, as attributeColumn put it before D909.
    const asEarlier = (): void => {
      const raw = new DatabaseSync(path)
      try {
        const r = raw.prepare('SELECT rowid, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id = ?').get(snap) as { rowid: number; content: Uint8Array | string; metadata_json: string; index_col: number; index_len: number | null; preview_len: number | null }
        const idx = indexTextFor(decodeContent(r.content as never), applyLiftedBoundaries(parseMeta(r.metadata_json)!, r.index_len, r.preview_len))
        const cols = FTS_COLUMNS.join(', ')
        raw.prepare(`INSERT INTO nodes_fts(nodes_fts, rowid, ${cols}) VALUES ('delete', ?, ?, ?, ?, ?)`).run(r.rowid, ...ftsColumnValues(FTS_COLUMNS[r.index_col]!, idx))
        raw.prepare(`INSERT INTO nodes_fts(rowid, ${cols}) VALUES (?, ?, ?, ?, ?)`).run(r.rowid, ...ftsColumnValues('note_text', idx))
        raw.prepare('UPDATE nodes SET index_col = ? WHERE rowid = ?').run(columnIndex('note_text'), r.rowid)
        raw.exec('PRAGMA user_version = 47')
      } finally { raw.close() }
    }
    const rowOf = (id: string): Record<string, unknown> => {
      const raw = new DatabaseSync(path)
      try { return raw.prepare('SELECT rowid, node_id, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id = ?').get(id) as Record<string, unknown> } finally { raw.close() }
    }
    asEarlier()
    const before = rowOf(snap)
    const rid = Number(before['rowid'])
    expect(inColumn(path, 'note_text', 'zorblat')).toContain(rid)
    expect(inColumn(path, 'tool_text', 'zorblat')).not.toContain(rid)

    s = await open(path)
    const filtered = await s.query('zorblat finding', { topK: 10, metadataFilter: { source: RECOVERY_SNAPSHOT_SOURCE } })
    const all = await s.query('zorblat finding', { topK: 10 })
    await s.close()
    const db = new DatabaseSync(path)
    try { expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(54) } finally { db.close() }
    expect(existsSync(`${path}.pre-migration-v47.bak`)).toBe(true)
    const after = rowOf(snap)
    expect(after['index_col']).toBe(columnIndex('tool_text'))
    for (const k of ['content', 'metadata_json', 'index_len', 'preview_len']) expect(after[k], k).toEqual(before[k])
    expect(inColumn(path, 'tool_text', 'zorblat')).toContain(rid)
    expect(inColumn(path, 'note_text', 'zorblat')).not.toContain(rid)
    // Down-ranked, never dropped: found, filtered or not, below the note.
    expect(filtered.map((h) => h.nodeId)).toEqual([snap])
    expect(all.map((h) => h.nodeId)).toEqual([note, snap])

    // Rolled back to 47 in the earlier shape, the next open moves it again;
    // a store already moved is left as it is.
    asEarlier()
    s = await open(path)
    await s.close()
    expect(rowOf(snap)['index_col']).toBe(columnIndex('tool_text'))
    expect(inColumn(path, 'note_text', 'zorblat')).not.toContain(rid)
  })
})
