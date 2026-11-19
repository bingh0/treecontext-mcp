/**
 * journal-workflow-briefs: the scenarios of the beta.5 briefs cut bound in
 * unit 17 (D502, D503, D532, D534, D505). The rest of the feature is held
 * open in tests/journal/wip-register.ts, each with why.
 *
 * Every Given that is a workflow is a session recorded from Claude Code
 * (tests/fixtures/claude-code-hooks), replayed event by event through the
 * commands install wires (`replayRecordedSession`): no payload here is
 * written by hand. A brief is written through the production writers (the
 * tools' insert for "someone writes a brief", `writeBrief` for the harness's
 * brief); a store written before beta.5 is the earlier build's act, stood
 * in for in standins.ts (`briefAsAnEarlierBuildWrote`). A subagent the
 * scenarios hand a brief to is started by the real SubagentStart hook
 * (`hooksSubagent`), at the moment the scenario names through the hook's
 * test clock (TREECONTEXT_TEST_NOW), so a hand-out is a registration the
 * registry holds, not a row the test wrote.
 *
 * The readers: "the session-start packet" is the SessionStart hook's added
 * context, "the status" the status tool's reply and "the doctor" the CLI's
 * output, each read over the same store.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { type RunWorld, stringSteps, openRunWorld, sessionClient, briefFor, seedCheckpoints, sessionStartHook, startContext } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, hooksSubagent, hooksLeg, briefAsAnEarlierBuildWrote, type ReplayedEvent } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { WORKFLOW_SUBAGENT_START_LINE, WORKFLOW_RUNNING_START_LINE } from '../../../src/hooks/subagent-start.js'
import { spawnCli } from '../../helpers/cli-spawn.js'

type Reader = 'the session-start packet' | 'the status' | 'the doctor'

export interface WorkflowBriefsWorld extends RunWorld {
  /** What the tools answered the last brief written. */
  briefReply?: Record<string, unknown>
  /** The recorded session a scenario replays, and what the replay fired. */
  recorded?: { file: string; version: string; events: Array<Record<string, unknown>> }
  fired?: ReplayedEvent[]
  /** What the reader a scenario names printed. */
  readerText?: string
  /** Rows exactly as SQLite held them before the store was run, by id. */
  heldRows?: Record<string, string>
}

const DAY = 86_400
const sql = <T>(w: WorkflowBriefsWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}
const briefRows = (w: WorkflowBriefsWorld): Array<{ node_id: string; role: string; run: string; key: string }> =>
  sql(w, `SELECT node_id, json_extract(metadata_json, '$.brief_for') AS role, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.key') AS key
            FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'`)

/** The text of every brief the store holds (what a hand-out would carry). */
const briefTexts = (w: WorkflowBriefsWorld): string[] => {
  const texts = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'").map((r) => String(r.content))
  expect(texts.length, 'the store holds a brief to look for').toBeGreaterThan(0)
  for (const t of texts) expect(t.length).toBeGreaterThan(20)
  return texts
}

/** A role as the scenario spells it: "reviewer" or `general-purpose`. */
const roleOf = (spelled: string): string => spelled.slice(1, -1)
const SPELLED = '(`[^`]+`|"[^"]+")'

/** A brief written through the tools (`treecontext_insert`), as an agent
 *  writes one; the reply is parsed whether it refuses or stores. */
async function writeBriefThroughTools(w: WorkflowBriefsWorld, role: string, run: string, key: string): Promise<void> {
  if (!w.store) await openRunWorld(w)
  await sessionClient(w)
  const reply = await w.client!.callTool({
    name: 'treecontext_insert',
    arguments: { content: `${role}: carry the ${key} of ${run} forward from the checkpoint in effect`, metadata: { kind: 'brief', run, key, brief_for: role } },
  })
  w.briefReply = parseTool(reply)
}

/** The recorded workflow's events, a launch and its result located in them. */
function recordWorkflow(w: WorkflowBriefsWorld, version: string, file: string): void {
  const events = recordedSession(version, file)
  const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
  expect(launches, `${file}: not one workflow launch`).toHaveLength(1)
  w.recorded = { file, version, events }
}
const resultLineOf = (w: WorkflowBriefsWorld): number => {
  const events = w.recorded!.events
  const launch = workflowLaunchOf(events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_name'], events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_response'])!
  const at = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(at, 'the recording holds the workflow\'s result').toBeGreaterThan(-1)
  return at
}
const subagentStartLines = (w: WorkflowBriefsWorld): number[] =>
  w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))

/** The recorded session replayed (every line up to `last`, or all), the
 *  client's run files beside it where it has them. */
function replay(w: WorkflowBriefsWorld, last = Infinity): ReplayedEvent[] {
  const { version, file, events } = w.recorded!
  try { clientRunFilesBeside(w, version, file) } catch { /* a recording with no run files */ }
  w.fired = [...(w.fired ?? []), ...replayRecordedSession(w, events, { lines: (l) => l <= last })]
  return w.fired
}

/** What the SubagentStart hook printed for each subagent the replay started,
 *  by recorded line. */
const startContexts = (w: WorkflowBriefsWorld): Map<number, string | null> => {
  const out = new Map<number, string | null>()
  for (const f of w.fired!) {
    if (f.event !== 'SubagentStart') continue
    expect(f.hooks, 'the start reached the subagent-start hook').toContain('subagent-start')
    out.set(f.line, startContext(f.stdout.join('')))
  }
  return out
}

async function readerOutput(w: WorkflowBriefsWorld, reader: Reader): Promise<string> {
  if (reader === 'the session-start packet') {
    const out = JSON.parse(sessionStartHook(w).trim()) as Record<string, unknown>
    const h = out['hookSpecificOutput'] as Record<string, unknown> | undefined
    return String(h?.['additionalContext'] ?? '')
  }
  if (reader === 'the status') {
    await sessionClient(w)
    const status = parseTool(await w.client!.callTool({ name: 'treecontext_status', arguments: {} }))
    return ((status['briefs'] ?? []) as string[]).join('\n')
  }
  const r = spawnCli(['doctor', '--no-debug'], {
    home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') },
  })
  return r.stdout
}

export const workflowBriefsDefiner = (reg: Registry<WorkflowBriefsWorld>): void => {
  const define = stringSteps(reg)

  // ── D502: the catch-all role's brief is refused ───────────────────

  define(/^a store holding no brief$/, async (w) => {
    await openRunWorld(w)
    expect(briefRows(w)).toEqual([])
  })

  define(/^someone writes a brief addressed to the role "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await writeBriefThroughTools(w, role!, run!, key!)
  })

  define(/^a reader of the store by plain SQL finds no brief row$/, (w) => {
    expect(briefRows(w)).toEqual([])
  })

  define(/^the writer of the brief receives a refusal saying the role is every default subagent of every workflow, so a brief for it cannot reach only the subagents meant$/, (w) => {
    const r = w.briefReply!
    expect(r['refused']).toBe(true)
    expect(String(r['reason'])).toContain('that role is every default subagent of every workflow, so a brief for it cannot reach only the subagents meant')
    expect(r['node_id']).toBeUndefined()
  })

  define(/^the same reply says a workflow's subagents are briefed through a named agent type$/, (w) => {
    expect(String(w.briefReply!['reason'])).toContain("A workflow's subagents are briefed through a named agent type")
  })

  // ── D503: and it makes no subagent of a later workflow its leg ────

  define(/^an open run "([^"]+)" with 1 leg, a reviewer$/, async (w, run) => {
    await openRunWorld(w)
    await hooksLeg(w, 'reviewer', 'reviewer', { run: run!, key: 'login-form' })
    const legs = sql<{ agent_type: string }>(w, 'SELECT agent_type FROM session_registry WHERE run = ?', run!)
    expect(legs.map((l) => l.agent_type)).toEqual(['reviewer'])
  })

  define(/^someone wrote a brief addressed to the role "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await writeBriefThroughTools(w, role!, run!, key!)
    expect(w.briefReply!['refused'], 'the brief was refused').toBe(true)
  })

  define(/^a later, unrelated workflow starts (\d+) subagents of the type "([^"]+)" and its result arrives$/, (w, n, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const starts = w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(Number(n))
    for (const s of starts) expect(s['agent_type']).toBe(type)
    replay(w)
  })

  define(/^an agent that reads the run "([^"]+)" sees exactly (\d+) leg listed, the reviewer$/, async (w, run, n) => {
    const client = w.client ?? await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: run! } }))
    const nodes = (reply['nodes'] ?? (reply['handoff'] as Record<string, unknown> | undefined)?.['nodes']) as Array<Record<string, unknown>> | undefined
    expect(nodes, `the read of the run lists its entries: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
    // A run's read lists each leg as its registration (D300).
    const legs = nodes!.filter((x) => (x['metadata'] as Record<string, unknown> | undefined)?.['kind'] === 'leg-registration')
    expect(legs).toHaveLength(Number(n))
    expect(JSON.stringify(legs[0]!['metadata'])).toMatch(/"role":"reviewer"/)
  })

  define(/^a reader of the store by plain SQL finds (\d+) lanes of the type "([^"]+)", each naming the later workflow's run as its only run$/, (w, n, type) => {
    const lanes = sql<{ agent_id: string; workflow_run: string | null; run: string | null }>(w, 'SELECT agent_id, workflow_run, run FROM session_registry WHERE agent_type = ?', type!)
    expect(lanes).toHaveLength(Number(n))
    const launch = workflowLaunchOf(
      w.recorded!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_name'],
      w.recorded!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_response'],
    )!
    for (const l of lanes) {
      expect(l.workflow_run).toBe(launch.run)
      expect(l.run, 'no run of a brief').toBeNull()
    }
  })

  // ── D532: a brief stored before beta.5 is kept and not handed out ──

  define(/^a store written before 0\.1\.0-beta\.5 holding a brief addressed to the role "([^"]+)" under the open run "([^"]+)", and checkpoint number (\d+) under the key "([^"]+)"$/, async (w, role, run, n, key) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefAsAnEarlierBuildWrote(w, role!, run!, key!)
    await seedCheckpoints(w, run!, key!, Number(n))
    expect(briefRows(w).map((b) => b.role)).toEqual([role])
    w.heldRows = Object.fromEntries(sql<{ node_id: string; row: string }>(w, `SELECT node_id, json_object('content', hex(content), 'meta', metadata_json, 'created', created_at, 'updated', updated_at, 'session', session_key) AS row FROM nodes WHERE json_extract(metadata_json, '$.run') = ?`, run!).map((r) => [r.node_id, r.row]))
    expect(Object.keys(w.heldRows)).toHaveLength(1 + 1 + Number(n))
  })

  define(/^0\.1\.0-beta\.5 runs on that store and a workflow starts a subagent of the type "([^"]+)"$/, (w, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const start = subagentStartLines(w)
    expect(start).toHaveLength(1)
    expect(w.recorded!.events[start[0]!]!['agent_type']).toBe(type)
    replay(w, start[0]!)
  })

  define(/^the context the subagent-start hook emits for that subagent carries no brief$/, (w) => {
    const contexts = startContexts(w)
    expect([...contexts.keys()]).toHaveLength(1)
    const context = [...contexts.values()][0]
    // The hook tells it the one line of D593 and nothing of the brief: the
    // brief's text, which the earlier build wrote and a hand-out would carry,
    // is nowhere in it.
    expect(context).toBe(WORKFLOW_SUBAGENT_START_LINE)
    for (const b of briefTexts(w)) expect(String(context)).not.toContain(b)
  })

  define(/^a reader of the store by plain SQL finds the brief row, the run "([^"]+)" and checkpoint number (\d+) unchanged byte for byte$/, (w, run, n) => {
    const now = Object.fromEntries(sql<{ node_id: string; row: string }>(w, `SELECT node_id, json_object('content', hex(content), 'meta', metadata_json, 'created', created_at, 'updated', updated_at, 'session', session_key) AS row FROM nodes WHERE json_extract(metadata_json, '$.run') = ?`, run!).map((r) => [r.node_id, r.row]))
    for (const [id, row] of Object.entries(w.heldRows!)) expect(now[id], `row ${id} as it was`).toBe(row)
    expect(briefRows(w)).toHaveLength(1)
    const cps = sql(w, `SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$._checkpoint_number') = ?`, run!, Number(n))
    expect(cps).toHaveLength(1)
  })

  define(/^a store written before 0\.1\.0-beta\.5 holding a brief addressed to the role "([^"]+)" under the open run "([^"]+)"$/, async (w, role, run) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefAsAnEarlierBuildWrote(w, role!, run!, 'login-form')
    expect(briefRows(w).map((b) => b.role)).toEqual([role])
  })

  define(/^0\.1\.0-beta\.5 runs on that store and (the session-start packet|the status|the doctor) is read$/, async (w, reader) => {
    w.readerText = await readerOutput(w, reader as Reader)
  })

  define(/^(the session-start packet|the status|the doctor) names that brief as no longer handed out because it is addressed to every default subagent$/, (w, _reader) => {
    expect(w.readerText!).toMatch(/Brief no longer handed out: role "workflow-subagent", run "login-rework", key "login-form"[^\n]*addressed to every default subagent/)
  })

  define(/^(the session-start packet|the status|the doctor) says a workflow's subagents are briefed through a named agent type$/, (w, _reader) => {
    expect(w.readerText!).toContain("A workflow's subagents are briefed through a named agent type")
  })

  // ── D534: a brief for a built-in type, and for a custom one ───────

  define(new RegExp(`^someone writes a brief addressed to the agent type ${SPELLED} naming the run "([^"]+)" and the key "([^"]+)"$`), async (w, type, run, key) => {
    await writeBriefThroughTools(w, roleOf(type!), run!, key!)
  })

  define(new RegExp(`^a reader of the store by plain SQL finds the brief row for ${SPELLED}$`), (w, type) => {
    const rows = briefRows(w)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.role).toBe(roleOf(type!))
    expect(w.briefReply!['refused']).toBeUndefined()
  })

  define(new RegExp(`^the writer of the brief receives one line saying ${SPELLED} is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed$`), (w, type) => {
    const note = w.briefReply!['brief_note']
    expect(typeof note).toBe('string')
    expect(String(note).split('\n')).toHaveLength(1)
    expect(note).toContain(`${type} is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed`)
  })

  define(/^the same line says a custom agent type reaches only its own$/, (w) => {
    expect(String(w.briefReply!['brief_note'])).toContain('a custom agent type reaches only its own')
  })

  define(/^the writer of the brief receives a reply with no line on a built-in type's reach$/, (w) => {
    expect(w.briefReply!['node_id']).toEqual(expect.any(String))
    expect(w.briefReply!['brief_note']).toBeUndefined()
    // No string of the reply speaks of a built-in type: the line the
    // outline's rows draw is the one reply field that does, and it is absent.
    expect(Object.values(w.briefReply!).filter((v) => typeof v === 'string' && v.includes('built-in'))).toEqual([])
  })

  // ── D505: a brief stays in effect until its run is closed ─────────

  define(/^a brief for the agent type "([^"]+)" naming the open run "([^"]+)" and the key "([^"]+)", written in an earlier session$/, async (w, role, run, key) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefFor(w, role!, run!, key!, { at: Date.now() / 1000 - 3 * DAY })
  })

  define(/^a brief for the agent type "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await openRunWorld(w)
    await briefFor(w, role!, run!, key!)
  })

  define(/^the run "([^"]+)" closed$/, async (w, run) => {
    await w.store!.openRun({ run: run!, by: 'harness' })
    await w.store!.closeRun({ run: run!, by: 'harness', reason: 'the login form shipped' })
  })

  define(/^a new session starts and a workflow it launches starts a subagent of the type "([^"]+)"$/, (w, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    expect(w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => e['agent_type'])).toContain(type)
    // The recording's session is a session of its own: not the one the
    // brief was written in.
    expect(String(w.recorded!.events[0]!['session_id'])).not.toBe(w.sessionId)
    replay(w, resultLineOf(w))
  })

  define(/^a workflow starts a subagent of the type "([^"]+)"$/, (w, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    expect(w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => e['agent_type'])).toContain(type)
    replay(w, resultLineOf(w))
  })

  define(/^the context the subagent-start hook emits for the reviewer carries the brief$/, (w) => {
    const contexts = startContexts(w)
    expect(contexts.size).toBeGreaterThan(0)
    const brief = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")
    expect(brief).toHaveLength(1)
    for (const [line, context] of contexts) {
      expect(context, `the reviewer started at line ${line} was handed a context`).not.toBeNull()
      expect(context).toContain('carry the login-form of login-rework forward from the checkpoint in effect')
    }
  })

  define(/^the context the subagent-start hook emits for the reviewer carries no brief$/, (w) => {
    const contexts = startContexts(w)
    expect(contexts.size).toBeGreaterThan(0)
    // The reviewer is a named type, so it is told the conditional line of
    // D593 and none of the brief's text.
    for (const [line, context] of contexts) {
      expect(context, `the reviewer started at line ${line}`).toBe(WORKFLOW_RUNNING_START_LINE)
      for (const b of briefTexts(w)) expect(String(context)).not.toContain(b)
    }
  })

  // The six rows: a brief for "reviewer" written <written> days ago and
  // handed out <handed> days ago, and one for `general-purpose`, written 9
  // days ago and handed out 0 days ago.
  define(/^a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written (\d+) days ago and last handed out (\d+) days ago$/, async (w, written, handed) => {
    await openRunWorld(w)
    const now = Date.now() / 1000
    await w.store!.openRun({ run: 'login-rework', by: 'harness', at: now - Number(written) * DAY })
    await briefFor(w, 'reviewer', 'login-rework', 'login-form', { at: now - Number(written) * DAY })
    hooksSubagent(w, 'reviewer', 'reviewer', { TREECONTEXT_TEST_NOW: String(now - Number(handed) * DAY) })
  })

  define(/^a brief for the agent type `general-purpose` naming the open run "search-rework" and the key "search-box", written (\d+) days ago and last handed out (\d+) days ago$/, async (w, written, handed) => {
    const now = Date.now() / 1000
    await w.store!.openRun({ run: 'search-rework', by: 'harness', at: now - Number(written) * DAY })
    await briefFor(w, 'general-purpose', 'search-rework', 'search-box', { at: now - Number(written) * DAY })
    hooksSubagent(w, 'explorer', 'general-purpose', { TREECONTEXT_TEST_NOW: String(now - Number(handed) * DAY) })
  })

  define(/^(the session-start packet|the status|the doctor) is read$/, async (w, reader) => {
    w.readerText = await readerOutput(w, reader as Reader)
  })

  define(new RegExp(`^(the session-start packet|the status|the doctor) names the brief with the role ${SPELLED}, the run "([^"]+)", the key "([^"]+)", its writing (\\d+) days ago and its last handing out (\\d+) days ago$`), (w, _reader, role, run, key, written, handed) => {
    const line = w.readerText!.split('\n').find((l) => l.includes(`Brief in effect: role ${role}, run "${run}", key "${key}"`))
    expect(line, `no line names the brief:\n${w.readerText}`).toBeDefined()
    expect(line).toContain(`written ${written} days ago, last handed out ${handed} days ago`)
  })

  define(new RegExp(`^(the session-start packet|the status|the doctor) says that closing the run "([^"]+)" ends the brief(?: for ${SPELLED})?$`), (w, _reader, run, role) => {
    const lines = w.readerText!.split('\n').filter((l) => l.includes(`Closing the run "${run}" ends the brief`))
    expect(lines, `no line says closing the run "${run}" ends the brief:\n${w.readerText}`).not.toHaveLength(0)
    if (role !== undefined) expect(lines.some((l) => l.includes(`Closing the run "${run}" ends the brief for ${role}`))).toBe(true)
    else expect(lines.some((l) => /role "reviewer"/.test(l))).toBe(true)
  })
}
