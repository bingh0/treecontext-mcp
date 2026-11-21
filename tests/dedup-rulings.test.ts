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
 *    the writer exactly, the first healed row takes the text's slot and
 *    the second is kept beside it outside the slot (`curated_dup`), never
 *    merged; a later identical note folds into the slot's holder, whose
 *    writer is known.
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

  it('two identical notes under a guessed writer are two rows, neither reported deduplicated; each echo heals its own row; the first healed takes the slot, the second stays beside it; a later note folds into the known one', async () => {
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
      expect(classes(path, 'no issues found').map((r) => [r.node_id, r.cls, r.src])).toEqual([
        [first['node_id'], 'curated', 'echo'],
        [second['node_id'], 'curated_dup', 'echo'],
      ])
      // A replayed echo changes nothing.
      s.store.healWriterFromEcho({ nodeId: String(second['node_id']), echoSessionId: 's1', echoTs: now, deduplicated: false, agentId: null, agentType: null })
      expect(classes(path, 'no issues found').map((r) => r.cls)).toEqual(['curated', 'curated_dup'])

      // The holder's writer is known now: an identical note folds into it.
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
      // A guessed writer's identical note folds into that known holder too.
      const g = await s.insert('the plan', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'concurrent' } })
      expect([g.deduplicated, g.nodeId]).toEqual([true, a.nodeId])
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

  it('a merge skips a guessed writer\'s note whose text a known writer\'s row holds, and copies one no known row holds', async () => {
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
      expect([m.importedCount, m.skippedDuplicate]).toEqual([1, 1])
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
