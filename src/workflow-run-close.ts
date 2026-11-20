/**
 * Who may close a workflow's run (D542, D543, D640, D641): no one. A run a
 * workflow opened at its launch closes when the workflow finishes, when it
 * is stopped, or when its session ends, so its counts are taken at its real
 * end and its closer never reads as an agent's name. The one close path of
 * the store (FlatStore.closeRun) refuses it for every asker, the tools'
 * and a harness's alike, and the tool turns the refusal into its reply. A
 * run an agent or a harness opened itself, and the run a brief names, are
 * closed by hand as before. The developer's own close from the command line
 * is deferred (D544): no command of the CLI closes a run today.
 */
import type { RegistryHandle } from './persistence/session-registry.js'
import { WORKFLOW_LAUNCHES_TABLE, OPENED_VIA_WORKFLOW } from './workflow-runs.js'
import { OPENED_VIA_KEY, runOpenOf, runClosesOf, importedRunOpenedViaOf, type RunReadHandle } from './runs.js'

/** The reply's kind, as the brief refusal's is `brief-for-catch-all-role`. */
export const WORKFLOW_RUN_CLOSE_REFUSAL_KIND = 'workflow-run-close'

export const WORKFLOW_RUN_CLOSE_REFUSAL =
  'A workflow\'s run is never closed by hand, and nothing was changed: it ends when the workflow finishes, when it is stopped, or when its session ends.'

export const WORKFLOW_RUN_CLOSE_REFUSAL_ENDED =
  'This workflow\'s run has already ended, and nothing was changed: a workflow\'s run is never closed by hand.'

/** Thrown by the store at the close; the tool turns it into a refusal reply. */
export class WorkflowRunCloseRefusedError extends Error {
  constructor(readonly run: string, readonly ended = false) {
    super(ended ? WORKFLOW_RUN_CLOSE_REFUSAL_ENDED : WORKFLOW_RUN_CLOSE_REFUSAL)
    this.name = 'WorkflowRunCloseRefusedError'
  }
}

/** Whether a workflow's run has already ended in this store's tree:
 *  either closed here or with no live launch remaining. */
export function isWorkflowRunEnded(db: RegistryHandle, treeId: number | null, run: string): boolean {
  if (runClosesOf(db as unknown as RunReadHandle, treeId, run).length > 0) return true
  try {
    const anyLaunch = db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? LIMIT 1`).get(run) !== undefined
    if (!anyLaunch) return false
    const liveLaunch = db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1`).get(run) !== undefined
    return !liveLaunch
  } catch { return false }
}

/** Whether `run` is a workflow's, in this store's tree. Two signals, each
 *  enough alone: the journal saw a launch of it, or an open row says a
 *  workflow's launch opened it (this store's own open row, or the one that
 *  arrived by import, D652: nothing here settles or closes such a run
 *  either). A run this tree's own open row says a harness or an agent
 *  opened is not a workflow's, whatever a launch of another namespace's
 *  run of the same id says (choice 1: the launches table has no tree). */
export function isWorkflowRun(db: RegistryHandle, treeId: number | null, run: string): boolean {
  const own = runOpenOf(db as unknown as RunReadHandle, treeId, run)
  if (own !== null) return own.metadata[OPENED_VIA_KEY] === OPENED_VIA_WORKFLOW
  if (importedRunOpenedViaOf(db as unknown as RunReadHandle, treeId, run) === OPENED_VIA_WORKFLOW) return true
  try {
    return db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? LIMIT 1`).get(run) !== undefined
  } catch { return false }
}
