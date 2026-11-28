/**
 * journal-workflow-reading, unit fx10-reword-reading: scenarios reworded
 * under D693 to what a recording holds, bound from it.
 *
 * Bound here:
 *  - D481 and D482, the session after a /clear reads each subagent apart:
 *    terminal-clear-with-subagents-running (2.1.330). A workflow of 3, the
 *    subagent "fast" finishing after one Bash call, "slow1" and "slow2"
 *    inside `sh pause.sh 90` when /clear is typed. Claude Code records a
 *    tool call when it returns, so the slow ones have no row for it until
 *    after the /clear (lines 44 and 47 of the recording).
 *
 * The scenario's "agent-a01", "agent-a02" and "agent-a03" are the
 * recording's three subagents in the order they started: names for
 * recorded ids, as the other steps of this feature use them.
 */
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { recordedWorkflow, oneLineBeside } from './journal-workflows.steps.js'
import { mcpOver, parseTool } from '../world.js'
import { buildClearPacket, PACKET_BUDGET_CHARS } from '../../../src/checkpoints.js'
import { briefsForPacket } from '../../../src/brief-policy.js'
import { openRunsOf, composeRunsSection } from '../../../src/packet-runs.js'

interface Fx10World extends WorkflowReadingWorld {
  /** The scenario's recorded run (the outline's counts). */
  r10?: { events: Array<Record<string, unknown>>; resultAt: number; run: string; label: string; subagents: number; notes: string; summarized?: number; nostop?: number; result?: string }
  c10?: {
    events: Array<Record<string, unknown>>
    run: string
    /** The scenario's names for the three subagents, in start order. */
    names: Record<string, string>
    clearAt: number
    /** The last recorded line replayed so far, and the last this scenario replays. */
    replayed: number
    until: number
    read?: { lanes: Array<{ agent_id: string; outcome: string }>; run_read: { facts: { state: string } } }
    store?: { starts: Array<{ agent_id: string; stopped_at: number | null }>; calls: Array<{ writer: string; tool: string }> }
  }
}

const CLEARING = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }
const NAMES = ['agent-a01', 'agent-a02', 'agent-a03']
const FIRST_STOP_OF_NEW_SESSION = 42
const LAST_CALL_RETURNED = 48

interface Lane { node_count: number; nodes: Array<{ nodeId: string; content: string; metadata: Record<string, unknown> }> }

const laneOf = async (w: Fx10World, writer: string): Promise<Lane> => {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { writer } })) as unknown as Lane
}

const sqlRows = <T>(w: Fx10World, sql: string): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all() as T[] } finally { db.close() }
}

const smallRead = (w: Fx10World): { ended_with_a_summary: { count: number; listed: Array<{ agent_id: string; outcome: string; summary_pointer: string }> }; named: Array<{ agent_id: string }> } =>
  (w.read as Record<string, unknown>)['run_read'] as never

export const workflowReadingFx10Definer = (reg: Registry<Fx10World>): void => {
  const open = async (w: Fx10World, replayedTo: (clearAt: number) => number, until: number): Promise<void> => {
    const events = recordedSession(CLEARING.version, CLEARING.file)
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    expect(starts).toHaveLength(3)
    const to = replayedTo(clearAt)
    w.c10 = { events, run: launch.run, names: Object.fromEntries(NAMES.map((n, i) => [n, starts[i]!])), clearAt, replayed: to, until }
    await openCaptureWorld(w)
    clientRunFilesBeside(w, CLEARING.version, CLEARING.file)
    replayRecordedSession(w, events, { lines: (l) => l <= to })
    await drainStaging(w)
  }
  const idOf = (w: Fx10World, name: string): string => {
    const id = w.c10!.names[name]
    expect(id, `${name} is one of the recording's three subagents`).toBeDefined()
    return id!
  }
  const readRun = async (w: Fx10World): Promise<void> => {
    const c = w.c10!
    if (c.until > c.replayed) {
      replayRecordedSession(w, c.events, { lines: (l) => l > c.replayed && l <= c.until })
      c.replayed = c.until
      await drainStaging(w)
    }
    const client = w.client ?? await mcpOver(w)
    c.read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: c.run } })) as never
  }
  const callOf = (w: Fx10World, id: string): Record<string, unknown> => {
    const calls = w.c10!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id)
    expect(calls, `the recording holds one tool call of ${id}`).toHaveLength(1)
    return calls[0]!
  }

  // ── D481: the session after a /clear reads what each subagent was doing ──
  reg.define(/^the workflow run "r7" of 3 subagents still open, "agent-a01" ended with its summary and "agent-a02" and "agent-a03" not yet ended, the lane of "agent-a01" holding its tool call and the other two lanes none yet$/, async (w: Fx10World) => {
    await open(w, (clearAt) => clearAt - 1, FIRST_STOP_OF_NEW_SESSION)
    const c = w.c10!
    const [a01, a02, a03] = NAMES.map((n) => idOf(w, n)) as [string, string, string]
    // The recording: the first subagent stopped, the other two did not, and
    // only the first made a tool call that returned before the /clear.
    const before = c.events.slice(0, c.clearAt)
    expect(before.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => e['agent_id'])).toEqual([a01])
    expect(before.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] !== undefined).map((e) => e['agent_id'])).toEqual([a01])
    // The store: the same, read off its rows.
    const lane = async (id: string): Promise<number> => (await laneOf(w, id)).node_count
    expect(await lane(a01), 'the lane of agent-a01: its call and its summary').toBe(2)
    expect(await lane(a02)).toBe(0)
    expect(await lane(a03)).toBe(0)
  })

  reg.define(/^the client sent for it, before the developer typed \/clear, (3) starts, (1) stop and (1) tool call$/, (w: Fx10World, starts: unknown, stops: unknown, calls: unknown) => {
    const before = w.c10!.events.slice(0, w.c10!.clearAt)
    const count = (name: string, agentOnly = false): number => before.filter((e) => e['hook_event_name'] === name && (!agentOnly || e['agent_id'] !== undefined)).length
    expect(count('SubagentStart')).toBe(Number(starts))
    expect(count('SubagentStop')).toBe(Number(stops))
    expect(count('PostToolUse', true)).toBe(Number(calls))
  })

  reg.define(/^the developer asks the session after the \/clear to reorient and its agent reads the run "r7"$/, async (w: Fx10World) => {
    await readRun(w)
  })

  reg.define(/^the agent that reads the run sees each of "agent-a01", "agent-a02" and "agent-a03" with its own lane, every row in it written by that subagent$/, async (w: Fx10World) => {
    const c = w.c10!
    expect(c.read!.run_read.facts.state).toBe('open')
    const outcomes = Object.fromEntries(c.read!.lanes.map((l) => [l.agent_id, l.outcome]))
    expect(outcomes).toEqual({ [idOf(w, 'agent-a01')]: 'ended with a summary', [idOf(w, 'agent-a02')]: 'not yet ended', [idOf(w, 'agent-a03')]: 'not yet ended' })
    for (const name of NAMES) {
      const id = idOf(w, name)
      const lane = await laneOf(w, id)
      expect(lane.nodes.every((n) => n.metadata['_writer_agent_id'] === id && n.metadata['_writer'] === `workflow-subagent@${id}`), `every row of the lane of ${name}`).toBe(true)
    }
    // The first subagent's lane holds its call and its summary; the others' lanes hold nothing yet.
    expect((await laneOf(w, idOf(w, 'agent-a01'))).nodes.map((n) => n.metadata['tool_name'] ?? n.metadata['kind']).sort()).toEqual(['Bash', 'subagent-summary'])
    expect((await laneOf(w, idOf(w, 'agent-a02'))).node_count).toBe(0)
    expect((await laneOf(w, idOf(w, 'agent-a03'))).node_count).toBe(0)
  })

  reg.define(/^the agent sees the main agent's rows from before the \/clear in the main lane, apart from the subagents'$/, async (w: Fx10World) => {
    const main = await laneOf(w, 'main')
    const tools = main.nodes.map((n) => n.metadata['tool_name']).filter((t) => typeof t === 'string')
    expect(tools, 'the main agent\'s own Bash and Workflow calls from before the /clear').toEqual(expect.arrayContaining(['Bash', 'Workflow']))
    expect(main.nodes.filter((n) => n.metadata['_writer_agent_id'] !== undefined), 'no row of a subagent in the main lane').toEqual([])
    const a01Call = (await laneOf(w, idOf(w, 'agent-a01'))).nodes.find((n) => n.metadata['tool_name'] === 'Bash')!
    expect(main.nodes.map((n) => n.nodeId)).not.toContain(a01Call.nodeId)
  })

  reg.define(/^the session after the \/clear reads the store$/, (w: Fx10World) => {
    const c = w.c10!
    c.store = {
      starts: sqlRows<{ agent_id: string; stopped_at: number | null }>(w, "SELECT agent_id, stopped_at FROM session_registry WHERE agent_id != '' AND started_at IS NOT NULL"),
      calls: sqlRows<{ writer: string; tool: string }>(w, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS writer, json_extract(metadata_json, '$.tool_name') AS tool FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL AND json_extract(metadata_json, '$.tool_name') IS NOT NULL"),
    }
  })

  reg.define(/^a reader of the store by plain SQL finds the (3) starts, the (1) stop and the (1) tool call, each naming its writer$/, (w: Fx10World, starts: unknown, stops: unknown, calls: unknown) => {
    const { starts: s, calls: k } = w.c10!.store!
    const ids = NAMES.map((n) => idOf(w, n))
    expect(s.map((r) => r.agent_id).sort()).toEqual([...ids].sort())
    expect(s).toHaveLength(Number(starts))
    expect(s.filter((r) => r.stopped_at !== null).map((r) => r.agent_id)).toEqual([ids[0]])
    expect(s.filter((r) => r.stopped_at !== null)).toHaveLength(Number(stops))
    expect(k).toHaveLength(Number(calls))
    expect(k[0]).toEqual({ writer: ids[0], tool: 'Bash' })
  })

  // ── D482: no subagent's row reads as another's after a /clear ────────
  // The recording goes on to the slow subagents' calls (lines 44 and 47),
  // returned in the new session; the third subagent's stop (line 49) is
  // not replayed, so the run is still open.
  reg.define(/^the workflow run "r7" of 3 subagents still open, "agent-a01", "agent-a02" and "agent-a03" having made 1 tool call each, the last two returning after the developer typed \/clear$/, async (w: Fx10World) => {
    await open(w, () => LAST_CALL_RETURNED, LAST_CALL_RETURNED)
    const c = w.c10!
    const [a01, a02, a03] = NAMES.map((n) => idOf(w, n)) as [string, string, string]
    const at = (id: string): number => c.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id)
    expect(at(a01)).toBeLessThan(c.clearAt)
    expect(at(a02)).toBeGreaterThan(c.clearAt)
    expect(at(a03)).toBeGreaterThan(c.clearAt)
    expect(at(a03)).toBeLessThanOrEqual(LAST_CALL_RETURNED)
    expect(c.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === a03), 'the third subagent has not stopped').toBeGreaterThan(LAST_CALL_RETURNED)
  })

  reg.define(/^the agent that reads the run sees 1 tool call under each of "agent-a01", "agent-a02" and "agent-a03", each naming its own subagent as writer$/, async (w: Fx10World) => {
    expect(w.c10!.read!.run_read.facts.state).toBe('open')
    for (const name of NAMES) {
      const id = idOf(w, name)
      const call = callOf(w, id)
      const rows = (await laneOf(w, id)).nodes.filter((n) => typeof n.metadata['tool_name'] === 'string')
      expect(rows, `one tool call under ${name}`).toHaveLength(1)
      expect(rows[0]!.metadata).toMatchObject({ _writer_agent_id: id, _writer: `workflow-subagent@${id}`, tool_use_id: call['tool_use_id'] })
      expect(rows[0]!.content).toContain(String((call['tool_input'] as Record<string, unknown>)['command']))
    }
  })

  // ── D496's outline: the line beside the result of a run of <subagents> ──
  // Row [1]: workflow-1-subagent-1-call (2.1.328), result ["one"]. Row [2]:
  // r-mix (2.1.332), a reviewer under a brief that starts a worker, a
  // default subagent and a turn-limited one that sends no stop: its result
  // is ["s1","s2",""]. The main agent's turn ends after the launch (its Stop),
  // and the result arrives as a prompt of a turn of its own.
  const RESULT_RUNS: Record<string, { version: string; file: string }> = {
    '1|1|0': { version: '2.1.328', file: 'workflow-1-subagent-1-call.ndjson' },
    '3|2|1': { version: '2.1.332', file: 'r-mix.ndjson' },
  }
  const resultOf = (e: Record<string, unknown>): string => /<result>([\s\S]*?)<\/result>/.exec(String(e['prompt']))![1]!

  reg.define(/^the main agent launched the workflow run "r7" of (\d+) subagents and has since moved on to other work$/, async (w: Fx10World, n: unknown) => {
    // The recording is chosen by the row's counts, which the next step
    // gives: hold the count here, open the world there.
    w.r10 = { events: [], resultAt: -1, run: '', label: '', subagents: Number(n), notes: '' }
  })

  reg.define(/^(\d+) of them ended with a summary and (\d+) ended without a stop event$/, async (w: Fx10World, summarized: unknown, nostop: unknown) => {
    const r = w.r10!
    const rec = RESULT_RUNS[`${String(r.subagents)}|${String(summarized)}|${String(nostop)}`]
    expect(rec, 'a recording holds a run of this size and these counts').toBeDefined()
    const wf = recordedWorkflow(rec!.file, rec!.version)
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stops = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop' && typeof e['agent_id'] === 'string' && starts.includes(String(e['agent_id']))).map((e) => String(e['agent_id']))
    expect(starts).toHaveLength(r.subagents)
    expect(stops).toHaveLength(Number(summarized))
    expect(starts.filter((id) => !stops.includes(id))).toHaveLength(Number(nostop))
    // The main agent moved on: its turn ended (a Stop) before the result came.
    expect(wf.events.findIndex((e, i) => i > wf.launchLine && i < wf.resultLine && e['hook_event_name'] === 'Stop' && e['agent_id'] === undefined)).toBeGreaterThan(-1)
    Object.assign(r, { events: wf.events, resultAt: wf.resultLine, run: wf.run, label: wf.label, summarized: Number(summarized), nostop: Number(nostop) })
    Object.assign(w, { run: wf.run, label: wf.label, events: wf.events, resultAt: wf.resultLine })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, rec!.version, wf.file)
    replayRecordedSession(w, wf.events, { lines: (l) => l < wf.resultLine })
  })

  reg.define(/^the workflow's result as the client sends it reads (\[.*\])$/, (w: Fx10World, text: unknown) => {
    const r = w.r10!
    expect(resultOf(w.events![w.resultAt!]!)).toBe(String(text))
    r.result = String(text)
  })

  reg.define(/^the main agent receives beside the result one line from treecontext that names the run "r7" and says (\d+) ended with a summary and (\d+) ended without a stop event$/, (w: Fx10World, summarized: unknown, nostop: unknown) => {
    const r = w.r10!
    const line = oneLineBeside(w as { beside?: string | null })
    expect(line.startsWith(`treecontext: workflow run "${r.run}" `)).toBe(true)
    expect(line).toContain(`: ${String(r.subagents)} subagent${r.subagents === 1 ? '' : 's'}, ${String(summarized)} ended with a summary, 0 stopped leaving no summary, ${String(nostop)} ended without a stop event; `)
  })

  reg.define(/^that line says how to read the run "r7" and how to read one subagent's lane$/, (w: Fx10World) => {
    const r = w.r10!
    expect(oneLineBeside(w as { beside?: string | null }).endsWith(` Read the run: treecontext_export with run "${r.run}"; one subagent's lane: treecontext_export with writer set to its id.`)).toBe(true)
  })

  reg.define(/^the main agent receives the result (\[.*\]) byte for byte as the client sent it$/, (w: Fx10World, text: unknown) => {
    // The result is the client's prompt, which the hook does not carry back:
    // what the main agent reads is the payload as recorded, and the hook's
    // reply holds no copy of the result's text to put in its place.
    expect(resultOf(w.events![w.resultAt!]!)).toBe(String(text))
    expect(oneLineBeside(w as { beside?: string | null })).not.toContain(String(text))
  })

  reg.define(/^the hook's output carries the line as added context and leaves the client's result text unchanged$/, (w: Fx10World) => {
    // emittedBeside read the hook's whole output: only added context, nothing else.
    expect(w.beside).toEqual(expect.any(String))
    const note = taskNotificationOf(String(w.events![w.resultAt!]!['prompt']))
    expect(note?.taskId, 'the result is the notification of the run\'s task').toBeTruthy()
  })

  // ── D522: a read of a small run lists the ended by pointer, never by text ──
  // r-mix-summary (2.1.332, D1335): "agent-a01" is the reviewer (its report
  // "login checked", unlike its label "s1"), "agent-a02" the default
  // subagent ("s2") and "agent-a03" the turn-limited one that sent no stop.
  // The run is read after its result arrived.
  reg.define(/^the workflow run "r7" of 3 subagents: "agent-a01" ended with the summary "(login checked)", "agent-a02" ended with a summary and "agent-a03" ended without a stop event$/, async (w: Fx10World, text: unknown) => {
    const wf = recordedWorkflow('r-mix-summary.ndjson', '2.1.332')
    const byType = (t: string): string => String(wf.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
    const ids = { 'agent-a01': byType('reviewer'), 'agent-a02': byType('workflow-subagent'), 'agent-a03': byType('limited1') }
    const stopped = new Set(wf.events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id'])))
    expect([ids['agent-a01'], ids['agent-a02']].every((id) => stopped.has(id)) && !stopped.has(ids['agent-a03'])).toBe(true)
    // The reviewer's report is the summary the Given names.
    const handback = wf.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === ids['agent-a01'])!
    expect((handback['tool_input'] as Record<string, unknown>)['message']).toBe(String(text))
    Object.assign(w, { run: wf.run, label: wf.label, events: wf.events, resultAt: wf.resultLine, agents: ids })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.332', wf.file)
    replayRecordedSession(w, wf.events, { lines: (l) => l <= wf.resultLine })
    await drainStaging(w)
  })

  reg.define(/^the agent that reads the run sees "agent-a01" and "agent-a02" listed as ended with a summary$/, (w: Fx10World) => {
    const rr = smallRead(w)
    expect(rr.ended_with_a_summary.listed.map((n) => n.agent_id).sort()).toEqual([w.agents!['agent-a01']!, w.agents!['agent-a02']!].sort())
    expect(rr.ended_with_a_summary.listed.every((n) => n.outcome === 'ended with a summary')).toBe(true)
    expect(rr.ended_with_a_summary.count).toBe(2)
    expect(rr.named.map((n) => n.agent_id)).toEqual([w.agents!['agent-a03']])
  })

  reg.define(/^the agent sees a pointer to the summary of "agent-a01" and not the text "(login checked)"$/, async (w: Fx10World, text: unknown) => {
    const entry = smallRead(w).ended_with_a_summary.listed.find((n) => n.agent_id === w.agents!['agent-a01'])!
    // The pointer is the summary's own row: reading it gives the text; the
    // entry itself carries only the pointer (no field of it holds the text
    // but the label, which is the client's own word for the subagent).
    const client = w.client ?? await mcpOver(w)
    const row = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: entry.summary_pointer } })) as { nodes?: Array<{ nodeId: string; content: string }>; content?: string }
    expect(JSON.stringify(row)).toContain(`"${String(text)}"`)
    expect(Object.keys(entry).sort()).toEqual(['agent_id', 'label', 'lane_holds', 'outcome', 'saw', 'summary_pointer'])
    expect(entry.summary_pointer).toMatch(/^[0-9a-f]{32}$/)
    // The text is the subagent's report, unlike its label, so its absence can
    // be told from the label's presence: nowhere in the read of the run.
    expect(JSON.stringify(entry), 'the entry carries the pointer, not the summary\'s text').not.toContain(String(text))
    expect(JSON.stringify((w.read as Record<string, unknown>)['run_read']), 'the read of the run does not carry the summary\'s text').not.toContain(String(text))
  })

  // ── D491: the list of subagents not yet ended has no number of its own ──
  // terminal-clear-with-subagents-running (2.1.330): a workflow of 3, one
  // subagent ended and 2 inside `sh pause.sh 90` when /clear is typed. The
  // recording's own /clear is what the When fires (the shared step).
  reg.define(/^the workflow run "r7" of (3) subagents still open, (2) of them not yet ended$/, async (w: Fx10World, subagents: unknown, pending: unknown) => {
    await open(w, (clearAt) => clearAt - 1, 0)
    const c = w.c10!
    const before = c.events.slice(0, c.clearAt)
    const started = before.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stopped = before.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    expect(started).toHaveLength(Number(subagents))
    expect(started.filter((id) => !stopped.includes(id))).toHaveLength(Number(pending))
    Object.assign(w, { events: c.events, launchSession: String(c.events[0]!['session_id']), notYetEnded: started.filter((id) => !stopped.includes(id)) })
  })

  reg.define(/^the packet with both named stays under its limit$/, (w: Fx10World) => {
    // The production builder over the store the replay wrote: the run's section
    // names every subagent not yet ended and the whole packet fits.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const now = Date.now() / 1000
      const open = openRunsOf(db as never, null, [w.launchSession!])
      expect(open).toHaveLength(1)
      const briefs = briefsForPacket(db as never, null, now)
      const packet = buildClearPacket(db as never, [w.launchSession!], now, '2026-11-27', briefs.aside, { compose: (room) => composeRunsSection(open, room, now), briefs: { full: 0, one: 0 } })
      for (const id of w.notYetEnded!) expect(packet.text, 'the section names each in full').toContain(id)
      expect(packet.text.length).toBeLessThan(PACKET_BUDGET_CHARS)
    } finally { db.close() }
  })

  reg.define(/^the packet handed to the new session's agent names both subagents not yet ended$/, (w: Fx10World) => {
    expect(w.notYetEnded).toHaveLength(2)
    const section = w.packet!.split('\n').filter((l) => l.includes(w.run ?? '') || w.notYetEnded!.some((id) => l.includes(id)))
    for (const id of w.notYetEnded!) expect(w.packet, `the packet names ${id}`).toContain(id)
    expect(w.packet!).toMatch(/2 not yet ended/)
    // The ended subagent is not named, and no count stands where names do.
    const ended = w.c10!.events.find((e) => e['hook_event_name'] === 'SubagentStop' && typeof e['agent_id'] === 'string' && !w.notYetEnded!.includes(String(e['agent_id'])) && e['agent_type'] === 'workflow-subagent')!
    expect(w.packet).not.toContain(String(ended['agent_id']))
    // step-lint: allow unearned-absence -- the needle is the composer's own overflow phrase (src/packet-runs.ts), which tests/packet-runs.test.ts finds in a packet whose names gave way
    expect(w.packet).not.toContain('counted and not named')
    expect(section.length).toBeGreaterThan(0)
    expect(w.packet!.length).toBeLessThan(PACKET_BUDGET_CHARS)
  })
}
