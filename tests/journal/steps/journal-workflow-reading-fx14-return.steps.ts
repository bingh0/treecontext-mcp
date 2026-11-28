/**
 * journal-workflow-reading, unit fx14-return (debt round 6, 2026-11-28):
 * a briefed leg's pointer to its summary row beside its return (D369, D535,
 * D1331, D1361), from r-legs (2.1.332) alone, every event replayed through
 * the commands install wires, none written by hand.
 *
 * r-legs is one session typed by a script: three briefs of the main agent
 * (run "login-rework", keys "gp", "review" and "build", for the types
 * general-purpose, reviewer and builder), an Agent-tool reviewer that
 * returns within the main agent's turn (its `<agent-message>` at line 54,
 * before the Stop at 57), an Agent-tool builder that returns after it (its
 * `<agent-message>` at 67), and a workflow whose one subagent is a
 * general-purpose. On this client every Agent-tool subagent's report reaches
 * the main agent as an `<agent-message from="<agent id>">` prompt, no task
 * notification (the notification at 55 is the workflow's).
 *
 * Every `treecontext_insert` the recording holds (the three briefs, the
 * three subagents' checkpoints) is made through this build's server at its
 * recorded moment (D802's bridge, `insertReplies`), so the briefs and the
 * checkpoints are this build's rows; the steps never write a brief of their
 * own (review5-text-reading N4). The Thens compare the added line with the
 * summary row the store holds (read by plain SQL), never with the line's
 * own composer.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging } from '../capture-harness.js'
import { openRunWorld } from '../run-world.js'
import { mcpOver } from '../world.js'
import { recordedSession, replayRecordedSession, type ReplayedEvent } from '../standins.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'

type Events = Array<Record<string, unknown>>

interface Fx14ReturnWorld extends WorkflowReadingWorld {
  ret14?: {
    events: Events; main: string; reviewer: string; builder: string
    reviewerReturn: number; builderReturn: number; turnStop: number
    fired: ReplayedEvent[]
    upTo: (to: number) => Promise<void>
  }
}

const R_LEGS = { version: '2.1.332', file: 'r-legs.ndjson' }
const INSERT_TOOL = 'mcp__treecontext__treecontext_insert'

const sql = <T>(w: WorkflowReadingWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** The line a hook added beside a recorded line, or null for none. */
export const addedAt = (fired: readonly ReplayedEvent[], line: number): string | null => {
  const out = fired.filter((f) => f.line === line).flatMap((f) => f.stdout).join('').trim()
  if (out === '') return null
  return String(((JSON.parse(out) as Record<string, Record<string, unknown>>)['hookSpecificOutput'] ?? {})['additionalContext'] ?? '')
}

/** The leg's summary row as the store holds it: its id, writer, run and key. */
const summaryOf = (w: WorkflowReadingWorld, agent: string): Array<{ node_id: string; writer: string | null; run: string | null; key: string | null }> => sql(w,
  `SELECT node_id, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.key') AS key
     FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'`, agent)

/** r-legs opened in a run world with this build's server for its inserts;
 *  `upTo` replays it to a line, each insert before it made through the
 *  server at its moment (also used by tests/agent-message-pointer.test.ts). */
export async function openRLegsReturns(w: Fx14ReturnWorld): Promise<NonNullable<Fx14ReturnWorld['ret14']>> {
  if (w.ret14) return w.ret14
  const events = recordedSession(R_LEGS.version, R_LEGS.file)
  const main = String(events[0]!['session_id'])
  const typeOf = (t: string): string => String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === t)!['agent_id'])
  const returnOf = (id: string): number => events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(`<agent-message from="${id}">`))
  const reviewer = typeOf('reviewer'), builder = typeOf('builder')
  const launchTurn = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent')
  const turnStop = events.findIndex((e, i) => i > launchTurn && e['hook_event_name'] === 'Stop')
  // Every insert of the recording: the main agent's three briefs and the subagents' checkpoints.
  const inserts = events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === INSERT_TOOL ? [i] : []))
  const briefs = inserts.map((i) => (events[i]!['tool_input'] as { metadata?: Record<string, unknown> }).metadata).filter((m) => m?.['kind'] === 'brief')
  expect(briefs.map((m) => [m!['brief_for'], m!['run'], m!['key']])).toEqual([['general-purpose', 'login-rework', 'gp'], ['reviewer', 'login-rework', 'review'], ['builder', 'login-rework', 'build']])
  await openRunWorld(w, { sessionStart: false })
  const client = await mcpOver(w, { ccSessionId: main, projectDir: w.proj! })
  delete w.client
  delete (w as { clientSession?: unknown }).clientSession
  const replies: Record<string, string> = {}
  const fired: ReplayedEvent[] = []
  let from = 0
  const replay = (to: number): void => {
    const start = from
    fired.push(...replayRecordedSession(w, events, { lines: (l) => l >= start && l <= to, insertReplies: replies }))
    from = Math.max(from, to + 1)
  }
  // Up to a line: each insert before it made through this build's server at its moment.
  const upTo = async (to: number): Promise<void> => {
    for (const i of inserts) {
      if (i < from || i > to) continue
      replay(i)
      const pre = events[i]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
      await drainStaging(w)
    }
    replay(to)
    await drainStaging(w)
  }
  w.ret14 = { events, main, reviewer, builder, reviewerReturn: returnOf(reviewer), builderReturn: returnOf(builder), turnStop, fired, upTo }
  return w.ret14
}

export const workflowReadingFx14ReturnDefiner = (reg: Registry<Fx14ReturnWorld>): void => {
  const open = openRLegsReturns

  reg.define(/^a reviewer leg under the run "login-rework" and the key "review" that the Agent tool starts in the background and that returns within the turn$/, async (w: Fx14ReturnWorld) => {
    const l = await open(w)
    expect(l.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === l.reviewer)).toMatchObject({ agent_type: 'reviewer' })
    expect(l.reviewerReturn, 'the reviewer\'s report reaches the main agent before its Stop').toBeGreaterThan(0)
    expect(l.reviewerReturn).toBeLessThan(l.turnStop)
  })

  reg.define(/^a builder leg under the run "login-rework" and the key "build" that the Agent tool starts in the background and that returns after the turn has ended$/, async (w: Fx14ReturnWorld) => {
    const l = await open(w)
    expect(l.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === l.builder)).toMatchObject({ agent_type: 'builder' })
    expect(l.builderReturn, 'the builder\'s report reaches the main agent after its Stop').toBeGreaterThan(l.turnStop)
  })

  reg.define(/^the reviewer leg finishes and its return reaches the main agent within the turn$/, async (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    await l.upTo(l.reviewerReturn)
    // The briefs are this build's rows, made through its server.
    expect(sql<{ key: string }>(w, "SELECT json_extract(metadata_json, '$.key') AS key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief' ORDER BY created_at").map((r) => r.key)).toEqual(['gp', 'review', 'build'])
  })

  reg.define(/^the main agent receives, beside the reviewer's return, one added line naming the summary row, its writer "reviewer", the run "login-rework" and the key "review"$/, (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    pointerNames(w, addedAt(l.fired, l.reviewerReturn), l.reviewer, 'reviewer', 'review')
  })

  // The builder's half (D1363, ratified as D1454 and D1456): in r-legs the
  // builder hands back (PostToolUse), its report reaches the main agent, then
  // it stops, so the line beside the report says its row is not written yet,
  // and the row is there at the stop. The same recording and assertions as
  // tests/agent-message-pointer.test.ts's builder case.
  const handbackOf = (l: NonNullable<Fx14ReturnWorld['ret14']>): number => l.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === l.builder)
  const stopOf = (l: NonNullable<Fx14ReturnWorld['ret14']>): number => l.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.builder)

  reg.define(/^the builder leg's return arrives later in the conversation, before the builder leg has stopped$/, async (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    // The recording: its hand-back, then its report, then its one stop.
    expect(handbackOf(l)).toBeGreaterThan(-1)
    expect(handbackOf(l)).toBeLessThan(l.builderReturn)
    expect(l.builderReturn).toBeLessThan(stopOf(l))
    expect(String(l.events[l.builderReturn]!['prompt']).startsWith(`<agent-message from="${l.builder}">`)).toBe(true)
    await l.upTo(l.builderReturn)
  })

  reg.define(/^the main agent receives, beside the builder's return when it arrives, one added line saying its summary row, the words it handed back, is not written yet and is written at its stop, under its writer "builder", the run "login-rework" and the key "build"$/, (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    const line = addedAt(l.fired, l.builderReturn)
    expect(line, 'a line beside the builder\'s return').not.toBeNull()
    expect(line!.split('\n'), 'one added line').toHaveLength(1)
    expect(line).toContain('its summary row, these words, is not written yet')
    expect(line).toContain('it is written at its stop')
    expect(line).toContain('writer "builder", run "login-rework", key "build"')
    expect(line).not.toContain('left no summary row')
  })

  reg.define(/^the store holds no summary row of the builder's then$/, (w: Fx14ReturnWorld) => {
    expect(summaryOf(w, w.ret14!.builder)).toEqual([])
  })

  reg.define(/^the builder leg stops$/, async (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    await l.upTo(stopOf(l))
  })

  reg.define(/^the store holds its summary row, the words it handed back, under the writer "builder", the run "login-rework" and the key "build"$/, (w: Fx14ReturnWorld) => {
    const l = w.ret14!
    const handed = String((l.events[handbackOf(l)]!['tool_input'] as Record<string, unknown>)['message'])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare("SELECT content, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.key') AS key FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'").all(l.builder) as Array<{ content: string; writer: string; run: string; key: string }>
      expect(rows.map((r) => [r.content, r.writer, r.run, r.key])).toEqual([[handed, 'builder', 'login-rework', 'build']])
    } finally { db.close() }
  })
}

/** The added line names the leg's one summary row, as the store holds it,
 *  with its writer, run and key. */
export const pointerNames = (w: WorkflowReadingWorld, added: string | null, agent: string, role: string, key: string): void => {
  expect(added, `a line beside the ${role}'s return`).not.toBeNull()
  expect(added!.split('\n'), 'one added line').toHaveLength(1)
  const rows = summaryOf(w, agent)
  expect(rows, `the ${role}'s summary row in the store`).toHaveLength(1)
  const s = rows[0]!
  expect([s.writer, s.run, s.key]).toEqual([role, 'login-rework', key])
  expect(added).toContain(s.node_id)
  expect(added).toContain(`writer "${role}"`)
  expect(added).toContain('run "login-rework"')
  expect(added).toContain(`key "${key}"`)
}
