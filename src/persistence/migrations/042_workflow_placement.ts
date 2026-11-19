import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { WORKFLOW_PLACEMENT_COLUMNS, WORKFLOW_RESTAMP_INDEX_DDL } from '../session-registry.js'

// How a subagent's lane comes to name a workflow run (D668, D669, D670):
// where the documented rule cannot say which run a subagent belongs to, it
// is a lane of its own whose run is not yet known (`workflow_wait`) until
// its stop event's transcript path or the client's run file places it;
// what placed it (`workflow_placed_by`); and the moment its placement
// changed after rows of its may have been stamped (`workflow_restamp`), for
// the drain to stamp them anew. Evidence, never a word.
//
// Additive: nullable columns on the registry and a partial index over the
// few registrations waiting for the drain, no rewrite and no backfill. A
// registration written before this build keeps NULL in each: a lane its
// start or its launch placed reads as before. Guarded like 031/035/039/041:
// a minimal legacy fixture may have no registry.
const migration: Migration = {
  version: 42,
  kind: 'additive',
  description: 'Add session_registry.workflow_wait, workflow_placed_by and workflow_restamp: a workflow lane whose run is not yet known, and what placed it (D669, D670)',
  up(db) {
    if (!hasTable(db, 'session_registry')) return
    addColumns(db, 'session_registry', WORKFLOW_PLACEMENT_COLUMNS)
    db.exec(WORKFLOW_RESTAMP_INDEX_DDL)
  },
}

export default migration
