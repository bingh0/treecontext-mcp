/**
 * Where the upgrade's pass (run-by-names.ts, D548) leaves its notice: a
 * leaf, so the prompt hook asks whether a notice is kept for its session
 * without loading the pass's graph (#65); run-by-names.ts re-exports both.
 */

/** Where the upgrade's pass leaves its report for the open's output and
 *  the next session start's packet (store_config). */
export const RUN_BY_PASS_REPORT_KEY = 'run_by_pass_report'

/** The store_config key of the pass's report kept for one session: the
 *  first session after the upgrade, whose start waited out the upgrade and
 *  was replayed after the migration (keepRunByPassReportFor). */
export const runByPassReportKeyOf = (sessionId: string): string => `${RUN_BY_PASS_REPORT_KEY}:${sessionId}`
