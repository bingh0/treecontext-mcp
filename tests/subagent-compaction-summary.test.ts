/**
 * Unit u41-compaction-summary-lane (D1905 to D1910): what the scenarios
 * tagged with those rows (features/journal-orchestration.feature) do not
 * reach. Every event is a recorded one of Claude Code's (the fixtures'
 * README), run through the commands install writes and the production drain,
 * or changed in the one field a test names; where a test needs a summary as
 * long as a real one, or a file's copy, the row is staged or written as the
 * hook or the export has it. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { CLIENT_SIDE_CALL_KIND, COMPACTION_SUMMARY_KIND, CLIENT_WRITER, registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { attributeColumn } from '../src/persistence/fts-columns.js'
import { quoteRecoveryHit } from '../src/persistence/recovery-snapshot.js'
import { readPendingLines } from '../src/persistence/held-events.js'
import { drainStaging, runHook } from './journal/capture-harness.js'
import { recordedSession, recordedSessionWithout, replayedCwd } from './journal/standins.js'
import { rawAll } from './journal/world.js'
import { drain } from './journal/steps/journal-workflow-outage.steps.js'
import { clockAt } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { deliver, openRecorded, UNNAMED, type CompactionWorld } from './journal/steps/journal-orchestration-u36-compaction.steps.js'
import { callsStampOf, laneStampOf, postCompactOf, summariesIn } from './journal/steps/journal-orchestration-u41-summary.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CompactionWorld => ({ defer: (f) => { defers.push(f) } })
const LONG = 120_000
const V = '2.1.358'
const IN_WORKTREE = 'subagent-in-worktree-compacts.ndjson'
const OF_WORKFLOW = 'workflow-subagent-in-worktree-compacts.ndjson'
const HOUR = 3_600

/** A recorded session delivered whole and drained. */
async function replayed(events: Array<Record<string, unknown>>): Promise<CompactionWorld> {
  const w = world()
  await openRecorded(w, events)
  const agent = events.find((e) => e['hook_event_name'] === 'PostCompact')?.['agent_id']
  if (typeof agent === 'string') w.u36!.agent = agent
  deliver(w, () => true)
  await drainStaging(w)
  return w
}
/** The recorded PostCompact with fields changed, to the hook, at `at`. */
function compacted(w: CompactionWorld, change: Record<string, unknown>, at: number): void {
  const e = postCompactOf(w)
  runHook(w, 'post-compact', { ...e, cwd: replayedCwd(w, String(e['cwd']), '/probe/work'), ...change }, clockAt(at))
}

// ── The census: the client's own record against the store ──
/** Every recording in which Claude Code compacted a conversation, read from
 *  the fixtures' directory and never from a list here. */
const FIXTURES = join(import.meta.dirname, 'fixtures', 'claude-code-hooks')
const NAMING_AN_AGENT = readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(FIXTURES, d.name)).filter((f) => f.endsWith('.ndjson')).map((f) => [d.name, f] as const))
  .filter(([v, f]) => recordedSession(v, f).some((e) => e['hook_event_name'] === 'PostCompact' && e['agent_id'] !== undefined))

describe('every PostCompact that names an agent has its row in that agent\'s lane, and none in the session\'s (D1905, D1908)', () => {
  it('the recordings hold such events', () => { expect(NAMING_AN_AGENT.length).toBeGreaterThanOrEqual(3) })
  for (const [version, file] of NAMING_AN_AGENT) {
    it(`${version}/${file}`, async () => {
      const w = await replayed(recordedSession(version, file))
      const sent = w.u36!.events.filter((e) => e['hook_event_name'] === 'PostCompact')
      expect(summariesIn(w).map((r) => [r.session, r.meta['_writer_agent_id'], r.text])).toEqual(sent.map((e) => [e['session_id'], e['agent_id'], e['compact_summary']]))
      for (const r of summariesIn(w)) expect(laneStampOf(r.meta)).toEqual(callsStampOf(w, String(r.meta['_writer_agent_id'])))
      // Prose in either lane (D1824), as the session's own is.
      const cols = rawAll<{ c: number }>(w, "SELECT DISTINCT index_col AS c FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?", COMPACTION_SUMMARY_KIND)
      expect(cols).toEqual([{ c: 1 }])
      expect(attributeColumn({ source: 'auto-capture', role: 'assistant', kind: COMPACTION_SUMMARY_KIND })).toBe('assistant_text')
    }, LONG)
  }
})

describe('whose a compaction summary is (D1905, D1908, D1910)', () => {
  it('a client that names no subagent leaves the summary the session\'s, as before (a known limit)', async () => {
    const w = await replayed(recordedSessionWithout(V, IN_WORKTREE, UNNAMED).events)
    const [row] = summariesIn(w)
    expect(laneStampOf(row!.meta)).toEqual({ writer: CLIENT_WRITER, agent: undefined, run: undefined, src: 'hook' })
  }, LONG)

  it('an agent type with no agent id, as a session started with --agent has, names no subagent', async () => {
    const w = await replayed(recordedSession(V, 'cd-into-worktree-then-compact.ndjson'))
    compacted(w, { agent_type: 'reviewer', compact_summary: 'the reviewer session was compacted' }, 5_000)
    // Staged as the session's own agent's, as every reader of staging takes it.
    expect(rawAll(w, 'SELECT agent_id, agent_type FROM staging WHERE kind = ? AND timestamp = 5000', COMPACTION_SUMMARY_KIND)).toEqual([{ agent_id: null, agent_type: null }])
    await drainStaging(w)
    const row = summariesIn(w).find((r) => r.at === 5_000)
    expect(laneStampOf(row!.meta)).toEqual({ writer: CLIENT_WRITER, agent: undefined, run: undefined, src: 'hook' })
  }, LONG)

  it('an event that waited beside the store lands in the subagent\'s lane at its moment', async () => {
    const w = await replayed(recordedSession(V, IN_WORKTREE))
    chmodSync(w.dbPath!, 0o444)
    try {
      compacted(w, { compact_summary: 'the second compaction of the subagent' }, 6_000)
      expect(readPendingLines(w.dbPath!)).toHaveLength(1)
    } finally { chmodSync(w.dbPath!, 0o600) }
    await drain(w.dbPath!)
    const row = summariesIn(w).find((r) => r.at === 6_000)
    expect(row?.text).toBe('the second compaction of the subagent')
    expect(laneStampOf(row!.meta)).toEqual(callsStampOf(w, w.u36!.agent!))
  }, LONG)

  it('the subagent\'s own search, its role\'s trail and its run\'s read hold it; the client\'s own trail does not', async () => {
    const w = await replayed(recordedSession(V, OF_WORKFLOW))
    const { session, agent } = w.u36!
    const [row] = summariesIn(w)
    const { writer, run } = laneStampOf(row!.meta) as { writer: string; run: string }
    expect([writer, run]).toEqual([`workflow-subagent@${agent}`, expect.stringMatching(/^wf_/)])
    const words = 'SUMMARY OF SUBAGENT so far'
    const own = await w.store!.query(words, { topK: 20, laneScope: w.store!.subagentScopeFor(session, writer, { agentId: agent!, run }) })
    expect(own.map((h) => h.nodeId)).toContain(row!.nodeId)
    const ofRun = await w.store!.query(words, { topK: 20, laneScope: w.store!.runScopeFor(run)! })
    expect(ofRun.map((h) => h.nodeId)).toContain(row!.nodeId)
    for (const [name, holds] of [[writer, true], [agent!, true], ['workflow-subagent', true], [CLIENT_WRITER, false], ['main', false]] as const) {
      expect(w.store!.writerTrail(name, 200).nodes.some((n) => n.nodeId === row!.nodeId), name).toBe(holds)
    }
  }, LONG)

  it('a lane placed in its run late takes its summary with it, and the summary delivered again after that is no second entry', async () => {
    const w = await replayed(recordedSession(V, OF_WORKFLOW))
    const { session, agent } = w.u36!
    const [before] = summariesIn(w)
    // The placement changes, as placeAtStop records one.
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare("UPDATE session_registry SET workflow_run = 'wf_placed-late', workflow_restamp = 9 WHERE session_id = ? AND agent_id = ?").run(session, agent!) } finally { raw.close() }
    compacted(w, {}, before!.at + HOUR)
    await drainStaging(w)
    const after = summariesIn(w)
    expect(after.map((r) => [r.nodeId, r.at, r.meta['_writer_run']])).toEqual([[before!.nodeId, before!.at, 'wf_placed-late']])
    expect(laneStampOf(after[0]!.meta)).toEqual(callsStampOf(w, agent!))
  }, LONG)
})

// ── Rows staged as the hook stages them, on a store of the library's ──
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
async function fresh(namespace = 'project'): Promise<FlatStore> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-subagent-summary-'))
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db'))), ownsDatabase: true, namespace, retentionInterval: 1_000_000_000 })
  defers.push(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }) })
  return s
}
/** 20,000 characters, as a real one: words of its own at each end. */
const long = (name: string): string => `${name} opening zebra. ${'the work so far and what is left. '.repeat(600)}${name} closing walrus.`
type Staged = { sessionId: string; content: string; timestamp: number; agentId?: string; agentType?: string; kind?: string | undefined; toolName?: string }

async function staged(rows: Staged[]): Promise<FlatStore> {
  const s = await fresh()
  registerSelf(s.store.database, 'm', MAIN, 1)
  registerSubagent(s.store.database, 'm', 'a1', 'tester', MAIN, 2)
  s.store.database.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, parent_session) VALUES ('w1', 'worker', 'doctor-writer', 3, 'worker', 'm')").run()
  registerSubagent(s.store.database, 'w1', 'a2', 'tester', MAIN, 4)
  for (const r of rows) s.store.insertStaging({ role: 'assistant', priority: 1, kind: COMPACTION_SUMMARY_KIND, ...r } as never)
  await new IngestionLoop(s).ingestBatch()
  return s
}
const idOf = (s: FlatStore, text: string): string =>
  (s.store.database.prepare('SELECT node_id, content FROM nodes').all() as Array<{ node_id: string; content: never }>).find((r) => decodeContent(r.content) === text)!.node_id

describe('a hit on a compaction summary is a bounded preview (D1906, D1910)', () => {
  const texts = { own: long('session'), sub: long('subagent') }
  const preview = (t: string): string => `${t.slice(0, 1_000)}…[preview; full content ${t.length} chars via treecontext_export]`
  const both = (): Promise<FlatStore> => staged([
    { sessionId: 'm', content: texts.own, timestamp: 10 },
    { sessionId: 'm', content: texts.sub, timestamp: 11, agentId: 'a1', agentType: 'tester' },
  ])

  it('the session\'s own and a subagent\'s: found by its last words, shown by its first, whole by its id', async () => {
    const s = await both()
    for (const t of [texts.own, texts.sub]) {
      const name = t.split(' ')[0]!
      const [hit] = await s.query(`${name} walrus`, { topK: 1 })
      expect(hit!.content).toBe(preview(t))
      const whole = JSON.parse(s.exportJson({ nodeId: hit!.nodeId })) as { nodes: Array<{ content: string }> }
      expect(whole.nodes.map((n) => n.content)).toEqual([t])
      // A recovery's quote of the hit keeps the true length and the door.
      expect(quoteRecoveryHit({ nodeId: hit!.nodeId, content: hit!.content, metadata: hit!.metadata, ...(hit!.whose ? { whose: hit!.whose } : {}) })).toContain(preview(t))
    }
  })

  it('nothing of the preview is stored: the entry is as captured, whichever release kept it', async () => {
    const s = await both()
    const row = s.store.database.prepare('SELECT content, preview_len, metadata_json FROM nodes WHERE node_id = ?').get(idOf(s, texts.own)) as { content: never; preview_len: number | null; metadata_json: string }
    expect([decodeContent(row.content), row.preview_len, '_preview_len' in (JSON.parse(row.metadata_json) as object)]).toEqual([texts.own, null, false])
  })

  it('a summary that fits is shown whole, and an ordinary reply as long as one still is', async () => {
    const s = await staged([
      { sessionId: 'm', content: 'a short gecko summary', timestamp: 10 },
      { sessionId: 'm', content: `gecko edge ${'x'.repeat(989)}`, timestamp: 12 },
    ])
    s.store.insertStaging({ sessionId: 'm', role: 'assistant', priority: 1, content: long('reply'), timestamp: 13 } as never)
    await new IngestionLoop(s).ingestBatch()
    expect((await s.query('gecko', { topK: 5 })).map((h) => h.content).sort()).toEqual(['a short gecko summary', `gecko edge ${'x'.repeat(989)}`])
    expect((await s.query('reply walrus', { topK: 1 }))[0]!.content).toBe(long('reply'))
  })

  it('an index cap narrower than the preview still bounds it', async () => {
    const s = await staged([])
    s.store.insertStaging({ sessionId: 'm', role: 'assistant', priority: 1, kind: COMPACTION_SUMMARY_KIND, content: texts.own, timestamp: 10, indexLen: 400 } as never)
    await new IngestionLoop(s).ingestBatch()
    expect((await s.query('session zebra', { topK: 1 }))[0]!.content).toBe(`${texts.own.slice(0, 400)}…[preview; full content ${texts.own.length} chars via treecontext_export]`)
  })

  it('what retention kept of one is bounded too, and says what is kept and what is archived', async () => {
    const s = await both()
    const id = idOf(s, texts.own)
    const stump = texts.own.slice(0, 4_000)
    s.store.database.prepare("UPDATE nodes SET content = ?, metadata_json = json_set(metadata_json, '$._demoted', json('true'), '$._full_len', ?, '$._archive_path', '/archive/x.json') WHERE node_id = ?").run(stump, texts.own.length, id)
    const hit = (await s.query('session zebra', { topK: 5 })).find((h) => h.nodeId === id)
    expect(hit!.content).toBe(`${stump.slice(0, 1_000)}…[preview; the 4000 chars kept via treecontext_export]…[demoted; full content ${texts.own.length} chars archived — path in _archive_path]`)
  })
})

describe('what a lane\'s search reads of compaction summaries (D1907, D1910)', () => {
  it('its session\'s own, never a subagent\'s, a worker\'s (D1912) or a worker\'s subagent\'s', async () => {
    const s = await staged([
      { sessionId: 'm', content: 'okapi summary of the session', timestamp: 10 },
      { sessionId: 'm', content: 'okapi summary of its subagent', timestamp: 11, agentId: 'a1', agentType: 'tester' },
      { sessionId: 'w1', content: 'okapi summary of its worker', timestamp: 12 },
      { sessionId: 'w1', content: 'okapi summary of the subagent of its worker', timestamp: 13, agentId: 'a2', agentType: 'tester' },
      { sessionId: 'm', content: 'Tool: Bash\nInput: okapi', timestamp: 14, agentId: 'a1', agentType: 'tester', toolName: 'Bash', kind: undefined },
    ])
    expect((await s.query('okapi', { topK: 20, lane: 'main' })).map((h) => h.content).sort()).toEqual(['okapi summary of the session'])
    expect((await s.query('okapi', { topK: 20 })).length).toBe(5)
    // One word, held alike: the lane written last first. The worker's subagent is named by its own id (D1928).
    expect(s.searchAside('okapi', 'main').names!.lanes.map((l) => l.lane)).toEqual([
      { run: null, agent_id: 'a1', writer: 'tester' },
      { run: null, agent_id: 'a2', writer: 'tester' },
      { run: null, agent_id: 'worker', writer: 'doctor-writer', worker_session: 'w1' },
    ])
  })

  it('a window round the session\'s own turn holds no summary of a subagent\'s, and one of the whole store says whose it is', async () => {
    const s = await staged([
      { sessionId: 'm', content: 'the ibex turn', timestamp: 10, kind: undefined },
      { sessionId: 'm', content: 'the plan of the compacted subagent', timestamp: 11, agentId: 'a1', agentType: 'tester' },
    ])
    const around = async (opts: object): Promise<Array<{ content: string; whose?: string }>> => {
      const [hit] = await s.query('ibex', { topK: 1, conversationWindow: 3, ...opts })
      return [...hit!.window!.before, ...hit!.window!.after]
    }
    expect(await around({ lane: 'main' })).toEqual([])
    expect((await around({})).map((e) => [e.content, e.whose])).toEqual([['the plan of the compacted subagent', expect.stringMatching(/^Claude Code's summary at a compaction of a subagent on 1970-01-01, not of the session;/)]])
  })
})

describe('a window beside a hit counts what it left out from the whole summary (D1910)', () => {
  it('the session\'s own and a subagent\'s, as an ordinary reply of that length', async () => {
    const texts = [long('session'), long('subagent'), long('reply')]
    const s = await staged([
      { sessionId: 'm', content: 'the ibex turn', timestamp: 10, kind: undefined },
      { sessionId: 'm', content: texts[0]!, timestamp: 11 },
      { sessionId: 'm', content: texts[1]!, timestamp: 12, agentId: 'a1', agentType: 'tester' },
      { sessionId: 'm', content: texts[2]!, timestamp: 13, kind: undefined },
    ])
    const [hit] = await s.query('ibex', { topK: 1, conversationWindow: 3 })
    expect(hit!.window!.after.map((e) => [e.content, e.truncated])).toEqual(texts.map((t) => [`${t.slice(0, 700)}…[truncated ${t.length - 700} chars]`, true]))
  })
})

describe('one entry for a compaction in each lane, through a file and a merge (D1909)', () => {
  const summary = (id: string, at: number, agent?: string) => ({
    nodeId: id.repeat(32), content: 'one compaction', createdAt: at, updatedAt: at, sourceLabel: 'auto-capture',
    metadata: { kind: COMPACTION_SUMMARY_KIND, source: 'auto-capture', role: 'assistant', session_id: 's1', _writer: agent === undefined ? CLIENT_WRITER : 'tester', ...(agent !== undefined ? { _writer_agent_id: agent } : {}), _writer_src: 'hook' },
  })
  /** The summarizer's own stop of the first compaction: the same words. */
  const stop = { ...summary('e', 90), metadata: { ...summary('e', 90).metadata, kind: CLIENT_SIDE_CALL_KIND, _writer_agent_id: 'summarizer' } }
  const nodes = [stop, summary('a', 100, 'a1'), summary('b', 100 + HOUR, 'a1'), summary('c', 200, 'a2'), summary('d', 300), summary('f', 300 + HOUR)]
  const once = [['summarizer', 90], ['a1', 100], ['a2', 200], [null, 300]]
  const file = (list: unknown[]): string => JSON.stringify({ version: 1, namespace: 'project', exported_by: 'a@host', nodes: list })
  const landed = (s: FlatStore, where = '1'): unknown[] =>
    (s.store.database.prepare(`SELECT COALESCE(json_extract(metadata_json, '$._writer_agent_id'), json_extract(metadata_json, '$._handoff_claims._writer_agent_id')) AS agent, created_at AS at FROM nodes WHERE ${where} ORDER BY created_at, rowid`).all() as Array<{ agent: string | null; at: number }>)
      .map((r) => [r.agent, r.at])

  for (const door of ['a restore', 'a handoff'] as const) {
    it(`${door}: each lane's second copy adds nothing, no lane's is taken for another's, and the file again adds none`, async () => {
      const s = await fresh()
      const opts = door === 'a handoff' ? { handoff: { file: 'handoffs/x.json', importer: 'm' } } : {}
      const first = await s.importJson(file(nodes), opts)
      expect([first.importedCount, first.alreadyPresent]).toEqual([4, 2])
      expect(landed(s)).toEqual(once)
      const again = await s.importJson(file([summary('7', 900 + HOUR, 'a1'), summary('8', 900 + HOUR, 'a2'), summary('9', 900 + HOUR)]), opts)
      expect([again.importedCount, again.alreadyPresent]).toEqual([0, 3])
      expect((await s.importJson(file([summary('0', 900 + HOUR, 'a3')]), opts)).importedCount).toBe(1)
    })
  }

  it('a merge of a namespace', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-subagent-summary-'))
    const db = openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db')))
    const from = await FlatStore.open({ database: db, namespace: 'agent-x', ownsDatabase: false })
    const to = await FlatStore.open({ database: db, namespace: 'project', ownsDatabase: false })
    defers.push(async () => { await to.close(); await from.close(); db.close(); rmSync(dir, { recursive: true, force: true }) })
    // Two copies of a lane, as a store that never folded them holds them:
    // written as rows of another kind, then named compaction summaries.
    for (const n of nodes.slice(1)) await from.insert(n.content, { metadata: { ...n.metadata, kind: 'note' }, sourceLabel: 'auto-capture', createdAt: n.createdAt })
    db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.kind', ?)").run(COMPACTION_SUMMARY_KIND)
    expect(to.mergeFromNamespace('agent-x', { label: 'x' }).importedCount).toBe(3)
    expect(landed(to, "json_extract(metadata_json, '$._merge_label') IS NOT NULL")).toEqual(once.slice(1))
  })
})
