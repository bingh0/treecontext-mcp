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
import { type RunWorld, openRunWorld, seedCheckpoints, readerOf } from '../run-world.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnCli } from '../../helpers/cli-spawn.js'
import { keyLookupReply, type KeyLookup } from '../../../src/key-lookup.js'
import { RUN_ROWS_SQL } from '../../../src/runs.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, runWorker } from '../standins.js'
import { drainStaging } from '../capture-harness.js'
import { mcpOver } from '../world.js'
import { type TicketFields } from '../../../src/ticket.js'
import { runInvocationsOf } from '../../../src/worker-starts.js'
import { recordedWorkflow, emittedBeside, oneLineBeside } from './journal-workflows.steps.js'
import { launchesOf } from './journal-workflow-briefs.steps.js'
import { taskNotificationOf } from '../../../src/workflow-runs.js'
import { type WorkflowReadingWorld, type RunReadOf } from './journal-workflow-reading.steps.js'

interface Fx11World extends WorkflowReadingWorld, RunWorld {
  mix?: { agents: Record<string, string>; worker: string; writer: string; call: number }
  /** The harness-reads scenario: the recorded launch, its reviewer, the lookups and the export. */
  hr?: { run: string; reviewer: string; lanes: string[]; lookups: Record<string, KeyLookup>; file?: { head: Record<string, unknown>; nodes: Array<{ nodeId: string; content: string; createdAt: number; metadata: Record<string, unknown> | null }> }; rows?: Array<Record<string, unknown>> }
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
    // The brief the Given names: one row, for the type of the one subagent under it.
    expect(readerOf(w).prepare("SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief' AND json_extract(metadata_json, '$.run') = 'login-rework'").get()).toEqual({ n: Number(briefed) })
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

  // ── D479: a harness reads a workflow's run by the means it reads its own ──
  // The first launch of workflow-reviewers-one-then-one-then-two (2.1.330):
  // one session, a brief of the main agent for the type "reviewer" under
  // the run "login-rework" and the key "login-form", then a launch of one
  // reviewer and two default subagents, each ending with a summary; the
  // reviewer writes checkpoint number 1 under that run and key. The two
  // recorded inserts are made through this build's server at their
  // recorded moments (D802's bridge); the harness's own run "r1" is the
  // library's.
  const REV = { version: '2.1.330', file: 'workflow-reviewers-one-then-one-then-two.ndjson' }

  reg.define(/^the harness's run "r1" whose key "login-form" holds checkpoint number (4)$/, async (w: Fx11World, n: unknown) => {
    await openRunWorld(w, { sessionStart: false })
    const ids = await seedCheckpoints(w, 'r1', 'login-form', Number(n))
    expect(ids).toHaveLength(Number(n))
  })

  reg.define(/^the workflow run "r7" in the same store, of (3) subagents, each with a summary and the lanes holding (\d+), (\d+) and (\d+) tool calls, its subagent "agent-a07" having worked under a brief naming the run "login-rework" and the key "login-form", and written checkpoint number (1) there$/, async (w: Fx11World, subagents: unknown, c1: unknown, c2: unknown, c3: unknown, num: unknown) => {
    const events = recordedSession(REV.version, REV.file)
    const { launches } = launchesOf(events)
    const launch = launches[0]!
    expect(launch.reviewers).toHaveLength(1)
    expect(launch.defaults).toHaveLength(2)
    expect(launch.reviewers.length + launch.defaults.length).toBe(Number(subagents))
    const resultAt = events.findIndex((e, i) => i > launch.from && i <= launch.to && e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.status === 'completed')
    expect(resultAt).toBeGreaterThan(-1)
    // Every subagent of the launch sent its stop (the Given's "each with a summary").
    const ids = [...launch.defaults, ...launch.reviewers]
    for (const id of ids) expect(events.some((e, i) => i < resultAt && e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id), `${id} stopped`).toBe(true)
    // The recorded lanes' tool calls, as the client sent them (one PostToolUse each).
    const calls = (id: string): number => events.filter((e, i) => i < resultAt && e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id).length
    expect([calls(launch.defaults[0]!), calls(launch.reviewers[0]!), calls(launch.defaults[1]!)]).toEqual([Number(c1), Number(c2), Number(c3)])
    const briefAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' && (e['tool_input'] as { metadata?: Record<string, unknown> }).metadata?.['kind'] === 'brief')
    expect((events[briefAt]!['tool_input'] as { metadata: Record<string, unknown> }).metadata).toMatchObject({ brief_for: 'reviewer', run: 'login-rework', key: 'login-form' })
    const checkpointAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === launch.reviewers[0] && e['tool_name'] === 'mcp__treecontext__treecontext_insert')
    expect(checkpointAt).toBeGreaterThan(launch.from)
    await openRunWorld(w, { sessionStart: false })
    clientRunFilesBeside(w, REV.version, REV.file)
    const client = await mcpOver(w, { ccSessionId: String(events[0]!['session_id']), projectDir: w.proj! })
    delete w.client
    delete w.clientSession
    const replies: Record<string, string> = {}
    let from = 0
    const upTo = (to: number): void => {
      const start = from
      replayRecordedSession(w, events, { lines: (l) => l >= start && l <= to && (l <= launch.to), insertReplies: replies })
      from = Math.max(from, to + 1)
    }
    for (const line of [briefAt, checkpointAt]) {
      upTo(line)
      const pre = events[line]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
      await drainStaging(w)
    }
    upTo(resultAt - 1)
    await drainStaging(w)
    upTo(resultAt)
    upTo(launch.to)
    await drainStaging(w)
    w.hr = { run: launch.run, reviewer: launch.reviewers[0]!, lanes: ids, lookups: {} }
    expect(num).toBe('1')
  })

  const lookupOf = (w: Fx11World, run: string, key: string): KeyLookup => {
    const l = w.store!.lookupKey({ run, key })
    w.hr!.lookups[run] = l
    return l
  }

  reg.define(/^a harness with no model asks for the checkpoint in effect under the key "login-form" on the run "login-rework"$/, (w: Fx11World) => {
    lookupOf(w, 'login-rework', 'login-form')
  })

  reg.define(/^the harness receives checkpoint number (1) with the writer "agent-a07" and the run's facts beside it$/, (w: Fx11World, num: unknown) => {
    const reply = keyLookupReply(w.hr!.lookups['login-rework']!)
    // The checkpoint in effect is the reviewer's, as its lane writes: "<type>@<agent id>".
    expect(reply.checkpoints.map((c) => [c.number, c.writer, c.content])).toEqual([[Number(num), `reviewer@${w.hr!.reviewer}`, 'reviewer 1 checked: ok']])
    // The recorded brief names the checkpointer "reviewer", and the writer is
    // a workflow subagent of that role: the reply carries no sentence saying
    // its writer is not the checkpointer named (D296, D488).
    expect(reply.checkpoints.map((c) => c.flag)).toEqual([null])
    // The run's facts beside it: the one leg that wrote it, no keyless leg, one checkpoint under the key.
    expect(reply.facts).toMatchObject({ legs_run: 1, keyless_legs: 0, imported_legs: 0, checkpoints_under_key: 1, last_sizes: [22] })
    expect(reply.facts.run_started_at).toEqual(expect.any(Number))
    expect(reply.legs.map((g) => [g.agent_id, g.role, g.key, g.state])).toEqual([[w.hr!.reviewer, 'reviewer', 'login-form', 'retired']])
  })

  reg.define(/^the harness sees the workflow launch "r7" named beside the leg of "agent-a07"$/, (w: Fx11World) => {
    const reply = keyLookupReply(w.hr!.lookups['login-rework']!)
    const leg = reply.legs.find((g) => g.agent_id === w.hr!.reviewer)
    expect(leg?.workflow_run).toBe(w.hr!.run)
  })

  reg.define(/^a harness with no model asks for the checkpoint in effect under the key "login-form" on the run "r1"$/, (w: Fx11World) => {
    lookupOf(w, 'r1', 'login-form')
  })

  reg.define(/^the harness receives checkpoint number (4) of "r1" and nothing of "r7"$/, (w: Fx11World, num: unknown) => {
    const reply = keyLookupReply(w.hr!.lookups['r1']!)
    expect(reply.checkpoints.map((c) => [c.number, c.writer])).toEqual([[Number(num), 'builder']])
    expect(reply.facts).toMatchObject({ legs_run: 0, checkpoints_under_key: Number(num) })
    expect(reply.legs).toEqual([])
    // The store holds the workflow's run beside r1 (its lanes and its checkpoint), none of it in this reply.
    expect(readerOf(w).prepare("SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run = ?").get(w.hr!.run)).toEqual({ n: 3 })
    for (const needle of [w.hr!.run, ...w.hr!.lanes, 'reviewer 1 checked']) expect(JSON.stringify(reply)).not.toContain(needle)
  })

  reg.define(/^a harness exports the run "r7" without naming a form$/, (w: Fx11World) => {
    // The harness is a program: its door is the shell's. No form, no acknowledgement.
    const r = spawnCli(['export', 'handoffs/r7.json', '--run', w.hr!.run, '--store', w.dbPath!, '--project-dir', w.proj!, '--no-debug'], { home: w.home!, cwd: w.proj! })
    expect(r.status, r.stderr).toBe(0)
    const abs = join(w.proj!, 'handoffs', 'r7.json')
    expect(existsSync(abs)).toBe(true)
    const { nodes, ...head } = JSON.parse(readFileSync(abs, 'utf8')) as { nodes: Array<{ nodeId: string; content: string; createdAt: number; metadata: Record<string, unknown> | null }> } & Record<string, unknown>
    w.hr!.file = { head, nodes }
  })

  reg.define(/^the file the harness receives is the run's skeleton holding the (3) subagents' summaries, its head naming the form$/, (w: Fx11World, n: unknown) => {
    const f = w.hr!.file!
    expect(f.head['form']).toBe('skeleton')
    expect(f.head['run']).toBe(w.hr!.run)
    expect(String(f.head['holds'])).toContain(`skeleton of the run "${w.hr!.run}"`)
    expect(String(f.head['holds'])).toContain('no captured tool output')
    const summaries = f.nodes.filter((x) => x.metadata?.['kind'] === 'subagent-summary')
    expect(summaries).toHaveLength(Number(n))
    expect(summaries.map((x) => [x.metadata!['_writer'], x.content]).sort()).toEqual([
      [`reviewer@${w.hr!.reviewer}`, 'r1'], [`workflow-subagent@${w.hr!.lanes[0]!}`, 'd1'], [`workflow-subagent@${w.hr!.lanes[1]!}`, 'd2'],
    ].sort())
    // The skeleton carries no lane's captured calls: the store holds them.
    expect(readerOf(w).prepare("SELECT COUNT(*) AS n FROM nodes WHERE content LIKE '%echo d1%'").get()).toEqual({ n: 1 })
    expect(f.nodes.filter((x) => x.content.includes('echo d1'))).toEqual([])
  })

  reg.define(/^a reader runs plain SQL against the store file for the run "r7"$/, (w: Fx11World) => {
    w.hr!.rows = readerOf(w).prepare(RUN_ROWS_SQL).all(w.hr!.run, w.hr!.run) as Array<Record<string, unknown>>
    expect(w.hr!.rows.length).toBeGreaterThan(0)
  })

  reg.define(/^the reader sees each row of "r7" naming its writer, its moment and its subagent's lane, and every lane naming the run "r7"$/, (w: Fx11World) => {
    const rows = w.hr!.rows!
    for (const row of rows) {
      expect(typeof row['writer'], `row ${String(row['node_id'])} names no writer`).toBe('string')
      expect(typeof row['created_at']).toBe('number')
    }
    // The run's own open and close name no lane; every other row names the
    // lane of one of the run's three subagents.
    const ofLane = rows.filter((r) => r['kind'] !== 'run-open' && r['kind'] !== 'run-close')
    expect(rows.length - ofLane.length).toBe(2)
    expect(ofLane.length).toBeGreaterThan(3)
    for (const r of ofLane) expect(w.hr!.lanes, `row ${String(r['node_id'])} names a lane of the run`).toContain(r['leg_agent'])
    expect(new Set(ofLane.map((r) => r['leg_agent']))).toEqual(new Set(w.hr!.lanes))
    // The row names its writer as its lane's: "<type>@<agent id>".
    for (const r of ofLane) expect(String(r['writer'])).toMatch(new RegExp(`^${String(r['leg_role'])}@${String(r['leg_agent'])}$`))
    // Every lane of the run names the run in its registration.
    const lanes = readerOf(w).prepare("SELECT agent_id, workflow_run FROM session_registry WHERE agent_id != ''").all() as Array<{ agent_id: string; workflow_run: string | null }>
    expect(lanes.map((l) => l.agent_id).sort()).toEqual([...w.hr!.lanes].sort())
    for (const l of lanes) expect(l.workflow_run).toBe(w.hr!.run)
  })
}
