/**
 * Migration 055 (D1792, D269 carried to Antigravity CLI): the treecontext
 * calls agy journaled as `call_mcp_tool`, indexed whole by every earlier
 * build, are re-stamped and re-indexed at the boundary the drain now stamps.
 * Each row is composed as agy's hook composes it and stored as an earlier
 * build's drain left it, the store is rewound to schema 54 and opened by
 * this build, and every row and posting is read straight from SQLite.
 * Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { rmTree } from '../helpers/fs.js'
import { ftsNodeIds, ftsVocab } from '../helpers/echo-capture.js'
import { agyMcpResult } from '../journal/standins.js'
import { openNodeSqlite, pragmaValue, setPragma } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { composeToolEntry } from '../../src/hooks/post-tool-use.js'
import { decodeContent } from '../../src/persistence/content-codec.js'
import { AGY_MCP_TOOL } from '../../src/persistence/echo-index.js'
import { ECHO_REINDEX_PAGE } from '../../src/persistence/echo-reindex.js'

type Raw = { node_id: string; content: Buffer | string; metadata_json: string; index_len: number | null; preview_len: number | null; index_col: number | null; updated_at: number }

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmTree(d) })
const pathOf = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-m055-')); dirs.push(d); return join(d, 's.db') }
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
const rewind = (path: string): void => { const db = new DatabaseSync(path); try { setPragma(db, 'user_version = 54') } finally { db.close() } }
const rowsOf = (path: string): Raw[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare('SELECT node_id, content, metadata_json, index_len, preview_len, index_col, updated_at FROM nodes ORDER BY rowid').all() as unknown as Raw[] } finally { db.close() }
}
const metaOf = (r: Raw): Record<string, unknown> => JSON.parse(r.metadata_json) as Record<string, unknown>
const versionOf = (path: string): unknown => { const db = new DatabaseSync(path, { readOnly: true }); try { return pragmaValue(db, 'user_version') } finally { db.close() } }

/** A tool call as an earlier build's drain left it: the hook's own
 *  boundaries where the entry overflowed its preview, no echo stamp. */
async function earlier(s: FlatStore, tool: string, input: unknown, output: unknown, session = 'agy-1'): Promise<string> {
  const e = composeToolEntry(tool, input, output)
  return (await s.insert(e.content, { metadata: {
    source: 'auto-capture', role: 'assistant', session_id: session, tool_name: tool, priority: e.priority,
    ...(e.indexLen !== null ? { _index_len: e.indexLen } : {}), ...(e.previewLen !== null ? { _preview_len: e.previewLen } : {}),
  } })).nodeId
}
const agy = (s: FlatStore, tool: string, args: Record<string, unknown>, reply: string, session?: string): Promise<string> =>
  earlier(s, AGY_MCP_TOOL, { Arguments: args, ServerName: 'treecontext', ToolName: tool }, agyMcpResult(reply), session)

describe('migration 055 (D1792)', () => {
  it('re-indexes each agy echo at its boundary, behind the copy; every other row, and every content byte, is as it was; run again it changes nothing', async () => {
    const path = pathOf()
    const s = await open(path)
    const ids: Record<string, string> = {}
    ids['query'] = await agy(s, 'treecontext_query', { query: 'qaskword' }, '{"results": ["qreplyword"]}')
    ids['insert'] = await agy(s, 'treecontext_insert', { content: `iaskword ${'pad '.repeat(400)}itailword` }, '{"node_id": "ireplyword"}')
    ids['status'] = await agy(s, 'treecontext_status', {}, `{"resume_pointers": ["${'pad '.repeat(500)}sreplyword"]}`)
    ids['import'] = await agy(s, 'treecontext_import', { data: 'maskword', label: 'mlabelword' }, '{"imported_count": 1}')
    ids['delete'] = await agy(s, 'treecontext_delete', { node_id: 'daskword' }, '{"deleted": "dreplyword"}')
    ids['lane'] = await agy(s, 'treecontext_query', { query: 'laskword' }, '{"results": []}', 'handoff:teammate')
    ids['other'] = await agy(s, 'search_issues', { query: 'oaskword' }, 'oreplyword')
    ids['shell'] = await earlier(s, 'run_command', { CommandLine: 'rg caskword' }, 'creplyword')
    ids['note'] = (await s.insert('decision: naskword', { metadata: { type: 'decision' } })).nodeId
    await s.close()
    rewind(path)
    const before = new Map(rowsOf(path).map((r) => [r.node_id, r]))
    for (const word of ['qaskword', 'qreplyword', 'iaskword', 'itailword', 'maskword', 'dreplyword', 'laskword']) expect(ftsNodeIds(path, word), `seed: ${word}`).toHaveLength(1)

    await (await open(path)).close()
    expect(versionOf(path)).toBe(maxSupportedVersion)
    expect(existsSync(`${path}.pre-migration-v54.bak`), 'taken behind the copy every migration is').toBe(true)
    const after = new Map(rowsOf(path).map((r) => [r.node_id, r]))
    expect([...after.keys()]).toEqual([...before.keys()])

    const FIRST = `Tool: ${AGY_MCP_TOOL}`.length
    for (const k of ['query', 'insert', 'status', 'import', 'delete', 'lane']) {
      const b = before.get(ids[k]!)!, a = after.get(ids[k]!)!
      expect(Buffer.from(a.content as Buffer).equals(Buffer.from(b.content as Buffer)), `${k}: bytes`).toBe(true)
      // Only the two boundaries change, in the metadata and in their columns.
      const { _index_len: at, _preview_len: shown, ...rest } = metaOf(a)
      const { _index_len: _i, _preview_len: preview, ...was } = metaOf(b)
      expect(rest, k).toEqual(was)
      const whole = decodeContent(a.content).length
      expect([a.index_len, a.preview_len, a.index_col], k).toEqual([at, shown === whole ? null : shown, b.index_col])
      expect(shown, `${k}: shown as before`).toBe(preview ?? whole)
      if (k !== 'delete') expect(at, k).toBe(FIRST)
      expect(ftsNodeIds(path, AGY_MCP_TOOL), k).toContain(ids[k])
    }
    for (const word of ['qaskword', 'qreplyword', 'iaskword', 'itailword', 'ireplyword', 'sreplyword', 'maskword', 'mlabelword', 'dreplyword', 'laskword']) {
      expect(ftsNodeIds(path, word), word).toEqual([])
    }
    // A delete is still found by what it was given.
    expect(ftsNodeIds(path, 'daskword')).toEqual([ids['delete']])
    for (const [k, words] of Object.entries({ other: ['oaskword', 'oreplyword'], shell: ['caskword', 'creplyword'], note: ['naskword'] })) {
      expect(after.get(ids[k]!), k).toEqual(before.get(ids[k]!))
      for (const word of words) expect(ftsNodeIds(path, word), word).toEqual([ids[k]])
    }

    // Again, over rows already at their boundary.
    const vocab = ftsVocab(path)
    rewind(path)
    await (await open(path)).close()
    expect(new Map(rowsOf(path).map((r) => [r.node_id, r]))).toEqual(after)
    expect(ftsVocab(path)).toEqual(vocab)
  })

  it('a store with no agy call has no row and no posting rewritten, not even an echo of another client\'s an earlier build left whole', async () => {
    const path = pathOf()
    const s = await open(path)
    await earlier(s, 'mcp__treecontext__treecontext_query', { query: 'alphaword' }, '{"results": []}')
    await earlier(s, 'Bash', { command: 'ls' }, 'a.ts')
    await s.insert('decision: keep it', { metadata: { type: 'decision' } })
    await s.close()
    rewind(path)
    const rows = rowsOf(path), vocab = ftsVocab(path)
    await (await open(path)).close()
    expect(versionOf(path)).toBe(maxSupportedVersion)
    expect(rowsOf(path)).toEqual(rows)
    expect(ftsVocab(path)).toEqual(vocab)
  })

  it('reads to the end of a store with more agy calls than one page holds, the last in a handoff lane', async () => {
    const path = pathOf()
    const s = await open(path)
    const ids: string[] = []
    for (let i = 0; i <= ECHO_REINDEX_PAGE; i++) ids.push(await agy(s, 'treecontext_query', { query: `pageword n${i}` }, '{"results": []}', i === ECHO_REINDEX_PAGE ? 'handoff:teammate' : 'agy-1'))
    await s.close()
    rewind(path)
    expect(ftsNodeIds(path, 'pageword')).toHaveLength(ECHO_REINDEX_PAGE + 1)
    await (await open(path)).close()
    expect(ftsNodeIds(path, 'pageword')).toEqual([])
    expect(ftsNodeIds(path, AGY_MCP_TOOL).sort()).toEqual([...ids].sort())
  }, 60_000)

  it('a call retention shortened before the upgrade, the tool\'s name gone with its tail, goes to its tool line whichever server it went to (D1795)', async () => {
    const path = pathOf()
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000, maxStoreBytes: 1, maxSessions: 1_000_000, maxAutoEntries: 1_000_000 })
    const mine = await agy(s, 'treecontext_insert', { content: `noteword ${'pad '.repeat(400)}` }, '{"node_id": "x"}')
    const other = await agy(s, 'create_issue', { body: `bodyword ${'pad '.repeat(400)}` }, '{}')
    expect(s.retentionSweep().demoted).toBe(2)
    await s.close()
    rewind(path)
    const before = rowsOf(path)
    expect(ftsNodeIds(path, 'noteword')).toEqual([mine])
    expect(ftsNodeIds(path, 'bodyword')).toEqual([other])
    await (await open(path)).close()
    for (const word of ['noteword', 'bodyword']) expect(ftsNodeIds(path, word), word).toEqual([])
    expect(ftsNodeIds(path, AGY_MCP_TOOL)).toEqual([mine, other])
    expect(rowsOf(path).map((r) => decodeContent(r.content))).toEqual(before.map((r) => decodeContent(r.content)))
  })
})
