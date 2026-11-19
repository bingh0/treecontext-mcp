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
import { appendLedgerLine, claimLedgerLines, ledgerPaths } from '../hooks/gap-ledger.js'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export const SESSION_END_KIND = 'session-end'
export const STOP_FAILURE_KIND = 'stop-failure'
export const HELD_EVENT_KINDS: readonly string[] = [SESSION_END_KIND, STOP_FAILURE_KIND]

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
  /** Set on an event moved from the pending ledger: its id there. */
  ledgerId?: string | null
}

/** True when the store has the table (schema 038 or later). */
export function hasHeldEvents(db: Prepares): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(HELD_EVENTS_TABLE as never) !== undefined
}

/** Hold one event. One autocommit INSERT. Returns whether it was inserted
 *  (a ledger id seen before is not). */
export function insertHeldEvent(db: Prepares, e: HeldEvent): boolean {
  const r = db.prepare(
    // Only a ledger id seen before is skipped (a pending event moved twice);
    // OR IGNORE would also swallow a NOT NULL refusal.
    `INSERT INTO ${HELD_EVENTS_TABLE} (kind, session_id, agent_id, agent_type, payload, cut, received_at, ledger_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (ledger_id) WHERE ledger_id IS NOT NULL DO NOTHING`,
  ).run(...([e.kind, e.sessionId, e.agentId ?? null, e.agentType ?? null, e.payload, e.cut ?? null, e.receivedAt, e.ledgerId ?? null] as never[])) as { changes?: number | bigint }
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

/** Keep an event pending beside the store, within the bounds above.
 *  `kept` says how: whole, cut, or not at all (the caller's gap). */
export function pendHeldEvent(dbPath: string, e: HeldEvent, bounds: { soft?: number; hard?: number } = {}): 'whole' | 'cut' | 'not-kept' {
  const soft = bounds.soft ?? PENDING_SOFT_BYTES
  const hard = bounds.hard ?? PENDING_HARD_BYTES
  const ledgerId = `${Math.round(e.receivedAt * 1000).toString(36)}-${process.pid.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const now = pendingBytes(dbPath)
  const whole = JSON.stringify({ ...e, ledgerId })
  if (now + Buffer.byteLength(whole) <= soft) return appendLedgerLine(dbPath, HELD_PENDING_FILE, whole) ? 'whole' : 'not-kept'
  if (now >= hard) return 'not-kept'
  const cut = JSON.stringify({ ...e, payload: pendingCutPayload(e.payload), cut: JSON.stringify({ '*': e.payload.length, pending_over: soft }), ledgerId })
  return appendLedgerLine(dbPath, HELD_PENDING_FILE, cut) ? 'cut' : 'not-kept'
}

/** Move the store's pending held events into the table (this build's
 *  drain, each tick): each once, by its ledger id; the claimed ledger is let
 *  go only once all of it landed, else read again next tick. A line that
 *  does not parse is kept in the table as it was read, under its own kind
 *  `unreadable`, never dropped. `act` is called for each event this call
 *  inserted (never one already held): the drain acts on a failure event it
 *  moved in as its hook would have (D607, D647), once, since a ledger id
 *  lands once. Returns how many were moved. */
export function settlePendingHeldEvents(db: Prepares, dbPath: string, opts: { graceMs?: number; act?: (e: HeldEvent) => void } = {}): number {
  if (!hasHeldEvents(db)) return 0
  const { lines, done } = claimLedgerLines(dbPath, HELD_PENDING_FILE, opts)
  for (const line of lines) {
    const e = heldEventOfLine(line)
    if (insertHeldEvent(db, e) && opts.act) opts.act(e)
  }
  done()
  return lines.length
}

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
    const r = db.prepare(`SELECT 1 FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ?`).get(...([heldEventOfLine(line).ledgerId ?? ''] as never[]))
    if (r !== undefined) continue
    insertHeldEvent(db, heldEventOfLine(line))
    pending++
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
const UNPLACED_HELD_SQL = 'NOT EXISTS (SELECT 1 FROM nodes n WHERE n.session_key = h.session_id)'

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

/**
 * The held events and the ended workflow launches no session of the store
 * will take with it (T1, W1): their session is no row's session in any
 * tree nor any row's `_client_session_id`, and they are older than
 * `before`, the latest activity of the oldest session the store still
 * keeps. The valve archives and deletes them (FlatStore's sweep, in the
 * default namespace's tree). A launch still joinable (no result, never
 * dropped from the client's list of background tasks) is never one: a run
 * can outlive its launching session across a /clear, and the registry,
 * whose rows the valve never deletes, still places its lanes.
 */
export function strandedHeldRows(db: Prepares, before: number): { held: Array<Record<string, unknown>>; launches: Array<Record<string, unknown>> } {
  const placedBy = (col: string): string => `NOT EXISTS (SELECT 1 FROM nodes n WHERE n.session_key = ${col})
      AND NOT EXISTS (SELECT 1 FROM nodes n WHERE json_extract(n.metadata_json, '$._client_session_id') = ${col})`
  const held = hasHeldEvents(db)
    ? (db.prepare(`SELECT * FROM ${HELD_EVENTS_TABLE} h WHERE h.received_at < ? AND ${placedBy('h.session_id')} ORDER BY h.id`)
      .all(...([before] as never[])) as Array<Record<string, unknown>>)
    : []
  const hasLaunches = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get(...([] as never[])) !== undefined
  const launches = hasLaunches
    ? (db.prepare(`SELECT * FROM workflow_launches w WHERE w.launched_at < ? AND (w.ended_at IS NOT NULL OR w.unlisted_at IS NOT NULL) AND ${placedBy('w.session_id')} ORDER BY w.launched_at`)
      .all(...([before] as never[])) as Array<Record<string, unknown>>)
    : []
  return { held, launches }
}

/** A session's ended workflow launches, for the valve's archive: those of
 *  the client sessions given whose launch had its result or was dropped
 *  from the client's list. A launch still joinable stays (strandedHeldRows). */
export function endedLaunchesOfSessions(db: Prepares, sessionIds: string[]): Array<Record<string, unknown>> {
  if (sessionIds.length === 0) return []
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get(...([] as never[])) === undefined) return []
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < sessionIds.length; i += 900) {
    const chunk = sessionIds.slice(i, i + 900)
    const stmt = db.prepare(`SELECT * FROM workflow_launches WHERE session_id IN (${chunk.map(() => '?').join(',')}) AND (ended_at IS NOT NULL OR unlisted_at IS NOT NULL) ORDER BY launched_at`)
    out.push(...(stmt.all(...(chunk as never[])) as Array<Record<string, unknown>>))
  }
  return out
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
export function restoreArchivedHeldRows(db: Prepares, held: unknown, launches: unknown): { held: number; launches: number; present: number } {
  let restored = 0
  let launched = 0
  let present = 0
  if (Array.isArray(held) && hasHeldEvents(db)) {
    for (const raw of held) {
      if (raw === null || typeof raw !== 'object') continue
      const r = raw as Record<string, unknown>
      if (typeof r['kind'] !== 'string' || typeof r['session_id'] !== 'string' || typeof r['payload'] !== 'string' || typeof r['received_at'] !== 'number') continue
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
      const res = db.prepare(`INSERT INTO workflow_launches (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (task_id) DO NOTHING`)
        .run(...(cols.map((c) => r[c] ?? null) as never[])) as { changes?: number | bigint }
      if (Number(res.changes ?? 0) > 0) launched++
      else present++
    }
  }
  return { held: restored, launches: launched, present }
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
