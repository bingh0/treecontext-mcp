/**
 * The journal's check in the field (src/field-check.ts, D570, D656, D571,
 * D574), below the charter: the states the charter's bound rows do not
 * reach and the signs no recording can hold. Payloads are the client's own
 * (recorded, replayed through the installed hooks) wherever a recording
 * holds the case. A sign that is a payload that lost a field (a launch's
 * result with no run id, a default subagent reporting another type) is a
 * recorded payload with that one field changed, handed to the real hook
 * with `runHook`: said where it is, the one place a payload is not the
 * client's, because no recording can hold what a future client does.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedTranscriptPath } from './journal/standins.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { DOOR_EVENT_KIND, readPendingLines, heldEventOfLine, HELD_PENDING_FILE } from '../src/persistence/held-events.js'
import { workflowLaunchOf, taskNotificationOf } from '../src/workflow-runs.js'
import { recordHookGap } from '../src/hooks/gap-ledger.js'
import {
  noteSighting, readFindings, takeNewFindings, findingSentence, findingPacketLine, clientVersionOf, launchWithoutRunId, agentsOfResult,
  scriptNamesAgentType, ASSUMPTION_WORDS, TRANSCRIPT_HEAD_BYTES, type FieldFinding, type ConfigHandle,
} from '../src/field-check.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const V = '2.1.328'
const THREE = 'workflow-3-subagents-2-calls.ndjson'
const EDGES = ['SubagentStart', 'SubagentStop']
const silent = (_l: number, e: Record<string, unknown>): boolean => !EDGES.includes(String(e['hook_event_name']))

const rowsOf = <T = Record<string, unknown>>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const findingsOf = (w: CaptureWorld): FieldFinding[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return readFindings(db as unknown as ConfigHandle) } finally { db.close() }
}
const doctor = (w: CaptureWorld): string => spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }).out
const runsRow = (out: string): string[] => out.split('\n').filter((l) => /^\[(ok|warn|fail|info)\]\s+Workflow runs:/.test(l))
/** The client stamps its version on the first entry of each session's transcript. */
const transcriptWithVersion = (w: CaptureWorld, events: Array<Record<string, unknown>>, version: string): void => {
  const seen = new Set<string>()
  for (const t of events.filter((e) => typeof e['transcript_path'] === 'string')) {
    const path = replayedTranscriptPath(w, t, 'transcript_path')
    if (seen.has(path)) continue
    seen.add(path)
    writeFileSync(path, `${JSON.stringify({ type: 'user', version })}\n`)
  }
}
const launchOf = (events: Array<Record<string, unknown>>): { event: Record<string, unknown>; run: string; task: string } => {
  const event = events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
  const l = workflowLaunchOf(event['tool_name'], event['tool_response'])!
  return { event, run: l.run, task: l.taskId! }
}
const resultOf = (events: Array<Record<string, unknown>>, task: string): Record<string, unknown> =>
  events.find((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === task)!

function memoryConfig(): ConfigHandle & { close(): void } {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  return db as unknown as ConfigHandle & { close(): void }
}

describe('what a finding keeps (library)', () => {
  it('the first sighting keeps its moment and version; the same sighting again is the same finding', () => {
    const db = memoryConfig()
    expect(noteSighting(db, { id: 'launch-run-id', at: 1000, version: '9.9.0', task: 't1' })).toBe(true)
    expect(noteSighting(db, { id: 'launch-run-id', at: 1000, version: '9.9.0', task: 't1' })).toBe(false)
    expect(noteSighting(db, { id: 'launch-run-id', at: 2000, version: '9.9.1', task: 't2' })).toBe(false)
    expect(readFindings(db)).toEqual([{ id: 'launch-run-id', at: 1000, version: '9.9.0', run: null, task: 't1', agents: null, either: false, carriedAt: null }])
  })

  it('a sighting of an earlier moment (an event replayed behind a later one) moves the moment back; it never moves forward', () => {
    const db = memoryConfig()
    noteSighting(db, { id: 'subagent-events', at: 5000, version: '2.1.328', run: 'wf_b', agents: 3 })
    expect(noteSighting(db, { id: 'subagent-events', at: 4000, version: '2.1.327', run: 'wf_a', agents: 2 })).toBe(false)
    expect(readFindings(db)[0]).toMatchObject({ at: 4000, version: '2.1.327', run: 'wf_a' })
    noteSighting(db, { id: 'subagent-events', at: 9000, version: '9', run: 'wf_c', agents: 1 })
    expect(readFindings(db)[0]).toMatchObject({ at: 4000, run: 'wf_a' })
  })

  it('a firm reading outranks an either-reading and keeps the first moment; an either-reading never weakens a firm one', () => {
    const db = memoryConfig()
    noteSighting(db, { id: 'subagent-events', at: 100, version: 'v', run: 'wf_a', either: true })
    expect(findingSentence(readFindings(db)[0]!)).toContain('may be either a workflow that started no subagents or the assumption that')
    noteSighting(db, { id: 'subagent-events', at: 200, version: 'v', run: 'wf_b', agents: 3 })
    expect(readFindings(db)[0]).toMatchObject({ at: 100, either: false, agents: 3 })
    noteSighting(db, { id: 'subagent-events', at: 300, version: 'v', run: 'wf_c', either: true })
    expect(readFindings(db)[0]).toMatchObject({ either: false })
  })

  it('a packet carries a finding once: the next session takes it, the later one finds none', () => {
    const db = memoryConfig()
    noteSighting(db, { id: 'launch-run-id', at: 1000, version: '9.9.0' })
    expect(takeNewFindings(db, 1500).map(findingPacketLine)).toEqual([
      `treecontext: the assumption that the launch's result carries the run's id looks broken, since ${new Date(1_000_000).toISOString()}; \`treecontext doctor\` has the detail.`,
    ])
    expect(takeNewFindings(db, 1600)).toEqual([])
    // carried, and still a finding the doctor and the status say
    expect(readFindings(db)).toHaveLength(1)
    // a new finding is new again
    noteSighting(db, { id: 'default-type', at: 2000, version: '9.9.0', run: 'wf_a' })
    expect(takeNewFindings(db, 2500).map((f) => f.id)).toEqual(['default-type'])
  })

  it('the sentence names the assumption, the moment and the version; a version the client\'s transcript did not name is said so', () => {
    const db = memoryConfig()
    noteSighting(db, { id: 'default-type', at: 86400, version: null, run: 'wf_a' })
    expect(findingSentence(readFindings(db)[0]!)).toBe(`the assumption that ${ASSUMPTION_WORDS['default-type']} looks broken, since 1970-01-02T00:00:00.000Z, on client version unknown (the client's transcript named none)`)
  })

  it('a store with no store_config (below any schema) holds no finding and raises none', () => {
    const db = new DatabaseSync(':memory:') as unknown as ConfigHandle
    expect(readFindings(db)).toEqual([])
    expect(noteSighting(db, { id: 'launch-run-id', at: 1, version: null })).toBe(false)
  })
})

describe('the signs, read from what the client sends', () => {
  it('no recorded launch is a launch with no run id; one whose runId is gone is, and names its task', () => {
    const events = recordedSession(V, THREE)
    const { event } = launchOf(events)
    expect(launchWithoutRunId(event['tool_name'], event['tool_response'])).toBeNull()
    const lost = { ...(event['tool_response'] as Record<string, unknown>) }
    delete lost['runId']
    expect(launchWithoutRunId('Workflow', lost)).toEqual({ task: lost['taskId'] })
    expect(launchWithoutRunId('Workflow', { ...lost, status: 'failed' })).toBeNull()
    expect(launchWithoutRunId('Bash', lost)).toBeNull()
  })

  it('a recorded result says how many subagents it ran and how many replied; a notice that says none says none', () => {
    const events = recordedSession(V, THREE)
    const { task } = launchOf(events)
    expect(agentsOfResult(resultOf(events, task)['prompt'])).toEqual({ count: 3, done: 3 })
    expect(agentsOfResult('<task-notification><status>completed</status></task-notification>')).toEqual({ count: null, done: null })
    expect(agentsOfResult(undefined)).toEqual({ count: null, done: null })
  })

  it('the version is read from the head of a transcript, or is none', () => {
    const w = world()
    openCaptureSandbox(w)
    const file = join(w.proj!, 't.jsonl')
    writeFileSync(file, `${JSON.stringify({ type: 'user', version: '2.1.330' })}\n`)
    expect(clientVersionOf(file)).toBe('2.1.330')
    writeFileSync(file, `${JSON.stringify({ type: 'user' })}\n`)
    expect(clientVersionOf(file)).toBeNull()
    // an entry past the head is not read
    writeFileSync(file, `${'x'.repeat(TRANSCRIPT_HEAD_BYTES + 10)}\n${JSON.stringify({ version: '1.2.3' })}\n`)
    expect(clientVersionOf(file)).toBeNull()
    expect(clientVersionOf(join(w.proj!, 'absent.jsonl'))).toBeNull()
    expect(clientVersionOf(undefined)).toBeNull()
  })

  it('a script that names an agent type for any subagent is no script of default subagents', () => {
    expect(scriptNamesAgentType("agent('x', { label: 'a' })")).toBe(false)
    expect(scriptNamesAgentType("agent('x', { label: 'a', agentType: 'reviewer' })")).toBe(true)
    expect(scriptNamesAgentType(undefined)).toBe(true)
  })
})

describe('a launch with no run id (the hook, derived from a recorded launch)', () => {
  it('raises the finding at the launch\'s own moment on the client\'s version, opens no run, and leaves no gap', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    transcriptWithVersion(w, events, '9.9.0')
    const { event } = launchOf(events)
    const response = { ...(event['tool_response'] as Record<string, unknown>) }
    delete response['runId']
    const before = Date.now() / 1000
    runHook(w, 'post-tool-use', { ...event, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, event, 'transcript_path'), tool_response: response })
    const after = Date.now() / 1000
    const [f] = findingsOf(w)
    expect(findingsOf(w)).toHaveLength(1)
    expect(f).toMatchObject({ id: 'launch-run-id', version: '9.9.0', task: response['taskId'] })
    expect(f!.at).toBeGreaterThanOrEqual(before - 1)
    expect(f!.at).toBeLessThanOrEqual(after + 1)
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM workflow_launches')).toEqual([])
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open'")).toEqual([])
    // the same launch again is the same finding
    runHook(w, 'post-tool-use', { ...event, cwd: w.proj, session_id: w.sessionId, tool_response: response })
    expect(findingsOf(w)).toHaveLength(1)
    // the doctor and the status say it
    const row = runsRow(doctor(w))
    expect(row).toHaveLength(1)
    expect(row[0]).toContain(`the assumption that the launch's result carries the run's id looks broken, since ${new Date(f!.at * 1000).toISOString()}, on client version 9.9.0`)
  }, 120_000)
})

describe('a workflow whose default subagents report another type (derived from a recorded session)', () => {
  it('is said when the script names no agent type and none of the run\'s lanes, waiting for their run or placed, reports the default type', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event, run, task } = launchOf(events)
    const cwd = w.proj!
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    // the launch as recorded: its script names no agent type
    expect(scriptNamesAgentType((event['tool_input'] as Record<string, unknown>)['script'])).toBe(false)
    runHook(w, 'post-tool-use', at(event))
    // the subagents start under a type the client renamed
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStart')) runHook(w, 'subagent-start', { ...at(s), agent_type: 'workflow-agent' })
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE agent_type = 'workflow-agent'")[0]).toEqual({ n: 3 })
    runHook(w, 'user-prompt-submit', at(resultOf(events, task)))
    const [f] = findingsOf(w)
    expect(findingsOf(w)).toHaveLength(1)
    expect(f).toMatchObject({ id: 'default-type', run, task })
    expect(findingSentence(f!)).toContain('a default subagent reports the type "workflow-subagent" looks broken')
  }, 120_000)

  it('is not said when the script names an agent type of its own: a recorded workflow of subagents of the type "reviewer"', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(V, 'workflow-named-agent-type.ndjson'))
    expect(findingsOf(w)).toEqual([])
    expect(runsRow(doctor(w))[0]).toContain('no finding of the check')
  }, 120_000)
})

describe('a result that came with subagents, whatever their placement, is no finding (recorded sessions, replayed whole)', () => {
  it.each([
    ['two workflows at once: lanes whose run is not yet known at their start', V, 'two-workflows-at-once.ndjson'],
    ['a stopped workflow relaunched: a launch unlisted before its result', '2.1.327', 'workflow-stopped-and-relaunched.ndjson'],
    ['a workflow the main agent works beside', V, 'workflow-main-agent-works-alongside.ndjson'],
    ['a workflow run again from a finished run', V, 'workflow-relaunch-of-finished-run.ndjson'],
  ])('%s', async (_n, version, file) => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(version, file))
    expect(findingsOf(w)).toEqual([])
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM workflow_launches').length).toBeGreaterThan(0)
  }, 180_000)
})

describe('a result with no subagent event, in the states earlier units introduced (recorded sessions, replayed without the subagents\' edges)', () => {
  it('after a /clear: the result arriving in the new session is the same finding, from the result\'s moment', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const { run, task } = launchOf(events)
    transcriptWithVersion(w, events, '9.9.0')
    replayRecordedSession(w, events, { lines: silent })
    const [f] = findingsOf(w)
    expect(findingsOf(w)).toHaveLength(1)
    expect(f).toMatchObject({ id: 'subagent-events', run, task, version: '9.9.0', either: false })
    expect(f!.at).toBe(rowsOf<{ ended_at: number }>(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', run)[0]!.ended_at)
  }, 240_000)

  it('a relaunch: the second launch of the run and its result are the same finding, from the first result', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'workflow-relaunch-of-finished-run.ndjson')
    replayRecordedSession(w, events, { lines: silent })
    expect(findingsOf(w)).toHaveLength(1)
    const ended = rowsOf<{ ended_at: number }>(w.dbPath!, 'SELECT ended_at FROM workflow_launches ORDER BY ended_at')
    expect(ended).toHaveLength(2)
    expect(findingsOf(w)[0]!.at).toBe(ended[0]!.ended_at)
  }, 240_000)

  it('a launch the client stopped listing before its result: the finding is raised at the result, and until then the doctor lists the run as stopped', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-and-relaunched.ndjson')
    replayRecordedSession(w, events, { lines: silent })
    // the result of the relaunch arrives with no lane: said once, however many launches
    expect(findingsOf(w).map((f) => f.id)).toEqual(['subagent-events'])
    const unlisted = rowsOf<{ run: string; unlisted_at: number | null; ended_at: number | null }>(w.dbPath!, 'SELECT run, unlisted_at, ended_at FROM workflow_launches')
    expect(unlisted.length).toBeGreaterThanOrEqual(2)
  }, 240_000)

  it('a result that carries no count of the subagents it ran, with no subagent event, may be either; the client\'s own count of none is no finding', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event, task } = launchOf(events)
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    runHook(w, 'post-tool-use', at(event))
    const notice = String(resultOf(events, task)['prompt'])
    // one result as a client that ran no subagent would send it (the client's own count of none)
    const none = notice.replace(/<agent_count>\d+<\/agent_count>/, '<agent_count>0</agent_count>').replace(/<agents_done>\d+<\/agents_done>/, '<agents_done>0</agents_done>')
    expect(none).not.toBe(notice)
    runHook(w, 'user-prompt-submit', { ...at(resultOf(events, task)), prompt: none })
    expect(findingsOf(w)).toEqual([])
    // a notice that names no count: the journal cannot tell, and says it may be either
    const bare = notice.replace(/<usage>[\s\S]*<\/usage>/, '')
    expect(bare).not.toContain('agent_count')
    const again = launchOf(recordedSession(V, 'workflow-2-subagents-no-calls.ndjson'))
    runHook(w, 'post-tool-use', at(again.event))
    const second = resultOf(recordedSession(V, 'workflow-2-subagents-no-calls.ndjson'), again.task)
    runHook(w, 'user-prompt-submit', { ...at(second), prompt: String(second['prompt']).replace(/<usage>[\s\S]*<\/usage>/, '') })
    const [f] = findingsOf(w)
    expect(f).toMatchObject({ id: 'subagent-events', either: true, run: again.run })
    const out = doctor(w)
    expect(runsRow(out)[0]).toContain(`the result may be either a workflow that started no subagents or the assumption that ${ASSUMPTION_WORDS['subagent-events']} looking broken, since ${new Date(f!.at * 1000).toISOString()}`)
  }, 240_000)
})

describe('the packet carries a finding once (the session-start hook)', () => {
  const start = (w: CaptureWorld, source: string): string => {
    const r = runHook(w, 'session-start', { source, hook_event_name: 'SessionStart', session_id: `cc-${source}-${Math.random().toString(16).slice(2, 8)}` })
    const out = JSON.parse(r.stdout) as { hookSpecificOutput?: { additionalContext?: string } }
    return out.hookSpecificOutput?.additionalContext ?? ''
  }

  it('the next session start carries one line, a compact none, a later session none', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    replayRecordedSession(w, events, { lines: silent })
    expect(findingsOf(w)).toHaveLength(1)
    // a compaction is no new session
    expect(start(w, 'compact')).not.toContain('treecontext doctor')
    const first = start(w, 'startup')
    const lines = first.split('\n').filter((l) => l.includes('looks broken'))
    expect(lines).toEqual([`treecontext: the assumption that ${ASSUMPTION_WORDS['subagent-events']} looks broken, since ${new Date(findingsOf(w)[0]!.at * 1000).toISOString()}; \`treecontext doctor\` has the detail.`])
    expect(start(w, 'startup')).not.toContain('looks broken')
    expect(start(w, 'resume')).not.toContain('looks broken')
    // still a finding for the doctor
    expect(findingsOf(w)).toHaveLength(1)
    expect(findingsOf(w)[0]!.carriedAt).not.toBeNull()
  }, 240_000)

  it('the line is outside the clear packet\'s own budget cut, after what it keeps', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(V, THREE), { lines: silent })
    const text = start(w, 'clear')
    // a clear whose predecessor is unknown says so and still carries the line
    expect(text).toContain('looks broken')
  }, 240_000)
})

describe('the upgrade\'s window: a store below this build\'s schema, events waiting and then replayed (recorded session, installed hooks)', () => {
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

  it('the finding carries the moment the result first arrived, not the replay\'s; a second replay of the same lines raises nothing', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    const events = recordedSession(V, THREE)
    transcriptWithVersion(w, events, '9.9.0')
    const { run, task } = launchOf(events)
    const arrived = Date.now() / 1000
    replayRecordedSession(w, events, { lines: silent })
    // the result waited beside the store, the finding not raised yet (nothing could place the run)
    const waiting = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND)
    expect(waiting.length).toBeGreaterThan(0)
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM store_config WHERE key LIKE 'field_finding:%'")).toEqual([])
    const lines = readPendingLines(w.dbPath!)
    // wait, so the replay's own clock is visibly later than the result's
    await new Promise((r) => setTimeout(r, 1500))
    await adoptCaptureStore(w)
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    const drainStarted = Date.now() / 1000
    for (let i = 0; i < 8; i++) await loop.ingestBatch()
    const found = findingsOf(w)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ id: 'subagent-events', run, task, version: '9.9.0' })
    const ended = rowsOf<{ ended_at: number }>(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', run)[0]!.ended_at
    // the moment is the result's own, from before the upgrade ran, never the replay's
    expect(found[0]!.at).toBe(ended)
    expect(found[0]!.at).toBeGreaterThanOrEqual(arrived - 1)
    expect(found[0]!.at).toBeLessThan(drainStarted - 1)
    // the same lines delivered again are known by their ledger ids and raise nothing
    appendFileSync(join(dirname(w.dbPath!), HELD_PENDING_FILE), lines.map((l) => `${l}\n`).join(''))
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(findingsOf(w)).toEqual(found)
  }, 300_000)

  it('a launch with no run id at a store below the schema is raised at once, at its moment, and the replay of the rest changes nothing', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    const events = recordedSession(V, THREE)
    const { event } = launchOf(events)
    const response = { ...(event['tool_response'] as Record<string, unknown>) }
    delete response['runId']
    runHook(w, 'post-tool-use', { ...event, cwd: w.proj, session_id: w.sessionId, tool_response: response })
    const [f] = findingsOf(w)
    expect(f).toMatchObject({ id: 'launch-run-id' })
    await adoptCaptureStore(w)
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(findingsOf(w)).toEqual([f])
  }, 300_000)
})

describe('the doctor\'s one section on workflow runs (D574): what the store can say today', () => {
  it('a store with no workflow run and no finding has no section; a run that finished has one that names none', async () => {
    const w = world()
    await openCaptureWorld(w)
    expect(runsRow(doctor(w))).toEqual([])
  }, 120_000)

  it('names an open run, and a run stopped unfinished once the client\'s list stopped naming it, and a run with a gap in a lane', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-one-name-one-stopped.ndjson')
    // everything but the results: the runs stay open; the lists of the client's background tasks drop one
    const resultLines = new Set(events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null ? [i] : [])))
    replayRecordedSession(w, events, { lines: (l) => !resultLines.has(l) })
    const launches = rowsOf<{ run: string; unlisted_at: number | null; ended_at: number | null }>(w.dbPath!, 'SELECT run, unlisted_at, ended_at FROM workflow_launches ORDER BY launched_at')
    const stopped = launches.filter((l) => l.unlisted_at !== null).map((l) => l.run)
    const open = launches.filter((l) => l.unlisted_at === null && l.ended_at === null).map((l) => l.run)
    // with the results held back, a stop's list that no longer names a workflow leaves it unlisted; the other is still named
    expect(stopped.length + open.length).toBe(launches.length)
    expect(stopped.length).toBeGreaterThan(0)
    // a gap in a lane: a hook's dropped event of one lane's subagent, which
    // the drain writes as a capture-gap row naming it (gap-ledger.ts)
    const lane = rowsOf<{ agent_id: string; workflow_run: string; session_id: string }>(w.dbPath!, "SELECT agent_id, workflow_run, session_id FROM session_registry WHERE workflow_run IS NOT NULL AND agent_id != '' LIMIT 1")[0]!
    recordHookGap(w.dbPath!, { hook: 'subagent-stop', sessionId: lane.session_id, agentId: lane.agent_id, agentType: 'workflow-subagent', at: Date.now() / 1000, error: 'database is locked', lost: 'Its summary was not recorded.' })
    await adoptCaptureStore(w)
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE source_label = 'capture-gap'")).toHaveLength(1)
    const row = runsRow(doctor(w))
    expect(row).toHaveLength(1)
    for (const r of open) expect(row[0]).toContain(r)
    if (stopped.length > 0) expect(row[0]).toContain('stopped unfinished: ')
    expect(row[0]).toContain(`with a gap in a lane: ${lane.workflow_run}`)
  }, 300_000)
})

describe('a run still open (a recorded workflow, replayed up to its result)', () => {
  it('is named as open by the doctor, and is no finding', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { run, task } = launchOf(events)
    const resultLine = events.indexOf(resultOf(events, task))
    replayRecordedSession(w, events, { lines: (l) => l < resultLine })
    const row = runsRow(doctor(w))
    expect(row).toHaveLength(1)
    expect(row[0]).toContain(`open: ${run}`)
    expect(row[0]).not.toContain('stopped unfinished')
    expect(row[0]).not.toContain('finding:')
    expect(row[0]!.startsWith('[ok]')).toBe(true)
  }, 120_000)
})
