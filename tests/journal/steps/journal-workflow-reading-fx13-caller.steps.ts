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
 * Not bound, and why (the unit's report): reading:250 (no other subagent's
 * lane of the run holds the phrase), reading:276 (no earlier default-subagent
 * run), reading:365 (the worktree main agent searches before any helper of
 * its starts, so no breadcrumb) and reading:378 (no summary or trail of a
 * registered subagent of session 1 mentions the phrase). They wait on the
 * recording rec-b6-r-search-2.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import type { Client } from '@modelcontextprotocol/client'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'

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
}
