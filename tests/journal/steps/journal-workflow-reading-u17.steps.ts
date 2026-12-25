/**
 * Unit u17 of beta.6 batch 5 (D1780): a subagent lane from before beta.5
 * with no end on record. The earlier build's registrations are the
 * stand-in's (standins.ts registeredByAnEarlierBuild); everything this
 * release does goes through its real hooks and its server.
 *
 * "The main agent" is one: its server reads the session by the marker the
 * session-start hook wrote for its client's process, and each of its calls
 * carries the record its client's PreToolUse hook leaves (leaveCallRecord).
 * So the count line is of its own /clear chain (D748), and the six old
 * lanes are of the session it typed /clear in (unit u34-test-debt; before,
 * the caller was nobody the journal knows and the count store-wide).
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, runHook, type CaptureWorld } from '../capture-harness.js'
import { leaveCallRecord, recordedSession, registeredByAnEarlierBuild, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { writeSessionBeacon } from '../../../src/session-beacon.js'

interface U17World extends CaptureWorld {
  u17?: { atWork: string[]; reply?: Record<string, unknown> }
}

const DAY = 86_400
const before = (days: number): number => Math.floor(Date.now() / 1000) - days * DAY

const start = (w: U17World, source: 'clear' | 'resume'): void => {
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source })
}
const subagent = (w: U17World, agentId: string): void => {
  runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: agentId, agent_type: 'general-purpose' })
}
/** A call of the query tool by the session's main agent, as Claude Code makes
 *  it known: the server its client's process started (this one, the hooks'
 *  parent), and the call's own record, which alone names the session on
 *  Windows (D1810). */
const query = async (w: U17World, args: Record<string, unknown>): Promise<void> => {
  const client = await mcpOver(w, { claudePid: process.pid, claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
  const callId = leaveCallRecord(w.dbPath!, { session: w.sessionId!, tool: 'treecontext_query', at: Date.now() / 1000 })
  w.u17!.reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: args, _meta: { 'claudecode/toolUseId': callId } }))
}

export const workflowReadingU17Definer = (reg: Registry<U17World>): void => {
  reg.define(/^a store holding (6) subagent lanes registered before 0\.1\.0-beta\.5 that never sent a stop, and (2) lanes of today still running$/, async (w: U17World, old: unknown, running: unknown) => {
    await openCaptureWorld(w)
    // The earlier build's session, whose marker its own start left for the
    // client's process; the developer types /clear in it once this release
    // is installed. A resume would settle the six as ended without a stop
    // event; a /clear carries them (D490).
    const cleared = 'session-of-an-earlier-build'
    registeredByAnEarlierBuild(w, cleared, { at: before(30), subagents: Array.from({ length: Number(old) }, (_, i) => `aold${String(i)}`) })
    writeSessionBeacon(w.dbPath!, process.pid, cleared, w.proj!, { rewrite: true })
    start(w, 'clear')
    w.u17 = { atWork: Array.from({ length: Number(running) }, (_, i) => `anew${String(i)}`) }
    for (const id of w.u17.atWork) subagent(w, id)
  })

  reg.define(/^the main agent makes an ordinary search$/, async (w: U17World) => {
    await query(w, { query: 'login' })
  })

  reg.define(/^the search reply's last line counts (2) lanes not yet ended and (6) with no end recorded, from before 0\.1\.0-beta\.5$/, (w: U17World, live: unknown, old: unknown) => {
    const reply = w.u17!.reply!
    expect(Object.keys(reply).at(-1)).toBe('lanes_with_no_summary')
    expect(reply['lanes_with_no_summary']).toBe(`${String(Number(live) + Number(old))} subagent lanes of this session's chain have no summary, ${String(live)} of them not yet ended and ${String(old)} with no end recorded, from before 0.1.0-beta.5; `
      + 'list them (the list reaches the whole store, not only this chain) with treecontext_query and list_lanes_with_no_summary, narrowed by time, agent type, label, run or outcome.')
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

  // ── D1849 (unit u29): the status's entry for an open run ──
  reg.define(/^a workflow's run still open with (3) subagents at work, and (1) more lane of it registered before 0\.1\.0-beta\.5 that never recorded an end$/, async (w: U17World, live: unknown, old: unknown) => {
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 27 })
    w.sessionId = String(events[27]!['session_id'])
    const runs = rawAll<{ run: string }>(w, "SELECT DISTINCT workflow_run AS run FROM session_registry WHERE workflow_run IS NOT NULL")
    expect(runs).toHaveLength(1)
    const run = runs[0]!.run
    expect(rawAll(w, 'SELECT agent_id FROM session_registry WHERE workflow_run = ? AND stopped_at IS NULL', run)).toHaveLength(Number(live))
    registeredByAnEarlierBuild(w, 'session-of-an-earlier-build', { at: before(30), subagents: Array.from({ length: Number(old) }, (_, i) => `aold${String(i)}`), run })
    w.u17 = { atWork: [run] }
  })
  reg.define(/^the main agent calls status$/, async (w: U17World) => {
    const client = await mcpOver(w, { ccSessionId: w.sessionId! })
    w.u17!.reply = parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
  })
  reg.define(/^the run's entry counts (\d+) subagents, (\d+) ended, (\d+) not yet ended and (\d+) with no end recorded, from before 0\.1\.0-beta\.5$/, (w: U17World, total: unknown, ended: unknown, live: unknown, old: unknown) => {
    const { open } = w.u17!.reply!['workflow_runs'] as { open: Array<Record<string, unknown>> }
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({
      run: w.u17!.atWork[0], subagents: Number(total), ended: Number(ended), not_yet_ended: Number(live), 'no end recorded (from before 0.1.0-beta.5)': Number(old), gave_no_stop: 0,
    })
  })
}
