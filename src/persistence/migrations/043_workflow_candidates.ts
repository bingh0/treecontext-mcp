import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { WORKFLOW_CANDIDATES_COLUMN } from '../session-registry.js'

// The runs a workflow lane whose run is not yet known could belong to
// (D669, R2 of unit 2b's review): the runs its session could hold a
// subagent in when it began to wait. A run's read counts only the waiting
// lanes that name it, and a lane all of whose runs ended with their run
// files found naming it nowhere stops waiting: it is no workflow's lane.
//
// Additive: one nullable column, no rewrite and no backfill. A lane that
// began to wait before this build names no candidates and keeps waiting
// until a signal places it. Guarded like 031/035/039/041/042: a minimal
// legacy fixture may have no registry.
const migration: Migration = {
  version: 43,
  kind: 'additive',
  description: 'Add session_registry.workflow_candidates: the runs a lane whose run is not yet known could belong to (D669)',
  up(db) {
    if (!hasTable(db, 'session_registry')) return
    addColumns(db, 'session_registry', [WORKFLOW_CANDIDATES_COLUMN])
  },
}

export default migration
