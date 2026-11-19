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
import { appendLedgerLine, claimLedgerLines, ledgerPaths, recordHookGap } from '../hooks/gap-ledger.js'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { heldEventContent } from './json-cut.js'
import { basename, dirname, join } from 'node:path'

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
  /** A door event's own facts (DOOR_EVENT_KIND): what the replay needs that
   *  the payload does not say. */
  door?: DoorFacts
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
}

/** True when the store has the table (schema 038 or later). */
export function hasHeldEvents(db: Prepares): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(HELD_EVENTS_TABLE as never) !== undefined
}

/** How close two receipts of one event's identity must be for the second
 *  to be the same event delivered again (a hook run twice for it), not a
 *  second event: past the client's own hook timeout (60 s by default), so a
 *  run killed at its timeout and run again is still within it. */
export const SAME_EVENT_WINDOW_SECS = 120

/** The prefix of a ledger id derived from the event itself. */
const DERIVED_ID = 'ev:'

/** The client events whose payload says nothing that tells two of them
 *  apart when they are two (recorded, 2.1.327 and 2.1.328: a resumed
 *  subagent's SubagentStart is byte for byte its first one; a session
 *  started again by a resume sends the start it sent before): these keep a
 *  ledger id of their receipt's own, never one derived from the payload. */
const NOT_DERIVED_EVENTS: ReadonlySet<string> = new Set(['SubagentStart', 'SessionStart'])

/** An event's ledger id (T2), made where the event is first held: derived
 *  from the event itself (its kind and its whole payload, which holds the
 *  session, the agent, and the client's own ids where it carries them: a
 *  call's `tool_use_id`, an agent's `agent_id`, a prompt's text), so the same
 *  event delivered twice, by a hook run twice for it or by one that waited
 *  and one that landed, is held and acted on once (insertHeldEvent: within
 *  SAME_EVENT_WINDOW_SECS); a receipt's own for the events whose payloads
 *  repeat (NOT_DERIVED_EVENTS). */
export function eventLedgerId(kind: string, input: Record<string, unknown>, receivedAt: number): string {
  if (NOT_DERIVED_EVENTS.has(String(input['hook_event_name']))) return newHeldLedgerId(receivedAt)
  const { cwd: _cwd, ...rest } = input
  return `${DERIVED_ID}${createHash('sha256').update(`${kind}\n${JSON.stringify(rest)}`).digest('hex').slice(0, 32)}`
}

/** The ledger id an event with a derived id lands under, or null when it
 *  is the same event as one already held (a receipt of its identity within
 *  SAME_EVENT_WINDOW_SECS, or this very line landed before): the derived id
 *  itself, else the first `<id>#<n>` free, for the same identity received
 *  again long after (two events whose payloads happen to match). */
export function landingLedgerId(db: Prepares, ledgerId: string, receivedAt: number): string | null {
  if (!ledgerId.startsWith(DERIVED_ID)) return ledgerId
  const base = ledgerId.replace(/#\d+$/, '')
  // `<id>` and every `<id>#<n>`, by the ledger id's index: '#' sorts just
  // below '$'.
  const held = db.prepare(`SELECT ledger_id, received_at FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ? OR (ledger_id >= ? AND ledger_id < ?)`)
    .all(...([base, `${base}#`, `${base}$`] as never[])) as Array<{ ledger_id: string; received_at: number }>
  if (held.some((h) => Math.abs(Number(h.received_at) - receivedAt) <= SAME_EVENT_WINDOW_SECS)) return null
  const taken = new Set(held.map((h) => h.ledger_id))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}#${n}`)) return `${base}#${n}`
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
  return { payload: c.payload, cut: JSON.stringify({ ...(c.cut !== null ? JSON.parse(c.cut) as Record<string, number> : {}), pending_over: soft }) }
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
export function clearWaitingMarks(dbPath: string): number {
  const marked: Array<{ path: string; session: string }> = []
  for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) {
    let names: string[] = []
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      try { marked.push({ path: join(dir, name), session: readFileSync(join(dir, name), 'utf8') }) } catch { /* gone meanwhile */ }
    }
  }
  if (marked.length === 0) {
    for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) { try { rmdirSync(dir) } catch { /* absent, or a mark landed meanwhile */ } }
    return 0
  }
  const named = (): Set<string> => new Set(readPendingLines(dbPath).map((l) => heldEventOfLine(l).sessionId))
  const before = named()
  const freed = marked.filter((m) => !before.has(m.session))
  for (const m of freed) { try { unlinkSync(m.path) } catch { /* read again next tick */ } }
  let remaining = marked.length - freed.length
  if (freed.length > 0) {
    const after = named()
    for (const m of freed) if (after.has(m.session)) { markSessionWaiting(dbPath, m.session); remaining++ }
  }
  // An empty directory goes too, so a hook's cheap check finds nothing.
  if (remaining === 0) for (const dir of ledgerPaths(dbPath, WAITING_SESSIONS_DIR)) { try { rmdirSync(dir) } catch { /* absent, or a mark landed meanwhile */ } }
  return remaining
}

/** One pending line that would not land: put back with its attempts
 *  counted, or, after HELD_LAND_ATTEMPTS, set aside whole beside the store
 *  with a gap record saying what and why. Returns true when set aside. */
function failPendingLine(dbPath: string, e: HeldEvent, err: unknown): boolean {
  const error = err instanceof Error ? err.message : String(err)
  const attempts = (e.attempts ?? 0) + 1
  if (attempts < HELD_LAND_ATTEMPTS) {
    appendLedgerLine(dbPath, HELD_PENDING_FILE, JSON.stringify({ ...e, attempts, last_error: error }))
    return false
  }
  // Bounded (setAsideBytes): past SET_ASIDE_MAX_BYTES the event is not
  // kept, and its gap row says so.
  const line = JSON.stringify({ ...e, attempts, last_error: error, set_aside_at: Date.now() / 1000 })
  const kept = setAsideBytes(dbPath) + Buffer.byteLength(line) <= SET_ASIDE_MAX_BYTES && appendLedgerLine(dbPath, HELD_SET_ASIDE_FILE, line)
  const where = kept
    ? `it is set aside whole beside the store in ${HELD_SET_ASIDE_FILE}`
    : `it was not kept: the set-aside file beside the store already holds ${setAsideBytes(dbPath)} bytes, past its ${SET_ASIDE_MAX_BYTES}-byte ceiling`
  // What stays unsettled: the subagent a failure or a stop would have
  // settled reads as live until its session next starts.
  const settles = e.agentId && (e.kind === STOP_FAILURE_KIND || (e.kind === DOOR_EVENT_KIND && e.door?.hook === 'subagent-stop'))
    ? ` The subagent it names (agent ${e.agentId}) reads as live until its session next starts.` : ''
  recordHookGap(dbPath, {
    hook: e.door?.hook ?? 'held-events', sessionId: e.sessionId, ...(e.agentId ? { agentId: e.agentId } : {}), ...(e.agentType ? { agentType: e.agentType } : {}),
    at: e.receivedAt, error,
    cause: `it was set aside after ${attempts} attempts to ${e.kind === DOOR_EVENT_KIND ? 'replay' : 'land'} it failed (${error})`,
    lost: (e.kind === DOOR_EVENT_KIND
      ? `The ${doorEventName(e)} Claude Code sent waited through the upgrade and was not replayed: `
        + `${e.door?.shape === 'door' ? 'its captured row was kept, but nothing the journal does with the event was done' : 'nothing it carried was journaled and nothing the journal does with it was done'}; `
      : `The ${e.kind === STOP_FAILURE_KIND ? 'failure' : e.kind === SESSION_END_KIND ? 'session end' : e.kind} event Claude Code reported was not held and not acted on; `)
      + `${where}.${settles}`,
  })
  return true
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

/**
 * This build's drain, each tick (hooks/door-replay.ts gives `replay`): the
 * pending ledger's lines in the order their hooks received them (by the
 * recorded moment; lines of one moment in the ledger's order), each acted
 * on once:
 *  - a held event (a session's end, a failure) is held and acted on in one
 *    transaction (`land`, FlatStore.landHeldEvent), as settlePendingHeldEvents;
 *  - a door event is replayed through its hook's own code in one
 *    transaction with its mark in the table (`replay`), skipped when its
 *    ledger id is already held.
 * A line that throws rolled back whole; it is put back with its attempts
 * counted (HELD_LAND_ATTEMPTS, then set aside whole with a gap record), and
 * every later line of its session is put back untried, so nothing of a
 * session is acted on ahead of an earlier event of it. The claimed ledger is
 * let go once every line was landed, put back or set aside; a session no
 * line names any more loses its waiting mark.
 */
export async function settlePendingEvents(db: Prepares, dbPath: string, opts: {
  graceMs?: number
  land: (e: HeldEvent) => boolean
  replay: (e: HeldEvent) => Promise<boolean>
}): Promise<PendingSettled> {
  const out: PendingSettled = { moved: 0, replayed: 0, setAside: 0, putBack: 0 }
  if (!hasHeldEvents(db)) return out
  const { lines, done } = claimLedgerLines(dbPath, HELD_PENDING_FILE, opts)
  const events = lines.map((line, i) => ({ e: heldEventOfLine(line), i }))
    .sort((a, b) => (a.e.receivedAt - b.e.receivedAt) || (a.i - b.i)).map((x) => x.e)
  const blocked = new Set<string>()
  for (const e of events) {
    if (blocked.has(e.sessionId) && e.sessionId !== '') {
      appendLedgerLine(dbPath, HELD_PENDING_FILE, JSON.stringify(e))
      out.putBack++
      continue
    }
    try {
      if (e.kind === DOOR_EVENT_KIND) { if (await opts.replay(e)) out.replayed++ } else opts.land(e)
      out.moved++
    } catch (err) {
      if (failPendingLine(dbPath, e, err)) out.setAside++
      else { out.putBack++; blocked.add(e.sessionId) }
    }
  }
  done()
  clearWaitingMarks(dbPath)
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
  for (const line of lines) {
    const e = heldEventOfLine(line)
    // A door event is replayed only by settlePendingEvents (this build's
    // drain): here it is put back as it was, never held unreplayed.
    if (e.kind === DOOR_EVENT_KIND) { appendLedgerLine(dbPath, HELD_PENDING_FILE, line); continue }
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
      failPendingLine(dbPath, e, err)
    }
  }
  done()
  return moved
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
export interface DoorReplayReport { replayed: number; gaps: number; setAside: number; notKept: number }

/** Add to the report, in the caller's transaction or alone. */
export function addToReplayReport(db: Prepares, add: Partial<DoorReplayReport>): void {
  const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([DOOR_REPLAY_REPORT_KEY] as never[])) as { value: string } | undefined
  let r: DoorReplayReport = { replayed: 0, gaps: 0, setAside: 0, notKept: 0 }
  try { if (row) r = { ...r, ...(JSON.parse(row.value) as Partial<DoorReplayReport>) } } catch { /* counted afresh */ }
  for (const [k, v] of Object.entries(add) as Array<[keyof DoorReplayReport, number]>) r[k] += v
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(...([DOOR_REPLAY_REPORT_KEY, JSON.stringify(r)] as never[]))
}

/** The report, taken (read and cleared) so it is told once; null when the
 *  window left nothing to tell. */
export function takeReplayReport(db: Prepares): DoorReplayReport | null {
  const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([DOOR_REPLAY_REPORT_KEY] as never[])) as { value: string } | undefined
  if (!row) return null
  db.prepare('DELETE FROM store_config WHERE key = ?').run(...([DOOR_REPLAY_REPORT_KEY] as never[]))
  try {
    const r = { replayed: 0, gaps: 0, setAside: 0, notKept: 0, ...(JSON.parse(row.value) as Partial<DoorReplayReport>) }
    return r.replayed + r.gaps + r.setAside + r.notKept > 0 ? r : null
  } catch { return null }
}

/** The one line the developer is told about the upgrade's window. */
export function doorReplayLine(r: DoorReplayReport): string {
  const notDone = r.setAside + r.notKept
  return `treecontext: ${r.replayed} event${r.replayed === 1 ? '' : 's'} that arrived while the store waited for this version's upgrade ${r.replayed === 1 ? 'was' : 'were'} replayed in the order they arrived; `
    + `${notDone} could not be (${r.setAside} set aside after repeated failures, ${r.notKept} not kept past the waiting ledger's ceiling), `
    + `and ${r.gaps + notDone} capture-gap row${r.gaps + notDone === 1 ? '' : 's'} in the journal say${r.gaps + notDone === 1 ? 's' : ''} what was lost and why.`
}
