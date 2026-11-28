/**
 * journal-workflow-continuity, unit fx13-clear (debt round 5, 2026-11-28).
 *
 * A /restart (D789 amending D603, D604; D889 "as at a /restart"): the
 * client's resume start under the same session id with no session end
 * before it (D614's probe; step C of terminal-clear-stop-restart, 2.1.327,
 * line 99). Its agent still has its conversation, so the start hands it no
 * re-orientation: no line of the lane's thread, no chapter summary, no
 * bookmark, no developer turn, no snapshot line. The Givens and the When are
 * the fx8 file's (restartableSession, restartFires); these are the Thens
 * that read what the start emitted.
 *
 * An Agent-tool subagent across a /clear (D1261, re-ruling D637 and D638):
 * the client does not stop it; it goes on under the new session's id and
 * its stops arrive there (agent-alone-across-clear, 2.1.332: one background
 * general-purpose subagent "a1" = a8356f4e44c6977be, no workflow anywhere;
 * SubagentStart 4 and its Bash PreToolUse 10 under S1; SessionEnd "clear"
 * 11, SessionStart "clear" 12; its Bash PostToolUse 13, its first stop 15,
 * the hand-back's calls 16 and 17 and its second stop 21 under S2). It is
 * left not yet ended at the /clear, carried to S2, and ends in its one lane.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { hookJson, openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { sql, fire, yesterdayLocal } from './journal-workflow-continuity-ends.steps.js'
import { type Fx8World } from './journal-workflow-continuity-fx8.steps.js'

export interface Fx13ClearWorld extends Fx8World {
  /** The lone Agent-tool subagent across a /clear: the recording, its sessions, the moments, the lane lists read. */
  f13?: { events: Array<Record<string, unknown>>; S1: string; S2: string; a1: string; t0: number; before?: Record<string, unknown>; after?: Record<string, unknown> }
}

const ALONE = { version: '2.1.332', file: 'agent-alone-across-clear.ndjson' }
/** The recorded lines the steps fire. */
const L = { start: 4, call: 10, end: 11, clear: 12, returned: 13, stop1: 15, stop2: 21 } as const

/** An agent of the new session listing the lanes with no summary, through the tools. */
async function laneList(w: Fx13ClearWorld): Promise<Record<string, unknown>> {
  const client = await mcpOver(w, { ccSessionId: w.f13!.S2 })
  const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: {} } }))
  const list = reply['list_lanes_with_no_summary'] as Record<string, unknown> | undefined
  expect(list, `the lane list: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
  return list!
}
const laneOf = (list: Record<string, unknown>, id: string): Record<string, unknown> | undefined =>
  (list['lanes'] as Array<Record<string, unknown>>).find((l) => l['agent_id'] === id)

/** The start answered, live: its sign names the store it journals into. */
function startAnswered(w: Fx8World): void {
  const out = w.fxRestart?.out ?? []
  const signs = out.map((o) => hookJson(o)?.['systemMessage']).filter((m): m is string => typeof m === 'string')
  expect(signs.some((m) => m.includes('this session journals into store')), `the restart's start answered: ${JSON.stringify(out).slice(0, 400)}`).toBe(true)
}

/** The words of a re-orientation, any of its lines (checkpoints.ts
 *  selfLines, shared.ts buildRehydrationPayload, the /clear packet). */
const REORIENTING = [
  /re-orients on/, /starts fresh/, /starts from the brief/, /chapter summary/i, /bookmark/i,
  /Snapshot #/, /No prior snapshot/, /Recent user messages/, /Continuation from prior context/, /Recent developer turns/i,
]

export const workflowContinuityFx13ClearDefiner = (reg: Registry<Fx13ClearWorld>): void => {
  reg.define(/^a session "S1" with the subagent "a1" started in the background by the Agent tool, no workflow in the session, and "a1" inside a tool call that has not returned$/, async (w: Fx13ClearWorld) => {
    await openCaptureWorld(w)
    const events = recordedSession(ALONE.version, ALONE.file)
    // The recording as the client sent it.
    expect(events.some((e) => e['tool_name'] === 'Workflow' || e['agent_type'] === 'workflow-subagent'), 'no workflow in the session').toBe(false)
    expect(events[L.start]).toMatchObject({ hook_event_name: 'SubagentStart', agent_type: 'general-purpose' })
    const a1 = String(events[L.start]!['agent_id'])
    expect(events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => e['agent_id']), 'one subagent started').toEqual([a1])
    expect(events[3]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Agent' })
    expect((events[5]!['tool_response'] as Record<string, unknown>)['isAsync'], 'started in the background').toBe(true)
    expect(events[L.call]).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Bash', agent_id: a1 })
    const S1 = String(events[0]!['session_id'])
    w.f13 = { events, S1, S2: String(events[L.clear]!['session_id']), a1, t0: yesterdayLocal(10) }
    fire(w, events, 0, L.call, w.f13.t0)
    await drainStaging(w)
    expect(sql(w, 'SELECT session_id, stopped_at, ended FROM session_registry WHERE agent_id = ?', a1)).toEqual([{ session_id: S1, stopped_at: null, ended: null }])
  })

  reg.define(/^the developer types \/clear, and "a1" goes on under the new session's id, returns from its call, hands back its report and stops there$/, async (w: Fx13ClearWorld) => {
    const f = w.f13!
    const ev = f.events
    expect(ev[L.end]).toMatchObject({ hook_event_name: 'SessionEnd', reason: 'clear', session_id: f.S1 })
    expect(ev[L.clear]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    expect(f.S2).not.toBe(f.S1)
    fire(w, ev, L.end, L.clear, f.t0 + L.end)
    await drainStaging(w)
    // An agent of the new session reads the lanes after the /clear, before a1's next event.
    f.before = await laneList(w)
    // a1's later events and both its stops, every one under the new id.
    const later = ev.slice(L.returned, L.stop2 + 1).filter((e) => e['agent_id'] === f.a1)
    expect(later.map((e) => e['hook_event_name'])).toEqual(['PostToolUse', 'PostToolBatch', 'SubagentStop', 'PreToolUse', 'PostToolUse', 'PostToolBatch', 'SubagentStop'])
    for (const e of later) expect(e['session_id']).toBe(f.S2)
    fire(w, ev, L.returned, L.stop2, f.t0 + L.returned)
    await drainStaging(w)
    f.after = await laneList(w)
  })

  reg.define(/^an agent in the new session that listed the lanes with no summary after the \/clear and before "a1" stopped saw "a1" "not yet ended"$/, (w: Fx13ClearWorld) => {
    const lane = laneOf(w.f13!.before!, w.f13!.a1)
    expect(lane, `a1 among the lanes: ${JSON.stringify(w.f13!.before).slice(0, 500)}`).toBeDefined()
    expect(lane!['outcome']).toBe('not yet ended')
    expect(lane!['ended_at']).toBeNull()
  })

  reg.define(/^a reader of the store by plain SQL finds "a1" with exactly one registration, made in the session "S1" and holding its calls and its stop from the new session$/, (w: Fx13ClearWorld) => {
    const f = w.f13!
    expect(sql(w, 'SELECT session_id FROM session_registry WHERE agent_id = ?', f.a1)).toEqual([{ session_id: f.S1 }])
    // Its rows from after the /clear: its Bash call's return, its first stop's text, its hand-back call, its summary (D1360: the hand-back's, at the stop after it): in its lane, under S2.
    const rows = sql<{ session_key: string; kind: string | null; created_at: number }>(w,
      "SELECT session_key, json_extract(metadata_json, '$.kind') AS kind, created_at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY rowid", f.a1)
    const after = rows.filter((r) => r.created_at >= f.t0 + L.clear)
    expect(after.length, `a1's rows: ${JSON.stringify(rows)}`).toBeGreaterThanOrEqual(3)
    for (const r of after) expect(r.session_key).toBe(f.S2)
    expect(after.filter((r) => r.kind === 'subagent-summary'), 'its stop wrote its summary in its lane').toHaveLength(1)
  })

  reg.define(/^an agent in the new session that lists the lanes with no summary after "a1" stopped no longer finds it there, and a reader of the store by plain SQL finds it stopped by its own stop event, never settled at the \/clear$/, (w: Fx13ClearWorld) => {
    const f = w.f13!
    expect(laneOf(f.after!, f.a1), `the lane list after its stop: ${JSON.stringify(f.after).slice(0, 500)}`).toBeUndefined()
    const [reg$] = sql<{ stopped_at: number | null; ended: string | null; noticed_by: string | null }>(w, 'SELECT stopped_at, ended, noticed_by FROM session_registry WHERE agent_id = ?', f.a1)
    expect(reg$).toMatchObject({ ended: null, noticed_by: null })
    // D1360: the stop after its hand-back (line 21) is the one that ends it;
    // its first stop (line 15) came before it handed back its report.
    expect(Math.floor(reg$!.stopped_at!)).toBe(f.t0 + L.stop2)
  })

  reg.define(/^the context the session-start hook emits after the restart carries no re-orientation packet$/, (w: Fx8World) => {
    startAnswered(w)
    const ctx = w.fxRestart!.context
    for (const re of REORIENTING) expect(ctx, `the restart's context: ${ctx.slice(0, 400)}`).not.toMatch(re)
    // The thread it would re-orient on is in the store: the last turn before the restart.
    const last = w.fxRestart!.lastPrompt.slice(0, 40)
    expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%${last}%`).length, 'the last turn is in the journal').toBeGreaterThan(0)
    expect(ctx).not.toContain(last)
  })

  reg.define(/^the context the session-start hook emits after the restart carries 0 chapter summaries, 0 bookmarks and 0 recent developer turns$/, (w: Fx8World) => {
    startAnswered(w)
    const ctx = w.fxRestart!.context
    // The chapter and the bookmark the store holds, by their text and their ids.
    const marks = sql<{ id: string; content: string }>(w, "SELECT node_id AS id, content FROM nodes WHERE content LIKE 'chapter fx8:%' OR content LIKE 'bookmark fx8:%'")
    expect(marks).toHaveLength(2)
    for (const m of marks) {
      expect(ctx).not.toContain(m.content.slice(0, 40))
      expect(ctx).not.toContain(m.id)
    }
    // The developer's turns the journal holds, none of them in the context.
    const turns = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE source_label = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user'")
    expect(turns.length, 'developer turns are in the journal').toBeGreaterThan(0)
    for (const t of turns) expect(ctx).not.toContain(String(t.content).slice(0, 40))
    for (const re of [/chapter summary/i, /bookmark/i, /re-orients on/, /Recent user messages/]) expect(ctx).not.toMatch(re)
  })
}
