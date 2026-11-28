/**
 * D1363: the line legPointerFor tells beside a leg's return when the store
 * holds no summary row of it, over each state its registration can be in
 * (review6-return.md N-5: two of the three lines were read by no test).
 * Each state is made by the product's own functions on a migrated store:
 *  - live, nothing handed back: "has not stopped yet", the row not written;
 *  - live, its hand-back held (recordReply): the row, these words, written
 *    at its stop;
 *  - stopped (retireSubagent) with no summary row: it left none;
 *  - settled with no stop (settleSubagent, `ended` set, `stopped_at` null):
 *    it left none, never "has not stopped yet" (a leg settled is not going).
 * The line names no row id in any of them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent, retireSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { registerSubagentLeg } from '../src/persistence/leg-registry.js'
import { recordReply, settleSubagent } from '../src/subagent-endings.js'
import { legPointerFor } from '../src/hooks/post-tool-door.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** A migrated store holding one briefed builder leg, live, of run r1, key
 *  "build", with no summary row; `state` then puts its registration in one
 *  of the states. Returns the line told beside its return. */
async function lineFor(state: (db: DatabaseSync) => void): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-legptr-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  await s.close()
  const db = new DatabaseSync(path)
  try {
    registerSelf(db as never, 'S1', MAIN, 100)
    registerSubagent(db as never, 'S1', 'a-builder', 'builder', MAIN, 110)
    registerSubagentLeg(db as never, { sessionId: 'S1', agentId: 'a-builder', role: 'builder' }, { run: 'r1', key: 'build', keySrc: 'own', checkpointer: 'builder' }, { at: 110 })
    state(db)
    const reg = db.prepare("SELECT stopped_at, ended, reply FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get()
    expect(reg, 'the leg has no registration').toBeDefined()
  } finally { db.close() }
  return legPointerFor(path, 'S1', 'a-builder')
}

const AT = 'writer "builder", run "r1", key "build"'
const WHO = 'the builder leg of the run "r1" (agent a-builder)'
const LEFT_NONE = `treecontext: ${WHO} left no summary row in the store; its key lookup says how it ended.`

describe('D1363: the line beside a leg\'s return with no summary row, by its registration\'s state', () => {
  it('a leg that has not stopped and handed back nothing: its summary row is not written yet', async () => {
    const line = await lineFor(() => {})
    expect(line).toBe(`treecontext: ${WHO} has not stopped yet and its summary row is not written yet (${AT}).`)
  })

  it('a leg that handed back and has not stopped: the row, these words, is written at its stop', async () => {
    const line = await lineFor((db) => {
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { tool: 'SubagentHandback', text: 'the build is done', cut: null }, 120)).toBe(true)
    })
    expect(line).toBe(`treecontext: ${WHO} handed back this report before its own stop: its summary row, these words, is not written yet; it is written at its stop (${AT}); fetch it then with treecontext_export.`)
  })

  it('a leg that stopped and left no summary row: it left none, its key lookup saying how it ended', async () => {
    const line = await lineFor((db) => { expect(retireSubagent(db as never, 'S1', 'a-builder', 130)).toBe(true) })
    expect(line).toBe(LEFT_NONE)
  })

  it('a leg settled with no stop of its own: it left none, never "has not stopped yet"', async () => {
    const line = await lineFor((db) => {
      expect(settleSubagent(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { at: 130, by: 'test' })).toBe(true)
      const r = db.prepare("SELECT stopped_at, ended FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get() as { stopped_at: number | null; ended: string | null }
      expect(r.stopped_at).toBeNull()
      expect(r.ended).not.toBeNull()
    })
    expect(line).toBe(LEFT_NONE)
  })
})
