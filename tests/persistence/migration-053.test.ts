/**
 * Migration 053 (D1261 read with D966 and D969): the INSERT trigger of 050
 * carries any subagent but a worker that is written under a session whose
 * conversation moved on at a /clear, an Agent-tool subagent too, as the
 * /clear's link carries one already live. The late case is a start the
 * store writes live just after the link (its hook waited on the write lock
 * while the /clear's start wrote it). A worker is never carried; a
 * workflow subagent is carried as before. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { registerSelf, registerSubagent, CARRIER_TRIGGER_DDL, type GitSelf } from '../../src/persistence/session-registry.js'
import { registerSubagentLeg, registerWorkerLeg, WORKER_AGENT_ID } from '../../src/persistence/leg-registry.js'
import { recordClearLink } from '../../src/session-ends.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { SCHEMA_HEAD } from '../../src/persistence/schema-head.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })

async function fresh(): Promise<{ path: string; raw: DatabaseSync }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-m053-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  await (await open(path)).close()
  return { path, raw: new DatabaseSync(path) }
}
const carriedOf = (raw: DatabaseSync, session: string, agent: string): unknown =>
  (raw.prepare('SELECT carried_by FROM session_registry WHERE session_id = ? AND agent_id = ?').get(session, agent) as { carried_by: unknown } | undefined)?.carried_by
/** S1 (started 1) is cleared into S2 (started 10) and its own row names S2. */
function cleared(raw: DatabaseSync): void {
  registerSelf(raw as never, 'S1', MAIN, 1)
  registerSelf(raw as never, 'S2', MAIN, 10)
  recordClearLink(raw as never, 'S2', 'S1', { met: null })
  expect(carriedOf(raw, 'S1', '')).toBe('S2')
}
/** What reaches the store after the link: an Agent-tool subagent's start
 *  written live, a briefed leg (no kind at its INSERT, 'subagent' after),
 *  a workflow subagent's start, and a worker (kind 'worker' at its INSERT). */
function late(raw: DatabaseSync): void {
  registerSubagent(raw as never, 'S1', 'g1', 'general-purpose', MAIN, 11)
  registerSubagentLeg(raw as never, { sessionId: 'S1', agentId: 'leg1', role: 'reviewer' }, { run: 'r1', key: 'review', keySrc: 'own', checkpointer: 'reviewer' }, { at: 11 })
  registerSubagent(raw as never, 'S1', 'w1', 'workflow-subagent', MAIN, 11)
  registerWorkerLeg(raw as never, {
    sessionId: 'S1', door: 'library', at: 11,
    ticket: { parent: { id: 'S1' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
    process: { pid: null, start: null, host: 'laptop' },
  })
}
function expectCarriedButWorker(raw: DatabaseSync): void {
  expect(carriedOf(raw, 'S1', 'g1')).toBe('S2')
  expect(carriedOf(raw, 'S1', 'leg1')).toBe('S2')
  expect(carriedOf(raw, 'S1', 'w1')).toBe('S2')
  expect(raw.prepare('SELECT kind FROM session_registry WHERE session_id = ? AND agent_id = ?').get('S1', WORKER_AGENT_ID)).toEqual({ kind: 'worker' })
  expect(carriedOf(raw, 'S1', WORKER_AGENT_ID)).toBeNull()
}

describe('migration 053: any subagent but a worker written after a /clear\'s link goes with the line (D1261, D966, D969)', () => {
  it('053 is in this build\'s ladder, and the hooks\' head says the ladder\'s head', () => {
    expect(maxSupportedVersion).toBeGreaterThanOrEqual(53)
    expect(SCHEMA_HEAD).toBe(maxSupportedVersion)
  })

  it('a fresh store: an Agent-tool subagent and a briefed leg registered live after the link are carried to S2, a workflow subagent as before, a worker never', async () => {
    const { raw } = await fresh()
    try {
      cleared(raw)
      late(raw)
      expectCarriedButWorker(raw)
    } finally { raw.close() }
  })

  it('under a session whose mark gave way (life after its link), an Agent-tool subagent stays its own', async () => {
    const { raw } = await fresh()
    try {
      cleared(raw)
      raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('S1', 'assistant', 'a reply', 50, 1, 0, 50)").run()
      expect(carriedOf(raw, 'S1', '')).toBeNull()
      registerSubagent(raw as never, 'S1', 'g2', 'general-purpose', MAIN, 51)
      expect(carriedOf(raw, 'S1', 'g2')).toBeNull()
    } finally { raw.close() }
  })

  it('a store at 52 with 050\'s trigger, which left an Agent-tool subagent under the old session, takes the new one at the upgrade, behind its copy', async () => {
    const { path, raw } = await fresh()
    try {
      raw.exec('DROP TRIGGER trg_session_registry_carried')
      raw.exec(CARRIER_TRIGGER_DDL[1]!)
      raw.exec('PRAGMA user_version = 52')
      cleared(raw)
      // 050's shape: the Agent tool's start is not carried, a workflow's is.
      registerSubagent(raw as never, 'S1', 'g0', 'general-purpose', MAIN, 11)
      registerSubagent(raw as never, 'S1', 'w0', 'workflow-subagent', MAIN, 11)
      expect(carriedOf(raw, 'S1', 'g0')).toBeNull()
      expect(carriedOf(raw, 'S1', 'w0')).toBe('S2')
    } finally { raw.close() }
    await (await open(path)).close()
    expect(existsSync(`${path}.pre-migration-v52.bak`)).toBe(true)
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 54 })
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_session_registry_%' ORDER BY name").all().map((r) => ({ ...r })))
        .toEqual([{ name: 'trg_session_registry_carried' }, { name: 'trg_session_registry_placed' }])
      // No row is rewritten: what 050's trigger left stays as it was.
      expect(carriedOf(db, 'S1', 'g0')).toBeNull()
      expect(carriedOf(db, 'S1', 'w0')).toBe('S2')
      late(db)
      expectCarriedButWorker(db)
    } finally { db.close() }
  })
})
