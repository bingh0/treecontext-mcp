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
import { runReadOf } from '../src/run-read.js'
import { resultLineInputOf } from '../src/hooks/workflow-result.js'
import { workflowResultLine } from '../src/workflow-result-line.js'
import { leftOutSentence, repliesSentence } from '../src/workflow-handoff.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { spawnWorker } from '../src/ticket-door.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { homeEnv } from './helpers/home.js'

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
const THREE_REPLIES = "This file holds 3 subagents' summaries, written by the subagents and not for a reader, and they can quote whatever those subagents saw: read them before the file is committed."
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

describe('a workflow run\'s default export says how many summaries it holds (D589)', () => {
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
    expect(repliesSentence(1)).toContain("1 subagent's summary")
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
      env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: agent } },
    })
    expect(outer.exitCode).toBe(0)
    const run = runOfLaunch(nested, 10)
    expect(w.store!.runCensus(run)?.workers?.map((x) => x.id)).toEqual([outer.sessionId])
    const opts = { run, form: 'skeleton' as const, project: 'p', path: 'run.json' }
    const carries = (text: string): { summary: boolean; registration: boolean } => ({
      summary: holds(text, outer.summaryId!),
      registration: parse(text).nodes.some((n) => n.metadata['kind'] === 'leg-registration' && n.metadata['session_id'] === outer.sessionId && (n.metadata['_leg_registration'] as { session_id?: unknown } | undefined)?.session_id === outer.sessionId),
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

// ── The review of the fix round (the coordinator's items 1-7 and 10-11) ───
const branchRec = (): Events => recordedSession('2.1.330', 'terminal-branch-with-subagents-running.ndjson')
const editFile = (text: string, edit: (n: Node & { metadata: Record<string, unknown> }) => void): string => {
  const f = JSON.parse(text) as { nodes: Array<Node & { metadata: Record<string, unknown> }> }
  for (const n of f.nodes) edit(n)
  return JSON.stringify(f)
}
const secondNamespace = async (w: CaptureWorld): Promise<FlatStore> => {
  const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), namespace: 'S2-team', ownsDatabase: true })
  defers.push(() => other.close())
  return other
}

describe('another namespace\'s workflow reaches a run read by none of its other doors (D196, #49 again)', () => {
  it('its launches, its move by a branch, the client\'s words, its waiting lanes and its run line stay its own', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = branchRec()
    replayRecordedSession(w, events, { sessionId: 'S1', lines: (l) => [0, 2, 4, 7, 18].includes(l) })
    replayRecordedSession(w, events, { sessionId: 'S2', lines: (l) => l === 19 })
    await drainStaging(w)
    const run = runOfLaunch(events, 4)
    const db = new DatabaseSync(w.dbPath!)
    try {
      // COMPOSED: the client's words of a failed notification kept for the launch (D862),
      // and a second lane of the store waiting with this run among its candidates (D669).
      const task = String((db.prepare('SELECT task_id FROM workflow_launches WHERE run = ?').get(run) as { task_id: string }).task_id)
      db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(`workflow_client_words:${task}`, JSON.stringify({ status: 'failed', summary: 'could not be resumed: s1-private', session: 'S2', at: 1 }))
      db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_wait, workflow_candidates) VALUES ('S2', 'waiting-a', 'workflow-subagent', 1, 1, ?)").run(JSON.stringify([run]))
    } finally { db.close() }
    const mine = w.store!.runCensus(run)!
    expect([mine.launches, mine.carriedInto?.session, mine.clientWords?.summary, mine.notYetKnown]).toEqual([1, 'S2', 'could not be resumed: s1-private', 1])
    const other = await secondNamespace(w)
    await other.openRun({ run, by: 'S9' })
    const c = other.runCensus(run)!
    expect({ launches: c.launches, closed: c.closed, lanes: c.lanes.length, carried: c.carriedInto ?? null, launchedIn: c.launchedIn ?? null, words: c.clientWords ?? null, waiting: c.notYetKnown, chain: c.chain })
      .toEqual({ launches: 0, closed: null, lanes: 0, carried: null, launchedIn: null, words: null, waiting: 0, chain: [] })
    const text = buildHandoff(other as never, { form: 'skeleton', run, project: 'p', path: 'run.json' }).text
    expect(text).not.toContain('s1-private')
    // The default handoff of the other namespace names no workflow run: its harness run of the same name is not one.
    expect(parse(buildHandoff(other as never, { form: 'summaries', project: 'p', path: 'x.json' }).text).workflow_runs).toBeUndefined()
    // The namespace the run ran in still reads all of it.
    const again = w.store!.runCensus(run)!
    expect([again.launches, again.carriedInto?.session, again.notYetKnown]).toEqual([1, 'S2', 1])
  }, 180_000)

  it('a worker its lane started is not listed, nor its summary pointed at (the tied path)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const waited = recordedSession('2.1.330', 'workflow-1-subagent-1-worker.ndjson')
    replayRecordedSession(w, waited, { sessionId: 'S1', lines: (l) => [0, 2, 4, 5].includes(l) })
    // COMPOSED: the worker is this build's own door; the recorded call that started it names it.
    const worker = await spawnWorker({
      store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
      env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run: 'wfw1a', role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } },
    })
    replayRecordedSession(w, waited, { sessionId: 'S1', lines: (l) => l === 18, doorWorkerSessions: { 'worker-d56b769f19d04e12': worker.sessionId! } })
    await drainStaging(w)
    const run = runOfLaunch(waited, 4)
    // D1004: the worker's row names its starter, whose registration names the run.
    expect(rowsOf(w, "SELECT s.workflow_run FROM session_registry k JOIN session_registry s ON s.agent_id = k.started_by WHERE k.session_id = ? AND k.agent_id = 'worker'", worker.sessionId!)).toEqual([{ workflow_run: run }])
    expect(w.store!.runCensus(run)?.workers?.map((x) => x.id)).toEqual([worker.sessionId])
    const other = await secondNamespace(w)
    await other.openRun({ run, by: 'S9' })
    expect(other.runCensus(run)?.workers ?? []).toEqual([])
    const text = buildHandoff(other as never, { form: 'skeleton', run, project: 'p', path: 'run.json' }).text
    expect(text).not.toContain(worker.sessionId!)
    expect(text).not.toContain(worker.summaryId!)
    expect(w.store!.runCensus(run)?.workers?.map((x) => [x.id, x.summary?.id])).toEqual([[worker.sessionId, worker.summaryId]])
  }, 180_000)

  it('a lane whose captured rows are still staged is its own namespace\'s by its launch\'s open row, in a store of two namespaces', async () => {
    const w = world()
    await openCaptureWorld(w)
    const other = await secondNamespace(w)
    await other.insert('a note of the other team', {})
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    // The lane's start and a call, no stop (a stop drains): the session's
    // captured rows are still staged, with no namespace a hook could
    // resolve, and the one row in the tree is the run's open row, which the
    // launch writes at once into the launching session.
    replayRecordedSession(w, events, { sessionId: 'S1', lines: (l) => [1, 2, 4, 5, 29].includes(l) })
    expect(rowsOf(w, "SELECT json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE session_key = 'S1'")).toEqual([{ kind: 'run-open' }])
    expect(rowsOf(w, "SELECT DISTINCT namespace, processed FROM staging WHERE session_id = 'S1'")).toEqual([{ namespace: null, processed: 0 }])
    const run = runOfLaunch(events, 4)
    expect(w.store!.runCensus(run)?.lanes.map((l) => l.agent_id)).toEqual([String(events[5]!['agent_id'])])
    expect(other.runCensus(run)?.lanes ?? []).toEqual([])
  }, 120_000)
})

describe('a briefed lane\'s summary and the cap across hops (D499, D776, #33 again)', () => {
  async function reviewerStore(): Promise<{ w: CaptureWorld; run: string; pointer: string; agent: string }> {
    const w = world()
    await openCaptureWorld(w)
    const reviewers = recordedSession('2.1.330', 'workflow-reviewers-under-a-brief.ndjson')
    replayRecordedSession(w, reviewers, { sessionId: 'S1', lines: (l) => [0, 12, 14].includes(l) })
    await w.store!.writeBrief('review this change', { run: 'brief-B', key: 'review', role: 'reviewer', by: 'harness' })
    replayRecordedSession(w, reviewers, { sessionId: 'S1', lines: (l) => [16, 46].includes(l) })
    await drainStaging(w)
    const run = runOfLaunch(reviewers, 14)
    return { w, run, pointer: w.store!.runCensus(run)!.lanes[0]!.summary!, agent: String(reviewers[16]!['agent_id']) }
  }

  it('the summary goes on from the receiver to the store after it, in both forms, keeping its brief\'s run', async () => {
    const { w, run, pointer } = await reviewerStore()
    for (const form of ['skeleton', 'whole'] as const) {
      let text = buildHandoff(w.store! as never, { run, form, project: 'p', path: 'run.json' }).text
      for (const importer of ['B', 'C']) {
        expect(holds(text, pointer), `${form} into ${importer}`).toBe(true)
        const next = await importInto(text, importer)
        expect(rowsOf(next, "SELECT json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$._handoff_claims._writer_run') AS claimed, json_extract(metadata_json, '$._writer_run') AS mine FROM nodes WHERE node_id = ?", pointer))
          .toEqual([{ run: 'brief-B', claimed: run, mine: null }])
        text = buildHandoff(next.store! as never, { run, form, project: 'p', path: 'run.json' }).text
      }
      expect(holds(text, pointer)).toBe(true)
    }
  }, 240_000)

  // D479's scenario ("a harness exports the run "r7" without naming a form")
  // stays in the wip register, its Givens naming what no recording holds;
  // this is its door below the charter: the shell, no form named.
  it('a harness exporting the workflow\'s run through the shell without naming a form gets the skeleton, every summary in it and the form named', async () => {
    const { w, run, pointer } = await reviewerStore()
    const out = spawnCli(['export', 'handoffs/r7.json', '--run', run, '--store', w.dbPath!, '--project-dir', w.proj!, '--no-debug'], { home: w.home!, cwd: w.proj! })
    expect(out.status, out.stderr).toBe(0)
    const file = JSON.parse(readFileSync(join(w.proj!, 'handoffs', 'r7.json'), 'utf8')) as Head & { run: string; holds: string }
    expect([file.form, file.run]).toEqual(['skeleton', run])
    expect(file.holds).toContain(`the skeleton of the run ${JSON.stringify(run)}`)
    expect(file.nodes.map((n) => n.nodeId)).toContain(pointer)
    const census = w.store!.runCensus(run)!
    expect(summaryRows(file).map((n) => n.nodeId).sort()).toEqual(census.lanes.flatMap((l) => (l.summary !== null ? [l.summary] : [])).sort())
  }, 120_000)

  it('the cap of one keeps the newest entry and counts every one, with no row twice', async () => {
    const { w, run } = await reviewerStore()
    for (const form of ['skeleton', 'whole'] as const) {
      const all = w.store!.runRows(run, form)
      const ids = all.nodes.map((n) => String(n.nodeId))
      expect(new Set(ids).size).toBe(ids.length)
      expect(all.total).toBe(ids.length)
      const one = w.store!.runRows(run, form, 1)
      expect(one.nodes.map((n) => String(n.nodeId))).toEqual(ids.slice(-1))
      expect([one.total, w.store!.runRows(run, form, 0).total]).toEqual([ids.length, ids.length])
      // Inline, the skeleton gives a summary by its pointer (D522): the entry kept may be left out as one.
      const inline = buildHandoff(w.store! as never, { run, form, project: 'p', path: null, inlineLimit: 1 })
      expect([inline.total, inline.omitted]).toEqual([ids.length, ids.length - 1])
    }
  }, 120_000)

  it('a summary of another lane under the same agent id in the tree is not taken for this lane\'s', async () => {
    const { w, run, agent } = await reviewerStore()
    // COMPOSED: a copy's summary row under the reviewer's agent id in a session that is not its lane's.
    const db = new DatabaseSync(w.dbPath!)
    let stray: string
    try {
      stray = 'f'.repeat(32)
      const src = db.prepare("SELECT * FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?").get(agent) as Record<string, unknown>
      const cols = Object.keys(src).filter((k) => k !== 'rowid')
      const gen = Number((db.prepare('SELECT MAX(insert_generation) AS g FROM nodes').get() as { g: number }).g) + 1
      const row: Record<string, unknown> = { ...src, node_id: stray, session_key: 'S-elsewhere', content: 'another lane\'s summary', insert_generation: gen }
      db.prepare(`INSERT INTO nodes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((k) => row[k] as never))
    } finally { db.close() }
    for (const form of ['skeleton', 'whole'] as const) expect(w.store!.runRows(run, form).nodes.map((n) => n.nodeId)).not.toContain(stray)
  }, 120_000)
})

describe('a receiver\'s count and older files (D586, #48 again; the coordinator\'s items 5, 7, 11)', () => {
  it('an older file\'s unbriefed summary, told by its own claims, is held back and counted; a briefed claim overrides that reading', async () => {
    const { w: sender, run } = await parallelSender()
    const file = buildHandoff(sender.store! as never, { form: 'skeleton', run, project: 'p', path: 'run.json' }).text
    // An older build wrote no reading of its own (this build's file less that one key).
    const older = editFile(file, (n) => { delete n.metadata['_workflow_summary'] })
    const b = await importInto(older, 'B')
    const h = parse(buildHandoff(b.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect([summaryRows(h).length, h.workflow_summaries_left_out?.count]).toEqual([0, 1])
    const briefed = editFile(file, (n) => { if (n.metadata['kind'] === 'subagent-summary') n.metadata['_workflow_summary'] = 'briefed' })
    const c = await importInto(briefed, 'C')
    const hc = parse(buildHandoff(c.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect(summaryRows(hc)).toHaveLength(1)
  }, 180_000)

  it('a summary with no writer\'s agent id is counted, and an imported id is counted apart from a local one', async () => {
    const { w: sender, run } = await parallelSender()
    const file = buildHandoff(sender.store! as never, { form: 'skeleton', run, project: 'p', path: 'run.json' }).text
    const noId = editFile(file, (n) => { delete n.metadata['_writer_agent_id'] })
    const b = await importInto(noId, 'B')
    // D1785: a summary naming no agent id now lands fenced. An earlier build
    // landed it as a summary, so the store it left is composed here by
    // putting the kind back, and the count still reads that row.
    expect(rowsOf(b, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")).toEqual([{ n: 0 }])
    const db = new DatabaseSync(b.dbPath!)
    db.exec("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.kind', 'subagent-summary') WHERE json_extract(metadata_json, '$._handoff_claims.kind') = 'subagent-summary'")
    db.close()
    expect(parse(buildHandoff(b.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text).workflow_summaries_left_out?.count).toBe(1)
    // The receiver ran the same recording itself: its local lane has the imported one's agent id.
    const { w: receiver } = await parallelSender()
    const reworded = editFile(file, (n) => { if (n.metadata['kind'] === 'subagent-summary') n.content = `${n.content} (from the sender)` })
    await receiver.store!.importJson(reworded, { handoff: { file: 'run.json', importer: 'R' }, fromFile: true })
    expect(rowsOf(receiver, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")).toEqual([{ n: 2 }])
    expect(parse(buildHandoff(receiver.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text).workflow_summaries_left_out?.count).toBe(2)
  }, 180_000)
})

describe('a leg\'s rows and registrations across hops (#32, #34 again; the coordinator\'s item 6)', () => {
  it('a brief\'s run exported whole keeps its legs\' captured calls from the receiver to the store after it', async () => {
    // COMPOSED: the brief is written through the library before the recording.
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r2', key: 'login-form', role: 'reviewer', by: 'main' })
    await replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    await drainStaging(w)
    const calls = (text: string): string[] => parse(text).nodes.filter((n) => typeof n.metadata['tool_name'] === 'string' || typeof (n.metadata['_handoff_claims'] as Record<string, unknown> | undefined)?.['tool_use_id'] === 'string').map((n) => n.nodeId).sort()
    const opts = { run: 'r2', form: 'whole' as const, project: 'p', path: 'run.json' }
    let text = buildHandoff(w.store! as never, opts).text
    const first = calls(text)
    expect(first.length).toBeGreaterThan(0)
    for (const importer of ['B', 'C']) {
      const next = await importInto(text, importer)
      text = buildHandoff(next.store! as never, opts).text
      expect(calls(text), `after ${importer}`).toEqual(first)
    }
  }, 240_000)

  it('a worker whose ticket names the workflow\'s run itself is registered once in the file', async () => {
    const w = world()
    await openCaptureWorld(w)
    const nested = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
    replayRecordedSession(w, nested, { sessionId: 'S1', lines: (l) => [0, 10, 11].includes(l) })
    const run = runOfLaunch(nested, 10)
    const worker = await spawnWorker({
      store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
      env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run, role: 'probe-worker', noKey: true, parent: { id: String(nested[11]!['agent_id']) } },
    })
    expect(worker.exitCode).toBe(0)
    for (const form of ['skeleton', 'whole'] as const) {
      const rows = w.store!.runRows(run, form)
      const regs = rows.nodes.filter((n) => n.metadata?.['kind'] === 'leg-registration' && n.metadata?.['session_id'] === worker.sessionId)
      expect(regs, form).toHaveLength(1)
      expect(new Set(rows.nodes.map((n) => String(n.nodeId))).size).toBe(rows.nodes.length)
      expect(w.store!.runRows(run, form, 0).total).toBe(rows.nodes.length)
    }
  }, 120_000)
})

// ── The third round's notes: D956's two clauses lit apart, the boundary's
// one side pinned, and an imported worker's claim on a run this store ran ──
describe('an older file read by its claims, each clause alone (D956)', () => {
  const olderFileInto = async (w: CaptureWorld, form: 'whole' | 'skeleton', run?: string): Promise<CaptureWorld> => {
    const text = buildHandoff(w.store! as never, { form, ...(run !== undefined ? { run } : {}), project: 'p', path: 'x.json' }).text
    return importInto(editFile(text, (n) => { delete n.metadata['_workflow_summary'] }), 'B')
  }
  it('a named agent type with no brief is told by its writer\'s run being the row\'s run alone', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    await drainStaging(w)
    const [wf] = launchesOf(events)
    const sums = rowsOf(w, "SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$._writer_run') AS wr FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")
    expect(sums).toHaveLength(2)
    for (const s of sums) expect([String(s['writer']).startsWith('workflow-subagent@'), s['run'], s['wr']]).toEqual([false, wf!.run, wf!.run])
    const b = await olderFileInto(w, 'skeleton', wf!.run)
    const h = parse(buildHandoff(b.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect([summaryRows(h).length, h.workflow_summaries_left_out?.count]).toEqual([0, 2])
  }, 120_000)

  it('a default workflow subagent never matched to a run is told by its writer\'s type alone', async () => {
    const w = world()
    await openCaptureWorld(w)
    // Two launches open in one session, then a third recording's default
    // workflow subagent started and stopped there: its run is not known (D669).
    const two = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const second = two.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow' ? [i] : []))[1]!
    replayRecordedSession(w, two, { lines: (l) => l <= second })
    const third = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const start = third.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const id = String(third[start]!['agent_id'])
    const stop = third.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
    replayRecordedSession(w, third, { sessionId: String(two[0]!['session_id']), lines: (l) => l === start || l === stop })
    await drainStaging(w)
    expect(rowsOf(w, "SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$._writer_run') AS wr FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'"))
      .toEqual([{ writer: `workflow-subagent@${id}`, run: null, wr: null }])
    const b = await olderFileInto(w, 'whole')
    const h = parse(buildHandoff(b.store! as never, { form: 'summaries', project: 'p', path: 'x.json' }).text)
    expect([summaryRows(h).length, h.workflow_summaries_left_out?.count]).toEqual([0, 1])
  }, 180_000)
})

describe('the namespace boundary follows a conversation line (D196)', () => {
  // Today's answer, pinned so a change is deliberate: a lane is read with
  // its run's conversation forward from it and its sessions' origins back,
  // so where a /clear line crosses two namespaces each counts the other's lane.
  it('a lane in a later session of another namespace counts in both namespaces of the line, as the earlier lane does', async () => {
    const { w, run, events } = await parallelSender()
    const other = await secondNamespace(w)
    const note = await other.insert('the other team\'s note in the later session', {})
    const db = new DatabaseSync(w.dbPath!)
    try {
      // COMPOSED: a /clear from S1 to S2, S2's rows in the other namespace, a lane of the run there.
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S2', ?)").run(JSON.stringify('S1'))
      db.prepare('UPDATE nodes SET session_key = ? WHERE node_id = ?').run('S2', note.nodeId!)
      db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run) VALUES ('S2', 'later-lane', 'workflow-subagent', 1, ?)").run(run)
    } finally { db.close() }
    const first = String(events[5]!['agent_id'])
    expect(w.store!.runCensus(run)?.lanes.map((l) => l.agent_id).sort()).toEqual([first, 'later-lane'].sort())
    expect(other.runCensus(run)?.lanes.map((l) => l.agent_id).sort()).toEqual([first, 'later-lane'].sort())
  }, 120_000)
})

describe('an imported worker claiming a run of this store\'s own is believed and flagged (D165, D310, D343, D507)', () => {
  it('a file\'s worker claiming this store\'s own workflow run is listed in it, flagged as imported, its rows kept under the handoff lane', async () => {
    // The worker and its file come from a run of the nested recording.
    const w = world()
    await openCaptureWorld(w)
    const nested = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
    replayRecordedSession(w, nested, { sessionId: 'S1', lines: (l) => [0, 10, 11].includes(l) })
    const outer = await spawnWorker({
      store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
      env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: String(nested[11]!['agent_id']) } },
    })
    const file = buildHandoff(w.store! as never, { run: runOfLaunch(nested, 10), form: 'skeleton', project: 'p', path: 'run.json' }).text
    // The receiver runs its own workflow; a hand-edited file names that run as the worker's.
    const { w: receiver, run } = await parallelSender()
    const crafted = editFile(file, (n) => {
      const facts = n.metadata['_leg_registration'] as { started_by?: { workflow_run?: string } } | undefined
      if (n.metadata['kind'] === 'leg-registration' && facts?.started_by) facts.started_by.workflow_run = run
    })
    expect(crafted).toContain(run)
    await receiver.store!.importJson(crafted, { handoff: { file: 'run.json', importer: 'R' }, fromFile: true })
    expect((receiver.store!.runCensus(run)?.workers ?? []).map((x) => x.id)).toEqual([outer.sessionId!])
    expect(receiver.store!.runCensus(run)!.workers![0]!.imported?.file).toBe('run.json')
    const entry = readEntries(receiver.store!, run).find((e) => e['lane'] === outer.sessionId!)
    expect(entry?.['imported']).toMatchObject({ file: 'run.json' })
    for (const form of ['skeleton', 'whole'] as const) expect(buildHandoff(receiver.store! as never, { run, form, project: 'p', path: 'run.json' }).text).toContain(outer.sessionId!)
    expect(rowsOf(receiver, "SELECT session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'leg-registration'")).toEqual([{ session_key: `handoff:${outer.sessionId!}` }])
  }, 180_000)
})

// ── A run's membership by the importer's own marks (D957) ───────────────
// The genuine file: a workflow run of the nested recording whose subagent
// started one worker through this build's own door, exported as the run's
// skeleton. Built once; every case below imports it, or a copy of it
// edited as a hand-crafted file would be.
interface Genuine { text: string; run: string; worker: string; summary: string }
let genuineFile: Promise<Genuine> | undefined
const genuine = (): Promise<Genuine> => (genuineFile ??= (async () => {
  const w = world()
  await openCaptureWorld(w)
  const nested = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
  replayRecordedSession(w, nested, { sessionId: 'S1', lines: (l) => [0, 10, 11].includes(l) })
  // COMPOSED: the worker is this build's own door, its ticket declaring the subagent its parent.
  const outer = await spawnWorker({
    store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
    env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
    ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: String(nested[11]!['agent_id']) } },
  })
  const run = runOfLaunch(nested, 10)
  const text = buildHandoff(w.store! as never, { run, form: 'skeleton', project: 'p', path: 'run.json' }).text
  return { text, run, worker: outer.sessionId!, summary: outer.summaryId! }
})())
/** A copy of the genuine file: the run renamed, the worker renamed (its
 *  rows then fresh ids, as a crafted file's would be), its open row kept
 *  (same id), dropped, or forged anew under a fresh id, the worker's rows
 *  left out, and the head's claim of its exporter set. */
const variant = (g: Genuine, o: { run?: string; worker?: string; open?: 'keep' | 'drop' | 'forge'; withoutWorker?: boolean; exportedBy?: string }): string => {
  const f = JSON.parse(g.text) as { exported_by?: string; nodes: Array<Node & { metadata: Record<string, unknown> }> }
  const worker = o.worker ?? g.worker
  f.nodes = f.nodes.flatMap((n) => {
    const isOpen = n.metadata['kind'] === 'run-open'
    if (isOpen && o.open === 'drop') return []
    if (o.withoutWorker === true && JSON.stringify(n).includes(g.worker)) return []
    if (isOpen) return [o.open === 'forge' ? { ...n, nodeId: `${n.nodeId}-forged` } : n]
    return [worker !== g.worker ? { ...n, nodeId: `${n.nodeId}-${worker}` } : n]
  })
  if (o.exportedBy !== undefined) f.exported_by = o.exportedBy
  let text = JSON.stringify(f)
  if (worker !== g.worker) text = text.split(g.worker).join(worker)
  if (o.run !== undefined) text = text.split(g.run).join(o.run)
  return text
}
const importAs = async (store: { importJson: FlatStore['importJson'] }, text: string, file = 'run.json'): Promise<void> => {
  await store.importJson(text, { handoff: { file, importer: 'R' }, fromFile: true })
}
const workerIds = (store: FlatStore, run: string): string[] => (store.runCensus(run)?.workers ?? []).map((x) => x.id).sort()
const exportsHold = (store: FlatStore, run: string, id: string): boolean[] =>
  (['skeleton', 'whole'] as const).flatMap((form) => [
    buildHandoff(store as never, { run, form, project: 'p', path: 'run.json' }).text.includes(id),
    store.runRows(run, form).nodes.some((n) => JSON.stringify(n).includes(id)),
  ])
/** Every worker entry of a run's read, at any depth, as the read lists it. */
const readEntries = (store: FlatStore, run: string): Array<Record<string, unknown>> => {
  const out: Array<Record<string, unknown>> = []
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return }
    if (v === null || typeof v !== 'object') return
    const o = v as Record<string, unknown>
    if ('started_by' in o && 'reading' in o) out.push(o)
    Object.values(o).forEach(walk)
  }
  walk(runReadOf(store.runCensus(run)!).runRead['workers'])
  return out
}
/** The entry the read lists for a worker, found by its lane id. */
const entryOf = (store: FlatStore, run: string, id: string): Record<string, unknown> | undefined => readEntries(store, run).find((e) => e['lane'] === id)
const FAKE = 'w-crafted'
const fakeStaysImported = (w: CaptureWorld): void => {
  expect(rowsOf(w, "SELECT COUNT(*) AS n FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = 'leg-registration'", `handoff:${FAKE}`)).toEqual([{ n: 1 }])
}
/** D957, D343: the worker is listed and flagged as imported, by the file the importer recorded. */
const listedAndFlagged = (store: FlatStore, run: string, id: string, file: string, w?: CaptureWorld): void => {
  expect(workerIds(store, run)).toContain(id)
  const c = (store.runCensus(run)?.workers ?? []).find((x) => x.id === id)
  expect(c?.imported?.file).toBe(file)
  const e = entryOf(store, run, id)
  expect(e).toBeDefined()
  expect(e!['imported']).toEqual({ file, node_id: c!.imported!.nodeId })
  // Every file here carries the worker's summary: the read points at it, and says it arrived by import, from which file.
  expect(c!.summary).not.toBeNull()
  expect(e!['summary_pointer']).toBeDefined()
  expect(e!['summary_arrived_by_import']).toEqual({ file })
  // The flag names the worker's own registration row, not only the id the census passed along.
  if (w !== undefined) {
    const reg = rowsOf(w, "SELECT node_id FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = 'leg-registration'", `handoff:${id}`)
    expect(reg.map((r) => r['node_id'])).toContain(e!['imported'] && (e!['imported'] as { node_id: string }).node_id)
  }
}
describe('an imported worker is believed and flagged in a run an import brought, whichever file brought it (D957, D343, D165)', () => {
  it('a second file claiming the same sender, with no open row of its own, lists its worker too, flagged by its own file', async () => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await importAs(w.store!, g.text)
    await importAs(w.store!, variant(g, { worker: FAKE, open: 'drop' }), 'later.json')
    expect(workerIds(w.store!, g.run)).toEqual([g.worker, FAKE].sort())
    listedAndFlagged(w.store!, g.run, g.worker, 'run.json', w)
    listedAndFlagged(w.store!, g.run, FAKE, 'later.json', w)
    expect(exportsHold(w.store!, g.run, FAKE)).toEqual([true, true, true, true])
    expect(exportsHold(w.store!, g.run, g.worker)).toEqual([true, true, true, true])
    fakeStaysImported(w)
  }, 180_000)

  it('a file bringing an open row of its own, under any sender, lists its worker too, flagged by its own file', async () => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await importAs(w.store!, g.text)
    await importAs(w.store!, variant(g, { worker: FAKE, open: 'forge', exportedBy: 'someone@elsewhere' }), 'later.json')
    expect(workerIds(w.store!, g.run)).toEqual([g.worker, FAKE].sort())
    listedAndFlagged(w.store!, g.run, FAKE, 'later.json', w)
    expect(exportsHold(w.store!, g.run, FAKE)).toEqual([true, true, true, true])
    fakeStaysImported(w)
  }, 180_000)

  it('a file with no open row imported before the genuine one lists its worker too, the other order', async () => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await importAs(w.store!, variant(g, { worker: FAKE, open: 'drop' }), 'earlier.json')
    await importAs(w.store!, g.text)
    expect(workerIds(w.store!, g.run)).toEqual([g.worker, FAKE].sort())
    listedAndFlagged(w.store!, g.run, FAKE, 'earlier.json', w)
    listedAndFlagged(w.store!, g.run, g.worker, 'run.json', w)
    expect(exportsHold(w.store!, g.run, FAKE)).toEqual([true, true, true, true])
    fakeStaysImported(w)
  }, 180_000)

  it('a run assembled from two imports lists the worker of the later export, flagged by the file that brought it (point 5)', async () => {
    // The sender exported the run before its worker started, then again.
    // The importer believes the second file's claim and flags it (D343).
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await importAs(w.store!, variant(g, { withoutWorker: true }))
    await importAs(w.store!, g.text)
    expect(workerIds(w.store!, g.run)).toEqual([g.worker])
    listedAndFlagged(w.store!, g.run, g.worker, 'run.json', w)
    expect(exportsHold(w.store!, g.run, g.worker)).toEqual([true, true, true, true])
    // Nothing is lost: the worker's registration and summary are the store's rows, under their handoff lane.
    expect(rowsOf(w, 'SELECT session_key FROM nodes WHERE node_id = ?', g.summary)).toEqual([{ session_key: `handoff:${g.worker}` }])
  }, 180_000)

  it('the genuine run in one file still lists its worker after the same file is imported again', async () => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await importAs(w.store!, g.text)
    await importAs(w.store!, g.text)
    expect(workerIds(w.store!, g.run)).toEqual([g.worker])
    listedAndFlagged(w.store!, g.run, g.worker, 'run.json', w)
    expect(exportsHold(w.store!, g.run, g.worker)).toEqual([true, true, true, true])
  }, 180_000)
})

describe('a run of this store\'s own lists an imported worker, flagged, each clause alone and bounded by its namespace (D957, D343, D196)', () => {
  const ownRun = 'wf-own'
  const imported = async (setUp: (w: CaptureWorld) => Promise<void>): Promise<CaptureWorld> => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    await setUp(w)
    await importAs(w.store!, variant(g, { run: ownRun, worker: FAKE }))
    return w
  }
  const sql = (w: CaptureWorld, statement: string): void => {
    const db = new DatabaseSync(w.dbPath!)
    try { db.prepare(statement).run(ownRun) } finally { db.close() }
  }
  const listsIt = (w: CaptureWorld): void => {
    expect(workerIds(w.store!, ownRun)).toEqual([FAKE])
    listedAndFlagged(w.store!, ownRun, FAKE, 'run.json', w)
    expect(exportsHold(w.store!, ownRun, FAKE)).toEqual([true, true, true, true])
    fakeStaysImported(w)
  }

  it('an ended run, by its launch alone', async () => {
    // COMPOSED: the launch row the hooks door writes, its result had.
    listsIt(await imported(async (w) => sql(w, "INSERT INTO workflow_launches (task_id, run, session_id, launched_at, ended_at) VALUES ('t1', ?, 'S1', 1, 2)")))
  }, 180_000)

  it('an archived run, by its registered lanes alone (retention evicted its launch)', async () => {
    // COMPOSED: the lane the hooks door registers; no launch row and no open row.
    listsIt(await imported(async (w) => sql(w, "INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run) VALUES ('S1', 'lane-a', 'workflow-subagent', 1, ?)")))
  }, 180_000)

  it('a run with a leg registered here under it alone (its ticket\'s run)', async () => {
    // COMPOSED: the registration a worker's ticket door writes; no launch, no lane, no open row.
    listsIt(await imported(async (w) => sql(w, "INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, run) VALUES ('S9', 'leg-a', 'probe-worker', 1, ?)")))
  }, 180_000)

  it('a harness-opened run, by its open row alone', async () => {
    listsIt(await imported(async (w) => { await w.store!.openRun({ run: ownRun, by: 'harness' }) }))
  }, 180_000)

  it('the line beside the run\'s result counts the imported worker apart from the subagents, as the census lists it (D957, D343)', async () => {
    // COMPOSED: the launch row the hooks door writes, its task named by the notification the line is read for.
    const w = await imported(async (x) => sql(x, "INSERT INTO workflow_launches (task_id, run, session_id, launched_at, ended_at) VALUES ('t1', ?, 'S1', 1, 2)"))
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const input = resultLineInputOf(db as never, 'S1', { taskId: 't1', toolUseId: null, status: 'completed' }, null)
      expect(input).not.toBeNull()
      expect(input!.workers).toHaveLength(1)
      expect(workflowResultLine(input!)).toContain('1 worker apart from them')
    } finally { db.close() }
  }, 180_000)

  it('a file imported before the run is launched here: its worker stays listed and flagged once it is', async () => {
    const g = await genuine()
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const run = runOfLaunch(events, 4)
    await importAs(w.store!, variant(g, { run, worker: FAKE }))
    expect(workerIds(w.store!, run)).toEqual([FAKE])
    replayRecordedSession(w, events, { sessionId: 'S1', lines: (l) => PARALLEL_LINES.includes(l) })
    await drainStaging(w)
    // The launch here changes nothing: the worker stays listed, and flagged.
    expect(workerIds(w.store!, run)).toEqual([FAKE])
    listedAndFlagged(w.store!, run, FAKE, 'run.json', w)
    expect(exportsHold(w.store!, run, FAKE)).toEqual([true, true, true, true])
    fakeStaysImported(w)
  }, 180_000)

  it('a run of this store\'s own in one namespace takes none of an imported run\'s workers of the same id in another (D196)', async () => {
    const g = await genuine()
    const { w, run } = await parallelSender()
    const other = await secondNamespace(w)
    await importAs(other, variant(g, { run }))
    expect(workerIds(other, run)).toEqual([g.worker])
    expect(exportsHold(other, run, g.worker)).toEqual([true, true, true, true])
    // The namespace that ran it reads none of the other's import (D196 bounds it).
    expect(workerIds(w.store!, run)).toEqual([])
    expect(exportsHold(w.store!, run, g.worker)).toEqual([false, false, false, false])
  }, 180_000)
})
