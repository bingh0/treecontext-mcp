/**
 * A store at schema 44, as the build before migration 45 left it: this
 * build's own ladder climbed to 44 (45 held back for the climb), then rows
 * written the way the 44 build wrote them, with no capture sequence number
 * and the dedup class that build gave them. Constructed, never copied from
 * a developer's store.
 */
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '../../src/persistence/migrations/index.js'
import { ensureBaseSchema, runMigrations } from '../../src/persistence/migrations.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { encodeContent } from '../../src/persistence/content-codec.js'
import { contentFingerprint } from '../../src/fingerprint.js'
import { sessionOf } from '../../src/dedup-identity.js'

export interface Row44 {
  nodeId: string
  content: string
  createdAt: number
  meta: Record<string, unknown>
}

/** Climb a fresh store at `path` to `version` (44 by default) and close
 *  it: every later rung is held back for the climb. */
export function climbTo44(path: string, version = 44): void {
  const db = openNodeSqlite(path)
  const at = migrations.findIndex((m) => m.version === version + 1)
  const held = at === -1 ? [] : migrations.splice(at)
  try {
    ensureBaseSchema(db)
    runMigrations(db, { migrate: true })
  } finally {
    migrations.push(...held)
    db.close()
  }
}

/** Write rows as the 44 build's insert wrote them (its columns, its class:
 *  auto for a captured row, else curated), in the order given. */
export function write44(path: string, rows: Row44[], namespace = 'project'): void {
  const raw = new DatabaseSync(path)
  try {
    if ((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version !== 44) throw new Error('not a store at 44')
    let tree = raw.prepare('SELECT tree_id FROM trees WHERE namespace = ? AND ensemble_index = 0').get(namespace) as { tree_id: number } | undefined
    if (!tree) {
      raw.prepare('INSERT INTO trees (namespace, ensemble_index, created_at, import_labels_json) VALUES (?, 0, ?, NULL)').run(namespace, 1)
      tree = raw.prepare('SELECT tree_id FROM trees WHERE namespace = ? AND ensemble_index = 0').get(namespace) as { tree_id: number }
    }
    const insert = raw.prepare(
      'INSERT INTO nodes (node_id, tree_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, summary_stale, '
        + 'read_only, decay_exempt, decay_rate, utility_score, source_label, metadata_json, index_col, '
        + 'fingerprint, dedup_class, session_key, relied_count, index_len, preview_len) '
        + 'VALUES (?, ?, NULL, 0, 1, ?, \'\', ?, ?, 0, 0, 0, NULL, 0.5, ?, ?, 3, ?, ?, ?, 0, NULL, NULL)',
    )
    raw.exec('BEGIN')
    for (const r of rows) {
      const auto = r.meta['source'] === 'auto-capture'
      insert.run(r.nodeId, tree.tree_id, encodeContent(r.content), r.createdAt, r.createdAt, auto ? 'auto-capture' : null,
        JSON.stringify(r.meta), contentFingerprint(r.content), auto ? 'auto' : 'curated', sessionOf(r.meta))
    }
    raw.exec('COMMIT')
  } finally { raw.close() }
}
