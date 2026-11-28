/**
 * D1361 (D369, D535): on Claude Code 2.1.332 a background Agent-tool
 * subagent's report reaches the main agent as an `<agent-message
 * from="<agent id>">` prompt, no task notification; the prompt hook tells a
 * briefed leg's pointer to its summary row beside it.
 *
 * From recordings only, replayed through the commands install wires:
 *  - r-legs (2.1.332): the reviewer leg (brief run "login-rework", key
 *    "review", made through this build's server from the recorded insert)
 *    stops at line 44 and its report arrives at 54: the line beside 54 names
 *    its summary row;
 *  - agent-alone-across-clear (2.1.332): a subagent with no brief: nothing
 *    is told beside its report (D305).
 * The scenario (journal-workflow-reading, D369) holds the same reviewer half;
 * it is held on its builder half (the report before the stop).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession } from './journal/standins.js'
import { fire } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { openRLegsReturns, addedAt, pointerNames } from './journal/steps/journal-workflow-reading-fx14-return.steps.js'
import { agentMessageFromOf } from '../src/door-tools.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

describe('the line beside an Agent-tool subagent\'s `<agent-message>` (D1361)', () => {
  it('names a briefed leg\'s summary row, its writer, run and key, beside its report (r-legs, the reviewer)', async () => {
    const w = world() as never as Parameters<typeof openRLegsReturns>[0]
    const l = await openRLegsReturns(w)
    const report = l.events[l.reviewerReturn]!
    expect(report).toMatchObject({ hook_event_name: 'UserPromptSubmit' })
    expect(agentMessageFromOf(report['prompt'])).toBe(l.reviewer)
    // Its stop before its report, in the recording.
    const stop = l.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.reviewer)
    expect(stop).toBeLessThan(l.reviewerReturn)
    await l.upTo(l.reviewerReturn - 1)
    expect(addedAt(l.fired, l.reviewerReturn)).toBeNull()
    await l.upTo(l.reviewerReturn)
    pointerNames(w, addedAt(l.fired, l.reviewerReturn), l.reviewer, 'reviewer', 'review')
  })

  it('tells nothing beside the report of a subagent with no brief (agent-alone-across-clear)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const ev = recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
    const at = ev.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && agentMessageFromOf(e['prompt']) !== null)
    expect(agentMessageFromOf(ev[at]!['prompt'])).toBe(String(ev[4]!['agent_id']))
    fire(w, ev, 0, at - 1, 5_000_000)
    await drainStaging(w)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      // The subagent is registered, with no leg facts.
      expect(db.prepare('SELECT run_key FROM session_registry WHERE agent_id = ?').all(String(ev[4]!['agent_id']))).toEqual([{ run_key: null }])
    } finally { db.close() }
    // Its report's prompt: nothing on the hook's stdout.
    expect(fire(w, ev, at, at, 5_000_000 + at).join('').trim()).toBe('')
  })

  it('reads only the client\'s head: a prompt that quotes it after other text is none', () => {
    expect(agentMessageFromOf('<agent-message from="a8356f4e44c6977be">\n[Subagent hand-back] ...')).toBe('a8356f4e44c6977be')
    expect(agentMessageFromOf('see <agent-message from="a8356f4e44c6977be">')).toBeNull()
    expect(agentMessageFromOf('<agent-message from="a b">')).toBeNull()
    expect(agentMessageFromOf('<task-notification>')).toBeNull()
  })
})
