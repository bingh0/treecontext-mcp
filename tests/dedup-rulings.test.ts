/**
 * The owner's dedup rulings of 2026-11-20:
 *  - 14: a captured tool call that carries the client's own call id is
 *    never folded into an earlier identical call: two calls, two rows; only
 *    the same call delivered twice (the same id) is one row. A captured row
 *    with no id folds as before (D2's window).
 *  - 16: a note is never folded into a row whose writer is only a guess
 *    (provisional, concurrent, ambiguous): two identical notes written
 *    while the store cannot tell the writer are two rows, each reported as
 *    not deduplicated, each healed by its own echo. When the echo names
 *    the writer exactly, each row takes its own lane's class: the
 *    session's own agent's the text's slot (or `curated_dup` beside a
 *    holder), a subagent's its own lane's (`curated_subagent`), never
 *    merged.
 *  - D802 (the owner's, amending D796's first edge): a note folds only
 *    into a row of the same writer's lane whose writer is known, never
 *    across lanes: a subagent's note is never left out of its own lane.
 *  - migration 45 moves a store's notes whose writer is still a guess out
 *    of the slot, and keeps the slot of those whose echo already came.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore } from '../src/flat-store.js'
import { createServer } from '../src/server/server.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { parseToolResult } from './helpers/mcp-result.js'
import { climbTo44, write44 } from './helpers/store-at-44.js'
import { existsSync } from 'node:fs'
import { copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { recordForkLink } from '../src/persistence/fork-links.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { MERGE_SRC_ALIAS } from '../src/persistence/merge-source.js'
import { SUBAGENT_HOLDER_SQL, MAIN_TWIN_SQL, LANE_TWINS_SQL } from '../src/persistence/curated-index.js'
import { foldMemoryOf, FOLDS_KEPT } from '../src/persistence/fold-memory.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const tmpPath = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-dedup-rulings-')); dirs.push(d); return join(d, 'treecontext.db') }
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
const read = <T>(path: string, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const T = 1_790_000_000

describe('ruling 14: a captured call with its own id is never folded into another call', () => {
  const call = (id: string | null, at: number): { createdAt: number; metadata: Record<string, unknown> } => ({
    createdAt: at,
    metadata: { source: 'auto-capture', role: 'tool', tool_name: 'Bash', session_id: 's1', ...(id !== null ? { tool_use_id: id } : {}) },
  })

  it('two identical calls with their own ids inside the window are two rows; the same call delivered again is its one row', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const a = await s.insert('Bash: git status\nOutput: clean', call('toolu_1', T))
      const b = await s.insert('Bash: git status\nOutput: clean', call('toolu_2', T + 2))
      expect(b.deduplicated).toBe(false)
      expect(b.nodeId).not.toBe(a.nodeId)
      // A re-delivery of the second call (the same id) is that call's row.
      const again = await s.insert('Bash: git status\nOutput: clean', call('toolu_2', T + 3))
      expect([again.deduplicated, again.nodeId]).toEqual([true, b.nodeId])
      // A call with an id never folds into a row with none, either.
      const bare = await s.insert('Bash: ls\nOutput: a', call(null, T + 4))
      const withId = await s.insert('Bash: ls\nOutput: a', call('toolu_3', T + 5))
      expect(withId.deduplicated).toBe(false)
      expect(withId.nodeId).not.toBe(bare.nodeId)
    } finally { await s.close() }
    expect(read<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes WHERE dedup_class = 'auto'")[0]!.n).toBe(4)
  })

  it('a call delivered again after an identical call of another id, or a row with no id, between is still its own one row', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const x = await s.insert('Bash: npm test\nOutput: ok', call('toolu_x', T))
      const y = await s.insert('Bash: npm test\nOutput: ok', call('toolu_y', T + 1))
      expect(y.nodeId).not.toBe(x.nodeId)
      const again = await s.insert('Bash: npm test\nOutput: ok', call('toolu_x', T + 2))
      expect([again.deduplicated, again.nodeId]).toEqual([true, x.nodeId])
      const z = await s.insert('Bash: npm ci\nOutput: ok', call('toolu_z', T + 3))
      const bare = await s.insert('Bash: npm ci\nOutput: ok', call(null, T + 4))
      expect(bare.nodeId).toBe(z.nodeId)
      const zAgain = await s.insert('Bash: npm ci\nOutput: ok', call('toolu_z', T + 5))
      expect([zAgain.deduplicated, zAgain.nodeId]).toEqual([true, z.nodeId])
    } finally { await s.close() }
    expect(read<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes WHERE dedup_class = 'auto'")[0]!.n).toBe(3)
  })

  it('an import and a merge find a re-delivered call by its id past an identical call of another id', async () => {
    const path = tmpPath()
    const s = await open(path)
    const text = 'Bash: make lint\nOutput: ok'
    try {
      const file = JSON.stringify({ version: 1, nodes: [['toolu_p', T], ['toolu_q', T + 1], ['toolu_p', T + 2]].map(([id, at]) => ({ content: text, createdAt: at, metadata: call(id as string, at as number).metadata })) })
      const r = await s.importJson(file)
      expect([r.importedCount, r.alreadyPresent]).toEqual([2, 1])
    } finally { await s.close() }
    // The namespace "side" holds the call toolu_p again; the merge into
    // "project", which holds toolu_p then toolu_q, finds it present.
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    try { await side.insert(text, call('toolu_p', T + 3)) } finally { await side.close() }
    const project = await open(path)
    try {
      const m = project.mergeFromNamespace('side', { label: 'm' })
      expect([m.importedCount, m.skippedDuplicate]).toEqual([0, 1])
    } finally { await project.close() }
  })

  it('the same id is the same call only in its session, inside the window, with its text: another session, 301 s later, or other text is a row of its own', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const text = 'Bash: date\nOutput: today'
      const a = await s.insert(text, call('toolu_same', T))
      const otherSession = await s.insert(text, { createdAt: T + 1, metadata: { ...call('toolu_same', T + 1).metadata, session_id: 's2' } })
      expect([otherSession.deduplicated, otherSession.nodeId === a.nodeId]).toEqual([false, false])
      const late = await s.insert(text, call('toolu_same', T + 301))
      expect([late.deduplicated, late.nodeId === a.nodeId]).toEqual([false, false])
      const otherText = await s.insert('Bash: date\nOutput: tomorrow', call('toolu_same', T + 302))
      expect([otherText.deduplicated, otherText.nodeId === a.nodeId || otherText.nodeId === late.nodeId]).toEqual([false, false])
    } finally { await s.close() }
    expect(read<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes WHERE dedup_class = 'auto'")[0]!.n).toBe(4)
  })

  it('a re-delivered call found by its id leaves the lane\'s window where it was: a row with no id past that window is a row of its own', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const text = 'Bash: uptime\nOutput: up'
      await s.insert(text, call('toolu_x1', T))
      const y = await s.insert(text, call('toolu_y1', T + 1))
      const again = await s.insert(text, call('toolu_x1', T + 250))
      expect(again.deduplicated).toBe(true)
      // The lane's anchor is Y's, last seen at T + 1: T + 302 is past it.
      const bare = await s.insert(text, call(null, T + 302))
      expect([bare.deduplicated, bare.nodeId === y.nodeId]).toEqual([false, false])
    } finally { await s.close() }
  })

  it('a captured row with no id still folds into its lane\'s identical row inside the window (D2)', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const a = await s.insert('Bash: pwd\nOutput: /repo', call(null, T))
      const b = await s.insert('Bash: pwd\nOutput: /repo', call(null, T + 1))
      expect([b.deduplicated, b.nodeId]).toEqual([true, a.nodeId])
    } finally { await s.close() }
  })

  it('an import and a merge keep two id-carrying identical calls as two rows', async () => {
    const path = tmpPath()
    const s = await open(path)
    const file = JSON.stringify({ version: 1, nodes: [1, 2].map((i) => ({ content: 'Bash: make\nOutput: ok', createdAt: T + i, metadata: call(`toolu_m${i}`, T + i).metadata })) })
    try {
      const r = await s.importJson(file)
      expect([r.importedCount, r.alreadyPresent]).toEqual([2, 0])
    } finally { await s.close() }
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'trunk' })
    try {
      const m = store.mergeFromNamespace('project', { label: 'm' })
      expect([m.importedCount, m.skippedDuplicate]).toEqual([2, 0])
    } finally { await store.close() }
  })
})

describe('ruling 16: a note is never folded into a row whose writer is only a guess', () => {
  async function session(path: string): Promise<{ s: FlatStore; c: Client; close: () => Promise<void> }> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try {
      registerSelf(db, 's1', MAIN, 100)
      registerSubagent(db, 's1', 'a1', 'builder', MAIN, 200)
    } finally { db.close() }
    const server = createServer(s, { ccSessionId: 's1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'dedup', version: '0' })
    await server.connect(st)
    await c.connect(ct)
    return { s, c, close: async () => { await c.close(); await server.close(); await s.close() } }
  }
  const put = async (c: Client, content: string): Promise<Record<string, unknown>> =>
    parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content } }))
  const classes = (path: string, content: string): Array<{ node_id: string; cls: string; src: string }> =>
    read(path, "SELECT node_id, dedup_class AS cls, json_extract(metadata_json, '$._writer_src') AS src FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, insert_generation", content)

  it('two identical notes under a guessed writer are two rows, neither reported deduplicated; each echo heals its own row into its own lane; a later note of the subagent folds into its own known one', async () => {
    const path = tmpPath()
    const { s, c, close } = await session(path)
    try {
      const first = await put(c, 'no issues found')
      const second = await put(c, 'no issues found')
      expect(first['writer_src']).toBe('provisional')
      expect([second['writer_src'], second['deduplicated'] ?? false]).toEqual(['provisional', false])
      expect(second['node_id']).not.toBe(first['node_id'])
      expect(classes(path, 'no issues found').map((r) => r.cls)).toEqual(['curated_guessed', 'curated_guessed'])

      // The first call's echo names the subagent, the second's the main agent.
      const now = Date.now() / 1000
      s.store.healWriterFromEcho({ nodeId: String(first['node_id']), echoSessionId: 's1', echoTs: now, deduplicated: false, agentId: 'a1', agentType: 'builder' })
      s.store.healWriterFromEcho({ nodeId: String(second['node_id']), echoSessionId: 's1', echoTs: now, deduplicated: false, agentId: null, agentType: null })
      // D802: the subagent's row is its own lane's, the main agent's takes
      // the tree's slot, free of any subagent's row.
      expect(classes(path, 'no issues found').map((r) => [r.node_id, r.cls, r.src])).toEqual([
        [first['node_id'], 'curated_subagent', 'echo'],
        [second['node_id'], 'curated', 'echo'],
      ])
      // A replayed echo changes nothing.
      s.store.healWriterFromEcho({ nodeId: String(second['node_id']), echoSessionId: 's1', echoTs: now, deduplicated: false, agentId: null, agentType: null })
      expect(classes(path, 'no issues found').map((r) => r.cls)).toEqual(['curated_subagent', 'curated'])

      // The provisional stamp names a1, whose own row's writer is known
      // now: an identical note folds into it.
      const third = await put(c, 'no issues found')
      expect([third['deduplicated'], third['node_id']]).toEqual([true, first['node_id']])
      expect(classes(path, 'no issues found')).toHaveLength(2)
    } finally { await close() }
  })

  it('a note whose writer the store knows still folds an identical later note into it', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const a = await s.insert('the plan', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'registry' } })
      const b = await s.insert('the plan', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'registry' } })
      expect([b.deduplicated, b.nodeId]).toEqual([true, a.nodeId])
      // D802: a concurrent stamp names no lane (the writer may be any agent
      // of the session), so its identical note is never folded: its own row.
      const g = await s.insert('the plan', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'concurrent' } })
      expect(g.deduplicated).toBe(false)
      expect(g.nodeId).not.toBe(a.nodeId)
      // Two guessed notes of new text: two rows.
      const x = await s.insert('fresh text', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'concurrent' } })
      const y = await s.insert('fresh text', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'ambiguous' } })
      expect(y.deduplicated).toBe(false)
      expect(y.nodeId).not.toBe(x.nodeId)
    } finally { await s.close() }
  })

  it('a file with no ids imported twice lands once, its guessed writer\'s note included (the import matches content across both note classes)', async () => {
    const path = tmpPath()
    const s = await open(path)
    const file = JSON.stringify({ version: 1, nodes: [{ content: 'imported guess', createdAt: T, metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'provisional' } }] })
    try {
      const first = await s.importJson(file)
      const second = await s.importJson(file)
      expect([first.importedCount, second.importedCount, second.alreadyPresent]).toEqual([1, 0, 1])
    } finally { await s.close() }
    expect(read(path, "SELECT dedup_class AS cls FROM nodes WHERE CAST(content AS TEXT) = 'imported guess'")).toEqual([{ cls: 'curated_guessed' }])
  })

  it('a merge copies a guessed writer\'s note whether or not a known writer\'s row holds its text (D802: a guess names no lane to fold into)', async () => {
    const path = tmpPath()
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    try {
      await side.insert('held by a known writer', { metadata: { _cc_session_id: 's2', _writer: 'main', _writer_src: 'concurrent' } })
      await side.insert('held by no one', { metadata: { _cc_session_id: 's2', _writer: 'main', _writer_src: 'concurrent' } })
    } finally { await side.close() }
    const project = await open(path)
    try {
      await project.insert('held by a known writer', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'registry' } })
      const m = project.mergeFromNamespace('side', { label: 'm' })
      expect([m.importedCount, m.skippedDuplicate]).toEqual([2, 0])
    } finally { await project.close() }
  })

  it('migration 45 moves a store\'s guessed-writer notes out of the slot and keeps the healed ones in it', async () => {
    const path = tmpPath()
    climbTo44(path)
    const id = (): string => randomUUID().replace(/-/g, '')
    const guessed = id()
    const healed = id()
    write44(path, [
      { nodeId: guessed, content: 'looks good', createdAt: T, meta: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'concurrent' } },
      { nodeId: healed, content: 'ship it', createdAt: T, meta: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'echo' } },
    ])
    const s = await open(path)
    try {
      expect(read(path, 'SELECT node_id, dedup_class AS cls FROM nodes ORDER BY insert_generation')).toEqual([
        { node_id: guessed, cls: 'curated_guessed' },
        { node_id: healed, cls: 'curated' },
      ])
      const a = await s.insert('looks good', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'registry' } })
      expect(a.deduplicated).toBe(false)
      const b = await s.insert('ship it', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'registry' } })
      expect([b.deduplicated, b.nodeId]).toEqual([true, healed])
    } finally { await s.close() }
  })
})

describe('D802: a note folds only into a row of its own lane whose writer is known, never across lanes', () => {
  // The stamps as the tools door writes them (session-registry.ts
  // resolveWriter, stampMetadata): a subagent's lane is its agent id.
  const stamp = (src: string, agent?: string, session = 's1'): Record<string, unknown> => ({
    _cc_session_id: session, _writer: agent !== undefined ? `workflow-subagent@${agent}` : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}),
  })
  const rows = (path: string, text: string): Array<{ node_id: string; cls: string; agent: string | null; next: number | null }> =>
    read(path, `SELECT node_id, dedup_class AS cls, json_extract(metadata_json, '$._writer_agent_id') AS agent,
      json_extract(metadata_json, '$.next_session') AS next FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, insert_generation`, text)
  async function store(path: string): Promise<FlatStore> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() }
    return s
  }
  const heal = (s: FlatStore, nodeId: string, agentId: string | null): void => {
    s.store.healWriterFromEcho({ nodeId, echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated: false, agentId, agentType: agentId === null ? null : 'workflow-subagent' })
  }

  it('(a) a guessed note whose text another lane holds under a known writer is its own row, and its echo settles it in its own lane', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a1 = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      for (const src of ['concurrent', 'ambiguous'] as const) {
        const g = await s.insert(`no issues found`, { metadata: stamp(src) })
        expect([g.deduplicated, g.nodeId === a1.nodeId]).toEqual([false, false])
        heal(s, g.nodeId, src === 'concurrent' ? 'a2' : 'a3')
      }
      expect(rows(path, 'no issues found').map((r) => [r.agent, r.cls])).toEqual([
        ['a1', 'curated_subagent'], ['a2', 'curated_subagent'], ['a3', 'curated_subagent'],
      ])
    } finally { await s.close() }
  })

  it('(a) a provisional note naming one subagent folds into no other lane\'s row, the main agent\'s or another subagent\'s', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      await s.insert('no issues found', { metadata: stamp('self') })
      const p = await s.insert('no issues found', { metadata: stamp('provisional', 'a2') })
      expect(p.deduplicated).toBe(false)
      expect(rows(path, 'no issues found').map((r) => r.agent)).toEqual(['a1', null, 'a2'])
    } finally { await s.close() }
  })

  it('(b) a note of a known lane folds into that lane\'s own row; a provisional stamp naming the lane folds the same way', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const first = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      const known = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      const guessed = await s.insert('no issues found', { metadata: stamp('provisional', 'a1') })
      expect([known.deduplicated, known.nodeId, guessed.deduplicated, guessed.nodeId]).toEqual([true, first.nodeId, true, first.nodeId])
      expect(rows(path, 'no issues found')).toHaveLength(1)
    } finally { await s.close() }
  })

  it('(b, f) a repeat written while the writer could only be guessed among several lands as its own row; its echo marks it a twin in its own lane, and a later note of the lane folds into the older', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const first = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      const repeat = await s.insert('no issues found', { metadata: stamp('ambiguous') })
      expect(repeat.deduplicated).toBe(false)
      heal(s, repeat.nodeId, 'a1')
      expect(rows(path, 'no issues found').map((r) => [r.node_id, r.agent, r.cls])).toEqual([
        [first.nodeId, 'a1', 'curated_subagent'], [repeat.nodeId, 'a1', 'curated_dup'],
      ])
      expect(read<{ t: string | null }>(path, "SELECT json_extract(metadata_json, '$._twin_of') AS t FROM nodes WHERE node_id = ?", repeat.nodeId)).toEqual([{ t: first.nodeId }])
      const later = await s.insert('no issues found', { metadata: stamp('provisional', 'a1') })
      expect([later.deduplicated, later.nodeId]).toEqual([true, first.nodeId])
    } finally { await s.close() }
  })

  it('(c) the main agent\'s note and a subagent\'s are two rows whichever came first (D537)', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const sub = await s.insert('looks good', { metadata: stamp('echo', 'a1') })
      const main = await s.insert('looks good', { metadata: stamp('self') })
      expect(main.deduplicated).toBe(false)
      const main2 = await s.insert('ship it', { metadata: stamp('self') })
      const sub2 = await s.insert('ship it', { metadata: stamp('provisional', 'a1') })
      expect(sub2.deduplicated).toBe(false)
      expect(rows(path, 'looks good').map((r) => [r.node_id, r.cls])).toEqual([[sub.nodeId, 'curated_subagent'], [main.nodeId, 'curated']])
      expect(rows(path, 'ship it').map((r) => [r.node_id, r.cls])).toEqual([[main2.nodeId, 'curated'], [sub2.nodeId, 'curated_guessed']])
      // The main agent's repeat still folds into its own (the slot's holder).
      const again = await s.insert('looks good', { metadata: stamp('self') })
      expect([again.deduplicated, again.nodeId]).toEqual([true, main.nodeId])
    } finally { await s.close() }
  })

  it('(d) a subagent\'s note is never folded into an earlier session\'s row; the main agent\'s still folds across its sessions (D164, D391)', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const old = await s.insert('no issues found', { metadata: stamp('self', undefined, 's0') })
      const sub = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      const main = await s.insert('no issues found', { metadata: stamp('self') })
      expect([sub.deduplicated, main.deduplicated, main.nodeId]).toEqual([false, true, old.nodeId])
    } finally { await s.close() }
  })

  it('(e) a fold into the lane\'s own row arms its resume-pointer tags as before; a note of another lane lands with its own, arming nothing of the first', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const first = await s.insert('next: wire the form', { metadata: stamp('echo', 'a1') })
      const again = await s.insert('next: wire the form', { metadata: { ...stamp('echo', 'a1'), next_session: true } })
      expect([again.deduplicated, again.nodeId]).toEqual([true, first.nodeId])
      const other = await s.insert('next: wire the form', { metadata: { ...stamp('echo', 'a2'), next_session: true } })
      expect(other.deduplicated).toBe(false)
      expect(rows(path, 'next: wire the form').map((r) => [r.agent, r.next])).toEqual([['a1', 1], ['a2', 1]])
    } finally { await s.close() }
  })

  it('(f) a guessed row healed into a lane that holds the text elsewhere in the tree only takes its own lane\'s class', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      await s.insert('no issues found', { metadata: stamp('self') })
      const g = await s.insert('no issues found', { metadata: stamp('concurrent') })
      heal(s, g.nodeId, 'a1')
      expect(rows(path, 'no issues found').map((r) => [r.agent, r.cls])).toEqual([[null, 'curated'], ['a1', 'curated_subagent']])
      // And a row of the slot whose echo names a subagent gives the slot up.
      const h = await s.insert('fresh words', { metadata: stamp('self') })
      heal(s, h.nodeId, 'a2')
      expect(rows(path, 'fresh words').map((r) => [r.agent, r.cls])).toEqual([['a2', 'curated_subagent']])
    } finally { await s.close() }
  })

  it('a subagent\'s row that held the slot before D802 keeps it: the main agent\'s note lands beside it and later ones fold there; the subagent\'s own later note folds into its own', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const legacy = await s.insert('no issues found', { metadata: stamp('echo', 'a1') })
      const db = new DatabaseSync(path)
      try { db.prepare("UPDATE nodes SET dedup_class = 'curated' WHERE node_id = ?").run(legacy.nodeId) } finally { db.close() }
      const main = await s.insert('no issues found', { metadata: stamp('self') })
      expect(main.deduplicated).toBe(false)
      const main2 = await s.insert('no issues found', { metadata: stamp('self') })
      expect([main2.deduplicated, main2.nodeId]).toEqual([true, main.nodeId])
      const sub = await s.insert('no issues found', { metadata: stamp('provisional', 'a1') })
      expect([sub.deduplicated, sub.nodeId]).toEqual([true, legacy.nodeId])
      expect(rows(path, 'no issues found').map((r) => [r.agent, r.cls])).toEqual([['a1', 'curated'], [null, 'curated_dup']])
    } finally { await s.close() }
  })

  it('64 subagents writing "no issues found" through the tools door, each one\'s echo heal (the drain\'s heal, called directly) made before the next note, leave 64 rows, one in each lane, and a search finds 64', async () => {
    const path = tmpPath()
    const s = await store(path)
    const db = new DatabaseSync(path)
    const agents = Array.from({ length: 64 }, (_, i) => `a${String(i + 1).padStart(2, '0')}`)
    try { for (const a of agents) registerSubagent(db, 's1', a, 'workflow-subagent', MAIN, 200) } finally { db.close() }
    const server = createServer(s, { ccSessionId: 's1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'd802', version: '0' })
    await server.connect(st)
    await c.connect(ct)
    try {
      for (const a of agents) {
        const r = parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content: 'no issues found' } }))
        // The tools door cannot tell 64 live subagents apart.
        expect([r['writer_src'], r['deduplicated'] ?? false]).toEqual(['ambiguous', false])
        heal(s, String(r['node_id']), a)
      }
      const held = rows(path, 'no issues found')
      expect(held.map((r) => r.agent)).toEqual(agents)
      expect(new Set(held.map((r) => r.cls))).toEqual(new Set(['curated_subagent']))
      const hits = await s.query('no issues found', { topK: 100 })
      expect(new Set(hits.map((h) => (h.metadata as Record<string, unknown>)['_writer_agent_id']))).toEqual(new Set(agents))
    } finally { await c.close(); await server.close(); await s.close() }
  })
})

describe('D802, its review: twins name their first, folds an echo proves wrong are landed again, and the lookups seek an index', () => {
  const stamp = (src: string, agent?: string, session = 's1'): Record<string, unknown> => ({
    _cc_session_id: session, _writer: agent !== undefined ? `workflow-subagent@${agent}` : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}),
  })
  const rows = (path: string, text: string): Array<{ node_id: string; cls: string; agent: string | null; src: string | null; twin: string | null; restored: string | null; next: number | null; created_at: number }> =>
    read(path, `SELECT node_id, dedup_class AS cls, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer_src') AS src,
      json_extract(metadata_json, '$._twin_of') AS twin, json_extract(metadata_json, '$._restored_after_fold.from') AS restored,
      json_extract(metadata_json, '$.next_session') AS next, created_at FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, insert_generation`, text)
  async function store(path: string): Promise<FlatStore> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() }
    return s
  }
  const heal = (s: FlatStore, nodeId: string, agentId: string | null, deduplicated = false): void => {
    s.store.healWriterFromEcho({ nodeId, echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated, agentId, agentType: agentId === null ? null : 'workflow-subagent' })
  }

  const memory = (s: FlatStore, id: string): { entries: unknown[]; given_up?: number } | null => foldMemoryOf(s.store.database as never, id) as never
  const restoredTo = (path: string, id: string): string[] => JSON.parse(read<{ t: string | null }>(path, "SELECT json_extract(metadata_json, '$._restored_to') AS t FROM nodes WHERE node_id = ?", id)[0]!.t ?? '[]') as string[]

  it('F1: four repeats of a subagent under a concurrent stamp are four rows of its lane, the three later marked twins naming the first, visible in a hit and an export; a provisional note of the lane folds into the first', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const ids: string[] = []
      const now = Date.now() / 1000
      for (let i = 0; i < 4; i++) {
        const r = await s.insert('no issues found', { metadata: stamp('concurrent'), createdAt: now + i })
        expect(r.deduplicated).toBe(false)
        heal(s, r.nodeId, 'a1')
        ids.push(r.nodeId)
      }
      expect(rows(path, 'no issues found').map((r) => [r.node_id, r.cls, r.twin])).toEqual([
        [ids[0], 'curated_subagent', null], [ids[1], 'curated_dup', ids[0]], [ids[2], 'curated_dup', ids[0]], [ids[3], 'curated_dup', ids[0]],
      ])
      // Search is unchanged: four hits, each twin naming its first.
      const hits = await s.query('no issues found', { topK: 10 })
      expect(hits).toHaveLength(4)
      expect(hits.filter((h) => (h.metadata as Record<string, unknown>)['_twin_of'] === ids[0])).toHaveLength(3)
      const exported = JSON.parse(s.exportJson()) as { nodes: Array<{ nodeId: string; metadata: Record<string, unknown> }> }
      expect(exported.nodes.find((n) => n.nodeId === ids[3])!.metadata['_twin_of']).toBe(ids[0])
      const later = await s.insert('no issues found', { metadata: stamp('provisional', 'a1') })
      expect([later.deduplicated, later.nodeId]).toEqual([true, ids[0]])
    } finally { await s.close() }
  })

  for (const order of ['older first', 'newer first'] as const) {
    it(`F4: two guessed rows of one lane healed ${order}: the newer is the twin of the older`, async () => {
      const path = tmpPath()
      const s = await store(path)
      try {
        const now = Date.now() / 1000
        const older = await s.insert('looks right', { metadata: stamp('ambiguous'), createdAt: now })
        const newer = await s.insert('looks right', { metadata: stamp('ambiguous'), createdAt: now + 1 })
        for (const id of order === 'older first' ? [older.nodeId, newer.nodeId] : [newer.nodeId, older.nodeId]) heal(s, id, 'a1')
        expect(rows(path, 'looks right').map((r) => [r.node_id, r.cls, r.twin])).toEqual([
          [older.nodeId, 'curated_subagent', null], [newer.nodeId, 'curated_dup', older.nodeId],
        ])
      } finally { await s.close() }
    })
  }

  it('F2 (P1): a note folded into a self-stamped row whose echo then names a subagent waits for its own echo, then is landed again in its own lane with its exact writer, the survivor pointing to it; what the fold armed comes off', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const r = await s.insert('the plan holds', { metadata: stamp('self') })
      const m = await s.insert('the plan holds', { metadata: { ...stamp('self'), next_session: true } })
      expect([m.deduplicated, m.nodeId]).toEqual([true, r.nodeId])
      heal(s, r.nodeId, 'a1')
      // Its own stamp may still be corrected: it waits, remembered.
      expect(rows(path, 'the plan holds')).toHaveLength(1)
      expect(memory(s, r.nodeId)?.entries).toHaveLength(1)
      heal(s, m.nodeId, null, true)
      const held = rows(path, 'the plan holds')
      expect(held).toHaveLength(2)
      const restored = held.find((x) => x.restored === r.nodeId)!
      expect([restored.agent, restored.src, restored.cls, restored.next]).toEqual([null, 'echo', 'curated', 1])
      const survivor = held.find((x) => x.node_id === r.nodeId)!
      expect([survivor.agent, survivor.cls, survivor.next]).toEqual(['a1', 'curated_subagent', null])
      expect(restoredTo(path, r.nodeId)).toEqual([restored.node_id])
      expect(memory(s, r.nodeId)).toBeNull()
    } finally { await s.close() }
  })

  it('F2 (P1, the folded call\'s echo first): the exact writer is kept on the fold, and the survivor\'s echo lands the note with it', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const r = await s.insert('the plan holds', { metadata: stamp('self') })
      const m = await s.insert('the plan holds', { metadata: stamp('self') })
      heal(s, m.nodeId, null, true)
      expect(rows(path, 'the plan holds')).toHaveLength(1)
      heal(s, r.nodeId, 'a1')
      const restored = rows(path, 'the plan holds').find((x) => x.restored === r.nodeId)!
      expect([restored.agent, restored.src, restored.cls]).toEqual([null, 'echo', 'curated'])
    } finally { await s.close() }
  })

  it('F2 control: a fold both echoes confirm as the survivor\'s lane lands nothing again and is forgotten', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const r = await s.insert('the plan holds', { metadata: stamp('self') })
      const m = await s.insert('the plan holds', { metadata: stamp('self') })
      heal(s, r.nodeId, null)
      heal(s, m.nodeId, null, true)
      expect(rows(path, 'the plan holds').map((x) => x.node_id)).toEqual([r.nodeId])
      expect(memory(s, r.nodeId)).toBeNull()
    } finally { await s.close() }
  })

  it('F2 (P6): a provisional note that folded into the named subagent\'s row and whose own echo names the main agent is landed again in the main agent\'s lane', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a1 = await s.insert('ship it', { metadata: stamp('echo', 'a1') })
      const p = await s.insert('ship it', { metadata: stamp('provisional', 'a1') })
      expect([p.deduplicated, p.nodeId]).toEqual([true, a1.nodeId])
      heal(s, p.nodeId, null, true)
      const held = rows(path, 'ship it')
      expect(held.map((x) => [x.agent, x.src, x.restored])).toEqual(expect.arrayContaining([['a1', 'echo', null], [null, 'echo', a1.nodeId]]))
      expect(held).toHaveLength(2)
      // An echo that names the subagent itself lands nothing.
      const q = await s.insert('ship it', { metadata: stamp('provisional', 'a1') })
      heal(s, q.nodeId, 'a1', true)
      expect(rows(path, 'ship it')).toHaveLength(2)
    } finally { await s.close() }
  })

  it('F3: each of the three lookups seeks idx_nodes_note_fp', () => {
    const path = tmpPath()
    const s = open(path)
    return s.then(async (st) => {
      await st.close()
      const db = new DatabaseSync(path, { readOnly: true })
      try {
        const plan = (sql: string, ...p: Array<string | number | null>): string => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...p) as Array<{ detail: string }>).map((r) => r.detail).join(' | ')
        expect(plan(SUBAGENT_HOLDER_SQL, 1, 'fp', 'a1', '["s1"]', '{}', null)).toContain('idx_nodes_note_fp')
        expect(plan(MAIN_TWIN_SQL, 1, 'fp')).toContain('idx_nodes_note_fp')
        expect(plan(LANE_TWINS_SQL, 1, 'fp', 'a1', '["s1"]', '{}')).toContain('idx_nodes_note_fp')
      } finally { db.close() }
    })
  })
})

describe('D802, its second review: the fold memory settles every reading, keeps lanes\' tags, stays out of the rows, and points forward', () => {
  const stamp = (src: string, agent?: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    _cc_session_id: 's1', _writer: agent !== undefined ? `workflow-subagent@${agent}` : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}), ...extra,
  })
  const lanes = (path: string, text: string): Array<[string | null, string | null, number | null]> =>
    (read(path, `SELECT json_extract(metadata_json, '$._writer_agent_id') AS a, json_extract(metadata_json, '$._writer_src') AS src, json_extract(metadata_json, '$.next_session') AS ns
      FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, rowid`, text) as Array<{ a: string | null; src: string | null; ns: number | null }>).map((r) => [r.a, r.src, r.ns])
  async function store(path: string): Promise<FlatStore> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() }
    return s
  }
  const heal = (s: FlatStore, nodeId: string, agentId: string | null, deduplicated: boolean, at: number, windowSecs?: number): void => {
    s.store.healWriterFromEcho({ nodeId, echoSessionId: 's1', echoTs: at, deduplicated, agentId, agentType: agentId === null ? null : 'workflow-subagent', ...(windowSecs !== undefined ? { windowSecs } : {}) })
  }
  const memory = (s: FlatStore, id: string): { entries: unknown[]; given_up?: number } | null => foldMemoryOf(s.store.database as never, id) as never
  const T0 = (): number => Date.now() / 1000

  it('N1 (A): a note stamped self that is really a2\'s, folded into a main row its echo confirmed, is landed again in a2\'s lane by its own echo', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0()
      const m = await s.insert('A text', { metadata: stamp('self'), createdAt: t })
      heal(s, m.nodeId, null, false, t + 1)
      const i = await s.insert('A text', { metadata: stamp('self'), createdAt: t + 2 })
      expect([i.deduplicated, i.nodeId]).toEqual([true, m.nodeId])
      heal(s, i.nodeId, 'a2', true, t + 3)
      expect(lanes(path, 'A text')).toEqual([[null, 'echo', null], ['a2', 'echo', null]])
    } finally { await s.close() }
  })

  for (const order of ['the survivor\'s echo first', 'the folded call\'s echo first'] as const) {
    it(`N1 (A2, A3): a self survivor really a1's and a self fold really a2's, ${order}: each note ends in its own lane, the main lane holding nothing`, async () => {
      const path = tmpPath()
      const s = await store(path)
      try {
        const t = T0()
        const r = await s.insert('A2 text', { metadata: stamp('self'), createdAt: t })
        const i = await s.insert('A2 text', { metadata: stamp('self'), createdAt: t + 1 })
        if (order === 'the survivor\'s echo first') {
          heal(s, r.nodeId, 'a1', false, t + 2)
          // The fold's own stamp may still be corrected: nothing is landed
          // as read in the main lane meanwhile; it waits for its echo.
          expect(lanes(path, 'A2 text')).toEqual([['a1', 'echo', null]])
          heal(s, i.nodeId, 'a2', true, t + 3)
        }
        else { heal(s, i.nodeId, 'a2', true, t + 1.5); heal(s, r.nodeId, 'a1', false, t + 2) }
        expect(lanes(path, 'A2 text')).toEqual([['a1', 'echo', null], ['a2', 'echo', null]])
        expect(memory(s, r.nodeId)).toBeNull()
      } finally { await s.close() }
    })
  }

  it('N2 (E): a tag the survivor\'s own lane also asked for stays on it when another lane\'s fold is landed again; the landed note keeps its own', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0()
      const a = await s.insert('E text', { metadata: stamp('echo', 'a1'), createdAt: t })
      const p1 = await s.insert('E text', { metadata: stamp('provisional', 'a1', { next_session: true }), createdAt: t + 1 }) // really main
      const p2 = await s.insert('E text', { metadata: stamp('provisional', 'a1', { next_session: true }), createdAt: t + 3 }) // really a1
      heal(s, p2.nodeId, 'a1', true, t + 3.2)
      heal(s, p1.nodeId, null, true, t + 1.2)
      expect(lanes(path, 'E text')).toEqual([['a1', 'echo', 1], [null, 'echo', 1]])
      expect(a.nodeId).toBe(p1.nodeId)
    } finally { await s.close() }
  })

  it('N2 (E, mirrored): the other lane\'s fold judged first, while the lane\'s own fold still waits for its echo: the tag stays, the landed note has its own', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0()
      await s.insert('E text', { metadata: stamp('echo', 'a1'), createdAt: t })
      const p1 = await s.insert('E text', { metadata: stamp('provisional', 'a1', { next_session: true }), createdAt: t + 1 }) // really main, arms the tag
      const p2 = await s.insert('E text', { metadata: stamp('provisional', 'a1', { next_session: true }), createdAt: t + 3 }) // really a1
      heal(s, p1.nodeId, null, true, t + 1.2)
      expect(lanes(path, 'E text')).toEqual([['a1', 'echo', 1], [null, 'echo', 1]])
      heal(s, p2.nodeId, 'a1', true, t + 3.2)
      expect(lanes(path, 'E text')).toEqual([['a1', 'echo', 1], [null, 'echo', 1]])
    } finally { await s.close() }
  })

  it('N2: a tag only the other lane\'s fold asked for comes off when that fold is landed again', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0()
      await s.insert('F text', { metadata: stamp('echo', 'a1'), createdAt: t })
      const p = await s.insert('F text', { metadata: stamp('provisional', 'a1', { next_session: true }), createdAt: t + 1 })
      heal(s, p.nodeId, null, true, t + 1.2)
      expect(lanes(path, 'F text')).toEqual([['a1', 'echo', null], [null, 'echo', 1]])
    } finally { await s.close() }
  })

  it('N3 (a): past the echo window the retention sweep judges a remembered fold as read and clears the memory; a fold of the survivor\'s lane as read is dropped', async () => {
    const path = tmpPath()
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
    { const db = new DatabaseSync(path); try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() } }
    try {
      const t = T0() - 300
      const r = await s.insert('old text', { metadata: stamp('self'), createdAt: t })
      await s.insert('old text', { metadata: stamp('self'), createdAt: t + 1 })
      expect(memory(s, r.nodeId)?.entries).toHaveLength(1)
      s.retentionSweep()
      expect(memory(s, r.nodeId)).toBeNull()
      expect(lanes(path, 'old text')).toEqual([[null, 'self', null]])
    } finally { await s.close() }
  })

  it('N3 (a): a fold waiting for its own echo after its survivor moved lanes is landed as read once the window has passed; N1\'s third part: a late echo heals that landed row', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0() - 300
      const r = await s.insert('late text', { metadata: stamp('self'), createdAt: t })
      await s.insert('late text', { metadata: stamp('self'), createdAt: t + 1 })
      heal(s, r.nodeId, 'a1', false, t + 2)
      expect(s.store.expireFoldMemories()).toBe(1)
      expect(lanes(path, 'late text')).toEqual([['a1', 'echo', null], [null, 'self', null]])
      expect(memory(s, r.nodeId)).toBeNull()
      // An echo the window let through (here a wider one) finds no fold
      // remembered, and heals the row landed as read through the
      // survivor's forward pointer.
      heal(s, r.nodeId, 'a2', true, t + 1.1, 10_000)
      expect(lanes(path, 'late text')).toEqual([['a1', 'echo', null], ['a2', 'echo', null]])
    } finally { await s.close() }
  })

  it('N3 (b): the memory is in the store\'s own config, never on the row: not in its metadata, a hit, an export, an import or a merge', async () => {
    const path = tmpPath()
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    { const db = new DatabaseSync(path); try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() } }
    let exported = ''
    let r = ''
    try {
      r = (await s.insert('kept text', { metadata: stamp('self') })).nodeId
      await s.insert('kept text', { metadata: stamp('self', undefined, { next_session: true }) })
      expect(memory(s, r)?.entries).toHaveLength(1)
      expect(read(path, "SELECT 1 FROM store_config WHERE key = ?", `fold_memory:${r}`)).toHaveLength(1)
      const raw = read<{ m: string }>(path, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', r)[0]!.m
      expect(raw).not.toContain('fold')
      const hits = await s.query('kept text', { topK: 5 })
      expect(JSON.stringify(hits)).not.toContain('fold')
      exported = s.exportJson()
      expect(exported).not.toContain('fold')
    } finally { await s.close() }
    const project = await open(path)
    try {
      const m = project.mergeFromNamespace('side', { label: 'm' })
      expect(m.importedCount).toBe(1)
      expect(read(path, "SELECT key FROM store_config WHERE key LIKE 'fold_memory:%'")).toEqual([{ key: `fold_memory:${r}` }])
    } finally { await project.close() }
    const other = tmpPath()
    const o = await open(other)
    try {
      await o.importJson(exported)
      expect(read(other, "SELECT 1 FROM store_config WHERE key LIKE 'fold_memory:%'")).toEqual([])
      expect(read<{ m: string }>(other, "SELECT metadata_json AS m FROM nodes WHERE CAST(content AS TEXT) = 'kept text'")[0]!.m).not.toContain('fold')
    } finally { await o.close() }
  })

  it(`N3 (c): past ${FOLDS_KEPT} remembered folds a fold is made all the same and counted as given up, never dropping one remembered`, async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = T0()
      const r = await s.insert('many text', { metadata: stamp('self'), createdAt: t })
      for (let k = 0; k < FOLDS_KEPT + 3; k++) {
        const f = await s.insert('many text', { metadata: stamp('self', undefined, { k }), createdAt: t + 0.01 * (k + 1) })
        expect(f.nodeId).toBe(r.nodeId)
      }
      const m = memory(s, r.nodeId)!
      expect([m.entries.length, m.given_up]).toEqual([FOLDS_KEPT, 3])
      expect((m.entries[0] as { meta: { k: number } }).meta.k).toBe(0)
    } finally { await s.close() }
  })
})

describe('D837: a folded call\'s echo is matched to its fold by the client\'s call id where both carry one', () => {
  const stamp = (src: string, agent?: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    _cc_session_id: 's1', _writer: agent !== undefined ? `workflow-subagent@${agent}` : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}), ...extra,
  })
  const rows = (path: string, text: string): Array<[string | null, string | null, string | null]> =>
    (read(path, `SELECT json_extract(metadata_json, '$._writer_agent_id') AS a, json_extract(metadata_json, '$._writer_src') AS src, json_extract(metadata_json, '$.tag') AS tag
      FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, rowid`, text) as Array<{ a: string | null; src: string | null; tag: string | null }>).map((r) => [r.a, r.src, r.tag])
  async function store(path: string): Promise<FlatStore> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() }
    return s
  }
  const echo = (s: FlatStore, nodeId: string, agentId: string | null, at: number, echoCallId: string | null): void => {
    s.store.healWriterFromEcho({ nodeId, echoSessionId: 's1', echoTs: at, deduplicated: true, agentId, agentType: agentId === null ? null : 'workflow-subagent', echoCallId })
  }
  const memory = (s: FlatStore, id: string): { entries: Array<{ call_id?: string; known?: unknown }>; given_up?: number } | null => foldMemoryOf(s.store.database as never, id) as never

  for (const ids of [true, false] as const) {
    it(`B: two folds close together whose echoes come in swapped order, ${ids ? 'matched by their call ids, keep their own moments and tags' : 'with no call ids, fall back to the nearest moment and may exchange them (D802\'s gate note)'}`, async () => {
      const path = tmpPath()
      const s = await store(path)
      try {
        const t = Date.now() / 1000
        const r = await s.insert('B text', { metadata: stamp('self'), createdAt: t })
        const f1 = await s.insert('B text', { metadata: stamp('self', undefined, { tag: 'first' }), createdAt: t + 1, ...(ids ? { callId: 'toolu_first' } : {}) }) // really a2
        const f2 = await s.insert('B text', { metadata: stamp('self', undefined, { tag: 'second' }), createdAt: t + 1.5, ...(ids ? { callId: 'toolu_second' } : {}) }) // really main
        echo(s, f1.nodeId, 'a2', t + 1.6, ids ? 'toolu_first' : null)
        echo(s, f2.nodeId, null, t + 1.7, ids ? 'toolu_second' : null)
        s.store.healWriterFromEcho({ nodeId: r.nodeId, echoSessionId: 's1', echoTs: t + 2, deduplicated: false, agentId: null, agentType: null })
        expect(rows(path, 'B text')).toEqual([[null, 'echo', null], ['a2', 'echo', ids ? 'first' : 'second']])
      } finally { await s.close() }
    })
  }

  for (const ids of [true, false] as const) {
    it(`X4: the echo of a fold past the cap is never taken for a remembered fold's (${ids ? 'by its call id, and lands it in its lane, tags lost' : 'by its moment, no call ids: it stays folded as read'})`, async () => {
      const path = tmpPath()
      const s = await store(path)
      try {
        const t = Date.now() / 1000
        const r = await s.insert('X4 text', { metadata: stamp('self'), createdAt: t })
        for (let k = 0; k <= FOLDS_KEPT; k++) {
          await s.insert('X4 text', { metadata: stamp('self', undefined, { tag: `k${String(k)}` }), createdAt: t + 0.1 * (k + 1), ...(ids ? { callId: `toolu_k${String(k)}` } : {}) })
        }
        expect(memory(s, r.nodeId)!.given_up).toBe(1)
        // The given-up fold's echo (really a2's): with ids, drained at the
        // moment of the last remembered fold, which only its id tells
        // apart; without, at its own moment.
        echo(s, r.nodeId, 'a2', t + 0.1 * (ids ? FOLDS_KEPT : FOLDS_KEPT + 1), ids ? `toolu_k${String(FOLDS_KEPT)}` : null)
        expect(memory(s, r.nodeId)!.entries.filter((e) => e.known !== undefined)).toEqual([])
        // The last remembered fold's own echo still finds it.
        echo(s, r.nodeId, 'a3', t + 0.1 * FOLDS_KEPT, ids ? `toolu_k${String(FOLDS_KEPT - 1)}` : null)
        s.store.healWriterFromEcho({ nodeId: r.nodeId, echoSessionId: 's1', echoTs: t + 4, deduplicated: false, agentId: null, agentType: null })
        // With ids, the given-up fold is landed in its writer's lane, its
        // tags lost and the mark saying so; without, it stays folded as read.
        expect(rows(path, 'X4 text')).toEqual(ids
          ? [[null, 'echo', null], ['a3', 'echo', `k${String(FOLDS_KEPT - 1)}`], ['a2', 'echo', null]]
          : [[null, 'echo', null], ['a3', 'echo', `k${String(FOLDS_KEPT - 1)}`]])
        if (ids) {
          expect(read<{ lost: number }>(path, "SELECT json_extract(metadata_json, '$._restored_after_fold.tags_lost') AS lost FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a2'")).toEqual([{ lost: 1 }])
        }
      } finally { await s.close() }
    })
  }

  it('M: an echo carrying a call id matches only by it: drained again, it is refused, and never takes an id-less fold of another writer', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const t = Date.now() / 1000
      const r = await s.insert('M text', { metadata: stamp('self', undefined, { tag: 'survivor' }), createdAt: t })
      await s.insert('M text', { metadata: stamp('self', undefined, { tag: 'idful' }), createdAt: t + 1, callId: 'toolu_x' }) // really a2
      await s.insert('M text', { metadata: stamp('self', undefined, { tag: 'idless' }), createdAt: t + 1.2 }) // really a3, no id
      s.store.healWriterFromEcho({ nodeId: r.nodeId, echoSessionId: 's1', echoTs: t + 0.5, deduplicated: false, agentId: null, agentType: null })
      echo(s, r.nodeId, 'a2', t + 1.3, 'toolu_x')
      echo(s, r.nodeId, 'a2', t + 1.3, 'toolu_x')
      echo(s, r.nodeId, 'a3', t + 1.4, null)
      expect(rows(path, 'M text')).toEqual([[null, 'echo', 'survivor'], ['a2', 'echo', 'idful'], ['a3', 'echo', 'idless']])
    } finally { await s.close() }
  })

  it('the insert tool reads the call id Claude Code sends in the request\'s _meta, and the fold remembered carries it; a request with none or a malformed one leaves it unset', async () => {
    const path = tmpPath()
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'workflow-subagent', MAIN, 200) } finally { db.close() }
    const server = createServer(s, { ccSessionId: 's1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'd837', version: '0' })
    await server.connect(st)
    await c.connect(ct)
    try {
      const put = async (meta?: Record<string, unknown>): Promise<Record<string, unknown>> =>
        parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content: 'call id text' }, ...(meta ? { _meta: meta } : {}) }))
      const first = await put({ 'claudecode/toolUseId': 'toolu_first0' })
      s.store.healWriterFromEcho({ nodeId: String(first['node_id']), echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated: false, agentId: 'a1', agentType: 'workflow-subagent' })
      const folds = [await put({ 'claudecode/toolUseId': 'toolu_abc123' }), await put(), await put({ 'claudecode/toolUseId': 'not an id!' })]
      for (const f of folds) expect([f['deduplicated'], f['node_id']]).toEqual([true, first['node_id']])
      expect(memory(s, String(first['node_id']))!.entries.map((e) => e.call_id ?? null)).toEqual(['toolu_abc123', null, null])
    } finally { await c.close(); await server.close(); await s.close() }
  })
})

describe('migration 47: the note classes\' index (D802, F3 of its review)', () => {
  it('a store at 46 climbs to 47 behind its backup, the index made and no row changed; rolled back to 46 without it, the next open makes it again', async () => {
    const path = tmpPath()
    climbTo44(path, 46)
    const before = read<{ n: number }>(path, 'SELECT COUNT(*) AS n FROM nodes')
    expect(read(path, "SELECT 1 FROM sqlite_master WHERE name = 'idx_nodes_note_fp'")).toEqual([])
    let s = await open(path)
    await s.close()
    expect(read<{ user_version: number }>(path, 'PRAGMA user_version')[0]).toEqual({ user_version: 54 })
    expect(existsSync(`${path}.pre-migration-v46.bak`)).toBe(true)
    expect(read(path, "SELECT 1 FROM sqlite_master WHERE name = 'idx_nodes_note_fp'")).toHaveLength(1)
    expect(read<{ n: number }>(path, 'SELECT COUNT(*) AS n FROM nodes')).toEqual(before)
    const raw = new DatabaseSync(path)
    try { raw.exec('DROP INDEX idx_nodes_note_fp; PRAGMA user_version = 46') } finally { raw.close() }
    s = await open(path)
    await s.close()
    expect(read(path, "SELECT 1 FROM sqlite_master WHERE name = 'idx_nodes_note_fp'")).toHaveLength(1)
  })
})


describe('D802, the fix round: a corrected fold keeps what was asked, and a lane\'s lookups stay in its own sessions', () => {
  // The pre-echo stamps are explicit, so the provisional reading is the one
  // under test; the echo is the production writer heal the drain calls.
  const stamp = (src: string, agent?: string, session = 's1'): Record<string, unknown> => ({
    _cc_session_id: session, _writer: agent !== undefined ? 'reviewer' : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}),
  })
  async function store(path: string, sessions: string[] = ['s1']): Promise<FlatStore> {
    const s = await open(path)
    const db = new DatabaseSync(path)
    try { for (const id of sessions) registerSelf(db, id, MAIN, 100) } finally { db.close() }
    return s
  }
  const echo = (s: FlatStore, nodeId: string, agentId: string | null, callId: string): void => {
    s.store.healWriterFromEcho({ nodeId, agentId, agentType: agentId !== null ? 'reviewer' : null, echoSessionId: 's1', echoTs: Date.now() / 1000, echoCallId: callId, deduplicated: true })
  }

  it('#16: the note landed again in its lane carries the bytes its writer submitted and the row options it asked for', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await s.insert('if ready:\n    run()\nlog()', { metadata: stamp('echo', 'a1') })
      const b = await s.insert('if ready:\n    run()\n    log()', { metadata: stamp('provisional', 'a1'), decayExempt: true, callId: 'b' })
      expect([b.deduplicated, b.nodeId]).toEqual([true, a.nodeId])
      echo(s, a.nodeId, null, 'b')
    } finally { await s.close() }
    expect(read(path, "SELECT CAST(content AS TEXT) AS text, decay_exempt FROM nodes WHERE json_extract(metadata_json, '$._restored_after_fold.from') IS NOT NULL"))
      .toEqual([{ text: 'if ready:\n    run()\n    log()', decay_exempt: 1 }])
    expect(read(path, "SELECT CAST(content AS TEXT) AS text, decay_exempt FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1'"))
      .toEqual([{ text: 'if ready:\n    run()\nlog()', decay_exempt: 0 }])
  })

  it('#40: two folds whose pointer asks both move to main leave the tags on main\'s row alone, the helper\'s row as it was before them', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await s.insert('resume triage', { metadata: stamp('echo', 'a1') })
      for (const id of ['b', 'c']) {
        const r = await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: id })
        expect(r.nodeId).toBe(a.nodeId)
      }
      for (const id of ['b', 'c']) echo(s, a.nodeId, null, id)
    } finally { await s.close() }
    expect(read(path, "SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.next_session') AS live, json_extract(metadata_json, '$.status') AS status FROM nodes ORDER BY rowid"))
      .toEqual([{ writer: 'reviewer', live: null, status: null }, { writer: 'main', live: 1, status: 'active' }])
  })

  it('#40: a tag the helper\'s row had before the folds stays on it, and one its own lane asked for while they waited stays too', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await s.insert('resume review', { metadata: { ...stamp('echo', 'a1'), status: 'active' } })
      await s.insert('resume review', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: 'b' })
      // a1 itself asks for the pointer while b's fold waits: a fold no echo can correct.
      await s.insert('resume review', { metadata: { ...stamp('echo', 'a1'), next_session: true } })
      echo(s, a.nodeId, null, 'b')
    } finally { await s.close() }
    expect(read(path, "SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$.next_session') AS live, json_extract(metadata_json, '$.status') AS status FROM nodes ORDER BY rowid"))
      .toEqual([{ writer: 'reviewer', live: 1, status: 'active' }, { writer: 'main', live: 1, status: 'active' }])
  })

  it('#18: a corrected fold whose true lane already holds the text arms the asked tags on that lane\'s row, and takes them off the helper\'s', async () => {
    const path = tmpPath()
    const s = await store(path)
    let main = ''
    let a = ''
    try {
      main = (await s.insert('resume triage', { metadata: stamp('echo') })).nodeId
      a = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
      const b = await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: 'b' })
      expect(b.nodeId).toBe(a)
      echo(s, a, null, 'b')
    } finally { await s.close() }
    expect(read(path, "SELECT json_extract(metadata_json, '$._restored_to[0]') AS target FROM nodes WHERE node_id = ?", a)).toEqual([{ target: main }])
    expect(read(path, "SELECT node_id AS id, json_extract(metadata_json, '$.next_session') AS live, json_extract(metadata_json, '$.status') AS status FROM nodes ORDER BY rowid"))
      .toEqual([{ id: main, live: 1, status: 'active' }, { id: a, live: null, status: null }])
  })

  it('#19: a helper of another, unrelated session with the same local agent id keeps its own note; its own repeat still folds', async () => {
    const path = tmpPath()
    const s = await store(path, ['s1', 's2'])
    try {
      const db = new DatabaseSync(path)
      try { for (const id of ['s1', 's2']) registerSubagent(db, id, 'a1', 'reviewer', MAIN, 101) } finally { db.close() }
      const first = await s.insert('review complete', { metadata: stamp('echo', 'a1') })
      const second = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's2') })
      expect(second.deduplicated).toBe(false)
      expect(second.nodeId).not.toBe(first.nodeId)
      const again = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's2') })
      expect([again.deduplicated, again.nodeId]).toEqual([true, second.nodeId])
    } finally { await s.close() }
    expect(read(path, 'SELECT session_key AS k, dedup_class AS cls FROM nodes ORDER BY rowid'))
      .toEqual([{ k: 's1', cls: 'curated_subagent' }, { k: 's2', cls: 'curated_subagent' }])
  })

  it('#19: a helper that wrote before the session\'s /clear still folds its repeat after it into its own row', async () => {
    const path = tmpPath()
    const s = await store(path, ['s1', 's1b'])
    try {
      const db = new DatabaseSync(path)
      try { db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run('session_chain:s1b', JSON.stringify('s1')) } finally { db.close() }
      const first = await s.insert('review complete', { metadata: stamp('echo', 'a1') })
      const after = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's1b') })
      expect([after.deduplicated, after.nodeId]).toEqual([true, first.nodeId])
    } finally { await s.close() }
  })

  it('#9: on a real beta.4 store, a subagent\'s capture anchored by its session alone never takes the main agent\'s identical prompt', async () => {
    const path = tmpPath()
    copyFileSync(resolve('tests/fixtures/installs/0.1.0-beta.4/unnamed-runs/runs-mixed/treecontext.db'), path)
    const db = openNodeSqlite(new DatabaseSync(path))
    const prior = db.prepare(`SELECT n.node_id, n.content, n.session_key, a.last_seen FROM dedup_anchors a JOIN nodes n USING(node_id)
      WHERE json_extract(n.metadata_json, '$._writer_agent_id') IS NOT NULL AND a.session_key = n.session_key ORDER BY n.rowid LIMIT 1`).get() as
      { node_id: string; content: Uint8Array; session_key: string; last_seen: number }
    expect(prior).toBeDefined()
    const text = decodeContent(prior.content)
    const s = await FlatStore.open({ database: db, retentionInterval: 1_000_000 })
    try {
      const prompt = { session_id: prior.session_key, role: 'user', source: 'auto-capture' }
      const main = await s.insert(text, { createdAt: prior.last_seen + 1, metadata: prompt })
      expect(main.deduplicated).toBe(false)
      expect(main.nodeId).not.toBe(prior.node_id)
      // The main agent's own repeat inside the window folds into its row.
      const again = await s.insert(text, { createdAt: prior.last_seen + 2, metadata: prompt })
      expect([again.deduplicated, again.nodeId]).toEqual([true, main.nodeId])
    } finally { await s.close() }
    expect(read<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.role') = 'user'", prior.session_key)).toEqual([{ n: 1 }])
  })
})

describe('D802, the fix round\'s review: corrections arm only their own lane, lanes follow /clear and forks both ways, the memory is bounded and dies with its row', () => {
  const WT: GitSelf = { worktree: 'wt1', branch: 'feat', cwd: '/repo-wt1', toplevel: '/repo-wt1', commonDir: '/repo/.git' }
  const stamp = (src: string, agent?: string, session = 's1'): Record<string, unknown> => ({
    _cc_session_id: session, _writer: agent !== undefined ? 'reviewer' : 'main', _writer_src: src,
    ...(agent !== undefined ? { _writer_agent_id: agent } : {}),
  })
  const raw = (path: string, f: (db: DatabaseSync) => void): void => { const db = new DatabaseSync(path); try { f(db) } finally { db.close() } }
  async function store(path: string, setup: (db: DatabaseSync) => void = (db) => registerSelf(db, 's1', MAIN, 100)): Promise<FlatStore> {
    const s = await open(path)
    raw(path, setup)
    return s
  }
  const echo = (s: FlatStore, nodeId: string, agentId: string | null, callId: string, session = 's1', deduplicated = true): void => {
    s.store.healWriterFromEcho({ nodeId, agentId, agentType: agentId !== null ? 'reviewer' : null, echoSessionId: session, echoTs: Date.now() / 1000, echoCallId: callId, deduplicated })
  }
  const tags = (path: string): Array<{ id: string; agent: string | null; live: number | null; status: string | null }> =>
    read(path, "SELECT node_id AS id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$.next_session') AS live, json_extract(metadata_json, '$.status') AS status FROM nodes ORDER BY rowid")
  const twins = (path: string): Array<{ id: string; cls: string; twin: string | null }> =>
    read(path, "SELECT node_id AS id, dedup_class AS cls, json_extract(metadata_json, '$._twin_of') AS twin FROM nodes ORDER BY created_at, rowid")
  /** A branch fork s2 of s1 that moved helper a1's row to it (D904). */
  const forkMovingA1 = (db: DatabaseSync): void => {
    registerSelf(db, 's2', MAIN, 200)
    db.prepare("UPDATE session_registry SET session_id = 's2' WHERE session_id = 's1' AND agent_id = 'a1'").run()
    recordForkLink(db as never, 's2', { origin: 's1', kind: 'branch', sign: 'test', at: 200, start: 'seen', startedAt: 200, moved: { at: 200, tasks: [], lanes: [{ agent: 'a1', from: 's1' }] } })
  }

  it('claim 1: a corrected fold of a worktree\'s main agent never arms the main checkout\'s row of the text', async () => {
    const path = tmpPath()
    const s = await store(path, (db) => { registerSelf(db, 's1', MAIN, 100); registerSelf(db, 's2', WT, 100); registerSubagent(db, 's2', 'a1', 'reviewer', WT, 101) })
    let main = ''
    try {
      main = (await s.insert('resume triage', { metadata: stamp('echo') })).nodeId
      const a = await s.insert('resume triage', { metadata: stamp('echo', 'a1', 's2') })
      const b = await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1', 's2'), next_session: true, status: 'active' }, callId: 'b' })
      expect(b.nodeId).toBe(a.nodeId)
      echo(s, a.nodeId, null, 'b', 's2')
    } finally { await s.close() }
    expect(tags(path).find((r) => r.id === main)).toMatchObject({ live: null, status: null })
  })

  it('claim 1: tags armed on a destination row that has folds of its own waiting survive that row\'s own settlement', async () => {
    const path = tmpPath()
    const s = await store(path)
    let m1 = ''
    try {
      m1 = (await s.insert('resume triage', { metadata: stamp('echo') })).nodeId
      const a1 = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
      // Helper b1's note, stamped self, folds into the main row and waits.
      expect((await s.insert('resume triage', { metadata: stamp('self'), callId: 'bb' })).nodeId).toBe(m1)
      expect((await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true }, callId: 'm' })).nodeId).toBe(a1)
      echo(s, a1, null, 'm')
      echo(s, m1, 'b1', 'bb')
    } finally { await s.close() }
    const rows = tags(path)
    expect(rows.find((r) => r.id === m1)).toMatchObject({ live: 1 })
    expect(rows.filter((r) => r.live === 1).map((r) => r.id)).toEqual([m1])
  })

  it('claim 2: a corrected fold of the main agent beside a subagent\'s pre-D802 slot row arms the main twin there, never a second twin', async () => {
    const path = tmpPath()
    const s = await store(path)
    let a = ''
    let twin = ''
    try {
      a = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
      raw(path, (db) => db.prepare("UPDATE nodes SET dedup_class = 'curated' WHERE node_id = ?").run(a))
      const m = await s.insert('resume triage', { metadata: stamp('echo') })
      expect(m.deduplicated).toBe(false)
      twin = m.nodeId
      expect((await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true }, callId: 'b' })).nodeId).toBe(a)
      echo(s, a, null, 'b')
    } finally { await s.close() }
    expect(tags(path).map((r) => [r.id, r.live])).toEqual([[a, null], [twin, 1]])
    expect(read(path, "SELECT json_extract(metadata_json, '$._restored_to') AS t FROM nodes WHERE node_id = ?", a)).toEqual([{ t: JSON.stringify([twin]) }])
  })

  it('item 9: a helper a fork moved from s1 to s2 folds its repeat in s2 into its s1 row', async () => {
    const path = tmpPath()
    const s = await store(path, (db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'reviewer', MAIN, 101) })
    try {
      const first = await s.insert('review complete', { metadata: stamp('echo', 'a1') })
      raw(path, forkMovingA1)
      const after = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's2') })
      expect([after.deduplicated, after.nodeId]).toEqual([true, first.nodeId])
    } finally { await s.close() }
  })

  it('claim 3: a moved helper\'s late note under the original\'s id folds into its row in the fork', async () => {
    const path = tmpPath()
    const s = await store(path, (db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'reviewer', MAIN, 101) })
    try {
      raw(path, forkMovingA1)
      const inFork = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's2') })
      const late = await s.insert('review complete', { metadata: stamp('echo', 'a1', 's1') })
      expect([late.deduplicated, late.nodeId]).toEqual([true, inFork.nodeId])
    } finally { await s.close() }
  })

  for (const across of ['a /clear', 'a fork'] as const) {
    it(`claim 3: two guessed rows of one helper across ${across}, the later healed first, are the first and its twin`, async () => {
      const path = tmpPath()
      const s = await store(path, (db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'reviewer', MAIN, 101) })
      try {
        const now = Date.now() / 1000
        const older = await s.insert('looks right', { metadata: stamp('concurrent', undefined, 's1'), createdAt: now })
        raw(path, across === 'a fork' ? forkMovingA1 : (db) => { registerSelf(db, 's2', MAIN, 200); db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run('session_chain:s2', JSON.stringify('s1')) })
        const newer = await s.insert('looks right', { metadata: stamp('concurrent', undefined, 's2'), createdAt: now + 1 })
        echo(s, newer.nodeId, 'a1', 'n', 's2', false)
        echo(s, older.nodeId, 'a1', 'o', 's1', false)
        expect(twins(path).map((r) => [r.id, r.cls, r.twin])).toEqual([[older.nodeId, 'curated_subagent', null], [newer.nodeId, 'curated_dup', older.nodeId]])
      } finally { await s.close() }
    })
  }

  it('item 10: a guessed row of an unrelated session\'s helper of the same local id settles as its own lane\'s first, leaving the other session\'s row unmarked', async () => {
    const path = tmpPath()
    const s = await store(path, (db) => { registerSelf(db, 's1', MAIN, 100); registerSelf(db, 's2', MAIN, 100) })
    try {
      const now = Date.now() / 1000
      const one = await s.insert('looks right', { metadata: stamp('echo', 'a1', 's1'), createdAt: now })
      const two = await s.insert('looks right', { metadata: stamp('concurrent', undefined, 's2'), createdAt: now + 1 })
      echo(s, two.nodeId, 'a1', 't', 's2', false)
      expect(twins(path).map((r) => [r.id, r.cls, r.twin])).toEqual([[one.nodeId, 'curated_subagent', null], [two.nodeId, 'curated_subagent', null]])
    } finally { await s.close() }
  })

  it('item 11: a helper\'s provisional fold its echo gives to another helper that holds the text arms that helper\'s row, not the first\'s, nor main\'s', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const m = (await s.insert('resume triage', { metadata: stamp('echo') })).nodeId
      const a1 = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
      const a2 = (await s.insert('resume triage', { metadata: stamp('echo', 'a2') })).nodeId
      expect((await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: 'b' })).nodeId).toBe(a1)
      echo(s, a1, 'a2', 'b')
      expect(tags(path).map((r) => [r.id, r.live, r.status])).toEqual([[m, null, null], [a1, null, null], [a2, 1, 'active']])
      expect(read(path, "SELECT json_extract(metadata_json, '$._restored_to') AS t FROM nodes WHERE node_id = ?", a1)).toEqual([{ t: JSON.stringify([a2]) }])
    } finally { await s.close() }
  })

  it('item 12: a tag the survivor had before a provisional fold stays after the fold is corrected', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = (await s.insert('resume triage', { metadata: { ...stamp('echo', 'a1'), next_session: true, status: 'active' } })).nodeId
      await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: 'b' })
      echo(s, a, null, 'b')
      expect(tags(path).map((r) => [r.agent, r.live, r.status])).toEqual([['a1', 1, 'active'], [null, 1, 'active']])
    } finally { await s.close() }
  })

  const foldsPastTheCap = async (s: FlatStore, extra: Record<string, unknown>): Promise<string> => {
    const a = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
    for (let i = 0; i < FOLDS_KEPT; i++) await s.insert('resume triage', { metadata: stamp('provisional', 'a1'), callId: `f${i}` })
    await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), ...extra }, callId: 'g' })
    expect(foldMemoryOf(s.store.database as never, a)).toMatchObject({ given_up: 1 })
    return a
  }

  it('claim 4: a fold given up past the cap whose echo comes after every remembered one\'s, naming main, leaves the survivor untagged', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await foldsPastTheCap(s, { next_session: true })
      for (let i = 0; i < FOLDS_KEPT; i++) echo(s, a, null, `f${i}`)
      echo(s, a, null, 'g')
      expect(tags(path).find((r) => r.id === a)).toMatchObject({ live: null })
    } finally { await s.close() }
  })

  it('item 13: a fold given up past the cap whose echo names the survivor\'s own lane keeps its asked tag when the others move to main', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await foldsPastTheCap(s, { next_session: true })
      echo(s, a, 'a1', 'g')
      for (let i = 0; i < FOLDS_KEPT; i++) echo(s, a, null, `f${i}`)
      expect(tags(path).find((r) => r.id === a)).toMatchObject({ live: 1 })
    } finally { await s.close() }
  })

  it('claim 5: a survivor retired while a fold waits keeps none of the fold\'s tags in its retirement once the fold moves to main', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = (await s.insert('resume triage', { metadata: stamp('echo', 'a1') })).nodeId
      await s.insert('resume triage', { metadata: { ...stamp('provisional', 'a1'), next_session: true, status: 'active' }, callId: 'b' })
      await s.insert('triage resumed elsewhere', { metadata: stamp('echo', 'a1'), supersedes: [a] })
      expect(read(path, "SELECT json_extract(metadata_json, '$.status') AS st FROM nodes WHERE node_id = ?", a)).toEqual([{ st: 'superseded' }])
      echo(s, a, null, 'b')
      expect(read(path, "SELECT json_extract(metadata_json, '$.status') AS st, json_extract(metadata_json, '$._superseded_prior') AS prior FROM nodes WHERE node_id = ?", a))
        .toEqual([{ st: null, prior: '{}' }])
    } finally { await s.close() }
  })

  it('item 7: a provisional note differing from its lane\'s row in bytes past CHECKPOINT_CAP_CHARS is not folded: it lands as its own row', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const long = 'word '.repeat(4000)
      const a = await s.insert(`${long}end`, { metadata: stamp('echo', 'a1') })
      const b = await s.insert(`${long}  end`, { metadata: stamp('provisional', 'a1'), callId: 'b' })
      expect(b.deduplicated).toBe(false)
      expect(foldMemoryOf(s.store.database as never, a.nodeId)).toBeNull()
      // The same bytes still fold: nothing is kept for them.
      const c = await s.insert(`${long}end`, { metadata: stamp('provisional', 'a1'), callId: 'c' })
      expect([c.deduplicated, c.nodeId]).toEqual([true, a.nodeId])
    } finally { await s.close() }
  })

  it('item 7, its control: a long note of the main agent and of a known helper, repeated with only whitespace changed, still folds', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const long = 'word '.repeat(4000)
      for (const agent of [undefined, 'a1']) {
        const first = await s.insert(`${long}end ${agent ?? 'main'}`, { metadata: stamp('echo', agent) })
        const again = await s.insert(`${long}  end ${agent ?? 'main'}`, { metadata: stamp('echo', agent) })
        expect([again.deduplicated, again.nodeId]).toEqual([true, first.nodeId])
      }
    } finally { await s.close() }
    expect(read(path, 'SELECT COUNT(*) AS n FROM nodes')).toEqual([{ n: 2 }])
  })

  const kept = (path: string): Array<{ size: number; content: number; notKept: number | null }> =>
    read(path, "SELECT length(value) AS size, json_extract(value, '$.entries[0].content') IS NOT NULL AS content, json_extract(value, '$.entries[0].bytes_not_kept') AS notKept FROM store_config WHERE key LIKE 'fold_memory:%'")

  it('D930, self: a fold whose bytes differ past CHECKPOINT_CAP_CHARS keeps none of them; corrected, the note lands with the survivor\'s bytes, its mark saying so', async () => {
    const path = tmpPath()
    const s = await store(path)
    const long = 'word '.repeat(4000)
    try {
      const m = await s.insert(`${long}end`, { metadata: stamp('echo') })
      const b = await s.insert(`${long}  end`, { metadata: stamp('self'), callId: 'b' })
      expect([b.deduplicated, b.nodeId]).toEqual([true, m.nodeId])
      const held = kept(path)
      expect(held.map((r) => [r.content, r.notKept])).toEqual([[0, 1]])
      expect(held[0]!.size).toBeLessThan(2000)
      echo(s, m.nodeId, 'b1', 'b')
    } finally { await s.close() }
    const landed = read<{ content: Uint8Array | string; mark: number | null }>(path, "SELECT content, json_extract(metadata_json, '$._restored_after_fold.bytes_not_kept') AS mark FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'b1'")
    expect(landed.map((r) => [decodeContent(r.content as never) === `${long}end`, r.mark])).toEqual([[true, 1]])
  })

  it('D930, self: a fold whose bytes differ within the bound keeps them whole', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const m = await s.insert('if ready:\n    run()\nlog()', { metadata: stamp('echo') })
      await s.insert('if ready:\n    run()\n    log()', { metadata: stamp('self'), callId: 'b' })
      expect(foldMemoryOf(s.store.database as never, m.nodeId)?.entries.map((e) => (e as { content?: string }).content)).toEqual(['if ready:\n    run()\n    log()'])
    } finally { await s.close() }
  })

  it('D930, unregistered: an echo can still correct such a fold, so it is kept as a self one is: past the bound, no bytes', async () => {
    const path = tmpPath()
    const s = await store(path)
    const long = 'word '.repeat(4000)
    const loose = { _cc_session_id: 's9', _writer_src: 'unregistered' }
    try {
      const u = await s.insert(`${long}end`, { metadata: loose })
      const again = await s.insert(`${long}  end`, { metadata: loose, callId: 'u' })
      expect([again.deduplicated, again.nodeId]).toEqual([true, u.nodeId])
    } finally { await s.close() }
    const held = kept(path)
    expect(held.map((r) => [r.content, r.notKept])).toEqual([[0, 1]])
    expect(held[0]!.size).toBeLessThan(2000)
  })

  it('item 8: deleting the row a fold was told it went into deletes its fold memory, kept bytes and all, with it', async () => {
    const path = tmpPath()
    const s = await store(path)
    try {
      const a = await s.insert('if ready:\n    run()\nlog()', { metadata: stamp('echo', 'a1') })
      await s.insert('if ready:\n    run()\n    log()', { metadata: stamp('provisional', 'a1'), callId: 'b' })
      expect(foldMemoryOf(s.store.database as never, a.nodeId)?.entries).toHaveLength(1)
      s.delete(a.nodeId)
    } finally { await s.close() }
    expect(read(path, "SELECT key FROM store_config WHERE key LIKE 'fold_memory:%'")).toEqual([])
  })
})

describe('D1101 (amends D249, ratified D1136): two turns that end with the same words are two rows of the journal', () => {
  const row = (role: string, at: number, extra: Record<string, unknown> = {}): { createdAt: number; metadata: Record<string, unknown> } => ({
    createdAt: at,
    metadata: { source: 'auto-capture', role, session_id: 's1', ...(role === 'assistant' && extra['tool_name'] === undefined ? { event: 'response' } : {}), ...extra },
  })
  const autoRows = (path: string): string[] =>
    read<{ content: string | Buffer }>(path, "SELECT content FROM nodes WHERE dedup_class = 'auto' ORDER BY created_at").map((r) => decodeContent(r.content as never))

  it('a main agent\'s reply is not folded into its identical reply when a prompt of its session lies between; with none between it folds (a second copy of one Stop)', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const a = await s.insert('Done.', row('assistant', T))
      const copy = await s.insert('Done.', row('assistant', T + 1))
      expect([copy.deduplicated, copy.nodeId], 'a second copy of one Stop, no turn between').toEqual([true, a.nodeId])
      await s.insert('now delete the old file', row('user', T + 2))
      const b = await s.insert('Done.', row('assistant', T + 3))
      expect([b.deduplicated, b.nodeId === a.nodeId], 'the next turn\'s reply').toEqual([false, false])
      // The new row is the lane's anchor now: a copy of the second Stop folds into it.
      const copy2 = await s.insert('Done.', row('assistant', T + 4))
      expect([copy2.deduplicated, copy2.nodeId]).toEqual([true, b.nodeId])
    } finally { await s.close() }
    expect(autoRows(path)).toEqual(['Done.', 'now delete the old file', 'Done.'])
  })

  it('a prompt folded into an earlier identical one still lies between: "go on" twice, "Done." twice, are two replies', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const p1 = await s.insert('go on', row('user', T))
      await s.insert('Done.', row('assistant', T + 1))
      const p2 = await s.insert('go on', row('user', T + 2))
      expect([p2.deduplicated, p2.nodeId], 'the prompt folds as before').toEqual([true, p1.nodeId])
      const b = await s.insert('Done.', row('assistant', T + 3))
      expect(b.deduplicated).toBe(false)
    } finally { await s.close() }
    expect(autoRows(path)).toEqual(['go on', 'Done.', 'Done.'])
  })

  it('every other fold is kept: a subagent\'s replies, tool rows, a turn of another session or of a subagent between', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const sub = { _writer_agent_id: 'a1' }
      const subA = await s.insert('No issues found.', row('assistant', T, sub))
      const tool = await s.insert('Bash: ls\nOutput: a', row('assistant', T, { tool_name: 'Bash' }))
      const main = await s.insert('Waiting.', row('assistant', T))
      const ask = await s.insert('again', row('user', T))
      await s.insert('a prompt of the session', row('user', T + 1))
      const ask2 = await s.insert('again', row('user', T + 2))
      expect([ask2.deduplicated, ask2.nodeId], 'a prompt still folds into its identical prompt across another').toEqual([true, ask.nodeId])
      await s.insert('a prompt of another session', row('user', T + 1, { session_id: 's2' }))
      // A message of the subagent's own lane between: still its fold (D509).
      await s.insert('a message in the subagent\'s lane', row('user', T + 1, sub))
      const subB = await s.insert('No issues found.', row('assistant', T + 2, sub))
      expect([subB.deduplicated, subB.nodeId], 'a subagent\'s reply is not the main agent\'s turn').toEqual([true, subA.nodeId])
      const tool2 = await s.insert('Bash: ls\nOutput: a', row('assistant', T + 2, { tool_name: 'Bash' }))
      expect([tool2.deduplicated, tool2.nodeId], 'a tool row with no id').toEqual([true, tool.nodeId])
      // Past the session's prompt: the main agent's next reply is a row of its own...
      const main2 = await s.insert('Waiting.', row('assistant', T + 3))
      expect([main2.deduplicated, main2.nodeId === main.nodeId]).toEqual([false, false])
      // ...and only a turn of its own lane counts: another session's prompt
      // or a subagent's own prompt between two of its replies does not.
      await s.insert('the subagent\'s brief', row('user', T + 4, sub))
      await s.insert('a prompt of another session again', row('user', T + 4, { session_id: 's2' }))
      const main3 = await s.insert('Waiting.', row('assistant', T + 5))
      expect([main3.deduplicated, main3.nodeId]).toEqual([true, main2.nodeId])
    } finally { await s.close() }
  })

  it('only a developer turn counts: a repeated tool row (its anchor slid between) or a note of role user between two main replies leaves the second folded', async () => {
    const path = tmpPath()
    const s = await open(path)
    try {
      const a = await s.insert('Done.', row('assistant', T))
      // A tool row with no id, repeated: it folds and slides its anchor to T + 2.
      const t1 = await s.insert('Bash: ls\nOutput: a', row('assistant', T + 1, { tool_name: 'Bash' }))
      const t2 = await s.insert('Bash: ls\nOutput: a', row('assistant', T + 2, { tool_name: 'Bash' }))
      expect([t2.deduplicated, t2.nodeId]).toEqual([true, t1.nodeId])
      const b = await s.insert('Done.', row('assistant', T + 3))
      expect([b.deduplicated, b.nodeId], 'a slid anchor of a row that is no turn').toEqual([true, a.nodeId])
      // A note (no auto-capture source) whose metadata reads role user, in the session.
      const note = await s.insert('a note that reads like a prompt', { createdAt: T + 4, metadata: { role: 'user', session_id: 's1' } })
      expect(note.deduplicated).toBe(false)
      const c = await s.insert('Done.', row('assistant', T + 5))
      expect([c.deduplicated, c.nodeId], 'a note is no turn').toEqual([true, a.nodeId])
    } finally { await s.close() }
    expect(autoRows(path)).toEqual(['Done.', 'Bash: ls\nOutput: a'])
  })

  it('a merge keeps the two replies its source kept apart, the folded prompt between them not copied: a namespace and a store', async () => {
    const journal = async (s: FlatStore): Promise<void> => {
      await s.insert('go on', row('user', T))
      await s.insert('Done.', row('assistant', T + 1))
      await s.insert('go on', row('user', T + 2))
      await s.insert('Done.', row('assistant', T + 3))
      // A second copy of the last Stop, no turn between: folds in the source.
      await s.insert('Done.', row('assistant', T + 4))
    }
    const path = tmpPath()
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    try { await journal(side) } finally { await side.close() }
    const project = await open(path)
    try {
      const m = project.mergeFromNamespace('side', { label: 'm' })
      expect([m.importedCount, m.skippedDuplicate], 'the namespace merge').toEqual([3, 0])
      // A row the project held already, the same reply: the copy still folds into it.
      const again = await project.insert('Done.', row('assistant', T + 5))
      expect(again.deduplicated).toBe(true)
    } finally { await project.close() }
    const srcPath = tmpPath()
    const src = await open(srcPath)
    try { await journal(src) } finally { await src.close() }
    const dstPath = tmpPath()
    const dstDb = openNodeSqlite(new DatabaseSync(dstPath))
    const dst = await FlatStore.open({ database: dstDb, ownsDatabase: false, retentionInterval: 1_000_000 })
    try {
      dstDb.prepare(`ATTACH DATABASE ? AS ${MERGE_SRC_ALIAS}`).run(srcPath)
      try {
        const r = dst.mergeFromAttachedStore({ label: 'm', sourceStore: 'src' })
        expect(r.perNamespace.map((n) => [n.imported, n.skippedDuplicate]), 'the store merge').toEqual([[3, 0]])
      } finally { dstDb.prepare(`DETACH DATABASE ${MERGE_SRC_ALIAS}`).run() }
    } finally { await dst.close(); dstDb.close() }
    expect(autoRows(dstPath)).toEqual(['go on', 'Done.', 'Done.'])
  })

  it('a merge run again (D144) keeps apart the reply its source kept apart from one an earlier merge copied; the same source merged again unchanged imports nothing: a namespace (whole, and one row of it) and a store', async () => {
    const first = async (s: FlatStore): Promise<void> => { await s.insert('go on', row('user', T)); await s.insert('Done.', row('assistant', T + 1)) }
    const second = async (s: FlatStore): Promise<string> => {
      expect((await s.insert('go on', row('user', T + 2))).deduplicated, 'the prompt folds in the source').toBe(true)
      const d = await s.insert('Done.', row('assistant', T + 3))
      expect(d.deduplicated, 'the source keeps the two apart').toBe(false)
      return d.nodeId
    }
    const side = async (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    for (const scoped of [false, true]) {
      const path = tmpPath()
      let s = await side(path)
      try { await first(s) } finally { await s.close() }
      let p = await open(path)
      try { expect(p.mergeFromNamespace('side', { label: 'm1' }).importedCount).toBe(2) } finally { await p.close() }
      s = await side(path)
      let id: string
      try { id = await second(s) } finally { await s.close() }
      p = await open(path)
      try {
        const m = p.mergeFromNamespace('side', { label: 'm2', ...(scoped ? { nodeId: id } : {}) })
        expect([m.importedCount, m.skippedDuplicate, m.skippedAlreadyMerged], `the second merge${scoped ? ', of the one row' : ''}`).toEqual(scoped ? [1, 0, 0] : [1, 0, 2])
        const m3 = p.mergeFromNamespace('side', { label: 'm3' })
        expect([m3.importedCount, m3.skippedDuplicate, m3.skippedAlreadyMerged], 'the third merge, the source unchanged').toEqual([0, 0, 3])
      } finally { await p.close() }
      expect(read<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes n JOIN trees t ON t.tree_id = n.tree_id WHERE t.namespace = 'project' AND n.dedup_class = 'auto'")[0]!.n).toBe(3)
    }
    const srcPath = tmpPath()
    const dstPath = tmpPath()
    const dstDb = openNodeSqlite(new DatabaseSync(dstPath))
    const dst = await FlatStore.open({ database: dstDb, ownsDatabase: false, retentionInterval: 1_000_000 })
    const merge = (label: string): number[][] => {
      dstDb.prepare(`ATTACH DATABASE ? AS ${MERGE_SRC_ALIAS}`).run(srcPath)
      try {
        return dst.mergeFromAttachedStore({ label, sourceStore: 'src' }).perNamespace.map((n) => [n.imported, n.skippedDuplicate, n.skippedExistingId])
      } finally { dstDb.prepare(`DETACH DATABASE ${MERGE_SRC_ALIAS}`).run() }
    }
    try {
      let src = await open(srcPath)
      try { await first(src) } finally { await src.close() }
      expect(merge('m1')).toEqual([[2, 0, 0]])
      src = await open(srcPath)
      try { await second(src) } finally { await src.close() }
      expect(merge('m2'), 'the second store merge').toEqual([[1, 0, 2]])
      expect(merge('m3'), 'the third store merge, the source unchanged').toEqual([[0, 0, 3]])
    } finally { await dst.close(); dstDb.close() }
    expect(autoRows(dstPath)).toEqual(['go on', 'Done.', 'Done.'])
  })

  it('a merge keeps every other fold: a subagent\'s reply the source kept apart (an anchor beta.4 keyed by the session) folds into its copy as before; a reply the destination holds already folds', async () => {
    const path = tmpPath()
    const project = await open(path)
    try { await project.insert('Waiting.', row('assistant', T)) } finally { await project.close() }
    const sub = { _writer_agent_id: 'a1' }
    const side = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    let x1: string
    try { x1 = (await side.insert('No issues found.', row('assistant', T, sub))).nodeId } finally { await side.close() }
    // The subagent row's anchor as beta.4 wrote it: keyed by its session alone (D509).
    const db = new DatabaseSync(path)
    try { expect(db.prepare("UPDATE dedup_anchors SET session_key = 's1' WHERE node_id = ?").run(x1).changes).toBe(1) } finally { db.close() }
    const side2 = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, namespace: 'side' })
    try {
      const x2 = await side2.insert('No issues found.', row('assistant', T + 1, sub))
      expect(x2.deduplicated, 'the source keeps the two apart').toBe(false)
      await side2.insert('Waiting.', row('assistant', T + 2))
    } finally { await side2.close() }
    const p2 = await open(path)
    try {
      const m = p2.mergeFromNamespace('side', { label: 'm' })
      expect([m.importedCount, m.skippedDuplicate], 'the subagent\'s second reply and the main reply fold').toEqual([1, 2])
    } finally { await p2.close() }
  })

  it('an import holds the same: a file of a reply, a prompt and the same reply lands three rows; past the window two replies are two rows as before', async () => {
    const path = tmpPath()
    const s = await open(path)
    const nodes = [['Done.', 'assistant', T], ['and now?', 'user', T + 1], ['Done.', 'assistant', T + 2]]
      .map(([content, role, at]) => ({ content, createdAt: at, metadata: row(role as string, at as number).metadata }))
    try {
      const r = await s.importJson(JSON.stringify({ version: 1, nodes }))
      expect([r.importedCount, r.alreadyPresent]).toEqual([3, 0])
      const late = await s.insert('Done.', row('assistant', T + 2 + 301))
      expect(late.deduplicated).toBe(false)
    } finally { await s.close() }
  })
})
