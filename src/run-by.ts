/**
 * Who opened and who closed a run, as a reader is told it (features/
 * journal-workflow-continuity.feature; rulings D515, D516, D517, D540 as
 * D639 restates it, D541).
 *
 * Who opened or closed a run reads as one of four, by the state the row is
 * in now (D639): an agent's name; closed with no agent named (a workflow's
 * run, closed by its result, or stopped with its session or before
 * finishing, D517, D519, D528, D615); "not yet known" while it can still be
 * learned (D515); "never identified" once it cannot, with why (D540). The
 * store keeps what was seen on the run's open or close row:
 *  - a name: `opened_by` / `closed_by`;
 *  - not yet known: no name, `_by_src` `pending` (runs.ts BY_PENDING): the
 *    tools door could not tell the writer at insert, or the session it was
 *    called in was one the journal had not identified (`_writer_src`
 *    `unregistered`); named when the call's echo or the session's
 *    registration shows who (persistence/run-by-names.ts);
 *  - never identified: no name, `_by_src` `never-identified`, with why
 *    (`_by_why`): the session ended, or the upgrade's pass found no record
 *    of who it was for a row an earlier build recorded as "unnamed" (D541);
 *    named later on evidence, as any late correction is.
 * No row is ever recorded as "unnamed" (D516).
 */
import { BY_SRC_KEY, BY_PENDING, OPENED_BY_KEY, CLOSED_BY_KEY, RUN_OPEN_KIND, RUN_CLOSE_KIND, runOpenOf, runClosesOf, type RunReadHandle } from './runs.js'

/** `_by_src` of a run's open or close whose writer will never be learned (D540). */
export const BY_NEVER_IDENTIFIED = 'never-identified'
/** `_by_src` of a run's open or close named later from the journal's own
 *  records: the session's registration with the call's echo (D515, D541). */
export const BY_RECORDS = 'records'
/** Why a run's open or close was never identified (D540), store-only. */
export const BY_WHY_KEY = '_by_why'
/** When a row not known at insert was named from the records, store-only. */
export const BY_NAMED_AT_KEY = '_by_named_at'

/** The words a reader is told (D515, D540). */
export const NOT_YET_KNOWN = 'not yet known'
export const NEVER_IDENTIFIED = 'never identified'

/** Why (D540): the session ended, or was found gone, never identified. */
export const WHY_SESSION_ENDED = 'the session it was written in ended without the journal identifying it'
export const WHY_SESSION_GONE = 'the session it was written in was found gone without the journal identifying it'
/** Why (D541): an earlier build recorded it as "unnamed" and the journal's
 *  own records do not show who it was. */
export const WHY_BEFORE_BETA5 = 'recorded with no name before 0.1.0-beta.5, and the journal\'s own records do not show who it was'
/** Why: the library's caller named no one, and no session stands behind
 *  the library door (choice 1: the library door gives no session to learn
 *  from, so its row is never identified from the start). */
export const WHY_LIBRARY_NAMED_NO_ONE = 'opened or closed through the library with no one named, so there is no session to learn it from'

/** The word a version before 0.1.0-beta.5 recorded for an opener or
 *  closer it could not name (D516); read, never written. */
export const UNNAMED_WORD = 'unnamed'
/** Why (D541): a row imported from a file whose store recorded it so. */
export const WHY_IMPORTED_UNNAMED = 'imported from a file whose store, a version before 0.1.0-beta.5, recorded it with no name'
/** Why (D541): a row an older server wrote after the upgrade's pass, in
 *  the moments before it saw the store's new schema and stepped aside. */
export const WHY_OLDER_SERVER_UNNAMED = 'recorded with no name by a version before 0.1.0-beta.5 still serving this store after its upgrade'

/** The two "never identified" reasons a session gives (D540). */
export const SESSION_WHYS: readonly string[] = [WHY_SESSION_ENDED, WHY_SESSION_GONE]

export type RunByState = 'named' | 'no agent named' | 'not yet known' | 'never identified'

export interface RunByWording {
  state: RunByState
  /** What a reader is told. */
  reads: string
  /** The agent named, where one is. */
  by?: string
  /** Why it was never identified (D540). */
  why?: string
}

/** How one open or close row's writer reads, from what the row holds. */
export function runByWordingOf(meta: Record<string, unknown>, side: 'open' | 'close'): RunByWording {
  const by = meta[side === 'open' ? OPENED_BY_KEY : CLOSED_BY_KEY]
  // D541: the word an earlier build wrote for no one is never a name. A
  // row still carrying it is one the upgrade's pass did not reach: an
  // imported row (the file's word), or one an older server still holding
  // the store wrote after the pass.
  if (by === UNNAMED_WORD) {
    return { state: 'never identified', reads: NEVER_IDENTIFIED, why: meta['_handoff_file'] !== undefined ? WHY_IMPORTED_UNNAMED : WHY_OLDER_SERVER_UNNAMED }
  }
  if (typeof by === 'string' && by !== '') return { state: 'named', reads: by, by }
  const src = meta[BY_SRC_KEY]
  if (src === BY_NEVER_IDENTIFIED) {
    const why = typeof meta[BY_WHY_KEY] === 'string' ? meta[BY_WHY_KEY] : undefined
    return { state: 'never identified', reads: NEVER_IDENTIFIED, ...(why !== undefined ? { why } : {}) }
  }
  if (src === BY_PENDING) return { state: 'not yet known', reads: NOT_YET_KNOWN }
  // A workflow's run, closed by its result (D517): the close names no one.
  if (side === 'close' && typeof meta['closed_via'] === 'string') {
    return { state: 'no agent named', reads: typeof meta['reason'] === 'string' && meta['reason'] === 'the workflow finished'
      ? 'closed by the workflow finishing, with no agent named'
      : `closed when its result arrived, with no agent named (${String(meta['reason'] ?? 'no reason given')})` }
  }
  // A row an earlier build wrote with no `by` and no mark: nothing tells who.
  return { state: 'never identified', reads: NEVER_IDENTIFIED }
}

/** A run's open or close that arrived by import, where this store wrote
 *  none (the file's account, read in the same words). */
function importedRowOf(db: RunReadHandle, treeId: number | null, run: string, kind: string): { metadata: Record<string, unknown> } | null {
  const r = db.prepare(
    `SELECT metadata_json FROM nodes WHERE ${treeId === null ? 'tree_id IN (SELECT tree_id FROM trees)' : 'tree_id = ?'}
        AND json_valid(metadata_json) AND json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$.kind') = ?
        AND substr(COALESCE(session_key, ''), 1, 8) = 'handoff:' ORDER BY created_at DESC, insert_generation DESC, rowid DESC LIMIT 1`,
  ).get(...(treeId === null ? [] : [treeId]), run, kind) as { metadata_json: string | null } | undefined
  if (!r) return null
  try { return { metadata: JSON.parse(r.metadata_json ?? '{}') as Record<string, unknown> } } catch { return null }
}

/** A run's opener and closer as a reader reads them (D639): the closer of
 *  this store's newest close; null for a run still open. A workflow's run
 *  is read by its census (`workflow`): open again after a relaunch however
 *  many closes an earlier launch left (D524), and naming no closer when it
 *  stopped unfinished (`stopped`, the read's word for how). */
export function runByRead(
  db: RunReadHandle, treeId: number | null, run: string,
  workflow?: { open: boolean; stopped: string | null },
): { opened_by: RunByWording | null; closed_by: RunByWording | null } {
  const open = runOpenOf(db, treeId, run) ?? importedRowOf(db, treeId, run, RUN_OPEN_KIND)
  const close = runClosesOf(db, treeId, run).at(-1) ?? importedRowOf(db, treeId, run, RUN_CLOSE_KIND)
  const closedBy = workflow?.stopped ? { state: 'no agent named' as const, reads: `${workflow.stopped}, with no agent named` }
    : workflow?.open === true ? null
      : close !== null ? runByWordingOf(close.metadata, 'close') : null
  return { opened_by: open !== null ? runByWordingOf(open.metadata, 'open') : null, closed_by: closedBy }
}
