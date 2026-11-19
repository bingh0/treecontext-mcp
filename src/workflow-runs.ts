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
 * A subagent whose start is written before its launch (the two hooks can
 * run at once) is joined at the open only if it started inside the
 * launch's own turn, read from the session's newest prompt (turnStartOf).
 * Where the session holds no prompt the open joins none: it fails closed,
 * since without the turn it cannot tell the launch's subagent from a
 * stopped workflow's still running, and a lane left naming no run is a
 * smaller error than one filed under another workflow's run.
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
import { registryChainOf, type RegistryHandle } from './persistence/session-registry.js'
import { settleLiveLanesOfRun, unsettleLanesOfRun, noticedByUnlisted } from './subagent-endings.js'

// The writer and run of a workflow subagent's rows are spelled once, in the
// registry's leaf module, so the tools door's stamp reads them too.
export { workflowSubagentWriterOf, workflowRunOfLane, workflowLaneOf, hasWorkflowLanes, agentStampOf } from './persistence/session-registry.js'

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
 *  closer; this one names none, D517). Only the client's own `completed`
 *  says the workflow finished; any other status the client gave is said
 *  as the client's word, never read into "finished" (the run still closes:
 *  the client said its task is over). */
export const WORKFLOW_FINISHED_REASON = 'the workflow finished'
export const CLIENT_COMPLETED_STATUS = 'completed'
/** closed_via when the client's status was not `completed`. */
export const CLOSED_BY_WORKFLOW_RESULT = 'workflow-result'
export function workflowRunCloseReason(status: string | null): string {
  return status === CLIENT_COMPLETED_STATUS ? WORKFLOW_FINISHED_REASON
    : `its result arrived with the client's status ${status === null ? '(none given)' : JSON.stringify(status)}`
}
export function workflowRunCloseLine(run: string, status: string | null = CLIENT_COMPLETED_STATUS): string {
  return status === CLIENT_COMPLETED_STATUS
    ? `run ${run} closed by the workflow finishing; no agent closed it`
    : `run ${run} closed when its result arrived, the client's status ${status === null ? '(none given)' : JSON.stringify(status)}; no agent closed it`
}

/** The launch's facts on the run's open row, as the client gave them. */
export const WORKFLOW_LABEL_KEY = 'label'
export const WORKFLOW_TASK_KEY = 'task_id'
export const WORKFLOW_LAUNCH_CALL_KEY = 'launch_tool_use_id'
export const WORKFLOW_TRANSCRIPT_DIR_KEY = 'transcript_dir'
/** The launching session's transcript path, from the launch's payload: the
 *  client's run file sits beside it (D611, extra detail). */
export const WORKFLOW_SESSION_TRANSCRIPT_KEY = 'session_transcript'
/** The client's status word on the result, kept as the client's on the
 *  close row (extra detail, D529). */
export const CLIENT_STATUS_KEY = 'client_status'

/** The registry column naming the workflow run a subagent is a lane of
 *  (migration 039). Apart from the leg's `run`: a briefed subagent of a
 *  workflow belongs to both (D499). */
export const WORKFLOW_RUN_COLUMN: [name: string, decl: string] = ['workflow_run', 'TEXT']

export const WORKFLOW_RUN_INDEX_DDL =
  'CREATE INDEX IF NOT EXISTS idx_session_registry_workflow_run ON session_registry (workflow_run);'

/**
 * Every launch of a workflow, by the task id the client gave it (migration
 * 039): a relaunch (`resumeFromRunId`) keeps the run's id and gets a new
 * task id (D524), so a run may have several. Its result's notification
 * names the task, and the lookup by task id is the table's key, one
 * indexed read for any notification, a workflow's or not. What the
 * client's own events say of each launch is kept here as facts, never as a
 * reading: when its result arrived (`ended_at`, the client's status), and
 * when a list of the client's background tasks (a Stop's or a
 * SubagentStop's `background_tasks`) first no longer named it
 * (`unlisted_at`, with the event that said so). A launch with neither is
 * one a new subagent of its session may belong to; what a run whose launch
 * the client stopped listing reads as is not decided here (D610).
 *
 * Bounded by a stated rule: one row per launch the client reported, a few
 * hundred bytes, written by the hooks door at the launch and updated in
 * place; nothing else adds rows.
 */
export const WORKFLOW_LAUNCHES_TABLE = 'workflow_launches'
export const WORKFLOW_LAUNCHES_DDL = `
CREATE TABLE IF NOT EXISTS workflow_launches (
  task_id TEXT PRIMARY KEY,
  run TEXT NOT NULL,
  session_id TEXT NOT NULL,
  launched_at REAL NOT NULL,
  launch_tool_use_id TEXT,
  ended_at REAL,
  client_status TEXT,
  unlisted_at REAL,
  unlisted_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_workflow_launches_run ON workflow_launches (run);
CREATE INDEX IF NOT EXISTS idx_workflow_launches_session ON workflow_launches (session_id, launched_at);
`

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

const hasLaunches = (db: ReadHandle): boolean => {
  try { return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '${WORKFLOW_LAUNCHES_TABLE}'`).get() !== undefined } catch { return false }
}
const inList = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/**
 * The workflow runs a new subagent of a session may belong to, oldest
 * launch first: those launched in the session or in a session it continues
 * across a /clear (D489) whose launch has neither had its result nor been
 * dropped from the client's list of background tasks. A run of a launch
 * the client stopped without a notification (TaskStop, `x` in its view) is
 * then no longer one, though nothing has closed it (D610 reads it).
 */
export function joinableWorkflowRunsOf(db: RegistryHandle, sessionId: string): string[] {
  if (!hasLaunches(db)) return []
  const chain = registryChainOf(db, sessionId)
  const rows = db.prepare(
    `SELECT run, MIN(launched_at) AS at FROM workflow_launches WHERE session_id IN (${inList(chain.length)})
        AND ended_at IS NULL AND unlisted_at IS NULL GROUP BY run ORDER BY at, run`,
  ).all(...chain) as Array<{ run: string }>
  return rows.map((r) => r.run)
}

/** The workflow run a task id names, by the table's key, or null: a
 *  notification of any other task (a background Agent-tool subagent, a
 *  shell) costs this one indexed read. */
export function workflowRunOfTask(db: ReadHandle, taskId: string): string | null {
  if (!hasLaunches(db)) return null
  const r = db.prepare('SELECT run FROM workflow_launches WHERE task_id = ?').get(taskId) as { run: string } | undefined
  return r?.run ?? null
}

/** The task ids a list of the client's background tasks names as
 *  workflows, or null when the event carries no such list. */
export function listedWorkflowTasksOf(payload: Record<string, unknown>): string[] | null {
  const list = payload['background_tasks']
  if (!Array.isArray(list)) return null
  return list.flatMap((t) => (t !== null && typeof t === 'object' && typeof (t as Record<string, unknown>)['id'] === 'string' ? [String((t as Record<string, unknown>)['id'])] : []))
}

/**
 * A list of the client's background tasks seen at a Stop or a SubagentStop
 * of a session, `at` the moment its event happened (its hook's start, never
 * when the hook got round to the list):
 *  - each launch of the session (and of the sessions it continues) with no
 *    result yet, written BEFORE that moment and not named in the list, is
 *    recorded as unlisted, by that event, once. A launch written after the
 *    event happened is not judged by it: the list may have been taken before
 *    the task existed (a subagent's stop handled after a launch it raced);
 *  - each launch the list names that an EARLIER event recorded as unlisted
 *    is listed again: the client still runs it, so a stale list never
 *    unlists a live workflow for good. `unlisted_at` is cleared and
 *    `unlisted_by` keeps the trace, `<event> at <moment>, named again by
 *    <event> at <moment>`: a launch with an `unlisted_by` and no
 *    `unlisted_at` was once dropped from a list and named again.
 * No close row and no reading of the run (D610 is the continuity unit's);
 * the lanes of a run none of whose launches is live any more are settled
 * (below). Returns how many launches the list dropped.
 */
export function noteListedTasks(db: RegistryHandle, sessionId: string, listed: readonly string[], at: number, by: string): number {
  if (!hasLaunches(db)) return 0
  const chain = registryChainOf(db, sessionId)
  if (listed.length > 0) {
    // A run whose lanes an earlier list settled (below) gets them back: the
    // client still runs it (no settlement is final, D608's rule).
    const relisted = db.prepare(
      `SELECT run, unlisted_at, unlisted_by FROM workflow_launches WHERE session_id IN (${inList(chain.length)}) AND unlisted_at IS NOT NULL
          AND unlisted_at < ? AND task_id IN (${inList(listed.length)})`,
    ).all(...chain, at, ...listed) as Array<{ run: string; unlisted_at: number; unlisted_by: string }>
    db.prepare(
      `UPDATE workflow_launches SET unlisted_by = unlisted_by || ' at ' || unlisted_at || ', named again by ' || ? || ' at ' || ?, unlisted_at = NULL
        WHERE session_id IN (${inList(chain.length)}) AND unlisted_at IS NOT NULL AND unlisted_at < ? AND task_id IN (${inList(listed.length)})`,
    ).run(by, at, ...chain, at, ...listed)
    for (const l of relisted) unsettleLanesOfRun(db, l.run, { at: l.unlisted_at, by: noticedByUnlisted(l.unlisted_by) })
  }
  const dropped = db.prepare(
    `SELECT task_id, run, session_id FROM workflow_launches WHERE session_id IN (${inList(chain.length)})
        AND ended_at IS NULL AND unlisted_at IS NULL AND launched_at < ?${listed.length > 0 ? ` AND task_id NOT IN (${inList(listed.length)})` : ''}`,
  ).all(...chain, at, ...listed) as Array<{ task_id: string; run: string; session_id: string }>
  const r = db.prepare(
    `UPDATE workflow_launches SET unlisted_at = ?, unlisted_by = ? WHERE session_id IN (${inList(chain.length)})
        AND ended_at IS NULL AND unlisted_at IS NULL AND launched_at < ?${listed.length > 0 ? ` AND task_id NOT IN (${inList(listed.length)})` : ''}`,
  ).run(at, by, ...chain, at, ...listed) as { changes?: number }
  // D610's settling, the part of it this unit needs (D536: none left
  // running): a run none of whose launches is live any more stopped
  // before finishing, and its lanes still live sent no stop event; they
  // are settled at the moment the list showed it, by the list. Only where
  // the list is the launching session's own: a session that began after a
  // /clear may not list a workflow its predecessor launched (D610, not
  // probed), and its lanes stay as they were.
  const runs = new Set(dropped.filter((d) => d.session_id === sessionId).map((d) => d.run))
  for (const run of runs) {
    const live = db.prepare('SELECT 1 FROM workflow_launches WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1').get(run)
    if (live === undefined) settleLiveLanesOfRun(db, run, { at, by: noticedByUnlisted(by) })
  }
  return r.changes ?? 0
}

/** Name the run a subagent is a lane of, on its registration. */
export function joinWorkflowRun(db: RegistryHandle, sessionId: string, agentId: string, run: string): void {
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, sessionId, agentId)
}

/**
 * The moment the session's turn that holds `at` began: its newest prompt
 * at or before `at` (the session's own, staged by the UserPromptSubmit
 * hook, kept a day; or drained), in the session or one it continues. Null
 * when no prompt of the session is held.
 */
export function turnStartOf(db: ReadHandle, sessionId: string, at: number): number | null {
  const chain = registryChainOf(db as RegistryHandle, sessionId)
  let best: number | null = null
  try {
    const r = db.prepare(
      `SELECT MAX(timestamp) AS t FROM staging WHERE session_id IN (${inList(chain.length)}) AND role = 'user'
          AND agent_id IS NULL AND timestamp <= ?`,
    ).get(...chain, at) as { t: number | null } | undefined
    if (r?.t != null) best = r.t
  } catch { /* no staging */ }
  try {
    const r = db.prepare(
      `SELECT MAX(created_at) AS t FROM nodes WHERE session_key IN (${inList(chain.length)}) AND source_label = 'auto-capture'
          AND json_extract(metadata_json, '$.role') = 'user' AND created_at <= ?`,
    ).get(...chain, at) as { t: number | null } | undefined
    if (r?.t != null && (best === null || r.t > best)) best = r.t
  } catch { /* no journal */ }
  return best
}
