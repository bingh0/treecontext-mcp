/**
 * journal-workflow-reading, unit fx14-place: the packet after a /clear with
 * seven runs open, each placed in its run before any stop or result (D539,
 * D669, D1337, D1370).
 *
 * Bound here from stuck-runs-turns (2.1.332, rec-b6-stuck-runs-turns-2):
 * seven workflows of one subagent each, every one launched in a turn of its
 * own, each subagent inside a pause, no stop and no result before either
 * /clear; the client's own run files (`journal.jsonl`, `launched` and
 * `started` from the start) copied beside the replayed transcripts byte for
 * byte. Every event is replayed through the commands install wires; no
 * payload is written by hand. The scenario's "r9" is the last launched run
 * (label "wturn7"); the six others are the runs launched before it.
 *
 * What the recording does not hold, and how each is made:
 *  - the moments: a recording keeps no clock, so the events before r9's
 *    launch are replayed with the hooks' test clock (TREECONTEXT_TEST_NOW)
 *    three days back, and r9's own events one minute back, as the briefs'
 *    ages of this feature's other D539 scenario are the test's clock;
 *  - the chapter summary, the bookmark and the 5 briefs: written through the
 *    store's own library calls, as that scenario writes them.
 * The packet asserted is the one the recording's own second /clear (its
 * SessionEnd and the SessionStart after it) printed.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { workflowLaunchOf, placeAtPacket } from '../../../src/workflow-runs.js'
import { buildClearPacket, PACKET_BUDGET_CHARS } from '../../../src/checkpoints.js'
import { briefsForPacket } from '../../../src/brief-policy.js'
import { openRunsOf, composeRunsSection } from '../../../src/packet-runs.js'
import { registryChainOf } from '../../../src/persistence/session-registry.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'

type Events = Array<Record<string, unknown>>

const VERSION = '2.1.332'
const FILE = 'stuck-runs-turns.ndjson'
const DAY = 86_400

interface Launch { run: string; label: string | null; line: number; session: string }

interface PlaceWorld extends WorkflowReadingWorld {
  place?: {
    all: Events
    launches: Launch[]
    /** The run "r9" stands for, and the moments the test's clock gave. */
    r9: Launch
    now: number
    oldAt: number
    r9At: number
    chapter: { id: string; text: string }
    bookmark: { id: string; text: string }
    lineLen: [number, number]
  }
}

const p2 = (n: number): string => String(n).padStart(2, '0')
/** A moment as the packet's reader is told it: the time of day on the day of
 *  the packet, the date and the time otherwise (local time). */
function told(t: number, nowSec: number): string {
  const d = new Date(t * 1000)
  const n = new Date(nowSec * 1000)
  const time = `${p2(d.getHours())}:${p2(d.getMinutes())}`
  return d.toDateString() === n.toDateString() ? time : `${String(d.getFullYear())}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${time}`
}

/** The agents the client's own run file of a run says it started, read as a
 *  file only to hold the scenario's counts to the recording. */
function startedOf(l: Launch): string[] {
  const path = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', FILE.replace(/\.ndjson$/, ''), l.session, 'subagents', 'workflows', l.run, 'journal.jsonl')
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x) as Record<string, unknown>)
    .filter((x) => x['type'] === 'started').map((x) => String(x['agentId']))
}

const runLines = (w: PlaceWorld): string[] => w.packet!.split('\n').filter((l) => l.startsWith('Workflow run "'))

export const workflowReadingFx14PlaceDefiner = (reg: Registry<PlaceWorld>): void => {
  reg.define(/^the main lane's chapter summary of (1300) characters opening "(plan: wire the login form)" and its newest bookmark of (1100) characters opening "(at: CSRF test failing in login\.test)"$/, async (w: PlaceWorld, chLen: unknown, chOpen: unknown, bmLen: unknown, bmOpen: unknown) => {
    const all = recordedSession(VERSION, FILE)
    const launches: Launch[] = []
    all.forEach((e, line) => {
      const l = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
      if (l !== null) launches.push({ run: l.run, label: l.label, line, session: String(e['session_id']) })
    })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, FILE)
    const now = Date.now() / 1000
    const main = launches.at(-1)!.session
    const ch = `${String(chOpen)}; ${'next: write the CSRF tests for the submit handler. '.repeat(30)}`.slice(0, Number(chLen))
    const bm = `${String(bmOpen)}; ${'the token is read before the cookie is set. '.repeat(30)}`.slice(0, Number(bmLen))
    expect([ch.length, bm.length]).toEqual([Number(chLen), Number(bmLen)])
    const c = await w.store!.insert(ch, { metadata: { next_session: true, _cc_session_id: main }, createdAt: now - 600 })
    const b = await w.store!.insert(bm, { metadata: { kind: 'bookmark', _cc_session_id: main }, createdAt: now - 300 })
    w.place = {
      all, launches, r9: launches.at(-1)!, now, oldAt: now - 3 * DAY, r9At: now - 60,
      chapter: { id: c.nodeId, text: ch }, bookmark: { id: b.nodeId, text: bm }, lineLen: [0, 0],
    }
  })

  reg.define(/^each open run's line with its counts (\d+) to (\d+) characters long$/, (w: PlaceWorld, lo: unknown, hi: unknown) => {
    // Held after the replay (the last Given), over the production composer's
    // line of each run with every subagent counted.
    w.place!.lineLen = [Number(lo), Number(hi)]
  })

  reg.define(/^the workflow run "r9" still going, its subagents last heard from (1) minute ago$/, (w: PlaceWorld, minutes: unknown) => {
    const { all, launches, r9 } = w.place!
    // The last launch, in a turn of its own, with one start after it and no
    // stop of that start or result of the run before the second /clear.
    const clear2 = all.findIndex((e, i) => i > r9.line && e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(clear2).toBeGreaterThan(r9.line)
    expect(launches.filter((l) => l.line > r9.line)).toHaveLength(0)
    const starts = all.slice(r9.line, clear2).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    expect(starts).toEqual(startedOf(r9))
    expect(all.slice(0, clear2).some((e) => e['hook_event_name'] === 'SubagentStop' && starts.includes(String(e['agent_id'])))).toBe(false)
    expect(all.slice(0, clear2).some((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt'] ?? '').includes('<task-notification>'))).toBe(false)
    expect(w.place!.r9At).toBe(w.place!.now - Number(minutes) * 60)
  })

  reg.define(/^(6) other workflow runs open for days, their results never having arrived$/, (w: PlaceWorld, n: unknown) => {
    const { all, launches, r9 } = w.place!
    const others = launches.slice(0, -1)
    expect(others).toHaveLength(Number(n))
    // Each launched in its own turn: exactly one start between it and the next launch.
    for (const [i, l] of launches.entries()) {
      const next = launches[i + 1]?.line ?? all.length
      const starts = all.slice(l.line, next).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
      expect(starts, `the run ${l.run}`).toEqual(startedOf(l))
    }
    const clear2 = all.findIndex((e, i) => i > r9.line && e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    // The turn that launched r9 begins at its prompt.
    let r9Turn = r9.line
    while (r9Turn > 0 && all[r9Turn]!['hook_event_name'] !== 'UserPromptSubmit') r9Turn--
    expect(r9Turn, 'the prompt of the turn that launched r9').toBeGreaterThan(launches.at(-2)!.line)
    replayRecordedSession(w, all, { lines: (l) => l < r9Turn, env: { TREECONTEXT_TEST_NOW: String(w.place!.oldAt) } })
    replayRecordedSession(w, all, { lines: (l) => l >= r9Turn && l < clear2, env: { TREECONTEXT_TEST_NOW: String(w.place!.r9At) } })
    // The When replays the first /clear of what is left: the second.
    w.events = all.slice(all.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear'))
    w.launchSession = r9.session
  })

  reg.define(/^(5) briefs in effect, and the runs' own lines with their counts would not all fit beside the chapter summary and the bookmark even with the briefs as one line and every subagent counted$/, async (w: PlaceWorld, briefs: unknown) => {
    const pl = w.place!
    for (let i = 0; i < Number(briefs); i++) {
      const run = `login-rework-${String(i)}`
      await w.store!.openRun({ run, by: 'harness' })
      await w.store!.writeBrief(`review the form, part ${String(i)}`, { run, key: `login-form-${String(i)}`, role: `reviewer-${String(i)}`, by: 'harness', at: pl.now - (9 - i) * DAY })
    }
    // The runs as the packet reads them once each lane is placed: the store
    // copied, and the packet's placement made on the copy alone.
    const dir = mkdtempSync(join(tmpdir(), 'tc-fx14-place-'))
    const copy = join(dir, 'copy.db')
    const src = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { src.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`) } finally { src.close() }
    const db = new DatabaseSync(copy)
    try {
      expect(placeAtPacket(db as never, pl.r9.session, pl.now), 'the lanes the packet places').toBeGreaterThan(0)
      const chain = registryChainOf(db as never, pl.r9.session)
      const open = openRunsOf(db as never, null, chain)
      expect(open.map((r) => r.run).sort()).toEqual(pl.launches.map((l) => l.run).sort())
      for (const r of open) expect(r.total, r.run).toBe(startedOf(pl.launches.find((l) => l.run === r.run)!).length)
      // Each run's line with every subagent counted: composed alone in no room.
      const counted = open.map((r) => composeRunsSection([r], 0, pl.now)[0]!)
      for (const l of counted) {
        expect(l.length, l).toBeGreaterThanOrEqual(pl.lineLen[0])
        expect(l.length, l).toBeLessThanOrEqual(pl.lineLen[1])
      }
      const b = briefsForPacket(db as never, null, pl.now)
      const read = composeRunsSection(open, Infinity, pl.now).at(-1)!
      const whole = buildClearPacket(db as never, chain, pl.now, '2026-11-28', b.aside, { compose: () => [...counted, read], briefs: { full: 0, one: 0 } })
      expect(whole.text.length + b.oneLine!.length + 1, 'every run counted, the briefs one line').toBeGreaterThan(PACKET_BUDGET_CHARS)
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })

  reg.define(/^the packet handed to the new session's agent names "r9" with its counts$/, (w: PlaceWorld) => {
    const { r9, r9At } = w.place!
    const n = startedOf(r9).length
    const line = runLines(w).find((l) => l.startsWith(`Workflow run "${r9.run}" `))
    expect(line, 'the run r9 is named').toBeDefined()
    expect(line!.startsWith(`Workflow run "${r9.run}" (label "${r9.label!}", the client's words), still open: ${String(n)} subagent, 0 ended, ${String(n)} not yet ended, 0 gave no stop; last heard from at ${told(r9At, Date.now() / 1000)}.`), line).toBe(true)
  })

  reg.define(/^the packet gives the open runs it does not name as one line saying how many more are open, when the oldest of them was last heard from, and that the status lists them$/, (w: PlaceWorld) => {
    const { launches, oldAt } = w.place!
    const more = w.packet!.split('\n').filter((l) => / more runs? still open, /.test(l))
    expect(more).toHaveLength(1)
    const m = /^(\d+) more runs? still open, the oldest of them last heard from at (.+); the status lists them\.$/.exec(more[0]!)
    expect(m, more[0]).not.toBeNull()
    expect(m![2]).toBe(told(oldAt, Date.now() / 1000))
    const named = runLines(w).map((l) => /^Workflow run "([^"]+)"/.exec(l)![1]!)
    const hidden = launches.map((l) => l.run).filter((r) => !named.includes(r))
    expect(hidden).toHaveLength(Number(m![1]))
    for (const r of hidden) expect(w.packet, `the counted run ${r} is named`).not.toContain(r)
  })

  reg.define(/^the runs the packet names and the runs that line counts make (7) open runs together$/, (w: PlaceWorld, total: unknown) => {
    const { launches } = w.place!
    expect(launches).toHaveLength(Number(total))
    const lines = runLines(w)
    const named = lines.map((l) => /^Workflow run "([^"]+)"/.exec(l)![1]!)
    expect(new Set(named).size).toBe(named.length)
    for (const r of named) expect(launches.map((l) => l.run)).toContain(r)
    const counted = Number(/^(\d+) more runs? still open/m.exec(w.packet!)![1])
    expect(named.length + counted).toBe(Number(total))
    // Each named run counts its own subagent, placed by the client's run
    // file (D1370): none is "0 subagents", and the line ends at its moment
    // (or its names), with no count of lanes whose run is not yet known.
    for (const [i, l] of lines.entries()) {
      const n = startedOf(launches.find((x) => x.run === named[i])!).length
      const counts = `still open: ${String(n)} subagent, 0 ended, ${String(n)} not yet ended, 0 gave no stop; last heard from at `
      expect(l, named[i]).toContain(counts)
      expect(l.slice(l.indexOf(counts) + counts.length), named[i]).toMatch(/^[0-9: -]+\.( Not yet ended: [^.]+\.)?$/)
    }
  })

  reg.define(/^the packet carries the chapter summary's first line clipped at (280) characters and the bookmark's at (200), each with its length in full and the way to fetch it, and cut no further for the runs$/, (w: PlaceWorld, chMax: unknown, bmMax: unknown) => {
    const { chapter, bookmark } = w.place!
    const lines = w.packet!.split('\n')
    for (const [cp, max, kind] of [[chapter, Number(chMax), 'Chapter summary'], [bookmark, Number(bmMax), 'Bookmark']] as const) {
      const line = lines.find((l) => l.startsWith(`${kind}, `))
      expect(line, kind).toBeDefined()
      const tail = ` [${String(cp.text.length)} characters in full; treecontext_export("${cp.id}")]`
      expect(line!.endsWith(tail), line).toBe(true)
      const body = line!.slice(line!.indexOf(': ') + 2, -tail.length)
      expect(body.length, `${kind} clipped at ${String(max)}`).toBe(max)
      expect(body).toBe(`${cp.text.slice(0, max - 1)}…`)
    }
    expect(w.packet!.length).toBeLessThan(PACKET_BUDGET_CHARS)
  })
}
