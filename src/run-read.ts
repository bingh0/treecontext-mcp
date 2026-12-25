/**
 * A reader's read of a workflow's run (D522, D573): what an agent is given
 * when it reads the run with treecontext_export and `run`. Composed from
 * the same census the line beside the result is made from
 * (workflow-run-census.ts), so the two cannot disagree.
 *
 * The read gives the run's facts and its counts for the whole run; names
 * every subagent that did not end with a summary, with its id, its label
 * when known and what its lane holds; names those that worked under a brief
 * with the brief's run; and says of each what the journal saw (its start,
 * its stop, its summary, any gap in its lane). It carries no summary's
 * text: a summary is a pointer (the entry's id), read with
 * treecontext_export and node_id. The subagents that ended with a summary
 * are listed too when the whole reply stays within the conversation-sized
 * budget (RUN_READ_LIST_LIMIT, measured by handoff.ts on the reply it
 * builds), else counted, with the way to read them RUN_READ_PAGE at a time
 * and the way to read one by its id.
 *
 * The labels are the client's words (the workflow's name its launch gave,
 * a subagent's label from the client's run file): each is given quoted and
 * cut as the line beside the result quotes it, and marked as the client's.
 *
 * Counts are of the subagents the journal saw start, and the read says so
 * (D573); nothing is said of how many the workflow's script meant to
 * start. The workers the run's lanes started (D507, D530, D531, D633) are
 * counted apart from the subagents and read as a tree from the top: each
 * listed under the lane that made the call that started it, or, where the
 * journal holds no such call, under the lane its ticket declares, marked
 * declared; each says it is a worker, names that lane, says how it reads
 * ("not yet ended" until it ends or is found gone) and gives its summary's
 * pointer; a worker whose ticket declares another parent than the lane
 * that made the call says so, once (worker-starts.ts).
 *
 * Where the rulings were silent, the builder's picks are marked "choice N"
 * where they are made; the list is in the unit's report.
 */
import { RUN_NOT_YET_KNOWN, OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END, CLIENT_WORDS_MARK, EXTRA_DETAIL_MARK, RUN_FILE_SOURCE, LABEL_UNKNOWN, outcomeCounts, clientDetailOfRun, type LaneRead } from './subagent-endings.js'
import type { RunCensus } from './workflow-run-census.js'
import { quoteClientText, type ResultLineSubagent } from './workflow-result-line.js'
import { WORKFLOW_LABEL_KEY } from './workflow-runs.js'
import { heardAt } from './heard-at.js'
import { isoMoment } from './packet-limit.js'
import { workerOutcomeOf, TIED_BY_DOOR_LINE, type RunWorker } from './worker-starts.js'
import { NOT_YET_ENDED_LISTED_LIMIT, noSummaryWords, type RunStateFacts, type NotYetEndedFact } from './run-export.js'

/** The subagents that ended with a summary a page of the read holds. */
export const RUN_READ_PAGE = 50

/** The conversation-sized budget in characters of the whole inline reply,
 *  past which the subagents that ended with a summary are counted and not
 *  listed (D522; read by handoff.ts buildHandoff alone). */
export const RUN_READ_LIST_LIMIT = 25_000

/** A run whose launch the journal never saw (one an earlier build opened):
 *  how often it was launched is not claimed, and whether it is open is not
 *  known unless a close was written. */
export const LAUNCH_NOT_SEEN = 'not seen: the journal saw no launch of this run'
/** What a run reads as once the client's list of background tasks no longer
 *  names its workflow and no result has arrived (D615); the packet, the
 *  status and the doctor say "stopped unfinished" of the same state (D712). */
export const STATE_STOPPED_BEFORE_FINISHING = 'stopped before finishing'
/** What a run reads as once it stopped with its session, at an exit or
 *  when its session was found gone (D519, D528, D639), with the moment the
 *  journal noticed and what noticed it (D712: how it stopped, where the
 *  store knows); the packet, the status and the doctor say "stopped
 *  unfinished with its session". */
export const STATE_STOPPED_WITH_SESSION = 'stopped with its session'
/** What a run reads as while the journal has heard from none of its subagents. */
export const HEARD_FROM_NONE = 'the journal has heard from none of its subagents'
export const STATE_NOT_KNOWN = 'not known: the journal saw no launch of this run and no close of it'

/** A label as the client gave it: quoted and cut as the line beside the
 *  result quotes it (workflow-result-line.ts), and marked as the client's
 *  words; null where none is known. */
export function clientLabel(label: string | null): { text: string; mark: typeof CLIENT_WORDS_MARK } | null {
  return label === null ? null : { text: quoteClientText(label), mark: CLIENT_WORDS_MARK }
}

/** The words saying whose count it is (D573). */
export const COUNT_OF_WORDS =
  "the subagents the journal saw start; nothing is said of how many subagents the workflow's script meant to start"

/** The words beside the tree of a run's workers (D507, D530). */
export const WORKERS_OF_WORDS =
  "the headless workers the run's lanes started through `treecontext run`, apart from its subagents, each under the lane that started it"
/** Choice 4: at most this many workers are listed in the tree; the rest are
 *  counted (extremes are best effort, D665). */
export const WORKERS_LISTED_LIMIT = 200
/** What placed a worker under a lane, in a reader's words. */
export const PLACED_BY_DOOR_LINE_WORDS = "the call that started it, held in that lane: the door's own line in the call's output names this worker"
export const PLACED_BY_COMMAND_WORDS = "provisional: a call held in that lane spells this worker's ticket in its command and the worker started in that call's window, but the call's output named no worker; a door's line naming this worker in another call's output places it there instead"
export const PLACED_BY_TICKET_WORDS = 'its ticket alone: no lane of the run holds the call that started it, so it sits under the parent its ticket declares'
/** D531: the line a worker gets when its ticket declares another parent
 *  than the lane whose call started it. */
export function parentsDifferLine(declared: string, under: string): string {
  return `its ticket declares the parent ${quoteClientText(declared)}, marked declared; the call that started it was made in the lane "${under}": the two parents differ`
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`

/** What the journal saw of one subagent (D573). A workflow's lane is
 *  registered by its start event alone, so a lane read here is one whose
 *  start arrived; its stop arrived when it ended with or without a summary
 *  from its own stop; and a lane's gaps are the capture-gap rows naming it. */
function sawOf(lane: LaneRead, gaps: number): Record<string, unknown> {
  const stopped = lane.outcome === OUTCOME_WITH_SUMMARY || lane.outcome === OUTCOME_NO_SUMMARY
  return {
    start: 'arrived',
    stop: stopped ? 'arrived' : 'did not arrive',
    summary: lane.outcome === OUTCOME_WITH_SUMMARY ? 'left' : 'none',
    lane: gaps > 0 ? `has ${plural(gaps, 'gap')}` : 'has no gap',
  }
}

function holdsWords(calls: number): string {
  return calls === 0 ? 'its lane is empty' : `its lane holds ${plural(calls, 'tool call')}`
}

function entryOf(s: ResultLineSubagent, lane: LaneRead, gaps: number, withSummary: boolean): Record<string, unknown> {
  return {
    agent_id: s.id,
    label: clientLabel(s.label) ?? LABEL_UNKNOWN,
    outcome: lane.outcome,
    lane_holds: holdsWords(s.toolCalls),
    ...(s.clientWords !== null ? { clientWords: s.clientWords, client_words_mark: "the client's words" } : {}),
    ...(s.brief !== null ? { brief: { run: s.brief.run, key: s.brief.key, checkpoints: s.brief.checkpoints } } : {}),
    saw: sawOf(lane, gaps),
    ...(withSummary && lane.summary !== null ? { summary_pointer: lane.summary } : {}),
  }
}

export interface RunReadOptions {
  /** Whether the subagents that ended with a summary are listed (the
   *  default) or counted with the way to read them; the caller decides by
   *  the size of the whole reply (handoff.ts). */
  list?: boolean
  /** The page of the ended-with-a-summary list asked for (1-based); with
   *  it the read lists that page of RUN_READ_PAGE and no more. */
  page?: number
  /** The moment the read is made, unix seconds, for how "last heard" is said. */
  nowSec?: number
}

export interface RunRead {
  /** The head's `run_read` section. */
  runRead: Record<string, unknown>
  /** Whether the subagents that ended with a summary are named in the
   *  reply (the head's `lanes` then carries them all); false: counted. */
  summarizedListed: boolean
  /** The ids of the lanes the reply's `lanes` list is to hold: all of
   *  them when the summarized are listed, else the others. */
  laneIds: ReadonlySet<string>
}

/** D592: a run part of which was moved to an archive to make room is never
 *  read as whole: the read says which part, how many entries, and where the
 *  archive is, each part in a sentence and as facts. A lane's count of tool
 *  calls is of those still in the store. */
function archivedOf(census: RunCensus): Record<string, unknown> {
  const parts = census.archived.map((a) => ({ part: a.part, entries: a.entries, archive: a.archive, archived_at: isoMoment(a.at) }))
  const says = census.archived.map((a) => `the ${a.part} of this run (${a.entries} ${a.entries === 1 ? 'entry' : 'entries'}) are archived, in ${a.archive}`)
  return {
    says: `Part of this run was moved to an archive to make room: ${says.join('; ')}. A lane's count of tool calls is of those still in the store.`,
    parts,
  }
}

/** D564: a run the journal was down during says so, and, where events
 *  were lost, that its counts may be short by what was lost. */
function downOf(d: { seconds: number; lost: number }): Record<string, unknown> {
  return {
    seconds: Math.round(d.seconds),
    lost: d.lost,
    says: `The journal could not write its store for ${Math.round(d.seconds)} seconds while this run ran; `
      + (d.lost > 0 ? `${plural(d.lost, 'event')} ${d.lost === 1 ? 'was' : 'were'} lost, marked as gaps in their lanes, so these counts may be short by what was lost.` : 'nothing was lost.'),
  }
}

/** Choice 4b: a chain is listed this many levels deep; a worker deeper is
 *  counted and said, never listed elsewhere. */
export const WORKERS_DEPTH_LIMIT = 32

interface TreeBudget { left: number; tooMany: number; tooDeep: number }

/** How many workers sit below one, each once (counted, not listed). */
function descendants(w: RunWorker, below: ReadonlyMap<string, RunWorker[]>, seen: Set<string>): number {
  let n = 0
  const stack = [w]
  seen.add(w.id)
  while (stack.length > 0) {
    for (const c of below.get(stack.pop()!.id) ?? []) if (!seen.has(c.id)) { seen.add(c.id); n++; stack.push(c) }
  }
  return n
}

/** One worker as the tree gives it, its own workers under it, within the
 *  budget; what the budget leaves out is counted, never re-rooted. */
function workerEntryOf(w: RunWorker, below: ReadonlyMap<string, RunWorker[]>, seen: Set<string>, depth: number, budget: TreeBudget): Record<string, unknown> {
  seen.add(w.id)
  budget.left--
  const outcome = workerOutcomeOf(w)
  const children = (below.get(w.id) ?? []).filter((c) => !seen.has(c.id))
  const listed: Array<Record<string, unknown>> = []
  for (const c of children) {
    if (seen.has(c.id)) continue
    if (depth + 1 > WORKERS_DEPTH_LIMIT) { budget.tooDeep += 1 + descendants(c, below, seen); continue }
    if (budget.left <= 0) { budget.tooMany += 1 + descendants(c, below, seen); continue }
    listed.push(workerEntryOf(c, below, seen, depth + 1, budget))
  }
  return {
    lane: w.id,
    marked: 'worker',
    role: w.role,
    key: w.key,
    ticket_run: w.ticketRun,
    started_by: w.under,
    started_by_marked: w.underKind,
    placed_by: w.placedBy === 'declared' ? PLACED_BY_TICKET_WORDS : w.placedBy === TIED_BY_DOOR_LINE ? PLACED_BY_DOOR_LINE_WORDS : PLACED_BY_COMMAND_WORDS,
    ...(w.placedBy === 'declared' ? { placed_by_mark: 'declared' } : w.placedBy === TIED_BY_DOOR_LINE ? {} : { placed_by_mark: 'provisional' }),
    parent: { declared: w.declaredParent, mark: 'declared' },
    ...(w.parentsDiffer && w.declaredParent !== null ? { parents_differ: parentsDifferLine(w.declaredParent, w.under) } : {}),
    reading: outcome,
    ...(w.summary !== null && outcome === OUTCOME_WITH_SUMMARY ? { summary_pointer: w.summary.id } : {}),
    // D310, D343, D957: a worker that arrived by import is flagged as an
    // imported leg is, its summary row with it; a worker registered here
    // carries neither key, so its entry is as before.
    ...(w.imported !== undefined ? { imported: { file: w.imported.file, node_id: w.imported.nodeId } } : {}),
    ...(w.imported !== undefined && w.summary !== null && outcome === OUTCOME_WITH_SUMMARY ? { summary_arrived_by_import: { file: w.summary.importedFrom ?? null } } : {}),
    ...(listed.length > 0 ? { workers: listed } : {}),
  }
}

/** The run's workers as a tree from the top (D507, D530): each lane that
 *  is not a worker of the run and has workers under it, then each worker
 *  under its lane, as deep as WORKERS_DEPTH_LIMIT and up to
 *  WORKERS_LISTED_LIMIT in all; each worker once, under its own lane or
 *  not at all, and what is left out is counted with why. */
function workersTreeOf(workers: readonly RunWorker[]): Record<string, unknown> {
  const ids = new Set(workers.map((w) => w.id))
  const below = new Map<string, RunWorker[]>()
  for (const w of workers) below.set(w.under, [...(below.get(w.under) ?? []), w])
  const seen = new Set<string>()
  const budget: TreeBudget = { left: WORKERS_LISTED_LIMIT, tooMany: 0, tooDeep: 0 }
  const tops = [...below.keys()].filter((lane) => !ids.has(lane))
  const tree = tops.map((lane) => {
    const listed: Array<Record<string, unknown>> = []
    for (const c of below.get(lane)!) {
      if (seen.has(c.id)) continue
      if (budget.left <= 0) { budget.tooMany += 1 + descendants(c, below, seen); continue }
      listed.push(workerEntryOf(c, below, seen, 1, budget))
    }
    return { lane, marked: below.get(lane)![0]!.underKind, workers: listed }
  }).filter((t) => t.workers.length > 0)
  // A worker no chain from the top reaches (declared parents that lead
  // round to each other) is counted, not listed.
  const unreached = workers.filter((w) => !seen.has(w.id)).length
  const left = budget.tooMany + budget.tooDeep + unreached
  const says = [
    budget.tooMany > 0 ? `${plural(budget.tooMany, 'worker')} past the ${String(WORKERS_LISTED_LIMIT)} a read lists` : null,
    budget.tooDeep > 0 ? `${plural(budget.tooDeep, 'worker')} deeper than ${String(WORKERS_DEPTH_LIMIT)} levels of workers starting workers` : null,
    unreached > 0 ? `${plural(unreached, 'worker')} whose declared parents lead round to each other and to no lane of the run` : null,
  ].filter((x): x is string => x !== null)
  return {
    count: workers.length,
    [OUTCOME_LIVE]: workers.filter((w) => workerOutcomeOf(w) === OUTCOME_LIVE).length,
    of: WORKERS_OF_WORDS,
    tree,
    ...(left > 0 ? { not_listed: left, not_listed_says: `${says.join('; ')}: counted here and not listed` } : {}),
  }
}

/** The state a read gives a workflow's run, from its census: open,
 *  closed, stopped before finishing, stopped with its session, or not
 *  known. One expression for the read and for the run's state row an
 *  export carries (D1525), so the two say the same. */
export function runStateWordOf(census: Pick<RunCensus, 'closed' | 'unlistedAt' | 'stoppedWithSession'>): string {
  return census.closed === null ? STATE_NOT_KNOWN : census.closed ? 'closed'
    : census.unlistedAt !== null ? ((census.stoppedWithSession ?? null) !== null ? STATE_STOPPED_WITH_SESSION : STATE_STOPPED_BEFORE_FINISHING) : 'open'
}

export function runReadOf(census: RunCensus, o: RunReadOptions = {}): RunRead {
  const workers = census.workers ?? []
  const pairs = census.subagents.map((s, i) => ({ s, lane: census.lanes[i]!, gaps: census.gaps.get(s.id) ?? 0 }))
  const count = (outcome: string): number => pairs.filter((p) => p.lane.outcome === outcome).length
  const briefed = pairs.filter((p) => p.s.brief !== null)
  const summarized = pairs.filter((p) => p.lane.outcome === OUTCOME_WITH_SUMMARY)
  const others = pairs.filter((p) => p.lane.outcome !== OUTCOME_WITH_SUMMARY)

  const counts = {
    subagents: pairs.length,
    ended_with_a_summary: summarized.length,
    stopped_leaving_no_summary: count(OUTCOME_NO_SUMMARY),
    ended_without_a_stop_event: count(OUTCOME_NO_STOP),
    // Choice 2: "not yet ended" is the one word for a subagent with no
    // stop event at the read (the owner's ruling of 2026-11-19).
    [OUTCOME_LIVE]: count(OUTCOME_LIVE),
    // D1780: a count of its own, only where a lane reads so.
    ...(count(OUTCOME_NO_END) > 0 ? { [OUTCOME_NO_END]: count(OUTCOME_NO_END) } : {}),
    under_a_brief: briefed.length,
    workers: workers.length,
  }

  const label = census.open?.metadata[WORKFLOW_LABEL_KEY]
  const facts: Record<string, unknown> = {
    run: census.run,
    label: clientLabel(typeof label === 'string' && label !== '' ? label : null),
    state: runStateWordOf(census),
    ...(census.closed === false && census.unlistedAt !== null ? { noticed_at: isoMoment(census.unlistedAt) } : {}),
    ...(census.closed === false && census.unlistedAt !== null && (census.stoppedWithSession ?? null) !== null ? { noticed_by: census.stoppedWithSession } : {}),
    // D529: a read of the run says when the journal last heard from any of its subagents.
    last_heard: census.lastHeard === null ? HEARD_FROM_NONE : heardAt(census.lastHeard, o.nowSec ?? Date.now() / 1000),
    ...(census.open !== null ? { opened_at: isoMoment(census.open.createdAt) } : {}),
    ...(census.closedAt !== null && census.closed === true ? { closed_at: isoMoment(census.closedAt) } : {}),
    launched: census.launches === 0 ? LAUNCH_NOT_SEEN : census.launches === 1 ? 'once' : `${census.launches} times`,
    // D524: a run launched more than once reads with the moment of each
    // launch, oldest first (the first is the run's opening, the others its
    // relaunches); a run launched once has its moment in opened_at.
    ...(census.launches > 1 && (census.launchedAt ?? []).length === census.launches ? { launched_at: census.launchedAt!.map(isoMoment) } : {}),
    // D886, D888, D904: for a run a fork's link moved, the session it was
    // launched in, the fork it went with and by what, and the run's session
    // now (for an exit, a kill and the client's list alike, the fork's). A
    // run no link moved reads as it did before forks.
    ...((census.carriedInto ?? null) !== null && (census.launchedIn ?? null) !== null ? {
      launched_in: census.launchedIn,
      carried_into: { session: census.carriedInto!.session, by: census.carriedInto!.by === 'branch' ? 'a branch' : 'an event of the fork that named its work' },
      session: census.carriedInto!.session,
    } : {}),
    // D862: what the client said of the run after it stopped with its
    // session, quoted and marked as its words; nothing depends on it.
    ...((census.clientWords ?? null) !== null ? {
      client_words: {
        ...(census.clientWords!.status !== null ? { status: { text: census.clientWords!.status, mark: CLIENT_WORDS_MARK } } : {}),
        ...(census.clientWords!.summary !== null ? { summary: { text: census.clientWords!.summary, mark: CLIENT_WORDS_MARK } } : {}),
        said_in: census.clientWords!.session,
        at: isoMoment(census.clientWords!.at),
        reads: 'the client\'s words about this run after it stopped with its session; the run stays as the journal recorded it',
      },
    } : {}),
  }

  // The entries the read always names: every subagent that did not end with
  // a summary, and every one that worked under a brief.
  const named = others.map((p) => entryOf(p.s, p.lane, p.gaps, false))
  const underBrief = briefed.map((p) => ({ agent_id: p.s.id, label: clientLabel(p.s.label) ?? LABEL_UNKNOWN, brief_run: p.s.brief!.run, brief_key: p.s.brief!.key }))

  let listed: boolean
  let summarizedPart: Record<string, unknown>
  const all = summarized.map((p) => entryOf(p.s, p.lane, p.gaps, true))
  const readOne = 'treecontext_export with writer set to its id reads its lane; treecontext_export with node_id set to its summary pointer reads its summary'
  if (o.page !== undefined) {
    // A page asked for: that page of RUN_READ_PAGE, whatever the size.
    const pages = Math.max(1, Math.ceil(all.length / RUN_READ_PAGE))
    listed = false
    summarizedPart = {
      count: summarized.length,
      page: o.page,
      of_pages: pages,
      listed: all.slice((o.page - 1) * RUN_READ_PAGE, o.page * RUN_READ_PAGE),
      read_one: readOne,
    }
  } else if (o.list !== false) {
    listed = true
    summarizedPart = { count: summarized.length, listed: all, read_one: readOne }
  } else {
    listed = false
    summarizedPart = {
      count: summarized.length,
      listed: 'no: too many to list within the size a reply is limited to',
      read_them: `treecontext_export with run set to the run and lanes_page set to 1, 2, ... reads them ${String(RUN_READ_PAGE)} at a time`,
      read_one: readOne,
    }
  }

  const runRead: Record<string, unknown> = {
    facts,
    counts,
    counts_of: COUNT_OF_WORDS,
    workers: workersTreeOf(workers),
    ...(census.archived.length > 0 ? { archived: archivedOf(census) } : {}),
    ...(census.down !== null ? { journal_down: downOf(census.down) } : {}),
    ...(census.notYetKnown > 0 ? { run_not_yet_known: { lanes: census.notYetKnown, reads: RUN_NOT_YET_KNOWN, note: "these lanes may be this run's; none is counted in it" } } : {}),
    named,
    under_a_brief: underBrief,
    ended_with_a_summary: summarizedPart,
  }
  const laneIds = new Set((listed ? pairs : others).map((p) => p.s.id))
  return { runRead, summarizedListed: listed, laneIds }
}

/** A workflow run's lanes as a reader reads them, from the census: each
 *  subagent's outcome and summary, the outcomes counted apart, the client's
 *  run file as extra detail, and the lanes whose run is not yet known
 *  (FlatStore.runLanes). Made from the census so a reply that carries both
 *  this and the read of the run carries one reading. Here, not in
 *  workflow-run-census.ts, so handoff.ts reaches it without importing the
 *  census's reads (runs.ts imports handoff.ts). */
export function lanesReadingOf(census: RunCensus): {
  lanes: LaneRead[]; outcomes: Record<string, number>
  run_file: { mark: string; from: string; found: boolean } & ReturnType<typeof clientDetailOfRun>
  run_not_yet_known: { lanes: number; reads: string }
} {
  return {
    lanes: [...census.lanes],
    outcomes: outcomeCounts(census.lanes),
    // D572, D527: the client's status word for the run and the saved
    // workflows its script ran, from the run record, "unknown" where it
    // cannot be read.
    run_file: { mark: EXTRA_DETAIL_MARK, from: RUN_FILE_SOURCE, found: census.runFileFound, ...(census.runDetail ?? clientDetailOfRun(null, [])) },
    run_not_yet_known: { lanes: census.notYetKnown, reads: RUN_NOT_YET_KNOWN },
  }
}

// ── A workflow run's state, carried by its export (D652, D1482, D1525) ──

/** The facts of the run's state row an export carries: the census as the
 *  exporting store read it at the export (run-export.ts runStateNode). The
 *  counts are runReadOf's; a count the read qualifies (lanes whose run is
 *  not yet known, an outage that lost events) stays qualified. */
export function runStateFactsOf(census: RunCensus, heldBy: string, heldAt: number, namedAgainAt: number | null = null): RunStateFacts {
  const count = (outcome: string): number => census.lanes.filter((l) => l.outcome === outcome).length
  const live = census.lanes.map((l, i) => ({ l, s: census.subagents[i] })).filter((p) => p.l.outcome === OUTCOME_LIVE)
  const notYetEnded: NotYetEndedFact[] = live.slice(0, NOT_YET_ENDED_LISTED_LIMIT).map((p) => ({
    agent_id: p.l.agent_id,
    label: p.s?.label !== null && p.s?.label !== undefined ? quoteClientText(p.s.label) : null,
    ...(p.l.resumed_at !== null ? { resumed: true as const } : {}),
  }))
  // D1550: a relist moves no moment the census holds (it clears
  // unlistedAt), so the moment it was named again is one of them too.
  const moments = [census.lastHeard, ...(census.launchedAt ?? []), census.closedAt, census.unlistedAt, namedAgainAt].filter((t): t is number => typeof t === 'number')
  return {
    run: census.run,
    held_by: heldBy,
    held_at: heldAt,
    changed_at: moments.length > 0 ? Math.max(...moments) : null,
    launches: census.launches,
    // Only where a list named the run again: an account of a run never
    // dropped keeps the id an earlier beta.5 build gave it.
    ...(namedAgainAt !== null ? { named_again_at: namedAgainAt } : {}),
    state: runStateWordOf(census),
    counts: {
      subagents: census.lanes.length,
      ended_with_a_summary: count(OUTCOME_WITH_SUMMARY),
      stopped_leaving_no_summary: count(OUTCOME_NO_SUMMARY),
      ended_without_a_stop_event: count(OUTCOME_NO_STOP),
      [OUTCOME_LIVE]: live.length,
      ...(count(OUTCOME_NO_END) > 0 ? { [OUTCOME_NO_END]: count(OUTCOME_NO_END) } : {}),
    } as RunStateFacts['counts'],
    not_yet_ended: notYetEnded,
    ...(live.length > notYetEnded.length ? { not_yet_ended_not_listed: live.length - notYetEnded.length } : {}),
    ...(census.notYetKnown > 0 ? { not_yet_known: census.notYetKnown } : {}),
    ...(census.down !== null ? { journal_down: { seconds: Math.round(census.down.seconds), lost: census.down.lost } } : {}),
    counts_of: COUNT_OF_WORDS,
  }
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** The facts of a run-state row as a file claims them, or null where they
 *  do not read as such (a row the reader skips). */
export function runStateFactsFrom(v: unknown): RunStateFacts | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const f = v as Record<string, unknown>
  const c = f['counts'] as Record<string, unknown> | null | undefined
  if (typeof f['run'] !== 'string' || typeof f['held_by'] !== 'string' || typeof f['held_at'] !== 'number' || typeof f['state'] !== 'string') return null
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return null
  if (!['subagents', 'ended_with_a_summary', 'stopped_leaving_no_summary', 'ended_without_a_stop_event', OUTCOME_LIVE].every((k) => isCount(c[k]))) return null
  if (c[OUTCOME_NO_END] !== undefined && !isCount(c[OUTCOME_NO_END])) return null
  if (!Array.isArray(f['not_yet_ended'])) return null
  const notYetEnded = (f['not_yet_ended'] as unknown[]).flatMap((e): NotYetEndedFact[] => {
    if (e === null || typeof e !== 'object' || Array.isArray(e)) return []
    const o = e as Record<string, unknown>
    if (typeof o['agent_id'] !== 'string') return []
    return [{ agent_id: o['agent_id'], label: typeof o['label'] === 'string' ? o['label'] : null, ...(o['resumed'] === true ? { resumed: true as const } : {}) }]
  })
  const down = f['journal_down'] as Record<string, unknown> | undefined
  return {
    run: f['run'], held_by: f['held_by'], held_at: f['held_at'],
    changed_at: typeof f['changed_at'] === 'number' ? f['changed_at'] : null,
    launches: isCount(f['launches']) ? f['launches'] : 0,
    state: f['state'],
    counts: c as RunStateFacts['counts'],
    not_yet_ended: notYetEnded,
    ...(isCount(f['not_yet_ended_not_listed']) ? { not_yet_ended_not_listed: f['not_yet_ended_not_listed'] } : {}),
    ...(isCount(f['not_yet_known']) && f['not_yet_known'] > 0 ? { not_yet_known: f['not_yet_known'] } : {}),
    ...(down !== undefined && down !== null && typeof down === 'object' && isCount(down['lost']) && typeof down['seconds'] === 'number' ? { journal_down: { seconds: down['seconds'], lost: down['lost'] } } : {}),
    counts_of: typeof f['counts_of'] === 'string' ? f['counts_of'] : COUNT_OF_WORDS,
  }
}

/** What the read of an imported run's state says it is (D652, D1482). */
export const IMPORTED_STATE_READS =
  "the account of the store that exported this run, as that store held it when it exported it: the file's claim, not checked here; "
  + 'this store does not read the run as open or closed here, and nothing in this store settles or closes it (D652, D1482)'

/** Whose count an imported account's counts are (D573, D1525). */
export const IMPORTED_COUNT_OF_WORDS =
  "the subagents the exporting store's journal saw start; nothing is said of how many subagents the workflow's script meant to start"

/** The read where the file the run came from carried no account of its
 *  state (D1482, D1525): no count at all, never a count of zero; its words
 *  true of every such file (D1551): only `runRows` of the store that owns
 *  the run makes the row; any other file sends on the rows its store imported. */
export const RUN_STATE_NOT_CARRIED: Readonly<Record<string, unknown>> = {
  marked: 'imported',
  carried: false,
  says: "the file this run was imported from did not carry the run's state (only the run's own export, made by the store the run ran in, "
    + 'makes an account of it; any other file, a whole-journal file or backup among them, carries only an account its store had imported, '
    + 'and a file an earlier build made carries none): '
    + 'whether it was in progress when exported and how many subagents it had are not known here, '
    + 'and it is not read as having none',
}

/** How an imported account says the run stood when it was exported. */
export function whenExportedWords(state: string): string {
  return state === 'open' ? 'in progress when exported' : `${state}, when exported`
}

/** One imported account of a run's state, as the store holds it. */
export interface ImportedRunState { facts: RunStateFacts; file: string | null; importedAt: number | null; nodeId: string; createdAt?: number }

/** The read of an imported run's state (D652, D1482, D1525): the newest
 *  account the store holds by import (`newest`), marked as imported and as
 *  the exporter's, its counts as the exporter held them, each subagent not
 *  yet ended named, and that those had left no summary of their current
 *  work. `all` are every account held, for how many there are. */
export function importedRunStateRead(newest: ImportedRunState, all: readonly ImportedRunState[]): Record<string, unknown> {
  const f = newest.facts
  const live = f.counts[OUTCOME_LIVE]
  const resumed = f.not_yet_ended.filter((s) => s.resumed === true).length
  const holders = [...new Set(all.map((a) => a.facts.held_by))]
  return {
    marked: 'imported',
    account: "the exporter's",
    reads: IMPORTED_STATE_READS,
    held_by: f.held_by,
    held_at: isoMoment(f.held_at),
    file: newest.file,
    ...(newest.importedAt !== null ? { imported_at: isoMoment(newest.importedAt) } : {}),
    node_id: newest.nodeId,
    when_exported: whenExportedWords(f.state),
    state_when_exported: f.state,
    counts: { ...f.counts },
    counts_of: IMPORTED_COUNT_OF_WORDS,
    not_yet_ended: f.not_yet_ended.map((s) => ({
      agent_id: s.agent_id,
      label: s.label !== null ? { text: s.label, mark: CLIENT_WORDS_MARK } : LABEL_UNKNOWN,
      outcome: OUTCOME_LIVE,
      ...(s.resumed === true ? { resumed: true } : {}),
    })),
    ...(f.not_yet_ended_not_listed !== undefined ? { not_yet_ended_not_listed: f.not_yet_ended_not_listed } : {}),
    ...(live > 0 ? { no_summary: `${noSummaryWords(live, resumed)}; the summaries that did cross are imported rows of this store, read by their pointer` } : {}),
    ...(f.not_yet_known !== undefined ? { run_not_yet_known: { lanes: f.not_yet_known, reads: `${RUN_NOT_YET_KNOWN}: lanes of the exporting store that may be this run's; none is counted in it` } } : {}),
    ...(f.journal_down !== undefined ? { journal_down: { ...f.journal_down, says: `The exporting store's journal could not write its store for ${String(f.journal_down.seconds)} seconds while this run ran; `
      + (f.journal_down.lost > 0 ? `${plural(f.journal_down.lost, 'event')} ${f.journal_down.lost === 1 ? 'was' : 'were'} lost there, so these counts may be short by what was lost.` : 'nothing was lost.') } } : {}),
    ...(all.length > 1 ? {
      accounts: all.length,
      accounts_says: `this store holds ${String(all.length)} accounts of this run by import${holders.length > 1 ? `, from ${holders.join(', ')}` : ''}; the newest is shown`,
    } : {}),
  }
}

/** The key a reply's `run_read` gains beside an imported account with
 *  counts (D1525): its counts are this store's own journal's, not the
 *  exporter's. */
export const THIS_STORE_ONLY_WORDS =
  "this store's own journal, which saw no subagent of this run start; the exporter's account is imported_run_state"
