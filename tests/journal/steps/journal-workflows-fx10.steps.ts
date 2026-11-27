/**
 * journal-workflows, unit fx10-read: D651, a workflow subagent run in a
 * temporary worktree of its own.
 *
 * Recording: workflow-subagent-in-worktree (2.1.328): the workflow "wtree"
 * (the scenario's "audit"), 2 subagents, the one the run file labels "a1"
 * with `isolation: 'worktree'`, 2 Bash calls each, each ending with a final
 * message. The worktree subagent's events carry the cwd
 * `/probe/work/.claude/worktrees/<run>-1`; everything else is as for the
 * other. The replay hands each hook the event's OWN recorded cwd, the
 * recorded project directory `/probe/work` being the world's project
 * (replayRecordedSession `recordedCwd`; finding E-4 of the beta.5 gate: by
 * default every event's cwd is the project). The worktree's directory is
 * made in the world before the replay, as the client had made it before
 * the subagent started: the world's project a git repository and the
 * worktree added with git at that path (the client's own act, which no
 * hook carries).
 */
import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { replayedCwd } from '../standins.js'
import { OUTCOME_WITH_SUMMARY, RAN_IN_TEMPORARY_WORKTREE, EXTRA_DETAIL_MARK } from '../../../src/subagent-endings.js'
import { type WorkflowsWorld, recordedWorkflow, namedByLabel, replayUntilResult, startedAgents, agentReadsRunWhole, sql } from './journal-workflows.steps.js'

const VERSION = '2.1.328'
const FILE = 'workflow-subagent-in-worktree.ndjson'
const ROOT = '/probe/work'
/** The scenario's workflow name as the recording names it. */
const RECORDED_AS: Record<string, string> = { audit: 'wtree' }

interface Fx10Lane { agent_id: string; outcome: string; summary: string | null; ran_in?: { mark: string; reads: string; cwd: string } }

export const workflowsFx10Definer = (reg: Registry<WorkflowsWorld>): void => {
  reg.define(/^the workflow "(audit)" whose script runs the subagent "(a1)" in a temporary worktree of its own and the subagent "(a2)" in the main checkout, each making (2) tool calls and ending with a final message$/, async (w: WorkflowsWorld, name: unknown, a1: unknown, a2: unknown, calls: unknown) => {
    w.wf = recordedWorkflow(FILE, VERSION)
    expect(w.wf.label).toBe(RECORDED_AS[String(name)])
    w.named = namedByLabel(VERSION, w.wf, [String(a1), String(a2)])
    const ev = w.wf.events
    const startOf = (id: string): Record<string, unknown> => ev.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === id)!
    const worktree = String(startOf(w.named[String(a1)]!)['cwd'])
    // The recording: a1 in the client's worktree for this run, a2 in the project.
    expect(worktree).toBe(`${ROOT}/.claude/worktrees/${w.wf.run}-1`)
    expect(startOf(w.named[String(a2)]!)['cwd']).toBe(ROOT)
    for (const n of [a1, a2]) {
      const id = w.named[String(n)]!
      expect(ev.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id), `${String(n)}'s calls`).toHaveLength(Number(calls))
      const stop = ev.filter((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
      expect(stop).toHaveLength(1)
      expect(stop[0]!['last_assistant_message'], `${String(n)} ends with a final message`).toEqual(expect.stringMatching(/\S/))
      // Every event of a subagent carries its start's cwd.
      for (const e of ev.filter((x) => x['agent_id'] === id)) expect(e['cwd']).toBe(startOf(id)['cwd'])
    }
    await openCaptureWorld(w)
    // The checkout the client worked in was a git repository, and the
    // client made the subagent's worktree with git before it started it
    // (`isolation: 'worktree'`): the world's project is made one, and the
    // worktree added at the path the recording names, under it.
    const git = (...a: string[]): void => { execFileSync('git', a, { cwd: w.proj!, stdio: 'ignore' }) }
    git('init', '-q')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
    mkdirSync(join(w.proj!, '.claude', 'worktrees'), { recursive: true })
    git('worktree', 'add', '-q', replayedCwd(w, worktree, ROOT))
    w.recordedCwdRoot = ROOT
    replayUntilResult(w)
  })

  reg.define(/^a reader of the store by plain SQL finds the lane of "(a1)" holding its (2) tool call rows and its summary, naming the run for "(audit)", as the lane of "(a2)" does$/, async (w: WorkflowsWorld, a1: unknown, calls: unknown, _audit: unknown, a2: unknown) => {
    await drainStaging(w)
    for (const n of [a1, a2]) {
      const id = w.named![String(n)]!
      const rows = sql<{ tool: string | null; kind: string | null; run: string | null; use: string | null }>(w,
        `SELECT json_extract(metadata_json, '$.tool_name') AS tool, json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$._writer_run') AS run,
                json_extract(metadata_json, '$.tool_use_id') AS use
           FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?`, id)
      const recorded = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id).map((e) => String(e['tool_use_id'])).sort()
      expect(rows.filter((r) => r.tool !== null).map((r) => r.use).sort(), `${String(n)}: its ${String(calls)} tool call rows`).toEqual(recorded)
      expect(recorded).toHaveLength(Number(calls))
      expect(rows.filter((r) => r.kind === 'subagent-summary'), `${String(n)}: its summary`).toHaveLength(1)
      for (const r of rows) expect(r.run, `${String(n)}: each row names the run`).toBe(w.wf!.run)
      expect(sql(w, 'SELECT workflow_run AS run FROM session_registry WHERE agent_id = ?', id)).toEqual([{ run: w.wf!.run }])
    }
  })

  reg.define(/^the reader finds (2) lanes for the run's subagents and none named for the worktree$/, (w: WorkflowsWorld, n: unknown) => {
    const lanes = sql<{ agent: string; worktree: string | null }>(w, 'SELECT agent_id AS agent, worktree FROM session_registry WHERE workflow_run = ? ORDER BY agent_id', w.wf!.run)
    expect(lanes.map((l) => l.agent).sort()).toEqual(startedAgents(w.wf!).sort())
    expect(lanes).toHaveLength(Number(n))
    const name = `${w.wf!.run}-1`
    // No registration of any kind, and no row, named for the worktree.
    expect(sql(w, "SELECT session_id, agent_id FROM session_registry WHERE worktree = ? OR (worktree IS NOT NULL AND worktree LIKE '%' || ? || '%')", name, w.wf!.run)).toEqual([])
    expect(sql(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$._worktree') = ?", name)).toEqual([])
    // The session's own registration and its two lanes: nothing else registered.
    expect(sql<{ n: number }>(w, 'SELECT COUNT(*) AS n FROM session_registry')[0]!.n).toBe(Number(n) + 1)
  })

  reg.define(/^an agent that reads the lane of "(a1)" sees, as extra detail, that "a1" ran in a temporary worktree$/, async (w: WorkflowsWorld, a1: unknown) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
    const lanes = (w.runRead['lanes'] ?? []) as Fx10Lane[]
    const lane = lanes.find((l) => l.agent_id === w.named![String(a1)])
    expect(lane, 'the read lists the lane of a1').toBeDefined()
    expect(lane!.ran_in).toEqual({ mark: EXTRA_DETAIL_MARK, reads: RAN_IN_TEMPORARY_WORKTREE, cwd: replayedCwd(w, `${ROOT}/.claude/worktrees/${w.wf!.run}-1`, ROOT) })
    expect(RAN_IN_TEMPORARY_WORKTREE).toMatch(/temporary worktree/)
    // a2 ran in its session's directory: its lane says nothing of where.
    const other = lanes.find((l) => l.agent_id === w.named!['a2'])
    expect(other).toBeDefined()
    expect(other!.ran_in).toBeUndefined()
  })

  reg.define(/^the agent that reads the run sees "(a1)" and "(a2)" each ended with a summary, the run counting (2) subagents$/, (w: WorkflowsWorld, a1: unknown, a2: unknown, n: unknown) => {
    const lanes = (w.runRead!['lanes'] ?? []) as Fx10Lane[]
    for (const x of [a1, a2]) {
      const l = lanes.find((y) => y.agent_id === w.named![String(x)])
      expect([l?.outcome, typeof l?.summary], String(x)).toEqual([OUTCOME_WITH_SUMMARY, 'string'])
    }
    const counts = ((w.runRead!['run_read'] as Record<string, unknown>)['counts'] as Record<string, unknown>)
    expect(counts['subagents']).toBe(Number(n))
    expect(counts['ended_with_a_summary']).toBe(Number(n))
  })
}
