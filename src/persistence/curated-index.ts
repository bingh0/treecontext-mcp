/**
 * The curated unique indexes, spelled once (D164, D221, D391).
 *
 * Curated dedup is a partial unique index on (tree_id, fingerprint): two
 * curated rows of one lane with the same content cannot both exist, and
 * insertNode's ON CONFLICT target names this predicate. A handoff lane
 * (`session_key` behind the `handoff:` prefix, ./../handoff.ts) is outside
 * it: an imported entry is present or new by IDENTITY — its id, or a
 * back-pointer — never by content, so a teammate's chapter that happens to
 * read like one of the receiver's own still lands (D164: content only
 * where the file carries no identity).
 *
 * Every site that creates the index or asks who holds a curated slot uses
 * these strings — the DDL in migrations 023, 024 and 025, insertNode's
 * conflict target, and curatedHolder — so no rebuild can resurrect the
 * old, unpartitioned definition and the predicate the index enforces is
 * the one the holder lookup reads. `substr` rather than LIKE, so the
 * case_sensitive_like pragma cannot change what the index covers.
 */
export const CURATED_INDEX_WHERE =
  "dedup_class = 'curated' AND (session_key IS NULL OR substr(session_key, 1, 8) != 'handoff:')"

export const CURATED_INDEX_DDL =
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_nodes_curated_fp ON nodes(tree_id, fingerprint) WHERE ${CURATED_INDEX_WHERE};`

/**
 * A ticket-door worker's curated dedup is its own lane's (D391): its lane
 * is its whole session, so two workers, or a worker and the main session,
 * writing the same text leave two rows, one in each lane. Such a row takes
 * this dedup class, which the curated index above does not cover (its
 * predicate names `'curated'` alone, so it needed no rebuild), and the
 * worker index below keys it by its session as well: a worker's own
 * repeat still dedups, within its session.
 *
 * The class is chosen at insert from the store's own stamp
 * (dedup-identity.ts dedupClassOf, isWorkerLaneStamp): `_writer_agent_id`
 * `worker` with `_writer_src` `declared`, which the store writes only from
 * the registry's worker registration (the tools door's resolveWriter for
 * the lane serve trusts, the library door's leg stamp), and a caller's copy
 * of either key is dropped at the insert tool. A hooks-door subagent leg
 * shares its parent's session and carries its own agent id, so it keeps
 * the curated class until `0.1.0-beta.5` (D392). Migration 033 adds the
 * index; no existing row changes class.
 */
export const WORKER_CURATED_CLASS = 'worker_curated'

export const WORKER_INDEX_WHERE = `dedup_class = '${WORKER_CURATED_CLASS}'`

export const WORKER_INDEX_DDL =
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_nodes_worker_curated_fp ON nodes(tree_id, session_key, fingerprint) WHERE ${WORKER_INDEX_WHERE};`

/**
 * A note whose writer is only a guess (owner ruling 16, migration 045): a
 * row the tools door stamped `provisional`, `concurrent` or `ambiguous`,
 * whose call's echo has not yet named its writer (D240). Such a row holds
 * no curated slot, so no later note is ever folded into it: two subagents'
 * identical notes written while the store cannot tell them apart are two
 * rows, each healed by its own echo. The class lies outside both unique
 * indexes above (their predicates name `'curated'` and `'worker_curated'`
 * alone), so the indexes keep their definitions; what changes is which
 * rows they hold, and 045 moves the existing rows whose stamp is still a
 * guess out of the curated index into this class. When the echo names the
 * writer exactly, the row takes the slot if no other row holds it, and
 * `curated_dup` (outside the index, as an update's twin does) if one does
 * (writer-heal.ts settleNoteClass): the two rows stay two, never merged; a
 * row the echo names a subagent's takes SUBAGENT_CURATED_CLASS (below), its
 * own lane's, and never the tree's slot (D802).
 */
export const GUESSED_CURATED_CLASS = 'curated_guessed'

/** A curated row outside the index because another row holds its text's
 *  slot (store.ts arbiterUpdateValues; writer-heal.ts settleNoteClass),
 *  or, a subagent's, because its own lane already held the text when its
 *  echo named it (D802). */
export const CURATED_DUP_CLASS = 'curated_dup'

/**
 * A subagent's note whose writer is known (the owner's ruling D802,
 * amending D796): its dedup is its own lane's, never the tree's. A
 * subagent shares its parent's session, so no column the indexes key by
 * tells its lane; its lane is its agent id (`_writer_agent_id`), unique to
 * one subagent across its whole life, a /clear included, within its
 * registration's lane (D802: another, unrelated session may have a helper
 * of the same local id, so each lookup is bounded to the lane's sessions,
 * fork-owner.ts laneSessionsOfNote). Such a row holds
 * no slot in either unique index (their predicates name `'curated'` and
 * `'worker_curated'` alone, so neither is rebuilt and no migration is
 * needed): a note of another lane, the main agent's or another
 * subagent's, is never folded into it, nor it into theirs. A later note of
 * the same lane folds into it, found by `Persistence.subagentHolder`
 * inside the insert's immediate transaction, so the check and the write
 * are one. Before D802 such a row took `'curated'` once its echo named the
 * writer and held the tree's slot; a store keeps those rows as they are,
 * and the insert reads them as the lane's own (a subagent's later note
 * folds into its own one; the main agent's note, finding the slot held by
 * a subagent's row, lands beside it as `curated_dup`).
 */
export const SUBAGENT_CURATED_CLASS = 'curated_subagent'

/** The writer stamps that are a guess (D240; writer-heal.ts NOT_EXACT_SRC). */
export const GUESSED_WRITER_SRCS: readonly string[] = ['provisional', 'concurrent', 'ambiguous']

export function isGuessedWriterSrc(src: unknown): boolean {
  return typeof src === 'string' && GUESSED_WRITER_SRCS.includes(src)
}

/** A note's classes, the slot holder's, the guessed writer's and a known
 *  subagent's: an import of a file with no ids matches its content across
 *  them (importJson), so a file imported twice still lands once. */
export const CURATED_TEXT_CLASSES_SQL = `('curated', '${GUESSED_CURATED_CLASS}', '${SUBAGENT_CURATED_CLASS}')`

export function isCuratedNoteClass(cls: string): boolean {
  return cls === 'curated' || cls === GUESSED_CURATED_CLASS || cls === SUBAGENT_CURATED_CLASS
}

/** The classes a lane's own note may fold into, once its writer is known
 *  (Persistence.subagentHolder): the slot holder a store kept from before
 *  D802, a known subagent's, and a marked twin. */
export const LANE_NOTE_CLASSES_SQL = `('curated', '${SUBAGENT_CURATED_CLASS}', '${CURATED_DUP_CLASS}')`

/** Migration 047: the note classes' rows by (tree, fingerprint). Not
 *  unique. A query uses it only when its WHERE spells this predicate,
 *  `dedup_class IN ${'$'}{LANE_NOTE_CLASSES_SQL}`, word for word (SQLite
 *  matches a partial index's predicate by its terms), beside `tree_id = ?`
 *  and `fingerprint = ?`; every lookup of D802 does (tests/dedup-rulings
 *  .test.ts reads their plans). */
export const NOTE_FP_INDEX_DDL =
  `CREATE INDEX IF NOT EXISTS idx_nodes_note_fp ON nodes(tree_id, fingerprint) WHERE dedup_class IN ${LANE_NOTE_CLASSES_SQL};`

const NOT_GUESSED_SQL = "COALESCE(json_extract(metadata_json, '$._writer_src'), '') NOT IN ('provisional', 'concurrent', 'ambiguous')"
const NOT_HANDOFF_SQL = "(session_key IS NULL OR substr(session_key, 1, 8) != 'handoff:')"

/** A subagent lane's rows are those of its agent id in its lane's
 *  sessions (D802: an agent id is unique only within its registration's
 *  lane, so two unrelated sessions may each have a helper of one local
 *  id): a JSON array of session keys (fork-owner.ts laneSessionsOfNote).
 *  The unary `+` keeps the planner on idx_nodes_note_fp. */
const IN_LANE_SESSIONS_SQL = '+session_key IN (SELECT value FROM json_each(?))'
/** D1141: the lane's span's bound (fork-owner.ts takenBackCutSql, spelled
 *  here: this module imports no fork reader): a /branch's session that
 *  held the lane before it was taken back, its rows from the take-back on
 *  are not the lane's. One parameter, the span's `before` as JSON. */
const BEFORE_TAKE_BACK_SQL = 'NOT EXISTS (SELECT 1 FROM json_each(?) tb WHERE tb.key = session_key AND created_at >= tb.value)'

/** D802's three lookups, each spelling idx_nodes_note_fp's predicate (047)
 *  so the planner seeks it. Persistence.subagentHolder: a subagent's own
 *  known row of a text, oldest first (tree, fingerprint, agent id, the
 *  lane's sessions as a JSON array, a node id to leave out or null). */
export const SUBAGENT_HOLDER_SQL =
  `SELECT node_id FROM nodes WHERE tree_id = ? AND fingerprint = ? AND dedup_class IN ${LANE_NOTE_CLASSES_SQL} AND ${NOT_HANDOFF_SQL}
     AND json_extract(metadata_json, '$._writer_agent_id') = ? AND ${IN_LANE_SESSIONS_SQL} AND ${BEFORE_TAKE_BACK_SQL} AND ${NOT_GUESSED_SQL} AND node_id != COALESCE(?, '')
   ORDER BY created_at, rowid LIMIT 1`

/** Persistence.mainTwinBesideSlot: the session's own agent's note beside a
 *  subagent's slot row (tree, fingerprint). */
export const MAIN_TWIN_SQL =
  `SELECT node_id FROM nodes WHERE tree_id = ? AND fingerprint = ? AND dedup_class IN ${LANE_NOTE_CLASSES_SQL} AND dedup_class = '${CURATED_DUP_CLASS}'
     AND ${NOT_HANDOFF_SQL} AND COALESCE(json_extract(metadata_json, '$._writer_agent_id'), '') = '' AND ${NOT_GUESSED_SQL}
   ORDER BY created_at, rowid LIMIT 1`

/** writer-heal.ts markLaneTwins: a subagent lane's known rows of a text,
 *  oldest first (tree, fingerprint, agent id, the lane's sessions as a
 *  JSON array). */
export const LANE_TWINS_SQL =
  `SELECT node_id, dedup_class AS cls, metadata_json FROM nodes WHERE tree_id = ? AND fingerprint = ? AND dedup_class IN ${LANE_NOTE_CLASSES_SQL}
     AND json_extract(metadata_json, '$._writer_agent_id') = ? AND ${IN_LANE_SESSIONS_SQL} AND ${BEFORE_TAKE_BACK_SQL} AND ${NOT_GUESSED_SQL}
   ORDER BY created_at, rowid`
