/**
 * A subagent's report has a weight of its own in the served rule, read from
 * the row's own marks at the search (D1916): no fifth index column, no
 * migration. This file holds that reading against the three things it must
 * equal:
 *  - today's score, where the report's weight equals an agent's prose (the
 *    served rule): the plain four-weight bm25, to the last digit;
 *  - the score a real fifth index column would give, at any weight: a second
 *    full-text table made from the same rows, the reports in a column of
 *    their own, over some 2,000 rows;
 *  - `isSummaryRow`, row by row, the insert tool's row among them (the one
 *    case the kind alone would get wrong), with the limit the SQL has.
 *
 * The rows are hand-written with the marks each door stamps; the one row of
 * the insert tool is written through the insert tool.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../src/server/server.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { indexTextFor } from '../src/persistence/index-text.js'
import { attributeColumn, columnForIndex, isSummaryRow, summaryRowSql } from '../src/persistence/fts-columns.js'
import { DOOR_SQL_IMPORT_DEPTH, toolsDoorSql, isToolsDoorRow } from '../src/persistence/capture-marks.js'
import { scoreParams, scoreSql } from '../src/persistence/fts.js'
import { ValidationError } from '../src/errors/index.js'
import { LIBRARY_RULE, SERVED_RULE, type RankingRule } from '../src/search-page.js'
import { ftsSearch } from './helpers/fts-search.js'
import { rawOutranking } from './helpers/mature-journal.js'

const defers: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const d of defers.splice(0).reverse()) await d() })

const T0 = 1_800_000_000
const WORDS = ['csrf', 'token', 'mismatch', 'login', 'form', 'cookie', 'retention', 'valve', 'archive', 'doctor', 'table', 'report', 'review', 'lane']

function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296 }
}

async function open(): Promise<{ s: FlatStore; raw: DatabaseSync; path: string }> {
  const root = mkdtempSync(join(tmpdir(), 'tc-weights-'))
  const path = join(root, 'treecontext.db')
  const raw = new DatabaseSync(path)
  const s = await FlatStore.open({ database: openNodeSqlite(raw), ownsDatabase: false })
  defers.push(async () => { await s.close(); raw.close(); rmSync(root, { recursive: true, force: true }) })
  return { s, raw, path }
}

/** Every fourth row a report as the drain writes a SubagentStop's, the rest a turn, a reply, a tool call or a note. */
async function fill(s: FlatStore, n: number): Promise<void> {
  const rnd = seeded(7)
  for (let i = 0; i < n; i++) {
    const text = `${Array.from({ length: 3 + Math.floor(rnd() * 12) }, () => WORDS[Math.floor(rnd() * WORDS.length)]!).join(' ')} w${String(i)}`
    const k = i % 8
    const metadata: Record<string, unknown> = k === 0 || k === 4 ? { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _writer: 'Explore', _writer_src: 'hook', _writer_agent_id: `a${String(i % 5)}` }
      : k === 1 ? { source: 'auto-capture', role: 'user' }
        : k === 2 || k === 5 ? { source: 'auto-capture', role: 'assistant' }
          : k === 3 || k === 6 ? { source: 'auto-capture', role: 'assistant', tool_name: 'Bash' }
            : { type: 'note' }
    await s.insert(text, { metadata: { ...metadata, session_id: `s${String(i % 7)}` }, createdAt: T0 - i, ...(metadata['source'] === 'auto-capture' ? { sourceLabel: 'auto-capture' } : {}) })
  }
}

/** A second full-text table over the same rows, the reports in a fifth column of their own. */
function fifthColumn(raw: DatabaseSync): void {
  raw.exec("CREATE VIRTUAL TABLE five_fts USING fts5(user_text, assistant_text, tool_text, note_text, summary_text, content='', tokenize='unicode61 remove_diacritics 2')")
  const put = raw.prepare('INSERT INTO five_fts(rowid, user_text, assistant_text, tool_text, note_text, summary_text) VALUES (?, ?, ?, ?, ?, ?)')
  const rows = raw.prepare('SELECT rowid, content, metadata_json, index_col FROM nodes').all() as Array<{ rowid: number; content: string | Uint8Array; metadata_json: string; index_col: number }>
  for (const r of rows) {
    const meta = JSON.parse(r.metadata_json) as Record<string, unknown>
    const text = indexTextFor(decodeContent(r.content), meta)
    const col = isSummaryRow(meta) ? 4 : ['user_text', 'assistant_text', 'tool_text', 'note_text'].indexOf(columnForIndex(r.index_col))
    put.run(r.rowid, ...[0, 1, 2, 3, 4].map((c) => (c === col ? text : '')))
  }
}

const QUERIES = ['csrf token mismatch', 'report review lane', 'retention valve archive doctor table', 'cookie', 'login form w17 w400 w1203']
const match = (q: string): string => q.split(' ').map((t) => `"${t}"`).join(' OR ')

describe('a report\'s weight is read from the row, and is the score a fifth index column would give (D1916)', () => {
  it('over 2,000 rows, at the served weight and at others, every matching row scores as it does in a table that has the column', async () => {
    const { s, raw } = await open()
    await fill(s, 2000)
    fifthColumn(raw)
    const summaries = Number((raw.prepare("SELECT COUNT(*) AS c FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'").get() as { c: number }).c)
    expect(summaries).toBe(500)
    let compared = 0
    let ofSummaries = 0
    for (const summary of [SERVED_RULE.weights.summary, 0.5, 1, 0]) {
      const rule: RankingRule = { ...LIBRARY_RULE, weights: { ...LIBRARY_RULE.weights, summary } }
      const w = rule.weights
      for (const q of QUERIES) {
        const five = new Map((raw.prepare(
          'SELECT n.node_id AS id, -bm25(five_fts, ?, ?, ?, ?, ?) AS score FROM five_fts JOIN nodes n ON n.rowid = five_fts.rowid WHERE five_fts MATCH ?',
        ).all(w.user, w.assistant, w.tool, w.note, w.summary, match(q)) as Array<{ id: string; score: number }>).map((r) => [r.id, r.score]))
        expect(five.size).toBeGreaterThan(50)
        // Through the search itself: every match, with the rule that names the weight.
        const hits = await s.query(q, { topK: 5000, rule })
        expect(hits.length).toBe(five.size)
        for (const h of hits) {
          expect(h.similarity, `${q} at ${String(summary)}: ${h.nodeId}`).toBe(five.get(h.nodeId))
          compared++
          if (h.metadata?.['kind'] === 'subagent-summary') ofSummaries++
        }
      }
    }
    expect(compared).toBeGreaterThan(8000)
    expect(ofSummaries).toBeGreaterThan(1500)
  }, 120_000)

  it('at the served rule the score is today\'s: the plain bm25 of the four columns, digit for digit', async () => {
    const { s, raw } = await open()
    await fill(s, 400)
    // The four weights of the four columns, as the search bound them before a report had a number of its own.
    const TODAY = SERVED_RULE.weights
    expect(TODAY.summary).toBe(TODAY.assistant)
    for (const q of QUERIES) {
      const plain = new Map((raw.prepare(
        'SELECT n.node_id AS id, -bm25(nodes_fts, ?, ?, ?, ?) AS score FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid WHERE nodes_fts MATCH ?',
      ).all(TODAY.user, TODAY.assistant, TODAY.tool, TODAY.note, match(q)) as Array<{ id: string; score: number }>).map((r) => [r.id, r.score]))
      for (const rule of [SERVED_RULE, LIBRARY_RULE]) {
        const hits = await s.query(q, { topK: 5000, rule, recencyWeight: 0, conversationWindow: 0 })
        expect(hits.length).toBe(plain.size)
        for (const h of hits) expect(h.similarity).toBe(plain.get(h.nodeId))
      }
    }
  }, 60_000)

  it('a rule that weighs a report more lifts the reports and moves no other row\'s score', async () => {
    const { s } = await open()
    await fill(s, 400)
    const q = 'report review lane csrf'
    const today = new Map((await s.query(q, { topK: 5000 })).map((h) => [h.nodeId, h]))
    const lifted = await s.query(q, { topK: 5000, rule: { ...LIBRARY_RULE, weights: { ...LIBRARY_RULE.weights, summary: 0.5 } } })
    let reports = 0
    for (const h of lifted) {
      const was = today.get(h.nodeId)!.similarity
      if (h.metadata?.['kind'] === 'subagent-summary') { expect(h.similarity).toBeGreaterThan(was); reports++ } else expect(h.similarity).toBe(was)
    }
    expect(reports).toBeGreaterThan(20)
    // And so they rise: the places the reports hold add up to less.
    const places = (hs: Array<{ metadata: Record<string, unknown> | null }>): number => hs.reduce((sum, h, i) => sum + (h.metadata?.['kind'] === 'subagent-summary' ? i : 0), 0)
    expect(places(lifted)).toBeLessThan(places([...today.values()]))
  }, 60_000)

  it('a call that weighs an agent\'s prose weighs the reports with it, whatever the rule gives a report', () => {
    const w = { ...SERVED_RULE.weights, summary: 0.5 }
    // user; the prose column's for a row of another column, for a report, for any other; tool; note
    expect(scoreParams(undefined, w)).toEqual([1, 0.25, 0.5, 0.25, 0.1, 1])
    expect(scoreParams({ assistant: 0 }, w)).toEqual([1, 0, 0, 0, 0.1, 1])
    expect(scoreParams({ assistant: 2, tool: 3 }, w)).toEqual([1, 2, 2, 2, 3, 1])
    expect(scoreParams({ user: 0.5 }, w)).toEqual([0.5, 0.25, 0.5, 0.25, 0.1, 1])
    expect(() => scoreParams({ tool: 11 }, w)).toThrow(/between 0 and 10/)
    // As many placeholders as weights.
    expect(scoreSql('n.').split('?').length - 1).toBe(scoreParams(undefined, w).length)
  })
})

describe('the tests\' own helpers read the score the search reads, never a bm25 call of their own', () => {
  it('`ftsSearch` gives every match the search\'s score under the same weights, a report at its own', async () => {
    const { s, raw } = await open()
    await fill(s, 400)
    let reports = 0
    for (const summary of [SERVED_RULE.weights.summary, 0.5, 1]) {
      const rule: RankingRule = { ...LIBRARY_RULE, weights: { ...LIBRARY_RULE.weights, summary } }
      for (const word of ['cookie', 'report', 'lane']) {
        const searched = new Map((await s.query(word, { topK: 5000, rule })).map((h) => [h.nodeId, h]))
        const helped = ftsSearch(openNodeSqlite(raw), word, 5000, undefined, rule.weights)
        expect(helped.length).toBe(searched.size)
        expect(helped.length).toBeGreaterThan(40)
        for (const h of helped) {
          expect(h.score, `${word} at ${String(summary)}: ${h.nodeId}`).toBe(searched.get(h.nodeId)!.similarity)
          if (searched.get(h.nodeId)!.metadata?.['kind'] === 'subagent-summary') reports++
        }
        // A call's weights are laid over the rule's as the search lays them.
        const weighed = new Map((await s.query(word, { topK: 5000, rule, roleWeights: { assistant: 2, tool: 0 } })).map((h) => [h.nodeId, h.similarity]))
        for (const h of ftsSearch(openNodeSqlite(raw), word, 5000, { assistant: 2, tool: 0 }, rule.weights)) expect(h.score).toBe(weighed.get(h.nodeId))
      }
    }
    expect(reports).toBeGreaterThan(100)
  }, 60_000)

  it('`rawOutranking` scores a row, and counts the rows above it, as the search does at the served weights', async () => {
    const { s, path } = await open()
    await fill(s, 400)
    const words = ['report', 'review', 'lane']
    const page = await s.query(words.join(' '), { topK: 5000, rule: SERVED_RULE, recencyWeight: 0, conversationWindow: 0 })
    expect(page.length).toBeGreaterThan(100)
    for (const at of [0, 7, 60, page.length - 1]) {
      const hit = page[at]!
      const read = rawOutranking(path, words, hit.nodeId)
      expect(read.matching).toBe(page.length)
      expect(read.score).toBe(hit.similarity)
      expect(read.better).toBe(page.filter((h) => h.similarity > hit.similarity).length)
    }
  }, 60_000)

  it('no file of the tests, the benches or the scripts writes a bm25 call over the journal\'s index, but this one, which holds the search\'s score against it', () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..')
    const call = ['bm25(', 'nodes_fts'].join('')
    const files = ['tests', 'bench', 'scripts'].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|mts|mjs|js)$/.test(f) && !f.split(sep).includes('node_modules'))
      .map((f) => join(dir, f)))
    expect(files.length).toBeGreaterThan(500)
    const writers = files.filter((f) => readFileSync(join(root, f), 'utf8').includes(call)).map((f) => f.split(sep).join('/'))
    expect(writers).toEqual(['tests/search-page-weights.test.ts'])
  })
})

describe('a rule\'s weights get the check a call\'s weights get (FG-8, D1919)', () => {
  const ruleWith = (over: Record<string, unknown>): RankingRule => ({ ...LIBRARY_RULE, weights: { ...LIBRARY_RULE.weights, ...over } as RankingRule['weights'] })

  it('a weight out of range, or one that is no number, is refused before any SQL runs, by its name; the call\'s own check is the same', async () => {
    const { s } = await open()
    await s.insert('the gasket amber quokka', { metadata: { type: 'note' } })
    const refused: Array<[string, unknown]> = [
      ['user', 50], ['note', -5], ['summary', Number.NaN], ['assistant', 10.5], ['tool', Number.POSITIVE_INFINITY], ['summary', -0.01],
      ['tool', undefined], ['user', '1'], ['note', null],
    ]
    for (const [key, bad] of refused) {
      const asked = s.query('gasket', { rule: ruleWith({ [key]: bad }) })
      await expect(asked, `${key}: ${String(bad)}`).rejects.toThrow(ValidationError)
      await expect(asked, `${key}: ${String(bad)}`).rejects.toThrow(new RegExp(`the rule's weight "${key}" must be a number between 0 and 10, got ${String(bad).replace('.', '\\.')}$`))
      // A search with no words reads no score, and is refused all the same, as a call's weight is.
      await expect(s.query('', { rule: ruleWith({ [key]: bad }) })).rejects.toThrow(ValidationError)
    }
    await expect(s.query('gasket', { roleWeights: { user: 50 } })).rejects.toThrow(ValidationError)
    await expect(s.query('', { roleWeights: { user: 50 } })).rejects.toThrow(ValidationError)
    // A rule with no weights at all is refused too, never read as a rule of defaults.
    await expect(s.query('gasket', { rule: { ...LIBRARY_RULE, weights: undefined } as unknown as RankingRule })).rejects.toThrow(/the rule's weight "user"/)
  })

  it('the edges of the range are served: 0 and 10, for each of the five', async () => {
    const { s } = await open()
    await s.insert('the gasket amber quokka', { metadata: { type: 'note' } })
    for (const key of ['user', 'note', 'summary', 'assistant', 'tool']) {
      for (const edge of [0, 10]) expect(await s.query('gasket', { rule: ruleWith({ [key]: edge }) }), `${key}: ${String(edge)}`).toHaveLength(1)
    }
    expect(() => scoreParams(undefined, ruleWith({ summary: 10.000001 }).weights)).toThrow(ValidationError)
    // The rule is checked whatever the call lays over it: a call's good weight does not excuse the rule's bad one.
    expect(() => scoreParams({ user: 1 }, ruleWith({ user: 50 }).weights)).toThrow(/the rule's weight "user"/)
  })
})

describe('the row\'s marks as SQL say what `isSummaryRow` says (D1916)', () => {
  const claims = (inner: Record<string, unknown>, hops: number): Record<string, unknown> =>
    (hops === 0 ? inner : { ...inner, _door: 'import', _handoff_claims: claims(inner, hops - 1) })
  const capture = { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary' }
  const rows: Array<[string, Record<string, unknown>]> = [
    ['the drain\'s capture of a SubagentStop report, no door', { ...capture, _writer: 'Explore' }],
    ['the hooks door\'s summary of a leg', { kind: 'subagent-summary', _door: 'hooks', run: 'r1' }],
    ['the ticket door\'s row of a worker\'s last output', { kind: 'subagent-summary', _door: 'ticket' }],
    ['a capture in a worker\'s lane, door hooks', { ...capture, _door: 'hooks' }],
    ['a capture through the insert tool that names the kind', { ...capture, _door: 'tools' }],
    ['an agent\'s reply, no kind', { source: 'auto-capture', role: 'assistant' }],
    ['an agent\'s reply of another kind', { source: 'auto-capture', role: 'assistant', kind: 'remarks' }],
    ['an imported report', claims({ ...capture, _writer: 'Explore' }, 1)],
    ['a report imported twice', claims({ kind: 'subagent-summary', _door: 'hooks' }, 2)],
    ['the insert tool\'s capture, imported once', claims({ ...capture, _door: 'tools' }, 1)],
    ['the insert tool\'s capture, imported twice', claims({ ...capture, _door: 'tools' }, 2)],
    [`the insert tool's capture, imported ${String(DOOR_SQL_IMPORT_DEPTH)} times`, claims({ ...capture, _door: 'tools' }, DOOR_SQL_IMPORT_DEPTH)],
    ['a report whose text names the tool\'s door in a string', { ...capture, note: 'said "_door":"tools" in passing' }],
    ['a report with the tool\'s door under another key', { ...capture, about: { _door: 'tools' } }],
  ]

  it('for every row of the prose column, by each door and through imports', async () => {
    const { raw } = await open()
    raw.exec('CREATE TEMP TABLE marks (id INTEGER PRIMARY KEY, m TEXT)')
    const put = raw.prepare('INSERT INTO marks (id, m) VALUES (?, ?)')
    rows.forEach(([, meta], i) => { put.run(i, JSON.stringify(meta)) })
    const said = new Map((raw.prepare(`SELECT id, ${summaryRowSql('m')} AS summary, ${toolsDoorSql('m')} AS tools FROM marks`).all() as Array<{ id: number; summary: number; tools: number }>).map((r) => [r.id, r]))
    let summaries = 0
    rows.forEach(([name, meta], i) => {
      // Only rows the store files in the prose column are read by the score.
      expect(attributeColumn(meta), name).toBe('assistant_text')
      expect(said.get(i)!.summary === 1, name).toBe(isSummaryRow(meta))
      expect(said.get(i)!.tools === 1, name).toBe(isToolsDoorRow(meta))
      if (isSummaryRow(meta)) summaries++
    })
    expect(summaries).toBe(8)
  })

  it('its limit: the insert tool\'s capture imported more times than the SQL follows reads as a report', async () => {
    const { raw } = await open()
    const deep = claims({ ...capture, _door: 'tools' }, DOOR_SQL_IMPORT_DEPTH + 1)
    expect(isSummaryRow(deep)).toBe(false)
    raw.exec('CREATE TEMP TABLE marks (m TEXT)')
    raw.prepare('INSERT INTO marks (m) VALUES (?)').run(JSON.stringify(deep))
    expect((raw.prepare(`SELECT ${summaryRowSql('m')} AS summary FROM marks`).get() as { summary: number }).summary).toBe(1)
  })

  it('through the search: the insert tool\'s row keeps an agent\'s prose weight where a report gets its own', async () => {
    const { s, raw } = await open()
    // Two entries of the same words: a report as the drain writes one, and a capture under the same kind
    // that carries the insert tool's door, as a store may hold one from an earlier build or an import.
    // (This build's insert tool cannot write one: it drops the kind and the capture label, next test.)
    await s.insert('the gasket amber quokka report', { metadata: { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _writer: 'Explore', _writer_agent_id: 'a1' }, sourceLabel: 'auto-capture', createdAt: T0 })
    await s.insert('the gasket amber quokka report', { metadata: { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _door: 'tools', session_id: 'other' }, sourceLabel: 'auto-capture', createdAt: T0 + 5 })
    for (let i = 0; i < 20; i++) await s.insert(`filler ${String(i)} of other words`, { metadata: { type: 'note' } })
    const marks = raw.prepare("SELECT index_col, json_extract(metadata_json, '$._door') AS door FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' ORDER BY rowid").all() as Array<{ index_col: number; door: string | null }>
    // Both sit in the prose column; only the second came through the tools' door.
    expect(marks.map((m) => ({ ...m }))).toEqual([{ index_col: 1, door: null }, { index_col: 1, door: 'tools' }])
    const page = async (summary: number): Promise<Array<{ door: unknown; score: number }>> =>
      (await s.query('gasket amber quokka', { topK: 5, rule: { ...LIBRARY_RULE, weights: { ...LIBRARY_RULE.weights, summary } } }))
        .map((h) => ({ door: h.metadata?.['_door'] ?? null, score: h.similarity }))
    const today = await page(SERVED_RULE.weights.summary)
    expect(today).toHaveLength(2)
    expect(today[0]!.score).toBe(today[1]!.score)
    const lifted = await page(1)
    expect(lifted[0]).toMatchObject({ door: null })
    expect(lifted[0]!.score).toBeGreaterThan(lifted[1]!.score)
    expect(lifted[1]).toEqual(today.find((h) => h.door === 'tools'))
  })

  it('this build\'s insert tool writes no such row: a note that names the kind keeps the note column', async () => {
    const { s, raw } = await open()
    const server = createServer(s, {})
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'weights', version: '0' })
    await server.connect(st)
    await client.connect(ct)
    defers.push(async () => { await client.close(); await server.close() })
    await client.callTool({ name: 'treecontext_insert', arguments: { content: 'the gasket amber quokka report', metadata: { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary' } } })
    const rows = raw.prepare("SELECT index_col, json_extract(metadata_json, '$._door') AS door FROM nodes").all() as Array<{ index_col: number; door: string | null }>
    expect(rows.map((r) => ({ ...r }))).toEqual([{ index_col: 3, door: 'tools' }])
  })
})
