/**
 * What an ordinary search reply carries beside its hits for a session's own
 * agent (features/journal-workflow-reading.feature; rulings D1925, D556,
 * D636, D662, D590, D646):
 *
 *  - where else to look (D1925 amending D834, and so D553 and D551), by name
 *    and never by a count: the lanes of the helpers' trails the lane's search
 *    left out (D374) that hold an entry with more of the words than every
 *    hit, each by its id and its label when known, with the way to search
 *    that lane and the way to read its run; then the best entry that holds a
 *    rare word no hit does, and where it lies. Which they are is decided in
 *    search-names.ts; where there is neither, nothing is said;
 *  - where no row of the store matches the words at all, a plain statement
 *    that nothing matched anywhere (D553, D636), and nothing else of the
 *    journal's own (no runs to walk, no words to try);
 *  - one line, last, counting the subagent lanes that have no summary and
 *    how many of those are not yet ended, and how to list them (D556); at
 *    zero it says that no lane lacks one and nothing on listing (D662);
 *  - the list itself is a request of its own (the query tool's
 *    `list_lanes_with_no_summary`), narrowed by time, type, label, run and
 *    outcome, a page at a time.
 *
 * A subagent's own search carries none of it (D590); a caller the journal
 * cannot tell is answered as the session's own agent (D646), which the
 * server decides from the writer stamp (D240) and this module never sees.
 *
 * The lanes and their outcomes are one reading (subagent-endings.ts
 * subagentLanesOfStore, subagentOutcomeOf over the evidence lanesOfRun
 * reads), never a second count. Labels are the client's words: quoted as
 * the line beside a result quotes them and marked (run-read.ts
 * clientLabel).
 *
 * Where the rulings were silent, the builder's picks are marked "choice N"
 * where they are made; the list is in the unit's report.
 */
import { clientLabel, RUN_READ_PAGE } from './run-read.js'
import { RESULT_LINE_LIMIT } from './workflow-result-line.js'
import { printedId, printedName, PRINTED_NAME_CHARS } from './packet-limit.js'
import type { Place } from './search-names.js'
import { OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END, laneRowKey, type StoreLane } from './subagent-endings.js'
import { WORKFLOW_SUBAGENT_AGENT_TYPE } from './persistence/session-registry.js'

/** The query tool's parameter that asks for the list of lanes with no
 *  summary, and the reply key of the line that counts them. */
export const LANE_LIST_PARAM = 'list_lanes_with_no_summary'
export const COUNT_LINE_KEY = 'lanes_with_no_summary'
/** The lanes whose trail holds more of the words than every hit (D1925). */
export const TRAILS_KEY = 'trails'
/** The rare words no hit holds, each with the best entry that does (D1927). */
export const WORDS_KEY = 'words_no_hit_holds'
/** The words of the search that count for nothing, said once and only beside
 *  one of the two above (D1926). */
export const SET_ASIDE_KEY = 'words_set_aside'
export const NOTHING_KEY = 'nothing_matched'

/** Choice 1: what the reply names and the count line together stay within the
 *  one number that governs everything treecontext adds to a conversation
 *  unasked (D642's {3000}, the line beside a result's limit, D630): the later
 *  names give way first (D1929). Measured
 *  on the text the tool emits (emittedSize). */
export const SEARCH_ASIDE_LIMIT = RESULT_LINE_LIMIT

/** The characters one top-level key of a reply takes in the text the tool
 *  emits: the reply is serialized with an indent of 2 (reply-ceiling.ts
 *  serializeUnderCeiling), each key on its own line after a newline, and
 *  a comma between keys (counted here, one per key). */
export function emittedSize(key: string, value: unknown): number {
  return JSON.stringify({ [key]: value }, null, 2).length - 2 + 1
}

/** The outcomes a lane with no summary reads as (D536). */
export const NO_SUMMARY_OUTCOMES: readonly string[] = [OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END]

/** D636: what the reply says when no row of the store matches the words. */
export const NOTHING_ANYWHERE =
  "Nothing matched anywhere in the store: not in this lane's rows, not in any subagent's trail, not in any other lane."

/** The way to search one lane of the list below, and to read a run (choice 2:
 *  the tools' existing doors, no new one: a lane's rows carry its agent id,
 *  which a metadata filter over the whole store reaches). */
export const SEARCH_ONE_LANE = 'treecontext_query with scope "all" and metadata_filter {"_writer_agent_id": "<the lane\'s id>"}'
export const readRunWords = (run: string): string => `treecontext_export with run "${run}"`

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

// ── The count line (D556, D631, D662) ──────────────────────────────

/** The line that ends every ordinary search reply of a session's own agent:
 *  how many subagent lanes have no summary, how many of those are not yet
 *  ended, and how to list them; at zero, that no lane lacks one. D748: for a
 *  caller whose session is known the lanes are those of its /clear chain
 *  (`'chain'`) and the line says so, and that the list reaches the whole
 *  store; a caller with no session id is counted store-wide (`'store'`).
 *  D1780: the lanes from before 0.1.0-beta.5 with no end on record are
 *  counted apart, never as not yet ended, and said only where there are
 *  any. */
export function countLine(lanes: readonly Pick<StoreLane, 'outcome'>[], scope: 'chain' | 'store' = 'store'): string {
  const without = lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY)
  const of = scope === 'chain' ? " of this session's chain" : ''
  if (without.length === 0) return `No subagent lane${of} lacks a summary.`
  const live = without.filter((l) => l.outcome === OUTCOME_LIVE).length
  const old = without.filter((l) => l.outcome === OUTCOME_NO_END).length
  const apart = old > 0 ? ` and ${String(old)} with no end recorded, from before 0.1.0-beta.5` : ''
  const reach = scope === 'chain' ? ' (the list reaches the whole store, not only this chain)' : ''
  return `${plural(without.length, 'subagent lane', 'subagent lanes')}${of} ${without.length === 1 ? 'has' : 'have'} no summary, ${String(live)} of them not yet ended${apart}; `
    + `list them${reach} with treecontext_query and ${LANE_LIST_PARAM}, narrowed by time, agent type, label, run or outcome.`
}

// ── Where else to look (D1925) ─────────────────────────────────────

/** What a lane is said to be while its registration still waits to be placed
 *  (`workflow_wait = 1`, D669): never described as started by the Agent tool. */
export const RUN_NOT_YET_KNOWN_DESC = 'a subagent whose run is not yet known'

/** The labels a run's lanes are given: the run's and each lane's, the
 *  client's words, or null where none is known. */
export interface RunLabels { run: string | null; lanes: ReadonlyMap<string, string | null> }

/** A lane of the trails the search left out. */
export interface TrailLane {
  run: string | null
  agent_id: string
  /** The writer its rows carry (`<type>@<id>` in a workflow, the type
   *  outside one), or a worker's role; null where neither is known. */
  writer: string | null
  /** D669: the lane's registration still waits to be placed. */
  waiting?: boolean
  /** The lane is a ticket-door worker's, and this is its session: every
   *  worker bears one `agent_id` (D1928). */
  worker_session?: string
}

/** What FlatStore.searchAside found to name; entries by id. */
export interface AsideNames {
  /** How many words of the search count (D1926). */
  of: number
  lanes: Array<{ lane: TrailLane; held: number; entry: string }>
  moreLanes: boolean
  words: Array<{ words: string[]; entry: string; place: Place; trail?: TrailLane; lane?: string }>
  moreWords: boolean
  tooCommon: string[]
  orientation: string[]
}

export const TRAILS_SAY = "Each of these trails holds an entry with more of the words searched for than any hit has; this search does not return a trail's entries."
export const MORE_TRAILS = 'More trails than these hold more of the words than any hit has: search with scope "all" to reach them.'
export const MORE_WORDS = 'Other rare words of this search are in no hit either: search for them alone.'
export const IN_THIS_LANE = "in this search's own lane, below the page"
export const IN_A_TRAIL = 'in a trail, which this search does not return'
export const inAnotherLane = (lane: string): string => `in another lane (${lane}), which a search with scope "all" reaches`

/** A lane's type as its writer names it: the part before `@<id>` in a
 *  workflow, the writer outside one; null for a default workflow subagent
 *  (choice 3: the type every default subagent shares says nothing). */
function typeOf(lane: TrailLane): string | null {
  const w = lane.writer
  if (w === null || w === '') return null
  const suffix = `@${lane.agent_id}`
  const type = w.endsWith(suffix) ? w.slice(0, -suffix.length) : w
  return type === WORKFLOW_SUBAGENT_AGENT_TYPE ? null : type
}

/** A lane as the reply names it: what it is, and the calls that reach it,
 *  ready to use. Ids and names printed as every line prints them (D1860). */
function laneNamed(lane: TrailLane, labelsOf: (run: string) => RunLabels): Record<string, unknown> {
  const worker = lane.worker_session !== undefined
  const id = printedId(worker ? lane.worker_session : lane.agent_id)
  const type = typeOf(lane)
  const label = lane.run !== null && !worker ? (labelsOf(lane.run).lanes.get(lane.agent_id) ?? null) : null
  const run = lane.run === null ? null : printedId(lane.run)
  return {
    [worker ? 'worker_session' : 'agent_id']: id,
    ...(type !== null ? { type: printedName(type, PRINTED_NAME_CHARS) } : {}),
    ...(label !== null ? { label: clientLabel(label) } : {}),
    ...(run !== null ? { run } : lane.waiting === true ? { run_not_yet_known: RUN_NOT_YET_KNOWN_DESC } : {}),
    search_lane: `treecontext_query with scope "all" and metadata_filter ${JSON.stringify({ [worker ? 'session_id' : '_writer_agent_id']: id })}`,
    ...(run !== null ? { read_run: readRunWords(run) } : {}),
  }
}

/** A word of the search as the reply gives it back: the caller's own, cut. */
const wordNamed = (word: string): string => printedId(word)

/** The words that count for nothing, in one sentence. */
function setAsideLine(names: AsideNames): string | null {
  const listed = (words: readonly string[]): string => words.slice(0, SET_ASIDE_LISTED).map((w) => `"${wordNamed(w)}"`).join(', ') + (words.length > SET_ASIDE_LISTED ? ' and others' : '')
  const parts = [
    ...(names.tooCommon.length > 0 ? [`${listed(names.tooCommon)} (too common in this store)`] : []),
    ...(names.orientation.length > 0 ? [`${listed(names.orientation)} (words of the session-start search)`] : []),
  ]
  return parts.length === 0 ? null : `Set aside, and counted in none of this: ${parts.join('; ')}.`
}
const SET_ASIDE_LISTED = 12

/**
 * The keys of the reply that name where else to look, or none where the
 * store found nothing to name. `labelsOf` is asked only for the runs of the
 * lanes named. `room` is what they may take in the emitted text
 * (SEARCH_ASIDE_LIMIT less the count line's emittedSize): the last word gives
 * way first, then the last lane, and the reply says there are more.
 */
export function composeNames(names: AsideNames | null, labelsOf: (run: string) => RunLabels, room: number): Record<string, unknown> {
  if (names === null) return {}
  const read = new Map<string, RunLabels>()
  const labels = (run: string): RunLabels => {
    let l = read.get(run)
    if (l === undefined) { l = labelsOf(run); read.set(run, l) }
    return l
  }
  const lanes = names.lanes.map((l) => {
    const { search_lane, read_run, ...who } = laneNamed(l.lane, labels)
    return {
      ...who, best_entry: printedId(l.entry), holds: `${String(l.held)} of the ${plural(names.of, 'word', 'words')}`, search_lane,
      ...(read_run !== undefined ? { read_run } : {}),
    }
  })
  const words = names.words.map((w) => ({
    words: w.words.slice(0, SET_ASIDE_LISTED).map(wordNamed), best_entry: printedId(w.entry),
    lies: w.place === 'lane' ? IN_THIS_LANE : w.place === 'trails' ? IN_A_TRAIL : inAnotherLane(printedName(w.lane, PRINTED_NAME_CHARS)),
    ...(w.trail !== undefined ? laneNamed(w.trail, labels) : {}),
  }))
  const aside = setAsideLine(names)
  let { moreLanes, moreWords } = names
  const build = (): Record<string, unknown> => ({
    ...(lanes.length > 0 ? { [TRAILS_KEY]: { says: TRAILS_SAY, lanes, ...(moreLanes ? { more: MORE_TRAILS } : {}) } } : {}),
    ...(words.length > 0 || (moreWords && lanes.length > 0) ? { [WORDS_KEY]: [...words, ...(moreWords ? [MORE_WORDS] : [])] } : {}),
    ...(aside !== null ? { [SET_ASIDE_KEY]: aside } : {}),
  })
  const size = (): number => Object.entries(build()).reduce((n, [k, v]) => n + emittedSize(k, v), 0)
  while (size() > room && lanes.length + words.length > 0) {
    if (words.length > 0) { words.pop(); moreWords = true } else { lanes.pop(); moreLanes = true }
  }
  return lanes.length + words.length === 0 ? {} : build()
}

// ── The list of lanes with no summary (D556) ──────────────────────

/** How the list is narrowed: a span of time the lane started in (unix
 *  seconds), its agent type, its label (the client's, as given), its run,
 *  and its outcome; and the page asked for. */
export interface LaneListFilter {
  after?: number
  before?: number
  agent_type?: string
  label?: string
  run?: string
  outcome?: string
  page?: number
}

const iso = (t: number | null): string | null => (t === null ? null : new Date(t * 1000).toISOString())

/**
 * The list of lanes with no summary, narrowed as asked, a page of
 * RUN_READ_PAGE at a time (choice 5: D522's page), oldest start first. Each
 * lane gives its id, its type, its label when known, its run, when it
 * started and ended, how many rows it holds and the outcome it reads as.
 * `labelsOf` is asked for a run's labels only where a lane of it is listed
 * or the label narrows the list; `rowsOf` only for the listed page.
 */
export function laneList(
  lanes: readonly StoreLane[], f: LaneListFilter,
  labelsOf: (run: string) => RunLabels, rowsOf: (lanes: readonly StoreLane[]) => ReadonlyMap<string, number>,
): Record<string, unknown> {
  if (f.outcome !== undefined && !NO_SUMMARY_OUTCOMES.includes(f.outcome)) {
    throw new Error(`outcome must be one of ${NO_SUMMARY_OUTCOMES.map((o) => `"${o}"`).join(', ')}: a lane that ended with a summary is not on this list.`)
  }
  const without = lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY)
  const labelOf = (l: StoreLane): string | null => (l.run !== null ? (labelsOf(l.run).lanes.get(l.agent_id) ?? null) : null)
  const hits = without.filter((l) =>
    (f.after === undefined || l.started_at >= f.after)
    && (f.before === undefined || l.started_at <= f.before)
    && (f.agent_type === undefined || l.agent_type === f.agent_type)
    && (f.run === undefined || l.run === f.run)
    && (f.outcome === undefined || l.outcome === f.outcome)
    && (f.label === undefined || labelOf(l) === f.label))
  const pages = Math.max(1, Math.ceil(hits.length / RUN_READ_PAGE))
  const page = Math.min(Math.max(1, f.page ?? 1), pages)
  const listed = hits.slice((page - 1) * RUN_READ_PAGE, page * RUN_READ_PAGE)
  const rows = rowsOf(listed)
  const out: Record<string, unknown> = {
    count: hits.length,
    of: without.length,
    page,
    pages,
    lanes: listed.map((l) => {
      const label = labelOf(l)
      return {
        agent_id: l.agent_id,
        type: l.agent_type,
        ...(label !== null ? { label: clientLabel(label) } : {}),
        run: l.run,
        started_at: iso(l.started_at),
        ended_at: iso(l.settled_at),
        rows: rows.get(laneRowKey(l)) ?? 0,
        outcome: l.outcome,
      }
    }),
  }
  if (page < pages) out['next'] = `pass page ${String(page + 1)} in ${LANE_LIST_PARAM} for the next ${String(RUN_READ_PAGE)}`
  out['walk_one'] = SEARCH_ONE_LANE
  return out
}
