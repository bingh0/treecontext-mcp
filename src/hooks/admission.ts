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
 *    whole would write that part twice. One is not a gap: a workflow's launch
 *    refused after its call's row landed waits with only what the door does
 *    with it to replay (D1934, post-tool-door.ts openWorkflowRunAt).
 *
 * A write has landed when a statement outside a transaction changed a row,
 * or a transaction in which a statement changed a row committed (the hook
 * handle reports both, hook-deadline.ts). Never under a replay, never for a
 * hook that did not ask (Codex's hooks, a library caller of a handler).
 *
 * Only the event's own rows count (D912, the coordinator's decision under
 * D564): a hook's bookkeeping ahead of them (a subagent's placement by its
 * stop's transcript path, D669; a leg's key settled from its staged
 * echoes; a subagent's registration at its start; the journal's open over
 * the hook's connection, which notes when the store was last opened) runs
 * as `bookkeeping`,
 * and what it lands does not count. Each such write is one whose replay
 * finds its effect already there and does nothing again, so an event
 * whose bookkeeping landed and whose own row an outage then refused is
 * kept whole and replays to the store it would have made unrefused.
 * Once a gap of the event is recorded, the event is never kept whole
 * after it (the gap and a replay would both tell it).
 * Its own leaf: the hook handle and the gap ledger both read it.
 */
import { replaying } from './replay-context.js'

/** The SQLite errors that mean the store cannot be written for a while. */
export const OUTAGE_RE = /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED|readonly|read-only|SQLITE_READONLY|unable to open database file|SQLITE_CANTOPEN|database or disk is full|SQLITE_FULL|disk I\/O error|SQLITE_IOERR/i

interface Admission { landed: boolean; refusal: string | null }

let current: Admission | null = null
let bookkeepingDepth = 0

/** A live hook's event: its first write decides whether it waits. */
export function admitByWrite(): void {
  current = { landed: false, refusal: null }
}

/** A write of the event landed: a later refusal is a gap, as before. A
 *  write made as bookkeeping is not the event's own and does not count. */
export function noteWriteLanded(): void {
  if (bookkeepingDepth > 0) return
  if (current !== null && current.refusal === null && replaying() === null) current.landed = true
}

/** A gap of the event was recorded: a later refusal is part of it, never a
 *  reason to keep the whole event beside the store as well. */
export function noteGapRecorded(): void {
  endAdmission()
}

/** What follows can no longer be kept whole: a write the replay would not
 *  make again (a worker's send-back, whose moment a replay has passed), so
 *  its refusal is a gap, as once a write of the event has landed. */
export function endAdmission(): void {
  if (current !== null && current.refusal === null && replaying() === null) current.landed = true
}

/**
 * Run `fn`, a hook's bookkeeping ahead of its event's own row: what it
 * lands is not the event's landed write. Only for a write whose replay
 * finds its effect there and changes nothing (see the module comment); its
 * refusal by an outage is still the event's refusal (refusedAtAdmission).
 * A `fn` that returns a promise is bookkeeping until it settles (a hook
 * runs one event, so nothing else writes meanwhile).
 */
export function bookkeeping<T>(fn: () => T): T {
  bookkeepingDepth++
  let r: T
  try { r = fn() } catch (err) { bookkeepingDepth--; throw err }
  if (r instanceof Promise) return r.finally(() => { bookkeepingDepth-- }) as T
  bookkeepingDepth--
  return r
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
