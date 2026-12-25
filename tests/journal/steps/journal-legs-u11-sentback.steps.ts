/**
 * journal-legs and journal-workflow-continuity, beta.6 unit u11-sentback-leg
 * (D1765, ending D1583's deferral): a briefed leg the client sends back to
 * hand back its report has that report as its one summary.
 *
 * From the Claude Code 2.1.335 recordings alone (the fixtures README, last
 * section), every event replayed through the commands install wires:
 *  - sentback-leg-plain: the main agent writes a brief (run "login-rework",
 *    key "review", for the type reviewer, checkpointer reviewer) through
 *    this build's server at its recorded place (D802's bridge), starts a
 *    background reviewer told to close with one sentence and no hand-back;
 *    its first stop (`stop_hook_active` false, "Review finished, nothing to
 *    report."), its `SubagentHandback` call ("REPORT-TEXT: login looks
 *    fine."), the main agent's `<agent-message>` prompt carrying the report,
 *    its batch, and its second stop (`stop_hook_active` true, no message),
 *    one session id throughout;
 *  - sentback-leg-across-clear: the same, with a `/clear` typed while the
 *    reviewer runs a pause between its two stops: the first stop under the
 *    first session's id, the hand-back, the report and the second stop under
 *    the new one's, the agent id unchanged;
 *  - sentback-leg-with-checkpoint: as the plain one, but the reviewer first
 *    writes a checkpoint under the brief's run and key (through this build's
 *    server at its recorded place, as the brief), then stops with its
 *    closing sentence; read for the key lookup's pointer to the leg's
 *    return, which starts from a checkpoint the leg wrote (key-lookup.ts
 *    legReturnOf), and for nothing else;
 *  - sentback-leg-plain DERIVED (recordedSessionWithText, the stand-ins'
 *    table): the equal-text case no recording holds, the reviewer's two texts
 *    each replaced by "done" wherever they occur (its first stop's message,
 *    its call's input, the batch, the report and the prompts that quote
 *    them); nothing else changed.
 * The Thens read the store file by plain SQL and the hooks' own output, never
 * a composer of this build.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging, type CaptureWorld } from '../capture-harness.js'
import { openRunWorld, type RunWorld } from '../run-world.js'
import { mcpOver, parseTool } from '../world.js'
import { recordedSession, recordedSessionWithText, replayRecordedSession, type ReplayedEvent } from '../standins.js'

type Events = Array<Record<string, unknown>>

const VERSION = '2.1.335'
const INSERT_TOOL = 'mcp__treecontext__treecontext_insert'
/** The reviewer's own words in both recordings. */
export const SAID = 'Review finished, nothing to report.'
export const HANDED = 'REPORT-TEXT: login looks fine.'

export type SentbackCase = 'plain' | 'across-clear' | 'plain-equal-text' | 'with-checkpoint'

export interface Sentback {
  events: Events
  /** The session the reviewer was briefed and started in, and the one a
   *  /clear made (the same where there was none). */
  first: string
  last: string
  reviewer: string
  stop1: number
  handback: number
  report: number
  stop2: number
  /** What its first stop said and what it handed back, as replayed. */
  said: string
  handed: string
  fired: ReplayedEvent[]
  upTo: (to: number) => Promise<void>
  /** The main agent's MCP client on this build's server (the first
   *  session's), the one the recorded inserts are made through. */
  client: Awaited<ReturnType<typeof mcpOver>>
}

export interface SentbackWorld extends RunWorld {
  sb?: Sentback
}

/** The recording of a case, as replayed (the derived one says so).
 *  `handedAs` (unit u26, D1835): DERIVED, the plain recording with the
 *  reviewer's handed-back text alone replaced by another (a report long
 *  enough for its call's row to keep a whole copy past its preview). */
function eventsOf(c: SentbackCase, handedAs?: string): { events: Events; said: string; handed: string } {
  if (handedAs !== undefined) {
    if (c !== 'plain') throw new Error('handedAs derives from the plain recording only')
    return { events: recordedSessionWithText(VERSION, 'sentback-leg-plain.ndjson', [{ from: HANDED, to: handedAs }]), said: SAID, handed: handedAs }
  }
  if (c === 'plain-equal-text') {
    // DERIVED: only the reviewer's two texts, each to "done" (D1362 for legs).
    return { events: recordedSessionWithText(VERSION, 'sentback-leg-plain.ndjson', [{ from: SAID, to: 'done' }, { from: HANDED, to: 'done' }]), said: 'done', handed: 'done' }
  }
  const file = c === 'plain' ? 'sentback-leg-plain.ndjson' : c === 'with-checkpoint' ? 'sentback-leg-with-checkpoint.ndjson' : 'sentback-leg-across-clear.ndjson'
  return { events: recordedSession(VERSION, file), said: SAID, handed: HANDED }
}

/** A case opened in a run world with this build's server for its one
 *  insert (the brief); `upTo` replays it to a line, the insert before it
 *  made through the server at its place. */
export async function openSentback(w: SentbackWorld, c: SentbackCase, handedAs?: string): Promise<Sentback> {
  if (w.sb) return w.sb
  const { events, said, handed } = eventsOf(c, handedAs)
  const reviewer = String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'reviewer')!['agent_id'])
  const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === reviewer ? [i] : []))
  const handback = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === reviewer)
  const report = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(`<agent-message from="${reviewer}">`))
  // The recording as the client sent it: two stops, the first with its
  // closing words and the second after the hand-back with none; the report
  // reaches the main agent between the hand-back and the second stop.
  expect(stops, 'the reviewer stops twice').toHaveLength(2)
  const [stop1, stop2] = stops as [number, number]
  expect(events[stop1]).toMatchObject({ stop_hook_active: false, last_assistant_message: said, agent_type: 'reviewer' })
  expect(events[stop2]).toMatchObject({ stop_hook_active: true, agent_type: 'reviewer' })
  expect(events[stop2]!['last_assistant_message']).toBeUndefined()
  expect((events[handback]!['tool_input'] as Record<string, unknown>)['message']).toBe(handed)
  expect(stop1).toBeLessThan(handback)
  expect(handback).toBeLessThan(report)
  expect(report).toBeLessThan(stop2)
  const inserts = events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === INSERT_TOOL ? [i] : []))
  const briefs = inserts.map((i) => (events[i]!['tool_input'] as { metadata?: Record<string, unknown> }).metadata)
  expect(briefs.map((m) => [m?.['kind'], m?.['brief_for'], m?.['run'], m?.['key'], m?.['checkpointer']])).toEqual([
    ['brief', 'reviewer', 'login-rework', 'review', 'reviewer'],
    // The reviewer's own checkpoint under the brief's run and key, before
    // its first stop (sentback-leg-with-checkpoint only).
    ...(c === 'with-checkpoint' ? [['checkpoint', undefined, 'login-rework', 'review', undefined]] : []),
  ])
  if (c === 'with-checkpoint') {
    const cp = inserts[1]!
    expect([events[cp]!['agent_id'], cp < stop1]).toEqual([reviewer, true])
  }
  const first = String(events[0]!['session_id'])
  const last = String(events[stop2]!['session_id'])
  await openRunWorld(w, { sessionStart: false })
  const client = await mcpOver(w, { ccSessionId: first, projectDir: w.proj! })
  delete w.client
  delete (w as { clientSession?: unknown }).clientSession
  const replies: Record<string, string> = {}
  const fired: ReplayedEvent[] = []
  let from = 0
  const replay = (to: number): void => {
    const start = from
    fired.push(...replayRecordedSession(w as never as CaptureWorld, events, { lines: (l) => l >= start && l <= to, insertReplies: replies }))
    from = Math.max(from, to + 1)
  }
  const upTo = async (to: number): Promise<void> => {
    for (const i of inserts) {
      if (i < from || i > to) continue
      replay(i)
      const pre = events[i]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
      replies[String(pre['tool_use_id'])] = res.content[0]!.text
      await drainStaging(w as never as CaptureWorld)
    }
    replay(to)
    await drainStaging(w as never as CaptureWorld)
  }
  w.sb = { events, first, last, reviewer, stop1, handback, report, stop2, said, handed, fired, upTo, client }
  return w.sb
}

export const sql = <T>(w: { dbPath?: string }, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

export type LaneRow = { node_id: string; content: string; kind: string | null; created_at: number; session_key: string; run: string | null; writer: string | null }
/** The reviewer's lane by plain SQL, in the order its rows were written. */
export const laneOf = (w: { dbPath?: string }, agent: string): LaneRow[] => sql<LaneRow>(w,
  `SELECT node_id, content, json_extract(metadata_json, '$.kind') AS kind, created_at, session_key, json_extract(metadata_json, '$.run') AS run,
      json_extract(metadata_json, '$._writer') AS writer
     FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, agent)

export type Registration = { session_id: string; stopped_at: number | null; ended: string | null; noticed_by: string | null; reply: string | null; kind: string | null; run: string | null }
export const registrationsOf = (w: { dbPath?: string }, agent: string): Registration[] => sql<Registration>(w,
  'SELECT session_id, stopped_at, ended, noticed_by, reply, kind, run FROM session_registry WHERE agent_id = ?', agent)

/** The line a hook added beside a recorded line, or null for none. */
export const addedAt = (fired: readonly ReplayedEvent[], line: number): string | null => {
  const out = fired.filter((f) => f.line === line).flatMap((f) => f.stdout).join('').trim()
  if (out === '') return null
  return String(((JSON.parse(out) as Record<string, Record<string, unknown>>)['hookSpecificOutput'] ?? {})['additionalContext'] ?? '')
}

/** The first stop as the store held it before the hand-back: one summary
 *  row, its closing words, at the moment the leg was retired. */
function firstStopHeld(w: SentbackWorld): number {
  const l = w.sb!
  const lane = laneOf(w, l.reviewer)
  expect(lane.filter((r) => r.kind === 'subagent-summary').map((r) => r.content), JSON.stringify(lane)).toEqual([l.said])
  const regs = registrationsOf(w, l.reviewer)
  expect(regs.map((r) => [r.session_id, r.ended, r.kind, r.run])).toEqual([[l.first, 'retired', 'subagent', 'login-rework']])
  return Number(regs[0]!.stopped_at)
}

/** The leg after its second stop: one registration, ended once, at its
 *  first stop (W9), its reply released; one summary row, the words it handed
 *  back, under its writer and run; its first stop's words kept as history. */
export function endedOnceWithItsReport(w: SentbackWorld, firstStop: number): LaneRow {
  const l = w.sb!
  const lane = laneOf(w, l.reviewer)
  const sums = lane.filter((r) => r.kind === 'subagent-summary')
  expect(sums.map((r) => r.content), `the reviewer's lane: ${JSON.stringify(lane).slice(0, 1200)}`).toEqual([l.handed])
  expect([sums[0]!.writer, sums[0]!.run]).toEqual(['reviewer', 'login-rework'])
  if (l.said !== l.handed) {
    expect(lane.filter((r) => r.content === l.said).map((r) => r.kind)).toEqual([null])
    expect(Number(lane.find((r) => r.content === l.said)!.created_at)).toBe(firstStop)
    // The summary is the newest row of the lane's summaries and after the
    // first stop's.
    expect(Number(sums[0]!.created_at)).toBeGreaterThan(firstStop)
  }
  const regs = registrationsOf(w, l.reviewer)
  expect(regs.map((r) => ({ ...r, stopped_at: Number(r.stopped_at) }))).toEqual([
    { session_id: l.first, stopped_at: firstStop, ended: 'retired', noticed_by: null, reply: null, kind: 'subagent', run: 'login-rework' },
  ])
  return sums[0]!
}

/** The second world of the first scenario: sentback-leg-with-checkpoint,
 *  replayed beside the plain recording, step for step (see that scenario's
 *  key-lookup step). Its own home, project, store and hooks. */
const checkpointed = (w: SentbackWorld): SentbackWorld => w.facts!['with-checkpoint'] as SentbackWorld

// ── journal-legs (D1765) ─────────────────────────────────────────────

export const legsU11SentbackDefiner = (reg: Registry<SentbackWorld>): void => {
  // Two recordings, replayed step for step in two worlds: the plain one,
  // which is the Given word for word, binds every clause but the key
  // lookup's; the one where the reviewer also wrote a checkpoint before its
  // first stop binds the key lookup's (its own step says why).
  reg.define(/^a reviewer leg under the run "login-rework" and the key "review" that stops with a closing sentence and no hand-back$/, async (w: SentbackWorld) => {
    const l = await openSentback(w, 'plain')
    await l.upTo(l.stop1)
    w.facts!['firstStop'] = firstStopHeld(w)
    const ck = { defer: w.defer } as unknown as SentbackWorld
    const c = await openSentback(ck, 'with-checkpoint')
    await c.upTo(c.stop1)
    ck.facts!['firstStop'] = firstStopHeld(ck)
    w.facts!['with-checkpoint'] = ck
  })

  reg.define(/^the client sends it back, and it hands back its report and stops again$/, async (w: SentbackWorld) => {
    const l = w.sb!
    await l.upTo(l.stop2)
    const ck = checkpointed(w)
    await ck.sb!.upTo(ck.sb!.stop2)
  })

  reg.define(/^the store holds one summary row for the leg, the report it handed back, and its first stop's text as its history$/, (w: SentbackWorld) => {
    endedOnceWithItsReport(w, Number(w.facts!['firstStop']))
  })

  // The key lookup points to a leg's return only from a checkpoint the leg
  // wrote (key-lookup.ts legReturnOf, reached through a checkpoint in
  // effect): the plain recording's reviewer wrote none, so this clause is
  // read on sentback-leg-with-checkpoint, the same leg sent back the same
  // way, its checkpoint written before its first stop. The checkpoint is
  // the setup the lookup needs, not a part of the leg's return; the
  // scenario's words stay as ruled. The lookup is the real one: the query
  // tool's key_lookup mode, through this build's server, as the main agent
  // asks it once the recording has ended.
  reg.define(/^the key lookup's pointer to the leg's return names that summary row, and the leg ended once$/, async (w: SentbackWorld) => {
    const ck = checkpointed(w)
    const c = ck.sb!
    await c.upTo(c.events.length - 1)
    // The same outcome as the plain recording's, in this world too.
    const sum = endedOnceWithItsReport(ck, Number(ck.facts!['firstStop']))
    const lookup = parseTool(await c.client.callTool({ name: 'treecontext_query', arguments: { key_lookup: { run: 'login-rework', key: 'review' } } })) as {
      checkpoints: Array<{ number: number; writer: string; content: string; return: { summary_node_id: string | null; line: string; leg: { agent_id: string; role: string | null; state: string } | null } }>
      legs: Array<Record<string, unknown>>
    }
    expect(lookup.checkpoints.map((cp) => [cp.number, cp.writer, cp.content]), JSON.stringify(lookup).slice(0, 1500)).toEqual([[1, 'reviewer', 'CHECKPOINT: login.ts read, one place left to check.']])
    const ret = lookup.checkpoints[0]!.return
    expect(ret.summary_node_id).toBe(sum.node_id)
    expect(ret.line).toContain(`the summary row ${sum.node_id} (writer "reviewer", run "login-rework"`)
    // Ended once: one leg of the reviewer's in the lookup, ended at its
    // first stop and never live again (W9).
    expect(ret.leg).toMatchObject({ agent_id: c.reviewer, role: 'reviewer', state: 'retired' })
    expect(lookup.legs.filter((g) => g['agent_id'] === c.reviewer).map((g) => [g['state'], g['stopped_at']])).toEqual([['retired', Number(ck.facts!['firstStop'])]])
  })

  reg.define(/^a reviewer leg that stopped with a closing sentence and no hand-back, sent back, that has handed back its report$/, async (w: SentbackWorld) => {
    const l = await openSentback(w, 'plain')
    await l.upTo(l.handback)
    w.facts!['firstStop'] = firstStopHeld(w)
  })

  reg.define(/^its report reaches the main agent before the leg stops again$/, async (w: SentbackWorld) => {
    const l = w.sb!
    expect(String(l.events[l.report]!['prompt'])).toContain(l.handed)
    await l.upTo(l.report)
  })

  reg.define(/^the line beside the report says its summary, the words it handed back, is written at its stop, and names no row$/, (w: SentbackWorld) => {
    const l = w.sb!
    const line = addedAt(l.fired, l.report)
    expect(line, 'a line beside the reviewer\'s report').not.toBeNull()
    expect(line!.split('\n')).toHaveLength(1)
    expect(line).toContain('its summary row, these words, is not written yet; it is written at its stop')
    expect(line).toContain('writer "reviewer", run "login-rework"')
    // No row id of the store's, the first stop's summary row among them.
    for (const r of sql<{ node_id: string }>(w, 'SELECT node_id FROM nodes')) expect(line).not.toContain(r.node_id)
  })

  reg.define(/^a reviewer leg whose first stop said "done", sent back, that hands back "done" and stops again$/, async (w: SentbackWorld) => {
    const l = await openSentback(w, 'plain-equal-text')
    await l.upTo(l.stop1)
    w.facts!['firstStop'] = firstStopHeld(w)
    await l.upTo(l.stop2)
  })

  reg.define(/^its lane holds one summary row, "done", and no row of that text as history$/, (w: SentbackWorld) => {
    const l = w.sb!
    const lane = laneOf(w, l.reviewer)
    expect(lane.filter((r) => r.content === 'done').map((r) => r.kind), JSON.stringify(lane)).toEqual(['subagent-summary'])
    // The first stop's row stays the summary, at its moment (D1362 for legs).
    const sum = lane.find((r) => r.kind === 'subagent-summary')!
    expect(Number(sum.created_at)).toBe(Number(w.facts!['firstStop']))
    expect(registrationsOf(w, l.reviewer).map((r) => [r.ended, Number(r.stopped_at), r.reply])).toEqual([['retired', Number(w.facts!['firstStop']), null]])
  })
}

// ── journal-workflow-continuity (D1765 across a /clear) ──────────────

export const workflowContinuityU11SentbackDefiner = (reg: Registry<SentbackWorld>): void => {
  reg.define(/^a reviewer leg that stops with a closing sentence and no hand-back, and the developer types \/clear$/, async (w: SentbackWorld) => {
    const l = await openSentback(w, 'across-clear')
    const clear = l.events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    expect(l.stop1).toBeLessThan(clear)
    expect(clear).toBeLessThan(l.handback)
    expect(l.last).not.toBe(l.first)
    expect(String(l.events[clear]!['session_id'])).toBe(l.last)
    await l.upTo(clear)
    w.facts!['firstStop'] = firstStopHeld(w)
  })

  reg.define(/^the client sends it back under the new session, and it hands back its report and stops again$/, async (w: SentbackWorld) => {
    const l = w.sb!
    for (const i of [l.handback, l.report, l.stop2]) expect(l.events[i]!['session_id']).toBe(l.last)
    await l.upTo(l.stop2)
  })

  reg.define(/^a reader of the store by plain SQL finds one registration of the leg, its summary row the report it handed back$/, (w: SentbackWorld) => {
    const l = w.sb!
    const sum = endedOnceWithItsReport(w, Number(w.facts!['firstStop']))
    // In its one lane: its rows under both sessions, the summary staged
    // under the session its stop came in.
    expect(sum.session_key).toBe(l.last)
    expect(sql<{ n: number }>(w, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ? AND session_id = ?', l.reviewer, l.last)[0]!.n).toBe(0)
  })
}
