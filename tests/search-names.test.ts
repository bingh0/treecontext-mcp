/**
 * Unit s4-the-reply-names (D1925 to D1929): what a search's reply names beside
 * its hits. First the decision itself (src/search-names.ts), over lists made
 * here; then the same through a store and the query tool, with rows composed
 * here where no recording holds the case (each says so by being here: the
 * recorded cases are the scenarios tagged with those rows). Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, registerSubagent, retireSubagent, CLIENT_SIDE_CALL_KIND, CLIENT_WRITER } from '../src/persistence/session-registry.js'
import { createServer } from '../src/server/server.js'
import { SERVED_RULE } from '../src/search-page.js'
import { ORIENTATION_QUERY } from '../src/orientation-query.js'
import { countedWords, rareAtMost, whereElse, NAMED_AT_MOST, RARE_WORD_SHARE, type EntrySeen, type Place, type WhereElse } from '../src/search-names.js'
import { IN_A_TRAIL, IN_THIS_LANE, inAnotherLane } from '../src/search-aside.js'
import { parseToolResult } from './helpers/mcp-result.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

describe('which words count (D1926)', () => {
  it('each once, whatever its case or accents; those set aside as too common and those of the orientation search apart', () => {
    expect(countedWords(['Café', 'the', 'cafe', 'Step', 'mismatch', 'MISMATCH', 'What'], ['Café', 'cafe', 'Step', 'mismatch', 'MISMATCH', 'What']))
      .toEqual({ counted: ['Café', 'mismatch'], tooCommon: ['the'], orientation: ['Step', 'What'] })
  })
  it('the orientation search has none, and every text that tells a session to make it reads the one spelling', () => {
    const words = ORIENTATION_QUERY.match(/\w+/g)!
    expect(countedWords(words, words).counted).toEqual([])
    for (const f of ['src/server/instructions.ts', 'src/server/installer.ts']) {
      const src = readFileSync(join(import.meta.dirname, '..', f), 'utf8')
      expect(src, f).not.toContain(`"${ORIENTATION_QUERY}"`)
      expect(src.match(/treecontext_query\("\$\{ORIENTATION_QUERY\}"\)/g), f).toHaveLength(2)
    }
  })
})

/** Rows by number: the words each holds, where it lies and whose lane it is. */
type Row = { holds: string; place: Place; lane?: string }
const decide = (search: string, rows: Record<number, Row>, hits: number[], entries = 1_000): WhereElse =>
  whereElse(search.split(' '), hits, entries, SERVED_RULE, {
    holding: (w) => Object.keys(rows).map(Number).filter((r) => rows[r]!.holds.split(' ').includes(w)),
    walk: (ids, place, visit) => {
      for (const r of ids) {
        if (place !== 'store' && rows[r]!.place !== place) continue
        if (visit({ rowid: r, nodeId: `n${String(r)}`, sessionKey: null, metadata: { lane: rows[r]!.lane } })) return
      }
    },
    laneKey: (e) => String(e.metadata!['lane']),
  })
const lanes = (w: WhereElse): Array<[unknown, number, number]> => w.lanes.map((l) => [l.entry.metadata!['lane'], l.held, l.entry.rowid])
const words = (w: WhereElse): Array<[string[], Place, number]> => w.words.map((x) => [x.words, x.place, x.entry.rowid])

describe('a lane is named where its best entry holds more of the words than every hit (D1925)', () => {
  it('the attack\'s case: two hits hold two words apart, a trail\'s entry holds all three', () => {
    const w = decide('csrf token mismatch', { 1: { holds: 'token', place: 'lane' }, 2: { holds: 'mismatch', place: 'lane' }, 3: { holds: 'csrf token mismatch', place: 'trails', lane: 'a17' } }, [1, 2])
    expect(lanes(w)).toEqual([['a17', 3, 3]])
    expect(w.words, 'the word no hit holds is in the entry just named').toEqual([])
  })
  it('never where it holds as many as one hit, or fewer', () => {
    const rows: Record<number, Row> = { 1: { holds: 'csrf token', place: 'lane' }, 2: { holds: 'token mismatch', place: 'trails', lane: 'a' }, 3: { holds: 'token', place: 'trails', lane: 'b' } }
    expect(lanes(decide('csrf token mismatch', rows, [1]))).toEqual([])
    // Held apart by two entries of one lane is not held by one.
    expect(lanes(decide('csrf token mismatch', { ...rows, 3: { holds: 'csrf', place: 'trails', lane: 'a' } }, [1]))).toEqual([])
  })
  it('an entry of another lane, or lower in the search\'s own, is no trail\'s', () => {
    expect(lanes(decide('csrf token', { 1: { holds: 'token', place: 'lane' }, 2: { holds: 'csrf token', place: 'store' }, 3: { holds: 'csrf token', place: 'lane' } }, [1]))).toEqual([])
  })
  it('the most words first, then the rarer, then the newest; a lane once, by its best entry; three at most, and that there are more', () => {
    const rows: Record<number, Row> = {
      1: { holds: 'token', place: 'lane' },
      2: { holds: 'csrf rare', place: 'trails', lane: 'rarer' },
      3: { holds: 'csrf token', place: 'trails', lane: 'old' },
      4: { holds: 'csrf token', place: 'trails', lane: 'new' },
      5: { holds: 'csrf token rare', place: 'trails', lane: 'most' },
      6: { holds: 'csrf token', place: 'trails', lane: 'most' },
    }
    const w = decide('csrf token rare', rows, [1])
    expect(lanes(w)).toEqual([['most', 3, 5], ['rarer', 2, 2], ['new', 2, 4]])
    expect([w.moreLanes, NAMED_AT_MOST]).toEqual([true, 3])
    delete rows[3]
    expect(decide('csrf token rare', rows, [1]).moreLanes, 'a second entry of a named lane is no other lane').toBe(false)
  })
  it('an empty page is held by no hit: one word is enough', () => {
    expect(lanes(decide('second2', { 1: { holds: 'second2', place: 'trails', lane: 'a' } }, []))).toEqual([['a', 1, 1]])
  })
})

describe('a rare word no hit holds is answered with the best entry that does (D1927)', () => {
  const hit: Row = { holds: 'login form', place: 'lane' }
  it('in the search\'s own lane first, then a trail, then the rest of the store, whichever holds more of the words', () => {
    const rows: Record<number, Row> = { 1: hit, 2: { holds: 'cookie', place: 'lane' }, 3: { holds: 'cookie login', place: 'trails', lane: 'a' }, 4: { holds: 'cookie login', place: 'store' } }
    expect(words(decide('login form cookie', rows, [1]))).toEqual([[['cookie'], 'lane', 2]])
    delete rows[2]
    expect(words(decide('login form cookie', rows, [1]))).toEqual([[['cookie'], 'trails', 3]])
    delete rows[3]
    expect(words(decide('login form cookie', rows, [1]))).toEqual([[['cookie'], 'store', 4]])
  })
  it('the entry with the most of the words, then the newest; words one entry holds are said together', () => {
    const rows: Record<number, Row> = { 1: { holds: 'login form page', place: 'lane' }, 2: { holds: 'cookie jar', place: 'lane' }, 3: { holds: 'cookie', place: 'lane' }, 4: { holds: 'cookie jar', place: 'lane' } }
    expect(words(decide('login form page cookie jar', rows, [1]))).toEqual([[['jar', 'cookie'], 'lane', 4]])
  })
  it('three entries at most, and that there are more only where another could be named', () => {
    const rows: Record<number, Row> = { 1: { holds: 'a', place: 'lane' }, 2: { holds: 'b', place: 'lane' }, 3: { holds: 'c', place: 'lane' }, 4: { holds: 'd', place: 'lane' }, 5: { holds: 'e', place: 'lane' } }
    const w = decide('a b c d e', rows, [1])
    expect([w.words.length, w.moreWords]).toEqual([3, true])
    // The walk hands over nothing for the last: a fenced row, or one a filter left out.
    const refused = whereElse('a b c d e'.split(' '), [1], 1_000, SERVED_RULE, {
      holding: (x) => Object.keys(rows).map(Number).filter((r) => rows[r]!.holds === x),
      walk: (ids, _place, visit) => { for (const r of ids) if (r !== 5 && visit({ rowid: r, nodeId: String(r), sessionKey: null, metadata: null } satisfies EntrySeen)) return },
      laneKey: () => '',
    })
    expect([refused.words.length, refused.moreWords]).toEqual([3, false])
  })
  it('not a word more than one entry in ten holds, a small store read as one of 256', () => {
    expect(RARE_WORD_SHARE).toBe(0.1)
    expect([rareAtMost(1_000, SERVED_RULE), rareAtMost(20, SERVED_RULE)]).toEqual([100, 25.6])
    const store = (n: number): Record<number, Row> => ({ 0: hit, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, { holds: 'cookie', place: 'lane' as const }])) })
    expect(decide('login form cookie', store(100), [0], 1_000).words).toHaveLength(1)
    expect(decide('login form cookie', store(101), [0], 1_000).words).toHaveLength(0)
    expect(decide('login form cookie', store(25), [0], 26).words).toHaveLength(1)
    expect(decide('login form cookie', store(26), [0], 27).words).toHaveLength(0)
  })
  it('a word nothing holds is said nowhere', () => {
    expect(decide('login form unheard', { 1: hit }, [1])).toEqual({ lanes: [], moreLanes: false, words: [], moreWords: false })
  })
})

// ── Through a store and the query tool ─────────────────────────────

const where = { cwd: '/x', toplevel: '/x', commonDir: '/x/.git', worktree: null, branch: 'main' }
/** A subagent of the session, stopped: a live one would be taken for the caller. */
const helperOf = (db: DatabaseSync): void => { registerSubagent(db as never, 'S1', 'a1', 'tester', where, 2); retireSubagent(db as never, 'S1', 'a1', 3) }
async function rig() {
  const root = mkdtempSync(join(tmpdir(), 'tc-names-'))
  const db = new DatabaseSync(join(root, 'treecontext.db'))
  const store = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  const server = createServer(store, { ccSessionId: 'S1' })
  const client = new Client({ name: 'names', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  await server.connect(st)
  await client.connect(ct)
  defers.push(async () => { await client.close(); await server.close(); await store.close(); db.close(); rmSync(root, { recursive: true, force: true }) })
  registerSelf(db as never, 'S1', where, 1)
  const own = (text: string, m: object = {}) => store.insert(text, { metadata: { session_id: 'S1', role: 'user', _writer: 'main', _writer_src: 'self', ...m } })
  const helper = (text: string, agent: string, m: object = {}) => store.insert(text, {
    metadata: { session_id: 'S1', source: 'auto-capture', role: 'tool', tool_name: 'Bash', _writer_agent_id: agent, _writer: 'tester', _writer_src: 'hook', ...m },
  })
  const query = async (args: Record<string, unknown>) => parseToolResult(await client.callTool({ name: 'treecontext_query', arguments: args })) as Record<string, unknown>
  const idOf = (text: string): string => (db.prepare('SELECT node_id AS i FROM nodes WHERE CAST(content AS TEXT) = ?').get(text) as { i: string }).i
  return { db, store, own, helper, query, idOf }
}
type Named = Array<Record<string, unknown>>
const trailsOf = (r: Record<string, unknown>): Named => (r['trails'] as { lanes: Named } | undefined)?.lanes ?? []

describe('through the query tool', () => {
  it('a lane in which no helper ever worked is told of a rare word no hit holds, and of another lane\'s entry by its id and lane alone (D1929, D1927)', async () => {
    const { db, own, store, query, idOf } = await rig()
    await own('the cookie store')
    for (let i = 0; i < 20; i++) await own(`filler number${String(i)}`)
    await own('login form wired'); await own('login form reviewed')
    registerSelf(db as never, 'S-WT', { ...where, worktree: 'wt1' }, 2)
    await store.insert('gasket drawing', { metadata: { session_id: 'S-WT', role: 'user', _writer: 'worktree:wt1', _writer_src: 'self' } })
    const r = await query({ query: 'login form cookie gasket', top_k: 2 })
    expect((r['results'] as unknown[])).toHaveLength(2)
    expect(r['words_no_hit_holds']).toEqual([
      { words: ['cookie'], best_entry: idOf('the cookie store'), lies: IN_THIS_LANE },
      { words: ['gasket'], best_entry: idOf('gasket drawing'), lies: inAnotherLane('worktree:wt1') },
    ])
    expect(JSON.stringify(r)).not.toContain('gasket drawing')
    // The same search of the whole store is given none of it (D1929), and of the hits it leaves out says nothing.
    const all = await query({ query: 'login form cookie gasket', top_k: 2, scope: 'all' })
    expect(Object.keys(all).sort()).toEqual(['fence', 'lanes_with_no_summary', 'results', 'scope'])
  })

  it('nothing named passes the fence, a filter, a namespace left out or the time range (D1615, D1917)', async () => {
    const { db, own, helper, store, query } = await rig()
    helperOf(db)
    await own('login form wired')
    await store.insert('csrf cookie login form', { metadata: { session_id: 'S1', source: 'auto-capture', role: 'assistant', kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER, _writer_agent_id: 'side' } })
    const fenced = await query({ query: 'login form csrf cookie' })
    expect([fenced['trails'], fenced['words_no_hit_holds']]).toEqual([undefined, undefined])
    await helper('csrf cookie login form', 'a1', { _namespace: 'ns-a', branch: 'b1' })
    expect(trailsOf(await query({ query: 'login form csrf cookie' })).map((l) => l['agent_id'])).toEqual(['a1'])
    for (const narrowed of [{ exclude_namespaces: ['ns-a'] }, { metadata_filter: { role: 'user' } }, { metadata_filter: { 'dotted.key': 'x' } }, { metadata_filter: { _preview_len: 5 } }, { time_range: { before: 5 } }, { media_filter: { extension: '.png' } }]) {
      const r = await query({ query: 'login form csrf cookie', ...narrowed })
      expect([r['trails'], r['words_no_hit_holds']], JSON.stringify(narrowed)).toEqual([undefined, undefined])
    }
  })

  it('the orientation search names nothing though a trail holds more of its words; the same words beside a topic count for nothing and are said once (D1926)', async () => {
    const { db, own, helper, query } = await rig()
    helperOf(db)
    await own('the gasket is next')
    await helper(`${ORIENTATION_QUERY} amber`, 'a1')
    const o = await query({ query: ORIENTATION_QUERY })
    expect(Object.keys(o).sort()).toEqual(['fence', 'lanes_with_no_summary', 'results', 'scope'])
    const t = await query({ query: `${ORIENTATION_QUERY} gasket amber` })
    expect(t['trails']).toBeUndefined()
    expect(t['words_no_hit_holds']).toMatchObject([{ words: ['amber'], lies: IN_A_TRAIL, agent_id: 'a1', type: 'tester' }])
    expect(t['words_set_aside']).toBe('Set aside, and counted in none of this: "what", "was", "I", "working", "on", "the", "next", "step" (words of the session-start search).')
  })

  it('a lane is found behind more entries than the walk reads at a time (review N3, D1925)', async () => {
    const { db, own, helper, store, query, idOf } = await rig()
    helperOf(db)
    await own('csrf wired')
    await helper('csrf cookie, the only one of a trail', 'a1')
    registerSelf(db as never, 'S-WT', { ...where, worktree: 'wt1' }, 2)
    db.exec('BEGIN')
    // As many of the words and written later, so each is walked before the trail's; none is a trail's.
    for (let i = 0; i < 510; i++) await store.insert(`csrf cookie elsewhere${String(i)}`, { metadata: { session_id: 'S-WT', role: 'user', _writer: 'worktree:wt1', _writer_src: 'self' } })
    // Or both words would be set aside as too common.
    for (let i = 0; i < 600; i++) await own(`filler number${String(i)}`)
    db.exec('COMMIT')
    const r = await query({ query: 'csrf cookie' })
    expect(r['results'] as unknown[]).toHaveLength(1)
    expect(trailsOf(r)).toMatchObject([{ agent_id: 'a1', best_entry: idOf('csrf cookie, the only one of a trail'), holds: '2 of the 2 words' }])
  })

  it('an underscore standing alone is no word: it is counted in no number (review, D1926)', async () => {
    const { db, own, helper, query } = await rig()
    helperOf(db)
    await own('csrf wired')
    await helper('csrf token', 'a1')
    expect(trailsOf(await query({ query: 'csrf _ token __' })).map((l) => l['holds'])).toEqual(['2 of the 2 words'])
  })

  it('a search of a named run by a subagent carries nothing beside its hits, by the session\'s own agent the count line alone (D590, D1929)', async () => {
    const { db, store, helper, query } = await rig()
    store.openWorkflowRun({ sessionId: 'S1', launch: { run: 'r7', taskId: 't1', label: null, transcriptDir: null }, at: 2, agentId: null, agentType: null, launchCallId: 'c1', sessionTranscript: null })
    helperOf(db)
    await helper('csrf token', 'a1')
    expect(Object.keys(await query({ query: 'csrf token', run: 'r7' })).sort()).toEqual(['fence', 'lanes_with_no_summary', 'results', 'scope'])
    // Live and alone: the caller is that subagent.
    registerSubagent(db as never, 'S1', 'a2', 'tester', where, 4)
    expect(Object.keys(await query({ query: 'csrf token', run: 'r7' })).sort()).toEqual(['fence', 'results', 'scope'])
  })

  it('a word set aside as too common is said as that, beside a name and at no other time (D54, D1926)', async () => {
    const { db, own, helper, query } = await rig()
    helperOf(db)
    db.exec('BEGIN')
    for (let i = 0; i < 300; i++) await own(`filler common number${String(i)}`)
    db.exec('COMMIT')
    await own('gasket common')
    await helper('amber gasket', 'a1')
    const r = await query({ query: 'common gasket amber' })
    expect(trailsOf(r)).toMatchObject([{ agent_id: 'a1', holds: '2 of the 2 words' }])
    expect(r['words_set_aside']).toBe('Set aside, and counted in none of this: "common" (too common in this store).')
    expect((await query({ query: 'common gasket' }))['words_set_aside']).toBeUndefined()
  })
})
