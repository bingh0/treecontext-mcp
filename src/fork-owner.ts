/**
 * Owner resolution (D904): after a fork's link moved the origin's open work
 * (fork-move.ts), an event that still comes under the ORIGINAL's id (a hook
 * run that began before the /branch, a row staged before it and drained
 * after, an event held through an outage and replayed after) is the
 * owner's: the session whose id is on the row now. One function, applied
 * at the three entry paths: the hook entry (server/hook-dispatch.ts), the
 * staging drain's stamping (server/ingestion.ts) and the held replay
 * (hooks/door-replay.ts).
 *
 * The rule, in order:
 *  1. a subagent row registered under (session, agent): that session;
 *  2. a subagent a link moved from this session (or from a session it
 *     was moved to before): the session holding its row now;
 *  3. a task of a launch: the session on the launch row now;
 *  4. RE-HOMING: an event of a session whose open work a link moved,
 *     made before that fork started (a start or a launch of the original
 *     held through an outage, landing after the move), is the fork's: the
 *     subagent or launch it starts is registered under the fork, as it
 *     would have been moved had it landed in time. An event made after
 *     the fork started is the original's own (a /resume of it).
 * Otherwise the session itself. A session with no fork resolves to
 * itself without a read past the link rows (none exist).
 */
import { forksOf, movedNow } from './persistence/fork-links.js'
import { hasRegistry, type RegistryHandle } from './persistence/session-registry.js'

export interface OwnerQuery {
  sessionId: string
  agentId?: string | null
  taskId?: string | null
  /** The moment the event was made (a held event's recorded moment); a
   *  live hook's is now. */
  at?: number
}

const MAX_HOPS = 64

/** The session that owns what the event names (the rule above). */
export function ownerOf(db: RegistryHandle, q: OwnerQuery): string {
  const s = q.sessionId
  const agent = typeof q.agentId === 'string' && q.agentId !== '' ? q.agentId : null
  const task = typeof q.taskId === 'string' && q.taskId !== '' ? q.taskId : null
  if (agent === null && task === null) return s
  try {
    if (agent !== null && hasRegistry(db)) {
      if (db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agent) !== undefined) return s
      const moved = movedOwner(db, s, (m) => m.lanes.some((l) => l.agent === agent))
      if (moved !== null) return moved
    }
    if (task !== null) {
      const r = db.prepare('SELECT session_id FROM workflow_launches WHERE task_id = ?').get(task) as { session_id: string | null } | undefined
      if (r?.session_id) return r.session_id
    }
    return rehomed(db, s, q.at) ?? s
  } catch {
    return s
  }
}

/** The session a link moved what `pred` names to, from `s`, followed on
 *  (a second branch moves it again); null where none did. */
function movedOwner(db: RegistryHandle, s: string, pred: (m: NonNullable<ReturnType<typeof movedNow>>, from: string) => boolean): string | null {
  let cur = s
  let found: string | null = null
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const next = forksOf(db, cur).find((f) => {
      const m = movedNow(f.link)
      return m !== null && pred(m, cur)
    })
    if (next === undefined) break
    found = next.session
    cur = next.session
  }
  return found
}

/** RE-HOMING: the fork that took this session's work, where the event was
 *  made before that fork started; the newest such, followed on. */
function rehomed(db: RegistryHandle, s: string, at: number | undefined): string | null {
  if (at === undefined) return null
  let cur = s
  let found: string | null = null
  for (let hops = 0; hops < MAX_HOPS; hops++) {
    const next = forksOf(db, cur).filter((f) => movedNow(f.link) !== null && at < (f.link.startedAt ?? f.link.at)).at(-1)
    if (next === undefined) break
    found = next.session
    cur = next.session
  }
  return found
}
