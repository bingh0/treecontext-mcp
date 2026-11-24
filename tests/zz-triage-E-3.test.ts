/**
 * Triage probe for Argon finding E-3, sequence A (beta.5 fix round 1): a session B
 * cleared from A while A's event waits beside the store. Argon says B's session end
 * (held-event.ts checks only [B], not A's /clear chain) lands ahead of A's waiting
 * event. Probe: B's start already waits behind A (session-start.ts doorWaitOf with the
 * beacon's predecessor), which marks B waiting, so B's end waits on B's own mark.
 * Recorded events (2.1.330 terminal-two-clears-with-subagents-running) through the
 * installed hooks; the write lock held by another process, as in session-start-outage.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DOOR_EVENT_KIND, SESSION_END_KIND, heldEventOfLine, readPendingLines, sessionsWaiting } from '../src/persistence/held-events.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { openWorkflow, lockWrites, unlock, drain, rowsOf, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })
const TWO = recordedSession('2.1.330', 'terminal-two-clears-with-subagents-running.ndjson')
const sid = (l: number): string => String(TWO[l]!['session_id'])
const fireTwo = (w: WorkflowOutageWorld, lines: (l: number) => boolean): ReturnType<typeof replayRecordedSession> => replayRecordedSession(w, TWO, { lines })

describe('E-3 probe: a /clear successor\'s session end while its predecessor\'s event waits', () => {
  it('B\'s start waits behind A and marks B, so B\'s session end (line 42) waits too and is replayed after A\'s event', async () => {
    const w = world()
    await openWorkflow(w, 2)
    fireTwo(w, (l) => l <= 18)
    await drain(w.dbPath!)
    await lockWrites(w)
    fireTwo(w, (l) => l === 19)
    const a = sid(0); const b = sid(28)
    await unlock(w)
    // The store takes writes again; the drain has not run. A's /clear end, B's start, B's end.
    fireTwo(w, (l) => l === 27 || l === 28)
    expect(sessionsWaiting(w.dbPath!, [b]), 'B marked by its own waiting start').toBe(true)
    fireTwo(w, (l) => l === 42)
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM held_events WHERE kind = ? AND session_id = ?', SESSION_END_KIND, b), 'B\'s end not landed ahead').toEqual([])
    expect(readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.sessionId === b).map((e) => e.kind)).toEqual([DOOR_EVENT_KIND, SESSION_END_KIND])
    await drain(w.dbPath!)
    const order = rowsOf(w.dbPath!, `SELECT session_id AS s, kind FROM held_events WHERE session_id IN (?, ?) AND (kind = ? OR (kind = ? AND json_extract(payload, '$.replayed_by') IN ('post-tool-use', 'session-start'))) ORDER BY id`, a, b, SESSION_END_KIND, DOOR_EVENT_KIND)
    expect(order.at(-1)).toEqual({ s: b, kind: SESSION_END_KIND })
  }, 240_000)
})
