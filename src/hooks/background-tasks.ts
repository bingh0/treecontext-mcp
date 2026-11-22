/**
 * The client's list of what runs in the background, on a Stop or a
 * SubagentStop (`background_tasks`, the contract tier of the beta.5 cut):
 * a workflow launch of the session the list no longer names is recorded as
 * unlisted (workflow-runs.ts noteListedTasks), so no new subagent joins its
 * run (D487). Only that fact is written: no close row and no reading, which
 * are the continuity unit's (D610). Best-effort on what is left of the
 * hook's budget; an event with no such list, or a store with no launches
 * table, writes nothing. The moment it records is the event's (the hook's
 * start), never when the hook reached the list.
 */
import type { DatabaseSync } from 'node:sqlite'
import { openHookDb, hookDeadlineLeft, HOOK_STARTED_AT } from './shared.js'
import { listedWorkflowTasksOf, noteListedTasks } from '../workflow-runs.js'
import { dbg } from '../debug.js'
import { replaying } from './replay-context.js'
import { refusedAtAdmission } from './admission.js'

export function noteBackgroundTasks(dbPath: string, input: Record<string, unknown>, at: number = replaying()?.at ?? HOOK_STARTED_AT / 1000): void {
  const sessionId = typeof input['session_id'] === 'string' ? input['session_id'] : null
  const listed = listedWorkflowTasksOf(input)
  if (sessionId === null || listed === null) return
  let db: DatabaseSync | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    const n = noteListedTasks(db, sessionId, listed, at, String(input['hook_event_name'] ?? 'unknown'))
    if (n > 0) dbg('hook:background-tasks', 'launches the client no longer lists', { unlisted: n })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    // The event's first write refused by an outage (admission.ts): the hook
    // keeps the whole event, its list with it, for the drain to replay.
    if (refusedAtAdmission(error)) return
    // #2: a replayed list is its replay's to land or roll back.
    if (replaying() !== null) throw err
    dbg('hook:background-tasks', 'the list could not be noted', { error })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}
