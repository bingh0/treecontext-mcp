import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { repointBindings } from '../../src/server/bindings.js'

// The bindings write lock (docs/project-identity.md §3.6) under the two
// interleavings that lose a binding: two waiters breaking one stale lock,
// the second removing the fresh lock the first took; and a holder letting
// go of a lock another took over while it held. The moments are staged
// through fs.readFileSync and fs.statSync, so the interleaving is forced,
// never left to the scheduler. The same lock code serves the install
// record (lock-file.ts).

type Look = (path: string, out: unknown) => void
const hook = vi.hoisted(() => ({ read: null as Look | null, stat: null as Look | null }))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readFileSync = ((...args: Parameters<typeof real.readFileSync>) => {
    const out = real.readFileSync(...args)
    if (hook.read && typeof args[0] === 'string') hook.read(args[0], out)
    return out
  }) as typeof real.readFileSync
  const statSync = ((...args: Parameters<typeof real.statSync>) => {
    const out = real.statSync(...args)
    if (hook.stat && typeof args[0] === 'string') hook.stat(args[0], out)
    return out
  }) as typeof real.statSync
  return { ...real, readFileSync, statSync }
})

const cleanup: (() => void)[] = []
afterEach(() => {
  hook.read = null
  hook.stat = null
  for (const undo of cleanup.splice(0).reverse()) undo()
})

/** A bindings file with one entry naming store `old`; returns its path and its lock's. */
function sandbox(): { file: string; lock: string } {
  const dir = mkdtempSync(join(tmpdir(), 'tc-bindings-lock-'))
  const file = join(dir, 'bindings.json')
  const prev = process.env['TREECONTEXT_BINDINGS_FILE']
  process.env['TREECONTEXT_BINDINGS_FILE'] = file
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  cleanup.push(() => {
    if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']
    else process.env['TREECONTEXT_BINDINGS_FILE'] = prev
  })
  writeFileSync(file, JSON.stringify({ version: 1, projects: { cafecafecafecafe: { store: 'old', updatedAt: 1, source: 'path' } } }))
  return { file, lock: `${file}.lock` }
}

function age(file: string, ms: number): void {
  const past = (Date.now() - ms) / 1000
  utimesSync(file, past, past)
}

const deadPid = (): number => spawnSync(process.execPath, ['-e', '0']).pid!

describe('two waiters breaking one stale bindings lock', () => {
  test('the second leaves the fresh lock the first took, and waits for it', () => {
    const { file, lock } = sandbox()
    const stale = String(deadPid())
    writeFileSync(lock, stale)
    age(lock, 60_000)
    const rival = `${process.ppid} rival\n`
    let rivalHolds = false
    let rivalTook = false
    let rivalReads = 0
    let ranWhileRivalHeld = false
    // At this waiter's first look at the stale lock, a rival that judged
    // it stale too breaks it and takes a fresh lock of its own.
    const rivalTakes = (): void => {
      if (rivalTook) return
      rivalTook = rivalHolds = true
      rmSync(lock)
      writeFileSync(lock, rival, { flag: 'wx' })
    }
    hook.stat = (path) => { if (path === lock) rivalTakes() }
    hook.read = (path, out) => {
      if (path === lock && out === stale) rivalTakes()
      // The rival lets go once this waiter has seen its lock twice.
      if (path === lock && out === rival && rivalHolds && ++rivalReads === 2) {
        rmSync(lock)
        rivalHolds = false
      }
      if (path === file && rivalHolds) ranWhileRivalHeld = true
    }
    const result = repointBindings('old', 'new')
    expect(rivalTook).toBe(true)
    expect(ranWhileRivalHeld).toBe(false)
    expect(result.persisted).toBe(true)
    expect(existsSync(lock)).toBe(false)
  })
})

describe('letting go of the bindings lock', () => {
  test('removes only this holder\'s lock, never one another took over while it held', () => {
    const { file, lock } = sandbox()
    const other = `${process.ppid} other\n`
    hook.read = (path) => {
      if (path !== file || existsSync(lock) && readFileSync(lock, 'utf8') === other) return
      // Another judged this holder's lock stale and took it over.
      rmSync(lock)
      writeFileSync(lock, other, { flag: 'wx' })
    }
    expect(repointBindings('old', 'new').changed).toBe(1)
    expect(readFileSync(lock, 'utf8')).toBe(other)
  })
})

describe('which bindings lock is stale', () => {
  test('a live holder\'s lock past the old 5 s bound is not broken, in an older build\'s bare-pid form too', () => {
    const { lock } = sandbox()
    writeFileSync(lock, String(process.ppid))
    age(lock, 10_000)
    expect(repointBindings('old', 'new').persisted).toBe(false)
    expect(readFileSync(lock, 'utf8')).toBe(String(process.ppid))
  })

  test('a dead holder\'s lock is broken at once, in an older build\'s bare-pid form too', () => {
    const { file, lock } = sandbox()
    writeFileSync(lock, String(deadPid()))
    expect(repointBindings('old', 'new').persisted).toBe(true)
    expect(existsSync(lock)).toBe(false)
    expect(readFileSync(file, 'utf8')).toContain('"new"')
  })

  test('a lock whose pid cannot be read is broken by its age alone', () => {
    const { lock } = sandbox()
    writeFileSync(lock, '')
    age(lock, 60_000)
    expect(repointBindings('old', 'new').persisted).toBe(true)
    expect(existsSync(lock)).toBe(false)
  })
})
