// B-1.6: uninstall's idle-compaction take-back (removeIdleCompactionWritten)
// writes only what it read: an entry another install recorded while it ran
// stays in the record. The concurrent install is staged deterministically:
// the take-back's own write of the first settings file is wrapped so that,
// at that moment, the real recorder records a second file.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { redirectHome } from '../helpers/home.js'

let duringWrite: (() => void) | null = null
vi.mock('../../src/server/install-state.js', async (orig) => {
  const real = await orig<typeof import('../../src/server/install-state.js')>()
  return {
    ...real,
    writeAtomic: (file: string, content: string, mode: number) => {
      real.writeAtomic(file, content, mode)
      const f = duringWrite
      duringWrite = null
      f?.()
    },
  }
})

const cleanups: Array<() => void> = []
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn() })

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'tc-idle-concurrent-'))
  const undo = redirectHome(dir)
  cleanups.push(() => { undo(); rmSync(dir, { recursive: true, force: true }) })
  const idle = await import('../../src/server/idle-compaction.js')
  const { recordIdleCompactionWrite } = idle
  const { readInstallState, writeAtomic } = await import('../../src/server/install-state.js')
  // The take-back is handed its writer (D1852): here the wrapped one above.
  const removeIdleCompactionWritten = (dryRun: boolean): ReturnType<typeof idle.removeIdleCompactionWritten> =>
    idle.removeIdleCompactionWritten(dryRun, (file, content) => writeAtomic(file, content, 0o644))
  mkdirSync(join(dir, 'a'))
  const a = join(dir, 'a', 'settings.json')
  writeFileSync(a, JSON.stringify({ idleCompaction: false }))
  recordIdleCompactionWrite(a)
  return { dir, a, recordIdleCompactionWrite, removeIdleCompactionWritten, readInstallState }
}

describe('B-1.6: the idle-compaction take-back writes only what it read', () => {
  test('B-1.6: an entry recorded while uninstall takes back the others stays in the record', async () => {
    const { dir, a, recordIdleCompactionWrite, removeIdleCompactionWritten, readInstallState } = await setup()
    const b = join(dir, 'b-settings.json')
    duringWrite = () => recordIdleCompactionWrite(b)
    const out = removeIdleCompactionWritten(false)
    expect(out).toEqual([{ file: a, removed: true }])
    expect(duringWrite).toBeNull()
    const rec = readInstallState().idleCompaction ?? {}
    expect(rec[b]).toBeDefined()
    expect(rec[a]).toBeUndefined()
  })

  test('B-1.6: a file recorded again meanwhile (another moment) is kept, the take-back having read the older entry', async () => {
    const { a, recordIdleCompactionWrite, removeIdleCompactionWritten, readInstallState } = await setup()
    const before = readInstallState().idleCompaction![a]!.at
    duringWrite = () => {
      const orig = Date
      // A later moment for the same file: the entry the install recorded again.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new orig(new orig(before).getTime() + 60_000))
      try { recordIdleCompactionWrite(a) } finally { vi.useRealTimers() }
    }
    removeIdleCompactionWritten(false)
    expect(readInstallState().idleCompaction?.[a]).toBeDefined()
    expect(readInstallState().idleCompaction![a]!.at).not.toBe(before)
  })

  test('B-1.6: a recorded settings file that cannot be read now is said so, and stays in the record for a later run', async () => {
    const { dir, a, recordIdleCompactionWrite, removeIdleCompactionWritten, readInstallState } = await setup()
    const b = join(dir, 'b-settings.json')
    writeFileSync(b, 'these bytes are not json {{{')
    recordIdleCompactionWrite(b)
    const out = removeIdleCompactionWritten(false)
    expect(out).toContainEqual({ file: a, removed: true })
    expect(out).toContainEqual({ file: b, removed: false, left: 'the file cannot be read now' })
    const rec = readInstallState().idleCompaction ?? {}
    expect(rec[b]).toBeDefined()
    expect(rec[a]).toBeUndefined()
  })
})
