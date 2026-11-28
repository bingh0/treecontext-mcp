/**
 * journal-workflow-reading, unit fx15-rest (debt round 7).
 *
 * Bound here:
 *  - the list of lanes with no summary (reading:338, D556), reworded under
 *    D693 (the read list, A1 item 2) to what five recordings hold in ONE
 *    store, each replayed whole through the installed hooks on a clock of
 *    its own time of day (yesterday, so that a time narrows):
 *      "r1"  workflow-subagent-endings (2.1.327), at 14:00: "turn-limited"
 *            (type "limited") and "bad-model", both ended with no stop;
 *      "r2"  workflow-turn-limits-3-and-6 (2.1.328), at 14:05: the types
 *            "limited3" and "limited6", ended with no stop;
 *      "r3"  workflow-structured-reply-fails-validation (2.1.327), at
 *            14:10: "val-fail", stopped leaving no summary;
 *      "r7"  workflow-stall-restarts (2.1.327), at 14:30: eight lanes ended
 *            with no stop, two of them the stalled attempts of one piece,
 *            both labeled "try-1-395";
 *      "r5"  session-killed-with-workflow-running (2.1.328), at 15:10: three
 *            lanes not yet ended.
 *    The recordings' own sessions are separate sessions of one project: the
 *    list reaches the whole store (D748), so one query lists them all.
 *
 * The narrowing is the query tool's own (`list_lanes_with_no_summary`), the
 * reply the tool's. Every number a Then holds is read from the recordings'
 * lanes as the store lists them with no narrowing, never from the product's
 * composer.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { clockAt, yesterdayLocal } from './journal-workflow-continuity-ends.steps.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'

interface Listed { agent_id: string; type: string; label?: { text: string }; run: string | null; started_at: string; ended_at: string | null; rows: number; outcome: string }
interface Fx15World extends WorkflowReadingWorld {
  f15?: {
    /** The scenario's name of each run, the client's id of it. */
    runs: Record<string, string>
    /** The session the last recording was in, whose agent asks. */
    asker: string
    all: Listed[]
    reply?: { count: number; lanes: Listed[] }
    /** The narrowing the last request made. */
    asked?: { after?: number; before?: number; agent_type?: string; run?: string; outcome?: string; label?: string }
  }
}

const RECORDINGS: Array<{ name: string; version: string; file: string; hour: number; minute: number }> = [
  { name: 'r1', version: '2.1.327', file: 'workflow-subagent-endings.ndjson', hour: 14, minute: 0 },
  { name: 'r2', version: '2.1.328', file: 'workflow-turn-limits-3-and-6.ndjson', hour: 14, minute: 5 },
  { name: 'r3', version: '2.1.327', file: 'workflow-structured-reply-fails-validation.ndjson', hour: 14, minute: 10 },
  { name: 'r7', version: '2.1.327', file: 'workflow-stall-restarts.ndjson', hour: 14, minute: 30 },
  { name: 'r5', version: '2.1.328', file: 'session-killed-with-workflow-running.ndjson', hour: 15, minute: 10 },
]

/** The local time of day of an ISO moment (HH:MM). */
const hhmm = (iso: string | null): string => {
  expect(iso, 'a moment').not.toBeNull()
  const d = new Date(iso!)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const timeOf = (hhmmText: string): number => {
  const [h, m] = hhmmText.split(':').map(Number)
  return yesterdayLocal(h!, m!)
}

export const workflowReadingFx15RestDefiner = (reg: Registry<Fx15World>): void => {
  const state = (w: Fx15World): NonNullable<Fx15World['f15']> => {
    expect(w.f15, 'the store of the recordings is not made yet').toBeDefined()
    return w.f15!
  }

  const list = async (w: Fx15World, filter: Record<string, unknown>): Promise<{ count: number; lanes: Listed[] }> => {
    const client = await mcpOver(w, { ccSessionId: state(w).asker })
    const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: filter } }))
    return reply['list_lanes_with_no_summary'] as { count: number; lanes: Listed[] }
  }

  const laneBy = (w: Fx15World, pick: (l: Listed) => boolean, what: string): Listed => {
    const found = state(w).all.filter(pick)
    expect(found, `exactly one lane is ${what}`).toHaveLength(1)
    return found[0]!
  }

  reg.define(/^a store holding (16) subagent lanes that have no summary$/, async (w: Fx15World, n: unknown) => {
    await openCaptureWorld(w)
    const runs: Record<string, string> = {}
    let asker = ''
    for (const r of RECORDINGS) {
      const events = recordedSession(r.version, r.file)
      try { clientRunFilesBeside(w, r.version, r.file) } catch { /* the recording has no run file */ }
      const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
      expect(launch.length, `${r.file} launches one workflow`).toBe(1)
      runs[r.name] = launch[0]!.run
      // Each line reaches its hook a second after the one before (D653's
      // clock): a stop after its start, a settlement after its stop.
      const from = yesterdayLocal(r.hour, r.minute)
      for (let i = 0; i < events.length; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: clockAt(from + i) })
      await drainStaging(w)
      asker = String(events[0]!['session_id'])
    }
    w.f15 = { runs, asker, all: [] }
    const all = await list(w, {})
    expect(all.count, `the lanes the store lists with no summary: ${all.lanes.map((l) => [l.type, l.label?.text, l.run, l.started_at, l.outcome].join(' ')).join('\n')}`).toBe(Number(n))
    w.f15.all = all.lanes
  })

  reg.define(/^among them "(val-fail)" of the type "([^"]+)" in the run "(r3)", started at (14:10) and ended at (14:10) holding (1) row, stopped leaving no summary$/, (w: Fx15World, label: unknown, type: unknown, run: unknown, start: unknown, end: unknown, rows: unknown) => {
    const f = state(w)
    const lane = laneBy(w, (l) => l.label?.text === `"${String(label)}"`, `labeled "${String(label)}"`)
    expect(lane.type).toBe(String(type))
    expect(lane.run).toBe(f.runs[String(run)])
    expect(hhmm(lane.started_at)).toBe(String(start))
    expect(hhmm(lane.ended_at)).toBe(String(end))
    expect(lane.rows).toBe(Number(rows))
    expect(lane.outcome).toBe('stopped leaving no summary')
  })

  reg.define(/^a lane of the type "(workflow-subagent)" started at (14:00) and a lane of the type "(limited3)" started at (14:05), both with no summary$/, (w: Fx15World, t1: unknown, at1: unknown, t2: unknown, at2: unknown) => {
    laneBy(w, (l) => l.type === String(t1) && hhmm(l.started_at) === String(at1), `of the type "${String(t1)}" started at ${String(at1)}`)
    laneBy(w, (l) => l.type === String(t2) && hhmm(l.started_at) === String(at2), `of the type "${String(t2)}" started at ${String(at2)}`)
  })

  reg.define(/^(3) of them in the run "(r5)" not yet ended and (8) in "(r7)" ended without a stop event$/, (w: Fx15World, n1: unknown, run1: unknown, n2: unknown, run2: unknown) => {
    const f = state(w)
    expect(f.all.filter((l) => l.run === f.runs[String(run1)] && l.outcome === 'not yet ended')).toHaveLength(Number(n1))
    expect(f.all.filter((l) => l.run === f.runs[String(run2)] && l.outcome === 'ended without a stop event')).toHaveLength(Number(n2))
  })

  reg.define(/^(2) of them labeled "([^"]+)"$/, (w: Fx15World, n: unknown, label: unknown) => {
    // The stalled attempts of one piece of the stall-restarts recording.
    expect(state(w).all.filter((l) => l.label?.text === `"${String(label)}"`)).toHaveLength(Number(n))
  })

  reg.define(/^the main agent asks for the list of lanes that have no summary, narrowed to (.+)$/, async (w: Fx15World, narrowing: unknown) => {
    const f = state(w)
    const words = String(narrowing)
    const asked: NonNullable<typeof f.asked> = {}
    const time = /(\d\d:\d\d) to (\d\d:\d\d)/.exec(words)
    if (time) { asked.after = timeOf(time[1]!); asked.before = timeOf(time[2]!) }
    const type = /the agent type "([^"]+)"/.exec(words)
    if (type) asked.agent_type = type[1]!
    const run = /the run "(r\d)"/.exec(words)
    if (run) asked.run = f.runs[run[1]!]!
    const outcome = /the outcome "([^"]+)"/.exec(words)
    if (outcome) asked.outcome = outcome[1]!
    const label = /the label "([^"]+)"/.exec(words)
    if (label) asked.label = label[1]!
    f.asked = asked
    f.reply = await list(w, asked)
  })

  const replied = (w: Fx15World): { count: number; lanes: Listed[] } => {
    const r = state(w).reply
    expect(r, 'the list the main agent asked for').toBeDefined()
    return r!
  }

  reg.define(/^the main agent receives "(val-fail)" with its type "([^"]+)", its run "(r3)", its start (14:10) and end (14:10), (1) row and the outcome "([^"]+)"$/, (w: Fx15World, label: unknown, type: unknown, run: unknown, start: unknown, end: unknown, rows: unknown, outcome: unknown) => {
    const r = replied(w)
    const lane = r.lanes.find((l) => l.label?.text === `"${String(label)}"`)
    expect(lane, 'the lane is on the list').toBeDefined()
    expect(lane!.type).toBe(String(type))
    expect(lane!.run).toBe(state(w).runs[String(run)])
    expect(hhmm(lane!.started_at)).toBe(String(start))
    expect(hhmm(lane!.ended_at)).toBe(String(end))
    expect(lane!.rows).toBe(Number(rows))
    expect(lane!.outcome).toBe(String(outcome))
  })

  reg.define(/^the main agent receives no lane that started outside (14:05) to (14:15) or of another type$/, (w: Fx15World, from: unknown, to: unknown) => {
    const r = replied(w)
    const asked = state(w).asked!
    expect(r.lanes.length, 'the list is not empty').toBeGreaterThan(0)
    for (const l of r.lanes) {
      const at = new Date(l.started_at).getTime() / 1000
      expect(at, `${l.agent_id} started inside`).toBeGreaterThanOrEqual(timeOf(String(from)))
      expect(at, `${l.agent_id} started inside`).toBeLessThanOrEqual(timeOf(String(to)))
      expect(l.type).toBe(asked.agent_type)
    }
  })

  reg.define(/^the list the main agent receives holds "(val-fail)" and neither the "(workflow-subagent)" lane started at (14:00) nor the "(limited3)" lane started at (14:05)$/, (w: Fx15World, label: unknown, t1: unknown, at1: unknown, t2: unknown, at2: unknown) => {
    const r = replied(w)
    const ids = r.lanes.map((l) => l.agent_id)
    const keep = laneBy(w, (l) => l.label?.text === `"${String(label)}"`, `labeled "${String(label)}"`)
    const early = laneBy(w, (l) => l.type === String(t1) && hhmm(l.started_at) === String(at1), `of the type "${String(t1)}" started at ${String(at1)}`)
    const other = laneBy(w, (l) => l.type === String(t2) && hhmm(l.started_at) === String(at2), `of the type "${String(t2)}" started at ${String(at2)}`)
    expect(ids).toContain(keep.agent_id)
    expect(ids).not.toContain(early.agent_id)
    expect(ids).not.toContain(other.agent_id)
  })

  reg.define(/^the main agent receives the (8) lanes of "(r7)" that ended without a stop event and no other$/, (w: Fx15World, n: unknown, run: unknown) => {
    const f = state(w)
    const r = replied(w)
    const expected = f.all.filter((l) => l.run === f.runs[String(run)] && l.outcome === 'ended without a stop event').map((l) => l.agent_id).sort()
    expect(expected).toHaveLength(Number(n))
    expect(r.lanes.map((l) => l.agent_id).sort()).toEqual(expected)
  })

  reg.define(/^the main agent receives the (3) lanes of "(r5)" and no other$/, (w: Fx15World, n: unknown, run: unknown) => {
    const f = state(w)
    const r = replied(w)
    const expected = f.all.filter((l) => l.run === f.runs[String(run)]).map((l) => l.agent_id).sort()
    expect(expected).toHaveLength(Number(n))
    expect(r.lanes.map((l) => l.agent_id).sort()).toEqual(expected)
  })

  reg.define(/^the main agent receives the (2) lanes labeled "([^"]+)" and no other$/, (w: Fx15World, n: unknown, label: unknown) => {
    const f = state(w)
    const r = replied(w)
    const expected = f.all.filter((l) => l.label?.text === `"${String(label)}"`).map((l) => l.agent_id).sort()
    expect(expected).toHaveLength(Number(n))
    expect(r.lanes.map((l) => l.agent_id).sort()).toEqual(expected)
  })
}
