import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { updateInstallState } from '../../src/server/install-state.js'
import { removeIfHolding } from '../../src/server/lock-file.js'
import { redirectHome } from '../helpers/home.js'

// The install record's lock under the interleaving that lost updates in a
// full-suite run (6 processes over a planted stale lock: 26 items of 30,
// every process exiting 0). Two waiters both judge the same lock stale; the
// first removes it and takes a fresh lock; the second, which read the stale
// one a moment before, must not then remove the fresh one. The moment
// between the second waiter's last read of the stale lock and its removal is
// staged here through fs.readFileSync, so the interleaving is forced, never
// left to the scheduler.

const hook = vi.hoisted(() => ({ read: null as null | ((path: string, out: string) => void) }))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readFileSync = ((...args: Parameters<typeof real.readFileSync>) => {
    const out = real.readFileSync(...args)
    if (hook.read && typeof args[0] === 'string' && typeof out === 'string') hook.read(args[0], out)
    return out
  }) as typeof real.readFileSync
  return { ...real, readFileSync }
})

const cleanup: (() => void)[] = []
afterEach(() => {
  hook.read = null
  for (const undo of cleanup.splice(0).reverse()) undo()
})

function sandbox(): string {
  const home = mkdtempSync(join(tmpdir(), 'tc-install-takeover-'))
  cleanup.push(() => rmSync(home, { recursive: true, force: true }))
  cleanup.push(redirectHome(home))
  mkdirSync(join(home, '.treecontext'))
  return join(home, '.treecontext', 'install-state.json.lock')
}

describe('taking over a stale lock another waiter took over first', () => {
  test('the second waiter leaves the first one\'s fresh lock, and waits for it', () => {
    const lock = sandbox()
    const stale = `${spawnSync(process.execPath, ['-e', '0']).pid} dead\n`
    const rival = `${process.ppid} rival\n`
    writeFileSync(lock, stale)
    let staleReads = 0
    let rivalHolds = false
    let rivalReads = 0
    let rivalTook = false
    let busy = false
    hook.read = (path, out) => {
      if (path !== lock || busy) return
      busy = true
      try {
        // After this waiter's second read of the stale lock (the one its
        // removal rests on), a rival runs the same takeover and, when it
        // removes the stale lock, takes a fresh one of its own.
        if (out === stale && ++staleReads === 2 && removeIfHolding(lock, stale)) {
          writeFileSync(lock, rival, { flag: 'wx' })
          rivalHolds = rivalTook = true
        }
        // The rival lets go once this waiter has seen its lock twice.
        if (out === rival && rivalHolds && ++rivalReads === 2 && removeIfHolding(lock, rival)) rivalHolds = false
      } finally { busy = false }
    }
    let ranWhileRivalHeld: boolean | null = null
    updateInstallState((s) => { ranWhileRivalHeld = rivalHolds; s.createdFiles = { f: { at: '' } } })
    expect(staleReads).toBeGreaterThanOrEqual(2)
    expect(ranWhileRivalHeld).toBe(false)
    // Whichever waiter won, the stale lock is gone and no lock is left behind.
    expect(() => readFileSync(lock, 'utf8')).toThrow()
    if (rivalTook) expect(rivalReads).toBe(2)
  })
})

describe('the guard over a removal', () => {
  test('one a live process holds keeps the lock in place; one a dead process left is taken over', () => {
    const lock = sandbox()
    const dead = spawnSync(process.execPath, ['-e', '0']).pid!
    writeFileSync(lock, `${dead} dead\n`)
    writeFileSync(`${lock}.guard`, `${process.ppid} live\n`)
    expect(removeIfHolding(lock, `${dead} dead\n`)).toBe(false)
    expect(readFileSync(lock, 'utf8')).toBe(`${dead} dead\n`)
    writeFileSync(`${lock}.guard`, `${dead} gone\n`)
    updateInstallState((s) => { s.createdFiles = { f: { at: '' } } })
    expect(() => readFileSync(lock, 'utf8')).toThrow()
    expect(() => readFileSync(`${lock}.guard`, 'utf8')).toThrow()
  })
})

describe('letting go of the lock', () => {
  test('removes only this holder\'s lock, never one another took over while it held', () => {
    const lock = sandbox()
    const other = `${process.ppid} other\n`
    updateInstallState((s) => {
      // Another judged this holder's lock stale (by its age) and took it over.
      rmSync(lock)
      writeFileSync(lock, other, { flag: 'wx' })
      s.createdFiles = { f: { at: '' } }
    })
    expect(readFileSync(lock, 'utf8')).toBe(other)
  })
})
