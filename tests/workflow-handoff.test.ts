/**
 * What a handoff and an export carry of a workflow's run (unit 15, D567,
 * D586, D589, D591, src/workflow-handoff.ts, src/handoff.ts). Every session
 * here is a recording of Claude Code (tests/fixtures/claude-code-hooks)
 * replayed through the commands install wires. Where a test composes
 * something no recording holds it says so: the chapter summary is the
 * agent's own note (written through the library), a brief is written
 * through the library before the recording (as the read's tests do), and
 * two recordings are replayed into one store, each as its own session.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { buildHandoff } from '../src/handoff.js'
import { leftOutSentence, repliesSentence } from '../src/workflow-handoff.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { spawnWorker } from '../src/ticket-door.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
const launchesOf = (events: Events): Array<{ run: string; label: string }> =>
  events.flatMap((e) => {
    const l = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
    return l ? [{ run: l.run, label: l.label! }] : []
  })

async function replay(w: CaptureWorld, version: string, file: string): Promise<Events> {
  const events = recordedSession(version, file)
  try { clientRunFilesBeside(w, version, file) } catch { /* a recording with no run files */ }
  replayRecordedSession(w, events)
  return events
}

interface Node { nodeId: string; content: string; metadata: Record<string, unknown> }
interface Head {
  nodes: Node[]
  form: string
  workflow_runs?: Array<{ run: string; label?: { text: string; mark: string }; opened_at?: string; state: string; counts: Record<string, number> }>
  workflow_summaries_left_out?: { count: number; says: string }
  workflow_prompts?: Array<{ run: string; agent_id: string; prompt: { text: string } }>
  workflow_replies?: string
  warning?: string
}
const parse = (text: string): Head => JSON.parse(text) as Head
const summaryRows = (h: Head): Node[] => h.nodes.filter((n) => n.metadata['kind'] === 'subagent-summary')

const TAIL = " left out of this handoff: a workflow subagent's summary can quote whatever the subagent saw. "
  + "Export one run with treecontext_export and run set to its id (the file holds each subagent's summary), or read a run in the conversation the same way without a path."
const ONE_LEFT_OUT = "1 workflow subagent's summary was" + TAIL
const THREE_LEFT_OUT = "3 workflow subagents' summaries were" + TAIL
const THREE_REPLIES = "This file holds 3 subagents' replies, written for a script and not for a reader, and they can quote whatever those subagents saw: read them before the file is committed."
const CHAPTER = 'plan: wire the login form; next: write its tests'
// The chapter summary as the agent's protocol writes it: `next_session`
// and nothing else of its kind (no `kind`, no writer's agent id), the row
// the default handoff's left-out term once read as SQL NULL (finding #31).
async function chapterSummary(w: CaptureWorld): Promise<void> {
  await w.store!.insert(CHAPTER, { metadata: { next_session: true } })
}

const tmp = (w: CaptureWorld): string => {
  const d = mkdtempSync(join(tmpdir(), 'tc-wfh-'))
  w.defer(() => rmSync(d, { recursive: true, force: true }))
  return d
}

describe('a default handoff and the workflow runs a store holds (D567, D586)', () => {
  it('one run of one subagent under no brief: the summary is left out, the run has its line, the reply says 1 was left out', async () => {
    const w = world()
    await openCaptureWorld(w)
    await chapterSummary(w)
    const events = await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    await drainStaging(w)
    const [wf] = launchesOf(events)
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(h.nodes.map((n) => n.content)).toEqual([CHAPTER])
    expect(summaryRows(h)).toEqual([])
    expect(h.workflow_runs).toHaveLength(1)
    expect(h.workflow_runs![0]).toMatchObject({ run: wf!.run, label: { text: `"${wf!.label}"`, mark: "the client's words" }, state: 'closed', opened_at: expect.any(String) })
    expect(h.workflow_runs![0]!.counts).toMatchObject({ subagents: 1, ended_with_a_summary: 1 })
    expect(h.workflow_summaries_left_out).toEqual({ count: 1, says: ONE_LEFT_OUT })
    expect(leftOutSentence(1)).toMatch(/^1 workflow subagent's summary was left out of this handoff/)
    expect(leftOutSentence(1)).toContain('treecontext_export and run set to its id')
    expect(h.warning).toBeUndefined()
  }, 120_000)

  it('the tool\'s reply to a file export says how many were left out and carries no warning', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    await drainStaging(w)
    const dir = tmp(w)
    const client = await mcpOver(w, { projectDir: dir })
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { path: 'handoffs/h.json' } }))
    expect(reply['warning']).toBeUndefined()
    expect(reply['workflow_summaries']).toBe(ONE_LEFT_OUT)
    expect(JSON.parse(readFileSync(join(dir, 'handoffs/h.json'), 'utf8')) as Head).toMatchObject({ workflow_summaries_left_out: { count: 1 } })
  }, 120_000)

  it('a store with no workflow run is handed off as before: no run line, no sentence', async () => {
    const w = world()
    await openCaptureWorld(w)
    await chapterSummary(w)
    const built = buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' })
    const h = parse(built.text)
    expect(h.workflow_runs).toBeUndefined()
    expect(h.workflow_summaries_left_out).toBeUndefined()
    expect(built.leftOutLine).toBeNull()
  })

  it('briefed subagents of a named type: their summaries go as written, 0 are left out', async () => {
    // COMPOSED: the brief is written through the library before the recording.
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r2', key: 'login-form', role: 'reviewer', by: 'main' })
    await replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    await drainStaging(w)
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h).map((n) => n.content).sort()).toEqual(['r1', 'r2'])
    expect(h.workflow_runs).toHaveLength(1)
    expect(h.workflow_runs![0]!.counts).toMatchObject({ subagents: 2, under_a_brief: 2 })
    expect(h.workflow_summaries_left_out).toMatchObject({ count: 0 })
    expect(leftOutSentence(0)).toMatch(/^0 workflow subagents' summaries were left out/)
  }, 120_000)

  it('two runs at once, none briefed: both have their line, all five summaries are left out, whatever each said', async () => {
    const w = world()
    await openCaptureWorld(w)
    await chapterSummary(w)
    const events = await replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    await drainStaging(w)
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(h.workflow_runs!.map((r) => r.run).sort()).toEqual(launchesOf(events).map((l) => l.run).sort())
    expect(summaryRows(h)).toEqual([])
    expect(h.workflow_summaries_left_out!.count).toBe(5)
    const text = JSON.stringify(h.nodes)
    for (const said of ['a1', 'a2', 'a3', 'b1', 'b2']) expect(text).not.toContain(`"content":"${said}"`)
  }, 180_000)

  it('a subagent the Agent tool started keeps its summary beside a workflow\'s left out (two recordings, two sessions, one store)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.327', 'agent-tool-background-return.ndjson')
    await drainStaging(w)
    const before = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    const kept = summaryRows(before)
    expect(kept.length).toBeGreaterThan(0)
    await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    await drainStaging(w)
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h).map((n) => n.nodeId).sort()).toEqual(kept.map((n) => n.nodeId).sort())
    expect(h.workflow_summaries_left_out!.count).toBe(1)
  }, 180_000)

  it('the whole journal keeps every summary and a run with no row a lane could be told from is untouched', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    await drainStaging(w)
    const h = parse(buildHandoff(w.store! as never, { form: 'whole', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h).map((n) => n.content).sort()).toEqual(['done1', 'done2', 'done3'])
    expect(h.workflow_runs).toBeUndefined()
    expect(h.workflow_summaries_left_out).toBeUndefined()
  }, 120_000)

  it('the inline handoff says it too (the cap changes nothing of what is left out)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    await drainStaging(w)
    const client = await mcpOver(w)
    const h = parseTool(await client.callTool({ name: 'treecontext_export', arguments: {} })) as unknown as Head
    expect(summaryRows(h)).toEqual([])
    expect(h.workflow_summaries_left_out).toEqual({ count: 3, says: THREE_LEFT_OUT })
  }, 120_000)

  it('a subagent never matched to a run keeps its summary, while an unmatched default workflow subagent is still left out and counted', async () => {
    const w = world()
    await openCaptureWorld(w)
    // Open a workflow without closing it yet so a named-type Agent-tool
    // subagent started beside it enters workflow_wait=1 and stays unmatched.
    const wf = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const launchAt = wf.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const wfResult = wf.findIndex((e, i) => i > launchAt && e['hook_event_name'] === 'UserPromptSubmit')
    replayRecordedSession(w, wf, { lines: (l) => l < wfResult })
    const wfSession = String(wf[0]!['session_id'])
    const agentTool = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
    const gpStart = agentTool.findIndex((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'general-purpose')
    const gpStop = agentTool.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === 'general-purpose')
    const gpId = String(agentTool[gpStart]!['agent_id'])
    replayRecordedSession(w, agentTool, { sessionId: wfSession, lines: (l) => l === gpStart || l === gpStop })
    // Also start and stop an unmatched default workflow-subagent: two open
    // launches in another session, then a third recording's workflow-subagent
    // start+stop whose run was not launched in that session.
    const two = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const twoSecondLaunch = two.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow' ? [i] : []))[1]!
    const twoSession = String(two[0]!['session_id'])
    replayRecordedSession(w, two, { lines: (l) => l <= twoSecondLaunch })
    const third = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const thirdStart = third.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const thirdId = String(third[thirdStart]!['agent_id'])
    const thirdStop = third.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === thirdId)
    replayRecordedSession(w, third, { sessionId: twoSession, lines: (l) => l === thirdStart || l === thirdStop })
    await drainStaging(w)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    const regGp = db.prepare('SELECT workflow_run, workflow_wait FROM session_registry WHERE agent_id = ?').get(gpId) as { workflow_run: string | null; workflow_wait: number | null }
    const regDef = db.prepare('SELECT workflow_run, workflow_wait, agent_type FROM session_registry WHERE agent_id = ?').get(thirdId) as { workflow_run: string | null; workflow_wait: number | null; agent_type: string | null }
    db.close()
    expect(regGp).toEqual({ workflow_run: null, workflow_wait: 1 })
    expect(regDef).toEqual({ workflow_run: null, workflow_wait: 1, agent_type: 'workflow-subagent' })
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h).map((n) => n.content)).toEqual(['gamma'])
    // Left out: the placed workflow subagent of wf + the unmatched default workflow-subagent = 2 (never gamma).
    expect(h.workflow_summaries_left_out!.count).toBe(2)
  }, 180_000)
})

describe('a workflow run\'s default export says how many replies it holds (D589)', () => {
  it('a file holds each subagent\'s summary and the reply says so, with nothing to acknowledge', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    await drainStaging(w)
    const [wf] = launchesOf(events)
    const dir = tmp(w)
    const client = await mcpOver(w, { projectDir: dir })
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: wf!.run, path: 'handoffs/r.json' } }))
    // One call, the file written, no warning asked.
    expect(reply['written']).not.toBe(false)
    expect(reply['warning']).toBeUndefined()
    expect(reply['workflow_replies']).toBe(THREE_REPLIES)
    const file = JSON.parse(readFileSync(join(dir, 'handoffs/r.json'), 'utf8')) as Head
    expect(summaryRows(file).map((n) => n.content).sort()).toEqual(['done1', 'done2', 'done3'])
    expect(file.workflow_replies).toBe(THREE_REPLIES)
    expect(repliesSentence(3)).toContain('can quote whatever those subagents saw')
    expect(repliesSentence(1)).toContain("1 subagent's reply")
  }, 120_000)

  it('a run of no workflow subagent says nothing of replies', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review', { run: 'r9', key: 'k', role: 'reviewer', by: 'main' })
    const built = buildHandoff(w.store! as never, { form: 'skeleton', project: 'p', path: 'x.json', run: 'r9' })
    expect(built.runLines.workflow_replies).toBeUndefined()
  })
})

describe('a subagent\'s prompt travels only in a whole export (D591)', () => {
  it('the whole journal holds it; a default handoff and a run\'s default export hold none', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    await drainStaging(w)
    const [, b] = launchesOf(events)
    const whole = parse(buildHandoff(w.store! as never, { form: 'whole', project: 'p', path: 'x.json' }).text)
    expect(whole.workflow_prompts!.length).toBeGreaterThan(0)
    const prompt = whole.workflow_prompts![0]!.prompt.text
    expect(prompt.length).toBeGreaterThan(10)
    const handoff = buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text
    expect(handoff).not.toContain(prompt)
    expect(handoff).not.toContain('workflow_prompts')
    const run = buildHandoff(w.store! as never, { form: 'skeleton', project: 'p', path: 'x.json', run: b!.run }).text
    expect(run).not.toContain(prompt)
  }, 180_000)
})

describe('summaries left out are counted where no run is named (D758)', () => {
  it('a store whose workflow subagents were all never matched to a run still says how many summaries it left out', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    await drainStaging(w)
    const db = new DatabaseSync(w.dbPath!)
    try { db.prepare('UPDATE session_registry SET workflow_run = NULL, workflow_wait = 1').run() } finally { db.close() }
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h)).toEqual([])
    expect(h.workflow_summaries_left_out).toEqual({ count: 3, says: THREE_LEFT_OUT })
  }, 120_000)
})

// ── A workflow's run across stores (findings #31-#34, #48, #49 of the beta.5
// review) ────────────────────────────────────────────────────────────────
// two-workflows-at-once (2.1.328), the lines of its first launch's one
// subagent: the session's start, its prompt, the launch, the subagent's
// start, one captured call of the subagent and its stop.
const PARALLEL_LINES = [1, 2, 4, 5, 29, 32]
const runOfLaunch = (events: Events, line: number): string => (events[line]!['tool_response'] as { runId: string }).runId
const rowsOf = (w: CaptureWorld, sql: string, ...args: string[]): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...args) as Array<Record<string, unknown>> } finally { db.close() }
}
const idOfCall = (w: CaptureWorld, toolUseId: unknown): string =>
  String(rowsOf(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", String(toolUseId))[0]!['node_id'])
const holds = (text: string, id: string): boolean => parse(text).nodes.some((n) => n.nodeId === id)
async function importInto(text: string, importer: string): Promise<CaptureWorld> {
  const w = world()
  await openCaptureWorld(w)
  await w.store!.importJson(text, { handoff: { file: 'run.json', importer }, fromFile: true })
  return w
}
async function parallelSender(): Promise<{ w: CaptureWorld; events: Events; run: string }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
  replayRecordedSession(w, events, { sessionId: 'S1', lines: (l) => PARALLEL_LINES.includes(l) })
  await drainStaging(w)
  return { w, events, run: runOfLaunch(events, 4) }
}

describe('a default handoff keeps every chapter beside an unbriefed workflow subagent (D586, #31)', () => {
  it('a chapter written with the protocol\'s metadata alone stays in once an unbriefed workflow subagent is registered', async () => {
    const { w } = await parallelSender()
    const chapter = await w.store!.insert(CHAPTER, { metadata: { next_session: true } })
    expect(rowsOf(w, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run IS NOT NULL AND run IS NULL')).toEqual([{ n: 1 }])
    expect(w.store!.handoffRows('summaries').nodes.map((n) => n.nodeId)).toContain(chapter.nodeId)
    const h = parse(buildHandoff(w.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(h.nodes.map((n) => n.content)).toEqual([CHAPTER])
    expect(h.workflow_summaries_left_out!.count).toBe(1)
  }, 120_000)
})

describe('a store that imported a workflow\'s run keeps its unbriefed summaries out of its own handoff (D586, #48)', () => {
  it('the receiver and the store after it leave the summary out and count it, the row naming no writer of theirs', async () => {
    const { w: sender, run } = await parallelSender()
    const summary = String(rowsOf(sender, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!['node_id'])
    for (const form of ['skeleton', 'whole'] as const) {
      const receiver = await importInto(buildHandoff(sender.store! as never, { form, run, project: 'p', path: 'run.json' }).text, 'S2')
      // Provenance for disclosure only: the receiver's row has no writer of its own.
      expect(rowsOf(receiver, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS a, json_extract(metadata_json, '$._writer') AS w, json_extract(metadata_json, '$._handoff_claims._workflow_summary') AS c FROM nodes WHERE node_id = ?", summary))
        .toEqual([{ a: null, w: null, c: 'unbriefed' }])
      expect(receiver.store!.handoffRows('summaries').nodes.map((n) => n.nodeId)).not.toContain(summary)
      const h = parse(buildHandoff(receiver.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
      expect(summaryRows(h)).toEqual([])
      expect(h.workflow_summaries_left_out).toEqual({ count: 1, says: ONE_LEFT_OUT })
      // The next hop, by the run's export and by the whole journal alike.
      for (const onward of [buildHandoff(receiver.store! as never, { form: 'skeleton', run, project: 'p', path: 'run.json' }).text,
        buildHandoff(receiver.store! as never, { form: 'whole', project: 'p', path: 'x.json' }).text]) {
        expect(holds(onward, summary)).toBe(true)
        const third = await importInto(onward, 'S3')
        expect(third.store!.handoffRows('summaries').nodes.map((n) => n.nodeId)).not.toContain(summary)
        expect(parse(buildHandoff(third.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text).workflow_summaries_left_out!.count).toBe(1)
      }
    }
  }, 180_000)

  it('a briefed workflow subagent\'s imported summary stays in the receiver\'s handoff', async () => {
    // COMPOSED: the brief is written through the library before the recording.
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r2', key: 'login-form', role: 'reviewer', by: 'main' })
    const events = await replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    await drainStaging(w)
    const [wf] = launchesOf(events)
    const receiver = await importInto(buildHandoff(w.store! as never, { form: 'skeleton', run: wf!.run, project: 'p', path: 'run.json' }).text, 'S2')
    const h = parse(buildHandoff(receiver.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(h).map((n) => n.content).sort()).toEqual(['r1', 'r2'])
  }, 120_000)
})

describe('a workflow\'s run export selects what its census names (D289, D300, D499, D507, D776, #32-#34, #49)', () => {
  it('a captured call reached by its writer\'s run stays in the whole run on every later hop (#32)', async () => {
    const { w: sender, events, run } = await parallelSender()
    const call = idOfCall(sender, events[29]!['tool_use_id'])
    const opts = { form: 'whole' as const, run, project: 'p', path: 'run.json' }
    const first = buildHandoff(sender.store! as never, opts).text
    expect(holds(first, call)).toBe(true)
    const receiver = await importInto(first, 'S2')
    expect(rowsOf(receiver, "SELECT json_extract(metadata_json, '$._writer_run') AS mine, json_extract(metadata_json, '$._handoff_claims._writer_run') AS claimed FROM nodes WHERE node_id = ?", call))
      .toEqual([{ mine: null, claimed: run }])
    const second = buildHandoff(receiver.store! as never, opts).text
    expect(holds(second, call)).toBe(true)
    const third = await importInto(second, 'S3')
    expect(rowsOf(third, "SELECT json_extract(metadata_json, '$._handoff_claims._writer_run') AS claimed FROM nodes WHERE node_id = ?", call)).toEqual([{ claimed: run }])
    expect(holds(buildHandoff(third.store! as never, opts).text, call)).toBe(true)
  }, 180_000)

  it('another namespace\'s run of the same name lists none of this one\'s subagents and points at none of its summaries (#49)', async () => {
    const { w: sender, run } = await parallelSender()
    const agent = String(recordedSession('2.1.328', 'two-workflows-at-once.ndjson')[5]!['agent_id'])
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(sender.dbPath!)), namespace: 'S2-team', ownsDatabase: true })
    defers.push(() => other.close())
    await other.openRun({ run, by: 'S2' })
    for (const form of ['skeleton', 'whole'] as const) {
      const text = buildHandoff(other as never, { form, run, project: 'p', path: 'run.json' }).text
      const head = JSON.parse(text) as { lanes?: unknown[]; run_read?: { counts: { subagents: number } } }
      expect(head.lanes ?? []).toEqual([])
      expect(head.run_read?.counts.subagents ?? 0).toBe(0)
      expect(text).not.toContain(agent)
      expect(parse(text).nodes.map((n) => n.metadata['kind'])).toEqual(['run-open'])
    }
    expect(other.runCensus(run)?.lanes ?? []).toEqual([])
    // The namespace the run ran in still reads it whole.
    expect(sender.store!.runCensus(run)?.lanes.map((l) => l.agent_id)).toEqual([agent])
  }, 120_000)

  it('both forms hold the summary of a lane that worked under a brief of another run, the row keeping its brief\'s run (#33)', async () => {
    // COMPOSED: the brief is written through the library between the launch and the reviewer's start.
    const w = world()
    await openCaptureWorld(w)
    const reviewers = recordedSession('2.1.330', 'workflow-reviewers-under-a-brief.ndjson')
    replayRecordedSession(w, reviewers, { sessionId: 'S1', lines: (l) => [0, 12, 14].includes(l) })
    await w.store!.writeBrief('review this change', { run: 'brief-B', key: 'review', role: 'reviewer', by: 'harness' })
    replayRecordedSession(w, reviewers, { sessionId: 'S1', lines: (l) => [16, 46].includes(l) })
    await drainStaging(w)
    const run = runOfLaunch(reviewers, 14)
    const pointer = w.store!.runCensus(run)?.lanes[0]?.summary
    expect(pointer).toBeTruthy()
    expect(rowsOf(w, "SELECT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE node_id = ?", pointer!)).toEqual([{ run: 'brief-B' }])
    expect(holds(buildHandoff(w.store! as never, { run: 'brief-B', form: 'skeleton', project: 'p', path: 'b.json' }).text, pointer!)).toBe(true)
    for (const form of ['skeleton', 'whole'] as const) {
      expect(holds(buildHandoff(w.store! as never, { run, form, project: 'p', path: 'run.json' }).text, pointer!)).toBe(true)
      // Before the count and the cap: the newest one entry inline is the summary.
      const capped = w.store!.runRows(run, form, 0)
      expect(capped.total).toBe(w.store!.runRows(run, form).total)
      expect(w.store!.runRows(run, form).nodes.map((n) => n.nodeId)).toContain(pointer)
    }
  }, 120_000)

  it('a worker an import brought crosses with the run again, its registration and its summary (#34)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const nested = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
    replayRecordedSession(w, nested, { sessionId: 'S1', lines: (l) => [0, 10, 11].includes(l) })
    const agent = String(nested[11]!['agent_id'])
    // COMPOSED: the worker is this build's own door, its ticket declaring the subagent its parent.
    const outer = await spawnWorker({
      store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
      env: { HOME: w.home!, USERPROFILE: w.home!, PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: agent } },
    })
    expect(outer.exitCode).toBe(0)
    const run = runOfLaunch(nested, 10)
    expect(w.store!.runCensus(run)?.workers?.map((x) => x.id)).toEqual([outer.sessionId])
    const opts = { run, form: 'skeleton' as const, project: 'p', path: 'run.json' }
    const carries = (text: string): { summary: boolean; registration: boolean } => ({
      summary: holds(text, outer.summaryId!),
      registration: parse(text).nodes.some((n) => n.metadata['kind'] === 'leg-registration' && JSON.stringify(n.metadata).includes(outer.sessionId!)),
    })
    let text = buildHandoff(w.store! as never, opts).text
    expect(carries(text)).toEqual({ summary: true, registration: true })
    for (const importer of ['S2', 'S3']) {
      const next = await importInto(text, importer)
      expect(next.store!.runCensus(run)?.workers?.map((x) => [x.id, x.summary?.id])).toEqual([[outer.sessionId, outer.summaryId]])
      text = buildHandoff(next.store! as never, opts).text
      expect(carries(text)).toEqual({ summary: true, registration: true })
      expect(next.store!.runRows(run, 'whole').nodes.some((n) => n.nodeId === outer.summaryId)).toBe(true)
    }
  }, 180_000)
})
