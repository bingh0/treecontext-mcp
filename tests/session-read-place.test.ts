/**
 * D1730, D1731 (beta.6 batch 1, unit u4): the read of a session with no
 * client process on record says where the registry has it registered, in the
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

const place = async (rows: Row[], check: (read: (id: string) => Record<string, unknown>) => void): Promise<void> => {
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
    check((id) => sessionReadOf(db as never, id, { clientWordsMark: 'm' })!)
  } finally { await store.close(); if (db.isOpen) db.close(); rmSync(dir, { force: true, recursive: true }) }
}

describe('the read of a session with no client process on record names where it was registered (D1730, D1731)', () => {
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

  it('is added to the read of a session with no process on record only: one judged by its process reads as before', async () => {
    await place([{ id: 'L', worktree: 'wt1', branch: 'b', toplevel: '/private/dir', pid: process.pid }], (read) => {
      expect(read('L')).not.toHaveProperty('registered')
    })
  })
})
