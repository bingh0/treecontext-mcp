/**
 * Unit u33-tool-words (D1870 to D1872): what the tools' replies and
 * descriptions say of themselves. Every call goes through the real server
 * over an MCP client, and what the store holds is read raw through a handle
 * of its own. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { rmTree } from './helpers/fs.js'
import { FlatStore } from '../src/flat-store.js'
import { NodeNotFoundError } from '../src/errors/index.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { createServer } from '../src/server/server.js'

type Json = Record<string, unknown>
const undo: Array<() => unknown> = []
afterEach(async () => { for (const u of undo.splice(0).reverse()) await u() })

function dirOf(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-tool-words-')))
  undo.push(() => rmTree(dir))
  return dir
}
async function open(path: string, namespace?: string): Promise<FlatStore> {
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000, ...(namespace ? { namespace } : {}) })
  undo.push(() => s.close())
  return s
}
interface Reply { json: Json; text: string; isError: boolean }
type Call = (tool: string, args?: Json) => Promise<Reply>
async function serve(store: FlatStore, opts: Parameters<typeof createServer>[1] = {}): Promise<Call> {
  const server = createServer(store, opts)
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'tool-words', version: '0' })
  await server.connect(st)
  await client.connect(ct)
  undo.push(async () => { await client.close(); await server.close() })
  return async (tool, args = {}) => {
    const r = await client.callTool({ name: `treecontext_${tool}`, arguments: args }) as { content: Array<{ text: string }>; isError?: boolean }
    const text = r.content[0]!.text
    let json: Json = {}
    try { json = JSON.parse(text) as Json } catch { /* a plain-text reply */ }
    return { json, text, isError: r.isError === true }
  }
}
const raw = <T>(path: string, sql: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(sql).all(...params) as T[] } finally { db.close() }
}

describe('a delete names what it leaves retired (D1870)', () => {
  const plan = async (call: Call, content: string, extra: Json = {}): Promise<string> =>
    String((await call('insert', { content, metadata: { next_session: true }, ...extra })).json['node_id'])

  it('names every entry the deleted one had superseded that is still retired, newest first, and no other entry that names it', async () => {
    const path = join(dirOf(), 's.db')
    const store = await open(path)
    const call = await serve(store)
    const one = await plan(call, 'Plan one: write the importer')
    const two = await plan(call, 'Plan two: write the exporter')
    const three = await plan(call, 'Plan three: write the tests')
    const all = await plan(call, 'Plan four: the three of them in one week', { supersedes: [one, two, three] })
    // An answer to plan four names its id and is no entry it retired; plan
    // two is made live again, by its own words written again as a pointer.
    await call('insert', { content: 'Agreed: plan four starts on Monday', metadata: { refs: [all] } })
    expect((await call('insert', { content: 'Plan two: write the exporter', metadata: { next_session: true } })).json['node_id']).toBe(two)
    // Another namespace's entry says the same id superseded it.
    const other = await open(path, 'elsewhere')
    const theirs = (await other.insert('A plan of another namespace', { metadata: { superseded_by: all } })).nodeId
    expect(raw<{ n: number }>(path, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.superseded_by') = ?", all)[0]!.n).toBe(4)

    const { json, isError } = await call('delete', { node_id: all })
    expect(isError).toBe(false)
    expect(json).toMatchObject({ deleted: true, node_id: all, left_retired: [three, one] })
    expect(json['left_retired']).not.toContain(theirs)
    expect(raw(path, 'SELECT 1 FROM nodes WHERE node_id = ?', all)).toEqual([])
    // What it names is what status no longer lists, and nothing came back.
    const pointers = ((await call('status', { scope: 'all' })).json['resume_pointers'] as Json[]).map((p) => p['node_id'])
    expect(pointers).toEqual([two])
  })

  it('says nothing more of an entry that had superseded nothing: the reply is as it was', async () => {
    const path = join(dirOf(), 's.db')
    const store = await open(path)
    const call = await serve(store)
    const old = await plan(call, 'Plan one: write the importer')
    await plan(call, 'Plan two: write the exporter', { supersedes: [old] })
    const { json } = await call('delete', { node_id: old })
    expect(json).toEqual({ deleted: true, node_id: old })
  })

  it('tells a library caller the same, and still throws for an id the store does not hold', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const a = (await store.insert('Plan one: write the importer', { metadata: { next_session: true } })).nodeId
    const b = (await store.insert('Plan two: write the exporter', { metadata: { next_session: true }, supersedes: [a] })).nodeId
    expect(store.delete(b)).toEqual({ leftRetired: [a] })
    expect(store.delete(a)).toEqual({ leftRetired: [] })
    expect(() => store.delete(a)).toThrow(NodeNotFoundError)
  })
})
