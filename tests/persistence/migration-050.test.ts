/**
 * Migration 050 (D966, D967, D968): who holds open work across a /clear is
 * stored at the link. On a store at 49 with /clear lines already open, each
 * link is carried once, in the order of its successor's start: what the
 * earlier session had begun by its successor's start goes to the
 * successor; what it began after goes only where the two sessions recorded
 * the same client process (it was not started again elsewhere). Nothing
 * that a resumed earlier session began in another process is ever settled
 * by its successor's end.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { registerSubagent } from '../../src/persistence/session-registry.js'
import { actOnSessionEnd, noticeGoneSessions } from '../../src/session-ends.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
const where = { cwd: '/x', toplevel: null, commonDir: null, branch: null, worktree: null }

describe('migration 050: the carrier of an open /clear line, carried once at the upgrade (D968)', () => {
  it('carries what the earlier session began by its successor\'s start, and more only where both recorded one client process; the ends that follow settle by it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-m050-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    await (await open(path)).close()
    // The state a build at 49 left: three /clear lines, linked with no carrier.
    const raw = new DatabaseSync(path)
    try {
      const self = (id: string, at: number, pid: number | null): void => {
        raw.prepare("INSERT INTO session_registry(session_id, agent_id, started_at, host, pid, proc_start) VALUES (?, '', ?, ?, ?, ?)").run(id, at, pid === null ? null : 'host', pid, pid === null ? null : 1)
      }
      const link = (to: string, from: string): void => { raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`session_chain:${to}`, JSON.stringify(from)) }
      const launch = (task: string, session: string, at: number): void => { raw.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, `run-${task}`, session, at) }
      // S: one process throughout (S2 continues S1 in it); S1's late launch at 12.
      self('S1', 1, 702); launch('s_pre', 'S1', 5); registerSubagent(raw as never, 'S1', 'w1', 'workflow-subagent', where, 6)
      self('S2', 10, 702); link('S2', 'S1'); launch('s_late', 'S1', 12)
      // B: B1 resumed in another process (801 -> 803) after B2 began in 802.
      self('B1', 1, 803); launch('b_pre', 'B1', 5)
      self('B2', 10, 802); link('B2', 'B1'); launch('b_post', 'B1', 20)
      // C: sessions from before beta.5, no process recorded.
      self('C1', 1, null); launch('c_pre', 'C1', 5)
      self('C2', 10, null); link('C2', 'C1'); launch('c_post', 'C1', 20)
      for (const ix of ['idx_workflow_launches_open', 'idx_workflow_launches_carried', 'idx_session_registry_live', 'idx_session_registry_carried', 'idx_session_registry_watched']) raw.exec(`DROP INDEX ${ix}`)
      for (const t of ['trg_workflow_launches_carried', 'trg_session_registry_carried', 'trg_session_registry_placed', 'trg_staging_main_life', 'trg_held_events_main_life']) raw.exec(`DROP TRIGGER ${t}`)
      raw.exec('ALTER TABLE workflow_launches DROP COLUMN carried_by')
      raw.exec('ALTER TABLE session_registry DROP COLUMN carried_by')
      raw.exec('ALTER TABLE session_registry DROP COLUMN proc_from')
      raw.exec('ALTER TABLE workflow_launches DROP COLUMN list_seen_at')
      raw.exec('PRAGMA user_version = 49')
    } finally { raw.close() }

    await (await open(path)).close()
    expect(existsSync(`${path}.pre-migration-v49.bak`)).toBe(true)
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 54 })
      const carriers = Object.fromEntries((db.prepare('SELECT task_id, carried_by FROM workflow_launches ORDER BY task_id').all() as Array<{ task_id: string; carried_by: string | null }>).map((r) => [r.task_id, r.carried_by]))
      expect(carriers).toEqual({ s_pre: 'S2', s_late: 'S2', b_pre: 'B2', b_post: null, c_pre: 'C2', c_post: null })
      expect(db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ session_id: 'S1', carried_by: 'S2' })
      const open = (): string[] => (db.prepare('SELECT task_id FROM workflow_launches WHERE ended_at IS NULL AND unlisted_at IS NULL ORDER BY task_id').all() as Array<{ task_id: string }>).map((r) => r.task_id)
      const exit = (id: string, at: number): void => actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: at })
      exit('S2', 30); exit('B2', 30); exit('C2', 30)
      // The resumed B1 (803) and the old C1 keep what they began after.
      expect(open()).toEqual(['b_post', 'c_post'])
      expect(db.prepare("SELECT ended FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ ended: 'no-stop' })
      // B1's own process gone: its own work only.
      const probe = { host: () => 'host', exists: (p: number) => p !== 803, startMoment: () => 1 }
      expect(noticeGoneSessions(db as never, { session: 'S9', at: 40, probe }).gone).toEqual(['B1'])
      expect(open()).toEqual(['c_post'])
    } finally { db.close() }
  })
  it('a store the build of schema 49 really wrote (tests/fixtures/installs/schema-49/open-clear-lines): the same carriers, and the earlier session of one process marked as moved on, so its later work is carried at its write', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-m050-at49-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    copyFileSync(join(process.cwd(), 'tests/fixtures/installs/schema-49/open-clear-lines/treecontext.db'), path)
    const before = new DatabaseSync(path)
    try { expect(before.prepare('PRAGMA user_version').get()).toEqual({ user_version: 49 }) } finally { before.close() }
    await (await open(path)).close()
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 54 })
      // The schema's shape after the ladder: the stamping and the clearing
      // are done by these triggers (D969); a later rung that drops one fails here.
      expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('workflow_launches', 'session_registry', 'staging', 'held_events') ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name))
        .toEqual(['trg_held_events_main_life', 'trg_session_registry_carried', 'trg_session_registry_placed', 'trg_staging_main_life', 'trg_workflow_launches_carried'])
      expect((db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_workflow_launches_open', 'idx_workflow_launches_carried', 'idx_session_registry_live', 'idx_session_registry_carried', 'idx_session_registry_watched') ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name))
        .toEqual(['idx_session_registry_carried', 'idx_session_registry_live', 'idx_session_registry_watched', 'idx_workflow_launches_carried', 'idx_workflow_launches_open'])
      const carriers = Object.fromEntries((db.prepare('SELECT task_id, carried_by FROM workflow_launches ORDER BY task_id').all() as Array<{ task_id: string; carried_by: string | null }>).map((r) => [r.task_id, r.carried_by]))
      expect(carriers).toEqual({ s_pre: 'S2', s_late: 'S2', b_pre: 'B2', b_post: null, c_pre: 'C2', c_post: null })
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ carried_by: 'S2' })
      const selves = Object.fromEntries((db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = '' ORDER BY session_id").all() as Array<{ session_id: string; carried_by: string | null }>).map((r) => [r.session_id, r.carried_by]))
      expect(selves).toEqual({ B1: null, B2: null, C1: null, C2: null, S1: 'S2', S2: null })
      db.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('s_after', 'run-s_after', 'S1', 13)").run()
      expect(db.prepare("SELECT carried_by FROM workflow_launches WHERE task_id = 's_after'").get()).toEqual({ carried_by: 'S2' })
      for (const id of ['S2', 'B2', 'C2']) actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: 30 })
      expect((db.prepare('SELECT task_id FROM workflow_launches WHERE ended_at IS NULL AND unlisted_at IS NULL ORDER BY task_id').all() as Array<{ task_id: string }>).map((r) => r.task_id)).toEqual(['b_post', 'c_post'])
    } finally { db.close() }
  })
})

describe('migration 050: each /clear line carried in the order of its links (C F-6, N F-13; D1067)', () => {
  /** A store at 49 (the carrier's columns, indexes and triggers taken off)
   *  holding what `fill` writes; then upgraded by the ladder. */
  const at49 = async (fill: (raw: DatabaseSync) => void): Promise<DatabaseSync> => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-m050-line-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    await (await open(path)).close()
    const raw = new DatabaseSync(path)
    try {
      for (const ix of ['idx_workflow_launches_open', 'idx_workflow_launches_carried', 'idx_session_registry_live', 'idx_session_registry_carried', 'idx_session_registry_watched']) raw.exec(`DROP INDEX ${ix}`)
      for (const t of ['trg_workflow_launches_carried', 'trg_session_registry_carried', 'trg_session_registry_placed', 'trg_staging_main_life', 'trg_held_events_main_life']) raw.exec(`DROP TRIGGER ${t}`)
      raw.exec('ALTER TABLE workflow_launches DROP COLUMN carried_by')
      raw.exec('ALTER TABLE session_registry DROP COLUMN carried_by')
      raw.exec('ALTER TABLE session_registry DROP COLUMN proc_from')
      raw.exec('ALTER TABLE workflow_launches DROP COLUMN list_seen_at')
      fill(raw)
      raw.exec('PRAGMA user_version = 49')
    } finally { raw.close() }
    await (await open(path)).close()
    const db = new DatabaseSync(path)
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 54 })
    return db
  }
  const self = (raw: DatabaseSync, id: string, at: number): void => { raw.prepare("INSERT INTO session_registry(session_id, agent_id, started_at) VALUES (?, '', ?)").run(id, at) }
  const link = (raw: DatabaseSync, to: string, from: string): void => { raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`session_chain:${to}`, JSON.stringify(from)) }
  const launch = (raw: DatabaseSync, task: string, session: string, at: number): void => { raw.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, `run-${task}`, session, at) }
  const carrierOf = (db: DatabaseSync, task: string): unknown => (db.prepare('SELECT carried_by FROM workflow_launches WHERE task_id = ?').get(task) as { carried_by: string | null }).carried_by
  const openTasks = (db: DatabaseSync): string[] => (db.prepare('SELECT task_id FROM workflow_launches WHERE ended_at IS NULL AND unlisted_at IS NULL ORDER BY task_id').all() as Array<{ task_id: string }>).map((r) => r.task_id)
  const exit = (db: DatabaseSync, id: string, at: number): void => actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: at })

  it('C F-6, an unregistered hop: S1 cleared to S2, whose registration never landed, cleared to S3: S1\'s open work is carried through S2 to S3, as the live link carries it, and S3\'s exit settles it', async () => {
    const db = await at49((raw) => {
      self(raw, 'S1', 10); launch(raw, 't1', 'S1', 10.5); registerSubagent(raw as never, 'S1', 'a1', 'workflow-subagent', where, 11)
      link(raw, 'S2', 'S1')
      self(raw, 'S3', 30); link(raw, 'S3', 'S2')
    })
    try {
      expect(carrierOf(db, 't1')).toBe('S3')
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ carried_by: 'S3' })
      exit(db, 'S3', 40)
      expect(openTasks(db)).toEqual([])
      expect(db.prepare("SELECT ended FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ ended: 'no-stop' })
    } finally { db.close() }
  })

  it('C F-6, the live link it matches: through the session-start hook\'s writer, S1\'s open work is carried through the unregistered S2 to S3', async () => {
    const { registerSelf, lineHolderOf } = await import('../../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../../src/session-ends.js')
    const dir = mkdtempSync(join(tmpdir(), 'tc-m050-live-'))
    dirs.push(dir)
    const path = join(dir, 'treecontext.db')
    await (await open(path)).close()
    const db = new DatabaseSync(path)
    try {
      registerSelf(db as never, 'S1', where, 10); launch(db, 't1', 'S1', 10.5); registerSubagent(db as never, 'S1', 'a1', 'workflow-subagent', where, 11)
      recordClearLink(db as never, 'S2', 'S1')
      registerSelf(db as never, 'S3', where, 30)
      recordClearLink(db as never, 'S3', 'S2')
      expect(carrierOf(db, 't1')).toBe('S3')
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ carried_by: 'S3' })
      expect(lineHolderOf(db as never, 'S1')).toBe('S3')
    } finally { db.close() }
  })

  it('C F-6, the hops in the order of the line: S1 -> S2 -> S3 (unregistered) -> S4: S1\'s work reaches S4, though a start-ordered pass meets the unregistered hop first', async () => {
    const db = await at49((raw) => {
      self(raw, 'S1', 1); launch(raw, 't1', 'S1', 5)
      self(raw, 'S2', 10); link(raw, 'S2', 'S1')
      link(raw, 'S3', 'S2')
      self(raw, 'S4', 40); link(raw, 'S4', 'S3')
    })
    try {
      expect(carrierOf(db, 't1')).toBe('S4')
      exit(db, 'S4', 50)
      expect(openTasks(db)).toEqual([])
    } finally { db.close() }
  })

  it('N F-13, a clock stepped back between two /clears: S1 (100) -> S2 (140) -> S3 (130): S1\'s work reaches S3, the line\'s holder', async () => {
    const db = await at49((raw) => {
      self(raw, 'S1', 100); launch(raw, 't1', 'S1', 105)
      self(raw, 'S2', 140); link(raw, 'S2', 'S1')
      self(raw, 'S3', 130); link(raw, 'S3', 'S2')
    })
    try {
      expect(carrierOf(db, 't1')).toBe('S3')
    } finally { db.close() }
  })

  it('C F-6, two successors of one session: S1 cleared to S2 (20), resumed, cleared again to S3 (50), no process recorded: S1\'s work from before the first /clear goes to S2, its work between the two to S3', async () => {
    const db = await at49((raw) => {
      self(raw, 'S1', 10); launch(raw, 't-early', 'S1', 15)
      self(raw, 'S2', 20); link(raw, 'S2', 'S1')
      launch(raw, 't-mid', 'S1', 30)
      self(raw, 'S3', 50); link(raw, 'S3', 'S1')
    })
    try {
      expect(carrierOf(db, 't-early')).toBe('S2')
      expect(carrierOf(db, 't-mid')).toBe('S3')
    } finally { db.close() }
  })
})
