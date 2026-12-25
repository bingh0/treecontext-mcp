/**
 * A dynamic workflow's run and its lanes (src/workflow-runs.ts, D487, D488,
 * D509, D510, D517, D527, D560), below the charter: what the charter's
 * bound scenarios do not reach, or reach at one size only. Payloads are
 * the client's own, recorded from Claude Code 2.1.327 and 2.1.328 and replayed through
 * the commands install wires, wherever a recording holds the case; the
 * library-level cases name the store's own inputs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, RECORDED_HOOK_EVENTS } from './journal/standins.js'
import { gapLedgerPaths } from '../src/hooks/gap-ledger.js'
import { workflowLaunchOf, taskNotificationOf, workflowRunCloseLine, workflowRunCloseReason, listedWorkflowTasksOf, WORKFLOW_SUBAGENT_TYPE } from '../src/workflow-runs.js'
import { noteBackgroundTasks } from '../src/hooks/background-tasks.js'
import { HOOK_STARTED_AT } from '../src/hooks/shared.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { resolveWriter, stampMetadata } from '../src/persistence/session-registry.js'
import { DROPPED_LAUNCH_LOST } from '../src/hooks/post-tool-use.js'
import { DROPPED_RESULT_LOST } from '../src/hooks/user-prompt-submit.js'
import { anchorKeyOf } from '../src/dedup-identity.js'
import { RUN_ROWS_SQL } from '../src/runs.js'
import { maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { existsSync } from 'node:fs'

const VERSION = '2.1.327'
const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const rows = <T = Record<string, unknown>>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
/** Every version recorded for the workflow cut, whose every recording the
 *  reads below are held against. */
const WORKFLOW_VERSIONS = ['2.1.327', '2.1.328']
const recordings = (): Array<[version: string, file: string]> => WORKFLOW_VERSIONS.flatMap((v) => readdirSync(join(RECORDED_HOOK_EVENTS, v)).filter((f) => f.endsWith('.ndjson')).map((f): [string, string] => [v, f]))

describe('what the client sends for a workflow, read from every recording', () => {
  it('every recorded Workflow launch names its run, task and name; no other call is a launch', () => {
    let launches = 0
    for (const [v, f] of recordings()) {
      for (const e of recordedSession(v, f)) {
        const launch = workflowLaunchOf(e['tool_name'], e['tool_response'])
        if (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow') {
          const r = e['tool_response'] as Record<string, unknown>
          expect(launch, `${f}: a Workflow result read as no launch`).toEqual({ run: r['runId'], taskId: r['taskId'], label: r['workflowName'], transcriptDir: r['transcriptDir'] })
          launches++
        } else {
          expect(launch).toBeNull()
        }
      }
    }
    // 2.1.327: stall x2, endings, validation, identical, nested, launch,
    // stopped x2 (the relaunch twice), terminal x2; 2.1.328: 23 more (two at
    // once twice, the relaunches, one per other workflow probe)
    expect(launches).toBeGreaterThanOrEqual(11 + 23)
  })

  it('every recorded task notification names its task; an ordinary prompt is none', () => {
    let seen = 0
    for (const [v, f] of recordings()) {
      for (const e of recordedSession(v, f)) {
        if (e['hook_event_name'] !== 'UserPromptSubmit') continue
        const n = taskNotificationOf(e['prompt'])
        const prompt = String(e['prompt'])
        if (prompt.startsWith('<task-notification>')) {
          expect(n?.taskId, f).toBe(/<task-id>([^<]+)<\/task-id>/.exec(prompt)![1])
          seen++
        } else expect(n).toBeNull()
      }
    }
    expect(seen).toBeGreaterThan(5)
  })
})

describe('the dedup window keeps each agent\'s lane apart (D509, D510)', () => {
  it('the key is the session alone for the session\'s own agent and a worker, the session and agent for a subagent', () => {
    expect(anchorKeyOf({ session_id: 's' })).toBe('s')
    expect(anchorKeyOf({ session_id: 's', _writer_agent_id: 'worker' })).toBe('s')
    expect(anchorKeyOf({ session_id: 's', _writer_agent_id: 'a1' })).toBe('s|agent:a1')
    expect(anchorKeyOf({ session_id: 's', _writer_agent_id: 'a1' })).not.toBe(anchorKeyOf({ session_id: 's', _writer_agent_id: 'a2' }))
  })

  it('two workflow subagents\' identical recorded calls keep a row each, one in each lane', async () => {
    // The terminal recording's workflow of 3: two of its subagents ran the
    // identical command with the identical result (lines 25 and 26, their
    // results at 39 and 41). Before the window was kept per lane, the
    // second was folded into the first and its lane held no record of it.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'terminal-clear-stop-restart.ndjson')
    const calls = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && e['agent_type'] === WORKFLOW_SUBAGENT_TYPE)
    const a = calls.find((e) => e['tool_use_id'] === 'toolu_01RZMRNTLPmcbYKtANaZbyK5')!
    const b = calls.find((e) => e['tool_use_id'] === 'toolu_01Vzmn5TzAQ51vJv5nE6674A')!
    expect(a['tool_input']).toEqual(b['tool_input'])
    expect(a['tool_response']).toEqual(b['tool_response'])
    expect(a['agent_id']).not.toBe(b['agent_id'])
    replayRecordedSession(w, events, { lines: (l) => l < 58 })
    await drainStaging(w)
    const got = rows<{ agent: string; id: string }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$.tool_use_id') AS id FROM nodes
        WHERE json_extract(metadata_json, '$.tool_use_id') IN (?, ?) ORDER BY agent`, String(a['tool_use_id']), String(b['tool_use_id']))
    expect(got).toEqual([{ agent: String(a['agent_id']), id: String(a['tool_use_id']) }, { agent: String(b['agent_id']), id: String(b['tool_use_id']) }].sort((x, y) => x.agent.localeCompare(y.agent)))
  })

  it('an agent\'s own identical call inside the window is still folded, and the main agent\'s is its own', async () => {
    const w = world()
    await openCaptureWorld(w)
    const at = 1_800_000_000
    const meta = (agent?: string) => ({ source: 'auto-capture', role: 'assistant', tool_name: 'Read', session_id: 's1', ...(agent ? { _writer_agent_id: agent, _writer: `workflow-subagent@${agent}` } : {}) })
    const one = await w.store!.insert('Tool: Read\nInput:\nfile_path: src/auth.ts', { createdAt: at, metadata: meta('a1') })
    const again = await w.store!.insert('Tool: Read\nInput:\nfile_path: src/auth.ts', { createdAt: at + 1, metadata: meta('a1') })
    const other = await w.store!.insert('Tool: Read\nInput:\nfile_path: src/auth.ts', { createdAt: at + 1, metadata: meta('a2') })
    const main = await w.store!.insert('Tool: Read\nInput:\nfile_path: src/auth.ts', { createdAt: at + 1, metadata: meta() })
    expect(again.deduplicated).toBe(true)
    expect(again.nodeId).toBe(one.nodeId)
    expect(other.deduplicated).toBe(false)
    expect(main.deduplicated).toBe(false)
    expect(new Set([one.nodeId, other.nodeId, main.nodeId]).size).toBe(3)
  })
})

describe('a workflow\'s run through the hooks (D487, D488, D560)', () => {
  it('each default subagent\'s captured rows name it and the run, and the plain-SQL recipe finds them', async () => {
    // The recorded workflow of 8 with tool calls in its lanes.
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-subagent-endings.ndjson')
    const launch = events.map((e) => workflowLaunchOf(e['tool_name'], e['tool_response'])).find((l) => l !== null)!
    replayRecordedSession(w, events)
    await drainStaging(w)
    const defaults = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === WORKFLOW_SUBAGENT_TYPE).map((e) => String(e['agent_id'])))]
    const lanes = rows<{ agent_id: string }>(w.dbPath!, 'SELECT agent_id FROM session_registry WHERE workflow_run = ?', launch.run).map((r) => r.agent_id)
    expect(lanes.sort()).toEqual(defaults.sort())
    const captured = rows<{ agent: string; writer: string; run: string | null; tool: string }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
              json_extract(metadata_json, '$._writer_run') AS run, json_extract(metadata_json, '$.tool_name') AS tool
         FROM nodes WHERE json_extract(metadata_json, '$.tool_name') IS NOT NULL AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL`)
    const ofDefaults = captured.filter((c) => defaults.includes(c.agent))
    expect(ofDefaults.length).toBeGreaterThan(0)
    for (const c of ofDefaults) {
      expect(c.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${c.agent}`)
      expect(c.run).toBe(launch.run)
    }
    // A subagent of a named type is no lane of the run in this build: its
    // rows name its type, as before (unit 2's ground).
    for (const c of captured.filter((x) => !defaults.includes(x.agent))) expect(c.run).toBeNull()
    // RUN_ROWS_SQL, the reader's recipe, reaches the lanes' captured rows.
    const recipe = rows<{ node_id: string; leg_agent: string | null; kind: string | null }>(w.dbPath!, RUN_ROWS_SQL, launch.run, launch.run)
    const viaRecipe = recipe.filter((r) => r.kind === null).map((r) => r.leg_agent)
    expect(new Set(viaRecipe)).toEqual(new Set(ofDefaults.map((c) => c.agent)))
    expect(recipe.filter((r) => r.kind === 'run-open')).toHaveLength(1)
  })

  it('a background Agent-tool subagent\'s notification closes no run and leaves no gap', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, recordedSession(VERSION, 'agent-tool-background-return.ndjson'))
    expect(rows(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")).toEqual([])
    expect(gapLedgerPaths(w.dbPath!).filter(existsSync)).toEqual([])
  })

  it('the run of the launch-and-result recording opens at the launch and closes at the result, by nobody', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-launch-and-result.ndjson')
    const launch = events.map((e) => workflowLaunchOf(e['tool_name'], e['tool_response'])).find((l) => l !== null)!
    replayRecordedSession(w, events)
    const runRows = rows<{ kind: string; content: string; writer: string }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$.kind') AS kind, content, json_extract(metadata_json, '$._writer') AS writer FROM nodes
        WHERE json_extract(metadata_json, '$.run') = ? ORDER BY created_at, rowid`, launch.run)
    expect(runRows.map((r) => r.kind)).toEqual(['run-open', 'subagent-summary', 'subagent-summary', 'run-close'])
    expect(runRows.at(-1)!.content).toBe(workflowRunCloseLine(launch.run))
    expect(runRows.at(-1)!.writer).toBe('treecontext')
  })
})

// ── The fix round of unit 1's review ─────────────────────────────────

/** A recorded session's events and its launches and results by line. */
function recorded(file: string): { events: Array<Record<string, unknown>>; launches: number[]; results: number[]; session: string } {
  const events = recordedSession(VERSION, file)
  return {
    events,
    launches: events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : [])),
    results: events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt']) !== null ? [i] : [])),
    session: String(events[0]!['session_id']),
  }
}
const agentsOf = (events: Array<Record<string, unknown>>, from = 0, to = Infinity): string[] =>
  [...new Set(events.flatMap((e, i) => (i >= from && i < to && e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === WORKFLOW_SUBAGENT_TYPE ? [String(e['agent_id'])] : [])))]
const runOf = (events: Array<Record<string, unknown>>): string => events.map((e) => workflowLaunchOf(e['tool_name'], e['tool_response'])).find((l) => l !== null)!.run
const lanesOf = (w: CaptureWorld, run: string): string[] =>
  rows<{ agent_id: string }>(w.dbPath!, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', run).map((r) => r.agent_id)
const kindRows = (w: CaptureWorld, kind: string, run: string): Array<Record<string, unknown>> =>
  rows(w.dbPath!, "SELECT node_id, content, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.run') = ?", kind, run)
const setVersion = (w: CaptureWorld, v: number): void => {
  const db = new DatabaseSync(w.dbPath!)
  try { db.exec(`PRAGMA user_version = ${v}`) } finally { db.close() }
}

// Composed sessions: two recordings replayed under ONE session id. Every
// payload is the client's own, recorded; only the session id is shared,
// which the stand-in may rewrite (standins.ts), so the store sees one
// session in which the first recording's workflow happened and then the
// second's. No recording holds the two in one session; the composition
// says what the journal does with each recorded event in that order, not
// that the client sent this order.

describe('a relaunch and a launch the client stopped (R1, R2, R4, R9)', () => {
  it('a relaunched run keeps both launches and closes at the relaunch\'s result; the earlier launch reads unlisted, nothing more', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-stopped-and-relaunched.ndjson')
    const run = runOf(r.events)
    replayRecordedSession(w, r.events)
    const launches = rows<{ task_id: string; run: string; ended_at: number | null; client_status: string | null; unlisted_by: string | null }>(w.dbPath!,
      'SELECT task_id, run, ended_at, client_status, unlisted_by FROM workflow_launches ORDER BY launched_at')
    expect(launches.map((l) => [l.task_id, l.run])).toEqual([['w0591hcxt', run], ['wcr7egcsn', run]])
    // The first launch: stopped by TaskStop, never a result; the next Stop's
    // list no longer names it. The second: its result arrived.
    expect(launches[0]).toMatchObject({ ended_at: null, unlisted_by: 'Stop' })
    expect(launches[1]).toMatchObject({ client_status: 'completed', unlisted_by: null })
    expect(launches[1]!.ended_at).not.toBeNull()
    expect(kindRows(w, 'run-open', run)).toHaveLength(1)
    const closes = kindRows(w, 'run-close', run)
    expect(closes).toHaveLength(1)
    expect(JSON.parse(String(closes[0]!['metadata_json']))['task_id']).toBe('wcr7egcsn')
  })

  it('a workflow stopped with no notification leaves no run a later workflow\'s subagents fail to join (composed session)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const stopped = recorded('workflow-stopped-by-tool.ndjson')
    const later = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, stopped.events, { sessionId: stopped.session })
    replayRecordedSession(w, later.events, { sessionId: stopped.session })
    const first = runOf(stopped.events)
    const second = runOf(later.events)
    // The stopped run: its launch unlisted by the next Stop; no close row,
    // no reading written (the continuity unit's).
    expect(rows(w.dbPath!, 'SELECT unlisted_by, ended_at FROM workflow_launches WHERE run = ?', first)).toEqual([{ unlisted_by: 'Stop', ended_at: null }])
    expect(kindRows(w, 'run-close', first)).toEqual([])
    // The later workflow's subagents are lanes of its run, their rows too.
    expect(lanesOf(w, second)).toEqual(agentsOf(later.events).sort())
    await drainStaging(w)
    const summaries = kindRows(w, 'subagent-summary', second).map((x) => JSON.parse(String(x['metadata_json'])) as Record<string, unknown>)
    expect(summaries.map((m) => m['_writer_run'])).toEqual([second, second])
    expect(kindRows(w, 'run-close', second)).toHaveLength(1)
  })

  it('the open pulls in no subagent from an earlier turn (composed: a stopped workflow whose launch is not replayed, then a launch)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const stopped = recorded('workflow-stopped-by-tool.ndjson')
    const later = recorded('workflow-launch-and-result.ndjson')
    // The stopped workflow's launch line is left out: its subagents start
    // with no run to join, two of them still live when the later launch
    // opens its run.
    replayRecordedSession(w, stopped.events, { sessionId: stopped.session, lines: (l) => l !== stopped.launches[0] && stopped.events[l]!['hook_event_name'] !== 'SessionEnd' })
    const stale = agentsOf(stopped.events)
    expect(rows(w.dbPath!, `SELECT COUNT(*) AS n FROM session_registry WHERE agent_id IN (${stale.map(() => '?').join(',')}) AND stopped_at IS NULL`, ...stale)).toEqual([{ n: 2 }])
    // The later recording from its first prompt: its session start would
    // retire every live subagent of the session (one session, composed).
    replayRecordedSession(w, later.events, { sessionId: stopped.session, lines: (l) => later.events[l]!['hook_event_name'] !== 'SessionStart' })
    expect(rows(w.dbPath!, `SELECT COUNT(*) AS n FROM session_registry WHERE agent_id IN (${stale.map(() => '?').join(',')}) AND stopped_at IS NULL`, ...stale)).toEqual([{ n: 2 }])
    expect(lanesOf(w, runOf(later.events))).toEqual(agentsOf(later.events).sort())
    expect(rows(w.dbPath!, `SELECT workflow_run FROM session_registry WHERE agent_id IN (${stale.map(() => '?').join(',')})`, ...stale).every((x) => (x as { workflow_run: unknown }).workflow_run === null)).toBe(true)
  })

  it('the open joins a subagent of its own turn whose start was written first', async () => {
    // The launch's hook and its first subagent's can run at once; here the
    // recorded start is replayed before the recorded launch, in the same
    // turn, as the race leaves it.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const launch = r.launches[0]!
    const firstStart = r.events.findIndex((e, i) => i > launch && e['hook_event_name'] === 'SubagentStart')
    replayRecordedSession(w, r.events, { lines: (l) => l < launch })
    replayRecordedSession(w, r.events, { lines: (l) => l === firstStart })
    expect(lanesOf(w, runOf(r.events))).toEqual([])
    replayRecordedSession(w, r.events, { lines: (l) => l === launch })
    expect(lanesOf(w, runOf(r.events))).toEqual([String(r.events[firstStart]!['agent_id'])])
  })

  it('with two runs a new subagent may belong to, its start joins neither: no event at the start says which; its stop\'s path places it (composed, D669)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const one = recorded('workflow-launch-and-result.ndjson')
    const two = recorded('workflow-identical-subagents.ndjson')
    // The first workflow launched, none of its subagents started yet; then
    // the second launched in the same session.
    replayRecordedSession(w, one.events, { sessionId: one.session, lines: (l) => l <= one.launches[0]! })
    const firstStop = two.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    replayRecordedSession(w, two.events, { sessionId: one.session, lines: (l) => l > 1 && l < firstStop })
    expect(lanesOf(w, runOf(two.events))).toEqual([])
    expect(lanesOf(w, runOf(one.events))).toEqual([])
    expect(rows(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE agent_id != '' AND workflow_wait = 1")).toEqual([{ n: agentsOf(two.events).length }])
    // Each stop's transcript path names the second workflow's run.
    replayRecordedSession(w, two.events, { sessionId: one.session, lines: (l) => l >= firstStop })
    expect(lanesOf(w, runOf(two.events))).toEqual(agentsOf(two.events).sort())
    expect(lanesOf(w, runOf(one.events))).toEqual([])
  })

  it('a closed run is no run a later subagent joins, and a second notification closes nothing again (composed)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const one = recorded('workflow-launch-and-result.ndjson')
    const two = recorded('workflow-identical-subagents.ndjson')
    replayRecordedSession(w, one.events, { sessionId: one.session })
    replayRecordedSession(w, one.events, { sessionId: one.session, lines: (l) => l === one.results[0] })
    expect(kindRows(w, 'run-close', runOf(one.events))).toHaveLength(1)
    replayRecordedSession(w, two.events, { sessionId: one.session, lines: (l) => l > 1 })
    expect(lanesOf(w, runOf(two.events))).toEqual(agentsOf(two.events).sort())
    // Each lane's stop retired its registration.
    expect(rows(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run IS NOT NULL AND stopped_at IS NULL')).toEqual([{ n: 0 }])
  })

  it('a notification of a task no launch names is one indexed read of the launches (R9)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const plan = db.prepare("EXPLAIN QUERY PLAN SELECT run FROM workflow_launches WHERE task_id = 'x'").all() as Array<{ detail: string }>
      expect(plan.map((p) => p.detail).join(' ')).toMatch(/USING INDEX sqlite_autoindex_workflow_launches_1|USING PRIMARY KEY/)
    } finally { db.close() }
  })
})

describe('a workflow carried across a /clear keeps its lanes and its run on every row (R3)', () => {
  it('every row of the terminal recording\'s first workflow carries its lane\'s writer and the run; the /clear retires none of its lanes', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'terminal-clear-stop-restart.ndjson')
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    const end = 58 // step A of the kit: its result and the turn after it
    const run = runOf(events.slice(0, clearAt))
    const agents = agentsOf(events, 0, clearAt)
    replayRecordedSession(w, events, { lines: (l) => l <= clearAt })
    // D490, D637: the /clear leaves the workflow's subagents not yet ended.
    expect(rows(w.dbPath!, `SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL`, run)).toEqual([{ n: agents.length }])
    replayRecordedSession(w, events, { lines: (l) => l > clearAt && l < end })
    await drainStaging(w)
    const laneRows = rows<{ agent: string; writer: string; run: string | null; kind: string | null; tool: string | null }>(w.dbPath!,
      `SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
              json_extract(metadata_json, '$._writer_run') AS run, json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.tool_name') AS tool
         FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IN (${agents.map(() => '?').join(',')})`, ...agents)
    expect(laneRows.filter((x) => x.tool !== null)).toHaveLength(5)
    // Three summaries, one in each lane: one plain final message ("done")
    // and two hand-backs whose stop carried no final message, their reply
    // kept from the hand-back call's own event (unit 2, D492, D371).
    expect(laneRows.filter((x) => x.kind === 'subagent-summary')).toHaveLength(3)
    expect(new Set(laneRows.filter((x) => x.kind === 'subagent-summary').map((x) => x.agent))).toEqual(new Set(agents))
    for (const x of laneRows) {
      expect(x.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${x.agent}`)
      expect(x.run).toBe(run)
    }
    // Their stops in the new session retired the lanes registered in the old.
    expect(rows(w.dbPath!, `SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL`, run)).toEqual([{ n: 0 }])
    expect(kindRows(w, 'run-close', run)).toHaveLength(1)
  })
})

describe('the run on every stamp (R5: P15, P16, P17)', () => {
  it('a summary the door could not write is staged and drained with its run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const run = runOf(r.events)
    const firstStop = r.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    replayRecordedSession(w, r.events, { lines: (l) => l < firstStop })
    setVersion(w, maxSupportedVersion + 1) // a store the hooks door may not write: a newer build's (below this build's, the stop waits for the door, door-wait.ts)
    replayRecordedSession(w, r.events, { lines: (l) => l === firstStop })
    setVersion(w, maxSupportedVersion)
    expect(kindRows(w, 'subagent-summary', run)).toEqual([])
    await drainStaging(w)
    const staged = kindRows(w, 'subagent-summary', run).map((x) => JSON.parse(String(x['metadata_json'])) as Record<string, unknown>)
    expect(staged).toHaveLength(1)
    expect(staged[0]).toMatchObject({ run, _writer_run: run, _writer: `${WORKFLOW_SUBAGENT_TYPE}@${String(r.events[firstStop]!['agent_id'])}` })
  })

  it('the tools door\'s provisional stamp and the echo heal both carry the run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const run = runOf(r.events)
    const firstStart = r.events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    replayRecordedSession(w, r.events, { lines: (l) => l <= firstStart })
    const agent = String(r.events[firstStart]!['agent_id'])
    const stamp = resolveWriter(w.store!.store.database, r.session)
    expect(stamp).toMatchObject({ src: 'provisional', agentId: agent, run, writer: `${WORKFLOW_SUBAGENT_TYPE}@${agent}` })
    expect(stampMetadata(stamp)['_writer_run']).toBe(run)
    // A note stamped as the session's own agent's, healed by the echo of a
    // workflow subagent's call: the heal names that subagent and its run.
    const note = await w.store!.insert('a note the subagent wrote', { metadata: { _cc_session_id: r.session, _writer: 'main', _writer_src: 'self' } })
    w.store!.store.healWriterFromEcho({ nodeId: note.nodeId, echoSessionId: r.session, echoTs: Date.now() / 1000, deduplicated: false, agentId: agent, agentType: WORKFLOW_SUBAGENT_TYPE })
    const [healed] = rows<{ m: string }>(w.dbPath!, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', note.nodeId)
    expect(JSON.parse(healed!.m)).toMatchObject({ _writer: `${WORKFLOW_SUBAGENT_TYPE}@${agent}`, _writer_run: run, _writer_src: 'echo' })
  })
})

describe('a launch or a result the door could not write leaves a gap (R6)', () => {
  const gapsOf = (w: CaptureWorld): Array<Record<string, unknown>> =>
    gapLedgerPaths(w.dbPath!).filter(existsSync).flatMap((p) => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>))

  it('the launch: a ledger entry, then a capture-gap row saying the run was not opened', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, r.events, { lines: (l) => l < r.launches[0]! })
    setVersion(w, maxSupportedVersion + 1) // a newer build's store: below this build's, the event waits instead (door-wait.ts)
    replayRecordedSession(w, r.events, { lines: (l) => l === r.launches[0] })
    setVersion(w, maxSupportedVersion)
    const gaps = gapsOf(w)
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toMatchObject({ hook: 'post-tool-use', sessionId: r.session, lost: DROPPED_LAUNCH_LOST })
    await drainStaging(w)
    const rowsOfGap = rows<{ c: string }>(w.dbPath!, "SELECT content AS c FROM nodes WHERE source_label = 'capture-gap'")
    expect(rowsOfGap).toHaveLength(1)
    expect(rowsOfGap[0]!.c).toContain(DROPPED_LAUNCH_LOST)
  })

  it('the result: a ledger entry, then a capture-gap row saying the run was not closed', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, r.events, { lines: (l) => l < r.results[0]! })
    setVersion(w, maxSupportedVersion + 1) // a newer build's store: below this build's, the event waits instead (door-wait.ts)
    replayRecordedSession(w, r.events, { lines: (l) => l === r.results[0] })
    setVersion(w, maxSupportedVersion)
    expect(gapsOf(w).map((g) => [g['hook'], g['lost']])).toEqual([['user-prompt-submit', DROPPED_RESULT_LOST]])
    expect(kindRows(w, 'run-close', runOf(r.events))).toEqual([])
    await drainStaging(w)
    const rowsOfGap = rows<{ c: string }>(w.dbPath!, "SELECT content AS c FROM nodes WHERE source_label = 'capture-gap'")
    expect(rowsOfGap).toHaveLength(1)
    expect(rowsOfGap[0]!.c).toContain(DROPPED_RESULT_LOST)
  })
})

describe('the close says the client\'s status as the client\'s (R8)', () => {
  it('only `completed` reads as finished; any other status is the client\'s word', () => {
    // Constructed: no recording holds a workflow notification with another
    // status; this is the parser and the words, not a client payload.
    const n = taskNotificationOf('<task-notification>\n<task-id>wx</task-id>\n<status>failed</status>\n</task-notification>')
    expect(n).toEqual({ taskId: 'wx', toolUseId: null, status: 'failed' })
    expect(workflowRunCloseReason('completed')).toBe('the workflow finished')
    expect(workflowRunCloseLine('r', 'completed')).toBe('run r closed by the workflow finishing; no agent closed it')
    for (const s of ['failed', 'killed', null]) {
      expect(workflowRunCloseReason(s)).not.toMatch(/finish/)
      expect(workflowRunCloseLine('r', s)).not.toMatch(/finish/)
    }
    expect(workflowRunCloseLine('r', 'failed')).toBe('run r closed when its result arrived, the client\'s status "failed"; no agent closed it')
  })
})

// ── The confirmation round (V1, V2, V3) ──────────────────────────────

describe('a store that took the first migration 039 gets the launches table (V1)', () => {
  it('040 creates workflow_launches on a store recorded at 39 without it, and a launch is then kept', async () => {
    const w = world()
    await openCaptureWorld(w)
    // The first 039's shape: the registry's workflow_run column, no table.
    const db = new DatabaseSync(w.dbPath!)
    try {
      db.exec('DROP TABLE workflow_launches; PRAGMA user_version = 39')
      const report = runMigrations(openNodeSqlite(db), { migrate: true })
      expect(report.applied.map((a) => [a.version, a.kind])).toEqual([[40, 'additive'], [41, 'additive'], [42, 'additive'], [43, 'additive'], [44, 'additive'], [45, 'additive'], [46, 'additive'], [47, 'additive'], [48, 'additive'], [49, 'additive'], [50, 'additive'], [51, 'additive'], [52, 'additive'], [53, 'additive'], [54, 'additive'], [55, 'additive'], [56, 'additive']])
      expect((db.prepare('PRAGMA table_info(workflow_launches)').all() as Array<{ name: string }>).map((c) => c.name))
        .toEqual(['task_id', 'run', 'session_id', 'launched_at', 'launch_tool_use_id', 'ended_at', 'client_status', 'unlisted_at', 'unlisted_by', 'carried_by', 'list_seen_at'])
      // A second run of 040 on a store that has it changes nothing.
      db.exec('PRAGMA user_version = 39')
      expect(runMigrations(openNodeSqlite(db), { migrate: true }).applied.map((a) => a.version)).toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56])
    } finally { db.close() }
    const r = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, r.events)
    expect(rows(w.dbPath!, 'SELECT run FROM workflow_launches')).toEqual([{ run: runOf(r.events) }])
    expect(lanesOf(w, runOf(r.events))).toEqual(agentsOf(r.events).sort())
    expect(rows(w.dbPath!, "SELECT 1 FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  })
})

describe('a stale list never unlists a live workflow for good (V2)', () => {
  it('a list whose event happened before the launch was written does not unlist it', async () => {
    // Constructed from recorded payloads with the order changed: a
    // background Agent-tool subagent's recorded SubagentStop, whose list
    // names only that subagent, handled by this process's hook code after
    // the workflow's launch was written, though its event (this process's
    // hook start) happened before the launch. Its session id is the
    // workflow's.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, r.events, { lines: (l) => l <= r.launches[0]! })
    const stop = recordedSession(VERSION, 'agent-tool-background-return.ndjson').find((e) => e['hook_event_name'] === 'SubagentStop')!
    expect(listedWorkflowTasksOf(stop)).not.toContain(workflowLaunchOf(r.events[r.launches[0]!]!['tool_name'], r.events[r.launches[0]!]!['tool_response'])!.taskId)
    expect(HOOK_STARTED_AT / 1000).toBeLessThan((rows<{ t: number }>(w.dbPath!, 'SELECT launched_at AS t FROM workflow_launches')[0]!).t)
    noteBackgroundTasks(w.dbPath!, { ...stop, session_id: r.session })
    expect(rows(w.dbPath!, 'SELECT unlisted_at, unlisted_by FROM workflow_launches')).toEqual([{ unlisted_at: null, unlisted_by: null }])
    replayRecordedSession(w, r.events, { lines: (l) => l > r.launches[0]! })
    expect(lanesOf(w, runOf(r.events))).toEqual(agentsOf(r.events).sort())
  })

  it('a launch a later list names again is listed again, its trace kept, and its later subagents join', async () => {
    // Constructed from recorded payloads with the order changed, under one
    // session id: the launch; then a recorded Stop whose list is empty
    // (workflow-stopped-by-tool's last Stop), which unlists it; then the
    // launch's own recorded events, its second subagent's start moved after
    // the first subagent's stop, whose list names the task.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const emptyStop = recorded('workflow-stopped-by-tool.ndjson')
    const stopLine = emptyStop.events.findIndex((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)
    const starts = r.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))
    const firstStop = r.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(starts[1]!).toBeLessThan(firstStop)
    replayRecordedSession(w, r.events, { lines: (l) => l <= r.launches[0]! })
    replayRecordedSession(w, emptyStop.events, { sessionId: r.session, lines: (l) => l === stopLine })
    expect(rows<{ by: string }>(w.dbPath!, 'SELECT unlisted_by AS by FROM workflow_launches')).toEqual([{ by: 'Stop' }])
    replayRecordedSession(w, r.events, { lines: (l) => l === starts[0] })
    replayRecordedSession(w, r.events, { lines: (l) => l === firstStop })
    const [launch] = rows<{ unlisted_at: number | null; unlisted_by: string }>(w.dbPath!, 'SELECT unlisted_at, unlisted_by FROM workflow_launches')
    expect(launch!.unlisted_at).toBeNull()
    expect(launch!.unlisted_by).toMatch(/^Stop at [\d.]+, named again by SubagentStop at [\d.]+$/)
    replayRecordedSession(w, r.events, { lines: (l) => l === starts[1] })
    // The second, started once the list named the launch again, joined at
    // its start; the first, started while it was unlisted, joined nothing
    // then and was placed by its stop's transcript path (D669).
    expect(lanesOf(w, runOf(r.events))).toEqual([String(r.events[starts[0]!]!['agent_id']), String(r.events[starts[1]!]!['agent_id'])].sort())
    expect(rows<{ agent_id: string; by: string }>(w.dbPath!, 'SELECT agent_id, workflow_placed_by AS by FROM session_registry WHERE workflow_run IS NOT NULL ORDER BY started_at'))
      .toEqual([{ agent_id: String(r.events[starts[0]!]!['agent_id']), by: 'stop-path' }, { agent_id: String(r.events[starts[1]!]!['agent_id']), by: 'start' }])
  })
})

describe('an ordinary Stop\'s list takes no write lock where no launch is open (G-1, D1100)', () => {
  // Every recorded Stop carries `background_tasks` (159 of 159, 103 of them
  // `[]`): an ordinary session's list must not take the store's write lock
  // when nothing it could judge is open.
  const begins = (spy: { mock: { calls: unknown[][] } }): number => spy.mock.calls.filter((c) => /^\s*BEGIN\s+IMMEDIATE/i.test(String(c[0]))).length

  it('a recorded ordinary session\'s Stop with an empty list opens no write transaction for it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.319', 'manual-compaction.ndjson')
    const stopLine = events.findIndex((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)
    expect(stopLine).toBeGreaterThan(0)
    replayRecordedSession(w, events, { lines: (l) => l < stopLine })
    expect(rows(w.dbPath!, 'SELECT 1 FROM workflow_launches')).toEqual([])
    const spy = vi.spyOn(DatabaseSync.prototype, 'exec')
    try {
      noteBackgroundTasks(w.dbPath!, events[stopLine]!)
      expect(begins(spy)).toBe(0)
    } finally { spy.mockRestore() }
  })

  it('the same empty list still takes it, and unlists, where a launch of the session is open', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const ordinary = recordedSession('2.1.319', 'manual-compaction.ndjson')
    const stop = ordinary.find((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)!
    replayRecordedSession(w, r.events, { lines: (l) => l <= r.launches[0]! })
    const spy = vi.spyOn(DatabaseSync.prototype, 'exec')
    try {
      noteBackgroundTasks(w.dbPath!, { ...stop, session_id: r.session }, Date.now() / 1000 + 1)
      expect(begins(spy)).toBe(1)
    } finally { spy.mockRestore() }
    expect(rows<{ by: string }>(w.dbPath!, 'SELECT unlisted_by AS by FROM workflow_launches')).toEqual([{ by: 'Stop' }])
  })

  it('a session whose workflow has ended takes no write lock at a later Stop (recorded: the launch, then its result)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const ordinary = recordedSession('2.1.319', 'manual-compaction.ndjson')
    const stop = ordinary.find((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)!
    replayRecordedSession(w, r.events, { lines: (l) => l <= r.results[0]! })
    expect(rows<{ ended: number | null }>(w.dbPath!, 'SELECT ended_at AS ended FROM workflow_launches')).toEqual([{ ended: expect.any(Number) }])
    const spy = vi.spyOn(DatabaseSync.prototype, 'exec')
    try {
      noteBackgroundTasks(w.dbPath!, { ...stop, session_id: r.session }, Date.now() / 1000 + 1)
      expect(begins(spy)).toBe(0)
    } finally { spy.mockRestore() }
  })

  it('a session beside another session\'s open launch takes no write lock at its Stop (recorded: both sessions)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const events = recordedSession('2.1.319', 'manual-compaction.ndjson')
    const stopLine = events.findIndex((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)
    replayRecordedSession(w, events, { lines: (l) => l < stopLine })
    replayRecordedSession(w, r.events, { lines: (l) => l <= r.launches[0]! })
    expect(rows<{ ended: number | null }>(w.dbPath!, 'SELECT ended_at AS ended FROM workflow_launches')).toEqual([{ ended: null }])
    expect(String(events[stopLine]!['session_id'])).not.toBe(r.session)
    const spy = vi.spyOn(DatabaseSync.prototype, 'exec')
    try {
      noteBackgroundTasks(w.dbPath!, events[stopLine]!)
      expect(begins(spy)).toBe(0)
    } finally { spy.mockRestore() }
  })
})

describe('the close through the hook, and the open that fails closed (V3)', () => {
  it('a notification whose status is not completed closes the run in the client\'s word', async () => {
    // Constructed: the recorded result notification with its status word
    // changed from "completed" to "failed", run through the installed
    // hook's code. No recording holds a workflow notification of another
    // status.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    replayRecordedSession(w, r.events, { lines: (l) => l < r.results[0]! })
    const result = r.events[r.results[0]!]!
    const prompt = String(result['prompt'])
    expect(prompt).toContain('<status>completed</status>')
    w.sessionId = r.session
    runHook(w, 'user-prompt-submit', { ...result, cwd: w.proj, prompt: prompt.replace('<status>completed</status>', '<status>failed</status>') })
    const closes = kindRows(w, 'run-close', runOf(r.events))
    expect(closes).toHaveLength(1)
    expect(closes[0]!['content']).toBe(`run ${runOf(r.events)} closed when its result arrived, the client's status "failed"; no agent closed it`)
    expect(JSON.parse(String(closes[0]!['metadata_json']))).toMatchObject({ client_status: 'failed', closed_via: 'workflow-result' })
  })

  it('a subagent whose start lands before the launch is written joins nothing when its session holds no prompt (fail-closed)', async () => {
    // Constructed from the recording with the order changed: the session's
    // prompt is not replayed, and the first subagent's start comes before
    // the launch. With no prompt held, the open cannot tell the launch's
    // turn from an earlier one, so it joins no subagent it did not see
    // start inside that turn.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const launch = r.launches[0]!
    const firstStart = r.events.findIndex((e, i) => i > launch && e['hook_event_name'] === 'SubagentStart')
    replayRecordedSession(w, r.events, { lines: (l) => l < launch && r.events[l]!['hook_event_name'] !== 'UserPromptSubmit' })
    replayRecordedSession(w, r.events, { lines: (l) => l === firstStart })
    replayRecordedSession(w, r.events, { lines: (l) => l === launch })
    expect(rows(w.dbPath!, "SELECT 1 FROM staging WHERE role = 'user'")).toEqual([])
    expect(lanesOf(w, runOf(r.events))).toEqual([])
    expect(rows(w.dbPath!, 'SELECT run FROM workflow_launches')).toEqual([{ run: runOf(r.events) }])
  })

  it('a subagent whose start lands before the launch joins when the session\'s prompt is already drained, not staged (the drained fallback)', async () => {
    // The same order as above, but the session's prompt was replayed and
    // drained, and then left staging (the purge): only the journal holds
    // it. The open reads the turn from the drained prompt and joins the
    // subagent that started inside it.
    const w = world()
    await openCaptureWorld(w)
    const r = recorded('workflow-launch-and-result.ndjson')
    const launch = r.launches[0]!
    const firstStart = r.events.findIndex((e, i) => i > launch && e['hook_event_name'] === 'SubagentStart')
    replayRecordedSession(w, r.events, { lines: (l) => l < launch })
    await drainStaging(w)
    const db = new DatabaseSync(w.dbPath!)
    try { db.prepare("DELETE FROM staging WHERE role = 'user'").run() } finally { db.close() }
    expect(rows(w.dbPath!, "SELECT 1 FROM staging WHERE role = 'user'")).toEqual([])
    expect(rows(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.role') = 'user'")).toHaveLength(1)
    replayRecordedSession(w, r.events, { lines: (l) => l === firstStart })
    replayRecordedSession(w, r.events, { lines: (l) => l === launch })
    expect(lanesOf(w, runOf(r.events))).toEqual([String(r.events[firstStart]!['agent_id'])])
  })
})
