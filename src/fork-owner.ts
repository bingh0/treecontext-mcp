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
 * The hooks reach it through hooks/fork-acting.ts actingSessionOf, the
 * drain directly. It reads only what the move committed (finding 41 of the
 * beta.5 review): the link's moved set, written in the transaction that
 * moved the rows, never a marker written beside the store after it, which a
 * crash or a refused write between the two left missing, so that an event
 * under the original's id acted on nothing. A store where no fork was ever
 * linked costs one read of its index and resolves every event to its own
 * session; an agent registered in the event's own session, one more.
 *
 * A LEAF of the persistence layer (round three of the re-key's reviews):
 * it imports fork-links and session-registry only,
 * never the server, runs, hooks or session-ends layers, so the drain,
 * workflow-runs and flat-store can read it without an import cycle
 * (tests/import-cycles.test.ts).
 */
import { FORK_LINK_PREFIX, FORKS_OF_PREFIX, forkLinkOf, forksOf, movedNow, type ForkLink } from './persistence/fork-links.js'
import { SESSION_LINK_PREFIX, hasRegistry, registryChainOf, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'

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

/** Whether the store holds any fork link naming its origin: none, and no
 *  link can have moved work (one read of the store_config index, the
 *  ordinary case of every event). */
function anyForkLinked(db: RegistryHandle): boolean {
  // The prefix's range: every key that starts with it, by the index.
  const hi = FORKS_OF_PREFIX.slice(0, -1) + String.fromCharCode(FORKS_OF_PREFIX.charCodeAt(FORKS_OF_PREFIX.length - 1) + 1)
  return cachedHandle(db).prepare('SELECT 1 FROM store_config WHERE key >= ? AND key < ? LIMIT 1').get(FORKS_OF_PREFIX, hi) !== undefined
}

/** The sessions a link that moved work of `s`'s /clear line can have as
 *  its origin: every session continuing a session of that line, each
 *  successor of a session cleared, resumed and cleared again breadth
 *  first (C F-4, D1050). */
function candidateOrigins(db: RegistryHandle, s: string): string[] {
  const out = new Set<string>()
  let later: { all(...a: unknown[]): unknown[] } | null = null
  try { later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ? ORDER BY key") } catch { later = null }
  for (const x of registryChainOf(db, s)) {
    out.add(x)
    const queue = [x]
    for (let i = 0; i < queue.length && i < MAX_HOPS && later !== null; i++) {
      for (const k of later.all(JSON.stringify(queue[i]!)) as Array<{ key: string }>) {
        const n = k.key.slice('session_chain:'.length)
        if (!out.has(n)) { out.add(n); queue.push(n) }
      }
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
        const named = kind === 'lane' ? m.lanes.some((l) => l.agent === id && line.has(l.from) && l.returned === undefined) : m.tasks.some((t) => t.task === id && line.has(t.from))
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
    if (agent !== null && hasRegistry(db) && cachedHandle(db).prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agent) !== undefined) return s
    if (!anyForkLinked(db)) return s
    if (agent !== null && hasRegistry(db)) {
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

/**
 * C F-5 of the third outside review: a start under `q.sessionId` of a
 * subagent whose row a link moved from that session's /clear line to a
 * fork, made AFTER that link, is no late event of the original (D904's
 * "an event that still comes under the original's id after the move"): it
 * is the original's own new life, resumed and starting that subagent again
 * (the Agent tool's SendMessage to a subagent the branch finished). It is
 * the session its start came in that holds the subagent from then, in its
 * ONE row (D609: never a second registration beside the fork's), as the
 * R-13 re-carry holds a lane resumed across a /clear. Returns the fork
 * holding the row now, which gives it back (fork-move.ts takeBackAtStart),
 * and the fork whose link moved it from that line, or null: not such a start, or one made before the link. At a replay the
 * start's recorded moment says so (at or after the fork's start); live, the
 * session's own state: it was not ended by "resume" (the /branch), or it
 * was resumed at or after the link.
 */
export function takenBackBy(db: RegistryHandle, q: OwnerQuery): { holder: string; link: string } | null {
  const s = q.sessionId
  const agent = typeof q.agentId === 'string' && q.agentId !== '' ? q.agentId : null
  if (q.start !== true || agent === null) return null
  try {
    if (!hasRegistry(db) || cachedHandle(db).prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agent) !== undefined) return null
    if (!anyForkLinked(db)) return null
    const holder = movedHolder(db, s, 'lane', agent)
    if (holder === null) return null
    const line = new Set(registryChainOf(db, s))
    let link: { session: string; link: ForkLink } | null = null
    for (const c of candidateOrigins(db, s)) {
      for (const f of forksOf(db, c)) {
        if (movedNow(f.link)?.lanes.some((l) => l.agent === agent && line.has(l.from) && l.returned === undefined) === true) link = f
      }
    }
    if (link === null) return null
    return startedAfterLink(db, s, link.link, q) ? { holder, link: link.session } : null
  } catch {
    return null
  }
}

/** Whether a start of `s` was made after `link` moved its work (takenBackBy). */
function startedAfterLink(db: RegistryHandle, s: string, link: ForkLink, q: OwnerQuery): boolean {
  if (q.at !== undefined) return q.at >= (link.startedAt ?? link.at)
  if (!registryHasColumn(db, 'ended')) return false
  const resumed = registryHasColumn(db, 'resumed_at') ? ', resumed_at' : ''
  const self = db.prepare(`SELECT ended, noticed_by${resumed} FROM session_registry WHERE session_id = ? AND agent_id = ''`).get(s) as { ended: string | null; noticed_by: string | null; resumed_at?: number | null } | undefined
  if (self === undefined) return false
  const endedByBranch = self.ended === 'session-end' && q.resumeEndNoticer !== undefined && self.noticed_by === q.resumeEndNoticer
  return !endedByBranch || (typeof self.resumed_at === 'number' && self.resumed_at >= link.at)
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
export function laneSessionsOfNote(raw: RegistryHandle, sessionId: string, agentId: string, opts: { forward?: boolean } = {}): LaneSpan {
  const db = cachedHandle(raw)
  // The ordinary case, in one read: no /clear before the note's session,
  // no fork link at it and no fork of it, so no lane can have moved to or
  // from it.
  if (opts.forward !== true) {
    try {
      const links = db.prepare('SELECT 1 FROM store_config WHERE key IN (?, ?, ?) LIMIT 1').get(SESSION_LINK_PREFIX + sessionId, FORK_LINK_PREFIX + sessionId, FORKS_OF_PREFIX + sessionId)
      if (links === undefined) return { sessions: [sessionId], before: {} }
    } catch { return { sessions: [sessionId], before: {} } }
  }
  const starts = [sessionId]
  const owner = ownerOf(db, { sessionId, agentId })
  if (owner !== sessionId) starts.push(owner)
  const out: LaneSpan = { sessions: [], before: {} }
  for (const st of starts) {
    for (const c of opts.forward === true ? candidateOrigins(db, st) : registryChainOf(db, st)) {
      mergeLaneSpan(out, laneSpanWithMoved(db, c, agentId))
    }
  }
  return out
}

/** D1141: where a lane's rows sit (D904, D1140): its sessions and, for
 *  each session of a /branch that held it before it was taken back, the
 *  take-back's moment. The lane holds such a session's rows written
 *  before that moment, and only those: one bound for the whole lane. A
 *  session the lane reaches by another way too (its own, one a link moved
 *  it from) has no bound. */
export interface LaneSpan { sessions: string[]; before: Record<string, number> }

/** A span of the sessions given, none of them bounded. */
export function plainSpan(sessions: readonly string[]): LaneSpan {
  return { sessions: [...new Set(sessions)], before: {} }
}

/** Adds `add` to `into` (in place): a session either reaches without a
 *  bound has none; of two bounds, the later. */
export function mergeLaneSpan(into: LaneSpan, add: LaneSpan): LaneSpan {
  for (const s of add.sessions) {
    const b = Object.hasOwn(add.before, s) ? add.before[s] : undefined
    if (!into.sessions.includes(s)) {
      into.sessions.push(s)
      if (b !== undefined) into.before[s] = b
    } else if (Object.hasOwn(into.before, s)) {
      if (b === undefined) delete into.before[s]
      else into.before[s] = Math.max(into.before[s]!, b)
    }
  }
  return into
}

/** Whether a row (its session, its moment) is in the span (D1141). */
export function inLaneSpan(span: LaneSpan, session: string | null | undefined, createdAt: unknown): boolean {
  if (typeof session !== 'string' || !span.sessions.includes(session)) return false
  if (!Object.hasOwn(span.before, session)) return true
  return typeof createdAt === 'number' && createdAt < span.before[session]!
}

/** D1141, in SQL: a row of a span's bounded session written at or after
 *  its take-back is not the lane's. One parameter, the span's `before` as
 *  JSON (spanBeforeJson); `{}` cuts nothing. */
export function takenBackCutSql(sessionCol = 'session_key', atCol = 'created_at'): string {
  return `NOT EXISTS (SELECT 1 FROM json_each(?) tb WHERE tb.key = ${sessionCol} AND ${atCol} >= tb.value)`
}

/** The parameter of takenBackCutSql. */
export function spanBeforeJson(span: LaneSpan): string {
  return JSON.stringify(span.before)
}

/** D904: the sessions a subagent lane's rows may sit in: its present
 *  session, then every session a fork's link moved the lane from (a late
 *  stop under the original's id keeps its return row there). With no fork
 *  link, the present session alone, as before forks. D1140, D1141: and the
 *  sessions of a /branch that held it before it was taken back, bounded by
 *  the take-back. */
export function laneSpanWithMoved(db: RegistryHandle, sessionId: string, agentId: string): LaneSpan {
  let from: string[] = []
  try { from = movedFromOf(db, [sessionId], agentId) } catch { from = [] }
  return mergeLaneSpan(plainSpan([sessionId, ...from]), heldSpan(returnedFromOf(db, sessionId, agentId)))
}

/** A span with each unbounded session's /clear successors taken in
 *  (`continuing`, the session first); a bounded session stands alone, as
 *  returnedLanesOf already took in the branch's successors, each bounded. */
export function continuedSpan(span: LaneSpan, continuing: (s: string) => string[]): LaneSpan {
  const out: LaneSpan = { sessions: [], before: {} }
  for (const s of span.sessions) {
    mergeLaneSpan(out, Object.hasOwn(span.before, s) ? { sessions: [s], before: { [s]: span.before[s]! } } : plainSpan(continuing(s)))
  }
  return out
}

/** D1140: how a row of a lane taken back reads where it was written while
 *  a /branch held the lane (C F-5, D1065): the branch's session it was
 *  written under, the moment the lane was taken back and the session that
 *  took it back, from the `returned` note of the branch's link. Never
 *  stored on the row; the row is never rewritten. */
export interface BranchHeld { branch: string; takenBackAt: number; takenBackBy: string }

/** A session a lane taken back reads (returnedLanesOf): one the branch
 *  held it in, bounded by the take-back; or, `unbounded`, one of the
 *  original's /clear line the lane was moved from, where the take-back
 *  was made by a later session of that line (gate D-forks-1): its rows
 *  of before the /branch are the lane's whole. */
export type ReturnedFrom = { session: string; unbounded?: true } & BranchHeld

/** The span of returnedLanesOf's sessions for one lane: each branch
 *  session bounded by its take-back, each `unbounded` one not. */
export function heldSpan(held: readonly ReturnedFrom[]): LaneSpan {
  return { sessions: held.map((h) => h.session), before: Object.fromEntries(held.filter((h) => h.unbounded !== true).map((h) => [h.session, h.takenBackAt])) }
}

/** D1140: the sessions that held `agentId`'s lane while a /branch held it,
 *  before a session of `sessionId`'s /clear line took it back (the link's
 *  moved set notes the lane `returned` to it): the branch and the sessions
 *  continuing it across a /clear, each with the take-back. Its rows stay
 *  under those sessions (D904), so every read of the lane reads them too.
 *  None where no fork was ever linked (one read of the index). */
export function returnedFromOf(db: RegistryHandle, sessionId: string, agentId: string): ReturnedFrom[] {
  return returnedLanesOf(db, sessionId).get(agentId) ?? []
}

/** returnedFromOf for every lane taken back to `sessionId`'s /clear line,
 *  by agent id: one walk of the line's forks for all its lanes. Where the
 *  take-back was made by a later session of the original's /clear line
 *  than the one the lane was moved from (the original resumed, cleared,
 *  and its successor starting the subagent again), that session and those
 *  between it and the taker are the lane's too, unbounded: what the
 *  subagent wrote there before the /branch (D1140, gate D-forks-1). */
export function returnedLanesOf(db: RegistryHandle, sessionId: string): Map<string, ReturnedFrom[]> {
  const out = new Map<string, ReturnedFrom[]>()
  try {
    if (!anyForkLinked(db)) return out
    const line = new Set(candidateOrigins(db, sessionId))
    for (const c of line) {
      for (const f of forksOf(db, c)) {
        for (const l of movedNow(f.link)?.lanes ?? []) {
          const back = l.returned
          if (back === undefined || !line.has(back.to)) continue
          const held = out.get(l.agent) ?? []
          for (const s of candidateOrigins(db, f.session)) {
            if (line.has(s) || held.some((o) => o.session === s)) continue
            held.push({ session: s, branch: f.session, takenBackAt: back.at, takenBackBy: back.to })
          }
          if (back.to !== l.from) {
            const toLine = registryChainOf(db, back.to)
            const at = toLine.indexOf(l.from)
            for (const s of at > 0 ? toLine.slice(1, at + 1) : [l.from]) {
              if (!held.some((o) => o.session === s)) held.push({ session: s, unbounded: true, branch: f.session, takenBackAt: back.at, takenBackBy: back.to })
            }
          }
          out.set(l.agent, held)
        }
      }
    }
  } catch { /* no links readable: the lanes' own sessions */ }
  return out
}

/** D1140: the lanes of a list, each one's `sessions` (where its rows may
 *  sit) taking in the sessions of the /branch that held it before it was
 *  taken back (returnedLanesOf), read once per session of the list, and
 *  D1141: `before`, each such session's take-back, the lane holding its
 *  rows written before it only; the lanes as given where no fork was ever
 *  linked (one read of the index). */
export function withReturnedHistory<L extends { session_id: string; agent_id: string; sessions: readonly string[]; before?: Readonly<Record<string, number>> }>(db: RegistryHandle, lanes: L[]): L[] {
  try { if (lanes.length === 0 || !anyForkLinked(db)) return lanes } catch { return lanes }
  const bySession = new Map<string, Map<string, ReturnedFrom[]>>()
  return lanes.map((l) => {
    let back = bySession.get(l.session_id)
    if (back === undefined) { back = returnedLanesOf(db, l.session_id); bySession.set(l.session_id, back) }
    const held = back.get(l.agent_id) ?? []
    if (held.length === 0) return l
    const span = mergeLaneSpan({ sessions: [...l.sessions], before: { ...l.before } }, heldSpan(held))
    return Object.keys(span.before).length === 0 && span.sessions.length === l.sessions.length ? l : { ...l, sessions: span.sessions, before: span.before }
  })
}

/** D1140: the mark of each row (its session, its writer's agent id, its
 *  moment) that a subagent wrote while a /branch held its lane, before the
 *  lane was taken back (null for every other row; D1141: a row of the
 *  branch written at or after the take-back is the branch's own, never
 *  marked): read from the `returned` note of the branch's link, through
 *  the row's session's /clear line back to the branch. Keyed reads only;
 *  none at all where no fork was ever linked. */
export function branchHeldMarksOf(db: RegistryHandle, rows: ReadonlyArray<{ sessionKey: string | null | undefined; agentId: unknown; createdAt: unknown }>): Array<BranchHeld | null> {
  const none = rows.map(() => null)
  try {
    if (!rows.some((r) => typeof r.agentId === 'string' && typeof r.sessionKey === 'string') || !anyForkLinked(db)) return none
    const bySession = new Map<string, Map<string, BranchHeld>>()
    const marksOf = (session: string): Map<string, BranchHeld> => {
      let m = bySession.get(session)
      if (m !== undefined) return m
      m = new Map()
      for (const s of registryChainOf(db, session)) {
        const link = forkLinkOf(db, s)
        for (const l of movedNow(link)?.lanes ?? []) {
          if (l.returned !== undefined && !m.has(l.agent)) m.set(l.agent, { branch: s, takenBackAt: l.returned.at, takenBackBy: l.returned.to })
        }
      }
      bySession.set(session, m)
      return m
    }
    return rows.map((r) => {
      if (typeof r.agentId !== 'string' || typeof r.sessionKey !== 'string') return null
      const mark = marksOf(r.sessionKey).get(r.agentId)
      return mark !== undefined && typeof r.createdAt === 'number' && r.createdAt < mark.takenBackAt ? mark : null
    })
  } catch { return none }
}
