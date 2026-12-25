/**
 * The session-start packet's section on workflow runs (D491, D529, D539,
 * D584, D643): the runs still open after a /clear, and the runs stopped
 * unfinished since the last session.
 *
 * Every fact comes from the one census (workflow-run-census.ts) that the
 * line beside a result and a reader's read of a run come from, so the packet
 * and the read cannot disagree. Nothing here reads a lane a second way.
 *
 * Words: a subagent with no stop event is "not yet ended", never "running",
 * since the journal knows that no stop has come and not that work goes on
 * (D529); a run's label is the client's, quoted and marked; the journal
 * never says "paused" or "waiting" of a run. The client's own status word
 * for a run is not passed on: no recording holds one other than "running"
 * (choice 1, in the unit's report).
 *
 * Order of giving way (D643, D539), inside compose(): every subagent not
 * yet ended is named; when that would pass the room, the named subagents
 * give way to counts (the runs heard from most recently keep theirs
 * longest); when the runs' own lines with their counts still do not fit,
 * the runs heard from most recently are named with their counts and the
 * others give way to one line.
 */
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { readWorkflowRuns } from './field-check.js'
import { placedLaneOf } from './persistence/lane-scope.js'
import { readRunCensus, type RunCensus } from './workflow-run-census.js'
import { quoteClientText } from './workflow-result-line.js'
import { CLIENT_WORDS_MARK, OUTCOME_NO_END, OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY } from './subagent-endings.js'
import { WORKFLOW_LABEL_KEY } from './workflow-runs.js'
import { heardAt } from './heard-at.js'
import { printedId, printedName, PRINTED_NAME_CHARS } from './packet-limit.js'

export { heardAt }
import { registryChainOf, type RegistryHandle } from './persistence/session-registry.js'
import { movedFromOf } from './fork-owner.js'
import { lateRuns } from './persistence/outage.js'

type Db = DatabaseType

/** One run, as the packet needs it. */
export interface PacketRun {
  run: string
  label: string | null
  total: number
  /** Every subagent with no stop event yet, oldest start first, each with the label the client's run file gave it. */
  notYetEnded: Array<{ id: string; label: string | null }>
  noStop: number
  /** Of `notYetEnded`, those from before 0.1.0-beta.5 (D1780): the packet's
   *  line and the status's entry count them apart (D1849). */
  noEnd?: ReadonlySet<string>
  /** When the journal last heard from any of the run's subagents, or null. */
  lastHeard: number | null
  /** Lanes that wait for their run and may be this run's: counted in none (D669). */
  notYetKnown?: number
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`

function labelWords(label: string | null): string {
  return label === null ? 'label unknown' : `label ${quoteClientText(label)}, ${CLIENT_WORDS_MARK}`
}

function packetRunOf(census: RunCensus): PacketRun {
  const label = census.open?.metadata[WORKFLOW_LABEL_KEY]
  return {
    run: census.run,
    label: typeof label === 'string' && label !== '' ? label : null,
    total: census.subagents.length,
    notYetEnded: census.subagents.filter((s) => s.outcome === 'live' || s.outcome === 'no-end').map((s) => ({ id: s.id, label: s.label })),
    noEnd: new Set(census.subagents.filter((s) => s.outcome === 'no-end').map((s) => s.id)),
    noStop: census.lanes.filter((l) => l.outcome === OUTCOME_NO_STOP).length,
    lastHeard: census.lastHeard,
    notYetKnown: census.notYetKnown,
  }
}

/** The runs of this /clear chain that are still open, heard from most
 *  recently first (D643's order for what gives way: the stuck ones last). */
export function openRunsOf(db: Db, treeId: number | null, chain: readonly string[]): PacketRun[] {
  const inChain = new Set(chain)
  const reading = readWorkflowRuns(db as unknown as Parameters<typeof readWorkflowRuns>[0], { session: (id) => id !== null && inChain.has(id), treeId })
  const runs = reading.open.map((run) => packetRunOf(readRunCensus(db as unknown as RegistryHandle, run, { treeId })))
  return runs.sort((a, b) => (b.lastHeard ?? -Infinity) - (a.lastHeard ?? -Infinity) || a.run.localeCompare(b.run))
}

const READ_LINE = "Read a run: treecontext_export with run set to its id; one subagent's lane: treecontext_export with writer set to its id."

function heardWords(r: PacketRun, nowSec: number): string {
  return r.lastHeard === null ? 'the journal has heard from none of its subagents' : `last heard from at ${heardAt(r.lastHeard, nowSec)}`
}

/** The run as the packet's words and the status's entry give it (D1780,
 *  D1849): the lanes from before 0.1.0-beta.5 are not among the not yet
 *  ended. */
function packetShown(r: PacketRun): PacketRun {
  return { ...r, notYetEnded: r.notYetEnded.filter((s) => r.noEnd?.has(s.id) !== true) }
}

function runLine(r: PacketRun, nowSec: number): string {
  const old = r.noEnd?.size ?? 0
  const ended = r.total - r.notYetEnded.length - old
  const apart = old > 0 ? `, ${old} with no end recorded (from before 0.1.0-beta.5)` : ''
  return `Workflow run ${quoteClientText(r.run)} (${labelWords(r.label)}), still open: ${plural(r.total, 'subagent')}, ${ended} ended, ${r.notYetEnded.length} not yet ended${apart}, ${r.noStop} gave no stop; ${heardWords(r, nowSec)}.${(r.notYetKnown ?? 0) > 0 ? ` ${plural(r.notYetKnown!, 'lane')} whose run is not yet known may be its own, counted in none.` : ''}`
}

function pointer(s: { id: string; label: string | null }): string {
  const id = printedId(s.id)
  return s.label === null ? id : `${id} (${quoteClientText(s.label)}, ${CLIENT_WORDS_MARK})`
}

/** The names part of a run's line when `k` of its subagents not yet ended are named. */
function namesPart(r: PacketRun, k: number): string {
  const n = r.notYetEnded.length
  if (n === 0 || k === 0) return ''
  const named = r.notYetEnded.slice(0, k).map(pointer).join(', ')
  return ` Not yet ended: ${named}${k < n ? `, and ${n - k} more counted and not named` : ''}.`
}

/** How many of a run's subagents not yet ended may be named in `budget`
 *  characters of names part (the most that fit, in turn, oldest first). */
function namesThatFit(r: PacketRun, budget: number): number {
  const n = r.notYetEnded.length
  let best = 0
  let len = ' Not yet ended: '.length
  for (let k = 1; k <= n; k++) {
    len += pointer(r.notYetEnded[k - 1]!).length + (k > 1 ? 2 : 0)
    const total = len + (k < n ? `, and ${n - k} more counted and not named`.length : 0) + 1
    if (total <= budget) best = k
    else if (len > budget) break
  }
  return best
}

const lineLen = (lines: readonly string[]): number => lines.reduce((m, l) => m + l.length + 1, 0)

/**
 * The section, in `room` characters (each line counted with its newline):
 * one line to a run, then the one line saying how to read a run. The room
 * is never a reason to drop the counts of the runs it can show, nor to
 * leave the section empty: the run heard from most recently is always named
 * with its counts (D539: a run is not dropped to make room).
 */
export function composeRunsSection(all: readonly PacketRun[], room: number, nowSec: number): string[] {
  const runs = all.map(packetShown)
  if (runs.length === 0) return []
  const base = (r: PacketRun): string => runLine(r, nowSec)
  const full = [...runs.map((r) => base(r) + namesPart(r, r.notYetEnded.length)), READ_LINE]
  if (lineLen(full) <= room) return full

  // The named subagents give way to counts, a run at a time from the one
  // heard from least recently, while the runs' own lines still all fit.
  const baseLines = runs.map(base)
  const more = (hidden: readonly PacketRun[]): string => {
    const heard = hidden.map((r) => r.lastHeard).filter((t): t is number => t !== null)
    const oldest = heard.length > 0 ? `the oldest of them last heard from at ${heardAt(Math.min(...heard), nowSec)}` : 'the journal has heard from none of them'
    return `${plural(hidden.length, 'more run')} still open, ${oldest}; the status lists them.`
  }
  let shown = runs.length
  while (shown > 1 && lineLen([...baseLines.slice(0, shown), ...(shown < runs.length ? [more(runs.slice(shown))] : []), READ_LINE]) > room) shown--
  const hidden = runs.slice(shown)
  const lines = baseLines.slice(0, shown)
  const fixed = [...lines, ...(hidden.length > 0 ? [more(hidden)] : []), READ_LINE]
  let left = room - lineLen(fixed)
  // Names in turn, run by run, in what is left.
  for (let i = 0; i < shown && left > 0; i++) {
    const r = runs[i]!
    const k = namesThatFit(r, left)
    if (k > 0) {
      const extra = namesPart(r, k)
      lines[i] = lines[i]! + extra
      left -= extra.length
    }
  }
  return [...lines, ...(hidden.length > 0 ? [more(hidden)] : []), READ_LINE]
}

// ── Runs stopped unfinished since the last session (D519, D528, D643) ──

const STOPPED_CARRIED_PREFIX = 'packet_stopped_run:'
/** A packet carries at most this many such lines, each one line; the rest are counted in one (choice 3). */
export const STOPPED_LINES_MAX = 5

/** A reader of runs that keeps the launches of one lane (`main` or
 *  `worktree:<name>`), read from each launching session's registration
 *  (D519: the next session started in that checkout). A lane of null
 *  keeps every launch (a status that cannot place its caller). */
function laneKeeper(db: Db, lane: string | null): (sessionId: string | null) => boolean {
  const memo = new Map<string, string | null>()
  return (id) => {
    if (lane === null) return true
    if (id === null) return false
    if (!memo.has(id)) memo.set(id, placedLaneOf(db as unknown as RegistryHandle, id))
    return memo.get(id) === lane
  }
}

/**
 * One line each for the runs of the starting session's checkout (its lane,
 * and the namespace the census reads, D519) the client's list of background
 * tasks stopped naming, or that stopped with their session (D519, D528), with
 * no result since an earlier packet, and a count
 * of those past STOPPED_LINES_MAX. A run is carried once: marked in the
 * store's config at this packet. A session the registry does not place
 * takes none. Lines are outside what gives way.
 */
export function takeStoppedRunLines(db: Db, treeId: number | null, lane: string | null): string[] {
  if (lane === null) return []
  const reading = readWorkflowRuns(db as unknown as Parameters<typeof readWorkflowRuns>[0], { session: laneKeeper(db, lane), treeId })
  const get = db.prepare('SELECT 1 FROM store_config WHERE key = ?')
  const fresh = reading.stopped.filter((s) => readRunCensus(db as unknown as RegistryHandle, s.run, { treeId }).open !== null || treeId === null)
    .filter((s) => get.get(`${STOPPED_CARRIED_PREFIX}${s.run}:${String(s.at)}`) === undefined)
  const out: string[] = []
  for (const s of fresh.slice(0, STOPPED_LINES_MAX)) {
    const census = readRunCensus(db as unknown as RegistryHandle, s.run, { treeId })
    const r = packetRunOf(census)
    const summary = census.lanes.filter((l) => l.outcome === OUTCOME_WITH_SUMMARY).length
    const noSummary = census.lanes.filter((l) => l.outcome === OUTCOME_NO_SUMMARY).length
    // D712: how it stopped, where the store knows: the client's list
    // dropped it, or it stopped with its session (D519, D528).
    const how = s.withSession !== undefined
      ? `stopped unfinished with its session: ${printedName(s.withSession, PRINTED_NAME_CHARS)}, and no result arrived; `
      : 'stopped unfinished: the client\'s list of background tasks stopped naming it and no result arrived; '
    out.push(
      `Workflow run ${quoteClientText(s.run)} (${labelWords(r.label)}) ${how}`
      + `${plural(r.total, 'subagent')}, ${summary} ended with a summary, ${noSummary} stopped leaving no summary, ${r.noStop} ended without a stop event. `
      + `Read the run: treecontext_export with run ${quoteClientText(s.run)}.`,
    )
  }
  if (fresh.length > STOPPED_LINES_MAX) out.push(`…and ${fresh.length - STOPPED_LINES_MAX} more runs stopped unfinished; the status lists them.`)
  const mark = db.prepare('INSERT OR IGNORE INTO store_config (key, value) VALUES (?, ?)')
  for (const s of fresh.slice(0, STOPPED_LINES_MAX)) mark.run(`${STOPPED_CARRIED_PREFIX}${s.run}:${String(s.at)}`, String(Date.now() / 1000))
  return out
}

// ── Runs whose record was completed late (D588) ──

/** A packet carries at most this many completed-late lines, the rest
 *  counted in one (choice 4, bounded so the packet's lines that never give
 *  way stay under the client's cap beside the chapter and bookmark whole). */
export const LATE_LINES_MAX = 2

/**
 * One line each for the runs of the starting session's checkout whose
 * result arrived while the journal could not write its store, so that the
 * run was closed only when it could, at the result's moment (D588): the
 * record was completed late, and how many events of the outage were lost
 * where any were (persistence/outage.ts). Read only: the caller marks the
 * runs told (lateRunTold) once the packet carrying the lines is emitted,
 * so a packet that fails to be built leaves them to the next. Outside what
 * gives way, as the runs stopped unfinished. A session the registry does
 * not place takes none.
 */
export function lateRunLines(db: Db, lane: string | null, sessionId?: string): { lines: string[]; runs: string[] } {
  if (lane === null) return { lines: [], runs: [] }
  const keep = laneKeeper(db, lane)
  // D904: a run a fork's link moved away from the starting session's
  // conversation is the fork's, told to it and never to the original's
  // start. With no fork link nothing is moved and every run of the lane is
  // kept, as before forks.
  const line = sessionId !== undefined ? new Set(registryChainOf(db as unknown as RegistryHandle, sessionId)) : null
  const movedAway = (owner: string): boolean => line !== null && !line.has(owner)
    && movedFromOf(db as unknown as RegistryHandle, [owner]).some((s) => line.has(s))
  const late = lateRuns(db).filter((r) => keep(r.session) && !movedAway(r.session))
  const lines: string[] = []
  const told = late.slice(0, LATE_LINES_MAX)
  for (const r of told) {
    const census = readRunCensus(db as unknown as RegistryHandle, r.run, { treeId: null })
    const lost = census.down?.lost ?? 0
    lines.push(
      `The record of workflow run ${quoteClientText(r.run)} was completed late`
      + (lost > 0 ? ` with ${plural(lost, 'event')} lost, marked as gaps in their lanes` : '')
      + `: its result arrived at ${new Date(r.resultAt * 1000).toISOString()} while the journal could not write its store; treecontext_export with run ${quoteClientText(r.run)} reads it.`,
    )
  }
  if (late.length > LATE_LINES_MAX) lines.push(`…and ${late.length - LATE_LINES_MAX} more runs whose record was completed late; the status lists the runs.`)
  return { lines, runs: told.map((r) => r.run) }
}

// ── The status's list of runs (D584, D643: the packet's one lines point here) ──

/** The runs of each kind the status names; the rest are counted. */
export const STATUS_RUNS_MAX = 10

/** The status's reading of the workflow runs of the caller's lane (every
 *  lane when `lane` is undefined): the runs still open and the runs stopped
 *  unfinished, each one bounded entry from the same census as the packet. */
export function runsForStatus(db: Db, treeId: number | null, lane: string | undefined, nowSec: number): Record<string, unknown> | null {
  const reading = readWorkflowRuns(db as unknown as Parameters<typeof readWorkflowRuns>[0], { session: laneKeeper(db, lane ?? null), treeId })
  if (reading.open.length === 0 && reading.stopped.length === 0) return null
  const entry = (run: string, state: 'open' | 'stopped unfinished', at: number | null, withSession?: string): Record<string, unknown> => {
    const all = packetRunOf(readRunCensus(db as unknown as RegistryHandle, run, { treeId }))
    // D1849: the lanes from before 0.1.0-beta.5 apart, as the packet's line
    // and the read of the run give them.
    const r = packetShown(all)
    const old = r.noEnd?.size ?? 0
    return {
      run, state,
      label: r.label === null ? 'label unknown' : { text: quoteClientText(r.label), mark: CLIENT_WORDS_MARK },
      subagents: r.total, ended: r.total - r.notYetEnded.length - old, not_yet_ended: r.notYetEnded.length, ...(old > 0 ? { [OUTCOME_NO_END]: old } : {}), gave_no_stop: r.noStop,
      last_heard: r.lastHeard === null ? 'the journal has heard from none of its subagents' : heardAt(r.lastHeard, nowSec),
      // D712: how it stopped, where the store knows (D519, D528).
      ...(at !== null && withSession === undefined ? { client_list_stopped_naming_it: heardAt(at, nowSec) } : {}),
      ...(at !== null && withSession !== undefined ? { stopped_with_its_session: heardAt(at, nowSec), noticed_by: withSession } : {}),
    }
  }
  const heardOf = new Map(reading.open.map((run) => [run, packetRunOf(readRunCensus(db as unknown as RegistryHandle, run, { treeId })).lastHeard ?? -Infinity] as const))
  const openRuns = [...reading.open].sort((a, b) => heardOf.get(b)! - heardOf.get(a)! || a.localeCompare(b))
  const stopped = [...reading.stopped].sort((a, b) => b.at - a.at || a.run.localeCompare(b.run))
  return {
    ...(openRuns.length > 0 ? { open: openRuns.slice(0, STATUS_RUNS_MAX).map((r) => entry(r, 'open', null)) } : {}),
    ...(openRuns.length > STATUS_RUNS_MAX ? { more_open: `${openRuns.length - STATUS_RUNS_MAX} more runs still open, the least recently heard from, not named here; treecontext_export with run reads one` } : {}),
    ...(stopped.length > 0 ? { stopped_unfinished: stopped.slice(0, STATUS_RUNS_MAX).map((s) => entry(s.run, 'stopped unfinished', s.at, s.withSession)) } : {}),
    ...(stopped.length > STATUS_RUNS_MAX ? { more_stopped_unfinished: `${stopped.length - STATUS_RUNS_MAX} more runs stopped unfinished, the least recently stopped, not named here; treecontext_export with run reads one` } : {}),
    read: 'treecontext_export with run set to a run\'s id reads it; the label is the client\'s words; a subagent with no stop event is "not yet ended"',
  }
}
