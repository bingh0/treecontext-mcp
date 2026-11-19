import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { SUBAGENT_ENDING_COLUMNS } from '../session-registry.js'

// What a subagent's ending is read from (D492, D536, D607, D608; the
// reading is worked out when read, subagent-endings.ts): the client's own
// stated error when its failure event settled the subagent; the reply the
// subagent handed back through its own tool call (a structured reply, or
// the hand-back tool), which its stop event does not carry; and the moment
// a subagent that had ended was started again under the same id. Evidence,
// never a word: no outcome is written into a row.
//
// Additive: nullable columns on the registry, no rewrite and no backfill. A
// registration written before this build keeps NULL in each, read as before.
// Guarded like 031/035/039: a minimal legacy fixture may have no registry.
const migration: Migration = {
  version: 41,
  kind: 'additive',
  description: 'Add session_registry.client_error, reply, reply_at and resumed_at: the evidence a subagent\'s ending is read from (D492, D607, D608)',
  up(db) {
    if (!hasTable(db, 'session_registry')) return
    addColumns(db, 'session_registry', SUBAGENT_ENDING_COLUMNS)
  },
}

export default migration
