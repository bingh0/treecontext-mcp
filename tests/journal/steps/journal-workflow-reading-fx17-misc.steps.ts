/**
 * journal-workflow-reading, unit fx17-misc (debt round 7, 2026-11-28).
 *
 * D498 (reading:85): the line beside a result names a subagent that stopped
 * leaving no summary, and says a worker is still going. Two recordings in
 * ONE store, each replayed through the commands install wires:
 *  - "r7": workflow-structured-reply-fails-validation (2.1.327), a workflow
 *    of 2 subagents: the first ends with a summary ("fine"), the second
 *    ("val-fail") stops leaving none (the client sends its stop with no
 *    message after its structured reply failed validation), its lane
 *    holding the one call it made;
 *  - "r8": workflow-detached-worker-alive-at-result (2.1.330), a workflow of
 *    1 subagent that starts a headless worker with
 *    `nohup treecontext run ... &` and hands back at once: the call returns
 *    with no output, so nothing in it names the worker. The worker is the
 *    test's door (the ticket the recorded command spells, the stand-in as
 *    its `claude -p` child) started right after that call and kept running,
 *    waiting on a gate file, through the result: the way
 *    journal-workflow-workers.steps.ts runs it for D530, and
 *    journal-workflow-reading-fx11-mix.steps.ts for D522's worker.
 * Each result is replayed through the prompt hook, the line beside it being
 * the context the hook adds (what the main agent receives). The scenario's
 * "agent-a02" is the scenario's handle for the subagent of r7 that stopped
 * leaving no summary (the first the recording starts: "val-fail"), and
 * "agent-a01" for the one r8 starts.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type RunWorld, openRunWorld } from '../run-world.js'
import { RECORDED_HOOK_EVENTS, recordedSession, replayRecordedSession, clientRunFilesBeside, runWorker, type Outcome, type ReplayedEvent } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { type TicketFields } from '../../../src/ticket.js'
import { drainStaging } from '../capture-harness.js'

interface Recorded { file: string; version: string; events: Array<Record<string, unknown>>; run: string; resultAt: number; agents: string[] }

export interface Fx17ReadWorld extends RunWorld {
  f17r?: {
    r7: Recorded & { stopless: string; summarized: string; label: string }
    r8?: Recorded & { call: number; worker: string }
    lines?: { r7: string; r8: string }
    finish?: () => Promise<Outcome>
  }
}

const sql = <T>(w: RunWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

const recorded = (version: string, file: string): Recorded => {
  const events = recordedSession(version, file)
  const at = events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!
  const launch = workflowLaunchOf(at['tool_name'], at['tool_response'])!
  const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(resultAt, `${file} holds the workflow's result`).toBeGreaterThan(-1)
  const agents = [...new Set(events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))]
  return { file, version, events, run: launch.run, resultAt, agents }
}

/** The label the client's own run journal gave a subagent: the `started`
 *  line of its run file, committed beside the recording. */
const labelInRunFiles = (version: string, file: string, agent: string): string => {
  const base = join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, ''))
  const labels: string[] = []
  for (const s of readdirSync(base)) {
    let runs: string[]
    try { runs = readdirSync(join(base, s, 'subagents', 'workflows')) } catch { continue }
    for (const run of runs) {
      for (const l of readFileSync(join(base, s, 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)) {
        const j = JSON.parse(l) as Record<string, unknown>
        if (j['type'] === 'started' && j['agentId'] === agent) labels.push(String(j['label']))
      }
    }
  }
  expect(labels, `the client's run journal labels ${agent} once`).toHaveLength(1)
  return labels[0]!
}

/** The recording's worker sessions (a `claude -p` the door framed): left out of a replay. */
const workerSessionsOf = (events: Array<Record<string, unknown>>): Set<string> =>
  new Set(events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').startsWith('treecontext: you are ')).map((e) => String(e['session_id'])))

/** The added context the prompt hook gave beside the result. */
const besideOf = (fired: ReplayedEvent[], line: number): string => {
  const f = fired.find((x) => x.line === line)
  expect(f, 'the result reached the prompt hook').toBeDefined()
  for (const out of f!.stdout) {
    for (const l of out.split('\n')) {
      try {
        const ctx = ((JSON.parse(l) as Record<string, unknown>)['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
        if (typeof ctx === 'string') return ctx
      } catch { /* not the hook's JSON */ }
    }
  }
  throw new Error('no line beside the result')
}

export const workflowReadingFx17MiscDefiner = (reg: Registry<Fx17ReadWorld>): void => {
  reg.define(/^the workflow run "r7" of 2 subagents, 1 ended with a summary and "agent-a02" stopped leaving no summary$/, async (w: Fx17ReadWorld) => {
    await openRunWorld(w, { sessionStart: false })
    const r = recorded('2.1.327', 'workflow-structured-reply-fails-validation.ndjson')
    expect(r.agents).toHaveLength(2)
    const stops = new Map(r.events.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => [String(e['agent_id']), e]))
    const stopless = r.agents.filter((id) => stops.get(id) !== undefined && !String(stops.get(id)!['last_assistant_message'] ?? '').trim())
    const summarized = r.agents.filter((id) => String(stops.get(id)?.['last_assistant_message'] ?? '').trim() !== '')
    expect(stopless, 'one subagent stopped leaving no message').toHaveLength(1)
    expect(summarized, 'one ended with its message').toHaveLength(1)
    try { clientRunFilesBeside(w, r.version, r.file) } catch { /* no run files */ }
    // Everything up to the result: the launch, the subagents, their stops.
    replayRecordedSession(w, r.events, { lines: (l) => l < r.resultAt })
    await drainStaging(w)
    w.f17r = { r7: { ...r, stopless: stopless[0]!, summarized: summarized[0]!, label: labelInRunFiles(r.version, r.file, stopless[0]!) } }
  })

  reg.define(/^the workflow run "r8" of 1 subagent, "agent-a01", which started 1 headless worker that is still going when the workflow's result arrives$/, async (w: Fx17ReadWorld) => {
    const r = recorded('2.1.330', 'workflow-detached-worker-alive-at-result.ndjson')
    expect(r.agents).toHaveLength(1)
    expect(r.run).not.toBe(w.f17r!.r7.run)
    const call = r.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && e['agent_id'] === r.agents[0] && /\btreecontext run\b/.test(String((e['tool_input'] as Record<string, unknown>)['command'])))
    expect(call, 'the subagent started the worker with treecontext run').toBeGreaterThan(-1)
    expect(String((r.events[call]!['tool_input'] as Record<string, unknown>)['command'])).toMatch(/^nohup treecontext run --run wfw1d --role probe-worker --no-key --parent probe-parent .*&$/)
    // The call returns with no output: nothing in it names the worker.
    expect((r.events[call]!['tool_response'] as Record<string, unknown>)['stdout']).toBe('')
    try { clientRunFilesBeside(w, r.version, r.file) } catch { /* no run files */ }
    const skip = workerSessionsOf(r.events)
    replayRecordedSession(w, r.events, { lines: (l, e) => l <= call && !skip.has(String(e['session_id'])) })
    // The worker: the test's door, started right after that call, kept
    // running (it waits on a gate file) through the result.
    const ticket: TicketFields = { run: 'wfw1d', role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } }
    const gate = join(w.home!, 'gate-fx17-r8')
    let release!: () => void
    const released = new Promise<void>((res) => { release = res })
    let ready!: () => void
    const waiting = new Promise<void>((res) => { ready = res })
    const outcome = runWorker(w, { spawner: 'wrapper', ticket, prompt: 'Reply with only the word ok.', plan: { first: { notes: 1, label: 'detached note', waitFor: gate, print: 'late' } } }, 'fx17-r8', async () => {
      const until = Date.now() + 60_000
      while (!existsSync(`${gate}.ready`) && Date.now() < until) await new Promise((res) => setTimeout(res, 25))
      ready()
      await released
    })
    let finished: Promise<Outcome> | null = null
    const finish = (): Promise<Outcome> => { finished ??= (writeFileSync(gate, ''), release(), outcome); return finished }
    w.defer(() => { void finish().catch(() => undefined) })
    await waiting
    const rows = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE kind = 'worker' AND agent_id = 'worker' AND run = ? ORDER BY started_at DESC LIMIT 1", ticket.run)
    expect(rows, 'the door registered the worker').toHaveLength(1)
    replayRecordedSession(w, r.events, { lines: (l, e) => l > call && l < r.resultAt && !skip.has(String(e['session_id'])) })
    await drainStaging(w)
    w.f17r!.r8 = { ...r, call, worker: rows[0]!.session_id }
    w.f17r!.finish = finish
  })

  reg.define(/^each workflow's result arrives in the conversation and the journal can be read$/, (w: Fx17ReadWorld) => {
    const { r7, r8 } = w.f17r!
    expect(r8, 'r8 is recorded').toBeDefined()
    const arrive = (r: Recorded, skip: Set<string>): string => {
      const fired = replayRecordedSession(w, r.events, { lines: (l, e) => l === r.resultAt && !skip.has(String(e['session_id'])) })
      return besideOf(fired, r.resultAt)
    }
    w.f17r!.lines = { r7: arrive(r7, new Set()), r8: arrive(r8!, workerSessionsOf(r8!.events)) }
  })

  reg.define(/^the main agent receives beside the result of "r7" one line that counts 2 subagents, 1 ended with a summary and 1 stopped leaving no summary$/, (w: Fx17ReadWorld) => {
    const line = w.f17r!.lines!.r7
    expect(line.includes('\n'), 'one line').toBe(false)
    expect(line.startsWith(`treecontext: workflow run "${w.f17r!.r7.run}" `)).toBe(true)
    expect(line).toContain(': 2 subagents, 1 ended with a summary, 1 stopped leaving no summary, 0 ended without a stop event;')
  })

  reg.define(/^the line beside the result of "r7" names "agent-a02" with its label and what its lane holds$/, (w: Fx17ReadWorld) => {
    const { r7, lines } = w.f17r!
    const line = lines!.r7
    // What its lane holds, read from the store: the calls the subagent made.
    const calls = sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL", r7.stopless)[0]!.n
    expect(calls, 'the recorded lane holds calls').toBeGreaterThan(0)
    expect(line).toContain(`"${r7.stopless}" (label "${r7.label}") stopped leaving no summary, ${calls === 1 ? '1 tool call' : `${calls} tool calls`} in its lane`)
    // The one that ended with a summary is counted, not named.
    expect(line).not.toContain(r7.summarized)
  })

  reg.define(/^the main agent receives beside the result of "r8" one line that counts 1 worker apart from the 1 subagent$/, (w: Fx17ReadWorld) => {
    const { lines } = w.f17r!
    const r8 = w.f17r!.r8!
    const line = lines!.r8
    expect(line.includes('\n'), 'one line').toBe(false)
    expect(line.startsWith(`treecontext: workflow run "${r8.run}" `)).toBe(true)
    expect(line).toMatch(/: 1 subagent, /)
    expect(line).toContain('; 1 worker apart from them.')
    // The worker really is still going at the result: no end, no stop recorded.
    const [reg] = sql<{ stopped_at: number | null; ended: string | null }>(w, "SELECT stopped_at, ended FROM session_registry WHERE session_id = ? AND agent_id = 'worker'", r8.worker)
    expect(reg, 'the worker\'s registration').toBeDefined()
    expect([reg!.stopped_at, reg!.ended], 'the worker is still going at the result').toEqual([null, null])
  })

  reg.define(/^the line beside the result of "r8" says a worker of "agent-a01" is still going$/, (w: Fx17ReadWorld) => {
    const { lines } = w.f17r!
    const r8 = w.f17r!.r8!
    expect(lines!.r8).toContain(`a worker of "${r8.agents[0]!}" is still going`)
  })
}
