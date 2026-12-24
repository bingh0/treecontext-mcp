/**
 * Every row of the mutation table (tests/mutants/*.json) still applies: its
 * `find` text is in its source file exactly once, which is what
 * scripts/mutation-check.mjs needs before it will mutate (it counts
 * `source.split(find).length - 1` and calls any other count stale), and its
 * source file and its target test exist. A row that no longer applies stops
 * the full table of a release at that row; this reads files only and says
 * so in the run that made the row stale.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

interface Row { name: string; file: string; find: string; test: string }

describe('the mutation table', () => {
  it('has no stale row', () => {
    const files = readdirSync('tests/mutants').filter((f) => f.endsWith('.json')).sort()
    const rows = files.flatMap((f) => (JSON.parse(readFileSync(`tests/mutants/${f}`, 'utf8')) as Row[]).map((r) => ({ ...r, from: f })))
    expect(rows.length).toBeGreaterThan(0)
    const sources = new Map<string, string | null>()
    const read = (path: string): string | null => {
      if (!sources.has(path)) sources.set(path, existsSync(path) ? readFileSync(path, 'utf8') : null)
      return sources.get(path)!
    }
    const stale = rows.flatMap((r) => {
      const at = `${r.from} :: ${r.name}`
      const source = read(r.file)
      if (source === null) return [`${at}: ${r.file} does not exist`]
      if (!existsSync(r.test)) return [`${at}: its target ${r.test} does not exist`]
      const count = source.split(r.find).length - 1
      return count === 1 ? [] : [`${at}: its text is found ${count} times in ${r.file}, not once`]
    })
    expect(stale).toEqual([])
  })
})
