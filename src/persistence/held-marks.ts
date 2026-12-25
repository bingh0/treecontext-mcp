/**
 * The marks beside the store that a session has events waiting or was met
 * by an outage (D563, D564): what every hook reads on its ordinary path
 * (hooks/door-wait.ts outageWaitOf, doorWaitOf), a leaf of a few stats and
 * reads, so that check loads none of the ledger's graph (#65). The ledger
 * (held-events.ts) re-exports all of it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ledgerPaths, rawLedgerPaths } from '../hooks/gap-ledger.js'
import { heldNames, heldPlaces, makeSessionDir, pendingDirExists, sessionDirExists, sessionDirName } from './pending-events.js'

/** The directory beside the store whose files named, in earlier builds of
 *  beta.5, the sessions that had an event waiting. This build's waiting
 *  signal is a session's own directory of pending events
 *  (pending-events.ts): an event of such a session waits too, behind it,
 *  whatever the store's schema, so no event is acted on ahead of one its
 *  session received earlier (hooks/door-wait.ts). A mark an earlier build
 *  left is still read, and let go once no pending event names its session. */
export const WAITING_SESSIONS_DIR = 'held-events-waiting'

/** A session's mark's name, its pending directory's. */
export const waitingNameOf = sessionDirName

/** Mark a session as having an event waiting: its pending directory made,
 *  before its event is published there (the drain lets an empty one go).
 *  Best-effort: a mark that cannot be made leaves only the order across the
 *  window to the drain's sort by moment. */
export function markSessionWaiting(dbPath: string, sessionId: string): void {
  makeSessionDir(dbPath, sessionId)
}

/** Whether any event waits beside the store at all: the cheap check a hook
 *  makes before it reads its session's chain. */
export function anyWaiting(dbPath: string): boolean {
  return pendingDirExists(dbPath) || [WAITING_SESSIONS_DIR, ...heldNames(OUTAGE_SESSIONS_DIR)].flatMap((n) => rawLedgerPaths(dbPath, n)).some((p) => existsSync(p))
}

/** Beside the store: the sessions an outage marked (D564), each with the
 *  outage's id and the store's refusal that began it. A mark goes with its
 *  session's waiting mark, once the drain has written every event of the
 *  session that waited (clearWaitingMarks). Under a name of this build's
 *  own, since 0.1.0-beta.5's drain lets every mark under its name go where
 *  it finds no event of the session under its other (D1865). */
export const OUTAGE_SESSIONS_DIR = 'held-events-kept-outage'

/** Mark a session as met by an outage, once: an outage already marked
 *  keeps its id. `outageId`: the outage another session's mark names (a
 *  /clear's start held behind the session it continues). Returns the
 *  outage's id. */
export function markSessionOutage(dbPath: string, sessionId: string, refusal: string, atMs: number, outageId?: string): string {
  const held = sessionOutageOf(dbPath, [sessionId])
  if (held !== null) return held.id
  const id = outageId ?? String(Math.round(atMs))
  for (const dir of ledgerPaths(dbPath, OUTAGE_SESSIONS_DIR)) {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(dir, waitingNameOf(sessionId)), JSON.stringify({ session: sessionId, id, refusal: refusal.slice(0, 500) }), { mode: 0o600 })
      return id
    } catch { /* the next place */ }
  }
  return id
}

/** The outage that marked any of these sessions, or null. */
export function sessionOutageOf(dbPath: string, sessionIds: readonly string[]): { id: string; refusal: string } | null {
  for (const dir of heldPlaces(dbPath, OUTAGE_SESSIONS_DIR)) {
    for (const s of sessionIds) {
      try {
        const m = JSON.parse(readFileSync(join(dir, waitingNameOf(s)), 'utf8')) as { id?: unknown; refusal?: unknown }
        if (typeof m.id === 'string') return { id: m.id, refusal: typeof m.refusal === 'string' ? m.refusal : 'the store could not be written' }
      } catch { /* not marked here */ }
    }
  }
  return null
}

/** Whether any of these sessions (a session and the ones it continues
 *  across a /clear) has an event waiting: its pending directory, or an
 *  earlier build's mark. A few stats per session and place. */
export function sessionsWaiting(dbPath: string, sessionIds: readonly string[]): boolean {
  if (sessionDirExists(dbPath, sessionIds)) return true
  // A session an outage marked waits behind it too, until the drain lets
  // the mark go: its first event may have been one no place could keep,
  // whose pending directory could not be made either.
  for (const dir of [...ledgerPaths(dbPath, WAITING_SESSIONS_DIR), ...heldPlaces(dbPath, OUTAGE_SESSIONS_DIR)]) {
    for (const s of sessionIds) if (existsSync(join(dir, waitingNameOf(s)))) return true
  }
  return false
}
