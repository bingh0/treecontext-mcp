/**
 * Which index column a row's words go to, by who wrote it (D1823 to D1825),
 * and how the byte budget reads a delivery (D1826), below the charter: the
 * scenarios hold a delivery, a summary, the upgrade and the order of
 * archiving; these hold the store's own notices from each of their writers,
 * the rows that must keep their column, what an import, a restore and a
 * merge do with rows a store had put right, and the two rows retention
 * could misread. The migration of a store an earlier release wrote is
 * tests/persistence/migration-056.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { rmTree } from './helpers/fs.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { ARCHIVE_NOTICE_KIND, attributeColumn, columnForIndex, isDeliveryRow, type FtsColumn } from '../src/persistence/fts-columns.js'
import { CAPTURE_GAP_SOURCE } from '../src/persistence/capture-marks.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { recordHookGap } from '../src/hooks/gap-ledger.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { buildHandoff } from '../src/handoff.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { mcpOver, parseTool, type World } from './journal/world.js'
import { indexedAsBeforeTheColumnMove, recordedSession } from './journal/standins.js'

let dir: string
let path: string
const defers: Array<() => unknown> = []
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tc-columns-')); path = join(dir, 's.db') })
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f(); rmTree(dir) })

const open = async (knobs: { maxSessions?: number; maxStoreBytes?: number } = {}, at = path): Promise<FlatStore> => {
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(at)), ownsDatabase: true, retentionInterval: 1_000_000_000, archiveDir: join(dir, 'archive'), ...knobs })
  defers.push(() => s.close())
  return s
}
interface Row { id: string; content: string; meta: Record<string, unknown>; col: FtsColumn }
function rows(at = path): Row[] {
  const db = new DatabaseSync(at, { readOnly: true })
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
    expect(notice.content.startsWith('[session archived] '), notice.content).toBe(true)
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
    expect(notice!.content.startsWith('[workflow run archived] '), notice!.content).toBe(true)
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
  /** As it lands on its second import: each import puts the metadata it was
   *  handed under the claims (handoff.ts handoffMetadata). */
  const claimedTwice = { _door: 'import', session_id: 'handoff:handoff:teammate', _handoff_claims: claimed }
  const archived = { _tombstone: true, _archived_session: 's-old', _archive_path: 'archive/s-old.json', _archive_entries: 3 }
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
    ['an imported one of those, imported again', { kind: 'subagent-summary', ...claimedTwice }, 'note_text'],
    ['a note that says it is a summary, saved where the insert tool stamped no door (0.1.0-beta.2)', { kind: 'subagent-summary' }, 'note_text'],
    ['an imported one of those', { kind: 'subagent-summary', _door: 'import', session_id: 'handoff:teammate', _handoff_claims: { kind: 'subagent-summary' } }, 'note_text'],
    ['the drain\'s summary, imported', { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _door: 'import', session_id: 'handoff:teammate', _handoff_claims: { source: 'auto-capture' } }, 'assistant_text'],
    ['a harness\'s run close', { kind: 'run-close', run: 'r-1', _door: 'library' }, 'tool_text'],
    ['a note that says it closes a run, naming none', { kind: 'run-close', _door: 'library' }, 'note_text'],
    ['a note that says it closes a run, saved where the insert tool stamped no door', { kind: 'run-close', run: 'r-1' }, 'note_text'],
    ['a tool caller\'s run close', { kind: 'run-close', run: 'r-1', ...tools }, 'note_text'],
    ['a tool caller\'s run close, imported twice', { kind: 'run-close', run: 'r-1', ...claimedTwice }, 'note_text'],
    ['the notice of an archived session, as every earlier release wrote it, with no kind', archived, 'tool_text'],
    ['the notice of a run\'s archived calls, with no kind', { _tombstone: true, _archived_run: 'wf_1' }, 'tool_text'],
    ['a tool caller\'s note with the archive\'s marks', { ...archived, ...tools }, 'note_text'],
    ['a note with the tombstone mark that names nothing archived', { _tombstone: true }, 'note_text'],
    ['a row with the archive\'s marks and a source of its own', { ...archived, source: 'manual' }, 'note_text'],
    ['a note that only says it is an archive notice', { kind: ARCHIVE_NOTICE_KIND }, 'note_text'],
    ['a leg\'s checkpoint', { kind: 'checkpoint', run: 'r-1', key: 'k', _door: 'library' }, 'note_text'],
    ['a gap warning', { source: CAPTURE_GAP_SOURCE }, 'note_text'],
  ]
  for (const [what, meta, col] of CASES) it(`${what}: ${col}`, () => { expect(attributeColumn(meta)).toBe(col) })
})

describe('what comes into a journal after the upgrade, from one that was put right (D1825, D1827)', () => {
  it('through a handoff imported twice, a restore and a merge, each notice is still a notice, and a run an agent closed still that agent\'s note; an old report nothing marked is the developer\'s again', async () => {
    const stores = join(dir, 'stores')
    const at = (name: string): string => join(stores, name, 'treecontext.db')
    const opened = async (name: string, knobs: { maxSessions?: number } = {}): Promise<FlatStore> => { mkdirSync(dirname(at(name)), { recursive: true }); return open(knobs, at(name)) }
    const delivered = (file: string, opens: string): string =>
      String(recordedSession('2.1.332', file).find((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(opens))!['prompt'])

    // The sender's journal, through its own doors: the valve's notice, the
    // notice of a run's archived calls, a harness's close of a run and an
    // agent's; two reports, one marked by the hook.
    const w: World = { defer: (f: () => unknown) => { defers.push(f) } } as World
    const s = w.store = await opened('sender', { maxSessions: 1 })
    await s.insert('an old prompt', { metadata: { ...captured, session_id: 'old' }, createdAt: 1_000 })
    await s.insert(delivered('agent-alone-across-clear.ndjson', '<agent-message from="'), { metadata: { ...captured, seed: 'unmarked', kind: 'client-envelope' }, createdAt: 2_000 })
    await s.insert(delivered('headless-remark-reply.ndjson', '<task-notification>'), { metadata: { ...captured, seed: 'marked', kind: 'client-envelope' }, createdAt: 2_001 })
    expect(s.retentionSweep().evicted).toBe(1)
    ;(s as unknown as { insertRunTombstone: (run: string, victims: Array<{ created_at: number }>, archivePath: string, why: string) => void })
      .insertRunTombstone('wf_1', [{ created_at: 1 }], '/a/run.json', 'the store was over its byte budget')
    await s.closeRun({ run: 'by-harness', by: 'harness', reason: 'done' })
    await mcpOver(w)
    parseTool(await w.client!.callTool({ name: 'treecontext_insert', arguments: { content: 'the audit found two leaks', metadata: { kind: 'run-close', run: 'by-agent', reason: 'done' } } }))
    await s.close()

    const placed = (name: string): Record<string, FtsColumn | undefined> => {
      const all = rows(at(name))
      const col = (is: (m: Record<string, unknown>) => boolean): FtsColumn | undefined => { const found = all.filter((r) => is(r.meta)); expect(found.length, `${name}: one row each`).toBe(1); return found[0]!.col }
      return {
        sessionNotice: col((m) => m['_archived_session'] === 'old'), runNotice: col((m) => m['_archived_run'] === 'wf_1'),
        byHarness: col((m) => m['run'] === 'by-harness'), byAgent: col((m) => m['run'] === 'by-agent'),
        marked: col((m) => m['seed'] === 'marked'), unmarked: col((m) => m['seed'] === 'unmarked'),
      }
    }
    // As an earlier release left it, then opened by this one.
    const idOf = (is: (m: Record<string, unknown>) => boolean): string => rows(at('sender')).find((r) => is(r.meta))!.id
    indexedAsBeforeTheColumnMove(at('sender'), { unmarked: [idOf((m) => m['seed'] === 'unmarked'), idOf((m) => m['_archived_session'] === 'old'), idOf((m) => m['_archived_run'] === 'wf_1')] })
    expect(placed('sender')).toEqual({ sessionNotice: 'note_text', runNotice: 'note_text', byHarness: 'note_text', byAgent: 'note_text', marked: 'user_text', unmarked: 'user_text' })
    const righted = await opened('sender')
    const notices = { sessionNotice: 'tool_text', runNotice: 'tool_text', byHarness: 'tool_text', byAgent: 'note_text', marked: 'tool_text' }
    expect(placed('sender'), 'put right').toEqual({ ...notices, unmarked: 'tool_text' })

    // D1827's limit: these doors read no text and are told no place.
    const brought = { ...notices, unmarked: 'user_text' }
    const file = (from: FlatStore): string => buildHandoff(from, { form: 'whole', project: 'p', path: 'journal.json' }).text
    const first = await opened('first')
    await first.importJson(file(righted), { handoff: { file: 'journal.json', importer: null } })
    expect(placed('first'), 'a handoff').toEqual(brought)
    const second = await opened('second')
    await second.importJson(file(first), { handoff: { file: 'journal.json', importer: null } })
    expect(placed('second'), 'the same rows handed on again').toEqual(brought)
    const restored = await opened('restored')
    await restored.importJson(righted.exportJson({ maxExportNodes: 100 }))
    expect(placed('restored'), 'a restore').toEqual(brought)
    await (await opened('merged')).close()
    await righted.close()
    const log: string[] = []
    const merge = await mergeStores({ src: 'sender', dst: 'merged', storesDir: stores, yes: true, backup: false, repoint: false, log: (l) => log.push(l), countBindings: () => 0 })
    expect(merge.status, log.join('\n')).toBe('merged')
    expect(placed('merged'), 'a merge').toEqual(brought)
  })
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
