import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { WORKFLOW_RUN_COLUMN, WORKFLOW_RUN_INDEX_DDL, WORKFLOW_LAUNCHES_DDL } from '../../workflow-runs.js'

// A dynamic workflow's subagent is a lane of the workflow's run (D487,
// D488): its registration names that run, read by the drain to stamp each
// of its rows with its own writer and the run (D560), and by a reader that
// lists a run's lanes. Apart from the leg's `run`, which names the run a
// brief put it under: a briefed subagent of a workflow belongs to both
// (D499).
//
// And a table of every launch of a workflow, keyed by the task id the
// client gave it (workflow-runs.ts WORKFLOW_LAUNCHES_DDL): a relaunch keeps
// the run's id under a new task id (D524), and a result's notification
// names the task.
//
// Additive: one nullable column and its index, one new table and its
// indexes, no rewrite and no backfill.
// A registration written before this build keeps NULL: a subagent of no
// workflow run, as every earlier subagent was read. Guarded like 031/035:
// a minimal legacy fixture may have no registry.
const migration: Migration = {
  version: 39,
  kind: 'additive',
  description: 'Add session_registry.workflow_run and workflow_launches: the run a subagent is a lane of, and every launch of a workflow by its task (D487, D488, D524)',
  up(db) {
    db.exec(WORKFLOW_LAUNCHES_DDL)
    if (!hasTable(db, 'session_registry')) return
    addColumns(db, 'session_registry', [WORKFLOW_RUN_COLUMN])
    db.exec(WORKFLOW_RUN_INDEX_DDL)
  },
}

export default migration
