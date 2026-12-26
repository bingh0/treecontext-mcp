/**
 * Unit u46-summary-preview-workers (D1912, D1913 as D1928 amends it): what the scenario tagged
 * with those rows (features/journal-orchestration.feature) does not reach. Rows
 * are staged as the PostCompact hook stages them and a worker's registration
 * is written as the ticket door leaves it; the census replays the recordings.
 * Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { CLIENT_WRITER, COMPACTION_SUMMARY_KIND, registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { composeNames, SEARCH_ASIDE_LIMIT } from '../src/search-aside.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { mintTicket, TICKET_ENV } from '../src/ticket.js'
import { drainStaging, openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { laneStampOf, summariesIn } from './journal/steps/journal-orchestration-u41-summary.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-worker-summary-'))
  defers.push(() => { rmSync(dir, { recursive: true, force: true }) })
  return dir
}
async function openAt(file: string): Promise<FlatStore> {
  mkdirSync(dirname(file), { recursive: true })
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, namespace: 'project', retentionInterval: 1_000_000_000 })
  defers.push(() => s.close())
  return s
}
async function fresh(file = join(tempDir(), 'treecontext.db')): Promise<FlatStore> {
  const s = await openAt(file)
  registerSelf(s.store.database, 'm', MAIN, 1)
  return s
}
type Staged = { content: string; timestamp: number; sessionId?: string; kind?: string | undefined; agentId?: string; agentType?: string }
async function stage(s: FlatStore, rows: Staged[]): Promise<void> {
  for (const r of rows) s.store.insertStaging({ sessionId: 'm', role: 'assistant', priority: 1, kind: COMPACTION_SUMMARY_KIND, indexLen: r.content.length, ...r } as never)
  const loop = new IngestionLoop(s)
  while (await loop.ingestBatch() > 0) { /* the next batch */ }
}

// ── D1912, D1913: a worker's own summary, beside what the scenario runs ──
const WORKTREE: GitSelf = { ...MAIN, worktree: 'side', branch: 'side', cwd: '/x/side', toplevel: '/x/side' }
/** The lanes a search of `okapi` in a lane is told of (D1928). */
const lanesTold = (s: FlatStore, lane: string, o: object = {}): unknown[] => (s.searchAside('okapi', lane as never, o).names?.lanes ?? []).map((l) => l.lane)
/** The main checkout's `m`, a worktree's `wt`, a worker of each and one no
 *  session started, each with a session of its own. */
async function withWorkers(file?: string): Promise<FlatStore> {
  const s = await fresh(file)
  registerSelf(s.store.database, 'wt', WORKTREE, 1)
  const reg = s.store.database.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, parent_session) VALUES (?, 'worker', ?, 3, 'worker', ?)")
  for (const [id, role, parent] of [['w1', 'writer', 'm'], ['w2', 'reader', 'wt'], ['w3', 'orphan', null]] as const) reg.run(id, role, parent)
  return s
}
const idOf = (s: FlatStore, text: string): string => (s.store.database.prepare('SELECT node_id AS i FROM nodes WHERE CAST(content AS TEXT) = ?').get(text) as { i: string }).i
const metaWhere = (s: FlatStore, text: string): Record<string, unknown> =>
  JSON.parse((s.store.database.prepare('SELECT metadata_json AS m FROM nodes WHERE CAST(content AS TEXT) = ?').get(text) as { m: string }).m) as Record<string, unknown>

describe('what a session is told of its workers\' trails (D1912, D1928)', () => {
  it('each lane is told of the workers its own sessions started, and finds none of their entries', async () => {
    const s = await withWorkers()
    await stage(s, [
      { content: 'okapi of main', timestamp: 10 },
      { content: 'okapi of the writer', timestamp: 11, sessionId: 'w1' },
      { content: 'okapi of the writer, later', timestamp: 12, sessionId: 'w1' },
      { content: 'okapi of the reader', timestamp: 13, sessionId: 'w2' },
      { content: 'okapi of nobody\'s worker', timestamp: 14, sessionId: 'w3' },
      { content: 'the writer turns to the okapi', timestamp: 15, sessionId: 'w1', kind: undefined },
    ])
    const found = async (lane?: string): Promise<string[]> => (await s.query('okapi', { topK: 20, ...(lane !== undefined ? { lane } : {}) })).map((h) => h.content).sort()
    expect(await found('main')).toEqual(['okapi of main'])
    expect(await found('worktree:side')).toEqual([])
    expect(await found()).toHaveLength(6)
    const [w1, w2] = [{ run: null, agent_id: 'worker', writer: 'writer', worker_session: 'w1' }, { run: null, agent_id: 'worker', writer: 'reader', worker_session: 'w2' }]
    expect(lanesTold(s, 'main')).toEqual([w1])
    // The same where every row goes through the sift, as an empty filter's do.
    expect(lanesTold(s, 'main', { metadataFilter: {} })).toEqual([w1])
    expect(lanesTold(s, 'worktree:side')).toEqual([w2])
    // Every entry of the worker's trail is read, not the client's summary alone: its own
    // reply holds three of the words, the hit one. A trail that holds no more is not named.
    const hits = (await s.query('okapi', { topK: 20, lane: 'main' })).map((h) => h.nodeId)
    const beside = s.searchAside('okapi writer turns', 'main', { hits }).names!
    expect([beside.of, beside.lanes]).toEqual([3, [{ lane: w1, held: 3, entry: idOf(s, 'the writer turns to the okapi') }]])
    expect(s.searchAside('okapi', 'main', { hits }).names).toBeNull()
  })

  it('an entry 0.1.0-beta.5 kept in a worker\'s own session is left out and named too, under the worker\'s role', async () => {
    const s = await withWorkers()
    await stage(s, [{ content: 'okapi of the writer', timestamp: 11, sessionId: 'w1' }])
    // As that release stamped it.
    s.store.database.prepare("UPDATE nodes SET metadata_json = json_remove(json_set(metadata_json, '$._writer', ?, '$._writer_src', 'hook'), '$._writer_agent_id')").run(CLIENT_WRITER)
    expect(await s.query('okapi', { topK: 5, lane: 'main' })).toEqual([])
    for (const metadataFilter of [undefined, {}]) {
      expect(lanesTold(s, 'main', metadataFilter ? { metadataFilter } : {})).toEqual([{ run: null, agent_id: 'worker', writer: 'writer', worker_session: 'w1' }])
    }
  })

  it('a worker whose ticket was damaged is not ended by Claude Code\'s summary, and is by its own first entry', async () => {
    const s = await withWorkers()
    s.store.database.prepare("UPDATE session_registry SET ticket_absent = '[\"run\"]' WHERE session_id = 'w1'").run()
    const ended = (): unknown => (s.store.database.prepare("SELECT ended FROM session_registry WHERE session_id = 'w1'").get() as { ended: unknown }).ended
    await stage(s, [{ content: 'the plan so far', timestamp: 11, sessionId: 'w1' }])
    expect([metaWhere(s, 'the plan so far')['_writer_agent_id'], ended()]).toEqual(['worker', null])
    await stage(s, [{ content: 'my instructions were invalid', timestamp: 12, sessionId: 'w1', kind: undefined }])
    expect(ended()).toBe('invalid')
  })

  it('a worker\'s subagent that was compacted keeps its own lane, and is named by its own id, never as the worker', async () => {
    const s = await withWorkers()
    registerSubagent(s.store.database, 'w1', 'a2', 'tester', MAIN, 4)
    await stage(s, [{ content: 'okapi of the tester', timestamp: 11, sessionId: 'w1', agentId: 'a2', agentType: 'tester' }])
    expect(metaWhere(s, 'okapi of the tester')).toMatchObject({ _writer: 'tester', _writer_agent_id: 'a2' })
    expect(lanesTold(s, 'main')).toEqual([{ run: null, agent_id: 'a2', writer: 'tester' }])
  })

  it('a worker\'s entries that a merge brought, with no registration of the worker, are named by their session and the role they carry', async () => {
    const stores = tempDir()
    const at = (name: string): string => join(stores, name, 'treecontext.db')
    const src = await fresh(at('src'))
    src.store.database.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, parent_session) VALUES ('w9', 'worker', 'builder', 3, 'worker', 'm')").run()
    await stage(src, [
      { content: 'the builder looks for the okapi', timestamp: 11, sessionId: 'w9', kind: undefined },
      { content: 'the builder finds the okapi', timestamp: 12, sessionId: 'w9', kind: undefined },
    ])
    await src.close()
    const dst = await withWorkers(at('dst'))
    await stage(dst, [{ content: 'okapi of the writer', timestamp: 11, sessionId: 'w1' }])
    await dst.close()
    const log: string[] = []
    const merged = await mergeStores({ src: 'src', dst: 'dst', storesDir: stores, yes: true, backup: false, repoint: false, log: (l) => log.push(l), countBindings: () => 0 })
    expect(merged.status, log.join('\n')).toBe('merged')
    const s = await openAt(at('dst'))
    expect(s.store.database.prepare("SELECT 1 FROM session_registry WHERE session_id = 'w9'").all()).toEqual([])
    for (const o of [{}, { metadataFilter: {} }]) {
      expect(lanesTold(s, 'main', o)).toEqual(expect.arrayContaining([
        { run: null, agent_id: 'worker', writer: 'builder', worker_session: 'w9' },
        { run: null, agent_id: 'worker', writer: 'writer', worker_session: 'w1' },
      ]))
      expect(lanesTold(s, 'main', o)).toHaveLength(2)
    }
  })
})

describe('a worker no door started, which claims its ticket through its session-start hook (D1912)', () => {
  it('its own compaction summary is in its lane as its tool calls are, though the client names an agent type, and is named to the session it names as its parent', async () => {
    const w = { defer: (f: () => unknown) => { defers.push(f) } } as CaptureWorld
    await openCaptureWorld(w)
    registerSelf(w.store!.store.database, 'm', MAIN, 1)
    const events = recordedSession('2.1.358', 'cd-into-worktree-then-compact.ndjson')
    const env = { [TICKET_ENV]: mintTicket({ run: 'r-docs', key: 'doctor-table', role: 'builder', parent: { id: 'm', cli: 'claude-code' } }) }
    replayRecordedSession(w, events, { env })
    // The recorded event with what `claude --agent reviewer` puts on every
    // event of a session (D1881): the type, and no id.
    const sent = events.find((e) => e['hook_event_name'] === 'PostCompact')!
    runHook(w, 'post-compact', { ...sent, cwd: w.proj, agent_type: 'reviewer', compact_summary: 'the reviewer\'s okapi' }, env)
    await drainStaging(w)
    const call = JSON.parse((w.store!.store.database.prepare("SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.tool_name') = 'Bash' LIMIT 1").get() as { m: string }).m) as Record<string, unknown>
    const lane = laneStampOf(call)
    expect(lane).toMatchObject({ writer: 'builder', agent: 'worker', src: 'declared' })
    expect(summariesIn(w as never).map((r) => [r.text, r.session, laneStampOf(r.meta)])).toEqual([
      [sent['compact_summary'], sent['session_id'], lane], ['the reviewer\'s okapi', sent['session_id'], lane],
    ])
    expect(await w.store!.query('okapi', { topK: 20, lane: 'main' })).toEqual([])
    expect(lanesTold(w.store!, 'main')).toEqual([{ run: 'r-docs', agent_id: 'worker', writer: 'builder', worker_session: sent['session_id'] }])
  }, 120_000)
})

describe('how a reply names a worker (D1928)', () => {
  it('by its session, with no way by the agent id every worker shares', async () => {
    const s = await withWorkers()
    await stage(s, [{ content: 'okapi of the writer', timestamp: 11, sessionId: 'w1' }])
    const c = composeNames(s.searchAside('okapi', 'main').names, () => ({ run: null, lanes: new Map() }), SEARCH_ASIDE_LIMIT)
    expect((c['trails'] as { lanes: unknown[] }).lanes).toEqual([{
      worker_session: 'w1', type: 'writer', best_entry: idOf(s, 'okapi of the writer'), holds: '1 of the 1 word',
      search_lane: 'treecontext_query with scope "all" and metadata_filter {"session_id":"w1"}',
    }])
    expect(JSON.stringify(c)).not.toMatch(/agent_id/)
  })
})

// ── The census: the client's own record against the store ──
/** Every recording in which Claude Code compacted a conversation, read from
 *  the fixtures' directory and never from a list here. */
const FIXTURES = join(import.meta.dirname, 'fixtures', 'claude-code-hooks')
const COMPACTED = readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory())
  .flatMap((d) => readdirSync(join(FIXTURES, d.name)).filter((f) => f.endsWith('.ndjson')).map((f) => [d.name, f] as const))
  .filter(([v, f]) => recordedSession(v, f).some((e) => e['hook_event_name'] === 'PostCompact'))

describe('every recorded PostCompact has exactly one entry, in the lane of the agent it names, else its session\'s (D1905, D1912)', () => {
  it('the recordings hold them', () => { expect(COMPACTED.length).toBeGreaterThanOrEqual(10) })
  for (const [version, file] of COMPACTED) {
    it(`${version}/${file}`, async () => {
      const w = { defer: (f: () => unknown) => { defers.push(f) } } as CaptureWorld
      await openCaptureWorld(w)
      const events = recordedSession(version, file)
      replayRecordedSession(w, events)
      await drainStaging(w)
      const sent = events.filter((e) => e['hook_event_name'] === 'PostCompact')
      expect(summariesIn(w as never).map((r) => [r.session, r.meta['_writer_agent_id'], r.meta['_writer'] === CLIENT_WRITER, r.text]))
        .toEqual(sent.map((e) => [e['session_id'], e['agent_id'], e['agent_id'] === undefined, e['compact_summary']]))
    }, 120_000)
  }
})
