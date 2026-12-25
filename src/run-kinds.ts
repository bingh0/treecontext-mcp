/**
 * The rows a run is made of, by kind (D289, D302, D309, D327, D329). A leaf
 * module: the dedup identity (dedup-identity.ts) classifies these rows and
 * may import nothing that imports it back.
 *
 * Every row a run is made of is a journal row carrying the run, and the
 * key where it has one, in its metadata (D309): its open and its close,
 * each brief, each checkpoint, each leg's first moment and each leg's
 * summary row. Nothing about a run lives only in the registry's table.
 */

/** A checkpoint: the state of a key's work as it now stands (D280, D299),
 *  numbered by the store when it lands (D329). */
export const CHECKPOINT_KIND = 'checkpoint'

/** A brief: what a role is told for a key on a run (D281, D327). */
export const BRIEF_KIND = 'brief'

/** A run's open (D302): at its first leg's registration, or explicit. */
export const RUN_OPEN_KIND = 'run-open'

/** A run's close (D302): declared by the harness or the main agent, with
 *  a reason. */
export const RUN_CLOSE_KIND = 'run-close'

/** A leg's first moment (D298, D313, D329): the spawner's prompt with
 *  references to the brief and checkpoint rows it was composed from. Its
 *  composition and its writer are the doors' (the ticket door, the hooks
 *  door); defined here so the run's reads and the dedup identity know it. */
export const FIRST_MOMENT_KIND = 'first-moment'

/** A leg's summary row, its return (D284, D288, D336): the SubagentStop
 *  report the drain stamps, or the worker's last output the ticket door
 *  writes at its exit. Defined here, the leaf, so the dedup identity can
 *  name it; handoff.ts re-exports it under the same name. */
export const SUBAGENT_SUMMARY_KIND = 'subagent-summary'

/** D335: the row holding a worker's second run's first message, naming
 *  the missing checkpoint, between the first run's rows and the second's.
 *  The door's capture in the worker's lane, like the first moment. */
export const SEND_BACK_KIND = 'send-back'

/** D303, D342: the row a spawner's door writes in the spawner's lane when
 *  it sees before spawning that a ticket cannot be read whole, keeping the
 *  raw ticket text; no worker is started. */
export const TICKET_REFUSED_KIND = 'ticket-refused'

/** D300, D310: a leg's registration as a row of a run's export, so the
 *  registration facts (role, run, key, parent, door, how it ended) cross
 *  stores as data. It exists only in an export file and, once imported,
 *  in a handoff lane; the exporting store's registry is a table and never
 *  grows one. See run-export.ts. */
export const LEG_REGISTRATION_KIND = 'leg-registration'

/** The metadata key a registration row carries its facts under. A claim
 *  on import like any other (D165): it lands under `_handoff_claims`. */
export const LEG_REGISTRATION_KEY = '_leg_registration'

/** D652, D1482, D1525: a workflow run's state as the exporting store's
 *  census read it when it exported the run (open or closed, its subagents
 *  counted by how each ended, each one not yet ended named), as one row of
 *  the run's export. Like a registration row it exists only in an export
 *  file and, once imported, in a handoff lane, where it is the file's claim
 *  (D165, D360); the importing store's read of the run shows it, marked as
 *  imported (FlatStore.importedRunState). See run-export.ts runStateNode. */
export const WORKFLOW_RUN_STATE_KIND = 'workflow-run-state'

/** The metadata key a run-state row carries its facts under. Not a claim
 *  key: on import it stays at the top level and is copied under
 *  `_handoff_claims` too, where the reader reads it at every hop. */
export const RUN_STATE_KEY = '_run_state'

/** The key the importer stamps on an imported registration row whose facts
 *  differ from this store's registration of the same leg: the list of the
 *  facts that differ (D360). The importer's word, not the file's. */
export const REGISTRATION_DIFFERS_KEY = 'registration_differs'

/** The metadata keys a run's rows carry (D284, D289). */
export const RUN_META_KEY = 'run'
export const KEY_META_KEY = 'key'

/** The kinds whose identity is their place in the run, never their
 *  content: two checkpoints that read alike are two checkpoints (D329),
 *  so these rows never deduplicate by text. A leg's summary row naming
 *  its run is one of them (D288, D336): two workers that print the same
 *  last line leave two returns, each in its own lane, never one row in
 *  the first lane. (A first moment is the leg's capture, deduplicated
 *  within its own session only, so it needs no class of its own.) */
export const RUN_ROW_KINDS: readonly string[] = [CHECKPOINT_KIND, BRIEF_KIND, RUN_OPEN_KIND, RUN_CLOSE_KIND, SUBAGENT_SUMMARY_KIND]

const named = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/**
 * The run-row kind a row's metadata makes it, or null. A row is a run's
 * only when it names its run: a checkpoint and a brief also name their key
 * (a brief its role, `brief_for`). A note that merely says `kind:
 * "checkpoint"` with no run and key is a note, as it always was.
 */
export function runRowKindOf(meta: Record<string, unknown> | null | undefined): string | null {
  if (!meta) return null
  const kind = meta['kind']
  if (typeof kind !== 'string' || !RUN_ROW_KINDS.includes(kind)) return null
  if (!named(meta[RUN_META_KEY])) return null
  if ((kind === CHECKPOINT_KIND || kind === BRIEF_KIND) && !named(meta[KEY_META_KEY])) return null
  if (kind === BRIEF_KIND && !named(meta['brief_for'])) return null
  return kind
}

/** The dedup class of a run's rows (dedup-identity.ts dedupClassOf):
 *  outside both content classes, by identity alone. */
export const RUN_DEDUP_CLASS = 'run'

/** Rows identified by their moment, never their text, whether or not they
 *  name a run: a ticket refused twice is two faults, two rows (D303). */
export const IDENTITY_ROW_KINDS: readonly string[] = [TICKET_REFUSED_KIND]

/** Whether a row is identified by its place or moment rather than its
 *  text: a run's row, or one of IDENTITY_ROW_KINDS. */
export function isIdentityRow(meta: Record<string, unknown> | null | undefined): boolean {
  if (runRowKindOf(meta) !== null) return true
  const kind = meta?.['kind']
  return typeof kind === 'string' && IDENTITY_ROW_KINDS.includes(kind)
}

/** The kinds a leg's door writes as the leg's CAPTURE (D298, D313, D335,
 *  D339): the spawner's prompt as the leg's user turn, and a re-run's first
 *  message. The retention valve treats them as it treats captured tool
 *  output: archived whole with their session under the session cap, and
 *  demoted to their bounded preview, archived first, over the byte budget,
 *  in the tool-bulk class, ahead of any prose (user text demotes last).
 *  They are a door's composition, not words a person typed. */
export const DOOR_CAPTURE_KINDS: readonly string[] = [FIRST_MOMENT_KIND, SEND_BACK_KIND]

/** Whether a row is a leg's door capture (DOOR_CAPTURE_KINDS). */
export function isDoorCapture(meta: Record<string, unknown> | null | undefined): boolean {
  const kind = meta?.['kind']
  return typeof kind === 'string' && DOOR_CAPTURE_KINDS.includes(kind)
}

/**
 * Whether a row is agent-authored for the retention valve whatever its
 * source label says (D319, D339): a run's own rows (checkpoint, brief, the
 * run's open and close) and a summary row that names its run, which is a
 * leg's return (D288, D336). The drain labels a SubagentStop report
 * `auto-capture` (the label drives the index weights and stays), so the
 * label alone would leave a leg's return to the valve; the valve reads the
 * kind instead. A subagent with no run is summarised exactly as today
 * (D305, D263): its report is drained like any capture and the valve
 * treats it as capture, so it is not here.
 */
export function isRunAuthored(meta: Record<string, unknown> | null | undefined): boolean {
  return runRowKindOf(meta) !== null
}

/** Where an imported row keeps its file's claims (handoff.ts, D165): a
 *  leaf here, so the run export can read a claim without a cycle. */
export const HANDOFF_CLAIMS_KEY = '_handoff_claims'

/** The handoff claim a workflow subagent's summary row carries in a file
 *  (workflow-handoff.ts, #48 of the beta.5 review): the exporting store's
 *  reading of whether its writer worked under a brief, `unbriefed` or
 *  `briefed`. A leaf here, so the claim list can name it without a cycle. */
export const WORKFLOW_SUMMARY_CLAIM = '_workflow_summary'

/** The journal's own lines written into a lane as captured events (T3):
 *  the mark of a subagent resumed under its id (D608), the row of the main
 *  agent's failed turn (D647) and the line of a turn interrupted on Claude
 *  Code (D1819; Codex's is a capture-gap row, D408). Captured (`auto-capture`), so the valve
 *  evicts and demotes them with their session and they dedup in their own
 *  lane; indexed in the tool column (fts-columns.ts attributeColumn), so a
 *  search ranks them as a tool event, never as an agent's note or prose. */
export const RESUMED_KIND = 'subagent-resumed'
export const TURN_FAILED_KIND = 'turn-failed'
export const INTERRUPTED_TURN_KIND = 'interrupted-turn'
export const JOURNAL_LINE_KINDS: readonly string[] = [RESUMED_KIND, TURN_FAILED_KIND, INTERRUPTED_TURN_KIND]

/** The tombstone of a workflow run's captured tool calls moved out to make
 *  room (D579, D645, FlatStore.archiveRunCallsForRoom): the run it names,
 *  and which part of the run it moved, read by a run's read (D592). */
export const ARCHIVED_RUN_KEY = '_archived_run'
export const ARCHIVED_PART_KEY = '_archived_part'
export const ARCHIVED_RUN_CALLS = 'captured tool calls'
