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
import { workerLaneOf, legOf, WORKER_AGENT_ID, type LegRegistration } from './persistence/leg-registry.js'
import { SUBAGENT_SUMMARY_KIND, LEG_REGISTRATION_KIND, LEG_REGISTRATION_KEY, HANDOFF_CLAIMS_KEY } from './run-kinds.js'
import { legFromFacts } from './run-export.js'
import { subagentOutcomeOf, sessionsContinuing, laneIdsOfRun, OUTCOME_LIVE, type SubagentOutcome } from './subagent-endings.js'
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
  // The untied workers a pass reads, by the moment the door registered them.
  "CREATE INDEX IF NOT EXISTS idx_session_registry_untied_workers ON session_registry (started_at) WHERE kind = 'worker' AND started_by IS NULL;",
].join('\n')

/** Whether the registry carries migration 046's columns. A store below it
 *  ties nothing and reads no worker of a workflow run. */
export function hasWorkerStartColumns(db: RegistryHandle): boolean {
  return hasRegistry(db) && registryHasColumn(db, 'worker_of_run') && registryHasColumn(db, 'worker_calls')
}

/** What tied a worker to the call that started it. A tie by the door's
 *  line is the call's own word naming the worker; a tie by the command is
 *  a guess the journal can take back: provisional, and replaced by the
 *  first door's line that names the worker in another call's output. */
export const TIED_BY_DOOR_LINE = 'door line'
export const TIED_BY_COMMAND = 'command, provisional'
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
   *  elsewhere (`&`, a redirection, `nohup`, the client's
   *  `run_in_background`): its output then owes no door line. */
  detaches?: boolean
  /** Whether the call starts its worker and returns before it ends: a
   *  background `&`, or the client's `run_in_background`. */
  background?: boolean
  /** The call failed (PostToolUseFailure, an interrupt), or the door spoke
   *  in its output and named no worker (a refusal, a start that failed). */
  failed?: boolean
  /** The workers tied to this call so far (its pass keeps it open until
   *  every invocation is accounted for or its window has passed). */
  tied?: string[]
}

interface Token { text: string; expands: boolean; op: boolean; sub: boolean }

/** A command split as a POSIX shell splits words, enough to read flags:
 *  quotes, backslashes, comments, here-documents, command substitutions and
 *  the operators that end a command or redirect one. A `$` outside single
 *  quotes marks the word as one the shell expands; a word inside `$( )` or
 *  backquotes is marked `sub` (what runs there cannot be told from here).
 *  Null where the command cannot be read whole (an unclosed quote, an
 *  unclosed here-document): then it starts nothing this reader can tell. */
function tokens(command: string): Token[] | null {
  const out: Token[] = []
  let cur = ''
  let expands = false
  let has = false
  let depth = 0
  let backquote = false
  const heredocs: Array<{ delim: string; strip: boolean }> = []
  const push = (): void => { if (has) out.push({ text: cur, expands, op: false, sub: depth > 0 || backquote }); cur = ''; expands = false; has = false }
  const op = (text: string): void => { push(); out.push({ text, expands: false, op: true, sub: depth > 0 || backquote }) }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    if (c === "'") {
      const end = command.indexOf("'", i + 1)
      if (end === -1) return null
      cur += command.slice(i + 1, end); has = true; i = end
    } else if (c === '"') {
      i++
      while (i < command.length && command[i] !== '"') {
        if (command[i] === '\\' && i + 1 < command.length) { cur += command[i + 1]; i += 2; continue }
        if (command[i] === '$' || command[i] === '`') expands = true
        cur += command[i]; i++
      }
      if (i >= command.length) return null
      has = true
    } else if (c === '\\' && i + 1 < command.length) {
      if (command[i + 1] !== '\n') { cur += command[i + 1]; has = true }
      i++
    } else if (c === '#' && !has) {
      // A comment: to the end of the line.
      const nl = command.indexOf('\n', i)
      i = (nl === -1 ? command.length : nl) - 1
    } else if (c === '$' && command[i + 1] === '(') {
      push(); depth++; i++
    } else if (c === ')' && depth > 0) {
      push(); depth--
    } else if (c === '`') {
      push(); backquote = !backquote
    } else if (c === ' ' || c === '\t') {
      push()
    } else if (c === '\n') {
      op('\n')
      // The bodies of the here-documents this line opened.
      for (const h of heredocs.splice(0)) {
        let found = false
        while (i + 1 < command.length) {
          const nl = command.indexOf('\n', i + 1)
          const line = command.slice(i + 1, nl === -1 ? command.length : nl)
          i = nl === -1 ? command.length : nl
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) { found = true; break }
        }
        if (!found) return null
      }
    } else if (c === '<' && command[i + 1] === '<' && command[i + 2] !== '<') {
      push()
      let j = i + 2
      const strip = command[j] === '-'
      if (strip) j++
      while (command[j] === ' ' || command[j] === '\t') j++
      const m = /^(?:'([^']*)'|"([^"]*)"|([^\s;&|<>()]+))/.exec(command.slice(j))
      if (!m) return null
      heredocs.push({ delim: (m[1] ?? m[2] ?? m[3]!).replace(/\\/g, ''), strip })
      out.push({ text: '<<', expands: false, op: true, sub: depth > 0 || backquote })
      i = j + m[0].length - 1
    } else if (c === '>' || c === '<') {
      // A redirection; a file descriptor just before it belongs to it.
      if (/^\d+$/.test(cur)) { cur = ''; has = false }
      let text = c
      if (command[i + 1] === '>' && c === '>') { text = '>>'; i++ }
      if (command[i + 1] === '&') { text += '&'; i++; while (/\d/.test(command[i + 1] ?? '')) i++ }
      op(text)
    } else if (c === '&') {
      if (command[i + 1] === '&') { op('&&'); i++ } else if (command[i + 1] === '>') { op('&>'); i++ } else op('&')
    } else if (c === '|') {
      if (command[i + 1] === '|') { op('||'); i++ } else op('|')
    } else if (c === ';' || c === '(' || c === ')') {
      op(c)
    } else {
      if (c === '$') expands = true
      cur += c; has = true
    }
  }
  push()
  if (heredocs.length > 0 || depth > 0 || backquote) return null
  return out
}

/** Operators after which a word is a command's name. */
const COMMAND_STARTS = new Set([';', '&&', '||', '|', '&', '\n', '(', ')'])
/** Words a command may be run through, so the word after them is still
 *  the command's name. */
const PREFIXES = new Set(['nohup', 'exec', 'time', 'command', 'env', 'setsid'])
const isAssignment = (t: Token): boolean => !t.op && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t.text)
const isTreecontext = (t: Token): boolean => !t.op && (t.text === 'treecontext' || t.text.endsWith('/treecontext'))

/** Whether the word at `i` is in a command's name position: the first
 *  word, or the first after an operator that starts a command, past any
 *  prefix (`nohup`, `env`, an assignment). A word in a substitution is never. */
function atCommandName(ts: Token[], i: number): boolean {
  if (ts[i]!.sub) return false
  let j = i - 1
  while (j >= 0 && !ts[j]!.op && (PREFIXES.has(ts[j]!.text) || isAssignment(ts[j]!))) j--
  return j < 0 || (ts[j]!.op && COMMAND_STARTS.has(ts[j]!.text))
}

/** Every `treecontext run` a command runs, by its ticket flags (h2). Only
 *  an invocation: the command's name in its own position, never a word
 *  inside a comment, a here-document's body, a quoted string, another
 *  command's argument (`echo treecontext run ...`) or a substitution, and
 *  never one asking for `--help`. A command that cannot be read whole runs
 *  none this reader can tell. */
export function runInvocationsOf(command: string): RunInvocation[] {
  const ts = tokens(command)
  if (ts === null) return []
  const out: RunInvocation[] = []
  for (let i = 0; i + 1 < ts.length; i++) {
    if (!isTreecontext(ts[i]!) || ts[i + 1]!.op || ts[i + 1]!.text !== 'run' || !atCommandName(ts, i)) continue
    const inv: RunInvocation = { run: null, role: null, key: null, noKey: false, parent: null, expanded: [] }
    let help = false
    let j = i + 2
    for (; j < ts.length; j++) {
      const t = ts[j]!
      if (t.op || t.text === '--') break
      if (t.text === '--help' || t.text === '-h') { help = true; continue }
      const eq = t.text.indexOf('=')
      const flag = t.text.startsWith('--') && eq > 0 ? t.text.slice(0, eq) : t.text
      if (flag === '--no-key') { inv.noKey = true; continue }
      if (flag !== '--run' && flag !== '--role' && flag !== '--key' && flag !== '--parent') continue
      const v: Token | undefined = eq > 0 && t.text.startsWith('--') ? { text: t.text.slice(eq + 1), expands: t.expands, op: false, sub: t.sub } : ts[j + 1]
      if (!(eq > 0 && t.text.startsWith('--'))) j++
      if (v === undefined || v.op) break
      const name = flag.slice(2) as 'run' | 'role' | 'key' | 'parent'
      if (v.expands) { inv.expanded.push(name); continue }
      inv[name] = v.text
    }
    if (!help) out.push(inv)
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

/** Whether the door spoke in a call's output (a line of its own, h1). */
function doorSpokeIn(output: string): boolean {
  return output.split('\n').some((l) => l.startsWith(DOOR_LINE_PREFIX) && /\bworker\b|\bticket\b|\bstore\b/.test(l))
}

/** The text of a call's reported output: Claude Code's `{stdout, stderr}`,
 *  or a string. */
export function callOutputText(response: unknown): string {
  if (typeof response === 'string') return response
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return ''
  const r = response as Record<string, unknown>
  return [r['stdout'], r['stderr']].filter((x): x is string => typeof x === 'string').join('\n')
}

/** A starting call from a Bash call's PostToolUse (or PostToolUseFailure:
 *  `failed`), or null when its command runs no `treecontext run`. */
export function startingCallOf(o: { toolName: unknown; toolInput: unknown; response: unknown; callId: string | null; at: number; durationMs: unknown; failed?: boolean }): StartingCall | null {
  if (o.toolName !== 'Bash' || o.callId === null) return null
  const input = o.toolInput !== null && typeof o.toolInput === 'object' ? o.toolInput as Record<string, unknown> : null
  const command = typeof input?.['command'] === 'string' ? input['command'] : null
  if (command === null || !/\btreecontext\b[\s\S]*\brun\b/.test(command)) return null
  const invocations = runInvocationsOf(command)
  if (invocations.length === 0) return null
  const ms = typeof o.durationMs === 'number' && Number.isFinite(o.durationMs) && o.durationMs >= 0 ? o.durationMs : null
  const ts = tokens(command) ?? []
  const background = input?.['run_in_background'] === true || ts.some((t) => t.op && t.text === '&')
  const hides = ts.some((t) => t.op && (t.text.startsWith('>') || t.text === '&>')) || ts.some((t) => !t.op && t.text === 'nohup')
  const output = callOutputText(o.response)
  const workers = doorLineWorkersOf(output)
  const failed = o.failed === true || (workers.length === 0 && doorSpokeIn(output))
  return { call: o.callId, at: o.at, began: ms !== null ? o.at - ms / 1000 : null, invocations, workers, detaches: background || hides, background, failed }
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

/** The most calls kept open on one starter's registration (the newest). */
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

/** The lanes of a workflow run that may hold open starting calls: its
 *  subagents and its workers; the calls close at the run's result. */
export function startersOfRun(db: RegistryHandle, run: string | null): StarterRef[] {
  if (run === null || !hasWorkerStartColumns(db) || !registryHasColumn(db, 'workflow_run')) return []
  return (db.prepare(`SELECT session_id, agent_id FROM session_registry WHERE worker_calls IS NOT NULL AND (workflow_run = ? OR (kind = 'worker' AND worker_of_run = ?))`).all(run, run) as Array<{ session_id: string; agent_id: string }>)
    .map((r) => ({ sessionId: r.session_id, agentId: r.agent_id }))
}

/** Whether a lane holds an open starting call (its registration along the
 *  /clear chain), one indexed read: the stop's hook ties only then. */
export function startedWorkers(db: RegistryHandle, ref: StarterRef): boolean {
  if (!hasWorkerStartColumns(db)) return false
  const s = starterOf(db, ref.sessionId, ref.agentId)
  if (s === null) return false
  return db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ? AND worker_calls IS NOT NULL').get(s.sessionId, s.agentId) !== undefined
}

/** Choice 2, as the review of unit 18 set it: a worker may be a call's by
 *  its command only where it registered while the call ran (from 2 s
 *  before it began, two clocks, to its PostToolUse) or, for a call that
 *  starts its worker in the background, up to 120 s after it returned. */
export const TIE_SLACK_BEFORE_SEC = 2
export const TIE_WINDOW_AFTER_SEC = 120
/** A door line's worker must have registered no earlier than this before
 *  its call began (the client's `duration_ms` and the door's clock are two
 *  clocks, and a hook may run late), and no later than TIE_SLACK_BEFORE_SEC
 *  after the call returned (the door prints the line at the worker's
 *  exit). A door line read back from another worker's log, of a worker
 *  that started long before, ties nothing. */
export const TIE_DOOR_LINE_SLACK_SEC = 60
/** A call with no `duration_ms` is taken to have begun at most this long
 *  before it returned. */
export const TIE_UNTIMED_CALL_SEC = 3600
/** A call whose door line names a worker this store does not yet hold
 *  untied stays open this long (an event replayed late), then closes. */
export const TIE_NAMED_HORIZON_SEC = 86_400

interface Starter { session_id: string; agent_id: string; kind: string | null; workflow_run?: string | null; worker_of_run: string | null; worker_calls: string | null }
interface Unbound { session_id: string; agent_type: string | null; run: string | null; run_key: string | null; parent_declared: string | null; started_at: number; started_by?: string | null; started_by_src?: string | null }

const declaredIdOf = (json: string | null): string | null => {
  if (json === null) return null
  try { const v = JSON.parse(json) as { id?: unknown }; return typeof v.id === 'string' ? v.id : null } catch { return null }
}

const beganOf = (c: StartingCall): number => c.began ?? c.at - TIE_UNTIMED_CALL_SEC

/** The span a worker of a call by its command may have registered in. */
function commandWindow(c: StartingCall): [number, number] {
  return [beganOf(c) - TIE_SLACK_BEFORE_SEC, c.background === true ? c.at + TIE_WINDOW_AFTER_SEC : c.at]
}

/** Whether a worker's ticket is the one an invocation spells: the run and
 *  the role always, the key or `--no-key` and a spelled parent where given. */
function ticketMatches(inv: RunInvocation, w: Unbound): boolean {
  if (inv.run === null || inv.role === null) return false
  if (inv.run !== w.run || inv.role !== w.agent_type) return false
  if (inv.noKey && w.run_key !== null) return false
  if (inv.key !== null && inv.key !== w.run_key) return false
  if (inv.parent !== null && inv.parent !== declaredIdOf(w.parent_declared)) return false
  return true
}

const SELECT_WORKER = 'SELECT session_id, agent_type, run, run_key, parent_declared, started_at, started_by, started_by_src FROM session_registry'

/**
 * Tie the workers whose starting call the journal noted to the lane that
 * made it, and give each the workflow run its starter belongs to. One pass,
 * idempotent; the rules (unit 18's review, "a wrong tie is worse than none"):
 *  - the door's line: a worker it names is the call's when its ticket has
 *    the run and the role one invocation of the command spells and it
 *    registered while the call ran; it replaces a tie by command;
 *  - the command: only for a call that did not fail and whose output named
 *    no worker; only a worker untied, of the ticket an invocation spells,
 *    registered in the call's window (commandWindow); only where that pair
 *    is each other's one match among every open call; and only where the
 *    worker's declared parent, if it names a lane or session this store
 *    knows, is the caller's own. Provisional.
 * A call closes (leaves its starter's registration) once each of its
 * invocations is accounted for, its window has passed, or its starter's
 * stop or the run's result came; one whose door line names a worker this
 * store does not hold untied stays open for TIE_NAMED_HORIZON_SEC. So a
 * pass reads only the calls still open and the workers their windows hold.
 * `close` names starters whose calls close after this pass (a stop, a
 * result). Returns how many were tied.
 */
export function tieWorkerStarts(db: RegistryHandle, at: number, close: readonly StarterRef[] = []): number {
  if (!hasWorkerStartColumns(db)) return 0
  // One savepoint for the pass's writes: one commit, not one per starter
  // (inside a caller's transaction it nests).
  db.prepare('SAVEPOINT tie_worker_starts').run()
  try {
    const n = tiePass(db, at, close)
    db.prepare('RELEASE tie_worker_starts').run()
    return n
  } catch (err) {
    try { db.prepare('ROLLBACK TO tie_worker_starts').run(); db.prepare('RELEASE tie_worker_starts').run() } catch { /* the pass's own failure stands */ }
    throw err
  }
}

function tiePass(db: RegistryHandle, at: number, close: readonly StarterRef[]): number {
  const workflowCol = registryHasColumn(db, 'workflow_run')
  const starters = db.prepare(`SELECT session_id, agent_id, kind, ${workflowCol ? 'workflow_run, ' : ''}worker_of_run, worker_calls FROM session_registry WHERE worker_calls IS NOT NULL`).all() as unknown as Starter[]
  let tied = 0
  if (starters.length === 0) { propagateRuns(db); return 0 }
  const callsOf = new Map(starters.map((s) => [s, callsIn(s.worker_calls)]))
  // Only a call whose window is still open can tie: one past it (or a
  // door line's past its horizon) is closed below without being matched,
  // so a pass reads what its open calls' windows hold and no more.
  const live = (c: StartingCall): boolean => (c.workers.length > 0 ? at <= c.at + TIE_NAMED_HORIZON_SEC : at <= c.at + TIE_WINDOW_AFTER_SEC)
  const open = starters.flatMap((s) => callsOf.get(s)!.filter(live).map((c) => ({ starter: s, c })))
  const laneOf = (s: Starter): string => (s.agent_id === WORKER_AGENT_ID ? s.session_id : s.agent_id)
  const tie = db.prepare(
    "UPDATE session_registry SET started_by = ?, started_by_src = ?, started_by_call = ?, worker_of_run = NULL WHERE session_id = ? AND agent_id = ? AND kind = 'worker' AND (started_by IS NULL OR (started_by_src = ? AND ? = ?))",
  )
  const write = (s: Starter, c: StartingCall, worker: string, by: TiedBy): boolean => {
    const r = tie.run(laneOf(s), by, c.call, worker, WORKER_AGENT_ID, TIED_BY_COMMAND, by, TIED_BY_DOOR_LINE) as { changes?: number | bigint }
    if (Number(r.changes ?? 0) === 0) return false
    tied++
    c.tied = [...(c.tied ?? []), worker]
    watchDoorLine(db, s, c, worker, by)
    return true
  }
  // The door's own line names the worker's session (h1). Checked against
  // the command: an invocation of it spells the worker's run and role, and
  // the worker registered while the call ran, so a door line the command
  // only printed (another worker's log read back) ties nothing. A tie by
  // command gives way to it.
  const one = db.prepare(`${SELECT_WORKER} WHERE session_id = ? AND kind = 'worker' AND agent_id = ?`)
  for (const { starter, c } of open) {
    for (const id of c.workers) {
      if (id === starter.session_id || (c.tied ?? []).includes(id)) continue
      const w = one.get(id, WORKER_AGENT_ID) as Unbound | undefined
      if (!w || (w.started_by !== null && w.started_by !== undefined && w.started_by_src !== TIED_BY_COMMAND)) continue
      if (!c.invocations.some((inv) => inv.run !== null && inv.role !== null && inv.run === w.run && inv.role === w.agent_type)) continue
      if (w.started_at < beganOf(c) - TIE_DOOR_LINE_SLACK_SEC || w.started_at > c.at + TIE_SLACK_BEFORE_SEC) continue
      write(starter, c, id, TIED_BY_DOOR_LINE)
    }
  }
  // Choice 3: a call whose output named its workers by the door's line is
  // read by those names alone; only one that named none, and did not fail,
  // is read by its command.
  const byCommand = open.filter((x) => x.c.workers.length === 0 && x.c.failed !== true && (x.c.tied ?? []).length < x.c.invocations.length)
  if (byCommand.length > 0) {
    const lo = Math.min(...byCommand.map((x) => commandWindow(x.c)[0]))
    const hi = Math.max(...byCommand.map((x) => commandWindow(x.c)[1]))
    const free = db.prepare(`${SELECT_WORKER} WHERE kind = 'worker' AND agent_id = ? AND started_by IS NULL AND started_at >= ? AND started_at <= ?`)
      .all(WORKER_AGENT_ID, lo, hi) as unknown as Unbound[]
    const pairs = byCommand.flatMap((x) => x.c.invocations.map((inv) => ({
      x,
      cands: free.filter((w) => {
        const [from, to] = commandWindow(x.c)
        return w.session_id !== x.starter.session_id && w.started_at >= from && w.started_at <= to && ticketMatches(inv, w)
      }),
    })))
    const parentOk = parentCheck(db)
    const done = new Set<string>()
    for (const p of pairs) {
      if (p.cands.length !== 1) continue
      const w = p.cands[0]!
      if (done.has(w.session_id) || pairs.filter((q) => q.cands.includes(w)).length !== 1) continue
      if (!parentOk(p.x.starter, declaredIdOf(w.parent_declared))) continue
      if (write(p.x.starter, p.x.c, w.session_id, TIED_BY_COMMAND)) done.add(w.session_id)
    }
  }
  // Close what can tie nothing more.
  const closing = new Set(close.map((r) => `${r.sessionId}\0${r.agentId}`))
  const save = db.prepare('UPDATE session_registry SET worker_calls = ? WHERE session_id = ? AND agent_id = ?')
  const known = db.prepare(`SELECT started_by_call FROM session_registry WHERE session_id = ? AND kind = 'worker' AND agent_id = ?`)
  for (const s of starters) {
    const calls = callsOf.get(s)!
    const closedNow = closing.has(`${s.session_id}\0${s.agent_id}`)
    const keep = calls.filter((c) => {
      if (closedNow) return false
      const named = c.workers.filter((id) => (known.get(id, WORKER_AGENT_ID) as { started_by_call: string | null } | undefined)?.started_by_call !== c.call)
      if (named.length > 0) return at <= c.at + TIE_NAMED_HORIZON_SEC
      if (c.workers.length > 0) return false
      if (c.failed === true || (c.tied ?? []).length >= c.invocations.length) return false
      // A foreground call's worker registered before the call returned, so
      // its own pass saw it: it closes then. A background call stays open
      // for its window.
      return c.background === true && at <= commandWindow(c)[1]
    })
    if (keep.length !== calls.length || keep.some((c) => c.tied !== undefined)) save.run(keep.length > 0 ? JSON.stringify(keep) : null, s.session_id, s.agent_id)
  }
  propagateRuns(db)
  return tied
}

/** Whether a worker's declared parent leaves the caller possible: true
 *  where it names no lane or session this store knows, or names the
 *  caller (its agent id, a session of its /clear chain, or for a worker
 *  its lane or a client session linked to it). Since a starter the journal
 *  never notes exists (the main agent, a terminal), a declared parent that
 *  points elsewhere vetoes a tie by command. */
function parentCheck(db: RegistryHandle): (s: Starter, declared: string | null) => boolean {
  const byAgent = db.prepare("SELECT 1 FROM session_registry WHERE agent_id = ? AND agent_id != '' LIMIT 1")
  const bySession = db.prepare('SELECT 1 FROM session_registry WHERE session_id = ? LIMIT 1')
  const byClient = db.prepare("SELECT session_id FROM session_registry WHERE kind = 'worker' AND client_sessions IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(client_sessions) WHERE json_extract(value, '$.id') = ?) LIMIT 1")
  return (s, declared) => {
    if (declared === null || declared === '') return true
    const lane = s.agent_id === WORKER_AGENT_ID ? s.session_id : s.agent_id
    if (declared === lane) return true
    const client = byClient.get(declared) as { session_id: string } | undefined
    const knownLane = byAgent.get(declared) !== undefined || bySession.get(declared) !== undefined || client !== undefined
    if (!knownLane) return true
    if (s.agent_id === WORKER_AGENT_ID) return client?.session_id === s.session_id
    return registryChainOf(db, s.session_id).includes(declared) || sessionsContinuing(db, s.session_id).includes(declared)
  }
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
 *  that started it, as deep as the chain goes (no bound: each round gives
 *  at least one more worker its run, or the pass ends). A starter placed in
 *  its run only later (D669) gives its workers that run at the next pass. */
function propagateRuns(db: RegistryHandle): void {
  const pending = db.prepare("SELECT session_id, started_by FROM session_registry WHERE kind = 'worker' AND started_by IS NOT NULL AND worker_of_run IS NULL").all() as Array<{ session_id: string; started_by: string }>
  if (pending.length === 0) return
  const workflowCol = registryHasColumn(db, 'workflow_run')
  const ofSubagent = workflowCol ? db.prepare("SELECT workflow_run AS run FROM session_registry WHERE agent_id = ? AND agent_id != '' AND workflow_run IS NOT NULL LIMIT 1") : null
  const ofWorker = db.prepare('SELECT worker_of_run AS run FROM session_registry WHERE session_id = ? AND agent_id = ? AND worker_of_run IS NOT NULL')
  const set = db.prepare("UPDATE session_registry SET worker_of_run = ? WHERE session_id = ? AND agent_id = ? AND worker_of_run IS NULL")
  let left = pending
  while (left.length > 0) {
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
  while (frontier.length > 0) {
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

/** The registrations of a workflow run's workers, oldest first, as they
 *  cross with the run's export: each with the lane the read places it
 *  under (`startedBy`; for a worker placed by its ticket alone, src
 *  `declared`, the exporting store's reading, a claim on import). */
export function workerLegsOfWorkflowRun(db: RegistryHandle, run: string): LegRegistration[] {
  if (!hasWorkerStartColumns(db)) return []
  return workersOfRun(db, run, laneIdsOfRun(db, run)).flatMap((w) => {
    const l = legOf(db, { sessionId: w.id, agentId: WORKER_AGENT_ID })
    if (!l) return []
    return [w.placedBy === 'declared' ? { ...l, startedBy: { lane: w.under, src: 'declared', call: null, workflowRun: run } } : l]
  })
}

/**
 * An import is data, never authority over this store's own work (D165,
 * D310): an imported worker joins a run only where the run itself came by
 * import: where it has an open row here, an imported one, and only from
 * the sender whose file brought that row; where it has none, only by the
 * imported rows that name it. A run this store launched or holds lanes or
 * an open row of its own of (a hand-edited file naming it as a worker's
 * starter) takes none: the file's row stays as it landed, under its
 * handoff lane. The senders of the run's imported open rows, `any` where
 * the run has no open row here, or null where the run is this store's own.
 */
function importedRunSenders(db: RegistryHandle, run: string, treeId: number | null): Set<string | null> | 'any' | null {
  try {
    if (db.prepare('SELECT 1 AS x FROM workflow_launches WHERE run = ? LIMIT 1').get(run) !== undefined) return null
  } catch { /* no launches table: no launch of its own */ }
  if (hasRegistry(db) && registryHasColumn(db, 'workflow_run') && db.prepare('SELECT 1 AS x FROM session_registry WHERE workflow_run = ? LIMIT 1').get(run) !== undefined) return null
  const opens = db.prepare(
    `SELECT json_extract(metadata_json, '$._handoff_file') AS file, json_extract(metadata_json, '$._handoff_sender') AS sender FROM nodes
      WHERE ${treeId === null ? '' : 'tree_id = ? AND '}json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?`,
  ).all(...(treeId === null ? [] : [treeId]), run) as Array<{ file: string | null; sender: string | null }>
  if (opens.some((o) => o.file === null)) return null
  return opens.length === 0 ? 'any' : new Set(opens.map((o) => o.sender))
}

/** The imported registration rows of a run's workers (importedWorkersOfRun
 *  reads its workers from them; FlatStore.runRows forwards them with the
 *  run, #34 of the beta.5 review): each row's id, the lane the import filed
 *  it in, and the leg its file claims, whose claimed starter names this
 *  run. A worker in `held` (this store's own registry holds it) is left
 *  out. */
export function importedWorkerRowsOfRun(db: RegistryHandle, run: string, treeId: number | null, held: ReadonlySet<string>): Array<{ nodeId: string; lane: string | null; leg: LegRegistration }> {
  let rows: Array<{ node_id: string; metadata_json: string }>
  try {
    rows = db.prepare(
      `SELECT node_id, metadata_json FROM nodes WHERE ${treeId === null ? '' : 'tree_id = ? AND '}json_extract(metadata_json, '$.kind') = ?
         AND json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${LEG_REGISTRATION_KEY}.kind') = 'worker'
         AND json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${LEG_REGISTRATION_KEY}.started_by.workflow_run') = ?`,
    ).all(...(treeId === null ? [] : [treeId]), LEG_REGISTRATION_KIND, run) as Array<{ node_id: string; metadata_json: string }>
  } catch { return [] }
  if (rows.length === 0) return []
  const senders = importedRunSenders(db, run, treeId)
  if (senders === null) return []
  return rows.flatMap((r) => {
    try {
      const m = JSON.parse(r.metadata_json) as Record<string, unknown>
      if (senders !== 'any' && !senders.has(typeof m['_handoff_sender'] === 'string' ? m['_handoff_sender'] : null)) return []
      const leg = legFromFacts(((m[HANDOFF_CLAIMS_KEY] ?? {}) as Record<string, unknown>)[LEG_REGISTRATION_KEY])
      const lane = typeof m['session_id'] === 'string' ? m['session_id'] : null
      return leg !== null && leg.startedBy && !held.has(leg.sessionId) ? [{ nodeId: r.node_id, leg, lane }] : []
    } catch { return [] }
  })
}

/**
 * The workers of a run an import brought (unit 18's review, point 4): read
 * from the imported registration rows the way a run's imported legs are
 * read (a claim on import, D165, D310: never written into this store's
 * registry), each whose claimed starter names this run. Its summary is the
 * imported summary row in the lane the import filed it in. A worker this
 * store's own registry holds is read from there, never twice.
 */
export function importedWorkersOfRun(db: RegistryHandle, run: string, treeId: number | null, held: ReadonlySet<string>): RunWorker[] {
  const legs = importedWorkerRowsOfRun(db, run, treeId, held)
  const ids = new Set(legs.map((l) => l.leg.sessionId))
  const seen = new Set<string>()
  const out: RunWorker[] = []
  for (const { leg, lane } of legs) {
    if (seen.has(leg.sessionId)) continue
    seen.add(leg.sessionId)
    const under = leg.startedBy!.lane
    const declared = leg.parentDeclared?.id ?? leg.parentSession
    out.push({
      id: leg.sessionId, role: leg.role, key: leg.key, ticketRun: leg.run, under, underKind: ids.has(under) || held.has(under) ? 'worker' : 'subagent',
      placedBy: leg.startedBy!.src === 'declared' ? 'declared' : (leg.startedBy!.src as TiedBy | null) ?? TIED_BY_COMMAND, call: leg.startedBy!.call, declaredParent: declared,
      parentsDiffer: leg.startedBy!.src !== 'declared' && declared !== null && declared !== under,
      startedAt: leg.startedAt, stoppedAt: leg.stoppedAt, ended: leg.ended, noticedAt: leg.noticedAt, noticedBy: leg.noticedBy,
      summary: lane !== null ? summaryOf(db, lane) : null,
    })
  }
  return out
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
