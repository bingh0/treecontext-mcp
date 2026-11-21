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
import { forkLinkOf, recordForkLink, type ForkLink } from '../persistence/fork-links.js'
import { originFromTranscript, isWorkerSession, transcriptSign } from '../forks.js'
import { hasRegistry, registerSelf, registryChainOf } from '../persistence/session-registry.js'
import { sessionsContinuing } from '../subagent-endings.js'
import { listedWorkflowTasksOf, taskNotificationOf } from '../workflow-runs.js'
import { gitSelfOf } from './git-self.js'
import { maxSupportedVersion } from '../persistence/migrations/index.js'
import { recordSessionProcess, inImmediate } from '../session-ends.js'
import { withCarried } from '../fork-scope.js'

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
  for (const p of [forkPendingPath(dbPath, sessionId), checkedPath(dbPath, sessionId), workerLinkedPath(dbPath, sessionId)]) rmSync(p, { force: true })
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
    const lane = hasLegColumns(db) ? trustedWorkerLane(db) : null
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

/** The session a fork came from, where the work it named was registered or
 *  launched in an earlier session of a /clear line: the newest session that
 *  continues it, other than the fork. */
function originOf(db: DatabaseType, session: string, fork: string): string {
  const line = sessionsContinuing(db, session).filter((s) => s !== fork)
  return line[line.length - 1] ?? session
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

function linkOn(db: DatabaseType, dbPath: string, sessionId: string, input: Record<string, unknown>, named: Named, o: { pending: boolean; retry: boolean; cwd: string | undefined }): void {
  const at = Date.now() / 1000
  const link = forkLinkOf(db, sessionId)
  const event = String(input['hook_event_name'] ?? 'an event')
  const registered = (): boolean => hasRegistry(db) && db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId) !== undefined
  if (link !== null && (link.kind === 'branch' || link.kind === 'copy' || (link.kind === 'event' && link.followed === true))) {
    // F5: a late link whose registration did not land is mended here.
    if (link.start === 'not seen' && !registered()) { registerLate(db, dbPath, sessionId, at, o.cwd); return }
    if (o.pending) rmSync(forkPendingPath(dbPath, sessionId), { force: true })
    return
  }
  // A session whose start was never seen: one the registry knows (its
  // start was seen, its process marker since rewritten by another start) is
  // no fork of an unseen start.
  if (link === null && !o.pending && registered()) { writeChecked(dbPath, sessionId, 'known'); return }
  if (link === null && isWorkerSession(db, sessionId)) return
  // The transcript, read again at its event under the bound (D887, F7): only
  // for a fork whose start the journal saw (an unseen start is linked by its
  // events). Its provenance row calling it a branch makes it one, carrying
  // what the original has open now; else it is a copy.
  if (link !== null && link.kind === 'unknown' && link.start === 'seen' && o.retry) {
    const read = originFromTranscript(input['transcript_path'], sessionId)
    if (read.origin !== null && !isWorkerSession(db, read.origin)) {
      const branch = read.via === 'branch'
      const next = withCarried(db, {
        ...link, origin: read.origin, kind: branch ? 'branch' : 'copy', at,
        ...(read.via !== undefined ? { via: read.via } : {}), ...(read.carriedNamed !== undefined ? { disagrees: `its carried rows name ${read.carriedNamed}` } : {}),
        sign: transcriptSign(read, event),
        ...(branch ? { upgraded: `at ${new Date(at * 1000).toISOString()}, from a fork whose origin was not known, when its transcript's provenance row named it a branch at its event ${event}` } : {}),
      })
      inImmediate(db, () => recordForkLink(db, sessionId, next))
      rmSync(forkPendingPath(dbPath, sessionId), { force: true })
      return
    }
  }
  const work = workNamed(db, sessionId, named)
  if (work === null) return
  const origin = originOf(db, work.session, sessionId)
  if (link !== null && link.kind === 'event') {
    // Linked already by a list (evidence only): this event names work to
    // follow; the edge carries what the origin has open now.
    if (work.follow && link.origin === origin) {
      inImmediate(db, () => recordForkLink(db, sessionId, withCarried(db, { ...link, followed: true })))
      rmSync(forkPendingPath(dbPath, sessionId), { force: true })
    }
    return
  }
  const startSeen = link !== null
  // The transcript, as corroboration only (an unseen start is linked by its
  // events): the client's word `via` and, where it names another session,
  // the disagreement.
  const read = originFromTranscript(input['transcript_path'], sessionId)
  const next: ForkLink = withCarried(db, {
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
  inImmediate(db, () => {
    recordForkLink(db, sessionId, next)
    if (!startSeen && hasRegistry(db)) registerSelf(db, sessionId, gitSelfOf(o.cwd ?? process.cwd()), at, maxSupportedVersion)
  })
  // Linked by a list alone (evidence of the origin only): its later events
  // still look for work of the origin they name, to follow it then.
  if (work.follow) rmSync(forkPendingPath(dbPath, sessionId), { force: true })
  else markForkPending(dbPath, sessionId, 'list')
  if (!startSeen) afterLateRegistration(db, dbPath, sessionId, o.cwd)
  dbg('hook:fork', 'fork linked at an event', { session: sessionId, origin, follow: work.follow, startSeen })
}

/** A session whose start was never seen registered late (F5's mending). */
function registerLate(db: DatabaseType, dbPath: string, sessionId: string, at: number, cwd: string | undefined): void {
  if (!hasRegistry(db)) return
  inImmediate(db, () => registerSelf(db, sessionId, gitSelfOf(cwd ?? process.cwd()), at, maxSupportedVersion))
  afterLateRegistration(db, dbPath, sessionId, cwd)
}

/** D888: after a late registration, the session's client process and the
 *  process marker its agent's own writes and a later /clear read. */
function afterLateRegistration(db: DatabaseType, dbPath: string, sessionId: string, cwd: string | undefined): void {
  try { recordSessionProcess(db, sessionId, process.ppid) } catch { /* never found gone, then */ }
  try { writeSessionBeacon(dbPath, process.ppid, sessionId, cwd ?? process.cwd(), { rewrite: true }) } catch (err) {
    dbg('hook:fork', 'the client\'s process marker could not be rewritten — its writes stay with the session it last started', { error: err instanceof Error ? err.message : String(err) })
  }
}
