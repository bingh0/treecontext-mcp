import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { resolveDbPath, writeStaging, parseHookInput, isDirectInvocation, openHookDb, HOOK_STARTED_AT } from './shared.js'
import { hookStoreOn } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { settleSubagent, latestLifeActed, NOTICED_BY_AGENT_NOTIFICATION } from '../subagent-endings.js'
import { taskNotificationOf, workflowRunOfTask, unwaitAgentToolSubagent, type TaskNotification } from '../workflow-runs.js'
import { dbg } from '../debug.js'
import { eventNowSec } from './replay-context.js'
import { doorWaitOf, waitAtDoor } from './door-wait.js'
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
    const content = userMessage.substring(0, STORE_SAFETY_CAP)
    const at = eventNowSec()
    writeStaging(dbPath, {
      sessionId: session_id,
      role: 'user',
      content,
      timestamp: at,
      priority: 1,
      indexLen: Math.min(activeIndexCap('user'), content.length),
    })

    // D487, D517: a background task's result arrives as this prompt; the
    // workflow run whose launch gave the client that task closes now, by
    // nobody's call. The prompt itself is staged above as any prompt is.
    const done = taskNotificationOf(userMessage)
    if (done !== null && typeof session_id === 'string' && session_id !== '') {
      // At a store this build's door cannot act on yet (door-wait.ts), what
      // the notification closes or settles waits, the prompt staged above.
      const wait = doorWaitOf(dbPath, session_id)
      if (wait !== null) waitAtDoor(dbPath, input, { hook: 'user-prompt-submit', shape: 'door', at, wait })
      else await closeWorkflowRunAt(dbPath, session_id, done, at)
    }

  } catch (error) {
    if (error instanceof Error) {
      console.error(error.message)
    }
  }
  process.exit(0)
}


/** What the door does with a prompt that waited (door-wait.ts), replayed
 *  by this build's drain at the prompt's own moment: the task notification
 *  it carries closes its workflow's run, or settles the subagent it names. */
export async function promptDoor(input: Record<string, unknown>, at: number): Promise<void> {
  const message = input['user_message'] || input['prompt']
  const sessionId = input['session_id']
  if (typeof message !== 'string' || typeof sessionId !== 'string' || sessionId === '') return
  const done = taskNotificationOf(message)
  if (done !== null) await closeWorkflowRunAt(resolveDbPath(input['cwd'] as string | undefined), sessionId, done, at)
}

/** What a result whose close could not be written lost (D314). */
export const DROPPED_RESULT_LOST =
  'The workflow\'s run was not closed at its result, so it reads as open.'

/** Close the workflow run a task notification names, through the hooks
 *  door on the hook's own budget; a task no workflow run names (a
 *  background Agent-tool subagent, a shell) closes nothing. A store the door
 *  may not write leaves the result to the gap ledger (D314). */
async function closeWorkflowRunAt(dbPath: string, sessionId: string, done: TaskNotification, at: number): Promise<void> {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath)
    // The cheap read first: a task no workflow run names costs no journal
    // open and leaves no gap. D547: a background Agent-tool subagent's
    // notification names its agent id as the task: it is over, and one
    // still live sent no stop event (a turn limit): settled now, by this
    // event, one UPDATE that changes nothing for any other task.
    if (workflowRunOfTask(db, done.taskId) === null) {
      // R9: the notification carries no moment of its own; one arriving
      // after a resume, before the resumed life showed any event of its
      // own, is taken for the earlier life's late notice (latestLifeActed
      // says what is assumed) and settles nothing.
      const ref = { sessionId, agentId: done.taskId }
      // D669: the notification names the Agent tool's subagent: no
      // workflow's, a lane that waited for its run is a plain one again.
      unwaitAgentToolSubagent(db, sessionId, done.taskId, at)
      const settled = latestLifeActed(db, ref) && settleSubagent(db, ref, { at, by: NOTICED_BY_AGENT_NOTIFICATION })
      if (settled) dbg('hook:user-prompt', 'agent-tool subagent settled at its notification', { agent: done.taskId })
      return
    }
    const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
    if (!opened) return
    if ('refused' in opened) {
      recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId, at, error: opened.refused, lost: DROPPED_RESULT_LOST })
      return
    }
    try {
      const r = opened.store.closeWorkflowRun({ sessionId, taskId: done.taskId, status: done.status, at })
      dbg('hook:user-prompt', r ? 'workflow run closed' : 'a task notification no workflow run names', { task: done.taskId, run: r?.run ?? null })
    } finally {
      await opened.store.close()
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    dbg('hook:user-prompt', 'workflow run close FAILED — recorded as a capture gap', { task: done.taskId, error })
    recordHookGap(dbPath, { hook: 'user-prompt-submit', sessionId, at, error, lost: DROPPED_RESULT_LOST })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) {
  void main()
}
