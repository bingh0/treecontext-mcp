/**
 * A record another connection really holds locked (D976), beside the mock of
 * install-state-locked.test.ts, which makes the DatabaseSync constructor throw
 * "database is locked". Real SQLite never fails the open for a lock: it fails
 * the FIRST STATEMENT that needs one, after the busy timeout. A build that
 * said that failure as "unreadable" (so doctor and repair treated a locked
 * record as a corrupt one) would pass the mock and fails here.
 *
 * The real EXCLUSIVE lock is a second connection (BEGIN EXCLUSIVE, the
 * rollback journal the record uses). The record's own busy timeout is 10 s
 * per surface; the only change here is that node:sqlite's constructor, called
 * by the product's own code with its own options, has its `timeout` cut to a
 * few hundred ms (a subclass of the real class), so each surface meets the
 * lock at its first statement in a fraction of a second, not 10 s.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { redirectHome } from '../helpers/home.js'
import { recordPath, writeRecord } from '../helpers/install-record.js'

vi.mock('node:sqlite', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:sqlite')>()
  class DatabaseSync extends real.DatabaseSync {
    constructor(...args: [string, { timeout?: number }?]) {
      if (args[1]?.timeout !== undefined) args[1] = { ...args[1], timeout: 300 }
      super(...(args as [string]))
    }
  }
  return { ...real, DatabaseSync }
})

const { DatabaseSync } = await import('node:sqlite')
const { approvalsChoice } = await import('../../src/server/tool-approvals.js')
const { installStateLocked, installStateUnreadable, readInstallState, repairInstallState, updateInstallState } = await import('../../src/server/install-state.js')

const homes: string[] = []
afterEach(() => { for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true }) })

describe('a record another connection holds locked, for real', () => {
  test('reads as unknown for every client, said as locked, nothing moved aside, and an update fails saying so', () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-install-locked-real-'))
    homes.push(home)
    const restore = redirectHome(home)
    writeRecord(home, { toolApprovals: { off: { claude: { at: 'x', how: 'config' } } } })
    writeFileSync(join(home, '.treecontext', 'install-state.made'), 'made\n')
    const holder = new DatabaseSync(recordPath(home))
    holder.exec('BEGIN EXCLUSIVE')
    try {
      expect(Object.keys(readInstallState().toolApprovals?.unknown ?? {}).sort()).toEqual(['agy', 'claude', 'codex'])
      expect(approvalsChoice('claude')).toMatchObject({ state: 'unknown', why: 'locked' })
      expect(installStateUnreadable()).toBe(true)
      expect(installStateLocked()).toBe(true)
      expect(repairInstallState()).toBeNull()
      expect(() => updateInstallState(() => false)).toThrow(/could not be locked or written/)
    } finally {
      try { holder.exec('ROLLBACK') } catch { /* gone */ }
      holder.close()
      restore()
    }
  }, 30_000)
})
