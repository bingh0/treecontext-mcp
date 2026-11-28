/**
 * journal-workflow-continuity, unit fx14-return (debt round 6, 2026-11-28).
 *
 * D1360: how an Agent-tool subagent returns on Claude Code 2.1.332. In
 * agent-alone-across-clear its first stop (line 15) carries as its message
 * the literal text `SubagentHandback({message: "agentdone"})`, the client
 * then sends it back to hand back its report (its transcript's
 * "[handback-send-enforce]"), the hand-back's own events follow (16, 17) and
 * a second stop with no message (21). The hand-back is its summary, the text
 * of its first stop a row of its history. The Given and the When are the
 * fx13-clear file's (the world `f13`); this is the Then that reads the lane.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { sql } from './journal-workflow-continuity-ends.steps.js'
import { type Fx13ClearWorld } from './journal-workflow-continuity-fx13-clear.steps.js'

/** The recorded lines this Then reads. */
const L = { stop1: 15, handback: 17 } as const

export const workflowContinuityFx14ReturnDefiner = (reg: Registry<Fx13ClearWorld>): void => {
  reg.define(/^a reader of the store by plain SQL finds the one summary row of "a1" holding the report it handed back, and the text of its first stop kept in its lane as its history, not as its summary$/, (w: Fx13ClearWorld) => {
    const f = w.f13!
    const stop1 = f.events[L.stop1]!
    const handback = f.events[L.handback]!
    // The recording as the client sent it.
    expect(stop1).toMatchObject({ hook_event_name: 'SubagentStop', agent_id: f.a1, stop_hook_active: false })
    expect(handback).toMatchObject({ hook_event_name: 'PostToolUse', agent_id: f.a1, tool_name: 'SubagentHandback' })
    const said = String(stop1['last_assistant_message'])
    const report = String((handback['tool_input'] as Record<string, unknown>)['message'])
    expect(said).not.toBe(report)
    const lane = sql<{ content: string; kind: string | null }>(w,
      "SELECT content, json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid", f.a1)
    expect(lane.filter((r) => r.kind === 'subagent-summary').map((r) => r.content), `a1's lane: ${JSON.stringify(lane).slice(0, 600)}`).toEqual([report])
    expect(lane.filter((r) => r.content === said).map((r) => r.kind)).toEqual([null])
  })
}
