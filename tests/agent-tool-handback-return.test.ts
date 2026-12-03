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
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { fire } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { endingOf, OUTCOME_WITH_SUMMARY, recordReply } from '../src/subagent-endings.js'
import { registerSubagent } from '../src/persistence/session-registry.js'
import { openSentback, endedOnceWithItsReport, laneOf, registrationsOf, addedAt, sql, SAID, HANDED, type SentbackWorld } from './journal/steps/journal-legs-u11-sentback.steps.js'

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
// Every moment below is the one fire gave its hook: fire freezes the hook
// clock at it (D1713), so each is compared exactly.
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
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', a1).map((r) => Number(r.stopped_at))).toEqual([t0 + A.stop1])
    // Its hand-back, then its second stop.
    fire(w, ev, A.stop1 + 1, A.stop2, t0 + A.stop1 + 1)
    await drainStaging(w)
    const lane = laneRows(w, a1)
    const sums = lane.filter((r) => r.kind === 'subagent-summary')
    expect(sums.map((r) => r.content), `a1's rows: ${JSON.stringify(lane)}`).toEqual([handedBack])
    expect(Number(sums[0]!.created_at)).toBe(t0 + A.stop2)
    expect(sums[0]!.session_key).toBe(S2)
    // What it said at its first stop is kept, in its lane, as its history.
    const said = lane.filter((r) => r.content === 'SubagentHandback({message: "agentdone"})')
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ kind: null, session_key: S2 })
    expect(Number(said[0]!.created_at)).toBe(t0 + A.stop1)
    // The hand-back call's own row precedes the summary, the last the lane holds.
    expect(lane[lane.length - 1]!.kind).toBe('subagent-summary')
    // Ended once: its one registration, stopped by its own stop event at the
    // stop after its hand-back; nothing settled it; no reply left held.
    const regs = rows<{ stopped_at: number; ended: null; noticed_by: null; reply: null }>(w, 'SELECT stopped_at, ended, noticed_by, reply FROM session_registry WHERE agent_id = ?', a1)
    expect(regs.map((r) => ({ ...r, stopped_at: Number(r.stopped_at) }))).toEqual([{ stopped_at: t0 + A.stop2, ended: null, noticed_by: null, reply: null }])
    const read = outcomeOf(w, S2, a1)
    expect(read).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY, settledBy: 'its stop event' })
    expect(Number(read!.settledAt)).toBe(t0 + A.stop2)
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
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', a1).map((r) => Number(r.stopped_at))).toEqual([t0 + A.stop2])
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
    expect(regs.map((r) => ({ ...r, stopped_at: Number(r.stopped_at) }))).toEqual([{ stopped_at: t0 + B.stop2, ended: null, noticed_by: null, reply: null }])
    const read = outcomeOf(w, S2, a)
    expect(read).toMatchObject({ outcome: OUTCOME_WITH_SUMMARY, settledBy: 'its stop event' })
    expect(Number(read!.settledAt)).toBe(t0 + B.stop2)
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
      expect(Number(reg!.stopped_at), id).toBe(t0 + stopsOf[0]!.i)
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
    expect({ ...reg, stopped_at: Number(reg!.stopped_at) }).toEqual({ stopped_at: t0 + stops[0]!.i, ended: null, noticed_by: null, workflow_run: null })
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
    expect(rows<{ stopped_at: number }>(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', id).map((r) => Number(r.stopped_at))).toEqual([t0 + stop])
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

/**
 * D1765 (D1583's deferral ended): a briefed leg the client sends back to
 * hand back its report (Claude Code 2.1.335, sentback-leg-plain and
 * sentback-leg-across-clear; the fixtures README, last section). Its first
 * stop retires it with its closing words; the hand-back after that stop is
 * held (recordReply's leg clause); its second stop makes the first stop's
 * row its history and stages the hand-back as its summary, its end staying
 * the first stop's (W9). The brief is made through this build's server at
 * its recorded place (the steps file's openSentback, D802's bridge).
 */
describe('a briefed leg the client sends back to hand back its report (D1765)', () => {
  const sbWorld = (): SentbackWorld => world() as never as SentbackWorld

  it('sentback-leg-plain: the hand-back is held on the retired leg, then its one summary at the second stop; its end stays its first stop\'s', async () => {
    const w = sbWorld()
    const l = await openSentback(w, 'plain')
    await l.upTo(l.stop1)
    const [first] = registrationsOf(w, l.reviewer)
    expect([first!.ended, first!.kind, first!.reply]).toEqual(['retired', 'subagent', null])
    const firstStop = Number(first!.stopped_at)
    expect(laneOf(w, l.reviewer).filter((r) => r.kind === 'subagent-summary').map((r) => r.content)).toEqual([SAID])
    await l.upTo(l.handback)
    // Held on the leg its own stop retired (recordReply's leg clause).
    const [held] = registrationsOf(w, l.reviewer)
    expect(JSON.parse(held!.reply!)).toMatchObject({ tool: 'SubagentHandback', text: HANDED })
    expect([held!.ended, Number(held!.stopped_at)]).toEqual(['retired', firstStop])
    await l.upTo(l.stop2)
    const sum = endedOnceWithItsReport(w, firstStop)
    expect(sum.session_key).toBe(l.first)
    // The rest of the recording, to its exit, changes none of it.
    await l.upTo(l.events.length - 1)
    endedOnceWithItsReport(w, firstStop)
  })

  it('sentback-leg-across-clear: the hand-back and the second stop under the new session find the stopped registration along the /clear chain', async () => {
    const w = sbWorld()
    const l = await openSentback(w, 'across-clear')
    expect(l.last).not.toBe(l.first)
    await l.upTo(l.stop1)
    const firstStop = Number(registrationsOf(w, l.reviewer)[0]!.stopped_at)
    await l.upTo(l.handback)
    const regs = registrationsOf(w, l.reviewer)
    expect(regs.map((r) => r.session_id)).toEqual([l.first])
    expect(JSON.parse(regs[0]!.reply!)).toMatchObject({ text: HANDED })
    await l.upTo(l.report)
    // The line beside its report, under the new session, names no row.
    const line = addedAt(l.fired, l.report)
    expect(line).toContain('handed back this report after its first stop and has not stopped again: its summary row, these words, is not written yet')
    for (const r of sql<{ node_id: string }>(w, 'SELECT node_id FROM nodes')) expect(line).not.toContain(r.node_id)
    await l.upTo(l.stop2)
    const sum = endedOnceWithItsReport(w, firstStop)
    expect(sum.session_key).toBe(l.last)
  })

  it('sentback-leg-plain, DERIVED (both texts "done", recordedSessionWithText): the first stop\'s row stays its one summary and nothing is staged', async () => {
    const w = sbWorld()
    const l = await openSentback(w, 'plain-equal-text')
    await l.upTo(l.stop1)
    const firstStop = Number(registrationsOf(w, l.reviewer)[0]!.stopped_at)
    const before = laneOf(w, l.reviewer).find((r) => r.kind === 'subagent-summary')!
    await l.upTo(l.stop2)
    const lane = laneOf(w, l.reviewer)
    expect(lane.filter((r) => r.content === 'done').map((r) => [r.node_id, r.kind]), JSON.stringify(lane)).toEqual([[before.node_id, 'subagent-summary']])
    expect(registrationsOf(w, l.reviewer).map((r) => [r.ended, Number(r.stopped_at), r.reply])).toEqual([['retired', firstStop, null]])
  })

  // The review's N1. No recording holds this path: a further hand-back
  // after the leg's second stop with no resume between (a resume clears
  // `ended`, so a resumed leg leaves recordReply's leg clause). The plain
  // recording is replayed to its exit, then a third hand-back is held by
  // the product's recordReply (the review's probe) and the recorded second
  // stop's payload is fired once more, unchanged, through the install wires.
  it('a further hand-back after the second stop (no recording; recordReply, then the recorded second stop fired again): it is the one summary, the second stop\'s row made history, the end still the first stop\'s', async () => {
    const w = sbWorld()
    const l = await openSentback(w, 'plain')
    await l.upTo(l.stop1)
    const firstStop = Number(registrationsOf(w, l.reviewer)[0]!.stopped_at)
    await l.upTo(l.events.length - 1)
    const second = endedOnceWithItsReport(w, firstStop)
    const db = new DatabaseSync(w.dbPath!)
    try {
      const at = Math.max(Date.now() / 1000, Number(second.created_at) + 0.001)
      expect(recordReply(db as never, { sessionId: l.last, agentId: l.reviewer }, { tool: 'SubagentHandback', text: 'THIRD-REPORT', cut: null }, at)).toBe(true)
    } finally { db.close() }
    replayRecordedSession(w as never as CaptureWorld, l.events, { lines: (n) => n === l.stop2 })
    await drainStaging(w as never as CaptureWorld)
    const lane = laneOf(w, l.reviewer)
    expect(lane.filter((r) => r.kind === 'subagent-summary').map((r) => r.content), JSON.stringify(lane).slice(0, 1200)).toEqual(['THIRD-REPORT'])
    expect(lane.filter((r) => r.content === HANDED).map((r) => [r.node_id, r.kind])).toEqual([[second.node_id, null]])
    expect(lane.filter((r) => r.content === SAID).map((r) => r.kind)).toEqual([null])
    expect(registrationsOf(w, l.reviewer).map((r) => [r.ended, Number(r.stopped_at), r.reply])).toEqual([['retired', firstStop, null]])
  })

  it('sentback-leg-across-clear with no brief made (the recorded insert not made through this build\'s server): a plain subagent across a /clear ends once, at its second stop, its hand-back its one summary (D1360 along the chain)', async () => {
    const w = sbWorld()
    const ev = recordedSession('2.1.335', 'sentback-leg-across-clear.ndjson')
    const id = String(ev.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'reviewer')!['agent_id'])
    const stops = ev.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === id ? [i] : []))
    const cw = w as never as CaptureWorld
    await openCaptureWorld(cw)
    const t0 = 9_000_000
    fire(cw, ev, 0, stops[0]!, t0)
    await drainStaging(cw)
    expect(registrationsOf(w, id).map((r) => [r.kind, r.ended, Number(r.stopped_at)])).toEqual([[null, null, t0 + stops[0]!]])
    fire(cw, ev, stops[0]! + 1, ev.length - 1, t0 + stops[0]! + 1)
    await drainStaging(cw)
    const lane = laneOf(w, id)
    expect(lane.filter((r) => r.kind === 'subagent-summary').map((r) => r.content), JSON.stringify(lane).slice(0, 800)).toEqual([HANDED])
    expect(lane.filter((r) => r.content === SAID).map((r) => r.kind)).toEqual([null])
    expect(registrationsOf(w, id).map((r) => [r.session_id, Number(r.stopped_at), r.ended, r.reply])).toEqual([[String(ev[0]!['session_id']), t0 + stops[1]!, null, null]])
  })
})
