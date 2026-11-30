/**
 * The call-echo sign's comparison (D1350, review6-insert N1): a row stamped
 * at the call by its own record (`_writer_src: 'call'`) is confirmed by an
 * echo that names the same agent and signed by one that names another, and
 * agents are compared by id alone, never by the writer's name. A record and
 * an echo of a main thread started with `--agent` both carry a type and no
 * id: they agree whatever name the heal gives that type. Two subagents of
 * one type carry one writer name and two ids: they disagree whatever the
 * name. Called at the heal's own level (`healWriterFromEcho`), since no
 * recording holds a main thread's insert with a type and no id, nor an echo
 * that names another subagent of the record's own type.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, type GitSelf } from '../src/persistence/session-registry.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
/** The stores storeWithSelf() opens, closed before the folders go: Windows
 *  will not remove a database file a store still holds open. */
const stores: FlatStore[] = []
afterEach(async () => {
  for (const s of stores.splice(0)) await s.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function storeWithSelf(): Promise<FlatStore> {
  const d = mkdtempSync(join(tmpdir(), 'tc-heal-call-echo-')); dirs.push(d)
  const path = join(d, 'treecontext.db')
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
  stores.push(s)
  const db = new DatabaseSync(path)
  try { registerSelf(db, 's1', MAIN, 100) } finally { db.close() }
  return s
}

describe('the call-echo sign compares agents by id', () => {
  it('a record and an echo of a main thread started with --agent (a type, no id) agree', async () => {
    const s = await storeWithSelf()
    const row = await s.insert('a note of the main thread', { metadata: { _cc_session_id: 's1', _writer: 'main', _writer_src: 'call' } })
    const r = s.store.healWriterFromEcho({ nodeId: row.nodeId, echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated: false, agentId: null, agentType: 'reviewer' })
    // The heal names the thread by its type, a name other than the record's
    // "main": the writer name differs, the agent (none) is the same.
    expect(r.callAgreed).toBe(true)
  })

  it('an echo that names another subagent of the record\'s own type disagrees', async () => {
    const s = await storeWithSelf()
    const row = await s.insert('a note of a subagent', { metadata: { _cc_session_id: 's1', _writer: 'reviewer', _writer_src: 'call', _writer_agent_id: 'a1' } })
    const r = s.store.healWriterFromEcho({ nodeId: row.nodeId, echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated: false, agentId: 'a2', agentType: 'reviewer' })
    expect(r.callAgreed).toBe(false)
  })

  it('an echo that names the record\'s own subagent agrees', async () => {
    const s = await storeWithSelf()
    const row = await s.insert('a note of a subagent too', { metadata: { _cc_session_id: 's1', _writer: 'reviewer', _writer_src: 'call', _writer_agent_id: 'a1' } })
    const r = s.store.healWriterFromEcho({ nodeId: row.nodeId, echoSessionId: 's1', echoTs: Date.now() / 1000, deduplicated: false, agentId: 'a1', agentType: 'reviewer' })
    expect(r.callAgreed).toBe(true)
  })
})
