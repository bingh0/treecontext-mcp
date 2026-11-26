/**
 * READ-ONLY: the history edges of a fork (features/journal-forks.feature,
 * D891, D904). Nothing here stops, settles, unlists, retires, registers or
 * places work, and no action path imports it (tests/forks-guards.test.ts
 * greps the action files for this module's name).
 *
 * Who owns open work is the row: a branch's link moved what the original's
 * conversation had open to the branch (fork-move.ts), and every action
 * reads `workflow_launches.session_id` and `session_registry.session_id`
 * as it did before forks. What the conversation SAID and DID before the
 * branch stays under the original's id (journal nodes, staging rows, held
 * events, run-by rows), so a reader of history crosses the link here:
 *  - the conversation behind a session: its /clear links, then a fork
 *    that took its origin's work (a branch, or a fork linked by an event
 *    that followed its origin's work; never a copy or an unknown fork);
 *  - the sessions continuing a session forward the same way;
 *  - where a moved run was launched and which fork took it.
 */
import { SESSION_LINK_PREFIX, type RegistryHandle } from './persistence/session-registry.js'
import { FORK_LINK_PREFIX, forkLinkOf, forksOf, movedNow, parseForkLink, walksFork, walkedForksOf } from './persistence/fork-links.js'
import { anyForkLinked, returnedLanesOf } from './fork-owner.js'

/** As the /clear chain's own bound (session-registry.ts). */
const MAX_CHAIN = 64

/** The origin a session's fork link leads a history reader to, read with
 *  `lookup` (one store_config value), or null. */
function historyOriginWith(lookup: (key: string) => string | undefined, sessionId: string): string | null {
  let l = null
  try { l = parseForkLink(lookup(FORK_LINK_PREFIX + sessionId)) } catch { l = null }
  return walksFork(l) ? l.origin : null
}

/**
 * The conversation ending at `sessionId`, newest first: each hop the /clear
 * link (`session_chain:`), else a fork's link to the origin whose work it
 * took (D886, D888, D891), never a copy's or an unknown fork's. Bounded and
 * cycle-safe. For readers only: the /clear chain alone (sessionChainWith,
 * registryChainOf) is what every action reads.
 */
export function conversationChainWith(lookup: (key: string) => string | undefined, sessionId: string): string[] {
  const chain = [sessionId]
  for (let cur = sessionId; chain.length < MAX_CHAIN;) {
    let prev: unknown
    try { prev = JSON.parse(lookup(SESSION_LINK_PREFIX + cur) ?? 'null') } catch { prev = null }
    if (typeof prev !== 'string') prev = historyOriginWith(lookup, cur)
    if (typeof prev !== 'string' || chain.includes(prev)) break
    chain.push(prev)
    cur = prev
  }
  return chain
}

/** conversationChainWith read from the store; the session alone where the
 *  store keeps no links. */
export function conversationChainOf(db: RegistryHandle, sessionId: string): string[] {
  try {
    const cfg = db.prepare('SELECT value FROM store_config WHERE key = ?')
    return conversationChainWith((k) => (cfg.get(k) as { value: string } | undefined)?.value, sessionId)
  } catch {
    return [sessionId]
  }
}

/** A session and the sessions continuing it, oldest first: its /clear
 *  successor (the one the store returns first, as the /clear-only read
 *  chooses; no caller in src: the product's readers walk every successor,
 *  D1050, so do not take this one up as it stands), then the forks that took its work in the order they were
 *  linked (the successor rule, D903); breadth first, each once, at most 64. */
export function conversationContinuing(db: RegistryHandle, sessionId: string): string[] {
  const out = [sessionId]
  try {
    const later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ?")
    for (let i = 0; i < out.length && out.length < 64; i++) {
      const cur = out[i]!
      const clear = later.get(JSON.stringify(cur)) as { key: string } | undefined
      for (const n of [...(clear ? [clear.key.slice('session_chain:'.length)] : []), ...walkedForksOf(db, cur)]) {
        if (!out.includes(n) && out.length < 64) out.push(n)
      }
    }
  } catch { return out }
  return out
}

/** Where a run moved by a fork's link was launched, and the fork that took
 *  it now (D886, D888, D904): read from the moved sets, back from the
 *  launch row's session (a second branch moves it on; its `from` is the
 *  first branch, whose own moved set names the session it was launched
 *  in). Null for a run no link moved. */
export function runMovedOf(db: RegistryHandle, run: string, launchedHere: (session: string) => boolean = () => true): { launchedIn: string; takenBy: { session: string; by: 'branch' | 'event' } } | null {
  let rows: Array<{ task_id: string; session_id: string | null }> = []
  try { rows = db.prepare('SELECT task_id, session_id FROM workflow_launches WHERE run = ? ORDER BY launched_at DESC, rowid DESC').all(run) as typeof rows } catch { return null }
  for (const r of rows) {
    // A launch of another namespace's sessions is not this one's (D196).
    if (r.session_id === null || !launchedHere(r.session_id)) continue
    const link = forkLinkOf(db, r.session_id)
    const moved = movedNow(link)
    if (link === null || moved === null) continue
    let from = moved.tasks.find((t) => t.task === r.task_id)?.from
    if (from === undefined) continue
    for (let hops = 0; hops < MAX_CHAIN; hops++) {
      const here: string = from
      const back: string | undefined = movedNow(forkLinkOf(db, here))?.tasks.find((t) => t.task === r.task_id)?.from
      if (back === undefined || back === here) break
      from = back
    }
    return { launchedIn: from, takenBy: { session: r.session_id, by: link.kind === 'branch' ? 'branch' : 'event' } }
  }
  return null
}

/** The sessions a subagent's row was moved from by fork links, newest
 *  first (its rows written before each move stay under those ids); none
 *  for a row no link moved. */
export function laneMovedFrom(db: RegistryHandle, sessionId: string, agentId: string): string[] {
  const out: string[] = []
  let cur = sessionId
  for (let hops = 0; hops < MAX_CHAIN; hops++) {
    const link = forkLinkOf(db, cur)
    const from = movedNow(link)?.lanes.find((l) => l.agent === agentId)?.from
    if (from === undefined || out.includes(from) || from === sessionId) break
    // Neon 9 (second reading): moved from an earlier session of the
    // origin's /clear line, its rows sit under each session from there to
    // the origin, newest first.
    const originLine = link !== null && link.origin !== null ? registryChainWalk(db, link.origin) : []
    const at = originLine.indexOf(from)
    for (const b of at > 0 ? originLine.slice(0, at + 1) : [from]) if (!out.includes(b) && b !== sessionId) out.push(b)
    cur = from
  }
  return out
}

/** A session's /clear line backwards, newest first (the links checkpoints.ts
 *  records), at most MAX_CHAIN. */
function registryChainWalk(db: RegistryHandle, sessionId: string): string[] {
  const out = [sessionId]
  try {
    const cfg = db.prepare('SELECT value FROM store_config WHERE key = ?')
    for (let i = 0; i < MAX_CHAIN; i++) {
      const row = cfg.get(SESSION_LINK_PREFIX + out.at(-1)!) as { value: string } | undefined
      if (!row) break
      let prev: unknown = null
      try { prev = JSON.parse(row.value) } catch { prev = null }
      if (typeof prev !== 'string' || out.includes(prev)) break
      out.push(prev)
    }
  } catch { /* the session alone */ }
  return out
}

/** The lanes of the store, each one's `sessions` (where its rows may sit)
 *  taking in the sessions a fork link moved its row from: what it wrote
 *  before the move stays under those ids. A lane no link moved is as read.
 *  Looks up fork links per unique session in batched reads, never per row. */
export function withMovedHistory<L extends { session_id: string; agent_id: string; sessions: readonly string[] }>(db: RegistryHandle, lanes: L[]): L[] {
  if (lanes.length === 0) return lanes
  type Link = ReturnType<typeof parseForkLink>
  const links = new Map<string, Link>()
  const unique = [...new Set(lanes.map((l) => l.session_id))]
  try {
    for (let i = 0; i < unique.length; i += 500) {
      const chunk = unique.slice(i, i + 500)
      for (const s of chunk) links.set(s, null)
      const rows = db.prepare(
        `SELECT key, value FROM store_config WHERE key IN (${chunk.map(() => '?').join(', ')})`,
      ).all(...chunk.map((s) => FORK_LINK_PREFIX + s)) as Array<{ key: string; value: string }>
      for (const r of rows) links.set(r.key.slice(FORK_LINK_PREFIX.length), parseForkLink(r.value))
    }
  } catch { return lanes }
  let anyMoved = false
  for (const l of links.values()) if (movedNow(l) !== null) { anyMoved = true; break }
  // D1140: a lane taken back from a /branch (C F-5) takes in the branch's
  // sessions, where its rows of the branch's time are; read per session
  // (one read of the index where no fork was ever linked).
  const returnedBy = new Map<string, ReturnType<typeof returnedLanesOf>>()
  let forked = false
  try { forked = anyForkLinked(db) } catch { forked = false }
  for (const s of forked ? unique : []) {
    const back = returnedLanesOf(db, s)
    if (back.size > 0) returnedBy.set(s, back)
  }
  if (!anyMoved && returnedBy.size === 0) return lanes

  let cfgStmt: { get(...a: unknown[]): unknown } | null | undefined
  const getCfg = (k: string): string | undefined => {
    if (cfgStmt === undefined) {
      try { cfgStmt = db.prepare('SELECT value FROM store_config WHERE key = ?') } catch { cfgStmt = null }
    }
    return (cfgStmt?.get(k) as { value: string } | undefined)?.value
  }
  const linkOf = (s: string): Link => {
    if (links.has(s)) return links.get(s)!
    const parsed = parseForkLink(getCfg(FORK_LINK_PREFIX + s))
    links.set(s, parsed)
    return parsed
  }
  const originLines = new Map<string, string[]>()
  const originLineOf = (origin: string): string[] => {
    let line = originLines.get(origin)
    if (line !== undefined) return line
    line = [origin]
    for (let i = 0; i < MAX_CHAIN; i++) {
      const raw = getCfg(SESSION_LINK_PREFIX + line.at(-1)!)
      if (raw === undefined) break
      let prev: unknown = null
      try { prev = JSON.parse(raw) } catch { prev = null }
      if (typeof prev !== 'string' || line.includes(prev)) break
      line.push(prev)
    }
    originLines.set(origin, line)
    return line
  }
  const laneMapOf = new Map<string, Map<string, string> | null>()
  const fromInLink = (s: string, agentId: string): { from: string; origin: string | null } | undefined => {
    const link = linkOf(s)
    let byAgent = laneMapOf.get(s)
    if (byAgent === undefined) {
      const m = movedNow(link)
      if (m === null) { laneMapOf.set(s, null); return undefined }
      byAgent = new Map<string, string>()
      for (const entry of m.lanes) if (!byAgent.has(entry.agent)) byAgent.set(entry.agent, entry.from)
      laneMapOf.set(s, byAgent)
    }
    if (byAgent === null) return undefined
    const from = byAgent.get(agentId)
    return from === undefined ? undefined : { from, origin: link?.origin ?? null }
  }
  return lanes.map((l) => {
    const out: string[] = []
    let cur = l.session_id
    for (let hops = 0; hops < MAX_CHAIN; hops++) {
      const hit = fromInLink(cur, l.agent_id)
      if (hit === undefined || out.includes(hit.from) || hit.from === l.session_id) break
      const originLine = hit.origin !== null ? originLineOf(hit.origin) : []
      const at = originLine.indexOf(hit.from)
      for (const b of at > 0 ? originLine.slice(0, at + 1) : [hit.from]) if (!out.includes(b) && b !== l.session_id) out.push(b)
      cur = hit.from
    }
    // D1140: a lane taken back from a /branch (C F-5) takes in the
    // branch's sessions, where its rows of the branch's time are.
    for (const h of returnedBy.get(l.session_id)?.get(l.agent_id) ?? []) if (!out.includes(h.session) && h.session !== l.session_id) out.push(h.session)
    return out.length === 0 ? l : { ...l, sessions: [...l.sessions, ...out.filter((s) => !l.sessions.includes(s))] }
  })
}

/**
 * The sessions in `sessionId`'s count line (Argon 6, D904) and each one's
 * exclusive `started_at` upper bound (`Infinity` on its own `/clear` line;
 * the fork's start moment for sessions behind a fork that took its origin's
 * work). Bounded to MAX_CHAIN sessions and read through one prepared query.
 */
export function countLineBoundsOf(db: RegistryHandle, sessionId: string): Map<string, number> {
  const bound = new Map<string, number>()
  let cfg: { get(...a: unknown[]): unknown } | null = null
  try { cfg = db.prepare('SELECT value FROM store_config WHERE key = ?') } catch { cfg = null }
  const lookup = (k: string): string | undefined => (cfg?.get(k) as { value: string } | undefined)?.value
  const chain = conversationChainWith(lookup, sessionId)
  let limit = Infinity
  for (let i = 0; i < chain.length; i++) {
    bound.set(chain[i]!, limit)
    const cur = chain[i]!
    let clear: unknown = null
    try { clear = JSON.parse(lookup(SESSION_LINK_PREFIX + cur) ?? 'null') } catch { clear = null }
    if (typeof clear !== 'string' && i + 1 < chain.length) {
      const l = parseForkLink(lookup(FORK_LINK_PREFIX + cur))
      if (l !== null) limit = Math.min(limit, l.startedAt ?? l.at)
    }
  }
  return bound
}

/**
 * The count line's lanes for a session (Argon 6, D904): its own /clear
 * line's, as before forks, and, through a fork that took its origin's work,
 * the earlier conversation's lanes that started before that fork started
 * (a lane the original started after it, once resumed, is the original's).
 * The moved lanes are the fork's rows already. For a session with no fork
 * this is its /clear chain exactly.
 */
export function countLineFilterOf(db: RegistryHandle, sessionId: string): (l: { session_id: string; started_at: number }) => boolean {
  const bound = countLineBoundsOf(db, sessionId)
  return (l) => {
    const b = bound.get(l.session_id)
    return b !== undefined && (b === Infinity || l.started_at < b)
  }
}

/** D891: the sessions a /clear's packet reads its notes and turns from: the
 *  /clear chain (as the start read it, its pending links included), then,
 *  where its oldest session is a fork that took its origin's work, the
 *  conversation behind it. The open runs are read from the /clear chain
 *  alone: a moved run is the fork's row already. Neon 8: where the
 *  original's line was written to after the fork started (it was resumed),
 *  its notes and turns are no longer the branch's as they stand: the
 *  history stops at the branch, and `cut` names the original and the
 *  fork's start, for the packet's pointer to its chapter as of then. */
export function clearPacketHistoryOf(db: RegistryHandle, chain: readonly string[]): { chain: string[]; cut: { origin: string; at: number } | null } {
  const out = [...chain]
  const cur = out.at(-1)
  if (cur !== undefined) {
    const link = forkLinkOf(db, cur)
    if (!walksFork(link)) return { chain: out, cut: null }
    const bound = link.startedAt ?? link.at
    const line = conversationChainOf(db, link.origin).filter((s) => !out.includes(s))
    if (line.length === 0) return { chain: out, cut: null }
    let later = false
    try {
      // A row of the original's own agent: a subagent's late row under its
      // id (a hook in flight at the /branch, a moved lane's) is no sign the
      // original went on (Neon 6, second reading).
      later = db.prepare(`SELECT 1 FROM nodes WHERE session_key IN (${line.map(() => '?').join(', ')}) AND created_at > ? AND json_extract(metadata_json, '$._writer_agent_id') IS NULL LIMIT 1`).get(...line, bound) !== undefined
    } catch { later = false }
    if (later) return { chain: out, cut: { origin: link.origin, at: bound } }
    out.push(...line)
  }
  return { chain: out, cut: null }
}

/** Neon 10: the sessions a run's history is read in, from `sessionId`
 *  forward: its /clear successors (every one, breadth first, C F-4) and the forks whose link moved a launch of
 *  THIS run, never a sibling branch that took other work or a copy; each
 *  once, at most 64. With no fork this is the /clear walk. */
export function runConversationFrom(db: RegistryHandle, run: string, sessionId: string): string[] {
  const out = [sessionId]
  let tasks: Set<string>
  try { tasks = new Set((db.prepare('SELECT task_id FROM workflow_launches WHERE run = ?').all(run) as Array<{ task_id: string }>).map((r) => r.task_id)) } catch { tasks = new Set() }
  try {
    const later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ? ORDER BY key")
    for (let i = 0; i < out.length && out.length < 64; i++) {
      const cur = out[i]!
      // Every /clear successor, breadth first (C F-4, D1050).
      const clears = (later.all(JSON.stringify(cur)) as Array<{ key: string }>).map((k) => k.key.slice('session_chain:'.length))
      const forks = forksOf(db, cur).filter((f) => movedNow(f.link)?.tasks.some((t) => tasks.has(t.task)) === true).map((f) => f.session)
      for (const n of [...clears, ...forks]) {
        if (!out.includes(n) && out.length < 64) out.push(n)
      }
    }
  } catch { return out }
  return out
}
