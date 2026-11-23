/**
 * The census of a workflow's run, read once for both who report it: the
 * line beside the result (hooks/workflow-result.ts) and a reader's read of
 * the run (the export tool's `run`, run-read.ts through FlatStore.runCensus).
 * One function and two callers, so the line's counts and the read's counts
 * can never disagree (D498, D522).
 *
 * Read from what units 1, 2 and 2b store: the run's open row and its label,
 * each lane and how it ended (lanesOfRun, oldest start first, D536), what
 * each lane holds (its tool calls, drained or still staged), the lane's
 * brief where the hooks door registered it as a leg under one (D320), how
 * often the run was launched, and the lanes whose run is not yet known
 * (D669), and the parts of the run moved to an archive to make room
 * (D592), and the workers its lanes started (D507, D530, D531, D633:
 * worker-starts.ts workersOfRun, tied to the call that started each or
 * placed by its ticket alone). The span the journal was down (D564) is the
 * line's own read (hooks/workflow-result.ts).
 */
import { runMovedOf, runConversationFrom, laneMovedFrom } from './fork-history-read.js'
import { clientWordsOfRun, type ClientWords } from './workflow-client-words.js'
import {
  lanesOfRun, readRunFile, sessionStopNoticerOf, runFileCandidates, laneIdsOfRun,
  OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, type LaneRead,
} from './subagent-endings.js'
import { runOpenOf, runClosesOf, CHECKPOINT_NUMBER_KEY, type RunReadHandle as RunsHandle } from './runs.js'
import { RUN_META_KEY, KEY_META_KEY, CHECKPOINT_KIND, ARCHIVED_RUN_KEY, ARCHIVED_PART_KEY, ARCHIVED_RUN_CALLS, HANDOFF_CLAIMS_KEY, LEG_REGISTRATION_KEY } from './run-kinds.js'
import { WORKFLOW_LAUNCHES_TABLE, WORKFLOW_TRANSCRIPT_DIR_KEY, WORKFLOW_SESSION_TRANSCRIPT_KEY, WORKFLOW_LABEL_KEY, WRITER_RUN_KEY, waitingLanesOf } from './workflow-runs.js'
import { hasLegColumns } from './persistence/leg-registry.js'
import { hasRegistry, registryChainOf, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'
import { forkLinkOf } from './persistence/fork-links.js'
import { downDuring } from './persistence/outage.js'
import { workersOfRun, importedWorkersOfRun, importMarkOf, type RunWorker, type RunProvenance } from './worker-starts.js'
import type { LaneOutcome, ResultLineSubagent } from './workflow-result-line.js'

/** A lane's outcome in the composer's terms. A workflow lane is never a
 *  worker, so the worker-only readings (cut, found gone, invalid) do not
 *  arise; one that did would have sent no stop event and is read so. */
export function laneOutcomeOf(outcome: string): LaneOutcome {
  switch (outcome) {
    case OUTCOME_WITH_SUMMARY: return 'summary'
    case OUTCOME_NO_SUMMARY: return 'no-summary'
    case OUTCOME_LIVE: return 'live'
    case OUTCOME_NO_STOP:
    default: return 'no-stop'
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const inList = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/** What each lane holds: its captured tool calls by agent id, the drained
 *  rows and those still staged, each call once (by the client's call id,
 *  else by its row). Counting the staged ones gives the same number whether
 *  or not the drain has run when the result arrives (D513: the line's
 *  counts are of the whole run). */
function toolCallsByAgent(db: RegistryHandle, sessions: readonly string[], agents: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  if (agents.length === 0 || sessions.length === 0) return out
  const sq = inList(sessions.length)
  const aq = inList(agents.length)
  let stagedSql = ''
  try {
    const cols = (db.prepare('PRAGMA table_info(staging)').all() as Array<{ name: string }>).map((c) => c.name)
    if (cols.includes('agent_id') && cols.includes('tool_use_id')) {
      stagedSql = ` UNION ALL SELECT agent_id AS agent, COALESCE(tool_use_id, 's:' || id) AS k FROM staging
          WHERE processed = 0 AND session_id IN (${sq}) AND tool_name IS NOT NULL AND agent_id IN (${aq})`
    }
  } catch { /* no staging: the drained rows alone */ }
  const rows = db.prepare(
    `SELECT agent, COUNT(DISTINCT k) AS n FROM (
        SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, COALESCE(json_extract(metadata_json, '$.tool_use_id'), 'n:' || node_id) AS k
          FROM nodes WHERE session_key IN (${sq}) AND json_extract(metadata_json, '$.tool_name') IS NOT NULL
            AND json_extract(metadata_json, '$._writer_agent_id') IN (${aq})${stagedSql}
      ) GROUP BY agent`,
  ).all(...sessions, ...agents, ...(stagedSql ? [...sessions, ...agents] : [])) as Array<{ agent: string; n: number }>
  for (const r of rows) out.set(r.agent, r.n)
  return out
}

/** A lane's brief, where the hooks door registered it as a leg under one
 *  (its role's brief, D320): the brief's run and key, and the numbers of
 *  the checkpoints its lane wrote there. */
function briefsByAgent(db: RegistryHandle, run: string, agents: readonly string[]): Map<string, NonNullable<ResultLineSubagent['brief']>> {
  const out = new Map<string, NonNullable<ResultLineSubagent['brief']>>()
  if (agents.length === 0 || !hasLegColumns(db)) return out
  const legs = db.prepare(
    `SELECT agent_id, run, run_key FROM session_registry WHERE workflow_run = ? AND run IS NOT NULL AND agent_id IN (${inList(agents.length)})`,
  ).all(run, ...agents) as Array<{ agent_id: string; run: string; run_key: string | null }>
  const numbers = db.prepare(
    `SELECT DISTINCT json_extract(metadata_json, '$.${CHECKPOINT_NUMBER_KEY}') AS n FROM nodes
      WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$._writer_agent_id') = ?
        AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ? AND (? IS NULL OR json_extract(metadata_json, '$.${KEY_META_KEY}') = ?)
        AND json_extract(metadata_json, '$.${CHECKPOINT_NUMBER_KEY}') IS NOT NULL`,
  )
  for (const l of legs) {
    const ns = (numbers.all(CHECKPOINT_KIND, l.agent_id, l.run, l.run_key, l.run_key) as Array<{ n: unknown }>)
      .map((r) => Number(r.n)).filter((n) => Number.isInteger(n) && n >= 0)
    out.set(l.agent_id, { run: l.run, key: l.run_key, checkpoints: ns })
  }
  return out
}

/** The capture gaps each lane holds, by agent id: the store's own
 *  capture-gap rows (a hook event it could not write, gap-ledger.ts) filed
 *  under the subagent they name. */
function gapsByAgent(db: RegistryHandle, sessions: readonly string[], agents: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  if (agents.length === 0 || sessions.length === 0) return out
  const rows = db.prepare(
    `SELECT json_extract(metadata_json, '$.agent_id') AS agent, COUNT(*) AS n FROM nodes
      WHERE session_key IN (${inList(sessions.length)}) AND json_extract(metadata_json, '$.source') = 'capture-gap'
        AND json_extract(metadata_json, '$.agent_id') IN (${inList(agents.length)}) GROUP BY agent`,
  ).all(...sessions, ...agents) as Array<{ agent: string; n: number }>
  for (const r of rows) out.set(r.agent, r.n)
  return out
}

/** A part of a run moved to an archive to make room (D579, D592): which
 *  part, how many entries, the archive it went to, and when. */
export interface ArchivedPart { part: string; entries: number; archive: string; at: number }

/** The outages that met a run, between its first launch and its newest
 *  launch's result, else now. */
function downOf(db: RegistryHandle, first: number | undefined, sessions: readonly string[], endedAt: number | null): { seconds: number; lost: number } | null {
  try {
    if (first === undefined) return null
    return downDuring(db as never, sessions, first, endedAt ?? Date.now() / 1000)
  } catch { return null }
}

/** The parts of a run the store moved out to make room (D592): the run's
 *  tombstones (FlatStore.archiveRunCallsForRoom), and captured tool calls of
 *  its lanes shrunk by the byte valve, whose full text is archived (the
 *  demotion archive each names). Oldest first. */
function archivedPartsOf(db: RegistryHandle, run: string, treeId: number | null): ArchivedPart[] {
  const tree = treeId !== null ? ' AND tree_id = ?' : ''
  const args = treeId !== null ? [run, treeId] : [run]
  const out: ArchivedPart[] = []
  try {
    const tombs = db.prepare(
      `SELECT created_at, json_extract(metadata_json, '$.${ARCHIVED_PART_KEY}') AS part, json_extract(metadata_json, '$._archive_path') AS archive,
              json_extract(metadata_json, '$._archive_entries') AS entries
         FROM nodes WHERE json_extract(metadata_json, '$.${ARCHIVED_RUN_KEY}') = ?${tree} ORDER BY created_at, rowid`,
    ).all(...args) as Array<{ created_at: number; part: string | null; archive: string | null; entries: number | null }>
    for (const t of tombs) if (typeof t.archive === 'string') out.push({ part: t.part ?? ARCHIVED_RUN_CALLS, entries: Number(t.entries ?? 0), archive: t.archive, at: t.created_at })
    const shrunk = db.prepare(
      `SELECT json_extract(metadata_json, '$._archive_path') AS archive, COUNT(*) AS n, MAX(updated_at) AS at FROM nodes
        WHERE json_extract(metadata_json, '$._writer_run') = ?${tree} AND json_extract(metadata_json, '$._demoted') = 1
          AND json_extract(metadata_json, '$.tool_name') IS NOT NULL GROUP BY archive ORDER BY at`,
    ).all(...args) as Array<{ archive: string | null; n: number; at: number }>
    for (const d of shrunk) if (typeof d.archive === 'string') out.push({ part: `${ARCHIVED_RUN_CALLS}, shrunk in the store with their full text`, entries: d.n, archive: d.archive, at: d.at })
  } catch { /* a store without the columns: nothing archived is known */ }
  return out.sort((a, b) => a.at - b.at)
}

export interface RunCensus {
  run: string
  /** The run's open row's metadata (empty where the run has no open row)
   *  and the moment it was written. */
  open: { metadata: Record<string, unknown>; createdAt: number } | null
  /** The session the run was opened in, or null. */
  openSession: string | null
  /** The sessions the census read the lanes' rows in: the open row's
   *  session and the /clear chain from it, else the sessions of the run's
   *  launches and their chains; never the caller's, so every caller reads
   *  the same rows (the line beside the result and the read alike). */
  chain: readonly string[]
  /** Whether the client's run file was found beside the launching session. */
  runFileFound: boolean
  /** The lanes as the store reads them, and the line's subagent for each,
   *  in the same order (oldest start first). */
  lanes: readonly LaneRead[]
  subagents: readonly ResultLineSubagent[]
  /** The capture gaps each lane holds, by agent id (none: absent). */
  gaps: ReadonlyMap<string, number>
  /** The moment the run's newest close row was written, else null; and
   *  whether the run is closed: its newest launch has had its result, or,
   *  where the journal saw no launch of it, a close row was written; null
   *  where it saw no launch and no close (not known). */
  closedAt: number | null
  closed: boolean | null
  /** How many launches of the run the journal saw (0: none seen, as for a
   *  run an earlier build opened). */
  launches: number
  /** Lanes whose run is not yet known (D669). */
  notYetKnown: number
  /** When the journal last heard from any of the run's subagents: the
   *  newest of their registrations, resumptions and the rows their lanes
   *  wrote; null where it has heard from none (D529). */
  lastHeard: number | null
  /** The moment the client's list of background tasks first stopped naming
   *  the run's newest launch, which had no result (D615), else null: the
   *  run is stopped before finishing, as of the moment the journal noticed. */
  unlistedAt: number | null
  /** Where the run stopped with its session rather than by the client's
   *  list (D519, D528, session-ends.ts): what noticed it; else null or
   *  absent (a census built by hand, in a test). */
  stoppedWithSession?: string | null
  /** Where a run a fork's link moved was launched (D886, D904); null for
   *  a run no link moved. */
  launchedIn?: string | null
  /** The fork whose link moved the run while it was open, and by what: a
   *  branch (D886) or a fork linked by an event that named its work (D888);
   *  null where no link moved it. */
  carriedInto?: { session: string; by: 'branch' | 'event' } | null
  /** The client's words about the run after it stopped with its session
   *  (D862: a fork's failed notification), or null. */
  clientWords?: ClientWords | null
  /** The parts of the run moved to an archive to make room (D592). */
  archived: readonly ArchivedPart[]
  /** How long the journal was down while the run ran, from its first
   *  launch to its newest launch's result (or now), and how many events
   *  the outages that met it lost (D564, persistence/outage.ts); null when
   *  no outage met it. */
  down: { seconds: number; lost: number } | null
  /** The workers the run's lanes started, oldest start first, each with
   *  the lane it sits under and what placed it there (D507, D530, D531,
   *  D633); absent on a census built by hand, in a test. */
  workers?: readonly RunWorker[]
}

/** When the journal last heard from any of a run's subagents: the newest
 *  of their registrations, resumptions and the rows their lanes wrote. */
function lastHeardOf(db: RegistryHandle, lanes: readonly LaneRead[], chain: readonly string[]): number | null {
  if (lanes.length === 0) return null
  const ids = new Set(lanes.map((l) => l.agent_id))
  let best = Math.max(...lanes.map((l) => Math.max(l.started_at, l.resumed_at ?? -Infinity)))
  const sessions = [...new Set([...chain, ...lanes.map((l) => l.session_id)])]
  if (sessions.length === 0) return Number.isFinite(best) ? best : null
  try {
    const rows = db.prepare(
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, MAX(created_at) AS at FROM nodes
        WHERE session_key IN (${inList(sessions.length)}) AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL GROUP BY agent`,
    ).all(...sessions) as Array<{ agent: string; at: number }>
    for (const r of rows) if (ids.has(r.agent) && r.at > best) best = r.at
  } catch { /* no rows to read: the registrations alone */ }
  return Number.isFinite(best) ? best : null
}

/**
 * The census of one run. `treeId` is the namespace's tree where the caller
 * holds one (the reader's store), null where the hook reads the file whole.
 * Nothing of the caller's session is read: the sessions are the run's own
 * (RunCensus.chain), so the line and the read count the same rows.
 */
/** The client's run file of a run, read as the census reads it, from its
 *  open row's paths; null where the run has no open row or no file is
 *  found. */
function runFileOfOpen(db: RegistryHandle, run: string, m: Record<string, unknown>, openSession: string | null): ReturnType<typeof readRunFile> {
  return readRunFile(runFileCandidates({ run, transcriptDir: str(m[WORKFLOW_TRANSCRIPT_DIR_KEY]), sessionTranscript: str(m[WORKFLOW_SESSION_TRANSCRIPT_KEY]), sessionId: openSession }), new Set(laneIdsOfRun(db, run)))
}

/**
 * A run's labels as the census gives them, without the rest of the census:
 * the run's own (the workflow's name its launch gave) and each subagent's
 * from the client's run file (choice 10 of the census), for a reader that
 * names lanes (the breadcrumbs of a search, the list of lanes with no
 * summary, search-aside.ts). The client's words, unquoted: the reader
 * quotes them.
 */
export function runLabelsOf(db: RegistryHandle, run: string, o: { treeId: number | null }): { run: string | null; lanes: ReadonlyMap<string, string | null> } {
  const open = runOpenOf(db as unknown as RunsHandle, o.treeId, run)
  if (open === null) return { run: null, lanes: new Map() }
  const m = (open.metadata ?? {}) as Record<string, unknown>
  const file = runFileOfOpen(db, run, m, str(m['_cc_session_id']))
  const lanes = new Map<string, string | null>()
  for (const [id, a] of file?.byAgent ?? []) lanes.set(id, a.label)
  return { run: str(m[WORKFLOW_LABEL_KEY]), lanes }
}

/**
 * The namespace boundary of a run's lanes (#49 of the beta.5 review, D196):
 * the registry and the launches table are tables of the whole file, while
 * a namespace's export holds its own tree's rows only. A session is this
 * namespace's when it holds rows of this tree, a lane when its sessions
 * (its own, the run's conversation from it, and those a fork moved it
 * from) do. A store of one tree, and a reader of the file whole (`treeId`
 * null, the line beside a result), has no boundary to draw: every lane is
 * its own, as before. A run open row of this namespace alone makes no lane
 * of another namespace's workflow of the same name part of it. A launch
 * writes its run's open row into the launching session's tree at once, so
 * a lane whose captured rows are still staged is its namespace's by that
 * row; a staged row is no evidence of its own (a hook that could not
 * resolve its session's namespace stamps none). A session with rows in two
 * trees counts in both: the store keeps no namespace of a session to tell
 * them apart by.
 */
export interface RunNamespace {
  /** Whether a boundary is drawn at all (a store of more than one tree, read by one of them). */
  bounded: boolean
  session(s: string | null): boolean
  lane(l: { session_id: string; agent_id: string }): boolean
}

export function namespaceOfRun(db: RegistryHandle, run: string, treeId: number | null): RunNamespace {
  let bounded = false
  if (treeId !== null) {
    try { bounded = db.prepare('SELECT 1 AS x FROM trees WHERE tree_id != ? LIMIT 1').get(treeId) !== undefined } catch { bounded = false }
  }
  if (!bounded) return { bounded: false, session: () => true, lane: () => true }
  const holds = db.prepare('SELECT 1 AS x FROM nodes WHERE tree_id = ? AND session_key IN (SELECT value FROM json_each(?)) LIMIT 1')
  const memo = new Map<string, boolean>()
  // A session continues the sessions it came from: the /clear line back
  // and the origin of a fork's link (a branch whose own rows are not yet
  // drained is its original's namespace's).
  // The boundary follows a conversation line, not a namespace: a launch is
  // read back along it only (an earlier namespace counts a later one's
  // launch, never the other way); a lane both ways (its run's conversation
  // forward, origins back), so a line crossing two namespaces is in both.
  const withOrigins = (sessions: readonly string[]): string[] => {
    const out = [...sessions]
    for (let i = 0; i < out.length && out.length < 64; i++) {
      for (const o of [...registryChainOf(db, out[i]!), forkLinkOf(db as never, out[i]!)?.origin ?? null]) if (o !== null && !out.includes(o)) out.push(o)
    }
    return out
  }
  const sessionsHold = (sessions: readonly string[]): boolean => {
    const k = JSON.stringify(sessions)
    let hit = memo.get(k)
    if (hit === undefined) { hit = holds.get(treeId, JSON.stringify(withOrigins(sessions))) !== undefined; memo.set(k, hit) }
    return hit
  }
  return {
    bounded: true,
    session: (s) => s !== null && sessionsHold([s]),
    lane: (l) => sessionsHold([...new Set([l.session_id, ...runConversationFrom(db, run, l.session_id), ...laneMovedFrom(db, l.session_id, l.agent_id)])]),
  }
}

/**
 * Whose a run is, in one namespace (D957, on D165, D310, D360, D196): this
 * store's own where it launched the run, holds lanes or workers registered
 * for it, or opened it by a writer of its own, each read within the
 * namespace's boundary (a run of the same id in another namespace says
 * nothing here); otherwise a run an import brought, and then the import
 * that brought it, told by the importer's own marks (worker-starts.ts
 * importMarkOf), never by anything the file says of itself: the import of
 * the earliest imported open row of the run, else of the earliest imported
 * row that names it. Read at every read, so the order of an import and a
 * launch of the same id does not matter: once this store's own, an import
 * takes no part in it.
 */
export function runProvenanceOf(db: RegistryHandle, run: string, treeId: number | null, ns: RunNamespace = namespaceOfRun(db, run, treeId)): RunProvenance {
  try {
    const launches = db.prepare(`SELECT session_id FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ?`).all(run) as Array<{ session_id: string | null }>
    if (launches.some((l) => ns.session(l.session_id))) return { local: true }
  } catch { /* no launches table: no launch of its own */ }
  if (hasRegistry(db)) {
    const lanes = registryHasColumn(db, 'workflow_run')
      ? db.prepare('SELECT session_id, agent_id FROM session_registry WHERE workflow_run = ?').all(run) as Array<{ session_id: string; agent_id: string }>
      : []
    if (lanes.some((l) => ns.lane(l))) return { local: true }
    // A leg or a worker registered here under the run (its ticket's run, the
    // run a call of one of its lanes started it in).
    const cols = ['run', 'worker_of_run'].filter((c) => registryHasColumn(db, c))
    const legs = cols.length === 0 ? [] : db.prepare(
      `SELECT session_id FROM session_registry WHERE ${cols.map((c) => `${c} = ?`).join(' OR ')}`,
    ).all(...cols.map(() => run)) as Array<{ session_id: string }>
    if (legs.some((w) => ns.session(w.session_id))) return { local: true }
  }
  if (runOpenOf(db as unknown as RunsHandle, treeId, run) !== null) return { local: true }
  const tree = treeId === null ? '' : 'tree_id = ? AND '
  const params = treeId === null ? [] : [treeId]
  const first = (where: string, ...args: unknown[]): { metadata_json: string } | undefined => db.prepare(
    `SELECT metadata_json FROM nodes WHERE ${tree}json_valid(metadata_json) AND json_extract(metadata_json, '$._handoff_file') IS NOT NULL AND (${where})
      ORDER BY json_extract(metadata_json, '$._handoff_imported_at'), rowid LIMIT 1`,
  ).get(...params, ...args) as { metadata_json: string } | undefined
  const row = first(`json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ?`, run)
    ?? first(`json_extract(metadata_json, '$.${RUN_META_KEY}') = ? OR json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${LEG_REGISTRATION_KEY}.started_by.workflow_run') = ?
      OR json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${WRITER_RUN_KEY}') = ?`, run, run, run)
  let meta: Record<string, unknown> | null = null
  try { meta = row ? JSON.parse(row.metadata_json) as Record<string, unknown> : null } catch { meta = null }
  return { local: false, import: importMarkOf(meta) }
}

export function readRunCensus(db: RegistryHandle, run: string, o: { treeId: number | null }): RunCensus {
  const open = runOpenOf(db as unknown as RunsHandle, o.treeId, run)
  const m = (open?.metadata ?? {}) as Record<string, unknown>
  const openSession = str(m['_cc_session_id'])
  const ns = namespaceOfRun(db, run, o.treeId)
  // #49: the launches and the lanes of this namespace's tree, never another's.
  const launchRows = (db.prepare(`SELECT session_id, launched_at, ended_at, unlisted_at, unlisted_by FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? ORDER BY launched_at, rowid`).all(run) as Array<{ session_id: string | null; launched_at: number; ended_at: number | null; unlisted_at: number | null; unlisted_by: string | null }>)
    .filter((r) => ns.session(r.session_id))
  const launchSessions = openSession !== null ? [] : [...new Set(launchRows.flatMap((r) => (r.session_id !== null ? [r.session_id] : [])))]
  // D904: a run's history crosses a fork that took it (fork-history-read.ts):
  // the rows its lanes wrote before the branch stay under the original's
  // id. A session with no fork reads its /clear line as before.
  // Neon 10: only the forks that took THIS run, never a sibling branch.
  const chain = openSession !== null ? runConversationFrom(db, run, openSession) : [...new Set(launchSessions.flatMap((s) => runConversationFrom(db, run, s)))]
  const runFile = open !== null ? runFileOfOpen(db, run, m, openSession) : null
  const lanes = lanesOfRun(db, run, runFile).filter((l) => ns.lane(l))
  const agents = lanes.map((l) => l.agent_id)
  const sessions = [...new Set([...chain, ...lanes.flatMap((l) => [...runConversationFrom(db, run, l.session_id), ...laneMovedFrom(db, l.session_id, l.agent_id)])])]
  const calls = toolCallsByAgent(db, sessions, agents)
  const briefs = briefsByAgent(db, run, agents)
  // A run is open until its newest launch has had its result (a relaunch
  // reopens it; a launch the client stopped and never reported on is
  // passed over by the relaunch that follows); a run no launch names (an
  // earlier build's) is closed when it has a close row, and otherwise the
  // journal cannot say whether it is open: not known.
  const newest = launchRows.length > 0 ? launchRows[launchRows.length - 1] : undefined
  const launches = launchRows.length
  const closes = runClosesOf(db as unknown as RunsHandle, o.treeId, run)
  const moved = runMovedOf(db, run, (s) => ns.session(s))
  return {
    run,
    open: open !== null ? { metadata: m, createdAt: open.createdAt } : null,
    openSession,
    chain,
    runFileFound: runFile !== null,
    lanes,
    subagents: lanes.map((l) => ({
      id: l.agent_id,
      // Choice 10: a subagent's label is the one the client's run file gave
      // its attempt, where the file is found; else none is known.
      label: runFile?.byAgent.get(l.agent_id)?.label ?? null,
      outcome: laneOutcomeOf(l.outcome),
      toolCalls: calls.get(l.agent_id) ?? 0,
      // Choice 11: the client's stated error, as the client's words; a
      // reason the client did not state is never given (the reading's
      // clientWords is null then).
      clientWords: l.clientWords,
      brief: briefs.get(l.agent_id) ?? null,
    })),
    gaps: gapsByAgent(db, sessions, agents),
    closedAt: closes.length > 0 ? closes[closes.length - 1]!.createdAt : null,
    closed: newest !== undefined ? newest.ended_at !== null : closes.length > 0 ? true : null,
    launches,
    notYetKnown: waitingLanesOf(db, run, ns.bounded ? (l) => ns.lane(l) : undefined),
    // Neon 10: a moved lane's earlier rows too (none without a fork).
    lastHeard: lastHeardOf(db, lanes, [...chain, ...lanes.flatMap((l) => laneMovedFrom(db, l.session_id, l.agent_id))]),
    unlistedAt: newest !== undefined && newest.ended_at === null ? newest.unlisted_at : null,
    stoppedWithSession: newest !== undefined && newest.ended_at === null && newest.unlisted_at !== null ? sessionStopNoticerOf(newest.unlisted_by) : null,
    launchedIn: moved?.launchedIn ?? null,
    carriedInto: moved?.takenBy ?? null,
    clientWords: clientWordsOfRun(db, run, (s) => ns.session(s)),
    archived: archivedPartsOf(db, run, o.treeId),
    down: downOf(db, launchRows[0]?.launched_at, sessions, newest?.ended_at ?? null),
    workers: workersOf(db, run, agents, o.treeId, ns),
  }
}

/** The run's workers, or none where the store cannot say (a store below
 *  migration 046, a failed read): the census is never lost for them. */
function workersOf(db: RegistryHandle, run: string, agents: readonly string[], treeId: number | null, ns: RunNamespace): RunWorker[] {
  let own: RunWorker[] = []
  try { own = workersOfRun(db, run, agents) } catch { own = [] }
  // #49: a worker of another namespace's lane is not this one's, nor a
  // summary row outside this namespace's tree (D196).
  if (ns.bounded) {
    const inTree = db.prepare('SELECT 1 AS x FROM nodes WHERE node_id = ? AND tree_id = ?')
    own = own.filter((w) => ns.session(w.id)).map((w) => (w.summary !== null && inTree.get(w.summary.id, treeId) === undefined ? { ...w, summary: null } : w))
  }
  // A run an import brought: its workers from the imported registration rows.
  let imported: RunWorker[] = []
  try { imported = importedWorkersOfRun(db, run, treeId, new Set(own.map((w) => w.id)), () => runProvenanceOf(db, run, treeId, ns)) } catch { imported = [] }
  return [...own, ...imported].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
}
