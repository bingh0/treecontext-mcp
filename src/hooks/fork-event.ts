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
import { forkPendingPath, forkTellPath } from './fork-quick.js'
import { openHookDb, resolveDbPath } from './shared.js'
import { isCodexHook } from './hook-client.js'
import { ticketTextIn, trustedWorkerLane } from '../ticket.js'
import { hasLegColumns, linkClientSession, WORKER_AGENT_ID } from '../persistence/leg-registry.js'
import { readSessionBeacon, writeSessionBeacon, sessionsDir } from '../session-beacon.js'
import { readPendingLines, heldEventOfLine } from '../persistence/held-events.js'
import { forkLinkOf, forksOf, type ForkLink } from '../persistence/fork-links.js'
import { recordForkLinkMoving } from '../fork-move.js'
import { originFromTranscript, isWorkerSession, transcriptSign, forkStartLine, linkForkAtStart } from '../forks.js'
import { CARRIER_COLUMN, hasCarrier, hasRegistry, lineHolderOf, registerSelf, registryChainOf } from '../persistence/session-registry.js'
import { listedWorkflowTasksOf, taskNotificationOf } from '../workflow-runs.js'
import { gitSelfOf } from './git-self.js'
import { SCHEMA_HEAD as maxSupportedVersion } from '../persistence/schema-head.js'
import { recordSessionProcess, inImmediate, clearAwaitsLink, recordClearLink } from '../session-ends.js'
import { hostProbe, processReadings } from '../persistence/process-probe.js'

/** The budget the link may wait for the store: the event's own hook comes next. */
const FORK_EVENT_TIMEOUT_MS = 400

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128)

// The markers the dispatcher's cheap look reads too (fork-quick.ts).
export { forkPendingPath }

/**
 * What the marker holds: why the fork's later events look again (`unknown`:
 * its origin is not known; `list`: linked by a list alone, waiting for an
 * event that names work to follow), and how often its transcript was read
 * again, when first and last (ms).
 */
export interface ForkPending {
  kind: 'unknown' | 'list'; reads: number; first: number; last: number
  /** Neon 5 (second reading): how many events past the retry bound that
   *  name only a subagent opened the store for it, at most FORK_UNSEEN_CHECKS. */
  agentChecks?: number
  /** Neon 7 (second reading): the prompt id its start carried, kept where
   *  the start's link could not be written, for the next event's link. */
  promptId?: string
}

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
    return {
      kind: o.kind === 'list' ? 'list' : 'unknown', reads: typeof o.reads === 'number' ? o.reads : 0, first: typeof o.first === 'number' ? o.first : 0, last: typeof o.last === 'number' ? o.last : 0,
      ...(typeof o.agentChecks === 'number' ? { agentChecks: o.agentChecks } : {}),
      ...(typeof o.promptId === 'string' && o.promptId !== '' ? { promptId: o.promptId } : {}),
    }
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

/**
 * At a fork's own end, whatever its reason, a /clear's too (or when a start
 * finds it gone): its prompt id's marker goes. The end's own act drops the
 * fork's prompt row (session-ends.ts, N-C: "a fork's own end drops its
 * prompt row: no later end may claim it"), so no "resume" end of its
 * original landing after it can upgrade it or need the marker; kept, it
 * would only wait for good. No store is opened.
 */
export function forgetAwaitsPrompt(dbPath: string, sessionId: string): void {
  const of = awaitsPromptOfPath(dbPath, sessionId)
  if (!existsSync(of)) return
  try {
    const id = readFileSync(of, 'utf8')
    if (id !== '') rmSync(awaitsPromptPath(dbPath, id), { force: true })
    rmSync(of, { force: true })
  } catch { /* left beside the store */ }
}

/**
 * D905: a fork told at its start that its origin is not known, and linked
 * later, is told the line its start would have been told ONCE, at the first
 * event whose hook can add it to the agent's context (UserPromptSubmit;
 * linked at another, it waits for the next prompt). The marker holds nothing:
 * the line is composed from the link when it is told.
 */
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

/** K6: the marker beside the store that a fork's start carried a prompt
 *  id no end given the reason "resume" has matched yet: the one cheap
 *  sign that a "resume" end carrying that id may upgrade a fork, so only
 *  such an end opens the store for its forks (session-end.ts). */
export function awaitsPromptPath(dbPath: string, promptId: string): string {
  return join(sessionsDir(dbPath), `fork-awaits-prompt-${safeName(promptId)}`)
}
/** Which prompt id a fork's start left waiting, by the fork's session, so
 *  the fork's own end takes the marker away (forgetForkMarkers). */
function awaitsPromptOfPath(dbPath: string, sessionId: string): string {
  return join(sessionsDir(dbPath), `fork-awaits-prompt-of-${safeName(sessionId)}`)
}
export function markAwaitsPrompt(dbPath: string, sessionId: string, link: ForkLink | null): void {
  if (link === null || link.awaitsPrompt !== true || typeof link.promptId !== 'string' || link.promptId === '') return
  try {
    mkdirSync(sessionsDir(dbPath), { recursive: true, mode: 0o700 })
    writeFileSync(awaitsPromptPath(dbPath, link.promptId), '', { mode: 0o600 })
    writeFileSync(awaitsPromptOfPath(dbPath, sessionId), link.promptId, { mode: 0o600 })
  } catch { /* the end reads nothing: no tell, no marker */ }
}

/** F7, D905, K6: after a "resume" end carrying a prompt id a fork's start
 *  left waiting has acted (live, or landed by the drain from beside the
 *  store), the branch it matches, upgraded by that end, has its line kept
 *  to be told; the waiting marker goes once an end matched. Returns whether one matched. */
export function markResumeEndLinks(db: DatabaseType, dbPath: string, sessionId: string, promptId: string): boolean {
  let matched = false
  for (const f of forksOf(db as never, sessionId)) {
    if (f.link.promptId !== promptId || f.link.kind !== 'branch') continue
    matched = true
    rmSync(awaitsPromptOfPath(dbPath, f.session), { force: true })
    if (f.link.upgraded?.includes('when that end landed after the fork\'s start') === true) markForkTell(dbPath, f.session)
  }
  if (matched) rmSync(awaitsPromptPath(dbPath, promptId), { force: true })
  return matched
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
          // The runs the original's line HOLDS (D966 R1, C F-15): a launch a
          // /clear carried to another continuation stays there, not here.
          const holder = hasCarrier(db) ? 'COALESCE(carried_by, session_id)' : 'session_id'
          stays = (db.prepare(`SELECT DISTINCT run FROM workflow_launches WHERE ${holder} IN (${line.map(() => '?').join(', ')}) AND ended_at IS NULL AND unlisted_at IS NULL ORDER BY launched_at`).all(...line) as Array<{ run: string }>).map((r) => r.run)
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

/**
 * The held replay's pre-step (Argon 7): the fork link an event shows,
 * linked on the replay's own connection inside its transaction. Run inside
 * withReplay (door-replay.ts), so a replayed Codex event is passed over as
 * a live one is (Neon 2), and behind the same markers as the live pre-step:
 * a session the journal knows is never looked at again. The event's
 * session is never changed (round seven): the owner of a lane or launch it
 * names is read where that lane or launch is acted on (fork-owner.ts).
 * The client's process and its marker are never touched here (the replay
 * runs in the server's process).
 */
export function forkPreStepAtReplay(db: DatabaseType, dbPath: string, input: Record<string, unknown>, at: number): void {
  try {
    const sessionId = input['session_id']
    if (typeof sessionId !== 'string' || sessionId === '' || isCodexHook()) return
    const named = namedBy(input)
    const pending = readPending(dbPath, sessionId)
    // R-4: a fork whose origin is not known yet (D905: its start's
    // transcript held no provenance row) has its transcript read again at a
    // replayed event as at a live one, under the marker's own bound
    // (transcriptRetryDue), whatever the event names: a fork whose later
    // events all waited out an outage, ended inside it, is still told apart.
    const retry = pending !== null && pending.kind === 'unknown' && transcriptRetryDue(pending, Date.now())
    if (!retry && named.agent === null && named.notified === null && named.listed.length === 0) return
    if (pending === null && readChecked(dbPath, sessionId) === 'known') return
    if (retry) markForkPending(dbPath, sessionId, pending.kind, { ...pending, reads: pending.reads + 1, last: Date.now() })
    linkOn(db, dbPath, sessionId, input, named, { pending: pending !== null, retry, cwd: typeof input['cwd'] === 'string' ? input['cwd'] : undefined, replay: true, at })
  } catch (err) {
    dbg('hook:fork', 'a replayed event could not link its fork — a later event may', { error: err instanceof Error ? err.message : String(err) })
  }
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
function workNamed(db: DatabaseType, sessionId: string, n: Named): { session: string; carried: string | null; follow: boolean; what: string } | null {
  const own = new Set(registryChainOf(db, sessionId))
  const other = (s: string | undefined): s is string => typeof s === 'string' && s !== '' && !own.has(s) && !isWorkerSession(db, s)
  const launches = (() => { try { return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get() !== undefined } catch { return false } })()
  // C F-3: with the carrier, who holds the named row now (D966, D969).
  const carried = hasCarrier(db) ? `, ${CARRIER_COLUMN} AS carried` : ', NULL AS carried'
  if (n.agent !== null && hasRegistry(db)) {
    const r = db.prepare(`SELECT session_id${carried} FROM session_registry WHERE agent_id = ? AND session_id != ? ORDER BY started_at DESC LIMIT 1`).get(n.agent, sessionId) as { session_id: string; carried: string | null } | undefined
    if (other(r?.session_id)) return { session: r.session_id, carried: r.carried, follow: true, what: `the subagent ${n.agent}` }
  }
  if (n.notified !== null && launches) {
    const r = db.prepare(`SELECT session_id${carried} FROM workflow_launches WHERE task_id = ? AND session_id != ? ORDER BY launched_at DESC LIMIT 1`).get(n.notified, sessionId) as { session_id: string; carried: string | null } | undefined
    if (other(r?.session_id)) return { session: r.session_id, carried: r.carried, follow: true, what: `the task ${n.notified} (a workflow's notification)` }
  }
  if (n.listed.length > 0 && launches) {
    const r = db.prepare(`SELECT session_id, task_id${carried} FROM workflow_launches WHERE task_id IN (${n.listed.map(() => '?').join(', ')}) AND session_id != ? ORDER BY launched_at DESC LIMIT 1`).get(...n.listed, sessionId) as { session_id: string; task_id: string; carried: string | null } | undefined
    if (other(r?.session_id)) return { session: r.session_id, carried: r.carried, follow: false, what: `the task ${r.task_id} (its list of background tasks)` }
  }
  return null
}

/** The newest session of `session`'s /clear line going forward (the
 *  session a /branch would have ended), never `fork`. */
function newestOfLine(db: DatabaseType, session: string, fork: string): string {
  // The one reader that needs a single answer: the old walk of one
  // successor (the first the store returns), kept for a store below 050
  // (C F-4, D1050; with the carrier the origin is the stored holder, C F-3).
  const line = [session]
  try {
    const later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ?")
    for (let cur = session, hops = 0; hops < 64; hops++) {
      const next = later.get(JSON.stringify(cur)) as { key: string } | undefined
      if (!next) break
      cur = next.key.slice('session_chain:'.length)
      if (line.includes(cur)) break
      line.push(cur)
    }
  } catch { /* no links */ }
  const kept = line.filter((s) => s !== fork)
  return kept[kept.length - 1] ?? session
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
      // an unknown one past its retry bound at a notification or a list,
      // and at an event naming a subagent (D888: its origin's subagent links
      // it) no more than FORK_UNSEEN_CHECKS times, so the fork's own
      // subagents' events stop opening the store (Neon 5, second reading).
      const agentCheck = pending.kind === 'unknown' && !retry && !strong && named.agent !== null && (pending.agentChecks ?? 0) < FORK_UNSEEN_CHECKS
      if (pending.kind === 'list' ? (named.agent === null && !strong) : (!retry && !strong && !agentCheck)) return
      if (retry) markForkPending(dbPath, sessionId, pending.kind, { ...pending, reads: pending.reads + 1, last: Date.now() })
      else if (agentCheck) markForkPending(dbPath, sessionId, pending.kind, { ...pending, agentChecks: (pending.agentChecks ?? 0) + 1 })
    }
    const db = openHookDb(dbPath, { timeoutMs: FORK_EVENT_TIMEOUT_MS })
    try { linkOn(db, dbPath, sessionId, input, named, { pending: pending !== null, retry, cwd, ...(pending?.promptId !== undefined ? { promptId: pending.promptId } : {}) }) } finally { db.close() }
  } catch (err) {
    dbg('hook:fork', 'the event could not be read for a fork\'s link — a later event may link it', { error: err instanceof Error ? err.message : String(err) })
  }
}

function linkOn(db: DatabaseType, dbPath: string, sessionId: string, input: Record<string, unknown>, named: Named, o: { pending: boolean; retry: boolean; cwd: string | undefined; replay?: boolean; at?: number; promptId?: string }): void {
  const at = o.at ?? Date.now() / 1000
  let link = forkLinkOf(db, sessionId)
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
  // K5: a fork whose start was seen (its registration landed) but whose
  // link's write failed there is linked now as its start would have linked
  // it, from the moment its start was registered.
  if (link === null && o.pending && registered()) {
    const started = (db.prepare("SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId) as { started_at: number } | undefined)?.started_at ?? at
    // Neon 7 (second reading): with the prompt id its start carried, kept
    // beside the store where the start's write failed.
    const l = inWrite(db, () => linkForkAtStart(db, { session_id: sessionId, transcript_path: input['transcript_path'], ...(o.promptId !== undefined ? { prompt_id: o.promptId } : {}) }, { at: started, clientPid: -1, recordable: false }))
    if (l.kind !== 'unknown') { rmSync(forkPendingPath(dbPath, sessionId), { force: true }); markForkTell(dbPath, sessionId); return }
    // Still not known: this event's work, where it names its origin's, links
    // it as it would any fork whose origin is not known (below).
    link = forkLinkOf(db, sessionId)
  }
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
  // The marker spares a live event's hook the store; a replay, in the
  // drain's process, writes none: a replayed outage leaves beside the store
  // what a healthy session leaves.
  if (link === null && !o.pending && (registered() || clearStarted(db, dbPath, sessionId))) { if (o.replay !== true) writeChecked(dbPath, sessionId, 'known'); return }
  // D1155: nor is a session a /clear in flight started: this client's
  // process marker still names the session it continues, which ended by
  // its client's end event given the reason `clear` and which no link
  // continues yet. Its start has not written the link (a subagent of the
  // workflow it carries sent this event first): the link is written here,
  // as the start writes it (recordClearLink, carrying what the predecessor
  // holds, judged against this same client process), and nothing else:
  // no fork link, no registration, the marker as it is. The start then
  // finds the link it would write, reads its predecessor from the marker,
  // and hands its agent the ordinary packet.
  if (link === null && !o.pending && o.replay !== true && clearInFlight(db, dbPath, sessionId)) { writeChecked(dbPath, sessionId, 'known'); return }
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
  // Neon 4, D903: the origin is the newest session of the conversation that
  // held the named work (a /clear before the /branch: the session the
  // /branch ended), never the fork itself. C F-3: with the carrier that
  // session is stored (D966, D969): the one a /clear carried the row to,
  // else the holder of its session's line now, else its own session, as
  // moveBack reads it. Never the /clear walk forward: a session resumed
  // after its /clear holds its own line again, and the walk would name the
  // other terminal's continuation. A store below 050 keeps the walk.
  const origin = hasCarrier(db) ? work.carried ?? lineHolderOf(db, work.session) ?? work.session : newestOfLine(db, work.session, sessionId)
  if (origin === sessionId || registryChainOf(db, sessionId).includes(origin) || isWorkerSession(db, origin)) return
  if (link !== null && link.kind === 'event') {
    // Linked already by a list (evidence only): this event names work to
    // follow; the link takes what the origin has open now. A list and a
    // subagent named in two sessions of one /clear line name one origin.
    const same = link.origin !== null && (link.origin === origin || registryChainOf(db, origin).includes(link.origin) || registryChainOf(db, link.origin).includes(origin))
    if (work.follow && same) {
      const newer = registryChainOf(db, origin).includes(link.origin!) ? origin : link.origin!
      const next: ForkLink = { ...link, origin: newer, followed: true }
      if (record(next)) rmSync(forkPendingPath(dbPath, sessionId), { force: true })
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
    // Neon 9: the prompt id its start carried stays, so the original's end
    // given the reason "resume", landing later, still upgrades it.
    ...(link?.promptId !== undefined ? { promptId: link.promptId } : {}),
    ...(link?.awaitsPrompt === true ? { awaitsPrompt: true } : {}),
    ...(work.follow ? { followed: true } : {}),
    ...(read.via !== undefined ? { via: read.via } : {}),
    ...(read.origin !== null && read.origin !== origin ? { disagrees: `its transcript names ${read.origin}` } : {}),
    sign: `its event ${event} named ${work.what} of session ${work.session}`,
  })
  // F5: the link and the registration of a session whose start was never
  // seen land together, or neither does; the marker and the process marker
  // change only after they have.
  if (!record(next, () => { if (!startSeen && hasRegistry(db)) registerSelf(db, sessionId, gitSelfOf(o.cwd ?? process.cwd()), at, maxSupportedVersion) })) return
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

/** D1155: where this event's session is a /clear in flight (see linkOn),
 *  its /clear link written; true where it was (or another writer's write
 *  of the same link landed first). */
function clearInFlight(db: DatabaseType, dbPath: string, sessionId: string): boolean {
  let prior: string | null = null
  try { prior = readSessionBeacon(dbPath, process.ppid)?.cc_session_id ?? null } catch { prior = null }
  if (prior === null || prior === sessionId) return false
  const predecessor = prior
  // N-1: read first on the plain connection; the write is taken only for a
  // /clear in flight, and the same two reads are made again under it.
  const linked = (): boolean => db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(`session_chain:${sessionId}`) !== undefined
  if (linked()) return true
  if (!clearAwaitsLink(db, predecessor)) return false
  return inWrite(db, () => {
    if (linked()) return true
    if (!clearAwaitsLink(db, predecessor)) return false
    let met: { pid: number; start: number | null; token: string | null } = { pid: process.ppid, start: null, token: null }
    try { const r = processReadings(hostProbe, process.ppid); met = { pid: process.ppid, start: r.start, token: r.token } } catch { /* read as unknown */ }
    recordClearLink(db as never, sessionId, predecessor, { met })
    dbg('hook:fork', 'a /clear in flight linked at its subagent\'s event, before its start', { session: sessionId, predecessor })
    return true
  })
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
