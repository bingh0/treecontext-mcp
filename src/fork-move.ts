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
import { recordForkLink, forkLinkOf, movedNow, walksFork, dropForkLink, type ForkLink, type MovedSet } from './persistence/fork-links.js'
import { hasRegistry, hasCarrier, heldBySql, lineHolderOf, registryChainOf, registryHasColumn, CARRIER_COLUMN, type RegistryHandle } from './persistence/session-registry.js'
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
      const moved = moveOpenWork(db, sessionId, next.origin, moveBoundOf(db, next), next.at)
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

/**
 * The moment the fork took its origin's work, which bounds the move (K3):
 * the fork's start where the journal saw it; else (an install from before
 * the fork's start was wired) the original's end given the reason
 * "resume" (the /branch) before the link, else its last start again before
 * the link; the link's own recording moment only where neither is known.
 * Work the original started after it, once resumed, is never moved.
 */
export function moveBoundOf(db: RegistryHandle, link: ForkLink): number {
  if (link.startedAt !== undefined) return link.startedAt
  if (link.origin === null) return link.at
  try {
    const end = db.prepare("SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ? AND json_extract(payload, '$.reason') = 'resume' AND received_at <= ? ORDER BY received_at DESC LIMIT 1")
      .get(link.origin, link.at) as { received_at: number } | undefined
    if (end !== undefined) return end.received_at
  } catch { /* no held events */ }
  try {
    if (registryHasColumn(db, 'resumed_at')) {
      const r = db.prepare("SELECT resumed_at FROM session_registry WHERE session_id = ? AND agent_id = ''").get(link.origin) as { resumed_at: number | null } | undefined
      if (typeof r?.resumed_at === 'number' && r.resumed_at <= link.at) return r.resumed_at
    }
  } catch { /* none */ }
  return link.at
}

/** Move to `fork` what `origin`'s conversation had open by `bound` (the
 *  fork's start): the selection the module comment states. */
export function moveOpenWork(db: RegistryHandle, fork: string, origin: string, bound: number, at: number): MovedSet {
  const out: MovedSet = { at, tasks: [], lanes: [] }
  const line = registryChainOf(db, origin).filter((s) => s !== fork)
  if (line.length === 0) return out
  const runs = new Set<string>()
  // D966, D969: the fork takes what its origin holds (heldBySql: its own not
  // carried on, and the rows a /clear carried to it), never a row a /clear
  // carried to another session, nor the work an earlier session of the
  // origin's line began after its link, resumed elsewhere (R-9 of the second
  // outside review); a store below 050 reads the origin's /clear chain. A
  // moved row is the fork's own, carried only where the fork's own line has
  // moved on (lineHolderOf, as moveBack writes it; kept in the moved set, so
  // a link found wrong puts it back).
  const carrier = hasCarrier(db)
  const whose = carrier ? heldBySql() : `session_id IN (${inList(line.length)})`
  const whoseBind = carrier ? [origin, origin] : line
  const forkHolder = carrier ? lineHolderOf(db, fork) : null
  if (hasTable(db, 'workflow_launches')) {
    const rows = db.prepare(
      `SELECT task_id, session_id, run, launched_at, unlisted_at, unlisted_by${carrier ? `, ${CARRIER_COLUMN} AS carried` : ', NULL AS carried'} FROM workflow_launches
        WHERE ${whose} AND ended_at IS NULL AND launched_at <= ?`,
    ).all(...whoseBind, bound) as Array<{ task_id: string; session_id: string; run: string; launched_at: number; unlisted_at: number | null; unlisted_by: string | null; carried: string | null }>
    const set = db.prepare(`UPDATE workflow_launches SET session_id = ?${carrier ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE task_id = ? AND session_id = ?`)
    // Neon 6A: a launch a newer launch of its run passed over (the run was
    // relaunched by the fork's start) is no open work: the run's newest
    // launch by then decides.
    const newer = db.prepare('SELECT 1 FROM workflow_launches WHERE run = ? AND launched_at > ? AND launched_at <= ? LIMIT 1')
    for (const r of rows) {
      if (r.unlisted_at !== null && sessionStopNoticerOf(r.unlisted_by) !== null) continue
      if (newer.get(r.run, r.launched_at, bound) !== undefined) continue
      set.run(fork, ...(carrier ? [forkHolder] : []), r.task_id, r.session_id)
      out.tasks.push({ task: r.task_id, from: r.session_id, ...(r.carried !== null ? { carried: r.carried } : {}) })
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
  // Neon 6B: a lane of a moved run started after the fork's start is the
  // original's (a relaunch of the run after it was resumed). Finding 37:
  // so is one started again after it (its latest life, the bound the
  // Agent tool's lanes below are read by): it had stopped by the fork's
  // start, and its life now is the resumed original's.
  const ofRuns = lanesCol && runList.length > 0 ? `workflow_run IN (${inList(runList.length)}) AND stopped_at IS NULL AND ${life} <= ?` : '0'
  const liveTool = `${lanesCol ? 'workflow_run IS NULL AND ' : ''}stopped_at IS NULL${ended ? ' AND ended IS NULL' : ''} AND ${life} <= ?`
  const lanes = db.prepare(
    `SELECT session_id, agent_id${carrier ? `, ${CARRIER_COLUMN} AS carried` : ', NULL AS carried'} FROM session_registry
      WHERE ${whose} AND agent_id != ''${notWorker} AND (${ofRuns} OR (${liveTool}))`,
  ).all(...whoseBind, ...(lanesCol && runList.length > 0 ? [...runList, bound] : []), bound) as Array<{ session_id: string; agent_id: string; carried: string | null }>
  for (const l of lanes) {
    const merged = moveRow(db, l.session_id, l.agent_id, fork, at)
    out.lanes.push({ agent: l.agent_id, from: l.session_id, ...(merged ? { merged: true } : {}), ...(l.carried !== null ? { carried: l.carried } : {}) })
  }
  return out
}

/** Move one subagent row from `from` to `to`, merging where `to` already
 *  holds that agent id; true where it merged. */
export function moveRow(db: RegistryHandle, from: string, agentId: string, to: string, at: number = Date.now() / 1000): boolean {
  const there = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(to, agentId) as Record<string, unknown> | undefined
  // D966: the row moved is the receiving session's own, carried only where
  // that session's line has moved on at a /clear (lineHolderOf, R-9).
  const carrier = registryHasColumn(db, CARRIER_COLUMN)
  const holder = carrier ? lineHolderOf(db, to) : null
  if (there === undefined) {
    db.prepare(`UPDATE session_registry SET session_id = ?${carrier ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE session_id = ? AND agent_id = ?`).run(to, ...(carrier ? [holder] : []), from, agentId)
    return false
  }
  const here = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(from, agentId) as Record<string, unknown> | undefined
  if (here === undefined) return true
  const cols = Object.keys(there).filter((c) => c !== 'session_id' && c !== 'agent_id')
  // Neon 6C: the fork's row is the subagent's newer life: its end (or its
  // being live) stands, never the moved row's; its placement is the moved
  // row's where it had none, and then it waits no more and its rows are
  // restamped.
  // Neon 11 (second reading): the client's error of the settled life, and
  // a resume's moment, are that life's too.
  const life = new Set(['stopped_at', 'ended', 'noticed_at', 'noticed_by', 'reply', 'reply_at', 'client_error', 'resumed_at'])
  const gainedRun = there['workflow_run'] == null && here['workflow_run'] != null
  const merged = cols.map((c) => {
    if (c === CARRIER_COLUMN) return holder
    if (c === 'started_at' && typeof here[c] === 'number' && typeof there[c] === 'number') return Math.min(here[c] as number, there[c] as number)
    if (life.has(c)) return there[c] ?? null
    if (c === 'workflow_wait' && (there['workflow_run'] ?? here['workflow_run']) != null) return null
    if (c === 'workflow_restamp' && gainedRun) return at
    return there[c] ?? here[c] ?? null
  })
  db.prepare(`UPDATE session_registry SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE session_id = ? AND agent_id = ?`).run(...merged, to, agentId)
  db.prepare('DELETE FROM session_registry WHERE session_id = ? AND agent_id = ?').run(from, agentId)
  return true
}

/** D1157: a fork link found to be no fork (a /clear's start that came
 *  after the event its link was written at): exactly what it moved goes
 *  back, and the link goes whole, in one savepoint. */
export function unlinkForkFoundClear(db: RegistryHandle, fork: string): void {
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT fork_unlink')
  try {
    const moved = movedNow(forkLinkOf(db, fork))
    if (moved !== null) moveBack(db, fork, moved)
    dropForkLink(db, fork)
    exec('RELEASE fork_unlink')
  } catch (err) {
    try { exec('ROLLBACK TO fork_unlink'); exec('RELEASE fork_unlink') } catch { /* rolled back */ }
    throw err
  }
}

/** Move back exactly what a link moved, where the fork still holds it (a
 *  row merged at the move is one row now and stays with the fork). */
function moveBack(db: RegistryHandle, fork: string, moved: MovedSet): void {
  // Each row goes back to the session that held it (D966, D969): the one a
  // /clear had carried it to, else its own; and where that session's
  // conversation has since moved on at a /clear, to the holder of its line
  // now, as a row written then would be.
  const carrier = hasCarrier(db)
  const holderOf = (from: string, carried: string | undefined): string | null => {
    const held = carried ?? from
    const now = lineHolderOf(db, held) ?? held
    return now === from ? null : now
  }
  if (hasTable(db, 'workflow_launches')) {
    const set = db.prepare(`UPDATE workflow_launches SET session_id = ?${carrier ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE task_id = ? AND session_id = ?`)
    for (const t of moved.tasks) set.run(t.from, ...(carrier ? [holderOf(t.from, t.carried)] : []), t.task, fork)
  }
  if (!hasRegistry(db)) return
  for (const l of moved.lanes) {
    if (l.merged === true || l.returned !== undefined) continue
    const taken = db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ?').get(l.from, l.agent)
    if (taken === undefined) db.prepare(`UPDATE session_registry SET session_id = ?${carrier ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE session_id = ? AND agent_id = ?`).run(l.from, ...(carrier ? [holderOf(l.from, l.carried)] : []), fork, l.agent)
  }
}

/** C F-5: the one row of `agentId` that `holder` holds goes back to `to`,
 *  the session whose start after the link took the subagent up again
 *  (fork-owner.ts takenBackBy), and the moved set of the link at `fork`,
 *  which took it from `to`'s line, says so (`returned`), so a link found
 *  wrong later does not move it again. In one savepoint. */
export function takeBackAtStart(db: RegistryHandle, back: { holder: string; link: string }, to: string, agentId: string, at: number): void {
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT fork_take_back')
  try {
    moveRow(db, back.holder, agentId, to, at)
    const link = forkLinkOf(db, back.link)
    const moved = movedNow(link)
    if (link !== null && moved !== null) {
      const line = new Set(registryChainOf(db, to))
      const lanes = moved.lanes.map((l) => (l.agent === agentId && line.has(l.from) && l.returned === undefined ? { ...l, returned: { at, to } } : l))
      recordForkLink(db, back.link, { ...link, moved: { ...moved, lanes } })
    }
    exec('RELEASE fork_take_back')
  } catch (err) {
    try { exec('ROLLBACK TO fork_take_back'); exec('RELEASE fork_take_back') } catch { /* rolled back */ }
    throw err
  }
}

/** D904 re-homing: a start or a launch of the original made before the
 *  fork started and landing after the move is the fork's: its row is the
 *  fork's (registered there, or moved there on landing), and the link's
 *  moved set names it as from the original, so a link found wrong moves it
 *  back with the rest. */
export function noteRehomed(db: RegistryHandle, fork: string, from: string, item: { agent?: string; task?: string }): void {
  const link = forkLinkOf(db, fork)
  const moved = movedNow(link)
  if (link === null || moved === null) return
  if (item.task !== undefined && hasTable(db, 'workflow_launches')) {
    // R-9: carried on where the fork's own line has moved on at a /clear
    // (a launch of the origin held across the fork's life up to its /clear).
    const carrier = hasCarrier(db)
    db.prepare(`UPDATE workflow_launches SET session_id = ?${carrier ? `, ${CARRIER_COLUMN} = ?` : ''} WHERE task_id = ? AND session_id = ?`)
      .run(fork, ...(carrier ? [lineHolderOf(db, fork)] : []), item.task, from)
    if (!moved.tasks.some((t) => t.task === item.task)) moved.tasks.push({ task: item.task, from })
  }
  if (item.agent !== undefined && !moved.lanes.some((l) => l.agent === item.agent)) moved.lanes.push({ agent: item.agent, from })
  recordForkLink(db, fork, { ...link, moved })
}
