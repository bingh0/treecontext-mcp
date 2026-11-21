/**
 * The line beside a workflow's result (D496, D497, D498 as D538 and D642
 * amend it, D630): what the journal holds for the run, read from the store
 * when the client's task notification arrives, and put into words by the
 * pure composer (workflow-result-line.ts). The hook adds it to the
 * conversation as added context; the client's result is the client's, and
 * nothing here touches it.
 *
 * Read here, from what units 1, 2 and 2b store:
 *  - the run and its label: the run's open row (its launch's `workflowName`);
 *  - whether it was opened before this session's /clear: the open row's
 *    session is an earlier session of the chain the notification's session
 *    continues (D489);
 *  - each lane and its outcome: lanesOfRun, oldest start first, the same
 *    reading a reader of the run is given (D536);
 *  - what each lane holds: its tool calls, drained or still staged;
 *  - a relaunch: the run's launches (workflow_launches), and how many were
 *    replayed only where the client's own notification says so;
 *  - the lanes whose run is not yet known (D669): waitingLanesOf, the count
 *    runLanes gives.
 *
 *  - the span the journal was down while the run ran, and what it lost
 *    (D564): the outage records of the run's sessions (persistence/outage.ts).
 *
 *  - the workers the run's lanes started (D507, D530): the census's, each
 *    with the lane it sits under and whether it is still going.
 */
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { WORKFLOW_LAUNCHES_TABLE, WORKFLOW_LABEL_KEY, launchSessionsOf, workflowRunIdOfDiagnostics, workflowOfOtherSession, type TaskNotification } from '../workflow-runs.js'
import { runOpenOf } from '../runs.js'
import { readRunCensus } from '../workflow-run-census.js'
import { workerStillGoing } from '../worker-starts.js'
import { prefixWithin } from '../persistence/json-cut.js'
import { HOOK_CONTEXT_CAP } from '../first-moment.js'
import { workflowResultLine, unseenLaunchLine, type ResultLineRun } from '../workflow-result-line.js'

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const inList = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/** The client's own count of the subagents a relaunch replayed, from its
 *  notification's diagnostics: `Resume: 2 of the journal's 2 saved results
 *  served from cache.` (recorded, 2.1.327 and 2.1.328, as the first line of
 *  the `<diagnostics>` element the client puts right after the result). The
 *  client sends no event for a replayed subagent, so this sentence is the
 *  only place the count is stated. It is read only from the client's own
 *  diagnostics (readTaskNotificationOf gives them where the prompt holds
 *  exactly one such element, read for a workflow's notification only; never
 *  the result's text,
 *  which a subagent or the workflow's script wrote); where they carry none,
 *  the count is not known and the line says so (choice 9). */
const RESUME_RE = /^\s*Resume: (\d+) of the journal's \d+ saved results? served from cache\./

export function replayedCountOf(diagnostics: string | null): number | null {
  const m = diagnostics !== null ? RESUME_RE.exec(diagnostics) : null
  return m ? Number(m[1]) : null
}

/**
 * The record the line is composed from, for the run whose launch's task
 * the notification names, read in the session the notification arrived in.
 * Null when no launch names the task (no workflow's result).
 */
export function resultLineInputOf(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): ResultLineRun | null {
  // Only a launch of the notifying session or of a session it continues
  // across a /clear: another session's run is never described here.
  const scope = launchSessionsOf(db, sessionId)
  const launch = db.prepare(`SELECT run, launched_at FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE task_id = ? AND session_id IN (${inList(scope.length)})`)
    .get(done.taskId, ...scope) as { run: string; launched_at: number } | undefined
  if (!launch) return null
  const run = launch.run
  // The census is the reader's too (workflow-run-census.ts): the line and
  // the read of the run are made from one reading, so they cannot disagree.
  const census = readRunCensus(db, run, { treeId: null })
  const m = census.open?.metadata ?? {}
  // Opened before this session's /clear: the run's open row belongs to an
  // earlier session of the chain this one continues. The time is the open
  // row's, the launch's moment (choice 7: given in ISO UTC).
  const openedBeforeClearAt = census.open !== null && census.openSession !== null && census.openSession !== sessionId && census.chain.includes(sessionId) ? census.open.createdAt : null
  const lanes = census.lanes
  // The launch found above is one of them: at least 1.
  const launches = Math.max(1, census.launches)
  // A relaunch (D524): how many the client replayed, as its notification
  // states it; how many ran, the lanes this launch started (a replayed
  // subagent sends no event, so every lane started since this launch ran).
  const replayedCount = launches > 1 ? replayedCountOf(diagnostics) : null
  const ran = lanes.filter((l) => l.started_at >= launch.launched_at).length
  return {
    journal: 'readable',
    run,
    label: str(m[WORKFLOW_LABEL_KEY]),
    openedBeforeClearAt,
    ...(openedBeforeClearAt !== null && census.carriedInto?.by === 'branch' && census.chain.indexOf(census.carriedInto.session) <= census.chain.indexOf(sessionId) ? { carriedByBranch: true } : {}),
    status: done.status,
    subagents: census.subagents,
    // Workers the run's lanes started (D507, D530): the census's, so the
    // line and the read count the same; one still going reads "not yet
    // ended" there.
    workers: (census.workers ?? []).map((w) => ({ startedBy: w.under, stillGoing: workerStillGoing(w) })),
    launches,
    replayed: replayedCount !== null ? { replayed: replayedCount, ran } : null,
    // The span the journal was down during the run (D564): the outages the
    // events of the run's sessions met, from its launch to its result, and
    // how many of them were lost (persistence/outage.ts).
    down: census.down,
    notYetKnown: census.notYetKnown,
  }
}

/**
 * The line beside a workflow's result (a workflow's by the client's tail
 * usage) whose launch no launch of this session's /clear chain names
 * (D497): the run the client's diagnostics name, where they may be trusted
 * (readTaskNotificationOf: exactly one element), else the task. Null when
 * the task or the run is another session's (workflowOfOtherSession): not
 * this session's result, never one whose launch the journal did not see.
 * Where this chain holds an earlier launch of the run, its label is given
 * and the line says this launch was not seen. Reads only.
 */
export function unseenLaunchLineOf(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): string | null {
  const run = workflowRunIdOfDiagnostics(diagnostics)
  if (workflowOfOtherSession(db, sessionId, done.taskId, run)) return null
  let earlier: { label: string | null } | null = null
  if (run !== null) {
    const scope = launchSessionsOf(db, sessionId)
    let seen = false
    try { seen = db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND session_id IN (${inList(scope.length)}) LIMIT 1`).get(run, ...scope) !== undefined } catch { /* no table: none */ }
    if (seen) earlier = { label: str((runOpenOf(db, null, run)?.metadata ?? {})[WORKFLOW_LABEL_KEY]) }
  }
  return unseenLaunchLine({ run, task: done.taskId, status: done.status, earlier })
}

/** The line itself, for the run the notification names. */
export function resultLineOf(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): string | null {
  const input = resultLineInputOf(db, sessionId, done, diagnostics)
  return input === null ? null : workflowResultLine(input)
}

/** The line when the journal cannot be read when the result arrives (D642,
 *  D588): it says only that, and gives no counts. */
export const UNAVAILABLE_RESULT_LINE = workflowResultLine({ journal: 'unavailable' })

/**
 * The prompt hook's whole added context under the client's cap on one
 * hook's injection (HOOK_CONTEXT_CAP, D325, the cap every hooks-door
 * injection keeps to): since only one notification is read per prompt,
 * callers pass at most one line; if the joined text still exceeds the
 * cap, it is truncated to `HOOK_CONTEXT_CAP - 1` with an ellipsis so
 * output never exceeds the cap.
 */
export function fitResultLines(lines: readonly string[]): string {
  const whole = lines.join('\n')
  return whole.length <= HOOK_CONTEXT_CAP ? whole : `${prefixWithin(whole, HOOK_CONTEXT_CAP - 1)}…`
}
