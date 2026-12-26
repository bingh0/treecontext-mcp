/**
 * The differential check of a search's page (unit s1): every search of the
 * generated journal (tests/search-page/corpus.ts), through the query tool and
 * through the library, replies what the build before the one ranking function
 * replied. The recording beside it was made by that build
 * (`npx tsx scripts/search-page-diff.ts record-generated <file>` at the unit's
 * base) and holds, for each search, the page in short and a hash of the whole
 * reply: every hit, its order, its score, its text, its window, the adaptive
 * decision and every aside. One more record holds the query tool as a client
 * is told of it: its description, every parameter's words and every default.
 *
 * A search that differs is a change of behaviour. Re-record only with the
 * ruling that changes it, and read which pages moved.
 *
 * What this does not see: a client's real payloads (the journal is
 * hand-written), a store larger than some 700 rows, and anything a recorded
 * search of a real journal would meet that these searches do not; the same
 * script runs two builds over a copy of a real store for that.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { QueryOptions } from '../src/core/types.js'
import { buildGeneratedStore, canonical, caseKey, freezeClock, generatedCases, querySurface, recordOf, runnerOver, SURFACE_KEY, type Recorded } from './search-page/corpus.js'

const RECORDING = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'search-page', 'generated-pages.json')

const root = mkdtempSync(join(tmpdir(), 'tc-search-page-'))
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

describe('every search of the generated journal replies as it did before the one ranking function', () => {
  it('the same entries, in the same order, with the same scores, windows and asides, for every option a caller can give', async () => {
    const before = (JSON.parse(readFileSync(RECORDING, 'utf8')) as { cases: Record<string, Recorded> }).cases
    const cases = generatedCases()
    const thaw = freezeClock()
    const now = new Map<string, Recorded>()
    try {
      const g = await buildGeneratedStore(join(root, 'generated.db'))
      const runner = runnerOver(g.store, g.dbPath)
      try {
        for (const c of cases) now.set(caseKey(c), recordOf(canonical(await runner.run(c), g.ordinals)))
        now.set(SURFACE_KEY, recordOf(await querySurface(g.store)))
      } finally {
        await runner.close()
        await g.close()
      }
    } finally { thaw() }

    // The list of searches is the recording's own: none added without a record, none dropped.
    expect([...now.keys()].sort()).toEqual(Object.keys(before).sort())
    // The recording is of searches that find something, by every door.
    const pages = Object.values(before).filter((r) => r.page !== '' && r.page !== 'no page' && r.page !== 'not JSON')
    expect(pages.length).toBeGreaterThan(700)

    const differ: string[] = []
    for (const [key, was] of Object.entries(before)) {
      const is = now.get(key)!
      if (is.sha === was.sha) continue
      differ.push(is.page === was.page
        ? `${key}\n  the page is the same; the reply differs beside it (a window, a hit's text or an aside)`
        : `${key}\n  before: ${was.page}\n  now:    ${is.page}`)
    }
    expect(differ.slice(0, 12).join('\n'), `${String(differ.length)} of ${String(cases.length)} searches reply differently`).toBe('')
  }, 180_000)

  it('a program that hands the library the served rule gets the query tool\'s page, a listing by time and namespace weights included (D1919)', async () => {
    // The package's own exports, as a program reads them (the changelog's sentence, run as written).
    const { SERVED_RULE, LIBRARY_RULE } = await import('../src/index.js')
    const thaw = freezeClock()
    try {
      const g = await buildGeneratedStore(join(root, 'by-rule.db'))
      const runner = runnerOver(g.store, g.dbPath)
      try {
        // Every search of the recording made through the tool by a caller with no session: the whole store, no lane.
        const cases = generatedCases().filter((c) => c.door === 'tool' && c.caller === 'none')
        let pages = 0
        let listings = 0
        let weighed = 0
        for (const c of cases) {
          const a = c.args as Record<string, never>
          const media = a['media_filter'] as { filename?: string; extension?: string; mime_prefix?: string } | undefined
          const opts: QueryOptions = {
            rule: SERVED_RULE,
            ...(a['top_k'] !== undefined ? { topK: a['top_k'] } : {}),
            ...(a['recency_weight'] !== undefined ? { recencyWeight: a['recency_weight'] } : {}),
            ...(a['sort_by'] === 'chronological' || a['sort_by'] === 'reverse_chronological' ? { listing: a['sort_by'] } : {}),
            ...(a['adaptive'] !== undefined ? { adaptive: a['adaptive'] } : {}),
            ...(a['adaptive_max'] !== undefined ? { adaptiveMax: a['adaptive_max'] } : {}),
            ...(a['role_weights'] !== undefined ? { roleWeights: a['role_weights'] } : {}),
            ...(a['namespace_weights'] !== undefined ? { namespaceWeights: a['namespace_weights'] } : {}),
            ...(a['exclude_namespaces'] !== undefined ? { excludeNamespaces: a['exclude_namespaces'] } : {}),
            ...(a['metadata_filter'] !== undefined ? { metadataFilter: a['metadata_filter'] } : {}),
            ...(media !== undefined ? { mediaFilter: { ...(media.filename !== undefined ? { filename: media.filename } : {}), ...(media.extension !== undefined ? { extension: media.extension } : {}), ...(media.mime_prefix !== undefined ? { mimePrefix: media.mime_prefix } : {}) } } : {}),
            ...(a['time_range'] !== undefined ? { timeRange: a['time_range'] } : {}),
            ...(a['conversation_window'] !== undefined ? { conversationWindow: a['conversation_window'] } : {}),
          }
          const tool = JSON.parse(await runner.run(c)) as { results: Array<{ nodeId: string; similarity: number; window?: { before: Array<{ nodeId: string }>; after: Array<{ nodeId: string }> } }> }
          const library = await g.store.query(c.text, opts)
          const short = (hs: typeof tool.results): string => hs.map((h) => `${h.nodeId}@${String(h.similarity)}[${(h.window?.before ?? []).map((n) => n.nodeId).join(',')}|${(h.window?.after ?? []).map((n) => n.nodeId).join(',')}]`).join(' ')
          expect(short(library as never), `${c.text} ${JSON.stringify(c.args)}`).toBe(short(tool.results))
          if (tool.results.length > 0) pages++
          if (opts.listing !== undefined && tool.results.length > 1) listings++
          if (opts.namespaceWeights !== undefined && tool.results.length > 1) weighed++
        }
        expect(pages).toBeGreaterThan(80)
        expect(listings).toBeGreaterThan(5)
        expect(weighed).toBeGreaterThan(5)
        // And a program that names no rule gets the library's: no push for newer entries, a page of five, no neighbours.
        const plain = await g.store.query('csrf token mismatch')
        expect(plain).toHaveLength(LIBRARY_RULE.pageSize)
        expect(plain.every((h) => h.window === undefined)).toBe(true)
        expect(plain.map((h) => h.nodeId)).toEqual((await g.store.query('csrf token mismatch', { rule: SERVED_RULE, recencyWeight: 0, topK: 5, conversationWindow: 0 })).map((h) => h.nodeId))
        expect(plain.map((h) => h.nodeId)).not.toEqual((await g.store.query('csrf token mismatch', { rule: SERVED_RULE, topK: 5 })).map((h) => h.nodeId))
      } finally {
        await runner.close()
        await g.close()
      }
    } finally { thaw() }
  }, 180_000)
})
