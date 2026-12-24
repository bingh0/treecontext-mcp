/**
 * Dedup identity: the pure functions that decide which rows are "the
 * same" for dedup purposes. Extracted from flat-store.ts for program G
 * (store-as-arbiter): migration 021's backfill must compute fingerprint
 * class and session key byte-identically to the insert path, and a
 * migration cannot import flat-store without a cycle — so both import
 * this leaf module instead.
 *
 * One exception, stated (beta.5, D509): the insert path keys a captured
 * row's dedup window by `anchorKeyOf` (its session, and within it a
 * subagent's agent id), while the shipped backfills (arbiter-backfill.ts,
 * migration 024's anchor rebuild) key it by `sessionOf`. They are left as
 * shipped, since a ladder step must climb identically on every store, and
 * they agree in practice: they run only on a store below 024, older than
 * the writer stamp (027), whose rows carry no `_writer_agent_id`, so the
 * two keys are equal. A store upgraded with a subagent's anchor still
 * inside the 300 s window keeps that anchor under the session key: that
 * subagent's next identical call within the window lands as a second row
 * in its lane, once, and the window then runs on the lane key.
 */
import { isIdentityRow, RUN_DEDUP_CLASS } from './run-kinds.js'
import { recoveryIdentityOf } from './persistence/recovery-snapshot.js'
import { WORKER_CURATED_CLASS, GUESSED_CURATED_CLASS, SUBAGENT_CURATED_CLASS, isGuessedWriterSrc } from './persistence/curated-index.js'
import { WORKER_AGENT_ID } from './persistence/leg-registry.js'

/** Sentinel session key for rows with no resolvable session identity.
 *  Deliberately not NULL: dedup windows, retention grouping, and the
 *  session_key column all group "unresolved" rows together under it. */
export const NO_SESSION = '__nosession__'

/** The key a caller's `session_id` is kept under where the server resolved
 *  the caller's session itself (D1664, server.ts): the row is keyed to the
 *  resolved session. */
export const CLAIMED_SESSION_KEY = 'claimed_session_id'

/** What the store alone writes of how a row's session was told: the session
 *  its echo displaced (the writer heal reads the insert's lane under it,
 *  D1814), the echoes that named the row, and the disclosure of several
 *  candidates. The insert tool drops a caller's copy, which an entry's
 *  exported metadata carries (server.ts). */
export const STORE_SESSION_KEYS: readonly string[] = ['_cc_session_prev', '_cc_session_echo_asserts', '_cc_session_ambiguous', '_cc_session_candidates']

// Session-key grouping (docs/session-identity.md §3, Fix
// 1). `session_id` and `_cc_session_id` are the SAME namespace (both hold
// the real Claude Code session UUID) — `session_id` on hook-captured
// events, `_cc_session_id` on notes inserted through the fixed MCP server.
// `_session_id` (the MCP connection id, historically miscoalesced into this
// same key) is kept ONLY as the last-resort fallback for legacy rows that
// predate this fix and never got a `_cc_session_id` — new rows always carry
// `_cc_session_id` (or neither, if genuinely unresolved; see the ladder in
// server.ts), so a row only reaches this branch if it's pre-fix data.
// Append-only store discipline: historical rows are never rewritten — with
// ONE sanctioned exception, the V2 echo heal (docs/session-identity.md
// §7.3, Persistence.healCuratedSessionIdentity), which upgrades a curated
// row's session-identity metadata and its session_key column from causal
// echo evidence and touches nothing else. The legacy `_session_id`
// fallback stays indefinitely regardless: the heal writes
// `_cc_session_id`, so healed rows leave this branch, never re-enter it.
export function sessionOf(meta: Record<string, unknown> | null): string {
  if (!meta) return NO_SESSION
  const hookOrNoteId = meta['session_id'] ?? meta['_cc_session_id']
  if (hookOrNoteId !== undefined && hookOrNoteId !== null) return String(hookOrNoteId)
  const legacyConnId = meta['_session_id']
  if (legacyConnId !== undefined && legacyConnId !== null) return String(legacyConnId)
  return NO_SESSION
}

/**
 * The key a captured row's dedup window is kept under: its session, and
 * within it the lane of the agent that wrote it (D509). Subagents share
 * their parent's session, so a session-wide window folded one subagent's
 * call into another's, or into the main agent's, leaving lanes with no
 * record of a call their agent made (D510). A row naming no agent (the
 * session's own agent's), or a ticket-door worker's (its lane is its whole
 * session), keeps the session alone, exactly as before.
 */
export function anchorKeyOf(meta: Record<string, unknown> | null): string {
  const session = sessionOf(meta)
  const agent = meta?.['_writer_agent_id']
  return typeof agent === 'string' && agent !== '' && agent !== WORKER_AGENT_ID ? `${session}|agent:${agent}` : session
}

/** Dedup class (D2/JF-11): auto-capture and curated content never dedup
 *  against each other. */
export function isAutoCaptureSource(source: string | null | undefined): boolean {
  return source === 'auto-capture'
}

/** The one classification every writer and backfill shares: a row's
 *  dedup class, from its label and metadata. Anchor-writing decisions
 *  must use THIS, never a re-derivation - a ladder rung added to
 *  effectiveSource reaches every consumer together or dedup silently
 *  diverges between paths. */
export function dedupClassOf(
  sourceLabel: string | null | undefined,
  meta: Record<string, unknown> | null,
): 'auto' | 'curated' | typeof RUN_DEDUP_CLASS | typeof WORKER_CURATED_CLASS | typeof GUESSED_CURATED_CLASS | typeof SUBAGENT_CURATED_CLASS {
  if (isAutoCaptureSource(effectiveSource(sourceLabel, meta))) return 'auto'
  // D329: a run's rows (a checkpoint, a brief, a run's open and close) are
  // identified by their place in the run, never by their text: two legs
  // that write the same state write two checkpoints, numbered apart.
  // D303: a refused ticket's row is a fault at its moment, never deduped.
  // D375: a recovery row is the answer to one claim, identified by the
  // snapshot and the claiming session, never by its text, so a second
  // lane's recovery that reads like the first's is still written in its
  // own claiming session (FlatStore.recoveryHolder is its identity dedup).
  if (isIdentityRow(meta) || recoveryIdentityOf(meta) !== null) return RUN_DEDUP_CLASS
  // D391: a ticket-door worker's curated row dedups in its own lane, its
  // session, never against another lane's (curated-index.ts).
  if (isWorkerLaneStamp(meta)) return WORKER_CURATED_CLASS
  // Owner ruling 16: a note whose writer is only a guess holds no slot, so
  // nothing is ever folded into it (curated-index.ts).
  if (isGuessedWriterSrc(meta?.['_writer_src'])) return GUESSED_CURATED_CLASS
  // D802: a known subagent's note dedups in its own lane alone.
  return subagentLaneOf(meta) !== null ? SUBAGENT_CURATED_CLASS : 'curated'
}

/**
 * The subagent lane a note's stamp names (D802): its `_writer_agent_id`,
 * the one subagent's own across its life, or null for a row of the
 * session's own agent, a ticket-door worker's (its lane is its session,
 * D391) or a handoff lane's (an import keeps its sender's stamps aside,
 * D360). Read from the stamp alone, whether exact or a guess: a
 * provisional stamp names the one subagent live while the session's own
 * agent was silent (session-registry.ts resolveWriter).
 */
export function subagentLaneOf(meta: Record<string, unknown> | null): string | null {
  const agent = meta?.['_writer_agent_id']
  if (typeof agent !== 'string' || agent === '' || agent === WORKER_AGENT_ID) return null
  if (sessionOf(meta).startsWith('handoff:')) return null
  return agent
}

/** Owner ruling 14: the client's own id for a captured tool call. A call
 *  that carries one is never folded into another row; only a re-delivery
 *  of the same call (the same id) finds its own row. */
export function callIdOf(meta: Record<string, unknown> | null): string | null {
  const id = meta?.['tool_use_id']
  return typeof id === 'string' && id !== '' ? id : null
}

/**
 * Whether a row carries the store's stamp of a ticket-door worker's own
 * lane (D288, D391): `_writer_agent_id` `worker` and `_writer_src`
 * `declared`, the stamp the store writes only from the registry's worker
 * registration (session-registry.ts resolveWriter for the lane serve
 * trusts, FlatStore's leg stamp for the library door), in a session of its
 * own, never a handoff lane (an import keeps its sender's stamps under
 * `_handoff_claims`, D360). A hooks-door subagent leg carries its own
 * agent id, so it is not one (D392).
 */
export function isWorkerLaneStamp(meta: Record<string, unknown> | null): boolean {
  if (!meta) return false
  if (meta['_writer_agent_id'] !== WORKER_AGENT_ID || meta['_writer_src'] !== 'declared') return false
  const session = sessionOf(meta)
  return session !== NO_SESSION && !session.startsWith('handoff:')
}

/** The dedup class as the shipped ladder rungs 021–023 computed it,
 *  frozen: auto or curated by the source ladder alone, before a run's
 *  rows had a class of their own (migration 031). The arbiter backfill
 *  runs inside shipped ladder steps and must climb identically on every
 *  store whatever this build's classifier says (the tombstone rule of
 *  022_interim_heal.ts). Do not call this from any live path. */
export function dedupClassOfV1(
  sourceLabel: string | null | undefined,
  meta: Record<string, unknown> | null,
): 'auto' | 'curated' {
  return isAutoCaptureSource(effectiveSource(sourceLabel, meta)) ? 'auto' : 'curated'
}

/** The source ladder every classifying site uses: explicit label first,
 *  then the metadata annotation. One copy — a new rung added here reaches
 *  the insert path, import, merge, and the 021/022 backfills together. */
export function effectiveSource(
  sourceLabel: string | null | undefined,
  meta: Record<string, unknown> | null,
): string | null {
  return sourceLabel ?? (meta?.['source'] as string | undefined) ?? null
}

/** Tolerant metadata parse: absent or malformed JSON is null, never a
 *  throw — a row's classification must not die on its annotation. */
export function parseMeta(json: string | null): Record<string, unknown> | null {
  if (!json) return null
  try {
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Boundary lift through the read-side validity rule (boundaryOf: a
 *  boundary is real only when 0 <= len < content length). A
 *  present-but-invalid value falls through safely in the metadata
 *  ladder, but a column COALESCE would use it raw — so invalid-present
 *  normalizes to NULL wherever a boundary becomes a column value.
 *  Lossless: the metadata copy keeps the original. */
export function liftBoundary(raw: unknown, contentLength: number): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const len = Math.trunc(raw)
  return len >= 0 && len < contentLength ? len : null
}

/** The reliance count exactly as the retention reader scores it:
 *  Number() coercion (a foreign "7" counts as 7), finite-guarded
 *  (junk like "many" is 0, never NaN), NOT truncated — the eviction
 *  comparator sorts on this value, so the lifted column must agree
 *  with it to the decimal. */
export function reliedCountOf(meta: Record<string, unknown> | null): number {
  const raw = Number(meta?.['_relied_count'] ?? 0)
  return Number.isFinite(raw) ? raw : 0
}

/** The read-side session policy, in one place (G5 review): the
 *  session_key COLUMN is the truth; a NULL column (a backfill-skipped
 *  undecodable row) falls back to the metadata ladder. Window keying
 *  and retention grouping must agree on a row's session or
 *  whole-session eviction holes the conversation fabric — so they both
 *  call THIS. The thunk keeps the metadata parse lazy: the common row
 *  never parses at all. */
export function resolveSessionKey(
  column: string | null | undefined,
  meta: () => Record<string, unknown> | null,
): string {
  return column ?? sessionOf(meta())
}
