/**
 * What the journal keeps of a time it could not write its store (D563,
 * D564, D565, D588): an outage, as the events that met it say it.
 *
 * An event whose hook found the store refusing writes (locked past the
 * hook's budget, read-only, its disk full) waited whole beside the store
 * (hooks/door-wait.ts outageWaitOf) and was replayed by the drain once the
 * store could be written; one that could not even wait was lost, and its
 * gap record says so (gap-ledger.ts, `outage`). The drain counts both here,
 * per client session, in the store's config, as it writes them:
 *  - `first`, `last`: the moments the first and the last such event
 *    arrived, which is the span the journal was down as far as the
 *    session's events can say (choice 1: the outage's start and end are
 *    not observed apart from its events);
 *  - `held`: the events that waited and were written late, `lost`: those
 *    that could not wait.
 * Each outage of a session is its own record, by the id its first event
 * gave it (held-events.ts markSessionOutage). The line beside a workflow's result reads the
 * records of the run's sessions that overlap the run (D564), and the next
 * session's packet says a run's record was completed late, and what of it
 * was lost (D588), from the marks written when an outage's replay closed
 * a run.
 */

/** What these functions need of a connection. */
interface Prepares { prepare(sql: string): { get(...args: never[]): unknown; run(...args: never[]): unknown; all(...args: never[]): unknown } }

export const OUTAGE_KEY_PREFIX = 'journal_outage:'
export const LATE_RUN_KEY_PREFIX = 'late_run:'

export interface OutageRecord { session: string; id: string; first: number; last: number; held: number; lost: number }

const get = (db: Prepares, key: string): string | null =>
  (db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([key] as never[])) as { value: string } | undefined)?.value ?? null
const put = (db: Prepares, key: string, value: unknown): void => {
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(...([key, JSON.stringify(value)] as never[]))
}
const keyOf = (sessionId: string, outageId: string | null | undefined): string => `${OUTAGE_KEY_PREFIX}${sessionId}:${outageId ?? 'unknown'}`

/** Count events of a session that met one outage (its id, the moment its
 *  first event arrived, held-events.ts markSessionOutage): `from`..`to`
 *  their moments, `held` written late, `lost` not kept. In the caller's
 *  transaction where it has one. Each outage is its own record. */
export function noteOutage(db: Prepares, sessionId: string, outageId: string | null | undefined, add: { from: number; to: number; held?: number; lost?: number }): void {
  const key = keyOf(sessionId, outageId)
  let r: OutageRecord = { session: sessionId, id: outageId ?? 'unknown', first: add.from, last: add.to, held: 0, lost: 0 }
  try { const v = get(db, key); if (v !== null) r = { ...r, ...(JSON.parse(v) as Partial<OutageRecord>) } } catch { /* counted afresh */ }
  r.first = Math.min(r.first, add.from)
  r.last = Math.max(r.last, add.to)
  r.held += add.held ?? 0
  r.lost += add.lost ?? 0
  put(db, key, r)
}

/** The outage records of these sessions, each outage apart. */
export function outagesOf(db: Prepares, sessions: readonly string[]): OutageRecord[] {
  const out: OutageRecord[] = []
  const rows = db.prepare("SELECT key, value FROM store_config WHERE key LIKE 'journal\\_outage:%' ESCAPE '\\'").all() as Array<{ key: string; value: string }>
  const want = new Set(sessions)
  for (const row of rows) {
    try {
      const r = JSON.parse(row.value) as Partial<OutageRecord>
      if (typeof r.session !== 'string' || !want.has(r.session)) continue
      out.push({ session: r.session, id: String(r.id ?? 'unknown'), first: Number(r.first), last: Number(r.last), held: r.held ?? 0, lost: r.lost ?? 0 })
    } catch { /* a record that does not read says nothing */ }
  }
  return out.sort((a, b) => a.first - b.first)
}

/** How long the journal was down while a run ran, and how many events were
 *  lost, from the outages of the run's sessions that meet `from`..`to`:
 *  each outage's time counted only inside that window, the outages summed;
 *  the events lost in an outage that meets the window counted whole (a
 *  lost event's own moment is on its gap row, the count is the outage's).
 *  Null when no outage meets the window. */
export function downDuring(db: Prepares, sessions: readonly string[], from: number, to: number): { seconds: number; lost: number } | null {
  const met = outagesOf(db, sessions).filter((r) => r.first <= to && r.last >= from)
  if (met.length === 0) return null
  return {
    seconds: met.reduce((n, r) => n + Math.max(0, Math.min(r.last, to) - Math.max(r.first, from)), 0),
    lost: met.reduce((n, r) => n + r.lost, 0),
  }
}

/** A run whose result arrived while the store could not be written, and
 *  was recorded when it could be again (D588): the run, the session its
 *  result arrived in, the result's moment and the moment it was recorded. */
export interface LateRun { run: string; session: string; resultAt: number; recordedAt: number }

/** Mark a run's record completed late, once (the replay's transaction). */
export function markRunLate(db: Prepares, r: LateRun): void {
  if (get(db, LATE_RUN_KEY_PREFIX + r.run) !== null) return
  put(db, LATE_RUN_KEY_PREFIX + r.run, r)
}

/** The runs marked completed late and not yet told, oldest result first. */
export function lateRuns(db: Prepares): LateRun[] {
  const rows = db.prepare("SELECT value FROM store_config WHERE key LIKE 'late\\_run:%' ESCAPE '\\'").all() as Array<{ value: string }>
  const out: LateRun[] = []
  for (const row of rows) { try { out.push(JSON.parse(row.value) as LateRun) } catch { /* unreadable: said nothing of */ } }
  return out.sort((a, b) => a.resultAt - b.resultAt)
}

/** A late run told: its mark goes, so it is said once. */
export function lateRunTold(db: Prepares, run: string): void {
  db.prepare('DELETE FROM store_config WHERE key = ?').run(...([LATE_RUN_KEY_PREFIX + run] as never[]))
}
