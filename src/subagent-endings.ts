/**
 * What a subagent's ending is (features/journal-workflows.feature, "The
 * three outcomes of a subagent" and around; rulings D492, D493, D483,
 * D494 as D635 amends it, D495, D536, D607, D608, D609, D523 as D611
 * amends it, D328 as D547 amends it, D647, D655).
 *
 * The store keeps what was seen; the words are worked out when read
 * (DESIGN, "the beta.5 workflow cut"). A registration holds evidence only:
 *  - `stopped_at`: its own stop event arrived (SubagentStop), or a door
 *    retired it at its end;
 *  - `ended` ENDED_NO_STOP with `noticed_at` and `noticed_by`: its end was
 *    noticed by something other than its own stop (the client's failure
 *    event, its workflow's result, the client's events showing an
 *    Agent-tool subagent over, the client's list no longer naming its
 *    workflow, a session's next start), and when; `client_error`, the
 *    error the client's failure event stated, as the client stated it;
 *  - `reply`, `reply_at`: the reply it handed back through its own tool
 *    call (a structured reply, the hand-back tool): its stop event does not
 *    carry it (2.1.327: `last_assistant_message` is absent on such stops);
 *  - `resumed_at`: it was started again under the same id after it had
 *    ended (D608): its latest life begins there;
 * and its lane holds its summary row or not. `subagentOutcomeOf` reads one
 * of the three outcomes, or live, from that evidence, and nothing here
 * writes an outcome's words into a row.
 *
 * No settlement is final (D607, D608): a subagent started again under the
 * same id is live again in its one lane, a marked point in its lane where
 * it was resumed, its outcome and summary those of its latest ending.
 *
 * A stalled attempt and its restart are two subagents (D611): the client
 * gives every attempt a new id and nothing in its events joins them. Its
 * own run file (a workflow's `journal.jsonl`, written beside its
 * transcript, D572) gives every attempt of one piece of work the same key;
 * read as a file where it is found, never replayed as events, it joins
 * them as extra detail that nothing depends on.
 */
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { basename, dirname, join, join as joinPath, resolve as resolvePath, sep } from 'node:path'
import {
  ENDED_NO_STOP, hasRegistry, registryHasColumn, registerSubagent, laneRegistrationOf, chainLaneStateOf, lineHolderOf, agentStampOf, CARRIER_COLUMN, MAIN_WRITER, SESSION_LINK_PREFIX,
  stoppedRegistrationAlongChain, type GitSelf, type RegistryHandle,
} from './persistence/session-registry.js'
import { FORK_LINK_PREFIX, forkLinksOf, movedNow, parseForkLink, type ForkLink } from './persistence/fork-links.js'
import { SUBAGENT_SUMMARY_KIND, RESUMED_KIND } from './run-kinds.js'
import { STORE_SAFETY_CAP } from './persistence/capture-constants.js'
import { heldEventContent, prefixWithin } from './persistence/json-cut.js'
import { quoteClientText } from './workflow-result-line.js'
import { movedFromOf, returnedFromOf, heldSpan, mergeLaneSpan, plainSpan, takenBackCutSql, spanBeforeJson, type LaneSpan } from './fork-owner.js'

export { ENDED_NO_STOP } from './persistence/session-registry.js'

// ── The words (D655: one literal for each, fixed here) ─────────────

/** The three outcomes of a subagent (D536), and the state before any. */
export const OUTCOME_WITH_SUMMARY = 'ended with a summary'
export const OUTCOME_NO_SUMMARY = 'stopped leaving no summary'
export const OUTCOME_NO_STOP = 'ended without a stop event'
/** A subagent with no stop event at the read (the owner's ruling of
 *  2026-11-19: "not yet ended" everywhere a reader reads it; the code's
 *  name for it stays LIVE). */
export const OUTCOME_LIVE = 'not yet ended'
/** A lane with no end on record whose registration is from before
 *  0.1.0-beta.5 (D1780): the upgrade never looks back at it (D1460), so
 *  nothing will ever record its end. Never a lane seen at work since
 *  (beforeBeta5Of). */
export const OUTCOME_NO_END = 'no end recorded (from before 0.1.0-beta.5)'
/** A worker the ticket door saw ended by a signal: the one state "cut"
 *  still names (D547). */
export const OUTCOME_CUT = 'cut'
/** A worker the registry's readers found gone (D297), and one that ended
 *  with no valid instructions (D303): workers' own endings, read as they
 *  were. */
export const OUTCOME_PHANTOM = 'found gone'
export const OUTCOME_INVALID = 'ended with no valid instructions'

export type SubagentOutcome = typeof OUTCOME_WITH_SUMMARY | typeof OUTCOME_NO_SUMMARY | typeof OUTCOME_NO_STOP | typeof OUTCOME_LIVE
  | typeof OUTCOME_NO_END | typeof OUTCOME_CUT | typeof OUTCOME_PHANTOM | typeof OUTCOME_INVALID

/** The mark beside words the client stated (D607, D655): its error, given
 *  as its own, never as the journal's reason. */
export const CLIENT_WORDS_MARK = "the client's words"

/** The mark on what the client's own files show beside a run (D611, D572,
 *  D655): extra detail, which nothing depends on. */
export const EXTRA_DETAIL_MARK = 'extra detail'

/** What noticed a subagent's end when its stop event did not (the
 *  registry's `noticed_by`), each a client event or the start that
 *  noticed it; `session-start hook` is leg-registry.ts's
 *  NOTICED_BY_SESSION_START, spelled the same. */
export const NOTICED_BY_FAILURE_EVENT = "the client's failure event (StopFailure)"
export const NOTICED_BY_WORKFLOW_RESULT = "the workflow's result (task notification)"
export const NOTICED_BY_AGENT_RETURN = "the Agent tool's return (PostToolUse)"
export const NOTICED_BY_AGENT_NOTIFICATION = "the subagent's task notification"
/** D616: the relaunch of a workflow's run, which settles the earlier
 *  launch's subagents that had not ended. */
export const NOTICED_BY_RELAUNCH = "the relaunch of its workflow's run (a new task under the same run)"
/** A lane that waited for its run (D669) once every run it could be a lane
 *  of has ended, its run never learned (the owner's ruling of 2026-11-20):
 *  settled, never guessed into a run. */
export const NOTICED_BY_CANDIDATE_RUNS_ENDED = 'the end of every workflow run it could be a lane of; its run not known'
export const noticedByUnlisted = (event: string): string => `the client's list of background tasks at ${event}, no longer naming its workflow`

/** A launch stopped with its session (D519, D528, session-ends.ts) is kept
 *  where a launch the client's list dropped is (`workflow_launches`'
 *  `unlisted_at`: the moment the run stopped being live, as the journal
 *  noticed), so every reader of a run stopped unfinished sees it; its
 *  `unlisted_by` is this mark and what noticed it, where a list's names the
 *  client's event. No hook event's name holds a colon, so the two never
 *  meet. */
export const STOPPED_WITH_SESSION_MARK = 'stopped with its session: '
export const unlistedByOfSessionStop = (noticer: string): string => `${STOPPED_WITH_SESSION_MARK}${noticer}`
/** What noticed a launch's stop with its session, or null for a launch the
 *  client's list dropped (or one never stopped). */
export function sessionStopNoticerOf(unlistedBy: string | null | undefined): string | null {
  return typeof unlistedBy === 'string' && unlistedBy.startsWith(STOPPED_WITH_SESSION_MARK) ? unlistedBy.slice(STOPPED_WITH_SESSION_MARK.length) : null
}
/** What a run's lanes were settled by when its launch stopped being live:
 *  the session's noticer for a stop with its session, else the list. */
export const laneNoticerOfUnlisted = (unlistedBy: string): string => sessionStopNoticerOf(unlistedBy) ?? noticedByUnlisted(unlistedBy)

/** The kind of the row that marks where a subagent was resumed in its
 *  lane (D608, D609), and of the row a failed turn of the main agent
 *  leaves in its lane (D647). */
export { RESUMED_KIND, TURN_FAILED_KIND } from './run-kinds.js'

/** D690: a subagent's remarks before its reply, read from its transcript
 *  at its stop: the row's kind, the extra-detail key and where they came
 *  from, and what a summary row says where the transcript could not be
 *  read. */
export const SUBAGENT_REMARKS_KIND = 'subagent-remarks'
export const EXTRA_DETAIL_KEY = 'extra_detail'
export const REMARKS_SOURCE = "the subagent's transcript"
export const REMARKS_UNKNOWN = 'unknown: the transcript could not be read'

/** The resumed mark's words (D655). */
export const RESUMED_MARK = 'resumed under the same id'

export function resumedLine(writer: string, at: number): string {
  return `treecontext: ${writer} was started again and ${RESUMED_MARK} at ${new Date(at * 1000).toISOString()}; what follows in this lane is its resumed work`
}

/** The row a failed turn of the main agent leaves (D647): the client's
 *  error as the client's words, and nothing settled. */
export function turnFailedLine(error: string | null, at: number): string {
  return `treecontext: the main agent's turn failed at ${new Date(at * 1000).toISOString()}; `
    + (error !== null ? `the client's failure event gave the error ${JSON.stringify(error)} (${CLIENT_WORDS_MARK})` : 'the client\'s failure event gave no error')
    + '. Nothing was settled by it.'
}

/** How a reader is told what placed a lane in its run (D669, D655: one
 *  literal each), by the registry's `workflow_placed_by` (workflow-runs.ts
 *  PLACED_BY_*); a lane an earlier build joined names none and was joined
 *  at its start. */
export const PLACED_BY_WORDS: Readonly<Record<'start' | 'launch' | 'stop-path' | 'run-file', string>> = {
  start: 'its start, the one workflow its session could hold it in',
  launch: "its workflow's launch, in the turn it started",
  'stop-path': "its stop event's transcript path",
  'run-file': "the client's run file",
}

/** What a lane reads where nothing has placed it yet (D669). */
export const RUN_NOT_YET_KNOWN = 'run not yet known'

// ── The reading (pure) ─────────────────────────────────────────────

/** The evidence one registration and its lane hold. */
export interface EndingEvidence {
  /** `worker` for a ticket-door worker; anything else is a subagent. */
  kind: string | null
  startedAt: number
  resumedAt: number | null
  stoppedAt: number | null
  ended: string | null
  noticedAt: number | null
  noticedBy: string | null
  clientError: string | null
  /** The newest summary row of its lane, by its moment, or null. */
  summaryAt: number | null
  /** Whether its registration is from before 0.1.0-beta.5 and nothing has
   *  seen it at work since (beforeBeta5Of, D1781); read only where no end
   *  is on record. */
  fromBeforeBeta5?: boolean
}

export interface EndingReading {
  outcome: SubagentOutcome
  /** When it was settled (its stop's moment, or the moment its end was
   *  noticed), and what settled it; null while live. */
  settledAt: number | null
  settledBy: string | null
  /** The client's stated error, given as the client's words; null where
   *  the client stated none. Never a reason of the journal's own. */
  clientWords: string | null
}

/**
 * The reading of one subagent's ending from its evidence (D536, D547,
 * D607, D608). Its latest life begins at `resumedAt`, else `startedAt`;
 * evidence from before that belongs to an earlier ending.
 *  1. A worker the door saw ended by a signal (`ended` `cut`) reads "cut";
 *     a worker found gone or ended with no valid instructions reads so.
 *  2. A stop in its latest life (`stoppedAt` at or after it): "ended with a
 *     summary" when its lane holds a summary row from its latest life,
 *     else "stopped leaving no summary".
 *  3. An end noticed without a stop (`ended` `no-stop`, or `cut` on a
 *     subagent, an earlier build's word for the same want of a stop):
 *     "ended without a stop event", settled when and by what noticed it,
 *     the client's stated error beside it as the client's words.
 *  4. Otherwise no end is on record: "no end recorded (from before
 *     0.1.0-beta.5)" for such a registration (D1780), else live.
 */
export function subagentOutcomeOf(e: EndingEvidence): EndingReading {
  const life = e.resumedAt ?? e.startedAt
  const none = { settledAt: null, settledBy: null, clientWords: null }
  if (e.kind === 'worker') {
    if (e.ended === 'cut') return { outcome: OUTCOME_CUT, settledAt: e.stoppedAt ?? e.noticedAt, settledBy: e.noticedBy, clientWords: null }
    if (e.ended === 'phantom') return { outcome: OUTCOME_PHANTOM, settledAt: e.noticedAt ?? e.stoppedAt, settledBy: e.noticedBy, clientWords: null }
    if (e.ended === 'invalid') return { outcome: OUTCOME_INVALID, settledAt: e.stoppedAt ?? e.noticedAt, settledBy: e.noticedBy, clientWords: null }
  }
  if (e.stoppedAt !== null && e.stoppedAt >= life) {
    const summarized = e.summaryAt !== null && e.summaryAt >= life
    return { outcome: summarized ? OUTCOME_WITH_SUMMARY : OUTCOME_NO_SUMMARY, settledAt: e.stoppedAt, settledBy: 'its stop event', clientWords: null }
  }
  if (e.ended === ENDED_NO_STOP || (e.ended === 'cut' && e.kind !== 'worker')) {
    return { outcome: OUTCOME_NO_STOP, settledAt: e.noticedAt, settledBy: e.noticedBy, clientWords: e.clientError }
  }
  return { outcome: e.fromBeforeBeta5 === true ? OUTCOME_NO_END : OUTCOME_LIVE, ...none }
}

/** The three outcomes counted apart, and the live (D536); a lane from
 *  before 0.1.0-beta.5 with no end on record is a count of its own, there
 *  only where one is (D1780). */
export function outcomeCounts(readings: readonly Pick<EndingReading, 'outcome'>[]): Record<string, number> {
  const out: Record<string, number> = { [OUTCOME_WITH_SUMMARY]: 0, [OUTCOME_NO_SUMMARY]: 0, [OUTCOME_NO_STOP]: 0, [OUTCOME_LIVE]: 0 }
  for (const r of readings) out[r.outcome] = (out[r.outcome] ?? 0) + 1
  return out
}

// ── Reads ──────────────────────────────────────────────────────────

const hasEndingColumns = (db: RegistryHandle): boolean => registryHasColumn(db, 'resumed_at')
const hasLegEnded = (db: RegistryHandle): boolean => registryHasColumn(db, 'ended')

interface RawReg {
  session_id: string; agent_id: string; agent_type: string | null; kind?: string | null; started_at: number; stopped_at: number | null
  ended?: string | null; noticed_at?: number | null; noticed_by?: string | null; client_error?: string | null; resumed_at?: number | null
  workflow_run?: string | null
  workflow_placed_by?: string | null
  workflow_wait?: number | null
  carried_by?: string | null
  /** NULL or absent: a build before this registration carried it wrote it. */
  started_schema?: number | null
}

/** Whether a lane's rows may sit under the sessions that continue its own
 *  across a /clear (D489): a workflow run's lane, one that waited for its
 *  run, or one a /clear carried on (carried_by, D966), whose later events
 *  carry the continuing session's id. Any other subagent's sit in its own. */
function continuesAcrossClear(r: Pick<RawReg, 'workflow_run' | 'workflow_wait' | 'carried_by'>): boolean {
  return (r.workflow_run ?? null) !== null || r.workflow_wait === 1 || (r.carried_by ?? null) !== null
}

/** The newest summary row a subagent's lane holds, by its moment (D1141:
 *  of a /branch's session that held it before it was taken back, written
 *  before the take-back). */
function newestSummaryAt(db: RegistryHandle, span: LaneSpan, agentId: string): { at: number; nodeId: string } | null {
  try {
    const r = db.prepare(
      `SELECT node_id, created_at FROM nodes WHERE session_key IN (${span.sessions.map(() => '?').join(', ')})
          AND json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = ? AND ${takenBackCutSql()}
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...span.sessions, agentId, SUBAGENT_SUMMARY_KIND, spanBeforeJson(span)) as { node_id: string; created_at: number } | undefined
    return r ? { at: r.created_at, nodeId: r.node_id } : null
  } catch { return null }
}

/** The moment the store's first session that records `started_schema` was
 *  registered (0.1.0-beta.5 on), or null where none is. */
function firstStampedSessionAt(db: RegistryHandle): number | null {
  if (!registryHasColumn(db, 'started_schema')) return null
  return (db.prepare("SELECT MIN(started_at) AS at FROM session_registry WHERE agent_id = '' AND started_schema IS NOT NULL").get() as { at: number | null }).at
}

/**
 * The lanes of `rows`, by summaryKey, that are from before 0.1.0-beta.5
 * (D1780, D1781; one rule for every reader, the start-reads instrument
 * included). Such a lane has no end on record, its own registration carries
 * no `started_schema` (the session's stamp is never read: a session from
 * before, resumed now, starts subagents of today), and it started before
 * the store's first session that carries one, or the store holds no such
 * session. And nothing has seen it at work since: a lane resumed
 * (`resumed_at`), or one holding a captured or staged event of its own at or
 * after that moment, is never given the label, whatever it started as.
 * Reads nothing where no registration lacks the stamp; writes nothing.
 */
function beforeBeta5Of(db: RegistryHandle, rows: readonly RawReg[], chainOf: (s: string) => readonly string[]): ReadonlySet<string> {
  let old = rows.filter((r) => r.kind !== 'worker' && (r.started_schema ?? null) === null && (r.resumed_at ?? null) === null
    && r.stopped_at === null && (r.ended ?? null) === null)
  if (old.length === 0) return new Set()
  const first = firstStampedSessionAt(db)
  if (first !== null) old = old.filter((r) => r.started_at < first)
  const keys = new Set(old.map((r) => summaryKey(r.session_id, r.agent_id)))
  if (first === null || old.length === 0) return keys
  const sessionsOf = (r: RawReg): readonly string[] => (continuesAcrossClear(r) ? chainOf(r.session_id) : [r.session_id])
  const sessions = [...new Set(old.flatMap(sessionsOf))]
  const seen = new Set<string>()
  try {
    for (const f of db.prepare(
      `SELECT DISTINCT session_key, json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes
        WHERE tree_id IN (SELECT tree_id FROM trees) AND session_key IN (${sessions.map(() => '?').join(', ')}) AND created_at >= ?
          AND json_extract(metadata_json, '$.source') = 'auto-capture' AND COALESCE(json_extract(metadata_json, '$.kind'), '') != ?`,
    ).all(...sessions, first, SUBAGENT_SUMMARY_KIND) as Array<{ session_key: string; agent: string | null }>) {
      if (f.agent !== null) seen.add(summaryKey(f.session_key, f.agent))
    }
  } catch { /* no rows to read */ }
  const staged = new Set<string>()
  try {
    for (const f of db.prepare('SELECT DISTINCT agent_id FROM staging WHERE agent_id IS NOT NULL AND timestamp >= ?').all(first) as Array<{ agent_id: string }>) staged.add(f.agent_id)
  } catch { /* no staging */ }
  for (const r of old) {
    if (staged.has(r.agent_id) || sessionsOf(r).some((s) => seen.has(summaryKey(s, r.agent_id)))) keys.delete(summaryKey(r.session_id, r.agent_id))
  }
  return keys
}

function evidenceOf(r: RawReg, summaryAt: number | null, fromBeforeBeta5 = false): EndingEvidence {
  return {
    fromBeforeBeta5,
    kind: r.kind ?? null, startedAt: r.started_at, resumedAt: r.resumed_at ?? null, stoppedAt: r.stopped_at,
    ended: r.ended ?? null, noticedAt: r.noticed_at ?? null, noticedBy: r.noticed_by ?? null, clientError: r.client_error ?? null, summaryAt,
  }
}

/** One lane of a run as a reader reads it: who, how it ended, its summary
 *  row, and what the client's run file shows of it. */
export interface LaneRead extends EndingReading {
  agent_id: string
  writer: string
  session_id: string
  started_at: number
  resumed_at: number | null
  summary: string | null
  /** What placed it in the run (D669), in a reader's words; a placement
   *  that rests on the client's run file is marked as extra detail. */
  placed_by: string
  placed_by_mark?: typeof EXTRA_DETAIL_MARK
  /** The client's run file, where found (D611): its key and label for this
   *  subagent, and the other subagents it gave the same key. */
  extra_detail?: { mark: typeof EXTRA_DETAIL_MARK; from: string; key: string; label: string | null; one_piece_of_work_with: string[] }
  /** D533: the prompt the subagent was given, at the start of its lane,
   *  as extra detail where the client's run record shows it; else the
   *  lane says it was not found. Nothing depends on it. */
  prompt: { mark: typeof EXTRA_DETAIL_MARK; from: string; text: string; cut?: string } | { found: false; says: typeof PROMPT_NOT_FOUND }
    | { found: true; says: typeof PROMPT_FOUND_NOTE }
  /** D572, D611: the label the client's run file gave this subagent,
   *  quoted (the client's words, extra detail: run_file's CLIENT_DETAIL_SAYS
   *  says so once for every lane), or "label unknown" where it cannot be read. */
  label?: string
  /** D572: the client's own status word for this subagent (its run
   *  record's `state`), quoted, or "unknown" where the record cannot be
   *  read. Nothing depends on it. */
  client_status?: string
  /** D527, D572: the saved workflow whose script started this subagent,
   *  where the client's run record groups it under one (its phase of kind
   *  `child`, the title quoted); INNER_WORKFLOW_NONE where the record
   *  groups it under the run's own script; "unknown" where the record
   *  cannot be read. Nothing depends on it. */
  inner_workflow?: string
  /** D651: where the subagent ran when that was not its session's
   *  directory (its start event's `cwd`, kept on its registration): a
   *  temporary worktree the client made for this run, or another
   *  directory. Its rows stay in its own lane; nothing depends on it. */
  ran_in?: { mark: typeof EXTRA_DETAIL_MARK; reads: string; cwd: string }
}

/** D651: what a lane reads as when its subagent ran in the temporary
 *  worktree the client made for its run (`<checkout>/.claude/worktrees/
 *  <run>-<n>`, the client's layout on 2.1.328), and when it ran in another
 *  directory than its session's. */
export const RAN_IN_TEMPORARY_WORKTREE = 'a temporary worktree of its own, which the client made for this run'
export const RAN_IN_OTHER_DIRECTORY = "a directory other than its session's"

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** D651: where a lane's subagent ran, beside its lane, where it was not
 *  its session's directory; nothing where it was, or where neither the
 *  client's layout nor the session's own directory tells. */
export function ranInOf(run: string, cwd: string | null, sessionCwd: string | null): Pick<LaneRead, 'ran_in'> {
  if (cwd === null || cwd === sessionCwd) return {}
  const temporary = basename(dirname(cwd)) === 'worktrees' && basename(dirname(dirname(cwd))) === '.claude'
    && new RegExp(`^${escapeRe(run)}-\\d+$`).test(basename(cwd))
  if (!temporary && sessionCwd === null) return {}
  return { ran_in: { mark: EXTRA_DETAIL_MARK, reads: temporary ? RAN_IN_TEMPORARY_WORKTREE : RAN_IN_OTHER_DIRECTORY, cwd } }
}

/** A piece of the client's own files given beside a run: its text quoted
 *  as the line beside the result quotes it, marked as the client's words
 *  and as extra detail, and the file it was read from. */
export interface ClientDetail { text: string; mark: typeof CLIENT_WORDS_MARK; detail: typeof EXTRA_DETAIL_MARK; from: string }
const clientDetail = (text: string, from: string): ClientDetail => ({ text: quoteClientText(text), mark: CLIENT_WORDS_MARK, detail: EXTRA_DETAIL_MARK, from })
/** What the run file part of a read says once of every lane's label,
 *  client_status and inner_workflow (kept short per lane: a run's read
 *  lists every lane within one reply's budget, D522). */
export const CLIENT_DETAIL_SAYS = "each lane's label, client_status and inner_workflow, where quoted, are the client's words from its run file and run record, extra detail nothing depends on; \"unknown\" (a label: \"label unknown\") where the file cannot be read"

/** D572: what a piece of enrichment reads as when it can no longer be read. */
export const ENRICHMENT_UNKNOWN = 'unknown'
/** D572: what a subagent's label reads as when it cannot be read (the
 *  line beside the result and the packet say the same). */
export const LABEL_UNKNOWN = 'label unknown'
/** D527: a subagent the client's run record groups under the run's own
 *  script, not under a saved workflow the script ran. */
export const INNER_WORKFLOW_NONE = "none: the run's own script started it"

export const PROMPT_NOT_FOUND = 'unknown: the prompt was not found'
/** D591: a prompt travels only in a whole export, behind its warning; the
 *  default form of a run's export says only that one was found. */
export const PROMPT_FOUND_NOTE = 'a prompt was found; export the run whole to read it'

/** The ending of one subagent, found along the /clear chain for a workflow
 *  lane (laneRegistrationOf) or in its own session. Null when no registration
 *  holds it. */
export function endingOf(db: RegistryHandle, sessionId: string, agentId: string): (EndingReading & { evidence: EndingEvidence }) | null {
  if (!hasRegistry(db)) return null
  const lane = laneRegistrationOf(db, sessionId, agentId)
  const s = lane?.sessionId ?? sessionId
  const r = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agentId) as RawReg | undefined
  if (!r) return null
  const ev = evidenceOf(r, newestSummaryAt(db, laneSessionsOf(db, r), agentId)?.at ?? null,
    beforeBeta5Of(db, [r], (x) => sessionsContinuing(db, x)).has(summaryKey(r.session_id, r.agent_id)))
  return { ...subagentOutcomeOf(ev), evidence: ev }
}

/** The sessions a lane's rows may sit in: its registration's session and,
 *  for a workflow lane, the sessions that continue it across a /clear,
 *  whose ids its later events carry (D489). */
function laneSessionsOf(db: RegistryHandle, r: RawReg): LaneSpan {
  return mergeLaneSpan(plainSpan(continuesAcrossClear(r) ? sessionsContinuing(db, r.session_id) : [r.session_id]), movedSessionsOf(db, r))
}

/** D904: the sessions a lane a fork's link moved was moved from, each with
 *  the sessions continuing it across a /clear: a late stop under the
 *  original's id writes the lane's summary there. Empty with no fork link,
 *  so a lane reads as before forks. */
function movedSessionsOf(db: RegistryHandle, r: Pick<RawReg, 'session_id' | 'agent_id'>): LaneSpan {
  let from: string[] = []
  try { from = movedFromOf(db, [r.session_id], r.agent_id) } catch { from = [] }
  // D1140: a lane taken back from a /branch (C F-5) reads the branch's
  // sessions too, where its rows of the branch's time are; D1141: only
  // those written before the take-back.
  const back = returnedFromOf(db, r.session_id, r.agent_id)
  return mergeLaneSpan(plainSpan(from.flatMap((f) => sessionsContinuing(db, f))), heldSpan(back))
}

/** A session and the sessions that continue it across a /clear, the
 *  session first, then breadth first, at most 64 (the links checkpoints.ts
 *  records). A session cleared, resumed and cleared again has two
 *  successors: both are walked, each with its own line (C F-4, D1050,
 *  amending D903's one successor): a reader looks up rows by an agent or
 *  task id, which a row of the other continuation never matches. */
export function sessionsContinuing(db: RegistryHandle, sessionId: string): string[] {
  const out = [sessionId]
  try {
    const later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ? ORDER BY key")
    for (let i = 0; i < out.length && out.length < 64; i++) {
      const cur = out[i]!
      for (const k of later.all(JSON.stringify(cur)) as Array<{ key: string }>) {
        const n = k.key.slice('session_chain:'.length)
        if (!out.includes(n) && out.length < 64) out.push(n)
      }
    }
  } catch { /* no links */ }
  return out
}

/** The agent ids of a workflow run's lanes. */
export function laneIdsOfRun(db: RegistryHandle, run: string): string[] {
  if (!hasRegistry(db) || !registryHasColumn(db, 'workflow_run')) return []
  return (db.prepare('SELECT agent_id FROM session_registry WHERE workflow_run = ?').all(run) as Array<{ agent_id: string }>).map((r) => r.agent_id)
}

/** A summary row's place in a read of them: its session and its agent. */
const summaryKey = (session: string, agent: string): string => `${session}\u0000${agent}`

/** The summary rows of a read, by summaryKey (newest wins). */
function foldSummaries(into: Map<string, { at: number; nodeId: string }>, found: ReadonlyArray<{ node_id: string; created_at: number; session_key: string; agent: string }>): void {
  for (const f of found) {
    const k = summaryKey(f.session_key, f.agent)
    if ((into.get(k)?.at ?? -Infinity) <= f.created_at) into.set(k, { at: f.created_at, nodeId: f.node_id })
  }
}

/** The SQL that reads summary rows: a cheap text test before the JSON read
 *  (metadata_json is always JSON.stringify's text, so the kind's value is
 *  spelled as written). Bind JSON.stringify(SUBAGENT_SUMMARY_KIND), then
 *  SUBAGENT_SUMMARY_KIND. */
const SUMMARY_ROW_SQL = `instr(metadata_json, ?) > 0 AND json_extract(metadata_json, '$.kind') = ?
            AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL`

/** Every /clear link of the store read once per reader (lazily, on first
 *  lookup; one scan of `store_config` however many lanes and sessions are
 *  asked), walked as sessionsContinuing walks them: a lane's sessions for
 *  the store-wide and the session-scoped (count line) reads, every
 *  successor of a session cleared, resumed and cleared again (C F-4,
 *  D1050), so the count line, the list and the run read agree. */
function chainReader(db: RegistryHandle): (sessionId: string) => string[] {
  let next: Map<string, string[]> | null = null
  const memo = new Map<string, string[]>()
  return (sessionId) => {
    const hit = memo.get(sessionId)
    if (hit) return hit
    if (next === null) {
      next = new Map<string, string[]>()
      try {
        for (const r of db.prepare("SELECT key, value FROM store_config WHERE key LIKE 'session_chain:%' ORDER BY key").all() as Array<{ key: string; value: string }>) {
          const list = next.get(r.value) ?? []
          list.push(r.key.slice('session_chain:'.length))
          next.set(r.value, list)
        }
      } catch { /* no links */ }
    }
    const out = [sessionId]
    for (let i = 0; i < out.length && out.length < 64; i++) {
      for (const n of next.get(JSON.stringify(out[i]!)) ?? []) if (!out.includes(n) && out.length < 64) out.push(n)
    }
    memo.set(sessionId, out)
    return out
  }
}

/** Lazy, memoized sessionsContinuing using one prepared statement, for
 *  session-scoped and single-run reads: every successor, breadth first,
 *  as sessionsContinuing and chainReader (C F-4, D1050). */
function continuingReader(db: RegistryHandle): (sessionId: string) => string[] {
  const memo = new Map<string, string[]>()
  return (sessionId) => {
    const hit = memo.get(sessionId)
    if (hit) return hit
    const out = sessionsContinuing(db, sessionId)
    memo.set(sessionId, out)
    return out
  }
}

/** Batched per-session moved-history reader for `newestSummariesOf`: reads
 *  fork links once per unique session (never per row) and returns `[]` in
 *  O(1) with no further queries when no session has moved lanes. */
function movedSessionsReader(
  db: RegistryHandle,
  rows: readonly Pick<RawReg, 'session_id' | 'agent_id'>[],
  chainOf: (s: string) => string[],
): (r: Pick<RawReg, 'session_id' | 'agent_id'>) => string[] {
  const links = forkLinksOf(db, rows.map((r) => r.session_id))
  let anyMoved = false
  for (const l of links.values()) if (movedNow(l) !== null) { anyMoved = true; break }
  if (!anyMoved) return () => []

  let cfgStmt: { get(...a: unknown[]): unknown } | null | undefined
  const getCfg = (k: string): string | undefined => {
    if (cfgStmt === undefined) {
      try { cfgStmt = db.prepare('SELECT value FROM store_config WHERE key = ?') } catch { cfgStmt = null }
    }
    return (cfgStmt?.get(k) as { value: string } | undefined)?.value
  }
  const linkOf = (s: string): ForkLink | null => {
    if (links.has(s)) return links.get(s)!
    const parsed = parseForkLink(getCfg(FORK_LINK_PREFIX + s))
    links.set(s, parsed)
    return parsed
  }
  const originLines = new Map<string, string[]>()
  const originLineOf = (origin: string): string[] => {
    let line = originLines.get(origin)
    if (line !== undefined) return line
    line = [origin]
    for (let i = 0; i < 64; i++) {
      const raw = getCfg(SESSION_LINK_PREFIX + line.at(-1)!)
      if (raw === undefined) break
      let prev: unknown = null
      try { prev = JSON.parse(raw) } catch { prev = null }
      if (typeof prev !== 'string' || line.includes(prev)) break
      line.push(prev)
    }
    originLines.set(origin, line)
    return line
  }
  const movedMap = new Map<string, Map<string, string[]> | null>()
  const movedByAgent = (s: string): Map<string, string[]> | null => {
    let byAgent = movedMap.get(s)
    if (byAgent !== undefined) return byAgent
    const m = movedNow(linkOf(s))
    if (m === null) { movedMap.set(s, null); return null }
    byAgent = new Map<string, string[]>()
    for (const l of m.lanes) {
      const list = byAgent.get(l.agent)
      if (list) list.push(l.from)
      else byAgent.set(l.agent, [l.from])
    }
    movedMap.set(s, byAgent)
    return byAgent
  }
  const memo = new Map<string, string[]>()
  return (r) => {
    const key = summaryKey(r.session_id, r.agent_id)
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const out: string[] = []
    const seen = new Set<string>([r.session_id])
    const queue = [r.session_id]
    for (let i = 0; i < queue.length && i < 64; i++) {
      const cur = queue[i]!
      const byAgent = movedByAgent(cur)
      const from = byAgent?.get(r.agent_id)
      if (!from || from.length === 0) continue
      const link = linkOf(cur)
      const originLine = link !== null && link.origin !== null ? originLineOf(link.origin) : []
      for (const f of from) {
        const at = originLine.indexOf(f)
        const between = at > 0 ? originLine.slice(0, at + 1).reverse() : [f]
        for (const b of between) if (!seen.has(b)) { seen.add(b); out.push(b); queue.push(b) }
      }
    }
    const expanded = out.flatMap((f) => chainOf(f))
    memo.set(key, expanded)
    return expanded
  }
}

/** The newest summary row each stopped registration's lane holds, keyed by
 *  `summaryKey(session_id, agent_id)`: one read of the summaries for every
 *  stopped lane given, by the sessions their rows sit in (a run of a thousand
 *  lanes is one or two sessions), never one scan or one fork lookup per lane;
 *  each lane takes the newest of its own sessions'. */
function newestSummariesOf(db: RegistryHandle, rows: readonly RawReg[], chainOf: (s: string) => string[]): Map<string, { at: number; nodeId: string }> {
  // Only a lane whose own stop came in its latest life can read "ended
  // with a summary", and only by a summary from that life on: the read is
  // of those lanes' sessions, from the earliest such life, by the session
  // index (idx_nodes_session_key: tree, session, moment), tree by tree.
  const stopped = rows.filter((r) => r.stopped_at !== null && r.stopped_at >= (r.resumed_at ?? r.started_at))
  if (stopped.length === 0) return new Map()
  const movedOf = movedSessionsReader(db, stopped, chainOf)
  const sessionsOf = (r: RawReg): string[] => {
    const base = continuesAcrossClear(r) ? chainOf(r.session_id) : [r.session_id]
    const moved = movedOf(r)
    return moved.length === 0 ? base : [...base, ...moved]
  }
  const bySession = new Map<string, { at: number; nodeId: string }>()
  const since = Math.min(...stopped.map((r) => r.resumed_at ?? r.started_at))
  const sessions = [...new Set(stopped.flatMap(sessionsOf))]
  let trees: number[] = []
  try { trees = (db.prepare('SELECT tree_id AS t FROM trees').all() as Array<{ t: number }>).map((t) => t.t) } catch { /* no journal */ }
  for (const tree of trees) {
    for (let i = 0; i < sessions.length; i += 500) {
      const chunk = sessions.slice(i, i + 500)
      try {
        foldSummaries(bySession, db.prepare(
          `SELECT node_id, created_at, session_key, json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes
            WHERE tree_id = ? AND session_key IN (${chunk.map(() => '?').join(', ')}) AND created_at >= ? AND ${SUMMARY_ROW_SQL} ORDER BY created_at, rowid`,
        ).all(tree, ...chunk, since, JSON.stringify(SUBAGENT_SUMMARY_KIND), SUBAGENT_SUMMARY_KIND) as Array<{ node_id: string; created_at: number; session_key: string; agent: string }>)
      } catch { /* no journal: no summaries */ }
    }
  }
  const out = new Map<string, { at: number; nodeId: string }>()
  for (const r of stopped) {
    const key = summaryKey(r.session_id, r.agent_id)
    for (const s of sessionsOf(r)) {
      const f = bySession.get(summaryKey(s, r.agent_id))
      if (f !== undefined && (out.get(key)?.at ?? -Infinity) <= f.at) out.set(key, f)
    }
  }
  return out
}

/** The registration columns a lane's reading reads (RawReg). */
const LANE_READ_COLUMNS: readonly string[] = [
  'session_id', 'agent_id', 'agent_type', 'kind', 'started_at', 'stopped_at', 'ended', 'noticed_at', 'noticed_by', 'client_error', 'resumed_at', 'workflow_run', 'workflow_wait', 'carried_by', 'started_schema',
]

/** The columns `session_registry` carries, read once (empty when the table
 *  does not exist). Replaces repeated `PRAGMA table_info` calls. */
function registryColumns(db: RegistryHandle): Set<string> {
  try {
    return new Set((db.prepare('PRAGMA table_info(session_registry)').all() as Array<{ name: string }>).map((c) => c.name))
  } catch {
    return new Set()
  }
}

/** Whether the store's registry holds any subagent lane at all (never a
 *  worker's, never a session's own agent): one row read at most. */
export function hasSubagentLane(db: RegistryHandle): boolean {
  const tableCols = registryColumns(db)
  if (tableCols.size === 0) return false
  const notWorker = tableCols.has('kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
  return db.prepare(`SELECT 1 FROM session_registry WHERE agent_id != ''${notWorker} LIMIT 1`).get() !== undefined
}

/** One subagent lane of the store as the count line and the list of lanes
 *  with no summary read it (D556): who, of which type and run, when it
 *  started and was settled, and its outcome, the same reading a run's lanes
 *  get (lanesOfRun), from the same evidence. */
export interface StoreLane {
  agent_id: string
  agent_type: string | null
  session_id: string
  /** The sessions its rows may sit in (its own, and for a workflow lane
   *  those that continue it across a /clear). */
  sessions: readonly string[]
  /** D1141: each session of a /branch that held the lane before it was
   *  taken back (fork-owner.ts withReturnedHistory), with the take-back's
   *  moment: the lane's rows there are those written before it. */
  before?: Readonly<Record<string, number>>
  run: string | null
  started_at: number
  resumed_at: number | null
  outcome: SubagentOutcome
  settled_at: number | null
}

/** The key of a lane in its list's row counts (flat-store.ts
 *  laneRowCounts, search-aside.ts laneList): its registration's session
 *  and its agent id, so two lanes of one agent id in one list (a branch's
 *  own lane beside the original's, D1141's fence) each read their own
 *  count (gate D-forks-5). */
export function laneRowKey(l: Pick<StoreLane, 'session_id' | 'agent_id'>): string {
  return `${l.session_id}\u0000${l.agent_id}`
}

function toStoreLanes(db: RegistryHandle, rows: readonly RawReg[], chainOf: (s: string) => string[]): StoreLane[] {
  if (rows.length === 0) return []
  const newest = newestSummariesOf(db, rows, chainOf)
  const old = beforeBeta5Of(db, rows, chainOf)
  return rows.map((r) => {
    const reading = subagentOutcomeOf(evidenceOf(r, newest.get(summaryKey(r.session_id, r.agent_id))?.at ?? null, old.has(summaryKey(r.session_id, r.agent_id))))
    const sessions = continuesAcrossClear(r) ? chainOf(r.session_id) : [r.session_id]
    return {
      agent_id: r.agent_id, agent_type: r.agent_type, session_id: r.session_id, sessions, run: r.workflow_run ?? null,
      started_at: r.started_at, resumed_at: r.resumed_at ?? null, outcome: reading.outcome, settled_at: reading.settledAt,
    }
  })
}

/**
 * Every subagent lane the store's registry holds, workflow and Agent-tool
 * alike (never a ticket-door worker, never a session's own agent), each
 * with the outcome lanesOfRun reads (subagentOutcomeOf over the same
 * evidence), oldest start first. Two reads whatever the size: the
 * registrations, and the summaries of the sessions they sit in.
 */
export function subagentLanesOfStore(db: RegistryHandle): StoreLane[] {
  const tableCols = registryColumns(db)
  if (tableCols.size === 0) return []
  const notWorker = tableCols.has('kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
  // The columns the reading needs and no more (a registration also holds
  // a subagent's reply, which this read never needs).
  const cols = LANE_READ_COLUMNS.filter((c) => c === 'session_id' || c === 'agent_id' || c === 'started_at' || tableCols.has(c))
  const rows = db.prepare(`SELECT ${cols.join(', ')} FROM session_registry WHERE agent_id != ''${notWorker} ORDER BY started_at, agent_id`).all() as unknown as RawReg[]
  return toStoreLanes(db, rows, chainReader(db))
}

/**
 * The subagent lanes registered in `bounds`'s sessions (a session's `/clear`
 * chain and, through a fork that took its origin's work, the earlier
 * conversation's lanes that started before that fork started), oldest start
 * first. Queries only those sessions from `session_registry` and reads
 * summaries only for the surviving lanes, never touching unrelated sessions.
 */
export function subagentLanesOfSessions(db: RegistryHandle, bounds: ReadonlyMap<string, number>): StoreLane[] {
  if (bounds.size === 0) return []
  const tableCols = registryColumns(db)
  if (tableCols.size === 0) return []
  const notWorker = tableCols.has('kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
  const cols = LANE_READ_COLUMNS.filter((c) => c === 'session_id' || c === 'agent_id' || c === 'started_at' || tableCols.has(c))
  const sessionIds = [...bounds.keys()]
  const raw = db.prepare(
    `SELECT ${cols.join(', ')} FROM session_registry WHERE session_id IN (${sessionIds.map(() => '?').join(', ')}) AND agent_id != ''${notWorker} ORDER BY started_at, agent_id`,
  ).all(...sessionIds) as unknown as RawReg[]
  const rows = raw.filter((r) => {
    const b = bounds.get(r.session_id)
    return b !== undefined && (b === Infinity || r.started_at < b)
  })
  return toStoreLanes(db, rows, chainReader(db))
}

/** Every lane of a workflow run, oldest start first, as a reader reads it
 *  (D494/D635, D536, D611). `runFile` is the client's run file read as a
 *  file (readRunFile), or null where none was found. */
export function lanesOfRun(db: RegistryHandle, run: string, runFile: RunFileAttempts | null = null): LaneRead[] {
  if (!hasRegistry(db) || !registryHasColumn(db, 'workflow_run')) return []
  const rows = db.prepare('SELECT * FROM session_registry WHERE workflow_run = ? ORDER BY started_at, agent_id').all(run) as Array<RawReg & { cwd?: string | null }>
  const chainOf = continuingReader(db)
  const newest = newestSummariesOf(db, rows, chainOf)
  const old = beforeBeta5Of(db, rows, chainOf)
  // D651: each lane's session's own directory, read once per session.
  const sessionCwds = new Map<string, string | null>()
  const sessionCwdOf = (session: string): string | null => {
    if (!sessionCwds.has(session)) {
      const own = db.prepare("SELECT cwd FROM session_registry WHERE session_id = ? AND agent_id = ''").get(session) as { cwd?: string | null } | undefined
      sessionCwds.set(session, own?.cwd ?? null)
    }
    return sessionCwds.get(session)!
  }
  return rows.map((r) => {
    const summary = newest.get(summaryKey(r.session_id, r.agent_id)) ?? null
    const reading = subagentOutcomeOf(evidenceOf(r, summary?.at ?? null, old.has(summaryKey(r.session_id, r.agent_id))))
    const life = r.resumed_at ?? r.started_at
    const read: LaneRead = {
      agent_id: r.agent_id, writer: agentStampOf(db, r.session_id, r.agent_type, r.agent_id).writer, session_id: r.session_id,
      started_at: r.started_at, resumed_at: r.resumed_at ?? null, ...reading,
      summary: summary !== null && summary.at >= life && reading.outcome === OUTCOME_WITH_SUMMARY ? summary.nodeId : null,
      placed_by: r.workflow_placed_by != null && Object.hasOwn(PLACED_BY_WORDS, r.workflow_placed_by)
        ? PLACED_BY_WORDS[r.workflow_placed_by as keyof typeof PLACED_BY_WORDS] : PLACED_BY_WORDS.start,
      ...(r.workflow_placed_by === 'run-file' ? { placed_by_mark: EXTRA_DETAIL_MARK } : {}),
      prompt: ((p) => p !== undefined
        ? {
          mark: EXTRA_DETAIL_MARK, from: RUN_RECORD_SOURCE, text: p.text,
          // Cut at the limit the remarks use, and said.
          ...(p.text.length < p.chars ? { cut: `the prompt was cut at ${REMARKS_MAX_CHARS} characters; ${p.chars - p.text.length} characters left out` } : {}),
        }
        : { found: false as const, says: PROMPT_NOT_FOUND })(runFile?.prompts.get(r.agent_id)),
      ...clientDetailOfLane(runFile, r.agent_id),
      ...ranInOf(run, r.cwd ?? null, sessionCwdOf(r.session_id)),
    }
    // D611: the read says what the file shows only where it shows two
    // attempts are one piece of work (a key more than one agent shares);
    // of a key no other agent has, it says nothing.
    const attempt = runFile?.byAgent.get(r.agent_id)
    if (runFile && attempt && (runFile.byKey.get(attempt.key)?.length ?? 0) > 1) {
      read.extra_detail = {
        mark: EXTRA_DETAIL_MARK, from: RUN_FILE_SOURCE, key: attempt.key, label: attempt.label,
        one_piece_of_work_with: (runFile.byKey.get(attempt.key) ?? []).filter((a) => a !== r.agent_id),
      }
    }
    return read
  })
}

/** D572, D527: what the client's run file and run record show of one
 *  subagent, each piece given where it can be read and "unknown" (its
 *  label "label unknown") where it cannot: the file not found, the record
 *  absent or not of the client's shape, or the subagent not in it. */
function clientDetailOfLane(runFile: RunFileAttempts | null, agentId: string): Pick<LaneRead, 'label' | 'client_status' | 'inner_workflow'> {
  const label = runFile?.byAgent.get(agentId)?.label ?? null
  const rec = runFile?.record?.agents.get(agentId)
  return {
    label: label !== null ? quoteClientText(label) : LABEL_UNKNOWN,
    client_status: rec?.state != null ? quoteClientText(rec.state) : ENRICHMENT_UNKNOWN,
    inner_workflow: rec === undefined ? ENRICHMENT_UNKNOWN : rec.inner !== null ? quoteClientText(rec.inner) : INNER_WORKFLOW_NONE,
  }
}

/** D572, D527: what the client's run record shows of the whole run, for
 *  the run file's part of a lane read: the client's own status word for
 *  the run, and which subagents each saved workflow the script ran
 *  started; each "unknown" where the record cannot be read. */
export function clientDetailOfRun(runFile: RunFileAttempts | null, laneIds: readonly string[]): {
  client_status: ClientDetail | typeof ENRICHMENT_UNKNOWN
  inner_workflows: Array<{ workflow: ClientDetail; started: string[] }> | typeof ENRICHMENT_UNKNOWN
  lanes_say: typeof CLIENT_DETAIL_SAYS
} {
  const rec = runFile?.record ?? null
  if (rec === null) return { client_status: ENRICHMENT_UNKNOWN, inner_workflows: ENRICHMENT_UNKNOWN, lanes_say: CLIENT_DETAIL_SAYS }
  const lanes = new Set(laneIds)
  return {
    lanes_say: CLIENT_DETAIL_SAYS,
    client_status: rec.status !== null ? clientDetail(rec.status, RUN_RECORD_SOURCE) : ENRICHMENT_UNKNOWN,
    inner_workflows: rec.inner.map((g) => ({ workflow: clientDetail(g.title, RUN_RECORD_SOURCE), started: g.agents.filter((a) => lanes.has(a)) })),
  }
}

// ── Writes (evidence only) ─────────────────────────────────────────

/** The reply column cleared with a settlement: once a subagent is settled
 *  without a stop, nothing will ever read its held reply (R8), but for a
 *  settling a later list may undo, which keeps it (D914). */
const releaseClause = (db: RegistryHandle): string => (hasEndingColumns(db) ? ', reply = NULL, reply_at = NULL' : '')

/** Settle one subagent whose end something other than its stop event
 *  showed (D547, D607): only one whose stop event never came, and only for
 *  an event of its latest life (a failure received before it was started
 *  again ends nothing). Never an exit time, never a reason the client did
 *  not state. Returns whether it was settled.
 *
 *  The client's failure event (`failure`) is the stronger evidence: it
 *  settles a subagent another noticer settled first too, putting itself
 *  and the client's stated error in their place, so a later undo of the
 *  other noticer's settlement (unsettleLanesOfRun) never brings back a
 *  subagent the client said had failed, and the client's words are never
 *  lost. Any other noticer settles only a live one. */
export function settleSubagent(db: RegistryHandle, ref: { sessionId: string; agentId: string }, o: { at: number; by: string; clientError?: string | null; failure?: boolean }): boolean {
  if (!hasRegistry(db) || !hasLegEnded(db)) return false
  const lane = laneRegistrationOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? ref.sessionId
  const ending = hasEndingColumns(db)
  const which = o.failure === true
    ? `(ended IS NULL OR (ended = '${ENDED_NO_STOP}' AND COALESCE(noticed_by, '') != ?))`
    : 'ended IS NULL'
  const r = db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?${ending ? ', client_error = ?' : ''}${releaseClause(db)}
      WHERE session_id = ? AND agent_id = ? AND agent_id != '' AND stopped_at IS NULL AND ${which}
        AND COALESCE(kind, '') != 'worker' AND ${ending ? 'COALESCE(resumed_at, started_at)' : 'started_at'} <= ?`,
  ).run(ENDED_NO_STOP, o.at, o.by, ...(ending ? [o.clientError ?? null] : []), s, ref.agentId, ...(o.failure === true ? [NOTICED_BY_FAILURE_EVENT] : []), o.at) as { changes?: number }
  return (r.changes ?? 0) > 0
}

/** Settle every lane of a workflow run still live when the run's result
 *  arrives or the client stops listing it (D494/D635, D495, D523/D611):
 *  turn-limited, stalled and never-stopped subagents alike, at that moment
 *  and by that event. Returns how many. A relaunch settles the earlier
 *  launch's lanes before either can (settleLanesOfEarlierLaunch, D616). */
export function settleLiveLanesOfRun(db: RegistryHandle, run: string, o: { at: number; by: string; keepReply?: boolean }): number {
  if (!hasRegistry(db) || !hasLegEnded(db) || !registryHasColumn(db, 'workflow_run')) return 0
  // D914: a settling a later list may undo (the client's list no longer
  // naming the run, workflow-runs.ts noteListedTasks) keeps the reply a
  // lane holds, so the agent live again, or its late stop, still has it.
  const r = db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?${o.keepReply === true ? '' : releaseClause(db)}
      WHERE workflow_run = ? AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL AND ${hasEndingColumns(db) ? 'COALESCE(resumed_at, started_at)' : 'started_at'} <= ?`,
  ).run(ENDED_NO_STOP, o.at, o.by, run, o.at) as { changes?: number }
  return r.changes ?? 0
}

/** D616, ratified by D625: at a relaunch (the run's id under a new task
 *  id), the earlier launch's subagents that had not ended are settled as
 *  ended without a stop event, at the relaunch's moment and by it: the
 *  client refuses a relaunch until they have exited. Only the run's own
 *  lanes in the relaunching session's /clear chain (`sessions`), and only
 *  those started (or resumed) before the relaunch's moment: a lane of the
 *  new launch starts after its launch, a lane of another run or session is
 *  never touched. The reply a lane holds is kept, as a list's settling
 *  keeps it, and released at the run's result (D914). Returns how many. */
export function settleLanesOfEarlierLaunch(db: RegistryHandle, run: string, o: { at: number; sessions: readonly string[] }): number {
  if (o.sessions.length === 0 || !hasRegistry(db) || !hasLegEnded(db) || !registryHasColumn(db, 'workflow_run')) return 0
  const r = db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?
      WHERE workflow_run = ? AND session_id IN (${o.sessions.map(() => '?').join(', ')}) AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL
        AND ${hasEndingColumns(db) ? 'COALESCE(resumed_at, started_at)' : 'started_at'} < ?`,
  ).run(ENDED_NO_STOP, o.at, NOTICED_BY_RELAUNCH, run, ...o.sessions, o.at) as { changes?: number }
  return r.changes ?? 0
}

/** Release the replies the lanes of a run still hold once nothing can
 *  undo their settling (D914): the run's result has arrived, so no list
 *  names it again, and a lane settled without its stop by a list keeps no
 *  reply past it (D703). Returns how many. */
export function releaseSettledRepliesOfRun(db: RegistryHandle, run: string): number {
  if (!hasRegistry(db) || !hasEndingColumns(db) || !registryHasColumn(db, 'workflow_run')) return 0
  const r = db.prepare(
    `UPDATE session_registry SET reply = NULL, reply_at = NULL
      WHERE workflow_run = ? AND agent_id != '' AND reply IS NOT NULL AND stopped_at IS NULL AND ended IS NOT NULL`,
  ).run(run) as { changes?: number }
  return r.changes ?? 0
}

/** Undo a settlement a later event showed wrong (a launch the client's list
 *  named again, workflow-runs.ts noteListedTasks): the run's lanes settled
 *  by exactly that noticer at exactly that moment are live again. One the
 *  client's failure event settled meanwhile names another noticer and is
 *  left as it is. With `resultSince` (the launch named again is the run's
 *  newest, D524), those an earlier launch's result settled since that
 *  moment are live again too (D914, D615): the result settled them only
 *  because the launch named again was not live then, and that launch has no
 *  result of its own (flat-store.ts closeWorkflowRun keeps their replies). */
export function unsettleLanesOfRun(db: RegistryHandle, run: string, o: { at: number; by: string; resultSince?: boolean }): number {
  if (!hasRegistry(db) || !hasLegEnded(db) || !registryHasColumn(db, 'workflow_run')) return 0
  const since = o.resultSince === true ? ' OR (noticed_by = ? AND noticed_at >= ?)' : ''
  const r = db.prepare(
    `UPDATE session_registry SET ended = NULL, noticed_at = NULL, noticed_by = NULL
      WHERE workflow_run = ? AND ended = ? AND stopped_at IS NULL
        AND ((noticed_at = ? AND noticed_by = ?)${since})`,
  ).run(run, ENDED_NO_STOP, o.at, o.by, ...(o.resultSince === true ? [NOTICED_BY_WORKFLOW_RESULT, o.at] : [])) as { changes?: number }
  return r.changes ?? 0
}

/** The tools whose call is a subagent's reply to its caller, with where
 *  the reply sits in the call's input: a structured reply is the input
 *  whole, as the script receives it (D492); the hand-back tool's is its
 *  message (D371). */
export const REPLY_TOOLS: Readonly<Record<string, (input: unknown) => string | null>> = {
  StructuredOutput: (input) => (input !== null && typeof input === 'object' && !Array.isArray(input) ? JSON.stringify(input) : null),
  SubagentHandback: (input) => {
    const m = input !== null && typeof input === 'object' ? (input as Record<string, unknown>)['message'] : null
    return typeof m === 'string' && m.trim() !== '' ? m : null
  },
}

/** A reply as held: the tool, its text, and where it was cut to the hold's
 *  cap (`cut`: each cut field with its full length, as a held event's;
 *  null when whole). */
export interface HeldReply { tool: string; text: string; cut: Record<string, number> | null }

/** The cap a held reply is cut at (R8): the store's per-row cap, the one
 *  the summary row it becomes is held to anyway. */
export const REPLY_HOLD_CAP = STORE_SAFETY_CAP

/** The reply a subagent's own successful tool call carried, or null for
 *  any other call; cut to `cap` where longer, by the held events' rule: a
 *  structured reply stays valid JSON (its longest string fields cut to the
 *  longest prefix that fits, json-cut.ts), the hand-back's message is cut
 *  to its longest fitting prefix, and the cut is named. */
export function replyOfCall(toolName: unknown, input: unknown, cap: number = REPLY_HOLD_CAP): HeldReply | null {
  if (typeof toolName !== 'string' || !Object.hasOwn(REPLY_TOOLS, toolName)) return null
  const text = REPLY_TOOLS[toolName]!(input)
  if (text === null) return null
  if (text.length <= cap) return { tool: toolName, text, cut: null }
  if (toolName === 'StructuredOutput') {
    const fitted = heldEventContent(input as Record<string, unknown>, cap)
    return { tool: toolName, text: fitted.payload, cut: fitted.cut !== null ? JSON.parse(fitted.cut) as Record<string, number> : null }
  }
  return { tool: toolName, text: prefixWithin(text, cap), cut: { message: text.length } }
}

/** The mark a cut reply carries where it is read as text (D655). */
export function replyCutMark(cut: Record<string, number>, cap: number = REPLY_HOLD_CAP): string {
  return `[the reply was cut at the store's ${cap}-character cap: ${Object.entries(cut).map(([k, n]) => `${k === '*' ? 'the whole reply' : k} held ${n} characters`).join(', ')}]`
}

/** The client's hand-back tool (REPLY_TOOLS' key; hooks/stop.ts HANDBACK_TOOL). */
const HANDBACK_TOOL_NAME = 'SubagentHandback'

/** Hold a subagent's reply on its registration until its stop reads it
 *  (D492, D493): a holding place, not a second copy. Its newest replaces an
 *  earlier one; it is released once the stop has written the summary row
 *  or the subagent is settled without one (releaseReply, the settles; a
 *  list's settling, which a later list may undo, keeps it until the run's
 *  result, D914), so it is bounded by one reply per subagent, each at most
 *  the cap.
 *
 *  D1360: a hand-back made AFTER the subagent's own stop is held too, for a
 *  subagent of no workflow (the Agent tool's): Claude Code 2.1.332 sends a
 *  subagent that stopped without handing back its report back to do so
 *  (its transcript: "[handback-send-enforce] Your report has not been
 *  delivered"), so its first stop's message is its closing text and the
 *  hand-back after it, then a second stop, is its report; that second stop
 *  reads the reply held here (subagent-stop.ts). A workflow's lane and a
 *  subagent settled without a stop still refuse a reply after their end
 *  (T5): nothing would read it.
 *
 *  D1765 (D1583's deferral ended): a briefed leg the client sends back so
 *  (Claude Code 2.1.335, sentback-leg-plain) has its hand-back held too: a
 *  leg whose `ended` its own first stop set (`retired`, by the stop door,
 *  noticed by nothing; never a run's close or a session's settle, which
 *  write `no-stop` with who noticed it), of no workflow, holding no reply
 *  (the stop released it). Its second stop reads it (subagent-stop.ts).
 *  Across a /clear between the two stops the hand-back comes under the new
 *  session's id: the stopped registration is found along the /clear chain
 *  (stoppedRegistrationAlongChain), read only for the hand-back tool and
 *  only where no registration is the lane's. */
export function recordReply(db: RegistryHandle, ref: { sessionId: string; agentId: string }, reply: HeldReply, at: number): boolean {
  // One read of the registry's columns (R-3, property 3): the ending
  // columns' check and the after-stop clause's read the same answer, so a
  // hand-back's PostToolUse reads the table's columns once, as before D1360.
  if (!hasRegistry(db)) return false
  const tableCols = registryColumns(db)
  if (!tableCols.has('resumed_at')) return false
  const handback = reply.tool === HANDBACK_TOOL_NAME
  const lane = laneRegistrationOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? (handback ? stoppedRegistrationAlongChain(db, ref.sessionId, ref.agentId) : null) ?? ref.sessionId
  const cols = handback ? tableCols : null
  const ofNoWorkflow = cols !== null && cols.has('workflow_run') && cols.has('workflow_wait')
    ? 'workflow_run IS NULL AND COALESCE(workflow_wait, 0) = 0' : null
  const afterStop = ofNoWorkflow !== null
    ? ` OR (stopped_at <= ? AND ${ofNoWorkflow}${cols!.has('kind') ? " AND COALESCE(kind, '') != 'worker'" : ''})`
    : ''
  // D1765: the leg its own first stop retired, its reply released there.
  const legAfterStop = ofNoWorkflow !== null && cols!.has('kind') && cols!.has('noticed_at')
    ? ` OR (ended = 'retired' AND kind = 'subagent' AND noticed_at IS NULL AND reply IS NULL AND stopped_at <= ? AND ${ofNoWorkflow})`
    : ''
  const r = db.prepare(`UPDATE session_registry SET reply = ?, reply_at = ? WHERE session_id = ? AND agent_id = ? AND agent_id != ''
      AND ((ended IS NULL AND (stopped_at IS NULL${afterStop}))${legAfterStop})`)
    .run(JSON.stringify({ tool: reply.tool, text: reply.text, cut: reply.cut }), at, s, ref.agentId, ...(afterStop !== '' ? [at] : []), ...(legAfterStop !== '' ? [at] : [])) as { changes?: number }
  return (r.changes ?? 0) > 0
}

/** The session of the registration a hand-back made after its subagent's
 *  stop acts on, at that subagent's stop after it (endAfterHandback,
 *  releaseReply): the lane's (laneRegistrationOf), else, across a /clear,
 *  the stopped registration along the chain (D1765), else the event's own. */
function handbackRegistrationOf(db: RegistryHandle, sessionId: string, agentId: string): string {
  return laneRegistrationOf(db, sessionId, agentId)?.sessionId ?? stoppedRegistrationAlongChain(db, sessionId, agentId) ?? sessionId
}

/** Whether a registration's `ended` is that of a leg its own stop retired
 *  (D1765): `retired`, a subagent's, noticed by nothing. */
const retiredByOwnStop = (r: { ended: string | null; kind?: string | null; noticed_at?: number | null }): boolean =>
  r.ended === 'retired' && r.kind === 'subagent' && (r.noticed_at ?? null) === null

/**
 * D1360: the stop of a subagent of no workflow that comes after a hand-back
 * it made after its own earlier stop (subagent-stop.ts, the reply held by
 * recordReply): the hand-back is its summary and this stop its end. Run on
 * the stop's connection after the hand-back's summary row is staged:
 *  - the summary row its earlier stop wrote from its closing text (staged,
 *    or drained into the store) becomes a row of its history: it keeps its
 *    text, writer and moment, and loses the summary's kind, so the lane holds
 *    one summary row, the hand-back's;
 *  - its registration's stop moves from the earlier stop to this one, in
 *    its one registration, so it ended once, after its hand-back;
 *  - the held reply is released.
 * `sessions` are the sessions the earlier stop's row may sit under (the
 * stop's own and the lane's). Returns how many rows were made history.
 */
export function endAfterHandback(
  db: RegistryHandle, ref: { sessionId: string; agentId: string }, o: { earlierStop: number; at: number; sessions: readonly string[]; keepSummary?: boolean; summariesUpTo?: number },
): number {
  if (!hasRegistry(db) || !hasEndingColumns(db)) return 0
  // D1765: across a /clear between its two stops, its registration is the
  // stopped one along the chain.
  const s = handbackRegistrationOf(db, ref.sessionId, ref.agentId)
  const life = db.prepare('SELECT COALESCE(resumed_at, started_at) AS life FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, ref.agentId) as { life: number } | undefined
  if (life === undefined) return 0
  const sessions = [...new Set(o.sessions)]
  const marks = sessions.map(() => '?').join(', ')
  let made = 0
  // D1362: the hand-back said what its first stop said (the store's own
  // identity of text, contentFingerprint): that row already holds the
  // hand-back's words and stays the summary; nothing was staged beside it.
  // The rows made history are the summaries written up to the hand-back
  // (replyAtStopOf's summariesUpTo; the earlier stop where none is given).
  if (o.keepSummary !== true) made = demoteEarlierSummary(db, ref.agentId, { sessions, marks, life: life.life, earlierStop: o.summariesUpTo ?? o.earlierStop, at: o.at })
  // D1765 (W9): a leg its own first stop retired keeps that stop as its
  // end (`ended` set, so this moves nothing): a leg a reader has seen
  // ended never reads live again, and it ended once.
  db.prepare("UPDATE session_registry SET stopped_at = ? WHERE session_id = ? AND agent_id = ? AND agent_id != '' AND stopped_at = ? AND ended IS NULL")
    .run(o.at, s, ref.agentId, o.earlierStop)
  releaseReply(db, { sessionId: s, agentId: ref.agentId })
  return made
}

/** endAfterHandback's demotion: the earlier stop's summary row, staged or
 *  drained, keeps its text, writer and moment and loses the summary's kind. */
function demoteEarlierSummary(
  db: RegistryHandle, agentId: string, o: { sessions: string[]; marks: string; life: number; earlierStop: number; at: number },
): number {
  const { sessions, marks } = o
  let made = 0
  try {
    const staged = db.prepare(
      `UPDATE staging SET kind = NULL WHERE session_id IN (${marks}) AND agent_id = ? AND kind = ? AND processed = 0 AND timestamp >= ? AND timestamp <= ?`,
    ).run(...sessions, agentId, SUBAGENT_SUMMARY_KIND, o.life, o.earlierStop) as { changes?: number }
    made += staged.changes ?? 0
  } catch { /* a staging table with no kind column holds no summary row */ }
  const kept = db.prepare(
    `UPDATE nodes SET metadata_json = json_remove(metadata_json, '$.kind'), updated_at = ?
      WHERE session_key IN (${marks}) AND json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = ?
        AND created_at >= ? AND created_at <= ?`,
  ).run(o.at, ...sessions, agentId, SUBAGENT_SUMMARY_KIND, o.life, o.earlierStop) as { changes?: number }
  made += kept.changes ?? 0
  return made
}

/**
 * D1362: the texts of the summary rows a subagent's earlier stop left in
 * its latest life, staged or drained, read only at the stop after a
 * hand-back it made after that stop (subagent-stop.ts). Where the hand-back's text is one of them, the
 * drain's lane dedup would fold the hand-back's summary into that row; the
 * stop then keeps that row as the summary (endAfterHandback keepSummary).
 * The stop compares them as the dedup does (contentFingerprint, imported
 * there so an ordinary stop loads no more modules).
 * The caller hands in what it already read (B-2, property 3): the start of
 * the latest life (replyAtStopOf) and the sessions the rows may sit under
 * (the lane's, read once for this stop and its retire), so this costs the
 * two statements below and no more.
 */
export function earlierSummaryTextsOf(
  db: RegistryHandle, agentId: string, o: { life: number; earlierStop: number; sessions: readonly string[] },
): string[] {
  const out: string[] = []
  const sessions = [...new Set(o.sessions)]
  const marks = sessions.map(() => '?').join(', ')
  try {
    for (const r of db.prepare(
      `SELECT content FROM staging WHERE session_id IN (${marks}) AND agent_id = ? AND kind = ? AND processed = 0 AND timestamp >= ? AND timestamp <= ?`,
    ).all(...sessions, agentId, SUBAGENT_SUMMARY_KIND, o.life, o.earlierStop) as Array<{ content: string }>) out.push(r.content)
  } catch { /* a staging table with no kind column holds no summary row */ }
  for (const r of db.prepare(
    `SELECT content FROM nodes WHERE session_key IN (${marks}) AND json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = ?
      AND created_at >= ? AND created_at <= ?`,
  ).all(...sessions, agentId, SUBAGENT_SUMMARY_KIND, o.life, o.earlierStop) as Array<{ content: string }>) out.push(r.content)
  return out
}

/** Release a subagent's held reply: its stop wrote what it holds into the
 *  summary row (or found nothing to write). */
export function releaseReply(db: RegistryHandle, ref: { sessionId: string; agentId: string }): void {
  if (!hasRegistry(db) || !hasEndingColumns(db)) return
  const lane = laneRegistrationOf(db, ref.sessionId, ref.agentId)
  db.prepare('UPDATE session_registry SET reply = NULL, reply_at = NULL WHERE session_id = ? AND agent_id = ? AND agent_id != \'\'')
    .run(lane?.sessionId ?? ref.sessionId, ref.agentId)
}

/** The reply a subagent handed back in its latest life, or null: one held
 *  from before it was started again is an earlier ending's. */
export function replyOf(db: RegistryHandle, ref: { sessionId: string; agentId: string }): HeldReply | null {
  return replyAtStopOf(db, ref).reply
}

/** The reply a subagent handed back in its latest life (replyOf), and,
 *  where it is a hand-back made after the subagent's own stop (D1360,
 *  recordReply), that earlier stop's moment and the start of its latest
 *  life (D1362's read, earlierSummaryTextsOf); read in one statement. */
export function replyAtStopOf(db: RegistryHandle, ref: { sessionId: string; agentId: string }, registeredAt?: string): { reply: HeldReply | null; stopBeforeHandback: number | null; summariesUpTo: number | null; life: number | null } {
  const none = { reply: null, stopBeforeHandback: null, summariesUpTo: null, life: null }
  if (!hasRegistry(db) || !hasEndingColumns(db)) return none
  // The stop's guard read hands in the session it found the registration at
  // (subagent-stop.ts atStopOn, along the /clear chain for a stopped one,
  // D1765); any other caller reads the lane's.
  const s = registeredAt ?? laneRegistrationOf(db, ref.sessionId, ref.agentId)?.sessionId ?? ref.sessionId
  // `kind` and `noticed_at` (migration 031) come before the ending columns.
  const r = db.prepare('SELECT reply, reply_at, started_at, resumed_at, stopped_at, ended, kind, noticed_at FROM session_registry WHERE session_id = ? AND agent_id = ?')
    .get(s, ref.agentId) as { reply: string | null; reply_at: number | null; started_at: number; resumed_at: number | null; stopped_at: number | null; ended: string | null; kind: string | null; noticed_at: number | null } | undefined
  if (!r || r.reply === null || r.reply_at === null || r.reply_at < (r.resumed_at ?? r.started_at)) return none
  try {
    const v = JSON.parse(r.reply) as { tool?: unknown; text?: unknown; cut?: unknown }
    if (typeof v.tool !== 'string' || typeof v.text !== 'string') return none
    const reply = { tool: v.tool, text: v.text, cut: v.cut !== null && typeof v.cut === 'object' ? v.cut as Record<string, number> : null }
    // D1360, and D1765 for a leg its own first stop retired (recordReply
    // held its hand-back after that stop).
    const after = v.tool === HANDBACK_TOOL_NAME && r.stopped_at !== null && (r.ended === null || retiredByOwnStop(r)) && r.reply_at >= r.stopped_at ? r.stopped_at : null
    // D1765, the review's N1: a leg keeps its first stop as its end (W9),
    // so where it hands back again after its second stop (no resume
    // between), the summary row that second stop wrote lies after
    // `stopped_at`. The summaries this stop reads and makes history are
    // those written up to the hand-back it holds, not up to the first stop:
    // else that row would stay a summary beside the new one. A plain
    // subagent's stop moves `stopped_at` (D1360), so its bound stays it.
    const summariesUpTo = after === null ? null : r.ended === null ? after : r.reply_at
    return { reply, stopBeforeHandback: after, summariesUpTo, life: r.resumed_at ?? r.started_at }
  } catch { return none }
}

/**
 * A subagent's start (SubagentStart): registered as before when no
 * registration holds its id; when one does (in its session, or for a
 * workflow lane along the /clear chain) and it had ended, it is live again
 * in that one registration (D608, D609), its latest life beginning now; a
 * start for a subagent still live changes nothing. Returns what it was,
 * and for a resume where its lane is (its registration's session and run),
 * so the caller writes the mark of the point (FlatStore.markResumed).
 */
export function startOrResume(
  db: RegistryHandle, o: { sessionId: string; agentId: string; agentType: string | null; where: GitSelf; at: number; own?: 'started' | 'resumed' },
): { began: 'started' | 'again' } | { began: 'resumed'; laneSession: string; run: string | null } {
  if (!hasEndingColumns(db)) {
    registerSubagent(db, o.sessionId, o.agentId, o.agentType, o.where, o.at)
    return { began: 'started' }
  }
  // The registration the store holds for this start (its own session's,
  // or one a /clear carried to it); else, for a resume (D608), a workflow
  // run's lane that ended before a /clear, found along the chain. A lane
  // that only waited for its run, or the Agent tool's subagent, of an
  // earlier session is no work this session holds: its start registers it
  // here (D637).
  const held = laneRegistrationOf(db, o.sessionId, o.agentId)
  const walked = held === null && registryHasColumn(db, CARRIER_COLUMN) ? chainLaneStateOf(db, o.sessionId, o.agentId) : null
  const lane = held ?? (walked !== null && walked.run !== null ? walked : null)
  const s = lane?.sessionId ?? o.sessionId
  const r = db.prepare('SELECT stopped_at, ended, kind, resumed_at FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, o.agentId) as
    { stopped_at: number | null; ended: string | null; kind: string | null; resumed_at: number | null } | undefined
  if (!r || r.kind === 'worker') {
    registerSubagent(db, o.sessionId, o.agentId, o.agentType, o.where, o.at)
    return { began: 'started' }
  }
  if (r.stopped_at === null && r.ended === null) {
    // A start replayed after an outage refused what followed its
    // registration (hooks/admission.ts: the registration is bookkeeping)
    // finds the registration it made itself: its held event says so (`own`,
    // what landed), never a moment that happens to be equal. It is that
    // start, or that resume, carried on; any other start is a repeat (D608).
    if (o.own === 'resumed' && r.resumed_at !== null) return { began: 'resumed', laneSession: s, run: lane?.run ?? null }
    if (o.own === 'started' && s === o.sessionId) return { began: 'started' }
    return { began: 'again' }
  }
  // A lane of an earlier session resumed under this one is held from now by
  // the session its start came in (the holder of its line), stored at this
  // write as a /clear's carrying is (D966, D969), so its later events read
  // it in one lookup (registrationHeldOf).
  const carry = s !== o.sessionId && held === null && registryHasColumn(db, CARRIER_COLUMN)
  db.prepare(
    `UPDATE session_registry SET stopped_at = NULL, ended = NULL, noticed_at = NULL, noticed_by = NULL, client_error = NULL, resumed_at = ?,
        agent_type = COALESCE(?, agent_type)${carry ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE session_id = ? AND agent_id = ?`,
  ).run(o.at, o.agentType, ...(carry ? [lineHolderOf(db, o.sessionId) ?? o.sessionId] : []), s, o.agentId)
  return { began: 'resumed', laneSession: s, run: lane?.run ?? null }
}

/** Whether the subagent's latest life has shown an event of its own: a
 *  captured call, staged or drained, at or after its resume. Always true
 *  for a subagent never resumed. The client's task notification carries no
 *  moment of its own (2.1.327: the task id, its status, a summary, a
 *  result and usage, no time), so which life a notification is for is
 *  ASSUMED here: one that arrives after a resume and before the resumed
 *  life has shown any event of its own is the earlier life's late notice
 *  and settles nothing (R9); one that arrives after the resumed life acted
 *  is that life's. A resumed life that ends having done nothing is then
 *  settled at the session's next start, not at its notification. */
export function latestLifeActed(db: RegistryHandle, ref: { sessionId: string; agentId: string }): boolean {
  if (!hasRegistry(db) || !hasEndingColumns(db)) return true
  const lane = laneRegistrationOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? ref.sessionId
  const r = db.prepare('SELECT resumed_at FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, ref.agentId) as { resumed_at: number | null } | undefined
  if (!r || r.resumed_at === null) return true
  try {
    if (db.prepare('SELECT 1 FROM staging WHERE agent_id = ? AND timestamp >= ? LIMIT 1').get(ref.agentId, r.resumed_at) !== undefined) return true
  } catch { /* no staging */ }
  // Its drained rows sit under its registration's session and every
  // session that continues it across a /clear (S1, S2, S3 of a line), not
  // only the registration's and the event's.
  const sessions = [...new Set([...sessionsContinuing(db, s), ref.sessionId])]
  try {
    return db.prepare(
      `SELECT 1 FROM nodes WHERE session_key IN (${sessions.map(() => '?').join(', ')}) AND created_at >= ? AND json_extract(metadata_json, '$._writer_agent_id') = ?
          AND COALESCE(json_extract(metadata_json, '$.kind'), '') != ? LIMIT 1`,
    ).get(...sessions, r.resumed_at, ref.agentId, RESUMED_KIND) !== undefined
  } catch { return false }
}

/** The client's stated error in a failure event's payload, or null. */
export function failureErrorOf(payload: string): string | null {
  try {
    const p = JSON.parse(payload) as Record<string, unknown>
    return typeof p['error'] === 'string' && p['error'].trim() !== '' ? p['error'] : null
  } catch { return null }
}

/**
 * Act on one held failure event (D607) naming a subagent: that subagent is
 * settled as ended with no stop event, at the moment the event was
 * received, by the failure event, the client's stated error kept as the
 * client's. A failure naming no subagent (D647) is the store's row in the
 * main agent's lane, written by FlatStore.landHeldEvent, which calls this
 * in the same transaction as the event's insert. Returns what it did.
 */
export function settleByFailure(db: RegistryHandle, e: { sessionId: string; agentId: string; payload: string; receivedAt: number }): boolean {
  return settleSubagent(db, { sessionId: e.sessionId, agentId: e.agentId }, { at: e.receivedAt, by: NOTICED_BY_FAILURE_EVENT, clientError: failureErrorOf(e.payload), failure: true })
}

/** The main agent's lane the D647 row lands in, named for a reader. */
export const MAIN_LANE_WRITER = MAIN_WRITER

// ── Reading a client's file as extra detail (D611, D572, D690) ─────

/** A file the client wrote, read as a file and never followed, opened or
 *  waited on beyond what it is (R7, T8): only a path under `root`, the
 *  directory of the session's own transcript (the client's project
 *  directory for that session), every directory between them a real
 *  directory and never a symlink (a symlinked parent never leads the read
 *  out of it); opened without blocking (a FIFO or a device never stalls the
 *  reader) and without following a final symlink (O_NOFOLLOW, or where the
 *  host has none, lstat: readClientFileWith); checked on its own
 *  descriptor to be a regular file of at most `maxBytes`; then read whole.
 *  Null otherwise (outside the root, no root, any error): the read is then
 *  "unknown". */

/** Whether `path`, resolved lexically (never through a link), lies under
 *  `root` with every directory between them a directory and not a link. */
export function confinedUnder(path: string, root: string): boolean {
  const r = resolvePath(root)
  const p = resolvePath(path)
  if (p === r || !p.startsWith(r.endsWith(sep) ? r : r + sep)) return false
  const parts = p.slice(r.length).split(sep).filter((x) => x !== '')
  let cur = r
  for (const part of parts.slice(0, -1)) {
    cur = joinPath(cur, part)
    try {
      const st = lstatSync(cur)
      if (st.isSymbolicLink() || !st.isDirectory()) return false
    } catch { return false }
  }
  return true
}

/** This host's O_NOFOLLOW; 0 where it has none (Windows). */
const CLIENT_FILE_NOFOLLOW = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0

/** `window`: read only the first (`head`) or the last (`tail`) `maxBytes`
 *  of a file larger than that, instead of refusing it (a transcript grows
 *  without bound; its ends are what a reader wants). A tail read drops the
 *  line it begins in the middle of. Everything else is the same read. */
export function readClientFile(path: string, maxBytes: number, root: string | null, window?: 'head' | 'tail'): string | null {
  return readClientFileWith(CLIENT_FILE_NOFOLLOW, path, maxBytes, root, window)
}

/** readClientFile with `nofollow` standing for the host's O_NOFOLLOW.
 *  Where it is 0 (Windows), the open would follow a final symlink (or a
 *  junction), so the path is lstat'ed first: anything but a regular file
 *  there is refused, and the file opened must be the one lstat saw (its
 *  device and inode), or a link swapped in between is refused too
 *  (server/bindings.ts reads its files the same way). Exported so a test on
 *  a host that has O_NOFOLLOW runs the other path. */
export function readClientFileWith(nofollow: number, path: string, maxBytes: number, root: string | null, window?: 'head' | 'tail'): string | null {
  if (root === null || !confinedUnder(path, root)) return null
  let fd: number | null = null
  try {
    const seen = nofollow === 0 ? lstatSync(path) : null
    if (seen !== null && !seen.isFile()) return null
    fd = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | nofollow)
    const st = fstatSync(fd)
    if (seen !== null && (st.dev !== seen.dev || st.ino !== seen.ino)) return null
    if (!st.isFile() || (window === undefined && st.size > maxBytes)) return null
    const len = Math.min(st.size, maxBytes)
    const start = window === 'tail' ? st.size - len : 0
    const buf = Buffer.alloc(len)
    let off = 0
    while (off < len) {
      const n = readSync(fd, buf, off, len - off, start + off)
      if (n <= 0) break
      off += n
    }
    const text = buf.subarray(0, off).toString('utf8')
    if (window === 'tail' && start > 0) {
      const nl = text.indexOf('\n')
      return nl === -1 ? '' : text.slice(nl + 1)
    }
    return text
  } catch {
    return null
  } finally {
    if (fd !== null) { try { closeSync(fd) } catch { /* closed */ } }
  }
}

// ── The client's run file (extra detail, D611, D572) ───────────────

export const RUN_FILE_SOURCE = "the client's run file"
export const RUN_RECORD_SOURCE = "the client's run record"
/** A run file is read whole only up to this size; a larger one is not read
 *  (extra detail, never worth an unbounded read). */
export const RUN_FILE_MAX_BYTES = 8 * 1024 * 1024

export interface RunFileAttempts {
  path: string
  byAgent: Map<string, { key: string; label: string | null }>
  byKey: Map<string, string[]>
  /** D533: the prompt the client's run record shows each subagent was
   *  given (`promptPreview`, a preview the client cut as it chose), by
   *  agent id, kept to REMARKS_MAX_CHARS with its length before the cut;
   *  empty where the record is absent or unreadable. */
  prompts: Map<string, { text: string; chars: number }>
  /** D572, D527: the rest of what the run record shows, read in the same
   *  read as the prompts; null where the record is absent or unreadable. */
  record?: RunRecordDetail | null
}

/** What the client's run record shows beside the prompts (D572, D527):
 *  the run's status word; each subagent's state and the saved workflow it
 *  was grouped under (a phase of kind `child`: its title), null for one of
 *  the run's own phases; and each such saved workflow with its subagents,
 *  in the record's order. */
export interface RunRecordDetail {
  status: string | null
  agents: Map<string, { state: string | null; inner: string | null }>
  inner: Array<{ title: string; agents: string[] }>
}

/** Where a client file may be read: the paths, in order, and the root
 *  every one of them must lie under (readClientFile). */
export interface ClientFileCandidates { root: string; paths: string[] }

/** Where the client keeps a workflow run's file: under the directory the
 *  launch's result named (`transcriptDir`), else beside the launching
 *  session's transcript (`<dir>/<session>/subagents/workflows/<run>`), the
 *  layout the client used on 2.1.327; either only under the directory of
 *  the launching session's own transcript (T8). Null where the launch named
 *  no session transcript: nothing is read, the file is "unknown". */
export function runFileCandidates(o: { run: string; transcriptDir: string | null; sessionTranscript: string | null; sessionId: string | null }): ClientFileCandidates | null {
  if (!o.sessionTranscript) return null
  const paths: string[] = []
  if (o.transcriptDir) paths.push(join(o.transcriptDir, 'journal.jsonl'))
  if (o.sessionId) paths.push(join(dirname(o.sessionTranscript), o.sessionId, 'subagents', 'workflows', o.run, 'journal.jsonl'))
  return { root: dirname(o.sessionTranscript), paths }
}

/** The client's run file of one run, read as a file (readClientFile): each
 *  started agent's key and label. A file counts as this run's only when its
 *  own lines name one of the run's subagents (`laneIds`): the client's run
 *  file names no run id on its lines (2.1.327), so another run's file at
 *  the place this one's should be is never taken for it. Null where no
 *  candidate is such a file. */
export function readRunFile(candidates: ClientFileCandidates | null, laneIds: ReadonlySet<string>, maxBytes: number = RUN_FILE_MAX_BYTES): RunFileAttempts | null {
  if (candidates === null) return null
  for (const path of candidates.paths) {
    const text = readClientFile(path, maxBytes, candidates.root)
    if (text === null) continue
    const byAgent = new Map<string, { key: string; label: string | null }>()
    const byKey = new Map<string, string[]>()
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      let v: Record<string, unknown>
      try { v = JSON.parse(line) as Record<string, unknown> } catch { continue }
      if (v['type'] !== 'started' || typeof v['agentId'] !== 'string' || typeof v['key'] !== 'string') continue
      byAgent.set(v['agentId'], { key: v['key'], label: typeof v['label'] === 'string' ? v['label'] : null })
      const list = byKey.get(v['key']) ?? []
      if (!list.includes(v['agentId'])) list.push(v['agentId'])
      byKey.set(v['key'], list)
    }
    if (![...byAgent.keys()].some((a) => laneIds.has(a))) continue
    const rec = runRecordOf(path, candidates.root, maxBytes)
    return { path, byAgent, byKey, prompts: rec.prompts, record: rec.detail }
  }
  return null
}

/** D533, D572, D527, extra detail at best effort: the run record the
 *  client keeps beside a run's file (`<session>/workflows/<run>.json`, the
 *  `journal.jsonl` being at `<session>/subagents/workflows/<run>/`) lists
 *  each subagent with the preview of the prompt it was given, its state
 *  and its phase, and the run's status. Read once, as a file, confined as
 *  every client file is; any other shape reads as no prompts and no
 *  detail, never an error. */
function runRecordOf(journalPath: string, root: string, maxBytes: number): { prompts: Map<string, { text: string; chars: number }>; detail: RunRecordDetail | null } {
  const out = new Map<string, { text: string; chars: number }>()
  const none = { prompts: out, detail: null }
  const run = basename(dirname(journalPath))
  const text = readClientFile(join(dirname(journalPath), '..', '..', '..', 'workflows', `${run}.json`), maxBytes, root)
  if (text === null) return none
  try {
    const record = JSON.parse(text) as { workflowProgress?: unknown; status?: unknown }
    const progress = record.workflowProgress
    if (!Array.isArray(progress)) return none
    const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
    // A phase of kind `child` is a saved workflow the script ran (D527).
    const childPhases = new Set<string>()
    for (const p of progress as Array<Record<string, unknown>>) {
      if (p !== null && typeof p === 'object' && p['type'] === 'workflow_phase' && p['kind'] === 'child' && str(p['title']) !== null) childPhases.add(p['title'] as string)
    }
    const agents = new Map<string, { state: string | null; inner: string | null }>()
    const inner = new Map<string, string[]>()
    for (const p of progress as Array<Record<string, unknown>>) {
      if (p === null || typeof p !== 'object' || p['type'] !== 'workflow_agent' || typeof p['agentId'] !== 'string') continue
      const id = p['agentId']
      if (typeof p['promptPreview'] === 'string' && p['promptPreview'] !== '') {
        out.set(id, { text: prefixWithin(p['promptPreview'], REMARKS_MAX_CHARS), chars: p['promptPreview'].length })
      }
      const phase = str(p['phaseTitle'])
      const of = phase !== null && childPhases.has(phase) ? phase : null
      agents.set(id, { state: str(p['state']), inner: of })
      if (of !== null) inner.set(of, [...(inner.get(of) ?? []), id])
    }
    return { prompts: out, detail: { status: str(record.status), agents, inner: [...inner].map(([title, ids]) => ({ title, agents: ids })) } }
  } catch { return none /* not the client's record: no prompts */ }
}

// ── A subagent's remarks before its reply (extra detail, D690) ─────

/** A transcript is read for remarks only up to this size (a subagent's
 *  transcript is tens to hundreds of kilobytes; the read and parse of one at
 *  this cap is measured in subagent-endings.test.ts), and the remarks kept
 *  are at most REMARKS_MAX_CHARS. */
export const REMARKS_TRANSCRIPT_MAX_BYTES = 4 * 1024 * 1024
export const REMARKS_MAX_CHARS = 16_000

/**
 * The remarks a subagent wrote before its reply, from its transcript (the
 * stop event's `agent_transcript_path`): the text blocks of its assistant
 * messages, in order, up to the message whose tool call is the reply (a
 * structured reply or a hand-back), kept to REMARKS_MAX_CHARS. An empty list
 * where it wrote none; null where the transcript cannot be read as a
 * regular file within the cap (the reading is then "unknown"). The
 * transcript's shape is the client's and undocumented: extra detail that
 * nothing depends on.
 */
export function remarksBeforeReply(transcriptPath: string, sessionTranscript: string | null, maxBytes: number = REMARKS_TRANSCRIPT_MAX_BYTES): string[] | null {
  const text = readClientFile(transcriptPath, maxBytes, sessionTranscript !== null ? dirname(sessionTranscript) : null)
  if (text === null) return null
  const out: string[] = []
  let chars = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    let v: Record<string, unknown>
    try { v = JSON.parse(line) as Record<string, unknown> } catch { continue }
    if (v['type'] !== 'assistant') continue
    const msg = v['message'] as { content?: unknown } | undefined
    const content = Array.isArray(msg?.content) ? msg!.content as Array<Record<string, unknown>> : []
    let replied = false
    for (const b of content) {
      if (b['type'] === 'text' && typeof b['text'] === 'string' && b['text'].trim() !== '' && chars < REMARKS_MAX_CHARS) {
        const t = prefixWithin(b['text'], REMARKS_MAX_CHARS - chars)
        out.push(t)
        chars += t.length
      }
      if (b['type'] === 'tool_use' && typeof b['name'] === 'string' && Object.hasOwn(REPLY_TOOLS, b['name'])) replied = true
    }
    if (replied) break
  }
  return out
}
