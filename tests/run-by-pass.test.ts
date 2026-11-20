/**
 * The upgrade's pass over runs an earlier build recorded as "unnamed"
 * (migration 44, persistence/run-by-names.ts; D541, D548), on a store the
 * published 0.1.0-beta.4 wrote (tests/fixtures/installs/0.1.0-beta.4/
 * unnamed-runs, recorded by that build's own library, insert tool and
 * hooks):
 *  - the backup is taken before anything changes: a process killed inside
 *    the pass, after it settled a row, leaves the backup holding every run
 *    as the earlier build wrote it and the store untouched (the ladder's
 *    transaction undone whole);
 *  - the next open does the pass whole, once, keeping that backup as it
 *    lay, and says what it did once;
 *  - a run's evidence is the echo of its call read with the registry: the
 *    published build's own SessionStart registered the settled sessions
 *    after their calls, never before.
 * And this build's own doors write no "unnamed" (D516).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnNodeTs } from './helpers/cli-spawn.js'
import { TS_ROOT } from './journal/proc.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { BY_NEVER_IDENTIFIED, BY_RECORDS, WHY_LIBRARY_NAMED_NO_ONE, runByWordingOf } from '../src/run-by.js'

const FIXTURES = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs')
const OPENER = join(TS_ROOT, 'tests', 'helpers', 'store-opener.ts')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function copyOf(fixture: string): { home: string; db: string } {
  const home = mkdtempSync(join(tmpdir(), 'tc-run-by-pass-'))
  dirs.push(home)
  const db = join(home, 'treecontext.db')
  copyFileSync(join(FIXTURES, fixture, 'treecontext.db'), db)
  return { home, db }
}

const rows = (db: string): Array<{ run: string; by: string | null; src: string | null; content: string }> => {
  const raw = new DatabaseSync(db, { readOnly: true })
  try {
    return raw.prepare(`SELECT json_extract(metadata_json, '$.run') AS run,
        COALESCE(json_extract(metadata_json, '$.opened_by'), json_extract(metadata_json, '$.closed_by')) AS by,
        json_extract(metadata_json, '$._by_src') AS src, CAST(content AS TEXT) AS content
      FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') ORDER BY created_at, rowid`).all() as never
  } finally { raw.close() }
}
const version = (db: string): number => {
  const raw = new DatabaseSync(db, { readOnly: true })
  try { return (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version } finally { raw.close() }
}
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
const passLines = (stderr: string): string[] => stderr.split('\n').filter((l) => l.includes('an earlier version recorded with no name'))

describe('the upgrade\'s pass over runs recorded "unnamed" (D541, D548)', () => {
  it('a kill inside the pass leaves the backup as the earlier build wrote it and the store untouched; the next open does it whole, once', () => {
    const { home, db } = copyOf('runs-7-named-5')
    const before = rows(db)
    expect(before.filter((r) => r.by === 'unnamed')).toHaveLength(14)
    const killed = spawnNodeTs(OPENER, [db, '--die-in-run-by-pass'], { home })
    expect(killed.status, killed.stderr).toBeNull()
    const backup = `${db}.pre-migration-v37.bak`
    expect(existsSync(backup)).toBe(true)
    expect(rows(backup)).toEqual(before)
    // Undone whole: the store is at the earlier build's schema, every row as it was.
    expect(version(db)).toBe(37)
    expect(rows(db)).toEqual(before)
    const bak = sha(backup)

    const t0 = Date.now()
    const first = spawnNodeTs(OPENER, [db], { home })
    const ms = Date.now() - t0
    expect(first.status, first.stderr).toBe(0)
    expect(passLines(first.stderr)).toHaveLength(1)
    expect(version(db)).toBe(44)
    const after = rows(db)
    expect(after.filter((r) => r.src === BY_RECORDS).map((r) => r.by)).toEqual(Array(10).fill('main'))
    expect(after.filter((r) => r.src === BY_NEVER_IDENTIFIED).map((r) => r.by)).toEqual([null, null, null, null])
    expect(after.some((r) => r.content.includes('unnamed'))).toBe(false)
    // The backup the killed open took is kept as it lay, never overwritten.
    expect(sha(backup)).toBe(bak)
    const second = spawnNodeTs(OPENER, [db], { home })
    expect(passLines(second.stderr)).toEqual([])
    expect(rows(db)).toEqual(after)
    // The whole open, the ladder from 37 and the pass, in one process's life.
    expect(ms).toBeLessThan(30_000)
  })

  it('this build\'s library names no one "unnamed": a run opened with no one named is never identified, with why', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-run-by-lib-'))
    dirs.push(home)
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(home, 'treecontext.db'))), ownsDatabase: true })
    try {
      const o = await s.openRun({ run: 'r1' })
      const c = await s.closeRun({ run: 'r1', reason: 'done' })
      expect([o.by, c.by]).toEqual([null, null])
      const read = s.runBy('r1')
      expect(read).toEqual({
        opened_by: { state: 'never identified', reads: 'never identified', why: WHY_LIBRARY_NAMED_NO_ONE },
        closed_by: { state: 'never identified', reads: 'never identified', why: WHY_LIBRARY_NAMED_NO_ONE },
      })
    } finally { await s.close() }
    expect(rows(join(home, 'treecontext.db')).map((r) => [r.by, r.src, r.content])).toEqual([[null, BY_NEVER_IDENTIFIED, 'run r1 opened'], [null, BY_NEVER_IDENTIFIED, 'run r1 closed: done']])
  })

  it('the wording of each state', () => {
    expect(runByWordingOf({ opened_by: 'main' }, 'open')).toEqual({ state: 'named', reads: 'main', by: 'main' })
    expect(runByWordingOf({ _by_src: 'pending' }, 'open')).toEqual({ state: 'not yet known', reads: 'not yet known' })
    expect(runByWordingOf({ _by_src: 'never-identified', _by_why: 'x' }, 'close')).toEqual({ state: 'never identified', reads: 'never identified', why: 'x' })
    expect(runByWordingOf({ closed_via: 'workflow-finished', reason: 'the workflow finished' }, 'close'))
      .toEqual({ state: 'no agent named', reads: 'closed by the workflow finishing, with no agent named' })
  })
})
