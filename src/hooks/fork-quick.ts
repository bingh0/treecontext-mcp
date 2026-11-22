/**
 * The dispatcher's cheap look before a fork's pre-step (fork-event.ts
 * linkForkAtEvent, D887, D888): whether this event can need fork handling at
 * all, decided from a few files beside the store and the payload, with
 * nothing of the fork graph imported. The ordinary event (a session whose
 * start this client's process marker names, no fork marker, no worker
 * ticket) answers "none" here, and the dispatcher never loads the rest
 * (hook-dispatch.ts, #65). Every other event goes to the full pre-step,
 * which decides as before: this look only ever says "none" where the
 * pre-step would return before opening the store.
 *
 * Its own leaf: it imports nothing the dispatcher would not load anyway.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDbPath } from './shared.js'
import { isCodexHook } from './hook-client.js'
import { readSessionBeacon, sessionsDir } from '../session-beacon.js'

/** The worker ticket's environment name (ticket.ts TICKET_ENV), spelled here
 *  so the look imports none of the ticket door. */
export const QUICK_TICKET_ENV = 'TREECONTEXT_TICKET'

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128)

/** The marker beside the store that a fork is not linked for good yet. */
export function forkPendingPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-pending-${safeName(sessionId)}`)
}

/** The marker beside the store that a fork linked after its start is still
 *  to be told its start's line (D905). */
export function forkTellPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-tell-${safeName(sessionId)}`)
}

/** Whether a fork's tell waits for this session (one stat). */
export function forkTellPending(dbPath: string, sessionId: string): boolean {
  try { return existsSync(forkTellPath(dbPath, sessionId)) } catch { return false }
}

/** Whether an event names other work a fork may follow: a subagent, a task
 *  notification, a list of background tasks. Read loosely: a prompt that
 *  merely mentions a notification goes to the full pre-step, which reads it. */
function namesWork(input: Record<string, unknown>): boolean {
  if (typeof input['agent_id'] === 'string' && input['agent_id'] !== '') return true
  if (input['hook_event_name'] === 'UserPromptSubmit' && typeof input['prompt'] === 'string' && input['prompt'].includes('<task-notification')) return true
  const list = input['background_tasks']
  return Array.isArray(list) && list.length > 0
}

/** False only where the fork pre-step would return without opening the
 *  store; true sends the event to it. Never throws. */
export function forkCheckNeeded(input: Record<string, unknown>): boolean {
  try {
    if (isCodexHook()) return false
    const sessionId = input['session_id']
    if (typeof sessionId !== 'string' || sessionId === '') return false
    const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    if (!existsSync(dbPath)) return false
    if (process.env[QUICK_TICKET_ENV] !== undefined) return true
    try { readFileSync(forkPendingPath(dbPath, sessionId)); return true } catch { /* no marker: the common case */ }
    let seen = false
    try { seen = readSessionBeacon(dbPath, process.ppid)?.cc_session_id === sessionId } catch { seen = false }
    if (seen) return false
    return namesWork(input)
  } catch { return true }
}
