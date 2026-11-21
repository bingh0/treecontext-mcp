/**
 * Whose work a session's end, its gone notice and its list of background
 * tasks may touch, across forks (round three of the fork unit, F1 to F3).
 *
 * A walked fork edge (a branch, or a fork linked by an event that followed
 * its origin's work; persistence/fork-links.ts) reaches only what its origin
 * had open when the fork was linked: the launches and the lanes recorded on
 * the link as `carried`. The origin's own sweeps leave those alone, and the
 * fork's sweeps reach nothing else of the origin's: the two sessions never
 * stop, settle or unlist each other's work, the original resumed or not.
 *
 *  - own: the sessions whose own launches and lanes the sweep reaches: the
 *    /clear line (an exit, a list: as before the unit), or the session
 *    alone (a gone notice: as before the unit, each session of a /clear line
 *    is judged for itself);
 *  - carriedIn: what walked fork edges of the own sessions carried in;
 *  - carriedAway: what walked forks of the own sessions carried away.
 */
import { forkLinkOf, forksOf, walksFork, type ForkLink } from './persistence/fork-links.js'
import { hasRegistry, registryHasColumn, sessionChainWith, type RegistryHandle } from './persistence/session-registry.js'

export interface WorkScope {
  own: string[]
  carriedIn: { tasks: Set<string>; lanes: Set<string> }
  carriedAway: { tasks: Set<string>; lanes: Set<string> }
}

/** A lane's key on a link: its registration's session and agent id. */
export const laneKey = (session: string, agent: string): string => `${session}\u0000${agent}`

/** The /clear line of a session, newest first (no fork edge). */
export function clearLineOf(db: RegistryHandle, sessionId: string): string[] {
  try {
    const cfg = db.prepare('SELECT value FROM store_config WHERE key = ?')
    return sessionChainWith((k) => (cfg.get(k) as { value: string } | undefined)?.value, sessionId)
  } catch { return [sessionId] }
}

/** The scope of a sweep by `sessionId` (the module's header). */
export function workScopeOf(db: RegistryHandle, sessionId: string, o: { clearLine: boolean }): WorkScope {
  const own = o.clearLine ? clearLineOf(db, sessionId) : [sessionId]
  const scope: WorkScope = { own, carriedIn: { tasks: new Set(), lanes: new Set() }, carriedAway: { tasks: new Set(), lanes: new Set() } }
  for (const s of own) {
    const link = forkLinkOf(db, s)
    if (walksFork(link) && link.carried) {
      for (const t of link.carried.tasks) scope.carriedIn.tasks.add(t)
      for (const l of link.carried.lanes) scope.carriedIn.lanes.add(l)
    }
    for (const f of forksOf(db, s)) {
      if (!walksFork(f.link) || !f.link.carried) continue
      for (const t of f.link.carried.tasks) scope.carriedAway.tasks.add(t)
      for (const l of f.link.carried.lanes) scope.carriedAway.lanes.add(l)
    }
  }
  // What came in and went on again (a branch of a branch) is the later fork's.
  for (const t of scope.carriedAway.tasks) scope.carriedIn.tasks.delete(t)
  for (const l of scope.carriedAway.lanes) scope.carriedIn.lanes.delete(l)
  return scope
}

const hasLaunches = (db: RegistryHandle): boolean => {
  try { return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get() !== undefined } catch { return false }
}

/**
 * What a walked edge from `origin` carries at `at`: the launches of the
 * origin's conversation (its own /clear line and what it carried in, less
 * what it carried away) with no result (a dropped one included), and its lanes not
 * ended (stopped_at and ended both unset). Recorded on the link.
 */
export function carriedAt(db: RegistryHandle, origin: string): { tasks: string[]; lanes: string[] } {
  const scope = workScopeOf(db, origin, { clearLine: true })
  const tasks: string[] = []
  const lanes: string[] = []
  if (hasLaunches(db)) {
    // N-A: a launch a list had dropped (unlisted) is still carried: an
    // unlisting is undone when a later list names the task again (D608),
    // and through a branch that list is the branch's; only a result ends it.
    const q = `SELECT task_id, session_id FROM workflow_launches WHERE ended_at IS NULL`
    for (const r of db.prepare(q).all() as Array<{ task_id: string; session_id: string | null }>) {
      const mine = r.session_id !== null && scope.own.includes(r.session_id) && !scope.carriedAway.tasks.has(r.task_id)
      if (mine || scope.carriedIn.tasks.has(r.task_id)) tasks.push(r.task_id)
    }
  }
  if (hasRegistry(db)) {
    const ended = registryHasColumn(db, 'ended') ? ' AND ended IS NULL' : ''
    const kind = registryHasColumn(db, 'kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
    for (const r of db.prepare(`SELECT session_id, agent_id FROM session_registry WHERE agent_id != '' AND stopped_at IS NULL${ended}${kind}`).all() as Array<{ session_id: string; agent_id: string }>) {
      const k = laneKey(r.session_id, r.agent_id)
      const mine = scope.own.includes(r.session_id) && !scope.carriedAway.lanes.has(k)
      if (mine || scope.carriedIn.lanes.has(k)) lanes.push(k)
    }
  }
  return { tasks, lanes }
}

/** A link with what it carries now, for a walked edge (a branch at its
 *  start, an event fork at the event that followed, an upgrade). */
export function withCarried(db: RegistryHandle, link: ForkLink): ForkLink {
  return walksFork(link) ? { ...link, carried: carriedAt(db, link.origin) } : link
}

/** Whether any of what a link carried is still open. */
export function carriesOpenWork(db: RegistryHandle, link: ForkLink): boolean {
  const c = link.carried
  if (!c) return false
  if (c.tasks.length > 0 && hasLaunches(db)) {
    const q = db.prepare('SELECT 1 FROM workflow_launches WHERE task_id = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1')
    if (c.tasks.some((t) => q.get(t) !== undefined)) return true
  }
  if (c.lanes.length > 0 && hasRegistry(db)) {
    const ended = registryHasColumn(db, 'ended') ? ' AND ended IS NULL' : ''
    const q = db.prepare(`SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ? AND stopped_at IS NULL${ended} LIMIT 1`)
    if (c.lanes.some((l) => { const [s, a] = l.split('\u0000'); return q.get(s, a) !== undefined })) return true
  }
  return false
}

/** Whether a session's conversation crosses a walked fork edge (its chain
 *  through forks is longer than its /clear line). */
export function crossesFork(db: RegistryHandle, sessionId: string, chain: readonly string[]): boolean {
  return chain.length > clearLineOf(db, sessionId).length
}

/** N-D: a lane in a session's reading scope: registered in its /clear line
 *  and not carried away, or carried in. Used only where the conversation
 *  crosses a fork (crossesFork), so a session with none reads as before. */
export function laneInScope(scope: WorkScope, session: string, agent: string): boolean {
  const k = laneKey(session, agent)
  return scope.carriedIn.lanes.has(k) || (scope.own.includes(session) && !scope.carriedAway.lanes.has(k))
}
