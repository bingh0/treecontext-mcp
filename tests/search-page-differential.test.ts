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
})
