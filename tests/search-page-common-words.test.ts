/**
 * The words a search sets aside as too common (D54), at the two numbers the
 * table holds for them (`RankingRule.commonWords`, D1915): the fewest rows a
 * store must hold, and the share of its rows a word must pass. Each number is
 * held at its own edge: a store of 255 rows against one of 256, and a word
 * that 128 of 256 rows hold against one that 129 hold.
 *
 * What shows it: the search's words are joined by OR, so a row that holds
 * only the common word matches while the word is kept and does not once it is
 * set aside. A search of the common word and one rare word then fills its
 * page (kept) or holds the one rare row (set aside).
 *
 * The rows are hand-written through the library.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { LIBRARY_RULE, SERVED_RULE, type RankingRule } from '../src/search-page.js'

const defers: Array<() => Promise<void> | void> = []
afterEach(async () => { for (const d of defers.splice(0).reverse()) await d() })

const T0 = 1_800_000_000
const SEARCH = 'plenty rarebird'

/** A store of `total` rows: the first `common` hold "plenty", the last holds "rarebird" and not "plenty". */
async function storeOf(total: number, common: number): Promise<{ s: FlatStore; raw: DatabaseSync; add: (text: string) => Promise<void> }> {
  const root = mkdtempSync(join(tmpdir(), 'tc-common-'))
  const raw = new DatabaseSync(join(root, 'treecontext.db'))
  const s = await FlatStore.open({ database: openNodeSqlite(raw), ownsDatabase: false, retentionInterval: 1_000_000 })
  defers.push(async () => { await s.close(); raw.close(); rmSync(root, { recursive: true, force: true }) })
  let n = 0
  const add = async (text: string): Promise<void> => {
    // A session a row and a word of its own, so no two rows are one to the dedup.
    await s.insert(`${text} unit${String(n)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: `s${String(n)}` }, createdAt: T0 + n })
    n++
  }
  expect(common).toBeLessThan(total)
  for (let i = 0; i < total - 1; i++) await add(i < common ? 'plenty of ordinary talk' : 'some other ordinary talk')
  await add('the rarebird was seen once')
  return { s, raw, add }
}

const rowsOf = (raw: DatabaseSync): number => Number((raw.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c)
const holding = (raw: DatabaseSync, word: string): number =>
  Number((raw.prepare('SELECT COUNT(*) AS c FROM nodes_fts WHERE nodes_fts MATCH ?').get(`"${word}"`) as { c: number }).c)

/** How many rows the search's page holds, of a page of five. */
async function pageOf(s: FlatStore, rule?: RankingRule): Promise<number> {
  const hits = await s.query(SEARCH, rule === undefined ? { topK: 5 } : { topK: 5, rule })
  // The rare row is on every page, first: a word set aside never costs the row a kept word finds.
  expect(hits[0]!.content).toContain('rarebird')
  return hits.length
}

describe('the fewest rows a store must hold before a word is set aside: 256 (D54, `commonWords.minRows`)', () => {
  it('a store of 255 rows keeps a word most of its rows hold; the same store one row larger sets it aside', async () => {
    const { s, raw, add } = await storeOf(255, 200)
    expect(rowsOf(raw)).toBe(255)
    expect(holding(raw, 'plenty')).toBe(200)
    // Kept: the rows that hold only the common word fill the page.
    expect(await pageOf(s)).toBe(5)
    expect(await pageOf(s, SERVED_RULE)).toBe(5)
    await add('some other ordinary talk')
    expect(rowsOf(raw)).toBe(256)
    // Set aside: the one row that holds the rare word is the page.
    expect(await pageOf(s)).toBe(1)
    expect(await pageOf(s, SERVED_RULE)).toBe(1)
  })

  it('a rule that names another floor is searched by it: the store reads the rule it is handed', async () => {
    const { s, raw } = await storeOf(40, 30)
    expect(rowsOf(raw)).toBe(40)
    expect(await pageOf(s)).toBe(5)
    expect(await pageOf(s, { ...LIBRARY_RULE, commonWords: { minRows: 40, share: 0.5 } })).toBe(1)
    expect(await pageOf(s, { ...LIBRARY_RULE, commonWords: { minRows: 41, share: 0.5 } })).toBe(5)
    // And another share: three rows in four hold the word, so a share of 0.8 keeps it.
    expect(await pageOf(s, { ...LIBRARY_RULE, commonWords: { minRows: 40, share: 0.8 } })).toBe(5)
  })
})

describe('the share of the rows a word must pass: more than half (D54, `commonWords.share`)', () => {
  it('a word that exactly half of 256 rows hold is kept; one more row holding it and it is set aside', async () => {
    const half = await storeOf(256, 128)
    expect([rowsOf(half.raw), holding(half.raw, 'plenty')]).toEqual([256, 128])
    expect(await pageOf(half.s)).toBe(5)
    const more = await storeOf(256, 129)
    expect([rowsOf(more.raw), holding(more.raw, 'plenty')]).toEqual([256, 129])
    expect(await pageOf(more.s)).toBe(1)
  })
})
