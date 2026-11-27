/**
 * The real-home guard (fix round 5, unit fx6-home; D1190).
 *
 * Found 2026-11-26: ~/.treecontext/stores held about 2,850 stores (3.9 GB),
 * nearly all made by this suite, named after the tests' temp project
 * directories. Tests redirected HOME with redirectHome and then asked for a
 * store path, but STORES_DIR (cli.ts), DEFAULT_STORES_DIR (tools/stores.ts)
 * and LOGS_DIR (debug.ts) freeze from homedir() as their module loads, which
 * is before the test body runs: the redirect came too late (G-8).
 *
 * The guard has three parts, none of which reads the real home on an
 * ordinary run beyond one directory listing at each end:
 *
 *  1. globalSetup (suite-home-global.ts) makes ONE temp home for the whole
 *     run and puts it in the HOME variables of the main process BEFORE any
 *     worker starts, so a worker, and every child it spawns from process.env,
 *     begins in the temp home, and a module that freezes homedir() at load
 *     freezes the temp one.
 *  2. a setup file (suite-home.ts) states it again at the top of every test
 *     file, ahead of the test's own imports (a worker thread would not see the
 *     parent's change in os.homedir()).
 *  3. the end of the run lists the real .treecontext again and fails the run,
 *     naming what appeared, when anything was created there (a store, a
 *     log, a bindings file, an install-state file). The file that made it is
 *     named when a per-file check saw it appear (candidates when files ran
 *     side by side).
 *
 * Caveat, said plainly: the real home belongs to a machine that may have a
 * live Claude Code session writing to it while the suite runs (a new project
 * makes a new store). The guard cannot tell that from a leaking test; it names
 * what appeared and the run's failure is the prompt to look.
 */
import { existsSync, mkdirSync, readdirSync, statSync, appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homeEnv } from './home.js'

/** The variables the globalSetup hands the workers. */
export const SUITE_HOME_VAR = 'TC_SUITE_HOME'
export const REAL_HOME_VAR = 'TC_SUITE_REAL_HOME'

/**
 * Test files that deliberately read the real machine, each with the reason.
 * A file here is not checked per file and may call realHome(). Empty today:
 * the census and doctor tests read stores they build in a temp home. Add a
 * file here only with its reason.
 */
export const REAL_HOME_EXCEPTIONS = new Map<string, string>()

/** The real home the run started from (null outside a vitest run). */
export function realHome(): string | null {
  return process.env[REAL_HOME_VAR] ?? null
}

/** Point this process's home variables at `home`. */
export function enterHome(home: string): void {
  for (const [key, value] of Object.entries(homeEnv(home))) process.env[key] = value
}

/** What the real .treecontext holds, cheaply: names and file stamps, no content. */
export interface RealHomeSnapshot {
  stores: Set<string>
  logs: Set<string>
  /** file name -> "mtimeMs:size", for the files a test must never write. */
  files: Map<string, string>
}

const WATCHED_FILES = ['bindings.json', 'install-state.json', 'install-state.db', 'install-state.made', 'config.toml']

function names(dir: string): Set<string> {
  try { return new Set(readdirSync(dir)) } catch { return new Set() }
}

function stamp(path: string): string | null {
  try { const s = statSync(path); return `${s.mtimeMs}:${s.size}` } catch { return null }
}

export function snapshotRealHome(home: string): RealHomeSnapshot {
  const root = join(home, '.treecontext')
  const files = new Map<string, string>()
  for (const f of WATCHED_FILES) { const s = stamp(join(root, f)); if (s !== null) files.set(f, s) }
  // bindings.d is a directory of files: each one's stamp, by name.
  const bd = join(root, 'bindings.d')
  for (const n of names(bd)) { const s = stamp(join(bd, n)); if (s !== null) files.set(`bindings.d/${n}`, s) }
  return { stores: names(join(root, 'stores')), logs: names(join(root, 'logs')), files }
}

/** What differs: created entries, and watched files that were created or changed. Deletions are not ours to judge. */
export function diffRealHome(before: RealHomeSnapshot, after: RealHomeSnapshot): string[] {
  const out: string[] = []
  for (const n of after.stores) if (!before.stores.has(n)) out.push(`stores/${n}`)
  for (const n of after.logs) if (!before.logs.has(n)) out.push(`logs/${n}`)
  for (const [f, s] of after.files) {
    const was = before.files.get(f)
    if (was === undefined) out.push(`${f} (created)`)
    else if (was !== s) out.push(`${f} (changed)`)
  }
  return out
}

/** Where the per-file checks leave their findings for the end-of-run check. */
export function ledgerPath(suiteHome: string): string {
  return join(suiteHome, '..', `${suiteHome.split(/[\\/]/).pop()}.ledger`)
}

export function appendLedger(suiteHome: string, testFile: string, found: string[]): void {
  mkdirSync(join(suiteHome, '..'), { recursive: true })
  appendFileSync(ledgerPath(suiteHome), `${testFile}\t${found.slice(0, 20).join(', ')}${found.length > 20 ? `, and ${found.length - 20} more` : ''}\n`)
}

export function readLedger(suiteHome: string): string[] {
  const p = ledgerPath(suiteHome)
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(l => l !== '') : []
}

/** The message the run fails with; pure, so it is tested without a run. */
export function guardMessage(found: string[], ledger: string[]): string {
  const head = `The test run created ${found.length} entr${found.length === 1 ? 'y' : 'ies'} under the REAL ~/.treecontext (first: ${found.slice(0, 10).join(', ')}${found.length > 10 ? ', ...' : ''}). A test reached the real home instead of the suite's temp home.`
  const who = ledger.length === 0
    ? 'No per-file check saw it appear: look at the files that spawn children with an explicit environment, or at a live session on this machine.'
    : `Seen appearing while these files ran (candidates when files ran side by side):\n  ${ledger.join('\n  ')}`
  return `${head}\n${who}`
}
