/**
 * journal-workflow-continuity, unit fx18-import (debt round 8, 2026-11-28):
 * the read of an imported workflow run (D652's second scenario, D1482, as
 * built: D1525). The Given is unit fx18-fixture's (its steps file): the run
 * of workflow-main-agent-works-alongside (2.1.328) cut at line 33 in a
 * store of its own, exported with the library's export of a run, its
 * exporting world kept. Here this store is a fresh world; the file is
 * imported through the library's handoff import, and the agent's read is
 * the export tool's reply for the run, through the server. "s2" is a
 * subagent the exporting store holds not yet ended, by plain SQL (no stop,
 * no end); every count a Then holds is read from the exporting store by
 * plain SQL, never from the reply's own composer.
 */
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, type CaptureWorld } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { sql } from './journal-workflow-continuity-ends.steps.js'
import type { Fx18FixtureWorld } from './journal-workflow-continuity-fx18-fixture.steps.js'

interface Fx18ImportWorld extends Fx18FixtureWorld {
  f18i?: { reply: Record<string, unknown>; s2: string; lanes: Array<{ agent_id: string; stopped_at: number | null; ended: string | null }> }
}

/** The exporting store's lanes of the run, by plain SQL. */
const lanesOf = (wa: CaptureWorld, run: string): Array<{ agent_id: string; stopped_at: number | null; ended: string | null }> =>
  sql(wa, "SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ? AND agent_id != '' ORDER BY started_at", run)

const stateOf = (w: Fx18ImportWorld): Record<string, unknown> => {
  const s = w.f18i!.reply['imported_run_state'] as Record<string, unknown> | undefined
  expect(s, `the read carries no imported account of the run: ${JSON.stringify(w.f18i!.reply).slice(0, 400)}`).toBeDefined()
  return s!
}

export const workflowContinuityFx18ImportDefiner = (reg: Registry<Fx18ImportWorld>): void => {
  reg.define(/^it is imported into this store$/, async (w: Fx18ImportWorld) => {
    const x = w.f18!.exported!
    await openCaptureWorld(w)
    const r = await w.store!.importJson(readFileSync(x.file, 'utf8'), { label: 'run.json', handoff: { file: 'run.json', importer: 'me' }, fromFile: true } as never) as unknown as { importedCount: number }
    expect(r.importedCount, 'the run\'s rows landed').toBeGreaterThan(0)
    const lanes = lanesOf(x.exporter!, x.run)
    const live = lanes.filter((l) => l.stopped_at === null && l.ended === null)
    expect(live.length, 'the exporting store holds a subagent not yet ended').toBeGreaterThan(0)
    // The agent's read: the export tool's reply for the run, in this store.
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: x.run } }))
    w.f18i = { reply, s2: live[0]!.agent_id, lanes }
  })

  reg.define(/^an agent that reads the run "r1" sees that it was in progress when exported, marked as imported and as the exporter's account$/, (w: Fx18ImportWorld) => {
    const s = stateOf(w)
    const head = JSON.parse(readFileSync(w.f18!.exported!.file, 'utf8')) as Record<string, unknown>
    expect(s['when_exported']).toBe('in progress when exported')
    expect(s['marked']).toBe('imported')
    expect(s['account']).toBe("the exporter's")
    expect(s['held_by'], 'the account is the exporter\'s, as the file\'s head names it').toBe(head['exported_by'])
    expect(s['file']).toBe('run.json')
    expect(String(s['reads'])).toMatch(/^the account of the store that exported this run, as that store held it when it exported it: the file's claim, not checked here; this store does not read the run as open or closed here/)
    // Not read as going here: no closer named, no lane of its own, no read of this store's journal.
    expect((w.f18i!.reply['run_by'] as { closed_by: unknown }).closed_by).toBeNull()
    expect(w.f18i!.reply['lanes']).toBeUndefined()
    expect(w.f18i!.reply['run_read']).toBeUndefined()
  })

  reg.define(/^an agent that reads the run "r1" sees the count of its subagents as the exporter held it, with "s2" among those "not yet ended"$/, (w: Fx18ImportWorld) => {
    const s = stateOf(w)
    const { lanes, s2 } = w.f18i!
    const x = w.f18!.exported!
    const live = lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id)
    const summarized = new Set(sql<{ a: string }>(x.exporter!, "SELECT DISTINCT json_extract(metadata_json, '$._writer_agent_id') AS a FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'").map((r) => r.a))
    const counts = s['counts'] as Record<string, number>
    expect(counts['subagents'], 'every subagent the exporting store registered').toBe(lanes.length)
    expect(counts['not yet ended']).toBe(live.length)
    expect(counts['ended_with_a_summary']).toBe(lanes.filter((l) => summarized.has(l.agent_id) && l.stopped_at !== null).length)
    const named = s['not_yet_ended'] as Array<{ agent_id: string; outcome: string }>
    expect(named.map((n) => n.agent_id).sort()).toEqual([...live].sort())
    expect(named.find((n) => n.agent_id === s2)?.outcome).toBe('not yet ended')
    expect(String(s['counts_of'])).toMatch(/^the subagents the exporting store's journal saw start/)
  })

  reg.define(/^an agent that reads the run "r1" sees that "s2" has no summary$/, (w: Fx18ImportWorld) => {
    const s = stateOf(w)
    const { s2 } = w.f18i!
    const live = (s['counts'] as Record<string, number>)['not yet ended']!
    expect(String(s['no_summary'])).toBe(`the ${String(live)} subagents not yet ended when it was exported had left no summary of their current work, so none crossed with the run; the summaries that did cross are imported rows of this store, read by their pointer`)
    expect((s['not_yet_ended'] as Array<Record<string, unknown>>).find((n) => n['agent_id'] === s2)!['summary_pointer']).toBeUndefined()
    // Nor is one anywhere: not in the reply's rows, not in this store.
    const nodes = (w.f18i!.reply['nodes'] as Array<{ metadata?: Record<string, unknown> | null }> | undefined) ?? []
    expect(nodes.some((n) => n.metadata?.['kind'] === 'subagent-summary'), 'the summary that did cross is in the reply (not an empty one)').toBe(true)
    expect(nodes.filter((n) => n.metadata?.['kind'] === 'subagent-summary' && JSON.stringify(n.metadata).includes(s2))).toEqual([])
    expect(sql(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND instr(metadata_json, ?) > 0", s2)).toEqual([])
  })
}
