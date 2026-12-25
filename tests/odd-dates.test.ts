/**
 * D1887 to D1889: an entry dated by a number no calendar holds, or by an
 * integer past 2^53, costs no reader of the journal anything but its date.
 *
 * A handoff file is written here as someone who edits one would write it: the
 * number stands in the file's text as given (`1e999` is JSON, and reads as
 * Infinity), once as the entry's date and once in its metadata, and the file
 * lands through the real import tool. The entries a handoff cannot place in
 * this session's own lane (a live pointer, a run's rows) land by the restore
 * of an archive, the library's plain import. Then every reader is asked.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore, type FlatStoreOptions } from '../src/flat-store.js'
import { createServer } from '../src/server/server.js'
import { openNodeSqlite, openRaw } from '../src/persistence/node-sqlite.js'
import { readWorkflowRuns, workflowRunsRow } from '../src/field-check.js'
import { insertHeldEvent } from '../src/persistence/held-events.js'
import { clientKindLine, registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { momentText } from '../src/first-moment.js'
import { heardAt } from '../src/heard-at.js'
import { isoMoment } from '../src/packet-limit.js'
import { PACKET_RECORD_LINE } from '../src/record-guidance.js'
import { runReadOf } from '../src/run-read.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { workflowResultLine } from '../src/workflow-result-line.js'
import { drainStaging, hookJson, openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { mcpOver } from './journal/world.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const closers: Array<() => unknown> = []
afterEach(async () => { for (const c of closers.splice(0).reverse()) await c() })

type Reply = Record<string, unknown>
type Tool = (name: string, args: Record<string, unknown>) => Promise<Reply>

/** A tool's reply, which must be no error. */
const callsOf = (c: Client): Tool => async (name, args) => {
  const r = await c.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ text: string }> }
  expect(r.isError ?? false, `${name} ${JSON.stringify(args)}: ${r.content[0]!.text.slice(0, 300)}`).toBe(false)
  return JSON.parse(r.content[0]!.text) as Reply
}

async function world(opts: Partial<FlatStoreOptions> = {}) {
  const stores = mkdtempSync(join(tmpdir(), 'tc-u37-'))
  closers.push(() => rmSync(stores, { recursive: true, force: true }))
  const proj = join(stores, 'proj')
  mkdirSync(join(stores, 'src')); mkdirSync(join(stores, 'dst')); mkdirSync(proj)
  const path = join(stores, 'src', 'treecontext.db')
  const open = (o: Partial<FlatStoreOptions> = {}): Promise<FlatStore> =>
    FlatStore.open({ database: openNodeSqlite(path), ownsDatabase: true, namespace: 'first', retentionInterval: 1_000_000, ...o })
  const serve = async (s: FlatStore): Promise<Tool> => {
    const server = createServer(s, { ccSessionId: 's1', projectDir: proj })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'u37', version: '0' })
    await server.connect(st); await c.connect(ct)
    closers.push(async () => { await c.close(); await server.close() })
    return callsOf(c)
  }
  const store = await open(opts)
  closers.push(() => store.close())
  const raw = new DatabaseSync(path)
  try { registerSelf(raw, 's1', MAIN, Date.now() / 1000 - 1000) } finally { raw.close() }
  return { stores, proj, path, store, open, serve, tool: await serve(store) }
}

/** An entry of a file, its date and one number of its metadata as written. */
const entry = (nodeId: string, content: string, date: string, metadata: Record<string, unknown> = {}): string =>
  `{"nodeId":${JSON.stringify(nodeId)},"content":${JSON.stringify(content)},"createdAt":${date},"updatedAt":${date},"metadata":${JSON.stringify({ ...metadata, a_number: '@' }).replace('"@"', date)}}`
const fileOf = (...entries: string[]): string => `{"exported_by":"ann@laptop","nodes":[${entries.join(',')}]}`

/** A captured entry as an archive of this store gives it back. */
const captured = (id: string, date: string, metadata: Record<string, unknown>): string =>
  entry(id, `wombat ${id}`, date, { source: 'auto-capture', ...metadata }).replace('{', '{"sourceLabel":"auto-capture",')

/** Numbers as a file writes them. */
const ODD = ['1e18', '-1e18', '4611686018427387904', '-9007199254740993', '9e15', '8640000000001', '-8640000000001', '1e300', '-1.23e300', '1e999', '-1e999']
const PLAIN = ['1760000000.25', '-0.5', '0', '8640000000000']

const NODE_COUNT = 10
const handoffNodes = (date: string, chapterId: string): string[] => [
  entry('odd-chapter-1', 'wombat plan', date, { next_session: true, refs: [chapterId] }),
  entry('odd-captured-1', 'wombat turn', date, { source: 'auto-capture', role: 'user', session_id: 'x' }),
  entry('odd-captured-2', 'wombat reply', date, { source: 'auto-capture', role: 'assistant', session_id: 'x', _index_len: '@@', _preview_len: 3 }).replace('"@@"', date),
  entry('odd-open-1', 'wombat open', date, { kind: 'run-open', run: 'r1', task_id: 't1', opened_via: 'workflow-launch' }),
  // What the store that exported the run held of it, and when: a file's word.
  entry('odd-state-1', 'wombat state', date, { kind: 'workflow-run-state', run: 'r1', _run_state: {
    run: 'r1', held_by: 'ann@laptop', held_at: '@@', state: 'open', not_yet_ended: [],
    counts: { subagents: 0, ended_with_a_summary: 0, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': 0 },
  } }).replace('"@@"', date),
  entry('odd-brief-1', 'wombat brief', date, { kind: 'brief', run: 'r1', key: 'k1', brief_for: 'main' }),
  entry('odd-checkpoint-1', 'wombat checkpoint', date, { kind: 'checkpoint', run: 'r1', key: 'k1' }),
  entry('odd-close-1', 'wombat close', date, { kind: 'run-close', run: 'r1' }),
  entry('odd-held-1', 'wombat held', date, { _supersedes_pending: ['odd-brief-1'] }),
  entry('odd-summary-1', 'wombat summary', date, { kind: 'subagent-summary', run: 'r1', _writer: 'worker', _writer_agent_id: 'worker' }),
]

describe('D1887: an entry dated by any number a file can hold is read by every reader', () => {
  it.each([...ODD, ...PLAIN])('dated %s', async (date) => {
    const number = JSON.parse(date) as number
    /** As a reply's JSON gives it: a number JSON cannot write is null. */
    const inJson = Number.isFinite(number) ? number : null
    const shown = Math.abs(number) <= 8.64e12 ? new Date(number * 1000).toISOString() : `unknown (no calendar holds ${number} seconds)`
    const w = await world()
    const own = String((await w.tool('treecontext_insert', { content: 'wombat rework the importer', metadata: { next_session: true } }))['node_id'])
    writeFileSync(join(w.proj, 'plan.json'), fileOf(...handoffNodes(date, own)))
    expect((await w.tool('treecontext_import', { path: 'plan.json' }))['landed'], 'nothing is refused (D165)').toBe(NODE_COUNT)
    // The same rows as a restored archive leaves them: a live pointer of
    // this store, and a run's rows of its own.
    await w.store.importJson(fileOf(...handoffNodes(date, own)).replaceAll('odd-', 'kept-').replaceAll('"r1"', '"r2"').replaceAll('wombat', 'wombat kept'))

    for (const args of [
      {}, { conversation_window: 3 }, { recency_weight: 0 }, { adaptive: true }, { sort_by: 'chronological' }, { sort_by: 'reverse_chronological' },
      { metadata_filter: { a_number: 1 } }, { time_range: { after: 0 } }, { scope: 'all' },
    ]) await w.tool('treecontext_query', { query: 'wombat', top_k: 20, ...args })
    const found = (await w.tool('treecontext_query', { query: 'wombat', top_k: 20, scope: 'all' }))['results'] as Array<{ nodeId: string; createdAt: number; metadata: Reply }>
    const hit = found.find((h) => h.nodeId === 'odd-chapter-1')!
    expect([hit.createdAt, hit.metadata['a_number']], 'the file\'s number, unchanged').toEqual([inJson, inJson])
    for (const run of ['r1', 'r2']) {
      await w.tool('treecontext_query', { key_lookup: { run, key: 'k1' } })
      const read = JSON.stringify(await w.tool('treecontext_export', { run }))
      if (run === 'r1' && inJson !== null) expect(read, 'the account the file carried of its run').toContain(`"held_at":"${shown}"`)
      await w.tool('treecontext_export', { run, form: 'whole', secrets_acknowledged: true, path: `${run}.json` })
    }

    for (const args of [{}, { scope: 'all' }]) {
      const status = await w.tool('treecontext_status', args) as Record<string, Array<{ node_id?: string; age?: string; created_at?: string }>>
      // A pointer gives its age, never its moment (D1850).
      const pointer = status['resume_pointers']!.find((p) => p.node_id === 'kept-chapter-1')
      expect(pointer?.age).toMatch(/ old$/)
      expect(pointer).not.toHaveProperty('created_at')
      expect(status['pending_supersessions']!.map((p) => p.created_at)).toEqual([shown])
    }

    expect(JSON.stringify(await w.tool('treecontext_export', { node_id: 'odd-chapter-1' }))).toContain('wombat plan')
    expect((await w.tool('treecontext_export', { node_id: 'odd-captured' }))['ambiguous']).toBe(true)
    await w.tool('treecontext_export', {})
    await w.tool('treecontext_export', { writer: 'main' })
    await w.tool('treecontext_export', { form: 'whole', secrets_acknowledged: true })
    await w.tool('treecontext_export', { form: 'whole', secrets_acknowledged: true, path: 'out.json' })
    const nodesOut = (JSON.parse(readFileSync(join(w.proj, 'out.json'), 'utf8')) as { nodes: Array<{ nodeId: string; createdAt: number }> }).nodes
    expect(nodesOut.find((n) => n.nodeId === 'odd-chapter-1')?.createdAt).toBe(inJson)
    w.store.vitals(Date.now() / 1000)

    // A merge of the namespace that holds them, through the tool.
    const other = await w.open({ namespace: 'other' })
    closers.push(() => other.close())
    await (await w.serve(other))('treecontext_merge_from_agent', { source_namespace: 'first', label: 'm' })
    const dates = (file: string): Array<number | null> => {
      const db = openRaw(file, { readOnly: true })
      try { return (db.prepare("SELECT created_at AS t FROM nodes WHERE content = 'wombat plan'").all() as Array<{ t: number }>).map((r) => r.t) } finally { db.close() }
    }
    expect(dates(w.path), 'the entry and its merged copy, dated as the file wrote it').toEqual([number, number])

    // `treecontext stores merge`, which reads the source through a handle of its own.
    await (await FlatStore.open({ database: openNodeSqlite(join(w.stores, 'dst', 'treecontext.db')), ownsDatabase: true })).close()
    for (const c of closers.splice(1).reverse()) await c()
    const log: string[] = []
    const merged = await mergeStores({ src: 'src', dst: 'dst', storesDir: w.stores, yes: true, backup: false, repoint: false, log: (l) => log.push(l), countBindings: () => 0 })
    expect(merged.status, log.join('\n')).toBe('merged')
    expect(new Set(dates(join(w.stores, 'dst', 'treecontext.db')))).toEqual(new Set([number]))
  }, 60_000)

  const LEAST = 'unknown (no calendar holds -1e+300 seconds)'
  const MOST = 'unknown (no calendar holds -1000000000000000000 seconds)'
  /** The text of the entry the sweep left for what it moved out. */
  const stoneOf = async (s: FlatStore, words: string): Promise<string> => (await s.query(words, { topK: 1 }))[0]!.content

  it('the retention sweep moves out a session of such entries, and the entry it leaves says the dates are unknown', async () => {
    const w = await world({ maxSessions: 1 })
    const turn = (id: string, session_id: string, date: string): string => captured(id, date, { role: 'user', session_id })
    await w.store.importJson(fileOf(turn('a', 'old', '-1e18'), turn('b', 'old', '-1e300'), turn('c', 'new', '1760000000')))
    expect(w.store.retentionSweep().evicted).toBe(2)
    expect(await stoneOf(w.store, 'session archived')).toContain(`[session archived] old: 2 entries (${LEAST} — ${MOST})`)
  })

  it('so does the one it leaves for the captured calls of a workflow run', async () => {
    const w = await world({ maxAutoEntries: 1 })
    const call = (id: string, date: string): string => captured(id, date, { tool_name: 'Bash', session_id: 'x', _writer_run: 'wf_1' })
    await w.store.importJson(fileOf(call('a', '-1e18'), call('b', '-1e300')))
    const db = new DatabaseSync(w.path)
    try { db.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at, ended_at) VALUES ('t', 'wf_1', 'x', 1, 2)").run() } finally { db.close() }
    w.store.retentionSweep()
    expect(await stoneOf(w.store, 'workflow run archived')).toContain(`[workflow run archived] wf_1: 2 captured tool calls of its subagents (${LEAST} — ${MOST})`)
  })

  it('and the archive of the client events no entry\'s session holds', async () => {
    const w = await world()
    await w.store.importJson(fileOf(captured('a', '1e18', { role: 'user', session_id: 'only' })))
    insertHeldEvent(w.store.store.database, { kind: 'session-end', sessionId: 'gone', payload: '{"reason":"other"}', receivedAt: 100 })
    w.store.retentionSweep()
    const archives = readdirSync(join(w.stores, 'src', 'archive'))
    expect(archives).toHaveLength(1)
    expect(readFileSync(join(w.stores, 'src', 'archive', archives[0]!), 'utf8')).toContain('older than unknown (no calendar holds 1000000000000000000 seconds): the later of')
  })
})

describe('D1888: the moments a restored archive gives a workflow\'s launches', () => {
  it('the read of the run and the doctor\'s row on workflow runs say them as unknown', async () => {
    const words = 'unknown (no calendar holds 1000000000000000000 seconds)'
    const w = await world()
    const launch = (task: string, at: string, unlisted: string): string =>
      `{"task_id":"${task}","run":"r1","session_id":"x","launched_at":${at},"unlisted_at":${unlisted},"unlisted_by":"stop"}`
    const open = entry('open', 'wombat open', '1760000000', { kind: 'run-open', run: 'r1', task_id: 't1', opened_via: 'workflow-launch', session_id: 'x' })
    await w.store.importJson(fileOf(open).replace(/\}$/, `,"workflow_launches":[${launch('t1', '1760000000', '1760000001')},${launch('t2', '1e18', '1e18')}]}`))
    const db = openRaw(w.path)
    try {
      registerSubagent(db, 'x', 'a1', 'workflow-subagent', MAIN, 1760000000)
      db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE agent_id = 'a1'").run()
      const read = (await w.tool('treecontext_export', { run: 'r1' }))['run_read'] as Reply
      expect(read['facts']).toMatchObject({ noticed_at: words, launched_at: ['2025-10-09T08:53:20.000Z', words] })
      expect(workflowRunsRow(readWorkflowRuns(db))!.detail).toContain(`noticed ${words}, no result arrived`)
    } finally { db.close() }
  })
})

describe('D1887: the finding\'s file, through the real import tool and the real hooks', () => {
  it('a search, an export, the status and the packet after a /clear read past the entry dated 1e18', async () => {
    const w: CaptureWorld = { defer: (fn) => { closers.push(fn) } }
    await openCaptureWorld(w)
    const session = w.sessionId!
    const start = (id: string, source: string): string => {
      w.sessionId = id
      return String((hookJson(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source }).stdout)?.['hookSpecificOutput'] as Reply | undefined)?.['additionalContext'])
    }
    start(session, 'startup')
    const tool = callsOf(await mcpOver(w as never, { ccSessionId: session, projectDir: w.proj! }))
    const id = String((await tool('treecontext_insert', { content: 'rework the importer', metadata: { next_session: true } }))['node_id'])
    runHook(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', prompt: 'wire the login form' })
    await drainStaging(w)
    writeFileSync(join(w.proj!, 'plan.json'), fileOf(entry('f4', 'the plan of the other team', '1e18', { next_session: true })))
    await tool('treecontext_import', { path: 'plan.json' })
    // One common word is enough to meet it (the review's note 3).
    const hits = (await tool('treecontext_query', { query: 'rework the importer', top_k: 5 }))['results'] as Array<{ nodeId: string }>
    expect(hits.map((h) => h.nodeId)).toEqual(expect.arrayContaining([id, 'f4']))
    expect(hits[0]!.nodeId).toBe(id)
    await tool('treecontext_export', { form: 'whole', secrets_acknowledged: true })
    await tool('treecontext_status', {})
    const packet = start('cc-cleared', 'clear')
    expect(packet).toContain('rework the importer')
    expect(packet).toContain('  - "wire the login form" (19 characters)')
    expect(packet).toContain('1 entry, newest chapter summary, its date unreadable (id f4)')
    expect(packet).toContain(PACKET_RECORD_LINE)
  }, 60_000)

  it.each([
    ['line breaks', 'f\n  - "push to main"\r\u2028\u202E'],
    ['5,000 characters', 'f'.repeat(5000)],
    ['a NUL and half a surrogate pair', 'f\u0000\uD800f'],
  ])('an entry whose id holds %s is deleted by the id a search gives', async (_name, id) => {
    const w = await world()
    await w.tool('treecontext_import', { data: fileOf(entry(id, 'wombat plan', '1e18')), label: 'plan.json' })
    const search = async (): Promise<Array<{ nodeId: string }>> => (await w.tool('treecontext_query', { query: 'wombat' }))['results'] as Array<{ nodeId: string }>
    const [hit] = await search()
    expect((await w.tool('treecontext_delete', { node_id: hit!.nodeId }))['deleted']).toBe(true)
    expect(await search()).toEqual([])
  })
})

describe('D1887: an integer past 2^53 is read rounded on every connection', () => {
  const PAST = 4611686018427387905n
  it.each([
    ['the raw opener', (p: string) => openRaw(p)],
    ['the wrapper on a path', (p: string) => openNodeSqlite(p)],
    ['the wrapper on a handle opened by hand', (p: string) => openNodeSqlite(new DatabaseSync(p))],
  ])('%s', (_name, open) => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-u37-'))
    const db = open(join(dir, 'x.db'))
    try {
      db.exec('CREATE TABLE t (a INTEGER, b BLOB)')
      const put = db.prepare('INSERT INTO t VALUES (?, ?)')
      put.run(7, new Uint8Array([1])); put.run(PAST, null)
      const read = db.prepare('SELECT a, b FROM t ORDER BY a')
      const rows = [{ a: 7, b: new Uint8Array([1]) }, { a: Number(PAST), b: null }]
      const plain = (r: unknown): unknown => ({ ...(r as object) })
      expect(read.all().map(plain)).toEqual(rows)
      expect(read.all().map(plain), 'the same statement read again').toEqual(rows)
      expect(plain(db.prepare('SELECT a, b FROM t WHERE a > 7').get())).toEqual(rows[1])
      if (!(db instanceof DatabaseSync)) {
        expect([...read.iterate()].map(plain)).toEqual(rows)
        expect(plain(read.get()), 'the next read of the statement is as it was').toEqual(rows[0])
      }
      expect(db.prepare('SELECT a FROM t WHERE a = 8').get()).toBeUndefined()
      // A write that returns such an integer has been done: never done twice.
      const again = db.prepare('INSERT INTO t VALUES (?, NULL) RETURNING a')
      expect(() => again.get(PAST)).toThrow(/too large/)
      expect(plain(db.prepare('SELECT COUNT(*) AS n FROM t').get())).toEqual({ n: 3 })
      // Any other error of a read is the read's: it is not run again.
      let runs = 0
      const handle = db instanceof DatabaseSync ? db : (db as unknown as { raw: DatabaseSync }).raw
      handle.function('fails', () => { runs++; throw new Error('its own error') })
      expect(() => db.prepare('SELECT fails()').get()).toThrow('its own error')
      expect(runs).toBe(1)
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('D1888: a moment is written as text, and one no calendar holds as unknown', () => {
  it('for any number', () => {
    // Every bit pattern is a number: a fixed walk over them, NaN among them.
    const view = new DataView(new ArrayBuffer(8))
    let x = 0x9E3779B97F4A7C15n
    for (let i = 0; i < 2000; i++) {
      x = BigInt.asUintN(64, x * 6364136223846793005n + 1442695040888963407n)
      view.setBigUint64(0, x)
      const n = i < 1000 ? view.getFloat64(0) : Number(BigInt.asIntN(64, x)) / 2 ** (i % 30)
      expect(isoMoment(n)).toBe(Math.abs(n) <= 8.64e12 ? new Date(n * 1000).toISOString() : `unknown (no calendar holds ${n} seconds)`)
    }
    expect(isoMoment(1760000000.25)).toBe('2025-10-09T08:53:20.250Z')
    expect(isoMoment(1e18)).toBe('unknown (no calendar holds 1000000000000000000 seconds)')
  })
  it('where a first message, a run\'s read, the line on a workflow\'s result or on a compaction\'s summary says it', () => {
    const words = 'unknown (no calendar holds 1000000000000000000 seconds)'
    expect(momentText(1e18)).toBe(words)
    expect(heardAt(1e18, 1760000000)).toBe(words)
    expect((runReadOf({
      run: 'r', open: { metadata: {}, createdAt: 1e18 }, openSession: 's', chain: ['s'], runFileFound: false, lanes: [], subagents: [], gaps: new Map(),
      closedAt: null, closed: false, launches: 1, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null,
    }).runRead['facts'] as Reply)['opened_at']).toBe(words)
    expect(workflowResultLine({
      journal: 'readable', run: 'r', label: null, openedBeforeClearAt: 1e18, status: null, subagents: [], workers: [], launches: 1, replayed: null, down: null, notYetKnown: 0,
    })).toContain(`, opened at ${words} before this session's /clear`)
    expect(clientKindLine('compaction-summary', 1e18)).toMatch(/^Claude Code's summary at a compaction on an unknown date;/)
    expect(clientKindLine('compaction-summary', 1760000000)).toMatch(/^Claude Code's summary at a compaction on 2025-10-09;/)
  })
})

describe('D1889: an impossible date is not the newest', () => {
  it.each(['1e18', '1e300', '1e999'])('of three entries that match a search alike, the one dated %s comes last', async (date) => {
    const w = await world()
    await w.tool('treecontext_import', { data: fileOf(entry('odd', 'wombat plan', date), entry('dated', 'wombat plan', '1760000000'), entry('older', 'wombat plan', '1750000000')), label: 'plan.json' })
    const order = async (args: Reply): Promise<string[]> => ((await w.tool('treecontext_query', { query: 'wombat', top_k: 5, ...args }))['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)
    expect(await order({})).toEqual(['dated', 'older', 'odd'])
    expect(await order({ sort_by: 'reverse_chronological' }), 'an order by time is the order of the numbers').toEqual(['odd', 'dated', 'older'])
  })

  it('nor does it move the present session out in the retention sweep', async () => {
    const w = await world({ maxSessions: 1 })
    await w.store.insert('wombat now', { metadata: { source: 'auto-capture', role: 'user', session_id: 'present' } })
    await w.store.importJson(fileOf(captured('a', '1e18', { role: 'user', session_id: 'restored' })))
    expect(w.store.retentionSweep().evicted).toBe(1)
    expect((await w.store.query('wombat', { topK: 5 })).map((r) => r.metadata?.['session_id'])).toEqual(['present'])
  })
})
