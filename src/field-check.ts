/**
 * The journal's check in the field (D570 as amended by D585 and D656, D571,
 * D572, D574; features/journal-workflow-continuity.feature, "the client
 * changing what it sends").
 *
 * The journal rests on things the client does and has not promised (D612).
 * A recorded payload shows what the journal does with a payload; it cannot
 * show that the client still sends it. So the journal watches what it does
 * and does not receive, and when a sign looks like a broken assumption it
 * keeps a finding the doctor and the status say, and the next session's
 * packet carries once. A finding is something seen, never a verdict on the
 * client, and the journal goes on recording whatever it still receives.
 *
 * The signs (D656), each noticed where the event arrives:
 *  - a launch's result carries no run id (post-tool-use.ts, at the launch);
 *  - a workflow's result arrives for which no subagent start or stop event
 *    came (user-prompt-submit.ts, at the result: no lane of the run, none
 *    waiting to be placed in it), said to be either a broken assumption or
 *    a workflow that started no subagents where the result does not tell
 *    the two apart (D521);
 *  - no default subagent of a workflow reports the type
 *    "workflow-subagent" (at the result: the run has lanes, none of the
 *    type, the script having named no agent type of its own).
 * The owner's ruling of 2026-11-19 adds the two undocumented signals that
 * tell two workflows at once apart (D669 to D671), each watched and
 * reported when it stops working:
 *  - a subagent placed in a run stops with a transcript path that names
 *    no run, while that run is open (subagent-stop.ts, at the stop);
 *  - at a workflow's result no run file is found where the journal looks
 *    for it, though the files of the run's subagents are plainly there
 *    (the evidence that the client still writes into that directory; a
 *    replay without the run files has none, so raises nothing).
 * Unit 18 adds the door's line in a worker's starting call (worker-starts.ts,
 * hint h1): a subagent's Bash call that ran `treecontext run` in the
 * foreground, sent nothing of its output elsewhere and returned after its
 * worker ended, reported an output with no line of the door's (seen at the
 * tie, the worker then tied by its command); seen working again when a
 * call's door line ties a worker.
 * D1242 adds the two the call record (D1240) rests on, seen by the server
 * at a call, each from what that call shows, never from an earlier sighting
 * (every session starts a new server):
 *  - `call-id`: a call came with no id of the client's while the record its
 *    PreToolUse hook wrote for the same session and tool, moments before,
 *    was there (server.ts takeCall); seen working again when a call carries
 *    an id;
 *  - `call-record`: calls in a row carried the client's id and found no
 *    record, while the settings wire the hook; seen working again when a
 *    record is found.
 * D1350 adds the one the insert's stamp at the call rests on, seen at the
 * drain:
 *  - `call-echo`: the echo of an insert its call's own record stamped named
 *    another agent (by id), or another session (D1813), than the record had
 *    (writer-heal.ts `callAgreed`; the echo wins); seen working again when an
 *    echo agrees.
 * D1614 adds the one the allow-list of side calls rests on, seen at a stop:
 *  - `fork-label`: a subagent's stop carried as its agent type one of the
 *    client's own fork labels (session-registry.ts CLIENT_FORK_LABELS): the
 *    client now sends its side calls typed, so a side call no longer reads
 *    as one by its missing type. The stop is fenced all the same. It is
 *    never seen working again: a stop with no such type does not show the
 *    client went back.
 * Where the journal is unsure, it says nothing: a missed finding is
 * acceptable, a false one is not.
 *
 * Where it is kept: a row of the store's own `store_config` per assumption
 * (`field_finding:<id>`), no table of its own. One finding per assumption:
 * the first sighting keeps its moment, the client version and the run; a
 * second sighting changes nothing but, where the first could be either
 * reading, makes it the firm one; a sighting of an EARLIER moment (an event
 * that waited for the upgrade's window and was replayed behind a later one
 * of another session) moves the moment back to the earlier. Raised from a
 * replay of an event already raised from is therefore the same finding, not
 * a second one. The moment is the event's own (the hook's start, the
 * recorded one when replayed), never the clock at the check.
 *
 * A finding clears when its signal is seen working again (the owner's
 * ruling of 2026-11-20): a result with what the finding said was missing, a
 * launch that carries its run id, a stop whose path names its run, a run
 * file found. That moment is kept apart (`field_working:<id>`, the latest
 * only) and the finding keeps the latest moment it was seen broken
 * (`last_at`), so the doctor says "last seen broken at". Cleared is a
 * reading of those two moments, never a deletion: a finding is cleared
 * while the working moment is later than the last broken one, so a replay
 * of either event, in either order, cannot clear and re-raise it; only a
 * broken sighting later than the working one raises it again, as a new
 * finding (its own moment, carried by a packet once more). The working
 * moment is written only where a finding is held, so a healthy store takes
 * no extra write per result, launch or stop.
 * The signs that can be seen working again: the subagent events (a result
 * whose run has lanes), the default type (a default subagent of the
 * expected type), the launch's run id (a launch that carries one), the
 * stop's path (a placed subagent's stop whose path names its run), the run
 * file (found where the journal looks). The sign that cannot: "two-results",
 * a message that appears to hold more than one notification. One notification
 * in a message does not show that no other was dropped, so that finding stays
 * as it is.
 */
import { dirname } from 'node:path'
import { HANDOFF_LANE_PREFIX } from './handoff.js'
import { hasCarrier, hasWorkflowCandidates, hasWorkflowLanes, hasWorkflowPlacement, registryChainOf, WORKFLOW_SUBAGENT_AGENT_TYPE, type RegistryHandle } from './persistence/session-registry.js'
import { readClientFile, sessionStopNoticerOf } from './subagent-endings.js'
import { runFileMissingBesideSubagents, runFileFound, workflowRunOfTranscriptPath, readTaskNotificationOf, WORKFLOW_TASK_KEY, type NotificationUsage } from './workflow-runs.js'
import { FIELD_SCRIPT_PREFIX, markDefaultAgents, forgetDefaultAgents } from './field-check-marks.js'

export { FIELD_SCRIPT_PREFIX }

/** The store_config key prefix of a finding. */
export const FIELD_FINDING_PREFIX = 'field_finding:'

export type AssumptionId = 'subagent-events' | 'launch-run-id' | 'default-type' | 'stop-path' | 'run-file' | 'two-results' | 'worker-door-line' | 'call-id' | 'call-record' | 'call-echo' | 'fork-label'

/** The assumption each finding is about, in the scenarios' words. */
export const ASSUMPTION_WORDS: Record<AssumptionId, string> = {
  'subagent-events': 'the client sends the subagent start and stop events for a workflow',
  'launch-run-id': 'the launch\'s result carries the run\'s id',
  'default-type': `a default subagent reports the type "${WORKFLOW_SUBAGENT_AGENT_TYPE}"`,
  'stop-path': 'the transcript path at a workflow subagent\'s stop names its run',
  'run-file': 'the client\'s run file of a workflow is found where the journal looks for it',
  'two-results': 'a message from the client holds one task notification',
  'worker-door-line': 'the output the client reports for a Bash call that ran `treecontext run` and waited holds the door\'s line naming the worker',
  'call-id': 'a treecontext call\'s request carries the client\'s own id for the call (`_meta` `claudecode/toolUseId`), the id its PreToolUse hook gives it',
  'call-record': 'the PreToolUse hook install wires leaves a record of who makes each treecontext call',
  'call-echo': 'a treecontext call\'s own record and its echo name the same agent of the same session',
  'fork-label': 'the client\'s own side calls reach the subagent stop event with no agent type',
}

export const ASSUMPTION_IDS = Object.keys(ASSUMPTION_WORDS) as AssumptionId[]

/** How the client's own events say what the journal saw (doctor and status
 *  detail): the sign, per assumption. */
const SIGN_WORDS: Record<AssumptionId, (f: FieldFinding) => string> = {
  'subagent-events': (f) => `the client sent no subagent start or stop events for the run ${f.run ?? 'unknown'}`
    + (f.agents !== null && f.agents > 0 ? `, whose result carried the replies of ${f.agents} subagents` : ''),
  'launch-run-id': (f) => `a launch's result${f.task !== null ? ` (task ${f.task})` : ''} carried no run id`,
  'default-type': (f) => `no default subagent of the run ${f.run ?? 'unknown'} reported the type "${WORKFLOW_SUBAGENT_AGENT_TYPE}"`,
  'stop-path': (f) => `a subagent placed in the open run ${f.run ?? 'unknown'} stopped with a transcript path that names no run`,
  'run-file': (f) => `the result of the run ${f.run ?? 'unknown'} came with no run file where the journal looks for it, though the files of its subagents are there`,
  'two-results': (f) => `a message${f.task !== null ? ` opening with the notification of task ${f.task}` : ''} appears to hold more than one task notification`,
  'worker-door-line': (f) => `a Bash call${f.task !== null ? ` (${f.task})` : ''} that ran \`treecontext run\` and waited for its worker${f.run !== null ? ` of the run ${f.run}` : ''} reported an output with no line of the door's`,
  'call-id': (f) => `a treecontext call${f.task !== null ? ` (${f.task})` : ''} came with no id of the client's while the record its PreToolUse wrote for it was there`,
  'call-record': (f) => `${f.agents ?? 'several'} treecontext calls in a row carried the client's id but found no record of their caller, though the settings wire the hook that writes it`,
  'call-echo': (f) => `the echo of a treecontext insert${f.task !== null ? ` (${f.task})` : ''} named another agent or session than the call's own record had, and the row was moved to the echo's`,
  'fork-label': (f) => `a subagent's stop carried the agent type "${f.task ?? 'unknown'}", one of the client's own fork labels; its report was fenced as the client's side call, but the tool calls it made, if any, are kept unfenced as that type's trail`,
}

export interface FieldFinding {
  id: AssumptionId
  /** The moment the journal first saw the sign, unix seconds: the event's own. */
  at: number
  /** The client's version at that moment, or null when it could not be read. */
  version: string | null
  run: string | null
  task: string | null
  /** The subagents the result said it ran, where the sign was a result. */
  agents: number | null
  /** The sign is also what a workflow that started no subagents sends (D521)
   *  and the result did not tell the two apart. */
  either: boolean
  /** When a packet carried the finding, or null while none has. */
  carriedAt: number | null
  /** The latest moment the sign was seen: `at` on a first sighting, later
   *  on every repeat ("last seen broken at"). */
  lastAt: number
  /** The moment the signal was last seen working again, where that is later
   *  than the last broken sighting: the finding is cleared. Null while it
   *  stands. */
  clearedAt: number | null
}

interface StoredFinding { at: number; version: string | null; run: string | null; task: string | null; agents: number | null; either: boolean; carried_at: number | null; last_at?: number }

/** The signs that can never be seen working again (see the head). */
export const NOT_CLEARABLE: readonly AssumptionId[] = ['two-results', 'fork-label']

/** The store_config key prefix of the latest moment a signal was seen working. */
export const FIELD_WORKING_PREFIX = 'field_working:'

interface Prepared { get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown }
export interface ConfigHandle { prepare(sql: string): Prepared }

const iso = (sec: number): string => new Date(sec * 1000).toISOString()

/** The sentence the doctor, the status and the packet say, as something
 *  seen: which assumption looks broken, since the moment the journal first
 *  saw it, and on which version of the client. */
export function findingSentence(f: FieldFinding): string {
  const version = f.version ?? 'unknown (the client\'s transcript named none)'
  if (f.clearedAt !== null) {
    return `the assumption that ${ASSUMPTION_WORDS[f.id]} looked broken, first seen ${iso(f.at)}, last seen broken at ${iso(f.lastAt)}, on client version ${version}; seen working again at ${iso(f.clearedAt)}`
  }
  if (f.id === 'two-results') {
    return `a message appears to hold more than one task notification, since ${iso(f.at)}, on client version ${version}: only the first is read, so a result may have been missed, or the second may be text a subagent or a script wrote (the journal cannot tell which)`
  }
  if (f.id === 'subagent-events' && f.either) {
    return `the result may be either a workflow that started no subagents or the assumption that ${ASSUMPTION_WORDS[f.id]} looking broken, since ${iso(f.at)}, on client version ${version}`
  }
  return `the assumption that ${ASSUMPTION_WORDS[f.id]} looks broken, since ${iso(f.at)}, on client version ${version}`
}

/** The sentence with what was seen, for the doctor. */
export function findingDetail(f: FieldFinding): string {
  return `${findingSentence(f)}; seen as: ${f.either ? `a workflow's result${f.run ? ` (run ${f.run})` : ''} that named no subagent it ran and came with no subagent start or stop event` : SIGN_WORDS[f.id](f)}`
}

/** The one line a session's packet carries for a new finding. */
export function findingPacketLine(f: FieldFinding): string {
  if (f.id === 'two-results') return `treecontext: a message appears to hold more than one task notification, since ${iso(f.at)}; only the first was read, so a result may have been missed; \`treecontext doctor\` has the detail.`
  const body = f.id === 'subagent-events' && f.either
    ? `the result of a workflow may be either a workflow that started no subagents or the assumption that ${ASSUMPTION_WORDS[f.id]} looking broken`
    : `the assumption that ${ASSUMPTION_WORDS[f.id]} looks broken`
  return `treecontext: ${body}, since ${iso(f.at)}; \`treecontext doctor\` has the detail.`
}

const hasConfig = (db: ConfigHandle): boolean => {
  try { db.prepare('SELECT 1 FROM store_config LIMIT 1').get(); return true } catch { return false }
}

const parse = (id: AssumptionId, value: string, workingAt: number | null = null): FieldFinding | null => {
  try {
    const s = JSON.parse(value) as StoredFinding
    if (typeof s.at !== 'number') return null
    const lastAt = typeof s.last_at === 'number' && s.last_at > s.at ? s.last_at : s.at
    return {
      id, at: s.at, version: s.version ?? null, run: s.run ?? null, task: s.task ?? null, agents: s.agents ?? null, either: s.either === true,
      carriedAt: s.carried_at ?? null, lastAt, clearedAt: workingAt !== null && workingAt > lastAt && !NOT_CLEARABLE.includes(id) ? workingAt : null,
    }
  } catch { return null }
}

const workingMoment = (db: ConfigHandle, id: AssumptionId): number | null => {
  try {
    const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(`${FIELD_WORKING_PREFIX}${id}`) as { value: string } | undefined
    if (!row) return null
    const at = Number(row.value)
    return Number.isFinite(at) ? at : null
  } catch { return null }
}

/** Every finding the store holds, cleared ones too (`clearedAt`), oldest sighting first. */
export function readFindings(db: ConfigHandle): FieldFinding[] {
  if (!hasConfig(db)) return []
  let rows: Array<{ key: string; value: string }> = []
  try { rows = db.prepare('SELECT key, value FROM store_config WHERE key LIKE ?').all(`${FIELD_FINDING_PREFIX}%`) as typeof rows } catch { return [] }
  const out: FieldFinding[] = []
  for (const r of rows) {
    const id = r.key.slice(FIELD_FINDING_PREFIX.length) as AssumptionId
    if (!(id in ASSUMPTION_WORDS)) continue
    const f = parse(id, r.value, workingMoment(db, id))
    if (f) out.push(f)
  }
  return out.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

export interface Sighting {
  id: AssumptionId
  at: number
  version: string | null
  run?: string | null
  task?: string | null
  agents?: number | null
  either?: boolean
}

/**
 * Record a sighting. Returns true when it raised a finding the store did
 * not hold. Idempotent: the same sighting twice (a replay) is the same
 * finding; an earlier moment moves the finding's moment back, and a firm
 * reading outranks an either-reading.
 */
export function noteSighting(db: ConfigHandle, s: Sighting): boolean {
  if (!hasConfig(db)) return false
  const key = `${FIELD_FINDING_PREFIX}${s.id}`
  const stored: StoredFinding = { at: s.at, last_at: s.at, version: s.version, run: s.run ?? null, task: s.task ?? null, agents: s.agents ?? null, either: s.either === true, carried_at: null }
  const working = workingMoment(db, s.id)
  const r = db.prepare('INSERT OR IGNORE INTO store_config (key, value) VALUES (?, ?)').run(key, JSON.stringify(stored)) as { changes?: number | bigint }
  if (Number(r.changes ?? 0) > 0) return working === null || s.at > working
  const held = db.prepare('SELECT value FROM store_config WHERE key = ?').get(key) as { value: string } | undefined
  const was = held ? parse(s.id, held.value, working) : null
  if (!was) return false
  // A cleared finding and a sighting after the working one: the signal broke
  // again, a new finding from this moment (carried once more by a packet).
  // A sighting at or before the working moment (a replay of the event that
  // was cleared, or one held behind it) changes nothing but the latest moment.
  if (was.clearedAt !== null && working !== null) {
    // A tie (the same moment broken and working) does not clear: the sign
    // stands, so a sighting at the working moment raises it again too.
    if (s.at >= working) {
      db.prepare('UPDATE store_config SET value = ? WHERE key = ?').run(JSON.stringify(stored), key)
      return true
    }
    // An older sighting (a replay, or an event held behind the working one)
    // changes nothing of the finding but the latest moment it was seen broken.
    if (s.at > was.lastAt) {
      const kept: StoredFinding = { at: was.at, last_at: s.at, version: was.version, run: was.run, task: was.task, agents: was.agents, either: was.either, carried_at: was.carriedAt }
      db.prepare('UPDATE store_config SET value = ? WHERE key = ?').run(JSON.stringify(kept), key)
    }
    return false
  }
  const earlier = s.at < was.at
  const firmer = was.either && s.either !== true
  const later = s.at > was.lastAt
  if (!earlier && !firmer && !later) return false
  const next: StoredFinding = earlier
    ? { ...stored, last_at: was.lastAt, either: was.either && s.either === true, carried_at: was.carriedAt }
    : { at: was.at, last_at: Math.max(was.lastAt, s.at), version: was.version, run: was.run, task: was.task, agents: firmer ? (s.agents ?? was.agents) : was.agents, either: firmer ? false : was.either, carried_at: was.carriedAt }
  db.prepare('UPDATE store_config SET value = ? WHERE key = ?').run(JSON.stringify(next), key)
  return false
}

/**
 * Record that a signal was seen working at `at` (the event's own moment):
 * the finding about it, if the store holds one, reads as cleared once this
 * is later than the last broken sighting. Only the latest moment is kept; an
 * earlier one (a replay) changes nothing. Nothing is written where no
 * finding is held. Never for a sign in NOT_CLEARABLE. Returns true when it
 * wrote a later moment.
 */
export function noteWorking(db: ConfigHandle, id: AssumptionId, at: number): boolean {
  if (NOT_CLEARABLE.includes(id) || !hasConfig(db)) return false
  try {
    if (db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(`${FIELD_FINDING_PREFIX}${id}`) === undefined) return false
    const key = `${FIELD_WORKING_PREFIX}${id}`
    const was = workingMoment(db, id)
    if (was !== null && was >= at) return false
    db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(at))
    return true
  } catch { return false }
}

/** The findings no packet has carried yet, marked carried as of `at` (once
 *  per finding: a later session finds none). */
export function takeNewFindings(db: ConfigHandle, at: number): FieldFinding[] {
  const fresh = readFindings(db).filter((f) => f.carriedAt === null && f.clearedAt === null)
  for (const f of fresh) {
    const held = db.prepare('SELECT value FROM store_config WHERE key = ?').get(`${FIELD_FINDING_PREFIX}${f.id}`) as { value: string } | undefined
    if (!held) continue
    try {
      const s = JSON.parse(held.value) as StoredFinding
      db.prepare('UPDATE store_config SET value = ? WHERE key = ?').run(JSON.stringify({ ...s, carried_at: at }), `${FIELD_FINDING_PREFIX}${f.id}`)
    } catch { /* an unreadable row is left as it is */ }
  }
  return fresh
}

// ── The client's version ─────────────────────────────────────────────

/** How much of the head and of the tail of the session's transcript is
 *  read for the version: the client writes it on every entry. */
export const TRANSCRIPT_HEAD_BYTES = 64 * 1024
export const TRANSCRIPT_TAIL_BYTES = 256 * 1024

const VERSION_RE = /"version"\s*:\s*"(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)"/g

/**
 * The version of the client that wrote a session's newest entries, read
 * from the tail of the file the event's `transcript_path` names (the
 * client stamps its version on each entry; no event payload names one,
 * D634): a session started on an older client and resumed on a newer one
 * names the newer. Where the tail names none, the head's. Read as the
 * journal reads every file of the client's (readClientFile: only a path
 * confined to its own directory, opened without blocking and without
 * following a link, a regular file, a bounded window), so a FIFO or a
 * link out of the directory is "unknown" and never stalls the hook. Null
 * where the file cannot be read or names none: the finding then says so.
 * Not verified against a recorded transcript: the recordings hold none.
 */
export function clientVersionOf(transcriptPath: unknown): string | null {
  if (typeof transcriptPath !== 'string' || transcriptPath === '') return null
  const root = dirname(transcriptPath)
  const lastIn = (text: string | null): string | null => {
    if (text === null) return null
    let last: string | null = null
    for (const m of text.matchAll(VERSION_RE)) last = m[1]!
    return last
  }
  const tail = lastIn(readClientFile(transcriptPath, TRANSCRIPT_TAIL_BYTES, root, 'tail'))
  if (tail !== null) return tail
  const head = readClientFile(transcriptPath, TRANSCRIPT_HEAD_BYTES, root, 'head')
  const m = head === null ? null : new RegExp(VERSION_RE.source).exec(head)
  return m ? m[1]! : null
}

// ── The signs ─────────────────────────────────────────────────────────

/** Whether a Workflow tool result says a workflow was launched in the
 *  background but names no run (D656's second sign). */
export function launchWithoutRunId(toolName: unknown, response: unknown): { task: string | null } | null {
  if (toolName !== 'Workflow') return null
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return null
  const r = response as Record<string, unknown>
  if (r['status'] !== 'async_launched' || r['taskType'] !== 'local_workflow') return null
  if (typeof r['runId'] === 'string' && r['runId'].trim() !== '') return null
  return { task: typeof r['taskId'] === 'string' && r['taskId'] !== '' ? r['taskId'] : null }
}

/** Whether a workflow's script names an agent type of its own for any
 *  subagent; without one every subagent of the run is a default one. */
export function scriptNamesAgentType(script: unknown): boolean {
  return typeof script !== 'string' || /\bagentType\b/.test(script)
}

/** Whether a launch's script is the whole of what its subagents are
 *  started by, and starts every one of them with the default type: the
 *  script text is there, names no agent type, calls no other workflow
 *  (`workflow(`, whose script may name types the launch never shows) and
 *  the launch names no script file (`scriptPath`, whose text the launch
 *  does not carry). Where the journal cannot tell, it is not. */
export function scriptLeavesAgentsDefault(toolInput: unknown): boolean {
  if (toolInput === null || typeof toolInput !== 'object' || Array.isArray(toolInput)) return false
  const t = toolInput as Record<string, unknown>
  if (typeof t['script'] !== 'string') return false
  if (t['scriptPath'] !== undefined && t['scriptPath'] !== null) return false
  return !scriptNamesAgentType(t['script']) && !/\bworkflow\s*\(/.test(t['script'])
}

/** What the client's completion notice says of the subagents it ran: its
 *  own count, and how many gave a reply, from the notice's `<usage>`
 *  element as readTaskNotificationOf reads it, never from the prompt's
 *  text at large (a result a subagent wrote comes before the usage). Null
 *  where a notice has no usage of the client's own at its tail. */
export function agentsOfResult(prompt: unknown): NotificationUsage {
  return readTaskNotificationOf(prompt)?.usage ?? { count: null, done: null }
}

/**
 * The launch's two signs, at the launch's own event: a result carrying no
 * run id (a finding), and a launch whose script names no agent type (kept
 * for the check of the type at the result). Best effort and never throws:
 * the journal's recording does not depend on its watching.
 */
export function checkLaunch(db: ConfigHandle, e: { toolName: unknown; response: unknown; toolInput: unknown; transcriptPath: unknown; at: number; run: string | null }): void {
  try {
    if (e.run === null) {
      const none = launchWithoutRunId(e.toolName, e.response)
      if (none === null) return
      noteSighting(db, { id: 'launch-run-id', at: e.at, version: clientVersionOf(e.transcriptPath), task: none.task })
      return
    }
    // A launch that carries its run id: the sign working again.
    noteWorking(db, 'launch-run-id', e.at)
    if (!hasConfig(db)) return
    // A later launch of the same run that names a type (or whose script the
    // journal cannot read as naming none) leaves the run with no mark.
    if (scriptLeavesAgentsDefault(e.toolInput)) markDefaultAgents(db, e.run, e.at)
    else forgetDefaultAgents(db, e.run)
  } catch { /* the check never costs the recording */ }
}

/** The lanes of a run for the check, their types: those the registry
 *  places in it, and those waiting for a run among whose candidates it is.
 *  Where the launch's script named no agent type (`defaultOnly`), every
 *  subagent of the run is a default one, so a waiting lane of another type
 *  is no lane of it: the Agent tool's subagent waiting for its run is
 *  evidence for neither sign (D669). Where the script may name types, a
 *  waiting lane of any type may be the run's, and counts. */
function laneTypesOf(db: RegistryHandle, run: string, defaultOnly: boolean): Array<string | null> {
  if (!hasWorkflowLanes(db)) return []
  const types: Array<string | null> = (db.prepare("SELECT agent_type FROM session_registry WHERE workflow_run = ? AND agent_id != ''").all(run) as Array<{ agent_type: string | null }>).map((r) => r.agent_type)
  if (hasWorkflowCandidates(db)) {
    const waiting = db.prepare(
      `SELECT agent_type FROM session_registry WHERE workflow_wait = 1 AND workflow_run IS NULL AND workflow_candidates IS NOT NULL${defaultOnly ? ' AND agent_type = ?' : ''}
          AND EXISTS (SELECT 1 FROM json_each(workflow_candidates) WHERE value = ?)`,
    ).all(...(defaultOnly ? [WORKFLOW_SUBAGENT_AGENT_TYPE, run] : [run])) as Array<{ agent_type: string | null }>
    types.push(...waiting.map((r) => r.agent_type))
  }
  return types
}

/**
 * The result's signs, at the result's own event, once the run is closed
 * (D656's first and third): no subagent start or stop event came for the
 * run; or subagents did, and no default one reported the expected type.
 * Best effort and never throws.
 */
export function checkResult(db: RegistryHandle & ConfigHandle, e: { run: string; task: string; usage: NotificationUsage | null; transcriptPath: unknown; at: number }): void {
  try {
    const asked = db.prepare('SELECT value FROM store_config WHERE key = ?').get(`${FIELD_SCRIPT_PREFIX}${e.run}`) as { value: string } | undefined
    const lanes = laneTypesOf(db, e.run, asked !== undefined)
    if (asked) forgetDefaultAgents(db, e.run)
    // The run file's sign, whatever the lanes: the file the close read.
    if (runFileMissingBesideSubagents(db, e.run)) noteSighting(db, { id: 'run-file', at: e.at, version: clientVersionOf(e.transcriptPath), run: e.run, task: e.task })
    else if (runFileFound(db, e.run)) noteWorking(db, 'run-file', e.at)
    // Subagent events came for the run: that sign working again.
    if (lanes.length > 0) noteWorking(db, 'subagent-events', e.at)
    if (lanes.length === 0) {
      // A notice with no usage of the client's own at its tail (e.usage
      // null: none there, or text after the closing tag) neither raises nor
      // suppresses the finding: only the client's tail usage can raise one
      // that nothing clears.
      if (e.usage === null) return
      // The client's own count of subagents it ran: none is a workflow that
      // started no subagents (D521), the journal can tell and says nothing;
      // a usage that names no count may be either.
      const { count, done } = e.usage
      if (count === 0 && (done === null || done === 0)) return
      const replies = (count ?? 0) > 0 || (done ?? 0) > 0
      noteSighting(db, { id: 'subagent-events', at: e.at, version: clientVersionOf(e.transcriptPath), run: e.run, task: e.task, agents: count === null && done === null ? null : Math.max(count ?? 0, done ?? 0), either: !replies })
      return
    }
    // A default subagent of the expected type reported: the sign working, for
    // any launch (a script by path or one that calls workflow() names no
    // type the journal can read, and a lane of the default type is still
    // proof). Raised only where the launch's script was read as naming none.
    if (lanes.some((t) => t === WORKFLOW_SUBAGENT_AGENT_TYPE)) noteWorking(db, 'default-type', e.at)
    else if (asked) noteSighting(db, { id: 'default-type', at: e.at, version: clientVersionOf(e.transcriptPath), run: e.run, task: e.task })
  } catch { /* the check never costs the recording */ }
}

/**
 * The message's sign (the owner's ruling of 2026-11-20): a message that
 * opens with a workflow's task notification and holds more than one
 * `<task-notification>` opening. Only the first is read (readTaskNotificationOf),
 * so a result may have gone unread; the note says "appears to hold" because
 * the text alone cannot tell a second notification from words a subagent or
 * the script wrote that quote the tag. Called for a workflow's message only
 * (its launch is known, or its tail usage is a workflow's). Best effort and
 * never throws.
 */
export function checkNotifications(db: ConfigHandle, e: { notifications: number; task: string; run: string | null; transcriptPath: unknown; at: number }): void {
  try {
    if (e.notifications <= 1) return
    noteSighting(db, { id: 'two-results', at: e.at, version: clientVersionOf(e.transcriptPath), run: e.run, task: e.task })
  } catch { /* the check never costs the recording */ }
}

/**
 * The stop's sign (the owner's ruling of 2026-11-19): a subagent the
 * registry already places in a run by something other than a stop's path
 * (its start, its launch's open, a run file) stops with a transcript path
 * that names no run, while that run has a launch with no result and still
 * listed. A path absent or empty, a lane no run names (the Agent tool's
 * subagents, whose paths name none by design), a worker, a run already over:
 * no sign. Read only; the hook raises the sighting on a writable
 * connection (`raiseStopPath`) only for a store that shows it.
 */
export function stopLosesItsRun(db: RegistryHandle, e: { sessionId: string; agentId: string; agentTranscriptPath: unknown }): string | null {
  try {
    if (typeof e.agentTranscriptPath !== 'string' || e.agentTranscriptPath === '') return null
    if (workflowRunOfTranscriptPath(e.agentTranscriptPath) !== null) return null
    return placedOpenRunOfStop(db, e)
  } catch { return null }
}

/** The stop's sign working again: the same lane (placed by something other
 *  than a stop's path, in a run still open) stops with a path that names
 *  that run. The run, or null where it does not. */
export function stopKeepsItsRun(db: RegistryHandle, e: { sessionId: string; agentId: string; agentTranscriptPath: unknown }): string | null {
  try {
    if (typeof e.agentTranscriptPath !== 'string' || e.agentTranscriptPath === '') return null
    const named = workflowRunOfTranscriptPath(e.agentTranscriptPath)
    if (named === null) return null
    // The stop that places a waiting lane by its path is the sign working:
    // it names the run, so a lane placed by that very path counts here.
    return placedOpenRunOfStop(db, e, true) === named ? named : null
  } catch { return null }
}

/** The run of the open run the registry places a stopping lane in, or null.
 *  The lane is found along the /clear chain, as the stop's own placement
 *  finds it. A lane placed by a stop's path is no sign of the path being
 *  lost (`byStopPathToo` false); for the path seen working it is one. */
function placedOpenRunOfStop(db: RegistryHandle, e: { sessionId: string; agentId: string }, byStopPathToo = false): string | null {
  try {
    if (!hasWorkflowLanes(db)) return null
    const placedBy = hasWorkflowPlacement(db) ? 'workflow_placed_by' : 'NULL AS workflow_placed_by'
    const q = db.prepare(`SELECT workflow_run, ${placedBy}, kind FROM session_registry WHERE session_id = ? AND agent_id = ?`)
    let lane: { workflow_run: string | null; workflow_placed_by: string | null; kind: string | null } | undefined
    for (const sid of registryChainOf(db, e.sessionId)) {
      lane = q.get(sid, e.agentId) as typeof lane
      if (lane) break
    }
    if (!lane || lane.workflow_run === null || (!byStopPathToo && lane.workflow_placed_by === 'stop-path') || lane.kind === 'worker') return null
    const open = db.prepare('SELECT 1 FROM workflow_launches WHERE run = ? AND ended_at IS NULL AND unlisted_at IS NULL LIMIT 1').get(lane.workflow_run)
    return open !== undefined ? lane.workflow_run : null
  } catch { return null }
}

/** Raise the stop's sighting (see stopLosesItsRun) at the stop's own moment. */
export function raiseStopPath(db: ConfigHandle, e: { run: string; transcriptPath: unknown; at: number }): void {
  try { noteSighting(db, { id: 'stop-path', at: e.at, version: clientVersionOf(e.transcriptPath), run: e.run }) } catch { /* the check never costs the recording */ }
}

/** D1614: a stop typed with one of the client's fork labels, raised at the
 *  stop's own moment; the label is kept as the sighting's task. */
export function raiseForkLabel(db: ConfigHandle, e: { label: string; transcriptPath: unknown; at: number }): void {
  try { noteSighting(db, { id: 'fork-label', at: e.at, version: clientVersionOf(e.transcriptPath), task: e.label.slice(0, 64) }) } catch { /* the check never costs the recording */ }
}

/** The stop's sign seen working again (see stopKeepsItsRun), at the stop's own moment. */
export function clearStopPath(db: ConfigHandle, e: { at: number }): void {
  try { noteWorking(db, 'stop-path', e.at) } catch { /* the check never costs the recording */ }
}

// ── The doctor's section on workflow runs (D574) ──────────────────────

export interface WorkflowRunsReading {
  /** Runs whose newest launch has no result and that the client's list still names. */
  open: string[]
  /** Runs whose newest launch has no result and that the client's list
   *  stopped naming, or that stopped with their session (D519, D528:
   *  `withSession`, what noticed it, session-ends.ts). */
  stopped: Array<{ run: string; at: number; withSession?: string }>
  /** Runs with a capture gap in one of their lanes. */
  gaps: string[]
  findings: FieldFinding[]
  /** Whether the store holds any workflow launch or any finding. */
  any: boolean
}

/** What the store can say of its workflow runs for the doctor. Read only. */
export function readWorkflowRuns(db: RegistryHandle & ConfigHandle, only?: { session?: (sessionId: string | null) => boolean; treeId?: number | null }): WorkflowRunsReading {
  const out: WorkflowRunsReading = { open: [], stopped: [], gaps: [], findings: readFindings(db), any: false }
  out.any = out.findings.length > 0
  let launches: Array<{ run: string; task_id: string; session_id: string | null; launched_at: number; ended_at: number | null; unlisted_at: number | null; unlisted_by: string | null }> = []
  // A filter by session reads the session HOLDING the launch (D966 R1,
  // D1006, D1020): a launch a /clear carried on is its continuation's, also
  // after the earlier session is resumed elsewhere and cleared again (C F-15).
  const holder = only?.session === undefined ? 'NULL' : hasCarrier(db) ? 'COALESCE(l.carried_by, l.session_id)' : 'l.session_id'
  try {
    launches = db.prepare(
      `SELECT l.run AS run, l.task_id AS task_id, ${holder} AS session_id, l.launched_at AS launched_at, l.ended_at AS ended_at, l.unlisted_at AS unlisted_at, l.unlisted_by AS unlisted_by FROM workflow_launches l
        WHERE l.launched_at = (SELECT MAX(launched_at) FROM workflow_launches WHERE run = l.run) ORDER BY l.launched_at, l.run`,
    ).all() as typeof launches
  } catch { return out }
  if (launches.length > 0) out.any = true
  // A close row after the launch ends the run for these readers only where
  // this store wrote it. A workflow's run is closed by no one's hand
  // (D542, D543), so such a row is one a build before the refusal allowed;
  // and a close that arrived by import (a handoff lane's, D360, D652) or
  // from another namespace ends nothing here. The newest close row of each
  // run, read once for all of them (a read per launch scanned every node
  // each time), in this tree where the caller names one. Only where a
  // launch is open. D524: a close row is its own launch's, by the task it
  // names: an earlier launch's close, whenever it arrived, never ends a
  // relaunch; a close naming no task (an earlier build's) ends a launch it
  // was written after.
  const tree = only?.treeId
  let closes: Map<string, { tasks: Set<string>; untasked: number | null }> | null = null
  const closesOf = (run: string): { tasks: Set<string>; untasked: number | null } | undefined => {
    if (closes === null) {
      closes = new Map()
      try {
        const rows = db.prepare(
          `SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.${WORKFLOW_TASK_KEY}') AS task, MAX(created_at) AS at FROM nodes
            WHERE metadata_json LIKE '%"run-close"%' AND json_extract(metadata_json, '$.kind') = 'run-close'
              AND substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) <> '${HANDOFF_LANE_PREFIX}'
              ${tree === null || tree === undefined ? '' : 'AND tree_id = ?'} GROUP BY run, task`,
        ).all(...(tree === null || tree === undefined ? [] : [tree])) as Array<{ run: string | null; task: unknown; at: number }>
        for (const r of rows) {
          if (typeof r.run !== 'string') continue
          const c = closes.get(r.run) ?? { tasks: new Set<string>(), untasked: null }
          if (typeof r.task === 'string') c.tasks.add(r.task)
          else c.untasked = Math.max(c.untasked ?? r.at, r.at)
          closes.set(r.run, c)
        }
      } catch { /* a store with no nodes to read has no closes */ }
    }
    return closes.get(run)
  }
  for (const l of launches) {
    if (l.ended_at !== null) continue
    // The packet and the status read the runs of one /clear chain or one lane (packet-runs.ts).
    if (only?.session !== undefined && !only.session(l.session_id)) continue
    const closed = closesOf(l.run)
    if (closed !== undefined && (closed.tasks.has(l.task_id) || (closed.untasked !== null && closed.untasked > l.launched_at))) continue
    if (l.unlisted_at !== null) {
      const withSession = sessionStopNoticerOf(l.unlisted_by)
      out.stopped.push({ run: l.run, at: l.unlisted_at, ...(withSession !== null ? { withSession } : {}) })
    }
    else out.open.push(l.run)
  }
  if (hasWorkflowLanes(db)) {
    try {
      const gapped = db.prepare(
        `SELECT DISTINCT r.workflow_run AS run FROM session_registry r WHERE r.workflow_run IS NOT NULL AND r.agent_id != ''
            AND EXISTS (SELECT 1 FROM nodes n WHERE n.source_label = 'capture-gap' AND json_extract(n.metadata_json, '$.agent_id') = r.agent_id)
          ORDER BY r.workflow_run`,
      ).all() as Array<{ run: string }>
      out.gaps = gapped.map((g) => g.run)
    } catch { /* a store without the columns has no lanes to read */ }
  }
  return out
}

const NAMES_SHOWN = 10
const named = (runs: string[]): string => runs.length <= NAMES_SHOWN ? runs.join(', ') : `${runs.slice(0, NAMES_SHOWN).join(', ')} and ${runs.length - NAMES_SHOWN} more`

/** The doctor's one row on workflow runs: what is open, what stopped
 *  unfinished, what has a gap, and the findings; a part with nothing to
 *  name is not said. Null where the store holds no workflow run and no
 *  finding. */
export function workflowRunsRow(r: WorkflowRunsReading): { status: 'ok' | 'warn'; detail: string } | null {
  if (!r.any) return null
  const parts: string[] = []
  if (r.open.length > 0) parts.push(`open: ${named(r.open)}`)
  // D712: the doctor says how a run stopped where the store knows it: the
  // client's list dropped it, or it stopped with its session (D519, D528).
  const listed = r.stopped.filter((s) => s.withSession === undefined)
  const withSession = r.stopped.filter((s) => s.withSession !== undefined)
  if (listed.length > 0) parts.push(`stopped unfinished: ${named(listed.map((s) => s.run))} (the client's list of background tasks stopped naming ${listed.length === 1 ? 'its workflow' : 'their workflows'}, noticed ${iso(Math.max(...listed.map((s) => s.at)))}, no result arrived)`)
  if (withSession.length > 0) parts.push(`stopped unfinished with ${withSession.length === 1 ? 'its session' : 'their sessions'}: ${named(withSession.map((s) => s.run))} (the session ended at an exit or was found gone, noticed ${iso(Math.max(...withSession.map((s) => s.at)))}, no result arrived)`)
  if (r.gaps.length > 0) parts.push(`with a gap in a lane: ${named(r.gaps)}`)
  for (const f of r.findings) parts.push(`${f.clearedAt !== null ? 'finding, cleared' : 'finding'}: ${findingDetail(f)}`)
  const stopped = r.stopped.length > 0 || r.gaps.length > 0
  return {
    status: r.findings.some((f) => f.clearedAt === null) || stopped ? 'warn' : 'ok',
    detail: parts.length > 0 ? parts.join('; ') : 'none open, none stopped unfinished, none with a gap, no finding of the check',
  }
}
