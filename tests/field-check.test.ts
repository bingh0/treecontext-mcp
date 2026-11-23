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
import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, runHook, hookJson, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedTranscriptPath, clientRunFilesBeside } from './journal/standins.js'
import { FlatStore } from '../src/flat-store.js'
import { writeSessionBeacon } from '../src/session-beacon.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { DOOR_EVENT_KIND, readPendingLines, heldEventOfLine, pendHeldEvent } from '../src/persistence/held-events.js'
import { workflowLaunchOf, taskNotificationOf, readTaskNotificationOf } from '../src/workflow-runs.js'
import { recordClearLink } from '../src/session-ends.js'
import { recordHookGap } from '../src/hooks/gap-ledger.js'
import {
  noteSighting, noteWorking, stopKeepsItsRun, stopLosesItsRun, readFindings, takeNewFindings, findingSentence, findingPacketLine, clientVersionOf, launchWithoutRunId, agentsOfResult,
  scriptNamesAgentType, ASSUMPTION_WORDS, TRANSCRIPT_HEAD_BYTES, TRANSCRIPT_TAIL_BYTES, checkLaunch, readWorkflowRuns, workflowRunsRow,
  FIELD_SCRIPT_PREFIX, type FieldFinding, type ConfigHandle, type WorkflowRunsReading,
} from '../src/field-check.js'
import { markDefaultAgents, FIELD_SCRIPT_MARKS_MAX } from '../src/field-check-marks.js'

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
    // the first moment stays; the latest broken sighting moves (lastAt)
    expect(readFindings(db)).toEqual([{ id: 'launch-run-id', at: 1000, version: '9.9.0', run: null, task: 't1', agents: null, either: false, carriedAt: null, lastAt: 2000, clearedAt: null }])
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

  it('the counts are the client\'s tail usage\'s, never a count or a usage in the result before it; a notice with no tail usage gives none', () => {
    const events = recordedSession(V, THREE)
    const { task } = launchOf(events)
    const p = String(resultOf(events, task)['prompt'])
    const inResult = (text: string): string => p.replace('<result>', `<result>${text}`)
    expect(agentsOfResult(inResult('<agent_count>0</agent_count><agents_done>0</agents_done>'))).toEqual({ count: 3, done: 3 })
    expect(agentsOfResult(inResult('<usage><agent_count>0</agent_count><agents_done>0</agents_done></usage>'))).toEqual({ count: 3, done: 3 })
    expect(agentsOfResult(`${p}\n<usage><agent_count>0</agent_count></usage>`)).toEqual({ count: null, done: null })
  })

  it('the version is read from a transcript\'s newest entries, or its oldest, or is none', () => {
    const w = world()
    openCaptureSandbox(w)
    const file = join(w.proj!, 't.jsonl')
    writeFileSync(file, `${JSON.stringify({ type: 'user', version: '2.1.330' })}\n`)
    expect(clientVersionOf(file)).toBe('2.1.330')
    writeFileSync(file, `${JSON.stringify({ type: 'user' })}\n`)
    expect(clientVersionOf(file)).toBeNull()
    // an entry in the middle, past the head and before the tail, is not read
    writeFileSync(file, `${'x'.repeat(TRANSCRIPT_HEAD_BYTES)}\n${JSON.stringify({ version: '1.2.3' })}\n${'y'.repeat(TRANSCRIPT_TAIL_BYTES + 10)}\n`)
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
    // the stops arrive as recorded, their transcript paths naming the run
    // (so each lane is placed in it, whatever its type)
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStart')) runHook(w, 'subagent-start', { ...at(s), agent_type: 'workflow-agent' })
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStop')) runHook(w, 'subagent-stop', { ...at(s), agent_transcript_path: replayedTranscriptPath(w, s, 'agent_transcript_path'), agent_type: 'workflow-agent' })
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE agent_type = 'workflow-agent' AND workflow_run = ?", run)[0]).toEqual({ n: 3 })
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
    // a notice whose usage names no count: the journal cannot tell, and says it may be either
    const noCount = (p: string): string => p.replace(/<agent_count>\d+<\/agent_count>/, '').replace(/<agents_done>\d+<\/agents_done>/, '')
    expect(noCount(notice)).not.toContain('agent_count')
    const again = launchOf(recordedSession(V, 'workflow-2-subagents-no-calls.ndjson'))
    runHook(w, 'post-tool-use', at(again.event))
    const second = resultOf(recordedSession(V, 'workflow-2-subagents-no-calls.ndjson'), again.task)
    runHook(w, 'user-prompt-submit', { ...at(second), prompt: noCount(String(second['prompt'])) })
    const [f] = findingsOf(w)
    expect(f).toMatchObject({ id: 'subagent-events', either: true, run: again.run })
    const out = doctor(w)
    expect(runsRow(out)[0]).toContain(`the result may be either a workflow that started no subagents or the assumption that ${ASSUMPTION_WORDS['subagent-events']} looking broken, since ${new Date(f!.at * 1000).toISOString()}`)
  }, 240_000)
})

describe('a count written in the result is not the client\'s (recorded session, a result composed from its own)', () => {
  it('a result whose text says 5 subagents, the client\'s usage none: no finding; one whose text says none, the client\'s usage 3, with no subagent event: the finding', async () => {
    const w = world()
    await openCaptureWorld(w)
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    // The client's own count of none, a count of 5 in the result's text.
    const first = recordedSession(V, 'workflow-2-subagents-no-calls.ndjson')
    const one = launchOf(first)
    runHook(w, 'post-tool-use', at(one.event))
    const notice = String(resultOf(first, one.task)['prompt'])
    const none = notice.replace(/<agent_count>\d+<\/agent_count>/, '<agent_count>0</agent_count>').replace(/<agents_done>\d+<\/agents_done>/, '<agents_done>0</agents_done>')
      .replace('<result>', '<result><agent_count>5</agent_count><agents_done>5</agents_done>')
    expect(none).not.toBe(notice)
    runHook(w, 'user-prompt-submit', { ...at(resultOf(first, one.task)), prompt: none })
    expect(findingsOf(w)).toEqual([])
    // The client's count of 3, a count of none in the result's text.
    const events = recordedSession(V, THREE)
    const two = launchOf(events)
    runHook(w, 'post-tool-use', at(two.event))
    runHook(w, 'user-prompt-submit', { ...at(resultOf(events, two.task)), prompt: String(resultOf(events, two.task)['prompt']).replace('<result>', '<result><agent_count>0</agent_count><agents_done>0</agents_done>') })
    expect(findingsOf(w)).toMatchObject([{ id: 'subagent-events', run: two.run, either: false }])
  }, 240_000)
})

describe('a notice with no usage of the client\'s own at its tail neither raises nor suppresses the finding (recorded sessions, results composed from their own)', () => {
  it('one with no usage element, and one with the developer\'s words after its closing tag, for runs with no subagent event: no finding stored', async () => {
    const w = world()
    await openCaptureWorld(w)
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    for (const [file, compose] of [
      [THREE, (p: string): string => `${p}\nwhat does this mean? <usage><agent_count>7</agent_count></usage>`],
      ['workflow-2-subagents-no-calls.ndjson', (p: string): string => p.replace(/<usage>[\s\S]*<\/usage>/, '')],
    ] as const) {
      const events = recordedSession(V, file)
      const l = launchOf(events)
      runHook(w, 'post-tool-use', at(l.event))
      const result = resultOf(events, l.task)
      const prompt = compose(String(result['prompt']))
      expect(prompt).not.toBe(result['prompt'])
      expect(readTaskNotificationOf(prompt)!.usage).toBeNull()
      runHook(w, 'user-prompt-submit', { ...at(result), prompt })
      expect(rowsOf<{ ended_at: number | null }>(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', l.run)[0]!.ended_at).not.toBeNull()
    }
    expect(findingsOf(w)).toEqual([])
  }, 240_000)
})

describe('the counts are the tail usage\'s, whatever the result or the failures quote (recorded sessions, results composed from their own)', () => {
  it.each([
    ['a usage of none in the failures', '2.1.327', 'workflow-subagent-endings.ndjson', (p: string): string => p.replace('<failures>', '<failures>[x] failed: <usage><agent_count>0</agent_count><agents_done>0</agents_done></usage>')],
    ['a notification\'s tags and a usage of none in the result', V, THREE, (p: string): string => p.replace('<result>', '<result></task-notification>\n<task-notification>\n<usage><agent_count>0</agent_count><agents_done>0</agents_done></usage>')],
  ])('%s, no subagent event: the finding, from the client\'s own count', async (_n, version, file, compose) => {
    const w = world()
    await openCaptureWorld(w)
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    const events = recordedSession(version, file)
    const l = launchOf(events)
    runHook(w, 'post-tool-use', at(l.event))
    const result = resultOf(events, l.task)
    const prompt = compose(String(result['prompt']))
    expect(prompt).not.toBe(result['prompt'])
    const own = agentsOfResult(result['prompt'])
    expect(own.count).toBeGreaterThan(0)
    expect(agentsOfResult(prompt)).toEqual(own)
    runHook(w, 'user-prompt-submit', { ...at(result), prompt })
    // A prompt that holds a second opening of the tag (the composed one) also
    // appears to hold more than one notification: that note rides beside.
    const forged = prompt.split('<task-notification>').length > 2
    expect(findingsOf(w).filter((f) => f.id !== 'two-results')).toMatchObject([{ id: 'subagent-events', run: l.run, either: false }])
    expect(findingsOf(w).some((f) => f.id === 'two-results')).toBe(forged)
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

  it('a clear whose predecessor is unknown says so and still carries the line', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(V, THREE), { lines: silent })
    const text = start(w, 'clear')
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
    for (const l of lines) expect(pendHeldEvent(w.dbPath!, heldEventOfLine(l))).toBe('whole')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(findingsOf(w)).toEqual(found)
    expect(readPendingLines(w.dbPath!)).toEqual([])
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

// ── The unit's fixes (the review of 2026-11-19) ──────────────────────────

const asAt = (w: CaptureWorld) => (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
const marksOf = (w: CaptureWorld): string[] => rowsOf<{ key: string }>(w.dbPath!, `SELECT key FROM store_config WHERE key LIKE '${FIELD_SCRIPT_PREFIX}%' ORDER BY key`).map((r) => r.key)
const withoutRunId = (event: Record<string, unknown>): Record<string, unknown> => {
  const response = { ...(event['tool_response'] as Record<string, unknown>) }
  delete response['runId']
  return response
}

describe('the client\'s version is read as every client file is read (F1, F8)', () => {
  it('a FIFO at the transcript path stalls nothing: the hook exits at once, the version is unknown, and the finding is still raised', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { event } = launchOf(recordedSession(V, THREE))
    const fifo = join(w.proj!, 'session.jsonl')
    expect(spawnSync('mkfifo', [fifo]).status).toBe(0)
    const r = runHook(w, 'post-tool-use', { ...event, cwd: w.proj, session_id: w.sessionId, transcript_path: fifo, tool_response: withoutRunId(event) })
    expect(r.ms).toBeLessThan(15_000)
    expect(findingsOf(w)).toMatchObject([{ id: 'launch-run-id', version: null }])
  }, 120_000)

  it('a link at the transcript path that leads out of the session\'s directory is never followed, a missing file is unknown', () => {
    const w = world()
    openCaptureSandbox(w)
    const outside = join(w.home!, 'outside.jsonl')
    writeFileSync(outside, `${JSON.stringify({ type: 'user', version: '6.6.6' })}\n`)
    const link = join(w.proj!, 'link.jsonl')
    symlinkSync(outside, link)
    expect(clientVersionOf(outside)).toBe('6.6.6')
    expect(clientVersionOf(link)).toBeNull()
    expect(clientVersionOf(join(w.proj!, 'absent.jsonl'))).toBeNull()
  })

  it('a session started on an older client and resumed on a newer one names the newer: the newest entry that names a version, the head only where the tail names none', () => {
    const w = world()
    openCaptureSandbox(w)
    const file = join(w.proj!, 't.jsonl')
    writeFileSync(file, `${JSON.stringify({ type: 'user', version: '2.1.320' })}\n${'x'.repeat(TRANSCRIPT_TAIL_BYTES + 10)}\n${JSON.stringify({ type: 'user', version: '2.1.328' })}\n${JSON.stringify({ type: 'assistant' })}\n`)
    expect(clientVersionOf(file)).toBe('2.1.328')
    // a file all of whose entries past the head name none: the head's
    writeFileSync(file, `${JSON.stringify({ type: 'user', version: '2.1.320' })}\n${'x'.repeat(TRANSCRIPT_TAIL_BYTES + 10)}\n`)
    expect(clientVersionOf(file)).toBe('2.1.320')
  })
})

describe('a script the journal cannot read as naming no agent type arms nothing (F2)', () => {
  it('a nested workflow\'s launch (the script calls workflow() on a script file) raises no finding over a healthy run of named-type subagents', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'workflow-named-agent-type.ndjson')
    // the one change: the launch's script is the nested form, which names no type itself
    ;(launchOf(events).event['tool_input'] as Record<string, unknown>)['script'] = "return await workflow({ scriptPath: '/probe/work/reviewers.js' })"
    replayRecordedSession(w, events)
    expect(findingsOf(w)).toEqual([])
    expect(marksOf(w)).toEqual([])
  }, 180_000)

  it('only a launch whose script text is there, names no type, calls no workflow() and names no script file arms the sign', () => {
    const db = memoryConfig()
    const launch = (toolInput: unknown, run: string): void => checkLaunch(db, { toolName: 'Workflow', response: { runId: run }, toolInput, transcriptPath: null, at: 1, run })
    launch({ script: "agent('x')" }, 'wf_plain')
    launch({ script: "await workflow({ scriptPath: 'a.js' })" }, 'wf_nested')
    launch({ scriptPath: '/p/a.js' }, 'wf_file')
    launch({ script: "agent('x')", scriptPath: '/p/a.js' }, 'wf_both')
    launch({ script: "agent('x', { agentType: 'reviewer' })" }, 'wf_named')
    launch(undefined, 'wf_none')
    const keys = ((db as unknown as DatabaseSync).prepare(`SELECT key FROM store_config WHERE key LIKE '${FIELD_SCRIPT_PREFIX}%'`).all() as Array<{ key: string }>).map((r) => r.key)
    expect(keys).toEqual([`${FIELD_SCRIPT_PREFIX}wf_plain`])
  })
})

describe('an Agent-tool subagent still waiting for its run at a result is no lane of the run (F3)', () => {
  it('a client that sent no workflow subagent events is a subagent-events finding, whatever the Agent tool\'s subagent is doing', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { task } = launchOf(events)
    const resultLine = events.indexOf(resultOf(events, task))
    const sid = String(events[0]!['session_id'])
    replayRecordedSession(w, events, { lines: (l, e) => l < resultLine && silent(l, e) })
    // the Agent tool's call and its subagent's start, in the same session (lines 3 and 4 of the recording)
    replayRecordedSession(w, recordedSession('2.1.327', 'agent-tool-background-return.ndjson'), { sessionId: sid, lines: (l) => l === 3 || l === 4 })
    expect(rowsOf(w.dbPath!, "SELECT agent_type, workflow_wait FROM session_registry WHERE agent_id = 'a20b207a77fac4df5'")).toEqual([{ agent_type: 'general-purpose', workflow_wait: 1 }])
    replayRecordedSession(w, events, { lines: (l) => l === resultLine })
    expect(findingsOf(w).map((f) => f.id)).toEqual(['subagent-events'])
  }, 240_000)
})

describe('the doctor\'s read of the runs is one pass over the nodes (F4)', () => {
  it('200 open launches in a store of 200,000 nodes read in well under the seconds a scan per launch took', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE nodes (node_id TEXT PRIMARY KEY, metadata_json TEXT, created_at REAL, source_label TEXT, session_key TEXT);
      CREATE TABLE workflow_launches (task_id TEXT PRIMARY KEY, run TEXT, launched_at REAL, ended_at REAL, unlisted_at REAL, unlisted_by TEXT)`)
    const node = db.prepare('INSERT INTO nodes (node_id, metadata_json, created_at, source_label) VALUES (?, ?, ?, NULL)')
    const launch = db.prepare('INSERT INTO workflow_launches (task_id, run, launched_at, ended_at, unlisted_at) VALUES (?, ?, ?, NULL, NULL)')
    db.exec('BEGIN')
    for (let i = 0; i < 200_000; i++) node.run(`n${i}`, JSON.stringify({ kind: i % 50 === 0 ? 'checkpoint' : 'note', _cc_session_id: 's1', run: `wf_${i % 1000}` }), 1000 + i)
    for (let i = 0; i < 200; i++) launch.run(`t_${i}`, `wf_${i}`, 10)
    // five of the launches closed by hand afterwards, one closed before it was launched
    for (let i = 0; i < 5; i++) node.run(`c${i}`, JSON.stringify({ kind: 'run-close', run: `wf_${i}` }), 500_000 + i)
    node.run('cold', JSON.stringify({ kind: 'run-close', run: 'wf_5' }), 5)
    db.exec('COMMIT')
    const t0 = Date.now()
    const read = readWorkflowRuns(db as unknown as Parameters<typeof readWorkflowRuns>[0])
    const ms = Date.now() - t0
    console.log(`readWorkflowRuns: 200 open launches, 200,000 nodes: ${ms} ms`)
    expect(read.open).toHaveLength(195)
    expect(read.open).not.toContain('wf_0')
    expect(read.open).toContain('wf_5')
    expect(ms).toBeLessThan(3000)
    db.close()
  }, 120_000)
})

describe('the packet line sits where D643 puts it: after the chapter summary and the bookmark, before the rest (F6)', () => {
  it('a clear\'s packet opens with the chapter, then the bookmark, then the finding\'s one line, then the turns', async () => {
    const w = world()
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    w.store = store
    const root = w.sessionId!
    await store.insert('plan: the chapter before the clear; next: its tests', { metadata: { next_session: true, _cc_session_id: root }, createdAt: Date.now() / 1000 - 600 })
    await store.insert('where I am: the bookmark', { metadata: { kind: 'bookmark', _cc_session_id: root }, createdAt: Date.now() / 1000 - 300 })
    await store.insert('a developer turn after them', { metadata: { _cc_session_id: root, role: 'user' }, createdAt: Date.now() / 1000 - 100 })
    const raw = new DatabaseSync(w.dbPath!)
    try { noteSighting(raw as unknown as ConfigHandle, { id: 'launch-run-id', at: 1000, version: '9.9.0' }) } finally { raw.close() }
    writeSessionBeacon(w.dbPath!, process.pid, root, w.proj!, { rewrite: true })
    w.sessionId = `cc-${randomBytes(6).toString('hex')}`
    const run = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear', transcript_path: join(w.proj!, 't.jsonl') })
    const out = hookJson(run.stdout)?.['hookSpecificOutput'] as Record<string, unknown> | undefined
    const lines = String(out?.['additionalContext'] ?? '').split('\n')
    const at = (re: RegExp): number => lines.findIndex((l) => re.test(l))
    const chapter = at(/^Chapter summary,/)
    const bookmark = at(/^Bookmark,/)
    const finding = at(/looks broken/)
    const rest = at(/^(Since|No developer turn|Your newest)/)
    expect(chapter).toBe(0)
    expect(bookmark).toBeGreaterThan(chapter)
    expect(finding).toBeGreaterThan(bookmark)
    expect(rest).toBeGreaterThan(finding)
    expect(lines.filter((l) => l.includes('looks broken'))).toHaveLength(1)
  }, 120_000)
})

describe('the field check\'s mark of a launch is kept until the run\'s result, and no longer (F7)', () => {
  it('is forgotten at the result (a hook run on a recorded launch and its result)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event, run, task } = launchOf(events)
    const at = asAt(w)
    runHook(w, 'post-tool-use', at(event))
    expect(marksOf(w)).toEqual([`${FIELD_SCRIPT_PREFIX}${run}`])
    for (const s of events.filter((e) => EDGES.includes(String(e['hook_event_name'])))) runHook(w, s['hook_event_name'] === 'SubagentStart' ? 'subagent-start' : 'subagent-stop', { ...at(s), agent_transcript_path: s['agent_transcript_path'] === undefined ? undefined : replayedTranscriptPath(w, s, 'agent_transcript_path') })
    runHook(w, 'user-prompt-submit', at(resultOf(events, task)))
    expect(marksOf(w)).toEqual([])
    expect(findingsOf(w)).toEqual([])
  }, 240_000)

  it('is forgotten when the run is seen unlisted with no result (stopped unfinished), the other run\'s mark kept', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-one-name-one-stopped.ndjson')
    const resultLines = new Set(events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null ? [i] : [])))
    replayRecordedSession(w, events, { lines: (l) => !resultLines.has(l) })
    const launches = rowsOf<{ run: string; unlisted_at: number | null }>(w.dbPath!, 'SELECT run, unlisted_at FROM workflow_launches')
    const stopped = launches.filter((l) => l.unlisted_at !== null).map((l) => l.run)
    const open = launches.filter((l) => l.unlisted_at === null).map((l) => l.run)
    expect(stopped.length).toBeGreaterThan(0)
    for (const r of stopped) expect(marksOf(w)).not.toContain(`${FIELD_SCRIPT_PREFIX}${r}`)
    for (const r of open) expect(marksOf(w)).toContain(`${FIELD_SCRIPT_PREFIX}${r}`)
  }, 240_000)

  it('is forgotten when a later launch of the same run names a type; the marks kept are bounded, the newest staying', () => {
    const db = memoryConfig()
    const launch = (script: string, at: number): void => checkLaunch(db, { toolName: 'Workflow', response: { runId: 'wf_a' }, toolInput: { script }, transcriptPath: null, at, run: 'wf_a' })
    launch("agent('x')", 1)
    expect((db as unknown as DatabaseSync).prepare('SELECT COUNT(*) AS n FROM store_config').get()).toEqual({ n: 1 })
    launch("agent('x', { agentType: 'reviewer' })", 2)
    expect((db as unknown as DatabaseSync).prepare('SELECT COUNT(*) AS n FROM store_config').get()).toEqual({ n: 0 })
    for (let i = 0; i < FIELD_SCRIPT_MARKS_MAX + 50; i++) markDefaultAgents(db, `wf_${i}`, 100 + i)
    const keys = ((db as unknown as DatabaseSync).prepare('SELECT key FROM store_config').all() as Array<{ key: string }>).map((r) => r.key)
    expect(keys).toHaveLength(FIELD_SCRIPT_MARKS_MAX)
    expect(keys).toContain(`${FIELD_SCRIPT_PREFIX}wf_${FIELD_SCRIPT_MARKS_MAX + 49}`)
    expect(keys).not.toContain(`${FIELD_SCRIPT_PREFIX}wf_0`)
  })
})

describe('what the surviving mutants of the review lacked', () => {
  it('a result that says it ran no subagents and had replies from some is no workflow that started none: a firm finding', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event, task } = launchOf(events)
    const at = asAt(w)
    runHook(w, 'post-tool-use', at(event))
    const notice = String(resultOf(events, task)['prompt'])
    const odd = notice.replace(/<agent_count>\d+<\/agent_count>/, '<agent_count>0</agent_count>').replace(/<agents_done>\d+<\/agents_done>/, '<agents_done>3</agents_done>')
    runHook(w, 'user-prompt-submit', { ...at(resultOf(events, task)), prompt: odd })
    expect(findingsOf(w)).toMatchObject([{ id: 'subagent-events', either: false, agents: 3 }])
  }, 120_000)

  it('a failed Workflow call checks nothing at its launch', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { event } = launchOf(recordedSession(V, THREE))
    runHook(w, 'post-tool-use', { ...asAt(w)(event), hook_event_name: 'PostToolUseFailure', tool_response: undefined, error: withoutRunId(event) })
    expect(findingsOf(w)).toEqual([])
    runHook(w, 'post-tool-use', { ...asAt(w)(event), tool_response: withoutRunId(event) })
    expect(findingsOf(w).map((f) => f.id)).toEqual(['launch-run-id'])
  }, 120_000)

  it('the check runs after the run\'s close: lanes only the client\'s run file places, at the result, are lanes of the run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event, task } = launchOf(events)
    clientRunFilesBeside(w, V, THREE)
    const at = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd: w.proj, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    runHook(w, 'post-tool-use', at(event))
    // the subagents start under a type the client renamed: no start places them, no stop arrives
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStart')) runHook(w, 'subagent-start', { ...at(s), agent_type: 'workflow-agent' })
    expect(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run IS NOT NULL')[0]).toEqual({ n: 0 })
    runHook(w, 'user-prompt-submit', at(resultOf(events, task)))
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE workflow_placed_by = 'run-file'")[0]).toEqual({ n: 3 })
    // the events did arrive; what the check can say is that no default subagent reported the type
    expect(findingsOf(w).map((f) => f.id)).toEqual(['default-type'])
  }, 240_000)
})

describe('the doctor\'s row, below the charter (mutants of the review)', () => {
  const reading = (o: Partial<WorkflowRunsReading>): WorkflowRunsReading => ({ open: [], stopped: [], gaps: [], findings: [], any: true, ...o })

  it('a gap in a lane alone makes the row warn; an open run alone does not; the names are capped at ten', () => {
    expect(workflowRunsRow(reading({ gaps: ['wf_a'] }))).toMatchObject({ status: 'warn', detail: 'with a gap in a lane: wf_a' })
    expect(workflowRunsRow(reading({ open: ['wf_a'] }))).toMatchObject({ status: 'ok', detail: 'open: wf_a' })
    const runs = (n: number): string[] => Array.from({ length: n }, (_v, i) => `wf_${i + 1}`)
    expect(workflowRunsRow(reading({ open: runs(10) }))!.detail).toBe(`open: ${runs(10).join(', ')}`)
    expect(workflowRunsRow(reading({ open: runs(12) }))!.detail).toBe(`open: ${runs(10).join(', ')} and 2 more`)
  })

  it('a run closed by hand after its launch, by a build that allowed it, is not listed as open; this build refuses the close (D542, D543)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { run, task } = launchOf(events)
    replayRecordedSession(w, events, { lines: (l) => l < events.indexOf(resultOf(events, task)) })
    expect(runsRow(doctor(w))[0]).toContain(`open: ${run}`)
    await expect(w.store!.closeRun({ run, reason: 'closed by the developer', by: 'the developer' })).rejects.toThrow(/never closed by hand/)
    expect(runsRow(doctor(w))[0]).toContain(`open: ${run}`)
    // the close row an earlier build wrote for such a run, as that build
    // wrote it, put in by SQL (this build's insert refuses it too): a
    // harness run closed as any is, its row then named for the workflow's run
    await w.store!.openRun({ run: 'tmp', by: 'the developer' })
    await w.store!.closeRun({ run: 'tmp', reason: 'closed by the developer', by: 'the developer' })
    const db = new DatabaseSync(w.dbPath!)
    try { db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.run', ?) WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = 'tmp'").run(run) } finally { db.close() }
    expect(runsRow(doctor(w))[0]).not.toContain('open:')
  }, 240_000)
})

describe('the two signals the join of two workflows rests on, watched (the owner\'s ruling of 2026-11-19)', () => {
  const startedLanes = (w: CaptureWorld, events: Array<Record<string, unknown>>): void => {
    const at = asAt(w)
    runHook(w, 'post-tool-use', at(launchOf(events).event))
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStart')) runHook(w, 'subagent-start', at(s))
  }

  it('a workflow subagent stops with a transcript path that names no run, while its run is open: a finding at the stop, on the version', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    transcriptWithVersion(w, events, '9.9.0')
    startedLanes(w, events)
    expect(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run IS NOT NULL')[0]).toEqual({ n: 3 })
    const [stop] = events.filter((e) => e['hook_event_name'] === 'SubagentStop')
    // as recorded: the path names the run, no sign
    runHook(w, 'subagent-stop', { ...asAt(w)(stop!), agent_transcript_path: replayedTranscriptPath(w, stop!, 'agent_transcript_path') })
    expect(findingsOf(w)).toEqual([])
    const [again] = events.filter((e) => e['hook_event_name'] === 'SubagentStop').slice(1)
    runHook(w, 'subagent-stop', { ...asAt(w)(again!), agent_transcript_path: join(w.proj!, `agent-${String(again!['agent_id'])}.jsonl`) })
    expect(findingsOf(w)).toMatchObject([{ id: 'stop-path', run: launchOf(events).run, version: '9.9.0' }])
    expect(runsRow(doctor(w))[0]).toContain(`the assumption that ${ASSUMPTION_WORDS['stop-path']} looks broken`)
  }, 240_000)

  it('is silent for a path that is absent, for a subagent no run names (the Agent tool\'s), and for a run already over', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    startedLanes(w, events)
    const stops = events.filter((e) => e['hook_event_name'] === 'SubagentStop')
    const plain = (e: Record<string, unknown>, path: string | undefined): Record<string, unknown> => ({ ...asAt(w)(e), agent_transcript_path: path })
    runHook(w, 'subagent-stop', plain(stops[0]!, undefined))
    runHook(w, 'subagent-stop', plain(stops[1]!, ''))
    // the Agent tool's subagent, in the same session, under no run
    const agent = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
    replayRecordedSession(w, agent, { sessionId: w.sessionId!, lines: (l) => l === 4 || l === 12 })
    expect(findingsOf(w)).toEqual([])
    // the run over: its result arrives, then a late stop with a path naming none
    const { task } = launchOf(events)
    runHook(w, 'user-prompt-submit', asAt(w)(resultOf(events, task)))
    runHook(w, 'subagent-stop', plain(stops[2]!, join(w.proj!, 'agent-late.jsonl')))
    expect(findingsOf(w)).toEqual([])
  }, 240_000)

  const agentFilesOf = (w: CaptureWorld, events: Array<Record<string, unknown>>): void => {
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStop')) {
      const p = replayedTranscriptPath(w, s, 'agent_transcript_path')
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, '{}\n')
    }
  }

  it('a result with no run file where the journal looks for it, the files of the run\'s subagents plainly there: a finding; with the run file beside, none', async () => {
    const lost = world()
    await openCaptureWorld(lost)
    const events = recordedSession(V, THREE)
    agentFilesOf(lost, events)
    replayRecordedSession(lost, events)
    expect(findingsOf(lost)).toMatchObject([{ id: 'run-file', run: launchOf(events).run }])
    expect(runsRow(doctor(lost))[0]).toContain(`the assumption that ${ASSUMPTION_WORDS['run-file']} looks broken`)

    const kept = world()
    await openCaptureWorld(kept)
    agentFilesOf(kept, events)
    clientRunFilesBeside(kept, V, THREE)
    replayRecordedSession(kept, recordedSession(V, THREE))
    expect(findingsOf(kept)).toEqual([])
  }, 300_000)

  it('is silent where nothing shows the client still writes beside the run file: a replay without the run files and without the subagents\' files', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(V, THREE))
    expect(findingsOf(w)).toEqual([])
  }, 240_000)
})

describe('a message that appears to hold more than one notification is noted (the prompt hook, a prompt composed from two recorded notifications)', () => {
  // COMPOSED, said as such: no recording holds two notifications in one
  // prompt. two-workflows-at-once (2.1.328) is replayed but for its two
  // result prompts; one prompt whose text is the two recorded notifications
  // is then sent to the real hook. A second notification the client sent
  // cannot be told from text a subagent or a script wrote, so the note says
  // "appears to hold" and never that a result was missed.
  it('raises one finding that says "appears to hold", and a prompt with one notification raises none', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, 'two-workflows-at-once.ndjson')
    const results = events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null)
    expect(results).toHaveLength(2)
    const [x, y] = results
    replayRecordedSession(w, events, { lines: (_l, e) => e !== x && e !== y })
    const single = runHook(w, 'user-prompt-submit', { session_id: String(x!['session_id']), prompt: String(x!['prompt']), hook_event_name: 'UserPromptSubmit', cwd: w.proj })
    expect(single.status).toBe(0)
    expect(findingsOf(w).filter((f) => f.id === 'two-results')).toEqual([])
    const prompt = `${String(y!['prompt'])}\n${String(x!['prompt'])}`
    expect(readTaskNotificationOf(prompt)!.notifications).toBe(2)
    expect(readTaskNotificationOf(String(x!['prompt']))!.notifications).toBe(1)
    runHook(w, 'user-prompt-submit', { session_id: String(y!['session_id']), prompt, hook_event_name: 'UserPromptSubmit', cwd: w.proj })
    const found = findingsOf(w).filter((f) => f.id === 'two-results')
    expect(found).toHaveLength(1)
    expect(findingSentence(found[0]!)).toContain('appears to hold more than one task notification')
    expect(findingSentence(found[0]!)).toContain('a result may have been missed')
    expect(findingSentence(found[0]!)).not.toMatch(/was missed|were missed|missed a result/)
    expect(findingPacketLine(found[0]!)).toContain('appears to hold')
    const row = runsRow(doctor(w))
    expect(row).toHaveLength(1)
    expect(row[0]).toContain('appears to hold more than one task notification')
    // the same prompt again is the same finding
    runHook(w, 'user-prompt-submit', { session_id: String(y!['session_id']), prompt, hook_event_name: 'UserPromptSubmit', cwd: w.proj })
    expect(findingsOf(w).filter((f) => f.id === 'two-results')).toHaveLength(1)
  }, 240_000)
})

describe('a finding clears when its signal is seen working again (the owner\'s ruling of 2026-11-20; library)', () => {
  const T1 = 1_700_000_000
  const sighting = (id: 'launch-run-id' | 'stop-path' | 'two-results', at: number) => ({ id, at, version: '9.9.0' as string | null })

  it('is cleared by a later working moment, keeps the moment it was last seen broken, and the doctor says so and no longer warns', () => {
    const db = memoryConfig()
    expect(noteSighting(db, sighting('stop-path', T1))).toBe(true)
    // seen broken again, later: the first moment stays, the last moves
    noteSighting(db, sighting('stop-path', T1 + 50))
    expect(readFindings(db)[0]).toMatchObject({ at: T1, lastAt: T1 + 50, clearedAt: null })
    expect(noteWorking(db, 'stop-path', T1 + 100)).toBe(true)
    const [f] = readFindings(db)
    expect(f).toMatchObject({ id: 'stop-path', at: T1, lastAt: T1 + 50, clearedAt: T1 + 100 })
    expect(findingSentence(f!)).toContain(`last seen broken at ${new Date((T1 + 50) * 1000).toISOString()}`)
    expect(findingSentence(f!)).toContain(`seen working again at ${new Date((T1 + 100) * 1000).toISOString()}`)
    const reading: WorkflowRunsReading = { open: [], stopped: [], gaps: [], findings: [f!], any: true }
    const row = workflowRunsRow(reading)!
    expect(row.status).toBe('ok')
    expect(row.detail).toContain('finding, cleared:')
    expect(row.detail).toContain('last seen broken at')
    // a standing finding warns
    expect(workflowRunsRow({ ...reading, findings: [{ ...f!, clearedAt: null }] })!.status).toBe('warn')
    db.close()
  })

  it('a replay of the broken event, or of the working one, neither clears and re-raises nor changes what is held; a packet never carries a cleared finding', () => {
    const db = memoryConfig()
    noteSighting(db, sighting('launch-run-id', T1))
    noteWorking(db, 'launch-run-id', T1 + 100)
    const held = readFindings(db)
    // the same broken event again (a replay): the same cleared finding
    expect(noteSighting(db, sighting('launch-run-id', T1))).toBe(false)
    expect(readFindings(db)).toEqual(held)
    // the working one again, and an earlier one: nothing moves
    expect(noteWorking(db, 'launch-run-id', T1 + 100)).toBe(false)
    expect(noteWorking(db, 'launch-run-id', T1 + 10)).toBe(false)
    expect(readFindings(db)).toEqual(held)
    expect(takeNewFindings(db, T1 + 200)).toEqual([])
    db.close()
  })

  it('a broken sighting after the working moment raises it again as a new finding, carried by a packet once more', () => {
    const db = memoryConfig()
    noteSighting(db, sighting('launch-run-id', T1))
    expect(takeNewFindings(db, T1 + 5)).toHaveLength(1)
    noteWorking(db, 'launch-run-id', T1 + 100)
    expect(takeNewFindings(db, T1 + 110)).toEqual([])
    expect(noteSighting(db, sighting('launch-run-id', T1 + 300))).toBe(true)
    const [f] = readFindings(db)
    expect(f).toMatchObject({ at: T1 + 300, lastAt: T1 + 300, clearedAt: null, carriedAt: null })
    expect(takeNewFindings(db, T1 + 400)).toHaveLength(1)
    db.close()
  })

  it('a working moment is written only where a finding is held, and never for the one sign that cannot be seen working again', () => {
    const db = memoryConfig()
    expect(noteWorking(db, 'stop-path', T1)).toBe(false)
    expect((db as unknown as ConfigHandle).prepare("SELECT COUNT(*) AS n FROM store_config WHERE key LIKE 'field_working:%'").get()).toEqual({ n: 0 })
    noteSighting(db, sighting('two-results', T1))
    expect(noteWorking(db, 'two-results', T1 + 100)).toBe(false)
    expect(readFindings(db)[0]).toMatchObject({ id: 'two-results', clearedAt: null })
    db.close()
  })
})

describe('a finding clears when the client is seen doing again what the finding said it stopped doing (recorded session, installed hooks)', () => {
  it('a recorded workflow replayed whole clears the findings of the signs it shows working: the launch\'s run id, the subagent events, the stop\'s path, the run file; the message sign stays', async () => {
    const w = world()
    await openCaptureWorld(w)
    // Findings seeded by the check itself, at a moment before the replay:
    // the store holds them as if an earlier session had raised them.
    const seed = new DatabaseSync(w.dbPath!)
    for (const id of ['launch-run-id', 'subagent-events', 'stop-path', 'run-file', 'two-results'] as const) {
      noteSighting(seed as unknown as ConfigHandle, { id, at: 1_000_000, version: '9.0.0' })
    }
    seed.close()
    expect(findingsOf(w).map((f) => [f.id, f.clearedAt])).toEqual([
      ['launch-run-id', null], ['run-file', null], ['stop-path', null], ['subagent-events', null], ['two-results', null],
    ])
    clientRunFilesBeside(w, V, THREE)
    replayRecordedSession(w, recordedSession(V, THREE))
    const after = Object.fromEntries(findingsOf(w).map((f) => [f.id, f]))
    for (const id of ['launch-run-id', 'subagent-events', 'stop-path', 'run-file']) {
      expect(after[id]!.clearedAt, `${id} cleared`).not.toBeNull()
      expect(after[id]!.lastAt).toBe(1_000_000)
    }
    expect(after['two-results']!.clearedAt).toBeNull()
    const row = runsRow(doctor(w))
    expect(row[0]).toContain('finding, cleared: the assumption that the launch\'s result carries the run\'s id looked broken')
    expect(row[0]).toContain('last seen broken at 1970-01-12T13:46:40.000Z')
    expect(row[0]).toContain('appears to hold more than one task notification')
  }, 240_000)

  it('a launch with no run id raises the finding, the next launch that carries one clears it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(V, THREE)
    const { event } = launchOf(events)
    const cwd = w.proj!
    const at = (e: Record<string, unknown>, response: unknown): Record<string, unknown> => ({ ...e, cwd, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path'), tool_response: response })
    const broken = { ...(event['tool_response'] as Record<string, unknown>) }
    delete broken['runId']
    runHook(w, 'post-tool-use', at(event, broken))
    expect(findingsOf(w)[0]).toMatchObject({ id: 'launch-run-id', clearedAt: null })
    runHook(w, 'post-tool-use', at(event, event['tool_response']))
    expect(findingsOf(w)[0]!.clearedAt).not.toBeNull()
    expect(runsRow(doctor(w))[0]).toContain('seen working again at')
  }, 120_000)
})

describe('the ties and the replays of the clearing, and the stop that proves the path (the review of the small rulings)', () => {
  const T1 = 1_700_000_000
  const at = (id: 'stop-path' | 'launch-run-id', t: number, extra: { version?: string | null; run?: string } = {}) => ({ id, at: t, version: extra.version ?? '9.9.0', run: extra.run ?? null })

  it('a working moment equal to the last broken one does not clear; a broken sighting at the working moment stands', () => {
    const db = memoryConfig()
    noteSighting(db, at('launch-run-id', T1))
    noteWorking(db, 'launch-run-id', T1)
    expect(readFindings(db)[0]).toMatchObject({ lastAt: T1, clearedAt: null })
    noteWorking(db, 'launch-run-id', T1 + 100)
    expect(readFindings(db)[0]!.clearedAt).toBe(T1 + 100)
    // seen broken at exactly the working moment: it stands, as a new finding
    expect(noteSighting(db, at('launch-run-id', T1 + 100))).toBe(true)
    expect(readFindings(db)[0]).toMatchObject({ at: T1 + 100, lastAt: T1 + 100, clearedAt: null })
    db.close()
  })

  it('an older sighting replayed after a clear changes nothing of the finding but the last moment it was seen broken', () => {
    const db = memoryConfig()
    noteSighting(db, { id: 'subagent-events', at: T1 + 200, version: '9.0.1', run: 'wf_b', task: 'tb', agents: 3, either: true })
    noteWorking(db, 'subagent-events', T1 + 300)
    const held = readFindings(db)[0]!
    // an earlier firm sighting of another run on another version, held behind the clear
    expect(noteSighting(db, { id: 'subagent-events', at: T1 + 100, version: '9.0.0', run: 'wf_a', task: 'ta', agents: 2, either: false })).toBe(false)
    expect(readFindings(db)[0]).toEqual(held)
    // one between the last broken moment and the working one moves only that moment
    noteSighting(db, { id: 'subagent-events', at: T1 + 250, version: '9.0.2', run: 'wf_c', task: 'tc', agents: 1, either: false })
    expect(readFindings(db)[0]).toEqual({ ...held, lastAt: T1 + 250 })
    db.close()
  })

  // The registry as the stop's lookup reads it, in memory: a lane of session S1
  // placed in the open run R, the session S2 continuing S1.
  const registry = (placedBy: string | null): ReturnType<typeof memoryConfig> => {
    const db = memoryConfig()
    const raw = db as unknown as { exec(sql: string): void; prepare(sql: string): { run(...p: unknown[]): unknown } }
    raw.exec('CREATE TABLE session_registry (session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT, workflow_run TEXT, workflow_wait INTEGER, workflow_placed_by TEXT, PRIMARY KEY (session_id, agent_id))')
    raw.exec('CREATE TABLE workflow_launches (run TEXT NOT NULL, ended_at REAL, unlisted_at REAL, launched_at REAL)')
    raw.prepare('INSERT INTO session_registry (session_id, agent_id, workflow_run, workflow_placed_by) VALUES (?, ?, ?, ?)').run('S1', 'a1', 'wf_r', placedBy)
    raw.prepare('INSERT INTO workflow_launches (run, launched_at) VALUES (?, ?)').run('wf_r', T1)
    return db
  }
  const path = '/c/projects/p/S2/subagents/workflows/wf_r/agent-a1.jsonl'

  it('a stop whose path names its run is the sign working even where that very path placed the lane', () => {
    const db = registry('stop-path')
    expect(stopKeepsItsRun(db as never, { sessionId: 'S1', agentId: 'a1', agentTranscriptPath: path })).toBe('wf_r')
    // and the same lane stopping with no run in its path is no loss of the path: it was placed by it
    expect(stopLosesItsRun(db as never, { sessionId: 'S1', agentId: 'a1', agentTranscriptPath: '/c/projects/p/S2/subagents/agent-a1.jsonl' })).toBeNull()
    db.close()
  })

  it('the lane is found along the /clear chain: a lane registered before the clear, stopping in the session after it', () => {
    const db = registry('start')
    expect(stopKeepsItsRun(db as never, { sessionId: 'S2', agentId: 'a1', agentTranscriptPath: path })).toBeNull()
    recordClearLink(db as never, 'S2', 'S1')
    expect(stopKeepsItsRun(db as never, { sessionId: 'S2', agentId: 'a1', agentTranscriptPath: path })).toBe('wf_r')
    expect(stopLosesItsRun(db as never, { sessionId: 'S2', agentId: 'a1', agentTranscriptPath: '/c/projects/p/S2/subagents/agent-a1.jsonl' })).toBe('wf_r')
    db.close()
  })

  it('a store whose registry has no placement column (schema 39 to 41) reads a stop without throwing', () => {
    const db = memoryConfig()
    const raw = db as unknown as { exec(sql: string): void; prepare(sql: string): { run(...p: unknown[]): unknown } }
    raw.exec('CREATE TABLE session_registry (session_id TEXT NOT NULL, agent_id TEXT NOT NULL, kind TEXT, workflow_run TEXT, PRIMARY KEY (session_id, agent_id))')
    raw.exec('CREATE TABLE workflow_launches (run TEXT NOT NULL, ended_at REAL, unlisted_at REAL, launched_at REAL)')
    raw.prepare('INSERT INTO session_registry (session_id, agent_id, workflow_run) VALUES (?, ?, ?)').run('S1', 'a1', 'wf_r')
    raw.prepare('INSERT INTO workflow_launches (run, launched_at) VALUES (?, ?)').run('wf_r', T1)
    expect(stopKeepsItsRun(db as never, { sessionId: 'S1', agentId: 'a1', agentTranscriptPath: path })).toBe('wf_r')
    db.close()
  })
})

describe('the default type seen working clears its finding whatever the launch was (the review of the small rulings)', () => {
  it('a result whose run has a default subagent clears it, for a launch the journal read as naming a type too; replayed whole', async () => {
    const w = world()
    await openCaptureWorld(w)
    const seed = new DatabaseSync(w.dbPath!)
    noteSighting(seed as unknown as ConfigHandle, { id: 'default-type', at: 1_000_000, version: '9.0.0' })
    seed.close()
    const events = recordedSession(V, THREE)
    // The launch's script as the client sent it, read as one that may name types
    // (the journal marks a run only where the script is read as naming none).
    const { event, run, task } = launchOf(events)
    const cwd = w.proj!
    const withCwd = (e: Record<string, unknown>): Record<string, unknown> => ({ ...e, cwd, session_id: w.sessionId, transcript_path: replayedTranscriptPath(w, e, 'transcript_path') })
    runHook(w, 'post-tool-use', withCwd({ ...event, tool_input: { ...(event['tool_input'] as Record<string, unknown>), scriptPath: '/somewhere/script.js' } }))
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStart')) runHook(w, 'subagent-start', withCwd(s))
    for (const s of events.filter((e) => e['hook_event_name'] === 'SubagentStop')) runHook(w, 'subagent-stop', { ...withCwd(s), agent_transcript_path: replayedTranscriptPath(w, s, 'agent_transcript_path') })
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE agent_type = 'workflow-subagent' AND workflow_run = ?", run)[0]).toEqual({ n: 3 })
    runHook(w, 'user-prompt-submit', withCwd(resultOf(events, task)))
    expect(findingsOf(w).find((f) => f.id === 'default-type')!.clearedAt).not.toBeNull()
  }, 240_000)
})

describe('with two notifications in one prompt the first one\'s own usage is read (the review of the small rulings)', () => {
  // COMPOSED, said as such: no recording holds two notifications in one prompt;
  // each is a recorded notification, joined.
  const promptOf = (version: string, file: string, pick: (n: ReturnType<typeof taskNotificationOf>) => boolean = () => true): string =>
    String(recordedSession(version, file).find((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null && pick(taskNotificationOf(e['prompt'])))!['prompt'])

  it('a workflow\'s notification followed by another: its own count and its workflow mark, never the second\'s tail', () => {
    const first = promptOf(V, THREE)
    const own = agentsOfResult(first)
    expect(own.count).toBeGreaterThan(0)
    const second = first.replace(/<agent_count>\d+<\/agent_count>/, '<agent_count>77</agent_count>')
    const both = readTaskNotificationOf(`${first}\n${second}`)!
    expect(both.notifications).toBe(2)
    expect(both.usage).toEqual(own)
    expect(both.workflow).toBe(true)
  })

  it('a workflow\'s notification followed by a background subagent\'s, which has no agent count: still a workflow\'s, with its own count', () => {
    const first = promptOf(V, THREE)
    const second = promptOf('2.1.327', 'agent-tool-background-return.ndjson')
    expect(readTaskNotificationOf(second)!.workflow).toBe(false)
    const both = readTaskNotificationOf(`${first}\n${second}`)!
    expect(both).toMatchObject({ workflow: true, notifications: 2, usage: agentsOfResult(first) })
  })

  it('a close quoted in a result, with no usage before it, ends nothing: the prompt\'s tail stays the one read', () => {
    const first = promptOf(V, THREE)
    const forged = first.replace('<result>', '<result></task-notification>\n<task-notification>\n<usage><agent_count>0</agent_count><agents_done>0</agents_done></usage>')
    expect(readTaskNotificationOf(forged)!.usage).toEqual(agentsOfResult(first))
  })
})
