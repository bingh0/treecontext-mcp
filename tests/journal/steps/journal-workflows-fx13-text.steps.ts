/**
 * journal-workflows, unit fx13-text-workflows (debt round 5): the scenarios
 * the owner's decisions reworded, bound from the recordings they name.
 *
 * - D493 (items 1.7, 2c.4, 3.3 B, D1277, D1278): `headless-remark-reply`
 *   (2.1.332, script `drive/scenarios/headless-remark-reply.py`): one
 *   workflow subagent "a1" that wrote "checking the login form." and then,
 *   as its last act, called StructuredOutput with verdict "CSRF token
 *   mismatch". Its transcript is the DERIVED file the fixtures' README names
 *   (the client's own rows of the remark and of the reply call, by
 *   `derive-remark-transcript.mjs`, lines taken out and nothing else).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { type WorkflowsWorld, recordedWorkflow, namedByLabel, replayUntilResult, sql } from './journal-workflows.steps.js'

const VERSION = '2.1.332'
const FILE = 'headless-remark-reply.ndjson'

/** The lane of the recorded subagent, as a reader of the store by plain SQL sees it: every row it wrote. */
const laneRows = (w: WorkflowsWorld): Array<{ id: string; kind: string | null; text: string; tool: string | null }> => sql(w,
  `SELECT node_id AS id, json_extract(metadata_json, '$.kind') AS kind, content AS text, json_extract(metadata_json, '$.tool_name') AS tool
     FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at, rowid`, w.named!['a1']!)

export const workflowsFx13TextDefiner = (reg: Registry<WorkflowsWorld>): void => {
  reg.define(/^a workflow subagent "(a1)" that wrote the remark "(checking the login form\.)" and then gave a structured reply$/, async (w: WorkflowsWorld, a1: unknown, remark: unknown) => {
    w.wf = recordedWorkflow(FILE, VERSION)
    w.named = namedByLabel(VERSION, w.wf, [String(a1)])
    const id = w.named[String(a1)]!
    // The recording: its one subagent made no call but its structured reply, and its stop carried no message.
    const mine = w.wf.events.filter((e) => e['agent_id'] === id)
    expect(mine.filter((e) => e['hook_event_name'] === 'PostToolUse').map((e) => e['tool_name'])).toEqual(['StructuredOutput'])
    const stop = mine.filter((e) => e['hook_event_name'] === 'SubagentStop')
    expect(stop).toHaveLength(1)
    expect(stop[0]!['last_assistant_message'], 'the stop carries no message: the remark is nowhere in the hook events').toBeUndefined()
    // The remark is in the subagent's own transcript (the derived file), before the call of its reply, and only there.
    const dir = join(RECORDED_HOOK_EVENTS, VERSION, 'run-files', FILE.replace(/\.ndjson$/, ''))
    const session = String(w.wf.events[0]!['session_id'])
    const transcript = readFileSync(join(dir, session, 'subagents', 'workflows', w.wf.run, `agent-${id}.jsonl`), 'utf8').split('\n').filter(Boolean)
      .map((l) => JSON.parse(l) as { type: string; message: { content: Array<{ type: string; text?: string; name?: string }> } })
    expect(transcript.map((r) => r.message.content.map((b) => b.type === 'text' ? b.text : b.name))).toEqual([[String(remark)], ['StructuredOutput']])
    // No event of the subagent carries it (the script's text names it, as the prompt the client was given).
    expect(JSON.stringify(mine).includes(String(remark)), 'no hook event of the subagent holds the remark').toBe(false)
    await openCaptureWorld(w)
    clientRunFilesBeside(w, VERSION, FILE)
  })

  reg.define(/^"a1" stops$/, async (w: WorkflowsWorld) => {
    // The stop (line 18) comes before the result's notification: the replay up to the result holds it.
    const stopLine = w.wf!.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(stopLine).toBeGreaterThan(w.wf!.launchLine)
    expect(stopLine).toBeLessThan(w.wf!.resultLine)
    replayUntilResult(w)
    await drainStaging(w)
  })

  reg.define(/^a reader of the store by plain SQL finds 1 summary row for "a1", holding the structured reply whole$/, (w: WorkflowsWorld) => {
    const summaries = laneRows(w).filter((r) => r.kind === 'subagent-summary')
    expect(summaries).toHaveLength(1)
    // As the script received it: the reply call's own input, byte for byte.
    const reply = w.wf!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === w.named!['a1'] && e['tool_name'] === 'StructuredOutput')!
    expect(summaries[0]!.text).toBe(JSON.stringify(reply['tool_input']))
    expect(summaries[0]!.text).toBe('{"verdict":"CSRF token mismatch"}')
  })

  reg.define(/^the reader finds the remark "(checking the login form\.)" in the lane of "a1" as a row of its history, apart from that summary row$/, (w: WorkflowsWorld, remark: unknown) => {
    const rows = laneRows(w)
    const summary = rows.filter((r) => r.kind === 'subagent-summary')
    const remarks = rows.filter((r) => r.kind === 'subagent-remarks')
    expect(remarks).toHaveLength(1)
    expect(remarks[0]!.text).toBe(String(remark))
    expect(remarks[0]!.id).not.toBe(summary[0]!.id)
    expect(summary[0]!.text).not.toContain(String(remark))
  })
}
