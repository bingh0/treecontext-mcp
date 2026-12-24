/**
 * The session-start packet at its worst (D630, D643, the client's 10,000
 * characters on one hook's added context): every line that never gives way
 * at once, each at its longest the code lets it be, beside a chapter
 * summary and a bookmark that a /clear's packet always carries (each as
 * its preview with its id). Measured
 * through the real session-start hook of the /clear recorded in
 * terminal-clear-stop-restart (2.1.327), the start whose packet carries the
 * chapter and the bookmark whole.
 *
 * The store's state is written here as the store holds it (the findings of
 * the field check, launches the client stopped listing, runs completed
 * late, the upgrade pass's report over runs recorded "unnamed", their open rows with a label longer than the line quotes, a long
 * chapter summary and bookmark); the sessions and their starts are the
 * recording's. The briefs no longer handed out (D532) are not written:
 * their lines are bounded at 1,500 characters by the packet's own rule,
 * and that much is added to the measure.
 */
import { afterEach, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { noteSighting, ASSUMPTION_IDS } from '../src/field-check.js'
import { markRunLate } from '../src/persistence/outage.js'
import { HOOK_CONTEXT_CAP } from '../src/first-moment.js'
import { RUN_BY_PASS_REPORT_KEY, runByPassLine } from '../src/persistence/run-by-names.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const STALE_BRIEFS_MOST = 1500

it.each([
  ['chapter summary', 'Chapter summary', undefined],
  // D1788: the longest label, a kind word cut to its 32 code points, each
  // two units of the string the packet is measured in.
  ['resume pointer of the longest kind word', `Resume pointer (${'\u{1F600}'.repeat(32)})`, '\u{1F600}'.repeat(80)],
])('the worst /clear packet stays under the client\'s cap with the %s and the bookmark whole', async (_name, opening, kind) => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
  const named = (event: string, extra: (e: Record<string, unknown>) => boolean = () => true): number => events.findIndex((e) => e['hook_event_name'] === event && extra(e))
  const startup = named('SessionStart', (e) => e['source'] === 'startup')
  const clear = named('SessionStart', (e) => e['source'] === 'clear')
  const end = named('SessionEnd', (e) => e['reason'] === 'clear')
  const before = String(events[startup]!['session_id'])
  replayRecordedSession(w, events, { lines: (l) => l === startup || l === named('UserPromptSubmit') })
  const now = Date.now() / 1000
  const chapter = `chapter: ${'the login form is wired and its submit handler validates; next the session expiry. '.repeat(30)}`.slice(0, 2400)
  const bookmark = `bookmark: ${'at the submit handler, the expiry test failing on the refresh path; '.repeat(10)}`.slice(0, 600)
  await w.store!.insert(chapter, { metadata: { next_session: true, session_id: before, ...(kind ? { kind } : {}) } })
  await w.store!.insert(bookmark, { metadata: { kind: 'bookmark', session_id: before } })
  const db = new DatabaseSync(w.dbPath!)
  try {
    for (const id of ASSUMPTION_IDS) noteSighting(db as never, { id, at: now - 60, version: '2.1.327' })
    const label = 'l'.repeat(300)
    for (let i = 0; i < 9; i++) {
      const run = `wf_${String(i).padStart(4, '0')}${'x'.repeat(120)}`
      await w.store!.openRun({ run, at: now - 600 + i, stamped: { label, _cc_session_id: before } })
      const late = i >= 6
      db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at, ended_at, unlisted_at, unlisted_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(`t${i}`, run, before, now - 600 + i, late ? now - 300 : null, late ? null : now - 120, late ? null : 'stop')
      if (late) markRunLate(db as never, { run, session: before, resultAt: now - 300, recordedAt: now - 100 })
    }
    // D541, D548: the upgrade's pass over runs recorded "unnamed", told at
    // the first start after it, at its longest (counts of five digits).
    db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(RUN_BY_PASS_REPORT_KEY, JSON.stringify({ runs: 199_998, named: 99_999, unsettled: 99_999, at: now - 30 }))
  } finally { db.close() }
  const fired = replayRecordedSession(w, events, { lines: (l) => l === end || l === clear })
  const out = fired.find((f) => f.line === clear)!.stdout.join('').trim()
  const packet = (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
  const lines = packet.split('\n')
  const late = lines.filter((l) => l.startsWith('The record of workflow run '))
  const stopped = lines.filter((l) => / stopped unfinished: /.test(l))
  const findings = lines.filter((l) => /looks broken|appears to hold more than one task notification/.test(l))
  const pass = lines.filter((l) => l.includes('an earlier version recorded with no name'))
  expect(pass).toEqual([runByPassLine({ named: 99_999, unsettled: 99_999 })])
  // every kind is there, at its most, and the chapter and bookmark whole
  expect(findings).toHaveLength(ASSUMPTION_IDS.length)
  expect(stopped).toHaveLength(5)
  expect(late).toHaveLength(2)
  // the chapter summary's and the bookmark's own lines, as the packet gives
  // them (each its preview and its id), none given way
  expect(lines[0]!.startsWith(`${opening}, `) && lines[0]!.includes(chapter.slice(0, 200))).toBe(true)
  expect(lines.some((l) => l.startsWith('Bookmark, '))).toBe(true)
  const measured = packet.length + STALE_BRIEFS_MOST
  console.log(`worst /clear packet: ${packet.length} characters (findings ${findings.join('\n').length}, upgrade pass ${pass.join('\n').length}, stopped ${stopped.join('\n').length}, late ${late.join('\n').length}), ${measured} with the stale briefs at ${STALE_BRIEFS_MOST}`)
  expect(measured).toBeLessThan(HOOK_CONTEXT_CAP)
}, 120_000)
