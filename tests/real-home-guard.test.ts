/**
 * D1190: the suite runs in a temp home, and a run that makes anything under
 * the real ~/.treecontext fails (tests/helpers/real-home-guard.ts). The real
 * home here is a stand-in directory the test makes; the machine's own is never
 * touched.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, isAbsolute } from 'node:path'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { resolveDbPath } from '../src/hooks/shared.js'
import { REAL_HOME_EXCEPTIONS, REAL_HOME_VAR, SUITE_HOME_VAR, appendLedger, diffRealHome, enterHome, guardMessage, ledgerPath, readLedger, snapshotRealHome, startFileCheck, traceEntry, warnMessage } from './helpers/real-home-guard.js'
import setupGlobal from './helpers/suite-home-global.js'

const under = (root: string, p: string): boolean => { const r = relative(root, p); return !r.startsWith('..') && !isAbsolute(r) }
const made: string[] = []
const mk = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-rhg-')); made.push(d); return d }
/**
 * A store the PRODUCT makes for a temp project directory, the way the suite's
 * leak made them (C-1): the product's own naming (resolveDbPath) and its own
 * FlatStore.open, with the stores directory moved to the stand-in real home
 * (the G-8 failure: STORES_DIR frozen to the real home). Returns its name.
 */
async function productStore(real: string, base = 'tc-fguard-proj-'): Promise<string> {
  const project = mk()
  const proj = join(project, `${base}x`)
  mkdirSync(proj)
  const dbPath = resolveDbPath(proj)
  const name = basename(dirname(dbPath))
  const target = join(real, '.treecontext', 'stores', name)
  mkdirSync(target, { recursive: true })
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(target, 'treecontext.db'))), ownsDatabase: true, retentionInterval: 1_000_000 })
  await store.close()
  return name
}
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
    expect(readLedger(suite)).toEqual(['tests/a.test.ts\tseen\tstores/s1'])
    rmSync(ledgerPath(suite), { force: true })
  })
})

describe('D1190: the run fails when a test made something under the real home', () => {
  /** Runs one whole guard cycle against a stand-in real home; `act` plays the tests. */
  async function cycle(act: (realHome: string, suiteHome: string) => void | Promise<void>): Promise<{ error: Error | null; suite: string; warned: string[] }> {
    const saved = { ...process.env }
    const savedExit = process.exitCode
    const real = mk()
    // One store already there: a start snapshot taken of the wrong home would see none (H-6).
    mkdirSync(join(real, '.treecontext', 'stores', 'old-store'), { recursive: true })
    try {
      delete process.env['TC_SUITE_HOME_GUARD']
      enterHome(real)
      delete process.env[SUITE_HOME_VAR]
      delete process.env[REAL_HOME_VAR]
      const teardown = setupGlobal()
      const suite = process.env[SUITE_HOME_VAR]!
      expect(process.env[REAL_HOME_VAR]).toBe(real)
      expect(homedir()).toBe(suite)
      await act(real, suite)
      let error: Error | null = null
      const warned: string[] = []
      const warn = console.warn
      console.warn = (m: unknown) => { warned.push(String(m)) }
      try { teardown() } catch (e) { error = e as Error } finally { console.warn = warn }
      return { error, suite, warned }
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
      Object.assign(process.env, saved)
      process.exitCode = savedExit
    }
  }

  it('a clean run passes and removes the suite home', async () => {
    const { error, suite } = await cycle(() => {})
    expect(error).toBeNull()
    expect(existsSync(suite)).toBe(false)
  })

  it('a store made in the real home fails the run, naming it', async () => {
    let name = ''
    const { error } = await cycle(async (real) => { name = await productStore(real) })
    expect(name).toMatch(/^tc-fguard-proj-x-[0-9a-f]{6}$/)
    expect(error).not.toBeNull()
    expect(error!.message).toContain(`stores/${name}`)
    expect(error!.message).toContain('TC_SUITE_HOME_GUARD=off')
  })

  it('a live session\'s log (a real cwd) warns and passes; a leaked log (a temp cwd) fails (H-1, H-11)', async () => {
    const live = await cycle((real) => {
      mkdirSync(join(real, '.treecontext', 'logs'), { recursive: true })
      writeFileSync(join(real, '.treecontext', 'logs', 'debug-live.log'), '[bindings] resolving store {"cwd":"/home/dev/Documents/other-project"}')
    })
    expect(live.error).toBeNull()
    expect(live.warned.join('\n')).toContain('logs/debug-live.log')
    const leaked = await cycle((real) => {
      mkdirSync(join(real, '.treecontext', 'logs'), { recursive: true })
      writeFileSync(join(real, '.treecontext', 'logs', 'debug-live.log'), '[bindings] resolving store {"cwd":"/home/dev/Documents/other-project"}')
      writeFileSync(join(real, '.treecontext', 'logs', 'debug-leak.log'), `[bindings] resolving store {"cwd":"${tmpdir()}/some-test-proj"}`)
    })
    expect(leaked.error?.message).toContain('logs/debug-leak.log')
    expect(leaked.error?.message).not.toContain('debug-live.log')
    expect(leaked.warned.join('\n')).toContain('debug-live.log')
  })

  it('a new store whose files hold no trace of the run still fails (C-1); a new plain file under stores/ only warns', async () => {
    const a = await cycle((real) => { mkdirSync(join(real, '.treecontext', 'stores', 'real-project-abc123'), { recursive: true }) })
    expect(a.error?.message).toContain('stores/real-project-abc123')
    const { error, warned } = await cycle((real) => { writeFileSync(join(real, '.treecontext', 'stores', 'note.txt'), 'x') })
    expect(error).toBeNull()
    expect(warned.join('\n')).toContain('stores/note.txt')
  })

  it('a new shield/ file, a new top-level entry and a codex-hooks backup are seen (H-2)', async () => {
    const { error } = await cycle((real) => {
      const root = join(real, '.treecontext')
      mkdirSync(join(root, 'shield'), { recursive: true })
      writeFileSync(join(root, 'shield', 'new.json'), `{"p":"${tmpdir()}/x"}`)
      writeFileSync(join(root, 'codex-hooks.json.original-2026'), `{"p":"${tmpdir()}/y"}`)
      mkdirSync(join(root, 'brand-new-dir'))
      writeFileSync(join(root, 'brand-new-dir', 'f'), `${tmpdir()}`)
    })
    expect(error?.message).toContain('shield/new.json')
    expect(error?.message).toContain('codex-hooks.json.original-2026')
    expect(error?.message).toContain('brand-new-dir')
  })

  it('TC_SUITE_HOME_GUARD=off does not turn these tests red (H-3)', async () => {
    const was = process.env['TC_SUITE_HOME_GUARD']
    process.env['TC_SUITE_HOME_GUARD'] = 'off'
    try {
      const { error } = await cycle(async (real) => { await productStore(real) })
      expect(error).not.toBeNull()
    } finally { if (was === undefined) delete process.env['TC_SUITE_HOME_GUARD']; else process.env['TC_SUITE_HOME_GUARD'] = was }
  })

  it('a bindings file written in the real home fails the run', async () => {
    const { error } = await cycle((real) => { writeFileSync(join(real, '.treecontext', 'bindings.json'), `{"cwd":"${tmpdir()}/p"}`) })
    expect(error?.message).toContain('bindings.json (created)')
  })

  it('what was made in the suite home is not a failure', async () => {
    const { error } = await cycle((_real, suite) => { mkdirSync(join(suite, '.treecontext', 'stores', 'fine'), { recursive: true }) })
    expect(error).toBeNull()
  })
})

describe('D1190: the per-file check and its exceptions', () => {
  it('writes a ledger line, claimed when traced and seen when not, for what appeared during the file', async () => {
    const real = mk()
    const suite = mk()
    mkdirSync(join(real, '.treecontext', 'stores'), { recursive: true })
    mkdirSync(join(real, '.treecontext', 'logs'), { recursive: true })
    const done = startFileCheck(real, suite, '/x/tests/some.test.ts')
    expect(done).not.toBeNull()
    const name = await productStore(real)
    writeFileSync(join(real, '.treecontext', 'logs', 'debug-someone-elses.log'), '{"cwd":"/home/dev/other"}')
    done!()
    const ledger = readLedger(suite)
    expect(ledger).toContain(`/x/tests/some.test.ts\tclaimed\tstores/${name}`)
    expect(ledger).toContain('/x/tests/some.test.ts\tseen\tlogs/debug-someone-elses.log')
    rmSync(ledgerPath(suite), { force: true })
  })

  it('a clean file leaves no ledger line', () => {
    const real = mk()
    const suite = mk()
    const done = startFileCheck(real, suite, '/x/tests/clean.test.ts')
    done!()
    expect(readLedger(suite)).toEqual([])
  })

  it('a named exception is not checked at all', () => {
    const real = mk()
    const suite = mk()
    REAL_HOME_EXCEPTIONS.set('reads-machine.test.ts', 'reads the live census on purpose')
    try {
      expect(startFileCheck(real, suite, '/x/tests/reads-machine.test.ts')).toBeNull()
      expect(startFileCheck(real, suite, '/x/tests/other.test.ts')).not.toBeNull()
    } finally { REAL_HOME_EXCEPTIONS.delete('reads-machine.test.ts') }
  })

  it('tracing: a changed file is never traced; a name or content naming the temp dir is', () => {
    const real = mk()
    mkdirSync(join(real, '.treecontext'), { recursive: true })
    writeFileSync(join(real, '.treecontext', 'bindings.json'), tmpdir())
    expect(traceEntry(real, 'bindings.json (changed)', [tmpdir()])).toBe(false)
    expect(traceEntry(real, 'bindings.json (created)', [tmpdir()])).toBe(true)
    expect(traceEntry(real, `stores/${tmpdir()}-x`, [tmpdir()])).toBe(true)
    expect(warnMessage(['logs/a'])).toContain('not a failure')
  })
})
