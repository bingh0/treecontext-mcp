/**
 * The re-key at the link (D904): ownership of open work is STORED, never
 * computed. When a fork is linked as one that takes its origin's work (a
 * branch, at its start, late under an old install, or by an upgrade; a
 * fork linked by an event once it followed its origin's work), one
 * transaction writes the link and moves to the fork what the origin's
 * conversation (its /clear line) had open:
 *  - each launch with no result (`workflow_launches.session_id`), except
 *    one already stopped with its session (D519: it stays as its stop left
 *    it), launched by the fork's start;
 *  - every subagent row (`session_registry` (session_id, agent_id)) of a
 *    moved run but one that ended by its own stop: a live lane, and one a
 *    list settled (a relist in the fork revives it, Argon 4), so a list or
 *    a relist of the run in the fork reaches them; and each live subagent
 *    of the Agent tool (no run) started by the fork's start. A lane that
 *    ended by its own stop is finished: it stays with the session its stop
 *    and summary were written in, where every reader of its outcome looks
 *    (subagent-endings.ts reads a lane's summary forward from its row's
 *    session). The lane's placement is on the row and moves with it.
 * Never moved: journal nodes, staging rows, held events, run-open and
 *   run-close rows, run-by rows (history: they stay under the id they were
 *   written with, and readers cross the link, fork-history-read.ts); the
 *   sessions' own rows; workers (their own sessions; their starters are
 *   looked up by agent id).
 * A row the fork already holds under the same agent id (an old install's
 * event registered it under the fork before the late link) is MERGED: one
 * row, each column the fork's where it has a value, else the moved one's,
 * the earlier start kept.
 * The link records the moved set (each task and agent by the session it
 * came from, and when): the run read's `launched_in` and `carried_into`
 * read it, and a link found wrong moves back exactly that set.
 * A copy, an unknown fork and an event link that followed nothing take
 * nothing.
 *
 * After the move, every action reads the row as it did before forks
 * (session-ends.ts, workflow-runs.ts, session-registry.ts: unchanged).
 */
import { recordForkLink, forkLinkOf, movedNow, walksFork, type ForkLink, type MovedSet } from './persistence/fork-links.js'
import { hasRegistry, registryChainOf, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'
import { sessionStopNoticerOf } from './subagent-endings.js'

const inList = (n: number): string => Array(n).fill('?').join(', ')

function hasTable(db: RegistryHandle, name: string): boolean {
  try { return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined } catch { return false }
}

/**
 * Record a fork's link, moving work as the link requires, in one savepoint
 * (a caller's transaction holds it all; with none, the savepoint is its
 * own transaction): the link that now takes its origin's work and did not
 * before moves the origin's open work to the fork; one that took work and
 * no longer does (found to be a copy, or to come from another session)
 * moves back exactly what it moved, and the link says so and when. A link
 * that took work from the same origin keeps the set it moved.
 */
export function recordForkLinkMoving(db: RegistryHandle, sessionId: string, next: ForkLink): ForkLink {
  if (next.origin === sessionId) return next
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT fork_move')
  try {
    const prior = forkLinkOf(db, sessionId)
    const had = movedNow(prior)
    const takes = walksFork(next)
    let link: ForkLink = next
    if (had !== null && prior !== null && (!takes || next.origin !== prior.origin)) {
      moveBack(db, sessionId, had)
      const why = !takes
        ? `the link was found to be ${next.kind === 'copy' ? 'a copy' : next.kind === 'unknown' ? 'a fork whose origin is not known' : 'one that takes nothing'} (${next.sign})`
        : `the link was found to come from session ${next.origin} (${next.sign})`
      link = { ...next, moved: { ...had, back: { at: next.at, why } } }
    } else if (had !== null && takes) {
      link = { ...next, moved: had }
    }
    if (takes && (had === null || next.origin !== prior?.origin)) {
      const moved = moveOpenWork(db, sessionId, next.origin, next.startedAt ?? next.at, next.at)
      // The newest move is the one the link holds; the earlier one moved
      // back is said in `upgraded` (the link says what happened and when).
      const back = link.moved?.back
      link = {
        ...next, moved,
        ...(back !== undefined ? { upgraded: `${next.upgraded !== undefined ? `${next.upgraded}; ` : ''}at ${new Date(back.at * 1000).toISOString()} the work moved earlier went back: ${back.why}` } : {}),
      }
    }
    recordForkLink(db, sessionId, link)
    exec('RELEASE fork_move')
    return link
  } catch (err) {
    try { exec('ROLLBACK TO fork_move'); exec('RELEASE fork_move') } catch { /* rolled back */ }
    throw err
  }
}

/** Move to `fork` what `origin`'s conversation had open by `bound` (the
 *  fork's start): the selection the module comment states. */
export function moveOpenWork(db: RegistryHandle, fork: string, origin: string, bound: number, at: number): MovedSet {
  const out: MovedSet = { at, tasks: [], lanes: [] }
  const line = registryChainOf(db, origin).filter((s) => s !== fork)
  if (line.length === 0) return out
  const runs = new Set<string>()
  if (hasTable(db, 'workflow_launches')) {
    const rows = db.prepare(
      `SELECT task_id, session_id, run, unlisted_by FROM workflow_launches
        WHERE session_id IN (${inList(line.length)}) AND ended_at IS NULL AND launched_at <= ?`,
    ).all(...line, bound) as Array<{ task_id: string; session_id: string; run: string; unlisted_by: string | null }>
    const set = db.prepare('UPDATE workflow_launches SET session_id = ? WHERE task_id = ? AND session_id = ?')
    for (const r of rows) {
      if (r.unlisted_by !== null && sessionStopNoticerOf(r.unlisted_by) !== null) continue
      set.run(fork, r.task_id, r.session_id)
      out.tasks.push({ task: r.task_id, from: r.session_id })
      runs.add(r.run)
    }
  }
  if (!hasRegistry(db)) return out
  const lanesCol = registryHasColumn(db, 'workflow_run')
  const ended = registryHasColumn(db, 'ended')
  const kind = registryHasColumn(db, 'kind')
  const life = registryHasColumn(db, 'resumed_at') ? 'COALESCE(resumed_at, started_at)' : 'started_at'
  const notWorker = kind ? " AND COALESCE(kind, '') != 'worker'" : ''
  const runList = [...runs]
  const ofRuns = lanesCol && runList.length > 0 ? `workflow_run IN (${inList(runList.length)}) AND stopped_at IS NULL` : '0'
  const liveTool = `${lanesCol ? 'workflow_run IS NULL AND ' : ''}stopped_at IS NULL${ended ? ' AND ended IS NULL' : ''} AND ${life} <= ?`
  const lanes = db.prepare(
    `SELECT session_id, agent_id FROM session_registry
      WHERE session_id IN (${inList(line.length)}) AND agent_id != ''${notWorker} AND (${ofRuns} OR (${liveTool}))`,
  ).all(...line, ...(lanesCol ? runList : []), bound) as Array<{ session_id: string; agent_id: string }>
  for (const l of lanes) {
    const merged = moveRow(db, l.session_id, l.agent_id, fork)
    out.lanes.push({ agent: l.agent_id, from: l.session_id, ...(merged ? { merged: true } : {}) })
  }
  return out
}

/** Move one subagent row from `from` to `to`, merging where `to` already
 *  holds that agent id; true where it merged. */
export function moveRow(db: RegistryHandle, from: string, agentId: string, to: string): boolean {
  const there = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(to, agentId) as Record<string, unknown> | undefined
  if (there === undefined) {
    db.prepare('UPDATE session_registry SET session_id = ? WHERE session_id = ? AND agent_id = ?').run(to, from, agentId)
    return false
  }
  const here = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(from, agentId) as Record<string, unknown> | undefined
  if (here === undefined) return true
  const cols = Object.keys(there).filter((c) => c !== 'session_id' && c !== 'agent_id')
  const merged = cols.map((c) => {
    if (c === 'started_at' && typeof here[c] === 'number' && typeof there[c] === 'number') return Math.min(here[c] as number, there[c] as number)
    return there[c] ?? here[c] ?? null
  })
  db.prepare(`UPDATE session_registry SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE session_id = ? AND agent_id = ?`).run(...merged, to, agentId)
  db.prepare('DELETE FROM session_registry WHERE session_id = ? AND agent_id = ?').run(from, agentId)
  return true
}

/** Move back exactly what a link moved, where the fork still holds it (a
 *  row merged at the move is one row now and stays with the fork). */
function moveBack(db: RegistryHandle, fork: string, moved: MovedSet): void {
  if (hasTable(db, 'workflow_launches')) {
    const set = db.prepare('UPDATE workflow_launches SET session_id = ? WHERE task_id = ? AND session_id = ?')
    for (const t of moved.tasks) set.run(t.from, t.task, fork)
  }
  if (!hasRegistry(db)) return
  for (const l of moved.lanes) {
    if (l.merged === true) continue
    const taken = db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(l.from, l.agent)
    if (taken === undefined) db.prepare('UPDATE session_registry SET session_id = ? WHERE session_id = ? AND agent_id = ?').run(l.from, fork, l.agent)
  }
}
