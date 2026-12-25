/**
 * The echo heal of a writer (D190, D240): exact per-call attribution of a
 * row written through the tools.
 *
 * The orchestrator and its subagents share one session and one server
 * connection, so the insert itself cannot say who called. Its echo can:
 * Claude Code fires PostToolUse for the treecontext_insert call with the
 * CALLER's agent fields — a subagent's agent_id and agent_type, nothing
 * for the session's own agent (probe of 2026-09-25) — and the echo's
 * output names the row the call created (echo-correlation.ts, the same
 * exact correlation the V2 session heal uses). At the drain the row's
 * writer is set from the echo, `_writer_src` `echo`, whatever the
 * registry guessed at insert.
 *
 * The insert-time guess may have acted on lanes in the meantime, and when
 * the echo moves the row to another lane every such act is put right as
 * D169 would have had it:
 *  1. pointers the row RETIRED that its true lane does not own are
 *     restored — to the flags they held, or to the earlier retirement they
 *     carried, from the `_superseded_prior` trace retireMeta keeps — and
 *     named in the row's refs instead;
 *  2. a retirement the row SUFFERED from a writer of another lane than its
 *     true one is undone the same way, and recorded as a reference on the
 *     retiring row;
 *  3. supersessions the row asked for but could not perform under its
 *     first stamp (`_supersedes_referenced`) that its true lane owns are
 *     performed now (rows written before D420; since then a stamp that is
 *     not exact holds its supersession instead, step 4).
 *  4. D420: a supersession held as pending because the stamp was not exact
 *     (`_supersedes_pending`, and a bookmark's `_bookmark_retire_pending`)
 *     is applied for the writer the echo names, lane change or not: its own
 *     lane's targets retired, its lane's earlier live bookmark of the
 *     session retired, a truly foreign target recorded as referenced.
 * A restored bookmark never makes two live in one session's lane (D241):
 * when a newer one whose stamp is exact is live there, the restored one
 * stays retired, pointing at it, never at the row being healed.
 *  5. D241 at settle: when its echo settles a live bookmark's stamp, it
 *     retires its lane's earlier live bookmarks of the session whose stamps
 *     are exact, or is retired by a newer exact one. A stamp not exact yet
 *     is never acted for or against: it settles at its own echo, so the
 *     outcome is the same whichever echo drains first. Only a creating call of the same session heals; a deduplicated
 * call names a row someone else wrote. A second heal of the same echo
 * finds the lane unchanged and changes nothing.
 */
import type { Database } from './database.js'
import { isSessionOwnRow, laneOfRow, laneWriterOf, MAIN_LANE, UNKNOWN_LANE, UNREGISTERED_SRC, RETIRED_ACROSS_KEY, SUPERSEDES_ACROSS_KEY } from '../references.js'
import { placementsOf, type PlacedLane } from './lane-scope.js'
import { sessionOf, NO_SESSION, dedupClassOf, subagentLaneOf } from '../dedup-identity.js'
import { laneSessionsOfNote } from '../fork-owner.js'
import { settleFoldByItsEcho, settleFoldsOfSurvivor, restoredFrom, type RestoredNote } from './fold-memory.js'
import { CURATED_INDEX_WHERE, CURATED_DUP_CLASS, GUESSED_CURATED_CLASS, SUBAGENT_CURATED_CLASS, LANE_TWINS_SQL, isGuessedWriterSrc } from './curated-index.js'
import { sessionChainWith } from '../checkpoints.js'
import { agentStampOf, callerSessionAgrees, selfOf, selfWriterOf, subagentOf } from './session-registry.js'
import { forkLinkOf, walksFork } from './fork-links.js'
import { capRefusalsOf, confirmedCapRefusal, legOf, legWriterOf, workerOfSession, settleLegKey, unsettleLegKey, recordOpenedRun, WORKER_AGENT_ID } from './leg-registry.js'
import {
  storeSupersedesFor, runOpenLine, runCloseLine, BY_SRC_KEY, BY_PENDING, BY_ECHO, RUN_OPEN_KIND, RUN_CLOSE_KIND,
  OPENED_BY_KEY, CLOSED_BY_KEY, REASON_KEY, PARENT_RUN_KEY, PARENT_LEG_KEY, IDENTITY_KEY,
} from '../runs.js'
import { BY_NEVER_IDENTIFIED, BY_WHY_KEY } from '../run-by.js'

const BOOKMARK = 'bookmark'

export type WriterHealOutcome =
  | 'not-found' | 'not-curated' | 'deduplicated' | 'outside-window' | 'other-session' | 'confirmed' | 'corrected' | 'unreadable'

export interface WriterHealResult {
  outcome: WriterHealOutcome
  /** Pointers the guess retired that the true writer does not own, restored. */
  reverted?: string[]
  /** The healed row's own retirement by another lane, undone. */
  unretired?: string
  /** Supersessions of the true lane performed at the heal. */
  retired?: string[]
  /** D241 with D420: the healed bookmark landed beside a newer live one
   *  of its session and lane, and was retired pointing at it. */
  supersededByNewer?: string
  /** A run open's or close's `by`, pending at insert, set by this echo. */
  runBy?: string
  /** D1350, D1813: the row was stamped at the call by its own record
   *  (`call`), and the echo named the same agent of the same session (`true`)
   *  or another agent or session (`false`, the field check's sign
   *  `call-echo`: the echo wins, as any heal does). */
  callAgreed?: boolean
}

function parse(json: string | null): Record<string, unknown> | null {
  try {
    const v = JSON.parse(json ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

function refsOf(meta: Record<string, unknown>): string[] {
  const v = meta['refs']
  if (typeof v === 'string' && v !== '') return [v]
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []
}

const isLive = (m: Record<string, unknown>): boolean => m['next_session'] === true || m['status'] === 'active'

function idsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []
}

/** The session keys of `meta`'s session, its whole /clear chain (D216),
 *  read from the store's own record; the session alone where there is none. */
export function sessionChainOf(db: Database, meta: Record<string, unknown> | null): string[] {
  const session = sessionOf(meta)
  if (session === NO_SESSION) return [session]
  try {
    const cfg = db.prepare('SELECT value FROM store_config WHERE key = ?')
    return sessionChainWith((k) => (cfg.get(k) as { value: string } | undefined)?.value, session)
  } catch {
    return [session]
  }
}

/** A row's lane as every reader reads it (D379, references.ts laneOfRow),
 *  so the heal's own and foreign test is insert's: the session's own
 *  agent's row in a session the registry places is that checkout's, and
 *  an unstamped row is main's only where the registry never held its
 *  session. The placement is read once per session per heal, never once
 *  per row, and only where it can decide the lane. */
type LaneOf = (meta: Record<string, unknown> | null) => string
function laneReader(db: Database): LaneOf {
  // A session's placement: a placed lane, null (held, placed nowhere) or
  // undefined (never held), as placementsOf reads it.
  const placed = new Map<string, PlacedLane | null | undefined>()
  return (meta) => {
    const stamped = laneWriterOf(meta)
    if (!isSessionOwnRow(meta) && stamped !== MAIN_LANE) return stamped
    const session = sessionOf(meta)
    if (session === NO_SESSION) return stamped
    if (!placed.has(session)) placed.set(session, placementsOf(db, [session]).get(session))
    return laneOfRow(meta, placed.get(session))
  }
}

/**
 * The lane of an insert echo's caller (D391), read as the writer heal
 * names the writer: the caller's own agent fields (a subagent's role),
 * else a worker's session (its role), else the session's self as the
 * registry places it (`main` or `worktree:<name>`); a session the
 * registry does not place is the undetermined writers' lane, as its insert
 * was stamped. And the lane of the row the echo names, as every reader
 * reads it (D379). The two decide whether a dedup hit's echo may change
 * the surviving row: only from the survivor's own lane.
 */
export function echoLanes(db: Database, opts: {
  nodeMeta: Record<string, unknown> | null; echoSessionId: string; laneSessionId?: string; agentId: string | null; agentType: string | null
}): { caller: string; row: string } {
  const laneOf = laneReader(db)
  const isAgent = opts.agentId !== null || opts.agentType !== null
  let caller: string
  if (isAgent) caller = laneWriterOf({ _writer: agentStampOf(db, opts.laneSessionId ?? opts.echoSessionId, opts.agentType, opts.agentId).writer })
  else {
    const worker = (() => { try { return workerOfSession(db, opts.echoSessionId) } catch { return null } })()
    if (worker) caller = laneWriterOf({ _writer: legWriterOf(worker) })
    else {
      const self = (() => { try { return selfOf(db, opts.echoSessionId) } catch { return null } })()
      caller = self ? laneWriterOf({ _writer: selfWriterOf(self) }) : UNKNOWN_LANE
    }
  }
  return { caller, row: laneOf(opts.nodeMeta) }
}

/**
 * Retire a pointer's metadata in place and return it: the flags cleared,
 * `superseded_by` set, and `_superseded_prior` keeping what it was — its
 * flags, and the retirement it already carried with that one's own prior
 * — so the act can be undone exactly. The one spelling FlatStore's
 * supersession and the heal share.
 */
export function retireMeta(meta: Record<string, unknown>, by: string, now: number): Record<string, unknown> {
  const prior: Record<string, unknown> = {
    ...(meta['next_session'] === true ? { next_session: true } : {}),
    ...(meta['status'] === 'active' ? { status: 'active' } : {}),
    ...(typeof meta['superseded_by'] === 'string' ? { superseded_by: meta['superseded_by'], superseded_at: meta['superseded_at'] } : {}),
    ...(meta['_superseded_prior'] !== undefined && typeof meta['superseded_by'] === 'string' ? { prior: meta['_superseded_prior'] } : {}),
  }
  meta['_superseded_prior'] = prior
  delete meta['next_session']
  if (meta['status'] === 'active') meta['status'] = 'superseded'
  meta['superseded_by'] = by
  meta['superseded_at'] = now
  return meta
}

/** The writer stamps that are not exact yet (D240): each waits for its
 *  call's echo, which may move the row to another lane. */
const NOT_EXACT_SRC: ReadonlySet<string> = new Set(['provisional', 'concurrent', 'ambiguous'])
/** Whether a row's lane is settled: its writer stamp is not one an echo
 *  may still move (D420). A bookmark is retired in favour of another only
 *  when that other's lane is settled, so the outcome never depends on which
 *  echo drains first: the later-settling side finishes the job. */
const isExactStamp = (m: Record<string, unknown> | null): boolean => !NOT_EXACT_SRC.has(String(m?.['_writer_src'] ?? ''))

/** The live bookmarks of `meta`'s session (its /clear chain, D216) in
 *  `lane` whose stamps are exact, other than those in `exclude`, newest
 *  first, with their moments. */
function exactLiveBookmarks(db: Database, treeId: number, meta: Record<string, unknown>, lane: string, exclude: string[], laneOf: LaneOf): Array<{ id: string; createdAt: number; readOnly: boolean; meta: Record<string, unknown> }> {
  const chain = sessionChainOf(db, meta)
  const rows = db.prepare(
    `SELECT node_id, created_at, read_only, metadata_json FROM nodes WHERE tree_id = ? AND session_key IN (${chain.map(() => '?').join(',')})
        AND json_extract(metadata_json, '$.kind') = '${BOOKMARK}' AND json_extract(metadata_json, '$.next_session') = 1
      ORDER BY created_at DESC, rowid DESC`,
  ).all(treeId, ...chain) as Array<{ node_id: string; created_at: number; read_only: number; metadata_json: string | null }>
  const out: Array<{ id: string; createdAt: number; readOnly: boolean; meta: Record<string, unknown> }> = []
  for (const r of rows) {
    if (exclude.includes(r.node_id)) continue
    const m = parse(r.metadata_json)
    if (!m || !isExactStamp(m) || laneOf(m) !== lane) continue
    out.push({ id: r.node_id, createdAt: r.created_at, readOnly: r.read_only !== 0, meta: m })
  }
  return out
}

/** The newest live bookmark of `meta`'s session in `lane`, newer than
 *  `after`, whose stamp is exact, other than those in `exclude`. */
function newerLiveBookmark(db: Database, treeId: number, meta: Record<string, unknown>, after: number, exclude: string[], lane: string, laneOf: LaneOf): string | null {
  if (sessionOf(meta) === NO_SESSION) return null
  return exactLiveBookmarks(db, treeId, meta, lane, exclude, laneOf).find((b) => b.createdAt > after)?.id ?? null
}

/**
 * Undo the retirement `meta` carries, in place. Back to the earlier
 * retirement it carried before, when there was one (its history kept);
 * else back to its flags — except a bookmark whose lane already has a
 * newer live bookmark of its session with an exact stamp, which stays
 * retired, pointing at that one (D241); `healing` is the row whose heal is
 * undoing this, never a reason to stay retired.
 */
function unretire(db: Database, treeId: number, id: string, createdAt: number, meta: Record<string, unknown>, now: number, laneOf: LaneOf, healing: string): void {
  const prior = (meta['_superseded_prior'] ?? { next_session: true }) as Record<string, unknown>
  // D378: a retirement across the pre-stamp boundary undone takes its
  // record with it, so a live chapter never carries one.
  const across = meta[RETIRED_ACROSS_KEY] as Record<string, unknown> | undefined
  if (across && typeof across === 'object' && across['by'] === meta['superseded_by']) delete meta[RETIRED_ACROSS_KEY]
  delete meta['superseded_by']
  delete meta['superseded_at']
  delete meta['_superseded_prior']
  if (typeof prior['superseded_by'] === 'string') {
    meta['superseded_by'] = prior['superseded_by']
    meta['superseded_at'] = prior['superseded_at']
    if (prior['prior'] !== undefined) meta['_superseded_prior'] = prior['prior']
    return
  }
  if (prior['next_session'] === true && meta['kind'] === BOOKMARK) {
    const newer = newerLiveBookmark(db, treeId, meta, createdAt, [id, healing], laneOf(meta), laneOf)
    if (newer) {
      meta['superseded_by'] = newer
      meta['superseded_at'] = now
      meta['_superseded_prior'] = { next_session: true }
      return
    }
  }
  if (prior['next_session'] === true) meta['next_session'] = true
  if (prior['status'] === 'active' && meta['status'] === 'superseded') meta['status'] = 'active'
}

/** The stamp an echo gives the row of its own call (the heal below, in
 *  short): the caller's own agent, a worker's lane, or the session's own
 *  agent, marked `echo`. */
function exactStampOf(db: Database, opts: { echoSessionId: string; laneSessionId?: string; agentId: string | null; agentType: string | null }): Record<string, unknown> {
  const isAgent = opts.agentId !== null || opts.agentType !== null
  if (isAgent) {
    const a = agentStampOf(db, opts.laneSessionId ?? opts.echoSessionId, opts.agentType, opts.agentId)
    return { _writer: a.writer, _writer_src: 'echo', ...(opts.agentId !== null ? { _writer_agent_id: opts.agentId } : {}), ...(a.run ? { _writer_run: a.run } : {}) }
  }
  const worker = (() => { try { return workerOfSession(db, opts.echoSessionId) } catch { return null } })()
  if (worker) return { _writer: legWriterOf(worker), _writer_src: 'echo', _writer_agent_id: WORKER_AGENT_ID }
  const self = (() => { try { return selfOf(db, opts.echoSessionId) } catch { return null } })()
  return { _writer: selfWriterOf(self), _writer_src: 'echo' }
}

/** The session a row was filed under at its insert where its echo has just
 *  named another (`_cc_session_prev`, the session heal, which the drain runs
 *  first; D1814), or null. Read only while the writer is not healed yet: a
 *  replayed echo finds the row's own state. */
function displacedSessionOf(meta: Record<string, unknown>): string | null {
  const prev = meta['_cc_session_prev']
  return meta['_writer_src'] !== 'echo' && typeof prev === 'string' && prev !== '' ? prev : null
}

/** A row's metadata as its insert filed it, under the session its echo
 *  displaced: what its lane was while it acted on other rows. */
function filedUnder(meta: Record<string, unknown>, session: string): Record<string, unknown> {
  return { ...meta, _cc_session_id: session, ...(meta['session_id'] !== undefined ? { session_id: session } : {}) }
}

/** Whether a call's record naming `recorded` and its echo naming `echoed`
 *  are one conversation: the same session, or one the echo's continues
 *  across a /clear or as a branch made while the call was running. */
function oneConversation(db: Database, echoed: string, recorded: string): boolean {
  if (callerSessionAgrees(db as never, echoed, recorded)) return true
  const link = forkLinkOf(db as never, echoed)
  return walksFork(link) && link.origin === recorded
}

export function healWriterFromEcho(db: Database, opts: {
  nodeId: string
  echoSessionId: string
  /** D904: where a fork's link moved the echoing subagent, the session its
   *  row is at now: its stamp and its leg are read there; the row-session
   *  check keeps the echo's own session. */
  laneSessionId?: string
  echoTs: number
  deduplicated: boolean
  agentId: string | null
  agentType: string | null
  windowSecs: number
  /** Rewrites a row's content where it starts with `from` (the store's
   *  FTS-aware writer, Persistence); used for a run row's line. */
  rewriteContent?: (nodeId: string, from: string, to: string) => void
  /** The rows a row retired (`superseded_by` it, in its tree), read by a
   *  caller that heals many rows from one read of them all (the upgrade's
   *  pass, run-by-names.ts); by default one query per heal. */
  retiredBy?: (treeId: number, nodeId: string) => Array<{ node_id: string; created_at: number; metadata_json: string | null }>
  /** D802 (fold-memory.ts): lands a note again as its own row when the
   *  fold that took it in is proved wrong by an echo. Without it, the
   *  remembered folds are left as they are. */
  restore?: (note: RestoredNote) => string | null
  /** The client's id for the echoed call (the hook's `tool_use_id`), which
   *  a remembered fold carries where the request had it (D837). */
  echoCallId?: string | null
}): WriterHealResult {
  return db.transaction((): WriterHealResult => {
    const row = db.prepare('SELECT tree_id, created_at, dedup_class, metadata_json FROM nodes WHERE node_id = ?').get(opts.nodeId) as
      | { tree_id: number; created_at: number; dedup_class: string; metadata_json: string | null }
      | undefined
    if (!row) return { outcome: 'not-found' }
    if (row.dedup_class === 'auto') return { outcome: 'not-curated' }
    if (opts.deduplicated) {
      // D802: the folded call's own echo names its writer exactly; a fold
      // the survivor remembers is settled by it (fold-memory.ts).
      if (opts.restore !== undefined) {
        const matched = settleFoldByItsEcho(db, opts.nodeId, { sessionId: opts.echoSessionId, at: opts.echoTs, windowSecs: opts.windowSecs, exact: exactStampOf(db, opts), callId: opts.echoCallId ?? null }, { restore: opts.restore, now: Date.now() / 1000 })
        // No remembered fold: the fold may already have been landed again
        // as read (past the window, or settled as read); its row, found by
        // the survivor's forward pointer, is healed by this echo as a row
        // of its own call is.
        if (matched === 'none') {
          const landed = restoredFrom(db, opts.nodeId)
            .map((id) => db.prepare('SELECT node_id, created_at, metadata_json FROM nodes WHERE node_id = ?').get(id) as { node_id: string; created_at: number; metadata_json: string | null } | undefined)
            .filter((r): r is { node_id: string; created_at: number; metadata_json: string | null } => r !== undefined)
            .filter((r) => { const m = parse(r.metadata_json); return m !== null && isGuessedWriterSrc(m['_writer_src']) || ['self', 'unregistered'].includes(String(m?.['_writer_src'])) })
            .filter((r) => Math.abs(opts.echoTs - r.created_at) <= opts.windowSecs)
            .sort((a, b) => Math.abs(opts.echoTs - a.created_at) - Math.abs(opts.echoTs - b.created_at))
          if (landed[0] !== undefined) return healWriterFromEcho(db, { ...opts, nodeId: landed[0].node_id, deduplicated: false })
        }
      }
      return { outcome: 'deduplicated' }
    }
    if (Math.abs(opts.echoTs - row.created_at) > opts.windowSecs) return { outcome: 'outside-window' }
    const meta = parse(row.metadata_json)
    if (!meta) return { outcome: 'unreadable' }
    // Same session: a row the server attributed to another session is
    // not this echo's to re-stamp. A row it could not attribute at all
    // (no session) is the one the session heal adopts from this echo, and
    // one filed under a guess is moved to the echo's by that heal, which
    // the drain runs before this one (D1814). A row still under a guess is
    // never healed here: every step below reads the row's session.
    const rowSession = sessionOf(meta)
    if (rowSession !== NO_SESSION && rowSession !== opts.echoSessionId) return { outcome: 'other-session' }

    // The echo's writer: the caller's own agent fields, or — none sent —
    // the session's own agent, its self as the registry holds it.
    const isAgent = opts.agentId !== null || opts.agentType !== null
    // A worker's session is the worker's lane (D288, D295): its own
    // agent's echo names the worker, never a self it does not have.
    const worker = isAgent ? null : (() => { try { return workerOfSession(db, opts.echoSessionId) } catch { return null } })()
    const self = isAgent || worker ? null : (() => { try { return selfOf(db, opts.echoSessionId) } catch { return null } })()
    // D376: an echo of the session's own agent whose session the registry
    // still does not place names no writer either; the row stays the
    // undetermined writers', never read as main's.
    if (!isAgent && !worker && !self && meta['_writer_src'] === 'unregistered') return { outcome: 'confirmed' }
    // D488: a workflow subagent's writer is its own, with its run (D560).
    const agentStamp = isAgent ? agentStampOf(db, opts.laneSessionId ?? opts.echoSessionId, opts.agentType, opts.agentId) : null
    // D1814: the lane the insert acted in, read under the session it was
    // filed under, so what it did there is put right (steps 1 to 3).
    const displaced = displacedSessionOf(meta)
    // D376 read with D1822: a row its insert stamped under another session,
    // whose echo names a session the registry does not place, names no
    // writer: the first stamp was the other session's, and `main` would be
    // a guess told as exact. It ends as its own insert would have stamped it.
    const unplaced = displaced !== null && !isAgent && !worker && !self
    const writer = agentStamp !== null ? agentStamp.writer : worker ? legWriterOf(worker) : unplaced ? null : selfWriterOf(self)
    const agentOf = isAgent ? opts.agentId : worker ? WORKER_AGENT_ID : null
    const before = { writer: (meta['_writer'] as string | undefined) ?? null, src: (meta['_writer_src'] as string | undefined) ?? null }
    const laneOf = laneReader(db)
    const oldLane = laneOf(displaced === null ? meta : filedUnder(meta, displaced))
    const next: Record<string, unknown> = { ...meta, _writer: writer, _writer_src: 'echo' }
    if (agentOf !== null) next['_writer_agent_id'] = agentOf
    else delete next['_writer_agent_id']
    if (agentStamp?.run) next['_writer_run'] = agentStamp.run
    else delete next['_writer_run']
    delete next['_writer_candidates']
    if (unplaced) {
      delete next['_writer']
      delete next[IDENTITY_KEY]
      next['_writer_src'] = UNREGISTERED_SRC
    }
    if (displaced !== null) {
      // D1822: the checkout and the branch the insert stamped are the
      // displaced session's: both are read from the echo's own registration,
      // as its insert would have (resolveWriter: the session's self, a
      // worker's, else the subagent's own).
      delete next['_worktree']
      delete next['_branch']
      const place = worker ?? self ?? (isAgent ? selfOf(db, opts.echoSessionId) ?? subagentOf(db, opts.laneSessionId ?? opts.echoSessionId, opts.agentId ?? '') : null)
      if (place?.worktree) next['_worktree'] = place.worktree
      if (place?.branch) next['_branch'] = place.branch
    } else if (!isAgent && self?.worktree) next['_worktree'] = self.worktree
    const changed = unplaced || before.writer !== writer || (meta['_writer_agent_id'] ?? null) !== (next['_writer_agent_id'] ?? null)
    if (changed) next['_writer_stamped'] = before
    const newLane = laneOf(next)
    const named = writer ?? 'a session no hook registered, so its writer is unknown'

    const now = Date.now() / 1000
    const result: WriterHealResult = { outcome: changed ? 'corrected' : 'confirmed' }
    // D1350: a row its call's record stamped names its agent exactly; an
    // echo that names another agent for the same call is the sign that the
    // record or the request's id broke (D1242, D1243). The echo wins, as
    // for any stamp. Agents are compared by id alone: a record and an echo
    // of a main thread started with `--agent` both carry no id. D1813: a
    // record that named another session than its echo is the same sign, or
    // two main agents of two sessions would agree.
    if (before.src === 'call') {
      result.callAgreed = (meta['_writer_agent_id'] ?? null) === (next['_writer_agent_id'] ?? null)
        && (displaced === null || oneConversation(db, opts.echoSessionId, displaced))
    }
    if (newLane !== oldLane) {
      const sel = db.prepare('SELECT created_at, read_only, metadata_json FROM nodes WHERE node_id = ? AND tree_id = ?')
      const upd = db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?')
      const notes: string[] = []

      // 1. What the row retired that its true lane does not own.
      const reverted: string[] = []
      const targets = opts.retiredBy !== undefined ? opts.retiredBy(row.tree_id, opts.nodeId) : db.prepare(
        "SELECT node_id, created_at, metadata_json FROM nodes WHERE tree_id = ? AND json_extract(metadata_json, '$.superseded_by') = ?",
      ).all(row.tree_id, opts.nodeId) as Array<{ node_id: string; created_at: number; metadata_json: string | null }>
      for (const t of targets) {
        const tm = parse(t.metadata_json)
        if (!tm || laneOf(tm) === newLane) continue
        unretire(db, row.tree_id, t.node_id, t.created_at, tm, now, laneOf, opts.nodeId)
        upd.run(JSON.stringify(tm), now, t.node_id)
        reverted.push(t.node_id)
      }
      if (reverted.length > 0) {
        next['refs'] = [...new Set([...refsOf(next), ...reverted])]
        next['_writer_heal_reverted'] = reverted
        result.reverted = reverted
        notes.push(`the ${reverted.length === 1 ? 'pointer' : 'pointers'} it retired under the first stamp ${reverted.length === 1 ? 'was' : 'were'} restored and recorded as references`)
        // D378: what it retired across the pre-stamp boundary, undone, is
        // no longer listed as retired that way, and the heal says so.
        const listed = Array.isArray(next[SUPERSEDES_ACROSS_KEY]) ? (next[SUPERSEDES_ACROSS_KEY] as unknown[]).filter((x): x is string => typeof x === 'string') : []
        const undone = listed.filter((x) => reverted.includes(x))
        if (undone.length > 0) {
          const kept = listed.filter((x) => !reverted.includes(x))
          if (kept.length > 0) next[SUPERSEDES_ACROSS_KEY] = kept
          else delete next[SUPERSEDES_ACROSS_KEY]
          notes.push(`its retirement across the pre-stamp boundary of ${undone.join(', ')} was undone with its record`)
        }
      }

      // 2. A retirement the row suffered from another lane than its own.
      const by = next['superseded_by']
      if (typeof by === 'string') {
        const r = sel.get(by, row.tree_id) as { metadata_json: string | null } | undefined
        const rm = r ? parse(r.metadata_json) : null
        if (rm && laneOf(rm) !== newLane) {
          unretire(db, row.tree_id, opts.nodeId, row.created_at, next, now, laneOf, opts.nodeId)
          rm['refs'] = [...new Set([...refsOf(rm), opts.nodeId])]
          upd.run(JSON.stringify(rm), now, by)
          next['_writer_heal_unretired'] = by
          result.unretired = by
          notes.push(`its retirement by ${by}, another lane's, was undone and recorded there as a reference`)
        }
      }

      // 3. Supersessions the first stamp could not perform, now its own.
      const asked = Array.isArray(next['_supersedes_referenced']) ? (next['_supersedes_referenced'] as unknown[]).filter((x): x is string => typeof x === 'string') : []
      const retired: string[] = []
      for (const id of asked) {
        const t = sel.get(id, row.tree_id) as { created_at: number; read_only: number; metadata_json: string | null } | undefined
        const tm = t ? parse(t.metadata_json) : null
        if (!t || !tm || t.read_only || laneOf(tm) !== newLane || !isLive(tm)) continue
        upd.run(JSON.stringify(retireMeta(tm, opts.nodeId, now)), now, id)
        retired.push(id)
      }
      if (retired.length > 0) {
        next['_writer_heal_retired'] = retired
        next['_supersedes_referenced'] = asked.filter((id) => !retired.includes(id))
        result.retired = retired
        notes.push(`the ${retired.length === 1 ? 'pointer' : 'pointers'} it asked to supersede in its own lane ${retired.length === 1 ? 'is' : 'are'} retired now`)
      }

      next['_writer_heal_note'] = `stamped ${before.writer ?? 'with no writer'} (${before.src ?? 'unstamped'}) at insert; its echo names ${named}. `
        + (notes.length > 0 ? `${notes.join('; ')}.` : 'Nothing it did under the first stamp needed undoing.')
    }
    // 4. D420: a supersession held at insert because the stamp was not
    // exact is applied now that the echo names the writer, whether or not
    // the row changed lane: each named target in the writer's lane, as the
    // registry places it for any pointer (D379), is retired as an immediate
    // supersession would have retired it; one truly another writer's stays
    // live and is recorded as referenced (D169); and a bookmark retires its
    // lane's earlier live bookmark of the session (D241).
    const heldTargets = idsOf(next['_supersedes_pending'])
    const heldBookmarks = next['_bookmark_retire_pending'] !== undefined
    if (heldTargets.length > 0 || heldBookmarks) {
      const sel = db.prepare('SELECT created_at, read_only, metadata_json FROM nodes WHERE node_id = ? AND tree_id = ?')
      const upd = db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?')
      const applied: string[] = []
      const referenced: string[] = []
      for (const id of heldTargets) {
        const t = sel.get(id, row.tree_id) as { created_at: number; read_only: number; metadata_json: string | null } | undefined
        const tm = t ? parse(t.metadata_json) : null
        if (!t || !tm) continue
        if (laneOf(tm) !== newLane) { referenced.push(id); continue }
        if (t.read_only || !isLive(tm)) continue
        upd.run(JSON.stringify(retireMeta(tm, opts.nodeId, now)), now, id)
        applied.push(id)
      }
      // A held bookmark's own retirement of its lane's earlier one is step 5's.
      delete next['_supersedes_pending']
      delete next['_bookmark_retire_pending']
      if (applied.length > 0) {
        next['_writer_heal_retired'] = [...new Set([...idsOf(next['_writer_heal_retired']), ...applied])]
        result.retired = [...new Set([...(result.retired ?? []), ...applied])]
      }
      if (referenced.length > 0) {
        next['refs'] = [...new Set([...refsOf(next), ...referenced])]
        next['_supersedes_referenced'] = [...new Set([...idsOf(next['_supersedes_referenced']), ...referenced])]
      }
      next['_supersedes_pending_note'] = `held at insert under a stamp that was not exact (${before.src ?? 'unstamped'}); its echo names ${named}: `
        + (applied.length > 0 ? `retired ${applied.join(', ')}` : 'retired nothing')
        + (referenced.length > 0 ? `; ${referenced.join(', ')} another writer's, left live and recorded as referenced` : '')
        + '.'
    }
    // 5. D241 read with D420: when its own echo settles a live bookmark's
    // stamp (confirmed in its lane or moved into one), D241 is applied for
    // it in that lane now, against the lane's live bookmarks of the session
    // whose stamps are already exact: the earlier ones it retires, and a
    // newer one, if there is one, retires it. A bookmark whose stamp is not
    // exact yet is never retired for, nor retired in favour of: it settles
    // at its own echo, so whichever echo drains first, the later-settling
    // side finishes the job and the lane is left with exactly one.
    if (next['kind'] === BOOKMARK && next['next_session'] === true) {
      const settled = exactLiveBookmarks(db, row.tree_id, next, newLane, [opts.nodeId], laneOf)
      const newer = settled.find((b) => b.createdAt > row.created_at)
      if (newer) {
        retireMeta(next, newer.id, now)
        next['_writer_heal_superseded_by_newer'] = newer.id
        result.supersededByNewer = newer.id
      } else {
        const upd = db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?')
        const earlier: string[] = []
        for (const e of settled) {
          if (e.readOnly || e.createdAt > row.created_at) continue
          upd.run(JSON.stringify(retireMeta(e.meta, opts.nodeId, now)), now, e.id)
          earlier.push(e.id)
        }
        if (earlier.length > 0) {
          next['_writer_heal_retired'] = [...new Set([...idsOf(next['_writer_heal_retired']), ...earlier])]
          result.retired = [...new Set([...(result.retired ?? []), ...earlier])]
          if (typeof next['_supersedes_pending_note'] === 'string') {
            next['_supersedes_pending_note'] = `${next['_supersedes_pending_note'].replace(/\.$/, '')}; its lane's earlier bookmark ${earlier.join(', ')} retired (D241).`
          }
        }
      }
    }
    // D331 (read with its sib clause), D320, D326: the leg the echo names
    // is exact, so what the store could only guess at insert is set here.
    const trueLeg = agentOf !== null
      ? (() => { try { return legOf(db, { sessionId: opts.laneSessionId ?? opts.echoSessionId, agentId: agentOf }) } catch { return null } })()
      : null
    const leg = trueLeg && trueLeg.kind !== null ? trueLeg : null
    // A checkpoint whose supersession the store stamped (or could not yet
    // stamp) follows the true leg: its own newest checkpoint under the
    // key, else what it started from; nothing when no leg stands behind
    // the true writer. A supersession the writer named is its own word.
    if (next['kind'] === 'checkpoint' && (changed || next['_supersedes_src'] === 'pending')) {
      const src = next['_supersedes_src']
      if (src === 'pending' || src === 'store') {
        if (leg && typeof next['run'] === 'string' && typeof next['key'] === 'string') {
          next['supersedes'] = storeSupersedesFor(db, row.tree_id, leg, next['run'], next['key'], opts.nodeId)
          next['_supersedes_src'] = 'store'
        } else {
          delete next['supersedes']
          delete next['_supersedes_src']
        }
      }
    }
    // A settle the insert made under a stamp this echo contradicts is put
    // back; then the true leg's write under a key of its run settles its
    // registration, whatever kind of row it is.
    if (changed) {
      const priorAgent = meta['_writer_agent_id']
      if (typeof priorAgent === 'string' && priorAgent !== agentOf) {
        try { unsettleLegKey(db, { sessionId: rowSession === NO_SESSION ? opts.echoSessionId : rowSession, agentId: priorAgent }, opts.nodeId) } catch { /* no leg columns */ }
      }
    }
    if (leg && typeof next['run'] === 'string' && typeof next['key'] === 'string' && next['key'].trim() !== '') {
      settleLegKey(db, { sessionId: leg.sessionId, agentId: leg.agentId }, next['run'], next['key'], opts.nodeId)
    }
    // D283, D293, D302, D311: a run's open or close the tools door wrote
    // while it could only read its writer names nobody yet; the echo's
    // writer is who opened or closed it, and only now does the line name
    // them, an inner run name the leg that opened it, and that leg's
    // registration name the run back. Nothing here is set at insert from a
    // guess, so there is nothing to undo.
    // Where the echo's session is one no hook registered (D1822), it stays
    // not yet known: the session's registration names it, if it comes.
    const runKind = next['kind']
    // D540: a row read "never identified" is named by its echo all the
    // same, when the echo turns up late, as any late correction is.
    if (writer !== null && (runKind === RUN_OPEN_KIND || runKind === RUN_CLOSE_KIND) && (next[BY_SRC_KEY] === BY_PENDING || next[BY_SRC_KEY] === BY_NEVER_IDENTIFIED) && typeof next['run'] === 'string') {
      delete next[BY_WHY_KEY]
      const run = next['run']
      const parentRun = typeof next[PARENT_RUN_KEY] === 'string' ? next[PARENT_RUN_KEY] : null
      const reason = typeof next[REASON_KEY] === 'string' ? next[REASON_KEY] : ''
      let from: string
      let to: string
      if (runKind === RUN_OPEN_KIND) {
        next[OPENED_BY_KEY] = writer
        let parentRole: string | null | undefined
        if (parentRun && leg) {
          next[PARENT_LEG_KEY] = { session_id: leg.sessionId, agent_id: leg.agentId, role: leg.role }
          recordOpenedRun(db, { sessionId: leg.sessionId, agentId: leg.agentId }, run)
          parentRole = leg.role
        }
        from = runOpenLine(run, null, parentRun)
        to = runOpenLine(run, writer, parentRun, parentRole)
      } else {
        next[CLOSED_BY_KEY] = writer
        from = runCloseLine(run, null, reason)
        to = runCloseLine(run, writer, reason)
      }
      next[BY_SRC_KEY] = BY_ECHO
      opts.rewriteContent?.(opts.nodeId, from, to)
      result.runBy = writer
    }
    // D321, D359: an over-cap checkpoint's mark says whether it was its
    // writer's second write. Accepted under a stamp that was not exact, it
    // was accepted because every writer it might be had been refused; the
    // writer the echo names is the truth, so the mark follows it: its own
    // refusal on record, else not.
    const mark = next['_over_cap']
    if ((before.src === 'provisional' || before.src === 'concurrent' || before.src === 'ambiguous') && mark !== null && typeof mark === 'object' && !Array.isArray(mark) && typeof next['run'] === 'string' && typeof next['key'] === 'string') {
      const have = capRefusalsOf(db, { sessionId: opts.laneSessionId ?? opts.echoSessionId, agentId: agentOf ?? '' })
      next['_over_cap'] = { ...(mark as Record<string, unknown>), second: have !== null && confirmedCapRefusal(have, next['run'], next['key']) !== null }
    }
    // A replayed echo that changes nothing writes nothing.
    if (JSON.stringify(next) !== JSON.stringify(meta)) {
      db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?').run(JSON.stringify(next), now, opts.nodeId)
    }
    if (row.dedup_class === GUESSED_CURATED_CLASS || row.dedup_class === 'curated') settleNoteClass(db, opts.nodeId, row.tree_id)
    // D802: the row's lane is settled now; the folds it took in while it
    // was not are judged against it (fold-memory.ts).
    if (opts.restore !== undefined) settleFoldsOfSurvivor(db, opts.nodeId, { restore: opts.restore, now })
    return result
  })
}

/**
 * Owner ruling 16, and D802 (amending D796): a note written under a
 * guessed writer held no curated slot (curated-index.ts
 * GUESSED_CURATED_CLASS), so no later note was folded into it. Once its
 * echo names the writer exactly, the row is a known writer's note, and its
 * class follows its lane:
 *  - a subagent's (the echo names its agent id): SUBAGENT_CURATED_CLASS,
 *    its own lane's, never the tree's slot, whatever another lane holds;
 *    where its own lane already holds the text under a known writer (the
 *    subagent wrote it again while the store could only guess which agent
 *    was writing), the later of the two by (created_at, rowid) takes
 *    `curated_dup`, the mark of a twin, and names the first (`_twin_of`):
 *    the rows stay, all the subagent's, in its lane, never merged
 *    (markLaneTwins); each repeat written under such a stamp is one more;
 *  - the session's own agent's: the tree's slot when no other row holds
 *    that text, `curated_dup` beside it when one does (a known writer's, or
 *    another guessed row healed first), as before.
 * A row that held the slot and whose echo names a subagent (a stamp the
 * echo corrects) gives the slot up the same way. The class follows the
 * row's metadata the way every update recomputes it, so the column never
 * diverges from its derivation. Idempotent: a row already settled is left
 * as it is.
 */
/** The key a twin names the row it is a twin of by (D802). */
export const TWIN_OF_KEY = '_twin_of'

/**
 * D802, F4 of its review: the known rows of one subagent's lane holding one
 * text, oldest first by (created_at, rowid): the first is the lane's row of
 * it (`curated_subagent`, or `curated` for a row that held the slot before
 * D802), every later one a twin (`curated_dup`) naming the first
 * (`_twin_of`), whichever of them an echo settled first. Rows already as
 * they should be are not written.
 */
export function markLaneTwins(db: Database, treeId: number, fingerprint: string | null, agent: string, session: string): void {
  // D802: the lane's rows are its agent id's in its own sessions only.
  // D1140, D1141: and the notes of a /branch's session that held the lane
  // before it was taken back, written before the take-back (one lane, D609).
  const span = laneSessionsOfNote(db as never, session, agent, { forward: true })
  const rows = db.prepare(LANE_TWINS_SQL).all(treeId, fingerprint, agent, JSON.stringify(span.sessions), JSON.stringify(span.before)) as Array<{ node_id: string; cls: string; metadata_json: string | null }>
  if (rows.length === 0) return
  const upd = db.prepare('UPDATE nodes SET dedup_class = ?, metadata_json = ? WHERE node_id = ?')
  const first = rows[0]!
  if (first.cls === CURATED_DUP_CLASS) {
    const m = parse(first.metadata_json) ?? {}
    delete m[TWIN_OF_KEY]
    upd.run(SUBAGENT_CURATED_CLASS, JSON.stringify(m), first.node_id)
  }
  for (const t of rows.slice(1)) {
    const m = parse(t.metadata_json) ?? {}
    if (t.cls === CURATED_DUP_CLASS && m[TWIN_OF_KEY] === first.node_id) continue
    m[TWIN_OF_KEY] = first.node_id
    upd.run(CURATED_DUP_CLASS, JSON.stringify(m), t.node_id)
  }
}

export function settleNoteClass(db: Database, nodeId: string, treeId: number): void {
  const r = db.prepare('SELECT dedup_class, fingerprint, source_label, metadata_json FROM nodes WHERE node_id = ?').get(nodeId) as
    | { dedup_class: string; fingerprint: string | null; source_label: string | null; metadata_json: string | null }
    | undefined
  if (!r || (r.dedup_class !== GUESSED_CURATED_CLASS && r.dedup_class !== 'curated')) return
  const meta = parse(r.metadata_json)
  const want = dedupClassOf(r.source_label, meta)
  if (want === SUBAGENT_CURATED_CLASS) {
    db.prepare('UPDATE nodes SET dedup_class = ? WHERE node_id = ?').run(SUBAGENT_CURATED_CLASS, nodeId)
    markLaneTwins(db, treeId, r.fingerprint, subagentLaneOf(meta)!, sessionOf(meta))
    return
  }
  if (r.dedup_class !== GUESSED_CURATED_CLASS || want !== 'curated' || isGuessedWriterSrc(meta?.['_writer_src'])) return
  const holder = db.prepare(
    `SELECT 1 AS x FROM nodes WHERE tree_id = ? AND fingerprint = ? AND ${CURATED_INDEX_WHERE} AND node_id != ? LIMIT 1`,
  ).get(treeId, r.fingerprint, nodeId)
  db.prepare('UPDATE nodes SET dedup_class = ? WHERE node_id = ?').run(holder !== undefined ? CURATED_DUP_CLASS : 'curated', nodeId)
}
