/**
 * Unit u17 of beta.6 batch 5 (D1780): a subagent lane from before beta.5
 * with no end on record. The earlier build's registrations are the
 * stand-in's (standins.ts registeredByAnEarlierBuild); everything this
 * release does goes through its real hooks and its server.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, runHook, type CaptureWorld } from '../capture-harness.js'
import { registeredByAnEarlierBuild } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'

interface U17World extends CaptureWorld {
  u17?: { atWork: string[]; reply?: Record<string, unknown> }
}

const DAY = 86_400
const before = (days: number): number => Math.floor(Date.now() / 1000) - days * DAY

const start = (w: U17World, source: 'startup' | 'resume'): void => {
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source })
}
const subagent = (w: U17World, agentId: string): void => {
  runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: agentId, agent_type: 'general-purpose' })
}
/** A call of the query tool by a caller the journal cannot tell, answered as the session's own agent over the whole store (D646). */
const query = async (w: U17World, args: Record<string, unknown>): Promise<void> => {
  const client = await mcpOver(w)
  w.u17!.reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: args }))
}

export const workflowReadingU17Definer = (reg: Registry<U17World>): void => {
  reg.define(/^a store holding (6) subagent lanes registered before 0\.1\.0-beta\.5 that never sent a stop, and (2) lanes of today still running$/, async (w: U17World, old: unknown, running: unknown) => {
    await openCaptureWorld(w)
    registeredByAnEarlierBuild(w, 'session-of-an-earlier-build', { at: before(30), subagents: Array.from({ length: Number(old) }, (_, i) => `aold${String(i)}`) })
    start(w, 'startup')
    w.u17 = { atWork: Array.from({ length: Number(running) }, (_, i) => `anew${String(i)}`) }
    for (const id of w.u17.atWork) subagent(w, id)
  })

  reg.define(/^the main agent makes an ordinary search$/, async (w: U17World) => {
    await query(w, { query: 'login' })
  })

  reg.define(/^the search reply's last line counts (2) lanes not yet ended and (6) with no end recorded, from before 0\.1\.0-beta\.5$/, (w: U17World, live: unknown, old: unknown) => {
    const reply = w.u17!.reply!
    expect(Object.keys(reply).at(-1)).toBe('lanes_with_no_summary')
    expect(reply['lanes_with_no_summary']).toBe(`${String(Number(live) + Number(old))} subagent lanes have no summary, ${String(live)} of them not yet ended and ${String(old)} with no end recorded, from before 0.1.0-beta.5; `
      + 'list them with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.')
  })

  reg.define(/^a session registered before 0\.1\.0-beta\.5 and resumed with this release, with a subagent at work$/, async (w: U17World) => {
    await openCaptureWorld(w)
    registeredByAnEarlierBuild(w, w.sessionId!, { at: before(30), subagents: [] })
    start(w, 'resume')
    w.u17 = { atWork: ['aresumed'] }
    subagent(w, 'aresumed')
  })

  reg.define(/^the main agent lists the lanes with no summary that are not yet ended$/, async (w: U17World) => {
    await query(w, { list_lanes_with_no_summary: { outcome: 'not yet ended' } })
  })

  reg.define(/^that subagent's lane is listed$/, (w: U17World) => {
    const lanes = (w.u17!.reply!['list_lanes_with_no_summary'] as { lanes: Array<{ agent_id: string; outcome: string }> }).lanes
    expect(lanes.map((l) => [l.agent_id, l.outcome])).toEqual(w.u17!.atWork.map((id) => [id, 'not yet ended']))
  })
}
