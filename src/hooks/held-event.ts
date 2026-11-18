/**
 * A client event the journal receives and holds (D519, D607, D637, D647):
 * Claude Code's session-end event (`SessionEnd`, hooks/session-end.ts) and
 * its failure event (`StopFailure`, hooks/stop-failure.ts). Each is staged
 * as the client sent it, the payload whole as JSON, at the moment the hook
 * received it, under its kind (capture-marks.ts SESSION_END_KIND,
 * STOP_FAILURE_KIND); a failure naming a subagent is staged under that
 * subagent's `agent_id` and `agent_type`. Nothing else: no registration is
 * written, no subagent or run settled, no row written in a lane. What the
 * journal does with a held event is built by the units that build those
 * rulings; until then the drain writes no entry from it (capture-marks.ts
 * HELD_EVENT_KINDS says which readers skip it).
 *
 * Like every capture hook it prints nothing and exits 0 whatever happens
 * (the client ignores a StopFailure hook's output, and shows a SessionEnd
 * hook's stderr to the developer); its one write waits on the store by the
 * clock within HOOK_DB_TIMEOUT_MS (writeStaging), and a write the store
 * refuses goes to the gap ledger (D314), as any staging write's does. On a
 * store with no kind column the event is not staged unmarked: it is a gap.
 */
import { resolveDbPath, writeStaging, payloadWriter } from './shared.js'
import { STORE_SAFETY_CAP } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'

/** The payload as staged: the client's JSON, whole while it fits the
 *  store's per-row cap; past it, `last_assistant_message`, the one field
 *  of unbounded length either event carries, is cut until it fits. */
export function heldEventContent(input: Record<string, unknown>): string {
  const whole = JSON.stringify(input)
  if (whole.length <= STORE_SAFETY_CAP) return whole
  const msg = input['last_assistant_message']
  if (typeof msg !== 'string') return whole.slice(0, STORE_SAFETY_CAP)
  const keep = Math.max(0, msg.length - (whole.length - STORE_SAFETY_CAP))
  return JSON.stringify({ ...input, last_assistant_message: msg.slice(0, keep) })
}

/** Stage one held event. Never throws: a hook must not fail the client. */
export function stageHeldEvent(input: Record<string, unknown>, kind: string, scope: string): void {
  try {
    const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
    if (sessionId === null) {
      // No session, nothing a reader could place it in; the debug log keeps it.
      dbg(scope, 'no session id — not staged', { kind })
      return
    }
    const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : undefined
    writeStaging(resolveDbPath(cwd), {
      sessionId,
      role: 'assistant',
      content: heldEventContent(input),
      timestamp: Date.now() / 1000,
      kind,
      ...payloadWriter(input),
    }, undefined, { keepKind: true })
    dbg(scope, 'held event staged', { kind, sessionId })
  } catch (err) {
    dbg(scope, 'held event not staged', { kind, error: err instanceof Error ? err.message : String(err) })
  }
}
