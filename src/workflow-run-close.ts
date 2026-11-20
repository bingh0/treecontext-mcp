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
import { OPENED_VIA_KEY } from './runs.js'

/** The reply's kind, as the brief refusal's is `brief-for-catch-all-role`. */
export const WORKFLOW_RUN_CLOSE_REFUSAL_KIND = 'workflow-run-close'

export const WORKFLOW_RUN_CLOSE_REFUSAL =
  'A workflow\'s run is never closed by hand, and nothing was changed: it ends when the workflow finishes, when it is stopped, or when its session ends.'

/** Thrown by the store at the close; the tool turns it into a refusal reply. */
export class WorkflowRunCloseRefusedError extends Error {
  constructor(readonly run: string) {
    super(WORKFLOW_RUN_CLOSE_REFUSAL)
    this.name = 'WorkflowRunCloseRefusedError'
  }
}

/** Whether `run` is a workflow's: the journal saw a launch of it, or its
 *  open row says a workflow's launch opened it. A run an agent or a harness
 *  opened, and the run a brief names, are not. */
export function isWorkflowRun(db: RegistryHandle, run: string, openMetadata: Record<string, unknown> | null): boolean {
  if (openMetadata?.[OPENED_VIA_KEY] === OPENED_VIA_WORKFLOW) return true
  try {
    return db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? LIMIT 1`).get(run) !== undefined
  } catch { return false }
}
