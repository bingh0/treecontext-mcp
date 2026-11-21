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
async function chapterSummary(w: CaptureWorld): Promise<void> {
  await w.store!.insert(CHAPTER, { metadata: { next_session: true, kind: 'chapter' } })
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
