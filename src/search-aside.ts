/**
 * What an ordinary search reply carries beside its hits for a session's own
 * agent (features/journal-workflow-reading.feature; rulings D553 amending
 * D551, D556, D636, D662, D590, D646):
 *
 *  - the breadcrumbs (D553): how many more matches lie in the subagents'
 *    trails the lane's search cut (D374: a helper's trail is never a lane's
 *    hit), in which runs and in which lanes, each lane by its id and its
 *    label when known, with the way to search one lane and the way to read
 *    the run; lanes too many for the reply are counted for their run;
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
import { OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END, RUN_NOT_YET_KNOWN, laneRowKey, type StoreLane } from './subagent-endings.js'
import { WORKFLOW_SUBAGENT_AGENT_TYPE } from './persistence/session-registry.js'

/** The query tool's parameter that asks for the list of lanes with no
 *  summary, and the reply key of the line that counts them. */
export const LANE_LIST_PARAM = 'list_lanes_with_no_summary'
export const COUNT_LINE_KEY = 'lanes_with_no_summary'
export const BREADCRUMBS_KEY = 'trails'
export const NOTHING_KEY = 'nothing_matched'

/** Choice 1: the breadcrumbs and the count line together stay within the
 *  one number that governs everything treecontext adds to a conversation
 *  unasked (D642's {3000}, the line beside a result's limit, D630): D553
 *  leaves the size at which names give way to "the reply's existing limit",
 *  and this is the limit the journal holds its own additions to. Measured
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

/** D1913: what the workers' group of the breadcrumbs counts, and the way to
 *  search one: a worker's lane is its session. */
export const WORKERS_DESC = "workers that treecontext run started: only Claude Code's summary at a worker's own compaction is counted, no other entry of its trail"
export const SEARCH_ONE_WORKER = 'treecontext_query with scope "all" and metadata_filter {"session_id": "<the worker\'s session_id>"}'

/** The way to search one lane, and to read a run (choice 2: the tools'
 *  existing doors, no new one: a lane's rows carry its agent id, which a
 *  metadata filter over the whole store reaches). */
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

// ── The breadcrumbs (D553) ─────────────────────────────────────────

/** What a breadcrumb group holds when its lanes still wait to be placed
 *  (`workflow_wait = 1`, D669): never described as started by the Agent tool. */
export const RUN_NOT_YET_KNOWN_DESC = 'subagents whose run is not yet known'

/** The matches one lane's trail holds that the search did not return. */
export interface TrailMatch {
  run: string | null
  agent_id: string
  /** The writer its rows carry (`<type>@<id>` in a workflow, the type
   *  outside one), or null. */
  writer: string | null
  matches: number
  /** D669: the lane's registration still waits to be placed (`workflow_wait = 1`),
   *  so its run is not yet known; grouped apart from Agent-tool lanes. */
  waiting?: boolean
  /** D1913: the match is the client's summary of a ticket-door worker's own
   *  conversation, and this is the worker's session, its lane (every worker
   *  bears one `agent_id`); `writer` is the worker's role. */
  worker_session?: string
}

/** The labels a run's breadcrumbs give: the run's and each lane's, the
 *  client's words, or null where none is known. */
export interface RunLabels { run: string | null; lanes: ReadonlyMap<string, string | null> }

/** A lane's type as its writer names it: the part before `@<id>` in a
 *  workflow, the writer outside one; null for a default workflow subagent
 *  (choice 3: the type every default subagent shares says nothing). */
function typeOf(m: TrailMatch): string | null {
  const w = m.writer
  if (w === null || w === '') return null
  const suffix = `@${m.agent_id}`
  const type = w.endsWith(suffix) ? w.slice(0, -suffix.length) : w
  return type === WORKFLOW_SUBAGENT_AGENT_TYPE ? null : type
}

/** The parts of the sentence that counts what is not listed: the runs
 *  past the room are runs; the lanes whose run is not yet known and those
 *  outside any run are not, and are never counted as one. */
function restParts(rest: readonly RunCrumb[]): string[] {
  const parts: string[] = []
  const runs = rest.filter((r) => r.run !== null)
  if (runs.length > 0) parts.push(`${String(runs.reduce((n, r) => n + r.matches, 0))} in ${plural(runs.length, 'other run', 'other runs')}`)
  const waiting = rest.filter((r) => r.run === null && r.waiting)
  if (waiting.length > 0) parts.push(`${String(waiting.reduce((n, r) => n + r.matches, 0))} with ${RUN_NOT_YET_KNOWN}`)
  const workers = rest.filter((r) => r.workers)
  if (workers.length > 0) parts.push(`${String(workers.reduce((n, r) => n + r.matches, 0))} ${IN_WORKERS}`)
  const outside = rest.filter((r) => r.run === null && !r.waiting && !r.workers)
  if (outside.length > 0) parts.push(`${String(outside.reduce((n, r) => n + r.matches, 0))} outside any workflow run`)
  return parts
}

const IN_WORKERS = "in the compaction summaries of workers"

interface RunCrumb {
  run: string | null
  waiting: boolean
  /** D1913: the group of the workers' compaction summaries. */
  workers: boolean
  matches: number
  lanes: TrailMatch[]
}

/**
 * The breadcrumbs for the matches in subagents' trails the search did not
 * return, or null where there are none. `labelsOf` is asked only for the
 * runs whose lanes are named. `room` is what the breadcrumbs may take
 * in the emitted text (SEARCH_ASIDE_LIMIT less the count line's emittedSize).
 * Runs come in order of their matches, most first (choice 4), as many as
 * fit counted; each is then named while its lanes fit, in that order, a run
 * whose lanes cannot all be named staying counted, never half named; runs
 * past the room are counted together in one sentence.
 */
export function composeBreadcrumbs(matches: readonly TrailMatch[], labelsOf: (run: string) => RunLabels, room: number): Record<string, unknown> | null {
  if (matches.length === 0) return null
  const byRun = new Map<string, RunCrumb>()
  for (const m of matches) {
    const waiting = m.run === null && m.waiting === true
    const workers = m.worker_session !== undefined
    const k = workers ? 'k:' : m.run !== null ? `r:${m.run}` : waiting ? 'w:' : 'o:'
    const c = byRun.get(k) ?? { run: m.run, waiting, workers, matches: 0, lanes: [] }
    c.matches += m.matches
    c.lanes.push(m)
    byRun.set(k, c)
  }
  // On a tie in matches: the named runs first (by name), then the lanes
  // whose run is not yet known, then those outside any run, then the
  // workers; the last three are groups of lanes, not runs.
  const rank = (r: RunCrumb): number => (r.run !== null ? 0 : r.waiting ? 1 : r.workers ? 3 : 2)
  const runs = [...byRun.values()].sort((a, b) => b.matches - a.matches || rank(a) - rank(b) || (a.run ?? '').localeCompare(b.run ?? ''))
  for (const r of runs) r.lanes.sort((a, b) => b.matches - a.matches || a.agent_id.localeCompare(b.agent_id) || (a.worker_session ?? '').localeCompare(b.worker_session ?? ''))
  const total = runs.reduce((n, r) => n + r.matches, 0)
  const [ofSubagents, ofWorkers] = [runs.some((r) => !r.workers), runs.some((r) => r.workers)]
  const lies = !ofWorkers
    ? plural(total, "more match lies in a subagent's trail", "more matches lie in subagents' trails")
    : !ofSubagents
      ? plural(total, "more match lies in a worker's trail", "more matches lie in workers' trails")
      : plural(total, '', "more matches lie in subagents' and workers' trails")
  const labels = new Map<string, RunLabels>()
  const labelOf = (run: string): RunLabels => {
    let l = labels.get(run)
    if (l === undefined) { l = labelsOf(run); labels.set(run, l) }
    return l
  }

  // Which runs are named, and which of those have their labels read: a
  // run is named bare first and its labels read only once its bare names
  // fit, so the run file of a run only counted is never opened.
  const named = new Set<RunCrumb>()
  const labelled = new Set<RunCrumb>()
  let shown = runs.length
  const build = (): Record<string, unknown> => {
    const listed = runs.slice(0, shown)
    const rest = runs.slice(shown)
    const says = `${lies}, which this search does not return: `
      + listed.map((r) => `${String(r.matches)} ${r.run !== null ? `in the workflow run "${r.run}"` : r.waiting ? `with ${RUN_NOT_YET_KNOWN}` : r.workers ? IN_WORKERS : 'outside any workflow run'}`).join(', ')
      + (rest.length > 0 ? `, and ${restParts(rest).join(', ')} not listed here` : '')
      + '.'
    const out: Record<string, unknown> = { says }
    out['runs'] = listed.map((r) => {
      const e: Record<string, unknown> = {}
      if (r.run === null) {
        if (r.waiting) e['run_not_yet_known'] = RUN_NOT_YET_KNOWN_DESC
        else if (r.workers) e['workers'] = WORKERS_DESC
        else e['outside_any_run'] = 'subagents the Agent tool started'
      } else {
        e['run'] = r.run
        const label = labelled.has(r) ? labelOf(r.run).run : null
        if (label !== null) e['label'] = clientLabel(label)
      }
      e['matches'] = r.matches
      e['lanes_holding_a_match'] = r.lanes.length
      if (named.has(r)) {
        e['lanes'] = r.lanes.map((m) => {
          const lane: Record<string, unknown> = m.worker_session !== undefined ? { session_id: m.worker_session } : { agent_id: m.agent_id }
          const type = typeOf(m)
          if (type !== null) lane['type'] = type
          const label = r.run !== null && labelled.has(r) ? (labelOf(r.run).lanes.get(m.agent_id) ?? null) : null
          if (label !== null) lane['label'] = clientLabel(label)
          lane['matches'] = m.matches
          return lane
        })
      } else {
        e['lanes'] = `counted, not named: ${plural(r.lanes.length, 'lane holds', 'lanes hold')} a match, too many to name here`
      }
      if (r.run !== null) e['read_run'] = readRunWords(r.run)
      if (r.workers) {
        e['search_one_worker'] = SEARCH_ONE_WORKER
        e['read_one_role'] = "treecontext_export with writer set to the worker's type: the trail of every worker of that role"
      }
      return e
    })
    if (rest.length > 0) {
      const realRuns = rest.filter((r) => r.run !== null)
      const other = rest.length - realRuns.length
      const trailsOf = rest.some((r) => r.workers) ? "subagents' and workers' trails" : "subagents' trails"
      const held = (rs: readonly RunCrumb[]): number => rs.reduce((n, r) => n + r.matches, 0)
      out['more_runs'] = realRuns.length > 0
        ? `${plural(realRuns.length, 'more run holds', 'more runs hold')} ${plural(held(realRuns), 'match', 'matches')}${other > 0 ? ` (and ${plural(held(rest) - held(realRuns), 'match', 'matches')} more in lanes outside a known run)` : ''} in ${trailsOf}, not listed here: search with scope "all" to reach them`
        : `${plural(held(rest), 'more match', 'more matches')} in lanes outside a known run, in ${trailsOf}, not listed here: search with scope "all" to reach them`
    }
    if (!ofSubagents) return out
    out['search_one_lane'] = SEARCH_ONE_LANE
    out['read_one_lane'] = 'treecontext_export with writer set to the lane\'s id'
    return out
  }
  const size = (): number => emittedSize(BREADCRUMBS_KEY, build())
  // How many runs are listed at all, every one counted: the most that fit
  // (the size grows with each run listed), found by halving.
  let lo = 1
  let hi = runs.length
  while (lo < hi) {
    shown = Math.ceil((lo + hi) / 2)
    if (size() <= room) lo = shown
    else hi = shown - 1
  }
  shown = lo
  // Then each listed run is named while it fits, in the listed order (a
  // run too many to name stays counted, never half named), and its labels
  // read only when its bare names fit.
  for (const r of runs.slice(0, shown)) {
    named.add(r)
    if (size() > room) { named.delete(r); continue }
    if (r.run === null) continue
    labelled.add(r)
    if (size() > room) { labelled.delete(r); named.delete(r) }
  }
  return build()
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
