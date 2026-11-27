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
 *  2. a setup file (suite-home.ts) takes a listing at the top of every test
 *     file and another after it, to name the file that made something.
 *  3. the end of the run lists the real .treecontext again (every top-level
 *     entry, stores/, logs/, shield/, bindings.d/ and five watched files).
 *     A new directory directly under the real stores/ FAILS the run whatever it
 *     holds (C-1: a leaked store is named `<temp basename>-<hash>` and its files
 *     rarely name the temp directory, so tracing by content missed it). Any other
 *     new entry that can be TRACED to this run (its name, or the head of
 *     its file, or of the files in its directory, names the suite home or the
 *     system temp directory, which every test project lives under; or a
 *     per-file check traced it) FAILS the run, naming it and the files that
 *     ran while it appeared. A new entry that cannot be traced (a live
 *     session's debug log, a real project's new store) only WARNS, listed, so
 *     a developer with live sessions gets a green run and a visible list
 *     (D878 decision on H-11). A changed bindings.json or install-state file
 *     is a warning too, unless it was created with a traced content.
 *
 * What the guard cannot see (D1190): writes INTO an existing real store, an
 * existing log, ~/.claude or anything else outside .treecontext. Live
 * sessions write those all the time and no cheap check tells them from a
 * test. Only the temp home protects them.
 */
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, statSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
  /** every top-level name under .treecontext */
  top: Set<string>
  stores: Set<string>
  logs: Set<string>
  shield: Set<string>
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
  return { top: names(root), stores: names(join(root, 'stores')), logs: names(join(root, 'logs')), shield: names(join(root, 'shield')), files }
}

/** What differs: created entries, and watched files that were created or changed. Deletions are not ours to judge. */
export function diffRealHome(before: RealHomeSnapshot, after: RealHomeSnapshot): string[] {
  const out: string[] = []
  const handled = new Set(['stores', 'logs', 'shield', 'bindings.d', ...WATCHED_FILES])
  for (const n of after.top) if (!before.top.has(n) && !handled.has(n)) out.push(n)
  for (const n of after.top) if (!before.top.has(n) && (n === 'stores' || n === 'logs' || n === 'shield' || n === 'bindings.d')) out.push(n)
  for (const n of after.shield) if (!before.shield.has(n)) out.push(`shield/${n}`)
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

/** One line per file: file, 'claimed' (traced to the run) or 'seen' (could be a live session), entries. */
export function appendLedger(suiteHome: string, testFile: string, found: string[], kind: 'claimed' | 'seen' = 'seen'): void {
  mkdirSync(join(suiteHome, '..'), { recursive: true })
  appendFileSync(ledgerPath(suiteHome), `${testFile}\t${kind}\t${found.slice(0, 20).join(', ')}${found.length > 20 ? `, and ${found.length - 20} more` : ''}\n`)
}

export function readLedger(suiteHome: string): string[] {
  const p = ledgerPath(suiteHome)
  return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(l => l !== '') : []
}

const HEAD_BYTES = 64 * 1024

function head(path: string): string {
  let fd = -1
  try {
    fd = openSync(path, 'r')
    const buf = Buffer.alloc(HEAD_BYTES)
    const n = readSync(fd, buf, 0, HEAD_BYTES, 0)
    return buf.subarray(0, n).toString('latin1')
  } catch { return '' } finally { if (fd >= 0) try { closeSync(fd) } catch { /* ignore */ } }
}

/** The strings that mark an entry as this run's: the suite home and the system temp directory. */
export function traceNeedles(suiteHome: string): string[] {
  return [...new Set([suiteHome, tmpdir()].filter(n => n.length > 1))]
}

/**
 * Whether a new entry (a path relative to the real .treecontext, optionally
 * with a " (created)" or " (changed)" suffix) can be traced to this run: its
 * name, the head of its file, or the heads of the files directly in its
 * directory name a needle. A changed file is never traced (it held other
 * paths before).
 */
export function traceEntry(home: string, entry: string, needles: string[]): boolean {
  if (entry.endsWith(' (changed)')) return false
  const rel = entry.replace(/ \((created|changed)\)$/, '')
  const has = (text: string): boolean => needles.some(n => text.includes(n))
  if (has(rel)) return true
  const path = join(home, '.treecontext', rel)
  let st
  try { st = statSync(path) } catch { return false }
  if (st.isFile()) return has(head(path))
  if (!st.isDirectory()) return false
  for (const n of names(path)) {
    if (has(n)) return true
    const child = join(path, n)
    try { if (statSync(child).isFile() && has(head(child))) return true } catch { /* ignore */ }
  }
  return false
}

export interface Judgement { traced: string[]; untraced: string[] }

/** Split new entries into those traced to the run (fail) and those that cannot be (warn). */
export function judgeRealHome(home: string, found: string[], suiteHome: string, claimed: string[] = []): Judgement {
  const needles = traceNeedles(suiteHome)
  const traced: string[] = []
  const untraced: string[] = []
  for (const e of found) (claimed.includes(e) || isNewStoreDir(home, e) || traceEntry(home, e, needles) ? traced : untraced).push(e)
  return { traced, untraced }
}

/**
 * Whether a new entry is a directory directly under the real stores/. Such a
 * directory FAILS the run whatever it holds (fix round 5, third pass, C-1).
 * The suite's leaked stores are named `<temp basename>-<hash>` and hold
 * nothing that names the temp directory, so tracing them by content found
 * 4 of 25; tracing by name needs the project directory, which the test has
 * removed by the end of the run. A developer who opens a brand-new project in
 * a live session during a run gets one red run, with the reason and the way
 * to allow it (TC_SUITE_HOME_GUARD=off) in the message.
 */
export function isNewStoreDir(home: string, entry: string): boolean {
  const m = /^stores\/([^/]+)$/.exec(entry)
  if (m === null) return false
  try { return statSync(join(home, '.treecontext', 'stores', m[1]!)).isDirectory() } catch { return false }
}

/**
 * The body of a test file's setup (suite-home.ts): list the real home now and
 * return the afterAll body, which writes what appeared to the ledger ('claimed'
 * when traced). Null for a file in REAL_HOME_EXCEPTIONS (not checked).
 */
export function startFileCheck(real: string, suite: string, file: string): (() => void) | null {
  const exempt = [...REAL_HOME_EXCEPTIONS.keys()].some(f => file.replaceAll('\\', '/').endsWith(`tests/${f}`))
  if (exempt) return null
  const before = snapshotRealHome(real)
  return () => {
    const { traced, untraced } = judgeRealHome(real, diffRealHome(before, snapshotRealHome(real)), suite)
    if (traced.length > 0) appendLedger(suite, file, traced, 'claimed')
    if (untraced.length > 0) appendLedger(suite, file, untraced, 'seen')
  }
}

/** The ledger's claimed entries, for the end-of-run judgement. */
export function claimedEntries(ledger: string[]): string[] {
  return ledger.flatMap(l => { const [, kind, list] = l.split('\t'); return kind === 'claimed' && list ? list.split(', ') : [] })
}

/** The message the run fails with; pure, so it is tested without a run. */
export function guardMessage(found: string[], ledger: string[]): string {
  const head = `The test run created ${found.length} entr${found.length === 1 ? 'y' : 'ies'} under the REAL ~/.treecontext that trace to this run (first: ${found.slice(0, 10).join(', ')}${found.length > 10 ? ', ...' : ''}). A test reached the real home instead of the suite's temp home. Any new directory under the real stores/ fails the run, whatever it holds; if it is a real project's store made by a live session while the run went (not a test), run again, or allow it once with TC_SUITE_HOME_GUARD=off.`
  const who = ledger.length === 0
    ? 'No per-file check saw it appear: look at the files that spawn children with an explicit environment.'
    : `Seen appearing while these files ran (candidates when files ran side by side):\n  ${ledger.join('\n  ')}`
  return `${head}\n${who}`
}

/** The warning for entries that cannot be traced to the run (a live session's log, a real project's store). */
export function warnMessage(untraced: string[]): string {
  return `treecontext real-home guard: ${untraced.length} new entr${untraced.length === 1 ? 'y' : 'ies'} under the real ~/.treecontext that cannot be traced to this run (a live session's log or store, most likely; not a failure): ${untraced.slice(0, 10).join(', ')}${untraced.length > 10 ? ', ...' : ''}`
}
