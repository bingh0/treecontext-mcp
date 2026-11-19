/**
 * A dynamic workflow of Claude Code as one run, each of its subagents in a
 * lane of its own (features/journal-workflows.feature; rulings D487, D488,
 * D509, D517, D521, D527, D560, D612).
 *
 * Where each part is seen, every one an event the client sends (D612 holds
 * them as assumptions, watched in the field):
 *  - the launch: the `Workflow` tool's PostToolUse, whose result says
 *    `status` `async_launched`, `taskType` `local_workflow` and carries the
 *    run's id (`runId`), the task's id and the workflow's name. The hooks
 *    door opens the run there, in the launcher's lane, by the launcher,
 *    with no brief (post-tool-use.ts);
 *  - each subagent: SubagentStart with the agent type a default workflow
 *    subagent reports (`workflow-subagent`). Its registration names the
 *    run it is a lane of (`workflow_run`, migration 039) when the session
 *    that started it has exactly one workflow run open; with none or more
 *    than one, no event says which, and the lane names none (D527: nothing
 *    is asserted that no event carries);
 *  - its end: SubagentStop, whose report is the lane's summary row, written
 *    in the lane by the hooks door and stamped with the run;
 *  - the result: a UserPromptSubmit whose prompt is the client's
 *    `<task-notification>` naming the launch's task id. The run closes
 *    then, by nobody's call (D517): no agent is named as its closer.
 *
 * An inner workflow a script runs with `workflow()` sends no launch of its
 * own: its subagents start while the outer run is open and join it, so the
 * launch is one run (D527). Which of them the inner workflow started is in
 * the client's run files only, extra detail nothing here depends on.
 *
 * A row of a workflow's lane names its writer as that one subagent of that
 * run (D488, D560): the writer is the subagent's own (`workflowSubagentWriterOf`),
 * never the agent type every default subagent shares, and the row carries
 * the run it belongs to (`_writer_run`).
 */
import { RUN_OPEN_KIND, RUN_CLOSE_KIND, RUN_META_KEY } from './run-kinds.js'
import { type RegistryHandle } from './persistence/session-registry.js'

// The writer and run of a workflow subagent's rows are spelled once, in the
// registry's leaf module, so the tools door's stamp reads them too.
export { workflowSubagentWriterOf, workflowRunOfLane, hasWorkflowLanes, agentStampOf } from './persistence/session-registry.js'

// ── Names ──────────────────────────────────────────────────────────

/** The client's tool that launches a dynamic workflow. */
export const WORKFLOW_TOOL_NAME = 'Workflow'

/** The agent type a default workflow subagent reports (D612: assumed,
 *  seen on Claude Code 2.1.327, not documented). */
export const WORKFLOW_SUBAGENT_TYPE = 'workflow-subagent'

/** How a workflow's run was opened (runs.ts OPENED_VIA_KEY): at its
 *  launch, seen by the hooks. */
export const OPENED_VIA_WORKFLOW = 'workflow-launch'

/** What closed a workflow's run (D517, D540): the workflow finishing, its
 *  result arriving. No agent is named as its closer. */
export const CLOSED_VIA_KEY = 'closed_via'
export const CLOSED_BY_WORKFLOW_FINISHING = 'workflow-finished'

/** The close row's reason, and its line (runs.ts runCloseLine names a
 *  closer; this one names none, D517). */
export const WORKFLOW_FINISHED_REASON = 'the workflow finished'
export function workflowRunCloseLine(run: string): string {
  return `run ${run} closed by the workflow finishing; no agent closed it`
}

/** The launch's facts on the run's open row, as the client gave them. */
export const WORKFLOW_LABEL_KEY = 'label'
export const WORKFLOW_TASK_KEY = 'task_id'
export const WORKFLOW_LAUNCH_CALL_KEY = 'launch_tool_use_id'
export const WORKFLOW_TRANSCRIPT_DIR_KEY = 'transcript_dir'
/** The client's status word on the result, kept as the client's on the
 *  close row (extra detail, D529). */
export const CLIENT_STATUS_KEY = 'client_status'

/** The registry column naming the workflow run a subagent is a lane of
 *  (migration 039). Apart from the leg's `run`: a briefed subagent of a
 *  workflow belongs to both (D499). */
export const WORKFLOW_RUN_COLUMN: [name: string, decl: string] = ['workflow_run', 'TEXT']

export const WORKFLOW_RUN_INDEX_DDL =
  'CREATE INDEX IF NOT EXISTS idx_session_registry_workflow_run ON session_registry (workflow_run);'

/** The store's stamp naming the run a row's writer is a lane of (D560):
 *  store-only, like the rest of the writer stamp. */
export const WRITER_RUN_KEY = '_writer_run'

// ── What the client sent ───────────────────────────────────────────

export interface WorkflowLaunch {
  run: string
  taskId: string | null
  label: string | null
  transcriptDir: string | null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/** A workflow's launch, from the `Workflow` tool's result, or null for any
 *  other call or a result that launched nothing in the background. */
export function workflowLaunchOf(toolName: unknown, response: unknown): WorkflowLaunch | null {
  if (toolName !== WORKFLOW_TOOL_NAME) return null
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return null
  const r = response as Record<string, unknown>
  if (r['status'] !== 'async_launched' || r['taskType'] !== 'local_workflow') return null
  const run = str(r['runId'])
  if (run === null) return null
  return { run, taskId: str(r['taskId']), label: str(r['workflowName']), transcriptDir: str(r['transcriptDir']) }
}

export interface TaskNotification { taskId: string; toolUseId: string | null; status: string | null }

/** The client's notification that a background task ended, from a
 *  prompt, or null for a prompt that is not one. */
export function taskNotificationOf(prompt: unknown): TaskNotification | null {
  if (typeof prompt !== 'string' || !prompt.trimStart().startsWith('<task-notification>')) return null
  const tag = (name: string): string | null => {
    const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(prompt)
    return m ? str(m[1]!.trim()) : null
  }
  const taskId = tag('task-id')
  if (taskId === null) return null
  return { taskId, toolUseId: tag('tool-use-id'), status: tag('status') }
}

// ── Reads ──────────────────────────────────────────────────────────

interface Prepared { get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[] }
interface ReadHandle { prepare(sql: string): Prepared }

const OPEN_WHERE = `json_valid(metadata_json) AND json_extract(metadata_json, '$.kind') = '${RUN_OPEN_KIND}'`
  + ` AND json_extract(metadata_json, '$.opened_via') = '${OPENED_VIA_WORKFLOW}'`
const NOT_CLOSED = `NOT EXISTS (SELECT 1 FROM nodes c WHERE json_valid(c.metadata_json)
    AND json_extract(c.metadata_json, '$.${RUN_META_KEY}') = json_extract(o.metadata_json, '$.${RUN_META_KEY}')
    AND json_extract(c.metadata_json, '$.kind') = '${RUN_CLOSE_KIND}')`

/** The workflow runs a session launched that are still open, oldest
 *  first. */
export function openWorkflowRunsOf(db: ReadHandle, sessionId: string): string[] {
  return (db.prepare(
    `SELECT json_extract(o.metadata_json, '$.${RUN_META_KEY}') AS run FROM nodes o
      WHERE o.session_key = ? AND ${OPEN_WHERE.replace(/metadata_json/g, 'o.metadata_json')} AND ${NOT_CLOSED}
      ORDER BY o.created_at, o.rowid`,
  ).all(sessionId) as Array<{ run: string }>).map((r) => r.run)
}

/** The workflow run a task id names: the run whose launch gave the client
 *  that task, in whichever session it was launched. */
export function workflowRunOfTask(db: ReadHandle, taskId: string): string | null {
  const r = db.prepare(
    `SELECT json_extract(o.metadata_json, '$.${RUN_META_KEY}') AS run FROM nodes o
      WHERE ${OPEN_WHERE.replace(/metadata_json/g, 'o.metadata_json')} AND json_extract(o.metadata_json, '$.${WORKFLOW_TASK_KEY}') = ?
      ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1`,
  ).get(taskId) as { run: string } | undefined
  return r?.run ?? null
}

/** Name the run a subagent is a lane of, on its registration. */
export function joinWorkflowRun(db: RegistryHandle, sessionId: string, agentId: string, run: string): void {
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, sessionId, agentId)
}
