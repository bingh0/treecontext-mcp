/**
 * journal-workflow-continuity: who may close a workflow's run, and what a
 * run whose result never arrives reads as (unit 7: D542, D543, D640, D641,
 * D615, D712). The rest of the feature is held open in
 * tests/journal/wip-register.ts, each with why.
 *
 * Bound here:
 *  - "<run> is still closed by hand through the tools" (D542): a run an
 *    agent or a harness opened itself, and the run a brief names with a
 *    workflow subagent working under it, are still closed through the
 *    tools' insert, as before;
 *  - "a workflow's run whose result never arrives stays open, reading when
 *    the journal last heard from it" (D543, D529);
 *  - "... reads stopped before finishing once the client no longer lists
 *    its workflow" (D543, D615).
 *
 * Every Given that is a workflow is a session recorded from Claude Code
 * (tests/fixtures/claude-code-hooks) replayed event by event through the
 * commands install wires (`replayRecordedSession`), each event with the
 * hook's own clock set to the moment the scenario names (hook-clock.mjs):
 * no payload is written by hand. A prefix of a recording is a session that
 * has not got further: "no result arrived" and "a session that stays alive"
 * are the recording cut before its result and before its session's end.
 * An agent reading the run reads it through the export tool's `run`, served
 * over the store (`mcpOver`), with the reader's clock (only Date) set to the
 * moment the scenario names. A reader of the store by plain SQL reads the
 * file with node:sqlite, read-only.
 *
 * The scenario's name for a run ("r1") and for a subagent ("s2", "s3") is a
 * handle: the client's own run id and agent ids stand behind them.
 */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_NO_STOP } from '../../../src/subagent-endings.js'

export interface WorkflowCloseWorld extends CaptureWorld {
  /** The workflow a scenario replays: the client's run and task ids, and the
   *  scenario's names ("s2") for the client's agent ids. */
  wclRun?: { run: string; task: string; names: Record<string, string>; version: string; file: string }
  /** The session whose main agent a scenario's agents are. */
  wclSession?: string
  /** The run a scenario asked to close, and the tools' reply. */
  wclClosed?: { run: string; reply: Record<string, unknown> }
  /** What an agent's read of the run returned. */
  wclRead?: Record<string, unknown>
}

const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
const clockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at) })

/** A moment of yesterday, local time (the packet and the read say a moment
 *  in the reader's own time), in unix seconds. */
const yesterdayLocal = (hour: number, minute = 0): number => {
  const d = new Date(Date.now() - 86_400_000)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute, 0).getTime() / 1000
}

const sql = <T>(w: CaptureWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** The recorded session's events, its launch (the one workflow it ran) and
 *  the scenario's names for the agents it started, in the order they began.
 *  Held to the recording: exactly one launch. */
function recorded(version: string, file: string, names: readonly string[]): { events: Array<Record<string, unknown>>; run: string; task: string; names: Record<string, string> } {
  const events = recordedSession(version, file)
  const launches = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launches, `${file}: not one workflow launch`).toHaveLength(1)
  const started = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
  expect(started.length, `${file} starts ${started.length} subagents, the scenario names ${names.length}`).toBeGreaterThanOrEqual(names.length)
  return { events, run: launches[0]!.run, task: launches[0]!.taskId!, names: Object.fromEntries(names.map((n, i) => [n, started[i]!])) }
}

/** Claude Code firing the recorded lines `from` to `to` (inclusive), each
 *  received by its hook one second after the one before, the first at `at`. */
function fire(w: WorkflowCloseWorld, events: Array<Record<string, unknown>>, from: number, to: number, at: number): void {
  for (let i = from; i <= to; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: clockAt(at + (i - from)) })
}

/** An agent reading a run through the tools at the moment named: a server
 *  over the store, the reader's Date set to it, and set back. */
async function readRunAt(w: WorkflowCloseWorld, run: string, at: number): Promise<Record<string, unknown>> {
  const client = await mcpOver(w)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(at * 1000))
    return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  } finally { vi.useRealTimers() }
}

interface RunReadHead { facts: Record<string, unknown>; named: Array<{ agent_id: string; outcome: string }> }
const headOf = (read: Record<string, unknown>): RunReadHead => {
  const head = read['run_read'] as RunReadHead | undefined
  expect(head, `the read of the run holds no run_read: ${JSON.stringify(read).slice(0, 400)}`).toBeDefined()
  return head!
}

/** The recordings that stand for the scenarios' workflows. Each is cut where
 *  its Given says: the line past which the session has got further. */
const ALONGSIDE = { version: '2.1.328', file: 'workflow-main-agent-works-alongside.ndjson' }
const STOPPED_BY_TOOL = { version: '2.1.327', file: 'workflow-stopped-by-tool.ndjson' }
const NAMED_TYPE = { version: '2.1.328', file: 'workflow-named-agent-type.ndjson' }

/** The line of the first event of a kind, from `after`, in a recording. */
const lineOf = (events: Array<Record<string, unknown>>, name: string, after = -1, pick: (e: Record<string, unknown>) => boolean = () => true): number => {
  const i = events.findIndex((e, n) => n > after && e['hook_event_name'] === name && pick(e))
  expect(i, `the recording holds no ${name} after line ${after}`).toBeGreaterThan(-1)
  return i
}

/** Whether a stop-type event's list of background tasks names the task. */
const listNames = (e: Record<string, unknown>, task: string): boolean =>
  Array.isArray(e['background_tasks']) && (e['background_tasks'] as Array<Record<string, unknown>>).some((t) => t['id'] === task)

export const workflowContinuityCloseDefiner = (reg: Registry<WorkflowCloseWorld>): void => {
  // ── D542: a run that is not a workflow's is still closed by hand ──────

  // The session is started by the real SessionStart hook, so its main agent
  // is registered as it is for a developer, and the tools stamp it.
  const startSession = async (w: WorkflowCloseWorld): Promise<void> => {
    await openCaptureWorld(w)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    w.wclSession = w.sessionId!
  }

  reg.define(/^a run "([^"]+)" that (an agent|a harness) opened itself, with no workflow$/, async (w: WorkflowCloseWorld, run: unknown, opener: unknown) => {
    await startSession(w)
    if (opener === 'a harness') {
      await w.store!.openRun({ run: String(run), by: 'harness' })
    } else {
      const client = await mcpOver(w, { ccSessionId: w.wclSession! })
      const reply = parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content: 'opening the run', metadata: { kind: 'run-open', run } } }))
      expect(reply['run'], `the agent's open was not recorded: ${JSON.stringify(reply)}`).toMatchObject({ kind: 'run-open', run, opened: true })
    }
    expect(sql(w, 'SELECT 1 FROM workflow_launches')).toEqual([])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
  })

  // D499: a brief names a run, and a subagent of a workflow works under it.
  // The brief is written before the workflow's subagents start, so the real
  // SubagentStart hook hands it to the two reviewers of the recording, who
  // are then working (cut before their first stop).
  reg.define(/^the run "(login-rework)" a brief names, with a workflow subagent "(s2)" working under that brief$/, async (w: WorkflowCloseWorld, run: unknown, name: unknown) => {
    await openCaptureWorld(w)
    const r = recorded(NAMED_TYPE.version, NAMED_TYPE.file, ['s2'])
    await w.store!.openRun({ run: String(run), by: 'harness' })
    await w.store!.writeBrief('review the login form', { run: String(run), key: 'login-form', role: 'reviewer', by: 'harness' })
    const lastStart = lineOf(r.events, 'SubagentStart', lineOf(r.events, 'SubagentStart'))
    // a fresh session: the recording's own, from its first event
    fire(w, r.events, 0, lastStart, yesterdayLocal(10))
    w.wclSession = String(r.events[0]!['session_id'])
    w.wclRun = { run: r.run, task: r.task, names: r.names, version: NAMED_TYPE.version, file: NAMED_TYPE.file }
    const lane = sql<{ run: string | null }>(w, 'SELECT run FROM session_registry WHERE agent_id = ?', r.names[String(name)]!)
    expect(lane, 'the subagent is registered once').toHaveLength(1)
    expect(lane[0]!.run, 'the subagent works under the brief').toBe(String(run))
    // and it is a subagent of a workflow launched in the session, whose own
    // run is another run than the brief's, the workflow still going
    expect(sql(w, 'SELECT 1 FROM workflow_launches WHERE run = ? AND ended_at IS NULL', r.run)).toHaveLength(1)
    expect(r.run).not.toBe(String(run))
    expect(sql(w, 'SELECT 1 FROM workflow_launches WHERE ended_at IS NOT NULL')).toEqual([])
  })

  reg.define(/^(an agent|a harness|the main agent) asks through the tools to close the run "([^"]+)"$/, async (w: WorkflowCloseWorld, closer: unknown, run: unknown) => {
    // A harness has no session behind it (no registration to stamp from): it
    // names itself, as it does opening a run through the tools.
    const session = closer === 'a harness' ? {} : { ccSessionId: w.wclSession! }
    const client = await mcpOver(w, session)
    const reason = 'the work is done'
    const metadata: Record<string, unknown> = { kind: 'run-close', run, reason, ...(closer === 'a harness' ? { closed_by: 'harness' } : {}) }
    const input = { content: reason, metadata }
    const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
    const reply = parseTool(res)
    w.wclClosed = { run: String(run), reply }
    // The client fires PostToolUse for a call of the tools, naming no agent
    // for the main agent's own: the echo that tells the store who called
    // when two subagents were working and the call alone could not. The
    // payload is the recording's own PostToolUse of a tools call by the main
    // agent (the session's `treecontext_status`) with the call and its
    // response put in place (choice 1: the one payload this file builds
    // from a recording, since no recording holds a main agent closing a run).
    if (closer !== 'a harness') {
      const base = recordedSession(NAMED_TYPE.version, NAMED_TYPE.file).find((e) => e['hook_event_name'] === 'PostToolUse' && String(e['tool_name']).startsWith('mcp__treecontext__') && e['agent_id'] === undefined)!
      runHook(w, 'post-tool-use', { ...base, session_id: w.wclSession!, cwd: w.proj!, transcript_path: join(w.proj!, 'transcript.jsonl'), tool_name: 'mcp__treecontext__treecontext_insert', tool_use_id: `toolu_close_${String(run)}`, tool_input: input, tool_response: (res as { content: unknown }).content })
      await drainStaging(w)
    }
  })

  reg.define(/^a reader of the store by plain SQL finds the run "([^"]+)" closed by (an agent|a harness|the main agent)$/, (w: WorkflowCloseWorld, run: unknown, closer: unknown) => {
    expect(w.wclClosed!.reply['refused'], `the close was refused: ${JSON.stringify(w.wclClosed!.reply)}`).toBeUndefined()
    const rows = sql<{ by: string | null; why: string | null; door: string | null }>(w,
      `SELECT json_extract(metadata_json, '$.closed_by') AS by, json_extract(metadata_json, '$.reason') AS why, json_extract(metadata_json, '$._door') AS door
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?`, String(run))
    expect(rows, `the run ${String(run)} has not exactly one close`).toHaveLength(1)
    // The agent's name is the one the store stamped from its registration
    // (the session's own agent is "main"); a harness names itself.
    expect([rows[0]!.by, rows[0]!.why, rows[0]!.door]).toEqual([closer === 'a harness' ? 'harness' : 'main', 'the work is done', 'tools'])
  })

  // ── D543, D529: a run whose result never arrives ──────────────────────

  // main-agent-works-alongside (2.1.328): the launch at line 4, three
  // subagents, the first stopping at line 33; its stop's list of background
  // tasks still names the workflow. Cut there, the session is alive, no
  // result has come, and "s2" and "s3" (the second and third to start) have
  // not ended. The events come in a second apart from 10:00:00 yesterday,
  // so the run is last heard from at 10:00.
  reg.define(/^a workflow whose run "r1" has subagents "s2" and "s3" not yet ended, last heard from at 10:00, in a session that stays alive, and the client's list still names its workflow$/, async (w: WorkflowCloseWorld) => {
    await openCaptureWorld(w)
    const r = recorded(ALONGSIDE.version, ALONGSIDE.file, ['s1', 's2', 's3'])
    const cut = lineOf(r.events, 'SubagentStop')
    expect(listNames(r.events[cut]!, r.task), 'the list at the cut names the workflow').toBe(true)
    // s1 stops at the cut; the other two have not stopped by it
    expect(r.events[cut]!['agent_id']).toBe(r.names['s1'])
    clientRunFilesBeside(w, ALONGSIDE.version, ALONGSIDE.file)
    fire(w, r.events, 0, cut, yesterdayLocal(10))
    await drainStaging(w)
    w.wclRun = { ...r, version: ALONGSIDE.version, file: ALONGSIDE.file }
    const [launch] = sql<{ ended_at: number | null; unlisted_at: number | null }>(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', r.run)
    expect(launch, 'the journal saw the launch').toBeDefined()
    expect([launch!.ended_at, launch!.unlisted_at], 'no result arrived and the list still names the workflow').toEqual([null, null])
  })

  reg.define(/^an agent reads the run "r1" at 16:00 with no result arrived$/, async (w: WorkflowCloseWorld) => {
    w.wclRead = await readRunAt(w, w.wclRun!.run, yesterdayLocal(16))
  })

  reg.define(/^the agent sees the run "r1" open, last heard from at 10:00, with "s2" and "s3" each "not yet ended"$/, (w: WorkflowCloseWorld) => {
    const head = headOf(w.wclRead!)
    expect(head.facts['state']).toBe('open')
    expect(head.facts['last_heard']).toBe('10:00')
    for (const n of ['s2', 's3']) {
      expect(head.named.find((x) => x.agent_id === w.wclRun!.names[String(n)])?.outcome, String(n)).toBe(OUTCOME_LIVE)
    }
  })

  // ── D543, D615: the client's list stops naming the workflow ───────────

  // workflow-stopped-by-tool (2.1.327): the launch at line 4, three
  // subagents, the first stopping at line 10; the developer's tool stops the
  // task at line 18; the next stop (line 25) lists no background task. Cut
  // before it the workflow is still named and its result never comes; the
  // event at line 25 is the client's next list. "s2" is the second to start.
  reg.define(/^a workflow whose run "r1" has the subagent "s2" "not yet ended" and its result never arrives, in a session that stays alive$/, async (w: WorkflowCloseWorld) => {
    await openCaptureWorld(w)
    const r = recorded(STOPPED_BY_TOOL.version, STOPPED_BY_TOOL.file, ['s1', 's2'])
    const next = lineOf(r.events, 'Stop', lineOf(r.events, 'SubagentStop'))
    expect(r.events[next]!['background_tasks'], 'the next list names no task').toEqual([])
    clientRunFilesBeside(w, STOPPED_BY_TOOL.version, STOPPED_BY_TOOL.file)
    fire(w, r.events, 0, next - 1, yesterdayLocal(10))
    w.wclRun = { ...r, version: STOPPED_BY_TOOL.version, file: STOPPED_BY_TOOL.file }
    const [launch] = sql<{ ended_at: number | null; unlisted_at: number | null }>(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', r.run)
    expect([launch?.ended_at, launch?.unlisted_at], 'before the next list: open, still named').toEqual([null, null])
    await drainStaging(w)
    const before = headOf(await readRunAt(w, r.run, yesterdayLocal(10, 30)))
    expect(before.facts['state']).toBe('open')
    expect(before.named.find((x) => x.agent_id === r.names['s2'])?.outcome).toBe(OUTCOME_LIVE)
  })

  reg.define(/^the client's next list of what runs in the background no longer names that workflow$/, async (w: WorkflowCloseWorld) => {
    const events = recordedSession(w.wclRun!.version, w.wclRun!.file)
    const next = lineOf(events, 'Stop', lineOf(events, 'SubagentStop'))
    fire(w, events, next, next, yesterdayLocal(10, 1))
    await drainStaging(w)
  })

  reg.define(/^an agent that reads the run "r1" sees it "stopped before finishing" and "s2" "ended without a stop event"$/, async (w: WorkflowCloseWorld) => {
    const read = await readRunAt(w, w.wclRun!.run, yesterdayLocal(16))
    const head = headOf(read)
    expect(head.facts['state']).toBe('stopped before finishing')
    expect(head.named.find((x) => x.agent_id === w.wclRun!.names['s2'])?.outcome).toBe(OUTCOME_NO_STOP)
    // no result arrived: nothing closed the run
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
  })
}
