/**
 * A client event the journal receives and holds (D519, D607, D637, D647):
 * Claude Code's session-end event (`SessionEnd`, hooks/session-end.ts) and
 * its failure event (`StopFailure`, hooks/stop-failure.ts). Each is kept in
 * the store's `held_events` table (persistence/held-events.ts, migration
 * 038) as the client sent it, the payload whole as JSON, at the moment the
 * hook received it, under its kind; a failure naming a subagent is kept
 * under that subagent's `agent_id` and `agent_type`. The held event itself
 * is never staged, so no drain of any build journals it. A failure event is
 * acted on at receipt (stop-failure.ts, subagent-endings.ts actOnFailure):
 * the subagent it names is settled, or the main agent's failed turn gets
 * its row; the session's end is acted on in the same transaction that
 * holds it (session-ends.ts actOnSessionEnd).
 *
 * Like every capture hook it prints nothing and exits 0 whatever happens
 * (the client ignores a StopFailure hook's output, and shows a SessionEnd
 * hook's stderr to the developer); its one write waits on the store by the
 * clock within HOOK_DB_TIMEOUT_MS (openHookDb). A store that refuses the
 * write, or one an earlier build's server has not yet taken to schema 038
 * (hooks never migrate, JF-8), gets the event pending in a ledger beside it
 * that no earlier build reads (persistence/held-events.ts), moved into the
 * table by this build's drain; only when no ledger can be written either
 * is it a gap record (D314), naming the event and carrying none of its
 * payload.
 */
import { resolveDbPath, openHookDb, payloadWriter, HOOK_STARTED_AT, HOOK_BUSY_SLICE_MS } from './shared.js'
import { hookStoreOn, hookNamespaceOf } from './hook-store.js'
import { readSessionNamespaceAnnotation } from '../session-beacon.js'
import { recordHookGap } from './gap-ledger.js'
import { hasHeldEvents, insertHeldEvent, pendHeldEvent, pendingBytes, eventLedgerId, markSessionWaiting, markSessionOutage, sessionsWaiting, PENDING_HARD_BYTES, type HeldEvent } from '../persistence/held-events.js'
import { OUTAGE_RE } from './admission.js'
import { dbg } from '../debug.js'
import { inImmediate } from '../session-ends.js'
import type { DatabaseSync } from 'node:sqlite'

import { heldEventContent } from '../persistence/json-cut.js'
export { heldEventContent }

/** Hold one event. With `viaStore` (the failure event, D607, D647), the
 *  event is landed through the hooks door (FlatStore.landHeldEvent), which
 *  holds it and acts on it in ONE transaction: the act lands with the event
 *  or neither does. A store the door may not write at this build's schema
 *  gets the event pending beside it, never held unacted: this build's
 *  drain lands and acts on it when it moves it in. Never throws: a hook
 *  must not fail the client. */
/** Returns whether the event was held in the store now (and, with `act`,
 *  acted on): false where it waits beside the store for the drain, or was
 *  not kept. */
export async function holdEvent(input: Record<string, unknown>, kind: string, hook: string, opts: { viaStore?: boolean; act?: (db: DatabaseSync, e: HeldEvent) => void } = {}): Promise<boolean> {
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  if (sessionId === null) {
    // No session, nothing a reader could place it in; the debug log keeps it.
    dbg(`hook:${hook}`, 'no session id — not held', { kind })
    return false
  }
  const writer = payloadWriter(input)
  const { payload, cut } = heldEventContent(input)
  // T2: the ledger id is made here, before any land: a re-pend of the same
  // event conflicts on it, so the drain recognises it as already held.
  const receivedAt = Date.now() / 1000
  const event: HeldEvent = { kind, sessionId, agentId: writer.agentId ?? null, agentType: writer.agentType ?? null, payload, cut, receivedAt, ledgerId: eventLedgerId(kind, input, receivedAt) }
  let dbPath: string | null = null
  // Every handle this hook opens, closed after the land, never inside the
  // try whose failure pends the event: nothing after the commit can turn a
  // landed event into a pended one (T2).
  const toClose: Array<() => unknown> = []
  try {
    dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    const db = openHookDb(dbPath)
    toClose.push(() => db.close())
    if (!hasHeldEvents(db)) throw new Error('the store is below schema 038 (no held_events table)')
    // An earlier event of its session waits beside the store for this
    // build's door (door-wait.ts): this one waits behind it, in order.
    if (sessionsWaiting(dbPath, [sessionId])) throw new Error('an earlier event of its session waits beside the store')
    if (opts.act !== undefined) {
      // The session's end (D519, D637): held and acted on in ONE immediate
      // transaction, as FlatStore.landHeldEvent lands it from the ledger.
      const act = opts.act
      inImmediate(db, () => { if (insertHeldEvent(db, event)) act(db, event) })
    } else if (opts.viaStore !== true) insertHeldEvent(db, event)
    else {
      const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
      if (!opened || 'refused' in opened) throw new Error(`the hooks door may not write this store (${opened && 'refused' in opened ? opened.refused : 'no registry for legs'})`)
      toClose.unshift(() => opened.store.close())
      opened.store.landHeldEvent(event)
    }
    dbg(`hook:${hook}`, 'event held', { kind, sessionId })
    await closeAll(toClose)
    return true
  } catch (err) {
    await closeAll(toClose)
    const error = err instanceof Error ? err.message : String(err)
    // Pending beside the store, whole, until this build's drain moves it
    // into the table; only a ledger nobody can write is a gap.
    try {
      // Its session marked as waiting first (door-wait.ts): nothing of it is
      // acted on ahead of this event.
      if (dbPath !== null) markSessionWaiting(dbPath, sessionId)
      // #28: the namespace this hook would have landed it in, kept with it.
      if (dbPath !== null) event.namespace = namespaceOf(dbPath, sessionId)
      const kept = dbPath !== null ? pendHeldEvent(dbPath, event) : 'not-kept'
      // #23: a store that refused the event with an outage's refusal marks
      // its session with the outage too, as any event an outage meets first
      // (door-wait.ts holdAtOutage): its later events wait behind it as part
      // of that outage, and a waiting mark never stands without its cause.
      if (kept !== 'not-kept' && dbPath !== null && OUTAGE_RE.test(error)) markSessionOutage(dbPath, sessionId, error, Date.now())
      if (kept !== 'not-kept') {
        dbg(`hook:${hook}`, `event pending beside the store (${kept})`, { kind, error })
        return false
      }
      dbg(`hook:${hook}`, 'event not held', { kind, error })
      if (dbPath !== null) {
        const pending = pendingBytes(dbPath)
        recordHookGap(dbPath, {
          hook, sessionId, ...(writer.agentId ? { agentId: writer.agentId } : {}), ...(writer.agentType ? { agentType: writer.agentType } : {}),
          at: event.receivedAt, error, notKept: true,
          lost: `The ${kind === 'session-end' ? 'session end' : 'failure'} Claude Code reported was not kept`
            + (pending >= PENDING_HARD_BYTES ? `: ${pending} bytes of held events already wait beside the store, past its ${PENDING_HARD_BYTES}-byte ceiling, for a drain of this build.` : '.'),
        })
      }
    } catch { /* the exit code stays 0 */ }
  }
  return false
}

/** The namespace the hooks door resolves for a session (hook-store.ts
 *  hookNamespaceOf), on a short read-only connection; the session's
 *  annotation alone where the store cannot be read now. */
function namespaceOf(dbPath: string, sessionId: string): string | null {
  try {
    const db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    try { return hookNamespaceOf(db, dbPath, sessionId) } finally { db.close() }
  } catch {
    try { return readSessionNamespaceAnnotation(dbPath, sessionId)?.namespace ?? null } catch { return null }
  }
}

/** Close each handle, in order, swallowing what a close throws. */
async function closeAll(fns: Array<() => unknown>): Promise<void> {
  for (const f of fns.splice(0)) { try { await f() } catch { /* closed, or gone */ } }
}
