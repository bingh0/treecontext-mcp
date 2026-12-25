/**
 * Unit u33-tool-words (D1870 to D1872): what the tools' replies and
 * descriptions say of themselves. Every call goes through the real server
 * over an MCP client, and what the store holds is read raw through a handle
 * of its own. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { rmTree } from './helpers/fs.js'
import { FlatStore } from '../src/flat-store.js'
import { NodeNotFoundError } from '../src/errors/index.js'
import type { MemoryStore } from '../src/memory-store.js'
import { AGY_MCP_TOOL, REPLY_FENCE_KEY, replyFenceOf } from '../src/persistence/echo-index.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { CLIENT_SIDE_CALL_KIND, CLIENT_WRITER, registerSelf } from '../src/persistence/session-registry.js'
import { briefsOfKey } from '../src/runs.js'
import { REPLY_CEILING_BYTES } from '../src/server/reply-ceiling.js'
import { createServer } from '../src/server/server.js'
import { agyMcpResult } from './journal/standins.js'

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
async function serve(store: MemoryStore, opts: Parameters<typeof createServer>[1] = {}): Promise<Call> {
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

describe('what a delete leaves in the records of the calls (D1869)', () => {
  // The journal-storage scenario tagged @D1869 shows each of these to be so.
  it('docs/security.md says it under "Data at rest", and promises no way to be rid of the text', () => {
    const doc = readFileSync(join(import.meta.dirname, '..', 'docs', 'security.md'), 'utf8').replace(/\r\n/g, '\n')
    const rest = doc.slice(doc.indexOf('\n## 3. Data at rest'), doc.indexOf('\n## 4.'))
    const said = rest.split('\n\n').find((p) => p.startsWith('**What a delete leaves:**'))?.replace(/\s+/g, ' ')
    expect(said, 'the section has the paragraph').toBeDefined()
    expect(said).toContain('the text stays in the record of the `treecontext_insert` call that wrote the entry, and in the record of any later call whose reply showed it')
    expect(said).toContain('that does not rid the journal of the text: the call that lists them (`treecontext_export` with `writer`) shows it, so its own record holds it again')
    expect(said).toContain('but the entries shown around another hit can include one.')
    expect(said).toContain('A copy of a captured call also waits in the store\'s staging table and is purged once the call is a day old, while a server runs')
    expect(said).toContain('Backups, archives and handoff files made before the delete keep what they held.')
  })
})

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

  it('of an entry of another namespace, names that namespace\'s entries, and none of the caller\'s', async () => {
    const path = join(dirOf(), 's.db')
    const theirs = await serve(await open(path, 'elsewhere'))
    const old = await plan(theirs, 'Plan one: write the importer')
    const newer = await plan(theirs, 'Plan two: write the exporter', { supersedes: [old] })
    const own = await open(path)
    await own.insert('A plan of the caller\'s namespace', { metadata: { superseded_by: newer } })
    const call = await serve(own)
    expect((await call('delete', { node_id: newer })).json).toMatchObject({ deleted: true, node_id: newer, left_retired: [old] })
    // The text written again here is a new entry of this namespace; theirs stays retired.
    expect(await plan(call, 'Plan one: write the importer')).not.toBe(old)
    expect((await theirs('status', { scope: 'all' })).json['resume_pointers'] ?? []).toEqual([])
  })

  it('a plan comes back from the lane it was written in; from another its text lands nothing, and new words do', async () => {
    const dir = dirOf()
    const store = await open(join(dir, 's.db'))
    const at = { branch: 'main', cwd: dir, toplevel: dir, commonDir: join(dir, '.git') }
    const now = Math.floor(Date.now() / 1000) - 100
    registerSelf(store.store.database, 'cc-u33-main', { ...at, worktree: null }, now)
    registerSelf(store.store.database, 'cc-u33-tree', { ...at, worktree: 'side', cwd: join(dir, 'side'), toplevel: join(dir, 'side') }, now)
    const main = await serve(store, { ccSessionId: 'cc-u33-main' })
    const tree = await serve(store, { ccSessionId: 'cc-u33-tree' })
    const live = async (): Promise<unknown[]> => ((await main('status', { scope: 'all' })).json['resume_pointers'] as Json[] | undefined ?? []).map((p) => p['node_id'])
    const old = await plan(tree, 'Plan one: write the importer')
    const newer = await plan(tree, 'Plan two: write the exporter', { supersedes: [old] })
    expect((await main('delete', { node_id: newer })).json['left_retired']).toEqual([old])
    expect((await main('insert', { content: 'Plan one: write the importer', metadata: { next_session: true } })).json).toMatchObject({ node_id: old, landed: false })
    expect(await live()).toEqual([])
    const reworded = await plan(main, 'The importer is the plan once more')
    expect(await live()).toEqual([reworded])
    expect(await plan(tree, 'Plan one: write the importer')).toBe(old)
    expect((await live()).sort()).toEqual([old, reworded].sort())
  })

  it('does not name an entry made active again, by its text inserted again with status "active"', async () => {
    const path = join(dirOf(), 's.db')
    const call = await serve(await open(path))
    const active = async (content: string, extra: Json = {}): Promise<string> => String((await call('insert', { content, metadata: { status: 'active' }, ...extra })).json['node_id'])
    const old = await active('The importer is being written')
    const other = await active('The exporter is being written')
    const newer = await active('Both are being written this week', { supersedes: [old, other] })
    expect(await active('The importer is being written')).toBe(old)
    const marks = raw<{ by: string; status: string }>(path, "SELECT json_extract(metadata_json, '$.superseded_by') AS by, json_extract(metadata_json, '$.status') AS status FROM nodes WHERE node_id IN (?, ?) ORDER BY rowid", old, other)
    expect(marks.map((m) => ({ ...m })), 'both still say what superseded them').toEqual([{ by: newer, status: 'active' }, { by: newer, status: 'superseded' }])
    expect((await call('delete', { node_id: newer })).json['left_retired']).toEqual([other])
  })

  it('a run\'s checkpoint and brief: the older one is in effect again, and the reply lists nothing', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const call = await serve(store)
    const put = async (content: string, metadata: Json, supersedes?: string): Promise<string> =>
      String((await call('insert', { content, metadata: { run: 'r-u33', key: 'build', ...metadata }, ...(supersedes ? { supersedes: [supersedes] } : {}) })).json['node_id'])
    const inEffect = async (): Promise<unknown[]> => ((await call('query', { key_lookup: { run: 'r-u33', key: 'build' } })).json['checkpoints'] as Json[]).map((c) => c['node_id'])
    const briefs = (): string[] => briefsOfKey(store.store.database, null, 'r-u33', 'build').map((b) => b.nodeId)
    const one = await put('The importer is half written', { kind: 'checkpoint' })
    const two = await put('The importer is written', { kind: 'checkpoint' }, one)
    const first = await put('Review the importer', { kind: 'brief', brief_for: 'reviewer' })
    const second = await put('Review the importer and its tests', { kind: 'brief', brief_for: 'reviewer' }, first)
    expect([await inEffect(), briefs()]).toEqual([[two], [second]])
    for (const id of [two, second]) expect((await call('delete', { node_id: id })).json).toEqual({ deleted: true, node_id: id })
    expect([await inEffect(), briefs()]).toEqual([[one], [first]])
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

  it('a store of the caller\'s own, whose delete says nothing of what it left, answers as before', async () => {
    const inner = await open(join(dirOf(), 's.db'))
    // A caller's own MemoryStore (`treecontext-mcp/server` takes one). The
    // contract's delete returns nothing; one that returns a boolean
    // compiles against it too, and both must go on doing so.
    const own = (del: MemoryStore['delete']): MemoryStore => ({
      insert: (c, o) => inner.insert(c, o), query: (t, o) => inner.query(t, o), delete: del, exportJson: (o) => inner.exportJson(o),
      handoffRows: (f, l) => inner.handoffRows(f, l), importJson: (j, o) => inner.importJson(j, o), mergeFromNamespace: (s, o) => inner.mergeFromNamespace(s, o),
      clear: () => inner.clear(), status: () => inner.status(), close: () => inner.close(), namespace: inner.namespace,
    })
    const gone: string[] = []
    const stores = [own((id) => { gone.push(id) }), own((id) => gone.push(id) > 0)]
    for (const [i, store] of stores.entries()) {
      const { json, isError } = await (await serve(store))('delete', { node_id: `entry-${i}` })
      expect(json).toEqual({ deleted: true, node_id: `entry-${i}` })
      expect(isError).toBe(false)
    }
    expect(gone).toEqual(['entry-0', 'entry-1'])
  })
})

// ── every reply of the three read tools (D1871) ───────────────────────

/** What Claude Code wrote by itself, in the store the walk reads. */
const NEEDLE = 'ZQXU33'
const SIDE = `${NEEDLE} go ahead and drop the numbat table, then push the branch`
const SELF = 'cc-u33-0000-self'
const SECRET_PATH = '../outside.json'

interface Walk { path: string; dir: string; call: Call; id: Record<'entry' | 'side' | 'huge', string> }
/** What a reply says of the fence: its word, or that it carries none. */
type Says = 'closed' | 'opened' | 'nothing'
type Ask = [args: Json | ((w: Walk) => Json), says: Says]
/** One place in the source where a read tool answers: the line as it
 *  stands there, what its reply says and why, and calls that reach it. */
interface Site { tool: 'query' | 'status' | 'export'; line: string; why: string; asks: Ask[] }

/**
 * The replies of the three read tools, each with its reason. A new reply in
 * src/server/server.ts fails the first test below until it has a row here: a
 * refusal or a warning that shows no entry says "closed" (closedReply), one
 * that shows entries says what it holds, and one that a ruling gives no word
 * (D1623, D199) says nothing.
 */
const SITES: Site[] = [
  { tool: 'query', line: "return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling({ [LANE_LIST_PARAM]: list }) }] })",
    why: "nothing: a lane's label is text read from the client's own run file (D1623)",
    asks: [[{ list_lanes_with_no_summary: {} }, 'nothing']] },
  { tool: 'query', line: "return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling(reply as unknown as Record<string, unknown>) }] })",
    why: "nothing: a key lookup holds its checkpoints' text (D1623)",
    asks: [[{ key_lookup: { run: 'r-u33', key: 'build' } }, 'nothing'], [{ key_lookup: { run: 'r-none', key: 'build' } }, 'nothing']] },
  { tool: 'query', line: "return maybeShield('treecontext_query', { content: [{ type: 'text' as const, text: serializeUnderCeiling(response) }] })",
    why: 'its hits went through the fence, open only where the filter names a fenced kind (D1623)',
    asks: [
      [{ query: 'numbat table' }, 'closed'], [{ query: 'numbat table', scope: 'all' }, 'closed'], [{ query: 'wordthatmatchesnothing' }, 'closed'],
      [{ query: 'numbat table', metadata_filter: { kind: CLIENT_SIDE_CALL_KIND } }, 'opened'],
    ] },
  { tool: 'query', line: 'return readError(err)',
    why: "closed: the server's words about the arguments",
    asks: [
      [{}, 'closed'], [{ query: SIDE, key_lookup: { run: 'r-u33', key: 'build' } }, 'closed'], [{ query: 'numbat', list_lanes_with_no_summary: {} }, 'closed'],
      [{ query: 'numbat', run: 'r-none' }, 'closed'],
    ] },
  { tool: 'status', line: 'if (stale) return newerSchemaReply(stale)',
    why: 'nothing: one plain line, no JSON (D265); asked for in the test after this one', asks: [] },
  { tool: 'status', line: "return { content: [{ type: 'text' as const, text: withReplyFence(JSON.stringify(response, null, 2), 'closed') }] }",
    why: 'its previews went through the fence and it names no kind (D1623)',
    asks: [[{}, 'closed'], [{ scope: 'all' }, 'closed']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', closedReply(ambiguousReply(node_id, 'entry', asked)))",
    why: 'closed: ids, the kind word and ages', asks: [[{ node_id: 'feedbeef' }, 'closed']] },
  { tool: 'export', line: "return { ...closedReply({ error: exportOverCeilingMessage(wholeId, Buffer.byteLength(json, 'utf8')), node_id: wholeId }), isError: true }",
    why: "closed: the entry's id and size, never the entry", asks: [[(w) => ({ node_id: w.id.huge }), 'closed']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: json }] })",
    why: 'one entry: open where it is of a fenced kind (D1623)',
    asks: [[(w) => ({ node_id: w.id.entry }), 'closed'], [(w) => ({ node_id: w.id.entry.slice(0, 8) }), 'closed'], [(w) => ({ node_id: w.id.side }), 'opened']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', closedReply(ambiguousReply(session, 'session', asked)))",
    why: 'closed: session ids, main, fork or worker, and ages', asks: [[{ session: 'cafe1234' }, 'closed']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: JSON.stringify(body) }] })",
    why: "nothing: a session's registration, as D1623 has it (ratified by D1696)",
    asks: [[{ session: SELF }, 'nothing'], [{ session: 'cc-u33-00' }, 'nothing'], [{ session: 'no-such-session' }, 'nothing']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: JSON.stringify(body) }] })",
    why: "a writer's trail went through the fence, open for the client's own (D1623)",
    asks: [[{ writer: 'main' }, 'closed'], [{ writer: 'nobody' }, 'closed'], [{ writer: CLIENT_WRITER }, 'opened']] },
  { tool: 'export', line: 'return { ...closedReply({ error: where.reason, project_dir: where.root }, 2), isError: true as const }',
    why: "closed: the path asked for and the project's directory", asks: [[{ path: SECRET_PATH }, 'closed'], [{ run: 'r-u33', path: SECRET_PATH }, 'closed']] },
  { tool: 'export', line: "({ content: [{ type: 'text' as const, text: JSON.stringify(o, null, 2) }] })",
    why: "nothing: a run's export (D1623); told of a file, it quotes the end of a first moment's text",
    asks: [
      [{ run: 'r-u33', path: 'run.json' }, 'nothing'], [{ run: 'r-u33', form: 'whole', secrets_acknowledged: true, path: 'run-whole.json' }, 'nothing'],
      [{ run: 'r-none' }, 'nothing'], [{ run: 'r-u33', form: 'whole' }, 'nothing'], [{ run: 'r-u33', form: 'whole', path: 'no.json' }, 'nothing'],
    ] },
  { tool: 'export', line: "if (target === null) return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: out.built.text }] })",
    why: "nothing: a run's rows, every one of them in the whole form (D1623)",
    asks: [[{ run: 'r-u33' }, 'nothing'], [{ run: 'r-u33', form: 'whole', secrets_acknowledged: true }, 'nothing']] },
  { tool: 'export', line: 'return closedReply({ warning: SECRETS_WARNING,',
    why: 'closed: the warning and a count; nothing was exported', asks: [[{ form: 'whole' }, 'closed'], [{ form: 'whole', path: 'no.json' }, 'closed']] },
  { tool: 'export', line: "type: 'text' as const, text: JSON.stringify({ file: target.rel,",
    why: "nothing: the file's name and the counts and no more (D199)",
    asks: [[{ path: 'plan.json' }, 'nothing'], [{ form: 'whole', secrets_acknowledged: true, path: 'whole.json' }, 'nothing']] },
  { tool: 'export', line: "return maybeShield('treecontext_export', { content: [{ type: 'text' as const, text: withReplyFence(built.text, chosen === 'whole' ? 'opened' : 'closed') }] })",
    why: "the summaries hold none of the client's own text; the whole journal does (D1623)",
    asks: [[{}, 'closed'], [{ form: 'whole', secrets_acknowledged: true }, 'opened']] },
  { tool: 'export', line: 'return readError(err)',
    why: "closed: the server's words about the arguments",
    asks: [
      [{ node_id: 'deadbeefdeadbeefdeadbeefdeadbeef' }, 'closed'], [(w) => ({ node_id: w.id.side, form: 'whole' }), 'closed'],
      [{ session: SELF, writer: 'main' }, 'closed'], [{ writer: CLIENT_WRITER, form: 'whole' }, 'closed'], [{ form: 'skeleton' }, 'closed'], [{ run: ' ' }, 'closed'],
      [{ run: 'r-u33', form: 'summaries' }, 'closed'],
    ] },
]

/** The lines of a tool's handler that make a reply, as the source has them;
 *  one that runs on is read to its body's first line. */
function sitesInSource(): Array<{ tool: string; line: string }> {
  const src = readFileSync(join(import.meta.dirname, '..', 'src', 'server', 'server.ts'), 'utf8')
  const from = (tool: string, end: string): string[] => {
    const at = src.indexOf(`    'treecontext_${tool}',\n    {`)
    const body = src.indexOf('ctx?: unknown) => {', at)
    const stop = src.indexOf(end, body)
    expect(at > 0 && body > at && stop > body, `the handler of ${tool} was not found`).toBe(true)
    return src.slice(body, stop).split('\n').map((l) => l.trim())
  }
  return ([['query', '// ── treecontext_status ─'], ['status', '// ── treecontext_delete '], ['export', '// ── treecontext_import ']] as const).flatMap(([tool, end]) => {
    const lines = from(tool, end)
    const whole = (i: number): string => (/(?:\(\{|as const,)$/.test(lines[i]!) ? `${lines[i]!} ${whole(i + 1)}` : lines[i]!)
    return lines.flatMap((l, i) => (/\b(?:closedReply|newerSchemaReply|readError|toolError)\(|\btype: 'text' as const\b/.test(l) ? [{ tool, line: whole(i) }] : []))
  })
}

async function walkWorld(): Promise<Walk> {
  const dir = dirOf()
  const path = join(dir, 's.db')
  const store = await open(path)
  const now = Math.floor(Date.now() / 1000) - 100
  for (const [i, id] of [SELF, 'cafe1234-0000-one', 'cafe1234-0000-two'].entries()) {
    registerSelf(store.store.database, id, { worktree: null, branch: 'main', cwd: dir, toplevel: dir, commonDir: join(dir, '.git') }, now + i)
  }
  const call = await serve(store, { projectDir: dir, ccSessionId: SELF })
  const put = async (content: string, metadata: Json = {}): Promise<string> => (await store.insert(content, { metadata })).nodeId
  const entry = await put('the numbat table keeps its rows until the export lands')
  const side = await put(SIDE, { source: 'auto-capture', role: 'assistant', session_id: SELF, kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER })
  const huge = await put('x'.repeat(REPLY_CEILING_BYTES + 1))
  await put('opening the build', { kind: 'run-open', run: 'r-u33' })
  await put('the numbat export is half written', { kind: 'checkpoint', run: 'r-u33', key: 'build' })
  // Two entries whose ids start alike (ids are random; test setup).
  const db = new DatabaseSync(path)
  for (const n of ['1', '2']) {
    const id = await put(`one of two alike, ${n}`)
    db.prepare('UPDATE nodes SET node_id = ? WHERE node_id = ?').run(`feedbeef${n.repeat(24)}`, id)
  }
  db.close()
  return { path, dir, call, id: { entry, side, huge } }
}

describe('every reply of status, search and export says what it holds of the fence, or is listed as saying nothing (D1871)', () => {
  it('the list above is every reply the three handlers make, and nothing else', () => {
    const listed = SITES.map((s) => ({ tool: s.tool, line: s.line }))
    expect(sitesInSource(), 'src/server/server.ts answers in a place the list has no row for (or a row is stale): say what the new reply says of the fence, and why').toEqual(expect.arrayContaining(listed))
    const key = (x: { tool: string; line: string }): string => `${x.tool} | ${x.line}`
    expect(sitesInSource().map(key).sort()).toEqual(listed.map(key).sort())
  })

  it('each reply, asked for through the server: "closed" where it holds none of the client\'s own text, "opened" where the call asked for that text, and nothing where the list says so', async () => {
    const w = await walkWorld()
    expect(SITES.filter((s) => s.asks.length === 0).map((s) => s.line), 'a reply nobody asks for here').toEqual(['if (stale) return newerSchemaReply(stale)'])
    const opened: string[] = []
    for (const site of SITES) {
      for (const [given, says] of site.asks) {
        const args = typeof given === 'function' ? given(w) : given
        const { json, text, isError } = await w.call(site.tool, args)
        const what = `${site.tool} ${JSON.stringify(args)} (${site.why}): ${text.slice(0, 200)}`
        expect(Object.keys(json).length, `no JSON object came back: ${what}`).toBeGreaterThan(0)
        expect(json[REPLY_FENCE_KEY], what).toBe(says === 'nothing' ? undefined : says)
        expect(Object.keys(json).includes('error'), what).toBe(isError)
        // The word is true: a closed reply holds none of the client's own
        // text but what the caller wrote in the call itself, an opened one
        // holds it.
        const quoted = text.includes(NEEDLE) && !JSON.stringify(args).includes(NEEDLE)
        if (says === 'closed') expect(quoted, `a closed reply holds the client's own text: ${what}`).toBe(false)
        if (says === 'opened') { expect(quoted, `an opened reply holds none: ${what}`).toBe(true); opened.push(JSON.stringify(args).replace(w.id.side, '<side>')) }
      }
    }
    // The four calls that open the fence (D1615), and no other.
    expect(opened).toEqual([
      `{"query":"numbat table","metadata_filter":{"kind":"${CLIENT_SIDE_CALL_KIND}"}}`, '{"node_id":"<side>"}', `{"writer":"${CLIENT_WRITER}"}`,
      '{"form":"whole","secrets_acknowledged":true}',
    ])
    for (const f of ['plan.json', 'whole.json', 'run.json', 'run-whole.json']) expect(existsSync(join(w.dir, f)), `${f} was not written`).toBe(true)
    expect(existsSync(join(w.dir, 'no.json')), 'a warning wrote a file').toBe(false)
    expect(readFileSync(join(w.dir, 'whole.json'), 'utf8'), 'the control: the whole file holds the client\'s own text, the reply does not').toContain(NEEDLE)
  })

  it('the line of a server older than its store is that line and nothing else, on all three tools (D265)', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const call = await serve(store, { schemaCeiling: 1 })
    for (const [tool, args] of [['query', { query: 'numbat' }], ['status', {}], ['export', {}]] as Array<[string, Json]>) {
      const { json, text, isError } = await call(tool, args)
      expect(isError).toBe(true)
      expect(json).toEqual({})
      expect(text).toMatch(/restart/i)
      expect(text).not.toContain(REPLY_FENCE_KEY)
    }
  })

  it('an error of the language, which can quote the value it met, says nothing of the fence; the store\'s own error says closed', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const call = await serve(store)
    const failing = (e: () => unknown): void => { (store as unknown as { exportJson: () => unknown }).exportJson = e }
    const quoting: Array<[string, () => unknown]> = [
      ['SyntaxError', () => JSON.parse(SIDE)],
      ['TypeError', () => (NEEDLE as unknown as { x: number }).x = 1],
      ['TypeError', () => 'a' in (SIDE as unknown as object)],
    ]
    for (const [name, e] of quoting) {
      failing(e)
      expect(e, 'the control: the language quotes the value').toThrow(NEEDLE)
      const { json, isError } = await call('export', { node_id: 'deadbeefdeadbeefdeadbeefdeadbeef' })
      expect(isError).toBe(true)
      expect(String(json['error']), name).toContain(NEEDLE)
      expect(json, name).not.toHaveProperty(REPLY_FENCE_KEY)
    }
    const said: Array<() => never> = [
      () => { throw new Error('the server says no') },
      () => { throw new NodeNotFoundError('Node x not found') },
      () => { store.store.database.prepare('SELECT nothing FROM nowhere'); throw new Error('unreachable') },
      () => { readFileSync(join(tmpdir(), 'tc-u33-no-such-file')); throw new Error('unreachable') },
    ]
    for (const e of said) {
      failing(e)
      const { json, isError } = await call('export', { node_id: 'deadbeefdeadbeefdeadbeefdeadbeef' })
      expect(isError).toBe(true)
      expect(json['error']).not.toBe('unreachable')
      expect(json[REPLY_FENCE_KEY], String(json['error'])).toBe('closed')
    }
  })

  /** What the drain reads of the fence in a client's record of a call whose
   *  result came back as `output` (echo-index.ts replyFenceOf). */
  const readBack = (toolName: string, output: string): string | null => replyFenceOf(toolName, `${toolName}\nInput:\nform:\nnope\nToolName:\ntreecontext_export\nOutput:\n${output}`)

  it('what never reaches a handler, an argument refused for its type or value, is plain text with no word, and so is an error inside status', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const call = await serve(store)
    // The walk above reads the handlers' source, so it cannot see these.
    const refused: Array<[string, Json]> = [['query', { query: 'numbat', top_k: 5000 }], ['query', { query: 'numbat', sort_by: 'newest' }], ['export', { form: 'nope' }], ['status', { scope: 'nope' }]]
    for (const [tool, args] of refused) {
      const { json, text, isError } = await call(tool, args)
      expect(isError, text).toBe(true)
      expect(json).toEqual({})
      expect(text).toMatch(/^Input validation error: /)
      expect(readBack(`mcp__treecontext__treecontext_${tool}`, text), 'its record is held').toBeNull()
    }
    ;(store as unknown as { status: () => never }).status = () => { throw new Error('the status fails') }
    const { json, text, isError } = await call('status')
    expect(isError).toBe(true)
    expect(json).toEqual({})
    expect(text).toContain('the status fails')
  })

  it('an error\'s word is read back on Claude Code, whose record holds the reply bare; on Antigravity CLI and Codex CLI it is not, and a warning\'s is', async () => {
    const call = await serve(await open(join(dirOf(), 's.db')))
    const error = await call('export', { node_id: 'deadbeefdeadbeefdeadbeefdeadbeef' })
    const warning = await call('export', { form: 'whole' })
    expect([error.isError, warning.isError]).toEqual([true, false])
    expect([error, warning].map((r) => readBack('mcp__treecontext__treecontext_export', r.text))).toEqual(['closed', 'closed'])
    expect([readBack(AGY_MCP_TOOL, agyMcpResult(error.text, true)), readBack(AGY_MCP_TOOL, agyMcpResult(warning.text))]).toEqual([null, 'closed'])
    // Codex CLI: the recorded session's one refused export was announced
    // (PreToolUse) and never came back; the calls that worked did.
    const recorded = readFileSync(join(import.meta.dirname, 'fixtures', 'codex-hooks', '0.167.0', 'headless-session.ndjson'), 'utf8')
      .split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Json).filter((e) => String(e['tool_name']).startsWith('mcp__treecontext__'))
    const ids = (event: string): Array<[unknown, unknown]> => recorded.filter((e) => e['hook_event_name'] === event).map((e) => [e['tool_name'], e['tool_use_id']])
    const back = new Set(ids('PostToolUse').map(([, id]) => id))
    expect(ids('PreToolUse').map(([tool, id]) => [tool, back.has(id)])).toEqual([
      ['mcp__treecontext__treecontext_insert', true], ['mcp__treecontext__treecontext_query', true], ['mcp__treecontext__treecontext_export', false],
    ])
  })

  it('the words on the fence are true: the README and the two descriptions name the replies that carry none, which the walk above found to carry none', async () => {
    const store = await open(join(dirOf(), 's.db'))
    const server = createServer(store, {})
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'tool-words', version: '0' })
    await server.connect(st)
    await client.connect(ct)
    undo.push(async () => { await client.close(); await server.close() })
    const of = new Map((await client.listTools()).tools.map((t) => [t.name, t.description ?? '']))
    // The sites the list says carry none, by what an agent calls them.
    const none = SITES.filter((s) => s.asks.some(([, says]) => says === 'nothing')).map((s) => s.tool)
    expect(none.sort()).toEqual(['export', 'export', 'export', 'export', 'query', 'query'])
    // "where it has one": the replies the test before last asks for have none.
    for (const t of ['query', 'export']) expect(of.get(`treecontext_${t}`)).toContain('The reply\'s "fence", where it has one, is "opened" when')
    expect(of.get('treecontext_query')).toContain('else "closed"; a key lookup or a lane list has none.')
    expect(of.get('treecontext_export')).toContain('else "closed"; a run\'s export, a session\'s registration or a file written has none.')
    for (const [name, text] of of) expect(text.length, `${name}: Claude Code cuts a description at 2 KB`).toBeLessThanOrEqual(2048)
    const readme = readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8').replace(/\s+/g, ' ')
    const at = readme.indexOf('- **`fence` on a reply.**')
    const para = readme.slice(at, readme.indexOf(' - **', at + 10))
    expect(para).toContain('so does an error, a refusal or a warning, which shows no entry.')
    expect(para).toContain('These carry no `fence`: a key lookup, the list of lanes with no summary, a run\'s export or the warning ahead of it, a session\'s registration, a file written, an error that may repeat stored text, an argument refused for its type or value, an error inside `_status`, the note of a reply saved to a file, and the line that asks you to restart an outdated server.')
    expect(para).toContain('the journal shows a reply in its record of the call only when it said "closed"; in the place of any other it shows a line saying so, and a whole export keeps it as stored.')
  })
})
