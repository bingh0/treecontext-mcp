import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { WORKFLOW_LAUNCH_LIST_SEEN_COLUMN } from '../../workflow-runs.js'

// The moment of the newest list of the client's background tasks that
// applied to a launch (D913): a list naming it, whether or not it was
// listed already, or one dropping it. Two hooks carry lists seen at
// different moments and may reach the store in either order; a list older
// than the one a launch last answered to changes nothing of it, so an
// older list that omits a running workflow never unlists it after a newer
// list named it (workflow-runs.ts noteListedTasks).
//
// Additive: one nullable column, no rewrite and no backfill. A launch
// written before this build keeps NULL: its next list applies as before,
// judged by its `unlisted_at` alone. Guarded like 039/042: a minimal
// legacy fixture may have no launches table.
const migration: Migration = {
  version: 51,
  kind: 'additive',
  description: 'Add workflow_launches.list_seen_at: the moment of the newest list of background tasks that applied to the launch (D913)',
  up(db) {
    if (!hasTable(db, 'workflow_launches')) return
    addColumns(db, 'workflow_launches', [[WORKFLOW_LAUNCH_LIST_SEEN_COLUMN, 'REAL']])
  },
}

export default migration
