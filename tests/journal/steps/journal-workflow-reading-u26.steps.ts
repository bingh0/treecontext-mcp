/**
 * Unit u26 of beta.6 batch 8 (D1835, the owner's ruling of 2026-12-02;
 * D1836, D1837): reading a subagent's lane gives its report once.
 *
 * Every hand-back, stop and call here is a recorded event of Claude Code
 * replayed through the commands install wires (replayRecordedSession) and
 * read back through this build's server, as an agent reads a lane:
 *  - as recorded: stop-turn-relaunch (2.1.332), the one recorded hand-back
 *    long enough for its call's row to keep a whole copy past its preview
 *    (531 characters), a workflow's subagent that hands back and stops;
 *  - DERIVED (recordedSessionWithText, the stand-ins' table: the model's
 *    own words replaced, no key, id, event or field touched), because no
 *    recording holds a report of the scenario's 16000 characters:
 *    r-legs-gp (2.1.332), the builder's handed-back words to the report
 *    and its command to a test run long enough to keep a whole copy; and
 *    agent-alone-across-clear (2.1.332, D1360), the hand-back's words to
 *    the report.
 * The helpers below are read by tests/trail-preview.test.ts too.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, recordedSessionWithText, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { REPLY_TOOL_NAMES } from '../../../src/door-tools.js'
import { FULL_TAIL_SEPARATOR } from '../../../src/persistence/capture-constants.js'

type Events = Array<Record<string, unknown>>
export type TrailClient = Awaited<ReturnType<typeof mcpOver>>
/** One entry of a lane read or of a read by id, as the server returns it. */
export interface Shown { nodeId: string; content: string; metadata: Record<string, unknown> | null; createdAt: number }
export interface Trail { writer: string; node_count: number; omitted?: number; omitted_note?: string; nodes: Shown[] }

/** A report of exactly `n` characters, many lines, none of them words a
 *  recording holds. */
export const reportOf = (n: number, word = 'finding'): string => {
  const lines: string[] = []
  for (let i = 1; lines.join('\n').length < n; i++) lines.push(`${word} ${String(i)}: the login form keeps its state across a reload, checked on the staging build`)
  return `${lines.join('\n').slice(0, n - 1)}.`
}

export const sqlOf = <T>(w: { dbPath?: string }, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}

/** A lane read as an agent makes it: `treecontext_export` with `writer`. */
export const trailOf = async (client: TrailClient, writer: string, cap?: number): Promise<{ trail: Trail; text: string }> => {
  const res = await client.callTool({ name: 'treecontext_export', arguments: { writer, ...(cap !== undefined ? { max_export_nodes: cap } : {}) } }) as { content: Array<{ type: string; text: string }> }
  return { trail: parseTool(res) as never as Trail, text: res.content[0]!.text }
}
/** One entry read by its id: `treecontext_export` with `node_id`. */
export const byId = async (client: TrailClient, id: string): Promise<Shown> =>
  (parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: id } })) as never as { nodes: Shown[] }).nodes[0]!
export const toolOf = (n: Shown): string | null => (typeof n.metadata?.['tool_name'] === 'string' ? n.metadata['tool_name'] : null)
export const handBacks = (t: Trail): Shown[] => t.nodes.filter((n) => REPLY_TOOL_NAMES.includes(toolOf(n) ?? ''))
export const summariesIn = (t: Trail): Shown[] => t.nodes.filter((n) => n.metadata?.['kind'] === 'subagent-summary')
export const PREVIEW_MARK = '…[preview;'
/** How many times `text` stands whole in a reply's own text (JSON). */
export const timesWhole = (replyText: string, text: string): number => replyText.split(JSON.stringify(text).slice(1, -1)).length - 1

/** The preview the lane read owes a hand-back row: built from the row as
 *  its own id returns it, the display boundary the store holds for it, and
 *  the summary that holds its report. */
export const previewOwed = (w: { dbPath?: string }, whole: Shown, summary: Shown): string => {
  const [b] = sqlOf<{ preview_len: number | null }>(w, 'SELECT preview_len FROM nodes WHERE node_id = ?', whole.nodeId)
  expect(b?.preview_len, 'the hand-back row keeps a whole copy past its preview').toBeGreaterThan(0)
  return `${whole.content.slice(0, b!.preview_len!)}${PREVIEW_MARK} full content ${String(whole.content.length)} chars via treecontext_export with node_id "${whole.nodeId}"; `
    + `the report this call carried, ${String(summary.content.length)} chars, is whole in this lane's summary, entry ${summary.nodeId}]`
}
/** Every row of a lane read but the hand-back calls' is what its id returns. */
export const othersWhole = async (client: TrailClient, t: Trail): Promise<void> => {
  for (const n of t.nodes) {
    if (REPLY_TOOL_NAMES.includes(toolOf(n) ?? '')) continue
    expect(n.content, `the ${toolOf(n) ?? String(n.metadata?.['kind'] ?? 'plain')} row ${n.nodeId}`).toBe((await byId(client, n.nodeId)).content)
  }
}

interface U26World extends CaptureWorld {
  u26?: {
    agent: string
    /** The report its hand-back carried. */
    report: string
    /** What its first stop said, where it stopped before handing back. */
    closing?: string
    /** The command of the test run in its lane. */
    testRun?: string
    client?: TrailClient
    read?: { trail: Trail; text: string }
  }
}

/** The recorded events up to and with line `to`, replayed through the
 *  installed commands, then drained. */
async function replayTo(w: U26World, events: Events, to: number): Promise<void> {
  replayRecordedSession(w, events, { lines: (l) => l <= to })
  await drainStaging(w)
}
const messageOf = (e: Record<string, unknown> | undefined): string => String((e?.['tool_input'] as Record<string, unknown> | undefined)?.['message'])
const clientOf = async (w: U26World): Promise<TrailClient> => (w.u26!.client ??= await mcpOver(w))

export const workflowReadingU26Definer = (reg: Registry<U26World>): void => {
  reg.define(/^a subagent that handed back a report of (16000) characters and stopped$/, async (w: U26World, size: unknown) => {
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'r-legs-gp.ndjson')
    const handback = rec.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_type'] === 'builder')
    const agent = String(rec[handback]!['agent_id'])
    const stop = rec.findIndex((e, i) => i > handback && e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    const ran = rec.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && e['agent_id'] === agent)
    expect([handback > 0, stop > handback, (ran?.['tool_input'] as Record<string, unknown> | undefined)?.['command']]).toEqual([true, true, 'sh pause.sh 30'])
    const report = reportOf(Number(size))
    expect(report).toHaveLength(Number(size))
    // DERIVED: the builder's handed-back words to the report, and the
    // command it ran to a test run long enough to keep a whole copy.
    const testRun = `npx vitest run ${Array.from({ length: 40 }, (_, i) => `tests/login/form-${String(i)}.test.ts`).join(' ')}`
    const events = recordedSessionWithText('2.1.332', 'r-legs-gp.ndjson', [{ from: messageOf(rec[handback]), to: report }, { from: 'sh pause.sh 30', to: testRun }])
    await replayTo(w, events, stop)
    w.u26 = { agent, report, testRun }
  })

  reg.define(/^a subagent that stopped with its closing words, was sent back and handed back a report of (16000) characters, and has not stopped again$/, async (w: U26World, size: unknown) => {
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
    const handback = rec.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback')
    const agent = String(rec[handback]!['agent_id'])
    const stops = rec.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent ? [i] : []))
    // The recording: it stops with its closing words, hands back, stops again.
    expect([stops.length, stops[0]! < handback, handback < stops[1]!]).toEqual([2, true, true])
    const closing = String(rec[stops[0]!]!['last_assistant_message'])
    expect(closing).toBe('SubagentHandback({message: "agentdone"})')
    const report = reportOf(Number(size))
    // DERIVED: the hand-back's words alone, to the report.
    const events = recordedSessionWithText('2.1.332', 'agent-alone-across-clear.ndjson', [{ from: messageOf(rec[handback]), to: report }])
    await replayTo(w, events, handback)
    w.u26 = { agent, report, closing }
  })

  reg.define(/^a workflow's subagent whose hand-back of (531) characters and whose stop are replayed from a recording of Claude Code$/, async (w: U26World, size: unknown) => {
    await openCaptureWorld(w)
    // As recorded, nothing replaced.
    const events = recordedSession('2.1.332', 'stop-turn-relaunch.ndjson')
    const handback = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && messageOf(e).length === Number(size))
    expect(handback, `the recording holds a hand-back of ${String(size)} characters`).toBeGreaterThan(0)
    expect(events[handback]).toMatchObject({ agent_type: 'workflow-subagent' })
    const agent = String(events[handback]!['agent_id'])
    const stop = events.findIndex((e, i) => i > handback && e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    expect(stop).toBeGreaterThan(handback)
    await replayTo(w, events, stop)
    w.u26 = { agent, report: messageOf(events[handback]) }
  })

  reg.define(/^the main agent reads that subagent's lane, newest first, two entries$/, async (w: U26World) => {
    w.u26!.read = await trailOf(await clientOf(w), w.u26!.agent, 2)
  })

  reg.define(/^the main agent reads that subagent's lane$/, async (w: U26World) => {
    w.u26!.read = await trailOf(await clientOf(w), w.u26!.agent)
  })

  /** The lane read gave the report once, in the summary, and the call's
   *  row as the preview owed; what the preview's line says to do, done. */
  const readOnce = async (w: U26World): Promise<{ call: Shown; summary: Shown; whole: Shown }> => {
    const u = w.u26!
    const { trail, text } = u.read!
    const client = await clientOf(w)
    const [summary] = summariesIn(trail)
    const [call] = handBacks(trail)
    expect([summariesIn(trail).length, handBacks(trail).length]).toEqual([1, 1])
    // The report whole, once in the whole reply: as the lane's summary.
    expect(summary!.content).toBe(u.report)
    expect(timesWhole(text, u.report)).toBe(1)
    // The call: its preview, then the line with the row's full length, the
    // report's, the call that fetches the row and the summary's id.
    const whole = await byId(client, call!.nodeId)
    expect(call!.content).toBe(previewOwed(w, whole, summary!))
    expect(call!.content).toContain(`the report this call carried, ${String(u.report.length)} chars,`)
    expect(call!.content).toContain(`full content ${String(whole.content.length)} chars via treecontext_export with node_id "${call!.nodeId}"`)
    expect(call!.content.length).toBeLessThan(whole.content.length)
    // Fetched as the line says: the row as stored, the report whole in it.
    expect(whole.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${u.report}\nOutput:\n`)
    expect(whole.content.includes(PREVIEW_MARK)).toBe(false)
    return { call: call!, summary: summary!, whole }
  }

  reg.define(/^it gets the report whole once, as the lane's summary, and the hand-back call as a preview that says the report's full length and how to fetch it$/, async (w: U26World) => {
    const { trail, text } = w.u26!.read!
    // Newest first, two entries: the call and the summary after it.
    expect(trail.node_count).toBe(2)
    expect(trail.nodes.map((n) => toolOf(n) ?? String(n.metadata?.['kind']))).toEqual(['SubagentHandback', 'subagent-summary'])
    const { call } = await readOnce(w)
    expect(call.content.length).toBeLessThan(1000)
    // The two entries together weigh little more than the report (they
    // weighed more than twice it).
    expect(text.length).toBeLessThan(1.2 * w.u26!.report.length)
  })

  reg.define(/^a test run in the same lane is returned whole$/, async (w: U26World) => {
    const u = w.u26!
    const client = await clientOf(w)
    const { trail } = await trailOf(client, u.agent)
    const runs = trail.nodes.filter((n) => toolOf(n) === 'Bash')
    expect(runs).toHaveLength(1)
    const [run] = runs
    // Its row keeps a whole copy past its preview, as the hand-back's does,
    // so a read that cut every tool row would cut this one.
    const [b] = sqlOf<{ preview_len: number | null }>(w, 'SELECT preview_len FROM nodes WHERE node_id = ?', run!.nodeId)
    expect(b!.preview_len).toBeGreaterThan(0)
    expect(run!.content.length).toBeGreaterThan(b!.preview_len!)
    expect(run!.content).toBe((await byId(client, run!.nodeId)).content)
    expect(run!.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\ncommand:\n${u.testRun!}\n`)
    expect(run!.content.includes(PREVIEW_MARK)).toBe(false)
    // And every other row of the lane beside the hand-back call.
    await othersWhole(client, trail)
  })

  reg.define(/^it gets the hand-back call whole, with the report of (16000) characters in it$/, async (w: U26World, size: unknown) => {
    const u = w.u26!
    const { trail } = u.read!
    const [call] = handBacks(trail)
    expect(handBacks(trail)).toHaveLength(1)
    expect(u.report).toHaveLength(Number(size))
    expect(call!.content).toBe((await byId(await clientOf(w), call!.nodeId)).content)
    expect(call!.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${u.report}\nOutput:\n`)
    expect(call!.content.includes(PREVIEW_MARK)).toBe(false)
  })

  reg.define(/^it gets the lane's summary whole, the subagent's closing words$/, (w: U26World) => {
    const u = w.u26!
    expect(summariesIn(u.read!.trail).map((n) => n.content)).toEqual([u.closing!])
  })

  reg.define(/^it gets the (531) characters whole once, as the lane's summary, and the hand-back call as a preview that names that summary$/, async (w: U26World, size: unknown) => {
    expect(w.u26!.report).toHaveLength(Number(size))
    const { call, summary } = await readOnce(w)
    expect(call.content.endsWith(`is whole in this lane's summary, entry ${summary.nodeId}]`)).toBe(true)
  })

  reg.define(/^the hand-back call fetched by its id is returned whole, the (531) characters in it$/, async (w: U26World, size: unknown) => {
    const u = w.u26!
    const [call] = handBacks(u.read!.trail)
    const whole = await byId(await clientOf(w), call!.nodeId)
    expect(u.report).toHaveLength(Number(size))
    expect(whole.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${u.report}\nOutput:\n`)
    expect(whole.content.includes(PREVIEW_MARK)).toBe(false)
    // As the store holds it, character for character.
    const [stored] = sqlOf<{ n: number }>(w, 'SELECT preview_len AS n FROM nodes WHERE node_id = ?', call!.nodeId)
    expect(whole.content.length).toBeGreaterThan(stored!.n)
    expect(call!.content.slice(0, stored!.n)).toBe(whole.content.slice(0, stored!.n))
  })
}
