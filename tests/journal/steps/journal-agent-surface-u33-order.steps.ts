/**
 * Unit u33-tool-words, D1872: an order by time puts the strongest matches in
 * order and chooses none of them (D56), and the agent is told to name the
 * period. The skill's own line for the question is read and called as
 * written, so the scenario fails when the line promises what it does not
 * give. The calls go through the real server over a real store.
 */
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { SKILL_REFERENCE_BODY } from '../../../src/server/instructions.js'
import { mcpOver, openLiveStore, parseTool } from '../world.js'
import type { AgentSurfaceWorld } from './journal-agent-surface.steps.js'

interface Order { word: string; old: string[]; recent: string; found?: string[] }
type W = AgentSurfaceWorld & { u33Order?: Order }

const DAY = 86_400
const now = (): number => Math.floor(Date.now() / 1000)

async function search(w: W, args: Record<string, unknown>): Promise<void> {
  const reply = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { top_k: 3, conversation_window: 0, ...args } }))
  w.u33Order!.found = (reply['results'] as Array<{ nodeId: string }>).map((r) => r.nodeId)
}

/** The arguments the skill's line for `question` gives, its one `<...>`
 *  filled with `after`; every argument the line names is taken, and nothing
 *  else is added. */
function argumentsTheSkillGives(question: string, after: number): Record<string, unknown> {
  const line = SKILL_REFERENCE_BODY.split('\n').find((l) => l.startsWith(`- "${question}" \u2192 `))
  expect(line, `the skill has no line for "${question}"`).toBeDefined()
  const given = line!.slice(line!.indexOf('\u2192') + 1).split(' + ').map((x) => x.trim())
  return Object.fromEntries(given.map((g) => {
    const m = /^(\w+): (?:"(\w+)"|\{ (\w+): <\w+> \})$/.exec(g)
    expect(m, `not an argument this step can read: ${g}`).not.toBeNull()
    return [m![1]!, m![2] ?? { [m![3]!]: after }]
  }))
}

export function orderByTimeSteps(reg: Registry<W>): void {
  reg.define(/^a journal whose three strongest matches for "(\w+)" are thirty days old, and one weaker match written two hours ago$/, async (w: W, word: unknown) => {
    await openLiveStore(w)
    const x = String(word)
    const old: string[] = []
    for (const n of ['one', 'two', 'three']) old.push((await w.store!.insert(`${x} ${x} ${n}`)).nodeId)
    const recent = (await w.store!.insert(`the enclosure drawing went to the shop with the bolt pattern for the ${x} and a list of every part still to order`)).nodeId
    const db = new DatabaseSync(w.dbPath!)
    try {
      const at = db.prepare('UPDATE nodes SET created_at = ? WHERE node_id = ?')
      old.forEach((id, i) => at.run(now() - 30 * DAY + i, id))
      at.run(now() - 7200, recent)
    } finally { db.close() }
    w.u33Order = { word: x, old, recent }
    await mcpOver(w)
    // The control: asked for all four, the search finds the newer one, last.
    await search(w, { query: x, top_k: 4, recency_weight: 0 })
    expect(w.u33Order.found!.at(-1), 'the newer entry is the weakest match').toBe(recent)
    expect(w.u33Order.found).toHaveLength(4)
  })
  reg.define(/^the agent searches it for three entries, newest first$/, async (w: W) => {
    await search(w, { query: w.u33Order!.word, sort_by: 'reverse_chronological' })
  })
  reg.define(/^the reply holds the three old entries and not the newer one$/, (w: W) => {
    expect(w.u33Order!.found).toEqual([...w.u33Order!.old].reverse())
  })
  reg.define(/^the agent searches it as the reference skill says for "([^"]+)", for the last day$/, async (w: W, question: unknown) => {
    await search(w, { query: w.u33Order!.word, ...argumentsTheSkillGives(String(question), now() - DAY) })
  })
  reg.define(/^the reply holds the entry written two hours ago alone$/, (w: W) => {
    expect(w.u33Order!.found).toEqual([w.u33Order!.recent])
  })
  reg.define(/^the skill says, ahead of that line, that the period is chosen by time_range and that the order alone can miss a newer, weaker match$/, () => {
    const at = SKILL_REFERENCE_BODY.indexOf('\n## Temporal queries\n')
    const ahead = SKILL_REFERENCE_BODY.slice(at, SKILL_REFERENCE_BODY.indexOf('\n- "what was I working on recently"', at)).replace(/\s+/g, ' ')
    expect(ahead).toMatch(/time_range chooses the period a search looks in\./)
    expect(ahead).toMatch(/sort_by only puts the top_k strongest matches in order of time: alone, it can miss a newer, weaker match\.$/)
  })
  reg.define(/^the query tool's description of the order says that a newer, weaker match may be missing, and to name the period for a period$/, async (w: W) => {
    const tool = (await w.client!.listTools()).tools.find((t) => t.name === 'treecontext_query')!
    const said = (tool.inputSchema.properties!['sort_by'] as { description: string }).description
    expect(said).toMatch(/the top_k strongest matches/)
    expect(said).toMatch(/a newer, weaker match may be missing/)
    expect(said).toMatch(/for a period, use time_range/)
  })
}
