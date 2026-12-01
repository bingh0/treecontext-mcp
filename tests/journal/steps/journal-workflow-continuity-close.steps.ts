/**
 * journal-workflow-continuity: who may close a workflow's run, and what a
 * run whose result never arrives reads as (unit 7: D542, D543, D640, D641,
 * D615, D712). The rest of the feature is held open in
 * tests/journal/wip-register.ts, each with why.
 *
 * Bound here:
 *  - the D542 outline "<run> is still closed by hand through the tools":
 *    its first two rows, a run an agent and a run a harness opened itself,
 *    still close through the tools; its third row, the main agent closing the
 *    run a brief names while a workflow's reviewers work, is bound from
 *    2.1.332 main-agent-closes-run-under-brief through D802's bridge (D1300 to
 *    D1308, unit fx13-text-continuity);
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
import { DatabaseSync } from 'node:sqlite'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { OUTCOME_LIVE, OUTCOME_NO_STOP } from '../../../src/subagent-endings.js'
import { WORKFLOW_RUN_CLOSE_REFUSAL, WORKFLOW_RUN_CLOSE_REFUSAL_KIND } from '../../../src/workflow-run-close.js'

export interface WorkflowCloseWorld extends CaptureWorld {
  /** The workflow a scenario replays: the client's run and task ids, and the
   *  scenario's names ("s2") for the client's agent ids. */
  wclRun?: { run: string; task: string; names: Record<string, string>; version: string; file: string }
  /** The session whose main agent a scenario's agents are. */
  wclSession?: string
  /** The run a scenario asked to close, and the tools' reply. */
  wclClosed?: { run: string; reply: Record<string, unknown> }
  /** The rows of the run before an ask to close it, as SQLite held them. */
  wclRows?: string[]
  /** What an agent's read of the run returned. */
  wclRead?: Record<string, unknown>
  /** The recording of a main agent closing the run a brief names while a
   *  workflow's reviewers work (D542's third row, D802's bridge): its events,
   *  the line of the close's own call, the server the recording's session's
   *  agents share, and this build's reply to each recorded insert by call id. */
  wclBrief?: { events: Array<Record<string, unknown>>; close: number; client: Awaited<ReturnType<typeof mcpOver>>; replies: Record<string, string> }
}

const HOOK_CLOCK = new URL('../../helpers/hook-clock.mjs', import.meta.url).href
// The hook clock frozen at the moment given (D1713): the store holds that
// moment exactly, however long the hook took. Not for a hook that meets a
// locked store: it waits for a deadline it reads from Date.now, which a
// frozen clock never reaches (those use the running clock and MOMENT_SLACK_S).
const clockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at), TC_HOOK_CLOCK_FROZEN: '1' })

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

  // The third row, a main agent closing the run a brief names (D542): 2.1.332
  // main-agent-closes-run-under-brief, a brief for `reviewer` (run
  // login-rework), a workflow of 2 reviewers inside a pause, and the main
  // agent's own run-close at line 23 with its echo at 24. The recorded echo
  // carries the probe machine's server's reply (its own node id); each
  // recorded treecontext_insert is made through THIS build's server at its
  // recorded moment, by the session's one server, the call's id in `_meta` as
  // Claude Code sends it, and the echo carries this build's reply (D802's
  // bridge, the standins header's table). Nothing else of the recording changes.
  const BRIEFED = { version: '2.1.332', file: 'main-agent-closes-run-under-brief.ndjson' }
  const INSERT = 'mcp__treecontext__treecontext_insert'
  const isInsert = (e: Record<string, unknown>): boolean => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === INSERT

  /** Fire the recording's lines `from` to `to`, then make each recorded insert at its line through this build's server. */
  const replayThrough = async (w: WorkflowCloseWorld, b: NonNullable<WorkflowCloseWorld['wclBrief']>, from: number, to: number): Promise<void> => {
    let at = from
    for (let line = from; line <= to; line++) {
      if (!isInsert(b.events[line]!)) continue
      const start = at, upTo = line
      replayRecordedSession(w, b.events, { lines: (l) => l >= start && l <= upTo, insertReplies: b.replies })
      at = line + 1
      if (line === b.close) continue
      const pre = b.events[line]!
      const id = String(pre['tool_use_id'])
      const res = await b.client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': id } }) as { content: Array<{ type: string; text: string }> }
      b.replies[id] = res.content[0]!.text
    }
    const start = at
    replayRecordedSession(w, b.events, { lines: (l) => l >= start && l <= to, insertReplies: b.replies })
  }

  reg.define(/^the run "login-rework" a brief names, with a workflow subagent "s2" working under that brief$/, async (w: WorkflowCloseWorld) => {
    await openCaptureWorld(w)
    const events = recordedSession(BRIEFED.version, BRIEFED.file)
    const close = events.findIndex((e) => isInsert(e) && JSON.stringify(e['tool_input']).includes('"run-close"'))
    expect(close, 'the recording holds the main agent\'s run-close').toBeGreaterThan(-1)
    expect(events[close]!['agent_id'], 'the main agent\'s own call').toBeUndefined()
    const client = await mcpOver(w, { ccSessionId: String(events[0]!['session_id']), projectDir: w.proj! })
    w.wclBrief = { events, close, client, replies: {} }
    w.wclSession = String(events[0]!['session_id'])
    // Up to the line before the close: the brief written, the workflow launched, both reviewers inside their pause.
    await replayThrough(w, w.wclBrief, 0, close - 1)
    await drainStaging(w)
    const brief = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief' AND json_extract(metadata_json, '$.run') = 'login-rework'")
    expect(brief, 'the brief the run names is in the store').toHaveLength(1)
    const lanes = sql<{ agent_id: string; agent_type: string; stopped_at: number | null }>(w, 'SELECT agent_id, agent_type, stopped_at FROM session_registry WHERE agent_id != \'\'')
    expect(lanes.map((l) => l.agent_type), 'a workflow of 2 reviewers (a named type is placed in its run by its stop, D499)').toEqual(['reviewer', 'reviewer'])
    expect(lanes.filter((l) => l.stopped_at === null), 'both are working, under the brief').toHaveLength(2)
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'")).toEqual([])
  })

  // The run a scenario names "r1" is the client's id for the recorded workflow.
  const runNamed = (w: WorkflowCloseWorld, run: string): string => (w.wclRun !== undefined && run === 'r1' ? w.wclRun.run : run)
  const rowsOfRun = (w: WorkflowCloseWorld, run: string): string[] =>
    sql<{ node_id: string; metadata_json: string }>(w, "SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY node_id", run).map((r) => `${r.node_id} ${r.metadata_json}`)

  reg.define(/^a workflow whose run "r1" is still running and open$/, async (w: WorkflowCloseWorld) => {
    await openCaptureWorld(w)
    const r = recorded(ALONGSIDE.version, ALONGSIDE.file, ['s1', 's2', 's3'])
    const cut = lineOf(r.events, 'SubagentStop')
    expect(listNames(r.events[cut]!, r.task), 'the client\'s list at the cut names the workflow').toBe(true)
    clientRunFilesBeside(w, ALONGSIDE.version, ALONGSIDE.file)
    fire(w, r.events, 0, cut, yesterdayLocal(10))
    await drainStaging(w)
    w.wclRun = { ...r, version: ALONGSIDE.version, file: ALONGSIDE.file }
    w.wclSession = String(r.events[0]!['session_id'])
    const [launch] = sql<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', r.run)
    expect(launch?.ended_at, 'the run is open: no result arrived').toBeNull()
    expect(sql(w, "SELECT 1 FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL", r.run).length, 'two of its subagents are working').toBe(2)
  })

  reg.define(/^(an agent|a harness|the main agent|the workflow's own subagent "s2") asks through the tools to close the run "([^"]+)"$/, async (w: WorkflowCloseWorld, closer: unknown, run: unknown) => {
    if (w.wclBrief !== undefined) {
      // The recorded call, made through this build's server at its line; its echo then carries this build's reply.
      const b = w.wclBrief
      const pre = b.events[b.close]!
      expect(closer, 'the recording is the main agent\'s own call').toBe('the main agent')
      expect(JSON.stringify(pre['tool_input'])).toContain(`"run":"${String(run)}"`)
      const id = String(pre['tool_use_id'])
      replayRecordedSession(w, b.events, { lines: (l) => l === b.close, insertReplies: b.replies })
      const res = await b.client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': id } }) as { content: Array<{ type: string; text: string }> }
      b.replies[id] = res.content[0]!.text
      w.wclClosed = { run: String(run), reply: JSON.parse(res.content[0]!.text) as Record<string, unknown> }
      // The echo (PostToolUse, PostToolBatch) with this build's reply, then the rest of the session up to the result.
      replayRecordedSession(w, b.events, { lines: (l) => l >= b.close + 1 && l <= b.close + 2, insertReplies: b.replies })
      await drainStaging(w)
      return
    }
    w.wclRows = w.wclRun !== undefined ? rowsOfRun(w, runNamed(w, String(run))) : []
    run = runNamed(w, String(run))
    // A harness has no session behind it (no registration to stamp from): it
    // names itself, as it does opening a run through the tools.
    const session = closer === 'a harness' ? {} : { ccSessionId: w.wclSession! }
    const client = await mcpOver(w, session)
    const reason = 'the work is done'
    const metadata: Record<string, unknown> = { kind: 'run-close', run, reason, ...(closer === 'a harness' ? { closed_by: 'harness' } : {}) }
    const input = { content: reason, metadata }
    const reply = parseTool(await client.callTool({ name: 'treecontext_insert', arguments: input }))
    w.wclClosed = { run: String(run), reply }
  })

  reg.define(/^a reader of the store by plain SQL finds the run "([^"]+)" closed by (an agent|a harness|the main agent)$/, (w: WorkflowCloseWorld, run: unknown, closer: unknown) => {
    expect(w.wclClosed!.reply['refused'], `the close was refused: ${JSON.stringify(w.wclClosed!.reply)}`).toBeUndefined()
    const rows = sql<{ by: string | null; why: string | null; door: string | null }>(w,
      `SELECT json_extract(metadata_json, '$.closed_by') AS by, json_extract(metadata_json, '$.reason') AS why, json_extract(metadata_json, '$._door') AS door
         FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?`, String(run))
    expect(rows, `the run ${String(run)} has not exactly one close`).toHaveLength(1)
    // The agent's name is the one the store stamped from its registration
    // (the session's own agent is "main"); a harness names itself. (The
    // outline's third row, a main agent closing the run a brief names while a
    // workflow's subagents work, names the closer once the call's echo has
    // arrived: the recorded echo, carrying this build's reply, is replayed.)
    // The reason is what the call said: a recorded call's own, else the one the When wrote.
    const said = w.wclBrief === undefined ? 'the work is done' : String(((w.wclBrief.events[w.wclBrief.close]!['tool_input'] as Record<string, unknown>)['metadata'] as Record<string, unknown>)['reason'])
    expect([rows[0]!.by, rows[0]!.why, rows[0]!.door]).toEqual([closer === 'a harness' ? 'harness' : 'main', said, 'tools'])
  })

  reg.define(/^the agent that asked for the close receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends$/, (w: WorkflowCloseWorld) => {
    const reply = w.wclClosed!.reply
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run: w.wclRun!.run, reason: WORKFLOW_RUN_CLOSE_REFUSAL })
    expect(String(reply['reason'])).toMatch(/never closed by hand.*when the workflow finishes, when it is stopped, or when its session ends/)
  })

  reg.define(/^a reader of the store by plain SQL finds the run "r1" open and its rows unchanged$/, (w: WorkflowCloseWorld) => {
    const run = w.wclRun!.run
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run)).toEqual([])
    expect(sql<{ ended_at: number | null }>(w, 'SELECT ended_at FROM workflow_launches WHERE run = ?', run).map((l) => l.ended_at)).toEqual([null])
    expect(rowsOfRun(w, run)).toEqual(w.wclRows)
    expect(w.wclRows!.length, 'the run has rows to compare').toBeGreaterThan(1)
  })

  // ── D543, D529: a run whose result never arrives ──────────────────────

  // main-agent-works-alongside (2.1.328): the launch at line 4, three
  // subagents, the first stopping at line 33; its stop's list of background
  // tasks still names the workflow. Cut there, the session is alive, no
  // result has come, and "s2" and "s3" (the second and third to start) have
  // not ended. The events come in a second apart (see the Given's moments),
  // so the run is last heard from at 10:00.
  reg.define(/^a workflow whose run "r1" has subagents "s2" and "s3" not yet ended, last heard from at 10:00, in a session that stays alive, and the client's list still names its workflow$/, async (w: WorkflowCloseWorld) => {
    await openCaptureWorld(w)
    const r = recorded(ALONGSIDE.version, ALONGSIDE.file, ['s1', 's2', 's3'])
    const cut = lineOf(r.events, 'SubagentStop')
    expect(listNames(r.events[cut]!, r.task), 'the list at the cut names the workflow').toBe(true)
    // s1 stops at the cut; the other two have not stopped by it
    expect(r.events[cut]!['agent_id']).toBe(r.names['s1'])
    clientRunFilesBeside(w, ALONGSIDE.version, ALONGSIDE.file)
    // The moments differ by minutes, so that only the run's own subagents'
    // rows can say "10:00": the launch and the subagents' starts (lines 0 to
    // 8) at 9:50, everything from the first call on, up to the cut, at 10:00
    // (the run's own last event is the cut's stop), and then a later event of
    // the main agent's, a tool call from another recorded session put into
    // this one's id, at 10:20.
    fire(w, r.events, 0, 8, yesterdayLocal(9, 50))
    fire(w, r.events, 9, cut, yesterdayLocal(10))
    const other = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    const call = other.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === undefined && e['tool_name'] === 'Bash')
    replayRecordedSession(w, other, { sessionId: String(r.events[0]!['session_id']), lines: (l) => l === call, env: clockAt(yesterdayLocal(10, 20)) })
    await drainStaging(w)
    expect(sql<{ t: number }>(w, "SELECT MAX(created_at) AS t FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Bash' AND json_extract(metadata_json, '$._writer_agent_id') IS NULL")[0]!.t, 'a later event of the main agent is in the store').toBe(yesterdayLocal(10, 20))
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
