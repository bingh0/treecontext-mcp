/**
 * journal-workflow-reading, unit fx14-tidy (debt round 6).
 *
 * Bound here:
 *  - reading:121, the packet after a /clear carries a section on the runs
 *    still open (D491, D1326, item 1.2 of the debt list), reworded under
 *    D693 to terminal-clear-with-subagents-running (2.1.330, a session typed
 *    by a script): "r7" is the run `wclear` (`wf_7b058703-bac`), its three
 *    subagents in the order they started "agent-a01" ("fast", ended before
 *    the /clear), "agent-a02" ("slow1") and "agent-a03" ("slow2"), both
 *    inside `sh pause.sh 90` when /clear is typed. The second run of the
 *    scenario ("r8" with no label known) is dropped (D1383's row follows
 *    D1326): every recorded launch carries a label. The time the journal
 *    last heard from the run is the recording's replay moment, read from
 *    the store's own rows; the clock the scenario once named cannot be in a
 *    recording. The chapter summary and the bookmark are written through the
 *    store's library as the other Givens of this feature's packet scenarios
 *    do (the recording holds no checkpoint).
 *
 * The packet is the one the recording's own SessionStart of the /clear
 * printed through the installed hook (the shared When of
 * journal-workflow-reading.steps.ts).
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { type WorkflowReadingWorld } from './journal-workflow-reading.steps.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { clockAt, yesterdayLocal } from './journal-workflow-continuity-ends.steps.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'

const CLEARING = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }

interface Fx14World extends WorkflowReadingWorld {
  c14?: {
    chapter: string
    bookmark: string
    /** The scenario's names for the recording's three subagents, in start order. */
    ids: Record<'agent-a01' | 'agent-a02' | 'agent-a03', string>
    label: string
    /** The newest moment the store holds of the run's subagents (seconds). */
    heard?: number
  }
}

/** The label the client's own journal of a run gave a subagent when it started it. */
function recordedLabelOf(agentId: string): string {
  const base = join(RECORDED_HOOK_EVENTS, CLEARING.version, 'run-files', CLEARING.file.replace(/\.ndjson$/, ''))
  const sessions = readdirSync(base)
  for (const s of sessions) {
    let runs: string[]
    try { runs = readdirSync(join(base, s, 'subagents', 'workflows')) } catch { continue }
    for (const run of runs) {
      const lines = readFileSync(join(base, s, 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
      const started = lines.filter((l) => l['type'] === 'started' && l['agentId'] === agentId)
      if (started.length === 1) return String(started[0]!['label'])
    }
  }
  throw new Error(`no run journal of the recording starts ${agentId}`)
}

/** The moment as the packet says it of a moment on another day than the
 *  packet's own (YYYY-MM-DD HH:MM, local time). */
const dayAndTime = (sec: number): string => {
  const d = new Date(sec * 1000)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** The recorded lines before the /clear reach their hooks a minute apart
 *  from 11:00 yesterday on (item 2 of fx15-rest: the review's mutant R1 read
 *  the earliest start for the newest event and survived because every event
 *  was received in one minute, so the first and the last moment printed the
 *  same). Two moments a minute apart or more can differ in what the packet
 *  prints. */
const LINE_GAP_SECONDS = 60

export const workflowReadingFx14TidyDefiner = (reg: Registry<Fx14World>): void => {
  reg.define(/^the main lane's chapter summary "([^"]+)" and its newest bookmark "([^"]+)"$/, (w: Fx14World, chapter: unknown, bookmark: unknown) => {
    // Written at the next Given, once the recording's session exists.
    w.c14 = { chapter: String(chapter), bookmark: String(bookmark), ids: {} as never, label: '' }
  })

  reg.define(/^the workflow run "r7" labeled "(wclear)" of (3) subagents still open: (1) ended, "agent-a01", and (2) not yet ended: "agent-a02" labeled "(slow1)" and "agent-a03" labeled "(slow2)"$/, async (w: Fx14World, label: unknown, n: unknown, ended: unknown, pending: unknown, l2: unknown, l3: unknown) => {
    const c = w.c14!
    const events = recordedSession(CLEARING.version, CLEARING.file)
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const launch = workflowLaunchOf(events[launchAt]!['tool_name'], events[launchAt]!['tool_response'])!
    expect(launch.label, 'the client names the run').toBe(String(label))
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    const before = events.slice(0, clearAt)
    const started = before.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const stopped = before.filter((e) => e['hook_event_name'] === 'SubagentStop').map((e) => String(e['agent_id']))
    expect(started).toHaveLength(Number(n))
    expect(started.filter((id) => stopped.includes(id)), 'one ended before the /clear').toHaveLength(Number(ended))
    const open = started.filter((id) => !stopped.includes(id))
    expect(open).toHaveLength(Number(pending))
    expect(stopped).toEqual([started[0]])
    // The labels the client's own run journal gave them.
    expect(recordedLabelOf(started[1]!)).toBe(String(l2))
    expect(recordedLabelOf(started[2]!)).toBe(String(l3))
    c.ids = { 'agent-a01': started[0]!, 'agent-a02': started[1]!, 'agent-a03': started[2]! }
    c.label = String(label)
    Object.assign(w, { events, run: launch.run, launchSession: String(events[0]!['session_id']), notYetEnded: open })
    await openCaptureWorld(w)
    clientRunFilesBeside(w, CLEARING.version, CLEARING.file)
    const from = yesterdayLocal(11)
    for (let i = 0; i < clearAt; i++) replayRecordedSession(w, events, { lines: (l) => l === i, env: clockAt(from + i * LINE_GAP_SECONDS) })
    await drainStaging(w)
    const now = Date.now() / 1000
    await w.store!.insert(c.chapter, { metadata: { next_session: true, _cc_session_id: w.launchSession }, createdAt: now - 600 })
    await w.store!.insert(c.bookmark, { metadata: { kind: 'bookmark', _cc_session_id: w.launchSession }, createdAt: now - 300 })
  })

  reg.define(/^the journal last heard from any of the subagents of "r7" at the moment of the last event it received from one of them, and the client's latest event gives the status word "(running)" for it$/, (w: Fx14World, word: unknown) => {
    const c = w.c14!
    // The client's latest event before the /clear: the main agent's Stop
    // lists the run's task with the status word.
    const lastStop = w.events!.slice(0, w.events!.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')).reverse().find((e) => e['hook_event_name'] === 'Stop')!
    const tasks = lastStop['background_tasks'] as Array<Record<string, unknown>>
    expect(tasks.map((t) => [t['type'], t['status']])).toEqual([['workflow', String(word)]])
    // The newest moment of the store's own rows of the three subagents:
    // their rows and their registrations, read from the database.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const ids = Object.values(c.ids)
      const marks = ids.map(() => '?').join(', ')
      const rows = db.prepare(`SELECT MAX(created_at) AS at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IN (${marks})`).get(...ids) as { at: number | null }
      const regs = db.prepare(`SELECT MAX(MAX(started_at), COALESCE(MAX(resumed_at), 0)) AS at FROM session_registry WHERE agent_id IN (${marks})`).get(...ids) as { at: number | null }
      const heard = Math.max(rows.at ?? 0, regs.at ?? 0)
      expect(heard, 'the store holds a moment the run was heard from').toBeGreaterThan(0)
      // Heard at the last event of the run, not at its first: the lines are
      // a minute apart, so the two moments print differently.
      const first = db.prepare(`SELECT MIN(started_at) AS at FROM session_registry WHERE agent_id IN (${marks})`).get(...ids) as { at: number }
      expect(heard - first.at, 'the run was heard from over more than a minute after its first start').toBeGreaterThanOrEqual(LINE_GAP_SECONDS)
      c.heard = heard
    } finally { db.close() }
  })

  // ── the packet ────────────────────────────────────────────────────────
  const runLineOf = (w: Fx14World): string => {
    const lines = w.packet!.split('\n').filter((l) => l.includes(`"${w.run!}"`))
    expect(lines, 'one line names the run').toHaveLength(1)
    return lines[0]!
  }

  reg.define(/^the packet handed to the new session's agent carries the chapter summary first, the bookmark next, and after them a section on the runs still open naming "r7"$/, (w: Fx14World) => {
    const c = w.c14!
    const at = (s: string): number => w.packet!.indexOf(s)
    expect(at(c.chapter), 'the chapter summary is in the packet').toBeGreaterThanOrEqual(0)
    expect(at(c.bookmark), 'the bookmark is in the packet').toBeGreaterThan(at(c.chapter))
    expect(at(`Workflow run "${w.run!}"`), 'the section on the runs follows them').toBeGreaterThan(at(c.bookmark))
    expect(w.packet!.length).toBeLessThan(3000)
  })

  reg.define(/^the packet names "r7" with "(wclear)", (3) subagents, (1) ended, (2) not yet ended, and last heard from at the moment of the last event the journal received from one of them$/, (w: Fx14World, label: unknown, n: unknown, ended: unknown, pending: unknown) => {
    const line = runLineOf(w)
    expect(line).toContain(`(label "${String(label)}", the client's words)`)
    expect(line).toContain(`still open: ${String(n)} subagents, ${String(ended)} ended, ${String(pending)} not yet ended, 0 gave no stop; last heard from at ${dayAndTime(w.c14!.heard!)}.`)
  })

  reg.define(/^the packet says "agent-a02" and "agent-a03" are "not yet ended"$/, (w: Fx14World) => {
    const names = w.packet!.split('\n').filter((l) => l.includes('Not yet ended:'))
    expect(names, 'one line says which are not yet ended').toHaveLength(1)
    const ids = w.c14!.ids
    expect(names[0]).toContain(ids['agent-a02'])
    expect(names[0]).toContain(ids['agent-a03'])
    // The ended one is not on it (the count line says it is counted).
    expect(names[0]).not.toContain(ids['agent-a01'])
  })

  reg.define(/^the packet's section on the runs still open carries no "(running)"$/, (w: Fx14World, word: unknown) => {
    // The run's one line holds its counts and the pointers it names.
    const section = w.packet!.split('\n').filter((l) => l.includes(`"${w.run!}"`) && l.includes('Not yet ended:'))
    expect(section, 'the run\'s line carries its counts and its names').toHaveLength(1)
    expect(section.join('\n')).not.toContain(String(word))
  })

  reg.define(/^the packet carries no status word for "r7"$/, (w: Fx14World) => {
    // The client's status word of the recording is "running" and no other
    // word for the run's state stands in the line: its words are the count
    // and the moment.
    // step-lint: allow unearned-absence -- tests/mutants/fx15-rest.json row "fx15 D491: the packet's line of a run says its status is unknown" makes the line say "status unknown" and turns this red
    expect(runLineOf(w)).not.toMatch(/\bstatus\b|\bpaused\b|\bwaiting\b|\bcompleted\b/)
  })

  reg.define(/^the packet names "agent-a02" with "(slow1)" and "agent-a03" with "(slow2)" as pointers$/, (w: Fx14World, l2: unknown, l3: unknown) => {
    const ids = w.c14!.ids
    expect(w.packet).toContain(`Not yet ended: ${ids['agent-a02']} ("${String(l2)}", the client's words), ${ids['agent-a03']} ("${String(l3)}", the client's words).`)
  })

  reg.define(/^the packet counts (1) ended and names none of them, "agent-a01" among them$/, (w: Fx14World, ended: unknown) => {
    expect(runLineOf(w)).toContain(`, ${String(ended)} ended, `)
    expect(w.packet).not.toContain(w.c14!.ids['agent-a01'])
  })

  reg.define(/^the packet carries one line saying how to read a run and how to read one subagent's lane$/, (w: Fx14World) => {
    const read = w.packet!.split('\n').filter((l) => l === "Read a run: treecontext_export with run set to its id; one subagent's lane: treecontext_export with writer set to its id.")
    expect(read).toHaveLength(1)
  })
}
