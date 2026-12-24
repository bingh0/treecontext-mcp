/**
 * Unit u16-seat (D1776, amending D374): the last place of a session's own
 * search goes to the newest live plan, its own /clear chain's before the
 * checkout's.
 *
 * Every session is started by the real SessionStart hook, every pointer is
 * written through the server's own insert tool, every captured turn comes
 * through the real prompt hook and the production drain, and every search is
 * the query tool as the handshake makes it, by the session under test. The
 * workflow's session is a recording of Claude Code 2.1.328 replayed through
 * the commands install writes, its rows then dated three weeks back; only its
 * subagent's stop is run with other closing words, since the report's wording
 * is the ranking's subject here and not a claim about the client.
 */
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { FlatStore } from '../../../src/flat-store.js'
import { SUBAGENT_SUMMARY_KIND } from '../../../src/run-kinds.js'
import { WORKFLOW_SUBAGENT_AGENT_TYPE } from '../../../src/persistence/session-registry.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { writeSessionBeacon } from '../../../src/session-beacon.js'
import { drainStaging, runHook } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { clear, mcpNote, now } from './journal-reorientation.steps.js'
import { openGitWorld, type OrchestrationWorld } from './journal-orchestration.steps.js'

const DAY = 86_400
const PAGE = 3
/** The recording whose one workflow has one subagent, and its lines. */
const WORKFLOW = { version: '2.1.328', file: 'workflow-1-subagent-1-call.ndjson' }

interface Seat {
  /** The plan the page must hold (scenario 1), its words. */
  plan?: { id: string; text: string }
  /** The live pointers written beside it. */
  others?: string[]
  report?: string
  /** Scenario 2: each session with its own chapter. */
  first?: { session: string; id: string; text: string }
  second?: { session: string; id: string; text: string }
  words?: string
  reply?: Record<string, unknown>
}
type W = OrchestrationWorld & { seat?: Seat }

const hitsOf = (reply: Record<string, unknown>): string[] => (reply['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)

/** The search as `session` makes it: a client under that session's id. */
async function searchBy(w: W, session: string, query: string): Promise<Record<string, unknown>> {
  await mcpOver(w, { ccSessionId: session, projectDir: w.repo! })
  w.clientSession = session
  const reply = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query } }))
  expect(reply['scope'], JSON.stringify(reply).slice(0, 1000)).toMatchObject({ lane: 'main' })
  return reply
}

/** The page the same search gives with no place kept for a pointer: what
 *  the words and their ages earn. The scenario means something only where
 *  the plan is not on it. */
async function earnedPage(w: W, query: string): Promise<string[]> {
  return (await (w.store as FlatStore).query(query, { topK: PAGE, lane: 'main', recencyWeight: 0.25, chapterPlacement: false })).map((h) => h.nodeId)
}

/** A new session in the main checkout, by the real SessionStart hook. */
function startInMain(w: W): string {
  w.sessionId = `cc-${randomBytes(6).toString('hex')}`
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', cwd: w.repo! })
  return w.sessionId
}

const metaOf = (w: W, id: string): Record<string, unknown> =>
  JSON.parse(rawAll<{ m: string }>(w, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', id)[0]!.m) as Record<string, unknown>
const writtenAt = (w: W, id: string): number => rawAll<{ t: number }>(w, 'SELECT created_at AS t FROM nodes WHERE node_id = ?', id)[0]!.t

export function newestPlanSeatSteps(reg: Registry<W>): void {
  // ── the day's plan on the orientation page ──
  reg.define(/^a main checkout session whose newest live chapter summary of today says "([^"]+)"$/, async (w: W, text$: unknown) => {
    await openGitWorld(w)
    const text = String(text$)
    const r = await mcpNote(w, text, { next_session: true }, { at: now() - 1800 })
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    w.seat = { plan: { id: String(r['node_id']), text } }
  })
  reg.define(/^(\d+) live decisions and findings of the main lane from the past three weeks, each saying what to do next$/, async (w: W, n$: unknown) => {
    const n = Number(n$)
    const parts = ['parser', 'valve', 'lock', 'export', 'drain', 'budget', 'schema', 'window', 'beacon', 'sidecar']
    const ids: string[] = []
    for (let i = 0; i < n; i++) {
      const kind = i % 2 === 0 ? 'decision' : 'finding'
      // The oldest three weeks back, the newest a day old.
      const at = now() - Math.round(21 * DAY - (20 * DAY * i) / Math.max(1, n - 1))
      const r = await mcpNote(w, `${kind} ${i} on the ${parts[i % parts.length]!}: I was working on case ${i}; the next step was to run it again`, { next_session: true, kind }, { at })
      ids.push(String(r['node_id']))
    }
    for (const id of ids) {
      const m = metaOf(w, id)
      expect(m).toMatchObject({ next_session: true, _writer: 'main' })
      expect(writtenAt(w, id)).toBeLessThan(writtenAt(w, w.seat!.plan!.id))
    }
    expect(new Set(ids).size).toBe(n)
    w.seat!.others = ids
  })
  reg.define(/^a workflow's subagent that handed back a long report three weeks ago, saying what it worked on and its next step$/, async (w: W) => {
    const events = recordedSession(WORKFLOW.version, WORKFLOW.file)
    const stop = events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_type'] === WORKFLOW_SUBAGENT_AGENT_TYPE)
    expect(stop).toBeGreaterThan(0)
    replayRecordedSession(w, events, { lines: (l) => l < stop })
    const report = ['What I was working on: the retention sweep, case by case. What the next step was:',
      ...Array.from({ length: 60 }, (_, i) => `case ${i}: I was working on the step before; the next step was to run step ${i} again`)].join('\n')
    const recorded = events[stop]!
    runHook(w, 'subagent-stop', {
      hook_event_name: 'SubagentStop', session_id: recorded['session_id'], agent_id: recorded['agent_id'], agent_type: recorded['agent_type'],
      stop_hook_active: false, agent_transcript_path: join(w.proj!, 'no-transcript.jsonl'), last_assistant_message: report,
    })
    replayRecordedSession(w, events, { lines: (l) => l > stop })
    await drainStaging(w)
    // The session was three weeks ago: its rows dated back, as mcpNote dates a note.
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare('UPDATE nodes SET created_at = created_at - ? WHERE session_key = ?').run(21 * DAY, String(recorded['session_id'])) } finally { raw.close() }
    const summary = rawAll<{ node_id: string; content: string | Buffer | null; created_at: number; m: string }>(w,
      "SELECT node_id, content, created_at, metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?", SUBAGENT_SUMMARY_KIND)
    expect(summary).toHaveLength(1)
    expect(decodeContent(summary[0]!.content)).toBe(report)
    expect(typeof (JSON.parse(summary[0]!.m) as Record<string, unknown>)['run'], 'a lane of the workflow\'s run').toBe('string')
    expect(now() - summary[0]!.created_at).toBeGreaterThan(20 * DAY)
    w.seat!.report = summary[0]!.node_id
  })
  reg.define(/^a new session in the main checkout searches "([^"]+)"$/, async (w: W, q$: unknown) => {
    const query = String(q$)
    // What the words earn: older pointers and reports, never the plan.
    const earned = await earnedPage(w, query)
    expect(earned).toHaveLength(PAGE)
    expect(earned).not.toContain(w.seat!.plan!.id)
    expect(earned.some((id) => w.seat!.others!.includes(id)), 'a live decision or finding on the page, which once stood in for the plan').toBe(true)
    w.seat!.reply = await searchBy(w, startInMain(w), query)
  })
  reg.define(/^today's chapter summary is among the three hits, in the last place or higher$/, (w: W) => {
    const hits = hitsOf(w.seat!.reply!)
    expect(hits).toHaveLength(PAGE)
    expect(hits, JSON.stringify(w.seat!.reply!['results']).slice(0, 2000)).toContain(w.seat!.plan!.id)
  })

  // ── the session's own plan before a newer one of another session ──
  reg.define(/^two sessions in the main checkout, each holding a live chapter summary, the other session's written later$/, async (w: W) => {
    await openGitWorld(w)
    const chapterBy = async (session: string, text: string, at: number): Promise<{ session: string; id: string; text: string }> => {
      w.sessionId = session
      const r = await mcpNote(w, text, { next_session: true }, { at })
      expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
      return { session, id: String(r['node_id']), text }
    }
    const first = await chapterBy(w.sessionId!, 'plan: the ledger import, its header row first', now() - 7200)
    const second = await chapterBy(startInMain(w), 'plan: the ledger totals, the rounding first', now() - 3600)
    expect(writtenAt(w, second.id)).toBeGreaterThan(writtenAt(w, first.id))
    for (const c of [first, second]) expect(metaOf(w, c.id)).toMatchObject({ next_session: true, _cc_session_id: c.session })
    w.seat = { first, second, words: 'ledger plan totals import cents column' }
  })
  reg.define(/^later turns of both sessions that match the search better than either chapter summary$/, async (w: W) => {
    for (const session of [w.seat!.first!.session, w.seat!.second!.session]) {
      for (const which of ['import', 'totals']) {
        runHook(w, 'user-prompt-submit', {
          session_id: session, hook_event_name: 'UserPromptSubmit', cwd: w.repo!,
          prompt: `the ledger plan: the ${which} of the cents column, totals and import (${session.slice(-4)})`,
        })
      }
    }
    await drainStaging(w)
    const earned = await earnedPage(w, w.seat!.words!)
    expect(earned).toHaveLength(PAGE)
    for (const c of [w.seat!.first!, w.seat!.second!]) expect(earned).not.toContain(c.id)
  })
  reg.define(/^the first session, after a clear, searches words both chapters hold$/, async (w: W) => {
    const { first, second, words } = w.seat!
    for (const c of [first!, second!]) expect(words!.split(' ').filter((x) => c.text.includes(x)).length, c.text).toBeGreaterThan(0)
    // The process the /clear runs in is the first session's (the beacon names it).
    writeSessionBeacon(w.dbPath!, process.pid, first!.session, w.repo!, { rewrite: true })
    w.sessionId = first!.session
    clear(w)
    expect(w.sessionId).not.toBe(first!.session)
    w.seat!.reply = await searchBy(w, w.sessionId!, words!)
  })
  reg.define(/^the first session's own chapter takes the page's last place$/, (w: W) => {
    const hits = hitsOf(w.seat!.reply!)
    expect(hits).toHaveLength(PAGE)
    expect(hits[PAGE - 1]).toBe(w.seat!.first!.id)
    expect(hits).not.toContain(w.seat!.second!.id)
  })
  reg.define(/^it is the chapter the first session's packet shows after the clear$/, (w: W) => {
    expect(w.packet).toContain(w.seat!.first!.id)
    expect(w.packet).not.toContain(w.seat!.second!.id)
  })
  reg.define(/^a session with no chapter of its own gets the other session's, the checkout's newest$/, async (w: W) => {
    const hits = hitsOf(await searchBy(w, startInMain(w), w.seat!.words!))
    expect(hits).toHaveLength(PAGE)
    expect(hits[PAGE - 1]).toBe(w.seat!.second!.id)
  })
}
