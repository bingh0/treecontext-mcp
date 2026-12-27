/**
 * journal-forks: a session the client starts as a fork of another, linked
 * by evidence (D860 to D899; src/forks.ts, src/persistence/fork-links.ts).
 * The scenarios not bound here are held in tests/journal/wip-register.ts,
 * each with why.
 *
 * Every Given and When is a session recorded from Claude Code 2.1.330
 * (tests/fixtures/claude-code-hooks/2.1.330) replayed event by event
 * through the commands install wires, each received at the moment the
 * steps name (hook-clock.mjs): no client event is written here. A prefix of
 * a recording is a session that has not got further.
 *
 * Replay modes (the feature's header):
 *  - per-session client: `replayPerSession` (standins.ts) runs each
 *    recorded session's hooks as children of a client stand-in of its own
 *    (`startSessionClient`), the hooks of one session sharing it. A
 *    /branch's original and branch share one (the client stays the same
 *    process at a /branch, D897's assumption); a /fork's copy, a background
 *    fork, a `claude agents` screen session and a later session each get
 *    their own. Which sessions share a process is the test's, never the
 *    recording's: no payload names a process;
 *  - client ended by the test: `SessionClient.end()` kills the stand-in
 *    (SIGKILL), a kill with nothing more sent;
 *  - old install: the block install writes with its entry for the source
 *    "fork" taken out (`withoutForkStart`), so the fork's start reaches no
 *    hook;
 *  - test-made: notes and searches the test makes through the tools as the
 *    named agent (the server's own resolution of the calling client's
 *    session, by its process); a chapter summary or a bookmark the test
 *    writes. Each step that makes one says so.
 *
 * An agent reading a run or a session reads it through the export tool
 * (`run`, `session`), served over the store, with the reader's clock (Date
 * only) set to the moment named; a reader of the store by plain SQL reads
 * the file with node:sqlite, read-only. "r1", "s2", "S1" are handles: the
 * client's run id, agent ids ("s<n>" the n-th subagent the recording
 * starts) and session ids stand behind them.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging, hookJson, type CaptureWorld } from '../capture-harness.js'
import { leaveCallRecord, recordedSession, replayPerSession, startSessionClient, registerThroughLibrary, type SessionClient, type ReplayedEvent } from '../standins.js'
import { liveProcess } from '../run-world.js'
import { mintTicket } from '../../../src/ticket.js'
import { type InstallWorld, openInstallWorld, tcCli, type CliRun } from '../install-harness.js'
import { TS_ROOT } from '../proc.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_NO_STOP, OUTCOME_WITH_SUMMARY, CLIENT_WORDS_MARK } from '../../../src/subagent-endings.js'
import { STATE_STOPPED_WITH_SESSION, STATE_STOPPED_BEFORE_FINISHING } from '../../../src/run-read.js'
import { FORK_LINK_PREFIX, forkLinkOf, type ForkLink } from '../../../src/persistence/fork-links.js'
import { forkStartLine } from '../../../src/forks.js'
import { selfLines, buildClearPacket } from '../../../src/checkpoints.js'
import { gitSelfOf } from '../../../src/hooks/git-self.js'
import { UNKNOWN_PREDECESSOR } from '../../../src/hooks/session-start.js'
import { unlistedByOfSessionStop } from '../../../src/subagent-endings.js'
import { sessionEndNoticer, sessionGoneNoticer } from '../../../src/session-ends.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { pidRungReadableOn } from '../../../src/session-beacon.js'

export interface ForksWorld extends CaptureWorld, InstallWorld {
  fk?: Fk
  fkDoctor?: CliRun
}

interface Fk {
  /** The recording replayed. */
  events: Array<Record<string, unknown>>
  /** The client version folder it was recorded under (2.1.330 unless a step opened a later one). */
  version?: string
  /** The scenario's sessions by their names, the client's ids. */
  sessions: Record<string, string>
  /** Each recorded session's client stand-in, by its id. */
  clients: Record<string, SessionClient>
  /** The workflow, by the client's ids. */
  run?: { run: string; task: string; names: Record<string, string> }
  /** Moments the steps fired at, by what they name. */
  at: Record<string, number>
  /** What each session's start hook handed its agent, by the session's name. */
  starts: Record<string, string>
  /** What the prompt hook printed beside the workflow's result. */
  beside?: string[]
  /** A Given whose recording the When picks (one wording, two recordings). */
  given?: string
  /** A read of the run made by the When at a moment it names. */
  readBefore?: Record<string, unknown>
  /** A search reply the test made as an agent. */
  search?: Record<string, unknown>
  /** Test-made notes, by what they are. */
  notes?: Record<string, string>
  /** A registry snapshot, for "nothing settled". */
  snapshot?: string
  /** The original's rows just before and just after one event alone. */
  around?: [before: string, after: string]
  /** The context a copy's first prompt after its link was handed. */
  promptCtx?: string
  /** The context each of a session's events was handed, by its line. */
  told?: Record<number, string>
}

const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
// The hook clock frozen at the moment given (D1713): the store holds that
// moment exactly, however long the hook took. Not for a hook that meets a
// locked store: it waits for a deadline it reads from Date.now, which a
// frozen clock never reaches (those use the running clock and MOMENT_SLACK_S).
const clockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at), TC_HOOK_CLOCK_FROZEN: '1' })

/** A moment of yesterday, local time, in unix seconds. */
const yesterdayLocal = (hour: number, minute = 0): number => {
  const d = new Date(Date.now() - 86_400_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0).getTime() / 1000
}

const sql = <T>(w: CaptureWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** The context a session start's hook handed the agent, from its output. */
const contextOf = (stdout: readonly string[]): string => {
  for (const o of stdout) {
    const ctx = (hookJson(o)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
    if (typeof ctx === 'string') return ctx
  }
  return ''
}

// ── The recordings ──────────────────────────────────────────────────

const V = '2.1.330'
const BRANCH = 'terminal-branch-with-subagents-running.ndjson'
const BRANCH_AFTER = 'terminal-branch-after-workflow-finished.ndjson'
/** The session that starts in the checkout afterwards: the startup event of
 *  another 2.1.330 recording of the same probe (line 1), a payload the
 *  client sent. */
const LATER = 'terminal-clear-with-subagents-running.ndjson'
const FORK = 'terminal-fork-with-workflow-running.ndjson'
const FORK_FLAG = 'terminal-fork-session-flag.ndjson'
const MOVED = 'terminal-exit-move-to-background.ndjson'
/** rec5d: a /branch with two subagents inside a call, then /exit in the
 *  branch seven seconds later (its two lines: the start, the end). */
const BRANCH_EXIT = 'terminal-branch-then-exit-with-subagents-running.ndjson'
/** rec5f: S1 -/branch-> S2 -/clear-> S3; the carried subagents' returned
 *  calls, their stops and the result under S3. */
const BRANCH_CLEAR = 'terminal-branch-then-clear-with-subagents-running.ndjson'
/** rec5e: a /fork with a 240 s workflow running; the copy, attached from a
 *  second terminal, takes one prompt (its Stop's list empty) and is
 *  stopped with claude stop (the reason "other") before the result. */
const COPY_TURN = 'terminal-fork-copy-takes-a-turn-then-stopped.ndjson'
/** A workflow subagent runs one worker through `treecontext run` (its
 *  session: lines 13 to 18). */
const WORKER = 'workflow-1-subagent-1-worker.ndjson'
/** The recorded /clear whose end and start a test-made /clear replays, the
 *  session ids of the test's put in (no recording holds a /clear in a fork). */
const CLEARED = 'terminal-clear-with-subagents-running.ndjson'
/** The recorded resume a test-made /resume replays (2.1.327; the 2.1.330
 *  recordings hold none), the original's session id put in. */
const RESUMED = { version: '2.1.327', file: 'terminal-clear-stop-restart.ndjson' }

/** The copies' transcripts as committed: reduced projections of the
 *  client's own files (tests/fixtures/claude-code-hooks/README.md, "Four
 *  more 2.1.330 recordings"), one row a line. */
function transcriptRowsOf(copy: string, ver: string = V): Array<Record<string, unknown>> {
  const file = join(TS_ROOT, 'tests', 'fixtures', 'claude-code-hooks', ver, 'transcripts', `${copy}.jsonl`)
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>)
}

/** Where the replay points a session's transcript path, the rows written
 *  there (the client's transcript as it stands when the next event fires). */
function placeTranscript(w: ForksWorld, startLine: number, rows: Array<Record<string, unknown>> | null): string {
  const fk = fkOf(w)
  const path = join(w.proj!, String(fk.events[startLine]!['transcript_path']).split('/').pop()!)
  if (rows === null) rmSync(path, { force: true })
  else writeFileSync(path, rows.map((r) => `${JSON.stringify(r)}\n`).join(''))
  return path
}

const fkOf = (w: ForksWorld): Fk => {
  expect(w.fk, 'no recording replayed yet').toBeDefined()
  return w.fk!
}

/** Claude Code firing the recorded lines `from` to `to` (inclusive, from
 *  0), each received a second after the one before, the first at `at`,
 *  each session's hooks under its own client stand-in. */
function fire(w: ForksWorld, from: number, to: number, at: number, o: { oldInstall?: boolean } = {}): ReplayedEvent[] {
  const fk = fkOf(w)
  const out: ReplayedEvent[] = []
  for (let i = from; i <= to; i++) out.push(...replayPerSession(w, fk.events, fk.clients, { lines: (l) => l === i, env: clockAt(at + (i - from)), ...(o.oldInstall ? { oldInstall: true } : {}) }))
  return out
}

/** The recording's one workflow and the agents it starts, named in order. */
function workflowOf(events: Array<Record<string, unknown>>, upTo: number): { run: string; task: string; names: Record<string, string> } {
  const launches = events.slice(0, upTo + 1).flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launches, 'not one workflow launch in the replayed part').toHaveLength(1)
  const started = events.slice(0, upTo + 1).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  return { run: launches[0]!.run, task: launches[0]!.taskId!, names: Object.fromEntries(started.map((id, i) => [`s${i + 1}`, id])) }
}

/** A recording opened in a fresh world: its events, and a client stand-in
 *  for each recorded session, the sessions `share` names sharing one. */
async function openRecording(w: ForksWorld, file: string, share: string[][] = [], ver: string = V): Promise<Fk> {
  await openCaptureWorld(w)
  const events = recordedSession(ver, file)
  const ids = [...new Set(events.map((e) => String(e['session_id'])))]
  const clients: Record<string, SessionClient> = {}
  for (const group of share) {
    const c = startSessionClient(w)
    for (const id of group) clients[id] = c
  }
  for (const id of ids) clients[id] ??= startSessionClient(w)
  w.fk = { events, sessions: {}, clients, at: {}, starts: {}, version: ver }
  return w.fk
}

/** The lines of a /branch in the recording: the original's end given the
 *  reason "resume" and the branch's start, the same prompt id. */
function branchLines(events: Array<Record<string, unknown>>): { end: number; start: number } {
  const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'resume')
  expect(end, 'the recording holds no end given the reason "resume"').toBeGreaterThan(0)
  expect(events[end + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'fork', prompt_id: events[end]!['prompt_id'] })
  return { end, start: end + 1 }
}

/** The line the workflow's result arrives at. */
function resultLine(fk: Fk): number {
  const i = fk.events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === fk.run!.task)
  expect(i, 'the recording holds the workflow\'s result').toBeGreaterThan(0)
  return i
}

/** terminal-branch-with-subagents-running up to the line before the
 *  original's end (line 19): a workflow of 3, "s1" stopped (18), "s2" and
 *  "s3" each inside a call (their PreToolUse at 16, 17 and nothing more),
 *  the run open; the original and the branch under one client stand-in. */
async function branchUpToEnd(w: ForksWorld, file = BRANCH): Promise<Fk> {
  const pre = recordedSession(V, file)
  const { end, start } = branchLines(pre)
  // Every session of the recording under the one client process (the
  // recordings' sidecars: the original, its branch and a /clear's session
  // descend from one client).
  const fk = await openRecording(w, file, [[...new Set(pre.map((e) => String(e['session_id'])))]])
  fire(w, 0, end - 1, yesterdayLocal(10))
  await drainStaging(w)
  fk.run = workflowOf(fk.events, end - 1)
  fk.sessions = { S1: String(fk.events[end]!['session_id']), S2: String(fk.events[start]!['session_id']) }
  expect(fk.sessions['S1']).not.toBe(fk.sessions['S2'])
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  return fk
}

/** The /branch: the original's end at 11:00 yesterday and the branch's
 *  start a second later; the start's context kept. */
async function branchFires(w: ForksWorld, o: { oldInstall?: boolean; started?: string } = {}): Promise<void> {
  const fk = fkOf(w)
  const { end, start } = branchLines(fk.events)
  const at = yesterdayLocal(11)
  // The branch's own transcript, as the client wrote it, where the replay
  // points the start's transcript path: committed for the branch of
  // terminal-branch-with-subagents-running only; the other branch's start
  // finds no file (the link is the prompt id's either way).
  const branchTranscript = join(TS_ROOT, 'tests', 'fixtures', 'claude-code-hooks', V, 'transcripts', `${String(fk.events[start]!['session_id'])}.jsonl`)
  if (existsSync(branchTranscript)) placeTranscript(w, start, transcriptRowsOf(String(fk.events[start]!['session_id'])))
  fire(w, end, end, at, o)
  fk.starts[o.started ?? 'S2'] = contextOf(fire(w, start, start, at + 1, o).flatMap((r) => r.stdout))
  await drainStaging(w)
  fk.at['branch'] = at
  fk.at['start'] = at + 1
}

/** The recorded lines after the branch's start up to `to` (inclusive),
 *  received a second apart from 11:00:02 yesterday on; the result's line,
 *  where reached, its hook's output kept. */
async function afterBranchFires(w: ForksWorld, to: number, o: { oldInstall?: boolean } = {}): Promise<void> {
  const fk = fkOf(w)
  const { start } = branchLines(fk.events)
  const from = Math.max(start + 1, (fk.at['next'] ?? start + 1))
  const at = yesterdayLocal(11) + 2 + (from - (start + 1))
  // A recording that ends before the workflow's result (rec5d) has none.
  const result = fk.run !== undefined ? fk.events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === fk.run!.task) : -1
  for (let i = from; i <= to; i++) {
    const r = fire(w, i, i, at + (i - from), o)
    if (i === result) { fk.beside = r.flatMap((x) => x.stdout); fk.at['result'] = at + (i - from) }
  }
  fk.at['next'] = to + 1
  await drainStaging(w)
}

/** An agent reading a run through the tools at the moment named. */
async function readRunAt(w: CaptureWorld, run: string, at: number): Promise<Record<string, unknown>> {
  const client = await mcpOver(w)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(at * 1000))
    return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  } finally { vi.useRealTimers() }
}

/** An agent reading a session through the tools. */
async function readSession(w: CaptureWorld, session: string): Promise<Record<string, unknown>> {
  const client = await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session } }))
  const read = reply['session_read'] as Record<string, unknown> | undefined
  expect(read, `the read of the session holds no session_read: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
  return read!
}

interface RunHead { facts: Record<string, unknown>; named: Array<{ agent_id: string; outcome: string }>; counts: Record<string, number> }
const headOf = (read: Record<string, unknown>): RunHead => {
  const head = read['run_read'] as RunHead | undefined
  expect(head, `the read of the run holds no run_read: ${JSON.stringify(read).slice(0, 400)}`).toBeDefined()
  return head!
}
interface LaneOfRead { agent_id: string; outcome: string; settledAt: number | null; settledBy: string | null }
const lanesOf = (read: Record<string, unknown>): LaneOfRead[] => (read['lanes'] as LaneOfRead[] | undefined) ?? []

/** A subagent's rows as the store holds them, oldest first: each a tool
 *  call ("Tool: <name>") or its summary row, with its session and moment. */
function laneRowsOf(w: CaptureWorld, agent: string): Array<{ what: string; session: string; at: number }> {
  return sql<{ content: string; kind: string | null; session_key: string; created_at: number }>(w,
    "SELECT content, json_extract(metadata_json, '$.kind') AS kind, session_key, created_at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", agent)
    .map((r) => ({ what: r.kind === 'subagent-summary' ? 'summary' : String(r.content).split('\n')[0]!, session: r.session_key, at: r.created_at }))
}

/** What the recording has a subagent send that the store keeps as a row of
 *  its lane, in the order sent: each call's PostToolUse and its stop. */
function recordedLaneOf(events: Array<Record<string, unknown>>, agent: string): Array<{ what: string; session: string }> {
  return events.flatMap((e) => {
    if (e['agent_id'] !== agent) return []
    if (e['hook_event_name'] === 'PostToolUse') return [{ what: `Tool: ${String(e['tool_name'])}`, session: String(e['session_id']) }]
    if (e['hook_event_name'] === 'SubagentStop') return [{ what: 'summary', session: String(e['session_id']) }]
    return []
  })
}

/** The one registration of a subagent. */
function oneLaneOf(w: CaptureWorld, agent: string): { session_id: string; started_at: number } {
  const regs = sql<{ session_id: string; started_at: number }>(w, 'SELECT session_id, started_at FROM session_registry WHERE agent_id = ?', agent)
  expect(regs, `${agent} has exactly one lane`).toHaveLength(1)
  return regs[0]!
}

/** A session's fork link as the store holds it, read by plain SQL. */
function forkRowOf(w: CaptureWorld, session: string): Record<string, unknown> | null {
  const [r] = sql<{ origin: string | null; kind: string; sign: string; at: number; start: string; followed: number | null; process: string | null; promptId: string | null }>(w,
    "SELECT json_extract(value, '$.origin') AS origin, json_extract(value, '$.kind') AS kind, json_extract(value, '$.sign') AS sign, json_extract(value, '$.at') AS at, json_extract(value, '$.start') AS start, json_extract(value, '$.followed') AS followed, json_extract(value, '$.process') AS process, json_extract(value, '$.promptId') AS promptId FROM store_config WHERE key = ?",
    FORK_LINK_PREFIX + session)
  return r ?? null
}

/** The moment the store holds for a session's end event (its hook's
 *  receipt), held to the clock the step set. */
function endMomentOf(w: CaptureWorld, session: string, clock: number): number {
  const [e] = sql<{ received_at: number }>(w, "SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ? ORDER BY received_at DESC LIMIT 1", session)
  expect(e, `the store holds no end event of ${session}`).toBeDefined()
  expect(e!.received_at).toBe(clock)
  return e!.received_at
}

/** What decides whether a session's end was acted on (actOnSessionEnd):
 *  its registration's moments and end, and its held events' receipts. */
function endEvidenceOf(w: CaptureWorld, session: string, heldEnd: number | undefined): string {
  const reg = sql(w, "SELECT started_at, resumed_at, ended, noticed_at, noticed_by, pid, host FROM session_registry WHERE session_id = ? AND agent_id = ''", session)
  const held = sql(w, 'SELECT kind, received_at FROM held_events WHERE session_id = ? ORDER BY received_at', session)
  return `registration of ${session}: ${JSON.stringify(reg)}; its held events: ${JSON.stringify(held)}; the end moment the step held: ${String(heldEnd)}`
}

/** A session's fork link as the store holds it, whole. */
const linkOf = (w: CaptureWorld, session: string): ForkLink => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return forkLinkOf(db as never, session)! } finally { db.close() }
}

/** The moment a run's open row was written, as the result line says it. */
const headOpenedAt = (w: CaptureWorld, run: string): string => {
  const [r] = sql<{ created_at: number }>(w, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?", run)
  return new Date(r!.created_at * 1000).toISOString()
}

/** The lines of the checkout's own thread a session's start would be shown
 *  now (checkpoints.ts selfLines over the world's project). */
const threadLinesOf = (w: CaptureWorld): string[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const lines = selfLines(db as never, gitSelfOf(w.proj!), Date.now() / 1000)
    expect(lines.length, 'the checkout has a thread to show').toBeGreaterThan(0)
    return lines
  } finally { db.close() }
}

/** The /clear packet of a chain as buildClearPacket composes it with no
 *  line put in place of its own, read now. */
const plainClearPacketOf = (w: CaptureWorld, chain: string[]): string => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return buildClearPacket(db as never, chain, Date.now() / 1000, '1970-01-01').text } finally { db.close() }
}

/** The /clear packet's line of a run still open (packet-runs.ts runLine). */
const openRunLine = (text: string, run: string): string | undefined => text.split('\n').find((l) => l.startsWith(`Workflow run "${run}"`))


/** The recorded startup of a later session in the checkout (LATER's line
 *  1), under a client stand-in of its own that stays alive; its context and
 *  the moment its start was received. */
async function laterSessionStarts(w: ForksWorld, name: string, at: number): Promise<void> {
  const fk = fkOf(w)
  const later = recordedSession(V, LATER)
  const startup = later[0]!
  expect([startup['hook_event_name'], startup['source']]).toEqual(['SessionStart', 'startup'])
  const id = String(startup['session_id'])
  fk.clients[id] = startSessionClient(w)
  fk.starts[name] = contextOf(replayPerSession(w, later, fk.clients, { lines: (l) => l === 0, env: clockAt(at) }).flatMap((r) => r.stdout))
  await drainStaging(w)
  fk.sessions[name] = id
  fk.at['later'] = at
}

/** The rows a later start could settle of a session: its registrations and its launches, whole. */
const snapshotOf = (w: CaptureWorld, session: string): string => JSON.stringify([
  sql(w, 'SELECT * FROM session_registry WHERE session_id = ? ORDER BY agent_id', session),
  sql(w, 'SELECT * FROM workflow_launches WHERE session_id = ? ORDER BY task_id', session),
])

/** An agent's call through the tools, made by the test as the agent of the
 *  session whose client `c` is: on Linux and macOS the server resolves the
 *  calling session by its client's process (the beacon, server.ts
 *  resolveCcSessionId), as a server the client started does; on Windows, by
 *  the call's own record (callAt; D1810, D1812). */
async function toolsOf(w: ForksWorld, c: SessionClient): Promise<Awaited<ReturnType<typeof mcpOver>>> {
  return mcpOver(w, { claudePid: c.pid, claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
}

/** A tool call made at the moment `at` (the agent's clock, Date only: the
 *  hooks ran at the moments the steps named, yesterday, and the server
 *  reads its client's session by a beacon those hooks stamped then), by the
 *  agent of the session `who`: with the record its client's PreToolUse hook
 *  leaves before every treecontext call, and the id its request then
 *  carries, as each recorded call has both (live-caller, r-search-2 to 4);
 *  the hook is stood in for by leaveCallRecord (standins.ts). */
async function callAt(w: ForksWorld, who: string, client: Awaited<ReturnType<typeof mcpOver>>, at: number, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const sessionId = fkOf(w).sessions[who]
  expect(sessionId, `no session ${who}`).toBeDefined()
  const callId = leaveCallRecord(w.dbPath!, { session: sessionId!, tool: name, at })
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(at * 1000))
    return parseTool(await client.callTool({ name, arguments: args, _meta: { 'claudecode/toolUseId': callId } }))
  } finally { vi.useRealTimers() }
}

/** The newest moment the steps fired a hook at. */
const lastFired = (fk: Fk): number => Math.max(...Object.values(fk.at), yesterdayLocal(10))

/** The deferred Given, held to the recording the When picked: three
 *  subagents, the first stopped, the other two each with one PreToolUse
 *  and nothing more, the run open, launched by S1's main agent. */
function threeTwoInCall(w: ForksWorld): void {
  const fk = fkOf(w)
  expect(Object.keys(fk.run!.names)).toHaveLength(3)
  const upTo = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
  for (const n of ['s2', 's3']) {
    const sent = fk.events.slice(0, upTo).filter((e) => e['agent_id'] === fk.run!.names[n]).map((e) => String(e['hook_event_name']))
    expect(sent, `${n} is inside a call that has not returned`).toEqual(['SubagentStart', 'PreToolUse'])
  }
  expect(fk.events.slice(0, upTo).some((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === fk.run!.names['s1']), 's1 finished').toBe(true)
  expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'] }])
}

/** The deferred Given "carried into S2 by a /branch, s2 and s3 not yet
 *  ended", on the recording the When picked: up to the original's end, the
 *  /branch, and, where the branch sends a Stop before anything else, up to
 *  that Stop (its list naming the workflow running). */
async function carriedIntoBranch(w: ForksWorld, file: string): Promise<Fk> {
  expect(w.fk?.given).toBe('carried into S2, two not yet ended')
  const fk = await branchUpToEnd(w, file)
  await branchFires(w)
  const { start } = branchLines(fk.events)
  const firstStop = fk.events.findIndex((e, i) => i > start && e['hook_event_name'] === 'Stop' && e['session_id'] === fk.sessions['S2'])
  if (firstStop > 0) {
    expect(fk.events[firstStop]!['background_tasks']).toEqual([expect.objectContaining({ id: fk.run!.task, status: 'running' })])
    await afterBranchFires(w, firstStop)
  }
  for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run!.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
  expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'branch' })
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  return fk
}

export const forksDefiner = (reg: Registry<ForksWorld>): void => {
  fx9Definer(reg)
  copiesDefiner(reg)
  otherForksDefiner(reg)
  workerDefiner(reg)
  // ── a /branch (D885, D886, D864) ────────────────────────────────────

  // One wording for two recordings (a /branch's and a move to the
  // background's): the When names which, and replays the Given's lines
  // first, holding them to the Given before its own.
  reg.define(/^a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, (?:launched by the main agent of|in) the session "S1"$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'three, one finished, two inside a call' }
  })

  reg.define(/^the developer types \/branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork" and the same prompt id, and "s2" and "s3" return from their calls and stop under the session "S2" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('three, one finished, two inside a call')
    const fk = await branchUpToEnd(w)
    threeTwoInCall(w)
    await branchFires(w)
    await afterBranchFires(w, resultLine(fk))
    for (const n of ['s2', 's3']) {
      const stop = fk.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === fk.run!.names[n])
      expect(fk.events[stop]!['session_id'], `${n} stops under S2`).toBe(fk.sessions['S2'])
    }
    expect(fk.events[resultLine(fk)]!['session_id']).toBe(fk.sessions['S2'])
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch, known by the prompt id its start shares with the end of "S1" given the reason "resume", and by the same client process where that can be told$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link, 'no fork link recorded for S2').not.toBeNull()
    const { start } = branchLines(fk.events)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'branch', start: 'seen' })
    // The prompt id its start shares with S1's "resume" end is on the link:
    // the sign itself, or, where the client's provenance row (the branch's
    // own transcript, committed) named the branch first, its corroboration (F7).
    const p = String(fk.events[start]!['prompt_id'])
    expect(String(link!['sign'])).toMatch(new RegExp(`the prompt id ${p} its start shares with (the end of session ${fk.sessions['S1']!}|that session's end) given the reason "resume"`))
    expect(link!['promptId'] ?? p).toBe(p)
    // The original and the branch ran under one client stand-in, whose
    // process both starts recorded: it can be told, and it is the same. On
    // Windows no client process is recorded (D528; CHANGELOG), so it cannot
    // be told there: the scenario's "where that can be told".
    if (process.platform === 'win32') {
      expect(link!['process']).toBe('not told')
      expect(String(link!['sign'])).toContain('whether it is the same client process cannot be told')
    } else {
      expect(link!['process']).toBe('same')
      expect(String(link!['sign'])).toContain('in the same client process')
    }
    // Its own kind of edge: no /clear link names it.
    expect(sql(w, 'SELECT key FROM store_config WHERE key = ?', `session_chain:${fk.sessions['S2']!}`)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds each of "s2" and "s3" with exactly one lane, the one registered in the session "S1", holding its returned call and its stop from the session "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      // D904: "the one registered in the session S1" is one row, registered
      // there before the /branch and moved by the link: the branch's id is
      // on it now, its start the moment S1's SubagentStart registered it,
      // and the link's moved set names it as moved from S1.
      const lane = oneLaneOf(w, id)
      expect(lane.session_id, `${n} moved to S2`).toBe(fk.sessions['S2'])
      expect((linkOf(w, fk.sessions['S2']!).moved?.lanes ?? []).filter((l) => l.agent === id), `${n} moved from S1`).toEqual([{ agent: id, from: fk.sessions['S1'] }])
      const reg = sql<{ started_at: number }>(w, 'SELECT started_at FROM session_registry WHERE agent_id = ?', id)
      expect(reg[0]!.started_at, `${n} registered before the branch`).toBeLessThan(fk.at['branch']!)
      const rows = laneRowsOf(w, id)
      expect(rows.map((r) => ({ what: r.what, session: r.session }))).toEqual(recordedLaneOf(fk.events, id))
      expect(rows.map((r) => r.what)).toEqual(['Tool: Bash', 'summary'])
      for (const r of rows) expect(r.session, `${n}'s ${r.what}`).toBe(fk.sessions['S2'])
    }
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, launched in the session "S1" and carried into the session "S2" by a branch, with (3) subagents "ended with a summary"$/, async (w: ForksWorld, n: unknown) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['result']! + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe('closed')
    expect(head.facts['launched_in']).toBe(fk.sessions['S1'])
    expect(head.facts['carried_into']).toEqual({ session: fk.sessions['S2'], by: 'a branch' })
    expect(head.counts['ended_with_a_summary']).toBe(Number(n))
    expect(lanesOf(read).filter((l) => l.outcome === OUTCOME_WITH_SUMMARY).map((l) => l.agent_id).sort()).toEqual(Object.values(fk.run!.names).sort())
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1" and no second run for that workflow$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    expect(sql(w, 'SELECT run, task_id FROM workflow_launches')).toEqual([{ run: fk.run!.run, task_id: fk.run!.task }])
    expect(sql(w, "SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")).toEqual([{ run: fk.run!.run }])
    expect(sql(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([{ n: 1 }])
    expect(sql(w, 'SELECT DISTINCT workflow_run FROM session_registry WHERE workflow_run IS NOT NULL')).toEqual([{ workflow_run: fk.run!.run }])
  })

  reg.define(/^the line the journal puts beside the workflow's result is emitted in the session "S2", with the counts of the run "r1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const line = contextOf(fk.beside ?? [])
    expect(line.startsWith(`treecontext: workflow run "${fk.run!.run}" `), `the result's hook printed: ${JSON.stringify(fk.beside)}`).toBe(true)
    expect(fk.events[resultLine(fk)]!['session_id']).toBe(fk.sessions['S2'])
    // the counts of the one run: its 3 subagents, each ended with a summary
    expect(line).toMatch(/\b3 subagents\b/)
    expect(line).toMatch(/\b3 ended with a summary\b/)
    // A run carried by a /branch is said to have come through the /branch
    // (workflow-result-line.ts), the line naming where it was opened.
    expect(line).toContain(`, opened at ${String(headOpenedAt(w, fk.run!.run))} before this session's /branch`)
  })

  // ── the original after a /branch (D886) ──────────────────────────────

  reg.define(/^a workflow whose run "r1" has "s2" and "s3" "not yet ended" in the session "S1"$/, async (w: ForksWorld) => {
    const fk = await branchUpToEnd(w)
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run!.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
  })

  reg.define(/^the developer types \/branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork", and later the session "S2" ends by an exit after the workflow's result arrived$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    await branchFires(w)
    const last = fk.events.length - 1
    expect([fk.events[last]!['hook_event_name'], fk.events[last]!['reason'], fk.events[last]!['session_id']]).toEqual(['SessionEnd', 'prompt_input_exit', fk.sessions['S2']])
    expect(resultLine(fk)).toBeLessThan(last)
    await afterBranchFires(w, last)
    fk.at['exit'] = yesterdayLocal(11) + 2 + (last - (branchLines(fk.events).start + 1))
  })

  reg.define(/^an agent that reads the session "S1" sees it ended at the \/branch, with the reason "resume", and branched to the session "S2"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S1']!)
    expect(read['state']).toBe('ended')
    const [held] = sql<{ received_at: number }>(w, "SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ?", fk.sessions['S1']!)
    expect(held!.received_at).toBe(fk.at['branch']!)
    expect(read['ended_at']).toBe(new Date(held!.received_at * 1000).toISOString())
    expect(read['reason']).toEqual({ text: 'resume', mark: CLIENT_WORDS_MARK })
    expect(read['branched_to']).toBe(fk.sessions['S2'])
    expect(read['state']).not.toBe('gone')
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, not "stopped with its session"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['exit']! + 600))
    expect(head.facts['state']).toBe('closed')
    expect(head.facts['state']).not.toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['noticed_by']).toBeUndefined()
    expect(sql(w, 'SELECT unlisted_at FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ unlisted_at: null }])
  })

  // The client ended by the test after the branch's exit (its last line),
  // then the startup of a later session in the checkout under a client of
  // its own.
  reg.define(/^after the client's process has exited, a session started later in that checkout finds nothing of the session "S1" or of the run "r1" to settle, and a reader of the store by plain SQL finds no moment recorded at which "S1" was noticed gone$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const c = fk.clients[fk.sessions['S1']!]!
    expect(fk.clients[fk.sessions['S2']!]).toBe(c)
    const before = snapshotOf(w, fk.sessions['S1']!)
    const runBefore = JSON.stringify(sql(w, 'SELECT * FROM workflow_launches WHERE run = ?', fk.run!.run))
    await c.end()
    expect(c.alive()).toBe(false)
    await laterSessionStarts(w, 'S3', yesterdayLocal(12))
    expect(snapshotOf(w, fk.sessions['S1']!)).toBe(before)
    expect(JSON.stringify(sql(w, 'SELECT * FROM workflow_launches WHERE run = ?', fk.run!.run))).toBe(runBefore)
    const [self] = sql<{ ended: string; noticed_at: number; noticed_by: string }>(w, "SELECT ended, noticed_at, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S1']!)
    expect(self!.ended).toBe('session-end')
    expect(self!.noticed_by).toMatch(/reason "resume"$/)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE ended = 'gone'")).toEqual([])
  })

  // ── a /branch does not settle, strand or dismiss (D864) ──────────────

  reg.define(/^the developer types \/branch, starting the session "S2", and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('three, one finished, two inside a call')
    const fk = await branchUpToEnd(w)
    threeTwoInCall(w)
    await branchFires(w)
    // The branch's first lines (its prompt, its Stop listing the workflow,
    // an untyped stop), before either subagent's returned call.
    const firstReturn = fk.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && Object.values(fk.run!.names).includes(String(e['agent_id'])) && e['session_id'] === fk.sessions['S2'])
    await afterBranchFires(w, firstReturn - 1)
    fk.readBefore = await readRunAt(w, fk.run!.run, yesterdayLocal(11) + 2 + (firstReturn - 1 - (branchLines(fk.events).start + 1)) + 1)
    await afterBranchFires(w, resultLine(fk))
  })

  reg.define(/^an agent in the session "S2" that reads the run "r1" before either subagent stops sees "s2" and "s3" each "not yet ended", and none "ended without a stop event"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(fk.readBefore!)
    for (const n of ['s2', 's3']) expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
    expect(head.named.filter((x) => x.outcome === OUTCOME_NO_STOP)).toEqual([])
    expect(head.facts['state']).toBe('open')
    expect(lanesOf(fk.readBefore!).filter((l) => l.outcome === OUTCOME_NO_STOP)).toEqual([])
  })

  reg.define(/^an agent that reads the run "r1" after the result sees no subagent of it "not yet ended"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['result']! + 600)
    expect(lanesOf(read)).toHaveLength(3)
    expect(lanesOf(read).filter((l) => l.outcome === OUTCOME_LIVE)).toEqual([])
    expect(headOf(read).named.filter((x) => x.outcome === OUTCOME_LIVE)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds the run "r1" closed at the moment the result arrived in the session "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const at = fk.at['result']!
    const [launch] = sql<{ session_id: string; ended_at: number | null }>(w, 'SELECT session_id, ended_at FROM workflow_launches WHERE run = ?', fk.run!.run)
    expect(launch!.ended_at!).toBe(at)
    const close = sql<{ session: string; created_at: number }>(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS session, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", fk.run!.run)
    expect(close).toEqual([{ session: fk.sessions['S2'], created_at: launch!.ended_at }])
  })

  // ── a /branch after the workflow finished (D886) ─────────────────────

  // terminal-branch-after-workflow-finished: the workflow's result at line
  // 29, the main turn's Stop at 31; the original's end at 32.
  reg.define(/^a workflow whose run "r1" of (3) subagents finished in the session "S1", its result arrived there$/, async (w: ForksWorld, n: unknown) => {
    const pre = recordedSession(V, BRANCH_AFTER)
    const { end, start } = branchLines(pre)
    const fk = await openRecording(w, BRANCH_AFTER, [[String(pre[end]!['session_id']), String(pre[start]!['session_id'])]])
    fk.run = workflowOf(fk.events, end - 1)
    fk.sessions = { S1: String(fk.events[end]!['session_id']), S2: String(fk.events[start]!['session_id']) }
    const result = resultLine(fk)
    const at = yesterdayLocal(10)
    fire(w, 0, result - 1, at)
    fk.beside = fire(w, result, result, at + result).flatMap((r) => r.stdout)
    fk.at['result'] = at + result
    fire(w, result + 1, end - 1, at + result + 1)
    await drainStaging(w)
    expect(Object.keys(fk.run.names)).toHaveLength(Number(n))
    const [launch] = sql<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', fk.run.run)
    expect(launch?.ended_at, 'its result closed it').not.toBeNull()
  })

  reg.define(/^the developer types \/branch, starting the session "S2" with the source "fork", and types three prompts in the session "S2", each turn's list of background tasks empty$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    await branchFires(w)
    const { start } = branchLines(fk.events)
    const after = fk.events.slice(start + 1)
    expect(after.filter((e) => e['hook_event_name'] === 'UserPromptSubmit')).toHaveLength(3)
    for (const e of after.filter((x) => x['hook_event_name'] === 'Stop')) expect(e['background_tasks']).toEqual([])
    const last = fk.events.length - 1
    await afterBranchFires(w, last - 1)
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'branch', start: 'seen' })
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", and not carried into the session "S2"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['result']! + 3600))
    expect(head.facts['state']).toBe('closed')
    const closedAt = Date.parse(String(head.facts['closed_at'])) / 1000
    expect(closedAt).toBe(fk.at['result']!)
    // D904: a run no link moved reads as before forks: neither fact.
    expect(head.facts['launched_in']).toBeUndefined()
    expect(head.facts['carried_into']).toBeUndefined()
    expect(head.facts['session']).toBeUndefined()
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'] }])
    const close = sql<{ session: string }>(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS session FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")
    expect(close).toEqual([{ session: fk.sessions['S1'] }])
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries no line about a run still open$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const ctx = fk.starts['S2'] ?? ''
    expect(ctx, 'the branch\'s start emitted no context').toContain(`forked from session ${fk.sessions['S1']!} as a branch`)
    // Exactly the one line of a branch with nothing open to carry: the
    // composer's own (forks.ts forkStartLine), no run line after it.
    expect(ctx.split('\n')).toEqual([forkStartLine(linkOf(w, fk.sessions['S2']!))])
    expect(openRunLine(ctx, fk.run!.run)).toBeUndefined()
  })

  // ── a branch killed with the carried run open (D886) ────────────────

  // terminal-branch-with-subagents-running cut after line 23 (the branch's
  // first Stop, the run still open), as the kill rows of
  // session-killed-with-workflow-running are cut.
  // One wording for two recordings: the When names which (the kill: rec
  // terminal-branch-with-subagents-running cut after the branch's first
  // Stop; the exit: rec5d up to the branch's start), and replays the
  // Given's lines first, holding them to the Given before its own.
  reg.define(/^a workflow whose run "r1" was carried into the session "S2" by a \/branch from the session "S1", with "s2" and "s3" "not yet ended"$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'carried into S2, two not yet ended' }
  })

  // The client ended by the test (SIGKILL: no end for S2 is sent), then the
  // startup of a later session under a client of its own.
  reg.define(/^the client's process is killed, sending no end for the session "S2", and the session "S3" starts in that checkout on the same machine$/, async (w: ForksWorld) => {
    const fk = await carriedIntoBranch(w, BRANCH)
    const c = fk.clients[fk.sessions['S2']!]!
    await c.end()
    expect(c.alive()).toBe(false)
    await laterSessionStarts(w, 'S3', yesterdayLocal(12))
    fk.at['noticed'] = sql<{ started_at: number }>(w, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S3']!)[0]!.started_at
  })

  reg.define(/^an agent that reads the session "S2" sees it gone, noticed by the start of the session "S3"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S2']!)
    expect(read['state']).toBe('gone')
    expect(read['noticed_at']).toBe(new Date(fk.at['noticed']! * 1000).toISOString())
    expect(read['noticed_by']).toBe(`the start of session ${fk.sessions['S3']!}, which found its process gone`)
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session", the session "S2", and "s2" and "s3" each "ended without a stop event"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['noticed']! + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['session']).toBe(fk.sessions['S2'])
    expect(head.facts['carried_into']).toEqual({ session: fk.sessions['S2'], by: 'a branch' })
    expect(head.facts['noticed_by']).toBe(`the start of session ${fk.sessions['S3']!}, which found its process gone`)
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_NO_STOP)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBe(fk.at['noticed'])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds no moment recorded at which "S1" was noticed gone, and the run "r1" stopped once$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const [s1] = sql<{ ended: string; noticed_by: string }>(w, "SELECT ended, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S1']!)
    expect(s1!.ended).toBe('session-end')
    expect(s1!.noticed_by).toMatch(/reason "resume"$/)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = '' AND ended = 'gone'")).toEqual([{ session_id: fk.sessions['S2'] }])
    const launches = sql<{ unlisted_at: number | null; unlisted_by: string | null }>(w, 'SELECT unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?', fk.run!.run)
    expect(launches).toHaveLength(1)
    expect(launches[0]!.unlisted_at).toBe(fk.at['noticed'])
    // Stopped once, by the gone notice: the whole trace is that one stop.
    expect(launches[0]!.unlisted_by).toBe(unlistedByOfSessionStop(sessionGoneNoticer(fk.sessions['S3']!)))
  })

  // ── a branch's exit while the carried run runs (D863, rec5d) ────────

  // rec5d: the branch's own two lines, its start and, seven seconds later,
  // its end given the reason "prompt_input_exit"; nothing after it.
  reg.define(/^the developer exits the session "S2", the client's session end event giving the reason "prompt_input_exit" and stopping the workflow with the session$/, async (w: ForksWorld) => {
    const fk = await carriedIntoBranch(w, BRANCH_EXIT)
    const last = fk.events.length - 1
    expect([fk.events[last]!['hook_event_name'], fk.events[last]!['reason'], fk.events[last]!['session_id']]).toEqual(['SessionEnd', 'prompt_input_exit', fk.sessions['S2']])
    expect(last, 'the exit is the branch\'s next line after its start').toBe(branchLines(fk.events).start + 1)
    // nothing of the run's ending was sent before the exit
    expect(fk.events.some((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === fk.run!.task)).toBe(false)
    await afterBranchFires(w, last)
    fk.at['exit'] = endMomentOf(w, fk.sessions['S2']!, yesterdayLocal(11) + 2)
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session", the session "S2", and not as finished$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['exit']! + 600))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['state']).not.toBe('closed')
    expect(head.facts['session']).toBe(fk.sessions['S2'])
    expect(head.facts['carried_into']).toEqual({ session: fk.sessions['S2'], by: 'a branch' })
    expect(head.facts['launched_in']).toBe(fk.sessions['S1'])
    expect(head.facts['noticed_by']).toBe(sessionEndNoticer('prompt_input_exit'))
  })

  reg.define(/^an agent that reads the run "r1" sees "s2" and "s3" each "ended without a stop event", settled at the moment the session "S2" ended$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['exit']! + 600)
    for (const n of ['s2', 's3']) {
      expect(headOf(read).named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_NO_STOP)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBe(fk.at['exit'])
    }
  })

  // ── a /clear in a branch (D891, rec5f) ──────────────────────────────

  // rec5f up to the branch's start (the original, the branch and the
  // /clear's session under one client); the chapter summary is TEST-MADE,
  // written through the tools by S1's agent before the /branch.
  reg.define(/^a session "S1" with a chapter summary in the journal, whose workflow's run "r1" has "s2" and "s3" "not yet ended", and the session "S2" branched from it with \/branch$/, async (w: ForksWorld) => {
    const fk = await branchUpToEnd(w, BRANCH_CLEAR)
    const tools = await toolsOf(w, fk.clients[fk.sessions['S1']!]!)
    fk.notes = { chapter: 'Chapter: the branch probe runs the three-subagent workflow; next, clear in the branch and read its result.' }
    const r = await callAt(w, 'S1', tools, yesterdayLocal(10) + branchLines(fk.events).end - 1, 'treecontext_insert', { content: fk.notes['chapter'], metadata: { next_session: true } })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    expect(sql(w, 'SELECT session_key FROM nodes WHERE content = ?', fk.notes['chapter']!)).toEqual([{ session_key: fk.sessions['S1'] }])
    await branchFires(w)
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run!.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'branch' })
  })

  reg.define(/^the developer types \/clear in the session "S2", starting the session "S3", and "s2" and "s3" stop under the session "S3" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const { start } = branchLines(fk.events)
    const clearEnd = start + 1
    expect([fk.events[clearEnd]!['hook_event_name'], fk.events[clearEnd]!['reason'], fk.events[clearEnd]!['session_id']]).toEqual(['SessionEnd', 'clear', fk.sessions['S2']])
    const clearStart = clearEnd + 1
    expect(fk.events[clearStart]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    fk.sessions['S3'] = String(fk.events[clearStart]!['session_id'])
    await afterBranchFires(w, clearEnd)
    const at = yesterdayLocal(11) + 2 + (clearStart - (start + 1))
    fk.starts['S3'] = contextOf(fire(w, clearStart, clearStart, at).flatMap((r) => r.stdout))
    fk.at['clear'] = at
    fk.at['next'] = clearStart + 1
    await drainStaging(w)
    fk.snapshot = JSON.stringify(sql(w, 'SELECT agent_id, stopped_at, ended, noticed_at FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', fk.run!.run))
    const result = resultLine(fk)
    for (const n of ['s2', 's3']) {
      const stop = fk.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === fk.run!.names[n])
      expect(fk.events[stop]!['session_id'], `${n} stops under S3`).toBe(fk.sessions['S3'])
    }
    expect(fk.events[result]!['session_id']).toBe(fk.sessions['S3'])
    await afterBranchFires(w, result)
  })

  reg.define(/^the packet handed to the session "S3"'s agent carries the chapter summary of the session "S1" and names the run "r1" as still going, with 2 "not yet ended"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const ctx = fk.starts['S3'] ?? ''
    expect(ctx).toContain(fk.notes!['chapter'])
    const line = openRunLine(ctx, fk.run!.run)
    expect(line, `the packet names no run "${fk.run!.run}":\n${ctx}`).toBeDefined()
    expect(line).toContain(', still open: 3 subagents, 1 ended, 2 not yet ended')
  })

  reg.define(/^a reader of the store by plain SQL finds each of "s2" and "s3" with exactly one lane, none settled at the \/clear$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const atClear = JSON.parse(fk.snapshot!) as Array<{ agent_id: string; stopped_at: number | null; ended: string | null }>
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      oneLaneOf(w, id)
      // at the /clear: still live; later: stopped by its own stop under S3
      expect(atClear.find((r) => r.agent_id === id), n).toMatchObject({ stopped_at: null, ended: null })
      const [row] = sql<{ stopped_at: number | null; ended: string | null }>(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', id)
      expect(row!.ended, n).not.toBe('no-stop')
      expect(row!.stopped_at! - fk.at['clear']!, n).toBeGreaterThan(0)
    }
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1", closed at the moment the result arrived in the session "S3"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const at = fk.at['result']!
    const launches = sql<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', fk.run!.run)
    expect(launches).toHaveLength(1)
    expect(launches[0]!.ended_at!).toBe(at)
    expect(sql(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS session, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", fk.run!.run))
      .toEqual([{ session: fk.sessions['S3'], created_at: launches[0]!.ended_at }])
  })

  // ── what a fork is told at its start (D889) ──────────────────────────

  // terminal-branch-with-subagents-running up to the original's end; the
  // chapter summary and the bookmark are TEST-MADE, written through the
  // tools by S1's agent (its client's process resolving its session).
  reg.define(/^a session "S1" with a chapter summary and a bookmark in the journal, whose workflow's run "r1" has 3 subagents, "s1" ended and "s2" and "s3" "not yet ended"$/, async (w: ForksWorld) => {
    const fk = await branchUpToEnd(w)
    const tools = await toolsOf(w, fk.clients[fk.sessions['S1']!]!)
    fk.notes = { chapter: 'Chapter: the fork probe wires the three-subagent workflow; next, read its result.', bookmark: 'Bookmark: waiting on slow1 and slow2 of the probe workflow.' }
    const at = yesterdayLocal(10) + fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    const chapter = await callAt(w, 'S1', tools, at, 'treecontext_insert', { content: fk.notes['chapter'], metadata: { next_session: true } })
    const bookmark = await callAt(w, 'S1', tools, at + 1, 'treecontext_insert', { content: fk.notes['bookmark'], metadata: { kind: 'bookmark' } })
    for (const r of [chapter, bookmark]) expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    for (const text of [fk.notes['chapter'], fk.notes['bookmark']]) {
      expect(sql(w, 'SELECT session_key FROM nodes WHERE content = ?', text!), 'the note is S1\'s').toEqual([{ session_key: fk.sessions['S1'] }])
    }
    expect(sql(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', fk.run!.names['s1']!)[0]).not.toEqual({ stopped_at: null })
  })

  reg.define(/^the developer types \/branch and the session "S2" starts with the source "fork"$/, async (w: ForksWorld) => {
    await branchFires(w)
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries neither the text of the chapter summary nor that of the bookmark the test wrote, no line of the checkout's own thread, and no developer turn$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const ctx = fk.starts['S2'] ?? ''
    expect(ctx, 'the branch\'s start emitted no context').not.toBe('')
    expect(ctx).not.toContain(fk.notes!['chapter'])
    expect(ctx).not.toContain(fk.notes!['bookmark'])
    // the checkout's own thread: every line the start of a session of this
    // checkout would be shown of it (checkpoints.ts selfLines, read now),
    // the chapter and the bookmark among them; and S1's prompt as sent
    for (const l of threadLinesOf(w)) expect(ctx).not.toContain(l)
    const prompt = String(fk.events.find((e) => e['hook_event_name'] === 'UserPromptSubmit')!['prompt'])
    expect(ctx).not.toContain(prompt.trim().split('\n')[0]!)
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries one line saying the session was forked from "S1" as a branch$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const lines = (fk.starts['S2'] ?? '').split('\n').filter((l) => l.includes(`forked from session ${fk.sessions['S1']!} as a branch`))
    expect(lines, fk.starts['S2']).toHaveLength(1)
    expect((fk.starts['S2'] ?? '').split('\n')[0]).toBe(lines[0])
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries the line of the run "r1" in the words the packet after a \/clear uses, still open, with (3) subagents, (1) ended and (2) not yet ended$/, (w: ForksWorld, total: unknown, ended: unknown, live: unknown) => {
    const fk = fkOf(w)
    const line = openRunLine(fk.starts['S2'] ?? '', fk.run!.run)
    expect(line, `the branch's start names no run "${fk.run!.run}":\n${fk.starts['S2']}`).toBeDefined()
    expect(line).toContain(`, still open: ${String(total)} subagents, ${String(ended)} ended, ${String(live)} not yet ended`)
  })

  // ── the count line (D890) ────────────────────────────────────────────

  reg.define(/^a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", with no summary$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'two not yet ended, no summary' }
  })

  /** The count line's Given held to the recording the When picked: "s2" and
   *  "s3" not yet ended and neither with a summary row. */
  const twoNotYetEnded = (w: ForksWorld): void => {
    const fk = fkOf(w)
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', id), n).toEqual([{ stopped_at: null, ended: null }])
      expect(laneRowsOf(w, id).filter((r) => r.what === 'summary'), n).toEqual([])
    }
  }

  // Test-made: the search, made as the agent of S2 right after its start
  // (its client's process resolving its session), before either subagent
  // stops.
  reg.define(/^the developer makes a branch with \/branch "S2" and the agent of the session "S2" makes an ordinary search before either subagent stops$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('two not yet ended, no summary')
    await branchUpToEnd(w)
    twoNotYetEnded(w)
    await branchFires(w)
    const fk = fkOf(w)
    const tools = await toolsOf(w, fk.clients[fk.sessions['S2']!]!)
    fk.search = await callAt(w, 'S2', tools, lastFired(fk) + 30, 'treecontext_query', { query: 'workflow' })
  })

  const COUNT_LINES: Record<string, string> = {
    "says 2 subagent lanes of this session's chain have no summary, 2 of them not yet ended":
      "2 subagent lanes of this session's chain have no summary, 2 of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.",
    "says no subagent lane of this session's chain lacks a summary": "No subagent lane of this session's chain lacks a summary.",
  }
  reg.define(/^the search reply's count line (says 2 subagent lanes of this session's chain have no summary, 2 of them not yet ended|says no subagent lane of this session's chain lacks a summary)$/, (w: ForksWorld, saying: unknown) => {
    const fk = fkOf(w)
    expect(fk.search, 'no search was made').toBeDefined()
    expect(Object.keys(fk.search!).at(-1)).toBe('lanes_with_no_summary')
    expect(fk.search!['lanes_with_no_summary']).toBe(COUNT_LINES[String(saying)])
  })

  // ── who wrote it (D893) ──────────────────────────────────────────────

  reg.define(/^the session "S1", its branch "S2" made with \/branch or its copy "S2" made with \/fork, as each row says$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'a fork as each row says' }
  })

  // Test-made: the note, written through the tools as the named agent (its
  // client's process resolving its session); no recording holds a tool
  // call in a fork.
  // Finding 47 of the beta.5 review: a /branch keeps the client's process,
  // so its MCP server (one connection, warm) goes on serving the branch.
  // The original writes a note over that connection before the /branch (its
  // session matched by the client's pid, and kept), and the branch's note
  // goes over the same connection: a hollow binding before, which gave each
  // session its own new connection.
  reg.define(/^the agent writes a note through the tools in the branch, after a \/branch$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a fork as each row says')
    await branchUpToEnd(w)
    const fk = fkOf(w)
    const client = fk.clients[fk.sessions['S1']!]!
    expect(fk.clients[fk.sessions['S2']!]).toBe(client)
    const tools = await toolsOf(w, client)
    const before = 'Note: written in the original before the /branch.'
    expect(await callAt(w, 'S1', tools, lastFired(fk) + 30, 'treecontext_insert', { content: before })).not.toMatchObject({ stored: false })
    expect(sql<{ s: string; src: string }>(w, "SELECT session_key AS s, json_extract(metadata_json, '$._cc_session_src') AS src FROM nodes WHERE content = ?", before))
      .toEqual([{ s: fk.sessions['S1'], src: pidRungReadableOn(process.platform) ? 'pid' : 'call' }])
    await branchFires(w)
    const text = 'Note: written in the branch after the /branch.'
    const r = await callAt(w, 'S2', tools, lastFired(fk) + 30, 'treecontext_insert', { content: text })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    fk.notes = { ...fk.notes, note: text }
  })

  reg.define(/^a reader of the store by plain SQL finds the note stamped with the session "(S1|S2)"$/, (w: ForksWorld, name: unknown) => {
    const fk = fkOf(w)
    const rows = sql<{ session_key: string; cc: string | null }>(w, "SELECT session_key, json_extract(metadata_json, '$._cc_session_id') AS cc FROM nodes WHERE content = ?", fk.notes!['note']!)
    expect(rows).toEqual([{ session_key: fk.sessions[String(name)], cc: fk.sessions[String(name)] }])
  })

  // ── install and the doctor (D895) ────────────────────────────────────

  reg.define(/^a home with no earlier treecontext entries in the client's settings$/, async (w: ForksWorld) => {
    await openInstallWorld(w, ['.claude'])
    expect(existsSync(settingsPath(w)) ? sessionStartsOf(w) : []).toEqual([])
  })

  reg.define(/^the developer runs treecontext install of (\S+)$/, (w: ForksWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
  })

  reg.define(/^the session-start hook is wired for the source "fork" beside the sources "startup", "resume", "clear" and "compact"$/, (w: ForksWorld) => {
    const starts = sessionStartsOf(w)
    for (const source of ['startup', 'resume', 'clear', 'compact', 'fork']) {
      expect(starts.filter((s) => matches(s.matcher, source)).map((s) => s.script), source).toContain('session-start')
    }
    // Every fork start of the recordings, matched against what install
    // wrote as the client matches it, reaches the session-start script.
    let forks = 0
    for (const f of readdirSync(join(TS_ROOT, 'tests', 'fixtures', 'claude-code-hooks', V)).filter((x) => x.endsWith('.ndjson'))) {
      for (const e of recordedSession(V, f).filter((x) => x['hook_event_name'] === 'SessionStart' && x['source'] === 'fork')) {
        forks++
        expect(starts.filter((s) => matches(s.matcher, String(e['source']))).map((s) => s.script), f).toContain('session-start')
      }
    }
    expect(forks).toBe(8)
    // The block the replay runs is the one install wrote.
    expect((claudeHooksBlock()['SessionStart'] ?? []).map((m) => m.matcher)).toContain('fork')
  })

  reg.define(/^an installation made before (\S+), whose session-start hook is wired for the sources "startup", "resume", "clear" and "compact" and not for "fork"$/, async (w: ForksWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    // The hooks block and hook scripts a published 0.1.0-beta.4 install
    // wrote, recorded (tests/fixtures/installs/0.1.0-beta.4/README.md); the
    // rest of the install is this build's.
    const recorded = JSON.parse(readFileSync(join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'claude-settings-hooks.json'), 'utf8')) as { hooks: Record<string, unknown>; hook_scripts: string[] }
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    const data = JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks: unknown }
    data.hooks = JSON.parse(JSON.stringify(recorded.hooks).split('/home/dev').join(w.ihome!.replace(/\\/g, '/')))
    writeFileSync(settingsPath(w), JSON.stringify(data, null, 2) + '\n')
    const hooksDir = join(w.ihome!, '.claude', 'hooks')
    const kept = new Set(recorded.hook_scripts)
    for (const f of readdirSync(hooksDir)) if (!kept.has(f.replace(/\.cmd$/, ''))) rmSync(join(hooksDir, f))
    const starts = sessionStartsOf(w)
    for (const source of ['startup', 'resume', 'clear', 'compact']) expect(starts.filter((s) => matches(s.matcher, source)).map((s) => s.script), source).toContain('session-start')
    expect(starts.filter((s) => matches(s.matcher, 'fork'))).toEqual([])
  })

  reg.define(/^the developer runs the doctor$/, (w: ForksWorld) => {
    w.fkDoctor = tcCli(w, ['doctor'])
  })

  const forkRow = (out: string): { row: string; fix: string | null } => {
    const lines = out.split('\n')
    const i = lines.findIndex((l) => /^\[warn\]\s+Claude Code: fork start:/.test(l))
    expect(i, `doctor names no fork start row:\n${out}`).toBeGreaterThanOrEqual(0)
    return { row: lines[i]!, fix: /^\s+fix: (.+)$/.exec(lines[i + 1] ?? '')?.[1] ?? null }
  }

  reg.define(/^the developer running the doctor sees the session start for a fork named as not wired, with what the journal does not capture because of it: (.+)$/, (w: ForksWorld, lost: unknown) => {
    const { row } = forkRow(w.fkDoctor!.stdout)
    expect(row).toContain('the session start for a fork is not wired')
    expect(row).toContain(`does not capture ${String(lost)}`)
  })

  reg.define(/^the developer running the doctor sees the command that wires it, treecontext install$/, (w: ForksWorld) => {
    const { fix } = forkRow(w.fkDoctor!.stdout)
    expect(fix).toBe('treecontext install')
    // The command, run as the developer would, wires the fork's start and the row is gone.
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    expect(sessionStartsOf(w).filter((s) => matches(s.matcher, 'fork')).map((s) => s.script)).toContain('session-start')
    // step-lint: allow unearned-absence -- forkRow found the row by this same text in the doctor's first run
    expect(tcCli(w, ['doctor']).stdout).not.toMatch(/Claude Code: fork start/)
  })
}

// ── Reading what install wrote ─────────────────────────────────────────

const settingsPath = (w: InstallWorld): string => join(w.ihome!, '.claude', 'settings.json')

/** The SessionStart entries of the settings that run one of install's
 *  hook scripts, each with its matcher and the script's stem. */
function sessionStartsOf(w: InstallWorld): Array<{ matcher: string | undefined; script: string }> {
  const hooks = ((JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks?: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>> }).hooks ?? {})
  const fwd = (p: string): string => p.replace(/\\/g, '/')
  const dir = fwd(join(w.ihome!, '.claude', 'hooks'))
  return (hooks['SessionStart'] ?? []).flatMap((m) => m.hooks.filter((h) => fwd(h.command).includes(dir)).map((h) => ({ matcher: m.matcher, script: /tc-([a-z-]+?)(?:\.cmd)?(?=["'\s]|$)/.exec(h.command)?.[1] ?? '' })))
}

/** Whether a matcher matches a start's source, as the client matches it. */
const matches = (matcher: string | undefined, source: string): boolean =>
  matcher === undefined || matcher === '' || matcher === '*' || new RegExp(`^(?:${matcher})$`).test(source)

/** The release this build is cut for: the package's version, or, until the
 *  release bumps package.json, the beta after it (journal-workflow-
 *  continuity's rule). */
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

// ── /fork and --fork-session: a copy (D887, D866, D868, D872) ─────────────

/** terminal-fork-with-workflow-running up to the line before the copy's
 *  start (line 21): a workflow of 3, "s1" stopped (15), "s2" and "s3" still
 *  working; the original, the copy and each session of the claude agents
 *  screen under a client stand-in of its own. */
async function forkUpToCopy(w: ForksWorld): Promise<Fk> {
  const fk = await openRecording(w, FORK)
  const start = copyStart(fk)
  fire(w, 0, start - 1, yesterdayLocal(10))
  await drainStaging(w)
  fk.run = workflowOf(fk.events, start - 1)
  fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[start]!['session_id']) }
  expect(fk.clients[fk.sessions['S1']!]).not.toBe(fk.clients[fk.sessions['S2']!])
  expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  return fk
}

/** The copy's start: a SessionStart "fork" with no prompt id, the original
 *  sending no end before it. */
function copyStart(fk: Fk): number {
  const i = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'fork')
  expect(i).toBeGreaterThan(0)
  expect(fk.events[i]!['prompt_id'], 'a copy\'s start carries no prompt id').toBeUndefined()
  return i
}

/** The copy's start fired at 11:00 yesterday, the client's transcript of
 *  the copy at its path as `rows` (the committed projection by default;
 *  null: no file there). */
async function copyStarts(w: ForksWorld, rows: Array<Record<string, unknown>> | null | 'committed' = 'committed'): Promise<void> {
  const fk = fkOf(w)
  const start = copyStart(fk)
  placeTranscript(w, start, rows === 'committed' ? transcriptRowsOf(String(fk.events[start]!['session_id']), fk.version) : rows)
  const at = yesterdayLocal(11)
  fk.starts['S2'] = contextOf(fire(w, start, start, at).flatMap((r) => r.stdout))
  await drainStaging(w)
  fk.at['start'] = at
  fk.at['next'] = start + 1
}

/** The recorded lines from `from` (inclusive) to `to`, a second apart from `at`. */
async function linesFire(w: ForksWorld, from: number, to: number, at: number): Promise<ReplayedEvent[]> {
  const out = fire(w, from, to, at)
  const fk = fkOf(w)
  const result = fk.run !== undefined ? fk.events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === fk.run!.task) : -1
  if (result >= from && result <= to) { fk.beside = out.find((r) => r.line === result)?.stdout ?? []; fk.at['result'] = at + (result - from) }
  await drainStaging(w)
  return out
}

/** terminal-fork-session-flag's first session up to its exit (line 10),
 *  under a client of its own. */
async function flagUpToCopy(w: ForksWorld): Promise<Fk> {
  const fk = await openRecording(w, FORK_FLAG)
  const start = copyStart(fk)
  expect([fk.events[start - 1]!['hook_event_name'], fk.events[start - 1]!['reason']]).toEqual(['SessionEnd', 'prompt_input_exit'])
  fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[start]!['session_id']) }
  return fk
}

/** The copy's transcript as the test edits it (not a recording): the
 *  committed projection with each id naming `drop` taken out of its rows. */
function withoutSession(rows: Array<Record<string, unknown>>, drop: string): Array<Record<string, unknown>> {
  return rows
    // the client's provenance row naming it goes whole
    .filter((r) => !(r['type'] === 'derived-from' && JSON.stringify(r['sessions'] ?? []).includes(JSON.stringify(drop))))
    .map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => !((k === 'session_id' || k === 'requestSessionId') && v === drop)
      && !(k === 'forkedFrom' && JSON.stringify(v).includes(JSON.stringify(drop))))))
}

/** The deferred copy Given held: S2 a copy of S1, s2 and s3 live; the
 *  original's rows snapshotted for "nothing of the original's settled". */
function copyGivenHolds(w: ForksWorld): void {
  const fk = fkOf(w)
  expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
  // The client's word on how the copy came to be (the provenance row's via), not only the link's origin and kind:
  // the committed projection's own row says "background", and the link keeps that word.
  expect(copyProvenance(fk)[0]!['sessions']).toEqual([{ type: 'claude_code_session', id: fk.sessions['S1'], via: 'background' }])
  expect(sql(w, "SELECT json_extract(value, '$.via') AS via FROM store_config WHERE key = ?", FORK_LINK_PREFIX + fk.sessions['S2']!)).toEqual([{ via: 'background' }])
  for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run!.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
  fk.snapshot = snapshotOf(w, fk.sessions['S1']!)
}

/**
 * rec5e up to the copy's first prompt, as the field has it: the copy's
 * start (no prompt id) finds its transcript with no row of the original
 * (the recording's sidecar: 2 lines, title and agent name, not committed;
 * here no file), so it is a fork whose origin is not known; before its
 * first prompt the client writes the provenance row naming the original
 * (the README: `derived-from`, via "background", line 8 of the finished
 * file). That row is the client's, read from the committed projection of the
 * finished transcript (only its place in time is the test's). The prompt's
 * pre-step links the copy by it.
 */
async function copyTakesATurn(w: ForksWorld): Promise<Fk> {
  const fk = await copyTurnUpToStart(w)
  await copyStarts(w, null)
  expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: null, kind: 'unknown' })
  await copyFirstPrompt(w)
  copyGivenHolds(w)
  return fk
}

/** rec5e up to the line before the copy's start, the original under a
 *  client of its own: s1 stopped, s2 and s3 inside their calls. */
async function copyTurnUpToStart(w: ForksWorld): Promise<Fk> {
  const fk = await openRecording(w, COPY_TURN)
  const start = copyStart(fk)
  fire(w, 0, start - 1, yesterdayLocal(10))
  await drainStaging(w)
  fk.run = workflowOf(fk.events, start - 1)
  fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[start]!['session_id']) }
  expect(fk.clients[fk.sessions['S1']!]).not.toBe(fk.clients[fk.sessions['S2']!])
  return fk
}

/** The copy's provenance row, as the client wrote it: the `derived-from` row
 *  of the copy's committed transcript projection (fcdf3c67-..., see the
 *  README's last section), its ids as recorded. */
const copyProvenance = (fk: Fk): Array<Record<string, unknown>> => {
  const row = transcriptRowsOf(fk.sessions['S2']!).filter((r) => r['type'] === 'derived-from')
  expect(row, "the copy's projection holds one provenance row").toHaveLength(1)
  expect(row[0]!['sessionId']).toBe(fk.sessions['S2'])
  expect(JSON.stringify(row[0]!['sessions'])).toContain(fk.sessions['S1']!)
  return row
}

/** After the copy's start: its lines up to its first prompt, the
 *  provenance row written before the prompt, the prompt fired (its output
 *  kept in `beside`). */
async function copyFirstPrompt(w: ForksWorld): Promise<void> {
  const fk = fkOf(w)
  const start = copyStart(fk)
  const prompt = fk.events.findIndex((e, i) => i > start && e['hook_event_name'] === 'UserPromptSubmit' && e['session_id'] === fk.sessions['S2'])
  await linesFire(w, start + 1, prompt - 1, yesterdayLocal(11) + 1)
  placeTranscript(w, start, copyProvenance(fk))
  fk.at['turn'] = yesterdayLocal(11) + 1 + (prompt - (start + 1))
  const out = await linesFire(w, prompt, prompt, fk.at['turn'])
  fk.promptCtx = contextOf(out.flatMap((r) => r.stdout))
  fk.at['next'] = prompt + 1
}

const copiesDefiner = (reg: Registry<ForksWorld>): void => {
  // rec5e up to the copy's start (D907: the field's order for a /fork copy).
  reg.define(/^a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working, in the session "S1"$/, async (w: ForksWorld) => {
    const fk = await copyTurnUpToStart(w)
    expect(Object.keys(fk.run!.names)).toHaveLength(3)
    const lanes = sql<{ agent_id: string; stopped_at: number | null }>(w, 'SELECT agent_id, stopped_at FROM session_registry WHERE workflow_run = ?', fk.run!.run)
    expect(lanes.filter((l) => l.stopped_at !== null).map((l) => l.agent_id)).toEqual([fk.run!.names['s1']])
  })

  // rec5e: the copy's start finds no row of the original (the field's
  // order), its provenance row is written before its first prompt
  // (the committed projection's row), and the prompt links it; then the
  // original's subagents stop and its result arrives under S1.
  reg.define(/^the developer types \/fork, the client starting the session "S2" with the source "fork" in another process and sending no end for the session "S1", and "s2" and "s3" stop under the session "S1" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    await copyStarts(w, null)
    fk.readBefore = await readRunAt(w, fk.run!.run, fk.at['start']! + 1)
    await copyFirstPrompt(w)
    const result = fk.events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === fk.run!.task)
    expect(fk.events[result]!['session_id']).toBe(fk.sessions['S1'])
    for (const n of ['s2', 's3']) expect(fk.events.find((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === fk.run!.names[n])!['session_id'], n).toBe(fk.sessions['S1'])
    expect(fk.events.slice(0, result).some((e) => e['hook_event_name'] === 'SessionEnd' && e['session_id'] === fk.sessions['S1'])).toBe(false)
    await linesFire(w, fk.at['next']!, result, fk.at['turn']! + 1)
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1", known from the transcript of the session "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy', start: 'seen' })
    // Known from the client's provenance row (D901), its word kept.
    // Known from the client's provenance row (D901), its word kept; read at
    // the event that linked it (the copy's first prompt, D907).
    expect(String(link!['sign'])).toBe(`its transcript's provenance row names the session ${fk.sessions['S1']!} (the client's word: via "background"), read at its event UserPromptSubmit`)
    expect(sql(w, "SELECT json_extract(value, '$.via') AS via FROM store_config WHERE key = ?", FORK_LINK_PREFIX + fk.sessions['S2']!)).toEqual([{ via: 'background' }])
    expect(sql(w, 'SELECT key FROM store_config WHERE key IN (?, ?)', `session_chain:${fk.sessions['S2']!}`, `session_chain:${fk.sessions['S1']!}`)).toEqual([])
  })

  reg.define(/^the context the hook emits at the session "S2"'s first prompt at or after the event that linked it carries one line saying the session was forked from "S1" and that the open run "r1" stays with the session "S1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const told = fk.promptCtx ?? ''
    const lines = told.split('\n').filter((l) => l.includes(`forked from session ${fk.sessions['S1']!}`))
    expect(lines, told).toHaveLength(1)
    // the start was told the origin is not known, as the field has it
    expect(fk.starts['S2']).toBe(forkStartLine({ origin: null, kind: 'unknown', sign: '', at: 0, start: 'seen' }))
    expect(lines[0]).toContain('as its transcript shows')
    expect(lines[0]).toContain(`The open run "${fk.run!.run}" stays with session ${fk.sessions['S1']!}`)
    expect(openRunLine(told, fk.run!.run), 'the copy is handed no line of the run').toBeUndefined()
  })

  reg.define(/^an agent that reads the run "r1" right after the start of the session "S2" sees "s2" and "s3" each "not yet ended", none settled at that start$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(fk.readBefore!)
    expect(head.facts['state']).toBe('open')
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
      expect(lanesOf(fk.readBefore!).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBeNull()
    }
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", with 3 lanes, each registered in the session "S1"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['result']! + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe('closed')
    const closedAt = Date.parse(String(head.facts['closed_at'])) / 1000
    expect(closedAt).toBe(fk.at['result']!)
    expect(head.facts['carried_into']).toBeUndefined()
    // D904: a run no link moved reads as before forks (no session fact);
    // its session is the launch's row.
    expect(head.facts['session']).toBeUndefined()
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'] }])
    expect(lanesOf(read)).toHaveLength(3)
    for (const id of Object.values(fk.run!.names)) expect(oneLaneOf(w, id).session_id).toBe(fk.sessions['S1'])
    expect(sql(w, "SELECT json_extract(metadata_json, '$._cc_session_id') AS s FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([{ s: fk.sessions['S1'] }])
  })

  reg.define(/^a reader of the store by plain SQL finds no row of the run "r1" or of its subagents under the session "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const s2 = fk.sessions['S2']!
    const ids = Object.values(fk.run!.names)
    expect(sql(w, 'SELECT 1 FROM workflow_launches WHERE session_id = ?', s2)).toEqual([])
    expect(sql(w, `SELECT agent_id FROM session_registry WHERE session_id = ? AND (workflow_run IS NOT NULL OR agent_id IN (${ids.map(() => '?').join(', ')}))`, s2, ...ids)).toEqual([])
    expect(sql(w, `SELECT node_id FROM nodes WHERE session_key = ? AND (json_extract(metadata_json, '$.run') = ? OR json_extract(metadata_json, '$._writer_agent_id') IN (${ids.map(() => '?').join(', ')}))`, s2, fk.run!.run, ...ids)).toEqual([])
    // and the copy's own rows are there, under its own session: it lived
    expect(sql(w, "SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''", s2)).toHaveLength(1)
  })

  // ── a copy told once, after the event that linked it (D905, D907) ──

  // rec5e: the copy's start (no row of the original there), its prompt,
  // its Stop (an empty list), its end; the provenance row (the
  // committed projection's) written before the prompt, or after it and before
  // the Stop. Each of the copy's events' context kept.
  reg.define(/^the developer types \/fork, the session "S2" starts with its transcript naming no session, and the transcript names "S1" (by its prompt|only after its prompt, by its turn's end)$/, async (w: ForksWorld, when: unknown) => {
    expect(w.fk?.given).toBe('two live in S1')
    const fk = await copyTurnUpToStart(w)
    await copyStarts(w, null)
    const start = copyStart(fk)
    const own = fk.events.map((e, i) => ({ e, i })).filter((x) => x.i > start && x.e['session_id'] === fk.sessions['S2'])
    const prompt = own.find((x) => x.e['hook_event_name'] === 'UserPromptSubmit')!.i
    const stop = own.find((x) => x.e['hook_event_name'] === 'Stop')!.i
    const writeAt = String(when) === 'by its prompt' ? prompt : stop
    fk.told = {}
    for (const { i } of own) {
      if (i === writeAt) placeTranscript(w, start, copyProvenance(fk))
      fk.told[i] = contextOf((await linesFire(w, i, i, yesterdayLocal(11) + 1 + (i - start))).flatMap((r) => r.stdout))
    }
    fk.at['linked'] = writeAt
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
    expect(Object.keys(fk.told).map(Number).some((i) => i > writeAt && fk.events[i]!['hook_event_name'] === 'UserPromptSubmit'), 'a prompt after the linking event').toBe(false)
  })

  reg.define(/^the context the hook emits at that prompt carries one line saying the session was forked from "S1", and no later event's carries it$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const at = fk.at['linked']!
    const line = forkStartLine(linkOf(w, fk.sessions['S2']!), [fk.run!.run])
    expect(fk.told![at]!.split('\n')[0]).toBe(line)
    // The wording is pinned here by a literal, not only by the formatter that wrote it.
    expect(line).toContain(`forked from session ${fk.sessions['S1']!}`)
    expect(line).toContain('as its transcript shows')
    for (const [i, ctx] of Object.entries(fk.told!)) if (Number(i) !== at) expect(ctx.split('\n'), `event ${i}`).not.toContain(line)
  })

  reg.define(/^no context any hook of the session "S2" emits carries a line saying the session was forked from "S1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const line = forkStartLine(linkOf(w, fk.sessions['S2']!), [fk.run!.run])
    expect(line).toContain(`forked from session ${fk.sessions['S1']!}`)
    for (const [i, ctx] of Object.entries(fk.told!)) expect(ctx.split('\n'), `event ${i}`).not.toContain(line)
    expect(fk.starts['S2']!.split('\n')).not.toContain(line)
  })

  // ── the copy ending (D887, D866) ─────────────────────────────────────

  // One wording for two recordings: the When names which (the kill:
  // terminal-fork-with-workflow-running, the copy linked at its start by
  // its committed transcript; claude stop and the copy's turn: rec5e, the
  // copy linked at its first prompt, as the field has it), and replays the
  // Given's lines first, holding them to the Given before its own.
  reg.define(/^a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", and the session "S2" recorded as forked from "S1" as a copy from its first event on$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'a copy of S1, two not yet ended' }
  })

  // Rests on none: the copy's client stand-in ended by the test (no end is
  // sent), then the startup of a later session under a client of its own.
  reg.define(/^the session "S2" is killed, and the next session started in that checkout finds its process gone$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a copy of S1, two not yet ended')
    const fk = await forkUpToCopy(w)
    await copyStarts(w)
    copyGivenHolds(w)
    const c = fk.clients[fk.sessions['S2']!]!
    expect(fk.clients[fk.sessions['S1']!]!.alive(), 'the original\'s client still runs').toBe(true)
    await c.end()
    await laterSessionStarts(w, 'S3', yesterdayLocal(12))
    fk.at['noticed'] = sql<{ started_at: number }>(w, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S3']!)[0]!.started_at
  })

  // rec5e: the copy's start (line 17), its prompt (19), its Stop (21, the
  // list of background tasks empty) and its end given the reason "other"
  // (22), the original's two slow subagents still inside their calls.
  reg.define(/^the session "S2" is stopped with claude stop, the client giving the reason "other"$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a copy of S1, two not yet ended')
    const fk = await copyTakesATurn(w)
    const end = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['session_id'] === fk.sessions['S2'])
    expect(fk.events[end]!['reason']).toBe('other')
    await linesFire(w, fk.at['next']!, end, fk.at['turn']! + 3)
    fk.at['ended'] = endMomentOf(w, fk.sessions['S2']!, fk.at['turn']! + 3 + (end - fk.at['next']!))
    fk.at['next'] = end + 1
  })

  reg.define(/^the developer types a prompt in the session "S2" and its turn ends, its list of background tasks naming no task$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a copy of S1, two not yet ended')
    const fk = await copyTakesATurn(w)
    const stop = fk.events.findIndex((e, i) => i >= fk.at['next']! && e['hook_event_name'] === 'Stop' && e['session_id'] === fk.sessions['S2'])
    expect(fk.events[stop]!['background_tasks'], 'the copy\'s list names no task').toEqual([])
    await linesFire(w, fk.at['next']!, stop, fk.at['turn']! + 1)
    fk.at['next'] = stop + 1
  })

  reg.define(/^an agent that reads the run "r1" sees it open in the session "S1", with "s2" and "s3" each "not yet ended", not "stopped before finishing"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['turn']! + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe('open')
    // D904: no link moved it: the read names no session it went to; the launch is S1's row.
    expect(head.facts['session']).toBeUndefined()
    expect(head.facts['carried_into']).toBeUndefined()
    expect(sql(w, 'SELECT session_id, ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'], ended_at: null, unlisted_at: null }])
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBeNull()
    }
    expect(head.facts['state']).not.toBe(STATE_STOPPED_BEFORE_FINISHING)
  })

  reg.define(/^an agent that reads the session "S2" sees it ended, with the reason "(other|prompt_input_exit)"$/, async (w: ForksWorld, reason: unknown) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S2']!)
    // The 0.1.0-beta.5 Windows matrix read the "prompt_input_exit" row as
    // "no end recorded", unexplained (an exit needs no client process).
    // Should it fail again, the message carries what settles it: the
    // session's registration and the moments of its held events, beside
    // the moment the step held for its end.
    expect(read['state'], `the read: ${JSON.stringify(read)}\n${endEvidenceOf(w, fk.sessions['S2']!, fk.at['ended'])}`).toBe('ended')
    expect(read['ended_at']).toBe(new Date(fk.at['ended']! * 1000).toISOString())
    expect(read['reason']).toEqual({ text: String(reason), mark: CLIENT_WORDS_MARK })
    expect(read['forked_from']).toMatchObject({ session: fk.sessions['S1'], kind: 'a copy' })
  })

  reg.define(/^an agent that reads the session "S2" sees it gone, noticed by the start of the next session$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S2']!)
    expect(read['state']).toBe('gone')
    expect(read['noticed_by']).toBe(`the start of session ${fk.sessions['S3']!}, which found its process gone`)
    expect(read['forked_from']).toMatchObject({ session: fk.sessions['S1'], kind: 'a copy' })
  })

  reg.define(/^an agent that reads the run "r1" sees it open in the session "S1", with "s2" and "s3" each "not yet ended", none settled$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, (fk.at['noticed'] ?? fk.at['start']!) + 600)
    const head = headOf(read)
    expect(head.facts['state']).toBe('open')
    // D904: no link moved it: no session fact; the launch is S1's row.
    expect(head.facts['session']).toBeUndefined()
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'] }])
    expect(head.facts['carried_into']).toBeUndefined()
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBeNull()
    }
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ ended_at: null, unlisted_at: null }])
  })

  reg.define(/^an agent that reads the session "S1" sees it live, with no end recorded$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S1']!)
    // Windows records no client process (D528; CHANGELOG), so live is never
    // read there: no end recorded, and the read says why.
    if (process.platform === 'win32') expect([read['state'], String(read['checked'])]).toEqual(['no end recorded', expect.stringContaining('any session on Windows')])
    else expect(read['state']).toBe('live')
    expect(read['ended_at']).toBeUndefined()
    expect(snapshotOf(w, fk.sessions['S1']!)).toBe(fk.snapshot)
  })

  // ── a copy told at its start (D889) ──────────────────────────────────

  // terminal-fork-session-flag: S1 up to its exit; the chapter summary is
  // TEST-MADE, written through the tools by S1's agent.
  reg.define(/^a session "S1" with a chapter summary in the journal, ended by an exit$/, async (w: ForksWorld) => {
    const fk = await flagUpToCopy(w)
    const start = copyStart(fk)
    fire(w, 0, start - 2, yesterdayLocal(10))
    const tools = await toolsOf(w, fk.clients[fk.sessions['S1']!]!)
    fk.notes = { chapter: 'Chapter: the echo probe answered one; next, fork it with --fork-session.' }
    const r = await callAt(w, 'S1', tools, yesterdayLocal(10) + start, 'treecontext_insert', { content: fk.notes['chapter'], metadata: { next_session: true } })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    fire(w, start - 1, start - 1, yesterdayLocal(10) + start + 1)
    await drainStaging(w)
    expect(sql(w, 'SELECT session_key FROM nodes WHERE content = ?', fk.notes['chapter']!)).toEqual([{ session_key: fk.sessions['S1'] }])
    expect(sql(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S1']!)).toEqual([{ ended: 'session-end' }])
  })

  reg.define(/^the developer starts the client with --continue --fork-session and the session "S2" starts with the source "fork", its transcript naming the session "S1"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const rows = transcriptRowsOf(fk.sessions['S2']!)
    expect(rows.some((r) => r['sessionId'] === fk.sessions['S2'] && r['session_id'] === fk.sessions['S1']), 'the transcript names S1').toBe(true)
    // D907: at a --fork-session copy's start the transcript does not exist
    // yet (the coordinator's probe); its rows are there by its first prompt.
    await copyStarts(w, null)
    const start = copyStart(fk)
    const prompt = fk.events.findIndex((e, i) => i > start && e['hook_event_name'] === 'UserPromptSubmit' && e['session_id'] === fk.sessions['S2'])
    await linesFire(w, start + 1, prompt - 1, yesterdayLocal(11) + 1)
    placeTranscript(w, start, rows)
    fk.promptCtx = contextOf((await linesFire(w, prompt, prompt, yesterdayLocal(11) + 1 + (prompt - start - 1))).flatMap((r) => r.stdout))
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries neither the text of the chapter summary the test wrote nor a line of the checkout's own thread, and no developer turn$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const ctx = fk.starts['S2'] ?? ''
    expect(ctx, 'the copy\'s start emitted no context').not.toBe('')
    expect(ctx).not.toContain(fk.notes!['chapter'])
    for (const l of threadLinesOf(w)) expect(ctx).not.toContain(l)
    const prompt = String(fk.events.find((e) => e['hook_event_name'] === 'UserPromptSubmit')!['prompt'])
    expect(ctx).not.toContain(prompt)
  })

  reg.define(/^the context the hook emits at the session "S2"'s first prompt at or after the event that linked it carries one line saying the session was forked from "S1", as its transcript shows$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const told = fk.promptCtx ?? ''
    const lines = told.split('\n').filter((l) => l.includes(`forked from session ${fk.sessions['S1']!}`))
    expect(lines, told).toHaveLength(1)
    expect(lines[0]).toContain('as its transcript shows')
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries no line about a run$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    // Exactly the start's one line (origin not known at a copy's start, as
    // the field has it; forks.ts forkStartLine), which says nothing of a run.
    expect((fk.starts['S2'] ?? '').split('\n')).toEqual([forkStartLine({ origin: null, kind: 'unknown', sign: '', at: 0, start: 'seen' })])
  })

  // ── a copy's transcript read later (D887) ────────────────────────────

  reg.define(/^a session "S1" ended by an exit$/, async (w: ForksWorld) => {
    const fk = await flagUpToCopy(w)
    const start = copyStart(fk)
    fire(w, 0, start - 1, yesterdayLocal(10))
    await drainStaging(w)
    expect(sql(w, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S1']!)).toEqual([{ ended: 'session-end' }])
  })

  // TEST-MADE: the copy's transcript, the committed projection with S1's id
  // taken out of its rows, at its start; the projection as committed when
  // its next event fires (not a recording: rec5e's sidecar records whether
  // the transcript exists at each start).
  reg.define(/^the session "S2" starts with the source "fork", its transcript not yet naming "S1", and its next event arrives when its transcript names "S1"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const start = copyStart(fk)
    const rows = transcriptRowsOf(fk.sessions['S2']!)
    await copyStarts(w, withoutSession(rows, fk.sessions['S1']!))
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: null, kind: 'unknown' })
    placeTranscript(w, start, rows)
    // The next event that reaches a hook: the copy's InstructionsLoaded (12)
    // reaches none; its prompt (13) does.
    const next = fk.events.findIndex((e, i) => i > start && e['session_id'] === fk.sessions['S2'] && e['hook_event_name'] === 'UserPromptSubmit')
    const fired = await linesFire(w, start + 1, next, yesterdayLocal(11) + 1)
    expect(fired.filter((r) => r.hooks.length > 0).map((r) => r.line)).toEqual([next])
    fk.at['next-event'] = yesterdayLocal(11) + 1 + (next - (start + 1))
  })

  reg.define(/^the context the session-start hook emits for the session "S2" carries one line saying the session is a fork whose origin the journal does not know$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const lines = (fk.starts['S2'] ?? '').split('\n').filter((l) => l.includes('a fork whose origin the journal does not know'))
    expect(lines, fk.starts['S2']).toHaveLength(1)
    // Exactly that line: the composer's own for a fork whose origin is not known.
    expect((fk.starts['S2'] ?? '').split('\n')).toEqual([forkStartLine({ origin: null, kind: 'unknown', sign: '', at: 0, start: 'seen' })])
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" from the moment of that next event$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy', start: 'seen' })
    expect(Number(link!['at'])).toBe(fk.at['next-event']!)
  })

  // ── a transcript naming several sessions (D887) ──────────────────────

  // terminal-fork-session-flag: "S0" its first session, "S1" its copy, linked
  // by its committed transcript.
  reg.define(/^the sessions "S0" and "S1", "S1" itself a fork of "S0"$/, async (w: ForksWorld) => {
    const fk = await flagUpToCopy(w)
    const start = copyStart(fk)
    fk.sessions = { S0: fk.sessions['S1']!, S1: fk.sessions['S2']! }
    fire(w, 0, start - 1, yesterdayLocal(10))
    await copyStarts(w)
    await drainStaging(w)
    expect(forkRowOf(w, fk.sessions['S1']!)).toMatchObject({ origin: fk.sessions['S0'], kind: 'copy' })
  })

  // TEST-MADE: the start of a fork of S1, "S2", is the recorded copy's start
  // (line 11) with a session id of the test's put in, under a client of its
  // own; its transcript is S1's committed projection with each row's
  // `sessionId` made S2's, so its carried rows name S0 (the older) and S1
  // (the newer: S1's own rows).
  reg.define(/^the session "S2" starts with the source "fork", its transcript's carried rows naming "S0" and, in the newest of them, "S1"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const start = copyStart(fk)
    const s2 = 'f0f0f0f0-0000-4000-8000-00000000f0f2'
    fk.sessions['S2'] = s2
    // As the client writes a fork of a fork: its provenance row names the
    // session it was made from, S1 (test-made: S1's own row, which names S0,
    // made to name S1, as a fork of S1 would).
    const rows = transcriptRowsOf(fk.sessions['S1']!).map((r): Record<string, unknown> => (r['type'] === 'derived-from'
      ? { ...r, sessionId: s2, sessions: [{ type: 'claude_code_session', id: fk.sessions['S1']!, via: 'fork' }] }
      : { ...r, sessionId: s2 }))
    const carried = rows.filter((r) => typeof r['session_id'] === 'string' || typeof r['requestSessionId'] === 'string')
    expect(carried.some((r) => r['session_id'] === fk.sessions['S0'])).toBe(true)
    const newest = [...carried].sort((a, b) => Date.parse(String(a['timestamp'])) - Date.parse(String(b['timestamp']))).at(-1)!
    expect(newest['session_id']).toBe(fk.sessions['S1'])
    placeTranscript(w, start, rows)
    fk.clients[s2] = startSessionClient(w)
    fk.starts['S2'] = contextOf(replayPerSession(w, fk.events, { [String(fk.events[start]!['session_id'])]: fk.clients[s2]! }, { lines: (l) => l === start, env: clockAt(yesterdayLocal(12)), sessionId: s2 }).flatMap((r) => r.stdout))
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" and not from "S0"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
    expect(link!['origin']).not.toBe(fk.sessions['S0'])
  })

  // ── no evidence (D868) ───────────────────────────────────────────────

  reg.define(/^a session "S1" ended by an exit, the last session to start in that checkout$/, async (w: ForksWorld) => {
    const fk = await flagUpToCopy(w)
    fire(w, 0, copyStart(fk) - 1, yesterdayLocal(10))
    await drainStaging(w)
    const last = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY started_at DESC LIMIT 1")
    expect(last).toEqual([{ session_id: fk.sessions['S1'] }])
  })

  // TEST-MADE for both rows: "names no other session" is the committed
  // projection with S1's id taken out of its rows (not a recording);
  // "cannot be read" is no file at the transcript's path. The copy runs
  // under a client of its own, so no process marker names S1.
  reg.define(/^the session "S2" starts with the source "fork" in a new client process, its start naming no turn of another session and its transcript (names no other session|cannot be read), and its agent takes one turn$/, async (w: ForksWorld, transcript: unknown) => {
    const fk = fkOf(w)
    const start = copyStart(fk)
    expect(fk.clients[fk.sessions['S2']!]).not.toBe(fk.clients[fk.sessions['S1']!])
    expect(fk.events[start]!['prompt_id']).toBeUndefined()
    const rows = transcript === 'names no other session' ? withoutSession(transcriptRowsOf(fk.sessions['S2']!), fk.sessions['S1']!) : null
    await copyStarts(w, rows)
    const stop = fk.events.findIndex((e, i) => i > start && e['session_id'] === fk.sessions['S2'] && e['hook_event_name'] === 'Stop')
    await linesFire(w, start + 1, stop + 1, yesterdayLocal(11) + 1)
    expect(fk.events.slice(start + 1, stop + 2).filter((e) => e['hook_event_name'] === 'UserPromptSubmit')).toHaveLength(1)
  })

  reg.define(/^an agent that reads the session "S2" sees it as a fork whose origin is not known$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S2']!)
    expect(read['forked_from']).toMatchObject({ session: null, kind: 'origin not known' })
  })

  reg.define(/^a reader of the store by plain SQL finds no link recorded between the session "S2" and the session "S1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: null, kind: 'unknown' })
    expect(forkRowOf(w, fk.sessions['S1']!)).toBeNull()
    const [s1, s2] = [fk.sessions['S1']!, fk.sessions['S2']!]
    expect(sql(w, 'SELECT key FROM store_config WHERE key IN (?, ?)', `session_chain:${s1}`, `session_chain:${s2}`)).toEqual([])
    expect(sql(w, "SELECT key FROM store_config WHERE (key LIKE 'session_fork:%' OR key LIKE 'session_chain:%') AND instr(value, ?) > 0", s1)).toEqual([])
  })

  // ── count line and attribution, the copy's rows ─────────────────────

  // Test-made: the search, made as the copy's agent right after its start.
  reg.define(/^the developer makes a copy with \/fork "S2" and the agent of the session "S2" makes an ordinary search before either subagent stops$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('two not yet ended, no summary')
    await forkUpToCopy(w)
    const fk = fkOf(w)
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', id), n).toEqual([{ stopped_at: null, ended: null }])
      expect(laneRowsOf(w, id).filter((r) => r.what === 'summary'), n).toEqual([])
    }
    await copyStarts(w)
    const tools = await toolsOf(w, fk.clients[fk.sessions['S2']!]!)
    fk.search = await callAt(w, 'S2', tools, fk.at['start']! + 30, 'treecontext_query', { query: 'workflow' })
  })

  const noteIn = async (w: ForksWorld, who: 'S1' | 'S2', text: string): Promise<void> => {
    const fk = fkOf(w)
    const tools = await toolsOf(w, fk.clients[fk.sessions[who]!]!)
    const r = await callAt(w, who, tools, lastFired(fk) + 30, 'treecontext_insert', { content: text })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    fk.notes = { ...fk.notes, note: text }
  }

  // Test-made: each note, written through the tools as the named agent.
  reg.define(/^the agent writes a note through the tools in the copy, after a \/fork$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a fork as each row says')
    await forkUpToCopy(w)
    await copyStarts(w)
    await noteIn(w, 'S2', 'Note: written in the copy after the /fork.')
  })

  reg.define(/^the agent writes a note through the tools in the original, after a \/fork$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a fork as each row says')
    await forkUpToCopy(w)
    await copyStarts(w)
    await noteIn(w, 'S1', 'Note: written in the original after the /fork.')
  })

  // terminal-fork-with-workflow-running to the end of the first visit to the
  // claude agents screen (lines 27 to 30), each of its sessions under a
  // client of its own.
  reg.define(/^the agent writes a note through the tools in the original, after a visit to the claude agents screen$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a fork as each row says')
    await forkUpToCopy(w)
    await copyStarts(w)
    const fk = fkOf(w)
    const screen = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['agent_type'] === 'claude')
    const end = fk.events.findIndex((e, i) => i > screen && e['hook_event_name'] === 'SessionEnd' && e['session_id'] === fk.events[screen]!['session_id'])
    await linesFire(w, copyStart(fk) + 1, end, yesterdayLocal(11) + 1)
    fk.at['screen'] = yesterdayLocal(11) + 1 + (end - copyStart(fk) - 1)
    await noteIn(w, 'S1', 'Note: written in the original after the claude agents screen.')
  })

  // ── strays (D872) ────────────────────────────────────────────────────

  // One wording for two recordings: the When names which (the claude
  // agents screen: terminal-fork-with-workflow-running; a copy told once:
  // rec5e).
  reg.define(/^a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended"$/, (w: ForksWorld) => {
    w.fk = { events: [], sessions: {}, clients: {}, at: {}, starts: {}, given: 'two live in S1' }
  })

  reg.define(/^the developer opens the claude agents screen, the client starting a session with the agent type "claude" and ending it, and sending a session end with the reason "other" for a session id it never started$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('two live in S1')
    const fk = await forkUpToCopy(w)
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run!.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
    fk.snapshot = snapshotOf(w, fk.sessions['S1']!)
    const screen = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['agent_type'] === 'claude')
    const id = String(fk.events[screen]!['session_id'])
    const stray = fk.events.findIndex((e, i) => i > screen && e['hook_event_name'] === 'SessionEnd' && e['session_id'] !== id)
    const end = fk.events.findIndex((e, i) => i > screen && e['hook_event_name'] === 'SessionEnd' && e['session_id'] === id)
    expect(fk.events[stray]!['reason']).toBe('other')
    expect(fk.events.slice(0, stray).some((e) => e['session_id'] === fk.events[stray]!['session_id'])).toBe(false)
    fk.sessions = { ...fk.sessions, screen: id, stray: String(fk.events[stray]!['session_id']) }
    // The recording as it goes on to the screen's last line: the copy's
    // start (its transcript as committed) and a turn of S1's come first.
    await copyStarts(w)
    // Fired in three parts at the same moments as in one: the original's
    // rows are read just before and just after the stray end alone, since
    // the original's own turn in between applies its own lists to its own
    // launch (D913: the moment of the newest list kept with it).
    const from = copyStart(fk) + 1
    const base = yesterdayLocal(11) + 1
    const fired = await linesFire(w, from, stray - 1, base)
    const before = snapshotOf(w, fk.sessions['S1']!)
    fired.push(...await linesFire(w, stray, stray, base + (stray - from)))
    fk.around = [before, snapshotOf(w, fk.sessions['S1']!)]
    fired.push(...await linesFire(w, stray + 1, Math.max(stray, end), base + (stray + 1 - from)))
    expect(fired.find((r) => r.line === stray)?.hooks, 'the stray end reached the session-end hook').toEqual(['session-end'])
    fk.at['stray'] = base + (stray - from)
  })

  reg.define(/^a reader of the store by plain SQL finds no session registered for the id that never started$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    expect(sql(w, 'SELECT 1 FROM session_registry WHERE session_id = ?', fk.sessions['stray']!)).toEqual([])
    // its end was received, and changed nothing else
    expect(sql(w, "SELECT kind FROM held_events WHERE session_id = ?", fk.sessions['stray']!)).toEqual([{ kind: 'session-end' }])
    expect(forkRowOf(w, fk.sessions['stray']!)).toBeNull()
  })

  reg.define(/^an agent that reads the run "r1" sees it open, with "s2" and "s3" each "not yet ended" as before$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['stray']! + 600))
    expect(head.facts['state']).toBe('open')
    for (const n of ['s2', 's3']) expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
    // The stray end alone changed no row of the original's, whole.
    expect(fk.around![1]).toBe(fk.around![0])
    // Since the Given, only the moment of the newest list the original's own
    // turn applied to its own launch (D913); every other column as it was.
    const seenless = (snap: string): string => JSON.stringify((JSON.parse(snap) as [unknown[], Array<Record<string, unknown>>]).map((t) => t.map((r) => {
      const { list_seen_at: _seen, ...rest } = r as Record<string, unknown>
      return rest
    })))
    expect(seenless(snapshotOf(w, fk.sessions['S1']!))).toBe(seenless(fk.snapshot!))
    const given = (JSON.parse(fk.snapshot!) as [unknown, Array<{ task_id: string; list_seen_at: number | null }>])[1]
    const now = sql(w, 'SELECT task_id, list_seen_at FROM workflow_launches WHERE session_id = ? ORDER BY task_id', fk.sessions['S1']!) as Array<{ task_id: string; list_seen_at: number }>
    expect(now.map((r) => r.task_id)).toEqual(given.map((r) => r.task_id))
    now.forEach((r, i) => expect(r.list_seen_at, 'a list of the original\'s own turn, newer than the Given\'s').toBeGreaterThanOrEqual(given[i]!.list_seen_at ?? 0))
  })

  reg.define(/^a reader of the store by plain SQL finds no capture-gap row written for that end$/, (w: ForksWorld) => {
    expect(sql(w, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap' OR json_extract(metadata_json, '$.kind') = 'capture-gap'")).toEqual([])
  })

  // terminal-fork-with-workflow-running up to the original's exit (line
  // 52): the copy and both visits to the screen, each session under a client
  // of its own.
  reg.define(/^the session "S1" whose copy "S2" was made with \/fork, and two visits to the claude agents screen while both lived$/, async (w: ForksWorld) => {
    await forkUpToCopy(w)
    await copyStarts(w)
    const fk = fkOf(w)
    const exit = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['session_id'] === fk.sessions['S1'])
    await linesFire(w, copyStart(fk) + 1, exit - 1, yesterdayLocal(11) + 1)
    const screens = [...new Set(fk.events.slice(0, exit).filter((e) => e['agent_type'] === 'claude').map((e) => String(e['session_id'])))]
    expect(screens).toHaveLength(2)
    fk.sessions = { ...fk.sessions, screen1: screens[0]!, screen2: screens[1]! }
    // both lived: neither the original's nor the copy's client has ended
    expect(fk.clients[fk.sessions['S1']!]!.alive() && fk.clients[fk.sessions['S2']!]!.alive()).toBe(true)
  })

  reg.define(/^an agent reads each session of that checkout$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const ids = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY started_at")
    expect(ids.map((r) => r.session_id).sort()).toEqual([fk.sessions['S1']!, fk.sessions['S2']!, fk.sessions['screen1']!, fk.sessions['screen2']!].sort())
    fk.readBefore = { reads: Object.fromEntries(await Promise.all(ids.map(async (r) => [r.session_id, await readSession(w, r.session_id)] as const))) }
  })

  reg.define(/^the agent sees each session of the claude agents screen as an ordinary session, started and ended, forked from none and with no fork recorded as coming from it$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const reads = fk.readBefore!['reads'] as Record<string, Record<string, unknown>>
    for (const n of ['screen1', 'screen2']) {
      const r = reads[fk.sessions[n]!]!
      expect(r['state'], n).toBe('ended')
      expect(r['reason'], n).toEqual({ text: 'other', mark: CLIENT_WORDS_MARK })
      expect(r['forked_from'], n).toBeUndefined()
      expect(r['forks'], n).toBeUndefined()
      expect(r['branched_to'], n).toBeUndefined()
    }
  })

  reg.define(/^the agent sees the session "S2" forked from "S1" and from no session of the claude agents screen$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const reads = fk.readBefore!['reads'] as Record<string, Record<string, unknown>>
    expect(reads[fk.sessions['S2']!]!['forked_from']).toMatchObject({ session: fk.sessions['S1'], kind: 'a copy' })
    expect((reads[fk.sessions['S1']!]!['forks'] as Array<{ session: string }>).map((f) => f.session)).toEqual([fk.sessions['S2']])
  })
}

// ── other forks: a move to the background, an old install (D862, D888) ────

/** A recorded /clear's end and start, fired as the test's (TEST-MADE: no
 *  recording holds a /clear in a fork): the end with `from`'s id put in, the
 *  start with `to`'s, both under `client`; returns the start's context. */
function testMadeClear(w: ForksWorld, client: SessionClient, from: string, to: string, at: number): string {
  const events = recordedSession(V, CLEARED)
  const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
  expect(events[end + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
  const recorded = { [String(events[end]!['session_id'])]: client, [String(events[end + 1]!['session_id'])]: client }
  replayPerSession(w, events, recorded, { lines: (l) => l === end, env: clockAt(at), sessionId: from })
  return contextOf(replayPerSession(w, events, recorded, { lines: (l) => l === end + 1, env: clockAt(at + 1), sessionId: to }).flatMap((r) => r.stdout))
}

const otherForksDefiner = (reg: Registry<ForksWorld>): void => {
  // terminal-exit-move-to-background: S1's end "prompt_input_exit" at line
  // 18, the fork's start at 19 (no prompt id), its InstructionsLoaded at 20
  // (no hook), the "failed" notification at 21; the fork under a client of
  // its own, its own transcript (the committed projection) where its start
  // points, as the field has it (D900).
  reg.define(/^the developer exits choosing "Move to background and exit", the client ending the session "S1" with the reason "prompt_input_exit" and starting the session "S2" with the source "fork", and the first prompt of the session "S2" is the workflow's notification with the status "failed"$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('three, one finished, two inside a call')
    const fk = await openRecording(w, MOVED)
    const end = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'prompt_input_exit')
    expect(fk.events[end + 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'fork' })
    fire(w, 0, end - 1, yesterdayLocal(10))
    await drainStaging(w)
    fk.run = workflowOf(fk.events, end - 1)
    fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[end + 1]!['session_id']) }
    threeTwoInCall(w)
    const prompt = fk.events.findIndex((e, i) => i > end && e['hook_event_name'] === 'UserPromptSubmit')
    expect(taskNotificationOf(fk.events[prompt]!['prompt'])).toMatchObject({ taskId: fk.run.task, status: 'failed' })
    const at = yesterdayLocal(11)
    fire(w, end, end, at)
    fk.at['exit'] = endMomentOf(w, fk.sessions['S1']!, at)
    placeTranscript(w, end + 1, transcriptRowsOf(fk.sessions['S2']!))
    fk.starts['S2'] = contextOf(fire(w, end + 1, end + 1, at + 1).flatMap((r) => r.stdout))
    const fired = fire(w, end + 2, prompt, at + 2)
    // the first of the fork's events to reach the journal after its start
    expect(fired.filter((r) => r.hooks.length > 0).map((r) => r.line)).toEqual([prompt])
    fk.beside = fired.find((r) => r.line === prompt)!.stdout
    fk.at['notification'] = at + 2 + (prompt - end - 2)
    fk.at['next'] = prompt + 1
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session" and not as finished$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['notification']! + 600))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['state']).not.toBe('closed')
    expect(String(head.facts['noticed_by'])).toContain('reason "prompt_input_exit"')
    // D904: a copy takes nothing: the run's launch stays S1's row, and the
    // read names no session it was moved to.
    expect(head.facts['session']).toBeUndefined()
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ session_id: fk.sessions['S1'] }])
  })

  reg.define(/^an agent that reads the run "r1" sees beside it the client's words, quoted and marked as the client's: the status "failed" and that the workflow could not be resumed$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['notification']! + 600))
    const words = head.facts['client_words'] as Record<string, { text: string; mark: string }> | undefined
    expect(words, JSON.stringify(head.facts)).toBeDefined()
    expect(words!['status']).toEqual({ text: 'failed', mark: CLIENT_WORDS_MARK })
    expect(words!['summary']!.mark).toBe(CLIENT_WORDS_MARK)
    expect(words!['summary']!.text).toMatch(/could not be resumed/)
    expect(words!['said_in']).toBe(fk.sessions['S2'])
  })

  reg.define(/^an agent that reads the run "r1" sees "s1" "ended with a summary" and "s2" and "s3" each "ended without a stop event"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['notification']! + 600)
    expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names['s1'])?.outcome).toBe(OUTCOME_WITH_SUMMARY)
    for (const n of ['s2', 's3']) {
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_NO_STOP)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBe(fk.at['exit'])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a copy, known from its transcript, the workflow's notification then adding the client's words to the run "r1" that had stopped with "S1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy', start: 'seen' })
    expect(String(link!['sign'])).toBe(`its transcript's provenance row names the session ${fk.sessions['S1']!} (the client's word: via "fork")`)
    // linked at its start, before the notification
    expect(Number(link!['at'])).toBeLessThan(fk.at['notification']!)
    // the copy follows nothing: its edge is not walked
    expect(link!['followed']).toBeNull()
    // and the notification added the client's words to the stopped run, said in S2
    const [words] = sql<{ value: string }>(w, 'SELECT value FROM store_config WHERE key = ?', `workflow_client_words:${fk.run!.task}`)
    expect(JSON.parse(words!.value)).toMatchObject({ status: 'failed', session: fk.sessions['S2'] })
    expect(sql(w, 'SELECT unlisted_by FROM workflow_launches WHERE run = ?', fk.run!.run)[0]).toMatchObject({ unlisted_by: expect.stringContaining('prompt_input_exit') })
  })

  // ── the failed notification reopens nothing (D862) ──────────────────

  reg.define(/^a workflow whose run "r1" reads "stopped with its session" after the session "S1" was moved to the background, and the session "S2" forked from it$/, async (w: ForksWorld) => {
    const fk = await openRecording(w, MOVED)
    const end = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'prompt_input_exit')
    fire(w, 0, end - 1, yesterdayLocal(10))
    fk.run = workflowOf(fk.events, end - 1)
    fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[end + 1]!['session_id']) }
    fire(w, end, end, yesterdayLocal(11))
    fk.at['exit'] = endMomentOf(w, fk.sessions['S1']!, yesterdayLocal(11))
    placeTranscript(w, end + 1, transcriptRowsOf(fk.sessions['S2']!))
    fk.starts['S2'] = contextOf(fire(w, end + 1, end + 1, yesterdayLocal(11) + 1).flatMap((r) => r.stdout))
    fk.at['next'] = end + 2
    await drainStaging(w)
    const head = headOf(await readRunAt(w, fk.run.run, yesterdayLocal(11) + 60))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ kind: 'copy', origin: fk.sessions['S1'] })
    fk.snapshot = JSON.stringify(sql(w, 'SELECT * FROM workflow_launches'))
  })

  reg.define(/^the workflow's notification with the status "failed" arrives in the session "S2", the client's next list of what runs in the background in the session "S2" names no task, and the session "S2" ends with the reason "other"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const last = fk.events.length - 1
    expect([fk.events[last]!['hook_event_name'], fk.events[last]!['reason'], fk.events[last]!['session_id']]).toEqual(['SessionEnd', 'other', fk.sessions['S2']])
    const stop = fk.events.findIndex((e, i) => i >= fk.at['next']! && e['hook_event_name'] === 'Stop' && e['session_id'] === fk.sessions['S2'])
    expect(fk.events[stop]!['background_tasks']).toEqual([])
    const prompt = fk.events.findIndex((e, i) => i >= fk.at['next']! && e['hook_event_name'] === 'UserPromptSubmit')
    const fired = fire(w, fk.at['next']!, last, yesterdayLocal(11) + 2)
    fk.beside = fired.find((r) => r.line === prompt)!.stdout
    fk.at['notification'] = yesterdayLocal(11) + 2 + (prompt - fk.at['next']!)
    fk.at['end'] = yesterdayLocal(11) + 2 + (last - fk.at['next']!)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds one run "r1", not reopened, and no second run for that workflow$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const launches = sql<{ run: string; ended_at: number | null; unlisted_at: number | null; unlisted_by: string }>(w, 'SELECT run, ended_at, unlisted_at, unlisted_by FROM workflow_launches')
    expect(launches).toHaveLength(1)
    expect(launches[0]).toMatchObject({ run: fk.run!.run, ended_at: null, unlisted_at: fk.at['exit'] })
    // Not reopened: the whole trace is the exit's one stop.
    expect(launches[0]!.unlisted_by).toBe(unlistedByOfSessionStop(sessionEndNoticer('prompt_input_exit')))
    expect(JSON.stringify(sql(w, 'SELECT * FROM workflow_launches'))).toBe(fk.snapshot)
    expect(sql(w, "SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")).toEqual([{ run: fk.run!.run }])
    expect(sql(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open'")).toEqual([{ n: 1 }])
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped with its session", not "stopped before finishing" and not finished$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['end']! + 600))
    expect(head.facts['state']).toBe(STATE_STOPPED_WITH_SESSION)
    expect(head.facts['state']).not.toBe('stopped before finishing')
    expect(head.facts['state']).not.toBe('closed')
  })

  reg.define(/^a reader of the store by plain SQL finds no line beside a result written for the run "r1"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    // No result closed it: no close row, no ended launch, no client status on it.
    expect(sql(w, 'SELECT ended_at, client_status FROM workflow_launches WHERE run = ?', fk.run!.run)).toEqual([{ ended_at: null, client_status: null }])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
    // The prompt hook put no line beside the notification: it printed nothing.
    expect(contextOf(fk.beside ?? [])).toBe('')
    expect(fk.beside, 'the notification reached the prompt hook').toBeDefined()
  })

  // ── an old install: the branch's start never seen (D888) ────────────

  reg.define(/^an installation whose session-start hook is not wired for the source "fork", and a workflow whose run "r1" has "s2" and "s3" each inside a tool call that has not returned, in the session "S1"$/, async (w: ForksWorld) => {
    const pre = recordedSession(V, BRANCH)
    const { end, start } = branchLines(pre)
    const fk = await openRecording(w, BRANCH, [[String(pre[end]!['session_id']), String(pre[start]!['session_id'])]])
    fk.given = 'old install'
    fire(w, 0, end - 1, yesterdayLocal(10), { oldInstall: true })
    await drainStaging(w)
    fk.run = workflowOf(fk.events, end - 1)
    fk.sessions = { S1: String(fk.events[end]!['session_id']), S2: String(fk.events[start]!['session_id']) }
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
  })

  reg.define(/^the developer types \/branch, the start of the session "S2" reaching none of the journal's hooks, the session "S2" takes a turn of its own, and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    expect(fk.given).toBe('old install')
    const { end, start } = branchLines(fk.events)
    const at = yesterdayLocal(11)
    fire(w, end, end, at, { oldInstall: true })
    expect(fire(w, start, start, at + 1, { oldInstall: true }).flatMap((r) => r.hooks), 'the fork\'s start reached a hook').toEqual([])
    const linking = fk.events.findIndex((e, i) => i > start && e['session_id'] === fk.sessions['S2'] && Array.isArray(e['background_tasks']) && (e['background_tasks'] as Array<{ id: string }>).some((t) => t.id === fk.run!.task))
    expect(fk.events[linking]!['hook_event_name']).toBe('Stop')
    fk.at['linking'] = at + 2 + (linking - start - 1)
    fk.at['turn'] = at + 2
    await afterBranchFires(w, resultLine(fk), { oldInstall: true })
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S2" registered as forked from "S1" at the first of its events that named a subagent or a task of the session "S1", with no start recorded$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const link = forkRowOf(w, fk.sessions['S2']!)
    expect(link).toMatchObject({ origin: fk.sessions['S1'], kind: 'event', start: 'not seen', followed: 1 })
    expect(String(link!['sign'])).toBe(`its event Stop named the task ${fk.run!.task} (its list of background tasks) of session ${fk.sessions['S1']!}`)
    expect(Number(link!['at'])).toBe(fk.at['linking']!)
    const [reg2] = sql<{ started_at: number }>(w, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['S2']!)
    expect(reg2!.started_at).toBe(Number(link!['at']))
    expect(sql(w, "SELECT 1 FROM held_events WHERE session_id = ? AND kind = 'session-start'", fk.sessions['S2']!)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds the turn the session "S2" took before that event kept under the session "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const prompt = fk.events.find((e) => e['session_id'] === fk.sessions['S2'] && e['hook_event_name'] === 'UserPromptSubmit')!
    const rows = sql<{ session_key: string; created_at: number }>(w, "SELECT session_key, created_at FROM nodes WHERE content = ? AND json_extract(metadata_json, '$.role') = 'user'", String(prompt['prompt']))
    expect(rows.map((r) => r.session_key)).toEqual([fk.sessions['S2']])
    expect(rows[0]!.created_at).toBeLessThan(fk.at['linking']!)
  })

  reg.define(/^an agent that reads the run "r1" sees it finished and carried into the session "S2", with each of "s2" and "s3" holding exactly one lane$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const head = headOf(await readRunAt(w, fk.run!.run, fk.at['result']! + 600))
    expect(head.facts['state']).toBe('closed')
    expect((head.facts['carried_into'] as { session: string }).session).toBe(fk.sessions['S2'])
    // D1-3 (D1180): the fork an event linked is no /clear and no /branch: the
    // line beside the result says the run was opened before the session was forked.
    const line = contextOf(fk.beside ?? [])
    expect(line, `the result's hook printed: ${JSON.stringify(fk.beside)}`).toMatch(/, opened at \d{4}-\d\d-\d\dT[\d:.]+Z before this session was forked: /)
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      // D904: one row, registered in S1, moved to S2 by the late link.
      expect(oneLaneOf(w, id).session_id).toBe(fk.sessions['S2'])
      expect((linkOf(w, fk.sessions['S2']!).moved?.lanes ?? []).filter((l) => l.agent === id)).toEqual([{ agent: id, from: fk.sessions['S1'] }])
      expect(laneRowsOf(w, id).map((r) => ({ what: r.what, session: r.session }))).toEqual(recordedLaneOf(fk.events, id))
    }
  })

  // TEST-MADE: the note, through the tools as the branch's agent (its
  // client's process resolving its session), and the /clear: the recorded
  // end and start of a /clear (terminal-clear-with-subagents-running), the
  // branch's id and a new session's put in, under the branch's client.
  reg.define(/^a note the agent of the session "S2" writes through the tools after that event, and a \/clear it types, are stamped with and continue from the session "S2"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const c = fk.clients[fk.sessions['S2']!]!
    const text = 'Note: written in the branch after the event that linked it.'
    const tools = await toolsOf(w, c)
    const r = await callAt(w, 'S2', tools, fk.at['result']! + 30, 'treecontext_insert', { content: text })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    expect(sql(w, "SELECT session_key, json_extract(metadata_json, '$._cc_session_id') AS cc FROM nodes WHERE content = ?", text)).toEqual([{ session_key: fk.sessions['S2'], cc: fk.sessions['S2'] }])
    const s3 = 'f0f0f0f0-0000-4000-8000-00000000c1ea'
    fk.sessions['S3'] = s3
    fk.starts['S3'] = testMadeClear(w, c, fk.sessions['S2']!, s3, fk.at['result']! + 60)
    await drainStaging(w)
    expect(sql(w, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${s3}`)).toEqual([{ value: JSON.stringify(fk.sessions['S2']) }])
    expect(fk.starts['S3']).not.toContain(UNKNOWN_PREDECESSOR.split('\n')[0]!)
  })

  reg.define(/^an agent that reads the session "S2" sees that the journal never saw its start, so the moment of its start, the line it would have been told there and which session its own writes before that event belong to are not known$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['S2']!)
    const f = read['forked_from'] as Record<string, unknown>
    expect(f).toMatchObject({ session: fk.sessions['S1'], kind: 'linked by an event', start: 'not seen by the journal' })
    const said = String(f['not_known'])
    for (const part of ['the moment of its start', 'the line it would have been told there', 'which session its agent\'s own writes before']) expect(said).toContain(part)
  })

  // ── a /resume of the original after a /branch (D894) ────────────────

  // TEST-MADE: no recording holds it; the client's resume start as recorded
  // in terminal-clear-stop-restart (2.1.327), the original's session id put
  // in, under the client the original and its branch share.
  reg.define(/^the developer resumes the session "S1" with \/resume on its id$/, async (w: ForksWorld) => {
    const fk = await carriedIntoBranch(w, BRANCH)
    const events = recordedSession(RESUMED.version, RESUMED.file)
    const resume = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'resume')
    expect(resume).toBeGreaterThan(0)
    fk.snapshot = JSON.stringify(sql(w, 'SELECT agent_id, stopped_at, ended, noticed_at FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', fk.run!.run))
    const at = lastFired(fk) + 60
    fk.starts['S1'] = contextOf(replayPerSession(w, events, { [String(events[resume]!['session_id'])]: fk.clients[fk.sessions['S1']!]! }, { lines: (l) => l === resume, env: clockAt(at), sessionId: fk.sessions['S1']! }).flatMap((r) => r.stdout))
    fk.at['resume'] = at
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the run "r1" sees "s2" and "s3" each "not yet ended", none settled or retired at the resume, and the run carried into the session "S2"$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['resume']! + 60)
    const head = headOf(read)
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === fk.run!.names[n])?.outcome, n).toBe(OUTCOME_LIVE)
      expect(lanesOf(read).find((l) => l.agent_id === fk.run!.names[n])?.settledAt, n).toBeNull()
    }
    expect(head.facts['carried_into']).toEqual({ session: fk.sessions['S2'], by: 'a branch' })
    expect(JSON.stringify(sql(w, 'SELECT agent_id, stopped_at, ended, noticed_at FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', fk.run!.run))).toBe(fk.snapshot)
  })

  reg.define(/^the context the session-start hook emits for the resumed session "S1" carries one line saying the run "r1" went with the branch "S2"$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const lines = (fk.starts['S1'] ?? '').split('\n').filter((l) => l.includes(`"${fk.run!.run}"`) && l.includes(`went with the branch ${fk.sessions['S2']!}`))
    expect(lines, fk.starts['S1']).toHaveLength(1)
  })

  // ── a /clear in a copy (D892) ────────────────────────────────────────

  // terminal-fork-session-flag; the chapter summary "c1" is TEST-MADE,
  // written through the tools by S1's agent.
  reg.define(/^a session "S1" with the chapter summary "c1" in the journal, and the session "S2" forked from it as a copy with no chapter summary of its own$/, async (w: ForksWorld) => {
    const fk = await flagUpToCopy(w)
    const start = copyStart(fk)
    fire(w, 0, start - 2, yesterdayLocal(10))
    const tools = await toolsOf(w, fk.clients[fk.sessions['S1']!]!)
    fk.notes = { c1: 'Chapter c1: the echo probe answered one; next, fork it.' }
    const r = await callAt(w, 'S1', tools, yesterdayLocal(10) + start, 'treecontext_insert', { content: fk.notes['c1'], metadata: { next_session: true } })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    fk.notes['c1-id'] = sql<{ node_id: string }>(w, 'SELECT node_id FROM nodes WHERE content = ?', fk.notes['c1']!)[0]!.node_id
    fire(w, start - 1, start - 1, yesterdayLocal(10) + start + 1)
    await copyStarts(w)
    const stop = fk.events.findIndex((e, i) => i > start && e['session_id'] === fk.sessions['S2'] && e['hook_event_name'] === 'Stop')
    await linesFire(w, start + 1, stop, yesterdayLocal(11) + 1)
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
    expect(sql(w, "SELECT node_id FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.next_session') = 1", fk.sessions['S2']!)).toEqual([])
  })

  reg.define(/^the developer types \/clear in the session "S2" and the agent of the new session writes a chapter summary naming nothing to supersede$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const c = fk.clients[fk.sessions['S2']!]!
    const s3 = 'f0f0f0f0-0000-4000-8000-00000000c1eb'
    fk.sessions['S3'] = s3
    const at = lastFired(fk) + 60
    fk.starts['S3'] = testMadeClear(w, c, fk.sessions['S2']!, s3, at)
    await drainStaging(w)
    // The control for the Then: the packet this chain gets at this moment
    // with nothing put in place of buildClearPacket's own line.
    fk.notes = { ...fk.notes, plain: plainClearPacketOf(w, [s3, fk.sessions['S2']!]) }
    const tools = await toolsOf(w, c)
    const r = await callAt(w, 'S3', tools, at + 30, 'treecontext_insert', { content: 'Chapter: the copy goes on from its /clear.', metadata: { next_session: true } })
    expect(r['stored'], JSON.stringify(r)).not.toBe(false)
    expect(sql(w, 'SELECT session_key FROM nodes WHERE content = ?', 'Chapter: the copy goes on from its /clear.')).toEqual([{ session_key: s3 }])
  })

  reg.define(/^the packet handed to the new session's agent says the session is a copy of "S1" made at the moment of the fork, names the chapter summary "c1" by its id, says how to read it, and does not say that no chapter summary exists$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const packet = fk.starts['S3'] ?? ''
    const link = forkRowOf(w, fk.sessions['S2']!)!
    const line = packet.split('\n').find((l) => l.includes(`a copy of session ${fk.sessions['S1']!}`))
    expect(line, packet).toBeDefined()
    expect(line).toContain(`made at ${new Date(Number(link['at']) * 1000).toISOString()}`)
    expect(line).toContain(fk.notes!['c1-id'])
    expect(line).toContain(`treecontext_export and node_id "${fk.notes!['c1-id']}"`)
    // The packet this chain got at the /clear without the copy's pointer
    // says that no chapter summary exists (checkpoints.ts buildClearPacket,
    // read then with nothing in place of that line): the line replaced.
    const plain = fk.notes!['plain']!
    const said = plain.split('\n').find((l) => l.startsWith('No chapter summary'))
    expect(said, plain).toBeDefined()
    expect(packet).not.toContain(said!.split(';')[0]!)
  })

  reg.define(/^a reader of the store by plain SQL finds the chapter summary "c1" still live$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const [row] = sql<{ next: number | null; status: string | null; superseded: string | null }>(w, "SELECT json_extract(metadata_json, '$.next_session') AS next, json_extract(metadata_json, '$.status') AS status, json_extract(metadata_json, '$.superseded_by') AS superseded FROM nodes WHERE node_id = ?", fk.notes!['c1-id']!)
    expect(row, 'c1 is in the store').toBeDefined()
    expect(row!.next).toBe(1)
    expect(row!.status).not.toBe('superseded')
    expect(row!.superseded).toBeNull()
  })
}

// ── a session holding a worker's ticket (D888) ──────────────────────────

/** workflow-1-subagent-1-worker (2.1.330): the main session to the
 *  subagent's starting call (lines 1 to 12); the worker the call ran,
 *  registered by the ticket door's library call (the stand-in for
 *  `treecontext run`'s registration, registerThroughLibrary), its ticket
 *  minted for that registration; the recorded worker session (lines 13 to
 *  18) replayed with that ticket and lane in its environment, as the door
 *  hands them to the child, under a client of its own. */
const workerDefiner = (reg: Registry<ForksWorld>): void => {
  reg.define(/^a workflow subagent that runs one worker through treecontext run$/, async (w: ForksWorld) => {
    const fk = await openRecording(w, WORKER)
    const main = String(fk.events[0]!['session_id'])
    const worker = String(fk.events.find((e) => e['session_id'] !== main)!['session_id'])
    const first = fk.events.findIndex((e) => e['session_id'] === worker)
    fire(w, 0, first - 1, yesterdayLocal(10))
    await drainStaging(w)
    fk.sessions = { S1: main, worker }
    const fields = { run: 'wfw1a', noKey: true, role: 'probe-worker', parent: { id: main }, mintedAt: yesterdayLocal(10) + first }
    const leg = await registerThroughLibrary(w as never, 'worker', {
      door: 'library', ticket: { parent: fields.parent, run: fields.run, key: null, role: fields.role, mintedAt: fields.mintedAt }, process: liveProcess(),
    })
    fk.notes = { lane: leg.sessionId, ticket: mintTicket(fields) }
    expect(String(fk.events[first + 2]!['prompt'] ?? fk.events.find((e) => e['session_id'] === worker && e['hook_event_name'] === 'UserPromptSubmit')!['prompt'])).toContain('worker of the run "wfw1a"')
  })

  reg.define(/^the worker's session runs and ends, its start (seen by the journal|never reaching the journal)$/, async (w: ForksWorld, start: unknown) => {
    const fk = fkOf(w)
    const worker = fk.sessions['worker']!
    const lines = fk.events.flatMap((e, i) => (e['session_id'] === worker ? [i] : []))
    expect(fk.events[lines.at(-1)!]!['hook_event_name']).toBe('SessionEnd')
    const startLine = lines.find((i) => fk.events[i]!['hook_event_name'] === 'SessionStart')!
    const env = { ...clockAt(yesterdayLocal(11)), TREECONTEXT_TICKET: fk.notes!['ticket']!, TREECONTEXT_WORKER_SESSION: fk.notes!['lane']! }
    const fired = replayPerSession(w, fk.events, fk.clients, { lines: (l) => lines.includes(l) && (start === 'seen by the journal' || l !== startLine), env })
    expect(fired.some((r) => r.line === startLine), 'the start reached the journal as the row says').toBe(start === 'seen by the journal')
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the worker's session sees it as the worker of its run and not as a fork$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readSession(w, fk.sessions['worker']!)
    expect(read['state']).toBe('worker')
    expect(read['worker']).toMatchObject({ lane: fk.notes!['lane'], run: 'wfw1a', role: 'probe-worker' })
    expect(read['forked_from']).toBeUndefined()
    expect(forkRowOf(w, fk.sessions['worker']!)).toBeNull()
    // no self registration of its own, never a fork's
    expect(sql(w, "SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''", fk.sessions['worker']!)).toEqual([])
  })
}

// ── fx9: two recordings of a script-typed session (D1223), client 2.1.332 ──
//
// `clear-then-branch-with-workflow-running` (drive/scenarios/r-clear-branch.py):
// a workflow of 3, /clear while two subagents are inside a call, /branch typed
// in the new session; the two stops and the result arrive under the branch.
// `fork-session-copy-exit-while-workflow-running`
// (drive/scenarios/r-copy-exit.py): a copy made with `claude --resume
// <original> --fork-session`, /exit typed in it while the original's workflow
// runs. Replay as the other fork rows: each recorded session's hooks under a
// client stand-in (all of a /clear and /branch under one, the copy under its
// own).

const V2 = '2.1.332'
const CLEAR_BRANCH = 'clear-then-branch-with-workflow-running.ndjson'
const COPY_EXIT = 'fork-session-copy-exit-while-workflow-running.ndjson'

const fx9Definer = (reg: Registry<ForksWorld>): void => {
  // The recording up to the line before the /branch's end: S1 launches the
  // workflow, /clear starts S2, "s2" and "s3" are inside their calls.
  reg.define(/^a workflow whose run "r1" was launched in the session "S1" and has "s2" and "s3" "not yet ended" after a \/clear started the session "S2"$/, async (w: ForksWorld) => {
    const pre = recordedSession(V2, CLEAR_BRANCH)
    const { end, start } = branchLines(pre)
    const fk = await openRecording(w, CLEAR_BRANCH, [[...new Set(pre.map((e) => String(e['session_id'])))]], V2)
    // the line before the branch's end is the /clear's start, in S2
    expect(pre[end - 1]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear', session_id: pre[end]!['session_id'] })
    expect(pre[end - 2]).toMatchObject({ hook_event_name: 'SessionEnd', reason: 'clear', session_id: pre[0]!['session_id'] })
    fire(w, 0, end - 1, yesterdayLocal(10))
    await drainStaging(w)
    fk.run = workflowOf(fk.events, end - 1)
    fk.sessions = { S1: String(pre[0]!['session_id']), S2: String(pre[end]!['session_id']), S3: String(pre[start]!['session_id']) }
    expect(new Set(Object.values(fk.sessions)).size).toBe(3)
    expect(sql(w, 'SELECT session_id, ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run.run)).toEqual([{ session_id: fk.sessions['S1'], ended_at: null, unlisted_at: null }])
    expect(sql(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? AND stopped_at IS NOT NULL', fk.run.run)).toEqual([{ agent_id: fk.run.names['s1'] }])
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
  })

  reg.define(/^the developer types \/branch in the session "S2", starting the session "S3", and "s2" and "s3" stop under the session "S3" and the workflow's result arrives there$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const { end, start } = branchLines(fk.events)
    expect(fk.events[end]).toMatchObject({ session_id: fk.sessions['S2'], reason: 'resume' })
    expect(fk.events[start]!['session_id']).toBe(fk.sessions['S3'])
    for (const n of ['s2', 's3']) {
      const stop = fk.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === fk.run!.names[n])
      expect(fk.events[stop]!['session_id'], `${n} stops under S3`).toBe(fk.sessions['S3'])
    }
    const result = resultLine(fk)
    expect(fk.events[result]!['session_id']).toBe(fk.sessions['S3'])
    await branchFires(w, { started: 'S3' })
    await afterBranchFires(w, result)
  })

  reg.define(/^the context the session-start hook emits for the session "S3" carries the line of the run "r1", still open, with 2 not yet ended$/, (w: ForksWorld) => {
    const fk = fkOf(w)
    const line = openRunLine(fk.starts['S3'] ?? '', fk.run!.run)
    expect(line, `the branch's start names no run "${fk.run!.run}":\n${fk.starts['S3']}`).toBeDefined()
    expect(line).toContain(', still open: 3 subagents, 1 ended, 2 not yet ended')
  })

  reg.define(/^an agent that reads the run "r1" sees it finished, with each of "s2" and "s3" holding exactly one lane$/, async (w: ForksWorld) => {
    const fk = fkOf(w)
    const read = await readRunAt(w, fk.run!.run, fk.at['result']! + 600)
    expect(headOf(read).facts['state']).toBe('closed')
    for (const n of ['s2', 's3']) {
      const id = fk.run!.names[n]!
      oneLaneOf(w, id)
      expect(lanesOf(read).filter((l) => l.agent_id === id), `${n} in the read`).toHaveLength(1)
      expect(lanesOf(read).find((l) => l.agent_id === id)?.outcome, n).toBe(OUTCOME_WITH_SUMMARY)
      expect(laneRowsOf(w, id).map((r) => ({ what: r.what, session: r.session })), `${n}'s rows`).toEqual(recordedLaneOf(fk.events, id))
      expect(laneRowsOf(w, id).map((r) => r.what), n).toEqual(['Tool: Bash', 'Tool: SubagentHandback', 'summary'])
    }
  })

  // ── a copy exited by the developer (D866) ───────────────────────────

  // The recording up to the copy's start; the copy's transcript is the
  // committed projection of the client's own (2.1.332/transcripts).
  reg.define(/^the session "S2" is exited by the developer, the client giving the reason "prompt_input_exit"$/, async (w: ForksWorld) => {
    expect(w.fk?.given).toBe('a copy of S1, two not yet ended')
    const fk = await openRecording(w, COPY_EXIT, [], V2)
    const start = copyStart(fk)
    fire(w, 0, start - 1, yesterdayLocal(10))
    await drainStaging(w)
    fk.run = workflowOf(fk.events, start - 1)
    fk.sessions = { S1: String(fk.events[0]!['session_id']), S2: String(fk.events[start]!['session_id']) }
    expect(fk.clients[fk.sessions['S1']!]).not.toBe(fk.clients[fk.sessions['S2']!])
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', fk.run.run)).toEqual([{ ended_at: null, unlisted_at: null }])
    await copyStarts(w)
    expect(forkRowOf(w, fk.sessions['S2']!)).toMatchObject({ origin: fk.sessions['S1'], kind: 'copy' })
    for (const n of ['s2', 's3']) expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', fk.run.names[n]!), n).toEqual([{ stopped_at: null, ended: null }])
    fk.snapshot = snapshotOf(w, fk.sessions['S1']!)
    // the copy's own lines up to its exit, the original sending nothing between
    const end = fk.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['session_id'] === fk.sessions['S2'])
    expect(fk.events[end]!['reason']).toBe('prompt_input_exit')
    expect(fk.events.slice(start, end + 1).every((e) => e['session_id'] === fk.sessions['S2']), 'only the copy speaks until its exit').toBe(true)
    await linesFire(w, start + 1, end, fk.at['start']! + 1)
    fk.at['ended'] = endMomentOf(w, fk.sessions['S2']!, fk.at['start']! + 1 + (end - (start + 1)))
    fk.at['next'] = end + 1
  })
}
