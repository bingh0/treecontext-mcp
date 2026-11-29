/**
 * Migration 052 (R-12 of the second outside review; D969 read with D988):
 * the two triggers that clear an earlier session's mark at a sign of its
 * own life after its /clear's link clear it only for an event whose moment
 * is later than the start of the latest successor linked from that session.
 * An event from before the link (replayed after an outage or the upgrade's
 * window, delayed on the write lock, restored from an archive) is no life
 * after it, whatever order the store wrote it in. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { registerSelf, registerSubagent, LIFE_CLEARS_MARK_DDL, type GitSelf } from '../../src/persistence/session-registry.js'
import { recordClearLink, markStartedAgain } from '../../src/session-ends.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })

async function fresh(): Promise<{ path: string; raw: DatabaseSync }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-m052-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  await (await open(path)).close()
  return { path, raw: new DatabaseSync(path) }
}
const markOf = (raw: DatabaseSync, session: string): unknown =>
  (raw.prepare("SELECT carried_by FROM session_registry WHERE session_id = ? AND agent_id = ''").get(session) as { carried_by: unknown }).carried_by
const staged = (raw: DatabaseSync, session: string, at: number): void => {
  raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES (?, 'assistant', 'a reply', ?, 1, 0, ?)").run(session, at, at)
}
const held = (raw: DatabaseSync, session: string, at: number): void => {
  raw.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', ?, ?, ?)").run(session, JSON.stringify({ session_id: session, reason: 'other' }), at)
}
/** S1 (started 1) runs a workflow lane; a /clear continues it in S2 (started 10). */
function cleared(raw: DatabaseSync): void {
  registerSelf(raw as never, 'S1', MAIN, 1)
  registerSubagent(raw as never, 'S1', 'A', 'workflow-subagent', MAIN, 3)
  registerSelf(raw as never, 'S2', MAIN, 10)
  recordClearLink(raw as never, 'S2', 'S1', { met: null })
  expect(markOf(raw, 'S1')).toBe('S2')
}

describe('migration 052: the mark gives way only to life after the link (R-12, D969, D988)', () => {
  it('this build is at 52 or above (053 is the rung after it)', () => { expect(maxSupportedVersion).toBeGreaterThanOrEqual(52) })

  for (const [name, write] of [['staged', staged], ['held beside the store', held]] as const) {
    it(`an event of the earlier session's main agent ${name}, from before the successor started, leaves the mark; one after it clears it`, async () => {
      const { raw } = await fresh()
      try {
        cleared(raw)
        write(raw, 'S1', 9)
        expect(markOf(raw, 'S1')).toBe('S2')
        write(raw, 'S1', 50)
        expect(markOf(raw, 'S1')).toBeNull()
      } finally { raw.close() }
    })
  }

  it('the start compared is the latest successor linked from the session, never the holder\'s: an event between S2\'s start and S3\'s (S2 cleared on into S3) clears S1\'s mark', async () => {
    const { raw } = await fresh()
    try {
      cleared(raw)
      registerSelf(raw as never, 'S3', MAIN, 30)
      recordClearLink(raw as never, 'S3', 'S2', { met: null })
      expect(markOf(raw, 'S1')).toBe('S3')
      staged(raw, 'S1', 20)
      expect(markOf(raw, 'S1')).toBeNull()
    } finally { raw.close() }
  })

  it('an earlier session cleared twice: an event between its two successors\' starts is from before its latest link and leaves the mark', async () => {
    const { raw } = await fresh()
    try {
      cleared(raw)
      markStartedAgain(raw as never, 'S1', 20, 'resume')
      registerSelf(raw as never, 'S4', MAIN, 40)
      recordClearLink(raw as never, 'S4', 'S1', { met: null })
      expect(markOf(raw, 'S1')).toBe('S4')
      staged(raw, 'S1', 30)
      expect(markOf(raw, 'S1')).toBe('S4')
      staged(raw, 'S1', 45)
      expect(markOf(raw, 'S1')).toBeNull()
    } finally { raw.close() }
  })

  it('a store at 51 with migration 050\'s triggers takes the guarded ones at the upgrade', async () => {
    const { path, raw } = await fresh()
    try {
      raw.exec('DROP TRIGGER trg_staging_main_life; DROP TRIGGER trg_held_events_main_life')
      for (const ddl of LIFE_CLEARS_MARK_DDL) raw.exec(ddl)
      raw.exec('PRAGMA user_version = 51')
      cleared(raw)
      staged(raw, 'S1', 9)
      expect(markOf(raw, 'S1')).toBeNull()
      raw.prepare("UPDATE session_registry SET carried_by = 'S2' WHERE session_id = 'S1' AND agent_id = ''").run()
    } finally { raw.close() }
    await (await open(path)).close()
    expect(existsSync(`${path}.pre-migration-v51.bak`)).toBe(true)
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 53 })
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%main_life' ORDER BY name").all().map((r) => ({ ...r })))
        .toEqual([{ name: 'trg_held_events_main_life' }, { name: 'trg_staging_main_life' }])
      staged(db, 'S1', 9)
      held(db, 'S1', 9)
      expect(markOf(db, 'S1')).toBe('S2')
      staged(db, 'S1', 50)
      expect(markOf(db, 'S1')).toBeNull()
    } finally { db.close() }
  })
})
