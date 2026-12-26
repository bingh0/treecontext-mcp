/**
 * FlatStore — lexical, no-embedder memory backend (MVP default).
 *
 * A flat collection of leaf nodes in the `nodes` table (parent_id NULL,
 * embeddings NULL), searched by SQLite FTS5 bm25(). No embedder, no KNN
 * index, no tree. All nodes hang off one degenerate container tree per
 * namespace (the nodes.tree_id FK).
 */
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, linkSync, openSync, readdirSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TURN_PROMPT_KIND, turnBoundarySql, developerTurnSql, turnOpenerSql, isCapturedRow, isTurnOpener } from './persistence/capture-marks.js'
import { ARCHIVE_NOTICE_KIND, isDeliveryRow } from './persistence/fts-columns.js'
import { WorkflowRunCloseRefusedError, isWorkflowRun, isWorkflowRunEnded } from './workflow-run-close.js'
import { CATCH_ALL_BRIEF_ROLE, BriefRefusedError, builtInReachLine, briefLines as briefLinesOf } from './brief-policy.js'
import { resolveNodePrefix, resolveSessionPrefix, type IdResolution } from './id-prefix.js'
import { actOnSessionEnd, sessionGaveWayTo, sessionReadOf } from './session-ends.js'
import { HELD_EVENTS_TABLE, STOP_FAILURE_KIND, SESSION_END_KIND, insertHeldEvent, GAP_EVENT_KEPT_KEY, GAP_KEPT_AFTER_ALL_NOTE, type HeldEvent, heldBytesOfTree, heldEventsOfSessions, endedLaunchesOfSessions, strandedHeldRows, restoreArchivedHeldRows, UNLISTED_SETTLED_AFTER_SECS, UNPLACED_HELD_NAMESPACE, type LaunchGate } from './persistence/held-events.js'
import type { Database } from './persistence/database.js'
import type { MemoryStore, ImportResult } from './memory-store.js'
import { handoffMetadata, claimedSender, exporterName, HANDOFF_LANE_PREFIX, SUBAGENT_SUMMARY_KIND, type HandoffSource } from './handoff.js'
import type {
  ConversationWindow,
  InsertOptions,
  DeleteResult,
  InsertResult,
  CheckpointRefusal,
  JournalVitals,
  MediaFilter,
  MediaRef,
  OpenThread,
  QueryOptions,
  QueryResult,
  ResumePointer,
  SupersedeMiss,
  TreeStatus,
  WindowEntry,
} from './core/types.js'
import { Persistence } from './persistence/store.js'
import type { PersistedNode } from './persistence/store.js'
import { contentFingerprint } from './fingerprint.js'
import { BY_NEVER_IDENTIFIED, BY_WHY_KEY, WHY_LIBRARY_NAMED_NO_ONE, runByRead } from './run-by.js'
import { dbg, warn } from './debug.js'
import { CAPTURE_SEQ_FIELD, captureOrder, importOrder, rowTiebreak } from './persistence/capture-seq.js'
import { sessionOf, anchorKeyOf, resolveSessionKey, isAutoCaptureSource, effectiveSource, dedupClassOf, callIdOf, parseMeta, NO_SESSION, subagentLaneOf } from './dedup-identity.js'
import { foldIsUnsettled, tagsAsked } from './persistence/fold-memory.js'
import { ECHO_HEAL_WINDOW_SECS } from './persistence/capture-constants.js'
import { LeaseClient, SWEEP_LEASE_TTL_SECS } from './persistence/leases.js'
import { MERGE_SRC_ALIAS, attachedNamespaces } from './persistence/merge-source.js'
import { RECOVERY_SNAPSHOT_SOURCE, RECOVERY_QUOTES_FENCED_KEY, recoveryIdentityOf, needsRecoveryReadView, quotedEntryIdsOf, recoveryReadView, recoverySnapshotBoundaries } from './persistence/recovery-snapshot.js'
import type { MergeCounts, NamespaceCounts } from './persistence/merge-source.js'
import { hostname } from 'node:os'
import { NodeNotFoundError } from './errors/index.js'
import { computeAdaptiveCount } from './adaptive-count.js'
import { decodeContent, encodeContent } from './persistence/content-codec.js'
import { demotionTextFor, applyLiftedBoundaries, EXPLICIT_INDEX_LEN_KEY, EXPLICIT_PREVIEW_LEN_KEY } from './persistence/index-text.js'
import { stampEchoBoundaries, heldEchoView, ECHO_OUTPUT_FENCED_KEY } from './persistence/echo-index.js'
import { reportsGivenOnce } from './trail-preview.js'
import { roleWeightVector } from './persistence/fts.js'
import { isoMoment, onCalendar } from './packet-limit.js'
import { BOOKMARK_KIND, checkpointKindOf, placeChaptersAboveBookmarks, searchCheckpointKindOf, sessionChainWith } from './checkpoints.js'
import { metadataFilterSql, residueNecessarySql, mediaNecessarySql } from './persistence/metadata-filter.js'
import { RESUME_POINTERS_LISTED, AMBIGUOUS_LANE, UNKNOWN_LANE, UNKNOWN_WRITER_LABEL, UNREGISTERED_SRC, RETIRED_ACROSS_KEY, SUPERSEDES_ACROSS_KEY, PRE_STAMP_HOW, MAIN_LANE, isSessionOwnRow, isUnknownWriter, laneLabelOf, laneOfRow, laneWriterOf, referencedBy, refIdsOf, summarizeLanes, writerOf, type LaneSummary, pointerLabel } from './references.js'
import { readFindings, noteSighting, noteWorking, type FieldFinding, type Sighting, type AssumptionId } from './field-check.js'
import { runsForStatus } from './packet-runs.js'
import { checkoutOfLane, isPlacedLane, laneRowsSql, laneTrailsSql, placedLaneOf, placementsOf, type PlacedLane } from './persistence/lane-scope.js'
import { WORKER_CURATED_CLASS, GUESSED_CURATED_CLASS, SUBAGENT_CURATED_CLASS, CURATED_TEXT_CLASSES_SQL, isCuratedNoteClass } from './persistence/curated-index.js'
import { resolveWriter, selfOf, selfWriterOf, agentWriterOf, liveSubagents, ownLiveSubagents, registrationSessionOf, retireSubagent, stampMetadata, legTraceOf, hasMainCheckoutSession, registryHeldSession, MAIN_WRITER, STORE_WRITER, WORKFLOW_SUBAGENT_AGENT_TYPE, callerSessionAgrees, type WriterStamp, type GitSelf, type CallCaller } from './persistence/session-registry.js'
import {
  legOf, legsOfRun, workersOfParent, registerSubagentLeg, registerWorkerLeg, recordWorkerProcess, recordOpenedRun, recordSendBack,
  retireLeg, retirePhantoms, settleLegKey, legWriterOf, workerLaneOf, hasLegColumns, mintWorkerSessionId, legReturnStamp, isLiveLeg, WORKER_AGENT_ID,
  NOTICED_BY_TICKET_DOOR, capRefusalsOf, recordCapRefusal, setCapRefusals, confirmedCapRefusal, isConfirmedRefusal,
  type LegRef, type CapCandidate, type LegFacts, type LegDoor, type LegIdentity, type LegRegistration, type LegEnding, type WorkerStart,
  type WorkerProcess, type PhantomPass,
} from './persistence/leg-registry.js'
import { resolveStagedCapRefusals } from './persistence/cap-refusals.js'
import type { ProcessProbe } from './persistence/process-probe.js'
import {
  CHECKPOINT_KIND, BRIEF_KIND, RUN_OPEN_KIND, RUN_CLOSE_KIND, runRowKindOf, nextCheckpointNumber, checkpointsInEffect, checkpointsUnder, briefsInEffect,
  runOpenOf, runClosesOf, storeSupersedesFor, CHECKPOINT_NUMBER_KEY, SUPERSEDES_KEY, SUPERSEDES_SRC_KEY, SUPERSEDES_BY_WRITER, SUPERSEDES_BY_STORE,
  SUPERSEDES_PENDING, RESTS_ON_KEY, CHECKPOINTER_KEY, CHECKPOINTED_BY_KEY, BRIEF_FOR_KEY, OPENED_BY_KEY, OPENED_VIA_KEY,
  PARENT_RUN_KEY, PARENT_LEG_KEY, CLOSED_BY_KEY, REASON_KEY, BY_SRC_KEY, BY_PENDING, runOpenLine, runCloseLine, DOOR_KEY, IDENTITY_KEY, CWD_KEY, PARENT_KEY, PARENT_SRC_KEY,
  CHECKPOINT_CAP_CHARS, OVER_CAP_KEY, charactersOf, checkpointCapRefusal, RUN_ROWS_SQL, RUN_ROW_WHERE, HANDOFF_CLAIMS_KEY,
  importedRunStatesOf, importedRunOpenedViaOf,
  type CheckpointRecord, type BriefRecord,
} from './runs.js'
import { SKELETON_KINDS, registrationNode, legFromFacts, differingFacts, PROMPT_UNSEEN_SENTENCE, runStateNode } from './run-export.js'
import { lookupKey, keyLookupReply, type KeyLookup, type KeyLookupReply } from './key-lookup.js'
import {
  firstMomentFactsOf, composeFirstMessage, invalidInstructionsMessage, firstMomentMetadata, sendBackMetadata, laneRowsOf,
  fitHookCap, ambiguousFirstMessage, HOOK_CONTEXT_CAP,
  type FirstMomentFacts, type HookCut,
} from './first-moment.js'
import { trustedWorkerLane, type TicketReading } from './ticket.js'
import type { InterruptWords, CallsKnown } from './interrupted-turn.js'
import { INTERRUPTED_TURN_KIND, FIRST_MOMENT_KIND, SEND_BACK_KIND, TICKET_REFUSED_KIND, RUN_META_KEY, LEG_REGISTRATION_KIND, WORKFLOW_RUN_STATE_KIND, LEG_REGISTRATION_KEY, WORKFLOW_SUMMARY_CLAIM, REGISTRATION_DIFFERS_KEY, ARCHIVED_RUN_KEY, ARCHIVED_PART_KEY, ARCHIVED_RUN_CALLS, isDoorCapture, isRunAuthored } from './run-kinds.js'
import { retireMeta, sessionChainOf } from './persistence/writer-heal.js'
import {
  agentStampOf, hasWorkflowLanes, joinableWorkflowRunsOf, workflowLaneOf, workflowSubagentWriterOf, joinWorkflowRun, workflowRunOfTask, launchSessionsOf,
  workflowRunCloseLine, workflowRunCloseReason, turnStartOf, OPENED_VIA_WORKFLOW, WORKFLOW_SUBAGENT_TYPE, WORKFLOW_LAUNCHES_TABLE, CLIENT_COMPLETED_STATUS, CLOSED_BY_WORKFLOW_RESULT,
  WORKFLOW_LABEL_KEY, WORKFLOW_TASK_KEY, WORKFLOW_LAUNCH_CALL_KEY, WORKFLOW_TRANSCRIPT_DIR_KEY, WORKFLOW_SESSION_TRANSCRIPT_KEY, CLIENT_STATUS_KEY, CLOSED_VIA_KEY,
  CLOSED_BY_WORKFLOW_FINISHING, WRITER_RUN_KEY, type WorkflowLaunch,
  workflowLaneStateOf, markWaiting, placeFromRunFile, readRunFilesFor, waitingLanesOf, PLACED_BY_START, PLACED_BY_LAUNCH, runNamedAgainAt,
} from './workflow-runs.js'
import { registryChainOf, hasWorkflowPlacement, registryHasColumn, clientFenceSql, fenceOpenedBy, clientKindLine, isFencedKind, landsAsSideCall, asSideCall, CLIENT_WRITER, CLIENT_SIDE_CALL_KIND, COMPACTION_SUMMARY_KIND } from './persistence/session-registry.js'
import { countLineBoundsOf, withMovedHistory } from './fork-history-read.js'
import { ownerOf, laneSpanWithMoved, movedFromOf, branchHeldMarksOf, withReturnedHistory, continuedSpan, takenBackCutSql, spanBeforeJson, plainSpan, type BranchHeld, type LaneRef } from './fork-owner.js'
import { readRunCensus, runLabelsOf, namespaceOfRun, type RunCensus } from './workflow-run-census.js'
import { workerLegsOfWorkflowRun, importedWorkerRowsOfRun } from './worker-starts.js'
import type { RunLabels, TrailMatch } from './search-aside.js'
import { leftOutWords, notesLengthOf } from './compaction-preview.js'
import { leftOutSummariesTerm, workflowRunsOfTree, workflowSummaryClassOf, LEFT_OUT_WRITER_SQL, type WorkflowSummaryClass } from './workflow-handoff.js'
import {
  lanesReadingOf, STATE_STOPPED_WITH_SESSION, STATE_STOPPED_BEFORE_FINISHING, runStateFactsOf, runStateFactsFrom, importedRunStateRead,
  RUN_STATE_NOT_CARRIED, type ImportedRunState,
} from './run-read.js'
import { settleLiveLanesOfRun, settleLanesOfEarlierLaunch, releaseSettledRepliesOfRun, settleByFailure, failureErrorOf, releaseReply, replyCutMark, turnFailedLine, resumedLine, TURN_FAILED_KIND, RESUMED_KIND, SUBAGENT_REMARKS_KIND, EXTRA_DETAIL_KEY, REMARKS_SOURCE, REMARKS_UNKNOWN, NOTICED_BY_WORKFLOW_RESULT, lanesOfRun, OUTCOME_LIVE, OUTCOME_NO_END, EXTRA_DETAIL_MARK, CLIENT_WORDS_MARK, type LaneRead, laneIdsOfRun, subagentLanesOfStore, subagentLanesOfSessions, hasSubagentLane, type StoreLane, sessionsContinuing, laneRowKey } from './subagent-endings.js'
import {
  DEDUP_WINDOW_SECS,
  autoEntriesFor,
  MAX_STORE_BYTES_DEFAULT,
  MAX_SESSIONS_DEFAULT,
  activeIndexCap,
  COMPACTION_SUMMARY_PREVIEW_CAP,
} from './persistence/capture-constants.js'

/** The text of a hooks-door first-moment row (D298, D320): the door sees
 *  no prompt (the Agent tool carries it), so the row says in its own words
 *  what the leg was handed, the rows themselves referenced by id, never
 *  copied. Distinct per leg, so no two legs' rows deduplicate. */
export function hooksFirstMomentText(role: string, agentId: string, run: string | null, key: string | null, briefs: number, checkpoints: number): string {
  const where = key !== null ? `under the key "${key}" on the run "${run}"` : `with an ambiguous key${run ? ` on the run "${run}"` : ''}`
  return `treecontext: the first moment of the ${role} leg (agent ${agentId}) ${where}, through the hooks door: `
    + `${briefs} ${briefs === 1 ? 'brief' : 'briefs'} and ${checkpoints} ${checkpoints === 1 ? 'checkpoint' : 'checkpoints'} in effect, referenced by id. `
    + `${PROMPT_UNSEEN_SENTENCE}`
}

/** The text of a `claude -p` child's first-moment row when its own
 *  session-start hook is the door (D295, D298): the same kind of line the
 *  hooks door writes for a subagent leg, the prompt being the child's own
 *  argument, unseen by the hook. */
export function workerHookFirstMomentText(role: string, sessionId: string, run: string | null, key: string | null, briefs: number, checkpoints: number, invalid = false): string {
  if (invalid) {
    return `treecontext: the first moment of a worker (session ${sessionId}) through the session-start hook of a \`claude -p\` child: `
      + 'its ticket could not be read whole, so it was told its instructions were invalid. Its prompt is the child\'s own argument and is not seen by this door.'
  }
  const where = key !== null ? `under the key "${key}" on the run "${run}"` : `with no key on the run "${run}"`
  return `treecontext: the first moment of the ${role} worker (session ${sessionId}) ${where}, through the session-start hook of a \`claude -p\` child: `
    + `${briefs} ${briefs === 1 ? 'brief' : 'briefs'} and ${checkpoints} ${checkpoints === 1 ? 'checkpoint' : 'checkpoints'} in effect, referenced by id. `
    + 'Its prompt is the child\'s own argument and is not seen by this door.'
}

/** The rows the ticket door writes in a worker's lane on its behalf:
 *  none of them is the worker's own write (D303's "its one row"). */
const DOOR_ROW_KINDS: ReadonlySet<string> = new Set([FIRST_MOMENT_KIND, SEND_BACK_KIND])

/** A call's exit class is counted only on a captured tool row: the drain's
 *  `auto-capture` with a `tool_name` (the insert tool drops `exit_type` from
 *  a caller's row it labels `auto-capture`; on any other row `exit_type` is a
 *  caller's word and counts nothing), in the store's own lanes. An SQL
 *  conjunct, `AND ...`. */
const CAPTURED_TOOL_ROW = " AND COALESCE(source_label, '') = 'auto-capture' AND json_extract(metadata_json, '$.tool_name') IS NOT NULL"
  // Never an imported row or a merge's copy: another store's word about a call.
  + " AND COALESCE(json_extract(metadata_json, '$.session_id'), '') NOT LIKE 'handoff:%' AND json_extract(metadata_json, '$._merge_label') IS NULL"

export interface FlatStoreOptions {
  database: Database
  namespace?: string
  ownsDatabase?: boolean
  migrate?: boolean
  /** TEST-ONLY schema ceiling override (D265): the highest store version
   *  this open accepts, default the ladder's head. Production never sets
   *  it; see MigrationOptions.schemaCeiling. */
  schemaCeiling?: number
  /** Retain auto-capture from the most recent N sessions (D6). Default 100;
   *  the serve path passes the config file's `[retention] max_sessions`
   *  when set (D141). */
  maxSessions?: number
  /** Hard cap on auto-capture entries (D6 safety net). Default: 200 per
   *  configured session (D255), so 20_000 at the default cap of 100. */
  maxAutoEntries?: number
  /** Run the retention sweep every N inserts. Default 50. */
  retentionInterval?: number
  /**
   * C3: store-byte budget (sum of stored content byte lengths) before the
   * demotion sweep starts stripping oldest-first non-protected auto-capture
   * rows back to their index text. Default 256 MiB (D141, raised from
   * 128 MiB by the owner's ruling of 2026-11-19); the serve path
   * passes the config file's `[retention] max_store_bytes` when set.
   */
  maxStoreBytes?: number
  /**
   * Directory for session archives written by the eviction valve (whole
   * sessions in export format, one file each, before their rows are
   * tombstoned and deleted). Default: an `archive/` directory next to the
   * database file. When neither this option nor a database path is
   * available (in-memory store), the valve DEMOTES but never evicts —
   * the store never destroys what it cannot archive.
   */
  archiveDir?: string
  /**
   * Called right before the store's long SYNCHRONOUS phases (the
   * retention sweep and its VACUUM), which block the event loop and
   * starve any setInterval-based lease heartbeat the owning process
   * runs (release-diff review 2026-08-15: a >90s VACUUM let a second
   * server seize the namespace mid-write). The serve path passes its
   * LeaseClient's renewAll here, buying the full TTL for the blocking
   * phase. Best-effort: throws are the caller's to swallow. A phase
   * that alone exceeds the TTL still starves — documented residual.
   */
  maintenanceHeartbeat?: () => void
  /**
   * Open for reading only — pass a read-only SQLite connection alongside.
   * Skips open-time bookkeeping writes and forces migrations off (a store
   * with pending migrations fails loudly instead of mid-write); any write
   * operation fails loudly on the read-only connection.
   */
  readOnly?: boolean
}

const IMPORT_MAX_JSON_BYTES = 5 * 1024 * 1024
const IMPORT_MAX_NODES = 10_000

/** The columns every export reads, in one spelling. */
const EXPORT_COLUMNS =
  'SELECT node_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, ' +
  'summary_stale, read_only, decay_exempt, utility_score, source_label, metadata_json, rowid AS _rid'

/** One exported entry, the shape every export file carries. */
export interface ExportedNode {
  nodeId: unknown
  parentId: unknown
  depth: unknown
  isLeaf: boolean
  content: string
  summary: unknown
  createdAt: unknown
  updatedAt: unknown
  summaryStale: boolean
  readOnly: boolean
  decayExempt: boolean
  utilityScore: unknown
  sourceLabel: unknown
  metadata: Record<string, unknown> | null
  /** The row's place in the order of capture of the store that wrote the
   *  file (owner ruling 15, persistence/capture-seq.ts): its rowid there,
   *  which orders the rows as their capture numbers do. Only its order
   *  among the file's rows means anything. Absent from a file an older
   *  build wrote. */
  captureSeq?: number
  /** D1140: on a lane read, a row its subagent wrote while a /branch held
   *  the lane, before the lane was taken back (fork-owner.ts
   *  branchHeldMarksOf): the branch's session and the take-back. Read at
   *  the read, never stored. */
  heldByBranch?: BranchHeld
  /** D1617: on a row of a client kind returned by id or on the client's
   *  own trail, the line saying whose it is (clientKindLine). Read at the
   *  read, never stored. */
  whose?: string
}

/** D1101: a reply of a session's own agent (role `assistant`, no tool, in
 *  the session's own lane, not a subagent's): the row a turn ends with. */
function isMainReply(meta: Record<string, unknown> | null, laneKey: string): boolean {
  return meta?.['role'] === 'assistant' && !meta['tool_name'] && laneKey === sessionOf(meta)
}

/** What a capture-gap row's reader adds once its event was kept after all
 *  (held-events.ts GAP_EVENT_KEPT_KEY): the row's own text, written when the
 *  event was taken as lost, is never rewritten. */
function keptAfterAllNote(meta: Record<string, unknown> | null, text: string): string {
  return meta?.['source'] === 'capture-gap' && meta[GAP_EVENT_KEPT_KEY] === true && !text.endsWith(GAP_KEPT_AFTER_ALL_NOTE) ? `\n${GAP_KEPT_AFTER_ALL_NOTE}` : ''
}

/** The reverse of withKeptNote, for an entry of an export: one trailing
 *  newline and the line are taken off a kept capture-gap entry. */
function withoutKeptNote(meta: Record<string, unknown> | null, text: string): string {
  const tail = `\n${GAP_KEPT_AFTER_ALL_NOTE}`
  return meta?.['source'] === 'capture-gap' && meta[GAP_EVENT_KEPT_KEY] === true && text.endsWith(tail) && text.length > tail.length ? text.slice(0, -tail.length) : text
}
const withKeptNote = (text: string, meta: Record<string, unknown> | null): string => text + keptAfterAllNote(meta, text)

function exportNode(r: Record<string, unknown>): ExportedNode {
  const metadata = parseMeta(r['metadata_json'] as string | null)
  return {
    nodeId: r['node_id'],
    parentId: r['parent_id'],
    depth: r['depth'],
    isLeaf: Number(r['is_leaf']) !== 0,
    content: withKeptNote(decodeContent(r['content'] as string | Buffer | null), metadata),
    summary: r['summary'],
    createdAt: r['created_at'],
    updatedAt: r['updated_at'],
    summaryStale: Number(r['summary_stale']) !== 0,
    readOnly: Number(r['read_only']) !== 0,
    decayExempt: Number(r['decay_exempt']) !== 0,
    utilityScore: r['utility_score'],
    sourceLabel: r['source_label'],
    metadata,
    ...captureSeqField(r),
  }
}

/** D1617: an exported row of a client kind with its line saying whose it is. */
function withWhose(n: ExportedNode): ExportedNode {
  const whose = clientKindLine(n.metadata?.['kind'], n.createdAt, n.metadata?.['_writer_agent_id'])
  return whose !== null ? { ...n, whose } : n
}

/** The exported row's place in its store's order of capture: its rowid,
 *  which orders the store's rows as their capture numbers do and places a
 *  row with no number (an older server's, in the upgrade window) where it
 *  was written (capture-seq.ts). Every row read with `_rid` carries one. */
function captureSeqField(r: Record<string, unknown>): { captureSeq?: number } {
  const v = r['_rid']
  return typeof v === 'number' || typeof v === 'bigint' ? { [CAPTURE_SEQ_FIELD]: Number(v) } : {}
}

// conversation_window (W5): neighbor entries are head-truncated at 700
// chars (calibration: truncates 0% of the captured assistant/tool stream);
// the anchor gets the capture layer's own user-message cap (2,000) so
// anchors arrive whole.
export const WINDOW_NEIGHBOR_MAX_CHARS = 700
export const ANCHOR_MAX_CHARS = 2000

interface NodeRow {
  node_id: string
  content: string
  summary: string
  created_at: number
  metadata_json: string | null
  source_label: string | null
}

/** A row from the session/time neighbor or anchor lookups (conversation_window). */
interface WindowRow {
  node_id: string
  content: unknown
  created_at: number
  rowid: number
  metadata_json: string | null
  index_len: number | null
  preview_len: number | null
  source_label: string | null
}

/** W5: head-truncate at `cap`, chars-removed count in the marker. */
function truncateWindowContent(content: string, cap: number): { content: string; truncated: boolean } {
  if (content.length <= cap) return { content, truncated: false }
  const removed = content.length - cap
  return { content: content.slice(0, cap) + `…[truncated ${removed} chars]`, truncated: true }
}

/** D1621: a row's text as a reader shows it, with the boundaries its view
 *  is cut at (an old recovery row's view is not its stored length). */
/**
 * D1622 (review 12-2 B3): a row an import or a merge lands keeps no stamp
 * that says its text came through this store's fence: a recovery row's
 * `_quotes_fenced` (D1621) and a read echo's `_output_fenced` (D1622) are
 * another store's word, or an earlier one's, and the fence a restore or a
 * merge sets (D1619: its compaction summaries fenced) is not the one they
 * were written under. The row is then shown through its view, judged
 * against the receiving store. Every other key as it came.
 */
function carriedIn(meta: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!meta || (!(RECOVERY_QUOTES_FENCED_KEY in meta) && !(ECHO_OUTPUT_FENCED_KEY in meta))) return meta
  const out = { ...meta }
  delete out[RECOVERY_QUOTES_FENCED_KEY]
  delete out[ECHO_OUTPUT_FENCED_KEY]
  return out
}

/**
 * D1662: a hit's metadata as the reply shows it: a `role` is the capture's
 * only on a row the hooks captured in this store (capture-marks.ts
 * isCapturedRow). On any other row (a note, a row the insert tool wrote
 * whatever label it claimed, an imported row, a merge's copy) the role its
 * metadata names is its writer's claim, shown as `claimed_role`, and the
 * row's `role` reads "note". Read at the read, never stored. A capture's
 * label on such a row is a claim too, shown as `claimed_source` (review
 * 13-1 N6).
 */
function roleShownOf(sourceLabel: string | null, meta: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!meta || typeof meta['role'] !== 'string' || isCapturedRow(sourceLabel, meta)) return meta
  const { role, ...rest } = meta
  if (rest['source'] !== 'auto-capture') return { ...rest, role: 'note', claimed_role: role }
  const { source, ...others } = rest
  return { ...others, role: 'note', claimed_role: role, claimed_source: source }
}

type ReadView = (decoded: string, meta: Record<string, unknown> | null) => [string, Record<string, unknown> | null]

function toWindowEntry(row: WindowRow, cap: number, view: ReadView): WindowEntry {
  const meta = applyLiftedBoundaries(parseMeta(row.metadata_json), row.index_len, row.preview_len)
  // C4: window entries are contextual glue — the full tail never leaks
  // through a window; the base text is the index view, with the window's
  // own cap applied on top. D1621: an old recovery row's view first.
  const [viewedText, viewedMeta] = view(decodeContent(row.content as string | Buffer | null), meta)
  const { content, truncated } = windowTextOf(viewedText, viewedMeta, cap)
  const entry: WindowEntry = { nodeId: row.node_id, content, createdAt: row.created_at, truncated }
  // D1662: a role and a tool are shown as a capture's only for a row the
  // hooks captured in this store (capture-marks.ts isCapturedRow); any other
  // row is a note by its writer, whatever its metadata claims.
  if (isCapturedRow(row.source_label, meta)) {
    const role = meta?.['role']
    if (typeof role === 'string') entry.role = role
    const toolName = meta?.['tool_name']
    if (typeof toolName === 'string') entry.toolName = toolName
  } else entry.role = 'note'
  // D1617: a neighbour of a client kind says whose it is.
  const whose = clientKindLine(meta?.['kind'], row.created_at, meta?.['_writer_agent_id'])
  if (whose !== null) entry.whose = whose
  return entry
}

// parseMeta moved to dedup-identity.ts with the other classifying inputs.

// sessionOf / isAutoCaptureSource / dedupClassOf and the rest of the
// classifying inputs live in dedup-identity.ts (program G): the arbiter
// backfill must share them byte-identically with every write path.

function isProtected(
  meta: Record<string, unknown> | null,
  source: string | null,
  decayExempt: boolean,
  readOnly: boolean,
): boolean {
  if (source !== 'auto-capture') return true // agent-authored
  // A run's own rows, a leg's summary row among them (it names its run),
  // are agent-authored whatever the label says (D319, D339): the drain
  // labels a SubagentStop report `auto-capture`, and the label must not
  // hand a leg's return to the valve. A plain subagent's summary names no
  // run and stays capture, as today (D305, D263). A leg's first-moment and
  // send-back rows are not here: they are the door's capture, and the valve
  // treats them as capture.
  if (isRunAuthored(meta)) return true
  if (decayExempt || readOnly) return true
  if (!meta) return false
  return meta['next_session'] === true || meta['status'] === 'active'
}

/** The valid boundary stored under `key`, or null when the row has none (or
 *  it covers the whole content — e.g. after C3 demotion, when there is
 *  nothing beyond the index view to advertise). */
function boundaryOf(meta: Record<string, unknown> | null, key: string, contentLength: number): number | null {
  const len = meta?.[key]
  if (typeof len === 'number' && Number.isFinite(len) && len >= 0 && len < contentLength) return len
  return null
}

/** The agent id a row names, its own or, on an imported one, its file's
 *  claim; '' where it names none (the session's own agent). */
function agentNamed(meta: Record<string, unknown> | null): string {
  const claims = meta?.[HANDOFF_CLAIMS_KEY]
  const id = meta?.['_writer_agent_id'] ?? (claims !== null && typeof claims === 'object' ? (claims as Record<string, unknown>)['_writer_agent_id'] : undefined)
  return typeof id === 'string' ? id : ''
}

/** The DISPLAY boundary of a row: `_preview_len` when present (schema 18+,
 *  where the FTS view can extend past the preview), else `_index_len` (the
 *  pre-018 shape, where one number was both boundaries). A stamped
 *  `_preview_len` that covers the whole content means "display it all":
 *  it is authoritative, and the fallback never reads an index boundary
 *  narrower than the content as a display cut (a D261 echo indexes its
 *  arguments only, yet a hit on it shows its output). */
function displayLenOf(meta: Record<string, unknown> | null, contentLength: number): number | null {
  const preview = meta?.[EXPLICIT_PREVIEW_LEN_KEY]
  if (typeof preview === 'number' && Number.isFinite(preview) && preview >= contentLength) return null
  return (
    boundaryOf(meta, EXPLICIT_PREVIEW_LEN_KEY, contentLength) ??
    boundaryOf(meta, EXPLICIT_INDEX_LEN_KEY, contentLength)
  )
}

/** D1906: the part of Claude Code's summary at a compaction that a reader is
 *  shown, `width` characters at most; null for a row of any other kind, and
 *  where the whole fits. Such a summary takes 18,000 to 31,000 characters on a
 *  real journal. Read from the kind and the text (D1911: from where the
 *  summary begins, compaction-preview.ts), not from a boundary stamped at
 *  capture, so an entry an earlier release kept is bounded with no change to
 *  it, and what retention keeps of one is as before. */
function summaryPartOf(decoded: string, meta: Record<string, unknown> | null, width: number): { text: string; before: number; after: number } | null {
  const shown = Math.min(displayLenOf(meta, decoded.length) ?? decoded.length, width)
  if (meta?.['kind'] !== COMPACTION_SUMMARY_KIND || decoded.length <= shown) return null
  const before = notesLengthOf(decoded)
  const text = decoded.slice(before, before + shown)
  return { text, before, after: decoded.length - before - text.length }
}

/** C4 read side (D1): a hit on a row with a full tail returns the display
 *  preview plus an availability marker. Presentation-only — never stored,
 *  never indexed (JF-9); exports return the raw content, but for a
 *  hand-back call's row of a lane read (D1835, trail-preview.ts).
 *
 *  Demoted rows advertise their loss the same way: the sweep records the
 *  pre-demotion length and archive path in metadata, so the hit says where
 *  the truncated tail lives instead of presenting the stump as whole.
 *  (Rows demoted before the 2026-07-31 archive-before-shrink ruling carry
 *  neither key — for those the loss is unrecorded and the stump is all
 *  there is to return.) */
function presentContent(decoded: string, meta: Record<string, unknown> | null): string {
  return withKeptNote(presentStored(decoded, meta), meta)
}

/** D1911: the end of a compaction summary's marker where its preview does not
 *  begin at the entry's start. */
function leftOutOf(part: { before: number; after: number }): string {
  return part.before > 0 ? `; left out: ${leftOutWords(part.before, part.after)}` : ''
}

function presentStored(decoded: string, meta: Record<string, unknown> | null): string {
  if (meta?.['_demoted'] === true) {
    const fullLen = meta['_full_len']
    const archive = meta['_archive_path']
    if (typeof fullLen === 'number' && fullLen > decoded.length && typeof archive === 'string') {
      // The path itself stays in metadata (_archive_path) — hits carry
      // metadata, and an absolute path in content would outlive file
      // moves and leak host layout into every reader (round-2 R11).
      // D1906: what retention kept of a compaction summary is still longer
      // than a hit's preview; the rest of that is read by its id.
      const part = summaryPartOf(decoded, meta, COMPACTION_SUMMARY_PREVIEW_CAP)
      const shown = part === null ? decoded : `${part.text}…[preview; the ${decoded.length} chars kept via treecontext_export${leftOutOf(part)}]`
      return shown + `…[demoted; full content ${fullLen} chars archived — path in _archive_path]`
    }
    return decoded
  }
  const part = summaryPartOf(decoded, meta, COMPACTION_SUMMARY_PREVIEW_CAP)
  if (part !== null) return `${part.text}…[preview; full content ${decoded.length} chars via treecontext_export${leftOutOf(part)}]`
  const len = displayLenOf(meta, decoded.length)
  if (len === null) return decoded
  return decoded.slice(0, len) + `…[preview; full content ${decoded.length} chars via treecontext_export]`
}

/** Window base text: the display view without the marker (the window's own
 *  caps and truncation notices apply on top). */
function indexViewOf(decoded: string, meta: Record<string, unknown> | null): string {
  const len = displayLenOf(meta, decoded.length)
  return len === null ? decoded : decoded.slice(0, len)
}

/** A neighbour's text in a window, within the window's cap. A compaction
 *  summary's is cut from where the summary begins (D1911), and its notice
 *  counts what was left out of the whole entry, on both sides (D1910). */
function windowTextOf(decoded: string, meta: Record<string, unknown> | null, cap: number): { content: string; truncated: boolean } {
  const part = summaryPartOf(decoded, meta, cap)
  if (part === null) return truncateWindowContent(indexViewOf(decoded, meta), cap)
  const removed = part.before + part.after
  return { content: `${part.text}…[truncated ${removed} chars${part.before > 0 ? `: ${leftOutWords(part.before, part.after)}` : ''}]`, truncated: true }
}

/** Tokenize free text the way the MATCH builder sees it. */
function ftsTokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+/gu) ?? []
}

/** Build an FTS5 MATCH from tokens: each one quoted (operators
 *  neutralized) and OR-joined for bm25 ranking. */
function buildFtsMatch(tokens: string[]): string {
  if (tokens.length === 0) return ''
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ')
}

/** High-DF pruning kicks in only past this corpus size — small stores are
 *  fast regardless and their frequency stats are noise. */
const DF_PRUNE_MIN_DOCS = 256
/** A token matching more than this fraction of the corpus carries ~zero
 *  IDF signal but forces every containing row into the bm25 candidate set
 *  — the canonical session-start query is mostly such tokens. */
const DF_PRUNE_FRACTION = 0.5

/** The fewest places a page must have for its last one to be the seat of
 *  the newest live pointer (D374, D1776): a page of one keeps its best hit. */
const SEAT_MIN_PLACES = 2

/**
 * Fold the cross-writer supersedes targets (D169) into an insert's
 * supersession outcome: when the row landed they are its references
 * (`referenced`); when the insert was a dedup hit the incoming refs went
 * nowhere, so each is a miss that says why the target was not retired.
 */
/** D150's lane scope as SQL over `nodes` (alias prefix `p`, '' or 'n.'):
 *  rows whose store-stamped `_writer` is one of the scope's writers, or
 *  whose id it names. Null when there is no scope. */
function laneScopeSql(scope: QueryOptions['laneScope'], p: string): { sql: string; params: unknown[] } | null {
  if (!scope) return null
  const parts: string[] = []
  const params: unknown[] = []
  if (scope.writers.length > 0) {
    parts.push(`json_extract(${p}metadata_json, '$._writer') IN (${scope.writers.map(() => '?').join(',')})`)
    params.push(...scope.writers)
  }
  for (const prefix of scope.writerPrefixes ?? []) {
    parts.push(`json_extract(${p}metadata_json, '$._writer') LIKE ? ESCAPE '\\'`)
    params.push(`${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
  }
  if ((scope.runs ?? []).length > 0) {
    parts.push(`json_extract(${p}metadata_json, '$._writer_run') IN (${scope.runs!.map(() => '?').join(',')})`)
    params.push(...scope.runs!)
  }
  if ((scope.agentIds ?? []).length > 0) {
    parts.push(`json_extract(${p}metadata_json, '$._writer_agent_id') IN (${scope.agentIds!.map(() => '?').join(',')})`)
    params.push(...scope.agentIds!)
  }
  if (scope.ids.length > 0) {
    parts.push(`${p}node_id IN (${scope.ids.map(() => '?').join(',')})`)
    params.push(...scope.ids)
  }
  return { sql: parts.length > 0 ? `(${parts.join(' OR ')})` : '0', params }
}

function withForeign(
  sup: { superseded?: string[]; supersedeMisses?: SupersedeMiss[] },
  foreign: string[],
  landed: boolean,
): { superseded?: string[]; supersedeMisses?: SupersedeMiss[]; referenced?: string[] } {
  if (foreign.length === 0) return sup
  if (landed) return { superseded: sup.superseded ?? [], ...sup, referenced: foreign }
  return {
    superseded: sup.superseded ?? [],
    ...sup,
    supersedeMisses: [...(sup.supersedeMisses ?? []), ...foreign.map((nodeId) => ({ nodeId, reason: 'other_writer' as const }))],
  }
}

/** The ids a metadata value names: one id or a list of them. */
function idsIn(v: unknown): string[] {
  if (typeof v === 'string' && v !== '') return [v]
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []
}

/** The writer a door's own stamp names, if it names one. */
function stampedWriter(stamped: Record<string, unknown> | undefined): string | null {
  const w = stamped?.['_writer']
  return typeof w === 'string' && w.trim() !== '' ? w : null
}


/** A run's open or close that names no one (D515, D516, D540): not yet
 *  known when a door stamped it and could not tell the writer, or the
 *  session it was called in was not identified (the tools door; learned
 *  from the call's echo or the session's registration, run-by-names.ts);
 *  never identified when the library's caller named no one, with no session
 *  to learn it from. Never "unnamed". */
function unknownBy(pending: boolean, stamped: Record<string, unknown> | undefined): Record<string, unknown> {
  return pending || stamped !== undefined ? { [BY_SRC_KEY]: BY_PENDING } : { [BY_SRC_KEY]: BY_NEVER_IDENTIFIED, [BY_WHY_KEY]: WHY_LIBRARY_NAMED_NO_ONE }
}

/** A run's open or close line, with the caller's own words after it when
 *  they say more than the line already does (D337: an agent's open or
 *  close through the tools is the harness's record, its words kept). */
function withNote(line: string, note: string | undefined): string {
  const n = note?.trim() ?? ''
  return n === '' || line.endsWith(n) ? line : `${line}\n\n${n}`
}

/** The library door's read of where a declared writer runs (D293): git's
 *  answer for the directory, once per directory per process. */
const gitSelfCache = new Map<string, { worktree: string | null; branch: string | null; cwd: string }>()
async function gitSelfFor(cwd: string): Promise<{ worktree: string | null; branch: string | null; cwd: string }> {
  const hit = gitSelfCache.get(cwd)
  if (hit) return hit
  let self: { worktree: string | null; branch: string | null; cwd: string } = { worktree: null, branch: null, cwd }
  try {
    const { gitSelfOf } = await import('./hooks/git-self.js')
    const g = gitSelfOf(cwd)
    self = { worktree: g.worktree, branch: g.branch, cwd }
  } catch { /* no git here: the directory alone is what the door could read */ }
  gitSelfCache.set(cwd, self)
  return self
}

/**
 * fsync a directory so the entries created in it are durable. POSIX only:
 * Windows cannot open a directory as a file descriptor, and its file
 * fsync already covers the entry. A filesystem that refuses a directory
 * sync (EINVAL, ENOTSUP, EPERM) is treated as one that cannot offer it;
 * any other failure (EIO) propagates, so the valve refuses to move rows
 * on a copy it could not make durable.
 */
function syncDirectory(dir: string): void {
  if (process.platform === 'win32') return
  let fd: number | null = null
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EINVAL' && code !== 'ENOTSUP' && code !== 'EPERM') throw err
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** A search's lane scope (QueryOptions.laneScope). */
export type QueryLaneScope = NonNullable<QueryOptions['laneScope']>

export class FlatStore implements MemoryStore {
  private readonly db: Database
  private readonly persistence: Persistence
  readonly namespace: string
  private readonly ownsDatabase: boolean
  private readonly treeId: number
  private readonly maxSessions: number
  private readonly maxAutoEntries: number
  private readonly retentionInterval: number
  private readonly maxStoreBytes: number
  private readonly archiveDir: string | null
  /** Renews the OWNING PROCESS's leases before long synchronous phases —
   *  see FlatStoreOptions.maintenanceHeartbeat. */
  private readonly maintenanceHeartbeat: (() => void) | null
  // Dedup enforcement lives in the STORE (G2, store-as-arbiter): curated
  // dedup is the partial unique index idx_nodes_curated_fp (a ticket-door
  // worker's, idx_nodes_worker_curated_fp, by its session, D391); the auto
  // window is the dedup_anchors table, keyed (tree_id, session_key,
  // fingerprint) — the double-fire being suppressed is a same-session
  // phenomenon, and a fingerprint-only key would let a foreign session
  // interleaving identical content steal the slot (round-2 review, R5).
  // The in-memory fingerprint maps and their open-time warm scan retired
  // with G2: every consumer that opens the file inherits the invariants,
  // and anchor state (last_seen slides) survives reopen and is shared
  // across processes.
  /** Rows the demotion sweep proved unshrinkable (index text == stored
   *  content, e.g. untailed tool previews). Skipped before decode on later
   *  sweeps — a permanently-over-budget store must not re-decode the whole
   *  table every 50 inserts. Row CONTENT is immutable post-insert except
   *  through demotion itself, so entries never go stale — the V2 echo heal
   *  (the one other post-insert writer) touches session-identity metadata
   *  and session_key only, never content, so it cannot invalidate this
   *  cache. */
  private readonly unshrinkable = new Set<string>()
  private leaseClient: LeaseClient | null = null
  private insertsSinceSweep = 0
  private closed = false

  private constructor(db: Database, persistence: Persistence, treeId: number, opts: FlatStoreOptions) {
    this.db = db
    this.persistence = persistence
    this.treeId = treeId
    this.namespace = opts.namespace ?? 'project'
    this.ownsDatabase = opts.ownsDatabase ?? true
    this.maxSessions = opts.maxSessions ?? MAX_SESSIONS_DEFAULT
    // The net scales with the cap (D255): 200 entries per configured
    // session, so the default 100 keeps 20 000; an explicit option wins.
    this.maxAutoEntries = opts.maxAutoEntries ?? autoEntriesFor(this.maxSessions)
    this.retentionInterval = opts.retentionInterval ?? 50
    this.maxStoreBytes = opts.maxStoreBytes ?? MAX_STORE_BYTES_DEFAULT
    this.archiveDir = opts.archiveDir ?? (db.path ? join(dirname(db.path), 'archive') : null)
    this.maintenanceHeartbeat = opts.maintenanceHeartbeat ?? null
    // No warm scan (G2): dedup state lives in the store, so open reads
    // nothing — the every-row decode-and-fingerprint pass this loop used
    // to pay is gone with the maps it fed.
  }

  /** Class-scoped duplicate predicate for importJson/mergeFromNamespace —
   *  same semantics as insert() BY CONSTRUCTION: both consult the same
   *  Persistence.liveAnchor (window + node-exists re-verify, round-3
   *  S1/S3 semantics kept) and the same curated-holder predicate the
   *  unique index enforces. */
  private isDuplicateInStore(
    fp: string,
    sourceLabel: string | null | undefined,
    meta: Record<string, unknown> | null,
    createdAt: number,
  ): boolean {
    return this.isDuplicateInTree(this.treeId, fp, sourceLabel, meta, createdAt)
  }

  /** The same predicate against an arbitrary destination tree — the store
   *  merge writes into one dst tree per SOURCE namespace (F3), not into
   *  this FlatStore's own namespace, and the dedup scope must follow the
   *  tree the row actually lands in. `isDuplicateInStore` is this with
   *  `this.treeId`; there is one predicate, not two. */
  private isDuplicateInTree(
    treeId: number,
    fp: string,
    sourceLabel: string | null | undefined,
    meta: Record<string, unknown> | null,
    createdAt: number,
    keptApart?: (nodeId: string) => boolean,
  ): boolean {
    const cls = dedupClassOf(sourceLabel, meta)
    if (cls === 'auto') {
      // D1784: a merge's two copies of one summary are one, whichever
      // source they came from (no D1175 keeping apart).
      if (this.compactionSummaryHeld(treeId, fp, meta, true) !== undefined) return true
      const into = this.autoFoldTarget(treeId, anchorKeyOf(meta), fp, meta, createdAt)
      if (into === undefined) return false
      // D1175: a merge copies a source journal whose own fold already ran.
      // A main agent's reply it kept apart from an identical one is a turn
      // of its own, not folded into that row's copy (made by this merge or
      // an earlier merge of the same source); the folded prompt that told
      // the two apart may not be in the copy (its moment lives only in the
      // source's slid anchor).
      return !(keptApart?.(into.nodeId) === true && isMainReply(meta, anchorKeyOf(meta)))
    }
    // Owner rulings 16 and D802: a note is a duplicate only of a row of its
    // own lane whose writer is known (noteFoldOf).
    if (cls === GUESSED_CURATED_CLASS || cls === SUBAGENT_CURATED_CLASS || cls === 'curated') return this.noteFoldOf(treeId, fp, meta, cls).into !== undefined
    // A recovery row dedups by its claim (D375); a run's rows by identity
    // alone, never by text (D329).
    // D391: a worker's curated row dedups within its own session alone.
    if (cls === WORKER_CURATED_CLASS) return this.persistence.workerHolder(treeId, sessionOf(meta), fp) !== undefined
    return this.recoveryHolder(treeId, meta) !== undefined
  }

  /**
   * Where a note folds, by the owner's ruling D802 (amending D796): only
   * into a row of the same writer's lane whose writer is known, never
   * across lanes, so a subagent's note is never left out of its own lane.
   *  - A known subagent's note (SUBAGENT_CURATED_CLASS) folds into its own
   *    lane's row of that text (Persistence.subagentHolder), and into no
   *    other: not the main agent's, not another subagent's, not one of an
   *    earlier session, nor a helper's of another session that carries the
   *    same local agent id (D802: the lane's sessions bound the lookup).
   *  - A note whose writer is a guess (owner ruling 16) folds only where
   *    the guess names one lane: a provisional stamp names the one subagent
   *    live while the session's own agent was silent since its start, and
   *    the note folds into that subagent's own row. A concurrent or
   *    ambiguous stamp names none (the writer may be the main agent or any
   *    live subagent): the note is never folded and lands as its own row,
   *    settled at its echo (writer-heal.ts settleNoteClass).
   *  - A note of a session's own agent (`'curated'`) folds into the tree's
   *    slot holder as before (D164, D391: across that agent's sessions and
   *    checkouts), unless the holder is a subagent's row kept from before
   *    D802: then into the own-agent note that landed beside it, or, none
   *    having landed, it lands beside it itself (Persistence.insertNode).
   */
  private noteFoldOf(treeId: number, fp: string, meta: Record<string, unknown> | null, cls: string): { into?: string } {
    if (cls === SUBAGENT_CURATED_CLASS || cls === GUESSED_CURATED_CLASS) {
      const lane = cls === GUESSED_CURATED_CLASS && meta?.['_writer_src'] !== 'provisional' ? null : subagentLaneOf(meta)
      const into = lane !== null ? this.persistence.subagentHolder(treeId, lane, fp, sessionOf(meta)) : undefined
      return into !== undefined ? { into } : {}
    }
    const holder = this.persistence.curatedHolder(treeId, fp)
    if (holder === undefined) return {}
    if (!this.persistence.subagentHoldsSlot(treeId, fp)) return { into: holder }
    const twin = this.persistence.mainTwinBesideSlot(treeId, fp)
    return twin !== undefined ? { into: twin } : {}
  }

  /**
   * The row a captured row folds into, if any, and whether the fold rides
   * the lane's window anchor (D2's window, D509's lane key).
   *
   * A row with no call id folds into the live anchor of its lane and text,
   * as before. Left as built, for the owner: that anchor may be a row that
   * carries an id, so an id-less copy of a call folds into the call's row.
   *
   * Owner ruling 14: a call that carries the client's own id folds only
   * into the row of that same call, a re-delivery of it, found by its
   * session, its id and its text inside the window, never through the
   * anchor: the anchor is one per lane and text and moves to the newest
   * identical row, so a call of another id (or a row with none) between
   * the two deliveries would hide the first. Never into another call's row
   * nor a row with no id. One predicate for the insert, the import and the
   * merge.
   */
  private autoFoldTarget(
    treeId: number, sessionKey: string, fp: string, meta: Record<string, unknown> | null, createdAt: number,
  ): { nodeId: string; viaAnchor: boolean } | undefined {
    const summary = this.compactionSummaryHeld(treeId, fp, meta, false)
    if (summary !== undefined) return { nodeId: summary, viaAnchor: false }
    const id = callIdOf(meta)
    if (id === null) {
      const anchor = this.persistence.liveAnchor(treeId, sessionKey, fp, createdAt, DEDUP_WINDOW_SECS)
      if (anchor === undefined) return undefined
      // D509: the anchor's row must be of the lane asked for. An
      // anchor beta.4 wrote for a subagent's row is keyed by its session
      // alone, the main agent's key now: a hit on it is a miss, never a
      // fold across the subagent and the main agent.
      if (anchorKeyOf(parseMeta(anchor.metadataJson)) !== sessionKey) return undefined
      // D1101: a main agent's reply is a new turn's, never folded, when a
      // developer turn of its lane lies between the anchor's row and it.
      if (isMainReply(meta, sessionKey) && this.developerTurnBetween(treeId, sessionKey, sessionOf(meta), anchor.createdAt, createdAt)) return undefined
      return { nodeId: anchor.nodeId, viaAnchor: true }
    }
    // idx_nodes_session_key (tree_id, session_key, created_at) bounds the
    // read to the session's rows inside the window.
    const own = this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key = ? AND created_at BETWEEN ? AND ?
         AND fingerprint = ? AND dedup_class = 'auto' AND json_extract(metadata_json, '$.tool_use_id') = ? LIMIT 1`,
    ).get(treeId, sessionOf(meta), createdAt - DEDUP_WINDOW_SECS, createdAt + DEDUP_WINDOW_SECS, fp, id) as { node_id: string } | undefined
    return own === undefined ? undefined : { nodeId: own.node_id, viaAnchor: false }
  }

  /**
   * D1784: the entry a compaction summary folds into, however long ago it
   * landed: one of the same lane and the same text fingerprint that is a
   * compaction summary, the oldest first; undefined for any other kind.
   * Claude Code delivers one compaction's summary again, and two
   * compactions never write the same text. The lane is the session and,
   * where the summary is a subagent's, that subagent (D1909): by its agent
   * id, never by its writer, which the restamp of a lane placed late
   * changes, and the session by `session_key`, which holds no agent.
   *
   * The drain reads this store's own summaries alone. With `copies` (an
   * import or a merge) a copy that was landed as a side call counts too
   * (D1619): a handoff's by the kind the file claims, a restore's or a
   * merge's by the lane it names: the session's by Claude Code's name with
   * no agent id, a subagent's by its id. The summarizer's own stop, of the
   * same text, names an agent id of its own and is neither.
   */
  private compactionSummaryHeld(
    treeId: number, fp: string, meta: Record<string, unknown> | null, copies: boolean,
  ): string | undefined {
    if (meta?.['kind'] !== COMPACTION_SUMMARY_KIND) return undefined
    const agent = agentNamed(meta)
    const landedCopy = copies
      ? ` OR COALESCE(json_extract(metadata_json, '$._handoff_claims.kind'), '') = '${COMPACTION_SUMMARY_KIND}'
          OR (json_extract(metadata_json, '$.kind') = '${CLIENT_SIDE_CALL_KIND}' AND json_extract(metadata_json, '$._handoff_file') IS NULL
            ${agent === '' ? `AND json_extract(metadata_json, '$._writer') = '${CLIENT_WRITER}'` : ''})`
      : ''
    // idx_nodes_session_key (tree_id, session_key, created_at) bounds the
    // read to the session's rows.
    const row = this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key = ? AND fingerprint = ? AND dedup_class = 'auto'
         AND (json_extract(metadata_json, '$.kind') = '${COMPACTION_SUMMARY_KIND}'${landedCopy})
         AND COALESCE(json_extract(metadata_json, '$._writer_agent_id'), json_extract(metadata_json, '$._handoff_claims._writer_agent_id'), '') = ?
       ORDER BY created_at ASC, rowid ASC LIMIT 1`,
    ).get(treeId, sessionOf(meta), fp, agent) as { node_id: string } | undefined
    return row?.node_id
  }

  /** D1101: whether a developer turn (a prompt, a task notification: an
   *  auto row of role `user` the hooks captured, D1661 turnBoundarySql,
   *  never one the insert tool wrote) of this lane was captured strictly between
   *  two moments of the session, in either order: a row of its own there,
   *  or a prompt folded there into an earlier identical one (its anchor slid
   *  to that moment). Read only where a main agent's reply meets a live
   *  anchor, bounded by the session's index and the window the two moments
   *  lie in. */
  private developerTurnBetween(treeId: number, laneKey: string, session: string, a: number, b: number): boolean {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const rows = this.db.prepare(
      `SELECT metadata_json FROM nodes WHERE tree_id = ? AND session_key = ? AND created_at > ? AND created_at < ?
         AND dedup_class = 'auto' AND ${turnBoundarySql()}`,
    ).iterate(treeId, session, lo, hi) as Iterable<{ metadata_json: string | null }>
    for (const r of rows) if (anchorKeyOf(parseMeta(r.metadata_json)) === laneKey) return true
    const folded = this.db.prepare(
      `SELECT 1 FROM dedup_anchors a JOIN nodes n ON n.node_id = a.node_id
         WHERE a.tree_id = ? AND a.session_key = ? AND a.last_seen > ? AND a.last_seen < ?
           AND n.dedup_class = 'auto' AND ${turnBoundarySql('n.')} LIMIT 1`,
    ).get(treeId, laneKey, lo, hi)
    return folded !== undefined
  }

  /** D375: the recovery row already written for this claim, the same
   *  snapshot (or staged row) and the same claiming session, in the tree;
   *  undefined when the row carries no claim or none is written yet. A
   *  re-drained claim finds its row; another claim never does, whatever
   *  its text. */
  private recoveryHolder(treeId: number, meta: Record<string, unknown> | null): string | undefined {
    const claim = recoveryIdentityOf(meta)
    if (!claim) return undefined
    const row = this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND json_extract(metadata_json, '$.source') = ?
         AND json_extract(metadata_json, '$.${claim.by}') = ? AND json_extract(metadata_json, '$.session_id') = ? LIMIT 1`,
    ).get(treeId, RECOVERY_SNAPSHOT_SOURCE, claim.id, claim.session) as { node_id: string } | undefined
    return row?.node_id
  }

  static async open(opts: FlatStoreOptions): Promise<FlatStore> {
    const db = opts.database
    const openOpts: { migrate?: boolean; readOnly?: boolean; schemaCeiling?: number } = {}
    if (opts.migrate !== undefined) openOpts.migrate = opts.migrate
    if (opts.schemaCeiling !== undefined) openOpts.schemaCeiling = opts.schemaCeiling
    if (opts.readOnly) openOpts.readOnly = true
    const persistence = Persistence.openLexical(db, openOpts)
    const treeId = persistence.ensureTree(0, opts.namespace ?? 'project')
    return new FlatStore(db, persistence, treeId, opts)
  }

  private ensureOpen(): void {
    if (this.closed) throw new Error('FlatStore is closed')
  }

  /**
   * The persistence layer. Exposes staging access so a FlatStore can back the
   * capture drain (IngestionLoop) with no embedder, journal, or BIRCH — the
   * agent store and the auto-capture journal are one unified store, separated
   * only by `source_label` + D6 retention. Mirrors `TreeContext.store`.
   */
  get store(): Persistence {
    return this.persistence
  }

  /** The session's registered self (D190), or null. */
  selfOfSession(sessionId: string): ReturnType<typeof selfOf> {
    this.ensureOpen()
    return selfOf(this.db, sessionId)
  }

  /** A search's scope as SQL over `nodes` (alias prefix `p`): D150's
   *  subagent scope and D374's placed lane, both when both are given;
   *  null when neither is. The same predicate confines the hits and every
   *  conversation window. */
  private scopeSql(opts: QueryOptions | undefined, p: string, laneIds?: string[]): { sql: string; params: unknown[] } | null {
    const sub = laneScopeSql(opts?.laneScope, p)
    const lane = opts?.lane !== undefined ? laneRowsSql(this.db, opts.lane, p, 'search', laneIds ?? this.laneReferencedIds(opts.lane)) : null
    if (sub && lane) return { sql: `(${sub.sql} AND ${lane.sql})`, params: [...sub.params, ...lane.params] }
    return sub ?? lane
  }

  /** D376: the placed lane a session runs in (`main` or
   *  `worktree:<name>`), read from its self registration; null for a
   *  session the registry does not place (unregistered, a worker). */
  placedLaneOf(sessionId: string | null): PlacedLane | null {
    this.ensureOpen()
    return placedLaneOf(this.db, sessionId)
  }

  /** D570, D656: what the journal's check in the field has found (the
   *  assumptions that look broken, each with the moment it was first seen
   *  and the client version); empty where it found nothing. */
  fieldFindings(): FieldFinding[] {
    this.ensureOpen()
    return readFindings(this.db)
  }

  /** D374: the entries a placed lane's default search reaches beyond its
   *  own rows, one hop: what the lane's live pointers reference, and the
   *  briefs addressed to its checkout (`brief_for` `main` or the
   *  worktree's name) with what they reference. A pointer is the lane's
   *  as the registry reads the lane (D376), by its session, never by its
   *  writer stamp: an earlier release's unstamped chapter in a worktree's
   *  session is the worktree's. */
  laneReferencedIds(lane: PlacedLane): string[] {
    return this.laneReach(lane).ids
  }

  /** The lane's one-hop reach (laneReferencedIds) and its own live
   *  pointers that are not bookmarks (a chapter, a decision, a plan alike),
   *  newest first, each with its session: the ones a scoped search keeps a
   *  seat for. Of the pointers its search finds, they are the lane's own as
   *  every reader reads a lane (D379, references.ts laneOfRow), so one the
   *  search finds but status gives another lane (an `ambiguous` writer's, a
   *  role's, an import) is never seated as the session's own (R12). The
   *  reach itself stays the scope's. */
  private laneReach(lane: PlacedLane): { ids: string[]; ownPointers: Map<string, string | null> } {
    this.ensureOpen()
    const checkout = checkoutOfLane(lane)
    const briefName = checkout ?? MAIN_WRITER
    const own = laneRowsSql(this.db, lane, '', 'search')
    // The pointer predicate is spelled as idx_nodes_resume_pointers' WHERE,
    // so the partial index answers it. A brief is written, never captured
    // (as checkpoints.ts newestBrief reads it), and a cheap text test runs
    // before the JSON read (metadata_json is always JSON.stringify's text).
    const pointers = this.db.prepare(
      `SELECT node_id, metadata_json, session_key FROM nodes WHERE tree_id = ?
         AND (json_extract(metadata_json, '$.next_session') = 1 OR json_extract(metadata_json, '$.status') = 'active')
         AND ${clientFenceSql('metadata_json')}
         AND ${own.sql}
       ORDER BY created_at DESC, rowid DESC`,
    ).all(this.treeId, ...own.params) as Array<{ node_id: string; metadata_json: string | null; session_key: string | null }>
    const briefs = this.db.prepare(
      `SELECT node_id, metadata_json FROM nodes WHERE tree_id = ?
         AND COALESCE(source_label, '') != 'auto-capture'
         AND instr(metadata_json, '"brief_for"') > 0 AND json_extract(metadata_json, '$.brief_for') = ?
         AND ${clientFenceSql('metadata_json')}`,
    ).all(this.treeId, briefName) as Array<{ node_id: string; metadata_json: string | null }>
    const ids = new Set<string>()
    const ownPointers = new Map<string, string | null>()
    const laneKey = lane === MAIN_WRITER ? MAIN_LANE : lane
    const placed = placementsOf(this.db, pointers.map((r) => r.session_key))
    for (const r of pointers) {
      const meta = parseMeta(r.metadata_json)
      for (const ref of refIdsOf(meta)) ids.add(ref)
      if (checkpointKindOf(meta) === 'chapter' && laneOfRow(meta, placed.get(r.session_key ?? '')) === laneKey) ownPointers.set(r.node_id, r.session_key)
    }
    for (const r of briefs) {
      ids.add(r.node_id)
      for (const ref of refIdsOf(parseMeta(r.metadata_json))) ids.add(ref)
    }
    return { ids: [...ids], ownPointers }
  }

  /** D1776: the lane's own live pointers in the order the seat prefers
   *  them: those of the caller's own session and the sessions it continues
   *  across a /clear (D216, the chain the /clear packet's chapter is read
   *  over) first, then the rest of the lane's, each newest first. The chain
   *  is read only where there is more than one pointer to choose from. */
  private seatOrder(ownPointers: ReadonlyMap<string, string | null>, session: string | undefined): string[] {
    const ids = [...ownPointers.keys()]
    if (ids.length < 2 || session === undefined) return ids
    const chain = new Set(registryChainOf(this.db, session))
    const mine = (id: string): boolean => chain.has(ownPointers.get(id) ?? '')
    return [...ids.filter(mine), ...ids.filter((id) => !mine(id))]
  }

  /** D190: how a row written through the tools by `sessionId` is stamped,
   *  read from the session registry (persistence/session-registry.ts). */
  writerStampFor(sessionId: string | null, caller: CallCaller | null = null): WriterStamp {
    this.ensureOpen()
    return resolveWriter(this.db, sessionId, caller)
  }

  /** D1240: whether a call record's session is the connection's or one it
   *  continues across a /clear. */
  callerSessionAgrees(sessionId: string, callerSession: string): boolean {
    this.ensureOpen()
    return callerSessionAgrees(this.db, sessionId, callerSession)
  }

  /** The field check's sighting and its working moment, for a sign the
   *  server sees at a call (D1240's S1 and S2). */
  noteFieldSighting(s: Sighting): boolean {
    this.ensureOpen()
    try { return noteSighting(this.db, s) } catch { return false }
  }

  noteFieldWorking(id: AssumptionId, at: number): boolean {
    this.ensureOpen()
    return noteWorking(this.db, id, at)
  }

  /**
   * D150: a subagent's default search scope — its role's trail (rows the
   * store stamped with that role as `_writer`), the plan it was spawned
   * under (the live resume pointers of the lane that spawned it: the
   * session's self, the main checkout or its worktree), the entries
   * briefing its role (`brief_for` = the role), and the entries those
   * pointers and briefs reference, one hop.
   */
  subagentScopeFor(sessionId: string, role: string, lane?: { agentId?: string; run?: string | null }): QueryLaneScope {
    this.ensureOpen()
    const spawner = laneWriterOf({ _writer: selfWriterOf(selfOf(this.db, sessionId)) })
    // D545: a workflow lane writes as `<type>@<id>` (agentStampOf). A
    // default subagent's scope is its own lane, the launch of its run with
    // the script captured with it, and the plan; a named type's is its
    // role's trail (the type, and each workflow lane of the type), its
    // role's briefs and the plan, as D150 has it.
    const type = lane?.agentId !== undefined && role.endsWith(`@${lane.agentId}`) ? role.slice(0, -(lane.agentId.length + 1)) : null
    const named = type !== null && type !== WORKFLOW_SUBAGENT_AGENT_TYPE ? type : null
    // D545, D532: the briefs of the catch-all role are every default
    // workflow subagent's and no one's: a default subagent's search does not
    // reach them (`= NULL` matches no row).
    const briefRole = named ?? (role === CATCH_ALL_BRIEF_ROLE || type !== null ? null : role)
    const rows = this.db.prepare(
      `SELECT node_id, metadata_json, session_key FROM nodes WHERE tree_id = ? AND COALESCE(source_label, '') != 'auto-capture' AND (
         json_extract(metadata_json, '$.next_session') = 1 OR json_extract(metadata_json, '$.status') = 'active'
         OR json_extract(metadata_json, '$.brief_for') = ?) AND ${clientFenceSql('metadata_json')}`,
    ).all(this.treeId, briefRole) as Array<{ node_id: string; metadata_json: string | null; session_key: string | null }>
    // D379: the spawning lane's pointers as status lists them.
    const placed = placementsOf(this.db, rows.map((r) => r.session_key))
    const ids = new Set<string>()
    for (const r of rows) {
      const meta = parseMeta(r.metadata_json)
      const brief = briefRole !== null && meta?.['brief_for'] === briefRole
      if (!brief && laneOfRow(meta, placed.get(r.session_key ?? '')) !== spawner) continue
      ids.add(r.node_id)
      for (const ref of refIdsOf(meta)) ids.add(ref)
    }
    if (named !== null) return { writers: [named, role], ids: [...ids], writerPrefixes: [`${named}@`] }
    if (type !== null && lane?.run) for (const id of this.launchIdsOf(lane.run)) ids.add(id)
    // Choice 7: a subagent of a named type outside a workflow reads its
    // role's trail with the role's workflow lanes in it, which write as
    // `<type>@<id>` since D488: one role, one trail.
    if (type === null && role !== CATCH_ALL_BRIEF_ROLE && !role.includes('@')) return { writers: [role], ids: [...ids], writerPrefixes: [`${role}@`] }
    return { writers: [role], ids: [...ids] }
  }

  /** A workflow run's launch as rows (D545): its open row and the captured
   *  Workflow call of each launch the journal saw, whose input is the
   *  script; read by the launching sessions, so the session index answers. */
  private launchIdsOf(run: string): string[] {
    const ids: string[] = []
    const open = runOpenOf(this.db, this.treeId, run)
    if (open) ids.push(open.nodeId)
    let launches: Array<{ session_id: string | null; call: string | null }> = []
    try {
      launches = this.db.prepare(`SELECT session_id, launch_tool_use_id AS call FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ?`).all(run) as typeof launches
    } catch { /* no launches table: the open row alone */ }
    const openCall = open?.metadata[WORKFLOW_LAUNCH_CALL_KEY]
    const openSession = open?.metadata['_cc_session_id']
    if (typeof openCall === 'string' && typeof openSession === 'string') launches.push({ session_id: openSession, call: openCall })
    const calls = launches.filter((l): l is { session_id: string; call: string } => typeof l.session_id === 'string' && typeof l.call === 'string')
    if (calls.length === 0) return ids
    const sessions = [...new Set(calls.map((l) => l.session_id))]
    const rows = this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key IN (${sessions.map(() => '?').join(',')})
         AND json_extract(metadata_json, '$.tool_use_id') IN (${calls.map(() => '?').join(',')})`,
    ).all(this.treeId, ...sessions, ...calls.map((l) => l.call)) as Array<{ node_id: string }>
    for (const r of rows) ids.push(r.node_id)
    return ids
  }

  /** D545: a search of a workflow run by name: every lane of it, by the
   *  run its rows carry and by its lanes' agent ids (a row written before
   *  its lane was placed carries no run), its launch and its script. Null
   *  where the store knows no such run. */
  runScopeFor(run: string): QueryLaneScope | null {
    this.ensureOpen()
    const agentIds = laneIdsOfRun(this.db, run)
    const ids = this.launchIdsOf(run)
    if (agentIds.length === 0 && ids.length === 0) return null
    return { writers: [], ids, runs: [run], agentIds }
  }

  /** How many candidate rows the "anywhere" check reads and parses for a
   *  residual filter before it gives up with no answer (searchAside). */
  static readonly ANYWHERE_RESIDUAL_ROWS = 2000

  /**
   * What a lane's search cut that the reply owes the agent (D553, D636, D669):
   * the matches of the words in the trails of the lane's helpers (the rows
   * of its sessions that carry a subagent's agent id and are not its
   * report), by run and lane (with `waiting: true` where a registration still
   * waits to be placed, `workflow_wait = 1`), and in the compaction summaries
   * of the workers its sessions started (D1913, `worker_session`); and whether any row of the
   * store's tree matches the words and eligibility filters at all. Uses the
   * same MATCH and eligibility filters (timeRange, metadataFilter,
   * mediaFilter, excludeNamespaces) as `query()`, so a positive breadcrumb
   * always points to a row eligible once only the lane scope is widened.
   */
  searchAside(
    text: string,
    lane: PlacedLane | null,
    o: {
      timeRange?: { after?: number; before?: number }
      metadataFilter?: Record<string, unknown>
      mediaFilter?: MediaFilter
      excludeNamespaces?: string[]
      anywhere?: boolean
    } = {},
  ): { trails: TrailMatch[]; anywhere: boolean | null } {
    this.ensureOpen()
    const phrase = buildFtsMatch(this.pruneHighDfTokens(ftsTokens(text)))
    if (phrase === '') return { trails: [], anywhere: o.anywhere ? false : null }
    // D1615: the fence first, for the trails and the "anywhere" probe alike:
    // a side call is never a helper's match, and matches that are all
    // fenced leave "nothing matched anywhere" true (attack F4).
    const filters: string[] = [clientFenceSql('n.metadata_json', fenceOpenedBy(o.metadataFilter))]
    const filterParams: unknown[] = []
    if (o.timeRange?.after !== undefined) { filters.push('n.created_at >= ?'); filterParams.push(o.timeRange.after) }
    if (o.timeRange?.before !== undefined) { filters.push('n.created_at <= ?'); filterParams.push(o.timeRange.before) }
    const metaSql = o.metadataFilter ? metadataFilterSql(o.metadataFilter, 'n.metadata_json') : undefined
    if (metaSql && metaSql.where.length > 0) { filters.push(...metaSql.where); filterParams.push(...metaSql.params) }
    if (o.excludeNamespaces && o.excludeNamespaces.length > 0) {
      const excl = [...new Set(o.excludeNamespaces)]
      filters.push(
        `NOT (CASE WHEN json_valid(n.metadata_json) AND json_type(n.metadata_json, '$._namespace') = 'text'`
        + ` THEN json_extract(n.metadata_json, '$._namespace') IN (${excl.map(() => '?').join(', ')}) ELSE 0 END)`,
      )
      filterParams.push(...excl)
    }
    const metaFilter = metaSql?.residue
    const mediaFilter = o.mediaFilter
    // What the residual filters need of a row, in SQL as far as it can be
    // said: the rows that cannot pass are never read and parsed. The
    // residual predicates below still run on every row the query returns.
    if (metaFilter) { const r = residueNecessarySql(metaFilter, 'n.metadata_json'); filters.push(...r.where); filterParams.push(...r.params) }
    if (mediaFilter) { const m = mediaNecessarySql(mediaFilter, 'n.metadata_json'); filters.push(...m.where); filterParams.push(...m.params) }
    const filterSql = filters.map((f) => ` AND ${f}`).join('')
    const needsSift = metaFilter !== undefined || mediaFilter !== undefined
    const admits = (metaJson: string | null, indexLen: number | null, previewLen: number | null): Record<string, unknown> | null | false => {
      const meta = applyLiftedBoundaries(parseMeta(metaJson), indexLen, previewLen)
      if (metaFilter && !this.matchesMeta(meta, metaFilter)) return false
      if (mediaFilter && !this.matchesMediaFilter(meta, mediaFilter)) return false
      return meta
    }

    let trails: TrailMatch[] = []
    if (lane !== null) {
      const t = laneTrailsSql(this.db, lane, 'n.')
      type GroupedTrail = { run: string | null; agent: string | null; session_key: string | null; writer: string | null; matches: number }
      let grouped: GroupedTrail[]
      if (!needsSift) {
        grouped = (this.db.prepare(
          `SELECT json_extract(n.metadata_json, '$._writer_run') AS run, json_extract(n.metadata_json, '$._writer_agent_id') AS agent,
                  n.session_key AS session_key, json_extract(n.metadata_json, '$._writer') AS writer, COUNT(*) AS matches
             FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid
            WHERE nodes_fts MATCH ? AND n.tree_id = ? AND ${t.sql}${filterSql}
            GROUP BY run, agent, n.session_key`,
        ).all(phrase, this.treeId, ...t.params, ...filterParams) as GroupedTrail[])
          .map((r) => ({ ...r, matches: Number(r.matches) }))
      } else {
        const rows = this.db.prepare(
          `SELECT n.session_key, n.metadata_json, n.index_len, n.preview_len
             FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid
            WHERE nodes_fts MATCH ? AND n.tree_id = ? AND ${t.sql}${filterSql}`,
        ).all(phrase, this.treeId, ...t.params, ...filterParams) as Array<{
          session_key: string | null; metadata_json: string | null; index_len: number | null; preview_len: number | null
        }>
        const acc = new Map<string, GroupedTrail>()
        for (const r of rows) {
          const meta = admits(r.metadata_json, r.index_len, r.preview_len)
          if (meta === false) continue
          const run = typeof meta?.['_writer_run'] === 'string' ? meta['_writer_run'] : null
          const agent = typeof meta?.['_writer_agent_id'] === 'string' ? meta['_writer_agent_id'] : null
          const writer = typeof meta?.['_writer'] === 'string' ? meta['_writer'] : null
          const k = `${run ?? ''}\u0000${agent ?? ''}\u0000${r.session_key ?? ''}`
          const cur = acc.get(k)
          if (cur) cur.matches += 1
          else acc.set(k, { run, agent, session_key: r.session_key, writer, matches: 1 })
        }
        grouped = [...acc.values()]
      }

      // D1913: a worker's lane is its session, and every worker bears one
      // agent id (or, on an entry kept before, none): told apart by the
      // session, each with the role its registration holds. Only a worker the
      // registry holds is counted by its summary alone: a merge brings a
      // worker's rows and no registration, and those are its whole trail,
      // counted beside the subagents' as before.
      const ofSubagents: Array<GroupedTrail & { agent: string }> = []
      const workers = new Map<string, TrailMatch>()
      for (const g of grouped) {
        const session = g.session_key ?? ''
        const leg = g.agent === null || g.agent === WORKER_AGENT_ID ? legOf(this.db, { sessionId: session, agentId: WORKER_AGENT_ID }) : null
        if (g.agent !== null && leg === null) { ofSubagents.push({ ...g, agent: g.agent }); continue }
        const cur = workers.get(session)
        if (cur) cur.matches += g.matches
        else workers.set(session, { run: null, agent_id: WORKER_AGENT_ID, writer: leg === null ? null : legWriterOf(leg), matches: g.matches, worker_session: session })
      }

      // D669: for trail matches carrying no run, check whether the lane's
      // registration still waits to be placed (`workflow_wait = 1`), so they
      // are never described as started by the Agent tool.
      const unplacedAgents = [...new Set(ofSubagents.filter((g) => g.run === null).map((g) => g.agent))]
      const waitingByAgent = new Map<string, Set<string>>()
      if (unplacedAgents.length > 0 && hasWorkflowPlacement(this.db)) {
        const checkout = checkoutOfLane(lane)
        for (let i = 0; i < unplacedAgents.length; i += 500) {
          const chunk = unplacedAgents.slice(i, i + 500)
          const wRows = this.db.prepare(
            `SELECT h.session_id, h.agent_id
               FROM session_registry h
               JOIN session_registry s ON s.session_id = h.session_id AND s.agent_id = ''
              WHERE h.workflow_run IS NULL AND h.workflow_wait = 1
                AND h.agent_id IN (${chunk.map(() => '?').join(', ')})
                AND ${checkout === null ? 's.worktree IS NULL' : 's.worktree = ?'}`,
          ).all(...chunk, ...(checkout === null ? [] : [checkout])) as Array<{ session_id: string; agent_id: string }>
          for (const w of wRows) {
            let set = waitingByAgent.get(w.agent_id)
            if (!set) { set = new Set(); waitingByAgent.set(w.agent_id, set) }
            set.add(w.session_id)
          }
        }
      }
      const chainCache = new Map<string, string[]>()
      const movedCache = new Map<string, Set<string>>()
      const isWaiting = (sessionKey: string | null, agentId: string): boolean => {
        const regSessions = waitingByAgent.get(agentId)
        if (!regSessions) return false
        if (sessionKey === null) return false
        if (regSessions.has(sessionKey)) return true
        // Row written after a /clear under a later session id: registration sits earlier on its chain.
        let chain = chainCache.get(sessionKey)
        if (!chain) { chain = registryChainOf(this.db, sessionKey); chainCache.set(sessionKey, chain) }
        if (chain.some((s) => regSessions.has(s))) return true
        // Row written before a /branch under the origin's session id: registration moved to the fork.
        for (const reg of regSessions) {
          const mk = `${reg}\u0000${agentId}`
          let moved = movedCache.get(mk)
          if (!moved) { moved = new Set(movedFromOf(this.db, [reg], agentId)); movedCache.set(mk, moved) }
          if (moved.has(sessionKey)) return true
        }
        return false
      }

      const merged = new Map<string, TrailMatch>()
      for (const g of ofSubagents) {
        const waiting = g.run === null && isWaiting(g.session_key, g.agent)
        const k = `${g.run ?? ''}\u0000${g.agent}\u0000${waiting ? '1' : '0'}`
        const cur = merged.get(k)
        if (cur) cur.matches += g.matches
        else merged.set(k, { run: g.run, agent_id: g.agent, writer: g.writer, matches: g.matches, ...(waiting ? { waiting: true } : {}) })
      }
      trails = [...merged.values(), ...workers.values()]
    }

    let anywhere: boolean | null = null
    if (o.anywhere) {
      if (!needsSift) {
        anywhere = this.db.prepare(
          `SELECT 1 FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid WHERE nodes_fts MATCH ? AND n.tree_id = ?${filterSql} LIMIT 1`,
        ).get(phrase, this.treeId, ...filterParams) !== undefined
      } else {
        // D636: "nothing matched anywhere" is said only of a store that was
        // looked through. Past ANYWHERE_RESIDUAL_ROWS candidate rows the
        // residual predicates still have not admitted one, the answer is
        // unknown (null) and the reply leaves the plain word out, never
        // claiming what it did not check.
        anywhere = false
        let read = 0
        const stmt = this.db.prepare(
          `SELECT n.metadata_json, n.index_len, n.preview_len FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid WHERE nodes_fts MATCH ? AND n.tree_id = ?${filterSql}`,
        )
        for (const r of stmt.iterate(phrase, this.treeId, ...filterParams) as IterableIterator<{
          metadata_json: string | null; index_len: number | null; preview_len: number | null
        }>) {
          if (admits(r.metadata_json, r.index_len, r.preview_len) !== false) { anywhere = true; break }
          if (++read >= FlatStore.ANYWHERE_RESIDUAL_ROWS) { anywhere = null; break }
        }
      }
    }
    return { trails, anywhere }
  }

  /** D556: subagent lanes of the store with their outcome, the reading
   *  a run's lanes get (subagent-endings.ts subagentLanesOfStore). A store
   *  with no subagent lane reads nothing more than that it has none. The
   *  reading is kept until anything in the store changes (laneReadKey) and
   *  read again after any change, so it is never other than a fresh read
   *  would give. When `sessionId` is given, only that session's chain (and,
   *  through a fork that took its origin's work, the earlier lanes that
   *  started before it: countLineBoundsOf) is queried from `session_registry`
   *  and summarized, never touching unrelated sessions' registrations. */
  subagentLanes(sessionId?: string): StoreLane[] {
    this.ensureOpen()
    // A reading taken inside this connection's own open transaction is
    // neither kept nor served from what was kept: a rollback undoes the
    // rows it read while total_changes() stays where the undone writes
    // left it, so the key could not tell the two apart.
    const inTransaction = this.db.inTransaction
    const key = this.laneReadKey()
    if (sessionId !== undefined) {
      if (!inTransaction && this.sessionLanesCache !== null && this.sessionLanesCache.key === key) {
        const hit = this.sessionLanesCache.bySession.get(sessionId)
        if (hit !== undefined) return hit
      }
      const bounds = countLineBoundsOf(this.db, sessionId)
      // D1140: and the branch that held a lane taken back.
      const lanes = withReturnedHistory(this.db, withMovedHistory(this.db, subagentLanesOfSessions(this.db, bounds)))
      if (!inTransaction) {
        if (this.sessionLanesCache === null || this.sessionLanesCache.key !== key) {
          this.sessionLanesCache = { key, bySession: new Map() }
        }
        this.sessionLanesCache.bySession.set(sessionId, lanes)
      }
      return lanes
    }
    let lanes: StoreLane[]
    if (!inTransaction && this.lanesCache !== null && this.lanesCache.key === key) {
      lanes = this.lanesCache.lanes
    } else {
      lanes = []
      if (hasSubagentLane(this.db)) {
        this.laneReadCount += 1
        // D904: a moved lane's rows before the move sit under the original's id.
        lanes = withReturnedHistory(this.db, withMovedHistory(this.db, subagentLanesOfStore(this.db)))
      }
      if (!inTransaction) this.lanesCache = { key, lanes }
    }
    return lanes
  }

  /** Whether the store holds any subagent lane at all (one row read). */
  hasSubagentLanes(): boolean {
    this.ensureOpen()
    return hasSubagentLane(this.db)
  }

  /**
   * What changes whenever anything in the store changes: SQLite's
   * `PRAGMA data_version`, which moves when another connection commits a
   * change, and this connection's own `total_changes()`, which moves with
   * every row this connection inserts, updates or deletes. No write, from
   * this connection or another, leaves both where they were.
   */
  private laneReadKey(): string {
    const dv = (this.db.prepare('PRAGMA data_version').get() as { data_version: number }).data_version
    const tc = (this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    return `${String(dv)}:${String(tc)}`
  }

  private lanesCache: { key: string; lanes: StoreLane[] } | null = null
  private sessionLanesCache: { key: string; bySession: Map<string, StoreLane[]> } | null = null
  private laneReadCount = 0

  /** How many times the lanes were read whole (for the tests that hold the
   *  reading to one read per change of the store). */
  laneReads(): number {
    return this.laneReadCount
  }

  /** D646: whether one of the session's live subagents is a workflow's
   *  lane (default or of a named type, its run known or not yet known). A
   *  subagent of a named type started while a workflow of the session is
   *  open is a lane waiting on that workflow (D669: the journal cannot tell
   *  it from one the Agent tool started) and so counts here; that is what
   *  makes D646 apply while it runs. */
  hasLiveWorkflowLane(sessionId: string): boolean {
    this.ensureOpen()
    return liveSubagents(this.db, sessionId).some((a) => workflowLaneStateOf(this.db, sessionId, a.agentId) !== null)
  }

  /** D553: whether any subagent lane is registered in a session placed in
   *  the lane, or a worker one of them started (D1913): the only sessions
   *  whose helpers' trails its search cuts and counts. */
  laneHasHelpers(lane: PlacedLane): boolean {
    this.ensureOpen()
    const checkout = checkoutOfLane(lane)
    const held = (link: string, which: string): boolean => this.db.prepare(
      `SELECT 1 FROM session_registry h JOIN session_registry s ON s.session_id = ${link} AND s.agent_id = ''
        WHERE ${which} AND ${checkout === null ? 's.worktree IS NULL' : 's.worktree = ?'} LIMIT 1`,
    ).get(...(checkout === null ? [] : [checkout])) !== undefined
    return (hasSubagentLane(this.db) && held('h.session_id', "h.agent_id != ''"))
      || (hasLegColumns(this.db) && held('h.parent_session', "h.kind = 'worker'"))
  }

  /** A run's labels, the client's words (workflow-run-census.ts runLabelsOf). */
  runLabels(run: string): RunLabels {
    this.ensureOpen()
    return runLabelsOf(this.db, run, { treeId: this.treeId })
  }

  /** How many rows each lane holds in this tree, keyed by laneRowKey (its
   *  registration's session and agent id): the rows of its sessions that
   *  carry its agent id. One read for the lanes given. */
  laneRowCounts(lanes: readonly StoreLane[]): Map<string, number> {
    this.ensureOpen()
    const out = new Map<string, number>()
    if (lanes.length === 0) return out
    const sessions = [...new Set(lanes.flatMap((l) => l.sessions))]
    const agents = [...new Set(lanes.map((l) => l.agent_id))]
    const rows = this.db.prepare(
      `SELECT session_key AS s, json_extract(metadata_json, '$._writer_agent_id') AS agent, COUNT(*) AS n FROM nodes
        WHERE tree_id = ? AND session_key IN (${sessions.map(() => '?').join(',')})
          AND json_extract(metadata_json, '$._writer_agent_id') IN (${agents.map(() => '?').join(',')}) GROUP BY s, agent`,
    ).all(this.treeId, ...sessions, ...agents) as Array<{ s: string; agent: string; n: number }>
    // D1141: a session of a /branch that held a lane before it was taken
    // back counts the rows written before the take-back only.
    const bounded = this.db.prepare(
      `SELECT COUNT(*) AS n FROM nodes WHERE tree_id = ? AND session_key = ? AND json_extract(metadata_json, '$._writer_agent_id') = ? AND created_at < ?`,
    )
    for (const l of lanes) {
      const before = l.before ?? {}
      const own = new Set(l.sessions.filter((s) => !Object.hasOwn(before, s)))
      let n = rows.filter((r) => r.agent === l.agent_id && own.has(r.s)).reduce((k, r) => k + Number(r.n), 0)
      for (const [s, at] of Object.entries(before)) if (l.sessions.includes(s)) n += Number((bounded.get(this.treeId, s, l.agent_id, at) as { n: number }).n)
      out.set(laneRowKey(l), n)
    }
    return out
  }

  // ── Legs, workers and runs (D279–D352) ────────────────────────────

  /** The stamp a row written as a registered leg carries (D284, D288,
   *  D293): the leg's writer and lane, read from the registry, and the
   *  trace, never the caller's word. */
  private legStampFor(ref: { sessionId: string; agentId: string; door?: string }): Record<string, unknown> {
    const leg = legOf(this.db, ref)
    if (!leg) throw new Error(`No leg registered for session ${ref.sessionId}, agent ${ref.agentId}`)
    return {
      _cc_session_id: leg.sessionId,
      _writer: legWriterOf(leg),
      _writer_src: 'declared',
      _writer_agent_id: leg.agentId,
      [DOOR_KEY]: ref.door ?? 'library',
      [IDENTITY_KEY]: leg.identity ?? 'declared',
      ...legTraceOf(leg),
    }
  }

  /** The stamp a writer no hook registered carries (D293): what it
   *  declared, marked declared, and where the door could read it runs. */
  /**
   * Where a library caller who named no one wrote from (D376, D379, D541):
   * the door and the directory, worktree and branch git reads for it, as a
   * declared stamp records them, and no writer at all: no `_writer`, no
   * `_writer_src`. D376's "a program writing through the library without
   * [a stamp]": the row stays in the lane its directory's other library
   * rows are searched in, never moved to the undetermined writers' (which
   * is a tools caller the store could not place), and a reader shows its
   * writer as unknown (references.ts writerOf), never a writer called
   * "unnamed".
   */
  private async placeOnlyStampFor(cwd?: string): Promise<Record<string, unknown>> {
    const where = await gitSelfFor(cwd ?? process.cwd())
    return {
      [DOOR_KEY]: 'library',
      [CWD_KEY]: where.cwd,
      ...(where.worktree ? { _worktree: where.worktree } : {}),
      ...(where.branch ? { _branch: where.branch } : {}),
    }
  }

  private async declaredStampFor(d: { role: string; parent?: string | null; door?: string; cwd?: string }): Promise<Record<string, unknown>> {
    const where = await gitSelfFor(d.cwd ?? process.cwd())
    return {
      _writer: agentWriterOf(d.role, null),
      _writer_src: 'declared',
      [DOOR_KEY]: d.door ?? 'library',
      [IDENTITY_KEY]: 'declared',
      ...(d.parent ? { [PARENT_KEY]: d.parent, [PARENT_SRC_KEY]: 'declared' } : {}),
      [CWD_KEY]: where.cwd,
      ...(where.worktree ? { _worktree: where.worktree } : {}),
      ...(where.branch ? { _branch: where.branch } : {}),
    }
  }

  /**
   * The checkpoint cap's verdict for a write past it (D299, D321, D359).
   * The cap refuses a writer the store identifies exactly (a leg, a worker,
   * the session's self when no subagent is live) the first time it writes
   * past the cap under a run's key, recording the refusal on that writer's
   * registration, and accepts and marks its second. A writer with no
   * registration is never refused. Under a stamp that is not exact
   * (provisional, concurrent, ambiguous: the insert cannot say which of the
   * session's agents called) the session's staged echoes are read first,
   * which settle earlier pending refusals; the write is then accepted only
   * when every writer it might be has been refused once, else it is refused
   * and recorded pending on the registration the stamp names, with the
   * candidates, for the call's echo to move to its writer.
   */
  private capVerdict(meta: Record<string, unknown>, run: string, key: string, size: number, at: number):
    { refusal: CheckpointRefusal } | { overCap: { size: number; cap: number; second: boolean }; exact: boolean } {
    const session = sessionOf(meta)
    const stamp = meta['_writer_src']
    const accept = (second: boolean, exact: boolean) => ({ overCap: { size, cap: CHECKPOINT_CAP_CHARS, second }, exact })
    if (session === NO_SESSION || typeof stamp !== 'string' || stamp === 'unregistered' || !hasLegColumns(this.db)) return accept(false, true)
    resolveStagedCapRefusals(this.db, session)
    const id = randomUUID().replace(/-/g, '')
    const refuse = (pending?: CapCandidate[]): { refusal: CheckpointRefusal } => ({
      refusal: {
        run, key, size, cap: CHECKPOINT_CAP_CHARS, id,
        ...checkpointCapRefusal({ run, key, size, ...(pending ? { pending } : {}) }),
        ...(pending ? { pending: { candidates: pending } } : {}),
      },
    })
    const agentOf = (m: Record<string, unknown>): string => (typeof m['_writer_agent_id'] === 'string' ? m['_writer_agent_id'] : '')
    // D987 (R-11): a subagent's refusals are kept at its registration, under
    // the session that started it where a /clear carried its lane; the main
    // agent's at the session's own self.
    const regAt = (agentId: string): { sessionId: string; agentId: string } => ({ sessionId: registrationSessionOf(this.db, session, agentId), agentId })
    if (stamp !== 'provisional' && stamp !== 'concurrent' && stamp !== 'ambiguous') {
      const ref = regAt(agentOf(meta))
      const have = capRefusalsOf(this.db, ref)
      if (have === null) return accept(false, true)
      if (confirmedCapRefusal(have, run, key)) return accept(true, true)
      recordCapRefusal(this.db, ref, { run, key, size, at, id, src: 'exact' })
      return refuse()
    }
    // The writers the stamp leaves open, and the registration it names.
    const listed = Array.isArray(meta['_writer_candidates'])
      ? (meta['_writer_candidates'] as Array<Record<string, unknown>>).map((c) => ({ agent_id: String(c['agent_id']), agent_type: typeof c['agent_type'] === 'string' ? c['agent_type'] : null }))
      : []
    let candidates: CapCandidate[] = listed
    if (stamp === 'provisional') {
      const agent = agentOf(meta)
      const row = this.db.prepare('SELECT agent_type FROM session_registry WHERE session_id = ? AND agent_id = ?').get(regAt(agent).sessionId, agent) as { agent_type: string | null } | undefined
      candidates = [{ agent_id: agent, agent_type: row?.agent_type ?? null }]
    } else if (stamp === 'concurrent') {
      candidates = [...listed, { agent_id: '', agent_type: null }]
    }
    const settled = candidates.every((c) => {
      const have = capRefusalsOf(this.db, regAt(c.agent_id))
      return have === null || confirmedCapRefusal(have, run, key) !== null
    })
    if (settled && candidates.length > 0) return accept(true, false)
    const holder = stamp === 'provisional' ? regAt(candidates[0]!.agent_id)
      : capRefusalsOf(this.db, { sessionId: session, agentId: '' }) !== null ? { sessionId: session, agentId: '' } : regAt(candidates[0]?.agent_id ?? '')
    const held = capRefusalsOf(this.db, holder)?.find((e) => e.run === run && e.key === key && !isConfirmedRefusal(e))
    const pendingId = held?.id ?? id
    if (held) {
      setCapRefusals(this.db, holder, (capRefusalsOf(this.db, holder) ?? []).map((e) => (e === held || (e.id === held.id) ? { ...e, size, at, candidates } : e)))
    } else {
      recordCapRefusal(this.db, holder, { run, key, size, at, id: pendingId, src: 'pending', candidates })
    }
    const out = refuse(candidates)
    out.refusal.id = pendingId
    return out
  }

  /** The leg a row is written by, from its stamp: the registration of the
   *  row's session and writer agent (a subagent leg, or a worker's own
   *  lane). Null when the stamp names no agent, or none is registered. */
  private writingLegOf(meta: Record<string, unknown> | null): LegRegistration | null {
    const agentId = meta?.['_writer_agent_id']
    if (typeof agentId !== 'string' || agentId === '' || !hasLegColumns(this.db)) return null
    const session = sessionOf(meta)
    if (session === NO_SESSION) return null
    // D987 (R-11): at its registration, a carried lane's under the session
    // that started it.
    const leg = legOf(this.db, { sessionId: registrationSessionOf(this.db, session, agentId), agentId })
    return leg && leg.kind !== null ? leg : null
  }

  /** Open a run with a row of its own unless it is open already (D302):
   *  the open at the registration of its first leg is recorded at that
   *  registration's moment, by the store on the registering door's behalf.
   *  Synchronous, so the registration, the "is the run open yet" read and
   *  the open row share one immediate transaction: two first legs
   *  registering at once write one open row. */
  private openRunOnRegistrationSync(leg: LegRegistration): void {
    if (!leg.run || runOpenOf(this.db, this.treeId, leg.run)) return
    const role = leg.role ?? 'unnamed'
    const content = `run ${leg.run} opened at the registration of its first leg, the ${role} ${leg.kind === 'worker' ? 'worker' : 'leg'}`
    const nodeId = randomUUID().replace(/-/g, '')
    const inserted = this.persistence.insertNode(this.treeId, {
      nodeId, treeId: this.treeId, parentId: null, depth: 0, isLeaf: true, content, summary: '',
      createdAt: leg.startedAt, updatedAt: Date.now() / 1000, summaryStale: false, readOnly: false, decayExempt: false,
      decayRate: undefined, utilityScore: 0.5, sourceLabel: null,
      metadata: {
        kind: RUN_OPEN_KIND, run: leg.run,
        [OPENED_BY_KEY]: legWriterOf(leg), [OPENED_VIA_KEY]: 'registration',
        first_leg: { session_id: leg.sessionId, agent_id: leg.agentId, role: leg.role },
        _writer: STORE_WRITER, _writer_src: 'store',
        [DOOR_KEY]: leg.door ?? 'library', [IDENTITY_KEY]: leg.identity ?? 'declared',
      },
    })
    if (!inserted) throw new Error(`The open row of the run "${leg.run}" was refused`)
  }

  /**
   * Register a hooks-door subagent as a leg of a run (D284, D305, D320):
   * its run, key and their source, the checkpointer its brief names
   * (D281), and the checkpoint(s) it started from (D329). The first leg of
   * a run opens it (D302).
   */
  async registerLeg(input: { sessionId: string; agentId: string; role: string | null; at?: number; door?: LegDoor; identity?: LegIdentity } & LegFacts): Promise<LegRegistration> {
    this.ensureOpen()
    const { sessionId, agentId, role, at, door, identity, ...facts } = input
    return this.db.transaction(() => {
      const leg = registerSubagentLeg(this.db, { sessionId, agentId, role }, facts, {
        at: at ?? Date.now() / 1000, ...(door ? { door } : {}), ...(identity ? { identity } : {}),
      })
      this.openRunOnRegistrationSync(leg)
      return leg
    }, { mode: 'immediate' })
  }

  /**
   * Register a worker under the ticket its spawner declared (D288, D294,
   * D297, D317): its own lane, its parent linked or declared, its host,
   * process and the process's start moment. A session id is minted when
   * the door has none to give. The first leg of a run opens it (D302).
   */
  async registerWorker(input: Omit<WorkerStart, 'sessionId' | 'at'> & { sessionId?: string; at?: number }): Promise<LegRegistration> {
    this.ensureOpen()
    return this.db.transaction(() => {
      const leg = registerWorkerLeg(this.db, { ...input, sessionId: input.sessionId ?? mintWorkerSessionId(), at: input.at ?? Date.now() / 1000 })
      this.openRunOnRegistrationSync(leg)
      return leg
    }, { mode: 'immediate' })
  }

  /** A worker's re-run (D335): the second process beside the first. */
  recordWorkerRerun(ref: LegRef, proc: WorkerProcess, opts: { rerun?: boolean } = {}): LegRegistration {
    this.ensureOpen()
    return recordWorkerProcess(this.db, ref, proc, opts)
  }

  /** Record how a leg ended, at the moment its door saw it (D279, D291,
   *  D292, D303). Returns whether a live leg was retired. */
  retireLeg(ref: LegRef, how: Exclude<LegEnding, 'phantom'>, at: number = Date.now() / 1000): boolean {
    this.ensureOpen()
    return retireLeg(this.db, ref, how, at)
  }

  /** Count a leg's one send-back (D279, D295). */
  recordSendBack(ref: LegRef): number {
    this.ensureOpen()
    return recordSendBack(this.db, ref)
  }

  legOf(ref: LegRef): LegRegistration | null {
    this.ensureOpen()
    return legOf(this.db, ref)
  }

  legsOfRun(run: string): LegRegistration[] {
    this.ensureOpen()
    return legsOfRun(this.db, run)
  }

  /** Workers grouped by the parent they declared or were linked to: a
   *  view computed when read, never a stored row (D294). */
  workersOfParent(parentId: string): LegRegistration[] {
    this.ensureOpen()
    return workersOfParent(this.db, parentId)
  }

  /** The phantom pass (D297, D317), as any reader of the registry runs it. */
  retirePhantoms(opts: { noticedBy: string; probe?: ProcessProbe; run?: string; at?: number }): PhantomPass {
    this.ensureOpen()
    return retirePhantoms(this.db, opts)
  }

  /**
   * Open a run explicitly (D302): before any leg, by whoever declares it.
   * An inner run names the outer run and the leg that opened it as
   * declared facts, and that leg's registration names it back (D311).
   * Opening a run already open records nothing new.
   */
  async openRun(opts: {
    run: string
    by?: string
    leg?: LegRef
    parentRun?: string
    parentLeg?: LegRef
    at?: number
    cwd?: string
    /** A door that stamped the row itself (the tools door, D337): its
     *  writer stamp, trace and the caller's own descriptive keys. Used in
     *  place of `leg` or `declared`; `by` defaults to its writer. */
    stamped?: Record<string, unknown>
    /** The door read its writer provisionally, concurrently or
     *  ambiguously (D283, D293): the row names nobody yet, records no
     *  parent leg and no opened run on any registration, and is marked
     *  pending; the call's echo sets them (writer-heal.ts). */
    pendingBy?: boolean
    /** The caller's own words, kept after the record's line. */
    note?: string
  }): Promise<{ nodeId: string; opened: boolean; createdAt: number; by: string | null }> {
    this.ensureOpen()
    const existing = runOpenOf(this.db, this.treeId, opts.run)
    if (existing) {
      const was = existing.metadata[OPENED_BY_KEY]
      return { nodeId: existing.nodeId, opened: false, createdAt: existing.createdAt, by: typeof was === 'string' ? was : null }
    }
    const at = opts.at ?? Date.now() / 1000
    const pending = opts.pendingBy === true
    const parentLegRef = pending ? undefined : opts.parentLeg
    const parentLeg = parentLegRef ? legOf(this.db, parentLegRef) : null
    const by = pending ? null
      : opts.leg ? legWriterOf(legOf(this.db, opts.leg) ?? { role: null, agentId: opts.leg.agentId }) : (opts.by ?? stampedWriter(opts.stamped))
    const line = runOpenLine(opts.run, by, opts.parentRun ?? null, parentLegRef ? (parentLeg?.role ?? null) : undefined)
    const unnamedPlace = opts.stamped || opts.leg || by !== null ? {} : await this.placeOnlyStampFor(opts.cwd)
    const r = await this.insert(withNote(line, opts.note), {
      createdAt: at,
      ...(opts.stamped ? {} : opts.leg ? { leg: opts.leg } : by !== null ? { declared: { role: by, ...(opts.cwd ? { cwd: opts.cwd } : {}) } } : {}),
      metadata: {
        ...opts.stamped,
        ...unnamedPlace,
        kind: RUN_OPEN_KIND, run: opts.run, [OPENED_VIA_KEY]: 'explicit',
        ...(by !== null ? { [OPENED_BY_KEY]: by } : unknownBy(pending, opts.stamped)),
        ...(opts.parentRun ? { [PARENT_RUN_KEY]: opts.parentRun } : {}),
        ...(parentLegRef ? { [PARENT_LEG_KEY]: { session_id: parentLegRef.sessionId, agent_id: parentLegRef.agentId, role: parentLeg?.role ?? null } } : {}),
      },
    })
    if (parentLegRef) this.db.transaction(() => recordOpenedRun(this.db, parentLegRef, opts.run))
    return { nodeId: r.nodeId, opened: true, createdAt: at, by }
  }

  /** Close a run with a reason (D302): who and why, recorded as a journal
   *  row naming the run and pointing at its open. A run nobody closes
   *  stays open and readable (D308). The close ends the run's briefs
   *  (D327). A door that stamped the row itself passes `stamped` (see
   *  openRun): the tools door's close is the same record (D337), its `by`
   *  pending until the echo when the door could not read the writer
   *  exactly (`pendingBy`). */
  async closeRun(opts: {
    run: string; reason: string; by?: string; leg?: LegRef; at?: number; cwd?: string
    stamped?: Record<string, unknown>; pendingBy?: boolean; note?: string
  }): Promise<{ nodeId: string; createdAt: number; by: string | null }> {
    this.ensureOpen()
    const at = opts.at ?? Date.now() / 1000
    const open = runOpenOf(this.db, this.treeId, opts.run)
    const by = opts.pendingBy === true ? null
      : opts.leg ? legWriterOf(legOf(this.db, opts.leg) ?? { role: null, agentId: opts.leg.agentId }) : (opts.by ?? stampedWriter(opts.stamped))
    const refs = [...new Set([...(open ? [open.nodeId] : []), ...idsIn(opts.stamped?.['refs'])])]
    const unnamedPlace = opts.stamped || opts.leg || by !== null ? {} : await this.placeOnlyStampFor(opts.cwd)
    const r = await this.insert(withNote(runCloseLine(opts.run, by, opts.reason), opts.note), {
      createdAt: at,
      ...(opts.stamped ? {} : opts.leg ? { leg: opts.leg } : by !== null ? { declared: { role: by, ...(opts.cwd ? { cwd: opts.cwd } : {}) } } : {}),
      metadata: {
        ...opts.stamped,
        ...unnamedPlace,
        kind: RUN_CLOSE_KIND, run: opts.run, [REASON_KEY]: opts.reason,
        ...(by !== null ? { [CLOSED_BY_KEY]: by } : unknownBy(opts.pendingBy === true, opts.stamped)),
        ...(refs.length > 0 ? { refs } : {}),
      },
    })
    return { nodeId: r.nodeId, createdAt: at, by }
  }

  /** Write a brief for a role under a run's key (D281, D327): who
   *  checkpointed the work it resumes and who will checkpoint it at the
   *  end; a newer brief names the one it supersedes. */
  async writeBrief(content: string, opts: {
    run: string; key: string; role: string
    checkpointer?: string | null; checkpointedBy?: string | null
    supersedes?: string[]; by?: string; leg?: LegRef; at?: number; cwd?: string
  }): Promise<InsertResult> {
    this.ensureOpen()
    return this.insert(content, {
      ...(opts.at !== undefined ? { createdAt: opts.at } : {}),
      ...(opts.supersedes ? { supersedes: opts.supersedes } : {}),
      ...(opts.leg ? { leg: opts.leg } : opts.by !== undefined ? { declared: { role: opts.by, ...(opts.cwd ? { cwd: opts.cwd } : {}) } } : {}),
      metadata: {
        ...(opts.leg || opts.by !== undefined ? {} : await this.placeOnlyStampFor(opts.cwd)),
        kind: BRIEF_KIND, run: opts.run, key: opts.key, [BRIEF_FOR_KEY]: opts.role,
        ...(opts.checkpointer ? { [CHECKPOINTER_KEY]: opts.checkpointer } : {}),
        ...(opts.checkpointedBy ? { [CHECKPOINTED_BY_KEY]: opts.checkpointedBy } : {}),
      },
    })
  }

  /** Write a checkpoint under a run's key (D280, D284, D329, D331): the
   *  store numbers it when it lands; what it supersedes is named here or
   *  stamped from the leg's start; what it rests on is its references. */
  async writeCheckpoint(content: string, opts: {
    run: string; key: string
    supersedes?: string[]; restsOn?: string[]
    leg?: LegRef & { door?: string }
    declared?: { role: string; parent?: string | null; door?: string; cwd?: string }
    at?: number
  }): Promise<InsertResult> {
    this.ensureOpen()
    return this.insert(content, {
      ...(opts.at !== undefined ? { createdAt: opts.at } : {}),
      ...(opts.supersedes ? { supersedes: opts.supersedes } : {}),
      ...(opts.leg ? { leg: opts.leg } : opts.declared ? { declared: opts.declared } : {}),
      metadata: {
        kind: CHECKPOINT_KIND, run: opts.run, key: opts.key,
        ...(opts.restsOn && opts.restsOn.length > 0 ? { [RESTS_ON_KEY]: opts.restsOn } : {}),
      },
    })
  }

  checkpointsInEffect(run: string, key: string): CheckpointRecord[] {
    this.ensureOpen()
    return checkpointsInEffect(this.db, this.treeId, run, key)
  }

  /** What a leg's first moment is composed from (first-moment.ts): the
   *  brief(s) and checkpoints in effect, the flags, the predecessor. */
  firstMomentFacts(opts: Parameters<typeof firstMomentFactsOf>[2]): FirstMomentFacts {
    this.ensureOpen()
    return firstMomentFactsOf(this.db, this.treeId, opts)
  }

  /** The worker lane an environment may be honoured as (ticket.ts). */
  trustedWorkerLane(env: NodeJS.ProcessEnv = process.env): string | null {
    this.ensureOpen()
    return trustedWorkerLane(this.db, env)
  }

  /** Every checkpoint under a run's key, in number order (runs.ts). */
  checkpointsUnder(run: string, key: string): CheckpointRecord[] {
    this.ensureOpen()
    return checkpointsUnder(this.db, this.treeId, run, key)
  }

  /** The lines the status, the packet and the doctor show of the briefs:
   *  each in effect with its age and last hand-out, each no longer handed
   *  out (D505, D532). Empty when the store holds none. */
  briefLines(nowSec: number = Date.now() / 1000): string[] {
    this.ensureOpen()
    return briefLinesOf(this.db, this.treeId, nowSec)
  }

  /** The status's list of workflow runs: those open and those stopped
   *  unfinished, of a lane (every lane when none), from the census
   *  (packet-runs.ts runsForStatus). Null when there are none. */
  workflowRunsForStatus(lane: string | undefined, nowSec: number = Date.now() / 1000): Record<string, unknown> | null {
    this.ensureOpen()
    return runsForStatus(this.db as unknown as Parameters<typeof runsForStatus>[0], this.treeId, lane, nowSec)
  }

  /** The rows a leg left in its lane, the door's own not counted
   *  (first-moment.ts laneRowsOf). */
  laneRowsOf(leg: Pick<LegRegistration, 'kind' | 'agentId' | 'sessionId'>): number {
    this.ensureOpen()
    return laneRowsOf(this.db, leg)
  }

  briefsInEffect(role: string): BriefRecord[] {
    this.ensureOpen()
    return briefsInEffect(this.db, this.treeId, role)
  }

  /** The harness's lookup by run and key (D289), the phantom pass first
   *  (D297): the checkpoints in effect with their flags and the pointers to
   *  their legs' returns, the run's facts and each leg's state (D296, D301,
   *  D312, D336, D344). See key-lookup.ts. */
  lookupKey(opts: { run: string; key: string; probe?: ProcessProbe; noticedBy?: string; at?: number; phantomPass?: boolean }): KeyLookup {
    this.ensureOpen()
    return lookupKey(this.db, this.treeId, opts)
  }

  /** The same lookup as the reply both doors hand over (D337): what the
   *  query tool's key_lookup mode returns to an agent. */
  lookupKeyReply(opts: { run: string; key: string; probe?: ProcessProbe; noticedBy?: string; at?: number; phantomPass?: boolean }): KeyLookupReply {
    return keyLookupReply(this.lookupKey(opts))
  }

  /** What a leg's summary row carries of its run (D284, D309): the run and
   *  key from the leg's registration. The drain stamps the SubagentStop
   *  summary with it; the ticket door's summary at a worker's exit takes
   *  the same stamp. See leg-registry.ts legReturnStamp. */
  legReturnStamp(ref: LegRef): Record<string, string> {
    this.ensureOpen()
    return legReturnStamp(this.db, ref)
  }

  // ── The ticket door (D288, D291, D298, D303, D307, D335) ───────────
  //
  // The store half of the ticket door (ticket-door.ts holds the process
  // half): each call is one immediate transaction, so a store that cannot
  // be written leaves nothing half-done, and the door can tell its spawner
  // so (D307).

  /** A row the door records in a leg's lane, inside the caller's
   *  transaction: the leg's capture (first moment, a re-run's message, a
   *  run's output), written as captured rows are, its dedup anchor in the
   *  leg's own session. */
  private insertDoorRowSync(content: string, metadata: Record<string, unknown>, createdAt: number): string {
    const nodeId = randomUUID().replace(/-/g, '')
    const source = effectiveSource(null, metadata)
    const inserted = this.persistence.insertNode(this.treeId, {
      nodeId, treeId: this.treeId, parentId: null, depth: 0, isLeaf: true, content, summary: '',
      createdAt, updatedAt: Date.now() / 1000, summaryStale: false, readOnly: false, decayExempt: false,
      decayRate: undefined, utilityScore: 0.5, sourceLabel: source, metadata,
    })
    if (!inserted) throw new Error(`The door's ${String(metadata['kind'])} row was refused`)
    if (isAutoCaptureSource(source)) this.persistence.upsertAnchor(this.treeId, anchorKeyOf(metadata), contentFingerprint(content), nodeId, createdAt)
    return nodeId
  }

  /**
   * Start a worker at the ticket door (D288, D294, D298, D303, D315, D329,
   * D332, D341): in one transaction, register it in its own lane under
   * the ticket's parent (its process recorded once it runs, D297), open
   * its run at this first leg's registration (D302), read what its first
   * moment is composed from, and write that first moment as the first row
   * of its lane: the prompt as written, with references to the brief and
   * checkpoint rows (first-moment.ts). A ticket the door could not read
   * whole registers the worker with what was read and the raw text, and
   * its first message is the invalid-instructions statement (D303, D342).
   */
  startWorker(input: {
    reading: TicketReading
    /** The spawner's prompt as written; null when the door is handed none
     *  (a `claude -p` child's session-start hook: the prompt is the
     *  child's own argument, D295), so the first message has no prompt
     *  part and the row's text is empty. */
    prompt: string | null
    sessionId?: string
    door?: Exclude<LegDoor, 'hooks'>
    where?: Partial<GitSelf>
    host: string
    at?: number
    probe?: ProcessProbe
    /** The door is a `claude -p` child's session-start hook (D295, D325):
     *  the first message is fitted to the client's cap and the cut kept on
     *  the row, whose text is the door's own line (the prompt is the
     *  child's argument, unseen), and the briefs are the hook's resolved
     *  namespace's, or every namespace's when it did not resolve. */
    hookDoor?: { allNamespaces: boolean }
  }): { leg: LegRegistration; facts: FirstMomentFacts | null; firstMessage: string; firstMomentId: string; cut: HookCut | null } {
    this.ensureOpen()
    const at = input.at ?? Date.now() / 1000
    const t = input.reading.ticket
    const sessionId = input.sessionId ?? mintWorkerSessionId()
    const keyed = input.reading.valid && t.run !== null && t.key !== null && t.role !== null
    const scope = input.hookDoor?.allNamespaces ? null : this.treeId
    return this.db.transaction(() => {
      // D297: the door reads the registry, so it retires the run's gone
      // workers on this host first; a predecessor left live by a worker
      // nobody watched is then known gone (first-moment.ts predecessorOf).
      if (t.run !== null) retirePhantoms(this.db, { noticedBy: NOTICED_BY_TICKET_DOOR, run: t.run, at, ...(input.probe ? { probe: input.probe } : {}) })
      const start = keyed ? checkpointsInEffect(this.db, scope, t.run!, t.key!).map((c) => c.nodeId) : []
      const brief = keyed ? briefsInEffect(this.db, scope, t.role!).find((b) => b.run === t.run && b.key === t.key) : undefined
      // D281: the checkpointer is the ticket's, else the in-effect brief's
      // for the role and key, in each tense, recorded on the registration,
      // which the send-back and the recovery read. Both silent: nobody.
      const named = {
        checkpointer: t.checkpointer ?? brief?.checkpointer ?? null,
        checkpointedBy: t.checkpointedBy ?? brief?.checkpointedBy ?? null,
      }
      const leg = registerWorkerLeg(this.db, {
        sessionId, ticket: { ...t, ...named }, door: input.door ?? 'ticket', ...(input.where ? { where: input.where } : {}),
        process: { pid: null, start: null, host: input.host }, briefId: brief?.nodeId ?? null, startCheckpoints: start, at,
      })
      this.openRunOnRegistrationSync(leg)
      const ref = { sessionId, agentId: WORKER_AGENT_ID }
      let facts: FirstMomentFacts | null = null
      let firstMessage: string
      let cut: HookCut | null = null
      if (input.reading.valid) {
        facts = firstMomentFactsOf(this.db, scope, {
          run: t.run!, key: t.key, role: t.role!, noKey: t.noKey === true,
          checkpointer: named.checkpointer, checkpointedBy: named.checkpointedBy, self: ref,
        })
        firstMessage = composeFirstMessage(facts, input.prompt)
        if (input.hookDoor) {
          const f = facts
          const fitted = fitHookCap(f, { compose: (o) => composeFirstMessage(f, input.prompt, o) })
          cut = fitted.cut
          firstMessage = fitted.message
        }
      } else {
        firstMessage = invalidInstructionsMessage(input.reading.absent, { role: t.role, run: t.run, key: t.key })
      }
      // At the hooks door the row's text is the door's line, as a
      // subagent leg's is: the prompt was never seen.
      const content = input.prompt ?? (input.hookDoor
        ? workerHookFirstMomentText(t.role ?? 'unnamed', sessionId, t.run, t.noKey ? null : t.key, facts?.briefs.length ?? 0, facts?.checkpoints.length ?? 0, !input.reading.valid)
        : '')
      const meta = {
        ...firstMomentMetadata({
          sessionId, run: t.run, key: t.noKey ? null : t.key, prompt: content, firstMessage, facts,
          ...(input.reading.valid ? {} : { invalid: { absent: input.reading.absent } }),
          ...(input.hookDoor ? { hookCut: cut } : {}),
        }),
        ...this.legStampFor({ ...ref, door: 'ticket' }),
      }
      const firstMomentId = this.insertDoorRowSync(content, meta, at)
      return { leg: legOf(this.db, ref)!, facts, firstMessage, firstMomentId, cut }
    }, { mode: 'immediate' })
  }

  /**
   * A worker's one send-back (D279, D291, D295, D335): in one transaction,
   * count it on the registration (refused when the leg was already sent
   * back, by either door) and write the row holding the second run's first
   * message, naming the missing checkpoint, between the first run's rows
   * and the second's. What the first run printed went to its spawner and
   * is not a row (no scenario rules one in; the build leaves it out).
   * Returns null when the leg had already spent its send-back.
   */
  recordWorkerSendBack(ref: LegRef, o: { message: string; refs: string[]; at?: number; door?: 'ticket' | 'hooks' }): { sendBackId: string } | null {
    this.ensureOpen()
    const at = o.at ?? Date.now() / 1000
    const door = o.door ?? 'ticket'
    return this.db.transaction(() => {
      const leg = legOf(this.db, ref)
      if (!leg || leg.sendBacks >= 1 || leg.run === null || leg.key === null) return null
      recordSendBack(this.db, ref)
      const sendBackId = this.insertDoorRowSync(o.message,
        { ...sendBackMetadata({ sessionId: ref.sessionId, run: leg.run, key: leg.key, message: o.message, refs: o.refs }), ...this.hooksDoorStamp(ref, door) }, at)
      return { sendBackId }
    }, { mode: 'immediate' })
  }

  // ── The hooks door (D284, D305, D320, D325, D326, D327, D329, D330) ──
  //
  // The subagent-start, subagent-stop, stop and session-start hooks write
  // through these with a FlatStore over their own connection
  // (hooks/hook-store.ts), so a hooks-door leg's rows are written by the
  // same code the ticket door's are, column for column.

  /** The stamp of a row a door writes in a leg's lane: the leg's (its
   *  writer, lane and trace), with the door that wrote it; a subagent the
   *  hook registered is the hook's to vouch for. */
  private hooksDoorStamp(ref: LegRef, door: 'ticket' | 'hooks'): Record<string, unknown> {
    const stamp = this.legStampFor({ ...ref, door })
    const leg = legOf(this.db, ref)
    return leg?.kind === 'subagent' && leg.identity === 'hook' ? { ...stamp, _writer_src: 'hook' } : stamp
  }

  /**
   * The hooks door at a subagent's start (D284, D305, D320, D326, D327,
   * D329): the subagent is already registered (session-registry.ts
   * registerSubagent, as before this door); its role's briefs in effect
   * decide what more it is. None: a subagent exactly as today, nothing
   * written. One: a leg under that brief's run and key, marked inferred,
   * the brief's checkpointer in both tenses, the checkpoint(s) in effect
   * as its start, its run opened at this first registration, and its first
   * moment composed from the store (first-moment.ts) and written as the
   * first row of its lane, references to the brief and checkpoint rows,
   * the cut at the client's cap recorded. More than one: the key ambiguous,
   * the candidates kept, the run the candidates' own when they share one.
   * One immediate transaction: the registration, the open and the row land
   * together or not at all.
   */
  startHooksLeg(input: {
    sessionId: string; agentId: string; role: string; at?: number; where?: GitSelf
    /** The hook could not resolve its session's namespace: read the
     *  briefs of every namespace rather than none (the default tree is
     *  only where the drain routes such a session's rows, not where its
     *  harness briefed it). Otherwise the briefs are this store's
     *  namespace's alone: the multi-agent story is namespaces of one store,
     *  and a brief in another namespace is never this subagent's. */
    allNamespaces?: boolean
    /** Characters the hook puts in front of the message; the message is
     *  fitted so the two together stay at the client's cap (D325). */
    reserve?: number
  }): {
    leg: LegRegistration; message: string; firstMomentId: string; facts: FirstMomentFacts | null; cut: HookCut | null
  } | null {
    this.ensureOpen()
    if (!hasLegColumns(this.db)) return null
    const at = input.at ?? Date.now() / 1000
    const ref = { sessionId: input.sessionId, agentId: input.agentId }
    return this.db.transaction(() => {
      const scope = input.allNamespaces ? null : this.treeId
      const briefs = briefsInEffect(this.db, scope, input.role)
      if (briefs.length === 0) return null
      if (briefs.length === 1) {
        const b = briefs[0]!
        const start = checkpointsInEffect(this.db, scope, b.run, b.key).map((c) => c.nodeId)
        const leg = registerSubagentLeg(this.db, { ...ref, role: input.role }, {
          run: b.run, key: b.key, keySrc: 'inferred', briefId: b.nodeId,
          checkpointer: b.checkpointer, checkpointedBy: b.checkpointedBy, startCheckpoints: start,
        }, { at, door: 'hooks', identity: 'hook', ...(input.where ? { where: input.where } : {}) })
        this.openRunOnRegistrationSync(leg)
        const facts = firstMomentFactsOf(this.db, scope, {
          run: b.run, key: b.key, role: input.role, checkpointer: b.checkpointer, checkpointedBy: b.checkpointedBy, self: ref,
        })
        const fitted = fitHookCap(facts, { reserve: input.reserve ?? 0 })
        const whole = fitted.cut === null ? fitted.message : composeFirstMessage(facts, null, { door: 'hooks' })
        const content = hooksFirstMomentText(input.role, input.agentId, b.run, b.key, facts.briefs.length, facts.checkpoints.length)
        const meta = {
          ...firstMomentMetadata({ sessionId: input.sessionId, run: b.run, key: b.key, prompt: content, firstMessage: whole, facts, hookCut: fitted.cut }),
          ...this.hooksDoorStamp(ref, 'hooks'),
        }
        const firstMomentId = this.insertDoorRowSync(content, meta, at)
        return { leg: legOf(this.db, ref)!, message: fitted.message, firstMomentId, facts, cut: fitted.cut }
      }
      // D320: more than one brief in effect for the role.
      const runs = [...new Set(briefs.map((b) => b.run))]
      const run = runs.length === 1 ? runs[0]! : null
      const leg = registerSubagentLeg(this.db, { ...ref, role: input.role }, {
        run, key: null, keySrc: 'ambiguous', keyCandidates: briefs.map((b) => ({ run: b.run, key: b.key, briefId: b.nodeId })),
      }, { at, door: 'hooks', identity: 'hook', ...(input.where ? { where: input.where } : {}) })
      if (run !== null) this.openRunOnRegistrationSync(leg)
      let message = ambiguousFirstMessage(input.role, briefs)
      let cut: HookCut | null = null
      if (message.length > HOOK_CONTEXT_CAP - (input.reserve ?? 0)) {
        const fitted = fitHookCap({ run: run ?? '', key: null, role: input.role, noKey: false, briefs, checkpoints: [], inEffect: null, named: { names: [], by: null }, flags: [], checkpointer: null, checkpointedBy: null, predecessor: null },
          { compose: () => message, reserve: input.reserve ?? 0 })
        message = fitted.message
        cut = fitted.cut
      }
      const content = hooksFirstMomentText(input.role, input.agentId, run, null, briefs.length, 0)
      const meta = {
        ...firstMomentMetadata({ sessionId: input.sessionId, run, key: null, prompt: content, firstMessage: message, facts: null, hookCut: cut, ambiguousBriefs: briefs.map((b) => b.nodeId) }),
        ...this.hooksDoorStamp(ref, 'hooks'),
      }
      const firstMomentId = this.insertDoorRowSync(content, meta, at)
      return { leg: legOf(this.db, ref)!, message, firstMomentId, facts: null, cut }
    }, { mode: 'immediate' })
  }

  /**
   * A hooks-door leg's end (D284, D329, D336): its report as the summary
   * row in its lane, stamped with its run and key from its registration
   * (legReturnStamp), by its role, written by the door as the ticket door
   * writes a worker's, and the leg retired as finished, in ONE immediate
   * transaction: both land or neither does, so a refused stop never leaves
   * a retired leg without its return, nor a return beside a live leg.
   */
  retireHooksLeg(ref: LegRef, o: { report: string | null; at?: number; replyCut?: Record<string, number> | null }): { summaryId: string | null } {
    this.ensureOpen()
    const at = o.at ?? Date.now() / 1000
    return this.db.transaction(() => {
      let summaryId: string | null = null
      // D904: a late stop under the original's id reads the leg at its
      // present owner (fork-owner.ts LaneRef); its return row keeps the
      // stop's session.
      const lane = { sessionId: (ref as LaneRef).laneSessionId ?? ref.sessionId, agentId: ref.agentId }
      if (o.report !== null) {
        summaryId = this.insertDoorRowSync(o.report,
          {
            kind: SUBAGENT_SUMMARY_KIND, ...legReturnStamp(this.db, lane), ...this.hooksDoorStamp(lane, 'hooks'), _cc_session_id: ref.sessionId,
            // A reply held cut to its cap (R8) says so on its summary, as a
            // workflow lane's does (retireWorkflowLane), whatever its shape.
            ...(o.replyCut ? { reply_cut: o.replyCut, reply_cut_mark: replyCutMark(o.replyCut) } : {}),
          }, at)
      }
      retireLeg(this.db, lane, 'retired', at)
      releaseReply(this.db, lane)
      return { summaryId }
    }, { mode: 'immediate' })
  }

  /** D302: open a leg's run if it is not open yet, at the leg's
   *  registration moment and by the store, as at its registration: for a
   *  leg whose run was set after it registered (an ambiguous key across
   *  runs, settled by its first write, D320). A no-op otherwise. */
  openRunOfLeg(ref: LegRef): void {
    this.ensureOpen()
    this.db.transaction(() => {
      const leg = legOf(this.db, ref)
      if (leg && leg.kind !== null && leg.run !== null) this.openRunOnRegistrationSync(leg)
    }, { mode: 'immediate' })
  }

  // ── A dynamic workflow's run (D487, D488, D517, D527; workflow-runs.ts) ──

  /**
   * A workflow's launch, seen by the hooks (D487, D517, D521, D524): the
   * launch is kept by the task id the client gave it (workflow_launches),
   * and the first launch of a run opens it, at the launch's moment, by the
   * agent that launched it, with no brief, in the launcher's lane, carrying
   * the client's name for it, the task's id and the launch call's id. A
   * relaunch (the run's id under a new task id) adds its launch and no
   * second open row: what a relaunch reads as is the continuity unit's
   * (D524). A launch already kept records nothing new.
   *
   * In the same transaction a live default workflow subagent of the
   * session that started inside the launch's own turn (at or after the
   * newest prompt of the session before the launch) and names no run yet
   * joins the run, when it is the one run the session may hold a subagent
   * in: its start can run beside the launch's hook. A subagent from an
   * earlier turn (a stopped workflow's still running) is never pulled in.
   */
  openWorkflowRun(o: {
    sessionId: string; launch: WorkflowLaunch; at: number
    /** The launcher's own agent fields when a subagent launched it. */
    agentId?: string | null; agentType?: string | null
    launchCallId?: string | null
    /** The launching session's transcript as the client named it: the
     *  client's run file sits beside it (subagent-endings.ts
     *  runFileCandidates), extra detail read at a run's read. */
    sessionTranscript?: string | null
  }): { nodeId: string; opened: boolean; launched: boolean; joined: number } {
    this.ensureOpen()
    return this.db.transaction(() => {
      let launched = false
      if (o.launch.taskId !== null) {
        const r = this.db.prepare(
          `INSERT OR IGNORE INTO ${WORKFLOW_LAUNCHES_TABLE} (task_id, run, session_id, launched_at, launch_tool_use_id) VALUES (?, ?, ?, ?, ?)`,
        ).run(o.launch.taskId, o.launch.run, o.sessionId, o.at, o.launchCallId ?? null) as { changes?: number }
        launched = (r.changes ?? 0) > 0
      }
      const existing = runOpenOf(this.db, this.treeId, o.launch.run)
      // D616, ratified by D625: a relaunch (a new launch of a run already
      // open, with an earlier launch by this session or one it continues)
      // settles the earlier launch's subagents that had not ended, at the
      // relaunch, before any lane of this launch is joined below. A first
      // launch reads nothing more for it.
      if (launched && existing) {
        const chain = registryChainOf(this.db, o.sessionId)
        const earlier = this.db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND task_id != ? AND launched_at < ? AND session_id IN (${chain.map(() => '?').join(', ')}) LIMIT 1`)
          .get(o.launch.run, o.launch.taskId, o.at, ...chain) !== undefined
        if (earlier) settleLanesOfEarlierLaunch(this.db, o.launch.run, { at: o.at, sessions: chain })
      }
      let nodeId: string
      let opened = false
      if (existing) nodeId = existing.nodeId
      else {
        const agent = o.agentId ?? null
        const self = agent === null ? selfOf(this.db, o.sessionId) : null
        const stamp = agent !== null ? agentStampOf(this.db, o.sessionId, o.agentType ?? null, agent) : null
        // The launcher: the session's own agent (the main checkout or its
        // worktree) or the subagent that launched it. An agent of a session
        // no hook registered is not named by a guess (D515).
        const by = stamp !== null ? stamp.writer : self !== null ? selfWriterOf(self) : null
        const label = o.launch.label
        const content = `run ${o.launch.run} opened${by !== null ? ` by ${by}` : ''} at the launch of the workflow ${label !== null ? `"${label}"` : '(label unknown)'}`
        nodeId = randomUUID().replace(/-/g, '')
        const inserted = this.persistence.insertNode(this.treeId, {
          nodeId, treeId: this.treeId, parentId: null, depth: 0, isLeaf: true, content, summary: '',
          createdAt: o.at, updatedAt: Date.now() / 1000, summaryStale: false, readOnly: false, decayExempt: false,
          decayRate: undefined, utilityScore: 0.5, sourceLabel: null,
          metadata: {
            kind: RUN_OPEN_KIND, run: o.launch.run,
            [OPENED_VIA_KEY]: OPENED_VIA_WORKFLOW,
            // D515: not yet known, until the session's registration names it.
            ...(by !== null ? { [OPENED_BY_KEY]: by } : { [BY_SRC_KEY]: BY_PENDING }),
            ...(label !== null ? { [WORKFLOW_LABEL_KEY]: label } : {}),
            ...(o.launch.taskId !== null ? { [WORKFLOW_TASK_KEY]: o.launch.taskId } : {}),
            ...(o.launchCallId ? { [WORKFLOW_LAUNCH_CALL_KEY]: o.launchCallId } : {}),
            ...(o.launch.transcriptDir !== null ? { [WORKFLOW_TRANSCRIPT_DIR_KEY]: o.launch.transcriptDir } : {}),
            ...(o.sessionTranscript ? { [WORKFLOW_SESSION_TRANSCRIPT_KEY]: o.sessionTranscript } : {}),
            _cc_session_id: o.sessionId, created_at: o.at,
            ...(by !== null ? { _writer: by, _writer_src: 'hook' } : { _writer_src: 'unregistered' }),
            ...(agent !== null ? { _writer_agent_id: agent } : {}),
            ...(stamp?.run ? { [WRITER_RUN_KEY]: stamp.run } : {}),
            ...(self?.worktree ? { _worktree: self.worktree } : {}),
            [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
          },
        })
        if (!inserted) throw new Error(`The open row of the workflow run "${o.launch.run}" was refused`)
        opened = true
      }
      let joined = 0
      const joinable = hasWorkflowLanes(this.db) ? joinableWorkflowRunsOf(this.db, o.sessionId, o.at) : []
      const turnStart = joinable.includes(o.launch.run) ? turnStartOf(this.db, o.sessionId, o.at) : null
      if (turnStart !== null) {
        // D669: another workflow launched in this same turn (one message
        // can launch two) means a start of this turn may have landed before
        // its own launch's row: a join its start or an earlier open made by
        // counting the runs open then is a guess now, and no start of this
        // turn is joined by counting. Those lanes wait for their run, to be
        // placed by their stop's transcript path or the client's run file.
        const sameTurn = new Set(joinable.filter((r) => r !== o.launch.run && this.launchedSince(o.sessionId, r, turnStart)))
        const alone = joinable.length === 1 && sameTurn.size === 0
        // The session's own live subagents (never a worker, never the
        // self): the starts of its turn, not what it holds (N F-8a).
        for (const a of ownLiveSubagents(this.db, o.sessionId)) {
          if (a.startedAt < turnStart) continue
          const lane = workflowLaneStateOf(this.db, o.sessionId, a.agentId)
          if (a.agentType === WORKFLOW_SUBAGENT_TYPE) {
            if (lane?.run != null) {
              // A start of this turn placed by counting in another run, of
              // this turn or an earlier one, is a guess now (unit 4's
              // fixes, 2): this launch's call may have begun before that
              // start, and the store holds nothing that orders the two
              // finer than the turn's prompt (the call's PreToolUse is not
              // wired, and the launch's own row is written after the call
              // returned). A join an earlier open made by counting is a
              // guess only where its run was launched in this same turn.
              const byCount = lane.placedBy === null || lane.placedBy === PLACED_BY_START
              if (lane.run !== o.launch.run && (byCount || (sameTurn.has(lane.run) && lane.placedBy === PLACED_BY_LAUNCH))) {
                this.db.prepare('UPDATE session_registry SET workflow_run = NULL, workflow_placed_by = NULL WHERE session_id = ? AND agent_id = ?').run(lane.sessionId, a.agentId)
                markWaiting(this.db, lane.sessionId, a.agentId, o.at, joinable)
              }
              continue
            }
            if (alone) { joinWorkflowRun(this.db, o.sessionId, a.agentId, o.launch.run, PLACED_BY_LAUNCH, o.at); joined++ }
            else markWaiting(this.db, o.sessionId, a.agentId, o.at, joinable)
          } else if (a.agentType && lane?.run == null) {
            // D671: a named type started in the launch's turn may be its
            // script's or the Agent tool's: its run is not yet known, this
            // run among those it may belong to.
            markWaiting(this.db, o.sessionId, a.agentId, o.at, joinable)
          }
        }
      }
      return { nodeId, opened, launched, joined }
    }, { mode: 'immediate' })
  }

  /** Whether a launch of `run` by the session (or one it continues) was
   *  made at or after `since`. */
  private launchedSince(sessionId: string, run: string, since: number): boolean {
    const chain = registryChainOf(this.db, sessionId)
    return this.db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND launched_at >= ? AND session_id IN (${chain.map(() => '?').join(', ')}) LIMIT 1`)
      .get(run, since, ...chain) !== undefined
  }

  /**
   * A workflow subagent's end, seen by the hooks (D487): its report as the
   * summary row in its own lane, written by this door with its own writer
   * and its run, at its stop's moment, in the session its stop came from,
   * and its registration retired, in one immediate transaction. The lane is
   * found across a /clear (workflowLaneOf: its registration may sit under
   * the session the stop's continues, D489). Null when no registration
   * names a workflow run: a subagent outside a workflow stops as before.
   */
  retireWorkflowLane(ref: LegRef, o: {
    report: string | null; at: number
    /** Where the report was a held reply cut to its cap (subagent-endings.ts
     *  replyOfCall): each cut field and its full length, kept on the row. */
    replyCut?: Record<string, number> | null
    /** D690: the subagent's remarks before its reply, read from its
     *  transcript at its stop, as extra detail; null where the transcript
     *  could not be read (the summary row then says the remarks are
     *  unknown), undefined where no reply was given (nothing to say). */
    remarks?: string[] | null
  }): { summaryId: string | null; remarksId: string | null } | null {
    this.ensureOpen()
    const done = this.db.transaction(() => {
      // D904: a late stop under the original's id reads the lane at its
      // present owner (fork-owner.ts LaneRef); its summary keeps the stop's session.
      const lane = workflowLaneOf(this.db, (ref as LaneRef).laneSessionId ?? ref.sessionId, ref.agentId)
      if (lane === null) return null
      const row = this.db.prepare('SELECT agent_type FROM session_registry WHERE session_id = ? AND agent_id = ?')
        .get(lane.sessionId, ref.agentId) as { agent_type: string | null } | undefined
      const writer = workflowSubagentWriterOf(row?.agent_type ?? null, ref.agentId)
      const stamp = {
        session_id: ref.sessionId, created_at: o.at,
        _writer: writer, _writer_agent_id: ref.agentId, _writer_src: 'hook', [WRITER_RUN_KEY]: lane.run,
        [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
      }
      let summaryId: string | null = null
      if (o.report !== null) {
        summaryId = this.insertDoorRowSync(o.report, {
          kind: SUBAGENT_SUMMARY_KIND, run: lane.run, role: 'assistant', event: 'response',
          _index_len: Math.min(activeIndexCap('assistant'), o.report.length),
          ...(o.replyCut ? { reply_cut: o.replyCut, reply_cut_mark: replyCutMark(o.replyCut) } : {}),
          ...(o.remarks === null ? { remarks: REMARKS_UNKNOWN } : {}),
          ...stamp,
        }, o.at)
      }
      retireSubagent(this.db, lane.sessionId, ref.agentId, o.at)
      // The reply is held on the lane's row, at its present owner (Neon 1).
      releaseReply(this.db, { sessionId: lane.sessionId, agentId: ref.agentId })
      return { summaryId, stamp, run: lane.run }
    }, { mode: 'immediate' })
    if (done === null) return null
    // D690: its remarks before its reply, its own words, kept in its lane as
    // extra detail. Written AFTER the summary and the retirement have
    // committed, in a transaction of their own whose failure is swallowed:
    // nothing depends on them (T1), so a refused or failed remarks row never
    // costs the lane its summary or its end. Captured (`auto-capture`, role
    // assistant): ranked, deduplicated in its own lane, demoted and evicted
    // like any captured assistant text (T3).
    let remarksId: string | null = null
    if (o.remarks && o.remarks.length > 0) {
      const text = o.remarks.join('\n\n')
      try {
        remarksId = this.db.transaction(() => this.insertDoorRowSync(text, {
          kind: SUBAGENT_REMARKS_KIND, source: 'auto-capture', role: 'assistant', run: done.run,
          [EXTRA_DETAIL_KEY]: EXTRA_DETAIL_MARK, remarks_from: REMARKS_SOURCE,
          ...(done.summaryId !== null ? { refs: [done.summaryId] } : {}),
          _index_len: Math.min(activeIndexCap('assistant'), text.length), ...done.stamp,
        }, o.at), { mode: 'immediate' })
      } catch (err) {
        dbg('flat-store', 'a subagent\'s remarks were not kept (extra detail; its summary and end stand)', { agent: ref.agentId, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return { summaryId: done.summaryId, remarksId }
  }

  /**
   * A held client event landed in the store (held-events.ts) and, for a
   * failure event or a session's end (session-ends.ts actOnSessionEnd, at
   * the event's own moment), acted on, in ONE immediate transaction: the act lands
   * with the event or neither does, so a crash or a refused act leaves the
   * event to land again (from the pending ledger, which its caller keeps
   * until every line landed) and be acted on then, exactly once (D607,
   * D647). An event already held (its ledger id seen) is neither held nor
   * acted on again. A failure naming a subagent settles it
   * (subagent-endings.ts settleByFailure); one naming none is the store's
   * row in the main agent's lane saying the turn failed, the client's
   * error as the client's words, settling nothing. Returns whether the
   * event was newly held.
   */
  landHeldEvent(e: HeldEvent): boolean {
    this.ensureOpen()
    return this.db.transaction(() => {
      if (!insertHeldEvent(this.db, e)) return false
      // D519, D637: the session's end recorded, an exit's workflows stopped.
      if (e.kind === SESSION_END_KIND) { actOnSessionEnd(this.db, e); return true }
      if (e.kind !== STOP_FAILURE_KIND) return true
      if (e.agentId) {
        // D904: a failure of a subagent a fork's link moved settles it at
        // its present owner; the held event keeps its session.
        settleByFailure(this.db, { sessionId: ownerOf(this.db, { sessionId: e.sessionId, agentId: e.agentId }), agentId: e.agentId, payload: e.payload, receivedAt: e.receivedAt })
        return true
      }
      // D647: in the lane of the agent whose turn failed: a ticket-door
      // worker's where the registry holds one for the session (its lane is
      // its whole session, never main's), else the session's self (the
      // main checkout or its worktree), else the unknown lane (a session no
      // hook registered: never main's by a guess, T4). Written by the store
      // as a captured event of a kind of its own (T3): evicted and demoted
      // with its session, deduplicated in its own lane, ranked as a tool
      // event, never as the agent's note or prose.
      const error = failureErrorOf(e.payload)
      const lane = this.mainAgentLaneOf(e.sessionId)
      this.insertDoorRowSync(turnFailedLine(error, e.receivedAt), {
        kind: TURN_FAILED_KIND, source: 'auto-capture', created_at: e.receivedAt,
        ...(error !== null ? { client_error: error } : {}),
        ...lane, [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
      }, e.receivedAt)
      return true
    }, { mode: 'immediate' })
  }

  /** The lane of an event of a session's own agent, as a captured row the
   *  store writes for it is stamped: a ticket-door worker's where the
   *  registry holds one for the session, else the session's self (the main
   *  checkout or its worktree), else the unknown lane (D647, T4). */
  private mainAgentLaneOf(sessionId: string): Record<string, unknown> {
    const worker = workerLaneOf(this.db, sessionId)
    if (worker !== null) return { session_id: worker.sessionId, ...(worker.sessionId !== sessionId ? { _client_session_id: sessionId } : {}), _writer: legWriterOf(worker), _writer_agent_id: worker.agentId, _writer_src: 'store' }
    const self = selfOf(this.db, sessionId)
    return self !== null
      ? { session_id: sessionId, _writer: selfWriterOf(self), _writer_src: 'store', ...(self.worktree ? { _worktree: self.worktree } : {}) }
      : { session_id: sessionId, _writer_src: UNREGISTERED_SRC }
  }

  /**
   * The line of a turn interrupted on Claude Code (D1819), written by the
   * hook's own door as a failed turn's row is (D647) and never staged: an
   * earlier build's server draining this store at the same schema would file
   * a staged row of a kind it does not know among the developer's words.
   * Captured, with no role and a kind of its own: ranked as a tool event,
   * evicted and demoted with its session. It ends nothing and asks nothing.
   *
   * One line per turn, told by its lane and prompt id, never by its text: a
   * second delivery of the event writes no second line. The line is written
   * before the transcript is read (`read` `not-yet`), and rewritten in place
   * only by a reading that knows more, so no delivery takes back what an
   * earlier one said. An event that names no prompt is one with
   * another of its lane that names none within the capture dedup's window.
   */
  recordInterruptedTurn(o: {
    sessionId: string; agentId: string | null; agentType: string | null; promptId: string | null; at: number
    text: string; words: InterruptWords; read: CallsKnown['read']; stoppedCalls: readonly string[]
  }): { nodeId: string; did: 'written' | 'rewritten' | 'kept' } {
    this.ensureOpen()
    const RANK: Record<CallsKnown['read'], number> = { 'not-yet': 0, never: 1, partial: 1, whole: 2 }
    return this.db.transaction(() => {
      const agent = o.agentId !== null ? agentStampOf(this.db, o.sessionId, o.agentType, o.agentId) : null
      const lane: Record<string, unknown> = agent === null ? this.mainAgentLaneOf(o.sessionId)
        : { session_id: o.sessionId, _writer: agent.writer, _writer_agent_id: o.agentId, _writer_src: 'store', ...(agent.run !== null ? { run: agent.run, [WRITER_RUN_KEY]: agent.run } : {}) }
      const known = { calls_read: o.read, stopped_calls: [...o.stoppedCalls] }
      // idx_nodes_session_key bounds the read to the session's rows.
      const held = this.db.prepare(
        `SELECT node_id, content, json_extract(metadata_json, '$.calls_read') AS read FROM nodes
          WHERE tree_id = ? AND session_key = ? AND dedup_class = 'auto' AND json_extract(metadata_json, '$.kind') = '${INTERRUPTED_TURN_KIND}'
            AND json_extract(metadata_json, '$.${DOOR_KEY}') = 'hooks' AND json_extract(metadata_json, '$._writer_agent_id') IS ?
            AND ${o.promptId !== null ? "json_extract(metadata_json, '$.prompt_id') = ?" : "json_extract(metadata_json, '$.prompt_id') IS NULL AND created_at > ?"}
          ORDER BY created_at ASC, rowid ASC LIMIT 1`,
      ).get(this.treeId, sessionOf(lane), (lane['_writer_agent_id'] as string | undefined) ?? null, o.promptId ?? o.at - DEDUP_WINDOW_SECS) as { node_id: string; content: unknown; read: string | null } | undefined
      if (held === undefined) {
        const nodeId = this.insertDoorRowSync(o.text, {
          kind: INTERRUPTED_TURN_KIND, source: 'auto-capture', created_at: o.at,
          ...(o.promptId !== null ? { prompt_id: o.promptId } : {}),
          interrupt: o.words, ...known,
          ...lane, [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
        }, o.at)
        return { nodeId, did: 'written' as const }
      }
      if (RANK[o.read] <= (RANK[(held.read ?? 'not-yet') as CallsKnown['read']] ?? 0)) return { nodeId: held.node_id, did: 'kept' as const }
      this.persistence.rewriteContentPrefixInTxn(held.node_id, decodeContent(held.content as string | Buffer | null), o.text)
      this.db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.calls_read', ?, '$.stopped_calls', json(?)), updated_at = ? WHERE node_id = ?")
        .run(known.calls_read, JSON.stringify(known.stopped_calls), Date.now() / 1000, held.node_id)
      return { nodeId: held.node_id, did: 'rewritten' as const }
    }, { mode: 'immediate' })
  }

  /**
   * The mark of the point where a subagent was started again under its id
   * (D608, D609): in the subagent's own lane (its writer, its id, its run),
   * at the start's moment, in the session whose event started it, written
   * by the store (`_writer_src` `store`), with no role and a kind of its
   * own, so no reader takes it for the subagent's words: it is indexed as
   * the journal's note, never as assistant prose (R10).
   */
  markResumed(o: { sessionId: string; agentId: string; agentType: string | null; run: string | null; at: number }): string {
    this.ensureOpen()
    // The lane's own writer, as every row of it is stamped (agentStampOf): a
    // lane waiting for its run is its own writer too (D669), never its type's.
    const writer = o.run !== null ? workflowSubagentWriterOf(o.agentType, o.agentId) : agentStampOf(this.db, o.sessionId, o.agentType, o.agentId).writer
    return this.db.transaction(() => this.insertDoorRowSync(resumedLine(writer, o.at), {
      kind: RESUMED_KIND, source: 'auto-capture', session_id: o.sessionId, created_at: o.at,
      _writer: writer, _writer_agent_id: o.agentId, _writer_src: 'store', ...(o.run !== null ? { run: o.run, [WRITER_RUN_KEY]: o.run } : {}),
      [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
    }, o.at), { mode: 'immediate' })
  }

  /**
   * A workflow's result, seen by the hooks (D487, D517): the launch whose
   * task the notification names is ended, with the client's status as the
   * client's, and its run closes then, by nobody's call: no agent is named
   * as its closer. The row says the workflow finished only where the
   * client said `completed`; any other status it says as the client's
   * word. A task no launch of this store names, a launch already ended (a
   * second notification), an earlier launch's result after a relaunch, or
   * a launch whose close is written records no close.
   */
  /** `sessionId` is the session whose launch the result closes (the
   *  launch's present owner, D904); `eventSessionId`, where the result came
   *  under another session's id (a late result under the original after a
   *  fork's link moved its launch), is the session the new journal row is
   *  filed under (D910: an event keeps its own id for what it writes). */
  closeWorkflowRun(o: { sessionId: string; eventSessionId?: string; taskId: string; status: string | null; at: number }): { nodeId: string; run: string } | null {
    this.ensureOpen()
    // R6: the client's run files this result may place lanes by are read
    // before the write lock is taken, within RUN_FILES_TOTAL_MAX_BYTES.
    // A task id of another session's launch closes nothing here: only the
    // notifying session's launches and those of the sessions it continues.
    const runOfTask = workflowRunOfTask(this.db, o.taskId, o.sessionId)
    const files = runOfTask !== null ? readRunFilesFor(this.db, runOfTask, o.sessionId) : { files: new Map() }
    return this.db.transaction(() => {
      const run = workflowRunOfTask(this.db, o.taskId, o.sessionId)
      if (run === null) return null
      const chain = launchSessionsOf(this.db, o.sessionId)
      const ended = this.db.prepare(`UPDATE ${WORKFLOW_LAUNCHES_TABLE} SET ended_at = ?, client_status = ? WHERE task_id = ? AND ended_at IS NULL
          AND session_id IN (${chain.map(() => '?').join(', ')})`)
        .run(o.at, o.status, o.taskId, ...chain) as { changes?: number }
      if ((ended.changes ?? 0) === 0) return null
      // D494/D635, D495, D611: the workflow is over once no launch of its
      // run is still live; every lane still live then sent no stop event
      // (a turn limit, a stall, a relaunch's earlier attempt) and is
      // settled at this moment, by the result. Its outcome is read, never
      // written (subagent-endings.ts).
      const live = this.db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1`).get(run)
      // D669: a subagent of the session no run names yet that the client's
      // run file of this run names is a lane of it, placed by the file,
      // before the run's live lanes are settled.
      if (live === undefined) {
        // D914, D913: a launch of the run with no result yet (one a list
        // dropped, or one stopped with its session) may be named again by a
        // later list, which makes the run's lanes live again; only once every
        // launch of the run has its result does no list undo this settling,
        // and only then are the replies the lanes hold released.
        const unended = this.db.prepare(`SELECT 1 FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? AND ended_at IS NULL LIMIT 1`).get(run) !== undefined
        placeFromRunFile(this.db, o.sessionId, o.at, run === runOfTask ? files : { files: new Map() })
        settleLiveLanesOfRun(this.db, run, { at: o.at, by: NOTICED_BY_WORKFLOW_RESULT, keepReply: unended })
        if (!unended) releaseSettledRepliesOfRun(this.db, run)
      }
      // D524: the run closes at its governing launch's result, the newest
      // launch's, as every reader of the run takes it: an earlier launch's
      // result arriving after a relaunch closes nothing (the relaunch is
      // open), and the relaunch's own result closes it again. A launch's
      // close is written once; a close with no task (an earlier build's,
      // written after this launch) stands for it.
      const governing = this.db.prepare(`SELECT task_id, launched_at FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ? ORDER BY launched_at DESC, rowid DESC LIMIT 1`)
        .get(run) as { task_id: string; launched_at: number } | undefined
      if (governing === undefined || governing.task_id !== o.taskId) return null
      if (runClosesOf(this.db, this.treeId, run).some((c) => c.metadata[WORKFLOW_TASK_KEY] === o.taskId
        || (typeof c.metadata[WORKFLOW_TASK_KEY] !== 'string' && c.createdAt >= governing.launched_at))) return null
      const open = runOpenOf(this.db, this.treeId, run)
      const completed = o.status === CLIENT_COMPLETED_STATUS
      const nodeId = randomUUID().replace(/-/g, '')
      const inserted = this.persistence.insertNode(this.treeId, {
        nodeId, treeId: this.treeId, parentId: null, depth: 0, isLeaf: true, content: workflowRunCloseLine(run, o.status), summary: '',
        createdAt: o.at, updatedAt: Date.now() / 1000, summaryStale: false, readOnly: false, decayExempt: false,
        decayRate: undefined, utilityScore: 0.5, sourceLabel: null,
        metadata: {
          kind: RUN_CLOSE_KIND, run, [REASON_KEY]: workflowRunCloseReason(o.status),
          [CLOSED_VIA_KEY]: completed ? CLOSED_BY_WORKFLOW_FINISHING : CLOSED_BY_WORKFLOW_RESULT,
          [WORKFLOW_TASK_KEY]: o.taskId, ...(o.status !== null ? { [CLIENT_STATUS_KEY]: o.status } : {}),
          ...(open ? { refs: [open.nodeId] } : {}),
          _cc_session_id: o.eventSessionId ?? o.sessionId, created_at: o.at,
          _writer: STORE_WRITER, _writer_src: 'store', [DOOR_KEY]: 'hooks', [IDENTITY_KEY]: 'hook',
        },
      })
      if (!inserted) throw new Error(`The close row of the workflow run "${run}" was refused`)
      return { nodeId, run }
    }, { mode: 'immediate' })
  }

  /** D1170, G-4: whether the store shows `session` over or continued by
   *  `named` (session-ends.ts sessionGaveWayTo); null where it cannot be
   *  read for it. */
  sessionGaveWayTo(session: string, named: string): boolean | null {
    this.ensureOpen()
    return sessionGaveWayTo(this.db, session, named)
  }

  /** An entry's id given by its first characters (id-prefix.ts, D1750): the
   *  whole id where one is held, the one id it begins, or the several. */
  resolveNodeId(given: string): IdResolution {
    this.ensureOpen()
    return resolveNodePrefix(this.db, this.treeId, given)
  }

  /** The same for a session's id (self rows and workers' client sessions). */
  resolveSessionId(given: string): IdResolution {
    this.ensureOpen()
    return resolveSessionPrefix(this.db, given)
  }

  /** One session's own registration as a reader reads it (session-ends.ts
   *  sessionReadOf: D519, D528, D649); null where none is registered. */
  sessionRead(sessionId: string): Record<string, unknown> | null {
    this.ensureOpen()
    return sessionReadOf(this.db, sessionId, { clientWordsMark: CLIENT_WORDS_MARK })
  }

  /**
   * A workflow run's lanes as a reader reads them (D494/D635, D536, D611):
   * each subagent's outcome read from its evidence, its summary row, the
   * three outcomes counted apart, and, where the client's run file is found
   * beside the launching session's transcript, what it shows as extra
   * detail (one piece of work across attempts); where it is not found the
   * read says so ("unknown"), and nothing depends on it. Null for a run no
   * registration names as a workflow run.
   */
  runLanes(run: string): {
    lanes: LaneRead[]; outcomes: Record<string, number>; run_file: { mark: string; from: string; found: boolean }
    /** D669: how many lanes of the run's session (and the sessions that
     *  continue it) wait for their run, none of the two signals having
     *  placed them: each may be this run's or another's. */
    run_not_yet_known: { lanes: number; reads: string }
  } | null {
    // One reading with the read of the run (run-read.ts): both are made
    // from the census, so a reply carrying both cannot disagree with itself.
    const census = this.runCensus(run)
    return census !== null ? lanesReadingOf(census) : null
  }

  /** Who opened and who closed a run, as a reader is told it (run-by.ts):
   *  a workflow's run by its census, open again after a relaunch and naming
   *  no closer when it stopped unfinished (D639). */
  runBy(run: string): ReturnType<typeof runByRead> {
    this.ensureOpen()
    const census = this.runCensus(run)
    let workflow = census === null || census.launches === 0 ? undefined : {
      open: census.closed === false && census.unlistedAt === null,
      stopped: census.closed === false && census.unlistedAt !== null
        ? ((census.stoppedWithSession ?? null) !== null ? STATE_STOPPED_WITH_SESSION : STATE_STOPPED_BEFORE_FINISHING) : null,
    }
    // D1525: a run this store holds only by import is read by the newest
    // account its file carried, so the closer of an earlier launch's
    // imported close is never named beside an account that says it was in
    // progress. Only open and the two stop words map; any other state reads
    // as before.
    if (workflow === undefined && !this.holdsOwnAccount(census)) {
      const state = this.newestImportedRunState(run)?.facts.state
      if (state === 'open') workflow = { open: true, stopped: null }
      else if (state === STATE_STOPPED_WITH_SESSION || state === STATE_STOPPED_BEFORE_FINISHING) workflow = { open: false, stopped: state }
    }
    return runByRead(this.db, this.treeId, run, workflow)
  }

  /** Whether this store holds an account of its own of a run: an open row
   *  of its own, a launch its journal saw, or a lane of its own (D1525). */
  private holdsOwnAccount(c: RunCensus | null): boolean {
    return c !== null && (c.open !== null || c.launches > 0 || c.lanes.length > 0)
  }

  /** The census of a run this store holds as its own workflow run, or null
   *  (D1525): its own open row says a workflow's launch opened it, or it has
   *  no own open row and a launch this namespace's census counted or a lane
   *  of its own. A run an agent or a harness opened, and a run held only by
   *  import, get null: their export carries no run-state row. */
  private ownWorkflowCensus(run: string): RunCensus | null {
    const c = this.runCensus(run)
    if (c === null) return null
    if (c.open !== null) return c.open.metadata[OPENED_VIA_KEY] === OPENED_VIA_WORKFLOW ? c : null
    return c.launches > 0 || c.lanes.length > 0 ? c : null
  }

  /** The accounts of a run's state this store holds by import, each whose
   *  facts read as such, oldest first. */
  private importedRunStates(run: string): ImportedRunState[] {
    return importedRunStatesOf(this.db, this.treeId, run).flatMap((r) => {
      const facts = runStateFactsFrom(r.facts)
      return facts === null ? [] : [{ facts, file: r.file, importedAt: r.importedAt, nodeId: r.nodeId, createdAt: r.createdAt }]
    })
  }

  /** The newest of them: of one exporting store's accounts, the one it
   *  exported last (the moment of its read: its own clock, D1550); between
   *  stores, by the moment each last held of the run, then the moment of
   *  its read; then the order they landed; never by when they were imported
   *  (a teammate can pull an older file last). */
  private newestImportedRunState(run: string, all = this.importedRunStates(run)): ImportedRunState | null {
    let best: ImportedRunState | null = null
    for (const a of all) {
      if (best === null) { best = a; continue }
      const held = a.facts.held_at - best.facts.held_at
      const d = a.facts.held_by === best.facts.held_by ? held : (a.facts.changed_at ?? -Infinity) - (best.facts.changed_at ?? -Infinity)
      if (d > 0 || (d === 0 && held >= 0)) best = a
    }
    return best
  }

  /**
   * The read of a workflow run this store holds only by import (D652,
   * D1482, D1525): the newest account of its state a file carried, marked
   * as imported and as the exporter's; where no file carried one and an
   * imported open row says a workflow's launch opened the run, that the
   * file did not carry it (never a count of zero). Null for a run this
   * store holds an account of its own of, and for any other run.
   */
  importedRunState(run: string): Record<string, unknown> | null {
    this.ensureOpen()
    if (this.holdsOwnAccount(this.runCensus(run))) return null
    const all = this.importedRunStates(run)
    const newest = this.newestImportedRunState(run, all)
    if (newest !== null) return importedRunStateRead(newest, all)
    return importedRunOpenedViaOf(this.db, this.treeId, run) === OPENED_VIA_WORKFLOW ? { ...RUN_STATE_NOT_CARRIED } : null
  }

  /** The census of a workflow run, the reading the line beside a result is
   *  made from and the read of the run too (workflow-run-census.ts). Null
   *  for a run no registration or open row names. */
  runCensus(run: string): RunCensus | null {
    this.ensureOpen()
    const census = readRunCensus(this.db, run, { treeId: this.treeId })
    return census.lanes.length === 0 && census.open === null && (census.workers ?? []).length === 0 ? null : census
  }

  /** The newest summary row in a leg's lane, the return the pointer names
   *  (D284, D336), or null when it left none. */
  legSummaryOf(ref: LegRef): string | null {
    this.ensureOpen()
    const leg = legOf(this.db, ref)
    if (!leg) return null
    const worker = leg.kind === 'worker'
    // D904: a subagent leg a fork's link moved keeps a late stop's return
    // row under the session the stop came in.
    // D1141: of a /branch that held it before it was taken back, the rows
    // written before the take-back.
    const span = worker ? plainSpan([ref.sessionId]) : laneSpanWithMoved(this.db, ref.sessionId, ref.agentId)
    const sessions = span.sessions
    const r = this.db.prepare(
      `SELECT node_id FROM nodes WHERE session_key IN (${sessions.map(() => '?').join(', ')}) AND json_extract(metadata_json, '$.kind') = ?
          ${worker ? '' : "AND json_extract(metadata_json, '$._writer_agent_id') = ?"} AND ${takenBackCutSql()} ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...(worker ? [...sessions, SUBAGENT_SUMMARY_KIND] : [...sessions, SUBAGENT_SUMMARY_KIND, ref.agentId]), spanBeforeJson(span)) as { node_id: string } | undefined
    return r?.node_id ?? null
  }

  /**
   * A worker's return at its exit (D288, D284, D336): its last output as
   * the summary row in its lane, stamped with its run and key from its
   * registration (legReturnStamp), by its role; then the leg retired as
   * its door saw it end. The summary lands first, so a store that takes
   * the summary and then refuses leaves a live leg with its return, never
   * a retired leg that seems to have left none.
   */
  async retireWorker(ref: LegRef, o: { output: string; how: Exclude<LegEnding, 'phantom'>; summary: boolean; at?: number }): Promise<{ summaryId: string | null }> {
    this.ensureOpen()
    const at = o.at ?? Date.now() / 1000
    let summaryId: string | null = null
    if (o.summary) {
      const r = await this.insert(o.output, {
        leg: { ...ref, door: 'ticket' }, createdAt: at,
        metadata: { kind: SUBAGENT_SUMMARY_KIND, ...legReturnStamp(this.db, ref) },
      })
      summaryId = r.nodeId
    }
    this.db.transaction(() => { retireLeg(this.db, ref, o.how, at) }, { mode: 'immediate' })
    return { summaryId }
  }

  /**
   * D303, D342: a spawner that sees a ticket's fault before spawning writes
   * the row itself and spawns nothing: one row in the spawner's lane, by
   * the spawner (its registered self's stamp when it has one, its declared
   * role otherwise), saying the ticket was invalid and keeping the raw text.
   */
  async writeRefusedTicket(o: { reading: TicketReading; spawner?: { sessionId?: string | null; role?: string | null }; cwd?: string; at?: number }): Promise<InsertResult> {
    this.ensureOpen()
    const r = o.reading
    const content = `treecontext: a worker's ticket was invalid, so no worker was started. It could not be read whole `
      + `(unreadable: ${r.absent.join(', ') || 'none named'}). The raw ticket text, as the spawner handed it:\n${r.raw}`
    const meta: Record<string, unknown> = {
      kind: TICKET_REFUSED_KIND, ticket_raw: r.raw, ticket_absent: r.absent,
      ...(r.ticket.run ? { [RUN_META_KEY]: r.ticket.run } : {}),
      ...(r.ticket.role ? { ticket_role: r.ticket.role } : {}),
    }
    const session = o.spawner?.sessionId ?? null
    const self = session !== null ? selfOf(this.db, session) : null
    if (session !== null && self !== null) {
      const stamp = resolveWriter(this.db, session)
      return this.insert(content, {
        ...(o.at !== undefined ? { createdAt: o.at } : {}),
        metadata: { ...meta, _cc_session_id: session, ...stampMetadata(stamp), [DOOR_KEY]: 'ticket', [IDENTITY_KEY]: 'hook' },
      })
    }
    // D294: a spawner the store never registered is written as it
    // declared itself, in no session's lane it never spoke from.
    return this.insert(content, {
      ...(o.at !== undefined ? { createdAt: o.at } : {}),
      declared: { role: o.spawner?.role ?? session ?? 'spawner', door: 'ticket', ...(o.cwd ? { cwd: o.cwd } : {}) },
      metadata: meta,
    })
  }

  /** Rows with `content` decoded to plaintext (C1: the column may hold a
   *  zstd-flagged Buffer for larger rows). */
  private allRows(): NodeRow[] {
    const rows = this.db
      .prepare(
        'SELECT node_id, content, summary, created_at, metadata_json, source_label ' +
          'FROM nodes WHERE tree_id = ?',
      )
      .all(this.treeId) as unknown as Array<NodeRow & { content: unknown }>
    return rows.map((r) => ({ ...r, content: decodeContent(r.content as string | Buffer | null) }))
  }

  // ── Insert ────────────────────────────────────────────────────────
  async insert(content: string, opts?: InsertOptions): Promise<InsertResult> {
    this.ensureOpen()
    if (opts?.mediaRef && content.trim().length === 0) {
      // The description IS the recall surface in a lexical store; a bare
      // URI would be unfindable by every search mode the journal has.
      throw new Error('A media reference requires descriptive text — the description is the searchable surface')
    }
    const now = Date.now() / 1000
    // Media refs ride in metadata under _media, the same shape the tree
    // backend stores (MemTree insert) and the media filter reads.
    let meta = opts?.mediaRef
      ? { ...opts?.metadata, _media: opts.mediaRef }
      : (opts?.metadata ?? null)
    // The library door's identities (D293): a leg named by its
    // registration, or a role declared with no registration behind it.
    // Either way the store writes the stamp; a caller's copy of a
    // store-only key never survives.
    if (opts?.leg) meta = { ...meta, ...this.legStampFor(opts.leg) }
    else if (opts?.declared) meta = { ...meta, ...(await this.declaredStampFor(opts.declared)) }
    // A run's rows (run-kinds.ts): a checkpoint or a brief names what it
    // supersedes on itself, the targets untouched (D280, D327); a
    // checkpoint is numbered by the store when it lands (D329).
    const runKind = runRowKindOf(meta)
    // D502: a brief for the role every default workflow subagent shares is
    // refused with nothing stored; the tool turns this into its reply.
    if (runKind === BRIEF_KIND && meta?.['brief_for'] === CATCH_ALL_BRIEF_ROLE) throw new BriefRefusedError()
    // D542, D543: a workflow's run is closed by no one's hand, whoever asks
    // and whichever door the close comes through (closeRun, the tools'
    // insert and the library's insert all land here).
    if (runKind === RUN_CLOSE_KIND && typeof meta?.['run'] === 'string' && isWorkflowRun(this.db, this.treeId, meta['run'])) {
      throw new WorkflowRunCloseRefusedError(meta['run'], isWorkflowRunEnded(this.db, this.treeId, meta['run']))
    }
    let runSupersedes: string[] | null = null
    if (runKind !== null && meta) {
      const m: Record<string, unknown> = { ...meta }
      delete m[CHECKPOINT_NUMBER_KEY]
      delete m[SUPERSEDES_SRC_KEY]
      // D321: the over-cap mark is the store's, set below at the write.
      delete m[OVER_CAP_KEY]
      if (runKind === CHECKPOINT_KIND || runKind === BRIEF_KIND) {
        const named = [...new Set([...(opts?.supersedes ?? []), ...idsIn(m[SUPERSEDES_KEY])])]
        delete m[SUPERSEDES_KEY]
        if (named.length > 0) {
          m[SUPERSEDES_KEY] = named
          m[SUPERSEDES_SRC_KEY] = SUPERSEDES_BY_WRITER
        }
        runSupersedes = idsIn(m[SUPERSEDES_KEY])
      }
      meta = m
    }
    // A bookmark (D158) is a resume pointer by definition: it is live until
    // the session's next bookmark supersedes it (D166), so the flag is
    // implied rather than left for every writer to remember.
    const isBookmark = checkpointKindOf(meta) === 'bookmark'
    if (isBookmark && meta && meta['next_session'] !== true) meta = { ...meta, next_session: true }
    const source = effectiveSource(opts?.sourceLabel, meta)
    const isAuto = isAutoCaptureSource(source)
    // Capture time: honest chronology for drained backlogs. updatedAt stays
    // insert time.
    const createdAt = opts?.createdAt ?? now
    const fp = contentFingerprint(content)

    // D2 dedup matrix, enforced by the STORE (G2): curated dedups across
    // sessions via the partial unique index, except a ticket-door worker's,
    // which dedups in its own session (D391, curated-index.ts) — INSERT …
    // ON CONFLICT DO NOTHING, and
    // changes = 0 IS the dedup hit, true for every writer in every
    // process. Auto-capture dedups only within DEDUP_WINDOW_SECS of the
    // LAST SEEN occurrence (the window slides — three double-fires each
    // inside the window of the previous still collapse to one node) and
    // only within the SAME session — identical content in another session
    // is a distinct event whose timeline must not get a hole. Classes
    // never cross (JF-11). The whole decision-and-write runs in ONE
    // immediate transaction: the check-then-insert on the anchor table is
    // race-free, and the row + FTS + supersession commit or vanish
    // together.
    // D166: a new bookmark supersedes the session's previous live bookmark,
    // within its own lane (this tree) — through the same supersedes path a
    // writer's explicit list takes, so the old one keeps its trace and
    // stays searchable. "The session" is its whole /clear chain (D216):
    // each clear mints a new id, and the bookmark before the clear is the
    // previous one. An unattributed bookmark supersedes the lane's other
    // unattributed ones, so a failed attribution never grows the panel.
    // D379: the writer's lane as every reader reads it, its session placed
    // by the registry when the row is the session's own agent's. Read only
    // when a supersession needs it, so a captured row's insert never reads
    // the registry.
    let writerLane: string | undefined
    const writerLaneOf = (): string => (writerLane ??= this.laneOf(meta))
    // A run's supersession lives on the newer row alone: no pointer flag
    // is flipped on what it supersedes (D280, D343).
    const pointerSupersedes = runKind !== null ? undefined : opts?.supersedes
    let ownSupersedes: string[] | undefined = pointerSupersedes
    const withPriorBookmarks = (self: string): string[] | undefined => {
      if (!isBookmark || isAuto) return ownSupersedes
      const session = sessionOf(meta)
      let chain = [session]
      if (session !== NO_SESSION) {
        try {
          const cfg = this.db.prepare('SELECT value FROM store_config WHERE key = ?')
          chain = sessionChainWith((k) => (cfg.get(k) as { value: string } | undefined)?.value, session)
        } catch { /* no store_config: the session alone */ }
      }
      // Session- AND lane-scoped (D166 read with D169, D241): at most one
      // live bookmark per session per lane. A subagent shares its
      // orchestrator's session, and only a lane's own writer retires that
      // lane's pointers — a subagent's bookmark never retires the
      // orchestrator's. A writer the store could not tell apart owns no
      // lane and retires none.
      const writer = writerLaneOf()
      if (writer === AMBIGUOUS_LANE) return ownSupersedes
      const rows = this.db.prepare(
        `SELECT node_id, metadata_json, session_key FROM nodes WHERE tree_id = ? AND session_key IN (${chain.map(() => '?').join(',')}) AND node_id != ?
           AND json_extract(metadata_json, '$.kind') = '${BOOKMARK_KIND}'
           AND json_extract(metadata_json, '$.next_session') = 1`,
      ).all(this.treeId, ...chain, self) as Array<{ node_id: string; metadata_json: string | null; session_key: string | null }>
      const placed = placementsOf(this.db, rows.map((r) => r.session_key))
      const prior = rows
        .filter((r) => laneOfRow(parseMeta(r.metadata_json), placed.get(r.session_key ?? '')) === writer).map((r) => r.node_id)
      if (prior.length === 0) return ownSupersedes
      return [...(ownSupersedes ?? []), ...prior]
    }
    // D420: under a writer stamp that is not exact (one subagent live and
    // the session's own agent silent, `provisional`; several live,
    // `ambiguous`) the store cannot tell whose lane a pointer supersession
    // acts in. It is neither applied nor dropped: every target named, and a
    // bookmark's retirement of its lane's earlier one (D241), is held on the
    // new entry as pending, and the call's echo applies it for the writer it
    // names (writer-heal.ts). `concurrent` stamps the session's own agent and
    // applies at once, as before.
    const heldStamp = runKind === null && !isAuto
      && (meta?.['_writer_src'] === 'provisional' || meta?.['_writer_src'] === 'ambiguous')
    const result = this.db.transaction((): InsertResult => {
      let pending: { targets: string[]; bookmarks: string[]; misses: SupersedeMiss[] } | null = null
      if (heldStamp) {
        pending = this.heldSupersessions(pointerSupersedes, isBookmark ? meta : null)
        if (pending.targets.length > 0) meta = { ...meta, _supersedes_pending: pending.targets }
        if (pending.bookmarks.length > 0) meta = { ...meta, _bookmark_retire_pending: pending.bookmarks }
      }
      // D169: only a lane's own writer retires that lane's pointers. A
      // supersedes target another writer owns is left untouched; the new
      // entry carries the pointer instead, as a reference in its refs,
      // which the owning lane sees as "referenced by" at its next read.
      const split = heldStamp
        ? { own: undefined, foreign: [] as string[], across: [] as string[] }
        : this.splitSupersedes(pointerSupersedes, writerLaneOf, isUnknownWriter(meta))
      ownSupersedes = split.own
      // What a held insert reports in place of a supersession performed.
      const heldOut = (landed: boolean, survivor?: string): Partial<InsertResult> => {
        if (!pending) return {}
        const held = [...pending.targets, ...pending.bookmarks]
        if (landed) {
          return {
            ...(pointerSupersedes && pointerSupersedes.length > 0 ? { superseded: [] } : {}),
            ...(pending.misses.length > 0 ? { supersedeMisses: pending.misses } : {}),
            ...(held.length > 0 ? { pending: { targets: pending.targets, bookmarks: pending.bookmarks } } : {}),
          }
        }
        const misses = [...pending.misses, ...pending.targets.map((nodeId) => ({ nodeId, reason: nodeId === survivor ? 'self' as const : 'not_exact' as const }))]
        return { ...(pointerSupersedes && pointerSupersedes.length > 0 ? { superseded: [] } : {}), ...(misses.length > 0 ? { supersedeMisses: misses } : {}) }
      }
      // D378: what an unplaced writer retires across the pre-stamp boundary
      // is listed on the new entry; a dedup hit lands no entry to list it,
      // so it retires nothing across and says so as for another writer's.
      const missed = [...split.foreign, ...split.across]
      // D329: the store numbers a checkpoint when it lands, inside this
      // immediate transaction, so two legs that started from one
      // checkpoint take the next two numbers and never the same one.
      let checkpoint: InsertResult['checkpoint']
      if (runKind === CHECKPOINT_KIND && meta) {
        const run = String(meta['run'])
        const key = String(meta['key'])
        // D299, D321: a checkpoint past the cap is refused on its writer's
        // first write under the key, nothing landing, the refusal recorded
        // on the writer's registration; the second is accepted and marked.
        // Inside this transaction, so the record and the verdict are one.
        const size = charactersOf(content)
        let overCap: { size: number; cap: number; second: boolean } | null = null
        let writerExact = true
        if (size > CHECKPOINT_CAP_CHARS) {
          const verdict = this.capVerdict(meta, run, key, size, createdAt)
          if ('refusal' in verdict) {
            return { nodeId: '', path: [], depth: 0, deduplicated: false, driftDetected: false, staleNodes: [], refused: verdict.refusal }
          }
          overCap = verdict.overCap
          writerExact = verdict.exact
        }
        if (meta[SUPERSEDES_SRC_KEY] === undefined) {
          // D331, read with its sib clause: a checkpoint that names
          // nothing supersedes the leg's own newest checkpoint under the
          // key, else what the leg started from, read from its
          // registration and marked as the store's; with no leg behind it,
          // nothing is stamped. While the store cannot tell which live
          // subagent wrote it (ambiguous) or reads the session's own agent
          // beside a live one (concurrent), the stamp waits for the call's
          // echo (writer-heal.ts).
          const leg = this.writingLegOf(meta)
          if (leg) {
            meta = { ...meta, [SUPERSEDES_KEY]: storeSupersedesFor(this.db, this.treeId, leg, run, key), [SUPERSEDES_SRC_KEY]: SUPERSEDES_BY_STORE }
            runSupersedes = idsIn(meta[SUPERSEDES_KEY])
          } else if (meta['_writer_src'] === 'ambiguous' || meta['_writer_src'] === 'concurrent') {
            meta = { ...meta, [SUPERSEDES_SRC_KEY]: SUPERSEDES_PENDING }
          }
        }
        const number = nextCheckpointNumber(this.db, this.treeId, run, key)
        meta = { ...meta, [CHECKPOINT_NUMBER_KEY]: number, ...(overCap ? { [OVER_CAP_KEY]: overCap } : {}) }
        checkpoint = {
          run, key, number, supersedes: runSupersedes ?? [], supersedesSrc: (meta[SUPERSEDES_SRC_KEY] as string | undefined) ?? null,
          ...(overCap ? { overCap, writerExact } : {}),
        }
      }
      const runOut: Partial<InsertResult> = {
        ...(checkpoint ? { checkpoint } : {}),
        ...(runSupersedes && runSupersedes.length > 0 ? { superseded: runSupersedes } : {}),
      }
      if (split.foreign.length > 0) {
        // `_supersedes_referenced` remembers which refs were supersessions
        // the writer's lane could not perform, so an echo heal that moves
        // the row into the targets' lane can perform them (D240).
        meta = { ...meta, refs: [...new Set([...refIdsOf(meta), ...split.foreign])], _supersedes_referenced: split.foreign }
      }
      if (split.across.length > 0) meta = { ...meta, [SUPERSEDES_ACROSS_KEY]: split.across }
      // D415: a turn's opening prompt is never folded into an earlier turn's.
      if (isAuto && meta?.['kind'] !== TURN_PROMPT_KIND) {
        const sessionKey = anchorKeyOf(meta)
        const anchor = this.autoFoldTarget(this.treeId, sessionKey, fp, meta, createdAt)
        if (anchor) {
          // The window slides only for its own anchor's row: a re-delivered
          // call found by its id leaves the lane's anchor where it is.
          if (anchor.viaAnchor) this.persistence.slideAnchor(this.treeId, sessionKey, fp, createdAt)
          const sup = this.applySupersedes(ownSupersedes, anchor.nodeId)
          return { nodeId: anchor.nodeId, path: [anchor.nodeId], depth: 0, deduplicated: true, driftDetected: false, staleNodes: [], ...withForeign(sup, missed, false), ...this.unrecordedRefs(meta, anchor.nodeId) }
        }
      }

      // D375: a recovery row's claim is its identity; a re-drained claim
      // returns the row it already wrote, never a second.
      const claimed = this.recoveryHolder(this.treeId, meta)
      if (claimed !== undefined) {
        return { nodeId: claimed, path: [claimed], depth: 0, deduplicated: true, driftDetected: false, staleNodes: [] }
      }

      const nodeId = randomUUID().replace(/-/g, '')
      const node: PersistedNode = {
        nodeId,
        treeId: this.treeId,
        parentId: null,
        depth: 0,
        isLeaf: true,
        content,
        summary: '',
        createdAt,
        updatedAt: now,
        summaryStale: false,
        readOnly: opts?.readOnly ?? false,
        decayExempt: opts?.decayExempt ?? false,
        decayRate: opts?.decayRate,
        utilityScore: 0.5,
        sourceLabel: source,
        metadata: meta,
      }
      // Owner ruling 16: a note whose writer is only a guess holds no slot
      // (its class is outside the curated index), so nothing is folded
      // into it. D802: a note folds only into a row of its own lane whose
      // writer is known (noteFoldOf); a subagent's note never into another
      // lane's, nor another lane's into it.
      const cls = dedupClassOf(source, meta)
      let fold = cls === GUESSED_CURATED_CLASS || cls === SUBAGENT_CURATED_CLASS || cls === 'curated' ? this.noteFoldOf(this.treeId, fp, meta, cls) : {}
      // D930: a provisional note whose bytes differ from its lane's row and
      // pass CHECKPOINT_CAP_CHARS is not folded: the memory would have to
      // keep its bytes whole while the echo may still move it, so it lands
      // as its own row (a guess's class, outside the slot), healed by its
      // echo; no bytes are lost and the memory stays bounded.
      if (cls === GUESSED_CURATED_CLASS && fold.into !== undefined && charactersOf(content) > CHECKPOINT_CAP_CHARS) {
        const held = this.db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(fold.into) as { content: string | Buffer | null } | undefined
        if (held === undefined || decodeContent(held.content) !== content) fold = {}
      }
      const guessedHolder = fold.into
      const inserted = guessedHolder === undefined && this.persistence.insertNode(this.treeId, node)
      if (!inserted) {
        // Curated twin: the index refused the row, so the survivor is the
        // one row holding this (tree_id, fingerprint) slot. A dedup hit
        // must not silently discard incoming resume-pointer tags —
        // re-recording a fact with next_session/active is how an agent
        // re-arms an old note as a pointer. (The auto hit deliberately
        // does NOT merge pointer flags — bound asymmetry, amendment 7.)
        // D391: a worker's slot is its session's; every other curated
        // row's is the tree's.
        const survivor = guessedHolder ?? (dedupClassOf(source, meta) === WORKER_CURATED_CLASS
          ? this.persistence.workerHolder(this.treeId, sessionOf(meta), fp)
          : this.persistence.curatedHolder(this.treeId, fp))
        if (survivor === undefined) {
          // Structurally unreachable inside this transaction: the refusal
          // proves the survivor exists. Refuse loudly over dropping data.
          // The WHOLE key, plus the node it was computed for: since §11b
          // the fingerprint is a 32-char digest, so the old
          // `fp.slice(0, 32)…` printed the entire hash and appended an
          // ellipsis promising more (review finding 9). A truncated key
          // is also unqueryable, which is the one thing anyone reading
          // this message wants to do with it.
          throw new Error(
            `Curated dedup refused insert but no survivor row found (fingerprint ${fp}, node ${nodeId})`,
          )
        }
        // D391: the survivor's writer and lane, as every reader reads a
        // lane (D379), and the caller's; the pointer tags are armed only
        // when the two are one lane, never on another lane's row.
        const held = this.survivorOf(survivor, writerLaneOf())
        // D802 (fold-memory.ts): a fold an echo may still prove wrong is
        // remembered on the survivor with what it armed there.
        const srow = isCuratedNoteClass(cls) ? this.db.prepare('SELECT metadata_json, created_at FROM nodes WHERE node_id = ?').get(survivor) as { metadata_json: string | null; created_at: number } | undefined : undefined
        const survivorMeta = parseMeta(srow?.metadata_json ?? null)
        // A survivor older than the echo window will never be healed (its
        // echo would be outside it): only its incoming guess can be.
        const survivorHealable = srow !== undefined && Math.abs(createdAt - srow.created_at) <= ECHO_HEAL_WINDOW_SECS
        // Only a fold into the caller's own lane as read: another lane's row
        // is never modified (D169, D391), so a fold across checkouts is not
        // remembered on it.
        const remember = held.sameLane && srow !== undefined && meta !== null && foldIsUnsettled(survivorHealable ? survivorMeta : null, meta)
        // D802: the survivor's tags before this fold arms any, and what
        // the call asked for whole (its bytes, its row options), so a
        // settlement that lands it elsewhere lands what was asked.
        const before = {
          next_session: survivorMeta?.['next_session'] === true, status: typeof survivorMeta?.['status'] === 'string' ? survivorMeta['status'] as string : null,
          ...(typeof survivorMeta?.['superseded_by'] === 'string' ? { superseded_by: survivorMeta['superseded_by'] as string } : {}),
        }
        if (held.sameLane) this.mergePointerFlags(survivor, meta)
        const asked = tagsAsked(meta)
        const options = { ...(opts?.decayExempt === true ? { decay_exempt: true as const } : {}), ...(opts?.readOnly === true ? { read_only: true as const } : {}), ...(opts?.decayRate !== undefined ? { decay_rate: opts.decayRate } : {}) }
        if (remember) {
          // D930: differing bytes are kept only up to CHECKPOINT_CAP_CHARS
          // (a provisional note past it never folds, above; a `self` or
          // `unregistered` one must, the slot holding its text): past it
          // none are kept, the entry saying so, and a correction lands the
          // survivor's bytes, its mark saying they are the survivor's.
          let kept: { content: string } | { bytes_not_kept: true } = { content }
          if (charactersOf(content) > CHECKPOINT_CAP_CHARS) {
            const held = this.db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(survivor) as { content: string | Buffer | null } | undefined
            if (held === undefined || decodeContent(held.content) !== content) kept = { bytes_not_kept: true }
          }
          this.persistence.rememberFold(survivor, {
            at: createdAt, source: source ?? null, meta: meta!, ...kept, ...(opts?.callId !== undefined ? { call_id: opts.callId } : {}),
            ...(Object.keys(asked).length > 0 ? { asked } : {}), ...(Object.keys(options).length > 0 ? { options } : {}),
          }, before)
        } else if (held.sameLane && srow !== undefined) this.persistence.rememberLaneAsk(survivor, asked)
        const flags = held.sameLane ? {} : this.unarmedFlags(meta)
        const sup = heldStamp ? {} : this.applySupersedes(withPriorBookmarks(survivor), survivor)
        return {
          nodeId: survivor, path: [survivor], depth: 0, deduplicated: true, driftDetected: false, staleNodes: [], ...withForeign(sup, missed, false), ...heldOut(false, survivor),
          ...this.unrecordedRefs(meta, survivor), survivor: held, ...flags,
        }
      }
      if (isAuto) this.persistence.upsertAnchor(this.treeId, anchorKeyOf(meta), fp, nodeId, createdAt)

      // D320, D326: the leg's first write under a key of its run settles
      // its registration as the leg's own, here only when the writer is
      // known exactly (a leg named through the library, or a worker's own
      // session, both stamped `declared`); a writer the registry read
      // provisionally, concurrently or ambiguously settles at its echo.
      if (meta && meta['_writer_src'] === 'declared' && typeof meta['key'] === 'string' && meta['key'].trim() !== '' && typeof meta['run'] === 'string') {
        const leg = this.writingLegOf(meta)
        if (leg && settleLegKey(this.db, leg, meta['run'], meta['key'], nodeId) && leg.run === null) {
          // D302: the settle named the leg's run; it opens as at a registration.
          const settled = legOf(this.db, leg)
          if (settled) this.openRunOnRegistrationSync(settled)
        }
      }
      // D303, D342: a worker whose ticket the door could not read whole
      // ends with no valid instructions once its one row lands, whichever
      // door it wrote through; the door's own rows in its lane are not it.
      // The prompt a `claude -p` child's UserPromptSubmit hook captured is
      // the door's message handed to it, not a row it wrote (D295).
      // A row that came through the insert tool (`_door` `tools`, stamped by
      // the server, never a caller's) is the worker's own write whatever its
      // kind or label says: only the door writes its rows through the library.
      const throughTools = meta?.[DOOR_KEY] === 'tools'
      const handedPrompt = !throughTools && meta?.['source'] === 'auto-capture' && meta['role'] === 'user'
      // Nor is what Claude Code wrote by itself in the worker's lane, its
      // summary at a compaction (D1912).
      const doorRow = !throughTools && (DOOR_ROW_KINDS.has(String(meta?.['kind'] ?? '')) || meta?.['kind'] === COMPACTION_SUMMARY_KIND)
      if (meta && typeof meta['_writer_agent_id'] === 'string' && !doorRow && !handedPrompt) {
        const leg = this.writingLegOf(meta)
        // D403: a leg taken for a phantom while it ran is set right by its
        // own row as by its door's word: the row proves it ran.
        if (leg && leg.kind === 'worker' && leg.ticketAbsent.length > 0 && (isLiveLeg(leg) || (leg.ended === 'phantom' && leg.stoppedAt === null))) {
          retireLeg(this.db, leg, 'invalid', createdAt)
        }
      }
      const sup = heldStamp ? {} : this.applySupersedes(withPriorBookmarks(nodeId), nodeId)
      const across = split.across.length > 0 ? this.retireAcross(split.across, nodeId, meta) : []
      return {
        nodeId, path: [nodeId], depth: 0, deduplicated: false, driftDetected: false, staleNodes: [], ...withForeign(sup, split.foreign, true), ...heldOut(true), ...runOut,
        ...(across.length > 0 ? { retiredAcross: across } : {}),
      }
    })

    // The amortized sweep stays OUTSIDE the insert transaction: it runs
    // its own transactions, writes archive files, and may VACUUM — none
    // of which can nest. Dedup hits don't advance the counter (unchanged).
    if (!result.deduplicated && !result.refused) {
      this.insertsSinceSweep++
      if (this.insertsSinceSweep >= this.retentionInterval) {
        // The row has committed: a sweep that fails (an archive that cannot be
        // written) is logged once per distinct message, never reported as
        // the insert's failure (D955). A direct retentionSweep() still throws.
        try { this.retentionSweep() } catch (err) {
          // Once per process for each error code and archive directory, to the
          // channel a genuine warning takes (stderr, its copy in the log file).
          const code = String((err as NodeJS.ErrnoException)?.code ?? (err instanceof Error ? err.name : 'unknown'))
          const key = `${code}\0${this.archiveDir ?? ''}`
          if (!FlatStore.sweepFailuresLogged.has(key)) {
            FlatStore.sweepFailuresLogged.add(key)
            warn(`[treecontext] the retention sweep after an insert failed (${code}); the insert stands and the sweep tries again later: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
      }
    }
    // D534: a brief for a built-in type is stored with one line on its reach.
    const reach = runKind === BRIEF_KIND && !result.refused ? builtInReachLine(String(meta?.['brief_for'])) : null
    return reach !== null ? { ...result, briefNote: reach } : result
  }

  /** On a curated dedup hit in the survivor's own lane whose incoming
   *  metadata carries resume-pointer tags, arm those tags on the existing
   *  node; a hit in another lane never calls this (D391, D169: nothing
   *  outside the writer's lane is modified). Metadata-only update; the
   *  touched keys (next_session/status) never enter indexTextFor, so the
   *  contentless FTS recompute stays byte-identical (FG-2 safe). */
  private mergePointerFlags(nodeId: string, incoming: Record<string, unknown> | null): void {
    if (!incoming) return
    const wantsPointer = incoming['next_session'] === true
    const wantsActive = incoming['status'] === 'active'
    if (!wantsPointer && !wantsActive) return
    const row = this.db
      .prepare('SELECT metadata_json FROM nodes WHERE node_id = ? AND tree_id = ?')
      .get(nodeId, this.treeId) as { metadata_json: string | null } | undefined
    if (!row) return
    const meta = parseMeta(row.metadata_json) ?? {}
    if (wantsPointer) meta['next_session'] = true
    if (wantsActive) meta['status'] = 'active'
    this.db
      .prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ? AND tree_id = ?')
      .run(JSON.stringify(meta), Date.now() / 1000, nodeId, this.treeId)
  }

  /** The surviving row of a curated dedup hit, as the reply names it
   *  (D391): its writer as shown (references.ts writerOf), its lane as
   *  every reader reads it (laneOfRow, its session's placement read from
   *  the registry, D379), and the caller's lane. One lane only when both
   *  are told and equal: a writer the store could not tell apart owns no
   *  lane (AMBIGUOUS_LANE), so it shares none. */
  private survivorOf(nodeId: string, callerLane: string): NonNullable<InsertResult['survivor']> {
    const row = this.db.prepare('SELECT metadata_json, session_key FROM nodes WHERE node_id = ? AND tree_id = ?')
      .get(nodeId, this.treeId) as { metadata_json: string | null; session_key: string | null } | undefined
    const meta = parseMeta(row?.metadata_json ?? null)
    const lane = laneOfRow(meta, placementsOf(this.db, [row?.session_key]).get(row?.session_key ?? ''))
    return {
      writer: writerOf(meta), lane: laneLabelOf(lane), callerLane: laneLabelOf(callerLane),
      sameLane: lane === callerLane && lane !== AMBIGUOUS_LANE,
    }
  }

  /** The resume-pointer tags an insert carried that a dedup hit in another
   *  lane left off the survivor (D391, D169): disclosed as the references
   *  are, never armed. */
  private unarmedFlags(incoming: Record<string, unknown> | null): { flagsNotArmed?: string[] } {
    const out = [
      ...(incoming?.['next_session'] === true ? ['next_session'] : []),
      ...(incoming?.['status'] === 'active' ? ['status'] : []),
    ]
    return out.length > 0 ? { flagsNotArmed: out } : {}
  }

  /** On a dedup hit no row lands, so the incoming entry's references go
   *  nowhere. They are never merged into the survivor — that row may be
   *  another lane's, and nothing outside the writer's lane is modified
   *  (D169) — so the ones the survivor does not already carry are
   *  disclosed instead. */
  private unrecordedRefs(incoming: Record<string, unknown> | null, survivor: string): { refsNotRecorded?: string[] } {
    const wanted = refIdsOf(incoming)
    if (wanted.length === 0) return {}
    const row = this.db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(survivor) as { metadata_json: string | null } | undefined
    const held = new Set(refIdsOf(parseMeta(row?.metadata_json ?? null)))
    const missing = [...new Set(wanted)].filter((id) => !held.has(id))
    return missing.length > 0 ? { refsNotRecorded: missing } : {}
  }

  /** D420: what an insert under a stamp that is not exact holds as pending:
   *  each named target the store has (one it lacks, or a read-only one, is
   *  a miss as ever), and, for a bookmark, the session's live bookmarks in
   *  any lane (its /clear chain, D216), the one in the lane the echo names
   *  being the one its own retirement (D241) reaches then. */
  private heldSupersessions(ids: string[] | undefined, bookmarkMeta: Record<string, unknown> | null): { targets: string[]; bookmarks: string[]; misses: SupersedeMiss[] } {
    const targets: string[] = []
    const misses: SupersedeMiss[] = []
    const sel = this.db.prepare('SELECT read_only FROM nodes WHERE node_id = ? AND tree_id = ?')
    for (const id of new Set(ids ?? [])) {
      const row = sel.get(id, this.treeId) as { read_only: number } | undefined
      if (!row) misses.push({ nodeId: id, reason: 'not_found' })
      else if (row.read_only) misses.push({ nodeId: id, reason: 'read_only' })
      else targets.push(id)
    }
    let bookmarks: string[] = []
    if (bookmarkMeta) {
      const chain = sessionChainOf(this.db, bookmarkMeta)
      if (chain.length > 0) {
        bookmarks = (this.db.prepare(
          `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key IN (${chain.map(() => '?').join(',')})
             AND json_extract(metadata_json, '$.kind') = '${BOOKMARK_KIND}'
             AND json_extract(metadata_json, '$.next_session') = 1 ORDER BY created_at, rowid`,
        ).all(this.treeId, ...chain) as Array<{ node_id: string }>).map((r) => r.node_id).filter((id) => !targets.includes(id))
      }
    }
    return { targets, bookmarks, misses }
  }

  /** Partition supersedes targets by lane (D169): `own` are this writer's
   *  (or unknown here — applySupersedes reports those as misses), `foreign`
   *  are rows of this tree another writer owns, and `across` the pre-stamp
   *  chapters an unplaced writer retires (D378, isPreStampChapter). */
  private splitSupersedes(ids: string[] | undefined, writerLaneOf: () => string, stampedUnknown: boolean): { own: string[] | undefined; foreign: string[]; across: string[] } {
    if (!ids || ids.length === 0) return { own: ids, foreign: [], across: [] }
    const writer = writerLaneOf()
    const sel = this.db.prepare('SELECT metadata_json, session_key, read_only FROM nodes WHERE node_id = ? AND tree_id = ?')
    const own: string[] = []
    const foreign: string[] = []
    const across: string[] = []
    // D378: the door is the undetermined writers' alone, and open only
    // while the registry holds no session placed in the main checkout.
    // Read once per insert, at the write. Only a row the store stamped
    // `unregistered` opens it (the record says so of its writer): an
    // unstamped row D379 reads as writer unknown, its session held but
    // placed nowhere, retires none across, its targets references.
    const doorOpen = writer === UNKNOWN_LANE && stampedUnknown && !hasMainCheckoutSession(this.db)
    const targets = [...new Set(ids)].map((id) => ({
      id, row: sel.get(id, this.treeId) as { metadata_json: string | null; session_key: string | null; read_only: number } | undefined,
    }))
    // D379: each target's lane as every reader reads it, the placement of
    // their sessions read once.
    const placed = placementsOf(this.db, targets.map((t) => t.row?.session_key))
    for (const { id, row } of targets) {
      // A writer the store could not tell apart (AMBIGUOUS_LANE) owns no
      // lane, its own earlier rows included: every target it names is
      // another's, recorded as a reference.
      const meta = row ? parseMeta(row.metadata_json) : null
      // The door widens who may retire, never what can be: a read-only
      // pre-stamp chapter goes to the ordinary retirement, which refuses
      // it as `read_only` and leaves it live with nothing recorded across.
      if (row && doorOpen && this.isPreStampChapter(meta, row.session_key)) (row.read_only ? own : across).push(id)
      else if (row && (writer === AMBIGUOUS_LANE || laneOfRow(meta, placed.get(row.session_key ?? '')) !== writer)) foreign.push(id)
      else own.push(id)
    }
    return { own, foreign, across }
  }

  /** A row's lane as every reader reads it (D379, references.ts
   *  laneOfRow): its session's placement read from the registry only when
   *  the placement can decide it, a row of the session's own agent's or
   *  one whose stamp would give it to main. */
  private laneOf(meta: Record<string, unknown> | null): string {
    const stamped = laneWriterOf(meta)
    if (!isSessionOwnRow(meta) && stamped !== MAIN_LANE) return stamped
    const session = sessionOf(meta)
    // No session: one the registry never held (undefined), as the
    // never-held cut reads a row with no session key.
    return laneOfRow(meta, session === NO_SESSION ? undefined : placementsOf(this.db, [session]).get(session))
  }

  /** A pre-stamp chapter (D378): a live chapter summary, never a bookmark,
   *  of the main lane naming no writer, carrying none of `_writer`,
   *  `_writer_src` or `agent_type`, never an imported entry, whose session
   *  the registry never held. The row's own facts and the registry's, read
   *  at the write. */
  private isPreStampChapter(meta: Record<string, unknown> | null, sessionKey: string | null): boolean {
    if (!meta) return false
    if (meta['next_session'] !== true && meta['status'] !== 'active') return false
    if (meta['kind'] === BOOKMARK_KIND) return false
    if (meta['_writer'] !== undefined || meta['_writer_src'] !== undefined || meta['agent_type'] !== undefined) return false
    const session = sessionKey ?? sessionOf(meta)
    if (meta['_handoff_file'] !== undefined || session.startsWith(HANDOFF_LANE_PREFIX)) return false
    return !registryHeldSession(this.db, session)
  }

  /** Retire the pre-stamp chapters an unplaced writer named (D378), each
   *  through the ordinary retirement and recorded on it under
   *  `_retired_across`: who as the store stamped the retiring row ("writer
   *  unknown", `unregistered`, its session when it carries one, never a
   *  role it claims), what, when and how. */
  private retireAcross(ids: string[], supersededBy: string, retiring: Record<string, unknown> | null): string[] {
    const session = sessionOf(retiring)
    const sel = this.db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ? AND tree_id = ?')
    const upd = this.db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ? AND tree_id = ?')
    const now = Date.now() / 1000
    const done: string[] = []
    for (const id of ids) {
      const row = sel.get(id, this.treeId) as { metadata_json: string | null } | undefined
      if (!row) continue
      const meta = retireMeta(parseMeta(row.metadata_json) ?? {}, supersededBy, now)
      meta[RETIRED_ACROSS_KEY] = {
        by: supersededBy, writer: UNKNOWN_WRITER_LABEL, writer_src: UNREGISTERED_SRC,
        ...(session !== NO_SESSION ? { session } : {}), at: now, how: PRE_STAMP_HOW,
      }
      upd.run(JSON.stringify(meta), now, id, this.treeId)
      done.push(id)
    }
    return done
  }

  /** Clear resume-pointer flags on superseded nodes (metadata-only update). */
  private applySupersedes(
    ids: string[] | undefined,
    supersededBy: string,
  ): { superseded?: string[]; supersedeMisses?: SupersedeMiss[] } {
    if (!ids || ids.length === 0) return {}
    const superseded: string[] = []
    const misses: SupersedeMiss[] = []
    const now = Date.now() / 1000
    const sel = this.db.prepare('SELECT metadata_json, read_only FROM nodes WHERE node_id = ? AND tree_id = ?')
    const upd = this.db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ? AND tree_id = ?')
    for (const id of new Set(ids)) {
      if (id === supersededBy) { misses.push({ nodeId: id, reason: 'self' }); continue }
      const row = sel.get(id, this.treeId) as { metadata_json: string | null; read_only: number } | undefined
      if (!row) { misses.push({ nodeId: id, reason: 'not_found' }); continue }
      if (row.read_only) { misses.push({ nodeId: id, reason: 'read_only' }); continue }
      // retireMeta keeps what the pointer was — its flags and any earlier
      // retirement — so a writer's echo heal can put it back exactly if
      // this retirement was made under a wrong stamp (D240).
      const meta = retireMeta(parseMeta(row.metadata_json) ?? {}, supersededBy, now)
      upd.run(JSON.stringify(meta), now, id, this.treeId)
      superseded.push(id)
    }
    const out: { superseded?: string[]; supersedeMisses?: typeof misses } = { superseded }
    if (misses.length > 0) out.supersedeMisses = misses
    return out
  }

  /** Lazily-created fts5vocab('row') mirror of nodes_fts, for per-term
   *  document-frequency lookups. null = creation failed (e.g. read-only
   *  connection) — pruning is skipped for the store's lifetime. */
  private vocabReady: boolean | null = null

  private lookupDf(termLower: string): number {
    if (this.vocabReady === null) {
      try {
        this.db.exec(
          "CREATE VIRTUAL TABLE IF NOT EXISTS temp.nodes_fts_vocab USING fts5vocab(main, 'nodes_fts', 'row')",
        )
        this.vocabReady = true
      } catch {
        this.vocabReady = false
      }
    }
    if (!this.vocabReady) return 0
    const row = this.db
      .prepare('SELECT doc FROM temp.nodes_fts_vocab WHERE term = ?')
      .get(termLower) as { doc: number } | undefined
    return row ? Number(row.doc) : 0
  }

  /** Drop near-zero-IDF tokens (df > DF_PRUNE_FRACTION of the corpus) when
   *  at least one discriminative token remains. Ranking is untouched in
   *  practice — a dropped term's IDF contribution was ~0 — but the FTS
   *  scan no longer visits every row containing "the". Falls back to the
   *  full token list when everything is high-DF (a query of only common
   *  words must still match, just slowly). */
  private pruneHighDfTokens(tokens: string[]): string[] {
    if (tokens.length < 2) return tokens
    const unique = [...new Set(tokens)]
    if (unique.length < 2) return unique
    const totalRow = this.db.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }
    const total = Number(totalRow.c)
    if (total < DF_PRUNE_MIN_DOCS) return unique
    const cutoff = total * DF_PRUNE_FRACTION
    // Terms are stored post-tokenization (unicode61 case-folded); lowercase
    // approximates that (a diacritic-form miss reads as df 0).
    const dfs = new Map(unique.map((t) => [t, this.lookupDf(t.toLowerCase())]))
    const kept = unique.filter((t) => dfs.get(t)! <= cutoff)
    // Fall back to the full token list when pruning would change WHAT
    // matches, not just how fast: everything high-DF (kept is empty, so
    // every() is vacuously true), or every survivor absent from the
    // corpus (df 0 matches nothing — returning empty where the stopwords
    // used to match would be a recall regression).
    if (kept.every((t) => dfs.get(t) === 0)) return unique
    return kept
  }

  // ── Query (FTS5 bm25, scoped to this namespace) ─────────────────────
  async query(text: string, opts?: QueryOptions): Promise<QueryResult[]> {
    this.ensureOpen()
    const topK = opts?.topK ?? 5
    const sortBy = opts?.sortBy ?? 'relevance'
    const phrase = buildFtsMatch(this.pruneHighDfTokens(ftsTokens(text)))
    // D268: the filter's flat scalar keys become WHERE predicates (the
    // candidates are narrowed before the cut); the residue, keys the query
    // cannot carry, still sifts the pool below with matchesMeta.
    const metaSql = opts?.metadataFilter ? metadataFilterSql(opts.metadataFilter, 'n.metadata_json') : undefined
    const metaFilter = metaSql?.residue
    const excludeNs = opts?.excludeNamespaces && opts.excludeNamespaces.length > 0
      ? new Set(opts.excludeNamespaces)
      : undefined
    const mediaFilter = opts?.mediaFilter
    // Recency fusion and adaptive counting both operate on a candidate
    // pool wider than topK; they only apply to lexical relevance ordering
    // (an explicit chronological sort already IS a recency decision).
    const recencyWeight = phrase && sortBy === 'relevance' ? (opts?.recencyWeight ?? 0) : 0
    const adaptive = !!(phrase && sortBy === 'relevance' && opts?.adaptive)
    const adaptiveMax = Math.max(1, opts?.adaptiveMax ?? topK * 3)
    let poolLimit = metaFilter || excludeNs || mediaFilter ? Math.max(topK * 5, 200) : topK
    if (recencyWeight > 0 || adaptive) {
      poolLimit = Math.max(poolLimit, topK * 4, adaptiveMax * 2, 50)
    } else if (phrase && sortBy === 'relevance') {
      // D275: the chapter-over-bookmark placement reads a candidate list
      // wider than the page, so a chapter a few ranks behind a bookmark
      // lands on the page: max(4 × top_k, 50), fusion's pool without its
      // adaptiveMax term (adaptive is off on this branch).
      poolLimit = Math.max(poolLimit, topK * 4, 50)
    }
    // FG-8: validated (0-10 per weight) before the vector ever reaches
    // bm25() — roleWeightVector throws synchronously on an out-of-range
    // weight, well before any SQL runs.
    const weights = roleWeightVector(opts?.roleWeights)

    // D1615: THE FENCE, ANDed at the top of the WHERE outside every OR of
    // the scope below, under every scope ("all" and `run` included): no
    // row of a fenced kind unless the filter names that kind. The windows
    // and the anchor take the same predicate, never null (attack F3).
    const opened = fenceOpenedBy(opts?.metadataFilter)
    const where: string[] = ['n.tree_id = ?', clientFenceSql('n.metadata_json', opened)]
    const params: unknown[] = [this.treeId]
    let fromClause = 'FROM nodes n'
    let scoreExpr = '0.0 AS score'
    // Params that bind to placeholders in the SELECT list (scoreExpr) — these
    // must precede `params` (WHERE/LIMIT) in the final bind list because they
    // appear earlier in the compiled SQL text.
    const selectParams: unknown[] = []
    if (phrase) {
      fromClause = 'FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid'
      where.unshift('nodes_fts MATCH ?')
      params.unshift(phrase)
      // FG-3: always all four weights, via the one shared helper — never a
      // bare `bm25(nodes_fts)` that would silently 1.0-default every column.
      // Raw weighted bm25, nothing else: the bookmark's score factor is
      // retired (D275); a chapter outranks a bookmark by placement after
      // the candidates are chosen, below, so the ordering that chooses the
      // candidates limits a bookmark by nothing but its own words (D166).
      scoreExpr = 'bm25(nodes_fts, ?, ?, ?, ?) AS score'
      selectParams.push(...weights)
    }
    // The lane's one-hop reach is read once per search: the hits and every
    // window share it.
    const reach = opts?.lane !== undefined ? this.laneReach(opts.lane) : undefined
    const laneIds = reach?.ids
    const scope = this.scopeSql(opts, 'n.', laneIds)
    if (scope) { where.push(scope.sql); params.push(...scope.params) }
    if (opts?.timeRange?.after !== undefined) { where.push('n.created_at >= ?'); params.push(opts.timeRange.after) }
    if (opts?.timeRange?.before !== undefined) { where.push('n.created_at <= ?'); params.push(opts.timeRange.before) }
    if (metaSql && metaSql.where.length > 0) { where.push(...metaSql.where); params.push(...metaSql.params) }

    let orderBy: string
    if (sortBy === 'chronological') orderBy = captureOrder('ASC', 'n.')
    else if (sortBy === 'reverse_chronological') orderBy = captureOrder('DESC', 'n.')
    else orderBy = phrase ? 'score ASC' : captureOrder('DESC', 'n.') // bm25: more-negative = better

    // Rank-then-fetch: the ranked pool query is SLIM — no content column —
    // so SQLite's sorter records stay small and no blob is materialized
    // (or zstd-decoded) for a row that never makes the final cut. Content
    // and summary are fetched below, for exactly the returned hits.
    const slimSelect = `SELECT n.rowid AS rowid, n.node_id, n.created_at, n.metadata_json, n.session_key, n.index_len, n.preview_len, n.source_label, ${scoreExpr} `
    const sql = `${slimSelect}${fromClause} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ?`
    type SlimRow = {
      rowid: number
      node_id: string
      created_at: number
      metadata_json: string | null
      session_key: string | null
      index_len: number | null
      preview_len: number | null
      source_label: string | null
      score: number
    }
    const rows = this.db.prepare(sql).all(...selectParams, ...params, poolLimit) as unknown as SlimRow[]

    interface SlimHit {
      rowid: number
      nodeId: string
      createdAt: number
      metadata: Record<string, unknown> | null
      sessionKey: string | null
      sourceLabel: string | null
      similarity: number
    }
    /** The candidates the filters admit, in their order. */
    const sift = (from: SlimRow[]): SlimHit[] => {
      const out: SlimHit[] = []
      for (const r of from) {
        // Columns are authoritative where present (G5): boundaries serve
        // under their metadata names sourced from the lift, so display
        // cuts and metadata_filter read the engine's truth.
        const meta = applyLiftedBoundaries(parseMeta(r.metadata_json), r.index_len, r.preview_len)
        if (metaFilter && !this.matchesMeta(meta, metaFilter)) continue
        if (excludeNs) {
          const ns = meta?.['_namespace']
          if (typeof ns === 'string' && excludeNs.has(ns)) continue
        }
        if (mediaFilter && !this.matchesMediaFilter(meta, mediaFilter)) continue
        out.push({
          rowid: r.rowid,
          nodeId: r.node_id,
          createdAt: r.created_at,
          metadata: meta,
          sessionKey: r.session_key,
          sourceLabel: r.source_label,
          similarity: phrase ? -r.score : 0,
        })
      }
      return out
    }
    const out = sift(rows)

    // D374, D1776: the pointer the seat goes to: the first, in the seat's
    // order (the session's own chain, then the lane, each newest first), that
    // the search matches under the same filters and scope. A pointer the
    // candidate pool holds is matched; one it does not hold may still match
    // past it (common words discounted in a large store, or many better
    // rows), so where the pool is full the pointers the seat prefers to the
    // one it found there are matched by a query of their own, over those
    // rows alone. The seated row keeps its own score.
    // A page of one place keeps its best hit (the seat's own rule): nothing
    // is read where neither page could take a seat.
    const seatK = adaptive ? adaptiveMax : topK
    let seat: SlimHit | null = null
    if (reach && phrase && sortBy === 'relevance' && opts?.chapterPlacement !== false && seatK >= SEAT_MIN_PLACES) {
      const order = this.seatOrder(reach.ownPointers, opts?.laneSession)
      const inPool = new Map(out.map((h) => [h.nodeId, h]))
      const at = order.findIndex((id) => inPool.has(id))
      const preferred = at < 0 ? order : order.slice(0, at)
      if (at >= 0) seat = inPool.get(order[at]!)!
      if (preferred.length > 0 && rows.length >= poolLimit) {
        const past = new Map(sift(this.db.prepare(
          `${slimSelect}${fromClause} WHERE ${where.join(' AND ')} AND n.node_id IN (${preferred.map(() => '?').join(',')}) ORDER BY n.created_at DESC, n.rowid DESC LIMIT ?`,
        ).all(...selectParams, ...params, ...preferred, preferred.length) as unknown as SlimRow[]).map((h) => [h.nodeId, h]))
        const first = preferred.find((id) => past.has(id))
        if (first !== undefined) seat = past.get(first)!
      }
    }

    let hits = out
    if (recencyWeight > 0) {
      // Reciprocal rank fusion of the lexical order with the same
      // candidates ranked by capture time. Rank-space on purpose: BM25
      // scores are unbounded and corpus-dependent, so a multiplicative
      // decay's tradeoff slope varies per query (measured: it banished
      // the strongest lexical hit to #44 where fusion kept it at #4) —
      // rank fusion pays one uniform price everywhere.
      const K = 60
      // Competition ranking: entries with EQUAL scores share a rank, so
      // recency decides exactly the case the spec names — equal lexical
      // strength. Insertion-order ranks would freeze ties forever.
      const lexRank = new Map<string, number>()
      for (let i = 0, rank = 0; i < hits.length; i++) {
        if (i > 0 && hits[i]!.similarity < hits[i - 1]!.similarity - 1e-9) rank = i
        lexRank.set(hits[i]!.nodeId, rank)
      }
      // D1889: a date no calendar holds says nothing of how new an entry is,
      // so it ranks as the oldest there is, never as the newest for ever.
      const newness = (h: { createdAt: number }): number => (onCalendar(h.createdAt) ? h.createdAt : -Number.MAX_VALUE)
      const recOrder = [...hits].sort((a, b) => newness(b) - newness(a))
      const recRank = new Map<string, number>()
      for (let i = 0, rank = 0; i < recOrder.length; i++) {
        if (i > 0 && newness(recOrder[i]!) < newness(recOrder[i - 1]!) - 1e-9) rank = i
        recRank.set(recOrder[i]!.nodeId, rank)
      }
      hits = [...hits].sort((a, b) => {
        const fa = 1 / (K + lexRank.get(a.nodeId)!) + recencyWeight / (K + recRank.get(a.nodeId)!)
        const fb = 1 / (K + lexRank.get(b.nodeId)!) + recencyWeight / (K + recRank.get(b.nodeId)!)
        return fb - fa || lexRank.get(a.nodeId)! - lexRank.get(b.nodeId)!
      })
    }

    // D275: the chapter-over-bookmark placement runs on the ordered
    // candidates, after fusion and before the cut. Adaptive counting reads
    // the score distribution of the order BEFORE placement (the lexical
    // scores, or the fused ranking's flat disclosure, exactly as before);
    // placement then changes the order the count is cut from, never the
    // count or any score. A placed chapter keeps its own similarity, so a
    // page may show a lower score above a higher one.
    if (adaptive) {
      // Break detection reads the lexical score distribution. A fused
      // ordering is rank-shaped by construction (1/(K+i) terms) and has
      // no score breaks to find — so when fusion also ran, adaptive
      // falls back to the budget and says so (flat), rather than faking
      // a cut. Whether and how to cut a fused list is still an open bench
      // question.
      const applied = recencyWeight > 0
        ? { k: Math.min(topK, hits.length), confidence: 0, flat: true }
        : computeAdaptiveCount(hits.map((r) => r.similarity), topK, adaptiveMax)
      const finalK = Math.max(1, Math.min(applied.k, adaptiveMax, hits.length))
      opts?.onAdaptive?.({ returnedK: finalK, confidence: applied.confidence, flat: applied.flat })
      hits = this.seatOwnChapter(this.placeChapters(hits, phrase, sortBy, opts?.chapterPlacement), finalK, seat)
    } else {
      hits = this.seatOwnChapter(this.placeChapters(hits, phrase, sortBy, opts?.chapterPlacement), topK, seat)
    }

    // Fetch + decode content for the RETURNED hits only.
    const results: QueryResult[] = []
    // rowid of each hit, needed by the conversation_window neighbor/anchor
    // lookups (tie-break on created_at) — not part of the public QueryResult.
    const hitInfo = new Map<string, { rowid: number; sessionKey: string | null; turnOpener: boolean }>()
    if (hits.length > 0) {
      const placeholders = hits.map(() => '?').join(',')
      const contentRows = this.db
        .prepare(`SELECT rowid, content, summary FROM nodes WHERE rowid IN (${placeholders})`)
        .all(...hits.map((h) => h.rowid)) as unknown as Array<{ rowid: number; content: unknown; summary: string }>
      const byRowid = new Map(contentRows.map((r) => [r.rowid, r]))
      for (const h of hits) {
        const row = byRowid.get(h.rowid)
        if (!row) continue // deleted between the two statements — same connection, can't happen in practice
        results.push({
          nodeId: h.nodeId,
          // AC2d (amended by D1): hits return the full decoded content —
          // except rows carrying _index_len (C4 full-fidelity tool events),
          // which return the index view plus an availability marker so a
          // single hit can't flood the caller's context. Full text via
          // treecontext_export.
          content: presentContent(...this.readView(decodeContent(row.content as string | Buffer | null), h.metadata)),
          summary: row.summary,
          similarity: h.similarity,
          depth: 0,
          isLeaf: true,
          createdAt: h.createdAt,
          metadata: roleShownOf(h.sourceLabel, h.metadata),
          ancestorChain: [],
          // D1617: a hit of a client kind says whose it is.
          ...((): { whose?: string } => { const w = clientKindLine(h.metadata?.['kind'], h.createdAt, h.metadata?.['_writer_agent_id']); return w !== null ? { whose: w } : {} })(),
        })
        hitInfo.set(h.nodeId, { rowid: h.rowid, sessionKey: h.sessionKey, turnOpener: isTurnOpener(h.sourceLabel, h.metadata) })
      }
      // D1140: a hit a subagent wrote while a /branch held its lane, before
      // the lane was taken back, says so.
      const marks = branchHeldMarksOf(this.db, results.map((r) => ({ sessionKey: hitInfo.get(r.nodeId)?.sessionKey, agentId: r.metadata?.['_writer_agent_id'], createdAt: r.createdAt })))
      results.forEach((r, i) => { if (marks[i]) r.heldByBranch = marks[i] })
    }

    // D186: every hit shows what refers to it, one hop deep, from the
    // reverse index — the newest referrer's id, writer, age and first
    // line, and the count. Never the referrer in full, never a second hop.
    const readAt = Date.now() / 1000
    for (const r of results) {
      const by = referencedBy(this.db, r.nodeId, readAt)
      if (by) r.referencedBy = by
    }

    const n = opts?.conversationWindow
    if (n !== undefined && n > 0) this.attachWindows(results, n, hitInfo, this.scopeSql(opts, '', laneIds), clientFenceSql('metadata_json', opened))
    return results
  }

  // ── conversation_window (W1-W9) ──────────────────────────────────────
  /**
   * Attach a `window` (± n same-session neighbors + W9 anchor) to each hit,
   * in place. W7: hits are pre-claimed so they never double as a neighbor;
   * neighbors/anchor are assigned in hit-rank order (`hits` is already
   * ranked) so an overlap is claimed by the higher-ranked hit only.
   */
  private attachWindows(
    hits: QueryResult[],
    n: number,
    hitInfo: Map<string, { rowid: number; sessionKey: string | null; turnOpener: boolean }>,
    scope: { sql: string; params: unknown[] } | null = null,
    fence: string = clientFenceSql('metadata_json'),
  ): void {
    if (hits.length === 0) return
    // D150: a scoped search's windows stay inside the scope — a subagent
    // shares its orchestrator's session, so an unscoped neighbor would be
    // the orchestrator's own entry riding in beside the subagent's hit.
    // D1615: the fence is ANDed whatever the scope, a scope of none ("all",
    // an unplaced caller) included: a side call is the very next neighbour
    // of the reply it followed.
    const inScope = ` AND ${fence}${scope ? ` AND ${scope.sql}` : ''}`
    const sp = scope ? scope.params : []
    const claimed = new Set(hitInfo.keys())
    // Generous pool: bounds the number of already-claimed rows that can fall
    // within the fetched range across every hit processed so far. Cheap even
    // at the max (n=10, many hits) — each lookup is an indexed point query.
    const poolLimit = n * (hits.length + 2)

    const beforeStmt = this.db.prepare(
      `SELECT node_id, content, created_at, rowid, metadata_json, index_len, preview_len, source_label FROM nodes
       WHERE tree_id = ?
         AND session_key = ?
         AND (created_at < ? OR (created_at = ? AND rowid < ?))${inScope}
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    const afterStmt = this.db.prepare(
      `SELECT node_id, content, created_at, rowid, metadata_json, index_len, preview_len, source_label FROM nodes
       WHERE tree_id = ?
         AND session_key = ?
         AND (created_at > ? OR (created_at = ? AND rowid > ?))${inScope}
       ORDER BY created_at ASC, rowid ASC LIMIT ?`,
    )
    const anchorStmt = this.db.prepare(
      `SELECT node_id, content, created_at, rowid, metadata_json, index_len, preview_len, source_label FROM nodes
       WHERE tree_id = ?
         AND session_key = ?
         AND (created_at < ? OR (created_at = ? AND rowid < ?))
         AND ${turnOpenerSql()}${inScope}
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )

    for (const hit of hits) {
      const session = resolveSessionKey(hitInfo.get(hit.nodeId)?.sessionKey, () => hit.metadata)
      if (session === NO_SESSION) {
        hit.window = { before: [], after: [], omitted: 'no-session-key' }
        continue
      }
      const hitRowid = hitInfo.get(hit.nodeId)!.rowid

      const beforeRows = beforeStmt.all(
        this.treeId, session, hit.createdAt, hit.createdAt, hitRowid, ...sp, poolLimit,
      ) as unknown as WindowRow[]
      const before: WindowEntry[] = []
      // beforeRows is nearest-first (DESC); collect unclaimed, then reverse
      // to chronological order (W3).
      for (const row of beforeRows) {
        if (before.length >= n) break
        if (claimed.has(row.node_id)) continue
        claimed.add(row.node_id)
        before.push(toWindowEntry(row, WINDOW_NEIGHBOR_MAX_CHARS, this.readView))
      }
      before.reverse()

      const afterRows = afterStmt.all(
        this.treeId, session, hit.createdAt, hit.createdAt, hitRowid, ...sp, poolLimit,
      ) as unknown as WindowRow[]
      const after: WindowEntry[] = []
      for (const row of afterRows) {
        if (after.length >= n) break
        if (claimed.has(row.node_id)) continue
        claimed.add(row.node_id)
        after.push(toWindowEntry(row, WINDOW_NEIGHBOR_MAX_CHARS, this.readView))
      }

      const window: ConversationWindow = { before, after }

      // W9: anchor rides the same switch, always computed (not a separate
      // knob). A hit that is itself a user message has no directive to
      // recover. D1662: the anchor is the nearest preceding developer turn
      // the hooks captured (developerTurnSql), never a row that only says
      // `role: user` in its metadata (a note, a tool row, an import), and
      // the hit is one by the same test. D1767: or a message another Claude
      // session sent, which opens the agent's turn as the developer's does
      // (turnOpenerSql); it is shown with its line (D1767's hit line).
      if (hitInfo.get(hit.nodeId)!.turnOpener) {
        window.anchor = null
      } else {
        const anchorRow = anchorStmt.get(this.treeId, session, hit.createdAt, hit.createdAt, hitRowid, ...sp) as
          | WindowRow
          | undefined
        if (!anchorRow) {
          window.anchor = null
        } else if (claimed.has(anchorRow.node_id)) {
          window.anchor = { ref: anchorRow.node_id }
        } else {
          claimed.add(anchorRow.node_id)
          window.anchor = toWindowEntry(anchorRow, ANCHOR_MAX_CHARS, this.readView)
        }
      }

      hit.window = window
    }
  }

  /** D275 (amends D262): on a relevance-ordered search, each matching
   *  chapter summary is placed above every matching bookmark that
   *  precedes it in the ordered candidates; a stable pass. */
  private placeChapters<T extends { metadata: Record<string, unknown> | null; sourceLabel: string | null }>(
    hits: T[],
    phrase: string | null | undefined,
    sortBy: string,
    enabled: boolean | undefined,
  ): T[] {
    if (!phrase || sortBy !== 'relevance' || enabled === false) return hits
    return placeChaptersAboveBookmarks(hits, (h) => searchCheckpointKindOf(h.metadata, h.sourceLabel))
  }

  /** D374 as D1776 amends it: a lane-scoped relevance page of two or more
   *  places gives its last place to `seat`, the newest of the lane's own
   *  live pointers (never a bookmark) the search matched, the session's own
   *  chain's first, unless the page already holds it; an older pointer on
   *  the page does not stand in for it. Never the first place: a page of
   *  one keeps its best hit. Never on a temporal listing and never past the
   *  filters (query() picks `seat` from filtered matches only, and picks
   *  none for a listing). No score or count changes: the seated entry keeps
   *  its own score and the page its length. */
  private seatOwnChapter<T extends { nodeId: string }>(ordered: T[], k: number, seat: T | null): T[] {
    const page = ordered.slice(0, k)
    if (seat === null || page.length < SEAT_MIN_PLACES || page.some((h) => h.nodeId === seat.nodeId)) return page
    return [...page.slice(0, page.length - 1), seat]
  }

  private matchesMeta(
    meta: Record<string, unknown> | null,
    filter: Record<string, unknown>,
  ): boolean {
    if (!meta) return false
    for (const [k, v] of Object.entries(filter)) {
      if (meta[k] !== v) return false
    }
    return true
  }

  /** Same semantics as TreeContext.applyMediaFilter: entries without a
   *  media reference never match; filename is a substring match, extension
   *  exact, mimePrefix a prefix. */
  private matchesMediaFilter(
    meta: Record<string, unknown> | null,
    filter: MediaFilter,
  ): boolean {
    const media = meta?.['_media'] as MediaRef | undefined
    if (!media) return false
    if (filter.filename && !media.filename?.includes(filter.filename)) return false
    if (filter.extension && media.extension !== filter.extension) return false
    if (filter.mimePrefix && !media.mimeType?.startsWith(filter.mimePrefix)) return false
    return true
  }

  // ── Delete ──────────────────────────────────────────────────────────
  delete(nodeId: string): DeleteResult {
    this.ensureOpen()
    // One transaction, so what the reply says stayed retired is what the
    // store held when the row went.
    return this.db.transaction(() => {
      const tree = (this.db.prepare('SELECT tree_id FROM nodes WHERE node_id = ?').get(nodeId) as { tree_id: number } | undefined)?.tree_id
      // No content decode, no anchor bookkeeping (G2): the curated index
      // entry vanishes with the row, and the FK cascade takes the window
      // anchors — structural, not a calling convention.
      // D1772: an id the store does not hold is said to be not found, never
      // `deleted: true`. "Holds" is the store's, not the caller's tree: the
      // narrowest reading (the builder's, marked; a delete by whole id of an
      // entry in another tree of the same file is left as it was).
      if (!this.persistence.deleteNode(nodeId)) throw new NodeNotFoundError(`Node ${nodeId} not found`)
      return { leftRetired: tree === undefined ? [] : this.stillRetiredBy(tree, nodeId) }
    })
  }

  /** D1870: the entries of a tree that `by` superseded and that are still
   *  retired, newest first; one that was made live again since (its text
   *  written again as a pointer, mergePointerFlags) is not. The id is
   *  looked for as text first, so no other row's metadata is parsed. */
  private stillRetiredBy(treeId: number, by: string): string[] {
    const rows = this.db
      .prepare('SELECT node_id, metadata_json FROM nodes WHERE tree_id = ? AND instr(metadata_json, ?) > 0 ORDER BY created_at DESC, rowid DESC')
      .all(treeId, by) as Array<{ node_id: string; metadata_json: string | null }>
    return rows.filter((r) => {
      const meta = parseMeta(r.metadata_json)
      return meta?.['superseded_by'] === by && meta['next_session'] !== true && meta['status'] !== 'active'
    }).map((r) => r.node_id)
  }

  // ── Status / resume pointers ────────────────────────────────────────
  /** Newest resume pointers returned by status() — the orientation panel is
   *  a summary, not a dump; beyond this, the count says "clean up your
   *  pointers" (supersession hygiene). */
  static readonly MAX_RESUME_POINTERS = RESUME_POINTERS_LISTED

  /** D167 (F5, D242, D372): `lane` (`main` or `worktree:<name>`) confines
   *  the resume pointers to that placed lane, the other lanes summarized
   *  in `otherLanes`; every pointer names its lane. D1846: `everyLane` lists
   *  each lane's newest pointer first, the lane with the newest one leading,
   *  then the rest newest first, and counts the lanes; with neither, the
   *  pointers of all lanes newest first. */
  status(opts?: { lane?: string; everyLane?: boolean }): TreeStatus {
    this.ensureOpen()
    // Aggregates SQL-side — status() must not decode (zstd) every row of a
    // possibly-256MiB store at every session start. totalContentChars is the
    // STORED length (compressed bytes for blob rows): a size gauge, not an
    // exact decoded char count.
    const agg = this.db
      .prepare(
        'SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) AS bytes ' +
          'FROM nodes WHERE tree_id = ?',
      )
      .get(this.treeId) as { n: number; bytes: number }
    // Only pointer-flagged rows are fetched and decoded (json_extract
    // renders JSON true as 1).
    const pointerRows = this.db
      .prepare(
        `SELECT node_id, content, created_at, metadata_json, session_key FROM nodes
         WHERE tree_id = ?
           AND (json_extract(metadata_json, '$.next_session') = 1
                OR json_extract(metadata_json, '$.status') = 'active')
           AND ${clientFenceSql('metadata_json')}
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(this.treeId) as unknown as Array<NodeRow & { content: unknown; session_key: string | null }>
    const allPointers = pointerRows.length
    // Every pointer's lane key (D379: the session's own agent's pointer in
    // a session the registry places is that checkout's; any other's is its
    // writer stamp, an unstamped row main's, an `unregistered` one the
    // undetermined writers'). The placement is read once, for every
    // pointer's session.
    const placed = placementsOf(this.db, pointerRows.map((r) => r.session_key))
    const laneKeys = new Map(pointerRows.map((r) => [r.node_id, laneOfRow(parseMeta(r.metadata_json), placed.get(r.session_key ?? ''))]))
    let otherLanes: LaneSummary[] | undefined
    if (opts?.lane !== undefined) {
      // D372: a placed lane's own pointers (`main` or `worktree:<name>`,
      // the writer a session's self is stamped with); the others are
      // summarized by lane, never listed.
      const own = laneWriterOf({ _writer: opts.lane })
      const kept = pointerRows.filter((r) => laneKeys.get(r.node_id) === own)
      otherLanes = summarizeLanes(pointerRows
        .filter((r) => laneKeys.get(r.node_id) !== own)
        .map((r) => ({ laneKey: laneKeys.get(r.node_id)!, kind: checkpointKindOf(parseMeta(r.metadata_json)), label: pointerLabel(parseMeta(r.metadata_json)), createdAt: r.created_at })))
      pointerRows.length = 0
      pointerRows.push(...kept)
    }
    let laneCount = 0
    if (opts?.everyLane === true && opts.lane === undefined) {
      // The rows are newest first, so the first of each lane is its newest
      // and the lanes come in the order of those.
      const seen = new Set<string>()
      const first: typeof pointerRows = []
      const rest: typeof pointerRows = []
      for (const r of pointerRows) {
        const lane = laneKeys.get(r.node_id)!
        ;(seen.has(lane) ? rest : first).push(r)
        seen.add(lane)
      }
      laneCount = first.length
      pointerRows.length = 0
      for (const r of [...first, ...rest]) pointerRows.push(r)
    }
    // Cap to N — an uncapped pointer list once produced a 62KB
    // status response off 40+ stale "active" pointers. resumePointerTotal
    // carries the real count so the consumer can say "showing 20 of N".
    const shown = pointerRows.slice(0, FlatStore.MAX_RESUME_POINTERS)
    // What each shown pointer superseded (D185): a retraction is the live
    // pointer, and status says which entry it took back. One pass over the
    // superseded rows, never one per pointer.
    const supersededBy = new Map<string, string[]>()
    if (shown.length > 0) {
      const ids = shown.map((r) => r.node_id)
      const rows = this.db
        .prepare(
          `SELECT node_id, json_extract(metadata_json, '$.superseded_by') AS by FROM nodes
            WHERE tree_id = ? AND json_extract(metadata_json, '$.superseded_by') IN (${ids.map(() => '?').join(',')})
            ORDER BY created_at DESC, rowid DESC`,
        )
        .all(this.treeId, ...ids) as Array<{ node_id: string; by: string }>
      for (const r of rows) supersededBy.set(r.by, [...(supersededBy.get(r.by) ?? []), r.node_id])
    }
    const pendingSupersessions = this.pendingSupersessionsFor(opts?.lane)
    const resumePointers: ResumePointer[] = shown.map((r) => ({
      nodeId: r.node_id,
      preview: decodeContent(r.content as string | Buffer | null).slice(0, 200),
      metadata: parseMeta(r.metadata_json) ?? {},
      createdAt: r.created_at,
      kind: checkpointKindOf(parseMeta(r.metadata_json)),
      ...(supersededBy.has(r.node_id) ? { supersedes: supersededBy.get(r.node_id)! } : {}),
      lane: laneLabelOf(laneKeys.get(r.node_id)!),
    }))
    return {
      backend: 'lexical',
      totalNodes: agg.n,
      leafNodes: agg.n,
      internalNodes: 0,
      staleSummaryCount: 0,
      maxDepth: 0,
      totalContentChars: agg.bytes,
      totalSummaryChars: 0,
      staleNodeIds: [],
      resumePointers,
      resumePointerTotal: pointerRows.length,
      ...(opts?.everyLane === true && opts.lane === undefined ? { resumePointerLanes: { count: laneCount, leftOut: Math.max(0, laneCount - FlatStore.MAX_RESUME_POINTERS) } } : {}),
      ...(opts?.lane !== undefined ? { resumePointerOtherLanes: allPointers - pointerRows.length, otherLanes: otherLanes ?? [] } : {}),
      ...(pendingSupersessions.length > 0 ? { pendingSupersessions } : {}),
      // Same stored-bytes gauge demoteOverBudget() steers by, so status
      // and the valve can never disagree about "over budget": the tree's
      // rows and its sessions' held events (D519, D607).
      retention: {
        storeBytes: agg.bytes + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE),
        budgetBytes: this.maxStoreBytes,
        overBudget: agg.bytes + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE) > this.maxStoreBytes,
        sessionCap: this.maxSessions,
      },
    }
  }

  /**
   * D1621 (review 12-1 B1): what a reader shows of a row's text. A recovery
   * row written before the fence quotes the hits of its day word for word,
   * the client's side calls among them; it is shown through
   * recoveryReadView, its sections shown only for entries this store holds
   * unfenced. Every other row, a recovery row this build wrote among them,
   * is shown as stored. Stored bytes never change (D1618). An arrow so the
   * window builder can carry it.
   */
  private readonly readView: ReadView = (decoded, meta) => {
    const held = heldEchoView(meta, decoded)
    if (held !== null) {
      // D1622 (review 12-2 B2): an old read echo, its Output held back;
      // D1623: so is a read echo no reply's own word let through, and the
      // echo of a call that read a shielded reply's file; D1624: so is an
      // Antigravity CLI read echo, a call that named a store's files, and
      // an import echo's pasted handoff.
      const text = held
      const cut = (k: string): Record<string, number> => {
        const v = meta![k]
        return typeof v === 'number' && v > text.length ? { [k]: text.length } : {}
      }
      return [text, { ...meta, ...cut(EXPLICIT_INDEX_LEN_KEY), ...cut(EXPLICIT_PREVIEW_LEN_KEY) }]
    }
    if (!needsRecoveryReadView(meta)) return [decoded, meta]
    // Judged against this store's own entries (review 12-2 B3): a merged
    // row names its source namespace's ids, which this store does not hold.
    const ids = quotedEntryIdsOf(decoded)
    const shown = new Set<string>()
    const heldText = new Map<string, string>()
    if (ids.length > 0) {
      const rows = this.db.prepare(
        `SELECT node_id, content, ${clientFenceSql('metadata_json')} AS unfenced FROM nodes WHERE tree_id = ? AND node_id IN (${ids.map(() => '?').join(', ')})`,
      ).all(this.treeId, ...ids) as Array<{ node_id: string; content: string | Buffer | null; unfenced: number }>
      for (const r of rows) {
        if (r.unfenced === 1) shown.add(r.node_id)
        else heldText.set(r.node_id, decodeContent(r.content))
      }
    }
    const text = recoveryReadView(decoded, shown, heldText)
    // Cut as a recovery row is (D286), at the view's own length.
    return [text, { ...meta, ...recoverySnapshotBoundaries(text.length) }]
  }

  /** An exported row through readView (D1621, D1622). */
  private viewed(n: ExportedNode): ExportedNode {
    return needsRecoveryReadView(n.metadata) || heldEchoView(n.metadata, n.content) !== null ? { ...n, content: this.readView(n.content, n.metadata)[0] } : n
  }

  /** One-line previews (200 characters) of the rows named, by id. */
  previewsOf(ids: string[]): Map<string, string> {
    this.ensureOpen()
    const out = new Map<string, string>()
    // D1615: a fenced row has no preview (an insert naming it in
    // `supersedes` would read its text by id, attack F7).
    const sel = this.db.prepare(`SELECT content, metadata_json FROM nodes WHERE node_id = ? AND tree_id = ? AND ${clientFenceSql('metadata_json')}`)
    for (const id of new Set(ids)) {
      const r = sel.get(id, this.treeId) as { content: unknown; metadata_json: string | null } | undefined
      if (r) out.set(id, this.readView(decodeContent(r.content as string | Buffer | null), parseMeta(r.metadata_json))[0].slice(0, 200))
    }
    return out
  }

  /** D420: the supersessions held on entries whose call's echo has not
   *  named their writer yet, newest first. Confined to a lane, an entry is
   *  listed where it or any held target is the lane's own: its lane as
   *  every reader reads it (D379), or its session's placement, so the
   *  session that made the insert sees its own pending supersession though
   *  the entry reads as another writer's until the echo. What is another
   *  placed lane's is named by its lane alone, never its text or id (D372). */
  private pendingSupersessionsFor(lane: string | undefined): NonNullable<TreeStatus['pendingSupersessions']> {
    const rows = this.db.prepare(
      `SELECT node_id, content, created_at, metadata_json, session_key FROM nodes WHERE tree_id = ?
         AND (json_extract(metadata_json, '$._supersedes_pending') IS NOT NULL
              OR json_extract(metadata_json, '$._bookmark_retire_pending') IS NOT NULL)
         AND ${clientFenceSql('metadata_json')}
       ORDER BY created_at DESC, rowid DESC LIMIT ${FlatStore.MAX_RESUME_POINTERS}`,
    ).all(this.treeId) as Array<{ node_id: string; content: unknown; created_at: number; metadata_json: string | null; session_key: string | null }>
    if (rows.length === 0) return []
    const sel = this.db.prepare('SELECT content, metadata_json, session_key FROM nodes WHERE node_id = ? AND tree_id = ?')
    const own = lane !== undefined ? laneWriterOf({ _writer: lane }) : undefined
    const out: NonNullable<TreeStatus['pendingSupersessions']> = []
    for (const r of rows) {
      const meta = parseMeta(r.metadata_json)
      const asked: Array<[string, 'supersedes' | 'bookmark']> = [
        ...idsIn(meta?.['_supersedes_pending']).map((id) => [id, 'supersedes'] as [string, 'supersedes']),
        ...idsIn(meta?.['_bookmark_retire_pending']).map((id) => [id, 'bookmark'] as [string, 'bookmark']),
      ]
      const targets = asked.map(([id, how]) => ({ id, how, row: sel.get(id, this.treeId) as { content: unknown; metadata_json: string | null; session_key: string | null } | undefined }))
      const placed = placementsOf(this.db, [r.session_key, ...targets.map((t) => t.row?.session_key)])
      // Whether a row is this lane's own to show: its lane as every reader
      // reads it, or the lane the registry places its session in.
      const sessionLane = (key: string | null): string | undefined => {
        const p = placed.get(key ?? '')
        return p ? laneWriterOf({ _writer: p }) : undefined
      }
      const shown = (laneKey: string, key: string | null): boolean => own === undefined || laneKey === own || sessionLane(key) === own
      const entryLane = laneOfRow(meta, placed.get(r.session_key ?? ''))
      const entryShown = shown(entryLane, r.session_key)
      const held = targets.filter((t) => t.row !== undefined).map((t) => {
        const laneKey = laneOfRow(parseMeta(t.row!.metadata_json), placed.get(t.row!.session_key ?? ''))
        return { id: t.id, row: t.row!, laneKey, asked: t.how, shown: shown(laneKey, t.row!.session_key) }
      })
      if (!entryShown && !held.some((h) => h.shown)) continue
      // Another placed lane's row is named by its lane alone (D372).
      out.push({
        nodeId: entryShown ? r.node_id : null,
        // D1615 (review 12-1 N2): a fenced entry is never listed above, and
        // an old recovery row is quoted through its view (D1621).
        preview: entryShown ? this.readView(decodeContent(r.content as string | Buffer | null), meta)[0].slice(0, 200) : null,
        lane: laneLabelOf(entryLane),
        createdAt: r.created_at,
        held: held.map((h) => ({
          nodeId: h.shown ? h.id : null,
          // D1615: a fenced target is named by its id, never quoted.
          preview: h.shown && !isFencedKind(parseMeta(h.row.metadata_json)?.['kind']) ? this.readView(decodeContent(h.row.content as string | Buffer | null), parseMeta(h.row.metadata_json))[0].slice(0, 200) : null,
          lane: laneLabelOf(h.laneKey), asked: h.asked,
        })),
      })
    }
    return out
  }

  // ── Vitals ──────────────────────────────────────────────────────────
  /** Open threads decoded for a vitals reading. A display shows a handful;
   *  `openTotal` carries the real count so "8 of 30" stays sayable. */
  static readonly MAX_OPEN_THREADS = 8

  /** Minutes of staged-event history in `capturePerMinute`. */
  private static readonly CAPTURE_WINDOW_MIN = 10

  /**
   * The journal's observable health at `atSec` — see `JournalVitals`.
   *
   * Every window is measured from `atSec` rather than the wall clock, so
   * two readings of an unchanged store for the same moment are identical.
   * Callers pass their own moment (a drain's, a request's); this method
   * never reads the clock.
   *
   * COST, measured rather than assumed (711 nodes / 27 MB store, 2026-08-04):
   * the whole set runs in well under a millisecond, and the metadata scans
   * are the same 0.3 ms as the *indexed* resume-pointer lookup — content
   * lives in overflow pages, so walking the node b-tree never touches it.
   * That is why there are no indexes here beyond the resume-pointer one the
   * schema already carries: at this shape they would buy nothing, and the
   * retention valve caps the store long before a scan becomes interesting.
   * Re-measure before adding one.
   */
  vitals(atSec: number): JournalVitals {
    this.ensureOpen()
    const agg = this.db
      .prepare(
        'SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(CAST(content AS BLOB))), 0) AS bytes ' +
          'FROM nodes WHERE tree_id = ?',
      )
      .get(this.treeId) as { n: number; bytes: number }

    // Curated = anything the agent wrote deliberately, i.e. everything the
    // drain did not label as its own. Stated as the complement so a future
    // source label counts as curated by default: a new kind of deliberate
    // note must not read as zero because nobody updated a list here.
    const curated = this.db
      .prepare(
        "SELECT COUNT(*) AS n, MAX(created_at) AS newest FROM nodes " +
          "WHERE tree_id = ? AND (source_label IS NULL OR source_label <> 'auto-capture')",
      )
      .get(this.treeId) as { n: number; newest: number | null }

    const entriesSince =
      curated.newest == null
        ? agg.n
        : (
            this.db
              .prepare('SELECT COUNT(*) AS n FROM nodes WHERE tree_id = ? AND created_at > ?')
              .get(this.treeId, curated.newest) as { n: number }
          ).n

    // Gaps are found by their metadata marker, never by matching the text
    // of the entry: content over ZSTD_MIN_BYTES is a compressed blob, and a
    // dead-letter tombstone (500 chars of error plus 500 of payload prefix)
    // is reliably over it. A `content LIKE '%[capture gap]%'` scan returns
    // zero on exactly the holes worth finding — a silent all-clear.
    const gaps = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM nodes WHERE tree_id = ? " +
          "AND json_extract(metadata_json, '$.source') = 'capture-gap' " +
          // A MERGE-copy of a gap is another store's hole, not this drain's:
          // the merge path stamps _merge_label, so that is the discriminator
          // (M6). Import is NOT excluded — export→clear→import is a store's
          // own restore path, and a row that came back through it IS this
          // store's dead letter and must stay visible to doctor.
          "AND json_extract(metadata_json, '$._merge_label') IS NULL " +
          // A gap whose event its writer kept after all (held-events.ts keepGapsAfterAll).
          "AND json_extract(metadata_json, '$.event_kept') IS NULL",
      )
      .get(this.treeId) as { n: number }

    const superseded = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM nodes WHERE tree_id = ? " +
          "AND json_extract(metadata_json, '$.status') = 'superseded'",
      )
      .get(this.treeId) as { n: number }

    // Predicate written verbatim to match idx_nodes_resume_pointers — the
    // same rule status() follows, and the reason that index exists.
    const threadRows = this.db
      .prepare(
        `SELECT content, created_at, metadata_json FROM nodes
         WHERE tree_id = ?
           AND (json_extract(metadata_json, '$.next_session') = 1
                OR json_extract(metadata_json, '$.status') = 'active')
           AND ${clientFenceSql('metadata_json')}
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all(this.treeId) as unknown as Array<{
      content: unknown
      created_at: number
      metadata_json: string | null
    }>

    const open: OpenThread[] = threadRows.slice(0, FlatStore.MAX_OPEN_THREADS).map((r) => {
      const meta = parseMeta(r.metadata_json) ?? {}
      const topicMeta = typeof meta['topic'] === 'string' ? (meta['topic'] as string).trim() : ''
      // Decode only the rows that will be shown — the cap is what keeps a
      // store full of stale "active" pointers from costing a zstd pass each.
      const lines = decodeContent(r.content as string | Buffer | null)
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
      return {
        topic: topicMeta || lines[0] || 'untitled',
        line: (topicMeta ? lines[0] : lines[1]) ?? '',
        createdAt: r.created_at,
      }
    })

    // Staging is store-wide, not tree-scoped: a staged event has not been
    // attributed to a namespace yet — attributing it is what the drain does.
    // Post-020 rows carry their INTENDED namespace (the hook's stamp, C1),
    // but intent only becomes attribution when the drain lands the row.
    const staging = this.db
      .prepare(
        'SELECT COUNT(*) AS total, ' +
          'COALESCE(SUM(processed = 0), 0) AS unprocessed, ' +
          'COALESCE(SUM(processed = 0 AND attempts > 0), 0) AS retried, ' +
          'MIN(CASE WHEN processed = 0 THEN created_at END) AS oldest FROM staging',
      )
      .get() as { total: number; unprocessed: number; retried: number; oldest: number | null }

    const windowMin = FlatStore.CAPTURE_WINDOW_MIN
    const buckets = Array.from<number>({ length: windowMin }).fill(0)
    const rows = this.db
      .prepare(
        'SELECT CAST((? - created_at) / 60 AS INT) AS bucket, COUNT(*) AS n FROM staging ' +
          'WHERE created_at > ? AND created_at <= ? GROUP BY bucket',
      )
      .all(atSec, atSec - windowMin * 60, atSec) as Array<{ bucket: number; n: number }>
    for (const r of rows) {
      if (r.bucket >= 0 && r.bucket < windowMin) buckets[windowMin - 1 - r.bucket] = r.n
    }

    // Grouped rather than a list of conditional sums: an exit type or
    // intent added later must appear on its own, not vanish into a total
    // nobody updated. Costs ~0.4 ms per group at 800 nodes, measured.
    // The JSON path is BOUND, not interpolated. Both call sites pass a
    // literal today, so nothing is exploitable — but a helper that builds
    // SQL by concatenation is a shape that outlives the callers that made
    // it safe, and the next caller is the one that passes a variable.
    // HAVING rather than WHERE: the alias is only in scope after grouping.
    const tally = (path: string, where = ''): Record<string, number> => {
      const out: Record<string, number> = {}
      const rows = this.db
        .prepare(
          'SELECT json_extract(metadata_json, ?) AS k, COUNT(*) AS n ' +
            `FROM nodes WHERE tree_id = ?${where} GROUP BY k HAVING k IS NOT NULL`,
        )
        .all(path, this.treeId) as Array<{ k: string; n: number }>
      for (const r of rows) out[String(r.k)] = r.n
      return out
    }
    // D404: each class's count split by what decided it: the client's word
    // (`exit_by` client; or, drained before this build, a failure the
    // client's own event reported, D400) or the text (every other). Both
    // marks are capture marks, read only on a captured tool row
    // (`auto-capture` with a `tool_name`), never off a caller's note.
    const exitsBy: Record<string, { client: number; text: number }> = {}
    for (const r of this.db.prepare(
      `SELECT json_extract(metadata_json, '$.exit_type') AS k,
              CASE WHEN json_extract(metadata_json, '$.source') = 'auto-capture'
                     AND json_extract(metadata_json, '$.tool_name') IS NOT NULL
                     AND (json_extract(metadata_json, '$.exit_by') = 'client'
                       OR (json_extract(metadata_json, '$.exit_by') IS NULL
                           AND json_extract(metadata_json, '$.outcome') IN ('failed', 'interrupted'))) THEN 'client' ELSE 'text' END AS by,
              COUNT(*) AS n
         FROM nodes WHERE tree_id = ?${CAPTURED_TOOL_ROW} AND json_extract(metadata_json, '$.exit_type') IS NOT NULL GROUP BY k, by`,
    ).all(this.treeId) as Array<{ k: string; by: 'client' | 'text'; n: number }>) {
      const e = (exitsBy[String(r.k)] ??= { client: 0, text: 0 })
      e[r.by] += r.n
    }

    const shape = this.db
      .prepare(
        // G5: the columns are the engine's truth. The session count now
        // runs the full identity ladder (the bare $.session_id extract
        // undercounted note-only sessions — the lift fixes it, ruled in
        // amendment 7).
        // NULLIF: the '__nosession__' sentinel is deliberately never
        // NULL in the column, but sessionless rows are not sessions —
        // the count must exclude the bucket exactly as the old NULL
        // extract did (G5 review). previewed counts rows with a REAL
        // preview boundary (a full tail behind the cut): the stricter
        // column semantics are the ruled meaning — a boundary equal to
        // the content length is no preview at all.
        "SELECT COALESCE(SUM(index_len IS NOT NULL), 0) AS previewed, " +
          'COUNT(DISTINCT NULLIF(session_key, ?)) AS sessions ' +
          'FROM nodes WHERE tree_id = ?',
      )
      .get(NO_SESSION, this.treeId) as { previewed: number; sessions: number }

    return {
      at: atSec,
      totalNodes: agg.n,
      storeBytes: agg.bytes,
      curated: { count: curated.n, newestAt: curated.newest, entriesSince },
      captureGaps: gaps.n,
      threads: { open, openTotal: threadRows.length, superseded: superseded.n },
      staging: {
        total: staging.total,
        unprocessed: staging.unprocessed,
        retried: staging.retried,
        oldestPendingAt: staging.oldest,
      },
      capturePerMinute: buckets,
      trail: {
        exits: tally('$.exit_type', CAPTURED_TOOL_ROW),
        exitsBy,
        // D1661: the developer's own turns the hooks captured, never a
        // caller's `intent` on a note nor the client's envelope.
        intents: tally('$.intent', ` AND ${developerTurnSql()}`),
        previewed: shape.previewed,
        sessions: shape.sessions,
      },
      retention: {
        storeBytes: agg.bytes + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE),
        budgetBytes: this.maxStoreBytes,
        overBudget: agg.bytes + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE) > this.maxStoreBytes,
      },
    }
  }

  // ── Export / import / merge / clear ─────────────────────────────────
  exportJson(opts?: { maxExportNodes?: number; nodeId?: string; recordReliance?: boolean }): string {
    this.ensureOpen()
    const max = opts?.maxExportNodes ?? 5000
    const columns = `${EXPORT_COLUMNS} FROM nodes WHERE tree_id = ?`
    // node_id lookup must NOT go through the LIMIT-ed full scan: with more
    // than maxExportNodes rows in the store, the newest nodes (exactly the
    // resume pointers a cold start fetches by id) would silently fall past
    // the LIMIT and export as an empty node set. Flat store = no subtrees,
    // so an id export is a single-row lookup.
    const rows = opts?.nodeId
      ? this.db.prepare(`${columns} AND node_id = ?`).all(this.treeId, opts.nodeId)
      : this.db.prepare(`${columns} ORDER BY created_at ASC, rowid ASC LIMIT ?`).all(this.treeId, max)
    if (opts?.nodeId && rows.length === 0) {
      // Match MemTree.exportJson semantics: a missing id is an explicit
      // error, not an empty export — a silent `nodes: []` is exactly what
      // masked the LIMIT bug this branch replaced.
      throw new NodeNotFoundError(`Node ${opts.nodeId} not found`)
    }
    if (opts?.nodeId && opts.recordReliance !== false) {
      // Reliance record (ruling 2026-07-23, option c): a single-entry
      // export IS the agent relying on this entry — query hits never
      // count (an agent may ignore them, and ranking must never feed on
      // itself), and the whole-journal branch above is backup/handoff,
      // not reliance. The counter's one consumer is retentionSweep,
      // where a session scores by its most-relied-on entry and relied-on
      // history evicts LAST — reordering only, never protection. It is
      // advisory bookkeeping: it must never break an export (read-only
      // opens land in the catch).
      //
      // recordReliance: false is the caller's policy hook — a read_only
      // server exports on every cold start and its contract is "never
      // mutates" (third-pass review).
      try {
        // Two row classes are excluded in the WHERE:
        // - read_only rows: "cannot be modified — only queried" is the
        //   import contract's letter, and a read-only row is already
        //   eviction-protected.
        // - CURRENT resume pointers (next_session/status=active): the
        //   session-start protocol ORDERS every agent to export these at
        //   every cold start, so counting them would make the meter
        //   measure ritual frequency, not reliance — the same
        //   self-feeding hazard the ruling's "query hits never count"
        //   clause excludes (third-pass review; flagged for the charter
        //   cold-read). A superseded pointer loses the flags and its
        //   later exports count like any other row's.
        // tree_id in the WHERE is belt-and-braces (C2): the tree-scoped
        // SELECT above already gates the bump and node ids are global
        // UUIDs, but with concurrent per-namespace writers this handle
        // must be structurally unable to touch another tree's rows.
        // Dual write (G2/amendment 8), healed from BOTH sides: the new
        // value is MAX(column, metadata) + 1, all read from the OLD row.
        // Metadata-ahead divergence (a backfill-skipped row, a foreign
        // import) still heals upward on its next bump, and a metadata
        // copy that LAGS the column — the updateNode MAX guard leaves
        // exactly that state after a stump restore — can no longer drag
        // the column back down (release-diff review 2026-08-15).
        this.db.prepare(
          "UPDATE nodes SET metadata_json = json_set(COALESCE(metadata_json, '{}'), '$._relied_count', " +
            "MAX(relied_count, COALESCE(json_extract(metadata_json, '$._relied_count'), 0)) + 1), " +
            "relied_count = MAX(relied_count, COALESCE(json_extract(metadata_json, '$._relied_count'), 0)) + 1 " +
            'WHERE node_id = ? AND tree_id = ? AND read_only = 0 ' +
            "AND COALESCE(json_extract(metadata_json, '$.next_session'), 0) != 1 " +
            "AND COALESCE(json_extract(metadata_json, '$.status'), '') != 'active'",
        ).run(opts.nodeId, this.treeId)
      } catch {
        /* reliance is bookkeeping; the export itself must succeed */
      }
    }
    // A single-entry fetch shows what refers to it, one hop deep (D186) —
    // the deliberate step that walks a reference chain one link further.
    // The whole-journal export is a portable backup and stays as stored.
    const by = opts?.nodeId ? referencedBy(this.db, opts.nodeId) : null
    // D1617: an entry fetched by its id that is of a client kind says whose
    // it is; the whole-journal export is the backup and stays as stored.
    const nodes = rows.map((r) => ({ ...(opts?.nodeId ? this.viewed(withWhose(exportNode(r))) : exportNode(r)), ...(by ? { referencedBy: by } : {}) }))
    // `exported_by`: the exporting machine's self-description, the first
    // piece of the file's own head (D172, D223) — a claim when imported.
    return JSON.stringify({
      version: 1, namespace: this.namespace, exported_by: exporterName(),
      nodes,
    })
  }

  /**
   * The rows of a handoff (features/journal-handoff.feature; D170, D177),
   * oldest first. `summaries` — the default handoff — is the chapter
   * summaries and the subagent summaries of this lane and nothing else: a
   * chapter summary is a live `next_session` pointer that is not a
   * bookmark, a subagent summary is a row whose metadata `kind` is
   * `subagent-summary` (the orchestration chunk stamps it from the
   * SubagentStop capture). A report of the client's own internal agent,
   * kind `internal-summary` (D263), is no subagent summary and is left
   * out by that same kind test. `whole` is every row of the lane. `limit` is
   * the inline cap: when given, the NEWEST `limit` rows are returned
   * (still oldest first) and `total` says how many the form holds, so the
   * caller can state what was omitted. A file-bound export passes no limit
   * — content bound to a file carries no cap (D170).
   */
  /**
   * D148: one writer's trail on its own — every row whose lane is that
   * writer's (a role, one subagent instance's agent id, `worktree:<name>`,
   * or `main`, which as the lane key says includes the older rows naming
   * no writer at all; a role includes the older rows whose `agent_type`
   * claims it and that carry no stamp, as the lane key reads them), the newest `limit`, returned oldest first, with
   * the total so a capped trail says what it left out. Attribution
   * metadata, not a namespace (D196): the session the writer shared with
   * its orchestrator is not consulted. Every row is returned whole but one
   * (D1835): the row of the call a subagent handed its report back through
   * is shown as its preview where the lane's summary is returned with it and
   * holds the same report (trail-preview.ts).
   */
  writerTrail(writer: string, limit: number): { nodes: ExportedNode[]; total: number } {
    this.ensureOpen()
    const w = "json_extract(metadata_json, '$._writer')"
    // D376: a checkout's trail (`main`, `worktree:<name>`) is its lane as
    // the registry reads it, the session's own agent's rows of every
    // session placed there; a role's is its stamp, or its unstamped claim.
    const lane = isPlacedLane(writer) ? laneRowsSql(this.db, writer, '', 'trail') : null
    // D500, D488: a role's trail holds the lanes of its workflow subagents
    // too, whose rows a placed lane stamps "<role>@<agent id>"
    // (workflow-runs.ts restampPlacedLanes); matched by the prefix, never
    // by a LIKE pattern, so no character of a role is a wildcard.
    let where = lane
      ? `tree_id = ? AND ${lane.sql}`
      : `tree_id = ? AND (${w} = ? OR json_extract(metadata_json, '$._writer_agent_id') = ?
          OR substr(${w}, 1, length(?)) = ?
          OR (${w} IS NULL AND json_extract(metadata_json, '$.agent_type') = ?))`
    const params = lane ? [this.treeId, ...lane.params] : [this.treeId, writer, writer, `${writer}@`, `${writer}@`, writer]
    // D1615: a trail by a lane, a role or an agent id is fenced like a
    // search; only the client's own trail (`claude-code`) opens it.
    const opensFence = writer === CLIENT_WRITER
    if (!opensFence) where = `${where} AND ${clientFenceSql('metadata_json')}`
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM nodes WHERE ${where}`).get(...params) as { n: number }).n)
    const rows = (this.db.prepare(
      `${EXPORT_COLUMNS}, session_key AS _sk, index_len AS _il, preview_len AS _pl FROM nodes WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    ).all(...params, limit) as Array<Record<string, unknown>>).reverse()
    // D1835: a subagent's lane gives its report once: the row of the call it
    // handed the report back through is its preview where this page's
    // summary of the lane holds the same report. Every other row, whole.
    const nodes = reportsGivenOnce(
      rows.map((r) => this.viewed(withWhose(exportNode(r)))),
      (n, i) => displayLenOf(applyLiftedBoundaries(n.metadata, rows[i]!['_il'] as number | null, rows[i]!['_pl'] as number | null), n.content.length),
    )
    // D1140: a row of a lane taken back from a /branch, written while the
    // branch held it, says so.
    const marks = branchHeldMarksOf(this.db, rows.map((r, i) => ({ sessionKey: r['_sk'] as string | null, agentId: nodes[i]!.metadata?.['_writer_agent_id'], createdAt: r['created_at'] })))
    return { nodes: nodes.map((n, i) => (marks[i] ? { ...n, heldByBranch: marks[i] } : n)), total }
  }

  handoffRows(form: 'summaries' | 'whole', limit?: number): { nodes: ExportedNode[]; total: number } {
    this.ensureOpen()
    // D586: the default handoff holds no summary of a workflow subagent that
    // worked under no brief (workflow-handoff.ts).
    // The term is two-valued (#31): a chapter with no `kind` stays in.
    const where = form === 'whole'
      ? 'tree_id = ?'
      : 'tree_id = ? AND ('
        + "(json_extract(metadata_json, '$.next_session') = 1 "
        + `AND COALESCE(json_extract(metadata_json, '$.kind'), '') != '${BOOKMARK_KIND}') `
        + `OR json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}')`
        + ` AND NOT ${leftOutSummariesTerm(this.db)}`
        // D1615: never a fenced row, whatever pointer flag it carries.
        + ` AND ${clientFenceSql('metadata_json')}`
    const total = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM nodes WHERE ${where}`).get(this.treeId) as { n: number }).n)
    const rows = limit === undefined
      ? this.db.prepare(`${EXPORT_COLUMNS} FROM nodes WHERE ${where} ORDER BY created_at ASC, rowid ASC`).all(this.treeId)
      : (this.db.prepare(`${EXPORT_COLUMNS} FROM nodes WHERE ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
          .all(this.treeId, Math.max(0, limit)) as Array<Record<string, unknown>>).reverse()
    return { nodes: this.exportProvenance((rows as Array<Record<string, unknown>>).map((r) => exportNode(r))), total }
  }

  /**
   * What a file says of a workflow's rows beyond each row's own metadata
   * (#32, #48 of the beta.5 review), on the exported copy only: nothing of
   * this store's rows changes, and nothing here is a writer of the
   * receiving store, whose import keeps it as the file's claim (D165). A
   * summary row of this store's workflow lane carries this store's reading
   * of its writer, briefed or not (WORKFLOW_SUMMARY_CLAIM), so a receiver
   * keeps an unbriefed one out of its own default handoff (D586), and a
   * briefed one the workflow's run its writer worked in (D499), so the
   * run's export from the receiver still holds it. A row an import brought
   * forwards the claims its file made that a reader of the run needs (the
   * writer's run and agent id; of a summary, that reading and the writer,
   * the evidence an older file's summary is read by), one level deep as the
   * sender wrote them, so the next store reads one claim and not a chain,
   * as an imported registration goes on (runRows).
   */
  private exportProvenance(nodes: ExportedNode[]): ExportedNode[] {
    let classOf: ((agentId: string) => { class: WorkflowSummaryClass; workflowRun: string | null } | null) | null = null
    return nodes.map((n) => {
      const meta = n.metadata
      if (meta === null || meta === undefined) return n
      const claims = meta[HANDOFF_CLAIMS_KEY]
      if (claims !== null && typeof claims === 'object' && !Array.isArray(claims)) {
        const c = claims as Record<string, unknown>
        const lifted: Record<string, unknown> = {}
        const keys = meta['kind'] === SUBAGENT_SUMMARY_KIND ? [WRITER_RUN_KEY, '_writer_agent_id', WORKFLOW_SUMMARY_CLAIM, '_writer'] : [WRITER_RUN_KEY, '_writer_agent_id']
        for (const k of keys) if (meta[k] === undefined && c[k] !== undefined) lifted[k] = c[k]
        return Object.keys(lifted).length === 0 ? n : { ...n, metadata: { ...meta, ...lifted } }
      }
      const agent = meta['_writer_agent_id']
      if (meta['kind'] !== SUBAGENT_SUMMARY_KIND || typeof agent !== 'string' || agent === '') return n
      classOf ??= workflowSummaryClassOf(this.db)
      const lane = classOf(agent)
      if (lane === null) return n
      // A briefed lane's summary names its brief's run and carries no run
      // of its writer: the file claims the workflow's (D499), so the run
      // goes on with it from the store that imports it.
      return { ...n, metadata: { ...meta, [WORKFLOW_SUMMARY_CLAIM]: lane.class, ...(meta[WRITER_RUN_KEY] === undefined && lane.workflowRun !== null ? { [WRITER_RUN_KEY]: lane.workflowRun } : {}) } }
    })
  }

  /**
   * What a default handoff says of workflow runs (D567, D586): one line for
   * each workflow run this store holds, and how many workflow subagents'
   * summaries the default form leaves out (the subagents, not the rows: a
   * subagent resumed after its summary left two). Empty where the store
   * holds no workflow run.
   */
  workflowHandoff(): { runs: RunCensus[]; leftOut: number } {
    this.ensureOpen()
    const lanesOf = this.db.prepare("SELECT session_id, agent_id FROM session_registry WHERE workflow_run = ? AND agent_id != ''")
    const names = workflowRunsOfTree(this.db, this.treeId, (run) => runOpenOf(this.db, this.treeId, run) !== null, (run) => {
      const ns = namespaceOfRun(this.db, run, this.treeId)
      return !ns.bounded || (lanesOf.all(run) as Array<{ session_id: string; agent_id: string }>).some((l) => ns.lane(l))
    })
    const runs = names.map((run) => this.runCensus(run)).filter((c): c is RunCensus => c !== null)
    // An imported summary its file claims for an unbriefed workflow
    // subagent is counted by the writer the file names (#48).
    const leftOut = Number((this.db.prepare(
      `SELECT COUNT(DISTINCT ${LEFT_OUT_WRITER_SQL}) AS n FROM nodes WHERE tree_id = ? AND ${leftOutSummariesTerm(this.db)}`,
    ).get(this.treeId) as { n: number }).n)
    return { runs, leftOut }
  }

  /**
   * The rows of a run's export (D300, D318; run-export.ts), oldest first
   * by their own moments. `skeleton`, the run's default: the rows of the
   * run's own kinds that name it (its open and close, each brief, each
   * checkpoint, each leg's first moment and summary row, imported
   * registrations), plus each leg's registration as a row of the file,
   * and no captured row. `whole` adds every row of every leg: what
   * RUN_ROWS_SQL, the reader's recipe, returns for the run (D289). Both
   * read this store's lane of the run, a handoff lane's rows included, so
   * a run that came back from another store exports whole from here.
   * `limit` is the inline cap: the newest that many, with `total` saying
   * how many the form holds.
   */
  runRows(run: string, form: 'skeleton' | 'whole', limit?: number): { nodes: ExportedNode[]; total: number; innerRuns: string[] } {
    this.ensureOpen()
    const anyTree: string[] = form === 'whole'
      ? (this.db.prepare(RUN_ROWS_SQL).all(run, run) as Array<{ node_id: string }>).map((r) => r.node_id)
      : (this.db.prepare(
          `SELECT node_id FROM nodes WHERE tree_id = ? AND ${RUN_ROW_WHERE} AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ?`
          + ` AND json_extract(metadata_json, '$.kind') IN (${SKELETON_KINDS.map(() => '?').join(', ')})`,
        ).all(this.treeId, run, ...SKELETON_KINDS) as Array<{ node_id: string }>).map((r) => r.node_id)
    // The reader's recipe spans the file; an export is of one namespace's
    // tree (D196), so only this tree's rows are the run's here.
    const ids: string[] = anyTree.length === 0 ? [] : (this.db.prepare(
      'SELECT node_id FROM nodes WHERE tree_id = ? AND node_id IN (SELECT value FROM json_each(?))',
    ).all(this.treeId, JSON.stringify(anyTree)) as Array<{ node_id: string }>).map((r) => r.node_id)
    // The registry is a table of the whole file, not of one namespace
    // (D196): a registration is this namespace's only when its lane holds
    // rows here, so another namespace's leg of a run of the same name is
    // never exported, counted or written into this namespace's file.
    const laneHasRows = this.db.prepare(
      `SELECT 1 AS x FROM nodes WHERE tree_id = ? AND session_key = ? AND (? = 1 OR json_extract(metadata_json, '$._writer_agent_id') = ?) LIMIT 1`,
    )
    // Unit 18's review: a workflow run's workers (tied to a call of one of
    // its lanes, migration 046) cross with it, each as its registration and
    // its summary row, so the importing store reads the same tree.
    const runWorkers = workerLegsOfWorkflowRun(this.db, run)
    const held = new Set(ids)
    const add = (id: string): void => { if (!held.has(id)) { held.add(id); ids.push(id) } }
    const laneSummaries = this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key = ? AND json_extract(metadata_json, '$.kind') = ?`,
    )
    for (const w of runWorkers) for (const r of laneSummaries.all(this.treeId, w.sessionId, SUBAGENT_SUMMARY_KIND) as Array<{ node_id: string }>) add(r.node_id)
    // #34: a worker an import brought crosses again, its imported
    // registration row (unwrapped below) and its summary in the lane the
    // import filed it in, as the census reads it (importedWorkersOfRun).
    for (const w of importedWorkerRowsOfRun(this.db, run, this.treeId, new Set(runWorkers.map((l) => l.sessionId)))) {
      add(w.nodeId)
      if (w.lane !== null) for (const r of laneSummaries.all(this.treeId, w.lane, SUBAGENT_SUMMARY_KIND) as Array<{ node_id: string }>) add(r.node_id)
    }
    // #33 (D499, D776): every summary of the workflow's own lanes as the
    // census lists them, a lane that worked under a brief of another run
    // included (its row names the brief's run and keeps it), so the
    // pointer the census gives has its row in the file; within this
    // namespace's boundary (#49), before the count and the cap.
    if (registryHasColumn(this.db, 'workflow_run')) {
      const ns = namespaceOfRun(this.db, run, this.treeId)
      // The lane's own sessions, as the census reads its summary
      // (subagent-endings.ts newestSummariesOf): its /clear chain, and the
      // chain of each session a fork moved it from. An agent id met in
      // another session of the tree (a copy's lane) is not this lane's.
      const summariesOf = this.db.prepare(
        `SELECT node_id FROM nodes WHERE tree_id = ? AND session_key IN (SELECT value FROM json_each(?))
           AND json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$._writer_agent_id') = ? AND ${takenBackCutSql()}`,
      )
      for (const l of this.db.prepare("SELECT session_id, agent_id FROM session_registry WHERE workflow_run = ? AND agent_id != ''").all(run) as Array<{ session_id: string; agent_id: string }>) {
        if (!ns.lane(l)) continue
        const span = continuedSpan(laneSpanWithMoved(this.db, l.session_id, l.agent_id), (s) => sessionsContinuing(this.db, s))
        for (const r of summariesOf.all(this.treeId, JSON.stringify(span.sessions), SUBAGENT_SUMMARY_KIND, l.agent_id, spanBeforeJson(span)) as Array<{ node_id: string }>) add(r.node_id)
      }
    }
    // #33 across hops: a workflow lane's summary an import brought, whose
    // file claims the workflow's run for its writer (exportProvenance), a
    // briefed lane's included (its row names the brief's run). Membership
    // evidence, never a writer of this store's.
    for (const r of this.db.prepare(
      `SELECT node_id FROM nodes WHERE tree_id = ? AND json_extract(metadata_json, '$.kind') = ?
         AND json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${WRITER_RUN_KEY}') = ?`,
    ).all(this.treeId, SUBAGENT_SUMMARY_KIND, run) as Array<{ node_id: string }>) add(r.node_id)
    // A leg once: a worker whose ticket names the workflow's own run is a
    // leg of it and a worker of its lane both, one registration.
    const legIds = new Set<string>()
    const legs = [...legsOfRun(this.db, run), ...runWorkers].filter((leg) => {
      const id = String(registrationNode(leg).nodeId)
      if (legIds.has(id)) return false
      legIds.add(id)
      return laneHasRows.get(this.treeId, leg.sessionId, leg.kind === 'worker' || leg.agentId === WORKER_AGENT_ID ? 1 : 0, leg.agentId) !== undefined
    })
    // D1525: a workflow run this store holds as its own crosses with one
    // row of its state as the census reads it now; the store sends its own
    // account only, never an imported copy of one (a round trip, or its own
    // file imported back), so no id is in the file twice. A store that holds
    // the run only by import makes none and sends on the accounts it holds
    // (SKELETON_KINDS).
    const own = this.ownWorkflowCensus(run)
    if (own !== null) {
      const stale = new Set((this.db.prepare(
        `SELECT node_id FROM nodes WHERE tree_id = ? AND json_valid(metadata_json) AND json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ?`,
      ).all(this.treeId, WORKFLOW_RUN_STATE_KIND, run) as Array<{ node_id: string }>).map((r) => r.node_id))
      for (let i = ids.length - 1; i >= 0; i--) if (stale.has(ids[i]!)) { held.delete(ids[i]!); ids.splice(i, 1) }
    }
    const stateRow = own !== null
      ? runStateNode(runStateFactsOf(own, exporterName(), Date.now() / 1000, runNamedAgainAt(this.db, run, namespaceOfRun(this.db, run, this.treeId).session)), own.openSession ?? own.chain[0] ?? own.lanes[0]?.session_id ?? '') as unknown as ExportedNode
      : null
    // A count asks for no content: the ids and the registrations the file
    // would add are all it needs (the gate's `entries`, an empty run).
    if (limit === 0) {
      const extra = legs.filter((leg) => !held.has(registrationNode(leg).nodeId)).length
      return { nodes: [], total: ids.length + extra + (stateRow !== null ? 1 : 0), innerRuns: [] }
    }
    const rows = ids.length === 0 ? [] : this.db.prepare(
      `${EXPORT_COLUMNS} FROM nodes WHERE tree_id = ? AND node_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, rowid ASC`,
    ).all(this.treeId, JSON.stringify(ids)) as Array<Record<string, unknown>>
    // A registration row an earlier import brought goes on as the clean row
    // it arrived as (same id, the sender's claim, the session of the lane it
    // sits in), not nested inside this store's own import marks: the next
    // store reads one claim, not a chain.
    const nodes: ExportedNode[] = rows.map((r) => {
      const node = exportNode(r)
      const meta = node.metadata
      if (meta?.['kind'] === LEG_REGISTRATION_KIND) {
        const claims = meta[HANDOFF_CLAIMS_KEY] as Record<string, unknown> | undefined
        const claimed = claims ? legFromFacts(claims[LEG_REGISTRATION_KEY]) : null
        const lane = typeof meta['session_id'] === 'string' && meta['session_id'].startsWith(HANDOFF_LANE_PREFIX) ? meta['session_id'].slice(HANDOFF_LANE_PREFIX.length) : null
        if (claimed !== null && lane !== null) return registrationNode({ ...claimed, sessionId: lane }) as unknown as ExportedNode
      }
      // Every other row an import brought goes on in the lane its
      // registration goes on in, the sender's session and not this
      // store's handoff lane of it, so the next store files a leg's rows
      // and its registration side by side (#32, #34 across hops).
      const at = typeof meta?.['session_id'] === 'string' && meta['session_id'].startsWith(HANDOFF_LANE_PREFIX) ? meta['session_id'].slice(HANDOFF_LANE_PREFIX.length) : null
      if (at !== null && meta) return { ...node, metadata: { ...meta, session_id: at } }
      return node
    })
    const inFile = new Set(nodes.map((n) => String(n.nodeId)))
    // Each leg registered under the run crosses as one row the file
    // synthesizes (run-export.ts).
    for (const leg of legs) {
      const reg = registrationNode(leg) as unknown as ExportedNode
      if (!inFile.has(String(reg.nodeId))) nodes.push(reg)
    }
    if (stateRow !== null) nodes.push(stateRow)
    // The order of capture (owner ruling 15): the rows came in it; at one
    // instant a synthesized registration (no number) follows the rows, in
    // the order it was added (a stable sort on the moment and the number).
    // The rows came in it and carry their numbers; a synthesized
    // registration carries none and keeps its place after them
    // (capture-seq.ts rowTiebreak: by the number when both carry one, else
    // by the place in the list).
    const at = new Map(nodes.map((n, i) => [n, i]))
    const keyOf = (n: ExportedNode): { seq: number | null; rid: null } => ({ seq: n.captureSeq ?? null, rid: null })
    nodes.sort((a, b) => Number(a.createdAt) - Number(b.createdAt) || rowTiebreak(keyOf(a), keyOf(b), at.get(a)!, at.get(b)!))
    // The runs the legs opened are not carried by this skeleton (D311,
    // D360): their names, so the importer knows what it does not hold.
    const inner = new Set<string>()
    for (const n of nodes) {
      const facts = n.metadata?.[LEG_REGISTRATION_KEY] as { opened_runs?: unknown } | undefined
      if (Array.isArray(facts?.opened_runs)) for (const r of facts.opened_runs) if (typeof r === 'string' && r !== run) inner.add(r)
    }
    const total = nodes.length
    const kept = this.exportProvenance(limit === undefined ? nodes : limit <= 0 ? [] : nodes.slice(-limit))
    return { nodes: kept, total, innerRuns: [...inner].sort() }
  }

  /**
   * Import an export file. Everything new lands; anything truly already
   * present ANYWHERE in the store is left alone and counted, never a
   * failure (D164). "Already present", in order:
   *   1. identity — the entry's node id is a row in any lane of this
   *      store, or the `_merged_from_node_id` back-pointer of one (D144's
   *      pointer, consulted store-wide). The per-lane id check this
   *      replaced is the 2026-10-05 same-store import crash: an id held by
   *      another lane passed it and hit the primary key.
   *   2. content — only for an entry the file carries no id for, by the
   *      same class-scoped predicate insert() uses.
   * An id present with DIFFERENT content is left alone too, and counted
   * apart as an id conflict, so divergence is disclosed, never overwritten.
   *
   * `handoff` (the MCP tool's door, D165): every entry lands marked as
   * imported from that file by the importer, the file's claims kept as
   * data, in a lane of the sender's own (see ./handoff.ts). Without it the
   * import is the faithful round-trip the archive restore relies on (M6,
   * D48): metadata as written, and a demoted stump restored in place.
   */
  async importJson(
    json: string,
    opts?: { label?: string; readOnly?: boolean; handoff?: { file: string; importer: string | null }; fromFile?: boolean },
  ): Promise<ImportResult> {
    this.ensureOpen()
    // The caps protect the conversation, not the store (D170): content
    // pasted through the tool is held to them; a file read by the server
    // itself (`fromFile`, the path door of D199) carries none.
    const capped = opts?.fromFile !== true
    if (capped && json.length > IMPORT_MAX_JSON_BYTES) throw new Error('Import JSON exceeds size limit')
    const parsed = JSON.parse(json) as { nodes?: unknown[] } & Record<string, unknown>
    if (!Array.isArray(parsed.nodes)) throw new Error('Import JSON must have a "nodes" array')
    const importNodes = parsed.nodes
    if (capped && importNodes.length > IMPORT_MAX_NODES) throw new Error('Import exceeds node limit')
    const label = opts?.label ?? `import-${Date.now()}`
    const handoff: HandoffSource | null = opts?.handoff
      ? { file: opts.handoff.file, importer: opts.handoff.importer, sender: claimedSender(parsed) }
      : null
    let importedCount = 0
    let alreadyPresent = 0
    let idConflicts = 0
    let skippedEmpty = 0
    let skippedMalformed = 0
    let claimsArchived = 0
    let heldRestored: { held: number; launches: number; present: number; unplaced: number } | null = null
    let heldNotRestored = 0
    // One transaction for the whole import: a mid-loop failure (bad row,
    // id collision from a foreign store) must not leave a partial import
    // behind the throw (round-2 review, R2). Dedup state now lives in the
    // store, so it rolls back WITH the transaction — the fp-map snapshot
    // machinery this wrapper used to need (round-3, S3) retired with the
    // maps.
    this.db.transaction(() => {
      // Identity is store-wide (D164): every lane's ids, and every lane's
      // back-pointers, read inside the transaction so the view is one.
      const byId = this.db.prepare('SELECT tree_id, content, metadata_json FROM nodes WHERE node_id = ?')
      const carried = new Set(
        (this.db
          .prepare(
            "SELECT json_extract(metadata_json, '$._merged_from_node_id') AS src FROM nodes " +
              "WHERE json_extract(metadata_json, '$._merged_from_node_id') IS NOT NULL",
          )
          .all() as Array<{ src: string }>).map((r) => String(r.src)),
      )
      const importedAt = Date.now() / 1000
      // Left as built, for the owner (it reads against ruling 16): the
      // match takes a guessed writer's note (curated_guessed) too, so a
      // file with no ids imported twice lands once; an id-less entry is
      // thereby folded into a row whose writer is only a guess.
      // Content, where the file carries no id, is matched in EVERY lane
      // of the store, handoff lanes included: the curated index leaves
      // those out (D221), but an id-less file imported twice must still
      // land once.
      const curatedAnywhere = this.db.prepare(
        `SELECT 1 FROM nodes WHERE fingerprint = ? AND dedup_class IN ${CURATED_TEXT_CLASSES_SQL} LIMIT 1`,
      )
      // Sessions this store archived (tombstones). An entry claiming one
      // is likely this store's own archive pasted back through the import
      // door, which lands as a handoff (D222) — counted, so the reply
      // can say so.
      const archived = handoff
        ? new Set((this.db.prepare(
            "SELECT json_extract(metadata_json, '$._archived_session') AS s FROM nodes " +
              "WHERE json_extract(metadata_json, '$._archived_session') IS NOT NULL",
          ).all() as Array<{ s: unknown }>).map((r) => String(r.s)))
        : new Set<string>()
      // Owner ruling 15: the rows land in the order they were captured
      // (capture-seq.ts importOrder), so the numbers this store gives them
      // keep that order at every instant; a file an older build wrote
      // carries no number and its file order stands in.
      for (const at of importOrder(importNodes)) {
        const raw = importNodes[at]
        // Nothing is refused (D165): an entry that is not an object at all
        // cannot land, and is counted rather than failing the import.
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) { skippedMalformed++; continue }
        const n = raw as Record<string, unknown>
        const claimed = (n['metadata'] as Record<string, unknown> | null) ?? null
        const written = String(n['content'] ?? '')
        if (!written) { skippedEmpty++; continue }
        // D984: the export says a gap row kept after all was kept after all
        // by one line the readers add to the stored text; it is not part of
        // the row, so it is taken off again here, before the fingerprint,
        // the id comparison and the insert, on both doors.
        const content = withoutKeptNote(claimed, written)
        const fp = contentFingerprint(content)
        const now = Date.now() / 1000
        // D310, D360: the registration of a leg THIS store registered, coming
        // back in a run's export, is already present, but only when its facts
        // agree with the registration held; one that differs lands as an
        // imported registration row saying which facts differ. The leg's
        // session is the lane's (D165): a claim that names another session
        // is a claim about another leg, and lands flagged, never as present.
        let registrationDiffers: string[] | null = null
        if (handoff && claimed?.['kind'] === LEG_REGISTRATION_KIND) {
          const claimedLeg = legFromFacts(claimed[LEG_REGISTRATION_KEY])
          const lane = sessionOf(claimed)
          if (claimedLeg !== null) {
            const held = legOf(this.db, { sessionId: lane, agentId: claimedLeg.agentId })
            const differs = [...(lane !== claimedLeg.sessionId ? ['session_id'] : []), ...(held !== null ? differingFacts(held, claimedLeg) : [])]
            if (held !== null && differs.length === 0) {
              alreadyPresent++
              continue
            }
            if (differs.length > 0) registrationDiffers = differs
          }
        }
        // D261: an echo the file carries without its index boundary gets
        // it here, exactly as the drain would stamp it.
        const landed = handoff
          ? { ...handoffMetadata(claimed, handoff, importedAt), ...(registrationDiffers ? { [REGISTRATION_DIFFERS_KEY]: registrationDiffers } : {}) }
          : claimed
        // D1619: a row of a client kind, or an untyped subagent's summary,
        // lands as the client's side call, fenced, its refs dropped: on a
        // handoff and on a restore alike (a backup restored into a cleared
        // store fences its compaction summaries: another store's word, or an
        // earlier one, is not this store's PostCompact event).
        const meta = stampEchoBoundaries(content, carriedIn(landsAsSideCall(landed) ? asSideCall(landed!) : landed))
        // On the handoff door the importer, not the file, sets the row's
        // own columns (D165): the source is derived from the entry's
        // descriptive metadata exactly as insert() derives it.
        const sourceLabel = handoff ? effectiveSource(null, meta) : (n['sourceLabel'] as string | null) ?? null
        if (handoff && archived.size > 0 && claimed && archived.has(sessionOf(claimed))) claimsArchived++
        // The sender's own moment, kept as written (D151, D184): a skewed
        // clock is disclosed where it is read, never corrected here.
        const createdAt = Number(n['createdAt'] ?? now)
        const fileId = typeof n['nodeId'] === 'string' && n['nodeId'] !== '' ? n['nodeId'] : null
        // M6: a plain import (no handoff) stamps NO provenance. An earlier
        // fix marked capture-gap rows with `_imported_from` to hide them
        // from doctor, but the documented restore path is export → clear →
        // import: after it, a store's OWN dead letters carry
        // `_imported_from` forever and are invisible to doctor for good.
        // The handoff door's `_handoff_*` marks are a different animal: a
        // teammate's gap IS not this drain's hole, and doctor still sees it.
        if (fileId !== null) {
          const existing = byId.get(fileId) as
            | { tree_id: number; content: string | Buffer | null; metadata_json: string | null }
            | undefined
          if (existing !== undefined) {
            let existingContent: string | null
            try { existingContent = decodeContent(existing.content) } catch { existingContent = null }
            // Ruled 2026-07-31 (replace-when-stump): importing an archive
            // whose node still lives in this lane as a demoted stump
            // RESTORES the full row — the demotion archive's whole
            // recovery path. A handoff never restores: its rows are
            // marked, and a teammate's file is not this store's archive.
            const isStump = !handoff && existing.tree_id === this.treeId && existingContent !== null &&
              parseMeta(existing.metadata_json)?.['_demoted'] === true && content.length > existingContent.length
            if (isStump) {
              // updateNode re-stamps the arbiter columns from the restored
              // content and drops the stump's now-stale window anchors,
              // all in this transaction (amendment 8).
              this.persistence.updateNode(this.persistedNode(fileId, content, n, meta, sourceLabel, createdAt, now, opts))
              if (dedupClassOf(sourceLabel, meta) === 'auto') {
                this.persistence.upsertAnchor(this.treeId, anchorKeyOf(meta), fp, fileId, createdAt)
              }
              importedCount++
              continue
            }
            if (existingContent === content || (existingContent !== null && withoutKeptNote(claimed, existingContent) === content)) alreadyPresent++
            else idConflicts++
            continue
          }
          if (carried.has(fileId)) { alreadyPresent++; continue }
        } else if (
          this.isDuplicateInStore(fp, sourceLabel, meta, createdAt)
          || (isCuratedNoteClass(dedupClassOf(sourceLabel, meta)) && curatedAnywhere.get(fp) !== undefined)
        ) {
          // Content is the check only where the file carries no identity
          // (D164): content alone cannot tell a repeat from a second
          // observation, which is the merge defect of 2026-10-05.
          alreadyPresent++
          continue
        }
        // D1784: a file that carries a compaction's summary a second time,
        // under another id, lands it once.
        if (this.compactionSummaryHeld(this.treeId, fp, landed, true) !== undefined) {
          alreadyPresent++
          continue
        }
        const nodeId = fileId ?? randomUUID().replace(/-/g, '')
        if (!this.persistence.insertNode(this.treeId, this.persistedNode(nodeId, content, n, meta, sourceLabel, createdAt, now, opts))) {
          // The curated index refused a twin: a plain import into a lane
          // that already holds the same curated content. Never a handoff,
          // whose lane the index leaves out (D221): there identity alone
          // decides. Present by content, structurally — never a failure.
          alreadyPresent++
          continue
        }
        if (dedupClassOf(sourceLabel, meta) === 'auto') {
          this.persistence.upsertAnchor(this.treeId, anchorKeyOf(meta), fp, nodeId, createdAt)
        }
        importedCount++
      }
      // An archive's held client events and workflow launches (T4): a
      // plain import is the archive restore (M6, D48), so they land, each
      // once, as its rows do. A handoff never restores them, its file being
      // another store's word, and says how many it left.
      const heldRows = Array.isArray(parsed['held_events']) ? parsed['held_events'] : []
      const launchRows = Array.isArray(parsed['workflow_launches']) ? parsed['workflow_launches'] : []
      if (handoff) heldNotRestored = heldRows.length + launchRows.length
      else if (heldRows.length + launchRows.length > 0) heldRestored = restoreArchivedHeldRows(this.db, heldRows, launchRows)
    })
    return {
      importedCount, label, alreadyPresent, idConflicts, skippedEmpty, skippedMalformed,
      ...(handoff ? { sender: handoff.sender, claimsArchivedSessions: claimsArchived } : {}),
      ...(heldRestored ? { heldRestored } : {}),
      ...(heldNotRestored > 0 ? { heldNotRestored } : {}),
    }
  }

  private persistedNode(
    nodeId: string, content: string, n: Record<string, unknown>, meta: Record<string, unknown> | null,
    sourceLabel: string | null, createdAt: number, now: number,
    opts?: { readOnly?: boolean; handoff?: unknown },
  ): PersistedNode {
    // The handoff door's row columns are the importer's (D165): read-only
    // as the importer chose (default true, the tool's default), never
    // decay-exempt, the default utility — whatever the file claims.
    const handoff = opts?.handoff !== undefined
    return {
      nodeId,
      treeId: this.treeId,
      parentId: null,
      depth: 0,
      isLeaf: true,
      content,
      summary: String(n['summary'] ?? ''),
      createdAt,
      updatedAt: Number(n['updatedAt'] ?? now),
      summaryStale: false,
      readOnly: handoff ? (opts?.readOnly ?? true) : opts?.readOnly ?? Boolean(n['readOnly']),
      decayExempt: handoff ? false : Boolean(n['decayExempt']),
      utilityScore: handoff ? 0.5 : Number(n['utilityScore'] ?? 0.5),
      sourceLabel,
      metadata: meta,
    }
  }

  /**
   * THE copy body, shared by the namespace merge and the store merge
   * (docs/project-identity.md §5: "generalize the row-reader to accept a
   * source outside the current namespace, and keep the copy body
   * byte-identical"). Every divergence between the two callers is a
   * parameter here, so the reviewed path stays one path.
   *
   * `preserveIds` (O1/A8) turns the cross-store semantics on: the source
   * `node_id` is kept, and its presence in the destination tree is
   * checked FIRST — ahead of the content predicate, whose
   * fingerprint-based answer D2 already calls unreliable. That ordering
   * is what makes a re-run import exactly zero rather than approximately
   * zero. Within one store the ids are freshly minted and cannot
   * collide, so the namespace merge leaves the check off and its
   * behaviour is unchanged.
   *
   * Runs inside the caller's transaction.
   */
  private copyRowsInto(
    treeId: number,
    rows: Array<NodeRow & {
      node_id: string
      read_only: number; decay_exempt: number; decay_rate: number | null; utility_score: number
    }>,
    opts: {
      label: string
      sourceNamespace: string
      /** D3: for a cross-STORE merge the meaningful provenance is the
       *  source store, not its namespace. Absent for a namespace merge. */
      sourceStore?: string
      readOnly?: boolean
      preserveIds: boolean
      /** D1175: the ids of the source's rows (its namespace whole, even
       *  when the merge copies one row of it). */
      sourceIds: ReadonlySet<string>
    },
  ): MergeCounts {
    const now = Date.now() / 1000
    let imported = 0
    let skippedDuplicate = 0
    let skippedExistingId = 0
    let skippedIdConflict = 0
    let skippedUndecodable = 0
    let skippedEmpty = 0
    // D144: idempotence by IDENTITY for the namespace merge. Ids are
    // freshly minted here, so the id check above cannot serve; instead
    // every copy carries `_merged_from_node_id`, and the set of source
    // ids already carried into this tree is consulted BEFORE the content
    // predicate. The predicate alone cannot tell "already carried across"
    // from "a second observation": the auto-capture anchor is one row per
    // (session, fingerprint), so two legitimate same-session occurrences
    // further apart than the dedup window flipped it on every run and
    // both re-imported each time (verified 2026-10-05, two frozen copies
    // per run). The cross-store merge keeps its ids and needs none of
    // this, so the set stays empty there and the path is unchanged.
    const carried = new Set<string>()
    // D1175: the rows here that are copies of a row of this source, by
    // their id here: a store merge keeps the source's ids; a namespace
    // merge's copy points back to its source row (D144).
    const ofSource = new Set<string>(opts.preserveIds ? opts.sourceIds : [])
    if (!opts.preserveIds) {
      const pointers = this.db
        .prepare(
          "SELECT node_id AS id, json_extract(metadata_json, '$._merged_from_node_id') AS src FROM nodes " +
            "WHERE tree_id = ? AND json_extract(metadata_json, '$._merged_from_node_id') IS NOT NULL",
        )
        .all(treeId) as Array<{ id: string; src: string }>
      for (const p of pointers) {
        carried.add(p.src)
        if (opts.sourceIds.has(p.src)) ofSource.add(p.id)
      }
    }
    // D1175: the rows this merge has copied in, by their id here.
    const copiedHere = new Set<string>()
    const keptApart = (id: string): boolean => copiedHere.has(id) || ofSource.has(id)
    const workflowCloseRows = new Set<string>()
    {
      const viaOf = new Map<string, boolean>()
      const parsed = rows.map((r) => ({ r, m: parseMeta(r.metadata_json) }))
      for (const { m } of parsed) if (m?.['kind'] === RUN_OPEN_KIND && typeof m['run'] === 'string' && m[OPENED_VIA_KEY] === OPENED_VIA_WORKFLOW) viaOf.set(m['run'], true)
      for (const { r, m } of parsed) {
        if (m?.['kind'] !== RUN_CLOSE_KIND || typeof m['run'] !== 'string') continue
        if (viaOf.get(m['run']) === true || isWorkflowRun(this.db, treeId, m['run'])) workflowCloseRows.add(r.node_id)
      }
    }
    for (const r of rows) {
      // D542, D543, D652: a close of a workflow's run that another namespace
      // or store holds ends nothing here. Copied into a lane that is no
      // handoff lane it would hide the run from the packet, the status and
      // the doctor and leave the result's own close unwritten, so it is not
      // copied (choice 2: counted with the duplicates, which keeps the
      // disclosed counts summing to the source's).
      if (workflowCloseRows.has(r.node_id)) { skippedDuplicate++; continue }
      if (!opts.preserveIds && carried.has(r.node_id)) {
        // Present by back-pointer: the same idempotent class the
        // cross-store merge counts as present-by-id, so it shares the
        // bucket and the H5 reconciliation holds unchanged.
        skippedExistingId++
        continue
      }
      // H2: a v24 store can hold a row `decodeContent` cannot read (024's
      // own log expects them), and the throw used to abort the whole merge
      // with a raw stack AFTER backups were written. Skip the row, count
      // it, and let the rest of the merge land.
      let content: string
      try {
        content = decodeContent(r.content as unknown as string | Buffer | null)
      } catch {
        skippedUndecodable++
        continue
      }
      // H5: an empty-content row used to vanish uncounted, so the disclosed
      // numbers did not sum to srcTotal. It is a skip like any other.
      if (!content) { skippedEmpty++; continue }
      const fp = contentFingerprint(content)
      const meta = parseMeta(r.metadata_json)
      const nodeId = opts.preserveIds ? r.node_id : randomUUID().replace(/-/g, '')
      // A8: the preserved id is the idempotence key and it is consulted
      // BEFORE the content predicate. A row already carried across is
      // present by id, and saying so as its own count keeps a re-run's
      // zero distinguishable from a dedup collapse.
      if (opts.preserveIds) {
        const existing = this.db
          .prepare('SELECT content FROM nodes WHERE node_id = ?')
          .get(nodeId) as { content: string | Buffer | null } | undefined
        if (existing !== undefined) {
          // H1: the id is present, but is it the SAME row? An id already
          // carried across holds identical content — the idempotent case,
          // counted as already-present. A DIFFERENT content under that id
          // means a distinct row wears it (id reuse across foreign stores):
          // report it as an id conflict, the one skip class that means
          // possible divergence, and never overwrite the destination.
          let sameContent: boolean
          try {
            sameContent = decodeContent(existing.content) === content
          } catch {
            // The destination row cannot be read to compare — treat as a
            // conflict, since idempotence cannot be proven.
            sameContent = false
          }
          if (sameContent) skippedExistingId++
          else skippedIdConflict++
          continue
        }
      }
      if (this.isDuplicateInTree(treeId, fp, r.source_label, meta, r.created_at, keptApart)) {
        skippedDuplicate++
        continue
      }
      // Protection travels with the row: a decay-exempt or read-only source
      // entry stays exempt in the trunk — merging must never turn a
      // protected finding into demotable bulk. `opts.readOnly` can only
      // ADD protection (merge-as-frozen), never remove it. Provenance:
      // rows written through a server already carry `_namespace`; stamp
      // library-written rows with their source namespace so merged
      // provenance is filterable either way.
      // The tool schema says the label is recorded ON the merged entries,
      // not just echoed in the response (round-2 review, R3).
      // D1619: a merge lands a row of a client kind, or an untyped
      // subagent's summary, as an import does: a side call, refs dropped.
      const metadata: Record<string, unknown> = { ...carriedIn(landsAsSideCall(meta) ? asSideCall(meta!) : meta), _merge_label: opts.label }
      if (metadata['_namespace'] === undefined) metadata['_namespace'] = opts.sourceNamespace
      if (opts.sourceStore !== undefined) metadata['_merge_source_store'] = opts.sourceStore
      // D144: the pointer back to the source entry — what makes the next
      // run exactly zero, and what a supersession could one day chase.
      if (!opts.preserveIds) metadata['_merged_from_node_id'] = r.node_id
      const node: PersistedNode = {
        nodeId, treeId, parentId: null, depth: 0, isLeaf: true,
        content, summary: r.summary,
        createdAt: r.created_at, updatedAt: now, summaryStale: false,
        readOnly: (opts.readOnly ?? false) || r.read_only !== 0,
        decayExempt: r.decay_exempt !== 0,
        decayRate: r.decay_rate ?? undefined,
        utilityScore: r.utility_score,
        sourceLabel: r.source_label, metadata,
      }
      // The curated unique index refused a twin the predicate above did
      // not see (a same-run duplicate resolved mid-loop). Same outcome as
      // the predicate's skip, so it counts the same way.
      if (!this.persistence.insertNode(treeId, node)) { skippedDuplicate++; continue }
      if (dedupClassOf(r.source_label, meta) === 'auto') {
        this.persistence.upsertAnchor(treeId, anchorKeyOf(meta), fp, nodeId, r.created_at)
      }
      copiedHere.add(nodeId)
      if (!opts.preserveIds) carried.add(r.node_id)
      imported++
    }
    return {
      imported, skippedDuplicate, skippedExistingId, skippedIdConflict,
      skippedUndecodable, skippedEmpty, srcTotal: rows.length,
    }
  }

  mergeFromNamespace(
    sourceNamespace: string,
    opts: { label: string; nodeId?: string; readOnly?: boolean },
  ): {
    importedCount: number; label: string; sourceNamespace: string; replaced: boolean
    /** A7/§5.3: a run that dropped half its input to the dedup predicate
     *  used to look identical to a clean one. Additive. */
    skippedDuplicate: number
    /** D144: entries already carried into this namespace by an earlier
     *  merge, found by their back-pointer. A re-run's zero reads as "all
     *  present", not as "nothing to merge". Additive. */
    skippedAlreadyMerged: number
  } {
    this.ensureOpen()
    if (sourceNamespace === this.namespace) {
      throw new Error(`Source namespace '${sourceNamespace}' is the current namespace`)
    }
    let counts: MergeCounts = {
      imported: 0, skippedDuplicate: 0, skippedExistingId: 0, skippedIdConflict: 0,
      skippedUndecodable: 0, skippedEmpty: 0, srcTotal: 0,
    }
    // One transaction, same discipline as importJson: a mid-loop failure
    // must not commit a partial branch (round-3 review, S7 — dedup state
    // now rolls back with the transaction itself). The source READ sits
    // inside the same transaction (C2, design note): another process —
    // the drain owner, or the source namespace's own tool server — may be
    // writing the source tree, and the read, the dedup re-checks, and the
    // copy must all see one consistent view; immediate mode takes the
    // write lock up front, so that view cannot be invalidated mid-merge.
    this.db.transaction(() => {
    // opts.nodeId scopes the merge to one source entry — the tool schema
    // has promised this since the surface landed; the filter was silently
    // missing (round-2 review, R3).
    const rows = this.db
      .prepare(
        'SELECT n.node_id, n.content, n.summary, n.created_at, n.source_label, n.metadata_json, ' +
          'n.read_only, n.decay_exempt, n.decay_rate, n.utility_score ' +
          'FROM nodes n JOIN trees t ON t.tree_id = n.tree_id ' +
          'WHERE t.namespace = ? AND t.ensemble_index = 0' +
          (opts.nodeId !== undefined ? ' AND n.node_id = ?' : '') +
          // Owner ruling 15: copied in the order of capture (the store's
          // rowid order, which is its numbers' order and places a row with
          // no number where it was written), so this tree's numbers keep
          // the source's order at every instant.
          ` ORDER BY ${captureOrder('ASC', 'n.')}`,
      )
      .all(...(opts.nodeId !== undefined ? [sourceNamespace, opts.nodeId] : [sourceNamespace])) as unknown as Array<
        NodeRow & {
          node_id: string
          read_only: number; decay_exempt: number; decay_rate: number | null; utility_score: number
        }
      >
    if (opts.nodeId !== undefined && rows.length === 0) {
      throw new Error(`Node '${opts.nodeId}' not found in namespace '${sourceNamespace}'`)
    }
    const sourceIds = new Set(
      opts.nodeId === undefined
        ? rows.map((r) => r.node_id)
        : (this.db
          .prepare('SELECT n.node_id FROM nodes n JOIN trees t ON t.tree_id = n.tree_id WHERE t.namespace = ? AND t.ensemble_index = 0')
          .all(sourceNamespace) as Array<{ node_id: string }>).map((r) => r.node_id),
    )
    counts = this.copyRowsInto(this.treeId, rows, {
      label: opts.label,
      sourceNamespace,
      ...(opts.readOnly !== undefined ? { readOnly: opts.readOnly } : {}),
      preserveIds: false,
      sourceIds,
    })
    })
    return {
      importedCount: counts.imported, label: opts.label, sourceNamespace, replaced: false,
      skippedDuplicate: counts.skippedDuplicate,
      skippedAlreadyMerged: counts.skippedExistingId,
    }
  }

  /**
   * Copy EVERY namespace of an ATTACHed source store into this store
   * (docs/project-identity.md §5, §5.1, §11c F3).
   *
   * The caller has already ATTACHed the source database under `alias` on
   * this same connection and holds the `drain` lease on this store (A4).
   * One connection means the transaction discipline of the namespace
   * merge carries over unchanged; the whole cross-namespace copy runs in
   * ONE immediate transaction, so the reads, the dedup re-checks and the
   * writes all see one view.
   *
   * Atomicity across attached databases: SQLite does NOT provide it in
   * WAL mode, and this does not need it — the source is only READ and
   * only this database is written, so the single-database atomicity the
   * namespace merge already relies on is exactly the guarantee required.
   * Do not "fix" this into a two-database commit; there isn't one.
   *
   * A5 (measured under better-sqlite3 13.0.2 / SQLite 3.53.4 at build
   * time, when the driver was not built with SQLITE_OPEN_URI and
   * `ATTACH 'file:…?mode=ro'` failed outright; node:sqlite honours `file:`
   * URIs (D278), but this merge still attaches by plain path, and a plain
   * ATTACH is read-WRITE). `PRAGMA query_only`
   * cannot stand in — it is connection-wide and would block the writes to
   * THIS database too. So read-only is a property of this code, not of
   * the handle: nothing below ever names `<alias>.` on the left of a
   * write, and the guarantee the user is given comes from the drain lease
   * and the mandatory backups instead (§11c A5). A statement writing
   * through the alias would compile and run — that is the hazard this
   * paragraph exists to fence.
   */
  mergeFromAttachedStore(
    opts: { alias?: string; label: string; sourceStore: string; readOnly?: boolean },
  ): { perNamespace: NamespaceCounts[]; label: string; sourceStore: string } {
    this.ensureOpen()
    const alias = opts.alias ?? MERGE_SRC_ALIAS
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(alias)) throw new Error(`Unsafe attach alias '${alias}'`)
    const perNamespace: NamespaceCounts[] = []
    this.db.transaction(() => {
      const read = this.db.prepare(
        'SELECT n.node_id, n.content, n.summary, n.created_at, n.source_label, n.metadata_json, ' +
          'n.read_only, n.decay_exempt, n.decay_rate, n.utility_score ' +
          `FROM ${alias}.nodes n JOIN ${alias}.trees t ON t.tree_id = n.tree_id ` +
          'WHERE t.namespace = ? AND t.ensemble_index = 0' +
          // Owner ruling 15: in the source store's order of capture, its
          // rowid order, which is its numbers' order (capture-seq.ts).
          ` ORDER BY ${captureOrder('ASC', 'n.')}`,
      )
      // F3: once per SOURCE namespace, into the same-named namespace of
      // this store, created when missing. Copying only 'project' would
      // silently drop a predecessor's agent lanes.
      for (const namespace of attachedNamespaces(this.db, alias)) {
        const treeId = this.persistence.ensureTree(0, namespace)
        const rows = read.all(namespace) as unknown as Array<
          NodeRow & {
            node_id: string
            read_only: number; decay_exempt: number; decay_rate: number | null; utility_score: number
          }
        >
        const counts = this.copyRowsInto(treeId, rows, {
          label: opts.label,
          sourceNamespace: namespace,
          sourceStore: opts.sourceStore,
          ...(opts.readOnly !== undefined ? { readOnly: opts.readOnly } : {}),
          preserveIds: true,
          sourceIds: new Set(rows.map((r) => r.node_id)),
        })
        perNamespace.push({ namespace, ...counts })
      }
    })
    return { perNamespace, label: opts.label, sourceStore: opts.sourceStore }
  }

  clear(): { cleared: boolean; previousNodeCount: number } {
    this.ensureOpen()
    const rows = this.allRows()
    // One transaction (G2): a crash mid-clear must not leave a
    // half-emptied namespace — all rows, their FTS entries, and (via the
    // FK cascade) their window anchors go together or not at all.
    this.db.transaction(() => {
      for (const r of rows) this.persistence.deleteNode(r.node_id)
    })
    this.unshrinkable.clear()
    if (rows.length > 0) this.maybeVacuum()
    return { cleared: true, previousNodeCount: rows.length }
  }

  // ── Retention (D6: session-count primary, entry-count safety net) ────
  /**
   * Hard-delete auto-capture beyond the session/entry bounds, then (C3)
   * demote oldest-first non-protected rows back to their index text when
   * the store-byte budget is still exceeded. Protected (authored /
   * decay-exempt / read-only / resume-pointer) nodes are never touched by
   * either step, nor is a run's own row (a leg's summary row among them)
   * whatever its label says (isRunAuthored). A leg's door rows (first
   * moment, send-back) are capture: archived with their session under the
   * cap, and demoted with the tool bulk over the budget (D339).
   */
  retentionSweep(): { evicted: number; demoted: number } {
    this.ensureOpen()
    this.insertsSinceSweep = 0
    // Sweeps lease at fire time (amendment 7): the trigger is the 50th
    // insert in WHICHEVER process inserts, and library writers hold no
    // standing role — so the sweep itself must take sweep:<namespace>
    // or skip. Refusal is not an error: another process is already
    // sweeping this namespace, and the next trigger retries. The
    // archive-then-delete interleaving below was designed for one
    // sweeper per namespace; leasing is cheaper than a two-sweeper
    // interleaving audit (store-as-arbiter §3).
    const lease = (this.leaseClient ??= new LeaseClient(this.db, { pid: process.pid, host: hostname(), label: `sweep:${this.namespace}` }))
    return this.retentionSweepUnderLease(lease)
  }

  /** Heartbeat the sweep lease and report whether it is still ours.
   *  ONE primitive for the renew-then-check protocol (pass-2 review
   *  2026-08-15: three verbatim copies invited a fourth long phase to
   *  copy the renew line without the check, resurrecting the
   *  two-sweeper interleaving) — FAIL-CLOSED via renewStrict (pass-3:
   *  a thrown renew is evidence of a competing writer, not a
   *  go-ahead). The lease is threaded, not re-read from the field, so
   *  the compiler proves every sweep phase runs under one. */
  private sweepLeaseHeld(lease: LeaseClient, context: string, extra: Record<string, unknown> = {}): boolean {
    if (lease.renewStrict(`sweep:${this.namespace}`)) return true
    dbg('retention', `sweep lease not provably held ${context} — aborting the remainder`, extra)
    return false
  }

  private retentionSweepUnderLease(lease: LeaseClient): { evicted: number; demoted: number } {
    try {
      lease.tryAcquire(`sweep:${this.namespace}`, SWEEP_LEASE_TTL_SECS)
    } catch {
      // ANY acquisition failure skips the sweep — a held lease, a busy
      // store, anything. The sweep is amortized housekeeping riding a
      // user's insert(): that insert has already committed, and it must
      // never surface a failure for work it did not ask for (G4 review,
      // finding 3). The next trigger retries.
      return { evicted: 0, demoted: 0 }
    }
    try {
      // The sweep blocks the event loop; give the owning process's
      // interval-renewed leases their full TTL of headroom first.
      try { this.maintenanceHeartbeat?.() } catch { /* best-effort */ }
      // D802 (fold-memory.ts): the folds no echo can settle any more, past
      // the echo window, judged as read and the store's memory of them
      // cleared. Housekeeping like the rest: a failure skips it.
      this.removeStaleArchiveTemps()
      try { this.persistence.expireFoldMemories() } catch (err) { dbg('retention', 'fold memory expiry failed', { error: err instanceof Error ? err.message : String(err) }) }
      return this.runRetentionSweep(lease)
    } finally {
      try {
        lease.release(`sweep:${this.namespace}`)
      } catch {
        /* TTL expiry reclaims it */
      }
    }
  }

  private runRetentionSweep(lease: LeaseClient): { evicted: number; demoted: number } {
    // 0. A workflow run's captured tool calls make room first (D579, D645):
    //    before any older session is moved out and before anything is
    //    shrunk, and never its summaries, which are curated (no auto-capture
    //    label) and stay.
    const runCalls = this.archiveRunCallsForRoom(lease)
    if (runCalls === null) return { evicted: 0, demoted: 0 }
    const rows = this.db
      .prepare(
        'SELECT node_id, content, created_at, metadata_json, source_label ' +
          ', decay_exempt, read_only, session_key, relied_count FROM nodes WHERE tree_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(this.treeId) as unknown as Array<NodeRow & { decay_exempt: number; read_only: number; session_key: string | null; relied_count: number }>

    const evictable = rows.filter(
      (r) => !isProtected(parseMeta(r.metadata_json), r.source_label, r.decay_exempt !== 0, r.read_only !== 0),
    )

    // Group evictable rows by session; sessions ordered by their LATEST
    // entry (newest activity last). Eviction is whole-session only —
    // fragments would hole the conversation-window fabric.
    const bySession = new Map<string, Array<(typeof evictable)[number]>>()
    const sessionLatest = new Map<string, number>()
    for (const r of evictable) {
      const s = resolveSessionKey(r.session_key, () => parseMeta(r.metadata_json))
      const list = bySession.get(s) ?? []
      list.push(r)
      bySession.set(s, list)
      // A handoff lane's created_at is the SENDER's clock (D184), which
      // may run ahead of this machine's: it is ordered by when this store
      // imported it, the one moment this store's own clock wrote. A date no
      // calendar holds, in a restored archive, orders nothing (D1889): as the
      // newest it would move this machine's present session out.
      const at = s.startsWith(HANDOFF_LANE_PREFIX)
        ? Number(parseMeta(r.metadata_json)?.['_handoff_imported_at'] ?? r.created_at)
        : onCalendar(r.created_at) ? r.created_at : 0
      sessionLatest.set(s, Math.max(sessionLatest.get(s) ?? 0, at))
    }
    const sessionsNewestFirst = [...sessionLatest.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0])

    // Reliance score (ruling 2026-07-23, option c): a session scores by
    // its most-relied-on entry, where reliance is single-entry EXPORTS —
    // the counter exportJson keeps — never query hits. Scored over ALL of
    // the session's rows: a protected row's reliance still speaks for its
    // session. Advisory data under sweep-lease singularity (G4) —
    // a metadata read-modify-write elsewhere may clobber a concurrent
    // bump in exotic multi-process states, and the ordering tolerates
    // that; it never claims counter-grade precision.
    const sessionReliance = new Map<string, number>()
    for (const r of rows) {
      const s = resolveSessionKey(r.session_key, () => parseMeta(r.metadata_json))
      if (!bySession.has(s)) continue
      // The relied_count COLUMN is the truth (G5): backfilled through
      // reliedCountOf's finite guard (foreign junk scored 0, never NaN —
      // a NaN here makes the sort comparator non-transitive, third-pass
      // review) and dual-written by every bump since. No metadata parse
      // on this path anymore.
      const count = r.relied_count
      sessionReliance.set(s, Math.max(sessionReliance.get(s) ?? 0, count))
    }

    // Eviction order: least-relied-on first, oldest first among equals —
    // frequently relied-on history evicts LAST. Frequency only REORDERS
    // (a relied-on session still goes when the caps demand it); the
    // newest session never appears here at all — its protection is
    // absolute, not a score. With no reliance data every score is 0 and
    // this is exactly the old oldest-first order.
    // A handoff lane is never the present session (D221): the newest is
    // the newest of this store's own lanes, and a handoff lane, however
    // recent its import, stays in the eviction order.
    const newest = sessionsNewestFirst.find((s) => !s.startsWith(HANDOFF_LANE_PREFIX)) ?? sessionsNewestFirst[0]
    const evictionOrder = sessionsNewestFirst
      .filter((s) => s !== newest)
      .sort((a, b) =>
        (sessionReliance.get(a) ?? 0) - (sessionReliance.get(b) ?? 0)
        || sessionLatest.get(a)! - sessionLatest.get(b)!)

    // 1. Session-count: evict down to the most-defensible N sessions.
    //    The newest session is never evicted — the charter clause is
    //    unconditional, so even maxSessions: 0 keeps the present.
    const evictCount = Math.max(0, sessionsNewestFirst.length - Math.max(1, this.maxSessions))
    const evictSessions = new Set(evictionOrder.slice(0, evictCount))

    // 2. Entry-count safety net — whole sessions here too (the old
    //    oldest-first ENTRY cap fragmented sessions, violating the charter's
    //    never-fragments clause): keep peeling down the eviction order until
    //    the remaining entry count fits. The newest session is never
    //    evicted, even when it alone exceeds the cap — the over-budget
    //    condition is reported, never resolved by destroying the present.
    let remaining = sessionsNewestFirst
      .filter((s) => !evictSessions.has(s))
      .reduce((n, s) => n + bySession.get(s)!.length, 0)
    for (const s of evictionOrder) {
      if (remaining <= this.maxAutoEntries) break
      if (evictSessions.has(s)) continue
      evictSessions.add(s)
      remaining -= bySession.get(s)!.length
    }

    // 3. Archive → tombstone → delete, per session, oldest first. The
    //    ordering is load-bearing (the charter's over-honest crash rule):
    //    the archive file is written and fsynced BEFORE the tombstone and
    //    deletion commit — atomically, so a crash anywhere leaves either
    //    the session intact (possibly with a redundant archive) or fully
    //    archived+tombstoned. Without an archive destination the valve
    //    refuses to evict: the store never destroys what it cannot archive.
    let evicted = 0
    if (evictSessions.size > 0 && this.archiveDir !== null) {
      for (const s of [...sessionsNewestFirst].reverse()) {
        if (!evictSessions.has(s)) continue
        const sessionRows = bySession.get(s)!
        // Archive the EXACT rows the delete below removes — by node id,
        // never by re-matching the session key: JS grouping stringifies
        // metadata session ids, SQL comparison does not, and a numeric
        // session_id once produced an empty archive under a tombstone
        // that claimed otherwise (round-3 review, S2).
        // A session's held events (D519, D607) leave with it, archived in
        // the same file and deleted in the same transaction: the client
        // session the rows name and any client session a worker's rows
        // keep beside it.
        const clientSessions = [...new Set([s, ...sessionRows.map((r) => parseMeta(r.metadata_json)?.['_client_session_id']).filter((x): x is string => typeof x === 'string')])]
        const held = heldEventsOfSessions(this.db, clientSessions)
        // Its workflow launches that have ended (W1); one still joinable
        // stays, as the registry's rows do: its run may go on in a session
        // that continues this one across a /clear.
        // A launch another connection relists or revives between the
        // archive and the delete is not taken (D954): the delete's own
        // transaction rechecks, and a changed one sends the session round
        // again with the archive rebuilt, a few times at most.
        let done = false
        for (let attempt = 0; attempt < 3 && !done; attempt++) {
          const launches = endedLaunchesOfSessions(this.db, clientSessions, this.launchGate())
          const archivePath = this.writeNodesArchive(s, sessionRows.map((r) => r.node_id), { held_events: held, workflow_launches: launches })
          // Long sweeps must outlive their lease honestly: heartbeat per
          // victim session so a >TTL sweep cannot be joined by a second
          // sweeper mid-interleaving (G4 review, finding 4). renewAll
          // swallows per-role errors — a failed heartbeat never fails the
          // sweep — but a LOST role must abort it (release-diff review
          // 2026-08-15): renewAll drops a role another holder now owns,
          // and continuing to archive and delete beside that successor is
          // exactly the two-sweeper interleaving the lease exists to
          // exclude. The committed victims stand; the rest wait for the
          // next trigger.
          if (!this.sweepLeaseHeld(lease, 'mid-eviction', { evicted })) return { evicted, demoted: 0 }
          done = this.db.transaction(() => {
            if (!this.launchesStillAsArchived(launches)) return false
            this.insertTombstone(s, sessionRows, archivePath, held.length)
            for (const h of held) this.db.prepare(`DELETE FROM ${HELD_EVENTS_TABLE} WHERE id = ?`).run(h['id'] as number)
            for (const l of launches) this.db.prepare('DELETE FROM workflow_launches WHERE task_id = ?').run(l['task_id'] as string)
            // Dedup state follows the rows out in this same transaction
            // (G2): the curated index entries and — via the FK cascade —
            // the window anchors, so no post-commit window exists where a
            // stale entry could make the archive re-import skip its
            // bulkiest rows (round-3, S1), and no per-row content decode.
            for (const r of sessionRows) this.persistence.deleteNode(r.node_id)
            return true
          })
          // Nothing points at the archive of a round that deleted nothing.
          if (!done) { try { unlinkSync(archivePath) } catch { /* a redundant archive is harmless */ } }
        }
        if (!done) continue
        evicted += sessionRows.length
      }
    }

    // 4. What no session takes with it (T1, W1, W2): held events and ended
    //    workflow launches whose session is no row's session in any tree.
    //    Run from whichever namespace's sweep comes first, once per
    //    STRANDED_SWEEP_EVERY_SECS for the whole store (its moment kept in
    //    store_config), under a store-wide lease, so N namespaces sweep it
    //    once. The cutoff is the later of two moments: the latest activity
    //    of the oldest session the store keeps, any row of any class in any
    //    tree counting as kept (a handoff lane's moment is its sender's, so
    //    those are left out), and STRANDED_MAX_AGE_SECS before now; a store
    //    keeping no session has the fixed age alone. Archived, then
    //    deleted, as a session is. What stays: held events and launches
    //    newer than the cutoff, a launch the gate keeps (launchGate), and
    //    everything in a store with no archive destination.
    if (this.archiveDir !== null) {
      const swept = this.sweepStranded(lease)
      if (swept === 'lease-lost') return { evicted, demoted: 0 }
    }

    evicted += runCalls
    if (!this.sweepLeaseHeld(lease, 'before demotion', { evicted })) return { evicted, demoted: 0 }
    const demoted = this.demoteOverBudget(lease)
    // Demotion can free far more than eviction (C4 tails are the bulk of
    // the store) — the reclaim check must see both.
    if (evicted > 0 || demoted > 0) this.maybeVacuum()
    return { evicted, demoted }
  }

  /**
   * Step 0 of the sweep (D579, D645): while the store is over its count of
   * auto-captured entries or over its byte budget, the captured tool calls
   * of a workflow run are moved out whole, run by run: the finished runs
   * first, oldest result first; then, for the count of entries alone (D645,
   * "while the workflow runs or after it"), a run still open, oldest launch
   * first. A run's calls are written to an archive (fsynced), then a
   * tombstone naming the run and the archive is written and the calls are
   * deleted in one transaction, as a session is evicted (D55). Its
   * summaries, its open and close rows and every curated row stay: they are
   * never auto-capture. Returns how many rows were moved out, or null when
   * the sweep's lease was lost (the sweep stops).
   */
  private archiveRunCallsForRoom(lease: LeaseClient): number | null {
    if (this.archiveDir === null) return 0
    let runs: Array<{ run: string; finished: number; at: number }>
    try {
      runs = this.db.prepare(
        'SELECT run, MIN(ended_at IS NOT NULL) AS finished, COALESCE(MAX(ended_at), MIN(launched_at)) AS at FROM workflow_launches GROUP BY run',
      ).all() as unknown as Array<{ run: string; finished: number; at: number }>
    } catch { return 0 } // a store with no launches table holds no run
    if (runs.length === 0) return 0
    const calls = this.db.prepare(
      'SELECT node_id, created_at, metadata_json, source_label, decay_exempt, read_only, LENGTH(CAST(content AS BLOB)) AS bytes, '
        + "json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE tree_id = ? AND source_label = 'auto-capture' "
        + "AND json_extract(metadata_json, '$._writer_run') IS NOT NULL AND json_extract(metadata_json, '$.tool_name') IS NOT NULL ORDER BY created_at ASC, rowid ASC",
    ).all(this.treeId) as unknown as Array<{ node_id: string; created_at: number; metadata_json: string | null; source_label: string | null; decay_exempt: number; read_only: number; bytes: number; run: string }>
    const byRun = new Map<string, typeof calls>()
    for (const c of calls) {
      if (isProtected(parseMeta(c.metadata_json), c.source_label, c.decay_exempt !== 0, c.read_only !== 0)) continue
      byRun.set(c.run, [...(byRun.get(c.run) ?? []), c])
    }
    if (byRun.size === 0) return 0
    // The pressure: the auto-captured entries past the count kept (the entry
    // net's count, every session's), and the bytes past the budget.
    const auto = this.db.prepare("SELECT metadata_json, source_label, decay_exempt, read_only FROM nodes WHERE tree_id = ? AND source_label = 'auto-capture'")
      .all(this.treeId) as unknown as Array<{ metadata_json: string | null; source_label: string | null; decay_exempt: number; read_only: number }>
    let overEntries = auto.filter((r) => !isProtected(parseMeta(r.metadata_json), r.source_label, r.decay_exempt !== 0, r.read_only !== 0)).length - this.maxAutoEntries
    const bytes = this.db.prepare('SELECT SUM(LENGTH(CAST(content AS BLOB))) AS total FROM nodes WHERE tree_id = ?').get(this.treeId) as { total: number | null }
    let overBytes = (bytes.total ?? 0) + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE) - this.maxStoreBytes
    if (overEntries <= 0 && overBytes <= 0) return 0
    const order = [...runs].sort((a, b) => (b.finished - a.finished) || (a.at - b.at))
    let moved = 0
    for (const r of order) {
      if (overEntries <= 0 && overBytes <= 0) break
      // A run still open makes room only for the count of entries (D645).
      if (r.finished !== 1 && overEntries <= 0) continue
      const victims = byRun.get(r.run)
      if (!victims || victims.length === 0) continue
      const why = overEntries > 0 ? 'the store was past the number of auto-captured entries it keeps' : 'the store was over its byte budget'
      const path = this.writeNodesArchive(`workflow-run-${r.run}`, victims.map((v) => v.node_id))
      if (!this.sweepLeaseHeld(lease, 'before a run\'s captured calls move out', { run: r.run })) return null
      this.db.transaction(() => {
        this.insertRunTombstone(r.run, victims, path, why)
        for (const v of victims) this.persistence.deleteNode(v.node_id)
      })
      dbg('retention', 'a workflow run\'s captured tool calls archived', { run: r.run, rows: victims.length, path })
      moved += victims.length
      overEntries -= victims.length
      overBytes -= victims.reduce((n, v) => n + v.bytes, 0)
    }
    return moved
  }

  /** The tombstone of a run's captured tool calls moved out (D579, D592):
   *  an ordinary curated entry, as a session's is (insertTombstone), naming
   *  the run, how many calls, their span and the archive. No session id,
   *  so it is never read as a row of the run's lanes. */
  private insertRunTombstone(run: string, victims: Array<{ created_at: number }>, archivePath: string, why: string): void {
    const now = Date.now() / 1000
    const first = isoMoment(victims[0]!.created_at)
    const last = isoMoment(victims[victims.length - 1]!.created_at)
    const n = victims.length
    const inserted = this.persistence.insertNode(this.treeId, {
      nodeId: randomUUID().replace(/-/g, ''),
      treeId: this.treeId,
      parentId: null,
      depth: 0,
      isLeaf: true,
      content: `[workflow run archived] ${run}: ${n} captured tool call${n === 1 ? '' : 's'} of its subagents (${first} — ${last}) `
        + `moved out to make room, because ${why}; its summaries stay → ${archivePath}`,
      summary: '',
      createdAt: now,
      updatedAt: now,
      summaryStale: false,
      readOnly: false,
      decayExempt: false,
      utilityScore: 0.5,
      sourceLabel: null,
      metadata: {
        // D1825: the store's own notice, ranked as tool output.
        kind: ARCHIVE_NOTICE_KIND,
        _tombstone: true,
        [ARCHIVED_RUN_KEY]: run,
        _archive_path: archivePath,
        _archive_entries: n,
        [ARCHIVED_PART_KEY]: ARCHIVED_RUN_CALLS,
      },
    })
    if (!inserted) throw new Error(`The tombstone of run '${run}''s archived calls was refused as a curated duplicate — aborting the move`)
  }

  /** What the valve may take of a workflow launch (W1): the gate's moment
   *  and the registry's own reading of a lane (subagent-endings.ts). */
  /** A crash mid-write leaves a whole-size `*.json.tmp-*` beside the archives
   *  that nothing names (D953): those older than an hour go at the start of a
   *  sweep, a younger one is left, since a writer may be live. */
  private removeStaleArchiveTemps(): void {
    if (this.archiveDir === null || !existsSync(this.archiveDir)) return
    try {
      const cutoff = Date.now() - 3_600_000
      for (const f of readdirSync(this.archiveDir)) {
        if (!/\.json\.tmp-/.test(f)) continue
        const p = join(this.archiveDir, f)
        try { if (statSync(p).mtimeMs < cutoff) unlinkSync(p) } catch { /* gone, or not ours to remove */ }
      }
    } catch (err) { dbg('retention', 'stale archive temp files not cleaned', { error: err instanceof Error ? err.message : String(err) }) }
  }

  private static readonly sweepFailuresLogged = new Set<string>()

  private launchGate(): LaunchGate {
    const now = Date.now() / 1000
    // R7: a run a lane still waits on (its candidates, D669) keeps its
    // launches, whatever the run's own lanes read: a later stop's path or
    // run file can place that lane only while the launch is in the store.
    return {
      // D1780 changes a reading's words, not what the valve keeps: a lane
      // with no end on record holds its launch under either word.
      now, runLive: (run: string) => lanesOfRun(this.db as never, run).some((l) => l.outcome === OUTCOME_LIVE || l.outcome === OUTCOME_NO_END),
      runAwaited: (run: string) => waitingLanesOf(this.db, run) > 0,
    }
  }

  /** Whether every launch is, in the store now, the row that was archived
   *  and one the valve may still take (D954). Called inside the deleting
   *  transaction, where nothing can change it before the delete. */
  private launchesStillAsArchived(archived: Array<Record<string, unknown>>): boolean {
    if (archived.length === 0) return true
    const gate = this.launchGate()
    for (const l of archived) {
      const now = this.db.prepare('SELECT * FROM workflow_launches WHERE task_id = ?').get(l['task_id'] as string) as Record<string, unknown> | undefined
      if (now === undefined || JSON.stringify(now) !== JSON.stringify(l)) return false
      const run = String(now['run'])
      const ended = now['ended_at'] != null
      if (!ended && !(now['unlisted_at'] != null && Number(now['unlisted_at']) <= gate.now - UNLISTED_SETTLED_AFTER_SECS)) return false
      if (gate.runAwaited?.(run) === true || (!ended && gate.runLive(run))) return false
    }
    return true
  }

  /** The stranded pass (step 4 of the sweep): see the comment there. */
  private sweepStranded(lease: LeaseClient): 'ran' | 'skipped' | 'lease-lost' {
    const now = Date.now() / 1000
    const last = this.db.prepare("SELECT value FROM store_config WHERE key = 'held_stranded_swept_at'").get() as { value: string } | undefined
    if (last !== undefined && now - Number(last.value) < STRANDED_SWEEP_EVERY_SECS) return 'skipped'
    try { lease.tryAcquire('sweep:held', SWEEP_LEASE_TTL_SECS) } catch { return 'skipped' }
    try {
      const oldest = this.db.prepare(
        `SELECT MIN(latest) AS t FROM (SELECT MAX(created_at) AS latest FROM nodes
            WHERE tree_id IN (SELECT tree_id FROM trees) AND session_key IS NOT NULL AND session_key != ? AND session_key NOT LIKE ?
            GROUP BY session_key)`,
      ).get(NO_SESSION, `${HANDOFF_LANE_PREFIX}%`) as { t: number | null } | undefined
      const fixed = now - STRANDED_MAX_AGE_SECS
      const before = oldest?.t != null ? Math.max(oldest.t, fixed) : fixed
      const stranded = strandedHeldRows(this.db, before, this.launchGate())
      if (stranded.held.length + stranded.launches.length > 0) {
        if (!this.sweepLeaseHeld(lease, 'before the stranded held rows')) return 'lease-lost'
        const path = this.writeNodesArchive('held-unplaced', [], {
          held_events: stranded.held, workflow_launches: stranded.launches,
          note: `held client events and ended workflow launches whose session is no row's session in this store, older than ${isoMoment(before)}: the later of the latest activity of the oldest session kept and ${STRANDED_MAX_AGE_SECS / 86_400} days before the sweep`,
        })
        const deleted = this.db.transaction(() => {
          // D954: a launch relisted since it was read stays, and this pass
          // is given up with its archive; the next sweep reads it afresh.
          if (!this.launchesStillAsArchived(stranded.launches)) return false
          for (const h of stranded.held) this.db.prepare(`DELETE FROM ${HELD_EVENTS_TABLE} WHERE id = ?`).run(h['id'] as number)
          for (const l of stranded.launches) this.db.prepare('DELETE FROM workflow_launches WHERE task_id = ?').run(l['task_id'] as string)
          return true
        })
        if (!deleted) {
          try { unlinkSync(path) } catch { /* a redundant archive is harmless */ }
          return 'skipped'
        }
        dbg('retention', 'stranded held rows archived', { held: stranded.held.length, launches: stranded.launches.length, path })
      }
      this.db.transaction(() => {
        this.db.prepare("INSERT INTO store_config (key, value) VALUES ('held_stranded_swept_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(now))
      })
      return 'ran'
    } finally {
      try { lease.release('sweep:held') } catch { /* TTL expiry reclaims it */ }
    }
  }

  /** Full export columns, so an archive imports back verbatim through
   *  importJson. */
  // (ArchiveExtra, below the class: what an archive carries beside its rows.)
  private static readonly ARCHIVE_COLUMNS =
    'node_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, ' +
    'summary_stale, read_only, decay_exempt, utility_score, source_label, metadata_json, rowid AS _rid'

  /** First non-colliding `<archiveDir>/<base>[-n].json`, creating the dir. */
  private nextArchivePath(base: string): string {
    // Archives hold full-fidelity journal rows — dir and contents land
    // private, not umask-default (docs/security.md §3).
    mkdirSync(this.archiveDir!, { recursive: true, mode: 0o700 })
    const safe = base.replace(/[^A-Za-z0-9._-]/g, '_')
    let path = join(this.archiveDir!, `${safe}.json`)
    for (let n = 2; existsSync(path); n++) path = join(this.archiveDir!, `${safe}-${n}.json`)
    return path
  }

  // (writeSessionArchive removed at the round-3 S2 fix: re-deriving a
  // session's rows by key comparison could disagree with the JS grouping
  // that drives the delete; eviction now archives its exact victim set
  // through writeNodesArchive, same as demotion.)

  /** Write an explicit set of rows to `<archiveDir>/<base>[-n].json` in
   *  export format (importJson-compatible), fsynced before return so the
   *  file durably exists before the caller's delete/shrink transaction.
   *  Used by eviction (session victim set) and demotion (pre-shrink). */
  private writeNodesArchive(base: string, nodeIds: string[], extra: ArchiveExtra = {}): string {
    const path = this.nextArchivePath(base)
    // Chunked IN clause: SQLite caps bound parameters at 32,766 and a
    // plan can exceed that on stores with a raised maxAutoEntries.
    const full: Array<Record<string, unknown>> = []
    for (let i = 0; i < nodeIds.length; i += 900) {
      const chunk = nodeIds.slice(i, i + 900)
      const placeholders = chunk.map(() => '?').join(',')
      full.push(
        ...(this.db
          .prepare(`SELECT ${FlatStore.ARCHIVE_COLUMNS} FROM nodes WHERE tree_id = ? AND node_id IN (${placeholders})`)
          .all(this.treeId, ...chunk) as Array<Record<string, unknown>>),
      )
    }
    // The order of capture (capture-seq.ts): the chunks come back in no
    // order, so the tiebreak at one instant is spelled here too.
    const keyOf = (r: Record<string, unknown>): { seq: number | null; rid: number | null } => ({
      seq: null,
      rid: r['_rid'] == null ? null : Number(r['_rid']),
    })
    const at = new Map(full.map((r, i) => [r, i]))
    full.sort((a, b) => Number(a['created_at']) - Number(b['created_at']) || rowTiebreak(keyOf(a), keyOf(b), at.get(a)!, at.get(b)!))
    this.writeArchiveFile(path, full, extra)
    return path
  }

  private writeArchiveFile(path: string, full: Array<Record<string, unknown>>, extra: ArchiveExtra = {}): void {
    const nodes = full.map((r) => ({
      nodeId: r['node_id'],
      parentId: r['parent_id'],
      depth: r['depth'],
      isLeaf: Number(r['is_leaf']) !== 0,
      content: decodeContent(r['content'] as string | Buffer | null),
      summary: r['summary'],
      createdAt: r['created_at'],
      updatedAt: r['updated_at'],
      summaryStale: Number(r['summary_stale']) !== 0,
      readOnly: Number(r['read_only']) !== 0,
      decayExempt: Number(r['decay_exempt']) !== 0,
      utilityScore: r['utility_score'],
      sourceLabel: r['source_label'],
      metadata: parseMeta(r['metadata_json'] as string | null),
      ...captureSeqField(r),
    }))
    // 'wx' + explicit mode: the archive is the last copy of evicted rows
    // and lands 0600 on create, never umask-default (docs/security.md §3).
    // Written under a private temp name and renamed whole (D953): a crash
    // mid-write leaves no file at the archive's name.
    const tmp = `${path}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`
    const fd = openSync(tmp, 'wx', 0o600)
    let complete = false
    try {
      // held_events, workflow_launches: the evicted sessions' held client
      // events (D519, D607) and ended launches (D487), whole, as their
      // tables hold them; absent when none. `note` says what an archive of
      // no session holds. A plain import restores both (importJson).
      const held = extra.held_events ?? []
      const launches = extra.workflow_launches ?? []
      // Encoded once, written whole (D953): writeSync may take fewer bytes
      // than it is given, and a caller deletes the rows on our return.
      const bytes = Buffer.from(JSON.stringify({
        version: 1, namespace: this.namespace, nodes,
        ...(extra.note ? { note: extra.note } : {}),
        ...(held.length > 0 ? { held_events: held } : {}),
        ...(launches.length > 0 ? { workflow_launches: launches } : {}),
      }), 'utf8')
      for (let off = 0; off < bytes.length;) {
        const n = writeSync(fd, bytes, off, bytes.length - off)
        if (!(n > 0)) throw Object.assign(new Error(`The archive '${path}' could not be written whole (${off} of ${bytes.length} bytes)`), { code: 'ARCHIVE_SHORT_WRITE' })
        off += n
      }
      fsyncSync(fd)
      complete = true
    } finally {
      try { closeSync(fd) } finally {
        // A file not written whole is never left behind; the caller's rows stay (D953).
        if (!complete) { try { unlinkSync(tmp) } catch { /* the throw says why */ } }
      }
    }
    // Published by a hard link, which fails if the name exists: an archive
    // already there is never replaced. Where links are unsupported, the
    // check and rename of the plain way.
    try {
      try {
        linkSync(tmp, path)
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EEXIST') throw Object.assign(new Error(`The archive '${path}' already exists`), { code })
        if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'EXDEV' && code !== 'ENOSYS') throw err
        if (existsSync(path)) throw Object.assign(new Error(`The archive '${path}' already exists`), { code: 'EEXIST' })
        renameSync(tmp, path)
      }
    } finally {
      try { unlinkSync(tmp) } catch { /* renamed away, or gone */ }
    }
    // The file's bytes are durable; its directory entry is not until the
    // directory is. A crash right here could otherwise lose the entry while
    // the rows it archives are deleted next (D55: archived whole and
    // fsynced before any row moves).
    syncDirectory(dirname(path))
  }

  /** The tombstone is an ordinary journal entry — findable by search,
   *  visible in the timeline — and structurally protected from the valve
   *  (no auto-capture source ⇒ agent-authored class). It carries no
   *  session_id so it never masquerades as a member of the session it
   *  memorializes. */
  private insertTombstone(
    session: string,
    sessionRows: Array<{ created_at: number }>,
    archivePath: string,
    heldEvents = 0,
  ): void {
    const now = Date.now() / 1000
    const first = isoMoment(sessionRows[0]!.created_at)
    const last = isoMoment(sessionRows[sessionRows.length - 1]!.created_at)
    const inserted = this.persistence.insertNode(this.treeId, {
      nodeId: randomUUID().replace(/-/g, ''),
      treeId: this.treeId,
      parentId: null,
      depth: 0,
      isLeaf: true,
      content:
        `[session archived] ${session}: ${sessionRows.length} entries (${first} — ${last})` +
        `${heldEvents > 0 ? ` and ${heldEvents} held client event${heldEvents === 1 ? '' : 's'}` : ''} ` +
        `evicted by session-count retention → ${archivePath}`,
      summary: '',
      createdAt: now,
      updatedAt: now,
      summaryStale: false,
      readOnly: false,
      decayExempt: false,
      utilityScore: 0.5,
      sourceLabel: null,
      metadata: {
        // D1825: the store's own notice, ranked as tool output.
        kind: ARCHIVE_NOTICE_KIND,
        _tombstone: true,
        _archived_session: session,
        _archive_path: archivePath,
        _archive_entries: sessionRows.length,
        ...(heldEvents > 0 ? { _archive_held_events: heldEvents } : {}),
      },
    })
    if (!inserted) {
      // The tombstone classes as curated (sourceLabel null) and is
      // subject to the unique index. The archive path is fresh per call,
      // so a genuine byte-twin should be impossible — and since §11b the
      // fingerprint is a digest of the whole normalized content, so a
      // refusal now means the content really is a twin rather than a
      // head/tail/length coincidence (the pre-024 key filed different
      // texts together at a measured 2.2%). Either way, deleting a
      // session's rows with NO journal record pointing at its archive is
      // the silent hole the eviction crash rule forbids. Refuse loudly;
      // the throw rolls back this eviction transaction and the rows stay.
      throw new Error(`Eviction tombstone for session '${session}' was refused as a curated duplicate — aborting eviction`)
    }
  }

  /**
   * VACUUM only when reclaimable space is worth a full-file rewrite. The old
   * unconditional VACUUM ran on every evicting sweep (potentially every 50
   * inserts in steady state) — a repeated whole-DB rewrite that also held
   * the write lock long enough to time out hook writeStaging subprocesses
   * (8s busy timeout), silently dropping capture events.
   */
  private maybeVacuum(): void {
    const freelist = this.readPragmaInt('freelist_count')
    const pages = this.readPragmaInt('page_count')
    if (pages <= 0 || freelist <= 0) return
    // Rewrite when >=25% of the file is dead space. No absolute floor: the
    // rewrite cost scales with file size, so small files are cheap to
    // compact, and it is exactly the large steady-state store that must not
    // be rewritten on every sweep.
    if (freelist / pages < 0.25) return
    // VACUUM is the longest single synchronous block in the store —
    // renew the owner's leases first (see maintenanceHeartbeat).
    try { this.maintenanceHeartbeat?.() } catch { /* best-effort */ }
    this.db.exec('VACUUM')
    // In WAL mode, VACUUM alone does not reliably truncate the on-disk
    // file — the rebuilt content can land past the last checkpoint, so
    // the file stays at its pre-VACUUM size until a checkpoint runs
    // (surfaced by AC2.11 once the store carried one more index: larger
    // content pushed VACUUM's implicit checkpoint past whatever made it
    // "just work" before). Force it explicitly, mirroring
    // NodeSqliteDatabase.secureWipe()'s same VACUUM + checkpoint pair.
    this.db.pragma('wal_checkpoint(TRUNCATE)')
  }

  /** The node:sqlite adapter returns pragma reads as [{ <name>: value }]; other
   *  Database impls may return a bare number. Parse both. */
  private readPragmaInt(name: string): number {
    const raw = this.db.pragma(name)
    if (typeof raw === 'number') return raw
    if (Array.isArray(raw) && raw.length > 0) {
      const first = raw[0] as Record<string, unknown> | number
      if (typeof first === 'number') return first
      if (first && typeof first === 'object') {
        const v = first[name]
        if (typeof v === 'number') return v
      }
    }
    return 0
  }

  /**
   * C3: when the store's total content bytes exceed `maxStoreBytes`,
   * demote non-protected auto-capture rows by shrinking their stored
   * content to `demotionTextFor` — the narrowest defensible boundary
   * (display cut, staged index boundary, legacy prose caps).
   *
   * Ruling 2026-07-31 (the demotion half of "only an explicit command
   * destroys content"): demotion archives before it shrinks. The full
   * victim rows are written to `<archiveDir>/demoted[-n].json` (export
   * format, fsynced) BEFORE any row is touched, and each demoted row
   * records the loss in metadata: `_demoted: true`, `_full_len` (the
   * pre-demotion length, so hits carry an availability marker), and
   * `_archive_path`. Without an archive destination the valve refuses to
   * demote — same rule eviction already follows.
   *
   * Victim order: tool bulk, then what Claude Code delivered into the
   * conversation (D1826), then conversational prose (journal-recall calls
   * user/assistant text "sacred"), oldest-first within each class.
   *
   * Reuses `Persistence.updateNode` (not a bespoke SQL path) so the
   * FTS recompute goes through the exact same C2 machinery: the old index
   * text is unindexed from the old (content, meta) pair and the shrunk text
   * indexed from the new. For pre-018 rows the shrunk text IS the old index
   * text, so findability is unchanged (AC3a); for post-018 rows, whose
   * index view is wider than the demotion floor, findability narrows to
   * that floor — the budget valve wins over the widened view, and the
   * truncated tail survives in the archive. Returns the number of rows
   * demoted.
   */
  private demoteOverBudget(lease: LeaseClient): number {
    // CAST AS BLOB: LENGTH() on a TEXT column counts CHARACTERS, and the
    // codec stores sub-512-byte content as plain TEXT — a character gauge
    // under-counts every non-ASCII store and disagrees with status()'s
    // byte gauge, latching over_budget with a valve that never fires
    // (round-2 review, R1).
    const totalRow = this.db
      .prepare('SELECT SUM(LENGTH(CAST(content AS BLOB))) AS total FROM nodes WHERE tree_id = ?')
      .get(this.treeId) as { total: number | null }
    // The tree's sessions' held events count too (D519, D607): they leave
    // with their sessions at eviction, and are never shrunk here, so the
    // rows' demotion makes room for them.
    let total = (totalRow.total ?? 0) + heldBytesOfTree(this.db, this.treeId, this.namespace === UNPLACED_HELD_NAMESPACE)
    if (total <= this.maxStoreBytes) return 0
    if (this.archiveDir === null) return 0 // never destroy what cannot be archived

    const rows = this.db
      .prepare(
        'SELECT node_id, content, summary, created_at, read_only, decay_exempt, decay_rate, ' +
          'utility_score, source_label, metadata_json, index_col, index_len, preview_len, LENGTH(CAST(content AS BLOB)) AS byte_len ' +
          'FROM nodes WHERE tree_id = ? ORDER BY created_at ASC, rowid ASC',
      )
      .all(this.treeId) as unknown as Array<{
        node_id: string
        content: unknown
        summary: string
        created_at: number
        read_only: number
        decay_exempt: number
        decay_rate: number | null
        utility_score: number
        source_label: string | null
        metadata_json: string | null
        index_col: number | null
        index_len: number | null
        preview_len: number | null
        byte_len: number
      }>

    // Plan the whole victim set before touching anything: the archive
    // must exist on disk before the first shrink commits.
    type Victim = {
      row: (typeof rows)[number]
      meta: Record<string, unknown> | null
      decoded: string
      idxText: string
      saving: number
    }
    const toolBulk: Victim[] = []
    const deliveries: Victim[] = []
    const prose: Victim[] = []
    for (const r of rows) {
      if (this.unshrinkable.has(r.node_id)) continue // proved on a prior sweep
      // Boundary columns are authoritative for the shrink target (G5) —
      // demotionTextFor must cut at the engine's boundary, not a stale
      // metadata copy.
      const meta = applyLiftedBoundaries(parseMeta(r.metadata_json), r.index_len, r.preview_len)
      if (isProtected(meta, r.source_label, r.decay_exempt !== 0, r.read_only !== 0)) continue
      if (meta?.['_demoted'] === true) continue // already minimal

      const decoded = decodeContent(r.content as string | Buffer | null)
      const idxText = demotionTextFor(decoded, meta)
      if (idxText.length >= decoded.length || idxText.length === 0) {
        // Nothing left to shrink — or a zero-length stump (_preview_len: 0),
        // which would leave the row unfindable forever and silently dropped
        // by any archive restore (round-2 R11).
        this.unshrinkable.add(r.node_id)
        continue
      }
      // Estimate the saving against the ENCODED stump — byte_len is the
      // stored (possibly compressed) size, so comparing it to raw utf8
      // reads compressible rows as zero-saving and let the old
      // clamp-at-zero decrement demote entire corpora off a tiny overage
      // (round-2 review, R4). A row whose shrink reclaims nothing is
      // unshrinkable in the only sense the valve cares about.
      const encoded = encodeContent(idxText)
      const stumpBytes = typeof encoded === 'string' ? Buffer.byteLength(encoded, 'utf8') : encoded.length
      const saving = r.byte_len - stumpBytes
      if (saving <= 0) {
        this.unshrinkable.add(r.node_id)
        continue
      }
      const role = meta?.['role']
      // User text demotes last, tool bulk first (journal-recall calls the
      // conversation's prose sacred). A leg's door rows (first moment,
      // send-back) carry `role: 'user'` as the leg's user turn, but they
      // are a spawner's prompt composed by a door, often a pasted file
      // (D313), kept behind a tool-sized preview: D339 has the valve treat
      // them "as it treats captured tool output", so they demote with the
      // tool bulk, first, never with a person's words.
      const door = isDoorCapture(meta)
      // D1826 (the owner's ruling of 2026-12-02): what Claude Code
      // delivered into the conversation (a subagent's report, a task's
      // result) is a class of its own between the two: after the tool
      // bulk, since some deliveries have no other row (a workflow's own
      // result, a background command's), and before any of the developer's
      // or the agents' words. Read by the hook's mark, or by where migration
      // 056 put the words of one staged before the mark existed.
      const delivered = isDeliveryRow(meta, r.index_col, r.source_label)
      const isProse = !door && !delivered && (role === 'user' || (role === 'assistant' && meta?.['tool_name'] == null))
      ;(delivered ? deliveries : isProse ? prose : toolBulk).push({ row: r, meta, decoded, idxText, saving })
    }

    const planned: Victim[] = []
    for (const v of [...toolBulk, ...deliveries, ...prose]) {
      if (total <= this.maxStoreBytes) break
      planned.push(v)
      total -= v.saving
    }
    if (planned.length === 0) return 0

    // Archive written and fsynced before the shrink transaction — the
    // eviction crash rule applies here too: a crash leaves either intact
    // rows (with a redundant archive) or shrunk rows whose tails are on
    // disk. Never a silent hole.
    const archivePath = this.writeNodesArchive('demoted', planned.map((v) => v.row.node_id))

    // The planning pass and the archive write above are the long phases
    // of a demotion, and this phase previously carried no heartbeat at
    // all (release-diff review 2026-08-15): renew before committing the
    // shrink, and abort if the role is gone — the archive file is
    // redundant-but-harmless, exactly the crash-rule state.
    if (!this.sweepLeaseHeld(lease, 'before the shrink commit', { planned: planned.length })) return 0

    this.db.transaction(() => {
      for (const v of planned) {
        const r = v.row
        // Restamp the boundaries: the shrunk content is now both the index
        // view and the display cut, so the old (wider) markers must not
        // survive — a stale `_index_len` would describe text that no longer
        // exists, and `_preview_len` now equals the content itself. The
        // loss itself stays advertised via `_full_len` + `_archive_path`.
        const newMeta: Record<string, unknown> = {
          ...v.meta,
          _demoted: true,
          _full_len: v.decoded.length,
          _archive_path: archivePath,
        }
        // A demotion never moves an index boundary outward (D261): an
        // echo's boundary sits at its arguments, inside the stump, and
        // stays there so the stump never indexes its Output again; the
        // stump is then displayed whole by an explicit display boundary.
        const oldIdx = v.meta?.[EXPLICIT_INDEX_LEN_KEY]
        const keptIdx = typeof oldIdx === 'number' && Number.isFinite(oldIdx) && oldIdx >= 0
          ? Math.min(Math.trunc(oldIdx), v.idxText.length)
          : v.idxText.length
        newMeta[EXPLICIT_INDEX_LEN_KEY] = keptIdx
        if (keptIdx < v.idxText.length) newMeta[EXPLICIT_PREVIEW_LEN_KEY] = v.idxText.length
        else delete newMeta[EXPLICIT_PREVIEW_LEN_KEY]
        this.persistence.updateNode({
          nodeId: r.node_id,
          treeId: this.treeId,
          parentId: null,
          depth: 0,
          isLeaf: true,
          content: v.idxText,
          summary: r.summary,
          createdAt: r.created_at,
          updatedAt: Date.now() / 1000,
          summaryStale: false,
          readOnly: r.read_only !== 0,
          decayExempt: r.decay_exempt !== 0,
          decayRate: r.decay_rate ?? undefined,
          utilityScore: r.utility_score,
          sourceLabel: r.source_label,
          metadata: newMeta,
        })
        // In the same transaction (amendment 8): updateNode above
        // re-stamped the fingerprint column from the stump and dropped
        // the old full-content anchors; the stump re-anchors here.
        // Demotion only ever touches auto-capture rows (isProtected
        // excludes the rest), so this stays in the auto window, at the
        // row's own capture time.
        this.persistence.upsertAnchor(this.treeId, anchorKeyOf(v.meta), contentFingerprint(v.idxText), r.node_id, r.created_at)
      }
    })
    return planned.length
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.ownsDatabase) this.db.close()
  }
}

/** What an archive carries beside its rows: held client events and ended
 *  workflow launches (whole table rows), and for an archive of no session
 *  a note saying what it holds. */
interface ArchiveExtra {
  held_events?: Array<Record<string, unknown>>
  workflow_launches?: Array<Record<string, unknown>>
  note?: string
}

/** The stranded pass runs at most this often for the whole store. */
const STRANDED_SWEEP_EVERY_SECS = 300
/** A stranded held event or launch older than this is taken whatever older
 *  session the store keeps (W2): a store that keeps an ancient session (a
 *  curated row lives for ever) still trims them. */
const STRANDED_MAX_AGE_SECS = 30 * 86_400
