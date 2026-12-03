/**
 * A session's end, and a session found gone (features/journal-workflow-
 * continuity.feature; rulings D519, D528, D637, D648, D649, D652, D669,
 * D712; D297's rule for a worker whose process is gone, put as applying to
 * a session).
 *
 * The store keeps what was seen, on the session's own registration (its
 * self, agent id ''), in the columns a leg's ending is kept in, never in
 * `stopped_at` (no reader takes a self for stopped by a moment):
 *  - the client's session end event arrived (SessionEnd, D637): `ended`
 *    SESSION_ENDED_BY_EVENT, `noticed_at` the moment its hook received it,
 *    `noticed_by` the event with the reason the client gave, quoted as the
 *    client's word (sessionEndNoticer);
 *  - the session's process was found gone by the start of a later session
 *    on this machine (D528): `ended` SESSION_GONE, `noticed_at` the moment
 *    of that start, `noticed_by` that start (sessionGoneNoticer). No time of
 *    death is recorded: the store knows only when it noticed.
 *
 * What either settles, by the reason:
 *  - an exit (`prompt_input_exit`, D519): the client stops the session's
 *    workflows with it. Every open launch the session holds (its own, and
 *    what a /clear carried to it, D966: carriedWork) is stopped with its
 *    session at that moment (stopWithSession), every live lane of a run left
 *    with no live launch is settled as ended without a stop event, and so is
 *    every other subagent still live that it holds: an Agent-tool subagent, and
 *    a lane whose run is not yet known (D669: settled as what it is, its run
 *    still not known, never put in a guessed run);
 *  - a /clear (D489, D519, D637): its end only; the workflow runs on into
 *    the new session (the clear's start settles the Agent tool's subagents);
 *  - any other reason (`resume`, `logout`, `other`, D649): its end only; the
 *    run is settled when the client's list drops it or its session is found
 *    gone, never on a guess of what the reason does to a workflow;
 *  - a session found gone (D528): as an exit, at the moment of the start
 *    that found it, by that start.
 *
 * A stopped launch is written where a launch the client's list dropped is
 * (`unlisted_at`, its `unlisted_by` marked as a stop with its session,
 * subagent-endings.ts STOPPED_WITH_SESSION_MARK), so the packet, the status,
 * the doctor and the run's read see it, each in the word it uses for a run
 * stopped unfinished, saying how it stopped (D712).
 *
 * How a later start knows a session is gone and not idle in another
 * terminal (D528), and what it does not know:
 *  - each session's start records the client's process on the session's
 *    registration: the session-start hook's parent (install's wrapper
 *    `exec`s into node, D251, so that parent is the client), this host's
 *    name, the process's start moment and, on Linux, its exact start token
 *    (boot id and ticks since boot) and the numbering of processes it is in
 *    (process-probe.ts processReadings);
 *  - a later start on the same host finds the session gone when no process
 *    holds that id, or the one that does started at another moment (an id
 *    the system handed on, D317);
 *  - it decides nothing, and settles nothing, where it cannot tell: a
 *    session registered on another host (D528: left as it is, "cannot be
 *    checked from here"), in another numbering of processes, one whose
 *    start cannot be read now; a session registered before this build
 *    (no process recorded, D648: never stamped gone at the upgrade); a
 *    session whose events still wait beside the store (door-wait.ts: its
 *    record is not whole yet; a later start judges it); Windows (the hook's
 *    parent is a passing cmd.exe, so no process is recorded there), and a
 *    hook whose parent is a shell (an install from before D251's `exec`,
 *    whose parent dies with the hook), and any parent that is not a client
 *    (clientOf: a wrapper a developer put in front of the hook dies with
 *    it): no process is recorded for these;
 *  - only a start that runs live notices: a start that waits at the door
 *    and is replayed later notices nothing, since a process found gone then
 *    may have lived past the start's moment (no time is ever guessed); the
 *    next live start notices.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, readlinkSync } from 'node:fs'
import { hostProbe, processReadings, sameProcessStart, type ProcessProbe } from './persistence/process-probe.js'
import { hasRegistry, hasCarrier, heldBySql, carryHeldWork, registryChainOf, registryHasColumn, placeInWords, retireAllSubagents, CARRIER_COLUMN, PROC_FROM_COLUMN, SESSION_LINK_PREFIX, type RegistryHandle } from './persistence/session-registry.js'
import { settleLiveLanesOfRun, unlistedByOfSessionStop } from './subagent-endings.js'
import { forgetDefaultAgents } from './field-check-marks.js'
import { neverIdentifiedRunRowsOfSession, releaseRunByPassReportOf } from './persistence/run-by-names.js'
import { WHY_SESSION_ENDED } from './run-by.js'
import { branchAtResumeEnd } from './forks.js'
import { forkLinkOf, forksOf, deleteForkPrompt, FORK_LINK_PREFIX, type ForkLink } from './persistence/fork-links.js'

/** `ended` on a session's own registration: its end event arrived. */
export const SESSION_ENDED_BY_EVENT = 'session-end'
/** `ended` on a session's own registration: a later start found it gone. */
export const SESSION_GONE = 'gone'

/** The reason of the client's session end event at an exit, the one reason
 *  that stops the session's workflows with it (D519). */
export const EXIT_REASON = 'prompt_input_exit'

/** The reason the client's session end event gave, or null where it gave
 *  none a reader can use: only a short word of the client's (the documented
 *  reasons are `clear`, `resume`, `logout`, `prompt_input_exit`, `other`),
 *  never longer text. */
export function sessionEndReasonOf(payload: Record<string, unknown>): string | null {
  const r = payload['reason']
  return typeof r === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(r) ? r : null
}

/** What noticed a session's end when its end event arrived, the reason the
 *  client gave quoted as its word. */
export function sessionEndNoticer(reason: string | null): string {
  return `the client's session end event (SessionEnd)${reason !== null ? `, reason ${JSON.stringify(reason)}` : ', giving no reason'}`
}

/** What noticed a session gone: the start of a later session. */
export function sessionGoneNoticer(noticingSession: string): string {
  return `the start of session ${noticingSession}, which found its process gone`
}

const inList = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

function hasLaunches(db: RegistryHandle): boolean {
  try { return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workflow_launches'").get() !== undefined } catch { return false }
}

/** The work a session's end settles (D966): open launches (task and run)
 *  and live subagents (session and agent) that it holds. */
export interface CarriedWork {
  launches: Array<{ task: string; run: string; session: string }>
  lanes: Array<{ session: string; agent: string }>
}

/**
 * The work `ender` holds, and nothing else (D966): the open launches and
 * live subagents of its own that no /clear carried on, and those a /clear
 * carried to it (`carried_by`, written at the link, recordClearLink). Work
 * an earlier session of its line started after the /clear is that session's
 * own; work a fork took is the fork's row (D904). `at` bounds it to what had
 * begun by then (a session's end settles nothing started after it). One
 * selection for an exit and for a session found gone. Reads only.
 */
export function carriedWork(db: RegistryHandle, ender: string, at = Infinity): CarriedWork {
  const out: CarriedWork = { launches: [], lanes: [] }
  const carrier = hasCarrier(db)
  const whose = carrier ? heldBySql() : 'session_id = ?'
  const ids = carrier ? [ender, ender] : [ender]
  const by = Number.isFinite(at) ? at : Number.MAX_VALUE
  if (hasLaunches(db)) {
    for (const r of db.prepare(`SELECT task_id, run, session_id FROM workflow_launches WHERE ${whose} AND ended_at IS NULL AND unlisted_at IS NULL AND launched_at <= ?`).all(...ids, by) as Array<{ task_id: string; run: string; session_id: string }>) {
      out.launches.push({ task: r.task_id, run: r.run, session: r.session_id })
    }
  }
  if (hasRegistry(db)) {
    const kind = registryHasColumn(db, 'kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
    const ended = registryHasColumn(db, 'ended') ? ' AND ended IS NULL' : ''
    for (const r of db.prepare(`SELECT session_id, agent_id FROM session_registry WHERE ${whose} AND agent_id != '' AND stopped_at IS NULL${ended}${kind} AND ${lifeOf(db)} <= ?`).all(...ids, by) as Array<{ session_id: string; agent_id: string }>) {
      out.lanes.push({ session: r.session_id, agent: r.agent_id })
    }
  }
  return out
}

/** The sessions that hold some open work in a store, read from the open
 *  rows alone (partial indexes, migration 050), whatever the number of old
 *  sessions. */
function holdersOfOpenWork(db: RegistryHandle): string[] {
  const out = new Set<string>()
  const holder = hasCarrier(db) ? `COALESCE(${CARRIER_COLUMN}, session_id)` : 'session_id'
  if (hasLaunches(db)) {
    for (const r of db.prepare(`SELECT DISTINCT ${holder} AS s FROM workflow_launches WHERE ended_at IS NULL AND unlisted_at IS NULL`).all() as Array<{ s: string }>) out.add(r.s)
  }
  const kind = registryHasColumn(db, 'kind') ? " AND COALESCE(kind, '') != 'worker'" : ''
  for (const r of db.prepare(`SELECT DISTINCT ${holder} AS s FROM session_registry WHERE agent_id != '' AND stopped_at IS NULL AND ended IS NULL${kind}`).all() as Array<{ s: string }>) out.add(r.s)
  return [...out]
}

/**
 * D1155, D1157: a /clear in flight from `session`: its own registration
 * reads ended by its client's end event given the reason `clear`, and no
 * session's /clear link names it yet (a keyed range read of the links).
 * Its successor's start is coming, or ran where no start hook was wired.
 */
export function clearAwaitsLink(db: RegistryHandle, session: string): boolean {
  if (!hasRegistry(db) || !registryHasColumn(db, 'ended')) return false
  const own = db.prepare("SELECT ended, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''").get(session) as { ended: string | null; noticed_by: string | null } | undefined
  if (own?.ended !== SESSION_ENDED_BY_EVENT || own.noticed_by !== sessionEndNoticer('clear')) return false
  const end = SESSION_LINK_PREFIX.slice(0, -1) + String.fromCharCode(SESSION_LINK_PREFIX.charCodeAt(SESSION_LINK_PREFIX.length - 1) + 1)
  return db.prepare('SELECT 1 FROM store_config WHERE key >= ? AND key < ? AND value = ? LIMIT 1').get(SESSION_LINK_PREFIX, end, JSON.stringify(session)) === undefined
}

/**
 * Record that `successor` continues `predecessor` across a /clear, and in
 * the same transaction (a savepoint: the caller's transaction holds it where
 * there is one) carry to it what the predecessor holds open (D966,
 * session-registry.ts carryHeldWork). `met` is the client process the
 * successor's start met (its pid, and its start as read then): a /clear
 * keeps the client's process, so
 *  - where the predecessor's recorded process is that one and it is not
 *    recorded as started again after the successor's start, nothing started
 *    it again: all it holds is carried, also what its conversation began
 *    between the /clear and a link written late (a start held through an
 *    outage); and where the successor's own start recorded no process, it
 *    takes that one, marked as taken at the /clear (`proc_from`, D967), so
 *    it is found gone by the ordinary path (D528);
 *  - where the predecessor's recorded process is another (it was started
 *    again in another process before the link was written), or it was
 *    recorded as started again after the successor's start, in whatever
 *    process (a /resume typed in the same terminal starts it again in the
 *    one the /clear kept, D1066), only the work begun by the successor's
 *    start is carried: what it began after is its own.
 * A link already recorded with the same predecessor carries nothing again.
 */
export function recordClearLink(db: RegistryHandle, successor: string, predecessor: string, o: { met?: { pid: number; start: number | null; token: string | null } | null; probe?: ProcessProbe } = {}): void {
  if (successor === predecessor) return
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT clear_link')
  try {
    const key = SESSION_LINK_PREFIX + successor
    const value = JSON.stringify(predecessor)
    const prior = db.prepare('SELECT value FROM store_config WHERE key = ?').get(key) as { value: string } | undefined
    db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(key, value)
    if (prior?.value !== value && hasRegistry(db) && hasCarrier(db) && registryHasColumn(db, 'pid')) {
      const probe = o.probe ?? hostProbe
      const ns = registryHasColumn(db, 'proc_ns')
      const selfRow = db.prepare(`SELECT started_at, host, pid, proc_start, proc_start_token${ns ? ', proc_ns' : ''}, ${registryHasColumn(db, 'resumed_at') ? 'resumed_at' : 'NULL AS resumed_at'} FROM session_registry WHERE session_id = ? AND agent_id = ''`)
      type Self = { started_at: number; host: string | null; pid: number | null; proc_start: number | null; proc_start_token: string | null; proc_ns?: string | null; resumed_at: number | null }
      const p = selfRow.get(predecessor) as Self | undefined
      const s = selfRow.get(successor) as Self | undefined
      const at = s?.started_at ?? Date.now() / 1000
      const met = o.met ?? null
      // Whether the predecessor's recorded process is the one met: null
      // where that cannot be told (no process recorded, none met, a start
      // that cannot be read).
      let same: boolean | null = null
      if (p !== undefined && p.pid !== null && met !== null) {
        same = p.host !== probe.host() || p.pid !== met.pid ? false
          : sameProcessStart({ start: p.proc_start, token: p.proc_start_token }, { start: met.start, token: met.token })
      }
      // N F-3 (D1066): a start again recorded after the successor's start
      // bounds the carry whatever the process: a /resume typed in the same
      // terminal starts the earlier session again in that very process.
      const startedElsewhere = same === false || (p?.resumed_at != null && p.resumed_at > at)
      carryHeldWork(db, predecessor, successor, startedElsewhere ? at : null, { agentTool: true })
      if (same === true && p !== undefined && s !== undefined && s.pid === null && registryHasColumn(db, PROC_FROM_COLUMN)) {
        db.prepare(
          `UPDATE session_registry SET host = ?, pid = ?, proc_start = ?, proc_start_token = ?${ns ? ', proc_ns = ?' : ''}, ${PROC_FROM_COLUMN} = ?
            WHERE session_id = ? AND agent_id = '' AND pid IS NULL`,
        ).run(p.host, p.pid, p.proc_start, p.proc_start_token, ...(ns ? [p.proc_ns ?? null] : []), predecessor, successor)
      }
    }
    exec('RELEASE clear_link')
  } catch (err) {
    try { exec('ROLLBACK TO clear_link'); exec('RELEASE clear_link') } catch { /* rolled back */ }
    throw err
  }
}

/**
 * Stop what `ender` holds at `at` (carriedWork): its open launches with
 * its session (one guarded statement per launch: a launch whose result or
 * whose drop by a list landed first is left as that made it), then the live
 * lanes of each run left with no live launch, and the other subagents it
 * holds (an Agent-tool subagent, a lane whose run is not yet known, D669:
 * settled as what it is, never put in a guessed run), as ended without a
 * stop event, by `noticer`. Returns the runs stopped. The caller holds the
 * transaction. Both ways a session ends, an exit and a found-gone, settle
 * through this one.
 */
export function stopCarriedBy(db: RegistryHandle, ender: string, at: number, noticer: string): string[] {
  return stopWithSession(db, [], at, noticer, carriedWork(db, ender, at))
}

/**
 * Stop every open launch of `sessions` with its session at `at` (one
 * guarded statement: a launch whose result or whose drop by a list landed
 * first is left as that made it), then settle the live lanes of each run
 * left with no live launch, and every other subagent still live under those
 * sessions, as ended without a stop event, by `noticer`. With `only`, just
 * the work it names. Returns the runs stopped. The caller holds the
 * transaction.
 */
export function stopWithSession(db: RegistryHandle, sessions: readonly string[], at: number, noticer: string, only?: CarriedWork): string[] {
  const runs: string[] = []
  const owners = only === undefined ? [...sessions] : [...new Set([...only.launches.map((l) => l.session), ...only.lanes.map((l) => l.session)])]
  if (owners.length === 0) return runs
  if (hasLaunches(db)) {
    const tasks = only?.launches.map((l) => l.task)
    const stopped = tasks !== undefined && tasks.length === 0 ? [] : db.prepare(
      `UPDATE workflow_launches SET unlisted_at = ?, unlisted_by = ?
        WHERE session_id IN (${inList(owners.length)}) AND ended_at IS NULL AND unlisted_at IS NULL AND launched_at <= ?${tasks !== undefined ? ` AND task_id IN (${inList(tasks.length)})` : ''} RETURNING run`,
    ).all(at, unlistedByOfSessionStop(noticer), ...owners, at, ...(tasks ?? [])) as Array<{ run: string }>
    const live = db.prepare('SELECT 1 FROM workflow_launches WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1')
    for (const run of new Set(stopped.map((s) => s.run))) {
      if (live.get(run) !== undefined) continue
      // D914, D991: a later list naming the run relists a launch stopped
      // with its session (workflow-runs.ts noteListedTasks) and undoes this
      // settling, so a reply a lane holds is kept for its stop (released at
      // the run's result).
      settleLiveLanesOfRun(db, run, { at, by: noticer, keepReply: true })
      forgetDefaultAgents(db, run)
      runs.push(run)
    }
  }
  // D669: a lane whose run is not yet known, and an Agent-tool subagent,
  // end with the session too, as what they are: no run is guessed for them.
  // Only a subagent of a life the stop ends: one started (or started
  // again) after `at` is not settled by it.
  // D991: a lane of a run another launch keeps live is settled here too,
  // and a later list naming its own launch again undoes that (noteListedTasks
  // relists a launch stopped with its session): its reply is kept.
  for (const s of owners) retireAllSubagents(db, s, at, noticer, { startedBy: at, keepRunReplies: true, ...(only !== undefined ? { agents: only.lanes.filter((l) => l.session === s).map((l) => l.agent) } : {}) })
  return runs
}

/**
 * The act of the client's session end event (D519, D637, D649), inside the
 * transaction that holds the event (hooks/held-event.ts at receipt, or
 * FlatStore.landHeldEvent when it waited beside the store and lands later):
 * the session's own registration has its end recorded at the moment its
 * hook received the event, with the reason; an exit stops its workflows
 * with it. A replayed event acts at its recorded moment, so it comes out the
 * same. A session found gone before its end event landed has the event's
 * end put in place of the notice (the client's own word is the stronger
 * evidence); what the notice settled stands.
 */
export function actOnSessionEnd(db: RegistryHandle, e: { sessionId: string; payload: string; receivedAt: number }): void {
  if (!hasRegistry(db) || !registryHasColumn(db, 'ended')) return
  let payload: Record<string, unknown> = {}
  try { payload = JSON.parse(e.payload) as Record<string, unknown> } catch { /* a cut payload: no reason read */ }
  const reason = sessionEndReasonOf(payload)
  const noticer = sessionEndNoticer(reason)
  // An end older than the session's latest start ends nothing (below).
  const life = registryHasColumn(db, 'resumed_at') ? 'COALESCE(resumed_at, started_at)' : 'started_at'
  const startedAfter = db.prepare(`SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = '' AND ${life} > ?`).get(e.sessionId, e.receivedAt)
  // D548: the upgrade pass's notice kept for this session and never told
  // goes to the next session start, of any session, so it is never kept
  // for ever.
  if (startedAfter === undefined) releaseRunByPassReportOf(db as never, e.sessionId)
  // D540: a session the journal never identified ends: a run its agent
  // opened or closed, not yet known, reads "never identified", with why.
  // Named all the same if its echo or the session's registration turns up
  // later (run-by-names.ts). Any reason: nothing names it at its end.
  if (db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''").get(e.sessionId) === undefined) {
    neverIdentifiedRunRowsOfSession(db as never, e.sessionId, WHY_SESSION_ENDED, e.receivedAt)
    return
  }
  // An end older than the session's latest start (a resume that registered
  // before an end held at the door landed) ends nothing: that life is over
  // and the session runs again. The latest start is `resumed_at` where the
  // session was started again under its id (recordSessionProcess), else
  // its first start.
  if (startedAfter !== undefined) return
  db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?
      WHERE session_id = ? AND agent_id = '' AND (ended IS NULL OR ended = ?) AND ${life} <= ?`,
  ).run(SESSION_ENDED_BY_EVENT, e.receivedAt, noticer, e.sessionId, SESSION_GONE, e.receivedAt)
  if (reason === EXIT_REASON) stopCarriedBy(db, e.sessionId, e.receivedAt, noticer)
  // F7: a /branch whose fork's start ran before this end landed is known
  // now, by the prompt id both carry: the fork is upgraded to a branch (or a
  // branch its provenance row made is corroborated).
  // N-C: a fork's own end drops its prompt row: no later end may claim it.
  const own = forkLinkOf(db, e.sessionId)
  if (own?.promptId) deleteForkPrompt(db, own.promptId, e.sessionId)
  if (reason === 'resume' && typeof payload['prompt_id'] === 'string') {
    try { branchAtResumeEnd(db, e.sessionId, payload['prompt_id'], e.receivedAt) } catch { /* the fork keeps the link it has */ }
  }
}

// ── The client's process, recorded at a session's start ────────────

/**
 * Which client a process is, judged from what it is: its executable, read
 * where the system says (Linux: the link /proc/<pid>/exe, which a process
 * cannot rename), and only where that cannot be read, its argv[0]. Only a
 * hook whose parent is a client records that parent as its session's
 * client (choice 7 of unit 5, as the review of its fixes amended it): a
 * shell left by an install before D251's `exec`, or any process a
 * developer's edited hook command put in front of the hook (`timeout`,
 * `flock`, `nice`, a node one-liner), dies with the hook, and a live
 * session would be found gone.
 *  - Claude Code's native install: an executable named `claude`, or at
 *    `…/claude/versions/<n.n.n>` (the real file `~/.local/bin/claude` links
 *    to; a session the client's background daemon runs, and its spare
 *    process, run that file under a title of their own, `claude bg-spare`,
 *    which is not read while the executable can be);
 *  - Codex and Antigravity: an executable named `codex` or `agy`, the
 *    commands install detects them by (server/agents.ts);
 *  - node is never a client by its name: a node process is Claude Code only
 *    when the npm package's own entry script,
 *    `…/node_modules/@anthropic-ai/claude-code/cli.js` (the package's
 *    published layout; not verified on a machine with the npm install), is
 *    the script it runs: the first positional argument after node's flags.
 *    That path as an argument of another script, or after an eval, print,
 *    check, interactive, run, test, watch or stdin flag, or after a flag this
 *    build does not know, is not evidence (D950).
 * What it cannot tell: a wrapper copied or linked to such a path, a client
 * renamed on disk or installed elsewhere, a client whose executable cannot
 * be read (another user's process) and whose argv[0] is not one of these.
 * Anything else records nothing, and its session is never found gone (the
 * doctor counts such sessions).
 */
export type ClientName = 'claude' | 'codex' | 'agy'
const CLIENT_EXECUTABLES: ReadonlySet<string> = new Set<ClientName>(['claude', 'codex', 'agy'])
const NATIVE_CLAUDE = /[\\/]claude[\\/]versions[\\/]\d+\.\d+\.\d+[^\\/]*$/
const NPM_CLAUDE_ENTRY = /[\\/]node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]cli\.m?js$/
const NODE_EXECUTABLE = /^(node|nodejs)(\.exe)?$/

/** What the system says a process is: its executable (null where it cannot
 *  be read) and its arguments, argv[0] first. */
export interface ProcessIdentity { exe: string | null; argv: string[] }

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** The script a node process runs (D950): the first positional argument
 *  after node's flags, or the one after `--`. A flag is passed over only
 *  where it is known: on the list of flags that take no value, or on the list
 *  of flags that take a value, which consume the next token (node accepts the
 *  value apart or as `--name=value`, one token). Any other token that starts
 *  with `-` leaves the layout not recognised and no script is read: an
 *  unknown flag may take a value, and that value would be read as the script.
 *  Not recognised means not tracked, never gone.
 *  The lists were drawn from `node --help` of Node v24.22.3: every option it
 *  lists, those shown as `--name=...` (and any alias of one) as taking a
 *  value, plus V8's `--max-old-space-size`. Left out on purpose, so they are
 *  not recognised: the flags after which the script is not the next
 *  positional or which run no script (-e/--eval, -p/--print, every combined
 *  short form, -c/--check, -i/--interactive, `-`, --run, --test, --watch,
 *  --watch-path (it turns watch mode on, so the process is the watcher),
 *  --help, --version, --v8-options, --completion-bash, --prof-process,
 *  --build-snapshot, --build-snapshot-config, --entry-url,
 *  --experimental-sea-config). A newer node's new flag is not recognised
 *  until added. */
const NODE_VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--allow-fs-read', '--allow-fs-write', '--conditions', '--cpu-prof-dir', '--cpu-prof-interval', '--cpu-prof-name', '--debug-port',
  '--diagnostic-dir', '--disable-proto', '--disable-warning', '--dns-result-order', '--env-file', '--env-file-if-exists',
  '--experimental-config-file', '--experimental-default-config-file', '--experimental-loader', '--experimental-package-map',
  '--experimental-test-isolation', '--experimental-test-tag-filter', '--heap-prof-dir', '--heap-prof-interval', '--heap-prof-name',
  '--heapsnapshot-near-heap-limit', '--heapsnapshot-signal', '--icu-data-dir', '--import', '--input-type', '--inspect-port', '--inspect-publish-uid',
  '--loader', '--localstorage-file', '--max-http-header-size', '--max-old-space-size', '--max-old-space-size-percentage',
  '--network-family-autoselection-attempt-timeout', '--openssl-config', '--redirect-warnings', '--report-dir', '--report-directory',
  '--report-filename', '--report-signal', '--require', '--secure-heap', '--secure-heap-min', '--snapshot-blob', '--test-concurrency',
  '--test-coverage-branches', '--test-coverage-exclude', '--test-coverage-functions', '--test-coverage-include', '--test-coverage-lines',
  '--test-global-setup', '--test-isolation', '--test-name-pattern', '--test-random-seed', '--test-reporter', '--test-reporter-destination',
  '--test-rerun-failures', '--test-shard', '--test-skip-pattern', '--test-timeout', '--title', '--tls-cipher-list', '--tls-keylog',
  '--trace-event-categories', '--trace-event-file-pattern', '--trace-require-module', '--unhandled-rejections', '--use-largepages', '--v8-pool-size',
  '--watch-kill-signal', '-C', '-r',
])
const NODE_PLAIN_FLAGS: ReadonlySet<string> = new Set([
  '--abort-on-uncaught-exception', '--allow-addons', '--allow-child-process', '--allow-inspector', '--allow-openssl-store', '--allow-wasi',
  '--allow-worker', '--cpu-prof', '--disable-sigusr1', '--disable-wasm-trap-handler', '--disallow-code-generation-from-strings',
  '--enable-etw-stack-walking', '--enable-fips', '--enable-fips-indicator-events', '--enable-network-family-autoselection', '--enable-source-maps',
  '--experimental-addon-modules', '--experimental-eventsource', '--experimental-import-meta-resolve', '--experimental-import-text',
  '--experimental-inspector-network-resource', '--experimental-network-inspection', '--experimental-print-required-tla',
  '--experimental-storage-inspection', '--experimental-stream-iter', '--experimental-strip-types', '--experimental-test-coverage',
  '--experimental-test-module-mocks', '--experimental-transform-types', '--experimental-vm-modules', '--experimental-webstorage',
  '--experimental-worker-inspection', '--expose-gc', '--force-context-aware', '--force-fips', '--force-node-api-uncaught-exceptions-policy',
  '--frozen-intrinsics', '--heap-prof', '--insecure-http-parser', '--inspect', '--inspect-brk', '--inspect-wait',
  '--interpreted-frames-native-stack', '--jitless', '--no-addons', '--no-async-context-frame', '--no-deprecation', '--no-experimental-detect-module',
  '--no-experimental-global-navigator', '--no-experimental-repl-await', '--no-experimental-require-module', '--no-experimental-sqlite',
  '--no-experimental-websocket', '--no-extra-info-on-fatal-exception', '--no-force-async-hooks-checks', '--no-global-search-paths',
  '--no-network-family-autoselection', '--no-require-module', '--no-strip-types', '--no-warnings', '--node-memory-debug',
  '--openssl-legacy-provider', '--openssl-shared-config', '--pending-deprecation', '--permission', '--permission-audit', '--preserve-symlinks',
  '--preserve-symlinks-main', '--prof', '--report-compact', '--report-exclude-env', '--report-exclude-network', '--report-on-fatalerror',
  '--report-on-signal', '--report-uncaught-exception', '--test-force-exit', '--test-only', '--test-randomize', '--test-update-snapshots',
  '--throw-deprecation', '--tls-max-v1.2', '--tls-max-v1.3', '--tls-min-v1.0', '--tls-min-v1.1', '--tls-min-v1.2', '--tls-min-v1.3',
  '--trace-deprecation', '--trace-env', '--trace-env-js-stack', '--trace-env-native-stack', '--trace-exit', '--trace-promises', '--trace-sigint',
  '--trace-sync-io', '--trace-tls', '--trace-uncaught', '--trace-warnings', '--track-heap-objects', '--use-bundled-ca', '--use-env-proxy',
  '--use-openssl-ca', '--use-system-ca', '--watch-preserve-output', '--zero-fill-buffers',
])

function nodeScriptOf(argv: readonly string[]): string | null {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--') return argv[i + 1] ?? null
    if (!a.startsWith('-')) return a
    const eq = a.indexOf('=')
    const name = eq === -1 ? a : a.slice(0, eq)
    if (eq === -1 && NODE_VALUE_FLAGS.has(name)) { i++; continue }
    if (NODE_VALUE_FLAGS.has(name) || NODE_PLAIN_FLAGS.has(name)) continue
    return null
  }
  return null
}

/** The client a process identity is, or null (the rule above). */
export function clientOf(id: ProcessIdentity): ClientName | null {
  if (id.exe !== null && id.exe !== '') {
    const exe = id.exe.replace(/ \(deleted\)$/, '')
    const name = baseName(exe)
    if (NATIVE_CLAUDE.test(exe)) return 'claude'
    if (CLIENT_EXECUTABLES.has(name)) return name as ClientName
    if (NODE_EXECUTABLE.test(name)) { const script = nodeScriptOf(id.argv); return script !== null && NPM_CLAUDE_ENTRY.test(script) ? 'claude' : null }
    return null
  }
  // The executable cannot be read: argv[0]'s first word only, by its name.
  const first = baseName((id.argv[0] ?? '').split(' ')[0] ?? '')
  return CLIENT_EXECUTABLES.has(first) ? first as ClientName : null
}

/** A process's identity as this system gives it; null where it is gone. */
export function processIdentityOf(pid: number): ProcessIdentity | null {
  try {
    if (process.platform === 'linux') {
      let argv: string[]
      try { argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter((x, i, all) => x !== '' || i < all.length - 1) } catch { return null }
      let exe: string | null = null
      try { exe = readlinkSync(`/proc/${pid}/exe`) } catch { exe = null }
      return { exe, argv }
    }
    // macOS (untested): ps gives the executable's path as comm and the
    // arguments as args; an argument holding a space is not told apart.
    const ps = (f: string): string => execFileSync('ps', ['-o', `${f}=`, '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).trim()
    const comm = ps('comm')
    if (comm === '') return null
    return { exe: comm.startsWith('/') ? comm : null, argv: ps('args').split(' ') }
  } catch { return null }
}

/** Whether a start may record `pid` as its session's client process: never
 *  on Windows (a passing cmd.exe), only a process that is a client
 *  (clientOf). Exported for a test. */
export function recordableClientProcess(pid: number, identity: (pid: number) => ProcessIdentity | null = processIdentityOf): boolean {
  if (process.platform === 'win32' || !Number.isInteger(pid) || pid <= 1) return false
  const id = identity(pid)
  return id !== null && clientOf(id) !== null
}

/**
 * A session's start records its client's process on its own registration
 * (choice 1 of unit 5: the leg columns `host`, `pid`, `proc_start`,
 * `proc_start_token`, `proc_ns` a worker's registration uses), and a
 * session that had ended or been found gone and starts again (a resume) is
 * live again: its end is cleared in the same statement. Returns whether a
 * process was recorded.
 *
 * `readings`: the process as read when the start was received, by the hook
 * whose parent it was (a start held through an outage, replayed later by
 * the server, R-1): recorded as read then, never read again, so a client
 * that exited before the replay is still the session's process and a later
 * start finds the session gone; a pid used again since is another process,
 * its start told apart from the one recorded.
 */
export function recordSessionProcess(db: RegistryHandle, sessionId: string, pid: number, o: {
  probe?: ProcessProbe; recordable?: (pid: number) => boolean; at?: number; source?: string
  readings?: { host: string | null; start: number | null; token: string | null; ns: string | null }
} = {}): boolean {
  if (!hasRegistry(db) || !registryHasColumn(db, 'pid') || !registryHasColumn(db, 'ended')) return false
  const probe = o.probe ?? hostProbe
  const given = o.readings
  const ok = given !== undefined || (o.recordable ?? recordableClientProcess)(pid)
  const r = given !== undefined ? given : ok ? processReadings(probe, pid) : { start: null, token: null, ns: null }
  const ns = registryHasColumn(db, 'proc_ns')
  // A session started again under its id (a resume, a /restart; never a
  // compaction, which is the same life going on): its latest life begins
  // at this start, kept as a subagent's is (`resumed_at`, migration 041:
  // "started again under the same id ... its latest life begins there").
  const again = o.at !== undefined && o.source !== 'compact' && registryHasColumn(db, 'resumed_at')
  // A process taken at a /clear (recordClearLink, D967) gives way to the
  // one this start records, or to none where this start's is not a client.
  const own = registryHasColumn(db, PROC_FROM_COLUMN) ? `, ${PROC_FROM_COLUMN} = NULL` : ''
  // A start again of its own (never a compaction, the same life going on):
  // its conversation is its own again, no longer moved on to the holder its
  // /clear named (D969); work it writes from now is its own.
  const ownLine = o.source !== 'compact' && registryHasColumn(db, CARRIER_COLUMN) ? `, ${CARRIER_COLUMN} = NULL` : ''
  db.prepare(
    `UPDATE session_registry SET host = ?, pid = ?, proc_start = ?, proc_start_token = ?${ns ? ', proc_ns = ?' : ''}${own}${ownLine}${again ? ', resumed_at = CASE WHEN started_at < ? THEN ? ELSE resumed_at END' : ''},
        ended = CASE WHEN ended IN (?, ?) THEN NULL ELSE ended END,
        noticed_at = CASE WHEN ended IN (?, ?) THEN NULL ELSE noticed_at END,
        noticed_by = CASE WHEN ended IN (?, ?) THEN NULL ELSE noticed_by END
      WHERE session_id = ? AND agent_id = ''`,
  ).run(given !== undefined ? given.host : ok ? probe.host() : null, ok ? pid : null, r.start, r.token, ...(ns ? [r.ns] : []), ...(again ? [o.at!, o.at!] : []),
    SESSION_ENDED_BY_EVENT, SESSION_GONE, SESSION_ENDED_BY_EVENT, SESSION_GONE, SESSION_ENDED_BY_EVENT, SESSION_GONE, sessionId)
  return ok
}

/** The latest start of a session started again under its id (a resume, a
 *  /restart; never a compaction): `resumed_at`, where the store has it.
 *  recordSessionProcess writes it at a start run live; a start that waited
 *  at the door of a store below this build's schema writes it when replayed
 *  (hooks/session-start.ts sessionStartDoor), at the start's own moment, so
 *  a store that went through the upgrade's window reads as one that did
 *  not. */
export function markStartedAgain(db: RegistryHandle, sessionId: string, at: number, source: string): void {
  if (source === 'compact' || !hasRegistry(db) || !registryHasColumn(db, 'resumed_at')) return
  db.prepare("UPDATE session_registry SET resumed_at = ? WHERE session_id = ? AND agent_id = '' AND started_at < ? AND COALESCE(resumed_at, 0) < ?").run(at, sessionId, at, at)
  // Its conversation is its own again (D969, recordSessionProcess).
  if (registryHasColumn(db, CARRIER_COLUMN)) db.prepare(`UPDATE session_registry SET ${CARRIER_COLUMN} = NULL WHERE session_id = ? AND agent_id = ''`).run(sessionId)
}

/** D789 (amending D603), D614: a /restart is a resume start under the same
 *  session id with no session end recorded before it: the registration this
 *  start resumes is still open (`ended` empty). An exit, a /clear or a
 *  session found gone records an end, so a resume after any of them is an
 *  ordinary resume (D373, D908). A crash followed by `--resume` reads as a
 *  restart too; that agent also has its conversation back. A session whose
 *  start a build before migration 045 recorded (`started_schema` empty) is
 *  never read as one: no end was ever recorded for it. Read BEFORE the
 *  start's own writes: recordSessionProcess reopens an ended registration.
 *  Claude Code only: Codex sends no session-end event, so the caller asks
 *  this for a Claude Code start alone. */
export function isRestartStart(db: RegistryHandle, sessionId: string, source: string): boolean {
  if (source !== 'resume' || !hasRegistry(db) || !registryHasColumn(db, 'ended')) return false
  // A session registered before migration 045 has no `started_schema`: a
  // build that recorded ends never saw its start, so no end was ever
  // recorded for it and its empty `ended` says nothing (it exited under a
  // build with no session-end hook). Its first resume is an ordinary one,
  // as at main. A store without the column is such a store.
  if (!registryHasColumn(db, 'started_schema')) return false
  const row = db.prepare("SELECT ended, started_schema FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId) as { ended: string | null; started_schema: number | null } | undefined
  return row !== undefined && row.ended === null && row.started_schema !== null
}

// ── A later start finds a session gone (D528) ──────────────────────

/** Why a session was left as it is. */
export type Undecided = 'other-host' | 'other-numbering' | 'start-unreadable' | 'unknown' | 'waiting'

/** What a verdict was formed on: the whole observed tuple of the session's
 *  latest life, carried into the write and rechecked there (D951). */
export interface SessionJudged {
  session: string
  host: string | null
  pid: number
  start: number | null
  token: string | null
  ns: string | null
  /** COALESCE(resumed_at, started_at) when the verdict was formed. */
  life: number
}

export interface GonePass {
  /** Sessions found gone and settled by this start. */
  gone: string[]
  /** Sessions left as they are, and why. */
  undecided: Array<{ session: string; why: Undecided }>
}

interface SelfRow { session_id: string; host: string | null; pid: number; proc_start: number | null; proc_start_token: string | null; proc_ns?: string | null; life: number }

/** A registration's latest life: `resumed_at` where it was started again. */
function lifeOf(db: RegistryHandle, alias = ''): string {
  return registryHasColumn(db, 'resumed_at') ? `COALESCE(${alias}resumed_at, ${alias}started_at)` : `${alias}started_at`
}

/** The verdict on one session's recorded process, from this host. */
export function judgeSessionProcess(row: { host: string | null; pid: number; start: number | null; token: string | null; ns: string | null }, probe: ProcessProbe): 'gone' | 'live' | Undecided {
  if (row.host === null || row.host !== probe.host()) return 'other-host'
  const readerNs = probe.pidNamespace ? probe.pidNamespace('self') : null
  if ((row.ns ?? null) !== (readerNs ?? null)) return 'other-numbering'
  const exists = probe.exists(row.pid)
  if (exists === false) return 'gone'
  if (exists === null) return 'unknown'
  const same = sameProcessStart({ start: row.start, token: row.token }, { start: probe.startMoment(row.pid), token: probe.startToken?.(row.pid) ?? null })
  if (same === null) return 'start-unreadable'
  return same ? 'live' : 'gone'
}

/**
 * The read half of the notice: every other session of this store whose
 * client process was recorded, not already found gone, with something left
 * to settle (no end recorded, or an open launch, or a live subagent), judged
 * from this host. Reads only; nothing is held while /proc is read.
 */
export function judgeOtherSessions(db: RegistryHandle, self: string, o: { probe?: ProcessProbe; waiting?: (session: string) => boolean; continues?: readonly string[] } = {}): { gone: SessionJudged[]; undecided: GonePass['undecided'] } {
  const out: { gone: SessionJudged[]; undecided: GonePass['undecided'] } = { gone: [], undecided: [] }
  if (!hasRegistry(db) || !registryHasColumn(db, 'pid') || !registryHasColumn(db, 'ended')) return out
  const probe = o.probe ?? hostProbe
  const ns = registryHasColumn(db, 'proc_ns')
  // A session is read where it has no end recorded, or holds open work
  // (holdersOfOpenWork): its own, or what a /clear carried to it, also one
  // whose end the client's word recorded (D966). Each read is a seek or a
  // scan of a partial index (migration 050): never every old session.
  const holding = holdersOfOpenWork(db).filter((c) => c !== self)
  const columns = `s.session_id, s.host, s.pid, s.proc_start, s.proc_start_token${ns ? ', s.proc_ns' : ''}, ${lifeOf(db, 's.')} AS life, s.started_at`
  const kind = registryHasColumn(db, 'kind') ? " AND COALESCE(s.kind, '') != 'worker'" : ''
  const unended = db.prepare(
    `SELECT ${columns} FROM session_registry s WHERE s.agent_id = '' AND s.pid IS NOT NULL AND s.ended IS NULL AND s.session_id != ?${kind}`,
  ).all(self) as Array<SelfRow & { started_at: number }>
  const held = holding.length === 0 ? [] : db.prepare(
    `SELECT ${columns} FROM session_registry s WHERE s.session_id IN (${inList(holding.length)}) AND s.agent_id = '' AND s.pid IS NOT NULL AND COALESCE(s.ended, '') != ?${kind}`,
  ).all(...holding, SESSION_GONE) as Array<SelfRow & { started_at: number }>
  const seen = new Set<string>()
  const rows = [...unended, ...held].filter((r) => (seen.has(r.session_id) ? false : (seen.add(r.session_id), true)))
    .sort((a, b) => a.started_at - b.started_at || (a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0))
  // The sessions the starting one continues (its /clear chain as the store
  // links it, and the predecessor its start names, with that one's chain):
  // the same conversation going on, never judged by its own start (D603).
  const continued = new Set([...registryChainOf(db, self), ...(o.continues ?? []).flatMap((c) => registryChainOf(db, c))])
  for (const r of rows) {
    if (continued.has(r.session_id)) continue
    const v = judgeSessionProcess({ host: r.host, pid: r.pid, start: r.proc_start, token: r.proc_start_token, ns: r.proc_ns ?? null }, probe)
    if (v === 'live') continue
    if (v !== 'gone') { out.undecided.push({ session: r.session_id, why: v }); continue }
    if (o.waiting?.(r.session_id) === true) { out.undecided.push({ session: r.session_id, why: 'waiting' }); continue }
    out.gone.push({ session: r.session_id, host: r.host, pid: r.pid, start: r.proc_start, token: r.proc_start_token, ns: r.proc_ns ?? null, life: r.life })
  }
  return out
}

/** The write half of the notice for one session found gone, in one
 *  immediate transaction the caller opens: it settles only while the
 *  session's own registration still holds the whole tuple the verdict was
 *  formed on (host, numbering of processes, process, its start moment and
 *  token, and its latest life: a resume that registered in between, even of
 *  the same process number, is left live, D951) and has not been found gone;
 *  then its own registration reads gone where it has no end recorded
 *  (noticed then by that start), and its workflows are stopped with it.
 *  Returns whether this call settled anything, so the caller reports a
 *  session found gone only then. */
export function settleGoneSession(db: RegistryHandle, judged: SessionJudged, o: { noticingSession: string; at: number }): boolean {
  const noticer = sessionGoneNoticer(o.noticingSession)
  const ns = registryHasColumn(db, 'proc_ns')
  const still = db.prepare(
    `SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = '' AND host IS ? AND pid = ? AND proc_start IS ? AND proc_start_token IS ?${ns ? ' AND proc_ns IS ?' : ''}
        AND ${lifeOf(db)} = ? AND COALESCE(ended, '') != ?`,
  ).get(judged.session, judged.host, judged.pid, judged.start, judged.token, ...(ns ? [judged.ns] : []), judged.life, SESSION_GONE)
  if (still === undefined) return false
  const before = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
  db.prepare(
    "UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ? WHERE session_id = ? AND agent_id = '' AND ended IS NULL",
  ).run(SESSION_GONE, o.at, noticer, judged.session)
  stopCarriedBy(db, judged.session, o.at, noticer)
  // Settled only where this transaction changed something (D951): a second
  // start that judged the same session finds it already settled.
  return (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n > before
}

/** A transaction on a hook's handle (one BEGIN IMMEDIATE, rolled back on a
 *  throw), or the store's own where it has one. */
export function inImmediate<T>(db: RegistryHandle & { exec?: (sql: string) => unknown; transaction?: unknown }, fn: () => T): T {
  const store = db as { transaction?: (f: () => T, o: { mode: 'immediate' }) => T }
  if (typeof store.transaction === 'function') return store.transaction(fn, { mode: 'immediate' })
  const raw = db as { exec(sql: string): unknown }
  raw.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    raw.exec('COMMIT')
    return out
  } catch (err) {
    try { raw.exec('ROLLBACK') } catch { /* already rolled back */ }
    throw err
  }
}

/**
 * The notice (D528): a session's start, run live, finds every other session
 * of this store whose process is gone and settles each, one immediate
 * transaction a session, at the start's moment, by that start. Returns what
 * it settled and what it left undecided, and why.
 */
export function noticeGoneSessions(db: RegistryHandle & { exec?: (sql: string) => unknown }, o: { session: string; at: number; probe?: ProcessProbe; waiting?: (session: string) => boolean; continues?: readonly string[] }): GonePass {
  const judged = judgeOtherSessions(db, o.session, { ...(o.probe ? { probe: o.probe } : {}), ...(o.waiting ? { waiting: o.waiting } : {}), ...(o.continues ? { continues: o.continues } : {}) })
  const pass: GonePass = { gone: [], undecided: judged.undecided }
  for (const j of judged.gone) {
    if (inImmediate(db, () => settleGoneSession(db, j, { noticingSession: o.session, at: o.at }))) pass.gone.push(j.session)
  }
  return pass
}

// ── A session given way to another under its client's process (G-4) ──

/**
 * D1170: whether the store shows `session` over or continued by `named`,
 * the session its client's process marker now names: its own registration
 * has an end recorded (its end event, or a later start that found it
 * gone), or `named` is linked to it by a /clear (`session_chain:<named>`)
 * or as its branch (`session_fork:<named>`, kind `branch`). The warm
 * server (server.ts resolveCcSession) follows the marker only then; a
 * session the store shows going on keeps the tools' writes, whatever
 * other session (a `claude agents` screen's) rewrote the marker under the
 * same client process. A copy (/fork) continues nothing: the original
 * goes on (D893). One read, one statement. Null where the store cannot be
 * read for it (the caller keeps what it had).
 */
export function sessionGaveWayTo(db: RegistryHandle, session: string, named: string): boolean | null {
  try {
    const ended = hasRegistry(db) && registryHasColumn(db, 'ended')
      ? "EXISTS (SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = '' AND ended IS NOT NULL) OR "
      : ''
    const r = db.prepare(
      `SELECT (${ended}EXISTS (SELECT 1 FROM store_config WHERE key = ? AND value = ?)
         OR EXISTS (SELECT 1 FROM store_config WHERE key = ? AND json_valid(value)
           AND json_extract(value, '$.origin') = ? AND json_extract(value, '$.kind') = 'branch')) AS over`,
    ).get(...(ended ? [session] : []), SESSION_LINK_PREFIX + named, JSON.stringify(session), FORK_LINK_PREFIX + named, session) as { over: number } | undefined
    return r === undefined ? null : r.over === 1
  } catch { return null }
}

// ── A session's read (D519, D528, D649) ─────────────────────────────

/** What a session reads as. */
export const SESSION_STATE_LIVE = 'live'
export const SESSION_STATE_ENDED = 'ended'
export const SESSION_STATE_GONE = 'gone'
export const SESSION_STATE_NO_END = 'no end recorded'
/** What a reader is told of a session the store cannot judge from here. */
export const CANNOT_BE_CHECKED = 'cannot be checked from here'

const isoOf = (t: number): string => new Date(t * 1000).toISOString()

/** The reason the newest held session end event of `sessionId` gave, or null. */
function heldEndReasonOf(db: RegistryHandle, sessionId: string): string | null {
  try {
    const r = db.prepare("SELECT payload FROM held_events WHERE kind = 'session-end' AND session_id = ? ORDER BY received_at DESC, id DESC LIMIT 1").get(sessionId) as { payload: string } | undefined
    if (!r) return null
    return sessionEndReasonOf(JSON.parse(r.payload) as Record<string, unknown>)
  } catch { return null }
}

/**
 * One session's own registration as a reader reads it (choice 2 of unit 5:
 * the export tool's `session`): when it started; its end and the reason the
 * client gave; or that a later start found it gone, when and by what, with
 * no time of death; or, with no end recorded, whether its client's process
 * runs on this machine, and where that cannot be told, why. Reads only:
 * finding a session gone here settles nothing (the next start does). Null
 * where the registry holds no such session.
 */
export function sessionReadOf(db: RegistryHandle, sessionId: string, o: { probe?: ProcessProbe; clientWordsMark: string }): Record<string, unknown> | null {
  if (!hasRegistry(db)) return null
  const hasEnd = registryHasColumn(db, 'ended')
  const hasPid = registryHasColumn(db, 'pid')
  const ns = registryHasColumn(db, 'proc_ns')
  const from = registryHasColumn(db, PROC_FROM_COLUMN)
  const row = db.prepare(
    `SELECT started_at${hasEnd ? ', ended, noticed_at, noticed_by' : ''}${hasPid ? ', host, pid, proc_start, proc_start_token' : ''}${ns ? ', proc_ns' : ''}${from ? `, ${PROC_FROM_COLUMN} AS proc_from` : ''}
       FROM session_registry WHERE session_id = ? AND agent_id = ''`,
  ).get(sessionId) as { started_at: number; ended?: string | null; noticed_at?: number | null; noticed_by?: string | null; host?: string | null; pid?: number | null; proc_start?: number | null; proc_start_token?: string | null; proc_ns?: string | null; proc_from?: string | null } | undefined
  if (!row) return workerClientReadOf(db, sessionId)
  // D1739: the place it was registered, in every state of the read.
  const base = { session_id: sessionId, started_at: isoOf(row.started_at), ...registeredPlaceOf(db, sessionId), ...forkFactsOf(db, sessionId) }
  // D967: the process it is judged by was taken at its /clear.
  const taken = row.proc_from != null ? { client_process: processTakenLine(row.proc_from) } : {}
  if (row.ended === SESSION_ENDED_BY_EVENT && row.noticed_at != null) {
    const reason = heldEndReasonOf(db, sessionId)
    return {
      ...base, state: SESSION_STATE_ENDED, ended_at: isoOf(row.noticed_at),
      reason: reason !== null ? { text: reason, mark: o.clientWordsMark } : 'the client gave none',
      recorded_by: row.noticed_by ?? null,
    }
  }
  if (row.ended === SESSION_GONE && row.noticed_at != null) {
    return {
      ...base, ...taken, state: SESSION_STATE_GONE, noticed_at: isoOf(row.noticed_at), noticed_by: row.noticed_by ?? null,
      ended_at: 'not known: the journal records only the moment it found the session gone',
    }
  }
  if (row.pid == null) {
    return {
      ...base, state: SESSION_STATE_NO_END,
      checked: `${CANNOT_BE_CHECKED}: no client process was recorded for it (a session registered before 0.1.0-beta.5, a client this build cannot check, or any session on Windows, where the hook's parent is the shell that runs it, not the client), so it is never found gone`,
    }
  }
  const v = judgeSessionProcess({ host: row.host ?? null, pid: row.pid, start: row.proc_start ?? null, token: row.proc_start_token ?? null, ns: row.proc_ns ?? null }, o.probe ?? hostProbe)
  if (v === 'live') return { ...base, ...taken, state: SESSION_STATE_LIVE, checked: `its client's process ${row.pid} runs on this machine` }
  if (v === 'gone') return { ...base, ...taken, state: SESSION_STATE_NO_END, checked: `its client's process ${row.pid} no longer runs on this machine; the next session start in this store records it gone and settles what it left open` }
  const why: Record<Exclude<Undecided, 'waiting'>, string> = {
    'other-host': `it was registered on another machine (${JSON.stringify(row.host ?? 'unknown')})`,
    'other-numbering': 'its process was numbered apart from this reader\'s (a sandbox\'s numbering of processes)',
    'start-unreadable': `the start of process ${row.pid} cannot be read here, so it cannot be told from a successor that took its number`,
    unknown: `this machine cannot say whether process ${row.pid} exists`,
  }
  return { ...base, ...taken, state: SESSION_STATE_NO_END, checked: `${CANNOT_BE_CHECKED}: ${why[v as Exclude<Undecided, 'waiting'>]}` }
}

/** D1730, D1739: where a session was registered, in every state of its read,
 *  from what its registration holds: the worktree and branch in the words a
 *  session's start uses (placeInWords), the main checkout where it holds a
 *  top level and no worktree, and where it holds none of the three, the word
 *  that it holds none. Nothing is inferred and a path is never shown. */
function registeredPlaceOf(db: RegistryHandle, sessionId: string): Record<string, string> {
  const col = (c: string): string => (registryHasColumn(db, c) ? c : 'NULL')
  try {
    const r = db.prepare(`SELECT ${col('worktree')} AS worktree, ${col('branch')} AS branch, ${col('toplevel')} IS NULL AS no_top FROM session_registry WHERE session_id = ? AND agent_id = ''`)
      .get(sessionId) as { worktree: string | null; branch: string | null; no_top: number } | undefined
    if (!r) return {}
    if (r.worktree == null && r.branch == null && r.no_top) return { registered: 'the registry holds no worktree, branch or checkout for it' }
    return { registered: placeInWords(r.worktree, r.branch) }
  } catch { return {} }
}

/** What a session read says of a client process taken at a /clear (D967). */
export function processTakenLine(from: string): string {
  return `its own start recorded no client process, so it is judged by the one its /clear kept, taken from the session it continued, ${from}`
}

/** A client session that is a worker's (D295, D888): no self of its own,
 *  linked to the worker lane its ticket door registered. It is read as the
 *  worker of its run, never as a fork; null where no worker names it. */
function workerClientReadOf(db: RegistryHandle, sessionId: string): Record<string, unknown> | null {
  if (!registryHasColumn(db, 'client_sessions')) return null
  try {
    const r = db.prepare(`SELECT session_id, run, agent_type AS role, client_sessions FROM session_registry WHERE kind = 'worker' AND client_sessions IS NOT NULL AND instr(client_sessions, ?) > 0 LIMIT 1`)
      .get(JSON.stringify(sessionId)) as { session_id: string; run: string | null; role: string | null; client_sessions: string } | undefined
    if (!r) return null
    const links = JSON.parse(r.client_sessions) as Array<{ id: string; linked_by?: string; at?: number }>
    const link = links.find((l) => l.id === sessionId)
    if (!link) return null
    return {
      session_id: sessionId, state: 'worker',
      worker: { lane: r.session_id, run: r.run, role: r.role, linked_by: link.linked_by ?? null, ...(typeof link.at === 'number' ? { linked_at: isoOf(link.at) } : {}) },
      says: `the client session of the ${r.role ?? 'unnamed'} worker${r.run !== null ? ` of the run "${r.run}"` : ''}, in the worker lane ${r.session_id}: no self of this checkout and never a fork`,
    }
  } catch { return null }
}

/** What a session read says of forks (D860, D867, D868, D872): where the
 *  session was forked from, by what sign and of what kind, or that it is a
 *  fork whose origin is not known; and the forks recorded as coming from
 *  it. A session of neither carries neither key. */
export function forkFactsOf(db: RegistryHandle, sessionId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const link = forkLinkOf(db, sessionId)
  if (link !== null) out['forked_from'] = forkedFromRead(link)
  const forks = forksOf(db, sessionId)
  if (forks.length > 0) {
    out['forks'] = forks.map((f) => ({ session: f.session, kind: FORK_KIND_READ[f.link.kind], sign: f.link.sign, at: isoOf(f.link.at) }))
    const branch = forks.filter((f) => f.link.kind === 'branch')
    if (branch.length > 0) out['branched_to'] = branch[branch.length - 1]!.session
  }
  return out
}

const FORK_KIND_READ: Readonly<Record<ForkLink['kind'], string>> = {
  branch: 'a branch', copy: 'a copy', event: 'linked by an event', unknown: 'origin not known',
}

/** A fork's own link as a reader reads it. */
function forkedFromRead(l: ForkLink): Record<string, unknown> {
  if (l.origin === null) {
    return { session: null, kind: FORK_KIND_READ.unknown, says: `a fork whose origin is not known: ${l.sign}; it is never linked by its folder, the time it started or being the newest session` }
  }
  return {
    session: l.origin, kind: FORK_KIND_READ[l.kind], sign: l.sign, linked_at: isoOf(l.at),
    ...(l.kind === 'branch' && l.awaitsPrompt === true
      ? { corroborated: 'not yet: the client\'s provenance row alone names it a branch; the prompt id its start carried has not been matched to an end given the reason "resume"' }
      : {}),
    ...(l.start === 'not seen'
      ? {
        start: 'not seen by the journal',
        not_known: `the journal never saw this session's start (an install from before the fork's start was wired), so the moment of its start, what its start carried, the line it would have been told there, and which session its agent's own writes before ${isoOf(l.at)} belong to are not known: they were stamped with the session its client last started`,
      }
      : {}),
  }
}

// ── What the journal cannot watch (the doctor's row) ────────────────

/** The sessions of a store with no end recorded, and how many of them have
 *  no client process recorded, so a kill of one is never noticed (D528):
 *  a client this build does not recognise (clientOf), a hook command with a
 *  process in front of the hook, any session on Windows (recordable-
 *  ClientProcess records none there). Only sessions whose start a build of
 *  schema 45 or later recorded are counted (owner ruling 20,
 *  `started_schema`): a session from before keeps no process facts by
 *  construction and is left out. Read only; null where the store keeps no
 *  such facts. */
export function unwatchedSessions(db: RegistryHandle): { open: number; unwatched: number } | null {
  if (!hasRegistry(db) || !registryHasColumn(db, 'pid') || !registryHasColumn(db, 'ended') || !registryHasColumn(db, 'started_schema')) return null
  const r = db.prepare(
    `SELECT COUNT(*) AS open, SUM(CASE WHEN pid IS NULL THEN 1 ELSE 0 END) AS unwatched FROM session_registry
      WHERE agent_id = '' AND ended IS NULL AND COALESCE(kind, '') != 'worker' AND started_schema IS NOT NULL`,
  ).get() as { open: number; unwatched: number | null }
  return { open: r.open, unwatched: r.unwatched ?? 0 }
}

/** The doctor's row on it, in its voice; null where there is nothing to say. */
export function unwatchedSessionsRow(u: { open: number; unwatched: number } | null): { status: 'ok'; detail: string } | null {
  if (u === null || u.unwatched === 0) return null
  return {
    status: 'ok',
    detail: `${u.unwatched} of ${u.open} ${u.open === 1 ? 'session' : 'sessions'} with no end recorded ${u.unwatched === 1 ? 'has' : 'have'} no client process recorded, so a kill of ${u.unwatched === 1 ? 'it' : 'one of them'} is never noticed`
      + ' (a client this build does not recognise, a hook command with a process in front of the hook, or any session on Windows, where the hook\'s parent is the shell that runs it, not the client; sessions from before 0.1.0-beta.5 are left out);'
      + ' treecontext_export with session reads one',
  }
}
