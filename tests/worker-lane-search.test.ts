/**
 * Unit r1-outside-review-fixes, D1933: the call a search names for a worker's
 * lane (`search_lane`, D1928), made as given, reaches every entry of the lane:
 * what the worker wrote through its own server, its checkpoint, its report,
 * the message it was started with and its captured calls. The worker is
 * started by the real ticket door (`treecontext run`); the process it runs is
 * a stand-in (standins.ts), with Claude Code's hooks and without. Temp stores
 * only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mcpOver, parseTool, rawAll } from './journal/world.js'
import { drainStaging } from './journal/capture-harness.js'
import { runWorker, type WorkerSpec } from './journal/standins.js'
import { openGitWorld, type OrchestrationWorld } from './journal/steps/journal-orchestration.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const WORDS = 'okapi zebra quagga'
const NOTE = `${WORDS}: the note the worker decided on`
const CHECKPOINT = `${WORDS}: the checkpoint of the worker`
const CALLED = `${WORDS} in the output of a call`
const REPORT = 'okapi: the report of the worker'
const PROMPT = 'okapi zebra: write the table'
type Row = { id: string; text: string; lane: string; sid: string | null; tool: string | null; kind: string | null }

async function afterWorker(spec: Pick<WorkerSpec, 'plan'> & Partial<WorkerSpec>): Promise<{ w: OrchestrationWorld; lane: string; rows: Row[]; ask: (args: object) => Promise<Record<string, unknown>> }> {
  const w = { defer: (f: () => unknown) => { defers.push(f) }, facts: {}, legs: {} } as unknown as OrchestrationWorld
  await openGitWorld(w)
  const out = await runWorker(w, {
    spawner: 'wrapper', prompt: PROMPT,
    ticket: { run: 'r-docs', key: 'doctor-table', role: 'builder', parent: { id: w.sessionId!, cli: 'claude-code' } }, ...spec,
  }, 'laned')
  expect(out.exitCode, out.stderr).toBe(0)
  await drainStaging(w)
  const rows = rawAll<{ id: string; lane: string; m: string }>(w, 'SELECT node_id AS id, session_key AS lane, metadata_json AS m FROM nodes')
  const texts = new Map((await w.store!.query('okapi', { topK: 100 })).map((h) => [h.nodeId, h.content]))
  await mcpOver(w, { ccSessionId: w.sessionId!, projectDir: w.repo! })
  return {
    w, lane: out.sessionId!, ask: async (args) => parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: args as Record<string, unknown> })),
    rows: rows.filter((r) => texts.has(r.id)).map((r) => {
      const m = JSON.parse(r.m) as Record<string, string | undefined>
      return { id: r.id, text: texts.get(r.id)!, lane: r.lane, sid: m['session_id'] ?? null, tool: m['tool_name'] ?? null, kind: m['kind'] ?? null }
    }),
  }
}
const idsOf = (reply: Record<string, unknown>): string[] => (reply['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId).sort()

describe('the call named for a worker\'s lane finds the worker\'s own entries (D1933)', () => {
  const WORKERS: Array<[string, Pick<WorkerSpec, 'plan'> & Partial<WorkerSpec>, boolean]> = [
    ['with Claude Code\'s hooks', { plan: { first: {} }, claudeP: { toolNotes: [NOTE], tools: 1, toolText: CALLED, checkpoint: CHECKPOINT, final: REPORT } }, true],
    ['with no hooks', { plan: { first: { viaTools: true, texts: [NOTE], checkpoint: CHECKPOINT, print: REPORT } } }, false],
  ]
  for (const [what, spec, hooks] of WORKERS) {
    it(`a worker ${what}`, async () => {
      const { lane, rows, ask } = await afterWorker(spec)
      const inLane = rows.filter((r) => r.lane === lane)
      // What the lane holds, and that the key alone does not find all of it.
      const holding = (part: string): Row[] => inLane.filter((r) => r.text.includes(part))
      for (const part of [NOTE, CHECKPOINT, REPORT, PROMPT]) expect(holding(part).length, part).toBeGreaterThan(0)
      expect(holding(CALLED).filter((r) => r.tool === 'Bash')).toHaveLength(hooks ? 1 : 0)
      for (const part of [NOTE, CHECKPOINT, REPORT]) expect(holding(part).some((r) => r.sid === null), part).toBe(true)

      const named = (await ask({ query: WORDS }))['trails'] as { lanes: Array<Record<string, string>> }
      expect(named.lanes.map((l) => l['worker_session'])).toEqual([lane])
      const given = /^treecontext_query with scope "all" and metadata_filter (\{.*\})$/.exec(named.lanes[0]!['search_lane']!)![1]!
      const filter = JSON.parse(given) as Record<string, unknown>
      expect(filter).toEqual({ session_id: lane })
      const found = idsOf(await ask({ query: WORDS, scope: 'all', top_k: 20, metadata_filter: filter }))
      expect(found).toEqual(inLane.map((r) => r.id).sort())
      expect(found).toContain(named.lanes[0]!['best_entry'])
      // Another key beside it still counts.
      expect(idsOf(await ask({ query: WORDS, scope: 'all', top_k: 20, metadata_filter: { ...filter, kind: 'subagent-summary' } }))).toEqual(inLane.filter((r) => r.kind === 'subagent-summary').map((r) => r.id))
    }, 120_000)
  }

  it('any other session\'s id, a worker\'s client\'s own among them, is compared with the entries\' metadata as before', async () => {
    const { w, lane, ask } = await afterWorker({ plan: { first: {} }, claudeP: { toolNotes: [NOTE], tools: 1, toolText: CALLED, final: REPORT } })
    const main = w.sessionId!
    const captured = (await w.store!.insert(`${WORDS} of a captured entry`, { metadata: { session_id: main } })).nodeId
    const own = (await w.store!.insert(`${WORDS} of a note`, { metadata: { _cc_session_id: main } })).nodeId
    const nobody = (await w.store!.insert(`${WORDS} of a note that names a session`, { metadata: { session_id: 'worker-nobody' } })).nodeId
    const keys = new Map(rawAll<{ id: string; k: string | null }>(w, 'SELECT node_id AS id, session_key AS k FROM nodes').map((r) => [r.id, r.k]))
    expect([keys.get(captured), keys.get(own)], 'both stand in the session\'s lane').toEqual([main, main])
    const by = async (session: unknown): Promise<string[]> => idsOf(await ask({ query: WORDS, scope: 'all', top_k: 20, metadata_filter: { session_id: session } }))
    expect(await by(main)).toEqual([captured])
    expect(await by('worker-nobody')).toEqual([nobody])
    const client = (JSON.parse(rawAll<{ c: string }>(w, 'SELECT client_sessions AS c FROM session_registry WHERE session_id = ?', lane)[0]!.c) as Array<{ id: string }>)[0]!.id
    expect(client).not.toBe(lane)
    // Never read as a lane of its own: a note whose metadata names it is found, one that stands under it and does not is not.
    expect(await by(client)).toEqual([])
    const names = (await w.store!.insert(`${WORDS} of a note that names the client's session`, { metadata: { session_id: client } })).nodeId
    const under = (await w.store!.insert(`${WORDS} of a note written in the client's session`, { metadata: { _cc_session_id: client } })).nodeId
    expect(rawAll<{ id: string }>(w, 'SELECT node_id AS id FROM nodes WHERE session_key = ?', client).map((r) => r.id).sort()).toEqual([names, under].sort())
    expect(await by(client)).toEqual([names])
    expect(await by(7)).toEqual([])
  }, 120_000)
})
