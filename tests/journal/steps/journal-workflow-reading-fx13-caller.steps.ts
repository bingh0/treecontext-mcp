/**
 * journal-workflow-reading, unit fx13-caller (item 3.18, D1240).
 *
 * Bound here: a workflow subagent of a named agent type searches its role's
 * earlier trail and the plan (D545's last clause, reading:269), reworded
 * under D693 to the recording r-search (2.1.332, a session typed by a
 * script, tests/fixtures/claude-code-hooks/README.md):
 *  - "r7" is the run `wf_8b67ab1d` the session after the /clear launched,
 *    "agent-a08" its one subagent, of the agent type `reviewer` (line 113);
 *  - the earlier reviewer is the one subagent of the run `wf_51643f25`,
 *    launched before the /clear, whose checkpoint "reviewer 1 checked the
 *    login form: ok" (line 96) is its trail;
 *  - the main agent's plan is its plan note (line 6);
 *  - the search is agent-a08's own call (line 121), its words the
 *    recording's.
 * Each recorded event is replayed through the hooks install wires, the
 * PreToolUse of each treecontext call among them (the call record, D1240);
 * the two notes and the search are made through this build's server at
 * their recorded moments, each with the client's id for the call in
 * `_meta` as the client sends it (D837), and each note's echo carries this
 * build's reply (D802's bridge, standins.ts insertReplies).
 *
 * The time rule cannot tell this search: the main agent's PostToolBatch
 * after r7's start (line 114) makes it `concurrent`; only the call's own
 * record tells it is agent-a08's.
 *
 * Bound here too, from the recording r-search-2 (2.1.332, typed by the
 * script r-search-2.py), reworded under D693: reading:250 and reading:378.
 * Its first session holds the plan note (line 6), an earlier workflow
 * `wearlier` of 2 default subagents that each echo "CSRF token mismatch"
 * in Bash, and the searched workflow `wsearched` ("r7") of 3: b1 (`ad8e…`,
 * "agent-a01": echoes, searches, hands back "CSRF token mismatch seen."), b2
 * (`a961…`, "agent-a05": echoes, searches at line 80) and b3 (`a068…`,
 * "agent-a17": echoes, searches at line 78). reading:378's search the
 * journal cannot tell is b3's, made with its id but with its PreToolUse
 * reaching no hook, as on an install from before the call record (D1240);
 * the one it can tell is b2's, its PreToolUse replayed. The Then of
 * reading:378 "and no tool call of agent-a17" is not held by this file: at the
 * recorded top_k of 3 the whole-store hits equal the main lane's, so a search
 * that wrongly covers the whole store would pass it. That clause is held by
 * search-aside's D646 unit test (the lane filter of D646's branch).
 *
 * Not bound, and why (the unit's report): reading:276 (in both recordings
 * the launch's script and the plan mention the searched phrase, which the
 * scenario's Given rules out) and reading:365 (no recording holds a
 * workflow launched by a worktree session; r-search-2's worktree session
 * runs an Agent-tool tester only).
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import type { Client } from '@modelcontextprotocol/client'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { OUTCOME_WITH_SUMMARY } from '../../../src/subagent-endings.js'

const VERSION = '2.1.332'
const FILE = 'r-search.ndjson'
const PLAN = 6
const EARLIER_CHECKPOINT = 96
const R7_START = 113
const SEARCH = 121

interface Fx13World extends CaptureWorld {
  fx13?: {
    events: Array<Record<string, unknown>>
    next: number
    replies: Record<string, string>
    clients: Map<string, Client>
    /** The node ids the server's replies named for the plan and the checkpoint. */
    plan?: string
    earlier?: string
    reply?: Record<string, unknown>
  }
}

const state = (w: Fx13World): NonNullable<Fx13World['fx13']> => {
  expect(w.fx13, 'the recording is not replayed yet').toBeDefined()
  return w.fx13!
}
const replayTo = (w: Fx13World, to: number): void => {
  const s = state(w)
  replayRecordedSession(w, s.events, { insertReplies: s.replies, lines: (l) => l >= s.next && l <= to })
  s.next = to + 1
}
const clientOf = async (w: Fx13World, e: Record<string, unknown>): Promise<Client> => {
  const s = state(w)
  const session = String(e['session_id'])
  let c = s.clients.get(session)
  if (!c) {
    c = await mcpOver(w, { ccSessionId: session, projectDir: w.proj!, info: { storePath: w.dbPath! } })
    s.clients.set(session, c)
  }
  return c
}
/** The recorded treecontext call at `line`, its PreToolUse replayed first,
 *  made through this build's server with the client's id for it. */
const callAt = async (w: Fx13World, line: number, tool: string): Promise<Record<string, unknown>> => {
  const s = state(w)
  const e = s.events[line]!
  expect(e, `line ${line}`).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: `mcp__treecontext__${tool}` })
  replayTo(w, line)
  await drainStaging(w)
  const res = await (await clientOf(w, e)).callTool({ name: tool, arguments: e['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } })
  if (tool === 'treecontext_insert') s.replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
  return parseTool(res)
}
const rowOf = (w: Fx13World, id: string): { content: string; writer: string | null } => {
  const db = new DatabaseSync(w.dbPath!)
  try {
    const r = db.prepare("SELECT content, json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE node_id = ?").get(id) as { content: string; writer: string | null } | undefined
    expect(r, `no row ${id}`).toBeDefined()
    return r!
  } finally { db.close() }
}

export const workflowReadingFx13CallerDefiner = (reg: Registry<Fx13World>): void => {
  reg.define(/^the workflow run "r7" whose subagent "agent-a08" is of the agent type "(reviewer)"$/, async (w: Fx13World, type: unknown) => {
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, FILE)
    w.fx13 = { events, next: 0, replies: {}, clients: new Map() }
    const plan = await callAt(w, PLAN, 'treecontext_insert')
    w.fx13.plan = String(plan['node_id'])
    const earlier = await callAt(w, EARLIER_CHECKPOINT, 'treecontext_insert')
    w.fx13.earlier = String(earlier['node_id'])
    replayTo(w, R7_START)
    await drainStaging(w)
    const start = events[R7_START]!
    expect(start).toMatchObject({ hook_event_name: 'SubagentStart', agent_type: String(type) })
    // agent-a08 is the one that searches, in the session after the /clear.
    expect(events[SEARCH]).toMatchObject({ agent_id: start['agent_id'], session_id: start['session_id'] })
    expect(events[EARLIER_CHECKPOINT]!['session_id']).not.toBe(start['session_id'])
  })

  reg.define(/^an earlier reviewer subagent whose trail mentions "([^"]+)", and the main agent's plan "([^"]+)"$/, async (w: Fx13World, trail: unknown, plan: unknown) => {
    const s = state(w)
    const e = s.events[EARLIER_CHECKPOINT]!
    expect(e['agent_type']).toBe('reviewer')
    expect(e['agent_id']).not.toBe(s.events[R7_START]!['agent_id'])
    // The rows as the store holds them, each the writer's own after its echo.
    expect(rowOf(w, s.earlier!)).toEqual({ content: String(trail), writer: `reviewer@${String(e['agent_id'])}` })
    expect(rowOf(w, s.plan!)).toEqual({ content: String(plan), writer: 'main' })
  })

  reg.define(/^"agent-a08" searches "([^"]+)" without asking for more$/, async (w: Fx13World, words: unknown) => {
    const s = state(w)
    expect(s.events[SEARCH]!['tool_input']).toEqual({ query: String(words) })
    s.reply = await callAt(w, SEARCH, 'treecontext_query')
  })

  reg.define(/^the reply "agent-a08" receives carries the earlier reviewer's trail and the plan$/, (w: Fx13World) => {
    const s = state(w)
    const r = s.reply!
    const ids = ((r['results'] ?? []) as Array<{ node_id?: string; nodeId?: string }>).map((h) => h.node_id ?? h.nodeId)
    expect(ids, JSON.stringify(r).slice(0, 2000)).toContain(s.earlier)
    expect(ids).toContain(s.plan)
    expect(r['scope']).toMatchObject({ writer: `reviewer@${String(s.events[SEARCH]!['agent_id'])}`, searched: "the reviewer role's trail and the plan it was spawned under" })
  })

  // ── r-search-2: reading:250 and reading:378 ────────────────────────
  const RS2 = 'r-search-2.ndjson'
  const RS2_PLAN = 6
  const B3_SEARCH = 78
  const B2_SEARCH = 80
  const open2 = async (w: Fx13World): Promise<{ events: Array<Record<string, unknown>>; run: string; agents: { b1: string; b2: string; b3: string }; earlier: string[] }> => {
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, RS2)
    w.fx13 = { events, next: 0, replies: {}, clients: new Map() }
    const plan = await callAt(w, RS2_PLAN, 'treecontext_insert')
    w.fx13.plan = String(plan['node_id'])
    const launches = events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow').map((e) => String((e['tool_response'] as Record<string, unknown>)['runId']))
    expect(launches).toHaveLength(2)
    const starts = (from: number, to: number): string[] => events.slice(from, to).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    const second = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow' && (e['tool_response'] as Record<string, unknown>)['runId'] === launches[1])
    const ours = starts(second, B3_SEARCH)
    expect(ours).toHaveLength(3)
    const b3 = String(events[B3_SEARCH]!['agent_id'])
    const b2 = String(events[B2_SEARCH]!['agent_id'])
    const b1 = ours.find((a) => a !== b2 && a !== b3)!
    return { events, run: launches[1]!, agents: { b1, b2, b3 }, earlier: starts(0, second) }
  }
  type Rs2 = Awaited<ReturnType<typeof open2>>
  const rs2 = new WeakMap<Fx13World, Rs2 & { reply?: Record<string, unknown>; told?: Record<string, unknown> }>()
  const rs2Of = (w: Fx13World): Rs2 & { reply?: Record<string, unknown>; told?: Record<string, unknown> } => {
    const r = rs2.get(w)
    expect(r, 'r-search-2 is not replayed yet').toBeDefined()
    return r!
  }
  /** Every row of the store that mentions the words, read through the
   *  library's own search of the whole store (rows are kept encoded; a hit's
   *  content is the row's text). */
  const rowsMentioning = async (w: Fx13World, words: string): Promise<Array<{ id: string; agent: string | null; tool: string | null; kind: string | null; content: string }>> =>
    (await w.store!.query(words, { topK: 200 })).filter((h) => h.content.includes(words)).map((h) => ({
      id: h.nodeId, agent: (h.metadata?.['_writer_agent_id'] as string | undefined) ?? null, tool: (h.metadata?.['tool_name'] as string | undefined) ?? null,
      kind: (h.metadata?.['kind'] as string | undefined) ?? null, content: h.content,
    }))
  const hitsOf = (r: Record<string, unknown>): Array<{ id: string; agent: string | null; content: string }> =>
    ((r['results'] ?? []) as Array<Record<string, unknown>>).map((h) => ({ id: String(h['nodeId'] ?? h['node_id']), agent: ((h['metadata'] ?? {}) as Record<string, unknown>)['_writer_agent_id'] as string | null ?? null, content: String(h['content']) }))
  /** More hits than this recording's session holds in its own agent's scope. */
  const WHOLE_PAGE = 20
  /** `more` is a word of the search beyond the recorded ones. */
  const search2 = async (w: Fx13World, line: number, words: string, withRecord: boolean, page?: number, more?: string): Promise<Record<string, unknown>> => {
    const s = state(w)
    const e = s.events[line]!
    expect(e).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'mcp__treecontext__treecontext_query', tool_input: { query: words } })
    if (withRecord) replayTo(w, line)
    else { replayTo(w, line - 1); s.next = line + 1 } // its PreToolUse reaches no hook
    await drainStaging(w)
    return parseTool(await (await clientOf(w, e)).callTool({ name: 'treecontext_query', arguments: { ...(e['tool_input'] as object), ...(page === undefined ? {} : { top_k: page }), ...(more === undefined ? {} : { query: `${words} ${more}` }) }, _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } }))
  }

  // reading:250
  reg.define(/^the workflow run "r7" of (3) default subagents, among them "agent-a05", launched under the main agent's plan "([^"]+)"$/, async (w: Fx13World, n: unknown, plan: unknown) => {
    const r = await open2(w)
    rs2.set(w, r)
    expect(Object.values(r.agents)).toHaveLength(Number(n))
    replayTo(w, B2_SEARCH - 1)
    await drainStaging(w)
    expect(rowOf(w, state(w).plan!)).toEqual({ content: String(plan), writer: 'main' })
  })
  reg.define(/^its own lane, the launch of "r7" and its script each hold a row mentioning "([^"]+)", and every other subagent of "r7" holds a row mentioning "([^"]+)"$/, async (w: Fx13World, words: unknown, again: unknown) => {
    expect(again).toBe(words)
    const r = rs2Of(w)
    const rows = await rowsMentioning(w, String(words))
    for (const a of Object.values(r.agents)) expect(rows.some((x) => x.agent === a && x.tool === 'Bash'), a).toBe(true)
    // The launch: the captured Workflow call, its input the script.
    expect(rows.some((x) => x.tool === 'Workflow' && x.content.includes('wsearched') && /script:/.test(x.content)), JSON.stringify(rows.map((x) => [x.agent, x.tool, x.content.slice(0, 80)]))).toBe(true)
  })
  reg.define(/^a store holding the lanes of default subagents of earlier, unrelated workflows, each mentioning "([^"]+)"$/, async (w: Fx13World, words: unknown) => {
    const r = rs2Of(w)
    expect(r.earlier).toHaveLength(2)
    const rows = await rowsMentioning(w, String(words))
    for (const a of r.earlier) expect(rows.some((x) => x.agent === a), a).toBe(true)
  })
  reg.define(/^"agent-a05" searches "([^"]+)" without asking for more$/, async (w: Fx13World, words: unknown) => {
    const r = rs2Of(w)
    r.told = await search2(w, B2_SEARCH, String(words), true)
  })
  reg.define(/^the reply "agent-a05" receives draws on its own lane, the launch of "r7", the script captured with the launch and the plan "([^"]+)"$/, async (w: Fx13World, plan: unknown) => {
    const r = rs2Of(w)
    const hits = hitsOf(r.told!)
    const launch = (await rowsMentioning(w, 'CSRF token mismatch')).filter((x) => x.tool === 'Workflow' && x.content.includes('wsearched')).map((x) => x.id)
    expect(launch, 'the launch of r7, its script in its input').toHaveLength(1)
    // Each source is among the hits, and nothing else is.
    expect(hits.some((h) => h.agent === r.agents.b2), JSON.stringify(hits)).toBe(true)
    expect(hits.map((h) => h.id)).toContain(launch[0])
    expect(hits.find((h) => h.id === state(w).plan)?.content).toBe(String(plan))
    for (const h of hits) expect(h.agent === r.agents.b2 || h.id === launch[0] || h.id === state(w).plan, JSON.stringify(h).slice(0, 200)).toBe(true)
  })
  reg.define(/^the reply carries no row of any other subagent of "r7" or of any other workflow$/, async (w: Fx13World) => {
    const r = rs2Of(w)
    const others = [r.agents.b1, r.agents.b3, ...r.earlier]
    expect(hitsOf(r.told!).filter((h) => h.agent !== null && others.includes(h.agent))).toEqual([])
    // Not for want of matches: the whole store holds a row of each of them.
    const rows = await rowsMentioning(w, 'CSRF token mismatch')
    for (const a of others) expect(rows.some((x) => x.agent === a), a).toBe(true)
  })
  reg.define(/^the reply "agent-a05" receives says its own lane and the launch of "r7" were searched$/, (w: Fx13World) => {
    const r = rs2Of(w)
    const searched = String((r.told!['scope'] as Record<string, unknown>)['searched'])
    expect(searched).toContain(`its own lane (workflow-subagent@${r.agents.b2})`)
    expect(searched).toContain(`the launch of the workflow run "${r.run}"`)
  })

  // reading:378
  reg.define(/^a session whose own agent and the workflow run "r7" of (3) default subagents, among them "agent-a05", are live at once$/, async (w: Fx13World, n: unknown) => {
    const r = await open2(w)
    rs2.set(w, r)
    expect(Object.values(r.agents)).toHaveLength(Number(n))
    replayTo(w, B3_SEARCH - 1)
    await drainStaging(w)
    const session = String(r.events[0]!['session_id'])
    // The main agent active beside the live subagents: the time rule cannot tell.
    expect(w.store!.writerStampFor(session).src).toBe('concurrent')
  })
  reg.define(/^the main agent's note "([^"]+)", the subagent "agent-a01"'s summary "([^"]+)", and the subagent "agent-a17"'s tool call whose output mentions "([^"]+)" and whose description alone of these says "(string)"$/, async (w: Fx13World, note: unknown, summary: unknown, words: unknown, more: unknown) => {
    const r = rs2Of(w)
    expect(rowOf(w, state(w).plan!)).toEqual({ content: String(note), writer: 'main' })
    const rows = await rowsMentioning(w, String(words))
    expect(rows.some((x) => x.agent === r.agents.b1 && x.kind === 'subagent-summary' && x.content === String(summary)), JSON.stringify(rows.map((x) => [x.agent, x.kind, x.content.slice(0, 40)]))).toBe(true)
    expect(rows.some((x) => x.agent === r.agents.b3 && x.tool === 'Bash' && x.content.includes(String(words)))).toBe(true)
    // The word is in the three subagents' own calls and in no other row.
    const holders = new Set((await w.store!.query(String(more), { topK: 200 })).map((h) => h.metadata?.['_writer_agent_id']))
    expect([...holders].sort()).toEqual(Object.values(r.agents).sort())
  })
  reg.define(/^(\d+) subagent lanes of that session's chain that have no summary$/, (w: Fx13World, n: unknown) => {
    const r = rs2Of(w)
    const lanes = w.store!.subagentLanes(String(r.events[0]!['session_id']))
    expect(lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY).map((l) => l.agent_id).sort()).toEqual([r.agents.b2, r.agents.b3].sort())
    expect(lanes.filter((l) => l.outcome !== OUTCOME_WITH_SUMMARY)).toHaveLength(Number(n))
  })
  reg.define(/^a search for "(CSRF token mismatch) (string)" comes from an agent of that session the journal cannot tell$/, async (w: Fx13World, words: unknown, more: unknown) => {
    // The recorded call, asked for a page that holds every row in scope: the
    // promise is whose rows answer it, not which three lead. Two prompts of
    // this recording's developer hold the words, and a summary ranks below
    // the developer's words (D1824), so the default page of three has no
    // place for it.
    rs2Of(w).reply = await search2(w, B3_SEARCH, String(words), false, WHOLE_PAGE, String(more))
    expect(hitsOf(rs2Of(w).reply!).length, 'every row in scope is on the page').toBeLessThan(WHOLE_PAGE)
  })
  reg.define(/^the search reply returns the note and the summary as hits, and no tool call of "agent-a17"$/, (w: Fx13World) => {
    const r = rs2Of(w)
    const hits = hitsOf(r.reply!)
    expect(hits.map((h) => h.id)).toContain(state(w).plan)
    expect(hits.some((h) => h.agent === r.agents.b1 && h.content === 'CSRF token mismatch seen.'), JSON.stringify(hits)).toBe(true)
    expect(hits.filter((h) => h.agent === r.agents.b3)).toEqual([])
  })
  reg.define(/^the search reply names "agent-a17" as a breadcrumb and ends with the line counting (\d+) subagent lanes of that session's chain with no summary$/, (w: Fx13World, n: unknown) => {
    const r = rs2Of(w)
    const trails = r.reply!['trails'] as { lanes: Array<{ run: string; agent_id: string; holds: string }> }
    expect(trails.lanes.filter((l) => l.run === r.run && l.holds === '4 of the 4 words').map((l) => l.agent_id), JSON.stringify(trails)).toContain(r.agents.b3)
    const keys = Object.keys(r.reply!)
    expect(keys[keys.length - 1]).toBe('lanes_with_no_summary')
    expect(String(r.reply!['lanes_with_no_summary'])).toMatch(new RegExp(`^${String(n)} subagent lanes of this session's chain have no summary, `))
  })
  reg.define(/^the search reply says the caller could not be told, and that this is why it was answered so$/, (w: Fx13World) => {
    const scope = rs2Of(w).reply!['scope'] as Record<string, unknown>
    expect(String(scope['caller'])).toMatch(/^the caller could not be told apart: .+, so this search is answered as the session's own agent's would be, from its own lane$/)
    expect(scope['caller_record']).toBe("no record of this call's caller was found")
  })
  reg.define(/^"agent-a05" searches "(CSRF token mismatch) (string)" and the journal can tell it is that default subagent$/, async (w: Fx13World, words: unknown, more: unknown) => {
    rs2Of(w).told = await search2(w, B2_SEARCH, String(words), true, undefined, String(more))
  })
  reg.define(/^the reply "agent-a05" receives says its own lane and the launch of "r7" were searched, names no lane as a breadcrumb and carries no line counting lanes with no summary$/, (w: Fx13World) => {
    const r = rs2Of(w)
    const searched = String((r.told!['scope'] as Record<string, unknown>)['searched'])
    expect(searched).toContain(`its own lane (workflow-subagent@${r.agents.b2})`)
    expect(searched).toContain(`the launch of the workflow run "${r.run}"`)
    // The same store gave the untold search both (above): a subagent gets neither.
    expect(r.reply!['trails']).toBeDefined()
    expect(r.told!['trails']).toBeUndefined()
    expect(r.told!['words_no_hit_holds']).toBeUndefined()
    expect(r.told!['lanes_with_no_summary']).toBeUndefined()
  })
}

