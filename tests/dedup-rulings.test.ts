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

  it('64 subagents writing "no issues found", each echo drained before the next note (notes more than a drain tick apart), leave 64 rows, one in each lane, and a search finds 64', async () => {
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
