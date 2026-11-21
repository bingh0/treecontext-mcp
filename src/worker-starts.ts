/**
 * Workers a dynamic workflow's subagent starts (D507, D508, D530, D531,
 * D633): which lane started a `treecontext run` worker, and so which
 * workflow run it belongs to.
 *
 * Nothing the client sends names a worker's starter. A worker's own Claude
 * Code session (`claude -p`) carries no agent id, no parent and no ticket,
 * and no variable of a workflow subagent's shell names the subagent (the
 * recordings of 2.1.330, tests/fixtures/claude-code-hooks/README.md). What
 * the journal has, and all this module reads:
 *
 *  - the starting call: the subagent's Bash call, its PostToolUse captured
 *    under the subagent's agent id, whose command holds `treecontext run`
 *    and its flags, and whose output holds the door's own line naming the
 *    worker's session ("... (session worker-<id>) exited ..."), empty for a
 *    worker started detached. A worker that starts a worker makes the same
 *    call from its own client session, which its session-start hook linked
 *    to its lane (D295);
 *  - the worker's registration: its ticket's run, role, key and declared
 *    parent, and the moment the door registered it;
 *  - time order.
 *
 * Each is a hint the client does not document, so none is depended on alone
 * (the owner's ruling of 2026-11-19, D525, D526, D572): the call ties a
 * worker by the door's line in its output where the output has one (the
 * door's line names the one session); else by its command, where exactly
 * one worker registered while the call ran or soon after has the ticket the
 * command spells, and that worker is the only one any such call could have
 * started. Where neither holds, the worker is tied to nothing and is placed
 * by its ticket alone (D531): under the lane its declared parent names, when
 * that is a lane of the run, marked declared. The assumptions are named on
 * the fence (fence.md, "Workers under a workflow"):
 *  (h1) the client puts a Bash command's standard error into the call's
 *       reported output (the door writes its line to standard error; the
 *       recordings show it in `tool_response.stdout`);
 *  (h2) the call's `tool_input.command` is the command as run;
 *  (h3) `duration_ms` is how long the call ran.
 * The variable `CLAUDE_CODE_SESSION_ID` (the launching session, in a
 * subagent's shell) reaches this module only as what a ticket declares: it
 * ties nothing.
 *
 * Where the evidence is read and the tie written: the starting call is
 * noted on its starter's registration at the call's PostToolUse
 * (`worker_calls`), and the tie is tried there, at the starter's stop, and
 * at the workflow's result, each an idempotent pass of the same function
 * (tieWorkerStarts), so a worker the door registered after its detached
 * call returned is tied at the next of them. Columns of migration 046.
 *
 * Where the rulings were silent, the builder's picks are marked "choice N"
 * where they are made; the list is in unit 18's report.
 */
import type { RegistryHandle } from './persistence/session-registry.js'
import { hasRegistry, registryChainOf, registryHasColumn } from './persistence/session-registry.js'
import { workerLaneOf, WORKER_AGENT_ID } from './persistence/leg-registry.js'
import { SUBAGENT_SUMMARY_KIND } from './run-kinds.js'
import { subagentOutcomeOf, OUTCOME_LIVE, type SubagentOutcome } from './subagent-endings.js'
import { noteSighting, noteWorking } from './field-check.js'

/** How every line of the ticket door opens (ticket-door.ts
 *  DOOR_LINE_PREFIX, spelled again here so the hooks need not load the
 *  door; tests/worker-starts.test.ts holds the two equal). */
export const DOOR_LINE_OPENS = 'treecontext:'
const DOOR_LINE_PREFIX = DOOR_LINE_OPENS

// ── Columns (migration 046) ──────────────────────────────────────────

/** On a starter's registration (a workflow subagent, or a worker whose
 *  client made the call): the `treecontext run` calls captured from its
 *  lane, a JSON list of StartingCall. */
export const WORKER_CALLS_COLUMN: [name: string, decl: string] = ['worker_calls', 'TEXT']
/** On a worker's registration: the lane that made the call that started it
 *  (a subagent's agent id, or a worker's session), what tied it
 *  (TIED_BY_*), the client's id of that call, and the workflow run the
 *  starter belongs to. Null on a worker no call was tied to. */
export const WORKER_STARTER_COLUMNS: Array<[name: string, decl: string]> = [
  ['started_by', 'TEXT'],
  ['started_by_src', 'TEXT'],
  ['started_by_call', 'TEXT'],
  ['worker_of_run', 'TEXT'],
]
export const WORKER_START_COLUMNS: Array<[name: string, decl: string]> = [WORKER_CALLS_COLUMN, ...WORKER_STARTER_COLUMNS]
export const WORKER_START_INDEX_DDL = [
  'CREATE INDEX IF NOT EXISTS idx_session_registry_worker_of_run ON session_registry (worker_of_run) WHERE worker_of_run IS NOT NULL;',
  'CREATE INDEX IF NOT EXISTS idx_session_registry_worker_calls ON session_registry (started_at) WHERE worker_calls IS NOT NULL;',
].join('\n')

/** Whether the registry carries migration 046's columns. A store below it
 *  ties nothing and reads no worker of a workflow run. */
export function hasWorkerStartColumns(db: RegistryHandle): boolean {
  return hasRegistry(db) && registryHasColumn(db, 'worker_of_run') && registryHasColumn(db, 'worker_calls')
}

/** What tied a worker to the call that started it. */
export const TIED_BY_DOOR_LINE = 'door line'
export const TIED_BY_COMMAND = 'command'
export type TiedBy = typeof TIED_BY_DOOR_LINE | typeof TIED_BY_COMMAND

// ── Reading a call ───────────────────────────────────────────────────

/** One `treecontext run` in a command, by its ticket flags. A value the
 *  shell would expand (`"$CLAUDE_CODE_SESSION_ID"`) is not known: null, and
 *  `expanded` names the flag. */
export interface RunInvocation {
  run: string | null
  role: string | null
  key: string | null
  noKey: boolean
  parent: string | null
  /** The flags whose value the shell expands, so the command does not spell it. */
  expanded: string[]
}

/** A starting call as noted on its starter's registration. */
export interface StartingCall {
  /** The client's id for the call (`tool_use_id`). */
  call: string
  /** The moment its PostToolUse arrived, unix seconds. */
  at: number
  /** When it began: `at` less the call's `duration_ms`, where given (h3). */
  began: number | null
  invocations: RunInvocation[]
  /** The worker sessions the door's lines in its output name (h1), in order. */
  workers: string[]
  /** Whether the command runs anything in the background or sends output
   *  elsewhere (`&`, a redirection): its output then owes no door line. */
  detaches?: boolean
}

interface Token { text: string; expands: boolean; op: boolean }

/** A command split as a POSIX shell splits words, enough to read flags:
 *  quotes, backslashes, and the operators that end a command. A `$` outside
 *  single quotes marks the word as one the shell expands. */
function tokens(command: string): Token[] {
  const out: Token[] = []
  let cur = ''
  let expands = false
  let has = false
  const push = (): void => { if (has) out.push({ text: cur, expands, op: false }); cur = ''; expands = false; has = false }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    if (c === "'") {
      const end = command.indexOf("'", i + 1)
      const stop = end === -1 ? command.length : end
      cur += command.slice(i + 1, stop); has = true; i = stop
    } else if (c === '"') {
      i++
      while (i < command.length && command[i] !== '"') {
        if (command[i] === '\\' && i + 1 < command.length) { cur += command[i + 1]; i += 2; continue }
        if (command[i] === '$' || command[i] === '`') expands = true
        cur += command[i]; i++
      }
      has = true
    } else if (c === '\\' && i + 1 < command.length) {
      if (command[i + 1] !== '\n') { cur += command[i + 1]; has = true }
      i++
    } else if (c === ' ' || c === '\t') {
      push()
    } else if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '>' || c === '<' || c === '(' || c === ')') {
      push()
      const two = command.slice(i, i + 2)
      if (two === '&&' || two === '||' || two === '>>' || two === '2>' || two === '&>') { out.push({ text: two, expands: false, op: true }); i++ } else out.push({ text: c, expands: false, op: true })
    } else {
      if (c === '$' || c === '`') expands = true
      cur += c; has = true
    }
  }
  push()
  return out
}

const isTreecontext = (t: Token): boolean => !t.op && (t.text === 'treecontext' || t.text.endsWith('/treecontext'))

/** Every `treecontext run` a command holds, by its ticket flags (h2). */
export function runInvocationsOf(command: string): RunInvocation[] {
  const ts = tokens(command)
  const out: RunInvocation[] = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (!isTreecontext(ts[i]!) || ts[i + 1]!.op || ts[i + 1]!.text !== 'run') continue
    const inv: RunInvocation = { run: null, role: null, key: null, noKey: false, parent: null, expanded: [] }
    let j = i + 2
    for (; j < ts.length; j++) {
      const t = ts[j]!
      if (t.op || t.text === '--') break
      const eq = t.text.indexOf('=')
      const flag = t.text.startsWith('--') && eq > 0 ? t.text.slice(0, eq) : t.text
      if (flag === '--no-key') { inv.noKey = true; continue }
      if (flag !== '--run' && flag !== '--role' && flag !== '--key' && flag !== '--parent') continue
      const v: Token | undefined = eq > 0 && t.text.startsWith('--') ? { text: t.text.slice(eq + 1), expands: t.expands, op: false } : ts[j + 1]
      if (!(eq > 0 && t.text.startsWith('--'))) j++
      if (v === undefined || v.op) break
      const name = flag.slice(2) as 'run' | 'role' | 'key' | 'parent'
      if (v.expands) { inv.expanded.push(name); continue }
      inv[name] = v.text
    }
    out.push(inv)
    i = j
  }
  return out
}

/** The worker sessions the door's own lines in a call's output name (h1):
 *  "treecontext: the <role> worker of the run "<run>" (session worker-<id>...". */
export function doorLineWorkersOf(output: string): string[] {
  const out: string[] = []
  for (const line of output.split('\n')) {
    if (!line.startsWith(DOOR_LINE_PREFIX)) continue
    const m = /\(session (worker-[0-9a-f]{8,})[,)]/.exec(line)
    if (m && !out.includes(m[1]!)) out.push(m[1]!)
  }
  return out
}

/** The text of a call's reported output: Claude Code's `{stdout, stderr}`,
 *  or a string. */
export function callOutputText(response: unknown): string {
  if (typeof response === 'string') return response
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return ''
  const r = response as Record<string, unknown>
  return [r['stdout'], r['stderr']].filter((x): x is string => typeof x === 'string').join('\n')
}

/** A starting call from a Bash call's PostToolUse, or null when its command
 *  holds no `treecontext run`. */
export function startingCallOf(o: { toolName: unknown; toolInput: unknown; response: unknown; callId: string | null; at: number; durationMs: unknown }): StartingCall | null {
  if (o.toolName !== 'Bash' || o.callId === null) return null
  const input = o.toolInput !== null && typeof o.toolInput === 'object' ? o.toolInput as Record<string, unknown> : null
  const command = typeof input?.['command'] === 'string' ? input['command'] : null
  if (command === null || !/\btreecontext\b[\s\S]*\brun\b/.test(command)) return null
  const invocations = runInvocationsOf(command)
  if (invocations.length === 0) return null
  const ms = typeof o.durationMs === 'number' && Number.isFinite(o.durationMs) && o.durationMs >= 0 ? o.durationMs : null
  const detaches = tokens(command).some((t) => t.op && (t.text === '&' || t.text === '>' || t.text === '>>' || t.text === '&>' || t.text === '<'))
  return { call: o.callId, at: o.at, began: ms !== null ? o.at - ms / 1000 : null, invocations, workers: doorLineWorkersOf(callOutputText(o.response)), detaches }
}

// ── Noting a call, and tying ─────────────────────────────────────────

/** The lane a call came from: a subagent's registration (along the /clear
 *  chain: a call begun before a /clear reports under the new session,
 *  D489) or the worker lane a client session is linked to. */
export interface StarterRef { sessionId: string; agentId: string }

export function starterOf(db: RegistryHandle, sessionId: string, agentId: string | null): StarterRef | null {
  if (agentId !== null && agentId !== '') {
    const q = db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ? AND COALESCE(kind, '') != 'worker'")
    for (const s of registryChainOf(db, sessionId)) if (q.get(s, agentId) !== undefined) return { sessionId: s, agentId }
    return null
  }
  // Choice 1: a call the main agent made itself starts no workflow's
  // worker; only a worker's client session is a starter without an agent id.
  const lane = workerLaneOf(db, sessionId)
  return lane !== null && lane.sessionId !== sessionId ? { sessionId: lane.sessionId, agentId: WORKER_AGENT_ID } : null
}

/** The most calls kept on one starter's registration (the newest). */
export const WORKER_CALLS_KEPT = 256

function callsIn(text: string | null): StartingCall[] {
  if (text === null || text === '') return []
  try {
    const v = JSON.parse(text) as unknown
    return Array.isArray(v) ? v.filter((c): c is StartingCall => c !== null && typeof c === 'object' && typeof (c as StartingCall).call === 'string' && Array.isArray((c as StartingCall).invocations)) : []
  } catch { return [] }
}

/** Note a starting call on its starter's registration, then tie. False
 *  where the store has no columns for it or the call's lane is no starter. */
export function noteStartingCall(db: RegistryHandle, o: { sessionId: string; agentId: string | null; call: StartingCall }): boolean {
  if (!hasWorkerStartColumns(db)) return false
  const starter = starterOf(db, o.sessionId, o.agentId)
  if (starter === null) return false
  const row = db.prepare('SELECT worker_calls FROM session_registry WHERE session_id = ? AND agent_id = ?').get(starter.sessionId, starter.agentId) as { worker_calls: string | null } | undefined
  const calls = callsIn(row?.worker_calls ?? null).filter((c) => c.call !== o.call.call)
  calls.push(o.call)
  db.prepare('UPDATE session_registry SET worker_calls = ? WHERE session_id = ? AND agent_id = ?')
    .run(JSON.stringify(calls.slice(-WORKER_CALLS_KEPT)), starter.sessionId, starter.agentId)
  tieWorkerStarts(db, o.call.at)
  return true
}

/** Whether a lane noted a starting call (its registration along the
 *  /clear chain), one indexed read: the stop's hook ties only then. */
export function startedWorkers(db: RegistryHandle, ref: StarterRef): boolean {
  if (!hasWorkerStartColumns(db)) return false
  const s = starterOf(db, ref.sessionId, ref.agentId)
  if (s === null) return false
  return db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ? AND worker_calls IS NOT NULL').get(s.sessionId, s.agentId) !== undefined
}

/** Choice 2: a worker the door registered from 2 s before its call began
 *  (two clocks) to 120 s after the call's PostToolUse (a detached start)
 *  may be the call's; the command must also spell its ticket. */
export const TIE_SLACK_BEFORE_SEC = 2
export const TIE_WINDOW_AFTER_SEC = 120

interface Starter { session_id: string; agent_id: string; kind: string | null; workflow_run?: string | null; worker_of_run: string | null; worker_calls: string | null }
interface Unbound { session_id: string; agent_type: string | null; run: string | null; run_key: string | null; parent_declared: string | null; started_at: number }

const declaredIdOf = (json: string | null): string | null => {
  if (json === null) return null
  try { const v = JSON.parse(json) as { id?: unknown }; return typeof v.id === 'string' ? v.id : null } catch { return null }
}

/** Whether a worker's ticket is the one an invocation spells, and it was
 *  registered in the call's window. */
function matches(inv: RunInvocation, call: StartingCall, w: Unbound): boolean {
  // The run and the role must be spelled: an invocation that leaves either
  // to the shell ties nothing by its command.
  if (inv.run === null || inv.role === null) return false
  if (inv.run !== w.run || inv.role !== w.agent_type) return false
  if (inv.noKey && w.run_key !== null) return false
  if (inv.key !== null && inv.key !== w.run_key) return false
  if (inv.parent !== null && inv.parent !== declaredIdOf(w.parent_declared)) return false
  const from = (call.began ?? call.at) - TIE_SLACK_BEFORE_SEC
  return w.started_at >= from && w.started_at <= call.at + TIE_WINDOW_AFTER_SEC
}

/**
 * Tie the workers whose starting call the journal noted to the lane that
 * made it, and give each the workflow run its starter belongs to. One pass,
 * idempotent: a tie once written stands. Returns how many were tied.
 */
export function tieWorkerStarts(db: RegistryHandle, _at: number): number {
  if (!hasWorkerStartColumns(db)) return 0
  const workflowCol = registryHasColumn(db, 'workflow_run')
  const starters = db.prepare(`SELECT session_id, agent_id, kind, ${workflowCol ? 'workflow_run, ' : ''}worker_of_run, worker_calls FROM session_registry WHERE worker_calls IS NOT NULL`).all() as unknown as Starter[]
  let tied = 0
  if (starters.length > 0) {
    const calls = starters.flatMap((s) => callsIn(s.worker_calls).map((c) => ({ starter: s, c })))
    const used = new Set((db.prepare('SELECT started_by_call FROM session_registry WHERE started_by_call IS NOT NULL').all() as Array<{ started_by_call: string }>).map((r) => r.started_by_call))
    const open = calls.filter((x) => !used.has(x.c.call))
    if (open.length > 0) {
      const from = Math.min(...open.map((x) => (x.c.began ?? x.c.at))) - TIE_SLACK_BEFORE_SEC
      const unbound = db.prepare(
        `SELECT session_id, agent_type, run, run_key, parent_declared, started_at FROM session_registry
          WHERE kind = 'worker' AND agent_id = ? AND started_by IS NULL AND started_at >= ?`,
      ).all(WORKER_AGENT_ID, from) as unknown as Unbound[]
      const free = new Map(unbound.map((w) => [w.session_id, w]))
      // A worker the door's line names is the call's whenever it registered
      // (the call's clock is the client's, the registration the door's).
      const named = [...new Set(open.flatMap((x) => x.c.workers))].filter((id) => !free.has(id))
      if (named.length > 0) {
        const one = db.prepare(`SELECT session_id, agent_type, run, run_key, parent_declared, started_at FROM session_registry
          WHERE session_id = ? AND kind = 'worker' AND agent_id = ? AND started_by IS NULL`)
        for (const id of named) { const w = one.get(id, WORKER_AGENT_ID) as Unbound | undefined; if (w) free.set(id, w) }
      }
      const tie = db.prepare(
        "UPDATE session_registry SET started_by = ?, started_by_src = ?, started_by_call = ? WHERE session_id = ? AND agent_id = ? AND kind = 'worker' AND started_by IS NULL",
      )
      const laneOf = (s: Starter): string => (s.agent_id === WORKER_AGENT_ID ? s.session_id : s.agent_id)
      const write = (s: Starter, c: StartingCall, worker: string, by: TiedBy): void => {
        const r = tie.run(laneOf(s), by, c.call, worker, WORKER_AGENT_ID) as { changes?: number | bigint }
        if (Number(r.changes ?? 0) > 0) {
          tied++
          watchDoorLine(db, s, c, worker, by)
        }
        free.delete(worker)
      }
      // The door's own line names the worker's session: the call that
      // printed it started that worker (h1).
      for (const { starter, c } of open) for (const w of c.workers) if (free.has(w) && w !== starter.session_id) write(starter, c, w, TIED_BY_DOOR_LINE)
      // Choice 3: a call whose output named its workers by the door's line
      // is read by those names alone; only a call whose output named none
      // (a worker started detached, its output sent elsewhere) is read by
      // its command, and only a pair that is each other's one match is tied.
      const byCommand = open.filter((x) => x.c.workers.length === 0)
      const pairs = byCommand.flatMap((x) => x.c.invocations.map((inv, i) => ({ x, i, cands: [...free.values()].filter((w) => w.session_id !== x.starter.session_id && matches(inv, x.c, w)) })))
      for (const p of pairs) {
        if (p.cands.length !== 1) continue
        const w = p.cands[0]!
        if (pairs.filter((q) => q.cands.includes(w)).length !== 1) continue
        if (free.has(w.session_id)) write(p.x.starter, p.x.c, w.session_id, TIED_BY_COMMAND)
      }
    }
  }
  propagateRuns(db)
  return tied
}

/** The field check of hint h1 (field-check.ts `worker-door-line`): a tie
 *  by the door's line is the hint seen working; a tie by the command, of a
 *  call that ran in the foreground, sent nothing elsewhere and returned
 *  after its worker ended, is the hint looking broken (the door's line
 *  should have been in its output). Unsure, it says nothing. Best effort:
 *  the tie never depends on it. */
function watchDoorLine(db: RegistryHandle, s: Starter, c: StartingCall, worker: string, by: TiedBy): void {
  try {
    const cfg = db as unknown as Parameters<typeof noteWorking>[0]
    if (by === TIED_BY_DOOR_LINE) { noteWorking(cfg, 'worker-door-line', c.at); return }
    if (c.detaches !== false) return
    const w = db.prepare("SELECT stopped_at, run FROM session_registry WHERE session_id = ? AND agent_id = ?").get(worker, WORKER_AGENT_ID) as { stopped_at: number | null; run: string | null } | undefined
    if (!w || w.stopped_at === null || w.stopped_at > c.at) return
    noteSighting(cfg, { id: 'worker-door-line', at: c.at, version: null, run: s.workflow_run ?? s.worker_of_run ?? null, task: c.call })
  } catch { /* the check is best effort */ }
}

/** Give each tied worker the workflow run its starter belongs to: a
 *  subagent's lane's run (along its /clear chain), or the run of the worker
 *  that started it, as deep as the chain goes. A starter placed in its run
 *  only later (D669) gives its workers that run at the next pass. */
function propagateRuns(db: RegistryHandle): void {
  const pending = db.prepare("SELECT session_id, started_by FROM session_registry WHERE kind = 'worker' AND started_by IS NOT NULL AND worker_of_run IS NULL").all() as Array<{ session_id: string; started_by: string }>
  if (pending.length === 0) return
  const workflowCol = registryHasColumn(db, 'workflow_run')
  const ofSubagent = workflowCol ? db.prepare("SELECT workflow_run AS run FROM session_registry WHERE agent_id = ? AND agent_id != '' AND workflow_run IS NOT NULL LIMIT 1") : null
  const ofWorker = db.prepare('SELECT worker_of_run AS run FROM session_registry WHERE session_id = ? AND agent_id = ? AND worker_of_run IS NOT NULL')
  const set = db.prepare("UPDATE session_registry SET worker_of_run = ? WHERE session_id = ? AND agent_id = ? AND worker_of_run IS NULL")
  let left = pending
  for (let depth = 0; depth < 32 && left.length > 0; depth++) {
    const next: typeof left = []
    for (const p of left) {
      const run = (ofWorker.get(p.started_by, WORKER_AGENT_ID) as { run: string } | undefined)?.run
        ?? (ofSubagent?.get(p.started_by) as { run: string } | undefined)?.run ?? null
      if (run !== null) set.run(run, p.session_id, WORKER_AGENT_ID)
      else next.push(p)
    }
    if (next.length === left.length) break
    left = next
  }
}

// ── Reading a run's workers ──────────────────────────────────────────

/** One worker of a workflow run, as a reader of the run reads it. */
export interface RunWorker {
  /** The worker's own session (its lane). */
  id: string
  role: string | null
  key: string | null
  /** The run its ticket names (a treecontext run, not the workflow's). */
  ticketRun: string | null
  /** The lane it sits under: the one whose call started it, else the one
   *  its ticket declares. */
  under: string
  underKind: 'subagent' | 'worker'
  /** What placed it there. */
  placedBy: TiedBy | 'declared'
  /** The call that started it, where tied. */
  call: string | null
  /** The parent its ticket declares, as declared. */
  declaredParent: string | null
  /** Whether the declared parent is another lane than the one that made
   *  the call (D531); never true for a worker placed by its ticket alone. */
  parentsDiffer: boolean
  startedAt: number
  stoppedAt: number | null
  ended: string | null
  noticedAt: number | null
  noticedBy: string | null
  /** Its newest summary row, by id and moment, or null. */
  summary: { id: string; at: number } | null
}

interface RawWorker {
  session_id: string; agent_type: string | null; run: string | null; run_key: string | null; parent_session: string | null
  parent_declared: string | null; started_at: number; stopped_at: number | null; ended: string | null; noticed_at: number | null; noticed_by: string | null
  started_by: string | null; started_by_src: string | null; started_by_call: string | null; client_sessions: string | null
}

const clientSessionsOf = (json: string | null): string[] => {
  if (json === null) return []
  try { const v = JSON.parse(json) as unknown; return Array.isArray(v) ? v.map((c) => (c as { id?: unknown }).id).filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}

function summaryOf(db: RegistryHandle, session: string): { id: string; at: number } | null {
  try {
    const r = db.prepare(
      "SELECT node_id, created_at FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
    ).get(session, SUBAGENT_SUMMARY_KIND) as { node_id: string; created_at: number } | undefined
    return r ? { id: r.node_id, at: r.created_at } : null
  } catch { return null }
}

/**
 * The workers of a workflow run (D507, D530, D531, D633), oldest start
 * first: those tied to a call of one of its lanes (worker_of_run), and those
 * no call was tied to whose ticket declares one of its lanes as the parent
 * (a subagent of the run by its agent id, or a worker of the run by its
 * session or a client session linked to it), as deep as the chain goes.
 * Each once.
 */
export function workersOfRun(db: RegistryHandle, run: string, subagents: readonly string[]): RunWorker[] {
  if (!hasWorkerStartColumns(db)) return []
  const cols = 'session_id, agent_type, run, run_key, parent_session, parent_declared, started_at, stopped_at, ended, noticed_at, noticed_by, started_by, started_by_src, started_by_call, client_sessions'
  const tied = db.prepare(`SELECT ${cols} FROM session_registry WHERE kind = 'worker' AND agent_id = ? AND worker_of_run = ? ORDER BY started_at, session_id`)
    .all(WORKER_AGENT_ID, run) as unknown as RawWorker[]
  const byId = new Map<string, RawWorker>(tied.map((w) => [w.session_id, w]))
  const subagentSet = new Set(subagents)
  // The lanes a declared parent may name: the run's subagents, its workers'
  // sessions and their linked client sessions (a worker's shell declares
  // its own client session, CLAUDE_CODE_SESSION_ID: a hint, read here only
  // to place a worker its call did not tie), each to the lane it is.
  const lanesNamed = new Map<string, { lane: string; kind: 'subagent' | 'worker' }>()
  for (const s of subagents) lanesNamed.set(s, { lane: s, kind: 'subagent' })
  const addWorker = (w: RawWorker): void => {
    lanesNamed.set(w.session_id, { lane: w.session_id, kind: 'worker' })
    for (const c of clientSessionsOf(w.client_sessions)) if (!lanesNamed.has(c)) lanesNamed.set(c, { lane: w.session_id, kind: 'worker' })
  }
  for (const w of tied) addWorker(w)
  const declaredOnly = new Map<string, RawWorker>()
  const q = db.prepare(`SELECT ${cols} FROM session_registry WHERE kind = 'worker' AND agent_id = ? AND started_by IS NULL AND parent_session = ?`)
  let frontier = [...lanesNamed.keys()]
  for (let depth = 0; depth < 32 && frontier.length > 0; depth++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const w of q.all(WORKER_AGENT_ID, id) as unknown as RawWorker[]) {
        if (byId.has(w.session_id) || declaredOnly.has(w.session_id)) continue
        declaredOnly.set(w.session_id, w)
        addWorker(w)
        next.push(w.session_id, ...clientSessionsOf(w.client_sessions))
      }
    }
    frontier = next
  }
  const kindOf = (lane: string): 'subagent' | 'worker' => (subagentSet.has(lane) ? 'subagent' : byId.has(lane) || declaredOnly.has(lane) ? 'worker' : lanesNamed.get(lane)?.kind ?? 'subagent')
  const out: RunWorker[] = []
  const common = (w: RawWorker): Omit<RunWorker, 'under' | 'underKind' | 'placedBy' | 'call' | 'parentsDiffer'> => ({
    id: w.session_id, role: w.agent_type, key: w.run_key, ticketRun: w.run, declaredParent: declaredIdOf(w.parent_declared) ?? w.parent_session,
    startedAt: w.started_at, stoppedAt: w.stopped_at, ended: w.ended, noticedAt: w.noticed_at, noticedBy: w.noticed_by, summary: summaryOf(db, w.session_id),
  })
  for (const w of tied) {
    const under = w.started_by!
    const declared = declaredIdOf(w.parent_declared) ?? w.parent_session
    // D633: a declared parent that is the starter itself (its agent id, its
    // session, or a client session linked to the worker that started it)
    // is the same parent: no line says they differ.
    const same = declared === null || declared === under || lanesNamed.get(declared)?.lane === under
    out.push({ ...common(w), under, underKind: kindOf(under), placedBy: (w.started_by_src as TiedBy | null) ?? TIED_BY_COMMAND, call: w.started_by_call, parentsDiffer: !same })
  }
  for (const w of declaredOnly.values()) {
    const named = lanesNamed.get(w.parent_session!)!
    out.push({ ...common(w), under: named.lane, underKind: named.kind, placedBy: 'declared', call: null, parentsDiffer: false })
  }
  return out.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
}

/** How a worker of a run reads (subagent-endings.ts's words, D297, D530):
 *  "not yet ended" until its door retired it ("ended with a summary", or
 *  "stopped leaving no summary") or a reader found it gone ("found gone",
 *  retired as a phantom), "cut" or "ended with no valid instructions". */
export function workerOutcomeOf(w: RunWorker): SubagentOutcome {
  return subagentOutcomeOf({
    kind: 'worker', startedAt: w.startedAt, resumedAt: null, stoppedAt: w.stoppedAt, ended: w.ended,
    noticedAt: w.noticedAt, noticedBy: w.noticedBy, clientError: null, summaryAt: w.summary?.at ?? null,
  }).outcome
}

/** Whether a worker is still going: it reads "not yet ended". */
export function workerStillGoing(w: RunWorker): boolean {
  return workerOutcomeOf(w) === OUTCOME_LIVE
}
