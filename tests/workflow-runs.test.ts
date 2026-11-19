/**
 * A dynamic workflow's run and its lanes (src/workflow-runs.ts, D487, D488,
 * D509, D510, D517, D527, D560), below the charter: what the charter's
 * bound scenarios do not reach, or reach at one size only. Payloads are
 * the client's own, recorded from Claude Code 2.1.327 and replayed through
 * the commands install wires, wherever a recording holds the case; the
 * library-level cases name the store's own inputs.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, RECORDED_HOOK_EVENTS } from './journal/standins.js'
import { gapLedgerPaths } from '../src/hooks/gap-ledger.js'
import { workflowLaunchOf, taskNotificationOf, workflowRunCloseLine, WORKFLOW_SUBAGENT_TYPE } from '../src/workflow-runs.js'
import { registerSubagent, registerSelf } from '../src/persistence/session-registry.js'
import { anchorKeyOf } from '../src/dedup-identity.js'
import { RUN_ROWS_SQL } from '../src/runs.js'
import { existsSync } from 'node:fs'

const VERSION = '2.1.327'
const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const rows = <T = Record<string, unknown>>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const recordings = (): string[] => readdirSync(join(RECORDED_HOOK_EVENTS, VERSION)).filter((f) => f.endsWith('.ndjson'))

describe('what the client sends for a workflow, read from every recording', () => {
  it('every recorded Workflow launch names its run, task and name; no other call is a launch', () => {
    let launches = 0
    for (const f of recordings()) {
      for (const e of recordedSession(VERSION, f)) {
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
    // stall x2, endings, validation, identical, nested, launch, stopped x2
    // (the relaunch twice), terminal x2
    expect(launches).toBeGreaterThanOrEqual(11)
  })

  it('every recorded task notification names its task; an ordinary prompt is none', () => {
    let seen = 0
    for (const f of recordings()) {
      for (const e of recordedSession(VERSION, f)) {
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

  it('a subagent whose start was seen before its launch was written joins the run at the open', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, 'workflow-launch-and-result.ndjson')
    const launchEvent = events.find((e) => workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
    const launch = workflowLaunchOf(launchEvent['tool_name'], launchEvent['tool_response'])!
    const db = w.store!.store.database
    const where = { worktree: null, branch: null, cwd: w.proj!, toplevel: null, commonDir: null }
    registerSelf(db, 's1', where, 1)
    registerSubagent(db, 's1', 'early', WORKFLOW_SUBAGENT_TYPE, where, 2)
    registerSubagent(db, 's1', 'helper', 'Explore', where, 2)
    const r = w.store!.openWorkflowRun({ sessionId: 's1', launch, at: 3 })
    expect(r).toMatchObject({ opened: true, joined: 1 })
    expect(rows(w.dbPath!, 'SELECT agent_id, workflow_run FROM session_registry WHERE agent_id != \'\' ORDER BY agent_id'))
      .toEqual([{ agent_id: 'early', workflow_run: launch.run }, { agent_id: 'helper', workflow_run: null }])
    // A second launch of the same run records nothing new.
    expect(w.store!.openWorkflowRun({ sessionId: 's1', launch, at: 4 })).toMatchObject({ opened: false, joined: 0 })
  })

  it('with two workflow runs of one session open, a new subagent joins neither: no event says which', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.store!.store.database
    const where = { worktree: null, branch: null, cwd: w.proj!, toplevel: null, commonDir: null }
    registerSelf(db, 's1', where, 1)
    const launches = recordings().flatMap((f) => recordedSession(VERSION, f)).map((e) => workflowLaunchOf(e['tool_name'], e['tool_response'])).filter((l) => l !== null)
    const [first, second] = [launches[0]!, launches.find((l) => l.run !== launches[0]!.run)!]
    w.store!.openWorkflowRun({ sessionId: 's1', launch: first, at: 2 })
    registerSubagent(db, 's1', 'late', WORKFLOW_SUBAGENT_TYPE, where, 3)
    expect(w.store!.openWorkflowRun({ sessionId: 's1', launch: second, at: 4 })).toMatchObject({ opened: true, joined: 0 })
    expect(rows(w.dbPath!, "SELECT workflow_run FROM session_registry WHERE agent_id = 'late'")).toEqual([{ workflow_run: null }])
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
