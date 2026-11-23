/**
 * A home whose filesystem locks nothing (some network mounts) or whose
 * record another command holds past the wait (D976): SQLite answers
 * "database is locked" (SQLITE_BUSY, measured with fcntl's locks failing
 * ENOLCK under node 24's SQLite). The record then reads as unknown for
 * every client, and every surface says it could not be LOCKED or written,
 * never that it could not be read.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { redirectHome } from '../helpers/home.js'

vi.mock('node:sqlite', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:sqlite')>()
  class DatabaseSync {
    constructor() { throw Object.assign(new Error('database is locked'), { errcode: 5, code: 'ERR_SQLITE_ERROR' }) }
  }
  return { ...real, DatabaseSync }
})

const { approvalsChoice } = await import('../../src/server/tool-approvals.js')
const { installStateLocked, installStateUnreadable, readInstallState, repairInstallState, updateInstallState } = await import('../../src/server/install-state.js')

const homes: string[] = []
const restores: Array<() => void> = []
afterEach(() => {
  for (const restore of restores.splice(0)) restore()
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true })
})

describe('a record that cannot be locked', () => {
  test('reads as unknown for every client, said as locked, and an update fails saying so', () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-install-locked-'))
    homes.push(home)
    mkdirSync(join(home, '.treecontext'))
    writeFileSync(join(home, '.treecontext', 'install-state.db'), '')
    restores.push(redirectHome(home))
    expect(Object.keys(readInstallState().toolApprovals?.unknown ?? {}).sort()).toEqual(['agy', 'claude', 'codex'])
    expect(approvalsChoice('claude')).toMatchObject({ state: 'unknown', why: 'locked' })
    expect(installStateUnreadable()).toBe(true)
    expect(installStateLocked()).toBe(true)
    // Nothing is moved aside on a lock's account.
    expect(repairInstallState()).toBeNull()
    expect(() => updateInstallState(() => false)).toThrow(/could not be locked or written .*this filesystem does not lock files/)
  })
})
