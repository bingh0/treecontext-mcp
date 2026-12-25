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
 *      "r3"  workflow-structured-reply-fails-validation (2.1.327), from
 *            14:05, a minute a line: "val-fail", started at 14:10 and
 *            ended at 14:18, stopped leaving no summary;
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
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { RECORDED_HOOK_EVENTS, recordedSession, recordedSessionWithout, replayRecordedSession, clientRunFilesBeside, briefAsAnEarlierBuildWrote } from '../standins.js'
import { openWorkflow, fire, lockWrites, unlock, drain, wiredLines, type WorkflowOutageWorld } from './journal-workflow-outage.steps.js'
import { mcpOver, parseTool } from '../world.js'
import { clockAt, yesterdayLocal } from './journal-workflow-continuity-ends.steps.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'

interface Listed { agent_id: string; type: string; label?: { text: string }; run: string | null; started_at: string; ended_at: string | null; rows: number; outcome: string }
interface Fx15World extends WorkflowReadingWorld, WorkflowOutageWorld {
  never?: { runs: Record<string, string>; stoppedRun: string; lateRun: string; open: string[] }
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

const RECORDINGS: Array<{ name: string; version: string; file: string; hour: number; minute: number; every?: number }> = [
  { name: 'r1', version: '2.1.327', file: 'workflow-subagent-endings.ndjson', hour: 14, minute: 0 },
  { name: 'r2', version: '2.1.328', file: 'workflow-turn-limits-3-and-6.ndjson', hour: 14, minute: 5 },
  { name: 'r3', version: '2.1.327', file: 'workflow-structured-reply-fails-validation.ndjson', hour: 14, minute: 5, every: 60 },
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

  /** How many rows the store itself holds for a lane, by SQL on its nodes:
   *  never the product's own count. */
  const storeRowsOf = (w: Fx15World, agentId: string): number => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return Number((db.prepare(`SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?`).get(agentId) as { n: number }).n)
    } finally { db.close() }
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
      // clock): a stop after its start, a settlement after its stop. The
      // recording of "r3" a minute after, so that its lane's start and end
      // read different minutes.
      const from = yesterdayLocal(r.hour, r.minute)
      for (let i = 0; i < events.length; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: clockAt(from + i * (r.every ?? 1)) })
      await drainStaging(w)
      asker = String(events[0]!['session_id'])
    }
    w.f15 = { runs, asker, all: [] }
    const all = await list(w, {})
    expect(all.count, `the lanes the store lists with no summary: ${all.lanes.map((l) => [l.type, l.label?.text, l.run, l.started_at, l.outcome].join(' ')).join('\n')}`).toBe(Number(n))
    w.f15.all = all.lanes
    // The count of rows of every lane is the store's own, and not every
    // lane holds 1: a count that were a constant would fail here.
    const counts = all.lanes.map((l) => storeRowsOf(w, l.agent_id))
    all.lanes.forEach((l, i) => expect(l.rows, `${l.agent_id}'s rows, the store holds ${String(counts[i])}`).toBe(counts[i]))
    expect(counts.some((c) => c !== 1), `a lane whose count is not 1 (counts ${counts.join(',')})`).toBe(true)
  })

  reg.define(/^among them "(val-fail)" of the type "([^"]+)" in the run "(r3)", started at (14:10) and ended at (14:18) holding (1) row, stopped leaving no summary$/, (w: Fx15World, label: unknown, type: unknown, run: unknown, start: unknown, end: unknown, rows: unknown) => {
    const f = state(w)
    const lane = laneBy(w, (l) => l.label?.text === `"${String(label)}"`, `labeled "${String(label)}"`)
    expect(lane.type).toBe(String(type))
    expect(lane.run).toBe(f.runs[String(run)])
    expect(hhmm(lane.started_at)).toBe(String(start))
    expect(hhmm(lane.ended_at)).toBe(String(end))
    expect(lane.rows).toBe(Number(rows))
    expect(storeRowsOf(w, lane.agent_id), 'the store\'s own rows of the lane').toBe(Number(rows))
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

  reg.define(/^the main agent receives "(val-fail)" with its type "([^"]+)", its run "(r3)", its start (14:10) and end (14:18), (1) row and the outcome "([^"]+)"$/, (w: Fx15World, label: unknown, type: unknown, run: unknown, start: unknown, end: unknown, rows: unknown, outcome: unknown) => {
    const r = replied(w)
    const lane = r.lanes.find((l) => l.label?.text === `"${String(label)}"`)
    expect(lane, 'the lane is on the list').toBeDefined()
    expect(lane!.type).toBe(String(type))
    expect(lane!.run).toBe(state(w).runs[String(run)])
    expect(hhmm(lane!.started_at)).toBe(String(start))
    expect(hhmm(lane!.ended_at)).toBe(String(end))
    expect(lane!.rows).toBe(Number(rows))
    expect(lane!.rows, 'the store\'s own rows of the lane').toBe(storeRowsOf(w, lane!.agent_id))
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

  // ── the lines that never give way (reading:196, D539) ────────────────
  //
  // Four worlds of four recordings and the fifth, the run still open, in one
  // store, each by the recording's own events through the installed hooks:
  //   r7  terminal-clear-with-subagents-running (2.1.330) up to its /clear:
  //       its run is open, two of its three subagents inside a call;
  //   r5  workflow-stopped-by-tool (2.1.327) up to the Stop that no longer
  //       lists its task: the run stopped unfinished, no result arrived;
  //   r6  workflow-1-subagent-1-call (2.1.328) with the store locked from
  //       the launch to the result, then unlocked and drained: the run's
  //       record completed late (the outage steps' own replay);
  //   the finding  workflow-3-subagents-2-calls (2.1.328) with the run id
  //       of its launch's result taken out (D1301): the finding that a
  //       launch's result carries no run id, no packet having carried it.
  // A packet carries a finding, a stopped run and a late run once, at a
  // session's start: each recording's own SessionStart is fired first, so
  // that no start comes between the last of these and the /clear's.
  const CLEARING = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }
  const STOPPED = { version: '2.1.327', file: 'workflow-stopped-by-tool.ndjson' }
  const FINDING = { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' }
  const NO_RUN_ID = { field: ['tool_response', 'runId'], of: { event: 'PostToolUse', tool: 'Workflow' } } as const

  /** The Given's chapter summary and bookmark: the chapter long (its whole
   *  length past what the packet shows, so its line carries its length in
   *  full and the way to fetch it) and its first line of the stated length,
   *  the bookmark's first line as long as the packet shows whole; each
   *  referred to by a later note, so that the packet does not fit. */
  interface NeverNotes { chapter: string; bookmark: string; chapterChars: number; chapterLine: number; bookmarkLine: number }
  const notesOf = (w: Fx15World): NeverNotes => (w as unknown as { f15notes: NeverNotes }).f15notes
  reg.define(/^the main lane's chapter summary of (\d+) characters whose first line is (\d+) characters, opening "([^"]+)", and its newest bookmark whose first line is (\d+) characters, opening "([^"]+)", each referred to by a later note$/, (w: Fx15World, whole: unknown, line1: unknown, chapter: unknown, line2: unknown, bookmark: unknown) => {
    ;(w as unknown as { f15notes: NeverNotes }).f15notes = { chapter: String(chapter), bookmark: String(bookmark), chapterChars: Number(whole), chapterLine: Number(line1), bookmarkLine: Number(line2) }
  })

  reg.define(/^a finding of the field check not yet said, the run "(r5)" stopped unfinished since the last session, the run "(r6)" whose record was completed late, and the brief "(login-form)" no longer handed out$/, async (w: Fx15World, stopped: unknown, late: unknown, key: unknown) => {
    // r6 first: its replay opens the world.
    const wo = await openWorkflow(w, 1)
    const startLine = (events: Array<Record<string, unknown>>): number => events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const stoppedEvents = recordedSession(STOPPED.version, STOPPED.file)
    const found = recordedSessionWithout(FINDING.version, FINDING.file, NO_RUN_ID)
    expect(found.taken, 'the launch\'s run id taken out').toBeGreaterThan(0)
    // Each recording's own session start, first.
    fire(w, [startLine(wo.events)])
    try { clientRunFilesBeside(w, STOPPED.version, STOPPED.file) } catch { /* no run file */ }
    replayRecordedSession(w, stoppedEvents, { lines: (l) => l === startLine(stoppedEvents) })
    replayRecordedSession(w, found.events, { lines: (l) => l === startLine(found.events) })
    await drainStaging(w)
    ;(w as unknown as { f15n: { stopped: string; late: string; key: string; wo: typeof wo; stoppedEvents: typeof stoppedEvents; found: typeof found.events } }).f15n = { stopped: String(stopped), late: String(late), key: String(key), wo, stoppedEvents, found: found.events }
  })

  reg.define(/^(5) briefs in effect and the workflow run "(r7)" still open with (2) subagents not yet ended$/, async (w: Fx15World, nBriefs: unknown, _run: unknown, pending: unknown) => {
    const g = (w as unknown as { f15n: { stopped: string; late: string; key: string; wo: NonNullable<Fx15World['wo']>; stoppedEvents: Array<Record<string, unknown>>; found: Array<Record<string, unknown>> } }).f15n
    // r7 up to the /clear, as the reading:121 scenario does (the shared When fires the /clear itself).
    const events = recordedSession(CLEARING.version, CLEARING.file)
    clientRunFilesBeside(w, CLEARING.version, CLEARING.file)
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    replayRecordedSession(w, events, { lines: (l) => l < clearAt })
    await drainStaging(w)
    const started = events.slice(0, clearAt).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stoppedIds = events.slice(0, clearAt).filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    expect(started.filter((id) => !stoppedIds.includes(id))).toHaveLength(Number(pending))
    const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)[0]!
    Object.assign(w, { events, run: launch.run, launchSession: String(events[0]!['session_id']), notYetEnded: started.filter((id) => !stoppedIds.includes(id)) })
    // The rest of r6: the store locked from the launch to the result, then
    // written again and drained (the outage steps' own replay, D588).
    fire(w, wiredLines(g.wo, 0, g.wo.outageFrom).filter((l) => g.wo.events[l]!['hook_event_name'] !== 'SessionStart'))
    await lockWrites(w)
    fire(w, wiredLines(g.wo, g.wo.outageFrom, g.wo.resultLine))
    fire(w, [g.wo.resultLine])
    await unlock(w)
    await drain(w.dbPath!)
    // r5: up to the Stop that lists no task.
    const drop = g.stoppedEvents.findIndex((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)
    expect(drop, 'the recording\'s Stop that no longer lists the task').toBeGreaterThan(-1)
    const stoppedLaunch = g.stoppedEvents.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)[0]!
    replayRecordedSession(w, g.stoppedEvents, { lines: (l) => l <= drop && g.stoppedEvents[l]!['hook_event_name'] !== 'SessionStart' })
    // The finding: the rest of its recording.
    replayRecordedSession(w, g.found, { lines: (l) => g.found[l]!['hook_event_name'] !== 'SessionStart' })
    await drainStaging(w)
    w.never = { runs: { r5: stoppedLaunch.run, r6: g.wo.run, r7: launch.run }, stoppedRun: stoppedLaunch.run, lateRun: g.wo.run, open: [] }
    // The briefs: 5 in effect, written through the library; the stored brief no longer handed out.
    const now = Date.now() / 1000
    const c = notesOf(w)
    // A first line of exactly `n` characters opening with `text`, ending in a word.
    const line = (text: string, n: number): string => `${text}; ${'then check every step of the login form again, '.repeat(10)}`.slice(0, n - 1).concat('.')
    const longChapter = (text: string, first: number, whole: number): string => `${line(text, first)}\n${'The rest of the chapter summary says what is done and what is next. '.repeat(30)}`.slice(0, whole - 1).concat('.')
    for (let i = 0; i < Number(nBriefs); i++) {
      const name = (what: string): string => `${what}-${i}`
      await w.store!.openRun({ run: name('run'), by: 'harness', at: now - (i + 1) * 86_400 })
      await w.store!.writeBrief('review the login form', { run: name('run'), key: name('key'), role: name('role'), by: 'harness', at: now - (i + 1) * 86_400 })
    }
    // The stored brief no longer handed out.
    // (A long name: the packet's line that no entry authorises anything new
    // takes 191 characters of the room this scenario fills, 75 fewer since D1847.)
    const asideRun = 'login-rework-for-the-whole-login-form-and-its-checks-and-the-tests-beside-the-form-too'
    await w.store!.openRun({ run: asideRun, by: 'harness' })
    await briefAsAnEarlierBuildWrote(w as never, 'workflow-subagent', asideRun, g.key)
    const chapter = await w.store!.insert(longChapter(c.chapter, c.chapterLine, c.chapterChars), { metadata: { next_session: true, _cc_session_id: w.launchSession }, createdAt: now - 600 })
    const bookmark = await w.store!.insert(line(c.bookmark, c.bookmarkLine), { metadata: { kind: 'bookmark', _cc_session_id: w.launchSession }, createdAt: now - 300 })
    const note = (what: string): string => `A note that refers to the ${what} and says so at some length, so that the packet clips its first line where it clips every referrer's.`
    // One earlier note refers to both, so each line of the newest says so: more of the same room.
    await w.store!.insert(note('chapter summary and the bookmark'), { metadata: { refs: [chapter.nodeId, bookmark.nodeId], _cc_session_id: w.launchSession }, createdAt: now - 280 })
    await w.store!.insert(note('chapter summary'), { metadata: { refs: [chapter.nodeId], _cc_session_id: w.launchSession }, createdAt: now - 270 })
    await w.store!.insert(note('bookmark'), { metadata: { refs: [bookmark.nodeId], _cc_session_id: w.launchSession }, createdAt: now - 250 })
  })

  reg.define(/^the packet does not fit even with the briefs as one line$/, () => {
    // Made by the Given before it (a chapter summary and a bookmark of the
    // longest first lines the packet shows whole, each referred to, and a
    // brief no longer handed out under a long run name); it is shown by the
    // packet itself, whose briefs are one line (the second Then).
  })

  const SINCE = /^Since the /
  const linesOf = (w: Fx15World): string[] => w.packet!.split('\n')

  reg.define(/^the packet handed to the new session's agent carries the chapter summary's first line with its length in full and the way to fetch it, and the bookmark's first line whole, never cut for the briefs or the run, followed by 4 lines: the finding of the field check, the run "(r5)" stopped unfinished, the run "(r6)" completed late, and the brief "(login-form)" no longer handed out$/, (w: Fx15World, stopped: unknown, late: unknown, key: unknown) => {
    const n = notesOf(w)
    const never = w.never!
    const lines = linesOf(w)
    // The chapter summary: its first line as the packet shows it, then its length in full and the way to fetch it; the
    // bookmark: its first line whole.
    expect(lines[0]).toMatch(/^Chapter summary, /)
    const chapterBody = lines[0]!.slice(lines[0]!.indexOf('): ') + 3)
    const chapterId = /\(id ([0-9a-f]{32})\)/.exec(lines[0]!)![1]!
    expect(chapterBody).toMatch(new RegExp(`^.{${n.chapterLine}} \\[${n.chapterChars} characters in full; treecontext_export\\("${chapterId}"\\)\\]$`))
    expect(chapterBody.startsWith(n.chapter)).toBe(true)
    const bookmarkAt = lines.findIndex((l) => l.startsWith('Bookmark, '))
    expect(bookmarkAt, 'the bookmark follows the chapter summary and its referrer').toBe(2)
    const bookmarkBody = lines[bookmarkAt]!.slice(lines[bookmarkAt]!.indexOf(': ', lines[bookmarkAt]!.indexOf('entr')) + 2)
    expect(bookmarkBody).toHaveLength(n.bookmarkLine)
    expect(bookmarkBody.startsWith(n.bookmark)).toBe(true)
    // Then, in this order and none between: the 4 lines.
    const after = lines.slice(bookmarkAt + 2, bookmarkAt + 6)
    expect(after[0], 'the finding of the field check').toMatch(/^treecontext: the assumption that the launch's result carries the run's id looks broken, since .*; `treecontext doctor` has the detail\.$/)
    expect(after[1], `the run "${String(stopped)}" stopped unfinished`).toMatch(new RegExp(`^Workflow run "${never.stoppedRun}" .* stopped unfinished: `))
    expect(after[2], `the run "${String(late)}" completed late`).toMatch(new RegExp(`^The record of workflow run "${never.lateRun}" was completed late: `))
    expect(after[3], `the brief "${String(key)}" no longer handed out`).toMatch(new RegExp(`^Brief no longer handed out: role "workflow-subagent", run "[^"]+", key "${String(key)}", `))
    // The run still open comes below those 4 lines.
    expect(lines.findIndex((l) => l.includes(`"${w.run!}"`)), 'the open run is named below them').toBeGreaterThan(bookmarkAt + 5)
  })

  reg.define(/^the packet gives the briefs in effect as one line: (5) in effect, the age of the oldest, and that the status lists them$/, (w: Fx15World, n: unknown) => {
    const lines = linesOf(w)
    const one = lines.filter((l) => l.startsWith('Briefs in effect: '))
    expect(one, 'the briefs as one line').toEqual([`Briefs in effect: ${String(n)}, the oldest written 5 days ago; the status lists them.`])
    expect(lines.filter((l) => l.startsWith('Brief in effect:')), 'no brief of the section is named').toEqual([])
    expect(lines.some((l) => SINCE.test(l)), 'the rest of the packet is there').toBe(true)
  })

  reg.define(/^the packet names the run "(r7)" with its counts, naming subagents not yet ended in turn until one more would bring the packet to (3000) characters and counting the others, the named and the counted together making (2), below those 4 lines$/, (w: Fx15World, _run: unknown, limit: unknown, total: unknown) => {
    const lines = linesOf(w)
    const run = lines.filter((l) => l.startsWith(`Workflow run "${w.run!}"`))
    expect(run, 'one line names the run').toHaveLength(1)
    expect(run[0]).toContain('3 subagents, 1 ended, 2 not yet ended, 0 gave no stop')
    const ids = w.notYetEnded!
    expect(ids).toHaveLength(Number(total))
    const named = ids.filter((id) => run[0]!.includes(id))
    const counted = /, and (\d+) more counted and not named\./.exec(run[0]!)
    const countedN = counted ? Number(counted[1]) : 0
    // In turn: the ones named are the first of them, in the order they started.
    expect(named).toEqual(ids.slice(0, named.length))
    expect(named.length + countedN, 'the named and the counted together make the run\'s not yet ended').toBe(Number(total))
    expect(named.length, 'some are named').toBeGreaterThan(0)
    expect(countedN, `some are counted (the packet is ${w.packet!.length} characters; lines ${linesOf(w).map((l) => l.length).join(' ')})`).toBeGreaterThan(0)
    // Until one more would bring the packet to the limit: the packet is under it, and naming the next one in place of
    // the words that count it would not be.
    expect(w.packet!.length, 'the packet is under its limit').toBeLessThan(Number(limit))
    const nextId = ids[named.length]!
    const nextName = new RegExp(`${nextId} \\("[^"]*", the client's words\\)`).exec(readLabelledPointer(w, nextId))
    expect(nextName, `the next subagent's pointer`).not.toBeNull()
    const countWords = `, and ${countedN} more counted and not named`
    const grown = w.packet!.length - countWords.length + `, ${nextName![0]}`.length + (countedN > 1 ? `, and ${countedN - 1} more counted and not named`.length : 0)
    expect(grown, 'one more named would bring the packet to its limit').toBeGreaterThanOrEqual(Number(limit))
  })

  /** The pointer the packet gives a subagent not yet ended: its id and the label the client's run journal gave it. */
  function readLabelledPointer(w: Fx15World, id: string): string {
    const labels: Record<string, string> = {}
    for (const f of recordedLabels(w)) labels[f.id] = f.label
    return `${id} ("${labels[id] ?? ''}", the client's words)`
  }
  function recordedLabels(w: Fx15World): Array<{ id: string; label: string }> {
    const base = join(RECORDED_HOOK_EVENTS, '2.1.330', 'run-files', 'terminal-clear-with-subagents-running')
    const out: Array<{ id: string; label: string }> = []
    for (const s of readdirSync(base)) {
      let runs: string[]
      try { runs = readdirSync(join(base, s, 'subagents', 'workflows')) } catch { continue }
      for (const run of runs) {
        for (const l of readFileSync(join(base, s, 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)) {
          const j = JSON.parse(l) as Record<string, unknown>
          if (j['type'] === 'started' && w.notYetEnded!.includes(String(j['agentId']))) out.push({ id: String(j['agentId']), label: String(j['label']) })
        }
      }
    }
    return out
  }
}
