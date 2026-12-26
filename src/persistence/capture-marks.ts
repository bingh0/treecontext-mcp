/**
 * Where a staged tool row came from when it is not the call's own result
 * (staging's `captured_from`, migration 034), and the staged kinds a
 * client's turn end writes. A leaf: the hooks and the drain both read it.
 *
 * `captured_from` on a staged row is a capture mark the hooks set, never a
 * caller's word (AGENTS.md): every gate that reads a call's own successful
 * event (the drain's echo heals, the status publisher, the stop hook's
 * settle, the staged cap-refusal read) skips a row that carries one.
 */

import { FIRST_MOMENT_KIND, SEND_BACK_KIND, HANDOFF_CLAIMS_KEY } from '../run-kinds.js'

/**
 * D415: the staged kind of a prompt that opens a turn of a client with no
 * prompt event (Antigravity CLI: `lastUserInput` at the PreInvocation
 * numbered 0). Each is a turn of its own, so the drain's auto-capture dedup
 * (the same text in the same session within DEDUP_WINDOW_SECS) never folds
 * one into an earlier turn's: a prompt typed twice is two turns.
 */
export const TURN_PROMPT_KIND = 'turn-prompt'

/**
 * D1570: the staged kind of a prompt that is wholly the client's envelope,
 * not text the developer typed: a background Agent-tool subagent's
 * `<agent-message>` report (Claude Code 2.1.332, door-tools.ts
 * agentMessageFromOf) or a background task's `<task-notification>`
 * (workflow-runs.ts readTaskNotificationOf, and its closing tag at the
 * prompt's end). The row stays a `user` row of the journal, searchable as
 * before; the clear packet's recent turns, its turn count and the rounds
 * the bookmark ask counts leave it out (checkpoints.ts USER_TURN). A
 * prompt that only quotes such text is the developer's and is not marked.
 */
export const CLIENT_ENVELOPE_KIND = 'client-envelope'

/**
 * D1767: the staged kind of a prompt that is wholly one or more messages
 * another Claude session sent this one (`<cross-session-message>`, Claude
 * Code 2.1.335, read whole by door-tools.ts PROMPT_TAGS). Not the
 * developer's words, so no developer turn and no count of his (as
 * CLIENT_ENVELOPE_KIND), but it opens a turn of the agent's, as his do: the
 * bookmark ask counts it as a round and the window takes it as an anchor
 * (turnOpenerSql), and the clear packet lists it in a group of its own.
 */
export const PEER_MESSAGE_KIND = 'peer-message'

/** The row's door (runs.ts DOOR_KEY, spelled here to keep this module's
 *  one import a leaf's; a test holds them equal). */
const DOOR_META_KEY = '_door'

/** The door a handoff import stamps on every row it lands (handoff.ts
 *  IMPORT_DOOR, spelled here as DOOR_META_KEY is; the same test holds them
 *  equal): how the row reached this store, never what wrote it. */
const IMPORT_DOOR_VALUE = 'import'

/**
 * The door a row was written through (`tools`, `hooks`, `ticket`,
 * `library`): this store's own stamp, or, for a row an import brought, the
 * stamp of the store that wrote it, which each import puts one level deeper
 * under `_handoff_claims`. Null where no store recorded one: the drain's
 * captures outside a worker's lane, and every row from before
 * 0.1.0-beta.3, whose insert tool stamped none.
 */
export function writtenThrough(meta: Record<string, unknown> | null | undefined): string | null {
  for (let at: unknown = meta; typeof at === 'object' && at !== null; at = (at as Record<string, unknown>)[HANDOFF_CLAIMS_KEY]) {
    const door = (at as Record<string, unknown>)[DOOR_META_KEY]
    if (typeof door === 'string' && door !== IMPORT_DOOR_VALUE) return door
  }
  return null
}

/** Whether a row was written through the insert tool: the server's stamp
 *  `_door` `tools`, which no caller can set, or an imported row's claim of
 *  it. Such a row is its caller's own write whatever kind or label it
 *  carries (AGENTS.md), so no rule that ranks a row as the store's or the
 *  client's reads its kind (fts-columns.ts, D1824, D1825). */
export function isToolsDoorRow(meta: Record<string, unknown> | null | undefined): boolean {
  return writtenThrough(meta) === 'tools'
}

/** How many imports deep `toolsDoorSql` follows a row's door;
 *  `writtenThrough` follows every one. */
export const DOOR_SQL_IMPORT_DEPTH = 3

/**
 * `isToolsDoorRow` as SQL over a metadata column `m` that holds valid JSON,
 * for a reader that cannot parse each row (the search's score, D1916). The
 * text test comes first: nearly no row names that door, and a row whose
 * text does not hold it was not written through it at any depth
 * (metadata_json is JSON.stringify's own text). Its limit: the door is
 * followed through `DOOR_SQL_IMPORT_DEPTH` imports, so a row of the insert
 * tool imported more times than that reads here as no row of the tool's.
 */
export function toolsDoorSql(m: string): string {
  const doors = Array.from({ length: DOOR_SQL_IMPORT_DEPTH + 1 }, (_, hops) =>
    `NULLIF(json_extract(${m}, '$${`.${HANDOFF_CLAIMS_KEY}`.repeat(hops)}.${DOOR_META_KEY}'), '${IMPORT_DOOR_VALUE}')`)
  // CASE, not AND: it alone promises that the JSON is read only where the text holds the door.
  return `(CASE WHEN instr(${m}, '"${DOOR_META_KEY}":"tools"') = 0 THEN 0 ELSE COALESCE(${doors.join(', ')}) IS 'tools' END)`
}

/**
 * D415: Antigravity CLI's PostToolUse, staged as the account of a call held
 * until its result is read from agy's transcript (hooks/agy.ts). The drain
 * writes no entry from it: the hook journals the call at the PostInvocation
 * or Stop that reads its result, taking the account out in the same
 * transaction, and an account no event settles is journaled by the purge of
 * processed staging (store.ts resolveAbandonedAccounts) as AGY_NO_END_LINE
 * says. Its `tool_use_id` is a staging-only key (AGY_STEP_KEY_PREFIX and
 * agy's step), never copied to an entry: agy gives no call id.
 */
export const AGY_CALL_MARK = 'agy-call'
export const AGY_STEP_KEY_PREFIX = 'agy-step:'

/** The line an agy call's entry carries when no event of its turn settled it. */
export const AGY_NO_END_LINE = '[output not captured] agy reported this call (its PostToolUse); its output, read from agy\'s transcript at the end of the model call or of the turn, never reached the journal: no later event of the conversation settled it.'

/** D401: the client's account of a batch (Claude Code's PostToolBatch). */
export const BATCH_MARK = 'batch'

/**
 * D408: Codex's PreToolUse, held in staging as the account of a call that
 * may yet end with no result. The drain writes no entry from it: a call
 * whose PostToolUse arrives is journaled from that event, and one whose
 * turn ends first is journaled from this account as NO_RESULT_MARK.
 */
export const PRE_TOOL_USE_MARK = 'pre-tool-use'

/**
 * D408: a call Codex reported no result for: its PreToolUse arrived and no
 * PostToolUse by its turn's end (Stop, Interrupt, or the subagent's
 * SubagentStop). The entry holds the call's tool name, its input and
 * Codex's id for it, carries no exit class, and says nothing of why.
 *
 * D1818: on Claude Code, a call of the message an interrupt ended that no
 * event of its own captured, read from the client's transcript at the
 * `Interrupt` event (hooks/interrupt.ts); its line says what the transcript
 * shows of it (interrupted-turn.ts interruptedCallLine).
 */
export const NO_RESULT_MARK = 'no-result'

/** The line a no-result entry carries after the call's input. Not an
 *  Output section: Codex returned nothing for the call. */
export const NO_RESULT_LINE = 'Result: none reported. Codex sent this call\'s PreToolUse and no PostToolUse by the end of its turn.'

/**
 * D408: the staged kind of a turn the developer interrupted (Codex's
 * Interrupt, which fires no Stop): the drain writes it as a capture-gap
 * entry naming the turn's reply as not captured, Codex putting the partial
 * reply in no payload.
 */
export const TURN_INTERRUPTED_KIND = 'turn-interrupted'

/** The capture-gap entry's text for an interrupted turn. */
export function interruptedTurnText(turnId: string | null): string {
  return `[capture gap] The developer interrupted this turn${turnId ? ` (Codex turn ${turnId})` : ''}: `
    + 'its reply was not captured, since Codex puts a partial reply in no hook payload. '
    + 'Any call of the turn Codex reported no result for is journaled beside this entry.'
}

/**
 * D408, D3: an account that left staging unresolved. A turn that never
 * ended in a way the journal heard (no Stop, no Interrupt, no SubagentStop:
 * a crash, a kill, a worker the ticket door cut at its timeout) leaves its
 * calls' PreToolUse accounts with nothing to resolve them. Before the purge
 * of processed staging takes such an account, it is journaled with what is
 * known: Codex started the call, and neither its result nor the end of its
 * turn reached the journal. No claim about what Codex sent.
 */
export const NO_TURN_END_MARK = 'no-turn-end'

/** The line such an entry carries after the call's input. */
export const NO_TURN_END_LINE = 'Result: none reached the journal. Codex started this call; neither its result nor the end of its turn reached the journal.'

/** The marks of an entry written for a call whose result had not reached
 *  the journal when it was written: NO_RESULT_MARK and NO_TURN_END_MARK. */
export const UNRESOLVED_CALL_MARKS: readonly string[] = [NO_RESULT_MARK, NO_TURN_END_MARK]

/**
 * A call is one call to every reader (D408): when the call's own result, or
 * a capture-gap row naming it (`gap_tool_use_id`), lands after its
 * no-result or no-turn-end entry, that entry is never deleted (it was true
 * when written; retention never destroys) but marked resolved, naming the
 * entry that resolved it under this key, with `resolved_at` and
 * `resolved_how` (`result` or `capture-gap`) beside it. The drain sets it;
 * readers read it only on a captured tool row carrying one of
 * UNRESOLVED_CALL_MARKS (resolvedCallEntrySql), never off a caller's note.
 */
export const RESOLVED_BY_KEY = 'resolved_by'

/** The drain's keys on a capture-gap row (the ledger record it was written
 *  from, `gap_id`; the dropped call it names) and on a resolved entry: the
 *  store's, never a caller's (the insert tool drops a
 *  caller's copy on every row, server.ts). */
export const GAP_TOOL_USE_ID_KEY = 'gap_tool_use_id'
export const DRAIN_CALL_KEYS: readonly string[] = [GAP_TOOL_USE_ID_KEY, RESOLVED_BY_KEY, 'resolved_at', 'resolved_how', 'gap_id']

/** The source a capture-gap row carries (`source_label` too). */
export const CAPTURE_GAP_SOURCE = 'capture-gap'

/** Sources only the store writes: the insert tool drops a caller's (and says
 *  so), so a reader of one reads the store's own row. The recovery note's
 *  is spelled here to keep this module a leaf (recovery-snapshot.ts
 *  RECOVERY_SNAPSHOT_SOURCE, held equal by a test). */
export const STORE_ONLY_SOURCES: readonly string[] = [CAPTURE_GAP_SOURCE, 'recovery-snapshot']

/**
 * The session a row's call was staged in: the client's own session, which
 * the drain keeps as `_client_session_id` where it files a worker's rows in
 * the worker's lane (workerLaneOf), and `session_id` otherwise.
 */
export function callSessionSql(alias: string): string {
  return `COALESCE(json_extract(${alias}.metadata_json, '$._client_session_id'), json_extract(${alias}.metadata_json, '$.session_id'))`
}

/**
 * SQL true for a row of the store that journals the call `id` of the
 * client session `session` (both SQL expressions: a column, or `?`):
 * written by the capture pipeline, and so told by what no tool caller can
 * set, never by a key alone (AGENTS.md: capture marks are never trusted
 * from node metadata):
 *  - a captured tool row: `auto-capture` with a `tool_name` and the call's
 *    `tool_use_id` (the insert tool drops a caller's `tool_use_id` on a row
 *    it labels `auto-capture`);
 *  - the drain's capture-gap row naming the call (`gap_tool_use_id`, which
 *    the insert tool drops from every caller's row).
 * Only in the call's own session (callSessionSql) and the store's own lanes
 * (ownLaneRowSql), so another session's rows never answer for it, an
 * imported copy (a `handoff:` lane, whatever `_client_session_id` it claims)
 * never does, and neither does a namespace merge's copy (`_merge_label`).
 */
/** SQL true for a row of the store's own lanes: never an imported row
 *  (a `handoff:` lane) and never a namespace merge's copy (`_merge_label`),
 *  whatever capture marks or session claims either carries. */
export function ownLaneRowSql(alias: string): string {
  const m = `${alias}.metadata_json`
  return `(COALESCE(json_extract(${m}, '$.session_id'), '') NOT LIKE 'handoff:%' AND json_extract(${m}, '$._merge_label') IS NULL)`
}

// ── "A row the hooks captured in this store" (D1661, DESIGN2 T2) ────────
//
// ONE predicate, and two named readings of it, never one (attack2 F4).
// Captured: the label `auto-capture` (source_label, the column the store
// writes from the row's metadata, else the metadata's `source`: the ladder
// dedup-identity.ts effectiveSource reads, so a restored row that carries
// no label is read as the store classified it), in the store's own lanes (no handoff
// lane, no namespace merge's copy: ownLaneRowSql's test), and not written
// through the insert tool (`_door` `tools`, which the server stamps on every
// tool row and no caller can set): that last clause closes every forgery a
// tool caller stored since beta.3, with no migration, now that the tools
// door no longer writes the label at all (D1660). The library (N10) is the
// capture door: a program with no hooks keeps its own captures there.

/** The kinds of a captured `user` row that opens no turn of the agent's
 *  for the bookmark ask's rounds and the window's anchor: the client's
 *  envelope (D1570), and the doors' rows in a leg's lane composed by the
 *  spawner, its first moment and a re-run's first message (run-kinds.ts
 *  FIRST_MOMENT_KIND, SEND_BACK_KIND). */
const NOT_TURN_OPENER_KINDS: readonly string[] = [CLIENT_ENVELOPE_KIND, FIRST_MOMENT_KIND, SEND_BACK_KIND]

/** The kinds of a captured `user` row that is no developer's words: those
 *  above, and a message another Claude session sent (D1767). */
export const NOT_DEVELOPER_TURN_KINDS: readonly string[] = [...NOT_TURN_OPENER_KINDS, PEER_MESSAGE_KIND]

/** SQL true for a row the hooks captured in this store (`p` is the nodes
 *  table's alias with its dot, or ''). */
export function capturedRowSql(p = ''): string {
  const m = `${p}metadata_json`
  return `(COALESCE(${p}source_label, json_extract(${m}, '$.source'), '') = 'auto-capture'`
    + ` AND COALESCE(json_extract(${m}, '$.session_id'), '') NOT LIKE 'handoff:%' AND json_extract(${m}, '$._merge_label') IS NULL`
    + ` AND COALESCE(json_extract(${m}, '$.${DOOR_META_KEY}'), '') != 'tools')`
}

/** TURN_BOUNDARY: a captured `user` row, the client's envelope included (a
 *  task notification opens a turn of the agent's: the workflow's turn
 *  start, D1101's turn between two replies). */
export function turnBoundarySql(p = ''): string {
  return `(${capturedRowSql(p)} AND json_extract(${p}metadata_json, '$.role') = 'user')`
}

/** DEVELOPER_TURN: a turn boundary that is no client envelope, no peer
 *  message (D1767), no door row and no ticket worker's handed prompt (the
 *  door's message a `claude -p` child's prompt hook captured, which the
 *  drain files in the worker's lane with `_door` `hooks`, ingestion.ts
 *  workerLaneOf): the developer's words, read by the packet's turns, its
 *  count and the sidecar's tally. */
export function developerTurnSql(p = ''): string {
  return turnOfSql(p, NOT_DEVELOPER_TURN_KINDS)
}

/** D1767: TURN_OPENER, a developer turn or a message another Claude session
 *  sent (kind PEER_MESSAGE_KIND): what opens a turn of the agent's for the
 *  bookmark ask's rounds and the window's anchor. The developer's turn
 *  count, the packet's turns and the sidecar's tally read developerTurnSql,
 *  since they say the developer said it. */
export function turnOpenerSql(p = ''): string {
  return turnOfSql(p, NOT_TURN_OPENER_KINDS)
}

function turnOfSql(p: string, notKinds: readonly string[]): string {
  const m = `${p}metadata_json`
  return `(${turnBoundarySql(p)} AND COALESCE(json_extract(${m}, '$.kind'), '') NOT IN (${notKinds.map((k) => `'${k}'`).join(', ')})`
    + ` AND COALESCE(json_extract(${m}, '$.${DOOR_META_KEY}'), '') != 'hooks')`
}

/** capturedRowSql, read in code from a row's label and metadata. */
export function isCapturedRow(sourceLabel: unknown, meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta || (sourceLabel ?? meta['source']) !== 'auto-capture') return false
  const session = meta['session_id']
  return !(typeof session === 'string' && session.startsWith('handoff:')) && meta['_merge_label'] == null && meta[DOOR_META_KEY] !== 'tools'
}

/** developerTurnSql, read in code. */
export function isDeveloperTurn(sourceLabel: unknown, meta: Record<string, unknown> | null | undefined): boolean {
  return isTurnOf(sourceLabel, meta, NOT_DEVELOPER_TURN_KINDS)
}

/** turnOpenerSql, read in code. */
export function isTurnOpener(sourceLabel: unknown, meta: Record<string, unknown> | null | undefined): boolean {
  return isTurnOf(sourceLabel, meta, NOT_TURN_OPENER_KINDS)
}

function isTurnOf(sourceLabel: unknown, meta: Record<string, unknown> | null | undefined, notKinds: readonly string[]): boolean {
  return isCapturedRow(sourceLabel, meta) && meta!['role'] === 'user'
    && !notKinds.includes(typeof meta!['kind'] === 'string' ? meta!['kind'] : '') && meta![DOOR_META_KEY] !== 'hooks'
}

export function ownCallRowSql(alias: string, id: string, session: string): string {
  const m = `${alias}.metadata_json`
  return `(${callSessionSql(alias)} = ${session} AND ${ownLaneRowSql(alias)}`
    + ` AND ((COALESCE(${alias}.source_label, '') = 'auto-capture' AND json_extract(${m}, '$.tool_name') IS NOT NULL AND json_extract(${m}, '$.tool_use_id') = ${id})`
    + ` OR (COALESCE(${alias}.source_label, '') = 'capture-gap' AND json_extract(${m}, '$.${GAP_TOOL_USE_ID_KEY}') = ${id})))`
}

/** As ownCallRowSql, the drain's capture-gap row alone. */
export function ownCallGapRowSql(alias: string, id: string, session: string): string {
  const m = `${alias}.metadata_json`
  return `(${callSessionSql(alias)} = ${session} AND ${ownLaneRowSql(alias)}`
    + ` AND COALESCE(${alias}.source_label, '') = 'capture-gap' AND json_extract(${m}, '$.${GAP_TOOL_USE_ID_KEY}') = ${id})`
}

/** SQL true for a no-result or no-turn-end entry a later entry resolved
 *  (`alias` is the nodes table's alias, with its dot, or ''). */
export function resolvedCallEntrySql(alias = ''): string {
  return `(COALESCE(${alias}source_label, '') = 'auto-capture'`
    + ` AND json_extract(${alias}metadata_json, '$.captured_from') IN ('${NO_RESULT_MARK}', '${NO_TURN_END_MARK}')`
    + ` AND json_extract(${alias}metadata_json, '$.${RESOLVED_BY_KEY}') IS NOT NULL)`
}
