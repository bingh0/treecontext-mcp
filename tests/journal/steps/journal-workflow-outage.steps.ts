/**
 * journal-workflow-continuity, unit 9: a workflow when the journal cannot
 * write its store for a while (D564, D565, D588), an agent's own write then
 * (D587), and a finished run's captured tool calls moved out to make room
 * (D579, D645, D592). Composed into the feature's definer beside
 * journal-workflow-continuity.steps.ts.
 *
 * The client's events are the recordings' (tests/fixtures/claude-code-hooks,
 * 2.1.328), replayed through the real hooks one process each; the condition
 * is the scenario's Given, made by the test:
 *  - "the journal can save nothing, its store locked": another process
 *    holds the store's write lock (tests/helpers/store-write-locker.cjs,
 *    which proves the lock with a writer of its own before it says so);
 *  - "events lost": the ledger the hooks keep waiting events in cannot be
 *    written, both places a hook tries (beside the store and in the temp
 *    directory), so the hook cannot keep the event; the gap ledger beside
 *    it stays writable, so the hook can say what it lost;
 *  - "a store over its size budget" and "near the number of entries it
 *    keeps": the store opened for the sweep with a byte budget or an entry
 *    count just under what it holds, as the config file's `retention` keys
 *    set them (D688).
 * The scenarios' names for things are the recordings' (the scenario's "r1"
 * is the run the recording's launch opened, "s2" the second subagent it
 * started), and the scenarios' clock times (10:02, 10:07, 11:00) are
 * the moments the hooks received the events the scenario names: a hook
 * reads the wall clock, so a test cannot set it, and each is read back
 * within the window of the hook process that received it.
 */
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import type { Client } from '@modelcontextprotocol/client'
import { type Registry } from 'gherkin-node-test/vitest'
import { TS_ROOT } from '../proc.js'
import { localMoment } from '../run-world.js'
import { type CaptureWorld, openCaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, type ReplayedEvent } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { FlatStore } from '../../../src/flat-store.js'
import { IngestionLoop } from '../../../src/server/ingestion.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { ledgerPaths } from '../../../src/hooks/gap-ledger.js'
import { HELD_PENDING_DIR, DOOR_EVENT_KIND } from '../../../src/persistence/held-events.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { WORKFLOW_SUBAGENT_START_LINE } from '../../../src/hooks/subagent-start.js'
import { UNAVAILABLE_RESULT_LINE } from '../../../src/hooks/workflow-result.js'
import { ARCHIVED_RUN_KEY } from '../../../src/run-kinds.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { readRunByStep } from './journal-workflow-continuity-run-by.steps.js'
import { MOMENT_SLACK_S } from '../../helpers/platform.js'

type Events = Array<Record<string, unknown>>

const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href

/** A moment the scenario names, on yesterday's date (localMoment), and the
 *  check that a moment the store holds is the one the hook was given: the
 *  clock runs on at the real pace from the receipt, so within the shared
 *  slack (MOMENT_SLACK_S). The slack stays here, where the other tests that
 *  name a moment freeze the hook clock (D1713): these hooks meet a locked
 *  store, and a hook waits on a lock until its deadline by Date.now, so a
 *  frozen clock would keep it waiting for as long as the lock is held. */
export const at = (hhmm: string): number => localMoment(`${hhmm}:00`, 1)
export const expectMoment = (got: number, want: number, what: string): void => {
  expect(got, `${what}: ${new Date(got * 1000).toISOString()} for ${new Date(want * 1000).toISOString()}`).toBeGreaterThanOrEqual(want - 0.001)
  expect(got, what).toBeLessThan(want + MOMENT_SLACK_S)
}
/** Each line's moment on a clock running through two named moments: the
 *  line `i0` at `t0` and the line `i1` at `t1`, the others in step. */
export const clockThrough = (lines: readonly number[], i0: number, t0: number, i1: number, t1: number): ((line: number) => number) => {
  const step = (t1 - t0) / Math.max(1, lines.indexOf(i1) - lines.indexOf(i0))
  return (line) => t0 + (lines.indexOf(line) - lines.indexOf(i0)) * step
}
/** One event the client sent, as fired: its line, its name, its agent, what
 *  the hook printed, and the window of the hook process that received it. */
export interface Fired { line: number; event: string; agent: string | null; stdout: string; from: number; to: number; lost: boolean; clock: number | null }

export interface WorkflowOutageWorld extends CaptureWorld {
  wo?: {
    events: Events
    file: string
    run: string
    task: string
    /** The locker process, while the store cannot be written. */
    locker: ChildProcess | null
    /** Every event fired, in order. */
    fired: Fired[]
    /** The line of the first event the outage met, and of the result. */
    outageFrom: number
    resultLine: number
    /** The agent ids in start order. */
    agents: string[]
    /** What the summaries read at the moment the line was put together. */
    summariesAtLine?: Array<{ agent: string; content: string }>
    /** The sweep's options and what the Given recorded before it. */
    sweep?: { maxStoreBytes?: number; maxAutoEntries?: number }
    callsBefore?: Array<{ node_id: string; content: string; created_at: number; metadata: Record<string, unknown> }>
    older?: Array<{ session: string; auto: string[]; curated: string[] }>
    archiveName?: string
    /** D587: the two replies and the second write's window. */
    replies?: Array<Record<string, unknown> & { isError?: boolean }>
    secondAt?: [number, number]
    kindMeta?: Record<string, unknown>
    /** D588: the next session's packet. */
    packet?: string
    runRead?: Record<string, unknown>
    /** The hook clock each line is fired at, where the scenario names times. */
    clock?: (line: number) => number | null
    unlockedAt?: number
    archivePath?: string
  }
}

const RECORDINGS: Record<number, string> = { 1: 'workflow-1-subagent-1-call.ndjson', 2: 'workflow-named-agent-type.ndjson', 3: 'workflow-3-subagents-2-calls.ndjson' }

export const rowsOf = (dbPath: string, sql: string, ...args: Array<string | number>): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try { return db.prepare(sql).all(...args) as Array<Record<string, unknown>> } finally { db.close() }
}

/** The events Claude Code's hooks block wires (install's block): the rest
 *  reach no hook of treecontext's. */
export const WIRED = new Set(['SessionStart', 'PreCompact', 'PostCompact', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'SessionEnd', 'StopFailure'])

/** A recorded workflow session, its launch and its result found in it. */
export async function openWorkflow(w: WorkflowOutageWorld, subagents: number): Promise<NonNullable<WorkflowOutageWorld['wo']>> {
  const file = RECORDINGS[subagents]
  expect(file, `no recording holds a workflow of ${subagents} subagents`).toBeDefined()
  await openCaptureWorld(w)
  const events = recordedSession('2.1.328', file!)
  const launchLine = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
  const launch = workflowLaunchOf(events[launchLine]!['tool_name'], events[launchLine]!['tool_response'])!
  const resultLine = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(resultLine).toBeGreaterThan(launchLine)
  const agents = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))]
  expect(agents).toHaveLength(subagents)
  w.wo = { events, file: file!, run: launch.run, task: launch.taskId!, locker: null, fired: [], outageFrom: launchLine + 1, resultLine, agents }
  return w.wo
}

/** Fire recorded lines, one hook process each, recording each one's window. */
export function fire(w: WorkflowOutageWorld, lines: number[], opts: { lost?: (line: number) => boolean; sessionId?: string; clock?: (line: number) => number | null; env?: Record<string, string> } = {}): Fired[] {
  const wo = w.wo!
  const out: Fired[] = []
  for (const line of lines) {
    const e = wo.events[line]!
    const lost = opts.lost?.(line) ?? false
    if (lost) blockWaitingLedger(w, true)
    const from = Date.now() / 1000
    // The hook's clock, where the scenario names the moment (D653's
    // tests/helpers/hook-clock.mjs): Date.now reads it from the event's receipt.
    const clock = opts.clock?.(line) ?? null
    const r: ReplayedEvent[] = replayRecordedSession(w, wo.events, {
      lines: (l) => l === line, ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
      ...(clock !== null ? { env: { NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(clock), ...opts.env } } : opts.env ? { env: opts.env } : {}),
    })
    const to = Date.now() / 1000
    if (lost) blockWaitingLedger(w, false)
    const f: Fired = { line, event: String(e['hook_event_name']), agent: typeof e['agent_id'] === 'string' ? e['agent_id'] : null, stdout: r.map((x) => x.stdout.join('')).join(''), from, to, lost, clock }
    out.push(f)
    wo.fired.push(f)
  }
  return out
}

/** The places a hook keeps a waiting event in made unwritable, in both
 *  places a hook tries, or let go: a pending directory already holding the
 *  events that waited before is made read-only, each session's directory
 *  in it too (their files kept), and a place with no pending directory yet
 *  gets a file where the directory would be. */
export function blockWaitingLedger(w: WorkflowOutageWorld, block: boolean): void {
  for (const p of ledgerPaths(w.dbPath!, HELD_PENDING_DIR)) {
    if (block) {
      if (isDir(p)) {
        for (const s of readdirSync(p)) { try { readOnlyDir(join(p, s), true) } catch { /* gone */ } }
        readOnlyDir(p, true)
      } else writeFileSync(p, '')
    } else if (isDir(p)) {
      readOnlyDir(p, false)
      for (const s of readdirSync(p)) { try { readOnlyDir(join(p, s), false) } catch { /* gone */ } }
    } else if (existsSync(p)) rmSync(p, { force: true })
  }
  if (block) w.defer(() => { for (const p of ledgerPaths(w.dbPath!, HELD_PENDING_DIR)) { try { if (isDir(p)) blockWaitingLedger(w, false); else rmSync(p, { force: true }) } catch { /* gone */ } } })
}
const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

/** A directory in which nothing new can be made, its files kept as they
 *  are, or let go. POSIX: mode 0500 and back to 0700. Windows: chmod sets
 *  only the read-only attribute, which never stops a file being made in a
 *  directory, so a deny entry for writing (W: add a file, add a directory)
 *  is put in the directory's ACL for everyone, inherited by the
 *  directories under it and not by files (as the mode leaves a file's own
 *  writes alone), and taken out again; icacls ships with Windows. */
function readOnlyDir(dir: string, readOnly: boolean): void {
  if (process.platform !== 'win32') { chmodSync(dir, readOnly ? 0o500 : 0o700); return }
  execFileSync('icacls', readOnly ? [dir, '/deny', '*S-1-1-0:(CI)(W)'] : [dir, '/remove:d', '*S-1-1-0'], { stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Another process holds the store's write lock: nothing can write it, and
 *  readers read on (the lock proved by the helper itself). */
export async function lockWrites(w: WorkflowOutageWorld): Promise<void> {
  const locker = spawn(process.execPath, [join(TS_ROOT, 'tests', 'helpers', 'store-write-locker.cjs'), w.dbPath!], { stdio: ['ignore', 'pipe', 'inherit'] })
  w.defer(() => { try { locker.kill('SIGKILL') } catch { /* gone */ } })
  let seen = ''
  await new Promise<void>((resolve, reject) => {
    const bail = setTimeout(() => reject(new Error(`the locker never locked: ${seen}`)), 20_000)
    locker.stdout!.on('data', (c: Buffer) => { seen += c.toString(); if (/locked \d+/.test(seen)) { clearTimeout(bail); resolve() } })
    locker.once('exit', (code) => { clearTimeout(bail); reject(new Error(`the locker exited ${code}: ${seen}`)) })
  })
  w.wo!.locker = locker
}

export async function unlock(w: WorkflowOutageWorld): Promise<void> {
  const locker = w.wo!.locker
  if (locker === null) return
  if (locker.exitCode === null && locker.signalCode === null) {
    const gone = new Promise<void>((resolve) => locker.once('exit', () => resolve()))
    locker.kill('SIGKILL')
    await gone
  }
  w.wo!.locker = null
}

/** This build's drain over the store, as a serving process runs it: the
 *  gap ledger's records, the waiting events replayed, the staged rows. */
export async function drain(dbPath: string): Promise<void> {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
  try {
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: dbPath, hookGapGraceMs: 0 })
    for (let i = 0; i < 20 && store.store.countUnprocessedStaging() > 0; i++) await loop.ingestBatch()
    await loop.ingestBatch()
    await loop.ingestBatch()
  } finally { await store.close() }
}

export const wiredLines = (wo: NonNullable<WorkflowOutageWorld['wo']>, from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, i) => from + i).filter((l) => WIRED.has(String(wo.events[l]!['hook_event_name'])))

export const contextOf = (stdout: string): string | null => {
  const t = stdout.trim()
  if (t === '') return null
  return ((JSON.parse(t) as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext) ?? null
}

/** The door-event marks the drain wrote for the events it replayed, by the
 *  agent and hook each names, with their moments. */
export const replayedMarks = (dbPath: string): Array<{ agent: string | null; event: string; at: number; replayedAt: number }> =>
  rowsOf(dbPath, `SELECT agent_id, payload, received_at, cut FROM held_events WHERE kind = ? ORDER BY id`, DOOR_EVENT_KIND).map((r) => ({
    agent: (r['agent_id'] as string | null) ?? null,
    event: String((JSON.parse(String(r['payload'])) as Record<string, unknown>)['hook_event_name']),
    at: Number(r['received_at']),
    replayedAt: Number((JSON.parse(String(r['cut'])) as Record<string, unknown>)['replayed_at']),
  }))

/** Every event of the outage that was not lost is written, once, with the
 *  moment its hook received it, and was written only once the store could
 *  be written again (held outside the store until then). */
export function expectHeldThenWritten(w: WorkflowOutageWorld, unlockedAt: number): void {
  const wo = w.wo!
  // the events fired while the store could not be written, and not lost
  const held = wo.fired.filter((f) => f.line >= wo.outageFrom && !f.lost && WIRED.has(f.event) && f.to < unlockedAt)
  const marks = replayedMarks(w.dbPath!)
  expect(held.length).toBeGreaterThan(0)
  // one mark per held event, in order, each at its own moment
  const ours = marks.slice(marks.length - held.length)
  expect(ours.map((m) => [m.event, m.agent]), `the replayed events are the held ones, in order: ${JSON.stringify(ours.map((m) => [m.event, m.agent]))} vs ${JSON.stringify(held.map((f) => [f.event, f.agent, f.stdout]))}`).toEqual(held.map((f) => [f.event, f.agent]))
  ours.forEach((m, i) => {
    within(m.at, held[i]!, `${held[i]!.event}: its moment`)
    expect(m.replayedAt, `${held[i]!.event} was written before the store could be`).toBeGreaterThanOrEqual(unlockedAt)
  })
  // and what each wrote carries that moment: a subagent's call by its id,
  // a start's registration, a stop's summary
  for (const f of held) {
    const e = wo.events[f.line]!
    if (f.event === 'PostToolUse' && typeof e['tool_use_id'] === 'string') {
      const rows = rowsOf(w.dbPath!, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", e['tool_use_id'])
      expect(rows, `the call ${String(e['tool_use_id'])}`).toHaveLength(1)
      within(Number(rows[0]!['created_at']), f, f.event)
    }
    if (f.event === 'SubagentStart') {
      const reg = rowsOf(w.dbPath!, 'SELECT started_at FROM session_registry WHERE agent_id = ?', String(e['agent_id']))
      expect(reg, `the start of ${String(e['agent_id'])}`).toHaveLength(1)
      within(Number(reg[0]!['started_at']), f, f.event)
    }
    if (f.event === 'SubagentStop') {
      const sum = rowsOf(w.dbPath!, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", String(e['agent_id']))
      expect(sum, `the summary of ${String(e['agent_id'])}`).toHaveLength(1)
      within(Number(sum[0]!['created_at']), f, f.event)
    }
  }
}

/** A moment the store holds for a fired event: the clock it was given,
 *  else inside the window of the hook process that received it. */
const within = (got: number, f: Fired, what: string): void => {
  if (f.clock !== null) { expectMoment(got, f.clock, what); return }
  expect(got, what).toBeGreaterThanOrEqual(f.from - 0.001)
  expect(got, what).toBeLessThanOrEqual(f.to + 0.001)
}

/** The subagents' summaries in the store now, by agent. */
export const summariesNow = (w: WorkflowOutageWorld): Array<{ agent: string; content: string }> =>
  rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$.run') = ? ORDER BY created_at", w.wo!.run)
    .map((r) => ({ agent: String(r['agent']), content: String(r['content']) }))

/** The capture-gap rows filed in a subagent's lane. */
export const gapsOfLane = (w: WorkflowOutageWorld, agent: string): Array<Record<string, unknown>> =>
  rowsOf(w.dbPath!, "SELECT content, json_extract(metadata_json, '$.gap_from') AS gap_from, json_extract(metadata_json, '$.gap_to') AS gap_to, json_extract(metadata_json, '$.gap_events') AS gap_events, json_extract(metadata_json, '$.outage') AS outage FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' AND json_extract(metadata_json, '$.agent_id') = ?", agent)

// ── D587 ────────────────────────────────────────────────────────────────

/** How each kind is written through the tools (the protocol's words). */
const KIND_META: Record<string, Record<string, unknown>> = {
  note: {},
  bookmark: { kind: 'bookmark' },
  'chapter summary': { next_session: true },
  checkpoint: { kind: 'checkpoint', run: 'login', key: 'login-form' },
}

async function writeThroughTools(client: Client, content: string, metadata: Record<string, unknown>): Promise<Record<string, unknown> & { isError?: boolean }> {
  const res = await client.callTool({ name: 'treecontext_insert', arguments: { content, ...(Object.keys(metadata).length > 0 ? { metadata } : {}) } }) as { isError?: boolean; content: Array<{ text: string }> }
  let body: Record<string, unknown>
  try { body = JSON.parse(res.content[0]!.text) as Record<string, unknown> } catch { body = { text: res.content[0]!.text } }
  return { ...body, ...(res.isError ? { isError: true } : {}) }
}

// ── The store making room ───────────────────────────────────────────────

/** The run's captured tool calls in the store, whole. */
export const runCalls = (w: WorkflowOutageWorld, run: string): Array<{ node_id: string; content: string; created_at: number; metadata: Record<string, unknown> }> =>
  (rowsOf(w.dbPath!, "SELECT node_id, content, created_at, metadata_json FROM nodes WHERE source_label = 'auto-capture' AND json_extract(metadata_json, '$._writer_run') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL ORDER BY node_id", run))
    .map((r) => ({ node_id: String(r['node_id']), content: decode(r['content']), created_at: Number(r['created_at']), metadata: JSON.parse(String(r['metadata_json'])) as Record<string, unknown> }))

const decode = (v: unknown): string => decodeContent(v as string | Buffer | null)

export const tombstonesOf = (w: WorkflowOutageWorld, run: string): Array<{ content: string; path: string; entries: number }> =>
  rowsOf(w.dbPath!, `SELECT content, json_extract(metadata_json, '$._archive_path') AS path, json_extract(metadata_json, '$._archive_entries') AS entries FROM nodes WHERE json_extract(metadata_json, '$.${ARCHIVED_RUN_KEY}') = ?`, run)
    .map((r) => ({ content: String(r['content']), path: String(r['path']), entries: Number(r['entries']) }))

/** A whole recorded workflow session, replayed and drained. */
export async function recordedRun(w: WorkflowOutageWorld, subagents: number): Promise<void> {
  const wo = await openWorkflow(w, subagents)
  fire(w, wiredLines(wo, 0, wo.events.length))
  await drain(w.dbPath!)
  expect(runCalls(w, wo.run).length, 'the run captured no tool call').toBeGreaterThan(0)
}

/** The auto-captured entries the valve counts (none protected). */
export const autoEntries = (w: WorkflowOutageWorld): number =>
  Number(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE source_label = 'auto-capture' AND decay_exempt = 0 AND read_only = 0 AND COALESCE(json_extract(metadata_json, '$.next_session'), 0) != 1 AND COALESCE(json_extract(metadata_json, '$.status'), '') != 'active'")[0]!['n'])

async function readRun(w: WorkflowOutageWorld): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: w.wo!.run } }))
  return reply['run_read'] as Record<string, unknown>
}

export const workflowOutageDefiner = (reg: Registry<WorkflowOutageWorld>): void => {
  // ── D564: an outage the workflow rides out ──────────────────────────

  reg.define(/^a workflow of (1) subagent that starts and runs while for (1) minute the journal can save nothing, its store locked$/, async (w: WorkflowOutageWorld, n: unknown, minutes: unknown) => {
    const wo = await openWorkflow(w, Number(n))
    // The hook's clock: the outage's first event at 10:00, its last (the
    // subagents' stops, the When's) as many minutes and five seconds later,
    // the events between in step; before it the session from 09:58, after
    // it the result a minute on.
    const all = wiredLines(wo, 0, wo.events.length)
    const outage = wiredLines(wo, wo.outageFrom, wo.resultLine)
    const inOutage = clockThrough(outage, outage[0]!, at('10:00'), outage[outage.length - 1]!, at('10:00') + Number(minutes) * 60 + 5)
    wo.clock = (l) => (l < wo.outageFrom ? at('09:58') + all.indexOf(l) : l < wo.resultLine ? inOutage(l) : at('10:00') + Number(minutes) * 60 + 65 + all.indexOf(l))
    fire(w, wiredLines(wo, 0, wo.outageFrom), { clock: wo.clock })
    await lockWrites(w)
    // The outage: every event from the launch's on, up to the subagents'
    // stops (the When's), the store locked throughout.
    const stops = outage.filter((l) => wo.events[l]!['hook_event_name'] === 'SubagentStop')
    fire(w, outage.filter((l) => l < stops[0]!), { clock: wo.clock })
  })

  reg.define(/^the subagent stops during the outage with no summary or checkpoint written, the store can be written again with (0) of the held events lost, and later the workflow's result arrives$/, async (w: WorkflowOutageWorld, lost: unknown) => {
    const wo = w.wo!
    // none lost: every event of the outage waits whole
    expect(Number(lost)).toBe(0)
    const stops = wiredLines(wo, wo.outageFrom, wo.resultLine).filter((l) => l >= wo.fired[wo.fired.length - 1]!.line + 1)
    fire(w, stops, { clock: wo.clock! })
    // No summary or checkpoint is in the store while it is locked.
    expect(summariesNow(w)).toEqual([])
    await unlock(w)
    const unlockedAt = Date.now() / 1000
    await drain(w.dbPath!)
    wo.unlockedAt = unlockedAt
    wo.summariesAtLine = summariesNow(w)
    fire(w, [wo.resultLine], { clock: wo.clock! })
  })

  reg.define(/^the subagent-stop hook's output does not block the stop of the (1) subagent$/, (w: WorkflowOutageWorld, n: unknown) => {
    const stops = w.wo!.fired.filter((f) => f.event === 'SubagentStop')
    expect(stops).toHaveLength(Number(n))
    for (const s of stops) {
      expect(s.line).toBeLessThan(w.wo!.resultLine)
      // the client reads a block only from a decision the hook prints
      expect(s.stdout.trim(), `the stop of ${s.agent} printed`).toBe('')
    }
  })

  reg.define(/^the context the (1) subagent-start hook emits holds its own start line and no line saying the store cannot be written$/, (w: WorkflowOutageWorld, n: unknown) => {
    const starts = w.wo!.fired.filter((f) => f.event === 'SubagentStart')
    expect(starts).toHaveLength(Number(n))
    for (const s of starts) {
      const ctx = contextOf(s.stdout)
      expect(ctx, `the start of ${s.agent} emitted no context`).not.toBeNull()
      const lines = ctx!.split('\n')
      expect(lines).toContain(WORKFLOW_SUBAGENT_START_LINE)
      expect(lines.filter((l) => /cannot be written|could not be written|locked|unavailable/i.test(l))).toEqual([])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds every event of the outage held outside the store and not lost written, each with the time its event happened$/, (w: WorkflowOutageWorld) => {
    expectHeldThenWritten(w, w.wo!.unlockedAt!)
  })

  reg.define(/^a reader of the store by plain SQL at the moment the line beside the result is put together finds the subagent's summary taken from its final message in the store$/, (w: WorkflowOutageWorld) => {
    const wo = w.wo!
    const finals = wo.events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => ({ agent: String(e['agent_id']), content: String(e['last_assistant_message']) }))
    expect([...wo.summariesAtLine!].sort((a, b) => a.agent.localeCompare(b.agent))).toEqual([...finals].sort((a, b) => a.agent.localeCompare(b.agent)))
  })

  reg.define(/^the line the journal puts beside the workflow's result says the journal was down for (1) minute and that (0) events were lost$/, (w: WorkflowOutageWorld, minutes: unknown, lost: unknown) => {
    const result = w.wo!.fired.find((f) => f.line === w.wo!.resultLine)!
    const line = contextOf(result.stdout)
    expect(line, 'no line beside the result').not.toBeNull()
    const m = Number(minutes)
    const n = Number(lost)
    expect(line).toContain(` The journal was down for ${m} minute${m === 1 ? '' : 's'} during the run; ${n === 0 ? 'nothing was lost.' : `${n} event${n === 1 ? ' was' : 's were'} lost, marked as gaps in their lanes.`}`)
  })

  // ── D564, D565: what was lost is a gap in its lane, with its span ───

  /** The second subagent's events, its tool calls, lost during an outage;
   *  its stop met the outage too and waited. */
  const s2LosesItsCalls = async (w: WorkflowOutageWorld): Promise<void> => {
    const wo = await openWorkflow(w, 3)
    const s2 = wo.agents[1]!
    const lost = wiredLines(wo, wo.outageFrom, wo.resultLine).filter((l) => wo.events[l]!['agent_id'] === s2 && wo.events[l]!['hook_event_name'] !== 'SubagentStart' && wo.events[l]!['hook_event_name'] !== 'SubagentStop')
    expect(lost.length).toBeGreaterThan(1)
    const lostLines = new Set(lost)
    // The hook's clock: s2's first lost event at 10:02, its last at 10:07,
    // every other event in step with them.
    wo.clock = clockThrough(wiredLines(wo, 0, wo.events.length), lost[0]!, at('10:02'), lost[lost.length - 1]!, at('10:07'))
    fire(w, wiredLines(wo, 0, wo.outageFrom), { clock: wo.clock })
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom, wo.resultLine), { lost: (l) => lostLines.has(l), clock: wo.clock })
  }
  const s2Span = (w: WorkflowOutageWorld): { from: Fired; to: Fired } => {
    const lost = w.wo!.fired.filter((f) => f.lost)
    expect(lost.every((f) => f.agent === w.wo!.agents[1])).toBe(true)
    return { from: lost[0]!, to: lost[lost.length - 1]! }
  }

  reg.define(/^a workflow whose subagent "(?:s2)" lost its events from (?:10:02) to (?:10:07) while the journal could save nothing$/, async (w: WorkflowOutageWorld) => {
    await s2LosesItsCalls(w)
  })

  reg.define(/^a workflow whose subagent "(?:s2)" lost its events from (?:10:02) to (?:10:07) while the journal could save nothing, and stopped without a checkpoint during the outage$/, async (w: WorkflowOutageWorld) => {
    await s2LosesItsCalls(w)
    // its stop met the outage and waited (no checkpoint, none in the store)
    const stop = w.wo!.fired.find((f) => f.event === 'SubagentStop' && f.agent === w.wo!.agents[1])
    expect(stop?.lost).toBe(false)
  })

  reg.define(/^the store can be written again$/, async (w: WorkflowOutageWorld) => {
    await unlock(w)
    await drain(w.dbPath!)
  })

  reg.define(/^the subagent-stop hook runs for "(?:s2)" and later the store can be written again$/, async (w: WorkflowOutageWorld) => {
    // The stop of s2 ran during the outage (the Given fired it, as the
    // client sent it); the store comes back after.
    expect(w.wo!.fired.some((f) => f.event === 'SubagentStop' && f.agent === w.wo!.agents[1])).toBe(true)
    await unlock(w)
    await drain(w.dbPath!)
  })

  const expectGapOfS2 = (w: WorkflowOutageWorld): void => {
    const s2 = w.wo!.agents[1]!
    const { from, to } = s2Span(w)
    const gaps = gapsOfLane(w, s2)
    expect(gaps, `the gaps in the lane of ${s2}`).toHaveLength(1)
    const g = gaps[0]!
    expect([from.clock, to.clock]).toEqual([at('10:02'), at('10:07')])
    expectMoment(Number(g['gap_from']), at('10:02'), 'the gap\'s start')
    expectMoment(Number(g['gap_to']), at('10:07'), 'the gap\'s end')
    expect(g['outage']).toBe(1)
    expect(Number(g['gap_events'])).toBe(w.wo!.fired.filter((f) => f.lost).length)
    expect(String(g['content'])).toContain(`lost from ${new Date(Number(g['gap_from']) * 1000).toISOString()} to ${new Date(Number(g['gap_to']) * 1000).toISOString()}`)
    // no other lane has a gap: only s2 lost anything
    for (const other of w.wo!.agents.filter((a) => a !== s2)) expect(gapsOfLane(w, other), other).toEqual([])
  }

  reg.define(/^a reader of the store by plain SQL finds a gap in the lane of "(?:s2)" covering (?:10:02) to (?:10:07)$/, (w: WorkflowOutageWorld) => {
    expectGapOfS2(w)
  })

  reg.define(/^the subagent-stop hook's output for "(?:s2)" allows the stop at its first attempt$/, (w: WorkflowOutageWorld) => {
    const stops = w.wo!.fired.filter((f) => f.event === 'SubagentStop' && f.agent === w.wo!.agents[1])
    // one attempt: the client fired the stop once, and the hook printed no
    // decision, so the client let it stop
    expect(stops).toHaveLength(1)
    expect(stops[0]!.stdout.trim()).toBe('')
  })

  reg.define(/^a reader of the store by plain SQL finds (1) gap marker in the lane of "(?:s2)", spanning (?:10:02) to (?:10:07)$/, (w: WorkflowOutageWorld, n: unknown) => {
    expect(Number(n)).toBe(1)
    expectGapOfS2(w)
  })

  // ── D587: an agent's own write while the store cannot be written ───

  reg.define(/^a store that cannot be written, being locked$/, async (w: WorkflowOutageWorld) => {
    await openCaptureWorld(w)
    // The server's store: it waits a second on a lock, not ten (a test's
    // patience; what it says is the question).
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!), { timeoutMs: 1000 }), ownsDatabase: true })
    w.defer(() => store.close())
    await mcpOver(w, {}, store)
    w.wo = { events: [], file: '', run: '', task: '', locker: null, fired: [], outageFrom: 0, resultLine: 0, agents: [] }
    await lockWrites(w)
  })

  reg.define(/^an agent writes the (note|bookmark|chapter summary|checkpoint) "([^"]+)" through the tools, and writes it again once the store can be written$/, async (w: WorkflowOutageWorld, kind: unknown, text: unknown) => {
    const wo = w.wo!
    wo.kindMeta = KIND_META[String(kind)]!
    const first = await writeThroughTools(w.client!, String(text), wo.kindMeta)
    await unlock(w)
    const t0 = Date.now() / 1000
    const second = await writeThroughTools(w.client!, String(text), wo.kindMeta)
    wo.secondAt = [t0, Date.now() / 1000]
    wo.replies = [first, second]
  })

  reg.define(/^the agent that wrote the (?:note|bookmark|chapter summary|checkpoint) receives a reply to the first write saying the entry was not stored, because the store is locked$/, (w: WorkflowOutageWorld) => {
    const first = w.wo!.replies![0]!
    expect(first.isError, JSON.stringify(first)).toBe(true)
    expect(first['stored']).toBe(false)
    expect(first['reason']).toBe('locked')
    expect(String(first['error'])).toMatch(/^The entry was not stored, because the store is locked by another process \(.*locked.*\)\. /)
  })

  reg.define(/^the agent that wrote the (?:note|bookmark|chapter summary|checkpoint) receives no reply to the first write saying the entry was stored$/, (w: WorkflowOutageWorld) => {
    const [first, second] = w.wo!.replies!
    // A reply saying an entry was stored names the entry it stored: the
    // second write's does.
    expect(typeof second!['node_id'], JSON.stringify(second)).toBe('string')
    expect(first!['node_id']).toBeUndefined()
    expect(first!['stored']).not.toBe(true)
    // step-lint: allow unearned-absence -- the second reply, a stored entry's, carries "node_id" (asserted above), so the needle fires on a stored reply
    expect(JSON.stringify(first)).not.toMatch(/"node_id"|was stored\b|entry was written/)
  })

  reg.define(/^a reader of the store by plain SQL finds the (note|bookmark|chapter summary|checkpoint) "([^"]+)" exactly once, at the moment of the second write$/, (w: WorkflowOutageWorld, kind: unknown, text: unknown) => {
    const rows = rowsOf(w.dbPath!, 'SELECT node_id, created_at, metadata_json FROM nodes WHERE content = ?', String(text))
    expect(rows).toHaveLength(1)
    expect(rows[0]!['node_id']).toBe(w.wo!.replies![1]!['node_id'])
    const at = Number(rows[0]!['created_at'])
    expect(at).toBeGreaterThanOrEqual(w.wo!.secondAt![0] - 0.001)
    expect(at).toBeLessThanOrEqual(w.wo!.secondAt![1] + 0.001)
    const meta = JSON.parse(String(rows[0]!['metadata_json'])) as Record<string, unknown>
    for (const [k, v] of Object.entries(KIND_META[String(kind)]!)) expect(meta[k], k).toEqual(v)
  })

  // ── D588: a result that arrives while the journal is unavailable ───

  reg.define(/^a workflow whose run "(?:r1)" is running while the journal can save nothing, and still cannot when the workflow's result arrives at (?:11:00)$/, async (w: WorkflowOutageWorld) => {
    const wo = await openWorkflow(w, 3)
    // The hook's clock: the outage from 10:50, the result at 11:00.
    wo.clock = (l) => (l > wo.resultLine ? null : clockThrough(wiredLines(wo, 0, wo.resultLine + 1), wo.outageFrom, at('10:50'), wo.resultLine, at('11:00'))(l))
    fire(w, wiredLines(wo, 0, wo.outageFrom), { clock: wo.clock })
    // The run is open, and from here the journal can save nothing until
    // the When lets it (the subagents' events and the result are fired
    // there, while it still cannot).
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)).toEqual([{ ended_at: null }])
    await lockWrites(w)
  })

  reg.define(/^the result arrives, the store can be written again later with (0|12) of the held events lost, and later the next session starts$/, async (w: WorkflowOutageWorld, lost: unknown) => {
    const wo = w.wo!
    const outage = wiredLines(wo, wo.outageFrom, wo.resultLine)
    const n = Number(lost)
    expect(outage.length, 'the recording holds fewer events than are to be lost').toBeGreaterThan(n)
    const lostLines = new Set(outage.slice(0, n))
    fire(w, outage, { lost: (l) => lostLines.has(l), clock: wo.clock! })
    fire(w, [wo.resultLine], { clock: wo.clock! })
    // "later" is when the drain writes, in this process: its clock is the
    // real one, so the moment is checked as after the store came back.
    await unlock(w)
    wo.unlockedAt = Date.now() / 1000
    await drain(w.dbPath!)
    // The next session: the recording's own start, under a session of its
    // own in the same checkout.
    const start = wo.events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const next = fire(w, [start], { sessionId: `${String(wo.events[start]!['session_id'])}-next` })
    wo.packet = contextOf(next[0]!.stdout) ?? ''
  })

  reg.define(/^the line the journal puts beside the workflow's result says the journal is unavailable and carries no counts$/, (w: WorkflowOutageWorld) => {
    const result = w.wo!.fired.find((f) => f.line === w.wo!.resultLine)!
    const line = contextOf(result.stdout)
    expect(line).toBe(UNAVAILABLE_RESULT_LINE)
    // no counts: a run's line carries its counts as digits, the unavailable one none
    expect([...line!].filter((c) => c >= '0' && c <= '9')).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds the held events of "(?:r1)" written and the run "(?:r1)" closed at (?:11:00)$/, (w: WorkflowOutageWorld) => {
    const wo = w.wo!
    expectHeldThenWritten(w, wo.unlockedAt!)
    const result = wo.fired.find((f) => f.line === wo.resultLine)!
    expect(result.clock).toBe(at('11:00'))
    const [launch] = rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)
    expectMoment(Number(launch!['ended_at']), at('11:00'), 'the run\'s close')
    const closes = rowsOf(w.dbPath!, "SELECT created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", wo.run)
    expect(closes).toHaveLength(1)
    expect(Number(closes[0]!['created_at'])).toBe(Number(launch!['ended_at']))
  })

  reg.define(/^the packet handed to the new session's agent says the record of the run "(?:r1)" (was completed late|was completed late with (\d+) events lost)$/, (w: WorkflowOutageWorld, outcome: unknown, lost: unknown) => {
    const wo = w.wo!
    const lines = wo.packet!.split('\n').filter((l) => l.includes(`workflow run "${wo.run}"`))
    expect(lines, `the packet says nothing of the run:\n${wo.packet}`).toHaveLength(1)
    const n = lost === undefined ? 0 : Number(lost)
    const head = `The record of workflow run "${wo.run}" ${String(outcome)}`
    expect(lines[0]!.startsWith(head + (n > 0 ? ', marked as gaps in their lanes: ' : ': ')), lines[0]).toBe(true)
    const said = /its result arrived at (\S+) while/.exec(lines[0]!)
    expectMoment(Date.parse(said![1]!) / 1000, at('11:00'), 'the result\'s moment in the packet')
    expect(w.wo!.fired.filter((f) => f.lost)).toHaveLength(n)
  })

  // ── D579, D645, D592: the store making room ─────────────────────────

  reg.define(/^a store over its size budget holding a finished workflow run "(?:r1)" of (1) subagent, its summary and its captured tool calls$/, async (w: WorkflowOutageWorld, n: unknown) => {
    await recordedRun(w, Number(n))
    const wo = w.wo!
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)[0]!['ended_at']).not.toBeNull()
    wo.callsBefore = runCalls(w, wo.run)
    const total = Number(rowsOf(w.dbPath!, 'SELECT SUM(LENGTH(CAST(content AS BLOB))) AS b FROM nodes')[0]!['b'])
    // Over its budget by one byte: the least room there is to make.
    wo.sweep = { maxStoreBytes: total - 1 }
  })

  reg.define(/^a store near the number of entries it keeps, holding (20) older sessions each with chapter summaries and bookmarks$/, async (w: WorkflowOutageWorld, n: unknown) => {
    const wo = await openWorkflow(w, 1)
    // Each older session: the recording's prompt, its calls before the
    // launch and its turn's end, under a session of its own, and a chapter
    // summary and a bookmark written in it through the library.
    const lines = [0, 1, 2, 3, 4, 5, 6, 7, 8].filter((l) => WIRED.has(String(wo.events[l]!['hook_event_name'])) && wo.events[l]!['hook_event_name'] !== 'SessionStart')
    wo.older = []
    for (let i = 0; i < Number(n); i++) {
      const session = `older-${String(i + 1).padStart(2, '0')}-${String(wo.events[0]!['session_id'])}`
      fire(w, lines, { sessionId: session })
      const chapter = await w.store!.insert(`chapter ${i + 1}: the login form wired, the submit next`, { metadata: { next_session: true, session_id: session } })
      const bookmark = await w.store!.insert(`bookmark ${i + 1}: at the submit handler`, { metadata: { kind: 'bookmark', session_id: session } })
      wo.older.push({ session, auto: [], curated: [chapter.nodeId, bookmark.nodeId] })
    }
    await drain(w.dbPath!)
    for (const o of wo.older) {
      o.auto = rowsOf(w.dbPath!, "SELECT node_id FROM nodes WHERE session_key = ? AND source_label = 'auto-capture' ORDER BY node_id", o.session).map((r) => String(r['node_id']))
      expect(o.auto.length, `${o.session} holds no captured entry`).toBeGreaterThan(0)
    }
    wo.fired = []
  })

  reg.define(/^a workflow's run "(?:r1)" whose (1) subagent captures more tool calls than the store has room for$/, (w: WorkflowOutageWorld, n: unknown) => {
    const wo = w.wo!
    expect(wo.agents).toHaveLength(Number(n))
    return (async () => {
      fire(w, wiredLines(wo, 0, wo.events.length))
      await drain(w.dbPath!)
      wo.callsBefore = runCalls(w, wo.run)
      expect(wo.callsBefore.length).toBeGreaterThan(0)
      // The entries the store keeps: one fewer than it holds with the run's
      // calls, so that the run's calls are more than it has room for.
      wo.sweep = { maxAutoEntries: autoEntries(w) - 1 }
    })()
  })

  reg.define(/^a workflow's run "(?:r1)" whose captured tool calls were moved to the archive "([^"]+)" to make room$/, async (w: WorkflowOutageWorld, name: unknown) => {
    await recordedRun(w, 1)
    const wo = w.wo!
    wo.callsBefore = runCalls(w, wo.run)
    wo.sweep = { maxAutoEntries: autoEntries(w) - 1 }
    await makeRoom(w)
    const tombs = tombstonesOf(w, wo.run)
    expect(tombs).toHaveLength(1)
    // The scenario names the archive "archive/workflow-run-r1.json", "r1"
    // standing for the client's run id: the store writes one export-format
    // .json per run beside it (FlatStore.archiveRunCallsForRoom), and the
    // tombstone's path is that file.
    expect(String(name)).toBe('archive/workflow-run-r1.json')
    wo.archivePath = tombs[0]!.path
    expect(wo.archivePath.split(/[\\/]/).slice(-2)).toEqual(['archive', `workflow-run-${wo.run.replace(/[^A-Za-z0-9._-]/g, '_')}.json`])
    expect(existsSync(wo.archivePath)).toBe(true)
  })

  const makeRoom = async (w: WorkflowOutageWorld): Promise<void> => {
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, ...w.wo!.sweep })
    try { store.retentionSweep() } finally { await store.close() }
  }

  reg.define(/^the store makes room$/, async (w: WorkflowOutageWorld) => {
    await makeRoom(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the captured tool calls of "(?:r1)" archived while its (1) summary is still in the store$/, (w: WorkflowOutageWorld, n: unknown) => {
    const wo = w.wo!
    expect(runCalls(w, wo.run), 'the run\'s captured calls are still in the store').toEqual([])
    expect(tombstonesOf(w, wo.run)).toHaveLength(1)
    expect(summariesNow(w)).toHaveLength(Number(n))
  })

  reg.define(/^a reader of the archive file finds every archived row of "(?:r1)", and a tombstone in the store says where it went$/, (w: WorkflowOutageWorld) => {
    const wo = w.wo!
    const [tomb] = tombstonesOf(w, wo.run)
    expect(tomb!.content).toContain(`→ ${tomb!.path}`)
    expect(tomb!.entries).toBe(wo.callsBefore!.length)
    const archive = JSON.parse(readFileSync(tomb!.path, 'utf8')) as { nodes: Array<{ nodeId: string; content: string; createdAt: number; metadata: Record<string, unknown> }> }
    // E-2 (D1182): each archived row keeps its writer, lane, run, session,
    // tool name and call id (the metadata) and its moment, as the store held them.
    expect(archive.nodes.map((x) => ({ node_id: x.nodeId, content: x.content, created_at: Number(x.createdAt), metadata: x.metadata })).sort((a, b) => a.node_id.localeCompare(b.node_id))).toEqual(wo.callsBefore)
  })

  reg.define(/^a reader of the store by plain SQL finds the captured tool calls of "(?:r1)" moved to the archive and all (20) older sessions still in the store$/, (w: WorkflowOutageWorld, n: unknown) => {
    const wo = w.wo!
    expect(runCalls(w, wo.run)).toEqual([])
    const [tomb] = tombstonesOf(w, wo.run)
    const archive = JSON.parse(readFileSync(tomb!.path, 'utf8')) as { nodes: Array<{ nodeId: string }> }
    expect(archive.nodes.map((x) => x.nodeId).sort()).toEqual(wo.callsBefore!.map((c) => c.node_id))
    expect(wo.older).toHaveLength(Number(n))
    for (const o of wo.older!) {
      expect(rowsOf(w.dbPath!, "SELECT node_id FROM nodes WHERE session_key = ? AND source_label = 'auto-capture' ORDER BY node_id", o.session).map((r) => String(r['node_id'])), o.session).toEqual(o.auto)
    }
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._archived_session') IS NOT NULL")).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds every chapter summary and bookmark of the (20) older sessions$/, (w: WorkflowOutageWorld, n: unknown) => {
    const ids = w.wo!.older!.flatMap((o) => o.curated)
    expect(ids).toHaveLength(Number(n) * 2)
    for (const id of ids) expect(rowsOf(w.dbPath!, 'SELECT 1 FROM nodes WHERE node_id = ?', id), id).toHaveLength(1)
  })

  reg.define(/^an agent that reads the run "(?:r1)" sees what was archived and where$/, async (w: WorkflowOutageWorld) => {
    const read = await readRun(w)
    const [tomb] = tombstonesOf(w, w.wo!.run)
    const archived = read['archived'] as { says: string; parts: Array<{ part: string; entries: number; archive: string }> } | undefined
    expect(archived, JSON.stringify(read).slice(0, 400)).toBeDefined()
    expect(archived!.parts).toEqual([{ part: 'captured tool calls', entries: w.wo!.callsBefore!.length, archive: tomb!.path, archived_at: expect.any(String) }])
    expect(archived!.says).toContain(`the captured tool calls of this run (${w.wo!.callsBefore!.length} ${w.wo!.callsBefore!.length === 1 ? 'entry' : 'entries'}) are archived, in ${tomb!.path}`)
  })

  reg.define(/^an agent reads the run "(?:r1)"$/, async (w: WorkflowOutageWorld) => {
    // The same words read a run's opener and closer (the run-by steps).
    if (w.wo === undefined) { await readRunByStep(w as never); return }
    w.wo!.runRead = await readRun(w)
  })

  reg.define(/^the agent sees that the captured tool calls of "(?:r1)" are archived, in "(?:archive\/workflow-run-r1\.json)"$/, (w: WorkflowOutageWorld) => {
    const wo = w.wo!
    const path = wo.archivePath!
    expect(tombstonesOf(w, wo.run).map((t) => t.path)).toEqual([path])
    const archived = wo.runRead!['archived'] as { says: string; parts: Array<{ part: string; archive: string }> } | undefined
    expect(archived, JSON.stringify(wo.runRead).slice(0, 400)).toBeDefined()
    expect(archived!.parts.map((p) => [p.part, p.archive])).toEqual([['captured tool calls', path]])
    expect(archived!.says).toMatch(new RegExp(`the captured tool calls of this run \\(\\d+ entr(y|ies)\\) are archived, in ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  })
}
