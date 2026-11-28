/**
 * journal-workflow-reading, unit fx11-mix: the D522 outline's row of 3
 * subagents, 1 worker and a brief, bound from r-mix (2.1.332).
 *
 * r-mix is a session typed by a script (README, 2.1.332): a brief for the
 * type "reviewer" under the run "login-rework" and the key "login-form";
 * one workflow of three subagents, the reviewer ("agent-a01" of the
 * D522 small-run steps), a default subagent and a turn-limited one that
 * sends no stop; the reviewer starts a headless worker with
 * `treecontext run` from its shell and waits for it, then writes a
 * checkpoint and hands back "s1".
 *
 * How it is replayed. The recorded worker is a session of its own (it
 * starts and ends inside the reviewer's call): its lines are left out and
 * the worker is run through the door this build ships (the ticket the
 * recorded command spells, the test's stand-in as the `claude -p` child),
 * at the moment of the call, as journal-workflow-workers does; the call's
 * output names the recorded worker's session, which the door's own
 * replaces. The two recorded treecontext_insert calls (the brief, the
 * reviewer's checkpoint) are made through this build's server at their
 * recorded moments (the briefs feature's bridge, D802): a hook event
 * alone writes nothing for an MCP call. Nothing else of the recording
 * changes.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type RunWorld, openRunWorld } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, runWorker, type ReplayedEvent } from '../standins.js'
import { drainStaging } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { type TicketFields } from '../../../src/ticket.js'
import { runInvocationsOf } from '../../../src/worker-starts.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { type WorkflowReadingWorld, type RunReadOf } from './journal-workflow-reading.steps.js'

interface Fx11World extends WorkflowReadingWorld, RunWorld {
  mix?: { agents: Record<string, string>; worker: string; writer: string; call: number }
}

const VERSION = '2.1.332'
const FILE = 'r-mix.ndjson'

export const workflowReadingFx11MixDefiner = (reg: Registry<Fx11World>): void => {
  const runReadOf = (w: Fx11World): RunReadOf => {
    const rr = w.read!['run_read'] as RunReadOf | undefined
    expect(rr, 'the read of the run carries no run_read section').toBeDefined()
    return rr!
  }

  // The recorded worker's session: the one whose first prompt is the door's.
  const workerSessions = (events: Array<Record<string, unknown>>): Set<string> =>
    new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are ')).map((e) => String(e['session_id'])))

  reg.define(/^the workflow run "r7" of (3) subagents and (1) workers: (2) ended with a summary and (1) ended without a stop event, (1) of the (3) having worked under a brief of the run "login-rework"$/, async (w: Fx11World, subagents: unknown, workers: unknown, summarized: unknown, nostop: unknown, briefed: unknown, _of: unknown) => {
    const wf = recordedWorkflow(FILE, VERSION)
    const events = wf.events
    const typeOf = (t: string): string => String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
    const agents = { reviewer: typeOf('reviewer'), default: typeOf('workflow-subagent'), limited: typeOf('limited1') }
    const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stops = new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStop' && starts.includes(String(e['agent_id']))).map((e) => String(e['agent_id'])))
    expect(starts).toHaveLength(Number(subagents))
    expect(stops.size).toBe(Number(summarized))
    expect(starts.filter((id) => !stops.has(id))).toHaveLength(Number(nostop))
    // The one worker: the reviewer's shell call that runs `treecontext run`.
    const skip = workerSessions(events)
    expect(skip.size, 'the recording holds one worker session').toBe(Number(workers))
    const callAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agents.reviewer && e['tool_name'] === 'Bash' && /\btreecontext run\b/.test(String((e['tool_input'] as Record<string, unknown>)['command'])))
    expect(callAt, 'the reviewer started the worker with treecontext run').toBeGreaterThan(-1)
    const inv = runInvocationsOf(String((events[callAt]!['tool_input'] as Record<string, unknown>)['command']))
    expect(inv).toHaveLength(1)
    const ticket: TicketFields = { run: inv[0]!.run!, role: inv[0]!.role!, noKey: true, parent: { id: inv[0]!.parent! } }
    const recordedWorker = /\(session (worker-[0-9a-f]+)[,)]/.exec(String((events[callAt]!['tool_response'] as Record<string, unknown>)['stdout']))![1]!
    // The brief: the recorded insert of the main agent, for the type reviewer.
    const briefAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' && (e['tool_input'] as { metadata?: Record<string, unknown> }).metadata?.['kind'] === 'brief')
    expect((events[briefAt]!['tool_input'] as { metadata: Record<string, unknown> }).metadata).toMatchObject({ brief_for: 'reviewer', run: 'login-rework', key: 'login-form' })
    const checkpointAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === agents.reviewer && e['tool_name'] === 'mcp__treecontext__treecontext_insert')
    expect(checkpointAt).toBeGreaterThan(callAt)

    Object.assign(w, { run: wf.run, label: wf.label, events, resultAt: wf.resultLine, started: starts, stopped: [...stops] })
    await openRunWorld(w, { sessionStart: false })
    clientRunFilesBeside(w, VERSION, wf.file)

    const main = String(events[0]!['session_id'])
    const client = await mcpOver(w, { ccSessionId: main, projectDir: w.proj! })
    delete w.client
    delete w.clientSession
    const replies: Record<string, string> = {}
    let from = 0
    const upTo = (to: number, bridge: Record<string, string> = {}): void => {
      const start = from
      replayRecordedSession(w, events, { lines: (l, e) => l >= start && l <= to && !skip.has(String(e['session_id'])), insertReplies: replies, doorWorkerSessions: bridge })
      from = Math.max(from, to + 1)
    }
    const insert = async (line: number): Promise<void> => {
      upTo(line)
      const pre = events[line]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
    }
    await insert(briefAt)
    await drainStaging(w)
    upTo(callAt - 1)
    // The door runs the worker to its end before the call returns.
    const out = await runWorker(w, { spawner: 'wrapper', ticket, prompt: 'Reply with only the word ok.', plan: { first: { notes: 1, label: 'worker note', print: 'ok' } } }, 'worker-1')
    expect(out.exitCode, out.stderr).toBe(0)
    expect(out.sessionId).toMatch(/^worker-[0-9a-f]+$/)
    upTo(checkpointAt - 1, { [recordedWorker]: out.sessionId! })
    await insert(checkpointAt)
    await drainStaging(w)
    upTo(wf.resultLine - 1)
    await drainStaging(w)
    // The result arrives: the line the journal emits beside it is kept.
    w.beside = emittedBeside(replayRecordedSession(w, events, { lines: (l) => l === wf.resultLine }), wf.resultLine)
    w.mix = { agents, worker: out.sessionId!, writer: agents.reviewer, call: callAt }
  })

  reg.define(/^the agent that reads the run sees the run's facts and its counts for the whole run: (3) subagents, (2) ended with a summary, (1) ended without a stop event, (1) under a brief and (1) workers$/, (w: Fx11World, subagents: unknown, summarized: unknown, nostop: unknown, briefed: unknown, workers: unknown) => {
    const rr = runReadOf(w)
    expect(rr.facts).toMatchObject({ run: w.run!, label: { text: `"${w.label!}"`, mark: "the client's words" }, state: 'closed', launched: 'once' })
    expect(rr.counts).toEqual({
      subagents: Number(subagents), ended_with_a_summary: Number(summarized), stopped_leaving_no_summary: 0,
      ended_without_a_stop_event: Number(nostop), 'not yet ended': 0, under_a_brief: Number(briefed), workers: Number(workers),
    })
    // The counts are the line's: the one the hook put beside the result.
    expect(oneLineBeside(w)).toContain(`: ${String(subagents)} subagents, ${String(summarized)} ended with a summary, 0 stopped leaving no summary, ${String(nostop)} ended without a stop event; ${String(workers)} worker apart from them.`)
  })

  reg.define(/^the agent sees each of the (1) that ended without a stop event named with its id, its label when known and what its lane holds$/, (w: Fx11World, nostop: unknown) => {
    const rr = runReadOf(w)
    expect(rr.named).toHaveLength(Number(nostop))
    const n = rr.named[0]!
    expect(n.agent_id).toBe(w.mix!.agents.limited)
    expect(n.label).toEqual({ text: '"s3"', mark: "the client's words" })
    expect(n.lane_holds).toMatch(/1 tool call/)
  })

  reg.define(/^the agent sees each of the (1) that worked under a brief named with the run "login-rework"$/, (w: Fx11World, briefed: unknown) => {
    const rr = runReadOf(w)
    expect(rr.under_a_brief).toHaveLength(Number(briefed))
    expect(rr.under_a_brief[0]).toMatchObject({ agent_id: w.mix!.agents.reviewer, brief_run: 'login-rework' })
  })

  reg.define(/^the agent sees each of the (1) workers under the subagent that started it$/, (w: Fx11World, workers: unknown) => {
    const rr = runReadOf(w)
    expect(rr.workers.count).toBe(Number(workers))
    const tree = rr.workers.tree as Array<{ lane: string; workers: Array<{ lane: string; started_by: string }> }>
    expect(tree).toHaveLength(1)
    expect(tree[0]!.lane).toBe(w.mix!.agents.reviewer)
    expect(tree[0]!.workers.map((x) => x.lane)).toEqual([w.mix!.worker])
    expect(tree[0]!.workers[0]!.started_by).toBe(w.mix!.agents.reviewer)
  })
}
