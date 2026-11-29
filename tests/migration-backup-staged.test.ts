/**
 * Round 9 (fx19-sessions, D1561), from the gate-2 probe of area B-sessions (the first gate's A-1 fix,
 * D1160 to D1162).
 *
 * D1162 keeps an earlier copy where it "holds what the store holds": the
 * number of `nodes` rows, the highest rowid and the newest `updated_at`.
 * A captured event that waits in `staging` (a hook's write, with no server
 * draining) is in none of the three. The first gate's own sequence 2, with
 * the write between the attempts made by a HOOK (a staged prompt), not by
 * a beta.4 server's drain.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { redirectHome } from './helpers/home.js'

const home = mkdtempSync(join(tmpdir(), 'tc-gate2-home-'))
const restoreHome = redirectHome(home)
const dirs: string[] = [home]
afterAll(() => { restoreHome(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) })

const FIXTURE = fileURLToPath(new URL('./fixtures/installs/0.1.0-beta.4/unnamed-runs/runs-7-named-5/treecontext.db', import.meta.url))
const STAGED = 'a prompt a hook staged between the two attempts'
const stagedIn = (path: string): number => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return (db.prepare('SELECT COUNT(*) AS c FROM staging WHERE content = ?').get(STAGED) as { c: number }).c } finally { db.close() }
}

describe('gate 2 B: the copy kept by D1162 and an event staged since', () => {
  it('a first attempt takes its copy and meets a busy store; a hook stages a prompt; the next attempt migrates: a copy beside the store holds the staged prompt', async () => {
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const { Persistence } = await import('../src/persistence/store.js')
    const { StoreBusyError } = await import('../src/errors/index.js')
    const { listMigrationBackups } = await import('../src/persistence/backup-verdict.js')
    const dir = mkdtempSync(join(tmpdir(), 'tc-gate2-kept-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    copyFileSync(FIXTURE, path)
    const backup = `${path}.pre-migration-v37.bak`

    const holder = new DatabaseSync(path)
    holder.exec('PRAGMA journal_mode = WAL')
    holder.exec('BEGIN IMMEDIATE')
    let db = openNodeSqlite(path, { timeoutMs: 300 })
    expect(() => Persistence.openLexical(db, { migrate: true })).toThrow(StoreBusyError)
    db.close()
    holder.exec('ROLLBACK')
    holder.close()
    expect(existsSync(backup)).toBe(true)

    // A hook's write at schema 37: one staged prompt, no server draining.
    const hook = new DatabaseSync(path)
    hook.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority) VALUES ('cc-later', 'user', ?, 1795200000, 1)").run(STAGED)
    hook.close()
    expect(stagedIn(path)).toBe(1)

    db = openNodeSqlite(path)
    Persistence.openLexical(db, { migrate: true })
    db.close()
    const beside = readdirSync(dir).filter((f) => f.includes('pre-migration'))
    const listed = listMigrationBackups(dir).map((b) => ({ file: b.fileName, verdict: b.verdict }))
    console.log('[gate 2 B backup] beside the store:', JSON.stringify(beside), 'listed:', JSON.stringify(listed), 'the kept copy holds the staged prompt:', stagedIn(backup) === 1)
    const copies = beside.filter((f) => f.endsWith('.bak') || f.includes('.bak.earlier-')).map((f) => join(dir, f))
    expect(copies.some((c) => stagedIn(c) === 1), 'no copy beside the store holds the event the store held staged when it was migrated').toBe(true)
  })
})

describe('D1561: the staged count stays equal and the highest row moves', () => {
  it('a copy taken with two staged prompts is not kept when, between the attempts, the first is gone and a newer one is staged: the newer one is in a copy beside the store', async () => {
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const { Persistence } = await import('../src/persistence/store.js')
    const { StoreBusyError } = await import('../src/errors/index.js')
    const dir = mkdtempSync(join(tmpdir(), 'tc-d1561-count-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    copyFileSync(FIXTURE, path)
    const backup = `${path}.pre-migration-v37.bak`
    const stage = (content: string): void => {
      const hook = new DatabaseSync(path)
      hook.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority) VALUES ('cc-later', 'user', ?, 1795200000, 1)").run(content)
      hook.close()
    }
    stage('first staged prompt')
    stage('second staged prompt')

    const holder = new DatabaseSync(path)
    holder.exec('PRAGMA journal_mode = WAL')
    holder.exec('BEGIN IMMEDIATE')
    let db = openNodeSqlite(path, { timeoutMs: 300 })
    expect(() => Persistence.openLexical(db, { migrate: true })).toThrow(StoreBusyError)
    db.close()
    holder.exec('ROLLBACK')
    holder.close()
    expect(existsSync(backup)).toBe(true)

    // A drain folded the first prompt away and a hook staged another: the same number of staged rows, a higher highest row.
    const mid = new DatabaseSync(path)
    mid.prepare('DELETE FROM staging WHERE content = ?').run('first staged prompt')
    mid.close()
    stage(STAGED)
    const counts = new DatabaseSync(path, { readOnly: true })
    const before = counts.prepare('SELECT COUNT(*) AS n, MAX(rowid) AS r FROM staging').get() as { n: number; r: number }
    counts.close()
    const copyCounts = new DatabaseSync(backup, { readOnly: true })
    const copied = copyCounts.prepare('SELECT COUNT(*) AS n, MAX(rowid) AS r FROM staging').get() as { n: number; r: number }
    copyCounts.close()
    expect(before.n, 'the staged count is equal').toBe(copied.n)
    expect(before.r, 'the highest row moved').toBeGreaterThan(copied.r)

    db = openNodeSqlite(path)
    Persistence.openLexical(db, { migrate: true })
    db.close()
    const copies = readdirSync(dir).filter((f) => f.endsWith('.bak') || f.includes('.bak.earlier-')).map((f) => join(dir, f))
    expect(copies.some((c) => stagedIn(c) === 1), 'no copy beside the store holds the newer staged prompt').toBe(true)
  })
})
