/**
 * treecontext MCP server — the lexical journal's MCP surface.
 *
 * Exposes 8 tools:
 *   treecontext_insert, treecontext_query, treecontext_status,
 *   treecontext_delete, treecontext_clear, treecontext_export,
 *   treecontext_import, treecontext_merge_from_agent
 *
 * Transport: stdio only — HTTP was tombstoned at the 0.1 corpus audit
 * (2026-08-12; its tree-era consumers are gone). The tree-era tools
 * (checkpoint/update_summary/recover) left with the tree backend —
 * deletion phase, 2026-07-25.
 */

import { BriefRefusedError, CATCH_ALL_BRIEF_ROLE } from '../brief-policy.js'
import { WorkflowRunCloseRefusedError, WORKFLOW_RUN_CLOSE_REFUSAL_KIND } from '../workflow-run-close.js'
import type { TicketClaim } from '../ticket.js'
import { readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { takeCallRecord, unconsumedRecordsOf, settingsWireCallRecord, type CallRecord } from '../hooks/call-record.js'
import { echoToolOf, ECHO_OUTPUT_FENCED_KEY, REPLY_FENCE_KEY, REPLY_FROM_FILE_KEY, withReplyFence } from '../persistence/echo-index.js'
import { RECOVERY_QUOTES_FENCED_KEY } from '../persistence/recovery-snapshot.js'
import { claudeSettingsPath } from './agents.js'
import { McpServer } from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'
import { sanitizeError, type SanitizeOptions } from '../errors/sanitize.js'
import type { MemoryStore } from '../memory-store.js'
import { createMemoryStore } from '../memory-store-factory.js'
import { IngestionLoop, isIngestible, type IngestibleStore, type IngestionOptions } from './ingestion.js'
import { isVitalsSource, publishSidecarPanes } from './sidecar-blob.js'
import type { Database } from '../persistence/database.js'
import type { DeleteResult, QueryResult, InsertOptions, MediaRef, MediaFilter, BackendMode } from '../core/types.js'
import { DEFAULT_CONVERSATION_WINDOW } from '../core/types.js'
import { ambiguousReply } from '../id-prefix.js'
import { NodeNotFoundError, SchemaVersionError, StoreLockedError, TreecontextError } from '../errors/index.js'
import { INSTRUCTIONS_BRIEF_LEXICAL, resolveInstructions } from './instructions.js'
import { policyAllows, captureEnabled, effectivePolicy, type Policy } from './policy.js'
import { shieldResponse, defaultShieldConfig, cleanShieldDir, cleanLegacyShieldDir, type ShieldConfig } from './shielding.js'
import { serializeUnderCeiling, exceedsCeiling, exportOverCeilingMessage } from './reply-ceiling.js'
import { SessionStats } from './session-stats.js'
import { activeIndexCap, envIndexCapOverride, INDEX_CAP_ENV_FLOOR, STORE_BUDGET_CONFIG_KEY } from '../persistence/capture-constants.js'
import { pidRungReadableOn, readSessionBeacon, resolveCcSessionId, writeNamespaceAnnotation, type CcSessionResolution } from '../session-beacon.js'
import { CLAIMED_SESSION_KEY, STORE_SESSION_KEYS } from '../dedup-identity.js'
import { dbg, warn } from '../debug.js'
import type { FlatStore } from '../flat-store.js'
import { MAIN_WRITER, CLIENT_WRITER, fenceOpenedBy, isFencedKind, stampMetadata, WRITER_STAMP_KEYS, STORE_ONLY_KINDS, type WriterStamp, type CallCaller } from '../persistence/session-registry.js'
import { EXIT_BY_KEY } from './event-processing.js'
import { DRAIN_CALL_KEYS, STORE_ONLY_SOURCES } from '../persistence/capture-marks.js'

/** The marks the drain writes on a captured call from staging, never a
 *  caller's to claim (D400, D401, D404). */
const CAPTURE_MARK_KEYS = ['outcome', 'captured_from', 'tool_use_id', 'exit_type', 'stated_by'] as const
/** D1666: a namespace merge's back-pointer on its copy (flat-store.ts
 *  mergeFromNamespace), the store's alone. */
const MERGED_FROM_KEY = '_merged_from_node_id'

/** The `_meta` key Claude Code puts its own id for a tools/call under
 *  (seen live on 2.1.330, D837). */
export const CLIENT_CALL_ID_META = 'claudecode/toolUseId'

/** The name Claude Code gives itself in the MCP handshake (recorded:
 *  tests/fixtures/claude-code-hooks/2.1.332/*.mcp-requests.jsonl). */
const CLAUDE_CODE_CLIENT_NAME = 'claude-code'

/** D837: the client's call id a tools/call request carries in `_meta`, or
 *  null where it carries none or one not shaped as a call id. The server
 *  SDK hands a tool handler the request as `ctx.mcpReq`. */
export function callIdOfRequest(ctx: unknown): string | null {
  const meta = (ctx as { mcpReq?: { _meta?: Record<string, unknown> } } | null | undefined)?.mcpReq?._meta
  const id = meta?.[CLIENT_CALL_ID_META]
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null
}
import { ageText, pointerLabel, OTHER_LANES_NAMED, RESUME_POINTERS_LISTED } from '../references.js'
import { isoMoment } from '../packet-limit.js'
import { NOTICED_BY_STATUS, WORKER_AGENT_ID } from '../persistence/leg-registry.js'
import {
  DOOR_KEY, IDENTITY_KEY, RUN_OPEN_KIND, RUN_CLOSE_KIND, OPENED_BY_KEY, OPENED_VIA_KEY, CLOSED_BY_KEY, REASON_KEY,
  PARENT_RUN_KEY, PARENT_LEG_KEY, BY_SRC_KEY, BY_PENDING, BY_CALLER, runRowKindOf, CHECKPOINT_KIND,
} from '../runs.js'
import { KEY_LOOKUP_PARAM } from '../key-lookup.js'
import { LANE_LIST_PARAM, COUNT_LINE_KEY, BREADCRUMBS_KEY, NOTHING_KEY, NOTHING_ANYWHERE, SEARCH_ASIDE_LIMIT, emittedSize, countLine, composeBreadcrumbs, laneList as composeLaneList } from '../search-aside.js'
import { OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END } from '../subagent-endings.js'
import { RUN_READ_PAGE } from '../run-read.js'
import {
  INLINE_EXPORT_CAP, SECRETS_WARNING, buildHandoff, exportRun, checkRunForm, importToldMessage, pathNamesFile, resolveProjectPath, writeHandoffFile,
  type HandoffForm,
} from '../handoff.js'
import { DEFAULT_RECENCY_WEIGHT, SHADOW_RECENCY_WEIGHT, recordQueryTelemetry, telemetryEnabled } from './query-telemetry.js'
import { maxSupportedVersion } from '../persistence/migrations/index.js'
import { newerSchemaLine } from '../persistence/migrations.js'
import { RECORD_AUTHORISES_NOTHING } from '../record-guidance.js'

/** D1624 (review 12-4 N22), D1871: what the reply's top-level `fence`
 *  (D1623) says, in the two tool descriptions whose replies an agent reads
 *  rows from, and which kinds of read have none; status carries the key too
 *  and always says "closed". "Where it has one": an argument refused for its
 *  type or value is the SDK's own plain text and never reaches a handler. */
const replyFenceClause = (none: string): string =>
  `The reply's "fence", where it has one, is "opened" when it may hold text Claude Code wrote by itself (you asked for it), else "closed"; ${none} has none. `

/** D1871: whether an error's text holds nothing the store holds. The
 *  server's own errors, SQLite's and the file system's name arguments, ids,
 *  paths and counts, and each is a plain `Error` or this package's own. An
 *  error of the language may quote the value it met (JSON.parse the bytes it
 *  choked on, a TypeError a string), so one is never said to quote none. */
const quotesNoEntry = (err: unknown): boolean =>
  err instanceof TreecontextError || (err instanceof Error && Object.getPrototypeOf(err) === Error.prototype)

/**
 * The version serverInfo reports: the package's own, read once at module
 * load (same relative path the CLI's --version uses; src/server and
 * dist/server both sit two levels under the package root).
 */
const SERVER_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname ?? '.', '../../package.json'), 'utf8'),
    ) as { version?: string }
    return pkg.version ?? '0.0.0-unknown'
  } catch {
    return '0.0.0-unknown'
  }
})()

/** D1240: why a search's caller was not read from its call's own record,
 *  in the reply's words; said only where the time rule could not tell the
 *  caller (concurrent, ambiguous), beside the words D646 gives, and, by any
 *  tool that says it, where the session itself is a guess (D1810). */
export const CALL_RECORD_WHY = {
  noId: "the call carried no id of the client's for it",
  noRecord: "no record of this call's caller was found",
  otherSession: "the call's own record named another session than this connection's",
  otherTool: "the call's own record named another tool than this one",
  stale: "the call's own record was too old to say which session made it",
} as const

/** The key the reason is under: in the scope of a search's and a status's
 *  reply, and at the top of an insert's. */
export const CALL_RECORD_WHY_KEY = 'caller_record'

/** How many calls in a row that carry an id and find no record make the
 *  field check's sign S2 (the hook wired but leaving no records). */
export const CALL_RECORD_MISSES_FOR_SIGN = 3

/** How recent an unconsumed record of the same session and tool must be
 *  for a call that carried no id to be the sign S1, seconds. */
export const CALL_ID_SIGN_WINDOW_S = 10

/** D1811: how old a call's own record may be and still name the call's
 *  SESSION, seconds, one read again from the records used included. The
 *  client runs the hook to its end and then sends the call, so a record is
 *  moments old; the bound leaves room for another hook of the same call or
 *  a developer answering a permission prompt (both come between the two).
 *  It is there for a client whose call ids repeat in a later session (a
 *  gateway that numbers each conversation's calls): a record left from
 *  before a /clear must not name the session of a call after it. Past it
 *  the call is answered as one with no record. The record's word on the
 *  AGENT of a session the server knows exactly has no such bound (D1240). */
export const CALL_SESSION_MAX_AGE_S = 120

/** How many of the records used are kept in memory, for a call retried
 *  with the same id after its first attempt consumed its record. */
const USED_RECORDS_KEPT = 256

/** The insert-time writer stamps the registry could only read, not know
 *  (session-registry.ts resolveWriter); the call's echo makes them exact. */
/** The insert tool's content bound, for every row but a checkpoint under a
 *  run's key (D359). */
const INSERT_CONTENT_MAX = 50_000

const NON_EXACT_STAMPS: ReadonlySet<string> = new Set(['provisional', 'concurrent', 'ambiguous'])

/** D587: why the store refused a write, in a reply's words, from SQLite's
 *  own error or the lease's refusal; null for any other failure. */
export function storeRefusalOf(err: unknown): { reason: 'locked' | 'read-only' | 'full' | 'io'; words: string } | null {
  if (err instanceof StoreLockedError) return { reason: 'locked', words: 'the store is locked by another process' }
  const m = err instanceof Error ? err.message : String(err)
  if (/database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(m)) return { reason: 'locked', words: 'the store is locked by another process' }
  if (/readonly|read-only|SQLITE_READONLY/i.test(m)) return { reason: 'read-only', words: 'the store is read-only' }
  if (/database or disk is full|SQLITE_FULL/i.test(m)) return { reason: 'full', words: 'the disk the store is on is full' }
  if (/disk I\/O error|SQLITE_IOERR/i.test(m)) return { reason: 'io', words: 'the store\'s disk could not be written' }
  return null
}

/** D265: how long a tool call trusts the last read of the store's schema
 *  version. One PRAGMA at most this often, never a lock; a tool ERROR
 *  re-reads uncached (see toolError), so the window never lets a raw
 *  constraint error through. */
export const SCHEMA_CHECK_TTL_MS = 5_000

/** A tool call against a store migrated past this build (D265): its
 *  message is the one line the agent reads. */
class NewerSchemaError extends Error {
  constructor(line: string) {
    super(line)
    this.name = 'NewerSchemaError'
  }
}

// ── Server state ────────────────────────────────────────────────────

const sessionStats = new SessionStats()

let ctx: MemoryStore | null = null
let ingestionLoopRef: IngestionLoop | null = null
void ingestionLoopRef // reserved for status surfacing; assigned by initCapture

function getCtx(): MemoryStore {
  if (!ctx) throw new Error('Memory store not initialized. Call startServer() first.')
  return ctx
}

// ── Tool registration ───────────────────────────────────────────────

export interface CreateServerOptions {
  /**
   * Tool-access policy. Controls which tools are registered:
   *   - 'full' (default): all 8 tools
   *   - 'read_only': query/status/export only
   *   - 'contributor': adds insert, but still forbids
   *     delete/clear/import/merge_from_agent
   *
   * Takes precedence over `readOnly` when both are provided.
   */
  policy?: Policy
  /**
   * Deprecated shorthand. `readOnly: true` is equivalent to
   * `policy: 'read_only'`. Retained for backward compatibility; prefer
   * `policy`.
   */
  readOnly?: boolean
  /**
   * Optional runtime metadata surfaced by treecontext_status so agents
   * can see which store / namespace they are attached to without having
   * to inspect server stderr.
   */
  info?: {
    storeName?: string | null
    storePath?: string | null
    namespace?: string | null
    modelName?: string | null
  }
  /**
   * Best-effort acquisition of the namespace's primary claim (G4: a
   * lease heartbeat, not a lockfile). Called before every tool
   * invocation; must be idempotent, and must NOT throw when another
   * live process holds the role — since amendment 8 (2026-08-20,
   * tests/server/design/store-as-arbiter.md §8) a same-namespace second
   * server serves alongside the holder, writer safety being the store's
   * constraints rather than this hook. A non-contention error (a real
   * database failure) propagates and fails the tool call as itself.
   */
  lockHook?: () => void
  /**
   * Transport type for error sanitization. Over HTTP, unknown errors
   * are replaced with a generic message + correlation ID. Stdio passes
   * full messages through (local-trust model). Default: 'stdio'.
   */
  transport?: 'stdio'
  /** Byte threshold for output shielding. 0 = disabled. */
  shieldThreshold?: number
  /** Directory for shielded output files. */
  shieldDir?: string
  /**
   * Namespace tag injected into `metadata._namespace` on every insert
   * issued through this server instance. Daemon callers set this from
   * the per-session `X-Treecontext-Namespace` header. When omitted,
   * inserts are not namespace-tagged (current behavior).
   */
  namespace?: string | null
  /**
   * Session identifier injected into `metadata._session_id` on every
   * insert. Daemon callers pass the SDK-assigned session ID so the tree
   * can identify which connection produced a node. Accepts a function
   * so the ID can be resolved lazily (the SDK assigns it during the
   * initialize round-trip, after createServer has been called).
   */
  sessionId?: string | null | (() => string | null)
  /**
   * Explicit Claude Code session id (docs/session-identity.md
   * §3, resolution ladder rung 2 "explicit"). Daemon/HTTP callers pass the
   * `X-Treecontext-CC-Session` header value here so the server doesn't need
   * to guess via the pid beacon (which only applies to the stdio path — see
   * `claudePid`). Accepts a function for lazy resolution, mirroring
   * `sessionId`. When set, this always wins over the pid/beacon rungs.
   */
  ccSessionId?: string | null | (() => string | null)
  /** D424: the claim of a worker whose ticket this store holds no
   *  registration for (ticket.ts ticketClaimOf). Where the caller's own
   *  client session cannot be read exactly (the pid rung), the row is
   *  keyed to the session the door named and stamped with the ticket's
   *  role, `_writer_src` `ticket-claim`. */
  ticketClaim?: TicketClaim | null
  /** D1240's sign S2 reads whether the Claude Code settings wire the
   *  call-record hook, once per server life, from this file (default
   *  the one Claude Code reads, `claudeSettingsPath()`: `~/.claude/settings.json`,
   *  or CLAUDE_CONFIG_DIR's, D1440). Test-only knob. */
  claudeSettingsPath?: string
  /**
   * Override for the claude process's PID used by the rung-1 "pid" beacon
   * match (docs/session-identity.md §3). Defaults to
   * `process.ppid`, which is the real claude PID on the stdio path (the
   * hook wrapper and MCP launcher both `exec` into node — see
   * installer.ts). Test-only knob; production callers should never set
   * this.
   */
  claudePid?: number
  /** The platform the pid rung is judged for (pidRungReadableOn, D1812).
   *  Defaults to `process.platform`. Test-only knob: how a server on
   *  Windows resolves its session, run on any system. */
  clientPlatform?: NodeJS.Platform
  /**
   * Override for the working directory used by the rung-3 cross-project
   * beacon narrowing (docs/session-identity.md §7.5 adjunct). Defaults to
   * `process.cwd()`, which on the stdio path is the claude process's
   * project directory — the same value the hooks record in their
   * beacons. Test-only knob, mirroring `claudePid`.
   */
  claudeCwd?: string
  /**
   * Per-instance SessionStats. When provided, tool handlers record into
   * this instance instead of the module-level singleton. Daemon callers
   * create one per session for proper isolation.
   */
  sessionStats?: SessionStats
  /**
   * Override the agent-facing `instructions` string sent on the MCP
   * handshake. Defaults to INSTRUCTIONS_BRIEF_LEXICAL (the measured
   * winner of the activation eval).
   * Used by the activation eval harness to vary the Tier-1 instruction
   * channel, and the intended hook for a future
   * `--instructions verbose|brief` flag. Pass an empty string to simulate
   * a client that receives no server instructions.
   */
  instructions?: string
  /**
   * The project directory this server was started for: the directory the
   * CLI resolves the store from (`--project-dir`, TREECONTEXT_PROJECT_DIR,
   * or the working directory). The only place the export and import tools
   * read or write a handoff file by path (D199), and the project the
   * file's head names. Never taken from the agent. Defaults to
   * `process.cwd()`, which is what the CLI resolves when nothing is set.
   */
  projectDir?: string
  /**
   * TEST-ONLY schema ceiling override (D265; precedent the ingestion
   * loop's `stagingMaxBytes`): the highest store version this server
   * serves, default `maxSupportedVersion`. The charter's "newer server"
   * is this binary given one version more. Production never sets it.
   */
  schemaCeiling?: number
}

/**
 * Create an MCP server with all treecontext tools.
 *
 * When `injectedCtx` is provided, all tools use it directly instead of
 * the module-scoped `ctx` set by `startServer()`. This allows tests to
 * drive the full MCP transport path without stdio.
 */
export function createServer(
  injectedCtx?: MemoryStore,
  opts: CreateServerOptions = {},
): McpServer {
  const serverOpts = opts
  const stats = opts.sessionStats ?? sessionStats
  const resolve = injectedCtx ? () => injectedCtx : getCtx
  const policy: Policy = effectivePolicy(opts.policy, opts.readOnly)
  const staticInfo = opts.info ?? {}
  const getInfo = (): NonNullable<CreateServerOptions['info']> => staticInfo
  const projectDir = opts.projectDir ?? process.cwd()
  const projectName = basename(projectDir) || projectDir

  const shieldConfig: ShieldConfig = defaultShieldConfig({
    thresholdBytes: opts.shieldThreshold ?? 0,
    ...(opts.shieldDir ? { shieldDir: opts.shieldDir } : {}),
  })

  /** Apply shielding to a tool result, returning the (possibly modified) result. */
  const maybeShield = (toolName: string, result: { content: Array<{ type: 'text'; text: string }>; isError?: boolean }) => {
    if (result.isError || shieldConfig.thresholdBytes === 0) return result
    const first = result.content[0]
    if (!first || first.type !== 'text') return result
    const sr = shieldResponse(toolName, first.text, shieldConfig)
    if (!sr.shielded) return result
    return { content: [{ type: 'text' as const, text: sr.text }] }
  }

  const server = new McpServer(
    {
      name: 'treecontext',
      version: SERVER_VERSION,
    },
    {
      // Default: BRIEF. The activation eval (t10, AC1 PASS) showed VERBOSE
      // uniquely suppresses memory-necessary activation (55% vs 100%) while
      // costing 405 more always-on tokens, and Claude Code's 2KB instruction
      // cap truncates VERBOSE mid-sentence in production anyway. Pass
      // opts.instructions to override (used by the activation eval
      // harness; empty string disables them).
      instructions: opts.instructions ?? INSTRUCTIONS_BRIEF_LEXICAL,
    },
  )
  const sanitizeOpts: SanitizeOptions = { transport: opts.transport ?? 'stdio' }

  // D265 — the stale server steps aside. Every tool call first reads the
  // store's schema version (cached SCHEMA_CHECK_TTL_MS), independent of
  // the drain, and a store a newer treecontext has migrated past this
  // build answers every tool with one line telling the agent to restart.
  const schemaCeiling = opts.schemaCeiling ?? maxSupportedVersion
  if (opts.schemaCeiling !== undefined) {
    try {
      const s = (resolve() as Partial<IngestibleStore>).store
      s?.database?.setWriteSchemaCeiling?.(opts.schemaCeiling)
    } catch { /* factory not yet initialized */ }
  }
  let schemaReadAt = -Infinity
  let schemaSeen = 0
  /** The restart line when the store is past this build, else null.
   *  `uncached` forces the PRAGMA. A store with no schema to read (an
   *  injected non-SQLite MemoryStore) or a read that fails is never
   *  called stale: the call proceeds and fails, if it fails, as itself. */
  const newerSchema = (uncached = false): string | null => {
    const now = Date.now()
    if (uncached || now - schemaReadAt >= SCHEMA_CHECK_TTL_MS) {
      let store: IngestibleStore['store'] | undefined
      try {
        store = (resolve() as Partial<IngestibleStore>).store
      } catch {
        return null
      }
      if (!store || typeof store.liveSchemaVersion !== 'function') return null
      try {
        schemaSeen = store.liveSchemaVersion()
        schemaReadAt = now
      } catch {
        return null
      }
    }
    return schemaSeen > schemaCeiling ? newerSchemaLine(schemaSeen, schemaCeiling) : null
  }
  /** The one-line reply (the tool's error reply, its text the line and
   *  nothing else). */
  const newerSchemaReply = (line: string) =>
    ({ content: [{ type: 'text' as const, text: line }], isError: true as const })

  /** Format a tool error response with proper sanitization. */
  const toolError = (err: unknown) => {
    if (err instanceof NewerSchemaError) return newerSchemaReply(err.message)
    if (err instanceof SchemaVersionError) {
      const live = err.storeVersion ?? schemaSeen
      const ceil = err.ceiling ?? schemaCeiling
      schemaSeen = live
      schemaReadAt = Date.now()
      return newerSchemaReply(newerSchemaLine(live, ceil))
    }
    // Any other failure re-reads the version uncached: a migration that
    // landed inside the cache window answers with the restart line, never
    // the raw constraint error it caused (the insert path is where
    // beta.1's still-running rc.7 server died).
    const line = newerSchema(true)
    if (line) return newerSchemaReply(line)
    const { message, correlationId } = sanitizeError(err, sanitizeOpts)
    const payload: Record<string, string> = { error: message }
    if (correlationId) payload.correlationId = correlationId
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload) }], isError: true as const }
  }
  /** D1871: the refusal or warning of a read (query, status, export),
   *  which shows no entry, says the fence closed too, so the journal shows
   *  it in its record of the call (an error on Claude Code only: Codex CLI
   *  reports no result for a call answered with one, and Antigravity CLI
   *  writes words of its own ahead of the reply's). Never for a reply that can hold an
   *  entry's text, nor for one a ruling gives no word (D1623: a key lookup,
   *  a lane list, a run's export, a session read; D199: a file written).
   *  tests/tool-words.test.ts lists every reply and what each says. */
  const closedReply = (body: Record<string, unknown>, indent?: number) =>
    ({ content: [{ type: 'text' as const, text: withReplyFence(JSON.stringify(body, null, indent), 'closed') }] })
  /** The error reply of a read: toolError's, closed where the error quotes
   *  no entry (quotesNoEntry); the restart line stays plain text (D265). */
  const readError = (err: unknown) => {
    const reply = toolError(err)
    return quotesNoEntry(err) ? { ...reply, content: [{ type: 'text' as const, text: withReplyFence(reply.content[0]!.text, 'closed') }] } : reply
  }
  /** D587: a write through the tools that the store refused is said to be
   *  not stored, with why, and never as stored; nothing is held to be
   *  written later, so the agent writes it again once the store can be
   *  written. Null for a failure that is not the store refusing the write
   *  (the caller's own error reply stands). */
  const notStoredReply = (err: unknown) => {
    const why = storeRefusalOf(err)
    if (why === null) return null
    const raw = err instanceof Error ? err.message : String(err)
    return {
      content: [{
        type: 'text' as const,
        text: JSON.stringify({
          stored: false,
          reason: why.reason,
          error: `The entry was not stored, because ${why.words} (${raw}). Nothing was kept to be written later: write it again once the store can be written; treecontext doctor says why it cannot.`,
        }, null, 2),
      }],
      isError: true as const,
    }
  }
  const ensureReady = async (): Promise<void> => {
    // The version check comes first: a stale server takes no lease.
    const line = newerSchema()
    if (line) throw new NewerSchemaError(line)
    if (opts.lockHook) opts.lockHook()
  }

  // Session-identity resolution (docs/session-identity.md
  // §3). Resolved lazily at first insert (the store path isn't known until
  // then in manager/CtxManager mode) and cached for the process lifetime —
  // but ONLY a rung-1 "pid" exact match is cached; explicit/beacon-unanimous/
  // beacon-ambiguous/absent are re-resolved on every insert (cheap: one stat
  // + a small directory listing) since a beacon can appear shortly after the
  // server starts (SessionStart hook racing the first tool call) and a
  // unanimous read can turn ambiguous when a second session comes up.
  // Finding 47 (D893): the cached match stands only while the client's pid
  // beacon still names its session. A /branch keeps the client's process
  // (and this server) and its start rewrites that beacon to the branch:
  // the beacon is read again (one small file) before the cache is used. A
  // beacon gone or unreadable leaves the cached match as it was.
  // G-4 (D1170): a beacon that names another session drops the cache only
  // where the store shows the cached session over or continued by it (its
  // end recorded, or the named session linked to it by a /clear or as its
  // branch: session-ends.ts sessionGaveWayTo, one read, on this mismatch
  // path only). A session that started under the same client process while
  // the cached one goes on (a `claude agents` screen's) rewrote the beacon
  // and its successor's prompt never takes it back: the cache stands, as
  // it did before Finding 47.
  let cachedPidResolution: CcSessionResolution | null = null
  /** `callSession`: the session this call's own record names, where it is
   *  usable (sessionToldBy, D1810); read only where no exact rung answers,
   *  and never remembered past its call. */
  const resolveCcSession = (callSession: string | null = null): CcSessionResolution => {
    if (cachedPidResolution) {
      const dbPath = getInfo().storePath
      const now = dbPath ? readSessionBeacon(dbPath, serverOpts.claudePid ?? process.ppid) : null
      if (now === null || now.cc_session_id === cachedPidResolution.ccSessionId) return cachedPidResolution
      if (!cachedGaveWay(cachedPidResolution.ccSessionId, now.cc_session_id)) return cachedPidResolution
      cachedPidResolution = null
    }
    const explicit = typeof serverOpts.ccSessionId === 'function'
      ? serverOpts.ccSessionId()
      : (serverOpts.ccSessionId ?? null)
    const dbPath = getInfo().storePath
    if (!dbPath) return { ccSessionId: explicit, src: explicit ? 'explicit' : null }
    const resolution = resolveCcSessionId(dbPath, {
      claudePid: serverOpts.claudePid ?? process.ppid,
      stdio: (serverOpts.transport ?? 'stdio') === 'stdio',
      pidRung: pidRungReadableOn(serverOpts.clientPlatform ?? process.platform),
      explicitCcSessionId: explicit,
      callSession,
      cwd: serverOpts.claudeCwd ?? process.cwd(),
    })
    if (resolution.src === 'pid') cachedPidResolution = resolution
    // D424: a ticketed worker with no registration here and no client
    // session of its own (a `claude -p` child's hook registers one, read
    // by the pid rung) is never another client's session a beacon left in
    // this directory: its session is the one its door named.
    else if (ticketClaim) return { ccSessionId: ticketClaim.session, src: 'explicit' }
    return resolution
  }
  /** D1170: the store shows `cached` over or continued by `named`; a
   *  store that cannot say (no such reader, an unreadable store) keeps the
   *  cache. */
  const cachedGaveWay = (cached: string | null, named: string): boolean => {
    if (cached === null) return true
    try {
      const s = resolve() as Stamping
      return typeof s.sessionGaveWayTo === 'function' && s.sessionGaveWayTo(cached, named) === true
    } catch { return false }
  }
  /** One resolution a call (property 3, D1170): the call record's take and
   *  the handler after it read the client's session once between them, so
   *  a beacon that names another session costs one store read a call, not
   *  one for each of them. Keyed by the request's own context object. */
  const resolvedForCall = new WeakMap<object, CcSessionResolution>()
  /** The session each request's own record names (takeCall), by the same key. */
  const toldForCall = new WeakMap<object, string>()
  const resolveCcSessionFor = (ctx: unknown): CcSessionResolution => {
    if (typeof ctx !== 'object' || ctx === null) return resolveCcSession()
    const had = resolvedForCall.get(ctx)
    if (had !== undefined) return had
    const cc = resolveCcSession(toldForCall.get(ctx) ?? null)
    resolvedForCall.set(ctx, cc)
    return cc
  }
  const ticketClaim = serverOpts.ticketClaim ?? null
  const claims = (cc: CcSessionResolution): boolean => ticketClaim !== null && cc.ccSessionId === ticketClaim.session

  // D190: who wrote a row written through the tools. The server knows
  // the Claude Code session (above) but not, from the transport, whether
  // the orchestrator or one of its subagents is calling — they share the
  // session and this connection. It looks the session up in the registry
  // the hooks keep (persistence/session-registry.ts). A session whose own
  // identity is ambiguous here is not looked up: its stamp would be a
  // guess about a guess.
  type Stamping = MemoryStore & Partial<Pick<FlatStore, 'writerStampFor' | 'subagentScopeFor' | 'selfOfSession' | 'placedLaneOf' | 'retirePhantoms'
    | 'openRun' | 'closeRun' | 'sessionGaveWayTo' | 'legOf' | 'lookupKeyReply' | 'runScopeFor' | 'searchAside' | 'subagentLanes' | 'runLabels' | 'laneRowCounts' | 'hasSubagentLanes' | 'laneHasHelpers' | 'hasLiveWorkflowLane' | 'callerSessionAgrees'>>
  /**
   * What a search reply of a session's own agent carries beside its hits
   * (search-aside.ts): the breadcrumbs into the helpers' trails the lane's
   * search cut (D553), that nothing matched anywhere where nothing did
   * (D636), and the count line, last (D556). Two reads of the store beside
   * the search: the lanes (one registry read, one read of their summaries)
   * and the trails' matches (one GROUP BY); the run's labels only for the
   * runs whose lanes are named. Choice 6: a store that cannot be read for
   * them never fails the search; the line says it could not be read.
   */
  const searchAsideOf = (
    store: Stamping,
    text: string,
    lane: string | null,
    sessionId: string | null,
    filters: {
      timeRange?: { after?: number; before?: number }
      metadataFilter?: Record<string, unknown>
      mediaFilter?: MediaFilter
      excludeNamespaces?: string[]
    },
    hits: number,
  ): Record<string, unknown> => {
    if (typeof store.subagentLanes !== 'function' || typeof store.searchAside !== 'function' || typeof store.runLabels !== 'function'
      || typeof store.hasSubagentLanes !== 'function' || typeof store.laneHasHelpers !== 'function') return {}
    const out: Record<string, unknown> = {}
    let line: string
    try {
      // A store with no subagent lane reads nothing more for the line.
      const lanes = store.hasSubagentLanes()
      line = countLine(lanes ? (sessionId !== null ? store.subagentLanes(sessionId) : store.subagentLanes()) : [], sessionId !== null ? 'chain' : 'store')
    } catch (err) {
      line = `The lanes that have no summary could not be counted: ${err instanceof Error ? err.message : String(err)}`
    }
    try {
      // The trails are read only where the search cut some: a placed lane
      // in whose sessions a subagent lane is registered, or a worker that
      // one of them started (D1913).
      const cut = lane !== null && store.laneHasHelpers(lane)
      if (cut || hits === 0) {
        const found = store.searchAside(text, cut ? lane : null, { ...filters, anywhere: hits === 0 })
        const crumbs = composeBreadcrumbs(found.trails, (r) => store.runLabels!(r), SEARCH_ASIDE_LIMIT - emittedSize(COUNT_LINE_KEY, line))
        if (crumbs !== null) out[BREADCRUMBS_KEY] = crumbs
        else if (found.anywhere === false) out[NOTHING_KEY] = NOTHING_ANYWHERE
      }
    } catch (err) {
      dbg('server', 'search aside failed — the reply carries the count line alone', { error: err instanceof Error ? err.message : String(err) })
    }
    out[COUNT_LINE_KEY] = line
    return out
  }

  // ── D1240: the call record ─────────────────────────────────────
  // The PreToolUse hook writes one file per treecontext call naming the
  // agent that makes it (hooks/call-record.ts); every handler reads and
  // deletes its own at its top, used or not, so none is left for the sweep
  // but those of calls that never arrived. A call retried with the same id
  // after its first attempt consumed the record is answered from the
  // records used (`used`). The field check's two signs are read here, each
  // from what this call shows, never from an earlier sighting (the attack
  // on the design, break 4).
  type CallTake = { callId: string | null; record: CallRecord | null; tool: string }
  const used = new Map<string, CallRecord>()
  let missesInRow = 0
  let hookWired: boolean | null = null
  let idSeenWorking = false
  let recordSeenWorking = false
  const fieldStore = (): (Stamping & Partial<Pick<FlatStore, 'noteFieldSighting' | 'noteFieldWorking'>>) | null => {
    try { return resolve() as Stamping & Partial<Pick<FlatStore, 'noteFieldSighting' | 'noteFieldWorking'>> } catch { return null }
  }
  /** D1810, D1811: the session a call's record names for that call: the
   *  record is of the tool being served and moments old. */
  const sessionToldBy = (r: CallRecord | null, tool: string): string | null =>
    (r !== null && echoToolOf(r.toolName) === tool && Math.abs(Date.now() / 1000 - r.at) <= CALL_SESSION_MAX_AGE_S ? r.sessionId : null)
  const takeCall = (ctx: unknown, tool: string): CallTake => {
    const take = readCall(ctx, tool)
    const told = sessionToldBy(take.record, tool)
    if (told !== null && typeof ctx === 'object' && ctx !== null) toldForCall.set(ctx, told)
    return take
  }
  const readCall = (ctx: unknown, tool: string): CallTake => {
    const callId = callIdOfRequest(ctx)
    let dbPath: string | null = null
    try { dbPath = getInfo().storePath ?? null } catch { dbPath = null }
    if (!dbPath) return { callId, record: null, tool }
    const now = Date.now() / 1000
    try {
      if (callId === null) {
        // S1: the record its PreToolUse wrote is there, the id is not.
        const cc = resolveCcSessionFor(ctx)
        // Where several sessions are live the call is one of theirs
        // (D1813), read only for Claude Code: another client in the same
        // directory never sends the id, and another session's record in
        // flight beside its call would be no sign.
        const sessions = cc.ccSessionId === null ? []
          : !cc.ambiguous ? [cc.ccSessionId]
            : server.server.getClientVersion()?.name === CLAUDE_CODE_CLIENT_NAME ? cc.candidates ?? [] : []
        const waiting = sessions.flatMap((s) => unconsumedRecordsOf(dbPath, s, tool, now, CALL_ID_SIGN_WINDOW_S))
        if (waiting.length > 0) fieldStore()?.noteFieldSighting?.({ id: 'call-id', at: now, version: null, task: waiting[0]!.callId })
        return { callId, record: null, tool }
      }
      if (!idSeenWorking) { idSeenWorking = true; fieldStore()?.noteFieldWorking?.('call-id', now) }
      let record = takeCallRecord(dbPath, callId)
      if (record !== null) {
        used.delete(callId)
        used.set(callId, record)
        if (used.size > USED_RECORDS_KEPT) used.delete(used.keys().next().value as string)
        missesInRow = 0
        if (!recordSeenWorking) { recordSeenWorking = true; fieldStore()?.noteFieldWorking?.('call-record', now) }
        return { callId, record, tool }
      }
      record = used.get(callId) ?? null
      if (record !== null) return { callId, record, tool }
      // S2: the settings wire the hook (read once), and calls that carry
      // the id keep finding no record.
      missesInRow++
      if (hookWired === null) hookWired = settingsWireCallRecord(serverOpts.claudeSettingsPath ?? claudeSettingsPath())
      if (hookWired && missesInRow >= CALL_RECORD_MISSES_FOR_SIGN) {
        fieldStore()?.noteFieldSighting?.({ id: 'call-record', at: now, version: null, agents: missesInRow, task: callId })
      }
    } catch (err) {
      dbg('server', 'the call record could not be read — the time rule answers', { error: err instanceof Error ? err.message : String(err) })
    }
    return { callId, record: null, tool }
  }
  /** The caller a call's record names, where it is this call's and this
   *  connection's, or the reason it is not used. */
  const callerOf = (take: CallTake, cc: CcSessionResolution, store: Stamping & Partial<Pick<FlatStore, 'callerSessionAgrees'>>): { caller: CallCaller | null; why: string | null } => {
    if (take.callId === null) return { caller: null, why: CALL_RECORD_WHY.noId }
    const r = take.record
    if (r === null) return { caller: null, why: CALL_RECORD_WHY.noRecord }
    if (echoToolOf(r.toolName) !== take.tool) return { caller: null, why: CALL_RECORD_WHY.otherTool }
    if (cc.ccSessionId !== null && !cc.ambiguous && typeof store.callerSessionAgrees === 'function' && !store.callerSessionAgrees(cc.ccSessionId, r.sessionId)) {
      return { caller: null, why: CALL_RECORD_WHY.otherSession }
    }
    return { caller: { sessionId: r.sessionId, agentId: r.agentId, agentType: r.agentType }, why: null }
  }

  /** D1810: why the call's own record did not name its session, where the
   *  session is a guess among several live ones; null elsewhere. A record
   *  that is this call's and still named nothing was too old (D1811). */
  const whyAGuess = (cc: CcSessionResolution, why: string | null): string | null =>
    (cc.ambiguous === true ? why ?? CALL_RECORD_WHY.stale : null)

  const writerStamp = (ctx: MemoryStore, cc: CcSessionResolution, caller: CallCaller | null = null): WriterStamp => {
    const store = ctx as Stamping
    if (typeof store.writerStampFor !== 'function' || cc.ccSessionId === null || cc.ambiguous) return { src: 'unregistered' }
    // D424: the ticket's own words, where this store holds no
    // registration for the worker: the role, and the parent as declared.
    if (ticketClaim !== null && claims(cc)) {
      return { src: 'ticket-claim', writer: ticketClaim.role, ...(ticketClaim.parent ? { trace: { _parent: ticketClaim.parent, _parent_src: 'declared' } } : {}) }
    }
    try {
      return store.writerStampFor(cc.ccSessionId, caller)
    } catch (err) {
      dbg('server', 'writer stamp lookup failed — row stamped unregistered', { error: err instanceof Error ? err.message : String(err) })
      return { src: 'unregistered' }
    }
  }

  // ── treecontext_insert (mutating) ───────────────────────────────

  if (policyAllows(policy, 'treecontext_insert')) server.registerTool(
    'treecontext_insert',
    {
      description: 'Store an observation, decision, finding, or passage into working memory.',
      inputSchema: z.object({
      content: z.string().min(1).describe(
        'The text to store. Be specific — vague entries produce poor summaries. '
        + 'Up to 50000 characters, except a checkpoint under a run\'s key, which '
        + 'the checkpoint cap governs instead.',
      ),
      decay_exempt: z.boolean().default(false).describe(
        'When true, this node is protected from retention eviction and ' +
        'demotion — it is never archived away or shrunk by the storage valve.',
      ),
      metadata: z.record(z.string(), z.unknown()).optional().describe(
        'Optional structured metadata dict for filtering during queries. '
        + 'refs: the id (or ids) of earlier entries this one responds to; they '
        + 'then show it as referencedBy, and the earlier entries stay untouched. '
        + 'brief_for: a worktree name or subagent role this entry briefs; a '
        + 'session starting in that worktree is handed it, and a subagent of '
        + 'that role finds it in its default search. The writer is stamped '
        + 'by the store and said back as writer. kind "checkpoint" with run and '
        + 'key is numbered by the store when it lands. kind "run-open" or '
        + '"run-close" with run records the run\'s open or close as the harness '
        + 'does, by this writer; a close takes its reason from reason, else '
        + 'from content.',
      ),
      supersedes: z.array(z.string().min(1)).max(100).optional().describe(
        'Node IDs whose resume-pointer flags this insert supersedes (e.g. a '
        + 'prior plan or close-out this entry replaces). Clears next_session, '
        + 'demotes status "active" to "superseded", and writes a superseded_by '
        + 'trace on each target. Targets stay fully queryable. A target '
        + 'another writer wrote is never changed: it is recorded in this '
        + "entry's refs instead and listed as referenced. A client the server "
        + 'cannot place may retire a chapter written before the store recorded '
        + 'writers, where no session has run in the main checkout; the '
        + 'retirement is recorded on both entries and listed as retired_across. '
        + 'While the store cannot tell the writer exactly (stamped provisional '
        + 'or ambiguous) the supersession is held as pending, listed as '
        + 'supersession_pending, and applied when the call\'s echo names the writer.',
      ),
      media_ref: z.object({
        uri: z.string().describe('URI to the content (file://, https://, etc.)'),
        mime_type: z.string().describe('MIME type (image/png, audio/wav, etc.)'),
        filename: z.string().optional(),
        extension: z.string().optional(),
        size_bytes: z.number().optional(),
        extracted: z.record(z.string(), z.unknown()).optional().describe(
          'Extracted metadata: dimensions, codec, duration, GPS, etc.',
        ),
      }).optional().describe(
        'Reference pointer to non-text content. The content field must contain '
        + 'a text description of the media; the actual binary lives at the URI.',
      ),
      }),
    },
    async ({ content, decay_exempt, metadata, supersedes, media_ref }, ctx?: unknown) => {
      // D1240: this call's record is consumed at once, used or not; D1350:
      // it names the writer the row is stamped with (below).
      const call = takeCall(ctx, 'treecontext_insert')
      const t0 = Date.now()
      // D837: the client's call id, where it sends one (Claude Code puts it
      // in the request's `_meta` as `claudecode/toolUseId`, the id its hooks
      // carry as `tool_use_id`); a hint, unused when absent or malformed.
      const callId = callIdOfRequest(ctx)
      // D359: the content bound is every row's but a checkpoint under a run's
      // key, which the checkpoint cap governs (a long state is refused once
      // with the shape asked for, not turned away at the door).
      if (content.length > INSERT_CONTENT_MAX && runRowKindOf(metadata ?? null) !== CHECKPOINT_KIND) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Input validation error: Invalid arguments for tool treecontext_insert: content: Too big: expected string to have <=${INSERT_CONTENT_MAX} characters` }],
        }
      }
      try {
        await ensureReady()
        const opts: InsertOptions = {}
        if (callId !== null) opts.callId = callId
        if (decay_exempt) opts.decayExempt = decay_exempt
        // Normalize the `metadata.supersedes` alias: agents write it
        // spontaneously, so honor it (string or string[]), merge with the
        // top-level param, and strip it from the stored metadata — the
        // trace fields land on the targets instead.
        const metadataCopy = metadata ? { ...metadata } : undefined
        let supersedesList: string[] = supersedes ?? []
        if (metadataCopy && 'supersedes' in metadataCopy) {
          const alias = metadataCopy.supersedes
          if (typeof alias === 'string') supersedesList = [...supersedesList, alias]
          else if (Array.isArray(alias)) {
            supersedesList = [...supersedesList, ...alias.filter((x): x is string => typeof x === 'string')]
          }
          delete metadataCopy.supersedes
        }
        // The `_handoff_*` keys are the importer's own marks (D165): only
        // treecontext_import writes them, so a caller's copy is a forgery
        // that would read as "imported from <file>" and place the row in a
        // handoff lane. They are dropped, never stored.
        let sourceIgnored: string | undefined
        let kindIgnored: string | undefined
        if (metadataCopy) {
          for (const k of Object.keys(metadataCopy)) if (k.startsWith('_handoff_')) delete metadataCopy[k]
          // The writer stamp is the store's alone (D169, D190): a caller's
          // `_writer`, `_worktree` and kin are a claim, dropped like the
          // importer's marks, and the stamp below replaces them.
          for (const k of WRITER_STAMP_KEYS) delete metadataCopy[k]
          // So is how the row's session was told (D1814): a copied
          // `_cc_session_prev` would read as a session this insert's echo
          // displaced, and raise D1813's sign where nothing was wrong.
          for (const k of STORE_SESSION_KEYS) delete metadataCopy[k]
          // D404: what decided a captured call's class is the drain's mark
          // (`exit_by`), never a caller's: a note claiming `exit_by` client
          // would be counted as the client's word.
          delete metadataCopy[EXIT_BY_KEY]
          // D408: a capture-gap row's call id (`gap_tool_use_id`) and a
          // resolved entry's marks (`resolved_by`, `resolved_at`,
          // `resolved_how`) are the drain's: a caller's copy would hide a
          // call's trace from the turn's end and the purge, or read as a
          // call resolved. Dropped on every row.
          for (const k of DRAIN_CALL_KEYS) delete metadataCopy[k]
          // The client session a worker's captured row was staged in is the
          // drain's word (ingestion.ts, workerLaneOf), read by the capture
          // gates (capture-marks.ts callSessionSql): never a caller's.
          delete metadataCopy['_client_session_id']
          // The sources only the store writes (STORE_ONLY_SOURCES): a
          // capture-gap row (a hole the drain found; its `gap_id` is what the
          // drain reads to write a dropped event's row once) and a recovery
          // snapshot (its claim is what the drain dedups by, D375). A
          // caller's copy would hide a real gap or recovery note, or show a
          // hole that is not one, so the label is dropped and said back.
          if (typeof metadataCopy['source'] === 'string' && STORE_ONLY_SOURCES.includes(metadataCopy['source'])) {
            sourceIgnored = metadataCopy['source']
            delete metadataCopy['source']
          }
          // D1660 (reversing the allowance this comment once made, that a
          // caller may label its row a capture): the tools door writes
          // notes. `auto-capture` is the hooks' label alone, the word every
          // reader of "the developer said it" trusts (the packet's turns,
          // the window's anchor, a hit's role, the turn start); a caller's
          // is dropped and said back, the note kept, as for a store-only
          // source. A program with no hooks that keeps its own captures
          // writes them through the library (N10). The capture marks a
          // caller sent with the label are dropped with it (D400, D401,
          // D404): what a client's own event said about a call is the
          // drain's to write from staging.
          if (metadataCopy['source'] === 'auto-capture') {
            sourceIgnored = 'auto-capture'
            delete metadataCopy['source']
            for (const k of CAPTURE_MARK_KEYS) delete metadataCopy[k]
          }
          // D1619: the kinds only the store writes (STORE_ONLY_KINDS): the
          // client's own rows (a side call, a compaction summary, the legacy
          // internal summary), a subagent's summary (the stop hook's and the
          // doors' word), the client's envelope (D1570, the mark the hook
          // sets) and another session's message (D1767, the same). A caller's copy would forge the fence's mark or open a
          // row's way into a lane's reports, so the label is dropped and
          // said back, as a store-only source is.
          if (typeof metadataCopy['kind'] === 'string' && STORE_ONLY_KINDS.includes(metadataCopy['kind'])) {
            kindIgnored = metadataCopy['kind']
            delete metadataCopy['kind']
          }
          // On a row that never claimed to be a capture the capture marks
          // are ordinary words (an `outcome` of a decision) and stay.
          // D1622: the stamps saying a row's text came through the fence
          // are the drain's to write, never a caller's (a forged one would
          // show an old reply's Output as stored).
          delete metadataCopy[ECHO_OUTPUT_FENCED_KEY]
          delete metadataCopy[RECOVERY_QUOTES_FENCED_KEY]
          // D1666 (attack2 F9): a namespace merge's back-pointer is the
          // store's: an import takes the id it names as already carried
          // (flat-store.ts importJson), so a caller's copy would stop a
          // later import of that id.
          delete metadataCopy[MERGED_FROM_KEY]
        }
        if (supersedesList.length > 0) opts.supersedes = supersedesList
        // Merge namespace/session tags onto user-provided metadata.
        // User keys win over auto-tags only for non-reserved keys; the
        // `_namespace` / `_session_id` reserved keys are always set when
        // configured at the server level.
        const namespaceTag = serverOpts.namespace ?? null
        const sessionIdTag = typeof serverOpts.sessionId === 'function'
          ? serverOpts.sessionId()
          : (serverOpts.sessionId ?? null)
        // Session-identity fix (docs/session-identity.md
        // §3): `_conn_id` is the renamed field for what `_session_id` means
        // today (MCP connection identity) — written alongside the unchanged
        // `_session_id` for the deprecation window. `_cc_session_id` +
        // `_cc_session_src` are the resolution-ladder result (the real
        // Claude Code session UUID); rung 4 ("absent") writes nothing
        // rather than guess.
        const ccResolution = resolveCcSessionFor(ctx)
        // D1350 (amending D240's insert clause): the call's own record, where
        // it is usable, names the writer exactly at the call (`call`); the
        // registry's reading (self, concurrent, provisional, ambiguous) and
        // the echo's correction of it are for a call with no record.
        const told = callerOf(call, ccResolution, resolve() as Stamping)
        const stamp = writerStamp(resolve(), ccResolution, told.caller)
        // D376: a store that records writers says so of a caller it could
        // not place, `_writer_src` `unregistered`: the undetermined
        // writers' lane, never main's (references.ts UNKNOWN_LANE).
        const recordsWriters = typeof (resolve() as Stamping).writerStampFor === 'function'
        // D288, D391: a ticket-door worker's lane is its whole session, the
        // one serve trusts (trustedWorkerLane) and the registry stamped as
        // the worker's own; the row's session is that lane, never a
        // `session_id` the caller's metadata names, which would key the
        // worker's row, and its dedup, to another lane's session. Said back
        // as session_id_ignored. Any other caller whose session the server
        // resolved is held to it below (D1664); a caller with none keeps its
        // `session_id`.
        let sessionIdIgnored: unknown
        // A null or empty `session_id` names no session: where the server
        // resolved the caller's, it is no claim and is not said back
        // (review 13-1 N5).
        if (ccResolution.ccSessionId !== null && metadataCopy && (metadataCopy['session_id'] === null || metadataCopy['session_id'] === '')) delete metadataCopy['session_id']
        const workerLane = ((stamp.src === 'declared' && stamp.agentId === WORKER_AGENT_ID) || stamp.src === 'ticket-claim') && ccResolution.ccSessionId !== null
        if (workerLane && metadataCopy && metadataCopy['session_id'] !== undefined) {
          sessionIdIgnored = metadataCopy['session_id']
          delete metadataCopy['session_id']
        } else if (ccResolution.ccSessionId !== null && metadataCopy && metadataCopy['session_id'] !== undefined
          && metadataCopy['session_id'] !== ccResolution.ccSessionId) {
          // D1664 (attack2 F6): where the server resolved the caller's
          // session, a `session_id` the caller's metadata names is a claim:
          // it would key the row, and so a chapter or a bookmark, into
          // another session's chain, to head that session's packet after a
          // /clear. Kept as `claimed_session_id`, the row keyed to the
          // resolved session, said back as session_id_ignored. A caller
          // with no resolved session keeps today's behaviour.
          sessionIdIgnored = metadataCopy['session_id']
          metadataCopy[CLAIMED_SESSION_KEY] = metadataCopy['session_id']
          metadataCopy['session_id'] = ccResolution.ccSessionId
        }
        if (metadataCopy || namespaceTag || sessionIdTag || ccResolution.ccSessionId !== null || stamp.src !== 'unregistered' || recordsWriters) {
          const merged: Record<string, unknown> = { ...metadataCopy }
          if (namespaceTag !== null) merged._namespace = namespaceTag
          if (sessionIdTag !== null) {
            merged._session_id = sessionIdTag
            merged._conn_id = sessionIdTag
          }
          if (ccResolution.ccSessionId !== null) {
            merged._cc_session_id = ccResolution.ccSessionId
            merged._cc_session_src = ccResolution.src
            if (ccResolution.ambiguous) {
              merged._cc_session_ambiguous = true
              if (ccResolution.candidates) merged._cc_session_candidates = ccResolution.candidates
            }
          }
          if (stamp.src !== 'unregistered' || recordsWriters) Object.assign(merged, stampMetadata(stamp))
          // D293: how the row came in: through the tools, its identity
          // registered by a hook (the session's self or a subagent the
          // hooks registered) or declared (a worker's ticket).
          merged[DOOR_KEY] = 'tools'
          if (stamp.src !== 'unregistered') merged[IDENTITY_KEY] = stamp.src === 'declared' || stamp.src === 'ticket-claim' ? 'declared' : 'hook'
          opts.metadata = merged
        }
        if (media_ref) {
          const mappedMediaRef: MediaRef = {
            uri: media_ref.uri,
            mimeType: media_ref.mime_type,
          }
          if (media_ref.filename !== undefined) mappedMediaRef.filename = media_ref.filename
          if (media_ref.extension !== undefined) mappedMediaRef.extension = media_ref.extension
          if (media_ref.size_bytes !== undefined) mappedMediaRef.sizeBytes = media_ref.size_bytes
          if (media_ref.extracted !== undefined) mappedMediaRef.extracted = media_ref.extracted
          opts.mediaRef = mappedMediaRef
        }
        // D302, D337: kind "run-open" or "run-close" naming a run is the
        // agent's door to a run's open and close: the same record the
        // harness's openRun and closeRun leave, by the writer the store
        // stamped (the caller's own word only when no stamp could be read,
        // the row's trace then naming the tools door and no identity behind
        // it, D293), with its reason; the close ends
        // the run's briefs (D327). Opening a run already open records
        // nothing new and says so.
        const live = resolve() as Stamping
        const marker = runRowKindOf(opts.metadata ?? null)
        let result: Awaited<ReturnType<MemoryStore['insert']>>
        let runReply: Record<string, unknown> | undefined
        if ((marker === RUN_OPEN_KIND || marker === RUN_CLOSE_KIND) && typeof live.openRun === 'function' && typeof live.closeRun === 'function') {
          const m: Record<string, unknown> = { ...opts.metadata }
          const run = String(m['run'])
          const said = (k: string): string | undefined => (typeof m[k] === 'string' && (m[k] as string).trim() !== '' ? m[k] as string : undefined)
          const declaredBy = said(marker === RUN_OPEN_KIND ? OPENED_BY_KEY : CLOSED_BY_KEY)
          const reason = said(REASON_KEY) ?? content
          const parentRun = said(PARENT_RUN_KEY)
          for (const k of ['kind', 'run', OPENED_BY_KEY, OPENED_VIA_KEY, CLOSED_BY_KEY, REASON_KEY, PARENT_RUN_KEY, PARENT_LEG_KEY]) delete m[k]
          const by = typeof m['_writer'] === 'string' ? undefined : declaredBy
          // D293: a `by` the store did not stamp is the caller's word, kept
          // and marked as such on the row.
          if (by !== undefined) m[BY_SRC_KEY] = BY_CALLER
          // D283, D293: a writer the registry read provisionally,
          // concurrently or ambiguously is not yet known, so the row records
          // nothing that depends on who until the call's echo names it.
          // D515, D516: a session the journal has not identified (no stamp,
          // the caller naming no one) is not yet known, never "unnamed": the
          // call's echo, or the session's registration, names it later.
          const unidentified = by === undefined && typeof m['_writer'] !== 'string'
          const pendingBy = unidentified || (typeof m['_writer_src'] === 'string' && NON_EXACT_STAMPS.has(m['_writer_src']))
          const pendingNote = unidentified
            ? 'The journal has not identified the session this call came from, so who this is by is not yet known: it is named when the journal learns which session it was, and reads "never identified" if the session ends first.'
            : 'The writer could not be told apart at insert, so who this is by is pending: the call\'s own echo sets it when it is captured.'
          const at = Date.now() / 1000
          if (marker === RUN_OPEN_KIND) {
            // An inner run opened by a registered leg names that leg as the
            // one that opened it, and the leg's facts name the run (D311);
            // known exactly only from an exact stamp, else at the echo.
            const agentId = typeof m['_writer_agent_id'] === 'string' ? m['_writer_agent_id'] : null
            const session = ccResolution.ccSessionId
            const parentLeg = !pendingBy && parentRun && agentId && session && typeof live.legOf === 'function' && live.legOf({ sessionId: session, agentId })?.kind
              ? { sessionId: session, agentId } : undefined
            const r = await live.openRun({
              run, at, stamped: m, note: content, pendingBy, ...(by ? { by } : {}),
              ...(parentRun ? { parentRun } : {}), ...(parentLeg ? { parentLeg } : {}),
            })
            result = { nodeId: r.nodeId, path: [r.nodeId], depth: 0, deduplicated: !r.opened, driftDetected: false, staleNodes: [] }
            runReply = {
              kind: RUN_OPEN_KIND, run, [OPENED_BY_KEY]: r.by, opened: r.opened,
              ...(r.opened ? (r.by === null ? { [BY_SRC_KEY]: BY_PENDING, note: pendingNote } : by !== undefined ? { [BY_SRC_KEY]: BY_CALLER } : {})
                : { note: `The run "${run}" was already open (entry ${r.nodeId}); nothing new was recorded.` }),
            }
          } else {
            let r: Awaited<ReturnType<typeof live.closeRun>>
            try {
              r = await live.closeRun({ run, reason, at, stamped: m, note: content, pendingBy, ...(by ? { by } : {}) })
            } catch (err) {
              // D542: a workflow's run is never closed by hand; a reply, not an error.
              if (!(err instanceof WorkflowRunCloseRefusedError)) throw err
              return { content: [{ type: 'text' as const, text: JSON.stringify({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run: err.run, reason: err.message }, null, 2) }] }
            }
            result = { nodeId: r.nodeId, path: [r.nodeId], depth: 0, deduplicated: false, driftDetected: false, staleNodes: [] }
            runReply = {
              kind: RUN_CLOSE_KIND, run, [CLOSED_BY_KEY]: r.by, [REASON_KEY]: reason,
              ...(r.by === null ? { [BY_SRC_KEY]: BY_PENDING, note: pendingNote } : by !== undefined ? { [BY_SRC_KEY]: BY_CALLER } : {}),
            }
          }
        } else {
          try {
            result = await live.insert(content, opts)
          } catch (err) {
            // D502: a brief for the role every default workflow subagent
            // shares is refused, nothing stored; a reply, not an error.
            if (!(err instanceof BriefRefusedError)) throw err
            return { content: [{ type: 'text' as const, text: JSON.stringify({ refused: true, kind: 'brief-for-catch-all-role', role: CATCH_ALL_BRIEF_ROLE, reason: err.message }, null, 2) }] }
          }
        }
        // D299, D321: a checkpoint past the cap on its writer's first write
        // under the key is refused, nothing written: the tool's reply says
        // so with the reason and the shape asked for, not an error.
        if (result.refused) {
          const r = result.refused
          const reply: Record<string, unknown> = {
            refused: true,
            kind: 'checkpoint-over-cap',
            run: r.run,
            key: r.key,
            size: r.size,
            cap: r.cap,
            reason: r.reason,
            shape: r.shape,
            refusal_id: r.id,
          }
          // D359: a refusal made while the writer could not be told exactly
          // says so, and names the writers it might be; the call's echo
          // moves it to the one that called.
          if (r.pending) {
            reply.writer_pending = true
            reply.candidates = r.pending.candidates
            reply.writer_note = `The store could not tell which writer made this call (${r.pending.candidates.map((c) => (c.agent_id === '' ? 'the session\'s own agent' : (c.agent_type ?? c.agent_id))).join(', ')}), `
              + 'so the refusal is pending: the call\'s own echo names the writer when it is captured, and it is moved to that writer then.'
          }
          if (stamp.src !== 'unregistered' && !r.pending) {
            reply.writer = stamp.writer ?? null
            reply.writer_src = stamp.src
          }
          return { content: [{ type: 'text' as const, text: JSON.stringify(reply, null, 2) }] }
        }
        const source = metadata?.source === 'auto-capture' ? 'auto-capture' : 'manual'
        stats.recordInsert(source, Date.now() - t0)

        const response: Record<string, unknown> = {
          node_id: result.nodeId,
          path: result.path,
          depth: result.depth,
          deduplicated: result.deduplicated,
          drift_detected: result.driftDetected,
        }
        if (result.briefNote) response.brief_note = result.briefNote
        // D391: a curated dedup hit landed no row, so the reply names the
        // row that holds the text, its writer and its lane as every reader
        // reads it (D379), never the caller's stamp, and says that nothing
        // landed in the caller's lane.
        const held = result.deduplicated ? result.survivor : undefined
        if (held) {
          response.writer = held.writer
          response.lane = held.lane
          response.caller_lane = held.callerLane
          response.landed = false
          response.dedup_note = held.sameLane
            ? `This text is already in your own lane ("${held.lane}") as entry ${result.nodeId}, written by ${held.writer}, `
              + 'so no new entry was written: nothing new landed in your lane.'
            : `This text is already in the journal as entry ${result.nodeId}, written by ${held.writer} in the lane "${held.lane}", `
              + `so no new entry was written: nothing landed in your lane ("${held.callerLane}").`
          if (result.flagsNotArmed && result.flagsNotArmed.length > 0) {
            response.flags_not_armed = result.flagsNotArmed
            // D802: a caller the store could not tell apart (ambiguous)
            // never reaches a dedup hit (its note folds into nothing,
            // flat-store.ts noteFoldOf), so a hit that left tags unarmed
            // is always a known caller's, in another lane than the entry's.
            const tags = `the resume-pointer tags this insert carried (${result.flagsNotArmed.join(', ')}) were not armed on it`
            response.flags_note = `That entry is another lane's ("${held.lane}"), so ${tags}: nothing outside your lane is modified. `
              + 'Reword the entry to record it in your own lane.'
          }
        } else if (stamp.src !== 'unregistered') {
          // D190: the writer the store stamped, said back — and when it
          // could not tell the caller apart from the session's other live
          // subagents, said so, never presented as fact.
          response.writer = stamp.writer ?? null
          response.writer_src = stamp.src
          // D1350: a stamp the registry could only read says why the call's
          // own record did not name the writer, as a search does (D1241).
          if (NON_EXACT_STAMPS.has(stamp.src) && told.why !== null) response[CALL_RECORD_WHY_KEY] = told.why
          if (stamp.src === 'ambiguous') {
            const names = (stamp.candidates ?? []).map((c) => c.agent_type ?? c.agent_id)
            response.writer_candidates = stamp.candidates
            response.writer_note = `${names.length} subagents of this session were live (${names.join(', ')}), so the store `
              + `cannot tell which of them, or the session's own agent, wrote this entry: it is stamped `
              + `${stamp.writer ? `"${stamp.writer}"` : 'with no writer'} with the candidates recorded, and any entry it supersedes `
              + 'is recorded as a reference instead of retired. The call\'s own echo corrects the writer when it is captured.'
          } else if (stamp.src === 'provisional') {
            response.writer_note = `The ${stamp.writer} subagent is this session's one live subagent and the session's own agent has `
              + `been silent since it started, so this entry is stamped "${stamp.writer}" provisionally; the call's own echo `
              + 'confirms or corrects the writer when it is captured.'
          } else if (stamp.src === 'ticket-claim') {
            response.writer_note = `This session holds a worker's ticket, but this store holds no registration for the worker: its door registered it in another store. `
              + `The entry is stamped with the ticket's role, "${stamp.writer}", as the ticket's claim (ticket-claim), in the session the door named ("${ccResolution.ccSessionId}"), `
              + 'never as the session of a client running in this directory; that session id is the one the door\'s own store holds the worker under.'
          } else if (stamp.src === 'concurrent') {
            const names = (stamp.candidates ?? []).map((c) => c.agent_type ?? c.agent_id)
            response.writer_candidates = stamp.candidates
            response.writer_note = `A subagent of this session is live (${names.join(', ')}) but the session's own agent has been `
              + `active since it started, so this entry is stamped "${stamp.writer}", the session's own; the call's own echo `
              + 'corrects the writer when it is captured.'
          }
        } else if (recordsWriters) {
          // D235, D376: a caller the store could not place is stamped
          // `unregistered`, naming no writer; the reply says so.
          response.writer = null
          response.writer_src = stamp.src
          // D1810: why the call's own record did not name its session.
          const unplaced = whyAGuess(ccResolution, told.why)
          if (unplaced !== null) response[CALL_RECORD_WHY_KEY] = unplaced
          response.writer_note = unplaced !== null
            ? 'Several sessions were live in this directory and nothing named the one that made this call, so the store cannot yet tell '
              + 'who wrote this entry: it is stamped "writer unknown" (unregistered), in the lane of undetermined writers, and filed under '
              + `the session last seen here ("${ccResolution.ccSessionId}") as a guess. The call's own echo corrects both when it is captured; `
              + 'a role named in its metadata is kept as a claim, not as its writer.'
            : 'No session-start hook placed this session in a checkout, so the store cannot tell who wrote '
            + 'this entry: it is stamped "writer unknown" (unregistered), in the lane of undetermined writers, never the main '
            + 'checkout\'s or any other lane\'s own, and a role named in its metadata is kept as a claim, not as its writer.'
        }
        if (kindIgnored !== undefined) {
          response.kind_ignored = kindIgnored
          response.kind_note = `"${kindIgnored}" is a kind only the store writes (the client's own text, a subagent's summary or the client's envelope), so this insert's kind was dropped: the entry is an ordinary one.`
        }
        if (sourceIgnored !== undefined) {
          response.source_ignored = sourceIgnored
          response.source_note = sourceIgnored === 'auto-capture'
            ? '"auto-capture" is the label of what the hooks capture, never an insert\'s, so this insert\'s label was dropped: the entry is an ordinary note.'
            : `"${sourceIgnored}" is a source only the store writes (a hole the drain found, or the recovery note it keeps across a compaction), so this insert's label was dropped: the entry is an ordinary one.`
        }
        if (sessionIdIgnored !== undefined) {
          response.session_id_ignored = sessionIdIgnored
          response.session_id_note = workerLane
            ? `This session is a worker of the ticket door, whose lane is its own session ("${ccResolution.ccSessionId}"), `
              + 'so the session_id this insert\'s metadata named was ignored: the entry is keyed to that session, never the one named.'
            : ccResolution.ambiguous === true
              ? `Several sessions were live in this directory and nothing named the one that made this call, so the entry is filed under the one last seen here ("${ccResolution.ccSessionId}") as a guess, `
                + 'and the session_id this insert\'s metadata named was not taken for it: it is kept as claimed_session_id, and the call\'s own echo corrects the session when it is captured.'
            : `The server knows this call's session ("${ccResolution.ccSessionId}"), so the session_id this insert's metadata named was ignored: `
              + 'the entry is keyed to that session and keeps the one named as claimed_session_id, never another session\'s chapter, bookmark or turn.'
        }
        if (runReply) response.run = runReply
        // D329, D331: a checkpoint under a run's key is numbered by the
        // store when it lands; what it supersedes, and who named that,
        // said back as stored.
        if (result.checkpoint) {
          response.checkpoint = {
            run: result.checkpoint.run,
            key: result.checkpoint.key,
            number: result.checkpoint.number,
            supersedes: result.checkpoint.supersedes,
            supersedes_src: result.checkpoint.supersedesSrc,
            ...(result.checkpoint.overCap
              ? {
                  over_cap: result.checkpoint.overCap,
                  over_cap_note: `This checkpoint is ${result.checkpoint.overCap.size} characters, past the ${result.checkpoint.overCap.cap}-character cap. `
                    + (result.checkpoint.overCap.second
                      ? (result.checkpoint.writerExact === false
                        ? 'The store could not tell your writer exactly, and every writer it might be had been refused once under this key, so it was accepted '
                        : 'It was accepted on this writer\'s second write ')
                      : 'It was accepted without a refusal, because nothing registered this writer and the cap keeps no refusal for a writer it cannot name, ')
                    + 'and marked as over the cap; it is the checkpoint in effect, and the next leg\'s first moment shows what it cost.',
                }
              : {}),
          }
        }
        // A dedup hit lands no row: the references it carried went nowhere,
        // and the survivor is never modified to hold them (D169).
        if (result.refsNotRecorded && result.refsNotRecorded.length > 0) {
          response.refs_not_recorded = result.refsNotRecorded
          response.refs_note = 'This text is already in the journal, so no new entry was written and these refs were not recorded; '
            + 'reword the entry to record them.'
        }
        // D420: a supersession made under a stamp that is not exact is held
        // on this entry until the call's echo names the writer; the reply
        // says so, naming each target, never that it was another writer's.
        if (result.pending) {
          const held = [...result.pending.targets, ...result.pending.bookmarks]
          const previews = (live as { previewsOf?: (ids: string[]) => Map<string, string> }).previewsOf?.(held) ?? new Map<string, string>()
          response.supersession_pending = held.map((id) => ({
            node_id: id,
            ...(previews.has(id) ? { preview: previews.get(id) } : {}),
            asked: result.pending!.targets.includes(id) ? 'named in supersedes' : "this bookmark's retirement of its lane's earlier live bookmark",
          }))
          response.supersession_pending_note = 'The store cannot yet tell exactly who wrote this entry (its writer is stamped '
            + `${String(response.writer_src ?? 'not exactly')}), so its supersession is held on it as pending, nothing retired and `
            + 'nothing dropped, until the call\'s own echo names the writer. Then each target that is that writer\'s own, in its '
            + 'lane, is retired, and a bookmark retires its lane\'s earlier live bookmark of the session; a target that is another '
            + 'writer\'s stays live and is recorded as referenced. Until then, and for good if no echo is ever captured, this '
            + 'entry and status show the supersession as pending.'
        }
        if (opts.supersedes) {
          response.superseded = result.superseded ?? []
          response.supersede_misses = result.supersedeMisses ?? []
          // D169: another writer's pointers are theirs to retire. The
          // targets stay live and untouched; this entry carries the
          // pointer, which their lane sees as referenced-by.
          if (result.referenced && result.referenced.length > 0) {
            response.referenced = result.referenced
            response.referenced_note = 'Written by another writer, so left live and unchanged; '
              + "recorded in this entry's refs, where that writer sees it as referenced-by."
          }
          // D378: a pre-stamp chapter this unplaced writer retired, apart
          // from the lane's own supersessions, with who, what and how.
          if (result.retiredAcross && result.retiredAcross.length > 0) {
            response.retired_across = result.retiredAcross
            response.retired_across_note = 'Written before the store recorded writers and naming no writer, in a store where no '
              + 'session has run in the main checkout, so retired across the pre-stamp boundary by this entry\'s writer '
              + '("writer unknown", stamp source unregistered); each carries the record of who, what, when and how '
              + '(pre-stamp) under _retired_across, and this entry lists them under _supersedes_across.'
          }
        }

        return { content: [{ type: 'text' as const, text: JSON.stringify(response, null, 2) }] }
      } catch (err) {
        return notStoredReply(err) ?? toolError(err)
      }
    },
  )

  // ── treecontext_query ───────────────────────────────────────────

  server.registerTool(
    'treecontext_query',
    {
      description: 'Recall stored observations, decisions, findings, or passages from working memory; '
        + 'with key_lookup, the checkpoint in effect under a run\'s key. '
        + replyFenceClause('a key lookup or a lane list')
        // D1643: a record is not an authorisation (record-guidance.ts).
        + RECORD_AUTHORISES_NOTHING,
      inputSchema: z.object({
      query: z.string().min(1).max(5000).optional().describe(
        'Natural language query, topic, or keyword phrase. Required, unless key_lookup is given instead.',
      ),
      [KEY_LOOKUP_PARAM]: z.object({
        run: z.string().min(1).max(1000).describe('The run.'),
        key: z.string().min(1).max(1000).describe('One of its keys.'),
      }).optional().describe(
        'The run-and-key lookup, the reply a harness gets from the library: the checkpoint(s) in '
        + 'effect under the key with writer and number (two come back as two), a flag in words when '
        + 'the writer is not the checkpointer the brief named or it arrived by import, the pointer '
        + 'to the return of the leg that wrote it, the run\'s facts, and each leg live or ended. '
        + 'Returns that reply instead of hits; not combined with query.',
      ),
      top_k: z.number().int().min(1).max(20).default(3).describe(
        'Number of results to return.',
      ),
      metadata_filter: z.record(z.string(), z.unknown()).optional().describe(
        'Optional metadata filter dict. Only entries whose metadata contains all specified key-value pairs are returned (AND semantics). '
        + 'What Claude Code wrote by itself (kind "client-side-call") is left out of every search, scope "all" too, unless this names that kind.',
      ),
      media_filter: z.object({
        filename: z.string().optional().describe('Substring match on filename'),
        extension: z.string().optional().describe('Exact match on file extension (without dot)'),
        mime_prefix: z.string().optional().describe('MIME type prefix match (e.g. "image/")'),
      }).optional().describe(
        'Filter results to entries with matching media references. Applied as a post-filter after retrieval.',
      ),
      namespace_weights: z.record(z.string(), z.number().min(0)).optional().describe(
        'Per-namespace score multiplier applied after retrieval. Unlisted '
        + 'namespaces use weight 1.0. Default: no re-ranking.',
      ),
      exclude_namespaces: z.array(z.string()).optional().describe(
        'Hard filter: drop results whose metadata._namespace is listed. '
        + 'Applied after retrieval.',
      ),
      adaptive: z.boolean().optional().describe(
        'Let the score distribution set the result count: top_k becomes a '
        + 'budget (fewer on an early break, up to adaptive_max past it); '
        + 'the response discloses _adaptive {returnedK, confidence, flat}. '
        + 'Flat distributions return the budget with flat=true, never a '
        + 'fabricated break — combined with recency_weight, always so. '
        + 'Off by default.',
      ),
      adaptive_max: z.number().int().min(1).max(50).optional().describe(
        'Maximum results when adaptive=true. Default: 3× top_k.',
      ),
      recency_weight: z.number().min(0).max(2).optional().describe(
        'Recency fusion weight. Default 0.25 at this surface (owner ruling '
        + '2026-08-01, lowered from 0.5 on 2026-10-10: broad orientation queries should favor the latest '
        + 'thread; the library default stays 0). Pass 0 for pure lexical '
        + 'ranking. Re-ranks by reciprocal rank fusion of the BM25 '
        + 'ordering with the same candidates ordered by capture time. '
        + 'Relevance ordering only: sort_by temporal queries and '
        + 'adaptive queries never receive the default.',
      ),
      time_range: z.object({
        after: z.number().optional().describe('Unix timestamp (seconds). Only return entries created after this time.'),
        before: z.number().optional().describe('Unix timestamp (seconds). Only return entries created before this time.'),
      }).optional().describe(
        'Filter results to a time window (Unix seconds).',
      ),
      sort_by: z.enum(['relevance', 'chronological', 'reverse_chronological']).optional().describe(
        // D1872: an order by time chooses no entry (D56).
        'Result ordering: "relevance" (default), or by time: "chronological" '
        + '(oldest first), "reverse_chronological" (newest first). By time, the '
        + 'reply still holds the top_k strongest matches, so a newer, weaker '
        + 'match may be missing: for a period, use time_range.',
      ),
      role_weights: z.object({
        user: z.number().min(0).max(10).optional().describe('Weight for user-authored text. Default 1.0.'),
        assistant: z.number().min(0).max(10).optional().describe('Weight for assistant prose, a subagent\'s summary included. Default 0.25.'),
        tool: z.number().min(0).max(10).optional().describe('Weight for tool-event text, for what the client delivered into the conversation (a subagent\'s report, a task\'s result) and for the journal\'s own notices. Default 0.1.'),
        note: z.number().min(0).max(10).optional().describe('Weight for agent-authored (curated) text. Default 1.0.'),
      }).optional().describe(
        'Per-role bm25 column weights (0-10 each), this query only. Weight '
        + '0 down-ranks but never hides: MATCH is column-agnostic, so a '
        + 'row matching only through a weight-0 role stays in the results, '
        + 'ranked lower. Default: {user: 1.0, assistant: 0.25, tool: 0.1, '
        + 'note: 1.0}.',
      ),
      scope: z.enum(['all']).optional().describe(
        // D1240: the call's own record names the caller, whatever else runs.
        'On Claude Code a subagent\'s search is read as its own from the call\'s own '
        + 'record, whatever else is running. Where no record names the caller, only while '
        + 'one subagent is the only live one and the session\'s own agent is waiting on it. '
        + 'It covers its role\'s '
        + 'trail and the plan it was spawned under (a workflow\'s default subagent: its own lane, '
        + 'its run\'s launch and script, and the plan); a session\'s own agent in the main checkout or a '
        + 'git worktree searches its own lane (its sessions, its helpers\' reports, its imports, '
        + 'and the entries its live resume pointers and briefs refer to), '
        + 'and so does a caller the journal cannot tell apart from it; '
        + '"all" searches the whole store. Otherwise every search covers the whole store. '
        + 'The reply\'s scope says which ran.',
      ),
      run: z.string().min(1).max(1000).optional().describe(
        'A workflow run\'s id: search every lane of that run, its launch and its script, '
        + 'instead of the scope above.',
      ),
      [LANE_LIST_PARAM]: z.object({
        after: z.number().optional().describe('Unix seconds: lanes that started at or after this.'),
        before: z.number().optional().describe('Unix seconds: lanes that started at or before this.'),
        agent_type: z.string().min(1).max(1000).optional().describe('The agent type.'),
        label: z.string().min(1).max(1000).optional().describe('The label the client gave the lane, as given.'),
        run: z.string().min(1).max(1000).optional().describe('The workflow run.'),
        outcome: z.enum([OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_END]).optional().describe('How the lane ended, or that it has not.'),
        page: z.number().int().min(1).optional().describe('The page, 1 first.'),
      }).optional().describe(
        'The list of subagent lanes that have no summary, narrowed as given, '
        + `${String(RUN_READ_PAGE)} a page: each lane's id, type, label when known, run, start and end, `
        + 'rows and outcome. Returns that list instead of hits; not combined with query.',
      ),
      conversation_window: z.number().int().min(0).max(10).optional().describe(
        'Also return up to N same-session entries before and after each '
        + `hit (0-10, default ${String(DEFAULT_CONVERSATION_WINDOW)}; 0 disables). Neighbors don't count `
        + 'toward top_k and are not scored; each windowed hit also carries '
        + 'window.anchor — the nearest preceding turn the developer typed in its '
        + 'session. time_range filters hits, not their windows.',
      ),
      }),
    },
    // The tree-era compat params (retrieval_mode, expansion_budget,
    // include_internal, modal_query, dense_weight, sparse_weight,
    // adaptive_method) left the schema at the slim-down (2026-07-27) —
    // unknown keys from old callers are stripped at the MCP layer, so a
    // legacy call degrades to plain BM25 instead of erroring. Teaching
    // prose lives in the reference skill; schemas carry the contract.
    async ({ query, key_lookup, top_k, metadata_filter, media_filter, namespace_weights, exclude_namespaces, adaptive, adaptive_max, recency_weight, time_range, sort_by, role_weights, conversation_window, scope, run, [LANE_LIST_PARAM]: laneList }, ctx?: unknown) => {
      // D1240: who makes this search, from the call's own record, consumed at once.
      const call = takeCall(ctx, 'treecontext_query')
      const t0 = Date.now()
      try {
        await ensureReady()
        const liveCtx = resolve()
        // D337 (ratified D349), the carrier [chosen]: the agent's door to
        // the harness's key lookup. The reply is the library's, built by
        // the one serializer (key-lookup.ts keyLookupReply); a read-only
        // server reads without the phantom pass's registry write.
        // A key lookup is not a search: given both, the call says so
        // rather than answering one and dropping the other.
        // D556: the list of lanes with no summary is a request of its own.
        if (laneList !== undefined) {
          if (query !== undefined || key_lookup) throw new Error(`${LANE_LIST_PARAM} returns the list of lanes with no summary, not hits or a key lookup, so pass it alone.`)
          const lister = liveCtx as Stamping
          if (typeof lister.subagentLanes !== 'function' || typeof lister.runLabels !== 'function' || typeof lister.laneRowCounts !== 'function') throw new Error('This store has no subagent lanes to list (it is not a journal store).')
          const filter = Object.fromEntries(Object.entries(laneList).filter(([, v]) => v !== undefined))
          const list = composeLaneList(lister.subagentLanes(), filter, (r) => lister.runLabels!(r), (ls) => lister.laneRowCounts!(ls))
          stats.recordQuery('lane_list', Date.now() - t0, (list['lanes'] as unknown[]).length)
          return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling({ [LANE_LIST_PARAM]: list }) }] })
        }
        if (key_lookup && query !== undefined) {
          throw new Error(`query and ${KEY_LOOKUP_PARAM} were both given: ${KEY_LOOKUP_PARAM} returns the key lookup's reply, not hits, so pass one or the other.`)
        }
        if (key_lookup) {
          const looker = liveCtx as Stamping
          if (typeof looker.lookupKeyReply !== 'function') throw new Error('This store has no runs to look up (it is not a journal store).')
          const reply = looker.lookupKeyReply({ run: key_lookup.run, key: key_lookup.key, phantomPass: policy !== 'read_only' })
          stats.recordQuery('key_lookup', Date.now() - t0, reply.checkpoints.length)
          return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling(reply as unknown as Record<string, unknown>) }] })
        }
        if (query === undefined) throw new Error(`query is required unless ${KEY_LOOKUP_PARAM} names a run and a key.`)
        const queryOpts: import('../core/types.js').QueryOptions = {
          topK: top_k,
        }
        if (metadata_filter) queryOpts.metadataFilter = metadata_filter
        if (media_filter) {
          const mappedMediaFilter: MediaFilter = {}
          if (media_filter.filename !== undefined) mappedMediaFilter.filename = media_filter.filename
          if (media_filter.extension !== undefined) mappedMediaFilter.extension = media_filter.extension
          if (media_filter.mime_prefix !== undefined) mappedMediaFilter.mimePrefix = media_filter.mime_prefix
          queryOpts.mediaFilter = mappedMediaFilter
        }
        if (role_weights) {
          const rw: import('../core/types.js').RoleWeights = {}
          if (role_weights.user !== undefined) rw.user = role_weights.user
          if (role_weights.assistant !== undefined) rw.assistant = role_weights.assistant
          if (role_weights.tool !== undefined) rw.tool = role_weights.tool
          if (role_weights.note !== undefined) rw.note = role_weights.note
          queryOpts.roleWeights = rw
        }
        // Search-modes wave (2026-07-26): recency fusion + adaptive count.
        // Default-on at this surface (owner ruling 2026-08-01): the MCP
        // layer serves cold-start orientation, where recency is signal —
        // the shadow arm below measured 0.5 before it became the default
        // (lowered to 0.25 on 2026-10-10, D273).
        // Explicit 0 opts out; the library default stays 0.
        let adaptiveMeta: { returnedK: number; confidence: number; flat: boolean } | undefined
        // The default does NOT apply to adaptive queries: fusion suppresses
        // the score-distribution break (documented in the adaptive param),
        // and the ruling must not silently degrade the bound adaptive-count
        // promise. Passing both explicitly still composes as documented
        // (budget returned, flat disclosed).
        // Nor to sort_by temporal queries: the schema promises the weight
        // applies to relevance ordering only, and the store's own guard is
        // unreachable here because sortBy never reaches it — fusion was
        // reshaping which entries a chronological listing even contained
        // (round-3 review, S4).
        const relevanceOrdered = sort_by === undefined || sort_by === 'relevance'
        const effectiveRecency = recency_weight ?? (adaptive || !relevanceOrdered ? 0 : DEFAULT_RECENCY_WEIGHT)
        if (effectiveRecency > 0) queryOpts.recencyWeight = effectiveRecency
        // Nor the chapter-over-bookmark placement (D275): the surface
        // time-sorts the relevance page for a temporal listing, so the page
        // must be the strongest lexical matches, unplaced.
        if (!relevanceOrdered) queryOpts.chapterPlacement = false
        if (adaptive) {
          queryOpts.adaptive = true
          if (adaptive_max !== undefined) queryOpts.adaptiveMax = adaptive_max
          queryOpts.onAdaptive = (m) => { adaptiveMeta = m }
        }
        if (conversation_window !== undefined) {
          queryOpts.conversationWindow = conversation_window
        } else {
          // Spec amendment 2026-07-05: default 2 at the MCP layer only —
          // explicit 0 opts out.
          queryOpts.conversationWindow = DEFAULT_CONVERSATION_WINDOW
        }

        let results: QueryResult[]
        const timeRange: { after?: number; before?: number } | undefined = time_range
          ? {
            ...(time_range.after != null ? { after: time_range.after } : {}),
            ...(time_range.before != null ? { before: time_range.before } : {}),
          }
          : undefined
        // Push time_range/exclude_namespaces down to the store so hits are
        // filtered BEFORE window attachment — otherwise a dropped hit leaves
        // dangling anchor refs and claims neighbors away from surviving hits
        // (adversarial-review D1/D2, 2026-07-05).
        if (timeRange) queryOpts.timeRange = timeRange
        if (exclude_namespaces && exclude_namespaces.length > 0) {
          queryOpts.excludeNamespaces = exclude_namespaces
        }
        // D150: a caller the registry resolves to the session's one live
        // subagent, with the session's own agent silent since it started
        // (a provisional stamp), searches its role's trail and the plan it
        // was spawned under, not the whole store; a workflow's default
        // subagent its own lane, its run's launch and script, and the plan
        // (D545); `scope: "all"` widens it, and `run` names a run to search
        // instead (D545). D646: when a subagent is live but the caller
        // cannot be told apart (the session's own agent active beside it,
        // or several live), the search is answered as the session's own
        // agent's, from its lane, and the reply says why. Every other
        // caller searches as before.
        //
        // D553, D556, D590: the breadcrumbs and the count line go with the
        // reply of every caller that is not told to be a subagent or a
        // worker (`aside`); the breadcrumbs only where the search cut a
        // lane's helpers' trails.
        let scopeNote: Record<string, unknown> | undefined
        let aside: { lane: string | null } | null = null
        const cc = resolveCcSessionFor(ctx)
        const scoping = liveCtx as Stamping
        // D1240: the call's own record, where it is usable, tells the caller
        // exactly; without it the time rule answers, and where that rule
        // cannot tell the caller the reply says why the record did not.
        const told = callerOf(call, cc, scoping)
        const stamp = writerStamp(liveCtx, cc, told.caller)
        const callSubagent = stamp.src === 'call' && stamp.agentId !== undefined
        const toldSubagent = stamp.src === 'provisional' || callSubagent || stamp.src === 'declared' || stamp.src === 'ticket-claim'
        // D1610: the words name the one-hop reach of D374 too, so a hit that
        // sits in another lane is read as referred to, never as a leak.
        const laneReachWords = "its sessions' own rows, its helpers' reports and its imports, never a helper's trail; "
          + 'and the entries its live resume pointers and briefs refer to, whichever lane holds them'
        const laneWords = (placed: string): string => (placed === MAIN_WRITER
          ? `the main checkout's own lane (main): ${laneReachWords}`
          : `this worktree's own lane (${placed}): ${laneReachWords}`)
        if (run !== undefined) {
          const rs = typeof scoping.runScopeFor === 'function' ? scoping.runScopeFor(run) : null
          if (rs === null) throw new Error(`No workflow run "${run}" is known to this store: pass the run's id as the line beside its result or treecontext_status gives it.`)
          queryOpts.laneScope = rs
          scopeNote = {
            run,
            searched: `the workflow run "${run}": every lane of it, its launch and its script`,
            widen: 'pass scope "all" without run to search the whole store',
          }
          if (!toldSubagent) aside = { lane: null }
        } else if (scope !== 'all') {
          if ((stamp.src === 'provisional' || callSubagent) && stamp.writer && cc.ccSessionId && typeof scoping.subagentScopeFor === 'function') {
            const agentId = stamp.agentId
            const laneScope = scoping.subagentScopeFor(cc.ccSessionId, stamp.writer, { ...(agentId !== undefined ? { agentId } : {}), run: stamp.run ?? null })
            queryOpts.laneScope = laneScope
            const own = agentId !== undefined && stamp.writer.endsWith(`@${agentId}`)
            const named = laneScope.writerPrefixes !== undefined ? laneScope.writers[0]! : null
            scopeNote = own && named === null
              ? {
                writer: stamp.writer,
                searched: stamp.run
                  ? `its own lane (${stamp.writer}), the launch of the workflow run "${stamp.run}" with the script captured with it, and the plan it was launched under`
                  : `its own lane (${stamp.writer}) and the plan it was launched under; its run is not yet known`,
                widen: stamp.run
                  ? `pass run "${stamp.run}" to search every lane of its run, or scope "all" to search the whole store`
                  : 'pass scope "all" to search the whole store',
              }
              : {
                writer: stamp.writer,
                searched: `the ${named ?? stamp.writer} role's trail and the plan it was spawned under`,
                widen: 'pass scope "all" to search the whole store',
              }
          } else if ((stamp.src === 'concurrent' || stamp.src === 'ambiguous')
            && !(cc.ccSessionId !== null && !cc.ambiguous && typeof scoping.hasLiveWorkflowLane === 'function' && scoping.hasLiveWorkflowLane(cc.ccSessionId))) {
            // D240: with no workflow lane live, a caller that cannot be told
            // apart searches the whole store, as it always has.
            scopeNote = {
              searched: 'the whole store',
              why: stamp.src === 'concurrent'
                ? "a subagent of this session is live but the session's own agent has been active beside it, so the caller cannot be told apart and no subagent scope applies"
                : 'several subagents of this session are live, so the caller cannot be told apart and no subagent scope applies',
              ...(told.why !== null ? { [CALL_RECORD_WHY_KEY]: told.why } : {}),
            }
          } else if (stamp.src === 'concurrent' || stamp.src === 'ambiguous') {
            // D646: a workflow's subagents among the live ones.
            const why = stamp.src === 'concurrent'
              ? "a subagent of this session is live and the session's own agent has been active beside it"
              : 'several subagents of this session are live'
            const placed = cc.ccSessionId !== null && !cc.ambiguous && typeof scoping.placedLaneOf === 'function' ? scoping.placedLaneOf(cc.ccSessionId) : null
            if (placed) {
              queryOpts.lane = placed
              if (cc.ccSessionId !== null) queryOpts.laneSession = cc.ccSessionId
              scopeNote = {
                lane: placed,
                searched: laneWords(placed),
                caller: `the caller could not be told apart: ${why}, so this search is answered as the session's own agent's would be, from its own lane`,
                ...(told.why !== null ? { [CALL_RECORD_WHY_KEY]: told.why } : {}),
                widen: 'pass scope "all" to search the whole store',
              }
              aside = { lane: placed }
            } else {
              scopeNote = { searched: 'the whole store', why: `the caller could not be told apart: ${why}, and the session's own agent is placed in no checkout, so no lane applies`, ...(told.why !== null ? { [CALL_RECORD_WHY_KEY]: told.why } : {}) }
              aside = { lane: null }
            }
          } else if (stamp.src === 'declared' || stamp.src === 'ticket-claim') {
            // D374: a worker of the ticket door is fed by its brief and the
            // key lookup (D336), not by a scope; it searches as before.
            scopeNote = {
              searched: 'the whole store',
              worker: `this session is a worker of the ticket door (${stamp.writer ?? 'worker'}), in no checkout's lane: a worker searches the whole store as its harness feeds it, by its brief and the key lookup`,
            }
          } else if (typeof scoping.placedLaneOf === 'function') {
            // D374, D376: the session's own agent, placed in the main
            // checkout or a linked worktree, searches its own lane as the
            // registry reads it now; hits and windows alike.
            // D1240: the main agent told by its call's record searches as itself.
            const placed = (stamp.src === 'self' || (stamp.src === 'call' && stamp.agentId === undefined)) && cc.ccSessionId !== null && !cc.ambiguous ? scoping.placedLaneOf(cc.ccSessionId) : null
            if (placed) {
              queryOpts.lane = placed
              if (cc.ccSessionId !== null) queryOpts.laneSession = cc.ccSessionId
              scopeNote = {
                lane: placed,
                searched: laneWords(placed),
                widen: 'pass scope "all" to search the whole store',
              }
              aside = { lane: placed }
            } else {
              aside = { lane: null }
              if (stamp.src === 'unregistered') {
                const guess = whyAGuess(cc, told.why)
                scopeNote = {
                  searched: 'the whole store',
                  unplaced: cc.ccSessionId === null
                    ? 'this session could not be placed: the server knows no session for this connection, so the search covers the whole store'
                    : cc.ambiguous
                      ? 'this session could not be placed: its session id is ambiguous on this machine, so the search covers the whole store'
                      : 'this session could not be placed: no session-start hook registered it in a checkout, so the search covers the whole store',
                  ...(guess !== null ? { [CALL_RECORD_WHY_KEY]: guess } : {}),
                }
              }
            }
          }
        } else {
          // D1846: a search asked for every lane says what it covered.
          scopeNote = { searched: 'the whole store, every lane' }
          if (!toldSubagent) aside = { lane: null }
        }
        results = await liveCtx.query(query, queryOpts)
        if (time_range) {
          const { after, before } = time_range
          results = results.filter(r => {
            if (after != null && r.createdAt < after) return false
            if (before != null && r.createdAt > before) return false
            return true
          })
        }
        if (sort_by === 'chronological') {
          results.sort((a, b) => a.createdAt - b.createdAt)
        } else if (sort_by === 'reverse_chronological') {
          results.sort((a, b) => b.createdAt - a.createdAt)
        }

        // Namespace-aware re-ranking / filtering (Phase 2).
        if (exclude_namespaces && exclude_namespaces.length > 0) {
          const excludeSet = new Set(exclude_namespaces)
          results = results.filter(r => {
            const ns = (r.metadata?._namespace as string | undefined) ?? null
            return ns === null || !excludeSet.has(ns)
          })
        }
        if (namespace_weights && Object.keys(namespace_weights).length > 0) {
          // Re-rank by multiplying similarity by per-namespace weight.
          const weighted = results.map(r => {
            const ns = (r.metadata?._namespace as string | undefined) ?? null
            const w = ns !== null && namespace_weights[ns] !== undefined ? namespace_weights[ns]! : 1.0
            return { result: r, weighted: r.similarity * w }
          })
          weighted.sort((a, b) => b.weighted - a.weighted)
          results = weighted.map(x => x.result)
        }

        // A defaulted window (caller omitted the param) must not decorate
        // session-less hits with empty "no-session-key" stubs — pure response
        // bloat on curated stores. An EXPLICIT request keeps the stub as a
        // diagnostic (adversarial-review D3, 2026-07-05).
        if (conversation_window === undefined) {
          for (const r of results) {
            if (r.window && r.window.omitted === 'no-session-key') delete r.window
          }
        }

        stats.recordQuery('bm25', Date.now() - t0, results.length)

        // Recency-ruling instrumentation (dev dogfood, 2026-07-26): one
        // JSONL line per query next to the store file, with a shadow
        // fusion for un-fused relevance queries. Observation only — the
        // response below is untouched. See src/server/query-telemetry.ts.
        const telPath = getInfo().storePath
        if (telPath && telemetryEnabled()) {
          const nowS = Date.now() / 1000
          const agesOf = (rs: QueryResult[]) => rs.map((r) => Math.round(((nowS - r.createdAt) / 86_400) * 10) / 10)
          const line: Record<string, unknown> = {
            ts: Math.floor(nowS),
            q: query,
            top_k,
            recency_weight: effectiveRecency,
            adaptive: !!adaptive,
            latency_ms: Date.now() - t0,
            returned: results.length,
            ages_d: agesOf(results),
            roles: results.map((r) => (r.metadata?.['role'] as string | undefined) ?? (r.metadata?.['type'] ? 'note' : 'unknown')),
          }
          if (sort_by) line['sort_by'] = sort_by
          if (adaptiveMeta) line['_adaptive'] = adaptiveMeta
          if (relevanceOrdered && results.length > 0) {
            try {
              // The instrument inverted when 0.5 became the served
              // default (2026-08-01): a fused response shadows the pure
              // lexical ordering (weight 0); an explicit opt-out shadows
              // what the default would have served.
              const shadowWeight = effectiveRecency > 0 ? 0 : SHADOW_RECENCY_WEIGHT
              const shadowOpts = { ...queryOpts, conversationWindow: 0 }
              if (shadowWeight > 0) shadowOpts.recencyWeight = shadowWeight
              else delete shadowOpts.recencyWeight
              delete shadowOpts.adaptive
              delete shadowOpts.adaptiveMax
              delete shadowOpts.onAdaptive
              const shadow = await liveCtx.query(query, shadowOpts)
              const shadowIds = shadow.map((r) => r.nodeId)
              const actualIds = results.map((r) => r.nodeId)
              line['shadow'] = {
                weight: shadowWeight,
                overlap: actualIds.filter((id) => shadowIds.includes(id)).length,
                top1_pos: shadowIds.indexOf(actualIds[0]!),
                ages_d: agesOf(shadow),
              }
            } catch {
              // The shadow arm is an instrument; its failure never surfaces.
            }
          }
          recordQueryTelemetry(telPath, line)
          dbg('server', 'query-telemetry', { q: query.slice(0, 40), rw: recency_weight ?? 0, shadow: 'shadow' in line })
        }

        // D1623: the reply's own word on the fence, read by the drain from
        // the echo of this call: "opened" only when metadata_filter named a
        // fenced kind (D1615), the one way a search opens it.
        const response: Record<string, unknown> = { [REPLY_FENCE_KEY]: fenceOpenedBy(queryOpts.metadataFilter) !== null ? 'opened' : 'closed', results }
        if (adaptiveMeta) response._adaptive = adaptiveMeta
        if (scopeNote) response.scope = scopeNote
        const asideSession = cc.ccSessionId !== null && !cc.ambiguous ? cc.ccSessionId : null
        if (aside !== null) {
          const asideFilters = {
            ...(timeRange ? { timeRange } : {}),
            ...(queryOpts.metadataFilter ? { metadataFilter: queryOpts.metadataFilter } : {}),
            ...(queryOpts.mediaFilter ? { mediaFilter: queryOpts.mediaFilter } : {}),
            ...(queryOpts.excludeNamespaces ? { excludeNamespaces: queryOpts.excludeNamespaces } : {}),
          }
          Object.assign(response, searchAsideOf(scoping, query, aside.lane, asideSession, asideFilters, results.length))
        }

        // D287: the reply ceiling, the last defence under the client's 16 MB
        // stdio message guard; the bounded preview (D4) is the first.
        return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling(response) }] })
      } catch (err) {
        return readError(err)
      }
    },
  )

  // ── treecontext_status ──────────────────────────────────────────

  server.registerTool(
    'treecontext_status',
    {
      description: 'Cold-start orientation panel. Returns journal statistics plus resume_pointers — IDs, kinds (bookmark for metadata.kind="bookmark"; chapter summary for kind "chapter" or no kind; else resume pointer with the writer\'s kind word), lanes, ages, opening words and what each replaced, of entries tagged metadata.next_session=true or metadata.status="active"; an entry\'s metadata is in its export. Call this at session start; if resume_pointers is non-empty, fetch each via treecontext_export(node_id) BEFORE other work, even when the user has already given you specific pointers. Counts reflect the current namespace only.',
      inputSchema: z.object({
        scope: z.enum(['all']).optional().describe(
          'A session in the main checkout or a git worktree sees its own lane\'s resume pointers by default, '
          + 'the other lanes counted and the most recent three named; "all" lists every lane\'s, each lane\'s newest first, at most 20 in all.',
        ),
      }),
    },
    async ({ scope }, ctx?: unknown) => {
      const call = takeCall(ctx, 'treecontext_status')
      // Status swallows ensureReady's failures, so the D265 check is
      // spelled here too: a stale server's status is the restart line.
      const stale = newerSchema()
      if (stale) return newerSchemaReply(stale)
      try { await ensureReady() } catch (err) {
        warn(`[treecontext] ensureReady failed in status: ${err instanceof Error ? err.message : String(err)}`)
      }
      const c = resolve()
      const info = getInfo()
      // D297: status reads the registry, so it is one of the readers that
      // retires a gone worker of this host as a phantom, noticed now and
      // by the status call, and says which workers it could not check.
      let phantoms: ReturnType<NonNullable<Stamping['retirePhantoms']>> | null = null
      const phantomReader = c as Stamping
      if (policy !== 'read_only' && typeof phantomReader.retirePhantoms === 'function') {
        try {
          phantoms = phantomReader.retirePhantoms({ noticedBy: NOTICED_BY_STATUS })
        } catch (err) {
          dbg('server', 'phantom pass failed in status — registry left as it was', { error: err instanceof Error ? err.message : String(err) })
        }
      }
      // D167, D242, D372: a session placed in a checkout, the main
      // checkout's or a linked worktree's, orients on its own lane, read
      // from its self registration; status lists that lane's own pointers
      // unless asked for every lane. A worker of the ticket door and a
      // session the server cannot place see every lane flat, the block
      // saying which.
      let lane: string | undefined
      let flatWhy: { worker: string } | { unplaced: string; [CALL_RECORD_WHY_KEY]?: string } | undefined
      if (scope !== 'all') {
        const cc = resolveCcSessionFor(ctx)
        const placing = c as Stamping
        if (typeof placing.placedLaneOf === 'function') {
          try {
            const stamp = cc.ccSessionId !== null && !cc.ambiguous ? writerStamp(c, cc) : null
            if (stamp?.src === 'declared') {
              flatWhy = { worker: `this session is a worker of the ticket door (${stamp.writer ?? 'worker'}), in no checkout's lane: its harness feeds it by its brief and the key lookup, so status lists every lane` }
            } else {
              const placed = cc.ccSessionId !== null && !cc.ambiguous ? placing.placedLaneOf(cc.ccSessionId) : null
              if (placed) lane = placed
              else {
                const guess = whyAGuess(cc, callerOf(call, cc, placing).why)
                flatWhy = {
                  unplaced: cc.ccSessionId === null
                    ? 'this session could not be placed: the server knows no session for this connection, so status lists every lane'
                    : cc.ambiguous
                      ? 'this session could not be placed: its session id is ambiguous on this machine, so status lists every lane'
                      : 'this session could not be placed: no session-start hook registered it in a checkout, so status lists every lane',
                  ...(guess !== null ? { [CALL_RECORD_WHY_KEY]: guess } : {}),
                }
              }
            }
          } catch (err) {
            dbg('server', 'lane lookup failed in status — every lane shown', { error: err instanceof Error ? err.message : String(err) })
          }
        }
      }
      const status = lane !== undefined ? (c as unknown as FlatStore).status({ lane })
        : scope === 'all' ? (c as unknown as FlatStore).status({ everyLane: true }) : c.status()
      const response: Record<string, unknown> = {
        backend: status.backend ?? null,
        store_name: info.storeName ?? null,
        store_path: info.storePath ?? null,
        namespace: serverOpts.namespace ?? info.namespace ?? c.namespace,
        session_id: typeof serverOpts.sessionId === 'function' ? serverOpts.sessionId() : (serverOpts.sessionId ?? null),
        model_name: info.modelName ?? null,
        policy,
        read_only: policy === 'read_only',
        total_nodes: status.totalNodes,
        leaf_nodes: status.leafNodes,
        internal_nodes: status.internalNodes,
        max_depth: status.maxDepth,
        stale_summary_count: status.staleSummaryCount,
        ensemble_size: (status as { ensembleSize?: number }).ensembleSize ?? 1,
      }

      // D505, D532: a brief is never in effect unseen, and one no longer
      // handed out is named as such.
      try {
        const briefs = typeof (c as unknown as FlatStore).briefLines === 'function' ? (c as unknown as FlatStore).briefLines() : []
        if (briefs.length > 0) response.briefs = briefs
      } catch (err) {
        dbg('server', 'briefs could not be read in status', { error: err instanceof Error ? err.message : String(err) })
      }

      // D584, D643: the packet's one lines about runs it did not name point
      // here: the runs open and the runs stopped unfinished, of this lane.
      try {
        const runs = typeof (c as unknown as FlatStore).workflowRunsForStatus === 'function' ? (c as unknown as FlatStore).workflowRunsForStatus(lane) : null
        if (runs !== null) response.workflow_runs = runs
      } catch (err) {
        dbg('server', 'workflow runs could not be read in status', { error: err instanceof Error ? err.message : String(err) })
      }

      if (phantoms && (phantoms.retired.length > 0 || phantoms.unchecked.length > 0)) {
        response.workers = {
          ...(phantoms.retired.length > 0 ? {
            retired_as_phantoms: phantoms.retired.map((p) => ({
              session_id: p.ref.sessionId, role: p.role, run: p.run, key: p.key, host: p.host, pid: p.pid,
            })),
          } : {}),
          ...(phantoms.notes.length > 0 ? { unchecked: phantoms.notes } : {}),
        }
      }
      if (lane !== undefined) {
        // D372: the other lanes counted, at most three named with the kind
        // and age of their newest pointer and their pointer count, never
        // a pointer's text or id.
        const others = status.otherLanes ?? []
        const nowSec = Date.now() / 1000
        response.scope = {
          lane,
          listed: lane === MAIN_WRITER
            ? "the resume pointers of the main checkout's own lane (main)"
            : `the resume pointers of this worktree's own lane (${lane})`,
          // D1845: the count of other lanes' live pointers left out (D242's
          // `other_lanes`, renamed). D372's count of the lanes holding them
          // is its own key beside it.
          other_lane_pointers: status.resumePointerOtherLanes ?? 0,
          other_lane_count: others.length,
          ...(others.length > 0 ? {
            lanes: others.slice(0, OTHER_LANES_NAMED).map((l) => ({
              lane: l.lane, kind: l.newestLabel, age: `${ageText(l.newestAt, nowSec)} old`, pointers: l.pointers,
            })),
          } : {}),
          widen: 'pass scope "all" to list every lane\'s pointers; treecontext_export with writer reads one lane\'s trail',
        }
      } else if (flatWhy !== undefined) {
        response.scope = { listed: "every lane's resume pointers, flat, each naming its lane", ...flatWhy }
      } else if (status.resumePointerLanes !== undefined) {
        // D1846: scope "all" says what it listed and what it left out.
        const { count, leftOut } = status.resumePointerLanes
        response.scope = {
          listed: `every lane's resume pointers: each lane's newest first, then the rest newest first, at most ${RESUME_POINTERS_LISTED}`,
          lane_count: count,
          ...(leftOut > 0 ? { lanes_left_out: leftOut } : {}),
          pointers_left_out: (status.resumePointerTotal ?? 0) - status.resumePointers.length,
        }
      }
      if (status.resumePointers && status.resumePointers.length > 0) {
        // D1844: what tells the pointers apart and no more; an export of one
        // gives its metadata whole.
        const readAt = Date.now() / 1000
        response.resume_pointers = status.resumePointers.map((p) => ({
          node_id: p.nodeId,
          // D158, D1788: each live pointer says which kind it is, in the
          // writer's own word where it is neither chapter nor bookmark.
          kind: pointerLabel(p.metadata),
          // D372: every pointer names its lane, scoped or flat.
          ...(p.lane !== undefined ? { lane: p.lane } : {}),
          // Its moment is in its export: twenty of them cost 800 bytes (D1850).
          age: `${ageText(p.createdAt, readAt)} old`,
          ...(p.supersedes ? { supersedes: p.supersedes } : {}),
          preview: p.preview,
        }))
        const total = status.resumePointerTotal ?? status.resumePointers.length
        const countText =
          total > status.resumePointers.length
            ? `Showing ${status.resumePointerLanes !== undefined ? `${status.resumePointers.length} of ${total} resume pointers, each lane's newest first` : `the newest ${status.resumePointers.length} of ${total} resume pointers`} — ` +
              'the rest are hidden; supersede stale pointers to clean up the orientation panel.'
            : `${status.resumePointers.length} resume pointer(s) tagged for cold-start orientation.`
        response.resume_message = (response.resume_message ? response.resume_message + ' ' : '') +
          countText + ' ' +
          'Fetch each via treecontext_export(node_id) before doing other work — these reflect plans/active threads from prior sessions.'
      }

      // D420: supersessions held until their call's echo names the writer,
      // listed as pending, never applied and never dropped silently.
      const pendingSup = (status as { pendingSupersessions?: NonNullable<import('../core/types.js').TreeStatus['pendingSupersessions']> }).pendingSupersessions
      if (pendingSup && pendingSup.length > 0) {
        // Another placed lane's row is named by its lane alone (D372).
        const withheld = { withheld: "another lane's entry: its id and text are not shown in this lane's status" }
        response.pending_supersessions = pendingSup.map((p) => ({
          ...(p.nodeId !== null ? { node_id: p.nodeId, preview: p.preview } : withheld),
          lane: p.lane, created_at: isoMoment(p.createdAt),
          pending: p.held.map((h) => ({
            ...(h.nodeId !== null ? { node_id: h.nodeId, preview: h.preview } : withheld),
            lane: h.lane,
            asked: h.asked === 'supersedes' ? 'named in supersedes' : "the bookmark's retirement of its lane's earlier live bookmark",
          })),
        }))
        response.pending_supersessions_note = 'Each entry here was written while the store could not tell its writer exactly, so '
          + 'its supersession is held as pending: nothing it names is retired yet. When the call\'s echo names the writer, each '
          + 'target in that writer\'s lane is retired and the rest stay live as references; an entry whose echo was never '
          + 'captured stays pending.'
      }

      // Storage-budget gauge: over_budget means the retention valve could
      // not bring the store under its byte budget (protected rows are never
      // destroyed to meet it) — the condition is reported, never silent.
      if (status.retention) {
        response.storage = {
          store_bytes: status.retention.storeBytes,
          budget_bytes: status.retention.budgetBytes,
          over_budget: status.retention.overBudget,
          ...(status.retention.sessionCap !== undefined ? { session_cap: status.retention.sessionCap } : {}),
        }
        if (status.retention.overBudget) {
          // Names the knob in the file's own words (D141): the operator
          // raises the budget in the config file, never in a code constant.
          response.storage_warning =
            'Store exceeds its byte budget and remaining entries are protected from ' +
            'eviction/demotion. Export and clear old entries, or raise the budget: ' +
            `set ${STORE_BUDGET_CONFIG_KEY} in treecontext.toml (project) or ~/.treecontext/config.toml.`
        }
      }

      const sessionStats = stats.toJSON() as {
        query?: { latency?: { count: number; min: number; max: number; sum: number } }
      }
      response.session_stats = sessionStats

      // Retrieval-performance panel: enough for a user who feels slowness
      // to see whether retrieval is the cause and what lever to pull.
      // Caps come from capture config (activeIndexCap); db size from the
      // store file when it is file-backed.
      const capValue = (role: 'user' | 'assistant' | 'tool'): number | 'full' => {
        const cap = activeIndexCap(role)
        return Number.isFinite(cap) ? cap : 'full'
      }
      // Source must reflect whether the env value was ACCEPTED — a rejected
      // value (non-numeric, below floor) reporting "env:…" would tell the
      // user their override took effect when it was ignored.
      const envCap = envIndexCapOverride()
      const rawEnvCap = process.env['TREECONTEXT_INDEX_CAP']
      const indexCaps: Record<string, unknown> = {
        user: capValue('user'),
        assistant: capValue('assistant'),
        tool: capValue('tool'),
        source: envCap !== null ? 'env:TREECONTEXT_INDEX_CAP' : 'default',
      }
      if (envCap === null && rawEnvCap !== undefined && rawEnvCap !== '') {
        indexCaps.env_ignored =
          `TREECONTEXT_INDEX_CAP=${rawEnvCap} was ignored (must be a number >= ${INDEX_CAP_ENV_FLOOR})`
      }
      const retrieval: Record<string, unknown> = { index_caps: indexCaps }
      try {
        if (info.storePath && info.storePath !== ':memory:') {
          retrieval.db_bytes = statSync(info.storePath).size
        }
      } catch { /* store path may not exist yet; size is advisory */ }
      const latency = sessionStats.query?.latency
      if (latency && latency.count > 0) {
        const meanMs = latency.sum / latency.count
        retrieval.query_latency_ms = {
          count: latency.count,
          mean: Math.round(meanMs * 10) / 10,
          max: Math.round(latency.max * 10) / 10,
        }
        // Advisory, not a gate: the cap sweep measured an 8000-char view
        // keeping recall within noise of full-text on tool-shaped corpora,
        // so pointing at TREECONTEXT_INDEX_CAP is safe advice.
        if (latency.count >= 5 && meanMs > 250) {
          retrieval.performance_hint =
            `Queries are averaging ${Math.round(meanMs)}ms this session. If retrieval feels slow, ` +
            `set TREECONTEXT_INDEX_CAP=8000 in the environment running the hooks: new captures' ` +
            `searchable view is bounded to that many chars (stored text is unaffected and existing ` +
            `entries keep their view). Measured cost of 8000 vs full indexing: recall within noise ` +
            `on tool-shaped text, about a third of the query latency.`
        }
      }
      response.retrieval = retrieval

      // D570, D656: what the journal's check in the field has seen of the
      // client changing what it sends: the assumption that looks broken,
      // since the moment the journal first saw it, on which client version.
      // Said as something seen, never as a verdict. Absent when nothing was.
      try {
        const found = (c as { fieldFindings?: () => import('../field-check.js').FieldFinding[] }).fieldFindings?.() ?? []
        if (found.length > 0) {
          const { findingSentence, ASSUMPTION_WORDS } = await import('../field-check.js')
          response.field_check = {
            note: 'Each finding is something the journal saw in what the client sent, not a verdict on the client; `treecontext doctor` has the detail.',
            findings: found.map((f) => ({
              assumption: ASSUMPTION_WORDS[f.id],
              says: findingSentence(f),
              since: new Date(f.at * 1000).toISOString(),
              client_version: f.version,
              last_seen_broken_at: new Date(f.lastAt * 1000).toISOString(),
              ...(f.clearedAt !== null ? { cleared: true, seen_working_again_at: new Date(f.clearedAt * 1000).toISOString() } : {}),
            })),
          }
        }
      } catch (err) {
        dbg('server', 'the field check\'s findings could not be read for status', { error: err instanceof Error ? err.message : String(err) })
      }

      // D1623: status's previews go through the fence and name no kind.
      // D1844: no indentation, the key order kept (echo-correlation.ts reads
      // the first `namespace`, which stands before the pointers' previews).
      return { content: [{ type: 'text' as const, text: withReplyFence(JSON.stringify(response), 'closed') }] }
    },
  )

  // ── treecontext_delete (mutating) ───────────────────────────────

  if (policyAllows(policy, 'treecontext_delete')) server.registerTool(
    'treecontext_delete',
    {
      // D1869: the words say what a delete leaves (D261, D269 keep it), and
      // promise no way to be rid of it: the call that lists the records is
      // recorded with what it showed.
      description: 'Delete an entry from the journal by its whole node_id. Where hooks capture your calls, '
        + 'the record of the call that wrote it, and of any call whose reply showed it, keeps the text; '
        + 'listing those records with treecontext_export writes the text into one more.',
      inputSchema: z.object({
      node_id: z.string().min(1).describe(
        'The ID of the node to delete.',
      ),
      }),
    },
    async ({ node_id }, ctx?: unknown) => {
      takeCall(ctx, 'treecontext_delete')
      try {
        await ensureReady()
        // A caller's own MemoryStore may return nothing, or anything else.
        const leftRetired = (resolve().delete(node_id) as DeleteResult | undefined)?.leftRetired ?? []
        stats.recordDelete()
        // D1870: a delete makes no retired plan or note live, so it names
        // them. Only a plan's text inserted again does that (the dedup hit
        // arms the retired entry); a plain note's folds into it unchanged.
        const left = leftRetired.length > 0
          ? {
              left_retired: leftRetired,
              left_retired_note: 'The deleted entry had superseded these, and they stay retired. '
                + 'To bring a plan back, insert its text again with metadata.next_session=true from the lane it was written in, or write it in new words from another. '
                + 'To bring a plain note back, write it in new words: the retired entry keeps the old ones, so inserting that text again writes no new entry and leaves it retired.',
            }
          : {}
        return { content: [{ type: 'text' as const, text: JSON.stringify({ deleted: true, node_id, ...left }) }] }
      } catch (err) {
        if (err instanceof NodeNotFoundError) {
          return { content: [{ type: 'text' as const, text: JSON.stringify({ error: `Node ${node_id} not found` }) }], isError: true }
        }
        return toolError(err)
      }
    },
  )

  // ── treecontext_clear (mutating) ────────────────────────────────

  if (policyAllows(policy, 'treecontext_clear')) server.registerTool(
    'treecontext_clear',
    {
      description: "Clear this namespace's entire journal and start fresh. This is irreversible.",
      inputSchema: z.object({}),
    },
    async (_args: unknown, ctx?: unknown) => {
      takeCall(ctx, 'treecontext_clear')
      try {
        await ensureReady()
        const result = resolve().clear()
        stats.recordClear()
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              cleared: result.cleared,
              previous_node_count: result.previousNodeCount,
            }, null, 2),
          }],
        }
      } catch (err) {
        return toolError(err)
      }
    },
  )

  // ── treecontext_export ──────────────────────────────────────────

  server.registerTool(
    'treecontext_export',
    {
      description: 'Fetch an entry by ID — use this to read resume pointers '
        + 'surfaced by treecontext_status (treecontext_query cannot find entries by '
        + 'UUID); an entry others refer to carries referencedBy, the newest '
        + 'referrer and the count, one hop deep. Omit node_id to export a handoff '
        + 'for a teammate: by default the chapter summaries and subagent summaries, a '
        + 'workflow subagent\'s only when it worked under a brief (each workflow run gets one line '
        + 'and the reply counts the summaries left out); form "whole" exports the whole journal, a deliberate choice behind a '
        + 'secrets warning. With path, the server writes the handoff file itself inside '
        + 'the project directory and only the file name and counts come back; without '
        + 'it the export returns inline, capped at the newest 10000 entries. Export never '
        + 'writes the journal, so it stays available under the read_only policy — but with '
        + 'path it does write that file, read_only or not. With run, the handoff is that run: '
        + 'by default its skeleton (open and close, briefs, checkpoints, every leg\'s first moment and '
        + 'summary, the legs\' registrations; no captured tool output, except the end of the error stream a failed '
        + 'worker\'s summary row holds, which the reply names), or form "whole" for every row of every leg. '
        + replyFenceClause('a run\'s export, a session\'s registration or a file written')
        // D1643: a record is not an authorisation (record-guidance.ts).
        + RECORD_AUTHORISES_NOTHING,
      inputSchema: z.object({
      node_id: z.string().optional().describe(
        'Entry to fetch, by its id or by its first 8 or more characters (not counting dashes). Omit to export a handoff.',
      ),
      form: z.enum(['summaries', 'whole', 'skeleton']).optional().describe(
        'What a handoff carries: "summaries" (the default) — the chapter summaries and '
        + 'subagent summaries, a workflow subagent\'s only when it worked under a brief; "whole" — every entry, captured tool output and the text Claude Code wrote by itself included '
        + '(a file of it read with another tool is journaled like any file). '
        + 'With run: "skeleton" (the default) or "whole".',
      ),
      run: z.string().min(1).max(512).optional().describe(
        'Export this run as a unit (its legs\' rows, whichever lane they sit in) instead of the '
        + 'journal. The default form is its skeleton; "whole" adds every row of every leg and is '
        + 'behind secrets_acknowledged. The file\'s reply says what its first moments are.',
      ),
      path: z.string().min(1).max(4096).optional().describe(
        'Write the handoff to this file, relative to the project directory (e.g. '
        + '"handoffs/login-plan.json"). Only paths inside the project directory are accepted. '
        + 'A file carries every entry, no cap, and none of it enters the conversation.',
      ),
      secrets_acknowledged: z.boolean().default(false).describe(
        'Required true for form "whole": captured tool output can hold secrets, tokens and '
        + 'keys. Without it a whole export writes nothing and returns the warning.',
      ),
      lanes_page: z.number().int().min(1).optional().describe(
        'With run: a workflow run\'s read lists the subagents that ended with a summary 50 to a page; '
        + 'this asks for that page (1, 2, ...), whatever the size of the run. Ignored with path.',
      ),
      max_export_nodes: z.number().int().min(1).max(INLINE_EXPORT_CAP).default(INLINE_EXPORT_CAP).describe(
        'Inline only: the newest this many entries are returned; the reply states how many '
        + 'were omitted. Ignored with path.',
      ),
      session: z.string().min(1).max(512).optional().describe(
        "Instead of a handoff: one session's own registration, by its session id or its first 8 or more characters (not counting dashes): when it started, "
        + 'when it ended and the reason the client gave, or that a later session start found it gone (when, and '
        + 'by which start), or, with no end recorded, whether it can be checked from here.',
      ),
      writer: z.string().min(1).optional().describe(
        "Instead of a handoff: one writer's trail on its own, oldest first. A subagent role such "
        + 'as "tester" or one subagent\'s agent id: the entries stamped with it, a role\'s workflow subagents\' lanes among them (and older ones '
        + 'claiming it with no stamp). "main" or '
        + '"worktree:<name>": the own agent\'s entries of every session that ran in that checkout, '
        + 'stamped or not (for "main" also the older entries naming no writer). Capped like an '
        + 'inline export; the reply states omitted.',
      ),
      }),
    },
    async ({ node_id, form, run, path, secrets_acknowledged, max_export_nodes, writer, lanes_page, session }, ctx?: unknown) => {
      takeCall(ctx, 'treecontext_export')
      try {
        await ensureReady()
        if (node_id) {
          if (path !== undefined || form !== undefined || run !== undefined) {
            throw new Error('node_id fetches one entry; form, run and path belong to a handoff export — pass one or the other')
          }
          // D1750: the first characters of an id, resolved here, BEFORE the
          // read, so reliance, referencedBy, the fence and the whose label
          // all see the whole id. A whole id that exists always wins.
          let wholeId = node_id
          let resolvedFrom: string | null = null
          const resolver = resolve() as MemoryStore & Partial<Pick<FlatStore, 'resolveNodeId'>>
          const asked = typeof resolver.resolveNodeId === 'function' ? resolver.resolveNodeId(node_id) : { outcome: 'as-given' as const }
          if (asked.outcome === 'many') {
            return maybeShield('treecontext_export', closedReply(ambiguousReply(node_id, 'entry', asked)))
          }
          if (asked.outcome === 'one') { wholeId = asked.id; resolvedFrom = node_id }
          const exportOpts: { maxExportNodes?: number; nodeId?: string; recordReliance?: boolean } = {
            maxExportNodes: max_export_nodes,
            nodeId: wholeId,
            // Reliance bookkeeping is a WRITE. Only a full-policy server may
            // record it — read_only's contract is "consumes context but
            // never mutates it", and contributor may only add (third-pass
            // review: a --read-only sub-agent's mandated cold-start exports
            // were mutating the shared store's eviction ordering).
            recordReliance: policy === 'full',
          }
          const exported = resolve().exportJson(exportOpts)
          const reply = resolvedFrom === null ? exported : JSON.stringify({ ...(JSON.parse(exported) as Record<string, unknown>), resolved_from: resolvedFrom })
          // D1623: an entry fetched by its id opens the fence when it is of
          // a fenced kind; any other is shown through its view (D1621, D1622).
          const fetched = (JSON.parse(reply) as { nodes?: Array<{ metadata?: Record<string, unknown> | null }> }).nodes ?? []
          const json = withReplyFence(reply, fetched.some((n) => isFencedKind(n.metadata?.['kind'])) ? 'opened' : 'closed')
          // D287: export promises the whole entry, so one that cannot cross
          // the wire whole is refused with its size, never cut.
          if (exceedsCeiling(json)) {
            return { ...closedReply({ error: exportOverCeilingMessage(wholeId, Buffer.byteLength(json, 'utf8')), node_id: wholeId }), isError: true }
          }
          // D1609: the by-id reply carries its entries as `nodes` and no
          // `node_count` (that is the handoff's), so the entries are counted.
          const parsed = JSON.parse(json) as { nodes?: unknown[] }
          stats.recordExport(Array.isArray(parsed.nodes) ? parsed.nodes.length : 0)
          return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: json }] })
        }
        if (session !== undefined) {
          // D519, D528, D649: a session's own registration, read (session-ends.ts).
          if (path !== undefined || form !== undefined || run !== undefined || writer !== undefined) {
            throw new Error('session reads one session\'s registration; form, run, writer and path belong to other exports — pass one or the other')
          }
          const reading = resolve() as MemoryStore & Partial<Pick<FlatStore, 'sessionRead'>>
          if (typeof reading.sessionRead !== 'function') throw new Error('this store keeps no session registry')
          let read = reading.sessionRead(session)
          // D1750: a session's first characters, only where the whole id read none.
          let resolvedFrom: string | null = null
          if (read === null) {
            const resolver = reading as typeof reading & Partial<Pick<FlatStore, 'resolveSessionId'>>
            const asked = typeof resolver.resolveSessionId === 'function' ? resolver.resolveSessionId(session) : { outcome: 'as-given' as const }
            if (asked.outcome === 'many') {
              return maybeShield('treecontext_export', closedReply(ambiguousReply(session, 'session', asked)))
            }
            if (asked.outcome === 'one') { read = reading.sessionRead(asked.id); resolvedFrom = session }
          }
          const body = read !== null
            ? { session_read: read, ...(resolvedFrom !== null ? { resolved_from: resolvedFrom } : {}) }
            : { session_id: session, found: false, message: 'No session of this id is registered in this store.' }
          // D1623, ratified by D1696: a session read says nothing of the fence.
          return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: JSON.stringify(body) }] })
        }
        if (writer !== undefined) {
          // D148: a writer's trail is a read, not a handoff — it bypasses
          // the summaries default and returns that writer's rows alone.
          if (path !== undefined || form !== undefined || run !== undefined) {
            throw new Error('writer reads one writer\'s trail; form, run and path belong to a handoff export — pass one or the other')
          }
          const trailing = resolve() as MemoryStore & Partial<Pick<FlatStore, 'writerTrail'>>
          if (typeof trailing.writerTrail !== 'function') throw new Error('this store keeps no writer stamps')
          const trail = trailing.writerTrail(writer, max_export_nodes)
          stats.recordExport(trail.nodes.length)
          const omitted = trail.total - trail.nodes.length
          // D1623: only the client's own trail opens the fence (D1615).
          const body: Record<string, unknown> = { [REPLY_FENCE_KEY]: writer === CLIENT_WRITER ? 'opened' : 'closed', writer, node_count: trail.nodes.length, ...(omitted > 0 ? {
            omitted,
            omitted_note: `The trail holds ${trail.total} entries; the newest ${trail.nodes.length} are shown, oldest first. `
              + 'Narrow it with treecontext_query and its time_range, or export the whole journal to a file.',
          } : {}), nodes: trail.nodes }
          return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: JSON.stringify(body) }] })
        }
        const chosen: HandoffForm = checkRunForm(run, form)
        // The path rule first (D199): a refused path writes nothing and
        // says where a handoff may go.
        let target: { abs: string; rel: string } | null = null
        if (path !== undefined) {
          const where = resolveProjectPath(projectDir, path, 'write')
          if (!where.ok) {
            return { ...closedReply({ error: where.reason, project_dir: where.root }, 2), isError: true as const }
          }
          target = where
        }
        const store = resolve()
        if (run !== undefined) {
          // D300: a run is exported as a unit, its own default the skeleton;
          // the whole form is behind the same acknowledgement as the whole
          // journal, and the reply says what the first moments are (D318).
          const out = exportRun(store, {
            run, form: chosen, project: projectName, path: target?.rel ?? null, acknowledged: secrets_acknowledged,
            ...(target !== null ? { abs: target.abs } : { inlineLimit: max_export_nodes, ...(lanes_page !== undefined ? { lanesPage: lanes_page } : {}) }),
          })
          const text = (o: Record<string, unknown>): { content: Array<{ type: 'text'; text: string }> } =>
            ({ content: [{ type: 'text' as const, text: JSON.stringify(o, null, 2) }] })
          if (out.status === 'empty') return text({ run, written: false, entries: 0, message: out.message })
          if (out.status === 'warning') return text({ warning: out.warning, run, written: false, entries: out.entries, message: out.message })
          stats.recordExport(out.built.entries)
          if (target === null) return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: out.built.text }] })
          return text({
            file: target.rel, run, form: out.form, entries: out.built.entries,
            message: `Wrote ${out.built.entries} ${out.built.entries === 1 ? 'entry' : 'entries'} of the run ${JSON.stringify(run)} (${out.form}) to ${target.rel}.`,
            // D318, D368, D398: what the first moments are, which are a
            // door's line, which summary rows hold an error stream's end.
            ...out.built.runLines,
            ...(out.built.innerRunsLine !== null ? { inner_runs: out.built.innerRunsLine } : {}),
          })
        }
        // D177: the whole journal is a deliberate choice, and the warning
        // comes before anything is written — this reply writes nothing.
        if (chosen === 'whole' && !secrets_acknowledged) {
          const { total } = store.handoffRows('whole', 0)
          return closedReply({
            warning: SECRETS_WARNING,
            written: false,
            entries: total,
            message: `Nothing was written. To export the whole journal (${total} ${total === 1 ? 'entry' : 'entries'}) anyway, `
              + 'call treecontext_export again with form "whole" and secrets_acknowledged: true.',
          }, 2)
        }
        if (target !== null) {
          const built = buildHandoff(store, { form: chosen, project: projectName, path: target.rel })
          writeHandoffFile(target.abs, built.text)
          stats.recordExport(built.entries)
          // D170/D199: only the file's name and the counts enter the
          // conversation.
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                file: target.rel,
                entries: built.entries,
                message: `Wrote ${built.entries} ${built.entries === 1 ? 'entry' : 'entries'} to ${target.rel}.`,
                // D567: how many workflow subagents' summaries were left out.
                ...(built.leftOutLine !== null ? { workflow_summaries: built.leftOutLine } : {}),
              }, null, 2),
            }],
          }
        }
        const built = buildHandoff(store, { form: chosen, project: projectName, path: null, inlineLimit: max_export_nodes })
        stats.recordExport(built.entries)
        // D1623: the whole journal opens the fence; the summaries hold none
        // of the client's own text (D1615).
        return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: withReplyFence(built.text, chosen === 'whole' ? 'opened' : 'closed') }] })
      } catch (err) {
        return readError(err)
      }
    },
  )

  // ── treecontext_import (mutating) ───────────────────────────────

  if (policyAllows(policy, 'treecontext_import')) server.registerTool(
    'treecontext_import',
    {
      description: 'Import a handoff file (an exported journal) from a teammate or another agent. '
        + 'Give path to have the server read the file itself from inside the project directory '
        + '(no size cap, nothing of it enters the conversation), or data with a label for pasted content. '
        + 'Everything new lands; anything already in the store is left alone, and the reply '
        + 'counts both; an import whose path is the file\'s own name (no ./ or ..), relative to the project or absolute, also says from_file: true. Any other argument is refused. Every imported entry is marked as imported from that file by you; the '
        + "file's own claims about who wrote an entry are kept on it as data, not trusted. "
        + 'A handoff imports read-only by default, from a file or pasted (read_only true): '
        + 'its entries cannot be modified, only queried, exported or deleted, and retention never evicts or shrinks them.',
      // D1628: strict, so a reply that says it read a file answers a call
      // that sent nothing but `path` and `read_only`.
      inputSchema: z.strictObject({
      path: z.string().min(1).max(4096).optional().describe(
        "The handoff file, relative to the project directory (e.g. 'handoffs/login-plan.json'). "
        + "The server reads it; its path is recorded on every imported entry as the file it came from.",
      ),
      data: z.string().min(1).max(5 * 1024 * 1024).optional().describe(
        'Instead of path: the JSON string from a previous treecontext_export call (max 5 MB).',
      ),
      label: z.string().min(1).max(200).optional().describe(
        "With data: the handoff file's name (e.g. 'handoffs/login-plan.json'), recorded on every imported "
        + 'entry as the file it came from.',
      ),
      read_only: z.boolean().default(true).describe(
        'If true, imported nodes cannot be modified — only queried.',
      ),
      }),
    },
    async ({ path, data, label, read_only }, ctx?: unknown) => {
      takeCall(ctx, 'treecontext_import')
      try {
        await ensureReady()
        let json: string
        let file: string
        // D1629: the server's word is given only when `path` is the file's
        // own name, so the echo's Input names that file and nothing more;
        // on Windows, in either separator and letter case (D1725).
        let fileNamed = false
        if (path !== undefined) {
          if (data !== undefined || label !== undefined) {
            throw new Error('path names the file the server reads; data and label are for pasted content — pass one or the other')
          }
          const where = resolveProjectPath(projectDir, path, 'read')
          if (!where.ok) {
            return {
              content: [{ type: 'text' as const, text: JSON.stringify({ error: where.reason, project_dir: where.root }, null, 2) }],
              isError: true as const,
            }
          }
          json = readFileSync(where.abs, 'utf8')
          file = where.rel
          fileNamed = pathNamesFile(path, where)
        } else {
          if (data === undefined) throw new Error('import needs path (a handoff file in the project) or data (pasted export JSON)')
          if (label === undefined) throw new Error("data needs a label: the handoff file's name, recorded on every imported entry")
          json = data
          file = label
        }
        // The importer's own marks (D165): the file is named by its path
        // or the label, the importer is this server's session — never the
        // file's claims. A file read by path is still a handoff (D222).
        let result: Awaited<ReturnType<MemoryStore['importJson']>>
        try {
          result = await resolve().importJson(json, {
            label: file,
            readOnly: read_only,
            handoff: { file, importer: resolveCcSessionFor(ctx).ccSessionId },
            ...(path !== undefined ? { fromFile: true } : {}),
          })
        } catch (err) {
          // A parse error quotes the text it choked on; a project file read
          // by path may hold secrets, so nothing of it is echoed (D234).
          if (err instanceof SyntaxError) throw new Error(`${file} is not a handoff file`)
          throw err
        }
        stats.recordImport(result.importedCount)
        const landed = result.importedCount
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              // D1628, D1629: the server's own word that it read the file
              // `path` names by its own name; the echo of this call alone is
              // shown as stored.
              ...(fileNamed ? { [REPLY_FROM_FILE_KEY]: true } : {}),
              imported_count: landed,
              landed,
              already_present: result.alreadyPresent,
              ...(result.idConflicts > 0 ? { id_conflicts: result.idConflicts } : {}),
              ...(result.skippedEmpty > 0 ? { skipped_empty: result.skippedEmpty } : {}),
              ...(result.skippedMalformed > 0 ? { skipped_malformed: result.skippedMalformed } : {}),
              label: result.label,
              sender: result.sender ?? null,
              message: importToldMessage(result),
            }, null, 2),
          }],
        }
      } catch (err) {
        return toolError(err)
      }
    },
  )

  // ── treecontext_merge_from_agent (mutating, full-only) ──────────

  if (policyAllows(policy, 'treecontext_merge_from_agent')) server.registerTool(
    'treecontext_merge_from_agent',
    {
      description: 'Merge a sub-agent namespace\'s entries into the current namespace with provenance. Source namespace must live in the same store. Repeating a merge adds nothing: each copy carries a pointer to its source entry. Full-policy only.',
      inputSchema: z.object({
      source_namespace: z.string().min(1).max(200).describe(
        'Namespace to pull from (e.g. "agent-a"). Must differ from the current namespace.',
      ),
      label: z.string().min(1).max(200).describe(
        'Label recorded on the merged entries (e.g., "agent-a-findings").',
      ),
      node_id: z.string().optional().describe(
        'Optional entry ID in the source namespace to merge alone. Omit to merge the whole source namespace.',
      ),
      read_only: z.boolean().default(true).describe(
        'If true (default), merged nodes cannot be modified locally.',
      ),
      }),
    },
    async ({ source_namespace, label, node_id, read_only }, ctx?: unknown) => {
      takeCall(ctx, 'treecontext_merge_from_agent')
      try {
        await ensureReady()
        const mergeOpts: { label: string; nodeId?: string; readOnly?: boolean } = {
          label,
          readOnly: read_only,
        }
        if (node_id) mergeOpts.nodeId = node_id
        const result = resolve().mergeFromNamespace(source_namespace, mergeOpts)
        stats.recordImport(result.importedCount)
        return {
          content: [{
            type: 'text' as const,
            text: JSON.stringify({
              imported_count: result.importedCount,
              // A7 (docs/project-identity.md §5.3): additive, and
              // load-bearing — without it a merge that dropped half its
              // input to the dedup predicate reads exactly like a clean
              // one.
              skipped_duplicate: result.skippedDuplicate,
              // D144: the already-carried class, so a re-run's zero is
              // legible as "all present".
              skipped_already_merged: result.skippedAlreadyMerged,
              label: result.label,
              source_namespace: result.sourceNamespace,
              replaced: result.replaced,
            }, null, 2),
          }],
        }
      } catch (err) {
        return toolError(err)
      }
    },
  )

  return server
}

// ── Server entry point ──────────────────────────────────────────────

export type McpTransport = 'stdio'

export interface StartServerOptions {
  /** SQLite database handle for the store. */
  database: Database
  /** Namespace within the store. Default: 'project'. */
  namespace?: string
  /** Run schema migrations on open. Default: true via the factory. */
  migrate?: boolean
  /** Explicit backend override forwarded to createMemoryStore. `serve
   *  --lexical` passes 'lexical' so an embedder-built (tree-era) store
   *  opens as a FlatStore over the same rows instead of refusing. See
   *  memory-store-factory.resolveBackendMode. */
  backend?: BackendMode
  /** Namespace primary-claim hook forwarded to createServer — see
   *  CreateServerOptions.lockHook. Used by the lexical CLI path, which has
   *  no CtxManager to hold and heartbeat the namespace lease. */
  lockHook?: () => void
  /** Runs first in the shutdown sequence, before the database closes —
   *  the lease-release moment (G4). */
  onShutdown?: () => void
  /** Drain-role arbitration forwarded to the IngestionLoop (G4): each
   *  tick try-acquires 'drain' and skips when held elsewhere. */
  drainLease?: { client: import('../persistence/leases.js').LeaseClient; ttlSecs: number }
  /** Forwarded to every FlatStore this server opens — renews the serve
   *  process's leases before the store's long synchronous phases (see
   *  FlatStoreOptions.maintenanceHeartbeat). */
  maintenanceHeartbeat?: () => void
  /** The project directory the server was started for — see
   *  CreateServerOptions.projectDir. */
  projectDir?: string
  /** The session this server's rows belong to, when its starter knows it
   *  exactly — see CreateServerOptions.ccSessionId. `serve` passes the
   *  worker's lane the ticket door named (D288, ticket.ts
   *  WORKER_SESSION_ENV). */
  ccSessionId?: string
  /** D424: see CreateServerOptions.ticketClaim. */
  ticketClaim?: TicketClaim
  /** Transport type. Default: 'stdio'. */
  transport?: McpTransport
  /** Byte threshold for output shielding. 0 = disabled. */
  shieldThreshold?: number
  /** Directory for shielded output files. */
  shieldDir?: string
  /** Store-byte budget for every FlatStore this server opens — the config
   *  file's `[retention] max_store_bytes` (D141). Absent: the default. */
  maxStoreBytes?: number
  /** Session cap for every FlatStore this server opens — the config
   *  file's `[retention] max_sessions` (D141). Absent: the default. */
  maxSessions?: number
  /** Enable conversation capture ingestion loop. Default: false. */
  capture?: boolean
  /**
   * Disable mutating tools (insert, update_summary, delete, clear,
   * feedback, import). Sub-agents connecting to a shared project store
   * pass --read-only. Default: false.
   *
   * Equivalent to `policy: 'read_only'`. `policy` takes precedence.
   */
  readOnly?: boolean
  /** Tool-access policy. See `policy.ts`. Overrides `readOnly`. */
  policy?: Policy
  /** Runtime metadata surfaced by treecontext_status. */
  info?: CreateServerOptions['info']
  /**
   * Handshake instructions variant. 'none' sends an empty string — for
   * clients whose hook channel (SessionStart reminder) already delivers
   * the orientation trigger. Default: 'brief' (the measured activation
   * winner).
   */
  instructions?: 'brief' | 'none'
  /**
   * D382: this server serves a ticket-door worker whose lane serve trusts
   * (trustedWorkerLane: the ticket in the same environment describes the
   * registration there), so its handshake is the worker's card: begin from
   * the first message, no session-start routine. Never set from the lane
   * variable alone. Default: false.
   */
  worker?: boolean
  /**
   * Write the sidecar panes beside the store on each drain (see
   * `sidecar-blob.ts`). Reached only when this process owns the drain, so a
   * second server on the same store never overwrites the holder's panes.
   * Default: true.
   */
  sidecar?: boolean
}

/**
 * Per-STEP budget for the shutdown watchdog. It bounds an ASYNC stall
 * only: node:sqlite closes synchronously, so a long WAL checkpoint
 * blocks the very loop the timer would have to fire on and is immune by
 * construction — the deadline can only land at an await, which is
 * exactly where a wedge shows itself. Ten seconds with no step
 * completing is a wedge, not slowness.
 */
export const SHUTDOWN_STEP_BUDGET_MS = 10_000

/** The armed watchdog: `progress()` after each completed shutdown step,
 *  `clear()` when the sequence is done. */
export interface ShutdownWatchdog {
  progress: () => void
  clear: () => void
}

/**
 * The hard exit that guarantees a shutdown ENDS. The decision to exit,
 * once made, cannot be unmade by a wedged close: an event loop drowning
 * in a dead-peer write storm (the 2026-08-30 orphan spin) once kept a
 * headless server alive at 100% CPU with SIGTERM landing in the
 * shuttingDown guard forever.
 *
 * ab58c27 spelled it as one flat 5s deadline armed before any close
 * work, which could not tell a wedge from a close still MAKING PROGRESS
 * — a WAL checkpoint on a multi-GB store, or an attribution handle on a
 * slow network filesystem, outruns any fixed budget, and killing it
 * mid-flush truncates the very capture the shutdown is there to flush
 * and turns a clean exit into exit(1) (rc.6 review). So the deadline is
 * per step and re-armed by progress: each completed step buys the next
 * one a fresh window, and only a step that stalls for a WHOLE window
 * earns the hard exit. unref'd, so the deadline never holds the loop
 * open when the closes finish first.
 */
export function armShutdownWatchdog(
  budgetMs: number = SHUTDOWN_STEP_BUDGET_MS,
  exit: (code: number) => void = process.exit,
): ShutdownWatchdog {
  let timer: ReturnType<typeof setTimeout> | null = null
  const arm = (): void => {
    timer = setTimeout(() => exit(1), budgetMs)
    timer.unref()
  }
  arm()
  return {
    progress: () => {
      if (timer) clearTimeout(timer)
      arm()
    },
    clear: () => {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

export async function startServer(opts: StartServerOptions): Promise<void> {
  const {
    transport = 'stdio',
    shieldThreshold,
    shieldDir,
    readOnly = false,
    policy,
    info,
    instructions = 'brief',
    backend,
  } = opts
  // Legacy shield hygiene runs at STARTUP as well as shutdown (pass-3
  // review 2026-08-15): the chmod-0600 tightening is the fix for a
  // world-readable exposure on shared machines, and a fix that waits
  // for a clean shutdown leaves the window open for the whole session —
  // or forever after a SIGKILL. Best-effort, never blocks serving.
  try { cleanLegacyShieldDir() } catch { /* hygiene, not startup-critical */ }

  // One fact, one wiring (pass-2 review 2026-08-15): the maintenance
  // heartbeat defaults to the drain-lease client's renewAll. The two
  // options describe the same LeaseClient, and an embedder passing
  // drainLease without the separate heartbeat option silently lost the
  // before-VACUUM renew — the exact starvation the option was added to
  // close.
  const maintenanceHeartbeat = opts.maintenanceHeartbeat
    ?? (opts.drainLease ? () => { opts.drainLease!.client.renewAll() } : undefined)
  // The config file's [retention] keys reach EVERY handle this server
  // opens — the serving one and each drain-side namespace handle — since
  // each runs its own sweep and a handle on the default would evict
  // against a budget the operator never set (D141).
  const retention = {
    ...(opts.maxStoreBytes !== undefined ? { maxStoreBytes: opts.maxStoreBytes } : {}),
    ...(opts.maxSessions !== undefined ? { maxSessions: opts.maxSessions } : {}),
  }
  ctx = await createMemoryStore({
    database: opts.database,
    ...(backend ? { backend } : {}),
    ...(opts.namespace ? { namespace: opts.namespace } : {}),
    ...(opts.migrate !== undefined ? { migrate: opts.migrate } : {}),
    ...(maintenanceHeartbeat ? { maintenanceHeartbeat } : {}),
    ...retention,
  })
  const resolvedPolicy: Policy = effectivePolicy(policy, readOnly)
  const createOpts: CreateServerOptions = {
    policy: resolvedPolicy,
    transport,
    ...(shieldThreshold !== undefined ? { shieldThreshold } : {}),
    ...(shieldDir ? { shieldDir } : {}),
    instructions: resolveInstructions(instructions, { worker: opts.worker === true }),
  }
  if (opts.worker === true && instructions !== 'none') {
    dbg('startup', 'Handshake: the worker card (a trusted ticket-door worker, D382)')
  }
  if (info) createOpts.info = info
  if (opts.lockHook) createOpts.lockHook = opts.lockHook
  if (opts.projectDir) createOpts.projectDir = opts.projectDir
  if (opts.ccSessionId) createOpts.ccSessionId = opts.ccSessionId
  if (opts.ticketClaim) createOpts.ticketClaim = opts.ticketClaim

  if (resolvedPolicy !== 'full') {
    dbg('startup', `Policy: ${resolvedPolicy} — limited tool set`)
  }

  /**
   * The sidecar panes ride on the drain, so they are wired here and nowhere
   * else — reaching this code at all means capture is on, which means this
   * process holds the store lock and owns the drain. A server that lost the
   * lock never gets here and therefore never overwrites the holder's panes
   * with numbers from a drain it did not run. That refusal is structural
   * rather than a check, which is why there is no check.
   *
   * Silently absent (no pane, no error) when: the caller turned it off, the
   * store is in-memory (there is no directory to write beside), or the
   * backend cannot report vitals.
   */
  const sidecarOptions = (c: IngestibleStore): IngestionOptions => {
    const storePath = opts.info?.storePath
    const storeName = opts.info?.storeName
    if (opts.sidecar === false || !storePath || storePath === ':memory:' || !storeName) return {}
    if (!isVitalsSource(c)) return {}
    const source = c
    return {
      onBatch: ({ failure }) =>
        publishSidecarPanes({
          source,
          storePath,
          storeName,
          // The drain's moment, taken once and used for every window on
          // both panes — see sidecar-blob.ts. Seconds, matching the
          // journal's own timestamps.
          atSec: Date.now() / 1000,
          failure,
        }),
    }
  }

  // Helper: set up the capture subsystem (IngestionLoop over staging).
  let ingestionLoop: IngestionLoop | null = null
  // C1 attribution handles: per-namespace stores the drain opened beyond
  // the serving one (tests/server/design/multi-user.md). Closed at
  // shutdown BEFORE ctx — ctx owns the shared database connection.
  const extraHandles: IngestibleStore[] = []
  const initCapture = async (): Promise<void> => {
    dbg('capture', 'initCapture called', { captureFlag: !!opts.capture, hasCtx: !!ctx })
    if (!captureEnabled(opts.capture, resolvedPolicy)) {
      if (opts.capture && resolvedPolicy === 'read_only') {
        warn(
          '[treecontext] capture requested but policy is read_only — ' +
          'captured events will not be ingested.',
        )
      }
      dbg('capture', 'capture disabled — skipping ingestion setup', {
        capture: !!opts.capture,
        policy: resolvedPolicy,
      })
      return
    }
    const c = ctx
    if (!c) {
      dbg('capture', 'no ctx available — skipping')
      return
    }
    // Staging drains straight into the store as `auto-capture` nodes,
    // governed by D6 retention (Step 6A). One store; nothing to promote.
    if (isIngestible(c)) {
      // C1: the drain serves every namespace of the store. Each staged
      // row drains into the tree its stamp names, through a cached
      // per-namespace handle (create-if-absent); the serving handle seeds
      // the cache so the single-namespace case allocates nothing new.
      const namespaceHandles = new Map<string, IngestibleStore>()
      namespaceHandles.set(opts.namespace ?? 'project', c)
      const storeFor = async (ns: string): Promise<IngestibleStore> => {
        const cached = namespaceHandles.get(ns)
        if (cached) return cached
        const h = await createMemoryStore({
          database: opts.database,
          ...(backend ? { backend } : {}),
          namespace: ns,
          ownsDatabase: false,
          migrate: false,
          // Drain-side handles insert too, so their sweeps block the
          // same event loop the serve leases heartbeat on.
          ...(maintenanceHeartbeat ? { maintenanceHeartbeat } : {}),
          ...retention,
        })
        if (!isIngestible(h)) {
          await h.close()
          throw new Error(`Backend for namespace '${ns}' lacks staging access`)
        }
        namespaceHandles.set(ns, h)
        extraHandles.push(h)
        return h
      }
      ingestionLoop = new IngestionLoop(c, {
        ...sidecarOptions(c),
        storeFor,
        ...(opts.drainLease ? { drainLease: opts.drainLease } : {}),
        // §7.8: where the drain publishes session-keyed namespace
        // annotations from echo evidence. In-memory stores have no
        // sessions/ directory to publish into.
        ...(opts.info?.storePath && opts.info.storePath !== ':memory:'
          ? { storePath: opts.info.storePath }
          : {}),
      })
      dbg('capture', 'ingestion ready')
    } else {
      warn(
        '[treecontext] capture requested but backend lacks staging access — ' +
        'captured events will not be ingested.',
      )
      return
    }
    ingestionLoop.start()
    ingestionLoopRef = ingestionLoop
    dbg('capture', 'ingestion loop started')
  }

  if (transport === 'stdio') {
    dbg('startup', 'creating stdio transport', { platform: process.platform, nodeVersion: process.version, pid: process.pid })

    // The shutdown sequence and the dead-peer watch are wired FIRST,
    // ahead of the transport and of initCapture's awaits. stdin emits
    // 'end' exactly once — the moment the transport's first read reaches
    // the EOF a departed client left behind — and a listener attached
    // after that turn of the loop hears nothing at all. Wiring it after
    // startup therefore left a client that died DURING startup (a slow
    // migration, a big store open, a namespace handle on a cold disk)
    // with an immortal orphan holding its store open and no peer to
    // notice: the exact fate the dead-peer shutdown exists to prevent
    // (carried-over rc.6 review of ab58c27). The rest of the lifecycle
    // — stdout death, signals, the last-resort handlers — still wires
    // below, once there is a session to end; the shuttingDown guard
    // makes the two wirings one shutdown regardless of which fires.
    let server: ReturnType<typeof createServer> | null = null
    let shuttingDown = false
    const shutdown = async (reason: string): Promise<void> => {
      if (shuttingDown) return
      shuttingDown = true
      const watchdog = armShutdownWatchdog()
      dbg('shutdown', `shutting down: ${reason}`)
      try {
        opts.onShutdown?.()
      } catch {
        /* lease release is best-effort; TTL expiry covers it */
      }
      cleanShieldDir(defaultShieldConfig({
        thresholdBytes: shieldThreshold ?? 0,
        ...(shieldDir ? { shieldDir } : {}),
      }))
      // Pre-lockdown releases shielded into the shared tmpdir; sweep
      // those leftovers until they are gone (F review 2026-08-15).
      cleanLegacyShieldDir()
      if (ingestionLoop) ingestionLoop.stop()
      // The namespace annotation is deliberately NOT removed here — see
      // writeNamespaceAnnotation: unlink-at-exit races a restarted
      // server's fresh write; guards defuse leftovers instead.
      // Attribution handles first — ctx owns the shared database.
      for (const h of extraHandles) {
        try { await h.close() } catch { /* shutdown is best-effort */ }
        watchdog.progress()
      }
      // Optional chaining, not an assertion: a peer that died mid-startup
      // reaches this with the transport not yet built.
      await ctx?.close()
      watchdog.progress()
      await server?.close()
      watchdog.clear()
      process.exit(0)
    }
    process.stdin.on('end', () => shutdown('stdin closed'))
    process.stdin.on('error', () => shutdown('stdin error'))

    server = createServer(undefined, createOpts)
    const t = new StdioServerTransport()
    await server.connect(t)
    dbg('startup', 'stdio transport connected')

    // C1 namespace annotation (design note §C1): tell this session's hooks
    // which namespace their captures belong to. Stdio-only — the ppid
    // identity argument (exec chain) holds only here — and advisory: any
    // serving process knows its session's namespace, drain owner or not.
    const annotationDbPath =
      info?.storePath && info.storePath !== ':memory:' ? info.storePath : null
    if (annotationDbPath) {
      writeNamespaceAnnotation(annotationDbPath, process.ppid, opts.namespace ?? 'project')
    }

    await initCapture()

    // stdout is the MCP channel itself: a peer that closed it can never
    // hear another response, so its death ends the session exactly as a
    // closed stdin does. (The CLI's storm-proofing listener swallows
    // the write error; this one acts on it.)
    process.stdout.on('error', () => shutdown('stdout closed'))
    process.on('SIGINT', () => shutdown('SIGINT'))
    process.on('SIGTERM', () => shutdown('SIGTERM'))
    process.on('SIGHUP', () => shutdown('SIGHUP'))
    // Each says so once and starts the shutdown; once the shutdown is
    // under way they stay silent. Were the stderr guard ever to lapse,
    // every dead-stream error would re-enter here, and a handler that
    // warned each time fed the storm it was reporting (260 MB of log in
    // fifteen seconds, measured with the guard removed).
    process.on('uncaughtException', (err) => {
      if (shuttingDown) return
      warn('[treecontext] uncaught exception:', err)
      shutdown('uncaughtException')
    })
    process.on('unhandledRejection', (err) => {
      if (shuttingDown) return
      warn('[treecontext] unhandled rejection:', err)
      shutdown('unhandledRejection')
    })
    return
  }

  // The HTTP transport was tombstoned at the 0.1 corpus audit
  // (2026-08-12): its tree-era consumers (embedding daemon, shared
  // multi-client daemon) are gone, the library runs in-process, and the
  // audit proved the surface unused. The parser refuses
  // --transport http with a curated message before this is reachable.
  throw new Error(`Unsupported transport: ${transport as string}`)
}
