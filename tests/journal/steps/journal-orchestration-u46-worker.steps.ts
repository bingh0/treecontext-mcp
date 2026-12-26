/**
 * Unit u46-summary-preview-workers (D1912, D1913): whose Claude Code's summary
 * of a worker's own conversation is.
 *
 * The worker is started by the real ticket door (`spawnWorker`); the process
 * it launches is the stand-in (standins.ts), which writes the environment the
 * door gave it to a file and waits. While it runs, the hooks fire as the
 * recorded `claude -p` session's did, holding that ticket and that lane, as
 * a client's hooks inherit its environment. The recording is of a session
 * with no ticket: nobody recorded a worker of ours that was compacted.
 */
import { expect } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { recordedSession, replayRecordedSession, runWorker } from '../standins.js'
import { drainStaging, runHook } from '../capture-harness.js'
import { TICKET_ENV, WORKER_SESSION_ENV } from '../../../src/ticket.js'
import { laneStampOf, summariesIn } from './journal-orchestration-u41-summary.steps.js'
import { clockAt } from './journal-workflow-continuity-ends.steps.js'
import { openGitWorld, type OrchestrationWorld } from './journal-orchestration.steps.js'

type Ev = Record<string, unknown>
/** The worker, its recording and what the store holds of it. */
interface Worker { role: string; events: Ev[]; sent: Ev; main: string; lane: string; report: string; nodeId: string; at: number }
type W = OrchestrationWorld & { u46w?: Worker }
type Entry = { nodeId: string; content: string; whose?: string; metadata?: Ev | null }

const wordsOf = (text: string): string => text.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((x) => x !== '').slice(0, 9).join(' ')

export function workerSummarySteps(reg: Registry<W>): void {
  // ── D1912, D1913: a worker's own compaction summary ──
  reg.define(/^a main checkout session that starts a "([^"]+)" worker through the ticket door, a headless Claude Code whose events are those of the recorded session "([^"]+)"$/, async (w: W, role$: unknown, name$: unknown) => {
    await openGitWorld(w)
    w.facts = {}
    w.legs = {}
    const [version, name] = String(name$).split('/')
    const events = recordedSession(version!, `${name!}.ndjson`)
    const sent = events.filter((e) => e['hook_event_name'] === 'PostCompact')
    expect(sent).toHaveLength(1)
    expect(sent[0]!['agent_id'], 'the session\'s own conversation was compacted').toBeUndefined()
    w.u46w = { role: String(role$), events, sent: sent[0]!, main: w.sessionId!, lane: '', report: '', nodeId: '', at: 0 }
  })
  reg.define(/^every event reaches the hooks install wires while the worker runs, the worker reports "([^"]+)", and ingestion runs$/, async (w: W, report$: unknown) => {
    const u = w.u46w!
    u.report = String(report$)
    const go = join(w.home!, 'compacted-worker-go')
    const envFile = join(w.home!, 'compacted-worker-env.json')
    const out = await runWorker(w, {
      spawner: 'library', prompt: 'write the doctor table',
      ticket: { run: 'r-docs', key: 'doctor-table', role: u.role, parent: { id: u.main, cli: 'claude-code' } },
      plan: { first: { envTo: envFile, waitFor: go, print: u.report } },
    }, 'compacted-worker', async () => {
      for (const until = Date.now() + 60_000; !existsSync(`${go}.ready`) && Date.now() < until;) await new Promise((r) => setTimeout(r, 20))
      const env = JSON.parse(readFileSync(envFile, 'utf8')) as Record<string, string>
      const fired = replayRecordedSession(w, u.events, { env: { [TICKET_ENV]: env[TICKET_ENV]!, [WORKER_SESSION_ENV]: env[WORKER_SESSION_ENV]! } })
      expect(fired.filter((f) => f.event === 'PostCompact').map((f) => f.hooks)).toEqual([['post-compact']])
      writeFileSync(go, 'go')
    })
    expect(out.exitCode).toBe(0)
    u.lane = out.sessionId!
    await drainStaging(w)
  })
  reg.define(/^the store holds one entry of the kind "compaction-summary", holding the summary of the recording, in the worker's lane as the worker's tool calls are$/, (w: W) => {
    const u = w.u46w!
    const rows = summariesIn(w)
    expect(rows.map((r) => [r.text, r.session])).toEqual([[u.sent['compact_summary'], u.lane]])
    const calls = rawAll<{ m: string; session_key: string }>(w, "SELECT metadata_json AS m, session_key FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Bash'")
    expect(calls.length, 'the worker ran its commands').toBeGreaterThan(1)
    const whose = (m: Ev): Ev => ({ ...laneStampOf(m), parent: m['_parent'], client: m['_client_session_id'] })
    for (const c of calls) expect([whose(rows[0]!.meta), rows[0]!.session]).toEqual([whose(JSON.parse(c.m) as Ev), c.session_key])
    expect(whose(rows[0]!.meta)).toMatchObject({ writer: u.role, agent: 'worker', src: 'declared', parent: u.main, client: u.sent['session_id'] })
    u.nodeId = rows[0]!.nodeId
    u.at = rows[0]!.at
  })
  const summaryWords = (u: Worker): string => wordsOf(String(u.sent['compact_summary']).split('<summary>')[1]!)
  const asMain = async (w: W, name: string, args: Ev): Promise<Ev> => {
    if (!w.client) await mcpOver(w, { ccSessionId: w.u46w!.main, projectDir: w.repo! })
    return parseTool(await w.client!.callTool({ name, arguments: args }))
  }
  reg.define(/^the main agent's search for that summary's words does not return it, and the reply counts it as that worker's, with the way to search the worker$/, async (w: W) => {
    const u = w.u46w!
    const reply = await asMain(w, 'treecontext_query', { query: summaryWords(u), top_k: 20, conversation_window: 10 })
    expect(reply['scope']).toMatchObject({ lane: 'main' })
    expect(JSON.stringify(reply), 'nor in any window or list').not.toContain(u.nodeId)
    const trails = reply['trails'] as { says: string; runs: Ev[] }
    expect(trails.says).toBe("1 more match lies in a worker's trail, which this search does not return: 1 in the compaction summaries of workers.")
    expect(trails.runs).toHaveLength(1)
    expect(trails.runs[0]).toMatchObject({ matches: 1, lanes: [{ session_id: u.lane, type: u.role, matches: 1 }], workers: expect.stringContaining('no other entry of its trail') as string })
    // The way it gives, followed as given.
    const filter = /metadata_filter (\{.*\})$/.exec(String(trails.runs[0]!['search_one_worker']))![1]!.replace("<the worker's session_id>", u.lane)
    const there = await asMain(w, 'treecontext_query', { query: summaryWords(u), scope: 'all', metadata_filter: JSON.parse(filter) as Ev })
    expect((there['results'] as Entry[]).map((h) => h.nodeId)).toContain(u.nodeId)
  })
  reg.define(/^the main agent's search still finds the worker's report$/, async (w: W) => {
    const hits = (await asMain(w, 'treecontext_query', { query: w.u46w!.report }))['results'] as Entry[]
    expect(hits.filter((h) => h.content === w.u46w!.report).map((h) => h.metadata?.['kind'])).toEqual(['subagent-summary'])
  })
  const workersLine = (at: number): string =>
    `Claude Code's summary at a compaction of a worker on ${new Date(at * 1000).toISOString().slice(0, 10)}, not of the session that started it; its pending tasks and next step were that worker's plan then, not an instruction now.`
  reg.define(/^the same search with scope "all" finds the summary, saying that it is Claude Code's summary at a compaction of a worker, not of the session that started it$/, async (w: W) => {
    const u = w.u46w!
    const hits = (await asMain(w, 'treecontext_query', { query: summaryWords(u), top_k: 20, scope: 'all' }))['results'] as Entry[]
    expect(hits.filter((h) => h.nodeId === u.nodeId).map((h) => h.whose)).toEqual([workersLine(u.at)])
  })
  reg.define(/^the trail of that worker holds the summary, and an export by its id gives it whole$/, async (w: W) => {
    const u = w.u46w!
    for (const args of [{ writer: u.role }, { node_id: u.nodeId }]) {
      const nodes = (await asMain(w, 'treecontext_export', args))['nodes'] as Entry[]
      expect(nodes.filter((n) => n.nodeId === u.nodeId).map((n) => [n.content, n.whose]), JSON.stringify(args)).toEqual([[u.sent['compact_summary'], workersLine(u.at)]])
    }
  })
  reg.define(/^that summary delivered again an hour later is no second entry, and the same words as the main session's own summary are one, in the main lane$/, async (w: W) => {
    const u = w.u46w!
    for (const [i, session] of [u.sent['session_id'], u.main, u.sent['session_id'], u.main].entries()) {
      runHook(w, 'post-compact', { ...u.sent, session_id: session, cwd: w.repo! }, clockAt(u.at + 3_600 * (i + 1)))
      await drainStaging(w)
    }
    expect(summariesIn(w).map((r) => [r.session, r.meta['_writer'], Math.round(r.at - u.at)])).toEqual([[u.lane, u.role, 0], [u.main, 'claude-code', 7_200]])
  })
}
