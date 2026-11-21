import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { WORKER_START_COLUMNS, WORKER_START_INDEX_DDL } from '../../worker-starts.js'

// Which lane started a `treecontext run` worker (D507, D508, D530, D531,
// D633; worker-starts.ts): on a starter's registration (a workflow
// subagent, or a worker whose client made the call) the starting calls
// captured from its lane (`worker_calls`); on a worker's registration the
// lane that made the call that started it (`started_by`), what tied it
// (`started_by_src`: the door's line in the call's output, or its command),
// the client's id of that call (`started_by_call`), and the workflow run its
// starter belongs to (`worker_of_run`). The worker's declared parent stays
// in `parent_session`, unchanged and marked declared, beside them. A
// worker's lane never takes `workflow_run`: that column names the run a
// subagent is a lane of, and every reader of it (the census's lanes, the
// settling at a result or a session's end) reads subagents.
//
// Additive: nullable columns and two partial indexes, no rewrite and no
// backfill. A registration written before this build keeps NULL in each: a
// worker tied to no call, placed by its ticket alone, as every worker was
// read. Behind the backup the runner takes before any pending rung, inside
// the ladder's one transaction: killed halfway it is undone whole and done
// again at the next open. Hooks never migrate (hooks/door-wait.ts).
// Guarded like 031/035/039/042: a minimal legacy fixture may have no
// registry.
const migration: Migration = {
  version: 46,
  kind: 'additive',
  description: 'Add session_registry.worker_calls, started_by, started_by_src, started_by_call and worker_of_run: the lane whose call started a worker, and its workflow run (D507, D530, D531)',
  up(db) {
    if (!hasTable(db, 'session_registry')) return
    addColumns(db, 'session_registry', WORKER_START_COLUMNS)
    db.exec(WORKER_START_INDEX_DDL)
  },
}

export default migration
