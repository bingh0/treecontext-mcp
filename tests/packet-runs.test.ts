/**
 * The session-start packet's section on workflow runs and the order in which
 * the packet gives way (unit 12; D491, D529, D539, D584, D643; src/packet-runs.ts,
 * placeRuns in src/checkpoints.ts), below the charter.
 *
 * Sessions are recordings of Claude Code (tests/fixtures/claude-code-hooks)
 * replayed through the commands install wires. Three things are not the
 * client's, each said where it happens: (1) a /clear no recording holds
 * after the replayed events is made by linking the new session to the old
 * one in the store's config, as the hook itself does from the session
 * beacon, and firing the session-start hook with source "clear" (the
 * precedent is tests/workflow-briefs.test.ts); (2) the sizes the charter's
 * scenarios use (400 and 1000 subagents, six stuck runs) are held by the
 * composer on rows made here, since no recording holds a run of more than a
 * handful (the owner's ruling: extreme sizes are best effort); (3) the
 * chapter summary, the bookmark and the briefs are written through the
 * store's own library calls.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { composeRunsSection, heardAt, type PacketRun } from '../src/packet-runs.js'
import { buildClearPacket, SESSION_LINK_PREFIX, PACKET_BUDGET_CHARS } from '../src/checkpoints.js'
import { SOURCE_BUDGETS } from '../src/hooks/shared.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
const contextOf = (stdout: string): string => (JSON.parse(stdout.trim()) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
const contextAt = (fired: Array<{ line: number; stdout: string[] }>, line: number): string => contextOf(fired.find((f) => f.line === line)!.stdout.join(''))

/** A chapter summary and a bookmark in session `sessionId`, as the MCP insert stamps them. */
async function checkpoints(w: CaptureWorld, sessionId: string): Promise<void> {
  await w.store!.insert('plan: wire the login form; next: write its tests', { metadata: { next_session: true, _cc_session_id: sessionId }, createdAt: Date.now() / 1000 - 600 })
  await w.store!.insert('at: CSRF test failing in login.test', { metadata: { kind: 'bookmark', _cc_session_id: sessionId }, createdAt: Date.now() / 1000 - 300 })
}

/** The /clear no recording holds after these events (see the head). */
function clearedInto(w: CaptureWorld, from: string, to: string): string {
  const db = new DatabaseSync(w.dbPath!)
  try { db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(SESSION_LINK_PREFIX + to, JSON.stringify(from)) } finally { db.close() }
  return contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear', session_id: to }).stdout)
}

const sessionOf = (events: Events): string => String(events[0]!['session_id'])

describe('the packet after a /clear, from the recorded step A of terminal-clear-stop-restart (2.1.327)', () => {
  const run = async (): Promise<{ w: CaptureWorld; packet: string; events: Events }> => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    // The first session, up to the /clear; the chapter and the bookmark are its.
    replayRecordedSession(w, events, { lines: (l) => l < 26 })
    await checkpoints(w, sessionOf(events))
    const fired = replayRecordedSession(w, events, { lines: (l) => l === 26 || l === 27 })
    return { w, packet: contextAt(fired, 27), events }
  }

  it('carries the chapter, the bookmark, the section on the run still open, then the rest, naming every subagent not yet ended and never "running"', async () => {
    const { packet, events } = await run()
    const lines = packet.split('\n')
    const at = (re: RegExp): number => lines.findIndex((l) => re.test(l))
    const chapter = at(/^Chapter summary/), bookmark = at(/^Bookmark/), runLine = at(/^Workflow run "/), reading = at(/^Read a run:/), tail = at(/^Since the bookmark/)
    expect([chapter, bookmark, runLine, reading, tail].every((i) => i >= 0)).toBe(true)
    expect(chapter).toBeLessThan(bookmark)
    expect(bookmark).toBeLessThan(runLine)
    expect(runLine).toBeLessThan(reading)
    expect(reading).toBeLessThan(tail)
    const section = lines.slice(runLine, reading + 1).join('\n')
    // Step A's three, started before the /clear (step B's come after it).
    const started = events.slice(0, 26).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    expect(started).toHaveLength(3)
    expect(section).toMatch(/still open: 3 subagents, 0 ended, 3 not yet ended, 0 gave no stop; last heard from at \d\d:\d\d\./)
    expect(section).toContain('label "sleep-marker-a", the client\'s words')
    for (const id of started) expect(section).toContain(id)
    expect(section).toContain('Not yet ended: ')
    expect(section).not.toMatch(/running|paused|waiting/)
    // The chapter and the bookmark whole.
    expect(packet).toContain('plan: wire the login form; next: write its tests')
    expect(packet).toContain('at: CSRF test failing in login.test')
    expect(packet.length).toBeLessThanOrEqual(SOURCE_BUDGETS.clear)
  }, 240_000)

  it('says what a read of the run says: the same three subagents, not yet ended', async () => {
    const { w, packet } = await run()
    const client = await mcpOver(w)
    const wf = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: /Workflow run "([^"]+)"/.exec(packet)![1]! } }))
    const rr = wf['run_read'] as { counts: Record<string, number>; named: Array<{ agent_id: string; outcome: string }> }
    expect(rr.counts['subagents']).toBe(3)
    expect(rr.counts['not yet ended']).toBe(3)
    for (const n of rr.named) expect(packet).toContain(n.agent_id)
    expect(rr.named).toHaveLength(3)
  }, 240_000)

  it('is the briefs that give way first, to one line, with the run and its names kept (D539)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l < 26 })
    await checkpoints(w, sessionOf(events))
    for (let i = 0; i < 14; i++) {
      await w.store!.openRun({ run: `rework-${i}`, by: 'harness' })
      await w.store!.writeBrief('review the form', { run: `rework-${i}`, key: `form-${i}`, role: 'reviewer', by: 'harness' })
    }
    const packet = contextAt(replayRecordedSession(w, events, { lines: (l) => l === 26 || l === 27 }), 27)
    expect(packet).toMatch(/^Briefs in effect: 14, the oldest written 0 days ago; the status lists them\.$/m)
    expect(packet).not.toMatch(/^Brief in effect:/m)
    // The one line comes last, after the runs.
    const lines = packet.split('\n')
    expect(lines.findIndex((l) => l.startsWith('Workflow run "'))).toBeLessThan(lines.findIndex((l) => l.startsWith('Briefs in effect:')))
    expect(lines.at(-1)).toMatch(/^Briefs in effect:/)
    for (const e of events.slice(0, 26).filter((x) => x['hook_event_name'] === 'SubagentStart')) expect(packet).toContain(String(e['agent_id']))
    expect(packet.length).toBeLessThanOrEqual(SOURCE_BUDGETS.clear)
  }, 240_000)

  it('keeps the briefs in full when everything fits, after the runs (D643)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l < 26 })
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    await w.store!.writeBrief('review the form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness' })
    const packet = contextAt(replayRecordedSession(w, events, { lines: (l) => l === 26 || l === 27 }), 27)
    const lines = packet.split('\n')
    expect(lines.findIndex((l) => l.startsWith('Workflow run "'))).toBeLessThan(lines.findIndex((l) => l.startsWith('Brief in effect:')))
    expect(lines.at(-1)).toMatch(/^Brief in effect: role "reviewer", run "login-rework"/)
  }, 240_000)
})

describe('the states earlier units brought in', () => {
  it('two workflows at once (a lane whose run is not yet known when it starts): both runs open, named once each, and a /clear keeps their lanes', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'two-workflows-at-once.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 14 })
    const packet = clearedInto(w, sessionOf(events), 'cleared-session-0001')
    const runLines = packet.split('\n').filter((l) => l.startsWith('Workflow run "'))
    expect(runLines).toHaveLength(2)
    expect(new Set(runLines.map((l) => /run "([^"]+)"/.exec(l)![1])).size).toBe(2)
    // Lanes whose run the journal does not yet know are counted in neither
    // run, and each run says that some may be its own (D669).
    for (const l of runLines) expect(l).toMatch(/still open: \d+ subagents?, \d+ ended, \d+ not yet ended, \d+ gave no stop; (last heard from at \d\d:\d\d|the journal has heard from none of its subagents)\./)
    expect(runLines.some((l) => /\d+ lanes? whose run is not yet known may be its own, counted in none\./.test(l))).toBe(true)
    expect(packet).not.toMatch(/running/)
    // One reading line for the section, not one a run.
    expect(packet.split('\n').filter((l) => l.startsWith('Read a run:'))).toHaveLength(1)
  }, 240_000)

  it('a run the client stopped listing, with no result: said once as stopped unfinished in the next session\'s packet, never as open, and not again after', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 26 })
    const first = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'restart-session-0001' }).stdout)
    const line = first.split('\n').find((l) => l.includes('stopped unfinished'))
    expect(line).toBeDefined()
    expect(line).toMatch(/^Workflow run "[^"]+" \(label "[^"]+", the client's words\) stopped unfinished: the client's list of background tasks stopped naming it and no result arrived; 3 subagents, \d ended with a summary, \d stopped leaving no summary, \d ended without a stop event\. Read the run: treecontext_export with run "/)
    expect(first).not.toMatch(/still open/)
    const second = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'restart-session-0002' }).stdout)
    expect(second).not.toContain('stopped unfinished')
  }, 240_000)
})

// ── The composer, at the sizes no recording holds (made here) ─────────────

const NOW = Date.parse('2026-11-20T16:00:00') / 1000
const at = (hhmm: string, day = '2026-11-20'): number => Date.parse(`${day}T${hhmm}:00`) / 1000
const mk = (run: string, o: Partial<PacketRun> & { pending?: number } = {}): PacketRun => ({
  run, label: null, total: o.total ?? (o.pending ?? 0) + 1, noStop: 0, lastHeard: at('15:42'),
  notYetEnded: Array.from({ length: o.pending ?? 0 }, (_, i) => ({ id: `agent-${run}-${String(i).padStart(4, '0')}`, label: null })), ...o,
}) as PacketRun
const len = (ls: string[]): number => ls.reduce((n, l) => n + l.length + 1, 0)

describe('composeRunsSection (rows made here: no recording holds these sizes)', () => {
  it('names a not-yet-ended list of 20 whole, whatever its length, when the room holds it (D491)', () => {
    const lines = composeRunsSection([mk('r7', { total: 64, pending: 20 })], 3000, NOW)
    expect(lines.join('\n').match(/agent-r7-\d{4}/g)).toHaveLength(20)
    expect(lines.join('\n')).not.toContain('counted and not named')
  })

  it('counts the rest past the room and keeps named and counted at the total (D491, 400 of 1000)', () => {
    for (const room of [900, 1400, 2000]) {
      const lines = composeRunsSection([mk('r7', { total: 1000, pending: 400 })], room, NOW)
      const text = lines.join('\n')
      const named = text.match(/agent-r7-\d{4}/g)!.length
      const counted = Number(/and (\d+) more counted and not named/.exec(text)![1])
      expect(named + counted).toBe(400)
      expect(len(lines)).toBeLessThanOrEqual(room)
      expect(text).toContain('400 not yet ended')
    }
  })

  it('shows a subagent\'s label quoted and marked, and "not yet ended" for each, never "running"', () => {
    const r = mk('r7', { total: 64, pending: 3, noStop: 2 })
    r.label = 'audit the "login" flow'
    r.notYetEnded[0]!.label = 'reviewer'
    const text = composeRunsSection([r], 3000, NOW).join('\n')
    expect(text).toContain(`label "audit the 'login' flow", the client's words`)
    expect(text).toContain('64 subagents, 61 ended, 3 not yet ended, 2 gave no stop; last heard from at 15:42.')
    expect(text).toContain(`agent-r7-0000 ("reviewer", the client's words)`)
    expect(text).not.toMatch(/running|paused|waiting/)
  })

  it('says "label unknown" and a date for a run last heard from days ago', () => {
    const r = mk('r8', { total: 2, pending: 1, lastHeard: at('09:05', '2026-11-16') })
    const text = composeRunsSection([r], 3000, NOW).join('\n')
    expect(text).toContain('label unknown')
    expect(text).toContain('last heard from at 2026-11-16 09:05.')
    expect(heardAt(at('15:42'), NOW)).toBe('15:42')
  })

  it.each([[1, 2], [6, 7]])('with %i runs stuck open the one heard from most recently is named with its counts, the others counted in one line (D584, D643)', (stuck, open) => {
    const runs = [mk('r9', { total: 40, pending: 30, lastHeard: at('15:59') }), ...Array.from({ length: stuck }, (_, i) => mk(`stuck-${i}`, { total: 40, pending: 30, lastHeard: at('10:00', `2026-11-1${i + 1}`) }))]
    // A room that holds one run's line, the reading line and the one line, not a second run's line.
    const room = 380
    const lines = composeRunsSection(runs, room, NOW)
    expect(lines[0]).toContain('Workflow run "r9"')
    const more = lines.find((l) => /more runs? still open/.test(l))!
    expect(more).toMatch(/^\d+ more runs? still open, the oldest of them last heard from at 2026-11-11 10:00; the status lists them\.$/)
    const counted = Number(/^(\d+) more/.exec(more)![1])
    expect(lines.filter((l) => l.startsWith('Workflow run "')).length + counted).toBe(open)
    expect(counted).toBe(stuck)
    expect(len(lines)).toBeLessThanOrEqual(room)
    expect(lines.at(-1)).toMatch(/^Read a run:/)
  })

  it('always names the run heard from most recently, even in no room (D539: a run is not dropped to make room)', () => {
    const lines = composeRunsSection([mk('r1', { total: 5, pending: 4 }), mk('r2', { total: 5, pending: 4, lastHeard: at('08:00') })], 10, NOW)
    expect(lines.filter((l) => l.startsWith('Workflow run "'))).toHaveLength(1)
    expect(lines.find((l) => /more run/.test(l))).toBeDefined()
  })

  it('is empty with no run open', () => {
    expect(composeRunsSection([], 3000, NOW)).toEqual([])
  })
})

// ── The give-way order of the whole packet (buildClearPacket's placement) ──

describe('the packet\'s give-way order (D643, D539) with the runs composed by the real composer', () => {
  /** The packet for a store with a chapter and a bookmark, `kept` lines and a section of `runs`. */
  async function placed(runs: PacketRun[], kept: string[], briefs: { full: number; one: number }): Promise<{ text: string; chapter: string }> {
    const w = world()
    await openCaptureWorld(w)
    const chapter = 'plan: wire the login form; next: write its tests'
    await w.store!.insert(chapter, { metadata: { next_session: true, _cc_session_id: 'sess-1' }, createdAt: NOW - 600 })
    await w.store!.insert('at: CSRF test failing in login.test', { metadata: { kind: 'bookmark', _cc_session_id: 'sess-1' }, createdAt: NOW - 300 })
    for (let i = 0; i < 6; i++) await w.store!.insert(`turn ${i} ${'x'.repeat(200)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'sess-1' }, createdAt: NOW - 100 + i })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const p = buildClearPacket(db, ['sess-1'], NOW, '2026-11-20', kept, { compose: (room) => composeRunsSection(runs, room, NOW), briefs })
      return { text: p.text, chapter }
    } finally { db.close() }
  }

  it('the chapter and the bookmark whole, the lines that never give way after them, the runs below those, named in turn to the limit the turns leave (D539 row)', async () => {
    const kept = ['FIELD finding line', 'STOPPED run r5 line', 'ASIDE brief login-form line']
    const { text } = await placed([mk('r7', { total: 1000, pending: 400 })], kept, { full: 1500, one: 90 })
    const lines = text.split('\n')
    const i = (s: string): number => lines.findIndex((l) => l.includes(s))
    expect(i('Chapter summary')).toBe(0)
    expect(i('Bookmark')).toBeGreaterThan(0)
    expect(i('FIELD finding line')).toBeGreaterThan(i('Bookmark'))
    expect(i('STOPPED run r5 line')).toBe(i('FIELD finding line') + 1)
    expect(i('ASIDE brief')).toBe(i('STOPPED run r5 line') + 1)
    expect(i('Workflow run "r7"')).toBeGreaterThan(i('ASIDE brief'))
    expect(text).toContain('plan: wire the login form; next: write its tests')
    expect(text).toContain('at: CSRF test failing in login.test')
    // The briefs' one line is still to come: its room is kept.
    expect(text.length + 90).toBeLessThanOrEqual(PACKET_BUDGET_CHARS)
    // The turns and the way to checkpoint stay whole (D162, D187).
    for (const i of [1, 2, 3, 4, 5]) expect(text).toMatch(new RegExp(`^  - "turn ${String(i)} x+…" \\(\\d+ characters\\)$`, 'm'))
    expect(text).toContain('To leave a chapter summary')
    expect(text).not.toContain('packet cut')
    const named = text.match(/agent-r7-\d{4}/g)!.length
    expect(named + Number(/and (\d+) more counted and not named/.exec(text)![1])).toBe(400)
  }, 240_000)

  it('with room to spare the packet is as before, the section between the bookmark and the turns', async () => {
    const { text } = await placed([mk('r7', { total: 4, pending: 3 })], [], { full: 0, one: 0 })
    const lines = text.split('\n')
    expect(lines.findIndex((l) => l.startsWith('Workflow run "r7"'))).toBeGreaterThan(lines.findIndex((l) => l.startsWith('Bookmark')))
    expect(lines.findIndex((l) => l.startsWith('Workflow run "r7"'))).toBeLessThan(lines.findIndex((l) => l.startsWith('Since the bookmark')))
    expect(text).toContain('turn 5 ')
  }, 240_000)

  it('the reviewer\'s input: one run of 16 not yet ended and 6 stuck runs of 6 leave every turn whole and the how-to line in, names giving way (D162, D187, D643)', async () => {
    const runs = [mk('r9', { total: 40, pending: 16, lastHeard: at('15:59') }), ...Array.from({ length: 6 }, (_, i) => mk(`stuck-${i}`, { total: 10, pending: 6, lastHeard: at('10:00', `2026-11-1${i + 1}`) }))]
    const { text } = await placed(runs, [], { full: 0, one: 0 })
    for (const i of [1, 2, 3, 4, 5]) expect(text).toMatch(new RegExp(`^  - "turn ${String(i)} x+…" \\(\\d+ characters\\)$`, 'm'))
    expect(text).toContain('The newest 5, oldest first (1 older turns omitted)')
    expect(text).toContain('To leave a chapter summary')
    expect(text).not.toContain('packet cut')
    expect(text).toContain('Workflow run "r9"')
    expect(text.length).toBeLessThanOrEqual(PACKET_BUDGET_CHARS)
  }, 240_000)

  it('keeps the chapter and the bookmark whole when nothing else fits', async () => {
    const runs = [mk('r9', { total: 40, pending: 30 }), ...Array.from({ length: 12 }, (_, i) => mk(`stuck-${i}`, { total: 40, pending: 30, lastHeard: at('10:00', '2026-11-10') }))]
    const { text } = await placed(runs, ['k'.repeat(1200)], { full: 4000, one: 90 })
    expect(text.startsWith('Chapter summary')).toBe(true)
    expect(text).toContain('plan: wire the login form; next: write its tests')
    expect(text).toContain('at: CSRF test failing in login.test')
    expect(text).toContain('Workflow run "r9"')
    expect(text).toMatch(/more runs still open/)
  }, 240_000)
})

describe('the nudge is marked as said only when it is in the packet', () => {
  const packetOf = async (turnChars: number): Promise<{ nudged: boolean; text: string }> => {
    const w = world()
    await openCaptureWorld(w)
    for (let i = 0; i < 5; i++) await w.store!.insert(`turn ${i} ${'y'.repeat(turnChars)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'sess-1' }, createdAt: NOW - 100 + i })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { return buildClearPacket(db, ['sess-1'], NOW, '2026-11-20') } finally { db.close() }
  }
  it('is marked when the nudge is in the packet (a cut that takes it is not reachable at these sizes: turns are clipped to a line)', async () => {
    const small = await packetOf(50)
    expect(small.text).toContain('Tip for the developer, once today')
    expect(small.nudged).toBe(true)
  }, 240_000)
})

describe('through the real path: the chain and the order', () => {
  /** Three recorded workflows in three sessions of one store; the first two are the /clear's chain. */
  async function threeSessions(): Promise<{ w: CaptureWorld; packet: string; runs: { a: string; b: string; c: string } }> {
    const w = world()
    await openCaptureWorld(w)
    const one = (file: string, version: string): { events: Events; run: string } => {
      const events = recordedSession(version, file)
      clientRunFilesBeside(w, version, file)
      const launch = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
      const result = events.findIndex((e, i) => i > launch && e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).includes('<task-notification'))
      replayRecordedSession(w, events, { lines: (l) => l < (result > -1 ? result : events.length) })
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      try {
        const sid = String(events[0]!['session_id'])
        return { events, run: (db.prepare('SELECT run FROM workflow_launches WHERE session_id = ?').get(sid) as { run: string }).run }
      } finally { db.close() }
    }
    // The session beacon names the session the /clear continues: the one replayed last.
    const c = one('workflow-identical-notes.ndjson', '2.1.328')
    const a = one('workflow-3-subagents-2-calls.ndjson', '2.1.328')
    const b = one('workflow-main-agent-works-alongside.ndjson', '2.1.328')
    const link = new DatabaseSync(w.dbPath!)
    try { link.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(SESSION_LINK_PREFIX + sessionOf(b.events), JSON.stringify(sessionOf(a.events))) } finally { link.close() }
    const packet = clearedInto(w, sessionOf(b.events), 'cleared-session-0002')
    return { w, packet, runs: { a: a.run, b: b.run, c: c.run } }
  }

  it('names the runs of the /clear\'s own chain only, the one heard from most recently first', async () => {
    const { packet, runs } = await threeSessions()
    const named = packet.split('\n').filter((l) => l.startsWith('Workflow run "')).map((l) => /run "([^"]+)"/.exec(l)![1])
    // c is another session chain: never "still open" in this /clear's packet.
    expect(named).not.toContain(runs.c)
    // b was heard from after a: it comes first.
    expect(named).toEqual([runs.b, runs.a])
  }, 240_000)
})

describe('the status lists the runs (D584, D643)', () => {
  it('open runs, from the recorded step A after the /clear, as the packet counts them', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const fired = replayRecordedSession(w, events, { lines: (l) => l <= 27 })
    const packet = contextAt(fired, 27)
    const client = await mcpOver(w, { ccSessionId: String(events[27]!['session_id']) })
    const status = parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
    const wr = status['workflow_runs'] as { open: Array<Record<string, unknown>>; read: string }
    expect(wr.open).toHaveLength(1)
    expect(wr.open[0]).toMatchObject({
      run: /Workflow run "([^"]+)"/.exec(packet)![1], state: 'open', label: { text: '"sleep-marker-a"', mark: "the client's words" },
      subagents: 3, ended: 0, not_yet_ended: 3, gave_no_stop: 0,
    })
    expect(String(wr.open[0]!['last_heard'])).toMatch(/^\d\d:\d\d$/)
    expect(status['workflow_runs']).not.toHaveProperty('stopped_unfinished')
  }, 240_000)

  it('a run the client stopped listing, from workflow-stopped-by-tool, as stopped unfinished', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 26 })
    const client = await mcpOver(w, { ccSessionId: String(events[0]!['session_id']) })
    const status = parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
    const wr = status['workflow_runs'] as { stopped_unfinished: Array<Record<string, unknown>> }
    expect(wr.stopped_unfinished).toHaveLength(1)
    expect(wr.stopped_unfinished[0]).toMatchObject({ state: 'stopped unfinished', subagents: 3 })
    expect(wr.stopped_unfinished[0]).toHaveProperty('client_list_stopped_naming_it')
    expect(status['workflow_runs']).not.toHaveProperty('open')
  }, 240_000)
})

describe('a run stopped unfinished is said in the checkout it was stopped in (D519)', () => {
  const git = (cwd: string, ...a: string[]): void => { execFileSync('git', a, { cwd, stdio: 'ignore' }) }
  it('a worktree session neither takes nor marks the main checkout\'s line, and the main checkout\'s session then does', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    git(w.proj!, 'init', '-q')
    git(w.proj!, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
    const wt = join(w.proj!, '..', `wt-${String(Date.now())}`)
    git(w.proj!, 'worktree', 'add', '-q', wt)
    defers.push(() => rmSync(wt, { recursive: true, force: true }))
    replayRecordedSession(w, events, { lines: (l) => l <= 26 })
    const fromWorktree = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'wt-session-0001', cwd: wt }).stdout)
    expect(fromWorktree).not.toContain('stopped unfinished')
    const fromMain = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'main-session-0001' }).stdout)
    expect(fromMain).toContain('stopped unfinished')
  }, 240_000)

  it('and a worktree\'s own stopped run is not taken by the main checkout\'s session', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    git(w.proj!, 'init', '-q')
    git(w.proj!, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
    const wt = join(w.proj!, '..', `wt2-${String(Date.now())}`)
    git(w.proj!, 'worktree', 'add', '-q', wt)
    defers.push(() => rmSync(wt, { recursive: true, force: true }))
    replayRecordedSession(w, events, { lines: (l) => l <= 26, cwd: wt })
    const fromMain = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'main-session-0002' }).stdout)
    expect(fromMain).not.toContain('stopped unfinished')
    const fromWorktree = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: 'wt-session-0002', cwd: wt }).stdout)
    expect(fromWorktree).toContain('stopped unfinished')
  }, 240_000)
})
