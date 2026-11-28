/**
 * journal-workflows, unit fx17-workflows (debt round 7).
 *
 * - D494's outline, its lane Then (D1400, D401): `r10-unstopped-plus-turn-limited`
 *   (2.1.332). The subagent "a2" is told to run a bare `sleep 30`; the client
 *   refuses it with no event of the call's own, and the call and its "Blocked"
 *   words reach the journal only through the PostToolBatch of the subagent.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { type WorkflowsWorld, sql, agentReadsRunWhole, laneOfRead } from './journal-workflows.steps.js'

interface BatchCall { tool_name: string; tool_input: Record<string, unknown>; tool_response: unknown; tool_use_id: string }

export const workflowsFx17Definer = (reg: Registry<WorkflowsWorld>): void => {
  // ── D494's outline: the lane of the subagent refused its command ──
  reg.define(/^an agent that reads the lane of "(a2)" sees it hold one row, the command the client refused, with the client's words as its output, and no other row$/, async (w: WorkflowsWorld, a2: unknown) => {
    w.runRead ??= await agentReadsRunWhole(w, w.wf!.run)
    const id = w.named![String(a2)]!
    // What the client sent of the refused command: only the batch of the subagent carries it, with the client's words.
    const batches = w.wf!.events.filter((e) => e['hook_event_name'] === 'PostToolBatch' && e['agent_id'] === id)
    expect(batches, 'the subagent sent one batch').toHaveLength(1)
    const calls = batches[0]!['tool_calls'] as BatchCall[]
    expect(calls, 'the batch holds the one refused call').toHaveLength(1)
    const refused = calls[0]!
    const command = String(refused.tool_input['command'])
    expect(command).toBe('sleep 30')
    const clientWords = String(refused.tool_response)
    expect(clientWords).toMatch(/^<tool_use_error>Blocked: standalone sleep 30/)
    // The agent reads the lane through the journal's query, the lane named by its writer.
    const client = w.client ?? await mcpOver(w)
    const read = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'Tool Bash sleep Blocked', top_k: 20, scope: 'all', sort_by: 'chronological', metadata_filter: { _writer_agent_id: id } } }))
    const rows = (read['results'] ?? []) as Array<{ content: string; metadata: Record<string, unknown> }>
    expect(rows, 'the lane reads as one row').toHaveLength(1)
    expect(rows[0]!.metadata['tool_use_id'], 'the row is the refused call, by the client\'s id for it').toBe(refused.tool_use_id)
    expect(rows[0]!.content).toContain(`command:\n${command}\n`)
    expect(rows[0]!.content, 'the client\'s words are the row\'s output').toContain(`Output:\n${clientWords}`)
    // No other row: by plain SQL, every row under the subagent's id is that one.
    const all = sql<{ text: string }>(w, "SELECT CAST(content AS TEXT) AS text FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", id)
    expect(all.map((r) => r.text), 'no other row in the lane').toEqual([rows[0]!.content])
    // And the read of the run says the lane holds that one call.
    const entry = ((w.runRead!['run_read'] as { named: Array<Record<string, unknown>> }).named).find((x) => x['agent_id'] === id)!
    expect(entry['lane_holds']).toBe('its lane holds 1 tool call')
    expect(laneOfRead(w, String(a2)).agent_id).toBe(id)
  })
}
