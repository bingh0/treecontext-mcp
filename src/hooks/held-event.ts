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
 * its row; the session's end is not acted on here (the continuity unit's).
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
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { resolveDbPath, openHookDb, payloadWriter } from './shared.js'
import { recordHookGap } from './gap-ledger.js'
import { hasHeldEvents, insertHeldEvent, pendHeldEvent, pendingBytes, PENDING_HARD_BYTES, type HeldEvent } from '../persistence/held-events.js'
import { STORE_SAFETY_CAP } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'

/** The payload as kept, always valid JSON, and what was cut to fit the
 *  store's per-row cap: the client's JSON whole while it fits; past it, the
 *  longest string field is cut, then the next, until it fits, each cut
 *  field named in `cut` with its full length in characters. A cut keeps the
 *  longest prefix whose JSON text fits, measured after JSON.stringify (a
 *  quote or a control character takes more than one character there), and
 *  never ending inside a surrogate pair (longestFittingPrefix). Should strings alone not make it
 *  fit, only the payload's non-string scalar fields are kept and `cut` says
 *  so (`*` with the whole payload's length). */
export function heldEventContent(input: Record<string, unknown>, cap = STORE_SAFETY_CAP): { payload: string; cut: string | null } {
  const whole = JSON.stringify(input)
  if (whole.length <= cap) return { payload: whole, cut: null }
  const out: Record<string, unknown> = { ...input }
  const cut: Record<string, number> = {}
  for (;;) {
    const text = JSON.stringify(out)
    if (text.length <= cap) return { payload: text, cut: JSON.stringify(cut) }
    const longest = Object.entries(out)
      .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].length > 0)
      .sort((a, b) => b[1].length - a[1].length)[0]
    if (longest === undefined) break
    const [key, value] = longest
    if (cut[key] === undefined) cut[key] = (input[key] as string).length
    out[key] = longestFittingPrefix(out, key, value, cap)
  }
  const scalars = Object.fromEntries(Object.entries(input).filter(([, v]) => v === null || ['number', 'boolean'].includes(typeof v)))
  return { payload: JSON.stringify(scalars), cut: JSON.stringify({ '*': whole.length }) }
}

/** The longest prefix of `value` that, put under `key`, makes `out`'s
 *  JSON text fit `cap` (empty when none does). The search runs over code
 *  point boundaries only: there the JSON length only grows with the prefix
 *  (each code point adds at least one character), so a binary search finds
 *  the longest. Over every index it would not: a prefix ending on the first
 *  half of a surrogate pair is escaped as six characters where the whole
 *  pair costs two, so a shorter prefix can fail where a longer one fits
 *  (the review's fuzzer, 2026-11-19: up to five characters short). */
function longestFittingPrefix(out: Record<string, unknown>, key: string, value: string, cap: number): string {
  const bounds: number[] = [0]
  for (let k = 1; k <= value.length; k++) {
    const hi = value.charCodeAt(k - 1)
    const lo = value.charCodeAt(k)
    // k splits a pair when it falls between a first half and a second
    if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) continue
    bounds.push(k)
  }
  const fits = (k: number): boolean => JSON.stringify({ ...out, [key]: value.slice(0, k) }).length <= cap
  let lo = 0
  let hi = bounds.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(bounds[mid]!)) lo = mid
    else hi = mid - 1
  }
  return value.slice(0, fits(bounds[lo]!) ? bounds[lo]! : 0)
}

/** Hold one event, and act on it where its kind is acted on at receipt
 *  (`act`, D607, D647: a failure event settles the subagent it names, or
 *  leaves the main agent's failed turn its row), in the same transaction as
 *  the insert, so the act lands with the event or neither does. Only the
 *  event this hook inserted is acted on; one that waits beside the store is
 *  acted on by the drain that moves it in (held-events.ts). Never throws: a
 *  hook must not fail the client. */
export function holdEvent(input: Record<string, unknown>, kind: string, hook: string, act?: (db: DatabaseType, e: HeldEvent) => void): void {
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  if (sessionId === null) {
    // No session, nothing a reader could place it in; the debug log keeps it.
    dbg(`hook:${hook}`, 'no session id — not held', { kind })
    return
  }
  const writer = payloadWriter(input)
  const { payload, cut } = heldEventContent(input)
  const event: HeldEvent = { kind, sessionId, agentId: writer.agentId ?? null, agentType: writer.agentType ?? null, payload, cut, receivedAt: Date.now() / 1000 }
  let dbPath: string | null = null
  try {
    dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    const db = openHookDb(dbPath)
    try {
      if (!hasHeldEvents(db)) throw new Error('the store is below schema 038 (no held_events table)')
      if (act === undefined) insertHeldEvent(db, event)
      else {
        db.exec('BEGIN IMMEDIATE')
        try {
          insertHeldEvent(db, event)
          act(db, event)
          db.exec('COMMIT')
        } catch (err) {
          try { db.exec('ROLLBACK') } catch { /* not in a transaction */ }
          throw err
        }
      }
    } finally { db.close() }
    dbg(`hook:${hook}`, 'event held', { kind, sessionId })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    // Pending beside the store, whole, until this build's drain moves it
    // into the table; only a ledger nobody can write is a gap.
    try {
      const kept = dbPath !== null ? pendHeldEvent(dbPath, event) : 'not-kept'
      if (kept !== 'not-kept') {
        dbg(`hook:${hook}`, `event pending beside the store (${kept})`, { kind, error })
        return
      }
      dbg(`hook:${hook}`, 'event not held', { kind, error })
      if (dbPath !== null) {
        const pending = pendingBytes(dbPath)
        recordHookGap(dbPath, {
          hook, sessionId, ...(writer.agentId ? { agentId: writer.agentId } : {}), ...(writer.agentType ? { agentType: writer.agentType } : {}),
          at: event.receivedAt, error,
          lost: `The ${kind === 'session-end' ? 'session end' : 'failure'} Claude Code reported was not kept`
            + (pending >= PENDING_HARD_BYTES ? `: ${pending} bytes of held events already wait beside the store, past its ${PENDING_HARD_BYTES}-byte ceiling, for a drain of this build.` : '.'),
        })
      }
    } catch { /* the exit code stays 0 */ }
  }
}
