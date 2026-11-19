/**
 * The field check's marks of launches whose script named no agent type
 * (field-check.ts, D656's third sign): a row of `store_config` per run,
 * kept from the launch to the run's result and no longer. Kept apart from
 * field-check.ts so the code that notices a run stopped unfinished
 * (workflow-runs.ts) can forget a mark without the two importing each other.
 */

/** The store_config key prefix of a launch whose script named no agent
 *  type, so every subagent of the run is a default one. */
export const FIELD_SCRIPT_PREFIX = 'field_check_default_agents:'

/** At most this many marks are kept: a run that never gets a result (a
 *  session killed, a client that stopped listing it) leaves one, and the
 *  oldest give way past the bound. */
export const FIELD_SCRIPT_MARKS_MAX = 100

interface Prepared { get(...p: unknown[]): unknown; run(...p: unknown[]): unknown }
export interface MarkHandle { prepare(sql: string): Prepared }

/** Keep the mark of a launch of `run` at `at` (the first launch's moment
 *  stays), and the newest FIELD_SCRIPT_MARKS_MAX of them only. */
export function markDefaultAgents(db: MarkHandle, run: string, at: number): void {
  db.prepare('INSERT OR IGNORE INTO store_config (key, value) VALUES (?, ?)').run(`${FIELD_SCRIPT_PREFIX}${run}`, String(at))
  db.prepare(
    `DELETE FROM store_config WHERE substr(key, 1, ?) = ? AND key NOT IN (
        SELECT key FROM store_config WHERE substr(key, 1, ?) = ? ORDER BY CAST(value AS REAL) DESC, key DESC LIMIT ?)`,
  ).run(FIELD_SCRIPT_PREFIX.length, FIELD_SCRIPT_PREFIX, FIELD_SCRIPT_PREFIX.length, FIELD_SCRIPT_PREFIX, FIELD_SCRIPT_MARKS_MAX)
}

/** Forget the mark of `run`; true when there was one. */
export function forgetDefaultAgents(db: MarkHandle, run: string): boolean {
  try {
    const r = db.prepare('DELETE FROM store_config WHERE key = ?').run(`${FIELD_SCRIPT_PREFIX}${run}`) as { changes?: number | bigint }
    return Number(r.changes ?? 0) > 0
  } catch { return false }
}
