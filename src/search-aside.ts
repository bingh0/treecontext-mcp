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
import { OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, type StoreLane } from './subagent-endings.js'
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
 *  as the characters of the two values serialized as the reply carries
 *  them. */
export const SEARCH_ASIDE_LIMIT = RESULT_LINE_LIMIT

/** The outcomes a lane with no summary reads as (D536). */
export const NO_SUMMARY_OUTCOMES: readonly string[] = [OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE]

/** D636: what the reply says when no row of the store matches the words. */
export const NOTHING_ANYWHERE =
  "Nothing matched anywhere in the store: not in this lane's rows, not in any subagent's trail, not in any other lane."

/** The way to search one lane, and to read a run (choice 2: the tools'
 *  existing doors, no new one: a lane's rows carry its agent id, which a
 *  metadata filter over the whole store reaches). */
export const SEARCH_ONE_LANE = 'treecontext_query with scope "all" and metadata_filter {"_writer_agent_id": "<the lane\'s id>"}'
export const readRunWords = (run: string): string => `treecontext_export with run "${run}"`

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`

// ── The count line (D556, D631, D662) ──────────────────────────────

/** The line that ends every ordinary search reply of a session's own agent:
 *  how many subagent lanes have no summary, how many of those are not yet
 *  ended, and how to list them; at zero, that no lane lacks one. */
export function countLine(lanes: readonly Pick<StoreLane, 'outcome'>[]): string {
  const without = lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY)
  if (without.length === 0) return 'No subagent lane lacks a summary.'
  const live = without.filter((l) => l.outcome === OUTCOME_LIVE).length
  return `${plural(without.length, 'subagent lane has', 'subagent lanes have')} no summary, ${String(live)} of them not yet ended; `
    + `list them with treecontext_query and ${LANE_LIST_PARAM}, narrowed by time, agent type, label, run or outcome.`
}

// ── The breadcrumbs (D553) ─────────────────────────────────────────

/** The matches one lane's trail holds that the search did not return. */
export interface TrailMatch {
  run: string | null
  agent_id: string
  /** The writer its rows carry (`<type>@<id>` in a workflow, the type
   *  outside one), or null. */
  writer: string | null
  matches: number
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

interface RunCrumb {
  run: string | null
  matches: number
  lanes: TrailMatch[]
}

/**
 * The breadcrumbs for the matches in subagents' trails the search did not
 * return, or null where there are none. `labelsOf` is asked only for the
 * runs whose lanes are named. `room` is what the breadcrumbs may take
 * (SEARCH_ASIDE_LIMIT less the count line). Runs come in order of their
 * matches, most first (choice 4); a run whose lanes cannot all be named is
 * counted, never half named, the run with the most lanes counted first;
 * runs past the room are counted together in one sentence.
 */
export function composeBreadcrumbs(matches: readonly TrailMatch[], labelsOf: (run: string) => RunLabels, room: number): Record<string, unknown> | null {
  if (matches.length === 0) return null
  const byRun = new Map<string, RunCrumb>()
  for (const m of matches) {
    const k = m.run ?? ''
    const c = byRun.get(k) ?? { run: m.run, matches: 0, lanes: [] }
    c.matches += m.matches
    c.lanes.push(m)
    byRun.set(k, c)
  }
  const runs = [...byRun.values()].sort((a, b) => b.matches - a.matches || String(a.run ?? '￿').localeCompare(String(b.run ?? '￿')))
  for (const r of runs) r.lanes.sort((a, b) => b.matches - a.matches || a.agent_id.localeCompare(b.agent_id))
  const total = runs.reduce((n, r) => n + r.matches, 0)
  const labels = new Map<string, RunLabels>()
  const labelOf = (run: string): RunLabels => {
    let l = labels.get(run)
    if (l === undefined) { l = labelsOf(run); labels.set(run, l) }
    return l
  }

  // A run whose lanes' ids alone would not fit is counted before its labels
  // are read: the run file of a run only counted is never opened.
  const bare = (m: TrailMatch): number => JSON.stringify({ agent_id: m.agent_id, matches: m.matches }).length + 1
  const named = new Set(runs.filter((r) => r.lanes.reduce((n, m) => n + bare(m), 0) <= room))
  let shown = runs.length
  const build = (): Record<string, unknown> => {
    const listed = runs.slice(0, shown)
    const rest = runs.slice(shown)
    const says = `${plural(total, "more match lies in a subagent's trail", "more matches lie in subagents' trails")}, which this search does not return: `
      + listed.map((r) => `${String(r.matches)} ${r.run === null ? 'outside any workflow run' : `in the workflow run "${r.run}"`}`).join(', ')
      + (rest.length > 0 ? `, and ${String(rest.reduce((n, r) => n + r.matches, 0))} in ${plural(rest.length, 'other run', 'other runs')} not listed here` : '')
      + '.'
    const out: Record<string, unknown> = { says }
    out['runs'] = listed.map((r) => {
      const e: Record<string, unknown> = {}
      if (r.run === null) e['outside_any_run'] = 'subagents the Agent tool started'
      else {
        e['run'] = r.run
        const label = named.has(r) ? labelOf(r.run).run : null
        if (label !== null) e['label'] = clientLabel(label)
      }
      e['matches'] = r.matches
      e['lanes_holding_a_match'] = r.lanes.length
      if (named.has(r)) {
        e['lanes'] = r.lanes.map((m) => {
          const lane: Record<string, unknown> = { agent_id: m.agent_id }
          const type = typeOf(m)
          if (type !== null) lane['type'] = type
          const label = r.run !== null ? (labelOf(r.run).lanes.get(m.agent_id) ?? null) : null
          if (label !== null) lane['label'] = clientLabel(label)
          lane['matches'] = m.matches
          return lane
        })
      } else {
        e['lanes'] = `counted, not named: ${plural(r.lanes.length, 'lane holds', 'lanes hold')} a match, too many to name here`
      }
      if (r.run !== null) e['read_run'] = readRunWords(r.run)
      return e
    })
    if (rest.length > 0) out['more_runs'] = `${plural(rest.length, 'more run holds', 'more runs hold')} ${plural(rest.reduce((n, r) => n + r.matches, 0), 'match', 'matches')} in subagents' trails, not listed here: search with scope "all" to reach them`
    out['search_one_lane'] = SEARCH_ONE_LANE
    out['read_one_lane'] = 'treecontext_export with writer set to the lane\'s id'
    return out
  }
  const size = (): number => JSON.stringify(build()).length
  while (size() > room && named.size > 0) {
    // The named run with the most lanes gives way to its count first.
    let most: RunCrumb | null = null
    for (const r of named) if (most === null || r.lanes.length > most.lanes.length) most = r
    named.delete(most!)
  }
  while (size() > room && shown > 1) shown--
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
        rows: rows.get(l.agent_id) ?? 0,
        outcome: l.outcome,
      }
    }),
  }
  if (page < pages) out['next'] = `pass page ${String(page + 1)} in ${LANE_LIST_PARAM} for the next ${String(RUN_READ_PAGE)}`
  out['walk_one'] = SEARCH_ONE_LANE
  return out
}
