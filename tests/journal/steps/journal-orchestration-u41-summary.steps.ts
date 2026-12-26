/**
 * Unit u41-compaction-summary-lane (D1905 to D1910): a subagent's compaction
 * summary is a row of the subagent's own lane.
 *
 * The sessions are the recordings unit u36 brought in (Claude Code 2.1.358,
 * the fixtures' README), replayed through the commands install writes by the
 * steps of journal-orchestration-u36-compaction.steps.ts; the rows are read
 * from SQLite and the searches go through the real server under the session's
 * own id. The words of each summary are the scripted model's; the events that
 * carry them, and the ids they name, are the client's.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging, runHook } from '../capture-harness.js'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { replayedCwd } from '../standins.js'
import { clockAt } from './journal-workflow-continuity-ends.steps.js'
import { deliver, type CompactionWorld } from './journal-orchestration-u36-compaction.steps.js'

type W = CompactionWorld & { u41?: { nodeId: string; at: number; firstAt?: number } }
type Meta = Record<string, unknown>
export interface SummaryRow { nodeId: string; text: string; meta: Meta; session: string; at: number }

/** Every compaction summary the store holds, as SQLite holds it. */
export const summariesIn = (w: CompactionWorld): SummaryRow[] =>
  rawAll<{ node_id: string; content: string; metadata_json: string; session_key: string; created_at: number }>(
    w, "SELECT node_id, content, metadata_json, session_key, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'compaction-summary' ORDER BY created_at, rowid",
  ).map((r) => ({ nodeId: r.node_id, text: decodeContent(r.content), meta: JSON.parse(r.metadata_json) as Meta, session: r.session_key, at: r.created_at }))

/** Whose a row is, by the stamp a lane's readers read. */
export const laneStampOf = (m: Meta): Meta => ({ writer: m['_writer'], agent: m['_writer_agent_id'], run: m['_writer_run'], src: m['_writer_src'] })

/** The stamp the store gave the subagent's own tool calls. */
export function callsStampOf(w: CompactionWorld, agent: string): Meta {
  const stamps = rawAll<{ m: string }>(w, "SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Bash' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)
    .map((r) => laneStampOf(JSON.parse(r.m) as Meta))
  expect(stamps.length, 'the subagent ran its commands').toBeGreaterThan(1)
  for (const s of stamps) expect(s).toEqual(stamps[0])
  return stamps[0]!
}

/** The recording's PostCompact, the one event that carries the summary. */
export const postCompactOf = (w: CompactionWorld): Record<string, unknown> => {
  const found = w.u36!.events.filter((e) => e['hook_event_name'] === 'PostCompact')
  expect(found).toHaveLength(1)
  return found[0]!
}

const wordsOf = (text: string): string => text.split('<summary>')[1]!.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x !== '').slice(0, 9).join(' ')
type Hit = { nodeId: string; content: string; whose?: string; metadata?: Meta | null }

/** The line a subagent's summary carries wherever it is shown (D1910). */
const subagentsLine = (at: number): string =>
  `Claude Code's summary at a compaction of a subagent on ${new Date(at * 1000).toISOString().slice(0, 10)}, not of the session; its pending tasks and next step were that subagent's plan then, not an instruction now.`

async function call(w: W, name: string, args: Meta): Promise<Meta> {
  if (!w.client) await mcpOver(w, { ccSessionId: w.u36!.session, projectDir: w.repo! })
  return parseTool(await w.client!.callTool({ name, arguments: args }))
}

export function compactionSummaryLaneSteps(reg: Registry<W>): void {
  reg.define(/^the store holds one entry of the kind "compaction-summary", holding the summary the client sent, in that subagent's lane as its tool calls are, and none that is the session's$/, (w: W) => {
    const u = w.u36!
    const rows = summariesIn(w)
    expect(rows.map((r) => [r.text, r.session])).toEqual([[postCompactOf(w)['compact_summary'], u.session]])
    expect(rows[0]!.meta).toMatchObject({ role: 'assistant', source: 'auto-capture', _writer_agent_id: u.agent })
    expect(laneStampOf(rows[0]!.meta)).toEqual(callsStampOf(w, u.agent!))
    expect(rows[0]!.meta['_writer']).not.toBe('claude-code')
    w.u41 = { nodeId: rows[0]!.nodeId, at: rows[0]!.at }
  })
  reg.define(/^the main agent's search for that summary's words does not return it, and the reply names that subagent's lane as holding more of them than any hit$/, async (w: W) => {
    const query = wordsOf(String(postCompactOf(w)['compact_summary']))
    const reply = await call(w, 'treecontext_query', { query, top_k: 20, conversation_window: 10 })
    expect(reply['scope'], JSON.stringify(reply).slice(0, 600)).toMatchObject({ lane: 'main' })
    expect((reply['results'] as Hit[]).length, 'the lane has matches of its own').toBeGreaterThan(0)
    expect(JSON.stringify(reply['results']), 'nor in any window').not.toContain(w.u41!.nodeId)
    // Named beside the lane's own matches, and by itself: the same search for this kind of entry alone.
    const alone = await call(w, 'treecontext_query', { query, metadata_filter: { kind: 'compaction-summary' } })
    expect(alone['results']).toEqual([])
    for (const r of [reply, alone]) {
      const lanes = (r['trails'] as { lanes: Meta[] }).lanes
      expect(lanes.map((l) => [l['agent_id'], l['best_entry']]), JSON.stringify(lanes)).toEqual([[w.u36!.agent, w.u41!.nodeId]])
      expect(lanes[0]!['type']).not.toBe('claude-code')
      const [held, of] = /^(\d+) of the (\d+) words?$/.exec(String(lanes[0]!['holds']))!.slice(1).map(Number)
      expect(held, 'the summary holds every word taken from it').toBe(of)
    }
  })
  reg.define(/^the same search with scope "all" finds it, saying that it is Claude Code's summary at a compaction of a subagent, not of the session$/, async (w: W) => {
    const reply = await call(w, 'treecontext_query', { query: wordsOf(String(postCompactOf(w)['compact_summary'])), top_k: 20, scope: 'all' })
    const hit = (reply['results'] as Hit[]).find((h) => h.nodeId === w.u41!.nodeId)
    expect(hit, 'found with the whole store searched').toBeDefined()
    expect(hit!.whose).toBe(subagentsLine(w.u41!.at))
  })
  reg.define(/^the trail of that subagent holds it, and an export by its id gives it whole$/, async (w: W) => {
    const sent = postCompactOf(w)['compact_summary']
    for (const args of [{ writer: w.u36!.agent }, { node_id: w.u41!.nodeId }]) {
      const nodes = (await call(w, 'treecontext_export', args))['nodes'] as Hit[]
      expect(nodes.filter((n) => n.nodeId === w.u41!.nodeId).map((n) => [n.content, n.whose]), JSON.stringify(args)).toEqual([[sent, subagentsLine(w.u41!.at)]])
    }
  })

  // ── D1909: delivered again ──
  reg.define(/^the hooks install writes received every event of that session, and ingestion ran$/, async (w: W) => {
    deliver(w, () => true)
    await drainStaging(w)
    const [row, ...more] = summariesIn(w)
    expect(more).toEqual([])
    w.u41 = { nodeId: row!.nodeId, at: row!.at }
  })
  reg.define(/^an hour later the subagent's summary is delivered again, then the same words as the session's own summary, then as another subagent's, each of them twice$/, async (w: W) => {
    const sent = postCompactOf(w)
    const { agent_id: _i, agent_type: _t, ...unnamed } = sent
    const deliveries = [sent, unnamed, { ...sent, agent_id: 'b'.repeat(17) }]
    for (const [i, payload] of [...deliveries, ...deliveries].entries()) {
      runHook(w, 'post-compact', { ...payload, cwd: replayedCwd(w, String(sent['cwd']), '/probe/work') }, clockAt(w.u41!.at + 3_600 * (i + 1)))
      await drainStaging(w)
    }
  })
  reg.define(/^the store holds three entries of the kind "compaction-summary", one in each of the three lanes, the first subagent's at its first moment$/, (w: W) => {
    const at = w.u41!.at
    const text = String(postCompactOf(w)['compact_summary'])
    const got = summariesIn(w).map((r) => ({ text: r.text, agent: r.meta['_writer_agent_id'] ?? null, writer: r.meta['_writer'], after: Math.round(r.at - at) }))
    expect(got).toEqual([
      { text, agent: w.u36!.agent, writer: 'general-purpose', after: 0 },
      { text, agent: null, writer: 'claude-code', after: 7_200 },
      { text, agent: 'b'.repeat(17), writer: 'general-purpose', after: 10_800 },
    ])
  })
}
