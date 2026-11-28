/**
 * journal-workflows, unit fx18-workflows (debt round 8).
 *
 * - D513/D514 as D1213 ratified D1182 and the owner's ruling of 2026-11-28
 *   (D1490): nothing drains at the result or at a headless exit; what was
 *   captured in the last seconds waits in the store and becomes rows at the
 *   next drain of any treecontext server open on that store, else when the
 *   next one starts; nothing is lost and each row keeps its event's moment.
 *   The "next drain" is the harness's own (`drainStaging`, the server's
 *   tick, as production configures it). Recordings: workflow-1-subagent-1-call
 *   and workflow-identical-notes (2.1.328, headless, `claude -p`).
 */
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { drainStaging, openCaptureWorld } from '../capture-harness.js'
import { clientRunFilesBeside, recordedSession, replayRecordedSession } from '../standins.js'
import { GUESSED_WRITER_SRCS } from '../../../src/persistence/curated-index.js'
import { type ReplayedEvent } from '../standins.js'
import { openRunWorld, briefFor, startContext, blocks, rawRegistration } from '../run-world.js'
import { hookJson } from '../capture-harness.js'
import { sendBackReason } from '../../../src/first-moment.js'
import { OUTCOME_WITH_SUMMARY } from '../../../src/subagent-endings.js'
import {
  type WorkflowsWorld, type LaneOfRead, sql, agentReadsRunWhole, startedAgents, notesOpen, notesInsert, notesReplay, recordedWorkflow, hookClockAt, yesterdayAt,
} from './journal-workflows.steps.js'
import { CALL_RECORD_WHY } from '../../../src/server/server.js'

/** D513 row 2: the note a1 inserted, its reply, and the export read before its writer was confirmed. */
interface HeadlessNote { reply: Record<string, unknown>; exported: Record<string, unknown> | null }
const headless = new WeakMap<WorkflowsWorld, HeadlessNote>()

interface RunReadNamed { agent_id: string; lane_holds: string; outcome: string }

/** The lane of one subagent as an agent reads it: the journal's query,
 *  scoped to the rows that subagent wrote. */
async function agentReadsLane(w: WorkflowsWorld, agentId: string): Promise<Array<{ content: string; metadata: Record<string, unknown> }>> {
  const client = w.client ?? await mcpOver(w)
  const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { writer: agentId } }))
  const nodes = (read['nodes'] ?? (read['handoff'] as Record<string, unknown> | undefined)?.['nodes']) as Array<Record<string, unknown>> | undefined
  expect(nodes, `the export of the lane of ${agentId}: ${JSON.stringify(read).slice(0, 300)}`).toBeDefined()
  return nodes!.map((n) => ({ content: String(n['content']), metadata: (n['metadata'] ?? {}) as Record<string, unknown> }))
}

export const workflowsFx18Definer = (reg: Registry<WorkflowsWorld>): void => {
  // ── D513 row 1 (D1490): the line counts the run at once; the rows at the next drain ──
  reg.define(/^an agent that reads the run after the next drain of a treecontext server open on the store sees (1) lane, holding (1) tool call row and its summary$/, async (w: WorkflowsWorld, n: unknown, c: unknown) => {
    const [id] = startedAgents(w.wf!)
    // The next drain: the harness's own, the server's tick as production configures it.
    await drainStaging(w)
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lanes = (w.runRead['lanes'] ?? []) as LaneOfRead[]
    expect(lanes.map((l) => l.agent_id)).toEqual([id])
    expect(lanes).toHaveLength(Number(n))
    expect([lanes[0]!.outcome, typeof lanes[0]!.summary]).toEqual([OUTCOME_WITH_SUMMARY, 'string'])
    const listed = ((w.runRead['run_read'] as { ended_with_a_summary: { listed: RunReadNamed[] } }).ended_with_a_summary.listed)
    expect(listed.find((x) => x.agent_id === id)?.lane_holds).toBe(`its lane holds ${String(c)} tool call`)
  })

  reg.define(/^an agent that reads the lane of any one subagent after that drain sees that lane holding its (1) tool call row and its summary$/, async (w: WorkflowsWorld, c: unknown) => {
    for (const id of startedAgents(w.wf!)) {
      const rows = await agentReadsLane(w, id)
      const calls = rows.filter((r) => typeof r.metadata['tool_name'] === 'string')
      const summaries = rows.filter((r) => r.metadata['kind'] === 'subagent-summary')
      expect(calls, id).toHaveLength(Number(c))
      expect(summaries, id).toHaveLength(1)
    }
  })

  // ── D513 row 2 (D1490): a headless exit loses nothing; its last tool calls become rows at the next drain ──
  // workflow-identical-notes (2.1.328, `claude -p`): each subagent makes 2
  // calls, ToolSearch and then treecontext_insert of "no issues found"; the
  // inserts go through this build's server at their recorded place (D802's
  // notesInsert), a1's echo not yet replayed when the reader exports it.
  reg.define(/^a headless session that launches a workflow of (3) default subagents, each making (2) tool calls, the second writing the note "(no issues found)"$/, async (w: WorkflowsWorld, n: unknown, c: unknown, note: unknown) => {
    await notesOpen(w)
    expect(startedAgents(w.wf!)).toHaveLength(Number(n))
    for (const id of startedAgents(w.wf!)) {
      const calls = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id)
      expect(calls, id).toHaveLength(Number(c))
      expect(calls[1]!['tool_name']).toBe('mcp__treecontext__treecontext_insert')
      expect((calls[1]!['tool_input'] as Record<string, unknown>)['content']).toBe(String(note))
    }
  })

  reg.define(/^the workflow subagent "(a1)" that has just inserted its note$/, async (w: WorkflowsWorld, _a1: unknown) => {
    const reply = await notesInsert(w, 0, { echo: false })
    headless.set(w, { reply, exported: null })
  })

  reg.define(/^a reader of the store exports that note before its writer is confirmed$/, async (w: WorkflowsWorld) => {
    const h = headless.get(w)!
    const client = w.client ?? await mcpOver(w)
    h.exported = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: String(h.reply['node_id']) } }))
  })

  reg.define(/^the workflow's result arrives and the session exits at once$/, async (w: WorkflowsWorld) => {
    await notesInsert(w, 1, { echo: true })
    await notesInsert(w, 2, { echo: true })
    // The rest as recorded: the result, then the session's end, nothing of the session after it.
    const last = w.wf!.events.length - 1
    expect(w.wf!.events[last]!['hook_event_name']).toBe('SessionEnd')
    expect(w.wf!.events.slice(w.wf!.resultLine + 1, last).map((e) => e['hook_event_name'])).toEqual(['MessageDisplay', 'Stop'])
    notesReplay(w, last)
  })

  reg.define(/^the reader sees the note, written in a call with no record of its caller, marked as provisionally attributed$/, (w: WorkflowsWorld) => {
    const h = headless.get(w)!
    // The call carried no id of the client's: no record told its writer (D1350).
    expect(h.reply['caller_record']).toBe(CALL_RECORD_WHY.noId)
    const nodes = (h.exported!['nodes'] ?? []) as Array<{ nodeId: string; content: string; metadata: Record<string, unknown> }>
    expect(nodes.map((x) => [x.nodeId, x.content])).toEqual([[String(h.reply['node_id']), 'no issues found']])
    const m = nodes[0]!.metadata
    // Provisional: a guessed writer, with the subagents it may be, never a confirmed one.
    expect(GUESSED_WRITER_SRCS).toContain(m['_writer_src'])
    expect(m['_writer_agent_id']).toBeUndefined()
    expect(((m['_writer_candidates'] ?? []) as Array<{ agent_id: string }>).map((x) => x.agent_id).sort()).toEqual([...startedAgents(w.wf!)].sort())
  })

  reg.define(/^a reader of the store by plain SQL, after the next drain of a treecontext server open on the store, finds all (3) lanes, each holding its (2) tool calls, its note and its summary$/, async (w: WorkflowsWorld, n: unknown, c: unknown) => {
    await drainStaging(w)
    const ids = startedAgents(w.wf!)
    expect(ids).toHaveLength(Number(n))
    for (const id of ids) {
      const rows = sql<{ tool: string | null; kind: string | null; text: string; src: string | null }>(w,
        "SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.kind') AS kind, CAST(content AS TEXT) AS text, json_extract(metadata_json, '$._writer_src') AS src FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
      const recorded = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id).map((e) => String(e['tool_name']))
      expect(rows.filter((r) => r.tool !== null).map((r) => r.tool).sort(), id).toEqual(recorded.sort())
      expect(recorded).toHaveLength(Number(c))
      expect(rows.filter((r) => r.kind === 'subagent-summary'), id).toHaveLength(1)
      // Its note, its writer confirmed by its echo.
      expect(rows.filter((r) => r.tool === null && r.kind === null).map((r) => [r.text, r.src]), id).toEqual([['no issues found', 'echo']])
    }
  })

  // ── D514 (D1490): a headless run alone on its store loses nothing; the next server's start drains it ──
  // workflow-1-subagent-1-call (2.1.328, `claude -p`), each event fired
  // through the commands install wires at a moment of yesterday's (the
  // hook's clock set at its receipt, a second after the event before it),
  // nothing draining; the later session is the recorded second session of
  // session-killed-with-workflow-running (2.1.328, line 15, source startup),
  // its start an hour after, its server's first drain five seconds later.
  const later = new WeakMap<WorkflowsWorld, { first: number; startAt: number; drainAt: number }>()
  reg.define(/^a headless session that launched a workflow of (1) default subagent, making (1) tool call and ending with a final message, and exited as soon as it finished, no treecontext server being open on its store$/, async (w: WorkflowsWorld, n: unknown, c: unknown) => {
    w.wf = recordedWorkflow('workflow-1-subagent-1-call.ndjson', '2.1.328')
    const ids = startedAgents(w.wf)
    expect(ids).toHaveLength(Number(n))
    expect(w.wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === ids[0])).toHaveLength(Number(c))
    const last = w.wf.events.length - 1
    expect(w.wf.events[last]!['hook_event_name']).toBe('SessionEnd')
    expect(w.wf.events.slice(w.wf.resultLine + 1, last).map((e) => e['hook_event_name'])).toEqual(['MessageDisplay', 'Stop'])
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', w.wf.file)
    const first = yesterdayAt('10:00:00')
    for (let i = 0; i <= last; i++) replayRecordedSession(w, w.wf.events, { lines: (l) => l === i, env: { ...hookClockAt(first + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    later.set(w, { first, startAt: yesterdayAt('11:00:00'), drainAt: yesterdayAt('11:00:05') })
  })

  reg.define(/^a later session starts in the same checkout and its server drains the store$/, async (w: WorkflowsWorld) => {
    const t = later.get(w)!
    const events = recordedSession('2.1.328', 'session-killed-with-workflow-running.ndjson')
    const start = events.findIndex((e, i) => i > 0 && e['hook_event_name'] === 'SessionStart')
    expect(events[start]!['source']).toBe('startup')
    expect(events[start]!['session_id']).not.toBe(w.wf!.events[0]!['session_id'])
    replayRecordedSession(w, events, { lines: (l) => l === start, env: { ...hookClockAt(t.startAt), TC_HOOK_CLOCK_FROZEN: '1' } })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(t.drainAt * 1000))
      await drainStaging(w)
    } finally { vi.useRealTimers() }
  })

  reg.define(/^a reader of the store by plain SQL finds the run's (1) tool call row and (1) summary row, each dated at the moment its hook received its event, before the later session's start$/, (w: WorkflowsWorld, c: unknown, s: unknown) => {
    const t = later.get(w)!
    const [id] = startedAgents(w.wf!)
    const lineOf = (pred: (e: Record<string, unknown>) => boolean): number => w.wf!.events.findIndex(pred)
    const call = lineOf((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id)
    const stop = lineOf((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
    const rows = sql<{ tool: string | null; kind: string | null; use: string | null; at: number }>(w,
      "SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.tool_use_id') AS use, created_at AS at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id!)
    const calls = rows.filter((r) => r.tool !== null)
    const summaries = rows.filter((r) => r.kind === 'subagent-summary')
    expect(calls).toHaveLength(Number(c))
    expect(summaries).toHaveLength(Number(s))
    expect(calls[0]!.use).toBe(String(w.wf!.events[call]!['tool_use_id']))
    expect(calls[0]!.at, 'the call row keeps its event\'s moment').toBe(t.first + call)
    expect(summaries[0]!.at, 'the summary row keeps its stop\'s moment').toBe(t.first + stop)
    for (const r of [...calls, ...summaries]) expect(r.at).toBeLessThan(t.startAt)
    // The later session's start is itself registered at its own moment, after them.
    expect(sql<{ at: number }>(w, "SELECT started_at AS at FROM session_registry WHERE agent_id = '' AND session_id != ?", String(w.wf!.events[0]!['session_id'])).map((r) => r.at)).toEqual([t.startAt])
  })

  // ── D485 as D583, D1491 and D1492 read it: a briefed workflow subagent ──
  // workflow-named-agent-type (2.1.328): a workflow of 2 subagents of the
  // type "reviewer" (lines 12, 14), each making 1 Bash call and stopping
  // (lines 20, 24, its transcript under subagents/workflows/, so the hook
  // reads it as a workflow's). The brief is the harness's, written through
  // the library (the production writer, as D593's binding does). The first
  // reviewer's one row under the key is written through the library as that
  // leg (a leg named through the library, which settles its key as its
  // own, flat-store.ts); its second stop is its recorded stop fired again
  // unchanged, so only the registration's count keeps it from a second
  // send-back, as journal-legs's "never sent back a second time" does.
  interface Briefed { events: Array<Record<string, unknown>>; starts: number[]; stops: number[]; ids: string[]; session: string; fired: ReplayedEvent[]; stopOut: string[]; secondOut: string; afterFirst?: Record<string, unknown> }
  const briefed = new WeakMap<WorkflowsWorld, Briefed>()
  const B = (w: WorkflowsWorld): Briefed => briefed.get(w)!
  const RUN = 'r1'
  const KEY = 'login-form'
  const stopOutOf = (fired: ReplayedEvent[]): string => {
    const f = fired.filter((x) => x.event === 'SubagentStop')
    expect(f, 'one stop fired').toHaveLength(1)
    expect(f[0]!.hooks).toContain('subagent-stop')
    return f[0]!.stdout.join('')
  }

  reg.define(/^a brief row for the reviewer role that names the run "(r1)" and the key "(login-form)" and names the reviewer as the one who will checkpoint it$/, async (w: WorkflowsWorld, run: unknown, key: unknown) => {
    expect([run, key]).toEqual([RUN, KEY])
    await openRunWorld(w, { sessionStart: false })
    await briefFor(w, 'reviewer', RUN, KEY, { checkpointer: 'reviewer' })
  })

  reg.define(/^a workflow launches (2) subagents of the reviewer role$/, (w: WorkflowsWorld, n: unknown) => {
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' ? [i] : []))
    expect(starts.map((i) => events[i]!['agent_type'])).toEqual(Array.from({ length: Number(n) }, () => 'reviewer'))
    const ids = starts.map((i) => String(events[i]!['agent_id']))
    expect(stops.map((i) => String(events[i]!['agent_id']))).toEqual(ids)
    // A workflow's subagents: each stop names its transcript under the run's workflows folder.
    for (const i of stops) expect(String(events[i]!['agent_transcript_path'])).toMatch(/\/subagents\/workflows\/wf_[^/]+\/agent-[0-9a-f]+\.jsonl$/)
    const fired = replayRecordedSession(w, events, { lines: (l) => l <= starts.at(-1)! })
    const session = String(events[starts[0]!]!['session_id'])
    briefed.set(w, { events, starts, stops, ids, session, fired, stopOut: [], secondOut: '' })
    for (const id of ids) {
      const r = rawRegistration(w, { sessionId: session, agentId: id })
      expect([r['run'], r['run_key'], r['key_src'], r['checkpointer']]).toEqual([RUN, KEY, 'inferred', 'reviewer'])
    }
  })

  reg.define(/^the first reviewer writes one row under the key "(login-form)", so the key is its own, and stops with no checkpoint written$/, async (w: WorkflowsWorld, key: unknown) => {
    const b = B(w)
    // Its Bash call, as recorded, then its one row under the key.
    replayRecordedSession(w, b.events, { lines: (l) => l > b.starts.at(-1)! && l < b.stops[0]! })
    const ref = { sessionId: b.session, agentId: b.ids[0]! }
    await w.store!.insert(`plan: ${String(key)} -- read the trail, then review what is missing`, { leg: ref, metadata: { run: RUN, key: String(key) } })
    expect(rawRegistration(w, ref)['key_src'], 'its write made the key its own').toBe('own')
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint'")).toEqual([])
    b.stopOut.push(stopOutOf(replayRecordedSession(w, b.events, { lines: (l) => l === b.stops[0]! })))
    b.afterFirst = rawRegistration(w, ref)
  })

  reg.define(/^the first reviewer stops a second time, still with no checkpoint written$/, (w: WorkflowsWorld) => {
    const b = B(w)
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint'")).toEqual([])
    b.stopOut.push(stopOutOf(replayRecordedSession(w, b.events, { lines: (l) => l === b.stops[0]! })))
  })

  reg.define(/^the second reviewer stops having written nothing under any key$/, (w: WorkflowsWorld) => {
    const b = B(w)
    replayRecordedSession(w, b.events, { lines: (l) => l > b.stops[0]! && l < b.stops[1]! })
    // Nothing of its under any key before its stop: no row it wrote names a key, and its key is still inferred.
    expect(sql(w, "SELECT json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.key') IS NOT NULL", b.ids[1]!), 'only the door\'s own first-moment row names its key').toEqual([{ kind: 'first-moment' }])
    expect(rawRegistration(w, { sessionId: b.session, agentId: b.ids[1]! })['key_src']).toBe('inferred')
    b.secondOut = stopOutOf(replayRecordedSession(w, b.events, { lines: (l) => l === b.stops[1]! }))
  })

  reg.define(/^the context the subagent-start hook emits for each reviewer names the reviewer as the one who will checkpoint "(login-form)" at the end, and says its first write under a key of the run makes that key its own$/, (w: WorkflowsWorld, key: unknown) => {
    const b = B(w)
    const starts = b.fired.filter((f) => f.event === 'SubagentStart')
    expect(starts.map((f) => f.payload['agent_id'])).toEqual(b.ids)
    for (const f of starts) {
      expect(f.hooks).toContain('subagent-start')
      const context = startContext(f.stdout.join(''))
      expect(context, 'the reviewer was handed a context').not.toBeNull()
      expect(context).toContain(`Your instructions name "reviewer" as the one who will checkpoint "${String(key)}" at the end.`)
      expect(context).toContain(`treecontext: you are the reviewer leg of the run "${RUN}", under the key "${String(key)}", inferred from the brief in effect for your role. Your first write under a key of the run makes that key your own.`)
    }
  })

  reg.define(/^the subagent-stop hook's output blocks the first reviewer's first stop once, naming the key "(login-form)" and the missing checkpoint$/, (w: WorkflowsWorld, key: unknown) => {
    const b = B(w)
    const out = hookJson(b.stopOut[0]!)
    expect(out?.['decision']).toBe('block')
    const reason = String(out!['reason'])
    expect(reason).toContain(sendBackReason('reviewer', RUN, String(key)))
    expect(reason).toContain(`no checkpoint under the key "${String(key)}" on the run "${RUN}" newer than your start`)
    // Once: counted on the registration at that stop, the leg still live.
    const r = b.afterFirst!
    expect([r['send_backs'], r['ended'], r['stopped_at']]).toEqual([1, null, null])
  })

  reg.define(/^the subagent-stop hook's output for the first reviewer's second stop does not block it$/, (w: WorkflowsWorld) => {
    const b = B(w)
    expect(b.stopOut).toHaveLength(2)
    expect(blocks(b.stopOut[1]!)).toBe(false)
    const r = rawRegistration(w, { sessionId: b.session, agentId: b.ids[0]! })
    expect(r['send_backs'], 'sent back once, never twice').toBe(1)
    expect(r['stopped_at'], 'it ended at its second stop').not.toBeNull()
  })

  reg.define(/^the subagent-stop hook's output does not block the second reviewer's stop, and the harness looking up the key "(login-form)" on the run "(r1)" counts the second reviewer as one keyless leg$/, (w: WorkflowsWorld, key: unknown, run: unknown) => {
    const b = B(w)
    expect(blocks(b.secondOut)).toBe(false)
    const r = rawRegistration(w, { sessionId: b.session, agentId: b.ids[1]! })
    expect([r['send_backs'], r['key_src']]).toEqual([0, 'inferred'])
    const l = w.store!.lookupKey({ run: String(run), key: String(key) })
    expect(l.facts.keylessLegs).toBe(1)
    const second = l.legs.find((g) => g.agentId === b.ids[1]!)!
    const first = l.legs.find((g) => g.agentId === b.ids[0]!)!
    expect([second.keyless, first.keyless]).toEqual([true, false])
  })
}
