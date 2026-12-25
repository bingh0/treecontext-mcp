/**
 * Which index column a row's words go to, by who wrote it (D1823 to D1825),
 * and how the byte budget reads a delivery (D1826), below the charter: the
 * scenarios hold a delivery, a summary, the upgrade and the order of
 * archiving; these hold the store's own notices from each of their writers,
 * the rows that must keep their column, and the two rows retention could
 * misread. The migration of a store an earlier release wrote is
 * tests/persistence/migration-056.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { rmTree } from './helpers/fs.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { ARCHIVE_NOTICE_KIND, ARCHIVE_NOTICE_OPENINGS, attributeColumn, columnForIndex, isDeliveryRow, type FtsColumn } from '../src/persistence/fts-columns.js'
import { CAPTURE_GAP_SOURCE } from '../src/persistence/capture-marks.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { recordHookGap } from '../src/hooks/gap-ledger.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { mcpOver, parseTool, type World } from './journal/world.js'
import { indexedAsBeforeTheColumnMove } from './journal/standins.js'

let dir: string
let path: string
const defers: Array<() => unknown> = []
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tc-columns-')); path = join(dir, 's.db') })
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f(); rmTree(dir) })

const open = async (knobs: { maxSessions?: number; maxStoreBytes?: number } = {}): Promise<FlatStore> => {
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000_000, archiveDir: join(dir, 'archive'), ...knobs })
  defers.push(() => s.close())
  return s
}
interface Row { id: string; content: string; meta: Record<string, unknown>; col: FtsColumn }
function rows(): Row[] {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return (db.prepare('SELECT node_id, content, metadata_json, index_col FROM nodes ORDER BY rowid').all() as Array<{ node_id: string; content: string; metadata_json: string | null; index_col: number }>)
      .map((r) => ({ id: r.node_id, content: decodeContent(r.content), meta: JSON.parse(r.metadata_json ?? '{}') as Record<string, unknown>, col: columnForIndex(r.index_col) }))
  } finally { db.close() }
}
const row = (id: string): Row => rows().find((r) => r.id === id)!
const captured = { source: 'auto-capture', role: 'user', session_id: 's-1' }
const bulk = (chars: number): string => randomBytes(chars).toString('hex').slice(0, chars)

describe('the store\'s own notices are indexed among tool output (D1825)', () => {
  it('a session the valve archived leaves a notice that a note on the same words outranks, and that is still found', async () => {
    const s = await open({ maxSessions: 1 })
    await s.insert('an old prompt', { metadata: { ...captured, session_id: 'old' }, createdAt: 1_000 })
    await s.insert('a new prompt', { metadata: { ...captured, session_id: 'new' }, createdAt: 2_000 })
    expect(s.retentionSweep().evicted).toBe(1)
    const notice = rows().find((r) => r.meta['_archived_session'] === 'old')!
    expect(notice.content.startsWith(ARCHIVE_NOTICE_OPENINGS[0]!), notice.content).toBe(true)
    expect(notice.meta['kind']).toBe(ARCHIVE_NOTICE_KIND)
    expect(notice.col).toBe('tool_text')
    const note = (await s.insert(`decision: a session archived by session-count retention keeps its export; ${'the reasons are in the design note. '.repeat(20)}`, { metadata: { type: 'decision' } })).nodeId
    const order = (await s.query('session archived retention', { topK: 10 })).map((h) => h.nodeId)
    expect(order).toEqual([note, notice.id])
  })

  it('the notice of a workflow run\'s archived calls', async () => {
    const s = await open()
    ;(s as unknown as { insertRunTombstone: (run: string, victims: Array<{ created_at: number }>, archivePath: string, why: string) => void })
      .insertRunTombstone('wf_1', [{ created_at: 1 }], '/a/run.json', 'the store was over its byte budget')
    const [notice] = rows()
    expect(notice!.content.startsWith(ARCHIVE_NOTICE_OPENINGS[1]!), notice!.content).toBe(true)
    expect([notice!.meta['kind'], notice!.col]).toEqual([ARCHIVE_NOTICE_KIND, 'tool_text'])
  })

  it('a run opened and closed by a harness, and one opened at its first leg', async () => {
    const s = await open()
    const opened = await s.openRun({ run: 'r-1', by: 'harness' })
    const closed = await s.closeRun({ run: 'r-1', by: 'harness', reason: 'done' })
    await s.registerLeg({ sessionId: 's-1', agentId: 'a-1', role: 'builder', run: 'r-2', key: 'k-1', keySource: 'declared' } as Parameters<FlatStore['registerLeg']>[0])
    const byLeg = rows().find((r) => r.meta['run'] === 'r-2' && r.meta['kind'] === 'run-open')!
    expect(byLeg.meta['opened_via']).toBe('registration')
    for (const r of [row(opened.nodeId), row(closed.nodeId), byLeg]) expect(r.col, r.content).toBe('tool_text')
  })

  it('a run an agent opened and closed through the insert tool carries the agent\'s words: a note', async () => {
    const w: World = { defer: (f: () => unknown) => { defers.push(f) } } as World
    w.store = await open()
    await mcpOver(w)
    for (const [kind, words] of [['run-open', 'the audit of the parser starts here'], ['run-close', 'the audit found two leaks and both are fixed']] as const) {
      parseTool(await w.client!.callTool({ name: 'treecontext_insert', arguments: { content: words, metadata: { kind, run: 'r-3', reason: 'done' } } }))
      const r = rows().find((x) => x.meta['kind'] === kind)!
      expect(r.meta['_door']).toBe('tools')
      expect(r.content).toContain(words)
      expect(r.col, kind).toBe('note_text')
    }
  })

  it('a gap warning the drain wrote keeps a note\'s weight', async () => {
    const s = await open()
    expect(recordHookGap(path, { at: 1_000, hook: 'post-tool-use', sessionId: 's-1', error: 'database is locked', lost: 'its row' })).toBe(true)
    const loop = new IngestionLoop(s, { batchSize: 50, storePath: path, hookGapGraceMs: 0 })
    try { for (let i = 0; i < 3; i++) await loop.ingestBatch() } finally { loop.stop() }
    const gap = rows().find((r) => r.meta['source'] === CAPTURE_GAP_SOURCE)!
    expect(gap.content).toContain('[capture gap]')
    expect(gap.col).toBe('note_text')
  })
})

describe('the rows a kind alone must not move (D1823 to D1825)', () => {
  const tools = { _door: 'tools' }
  const claimed = { _door: 'import', session_id: 'handoff:teammate', _handoff_claims: tools }
  const CASES: Array<[string, Record<string, unknown>, FtsColumn]> = [
    ['the developer\'s prompt', captured, 'user_text'],
    ['a delivery', { ...captured, kind: 'client-envelope' }, 'tool_text'],
    ['an imported delivery', { ...captured, kind: 'client-envelope', session_id: 'handoff:teammate' }, 'tool_text'],
    ['a message another session sent', { ...captured, kind: 'peer-message' }, 'user_text'],
    ['an Antigravity CLI prompt', { ...captured, kind: 'turn-prompt' }, 'user_text'],
    ['a tool caller\'s row that says it is a delivery', { ...captured, ...tools, kind: 'client-envelope' }, 'user_text'],
    ['a note that says it is a delivery', { kind: 'client-envelope' }, 'note_text'],
    ['the drain\'s summary', { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary' }, 'assistant_text'],
    ['a door\'s summary', { kind: 'subagent-summary', _door: 'hooks' }, 'assistant_text'],
    ['the ticket door\'s summary', { kind: 'subagent-summary', _door: 'ticket' }, 'assistant_text'],
    ['an imported summary', { kind: 'subagent-summary', _door: 'import', session_id: 'handoff:teammate', _handoff_claims: { _door: 'hooks' } }, 'assistant_text'],
    ['a tool caller\'s note that says it is a summary', { kind: 'subagent-summary', ...tools }, 'note_text'],
    ['an imported one of those', { kind: 'subagent-summary', ...claimed }, 'note_text'],
    ['a note that says it closes a run, naming none', { kind: 'run-close' }, 'note_text'],
    ['a tool caller\'s run close', { kind: 'run-close', run: 'r-1', ...tools }, 'note_text'],
    ['a tool caller\'s note that says it is an archive notice', { kind: ARCHIVE_NOTICE_KIND, ...tools }, 'note_text'],
    ['a leg\'s checkpoint', { kind: 'checkpoint', run: 'r-1', key: 'k', _door: 'library' }, 'note_text'],
    ['a gap warning', { source: CAPTURE_GAP_SOURCE }, 'note_text'],
  ]
  for (const [what, meta, col] of CASES) it(`${what}: ${col}`, () => { expect(attributeColumn(meta)).toBe(col) })
})

describe('how the byte budget reads a delivery (D1826)', () => {
  it('a delivery a program still on an earlier release\'s library filed among the developer\'s words after the upgrade goes before them', async () => {
    const s = await open()
    const words = (await s.insert(`the developer asks: ${bulk(12_000)}`, { metadata: captured, createdAt: 1_000 })).nodeId
    const delivery = (await s.insert(`<agent-message from="a1"> ${bulk(12_000)}`, { metadata: { ...captured, kind: 'client-envelope' }, createdAt: 2_000 })).nodeId
    await s.close()
    expect(indexedAsBeforeTheColumnMove(path, { writtenAfterUpgrade: true })).toBe(1)
    expect(row(delivery).col).toBe('user_text')
    const total = rows().reduce((n, r) => n + r.content.length, 0)
    const valve = await open({ maxStoreBytes: Math.floor(total / 2) })
    expect(valve.retentionSweep().demoted).toBeGreaterThan(0)
    await valve.close()
    expect(row(delivery).meta['_demoted'], 'the delivery made the room').toBe(true)
    expect(row(words).meta['_demoted'], 'the developer\'s words are whole').toBeUndefined()
  })

  it('reads a delivery by its mark, or by the column of a prompt nothing marks; never a tool caller\'s row or another kind\'s', () => {
    const user = 0, tool = 2
    expect(isDeliveryRow({ ...captured, kind: 'client-envelope' }, user)).toBe(true)
    expect(isDeliveryRow(captured, tool)).toBe(true)
    expect(isDeliveryRow(captured, user)).toBe(false)
    expect(isDeliveryRow(captured, null)).toBe(false)
    expect(isDeliveryRow({ ...captured, kind: 'client-envelope', _door: 'tools' }, tool)).toBe(false)
    expect(isDeliveryRow({ ...captured, kind: 'peer-message' }, tool)).toBe(false)
    expect(isDeliveryRow({ source: 'auto-capture', role: 'assistant', tool_name: 'Bash' }, tool)).toBe(false)
  })
})
