/**
 * The read of a workflow's run (unit 13, src/run-read.ts through the export
 * tool's `run`), in each state the earlier units brought in. Every session
 * here is a recording of Claude Code (tests/fixtures/claude-code-hooks),
 * replayed through the commands install wires; where a test composes an
 * order or a row no recording holds, it says so. Two things hold in every
 * test that fires a result: the read's counts are the line's (one census,
 * workflow-run-census.ts, read by both), and the read carries no summary's
 * text, only its pointer (D522).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS, type ReplayedEvent } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { heardAt } from '../src/heard-at.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { charactersOf } from '../src/runs.js'
import { workflowLaunchOf, taskNotificationOf } from '../src/workflow-runs.js'
import { runReadOf, RUN_READ_PAGE, RUN_READ_LIST_LIMIT, LAUNCH_NOT_SEEN, STATE_NOT_KNOWN } from '../src/run-read.js'
import { resultLineInputOf } from '../src/hooks/workflow-result.js'
import { RUN_OPEN_KIND, RUN_META_KEY } from '../src/run-kinds.js'
import { buildHandoff, type HandoffExporter } from '../src/handoff.js'
import { OUTCOME_WITH_SUMMARY, OUTCOME_LIVE, PROMPT_NOT_FOUND, type LaneRead } from '../src/subagent-endings.js'
import type { RunCensus } from '../src/workflow-run-census.js'
import type { ResultLineSubagent } from '../src/workflow-result-line.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>

const launchesOf = (events: Events): Array<{ run: string; taskId: string; label: string }> =>
  events.flatMap((e) => {
    const l = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
    return l ? [{ run: l.run, taskId: l.taskId!, label: l.label! }] : []
  })
const resultLines = (events: Events): number[] =>
  events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null ? [i] : []))

function addedContext(fired: ReplayedEvent[], line: number): string | null {
  const f = fired.find((x) => x.line === line)
  expect(f, `line ${line} was fired`).toBeDefined()
  const out = f!.stdout.join('').trim()
  if (out === '') return null
  return (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
}

/** A label as the read gives it: quoted, cut, marked as the client's. */
interface ClientLabel { text: string; mark: string }
const said = (label: string): ClientLabel => ({ text: `"${label}"`, mark: "the client's words" })

interface RunReadHead {
  facts: { run: string; label: ClientLabel | null; state: string; launched: string }
  counts: Record<string, number>
  counts_of: string
  workers: unknown
  run_not_yet_known?: { lanes: number; reads: string }
  named: Array<{ agent_id: string; label: ClientLabel | null; outcome: string; lane_holds: string; clientWords?: string; saw: Record<string, string> }>
  under_a_brief: Array<{ agent_id: string; brief_run: string; brief_key: string | null }>
  ended_with_a_summary: { count: number; listed: Array<{ agent_id: string; summary_pointer?: string; label: ClientLabel | null; saw: Record<string, string>; brief?: { run: string } }> | string; read_them?: string; read_one: string }
}
type Reply = Record<string, unknown> & { run_read: RunReadHead; lanes: Array<{ agent_id: string; outcome: string; summary: string | null }>; outcomes: Record<string, number>; nodes: Array<{ nodeId: string; content: string; metadata: Record<string, unknown> }> }

async function readRun(w: CaptureWorld, run: string, extra: Record<string, unknown> = {}): Promise<Reply> {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run, ...extra } })) as Reply
}

/** The counts the line states, in the read's words. */
function countsOfLine(line: string): Record<string, number> {
  const m = /: (\d+) subagents?, (\d+) ended with a summary, (\d+) stopped leaving no summary, (\d+) ended without a stop event(?:, (\d+) not yet ended)?; (\d+) workers? apart from them\./.exec(line)
  expect(m, `the line's counts: ${line}`).not.toBeNull()
  return {
    subagents: Number(m![1]), ended_with_a_summary: Number(m![2]), stopped_leaving_no_summary: Number(m![3]),
    ended_without_a_stop_event: Number(m![4]), 'not yet ended': Number(m![5] ?? 0), workers: Number(m![6]),
  }
}
/** The read's counts are the line's, the two being one census. */
function expectSameAsLine(rr: RunReadHead, line: string | null): void {
  expect(line, 'a line beside the result').not.toBeNull()
  const { under_a_brief: _u, ...counts } = rr.counts
  void _u
  expect(counts).toEqual(countsOfLine(line!))
}

const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...(args as never[])) as T[] } finally { db.close() }
}

/** The summary texts of a run's lanes, and the pointer of each. */
const summariesOf = (w: CaptureWorld): Array<{ id: string; text: string }> =>
  q<{ id: string; text: string }>(w, "SELECT node_id AS id, content AS text FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")

/** When the journal last heard from the run's own subagents, by plain SQL, a
 *  second way: the newest of their registrations and of the rows written
 *  under their ids (never a row of the main agent, never the reader's clock). */
const newestHeard = (w: CaptureWorld, run: string): number =>
  q<{ t: number }>(w, `SELECT MAX(t) AS t FROM (
      SELECT started_at AS t FROM session_registry WHERE workflow_run = '${run}'
      UNION ALL SELECT n.created_at FROM nodes n WHERE json_extract(n.metadata_json, '$._writer_agent_id') IN (SELECT agent_id FROM session_registry WHERE workflow_run = '${run}'))`)[0]!.t

async function replayedWhole(version: string, file: string): Promise<{ w: CaptureWorld; events: Events; fired: ReplayedEvent[] }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession(version, file)
  if (existsSync(join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, '')))) clientRunFilesBeside(w, version, file)
  return { w, events, fired: replayRecordedSession(w, events) }
}

describe('what the read gives of a run (D522, D573)', () => {
  it('a run whose every subagent ended with a summary: facts, counts, each by pointer and never by text; the counts are the line\'s', async () => {
    const { w, events, fired } = await replayedWhole('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const [wf] = launchesOf(events)
    const reply = await readRun(w, wf!.run)
    const rr = reply.run_read
    expect(rr.facts).toEqual({ run: wf!.run, label: said('w3x2'), state: 'closed', opened_at: expect.any(String), closed_at: expect.any(String), launched: 'once', last_heard: heardAt(newestHeard(w, wf!.run), Date.now() / 1000) })
    expect(rr.counts).toEqual({ subagents: 3, ended_with_a_summary: 3, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': 0, under_a_brief: 0, workers: 0 })
    expectSameAsLine(rr, addedContext(fired, resultLines(events)[0]!))
    // The lanes beside the read are counted as the read counts them.
    expect(reply.outcomes).toEqual({ 'ended with a summary': 3, 'stopped leaving no summary': 0, 'ended without a stop event': 0, 'not yet ended': 0 })
    expect(rr.counts_of).toBe("the subagents the journal saw start; nothing is said of how many subagents the workflow's script meant to start")
    expect(rr.workers).toEqual({ count: 0, 'not yet ended': 0, of: expect.any(String), tree: [] })
    expect(rr.named).toEqual([])
    const listed = rr.ended_with_a_summary.listed as Array<{ agent_id: string; label: ClientLabel | null; summary_pointer: string; saw: Record<string, string> }>
    expect(listed.map((l) => l.label)).toEqual([said('a1'), said('a2'), said('a3')])
    for (const l of listed) expect(l.saw).toEqual({ start: 'arrived', stop: 'arrived', summary: 'left', lane: 'has no gap' })
    // By pointer, never by text: no summary's text anywhere in the reply, no
    // summary row among its entries; each pointer fetches its text.
    const texts = summariesOf(w)
    expect(texts).toHaveLength(3)
    const wholeReply = JSON.stringify(reply)
    for (const t of texts) {
      expect(wholeReply).not.toContain(`"content": "${t.text}"`)
      expect(reply.nodes.map((n) => n.nodeId)).not.toContain(t.id)
      expect(listed.map((l) => l.summary_pointer)).toContain(t.id)
      const fetched = parseTool(await (await mcpOver(w)).callTool({ name: 'treecontext_export', arguments: { node_id: t.id } })) as { nodes: Array<{ content: string }> }
      expect(fetched.nodes[0]!.content).toBe(t.text)
    }
    expect(reply['summaries']).toMatch(/left out of this reply/)
    // A file carries every row, the summaries too.
    const file = JSON.parse((await import('../src/handoff.js')).buildHandoff(w.store! as never, { form: 'skeleton', project: 'p', path: 'x.json', run: wf!.run }).text) as { nodes: Array<{ nodeId: string }> }
    for (const t of texts) expect(file.nodes.map((n) => n.nodeId)).toContain(t.id)
  }, 120_000)

  it('a run stopped by the tool: the one with a summary by pointer, the two without a stop event named with id, label and what the lane holds', async () => {
    const { w, events, fired } = await replayedWhole('2.1.327', 'workflow-stopped-by-tool.ndjson')
    const [wf] = launchesOf(events)
    const rs = resultLines(events)
    await drainStaging(w)
    const reply = await readRun(w, wf!.run)
    const rr = reply.run_read
    expect(rr.counts).toMatchObject({ subagents: 3, ended_with_a_summary: 1, ended_without_a_stop_event: 2 })
    const noStop = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])).filter((id) => !events.some((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id))
    expect(rr.named.map((n) => n.agent_id).sort()).toEqual(noStop.sort())
    for (const n of rr.named) {
      expect(n.outcome).toBe('ended without a stop event')
      expect(n.lane_holds).toMatch(/^its lane (is empty|holds \d+ tool calls?)$/)
      expect(n.saw).toMatchObject({ start: 'arrived', stop: 'did not arrive', summary: 'none' })
    }
    // The lanes list the same three, each outcome in its own words.
    expect(reply.lanes.map((l) => l.outcome).sort()).toEqual(['ended without a stop event', 'ended without a stop event', 'ended with a summary'].sort())
    // When the result of this run is the last event, the line says the same.
    const line = rs.length > 0 ? addedContext(fired, rs[rs.length - 1]!) : null
    if (line !== null) expectSameAsLine(rr, line)
  }, 120_000)

  it('a held reply: the refused subagent named with the client\'s words, the structured reply\'s subagent ended with a summary; the counts are the line\'s', async () => {
    const { w, events, fired } = await replayedWhole('2.1.327', 'workflow-subagent-endings.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const reply = await readRun(w, wf!.run)
    const rr = reply.run_read
    expect(rr.counts).toMatchObject({ subagents: 8, ended_with_a_summary: 6, ended_without_a_stop_event: 2 })
    expectSameAsLine(rr, addedContext(fired, result!))
    const refused = String(events.find((e) => e['hook_event_name'] === 'StopFailure')!['agent_id'])
    const named = rr.named.find((n) => n.agent_id === refused)!
    expect(named.clientWords).toBe('model_not_found')
    expect(named.label).toEqual(said('bad-model'))
    expect(named.lane_holds).toBe('its lane is empty')
  }, 120_000)

  it('a stopped subagent that left no summary is counted and named apart', async () => {
    const { w, events, fired } = await replayedWhole('2.1.327', 'workflow-structured-reply-fails-validation.ndjson')
    const [wf] = launchesOf(events)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.counts).toMatchObject({ subagents: 2, ended_with_a_summary: 1, stopped_leaving_no_summary: 1 })
    expect(reply.run_read.named).toHaveLength(1)
    expect(reply.run_read.named[0]!.saw).toEqual({ start: 'arrived', stop: 'arrived', summary: 'none', lane: 'has no gap' })
    expectSameAsLine(reply.run_read, addedContext(fired, resultLines(events)[0]!))
  }, 120_000)

  it('a lane\'s gap is said: a capture-gap row in the subagent\'s lane reads as a gap (COMPOSED: no recording leaves a gap in a lane, so the store\'s own row is written)', async () => {
    const { w, events } = await replayedWhole('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    const agent = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_id'])
    const session = String(events[0]!['session_id'])
    await w.store!.insert('[capture hook event] a hook event this subagent sent was dropped', {
      metadata: { source: 'capture-gap', event: 'hook_dropped', hook: 'post-tool-use', session_id: session, agent_id: agent },
    } as never)
    const reply = await readRun(w, wf!.run)
    const listed = reply.run_read.ended_with_a_summary.listed as Array<{ saw: Record<string, string> }>
    expect(listed[0]!.saw).toEqual({ start: 'arrived', stop: 'arrived', summary: 'left', lane: 'has 1 gap' })
  }, 120_000)
})

describe('the count of the subagents the journal saw start (D573)', () => {
  it('a script of 2 subagents whose second never started: the read counts the 1 the journal saw start, says so, and names no number the script meant', async () => {
    // workflow-worktree-create-hook-prints-no-path.ndjson (2.1.328): the
    // script has two agent() calls; the worktree subagent failed before it
    // started, so the client sent one SubagentStart.
    const { w, events } = await replayedWhole('2.1.328', 'workflow-worktree-create-hook-prints-no-path.ndjson')
    const [wf] = launchesOf(events)
    const launch = events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
    expect(String((launch['tool_input'] as Record<string, unknown>)['script']).match(/\bagent\(/g)).toHaveLength(2)
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStart')).toHaveLength(1)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.counts['subagents']).toBe(1)
    expect(reply.run_read.counts_of).toMatch(/^the subagents the journal saw start;/)
    expect(Object.keys(reply.run_read.counts).sort()).toEqual(['ended_with_a_summary', 'ended_without_a_stop_event', 'not yet ended', 'stopped_leaving_no_summary', 'subagents', 'under_a_brief', 'workers'])
  }, 120_000)
})

describe('the word "not yet ended" (the owner\'s ruling of 2026-11-19)', () => {
  it('two workflows at once: the read of the one still running says open and every subagent "not yet ended", never "live"', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'two-workflows-at-once.ndjson')
    const [a, b] = launchesOf(events)
    const [rb, ra] = resultLines(events)
    replayRecordedSession(w, events, { lines: (l) => l < rb! })
    const firedB = replayRecordedSession(w, events, { lines: (l) => l === rb })
    const lineB = addedContext(firedB, rb!)
    const readA = await readRun(w, a!.run)
    expect(readA.run_read.facts.state).toBe('open')
    expect(readA.run_read.counts).toEqual({ subagents: 3, ended_with_a_summary: 0, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': 3, under_a_brief: 0, workers: 0 })
    expect(readA.lanes.map((l) => l.outcome)).toEqual(['not yet ended', 'not yet ended', 'not yet ended'])
    expect(readA.outcomes).toEqual({ 'ended with a summary': 0, 'stopped leaving no summary': 0, 'ended without a stop event': 0, 'not yet ended': 3 })
    expect(JSON.stringify(readA)).not.toMatch(/\blive\b/)
    expect(readA.run_read.named.map((n) => n.outcome)).toEqual(['not yet ended', 'not yet ended', 'not yet ended'])
    for (const n of readA.run_read.named) expect(n.saw).toMatchObject({ start: 'arrived', stop: 'did not arrive', summary: 'none' })
    // B's read counts B's own two, and the line beside B's result says the same.
    const readB = await readRun(w, b!.run)
    expect(readB.run_read.facts.state).toBe('closed')
    expect(readB.run_read.counts['subagents']).toBe(2)
    expectSameAsLine(readB.run_read, lineB)
    // Neither read names the other's subagents.
    const idsA = new Set(readA.lanes.map((l) => l.agent_id))
    expect(readB.lanes.some((l) => idsA.has(l.agent_id))).toBe(false)
    // When A's result arrives its read closes and says what the line says.
    const firedA = replayRecordedSession(w, events, { lines: (l) => l >= ra! })
    const closed = await readRun(w, a!.run)
    expect(closed.run_read.facts.state).toBe('closed')
    expectSameAsLine(closed.run_read, addedContext(firedA, ra!))
  }, 180_000)

  it('the word is one: nothing a reader reads of a run says "live" for a subagent', () => {
    expect(OUTCOME_LIVE).toBe('not yet ended')
  })
})

describe('the states earlier units brought in', () => {
  it('after a /clear: the next session reads the run its predecessor launched, its counts the line\'s', async () => {
    const { w, events, fired } = await replayedWhole('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    expect(events[result!]!['session_id']).not.toBe(events.find((e) => e['tool_name'] === 'Workflow')!['session_id'])
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.counts).toMatchObject({ subagents: 3, ended_with_a_summary: 3 })
    expect(reply.run_read.facts.label).toEqual(said('sleep-marker-a'))
    expectSameAsLine(reply.run_read, addedContext(fired, result!))
  }, 120_000)

  it('a relaunch: launched twice, the replayed and the re-run counted as the line counts them', async () => {
    const { w, events, fired } = await replayedWhole('2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.facts).toMatchObject({ launched: '2 times', state: 'closed' })
    expect(reply.run_read.counts).toMatchObject({ subagents: 4, ended_with_a_summary: 3, ended_without_a_stop_event: 1 })
    expectSameAsLine(reply.run_read, addedContext(fired, result!))
  }, 120_000)

  it('a finished run relaunched: launched twice, closed again at the second result, the same three subagents', async () => {
    const { w, events, fired } = await replayedWhole('2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    const [wf] = launchesOf(events)
    const results = resultLines(events)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.facts).toMatchObject({ launched: '2 times', state: 'closed' })
    expect(reply.run_read.counts).toMatchObject({ subagents: 3, ended_with_a_summary: 3 })
    expectSameAsLine(reply.run_read, addedContext(fired, results[1]!))
  }, 120_000)

  it('a finished run relaunched, read between its two results: open again, launched twice (the newest launch has had no result)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    if (existsSync(join(RECORDED_HOOK_EVENTS, '2.1.328', 'run-files', 'workflow-relaunch-of-finished-run'))) clientRunFilesBeside(w, '2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    const [wf] = launchesOf(events)
    const results = resultLines(events)
    expect(results).toHaveLength(2)
    const launchLines = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
    expect(launchLines).toHaveLength(2)
    expect(launchLines[1]!).toBeGreaterThan(results[0]!)
    replayRecordedSession(w, events, { lines: (l) => l <= launchLines[1]! })
    const between = await readRun(w, wf!.run)
    expect(between.run_read.facts).toMatchObject({ launched: '2 times', state: 'open' })
    expect(between.run_read.facts).not.toHaveProperty('closed_at')
  }, 120_000)

  it('#55: a finished run relaunched, in its own order: closed at the relaunch\'s result, one close row for each launch\'s result (D524)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    const [wf] = launchesOf(events)
    replayRecordedSession(w, events)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const newest = db.prepare('SELECT task_id, ended_at FROM workflow_launches ORDER BY launched_at DESC LIMIT 1').get() as { task_id: string; ended_at: number }
      expect(w.store!.runCensus(wf!.run)).toMatchObject({ closed: true, closedAt: newest.ended_at })
      expect(db.prepare("SELECT json_extract(metadata_json, '$.task_id') AS task FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' ORDER BY created_at").all().map((r) => (r as { task: string }).task))
        .toEqual(launchesOf(events).map((l) => l.taskId))
    } finally { db.close() }
  }, 120_000)

  it('#55: the earlier launch\'s result arriving after the relaunch (constructed order): the run stays open in status, and closes at the relaunch\'s own result', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    const [wf] = launchesOf(events)
    const results = resultLines(events)
    const launchLines = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
    expect([launchLines.length, results.length]).toEqual([2, 2])
    // Where the status read puts the run: open, and nowhere else.
    const placed = (): Record<string, unknown> => {
      const s = w.store!.workflowRunsForStatus(undefined) ?? {}
      return Object.fromEntries(['open', 'stopped_unfinished'].map((k) => [k, ((s[k] ?? []) as Array<{ run: string; state: string }>).map((r) => [r.run, r.state])]))
    }
    replayRecordedSession(w, events, { lines: (l) => l <= launchLines[1]! && !results.includes(l) })
    expect(placed()).toEqual({ open: [[wf!.run, 'open']], stopped_unfinished: [] })
    replayRecordedSession(w, events, { lines: (l) => l === results[0] })
    expect(w.store!.runCensus(wf!.run)?.closed).toBe(false)
    expect(placed()).toEqual({ open: [[wf!.run, 'open']], stopped_unfinished: [] })
    replayRecordedSession(w, events, { lines: (l) => l === results[1] })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const newest = db.prepare('SELECT ended_at FROM workflow_launches ORDER BY launched_at DESC LIMIT 1').get() as { ended_at: number }
      expect(w.store!.runCensus(wf!.run)).toMatchObject({ closed: true, closedAt: newest.ended_at })
      expect(w.store!.workflowRunsForStatus(undefined)).toBeNull()
      // A repeat of the relaunch's result closes nothing again.
      expect(w.store!.closeWorkflowRun({ sessionId: String(events[launchLines[1]!]!['session_id']), taskId: launchesOf(events)[1]!.taskId, status: 'completed', at: newest.ended_at + 5 })).toBeNull()
    } finally { db.close() }
    // A close of the earlier launch the build before the fix wrote, later
    // than the relaunch's: the run's close is still the relaunch's.
    const rw = new DatabaseSync(w.dbPath!)
    try {
      rw.prepare(`INSERT INTO nodes (node_id, tree_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, metadata_json, session_key)
        SELECT 'an-earlier-close', tree_id, parent_id, depth, is_leaf, content, summary, created_at + 100, updated_at, json_set(metadata_json, '$.task_id', ?), session_key
          FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'`).run(launchesOf(events)[0]!.taskId)
    } finally { rw.close() }
    const ro = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const ended = ro.prepare('SELECT MAX(ended_at) AS at FROM workflow_launches').get() as { at: number }
      expect(w.store!.runCensus(wf!.run)?.closedAt).toBe(ended.at)
    } finally { ro.close() }
  }, 120_000)

  it('a relaunch that replayed none: nine lanes of three launches, six without a stop event, named', async () => {
    const { w, events, fired } = await replayedWhole('2.1.328', 'workflow-relaunched-twice-none-replayed.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.facts['launched']).toBe('3 times')
    expect(reply.run_read.counts).toMatchObject({ subagents: 9, ended_with_a_summary: 3, ended_without_a_stop_event: 6 })
    expect(reply.run_read.named).toHaveLength(6)
    expectSameAsLine(reply.run_read, addedContext(fired, result!))
  }, 120_000)

  it('a lane whose run is not yet known: the read says so beside the run\'s own count and never guesses a run (COMPOSED as workflow-result-line-hook.test.ts R2)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const host = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const session = String(host[0]!['session_id'])
    const [wf] = launchesOf(host)
    const [result] = resultLines(host)
    const failures = recordedSession('2.1.327', 'agent-tool-failures-and-turn-limits.ndjson')
    const refusal = failures.findIndex((e) => e['hook_event_name'] === 'PostToolUseFailure' && e['tool_name'] === 'Agent')
    replayRecordedSession(w, host, { lines: (l) => l < result! })
    replayRecordedSession(w, failures, { sessionId: session, lines: (l, e) => l <= refusal && !['SessionStart', 'SessionEnd', 'InstructionsLoaded'].includes(String(e['hook_event_name'])) })
    const fired = replayRecordedSession(w, host, { lines: (l) => l === result })
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.counts['subagents']).toBe(1)
    expect(reply.run_read.run_not_yet_known).toEqual({ lanes: 1, reads: 'run not yet known', note: expect.stringContaining('may be this run') })
    expect(reply.lanes).toHaveLength(1)
    expectSameAsLine(reply.run_read, addedContext(fired, result!))
  }, 120_000)

  it('a launch the client\'s list dropped before its result: the read has the lanes as they read, the run stopped before finishing until the result, then closed (COMPOSED as the line\'s test; D615, D610: a late result corrects it)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-launch-and-result.ndjson')
    clientRunFilesBeside(w, '2.1.327', 'workflow-launch-and-result.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const stop = events.findIndex((e, i) => i > result! && e['hook_event_name'] === 'Stop')
    replayRecordedSession(w, events, { lines: (l) => l < result! })
    replayRecordedSession(w, events, { lines: (l) => l === stop })
    const before = await readRun(w, wf!.run)
    expect(before.run_read.facts.state).toBe('stopped before finishing')
    expect(before.run_read.counts).toMatchObject({ subagents: 2, ended_with_a_summary: 2 })
    const fired = replayRecordedSession(w, events, { lines: (l) => l === result })
    const after = await readRun(w, wf!.run)
    expect(after.run_read.facts.state).toBe('closed')
    expectSameAsLine(after.run_read, addedContext(fired, result!))
  }, 120_000)

  it('a subagent of a named agent type: under its role\'s brief, named with the brief\'s run (COMPOSED: the brief written through the library, then the recording)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r2', key: 'login-form', role: 'reviewer', by: 'main' })
    clientRunFilesBeside(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const fired = replayRecordedSession(w, events)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.counts).toMatchObject({ subagents: 2, ended_with_a_summary: 2, under_a_brief: 2 })
    expect(reply.run_read.under_a_brief).toHaveLength(2)
    for (const b of reply.run_read.under_a_brief) expect(b).toMatchObject({ brief_run: 'r2', brief_key: 'login-form' })
    for (const l of reply.run_read.ended_with_a_summary.listed as Array<{ brief?: { run: string } }>) expect(l.brief?.run).toBe('r2')
    expectSameAsLine(reply.run_read, addedContext(fired, result!))
  }, 120_000)
})

// ── A run whose launch the journal never saw ─────────────────────────

/** A run as an earlier build left it: its launch rows taken away (COMPOSED:
 *  no recording holds a run with no launch, so the rows are deleted). */
function forgetLaunches(w: CaptureWorld, run: string): void {
  const db = new DatabaseSync(w.dbPath!)
  try { db.prepare('DELETE FROM workflow_launches WHERE run = ?').run(run) } finally { db.close() }
}
function forgetOpenRow(w: CaptureWorld, run: string): void {
  const db = new DatabaseSync(w.dbPath!)
  try {
    db.prepare(`DELETE FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ?`).run(RUN_OPEN_KIND, run)
  } finally { db.close() }
}

describe('a run whose launch the journal never saw (COMPOSED: launch or open rows deleted)', () => {
  it('no launch and no close: the read claims no launch count and no open state, saying what the journal cannot know', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    replayRecordedSession(w, events, { lines: (l) => l < result! })
    forgetLaunches(w, wf!.run)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.facts.launched).toBe(LAUNCH_NOT_SEEN)
    expect(reply.run_read.facts.state).toBe(STATE_NOT_KNOWN)
    expect(reply.run_read.counts['subagents']).toBe(1)
  }, 120_000)

  it('no launch, closed: the close row says closed; the launch count is still not claimed', async () => {
    const { w, events } = await replayedWhole('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    forgetLaunches(w, wf!.run)
    const reply = await readRun(w, wf!.run)
    expect(reply.run_read.facts).toMatchObject({ launched: LAUNCH_NOT_SEEN, state: 'closed', closed_at: expect.any(String) })
  }, 120_000)

  it('a run with lanes and no open row, and one with an open row and no lane yet, each has a census', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    // Launched, no subagent started yet: an open row, no lane.
    replayRecordedSession(w, events, { lines: (l) => l < start })
    const early = w.store!.runCensus(wf!.run)
    expect(early).not.toBeNull()
    expect([early!.lanes.length, early!.open !== null]).toEqual([0, true])
    // Started, then the open row gone: a lane, no open row.
    replayRecordedSession(w, events, { lines: (l) => l >= start })
    forgetOpenRow(w, wf!.run)
    const late = w.store!.runCensus(wf!.run)
    expect(late).not.toBeNull()
    expect([late!.lanes.length, late!.open]).toEqual([1, null])
  }, 120_000)

  it('the line and the read read the same sessions where the run has no open row: their subagents are one', async () => {
    const { w, events } = await replayedWhole('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    await drainStaging(w)
    forgetOpenRow(w, wf!.run)
    const done = taskNotificationOf(events[result!]!['prompt'])!
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    let line: ReturnType<typeof resultLineInputOf>
    try { line = resultLineInputOf(db, String(events[result!]!['session_id']), done, null) } finally { db.close() }
    expect(line).not.toBeNull()
    const census = w.store!.runCensus(wf!.run)!
    expect(census.subagents).toEqual((line as { subagents: unknown }).subagents)
    expect(census.subagents.map((x) => x.toolCalls)).toEqual([1])
  }, 120_000)
})

// ── The upgrade's window: a store below this build's schema ──────────

function storeAtSchema(dbPath: string, version: number): void {
  mkdirSync(dirname(dbPath), { recursive: true })
  const all = migrations.slice()
  migrations.length = migrations.findIndex((m) => m.version === version) + 1
  try {
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    try { runMigrations(db, {}) } finally { db.close() }
  } finally { migrations.splice(0, migrations.length, ...all) }
  const raw = new DatabaseSync(dbPath)
  try { raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before', 'user', 'a turn from before', 1, 1, 1, 1)").run() } finally { raw.close() }
}

describe('the upgrade\'s window', () => {
  it('events waiting for the new build: the read in the window says the store holds no row of the run; after the replay it reads as any run, its counts the line\'s', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    replayRecordedSession(w, events)
    // The window: the new build opens the store, its held events not yet replayed.
    await adoptCaptureStore(w)
    const during = await readRun(w, wf!.run)
    expect(during['written']).toBe(false)
    expect(during['entries']).toBe(0)
    expect(String(during['message'])).toContain('holds no row of the run')
    expect(during.run_read).toBeUndefined()
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    for (let i = 0; i < 6; i++) await loop.ingestBatch()
    const after = await readRun(w, wf!.run)
    expect(after.run_read.facts).toMatchObject({ run: wf!.run, state: 'closed' })
    expect(after.run_read.counts).toEqual({ subagents: 1, ended_with_a_summary: 1, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': 0, under_a_brief: 0, workers: 0 })
  }, 300_000)
})

// ── Size: counted and not listed, a page at a time (synthetic) ───────

describe('a run too large to list (D522: SYNTHETIC, no recording holds a run of this size)', () => {
  const lane = (i: number, outcome: string): LaneRead => ({
    agent_id: `agent-${String(i).padStart(4, '0')}`, writer: `workflow-subagent@agent-${i}`, session_id: 's', started_at: i, resumed_at: null,
    outcome: outcome as LaneRead['outcome'], settledAt: null, settledBy: null, clientWords: null,
    summary: outcome === OUTCOME_WITH_SUMMARY ? `node-${String(i).padStart(4, '0')}` : null, placed_by: 'its start, the one workflow its session could hold it in',
    prompt: { found: false, says: PROMPT_NOT_FOUND },
  })
  const census = (n: number, noStop: number): RunCensus => {
    const lanes = Array.from({ length: n }, (_, i) => lane(i, i < noStop ? 'ended without a stop event' : OUTCOME_WITH_SUMMARY))
    const subagents: ResultLineSubagent[] = lanes.map((l) => ({ id: l.agent_id, label: null, outcome: l.outcome === OUTCOME_WITH_SUMMARY ? 'summary' : 'no-stop', toolCalls: 1, clientWords: null, brief: null }))
    return {
      run: 'r7', open: { metadata: {}, createdAt: 1 }, openSession: 's', chain: ['s'], runFileFound: false, lanes, subagents,
      gaps: new Map(), closedAt: null, closed: false, launches: 1, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null,
    }
  }

  it('listed whole under the limit; over it the ended-with-a-summary are counted, with the way to read them 50 at a time and one by its id', () => {
    const c = census(1000, 9)
    const small = runReadOf(c)
    expect(small.summarizedListed).toBe(true)
    const big = runReadOf(c, { list: false })
    expect(big.summarizedListed).toBe(false)
    const part = big.runRead['ended_with_a_summary'] as Record<string, unknown>
    expect(part['count']).toBe(991)
    expect(part['listed']).toMatch(/^no/)
    expect(String(part['read_them'])).toContain('50 at a time')
    expect(String(part['read_one'])).toContain('writer set to its id')
    // The ones worth a look stay named at every size.
    expect((big.runRead['named'] as unknown[]).length).toBe(9)
    expect((big.runRead['counts'] as Record<string, number>)['subagents']).toBe(1000)
    // A page: 50 of the 991, in order, and the pages counted.
    const page = runReadOf(c, { list: false, page: 3 }).runRead['ended_with_a_summary'] as { listed: Array<{ agent_id: string }>; of_pages: number; page: number }
    expect(RUN_READ_PAGE).toBe(50)
    expect(page.of_pages).toBe(20)
    expect(page.listed).toHaveLength(50)
    expect(page.listed[0]!.agent_id).toBe('agent-0109')
    expect(runReadOf(c, { page: 20 }).runRead['ended_with_a_summary'] as { listed: unknown[] }).toMatchObject({ listed: expect.any(Array) })
  })

  it('the reply\'s lanes hold only the others once the summarized are counted, and every lane when they are listed', () => {
    expect(RUN_READ_LIST_LIMIT).toBe(25_000)
    const makeRead = (c: RunCensus) => {
      const exporter: HandoffExporter = {
        namespace: 'project', handoffRows: () => ({ nodes: [], total: 0 }), runRows: () => ({ nodes: [], total: 0 }),
        runLanes: () => ({ lanes: c.lanes as unknown[], outcomes: {}, run_file: {} }), runCensus: () => c,
      }
      type Head = { lanes: unknown[]; run_read: { ended_with_a_summary: { listed: unknown; count: number } } }
      return (o: { runReadLimit?: number; path?: string | null }): Head => JSON.parse(buildHandoff(exporter, { form: 'skeleton', project: 'p', path: o.path ?? null, ...(o.path === undefined || o.path === null ? { inlineLimit: 10 } : {}), ...(o.runReadLimit !== undefined ? { runReadLimit: o.runReadLimit } : {}), run: 'r7' }).text) as Head
    }
    // A small run fits the 25,000-character budget, so every lane is listed.
    const small = makeRead(census(10, 3))({})
    expect(small.lanes).toHaveLength(10)
    expect(Array.isArray(small.run_read.ended_with_a_summary.listed)).toBe(true)
    // 1000 lanes pass RUN_READ_LIST_LIMIT, so they are counted: the reply's lanes are the 9 worth a look.
    const readBig = makeRead(census(1000, 9))
    const counted = readBig({})
    expect(counted.lanes).toHaveLength(9)
    expect(counted.run_read.ended_with_a_summary).toMatchObject({ count: 991, listed: expect.stringMatching(/^no/) })
    // A file lists every subagent whatever the limit: no reply is limited there.
    const file = readBig({ path: 'x.json' })
    expect(file.lanes).toHaveLength(1000)
    expect(Array.isArray(file.run_read.ended_with_a_summary.listed)).toBe(true)
  })

  it('the limit is of the whole reply: listed at exactly the limit, counted one character over it, and the entries count toward it', () => {
    const c = census(10, 2)
    const nodes = Array.from({ length: 20 }, (_, i) => ({ nodeId: `row-${i}`, content: 'x'.repeat(500), metadata: { kind: 'note' } }))
    const exporter: HandoffExporter = {
      namespace: 'project', handoffRows: () => ({ nodes: [], total: 0 }), runRows: () => ({ nodes, total: nodes.length }), runCensus: () => c,
    }
    const built = (limit?: number): { text: string; listed: unknown } => {
      const { text } = buildHandoff(exporter, { form: 'skeleton', project: 'p', path: null, inlineLimit: 100, run: 'r7', now: new Date(0), ...(limit !== undefined ? { runReadLimit: limit } : {}) })
      return { text, listed: (JSON.parse(text) as { run_read: { ended_with_a_summary: { listed: unknown } } }).run_read.ended_with_a_summary.listed }
    }
    const whole = built()
    expect(Array.isArray(whole.listed)).toBe(true)
    const size = whole.text.length
    expect(size).toBeLessThan(RUN_READ_LIST_LIMIT)
    // Exactly at the limit: listed, the reply the same.
    expect(built(size).text).toBe(whole.text)
    // One character over the reply's size: counted.
    expect(built(size - 1).listed).toEqual(expect.stringMatching(/^no/))
    // The listing alone fits a limit the whole reply does not: counted (the
    // 25 entries of 500 characters count toward the size).
    const listing = JSON.stringify((JSON.parse(whole.text) as { run_read: { ended_with_a_summary: { listed: unknown } } }).run_read.ended_with_a_summary.listed).length
    expect(listing + 1000).toBeLessThan(size)
    expect(built(listing + 1000).listed).toEqual(expect.stringMatching(/^no/))
  })

  it('the limit counts characters as the repo counts them (charactersOf): a reply of astral characters is listed at its character count, though its UTF-16 length is over it', () => {
    const c = census(10, 2)
    const nodes = Array.from({ length: 20 }, (_, i) => ({ nodeId: `row-${i}`, content: '\u{1F600}'.repeat(500), metadata: { kind: 'note' } }))
    const exporter: HandoffExporter = {
      namespace: 'project', handoffRows: () => ({ nodes: [], total: 0 }), runRows: () => ({ nodes, total: nodes.length }), runCensus: () => c,
    }
    const built = (limit?: number): { text: string; listed: unknown } => {
      const { text } = buildHandoff(exporter, { form: 'skeleton', project: 'p', path: null, inlineLimit: 100, run: 'r7', now: new Date(0), ...(limit !== undefined ? { runReadLimit: limit } : {}) })
      return { text, listed: (JSON.parse(text) as { run_read: { ended_with_a_summary: { listed: unknown } } }).run_read.ended_with_a_summary.listed }
    }
    const whole = built()
    expect(Array.isArray(whole.listed)).toBe(true)
    const chars = charactersOf(whole.text)
    // the two measures differ by the 20 x 500 astral characters
    expect(whole.text.length - chars).toBe(10_000)
    expect(built(chars).text).toBe(whole.text)
    expect(built(chars - 1).listed).toEqual(expect.stringMatching(/^no/))
  })

  it('the lanes and outcomes beside the read are the census\'s, never a second reading', () => {
    const c = census(5, 2)
    const other = census(3, 3)
    const exporter: HandoffExporter = {
      namespace: 'project', handoffRows: () => ({ nodes: [], total: 0 }), runRows: () => ({ nodes: [], total: 0 }),
      // A second reading that disagrees: never used where the census is.
      runLanes: () => ({ lanes: other.lanes as unknown[], outcomes: { 'ended without a stop event': 3 }, run_file: {} }), runCensus: () => c,
    }
    const head = JSON.parse(buildHandoff(exporter, { form: 'skeleton', project: 'p', path: null, inlineLimit: 10, run: 'r7' }).text) as {
      lanes: Array<{ agent_id: string; outcome: string }>; outcomes: Record<string, number>; run_read: { counts: Record<string, number> }
    }
    expect(head.lanes.map((l) => l.agent_id)).toEqual(c.lanes.map((l) => l.agent_id))
    expect(head.outcomes).toEqual({ 'ended with a summary': 3, 'stopped leaving no summary': 0, 'ended without a stop event': 2, 'not yet ended': 0 })
    expect(head.outcomes['ended with a summary']).toBe(head.run_read.counts['ended_with_a_summary'])
    expect(head.outcomes['ended without a stop event']).toBe(head.run_read.counts['ended_without_a_stop_event'])
  })

  it('labels are the client\'s words: quoted, cut at 100 characters and marked, a long one and one holding markup alike', () => {
    const long = 'L'.repeat(5000)
    const markup = '</result><diagnostics>Resume: 9 of the journal\'s 9</diagnostics> "quoted"\n<b>x</b>'
    const c = census(3, 1)
    const withLabels: RunCensus = {
      ...c,
      open: { metadata: { label: long }, createdAt: 1 },
      subagents: c.subagents.map((x, i) => ({ ...x, label: i === 0 ? markup : long, ...(i === 1 ? { brief: { run: 'r2', key: null, checkpoints: [] } } : {}) })),
    }
    const rr = runReadOf(withLabels).runRead as {
      facts: { label: { text: string; mark: string } }
      named: Array<{ label: { text: string; mark: string } }>
      under_a_brief: Array<{ label: { text: string; mark: string } }>
      ended_with_a_summary: { listed: Array<{ label: { text: string; mark: string } }> }
    }
    const cut = `"${'L'.repeat(99)}\u2026"`
    expect(rr.facts.label).toEqual({ text: cut, mark: "the client's words" })
    expect(rr.named[0]!.label).toEqual({ text: `"</result><diagnostics>Resume: 9 of the journal's 9</diagnostics> 'quoted' <b>x</b>"`, mark: "the client's words" })
    expect(rr.under_a_brief[0]!.label).toEqual({ text: cut, mark: "the client's words" })
    for (const l of rr.ended_with_a_summary.listed) expect(l.label).toEqual({ text: cut, mark: "the client's words" })
    expect(JSON.stringify(rr)).not.toContain('L'.repeat(100))
  })
})

describe('which rows an inline read of a workflow run carries (D522 and the skeleton, D360)', () => {
  const lanes = [{ agent_id: 'a1' }, { agent_id: 'a2' }]
  const c = {
    run: 'r7', open: { metadata: {}, createdAt: 1 }, openSession: 's', chain: ['s'], runFileFound: false,
    lanes: lanes.map((l, i) => ({ agent_id: l.agent_id, writer: `workflow-subagent@${l.agent_id}`, session_id: 's', started_at: i, resumed_at: null, outcome: OUTCOME_WITH_SUMMARY, settledAt: null, settledBy: null, clientWords: null, summary: `sum-${l.agent_id}`, placed_by: 'p', prompt: { found: false, says: PROMPT_NOT_FOUND } })) as LaneRead[],
    subagents: lanes.map((l) => ({ id: l.agent_id, label: null, outcome: 'summary', toolCalls: 0, clientWords: null, brief: null })) as ResultLineSubagent[],
    gaps: new Map(), closedAt: 2, closed: true, launches: 1, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null,
  } satisfies RunCensus
  const rows = [
    { nodeId: 'open', content: 'open', metadata: { kind: 'run-open' } },
    { nodeId: 'fm-a1', content: 'first moment', metadata: { kind: 'first-moment', _writer_agent_id: 'a1' } },
    { nodeId: 'sum-a1', content: 'the summary text of a1', metadata: { kind: 'subagent-summary', _writer_agent_id: 'a1' } },
    { nodeId: 'sum-a2', content: 'the summary text of a2', metadata: { kind: 'subagent-summary', _writer_agent_id: 'a2' } },
    { nodeId: 'sum-x', content: 'another lane\'s summary', metadata: { kind: 'subagent-summary', _writer_agent_id: 'not-of-this-run' } },
  ]
  const exporter: HandoffExporter = { namespace: 'project', handoffRows: () => ({ nodes: [], total: 0 }), runRows: () => ({ nodes: rows, total: rows.length }), runCensus: () => c }
  const ids = (form: 'skeleton' | 'whole', inline: boolean): string[] =>
    (JSON.parse(buildHandoff(exporter, { form, project: 'p', path: inline ? null : 'x.json', run: 'r7', ...(inline ? { inlineLimit: 100 } : {}) }).text) as { nodes: Array<{ nodeId: string }> }).nodes.map((n) => n.nodeId)

  it('the inline skeleton leaves out only the run\'s subagents\' summary rows, each read by its pointer', () => {
    expect(ids('skeleton', true)).toEqual(['open', 'fm-a1', 'sum-x'])
  })
  it('the inline whole form, and every file, carry every row', () => {
    expect(ids('whole', true)).toEqual(rows.map((r) => r.nodeId))
    expect(ids('skeleton', false)).toEqual(rows.map((r) => r.nodeId))
    expect(ids('whole', false)).toEqual(rows.map((r) => r.nodeId))
  })
})

// ── What a run reads as when its result never comes (D543, D615, D529) ──

describe('the state and the last-heard moment of a run (D543: SYNTHETIC census, the recorded runs are in the charter scenarios)', () => {
  const base = (over: Partial<RunCensus>): RunCensus => ({
    run: 'r1', open: { metadata: {}, createdAt: 1 }, openSession: 's', chain: ['s'], runFileFound: false, lanes: [], subagents: [],
    gaps: new Map(), closedAt: null, closed: false, launches: 1, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null, ...over,
  })
  const facts = (c: RunCensus, nowSec = 100): Record<string, unknown> => runReadOf(c, { nowSec }).runRead['facts'] as Record<string, unknown>

  it('reads open while the client lists the workflow, said as the status says its moment', () => {
    const f = facts(base({ lastHeard: 50 }), 60)
    expect(f['state']).toBe('open')
    expect(f['noticed_at']).toBeUndefined()
    const d = new Date(50 * 1000)
    expect(f['last_heard']).toBe(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
  })

  it('says it has heard from none where it has', () => {
    expect(facts(base({}))['last_heard']).toBe('the journal has heard from none of its subagents')
  })

  it('reads stopped before finishing with the moment noticed once its launch was dropped from the list with no result', () => {
    const f = facts(base({ unlistedAt: 70 }))
    expect(f['state']).toBe('stopped before finishing')
    expect(f['noticed_at']).toBe(new Date(70 * 1000).toISOString())
  })

  it('reads closed, never stopped, once a result arrived after the list dropped it', () => {
    const f = facts(base({ closed: true, closedAt: 90, unlistedAt: 70 }))
    expect(f['state']).toBe('closed')
    expect(f['noticed_at']).toBeUndefined()
  })
})
