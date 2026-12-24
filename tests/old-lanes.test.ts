import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../src/server/server.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { registerSubagentLeg } from '../src/persistence/leg-registry.js'
import { SCHEMA_HEAD } from '../src/persistence/schema-head.js'
import { endingOf, lanesOfRun, outcomeCounts, OUTCOME_LIVE, OUTCOME_NO_END } from '../src/subagent-endings.js'
import { countLine, laneList } from '../src/search-aside.js'
import { readRunCensus, laneOutcomeOf } from '../src/workflow-run-census.js'
import { runReadOf, runStateFactsOf, runStateFactsFrom } from '../src/run-read.js'
import { runStateText } from '../src/run-export.js'
import { composeRunsSection } from '../src/packet-runs.js'
import { workflowResultLine } from '../src/workflow-result-line.js'

/**
 * D1780, D1781: a subagent lane from before 0.1.0-beta.5 with no end on
 * record, the one rule and each reader of it.
 */

const WHERE: GitSelf = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
const dirs: string[] = []
const closers: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const c of closers.splice(0)) await c()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function world(): Promise<{ store: FlatStore; raw: DatabaseSync; file: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-old-lanes-'))
  dirs.push(dir)
  const file = join(dir, 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, retentionInterval: 1_000_000 })
  const raw = new DatabaseSync(file)
  closers.push(async () => { raw.close(); await store.close() })
  return { store, raw, file }
}

/** As an earlier build left them: no `started_schema` on the session's rows. */
function unstamp(raw: DatabaseSync, session: string, agent?: string): void {
  raw.prepare(`UPDATE session_registry SET started_schema = NULL WHERE session_id = ?${agent === undefined ? '' : ' AND agent_id = ?'}`)
    .run(...(agent === undefined ? [session] : [session, agent]))
}
function earlierBuild(raw: DatabaseSync, session: string, at: number, agents: string[]): void {
  registerSelf(raw as never, session, WHERE, at)
  agents.forEach((a, i) => registerSubagent(raw as never, session, a, 'general-purpose', WHERE, at + 1 + i))
  unstamp(raw, session)
}
const outcomes = (store: FlatStore): Record<string, string> => Object.fromEntries(store.subagentLanes().map((l) => [l.agent_id, l.outcome]))
const stampOf = (raw: DatabaseSync, agent: string): unknown => (raw.prepare('SELECT started_schema AS s FROM session_registry WHERE agent_id = ?').get(agent) as { s: unknown }).s

describe('which lanes are from before beta.5 (D1780, D1781)', () => {
  it('no stamped session at all: an unstamped lane is old, one registered today is not', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['a1'])
    registerSubagent(raw as never, 'old', 'a2', 'general-purpose', WHERE, 200)
    expect(outcomes(store)).toEqual({ a1: OUTCOME_NO_END, a2: OUTCOME_LIVE })
    expect(stampOf(raw, 'a2')).toBe(SCHEMA_HEAD)
  })

  it('the lane\'s start against the first stamped session: before it old, after it not', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['before'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    registerSelf(raw as never, 'later', WHERE, 3000)
    // A beta.5 subagent: no stamp of its own, started after the first stamped session.
    registerSubagent(raw as never, 'new', 'beta5', 'general-purpose', WHERE, 2000)
    unstamp(raw, 'new', 'beta5')
    expect(outcomes(store)).toEqual({ before: OUTCOME_NO_END, beta5: OUTCOME_LIVE })
  })

  it('a leg\'s first registration is stamped; no later one stamps an earlier build\'s row', async () => {
    const { raw } = await world()
    registerSelf(raw as never, 's', WHERE, 100)
    registerSubagentLeg(raw as never, { sessionId: 's', agentId: 'leg', role: 'builder' }, {}, { at: 101, where: WHERE })
    expect(stampOf(raw, 'leg')).toBe(SCHEMA_HEAD)
    earlierBuild(raw, 'old', 10, ['a1', 'a2'])
    registerSubagent(raw as never, 'old', 'a1', 'general-purpose', WHERE, 200)
    registerSubagentLeg(raw as never, { sessionId: 'old', agentId: 'a2', role: 'builder' }, {}, { at: 201, where: WHERE })
    expect([stampOf(raw, 'a1'), stampOf(raw, 'a2')]).toEqual([null, null])
  })

  it('a lane seen at work since is never labelled: resumed, a captured row, a staged event; an older row does not count', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['resumed', 'captured', 'staged', 'quiet', 'summed'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    raw.prepare("UPDATE session_registry SET resumed_at = 500 WHERE agent_id = 'resumed'").run()
    const row = (agent: string, at: number, extra: Record<string, unknown> = {}): Promise<unknown> => store.insert(`call of ${agent} at ${at}`, {
      createdAt: at, sourceLabel: 'auto-capture',
      metadata: { session_id: 'old', source: 'auto-capture', tool_name: 'Bash', _writer_agent_id: agent, ...extra },
    })
    await row('captured', 1500)
    await row('quiet', 500)
    await row('summed', 1500, { kind: 'subagent-summary' })
    raw.prepare("INSERT INTO staging (session_id, role, content, tool_name, timestamp, agent_id) VALUES ('old', 'tool_result', 'x', 'Bash', 1500, 'staged')").run()
    expect(outcomes(store)).toEqual({ resumed: OUTCOME_LIVE, captured: OUTCOME_LIVE, staged: OUTCOME_LIVE, quiet: OUTCOME_NO_END, summed: OUTCOME_NO_END })
  })

  it('a lane carried across a /clear is seen at work under the session that continues it', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['carried'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    raw.prepare("UPDATE session_registry SET carried_by = 'new' WHERE agent_id = 'carried'").run()
    raw.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:new', ?)").run(JSON.stringify('old'))
    expect(outcomes(store)).toEqual({ carried: OUTCOME_NO_END })
    await store.insert('call after the /clear', {
      createdAt: 1500, sourceLabel: 'auto-capture',
      metadata: { session_id: 'new', source: 'auto-capture', tool_name: 'Bash', _writer_agent_id: 'carried' },
    })
    expect(outcomes(store)).toEqual({ carried: OUTCOME_LIVE })
  })

  it('a lane with an end on record reads by it, and reading writes nothing', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['stopped', 'gone', 'open'])
    raw.prepare("UPDATE session_registry SET stopped_at = 500 WHERE agent_id = 'stopped'").run()
    raw.prepare("UPDATE session_registry SET ended = 'no-stop', noticed_at = 500 WHERE agent_id = 'gone'").run()
    const before = JSON.stringify(raw.prepare('SELECT * FROM session_registry ORDER BY agent_id').all())
    expect(outcomes(store)).toEqual({ stopped: 'stopped leaving no summary', gone: 'ended without a stop event', open: OUTCOME_NO_END })
    expect(endingOf(raw as never, 'old', 'open')!.outcome).toBe(OUTCOME_NO_END)
    expect(JSON.stringify(raw.prepare('SELECT * FROM session_registry ORDER BY agent_id').all())).toBe(before)
  })
})

describe('the readers of an old lane (D1780)', () => {
  it('the count line counts them apart and the list narrows to them', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['a1', 'a2'])
    registerSubagent(raw as never, 'old', 'a3', 'general-purpose', WHERE, 200)
    const lanes = store.subagentLanes()
    expect(countLine(lanes)).toContain('3 subagent lanes have no summary, 1 of them not yet ended and 2 with no end recorded, from before 0.1.0-beta.5; list them')
    const list = (outcome: string): string[] => (laneList(lanes, { outcome }, () => ({ run: null, lanes: new Map() }), () => new Map())['lanes'] as Array<{ agent_id: string }>).map((l) => l.agent_id)
    expect(list(OUTCOME_NO_END)).toEqual(['a1', 'a2'])
    expect(list(OUTCOME_LIVE)).toEqual(['a3'])
  })

  it('the tool takes the reading as a value of its outcome filter', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['a1'])
    registerSubagent(raw as never, 'old', 'a2', 'general-purpose', WHERE, 200)
    const server = createServer(store, {})
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'old-lanes', version: '0' })
    await server.connect(st)
    await client.connect(ct)
    closers.push(async () => { await client.close(); await server.close() })
    const reply = await client.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { outcome: OUTCOME_NO_END } } })
    const body = JSON.parse((reply.content as Array<{ text: string }>)[0]!.text) as { list_lanes_with_no_summary: { lanes: Array<{ agent_id: string }> } }
    expect(body.list_lanes_with_no_summary.lanes.map((l) => l.agent_id)).toEqual(['a1'])
  })

  it('a run\'s read, its export head and the state an export carries count them apart', async () => {
    const { raw } = await world()
    earlierBuild(raw, 'old', 100, ['a1'])
    registerSubagent(raw as never, 'old', 'a2', 'general-purpose', WHERE, 200)
    raw.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE agent_id != ''").run()
    const lanes = lanesOfRun(raw as never, 'r1')
    expect(lanes.map((l) => l.outcome)).toEqual([OUTCOME_NO_END, OUTCOME_LIVE])
    expect(outcomeCounts(lanes)).toMatchObject({ [OUTCOME_NO_END]: 1, [OUTCOME_LIVE]: 1 })
    expect(laneOutcomeOf(OUTCOME_NO_END)).toBe('no-end')
    const census = readRunCensus(raw as never, 'r1', { treeId: null })
    expect((runReadOf(census).runRead as { counts: Record<string, number> }).counts).toMatchObject({ subagents: 2, [OUTCOME_NO_END]: 1, [OUTCOME_LIVE]: 1 })
    const facts = runStateFactsOf(census, 'store', 1000)
    expect(facts.counts).toMatchObject({ subagents: 2, 'not yet ended': 1, [OUTCOME_NO_END]: 1 })
    expect(facts.not_yet_ended.map((s) => s.agent_id)).toEqual(['a2'])
    expect(runStateText(facts)).toContain('1 not yet ended (a2), 1 with no end recorded (from before 0.1.0-beta.5); ')
    expect(runStateFactsFrom(JSON.parse(JSON.stringify(facts)))!.counts).toEqual(facts.counts)
    // A damaged count in a handoff file is refused, not shown as given.
    expect(runStateFactsFrom({ ...facts, counts: { ...facts.counts, [OUTCOME_NO_END]: 'many' } })).toBeNull()
  })

  it('the packet\'s run line and the line beside a result count them apart, and name none as not yet ended', () => {
    const [line] = composeRunsSection([{ run: 'r1', label: null, total: 2, notYetEnded: [{ id: 'a1', label: null }, { id: 'a2', label: null }], noEnd: new Set(['a1']), noStop: 0, lastHeard: null }], 2000, 1000)
    expect(line).toContain('2 subagents, 0 ended, 1 not yet ended, 1 with no end recorded (from before 0.1.0-beta.5), 0 gave no stop')
    expect(line).toContain('Not yet ended: a2.')
    expect(line).not.toContain('a1')
    const beside = workflowResultLine({
      journal: 'readable', run: 'r1', label: null, openedBeforeClearAt: null, status: 'completed', launches: 1, replayed: null, down: null, notYetKnown: 0, workers: [],
      subagents: [{ id: 'a1', label: null, outcome: 'no-end', toolCalls: 0, clientWords: null, brief: null }],
    } as never)
    expect(beside).toContain('1 subagent, 0 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event, 1 with no end recorded (from before 0.1.0-beta.5);')
  })
})

describe('what the valve keeps is unchanged (D1781)', () => {
  it('a run whose lane reads "no end recorded" still holds its launch', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['a1'])
    raw.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE agent_id = 'a1'").run()
    expect((store as unknown as { launchGate(): { runLive(run: string): boolean } }).launchGate().runLive('r1')).toBe(true)
  })
})

describe('two clauses of the rule (D1781)', () => {
  it('the boundary is the first stamped session\'s own row: a stamped subagent before it does not move it', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, [])
    // A resumed old session's subagent of today: stamped, its session not.
    registerSubagent(raw as never, 'old', 'today', 'general-purpose', WHERE, 900)
    registerSubagent(raw as never, 'old', 'between', 'general-purpose', WHERE, 950)
    unstamp(raw, 'old', 'between')
    registerSelf(raw as never, 'new', WHERE, 1000)
    expect(outcomes(store)).toEqual({ today: OUTCOME_LIVE, between: OUTCOME_NO_END })
  })

  it('a staged event older than the first stamped session does not count as work seen since', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['quiet'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    raw.prepare("INSERT INTO staging (session_id, role, content, tool_name, timestamp, agent_id) VALUES ('old', 'tool_result', 'x', 'Bash', 500, 'quiet')").run()
    expect(outcomes(store)).toEqual({ quiet: OUTCOME_NO_END })
  })

  it('a staged event at the first stamped session\'s own second counts as work seen since', async () => {
    const { store, raw } = await world()
    earlierBuild(raw, 'old', 100, ['edge'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    raw.prepare("INSERT INTO staging (session_id, role, content, tool_name, timestamp, agent_id) VALUES ('old', 'tool_result', 'x', 'Bash', 1000, 'edge')").run()
    expect(outcomes(store)).toEqual({ edge: OUTCOME_LIVE })
  })

  it('work in any namespace of the store counts: two lanes, their captured rows in two namespaces', async () => {
    const { store, raw, file } = await world()
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, retentionInterval: 1_000_000, namespace: 'side' })
    closers.push(async () => { await side.close() })
    earlierBuild(raw, 'old', 100, ['here', 'there'])
    registerSelf(raw as never, 'new', WHERE, 1000)
    for (const [into, agent] of [[store, 'here'], [side, 'there']] as const) {
      await into.insert(`call of ${agent}`, {
        createdAt: 1500, sourceLabel: 'auto-capture',
        metadata: { session_id: 'old', source: 'auto-capture', tool_name: 'Bash', _writer_agent_id: agent },
      })
    }
    expect(raw.prepare('SELECT COUNT(DISTINCT tree_id) AS n FROM nodes').get()).toEqual({ n: 2 })
    expect(outcomes(store)).toEqual({ here: OUTCOME_LIVE, there: OUTCOME_LIVE })
  })
})
