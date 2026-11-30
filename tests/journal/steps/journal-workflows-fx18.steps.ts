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
import { type ReplayedEvent } from '../standins.js'
import { openRunWorld, briefFor, startContext, blocks, rawRegistration } from '../run-world.js'
import { hookJson } from '../capture-harness.js'
import { sendBackReason } from '../../../src/first-moment.js'
import { runWorker, type Outcome } from '../standins.js'
import { waitForFile } from '../run-world.js'
import { type TicketFields } from '../../../src/ticket.js'
import { FlatStore } from '../../../src/flat-store.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { ENDED_NO_STOP, OUTCOME_NO_STOP, NOTICED_BY_AGENT_RETURN } from '../../../src/subagent-endings.js'
import { WORKER_AGENT_ID } from '../../../src/persistence/leg-registry.js'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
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
    expect(m['_writer_src'], 'stamped as a guess while 3 subagents and the main agent are live').toBe('concurrent')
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

  // ── D328 as D547 amends it: never called cut (workflows:403) ──
  // "explorer": agent-tool-turn-limit-6 (2.1.328), the Agent-tool subagent
  // of the type limited6, 6 Bash calls and no stop event, the Agent tool's
  // return (line 23) the client's event that shows it over. The worker: a
  // `treecontext run` of this build (the stand-in child), ended by SIGTERM.
  // "scout": tests/fixtures/installs/0.1.0-beta.4/cut-legs, a store the
  // published 0.1.0-beta.4 wrote, its three briefed legs recorded as cut at
  // the session's restart (2.1.327 terminal-clear-stop-restart, steps B and
  // C), a copy of it opened by this build; "scout" is its first leg.
  interface NeverCut { events: Array<Record<string, unknown>>; explorer: string; at: number; worker: { sessionId: string; agentId: string } | null; scoutDb: string | null; scoutStore: FlatStore | null; scoutBefore: Array<Record<string, unknown>> }
  const neverCut = new WeakMap<WorkflowsWorld, NeverCut>()
  const N = (w: WorkflowsWorld): NeverCut => neverCut.get(w)!
  const CUT_LEGS = new URL('../../fixtures/installs/0.1.0-beta.4/cut-legs/treecontext.db', import.meta.url)
  const SCOUT = 'a50f7f041a1ab57cb'
  const regOf = (db: string, agentId: string): Array<Record<string, unknown>> => {
    const d = new DatabaseSync(db, { readOnly: true })
    try { return d.prepare('SELECT * FROM session_registry WHERE agent_id = ?').all(agentId) as Array<Record<string, unknown>> } finally { d.close() }
  }

  reg.define(/^a session with no workflow whose main agent started the subagent "(explorer)" with the Agent tool, which made (6) tool calls and stopped at its turn limit with no stop event sent$/, async (w: WorkflowsWorld, _name: unknown, n: unknown) => {
    const events = recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson')
    const ret = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent')
    const explorer = String((events[ret]!['tool_response'] as Record<string, unknown>)['agentId'])
    expect(events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === explorer && e['tool_name'] === 'Bash')).toHaveLength(Number(n))
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStop'), 'no stop event sent').toEqual([])
    expect(events.some((e) => e['tool_name'] === 'Workflow'), 'no workflow').toBe(false)
    await openCaptureWorld(w)
    // Each event at a moment of yesterday's, a second after the one before (the hook's clock at its receipt).
    const base = yesterdayAt('14:30:00')
    for (let i = 0; i < ret; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: { ...hookClockAt(base + i), TC_HOOK_CLOCK_FROZEN: '1' } })
    await drainStaging(w)
    expect(regOf(w.dbPath!, explorer).map((r) => [r['ended'], r['stopped_at']]), 'live before its return').toEqual([[null, null]])
    neverCut.set(w, { events, explorer, at: base + ret, worker: null, scoutDb: null, scoutStore: null, scoutBefore: [] })
  })

  reg.define(/^a headless worker the journal saw ended by a signal$/, async (w: WorkflowsWorld) => {
    const go = join(w.home!, `go-${randomUUID().slice(0, 8)}`)
    w.facts ??= {}
    w.legs ??= {}
    const ticket = { run: 'r2', key: 'build', role: 'builder', parent: { id: w.sessionId!, cli: 'claude-code' }, checkpointer: 'reviewer' } as TicketFields
    const done: Promise<Outcome> = runWorker(w, { spawner: 'wrapper', prompt: 'wire the submit button', ticket, plan: { first: { waitFor: go } } }, 'worker')
    w.defer(async () => { if (!existsSync(go)) writeFileSync(go, 'go'); await done.catch(() => undefined) })
    await waitForFile(`${go}.ready`, 60_000)
    const reg = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE kind = 'worker' AND agent_type = 'builder'")
    expect(reg).toHaveLength(1)
    process.kill(Number(readFileSync(`${go}.ready`, 'utf8')), 'SIGTERM')
    const o = await done
    N(w).worker = { sessionId: reg[0]!.session_id, agentId: WORKER_AGENT_ID }
    // Windows has no signals: a kill from outside ends the worker with an
    // exit code, which the door reads as an exit, never a cut (README,
    // "Headless workers"; the shard's WIN32_SKIPS). There the worker is the
    // contrast still, a worker's ending kept apart from the subagents'.
    if (process.platform === 'win32') {
      expect(o.line, o.stderr).toMatch(/exited with code \d+ and is retired/)
    } else {
      expect(o.line, o.stderr).toContain('cut')
      expect(sql(w, 'SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ?', reg[0]!.session_id, WORKER_AGENT_ID)).toEqual([{ ended: 'cut' }])
    }
  })

  reg.define(/^a store holding a subagent "(scout)" recorded as cut because its stop event never came$/, async (w: WorkflowsWorld, _scout: unknown) => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-scout-'))
    w.defer(() => rmSync(dir, { recursive: true, force: true }))
    const db = join(dir, 'treecontext.db')
    copyFileSync(CUT_LEGS, db)
    const before = regOf(db, SCOUT)
    // As 0.1.0-beta.4 wrote it: a leg retired as cut at its session's restart, no exit time.
    expect(before.map((r) => [r['kind'], r['ended'], r['stopped_at'], r['noticed_by']])).toEqual([['subagent', 'cut', null, 'session-start hook']])
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(db)), ownsDatabase: true })
    w.defer(async () => { await store.close() })
    const n = N(w)
    n.scoutDb = db
    n.scoutStore = store
    n.scoutBefore = before
  })

  reg.define(/^the client's events show that "(explorer)" is no longer running$/, (w: WorkflowsWorld, _n: unknown) => {
    const n = N(w)
    const ret = n.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent')
    expect((n.events[ret]!['tool_response'] as Record<string, unknown>)['status']).toBe('completed')
    replayRecordedSession(w, n.events, { lines: (l) => l === ret, env: { ...hookClockAt(n.at), TC_HOOK_CLOCK_FROZEN: '1' } })
  })

  reg.define(/^a reader of the store by plain SQL finds "(explorer)" settled then as "ended without a stop event", with the moment it was noticed and the client's event as what noticed it$/, (w: WorkflowsWorld, _n: unknown) => {
    const n = N(w)
    expect(regOf(w.dbPath!, n.explorer).map((r) => [r['ended'], r['noticed_at'], r['noticed_by']])).toEqual([[ENDED_NO_STOP, n.at, NOTICED_BY_AGENT_RETURN]])
  })

  reg.define(/^the reader finds no exit time other than the moment it was noticed, no reason the client did not state, and no summary row for "(explorer)"$/, async (w: WorkflowsWorld, _n: unknown) => {
    const n = N(w)
    await drainStaging(w)
    expect(regOf(w.dbPath!, n.explorer).map((r) => [r['stopped_at'], r['client_error']])).toEqual([[null, null]])
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'", n.explorer)).toEqual([])
    // Its calls are in its lane: the absence above is of a summary, not of the lane.
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') = 'Bash'", n.explorer)).toHaveLength(6)
  })

  // An agent's reads: the session's subagents (`list_lanes_with_no_summary`,
  // each lane with its outcome) and a run's export (each leg's registration
  // as the reader reads it).
  const lanesOf = async (w: WorkflowsWorld, store: FlatStore): Promise<Array<{ agent_id: string; outcome: string }>> => {
    const client = await mcpOver(w, {}, store)
    const read = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: {} } }))
    return ((read['list_lanes_with_no_summary'] as { lanes: Array<{ agent_id: string; outcome: string }> }).lanes)
  }
  const registrationsOf = async (w: WorkflowsWorld, store: FlatStore, run: string): Promise<string[]> => {
    const client = await mcpOver(w, {}, store)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
    return ((read['nodes'] ?? []) as Array<{ content: string; metadata: Record<string, unknown> }>).filter((x) => x.metadata['kind'] === 'leg-registration').map((x) => x.content)
  }
  const agentReads = new WeakMap<WorkflowsWorld, { lanes: Array<{ agent_id: string; outcome: string }>; worker: string[] }>()

  reg.define(/^an agent that reads both records sees "(explorer)" read as "ended without a stop event" and never as "cut"$/, async (w: WorkflowsWorld, _n: unknown) => {
    const n = N(w)
    const lanes = await lanesOf(w, w.store!)
    const worker = await registrationsOf(w, w.store!, 'r2')
    agentReads.set(w, { lanes, worker })
    // The session's one subagent, read with the one outcome, in the subagents' record; never as cut.
    expect(lanes.map((l) => [l.agent_id, l.outcome])).toEqual([[n.explorer, OUTCOME_NO_STOP]])
    for (const line of worker) expect(line).not.toContain(n.explorer)
  })

  reg.define(/^the agent sees the headless worker read as "cut"$/, (w: WorkflowsWorld) => {
    const r = agentReads.get(w)!
    expect(r.worker).toHaveLength(1)
    // Windows: the worker killed from outside exited with a code (above), so
    // its line reads it retired (run-export.ts endedLineOf), never cut.
    if (process.platform === 'win32') expect(r.worker[0]).toMatch(/^treecontext: registration of the builder worker of the run "r2" under the key "build", through the ticket door, .*; it was retired\.$/)
    else expect(r.worker[0]).toMatch(/^treecontext: registration of the builder worker of the run "r2" under the key "build", through the ticket door, .*; it was cut\.$/)
    // Its cut is the worker's, never moved onto the subagent list.
    expect(r.lanes.map((l) => l.agent_id)).toEqual([N(w).explorer])
  })

  reg.define(/^an agent that reads the record of "(scout)" sees "scout" read as "ended without a stop event"$/, async (w: WorkflowsWorld, _s: unknown) => {
    const n = N(w)
    const lanes = await lanesOf(w, n.scoutStore!)
    expect(lanes.filter((l) => l.agent_id === SCOUT).map((l) => l.outcome)).toEqual([OUTCOME_NO_STOP])
    const regs = (await registrationsOf(w, n.scoutStore!, 'r1')).filter((x) => x.includes(`(agent ${SCOUT})`))
    expect(regs).toHaveLength(1)
    // The whole line, so no other word for its ending can stand in it.
    expect(regs[0]).toBe(`treecontext: registration of the workflow-subagent leg (agent ${SCOUT}) of the run "r1" under the key "login-form", through the hooks door, spawned from session ${String(regOf(n.scoutDb!, SCOUT)[0]!['session_id'])}; it ended without a stop event.`)
  })

  reg.define(/^a reader of the store by plain SQL finds no exit time, reason or summary added to "(scout)"$/, (w: WorkflowsWorld, _s: unknown) => {
    const n = N(w)
    const [after] = regOf(n.scoutDb!, SCOUT)
    const [before] = n.scoutBefore
    // What 0.1.0-beta.4 wrote, unchanged: nothing is rewritten by a guess.
    expect([after!['ended'], after!['stopped_at'], after!['noticed_at'], after!['noticed_by']]).toEqual([before!['ended'], null, before!['noticed_at'], before!['noticed_by']])
    expect(after!['client_error'], 'no reason the client never stated').toBeNull()
    const d = new DatabaseSync(n.scoutDb!, { readOnly: true })
    try {
      expect(d.prepare("SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'").all(SCOUT)).toEqual([])
      // The store was opened by this build: its registry carries this build's columns.
      expect(d.prepare('PRAGMA user_version').get()).not.toEqual({ user_version: 37 })
    } finally { d.close() }
  })
}
