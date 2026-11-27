/**
 * scripts/mutation-check.mjs selects rows by what a row depends on: its
 * source file, its target test, and the step and harness files the target
 * imports. A changed steps file must select its own feature's rows and no
 * other feature's; a changed harness file the steps import selects the rows
 * of the shards that use it. (Round 1: three reviewers found that a unit
 * changing only step files selected nothing.)
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { targetDependencies } from '../scripts/mutation-deps.mjs'

const select = (...changed: string[]): string[] =>
  execFileSync('node', ['scripts/mutation-check.mjs', '--list', '--all', '--changed-files', changed.join(',')], { encoding: 'utf8' })
    .split('\n').filter((l) => l.startsWith('  ')).map((l) => l.trim().split('  ->  ')[1] ?? '')

const rows = readdirSync('tests/mutants').filter((f) => f.endsWith('.json'))
  .flatMap((f) => JSON.parse(readFileSync(`tests/mutants/${f}`, 'utf8')) as { name: string; test: string }[])
const shardRows = (feature: string) => rows.filter((r) => r.test === `tests/journal/shards/${feature}.test.ts`).length
const designRows = (file: string) => rows.filter((r) => r.test === file).length

describe('mutation-check selection by dependency', () => {
  it('a charter shard depends on its steps, its harness, and the harness its steps import', () => {
    const deps = targetDependencies('tests/journal/shards/journal-workflows.test.ts')
    expect(deps).toContain('tests/journal/steps/journal-workflows.steps.ts')
    expect(deps).toContain('tests/journal/shard.ts')
    expect(deps).toContain('tests/journal/standins.ts')
    expect(deps).not.toContain('tests/journal/steps/journal-forks.steps.ts')
  })

  it('a changed steps file selects its feature\'s rows and no other feature\'s', () => {
    expect(shardRows('journal-workflows')).toBeGreaterThan(0)
    const picked = select('tests/journal/steps/journal-workflows.steps.ts')
    expect(picked.length).toBeGreaterThanOrEqual(shardRows('journal-workflows'))
    expect(picked.filter((t) => t.startsWith('tests/journal/shards/journal-workflows.test.ts')).length).toBe(shardRows('journal-workflows'))
    for (const t of picked) expect(t).not.toMatch(/shards\/journal-(?!workflows\.test)/)
  })

  it('a design-tier target depends on its steps', () => {
    expect(targetDependencies('tests/features-design/backup-lifecycle.test.ts')).toContain('tests/steps/backup-lifecycle.steps.ts')
    const picked = select('tests/steps/backup-lifecycle.steps.ts')
    expect(picked.filter((t) => t.startsWith('tests/features-design/backup-lifecycle.test.ts')).length).toBe(designRows('tests/features-design/backup-lifecycle.test.ts'))
    for (const t of picked) expect(t).not.toContain('journal-workflows')
  })

  it('a changed harness file selects the shards whose steps import it, not unrelated tests', () => {
    const picked = select('tests/journal/world.ts')
    expect(picked.some((t) => t.startsWith('tests/journal/shards/journal-workflows.test.ts'))).toBe(true)
    expect(picked.some((t) => t.startsWith('tests/session-ends.test.ts'))).toBe(false)
  })

  it('a file no row depends on selects nothing', () => {
    expect(select('tests/journal/steps/no-such-feature.steps.ts')).toEqual([])
  })
})
