/**
 * The session registry and the writer stamp (D190, D169, D150) below the
 * charter. The charter scenarios in features/journal-orchestration.feature
 * drive the single-live case through the real hooks; these pin the rest of
 * the stamping rule — the ambiguous case above all — and the lane key's
 * reading of stamped and unstamped rows.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { createServer } from '../src/server/server.js'
import { laneWriterOf, laneOfRow, laneLabelOf, writerOf, referencedBy, summarizeLanes, MAIN_LANE, AMBIGUOUS_LANE, UNKNOWN_LANE } from '../src/references.js'
import {
  registerSelf, registerSubagent, retireSubagent, resolveWriter, liveSubagents, type GitSelf,
} from '../src/persistence/session-registry.js'
import { registerWorkerLeg } from '../src/persistence/leg-registry.js'
import { placementsOf } from '../src/persistence/lane-scope.js'
import { joinWorkflowRun } from '../src/workflow-runs.js'
import { parseToolResult } from './helpers/mcp-result.js'

let tmpDir: string
beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'tc-registry-')) })
afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

const path = (): string => join(tmpDir, 'registry.db')
const open = (): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path())), retentionInterval: 1_000_000 })
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const WT: GitSelf = { worktree: 'feature-login', branch: 'login-form', cwd: '/feature-login', toplevel: '/feature-login', commonDir: '/repo/.git' }

function withRaw<T>(fn: (db: DatabaseSync) => T): T {
  const raw = new DatabaseSync(path())
  try { return fn(raw) } finally { raw.close() }
}
function meta(id: string): Record<string, unknown> {
  return withRaw((db) => JSON.parse((db.prepare('SELECT metadata_json AS m FROM nodes WHERE node_id = ?').get(id) as { m: string }).m) as Record<string, unknown>)
}

async function client(store: FlatStore, session: string): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = createServer(store, { ccSessionId: session })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'registry', version: '0' })
  await server.connect(st)
  await c.connect(ct)
  return { c, close: async () => { await c.close(); await server.close() } }
}
async function insert(c: Client, content: string, metadata: Record<string, unknown> = {}, supersedes?: string[]): Promise<Record<string, unknown>> {
  return parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content, metadata, ...(supersedes ? { supersedes } : {}) } }))
}

describe('resolveWriter (D190)', () => {
  it('reads each branch of the rule from the registry', async () => {
    const s = await open()
    await s.close()
    withRaw((db) => {
      expect(resolveWriter(db, null)).toEqual({ src: 'unregistered' })
      expect(resolveWriter(db, 's1')).toEqual({ src: 'unregistered' })
      registerSelf(db, 's1', MAIN, 100)
      expect(resolveWriter(db, 's1')).toEqual({ src: 'self', writer: 'main', branch: 'main' })
      registerSubagent(db, 's1', 'a1', 'tester', MAIN, 101)
      expect(resolveWriter(db, 's1')).toEqual({ src: 'provisional', writer: 'tester', agentId: 'a1', branch: 'main' })
      registerSubagent(db, 's1', 'a2', 'reviewer', MAIN, 102)
      expect(resolveWriter(db, 's1')).toEqual({
        src: 'ambiguous', writer: 'main', branch: 'main',
        candidates: [{ agent_id: 'a1', agent_type: 'tester' }, { agent_id: 'a2', agent_type: 'reviewer' }],
      })
      expect(retireSubagent(db, 's1', 'a1', 103)).toBe(true)
      expect(retireSubagent(db, 's1', 'a1', 104)).toBe(false)
      expect(liveSubagents(db, 's1').map((a) => a.agentId)).toEqual(['a2'])
      expect(resolveWriter(db, 's1')).toMatchObject({ src: 'provisional', writer: 'reviewer' })
      // A worktree session's self is its worktree, its own lane.
      registerSelf(db, 's2', WT, 200)
      expect(resolveWriter(db, 's2')).toEqual({ src: 'self', writer: 'worktree:feature-login', worktree: 'feature-login', branch: 'login-form' })
    })
  })
})

// R-10 of the second outside review: after a /clear the continuing session
// holds the workflow lane its predecessor started (D489, D966: carried_by),
// so that lane is the continuing session's live subagent (D240) and its
// workflow lane (D646); the earlier session, should it be resumed, no longer
// counts it as its own.
describe('a lane a /clear carried is the continuing session\'s live subagent (R-10, D240, D646, D966)', () => {
  it('a tool-door insert in S2 while the carried lane runs is read as that lane\'s, never exact main; S1 no longer counts it', async () => {
    const { recordClearLink } = await import('../src/session-ends.js')
    const s = await open()
    await s.close()
    withRaw((db) => {
      registerSelf(db, 'S1', MAIN, 1)
      db.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('t1', 'wf-run', 'S1', 2)").run()
      registerSubagent(db, 'S1', 'A', 'workflow-subagent', MAIN, 3)
      joinWorkflowRun(db as never, 'S1', 'A', 'wf-run', 'start', 3)
      registerSelf(db, 'S2', MAIN, 10)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = 'A'").get()).toEqual({ carried_by: 'S2' })
      expect(liveSubagents(db, 'S2').map((a) => [a.sessionId, a.agentId])).toEqual([['S1', 'A']])
      expect(liveSubagents(db, 'S1')).toEqual([])
      expect(resolveWriter(db, 'S2')).toMatchObject({ src: 'provisional', agentId: 'A' })
    })
    const s2 = await open()
    try { expect([s2.hasLiveWorkflowLane('S2'), s2.hasLiveWorkflowLane('S1')]).toEqual([true, false]) } finally { await s2.close() }
  })
})

describe('the stamp on a tool-written row (D190)', () => {
  it('stamps the self, drops a caller-claimed stamp, and says an unregistered session\'s writer is undetermined (D235)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    const r = await insert(c, 'orchestrator note', { _writer: 'tester', _writer_src: 'registry', _worktree: 'elsewhere' })
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    expect(meta(r['node_id'] as string)).toMatchObject({ _writer: 'main', _writer_src: 'self', _branch: 'main' })
    expect(meta(r['node_id'] as string)['_worktree']).toBeUndefined()
    await close()
    const other = await client(s, 's-unknown')
    const u = await insert(other.c, 'a note from a session no hook registered', { _writer: 'tester', agent_type: 'tester' })
    // D235: the reply says the writer stamped: none named, `unregistered`,
    // and why, never the role the caller claims.
    expect(u).toMatchObject({ writer: null, writer_src: 'unregistered' })
    expect(String(u['writer_note'])).toMatch(/writer unknown/)
    expect(String(u['writer_note'])).toMatch(/claim, not as its writer/)
    expect(meta(u['node_id'] as string)['_writer']).toBeUndefined()
    expect(meta(u['node_id'] as string)).toMatchObject({ _writer_src: 'unregistered', agent_type: 'tester' })
    // D376: shown as writer unknown wherever a writer is shown, the claim
    // left in its metadata (U1 review F5).
    expect(writerOf(meta(u['node_id'] as string))).toBe('writer unknown')
    await other.close()
    await s.close()
  })

  it('discloses the ambiguous case and never retires a pointer from it', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    const chapter = (await insert(c, 'plan: wire the login form', { next_session: true }))['node_id'] as string
    withRaw((db) => { registerSubagent(db, 's1', 'a1', 'tester', MAIN, 101); registerSubagent(db, 's1', 'a2', 'reviewer', MAIN, 102) })
    const r = await insert(c, 'plan: something else', { next_session: true }, [chapter])
    // D420: an ambiguous writer owns no lane, so every target it names is
    // held as pending until the call's echo names the writer.
    expect(r).toMatchObject({ writer: 'main', writer_src: 'ambiguous', superseded: [] })
    expect((r['supersession_pending'] as Array<{ node_id: string }>).map((p) => p.node_id)).toEqual([chapter])
    expect(String(r['writer_note'])).toMatch(/2 subagents of this session were live \(tester, reviewer\)/)
    expect(r['writer_candidates']).toEqual([{ agent_id: 'a1', agent_type: 'tester' }, { agent_id: 'a2', agent_type: 'reviewer' }])
    expect(meta(r['node_id'] as string)).toMatchObject({ _writer: 'main', _writer_src: 'ambiguous', _supersedes_pending: [chapter] })
    // The chapter stays a live pointer, untouched.
    expect(meta(chapter)['next_session']).toBe(true)
    await close()
    await s.close()
  })

  it('scopes a live subagent\'s search to its role and the plan, widened by scope "all"', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    const plan = (await insert(c, 'plan: the login form', { next_session: true }))['node_id'] as string
    const brief = (await insert(c, 'brief: testers check the login cookie', { brief_for: 'tester' }))['node_id'] as string
    const mine = (await insert(c, 'orchestrator: login notes of my own'))['node_id'] as string
    withRaw((db) => registerSubagent(db, 's1', 'a1', 'tester', MAIN, 101))
    const own = (await insert(c, 'tester: login cookie checked'))['node_id'] as string
    const q = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'login', top_k: 10 } }))
    const ids = (q['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)
    expect(ids.sort()).toEqual([plan, brief, own].sort())
    expect(JSON.stringify(q)).not.toContain(mine)
    const all = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'login', top_k: 10, scope: 'all' } }))
    expect((all['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)).toContain(mine)
    await close()
    await s.close()
  })
})

describe('the lane key across the stamp (D228, D190)', () => {
  it('reads an older unstamped row and a main-stamped row as one lane, and an ambiguous row as no lane', () => {
    expect(laneWriterOf({ _cc_session_id: 'old' })).toBe(MAIN_LANE)
    expect(laneWriterOf({ _writer: 'main', _writer_src: 'self' })).toBe(MAIN_LANE)
    expect(laneWriterOf({ _writer: 'worktree:feature-login' })).toBe('worktree:feature-login')
    expect(laneWriterOf({ _writer: 'tester', _writer_src: 'registry' })).toBe('tester')
    expect(laneWriterOf({ _writer: 'main', _writer_src: 'ambiguous' })).toBe(AMBIGUOUS_LANE)
  })

  it('lets a new main session retire an older unstamped chapter', async () => {
    const s = await open()
    const old = (await s.insert('plan: before the registry', { metadata: { next_session: true, _cc_session_id: 'old' } })).nodeId
    withRaw((db) => registerSelf(db, 's2', MAIN, 100))
    const { c, close } = await client(s, 's2')
    const r = await insert(c, 'plan: after the registry', { next_session: true }, [old])
    expect(r).toMatchObject({ writer: 'main', superseded: [old] })
    expect(meta(old)['next_session']).toBeUndefined()
    await close()
    await s.close()
  })
})

describe('the hook-staged writer at the drain (D190, D147)', () => {
  it('carries agent_id, agent_type and kind from staging into the row', async () => {
    const s = await open()
    s.store.insertStaging({ sessionId: 's1', role: 'assistant', content: 'subagent report', timestamp: 100, agentId: 'a1', agentType: 'tester', kind: 'subagent-summary' })
    s.store.insertStaging({ sessionId: 's1', role: 'assistant', content: 'Tool: Bash\nmain agent call', toolName: 'Bash', timestamp: 101 })
    const { IngestionLoop } = await import('../src/server/ingestion.js')
    await new IngestionLoop(s).ingestBatch()
    const rows = withRaw((db) => db.prepare('SELECT content, metadata_json AS m FROM nodes ORDER BY created_at').all() as Array<{ content: string; m: string }>)
    expect(JSON.parse(rows[0]!.m)).toMatchObject({ _writer: 'tester', _writer_agent_id: 'a1', _writer_src: 'hook', kind: 'subagent-summary' })
    expect(JSON.parse(rows[1]!.m)['_writer']).toBeUndefined()
    await s.close()
  })
})

// ── F4–F7 of the chunk-5b review: the surfaces, pinned ─────────────────

import { execFileSync } from 'node:child_process'
import { selfLines } from '../src/checkpoints.js'
import { agentWriterOf, worktreeLaneName } from '../src/persistence/session-registry.js'
import { gitSelfOf } from '../src/hooks/git-self.js'

describe('the reply fields of a stamp (F4)', () => {
  it('pins provisional, concurrent and ambiguous replies and their scope blocks', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'tester', MAIN, 200) })
    const { c, close } = await client(s, 's1')
    const p = await insert(c, 'note one')
    expect(Object.keys(p).filter((k) => k.startsWith('writer')).sort()).toEqual(['writer', 'writer_note', 'writer_src'])
    expect(p).toMatchObject({ writer: 'tester', writer_src: 'provisional' })
    expect(p['writer_note']).toBe('The tester subagent is this session\'s one live subagent and the session\'s own agent has been '
      + 'silent since it started, so this entry is stamped "tester" provisionally; the call\'s own echo confirms or corrects the writer when it is captured.')
    const q1 = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'note' } }))
    expect(q1['scope']).toEqual({ writer: 'tester', searched: "the tester role's trail and the plan it was spawned under", widen: 'pass scope "all" to search the whole store' })
    // The session's own agent seen by a hook after the subagent started.
    s.store.insertStaging({ sessionId: 's1', role: 'user', content: 'keep going', timestamp: 300 })
    const k = await insert(c, 'note two')
    expect(k).toMatchObject({ writer: 'main', writer_src: 'concurrent', writer_candidates: [{ agent_id: 'a1', agent_type: 'tester' }] })
    expect(k['writer_note']).toBe('A subagent of this session is live (tester) but the session\'s own agent has been active since it started, '
      + 'so this entry is stamped "main", the session\'s own; the call\'s own echo corrects the writer when it is captured.')
    expect(meta(k['node_id'] as string)).toMatchObject({ _writer: 'main', _writer_src: 'concurrent', _writer_candidates: [{ agent_id: 'a1', agent_type: 'tester' }] })
    const q2 = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'note' } }))
    expect(q2['scope']).toEqual({ searched: 'the whole store', why: "a subagent of this session is live but the session's own agent has been active beside it, so the caller cannot be told apart and no subagent scope applies", caller_record: "the call carried no id of the client's for it" })
    // The reply's "whole store" is the search's (D240, D374, U3-F3): the
    // tester's provisional row lies outside main's lane, a helper's trail,
    // and a concurrent caller still finds it.
    const contentsOf = (r: Record<string, unknown>): string[] => (r['results'] as Array<{ content: string }>).map((h) => h.content)
    expect(contentsOf(q2)).toContain('note one')
    expect(contentsOf(q2)).toContain('note two')
    // An ambiguous caller alike: a main session with two live subagents
    // finds the first session's tester row, outside its lane.
    withRaw((db) => { registerSelf(db, 's3', MAIN, 400); registerSubagent(db, 's3', 'b1', 'tester', MAIN, 401); registerSubagent(db, 's3', 'b2', 'reviewer', MAIN, 402) })
    const amb = await client(s, 's3')
    const q3 = parseToolResult(await amb.c.callTool({ name: 'treecontext_query', arguments: { query: 'note' } }))
    expect(q3['scope']).toEqual({ searched: 'the whole store', why: 'several subagents of this session are live, so the caller cannot be told apart and no subagent scope applies', caller_record: "the call carried no id of the client's for it" })
    expect(contentsOf(q3)).toContain('note one')
    await amb.close()
    const all = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'note', scope: 'all' } }))
    expect(all['scope']).toEqual({ searched: 'the whole store, every lane' })
    await close()
    await s.close()
  })

  it('pins the writer trail: writer, node_count, omitted, and "main" with older unstamped rows', async () => {
    const s = await open()
    await s.insert('main: an old note with no writer', { metadata: { _cc_session_id: 'old' }, createdAt: 10 })
    await s.insert('a claim', { metadata: { agent_type: 'tester' }, createdAt: 11 })
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    await insert(c, 'main: a stamped note')
    withRaw((db) => registerSubagent(db, 's1', 'a1', 'tester', MAIN, 200))
    for (let i = 0; i < 3; i++) await insert(c, `tester note ${i}`)
    const main = parseToolResult(await c.callTool({ name: 'treecontext_export', arguments: { writer: 'main' } }))
    expect(main['writer']).toBe('main')
    expect((main['nodes'] as Array<{ content: string }>).map((n) => n.content)).toEqual(['main: an old note with no writer', 'main: a stamped note'])
    expect(main['node_count']).toBe(2)
    expect(main['omitted']).toBeUndefined()
    const t = parseToolResult(await c.callTool({ name: 'treecontext_export', arguments: { writer: 'tester', max_export_nodes: 2 } }))
    expect(t).toMatchObject({ writer: 'tester', node_count: 2, omitted: 2 })
    expect((t['nodes'] as Array<{ content: string }>).map((n) => n.content)).toEqual(['tester note 1', 'tester note 2'])
    expect(t['omitted']).toBe(2)
    expect(String(t['omitted_note'])).toMatch(/^The trail holds 4 entries; the newest 2 are shown, oldest first\./)
    await close()
    await s.close()
  })
})

describe('the self lines of a fresh start (F4, F7, D373)', () => {
  it('pins the worktree lines, and an ambiguous row is never the worktree\'s own chapter', async () => {
    const s = await open()
    const own = (await s.insert('plan: wire the login form', { metadata: { next_session: true, _writer: 'worktree:feature-login', _writer_src: 'self' } })).nodeId
    const guess = (await s.insert('plan: a guess', { metadata: { next_session: true, _writer: 'worktree:feature-x', _writer_src: 'ambiguous' } })).nodeId
    await s.insert('build the search box', { metadata: { brief_for: 'feature-search', _writer: 'main', _writer_src: 'self' } })
    await s.close()
    const db = new DatabaseSync(path())
    try {
      const at = Date.now() / 1000
      const login = selfLines(db, { worktree: 'feature-login', branch: 'login-form' }, at)
      expect(login[0]).toBe('This session runs in the worktree "feature-login" on the branch "login-form"; it re-orients on that worktree\'s own thread.')
      expect(login[1]).toMatch(new RegExp(`^The worktree's own chapter summary, 0 minutes old \\(id ${own}\\): plan: wire the login form$`))
      expect(login[2]).toBe('  referenced by: none')
      // The ambiguous pointer is another lane's, counted and named, never its text or id.
      expect(login[3]).toBe('1 other lane holds a live pointer, not shown here; the most recent: ambiguous writer (chapter summary, 0 minutes old, 1 live pointer). '
        + 'To look: treecontext_status with scope "all", or treecontext_export with writer naming the lane.')
      expect(login).toHaveLength(4)
      expect(login.join('\n')).not.toContain(guess)
      const search = selfLines(db, { worktree: 'feature-search', branch: null }, at)
      expect(search[0]).toBe('This session runs in the worktree "feature-search"; it re-orients on that worktree\'s own thread.')
      expect(search[1]).toMatch(/^Brief for this worktree from main, 0 minutes old \(id [0-9a-f]+\): build the search box$/)
      expect(search[2]).toBe('The worktree "feature-search" has no chapter summary of its own yet; it starts from the brief.')
      expect(selfLines(db, { worktree: 'feature-x', branch: null }, at)[1])
        .toBe('No chapter summary or brief exists for the worktree "feature-x" yet; it starts fresh.')
      const main = selfLines(db, { worktree: null, branch: 'main' }, at)
      expect(main[0]).toBe('This session runs in the main checkout on the branch "main"; it re-orients on the main lane\'s own thread.')
      expect(main[1]).toBe('No chapter summary, bookmark or brief exists for the main lane yet; it starts fresh.')
      expect(main[2]).toMatch(/^2 other lanes hold live pointers, not shown here; the most recent: (ambiguous writer|worktree:feature-login) \(chapter summary/)
    } finally { db.close() }
  })

  it('pins the main lane\'s lines: its chapter (an unstamped one is main\'s), its bookmark alone, its brief, and the other lanes capped at three', async () => {
    const s = await open()
    const t = Math.floor(Date.now() / 1000)
    const older = (await s.insert('plan: the first release', { metadata: { next_session: true }, createdAt: t - 7200 })).nodeId
    const unknown = (await s.insert('plan: a stranger', { metadata: { next_session: true, _writer_src: 'unregistered' }, createdAt: t - 60 })).nodeId
    for (const [i, n] of ['a', 'b', 'c', 'd'].entries()) {
      await s.insert(`plan: worktree ${n}`, { metadata: { next_session: true, _writer: `worktree:${n}`, _writer_src: 'self' }, createdAt: t - 600 + i * 60 })
    }
    await s.close()
    let db = new DatabaseSync(path())
    try {
      const main = selfLines(db, { worktree: null, branch: 'main', toplevel: '/repo' }, t)
      expect(main[1]).toBe(`The main lane's own chapter summary, 2 hours old (id ${older}): plan: the first release`)
      expect(main[2]).toBe('  referenced by: none')
      // Newest first, three named, the rest counted; "writer unknown" a lane apart.
      expect(main[3]).toBe('5 other lanes hold live pointers, not shown here; the most recent: writer unknown (chapter summary, 1 minute old, 1 live pointer); '
        + 'worktree:d (chapter summary, 7 minutes old, 1 live pointer); worktree:c (chapter summary, 8 minutes old, 1 live pointer); and 2 more. '
        + 'To look: treecontext_status with scope "all", or treecontext_export with writer naming the lane.')
      expect(main).toHaveLength(4)
      expect(main.join('\n')).not.toContain(unknown)
      expect(main.join('\n')).not.toContain('stranger')
      expect(selfLines(db, { worktree: null, branch: null, toplevel: null }, t)[0])
        .toBe('This session runs outside any git checkout, in the main lane; it re-orients on the main lane\'s own thread.')
    } finally { db.close() }
    // Bookmark only, and a brief to main.
    const s2 = await open()
    await s2.delete(older)
    const bm = (await s2.insert('at: README install section half rewritten', { metadata: { next_session: true, kind: 'bookmark', _writer: 'main', _writer_src: 'self' }, createdAt: t - 120 })).nodeId
    const brief = (await s2.insert('document the doctor table', { metadata: { brief_for: 'main', _writer: 'tester', _writer_src: 'self' }, createdAt: t - 30 })).nodeId
    await s2.close()
    db = new DatabaseSync(path())
    try {
      const main = selfLines(db, { worktree: null, branch: 'main', toplevel: '/repo' }, t)
      expect(main[1]).toBe(`The main lane has no chapter summary of its own; its live bookmark, 2 minutes old (id ${bm}): at: README install section half rewritten`)
      expect(main[2]).toBe(`Brief for this checkout from tester, 0 minutes old (id ${brief}): document the doctor table`)
      expect(main[3]).toMatch(/^5 other lanes hold live pointers/)
    } finally { db.close() }
  })
})

describe('status lists the session\'s own lane (F5, D242, D372)', () => {
  it('confines the pointers with a scope block in a worktree and in the main checkout; scope "all" lists every lane flat, each naming its lane', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 'wt', WT, 100); registerSelf(db, 'm', MAIN, 100) })
    const wt = await client(s, 'wt')
    const own = (await insert(wt.c, 'plan: the login form', { next_session: true }))['node_id'] as string
    const m = await client(s, 'm')
    const mainPtr = (await insert(m.c, 'plan: the release', { next_session: true }))['node_id'] as string
    const older = (await s.insert('plan: an older unstamped pointer', { metadata: { next_session: true } })).nodeId
    const st = parseToolResult(await wt.c.callTool({ name: 'treecontext_status', arguments: {} }))
    expect((st['resume_pointers'] as Array<{ node_id: string }>).map((p) => p.node_id)).toEqual([own])
    expect((st['resume_pointers'] as Array<{ lane: string }>)[0]!.lane).toBe('worktree:feature-login')
    expect(st['scope']).toEqual({
      lane: 'worktree:feature-login', listed: "the resume pointers of this worktree's own lane (worktree:feature-login)",
      // D1845's other_lane_pointers is the pointers left out (two of
      // main's); D372's count of the lanes holding them (one) is apart.
      other_lane_pointers: 2, other_lane_count: 1, lanes: [{ lane: 'main', kind: 'chapter summary', age: '0 minutes old', pointers: 2 }],
      widen: 'pass scope "all" to list every lane\'s pointers; treecontext_export with writer reads one lane\'s trail',
    })
    const every = parseToolResult(await wt.c.callTool({ name: 'treecontext_status', arguments: { scope: 'all' } }))
    expect((every['resume_pointers'] as Array<{ lane: string }>).map((p) => p.lane).sort()).toEqual(['main', 'main', 'worktree:feature-login'])
    expect(every['scope']).toEqual({
      listed: "every lane's resume pointers: each lane's newest first, then the rest newest first, at most 20", lane_count: 2, pointers_left_out: 0,
    })
    const ms = parseToolResult(await m.c.callTool({ name: 'treecontext_status', arguments: {} }))
    expect((ms['resume_pointers'] as Array<{ node_id: string }>).map((p) => p.node_id).sort()).toEqual([older, mainPtr].sort())
    expect(ms['scope']).toEqual({
      lane: 'main', listed: "the resume pointers of the main checkout's own lane (main)",
      other_lane_pointers: 1, other_lane_count: 1, lanes: [{ lane: 'worktree:feature-login', kind: 'chapter summary', age: '0 minutes old', pointers: 1 }],
      widen: 'pass scope "all" to list every lane\'s pointers; treecontext_export with writer reads one lane\'s trail',
    })
    expect(JSON.stringify(ms)).not.toContain(own)
    expect(JSON.stringify(ms)).not.toContain('login form')
    await wt.close(); await m.close()
    await s.close()
  })

  it('names each other lane by the kind and age of its newest pointer, in status and in the packet (D372, D373)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'm', MAIN, 100))
    const t = Math.floor(Date.now() / 1000)
    // The worktree's lane: an older chapter, then a newer bookmark.
    await s.insert('plan: the login form', { metadata: { next_session: true, _writer: 'worktree:feature-login', _writer_src: 'self' }, createdAt: t - 7200 })
    await s.insert('at: the form posts, the CSRF test is next', { metadata: { next_session: true, kind: 'bookmark', _writer: 'worktree:feature-login', _writer_src: 'self' }, createdAt: t - 300 })
    const m = await client(s, 'm')
    const st = parseToolResult(await m.c.callTool({ name: 'treecontext_status', arguments: {} }))
    expect(st['scope']).toMatchObject({
      lane: 'main', other_lane_pointers: 2, other_lane_count: 1,
      lanes: [{ lane: 'worktree:feature-login', kind: 'bookmark', age: '5 minutes old', pointers: 2 }],
    })
    await m.close()
    await s.close()
    withRaw((db) => {
      const main = selfLines(db, { worktree: null, branch: 'main', toplevel: '/repo' }, t)
      expect(main.at(-1)).toBe('1 other lane holds a live pointer, not shown here; the most recent: worktree:feature-login (bookmark, 5 minutes old, 2 live pointers). '
        + 'To look: treecontext_status with scope "all", or treecontext_export with writer naming the lane.')
    })
    // Whatever order the pointers come in, the newest names the kind and age.
    const lanes = summarizeLanes([
      { laneKey: 'worktree:x', kind: 'chapter', label: 'chapter summary', createdAt: t - 7200 },
      { laneKey: 'worktree:x', kind: 'bookmark', label: 'bookmark', createdAt: t - 300 },
    ])
    expect(lanes).toEqual([{ laneKey: 'worktree:x', lane: 'worktree:x', pointers: 2, newestKind: 'bookmark', newestLabel: 'bookmark', newestAt: t - 300 }])
  })

  it('never hands a lane another lane\'s bookmark as its own anchor (D373)', async () => {
    const s = await open()
    const t = Math.floor(Date.now() / 1000)
    // A worktree that left only a bookmark, newer than anything of main's,
    // and a main checkout that holds neither a chapter nor a bookmark.
    const wtBm = (await s.insert('at: the worktree form half wired', { metadata: { next_session: true, kind: 'bookmark', _writer: 'worktree:feature-login', _writer_src: 'self' }, createdAt: t - 60 })).nodeId
    await s.close()
    withRaw((db) => {
      const main = selfLines(db, { worktree: null, branch: 'main', toplevel: '/repo' }, t)
      expect(main[1]).toBe('No chapter summary, bookmark or brief exists for the main lane yet; it starts fresh.')
      expect(main.join('\n')).not.toContain(wtBm)
      expect(main.join('\n')).not.toContain('half wired')
    })
    // The mirror: main's bookmark is never a worktree's anchor.
    const s2 = await open()
    await s2.delete(wtBm)
    const mainBm = (await s2.insert('at: the README half rewritten', { metadata: { next_session: true, kind: 'bookmark', _writer: 'main', _writer_src: 'self' }, createdAt: t - 60 })).nodeId
    await s2.close()
    withRaw((db) => {
      const wt = selfLines(db, { worktree: 'feature-login', branch: 'login-form' }, t)
      expect(wt[1]).toBe('No chapter summary or brief exists for the worktree "feature-login" yet; it starts fresh.')
      expect(wt.join('\n')).not.toContain(mainBm)
      expect(wt.join('\n')).not.toContain('half rewritten')
    })
  })

  it('lists every lane flat for a worker of the ticket door, naming it a worker, never unplaced', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 'm', MAIN, 100); registerSelf(db, 'wt', WT, 100) })
    const m = await client(s, 'm')
    const mainPtr = (await insert(m.c, 'plan: the release', { next_session: true }))['node_id'] as string
    const wt = await client(s, 'wt')
    const wtPtr = (await insert(wt.c, 'plan: the login form', { next_session: true }))['node_id'] as string
    await s.registerWorker({
      sessionId: 'w1', door: 'library',
      ticket: { parent: { id: 'm' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
      process: { pid: 4242, start: 1000, host: 'a-host-that-is-not-this-one' },
    })
    const w = await client(s, 'w1')
    const st = parseToolResult(await w.c.callTool({ name: 'treecontext_status', arguments: {} }))
    expect((st['resume_pointers'] as Array<{ node_id: string; lane: string }>).map((p) => [p.node_id, p.lane]).sort())
      .toEqual([[mainPtr, 'main'], [wtPtr, 'worktree:feature-login']].sort())
    expect(st['scope']).toEqual({
      listed: "every lane's resume pointers, flat, each naming its lane",
      worker: 'this session is a worker of the ticket door (builder), in no checkout\'s lane: its harness feeds it by its brief and the key lookup, so status lists every lane',
    })
    expect(JSON.stringify(st['scope'])).not.toContain('could not be placed')
    await m.close(); await wt.close(); await w.close()
    await s.close()
  })

  it('lists every lane flat for a session it cannot place, and says so', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'm', MAIN, 100))
    const m = await client(s, 'm')
    await insert(m.c, 'plan: the release', { next_session: true })
    const u = await client(s, 'nobody')
    const st = parseToolResult(await u.c.callTool({ name: 'treecontext_status', arguments: {} }))
    expect((st['resume_pointers'] as unknown[]).length).toBe(1)
    expect(st['scope']).toEqual({
      listed: "every lane's resume pointers, flat, each naming its lane",
      unplaced: 'this session could not be placed: no session-start hook registered it in a checkout, so status lists every lane',
    })
    await m.close(); await u.close()
    await s.close()
  })
})

describe('self names (F6, F7)', () => {
  it('disambiguates two worktrees of one name and keeps each name stable', async () => {
    const s = await open()
    await s.close()
    withRaw((db) => {
      expect(registerSelf(db, 'a', { ...WT, toplevel: '/one/feature-login' }, 1)).toBe('feature-login')
      const other = registerSelf(db, 'b', { ...WT, toplevel: '/two/feature-login' }, 2)
      expect(other).toMatch(/^feature-login@[0-9a-f]{6}$/)
      expect(registerSelf(db, 'c', { ...WT, toplevel: '/two/feature-login' }, 3)).toBe(other)
      expect(registerSelf(db, 'd', { ...WT, toplevel: '/one/feature-login' }, 4)).toBe('feature-login')
      expect(worktreeLaneName(db, { ...MAIN })).toBeNull()
    })
  })

  it('reads a detached HEAD as no branch', () => {
    const repo = join(tmpDir, 'repo')
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    execFileSync('git', ['init', '-q', '-b', 'main', repo], { env })
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'one'], { cwd: repo, env })
    expect(gitSelfOf(repo).branch).toBe('main')
    execFileSync('git', ['checkout', '-q', '--detach'], { cwd: repo, env })
    expect(gitSelfOf(repo)).toMatchObject({ branch: null, worktree: null })
  })

  it('keeps a subagent type from joining the main or a worktree lane', () => {
    expect(agentWriterOf('main', 'a1')).toBe('agent:main')
    expect(agentWriterOf('worktree:x', 'a1')).toBe('agent:worktree:x')
    expect(agentWriterOf('agent:y', 'a1')).toBe('agent:agent:y')
    // D263: the client's own writer is never a subagent type's.
    expect(agentWriterOf('claude-code', 'a1')).toBe('agent:claude-code')
    expect(agentWriterOf('tester', 'a1')).toBe('tester')
    expect(agentWriterOf(null, 'a1')).toBe('a1')
    expect(laneWriterOf({ _writer: 'agent:main', _writer_agent_id: 'a1' })).toBe('agent:main')
  })
})

describe('the echo heal\'s guards (F-B, F-C, F-F)', () => {
  it('heals only within the window and only from the row\'s own session', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    const id = (await insert(c, 'orchestrator: a note'))['node_id'] as string
    const created = withRaw((db) => (db.prepare('SELECT created_at AS t FROM nodes WHERE node_id = ?').get(id) as { t: number }).t)
    const echo = { nodeId: id, echoSessionId: 's1', deduplicated: false, agentId: 'a1', agentType: 'tester' }
    expect(s.store.healWriterFromEcho({ ...echo, echoTs: created + 61 }).outcome).toBe('outside-window')
    expect(s.store.healWriterFromEcho({ ...echo, echoTs: created - 61 }).outcome).toBe('outside-window')
    expect(s.store.healWriterFromEcho({ ...echo, echoSessionId: 's-other', echoTs: created + 1 }).outcome).toBe('other-session')
    expect(meta(id)).toMatchObject({ _writer: 'main', _writer_src: 'self' })
    expect(s.store.healWriterFromEcho({ ...echo, echoTs: created + 59 }).outcome).toBe('corrected')
    expect(meta(id)).toMatchObject({ _writer: 'tester', _writer_src: 'echo', _writer_agent_id: 'a1' })
    expect(s.store.healWriterFromEcho({ ...echo, echoTs: created + 59 }).outcome).toBe('confirmed')
    await close()
    await s.close()
  })

  it('drops a caller\'s supersession trace and heal record', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 's1', MAIN, 100))
    const { c, close } = await client(s, 's1')
    const id = (await insert(c, 'note', {
      _superseded_prior: { next_session: true }, _supersedes_referenced: ['x'], _writer_heal_retired: ['x'], _writer_heal_unretired: 'x',
    }))['node_id'] as string
    const m = meta(id)
    for (const k of ['_superseded_prior', '_supersedes_referenced', '_writer_heal_retired', '_writer_heal_unretired']) expect(m[k]).toBeUndefined()
    await close()
    await s.close()
  })
})

// ── The lane read (D376, D374): a lane from the registry ────────────────

describe('the undetermined writers\' lane (D376)', () => {
  it('keys `unregistered` apart from main and from the ambiguous lane; an unstamped row stays main\'s', () => {
    expect(laneWriterOf({ _writer_src: 'unregistered' })).toBe(UNKNOWN_LANE)
    expect(laneWriterOf({ _writer_src: 'unregistered', agent_type: 'tester' })).toBe(UNKNOWN_LANE)
    expect(UNKNOWN_LANE).not.toBe(AMBIGUOUS_LANE)
    expect(UNKNOWN_LANE).not.toBe(MAIN_LANE)
    expect(laneWriterOf({})).toBe(MAIN_LANE)
    expect(laneWriterOf({ _cc_session_id: 'old' })).toBe(MAIN_LANE)
    expect(laneLabelOf(UNKNOWN_LANE)).toBe('writer unknown')
    expect(laneLabelOf(MAIN_LANE)).toBe('main')
  })

  it('stamps a caller it cannot place, and its chapters supersede one another and no placed lane\'s', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'm', MAIN, 100))
    const m = await client(s, 'm')
    const mainChapter = (await insert(m.c, 'plan: the release', { next_session: true }))['node_id'] as string
    const u = await client(s, 'u-unplaced')
    const first = (await insert(u.c, 'plan: the first draft', { next_session: true }))['node_id'] as string
    expect(meta(first)).toMatchObject({ _writer_src: 'unregistered' })
    expect(meta(first)['_writer']).toBeUndefined()
    // Its own lane: the second retires the first.
    const second = await insert(u.c, 'plan: the second draft', { next_session: true }, [first])
    expect(second['superseded']).toEqual([first])
    expect(meta(first)['next_session']).toBeUndefined()
    // Never a placed lane's: main's chapter is referenced, not retired …
    const third = await insert(u.c, 'plan: a third draft', { next_session: true }, [mainChapter])
    expect(third).toMatchObject({ superseded: [], referenced: [mainChapter] })
    expect(meta(mainChapter)['next_session']).toBe(true)
    // … and a placed writer never retires one of them.
    const fromMain = await insert(m.c, 'plan: main takes over', { next_session: true }, [second['node_id'] as string])
    expect(fromMain).toMatchObject({ superseded: [], referenced: [second['node_id']] })
    expect(meta(second['node_id'] as string)['next_session']).toBe(true)
    await m.close(); await u.close()
    await s.close()
  })

  it('an echo of an unplaced session\'s own agent leaves the row undetermined', async () => {
    const s = await open()
    const u = await client(s, 'u-unplaced')
    const id = (await insert(u.c, 'plan: unplaced', { next_session: true }))['node_id'] as string
    const created = withRaw((db) => (db.prepare('SELECT created_at AS t FROM nodes WHERE node_id = ?').get(id) as { t: number }).t)
    expect(s.store.healWriterFromEcho({ nodeId: id, echoSessionId: 'u-unplaced', deduplicated: false, agentId: null, agentType: null, echoTs: created + 1 }).outcome).toBe('confirmed')
    expect(meta(id)).toMatchObject({ _writer_src: 'unregistered' })
    expect(meta(id)['_writer']).toBeUndefined()
    await u.close()
    await s.close()
  })
})

describe('one lane rule for every reader (D379)', () => {
  it('places the session\'s own agent\'s row by the registry first, and leaves every other row to its stamp', () => {
    const wt = 'worktree:feature-login'
    // The session's own agent's row, placed: the checkout's, stamp or none.
    expect(laneOfRow({ _cc_session_id: 'wt' }, wt)).toBe(wt)
    expect(laneOfRow({ _cc_session_id: 'wt', _writer: 'main', _writer_src: 'self' }, wt)).toBe(wt)
    expect(laneOfRow({ _cc_session_id: 'm', _writer: wt, _writer_src: 'self' }, 'main')).toBe(MAIN_LANE)
    // Never held: its stamp, an unstamped row main's (D243, R7a).
    expect(laneOfRow({ _cc_session_id: 'old' }, undefined)).toBe(MAIN_LANE)
    expect(laneOfRow({ _cc_session_id: 'old', _writer: 'main', _writer_src: 'self' }, undefined)).toBe(MAIN_LANE)
    // Held, placed in no checkout (a worker's session, a self that never
    // registered): an unstamped row is writer unknown, never main (R7); a
    // stamp still decides.
    expect(laneOfRow({ _cc_session_id: 'wk' }, null)).toBe(UNKNOWN_LANE)
    expect(laneOfRow({ _cc_session_id: 'wk', _writer: 'main', _writer_src: 'self' }, null)).toBe(MAIN_LANE)
    expect(laneOfRow({ _cc_session_id: 'wk', _writer: 'builder', _writer_agent_id: 'worker' }, null)).toBe('builder')
    expect(laneOfRow({ _cc_session_id: 'wk', agent_type: 'tester' }, null)).toBe('tester')
    // A helper's row stays its role's (R8), however the session is placed.
    expect(laneOfRow({ _cc_session_id: 'wt', _writer: 'tester', _writer_src: 'echo', _writer_agent_id: 'a2' }, wt)).toBe('tester')
    expect(laneOfRow({ _cc_session_id: 'wt', _writer: 'claude-code', _writer_agent_id: 'x9', kind: 'internal-summary' }, wt)).toBe('claude-code')
    // A helper's agent id with no writer named is still no checkout's own
    // row (laneRowsSql subtracts it from the lane the same way).
    expect(laneOfRow({ _cc_session_id: 'wt', _writer_agent_id: 'a2' }, wt)).not.toBe(wt)
    expect(laneOfRow({ _cc_session_id: 'wt', _writer: wt, _writer_agent_id: 'a2' }, 'main')).not.toBe(MAIN_LANE)
    // A role claimed with no stamp is the role's (D243).
    expect(laneOfRow({ _cc_session_id: 'wt', agent_type: 'tester' }, wt)).toBe('tester')
    // Writer unknown and the ambiguous writer are never placed (R7, D235).
    expect(laneOfRow({ _cc_session_id: 'wt', _writer_src: 'unregistered' }, wt)).toBe(UNKNOWN_LANE)
    expect(laneOfRow({ _cc_session_id: 'wt', _writer: 'main', _writer_src: 'ambiguous' }, wt)).toBe(AMBIGUOUS_LANE)
    // An import is its handoff lane (D223).
    expect(laneOfRow({ session_id: 'handoff:wt', _handoff_file: 'h.json' }, wt)).toBe('handoff:wt')
  })

  /** Main `m` and the worktree `wt` registered; chapters a program wrote
   *  through the library in `wt`'s session, no stamp. */
  async function libraryWorld(n: number): Promise<{ s: FlatStore; lib: string[] }> {
    const s = await open()
    withRaw((db) => { registerSelf(db, 'm', MAIN, 100); registerSelf(db, 'wt', WT, 100) })
    const lib: string[] = []
    for (let i = 0; i < n; i++) {
      lib.push((await s.insert(`plan: the layout ${i}, from a script`, { metadata: { next_session: true, _cc_session_id: 'wt' }, createdAt: Date.now() / 1000 - 600 + i })).nodeId)
    }
    for (const id of lib) expect(meta(id)['_writer']).toBeUndefined()
    return { s, lib }
  }

  it('status lists the chapter in the worktree\'s lane and counts it among main\'s other lanes', async () => {
    const { s, lib } = await libraryWorld(1)
    const main = s.status({ lane: 'main' })
    expect(main.resumePointers).toEqual([])
    expect(main.otherLanes?.map((l) => [l.lane, l.pointers])).toEqual([['worktree:feature-login', 1]])
    const wt = s.status({ lane: 'worktree:feature-login' })
    expect(wt.resumePointers.map((p) => [p.nodeId, p.lane])).toEqual([[lib[0], 'worktree:feature-login']])
    expect(wt.otherLanes).toEqual([])
    await s.close()
  })

  it('supersession reads the same lane: the worktree retires it, main never does', async () => {
    const { s, lib } = await libraryWorld(2)
    const w = await client(s, 'wt')
    const own = await insert(w.c, 'plan: the layout, settled', { next_session: true }, [lib[0]!])
    expect(own).toMatchObject({ writer: 'worktree:feature-login', superseded: [lib[0]] })
    expect(meta(lib[0]!)).toMatchObject({ superseded_by: own['node_id'] })
    const m = await client(s, 'm')
    const foreign = await insert(m.c, 'plan: main takes the layout', { next_session: true }, [lib[1]!])
    expect(foreign).toMatchObject({ writer: 'main', superseded: [], referenced: [lib[1]] })
    expect(meta(lib[1]!)['next_session']).toBe(true)
    expect(meta(lib[1]!)['superseded_by']).toBeUndefined()
    await w.close(); await m.close()
    await s.close()
  })

  it('the echo heal reads the same lane: a row the echo moves to the worktree performs the supersession it was refused', async () => {
    const { s, lib } = await libraryWorld(1)
    withRaw((db) => registerSubagent(db, 'wt', 'a2', 'tester', WT, 101))
    const w = await client(s, 'wt')
    // The insert reads the caller as the live tester, provisionally: the
    // supersession is held as pending until the echo (D420).
    const r = await insert(w.c, 'plan: the layout, settled', { next_session: true }, [lib[0]!])
    expect(r).toMatchObject({ writer: 'tester', writer_src: 'provisional', superseded: [] })
    expect((r['supersession_pending'] as Array<{ node_id: string }>).map((p) => p.node_id)).toEqual([lib[0]])
    const id = r['node_id'] as string
    const created = withRaw((db) => (db.prepare('SELECT created_at AS t FROM nodes WHERE node_id = ?').get(id) as { t: number }).t)
    // Its echo carries no agent fields: the worktree's own agent wrote it.
    const healed = s.store.healWriterFromEcho({ nodeId: id, echoSessionId: 'wt', deduplicated: false, agentId: null, agentType: null, echoTs: created + 1 })
    expect(healed).toMatchObject({ outcome: 'corrected', retired: [lib[0]] })
    expect(meta(id)).toMatchObject({ _writer: 'worktree:feature-login', _writer_src: 'echo', _writer_heal_retired: [lib[0]] })
    expect(meta(lib[0]!)).toMatchObject({ superseded_by: id })
    expect(meta(lib[0]!)['next_session']).toBeUndefined()
    await w.close()
    await s.close()
  })

  it('a pending supersession of another lane\'s entry is listed in the inserting session\'s status, each lane seeing only its own text (D420, D372; review F2)', async () => {
    const { s, lib } = await libraryWorld(1)
    withRaw((db) => registerSubagent(db, 'm', 'a1', 'tester', MAIN, Date.now() / 1000 - 30))
    const m = await client(s, 'm')
    // The main checkout's own agent, silent since the tester started: its
    // bookmark is stamped the tester's, provisionally; held, no echo yet.
    const r = await insert(m.c, 'bookmark: main takes the layout', { kind: 'bookmark' }, [lib[0]!])
    expect(r).toMatchObject({ writer: 'tester', writer_src: 'provisional' })
    const id = r['node_id'] as string
    type Pending = { node_id?: string; preview?: string; withheld?: string; lane: string; pending: Array<{ node_id?: string; preview?: string; withheld?: string; lane: string }> }
    const pendingOf = async (c: Client): Promise<Pending[]> =>
      ((parseToolResult(await c.callTool({ name: 'treecontext_status', arguments: {} }))['pending_supersessions'] ?? []) as Pending[])
    // The session that made the insert sees it, by its own session's
    // placement; the worktree's target is named by its lane alone.
    const fromMain = await pendingOf(m.c)
    expect(fromMain).toHaveLength(1)
    expect(fromMain[0]).toMatchObject({ node_id: id, preview: 'bookmark: main takes the layout', lane: 'tester' })
    expect(fromMain[0]!.pending).toEqual([expect.objectContaining({ lane: 'worktree:feature-login', withheld: expect.any(String) })])
    expect(JSON.stringify(fromMain)).not.toContain(lib[0]!)
    expect(JSON.stringify(fromMain)).not.toContain('plan: the layout 0')
    // The worktree sees its own target held, the main entry by its lane alone.
    const w = await client(s, 'wt')
    const fromWt = await pendingOf(w.c)
    expect(fromWt).toHaveLength(1)
    expect(fromWt[0]).toMatchObject({ lane: 'tester', withheld: expect.any(String) })
    expect(fromWt[0]!.pending).toEqual([expect.objectContaining({ node_id: lib[0], preview: 'plan: the layout 0, from a script', lane: 'worktree:feature-login' })])
    expect(JSON.stringify(fromWt)).not.toContain(id)
    expect(JSON.stringify(fromWt)).not.toContain('main takes the layout')
    // A third lane, neither the entry's session's nor the target's, sees nothing.
    withRaw((db) => registerSelf(db, 'other', { ...WT, worktree: 'other', cwd: '/other', toplevel: '/other' }, 100))
    const o = await client(s, 'other')
    expect(await pendingOf(o.c)).toEqual([])
    await m.close(); await w.close(); await o.close()
    await s.close()
  })

  it('a held stamp\'s dedup hit that names the survivor itself reports it as self, the rest as not_exact (D420)', async () => {
    const { s } = await libraryWorld(0)
    const m = await client(s, 'm')
    const x = (await insert(m.c, 'plan: the layout, once', { next_session: true }))['node_id'] as string
    const y = (await insert(m.c, 'plan: another layout', { next_session: true }))['node_id'] as string
    withRaw((db) => registerSubagent(db, 'm', 'a1', 'tester', MAIN, Date.now() / 1000 + 1))
    // D802: a held stamp folds only into its own lane's row, so the
    // survivor is the subagent's: its echo named it the writer of `x`.
    s.store.healWriterFromEcho({ nodeId: x, echoSessionId: 'm', echoTs: Date.now() / 1000, deduplicated: false, agentId: 'a1', agentType: 'tester' })
    const r = await insert(m.c, 'plan: the layout, once', { next_session: true }, [x, y])
    expect(r).toMatchObject({ deduplicated: true })
    expect(r['supersede_misses']).toEqual([{ nodeId: x, reason: 'self' }, { nodeId: y, reason: 'not_exact' }])
    expect(meta(y)['next_session']).toBe(true)
    await m.close()
    await s.close()
  })

  it('the referrer shown from another lane reads the same lane', async () => {
    const { s, lib } = await libraryWorld(1)
    const m = await client(s, 'm')
    const fromMain = (await insert(m.c, 'main: the layout clashes with the README', { refs: [lib[0]] }))['node_id'] as string
    const w = await client(s, 'wt')
    // Newer, and the worktree's own: not the one shown.
    await insert(w.c, 'worktree: a note on the layout', { refs: [lib[0]] })
    expect(withRaw((db) => referencedBy(db, lib[0]!))).toMatchObject({ count: 2, newest: { nodeId: fromMain, writer: 'main' } })
    await w.close(); await m.close()
    await s.close()
  })

  it('a subagent\'s scope carries the spawning worktree\'s chapter, as status lists it', async () => {
    const { s, lib } = await libraryWorld(1)
    expect(s.subagentScopeFor('wt', 'tester').ids).toContain(lib[0])
    expect(s.subagentScopeFor('m', 'tester').ids).not.toContain(lib[0])
    await s.close()
  })
})

describe('one lane rule for every reader: the cut, the seat, and each reader\'s own half (D379, the gate-fix review)', () => {
  const lanesOf = (st: { otherLanes?: Array<{ lane: string; pointers: number }> }): Array<[string, number]> =>
    (st.otherLanes ?? []).map((l) => [l.lane, l.pointers])

  /** A lane-scoped relevance page in `wt` that would seat a chapter of the
   *  worktree's session: six newer captured turns of the session that match
   *  more of the words, the chapter matching one. Returns the query. */
  async function seatWorld(s: FlatStore): Promise<string> {
    const t0 = Date.now() / 1000
    for (let i = 0; i < 6; i++) {
      await s.insert(`omega next step ${i}: the doctor table rows`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'wt' }, sourceLabel: 'auto-capture', createdAt: t0 + 1 + i })
    }
    return 'omega next step the doctor table'
  }
  /** The chapter is found by the worktree's search (its scope), and is no
   *  page's seat: a page of three is the ranking's first three. */
  async function expectFoundNeverSeated(s: FlatStore, q: string, chapter: string): Promise<void> {
    const lane = 'worktree:feature-login'
    const wide = await s.query(q, { topK: 100, recencyWeight: 0.25, lane })
    expect(wide.map((h) => h.nodeId), 'found by the lane\'s search').toContain(chapter)
    expect(wide.slice(0, 3).map((h) => h.nodeId), 'ranked below the page').not.toContain(chapter)
    const page = await s.query(q, { topK: 3, recencyWeight: 0.25, lane })
    expect(page.map((h) => h.nodeId)).toEqual(wide.slice(0, 3).map((h) => h.nodeId))
  }

  it('Z1: an ambiguous chapter written through the tool in a worktree is found by its search and never seated as its own (F1a, P4)', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'wt', WT, 100)
      registerSubagent(db, 'wt', 'a1', 'tester', WT, 101)
      registerSubagent(db, 'wt', 'a2', 'reviewer', WT, 101)
    })
    const w = await client(s, 'wt')
    const r = await insert(w.c, 'omega plan: rewrite the install section', { next_session: true })
    await w.close()
    const chapter = r['node_id'] as string
    expect(meta(chapter)).toMatchObject({ _writer_src: 'ambiguous' })
    // Status: not the worktree's own, counted under the ambiguous writer.
    const st = s.status({ lane: 'worktree:feature-login' })
    expect(st.resumePointers).toEqual([])
    expect(lanesOf(st)).toEqual([['ambiguous writer', 1]])
    await expectFoundNeverSeated(s, await seatWorld(s), chapter)
    await s.close()
  })

  it('Z2: a library chapter in a worktree\'s session claiming a role is the role\'s in status, and never seated as the worktree\'s own (F1b, P2)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'wt', WT, 100))
    const chapter = (await s.insert('omega plan: rewrite the install section', { metadata: { next_session: true, _cc_session_id: 'wt', agent_type: 'tester' }, createdAt: Date.now() / 1000 - 3600 })).nodeId
    expect(meta(chapter)['_writer']).toBeUndefined()
    const st = s.status({ lane: 'worktree:feature-login' })
    expect(st.resumePointers).toEqual([])
    expect(lanesOf(st)).toEqual([['tester', 1]])
    await expectFoundNeverSeated(s, await seatWorld(s), chapter)
    await s.close()
  })

  it('Z3: an unstamped library chapter in a ticket-door worker\'s session is writer unknown, never main\'s own (F1c)', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'm', MAIN, 100)
      registerSelf(db, 'wt', WT, 100)
      registerWorkerLeg(db, {
        sessionId: 'wk', door: 'library', at: 102, where: { worktree: 'feature-login' },
        ticket: { parent: { id: 'wt' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
        process: { pid: null, start: null, host: 'laptop' },
      })
    })
    const chapter = (await s.insert('plan: zebra quokka worker notes', { metadata: { next_session: true, _cc_session_id: 'wk' } })).nodeId
    expect(meta(chapter)['_writer']).toBeUndefined()
    // Main's status and packet: nothing of its own; the chapter counted
    // under writer unknown, never its text or id.
    const main = s.status({ lane: 'main' })
    expect(main.resumePointers).toEqual([])
    expect(lanesOf(main)).toEqual([['writer unknown', 1]])
    const lines = withRaw((db) => selfLines(db, { worktree: null, branch: 'main', toplevel: '/repo' }, Date.now() / 1000))
    expect(lines[1]).toBe('No chapter summary, bookmark or brief exists for the main lane yet; it starts fresh.')
    expect(lines[2]).toMatch(/^1 other lane holds a live pointer, not shown here; the most recent: writer unknown \(chapter summary/)
    expect(lines.join('\n')).not.toContain(chapter)
    expect(lines.join('\n')).not.toContain('zebra')
    // Nor the worktree's, whose worker it is (R8: a helper's row is never
    // its checkout's own).
    const wt = s.status({ lane: 'worktree:feature-login' })
    expect(wt.resumePointers).toEqual([])
    expect(lanesOf(wt)).toEqual([['writer unknown', 1]])
    // The cut every reader uses: main's search and main's trail agree.
    expect((await s.query('zebra quokka', { topK: 10, lane: 'main' })).map((h) => h.nodeId)).not.toContain(chapter)
    expect(s.writerTrail('main', 100).nodes.map((n) => String(n.nodeId))).not.toContain(chapter)
    await s.close()
  })

  it('a session the registry holds through a subagent alone is placed nowhere: its unstamped chapter is writer unknown (F1c, P13)', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'm', MAIN, 100)
      registerSubagent(db, 'so', 'a3', 'tester', WT, 101)
    })
    const chapter = (await s.insert('plan: a self that never registered', { metadata: { next_session: true, _cc_session_id: 'so' } })).nodeId
    const wt = s.status({ lane: 'worktree:feature-login' })
    expect(wt.resumePointers).toEqual([])
    expect(lanesOf(wt)).toEqual([['writer unknown', 1]])
    const main = s.status({ lane: 'main' })
    expect(main.resumePointers.map((p) => p.nodeId)).not.toContain(chapter)
    await s.close()
  })

  it('placementsOf places a session by its self registration only, and tells a held session from one never held (P13)', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'm', MAIN, 100)
      registerSelf(db, 'wt', WT, 100)
      registerSubagent(db, 'wt', 'a2', 'tester', WT, 101)
      registerSubagent(db, 'so', 'a3', 'tester', WT, 101)
      registerWorkerLeg(db, {
        sessionId: 'wk', door: 'library', at: 102, where: { worktree: 'feature-login' },
        ticket: { parent: { id: 'wt' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
        process: { pid: null, start: null, host: 'laptop' },
      })
    })
    await s.close()
    const placed = withRaw((db) => placementsOf(db, ['m', 'wt', 'so', 'wk', 'never', null, undefined, '']))
    expect([...placed.entries()].sort()).toEqual([['m', 'main'], ['so', null], ['wk', null], ['wt', 'worktree:feature-login']])
    expect(placed.has('never')).toBe(false)
  })

  it('an unstamped writer in a held but unplaced session never opens the pre-stamp door (D378 unchanged)', async () => {
    const s = await open()
    // No session in the main checkout: the door would be open to a writer
    // the store stamped `unregistered`.
    withRaw((db) => {
      registerSelf(db, 'wt', WT, 100)
      registerWorkerLeg(db, {
        sessionId: 'wk', door: 'library', at: 102,
        ticket: { parent: { id: 'wt' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
        process: { pid: null, start: null, host: 'laptop' },
      })
    })
    const older = (await s.insert('plan: the first release', { metadata: { next_session: true, _cc_session_id: 'old' }, createdAt: Date.now() / 1000 - 86_400 })).nodeId
    const r = await s.insert('plan: a script in the worker\'s session', { metadata: { next_session: true, _cc_session_id: 'wk' }, supersedes: [older] })
    expect(r.superseded ?? []).toEqual([])
    expect(meta(older)['next_session']).toBe(true)
    expect(meta(older)['_retired_across']).toBeUndefined()
    expect(meta(r.nodeId)['_supersedes_across']).toBeUndefined()
    expect(meta(r.nodeId)['refs']).toEqual([older])
    await s.close()
  })

  it('a row stamped unregistered stays writer unknown in status after its session registers in a checkout (P3)', async () => {
    const s = await open()
    const late = await client(s, 'late')
    const chapter = (await insert(late.c, 'plan: written before the hook registered', { next_session: true }))['node_id'] as string
    await late.close()
    expect(meta(chapter)).toMatchObject({ _writer_src: 'unregistered' })
    withRaw((db) => registerSelf(db, 'late', WT, 200))
    const wt = s.status({ lane: 'worktree:feature-login' })
    expect(wt.resumePointers).toEqual([])
    expect(lanesOf(wt)).toEqual([['writer unknown', 1]])
    await s.close()
  })

  it('a stamped chapter of the session\'s own agent is its session\'s checkout\'s, whatever its stamp (P5)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'moved', MAIN, 100))
    const c = await client(s, 'moved')
    const chapter = (await insert(c.c, 'plan: the session resumes in the worktree', { next_session: true }))['node_id'] as string
    await c.close()
    expect(meta(chapter)).toMatchObject({ _writer: 'main', _writer_src: 'self' })
    // Resumed in the worktree: the registry places the session there now.
    withRaw((db) => registerSelf(db, 'moved', WT, 200))
    expect(s.status({ lane: 'worktree:feature-login' }).resumePointers.map((p) => p.nodeId)).toEqual([chapter])
    expect(s.status({ lane: 'main' }).resumePointers).toEqual([])
    await s.close()
  })

  it('the inserting row\'s own lane: a library chapter in the worktree\'s session retires the previous one, under main\'s session id it does not (F3, P8)', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 'm', MAIN, 100); registerSelf(db, 'wt', WT, 100) })
    const first = (await s.insert('plan: the layout, from a script', { metadata: { next_session: true, _cc_session_id: 'wt' }, createdAt: Date.now() / 1000 - 60 })).nodeId
    const second = await s.insert('plan: the layout, settled by the script', { metadata: { next_session: true, _cc_session_id: 'wt' }, supersedes: [first] })
    expect(second.superseded).toEqual([first])
    expect(meta(first)).toMatchObject({ superseded_by: second.nodeId })
    expect(meta(first)['next_session']).toBeUndefined()
    expect(s.status({ lane: 'worktree:feature-login' }).resumePointers.map((p) => p.nodeId)).toEqual([second.nodeId])
    // The same insert under main's session id is another lane's writer.
    const fromMain = await s.insert('plan: main takes the layout', { metadata: { next_session: true, _cc_session_id: 'm' }, supersedes: [second.nodeId] })
    expect(fromMain.superseded ?? []).toEqual([])
    expect(meta(second.nodeId)['next_session']).toBe(true)
    expect(meta(fromMain.nodeId)['refs']).toEqual([second.nodeId])
    await s.close()
  })

  it('the bookmark chain reads the same lane: a library bookmark in the worktree\'s session retires its earlier one (F4, P6, P8)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'wt', WT, 100))
    const first = (await s.insert('at: the layout half done', { metadata: { next_session: true, kind: 'bookmark', _cc_session_id: 'wt' }, createdAt: Date.now() / 1000 - 60 })).nodeId
    const second = (await s.insert('at: the layout done, tests next', { metadata: { next_session: true, kind: 'bookmark', _cc_session_id: 'wt' } })).nodeId
    expect(meta(first)).toMatchObject({ superseded_by: second })
    expect(meta(first)['next_session']).toBeUndefined()
    expect(s.status({ lane: 'worktree:feature-login' }).resumePointers.map((p) => p.nodeId)).toEqual([second])
    await s.close()
  })

  it('the referrer shown reads each referrer\'s lane: a library referrer in the worktree is shown from another lane before main\'s newer one (F4, P12)', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 'm', MAIN, 100); registerSelf(db, 'wt', WT, 100) })
    const m = await client(s, 'm')
    const plan = (await insert(m.c, 'plan: the release', { next_session: true }))['node_id'] as string
    const fromWt = (await s.insert('worktree script: the release clashes with the layout', { metadata: { _cc_session_id: 'wt', refs: [plan] }, createdAt: Date.now() / 1000 - 30 })).nodeId
    // Newer, and main's own: not the one shown.
    await insert(m.c, 'main: a note on the release', { refs: [plan] })
    await m.close()
    expect(withRaw((db) => referencedBy(db, plan))).toMatchObject({ count: 2, newest: { nodeId: fromWt, writer: 'wt' } })
    await s.close()
  })
})

describe('a lane read from the registry (D376, D374)', () => {
  /** A store with every kind of row a lane's read must place:
   *  main session `m` (its own turn, chapter, a subagent's trail and
   *  report, the client's internal summary, an unplaced write), worktree
   *  session `wt` (its own turn from an earlier release, unstamped; its
   *  subagent's report), a worker of `m` (trail and return), an orphan
   *  worker (return), imports by `m`, `wt` and the shell, a session the
   *  registry never held, and an unplaced client's chapter. */
  async function world(): Promise<{ s: FlatStore; ids: Record<string, string> }> {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'm', MAIN, 100)
      registerSelf(db, 'wt', WT, 100)
      registerSubagent(db, 'm', 'a1', 'tester', MAIN, 101)
      registerSubagent(db, 'wt', 'a2', 'tester', WT, 101)
      const worker = db.prepare(
        `INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, parent_session) VALUES (?, 'worker', 'doctor-writer', 102, 'worker', ?)`,
      )
      worker.run('w1', 'm')
      worker.run('w-orphan', null)
    })
    const ids: Record<string, string> = {}
    const put = async (name: string, text: string, metadata: Record<string, unknown>): Promise<void> => {
      ids[name] = (await s.insert(text, { metadata, ...(metadata['source'] ? { sourceLabel: String(metadata['source']) } : {}) })).nodeId
    }
    const capture = { source: 'auto-capture', role: 'tool' }
    await put('mainTurn', 'zeta main turn', { ...capture, session_id: 'm' })
    await put('mainChapter', 'zeta main chapter', { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self' })
    await put('subTrail', 'zeta tester tool call', { ...capture, session_id: 'm', _writer: 'tester', _writer_agent_id: 'a1', _writer_src: 'hook' })
    await put('subReport', 'zeta tester report', { session_id: 'm', kind: 'subagent-summary', _writer: 'tester', _writer_agent_id: 'a1', _writer_src: 'hook', source: 'auto-capture' })
    await put('internal', 'zeta internal summary', { session_id: 'm', kind: 'internal-summary', _writer: 'claude-code', _writer_agent_id: 'a9', _writer_src: 'hook', source: 'auto-capture' })
    await put('unknownInMain', 'zeta unplaced write in main session', { _cc_session_id: 'm', _writer_src: 'unregistered' })
    await put('wtTurn', 'zeta worktree turn from an earlier release', { ...capture, session_id: 'wt' })
    await put('wtReport', 'zeta worktree tester report', { session_id: 'wt', kind: 'subagent-summary', _writer: 'tester', _writer_agent_id: 'a2', _writer_src: 'hook', source: 'auto-capture' })
    await put('workerTrail', 'zeta worker tool call', { ...capture, session_id: 'w1', _writer: 'doctor-writer', _writer_agent_id: 'worker' })
    await put('workerReturn', 'zeta worker return', { session_id: 'w1', kind: 'subagent-summary', _writer: 'doctor-writer', _writer_agent_id: 'worker', _writer_src: 'declared' })
    await put('orphanReturn', 'zeta orphan return', { session_id: 'w-orphan', kind: 'subagent-summary', _writer: 'doctor-writer', _writer_agent_id: 'worker', _writer_src: 'declared' })
    await put('importByMain', 'zeta imported by main', { session_id: 'handoff:a', _handoff_importer: 'm', _handoff_file: 'a.json' })
    await put('importByShell', 'zeta imported by the shell', { session_id: 'handoff:b', _handoff_importer: 'shell:bing', _handoff_file: 'b.json' })
    await put('importByWt', 'zeta imported by the worktree', { session_id: 'handoff:c', _handoff_importer: 'wt', _handoff_file: 'c.json' })
    await put('neverHeld', 'zeta first release chapter', { _cc_session_id: 'old', next_session: true })
    await put('unknownChapter', 'zeta unplaced chapter', { _cc_session_id: 'u', _writer_src: 'unregistered', next_session: true })
    return { s, ids }
  }
  const pick = (ids: Record<string, string>, names: string[]): string[] => names.map((n) => ids[n]!).sort()
  async function scoped(s: FlatStore, lane?: string): Promise<string[]> {
    const hits = await s.query('zeta', { topK: 100, ...(lane ? { lane } : {}) })
    return hits.map((h) => h.nodeId).sort()
  }

  it('scopes main\'s search to its sessions, its helpers\' reports and imports, never a trail or an undetermined writer', async () => {
    const { s, ids } = await world()
    // D1615: the client's own side call (the legacy internal summary among
    // them) is the lane's row, never a helper's trail, and the fence holds it
    // back from every search that does not name its kind.
    expect(await scoped(s, 'main')).toEqual(pick(ids, [
      'mainTurn', 'mainChapter', 'subReport', 'workerReturn', 'importByMain', 'importByShell', 'neverHeld',
    ]))
    expect((await s.query('zeta', { topK: 100, lane: 'main', metadataFilter: { kind: 'internal-summary' } })).map((h) => h.nodeId)).toEqual([ids['internal']])
    expect(await scoped(s, 'worktree:feature-login')).toEqual(pick(ids, ['wtTurn', 'wtReport', 'importByWt']))
    // The whole store still holds every one of them; the fence holds the side call back there too.
    expect(await scoped(s)).toEqual(Object.values(ids).filter((id) => id !== ids['internal']).sort())
    await s.close()
  })

  it('confines the conversation window to the lane', async () => {
    const { s, ids } = await world()
    const hits = await s.query('zeta main chapter', { topK: 1, lane: 'main', conversationWindow: 5 })
    expect(hits[0]!.nodeId).toBe(ids['mainChapter'])
    const around = JSON.stringify(hits[0]!.window ?? [])
    expect(around).toContain(ids['mainTurn']!)
    for (const n of ['subTrail', 'unknownInMain']) expect(around).not.toContain(ids[n]!)
    await s.close()
  })

  it('reads a checkout\'s trail from the registry, the own agent\'s rows only', async () => {
    const { s, ids } = await world()
    const trail = (w: string): string[] => s.writerTrail(w, 100).nodes.map((n) => String(n.nodeId)).sort()
    expect(trail('worktree:feature-login')).toEqual(pick(ids, ['wtTurn']))
    expect(trail('main')).toEqual(pick(ids, ['mainTurn', 'mainChapter', 'neverHeld']))
    // A role's trail is still its stamp.
    expect(trail('tester')).toEqual(pick(ids, ['subTrail', 'subReport', 'wtReport']))
    await s.close()
  })

  it('reaches one hop from the lane\'s own pointers and briefs only, the pointers placed by session (U1-F2, F7)', async () => {
    const { s, ids } = await world()
    // Rows no lane's default search holds of its own: an orphan worker's
    // trail, so only a one-hop reach can bring them in.
    const out = async (name: string, metadata: Record<string, unknown> = {}): Promise<void> => {
      ids[name] = (await s.insert(`kappa ${name}`, { metadata: { session_id: 'w-orphan', _writer: 'doctor-writer', _writer_agent_id: 'worker', ...metadata } })).nodeId
    }
    for (const n of ['mainRefTarget', 'wtRefTarget', 'briefMainTarget']) await out(n)
    await out('briefMain', { brief_for: 'main', refs: [ids['briefMainTarget']] })
    await out('briefWt', { brief_for: 'feature-login' })
    // Main's live plan names its target; the worktree's chapter from an
    // earlier release carries no stamp at all and sits in the worktree's
    // session: it is the worktree's by the registry, never main's by its
    // missing stamp.
    ids['mainPlan'] = (await s.insert('kappa main plan', { metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self', refs: [ids['mainRefTarget']] } })).nodeId
    ids['wtPlan'] = (await s.insert('kappa worktree plan', { metadata: { session_id: 'wt', next_session: true, refs: [ids['wtRefTarget']] } })).nodeId
    const mainReach = s.laneReferencedIds('main')
    const wtReach = s.laneReferencedIds('worktree:feature-login')
    for (const n of ['mainRefTarget', 'briefMain', 'briefMainTarget']) {
      expect(mainReach, n).toContain(ids[n])
      expect(wtReach, n).not.toContain(ids[n])
    }
    for (const n of ['wtRefTarget', 'briefWt']) {
      expect(wtReach, n).toContain(ids[n])
      expect(mainReach, n).not.toContain(ids[n])
    }
    const kappa = async (lane: string): Promise<string[]> => (await s.query('kappa', { topK: 100, lane })).map((h) => h.nodeId).sort()
    expect(await kappa('main')).toEqual(pick(ids, ['mainRefTarget', 'briefMain', 'briefMainTarget', 'mainPlan']))
    expect(await kappa('worktree:feature-login')).toEqual(pick(ids, ['wtRefTarget', 'briefWt', 'wtPlan']))
    await s.close()
  })

  it('keeps a seat for the lane\'s own live chapter that the search matched, never first by rule (D374)', async () => {
    const { s, ids } = await world()
    const t0 = Date.now() / 1000
    ids['oldPlan'] = (await s.insert('omega plan: rewrite the install section', { metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self' }, createdAt: t0 - 3600 })).nodeId
    // Newer rows of the lane's own session that match more of the words.
    for (let i = 0; i < 6; i++) {
      ids[`turn${i}`] = (await s.insert(`omega next step ${i}: the doctor table rows`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: t0 - 60 + i })).nodeId
    }
    const q = 'omega next step the doctor table'
    const whole = await s.query(q, { topK: 3, recencyWeight: 0.25 })
    expect(whole.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    const own = await s.query(q, { topK: 3, recencyWeight: 0.25, lane: 'main' })
    expect(own).toHaveLength(3)
    expect(own.map((h) => h.nodeId)).toEqual([...whole.slice(0, 2).map((h) => h.nodeId), ids['oldPlan']])
    // A temporal listing is not a relevance page: no seat. Asked with the
    // placement left on, so the listing itself is what keeps it out.
    // A namespace exclusion widens the candidate pool past the page, so the
    // chapter is among the candidates the listing reads.
    const listed = await s.query(q, { topK: 3, lane: 'main', sortBy: 'reverse_chronological', excludeNamespaces: ['elsewhere'] })
    expect(listed).toHaveLength(3)
    expect(listed.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    await s.close()
  })

  it('seats the own chapter on a page of two or more places only, last, within the filters, changing no score or count (D374, U3-F1, F2)', async () => {
    const { s, ids } = await world()
    const t0 = Date.now() / 1000
    ids['oldPlan'] = (await s.insert('omega plan: rewrite the install section', { metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self' }, createdAt: t0 - 3600 })).nodeId
    for (let i = 0; i < 6; i++) {
      ids[`turn${i}`] = (await s.insert(`omega next step ${i}: the doctor table rows`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: t0 - 60 + i })).nodeId
    }
    const q = 'omega next step the doctor table'
    const fused = { recencyWeight: 0.25 }
    const wide = await s.query(q, { topK: 100, ...fused, lane: 'main' })
    const scoreOf = new Map(wide.map((h) => [h.nodeId, h.similarity]))
    expect(wide.map((h) => h.nodeId)).toContain(ids['oldPlan'])
    // A page of one place: the best hit keeps it, never the chapter.
    const one = await s.query(q, { topK: 1, ...fused, lane: 'main' })
    expect(one.map((h) => h.nodeId)).toEqual([wide[0]!.nodeId])
    expect(one[0]!.nodeId).not.toBe(ids['oldPlan'])
    // A page of two: the chapter takes the second place, never the first.
    const two = await s.query(q, { topK: 2, ...fused, lane: 'main' })
    expect(two.map((h) => h.nodeId)).toEqual([wide[0]!.nodeId, ids['oldPlan']])
    // No score changes: every hit, the seated chapter too, keeps the score
    // it has on a page wide enough to hold it without a seat.
    for (const h of two) expect(h.similarity, h.nodeId).toBe(scoreOf.get(h.nodeId))
    // No count changes, under the adaptive count as well.
    let returnedK = -1
    const adaptive = await s.query(q, { topK: 3, ...fused, lane: 'main', adaptive: true, onAdaptive: (a) => { returnedK = a.returnedK } })
    expect(adaptive).toHaveLength(returnedK)
    expect(adaptive.map((h) => h.nodeId)).toContain(ids['oldPlan'])
    expect(adaptive[0]!.nodeId).not.toBe(ids['oldPlan'])
    // Never past the filters: a metadata filter or a time range that
    // leaves the chapter out leaves it out of the page too.
    const filtered = await s.query(q, { topK: 3, ...fused, lane: 'main', metadataFilter: { role: 'user' } })
    expect(filtered).toHaveLength(3)
    expect(filtered.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    const recent = await s.query(q, { topK: 3, ...fused, lane: 'main', timeRange: { after: t0 - 120 } })
    expect(recent).toHaveLength(3)
    expect(recent.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    await s.close()
  })

  it('seats the own chapter the search matched from beyond the candidate pool, within the filters, changing no score or count (D374, the field failure of 2026-11-22)', async () => {
    const { s, ids } = await world()
    const t0 = Date.now() / 1000
    ids['oldPlan'] = (await s.insert('omega plan: rewrite the install section', { metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self' }, createdAt: t0 - 7200 })).nodeId
    // The worktree's own chapter, matched by the same words: never the
    // main lane's seat.
    ids['wtPlan'] = (await s.insert('omega plan: scaffold the subproject', { metadata: { session_id: 'wt', next_session: true, _writer: 'worktree:feature-login', _writer_src: 'self' }, createdAt: t0 - 3600 })).nodeId
    // More rows of the lane's own session that match more of the words than
    // the candidate pool holds (max(4 × top_k, 50) = 50 at top_k 3).
    const OVERFLOW = 60
    for (let i = 0; i < OVERFLOW; i++) {
      ids[`turn${i}`] = (await s.insert(`omega next step ${i}: the doctor table rows`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: t0 - 600 + i })).nodeId
    }
    const q = 'omega next step the doctor table'
    const fused = { recencyWeight: 0.25 }
    // The chapter ranks below every turn, out of a pool of 50.
    const wide = await s.query(q, { topK: 100, ...fused, lane: 'main' })
    const scoreOf = new Map(wide.map((h) => [h.nodeId, h.similarity]))
    // Past the pool: the chapter ranks beyond the 50 candidates.
    expect(wide.map((h) => h.nodeId).indexOf(ids['oldPlan']!)).toBeGreaterThanOrEqual(50)
    // The page of three: the first two of the same page with no seat (the
    // fusion of the same pool), then the chapter.
    const unseated = await s.query(q, { topK: 3, ...fused, lane: 'main', chapterPlacement: false })
    expect(unseated.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    const own = await s.query(q, { topK: 3, ...fused, lane: 'main' })
    expect(own.map((h) => h.nodeId)).toEqual([...unseated.slice(0, 2).map((h) => h.nodeId), ids['oldPlan']])
    for (const h of own) expect(h.similarity, h.nodeId).toBe(scoreOf.get(h.nodeId))
    // Without fusion too, and under the adaptive count, its count kept.
    const plain = await s.query(q, { topK: 3, lane: 'main' })
    expect(plain.map((h) => h.nodeId)).toHaveLength(3)
    expect(plain[2]!.nodeId).toBe(ids['oldPlan'])
    let returnedK = -1
    const adaptive = await s.query(q, { topK: 3, ...fused, lane: 'main', adaptive: true, onAdaptive: (a) => { returnedK = a.returnedK } })
    expect(adaptive).toHaveLength(returnedK)
    expect(adaptive.at(-1)!.nodeId).toBe(ids['oldPlan'])
    // The worktree's search seats its own chapter, never main's.
    const wt = await s.query(q, { topK: 3, ...fused, lane: 'worktree:feature-login' })
    expect(wt.map((h) => h.nodeId)).toContain(ids['wtPlan'])
    expect(wt.map((h) => h.nodeId)).not.toContain(ids['oldPlan'])
    // Never past the filters, never on a temporal listing, never on a page
    // of one place, and never a chapter the search does not match: where
    // every match the filters admit holds no chapter, each page is the page
    // the same search gives with no seat.
    const pageOf = async (text: string, extra: Record<string, unknown>): Promise<void> => {
      const page = (await s.query(text, { topK: 3, lane: 'main', ...extra })).map((h) => h.nodeId)
      const all = (await s.query(text, { topK: 100, lane: 'main', ...extra })).map((h) => h.nodeId)
      expect(all.length, JSON.stringify(extra)).toBeGreaterThan(3)
      expect(all.filter((id) => id === ids['oldPlan'] || id === ids['wtPlan']), JSON.stringify(extra)).toEqual([])
      const unseatedPage = (await s.query(text, { topK: 3, lane: 'main', ...extra, chapterPlacement: false })).map((h) => h.nodeId)
      expect(page, JSON.stringify(extra)).toEqual(unseatedPage)
    }
    await pageOf(q, { ...fused, metadataFilter: { role: 'user' } })
    await pageOf(q, { ...fused, timeRange: { after: t0 - 1200 } })
    await pageOf('doctor table rows', fused)
    const listed = (await s.query(q, { topK: 3, lane: 'main', sortBy: 'reverse_chronological' })).map((h) => h.nodeId)
    const listedAll = (await s.query(q, { topK: 100, lane: 'main', sortBy: 'reverse_chronological' })).map((h) => h.nodeId)
    expect(listedAll.indexOf(ids['oldPlan']!)).toBeGreaterThan(2)
    expect(listed).toEqual(listedAll.slice(0, 3))
    const one = await s.query(q, { topK: 1, ...fused, lane: 'main' })
    expect(one.map((h) => h.nodeId)).toEqual([unseated[0]!.nodeId])
    await s.close()
  })

  it('seats a chapter from beyond the pool without growing the page, where the filters leave fewer than the page holds (D374, the review of 2026-11-22)', async () => {
    const { s, ids } = await world()
    const t0 = Date.now() / 1000
    ids['oldPlan'] = (await s.insert('omega plan: rewrite the install section', { metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self' }, createdAt: t0 - 7200 })).nodeId
    // A full pool (200 under a namespace exclusion) of better matches the
    // exclusion takes away, and two the filters keep.
    for (let i = 0; i < 205; i++) {
      await s.insert(`omega next step ${i}: the doctor table rows`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'm', _namespace: 'elsewhere' }, sourceLabel: 'auto-capture', createdAt: t0 - 600 + i })
    }
    for (let i = 0; i < 2; i++) {
      ids[`kept${i}`] = (await s.insert(`omega next step kept ${i}`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: t0 - 3600 + i })).nodeId
    }
    const q = 'omega next step the doctor table'
    for (const topK of [3, 5]) {
      const unseated = (await s.query(q, { topK, lane: 'main', excludeNamespaces: ['elsewhere'], chapterPlacement: false })).map((h) => h.nodeId)
      const page = (await s.query(q, { topK, lane: 'main', excludeNamespaces: ['elsewhere'] })).map((h) => h.nodeId)
      expect(unseated.length, `top_k ${topK}`).toBeLessThan(topK)
      expect(page.length, `top_k ${topK}`).toBe(unseated.length)
    }
    await s.close()
  })

  it('searches the whole store for a session no hook placed, the reply saying so (D374, U3-F4)', async () => {
    const { s, ids } = await world()
    // A hookless client with a session id: the registry never held it.
    const { c, close } = await client(s, 'ghost')
    const q = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'zeta worktree turn', top_k: 20 } }))
    expect(q['scope']).toEqual({
      searched: 'the whole store',
      unplaced: 'this session could not be placed: no session-start hook registered it in a checkout, so the search covers the whole store',
    })
    const hit = (q['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)
    // A worktree's row and a helper's trail, outside main's lane: the
    // unplaced caller is never folded into main.
    expect(hit).toContain(ids['wtTurn'])
    expect(hit).toContain(ids['subTrail'])
    await close()
    await s.close()
  })

  it('keeps a writer-unknown chapter out of main\'s default search and its windows, found by asking for the whole store (D374, D376, U3-F6)', async () => {
    const s = await open()
    withRaw((db) => registerSelf(db, 'm', MAIN, 100))
    // A hookless client the server cannot place writes its chapter
    // through the tools: the store stamps it `unregistered`.
    const u = await client(s, 'hookless')
    const written = await insert(u.c, 'plan: psi migrate the doctor table', { next_session: true })
    await u.close()
    const id = written['node_id'] as string
    expect(meta(id)).toMatchObject({ _writer_src: 'unregistered' })
    // Main's own turn in its session, the same words, for the window.
    s.store.insertStaging({ sessionId: 'm', role: 'user', content: 'psi the doctor table next', timestamp: Date.now() / 1000 })
    const { IngestionLoop } = await import('../src/server/ingestion.js')
    await new IngestionLoop(s).ingestBatch()
    const { c, close } = await client(s, 'm')
    const own = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'psi doctor table', top_k: 10, conversation_window: 3 } }))
    expect(own['scope']).toMatchObject({ lane: 'main' })
    const ownIds = (own['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)
    expect(ownIds.length).toBeGreaterThan(0)
    expect(ownIds).not.toContain(id)
    expect(JSON.stringify(own['results'])).not.toContain(id)
    const all = parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: { query: 'psi doctor table', top_k: 10, scope: 'all' } }))
    expect((all['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)).toContain(id)
    await close()
    await s.close()
  })

  it('places a session from its self registration', async () => {
    const { s } = await world()
    expect(s.placedLaneOf('m')).toBe('main')
    expect(s.placedLaneOf('wt')).toBe('worktree:feature-login')
    expect(s.placedLaneOf('w1')).toBeNull()
    expect(s.placedLaneOf('u')).toBeNull()
    expect(s.placedLaneOf(null)).toBeNull()
    await s.close()
  })
})
