/**
 * A fork linked after its start (D887, D888; forks.ts, persistence/fork-links.ts),
 * read by the hook dispatcher before the event's own hook runs, so that hook
 * finds the fork's chain as the link leaves it:
 *  - a fork whose start the journal saw but whose origin it did not know
 *    (a marker beside the store says so, written at its start): its
 *    transcript is read again at each of its events (every event carries
 *    its path), and the first that names the session it was copied from
 *    links it as a copy, which takes nothing (D887);
 *  - such a fork, or a session whose start the journal never saw (an
 *    install from before the fork's start was wired: its client's process
 *    marker still names another session, and the registry holds no
 *    registration of it), is linked at the first of its events that names
 *    a subagent or a task of another session (D888). A subagent's event and
 *    a workflow's notification name work to follow, and the edge is walked
 *    from then; a list of background tasks naming a task is evidence of the
 *    origin only. A session whose start was never seen is registered then,
 *    with no start recorded, and its client's process marker rewritten, so
 *    its agent's own writes and a later /clear are its own from that event.
 * A session holding a worker's ticket is never a fork (D888): its client id
 * is linked to its trusted lane instead (linkWorkerClientSession). Never on
 * Codex CLI or Antigravity CLI (D875). The retry is bounded
 * (FORK_RETRY_*), and a session that is no fork, or a fork linked for good,
 * costs a stat and one small file read, no database open. Best effort: a store that cannot be read at once
 * leaves the event to its hook, linked by a later one.
 */
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { dbg } from '../debug.js'
import { openHookDb, resolveDbPath } from './shared.js'
import { isCodexHook } from './hook-client.js'
import { ticketTextIn, trustedWorkerLane } from '../ticket.js'
import { hasLegColumns, linkClientSession, WORKER_AGENT_ID } from '../persistence/leg-registry.js'
import { readSessionBeacon, writeSessionBeacon, sessionsDir } from '../session-beacon.js'
import { readPendingLines, heldEventOfLine } from '../persistence/held-events.js'
import { forkLinkOf, type ForkLink } from '../persistence/fork-links.js'
import { recordForkLinkMoving } from '../fork-move.js'
import { ownerOf } from '../fork-owner.js'
import { walksFork } from '../persistence/fork-links.js'
import { originFromTranscript, isWorkerSession, transcriptSign, forkStartLine } from '../forks.js'
import { hasRegistry, registerSelf, registryChainOf } from '../persistence/session-registry.js'
import { listedWorkflowTasksOf, taskNotificationOf, workflowLaunchOf } from '../workflow-runs.js'
import { gitSelfOf } from './git-self.js'
import { maxSupportedVersion } from '../persistence/migrations/index.js'
import { recordSessionProcess, inImmediate } from '../session-ends.js'

/** The budget the link may wait for the store: the event's own hook comes next. */
const FORK_EVENT_TIMEOUT_MS = 400

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128)

/** The marker beside the store that a fork is not linked for good yet. */
export function forkPendingPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-pending-${safeName(sessionId)}`)
}

/**
 * What the marker holds: why the fork's later events look again (`unknown`:
 * its origin is not known; `list`: linked by a list alone, waiting for an
 * event that names work to follow), and how often its transcript was read
 * again, when first and last (ms).
 */
export interface ForkPending { kind: 'unknown' | 'list'; reads: number; first: number; last: number }

/**
 * The transcript retry's bound (round two, the cost of the pre-step): a fork
 * whose origin is not known has its transcript read again at its first
 * FORK_RETRY_EAGER events, then at most once every FORK_RETRY_EVERY_MS, and
 * not after FORK_RETRY_MAX reads in all. Past that bound only an event that
 * carries a workflow's notification or a list naming tasks opens the store
 * for it (D888's event rule), and every other event of it costs one small
 * file read and no database open.
 */
export const FORK_RETRY_EAGER = 5
export const FORK_RETRY_EVERY_MS = 60_000
export const FORK_RETRY_MAX = 25

/** Mark a fork its later events look at again. */
export function markForkPending(dbPath: string, sessionId: string, kind: ForkPending['kind'] = 'unknown', prior?: ForkPending): void {
  try {
    mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 })
    const now = Date.now()
    const m: ForkPending = prior ?? { kind, reads: 0, first: now, last: 0 }
    writeFileSync(forkPendingPath(dbPath, sessionId), JSON.stringify({ ...m, kind }), { mode: 0o600 })
  } catch (err) {
    dbg('hook:fork', 'the marker of a fork not linked yet could not be written — no later event looks for it', { error: err instanceof Error ? err.message : String(err) })
  }
}

function readPending(dbPath: string, sessionId: string): ForkPending | null {
  let text: string
  try { text = readFileSync(forkPendingPath(dbPath, sessionId), 'utf8') } catch { return null }
  try {
    const o = JSON.parse(text) as Partial<ForkPending>
    return { kind: o.kind === 'list' ? 'list' : 'unknown', reads: typeof o.reads === 'number' ? o.reads : 0, first: typeof o.first === 'number' ? o.first : 0, last: typeof o.last === 'number' ? o.last : 0 }
  } catch { return { kind: 'unknown', reads: 0, first: 0, last: 0 } }
}

/** How many events of a session no marker names may open the store when
 *  they name only a subagent (F9). */
export const FORK_UNSEEN_CHECKS = 20

function checkedPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-checked-${safeName(sessionId)}`)
}
function readChecked(dbPath: string, sessionId: string): 'known' | number | null {
  try {
    const t = readFileSync(checkedPath(dbPath, sessionId), 'utf8').trim()
    return t === 'known' ? 'known' : Number.isFinite(Number(t)) ? Number(t) : null
  } catch { return null }
}
function writeChecked(dbPath: string, sessionId: string, v: 'known' | number): void {
  try { mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 }); writeFileSync(checkedPath(dbPath, sessionId), String(v), { mode: 0o600 }) } catch { /* looked up again */ }
}

/** Whether a transcript retry is due under the bound. */
export function transcriptRetryDue(m: ForkPending, now: number): boolean {
  if (m.reads >= FORK_RETRY_MAX) return false
  return m.reads < FORK_RETRY_EAGER || now - m.last >= FORK_RETRY_EVERY_MS
}

/** The marker beside the store that a ticketed session's client id is linked to its lane. */
function workerLinkedPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `worker-linked-${safeName(sessionId)}`)
}

/** The pre-step's markers of a session, removed at its end or when a
 *  start finds it gone (F9's caveat). */
export function forgetForkMarkers(dbPath: string, sessionId: string): void {
  for (const p of [forkPendingPath(dbPath, sessionId), checkedPath(dbPath, sessionId), workerLinkedPath(dbPath, sessionId), forkTellPath(dbPath, sessionId)]) rmSync(p, { force: true })
}

/** The marker beside the store that a session's open work may have been
 *  moved to a fork (D904): written where a link that takes work is recorded
 *  and, as a hint, at every end given the reason "resume" (a /branch ends
 *  its original so). Only an event of a marked session opens the store to
 *  resolve its owner (fork-owner.ts); kept past the session's end, since
 *  the events it exists for come after it. */
function movedFromPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-moved-from-${safeName(sessionId)}`)
}
export function markMovedFrom(dbPath: string, sessionId: string): void {
  try { mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 }); writeFileSync(movedFromPath(dbPath, sessionId), '', { mode: 0o600 }) } catch { /* its late events act under its own id */ }
}

/**
 * D905: a fork told at its start that its origin is not known, and linked
 * later, is told the line its start would have been told ONCE, at the first
 * event whose hook can add it to the agent's context (UserPromptSubmit;
 * linked at another, it waits for the next prompt). The marker holds nothing:
 * the line is composed from the link when it is told.
 */
function forkTellPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-tell-${safeName(sessionId)}`)
}
export function markForkTell(dbPath: string, sessionId: string): void {
  try { mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 }); writeFileSync(forkTellPath(dbPath, sessionId), '', { mode: 0o600 }) } catch { /* not told */ }
}
/** Whether the line is still to be told, taking the marker away (told once). */
export function takeForkTell(dbPath: string, sessionId: string): boolean {
  const p = forkTellPath(dbPath, sessionId)
  if (!existsSync(p)) return false
  try { rmSync(p, { force: true }) } catch { return false }
  return true
}

/** D905: the line a fork linked after its start is told once, where the
 *  marker says it is still to be told: the line forkStartLine composes
 *  from its link now, a copy's naming the original's runs still open. */
export function forkTellLineOf(dbPath: string, sessionId: string): string | null {
  if (!takeForkTell(dbPath, sessionId)) return null
  try {
    const db = openHookDb(dbPath, { timeoutMs: FORK_EVENT_TIMEOUT_MS })
    try {
      const link = forkLinkOf(db, sessionId)
      if (link === null || link.origin === null) return null
      let stays: string[] = []
      if (link.kind === 'copy') {
        const line = registryChainOf(db, link.origin)
        try {
          stays = (db.prepare(`SELECT DISTINCT run FROM workflow_launches WHERE session_id IN (${line.map(() => '?').join(', ')}) AND ended_at IS NULL AND unlisted_at IS NULL ORDER BY launched_at`).all(...line) as Array<{ run: string }>).map((r) => r.run)
        } catch { stays = [] }
      }
      return forkStartLine(link, stays)
    } finally { db.close() }
  } catch { return null }
}

/** A write of the pre-step: its own immediate transaction, or the caller's
 *  where one is open (the held replay's, Argon 7). */
function inWrite<T>(db: DatabaseType, fn: () => T): T {
  return (db as unknown as { isTransaction?: boolean }).isTransaction === true ? fn() : inImmediate(db, fn)
}

/** The task a UserPromptSubmit's workflow notification names, or null. */
function notifiedTaskOf(input: Record<string, unknown>): string | null {
  return input['hook_event_name'] === 'UserPromptSubmit' ? taskNotificationOf(input['prompt'])?.taskId ?? null : null
}

/**
 * Owner resolution at the hook entry (D904): an event under a session whose
 * open work a link may have moved, naming a subagent or a task, acts as the
 * session that owns it now (fork-owner.ts): its `session_id` is rewritten
 * before its hook reads it. Every other event costs one file check.
 */
export function ownerAtEntry(input: Record<string, unknown>): void {
  try {
    const sessionId = input['session_id']
    if (typeof sessionId !== 'string' || sessionId === '') return
    const agentId = typeof input['agent_id'] === 'string' && input['agent_id'] !== '' ? input['agent_id'] : null
    const taskId = notifiedTaskOf(input)
    if (agentId === null && taskId === null) return
    const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    if (!existsSync(movedFromPath(dbPath, sessionId))) return
    const db = openHookDb(dbPath, { timeoutMs: FORK_EVENT_TIMEOUT_MS })
    try {
      const owner = ownerOf(db, { sessionId, agentId, taskId })
      if (owner !== sessionId) {
        input['session_id'] = owner
        dbg('hook:fork', 'an event under the original\'s id acts as the session that owns its work now', { from: sessionId, owner })
      }
    } finally { db.close() }
  } catch (err) {
    dbg('hook:fork', 'the owner could not be resolved — the event acts under its own id', { error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * The held replay's pre-step (Argon 7): the fork link an event shows,
 * linked on the replay's own connection inside its transaction, then the
 * event's owner resolved with its recorded moment (re-homing, fork-owner.ts):
 * a start or a launch of the original made before the fork started lands
 * under the fork. The client's process and its marker are never touched
 * here (the replay runs in the server's process).
 */
export function forkPreStepAtReplay(db: DatabaseType, dbPath: string, input: Record<string, unknown>, at: number): void {
  try {
    const sessionId = input['session_id']
    if (typeof sessionId !== 'string' || sessionId === '' || isCodexHook()) return
    const named = namedBy(input)
    if (named.agent !== null || named.notified !== null || named.listed.length > 0) {
      const pending = readPending(dbPath, sessionId)
      try { linkOn(db, dbPath, sessionId, input, named, { pending: pending !== null, retry: false, cwd: typeof input['cwd'] === 'string' ? input['cwd'] : undefined, replay: true, at }) } catch (err) {
        dbg('hook:fork', 'a replayed event could not link its fork — a later event may', { error: err instanceof Error ? err.message : String(err) })
      }
    }
    const owner = ownerOf(db, { sessionId, agentId: named.agent, taskId: named.notified ?? taskLaunchedBy(input), at })
    if (owner !== sessionId) input['session_id'] = owner
  } catch (err) {
    dbg('hook:fork', 'the owner of a replayed event could not be resolved — it acts under its own id', { error: err instanceof Error ? err.message : String(err) })
  }
}

/** The task a Workflow tool's call launched, from its PostToolUse, or null. */
function taskLaunchedBy(input: Record<string, unknown>): string | null {
  if (input['hook_event_name'] !== 'PostToolUse') return null
  return workflowLaunchOf(input['tool_name'], input['tool_response'])?.taskId ?? null
}

/** How a ticketed session's client id is linked to its lane when its start never reached the journal. */
export const LINKED_BY_FIRST_EVENT = "its first event to reach the journal (its start never did)"

/**
 * D888: a session holding a worker's ticket is never a fork. Where its lane
 * is one the ticket door registered and the ticket matches (trustedWorkerLane),
 * its client session id is linked to that lane at its first event, as its
 * start would have linked it, so the journal reads it as the worker of its
 * run whether or not its start was seen; once linked, a marker beside the
 * store keeps the next events from opening the store for it.
 */
function linkWorkerClientSession(dbPath: string, sessionId: string): void {
  if (existsSync(workerLinkedPath(dbPath, sessionId))) return
  const db = openHookDb(dbPath, { timeoutMs: FORK_EVENT_TIMEOUT_MS })
  try {
    // N-E: a ticket this store holds no worker for (a stale one, or another
    // store's) is looked up once too: the marker below says so for good.
    // Argon 15B: a store whose schema has no worker lanes yet links nothing
    // and writes no marker, so its next event (after the upgrade) looks again.
    if (!hasLegColumns(db)) return
    const lane = trustedWorkerLane(db)
    if (lane !== null) linkClientSession(db, { sessionId: lane, agentId: WORKER_AGENT_ID }, sessionId, { linkedBy: LINKED_BY_FIRST_EVENT, at: Date.now() / 1000 })
  } finally { db.close() }
  try { mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 }); writeFileSync(workerLinkedPath(dbPath, sessionId), '', { mode: 0o600 }) } catch { /* looked up again at its next event */ }
}

/** What an event names of a session's work: a subagent, a workflow's
 *  notification (both work to follow), a list's tasks (evidence only). */
interface Named { agent: string | null; notified: string | null; listed: string[] }

function namedBy(input: Record<string, unknown>): Named {
  const agent = typeof input['agent_id'] === 'string' && input['agent_id'] !== '' ? input['agent_id'] : null
  const notified = input['hook_event_name'] === 'UserPromptSubmit' ? taskNotificationOf(input['prompt'])?.taskId ?? null : null
  return { agent, notified, listed: listedWorkflowTasksOf(input) ?? [] }
}

/** The session of another session's work an event names, and whether it
 *  is work to follow; null where it names none of another session's. */
function workNamed(db: DatabaseType, sessionId: string, n: Named): { session: string; follow: boolean; what: string } | null {
  const own = new Set(registryChainOf(db, sessionId))
  const other = (s: string | undefined): s is string => typeof s === 'string' && s !== '' && !own.has(s) && !isWorkerSession(db, s)
  const launches = (() => { try { return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get() !== undefined } catch { return false } })()
  if (n.agent !== null && hasRegistry(db)) {
    const r = db.prepare("SELECT session_id FROM session_registry WHERE agent_id = ? AND session_id != ? ORDER BY started_at DESC LIMIT 1").get(n.agent, sessionId) as { session_id: string } | undefined
    if (other(r?.session_id)) return { session: r.session_id, follow: true, what: `the subagent ${n.agent}` }
  }
  if (n.notified !== null && launches) {
    const r = db.prepare('SELECT session_id FROM workflow_launches WHERE task_id = ? AND session_id != ? ORDER BY launched_at DESC LIMIT 1').get(n.notified, sessionId) as { session_id: string } | undefined
    if (other(r?.session_id)) return { session: r.session_id, follow: true, what: `the task ${n.notified} (a workflow's notification)` }
  }
  if (n.listed.length > 0 && launches) {
    const r = db.prepare(`SELECT session_id, task_id FROM workflow_launches WHERE task_id IN (${n.listed.map(() => '?').join(', ')}) AND session_id != ? ORDER BY launched_at DESC LIMIT 1`).get(...n.listed, sessionId) as { session_id: string; task_id: string } | undefined
    if (other(r?.session_id)) return { session: r.session_id, follow: false, what: `the task ${r.task_id} (its list of background tasks)` }
  }
  return null
}

/** Link the event's session as a fork where its event shows where it came from. */
export function linkForkAtEvent(input: Record<string, unknown>): void {
  try {
    if (isCodexHook()) return
    const sessionId = input['session_id']
    if (typeof sessionId !== 'string' || sessionId === '') return
    const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : undefined
    const dbPath = resolveDbPath(cwd)
    if (!existsSync(dbPath)) return
    // A worker's ticket wins before any fork rule looks (D888, D295).
    if (ticketTextIn(process.env) !== null) { linkWorkerClientSession(dbPath, sessionId); return }
    const pending = readPending(dbPath, sessionId)
    const named = namedBy(input)
    let retry = false
    if (pending === null) {
      // The common case, no store opened: a session whose start this
      // client's process marker names, or an event that names nothing.
      let seen = false
      try { seen = readSessionBeacon(dbPath, process.ppid)?.cc_session_id === sessionId } catch { seen = false }
      if (seen) return
      if (named.agent === null && named.notified === null && named.listed.length === 0) return
      // F9: a session the marker does not name (an install from before
      // D251, every event after a visit to the agents screen, a late stop
      // after a /clear) is looked up once; one the store knows is noted so
      // and never looked up again, and one it does not is looked up at no
      // more than FORK_UNSEEN_CHECKS events naming only a subagent.
      const checked = readChecked(dbPath, sessionId)
      if (checked === 'known') return
      if (typeof checked === 'number' && checked >= FORK_UNSEEN_CHECKS && named.notified === null && named.listed.length === 0) return
      writeChecked(dbPath, sessionId, typeof checked === 'number' ? checked + 1 : 1)
    } else {
      retry = pending.kind === 'unknown' && transcriptRetryDue(pending, Date.now())
      const strong = named.notified !== null || named.listed.length > 0
      // A list-linked fork looks for work to follow at events that name some;
      // an unknown one past its retry bound only at a notification or a list.
      if (pending.kind === 'list' ? (named.agent === null && !strong) : (!retry && !strong)) return
      if (retry) markForkPending(dbPath, sessionId, pending.kind, { ...pending, reads: pending.reads + 1, last: Date.now() })
    }
    const db = openHookDb(dbPath, { timeoutMs: FORK_EVENT_TIMEOUT_MS })
    try { linkOn(db, dbPath, sessionId, input, named, { pending: pending !== null, retry, cwd }) } finally { db.close() }
  } catch (err) {
    dbg('hook:fork', 'the event could not be read for a fork\'s link — a later event may link it', { error: err instanceof Error ? err.message : String(err) })
  }
}

function linkOn(db: DatabaseType, dbPath: string, sessionId: string, input: Record<string, unknown>, named: Named, o: { pending: boolean; retry: boolean; cwd: string | undefined; replay?: boolean; at?: number }): void {
  const at = o.at ?? Date.now() / 1000
  const link = forkLinkOf(db, sessionId)
  const event = String(input['hook_event_name'] ?? 'an event')
  const registered = (): boolean => hasRegistry(db) && db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId) !== undefined
  // Argon 9.3: the link is read again inside the write and the write
  // dropped where another writer changed it since (a concurrent upgrade by
  // the original's end): the next event looks again.
  const unchanged = (): boolean => JSON.stringify(forkLinkOf(db, sessionId)) === JSON.stringify(link)
  const record = (next: ForkLink, more?: () => void): boolean => inWrite(db, () => {
    if (!unchanged()) return false
    recordForkLinkMoving(db, sessionId, next)
    more?.()
    return true
  })
  const tookWork = (next: ForkLink): void => { if (walksFork(next)) markMovedFrom(dbPath, next.origin) }
  if (link !== null && (link.kind === 'branch' || link.kind === 'copy' || (link.kind === 'event' && link.followed === true))) {
    // F5: a late link whose registration did not land is mended here.
    if (link.start === 'not seen' && !registered()) { registerLate(db, dbPath, sessionId, at, o.cwd, o.replay === true); return }
    if (o.pending) rmSync(forkPendingPath(dbPath, sessionId), { force: true })
    return
  }
  // A session whose start was never seen: one the registry knows (its
  // start was seen, its process marker since rewritten by another start) is
  // no fork of an unseen start; nor is a session a /clear started (Argon
  // 15A: its link, or its start still waiting beside the store after an
  // outage, says so).
  if (link === null && !o.pending && (registered() || clearStarted(db, dbPath, sessionId))) { writeChecked(dbPath, sessionId, 'known'); return }
  if (link === null && isWorkerSession(db, sessionId)) return
  // The transcript, read again at its event under the bound (D887, F7): only
  // for a fork whose start the journal saw (an unseen start is linked by its
  // events). Its provenance row calling it a branch makes it one, moving
  // what the original has open now; else it is a copy.
  if (link !== null && link.kind === 'unknown' && link.start === 'seen' && o.retry) {
    const read = originFromTranscript(input['transcript_path'], sessionId)
    if (read.origin !== null && !isWorkerSession(db, read.origin)) {
      const branch = read.via === 'branch'
      const next: ForkLink = ({
        ...link, origin: read.origin, kind: branch ? 'branch' : 'copy', at,
        ...(read.via !== undefined ? { via: read.via } : {}), ...(read.carriedNamed !== undefined ? { disagrees: `its carried rows name ${read.carriedNamed}` } : {}),
        sign: transcriptSign(read, event),
        ...(branch ? { upgraded: `at ${new Date(at * 1000).toISOString()}, from a fork whose origin was not known, when its transcript's provenance row named it a branch at its event ${event}` } : {}),
      })
      if (record(next)) {
        tookWork(next)
        rmSync(forkPendingPath(dbPath, sessionId), { force: true })
        // D905: the line its start would have told it, told once at the
        // first event that can add it (UserPromptSubmit).
        markForkTell(dbPath, sessionId)
      }
      return
    }
  }
  const work = workNamed(db, sessionId, named)
  if (work === null) return
  const origin = work.session
  if (link !== null && link.kind === 'event') {
    // Linked already by a list (evidence only): this event names work to
    // follow; the link takes what the origin has open now.
    if (work.follow && link.origin === origin) {
      const next: ForkLink = { ...link, followed: true }
      if (record(next)) { tookWork(next); rmSync(forkPendingPath(dbPath, sessionId), { force: true }) }
    }
    return
  }
  const startSeen = link !== null
  // The transcript, as corroboration only (an unseen start is linked by its
  // events): the client's word `via` and, where it names another session,
  // the disagreement.
  const read = originFromTranscript(input['transcript_path'], sessionId)
  const next: ForkLink = ({
    origin, kind: 'event', at, start: startSeen ? 'seen' : 'not seen',
    ...(link?.startedAt !== undefined ? { startedAt: link.startedAt } : {}),
    ...(work.follow ? { followed: true } : {}),
    ...(read.via !== undefined ? { via: read.via } : {}),
    ...(read.origin !== null && read.origin !== origin ? { disagrees: `its transcript names ${read.origin}` } : {}),
    sign: `its event ${event} named ${work.what} of session ${work.session}`,
  })
  // F5: the link and the registration of a session whose start was never
  // seen land together, or neither does; the marker and the process marker
  // change only after they have.
  if (!record(next, () => { if (!startSeen && hasRegistry(db)) registerSelf(db, sessionId, gitSelfOf(o.cwd ?? process.cwd()), at, maxSupportedVersion) })) return
  tookWork(next)
  // Linked by a list alone (evidence of the origin only): its later events
  // still look for work of the origin they name, to follow it then.
  if (work.follow) rmSync(forkPendingPath(dbPath, sessionId), { force: true })
  else markForkPending(dbPath, sessionId, 'list')
  if (startSeen && link?.kind === 'unknown') markForkTell(dbPath, sessionId)
  if (!startSeen && o.replay !== true) afterLateRegistration(db, dbPath, sessionId, o.cwd)
  dbg('hook:fork', 'fork linked at an event', { session: sessionId, origin, follow: work.follow, startSeen })
}

/** Argon 15A: a session a /clear started (its link in the store, or its
 *  start still waiting beside the store after an outage) is never read as
 *  a fork whose start was not seen. */
function clearStarted(db: DatabaseType, dbPath: string, sessionId: string): boolean {
  try {
    if (db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(`session_chain:${sessionId}`) !== undefined) return true
  } catch { /* no store_config */ }
  try {
    for (const line of readPendingLines(dbPath)) {
      const e = heldEventOfLine(line)
      if (e?.sessionId === sessionId && e.door?.hook === 'session-start') return true
    }
  } catch { /* nothing waits */ }
  return false
}

/** A session whose start was never seen registered late (F5's mending). */
function registerLate(db: DatabaseType, dbPath: string, sessionId: string, at: number, cwd: string | undefined, replay: boolean): void {
  if (!hasRegistry(db)) return
  inWrite(db, () => registerSelf(db, sessionId, gitSelfOf(cwd ?? process.cwd()), at, maxSupportedVersion))
  if (!replay) afterLateRegistration(db, dbPath, sessionId, cwd)
}

/** D888: after a late registration, the session's client process and the
 *  process marker its agent's own writes and a later /clear read. */
function afterLateRegistration(db: DatabaseType, dbPath: string, sessionId: string, cwd: string | undefined): void {
  try { recordSessionProcess(db, sessionId, process.ppid) } catch { /* never found gone, then */ }
  try { writeSessionBeacon(dbPath, process.ppid, sessionId, cwd ?? process.cwd(), { rewrite: true }) } catch (err) {
    dbg('hook:fork', 'the client\'s process marker could not be rewritten — its writes stay with the session it last started', { error: err instanceof Error ? err.message : String(err) })
  }
}
