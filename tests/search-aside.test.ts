/**
 * What a search returns while a workflow's subagents fill the journal
 * (unit 14: src/search-aside.ts, the query tool in src/server/server.ts,
 * FlatStore.subagentScopeFor, runScopeFor and searchAside): a default
 * subagent's scope (D545), the breadcrumbs into the helpers' trails
 * (D553), the plain word when nothing matched anywhere (D636), the count
 * line (D556, D662), the list of lanes with no summary (D556), the reply
 * of a subagent carrying neither (D590), and the caller that cannot be told
 * answered as the session's own agent (D646).
 *
 * Every store is recordings of Claude Code replayed through the hooks
 * (tests/fixtures/claude-code-hooks), every search a call to the real query
 * tool over the recorded session; the caller is whatever the registry the
 * replay wrote reads it as (D240). Where a test composes a size no
 * recording holds, it says so and calls the pure composer.
 */
import { CALL_RECORD_WHY } from '../src/server/server.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import {
  countLine, composeBreadcrumbs, laneList, SEARCH_ASIDE_LIMIT, NOTHING_ANYWHERE, type TrailMatch, type RunLabels,
} from '../src/search-aside.js'
import { lanesOfRun, endingOf, OUTCOME_WITH_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_SUMMARY, subagentLanesOfStore, laneRowKey, type StoreLane } from '../src/subagent-endings.js'
import { readRunCensus } from '../src/workflow-run-census.js'
import { FTS_COLUMNS, columnForIndex, ftsColumnValues } from '../src/persistence/fts-columns.js'
import { indexTextFor, applyLiftedBoundaries } from '../src/persistence/index-text.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { createServer } from '../src/server/server.js'
import { registerSelf, registerSubagent, retireSubagent } from '../src/persistence/session-registry.js'
import { forkLinksOf, type ForkLink } from '../src/persistence/fork-links.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { withMovedHistory } from '../src/fork-history-read.js'
import { parseToolResult } from './helpers/mcp-result.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
type Reply = Record<string, unknown>
interface Hit { nodeId: string; content: string; metadata: Record<string, unknown> }
interface Crumbs { says: string; runs: Array<{ run?: string; label?: { text: string }; matches: number; lanes_holding_a_match: number; lanes: Array<{ agent_id: string; label?: { text: string }; type?: string; matches: number }> | string }>; more_runs?: string }

const sessionOf = (events: Events): string => String(events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
const runsOf = (events: Events): string[] =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null).map((l) => l.run)
const hits = (r: Reply): Hit[] => r['results'] as Hit[]

async function replay(w: CaptureWorld, version: string, file: string, lines?: (l: number) => boolean): Promise<Events> {
  const events = recordedSession(version, file)
  try { clientRunFilesBeside(w, version, file) } catch { /* no run file */ }
  replayRecordedSession(w, events, lines ? { lines } : {})
  await drainStaging(w)
  return events
}

async function search(w: CaptureWorld, session: string, args: Record<string, unknown>): Promise<Reply> {
  const client = await mcpOver(w, { ccSessionId: session })
  return parseTool(await client.callTool({ name: 'treecontext_query', arguments: args }))
}

const lane = (outcome: string, i = 0): StoreLane => ({
  agent_id: `a${String(i)}`, agent_type: 'workflow-subagent', session_id: 's', sessions: ['s'], run: 'r', started_at: i, resumed_at: null,
  outcome: outcome as StoreLane['outcome'], settled_at: null,
})

describe('the count line (D556, D631, D662)', () => {
  it('counts the lanes with no summary and the not yet ended among them, and says how to list them', () => {
    const lanes = [lane(OUTCOME_WITH_SUMMARY), lane(OUTCOME_NO_SUMMARY), lane(OUTCOME_NO_STOP), lane(OUTCOME_LIVE), lane(OUTCOME_LIVE)]
    expect(countLine(lanes)).toBe('4 subagent lanes have no summary, 2 of them not yet ended; list them with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.')
    expect(countLine([lane(OUTCOME_NO_STOP)])).toBe('1 subagent lane has no summary, 0 of them not yet ended; list them with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.')
  })

  it('at zero says no lane lacks one, and nothing on how to list them', () => {
    expect(countLine([])).toBe('No subagent lane lacks a summary.')
    // D748: for a caller whose session is known, the line says it counts that session's chain
    expect(countLine([], 'chain')).toBe("No subagent lane of this session's chain lacks a summary.")
    expect(countLine([lane(OUTCOME_LIVE)], 'chain')).toBe("1 subagent lane of this session's chain has no summary, 1 of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.")
    expect(countLine([lane(OUTCOME_WITH_SUMMARY)])).toBe('No subagent lane lacks a summary.')
  })
})

describe('the breadcrumbs composed (D553): names give way to counts within the limit', () => {
  const noLabels = (): RunLabels => ({ run: null, lanes: new Map() })
  const lanesOf = (run: string, n: number, prefix: string): TrailMatch[] =>
    Array.from({ length: n }, (_, i) => ({ run, agent_id: `${prefix}${String(i).padStart(4, '0')}`, writer: `workflow-subagent@${prefix}${String(i).padStart(4, '0')}`, matches: 1 }))

  it('counts the 900 lanes of one run and names the 5 of another (composed: no recording holds 900)', () => {
    const asked: string[] = []
    const c = composeBreadcrumbs([...lanesOf('r7', 900, 'agent-a'), ...lanesOf('r8', 5, 'agent-b')], (r) => { asked.push(r); return noLabels() }, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    expect(c.says).toBe('905 more matches lie in subagents\' trails, which this search does not return: 900 in the workflow run "r7", 5 in the workflow run "r8".')
    expect(c.runs[0]).toMatchObject({ run: 'r7', matches: 900, lanes_holding_a_match: 900, lanes: 'counted, not named: 900 lanes hold a match, too many to name here' })
    expect((c.runs[1]!.lanes as Array<{ agent_id: string }>).map((l) => l.agent_id)).toEqual(['agent-b0000', 'agent-b0001', 'agent-b0002', 'agent-b0003', 'agent-b0004'])
    expect(JSON.stringify(c).length).toBeLessThanOrEqual(SEARCH_ASIDE_LIMIT)
    // The labels are read for the runs named, never for one only counted.
    expect(asked).toEqual(['r8'])
  })

  it('counts the runs past the limit in one sentence (composed: 300 runs of 3 lanes)', () => {
    const many = Array.from({ length: 300 }, (_, i) => lanesOf(`run-${String(i).padStart(3, '0')}`, 3, `x${String(i)}-`)).flat()
    const c = composeBreadcrumbs(many, noLabels, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    expect(JSON.stringify(c).length).toBeLessThanOrEqual(SEARCH_ASIDE_LIMIT)
    expect(c.more_runs).toMatch(/^\d+ more runs hold \d+ matches in subagents' trails, not listed here/)
    const shown = c.runs.length
    expect(c.says).toContain(`, and ${String((300 - shown) * 3)} in ${String(300 - shown)} other runs not listed here.`)
  })

  it('names a lane outside any workflow run with its type, under no run', () => {
    const c = composeBreadcrumbs([{ run: null, agent_id: 'a1', writer: 'tester', matches: 2 }], noLabels, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    expect(c.says).toBe("2 more matches lie in subagents' trails, which this search does not return: 2 outside any workflow run.")
    expect(c.runs[0]).toMatchObject({ outside_any_run: 'subagents the Agent tool started', lanes: [{ agent_id: 'a1', type: 'tester', matches: 2 }] })
  })

  it('quotes and marks the client\'s labels, cut as the line beside a result cuts them', () => {
    const label = `${'x'.repeat(150)}"\u0007`
    const c = composeBreadcrumbs([{ run: 'r', agent_id: 'a1', writer: 'workflow-subagent@a1', matches: 1 }], () => ({ run: label, lanes: new Map([['a1', label]]) }), SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    const named = (c.runs[0]!.lanes as unknown as Array<{ label: { text: string; mark: string } }>)[0]!.label
    expect(named.mark).toBe("the client's words")
    expect(Array.from(named.text)).toHaveLength(102)
    expect(c.runs[0]!.label).toEqual(named)
  })

  it('stays within the limit at worst: 1000 lanes of one run, each with a 100-character label (composed)', () => {
    const long = 'l'.repeat(100)
    const c = composeBreadcrumbs(lanesOf('r', 1000, 'a'), () => ({ run: long, lanes: new Map(lanesOf('r', 1000, 'a').map((m) => [m.agent_id, long])) }), SEARCH_ASIDE_LIMIT - 200)
    expect(JSON.stringify(c).length).toBeLessThanOrEqual(SEARCH_ASIDE_LIMIT - 200)
  })
})

describe('the list of lanes with no summary (D556), composed over the store\'s reading', () => {
  it('narrows by time, type, label, run and outcome, a page of 50 at a time', () => {
    const lanes: StoreLane[] = Array.from({ length: 120 }, (_, i) => ({
      ...lane(i % 3 === 0 ? OUTCOME_LIVE : OUTCOME_NO_STOP, i), agent_type: i % 2 === 0 ? 'reviewer' : 'tester', run: i < 60 ? 'r7' : 'r8',
    }))
    lanes.push(lane(OUTCOME_WITH_SUMMARY, 999))
    const labels = (run: string): RunLabels => ({ run: null, lanes: new Map(run === 'r7' ? [['a4', 'security pass'], ['a8', 'security pass']] : []) })
    const rows = (ls: readonly StoreLane[]): Map<string, number> => new Map(ls.map((l) => [laneRowKey(l), 48]))
    const all = laneList(lanes, {}, labels, rows)
    expect(all).toMatchObject({ count: 120, of: 120, page: 1, pages: 3 })
    expect(all['next']).toBe('pass page 2 in list_lanes_with_no_summary for the next 50')
    expect((all['lanes'] as unknown[]).length).toBe(50)
    expect(laneList(lanes, { after: 10, before: 20, agent_type: 'reviewer' }, labels, rows)['count']).toBe(6)
    expect((laneList(lanes, { label: 'security pass' }, labels, rows)['lanes'] as Array<{ agent_id: string; label: { text: string } }>).map((l) => [l.agent_id, l.label.text])).toEqual([['a4', '"security pass"'], ['a8', '"security pass"']])
    expect(laneList(lanes, { run: 'r8', outcome: OUTCOME_LIVE }, labels, rows)['count']).toBe(20)
    const one = (laneList(lanes, { run: 'r7', agent_type: 'tester', outcome: OUTCOME_NO_STOP, after: 5, before: 5 }, labels, rows)['lanes'] as Array<Record<string, unknown>>)
    expect(one).toEqual([{ agent_id: 'a5', type: 'tester', run: 'r7', started_at: '1970-01-01T00:00:05.000Z', ended_at: null, rows: 48, outcome: OUTCOME_NO_STOP }])
    expect(() => laneList(lanes, { outcome: OUTCOME_WITH_SUMMARY }, labels, rows)).toThrow(/is not on this list/)
  })

  it('two lanes of one agent id (a branch\'s own lane beside the original\'s, D1141\'s fence) each show their own row count (gate D-forks-5)', () => {
    const two: StoreLane[] = [{ ...lane(OUTCOME_NO_STOP, 1), agent_id: 'a1', session_id: 'S1' }, { ...lane(OUTCOME_LIVE, 2), agent_id: 'a1', session_id: 'S2' }]
    const rows = (ls: readonly StoreLane[]): Map<string, number> => new Map(ls.map((l) => [laneRowKey(l), l.session_id === 'S1' ? 3 : 7]))
    const listed = laneList(two, {}, () => ({ run: null, lanes: new Map() }), rows)['lanes'] as Array<{ agent_id: string; rows: number }>
    expect(listed.map((l) => [l.agent_id, l.rows])).toEqual([['a1', 3], ['a1', 7]])
  })
})

describe('a default subagent\'s search (D545, D590), from workflow-subagent-in-worktree (2.1.328)', () => {
  // The run "wtree" of 2 default subagents: a1f07… wrote note-a2.txt, ae4d…
  // note-a1.txt in a worktree of its own; after a1f07…'s stop (line 19)
  // ae4d… is the session's one live subagent and the main agent has been
  // silent since it started (provisional); after the main agent's Stop
  // (line 21) the caller cannot be told (concurrent). Before it, the store
  // holds workflow-3-subagents-2-calls (2.1.328), an earlier, unrelated
  // workflow of 3 default subagents, whose rows and lanes none of this
  // run's are. The main agent's plan is written through the tool before the
  // launch (line 2), as a session's own agent writes one.
  const FILE = 'workflow-subagent-in-worktree.ndjson'
  const A = 'a1f07a083f35ddf51'
  const B = 'ae4d432bda974bd78'
  const setUp = async (until: number): Promise<{ w: CaptureWorld; session: string; run: string; earlier: string; events: Events }> => {
    const w = world()
    await openCaptureWorld(w)
    const earlier = runsOf(await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson'))[0]!
    const events = recordedSession('2.1.328', FILE)
    clientRunFilesBeside(w, '2.1.328', FILE)
    const session = sessionOf(events)
    replayRecordedSession(w, events, { lines: (l) => l < 3 })
    const plan = parseTool(await (await mcpOver(w, { ccSessionId: session })).callTool({ name: 'treecontext_insert', arguments: { content: 'plan: write the notes, one in a worktree', metadata: { next_session: true } } }))
    expect(plan).toMatchObject({ writer: 'main', writer_src: 'self' })
    replayRecordedSession(w, events, { lines: (l) => l >= 3 && l < until })
    await drainStaging(w)
    return { w, session, run: runsOf(events)[0]!, earlier, events }
  }

  it('a provisional caller searches its own lane, its run\'s launch and script and the plan, and gets no breadcrumb and no count line', async () => {
    const { w, session, run, earlier } = await setUp(20)
    expect(w.store!.writerStampFor(session)).toMatchObject({ src: 'provisional', writer: `workflow-subagent@${B}`, run })
    const r = await search(w, session, { query: 'note write', top_k: 20 })
    expect(r['scope']).toEqual({
      writer: `workflow-subagent@${B}`,
      searched: `its own lane (workflow-subagent@${B}), the launch of the workflow run "${run}" with the script captured with it, and the plan it was launched under`,
      widen: `pass run "${run}" to search every lane of its run, or scope "all" to search the whole store`,
    })
    const got = hits(r)
    // Its own lane, its launch (the open row and the Workflow call, whose
    // input is the script), and the plan.
    expect(got.some((h) => h.metadata['_writer_agent_id'] === B && h.metadata['tool_name'] === 'Bash')).toBe(true)
    expect(got.some((h) => h.metadata['tool_name'] === 'Workflow' && h.content.includes('script:'))).toBe(true)
    expect(got.some((h) => h.content === 'plan: write the notes, one in a worktree')).toBe(true)
    // Nothing of the other subagent of its run, nor of the earlier workflow.
    const raw = rawJournal(w)
    expect(raw.some((n) => n.metadata['_writer_agent_id'] === A && /note/.test(n.content))).toBe(true)
    expect(got.filter((h) => h.metadata['_writer_agent_id'] !== undefined && h.metadata['_writer_agent_id'] !== B)).toEqual([])
    expect(got.filter((h) => h.metadata['_writer_run'] === earlier)).toEqual([])
    // D590: no breadcrumbs, no count line, nothing of other lanes.
    expect(Object.keys(r).sort()).toEqual(['fence', 'results', 'scope'])
    expect(JSON.stringify(r)).not.toContain(A)
  }, 240_000)

  it('asking for its run by name reaches the other subagent; the whole store, the earlier workflow; neither carries the count line', async () => {
    const { w, session, run, earlier } = await setUp(20)
    const byRun = await search(w, session, { query: 'note echo', run, top_k: 20 })
    expect(byRun['scope']).toMatchObject({ run, searched: `the workflow run "${run}": every lane of it, its launch and its script` })
    expect(hits(byRun).some((h) => h.metadata['_writer_agent_id'] === A)).toBe(true)
    // The earlier run's lanes echo too (asserted below, in the whole store's
    // reply), and a search of this run by name returns none of them, nor
    // any row of that run's session.
    const earlierSession = rawJournal(w).find((n) => n.metadata['_writer_run'] === earlier)!.metadata['session_id']
    expect(hits(byRun).filter((h) => h.metadata['_writer_run'] === earlier || h.metadata['session_id'] === earlierSession)).toEqual([])
    expect(hits(byRun).every((h) => h.metadata['_writer_run'] === run || h.metadata['tool_name'] === 'Workflow' || h.metadata['kind'] === 'run-open')).toBe(true)
    expect(byRun['lanes_with_no_summary']).toBeUndefined()
    const all = await search(w, session, { query: 'echo', scope: 'all', top_k: 20 })
    expect(hits(all).some((h) => h.metadata['_writer_run'] === earlier)).toBe(true)
    expect(all['lanes_with_no_summary']).toBeUndefined()
    expect(all['trails']).toBeUndefined()
  }, 240_000)

  it('a caller that cannot be told is answered as the session\'s own agent: its lane, the breadcrumbs and the count line, saying why (D646)', async () => {
    const { w, session, run } = await setUp(22)
    expect(w.store!.writerStampFor(session)).toMatchObject({ src: 'concurrent' })
    const r = await search(w, session, { query: 'note' })
    expect(r['scope']).toMatchObject({ lane: 'main', caller: "the caller could not be told apart: a subagent of this session is live and the session's own agent has been active beside it, so this search is answered as the session's own agent's would be, from its own lane" })
    // No subagent's tool call is a hit; both lanes are breadcrumbs, with
    // the labels the client's run file gave them.
    expect(hits(r).filter((h) => h.metadata['tool_name'] === 'Bash')).toEqual([])
    const crumbs = r['trails'] as Crumbs
    expect(crumbs.runs).toHaveLength(1)
    expect(crumbs.runs[0]).toMatchObject({ run, lanes_holding_a_match: 2 })
    const named = crumbs.runs[0]!.lanes as Array<{ agent_id: string; label?: { text: string } }>
    expect(named.map((l) => l.agent_id).sort()).toEqual([A, B].sort())
    const reader = new DatabaseSync(w.dbPath!, { readOnly: true })
    let census: ReturnType<typeof readRunCensus>
    try { census = readRunCensus(reader as never, run, { treeId: null }) } finally { reader.close() }
    for (const l of named) expect(l.label?.text ?? null).toBe(((s) => (s ? `"${s}"` : null))(census.subagents.find((s) => s.id === l.agent_id)!.label))
    // The count line: B not yet ended, every other lane with a summary.
    expect(Object.keys(r).at(-1)).toBe('lanes_with_no_summary')
    expect(r['lanes_with_no_summary']).toMatch(/^1 subagent lane of this session's chain has no summary, 1 of them not yet ended;/)
  }, 240_000)

  it('a lane whose run is not yet known searches its own lane and the plan, and is told so', async () => {
    const { w, session } = await setUp(20)
    const scope = w.store!.subagentScopeFor(session, `workflow-subagent@${B}`, { agentId: B, run: null })
    const withRun = w.store!.subagentScopeFor(session, `workflow-subagent@${B}`, { agentId: B, run: runsOf(recordedSession('2.1.328', FILE))[0]! })
    expect(withRun.ids.length - scope.ids.length).toBeGreaterThanOrEqual(2)
    expect(scope.writers).toEqual([`workflow-subagent@${B}`])
  }, 240_000)
})

describe('a subagent of the Agent tool (D590), from agent-tool-resumed-after-summary (2.1.328)', () => {
  it('searches its role\'s trail and the plan, with no breadcrumb and no count line', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    const events = await replay(w, '2.1.328', 'agent-tool-resumed-after-summary.ndjson', (l) => l <= 10)
    const session = sessionOf(events)
    expect(w.store!.writerStampFor(session)).toMatchObject({ src: 'provisional', writer: 'general-purpose' })
    const r = await search(w, session, { query: 'visible' })
    expect(r['scope']).toMatchObject({ writer: 'general-purpose', searched: "the general-purpose role's trail and the plan it was spawned under" })
    expect(Object.keys(r).sort()).toEqual(['fence', 'results', 'scope'])
  }, 240_000)
})

describe('the session\'s own agent (D553, D636, D556)', () => {
  it('gets the breadcrumbs for a match only in a trail, the plain word when nothing matched, and the line last', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    const session = sessionOf(events)
    const r = await search(w, session, { query: 'visible' })
    expect(hits(r)).toEqual([])
    expect((r['trails'] as Crumbs).runs[0]!.lanes).toEqual([{ agent_id: 'a5438e79562428383', label: { text: '"neutral-1"', mark: "the client's words" }, matches: 1 }])
    expect(r['nothing_matched']).toBeUndefined()
    // The endings run: the turn-limited and the bad-model subagents ended
    // without a stop event; every other lane left a summary.
    expect(r['lanes_with_no_summary']).toMatch(/^2 subagent lanes of this session's chain have no summary, 0 of them not yet ended;/)
    // A reply with hits says nothing of "nothing matched".
    const found = await search(w, session, { query: 'zebra' })
    expect(hits(found).length).toBeGreaterThan(0)
    expect(found['nothing_matched']).toBeUndefined()
    const none = await search(w, session, { query: 'CSRF token mismatch' })
    expect(none['nothing_matched']).toBe(NOTHING_ANYWHERE)
    expect(Object.keys(none)).toEqual(['fence', 'results', 'scope', 'nothing_matched', 'lanes_with_no_summary'])
    // A miss in this lane that another lane's rows hold is not "nothing".
    const elsewhere = await search(w, session, { query: 'visible', time_range: { after: 0 } })
    expect(elsewhere['nothing_matched']).toBeUndefined()
    // The list, narrowed by the type, the label and the outcome.
    const list = parseTool(await (await mcpOver(w, { ccSessionId: session })).callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { agent_type: 'limited' } } }))['list_lanes_with_no_summary'] as { count: number; lanes: Array<Record<string, unknown>> }
    expect(list.count).toBe(1)
    expect(list.lanes[0]).toMatchObject({ agent_id: 'a48961e00ca321a8b', type: 'limited', label: { text: '"turn-limited"' }, outcome: OUTCOME_NO_STOP, rows: 1 })
    const byLabel = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { label: 'bad-model', outcome: OUTCOME_NO_STOP } } }))['list_lanes_with_no_summary'] as { lanes: Array<{ agent_id: string }> }
    expect(byLabel.lanes.map((l) => l.agent_id)).toEqual(['a1eb4c6f361940c26'])
    const later = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: { after: Date.now() / 1000 + 3600 } } }))['list_lanes_with_no_summary'] as { count: number }
    expect(later.count).toBe(0)
    const both = await w.client!.callTool({ name: 'treecontext_query', arguments: { query: 'x', list_lanes_with_no_summary: {} } })
    expect(JSON.stringify(both)).toMatch(/pass it alone/)
    const unknown = await w.client!.callTool({ name: 'treecontext_query', arguments: { query: 'x', run: 'wf_no-such-run' } })
    expect(JSON.stringify(unknown)).toMatch(/No workflow run [^ ]*wf_no-such-run[^ ]* is known to this store/)
  }, 240_000)

  it('names each run of two workflows at once (two-workflows-at-once, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    const [a, b] = runsOf(events)
    const r = await search(w, sessionOf(events), { query: 'echo sleep' })
    const crumbs = r['trails'] as Crumbs
    expect(crumbs.runs.map((x) => x.run).sort()).toEqual([a, b].sort())
    expect(crumbs.runs.reduce((n, x) => n + x.lanes_holding_a_match, 0)).toBe(5)
    expect(r['lanes_with_no_summary']).toBe("No subagent lane of this session's chain lacks a summary.")
  }, 240_000)

  it('after a /clear, the session that began after it gets the breadcrumbs into the run opened before it (terminal-clear-stop-restart, 2.1.327, step A)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.327', 'terminal-clear-stop-restart.ndjson', (l) => l <= 50)
    const after = String(events[27]!['session_id'])
    expect(events[27]).toMatchObject({ hook_event_name: 'SessionStart', source: 'clear' })
    const r = await search(w, after, { query: 'sleep' })
    expect(r['scope']).toMatchObject({ lane: 'main' })
    const crumbs = r['trails'] as Crumbs
    expect(crumbs.runs[0]!.run).toBe(runsOf(events)[0])
    expect(crumbs.runs[0]!.lanes_holding_a_match).toBe(3)
  }, 240_000)

  it('the count line agrees with a plain read of the registry and the summary rows, scoped to this session\'s chain and store-wide with no session id (workflow-stopped-by-tool and workflow-subagent-endings, 2.1.327; workflow-1-subagent-1-call and session-killed-with-workflow-running to the kill, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.327', 'workflow-stopped-by-tool.ndjson')
    await replay(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    // A session whose one lane stopped with its summary, beside no other lane.
    await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    await replay(w, '2.1.328', 'session-killed-with-workflow-running.ndjson', (l) => l < 14)
    // Independent of subagentOutcomeOf: a lane has a summary when its own
    // stop came in its latest life and a summary row of its agent id lies
    // in its session from that life on; it is not yet ended when no stop
    // came in that life and nothing settled it.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    const rows = db.prepare(
      `SELECT r.session_id, r.agent_id, r.stopped_at, r.ended, COALESCE(r.resumed_at, r.started_at) AS life,
              EXISTS (SELECT 1 FROM nodes n WHERE n.session_key = r.session_id
                        AND json_extract(n.metadata_json, '$.kind') = 'subagent-summary'
                        AND json_extract(n.metadata_json, '$._writer_agent_id') = r.agent_id
                        AND n.created_at >= COALESCE(r.resumed_at, r.started_at)) AS summarized
         FROM session_registry r WHERE r.agent_id != '' AND COALESCE(r.kind, '') != 'worker'`,
    ).all() as Array<{ session_id: string; agent_id: string; stopped_at: number | null; ended: string | null; life: number; summarized: number }>
    db.close()
    const stopped = (r: (typeof rows)[number]): boolean => r.stopped_at !== null && r.stopped_at >= r.life
    const without = rows.filter((r) => !(stopped(r) && r.summarized === 1))
    const live = without.filter((r) => !stopped(r) && r.ended === null)
    expect(without.length).toBeGreaterThanOrEqual(5)
    expect(live).toHaveLength(3)
    const caller = sessionOf(events)
    const ownWithout = without.filter((r) => r.session_id === caller)
    const ownLive = live.filter((r) => r.session_id === caller)
    expect(ownWithout.length).toBe(2)
    expect(ownLive.length).toBe(0)
    // Caller with a session id: counts its own session's chain only.
    const r = await search(w, caller, { query: 'anything' })
    expect(r['lanes_with_no_summary']).toBe(`${String(ownWithout.length)} subagent lanes of this session's chain have no summary, ${String(ownLive.length)} of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.`)
    // List request still reaches the whole store.
    const listed = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { list_lanes_with_no_summary: {} } }))['list_lanes_with_no_summary'] as { count: number }
    expect(listed.count).toBe(without.length)
    // Caller with no session id keeps today's store-wide behaviour.
    const noSession = parseTool(await (await mcpOver(w, { claudePid: 2_000_000_000, claudeCwd: '/no-such-cwd-for-session' })).callTool({ name: 'treecontext_query', arguments: { query: 'anything' } }))
    expect(noSession['lanes_with_no_summary']).toBe(`${String(without.length)} subagent lanes have no summary, ${String(live.length)} of them not yet ended; list them with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.`)
  }, 240_000)

  it('the count line includes lanes from an earlier session in this /clear chain and excludes unrelated sessions', async () => {
    const w = world()
    await openCaptureWorld(w)
    // Earlier session in the chain with live subagents (before their stops),
    // followed by /clear into a new session.
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const clearStart = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    replayRecordedSession(w, events, { lines: (l) => l <= clearStart })
    // An unrelated session with 3 more live lanes in the same store.
    await replay(w, '2.1.328', 'session-killed-with-workflow-running.ndjson', (l) => l < 14)
    const afterClear = String(events[clearStart]!['session_id'])
    const r = await search(w, afterClear, { query: 'anything' })
    expect(r['lanes_with_no_summary']).toBe('3 subagent lanes of this session\'s chain have no summary, 3 of them not yet ended; list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.')
  }, 240_000)

  it('a run relaunched is searched by name with each launch\'s call (workflow-relaunch-2-replayed-1-ran, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson')
    const runs = [...new Set(runsOf(events))]
    expect(runs).toHaveLength(1)
    const scope = w.store!.runScopeFor(runs[0]!)!
    const launches = rawJournal(w).filter((n) => n.metadata['tool_name'] === 'Workflow').map((n) => n.nodeId)
    expect(launches.length).toBeGreaterThanOrEqual(2)
    for (const id of launches) expect(scope.ids).toContain(id)
  }, 240_000)
})

/**
 * Composed: `k` copies of every session the store holds, each with new
 * session ids, agent ids, runs, node ids and fingerprints, and their FTS
 * rows and registrations, as if the recorded sessions had run k more times.
 * No recording holds more than 18 lanes; this is how the larger stores here
 * are made, from recordings and nothing else.
 */
function composeCopies(path: string, k: number): void {
  const db = new DatabaseSync(path)
  const cols = (db.prepare('PRAGMA table_info(nodes)').all() as Array<{ name: string }>).map((c) => c.name).filter((c) => c !== 'insert_generation')
  const rcols = (db.prepare('PRAGMA table_info(session_registry)').all() as Array<{ name: string }>).map((c) => c.name)
  db.exec('BEGIN')
  for (let i = 1; i <= k; i++) {
    const sfx = `~c${String(i)}`
    const sel = cols.map((c) => {
      if (c === 'node_id') return `node_id || '${sfx}'`
      if (c === 'session_key' || c === 'fingerprint') return `CASE WHEN ${c} IS NULL THEN NULL ELSE ${c} || '${sfx}' END`
      // A copy takes a fresh capture number above every row's, as a real
      // insert does, keeping the copied rows' order among themselves.
      if (c === 'insert_generation') return 'insert_generation + (SELECT COALESCE(MAX(insert_generation), 0) FROM nodes)'
      if (c === 'metadata_json') return `replace(replace(replace(metadata_json, '"_writer_agent_id":"', '"_writer_agent_id":"x${String(i)}'), '"_writer_run":"', '"_writer_run":"x${String(i)}'), '"session_id":"', '"session_id":"x${String(i)}')`
      return c
    }).join(', ')
    db.exec(`INSERT INTO nodes (${cols.join(', ')}) SELECT ${sel} FROM nodes WHERE node_id NOT LIKE '%~c%'`)
    {
      const copies = db.prepare(`SELECT rowid AS rid, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id LIKE ?`).all(`%${sfx}`) as Array<{ rid: number; content: Uint8Array | string | null; metadata_json: string | null; index_col: number | null; index_len: number | null; preview_len: number | null }>
      const put = db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
      for (const c of copies) {
        const meta = applyLiftedBoundaries(JSON.parse(c.metadata_json ?? '{}') as Record<string, unknown>, c.index_len, c.preview_len)
        put.run(c.rid, ...ftsColumnValues(columnForIndex(c.index_col), indexTextFor(decodeContent(c.content as never), meta)))
      }
    }
    const rsel = rcols.map((c) => (c === 'session_id' ? `session_id || '${sfx}'` : c === 'agent_id' ? `CASE WHEN agent_id = '' THEN '' ELSE 'x${String(i)}' || agent_id END` : c === 'workflow_run' ? `CASE WHEN workflow_run IS NULL THEN NULL ELSE 'x${String(i)}' || workflow_run END` : c)).join(', ')
    db.exec(`INSERT INTO session_registry (${rcols.join(', ')}) SELECT ${rsel} FROM session_registry WHERE session_id NOT LIKE '%~c%'`)
  }
  db.exec('COMMIT')
  db.close()
}

describe('the bound on what a reply carries, measured on the text the tool returns', () => {
  it('keeps the breadcrumbs and the count line within 3000 characters of the emitted reply (composed: workflow-3-subagents-2-calls and 40 copies of it)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    composeCopies(w.dbPath!, 40)
    const client = await mcpOver(w, { ccSessionId: sessionOf(events) })
    const res = await client.callTool({ name: 'treecontext_query', arguments: { query: 'echo' } }) as { content: Array<{ text: string }> }
    const text = res.content[0]!.text
    const from = text.indexOf('\n  "trails": ')
    expect(from).toBeGreaterThan(0)
    const aside = text.slice(from, text.lastIndexOf('\n}'))
    expect(aside).toContain('"lanes_with_no_summary": ')
    expect(aside.length).toBeLessThanOrEqual(SEARCH_ASIDE_LIMIT)
    // 41 runs of 3 lanes, each lane with 2 echoing calls: not all of them fit.
    const crumbs = (JSON.parse(text) as Reply)['trails'] as Crumbs
    expect(crumbs.says).toMatch(/^246 more matches lie in subagents' trails/)
    expect(crumbs.more_runs ?? crumbs.runs.find((r) => typeof r.lanes === 'string')).toBeDefined()
  }, 240_000)
})

describe('a named type in a workflow searches its role\'s trail (D545, D150), from workflow-named-agent-type (2.1.328)', () => {
  // Composed: the recording replayed whole, then replayed again under a
  // second session id up to its first reviewer's start (line 12), where that
  // reviewer is the session's one live subagent and the main agent silent
  // (provisional). Two sessions of one role cannot be recorded in one
  // recording; the second replay stands for the later session. Its launch
  // is the same task as the first's, so the journal places its reviewer in
  // no run and it reads as a reviewer outside a workflow: its role's trail
  // reaches the workflow's reviewers, each writing as reviewer@<id>, only by
  // the role's prefix.
  it('reaches the earlier reviewers\' lanes, each its own writer, by the role', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    const later = 'u14-later-session'
    replayRecordedSession(w, events, { sessionId: later, lines: (l) => l <= 12 })
    await drainStaging(w)
    const first = String(events[12]!['agent_id'])
    const other = String(events[14]!['agent_id'])
    expect(w.store!.writerStampFor(later)).toMatchObject({ src: 'provisional', writer: 'reviewer', agentId: first })
    const r = await search(w, later, { query: 'echo', top_k: 20 })
    expect(r['scope']).toMatchObject({ writer: 'reviewer', searched: "the reviewer role's trail and the plan it was spawned under" })
    // The other reviewer's lane writes as reviewer@<its id>: only the role reaches it.
    expect(hits(r).some((h) => h.metadata['_writer'] === `reviewer@${other}` && /echo r2/.test(h.content))).toBe(true)
    expect(hits(r).some((h) => h.metadata['_writer'] === `reviewer@${first}` && /echo r1/.test(h.content))).toBe(true)
    expect(Object.keys(r).sort()).toEqual(['fence', 'results', 'scope'])
    // Inside its workflow (the first replay's own session, where the run is
    // placed): the scope a reviewer@<id> lane is given reaches the other
    // reviewer's lane by the role too. The stamp is the one line 12 of the
    // recording gives that lane, read here for the whole run's rows.
    const session = sessionOf(events)
    const run = runsOf(events)[0]!
    const scope = w.store!.subagentScopeFor(session, `reviewer@${first}`, { agentId: first, run })
    expect(scope.writers).toEqual(['reviewer', `reviewer@${first}`])
    const inRun = await w.store!.query('echo', { topK: 20, laneScope: scope })
    expect(inRun.some((h) => h.metadata?.['_writer'] === `reviewer@${other}`)).toBe(true)
  }, 240_000)
})

describe('a caller that cannot be told, with no workflow lane live (D240 stands; D646 is about a workflow\'s subagents)', () => {
  // At every moment of these recordings at which the stamp is concurrent or
  // ambiguous, the search is the whole store's, as before this unit (f29b05d):
  // its hits are those of scope "all", the reply says why in the words it
  // said then, and it carries no breadcrumb and no count line.
  const WHOLE = {
    concurrent: "a subagent of this session is live but the session's own agent has been active beside it, so the caller cannot be told apart and no subagent scope applies",
    ambiguous: 'several subagents of this session are live, so the caller cannot be told apart and no subagent scope applies',
  }
  for (const [version, file, query, pinned] of [
    ['2.1.327', 'agent-tool-failures-and-turn-limits.ndjson', 'echo', [5]],
    ['2.1.327', 'agent-tool-resumed-subagent.ndjson', 'what was I working on, what was the next step', [5]],
    ['2.1.328', 'agent-tool-resumed-after-summary.ndjson', 'found callers', [4]],
  ] as const) {
    it(`${file}: "${query}"`, async () => {
      const w = world()
      await openCaptureWorld(w)
      const events = recordedSession(version, file)
      try { clientRunFilesBeside(w, version, file) } catch { /* none */ }
      const session = sessionOf(events)
      const counts: number[] = []
      for (let i = 0; i < events.length; i++) {
        replayRecordedSession(w, events, { lines: (l) => l === i })
        const stamp = w.store!.writerStampFor(session)
        if (stamp.src !== 'concurrent' && stamp.src !== 'ambiguous') continue
        await drainStaging(w)
        const r = await search(w, session, { query, top_k: 10 })
        const all = await search(w, session, { query, top_k: 10, scope: 'all' })
        // D1240: the client sends no id in this replay, so the reply says why
        // no call record told the caller.
        expect(r['scope']).toEqual({ searched: 'the whole store', why: WHOLE[stamp.src], caller_record: CALL_RECORD_WHY.noId })
        expect(hits(r).map((h) => h.nodeId).sort()).toEqual(hits(all).map((h) => h.nodeId).sort())
        expect(Object.keys(r).sort()).toEqual(['fence', 'results', 'scope'])
        counts.push(hits(r).length)
      }
      expect(counts.length).toBeGreaterThan(0)
      expect(Math.max(...counts)).toBe(pinned[0])
    }, 400_000)
  }
})

describe('what the count line costs', () => {
  it('reads nothing for a store with no subagent lane, and the lanes once until the store changes (composed: two-workflows-at-once and 30 copies)', async () => {
    const w = world()
    await openCaptureWorld(w)
    expect(w.store!.subagentLanes()).toEqual([])
    expect(w.store!.laneReads()).toBe(0)
    const events = await replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    composeCopies(w.dbPath!, 30)
    const first = w.store!.subagentLanes()
    expect(first.length).toBe(5 * 31)
    const reads = w.store!.laneReads()
    for (let i = 0; i < 10; i++) w.store!.subagentLanes()
    // Nothing changed: no read.
    expect(w.store!.laneReads()).toBe(reads)
    // A change from this connection, and one from another: one read each.
    await w.store!.insert('one more note', {})
    w.store!.subagentLanes()
    expect(w.store!.laneReads()).toBe(reads + 1)
    const other = new DatabaseSync(w.dbPath!)
    other.prepare("UPDATE session_registry SET started_at = started_at WHERE agent_id != '' AND rowid = (SELECT MIN(rowid) FROM session_registry WHERE agent_id != '')").run()
    other.close()
    w.store!.subagentLanes()
    expect(w.store!.laneReads()).toBe(reads + 2)
    // A bound loose enough for a loaded machine: the median of 15 searches.
    const client = await mcpOver(w, { ccSessionId: sessionOf(events) })
    const times: number[] = []
    for (let i = 0; i < 15; i++) {
      const t = performance.now()
      await client.callTool({ name: 'treecontext_query', arguments: { query: 'echo' } })
      times.push(performance.now() - t)
    }
    times.sort((a, b) => a - b)
    expect(times[7]!).toBeLessThan(500)
  }, 240_000)
})

/** The lanes as a fresh connection reads them, whole, with no cache. */
function freshLanes(path: string): StoreLane[] {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return subagentLanesOfStore(db as never) } finally { db.close() }
}

/** Another connection's copy of a row under a new id, written as the store
 *  writes one: the row with the next capture number, then its search entry
 *  by the production indexer. */
function copyRow(db: DatabaseSync, nodeId: string, sfx: string): string {
  const cols = (db.prepare('PRAGMA table_info(nodes)').all() as Array<{ name: string }>).map((c) => c.name)
  db.prepare(`INSERT INTO nodes (${cols.join(', ')}) SELECT ${cols.map((c) => (c === 'node_id' ? `node_id || '${sfx}'` : c === 'fingerprint' ? `CASE WHEN fingerprint IS NULL THEN NULL ELSE fingerprint || '${sfx}' END` : c === 'insert_generation' ? '(SELECT COALESCE(MAX(insert_generation), 0) + 1 FROM nodes)' : c)).join(', ')} FROM nodes WHERE node_id = ?`).run(nodeId)
  const c = db.prepare('SELECT rowid AS rid, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id = ?').get(`${nodeId}${sfx}`) as { rid: number; content: Uint8Array | null; metadata_json: string | null; index_col: number | null; index_len: number | null; preview_len: number | null }
  db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
    .run(c.rid, ...ftsColumnValues(columnForIndex(c.index_col), indexTextFor(decodeContent(c.content as never), applyLiftedBoundaries(JSON.parse(c.metadata_json ?? '{}') as Record<string, unknown>, c.index_len, c.preview_len))))
  return `${nodeId}${sfx}`
}

describe('the kept reading of the lanes is never other than a fresh read (property)', () => {
  // The two inputs the review found the rowid-range cache wrong on.
  it('a summary written into a rowid the store reused after deleting its newest rows is read (workflow-1-subagent-1-call, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    replayRecordedSession(w, events, { lines: (l) => l < stop })
    await drainStaging(w)
    const notes: string[] = []
    for (let i = 0; i < 30; i++) notes.push((await w.store!.insert(`padding note ${String(i)}`, {})).nodeId)
    expect(w.store!.subagentLanes()).toEqual(freshLanes(w.dbPath!))
    for (const id of notes) w.store!.delete(id)
    replayRecordedSession(w, events, { lines: (l) => l === stop })
    await drainStaging(w)
    for (let i = 0; i < 40; i++) await w.store!.insert(`more padding ${String(i)}`, {})
    const fresh = freshLanes(w.dbPath!)
    expect(fresh.map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    expect(w.store!.subagentLanes()).toEqual(fresh)
  }, 240_000)

  it('a deleted summary that was the newest row is no longer counted (workflow-1-subagent-1-call, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const summary = rawJournal(w).find((n) => n.metadata['kind'] === 'subagent-summary')!.nodeId
    // The summary made the newest row: copied to the end, the original deleted.
    const other = new DatabaseSync(w.dbPath!)
    const newest = copyRow(other, summary, '~newest')
    other.close()
    w.store!.delete(summary)
    expect(w.store!.subagentLanes().map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    w.store!.delete(newest)
    await w.store!.insert('one note', {})
    const fresh = freshLanes(w.dbPath!)
    expect(fresh.map((l) => l.outcome)).toEqual([OUTCOME_NO_SUMMARY])
    expect(w.store!.subagentLanes()).toEqual(fresh)
  }, 240_000)

  it('a reading taken inside a transaction of this connection that is then rolled back is not kept (workflow-3-subagents-2-calls, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const before = w.store!.subagentLanes()
    expect(before.map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY, OUTCOME_WITH_SUMMARY, OUTCOME_WITH_SUMMARY])
    // The store's own connection: a write that makes every lane read as
    // not yet ended, a reading taken while it stands, then the rollback.
    const own = (w.store as unknown as { db: { transaction: (fn: () => void) => void; prepare: (sql: string) => { run: () => unknown } } }).db
    let inside: string[] = []
    expect(() => own.transaction(() => {
      own.prepare("UPDATE session_registry SET stopped_at = NULL WHERE agent_id != ''").run()
      inside = w.store!.subagentLanes().map((l) => l.outcome)
      throw new Error('rolled back')
    })).toThrow('rolled back')
    expect(inside.every((o) => o !== OUTCOME_WITH_SUMMARY)).toBe(true)
    expect(w.store!.subagentLanes()).toEqual(freshLanes(w.dbPath!))
    expect(w.store!.subagentLanes().map((l) => l.outcome)).toEqual(before.map((l) => l.outcome))
  }, 240_000)

  // A long random sequence of what can touch the nodes and the registry,
  // from this store's connection and from a second one: a note inserted, a
  // row deleted (the newest half the time), the next recorded event replayed
  // through its hook, a drain, a retention sweep, a row copied or deleted by
  // another connection (a summary among them), a registration's stop moved
  // by another connection. After every step the store's kept reading is
  // compared with a fresh whole read on a new connection.
  const SEED = Number(process.env['TC_U14_SEED'] ?? 14)
  const STEPS = Number(process.env['TC_U14_STEPS'] ?? 300)
  it(`holds over ${String(STEPS)} random steps (seed ${String(SEED)}; workflow-subagent-endings, 2.1.327, over workflow-1-subagent-1-call, 2.1.328)`, async () => {
    let state = SEED >>> 0
    const rand = (): number => {
      state = (state + 0x6D2B79F5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const w = world()
    await openCaptureWorld(w)
    await replay(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const events = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
    clientRunFilesBeside(w, '2.1.327', 'workflow-subagent-endings.ndjson')
    let next = 0
    const ops: Record<string, number> = {}
    const ids = (): Array<{ node_id: string }> => {
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      try { return db.prepare('SELECT node_id FROM nodes ORDER BY rowid').all() as Array<{ node_id: string }> } finally { db.close() }
    }
    for (let step = 0; step < STEPS; step++) {
      const r = rand()
      let op: string
      if (r < 0.15) {
        op = 'insert'
        await w.store!.insert(`step ${String(step)} note`, {})
      } else if (r < 0.3) {
        op = 'delete'
        const all = ids()
        if (all.length > 0) w.store!.delete((rand() < 0.5 ? all[all.length - 1]! : all[Math.floor(rand() * all.length)]!).node_id)
      } else if (r < 0.5) {
        op = 'replay'
        if (next < events.length) { const l = next++; replayRecordedSession(w, events, { lines: (x) => x === l }) }
      } else if (r < 0.6) {
        op = 'drain'
        await drainStaging(w)
      } else if (r < 0.65) {
        op = 'sweep'
        w.store!.retentionSweep()
      } else if (r < 0.8) {
        op = 'other-copy'
        const db = new DatabaseSync(w.dbPath!)
        const pick = db.prepare("SELECT node_id FROM nodes WHERE instr(metadata_json, '\"subagent-summary\"') > 0 OR ? ORDER BY rowid").all(rand() < 0.5 ? 1 : 0) as Array<{ node_id: string }>
        if (pick.length > 0) copyRow(db, pick[Math.floor(rand() * pick.length)]!.node_id, `~s${String(step)}`)
        db.close()
      } else if (r < 0.9) {
        // Another connection's delete, through the store's own delete
        // (which takes the search entry with the row): the newest row half
        // the time, else the newest summary.
        op = 'other-delete'
        const second = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
        const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
        const victim = raw.prepare(rand() < 0.5 ? 'SELECT node_id FROM nodes ORDER BY rowid DESC LIMIT 1' : "SELECT node_id FROM nodes WHERE instr(metadata_json, '\"subagent-summary\"') > 0 ORDER BY rowid DESC LIMIT 1").get() as { node_id: string } | undefined
        raw.close()
        if (victim) second.delete(victim.node_id)
        second.close()
      } else {
        op = 'other-registry'
        const db = new DatabaseSync(w.dbPath!)
        const regs = db.prepare("SELECT rowid AS r FROM session_registry WHERE agent_id != ''").all() as Array<{ r: number }>
        if (regs.length > 0) {
          const target = regs[Math.floor(rand() * regs.length)]!.r
          db.prepare(rand() < 0.5 ? 'UPDATE session_registry SET stopped_at = NULL WHERE rowid = ?' : 'UPDATE session_registry SET stopped_at = started_at + 1 WHERE rowid = ?').run(target)
        }
        db.close()
      }
      ops[op] = (ops[op] ?? 0) + 1
      expect(w.store!.subagentLanes(), `step ${String(step)} (${op})`).toEqual(freshLanes(w.dbPath!))
    }
    // Every kind of step ran, and the store held lanes of every outcome at the end or along the way.
    expect(Object.keys(ops).sort()).toEqual(['delete', 'drain', 'insert', 'other-copy', 'other-delete', 'other-registry', 'replay', 'sweep'])
  }, 900_000)
})

describe('filtered searches keep breadcrumbs and nothing_matched honest (#63, D553, D636)', () => {
  async function openFilteredRig() {
    const root = mkdtempSync(join(tmpdir(), 'tc-aside-filter-'))
    const db = new DatabaseSync(join(root, 'treecontext.db'))
    const store = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
    const server = createServer(store, { ccSessionId: 'S1' })
    const client = new Client({ name: 'aside-filter', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.connect(st)
    await client.connect(ct)
    defers.push(async () => {
      await client.close()
      await server.close()
      await store.close()
      db.close()
      rmSync(root, { recursive: true, force: true })
    })
    const where = { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }
    registerSelf(db as never, 'S1', where, 1)
    registerSubagent(db as never, 'S1', 'A', 'reviewer', where, 2)
    retireSubagent(db as never, 'S1', 'A', 10)
    const query = async (args: Record<string, unknown>): Promise<Reply> =>
      parseToolResult(await client.callTool({ name: 'treecontext_query', arguments: args }))
    return { root, db, store, query, where }
  }

  it('metadata_filter (flat and residual keys) gates both trails and nothing_matched', async () => {
    const { db, store, query, root } = await openFilteredRig()
    await store.insert('quartzcrystal tool output', {
      metadata: {
        session_id: 'S1', source: 'auto-capture', role: 'tool', tool_name: 'Bash',
        'dotted.key': 'match', _writer_agent_id: 'A', _writer: 'reviewer', _writer_src: 'hook',
      },
    })
    // Flat SQL filter excludes A's tool row: no breadcrumb, nothing_matched says so, and scope:"all" agrees.
    const miss = await query({ query: 'quartzcrystal', metadata_filter: { role: 'user' } })
    expect(hits(miss)).toEqual([])
    expect(miss['trails']).toBeUndefined()
    expect(miss['nothing_matched']).toBe(NOTHING_ANYWHERE)
    expect(hits(await query({ query: 'quartzcrystal', metadata_filter: { role: 'user' }, scope: 'all' }))).toEqual([])

    // Flat SQL filter admits A's tool row: breadcrumb names A, and scope:"all" returns it.
    const hit = await query({ query: 'quartzcrystal', metadata_filter: { role: 'tool' } })
    expect(hits(hit)).toEqual([])
    expect(hit['nothing_matched']).toBeUndefined()
    expect((hit['trails'] as Crumbs).runs[0]).toMatchObject({ matches: 1, lanes: [{ agent_id: 'A', matches: 1 }] })
    expect(hits(await query({ query: 'quartzcrystal', metadata_filter: { role: 'tool' }, scope: 'all' }))).toHaveLength(1)

    // Residual (non-flat dotted) metadata_filter gates both trails and nothing_matched.
    const resMiss = await query({ query: 'quartzcrystal', metadata_filter: { 'dotted.key': 'other' } })
    expect(resMiss['trails']).toBeUndefined()
    expect(resMiss['nothing_matched']).toBe(NOTHING_ANYWHERE)
    const resHit = await query({ query: 'quartzcrystal', metadata_filter: { 'dotted.key': 'match' } })
    expect(resHit['nothing_matched']).toBeUndefined()
    expect((resHit['trails'] as Crumbs).runs[0]).toMatchObject({ matches: 1, lanes: [{ agent_id: 'A', matches: 1 }] })

    // An eligible match in another checkout's lane clears nothing_matched while keeping trails absent.
    const wt = { cwd: join(root, 'wt'), toplevel: join(root, 'wt'), commonDir: root, worktree: 'wt1', branch: 'feat' }
    registerSelf(db as never, 'S-WT', wt, 20)
    await store.insert('quartzcrystal user note in wt', {
      metadata: { session_id: 'S-WT', role: 'user', _writer: 'worktree:wt1', _writer_src: 'self' },
    })
    const otherLane = await query({ query: 'quartzcrystal', metadata_filter: { role: 'user' } })
    expect(hits(otherLane)).toEqual([])
    expect(otherLane['trails']).toBeUndefined()
    expect(otherLane['nothing_matched']).toBeUndefined()
    expect(hits(await query({ query: 'quartzcrystal', metadata_filter: { role: 'user' }, scope: 'all' }))).toHaveLength(1)
  })

  it('media_filter gates both trails and nothing_matched', async () => {
    const { store, query } = await openFilteredRig()
    await store.insert('mediaquartz diagram note', {
      metadata: {
        session_id: 'S1', source: 'auto-capture', role: 'tool',
        _writer_agent_id: 'A', _writer: 'reviewer', _writer_src: 'hook',
        _media: { mediaId: 'm1', filename: 'report.pdf', extension: '.pdf', mimeType: 'application/pdf', sizeBytes: 12 },
      },
    })
    // Ineligible extension / mime_prefix / filename must produce no breadcrumb and report nothing_matched.
    for (const mf of [{ extension: '.png' }, { mime_prefix: 'image/' }, { filename: 'diagram' }]) {
      const miss = await query({ query: 'mediaquartz', media_filter: mf })
      expect(hits(miss)).toEqual([])
      expect(miss['trails']).toBeUndefined()
      expect(miss['nothing_matched']).toBe(NOTHING_ANYWHERE)
      expect(hits(await query({ query: 'mediaquartz', media_filter: mf, scope: 'all' }))).toEqual([])
    }
    // Matching media_filter advertises A and widening returns it.
    for (const mf of [{ extension: '.pdf' }, { mime_prefix: 'application/' }, { filename: 'report' }]) {
      const hit = await query({ query: 'mediaquartz', media_filter: mf })
      expect(hits(hit)).toEqual([])
      expect(hit['nothing_matched']).toBeUndefined()
      expect((hit['trails'] as Crumbs).runs[0]).toMatchObject({ matches: 1, lanes: [{ agent_id: 'A', matches: 1 }] })
      expect(hits(await query({ query: 'mediaquartz', media_filter: mf, scope: 'all' }))).toHaveLength(1)
    }
  })

  it('exclude_namespaces gates both trails and nothing_matched', async () => {
    const { store, query } = await openFilteredRig()
    await store.insert('nsquartz helper output', {
      metadata: {
        session_id: 'S1', source: 'auto-capture', role: 'tool',
        _namespace: 'excluded-ns', _writer_agent_id: 'A', _writer: 'reviewer', _writer_src: 'hook',
      },
    })
    const miss = await query({ query: 'nsquartz', exclude_namespaces: ['excluded-ns'] })
    expect(hits(miss)).toEqual([])
    expect(miss['trails']).toBeUndefined()
    expect(miss['nothing_matched']).toBe(NOTHING_ANYWHERE)
    expect(hits(await query({ query: 'nsquartz', exclude_namespaces: ['excluded-ns'], scope: 'all' }))).toEqual([])

    const hit = await query({ query: 'nsquartz', exclude_namespaces: ['other-ns'] })
    expect(hits(hit)).toEqual([])
    expect(hit['nothing_matched']).toBeUndefined()
    expect((hit['trails'] as Crumbs).runs[0]).toMatchObject({ matches: 1, lanes: [{ agent_id: 'A', matches: 1 }] })
    expect(hits(await query({ query: 'nsquartz', exclude_namespaces: ['other-ns'], scope: 'all' }))).toHaveLength(1)
  })
})

describe('session-scoped search does not pay for unrelated helpers (#64, D556)', () => {
  it('statement preparations for a session search stay constant beside 1,000 unrelated helpers, and whole-store reads stay O(1)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-aside-scale-'))
    const db = new DatabaseSync(join(root, 'treecontext.db'))
    const store = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
    const server = createServer(store, { ccSessionId: 'S1' })
    const client = new Client({ name: 'aside-scale', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.connect(st)
    await client.connect(ct)
    defers.push(async () => {
      vi.restoreAllMocks()
      await client.close()
      await server.close()
      await store.close()
      db.close()
      rmSync(root, { recursive: true, force: true })
    })
    const where = { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }
    registerSelf(db as never, 'S1', where, 1)
    registerSubagent(db as never, 'S1', 'A', 'reviewer', where, 2)
    retireSubagent(db as never, 'S1', 'A', 3)
    // The server reads the store's schema version again once SCHEMA_CHECK_TTL_MS (5 s) has passed since its last
    // read: one more statement preparation (PRAGMA user_version) in whichever search comes after the pause. The
    // count below would then depend on the wall clock (42 against 41 on a slow Windows runner, 13.9 s for a test
    // that takes 1 s). So each search, the warm-up included, runs with the clock held at one moment taken before
    // the warm-up: the schema read is made at that moment and stays cached for every measured search, however
    // long anything takes, and every statement the search itself prepares is still counted. The inserts and the
    // registry writes run on the real clock.
    const heldAt = Date.now()
    const query = async () => {
      const hold = vi.spyOn(Date, 'now').mockReturnValue(heldAt)
      try { return parseToolResult(await client.callTool({ name: 'treecontext_query', arguments: { query: 'quartzcrystal' } })) } finally { hold.mockRestore() }
    }

    // Warm up one-time FTS vocab table creation before measuring baseline prepares.
    await query()
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare')
    // Executions and rows read, not only preparations: a read of the whole
    // registry then filtered prepares the same statements and runs them as often.
    const stmtProto = Object.getPrototypeOf(db.prepare('SELECT 1')) as { all: (...a: unknown[]) => unknown[]; get: (...a: unknown[]) => unknown; iterate: (...a: unknown[]) => IterableIterator<unknown> }
    const reads = { runs: 0, rows: 0 }
    const origAll = stmtProto.all
    const origGet = stmtProto.get
    vi.spyOn(stmtProto, 'all').mockImplementation(function (this: unknown, ...a: unknown[]) { const r = origAll.apply(this, a); reads.runs += 1; reads.rows += r.length; return r })
    vi.spyOn(stmtProto, 'get').mockImplementation(function (this: unknown, ...a: unknown[]) { const r = origGet.apply(this, a); reads.runs += 1; reads.rows += r === undefined ? 0 : 1; return r })
    const measure = async () => { spy.mockClear(); reads.runs = 0; reads.rows = 0; const reply = await query(); return { ...reads, reply, prepares: spy.mock.calls.length } }
    // Baseline: S1 alone (0 unrelated helpers).
    await store.insert('baseline note', { metadata: { _cc_session_id: 'S1', _writer: 'main', _writer_src: 'echo' } })
    const baseRead = await measure()
    const baseReply = baseRead.reply
    const baselinePrepares = baseRead.prepares

    // Add 1,000 unrelated helpers in S2 (half stopped, half live).
    registerSelf(db as never, 'S2', where, 10)
    for (let i = 0; i < 1000; i++) {
      registerSubagent(db as never, 'S2', `other-${String(i)}`, 'reviewer', where, 11 + i)
      if (i % 2 === 0) retireSubagent(db as never, 'S2', `other-${String(i)}`, 2000 + i)
    }

    // First query after adding 1,000 unrelated helpers, cached repeat, and after an ordinary write.
    const firstRead = await measure()
    const firstReply = firstRead.reply
    const first = firstRead.prepares
    spy.mockClear()
    await query()
    const cached = spy.mock.calls.length
    await store.insert('ordinary change', { metadata: { _cc_session_id: 'S1', _writer: 'main', _writer_src: 'echo' } })
    spy.mockClear()
    const afterReply = await query()
    const afterWrite = spy.mock.calls.length

    expect(firstReply['lanes_with_no_summary']).toBe(baseReply['lanes_with_no_summary'])
    expect(afterReply['lanes_with_no_summary']).toBe(baseReply['lanes_with_no_summary'])
    // Must not grow with the 1,000 unrelated helpers.
    expect(first).toBe(baselinePrepares)
    expect(afterWrite).toBe(baselinePrepares)
    expect(afterWrite - cached).toBeLessThan(20)
    // Nor may the statements run more often, or read more rows, for them (a bound taken off reads the whole registry, then filters).
    expect(firstRead.runs).toBe(baseRead.runs)
    expect(firstRead.rows).toBe(baseRead.rows)

    // Whole-store listing also keeps O(1) statement preparations (no per-row forkLinkOf).
    await store.insert('invalidation note', {})
    spy.mockClear()
    const all = store.subagentLanes()
    const wholeStorePrepares = spy.mock.calls.length
    expect(all).toHaveLength(1001)
    expect(wholeStorePrepares).toBeLessThan(25)
  })
})

describe('waiting workflow subagents read as run not yet known in breadcrumbs (#57, D669, D553)', () => {
  it('composeBreadcrumbs separates placed runs, waiting lanes and Agent-tool lanes', () => {
    const noLabels = (): RunLabels => ({ run: null, lanes: new Map() })
    const c = composeBreadcrumbs([
      { run: 'r7', agent_id: 'p1', writer: 'workflow-subagent@p1', matches: 3 },
      { run: null, agent_id: 'w1', writer: 'workflow-subagent@w1', matches: 2, waiting: true },
      { run: null, agent_id: 'a1', writer: 'tester', matches: 1 },
    ], noLabels, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    expect(c.says).toBe('6 more matches lie in subagents\' trails, which this search does not return: 3 in the workflow run "r7", 2 with run not yet known, 1 outside any workflow run.')
    expect(c.runs).toEqual([
      { run: 'r7', matches: 3, lanes_holding_a_match: 1, lanes: [{ agent_id: 'p1', matches: 3 }], read_run: 'treecontext_export with run "r7"' },
      { run_not_yet_known: 'subagents whose run is not yet known', matches: 2, lanes_holding_a_match: 1, lanes: [{ agent_id: 'w1', matches: 2 }] },
      { outside_any_run: 'subagents the Agent tool started', matches: 1, lanes_holding_a_match: 1, lanes: [{ agent_id: 'a1', type: 'tester', matches: 1 }] },
    ])
  })

  it('on a tie in matches lists named runs, then run not yet known, then outside any run; the waiting group is never counted as a run', () => {
    const noLabels = (): RunLabels => ({ run: null, lanes: new Map() })
    const tie = composeBreadcrumbs([
      { run: null, agent_id: 'a1', writer: 'tester', matches: 2 },
      { run: null, agent_id: 'w1', writer: 'workflow-subagent@w1', matches: 2, waiting: true },
      { run: 'r7', agent_id: 'p1', writer: 'workflow-subagent@p1', matches: 2 },
    ], noLabels, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    expect(tie.says).toBe('6 more matches lie in subagents\' trails, which this search does not return: 2 in the workflow run "r7", 2 with run not yet known, 2 outside any workflow run.')
    // Past the room: the runs left out are counted as runs, the two groups are not.
    const many = Array.from({ length: 300 }, (_, i) => ({ run: `run-${String(i).padStart(3, '0')}`, agent_id: `x${String(i)}`, writer: 'workflow-subagent@x', matches: 3 }))
    const c = composeBreadcrumbs([...many, { run: null, agent_id: 'w1', writer: 'workflow-subagent@w1', matches: 2, waiting: true }, { run: null, agent_id: 'a1', writer: 'tester', matches: 1 }], noLabels, SEARCH_ASIDE_LIMIT) as unknown as Crumbs
    const shown = c.runs.length
    expect(c.runs.some((r) => 'run_not_yet_known' in r)).toBe(false)
    expect(c.says).toContain(`, and ${String((300 - shown) * 3)} in ${String(300 - shown)} other runs, 2 with run not yet known, 1 outside any workflow run not listed here.`)
  })

  it('a search while two workflows are open labels a waiting subagent as run not yet known, never started by the Agent tool (two-workflows-at-once, 2.1.328)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    // Replay through both launches, two waiting subagents' starts (so D646 answers as main) and the first's Bash call (line 29), before any stop places it.
    const picks = new Set([1, 2, 4, 5, 7, 9, 29])
    replayRecordedSession(w, events, { lines: (l) => picks.has(l) })
    await drainStaging(w)
    const agent = String(events[5]!['agent_id'])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect(db.prepare('SELECT workflow_run, workflow_wait FROM session_registry WHERE agent_id = ?').get(agent)).toEqual({ workflow_run: null, workflow_wait: 1 })
    } finally { db.close() }
    const aside = w.store!.searchAside('sleep', 'main')
    expect(aside.trails).toContainEqual(expect.objectContaining({ run: null, agent_id: agent, waiting: true }))
    const reply = await search(w, sessionOf(events), { query: 'sleep' })
    const crumbs = reply['trails'] as Crumbs
    expect(crumbs.says).toContain('with run not yet known')
    expect(crumbs.says).not.toContain('outside any workflow run')
    expect(JSON.stringify(crumbs)).not.toContain('subagents the Agent tool started')
    expect(crumbs.runs).toContainEqual(expect.objectContaining({
      run_not_yet_known: 'subagents whose run is not yet known',
      lanes: expect.arrayContaining([expect.objectContaining({ agent_id: agent })]),
    }))
  }, 120_000)
})

/** A store opened over a temp file, with the product's query tool connected as `caller`. */
async function openRig(caller: string, tag: string) {
  const root = mkdtempSync(join(tmpdir(), `tc-aside-${tag}-`))
  const db = new DatabaseSync(join(root, 'treecontext.db'))
  const store = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  const server = createServer(store, { ccSessionId: caller })
  const client = new Client({ name: `aside-${tag}`, version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  await server.connect(st)
  await client.connect(ct)
  defers.push(async () => {
    vi.restoreAllMocks()
    await client.close()
    await server.close()
    await store.close()
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const where = { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }
  const query = async (args: Record<string, unknown>): Promise<Reply> =>
    parseToolResult(await client.callTool({ name: 'treecontext_query', arguments: args }))
  return { root, db, store, query, where }
}
const chainLink = (db: DatabaseSync, later: string, earlier: string): void => {
  db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`session_chain:${later}`, JSON.stringify(earlier))
}

describe('a session cleared, resumed and cleared again reads its lanes as the whole-store list does (D556, D748)', () => {
  it('a workflow lane whose summary sits under the SECOND /clear successor reads "with a summary" in the count line, as the store-wide read says', async () => {
    const { db, store, query, where } = await openRig('S0', 'chain2')
    registerSelf(db as never, 'S0', where, 1)
    registerSubagent(db as never, 'S0', 'w1', 'workflow-subagent', where, 2)
    db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE session_id = 'S0' AND agent_id = 'w1'").run()
    retireSubagent(db as never, 'S0', 'w1', 3)
    // S0 was cleared into A1; resumed and cleared again into B1: two successors, every reader walks both (D1050).
    chainLink(db, 'A1', 'S0')
    chainLink(db, 'B1', 'S0')
    await store.insert('the lane\'s closing summary', {
      metadata: { _cc_session_id: 'B1', session_id: 'B1', kind: 'subagent-summary', _writer_agent_id: 'w1', _writer: 'workflow-subagent@w1', _writer_src: 'hook' },
    })
    expect(subagentLanesOfStore(db as never).map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    expect(store.subagentLanes().map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    expect(store.subagentLanes('S0').map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    const reply = await query({ query: 'closing' })
    expect(String(reply['lanes_with_no_summary'] ?? '')).not.toMatch(/has no summary|have no summary/)
    // The run read and endingOf look in both successors too (C F-4, D1050 closes the question this row
    // once left open for the release gate): every reader agrees, the lane ended with its summary.
    expect(lanesOfRun(db as never, 'r1').map((l) => l.outcome)).toEqual([OUTCOME_WITH_SUMMARY])
    expect(endingOf(db as never, 'S0', 'w1')?.outcome).toBe(OUTCOME_WITH_SUMMARY)
  })
})

describe('the "anywhere" check of a filtered search is bounded (D636)', () => {
  it('rows that cannot pass a metadata or media filter are skipped in SQL; a residual scan past its bound gives no answer, never "nothing matched"', async () => {
    const { db, store, query } = await openRig('S1', 'bound')
    const where = { cwd: '/x', toplevel: '/x', commonDir: '/x', worktree: null, branch: 'main' }
    registerSelf(db as never, 'S1', where, 1)
    const rows = FlatStore.ANYWHERE_RESIDUAL_ROWS + 100
    db.exec('BEGIN')
    for (let i = 0; i < rows; i++) {
      await store.insert(`boundword note ${String(i)}`, { metadata: { session_id: 'S1', role: 'user', 'dotted.key': 'x', _media: { mediaId: 'm', filename: 'a.png', extension: '.png', mimeType: 'image/png', sizeBytes: 1 } } })
    }
    db.exec('COMMIT')
    const seen: string[] = []
    // Every row matches the words and none passes: the SQL alone rules them out, whatever the bound, and the plain word is said.
    for (const f of [{ metadata_filter: { 'dotted.key': 'other' } }, { media_filter: { extension: '.pdf' } }, { media_filter: { mime_prefix: 'application/' } }, { media_filter: { filename: 'report' } }]) {
      const miss = await query({ query: 'boundword', scope: 'all', ...f })
      seen.push(String(miss['nothing_matched'] ?? ''))
    }
    expect(seen).toEqual([NOTHING_ANYWHERE, NOTHING_ANYWHERE, NOTHING_ANYWHERE, NOTHING_ANYWHERE])
    // The SQL admits the rows and the residual predicate refuses each (a lifted boundary is no key of metadata_json):
    // past the bound the store does not know, so it says nothing.
    expect(store.searchAside('boundword', null, { metadataFilter: { _preview_len: 5 }, anywhere: true }).anywhere).toBeNull()
    // Within the bound the same filter is a plain "no".
    const few = await openRig('S1', 'bound-few')
    registerSelf(few.db as never, 'S1', where, 1)
    for (let i = 0; i < 20; i++) await few.store.insert(`boundword note ${String(i)}`, { metadata: { session_id: 'S1' } })
    expect(few.store.searchAside('boundword', null, { metadataFilter: { _preview_len: 5 }, anywhere: true }).anywhere).toBe(false)
  }, 120_000)
})

describe('the session-scoped lanes read is kept per session and never past a write (#64, D556)', () => {
  /** Two callers' query tools over one store. */
  async function twoSessions() {
    const rig = await openRig('S1', 'cache')
    const open = async (session: string) => {
      const server = createServer(rig.store, { ccSessionId: session })
      const client = new Client({ name: `aside-cache-${session}`, version: '1' })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      await server.connect(st)
      await client.connect(ct)
      defers.push(async () => { await client.close(); await server.close() })
      return async (args: Record<string, unknown>): Promise<Reply> => parseToolResult(await client.callTool({ name: 'treecontext_query', arguments: args }))
    }
    const as2 = await open('S2')
    registerSelf(rig.db as never, 'S1', rig.where, 1)
    registerSelf(rig.db as never, 'S2', rig.where, 1)
    for (const a of ['a1', 'a2']) { registerSubagent(rig.db as never, 'S1', a, 'reviewer', rig.where, 2); retireSubagent(rig.db as never, 'S1', a, 3) }
    registerSubagent(rig.db as never, 'S2', 'b1', 'reviewer', rig.where, 2)
    retireSubagent(rig.db as never, 'S2', 'b1', 3)
    return { ...rig, as1: rig.query, as2 }
  }
  const line = (r: Reply): string => String(r['lanes_with_no_summary'])

  it('two sessions on one store each read their own lanes, in either order, repeated (never served from the other\'s reading)', async () => {
    const { as1, as2 } = await twoSessions()
    const first = [line(await as1({ query: 'nothing' })), line(await as2({ query: 'nothing' })), line(await as1({ query: 'nothing' })), line(await as2({ query: 'nothing' }))]
    expect(first[0]).toMatch(/^2 subagent lanes of this session's chain have no summary/)
    expect(first[1]).toMatch(/^1 subagent lane of this session's chain has no summary/)
    expect(first[2]).toBe(first[0])
    expect(first[3]).toBe(first[1])
  })

  it('a write that changes one session\'s outcome between two searches shows in the second, from this connection or another', async () => {
    const { as1, as2, store, db, where } = await twoSessions()
    expect(line(await as1({ query: 'nothing' }))).toMatch(/^2 subagent lanes/)
    // The lane a1 gets its summary (a write of this connection): S1 now lacks one, S2 is as it was.
    await store.insert('a1 closing summary', { metadata: { _cc_session_id: 'S1', session_id: 'S1', kind: 'subagent-summary', _writer_agent_id: 'a1', _writer: 'reviewer', _writer_src: 'hook' } })
    expect(line(await as1({ query: 'nothing' }))).toMatch(/^1 subagent lane of this session's chain has no summary/)
    expect(line(await as2({ query: 'nothing' }))).toMatch(/^1 subagent lane of this session's chain has no summary/)
    // A lane registered by another connection to the file (data_version moves, this connection's change count does not).
    const path = (db.prepare('PRAGMA database_list').get() as { file: string }).file
    const other = new DatabaseSync(path)
    try {
      registerSubagent(other as never, 'S1', 'a3', 'reviewer', where, 5)
      retireSubagent(other as never, 'S1', 'a3', 6)
    } finally { other.close() }
    expect(line(await as1({ query: 'nothing' }))).toMatch(/^2 subagent lanes of this session's chain have no summary/)
    expect(line(await as2({ query: 'nothing' }))).toMatch(/^1 subagent lane of this session's chain has no summary/)
  })
})

describe('a waiting lane is read as waiting only where its registration is this lane\'s (#57, D669)', () => {
  const helperRow = (session: string, agent: string, text: string) => ({
    text, metadata: { session_id: session, source: 'auto-capture', role: 'tool', _writer_agent_id: agent, _writer: `workflow-subagent@${agent}`, _writer_src: 'hook' },
  })
  const waitingOf = (t: { trails: Array<{ agent_id: string; waiting?: boolean; run: string | null }> }, agent: string) => t.trails.find((x) => x.agent_id === agent)

  it('rows written after a /clear, under the later session id, of a lane registered before it, read as waiting', async () => {
    const { db, store, where } = await openRig('S1', 'wait-chain')
    registerSelf(db as never, 'S0', where, 1)
    registerSubagent(db as never, 'S0', 'w1', 'workflow-subagent', where, 2)
    db.prepare("UPDATE session_registry SET workflow_run = NULL, workflow_wait = 1 WHERE session_id = 'S0' AND agent_id = 'w1'").run()
    registerSelf(db as never, 'S1', where, 10)
    chainLink(db, 'S1', 'S0')
    const r = helperRow('S1', 'w1', 'waitchainword after the clear')
    await store.insert(r.text, { metadata: r.metadata })
    expect(waitingOf(store.searchAside('waitchainword', 'main'), 'w1')).toMatchObject({ run: null, waiting: true })
  })

  it('a registration waiting in ANOTHER checkout is not this lane\'s: its agent id on a main-lane row reads as outside any run', async () => {
    const { db, store, where, root } = await openRig('S1', 'wait-checkout')
    registerSelf(db as never, 'S1', where, 1)
    // A helper the main lane really has (so its trails are read), not waiting.
    registerSubagent(db as never, 'S1', 'z9', 'reviewer', where, 2)
    // The same agent id registered waiting in a session of another checkout.
    const wt = { cwd: join(root, 'wt'), toplevel: join(root, 'wt'), commonDir: root, worktree: 'wt1', branch: 'feat' }
    registerSelf(db as never, 'S-WT', wt, 3)
    registerSubagent(db as never, 'S-WT', 'w1', 'workflow-subagent', wt, 4)
    db.prepare("UPDATE session_registry SET workflow_run = NULL, workflow_wait = 1 WHERE session_id = 'S-WT' AND agent_id = 'w1'").run()
    const r = helperRow('S1', 'w1', 'waitcheckoutword written in the main lane')
    await store.insert(r.text, { metadata: r.metadata })
    const main = waitingOf(store.searchAside('waitcheckoutword', 'main'), 'w1')
    expect(main).toBeDefined()
    expect(main!.waiting).toBeUndefined()
    // The same row read from the other checkout's own lane is read as it is there: not a row of that lane at all.
    expect(waitingOf(store.searchAside('waitcheckoutword', 'worktree:wt1'), 'w1')).toBeUndefined()
    // Nor through a link: a main session that continues (/clear) the other checkout's session does not take its waiting registration for this lane's.
    registerSelf(db as never, 'S2', where, 20)
    chainLink(db, 'S2', 'S-WT')
    const r2 = helperRow('S2', 'w1', 'waitlinkword written in the main lane')
    await store.insert(r2.text, { metadata: r2.metadata })
    const linked = waitingOf(store.searchAside('waitlinkword', 'main'), 'w1')
    expect(linked).toBeDefined()
    expect(linked!.waiting).toBeUndefined()
  })
})

describe('two sessions with two different fork links each follow their own (the batched fork-link reads, #64, D904)', () => {
  it('lanes moved by two branches each read the history of their own origin, in the whole-store read and in the count line', async () => {
    const { db, store, where } = await openRig('F1', 'forks')
    const launch = (task: string, run: string, session: string, at: number): void => {
      db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
    }
    const lane = (session: string, agent: string, run: string, at: number): void => {
      registerSubagent(db as never, session, agent, 'workflow-subagent', where, at)
      db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
    }
    const fork = (origin: string, forkId: string, task: string, run: string, agent: string, at: number): void => {
      registerSelf(db as never, origin, where, at)
      launch(task, run, origin, at + 1)
      lane(origin, agent, run, at + 2)
      actOnSessionEnd(db as never, { sessionId: origin, payload: JSON.stringify({ session_id: origin, reason: 'resume', hook_event_name: 'SessionEnd' }), receivedAt: at + 3 })
      registerSelf(db as never, forkId, where, at + 4)
      recordForkLinkMoving(db as never, forkId, { origin, kind: 'branch', at: at + 4, start: 'seen', startedAt: at + 4, sign: 'test' } as ForkLink)
    }
    fork('O1', 'F1', 't1', 'r1', 'm1', 100)
    fork('O2', 'F2', 't2', 'r2', 'm2', 200)
    // The two links differ: each fork's own origin.
    const links = forkLinksOf(db as never, ['F1', 'F2'])
    expect([links.get('F1')?.origin, links.get('F2')?.origin]).toEqual(['O1', 'O2'])
    // Each lane now sits in its fork; each stops there, and its summary is in its ORIGIN's history.
    retireSubagent(db as never, 'F1', 'm1', 300)
    retireSubagent(db as never, 'F2', 'm2', 301)
    await store.insert('m1 summary', { metadata: { _cc_session_id: 'O1', session_id: 'O1', kind: 'subagent-summary', _writer_agent_id: 'm1', _writer: 'workflow-subagent@m1', _writer_src: 'hook' } })
    await store.insert('m2 summary', { metadata: { _cc_session_id: 'O2', session_id: 'O2', kind: 'subagent-summary', _writer_agent_id: 'm2', _writer: 'workflow-subagent@m2', _writer_src: 'hook' } })
    const byAgent = (lanes: StoreLane[]) => Object.fromEntries(lanes.map((l) => [l.agent_id, l]))
    const whole = byAgent(store.subagentLanes())
    expect(whole['m1']!.sessions).toContain('O1')
    expect(whole['m1']!.sessions).not.toContain('O2')
    expect(whole['m2']!.sessions).toContain('O2')
    expect(whole['m2']!.sessions).not.toContain('O1')
    expect([whole['m1']!.outcome, whole['m2']!.outcome]).toEqual([OUTCOME_WITH_SUMMARY, OUTCOME_WITH_SUMMARY])
    // The same through the moved-history read over the store-wide lanes, and the count line of each fork.
    const moved = byAgent(withMovedHistory(db as never, subagentLanesOfStore(db as never)))
    expect(moved['m1']!.sessions).toEqual(whole['m1']!.sessions)
    expect(moved['m2']!.sessions).toEqual(whole['m2']!.sessions)
    expect(store.subagentLanes('F1').map((l) => `${l.agent_id}:${l.outcome}`)).toEqual([`m1:${OUTCOME_WITH_SUMMARY}`])
    expect(store.subagentLanes('F2').map((l) => `${l.agent_id}:${l.outcome}`)).toEqual([`m2:${OUTCOME_WITH_SUMMARY}`])
  })
})

describe('a long /clear chain with many helpers reads its links once per query (#64)', () => {
  it('20 chained sessions with 200 workflow helpers run the /clear-link scan once, not once per lane', async () => {
    const { db, store, where } = await openRig('C19', 'chainscan')
    for (let i = 0; i < 20; i++) {
      registerSelf(db as never, `C${String(i)}`, where, 1 + i)
      if (i > 0) chainLink(db, `C${String(i)}`, `C${String(i - 1)}`)
    }
    for (let i = 0; i < 200; i++) {
      const session = `C${String(i % 20)}`
      registerSubagent(db as never, session, `h${String(i)}`, 'workflow-subagent', where, 100 + i)
      db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(`r${String(i % 3)}`, session, `h${String(i)}`)
      retireSubagent(db as never, session, `h${String(i)}`, 400 + i)
    }
    const proto = Object.getPrototypeOf(db.prepare('SELECT 1')) as { all: (...a: unknown[]) => unknown[]; get: (...a: unknown[]) => unknown; iterate: (...a: unknown[]) => IterableIterator<unknown> }
    const links = { runs: 0 }
    const sqlOf = (st: unknown): string => String((st as { sourceSQL?: string }).sourceSQL ?? '')
    const origAll = proto.all
    const origGet = proto.get
    vi.spyOn(proto, 'all').mockImplementation(function (this: unknown, ...a: unknown[]) { if (sqlOf(this).includes('session_chain:%')) links.runs += 1; return origAll.apply(this, a) })
    vi.spyOn(proto, 'get').mockImplementation(function (this: unknown, ...a: unknown[]) { if (sqlOf(this).includes('session_chain:%')) links.runs += 1; return origGet.apply(this, a) })
    // The chain walks back from the caller's session: C0's lanes are the oldest, so ask from the latest.
    const lanes = store.subagentLanes('C19')
    expect(lanes.length).toBeGreaterThan(0)
    expect(links.runs).toBeLessThanOrEqual(2)
    links.runs = 0
    expect(store.subagentLanes().length).toBe(200)
    expect(links.runs).toBeLessThanOrEqual(2)
  })
})
