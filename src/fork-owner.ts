/**
 * Owner resolution (D904, round seven): after a fork's link moved the
 * origin's open work (fork-move.ts), an event that still comes under the
 * ORIGINAL's id (a hook run that began before the /branch, a row staged
 * before it and drained after, an event held through an outage and
 * replayed after) keeps that id: its journal row, its staged row, its held
 * event, its list, its told-once lines are the original's, as the client
 * sent them. Only where a registry lane or a launch is looked up or changed
 * for the agent or task the event names is the PRESENT owner used, and only
 * when a link's moved set names that agent or task, moved from a session
 * of the event session's /clear line. Otherwise the owner is the event's
 * own session, exactly as before forks.
 *
 * The rule, in order:
 *  1. a subagent row registered under (session, agent): that session;
 *  2. an agent or a task a link moved from a session of the event
 *     session's /clear line: the session holding its row now (followed on
 *     through a later move);
 *  3. RE-HOMING, for a start only (a SubagentStart, a Workflow launch's
 *     PostToolUse): a start of a session whose open work a link moved, made
 *     before that fork started, is the fork's. At a replay the event's
 *     recorded moment says so; live (no moment), the session's state does:
 *     it ended by "resume", a link took its work, and it was not resumed
 *     since (K4).
 * Otherwise the session itself.
 *
 * The hooks reach it through hooks/fork-acting.ts actingSessionOf, behind
 * the marker beside the store that a session's work was moved
 * (fork-moved-from-<id>): a session no link moved work from costs one stat
 * and resolves to itself. The drain calls ownerOf behind the same marker.
 *
 * A LEAF of the persistence layer (round three of the re-key's reviews):
 * it imports node, fork-links, session-registry and session-beacon only,
 * never the server, runs, hooks or session-ends layers, so the drain,
 * workflow-runs and flat-store can read it without an import cycle
 * (tests/import-cycles.test.ts).
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FORK_LINK_PREFIX, FORKS_OF_PREFIX, forkLinkOf, forksOf, movedNow, type ForkLink } from './persistence/fork-links.js'
import { SESSION_LINK_PREFIX, hasRegistry, registryChainOf, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'
import { sessionsDir } from './session-beacon.js'

export interface OwnerQuery {
  sessionId: string
  agentId?: string | null
  taskId?: string | null
  /** The event starts the agent or the launch it names (a SubagentStart,
   *  a Workflow launch's PostToolUse): re-homing applies. */
  start?: boolean
  /** The moment the event was made (a held event's recorded moment); none
   *  for a live hook. */
  at?: number
  /** For a live start: the words a session's end given the reason "resume"
   *  is recorded with (session-ends.ts sessionEndNoticer), passed in by the
   *  hook layer so this module stays a leaf. */
  resumeEndNoticer?: string
}

const MAX_HOPS = 64

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128)

/** The marker beside the store that a link moved work from this session. */
export function movedFromPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-moved-from-${safeName(sessionId)}`)
}
/** Written where a link that took work is recorded, for its origin and
 *  every session its moved set names as `from`. */
export function markMovedFrom(dbPath: string, sessionId: string): void {
  try { mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 }); writeFileSync(movedFromPath(dbPath, sessionId), '', { mode: 0o600 }) } catch { /* its late events act under its own id */ }
}
/** The marker for a link's origin and each session it moved work from. */
export function markMovedFromLink(dbPath: string, link: ForkLink | null): void {
  const m = movedNow(link)
  if (link === null || link.origin === null || m === null) return
  for (const s of new Set([link.origin, ...m.tasks.map((t) => t.from), ...m.lanes.map((l) => l.from)])) markMovedFrom(dbPath, s)
}
/** A session's marker goes once no work moved from it is still open (its
 *  moved launches all ended, its moved lanes all stopped or settled):
 *  read at its start. */
export function pruneMovedFrom(db: RegistryHandle, dbPath: string, sessionId: string): void {
  const p = movedFromPath(dbPath, sessionId)
  if (!existsSync(p)) return
  try {
    if (!movedWorkOpen(db, sessionId)) rmSync(p, { force: true })
  } catch { /* kept: costs a read at its agent events */ }
}

/** Whether work a link moved from `sessionId` is still open where it went. */
function movedWorkOpen(db: RegistryHandle, sessionId: string): boolean {
  const ended = registryHasColumn(db, 'ended') ? ' AND ended IS NULL' : ''
  // Neon 3 (second reading): work moved from any session of this /clear
  // line (a /branch after a /clear moves what the line's first session
  // opened), and rows of the line still waiting for the drain, which reads
  // the marker to stamp them at their owner.
  const line = new Set(registryChainOf(db, sessionId))
  try {
    const ids = [...line]
    if (db.prepare(`SELECT 1 FROM staging WHERE processed = 0 AND session_id IN (${ids.map(() => '?').join(', ')}) LIMIT 1`).get(...ids) !== undefined) return true
  } catch { /* no staging table: nothing waits */ }
  for (const c of candidateOrigins(db, sessionId)) {
    for (const f of forksOf(db, c)) {
      const m = movedNow(f.link)
      if (m === null) continue
      for (const t of m.tasks.filter((x) => line.has(x.from))) {
        const r = db.prepare('SELECT 1 FROM workflow_launches WHERE task_id = ? AND ended_at IS NULL').get(t.task)
        if (r !== undefined) return true
      }
      for (const l of m.lanes.filter((x) => line.has(x.from))) {
        const r = db.prepare(`SELECT 1 FROM session_registry WHERE agent_id = ? AND stopped_at IS NULL${ended}`).get(l.agent)
        if (r !== undefined) return true
      }
    }
  }
  return false
}

/** The sessions a link that moved work of `s`'s /clear line can have as
 *  its origin: every session continuing a session of that line. */
function candidateOrigins(db: RegistryHandle, s: string): string[] {
  const out = new Set<string>()
  let later: { get(...a: unknown[]): unknown } | null = null
  try { later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ?") } catch { later = null }
  for (const x of registryChainOf(db, s)) {
    out.add(x)
    let cur = x
    for (let i = 0; i < MAX_HOPS && later !== null; i++) {
      const next = later.get(JSON.stringify(cur)) as { key: string } | undefined
      if (!next) break
      cur = next.key.slice('session_chain:'.length)
      if (out.has(cur)) break
      out.add(cur)
    }
  }
  return [...out]
}

/** The session a link's moved set took `id` to from a session of `s`'s
 *  /clear line, followed on; null where no moved set names it so. */
function movedHolder(db: RegistryHandle, s: string, kind: 'lane' | 'task', id: string): string | null {
  let holder: string | null = null
  let from = s
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const line = new Set(registryChainOf(db, from))
    let next: string | null = null
    for (const c of candidateOrigins(db, from)) {
      for (const f of forksOf(db, c)) {
        const m = movedNow(f.link)
        if (m === null) continue
        const named = kind === 'lane' ? m.lanes.some((l) => l.agent === id && line.has(l.from)) : m.tasks.some((t) => t.task === id && line.has(t.from))
        if (named && f.session !== from) next = f.session
      }
    }
    if (next === null || next === holder) break
    holder = next
    from = next
  }
  if (holder === null) return null
  // The row is there now (a move back leaves no moved set naming it).
  try {
    const there = kind === 'lane'
      ? db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(holder, id)
      : db.prepare('SELECT 1 FROM workflow_launches WHERE task_id = ? AND session_id = ?').get(id, holder)
    return there !== undefined ? holder : null
  } catch { return null }
}

/** The session that owns what the event names (the rule above). */
export function ownerOf(db: RegistryHandle, q: OwnerQuery): string {
  const s = q.sessionId
  const agent = typeof q.agentId === 'string' && q.agentId !== '' ? q.agentId : null
  const task = typeof q.taskId === 'string' && q.taskId !== '' ? q.taskId : null
  if (agent === null && task === null && q.start !== true) return s
  try {
    if (agent !== null && hasRegistry(db)) {
      if (db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agent) !== undefined) return s
      const moved = movedHolder(db, s, 'lane', agent)
      if (moved !== null) return moved
    }
    if (task !== null) {
      const moved = movedHolder(db, s, 'task', task)
      if (moved !== null) return moved
    }
    if (q.start === true) return rehomed(db, s, q.at, q.resumeEndNoticer) ?? s
    return s
  } catch {
    return s
  }
}

/** RE-HOMING of a start: the fork that took `s`'s work where the start
 *  belongs to it (rule 3); the newest such. */
function rehomed(db: RegistryHandle, s: string, at: number | undefined, resumeEnd: string | undefined): string | null {
  const takers = forksOf(db, s).filter((f) => movedNow(f.link) !== null)
  if (takers.length === 0) return null
  if (at !== undefined) {
    // Neon 10 (second reading): the first fork that started after the
    // start's moment took what was open then (a later one took only what
    // the original had open when it started); followed into a branch of
    // that fork which started after the moment too.
    let owner: string | null = null
    let from = s
    for (let hops = 0; hops < MAX_HOPS; hops++) {
      const next = forksOf(db, from).filter((f) => movedNow(f.link) !== null && at < (f.link.startedAt ?? f.link.at))
        .sort((a, b) => (a.link.startedAt ?? a.link.at) - (b.link.startedAt ?? b.link.at))[0]
      if (next === undefined || next.session === owner) break
      owner = next.session
      from = next.session
    }
    return owner
  }
  // Live: the session ended by "resume" (a /branch) and was not resumed
  // after the newest link that took its work.
  if (!registryHasColumn(db, 'ended') || resumeEnd === undefined) return null
  const resumed = registryHasColumn(db, 'resumed_at') ? ', resumed_at' : ''
  const self = db.prepare(`SELECT ended, noticed_by${resumed} FROM session_registry WHERE session_id = ? AND agent_id = ''`).get(s) as { ended: string | null; noticed_by: string | null; resumed_at?: number | null } | undefined
  if (self === undefined || self.ended !== 'session-end' || self.noticed_by !== resumeEnd) return null
  const newest = takers.at(-1)!
  if (typeof self.resumed_at === 'number' && self.resumed_at >= newest.link.at) return null
  return newest.session
}

/** A lane reference whose registry acts read the lane's present owner
 *  while its journal rows keep the event's session (FlatStore's lane door). */
export interface LaneRef { sessionId: string; agentId: string; laneSessionId?: string }

/** The sessions links at `sessions` moved work from (every `from` of their
 *  moved sets; with `agentId`, the sessions that agent's row was moved
 *  from), each once, not among `sessions`: where a moved lane's earlier
 *  rows, and a waiting lane left with the original, are (Neon 5). None
 *  for a session no link moved work to. */
export function movedFromOf(db: RegistryHandle, sessions: readonly string[], agentId?: string): string[] {
  const out: string[] = []
  const seen = new Set(sessions)
  const queue = [...sessions]
  for (let i = 0; i < queue.length && i < MAX_HOPS; i++) {
    let link: ForkLink | null = null
    try { link = forkLinkOf(db, queue[i]!) } catch { link = null }
    const m = movedNow(link)
    if (m === null) continue
    const from = agentId !== undefined ? m.lanes.filter((l) => l.agent === agentId).map((l) => l.from) : [...m.tasks.map((t) => t.from), ...m.lanes.map((l) => l.from)]
    // Neon 9 (second reading): a row moved from an earlier session of the
    // origin's /clear line (a /branch after a /clear) wrote rows under each
    // session from there to the origin, which are taken in with it.
    const originLine = from.length > 0 && link !== null && link.origin !== null ? registryChainOf(db, link.origin) : []
    for (const f of from) {
      const at = originLine.indexOf(f)
      const between = at > 0 ? originLine.slice(0, at + 1).reverse() : [f]
      for (const b of between) if (!seen.has(b)) { seen.add(b); out.push(b); queue.push(b) }
    }
  }
  return out
}

/** A handle whose statements are prepared once per database (each D802
 *  lookup reads a few store_config keys; a helper's note pays for them on
 *  every insert, so they are not prepared again each time). */
const cachedHandles = new WeakMap<object, RegistryHandle>()
function cachedHandle(db: RegistryHandle): RegistryHandle {
  let h = cachedHandles.get(db)
  if (h === undefined) {
    const stmts = new Map<string, ReturnType<RegistryHandle['prepare']>>()
    h = { prepare: (sql: string) => { let st = stmts.get(sql); if (st === undefined) { st = db.prepare(sql); stmts.set(sql, st) } return st } }
    cachedHandles.set(db, h)
  }
  return h
}

/** D802: the sessions a subagent's note lane spans, for its lookups of
 *  its rows by agent id. From the note's session and, where a fork's link
 *  moved the lane away from it, the lane's present owner (D904: an event
 *  under the original's id acts on the moved lane where its row is now):
 *  each session of their /clear line, back (registryChainOf) and, with
 *  `forward`, on to the sessions continuing it (a twin's mark must not
 *  depend on which of two sessions' echoes came first); each with the
 *  sessions a fork's link moved the lane from. An agent id is unique only
 *  within this lane: another, unrelated session's helper may carry the
 *  same local id. */
export function laneSessionsOfNote(raw: RegistryHandle, sessionId: string, agentId: string, opts: { forward?: boolean } = {}): string[] {
  const db = cachedHandle(raw)
  // The ordinary case, in one read: no /clear before the note's session,
  // no fork link at it and no fork of it, so no lane can have moved to or
  // from it.
  if (opts.forward !== true) {
    try {
      const links = db.prepare('SELECT 1 FROM store_config WHERE key IN (?, ?, ?) LIMIT 1').get(SESSION_LINK_PREFIX + sessionId, FORK_LINK_PREFIX + sessionId, FORKS_OF_PREFIX + sessionId)
      if (links === undefined) return [sessionId]
    } catch { return [sessionId] }
  }
  const starts = [sessionId]
  const owner = ownerOf(db, { sessionId, agentId })
  if (owner !== sessionId) starts.push(owner)
  const out: string[] = []
  for (const st of starts) {
    for (const c of opts.forward === true ? candidateOrigins(db, st) : registryChainOf(db, st)) {
      for (const s of laneSessionsWithMoved(db, c, agentId)) if (!out.includes(s)) out.push(s)
    }
  }
  return out
}

/** D904: the sessions a subagent lane's rows may sit in: its present
 *  session, then every session a fork's link moved the lane from (a late
 *  stop under the original's id keeps its return row there). With no fork
 *  link, the present session alone, as before forks. */
export function laneSessionsWithMoved(db: RegistryHandle, sessionId: string, agentId: string): string[] {
  let from: string[] = []
  try { from = movedFromOf(db, [sessionId], agentId) } catch { from = [] }
  return [sessionId, ...from]
}
