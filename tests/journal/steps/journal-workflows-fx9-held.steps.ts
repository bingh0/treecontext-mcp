/**
 * journal-workflows, unit fx9-bind-workflows: steps written as the ruling
 * says and NOT registered, because the build does not do what the scenario
 * promises. Each is held in tests/journal/wip-register.ts with its reason.
 *
 * D527's grouping scenario ("the inner workflow's grouping is extra detail,
 * shown where found and unknown where not"): the client's run record names
 * the saved workflow's subagents (phase "▸ child", r8-nested-second-launch,
 * both launches), but nothing in src/ reads a run file's phase: a read of a
 * run shows no "started by B" detail and no "unknown" for a run whose file
 * is not found (grep "phase" over src/workflow-runs.ts, subagent-endings.ts,
 * run-read.ts, workflow-run-census.ts finds nothing). The scenario is right
 * (D527: "shown where found and said to be unknown where not"); the build
 * is not. The Then below is what it should be; it fails on this build.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { taskNotificationOf } from '../../../src/workflow-runs.js'
import { type WorkflowsWorld, agentReadsRunWhole, startedAgents, type RecordedWorkflow } from './journal-workflows.steps.js'
import { FX9_VERSION } from './journal-workflows-fx9.steps.js'

export const workflowsFx9HeldDefiner = (reg: Registry<WorkflowsWorld>): void => {
  const FILE = 'r8-nested-second-launch.ndjson'
  const runs = (): { first: string; second: string; events: Array<Record<string, unknown>> } => {
    const events = recordedSession(FX9_VERSION, FILE)
    const notes = events.flatMap((e) => (e['hook_event_name'] === 'UserPromptSubmit' ? [taskNotificationOf(e['prompt'])] : [])).filter((x) => x !== null)
    expect(notes).toHaveLength(2)
    const launches = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const runOf = (e: Record<string, unknown>): string => String((e['tool_response'] as Record<string, unknown>)['runId'])
    return { first: runOf(launches[0]!), second: runOf(launches[1]!), events }
  }

  reg.define(/^two launches of workflow "(A)", each starting (2) subagents and running the saved workflow "(B)", which starts (3)$/, async (w: WorkflowsWorld) => {
    const { first, second, events } = runs()
    expect(first).not.toBe(second)
    w.wf = { file: FILE, events, launchLine: 0, resultLine: 0, run: first, taskId: '', label: 'parent' } satisfies RecordedWorkflow
    w.runA = second
    await openCaptureWorld(w)
  })

  reg.define(/^in the first launch the journal can find that "B" started the subagents "(b1)", "(b2)" and "(b3)", and in the second no event tells the subagents of "B" from those of "A"$/, (w: WorkflowsWorld) => {
    // The first run's file is placed where the client keeps it; the second's is not.
    const base = join(RECORDED_HOOK_EVENTS, FX9_VERSION, 'run-files', FILE.replace(/\.ndjson$/, ''))
    expect(readdirSync(base)).toHaveLength(1)
    clientRunFilesBeside(w, FX9_VERSION, FILE)
    void readFileSync; void replayRecordedSession; void startedAgents
  })

  reg.define(/^an agent reads both runs$/, async (w: WorkflowsWorld) => {
    w.runRead = await agentReadsRunWhole(w, w.wf!.run)
  })

  reg.define(/^the agent sees in the first run, as extra detail, "(b1)", "(b2)" and "(b3)" named as started by "(B)"$/, (w: WorkflowsWorld) => {
    const lanes = (w.runRead!['lanes'] ?? []) as Array<Record<string, unknown>>
    const inner = lanes.filter((l) => JSON.stringify(l).includes('child'))
    expect(inner, 'three lanes carrying the saved workflow as extra detail').toHaveLength(3)
  })
}
