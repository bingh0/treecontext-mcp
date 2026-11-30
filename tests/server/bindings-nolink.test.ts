/**
 * A filesystem without hard links (D971): the link that publishes a binding
 * fails with EPERM, as on FAT and exFAT, and the writer falls back to an
 * exclusive create of the final name. A reader meeting such a file before
 * its bytes land reads it as not yet published: a short bounded re-read,
 * then absent for that call, never deleted, never side-filed by a reader.
 */
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { bindingFiles, bindingsDirOf } from '../helpers/bindings-dir.js'

const links = vi.hoisted(() => ({ fail: false, code: 'EPERM', tried: 0, sweepFirst: false }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const linkSync = ((...args: Parameters<typeof real.linkSync>) => {
    links.tried++
    if (links.fail) throw Object.assign(new Error(`${links.code}: link`), { code: links.code })
    // A sweep removing this writer's temporary file just before its link (a machine asleep past the hour).
    if (links.sweepFirst) { links.sweepFirst = false; real.unlinkSync(args[0] as string) }
    return real.linkSync(...args)
  }) as typeof real.linkSync
  return { ...real, linkSync }
})

const { lookupStoreName, publishFirstBinding, resolveStoreName } = await import('../../src/server/bindings.js')
const { nodeTsArgs, sandboxedSpawnEnv } = await import('../helpers/cli-spawn.js')

const cleanup: (() => void)[] = []
afterEach(() => {
  links.fail = false
  links.code = 'EPERM'
  links.sweepFirst = false
  links.tried = 0
  for (const undo of cleanup.splice(0).reverse()) undo()
})

function sandbox(): { home: string; file: string; dir: string } {
  const home = mkdtempSync(join(tmpdir(), 'tc-bindings-nolink-'))
  const file = join(home, 'bindings.json')
  const prev = process.env['TREECONTEXT_BINDINGS_FILE']
  process.env['TREECONTEXT_BINDINGS_FILE'] = file
  cleanup.push(() => rmSync(home, { recursive: true, force: true }))
  cleanup.push(() => { if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']; else process.env['TREECONTEXT_BINDINGS_FILE'] = prev })
  return { home, file, dir: bindingsDirOf(file) }
}

describe('no hard links', () => {
  test.each(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])('%s: the binding is published by an exclusive create of its name, whole, with no temporary file left', (code) => {
    const { home, file, dir } = sandbox()
    links.fail = true
    links.code = code
    const proj = join(home, 'proj')
    mkdirSync(proj)
    const r = resolveStoreName(proj)
    // The binding's link, then the frozen copy of bindings.json's (D975), both created in place.
    expect(links.tried).toBe(2)
    const files = bindingFiles(file)
    expect(Object.values(files).map((e) => e.store)).toEqual([r.storeName])
    expect(readdirSync(dir).filter((n) => n.startsWith('.tmp-'))).toEqual([])
    // A second writer of the same project: the exclusive create fails, and it answers with the first's store.
    const fp = Object.keys(files)[0]!
    expect(publishFirstBinding(fp, 'another-store')).toEqual({ store: r.storeName, won: false })
  })

  test('a file still being written reads as not yet published: absent for the call, left exactly as it is', () => {
    const { home, file, dir } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    const derived = resolveStoreName(proj).storeName
    const fp = Object.keys(bindingFiles(file))[0]!
    const path = join(dir, `${fp}.json`)
    writeFileSync(path, '{"version":1,"store":"half-wr')
    // Read-only, and the resolver: neither waits more than the short re-read, neither touches the file.
    const t0 = Date.now()
    expect(lookupStoreName(proj)).toBeNull()
    expect(resolveStoreName(proj).storeName).toBe(derived)
    expect(Date.now() - t0).toBeLessThan(2_000)
    expect(readFileSync(path, 'utf8')).toBe('{"version":1,"store":"half-wr')
    expect(readdirSync(dir).filter((n) => n.includes('corrupt'))).toEqual([])
  })

  test('a file whose writer finishes within the re-read is read whole', async () => {
    const { home, file, dir } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    resolveStoreName(proj)
    const fp = Object.keys(bindingFiles(file))[0]!
    const path = join(dir, `${fp}.json`)
    writeFileSync(path, '{"version":1,"store":"slow-wr')
    // Another process finishes the write 40 ms from now, while this one is re-reading.
    const child = spawn(process.execPath, ['-e',
      "setTimeout(() => require('fs').writeFileSync(process.argv[1], process.argv[2]), 40); process.stdout.write('up')",
      path, JSON.stringify({ version: 1, store: 'slow-writer', updatedAt: 1, source: 'path' }) + '\n'])
    await new Promise<void>((res) => child.stdout.once('data', () => res()))
    expect(lookupStoreName(proj)).toBe('slow-writer')
    await new Promise((res) => child.once('exit', res))
  })
})

const DRIVER = fileURLToPath(new URL('../helpers/bindings-driver.ts', import.meta.url))
/** A driver child, paused at PAUSE_AT, `during` run in the pause; its answer. */
async function pausedChild(home: string, file: string, args: string[], env: Record<string, string>, during: () => void): Promise<string> {
  const pause = join(home, `pause-${Math.random().toString(16).slice(2)}`)
  mkdirSync(pause)
  const run = promisify(execFile)(process.execPath, nodeTsArgs(DRIVER, ['-', ...args]),
    { env: sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: file, PAUSE_DIR: pause, ...env }), timeout: 60_000 })
  const deadline = Date.now() + 30_000
  while (!existsSync(join(pause, 'paused'))) {
    if (Date.now() > deadline) throw new Error('the child never paused')
    await new Promise((r) => setTimeout(r, 10))
  }
  during()
  writeFileSync(join(pause, 'resume'), '')
  return (JSON.parse((await run).stdout) as string[])[0]!
}

describe('one project is never split across two stores by a side-file', () => {
  test('a writer slower than the grace, created in place, never reports a win its name does not hold', async () => {
    const { home, file, dir } = sandbox()
    const fp = '00000000000000b1'
    const answer = await pausedChild(home, file, ['publish', `${fp}=slow-store`], { LINK_FAIL: 'EPERM', PAUSE_AT: 'write' }, () => {
      // Its name is made and still empty; past the grace another writer side-files it and publishes its own.
      const past = (Date.now() - 60_000) / 1000
      utimesSync(join(dir, `${fp}.json`), past, past)
      expect(publishFirstBinding(fp, 'fast-store')).toEqual({ store: 'fast-store', won: true })
    })
    expect(answer).toBe('fast-store')
    expect(bindingFiles(file)[fp]!.store).toBe('fast-store')
  }, 60_000)

  test('a side-filer whose judgment is stale (the damaged file was replaced since) moves nothing aside', async () => {
    const { home, file, dir } = sandbox()
    const fp = '00000000000000b2'
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${fp}.json`), JSON.stringify({ version: 2, store: 'future-store' }))
    const answer = await pausedChild(home, file, ['publish', `${fp}=second-store`], { PAUSE_AT: 'open3' }, () => {
      // Between the child's read that judged the file and its side-file: this writer side-files it and publishes.
      expect(publishFirstBinding(fp, 'first-store')).toEqual({ store: 'first-store', won: true })
    })
    expect(answer).toBe('first-store')
    expect(bindingFiles(file)[fp]!.store).toBe('first-store')
    // One side-file, the damaged one: no healthy binding was ever moved aside.
    const aside = readdirSync(dir).filter((n) => n.includes('.corrupt-'))
    expect(aside.map((n) => JSON.parse(readFileSync(join(dir, n), 'utf8')).version)).toEqual([2])
  }, 60_000)

  test('only the check before the move can save it: a slow writer that finishes in place, in the same inode, while a side-filer looks', async () => {
    const { home, file, dir } = sandbox()
    const fp = '00000000000000b3'
    const env = (pause: string, more: Record<string, string>): Record<string, string | undefined> =>
      sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: file, PAUSE_DIR: pause, ...more })
    const run = promisify(execFile)
    const pa = join(home, 'pause-a')
    const pb = join(home, 'pause-b')
    mkdirSync(pa)
    mkdirSync(pb)
    const until = async (f: string): Promise<void> => {
      const deadline = Date.now() + 30_000
      while (!existsSync(f)) { if (Date.now() > deadline) throw new Error(`never: ${f}`); await new Promise((r) => setTimeout(r, 10)) }
    }
    // A: no hard links, its name made and still empty; past the grace.
    const a = run(process.execPath, nodeTsArgs(DRIVER, ['-', 'publish', `${fp}=slow-store`]), { env: env(pa, { LINK_FAIL: 'EPERM', PAUSE_AT: 'write' }), timeout: 60_000 })
    await until(join(pa, 'paused'))
    const past = (Date.now() - 60_000) / 1000
    utimesSync(join(dir, `${fp}.json`), past, past)
    // B judges it damaged and is held before its side-file looks again; A finishes, in the same inode.
    const b = run(process.execPath, nodeTsArgs(DRIVER, ['-', 'publish', `${fp}=fast-store`]), { env: env(pb, { PAUSE_AT: 'judge' }), timeout: 60_000 })
    await until(join(pb, 'paused'))
    writeFileSync(join(pa, 'resume'), '')
    expect(JSON.parse((await a).stdout)).toEqual(['slow-store'])
    writeFileSync(join(pb, 'resume'), '')
    expect(JSON.parse((await b).stdout)).toEqual(['slow-store'])
    expect(bindingFiles(file)[fp]!.store).toBe('slow-store')
    expect(readdirSync(dir).filter((n) => n.includes('.corrupt-'))).toEqual([])
  }, 60_000)

  test('a writer whose temporary file was swept before its link writes it again, once', () => {
    const { home, file } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    links.sweepFirst = true
    const r = resolveStoreName(proj)
    expect(Object.values(bindingFiles(file)).map((e) => e.store)).toEqual([r.storeName])
  })
})

describe('refused, never followed (S3)', () => {
  test('a binding file that is a symlink is neither read nor replaced', () => {
    const { home, file, dir } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    const derived = resolveStoreName(proj).storeName
    const fp = Object.keys(bindingFiles(file))[0]!
    const foreign = join(home, 'foreign.json')
    writeFileSync(foreign, JSON.stringify({ version: 1, store: 'foreign-store', updatedAt: 1, source: 'git' }))
    rmSync(join(dir, `${fp}.json`))
    symlinkSync(foreign, join(dir, `${fp}.json`))
    expect(lookupStoreName(proj)).toBeNull()
    expect(resolveStoreName(proj).storeName).toBe(derived)
    expect(lstatSync(join(dir, `${fp}.json`)).isSymbolicLink()).toBe(true)
    expect(JSON.parse(readFileSync(foreign, 'utf8')).store).toBe('foreign-store')
    expect(readdirSync(dir).filter((n) => n.includes('corrupt'))).toEqual([])
  })

  test('a bindings directory that is a symlink is neither read nor written through', () => {
    const { home, file, dir } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    const derived = resolveStoreName(proj).storeName
    const fp = Object.keys(bindingFiles(file))[0]!
    rmSync(dir, { recursive: true })
    // The link's target holds a binding for this very project, naming a foreign store.
    const elsewhere = join(home, 'elsewhere')
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, `${fp}.json`), JSON.stringify({ version: 1, store: 'planted', updatedAt: 1, source: 'path' }))
    symlinkSync(elsewhere, dir)
    expect(lookupStoreName(proj)).toBeNull()
    expect(resolveStoreName(proj).storeName).toBe(derived)
    expect(readdirSync(elsewhere)).toEqual([`${fp}.json`])
    expect(lstatSync(dir).isSymbolicLink()).toBe(true)
  })
})
