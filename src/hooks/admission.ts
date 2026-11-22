/**
 * Admission by the event's own write (D563, D564, D565): a live Claude Code
 * hook learns that the store cannot be written now from the write it makes
 * for its event, never from a write of its own beforehand. A trial write
 * ahead of the real one told neither way: it could pass and the real write
 * then meet a lock taken between the two (the event a 500-character gap), it
 * could fail for its own size on a store the event's short row still fits (a
 * false outage), and it cost every healthy hook one more writer's turn.
 *
 * So the hook writes as it always did, and:
 *  - when the store refuses that write with an outage's refusal (locked past
 *    the hook's budget, read-only, unopenable, full, its disk failing:
 *    OUTAGE_RE) before any write of the event has landed, nothing of the
 *    event is in the store, and the event is kept whole beside it at its
 *    receipt moment for the drain to replay (door-wait.ts holdAtOutage), its
 *    session marked with the outage; the gap the failed write would have
 *    recorded is not recorded, since the whole event waits;
 *  - every later write the hook would try is refused at once with the same
 *    words (hooks/shared.ts openHookDb), so an event never waits a second
 *    budget on a store that already refused it;
 *  - once a write of the event has landed, a later refusal is a gap as it
 *    always was: part of the event is in the store, and a replay of the
 *    whole would write that part twice.
 *
 * A write has landed when a statement outside a transaction changed a row,
 * or a transaction in which a statement changed a row committed (the hook
 * handle reports both, hook-deadline.ts). Never under a replay, never for a
 * hook that did not ask (Codex's hooks, a library caller of a handler).
 * Its own leaf: the hook handle and the gap ledger both read it.
 */
import { replaying } from './replay-context.js'

/** The SQLite errors that mean the store cannot be written for a while. */
export const OUTAGE_RE = /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED|readonly|read-only|SQLITE_READONLY|unable to open database file|SQLITE_CANTOPEN|database or disk is full|SQLITE_FULL|disk I\/O error|SQLITE_IOERR/i

interface Admission { landed: boolean; refusal: string | null }

let current: Admission | null = null

/** A live hook's event: its first write decides whether it waits. */
export function admitByWrite(): void {
  current = { landed: false, refusal: null }
}

/** A write of the event landed: a later refusal is a gap, as before. */
export function noteWriteLanded(): void {
  if (current !== null && current.refusal === null && replaying() === null) current.landed = true
}

/**
 * A write of the event failed with `error`: true when that is the outage's
 * refusal of the event before any of its writes landed, kept as the reason
 * the event waits (the caller records no gap). Once refused, every later
 * failure of the event is part of the same refusal.
 */
export function refusedAtAdmission(error: string): boolean {
  if (current === null || replaying() !== null || current.landed) return false
  if (current.refusal !== null) return true
  if (!OUTAGE_RE.test(error)) return false
  current.refusal = error
  return true
}

/** The store's refusal of the event's first write, or null. */
export function admissionRefusal(): string | null {
  return replaying() === null ? current?.refusal ?? null : null
}

/** The refusal, taken: the admission ends (the event is kept whole now, and
 *  what the keeping records is recorded as such). */
export function takeAdmissionRefusal(): string | null {
  const r = admissionRefusal()
  current = null
  return r
}
