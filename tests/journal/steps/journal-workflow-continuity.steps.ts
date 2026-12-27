/**
 * journal-workflow-continuity: the scenarios of the beta.5 workflow cut
 * bound so far. The rest of the feature is held open in
 * tests/journal/wip-register.ts until the units that build it.
 *
 * Bound here (unit 0c, D519, D607): install wires the client's session-end
 * event and its failure event, and doctor names both on an install from
 * before them. Which events those are is read from the recordings
 * (tests/fixtures/claude-code-hooks), never named by this file: the
 * session-end event is the one a session typed at the terminal fired last,
 * carrying the reason the developer ended it with; the failure event is the
 * one a workflow's subagent the client refused fired in place of a stop,
 * carrying the client's error. Every recorded instance of each (every
 * reason, every failure, of every recorded version) is fired at the install.
 *
 * Bound here too (unit 10, the field check, D570 to D572, D574): when the
 * client stops sending the subagent start and stop events for a workflow,
 * the doctor and the status say which assumption looks broken, since the
 * moment the journal first saw it and on which client version; the journal
 * goes on recording; the doctor has one section on workflow runs and adds
 * nothing else for workflows. A client that stops sending an event is a
 * recorded session replayed WITHOUT those events (every other event, as the
 * client sent it, through the installed hooks): no payload is edited, which
 * is why the rows whose sign is a payload that has lost a field (a launch's
 * result with no run id, a default subagent reporting another type) stay
 * unbound: every recorded launch carries its run id and every default
 * subagent reports "workflow-subagent". The one thing not recorded is the
 * client's version (no payload names one, tests/fixtures/claude-code-hooks
 * README): the Given of a version writes the session's transcript with a
 * first entry stamping it, as the client's own transcript does (not
 * verified against a recorded transcript: the recordings hold none).
 *
 * Install is the real CLI under a redirected HOME (install-harness.ts);
 * Claude Code firing an event is the replay of its recorded payload through
 * the commands of the block install writes, matched as the client matches
 * them (`replayRecordedSession`, standins.ts), the installed settings first
 * held equal to that block; what the hook kept is read from the store with
 * SQLite, and this build's drain is run over it. The install from before
 * beta.5 is the hooks block a published 0.1.0-beta.4 install wrote,
 * recorded (tests/fixtures/installs/0.1.0-beta.4, README there).
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { TS_ROOT } from '../proc.js'
import { type InstallWorld, openInstallWorld, tcCli, type CliRun } from '../install-harness.js'
import { type CaptureWorld } from '../capture-harness.js'
import { recordedSession, recordedSessionWithout, type TakenOut, replayRecordedSession, replayedTranscriptPath, hookDispatchOf, hookArgsOf, RECORDED_HOOK_EVENTS } from '../standins.js'
import { openCaptureWorld } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { spawnCli } from '../../helpers/cli-spawn.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { agentsOfResult, noteSighting, type ConfigHandle } from '../../../src/field-check.js'
import { readEventList, type EventList } from '../event-list.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { SESSION_END_KIND, STOP_FAILURE_KIND } from '../../../src/persistence/held-events.js'
import { TURN_FAILED_KIND } from '../../../src/subagent-endings.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../../src/flat-store.js'
import { IngestionLoop } from '../../../src/server/ingestion.js'
import { type WorkflowCloseWorld, workflowContinuityCloseDefiner } from './journal-workflow-continuity-close.steps.js'
import type { WorkflowOutageWorld } from './journal-workflow-outage.steps.js'
import { type WorkflowEndsWorld, workflowContinuityEndsDefiner, contextOf } from './journal-workflow-continuity-ends.steps.js'
import { type RunByWorld, workflowContinuityRunByDefiner } from './journal-workflow-continuity-run-by.steps.js'
import { type Fx8World, workflowContinuityFx8Definer } from './journal-workflow-continuity-fx8.steps.js'
import { type Fx9World, workflowContinuityFx9Definer, workflowContinuityFx9HeldDefiner } from './journal-workflow-continuity-fx9.steps.js'
import { type Fx10World, workflowContinuityFx10Definer } from './journal-workflow-continuity-fx10.steps.js'
import { type Fx13ClearWorld, workflowContinuityFx13ClearDefiner } from './journal-workflow-continuity-fx13-clear.steps.js'
import { workflowContinuityFx13Definer, workflowContinuityFx13RelaunchLineDefiner } from './journal-workflow-continuity-fx13.steps.js'
import { workflowContinuityFx14ReturnDefiner } from './journal-workflow-continuity-fx14-return.steps.js'
import { workflowContinuityFx17MiscDefiner } from './journal-workflow-continuity-fx17-misc.steps.js'
import { type Fx18RuleWorld, workflowContinuityFx18RuleDefiner } from './journal-workflow-continuity-fx18-rule.steps.js'
import { workflowContinuityFx18FixtureDefiner } from './journal-workflow-continuity-fx18-fixture.steps.js'
import { workflowContinuityFx18ImportDefiner } from './journal-workflow-continuity-fx18-import.steps.js'
import { workflowContinuityU4ReadDefiner } from './journal-workflow-continuity-u4-read.steps.js'
import { workflowContinuityU7PrefixDefiner } from './journal-workflow-continuity-u7-prefix.steps.js'
import { workflowContinuityU11SentbackDefiner } from './journal-legs-u11-sentback.steps.js'

type HookBlock = Record<string, Array<{ matcher?: string; hooks: Array<{ command: string; timeout?: number }> }>>

export interface WorkflowContinuityWorld extends InstallWorld, CaptureWorld, WorkflowCloseWorld, WorkflowOutageWorld, WorkflowEndsWorld, RunByWorld, Fx8World, Fx9World, Fx10World, Fx13ClearWorld, Fx18RuleWorld {
  wcSettings?: HookBlock
  wcList?: EventList
  wcDoctor?: CliRun
  /** The field check's world: a project and a store the hooks write, no install. */
  wcCapture?: boolean
  /** The moments a field-check scenario names, by their clock reading ("10:00"). */
  wcAt?: Record<string, number>
  /** The client's version the Given names, or null for a client of no stated version. */
  wcVersion?: string | null
  /** The workflows replayed without their subagent events, in order. */
  wcSilent?: SilentWorkflow[]
  /** What the status tool replied. */
  wcStatus?: Record<string, unknown>
  /** The packets the starts of a packet scenario handed their agents, in order. */
  wcPackets?: string[]
}

/** A recorded workflow whose result arrived, replayed without the subagent
 *  start and stop events the client sent for it. */
interface SilentWorkflow { file: string; run: string; task: string; agents: number; version: string; sign?: 'launch' }

// ── The two events, as the client sent them ───────────────────────────

/** A session typed at the terminal: it ends with the event the client fires
 *  at a session's end, carrying the reason the developer ended it with. */
const TERMINAL = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
/** A workflow one of whose subagents the client refused before its first
 *  turn: that subagent's start is followed by the client's failure event
 *  for it, carrying the error, and by no stop. */
const ENDINGS = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')

/** The session-end event's name: the last event of the terminal session,
 *  which carries the reason the session ended with. */
function sessionEndEvent(): string {
  const last = TERMINAL[TERMINAL.length - 1]!
  expect(last['reason'], 'the terminal session\'s last event carries no reason').toBe('prompt_input_exit')
  return String(last['hook_event_name'])
}

/** The failure event's name: the event naming a subagent and the client's
 *  error, for a subagent the client started and that sent no stop. */
function failureEvent(): string {
  const payload = ENDINGS.find((e) => typeof e['error'] === 'string' && typeof e['agent_id'] === 'string' && e['tool_name'] === undefined)
  expect(payload, 'no recorded event names a subagent and an error').toBeDefined()
  const others = ENDINGS.filter((e) => e['agent_id'] === payload!['agent_id'] && e !== payload).map((e) => String(e['hook_event_name']))
  // started by the client, and ended by this event alone: no stop for it
  expect(others).toContain('SubagentStart')
  expect(others.filter((e) => e !== 'SubagentStart')).toEqual([])
  return String(payload!['hook_event_name'])
}

/** Every recorded instance of an event, of every recorded version of the
 *  client: the file, its events and the lines that are that event. */
function everyRecorded(event: string): Array<{ version: string; file: string; events: Array<Record<string, unknown>>; lines: number[] }> {
  const out: Array<{ version: string; file: string; events: Array<Record<string, unknown>>; lines: number[] }> = []
  for (const v of readdirSync(RECORDED_HOOK_EVENTS, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(RECORDED_HOOK_EVENTS, v.name)).filter((x) => x.endsWith('.ndjson'))) {
      const events = recordedSession(v.name, f)
      const lines = events.flatMap((e, i) => (e['hook_event_name'] === event ? [i] : []))
      if (lines.length > 0) out.push({ version: v.name, file: f, events, lines })
    }
  }
  return out
}

// ── Reading what install wrote ─────────────────────────────────────────

/** A command spells its script with forward slashes on every platform
 *  (claudeHookCommand); a path joined here has the platform's separator. */
const fwd = (p: string): string => p.replace(/\\/g, '/')

const settingsPath = (w: InstallWorld): string => join(w.ihome!, '.claude', 'settings.json')
const settingsOf = (w: InstallWorld): HookBlock =>
  ((JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks?: unknown }).hooks ?? {}) as HookBlock

/** The entries under an event that run a hook script install keeps in
 *  `~/.claude/hooks`, with their matchers. */
const ownUnder = (settings: HookBlock, event: string, home: string): Array<{ matcher: string | undefined; command: string; timeout?: number }> =>
  (settings[event] ?? []).flatMap((m) => m.hooks.map((h) => ({ matcher: m.matcher, ...h })))
    .filter((h) => fwd(h.command).includes(fwd(join(home, '.claude', 'hooks'))))
const scriptOf = (command: string): string => /"([^"]+)"/.exec(command)?.[1] ?? ''

/** The release this build is cut for: the package's version, or, until the
 *  release bumps package.json (the release gate's version check refuses a
 *  pack whose files disagree), the beta before it: so until the bump this
 *  checks only that the Given names the next beta. */
function isThisRelease(release: string): { ok: boolean; why: string } {
  const pkg = (JSON.parse(readFileSync(join(TS_ROOT, 'package.json'), 'utf8')) as { version: string }).version
  if (pkg === release) return { ok: true, why: '' }
  const beta = (v: string): [string, number] | null => { const m = /^(.*-beta\.)(\d+)$/.exec(v); return m ? [m[1]!, Number(m[2])] : null }
  const a = beta(pkg)
  const b = beta(release)
  // An earlier beta of the same line is this build's too: what a release wired, every later one wires
  // (found at the bump to 0.1.0-beta.6, where the Given's 0.1.0-beta.5 was refused as "not this build").
  const ok = a !== null && b !== null && a[0] === b[0] && b[1] <= a[1] + 1
  return { ok, why: `package.json is ${pkg}: the Given's ${release} is accepted only as this version, an earlier beta of its line, or the beta after it (the release bumps package.json)` }
}

/** The one store the install's home holds. */
function storeOf(w: InstallWorld): string {
  const dir = storesDirIn(w.ihome!)
  const stores = existsSync(dir) ? readdirSync(dir).map((d) => join(dir, d, 'treecontext.db')).filter(existsSync) : []
  expect(stores, 'no single store in the install\'s home').toHaveLength(1)
  return stores[0]!
}

/** Claude Code firing every recorded instance of an event at this world's
 *  install. The replay runs the block install writes, matched as the
 *  client matches; the installed settings are first held equal to it,
 *  matcher, script and arguments. Returns each fired payload with the
 *  hooks it reached and what they printed. */
function fireEveryRecorded(w: WorkflowContinuityWorld, event: string): Array<{ payload: Record<string, unknown>; recorded: Record<string, unknown>; hooks: string[]; stdout: string[] }> {
  const shape = (hs: Array<{ matcher: string | undefined; command: string }>): unknown[] => hs.map((h) => [h.matcher ?? null, hookDispatchOf(h.command), hookArgsOf(h.command)])
  const block = (claudeHooksBlock()[event] ?? []).flatMap((m) => m.hooks.map((h) => ({ matcher: m.matcher, command: h.command })))
  expect(shape(ownUnder(settingsOf(w), event, w.ihome!)), `what install wrote under ${event} is not the block the replay runs`).toEqual(shape(block))
  if (w.proj === undefined) {
    // The project the client runs in; its store lands in the install's home.
    w.home = w.ihome!
    w.proj = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-wc-proj-')))
    w.defer(() => rmSync(w.proj!, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    mkdirSync(join(w.proj, '.git'))
  }
  const out: Array<{ payload: Record<string, unknown>; recorded: Record<string, unknown>; hooks: string[]; stdout: string[] }> = []
  for (const set of everyRecorded(event)) {
    for (const r of replayRecordedSession(w, set.events, { lines: (l) => set.lines.includes(l) })) {
      out.push({ payload: r.payload, recorded: set.events[r.line]!, hooks: r.hooks, stdout: r.stdout })
    }
  }
  return out
}

const rowsOf = (dbPath: string, sql: string, ...args: Array<string | number>): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try { return db.prepare(sql).all(...args) as Array<Record<string, unknown>> } finally { db.close() }
}

/** This build's drain over the store, as a serving process runs it. */
async function drain(dbPath: string): Promise<void> {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
  try {
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: dbPath, hookGapGraceMs: 0 })
    for (let i = 0; i < 20 && store.store.countUnprocessedStaging() > 0; i++) await loop.ingestBatch()
    await loop.ingestBatch()
  } finally { await store.close() }
}

/** The event is wired: Claude Code's settings hold install's command for
 *  it, its script is in place, the list says wired, and every recorded
 *  instance fired through it is held in the store as the client sent it,
 *  under its kind, with nothing staged and no entry written by the drain. */
async function expectWired(w: WorkflowContinuityWorld, event: string, kind: string): Promise<Array<{ row: Record<string, unknown>; recorded: Record<string, unknown> }>> {
  const ours = ownUnder(w.wcSettings!, event, w.ihome!)
  expect(ours, `install wrote no command of its own under ${event}`).toHaveLength(1)
  expect(existsSync(scriptOf(ours[0]!.command)), `${event}'s command runs ${scriptOf(ours[0]!.command)}, which install did not write`).toBe(true)
  const listed = w.wcList!.events.find((e) => e.event === event)
  expect(listed, `${event} is not on the client's list`).toBeDefined()
  expect(listed!.disposition).toBe('wired')
  expect(listed!.lost).toBeUndefined()
  const fired = fireEveryRecorded(w, event)
  expect(fired.length).toBeGreaterThan(0)
  for (const f of fired) {
    // Every instance reached the hook (a matcher that leaves one out fails
    // here), and the hook printed nothing to the client (the replay throws
    // on an exit other than 0).
    expect(f.hooks, `${event} ${JSON.stringify(f.recorded['reason'] ?? f.recorded['error'])} reached no hook`).toHaveLength(1)
    expect(f.stdout).toEqual([''])
  }
  const dbPath = storeOf(w)
  const held = rowsOf(dbPath, 'SELECT * FROM held_events WHERE kind = ? ORDER BY id', kind)
  expect(held.length, `${event}: not one held row per event fired`).toBe(fired.length)
  const pairs = fired.map((f, i) => ({ row: held[i]!, recorded: f.recorded, payload: f.payload }))
  // A held event's kind is the client's event name spelled as the hooks'
  // script names are (SessionEnd: session-end), the name later units read.
  const named = event.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
  expect(kind).toBe(named)
  for (const { row, recorded, payload } of pairs) {
    expect(row['kind']).toBe(named)
    expect(row['session_id']).toBe(recorded['session_id'])
    expect(row['cut']).toBeNull()
    // The client's payload as it sent it: the replay put in only the
    // world's cwd and transcript path.
    expect(JSON.parse(String(row['payload']))).toEqual(payload)
    for (const [k, v] of Object.entries(recorded)) if (k !== 'cwd' && k !== 'transcript_path') expect((JSON.parse(String(row['payload'])) as Record<string, unknown>)[k], k).toEqual(v)
  }
  // Nothing staged, and this build's drain writes no entry from a held event:
  // the only rows are the ones the hook's act wrote at receipt (a failure of
  // the main agent's own turn leaves its turn-failed row, D647), and the
  // drain adds none.
  expect(rowsOf(dbPath, 'SELECT id FROM staging')).toEqual([])
  const before = rowsOf(dbPath, "SELECT node_id, json_extract(metadata_json, '$.kind') AS kind FROM nodes ORDER BY node_id")
  expect(before.filter((r) => r['kind'] !== TURN_FAILED_KIND), `${event}: a row other than the act's own`).toEqual([])
  await drain(dbPath)
  expect(rowsOf(dbPath, "SELECT node_id, json_extract(metadata_json, '$.kind') AS kind FROM nodes ORDER BY node_id")).toEqual(before)
  expect(rowsOf(dbPath, 'SELECT id FROM held_events WHERE kind = ?', kind)).toHaveLength(fired.length)
  return pairs
}

// ── The field check (D570 to D572, D574) ──────────────────────────────

/** The doctor, as a developer runs it in the project whose store the hooks wrote. */
function doctorOver(w: WorkflowContinuityWorld): CliRun {
  return spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }) as unknown as CliRun
}

/** The status, as an agent reads it through the tools. */
async function statusOver(w: WorkflowContinuityWorld): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
}

/** The world a field-check scenario runs in: a project, a store its hooks
 *  write, and a client of the version the Given names (or none). */
async function openFieldWorld(w: WorkflowContinuityWorld, version: string | null): Promise<void> {
  await openCaptureWorld(w)
  w.wcCapture = true
  w.wcVersion = version
  w.wcSilent = []
}

/** The recorded workflow of N subagents whose result carries the replies of
 *  all of them. */
const WORKFLOW_OF: Record<number, { version: string; file: string }> = {
  3: { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' },
  2: { version: '2.1.328', file: 'workflow-2-subagents-no-calls.ndjson' },
}

const SUBAGENT_EDGES = ['SubagentStart', 'SubagentStop']

/** Claude Code sending a workflow's whole session less the ONE thing a sign
 *  of the field check names (D1301, `recordedSessionWithout`): by default the
 *  subagents' start and stop events, each other event of the recording, in
 *  order, through the installed hooks; the launch's run id or the default
 *  subagents' type, where the sign is that. Holds the Given to the recording:
 *  the result it carries names the replies of `agents` subagents, and the
 *  recording does hold that many starts and as many stops. */
function replaySilent(w: WorkflowContinuityWorld, agents: number, taking: TakenOut | readonly TakenOut[] = { events: SUBAGENT_EDGES }): SilentWorkflow {
  const rec = WORKFLOW_OF[agents]
  expect(rec, `no recording holds a workflow of ${agents} subagents`).toBeDefined()
  const whole = recordedSession(rec!.version, rec!.file)
  const launches = whole.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launches, `${rec!.file}: not one workflow launch`).toHaveLength(1)
  const launch = launches[0]!
  const result = whole.find((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(result, `${rec!.file}: no result for the launch's task`).toBeDefined()
  const said = agentsOfResult(result!['prompt'])
  expect(said.done, 'the recorded result carries the replies of this many subagents').toBe(agents)
  const starts = whole.filter((e) => e['hook_event_name'] === 'SubagentStart')
  const stops = whole.filter((e) => e['hook_event_name'] === 'SubagentStop')
  expect(new Set(starts.map((e) => e['agent_id'])).size).toBe(agents)
  expect(stops).toHaveLength(agents)
  const { events, taken } = recordedSessionWithout(rec!.version, rec!.file, taking)
  // The client's version, where the Given names one: the recording's own
  // (D1301), the release it was recorded under (`rec.version`, the folder and
  // the README's heading), never the scenario's literal. The Given has checked
  // that the feature names that release. The first entry of the session's
  // transcript carries it, at the path the replayed events carry.
  if (w.wcVersion) {
    expect(w.wcVersion, `the feature names client version ${w.wcVersion}; the recording ${rec!.file} was made by ${rec!.version}`).toBe(rec!.version)
    const transcript = events.find((e) => typeof e['transcript_path'] === 'string')!
    writeFileSync(replayedTranscriptPath(w, transcript, 'transcript_path'), `${JSON.stringify({ type: 'user', version: rec!.version, sessionId: transcript['session_id'] })}\n`)
  }
  const fired = replayRecordedSession(w, events)
  const silenced = (Array.isArray(taking) ? taking : [taking]).some((t) => 'events' in t)
  if (silenced) expect(fired.map((f) => f.event).filter((e) => SUBAGENT_EDGES.includes(e)), 'the client sent subagent events').toEqual([])
  expect(taken, 'something was taken out of the recording').toBeGreaterThan(0)
  const resultFired = fired.find((f) => f.event === 'UserPromptSubmit' && taskNotificationOf(f.payload['prompt'])?.taskId === launch.taskId)
  expect(resultFired?.hooks, 'the result reached no hook').toEqual(['user-prompt-submit'])
  const one: SilentWorkflow = { file: rec!.file, run: launch.run, task: launch.taskId!, agents, version: rec!.version }
  w.wcSilent!.push(one)
  return one
}

const sqlOn = <T>(w: WorkflowContinuityWorld, query: string, ...params: Array<string | number>): T[] => rowsOf(w.dbPath!, query, ...params) as T[]

/** The moment the journal heard a workflow's result, from the launch's own
 *  row, as a developer reads it. */
function resultMomentOf(w: WorkflowContinuityWorld, run: string): string {
  const [row] = sqlOn<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', run)
  expect(row?.ended_at, `the store holds no result for the run ${run}`).not.toBeNull()
  return new Date(row!.ended_at! * 1000).toISOString()
}

/** The moment the journal first saw the sign of the workflow replayed first:
 *  the launch's call, where the sign is the launch's (a result with no run
 *  id is seen at the launch, and no launch row is made without a run), as the
 *  captured row of that call holds it (the hook's own moment, read from the
 *  staging row of the Workflow call, not from the finding); else the moment
 *  the journal heard the result, from the launch's own row. */
function sinceOf(w: WorkflowContinuityWorld): string {
  const one = w.wcSilent![0]!
  if (one.sign !== 'launch') return resultMomentOf(w, one.run)
  const rows = sqlOn<{ timestamp: number }>(w, "SELECT timestamp FROM staging WHERE tool_name = 'Workflow' AND role = 'assistant' ORDER BY id")
  expect(rows, 'the launch\'s call was captured once').toHaveLength(1)
  return new Date(rows[0]!.timestamp * 1000).toISOString()
}

/** The doctor's rows that are the section on workflow runs. */
const workflowLines = (out: string): string[] => out.split('\n').filter((l) => /^\[(ok|warn|fail|info)\]\s+Workflow runs:/.test(l))

// ── A finding that clears, a tie, the sign that never clears (D570 as
// D831 has it) ─────────────────────────────────────────────────────────

/** A moment of yesterday, local time, by its clock reading "HH:MM". */
const yesterdayAt = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date(Date.now() - 86_400_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h!, m!, 0).getTime() / 1000
}
const isoOf = (at: number): string => new Date(at * 1000).toISOString()

/** A finding the check raised in an earlier session, as the store holds
 *  it: written through the check's own library call (field-check.ts
 *  noteSighting), as a scenario's checkpoint in effect is the journal's
 *  own state written through the library. No recording holds a launch
 *  whose result lost its run id, or a message of two notifications. */
function seedFinding(w: WorkflowContinuityWorld, id: 'launch-run-id' | 'two-results', at: number): void {
  const db = new DatabaseSync(w.dbPath!)
  try { expect(noteSighting(db as unknown as ConfigHandle, { id, at, version: '2.1.328' })).toBe(true) } finally { db.close() }
}

/** workflow-3-subagents-2-calls (2.1.328) up to and including its launch,
 *  the launch's result (which carries its run id) received at `at` on a
 *  clock that holds that instant, each line before it a second apart
 *  ending a second before. */
function launchCarryingItsRunIdAt(w: WorkflowContinuityWorld, at: number): void {
  const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
  const line = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
  expect(workflowLaunchOf(events[line]!['tool_name'], events[line]!['tool_response'])!.run, 'the launch\'s result carries its run id').toMatch(/\S/)
  const clock = (t: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(t), TC_HOOK_CLOCK_FROZEN: '1' })
  for (let i = 0; i <= line; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: clock(at - (line - i)) })
}
const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href

export const workflowContinuityDefiner = (reg: Registry<WorkflowContinuityWorld>): void => {
  workflowContinuityCloseDefiner(reg)
  workflowContinuityEndsDefiner(reg)
  workflowContinuityRunByDefiner(reg)
  workflowContinuityFx8Definer(reg)
  workflowContinuityFx9Definer(reg)
  // D616's settling sentence, one definition for any number of unfinished
  // subagents (rows 3|1|2 and 3|0|3), in the fx9 file.
  workflowContinuityFx9HeldDefiner(reg)
  workflowContinuityFx10Definer(reg)
  workflowContinuityFx13ClearDefiner(reg)
  workflowContinuityFx13Definer(reg)
  workflowContinuityFx13RelaunchLineDefiner(reg)
  workflowContinuityFx14ReturnDefiner(reg)
  workflowContinuityFx17MiscDefiner(reg)
  workflowContinuityFx18RuleDefiner(reg)
  workflowContinuityFx18FixtureDefiner(reg as never)
  workflowContinuityFx18ImportDefiner(reg as never)
  workflowContinuityU4ReadDefiner(reg as never)
  workflowContinuityU7PrefixDefiner(reg as never)
  workflowContinuityU11SentbackDefiner(reg as never)
  reg.define(/^a fresh install of (\S+)$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
  })

  reg.define(/^the hooks install wires are compared with the client's list of hook events$/, (w: WorkflowContinuityWorld) => {
    w.wcSettings = settingsOf(w)
    w.wcList = readEventList()
  })

  reg.define(/^the client's session-end event is wired$/, async (w: WorkflowContinuityWorld) => {
    const event = sessionEndEvent()
    const held = await expectWired(w, event, SESSION_END_KIND)
    // Every reason the client was recorded giving reached the hook ("resume"
    // is the /branch recordings' end of the session left behind, 2.1.330;
    // "logout" is the /logout recording's, 2.1.332).
    expect([...new Set(held.map((h) => h.recorded['reason']))].sort()).toEqual(['clear', 'logout', 'other', 'prompt_input_exit', 'resume'])
    for (const { row } of held) expect(row['agent_id']).toBeNull()
    // Claude Code runs SessionEnd hooks within a shared 1.5 s unless an
    // entry asks for longer; the hook's write may wait longer on a busy store.
    expect(ownUnder(w.wcSettings!, event, w.ihome!)[0]!.timeout ?? 0).toBeGreaterThan(1.5)
  })

  // The recorded failures carry two errors: `model_not_found` (2.1.327's
  // three subagent failures, and 2.1.328's main-turn refusal) and
  // `max_output_tokens` (2.1.328's main turn cut at its output cap). Every
  // instance must reach install's hook, so a failure matcher naming one
  // error (`model_not_found`, say) leaves the other unheld and fails here.
  // Errors no probe could make the client produce (a rate limit, a server
  // error) are not recorded: a matcher listing every recorded error and
  // no other would still pass.
  reg.define(/^the client's failure event is wired$/, async (w: WorkflowContinuityWorld) => {
    const held = await expectWired(w, failureEvent(), STOP_FAILURE_KIND)
    const subagents = held.filter((h) => typeof h.recorded['agent_id'] === 'string')
    const mainTurns = held.filter((h) => h.recorded['agent_id'] === undefined)
    // A subagent's failure is kept under the subagent it names.
    for (const { row, recorded } of subagents) {
      expect(row['agent_id']).toBe(recorded['agent_id'])
      expect(row['agent_type']).toBe(recorded['agent_type'])
    }
    // The main agent's own failure names no subagent (no agent fields at
    // all) and is kept naming none.
    for (const { row, recorded } of mainTurns) {
      expect(recorded['agent_type']).toBeUndefined()
      expect(row['agent_id']).toBeNull()
      expect(row['agent_type']).toBeNull()
    }
    expect(subagents.length).toBeGreaterThanOrEqual(3)
    expect(mainTurns.length).toBeGreaterThanOrEqual(2)
    expect(subagents.length + mainTurns.length).toBe(held.length)
    // More than one error reached the hook: what makes a one-error matcher
    // fail above.
    expect([...new Set(held.map((h) => String(h.recorded['error'])))].sort()).toEqual(['max_output_tokens', 'model_not_found'])
  })

  reg.define(/^an installation made before (\S+), which wired neither the client's session-end event nor its failure event$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    // The hooks block and the hook scripts a published 0.1.0-beta.4 install
    // wrote, recorded (tests/fixtures/installs/0.1.0-beta.4/README.md). It
    // was recorded on Linux: on Windows this lays POSIX commands under the
    // world's home, which the doctor's row reads by the scripts they name;
    // CI's Windows leg is this step's first run there.
    const recorded = JSON.parse(readFileSync(join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'claude-settings-hooks.json'), 'utf8')) as { hooks: HookBlock; hook_scripts: string[] }
    for (const event of [sessionEndEvent(), failureEvent()]) expect(Object.keys(recorded.hooks)).not.toContain(event)
    await openInstallWorld(w, ['.claude'])
    // The rest of an install (the MCP entry, the skill, the approvals) is
    // this build's; the hooks block and the scripts are beta.4's.
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    const data = JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks: unknown }
    data.hooks = JSON.parse(JSON.stringify(recorded.hooks).split('/home/dev').join(fwd(w.ihome!)))
    writeFileSync(settingsPath(w), JSON.stringify(data, null, 2) + '\n')
    const hooksDir = join(w.ihome!, '.claude', 'hooks')
    const kept = new Set(recorded.hook_scripts)
    for (const f of readdirSync(hooksDir)) if (!kept.has(f.replace(/\.cmd$/, ''))) rmSync(join(hooksDir, f))
    for (const event of [sessionEndEvent(), failureEvent()]) expect(ownUnder(settingsOf(w), event, w.ihome!)).toEqual([])
  })

  reg.define(/^the developer runs the doctor$/, (w: WorkflowContinuityWorld) => {
    w.wcDoctor = w.wcCapture ? doctorOver(w) : tcCli(w, ['doctor'])
  })

  /** Doctor's row for the events of the block a settings file wires none
   *  of treecontext's under: each item `Event (what is missed)`. */
  const unwiredItems = (out: string): { items: Map<string, string>; fix: string | null } => {
    const lines = out.split('\n')
    const i = lines.findIndex((l) => /capture events: not wired: /.test(l))
    expect(i, `doctor names no event as not wired:\n${out}`).toBeGreaterThanOrEqual(0)
    const items = new Map(lines[i]!.split('not wired: ')[1]!.split('; ').map((item) => {
      const m = /^(\S+) \((.*)\)$/.exec(item.trim())
      expect(m, `an item without what is missed: ${item}`).not.toBeNull()
      return [m![1]!, m![2]!] as const
    }))
    return { items, fix: /^\s+fix: (.+)$/.exec(lines[i + 1] ?? '')?.[1] ?? null }
  }

  reg.define(/^the developer running the doctor sees the (session-end|failure) event named as not wired, with what the journal does not capture because of it: (.+)$/, (w: WorkflowContinuityWorld, which: unknown, missed: unknown) => {
    const event = which === 'session-end' ? sessionEndEvent() : failureEvent()
    const { items } = unwiredItems(w.wcDoctor!.stdout)
    // exactly the events the earlier install lacks: these two, the call
    // record's PreToolUse (D1240) and the compaction summary's PostCompact
    // (D1640), which beta.5 also added after beta.4
    expect([...items.keys()].sort()).toEqual([sessionEndEvent(), failureEvent(), 'PreToolUse', 'PostCompact'].sort())
    expect(items.get(event)).toBe(missed)
  })

  reg.define(/^the developer running the doctor sees the command that wires them$/, async (w: WorkflowContinuityWorld) => {
    const { fix } = unwiredItems(w.wcDoctor!.stdout)
    expect(fix).toBe('treecontext install --force --agent claude')
    // Claude Code's own row, which prints the same fix for the scripts the
    // earlier install lacks, says its approvals' "nothing to do" is the
    // approvals', never the row's.
    const lines = w.wcDoctor!.stdout.split('\n')
    const row = lines.findIndex((l) => l.startsWith('[warn] Claude Code: MCP configured'))
    expect(row, `doctor printed no Claude Code row:\n${w.wcDoctor!.stdout}`).toBeGreaterThanOrEqual(0)
    expect(lines[row]).toMatch(/hooks incomplete \(missing: [^)]*\)/)
    expect(lines[row]).toMatch(/; remedy: nothing to do for the approvals$/)
    expect(lines[row + 1]).toMatch(/^\s+fix: treecontext install --force --agent claude$/)
    // The command, run as the developer would, wires both and the row is gone.
    expect(tcCli(w, [...fix!.split(' ').slice(1), '--yes']).status).toBe(0)
    const settings = settingsOf(w)
    for (const event of [sessionEndEvent(), failureEvent()]) {
      const ours = ownUnder(settings, event, w.ihome!)
      expect(ours, `${event} is still not wired`).toHaveLength(1)
      expect(existsSync(scriptOf(ours[0]!.command)), `${event}'s script is still missing`).toBe(true)
      expect(basename(scriptOf(ours[0]!.command))).toMatch(/^tc-/)
    }
    // step-lint: allow unearned-absence -- the step's own first read found the row by this same text (unwiredItems): the needle fires
    expect(tcCli(w, ['doctor']).stdout).not.toMatch(/capture events/)
    // And the re-wired hooks hold what the client sends: every recorded
    // session end and failure, fired through the block now installed.
    w.wcSettings = settingsOf(w)
    w.wcList = readEventList()
    await expectWired(w, sessionEndEvent(), SESSION_END_KIND)
    await expectWired(w, failureEvent(), STOP_FAILURE_KIND)
  })

  // ── The field check (D570, D571, D574) ──────────────────────────────

  reg.define(/^a finding that a launch's result carries no run id, last seen broken at (\d\d:\d\d)$/, async (w: WorkflowContinuityWorld, hhmm: unknown) => {
    await openFieldWorld(w, '2.1.328')
    const at = yesterdayAt(String(hhmm))
    seedFinding(w, 'launch-run-id', at)
    w.wcAt = { broken: at }
  })

  reg.define(/^(?:a later launch's result carries its run id at|a launch's result carrying its run id is seen at) (\d\d:\d\d)(?: too)?, and the developer runs the doctor$/, (w: WorkflowContinuityWorld, hhmm: unknown) => {
    const at = yesterdayAt(String(hhmm))
    launchCarryingItsRunIdAt(w, at)
    w.wcAt = { ...w.wcAt, working: at }
    w.wcDoctor = doctorOver(w)
  })

  reg.define(/^the developer running the doctor sees that the assumption that (.+) looked broken, last seen broken at (\d\d:\d\d), and was seen working again at (\d\d:\d\d), with no warning for it$/, (w: WorkflowContinuityWorld, assumption: unknown, broken: unknown, working: unknown) => {
    const section = workflowLines(w.wcDoctor!.stdout)
    expect(section, `the doctor prints not one section on workflow runs:\n${w.wcDoctor!.stdout}`).toHaveLength(1)
    expect(section[0]).toContain(`finding, cleared: the assumption that ${String(assumption)} looked broken, first seen ${isoOf(w.wcAt!['broken']!)}, last seen broken at ${isoOf(yesterdayAt(String(broken)))}, on client version 2.1.328; seen working again at ${isoOf(yesterdayAt(String(working)))}`)
    // No warning: the row is the doctor's ok.
    expect(section[0]).toMatch(/^\[ok\]/)
  })

  reg.define(/^the developer running the doctor sees that the assumption that (.+) looks broken$/, (w: WorkflowContinuityWorld, assumption: unknown) => {
    const section = workflowLines(w.wcDoctor!.stdout)
    expect(section, `the doctor prints not one section on workflow runs:\n${w.wcDoctor!.stdout}`).toHaveLength(1)
    expect(section[0]).toMatch(/^\[warn\]/)
    expect(section[0]).toContain(`finding: the assumption that ${String(assumption)} looks broken, since ${isoOf(w.wcAt!['broken']!)}`)
    // The working sighting at the same instant was read (the launch's run
    // is open) and cleared nothing.
    // step-lint: allow unearned-absence -- the scenario before this one finds 'finding, cleared:' in the same doctor row the same composer writes (workflowRunsRow): the needle fires
    expect(section[0]).not.toContain('finding, cleared')
    expect(sqlOn<{ launched_at: number }>(w, 'SELECT launched_at FROM workflow_launches').map((r) => r.launched_at), 'the launch was read at that very instant').toEqual([w.wcAt!['working']])
  })

  reg.define(/^a finding that a message appeared to hold more than one task notification$/, async (w: WorkflowContinuityWorld) => {
    await openFieldWorld(w, '2.1.328')
    const at = yesterdayAt('09:00')
    seedFinding(w, 'two-results', at)
    w.wcAt = { broken: at }
  })

  reg.define(/^later messages each hold one notification, and the developer runs the doctor$/, (w: WorkflowContinuityWorld) => {
    // Two recorded workflows replayed whole, each result a message holding
    // one notification.
    for (const rec of [WORKFLOW_OF[3]!, WORKFLOW_OF[2]!]) {
      const events = recordedSession(rec.version, rec.file)
      const results = events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null)
      expect(results, `${rec.file}: one message with one notification`).toHaveLength(1)
      expect(String(results[0]!['prompt']).split('<task-notification>')).toHaveLength(2)
      replayRecordedSession(w, events)
    }
    w.wcDoctor = doctorOver(w)
  })

  reg.define(/^the developer running the doctor still sees that a message appears to hold more than one task notification, since the moment the journal first saw it$/, (w: WorkflowContinuityWorld) => {
    const section = workflowLines(w.wcDoctor!.stdout)
    expect(section, `the doctor prints not one section on workflow runs:\n${w.wcDoctor!.stdout}`).toHaveLength(1)
    expect(section[0]).toMatch(/^\[warn\]/)
    expect(section[0]).toContain(`finding: a message appears to hold more than one task notification, since ${isoOf(w.wcAt!['broken']!)}`)
    // The results were read: their runs are closed.
    expect(sqlOn<{ n: number }>(w, 'SELECT COUNT(*) AS n FROM workflow_launches WHERE ended_at IS NOT NULL')[0]!.n).toBe(2)
  })

  reg.define(/^a client release, version "([^"]+)", stops doing one of the things the journal rests on$/, async (w: WorkflowContinuityWorld, version: unknown) => {
    await openFieldWorld(w, String(version))
  })

  reg.define(/^a client release that stops sending the subagent start and stop events for a workflow's subagents$/, async (w: WorkflowContinuityWorld) => {
    await openFieldWorld(w, null)
  })

  reg.define(/^a workflow's result carrying the replies of (3) subagents arrives with no subagent start or stop event$/, (w: WorkflowContinuityWorld, agents: unknown) => {
    replaySilent(w, Number(agents))
  })

  // Row 2 of the outline (D1301): the recording with the run id of the launch's result taken out.
  const NO_RUN_ID: TakenOut = { field: ['tool_response', 'runId'], of: { event: 'PostToolUse', tool: 'Workflow' } }
  reg.define(/^a launch's result carries no run id$/, (w: WorkflowContinuityWorld) => {
    replaySilent(w, 3, NO_RUN_ID).sign = 'launch'
  })

  // D570's packet scenario (D1301): the finding of row 2 made from the same recording, 40 briefs written
  // through the library, and the next two sessions started as the recording's own session start fires
  // (its first event, under a new session id), each handed its packet.
  reg.define(/^a new finding that a launch's result carries no run id, a finding no packet has carried yet, and 40 briefs in effect, enough to put the packet over its size limit$/, async (w: WorkflowContinuityWorld) => {
    await openFieldWorld(w, '2.1.328')
    replaySilent(w, 3, NO_RUN_ID).sign = 'launch'
    const held = sqlOn<{ value: string }>(w, "SELECT value FROM store_config WHERE key LIKE 'field_finding:%'")
    expect(held, 'one finding, of the launch\'s run id').toHaveLength(1)
    expect((JSON.parse(held[0]!.value) as { carried_at?: number | null }).carried_at ?? null, 'no packet has carried it').toBeNull()
    const now = Date.now() / 1000
    for (let i = 0; i < 40; i++) {
      const name = (what: string): string => `${what}-${i}-`.padEnd(48, 'x')
      await w.store!.openRun({ run: name('run'), by: 'harness', at: now - (i + 1) * 86_400 })
      await w.store!.writeBrief('review the login form', { run: name('run'), key: name('key'), role: name('role'), by: 'harness', at: now - (i + 1) * 86_400 })
    }
    expect(sqlOn<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")[0]!.n, '40 briefs in effect').toBe(40)
  })

  reg.define(/^the next session starts, and later another session starts with no new finding$/, (w: WorkflowContinuityWorld) => {
    const start = recordedSession(WORKFLOW_OF[3]!.version, WORKFLOW_OF[3]!.file).filter((e) => e['hook_event_name'] === 'SessionStart')
    expect(start, 'the recording\'s one session start').toHaveLength(1)
    expect(start[0]!['source']).toBe('startup')
    const packets: string[] = []
    for (const id of ['2f4a9c10-aaaa-4bbb-8ccc-000000000002', '2f4a9c10-aaaa-4bbb-8ccc-000000000003']) {
      const fired = replayRecordedSession(w, start, { sessionId: id })
      expect(fired[0]!.hooks).toContain('session-start')
      packets.push(contextOf(fired[0]!.stdout))
    }
    w.wcPackets = packets
  })

  const FINDING = "the assumption that the launch's result carries the run's id looks broken"
  const linesOf = (packet: string | undefined): string[] => (packet ?? '').split('\n')

  reg.define(/^the packet handed to the new session's agent carries one line saying the assumption that the launch's result carries the run's id looks broken and that the doctor has the detail$/, (w: WorkflowContinuityWorld) => {
    const said = linesOf(w.wcPackets![0]).filter((l) => l.includes(FINDING))
    expect(said, `the packet:\n${w.wcPackets![0]}`).toEqual([`treecontext: ${FINDING}, since ${sinceOf(w)}; \`treecontext doctor\` has the detail.`])
  })

  reg.define(/^the packet handed to the new session's agent carries the briefs section given way to one count line, and the finding's line remains$/, (w: WorkflowContinuityWorld) => {
    const lines = linesOf(w.wcPackets![0])
    expect(lines.filter((l) => l.startsWith('Briefs in effect: 40,')), `the packet:\n${w.wcPackets![0]}`).toHaveLength(1)
    expect(lines.filter((l) => l.startsWith('Brief in effect:')), 'no brief of the section is named').toEqual([])
    expect(lines.some((l) => l.includes(FINDING)), 'the finding\'s line remains').toBe(true)
  })

  reg.define(/^the packet handed to the later session's agent carries no line about that finding$/, (w: WorkflowContinuityWorld) => {
    const lines = linesOf(w.wcPackets![1])
    // A packet, and one that holds the briefs' count as the first did: the finding alone is missing.
    expect(lines.filter((l) => l.startsWith('Briefs in effect: 40,')), `the later packet:\n${w.wcPackets![1]}`).toHaveLength(1)
    expect(lines.filter((l) => l.includes(FINDING) || l.includes('the launch\'s result'))).toEqual([])
  })

  // Row 3 (D1301): the recording with the type of the default subagents' events taken out (a type renamed is a unit test's).
  reg.define(/^no default subagent of a workflow reports the type "workflow-subagent"$/, (w: WorkflowContinuityWorld) => {
    replaySilent(w, 3, [
      { field: ['agent_type'], of: { event: 'SubagentStart', agentType: 'workflow-subagent' } },
      { field: ['agent_type'], of: { event: 'SubagentStop', agentType: 'workflow-subagent' } },
    ])
  })

  reg.define(/^a workflow's result carrying the replies of (3) subagents arrives with no subagent start or stop event and the developer runs the doctor$/, (w: WorkflowContinuityWorld, agents: unknown) => {
    replaySilent(w, Number(agents))
    w.wcDoctor = doctorOver(w)
  })

  reg.define(/^the developer runs the doctor and reads the status$/, async (w: WorkflowContinuityWorld) => {
    w.wcDoctor = doctorOver(w)
    w.wcStatus = await statusOver(w)
  })

  // The assumption's words are the feature's own (the Then's capture) and
  // the moment is the result's, read from the launch's row in the store;
  // neither is this file's.
  const looksBroken = (surface: string, assumption: string, version: string, w: WorkflowContinuityWorld): void => {
    const since = sinceOf(w)
    const said = `the assumption that ${assumption} looks broken, since ${since}, on client version ${version}`
    expect(surface, `the sentence is not said:\n${surface}`).toContain(said)
  }

  reg.define(/^the developer running the doctor sees that the assumption that (.+) looks broken, since the moment the journal first saw it, on client version "([^"]+)"$/, (w: WorkflowContinuityWorld, assumption: unknown, version: unknown) => {
    const section = workflowLines(w.wcDoctor!.stdout)
    expect(section, `the doctor prints not one section on workflow runs:\n${w.wcDoctor!.stdout}`).toHaveLength(1)
    looksBroken(section[0]!, String(assumption), String(version), w)
  })

  reg.define(/^the developer reading the status sees that the assumption that (.+) looks broken, since the moment the journal first saw it, on client version "([^"]+)"$/, (w: WorkflowContinuityWorld, assumption: unknown, version: unknown) => {
    const check = w.wcStatus!['field_check'] as { findings: Array<{ assumption: string; says: string; since: string; client_version: string | null }> } | undefined
    expect(check, `the status says nothing of the check: ${JSON.stringify(w.wcStatus).slice(0, 300)}`).toBeDefined()
    expect(check!.findings).toHaveLength(1)
    const f = check!.findings[0]!
    expect(f.assumption).toBe(String(assumption))
    expect(f.client_version).toBe(String(version))
    expect(f.since).toBe(sinceOf(w))
    looksBroken(f.says, String(assumption), String(version), w)
  })

  reg.define(/^the developer running the doctor sees a workflow section carrying the finding that the client sent no subagent start or stop events for the run$/, (w: WorkflowContinuityWorld) => {
    const section = workflowLines(w.wcDoctor!.stdout)
    expect(section, `the doctor prints not one section on workflow runs:\n${w.wcDoctor!.stdout}`).toHaveLength(1)
    expect(section[0]).toContain(`the client sent no subagent start or stop events for the run ${w.wcSilent![0]!.run}`)
  })

  reg.define(/^the journal has noticed a workflow's result with no subagent start or stop event$/, async (w: WorkflowContinuityWorld) => {
    await openFieldWorld(w, null)
    replaySilent(w, 3)
    // Noticed: the status says so, as it does for the developer.
    const check = (await statusOver(w))['field_check'] as { findings: unknown[] } | undefined
    expect(check?.findings, 'the journal noticed nothing').toHaveLength(1)
  })

  reg.define(/^the next workflow's result arrives with its launch and result rows$/, (w: WorkflowContinuityWorld) => {
    // The client still sends no subagent event, and still sends the launch
    // and the result: a second recorded workflow, the same way.
    replaySilent(w, 2)
  })

  reg.define(/^a reader of the store by plain SQL finds that workflow's run with its launch and result recorded$/, async (w: WorkflowContinuityWorld) => {
    const next = w.wcSilent![1]!
    expect(next.run).not.toBe(w.wcSilent![0]!.run)
    const rows = sqlOn<{ kind: string }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')", next.run)
    expect(rows.map((r) => r.kind).sort(), 'its launch opened the run and its result closed it').toEqual(['run-close', 'run-open'])
    expect(sqlOn<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE task_id = ?', next.task)[0]?.ended_at).not.toBeNull()
    // And the finding is the one the first result raised: one, not two, and
    // from the first moment.
    const check = (await statusOver(w))['field_check'] as { findings: Array<{ since: string }> }
    expect(check.findings).toHaveLength(1)
    expect(check.findings[0]!.since).toBe(resultMomentOf(w, w.wcSilent![0]!.run))
  })

  // D574: the finished run is a whole recorded session, subagents and all;
  // the scenario's name for it ("r4") is the client's run id in the store.
  reg.define(/^a store holding only the finished run "(?:r4)" with no gap and no finding$/, async (w: WorkflowContinuityWorld) => {
    await openFieldWorld(w, null)
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    replayRecordedSession(w, events)
    const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!
    w.wcSilent = [{ file: 'workflow-3-subagents-2-calls.ndjson', run: launch.run, task: launch.taskId!, agents: 3, version: '2.1.328' }]
    // Finished, whole: its result came, three subagents each in a lane, no gap.
    expect(sqlOn<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', launch.run)[0]?.ended_at).not.toBeNull()
    expect(sqlOn(w, 'SELECT 1 FROM session_registry WHERE workflow_run = ?', launch.run)).toHaveLength(3)
    expect(sqlOn(w, "SELECT 1 FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
    expect((await statusOver(w))['field_check']).toBeUndefined()
  })

  reg.define(/^the developer running the doctor sees one section on workflow runs, naming no run, and no other section about workflows$/, (w: WorkflowContinuityWorld) => {
    const out = w.wcDoctor!.stdout
    const section = workflowLines(out)
    expect(section, `the doctor prints not one section on workflow runs:\n${out}`).toHaveLength(1)
    // naming no run: not the run, not any run id
    expect(section[0]).not.toContain(w.wcSilent![0]!.run)
    expect(section[0]).toMatch(/: none open, none stopped unfinished, none with a gap, no finding of the check$/)
    // no other section about workflows: the doctor's sections are its rows,
    // each opened by its status and its name, and only the one on workflow
    // runs is named for workflows. Sections, not lines holding the word
    // (D717): the row on briefs names a stale brief addressed to every
    // default workflow subagent (D532), and that row is about briefs.
    const sections = out.split('\n').flatMap((l) => {
      const m = /^\[(ok|warn|err|fail|info)\]\s+([^:]+):/.exec(l)
      return m ? [m[2]!.trim()] : []
    })
    expect(sections.length, `the doctor printed no sections:\n${out}`).toBeGreaterThan(1)
    expect(sections.filter((name) => /workflow/i.test(name)), 'a section about workflows besides the one on workflow runs').toEqual(['Workflow runs'])
  })
}
