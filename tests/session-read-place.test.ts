/**
 * D1730, D1731 (beta.6 batch 1, unit u4; D1739, batch 2, unit u6): the read of a
 * session, in every state, says where the registry has it registered, in the
 * words a session's start uses, and only what the registry holds. The rows
 * are made by the registry's own writer (registerSelf), then given the
 * shape of a session with no process on record. The recorded store of
 * 0.1.0-beta.4 is read in the charter scenario of D1731.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { sessionReadOf } from '../src/session-ends.js'

interface Row { id: string; worktree: string | null; branch: string | null; toplevel: string | null; pid?: number }

const place = async (rows: Row[], check: (read: (id: string) => Record<string, unknown>, db: DatabaseSync) => void): Promise<void> => {
  const dir = mkdtempSync(join(tmpdir(), 'u4-read-'))
  const db = new DatabaseSync(join(dir, 'journal.db'))
  const { FlatStore } = await import('../src/flat-store.js')
  const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
  const { registerSelf } = await import('../src/persistence/session-registry.js')
  const store = await FlatStore.open({ database: openNodeSqlite(db) })
  try {
    for (const r of rows) {
      registerSelf(db as never, r.id, { worktree: r.worktree, branch: r.branch, cwd: '/private/dir', toplevel: r.toplevel, commonDir: null }, 10)
      db.prepare("UPDATE session_registry SET pid = ?, host = ? WHERE session_id = ? AND agent_id = ''").run(r.pid ?? null, r.pid === undefined ? null : 'host', r.id)
    }
    check((id) => sessionReadOf(db as never, id, { clientWordsMark: 'm' })!, db)
  } finally { await store.close(); if (db.isOpen) db.close(); rmSync(dir, { force: true, recursive: true }) }
}

describe('the read of a session names where it was registered, in every state (D1730, D1731, D1739)', () => {
  it('names the worktree and branch, or the main checkout, in the start\'s words, and never a path', async () => {
    await place([
      { id: 'W', worktree: 'wt1', branch: 'wt1-br', toplevel: '/private/dir' },
      { id: 'W2', worktree: 'wt2', branch: null, toplevel: '/private/dir2' },
      { id: 'M', worktree: null, branch: 'trunk', toplevel: '/private/dir' },
      { id: 'M2', worktree: null, branch: null, toplevel: '/private/dir' },
    ], (read) => {
      expect(read('W')['registered']).toBe('in the worktree "wt1" on the branch "wt1-br"')
      expect(read('W2')['registered']).toBe('in the worktree "wt2"')
      expect(read('M')['registered']).toBe('in the main checkout on the branch "trunk"')
      expect(read('M2')['registered']).toBe('in the main checkout')
      expect(JSON.stringify(read('W'))).not.toContain('/private')
    })
  })

  it('says the registry holds none where it holds no worktree, branch or top level, and invents nothing', async () => {
    await place([{ id: 'O', worktree: null, branch: null, toplevel: null }], (read) => {
      expect(read('O')['registered']).toBe('the registry holds no worktree, branch or checkout for it')
    })
  })

  it('is in the read of a session with a process on record too, whichever way it is judged (D1739)', async () => {
    await place([
      { id: 'L', worktree: 'wt1', branch: 'b', toplevel: '/private/dir', pid: process.pid },
      { id: 'N', worktree: null, branch: null, toplevel: null, pid: process.pid },
    ], (read) => {
      expect(read('L')['registered']).toBe('in the worktree "wt1" on the branch "b"')
      // Its process is another host's here, so it cannot be checked; the place is said all the same.
      expect(read('N')['registered']).toBe('the registry holds no worktree, branch or checkout for it')
    })
  })

  it('is in the read of a session ended or found gone, in the same words (D1739)', async () => {
    await place([
      { id: 'E', worktree: 'wt1', branch: 'b', toplevel: '/private/dir', pid: process.pid },
      { id: 'G', worktree: null, branch: 'trunk', toplevel: '/private/dir', pid: process.pid },
    ], (read, db) => {
      db.prepare("UPDATE session_registry SET ended = 'session-end', noticed_at = 20, noticed_by = 'x' WHERE session_id = 'E' AND agent_id = ''").run()
      db.prepare("UPDATE session_registry SET ended = 'gone', noticed_at = 20, noticed_by = 'x' WHERE session_id = 'G' AND agent_id = ''").run()
      expect(read('E')).toMatchObject({ state: 'ended', registered: 'in the worktree "wt1" on the branch "b"' })
      expect(read('G')).toMatchObject({ state: 'gone', registered: 'in the main checkout on the branch "trunk"' })
    })
  })
})
