/**
 * Unit u46-summary-preview-workers (D1911): what a hit on Claude Code's
 * summary at a compaction shows. The sessions are recordings (the fixtures'
 * README), each replayed whole through the commands install writes and
 * drained by the production drain; every search goes through the server.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { recordedSession } from '../standins.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { previewOfSummary, summaryPart } from './journal-orchestration-fx20.steps.js'
import type { OrchestrationWorld } from './journal-orchestration.steps.js'

type Ev = Record<string, unknown>
type W = OrchestrationWorld & { fx20?: { events: Ev[]; file: string }; u46?: Array<{ nodeId: string; text: string }> }
type Entry = { nodeId: string; content: string; truncated?: boolean; window?: { before: Entry[]; after: Entry[] } }

const wordsOf = (text: string): string => text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x !== '').slice(0, 9).join(' ')
async function call(w: W, name: string, args: Ev): Promise<Ev> {
  if (!w.client) await mcpOver(w, { ccSessionId: w.sessionId! })
  return parseTool(await w.client!.callTool({ name, arguments: args }))
}

export function summaryPreviewSteps(reg: Registry<W>): void {
  reg.define(/^the recorded session "([^"]+)", in which Claude Code wrote its working notes and then the summary at (one compaction|two compactions)$/, (w: W, name$: unknown, n$: unknown) => {
    const [version, name] = String(name$).split('/')
    const events = recordedSession(version!, `${name!}.ndjson`)
    const sent = events.filter((e) => e['hook_event_name'] === 'PostCompact').map((e) => String(e['compact_summary']))
    expect(sent).toHaveLength(String(n$) === 'two compactions' ? 2 : 1)
    for (const s of sent) expect(summaryPart(s, 1_000).before, 'notes of some length').toBeGreaterThan(500)
    w.fx20 = { events, file: `${name!}.ndjson` }
  })
  reg.define(/^the orchestrator searching each summary's own words is shown the summary from its first words, how long the whole is and how much was left out before and after$/, async (w: W) => {
    const sent = w.fx20!.events.filter((e) => e['hook_event_name'] === 'PostCompact').map((e) => String(e['compact_summary']))
    const rows = rawAll<{ node_id: string; content: string }>(w, "SELECT node_id, content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'compaction-summary' ORDER BY created_at, rowid")
    w.u46 = rows.map((r) => ({ nodeId: r.node_id, text: decodeContent(r.content) }))
    expect(w.u46.map((r) => r.text)).toEqual(sent)
    for (const s of w.u46) {
      const opening = s.text.split('<summary>\n')[1]!.slice(0, 200)
      const hit = ((await call(w, 'treecontext_query', { query: wordsOf(opening), top_k: 20 }))['results'] as Entry[]).find((h) => h.nodeId === s.nodeId)
      expect(hit?.content.startsWith(opening), `the hit opens with ${JSON.stringify(hit?.content.slice(0, 60))}`).toBe(true)
      expect(hit!.content).toBe(previewOfSummary(s.text))
    }
  })
  reg.define(/^that summary beside another hit, in its conversation window, starts at the same words and counts what it left out$/, async (w: W) => {
    const prompts = w.fx20!.events.filter((e) => e['hook_event_name'] === 'UserPromptSubmit').map((e) => wordsOf(String(e['prompt']))).join(' ')
    const hits = (await call(w, 'treecontext_query', { query: prompts, top_k: 20, conversation_window: 10, metadata_filter: { role: 'user' } }))['results'] as Entry[]
    const beside = hits.flatMap((h) => [...h.window!.before, ...h.window!.after])
    for (const s of w.u46!) {
      const { part, before, after } = summaryPart(s.text, 700)
      const shown = beside.filter((e) => e.nodeId === s.nodeId)
      expect(shown.length, 'the summary stands beside a hit').toBeGreaterThan(0)
      for (const e of shown) expect([e.content, e.truncated]).toEqual([`${part}…[truncated ${before + after} chars: the ${before} before it, Claude Code's working notes, and ${after} after it]`, true])
    }
  })
  reg.define(/^an export by its id gives it whole, the notes with it$/, async (w: W) => {
    for (const s of w.u46!) {
      const nodes = (await call(w, 'treecontext_export', { node_id: s.nodeId }))['nodes'] as Entry[]
      expect(nodes.map((n) => n.content)).toEqual([s.text])
    }
  })
}
