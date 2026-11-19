/**
 * The client events the journal holds before it acts on them (D519, D607,
 * D637, D647; migration 038): Claude Code's session-end event and its
 * failure event, each kept whole, as the client sent it, at the moment its
 * hook received it. A failure naming a subagent is kept under that
 * subagent's `agent_id` and `agent_type`.
 *
 * Its own table, apart from staging, on purpose: no drain reads it, of this
 * build or an earlier one, so a held event is never journaled as a row of
 * its own; no purge reads it, so it stays until a later unit of this build
 * acts on it. What the journal does with a session's end or a failure (the
 * session's end recorded on its registration, a subagent settled, a failed
 * turn's row) is those units'; they read this table by `kind`.
 *
 * A hook that cannot write the table (a store an earlier build's server has
 * not yet taken to schema 038, which hooks never do themselves, or a store
 * that refuses the write past the hook's budget) keeps the event pending,
 * whole, in a ledger beside the store (HELD_PENDING_FILE), which no earlier
 * build reads; this build's drain moves each pending event into the table,
 * once (by its ledger id), when the store has it. So no event is lost to an
 * upgrade, and no drain journals one.
 */
import { appendLedgerLine, claimLedgerLines } from '../hooks/gap-ledger.js'

export const SESSION_END_KIND = 'session-end'
export const STOP_FAILURE_KIND = 'stop-failure'
export const HELD_EVENT_KINDS: readonly string[] = [SESSION_END_KIND, STOP_FAILURE_KIND]

export const HELD_EVENTS_TABLE = 'held_events'

/** What these functions need of a connection: a hook's own handle or the
 *  library's Database wrapper. */
interface Prepares { prepare(sql: string): { get(...args: never[]): unknown; run(...args: never[]): unknown } }

/** The table, spelled once: the migration and the hook's existence check
 *  read it. `payload` is the client's JSON, always valid JSON; `cut` names
 *  each string field cut to fit the per-row cap with its full length, or
 *  is NULL when nothing was cut. */
export const HELD_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS ${HELD_EVENTS_TABLE} (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  agent_id    TEXT,
  agent_type  TEXT,
  payload     TEXT NOT NULL,
  cut         TEXT,
  received_at REAL NOT NULL,
  ledger_id   TEXT
);
CREATE INDEX IF NOT EXISTS idx_held_events_session ON ${HELD_EVENTS_TABLE} (session_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS idx_held_events_ledger ON ${HELD_EVENTS_TABLE} (ledger_id) WHERE ledger_id IS NOT NULL;
`

/** The ledger beside the store a held event waits in while the table cannot
 *  take it (hooks/gap-ledger.ts ledgerPaths). */
export const HELD_PENDING_FILE = 'held-events-pending.jsonl'

export interface HeldEvent {
  kind: string
  sessionId: string
  agentId?: string | null
  agentType?: string | null
  payload: string
  cut?: string | null
  receivedAt: number
  /** Set on an event moved from the pending ledger: its id there. */
  ledgerId?: string | null
}

/** True when the store has the table (schema 038 or later). */
export function hasHeldEvents(db: Prepares): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(HELD_EVENTS_TABLE as never) !== undefined
}

/** Hold one event. One autocommit INSERT. */
export function insertHeldEvent(db: Prepares, e: HeldEvent): void {
  db.prepare(
    // Only a ledger id seen before is skipped (a pending event moved twice);
    // OR IGNORE would also swallow a NOT NULL refusal.
    `INSERT INTO ${HELD_EVENTS_TABLE} (kind, session_id, agent_id, agent_type, payload, cut, received_at, ledger_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ledger_id) WHERE ledger_id IS NOT NULL DO NOTHING`,
  ).run(...([e.kind, e.sessionId, e.agentId ?? null, e.agentType ?? null, e.payload, e.cut ?? null, e.receivedAt, e.ledgerId ?? null] as never[]))
}

/** Keep an event pending beside the store. True when a ledger took it. */
export function pendHeldEvent(dbPath: string, e: HeldEvent): boolean {
  const ledgerId = `${Math.round(e.receivedAt * 1000).toString(36)}-${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return appendLedgerLine(dbPath, HELD_PENDING_FILE, JSON.stringify({ ...e, ledgerId }))
}

/** Move the store's pending held events into the table (this build's
 *  drain, each tick): each once, by its ledger id; the claimed ledger is let
 *  go only once all of it landed, else read again next tick. A line that
 *  does not parse is kept in the table as it was read, under its own kind
 *  `unreadable`, never dropped. Returns how many were moved. */
export function settlePendingHeldEvents(db: Prepares, dbPath: string, opts: { graceMs?: number } = {}): number {
  if (!hasHeldEvents(db)) return 0
  const { lines, done } = claimLedgerLines(dbPath, HELD_PENDING_FILE, opts)
  let moved = 0
  for (const line of lines) {
    let e: HeldEvent
    try {
      const raw = JSON.parse(line) as HeldEvent
      if (typeof raw.kind !== 'string' || typeof raw.sessionId !== 'string' || typeof raw.payload !== 'string' || typeof raw.receivedAt !== 'number') throw new Error('not a held event')
      e = raw
    } catch {
      e = { kind: 'unreadable', sessionId: '', payload: JSON.stringify({ line }), receivedAt: Date.now() / 1000, ledgerId: `unreadable-${line.length}-${line.slice(0, 64)}` }
    }
    insertHeldEvent(db, e)
    moved++
  }
  done()
  return moved
}
