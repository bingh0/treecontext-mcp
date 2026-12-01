/**
 * The handoff import rule (features/journal-handoff.feature, rulings D151,
 * D164, D165, D184, D206).
 *
 * A handoff file crosses a trust boundary: the shared repository, which
 * anyone with push access can edit. So an imported entry is marked by the
 * IMPORTER — the file it came from, who imported it, when — and the file's
 * own claims about who wrote the entry, which session it belonged to, and
 * what it supersedes are kept on the entry as data under
 * `_handoff_claims`, never trusted as identity (D165). The entry keeps the
 * sender's own `created_at` (D151, D184: the event's moment, never
 * corrected) and lands in a lane of its own, keyed from the sender's
 * claimed session behind a `handoff:` prefix, so it can never join the
 * receiver's self (D206). A supersession the file claims becomes a
 * reference only (D165, D169): the target's flags are never touched.
 *
 * Pure functions over metadata; the import loop itself lives in
 * FlatStore.importJson, where the store-wide identity check (D164) runs.
 */
import { type Stats, closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sessionOf, NO_SESSION } from './dedup-identity.js'
import { WRITER_STAMP_KEYS } from './persistence/session-registry.js'
import { SUBAGENT_SUMMARY_KIND, LEG_REGISTRATION_KEY, FIRST_MOMENT_KIND, WORKFLOW_SUMMARY_CLAIM, WORKFLOW_RUN_STATE_KIND } from './run-kinds.js'
import type { RunByWording } from './run-by.js'
import { charactersOf } from './characters.js'
import { runReadOf, lanesReadingOf, RUN_READ_LIST_LIMIT, THIS_STORE_ONLY_WORDS, type RunRead } from './run-read.js'
import type { RunCensus } from './workflow-run-census.js'
import { FIRST_MOMENTS_NOTE, doorLineNote, errorTailNote, firstMomentLegName, summaryLegName, type RunForm } from './run-export.js'
import { PROMPT_FOUND_NOTE } from './subagent-endings.js'
import { runLineOf, leftOutSentence, repliesSentence } from './workflow-handoff.js'

/** Where an import came from and who ran it — the importer's own marks. */
export interface HandoffSource {
  /** The handoff file's name as the importer gave it (the import label). */
  file: string
  /** The file's own claim of who exported it (its `exported_by` field),
   *  shown in the packet as the sender and kept as the file's claim. */
  sender: string | null
  /** The importing session, when the server could resolve it. */
  importer: string | null
}

/** The prefix of an imported entry's lane key. A real session id never
 *  carries it, so an imported entry can never join the receiver's self. */
export const HANDOFF_LANE_PREFIX = 'handoff:'

/**
 * Keys whose values are claims of identity, authorship, provenance,
 * supersession or pointer state. On import they move into
 * `_handoff_claims` and leave the entry's top level, where the store's own
 * readers would otherwise take them as fact: the session keys decide the
 * lane, `_writer`/`agent_*` name a writer, the merge and handoff keys name
 * a provenance, `supersedes`/`superseded_by` name a supersession the
 * importer never performed, and `next_session`/`status` say what was a
 * live pointer in the SENDER's store — a receiver's resume pointers are
 * its own (D206). Every key under the `_cc_session`, `_relied` and
 * `_handoff_` prefixes is a claim too: session attribution evidence,
 * reliance bookkeeping and earlier importers' marks all describe the
 * sender's store, not this one. Everything else in the file's metadata
 * (`kind`, `role`, `source`, `tool_name`, `refs`, …) describes the entry
 * and stays, because search attributes by it.
 */
export const HANDOFF_CLAIM_KEYS: readonly string[] = [
  'session_id', '_session_id',
  '_writer', 'agent_id', 'agent_type', 'author', '_namespace',
  '_merge_label', '_merged_from_node_id', '_merge_source_store',
  'supersedes', 'superseded_by', 'superseded_at',
  'next_session', 'status',
  // The over-cap mark is the store's own (D321, D359): a file's copy is a
  // claim about the sender's store, shown as one.
  '_over_cap',
  // A leg's registration crosses stores as one row of a run's export
  // (run-export.ts): its facts are the sender's claim about a leg that ran
  // there (D310, D343), counted by the run's facts, never a registration here.
  LEG_REGISTRATION_KEY,
  // The sender's stamps and trace (D293, D343, D360): which writer the
  // sender's store stamped and how sure it was, the door and identity it
  // recorded, its directory, parent, worktree and branch, the number it gave
  // a checkpoint, what it said superseded one and who named it, whether a
  // run row's `by` waited for an echo, and a cap refusal kept on its
  // registration. Evidence about the sender's store, kept as the file's
  // claim and never read here as a stamp this store made.
  ...WRITER_STAMP_KEYS,
  '_cap_refused',
  // The exporting store's reading of a workflow subagent's summary, briefed
  // or not (workflow-handoff.ts, #48 of the beta.5 review): provenance a
  // receiver reads to keep an unbriefed one out of its own default handoff,
  // never a writer of its own.
  WORKFLOW_SUMMARY_CLAIM,
  // A captured call's marks and the client session it was staged in, and
  // the drain's own marks on a gap row or a resolved entry: the sender's
  // capture facts, which the gates and counters of this store read only on
  // its own rows (capture-marks.ts ownLaneRowSql), kept as the file's claim
  // so no reader takes them for this store's.
  '_client_session_id', 'tool_use_id', 'captured_from', 'outcome', 'stated_by', 'exit_by',
  'gap_id', 'gap_tool_use_id', 'resolved_by', 'resolved_at', 'resolved_how',
]

/** What the receiving store stamps on a row that arrived by import, and
 *  only that: that it arrived by import (D360). The importer's marks
 *  (`_handoff_file`, `_handoff_importer`, `_handoff_imported_at`) say from
 *  where, by whom and when. */
export const IMPORT_DOOR = 'import'
export const IMPORT_IDENTITY = 'imported'

/** Key prefixes whose every key is a claim (see HANDOFF_CLAIM_KEYS). */
export const HANDOFF_CLAIM_PREFIXES: readonly string[] = ['_cc_session', '_relied', '_handoff_']

const CLAIMS = new Set(HANDOFF_CLAIM_KEYS)

/** True when an imported entry's metadata key is the file's claim. */
export function isHandoffClaimKey(key: string): boolean {
  return CLAIMS.has(key) || HANDOFF_CLAIM_PREFIXES.some((p) => key.startsWith(p))
}

function idList(v: unknown): string[] {
  if (typeof v === 'string' && v !== '') return [v]
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '')
  return []
}

/**
 * The metadata an imported entry lands with: the file's descriptive keys,
 * the importer's marks, a lane of the sender's own, any claimed
 * supersession turned into references, and the file's claims verbatim.
 */
export function handoffMetadata(
  claimed: Record<string, unknown> | null,
  source: HandoffSource,
  importedAt: number,
): Record<string, unknown> {
  const claims = claimed ?? {}
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(claims)) if (!isHandoffClaimKey(k)) out[k] = v
  const supersedes = idList(claims['supersedes'])
  if (supersedes.length > 0) out['refs'] = [...new Set([...idList(claims['refs']), ...supersedes])]
  const claimedSession = sessionOf(claims)
  out['session_id'] = `${HANDOFF_LANE_PREFIX}${claimedSession !== NO_SESSION ? claimedSession : source.file}`
  // The door and the identity are the receiving store's own word about
  // this row: it arrived by import, and no hook or declaration of this
  // store's registered anyone (D360).
  out['_door'] = IMPORT_DOOR
  out['_identity'] = IMPORT_IDENTITY
  out['_handoff_file'] = source.file
  if (source.sender !== null) out['_handoff_sender'] = source.sender
  if (source.importer !== null) out['_handoff_importer'] = source.importer
  out['_handoff_imported_at'] = importedAt
  if (Object.keys(claims).length > 0) out['_handoff_claims'] = claims
  return out
}

/** The file's claim of its exporter, read from its own head. A missing or
 *  non-string claim is no claim: the packet then says "an unnamed sender". */
export function claimedSender(parsed: Record<string, unknown>): string | null {
  const v = parsed['exported_by']
  return typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, 200) : null
}

/** The exporting machine's self-description for a file's head: the OS
 *  user at the host. A claim on import like any other (D165); the first
 *  piece of the self-describing head of D172. */
export function exporterName(): string {
  let user = 'unknown'
  try { user = userInfo().username || user } catch { /* no passwd entry: say unknown */ }
  return `${user}@${hostname()}`
}

// ── The file-bound handoff (D170, D172, D177, D199) ─────────────────────
//
// One file format, two doors: the export and import tools take a path
// the server reads or writes itself, and the `treecontext export` and
// `treecontext import` commands do the same from a shell. Both doors build
// the file here, so the same store and form write the same bytes.

/** A subagent summary's metadata kind — the contract with the
 *  orchestration chunk, which stamps it from the SubagentStop capture, and
 *  with the ticket door, which writes a worker's return under it. Spelled
 *  once in run-kinds.ts, the leaf the dedup identity reads it from. */
export { SUBAGENT_SUMMARY_KIND }

/** The client's own internal agent's report kind and writer (D263),
 *  spelled in the persistence layer beside the other writers. */
export { INTERNAL_SUMMARY_KIND, CLIENT_WRITER } from './persistence/session-registry.js'

/** What a handoff carries: the default `summaries` (the chapter summaries
 *  and the subagent summaries, D177), or the `whole` journal, a deliberate
 *  choice behind the secrets warning. A run's export (D300) names the run
 *  and takes the run's own default, `skeleton`, or `whole` (run-export.ts). */
export type HandoffForm = 'summaries' | 'whole' | 'skeleton'

/** The cap on an export returned inline into the conversation (D170):
 *  today's cap, kept. A file carries none. */
export const INLINE_EXPORT_CAP = 10_000

/** D177: said before a whole-journal export writes anything. */
export const SECRETS_WARNING =
  'Captured tool output can hold secrets, tokens and keys: a whole-journal handoff carries every '
  + 'command output and file read this journal captured, to everyone who can read the file. '
  + 'Read it before you commit it.'

/** D177 for a run's whole export (D300): the same risk, said of what this
 *  file carries. */
export const RUN_SECRETS_WARNING =
  'Captured tool output can hold secrets, tokens and keys: a whole run export carries every command output and file read '
  + "the run's legs captured, to everyone who can read the file. Read it before you commit it."

/** The rows a handoff reads — FlatStore.handoffRows, structurally. */
export interface HandoffExporter {
  readonly namespace: string
  handoffRows(form: 'summaries' | 'whole', limit?: number): { nodes: unknown[]; total: number }
  /** A run's rows (D300), oldest first: FlatStore.runRows. A store that
   *  keeps no runs leaves it out. */
  runRows?(run: string, form: RunForm, limit?: number): { nodes: unknown[]; total: number; innerRuns?: string[] }
  /** A workflow run's lanes as a reader reads them (FlatStore.runLanes,
   *  subagent-endings.ts): each subagent's outcome, its summary, the three
   *  outcomes counted apart, the client's run file as extra detail. */
  runLanes?(run: string): { lanes: unknown[]; outcomes: Record<string, number>; run_file: Record<string, unknown> } | null
  /** The census of a workflow run (FlatStore.runCensus), the reading the
   *  line beside a result is made from, which the read of the run is made
   *  from too (run-read.ts). */
  runCensus?(run: string): RunCensus | null
  /** The workflow runs a default handoff gives a line each, and how many
   *  workflow subagents' summaries its rows leave out (D567, D586). */
  workflowHandoff?(): { runs: RunCensus[]; leftOut: number }
  /** Who opened and who closed a run, as a reader is told it (run-by.ts,
   *  D515, D540, D639): FlatStore.runBy. */
  runBy?(run: string): { opened_by: RunByWording | null; closed_by: RunByWording | null }
  /** The read of a workflow run this store holds only by import: the
   *  newest account of its state a file carried, or that none did (D652,
   *  D1482, D1525): FlatStore.importedRunState. */
  importedRunState?(run: string): Record<string, unknown> | null
}

/** The version of treecontext that wrote a file: this package's own. Both
 *  layouts — src/handoff.ts in a checkout, dist/handoff.js installed — sit
 *  one directory under the package root. */
export function treecontextVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')) as { version?: unknown }
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** A path as a shell reads it: bare when it is plain, quoted otherwise. */
function shellWord(p: string): string {
  return /^[A-Za-z0-9._/@:+-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`
}

/** The one step that imports a file (D172), named for the path the file
 *  sits at in the repository, or for a file not yet saved. */
export function importStep(path: string | null, outsideProject = false): string {
  if (path === null) {
    return 'Save this export as a file in the repository; the teammate who pulls it asks their agent to '
      + 'import it (treecontext_import with path set to the file), or runs: treecontext import <file>'
  }
  const first = outsideProject ? 'Copy this file into the project first, then ask' : 'Ask'
  return `${first} your agent to import ${JSON.stringify(path)} (treecontext_import with path ${JSON.stringify(path)}), `
    + `or run in this project's directory: treecontext import ${shellWord(path)}`
}

function holdsSentence(form: HandoffForm, n: number, run?: string, nodes: readonly unknown[] = [], errorTails = false): string {
  const entries = `${n} ${n === 1 ? 'entry' : 'entries'}`
  if (run !== undefined) {
    const kinds = new Set((nodes as Array<{ metadata?: Record<string, unknown> | null }>).map((x) => x.metadata?.['kind']))
    // Only what the file holds is claimed for it: a run nobody closed has no close.
    const opened = kinds.has('run-open') ? (kinds.has('run-close') ? 'its open and close, ' : 'its open, ') : kinds.has('run-close') ? 'its close, ' : ''
    // D1525: the run's state as a store held it at an export, when the file holds it.
    const state = kinds.has(WORKFLOW_RUN_STATE_KIND) ? ", and the run's state as a store held it when it exported it" : ''
    return form === 'skeleton'
      ? `${entries}: the skeleton of the run ${JSON.stringify(run)}: ${opened}every brief, every checkpoint, every leg's first-moment `
        + `row whole and summary row, and each leg's registration as data${state}; no captured tool output`
        // D398: but the end of a failed worker's error stream, named under error_tails.
        + (errorTails ? ' but the end of the error stream the summary rows named under error_tails hold' : '')
      : `${entries}: the run ${JSON.stringify(run)} whole, every row of every leg${state}, captured tool output included, which can hold secrets, tokens and keys`
  }
  return form === 'summaries'
    ? `${entries}: the chapter summaries and subagent summaries of one journal, the default handoff (no bookmarks, no captured tool output)`
    : `${entries}: the whole journal, captured tool output included, which can hold secrets, tokens and keys`
}

export interface BuildHandoffOptions {
  form: HandoffForm
  /** The project the file is exported from, by name. */
  project: string
  /** Where the file sits, relative to the project directory; null for an
   *  inline export the agent has not saved yet. */
  path: string | null
  /** The file lies outside the project (a shell export): `path` is then
   *  its name alone, and the step says to copy it in first. */
  outsideProject?: boolean
  /** Inline only: the cap on entries returned into the conversation. */
  inlineLimit?: number
  /** The export's moment; defaults to now. */
  now?: Date
  /** A run's export (D300): the run named. The form is then `skeleton`
   *  or `whole`; any other is refused. */
  run?: string
  /** A run's read, inline (D522): the page of the subagents that ended
   *  with a summary to list, RUN_READ_PAGE of them to a page (1-based). */
  lanesPage?: number
  /** The size, in bytes of the whole inline reply, past which a run read
   *  counts the subagents that ended with a summary and does not list
   *  them; RUN_READ_LIST_LIMIT by default (tests set a smaller one). */
  runReadLimit?: number
}

/** A run export's reply lines by their keys (BuiltHandoff.runLines). */
export interface RunLines { first_moments?: string; door_lines?: string; error_tails?: string; workflow_replies?: string }

export interface BuiltHandoff {
  /** The file's (or the inline reply's) exact text. */
  text: string
  /** Entries it carries. */
  entries: number
  /** Entries the form holds in the store. */
  total: number
  /** Entries left out by the inline cap (always 0 for a file). */
  omitted: number
  /** A run's export: the lines its reply carries beyond the counts (D318),
   *  in order: what the first moments are, which of them are a door's line
   *  and not a prompt (D368), and which summary rows hold the end of their
   *  worker's error stream (D398). Empty for every other export. */
  notes: string[]
  /** The same lines under the keys the reply and the file's head carry
   *  them by, in the same order: `first_moments`, `door_lines`,
   *  `error_tails`, each present only when its line is. */
  runLines: RunLines
  /** A run's export: the runs its legs opened, which the skeleton does not
   *  carry (D311, D360), and the one line that says so; empty and null
   *  when it opened none. */
  innerRuns: string[]
  innerRunsLine: string | null
  /** A default handoff from a store that holds workflow runs: the line
   *  saying how many workflow subagents' summaries were left out and how
   *  to export a run (D567); null otherwise. */
  leftOutLine: string | null
}

/** The forms a run's export takes (D300). */
export function checkRunForm(run: string | undefined, form: HandoffForm | undefined): HandoffForm {
  if (run === undefined) {
    if (form === 'skeleton') throw new Error('the skeleton form is a run\'s: name the run it is the skeleton of')
    return form ?? 'summaries'
  }
  if (run.trim() === '') throw new Error('a run export needs the run\'s name')
  const chosen = form ?? 'skeleton'
  if (chosen === 'summaries') {
    throw new Error('a run exports as its skeleton (the default) or whole; summaries carries no checkpoint and no first moment, so it could not resume a run')
  }
  return chosen
}

/**
 * The handoff file (D172): a head that says who exported it, when, from
 * which project, which treecontext version wrote it, what it holds and the
 * one step that imports it; then the entries. A file is pretty-printed for
 * a reader and a diff; an inline reply is compact, and carries the
 * omitted count and the way to reach the rest (D170). On import every head
 * field is the file's claim: only `exported_by` is read, as the claimed
 * sender, never as identity (D165).
 */
export function buildHandoff(store: HandoffExporter, opts: BuildHandoffOptions): BuiltHandoff {
  const inline = opts.inlineLimit !== undefined
  const form = checkRunForm(opts.run, opts.form)
  let rows: { nodes: unknown[]; total: number; innerRuns?: string[] }
  if (opts.run !== undefined) {
    if (typeof store.runRows !== 'function') throw new Error('this store keeps no runs to export')
    rows = store.runRows(opts.run, form as RunForm, inline ? opts.inlineLimit : undefined)
  } else {
    rows = store.handoffRows(form as 'summaries' | 'whole', inline ? opts.inlineLimit : undefined)
  }
  const { total } = rows
  let nodes = rows.nodes
  const innerRuns = rows.innerRuns ?? []
  const omitted = total - nodes.length
  // D522: the read of a workflow's run in the conversation (inline, the
  // skeleton) carries no summary's text; each summary is read by its
  // pointer. A file, and the whole form, carry every row.
  const census = opts.run !== undefined && typeof store.runCensus === 'function' ? store.runCensus(opts.run) : null
  const ownAccount = census !== null && (census.open !== null || census.launches > 0 || census.lanes.length > 0)
  const importedState = opts.run !== undefined && !ownAccount && typeof store.importedRunState === 'function' ? store.importedRunState(opts.run) : null
  const runReadPage = opts.lanesPage !== undefined ? { page: opts.lanesPage } : {}
  const runRead = census !== null && (census.lanes.length > 0 || (census.workers ?? []).length > 0) ? runReadOf(census, runReadPage) : null
  let summariesByPointer = false
  if (runRead !== null && inline && form === 'skeleton') {
    const laneAgents = new Set(census!.lanes.map((l) => l.agent_id))
    const kept = nodes.filter((n) => {
      const md = (n as { metadata?: Record<string, unknown> | null }).metadata
      return !(md?.['kind'] === SUBAGENT_SUMMARY_KIND && typeof md['_writer_agent_id'] === 'string' && laneAgents.has(md['_writer_agent_id']))
    })
    summariesByPointer = kept.length < nodes.length
    nodes = kept
  }
  const runLines: RunLines = opts.run !== undefined ? runNotes(nodes, form) : {}
  // D589: a run's export that holds its subagents' summary rows says how
  // many replies the file holds; a notice, nothing to acknowledge.
  if (opts.run !== undefined && form === 'skeleton' && census !== null) {
    const laneAgents = new Set(census.lanes.map((l) => l.agent_id))
    const held = nodes.filter((n) => {
      const md = (n as { metadata?: Record<string, unknown> | null }).metadata
      return md?.['kind'] === SUBAGENT_SUMMARY_KIND && typeof md['_writer_agent_id'] === 'string' && laneAgents.has(md['_writer_agent_id'])
    })
    const writers = new Set(held.map((n) => (n as { metadata: Record<string, unknown> }).metadata['_writer_agent_id']))
    if (writers.size > 0) runLines.workflow_replies = repliesSentence(writers.size)
  }
  // D567: a default handoff gives each workflow run a line and says how
  // many workflow subagents' summaries it left out.
  const workflow = opts.run === undefined && form !== 'skeleton' && typeof store.workflowHandoff === 'function' ? store.workflowHandoff() : null
  // A subagent of the default workflow type left out is counted whether or
  // not any run is named (one never matched to a run names none): the summaries
  // are not left out unsaid.
  const workflowRuns = workflow !== null && form === 'summaries' && (workflow.runs.length > 0 || workflow.leftOut > 0) ? workflow.runs.map(runLineOf) : null
  const leftOutLine = workflowRuns !== null ? leftOutSentence(workflow!.leftOut) : null
  // D591: the whole journal, behind its warning, is where a workflow
  // subagent's prompt travels (choice 2: in the head, under the run and
  // subagent it was given to, as a run's whole export carries it in its
  // lanes); no other form of a handoff carries one.
  const prompts = workflow !== null && form === 'whole' ? workflowPromptsOf(workflow.runs) : []
  const notes = Object.values(runLines)
  const innerRunsLine = innerRuns.length > 0
    ? `This run opened the ${innerRuns.length === 1 ? 'run' : 'runs'} ${innerRuns.join(', ')}, which this file does not carry: export ${innerRuns.length === 1 ? 'it' : 'each'} by name.`
    : null
  // The lanes and their outcomes come from the same census as the read of
  // the run (one reading, so the reply cannot disagree with itself); a
  // store with no census gives them by runLanes.
  const workflowLanes = census !== null ? lanesReadingOf(census)
    : opts.run !== undefined && typeof store.runCensus !== 'function' && typeof store.runLanes === 'function' ? store.runLanes(opts.run) : null
  const at = (opts.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const head: Record<string, unknown> = {
    exported_by: exporterName(),
    exported_at: at,
    project: opts.project,
    treecontext_version: treecontextVersion(),
    holds: holdsSentence(form, nodes.length, opts.run, nodes, runLines.error_tails !== undefined),
    to_import: importStep(opts.path, opts.outsideProject === true),
    form,
    // D318's line and, after it, D368's door-line note and D398's error-
    // tail note: the head carries them as the tool's reply does, each under
    // its own key, so a reader of the file alone reads the same lines
    // (`first_moments`, `door_lines`, `error_tails`).
    ...(opts.run !== undefined
      ? { run: opts.run, ...runLines, ...(innerRuns.length > 0 ? { inner_runs: innerRuns } : {}) }
      : {}),
    // D515, D540, D639: who opened the run and who closed it, each in the
    // one of four the row's state reads as now.
    ...(opts.run !== undefined && typeof store.runBy === 'function' ? { run_by: store.runBy(opts.run) } : {}),
    // D652, D1482, D1525: a run this store holds only by import reads by
    // the account of its state the file carried, marked as imported and as
    // the exporter's, or says the file carried none; a run with an account
    // of its own here asks for nothing more.
    ...(importedState !== null ? { imported_run_state: importedState } : {}),
    // D494/D635, D536, D611: a workflow run's lanes, each subagent's
    // outcome read from its evidence when the export was made, the three
    // outcomes counted apart, and what the client's run file shows, as
    // extra detail. A reading, never the file's claim on import.
    ...(workflowLanes !== null && workflowLanes.lanes.length > 0
      ? { lanes: lanesForForm(workflowLanes.lanes, form), outcomes: workflowLanes.outcomes, run_file: workflowLanes.run_file }
      : {}),
    ...(prompts.length > 0 ? { workflow_prompts: prompts } : {}),
    ...(workflowRuns !== null ? { workflow_runs: workflowRuns, workflow_summaries_left_out: { count: workflow!.leftOut, says: leftOutLine } } : {}),
    node_count: nodes.length,
    version: 1,
    namespace: store.namespace,
  }
  const lanesOfHead = head['lanes']
  const textWith = (read: RunRead | null): string => {
    const h: Record<string, unknown> = { ...head }
    if (read !== null) {
      // D1525: beside an imported account with counts, this store's own
      // count says whose it is, so no "0 subagents" reads as the run's.
      h['run_read'] = importedState !== null && importedState['counts'] !== undefined ? { ...read.runRead, this_store_only: THIS_STORE_ONLY_WORDS } : read.runRead
      // Counted and not listed: the others only (the way to read the rest
      // is in run_read's ended_with_a_summary).
      if (!read.summarizedListed && Array.isArray(lanesOfHead)) h['lanes'] = (lanesOfHead as Array<{ agent_id: string }>).filter((l) => read.laneIds.has(l.agent_id))
      if (summariesByPointer) {
        h['holds'] = `${String(h['holds'])}; the subagents' summary rows excepted, each read by its pointer (see summaries)`
        h['summaries'] = "The subagents' summary rows are left out of this reply: each is a pointer, read with treecontext_export and node_id set to it."
      }
    }
    if (inline) {
      h['omitted'] = omitted
      h['to_reach_the_rest'] = `${omitted} older ${omitted === 1 ? 'entry was' : 'entries were'} omitted: an inline export `
        + `holds the newest ${opts.inlineLimit} at most. A file carries every entry and nothing of it enters the `
        + 'conversation: export with path set to a file in the repository, e.g. "handoffs/<name>.json".'
    }
    const file = { ...h, nodes }
    return inline ? JSON.stringify(file) : `${JSON.stringify(file, null, 2)}\n`
  }
  let text = textWith(runRead)
  // D522, D731: the subagents that ended with a summary are listed when the whole
  // reply stays within the size a reply is limited to (in characters, as every
  // size a run reports is counted, charactersOf: D344), else counted. A
  // file lists them all; a page asked for is that page.
  if (runRead !== null && runRead.summarizedListed && inline
    && charactersOf(text) > (opts.runReadLimit ?? RUN_READ_LIST_LIMIT)) {
    text = textWith(runReadOf(census!, { list: false }))
  }
  return { text, entries: nodes.length, total, omitted, notes, runLines, innerRuns, innerRunsLine, leftOutLine }
}

/** The prompts the client's run record shows were given to each workflow
 *  subagent, by run and subagent (D591), for a whole journal export. */
function workflowPromptsOf(runs: readonly RunCensus[]): unknown[] {
  return runs.flatMap((c) => c.lanes.flatMap((l) => {
    const p = (l as { prompt?: { text?: unknown } }).prompt
    return p !== undefined && p !== null && typeof p.text === 'string' ? [{ run: c.run, agent_id: l.agent_id, prompt: p }] : []
  }))
}

/** D591: a subagent's prompt travels only in a whole export, behind its
 *  warning. In any other form a lane that holds one says only that it was
 *  found. */
function lanesForForm(lanes: unknown[], form: HandoffForm): unknown[] {
  if (form === 'whole') return lanes
  return lanes.map((l) => {
    const p = (l as { prompt?: { text?: unknown } } | null)?.prompt
    return p !== undefined && p !== null && typeof p.text === 'string' ? { ...(l as object), prompt: { found: true, says: PROMPT_FOUND_NOTE } } : l
  })
}

/** The lines a run export's reply carries (D318, D368, D398): one that
 *  says what the first moments are and one for the first moments that are
 *  a door's line and not a prompt, when the file holds first moments; and
 *  in the skeleton, one for the summary rows that hold the end of their
 *  worker's error stream, when any does. */
function runNotes(nodes: unknown[], form: HandoffForm): RunLines {
  const rows = nodes as Array<{ content?: unknown; metadata?: Record<string, unknown> | null }>
  const firsts = rows
    .filter((n) => n.metadata?.['kind'] === FIRST_MOMENT_KIND && typeof n.content === 'string')
    .map((n) => ({ content: n.content as string, leg: firstMomentLegName(n.metadata ?? null) }))
  const summaries = rows
    .filter((n) => n.metadata?.['kind'] === SUBAGENT_SUMMARY_KIND && typeof n.content === 'string')
    .map((n) => ({ content: n.content as string, leg: summaryLegName(n.metadata ?? null) }))
  const door = firsts.length > 0 ? doorLineNote(firsts) : null
  // The whole form holds every captured row behind its acknowledgement;
  // the error-tail line is the skeleton's, the form said to hold none.
  const tails = form === 'skeleton' ? errorTailNote(summaries) : null
  return {
    ...(firsts.length > 0 ? { first_moments: FIRST_MOMENTS_NOTE } : {}),
    ...(door !== null ? { door_lines: door } : {}),
    ...(tails !== null ? { error_tails: tails } : {}),
  }
}

/** A path resolved against the project directory, or the refusal. */
export type ProjectPath =
  | { ok: true; abs: string; rel: string; root: string }
  | { ok: false; root: string; reason: string }

function realOr(p: string): string {
  try { return realpathSync.native(p) } catch {
    try { return realpathSync(p) } catch { return resolve(p) }
  }
}

function lstatOrNull(p: string): Stats | null {
  try { return lstatSync(p) } catch { return null }
}

/**
 * The tool door's path rule (D199): a handoff is read or written only
 * inside the project directory, the directory the server was started for,
 * never one the agent claims. The requested path is resolved against it;
 * every directory that already exists on the way is resolved through its
 * symbolic links, and the result must still lie inside the project's own
 * real path; the file itself may not be a symbolic link. So neither `..`
 * nor a link planted in the repository can steer the server elsewhere.
 */
export function resolveProjectPath(projectDir: string, requested: string, purpose: 'write' | 'read'): ProjectPath {
  const root = realOr(projectDir)
  const outside = (why: string): ProjectPath => ({
    ok: false, root,
    reason: `Refused: ${JSON.stringify(requested)} ${why}. A handoff may be ${purpose === 'write' ? 'written' : 'read'} only `
      + `inside the project directory, ${root} (for example "handoffs/<name>.json"). Nothing was ${purpose === 'write' ? 'written' : 'read'}.`,
  })
  if (requested.includes('\0')) return outside('is not a path')
  const wanted = resolve(root, requested)
  // The deepest part of the path that exists, and what lies below it.
  let existing = wanted
  const below: string[] = []
  let st = lstatOrNull(existing)
  while (st === null) {
    const up = dirname(existing)
    if (up === existing) break
    below.unshift(basename(existing))
    existing = up
    st = lstatOrNull(existing)
  }
  if (below.length === 0 && st !== null) {
    if (st.isSymbolicLink()) return outside('is a symbolic link')
    if (!st.isFile()) return outside('is not a plain file')
  } else if (purpose === 'read') {
    return outside('does not exist')
  } else {
    // What exists on the way must be a directory, reached through links
    // that resolve: a dangling link or a path through a file leads nowhere
    // a handoff can be written.
    let dirOk = false
    try { dirOk = statSync(existing).isDirectory() } catch { dirOk = false }
    if (!dirOk) return outside('does not lead to a directory inside the project')
  }
  const real = below.length === 0 ? realOr(wanted) : join(realOr(existing), ...below)
  const rel = relative(root, real)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return outside('is outside the project directory')
  }
  const segments = rel.split(sep)
  // The repository's own machinery is never a handoff's place (D234).
  if (segments[0]!.toLowerCase() === '.git') return outside("is inside the repository's .git directory")
  // An existing file is replaced only when it is itself a handoff (D234):
  // never a project file the agent was steered at.
  if (purpose === 'write' && below.length === 0 && !isHandoffFile(real)) {
    return outside('already exists and is not a treecontext handoff file, so it is not overwritten')
  }
  return { ok: true, abs: real, rel: segments.join('/'), root }
}

/**
 * Whether the `path` an agent sent names the file `resolveProjectPath`
 * resolved it to by the file's own name and nothing more (D1629): the
 * project-relative path or the absolute real path. On Windows (D1725) the
 * name is compared with its separators made one and its letters in one
 * case, since the system takes `docs\plan.json` and `DOCS/Plan.json` for
 * the file `docs/plan.json`; nothing else is folded, so a `.` or `..`
 * segment, a doubled separator, a short (8.3) name or a path through a
 * link still names more than the file and gets no word. Elsewhere the
 * comparison is exact. `platform` is an argument so that every system's
 * tests prove both rules.
 */
export function pathNamesFile(path: string, where: { rel: string; abs: string }, platform: NodeJS.Platform = process.platform): boolean {
  const fold = platform === 'win32' ? (p: string): string => p.replace(/\\/g, '/').toLowerCase() : (p: string): string => p
  const asked = fold(path)
  return asked === fold(where.rel) || asked === fold(where.abs)
}

/** True when the file at `abs` reads as a treecontext handoff: a JSON
 *  object whose head carries `form` and `exported_by`. */
export function isHandoffFile(abs: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(abs, 'utf8')) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      && 'form' in parsed && 'exported_by' in parsed
  } catch {
    return false
  }
}

/**
 * Write a handoff file whole or not at all: a sibling temporary file,
 * fsynced, renamed over the target. A rename replaces a link rather than
 * following it, so even a link planted after the path check cannot carry
 * the write elsewhere.
 */
export function writeHandoffFile(abs: string, text: string): void {
  mkdirSync(dirname(abs), { recursive: true })
  const tmp = join(dirname(abs), `.${basename(abs)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  const fd = openSync(tmp, 'wx', 0o644)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, abs)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

// ── A run's export, the one door's logic (D300, D318) ───────────────────

/** What a run export is asked for, whichever door asks: the export tool,
 *  the `treecontext export --run` command, or a library caller. */
export interface RunExportRequest {
  run: string
  /** `skeleton` (the default) or `whole`; anything else is refused. */
  form?: HandoffForm
  project: string
  /** Where the file sits, relative to the project; null when none. */
  path: string | null
  outsideProject?: boolean
  /** The secrets acknowledgement `whole` is behind (D177). */
  acknowledged?: boolean
  /** The absolute path to write. Without it nothing is written and the
   *  built text is returned (an inline export, with `inlineLimit`). */
  abs?: string
  inlineLimit?: number
  /** An inline run read's page of the subagents that ended with a summary. */
  lanesPage?: number
}

export type RunExportResult =
  /** The store holds no row of the run: nothing was written. */
  | { status: 'empty'; run: string; message: string }
  /** `whole` without the acknowledgement: the warning, and nothing written. */
  | { status: 'warning'; run: string; warning: string; entries: number; message: string }
  | { status: 'built'; form: HandoffForm; built: BuiltHandoff; written: boolean }

/**
 * Export a run: the gate, the file, the lines the reply carries. The
 * whole form writes nothing until the acknowledgement is given, and says
 * the warning first (D177, D300); the skeleton asks for none (D318). A
 * run the store holds no row of writes nothing and says so: a file with
 * no entries would pass for the run's export.
 */
export function exportRun(store: HandoffExporter, req: RunExportRequest): RunExportResult {
  const form = checkRunForm(req.run, req.form)
  if (typeof store.runRows !== 'function') throw new Error('this store keeps no runs to export')
  const { total } = store.runRows(req.run, form as RunForm, 0)
  if (total === 0) {
    return { status: 'empty', run: req.run, message: `The store holds no row of the run ${JSON.stringify(req.run)}, so nothing was written.` }
  }
  if (form === 'whole' && req.acknowledged !== true) {
    return {
      status: 'warning', run: req.run, warning: RUN_SECRETS_WARNING, entries: total,
      message: `Nothing was written. To export the run ${JSON.stringify(req.run)} whole (${total} ${total === 1 ? 'entry' : 'entries'}) anyway, `
        + 'call again with form "whole" and the secrets acknowledged.',
    }
  }
  const built = buildHandoff(store, {
    form, run: req.run, project: req.project, path: req.path,
    ...(req.outsideProject !== undefined ? { outsideProject: req.outsideProject } : {}),
    ...(req.inlineLimit !== undefined && req.abs === undefined ? { inlineLimit: req.inlineLimit } : {}),
    ...(req.lanesPage !== undefined && req.abs === undefined ? { lanesPage: req.lanesPage } : {}),
  })
  if (req.abs !== undefined) writeHandoffFile(req.abs, built.text)
  return { status: 'built', form, built, written: req.abs !== undefined }
}

/** The import's counts as the developer is told them. */
export function importToldMessage(result: {
  importedCount: number; alreadyPresent: number; idConflicts: number; skippedMalformed: number
  claimsArchivedSessions?: number
  heldRestored?: { held: number; launches: number; present: number; unplaced: number }
  heldNotRestored?: number
}): string {
  const landed = result.importedCount
  return `${landed} ${landed === 1 ? 'entry' : 'entries'} landed; ${result.alreadyPresent} ${result.alreadyPresent === 1 ? 'was' : 'were'} already present.`
    + (result.idConflicts > 0 ? ` ${result.idConflicts} carried an id this store holds with different content and ${result.idConflicts === 1 ? 'was' : 'were'} left alone.` : '')
    + (result.skippedMalformed > 0 ? ` ${result.skippedMalformed} ${result.skippedMalformed === 1 ? 'was' : 'were'} not an entry at all and could not land.` : '')
    // D222: an import cannot tell an archive from a handoff; it says when
    // the file looks like this store's own archive.
    + ((result.claimsArchivedSessions ?? 0) > 0 ? `\n${result.claimsArchivedSessions} entries claim sessions this store archived; restoring an archive is not an import — see the changelog` : '')
    // T4: an archive's held client events and workflow launches.
    + (result.heldRestored ? ` ${result.heldRestored.held} held client event(s) and ${result.heldRestored.launches} workflow launch(es) restored; ${result.heldRestored.present} already held.` : '')
    + ((result.heldRestored?.unplaced ?? 0) > 0 ? ` ${result.heldRestored!.unplaced} held event(s) or launch(es) were not restored: their session is in no row of this store, so its next sweep would archive them again; they stay in the file.` : '')
    + ((result.heldNotRestored ?? 0) > 0 ? ` ${result.heldNotRestored} held client event(s) or workflow launch(es) the file carries were not restored: a handoff restores entries only.` : '')
}
