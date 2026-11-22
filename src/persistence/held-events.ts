/**
 * The client events the journal holds before it acts on them (D519, D607,
 * D637, D647; migration 038): Claude Code's session-end event and its
 * failure event, each kept whole, as the client sent it, at the moment its
 * hook received it. A failure naming a subagent is kept under that
 * subagent's `agent_id` and `agent_type`.
 *
 * Its own table, apart from staging, on purpose: no drain reads it, of this
 * build or an earlier one, so a held event is never journaled as a row of
 * its own; no purge reads it, so it stays until a later unit of this build
 * acts on it. What the journal does with a session's end or a failure (the
 * session's end recorded on its registration, a subagent settled, a failed
 * turn's row) is those units'; they read this table by `kind`.
 *
 * A hook that cannot write the table (a store an earlier build's server has
 * not yet taken to schema 038, which hooks never do themselves, or a store
 * that refuses the write past the hook's budget) keeps the event pending,
 * whole, in a ledger beside the store (HELD_PENDING_FILE), which no earlier
 * build reads; this build's drain moves each pending event into the table,
 * once (by its ledger id), when the store has it. So no event is lost to an
 * upgrade, and no drain journals one.
 */
import { appendLedgerLine, claimLedgerLines, ledgerPaths, recordHookGap, GAP_CLAIM_GRACE_MS } from '../hooks/gap-ledger.js'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { heldEventContent } from './json-cut.js'
import { dbg } from '../debug.js'
import { conversationChainWith } from '../fork-history-read.js'
import { workflowLaneStateOf, WORKFLOW_SUBAGENT_AGENT_TYPE, type RegistryHandle } from './session-registry.js'
import { basename, dirname, join } from 'node:path'
import { readTaskNotificationOf } from '../workflow-runs.js'
import { OUTAGE_RE } from '../hooks/admission.js'

export const SESSION_END_KIND = 'session-end'
export const STOP_FAILURE_KIND = 'stop-failure'
/** A client event that waited through an upgrade for this build's door
 *  (hooks/door-wait.ts): kept whole in the pending ledger in arrival order,
 *  replayed by this build's drain through the hook's own code
 *  (hooks/door-replay.ts), and held in the table, its payload cut to what
 *  names it, as the mark that it was replayed (exactly once, by its ledger
 *  id). Nothing reads the table by this kind to act on it. */
export const DOOR_EVENT_KIND = 'door-event'
export const HELD_EVENT_KINDS: readonly string[] = [SESSION_END_KIND, STOP_FAILURE_KIND, DOOR_EVENT_KIND]

export const HELD_EVENTS_TABLE = 'held_events'

/** What these functions need of a connection: a hook's own handle or the
 *  library's Database wrapper. */
interface Prepares { prepare(sql: string): { get(...args: never[]): unknown; run(...args: never[]): unknown; all(...args: never[]): unknown } }

/** The table, spelled once: the migration and the hook's existence check
 *  read it. `payload` is the client's JSON, always valid JSON; `cut` names
 *  each string field cut to fit the per-row cap with its full length, or
 *  is NULL when nothing was cut. */
export const HELD_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS ${HELD_EVENTS_TABLE} (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  agent_id    TEXT,
  agent_type  TEXT,
  payload     TEXT NOT NULL,
  cut         TEXT,
  received_at REAL NOT NULL,
  ledger_id   TEXT
);
CREATE INDEX IF NOT EXISTS idx_held_events_session ON ${HELD_EVENTS_TABLE} (session_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS idx_held_events_ledger ON ${HELD_EVENTS_TABLE} (ledger_id) WHERE ledger_id IS NOT NULL;
`

/** The ledger beside the store a held event waits in while the table cannot
 *  take it (hooks/gap-ledger.ts ledgerPaths). */
export const HELD_PENDING_FILE = 'held-events-pending.jsonl'

export interface HeldEvent {
  kind: string
  sessionId: string
  agentId?: string | null
  agentType?: string | null
  payload: string
  cut?: string | null
  receivedAt: number
  /** Its ledger id: made by the hook before it lands the event, so a
   *  re-pend of the same event is recognised as already held (T2); set on
   *  an event moved from the pending ledger. */
  ledgerId?: string | null
  /** How many times the drain tried to land it from the pending ledger and
   *  failed (T2); absent before the first failure. */
  attempts?: number
  /** Set on a line the drain put back (untried, blocked, or failed): it was
   *  in the ledger before any line a hook appended since that tick began,
   *  and keeps its place ahead of them in its family (inFamilyOrder). */
  putBack?: true
  /** A door event's own facts (DOOR_EVENT_KIND): what the replay needs that
   *  the payload does not say. */
  door?: DoorFacts
  /** The namespace the live hook resolved for a held session end or
   *  failure (#28), so the drain lands it there; absent on a line kept
   *  before it was kept (the drain reads the session's annotation). */
  namespace?: string | null
}

/** What a door event's replay reads beside its payload. */
export interface DoorFacts {
  /** The hook that received it (`post-tool-use`, `subagent-start`, ...). */
  hook: string
  /** `whole`: the hook did nothing with it, its captured row included (a
   *  subagent's event, which an older server's drain would journal under a
   *  writer every subagent of its type shares); `door`: its captured row was
   *  staged at receipt and only what the door does with it waited. */
  shape: 'whole' | 'door'
  /** The namespace the hook resolved at receipt (null: unresolved). */
  namespace: string | null
  /** The client the hook's command named. */
  client: string | null
  /** The store's schema when it waited (null: the store was at this
   *  build's schema and an earlier event of its session still waited). */
  schema: number | null
  /** Anything else only the receipt could read (a /clear's predecessor). */
  extra?: Record<string, unknown>
  /** Set when the event waited because the store could not be written as
   *  it arrived (D564): the store's refusal, in SQLite's words. */
  outage?: string
  /** Which outage (markSessionOutage): its first event's moment, ms. */
  outageId?: string | null
}

/** True when the store has the table (schema 038 or later). */
export function hasHeldEvents(db: Prepares): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(HELD_EVENTS_TABLE as never) !== undefined
}

/** The prefix of a ledger id derived from the event itself. */
const DERIVED_ID = 'ev:'

/**
 * An event's ledger id (T2), made where the event is first held.
 *
 * Claude Code documents no retry of a hook (its hooks reference, read
 * 2026-11-19: a handler defined in more than one settings file runs once; a
 * hook that fails or times out is not run again for that event), and no
 * recording shows one. A second delivery of one event can still come from a
 * second copy of the handler (a plugin's or a skill's stays separate). What
 * tells a copy from a second real event is the client's own id for the
 * thing the event is about, where the payload carries one that names a
 * single occurrence:
 *  - a call's PostToolUse or PostToolUseFailure: its `tool_use_id` (one call
 *    ends once);
 *  - a batch's account: the ids of the calls it accounts for;
 *  - a prompt: the client's `prompt_id` for it where it carries one; else,
 *    a prompt that is a task notification: its text, which names the task
 *    and how it ended (a task ends once).
 * Those get an id derived from that identity, so a copy is held and acted
 * on once, however late. Every other event keeps a receipt's own id: a
 * subagent stopping twice with the same words in one turn (resumed by
 * SendMessage), two identical failures in one turn, a resumed subagent's
 * start (byte for byte its first, recorded) are distinct events whose
 * payloads cannot be told from a copy's. There the honest side is chosen:
 * a copy acted on twice writes a second, visible line (a duplicate
 * turn-failed row); a real stop or failure never acted on would leave a
 * subagent live and its summary lost.
 */
export function eventLedgerId(kind: string, input: Record<string, unknown>, receivedAt: number): string {
  const identity = occurrenceOf(input)
  if (identity === null) return newHeldLedgerId(receivedAt)
  return `${DERIVED_ID}${createHash('sha256').update(`${kind}\n${JSON.stringify(identity)}`).digest('hex').slice(0, 32)}`
}

/** The client's own name for the single occurrence an event is about, or
 *  null when its payload carries none (eventLedgerId). */
function occurrenceOf(input: Record<string, unknown>): unknown[] | null {
  const event = input['hook_event_name']
  const session = input['session_id']
  if (typeof session !== 'string') return null
  if ((event === 'PostToolUse' || event === 'PostToolUseFailure') && typeof input['tool_use_id'] === 'string' && input['tool_use_id'] !== '') {
    return [event, session, input['tool_use_id']]
  }
  if (event === 'PostToolBatch' && Array.isArray(input['tool_calls'])) {
    const ids = (input['tool_calls'] as unknown[]).map((c) => (c !== null && typeof c === 'object' ? (c as Record<string, unknown>)['tool_use_id'] : null))
    if (ids.length > 0 && ids.every((i) => typeof i === 'string' && i !== '')) return [event, session, input['agent_id'] ?? null, ...ids]
  }
  if (event === 'UserPromptSubmit') {
    // #5: the client's id for the prompt, where it sends one (every recorded
    // Claude Code prompt does): one occurrence, whatever its words. Without
    // one, only a prompt that IS a task notification (read as one, not one
    // that merely mentions the element) is named by its text; any other
    // prompt keeps a receipt's own id, two asked alike being two moments.
    const promptId = input['prompt_id']
    if (typeof promptId === 'string' && promptId !== '') return [event, session, 'prompt', promptId]
    const text = input['prompt'] ?? input['user_message']
    if (typeof text === 'string' && readTaskNotificationOf(text) !== null) return [event, session, text]
  }
  return null
}

/** The ledger id an event lands under, or null when an event of that id is
 *  already held (a copy, or this very line landed before). */
export function landingLedgerId(db: Prepares, ledgerId: string, _receivedAt?: number): string | null {
  return db.prepare(`SELECT 1 FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ?`).get(...([ledgerId] as never[])) !== undefined ? null : ledgerId
}

/** Hold one event. One autocommit INSERT. Returns whether it was inserted
 *  (a ledger id seen before is not, nor the same event received again,
 *  landingLedgerId). */
export function insertHeldEvent(db: Prepares, e: HeldEvent): boolean {
  const ledgerId = e.ledgerId ? landingLedgerId(db, e.ledgerId, e.receivedAt) : null
  if (e.ledgerId && ledgerId === null) return false
  const r = db.prepare(
    // Only a ledger id seen before is skipped (a pending event moved twice);
    // OR IGNORE would also swallow a NOT NULL refusal.
    `INSERT INTO ${HELD_EVENTS_TABLE} (kind, session_id, agent_id, agent_type, payload, cut, received_at, ledger_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ledger_id) WHERE ledger_id IS NOT NULL DO NOTHING`,
  ).run(...([e.kind, e.sessionId, e.agentId ?? null, e.agentType ?? null, e.payload, e.cut ?? null, e.receivedAt, ledgerId] as never[])) as { changes?: number | bigint }
  return Number(r.changes ?? 0) > 0
}

/**
 * The pending ledger's bounds. While no drain of this build runs (an
 * outage, a store an earlier build still serves), every event a hook could
 * not put in the table waits here. A failure's payload is about a
 * kilobyte as recorded (2.1.327); a long outage with a workflow of a
 * thousand failing subagents is a few megabytes. Past PENDING_SOFT_BYTES a
 * new event is kept cut (pendingCutPayload: the session, the event, the
 * agent and the client's reason or error, each bounded, and `cut` naming
 * the whole payload's length); past PENDING_HARD_BYTES it is not kept and
 * the hook records a gap saying so. Never silently dropped, never
 * unbounded: the file stays under the hard ceiling plus one cut line.
 */
export const PENDING_SOFT_BYTES = 8 * 1024 * 1024
export const PENDING_HARD_BYTES = 32 * 1024 * 1024

/** The bytes a store's pending ledgers hold now, live and claimed. */
export function pendingBytes(dbPath: string): number {
  let total = 0
  for (const path of ledgerPaths(dbPath, HELD_PENDING_FILE)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    for (const name of names) {
      if (name !== basename(path) && !name.startsWith(`${basename(path)}.claimed-`)) continue
      try { total += statSync(join(dirname(path), name)).size } catch { /* gone meanwhile */ }
    }
  }
  return total
}

/** Whether a pending ledger, live or claimed, is there at all: one
 *  directory read per place, so a tick with nothing pending costs no more. */
export function pendingLedgerExists(dbPath: string): boolean {
  for (const path of ledgerPaths(dbPath, HELD_PENDING_FILE)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    if (names.some((n) => n === basename(path) || n.startsWith(`${basename(path)}.claimed-`))) return true
  }
  return false
}

/** The cut form of a held event's payload: what names it, each string at
 *  most 200 characters. */
export function pendingCutPayload(payload: string): string {
  let p: Record<string, unknown> = {}
  try { p = JSON.parse(payload) as Record<string, unknown> } catch { /* the names below stay absent */ }
  const keep: Record<string, unknown> = {}
  for (const k of ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'reason', 'error']) {
    const v = p[k]
    if (typeof v === 'string') keep[k] = v.slice(0, 200)
  }
  return JSON.stringify(keep)
}

/** A held event's ledger id, made where the event is first held (T2). */
export function newHeldLedgerId(receivedAt: number): string {
  return `${Math.round(receivedAt * 1000).toString(36)}-${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Keep an event pending beside the store, within the bounds above.
 *  `kept` says how: whole, cut, or not at all (the caller's gap). */
export function pendHeldEvent(dbPath: string, e: HeldEvent, bounds: { soft?: number; hard?: number } = {}): 'whole' | 'cut' | 'not-kept' {
  const soft = bounds.soft ?? PENDING_SOFT_BYTES
  const hard = bounds.hard ?? PENDING_HARD_BYTES
  const ledgerId = e.ledgerId ?? newHeldLedgerId(e.receivedAt)
  const now = pendingBytes(dbPath)
  const whole = JSON.stringify({ ...e, ledgerId })
  if (now + Buffer.byteLength(whole) <= soft) return appendLedgerLine(dbPath, HELD_PENDING_FILE, whole) ? 'whole' : 'not-kept'
  if (now >= hard) return 'not-kept'
  const cut = JSON.stringify(e.kind === DOOR_EVENT_KIND
    ? { ...e, ...doorCutOf(e.payload, soft), ledgerId }
    : { ...e, payload: pendingCutPayload(e.payload), cut: JSON.stringify({ '*': e.payload.length, pending_over: soft }), ledgerId })
  return appendLedgerLine(dbPath, HELD_PENDING_FILE, cut) ? 'cut' : 'not-kept'
}

/** How long a door event's payload is kept once the pending ledger is past
 *  its soft bound: the largest fields cut first (json-cut.ts), the ids and
 *  names a replay reads kept, each cut field named with its full length. */
export const DOOR_PENDING_CUT_CAP = 4096

/** A door event's payload cut to DOOR_PENDING_CUT_CAP, still valid JSON,
 *  and its `cut` mark: each cut field with its full length, and the bound
 *  it was cut past. */
export function doorCutOf(payload: string, soft: number): { payload: string; cut: string } {
  let input: Record<string, unknown> = {}
  try { input = JSON.parse(payload) as Record<string, unknown> } catch { /* kept as nothing but the mark */ }
  const c = heldEventContent(input, DOOR_PENDING_CUT_CAP)
  const cut = c.cut !== null ? JSON.parse(c.cut) as Record<string, number> : {}
  // The mark on the row itself: each cut field says, in the text the row
  // is composed from, that it was cut and how long it was.
  const kept = JSON.parse(c.payload) as Record<string, unknown>
  for (const [k, n] of Object.entries(cut)) {
    const mark = `[cut while waiting for this version's upgrade: ${n} characters, past the waiting ledger's ${soft}-byte bound]`
    const v = kept[k]
    if (typeof v === 'string') kept[k] = `${v}\n${mark}`
    else if (Array.isArray(v)) kept[k] = [...v, mark]
    else if (v !== null && typeof v === 'object') kept[k] = { ...(v as Record<string, unknown>), treecontext_cut: mark }
    else if (v === undefined) kept[k] = mark
  }
  return { payload: JSON.stringify(kept), cut: JSON.stringify({ ...cut, pending_over: soft }) }
}

/** The store_config key a session's events cut to fit the waiting ledger
 *  are counted under, until the session's window ends and its one gap row
 *  is written (hooks/door-replay.ts). */
export const DOOR_CUT_KEY_PREFIX = 'door_cut:'

/** Count one cut event of a session, in the replay's transaction. */
export function countCutEvent(db: Prepares, sessionId: string, fields: string[], at: number): void {
  const key = DOOR_CUT_KEY_PREFIX + sessionId
  const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([key] as never[])) as { value: string } | undefined
  let c: { n: number; fields: Record<string, number>; first: number; last: number } = { n: 0, fields: {}, first: at, last: at }
  try { if (row) c = JSON.parse(row.value) as typeof c } catch { /* counted afresh */ }
  c.n++
  c.first = Math.min(c.first, at)
  c.last = Math.max(c.last, at)
  for (const f of fields) c.fields[f] = (c.fields[f] ?? 0) + 1
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(...([key, JSON.stringify(c)] as never[]))
}

/** A session's window ended (its waiting mark let go): its one gap record
 *  for the events cut to fit, if any, and the count cleared. */
export function cutGapOfSession(db: Prepares, dbPath: string, sessionId: string): boolean {
  const key = DOOR_CUT_KEY_PREFIX + sessionId
  const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([key] as never[])) as { value: string } | undefined
  if (!row) return false
  let c: { n: number; fields: Record<string, number>; first: number; last: number }
  try { c = JSON.parse(row.value) as typeof c } catch { db.prepare('DELETE FROM store_config WHERE key = ?').run(...([key] as never[])); return false }
  const fields = Object.entries(c.fields).map(([f, n]) => `${f === '*' ? 'the whole payload' : f} in ${n}`).join(', ')
  // #30: the count stays until its gap record is durable beside the store;
  // a record no ledger took leaves it for a later tick (cutGapsOutstanding).
  const recorded = recordHookGap(dbPath, {
    id: `door-cut-${createHash('sha1').update(`${sessionId}\n${c.first}`).digest('hex').slice(0, 16)}`,
    hook: 'upgrade-window', sessionId, at: c.first, error: `the waiting ledger was past its soft bound`,
    cause: `${c.n} of its events waited through the upgrade cut to fit the ledger beside the store`,
    lost: `They were replayed as kept: their ids, names and every short field whole, each cut field (${fields}) kept to its first characters and marked as cut on its row, between ${new Date(c.first * 1000).toISOString()} and ${new Date(c.last * 1000).toISOString()}.`,
  })
  if (!recorded) return false
  db.prepare('DELETE FROM store_config WHERE key = ?').run(...([key] as never[]))
  return true
}

/** The sessions whose cut-field count still waits for its gap record while
 *  the session no longer waits (#30: a record no ledger took then): the
 *  drain tries them again each tick. */
export function cutGapsOutstanding(db: Prepares, dbPath: string): string[] {
  const rows = db.prepare("SELECT key FROM store_config WHERE key >= ? AND key < ?").all(...([DOOR_CUT_KEY_PREFIX, 'door_cut;'] as never[])) as Array<{ key: string }>
  return rows.map((r) => r.key.slice(DOOR_CUT_KEY_PREFIX.length)).filter((s) => !sessionsWaiting(dbPath, [s]))
}

/** Each session's one gap row for its events cut to fit, for the sessions
 *  whose window just ended and every one whose record a ledger did not
 *  take before (#30), counted in the window's report once recorded. Each
 *  drain tick, pending events or not. */
export function settleCutGaps(db: Prepares, dbPath: string, ended: readonly string[] = []): void {
  let outstanding: string[] = []
  try { outstanding = cutGapsOutstanding(db, dbPath) } catch { /* tried next tick */ }
  for (const s of new Set([...ended, ...outstanding])) {
    try { if (cutGapOfSession(db, dbPath, s)) addToReplayReport(db, { gaps: 1 }) } catch { /* written at a later tick */ }
  }
}

/** The directory beside the store whose files name the sessions that have
 *  an event waiting in the pending ledger (hooks/door-wait.ts): an event of
 *  such a session waits too, behind it, whatever the store's schema, so no
 *  event is acted on ahead of one its session received earlier. */
export const WAITING_SESSIONS_DIR = 'held-events-waiting'

const waitingNameOf = (sessionId: string): string => createHash('sha1').update(sessionId).digest('hex').slice(0, 20)

/** Mark a session as having an event waiting. Best-effort: a mark that
 *  cannot be written leaves only the order across the window to the drain's
 *  sort by moment. */
export function markSessionWaiting(dbPath: string, sessionId: string): void {
  for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(dir, waitingNameOf(sessionId)), sessionId, { mode: 0o600 })
      return
    } catch { /* the next place */ }
  }
}

/** Beside the store: the sessions an outage marked (D564), each with the
 *  outage's id and the store's refusal that began it. A mark goes with its
 *  session's waiting mark, once the drain has written every event of the
 *  session that waited (clearWaitingMarks). */
export const OUTAGE_SESSIONS_DIR = 'held-events-outage'

/** Mark a session as met by an outage, once: an outage already marked
 *  keeps its id. `outageId`: the outage another session's mark names (a
 *  /clear's start held behind the session it continues). Returns the
 *  outage's id. */
export function markSessionOutage(dbPath: string, sessionId: string, refusal: string, atMs: number, outageId?: string): string {
  const held = sessionOutageOf(dbPath, [sessionId])
  if (held !== null) return held.id
  const id = outageId ?? String(Math.round(atMs))
  for (const dir of ledgerPaths(dbPath, OUTAGE_SESSIONS_DIR)) {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(dir, waitingNameOf(sessionId)), JSON.stringify({ session: sessionId, id, refusal: refusal.slice(0, 500) }), { mode: 0o600 })
      return id
    } catch { /* the next place */ }
  }
  return id
}

/** The outage that marked any of these sessions, or null. */
export function sessionOutageOf(dbPath: string, sessionIds: readonly string[]): { id: string; refusal: string } | null {
  for (const dir of ledgerPaths(dbPath, OUTAGE_SESSIONS_DIR)) {
    for (const s of sessionIds) {
      try {
        const m = JSON.parse(readFileSync(join(dir, waitingNameOf(s)), 'utf8')) as { id?: unknown; refusal?: unknown }
        if (typeof m.id === 'string') return { id: m.id, refusal: typeof m.refusal === 'string' ? m.refusal : 'the store could not be written' }
      } catch { /* not marked here */ }
    }
  }
  return null
}

/** A session's outage mark let go (its waiting mark went). */
function clearSessionOutage(dbPath: string, sessionId: string): void {
  for (const dir of ledgerPaths(dbPath, OUTAGE_SESSIONS_DIR)) { try { unlinkSync(join(dir, waitingNameOf(sessionId))) } catch { /* not here */ } }
}

/** Whether any of these sessions (a session and the ones it continues
 *  across a /clear) has an event waiting. One stat per session and place. */
export function sessionsWaiting(dbPath: string, sessionIds: readonly string[]): boolean {
  for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) {
    for (const s of sessionIds) if (existsSync(join(dir, waitingNameOf(s)))) return true
  }
  return false
}

/** The drain's last step each tick: a session no pending line names any
 *  more loses its mark. The ledger is read again after each unlink, and a
 *  mark whose session a line names again (a hook that appended meanwhile)
 *  is put back. Returns the sessions still marked. */
export function clearWaitingMarks(dbPath: string, seam: { beforeUnlink?: () => void } = {}): { remaining: number; freed: string[] } {
  const marked: Array<{ path: string; session: string }> = []
  for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      try { marked.push({ path: join(dir, name), session: readFileSync(join(dir, name), 'utf8') }) } catch { /* gone meanwhile */ }
    }
  }
  const windowEnded = (): void => {
    for (const dir of ledgerPaths(dbPath, OUTAGE_SESSIONS_DIR)) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* next time */ } }
    for (const dir of [...ledgerPaths(dbPath, WAITING_SESSIONS_DIR), ...ledgerPaths(dbPath, WAITING_TOLD_DIR)]) {
      if (dir.endsWith(WAITING_TOLD_DIR)) { try { rmSync(dir, { recursive: true, force: true }) } catch { /* next time */ } } else { try { rmdirSync(dir) } catch { /* absent, or a mark landed meanwhile */ } }
    }
  }
  if (marked.length === 0) { windowEnded(); return { remaining: 0, freed: [] } }
  const named = (): Set<string> => new Set(readPendingLines(dbPath).map((l) => heldEventOfLine(l).sessionId))
  const before = named()
  const freed = marked.filter((m) => !before.has(m.session))
  // A test's seam: a hook marking and appending between the read and the
  // unlink (D9), which the read below must see.
  seam.beforeUnlink?.()
  for (const m of freed) { try { unlinkSync(m.path) } catch { /* read again next tick */ } }
  let remaining = marked.length - freed.length
  const stillFreed: string[] = []
  if (freed.length > 0) {
    const after = named()
    for (const m of freed) {
      if (after.has(m.session)) { markSessionWaiting(dbPath, m.session); remaining++ } else { stillFreed.push(m.session); clearSessionOutage(dbPath, m.session) }
    }
  }
  // An empty directory goes too, so a hook's cheap check finds nothing.
  if (remaining === 0) windowEnded()
  return { remaining, freed: stillFreed }
}

/** Beside the store: the sessions already told at their start that events
 *  wait for this version's upgrade (session-start.ts), so a session is told
 *  once; cleared when the window ends. */
export const WAITING_TOLD_DIR = 'held-events-told'

/** Whether this session was told already; marks it told. */
export function tellOnce(dbPath: string, sessionId: string): boolean {
  for (const dir of ledgerPaths(dbPath, WAITING_TOLD_DIR)) {
    const f = join(dir, waitingNameOf(sessionId))
    if (existsSync(f)) return false
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); writeFileSync(f, sessionId, { mode: 0o600, flag: 'wx' }); return true } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    }
  }
  return true
}

/** Where a line the drain puts back goes: by default appended to the live
 *  pending ledger; settlePendingEvents gathers its tick's put-back lines
 *  instead (putBackClaim). */
type PutBack = (line: string) => boolean
const appendPutBack = (dbPath: string): PutBack => (line) => appendLedgerLine(dbPath, HELD_PENDING_FILE, line)

/** A line the drain puts back into the pending ledger, marked so (X2): a
 *  hook may have appended a line of its family meanwhile, and the mark,
 *  not the ledger's position, keeps the put-back line ahead of it when the
 *  two are claimed together (putBackClaim keeps it ahead when they are not). */
function putBackLine(back: PutBack, e: HeldEvent, extra: Record<string, unknown> = {}): boolean {
  return back(JSON.stringify({ ...e, ...extra, putBack: true }))
}

/**
 * A tick's put-back lines, written as one claimed file of the pending
 * ledger (X2) dated before every claim not yet read: a claim is read only
 * once the grace has passed since its rename (claimLedgerLines, oldest
 * claim first), so a claim still within it, holding a line a hook appended
 * after the put-back line, is dated after `now - grace`. A put-back line
 * appended to the live ledger would be claimed after that claim and acted
 * on behind it; dated `now - grace - 1`, it is read at the next tick, ahead
 * of it. Written whole under another name, then renamed, so no claim reads
 * it half written. Where it cannot be written, the lines are appended to
 * the live ledger, as before.
 */
function putBackClaim(dbPath: string, lines: readonly string[], now: number, graceMs: number): boolean {
  if (lines.length === 0) return true
  const text = lines.map((l) => `${l}\n`).join('')
  const tag = `${process.pid}-b${createHash('sha1').update(`${now}:${Math.random()}`).digest('hex').slice(0, 8)}`
  const stamp = Math.floor(now - graceMs - 1)
  for (const path of ledgerPaths(dbPath, HELD_PENDING_FILE)) {
    const temp = `${path}.putback-${tag}`
    try {
      writeFileSync(temp, text, { mode: 0o600, flag: 'wx' })
      renameSync(temp, `${path}.claimed-${stamp}-${tag}`)
      return true
    } catch {
      try { unlinkSync(temp) } catch { /* not there */ }
    }
  }
  // Appended to the live ledger, the lines are claimed after any claim
  // still within its grace: a later line of their session may be acted on
  // ahead of them.
  dbg('held-events', 'put-back claim file not written; lines appended to the live ledger, where their order ahead of later lines may not hold', { lines: lines.length })
  // #1: every line must have a durable place, or the claim it came from is
  // kept (read again next tick, its landed lines skipped by their ids).
  let all = true
  for (const l of lines) if (!appendLedgerLine(dbPath, HELD_PENDING_FILE, l)) all = false
  return all
}

/** How old a put-back temp file must be before it is taken for a crash's
 *  leftover: far past the moment between its write and its rename. */
export const PUTBACK_TEMP_STALE_MS = 60_000

/** Remove put-back temp files (`<pending>.putback-*`) a crash left between
 *  their write and their rename (putBackClaim): no claim reads them, and
 *  their lines are still in the claimed file that was not let go. Only
 *  those older than PUTBACK_TEMP_STALE_MS, so a tick writing one now keeps
 *  it. Returns how many were removed. */
export function sweepStrayPutBacks(dbPath: string, nowMs: number = Date.now()): number {
  let removed = 0
  for (const path of ledgerPaths(dbPath, HELD_PENDING_FILE)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    for (const name of names) {
      if (!name.startsWith(`${basename(path)}.putback-`)) continue
      const f = join(dirname(path), name)
      try {
        if (nowMs - statSync(f).mtimeMs < PUTBACK_TEMP_STALE_MS) continue
        unlinkSync(f)
        removed++
      } catch { /* gone meanwhile */ }
    }
  }
  return removed
}

/** One pending line that would not land: put back with its attempts
 *  counted, or, after HELD_LAND_ATTEMPTS, set aside whole beside the store
 *  with a gap record saying what and why. Returns true when set aside. */
function failPendingLine(db: Prepares, dbPath: string, e: HeldEvent, err: unknown, back: PutBack = appendPutBack(dbPath)): boolean | 'unkept' {
  const error = err instanceof Error ? err.message : String(err)
  const attempts = (e.attempts ?? 0) + 1
  if (attempts < HELD_LAND_ATTEMPTS) {
    // #1: a put-back no place took leaves the line where it was.
    return putBackLine(back, e, { attempts, last_error: error }) ? false : 'unkept'
  }
  // Bounded (setAsideBytes): past SET_ASIDE_MAX_BYTES the event is not
  // kept, and its gap row says so.
  const line = JSON.stringify({ ...e, attempts, last_error: error, set_aside_at: Date.now() / 1000 })
  const room = setAsideBytes(dbPath) + Buffer.byteLength(line) <= SET_ASIDE_MAX_BYTES
  const kept = room && appendLedgerLine(dbPath, HELD_SET_ASIDE_FILE, line)
  // #1: room in the set-aside file but no place to write it: the line stays
  // pending (its claim kept), never dropped for a disk that refused it.
  if (room && !kept) return 'unkept'
  const where = kept
    ? `it is set aside whole beside the store in ${HELD_SET_ASIDE_FILE}`
    : `it was not kept: the set-aside file beside the store already holds ${setAsideBytes(dbPath)} bytes, past its ${SET_ASIDE_MAX_BYTES}-byte ceiling`
  // What stays unsettled: the subagent a failure or a stop would have
  // settled (unsettledLine).
  const settles = e.agentId && (e.kind === STOP_FAILURE_KIND || (e.kind === DOOR_EVENT_KIND && e.door?.hook === 'subagent-stop'))
    ? ` ${unsettledLine(db, e.sessionId, e.agentId, e.agentType ?? null)}` : ''
  if (!recordHookGap(dbPath, {
    hook: e.door?.hook ?? 'held-events', sessionId: e.sessionId, ...(e.agentId ? { agentId: e.agentId } : {}), ...(e.agentType ? { agentType: e.agentType } : {}),
    at: e.receivedAt, error,
    cause: `it was set aside after ${attempts} attempts to ${e.kind === DOOR_EVENT_KIND ? 'replay' : 'land'} it failed (${error})`,
    lost: (e.kind === DOOR_EVENT_KIND
      ? `The ${doorEventName(e)} Claude Code sent waited through the upgrade and was not replayed: `
        + `${e.door?.shape === 'door' ? 'its captured row was kept, but nothing the journal does with the event was done' : 'nothing it carried was journaled and nothing the journal does with it was done'}; `
      : `The ${e.kind === STOP_FAILURE_KIND ? 'failure' : e.kind === SESSION_END_KIND ? 'session end' : e.kind} event Claude Code reported was not held and not acted on; `)
      + `${where}.${settles}`,
  })) return 'unkept'
  return true
}

/**
 * What a set-aside failure or stop leaves of the subagent it names. An
 * Agent-tool subagent reads as live until its session next starts (D547,
 * D609). A workflow's subagent (its registration a workflow's lane, placed
 * or waiting, or the type a workflow's default subagents carry) reads "not
 * yet ended" (the owner's ruling of 2026-11-19) until the workflow's end
 * settles it (D615, D519): its result, the client's list no longer naming
 * it, or its session's end. One whose lane only waits for its run (D669)
 * may be either, and the line says only that it is not settled.
 */
export function unsettledLine(db: Prepares | null, sessionId: string, agentId: string, agentType: string | null): string {
  // Its kind: a workflow's subagent when its type is a workflow's default
  // subagents' or its lane is placed in a workflow's run; not known while
  // its lane only waits for a run (it may be a workflow's or an Agent-tool
  // subagent); else an Agent-tool subagent.
  let kind: 'workflow' | 'waiting' | 'agent-tool' = agentType === WORKFLOW_SUBAGENT_AGENT_TYPE ? 'workflow' : 'agent-tool'
  if (kind === 'agent-tool' && db !== null) {
    try {
      const lane = workflowLaneStateOf(db as unknown as RegistryHandle, sessionId, agentId)
      if (lane !== null) kind = lane.waiting ? 'waiting' : 'workflow'
    } catch { /* no registry: by its type alone */ }
  }
  if (kind === 'workflow') return `The workflow subagent it names (agent ${agentId}) reads as not yet ended until its workflow's end settles it.`
  if (kind === 'waiting') return `The subagent it names (agent ${agentId}) is not settled, and whether it is a workflow's subagent is not yet known.`
  return `The subagent it names (agent ${agentId}) reads as live until its session next starts.`
}

/** The set-aside file's ceiling: a line past it is not kept, its gap row
 *  saying so. Lines land there only after HELD_LAND_ATTEMPTS failures each,
 *  so 8 MiB, the pending ledger's own soft bound, is thousands of them. */
export const SET_ASIDE_MAX_BYTES = 8 * 1024 * 1024

/** The bytes the set-aside file holds, in every place it may be kept. */
export function setAsideBytes(dbPath: string): number {
  let total = 0
  for (const path of ledgerPaths(dbPath, HELD_SET_ASIDE_FILE)) { try { total += statSync(path).size } catch { /* none there */ } }
  return total
}

/** How many events are set aside beside a store (doctor), and where. */
export function setAsideLines(dbPath: string): { lines: number; paths: string[] } {
  let lines = 0
  const paths: string[] = []
  for (const path of ledgerPaths(dbPath, HELD_SET_ASIDE_FILE)) {
    let text = ''
    try { text = readFileSync(path, 'utf8') } catch { continue }
    const n = text.split('\n').filter((l) => l.trim() !== '').length
    if (n > 0) { lines += n; paths.push(path) }
  }
  return { lines, paths }
}

/** A door event's name in a gap's words: the client's event and its tool. */
export function doorEventName(e: Pick<HeldEvent, 'payload'>): string {
  let p: Record<string, unknown> = {}
  try { p = JSON.parse(e.payload) as Record<string, unknown> } catch { /* named generically */ }
  const name = typeof p['hook_event_name'] === 'string' ? p['hook_event_name'] : 'event'
  return typeof p['tool_name'] === 'string' ? `${name} event of its ${p['tool_name']} call` : `${name} event`
}

/** What settlePendingEvents did in one tick. */
export interface PendingSettled { moved: number; replayed: number; setAside: number; putBack: number }

/** The yield between two lines (W3): each line is its own transaction, so
 *  the server's event loop runs between them; a tick of thousands of lines
 *  never holds it for more than one line's replay. */
const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/**
 * The lines in the order they are acted on (W1, W2): grouped into families
 * that must keep their order, each in ledger order (the order the hooks
 * appended them, whatever their clocks said); families interleaved by their
 * next line's recorded moment. A family is every session linked by a /clear
 * (store_config's `session_chain:` links, either way) and every session a
 * subagent's events arrived under (its agent id), so a subagent's stop
 * after a /clear is its start's family. A line an earlier tick put back
 * (`putBack`) comes ahead of every line not put back, each kind in ledger
 * order (X2): it was in the ledger when that tick claimed it, so every line
 * not put back was appended after it, though put back after them. Returns
 * the lines in order, each with its family.
 */
function inFamilyOrder(db: Prepares, claimed: HeldEvent[]): Array<{ e: HeldEvent; family: string }> {
  const events = [...claimed.filter((e) => e.putBack === true), ...claimed.filter((e) => e.putBack !== true)]
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let r = k
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    parent.set(k, r)
    return r
  }
  const union = (a: string, b: string): void => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb) }
  const lookup = (key: string): string | undefined => {
    try { return (db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([key] as never[])) as { value: string } | undefined)?.value } catch { return undefined }
  }
  const chained = new Set<string>()
  for (const e of events) {
    const s = `s:${e.sessionId}`
    find(s)
    if (e.agentId) union(`a:${e.agentId}`, s)
    // A /clear's start still waiting names the session it continues, whose
    // link the store holds only once that start is replayed: one family.
    const pred = e.door?.hook === 'session-start' ? e.door.extra?.['predecessor'] : undefined
    if (typeof pred === 'string' && pred !== '') union(`s:${pred}`, s)
    if (e.sessionId !== '' && !chained.has(e.sessionId)) {
      chained.add(e.sessionId)
      // Argon 10, D904: the conversation behind the session, a fork that
      // took its origin's work included (a branch's events keep their order
      // behind the original's), as the /clear line before forks.
      for (const prev of conversationChainWith(lookup, e.sessionId).slice(1)) union(`s:${prev}`, s)
    }
  }
  // Each line's place: the latest moment of its family so far, so a line
  // never sorts ahead of an earlier line of its family (a clock stepping
  // back cannot reorder a session), and families interleave by moment. A
  // stable sort keeps the ledger's order among equals.
  const latest = new Map<string, number>()
  const placed = events.map((e, i) => {
    const family = e.sessionId === '' ? `u:${i}` : find(`s:${e.sessionId}`)
    const key = Math.max(latest.get(family) ?? -Infinity, e.receivedAt)
    latest.set(family, key)
    return { e, family, key, i }
  })
  placed.sort((a, b) => (a.key - b.key) || (a.i - b.i))
  return placed.map(({ e, family }) => ({ e, family }))
}

/**
 * This build's drain, each tick (hooks/door-replay.ts gives `replay`): the
 * pending ledger's lines in their families' order (inFamilyOrder), each
 * acted on once:
 *  - a held event (a session's end, a failure) is held and acted on in one
 *    transaction (`land`, FlatStore.landHeldEvent), as settlePendingHeldEvents;
 *  - a door event is replayed through its hook's own code in one
 *    transaction with its mark in the table (`replay`), skipped when its
 *    ledger id is already held.
 * Between two lines the event loop runs (W3). A line that throws rolled
 * back whole; it is put back with its attempts counted (HELD_LAND_ATTEMPTS,
 * then set aside whole with a gap record), and every later line of its
 * family is put back untried, in order, so nothing of a session, the
 * sessions it continues or a subagent of it is acted on ahead of an earlier
 * event. The claimed ledger is let go once every line was landed, put back
 * or set aside; a session no line names any more loses its waiting mark,
 * and `onSessionDone` hears of it (the window's one gap per session for
 * events cut to fit).
 */
export async function settlePendingEvents(db: Prepares, dbPath: string, opts: {
  graceMs?: number
  /** The tick's moment, ms (tests); now by default. */
  now?: number
  land: (e: HeldEvent) => boolean | Promise<boolean>
  replay: (e: HeldEvent) => Promise<boolean>
  onSessionsDone?: (sessions: string[]) => void
  /** True once the drain is stopping (a server shutting down): every line
   *  not yet tried is put back untried, its attempts not counted, and a
   *  line whose replay failed after the stop began is put back uncounted
   *  too, the failure being the shutdown's, not the line's (X2). */
  stopping?: () => boolean
}): Promise<PendingSettled> {
  const out: PendingSettled = { moved: 0, replayed: 0, setAside: 0, putBack: 0 }
  if (!hasHeldEvents(db)) return out
  const now = opts.now ?? Date.now()
  const graceMs = opts.graceMs ?? GAP_CLAIM_GRACE_MS
  const { lines, done } = claimLedgerLines(dbPath, HELD_PENDING_FILE, { graceMs, now })
  const ordered = inFamilyOrder(db, lines.map((line) => heldEventOfLine(line)))
  const blocked = new Set<string>()
  // The tick's put-back lines, written together once every line was tried
  // (putBackClaim), before the claimed ledger is let go.
  const putBack: string[] = []
  const back: PutBack = (line) => { putBack.push(line); return true }
  // #1: a line no place took (its set-aside or its gap refused): the claim
  // it came from is kept, read again next tick.
  let unkept = false
  let first = true
  let storeDown = false
  for (const { e, family } of ordered) {
    if (blocked.has(family)) {
      putBackLine(back, e)
      out.putBack++
      continue
    }
    if (!first) await yieldToEventLoop()
    first = false
    // X2: a shutdown met between two lines leaves every line not yet tried
    // as it was: put back untried, no attempt counted against it.
    if (opts.stopping?.() === true || storeDown) {
      putBackLine(back, e)
      out.putBack++
      blocked.add(family)
      continue
    }
    try {
      if (e.kind === DOOR_EVENT_KIND) { if (await opts.replay(e)) out.replayed++ } else await opts.land(e)
      out.moved++
    } catch (err) {
      if (opts.stopping?.() === true || storeWide(err)) {
        // Failed under the shutdown (the store closing behind it), or the
        // store refusing every writer for now (#27: locked, read-only, full):
        // not the line's failure; put back uncounted, and the tick's other
        // lines with it, untried.
        if (storeWide(err)) storeDown = true
        putBackLine(back, e)
        out.putBack++
        blocked.add(family)
      } else {
        const failed = failPendingLine(db, dbPath, e, err, back)
        if (failed === true) out.setAside++
        else { if (failed === 'unkept') unkept = true; out.putBack++; blocked.add(family) }
      }
    }
  }
  // #1: the claimed ledger goes only once every line in it landed or has
  // its durable replacement (put back, or set aside with its gap).
  if (putBackClaim(dbPath, putBack, now, graceMs) && !unkept) done()
  sweepStrayPutBacks(dbPath)
  const freed = clearWaitingMarks(dbPath)
  // Every tick: a session's cut-field gap a ledger did not take is tried again (#30).
  if (opts.onSessionsDone) opts.onSessionsDone(freed.freed)
  return out
}

/** Move the store's pending held events into the table (this build's
 *  drain, each tick): each once, by its ledger id; the claimed ledger is let
 *  go only once every line of it landed, else read again next tick. A line
 *  that does not parse is kept in the table as it was read, under its own
 *  kind `unreadable`, never dropped. `land` holds one event and acts on it
 *  in one transaction (FlatStore.landHeldEvent: a failure event settles the
 *  subagent it names, or leaves the main agent's failed turn its row, D607,
 *  D647); when it throws (a crash, a refused act) its transaction rolled
 *  back, nothing of that event landed, and the error goes up with the
 *  ledger kept, so the next drain lands and acts on it then. A line whose
 *  ledger id is already held is skipped, never acted on twice. Without
 *  `land` an event is only held. Returns how many were moved.
 *
 *  Merge and archive import, by design, copy or restore failure events and
 *  act in neither store (mergeHeldEvents, restoreArchivedHeldRows). That
 *  leaves no subagent live that this store could have settled: an event
 *  is acted on in the store whose hook or drain first held it, the same
 *  store whose registry holds the subagent it names; the registry is not
 *  carried by a merge or an import, so the other store holds no
 *  registration the copy could settle, and a main agent's failed-turn row
 *  is an ordinary row that travels with its session's rows. */
export function settlePendingHeldEvents(db: Prepares, dbPath: string, opts: { graceMs?: number; land?: (e: HeldEvent) => boolean } = {}): number {
  if (!hasHeldEvents(db)) return 0
  const { lines, done } = claimLedgerLines(dbPath, HELD_PENDING_FILE, opts)
  let moved = 0
  let kept = true
  for (const line of lines) {
    const e = heldEventOfLine(line)
    // A door event is replayed only by settlePendingEvents (this build's
    // drain): here it is put back as it was, never held unreplayed.
    if (e.kind === DOOR_EVENT_KIND) { if (!appendLedgerLine(dbPath, HELD_PENDING_FILE, line)) kept = false; continue }
    try {
      if (opts.land) opts.land(e)
      else insertHeldEvent(db, e)
      moved++
    } catch (err) {
      // T2: one line that will not land never holds up the rest. It is put
      // back, its attempts counted, for the next tick; after
      // HELD_LAND_ATTEMPTS it is set aside whole beside the store (its own
      // file, HELD_SET_ASIDE_FILE) and a gap record says what and why, so a
      // reader finds it: never retried forever, never silently dropped.
      // #27: a refusal of every writer (locked, read-only, full) is the
      // store's, not the line's: put back with its attempts as they were.
      if (storeWide(err)) { if (!putBackLine(appendPutBack(dbPath), e)) kept = false } else if (failPendingLine(db, dbPath, e, err) === 'unkept') kept = false
    }
  }
  // #1: let go only once every line has its durable place.
  if (kept) done()
  return moved
}

/** A failure that is the store's for now, not one event's (#27): every
 *  writer meets it (hooks/admission.ts OUTAGE_RE), so it spends no event's
 *  attempts. */
function storeWide(err: unknown): boolean {
  return OUTAGE_RE.test(err instanceof Error ? err.message : String(err))
}

/** How many times the drain tries to land one pending event before setting
 *  it aside (T2). */
export const HELD_LAND_ATTEMPTS = 5
/** Where an event that would not land is set aside, whole, beside the store. */
export const HELD_SET_ASIDE_FILE = 'held-events-set-aside.jsonl'

/** A pending ledger line as the event it holds; a line that does not
 *  parse as one is kept as it was read, kind `unreadable`, identified by a
 *  hash of the whole line (two torn lines are two events). */
export function heldEventOfLine(line: string): HeldEvent {
  try {
    const raw = JSON.parse(line) as HeldEvent
    if (typeof raw.kind !== 'string' || typeof raw.sessionId !== 'string' || typeof raw.payload !== 'string' || typeof raw.receivedAt !== 'number') throw new Error('not a held event')
    return raw
  } catch {
    return { kind: 'unreadable', sessionId: '', payload: JSON.stringify({ line }), receivedAt: Date.now() / 1000, ledgerId: `unreadable-${createHash('sha256').update(line).digest('hex')}` }
  }
}

/** A store's pending ledger lines, live and claimed, read without claiming
 *  them (stores merge reads a source it never writes). */
export function readPendingLines(dbPath: string): string[] {
  const lines: string[] = []
  for (const path of ledgerPaths(dbPath, HELD_PENDING_FILE)) {
    let names: string[] = []
    try { names = readdirSync(dirname(path)) } catch { continue }
    for (const name of names.sort()) {
      if (name !== basename(path) && !name.startsWith(`${basename(path)}.claimed-`)) continue
      try { lines.push(...readFileSync(join(dirname(path), name), 'utf8').split('\n').filter((l) => l.trim() !== '')) } catch { /* gone meanwhile */ }
    }
  }
  return lines
}

/** stores merge: the source's held events into the destination, each once.
 *  `db` is the destination with the source attached as `alias`; a source
 *  row keeps its ledger id, or is identified by the source store and its id
 *  there, so a re-run copies nothing twice. The source's pending ledger is
 *  read (not claimed: the source is left as it was) and each line lands
 *  once by its ledger id. Returns what was copied from each. */
export function mergeHeldEvents(db: Prepares, alias: string, sourceStore: string, sourceDbPath: string): { table: number; pending: number; launches: number } {
  let launches = 0
  if (!hasHeldEvents(db)) return { table: 0, pending: 0, launches }
  let table = 0
  const srcHas = db.prepare(`SELECT 1 FROM ${alias}.sqlite_master WHERE type = 'table' AND name = ?`).get(...([HELD_EVENTS_TABLE] as never[])) !== undefined
  if (srcHas) {
    const r = db.prepare(
      `INSERT INTO ${HELD_EVENTS_TABLE} (kind, session_id, agent_id, agent_type, payload, cut, received_at, ledger_id)
       SELECT kind, session_id, agent_id, agent_type, payload, cut, received_at, COALESCE(ledger_id, 'merge:' || ? || ':' || id)
         FROM ${alias}.${HELD_EVENTS_TABLE} WHERE true ORDER BY id
       ON CONFLICT (ledger_id) WHERE ledger_id IS NOT NULL DO NOTHING`,
    ).run(...([sourceStore] as never[])) as { changes?: number | bigint }
    table = Number(r.changes ?? 0)
  }
  let pending = 0
  launches = 0
  const srcLaunches = db.prepare(`SELECT 1 FROM ${alias}.sqlite_master WHERE type = 'table' AND name = 'workflow_launches'`).get(...([] as never[])) !== undefined
  const dstLaunches = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get(...([] as never[])) !== undefined
  if (srcLaunches && dstLaunches) {
    const cols = 'task_id, run, session_id, launched_at, launch_tool_use_id, ended_at, client_status, unlisted_at, unlisted_by'
    const r = db.prepare(`INSERT INTO workflow_launches (${cols}) SELECT ${cols} FROM ${alias}.workflow_launches WHERE true ON CONFLICT (task_id) DO NOTHING`)
      .run(...([] as never[])) as { changes?: number | bigint }
    launches = Number(r.changes ?? 0)
  }
  for (const line of readPendingLines(sourceDbPath)) {
    const e = heldEventOfLine(line)
    // A door event is replayed only by its own store's drain: a merge
    // refuses a source that still has one waiting (store-merge.ts).
    if (e.kind === DOOR_EVENT_KIND) continue
    if (insertHeldEvent(db, e)) pending++
  }
  return { table, pending, launches }
}

/** The namespace whose gauge counts the held events no tree's session
 *  holds (UNPLACED_HELD_SQL): the store's default one. */
export const UNPLACED_HELD_NAMESPACE = 'project'

/** SQL true for a held event (alias `h`) whose session is no row's
 *  session in any tree: a session opened and quit with no prompt, an
 *  `unreadable` line (session ''), a worker child's client session (its
 *  rows sit in the worker's lane). */
const UNPLACED_HELD_SQL = 'NOT EXISTS (SELECT 1 FROM nodes n WHERE n.tree_id IN (SELECT tree_id FROM trees) AND n.session_key = h.session_id)'

/** The bytes a tree's held events take: those of the sessions the tree
 *  holds rows of, so a store of several namespaces counts each once per
 *  tree its session writes to; and, for the default namespace's tree
 *  (`countsUnplaced`), every held event whose session is no row's session
 *  in any tree. Counted in the byte budget beside the tree's own rows
 *  (FlatStore's status, vitals and demotion read one gauge). 0 on a store
 *  below 038. */
export function heldBytesOfTree(db: Prepares, treeId: string | number, countsUnplaced = false): number {
  if (!hasHeldEvents(db)) return 0
  const r = db.prepare(
    `SELECT COALESCE(SUM(LENGTH(CAST(h.payload AS BLOB)) + COALESCE(LENGTH(CAST(h.cut AS BLOB)), 0)), 0) AS bytes FROM ${HELD_EVENTS_TABLE} h
      WHERE EXISTS (SELECT 1 FROM nodes n WHERE n.tree_id = ? AND n.session_key = h.session_id)${countsUnplaced ? ` OR ${UNPLACED_HELD_SQL}` : ''}`,
  ).get(...([treeId] as never[])) as { bytes: number } | undefined
  return Number(r?.bytes ?? 0)
}

/** An unlisted mark is taken for the launch's end only once it is this
 *  old: a later list of the client's background tasks naming the task
 *  again clears a wrong mark (workflow-runs.ts noteListedTasks), and a
 *  session that is still working sends such a list at each of its turn
 *  ends and its subagents' stops, so a mark a day old that no list has
 *  cleared belongs to a session that has gone quiet. A day is also how
 *  long staging keeps the events that set it. */
export const UNLISTED_SETTLED_AFTER_SECS = 86_400

/** How the valve tells a launch it may take: the moment it sweeps at and
 *  whether a lane of a run is live in the registry (subagent-endings.ts,
 *  `lanesOfRun`'s reading, never `stopped_at` alone). */
export interface LaunchGate {
  now: number; runLive: (run: string) => boolean
  /** Whether a lane whose run is not yet known names the run among those it
   *  may belong to (workflow-runs.ts waitingLanesOf, R7 of unit 2b's
   *  review): such a run's launches are kept, ended or not, since the
   *  lane's later stop or the run's file places it only by a launch the
   *  store still holds. Bounded: a launch is a few hundred bytes, and a lane
   *  stops waiting once placed or ruled out. */
  runAwaited?: (run: string) => boolean
}

/** A launch the valve may take (W1): one whose result arrived; or one the
 *  client stopped listing, the mark at least UNLISTED_SETTLED_AFTER_SECS
 *  old, with no lane of its run live. Any other stays. */
const LAUNCH_TAKEABLE_SQL = '(w.ended_at IS NOT NULL OR (w.unlisted_at IS NOT NULL AND w.unlisted_at <= ?))'
const takeable = (rows: Array<Record<string, unknown>>, gate: LaunchGate): Array<Record<string, unknown>> =>
  rows.filter((r) => gate.runAwaited?.(String(r['run'])) !== true && (r['ended_at'] != null || !gate.runLive(String(r['run']))))

const hasLaunchTable = (db: Prepares): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get(...([] as never[])) !== undefined

/** The sessions a store's rows place (W3): read once per sweep, `session_key`
 *  through its index and every `_client_session_id` in one scan. */
function placedSessions(db: Prepares, candidates: readonly string[]): Set<string> {
  const placed = new Set<string>()
  const byKey = db.prepare('SELECT 1 FROM nodes n WHERE n.tree_id IN (SELECT tree_id FROM trees) AND n.session_key = ? LIMIT 1')
  for (const c of new Set(candidates)) if (byKey.get(...([c] as never[])) !== undefined) placed.add(c)
  const unplaced = candidates.filter((c) => !placed.has(c))
  if (unplaced.length === 0) return placed
  for (const r of db.prepare("SELECT DISTINCT json_extract(metadata_json, '$._client_session_id') AS s FROM nodes WHERE json_extract(metadata_json, '$._client_session_id') IS NOT NULL")
    .all(...([] as never[])) as Array<{ s: string }>) placed.add(String(r.s))
  return placed
}

/**
 * The held events and the ended workflow launches no session of the store
 * will take with it (T1, W1, W2): their session is no row's session in any
 * tree nor any row's `_client_session_id`, and they are older than
 * `before` (FlatStore's sweep says how it is read). A launch is taken only
 * as LaunchGate allows: a run can outlive its launching session across a
 * /clear, and the registry, whose rows the valve never deletes, still
 * places its lanes.
 */
export function strandedHeldRows(db: Prepares, before: number, gate: LaunchGate): { held: Array<Record<string, unknown>>; launches: Array<Record<string, unknown>> } {
  const heldCands = hasHeldEvents(db)
    ? (db.prepare(`SELECT * FROM ${HELD_EVENTS_TABLE} h WHERE h.received_at < ? ORDER BY h.id`).all(...([before] as never[])) as Array<Record<string, unknown>>)
    : []
  const launchCands = hasLaunchTable(db)
    ? (db.prepare(`SELECT * FROM workflow_launches w WHERE w.launched_at < ? AND ${LAUNCH_TAKEABLE_SQL} ORDER BY w.launched_at`)
      .all(...([before, gate.now - UNLISTED_SETTLED_AFTER_SECS] as never[])) as Array<Record<string, unknown>>)
    : []
  if (heldCands.length + launchCands.length === 0) return { held: [], launches: [] }
  const placed = placedSessions(db, [...heldCands, ...launchCands].map((r) => String(r['session_id'])))
  return {
    held: heldCands.filter((r) => !placed.has(String(r['session_id']))),
    launches: takeable(launchCands.filter((r) => !placed.has(String(r['session_id']))), gate),
  }
}

/** A session's ended workflow launches, for the valve's archive: those of
 *  the client sessions given that LaunchGate lets the valve take. */
export function endedLaunchesOfSessions(db: Prepares, sessionIds: string[], gate: LaunchGate): Array<Record<string, unknown>> {
  if (sessionIds.length === 0 || !hasLaunchTable(db)) return []
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < sessionIds.length; i += 900) {
    const chunk = sessionIds.slice(i, i + 900)
    const stmt = db.prepare(`SELECT * FROM workflow_launches w WHERE w.session_id IN (${chunk.map(() => '?').join(',')}) AND ${LAUNCH_TAKEABLE_SQL} ORDER BY w.launched_at`)
    out.push(...(stmt.all(...([...chunk, gate.now - UNLISTED_SETTLED_AFTER_SECS] as never[])) as Array<Record<string, unknown>>))
  }
  return takeable(out, gate)
}

/** The identity a held event read back from an archive lands under: its
 *  ledger id, else a hash of what it is, so the same archive imported
 *  twice restores it once. */
export function archivedHeldLedgerId(row: Record<string, unknown>): string {
  if (typeof row['ledger_id'] === 'string' && row['ledger_id'] !== '') return row['ledger_id']
  return `archived-${createHash('sha256').update(JSON.stringify([row['kind'], row['session_id'], row['agent_id'], row['agent_type'], row['payload'], row['cut'], row['received_at']])).digest('hex')}`
}

/** Restore an archive's held events and workflow launches (a plain
 *  import, the archive restore): each once, by its ledger id or its task
 *  id; one already held is counted as present. */
export function restoreArchivedHeldRows(db: Prepares, held: unknown, launches: unknown): { held: number; launches: number; present: number; unplaced: number } {
  let restored = 0
  let launched = 0
  let present = 0
  let unplaced = 0
  // W5: only a row whose session this store's rows place is restored; one
  // the store places nowhere (a held-unplaced archive's) would be archived
  // again by the next sweep, so it is counted and left in the file.
  const sessionsOf = (rows: unknown): string[] => (Array.isArray(rows) ? rows : [])
    .flatMap((r) => (r !== null && typeof r === 'object' && typeof (r as Record<string, unknown>)['session_id'] === 'string' ? [String((r as Record<string, unknown>)['session_id'])] : []))
  const placed = placedSessions(db, [...sessionsOf(held), ...sessionsOf(launches)])
  if (Array.isArray(held) && hasHeldEvents(db)) {
    for (const raw of held) {
      if (raw === null || typeof raw !== 'object') continue
      const r = raw as Record<string, unknown>
      if (typeof r['kind'] !== 'string' || typeof r['session_id'] !== 'string' || typeof r['payload'] !== 'string' || typeof r['received_at'] !== 'number') continue
      if (!placed.has(r['session_id'])) { unplaced++; continue }
      const ledgerId = archivedHeldLedgerId(r)
      if (db.prepare(`SELECT 1 FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ?`).get(...([ledgerId] as never[])) !== undefined) { present++; continue }
      insertHeldEvent(db, {
        kind: r['kind'], sessionId: r['session_id'], agentId: (r['agent_id'] as string | null) ?? null, agentType: (r['agent_type'] as string | null) ?? null,
        payload: r['payload'], cut: (r['cut'] as string | null) ?? null, receivedAt: r['received_at'], ledgerId,
      })
      restored++
    }
  }
  const hasLaunches = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get(...([] as never[])) !== undefined
  if (Array.isArray(launches) && hasLaunches) {
    const cols = ['task_id', 'run', 'session_id', 'launched_at', 'launch_tool_use_id', 'ended_at', 'client_status', 'unlisted_at', 'unlisted_by']
    for (const raw of launches) {
      if (raw === null || typeof raw !== 'object') continue
      const r = raw as Record<string, unknown>
      if (typeof r['task_id'] !== 'string' || typeof r['run'] !== 'string' || typeof r['session_id'] !== 'string' || typeof r['launched_at'] !== 'number') continue
      if (!placed.has(r['session_id'])) { unplaced++; continue }
      const res = db.prepare(`INSERT INTO workflow_launches (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (task_id) DO NOTHING`)
        .run(...(cols.map((c) => r[c] ?? null) as never[])) as { changes?: number | bigint }
      if (Number(res.changes ?? 0) > 0) launched++
      else present++
    }
  }
  return { held: restored, launches: launched, present, unplaced }
}

/** The held events of a set of client sessions, whole, for the retention
 *  valve's archive (a session's held events leave with the session). */
export function heldEventsOfSessions(db: Prepares, sessionIds: string[]): Array<Record<string, unknown>> {
  if (sessionIds.length === 0 || !hasHeldEvents(db)) return []
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < sessionIds.length; i += 900) {
    const chunk = sessionIds.slice(i, i + 900)
    const stmt = db.prepare(`SELECT * FROM ${HELD_EVENTS_TABLE} WHERE session_id IN (${chunk.map(() => '?').join(',')}) ORDER BY id`)
    out.push(...(stmt.all(...(chunk as never[])) as Array<Record<string, unknown>>))
  }
  return out
}

/** The store_config key the drain counts what the upgrade's window left
 *  under, read once by the first session start after it (session-start.ts). */
export const DOOR_REPLAY_REPORT_KEY = 'door_replay_report'

/** What the window's events came to since the developer was last told:
 *  replayed in order; the gap records those replays made (what a replay
 *  could no longer do); set aside after repeated failures; not kept at all
 *  past the ledger's ceiling. */
export interface DoorReplayReport {
  replayed: number; gaps: number; setAside: number; notKept: number
  /** When the first of them was counted (unix seconds). */
  since?: number
  /** Read when the report is taken: how many sessions the replayed events
   *  were of, and whether the session told is one of them. */
  sessions?: number
  ownAmong?: boolean
}

const COUNTS = ['replayed', 'gaps', 'setAside', 'notKept'] as const

/** Add to the report, in the caller's transaction or alone: one statement,
 *  so an increment never overwrites another connection's (#67). */
export function addToReplayReport(db: Prepares, add: Partial<Pick<DoorReplayReport, (typeof COUNTS)[number]>>): void {
  const n = COUNTS.map((k) => add[k] ?? 0)
  const since = Date.now() / 1000 - 1
  const bump = COUNTS.map((k) => `'$.${k}', COALESCE(json_extract(value, '$.${k}'), 0) + ?`).join(', ')
  db.prepare(
    `INSERT INTO store_config (key, value) VALUES (?, json_object(${COUNTS.map((k) => `'${k}', ?`).join(', ')}, 'since', ?))
     ON CONFLICT (key) DO UPDATE SET value = CASE WHEN json_valid(value)
       THEN json_set(value, ${bump}, '$.since', COALESCE(json_extract(value, '$.since'), ?))
       ELSE excluded.value END`,
  ).run(...([DOOR_REPLAY_REPORT_KEY, ...n, since, ...n, since] as never[]))
}

/** The report, taken (read and cleared in one statement, so it is told
 *  once and no increment between a read and a delete is lost, #67), with
 *  the sessions its replayed events were of; null when the window left
 *  nothing to tell. `sessionId`: the session being told. */
export function takeReplayReport(db: Prepares, sessionId?: string): DoorReplayReport | null {
  const row = db.prepare('DELETE FROM store_config WHERE key = ? RETURNING value').get(...([DOOR_REPLAY_REPORT_KEY] as never[])) as { value: string } | undefined
  if (!row) return null
  try {
    const r: DoorReplayReport = { replayed: 0, gaps: 0, setAside: 0, notKept: 0, ...(JSON.parse(row.value) as Partial<DoorReplayReport>) }
    if (r.replayed + r.gaps + r.setAside + r.notKept === 0) return null
    if (r.since !== undefined) {
      const of = db.prepare(`SELECT DISTINCT session_id AS s FROM ${HELD_EVENTS_TABLE} WHERE kind = ? AND json_extract(cut, '$.replayed_at') >= ?`)
        .all(...([DOOR_EVENT_KIND, r.since] as never[])) as Array<{ s: string }>
      r.sessions = of.length
      r.ownAmong = sessionId !== undefined && of.some((x) => x.s === sessionId)
    }
    return r
  } catch { return null }
}

/** The one line the developer is told about the upgrade's window: how many
 *  events were replayed and whose; what could not be only when anything
 *  could not be. */
export function doorReplayLine(r: DoorReplayReport): string {
  const notDone = r.setAside + r.notKept
  const lost = r.gaps + notDone
  const whose = r.sessions !== undefined && r.sessions > 0
    ? ` of ${r.sessions} session${r.sessions === 1 ? '' : 's'}${r.ownAmong ? (r.sessions === 1 ? ', this one,' : ', this one among them,') : ''}`
    : ''
  return `treecontext: ${r.replayed} event${r.replayed === 1 ? '' : 's'}${whose} that waited for this version's upgrade ${r.replayed === 1 ? 'was' : 'were'} replayed in order.`
    + (notDone > 0 ? ` ${notDone} could not be${r.setAside > 0 ? `, ${r.setAside} set aside after repeated failures` : ''}${r.notKept > 0 ? `, ${r.notKept} not kept past the waiting ledger's ceiling` : ''}.` : '')
    + (lost > 0 ? ` ${lost} capture-gap row${lost === 1 ? '' : 's'} say${lost === 1 ? 's' : ''} what was lost.` : '')
}
