/**
 * journal-workflows: D527's grouping scenario ("the inner workflow's
 * grouping is extra detail, shown where found and unknown where not").
 * Written HELD in unit fx9-bind-workflows (nothing in src/ read a run
 * record's phase); built and registered in unit fx10-read: the client's run
 * record groups the subagents a saved workflow started under a phase of kind
 * `child` (its title, "▸ child"), and a lane read gives that as extra detail
 * (`inner_workflow` on each lane, `run_file.inner_workflows` for the run),
 * "unknown" where the record cannot be read.
 *
 * Recording: r8-nested-second-launch (2.1.332): the same script ("parent",
 * 2 subagents of its own, then the saved workflow "child" of 3) launched
 * twice in one session, 2 runs, 10 starts and 10 stops. The scenario's
 * names are held to the recording: "A" is the launched workflow "parent",
 * "B" the saved workflow "child" (its phase "▸ child" in the run record),
 * "b1".."b3" the subagents the run file labels "inner-1".."inner-3".
 *
 * The first run's run files are placed as the client kept them; the
 * second's are left out (the committed files of that run absent from the
 * replay, nothing edited): no hook event tells the subagents of "B" from
 * those of "A" (they are alike in shape, README 2.1.327 workflow-nested),
 * so for the second run the journal has nothing to find them by.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { taskNotificationOf, workflowLaunchOf } from '../../../src/workflow-runs.js'
import { type WorkflowsWorld, agentReadsRunWhole, type RecordedWorkflow } from './journal-workflows.steps.js'
import { FX9_VERSION } from './journal-workflows-fx9.steps.js'

const FILE = 'r8-nested-second-launch.ndjson'
/** The scenario's workflow names as the recording names them. */
const RECORDED_NAME: Record<string, string> = { A: 'parent', B: 'child' }

interface GroupingRuns { first: string; second: string; reads?: Record<string, Record<string, unknown>> }
const groupingOf = new WeakMap<WorkflowsWorld, GroupingRuns>()

/** The committed run journal of one run, read as a file only to hold the
 *  scenario's names to the recording: each started agent's label and phase. */
function startedOf(run: string): Array<{ agentId: string; label: string; phase: string }> {
  const base = join(RECORDED_HOOK_EVENTS, FX9_VERSION, 'run-files', FILE.replace(/\.ndjson$/, ''))
  const sessions = readdirSync(base)
  expect(sessions, 'one session folder of run files').toHaveLength(1)
  return readFileSync(join(base, sessions[0]!, 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['type'] === 'started')
    .map((l) => ({ agentId: String(l['agentId']), label: String(l['label']), phase: String(l['phase']) }))
}

interface Lane { agent_id: string; outcome: string; inner_workflow?: unknown }
const lanesOfRead = (read: Record<string, unknown>): Lane[] => (read['lanes'] ?? []) as Lane[]
const runFileOf = (read: Record<string, unknown>): Record<string, unknown> => (read['run_file'] ?? {}) as Record<string, unknown>
const clientWords = (text: string): Record<string, string> => ({ text: `"${text}"`, mark: "the client's words", detail: 'extra detail', from: "the client's run record" })

export const workflowsFx9HeldDefiner = (reg: Registry<WorkflowsWorld>): void => {
  reg.define(/^two launches of workflow "(A)", each starting (2) subagents and running the saved workflow "(B)", which starts (3)$/, async (w: WorkflowsWorld, a: unknown, own: unknown, b: unknown, inner: unknown) => {
    const events = recordedSession(FX9_VERSION, FILE)
    const launches = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
    expect(launches, 'two launches').toHaveLength(2)
    expect(launches.map((l) => l.label)).toEqual([RECORDED_NAME[String(a)], RECORDED_NAME[String(a)]])
    const [first, second] = launches.map((l) => l.run) as [string, string]
    expect(first).not.toBe(second)
    const notes = events.flatMap((e) => (e['hook_event_name'] === 'UserPromptSubmit' ? [taskNotificationOf(e['prompt'])] : [])).filter((x) => x !== null)
    expect(notes, 'a result for each launch').toHaveLength(2)
    // Each launch: its own subagents and the saved workflow's, by the run file.
    for (const run of [first, second]) {
      const s = startedOf(run)
      expect(s.filter((x) => x.phase === `▸ ${RECORDED_NAME[String(b)]!}`), `${run}: the saved workflow's subagents`).toHaveLength(Number(inner))
      expect(s.length - Number(inner), `${run}: the launched workflow's own subagents`).toBe(Number(own))
    }
    w.wf = { file: FILE, events, launchLine: 0, resultLine: 0, run: first, taskId: '', label: RECORDED_NAME[String(a)]! } satisfies RecordedWorkflow
    w.runA = second
    groupingOf.set(w, { first, second })
    await openCaptureWorld(w)
  })

  reg.define(/^in the first launch the journal can find that "B" started the subagents "(b1)", "(b2)" and "(b3)", and in the second no event tells the subagents of "B" from those of "A"$/, async (w: WorkflowsWorld, ...names: unknown[]) => {
    const g = groupingOf.get(w)!
    // b1..b3: the subagents the run file labels inner-1..inner-3 in the first run.
    const started = startedOf(g.first)
    w.named = Object.fromEntries(names.map((n, i) => {
      const hit = started.filter((s) => s.label === `inner-${i + 1}`)
      expect(hit, `the run file labels one subagent inner-${i + 1}`).toHaveLength(1)
      return [String(n), hit[0]!.agentId]
    }))
    // The first run's files where the client kept them; the second's left out.
    const left = clientRunFilesBeside(w, FX9_VERSION, FILE, { leaveOut: (p) => p.includes(g.second) })
    expect(left.sort()).toEqual([`${readdirSync(join(RECORDED_HOOK_EVENTS, FX9_VERSION, 'run-files', FILE.replace(/\.ndjson$/, '')))[0]!}/subagents/workflows/${g.second}/journal.jsonl`, `${readdirSync(join(RECORDED_HOOK_EVENTS, FX9_VERSION, 'run-files', FILE.replace(/\.ndjson$/, '')))[0]!}/workflows/${g.second}.json`].sort())
    replayRecordedSession(w, w.wf!.events)
    await drainStaging(w)
  })

  reg.define(/^an agent reads both runs$/, async (w: WorkflowsWorld) => {
    const g = groupingOf.get(w)!
    g.reads = { [g.first]: await agentReadsRunWhole(w, g.first), [g.second]: await agentReadsRunWhole(w, g.second) }
    w.runRead = g.reads[g.first]!
  })

  reg.define(/^the agent sees in the first run, as extra detail, "(b1)", "(b2)" and "(b3)" named as started by "(B)"$/, (w: WorkflowsWorld, b1: unknown, b2: unknown, b3: unknown, b: unknown) => {
    const g = groupingOf.get(w)!
    const read = g.reads![g.first]!
    const phase = `▸ ${RECORDED_NAME[String(b)]!}`
    const inner = [b1, b2, b3].map((n) => w.named![String(n)]!)
    expect(runFileOf(read)['inner_workflows']).toEqual([{ workflow: clientWords(phase), started: expect.arrayContaining(inner) }])
    expect((runFileOf(read)['inner_workflows'] as Array<{ started: string[] }>)[0]!.started).toHaveLength(3)
    const lanes = lanesOfRead(read)
    for (const id of inner) expect(lanes.find((l) => l.agent_id === id)?.inner_workflow, `${id} named as started by ${phase}`).toBe(`"${phase}"`)
    const outer = lanes.filter((l) => !inner.includes(l.agent_id))
    expect(outer).toHaveLength(2)
    for (const l of outer) expect(l.inner_workflow).toBe("none: the run's own script started it")
  })

  reg.define(/^the agent sees in the second run, as extra detail, that which of the (5) subagents "B" started is unknown$/, (w: WorkflowsWorld, n: unknown) => {
    const g = groupingOf.get(w)!
    const read = g.reads![g.second]!
    expect(runFileOf(read)['inner_workflows']).toBe('unknown')
    const lanes = lanesOfRead(read)
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect(l.inner_workflow).toBe('unknown')
  })

  reg.define(/^the agent sees each run list (5) subagents, each with its own lane, and the same outcome counts$/, (w: WorkflowsWorld, n: unknown) => {
    const g = groupingOf.get(w)!
    const [x, y] = [g.reads![g.first]!, g.reads![g.second]!]
    for (const [run, read] of [[g.first, x], [g.second, y]] as const) {
      const ids = lanesOfRead(read).map((l) => l.agent_id)
      expect(new Set(ids).size, `${run}: ${n} lanes, each its own`).toBe(Number(n))
      expect(ids.sort()).toEqual(startedOf(run).map((s) => s.agentId).sort())
      expect(((read['run_read'] as Record<string, unknown>)['counts'] as Record<string, unknown>)['subagents']).toBe(Number(n))
    }
    expect(x['outcomes']).toEqual(y['outcomes'])
    expect((x['outcomes'] as Record<string, number>)['ended with a summary']).toBe(Number(n))
  })
}
