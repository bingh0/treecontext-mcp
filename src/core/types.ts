import type { ReferencedBy } from '../references.js'
import { SERVED_RULE, type RankingRule } from '../search-page.js'
// ── Backend ─────────────────────────────────────────────────────────

/** Which memory backend a store uses. 'lexical' = FlatStore (FTS5 bm25, no
 *  embedder); 'tree' = TreeContext (embedder + MemTree). */
export type BackendMode = 'lexical' | 'tree'

// ── Results ─────────────────────────────────────────────────────────

export interface SupersedeMiss {
  nodeId: string
  /** `other_writer`: the target is another writer's (D169) and this
   *  insert was a dedup hit, so no reference could be recorded either.
   *  `not_exact`: the writer stamp was not exact (D420), so the
   *  supersession would have been held on the new entry, and the insert was
   *  a dedup hit, so no entry landed to hold it. */
  reason: 'not_found' | 'read_only' | 'self' | 'other_writer' | 'not_exact'
}

/** What a delete left as it was (D1870). */
export interface DeleteResult {
  /** The entries the deleted one had superseded that are still retired,
   *  newest first: a delete brings none of them back (D185). Empty where
   *  it had superseded nothing, or where each was made live again, and for
   *  a run's checkpoint or brief: no mark retires the one it superseded
   *  (runs.ts reads that from the newer row), so it is in effect again. */
  leftRetired: string[]
}

export interface InsertResult {
  nodeId: string
  path: string[]
  depth: number
  deduplicated: boolean
  driftDetected: boolean
  staleNodes: Array<{ nodeId: string; childrenCount: number }>
  message?: string
  /** Present only when InsertOptions.supersedes was provided. */
  superseded?: string[]
  supersedeMisses?: SupersedeMiss[]
  /** Supersedes targets another writer's lane owns (D169): left untouched
   *  and recorded instead as references in this entry's `metadata.refs`.
   *  Present only when there were any. */
  referenced?: string[]
  /** D420: supersessions held while the writer stamp is not exact
   *  (`provisional`, `ambiguous`), applied when the call's echo names the
   *  writer: the targets named (`targets`) and, for a bookmark, the
   *  session's earlier live bookmarks its own retirement waits on
   *  (`bookmarks`). Present only when anything was held. */
  pending?: { targets: string[]; bookmarks: string[] }
  /** On a dedup hit: ids in the incoming `metadata.refs` (cross-writer
   *  supersedes included) that the surviving row does not carry. They
   *  were not recorded anywhere — the survivor is never modified to hold
   *  them. Present only when there were any. */
  refsNotRecorded?: string[]
  /** D391: on a curated dedup hit, the surviving row as the reply names
   *  it: its writer as shown, its lane as every reader reads it (D379),
   *  the caller's lane, where nothing landed, and whether the two are one
   *  lane (the only case in which the insert's pointer tags are armed on
   *  the survivor). */
  survivor?: { writer: string; lane: string; callerLane: string; sameLane: boolean }
  /** D391: on a dedup hit in another lane, the resume-pointer tags the
   *  insert carried (`next_session`, `status`) that were left off the
   *  survivor, never armed on another lane's row. Present only when there
   *  were any. */
  flagsNotArmed?: string[]
  /** D378: pre-stamp chapters an unplaced writer retired across the
   *  boundary, apart from `superseded` (the lane's own), each recorded
   *  under `_retired_across`. Present only when there were any. */
  retiredAcross?: string[]
  /** A checkpoint under a run's key (D329, D331): the number the store
   *  gave it when it landed, what it supersedes, and who named that
   *  (`writer`, or `store` from the leg's registration, or `pending`
   *  until the call's echo names the leg). */
  checkpoint?: { run: string; key: string; number: number; supersedes: string[]; supersedesSrc: string | null; overCap?: { size: number; cap: number; second: boolean }
    /** D359: whether the writer was told exactly when an over-cap checkpoint was accepted. */
    writerExact?: boolean }
  /** A checkpoint refused at the cap (D299, D321): nothing was written, the
   *  `nodeId` is empty, and the reason and the shape asked for are said. */
  refused?: CheckpointRefusal
  /** D534: the one line on the reach of a brief for a built-in agent type. */
  briefNote?: string
}

/** A checkpoint past the cap on its writer's first write under the key. */
export interface CheckpointRefusal {
  run: string
  key: string
  /** In characters, code points. */
  size: number
  cap: number
  reason: string
  shape: string
  /** The refusal's id, which the call's echo carries back (D359). */
  id: string
  /** D359: the writer could not be told when this was refused, so the
   *  refusal is pending, with the writers it might be. */
  pending?: { candidates: Array<{ agent_id: string; agent_type: string | null }> }
}

export interface AncestorEntry {
  nodeId: string
  summary: string
  isMatch: boolean
}

/**
 * conversation_window (W1-W9): a single neighbor or anchor entry riding
 * along with a hit. Never scored, never
 * counted toward topK, never a standalone result (W1).
 */
export interface WindowEntry {
  nodeId: string
  /** Head-truncated to the entry's cap (WINDOW_NEIGHBOR_MAX_CHARS for
   *  neighbors, ANCHOR_MAX_CHARS for the anchor) — see `truncated`. */
  content: string
  createdAt: number
  truncated: boolean
  /** From metadata.role, when present ('user' | 'assistant' | ...). */
  role?: string
  /** From metadata.tool_name, when present. */
  toolName?: string
  /** D1617: on an entry of a client kind, the line saying whose it is
   *  (session-registry.ts clientKindLine). */
  whose?: string
}

/**
 * W9: the nearest preceding turn the developer typed in the hit's session (D1662) — the
 * "directive" a window of any affordable size cannot reach (calibration:
 * median 177 entries back). `{ ref }` is W7 dedup: the anchor node already
 * appears elsewhere in this reply (as a hit or as another entry's
 * neighbor/anchor), so it is referenced by nodeId instead of duplicated.
 */
export type WindowAnchor = WindowEntry | { ref: string } | null

export interface ConversationWindow {
  /** Chronological, oldest first. */
  before: WindowEntry[]
  /** Chronological. */
  after: WindowEntry[]
  anchor?: WindowAnchor
  /** Set instead of populating before/after when the hit has no resolvable
   *  session key (W2) — a window is never fabricated across the
   *  unsessioned bucket. */
  omitted?: 'no-session-key'
}

export interface QueryResult {
  nodeId: string
  content: string
  summary: string
  similarity: number
  depth: number
  isLeaf: boolean
  createdAt: number
  metadata: Record<string, unknown> | null
  ancestorChain: AncestorEntry[]
  /** Present only when `QueryOptions.conversationWindow > 0` and the
   *  backend implements windowing (FlatStore lexical path only, W8). */
  window?: ConversationWindow
  /** "referenced by", one hop deep (D186): the newest entry whose
   *  `metadata.refs` names this hit, and how many do. Absent when none. */
  referencedBy?: ReferencedBy
  /** D1140: a hit a subagent wrote while a /branch held its lane, before
   *  the resumed original took the lane back: the branch's session, the
   *  moment of the take-back and the session that took it back. Read at
   *  the search, never stored on the row. */
  heldByBranch?: { branch: string; takenBackAt: number; takenBackBy: string }
  /** D1617: on a hit of a client kind (a side call, a compaction summary),
   *  the line saying whose it is (session-registry.ts clientKindLine). */
  whose?: string
}

/**
 * A node tagged for cold-start orientation. Surfaced by treecontext_status so
 * agents see active plans and resume pointers without needing to remember to
 * run a broad query first.
 *
 * Recognized markers (set on metadata at insert time):
 *   - `next_session: true` — explicit "pick up here next session"
 *   - `status: "active"` — work currently in progress
 */
export interface ResumePointer {
  nodeId: string
  preview: string
  metadata: Record<string, unknown> | null
  createdAt: number
  /** The checkpoint kind (D158), what is selected by: a bookmark carries
   *  metadata.kind "bookmark"; every other pointer counts as a chapter
   *  summary, whatever its readers name it (`pointerLabel`, D1788). */
  kind?: 'chapter' | 'bookmark'
  /** Entries this pointer superseded, newest first — a retraction names
   *  the chapter it took back (D185). Absent when it superseded none. */
  supersedes?: string[]
  /** The lane the pointer belongs to, as a reader is told it (D372):
   *  `main`, `worktree:<name>`, a role, or "writer unknown". */
  lane?: string
}

/**
 * One open thread — an entry the agent tagged to be picked up again. Same
 * markers `ResumePointer` recognizes, carried in the shape a display wants:
 * a title, a line of context, and when it was opened.
 */
export interface OpenThread {
  /** `metadata.topic` when the author set one, else the entry's first line. */
  topic: string
  /** A line of context beneath the topic. May be empty. */
  line: string
  createdAt: number
}

/**
 * The journal's observable health at a single moment — the numbers a
 * display can show without decoding the store, and without deciding what
 * any of them mean. Every window (`capturePerMinute`, `curated.newestAt`)
 * is measured from `at`, never from the reader's clock: that is what makes
 * a vitals reading a function of the journal and one moment, so the same
 * store read twice for the same `at` reads identically.
 *
 * `staging` is store-wide rather than namespace-scoped — staged events have
 * not been attributed to a tree yet, which is precisely what the drain does.
 */
export interface JournalVitals {
  /** The moment these numbers were taken (epoch seconds). */
  at: number
  totalNodes: number
  /** Stored (compressed) content bytes — a size gauge, not a char count. */
  storeBytes: number
  curated: {
    count: number
    /** Newest curated entry's moment, or null when there are none. */
    newestAt: number | null
    /** Entries of any kind recorded since that newest curated one. */
    entriesSince: number
  }
  /** Entries the journal wrote to admit a hole in itself. */
  captureGaps: number
  threads: {
    open: OpenThread[]
    /** Total open threads, when `open` is capped. */
    openTotal: number
    superseded: number
  }
  staging: {
    total: number
    unprocessed: number
    /** Unprocessed rows that have already failed at least one drain. */
    retried: number
    oldestPendingAt: number | null
  }
  /** Ten one-minute buckets of staged events, oldest first, ending at `at`. */
  capturePerMinute: number[]
  /**
   * What the captured trail is made of. Composition, not health: `exits`
   * comes from `classifyExit`, a substring heuristic over tool OUTPUT
   * ("failed", "exception", "enoent" anywhere in the text), so a grep whose
   * results mention an error is itself recorded as one. The counts are
   * honest about the corpus and must never be presented as a defect rate.
   *
   * Both maps are keyed by whatever the journal recorded rather than by a
   * fixed list, so a classification added later still shows up instead of
   * silently falling out of a total.
   */
  trail: {
    /** Tool events by `metadata.exit_type` (a row with none, the batch's
     *  account of a call, D401, is not counted). */
    exits: Record<string, number>
    /** D404: each exit class's count split by what decided it, the
     *  client's word or the output's text. Optional: a producer of these
     *  vitals that predates the split leaves it out. */
    exitsBy?: Record<string, { client: number; text: number }>
    /** User turns by `metadata.intent`. */
    intents: Record<string, number>
    /** Entries stored as a bounded index preview with full text behind it. */
    previewed: number
    /** Distinct sessions represented in the journal. */
    sessions: number
  }
  /** The byte-budget gauge the retention valve steers by. */
  retention: { storeBytes: number; budgetBytes: number; overBudget: boolean }
}

export interface TreeStatus {
  /** Which backend produced this status. The lexical FlatStore reports
   *  'lexical'; absent on legacy payloads. */
  backend?: 'lexical'
  totalNodes: number
  leafNodes: number
  internalNodes: number
  staleSummaryCount: number
  maxDepth: number
  totalContentChars: number
  totalSummaryChars: number
  staleNodeIds: string[]
  resumePointers: ResumePointer[]
  /** Total matching resume pointers when `resumePointers` is capped (flat
   *  store caps at the newest 20). Absent/equal means nothing was elided. */
  resumePointerTotal?: number
  /** When status was asked for every lane (D1846): how many lanes hold a
   *  live pointer, and how many of them none of `resumePointers` is of. */
  resumePointerLanes?: { count: number; leftOut: number }
  /** Live pointers of other lanes left out when status was confined to
   *  one lane (D242). */
  resumePointerOtherLanes?: number
  /** The other lanes holding live pointers when status was confined to
   *  one lane (D372), the most recently active first: each lane's name,
   *  pointer count, and its newest pointer's kind and moment. */
  otherLanes?: Array<{ laneKey: string; lane: string; pointers: number; newestKind: 'chapter' | 'bookmark'; newestLabel: string; newestAt: number }>
  /** Supersessions held because the writer stamp was not exact (D420),
   *  each waiting for its call's echo: the entry holding it and what it
   *  holds, each with its lane. Confined to one lane, status lists those
   *  whose entry or any held target is that lane's own, or placed there by
   *  its session; another placed lane's row is named by its lane alone, its
   *  id and preview null (D372). Absent when none. */
  pendingSupersessions?: Array<{
    nodeId: string | null; preview: string | null; lane: string; createdAt: number
    held: Array<{ nodeId: string | null; preview: string | null; lane: string; asked: 'supersedes' | 'bookmark' }>
  }>
  /** Byte-budget gauge. `storeBytes` is the stored (compressed) content
   *  size; `overBudget` means the store exceeds `budgetBytes` — the
   *  retention valve could not (or has not yet) brought it under, e.g.
   *  when everything remaining is protected. The store never destroys
   *  protected rows to meet the budget; it reports instead. */
  retention?: {
    storeBytes: number
    budgetBytes: number
    overBudget: boolean
    /** The session cap the eviction valve steers by (D141): the config
     *  file's `[retention] max_sessions`, else the default. */
    sessionCap?: number
  }
}

export interface MediaRef {
  uri: string
  mimeType: string
  filename?: string
  extension?: string
  sizeBytes?: number
  extracted?: Record<string, unknown>
}

export interface MediaFilter {
  filename?: string
  extension?: string
  mimePrefix?: string
}

// ── Query options ───────────────────────────────────────────────────

/**
 * Per-role bm25 column weights for the FlatStore lexical query path
 * (`bm25(nodes_fts, wUser, wAssistant, wTool, wNote)`). Each weight must be
 * 0-10 — validated at this layer (persistence/fts.ts) and again at the MCP
 * layer so an out-of-range value never reaches the engine.
 *
 * Weight 0 down-ranks a column, it does NOT hide it: FTS5 MATCH is
 * column-agnostic, so a row that only matches through a zero-weighted
 * column stays findable (FG-7).
 * Ignored by the tree/hybrid backends, which rank via an in-memory BM25
 * index unrelated to `nodes_fts` (FG-6: scope is FlatStore only).
 */
export interface RoleWeights {
  user?: number
  assistant?: number
  tool?: number
  note?: number
}

export interface QueryOptions {
  topK?: number
  metadataFilter?: Record<string, unknown>
  mediaFilter?: MediaFilter
  /** Filter results to a created-at window (unix seconds). FlatStore honors
   *  this in SQL; tree backends apply it via the server layer. */
  timeRange?: { before?: number; after?: number }
  /** Result ordering. 'relevance' (default) = score; 'chronological' =
   *  oldest-first by createdAt; 'reverse_chronological' = newest-first. */
  sortBy?: 'relevance' | 'chronological' | 'reverse_chronological'
  /** Per-role bm25 weight overrides for the FlatStore lexical path. Missing
   *  fields fall back to DEFAULT_ROLE_WEIGHTS. Ignored by tree/hybrid modes. */
  roleWeights?: RoleWeights
  /** Drop hits whose metadata._namespace is in this list, BEFORE topK and
   *  window attachment — so windows/claiming never see excluded hits.
   *  FlatStore only; tree backends apply exclusion at the server layer. */
  excludeNamespaces?: string[]
  /**
   * D150: confine the search to a lane — rows whose store-stamped
   * `_writer` is one of `writers`, plus the entries named in `ids` — in
   * SQL, BEFORE topK, and confine each hit's conversation window to the
   * same set, so nothing outside it rides in as a neighbor. FlatStore
   * only. The MCP server sets it for a caller it resolves to a live
   * subagent (its role's trail plus the plan it was spawned under).
   * D545: `writerPrefixes` reaches every writer that starts with one
   * (a named type's workflow lanes, `<type>@<id>`); `runs` and `agentIds`
   * reach a workflow run's lanes by the run their rows carry or their
   * agent ids (a search of a run by name).
   */
  laneScope?: { writers: string[]; ids: string[]; writerPrefixes?: string[]; runs?: string[]; agentIds?: string[] }
  /**
   * D374, D376: confine the search to a placed lane, `main` or
   * `worktree:<name>`, as the session registry reads it at the moment of
   * the search (persistence/lane-scope.ts): the rows of every session
   * placed in that checkout minus its helpers' trails, each helper's
   * report by the parent link, the lane's imports, for `main` the rows of
   * sessions the registry never held, never an undetermined writer's row,
   * and what the lane's live pointers and briefs reference, one hop.
   * Applied in SQL before topK and to every conversation window, like
   * `laneScope`. FlatStore only.
   */
  lane?: string
  /**
   * D1776: the session that searches its lane (`lane`): the last place of
   * a relevance page goes to the newest live pointer of this session and
   * the sessions it continues across a /clear before a newer one of
   * another session in the same checkout. Omitted: the lane's newest.
   * Read only with `lane`. FlatStore only.
   */
  laneSession?: string
  /**
   * W4: symmetric read-time neighbor expansion — 0 (off) to 10 entries
   * each side of a hit, from the same session, plus the W9 anchor.
   * Library semantics: omitted = off (explicit-args API). The MCP server
   * applies DEFAULT_CONVERSATION_WINDOW when the caller omits the param
   * on a windowing backend. FlatStore (lexical) backend only; ignored
   * (no-op) by tree/dual-tree backends.
   */
  conversationWindow?: number
  /**
   * Recency fusion weight (0 disables — the default). When > 0 and the
   * query is lexical with relevance ordering, results are re-ranked by
   * reciprocal rank fusion of the BM25 list with the same candidates
   * ranked by capture time. Measured on the live corpus: 0.5 rescued the
   * cold-start query (median hit age 22d → 1.6d) while the strongest
   * lexical hit stayed on the first page; near-no-op when results are
   * already fresh. FlatStore only.
   */
  recencyWeight?: number
  /**
   * D275: on a relevance-ordered phrase query the store places each live
   * chapter summary above the bookmarks it shares a match with. `false`
   * skips that placement, for a caller that re-orders the page itself
   * (the MCP surface time-sorts the relevance page for a sort_by temporal
   * listing, which must hold the strongest lexical matches). Default
   * true. FlatStore only.
   */
  chapterPlacement?: boolean
  /**
   * Adaptive result count: let the score distribution decide how many
   * results return. topK becomes a BUDGET (results may be fewer when a
   * clear break comes early — a deliberate departure from the deleted
   * CAR, measured 2026-07-26), adaptiveMax caps expansion. Flat
   * distributions return the budget with low confidence, never a
   * fabricated break. FlatStore only.
   */
  adaptive?: boolean
  /** Cap for adaptive expansion. Default: topK * 3. */
  adaptiveMax?: number
  /** Receives the adaptive decision (returned count, confidence, flat
   *  flag) when `adaptive` ran — the MCP layer surfaces it as
   *  `_adaptive`. */
  onAdaptive?: (meta: { returnedK: number; confidence: number; flat: boolean }) => void
  /**
   * D1872: list the page by time. The page is chosen as a relevance search
   * chooses it, with no chapter placement and no seat, and then listed in
   * this order: the same matches, re-ordered (the query tool's `sort_by`).
   * `sortBy` is the other thing: the first matches in time, whatever their
   * strength. FlatStore only.
   */
  listing?: 'chronological' | 'reverse_chronological'
  /**
   * Re-rank the chosen page by each hit's score times its namespace's
   * weight (`metadata._namespace`; a namespace not named weighs 1). The
   * last stage: it moves no entry on or off the page (the query tool's
   * `namespace_weights`). FlatStore only.
   */
  namespaceWeights?: Record<string, number>
  /**
   * D1915: the rule the page is decided by: every number that shapes it
   * (search-page.ts). Omitted: `LIBRARY_RULE`, the served rule with recency
   * off, a page of five and no window. The query tool passes `SERVED_RULE`;
   * a bench or a judge passes the rule it tries. Every option above is laid
   * over the rule. FlatStore only.
   */
  rule?: RankingRule
}

/**
 * Shipped MCP-layer default for `conversation_window` (spec amendment
 * 2026-07-05, supersedes the EW2-derived default-0). Evidence at fixed
 * top_k through the production path: +4.89pp coverage on bm25 (+23/−0
 * discordants), +7.9pp under production caps (EW4), ~+1.2k tokens and
 * ~+1ms per query. EW2's tight-budget verdict still governs the opt-out:
 * callers on a hard reading budget should set 0 and raise top_k instead.
 * Applied by the server only for windowing (FlatStore) backends; the
 * library API stays explicit (omitted = off).
 */
export const DEFAULT_CONVERSATION_WINDOW = SERVED_RULE.window

export interface InsertOptions {
  decayExempt?: boolean
  decayRate?: number | undefined
  metadata?: Record<string, unknown>
  sourceLabel?: string
  readOnly?: boolean
  mediaRef?: MediaRef
  /**
   * Capture timestamp (Unix seconds) for the node's `createdAt`. Ingestion
   * passes the hook's capture time so drained backlogs keep honest
   * chronology (time_range, sort, conversation windows). `updatedAt` stays
   * insert time. FlatStore honors this; tree backends may ignore it (their
   * placement is embedding-driven, not time-driven).
   */
  createdAt?: number
  /**
   * Node IDs whose resume-pointer flags this insert supersedes. Applied
   * atomically with the insert (including dedup outcomes): deletes
   * `next_session`, demotes `status: "active"` → `"superseded"`, writes
   * `superseded_by` / `superseded_at` trace fields on each target. Targets'
   * content, embeddings, and other metadata are untouched (recall guarantee).
   * See docs/resume-pointer-lifecycle.md.
   *
   * Only a lane's own writer retires that lane's pointers (D169): a target
   * whose writer differs from this entry's (see references.ts
   * laneWriterOf) is left untouched and recorded as a reference in this
   * entry's `metadata.refs` instead, reported in `InsertResult.referenced`.
   */
  supersedes?: string[]
  /**
   * The client's own id for the call that made this insert, where the
   * client hands one in the request (Claude Code: `_meta`'s
   * `claudecode/toolUseId`, the same id its hooks carry as `tool_use_id`).
   * A tolerant hint (D668, D837): used only to match a folded call's echo
   * to the fold remembered for it (fold-memory.ts); never stored on a row.
   */
  callId?: string
  /**
   * The leg writing this row, named by its registration (D284, D331): the
   * library door's way to write as a leg. The store stamps the row with
   * the leg's writer, lane and trace from the registry (D293), never from
   * the caller's metadata; a checkpoint that names nothing as superseded
   * is stamped as superseding the checkpoint(s) the leg started from.
   * `door` names the door the caller is (default `library`).
   */
  leg?: { sessionId: string; agentId: string; door?: string }
  /**
   * An identity no hook registered, declared by the writer through the
   * library (D293): a role and, when it has one, the parent session it
   * says it serves. The store refuses nothing and checks nothing; it
   * stamps what was declared, marked declared, with the directory,
   * worktree and branch the door could read for `cwd` (default the
   * process's).
   */
  declared?: { role: string; parent?: string | null; door?: string; cwd?: string }
}

