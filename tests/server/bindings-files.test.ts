/**
 * The bindings without a lock (D970 to D975; the owner's rulings of
 * 2026-11-22 and 2026-11-23 on findings 46 and 66 of the beta.5 gate
 * review). Real processes contend as hooks and a repoint do; a writer is
 * killed at each step of a write; the frozen bindings.json is honoured
 * entry by entry. The disk is read through tests/helpers/bindings-dir.ts,
 * never through the code under test.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, test } from 'vitest'

import { nodeTsArgs, sandboxedSpawnEnv, spawnCli } from '../helpers/cli-spawn.js'
import { lookupStoreName, repointBindings, resolveStoreName } from '../../src/server/bindings.js'
import { allBindings, bindingFiles, bindingsBytes, bindingsDirOf, legacyBindings, writeBindingFile, type DiskBinding } from '../helpers/bindings-dir.js'
import { endedBySelfKill } from '../helpers/self-kill.js'

const DRIVER = fileURLToPath(new URL('../helpers/bindings-driver.ts', import.meta.url))
const execFileAsync = promisify(execFile)

const N = 8
const M = 20

const cleanup: (() => void)[] = []
afterEach(() => { for (const undo of cleanup.splice(0).reverse()) undo() })

function sandbox(): { home: string; file: string; dir: string } {
  const home = mkdtempSync(join(tmpdir(), 'tc-bindings-files-'))
  cleanup.push(() => rmSync(home, { recursive: true, force: true }))
  const file = join(home, 'bindings.json')
  return { home, file, dir: bindingsDirOf(file) }
}

const fp = (n: number): string => n.toString(16).padStart(16, '0')

interface Run { stdout: string; stderr: string; code: number | null; signal: string | null }

/** Start the drivers, open the barrier once every one is alive, and wait for them all. */
async function fleet(home: string, file: string, commands: string[][], env: Record<string, string> = {}): Promise<Run[]> {
  const barrier = join(home, `barrier-${Math.random().toString(16).slice(2)}`)
  mkdirSync(barrier)
  const childEnv = sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: file, ...env })
  const runs = commands.map((c) => execFileAsync(process.execPath, nodeTsArgs(DRIVER, [barrier, ...c]), { env: childEnv, timeout: 120_000 })
    .then((r) => ({ stdout: r.stdout, stderr: r.stderr, code: 0, signal: null }) as Run)
    .catch((e: { stdout?: string; stderr?: string; code?: number; signal?: string }) => ({ stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? null, signal: e.signal ?? null }) as Run))
  const deadline = Date.now() + 60_000
  while (readdirSync(barrier).filter((f) => f.startsWith('ready-')).length < commands.length) {
    if (Date.now() > deadline) throw new Error('drivers never reached the barrier')
    await new Promise((r) => setTimeout(r, 10))
  }
  writeFileSync(join(barrier, 'go'), '')
  return Promise.all(runs)
}

async function one(home: string, file: string, command: string[], env: Record<string, string> = {}): Promise<Run> {
  const childEnv = sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: file, ...env })
  return execFileAsync(process.execPath, nodeTsArgs(DRIVER, ['-', ...command]), { env: childEnv, timeout: 60_000 })
    .then((r) => ({ stdout: r.stdout, stderr: r.stderr, code: 0, signal: null }) as Run)
    .catch((e: { stdout?: string; stderr?: string; code?: number; signal?: string }) => ({ stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? null, signal: e.signal ?? null }))
}

const parsed = (r: Run): unknown[] => {
  expect(r.code, r.stdout).toBe(0)
  return JSON.parse(r.stdout) as unknown[]
}

describe(`${N} processes by ${M} updates`, () => {
  test('distinct projects binding for the first time: every binding is kept, each answer is its binding', async () => {
    const { home, file } = sandbox()
    const dirs = Array.from({ length: N }, (_, p) => Array.from({ length: M }, (_, i) => {
      const d = join(home, `p${p}-${i}`)
      mkdirSync(d)
      return d
    }))
    const runs = await fleet(home, file, dirs.map((ds) => ['resolve', ...ds]))
    const answers = new Set(runs.flatMap((r) => parsed(r) as string[]))
    const bound = allBindings(file)
    expect(Object.keys(bound)).toHaveLength(N * M)
    expect(new Set(Object.values(bound).map((e) => e.store))).toEqual(answers)
  }, 240_000)

  test('one project bound for the first time by all at once: one store, and every process answers with it', async () => {
    const { home, file } = sandbox()
    const runs = await fleet(home, file, Array.from({ length: N }, (_, p) =>
      ['publish', ...Array.from({ length: M }, (_, i) => `${fp(i + 1)}=s${p}-${i}`)]))
    const files = bindingFiles(file)
    expect(Object.keys(files)).toHaveLength(M)
    for (const r of runs) {
      const answers = parsed(r) as string[]
      answers.forEach((store, i) => { expect(store).toBe(files[fp(i + 1)]!.store) })
    }
    for (let i = 0; i < M; i++) expect(files[fp(i + 1)]!.store).toMatch(new RegExp(`^s[0-${N - 1}]-${i}$`))
  }, 240_000)

  test('a repoint running while hooks carry bindings forward from what it moves: nothing is left naming the old store', async () => {
    const { home, file } = sandbox()
    // Predecessors naming the old store: half as files, half only in the
    // frozen bindings.json, as an upgraded machine has them.
    const preds = Array.from({ length: 2 * M }, (_, i) => fp(0x1000 + i))
    const legacy: Record<string, unknown> = {}
    preds.forEach((p, i) => {
      if (i % 2 === 0) writeBindingFile(file, p, { store: 'old-store', updatedAt: 1, source: 'path' })
      else legacy[p] = { store: 'old-store', updatedAt: 1, source: 'path' }
    })
    writeFileSync(file, JSON.stringify({ version: 1, projects: legacy }, null, 2) + '\n')
    const legacyBefore = readFileSync(file, 'utf8')
    // N-1 binders each carry M new bindings forward (the store each read
    // from its predecessor before the repoint moved it), and one repoint.
    const commands = Array.from({ length: N - 1 }, (_, p) =>
      ['carry', preds[p]!, ...Array.from({ length: M }, (_, i) => `${fp(0x2000 + p * M + i)}=old-store`)])
    commands.push(['repoint', 'old-store', 'new-store'])
    const runs = await fleet(home, file, commands)
    runs.forEach((r) => { parsed(r) })
    const bound = allBindings(file)
    expect(Object.keys(bound)).toHaveLength(2 * M + (N - 1) * M)
    expect(Object.entries(bound).filter(([, e]) => e.store !== 'new-store')).toEqual([])
    // bindings.json is never written.
    expect(readFileSync(file, 'utf8')).toBe(legacyBefore)
  }, 240_000)
})

describe('A1: a carried-forward binding linked after the repoint\'s last pass', () => {
  test('follows its predecessor to the store the repoint moved it to', async () => {
    const { home, file } = sandbox()
    writeBindingFile(file, fp(0x31), { store: 'old-store', updatedAt: 1, source: 'path' })
    // The repoint runs to the end; then a hook that read the predecessor
    // before the repoint moved it links its carried-forward binding.
    expect((parsed(await one(home, file, ['repoint', 'old-store', 'new-store'])) as { changed: number }[])[0]!.changed).toBe(1)
    const late = parsed(await one(home, file, ['carry', fp(0x31), `${fp(0x32)}=old-store`])) as string[]
    expect(late).toEqual(['new-store'])
    expect(bindingFiles(file)[fp(0x32)]).toMatchObject({ store: 'new-store', source: 'carried-forward', from: [fp(0x31)] })
  }, 60_000)
})

describe('A1 through the resolver: its carried-forward branch paused before its link while a repoint runs to the end', () => {
  /** A project reached through a symlinked spelling, whose predecessor binding is keyed by that spelling. */
  function spelled(): { home: string; file: string; link: string; pred: string } {
    const { home, file } = sandbox()
    mkdirSync(join(home, 'real'))
    const link = join(home, 'link')
    symlinkSync(join(home, 'real'), link)
    const pred = createHash('sha256').update(`path:${link}`).digest('hex').slice(0, 16)
    return { home, file, link, pred }
  }
  async function pausedResolve(home: string, file: string, link: string, during: () => void | Promise<void>): Promise<string> {
    const pause = join(home, 'pause')
    mkdirSync(pause)
    const run = one(home, file, ['resolve', link], { PAUSE_DIR: pause })
    const deadline = Date.now() + 30_000
    while (!existsSync(join(pause, 'paused'))) {
      if (Date.now() > deadline) throw new Error('the resolver never reached its link')
      await new Promise((r) => setTimeout(r, 10))
    }
    await during()
    writeFileSync(join(pause, 'resume'), '')
    return (parsed(await run) as string[])[0]!
  }
  const asFile = (file: string, fn: () => void): void => {
    const prev = process.env['TREECONTEXT_BINDINGS_FILE']
    process.env['TREECONTEXT_BINDINGS_FILE'] = file
    try { fn() } finally { if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']; else process.env['TREECONTEXT_BINDINGS_FILE'] = prev }
  }
  const carried = (file: string): DiskBinding => Object.values(bindingFiles(file)).find((e) => e.source === 'carried-forward')!

  test('its predecessor a binding file: the binding follows the repoint', async () => {
    const { home, file, link, pred } = spelled()
    writeBindingFile(file, pred, { store: 'old-store', updatedAt: 1, source: 'path' })
    const answer = await pausedResolve(home, file, link, () => asFile(file, () => {
      expect(repointBindings('old-store', 'new-store')).toMatchObject({ changed: 1, persisted: true })
    }))
    expect(answer).toBe('new-store')
    expect(carried(file)).toMatchObject({ store: 'new-store', from: [pred] })
  }, 60_000)

  test('its predecessor only in bindings.json, the directory made by the repoint: the binding follows it all the same', async () => {
    const { home, file, link, pred } = spelled()
    writeFileSync(file, JSON.stringify({ version: 1, projects: { [pred]: { store: 'old-store', updatedAt: 1, source: 'path' } } }))
    expect(existsSync(bindingsDirOf(file))).toBe(false)
    const answer = await pausedResolve(home, file, link, () => asFile(file, () => {
      expect(repointBindings('old-store', 'new-store')).toMatchObject({ changed: 1, persisted: true })
    }))
    expect(answer).toBe('new-store')
    expect(carried(file).store).toBe('new-store')
    expect(Object.values(allBindings(file)).filter((e) => e.store === 'old-store')).toEqual([])
  }, 60_000)

  test('a winner carried it forward first and died before its own check: the loser follows the repoint for it', async () => {
    const { home, file, link, pred } = spelled()
    writeBindingFile(file, pred, { store: 'old-store', updatedAt: 1, source: 'path' })
    const answer = await pausedResolve(home, file, link, () => {
      asFile(file, () => { repointBindings('old-store', 'new-store') })
      // The winner's link, then its kill: a carried-forward binding on the old store.
      const own = createHash('sha256').update(`path:${realpathSync.native(join(home, 'real'))}`).digest('hex').slice(0, 16)
      writeBindingFile(file, own, { store: 'old-store', updatedAt: 2, source: 'carried-forward', from: [pred] })
    })
    expect(answer).toBe('new-store')
    expect(carried(file).store).toBe('new-store')
  }, 60_000)
})

describe('doctor and a carried-forward binding whose predecessors two repoints moved apart', () => {
  test('names it, and both stores', () => {
    const { home, file } = sandbox()
    writeBindingFile(file, fp(0x41), { store: 'store-b', updatedAt: 1, source: 'path' })
    writeBindingFile(file, fp(0x42), { store: 'store-c', updatedAt: 1, source: 'git' })
    writeBindingFile(file, fp(0x43), { store: 'store-a', updatedAt: 1, source: 'carried-forward', from: [fp(0x41), fp(0x42)] })
    const before = bindingsBytes(file)
    const out = spawnCli(['doctor'], { home, cwd: home, env: { TREECONTEXT_BINDINGS_FILE: file } }).out
    expect(out).toMatch(new RegExp(`\\[warn\\] Bindings a repoint went past: a binding \\(${fp(0x43)}\\) carried forward onto store-a names it still, while the bindings it was carried from now name store-b and store-c`))
    expect(bindingsBytes(file)).toBe(before)
  }, 60_000)
})

describe('the disclosed bound: a healthy binding left in a side-file (D972)', () => {
  test('doctor names it, its fingerprint, both stores, and how to choose; the bindings are left as they are', () => {
    const { home, file, dir } = sandbox()
    writeBindingFile(file, fp(0x51), { store: 'derived-store', updatedAt: 2, source: 'path' })
    writeFileSync(join(dir, `${fp(0x51)}.json.corrupt-20261123T000000Z-1-abcdef`), JSON.stringify({ version: 1, store: 'sticky-store', updatedAt: 1, source: 'migrated-sticky' }) + '\n')
    // A damaged side-file, as side-filing leaves: no finding.
    writeFileSync(join(dir, `${fp(0x51)}.json.corrupt-20261123T000000Z-2-abcdef`), '{"version":1,"sto')
    const before = bindingsBytes(file)
    const out = spawnCli(['doctor'], { home, cwd: home, env: { TREECONTEXT_BINDINGS_FILE: file } }).out
    const lines = out.split('\n')
    const rows = lines.filter((l) => l.startsWith('[warn] Binding kept aside:'))
    expect(rows, out).toHaveLength(1)
    expect(rows[0]).toContain(`project ${fp(0x51)} named sticky-store there, and its binding now names derived-store`)
    expect(rows[0]).toContain('-1-abcdef reads as a healthy binding')
    expect(lines[lines.indexOf(rows[0]!) + 1]).toMatch(/fix: to keep sticky-store: treecontext stores merge derived-store sticky-store --repoint --yes, then remove .*-1-abcdef; to keep derived-store: remove .*-1-abcdef$/)
    expect(bindingsBytes(file)).toBe(before)
  }, 60_000)
})

describe('a writer killed at each step', () => {
  for (const step of ['after-temp', 'after-link', 'before-unlink'] as const) {
    test(`${step}: the next reader sees a valid state and the next writer succeeds at once`, async () => {
      const { home, file, dir } = sandbox()
      const killed = await one(home, file, ['publish', `${fp(7)}=first`], { KILL_AT: step })
      expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
      // Whatever is published is complete; a leftover is only a temporary name.
      for (const name of readdirSync(dir)) {
        if (name.startsWith('.')) continue // a temporary name, or the frozen copy of bindings.json
        expect(name).toBe(`${fp(7)}.json`)
        expect(JSON.parse(readFileSync(join(dir, name), 'utf8'))).toMatchObject({ version: 1, store: 'first' })
      }
      const published = step !== 'after-temp'
      expect(existsSync(join(dir, `${fp(7)}.json`))).toBe(published)
      const t0 = Date.now()
      const next = parsed(await one(home, file, ['publish', `${fp(7)}=second`, `${fp(8)}=other`])) as string[]
      expect(next).toEqual([published ? 'first' : 'second', 'other'])
      // Nothing to wait out: no lock, no stale holder (a child's start-up is the cost).
      expect(Date.now() - t0).toBeLessThan(15_000)
      expect(bindingFiles(file)[fp(8)]!.store).toBe('other')
    }, 60_000)
  }

  test('mid-repoint: every binding is whole, and running the repoint again finishes it', async () => {
    const { home, file } = sandbox()
    for (let i = 0; i < 10; i++) writeBindingFile(file, fp(0x100 + i), { store: 'old-store', updatedAt: 1, source: 'git', keep: i })
    const killed = await one(home, file, ['repoint', 'old-store', 'new-store'], { KILL_AT: 'mid-repoint' })
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    const half = bindingFiles(file)
    expect(Object.keys(half)).toHaveLength(10)
    expect(Object.values(half).filter((e) => e.store === 'new-store')).toHaveLength(3)
    const again = parsed(await one(home, file, ['repoint', 'old-store', 'new-store'])) as { changed: number; persisted: boolean }[]
    expect(again[0]).toMatchObject({ changed: 7, persisted: true })
    const done = bindingFiles(file)
    for (let i = 0; i < 10; i++) expect(done[fp(0x100 + i)]).toMatchObject({ store: 'new-store', source: 'git', keep: i, updatedAt: 1 })
  }, 60_000)
})

describe('the frozen bindings.json of an older build', () => {
  test('each entry is honoured, published as its file on its first resolution, and the file is never rewritten', async () => {
    const { home, file } = sandbox()
    const dirs = [join(home, 'a'), join(home, 'b')]
    dirs.forEach((d) => mkdirSync(d))
    // Learn each directory's fingerprint the way an older build would have
    // written it: resolve once, then move the binding into bindings.json.
    parsed(await one(home, file, ['resolve', ...dirs]))
    const first = bindingFiles(file)
    const projects = Object.fromEntries(Object.entries(first).map(([k, e], i) => [k, { ...e, store: `older-${i}` }]))
    projects['ffffffffffffffff'] = { store: 'someone-else', updatedAt: 1, source: 'git' }
    rmSync(bindingsDirOf(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, projects }, null, 2) + '\n')
    const before = readFileSync(file, 'utf8')
    const answers = parsed(await one(home, file, ['resolve', ...dirs])) as string[]
    expect(answers.sort()).toEqual(['older-0', 'older-1'])
    expect(Object.values(bindingFiles(file)).map((e) => e.store).sort()).toEqual(['older-0', 'older-1'])
    // An entry no resolution reached stays where it is, and is still read.
    expect(allBindings(file)['ffffffffffffffff']!.store).toBe('someone-else')
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(legacyBindings(file)).toEqual(projects)
  }, 60_000)

  test('a read-only lookup answers from it and publishes nothing', () => {
    const { home, file } = sandbox()
    const proj = join(home, 'proj')
    mkdirSync(proj)
    const prev = process.env['TREECONTEXT_BINDINGS_FILE']
    process.env['TREECONTEXT_BINDINGS_FILE'] = file
    cleanup.push(() => { if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']; else process.env['TREECONTEXT_BINDINGS_FILE'] = prev })
    resolveStoreName(proj)
    const [key, entry] = Object.entries(bindingFiles(file))[0]!
    rmSync(bindingsDirOf(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, projects: { [key]: { ...entry, store: 'older-store' } } }))
    const before = bindingsBytes(file)
    expect(lookupStoreName(proj)).toBe('older-store')
    expect(existsSync(bindingsDirOf(file))).toBe(false)
    expect(bindingsBytes(file)).toBe(before)
  })
})

describe('a binding file that is not yet whole', () => {
  test('a file older than the grace that does not parse is side-filed by the next writer, never by a reader', async () => {
    const { home, file, dir } = sandbox()
    const path = writeBindingFile(file, fp(9), { store: 'x', updatedAt: 1, source: 'path' })
    writeFileSync(path, '{"version":1,"sto')
    const past = (Date.now() - 60_000) / 1000
    utimesSync(path, past, past)
    const answer = parsed(await one(home, file, ['publish', `${fp(9)}=fresh`])) as string[]
    expect(answer).toEqual(['fresh'])
    expect(bindingFiles(file)[fp(9)]!.store).toBe('fresh')
    const aside = readdirSync(dir).filter((n) => n.startsWith(`${fp(9)}.json.corrupt-`))
    expect(aside).toHaveLength(1)
    expect(readFileSync(join(dir, aside[0]!), 'utf8')).toBe('{"version":1,"sto')
  }, 60_000)

  test('a fresh file that does not parse is left alone: the writer answers unpersisted', async () => {
    const { home, file, dir } = sandbox()
    const path = writeBindingFile(file, fp(10), { store: 'x', updatedAt: 1, source: 'path' })
    writeFileSync(path, '{"version":1,"sto')
    const answer = parsed(await one(home, file, ['publish', `${fp(10)}=fresh`])) as string[]
    expect(answer).toEqual(['fresh'])
    expect(readFileSync(path, 'utf8')).toBe('{"version":1,"sto')
    expect(readdirSync(dir).filter((n) => n.includes('corrupt'))).toEqual([])
  }, 60_000)
})
