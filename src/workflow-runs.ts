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
 *    than one (or a named agent type, or a second launch in the same turn)
 *    nothing at the start says which, and it is a lane of its own whose run
 *    is not yet known until its stop's transcript path or the client's run
 *    file places it (D669, placementOf below), never a guessed run;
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
import { lstatSync, readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { forgetDefaultAgents } from './field-check-marks.js'
import { dbg } from './debug.js'
import { WORKFLOW_TOOL_NAME, TASK_NOTIFICATION_OPEN, workflowLaunchOf, type WorkflowLaunch } from './door-tools.js'
import { movedFromOf } from './fork-owner.js'
import { forkLinkOf, movedNow } from './persistence/fork-links.js'
import { registryChainOf, registrationHeldOf, hasCarrier, heldBySql, CARRIER_COLUMN, SESSION_LINK_PREFIX, hasWorkflowPlacement, hasWorkflowLanes, hasWorkflowCandidates, workflowLaneStateOf, agentStampOf, WORKFLOW_SUBAGENT_AGENT_TYPE, type RegistryHandle } from './persistence/session-registry.js'
import { settleLiveLanesOfRun, settleSubagent, NOTICED_BY_CANDIDATE_RUNS_ENDED, unsettleLanesOfRun, noticedByUnlisted, laneNoticerOfUnlisted, readClientFile, runFileCandidates, sessionsContinuing, confinedUnder, PLACED_BY_WORDS, RUN_NOT_YET_KNOWN, RUN_FILE_MAX_BYTES } from './subagent-endings.js'
import { RUN_OPEN_KIND, FIRST_MOMENT_KIND, SEND_BACK_KIND, SUBAGENT_SUMMARY_KIND, RESUMED_KIND } from './run-kinds.js'
import { turnBoundarySql } from './persistence/capture-marks.js'

// The writer and run of a workflow subagent's rows are spelled once, in the
// registry's leaf module, so the tools door's stamp reads them too.
export { workflowSubagentWriterOf, workflowRunOfLane, workflowLaneOf, hasWorkflowLanes, agentStampOf } from './persistence/session-registry.js'

// ── Names ──────────────────────────────────────────────────────────

/** The client's tool that launches a dynamic workflow (door-tools.ts owns
 *  it, a leaf the tool hook reads without this module, #65). */
export { WORKFLOW_TOOL_NAME }

/** The agent type a default workflow subagent reports (D612: assumed,
 *  seen on Claude Code 2.1.327, not documented). */
export const WORKFLOW_SUBAGENT_TYPE = WORKFLOW_SUBAGENT_AGENT_TYPE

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

// A workflow's launch, from the `Workflow` tool's result (door-tools.ts
// owns the reading, #65).
export { workflowLaunchOf, type WorkflowLaunch }

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

export interface TaskNotification { taskId: string; toolUseId: string | null; status: string | null }

/** The client's notification that a background task ended, from a
 *  prompt, or null for a prompt that is not one: its fields, as
 *  readTaskNotificationOf reads them from the notification's head. */
export function taskNotificationOf(prompt: unknown): TaskNotification | null {
  return readTaskNotificationOf(prompt)?.done ?? null
}

/** The client's own counts of a workflow's subagents, from its `<usage>`
 *  element: how many it ran, and how many gave a reply. */
export interface NotificationUsage { count: number | null; done: number | null }

/** A task notification as read from what only the client can write: its
 *  head, and its tail usage (readTaskNotificationOf). */
export interface ReadNotification {
  done: TaskNotification
  /** The client's usage, the tail's (null where the prompt has none). */
  usage: NotificationUsage | null
  /** A workflow's notification by the client's tail usage alone: it holds
   *  `<agent_count>`, which no Agent-tool subagent's usage does. */
  workflow: boolean
  /** The text of the prompt's one `<diagnostics>` element, where it has
   *  exactly one and ends with the client's closing tag; null otherwise.
   *  Trusted only for a workflow's notification (by its launch, or by
   *  `workflow`): the client always writes one there, so a forged copy
   *  makes two and this reads null. */
  diagnostics: string | null
  /** How many `<task-notification>` openings the prompt holds, the first
   *  included. More than one is a prompt that APPEARS to hold more than one
   *  notification (only the first is read): a second may be the client's,
   *  or text a subagent or a script wrote that quotes the tag, which the
   *  text cannot tell apart. */
  notifications: number
}

const NOTE_OPEN = TASK_NOTIFICATION_OPEN
const NOTE_CLOSE = '</task-notification>'
const USAGE_OPEN = '<usage>'
const USAGE_CLOSE = '</usage>'
/** Where a notification's head ends: the first element whose text is not
 *  the client's own fields (the summary quotes the workflow script's
 *  description; the result, the failures, a subagent's or the script's
 *  words), or the client's later elements, or the closing tag. */
const HEAD_ENDS = ['<summary>', '<note>', '<result>', '<diagnostics>', '<failures>', USAGE_OPEN, NOTE_CLOSE]

const occurrences = (s: string, tag: string): number => s.split(tag).length - 1

/** Where the first of two notifications ends: the client's usage closing,
 *  the notification's own closing tag, and another notification opening. */
const FIRST_BOUNDARY = new RegExp(`${USAGE_CLOSE}\\s*${NOTE_CLOSE}\\s*${NOTE_OPEN}`)

/**
 * A prompt's task notification, read only from the two regions the client
 * alone writes (recorded, 2.1.327 and 2.1.328, all 32 notifications: a
 * workflow's is `<task-notification>`, task-id, tool-use-id, output-file,
 * status, then summary, result, diagnostics, [failures], usage, and the
 * closing tag; an Agent-tool subagent's the same head, summary, [note],
 * [result], [usage]). Model-written text (the summary's description, a
 * note, a result, the failures) sits between them, never before the head
 * or after the client's usage. Null for a prompt that does not open with
 * the notification's tag.
 *  - One notification per prompt: nothing after the first is ever read as
 *    another; `notifications` counts the openings so a prompt that appears
 *    to hold more can be noted (the doctor says "appears to": it cannot
 *    tell a second notification from text that quotes the tag).
 *  - The head: the task id, tool-use id and status, the first of each
 *    before the summary (HEAD_ENDS).
 *  - The tail: the client's usage is the LAST `<usage>` opening in the
 *    prompt whose `</usage>` is followed by nothing but whitespace and the
 *    closing tag at the prompt's end; its fields are read inside it alone.
 *    A usage written in model text is followed by the client's own
 *    elements, so it is never the tail. A prompt not ending with the
 *    closing tag (text after it) has no tail.
 *  - Whether it is a workflow's: its tail usage holds `<agent_count>`.
 *  - The diagnostics: the one element, where the prompt holds exactly one
 *    opening and one closing tag and has its tail anchor (see
 *    ReadNotification.diagnostics).
 */
export function readTaskNotificationOf(prompt: unknown): ReadNotification | null {
  if (typeof prompt !== 'string') return null
  const start = prompt.length - prompt.trimStart().length
  if (!prompt.startsWith(NOTE_OPEN, start)) return null
  const body = start + NOTE_OPEN.length
  const ends = HEAD_ENDS.map((t) => prompt.indexOf(t, body)).filter((i) => i !== -1)
  const headEnd = ends.length > 0 ? Math.min(...ends) : prompt.length
  const head = prompt.slice(body, headEnd)
  const tag = (name: string): string | null => {
    const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(head)
    return m ? str(m[1]!.trim()) : null
  }
  const taskId = tag('task-id')
  if (taskId === null) return null
  const done: TaskNotification = { taskId, toolUseId: tag('tool-use-id'), status: tag('status') }
  const notifications = occurrences(prompt, NOTE_OPEN)
  const trimmed = prompt.trimEnd()
  if (!trimmed.endsWith(NOTE_CLOSE) || trimmed.length - NOTE_CLOSE.length < headEnd) return { done, usage: null, workflow: false, diagnostics: null, notifications }
  let inner = trimmed.slice(0, trimmed.length - NOTE_CLOSE.length).trimEnd()
  // A prompt that appears to hold more than one notification: the first's
  // own usage is the one before the first place the client's structure shows
  // a notification closing and another opening (its usage, its closing tag,
  // the next opening tag). A close inside model text (a result quoting the
  // tags) has no usage before it, so it ends nothing and the prompt's tail
  // stays the one read, as before. Where no such boundary is found the tail
  // is the only usage there is to read.
  if (notifications > 1) {
    const boundary = FIRST_BOUNDARY.exec(prompt.slice(headEnd))
    if (boundary !== null) inner = prompt.slice(0, headEnd + boundary.index + USAGE_CLOSE.length)
  }
  let usageText: string | null = null
  if (inner.endsWith(USAGE_CLOSE)) {
    const open = inner.lastIndexOf(USAGE_OPEN)
    const text = open >= headEnd ? inner.slice(open + USAGE_OPEN.length, inner.length - USAGE_CLOSE.length) : null
    if (text !== null && !text.includes(USAGE_CLOSE)) usageText = text
  }
  const num = (t: string): number | null => {
    const m = usageText !== null ? new RegExp(`<${t}>\\s*(\\d+)\\s*</${t}>`).exec(usageText) : null
    return m ? Number(m[1]) : null
  }
  const dOpen = prompt.indexOf('<diagnostics>')
  const dClose = prompt.indexOf('</diagnostics>')
  const diagnostics = occurrences(prompt, '<diagnostics>') === 1 && occurrences(prompt, '</diagnostics>') === 1 && dOpen >= headEnd && dClose > dOpen
    ? prompt.slice(dOpen + '<diagnostics>'.length, dClose) : null
  return {
    done,
    usage: usageText !== null ? { count: num('agent_count'), done: num('agents_done') } : null,
    workflow: usageText !== null && usageText.includes('<agent_count>'),
    diagnostics,
    notifications,
  }
}

/** Whether a notification is a workflow's where no launch row decides it:
 *  by the client's tail usage alone (readTaskNotificationOf). Nothing in
 *  the summary, a note, the result, the diagnostics or the failures makes
 *  it one. */
export function isWorkflowNotification(r: ReadNotification): boolean {
  return r.workflow
}

/** The run id the client's diagnostics name (recorded, 2.1.327 and 2.1.328:
 *  the per-agent results file `…/subagents/workflows/<run>/journal.jsonl`,
 *  else `resumeFromRunId: '<run>'`), or null where they name none. Read
 *  only from a workflow's notification's diagnostics. */
export function workflowRunIdOfDiagnostics(diagnostics: string | null): string | null {
  if (diagnostics === null) return null
  const m = /\/subagents\/workflows\/([A-Za-z0-9_.-]{1,200})\/journal\.jsonl/.exec(diagnostics) ?? /resumeFromRunId: '([A-Za-z0-9_.-]{1,200})'/.exec(diagnostics)
  return m ? m[1]! : null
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
 * launch first: those whose launch the session holds (D1020: its own not
 * carried on, and those a /clear carried to it, D966; a store below
 * migration 050, those launched in the session or in a session it
 * continues across a /clear, D489) whose launch has neither had its result
 * nor been dropped from the client's list of background tasks. A run of a
 * launch the client stopped without a notification (TaskStop, `x` in its
 * view) is then no longer one, though nothing has closed it (D610 reads it).
 *
 * `at`, the moment of the event that asks (a start, a launch's open), read
 * in the events' order (D988): a launch of the session that a /clear carried
 * on is still the session's for an event whose moment came before that
 * link's successor started (the first successor linked from the session
 * that started at or after the launch), as for a start that waited beside
 * the store while the link was recorded and is replayed after it. So is a
 * launch of a session before it on its /clear line that the line's links
 * carried to it (N F-9, D988 "on down the line", D1020): one made by the
 * start of that session's next on the line (what that link carried, D966),
 * a hop at a time, and the walk stops at a hop whose next session's start
 * the store does not hold (it cannot tell what that link carried). Such a
 * launch counts only while a session continuing this one holds it: a
 * session cleared, resumed and cleared again has two continuations, and
 * the hop's bound alone would also take a launch the other one holds.
 */
export function joinableWorkflowRunsOf(db: RegistryHandle, sessionId: string, at?: number): string[] {
  if (!hasLaunches(db)) return []
  const held = hasCarrier(db)
  const scope = held ? [sessionId, sessionId] : registryChainOf(db, sessionId)
  const prefixEnd = SESSION_LINK_PREFIX.slice(0, -1) + String.fromCharCode(SESSION_LINK_PREFIX.charCodeAt(SESSION_LINK_PREFIX.length - 1) + 1)
  const hops = held && at !== undefined ? carriedDownTheLine(db, sessionId) : []
  // A hop's launch counts only while a session continuing this one holds it: the other continuation of a session cleared twice holds its own (D1020).
  const onward = hops.length > 0 ? sessionsContinuing(db, sessionId) : []
  const hopHeld = hops.length > 0 ? ` AND l.${CARRIER_COLUMN} IN (${inList(onward.length)})` : ''
  const beforeItsLink = held && at !== undefined
    ? ` OR ((l.session_id = ?${hops.length > 0 ? ` OR ((${hops.map(() => '(l.session_id = ? AND l.launched_at <= ?)').join(' OR ')})${hopHeld})` : ''}) AND l.${CARRIER_COLUMN} IS NOT NULL AND ? < IFNULL((SELECT MIN(r.started_at) FROM store_config c
          JOIN session_registry r ON r.session_id = substr(c.key, ${SESSION_LINK_PREFIX.length + 1}) AND r.agent_id = ''
         WHERE c.key >= ? AND c.key < ? AND c.value = ? AND r.started_at >= l.launched_at), -1e308))`
    : ''
  const rows = db.prepare(
    `SELECT l.run AS run, MIN(l.launched_at) AS at FROM workflow_launches l WHERE (${held ? heldBySql('l.') : `l.session_id IN (${inList(scope.length)})`}${beforeItsLink})
        AND l.ended_at IS NULL AND l.unlisted_at IS NULL GROUP BY l.run ORDER BY at, run`,
  ).all(...scope, ...(beforeItsLink !== '' ? [sessionId, ...hops.flatMap((h) => [h.session, h.by]), ...onward, at, SESSION_LINK_PREFIX, prefixEnd, JSON.stringify(sessionId)] : [])) as Array<{ run: string }>
  return rows.map((r) => r.run)
}

/** The sessions before `sessionId` on its /clear line, each with the start
 *  of its next session on the line: a launch of it made by then is one that
 *  link carried on towards `sessionId` (N F-9). Stops at a hop whose next
 *  session has no self row. */
function carriedDownTheLine(db: RegistryHandle, sessionId: string): Array<{ session: string; by: number }> {
  const chain = registryChainOf(db, sessionId)
  const start = db.prepare("SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''")
  const out: Array<{ session: string; by: number }> = []
  for (let i = 1; i < chain.length; i++) {
    const next = start.get(chain[i - 1]!) as { started_at: number } | undefined
    if (next === undefined) break
    out.push({ session: chain[i]!, by: next.started_at })
  }
  return out
}

/** The sessions whose launches a notification arriving in `sessionId` may
 *  name: the session and those it continues across a /clear (D489); a
 *  store below migration 050 reads the same chain for
 *  joinableWorkflowRunsOf. */
export function launchSessionsOf(db: ReadHandle, sessionId: string): string[] {
  return registryChainOf(db as RegistryHandle, sessionId)
}

/** The workflow run a task id names, by the table's key, among the launches
 *  of the notifying session and the sessions it continues, or null: a
 *  notification of any other task (a background Agent-tool subagent, a
 *  shell) costs this one indexed read, and a task id of another session's
 *  launch is never this session's to close or describe. */
export function workflowRunOfTask(db: ReadHandle, taskId: string, sessionId: string): string | null {
  if (!hasLaunches(db)) return null
  // The chain, not the holder (R-14): a task id is unique and its result arrives in the process that runs it; the holder would lose a replayed result of an ended, uncarried launch.
  const chain = launchSessionsOf(db, sessionId)
  const r = db.prepare(`SELECT run FROM workflow_launches WHERE task_id = ? AND session_id IN (${inList(chain.length)})`).get(taskId, ...chain) as { run: string } | undefined
  return r?.run ?? null
}

/** Whether a workflow's task or run is another session's: the journal holds
 *  a launch of the task, or a launch or a lane of the run, in a session
 *  outside the notifying session's /clear chain. Such a result is not this
 *  session's, never one whose launch the journal did not see. */
export function workflowOfOtherSession(db: ReadHandle, sessionId: string, taskId: string, run: string | null): boolean {
  // The chain, not the holder (R-14): a resumed earlier session runs in another process, so its work's notification never arrives here.
  const chain = launchSessionsOf(db, sessionId)
  const outside = `session_id NOT IN (${inList(chain.length)})`
  if (hasLaunches(db)) {
    if (db.prepare(`SELECT 1 FROM workflow_launches WHERE task_id = ? AND ${outside} LIMIT 1`).get(taskId, ...chain) !== undefined) return true
    if (run !== null && db.prepare(`SELECT 1 FROM workflow_launches WHERE run = ? AND ${outside} LIMIT 1`).get(run, ...chain) !== undefined) return true
  }
  if (run !== null && hasWorkflowLanes(db as RegistryHandle)) {
    if (db.prepare(`SELECT 1 FROM session_registry WHERE workflow_run = ? AND ${outside} LIMIT 1`).get(run, ...chain) !== undefined) return true
  }
  return false
}

/** The task ids a list of the client's background tasks names as
 *  workflows, or null when the event carries no such list. */
export function listedWorkflowTasksOf(payload: Record<string, unknown>): string[] | null {
  const list = payload['background_tasks']
  if (!Array.isArray(list)) return null
  return list.flatMap((t) => (t !== null && typeof t === 'object' && typeof (t as Record<string, unknown>)['id'] === 'string' ? [String((t as Record<string, unknown>)['id'])] : []))
}

/** The moment of the newest list of the client's background tasks that
 *  applied to a launch (D913, migration 051): one naming it, listed
 *  already or not, or one dropping it. Null on a launch no list has
 *  applied to since the column was added. */
export const WORKFLOW_LAUNCH_LIST_SEEN_COLUMN = 'list_seen_at'

/** The moment a launch was last named again after a list dropped it, from
 *  the trace `noteListedTasks` keeps in `unlisted_by` (`..., named again by
 *  <event> at <moment>`, the newest relist last), or null where it never
 *  was. Read only (D1550). */
export function namedAgainAtOf(unlistedBy: string | null): number | null {
  if (unlistedBy === null || !unlistedBy.includes(', named again by ')) return null
  const m = / at (-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)$/.exec(unlistedBy)
  return m !== null ? Number(m[1]) : null
}

/** The newest moment any launch of a run was named again after a list
 *  dropped it, of the launches `inScope` keeps (a namespace's sessions,
 *  workflow-run-census.ts namespaceOfRun), or null. Read only (D1550): the
 *  relist moves nothing else a run's census holds. */
export function runNamedAgainAt(db: ReadHandle, run: string, inScope: (session: string | null) => boolean): number | null {
  if (!hasLaunches(db)) return null
  const rows = db.prepare(`SELECT session_id, unlisted_by FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND unlisted_by IS NOT NULL`).all(run) as Array<{ session_id: string | null; unlisted_by: string | null }>
  const moments = rows.filter((r) => inScope(r.session_id)).flatMap((r) => { const t = namedAgainAtOf(r.unlisted_by); return t !== null ? [t] : [] })
  return moments.length > 0 ? Math.max(...moments) : null
}

/** One write transaction on a raw handle (inside a replay its BEGIN and
 *  COMMIT run as a savepoint, hooks/replay-context.ts), or the store's own
 *  where the handle is a Database; session-ends.ts inImmediate's shape,
 *  kept here: session-ends.ts reaches this module through subagent-endings.ts,
 *  and an import of it from here reads it before it has initialised. */
function inWriteTransaction<T>(db: RegistryHandle, fn: () => T): T {
  const store = db as { transaction?: (f: () => T, o: { mode: 'immediate' }) => T }
  if (typeof store.transaction === 'function') return store.transaction(fn, { mode: 'immediate' })
  const raw = db as unknown as { exec(sql: string): unknown }
  raw.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    raw.exec('COMMIT')
    return out
  } catch (err) {
    try { raw.exec('ROLLBACK') } catch { /* already rolled back */ }
    throw err
  }
}

const hasListSeen = (db: ReadHandle): boolean => {
  try { return (db.prepare(`PRAGMA table_info(${WORKFLOW_LAUNCHES_TABLE})`).all() as Array<{ name: string }>).some((c) => c.name === WORKFLOW_LAUNCH_LIST_SEEN_COLUMN) } catch { return false }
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
 *  - each launch the list names that an EARLIER event recorded as unlisted,
 *    and whose result has not arrived, is listed again: the client still
 *    runs it, so a stale list never unlists a live workflow for good.
 *    `unlisted_at` is cleared and `unlisted_by` keeps the trace, `<event> at
 *    <moment>, named again by <event> at <moment>`: a launch with an
 *    `unlisted_by` and no `unlisted_at` was once dropped from a list and
 *    named again. A launch whose result arrived is the result's (D615);
 *  - D913: a list applies to a launch only where it is newer than the
 *    newest list that applied to it before (`list_seen_at`), a list naming
 *    a launch already listed among them, and its moment is kept there. Two
 *    hooks may reach the store in either order: an older list that omits a
 *    workflow, landing after a newer one that named it, changes nothing.
 * One write transaction (a savepoint inside a replay): a launch's change
 * and its run's lanes' change land together or not at all, so a failure
 * between them never leaves a run unlisted with a lane live for good; the
 * client's run files are read before the write lock is taken, and what the
 * launches are is read again under it.
 * No close row and no reading of the run (D610 is the continuity unit's);
 * the lanes of a run none of whose launches is live any more are settled
 * (below). Returns how many launches the list dropped.
 */
export function noteListedTasks(db: RegistryHandle, sessionId: string, listed: readonly string[], at: number, by: string): number {
  if (!hasLaunches(db)) return 0
  // The launches this session's list judges: those it holds, as the /clear
  // link stored it (D966, migration 050: its own not carried on, and those
  // carried to it), never one another session holds (a launch its /clear
  // carried on, judged by its holder's list; one an earlier session of its
  // line began after the link, started again elsewhere, judged by that
  // session's). A store from before the carrier: its /clear chain.
  const held = hasCarrier(db)
  const scopeArgs = held ? [sessionId, sessionId] : registryChainOf(db, sessionId)
  const ofChain = held ? heldBySql() : `session_id IN (${inList(scopeArgs.length)})`
  // G-1 (D1100): with no launch of its own open, a list judges nothing; an
  // ordinary Stop (`background_tasks: []`) takes no write lock for it. A
  // launch it could judge was written by an earlier hook of its session.
  if (db.prepare(`SELECT 1 FROM workflow_launches WHERE ${ofChain} AND ended_at IS NULL LIMIT 1`).get(...scopeArgs) === undefined) return 0
  const named =`task_id IN (${inList(listed.length)})`
  const notNamed = listed.length > 0 ? ` AND task_id NOT IN (${inList(listed.length)})` : ''
  const seen = hasListSeen(db)
  // D913: only a list newer than the one the launch last answered to.
  const newer = seen ? ` AND COALESCE(${WORKFLOW_LAUNCH_LIST_SEEN_COLUMN}, -1) < ?` : ''
  const newerArgs = seen ? [at] : []
  const setSeen = seen ? `, ${WORKFLOW_LAUNCH_LIST_SEEN_COLUMN} = ?` : ''
  const relistable = `${ofChain} AND ended_at IS NULL AND unlisted_at IS NOT NULL AND unlisted_at < ? AND ${named}${newer}`
  const relistArgs = [...scopeArgs, at, ...listed, ...newerArgs]
  const droppable = `${ofChain} AND ended_at IS NULL AND unlisted_at IS NULL AND launched_at < ?${notNamed}${newer}`
  const dropArgs = [...scopeArgs, at, ...listed, ...newerArgs]
  // The run files a settling below may place lanes by, read before the
  // write lock (R6): of each run of this session's own launches this list
  // would drop.
  const files = new Map<string, RunFilesRead>()
  const candidates = db.prepare(`SELECT DISTINCT run FROM workflow_launches WHERE ${droppable} AND session_id = ?`).all(...dropArgs, sessionId) as Array<{ run: string }>
  for (const c of candidates) files.set(c.run, readRunFilesFor(db, c.run, sessionId))
  return inWriteTransaction(db, () => {
    if (listed.length > 0) {
      // A run whose lanes an earlier list settled (below) gets them back: the
      // client still runs it (no settlement is final, D608's rule).
      const relisted = db.prepare(`SELECT run, task_id, unlisted_at, unlisted_by FROM workflow_launches WHERE ${relistable}`)
        .all(...relistArgs) as Array<{ run: string; task_id: string; unlisted_at: number; unlisted_by: string }>
      // D524: the run's newest launch governs it; an earlier launch's result
      // settled its lanes only while that launch was not live.
      const newestOf = db.prepare('SELECT task_id FROM workflow_launches WHERE run = ? ORDER BY launched_at DESC, rowid DESC LIMIT 1')
      db.prepare(
        `UPDATE workflow_launches SET unlisted_by = unlisted_by || ' at ' || unlisted_at || ', named again by ' || ? || ' at ' || ?, unlisted_at = NULL${setSeen}
          WHERE ${relistable}`,
      ).run(by, at, ...newerArgs, ...relistArgs)
      for (const l of relisted) {
        const newest = (newestOf.get(l.run) as { task_id: string } | undefined)?.task_id === l.task_id
        unsettleLanesOfRun(db, l.run, { at: l.unlisted_at, by: laneNoticerOfUnlisted(l.unlisted_by), resultSince: newest })
      }
      // A launch the list names that was listed already: its moment kept,
      // so an older list landing later does not drop it (D913).
      if (seen) {
        db.prepare(`UPDATE workflow_launches SET ${WORKFLOW_LAUNCH_LIST_SEEN_COLUMN} = ? WHERE ${ofChain} AND ${named}${newer}`)
          .run(at, ...scopeArgs, ...listed, at)
      }
    }
    const dropped = db.prepare(`UPDATE workflow_launches SET unlisted_at = ?, unlisted_by = ?${setSeen} WHERE ${droppable} RETURNING run, session_id`)
      .all(at, by, ...newerArgs, ...dropArgs) as Array<{ run: string; session_id: string }>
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
      if (live !== undefined) continue
      // D669: a subagent its run file names is placed before the settling.
      placeFromRunFile(db, sessionId, at, files.get(run) ?? { files: new Map() })
      // D914: a later list naming the run may undo this settling, so a
      // reply a lane holds is kept for its stop (released at the result).
      settleLiveLanesOfRun(db, run, { at, by: noticedByUnlisted(by), keepReply: true })
      // The field check's mark of the run's launch has no result to wait for
      // (a run the client stopped listing is stopped unfinished): forgotten.
      forgetDefaultAgents(db, run)
    }
    return dropped.length
  })
}

/** Name the run a subagent is a lane of, on its registration, and what
 *  named it (migration 042, where the store has it). Every placement change
 *  marks the lane for the drain to stamp its rows anew (R1): a lane joined
 *  at its launch's open may already have drained rows stamped with no run,
 *  and nothing later need change its placement again. */
export function joinWorkflowRun(db: RegistryHandle, sessionId: string, agentId: string, run: string, by: PlacedBy, at: number): void {
  if (hasWorkflowPlacement(db)) {
    db.prepare('UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ? WHERE session_id = ? AND agent_id = ?').run(run, by, at, sessionId, agentId)
    return
  }
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, sessionId, agentId)
}

// ── Placing a lane whose run the documented rule cannot name (D668 to D671) ──

/**
 * What named the run a lane is a lane of (`workflow_placed_by`): its start,
 * where exactly one launch of its session was joinable (the documented list
 * of background tasks and the assumed type, D678, D612); its launch's open,
 * where its start ran before the launch's row; its stop event's transcript
 * path; the client's run file. The last two are the two signals of D669,
 * held as assumptions (D670): never documented, each watched in the field.
 */
export type PlacedBy = 'start' | 'launch' | 'stop-path' | 'run-file'
export const PLACED_BY_START: PlacedBy = 'start'
export const PLACED_BY_LAUNCH: PlacedBy = 'launch'
export const PLACED_BY_STOP_PATH: PlacedBy = 'stop-path'
export const PLACED_BY_RUN_FILE: PlacedBy = 'run-file'

export { PLACED_BY_WORDS, RUN_NOT_YET_KNOWN }

/**
 * The run a subagent's transcript path names, or null (D669, D670: assumed,
 * seen on Claude Code 2.1.328, never documented). A workflow's subagent's
 * stop event gives `agent_transcript_path` as
 * `<project dir>/<session>/subagents/workflows/<runId>/agent-<id>.jsonl`; an
 * Agent-tool subagent's sits at `.../<session>/subagents/agent-<id>.jsonl`,
 * under no run. The rule: the path is split on `/` or `\`, a run of
 * separators counting as one (so `a//b` is `a/b`; a trailing separator
 * leaves an empty last name); the LAST `subagents` name alone decides
 * (no earlier one is ever read: an outer directory that happens to be
 * named so is never taken for a run); it must be followed by `workflows`,
 * then the run, then at least one more non-empty name (the file). Null
 * otherwise, and for a run named empty, `.` or `..`.
 */
export function workflowRunOfTranscriptPath(path: unknown): string | null {
  if (typeof path !== 'string' || path === '') return null
  const parts = path.split(/[\\/]+/)
  const i = parts.lastIndexOf('subagents')
  if (i === -1 || parts[i + 1] !== 'workflows') return null
  const run = parts[i + 2]
  if (run === undefined || run === '' || run === '.' || run === '..') return null
  if (!parts.slice(i + 3).some((x) => x !== '')) return null
  return run
}

/** The evidence a lane's placement is decided from. */
export interface PlacementEvidence {
  /** The run the lane names now and what named it (null: none). */
  current: { run: string | null; by: PlacedBy | null }
  /** The run its stop event's transcript path names (workflowRunOfTranscriptPath), or null. */
  stopPath: string | null
  /** The runs whose client run file names it among the agents it started. */
  runFiles: readonly string[]
  /** The runs a launch of its session (or one it continues) opened. */
  launched: ReadonlySet<string>
}

/**
 * Where a lane goes, from the evidence, or null for no change (D669: never
 * a guessed run):
 *  1. its stop's transcript path names a run its session launched: that
 *     run, by the path, unless the lane already names it by its start, its
 *     launch or its path (one the run file placed there is said to be
 *     placed by the path, the lane's own signal). The path outranks a
 *     start's or a launch's join, which read only how many runs were open;
 *  2. otherwise a lane that names a run keeps it: a run file never moves a
 *     placed lane;
 *  3. otherwise exactly one launched run's file names it: that run, by the
 *     file; two runs' files naming it place it nowhere.
 * A run its session never launched places nothing, by either signal.
 */
export function placementOf(e: PlacementEvidence): { run: string; by: PlacedBy } | null {
  if (e.stopPath !== null && e.launched.has(e.stopPath)) {
    return e.current.run === e.stopPath && e.current.by !== PLACED_BY_RUN_FILE ? null : { run: e.stopPath, by: PLACED_BY_STOP_PATH }
  }
  if (e.current.run !== null) return null
  const runs = [...new Set(e.runFiles.filter((r) => e.launched.has(r)))]
  return runs.length === 1 ? { run: runs[0]!, by: PLACED_BY_RUN_FILE } : null
}

/** The runs a launch of the session or a session it continues opened. */
export function launchedRunsOf(db: RegistryHandle, sessionId: string): Set<string> {
  if (!hasLaunches(db)) return new Set()
  // The chain, not the holder (R-14): placement is by evidence that names the run, and an ended launch of the line still names its run.
  const chain = registryChainOf(db, sessionId)
  return new Set((db.prepare(`SELECT DISTINCT run FROM workflow_launches WHERE session_id IN (${inList(chain.length)})`).all(...chain) as Array<{ run: string }>).map((r) => r.run))
}

/** Mark a subagent a lane whose run is not yet known (D669): its rows are
 *  stamped with its own writer and no run until something places it, and
 *  the lane is marked for the drain to stamp anew whatever drained before
 *  (a type's writer, or a run a demoted join had named). `candidates`, the
 *  runs its session could hold it in now (R2), join those it names already
 *  (migration 043). One that names a run is left as it is: the caller
 *  clears a demoted join first. */
export function markWaiting(db: RegistryHandle, sessionId: string, agentId: string, at: number, candidates: readonly string[]): boolean {
  if (!hasWorkflowPlacement(db) || agentId === '') return false
  const withCandidates = hasWorkflowCandidates(db)
  const r = db.prepare(`SELECT workflow_run, workflow_wait, kind${withCandidates ? ', workflow_candidates' : ''} FROM session_registry WHERE session_id = ? AND agent_id = ?`)
    .get(sessionId, agentId) as { workflow_run: string | null; workflow_wait: number | null; kind: string | null; workflow_candidates?: string | null } | undefined
  if (!r || r.workflow_run !== null || r.kind === 'worker') return false
  const merged = [...new Set([...candidatesOf(r.workflow_candidates ?? null), ...candidates])]
  const was = r.workflow_wait === 1
  // The read above and this write are two statements: a start's hook runs
  // beside its launch's, and the launch's open may join the lane to its run
  // between them (seen with the two hooks at once, unit 4). The write holds
  // only while the lane still names no run, so a join made in between is
  // never left with a wait beside it; and never over the Agent tool's mark
  // (D1351: a subagent its result named is no workflow's lane), whether it
  // was there at the read or written since.
  const done = db.prepare(
    `UPDATE session_registry SET workflow_wait = 1${was ? '' : ', workflow_restamp = ?'}${withCandidates ? ', workflow_candidates = ?' : ''} WHERE session_id = ? AND agent_id = ? AND workflow_run IS NULL AND COALESCE(workflow_wait, -1) != ${AGENT_TOOL_NAMED_WAIT}`,
  ).run(...(was ? [] : [at]), ...(withCandidates ? [JSON.stringify(merged)] : []), sessionId, agentId) as { changes?: number | bigint }
  return !was && Number(done.changes ?? 1) > 0
}

/**
 * A subagent's start, as its lane's placement (D487, D488, D669, D671): a
 * default workflow subagent joins the one run its session may hold it in,
 * else waits with the runs it could be in; a named type started while a
 * workflow of its session is open waits too (`named`: the start may weigh
 * a named type). The runs read, for the start's line (D593).
 *
 * The read of the joinable runs and the write are two statements, and the
 * start's hook runs beside its launches' (unit 4): a second launch of the
 * same message may open between them, find this lane unplaced, see two
 * runs and mark it waiting. The join holds only while the lane names no
 * run and does not wait, so a placement by counting never lands over that
 * mark; one a launch's open or an authoritative signal made in between
 * stands. As markWaiting's own write is (choice 1 of unit 4's fixes: a
 * guarded statement, the way every other placement writer outside an
 * immediate transaction holds its write, never a write lock taken over a
 * read of the launches in a hook's budget).
 */
export function placeAtStart(db: RegistryHandle, sessionId: string, agentId: string, agentType: string | null, at: number, named: boolean): string[] {
  const open = agentType === WORKFLOW_SUBAGENT_TYPE || (agentType && named) ? joinableWorkflowRunsOf(db, sessionId, at) : []
  if (agentType === WORKFLOW_SUBAGENT_TYPE) {
    if (open.length === 1) {
      if (hasWorkflowPlacement(db)) {
        db.prepare(
          `UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ?
            WHERE session_id = ? AND agent_id = ? AND workflow_run IS NULL AND COALESCE(workflow_wait, 0) = 0`,
        ).run(open[0]!, PLACED_BY_START, at, sessionId, agentId)
      } else {
        db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ? AND workflow_run IS NULL').run(open[0]!, sessionId, agentId)
      }
    } else markWaiting(db, sessionId, agentId, at, open)
  } else if (open.length > 0) markWaiting(db, sessionId, agentId, at, open)
  return open
}

/** The runs a waiting lane names as its candidates (migration 043). */
function candidatesOf(json: string | null): string[] {
  if (json === null) return []
  try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}

/** Put a lane in a run on the evidence (placementOf), marking its earlier
 *  rows for the drain to stamp anew. */
function placeLane(db: RegistryHandle, regSession: string, agentId: string, run: string, by: PlacedBy, at: number): void {
  db.prepare(
    'UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ? WHERE session_id = ? AND agent_id = ?',
  ).run(run, by, at, regSession, agentId)
}

interface LaneReg { session_id: string; workflow_run: string | null; workflow_placed_by: string | null; kind: string | null }

/** A subagent's registration along the /clear chain, whatever its lane. */
function registrationOf(db: RegistryHandle, sessionId: string, agentId: string): LaneReg | null {
  // The chain, not the holder (R-14): an agent id is unique, and its stop arrives in the process that runs it.
  const q = db.prepare("SELECT session_id, workflow_run, workflow_placed_by, kind FROM session_registry WHERE session_id = ? AND agent_id = ? AND agent_id != ''")
  for (const s of registryChainOf(db, sessionId)) {
    const r = q.get(s, agentId) as LaneReg | undefined
    if (r) return r
  }
  return null
}

/**
 * A subagent's stop (D669): where its transcript path names a run its
 * session launched, its lane is that run's, whatever its start or its
 * launch read (two runs open, a named type, a start ahead of its launch).
 * A path naming no run, or a run no launch of the session opened, places
 * nothing (D670: the lane stays as it was), but one that contradicts a join
 * made by counting (its start's, its launch's open's) undoes that join: the
 * right run's launch was never recorded, so the count was a guess, and the
 * lane waits with the path's run as its one candidate (D669). A lane that
 * stands in no run waits for the path's run too, beside the candidates it
 * had, a named type's that no open workflow made wait included (never one
 * the Agent tool named, markWaiting): the run's launch, recorded later,
 * places it (placeLanesAwaitingLaunch). Returns the run it was placed in, or
 * null. A few indexed reads and one write (a second only where the launch
 * lands meanwhile): cheap in the stop's hook; its earlier rows are stamped
 * anew by the drain.
 */
export function placeAtStop(db: RegistryHandle, sessionId: string, agentId: string, transcriptPath: unknown, at: number): string | null {
  if (!hasWorkflowPlacement(db)) return null
  const stopPath = workflowRunOfTranscriptPath(transcriptPath)
  if (stopPath === null) return null
  const reg = registrationOf(db, sessionId, agentId)
  if (reg === null || reg.kind === 'worker') return null
  const launched = launchedRunsOf(db, sessionId)
  const to = placementOf({ current: { run: reg.workflow_run, by: (reg.workflow_placed_by as PlacedBy | null) }, stopPath, runFiles: [], launched })
  if (to !== null) {
    placeLane(db, reg.session_id, agentId, to.run, to.by, at)
    return to.run
  }
  if (reg.workflow_run === null) markWaiting(db, reg.session_id, agentId, at, [stopPath])
  else {
    if (reg.workflow_run === stopPath || launched.has(stopPath) || !joinedByCounting(reg.workflow_placed_by)) return null
    db.prepare(
      `UPDATE session_registry SET workflow_run = NULL, workflow_placed_by = NULL, workflow_wait = 1, workflow_restamp = ?${hasWorkflowCandidates(db) ? ', workflow_candidates = ?' : ''}
        WHERE session_id = ? AND agent_id = ? AND workflow_run = ?`,
    ).run(at, ...(hasWorkflowCandidates(db) ? [JSON.stringify([stopPath])] : []), reg.session_id, agentId, reg.workflow_run)
  }
  // The launch's hook may run beside this one: its open either finds the
  // lane waiting (placeLanesAwaitingLaunch) or is seen by this read.
  if (!launchedRunsOf(db, sessionId).has(stopPath)) return null
  placeLane(db, reg.session_id, agentId, stopPath, PLACED_BY_STOP_PATH, at)
  return stopPath
}

/** Whether a lane's run rests on how many runs were open alone: its start's
 *  count, its launch's open, or an earlier build's join that says nothing. */
function joinedByCounting(by: string | null): boolean {
  return by === null || by === PLACED_BY_START || by === PLACED_BY_LAUNCH
}

/**
 * A run's first launch recorded after a subagent of it had stopped: the lane
 * waiting with that run among its candidates is placed in it, by its stop's
 * path. Every other candidate is a run with a launch on record (a start's or
 * an open's count of the open runs), so a candidate whose first launch this
 * is was named by a stop (placeAtStop). A relaunch places nothing.
 */
export function placeLanesAwaitingLaunch(db: RegistryHandle, launch: { sessionId: string; run: string; taskId: string }, at: number): void {
  if (!hasWorkflowPlacement(db) || !hasWorkflowCandidates(db)) return
  if (db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND task_id != ? LIMIT 1`).get(launch.run, launch.taskId) !== undefined) return
  const sessions = [...new Set([...registryChainOf(db, launch.sessionId), ...sessionsContinuing(db, launch.sessionId)])]
  db.prepare(
    `UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ?
      WHERE session_id IN (${inList(sessions.length)}) AND workflow_wait = 1 AND workflow_run IS NULL AND workflow_candidates IS NOT NULL
        AND EXISTS (SELECT 1 FROM json_each(workflow_candidates) WHERE value = ?)`,
  ).run(launch.run, PLACED_BY_STOP_PATH, at, ...sessions, launch.run)
}

/** The client's run files read at one result or drop are bounded together
 *  (R6): at most this many bytes in all, each file at most
 *  RUN_FILE_MAX_BYTES; the closing run's file first, then the session's
 *  other joinable runs', then the other runs a waiting lane names. A file
 *  past what is left of the bound is not read: it is "unknown", as an
 *  absent one is. */
export const RUN_FILES_TOTAL_MAX_BYTES = 16 * 1024 * 1024

/** A run file as the placement reads it: the agents it says the run
 *  started. Null where it was not found (absent, unreadable, outside the
 *  session's own transcript directory, past the bound): unknown. */
export interface RunFileRead {
  run: string
  started: ReadonlySet<string>
  /** Whether the file reads as whole (C1): only a whole file's silence
   *  about a subagent is evidence that it was not the run's (R2); any file
   *  read places the subagents its complete `started` lines name. */
  whole: boolean
}

/**
 * Whether a run file's text reads as whole, as far as a file the client
 * may still be writing can (C1). No line marks a run file as ended: in the
 * recorded files (2.1.327, 2.1.328) the first line is always
 * `{"type":"launched"}` and the last is whichever agent's `result`,
 * `failed` or, for a run stopped or killed, `started` came last. So a
 * file is whole when it is non-empty, its first line is the `launched`
 * line, every line parses as JSON, and it ends with a newline (a line cut
 * mid-write has none). Anything else is unknown.
 */
export function runFileIsWhole(text: string): boolean {
  if (text === '' || !text.endsWith('\n')) return false
  const lines = text.slice(0, -1).split('\n')
  if (lines.some((l) => l.trim() === '')) return false
  try {
    if ((JSON.parse(lines[0]!) as Record<string, unknown>)['type'] !== 'launched') return false
    for (const l of lines) JSON.parse(l)
  } catch { return false }
  return true
}

/** What one result or drop read of the session's run files, before any
 *  write lock (R6): each run read, found or not. */
export interface RunFilesRead { files: Map<string, RunFileRead | null> }

/** The candidates where the client keeps a run's file, read from its open
 *  row (subagent-endings.ts runFileCandidates), or null. */
function runFileCandidatesOf(db: RegistryHandle, run: string): ReturnType<typeof runFileCandidates> {
  try {
    const r = db.prepare(
      `SELECT metadata_json FROM nodes WHERE json_valid(metadata_json) AND json_extract(metadata_json, '$.run') IS NOT NULL
          AND json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$.kind') = ?
          AND (session_key IS NULL OR substr(session_key, 1, 8) != 'handoff:') ORDER BY created_at, rowid LIMIT 1`,
    ).get(run, RUN_OPEN_KIND) as { metadata_json: string } | undefined
    if (!r) return null
    const meta = JSON.parse(r.metadata_json) as Record<string, unknown>
    const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
    return runFileCandidates({
      run, transcriptDir: str(meta[WORKFLOW_TRANSCRIPT_DIR_KEY]), sessionTranscript: str(meta[WORKFLOW_SESSION_TRANSCRIPT_KEY]), sessionId: str(meta['_cc_session_id']),
    })
  } catch { return null }
}

/**
 * Whether the client wrote the files of a run's subagents where its run
 * file belongs and wrote no run file there (the field check's sign, D656's
 * owner's addition of 2026-11-19): a regular `agent-*.jsonl` file sits in a
 * directory the run file is looked for in (the directories of the same
 * candidates readOneRunFile reads, confined as it reads), and no candidate
 * path holds anything at all (any kind of entry, of any size, counts as a
 * run file the journal could not read, which is no sign). False where the
 * launch left no candidate, where nothing of the subagents is there to show
 * the client still writes into that directory, or where anything cannot be
 * read: the sign is raised only on what is plainly seen.
 */
export function runFileMissingBesideSubagents(db: RegistryHandle, run: string): boolean {
  const c = runFileCandidatesOf(db, run)
  if (c === null) return false
  const paths = c.paths.filter((p) => workflowRunOfTranscriptPath(p) === run && confinedUnder(p, c.root))
  if (paths.length === 0) return false
  for (const p of paths) {
    try { lstatSync(p); return false } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return false }
  }
  for (const p of paths) {
    const dir = dirname(p)
    let names: string[]
    try { names = readdirSync(dir) } catch { continue }
    for (const n of names) {
      if (!/^agent-.+\.jsonl$/.test(n)) continue
      try { if (lstatSync(`${dir}/${n}`).isFile()) return true } catch { /* gone since listed */ }
    }
  }
  return false
}

/**
 * The affirmative of runFileMissingBesideSubagents: a candidate path of the
 * run's file, confined as that reads, holds an entry of any kind (lstat
 * finds it). The field check's run-file sign seen working again. False where
 * the launch left no candidate or nothing is found.
 */
export function runFileFound(db: RegistryHandle, run: string): boolean {
  const c = runFileCandidatesOf(db, run)
  if (c === null) return false
  for (const p of c.paths) {
    if (workflowRunOfTranscriptPath(p) !== run || !confinedUnder(p, c.root)) continue
    try { lstatSync(p); return true } catch { /* not there */ }
  }
  return false
}

/** One run's file, read as a file (readClientFile, under the session's own
 *  transcript directory) at a path whose run directory is the run's own
 *  (`.../workflows/<run>/journal.jsonl`), so another run's file is never
 *  taken for it; the agents its `started` lines name. A file found that
 *  names nobody is found: evidence that it names nobody (R2). */
function readOneRunFile(db: RegistryHandle, run: string, maxBytes: number): { read: RunFileRead; bytes: number } | null {
  const c = runFileCandidatesOf(db, run)
  if (c === null || maxBytes <= 0) return null
  for (const path of c.paths) {
    if (workflowRunOfTranscriptPath(path) !== run) continue
    const text = readClientFile(path, maxBytes, c.root)
    if (text === null) continue
    const started = new Set<string>()
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      try {
        const v = JSON.parse(line) as Record<string, unknown>
        if (v['type'] === 'started' && typeof v['agentId'] === 'string') started.add(v['agentId'])
      } catch { /* a line the client is still writing */ }
    }
    return { read: { run, started, whole: runFileIsWhole(text) }, bytes: Buffer.byteLength(text) }
  }
  return null
}

/** The session's lanes a run file may place (D669): its chain's, never a
 *  worker; its waiting lanes and unplaced live subagents, and its live
 *  lanes placed only by their start's count of the joinable runs (`run`
 *  then names that run), the weakest evidence the store has, which the
 *  client's own record may correct (unit 4's fixes, 2). */
function unplacedOf(db: RegistryHandle, sessionId: string): Array<{ session_id: string; agent_id: string; run: string | null; workflow_wait: number | null; workflow_candidates: string | null }> {
  // Neon 5B, D904: and the sessions a fork's link moved this line's work
  // from, where a lane that waited for its run and stopped before the
  // /branch stays (none where no link moved work: the /clear line alone).
  // The chain, not the holder (R-14): a waiting lane that stopped before the /clear is never carried, and is placed here or nowhere.
  const line = registryChainOf(db, sessionId)
  // C F-9, D904: what the original's conversation (its line of /clears) had
  // open by the fork's start is the branch's to place, whatever session the
  // moved launch came from (a run relaunched after the /clear moves only
  // its new launch): the fork origin's /clear line too. Not in movedFromOf:
  // its per-agent callers must not gain the origin's whole line.
  const origins = line.flatMap((s) => { const l = forkLinkOf(db, s); return l !== null && movedNow(l) !== null && l.origin !== null ? [l.origin] : [] })
  const from = [...new Set([...movedFromOf(db, line), ...origins.flatMap((o) => registryChainOf(db, o))])].filter((s) => !line.includes(s))
  const cand = hasWorkflowCandidates(db) ? 'workflow_candidates' : 'NULL AS workflow_candidates'
  type Unplaced = { session_id: string; agent_id: string; run: string | null; workflow_wait: number | null; workflow_candidates: string | null }
  const own = db.prepare(
    `SELECT session_id, agent_id, workflow_run AS run, workflow_wait, ${cand} FROM session_registry WHERE session_id IN (${inList(line.length)}) AND agent_id != ''
        AND COALESCE(kind, '') != 'worker'
        AND ((workflow_run IS NULL AND (workflow_wait = 1 OR (stopped_at IS NULL AND ended IS NULL)))
          OR (workflow_run IS NOT NULL AND workflow_placed_by = ? AND stopped_at IS NULL AND ended IS NULL))`,
  ).all(...line, PLACED_BY_START) as Unplaced[]
  if (from.length === 0) return own
  // Neon 2 (second reading): of the sessions work was moved from, only a
  // lane that waited for its run and stopped before the fork started: a
  // live one there is the original's own (resumed), never this line's.
  const bound = forkBoundOf(db, line)
  const moved = db.prepare(
    `SELECT session_id, agent_id, workflow_run AS run, workflow_wait, ${cand} FROM session_registry WHERE session_id IN (${inList(from.length)}) AND agent_id != ''
        AND COALESCE(kind, '') != 'worker'
        AND workflow_run IS NULL AND workflow_wait = 1 AND stopped_at IS NOT NULL AND started_at <= ?`,
  ).all(...from, bound) as Unplaced[]
  return [...own, ...moved]
}

/** The moment the newest fork of a /clear line that took work started:
 *  what was the original's before it is the line's to place. */
function forkBoundOf(db: RegistryHandle, line: readonly string[]): number {
  let bound = -Infinity
  for (const s of line) {
    const l = forkLinkOf(db, s)
    if (l !== null && movedNow(l) !== null) bound = Math.max(bound, l.startedAt ?? l.at)
  }
  return bound === -Infinity ? 0 : bound
}

/**
 * The read half of a result's or a drop's placement (R6): every file it may
 * need, read as files with no write lock held, within
 * RUN_FILES_TOTAL_MAX_BYTES in all. Nothing is read where the session has
 * no subagent a file could place or rule out. The runs read: the one whose
 * result or drop this is, the session's other joinable runs (a lane of a
 * workflow still running is placed at its sibling's result too), and every
 * run a waiting lane names (to rule it out, R2).
 */
export function readRunFilesFor(db: RegistryHandle, run: string, sessionId: string): RunFilesRead {
  const files = new Map<string, RunFileRead | null>()
  if (!hasWorkflowPlacement(db)) return { files }
  let unplaced: ReturnType<typeof unplacedOf>
  try { unplaced = unplacedOf(db, sessionId) } catch { return { files } }
  if (unplaced.length === 0) return { files }
  const runs = new Set([run, ...joinableWorkflowRunsOf(db, sessionId)])
  for (const u of unplaced) if (u.workflow_wait === 1) for (const c of candidatesOf(u.workflow_candidates)) runs.add(c)
  return readRunFilesOf(db, runs)
}

/** The run files of `runs`, in turn, within RUN_FILES_TOTAL_MAX_BYTES in all
 *  (each at most RUN_FILE_MAX_BYTES), with no write lock held. */
function readRunFilesOf(db: RegistryHandle, runs: Iterable<string>): RunFilesRead {
  const files = new Map<string, RunFileRead | null>()
  let left = RUN_FILES_TOTAL_MAX_BYTES
  for (const r of runs) {
    let one: ReturnType<typeof readOneRunFile> = null
    try { one = readOneRunFile(db, r, Math.min(RUN_FILE_MAX_BYTES, left)) } catch { one = null }
    files.set(r, one?.read ?? null)
    if (one) left -= one.bytes
  }
  return { files }
}

/**
 * The moment a run's result arrived or the client's list dropped it, before
 * its live lanes are settled (D669), from the files read beforehand
 * (readRunFilesFor, R6):
 *  - a subagent of the session (or one it continues) that no run names yet,
 *    waiting or still live, and that exactly one launched run's file names
 *    among the agents it started, is a lane of that run, placed by the
 *    file, the lane saying it rests on the file;
 *  - a waiting lane every one of whose candidate runs (R2) has no live
 *    launch left, each of whose files was found whole (runFileIsWhole)
 *    naming it nowhere, is no
 *    workflow's lane: it stops waiting and its rows are stamped anew as a
 *    plain subagent's (the gate's ruling at unit 2b's review). A file
 *    absent or unread rules nothing out (D670), but once every candidate
 *    run has ended a lane still waiting and still live is settled, ended
 *    without a stop event, its run not known, its wait mark kept (the
 *    owner's ruling of 2026-11-20). A lane with a candidate run still
 *    live, or with no candidates known, keeps waiting.
 * An Agent-tool subagent is in no workflow's run file and is never placed.
 * Nothing throws. Returns how many lanes it placed.
 */
export function placeFromRunFile(db: RegistryHandle, sessionId: string, at: number, read: RunFilesRead): number {
  if (!hasWorkflowPlacement(db) || read.files.size === 0) return 0
  const unplaced = unplacedOf(db, sessionId)
  if (unplaced.length === 0) return 0
  const launched = launchedRunsOf(db, sessionId)
  const line = registryChainOf(db, sessionId)
  const liveRun = db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1`)
  let placed = 0
  for (const u of unplaced) {
    const named = [...read.files.values()].filter((f): f is RunFileRead => f !== null && f.started.has(u.agent_id)).map((f) => f.run)
    // Neon 2 (second reading): a lane left in a session work was moved
    // from may be placed in a run that session launched too.
    // (N F-15, not reached: a live lane moved to a branch whose candidate run ended before the /branch waits only after a lost SubagentStop.)
    const runsOf = line.includes(u.session_id) ? launched : new Set([...launched, ...launchedRunsOf(db, u.session_id)])
    const to = placementOf({ current: { run: null, by: null }, stopPath: null, runFiles: named, launched: runsOf })
    if (u.run !== null) {
      // Placed by its start's count: the file overrules it where it names
      // exactly one other launched run; one naming the same run confirms
      // it and nothing changes (no restamp); none naming it says nothing.
      if (to !== null && to.run !== u.run) {
        db.prepare(
          'UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ? WHERE session_id = ? AND agent_id = ? AND workflow_run = ? AND workflow_placed_by = ?',
        ).run(to.run, to.by, at, u.session_id, u.agent_id, u.run, PLACED_BY_START)
        placed++
      }
      continue
    }
    if (to !== null) {
      placeLane(db, u.session_id, u.agent_id, to.run, to.by, at)
      placed++
      continue
    }
    if (u.workflow_wait !== 1) continue
    const cands = candidatesOf(u.workflow_candidates)
    const ruledOut = cands.length > 0 && named.length === 0 && cands.every((c) => {
      const f = read.files.get(c)
      return f !== undefined && f !== null && f.whole && !f.started.has(u.agent_id) && liveRun.get(c) === undefined
    })
    if (ruledOut) {
      db.prepare('UPDATE session_registry SET workflow_wait = NULL, workflow_restamp = ? WHERE session_id = ? AND agent_id = ? AND workflow_wait = 1 AND workflow_run IS NULL')
        .run(at, u.session_id, u.agent_id)
    } else if (cands.length > 0 && cands.every((c) => liveRun.get(c) === undefined)) {
      // The owner's ruling of 2026-11-20 (over D670 in this case only):
      // every run it could be a lane of has ended and no file placed or
      // ruled it out (files that name it in more than one run place it in
      // none, so it is still waiting). It is settled, ended without a stop event, its run
      // not known: it keeps its wait mark (never guessed into a run, never
      // made a plain subagent), and only a lane still live is settled.
      settleSubagent(db, { sessionId: u.session_id, agentId: u.agent_id }, { at, by: NOTICED_BY_CANDIDATE_RUNS_ENDED })
    }
  }
  return placed
}

/** `workflow_wait` of a subagent the Agent tool's own result named (its
 *  return or its background launch): no workflow's lane, and never marked
 *  waiting after (D1351): a workflow launched later in the same turn does
 *  not make its run "not yet known" (D671 reads a named type started in a
 *  launch's turn as possibly its script's; one the Agent tool named is
 *  not). Every reader of the column reads it as not waiting, as NULL. */
export const AGENT_TOOL_NAMED_WAIT = 0

/**
 * The packet's placement (D669, D1370): at a /clear's session start, before
 * the packet reads its open runs, a lane of the session's /clear line that
 * waits for its run, or a live subagent no run names, is placed in the run
 * whose client run file (`.../workflows/<run>/journal.jsonl`) names it among
 * the agents it started, where exactly one launched run's file does; it
 * then reads "placed by the client's run file" (PLACED_BY_WORDS). The client
 * writes the `started` line at the subagent's start, so the file places a
 * lane before any stop or result (rec-b6-stuck-runs-turns-2, 2.1.332).
 * Files naming it in two runs, or none, place it nowhere: it stays "run not
 * yet known" (never a guessed run). The launch order is never read for it:
 * a workflow still running may start its next subagent in a later turn, so
 * a start after the newest launch does not tell which of two open runs it
 * is of. Only placement: nothing is settled or ruled out here (a result or
 * a drop does that, placeFromRunFile). Each write holds only while the lane
 * still names no run, so a stop's placement made in between stands.
 *
 * Its cost falls on a /clear's start alone, the moment the packet needs it:
 * one read of the line's unplaced lanes; files are read (within
 * RUN_FILES_TOTAL_MAX_BYTES, no write lock held) only where such a lane
 * exists. No ordinary hook calls it. Nothing throws. Returns how many lanes
 * it placed.
 */
export function placeAtPacket(db: RegistryHandle, sessionId: string, at: number): number {
  try {
    if (!hasWorkflowPlacement(db)) return 0
    const unplaced = unplacedOf(db, sessionId).filter((u) => u.run === null)
    if (unplaced.length === 0) return 0
    const runs = new Set(joinableWorkflowRunsOf(db, sessionId))
    for (const u of unplaced) if (u.workflow_wait === 1) for (const c of candidatesOf(u.workflow_candidates)) runs.add(c)
    if (runs.size === 0) return 0
    const read = readRunFilesOf(db, runs)
    const launched = launchedRunsOf(db, sessionId)
    const line = registryChainOf(db, sessionId)
    const write = db.prepare(
      'UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?, workflow_restamp = ? WHERE session_id = ? AND agent_id = ? AND workflow_run IS NULL',
    )
    let placed = 0
    for (const u of unplaced) {
      const named = [...read.files.values()].filter((f): f is RunFileRead => f !== null && f.started.has(u.agent_id)).map((f) => f.run)
      if (named.length === 0) continue
      const runsOf = line.includes(u.session_id) ? launched : new Set([...launched, ...launchedRunsOf(db, u.session_id)])
      const to = placementOf({ current: { run: null, by: null }, stopPath: null, runFiles: named, launched: runsOf })
      if (to === null) continue
      const done = write.run(to.run, to.by, at, u.session_id, u.agent_id) as { changes?: number | bigint }
      placed += Number(done.changes ?? 0) > 0 ? 1 : 0
    }
    return placed
  } catch (err) {
    dbg('workflow-runs', 'placement at the packet FAILED — the lanes stay as they were', { error: err instanceof Error ? err.message : String(err) })
    return 0
  }
}

/** The Agent tool named the subagent as its own (its return, its
 *  background launch, its task notification): it is no workflow's, and a
 *  lane waiting for its run is a plain subagent again, its rows stamped
 *  anew (D669, D671's other side); a lane not waiting is marked so that
 *  no later launch of its turn makes it wait (D1351). Returns whether it
 *  was waiting. */
export function unwaitAgentToolSubagent(db: RegistryHandle, sessionId: string, agentId: string, at: number): boolean {
  if (!hasWorkflowPlacement(db)) return false
  // The registration the store holds for this event (registrationHeldOf:
  // its own session's, or the one a /clear carried to it); the chain only
  // on a store that keeps no holder. Unwaiting it leaves its holder, so a
  // settlement after this reads the same registration.
  const held = hasCarrier(db) ? registrationHeldOf(db, sessionId, agentId) : null
  const chain = hasCarrier(db) ? (held !== null ? [held.sessionId] : []) : registryChainOf(db, sessionId)
  if (chain.length === 0) return false
  const r = db.prepare(
    `UPDATE session_registry SET workflow_wait = ${AGENT_TOOL_NAMED_WAIT}, workflow_restamp = ? WHERE session_id IN (${inList(chain.length)}) AND agent_id = ?
        AND workflow_wait = 1 AND workflow_run IS NULL`,
  ).run(at, ...chain, agentId) as { changes?: number }
  db.prepare(
    `UPDATE session_registry SET workflow_wait = ${AGENT_TOOL_NAMED_WAIT} WHERE session_id IN (${inList(chain.length)}) AND agent_id = ?
        AND workflow_wait IS NULL AND workflow_run IS NULL`,
  ).run(...chain, agentId)
  return (r.changes ?? 0) > 0
}

/** How many lanes wait for their run with `run` among the runs they could
 *  belong to (D669, R2: a lane that began to wait while the run was not
 *  one its session could hold it in is not one of the run's unknowns). */
export function waitingLanesOf(db: RegistryHandle, run: string, laneHere?: (lane: { session_id: string; agent_id: string }) => boolean): number {
  if (!hasWorkflowPlacement(db) || !hasWorkflowCandidates(db)) return 0
  const where = `workflow_wait = 1 AND workflow_run IS NULL AND workflow_candidates IS NOT NULL
        AND EXISTS (SELECT 1 FROM json_each(workflow_candidates) WHERE value = ?)`
  if (laneHere === undefined) return (db.prepare(`SELECT COUNT(*) AS n FROM session_registry WHERE ${where}`).get(run) as { n: number }).n
  // One namespace's lanes alone (workflow-run-census.ts namespaceOfRun, D196).
  return (db.prepare(`SELECT session_id, agent_id FROM session_registry WHERE ${where}`).all(run) as Array<{ session_id: string; agent_id: string }>).filter(laneHere).length
}

/** Whether any lane's rows wait to be stamped anew: one read of the
 *  partial index (migration 042). */
export function lanesAwaitingRestamp(db: RegistryHandle): boolean {
  if (!hasWorkflowPlacement(db)) return false
  try { return db.prepare('SELECT 1 FROM session_registry WHERE workflow_restamp IS NOT NULL LIMIT 1').get() !== undefined } catch { return false }
}

/** The kinds of a lane's own rows that carry its run in `$.run` too: its
 *  summary, its remarks, the mark of a resume (R5). */
const LANE_RUN_KINDS = [SUBAGENT_SUMMARY_KIND, 'subagent-remarks', RESUMED_KIND] as const

/** How many rows of a lane's the drain stamps anew in one tick, at most. */
export const RESTAMP_ROWS_PER_TICK = 500

/**
 * The drain's half of a placement (D669): every row of a lane whose
 * placement changed is stamped as the lane now stands (agentStampOf: its
 * own writer and its run, or its type's writer where it is no workflow's),
 * so no row is left saying no run once its lane is placed. Like the echo
 * heal: the metadata's `_writer` and `_writer_run` set, the stamp they
 * replaced kept (`_writer_restamped`), the content never touched. The rows
 * are found by the lane's sessions and its start (the session index), its
 * agent id, and a stamp unlike the lane's; a door's first moment and
 * send-back keep the leg's stamp. Bounded: at most `budget` rows a tick;
 * the mark is cleared once a pass finds none left, and only if no newer
 * placement replaced it meanwhile. Returns how many rows it stamped.
 */
export function restampPlacedLanes(db: RegistryHandle, budget: number = RESTAMP_ROWS_PER_TICK): number {
  if (!hasWorkflowPlacement(db)) return 0
  const marks = db.prepare(
    "SELECT session_id, agent_id, agent_type, started_at, workflow_restamp FROM session_registry WHERE workflow_restamp IS NOT NULL ORDER BY workflow_restamp LIMIT 50",
  ).all() as Array<{ session_id: string; agent_id: string; agent_type: string | null; started_at: number; workflow_restamp: number }>
  let stamped = 0
  for (const m of marks) {
    if (stamped >= budget) break
    const stamp = agentStampOf(db, m.session_id, m.agent_type, m.agent_id)
    // Neon 5A, D904: a lane a fork's link moved has its earlier rows under
    // the session it was moved from (none where no link moved it).
    const sessions = [...sessionsContinuing(db, m.session_id), ...movedFromOf(db, [m.session_id], m.agent_id)]
    const left = budget - stamped
    let rows: Array<{ node_id: string; metadata_json: string }>
    try {
      // A row is out of step when its stamp differs from the lane's, or,
      // for the lane's own rows that carry the run themselves (its summary,
      // its remarks, the mark of a resume: RUN_ROWS_SQL reads `$.run`
      // first), when that `$.run` was the lane's workflow run (it equalled
      // its `_writer_run`, or it had none) and differs now (R5). A leg's
      // own run on such a row (D499: a briefed subagent of a workflow) is
      // left as it is.
      rows = db.prepare(
        `SELECT node_id, metadata_json FROM nodes WHERE tree_id IN (SELECT tree_id FROM trees) AND session_key IN (${inList(sessions.length)})
            AND created_at >= ? AND json_extract(metadata_json, '$._writer_agent_id') = ?
            AND json_extract(metadata_json, '$._merge_label') IS NULL
            AND COALESCE(json_extract(metadata_json, '$.kind'), '') NOT IN (?, ?)
            AND (COALESCE(json_extract(metadata_json, '$._writer'), '') != ? OR COALESCE(json_extract(metadata_json, '$._writer_run'), '') != ?
              OR (COALESCE(json_extract(metadata_json, '$.kind'), '') IN (${inList(LANE_RUN_KINDS.length)})
                  AND COALESCE(json_extract(metadata_json, '$.run'), '') != ?
                  AND (json_extract(metadata_json, '$.run') IS NULL OR json_extract(metadata_json, '$.run') = json_extract(metadata_json, '$._writer_run'))))
          LIMIT ?`,
      ).all(...sessions, m.started_at, m.agent_id, FIRST_MOMENT_KIND, SEND_BACK_KIND, stamp.writer, stamp.run ?? '', ...LANE_RUN_KINDS, stamp.run ?? '', left + 1) as Array<{ node_id: string; metadata_json: string }>
    } catch {
      // A read that failed says nothing of the lane's rows: its mark stays
      // for the next tick, never cleared on no evidence.
      continue
    }
    const upd = db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?')
    const now = Date.now() / 1000
    let skipped = 0
    for (const r of rows.slice(0, left)) {
      let meta: Record<string, unknown>
      try { meta = JSON.parse(r.metadata_json) as Record<string, unknown> } catch { skipped++; continue }
      const next: Record<string, unknown> = { ...meta, _writer: stamp.writer }
      if (stamp.run !== null) next[WRITER_RUN_KEY] = stamp.run
      else delete next[WRITER_RUN_KEY]
      const ownRun = typeof meta['kind'] === 'string' && (LANE_RUN_KINDS as readonly string[]).includes(meta['kind'])
        && (meta['run'] === undefined || meta['run'] === null || meta['run'] === meta[WRITER_RUN_KEY])
      if (ownRun) {
        if (stamp.run !== null) next['run'] = stamp.run
        else delete next['run']
      }
      next['_writer_restamped'] = {
        writer: meta['_writer'] ?? null, run: meta[WRITER_RUN_KEY] ?? null,
        ...(ownRun && (meta['run'] ?? null) !== stamp.run ? { row_run: meta['run'] ?? null } : {}),
        at: m.workflow_restamp,
      }
      upd.run(JSON.stringify(next), now, r.node_id)
      stamped++
    }
    if (rows.length <= left && skipped === 0) {
      db.prepare('UPDATE session_registry SET workflow_restamp = NULL WHERE session_id = ? AND agent_id = ? AND workflow_restamp = ?').run(m.session_id, m.agent_id, m.workflow_restamp)
    }
  }
  return stamped
}

export { workflowLaneStateOf }

/**
 * The moment the session's turn that holds `at` began: its newest prompt
 * at or before `at` (the session's own, staged by the UserPromptSubmit
 * hook, kept a day; or drained), in the session or one it continues. Null
 * when no prompt of the session is held. D1661: a drained prompt is a turn
 * boundary the hooks captured (capture-marks.ts turnBoundarySql), a task
 * notification included, never a row the insert tool wrote.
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
      `SELECT MAX(created_at) AS t FROM nodes WHERE session_key IN (${inList(chain.length)}) AND ${turnBoundarySql()} AND created_at <= ?`,
    ).get(...chain, at) as { t: number | null } | undefined
    if (r?.t != null && (best === null || r.t > best)) best = r.t
  } catch { /* no journal */ }
  return best
}
