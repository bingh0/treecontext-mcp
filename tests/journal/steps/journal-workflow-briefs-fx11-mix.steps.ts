/**
 * journal-workflow-briefs: a brief for `general-purpose` reaches its
 * subagents outside a workflow and inside one (D534), from r-legs-gp
 * (2.1.332) alone (D1338: it was a join of r-legs and
 * agent-tool-background-return until then).
 *
 * r-legs-gp is one session typed by a script: three briefs of the main
 * agent (for the types general-purpose, reviewer and builder, run
 * "login-rework", keys "gp", "review", "build"), three Agent-tool subagents
 * (a general-purpose one, a reviewer and a builder) and a workflow whose one
 * subagent is a `general-purpose` that writes a checkpoint. Only the gp brief
 * is written, by the recorded insert through this build's server at its
 * recorded moment (D802's bridge); so is the workflow subagent's
 * checkpoint. The other recorded inserts are echoes the hooks make.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver } from '../world.js'
import { type RunWorld, stringSteps, openRunWorld, startContext } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, type ReplayedEvent } from '../standins.js'
import { drainStaging } from '../capture-harness.js'
import { taskNotificationOf, workflowLaunchOf } from '../../../src/workflow-runs.js'

interface Fx11BriefsWorld extends RunWorld {
  gpb?: {
    events: Array<Record<string, unknown>>
    gp: string
    toolStart: string
    toolStartAt: number
    contextOfTool?: string | null
    contextOfWorkflow?: string | null
    fired: ReplayedEvent[]
    resultAt: number
    checkpointAt: number
  }
}

const VERSION = '2.1.332'
const FILE = 'r-legs-gp.ndjson'
const sql = <T>(w: RunWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

export const workflowBriefsFx11MixDefiner = (reg: Registry<Fx11BriefsWorld>): void => {
  const define = stringSteps(reg)
  const BRIEF_TEXT = 'Do the one small task you are given and checkpoint it.'
  let client: Awaited<ReturnType<typeof mcpOver>> | null = null
  const replies: Record<string, string> = {}
  let from = 0

  const upTo = (w: Fx11BriefsWorld, to: number, skip: (e: Record<string, unknown>) => boolean = () => false): ReplayedEvent[] => {
    const start = from
    const out = replayRecordedSession(w, w.gpb!.events, { lines: (l, e) => l >= start && l <= to && !skip(e), insertReplies: replies })
    from = Math.max(from, to + 1)
    return out
  }
  const insertThrough = async (w: Fx11BriefsWorld, line: number): Promise<void> => {
    w.gpb!.fired.push(...upTo(w, line))
    const pre = w.gpb!.events[line]!
    const res = await client!.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }) as { content: Array<{ type: string; text: string }> }
    replies[String(pre['tool_use_id'])] = res.content[0]!.text
    await drainStaging(w)
  }

  define(/^a brief addressed to the agent type `general-purpose` naming the run "login-rework" and the key "gp"$/, async (w) => {
    const events = recordedSession(VERSION, FILE)
    const gpAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert'
      && (e['tool_input'] as { metadata?: Record<string, unknown> }).metadata?.['brief_for'] === 'general-purpose')
    expect(events[gpAt]!['tool_input']).toMatchObject({ content: BRIEF_TEXT, metadata: { kind: 'brief', run: 'login-rework', key: 'gp', brief_for: 'general-purpose' } })
    // The two general-purpose starts of the one recording: the Agent tool's
    // (before the workflow is launched) and the workflow's (after).
    const launchAt = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)
    const starts = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'general-purpose' ? [i] : []))
    expect(starts, 'one general-purpose start by the Agent tool, one by the workflow').toHaveLength(2)
    const [toolStartAt, gpStartAt] = starts as [number, number]
    expect([toolStartAt < launchAt, gpStartAt > launchAt]).toEqual([true, true])
    const toolStart = events[toolStartAt]!
    const gp = events[gpStartAt]!
    const checkpointAt = events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['agent_id'] === gp['agent_id'] && e['tool_name'] === 'mcp__treecontext__treecontext_insert')
    const resultAt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.status === 'completed')
    expect([checkpointAt, resultAt].every((n) => n > 0)).toBe(true)
    await openRunWorld(w, { sessionStart: false })
    clientRunFilesBeside(w, VERSION, FILE)
    const own = w.client
    client = await mcpOver(w, { ccSessionId: String(events[0]!['session_id']), projectDir: w.proj! })
    if (own !== undefined) w.client = own
    else delete w.client
    from = 0
    w.gpb = { events, gp: String(gp['agent_id']), toolStart: String(toolStart['agent_id']), toolStartAt, fired: [], resultAt, checkpointAt }
    // The session to the first turn's stop: the briefs, the gp one written.
    const second = events.findIndex((e, i) => i > 0 && e['hook_event_name'] === 'UserPromptSubmit' && i > gpAt + 1)
    await insertThrough(w, gpAt)
    w.gpb.fired.push(...upTo(w, second - 1))
    await drainStaging(w)
  })

  define(/^the main agent starts a `general-purpose` subagent through the Agent tool, and a workflow starts a `general-purpose` subagent that writes checkpoint number 1 under the key "gp" and its result arrives$/, async (w) => {
    const g = w.gpb!
    // The Agent-tool half: the recording's own start of its general-purpose subagent.
    const toolFired = upTo(w, g.toolStartAt)
    const toolStart = toolFired.find((f) => f.line === g.toolStartAt)!
    expect(toolStart.hooks).toEqual(['subagent-start'])
    g.contextOfTool = startContext(toolStart.stdout.join(''))
    g.fired.push(...toolFired)
    // The workflow half: the rest of the session through the result, the gp subagent's checkpoint made through this build.
    g.fired.push(...upTo(w, g.checkpointAt - 1))
    await insertThrough(w, g.checkpointAt)
    // What the server's drain lands before the result arrives, seconds later in the recording.
    g.fired.push(...upTo(w, g.resultAt - 1))
    await drainStaging(w)
    g.fired.push(...upTo(w, g.resultAt))
    const start = g.fired.find((f) => f.event === 'SubagentStart' && f.payload['agent_id'] === g.gp)!
    g.contextOfWorkflow = startContext(start.stdout.join(''))
  })

  define(/^the context the subagent-start hook emits for the Agent tool's subagent carries the brief$/, (w) => {
    const brief = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief' AND json_extract(metadata_json, '$.brief_for') = 'general-purpose'")
    expect(brief).toHaveLength(1)
    expect(w.gpb!.contextOfTool, 'the Agent tool\'s subagent was handed a context').not.toBeNull()
    expect(w.gpb!.contextOfTool).toContain(BRIEF_TEXT)
    expect(w.gpb!.contextOfTool).toContain('"login-rework"')
    expect(w.gpb!.contextOfTool).toContain('"gp"')
  })

  define(/^the context the subagent-start hook emits for the workflow's `general-purpose` subagent carries the brief$/, (w) => {
    expect(w.gpb!.contextOfWorkflow, 'the workflow\'s subagent was handed a context').not.toBeNull()
    expect(w.gpb!.contextOfWorkflow).toContain(BRIEF_TEXT)
    expect(w.gpb!.contextOfWorkflow).toContain('"login-rework"')
    expect(w.gpb!.contextOfWorkflow).toContain('"gp"')
  })

  define(/^the line beside the workflow's result names the workflow's subagent with the run "login-rework" and checkpoint number 1$/, (w) => {
    const g = w.gpb!
    const f = g.fired.find((x) => x.line === g.resultAt)!
    const beside = f.stdout.join('')
    const ctx = ((JSON.parse(beside.trim()) as Record<string, unknown>)['hookSpecificOutput'] as Record<string, unknown>)['additionalContext'] as string
    const n = sql<{ n: number }>(w, "SELECT json_extract(metadata_json, '$._checkpoint_number') AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$.run') = 'login-rework' AND json_extract(metadata_json, '$.key') = 'gp'")
    expect(n.map((r) => r.n)).toEqual([1])
    expect(ctx).toMatch(new RegExp(`"${g.gp}"[^;]*, under the brief of the run "login-rework" and the key "gp", writing checkpoint 1 there`))
  })
}
