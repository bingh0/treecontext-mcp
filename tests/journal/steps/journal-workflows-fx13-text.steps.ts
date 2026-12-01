/**
 * journal-workflows, unit fx13-text-workflows (debt round 5): the scenarios
 * the owner's decisions reworded, bound from the recordings they name.
 *
 * - D493 (items 1.7, 2c.4, 3.3 B, D1277, D1278): `headless-remark-reply`
 *   (2.1.332, script `drive/scenarios/headless-remark-reply.py`): one
 *   workflow subagent "a1" that wrote "checking the login form." and then,
 *   as its last act, called StructuredOutput with verdict "CSRF token
 *   mismatch". Its transcript is the DERIVED file the fixtures' README names
 *   (the client's own rows of the remark and of the reply call, by
 *   `derive-remark-transcript.mjs`, lines taken out and nothing else).
 */
import { readFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { clientRunFilesBeside, RECORDED_HOOK_EVENTS, recordedSession, replayRecordedSession } from '../standins.js'
import { openRunWorld, briefFor, startContext } from '../run-world.js'
import { mcpOver, parseTool } from '../world.js'
import { ENDED_NO_STOP, OUTCOME_NO_STOP } from '../../../src/subagent-endings.js'
import { type WorkflowsWorld, recordedWorkflow, namedByLabel, replayUntilResult, sql, hookClockAt, agentReadsRunWhole, yesterdayAt, timeOfDay } from './journal-workflows.steps.js'
import { OUTCOME_WITH_SUMMARY, EXTRA_DETAIL_MARK } from '../../../src/subagent-endings.js'

const VERSION = '2.1.332'
const FILE = 'headless-remark-reply.ndjson'

/** The lane of the recorded subagent, as a reader of the store by plain SQL sees it: every row it wrote. */
const laneRows = (w: WorkflowsWorld): Array<{ id: string; kind: string | null; text: string; tool: string | null }> => sql(w,
  `SELECT node_id AS id, json_extract(metadata_json, '$.kind') AS kind, content AS text, json_extract(metadata_json, '$.tool_name') AS tool
     FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, w.named!['a1']!)

export const workflowsFx13TextDefiner = (reg: Registry<WorkflowsWorld>): void => {
  reg.define(/^a workflow subagent "(a1)" that wrote the remark "(checking the login form\.)" and then gave a structured reply$/, async (w: WorkflowsWorld, a1: unknown, remark: unknown) => {
    w.wf = recordedWorkflow(FILE, VERSION)
    w.named = namedByLabel(VERSION, w.wf, [String(a1)])
    const id = w.named[String(a1)]!
    // The recording: its one subagent made no call but its structured reply, and its stop carried no message.
    const mine = w.wf.events.filter((e) => e['agent_id'] === id)
    expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse').map((e) => e['tool_name'])).toEqual(['StructuredOutput'])
    const stop = mine.filter((e) => e['hook_event_name'] === 'SubagentStop')
    expect(stop).toHaveLength(1)
    expect(stop[0]!['last_assistant_message'], 'the stop carries no message: the remark is nowhere in the hook events').toBeUndefined()
    // The remark is in the subagent's own transcript (the derived file), before the call of its reply, and only there.
    const dir = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', FILE.replace(/\.ndjson$/, ''))
    const session = String(w.wf.events[0]!['session_id'])
    const transcript = readFileSync(join(dir, session, 'subagents', 'workflows', w.wf.run, `agent-${id}.jsonl`), 'utf8').split('\n').filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; message: { content: Array<{ type: string; text?: string; name?: string }> } })
    expect(transcript.map((r) => r.message.content.map((b) => b.type === 'text' ? b.text : b.name))).toEqual([[String(remark)], ['StructuredOutput']])
    // No event of the subagent carries it (the script's text names it, as the prompt the client was given).
    expect(JSON.stringify(mine).includes(String(remark)), 'no hook event of the subagent holds the remark').toBe(false)
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, FILE)
  })

  reg.define(/^"a1" stops$/, async (w: WorkflowsWorld) => {
    // The stop (line 18) comes before the result's notification: the replay up to the result holds it.
    const stopLine = w.wf!.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(stopLine).toBeGreaterThan(w.wf!.launchLine)
    expect(stopLine).toBeLessThan(w.wf!.resultLine)
    replayUntilResult(w)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds 1 summary row for "a1", holding the structured reply whole$/, (w: WorkflowsWorld) => {
    const summaries = laneRows(w).filter((r) => r.kind === 'subagent-summary')
    expect(summaries).toHaveLength(1)
    // As the script received it: the reply call's own input, byte for byte.
    const reply = w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === w.named!['a1'] && e['tool_name'] === 'StructuredOutput')!
    expect(summaries[0]!.text).toBe(JSON.stringify(reply['tool_input']))
    expect(summaries[0]!.text).toBe('{"verdict":"CSRF token mismatch"}')
  })

  reg.define(/^the reader finds the remark "(checking the login form\.)" in the lane of "a1" as a row of its history, apart from that summary row$/, (w: WorkflowsWorld, remark: unknown) => {
    const rows = laneRows(w)
    const summary = rows.filter((r) => r.kind === 'subagent-summary')
    const remarks = rows.filter((r) => r.kind === 'subagent-remarks')
    expect(remarks).toHaveLength(1)
    expect(remarks[0]!.text).toBe(String(remark))
    expect(remarks[0]!.id).not.toBe(summary[0]!.id)
    expect(summary[0]!.text).not.toContain(String(remark))
  })

  // ── D328 (item 3.19): the reviewer whose client was killed ────────────
  // killed-reviewer-then-new-session (2.1.332, script
  // `drive/scenarios/killed-reviewer-then-new-session.py`): session 1 writes a
  // brief for the reviewer role (run "login-rework", key "login-form") and
  // starts a reviewer in the background, inside a 120 s call; the CLIENT is
  // killed (a subagent has no process of its own): no stop event, no session
  // end. Session 2 starts a reviewer under the same key. The brief's words
  // are the recording's own (the main agent's insert, line 6), written through
  // the library as D328's other scenario does (the run world has no server
  // to insert through). Each line is received by its hook at a moment set
  // here: session 1 an hour ago, session 2 a minute ago; the client of session 1 is
  // gone after each of its hooks (the replay's `passing` client stand-in, D528: the
  // recording's client was killed with SIGKILL, ptree-before-kill.txt).
  const KILLED = 'killed-reviewer-then-new-session.ndjson'
  interface KilledReviewer { s1: string; s2: string; leg: string; secondStart: number; startClock: number; context?: string[] }
  type KilledWorld = WorkflowsWorld & { killed?: KilledReviewer }

  reg.define(/^a reviewer leg under the key "(login-form)", whose client was killed partway, with no stop event sent and no event of the client's showing it is no longer running$/, async (w: WorkflowsWorld, key: unknown) => {
    const events = recordedSession(VERSION, KILLED)
    const s1 = String(events[0]!['session_id'])
    const sessionStart2 = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['session_id'] !== s1)
    const s2 = String(events[sessionStart2]!['session_id'])
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'reviewer' ? [i] : []))
    expect(starts, 'two reviewers started, one in each session').toHaveLength(2)
    const leg = String(events[starts[0]!]!['agent_id'])
    expect(events[starts[0]!]!['session_id']).toBe(s1)
    // The killed one: no stop event of its own and no end of its session, and nothing of session 1 comes after its last call's start.
    expect(events.filter((e) => e['agent_id'] === leg && e['hook_event_name'] === 'SubagentStop'), 'no stop event for the killed reviewer').toEqual([])
    expect(events.filter((e) => e['session_id'] === s1 && e['hook_event_name'] === 'SessionEnd'), 'session 1 never ended').toEqual([])
    expect(events.filter((e) => e['agent_id'] === leg).map((e) => e['hook_event_name'] + ':' + String(e['tool_name'] ?? ''))).toEqual(['SubagentStart:', 'PreToolUse:Bash'])
    const brief = events.find((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === undefined && e['tool_name'] === 'mcp__treecontext__treecontext_insert'
      && ((e['tool_input'] as Record<string, unknown>)['metadata'] as Record<string, unknown>)['brief_for'] === 'reviewer')!
    const bi = brief['tool_input'] as { content: string; metadata: Record<string, unknown> }
    expect([bi.metadata['run'], bi.metadata['key'], bi.metadata['checkpointer']]).toEqual(['login-rework', String(key), 'reviewer'])
    const now = Math.floor(Date.now() / 1000)
    const clock = events.map((_, i) => (i < sessionStart2 ? now - 3600 + i : now - 60 + (i - sessionStart2)))
    await openRunWorld(w)
    await w.store!.openRun({ run: 'login-rework', by: 'harness', at: now - 3700 })
    await briefFor(w, 'reviewer', 'login-rework', String(key), { content: bi.content, checkpointer: 'reviewer', at: now - 3650 })
    for (let i = 0; i < sessionStart2; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: { ...hookClockAt(clock[i]!), TC_HOOK_CLOCK_FROZEN: '1' }, client: 'passing' })
    ;(w as KilledWorld).killed = { s1, s2, leg, secondStart: starts[1]!, startClock: clock[sessionStart2]! }
    // Before the next session starts, the killed reviewer reads as live: nothing has said otherwise.
    expect(sql(w, 'SELECT stopped_at, ended FROM session_registry WHERE agent_id = ?', leg)).toEqual([{ stopped_at: null, ended: null }])
    // Its Bash call never returned, so its lane holds the one row its start gave it (its first moment) and no call.
    expect(sql<{ kind: string | null }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", leg).map((r) => r.kind)).toEqual(['first-moment'])
    ;(w as KilledWorld & { killedEvents?: Array<Record<string, unknown>>; killedClock?: number[]; killedFrom?: number }).killedEvents = events
    ;(w as KilledWorld & { killedClock?: number[] }).killedClock = clock
    ;(w as KilledWorld & { killedFrom?: number }).killedFrom = sessionStart2
  })

  reg.define(/^its session next starts and the next reviewer leg starts under the key "login-form"$/, (w: WorkflowsWorld) => {
    const k = (w as KilledWorld).killed!
    const x = w as KilledWorld & { killedEvents?: Array<Record<string, unknown>>; killedClock?: number[]; killedFrom?: number }
    let context: string[] = []
    for (let i = x.killedFrom!; i <= k.secondStart; i++) {
      const fired = replayRecordedSession(w, x.killedEvents!, { lines: (l) => l === i, env: { ...hookClockAt(x.killedClock![i]!), TC_HOOK_CLOCK_FROZEN: '1' } })
      if (i === k.secondStart) context = fired.find((f) => f.line === i)!.stdout
    }
    k.context = context
  })

  reg.define(/^a reader of the store by plain SQL finds the killed reviewer leg settled as "ended without a stop event", with the moment it was noticed and the session start as what noticed it$/, (w: WorkflowsWorld) => {
    const k = (w as KilledWorld).killed!
    const [reg1] = sql<{ ended: string | null; noticed_at: number | null; noticed_by: string | null; stopped_at: number | null }>(w, 'SELECT ended, noticed_at, noticed_by, stopped_at FROM session_registry WHERE agent_id = ?', k.leg)
    expect(reg1!.ended).toBe(ENDED_NO_STOP)
    expect(OUTCOME_NO_STOP).toBe('ended without a stop event')
    // The moment it was noticed is the next session's start, the one the replay gave that hook; no stop moment of its own.
    expect(reg1!.noticed_at).toBe(k.startClock)
    // What noticed it: the next session's start, which found the killed client's process gone (D528).
    expect(reg1!.noticed_by).toBe(`the start of session ${k.s2}, which found its process gone`)
    expect(reg1!.stopped_at).toBeNull()
  })

  reg.define(/^the context the subagent-start hook emits for the new reviewer says it is a recovery leg and that its predecessor ended without a stop event$/, (w: WorkflowsWorld) => {
    const k = (w as KilledWorld).killed!
    const context = startContext(k.context!.join(''))
    expect(context, 'the new reviewer was handed a context').not.toBeNull()
    // The words as a literal (D655): its predecessor's lane by session and agent, the count of rows it left (its call never returned; the first moment its start was handed is no work of its own).
    expect(context).toContain(`treecontext: your predecessor, the reviewer leg in the lane of session ${k.s1}, agent ${k.leg}, ended without a stop event, leaving 0 rows and no checkpoint under "login-form". You start as a recovery leg: read its trail in the store, write the checkpoint it did not, and continue.`)
  })

  // ── D533 (item 3.15): a subagent's prompt, found and not found ────────
  // Two recordings of one script (`drive/scenarios/kill-after-result.py`:
  // the prompts are computed, `items.map(x => agent('... ' + x ...))`, two
  // subagents "auth-reviewer" and "search-reviewer", three Bash calls each):
  // `kill-after-result-notified` (the client killed at the first dump of the
  // result's notification: its run record is complete, with each agent's
  // `promptPreview`) and `kill-after-result-unrecorded` (killed at the last
  // subagent stop, before the notification: no run record at all, the
  // client's journal holding only `launched` and two `started`).
  const KA = { found: 'kill-after-result-notified.ndjson', lost: 'kill-after-result-unrecorded.ndjson' } as const
  interface KaRun { file: string; events: Array<Record<string, unknown>>; session: string; run: string; label: Record<string, string> }
  type KaWorld = WorkflowsWorld & { ka?: { found: KaRun; lost: KaRun; whole?: { nodes?: Array<{ content: string; metadata: Record<string, unknown> }>; workflow_prompts?: Array<{ run: string; agent_id: string; prompt: { mark?: string; text: string } }> }; reads?: { found: Record<string, unknown>; lost: Record<string, unknown> } } }

  function kaRun(file: string): KaRun {
    const events = recordedSession(VERSION, file)
    const launch = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    expect(launch, `${file}: one launch`).toHaveLength(1)
    const run = String((launch[0]!['tool_response'] as Record<string, unknown>)['runId'])
    const session = String(events[0]!['session_id'])
    const journal = readFileSync(join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', file.replace(/\.ndjson$/, ''), session, 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
    const label: Record<string, string> = {}
    for (const l of journal) if (l['type'] === 'started') label[String(l['label'])] = String(l['agentId'])
    expect(Object.keys(label).sort()).toEqual(['auth-reviewer', 'search-reviewer'])
    for (const [name, id] of Object.entries(label)) {
      const mine = events.filter((e) => e['agent_id'] === id)
      expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash'), `${file}: ${name}'s calls`).toHaveLength(3)
      expect(mine.filter((e) => e['hook_event_name'] === 'SubagentStop'), `${file}: ${name} stopped`).toHaveLength(1)
    }
    return { file, events, session, run, label }
  }

  reg.define(/^a workflow whose script builds each subagent's prompt from data, launched twice, the subagents "auth-reviewer" and "search-reviewer" each making 3 tool calls and ending with a final message$/, async (w: WorkflowsWorld) => {
    const found = kaRun(KA.found)
    const lost = kaRun(KA.lost)
    // The same script, launched in two sessions: each subagent's prompt is built from the item, not written in the script.
    const scriptOf = (r: KaRun): string => String((r.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')!['tool_input'] as Record<string, unknown>)['script'])
    expect(scriptOf(found)).toBe(scriptOf(lost))
    expect(scriptOf(found)).toContain("agent('Make exactly three Bash tool calls")
    // step-lint: allow unearned-absence -- the later Then proves the needle: the run record's promptPreview of auth-reviewer contains "echo auth-1" (the step "an agent that reads the lane of auth-reviewer in the first run")
    expect(scriptOf(found)).not.toContain('echo auth-1')
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, KA.found)
    clientRunFilesBeside(w, VERSION, KA.lost)
    ;(w as KaWorld).ka = { found, lost }
  })

  reg.define(/^in the first launch the client wrote its run record, which gives each subagent's prompt, before the workflow's result reached the journal$/, (w: WorkflowsWorld) => {
    const { found } = (w as KaWorld).ka!
    const record = JSON.parse(readFileSync(join(w.proj!, found.session, 'workflows', `${found.run}.json`), 'utf8')) as { workflowProgress: Array<{ label?: string; promptPreview?: string }> }
    const prompts = record.workflowProgress.filter((p) => p.label !== undefined)
    expect(prompts.map((p) => p.label).sort()).toEqual(['auth-reviewer', 'search-reviewer'])
    for (const p of prompts) expect(p.promptPreview, `the record gives ${String(p.label)}'s prompt`).toMatch(/^Make exactly three Bash tool calls/)
    // The result is the last line the hooks were handed: the record was written before it.
    const last = found.events[found.events.length - 1]!
    expect([last['hook_event_name'], String(last['prompt']).startsWith('<task-notification>')]).toEqual(['UserPromptSubmit', true])
  })

  reg.define(/^in the second launch the client was killed before the workflow's result and wrote no run record, so the only place a subagent's prompt is, is that subagent's own transcript$/, (w: WorkflowsWorld) => {
    const { lost } = (w as KaWorld).ka!
    expect(existsSync(join(w.proj!, lost.session, 'workflows', `${lost.run}.json`)), 'no run record').toBe(false)
    expect(readdirSync(join(w.proj!, lost.session)).sort(), 'the client left only its journal of the run').toEqual(['subagents'])
    expect(lost.events.some((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>')), 'no result reached the hooks').toBe(false)
    const journal = readFileSync(join(w.proj!, lost.session, 'subagents', 'workflows', lost.run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { type: string }).type)
    expect(journal, 'the journal holds no result line').toEqual(['launched', 'started', 'started'])
  })

  reg.define(/^an agent reads the run of each launch$/, async (w: WorkflowsWorld) => {
    const ka = (w as KaWorld).ka!
    replayRecordedSession(w, ka.found.events)
    replayRecordedSession(w, ka.lost.events)
    await drainStaging(w)
    // The runs through the tools; the prompts' words travel only in the whole export (D591), which an agent that reads a lane asks for.
    const projectDir = mkdtempSync(join(tmpdir(), 'tc-fx13-'))
    w.defer(() => rmSync(projectDir, { recursive: true, force: true }))
    w.client = w.client ?? await mcpOver(w, { projectDir })
    ka.reads = { found: await agentReadsRunWhole(w, ka.found.run), lost: await agentReadsRunWhole(w, ka.lost.run) }
    parseTool(await w.client.callTool({ name: 'treecontext_export', arguments: { form: 'whole', secrets_acknowledged: true, path: 'handoffs/whole.json' } }))
    ka.whole = JSON.parse(readFileSync(join(projectDir, 'handoffs', 'whole.json'), 'utf8')) as NonNullable<typeof ka.whole>
  })

  type PromptLane = { agent_id: string; label?: string; outcome: string; prompt?: unknown }
  const lanesOf = (r: Record<string, unknown>): PromptLane[] => (r['lanes'] ?? []) as PromptLane[]

  reg.define(/^an agent that reads the lane of "auth-reviewer" in the first run sees its prompt at its start, marked as extra detail$/, (w: WorkflowsWorld) => {
    const ka = (w as KaWorld).ka!
    const lane = lanesOf(ka.reads!.found).find((l) => l.agent_id === ka.found.label['auth-reviewer'])!
    expect(lane.prompt).toEqual({ found: true, says: 'a prompt was found; export the run whole to read it' })
    // Whole: the run's export holds the prompt's words, the record's own, marked as extra detail.
    const record = JSON.parse(readFileSync(join(w.proj!, ka.found.session, 'workflows', `${ka.found.run}.json`), 'utf8')) as { workflowProgress: Array<{ label?: string; promptPreview?: string }> }
    const given = record.workflowProgress.find((p) => p.label === 'auth-reviewer')!.promptPreview!
    expect(given).toContain('echo auth-1')
    const held = ka.whole!.workflow_prompts!.filter((x) => x.run === ka.found.run && x.agent_id === ka.found.label['auth-reviewer'])
    expect(held).toHaveLength(1)
    expect([held[0]!.prompt.mark, held[0]!.prompt.text]).toEqual([EXTRA_DETAIL_MARK, given])
  })

  reg.define(/^an agent that reads the lane of "auth-reviewer" in the second run sees "the prompt was not found" at its start$/, (w: WorkflowsWorld) => {
    const ka = (w as KaWorld).ka!
    for (const name of ['auth-reviewer', 'search-reviewer']) {
      const lane = lanesOf(ka.reads!.lost).find((l) => l.agent_id === ka.lost.label[name])!
      expect(lane.prompt, name).toEqual({ found: false, says: 'unknown: the prompt was not found' })
      expect(ka.whole!.workflow_prompts!.filter((x) => x.agent_id === ka.lost.label[name]), `${name}: no prompt in the whole export either`).toEqual([])
    }
  })

  reg.define(/^an agent that reads the run finds the workflow's script captured with each launch, and the label "auth-reviewer" of that subagent in each run$/, (w: WorkflowsWorld) => {
    const ka = (w as KaWorld).ka!
    // The launch's own row, whose content is compressed in the file, read as the whole export gives it back.
    const launches = ka.whole!.nodes!.filter((n) => n.metadata['tool_name'] === 'Workflow')
    expect(launches).toHaveLength(2)
    for (const l of launches) expect(l.content).toContain("export const meta = { name: 'wprompts'")
    for (const r of [ka.found, ka.lost]) {
      const lane = lanesOf(ka.reads![r === ka.found ? 'found' : 'lost']!).find((l) => l.agent_id === r.label['auth-reviewer'])!
      expect(lane.label, 'the client\'s word, quoted').toBe(JSON.stringify('auth-reviewer'))
    }
  })

  reg.define(/^the agent sees both subagents of each run ended with a summary, each lane holding 3 tool call rows$/, (w: WorkflowsWorld) => {
    const n = 3
    const ka = (w as KaWorld).ka!
    for (const [which, r] of [['found', ka.found], ['lost', ka.lost]] as const) {
      for (const [name, id] of Object.entries(r.label)) {
        const lane = lanesOf(ka.reads![which]!).find((l) => l.agent_id === id)!
        expect(lane.outcome, `${which} ${name}`).toBe(OUTCOME_WITH_SUMMARY)
        const rows = sql<{ tool: string | null }>(w, "SELECT json_extract(metadata_json, '$.tool_name') AS tool FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
        expect(rows.filter((x) => x.tool !== null && x.tool !== 'SubagentHandback'), `${which} ${name}: its calls`).toHaveLength(Number(n))
      }
    }
  })

  // ── D561 (item 1.4): the rows of a run stored late, 3 subagents ──────
  // workflow-3-subagents-2-calls (2.1.328): 3 default subagents of 2 calls
  // each, labelled "a1" to "a3" by the client's run file. Each event is
  // fired through the commands install wires with the hook's clock set at its
  // receipt: "a2"'s two calls at 09:14:02 and 09:14:03 (yesterday), every
  // other line in order around them; the whole session waits in staging, the
  // journal behind, until the drain at 09:15:30 (only Date faked, as D653's).
  type LateWorld = WorkflowsWorld & { late?: { id: string; calls: string[] } }
  reg.define(/^a workflow of 3 subagents whose rows the journal stored late under load$/, async (w: WorkflowsWorld) => {
    w.wf = recordedWorkflow('workflow-3-subagents-2-calls.ndjson', '2.1.328')
    w.named = namedByLabel('2.1.328', w.wf, ['a1', 'a2', 'a3'])
    expect(w.wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')).toHaveLength(3)
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', w.wf.file)
  })

  reg.define(/^the subagent "a2" made 2 tool calls at 09:14:02 and 09:14:03, which the journal stored at 09:15:30$/, async (w: WorkflowsWorld) => {
    const events = w.wf!.events
    const id = w.named!['a2']!
    const calls = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === id ? [i] : []))
    expect(calls, 'the recording holds a2\'s two calls').toHaveLength(2)
    const [first, second] = calls as [number, number]
    const t1 = yesterdayAt('09:14:02')
    const t2 = yesterdayAt('09:14:03')
    const drainAt = yesterdayAt('09:15:30')
    const clock = events.map((_, i) => (i <= first ? t1 - (first - i) : i < second ? t1 : i === second ? t2 : t2 + (i - second)))
    for (let i = 1; i < clock.length; i++) expect(clock[i]!).toBeGreaterThanOrEqual(clock[i - 1]!)
    expect(clock[events.length - 1]!, 'the session ends before the stored moment').toBeLessThan(drainAt)
    for (let i = 0; i < events.length; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: { ...hookClockAt(clock[i]!), TC_HOOK_CLOCK_FROZEN: '1' } })
    ;(w as LateWorld).late = { id, calls: calls.map((i) => String(events[i]!['tool_use_id'])) }
    // Behind: a2's calls wait in staging with the moments their hooks received them, none yet in the journal.
    for (const use of (w as LateWorld).late!.calls) expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", use), use).toEqual([])
    expect(sql<{ t: number }>(w, `SELECT timestamp AS t FROM staging WHERE tool_use_id IN (${calls.map(() => '?').join(', ')}) ORDER BY timestamp`, ...(w as LateWorld).late!.calls).map((r) => timeOfDay(r.t))).toEqual(['09:14:02', '09:14:03'])
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(drainAt * 1000))
      await drainStaging(w)
    } finally { vi.useRealTimers() }
  })

  reg.define(/^a reader of the store by plain SQL rebuilds the history of the subagent "a2"$/, (w: WorkflowsWorld) => {
    w.reads = sql(w,
      `SELECT json_extract(metadata_json, '$.tool_use_id') AS use, created_at AS at, json_extract(metadata_json, '$.ingested_at') AS stored,
              json_extract(metadata_json, '$._writer_agent_id') AS writer, json_extract(metadata_json, '$.tool_name') AS tool
         FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_name') IS NOT NULL
        ORDER BY created_at, rowid`, (w as LateWorld).late!.id)
  })

  reg.define(/^the reader finds 2 tool call rows of "a2", each naming "a2" as its writer$/, (w: WorkflowsWorld) => {
    const rows = w.reads as Array<{ use: string; writer: string; tool: string }>
    expect(rows.map((r) => r.use)).toEqual((w as LateWorld).late!.calls)
    for (const r of rows) expect(r.writer, 'the writer is the subagent "a2"').toBe(w.named!['a2'])
    // The lane is a2's alone: none of a1's or a3's calls is among them.
    for (const other of ['a1', 'a3']) expect(rows.map((r) => r.use)).not.toContain(w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === w.named![other])!['tool_use_id'])
  })

  reg.define(/^the reader finds those rows carrying the event times 09:14:02 and 09:14:03, not the stored time 09:15:30$/, (w: WorkflowsWorld) => {
    const rows = w.reads as Array<{ at: number; stored: number | null }>
    expect(rows.map((r) => timeOfDay(r.at))).toEqual(['09:14:02', '09:14:03'])
    for (const r of rows) {
      expect(r.stored).not.toBeNull()
      expect(timeOfDay(r.stored!), 'stored at the drain, a minute and a half after the first call').toBe('09:15:30')
    }
  })
}
