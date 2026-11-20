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
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import {
  countLine, composeBreadcrumbs, laneList, SEARCH_ASIDE_LIMIT, NOTHING_ANYWHERE, type TrailMatch, type RunLabels,
} from '../src/search-aside.js'
import { OUTCOME_WITH_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE, OUTCOME_NO_SUMMARY, type StoreLane } from '../src/subagent-endings.js'
import { readRunCensus } from '../src/workflow-run-census.js'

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
    const rows = (ls: readonly StoreLane[]): Map<string, number> => new Map(ls.map((l) => [l.agent_id, 48]))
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
    expect(Object.keys(r).sort()).toEqual(['results', 'scope'])
    expect(JSON.stringify(r)).not.toContain(A)
  }, 240_000)

  it('asking for its run by name reaches the other subagent; the whole store, the earlier workflow; neither carries the count line', async () => {
    const { w, session, run, earlier } = await setUp(20)
    const byRun = await search(w, session, { query: 'note', run, top_k: 20 })
    expect(byRun['scope']).toMatchObject({ run, searched: `the workflow run "${run}": every lane of it, its launch and its script` })
    expect(hits(byRun).some((h) => h.metadata['_writer_agent_id'] === A)).toBe(true)
    expect(hits(byRun).filter((h) => h.metadata['_writer_run'] === earlier)).toEqual([])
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
    const census = readRunCensus(new DatabaseSync(w.dbPath!, { readOnly: true }) as never, run, { treeId: null })
    for (const l of named) expect(l.label?.text ?? null).toBe(((s) => (s ? `"${s}"` : null))(census.subagents.find((s) => s.id === l.agent_id)!.label))
    // The count line: B not yet ended, every other lane with a summary.
    expect(Object.keys(r).at(-1)).toBe('lanes_with_no_summary')
    expect(r['lanes_with_no_summary']).toMatch(/^1 subagent lane has no summary, 1 of them not yet ended;/)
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
    expect(Object.keys(r).sort()).toEqual(['results', 'scope'])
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
    expect(r['lanes_with_no_summary']).toMatch(/^2 subagent lanes have no summary, 0 of them not yet ended;/)
    const none = await search(w, session, { query: 'CSRF token mismatch' })
    expect(none['nothing_matched']).toBe(NOTHING_ANYWHERE)
    expect(Object.keys(none)).toEqual(['results', 'scope', 'nothing_matched', 'lanes_with_no_summary'])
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
    expect(r['lanes_with_no_summary']).toBe('No subagent lane lacks a summary.')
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

  it('counts the lanes of a run stopped before finishing as ended without a stop event (workflow-stopped-by-tool, 2.1.327)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.327', 'workflow-stopped-by-tool.ndjson')
    const lanes = w.store!.subagentLanes()
    expect(lanes.length).toBeGreaterThan(0)
    // The count line and the run's census read the same outcomes.
    const run = runsOf(events)[0]!
    const census = w.store!.runCensus(run)!
    for (const l of lanes.filter((x) => x.run === run)) expect(l.outcome).toBe(census.lanes.find((c) => c.agent_id === l.agent_id)!.outcome)
    const r = await search(w, sessionOf(events), { query: 'anything' })
    const without = lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY).length
    expect(r['lanes_with_no_summary']).toBe(countLine(lanes))
    expect(without).toBeGreaterThan(0)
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

describe('what the count line costs', () => {
  it('reads the registry and the summaries once, whatever the number of runs (composed: 2 runs and 200 runs of 5 lanes)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = await replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) w.store!.subagentLanes()
    const two = (performance.now() - t0) / 20
    // Composed: 200 runs of 5 lanes each, registered as the hooks register
    // a workflow lane, with a summary row for each, in one more session.
    const db = new DatabaseSync(w.dbPath!)
    const session = sessionOf(events)
    const cols = (db.prepare('PRAGMA table_info(session_registry)').all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['workflow_run', 'agent_type', 'started_at']))
    const ins = db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run, stopped_at) VALUES (?, ?, 'workflow-subagent', ?, ?, ?)")
    for (let r = 0; r < 200; r++) for (let l = 0; l < 5; l++) ins.run(`${session}-c`, `c${String(r)}-${String(l)}`, 1000 + r, `wf-c${String(r)}`, l === 0 ? null : 1001 + r)
    db.close()
    const t1 = performance.now()
    const lanes = w.store!.subagentLanes()
    const many = performance.now() - t1
    expect(lanes.length).toBe(5 + 1000)
    expect(countLine(lanes)).toMatch(/^1000 subagent lanes have no summary, 200 of them not yet ended;/)
    // Recorded in the unit's report; a bound loose enough for a loaded machine.
    expect(two).toBeLessThan(250)
    expect(many).toBeLessThan(2000)
  }, 240_000)
})
