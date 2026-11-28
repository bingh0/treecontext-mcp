/**
 * D1360: how an Agent-tool subagent returns on Claude Code 2.1.332. A
 * subagent that stops without handing back its report is sent back by the
 * client to do so: its first stop's message is its closing text (in
 * agent-alone-across-clear the literal text `SubagentHandback({message:
 * "agentdone"})`), then the hand-back call's own events, then a second stop
 * with no message (`stop_hook_active` true). The hand-back is its summary
 * (the call's message, from the call's own event), its first stop's text a
 * row of its history, and it ends once, at the stop after its hand-back.
 *
 * Every case replays a recording through the commands install wires, none
 * written by hand:
 *  - agent-alone-across-clear (2.1.332): the two stops around the hand-back;
 *  - agent-foreground-interrupted-clear-2 (2.1.332, D1362): the same two
 *    stops, the first stop's message the same words as the hand-back
 *    ("agentdone"): the first stop's row stays the one summary;
 *  - r-legs-gp (2.1.332): Agent-tool subagents that hand back BEFORE their
 *    one stop, and a workflow's subagent: each lane as before, one summary,
 *    the hand-back's, ended at its one stop;
 *  - agent-tool-background-return (2.1.327): an Agent-tool subagent that
 *    really ends with a plain final message ("gamma"), no hand-back after
 *    it: that message stays its summary.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession } from './journal/standins.js'
import { fire } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { endingOf, OUTCOME_WITH_SUMMARY, recordReply } from '../src/subagent-endings.js'
import { registerSubagent } from '../src/persistence/session-registry.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const rows = <T = Record<string, unknown>>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
type Row = { content: string; kind: string | null; created_at: number; session_key: string }
const laneRows = (w: CaptureWorld, agent: string): Row[] => rows<Row>(w,
  "SELECT content, json_extract(metadata_json, '$.kind') AS kind, created_at, session_key FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", agent)
const summaries = (w: CaptureWorld, agent: string): Row[] => laneRows(w, agent).filter((r) => r.kind === 'subagent-summary')
/** The moment a hook received a line, held to the clock fire set for that
 *  line: fire's clock runs on from it, so a hook slowed by load lands up to
 *  2 s past it (the tolerance endMomentOf allows); the lines this file
 *  compares are 2 or more apart, so the clock they are held to is never a
 *  neighbour's. Returns the clock when the moment is within it, else the
 *  moment itself (so the comparison shows it). */
const held = (v: unknown, clock: number): number => {
  const d = Number(v) - clock
  return d >= 0 && d < 2 ? clock : Number(v)
}
const outcomeOf = (w: CaptureWorld, session: string, agent: string): ReturnType<typeof endingOf> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return endingOf(db as never, session, agent) } finally { db.close() }
}

/** agent-alone-across-clear: the lines this file fires. */
const A = { start: 4, stop1: 15, handbackPre: 16, handbackPost: 17, stop2: 21 } as const

describe('an Agent-tool subagent the client sends back to hand back its report (D1360)', () => {
  it('has the hand-back as its one summary, its first stop\'s text as a row of its history, and ends once, at the stop after its hand-back', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
    const a1 = String(ev[A.start]!['agent_id'])
    // The recording as the client sent it.
    expect(ev[A.stop1]).toMatchObject({ hook_event_name: 'SubagentStop', agent_id: a1, stop_hook_active: false, last_assistant_message: 'SubagentHandback({message: "agentdone"})' })
    expect(ev[A.handbackPost]).toMatchObject({ hook_event_name: 'PostToolUse', agent_id: a1, tool_name: 'SubagentHandback' })
    const handedBack = String((ev[A.handbackPost]!['tool_input'] as Record<string, unknown>)['message'])
    expect(handedBack).toMatch(/^agentdone\. Ran `sh pause\.sh 45`/)
    expect(ev[A.stop2]).toMatchObject({ hook_event_name: 'SubagentStop', agent_id: a1, stop_hook_active: true })
    expect(ev[A.stop2]!['last_assistant_message']).toBeUndefined()
    const S2 = String(ev[A.stop1]!['session_id'])
    const t0 = 1_000_000
    // Up to and with its first stop: ended there with its closing text, as
    // a subagent with no hand-back after its stop is (the control).
    fire(w, ev, 0, A.stop1, t0)
    await drainStaging(w)
    expect(summaries(w, a1).map((r) => r.content)).toEqual(['SubagentHandback({message: "agentdone"})'])
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', a1).map((r) => held(r.stopped_at, t0 + A.stop1))).toEqual([t0 + A.stop1])
    // Its hand-back, then its second stop.
    fire(w, ev, A.stop1 + 1, A.stop2, t0 + A.stop1 + 1)
    await drainStaging(w)
    const lane = laneRows(w, a1)
    const sums = lane.filter((r) => r.kind === 'subagent-summary')
    expect(sums.map((r) => r.content), `a1's rows: ${JSON.stringify(lane)}`).toEqual([handedBack])
    expect(held(sums[0]!.created_at, t0 + A.stop2)).toBe(t0 + A.stop2)
    expect(sums[0]!.session_key).toBe(S2)
    // What it said at its first stop is kept, in its lane, as its history.
    const said = lane.filter((r) => r.content === 'SubagentHandback({message: "agentdone"})')
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ kind: null, session_key: S2 })
    expect(held(said[0]!.created_at, t0 + A.stop1)).toBe(t0 + A.stop1)
    // The hand-back call's own row precedes the summary, the last the lane holds.
    expect(lane[lane.length - 1]!.kind).toBe('subagent-summary')
    // Ended once: its one registration, stopped by its own stop event at the
    // stop after its hand-back; nothing settled it; no reply left held.
    const regs = rows<{ stopped_at: number; ended: null; noticed_by: null; reply: null }>(w, 'SELECT stopped_at, ended, noticed_by, reply FROM session_registry WHERE agent_id = ?', a1)
    expect(regs.map((r) => ({ ...r, stopped_at: held(r.stopped_at, t0 + A.stop2) }))).toEqual([{ stopped_at: t0 + A.stop2, ended: null, noticed_by: null, reply: null }])
    const read = outcomeOf(w, S2, a1)
    expect(read).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY, settledBy: 'its stop event' })
    expect(held(read!.settledAt, t0 + A.stop2)).toBe(t0 + A.stop2)
  })

  it('replayed with its first stop\'s row still staged at its second stop, still leaves one summary, the hand-back\'s', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
    const a1 = String(ev[A.start]!['agent_id'])
    const t0 = 2_000_000
    // The first stop's row still staged (no drain) when the second stop comes.
    fire(w, ev, 0, A.stop2, t0)
    await drainStaging(w)
    const handedBack = String((ev[A.handbackPost]!['tool_input'] as Record<string, unknown>)['message'])
    expect(summaries(w, a1).map((r) => r.content)).toEqual([handedBack])
    expect(laneRows(w, a1).filter((r) => r.content.startsWith('SubagentHandback(')).map((r) => r.kind)).toEqual([null])
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', a1).map((r) => held(r.stopped_at, t0 + A.stop2))).toEqual([t0 + A.stop2])
  })
})

/** agent-foreground-interrupted-clear-2: the lines this file fires. */
const B = { start: 4, stop1: 13, handbackPre: 14, handbackPost: 15, message: 16, stop2: 19 } as const

describe('an Agent-tool subagent sent back to hand back the words it closed with (D1362)', () => {
  const recorded = (): { ev: Array<Record<string, unknown>>; a: string; said: string } => {
    const ev = recordedSession('2.1.332', 'agent-foreground-interrupted-clear-2.ndjson')
    const a = String(ev[B.start]!['agent_id'])
    // The recording as the client sent it: the first stop's message and the
    // hand-back's are the same words.
    expect(ev[B.stop1]).toMatchObject({ hook_event_name: 'SubagentStop', agent_id: a, stop_hook_active: false, last_assistant_message: 'agentdone' })
    expect(ev[B.handbackPost]).toMatchObject({ hook_event_name: 'PostToolUse', agent_id: a, tool_name: 'SubagentHandback', tool_input: { message: 'agentdone' } })
    expect(ev[B.stop2]).toMatchObject({ hook_event_name: 'SubagentStop', agent_id: a, stop_hook_active: true })
    expect(ev[B.stop2]!['last_assistant_message']).toBeUndefined()
    return { ev, a, said: 'agentdone' }
  }
  const endedOnceWithOne = (w: CaptureWorld, ev: Array<Record<string, unknown>>, a: string, said: string, t0: number): void => {
    const lane = laneRows(w, a)
    const sums = lane.filter((r) => r.kind === 'subagent-summary')
    // One summary, the hand-back's words; no second row of the same words
    // as its history (nothing double-counted).
    expect(sums.map((r) => r.content), `the lane's rows: ${JSON.stringify(lane)}`).toEqual([said])
    expect(lane.filter((r) => r.content === said)).toHaveLength(1)
    const S2 = String(ev[B.stop1]!['session_id'])
    expect(sums[0]!.session_key).toBe(S2)
    const regs = rows<{ stopped_at: number; ended: null; noticed_by: null; reply: null }>(w, 'SELECT stopped_at, ended, noticed_by, reply FROM session_registry WHERE agent_id = ?', a)
    expect(regs.map((r) => ({ ...r, stopped_at: held(r.stopped_at, t0 + B.stop2) }))).toEqual([{ stopped_at: t0 + B.stop2, ended: null, noticed_by: null, reply: null }])
    const read = outcomeOf(w, S2, a)
    expect(read).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY, settledBy: 'its stop event' })
    expect(held(read!.settledAt, t0 + B.stop2)).toBe(t0 + B.stop2)
  }

  it('drained between its stops: the first stop\'s row stays its one summary, and it ends once, at the stop after its hand-back', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { ev, a, said } = recorded()
    const t0 = 6_000_000
    fire(w, ev, 0, B.stop1, t0)
    await drainStaging(w)
    expect(summaries(w, a).map((r) => r.content)).toEqual([said])
    fire(w, ev, B.stop1 + 1, B.stop2, t0 + B.stop1 + 1)
    await drainStaging(w)
    endedOnceWithOne(w, ev, a, said, t0)
  })

  it('still staged at its second stop: the same one summary', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { ev, a, said } = recorded()
    const t0 = 7_000_000
    fire(w, ev, 0, B.stop2, t0)
    await drainStaging(w)
    endedOnceWithOne(w, ev, a, said, t0)
  })

  it('the whole recording, to its /exit: the same one summary', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { ev, a, said } = recorded()
    const t0 = 8_000_000
    fire(w, ev, 0, ev.length - 1, t0)
    await drainStaging(w)
    endedOnceWithOne(w, ev, a, said, t0)
  })
})

describe('the subagents whose stops come after their hand-back, or that really end with a final message, are as before (D1360)', () => {
  it('r-legs-gp: each Agent-tool subagent and the workflow\'s subagent keeps its hand-back as its one summary, ended at its one stop', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.332', 'r-legs-gp.ndjson')
    const t0 = 3_000_000
    fire(w, ev, 0, ev.length - 1, t0)
    await drainStaging(w)
    const starts = ev.map((e, i) => ({ e, i })).filter(({ e }) => e['hook_event_name'] === 'SubagentStart')
    expect(starts.map(({ e }) => e['agent_type'])).toEqual(['general-purpose', 'reviewer', 'builder', 'general-purpose'])
    // The builder too: started in the turn that also launched the workflow
    // and named by the Agent tool's result, it is the Agent tool's (D1351),
    // never settled at the workflow's result (the case below reads it whole).
    for (const { e } of starts) {
      const id = String(e['agent_id'])
      const handback = ev.find((x) => x['hook_event_name'] === 'PostToolUse' && x['tool_name'] === 'SubagentHandback' && x['agent_id'] === id)!
      const stopsOf = ev.map((x, i) => ({ x, i })).filter(({ x }) => x['hook_event_name'] === 'SubagentStop' && x['agent_id'] === id)
      // One stop each, after the hand-back, with no message: the recording.
      expect(stopsOf).toHaveLength(1)
      expect(ev.indexOf(handback)).toBeLessThan(stopsOf[0]!.i)
      expect(summaries(w, id).map((r) => r.content), id).toEqual([String((handback['tool_input'] as Record<string, unknown>)['message'])])
      const [reg] = rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', id)
      expect(held(reg!.stopped_at, t0 + stopsOf[0]!.i), id).toBe(t0 + stopsOf[0]!.i)
    }
  })

  it('r-legs-gp: the builder, an Agent-tool subagent started in the turn that launched a workflow and named by the Agent tool\'s result, keeps its hand-back as its summary (D671, D1351)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.332', 'r-legs-gp.ndjson')
    const start = ev.findIndex((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'builder')
    const id = String(ev[start]!['agent_id'])
    // The recording: the Agent tool's result names it, then the turn
    // launches a workflow; its hand-back, its report and its one stop come
    // after the workflow's result.
    const named = ev.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent' && (e['tool_response'] as Record<string, unknown> | undefined)?.['agentId'] === id)
    const launch = ev.findIndex((e, i) => i > start && e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const handback = ev.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === id)
    const stops = ev.map((e, i) => ({ e, i })).filter(({ e }) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id)
    expect(named).toBeGreaterThan(start)
    expect(launch).toBeGreaterThan(named)
    expect(stops).toHaveLength(1)
    expect(handback).toBeLessThan(stops[0]!.i)
    const t0 = 5_000_000
    fire(w, ev, 0, ev.length - 1, t0)
    await drainStaging(w)
    expect(summaries(w, id).map((r) => r.content), JSON.stringify(laneRows(w, id))).toEqual([String((ev[handback]!['tool_input'] as Record<string, unknown>)['message'])])
    const [reg] = rows<{ stopped_at: number; ended: string | null; noticed_by: string | null; workflow_run: string | null }>(w, 'SELECT stopped_at, ended, noticed_by, workflow_run FROM session_registry WHERE agent_id = ?', id)
    expect({ ...reg, stopped_at: held(reg!.stopped_at, t0 + stops[0]!.i) }).toEqual({ stopped_at: t0 + stops[0]!.i, ended: null, noticed_by: null, workflow_run: null })
  })

  it('agent-tool-background-return (2.1.327): a final message with no hand-back after it stays the summary', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
    const stop = ev.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(ev[stop]).toMatchObject({ last_assistant_message: 'gamma' })
    expect(ev.some((e) => e['tool_name'] === 'SubagentHandback')).toBe(false)
    const id = String(ev[stop]!['agent_id'])
    const t0 = 4_000_000
    fire(w, ev, 0, ev.length - 1, t0)
    await drainStaging(w)
    expect(summaries(w, id).map((r) => r.content)).toEqual(['gamma'])
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', id).map((r) => held(r.stopped_at, t0 + stop))).toEqual([t0 + stop])
  })
})

describe('property 3: a hand-back\'s hold reads no more than any reply\'s (R-3 of review6-return)', () => {
  it('recordReply reads the registry\'s columns no more often for a hand-back than for a structured reply', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = new DatabaseSync(w.dbPath!)
    try {
      const where = { worktree: null, branch: 'main', cwd: '/p', toplevel: '/p', commonDir: '/p/.git' }
      registerSubagent(db as never, 's1', 'h1', 'general-purpose', where, 10)
      registerSubagent(db as never, 's1', 's2', 'general-purpose', where, 10)
      const seen = (tool: string, agent: string): string[] => {
        const out: string[] = []
        const counted = new Proxy(db, {
          get: (t, k) => {
            if (k === 'prepare') return (sql: string) => { out.push(sql); return t.prepare(sql) }
            const v = Reflect.get(t, k) as unknown
            return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v
          },
        })
        expect(recordReply(counted as never, { sessionId: 's1', agentId: agent }, { tool, text: '{}', cut: null }, 20)).toBe(true)
        return out
      }
      const pragma = (l: string[]): number => l.filter((q) => /PRAGMA table_info\(session_registry\)/.test(q)).length
      const h = seen('SubagentHandback', 'h1')
      const s = seen('StructuredOutput', 's2')
      expect(pragma(h), h.join('\n')).toBe(pragma(s))
      expect(h.length, h.join('\n')).toBe(s.length)
    } finally { db.close() }
  })
})
