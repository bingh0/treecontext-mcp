import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { resolveDbPath, writeStaging, parseHookInput, isDirectInvocation, openHookDb, HOOK_STARTED_AT, HOOK_BUSY_SLICE_MS, hookDeadlineLeft } from './shared.js'
import { existsSync } from 'node:fs'
import { runByPassReportKeyOf, takeRunByPassReportOf, runByPassLine } from '../persistence/run-by-names.js'
import { hookStoreOn } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { settleSubagent, latestLifeActed, NOTICED_BY_AGENT_NOTIFICATION } from '../subagent-endings.js'
import { keepClientWords, summaryOfNotification } from '../workflow-client-words.js'
import { sessionStopNoticerOf, sessionsContinuing } from '../subagent-endings.js'
import { forkTellPending } from './fork-quick.js'
import { forkLinkOf } from '../persistence/fork-links.js'
import { registryChainOf } from '../persistence/session-registry.js'
import { readTaskNotificationOf, workflowRunOfTask, workflowLaunchOf, unwaitAgentToolSubagent, launchSessionsOf, isWorkflowNotification, type TaskNotification, type ReadNotification } from '../workflow-runs.js'
import { checkResult, checkNotifications } from '../field-check.js'
import { resultLineOf, unseenLaunchLineOf, fitResultLines, UNAVAILABLE_RESULT_LINE } from './workflow-result.js'
import { tieWorkerStarts, startersOfRun } from '../worker-starts.js'
import { legPointerFor } from './post-tool-use.js'
import { DOOR_EVENT_KIND, readPendingLines, heldEventOfLine } from '../persistence/held-events.js'
import { dbg } from '../debug.js'
import { eventNowSec, replayGap, replaying } from './replay-context.js'
import { doorWaitOf, outageWaitOf, waitAtDoor, holdAtOutage, admitsByWrite } from './door-wait.js'
import { admitByWrite, takeAdmissionRefusal } from './admission.js'
import { markRunLate } from '../persistence/outage.js'
import { actingSessionOf } from './fork-acting.js'
import { writeSessionBeacon } from '../session-beacon.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const input = preParsed ?? parseHookInput()

    dbg('hook:user-prompt', 'invoked', { hasMessage: !!(input.user_message || input.prompt), cwd: input.cwd ?? null })

    // Find user message explicitly
    let userMessage = input.user_message || input.prompt

    // Extract from transcript_path if requested and available
    if (!userMessage && input.transcript_path) {
      // For now we don't read full transcript unless necessary,
      // but the prompt says to extract from transcript_path if needed.
    }

    if (!userMessage) {
      dbg('hook:user-prompt', 'no user message found — skipping')
      process.exit(0)
      return
    }

    const { session_id, cwd } = input
    const dbPath = resolveDbPath(cwd)

    // Session-identity fix (docs/session-identity.md §3):
    // refresh last_seen on the same pid-keyed beacon SessionStart wrote (see
    // session-start.ts) — rewrite:false preserves cc_session_id/started_at,
    // only bumping last_seen, unless no beacon exists yet (SessionStart
    // missed/hasn't landed), in which case this creates one defensively.
    if (session_id) {
      try {
        writeSessionBeacon(dbPath, process.ppid, session_id, cwd ?? process.cwd(), { rewrite: false })
      } catch (err) {
        dbg('hook:user-prompt', 'beacon refresh FAILED', { error: err instanceof Error ? err.message : String(err) })
      }
    }

    // C4/AC4b: stage the full message (capped only at the generous
    // STORE_SAFETY_CAP). The searchable view is bounded by indexLen,
    // stamped here so the row is self-describing at FTS recompute time —
    // by default the whole message is indexed (activeIndexCap('user') is
    // Infinity unless TREECONTEXT_INDEX_CAP narrows it).
    const at = eventNowSec()
    // D564, D588: a store that cannot be written now keeps the prompt whole
    // beside it, for the drain to write when it can, a workflow's result
    // closing its run then at the result's own moment. A workflow's result
    // is given the line that says the journal is unavailable, no counts.
    // The store is not tried ahead of the prompt's own row: that write is
    // what tells an outage (admission.ts), and its refusal keeps the prompt
    // whole at its moment (holdAtOutage).
    if (typeof session_id === 'string' && session_id !== '') {
      const wait = outageWaitOf(dbPath, session_id)
      let waits = wait?.outage !== undefined
      if (waits) waitAtDoor(dbPath, input, { hook: 'user-prompt-submit', shape: 'whole', at, wait: wait! })
      else {
        if (admitsByWrite()) admitByWrite()
        const refused = stagePrompt(input, at)
        const refusal = takeAdmissionRefusal()
        if (refused !== null && refusal !== null) {
          holdAtOutage(dbPath, input, { hook: 'user-prompt-submit', at, refusal, wait })
          waits = true
        }
      }
      if (waits) {
        const r = readTaskNotificationOf(userMessage)
        if (r !== null && (isWorkflowNotification(r) || namesWorkflowWhileWaiting(dbPath, session_id, r.done.taskId))) {
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: fitResultLines([UNAVAILABLE_RESULT_LINE]) } }) + '\n')
        }
        process.exit(0)
        return
      }
    } else stagePrompt(input, at)

    // D548: the upgrade pass's notice kept for this session by its start
    // that waited for the upgrade (session-start.ts sessionStartDoor), told
    // once, as context beside this prompt.
    const notice = typeof session_id === 'string' && session_id !== '' ? passNoticeOf(dbPath, session_id) : null
    // D905: a fork linked after its start is told, once, the line its
    // start would have told it.
    // The fork graph is loaded only where a tell waits (fork-quick.ts, #65).
    const forkLine = typeof session_id === 'string' && session_id !== '' && forkTellPending(dbPath, session_id)
      ? (await import('./fork-event.js')).forkTellLineOf(dbPath, session_id) : null
    const tell = (lines: string[]): void => {
      const text = promptContextOf(notice, forkLine !== null ? [forkLine, ...lines] : lines)
      if (text !== '') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }) + '\n')
    }

    // D487, D517: a background task's result arrives as this prompt; the
    // workflow run whose launch gave the client that task closes now, by
    // nobody's call. The prompt itself is staged above as any prompt is.
    // One notification per prompt, its fields from its head only.
    const r = readTaskNotificationOf(userMessage)
    if (r === null || typeof session_id !== 'string' || session_id === '') tell([])
    else {
      // At a store this build's door cannot act on yet (door-wait.ts), what
      // the notification closes or settles waits, the prompt staged above.
      const wait = doorWaitOf(dbPath, session_id)
      const lines: string[] = []
      if (wait !== null) {
        waitAtDoor(dbPath, input, { hook: 'user-prompt-submit', shape: 'door', at, wait })
        // Choice 14: while the run's events wait for this build's door, the
        // journal cannot give the run's counts (they would be short), so a
        // workflow's result gets the line that says the journal is
        // unavailable; the doctor says what waits.
        if (namesWorkflowWhileWaiting(dbPath, session_id, r.done.taskId)) lines.push(UNAVAILABLE_RESULT_LINE)
      } else {
        const said = await closeWorkflowRunAt(dbPath, session_id, r, at, userMessage)
        fieldCheckAtResult(dbPath, session_id, r, input, at)
        if (said !== null) lines.push(said.line)
      }
      // D496, D497: the line beside the result, as added context; the
      // client's result is the prompt, which no hook output changes.
      // One line per prompt (readTaskNotificationOf reads one notification),
      // under the client's cap.
      tell(lines)
    }

  } catch (error) {
    if (error instanceof Error) {
      console.error(error.message)
    }
  }
  process.exit(0)
}


/** A prompt's row, staged as the hook stages it (and as the drain stages a
 *  prompt that waited out an outage, at its moment). */
export function stagePrompt(input: Record<string, unknown>, at: number): string | null {
  const message = input['user_message'] || input['prompt']
  if (typeof message !== 'string' || message === '') return null
  const content = message.substring(0, STORE_SAFETY_CAP)
  return writeStaging(resolveDbPath(input['cwd'] as string | undefined), {
    sessionId: typeof input['session_id'] === 'string' ? input['session_id'] : null,
    role: 'user',
    content,
    timestamp: at,
    priority: 1,
    indexLen: Math.min(activeIndexCap('user'), content.length),
  })
}

/** What the door does with a prompt that waited (door-wait.ts), replayed
 *  by this build's drain at the prompt's own moment: the task notification
 *  it carries closes its workflow's run, or settles the subagent it names. */
export async function promptDoor(input: Record<string, unknown>, at: number): Promise<void> {
  const message = input['user_message'] || input['prompt']
  const sessionId = input['session_id']
  if (typeof message !== 'string' || typeof sessionId !== 'string' || sessionId === '') return
  const r = readTaskNotificationOf(message)
  if (r !== null) {
    const dbPath = resolveDbPath(input['cwd'] as string | undefined)
    const said = await closeWorkflowRunAt(dbPath, sessionId, r, at, message)
    fieldCheckAtResult(dbPath, sessionId, r, input, at)
    // D588: a workflow's result that waited out an outage closed its run
    // just now, at the result's moment: the run's record was completed
    // late, which the next session's packet says once.
    const replay = replaying()
    if (said !== null && said.workflow && replay !== null && replay.outage) {
      try {
        // D904: the run is the session's that owns its launch now (a branch
        // the launch moved to), which is the one told it completed late.
        const owner = actingSessionOf(replay.handle as never, dbPath, { sessionId, taskId: r.done.taskId })
        const run = workflowRunOfTask(replay.handle, r.done.taskId, owner)
        if (run !== null) markRunLate(replay.handle, { run, session: owner, resultAt: at, recordedAt: Date.now() / 1000 })
      } catch { /* the run reads closed all the same */ }
    }
    // The moment to add a line beside the result has passed. A workflow's
    // result was given the line that says the journal is unavailable then
    // (choice 14), which told the agent, and a clean replay leaves no gap;
    // a background leg's return was given nothing, and its gap says so.
    if (said !== null && !said.workflow) {
      replayGap({
        hook: 'user-prompt-submit', sessionId,
        lost: `The line pointing the main agent to the summary of the leg it ran in the background (agent ${r.done.taskId}) was not added beside its return.`,
      })
    }
  }
}

/** All the prompt hook adds to one turn, the pass's notice first, fitted
 *  whole under the client's cap on one hook's injection (D325). */
export function promptContextOf(notice: string | null, lines: readonly string[]): string {
  return fitResultLines([...(notice !== null ? [notice] : []), ...lines])
}

/** How long taking the pass's notice may wait on a store write-locked now
 *  (passNoticeOf), out of the hook's write budget. */
export const PASS_NOTICE_TAKE_MS = 1000

/** The line of the upgrade pass's notice kept for this session, taken so
 *  it is told once; null when none is kept (the common case: one read of
 *  one key, on a read-only connection that waits one busy slice at most). */
export function passNoticeOf(dbPath: string, sessionId: string, startedAt: number = HOOK_STARTED_AT): string | null {
  if (!existsSync(dbPath)) return null
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    // Kept for this session: a start that continues another session takes
    // over the notice its chain was kept (keepRunByPassReportFor, and the
    // session start's own take), so the live session's key is the one.
    if (db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(runByPassReportKeyOf(sessionId)) === undefined) return null
    db.close()
    // A bounded share of the hook's budget: a store write-locked now keeps
    // the notice for a later prompt, and the notification's close after
    // this keeps the rest of the budget.
    db = openHookDb(dbPath, { deadlineAt: Math.min(hookDeadlineLeft(startedAt), Date.now() + PASS_NOTICE_TAKE_MS) })
    const r = takeRunByPassReportOf(db, [sessionId])
    return r !== null ? runByPassLine(r) : null
  } catch (err) {
    dbg('hook:user-prompt', 'the upgrade pass\'s notice could not be read — told at a later prompt or start', { error: err instanceof Error ? err.message : String(err) })
    return null
  } finally { if (db) { try { db.close() } catch { /* closed */ } } }
}

/** Whether a task names a workflow's launch while the door waits: a launch
 *  the store already holds, or one still waiting beside it in the ledger. */
function namesWorkflowWhileWaiting(dbPath: string, sessionId: string, taskId: string): boolean {
  let db: DatabaseType | null = null
  // The launches this session's notification may name: its own and those
  // of the sessions it continues, where the store can say which.
  let chain = [sessionId]
  try {
    db = openHookDb(dbPath, { readonly: true })
    chain = launchSessionsOf(db, sessionId)
    if (workflowRunOfTask(db, taskId, actingSessionOf(db, dbPath, { sessionId, taskId })) !== null) return true
  } catch { /* not readable: the ledger below */ } finally { if (db) { try { db.close() } catch { /* closed */ } } }
  try {
    return readPendingLines(dbPath).some((l) => {
      const e = heldEventOfLine(l)
      if (e.kind !== DOOR_EVENT_KIND || e.door?.hook !== 'post-tool-use' || !chain.includes(e.sessionId)) return false
      try {
        const p = JSON.parse(e.payload) as Record<string, unknown>
        return workflowLaunchOf(p['tool_name'], p['tool_response'])?.taskId === taskId
      } catch { return false }
    })
  } catch { return false }
}

/** D862: where the task's launch (in any session) has no result and
 *  stopped with its session, the client's status and summary
 *  are kept as its words (workflow-client-words.ts) and true is returned:
 *  the caller closes nothing. */
export async function keptClientWordsOfStopped(db: DatabaseType, dbPath: string, sessionId: string, done: TaskNotification, prompt: unknown, at: number): Promise<boolean> {
  // F6: only a notification with the status "failed" arriving in a fork (of
  // any kind, linked by any sign) of the launch's session or of a session
  // of its conversation; every other notification goes on as before (a
  // "completed" result after an exit closes the run late, D588).
  if (done.status !== 'failed') return false
  const link = forkLinkOf(db, sessionId)
  if (link === null || link.origin === null) return false
  let r: { unlisted_by: string | null; session_id: string | null } | undefined
  try {
    r = db.prepare('SELECT unlisted_by, session_id FROM workflow_launches WHERE task_id = ? AND ended_at IS NULL AND unlisted_at IS NOT NULL ORDER BY launched_at DESC LIMIT 1')
      .get(done.taskId) as { unlisted_by: string | null; session_id: string | null } | undefined
  } catch { return false }
  if (r === undefined || r.session_id === null || sessionStopNoticerOf(r.unlisted_by) === null) return false
  const conversation = new Set([...registryChainOf(db, r.session_id), ...sessionsContinuing(db, r.session_id)])
  if (!conversation.has(link.origin)) return false
  // Written through the hooks door as its neighbours are: a store the door
  // may not write leaves the words to the gap ledger (D314).
  const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
  if (!opened) return true
  if ('refused' in opened) {
    recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId, at, error: opened.refused, lost: 'The client\'s words about a workflow run that had stopped with its session were not kept.' })
    return true
  }
  try { keepClientWords(db, done.taskId, { status: done.status, summary: summaryOfNotification(prompt), session: sessionId, at }) } finally { await opened.store.close() }
  return true
}

/** What a result whose close could not be written lost (D314). */
export const DROPPED_RESULT_LOST =
  'The workflow\'s run was not closed at its result, so it reads as open.'

/** Close the workflow run a task notification names, through the hooks
 *  door on the hook's own budget; a task no workflow run names (a
 *  background Agent-tool subagent, a shell) closes nothing. A store the door
 *  may not write leaves the result to the gap ledger (D314). */
async function closeWorkflowRunAt(dbPath: string, sessionId: string, read: ReadNotification, at: number, prompt?: unknown): Promise<{ line: string; workflow: boolean } | null> {
  const { done, diagnostics } = read
  let db: DatabaseType | null = null
  // Whether the task is a workflow's: from here on a failure leaves the
  // result with the line that says the journal is unavailable (D642).
  let workflow = false
  try {
    db = openHookDb(dbPath)
    // D862 as the round-two ruling reads it: a notification naming a task
    // whose launch already stopped with its session (an exit, a kill found
    // later) adds the client's words to that run, whichever session it
    // arrives in and whatever kind of fork that session is (a move to the
    // background is a copy whose original has ended); it closes, finishes,
    // reopens and relaunches nothing, and no line is put beside it.
    if (await keptClientWordsOfStopped(db, dbPath, sessionId, done, prompt, at)) return null
    // D904 (N1): a notification under the original's id for a task a fork's
    // link moved (one held before the /branch and replayed after) closes
    // the run at its owner; the prompt's row, the run's close row (D910,
    // finding 56) and the line's printing stay with the event's session. With no link that moved it, `owner` is the
    // event's session.
    const owner = actingSessionOf(db, dbPath, { sessionId, taskId: done.taskId })
    // The cheap read first: a task no workflow run names costs no journal
    // open and leaves no gap. D547: a background Agent-tool subagent's
    // notification names its agent id as the task: it is over, and one
    // still live sent no stop event (a turn limit): settled now, by this
    // event, one UPDATE that changes nothing for any other task.
    if (workflowRunOfTask(db, done.taskId, owner) === null) {
      // D497: a workflow's result whose launch the journal never saw (the
      // client's own structure says it is a workflow's) still gets a line,
      // built from what the journal holds; it closes, settles and marks
      // nothing. A task or run of another session's chain is not this
      // session's: no line.
      if (isWorkflowNotification(read)) {
        const line = unseenLaunchLineOf(db, sessionId, done, diagnostics)
        return line !== null ? { line, workflow: true } : null
      }
      // R9: the notification carries no moment of its own; one arriving
      // after a resume, before the resumed life showed any event of its
      // own, is taken for the earlier life's late notice (latestLifeActed
      // says what is assumed) and settles nothing.
      // N1: an Agent-tool subagent a fork's link moved is settled at its owner.
      const lane = actingSessionOf(db, dbPath, { sessionId, agentId: done.taskId })
      const ref = { sessionId: lane, agentId: done.taskId }
      // D669: the notification names the Agent tool's subagent: no
      // workflow's, a lane that waited for its run is a plain one again.
      unwaitAgentToolSubagent(db, lane, done.taskId, at)
      const settled = latestLifeActed(db, ref) && settleSubagent(db, ref, { at, by: NOTICED_BY_AGENT_NOTIFICATION })
      if (settled) dbg('hook:user-prompt', 'agent-tool subagent settled at its notification', { agent: done.taskId })
      // D535: a briefed leg the Agent tool ran in the background gets its
      // pointer late, beside its return, as a foreground leg gets it beside
      // the Agent tool's result.
      const pointer = legPointerFor(dbPath, lane, done.taskId)
      return pointer !== null ? { line: pointer, workflow: false } : null
    }
    workflow = true
    const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
    if (!opened) return { line: UNAVAILABLE_RESULT_LINE, workflow }
    if ('refused' in opened) {
      recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId, at, error: opened.refused, lost: DROPPED_RESULT_LOST })
      return { line: UNAVAILABLE_RESULT_LINE, workflow }
    }
    try {
      const r = opened.store.closeWorkflowRun({ sessionId: owner, eventSessionId: sessionId, taskId: done.taskId, status: done.status, at })
      dbg('hook:user-prompt', r ? 'workflow run closed' : 'a task notification no workflow run names', { task: done.taskId, run: r?.run ?? null })
    } finally {
      await opened.store.close()
    }
    // D507, D530: the workers the run's lanes started are tied before the
    // line is read (a worker started detached registered after its call
    // returned), so the line and the read count them; a failed tie loses
    // only the tie, said in the debug log.
    // The run's lanes' calls close with it (a call can start no worker of
    // this run after its result).
    try { tieWorkerStarts(db, at, startersOfRun(db, workflowRunOfTask(db, done.taskId, owner))) } catch (err) { dbg('hook:user-prompt', 'workers not tied at the result', { error: err instanceof Error ? err.message : String(err) }) }
    // D513: read after the close, on the hook's own connection, so the
    // lanes the result settled read as settled. A failed read is the line's
    // alone: the close stands, and no gap says it was lost.
    return { line: resultLineAfterClose(db, owner, done, diagnostics), workflow }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    dbg('hook:user-prompt', 'workflow run close FAILED — recorded as a capture gap', { task: done.taskId, error })
    recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId, at, error, lost: DROPPED_RESULT_LOST })
    return workflow ? { line: UNAVAILABLE_RESULT_LINE, workflow } : null
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** D570, D656: the field check's signs at a workflow's result, at the
 *  result's own moment (the recorded one when replayed): no subagent start
 *  or stop event came for the run, or none of its subagents reported the
 *  default type. A task no workflow run names is no result of one. Best
 *  effort; the recording does not depend on it. */
function fieldCheckAtResult(dbPath: string, sessionId: string, read: ReadNotification, input: Record<string, unknown>, at: number): void {
  const { done, usage } = read
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath)
    const run = workflowRunOfTask(db, done.taskId, actingSessionOf(db, dbPath, { sessionId, taskId: done.taskId }))
    // A message appearing to hold more than one notification, where the
    // first is a workflow's (its launch is known, or its tail usage says so).
    if (run !== null || isWorkflowNotification(read)) checkNotifications(db, { notifications: read.notifications, task: done.taskId, run, transcriptPath: input['transcript_path'], at })
    if (run === null) return
    checkResult(db, { run, task: done.taskId, usage, transcriptPath: input['transcript_path'], at })
  } catch (err) {
    dbg('hook:user-prompt', 'field check at a result FAILED', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** The line beside a result whose run is closed: the unavailable line when
 *  the journal's read fails (D642). */
function resultLineAfterClose(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): string {
  try {
    return resultLineOf(db, sessionId, done, diagnostics) ?? UNAVAILABLE_RESULT_LINE
  } catch (err) {
    dbg('hook:user-prompt', 'the line beside a workflow result could not be read', { task: done.taskId, error: err instanceof Error ? err.message : String(err) })
    return UNAVAILABLE_RESULT_LINE
  }
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) {
  void main()
}
