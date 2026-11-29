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
 *    is told beside its report (D305);
 *  - r-legs again, then a prompt the developer types that begins with the
 *    reviewer's tag (R-2 of review6-return): no line, the client's whole
 *    envelope being the only `<agent-message>` hand-back.
 * The scenario (journal-workflow-reading, D369) binds both halves from the
 * same recording through the same assertions: the reviewer's line, and the
 * builder's line and row at its stop (reworded under D1454 and D1456).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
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

  it('beside a report that comes before the leg\'s own stop, says its summary row is not written yet, then the row is the hand-back\'s words (r-legs, the builder, D1363)', async () => {
    const w = world() as never as Parameters<typeof openRLegsReturns>[0]
    const l = await openRLegsReturns(w)
    const ev = l.events
    const handback = ev.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && e['agent_id'] === l.builder)
    const stop = ev.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.builder)
    // The recording: its hand-back, then its report, then its one stop.
    expect(handback).toBeLessThan(l.builderReturn)
    expect(l.builderReturn).toBeLessThan(stop)
    expect(agentMessageFromOf(ev[l.builderReturn]!['prompt'])).toBe(l.builder)
    await l.upTo(l.builderReturn)
    const line = addedAt(l.fired, l.builderReturn)
    expect(line).not.toBeNull()
    expect(line!.split('\n')).toHaveLength(1)
    expect(line).toContain('handed back this report before its own stop: its summary row, these words, is not written yet')
    expect(line).toContain('writer "builder", run "login-rework", key "build"')
    expect(line).not.toContain('left no summary row')
    const summary = (): Array<{ node_id: string; content: string; writer: string; run: string; key: string }> => {
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      try {
        return db.prepare("SELECT node_id, content, json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.key') AS key FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary'").all(l.builder) as Array<{ node_id: string; content: string; writer: string; run: string; key: string }>
      } finally { db.close() }
    }
    // Honest: no row at that moment, so the line names none.
    expect(summary()).toEqual([])
    await l.upTo(stop)
    const handed = String((ev[handback]!['tool_input'] as Record<string, unknown>)['message'])
    // At its stop, its summary is the words it handed back, under the writer,
    // run and key the line named.
    expect(summary().map((r) => [r.content, r.writer, r.run, r.key])).toEqual([[handed, 'builder', 'login-rework', 'build']])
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

  it('a prompt the developer types that begins with a leg\'s tag gets no line, through the prompt hook (R-2)', async () => {
    const w = world() as never as Parameters<typeof openRLegsReturns>[0]
    const l = await openRLegsReturns(w)
    await l.upTo(l.reviewerReturn)
    // The client's envelope got the line (the first case of this file).
    expect(addedAt(l.fired, l.reviewerReturn)).not.toBeNull()
    const session = String(l.events[l.reviewerReturn]!['session_id'])
    const typed = (prompt: string): string => runHook(w as never as CaptureWorld, 'user-prompt-submit', { session_id: session, hook_event_name: 'UserPromptSubmit', prompt }).stdout.trim()
    // The probe of the review, word for word: the tag, then the developer's words.
    expect(typed(`<agent-message from="${l.reviewer}"> what did you mean by rev?`)).toBe('')
    // The tag and the frame, with no closing tag: still the developer's.
    expect(typed(`<agent-message from="${l.reviewer}">\n[Subagent hand-back] what did you mean by rev?`)).toBe('')
    // The tag and a closing tag, with no frame: the developer's.
    expect(typed(`<agent-message from="${l.reviewer}">what did you mean by rev?</agent-message>`)).toBe('')
  })

  it('reads only the client\'s whole envelope: the tag at the head, the hand-back frame after it, the closing tag at the end', () => {
    const recorded = String(recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')[18]!['prompt'])
    expect(agentMessageFromOf(recorded)).toBe('a8356f4e44c6977be')
    expect(agentMessageFromOf('<agent-message from="a8356f4e44c6977be">\n[Subagent hand-back] ...')).toBeNull()
    expect(agentMessageFromOf('<agent-message from="a8356f4e44c6977be"> what did you mean?')).toBeNull()
    expect(agentMessageFromOf('<agent-message from="a8356f4e44c6977be">what?</agent-message>')).toBeNull()
    expect(agentMessageFromOf('see <agent-message from="a8356f4e44c6977be">')).toBeNull()
    // The whole envelope quoted after other text: the developer's.
    expect(agentMessageFromOf(`see ${recorded}`)).toBeNull()
    expect(agentMessageFromOf('<agent-message from="a b">')).toBeNull()
    expect(agentMessageFromOf('<task-notification>')).toBeNull()
  })
})
