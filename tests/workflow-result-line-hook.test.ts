/**
 * The line beside a workflow's result, as the hook emits it (unit 11,
 * src/hooks/workflow-result.ts, src/hooks/user-prompt-submit.ts), in each
 * state the earlier units brought in. Every session here is a recording of
 * Claude Code (tests/fixtures/claude-code-hooks), replayed through the
 * commands install wires; where a test composes an order or a prompt no
 * recording holds, it says so. The composer's own rules are pinned in
 * workflow-result-line.test.ts; here, what the store gives it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, runHook, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS, type ReplayedEvent } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations, maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { workflowLaunchOf, taskNotificationOf, taskNotificationsOf } from '../src/workflow-runs.js'
import { UNAVAILABLE_RESULT_LINE, replayedCountOf } from '../src/hooks/workflow-result.js'
import { legPointerFor } from '../src/hooks/post-tool-use.js'
import { CLIENT_WORDS_MARK } from '../src/subagent-endings.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
const READ = (run: string): string => ` Read the run: treecontext_export with run "${run}"; one subagent's lane: treecontext_export with writer set to its id.`
const HEAD = (run: string, label: string): string => `treecontext: workflow run "${run}" (label "${label}")`

/** The recorded launches of a session, in order. */
const launchesOf = (events: Events): Array<{ run: string; taskId: string; label: string }> =>
  events.flatMap((e) => {
    const l = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
    return l ? [{ run: l.run, taskId: l.taskId!, label: l.label! }] : []
  })
/** The line of each recorded result prompt. */
const resultLines = (events: Events): number[] =>
  events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null ? [i] : []))

/** What the prompt hook added beside a result: its added context, or null
 *  when it printed nothing. */
function addedContext(fired: ReplayedEvent[], line: number): string | null {
  const f = fired.find((x) => x.line === line)
  expect(f, `line ${line} was fired`).toBeDefined()
  expect(f!.hooks).toEqual(['user-prompt-submit'])
  const out = f!.stdout.join('').trim()
  if (out === '') return null
  const parsed = JSON.parse(out) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } }
  expect(Object.keys(parsed)).toEqual(['hookSpecificOutput'])
  expect(Object.keys(parsed.hookSpecificOutput).sort()).toEqual(['additionalContext', 'hookEventName'])
  expect(parsed.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
  return parsed.hookSpecificOutput.additionalContext
}

async function replayed(version: string, file: string, opts: { runFiles?: boolean } = {}): Promise<{ w: CaptureWorld; events: Events; fired: ReplayedEvent[] }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession(version, file)
  if (opts.runFiles !== false && existsSync(join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, '')))) clientRunFilesBeside(w, version, file)
  return { w, events, fired: replayRecordedSession(w, events) }
}

const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...(args as never[])) as T[] } finally { db.close() }
}

describe('the line beside a result (D496, D498 as D642 amends it)', () => {
  it('a run whose every subagent ended with a summary: its name, label, counts and the reading line, no subagent named', async () => {
    const { events, fired } = await replayed('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, 'w3x2')}: 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(wf!.run)}`)
  }, 120_000)

  it('the reading line works: the run reads by its id, and one lane by its subagent\'s agent id as writer', async () => {
    const { w, events } = await replayed('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    await drainStaging(w)
    const [wf] = launchesOf(events)
    const client = await mcpOver(w)
    const run = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: wf!.run } }))
    expect(JSON.stringify(run)).toContain(wf!.run)
    const agent = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_id'])
    const lane = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { writer: agent } }))
    const nodes = (lane['nodes'] ?? []) as Array<{ content: string; metadata: Record<string, unknown> }>
    // Its 2 Bash calls and its summary, every one its own, no other lane's.
    expect(nodes.filter((n) => typeof n.metadata['tool_name'] === 'string')).toHaveLength(2)
    expect(nodes.filter((n) => n.metadata['kind'] === 'subagent-summary')).toHaveLength(1)
    for (const n of nodes) expect(n.metadata['_writer_agent_id']).toBe(agent)
  }, 120_000)

  it('the client\'s result is untouched: the hook adds context and nothing else (no decision, no prompt of its own)', async () => {
    const { events, fired } = await replayed('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [result] = resultLines(events)
    const added = addedContext(fired, result!)
    expect(added).not.toBeNull()
    expect(added).not.toContain(String(events[result!]!['prompt']))
    expect(added!.split('\n')).toHaveLength(1)
    expect([...added!].length).toBeLessThan(3000)
  }, 120_000)

  it('a held reply: a structured reply\'s subagent ended with a summary; the refused and the turn-limited are named, the client\'s words beside the refused', async () => {
    const { events, fired } = await replayed('2.1.327', 'workflow-subagent-endings.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const refused = String(events.find((e) => e['hook_event_name'] === 'StopFailure')!['agent_id'])
    const limited = String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'limited')!['agent_id'])
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, 'mix')}: 8 subagents, 6 ended with a summary, 0 stopped leaving no summary, 2 ended without a stop event; 0 workers apart from them.`
      + ` Worth a look: "${limited}" (label "turn-limited") ended without a stop event, 1 tool call in its lane;`
      + ` "${refused}" (label "bad-model") ended without a stop event, its lane empty, the client stated "model_not_found" (${CLIENT_WORDS_MARK}).${READ(wf!.run)}`)
  }, 120_000)

  it('a subagent that stopped leaving no summary is counted and named apart (the reply that failed validation)', async () => {
    const { events, fired } = await replayed('2.1.327', 'workflow-structured-reply-fails-validation.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const added = addedContext(fired, result!)!
    expect(added).toContain(': 2 subagents, 1 ended with a summary, 1 stopped leaving no summary, 0 ended without a stop event;')
    expect(added).toMatch(/ Worth a look: "a[0-9a-f]+" \(label "[^"]+"\) stopped leaving no summary, (its lane empty|\d+ tool calls? in its lane)\. Read the run/)
    expect(added.endsWith(READ(wf!.run))).toBe(true)
  }, 120_000)
})

describe('the states earlier units brought in', () => {
  it('after a /clear: the result in the new session names the run and when it was opened, before this session\'s /clear', async () => {
    const { w, events, fired } = await replayed('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    // The result lands in the session the /clear began, not the launch's.
    expect(events[result!]!['session_id']).not.toBe(events.find((e) => e['tool_name'] === 'Workflow')!['session_id'])
    const [open] = q<{ at: number }>(w, "SELECT created_at AS at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?", wf!.run)
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, 'sleep-marker-a')}, opened at ${new Date(open!.at * 1000).toISOString()} before this session's /clear: 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(wf!.run)}`)
  }, 120_000)

  it('a relaunch: the client\'s own count of the replayed, and the lanes the relaunch started as the ones that ran', async () => {
    const { events, fired } = await replayed('2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const stopped = String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && !events.some((x) => x['hook_event_name'] === 'SubagentStop' && x['agent_id'] === e['agent_id']))!['agent_id'])
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, 'wrel21')}: 4 subagents, 3 ended with a summary, 0 stopped leaving no summary, 1 ended without a stop event; 0 workers apart from them.`
      + ` Launched 2 times: 2 subagents were replayed and 1 ran. Worth a look: "${stopped}" (label "slow") ended without a stop event, its lane empty.${READ(wf!.run)}`)
  }, 120_000)

  it('a relaunch whose notification states no count: the line says the replayed are not known', async () => {
    const { events, fired } = await replayed('2.1.328', 'workflow-relaunched-twice-none-replayed.ndjson')
    const [result] = resultLines(events)
    expect(replayedCountOf(String(events[result!]!['prompt']))).toBeNull()
    expect(addedContext(fired, result!)).toContain(': 9 subagents, 3 ended with a summary, 0 stopped leaving no summary, 6 ended without a stop event; 0 workers apart from them. Launched 3 times; how many subagents were replayed is not known. Worth a look: ')
  }, 120_000)

  it('a finished run relaunched: two results, each with its own line; the second says all 3 were replayed and none ran', async () => {
    const { events, fired } = await replayed('2.1.328', 'workflow-relaunch-of-finished-run.ndjson')
    const [first, second] = resultLines(events)
    const [wf] = launchesOf(events)
    const counts = ': 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
    expect(addedContext(fired, first!)).toBe(`${HEAD(wf!.run, wf!.label)}${counts}${READ(wf!.run)}`)
    expect(addedContext(fired, second!)).toBe(`${HEAD(wf!.run, wf!.label)}${counts} Launched 2 times: 3 subagents were replayed and 0 ran.${READ(wf!.run)}`)
  }, 120_000)

  it('two workflows at once: the line beside each result counts its own run only, the other\'s subagents neither named nor counted', async () => {
    const { events, fired } = await replayed('2.1.328', 'two-workflows-at-once.ndjson')
    const [a, b] = launchesOf(events)
    const [rb, ra] = resultLines(events)
    expect(taskNotificationOf(events[rb!]!['prompt'])!.taskId).toBe(b!.taskId)
    expect(addedContext(fired, rb!)).toBe(`${HEAD(b!.run, b!.label)}: 2 subagents, 2 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(b!.run)}`)
    expect(addedContext(fired, ra!)).toBe(`${HEAD(a!.run, a!.label)}: 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(a!.run)}`)
  }, 120_000)

  it('a lane whose run is not yet known when the result arrives is counted apart, outside the run\'s total (no run file to rule it out)', async () => {
    // COMPOSED, said as such (workflow-placement.test.ts R2's session, with
    // no run file beside it): workflow-1-subagent-1-call.ndjson (2.1.328),
    // and while its workflow runs, the foreground Agent-tool subagent the
    // client refused (2.1.327 agent-tool-failures-and-turn-limits.ndjson:
    // its start, its failure and the Agent call's failure, which names no
    // agent), every payload the client's own under the host's session.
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
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, wf!.label)}: 1 subagent, 1 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.`
      + ` Lanes with their run not yet known, which may be this run's: 1.${READ(wf!.run)}`)
  }, 120_000)

  it('a run the client\'s list dropped before its result: the result still gets its line, its lanes as they read', async () => {
    // COMPOSED, said as such: workflow-launch-and-result.ndjson (2.1.327),
    // whose Stop after the result lists no background task, fired before
    // the result instead, as a list taken after the task ended and before
    // its notification was delivered would be.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-launch-and-result.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const stop = events.findIndex((e, i) => i > result! && e['hook_event_name'] === 'Stop')
    expect(events[stop]!['background_tasks']).toEqual([])
    replayRecordedSession(w, events, { lines: (l) => l < result! })
    replayRecordedSession(w, events, { lines: (l) => l === stop })
    expect(q(w, 'SELECT 1 FROM workflow_launches WHERE task_id = ? AND unlisted_at IS NOT NULL', wf!.taskId)).toHaveLength(1)
    const fired = replayRecordedSession(w, events, { lines: (l) => l === result })
    expect(addedContext(fired, result!)).toBe(`${HEAD(wf!.run, 'pilot')}: 2 subagents, 2 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(wf!.run)}`)
  }, 120_000)

  it('two results in one prompt: one line for each, in the prompt\'s order', async () => {
    // COMPOSED, said as such: no recording holds two notifications in one
    // prompt. two-workflows-at-once.ndjson (2.1.328) fired whole but its
    // two result prompts, then ONE prompt whose text is the two recorded
    // notifications, A's then B's, sent to the prompt hook directly.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const [a, b] = launchesOf(events)
    const [rb, ra] = resultLines(events)
    replayRecordedSession(w, events, { lines: (l) => l !== rb && l !== ra })
    const prompt = `${String(events[ra!]!['prompt'])}\n${String(events[rb!]!['prompt'])}`
    expect(taskNotificationsOf(prompt).map((r) => r.done.taskId)).toEqual([a!.taskId, b!.taskId])
    const r = runHook(w, 'user-prompt-submit', { session_id: String(events[ra!]!['session_id']), prompt, hook_event_name: 'UserPromptSubmit' })
    const added = (JSON.parse(r.stdout.trim()) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
    expect(added.split('\n')).toEqual([
      `${HEAD(a!.run, a!.label)}: 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(a!.run)}`,
      `${HEAD(b!.run, b!.label)}: 2 subagents, 2 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.${READ(b!.run)}`,
    ])
  }, 120_000)

  it('a briefed leg the Agent tool ran in the background gets its pointer beside its late return (D535)', async () => {
    // COMPOSED, said as such: the brief is the developer's, written through
    // the library before the recorded session (agent-tool-background-return,
    // 2.1.327, a background subagent of type general-purpose) is fired; no
    // recording holds a briefed background leg.
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('find the callers', { run: 'r1', key: 'login-form', role: 'general-purpose', by: 'main' })
    const events = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
    const [result] = resultLines(events)
    const agent = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_id'])
    const fired = replayRecordedSession(w, events, { lines: (l) => l <= result! })
    const added = addedContext(fired, result!)
    const [summary] = q<{ id: string; writer: string }>(w, "SELECT node_id AS id, json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)
    expect(summary).toBeDefined()
    // The same line the Agent tool's own result carries for a leg it ran in
    // the foreground (D330), naming the summary row, its writer and the
    // run. (It names no key: the summary row carries none, as for a
    // foreground leg; D369's scenario asks for the key, held open.)
    expect(added).toBe(legPointerFor(w.dbPath!, String(events[result!]!['session_id']), agent))
    expect(added).toContain(summary!.id)
    expect(added).toContain(`writer "${summary!.writer}", run "r1"`)
  }, 120_000)

  it('a workflow subagent registered under its role\'s brief is named with the brief\'s run and key, though it ended with a summary', async () => {
    // COMPOSED, said as such: the developer's brief for the role "reviewer",
    // written through the library, then workflow-named-agent-type (2.1.328:
    // 2 subagents of the custom type "reviewer") fired whole.
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'r2', key: 'login-form', role: 'reviewer', by: 'main' })
    clientRunFilesBeside(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const [result] = resultLines(events)
    const fired = replayRecordedSession(w, events)
    const added = addedContext(fired, result!)!
    expect(added).toContain(': 2 subagents, 2 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event;')
    expect(added.match(/ended with a summary, (its lane empty|\d+ tool calls? in its lane), under the brief of the run "r2" and the key "login-form", writing no checkpoint there/g)).toHaveLength(2)
  }, 120_000)

  it('a background Agent-tool subagent\'s notification gets no workflow line', async () => {
    const { events, fired } = await replayed('2.1.327', 'agent-tool-background-return.ndjson')
    const [result] = resultLines(events)
    expect(addedContext(fired, result!)).toBeNull()
  }, 120_000)

  it('the journal unavailable when the result arrives (a store a newer build migrated): the line says only that, no counts; a gap says the close was lost', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [result] = resultLines(events)
    replayRecordedSession(w, events, { lines: (l) => l < result! })
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.exec(`PRAGMA user_version = ${maxSupportedVersion + 1}`) } finally { raw.close() }
    const fired = replayRecordedSession(w, events, { lines: (l) => l === result })
    expect(addedContext(fired, result!)).toBe(UNAVAILABLE_RESULT_LINE)
    expect(UNAVAILABLE_RESULT_LINE).toBe('treecontext: the journal is unavailable; treecontext doctor says why.')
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
  it('a result that arrives while the run\'s events wait: the unavailable line then; once replayed, the run closed, no gap', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const [wf] = launchesOf(events)
    const [result] = resultLines(events)
    const fired = replayRecordedSession(w, events)
    expect(addedContext(fired, result!)).toBe(UNAVAILABLE_RESULT_LINE)
    await adoptCaptureStore(w)
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    for (let i = 0; i < 6; i++) await loop.ingestBatch()
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", wf!.run)).toHaveLength(1)
    // A clean replay leaves no gap: the agent was told the journal was
    // unavailable when the result arrived (choice 14).
    const gaps = q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").map((r) => decodeContent(r.content))
    expect(gaps).toEqual([])
  }, 300_000)
})
