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
 * are listed too when the listing stays within the size a reply is limited
 * to (RUN_READ_LIST_LIMIT), else counted, with the way to read them
 * RUN_READ_PAGE at a time and the way to read one by its id.
 *
 * Counts are of the subagents the journal saw start, and the read says so
 * (D573); nothing is said of how many the workflow's script meant to
 * start. Workers a workflow's subagents started (D507, D530) are not built:
 * the read counts none and says so.
 *
 * Where the rulings were silent, the builder's picks are marked "choice N"
 * where they are made; the list is in the unit's report.
 */
import { REPLY_CEILING_BYTES } from './server/reply-ceiling.js'
import { RUN_NOT_YET_KNOWN, OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, type LaneRead } from './subagent-endings.js'
import type { RunCensus } from './workflow-run-census.js'
import type { ResultLineSubagent } from './workflow-result-line.js'

/** The subagents that ended with a summary a page of the read holds. */
export const RUN_READ_PAGE = 50

/** The size a reply is limited to, for the listing of the subagents that
 *  ended with a summary (D522): the reply ceiling the tools' replies
 *  already have (reply-ceiling.ts, D287), applied to the listing's text.
 *  Choice 1: the docket asks for "the limit the tools' replies already
 *  have", and the one the server names is that ceiling. */
export const RUN_READ_LIST_LIMIT = REPLY_CEILING_BYTES

/** The words saying whose count it is (D573). */
export const COUNT_OF_WORDS =
  "the subagents the journal saw start; nothing is said of how many subagents the workflow's script meant to start"

/** Workers a workflow's subagents started: not built (D507, D530). */
export const WORKERS_NOT_BUILT =
  "not built: workers a workflow's subagent starts are not counted or shown here yet"

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`
const iso = (t: number): string => new Date(t * 1000).toISOString()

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
    label: s.label,
    outcome: lane.outcome,
    lane_holds: holdsWords(s.toolCalls),
    ...(s.clientWords !== null ? { clientWords: s.clientWords, client_words_mark: "the client's words" } : {}),
    ...(s.brief !== null ? { brief: { run: s.brief.run, key: s.brief.key, checkpoints: s.brief.checkpoints } } : {}),
    saw: sawOf(lane, gaps),
    ...(withSummary && lane.summary !== null ? { summary_pointer: lane.summary } : {}),
  }
}

export interface RunReadOptions {
  /** The listing's limit in bytes of its text; omitted for a file, which
   *  lists every subagent. */
  listLimit?: number
  /** The page of the ended-with-a-summary list asked for (1-based); with
   *  it the read lists that page of RUN_READ_PAGE and no more. */
  page?: number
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

export function runReadOf(census: RunCensus, o: RunReadOptions = {}): RunRead {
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
    under_a_brief: briefed.length,
    workers: 0,
  }

  const facts: Record<string, unknown> = {
    run: census.run,
    label: typeof census.open?.metadata['label'] === 'string' ? census.open.metadata['label'] : null,
    state: census.closed ? 'closed' : 'open',
    ...(census.open !== null ? { opened_at: iso(census.open.createdAt) } : {}),
    ...(census.closedAt !== null && census.closed ? { closed_at: iso(census.closedAt) } : {}),
    launched: census.launches === 1 ? 'once' : `${census.launches} times`,
  }

  // The entries the read always names: every subagent that did not end with
  // a summary, and every one that worked under a brief.
  const named = others.map((p) => entryOf(p.s, p.lane, p.gaps, false))
  const underBrief = briefed.map((p) => ({ agent_id: p.s.id, label: p.s.label, brief_run: p.s.brief!.run, brief_key: p.s.brief!.key }))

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
  } else if (o.listLimit === undefined || Buffer.byteLength(JSON.stringify(all), 'utf8') <= o.listLimit) {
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
    workers: WORKERS_NOT_BUILT,
    ...(census.notYetKnown > 0 ? { run_not_yet_known: { lanes: census.notYetKnown, reads: RUN_NOT_YET_KNOWN, note: "these lanes may be this run's; none is counted in it" } } : {}),
    named,
    under_a_brief: underBrief,
    ended_with_a_summary: summarizedPart,
  }
  const laneIds = new Set((listed ? pairs : others).map((p) => p.s.id))
  return { runRead, summarizedListed: listed, laneIds }
}
