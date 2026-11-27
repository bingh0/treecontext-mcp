/**
 * D1190: the suite runs in a temp home, and a run that makes anything under
 * the real ~/.treecontext fails (tests/helpers/real-home-guard.ts). The real
 * home here is a stand-in directory the test makes; the machine's own is never
 * touched.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { REAL_HOME_VAR, SUITE_HOME_VAR, appendLedger, diffRealHome, enterHome, guardMessage, ledgerPath, readLedger, snapshotRealHome } from './helpers/real-home-guard.js'
import setupGlobal from './helpers/suite-home-global.js'

const under = (root: string, p: string): boolean => { const r = relative(root, p); return !r.startsWith('..') && !isAbsolute(r) }
const made: string[] = []
const mk = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-rhg-')); made.push(d); return d }
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('D1190: every test file starts in the suite temp home', () => {
  it('os.homedir() is the suite home, not the real one, and the frozen constants follow it', async () => {
    const suite = process.env[SUITE_HOME_VAR]
    const real = process.env[REAL_HOME_VAR]
    expect(suite).toBeTruthy()
    expect(real).toBeTruthy()
    expect(suite).not.toBe(real)
    expect(homedir()).toBe(suite)
    // G-8: these freeze from homedir() as the module loads.
    const { DEFAULT_STORES_DIR } = await import('../src/tools/stores.js')
    const { LOGS_DIR } = await import('../src/debug.js')
    const { resolveStorePath } = await import('../src/server/cli.js')
    expect(under(suite!, DEFAULT_STORES_DIR)).toBe(true)
    // hook-ladder.ts loads debug.ts under its own throwaway home: temp, never the real one.
    expect(under(real!, LOGS_DIR)).toBe(false)
    expect(under(suite!, resolveStorePath('any-store'))).toBe(true)
  })

  it('a child spawned from the worker environment starts in the suite home too', async () => {
    const { spawnSync } = await import('node:child_process')
    const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("os").homedir())'], { env: process.env, encoding: 'utf8' })
    expect(r.stdout).toBe(process.env[SUITE_HOME_VAR])
  })
})

describe('D1190: what the end of the run reads from the real home', () => {
  it('names a created store, a created log and a created or changed watched file', () => {
    const real = mk()
    const root = join(real, '.treecontext')
    mkdirSync(join(root, 'stores', 'old'), { recursive: true })
    mkdirSync(join(root, 'logs'), { recursive: true })
    mkdirSync(join(root, 'bindings.d'), { recursive: true })
    writeFileSync(join(root, 'bindings.json'), '{}')
    const before = snapshotRealHome(real)
    mkdirSync(join(root, 'stores', 'tc-fguard-proj-abc'))
    writeFileSync(join(root, 'logs', 'debug-1.log'), 'x')
    writeFileSync(join(root, 'bindings.json'), '{"changed":true}')
    writeFileSync(join(root, 'bindings.d', 'a.json'), '{}')
    writeFileSync(join(root, 'install-state.json'), '{}')
    expect(diffRealHome(before, snapshotRealHome(real)).sort()).toEqual([
      'bindings.d/a.json (created)', 'bindings.json (changed)', 'install-state.json (created)', 'logs/debug-1.log', 'stores/tc-fguard-proj-abc',
    ])
  })

  it('finds nothing when nothing was made, and a removal is not ours to judge', () => {
    const real = mk()
    mkdirSync(join(real, '.treecontext', 'stores', 'old'), { recursive: true })
    const before = snapshotRealHome(real)
    rmSync(join(real, '.treecontext', 'stores', 'old'), { recursive: true })
    expect(diffRealHome(before, snapshotRealHome(real))).toEqual([])
  })

  it('the message names the entries and the files that ran while they appeared', () => {
    const msg = guardMessage(['stores/tc-x'], ['tests/some.test.ts\tstores/tc-x'])
    expect(msg).toContain('stores/tc-x')
    expect(msg).toContain('tests/some.test.ts')
    expect(guardMessage(['stores/tc-x'], [])).toContain('No per-file check saw it')
  })

  it('the ledger keeps what a per-file check found, beside the suite home', () => {
    const suite = mk()
    expect(readLedger(suite)).toEqual([])
    appendLedger(suite, 'tests/a.test.ts', ['stores/s1'])
    expect(readLedger(suite)).toEqual(['tests/a.test.ts\tstores/s1'])
    rmSync(ledgerPath(suite), { force: true })
  })
})

describe('D1190: the run fails when a test made something under the real home', () => {
  /** Runs one whole guard cycle against a stand-in real home; `act` plays the tests. */
  function cycle(act: (realHome: string, suiteHome: string) => void): { error: Error | null; suite: string } {
    const saved = { ...process.env }
    const savedExit = process.exitCode
    const real = mk()
    mkdirSync(join(real, '.treecontext', 'stores'), { recursive: true })
    try {
      enterHome(real)
      delete process.env[SUITE_HOME_VAR]
      delete process.env[REAL_HOME_VAR]
      const teardown = setupGlobal()
      const suite = process.env[SUITE_HOME_VAR]!
      expect(process.env[REAL_HOME_VAR]).toBe(real)
      expect(homedir()).toBe(suite)
      act(real, suite)
      let error: Error | null = null
      try { teardown() } catch (e) { error = e as Error }
      return { error, suite }
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
      Object.assign(process.env, saved)
      process.exitCode = savedExit
    }
  }

  it('a clean run passes and removes the suite home', () => {
    const { error, suite } = cycle(() => {})
    expect(error).toBeNull()
    expect(existsSync(suite)).toBe(false)
  })

  it('a store made in the real home fails the run, naming it', () => {
    const { error } = cycle((real) => { mkdirSync(join(real, '.treecontext', 'stores', 'tc-leaked-proj-1')) })
    expect(error).not.toBeNull()
    expect(error!.message).toContain('stores/tc-leaked-proj-1')
  })

  it('a bindings file written in the real home fails the run', () => {
    const { error } = cycle((real) => { writeFileSync(join(real, '.treecontext', 'bindings.json'), '{}') })
    expect(error?.message).toContain('bindings.json (created)')
  })

  it('what was made in the suite home is not a failure', () => {
    const { error } = cycle((_real, suite) => { mkdirSync(join(suite, '.treecontext', 'stores', 'fine'), { recursive: true }) })
    expect(error).toBeNull()
  })
})
