/**
 * A subagent's search, as Claude Code 2.1.332 sends it (r-search.ndjson, a
 * session typed by a script): the journal cannot tell the caller.
 *
 * D545, D546 and D646 say a workflow's default subagent that searches is
 * answered from its own lane and its launch. The registry tells a caller by
 * one rule (session-registry.ts resolveWriter): exactly one subagent live and
 * the session's own agent silent since it started. In this recording the
 * workflow's launch returns to the main agent AFTER the first start (the
 * Workflow tool's PostToolUse, PostToolBatch, its message and its Stop are the
 * main agent's events at lines 14 to 18, the first SubagentStart is line 15),
 * so every later search reads as made beside an active main agent
 * ("concurrent"), whatever the subagent is doing. The same holds for the
 * Agent tool's subagent (its PostToolUse comes right after its start: the
 * client starts it asynchronously) and for a lone reviewer. Of the 8 recorded
 * searches by a subagent, none is told.
 *
 * What the recording offers is the caller's own PreToolUse (line 38 and the
 * others: `agent_id` and `agent_type`, the call's `tool_use_id`), which the
 * install does not wire (PreToolUse is not among the hooks), and the call id
 * Claude Code puts in the request's `_meta`, which the query tool does not
 * read (the insert tool does, D837).
 *
 * `it.fails`: green while the product is as the recording shows it, red the
 * day a search by a workflow subagent is told. Then the five scenarios held in
 * the register for it (reading:250, 269, 276, 365, 378) can bind.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const SEARCH_BY_FIRST_SUBAGENT = 38
const PLAN_INSERT = 6

describe('the search of a workflow subagent in r-search (2.1.332)', () => {
  it.fails('is answered as that subagent: its own lane, its run\'s launch and the plan', async () => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'r-search.ndjson')
    const session = String(events[0]!['session_id'])
    const client = await mcpOver(w, { ccSessionId: session, projectDir: w.proj! })
    const replies: Record<string, string> = {}
    const replay = (from: number, to: number): void => { replayRecordedSession(w, events, { lines: (l) => l >= from && l <= to, insertReplies: replies }) }
    // The plan note, made through this build's server at its recorded moment.
    replay(0, PLAN_INSERT)
    const plan = events[PLAN_INSERT]!
    const made = await client.callTool({ name: 'treecontext_insert', arguments: plan['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(plan['tool_use_id']) } }) as { content: Array<{ text: string }> }
    replies[String(plan['tool_use_id'])] = made.content[0]!.text
    replay(PLAN_INSERT + 1, SEARCH_BY_FIRST_SUBAGENT)
    await drainStaging(w)
    const search = events[SEARCH_BY_FIRST_SUBAGENT]!
    expect(search).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'mcp__treecontext__treecontext_query', agent_type: 'workflow-subagent' })
    const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: search['tool_input'] as never }))
    const scope = reply['scope'] as Record<string, unknown>
    // As it should be: the caller is the recorded subagent and its search says
    // its own lane was searched.
    expect(scope['writer']).toBe(`workflow-subagent@${String(search['agent_id'])}`)
    expect(String(scope['searched'])).toContain('its own lane')
  }, 120_000)
})
