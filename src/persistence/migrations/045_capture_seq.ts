import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { CAPTURE_SEQ_COLUMN, CAPTURE_SEQ_INDEX_DDL } from '../capture-seq.js'
import { SESSION_START_SCHEMA_COLUMNS } from '../session-registry.js'

// Three changes the owner's rulings of 2026-11-20 need of every store, in
// one rung (rulings 15 and 20; the dedup rule of ruling 16 rides on it in
// the next commit).
//
// 1. The capture sequence number (ruling 15, capture-seq.ts). Every row
//    takes a number at its insert, read and written in the INSERT itself,
//    so rows of one instant read in the order they were captured, and the
//    order travels through export, import and merge. The column is
//    `insert_generation`, which 008 added to every store and nothing ever
//    wrote. Rows from before this rung take their rowid: the order they
//    already had in their store, the one every `created_at, rowid` reader
//    gave them, so no existing order changes. A unique index keeps the
//    number single and makes the next one a single index probe.
//
// 2. The registry's `started_schema` (ruling 20): the schema of the build
//    that recorded a session's start, written by registerSelf at the first
//    registration of a session. The doctor's "Session ends" row counts the
//    sessions it is set on; a session registered before this rung has none
//    and is left out. No existing column was an honest marker: the recorded
//    process facts are NULL for a session whose client this build does not
//    recognise, so they cannot tell an old session from a new one.
//
// Additive, behind the backup the runner takes before any pending rung,
// inside the ladder's one transaction: killed halfway it is undone whole
// and done again at the next open, the backup already beside the store
// kept. One pass over the rows (the UPDATE), one index build, one column.
// Hooks never migrate: a hook meeting a store below this rung waits whole
// and is replayed after, as at every rung (hooks/door-wait.ts).
//
// Guarded: a minimal legacy fixture may have no nodes table or no registry.
const migration: Migration = {
  version: 45,
  kind: 'additive',
  description: 'Number every row in the order of its capture (rows from before take their rowid); record the schema a session started under (rulings 15, 20)',
  up(db) {
    if (hasTable(db, 'nodes')) {
      // Every row, not only the NULL ones: nothing ever wrote the column,
      // and a stray value from an unreleased build would only break the
      // index or the order.
      db.exec(`UPDATE nodes SET ${CAPTURE_SEQ_COLUMN} = rowid`)
      db.exec(CAPTURE_SEQ_INDEX_DDL)
    }
    if (hasTable(db, 'session_registry')) addColumns(db, 'session_registry', SESSION_START_SCHEMA_COLUMNS)
  },
}

export default migration
