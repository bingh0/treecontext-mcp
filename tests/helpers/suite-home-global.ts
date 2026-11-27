/**
 * Vitest globalSetup: the whole run gets a temp home (see real-home-guard.ts),
 * and the end of the run fails when anything was created under the real
 * ~/.treecontext meanwhile. Runs in the main process, before any worker.
 */
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { REAL_HOME_VAR, SUITE_HOME_VAR, claimedEntries, diffRealHome, enterHome, guardMessage, judgeRealHome, ledgerPath, readLedger, snapshotRealHome, warnMessage } from './real-home-guard.js'

export default function setup(): () => void {
  // A nested run (a test that starts vitest) keeps the outer run's guard.
  if (process.env[SUITE_HOME_VAR] !== undefined) return () => {}
  const real = homedir()
  const suite = mkdtempSync(join(tmpdir(), 'tc-suite-home-'))
  mkdirSync(join(suite, '.treecontext'), { recursive: true })
  const before = snapshotRealHome(real)
  process.env[REAL_HOME_VAR] = real
  process.env[SUITE_HOME_VAR] = suite
  enterHome(suite)
  return () => {
    const found = diffRealHome(before, snapshotRealHome(real))
    const ledger = readLedger(suite)
    // Judge before the suite home goes: tracing names the suite home.
    const { traced, untraced } = judgeRealHome(real, found, suite, claimedEntries(ledger))
    rmSync(suite, { recursive: true, force: true })
    rmSync(ledgerPath(suite), { force: true })
    if (untraced.length > 0) console.warn(warnMessage(untraced))
    if (traced.length > 0 && process.env['TC_SUITE_HOME_GUARD'] !== 'off') {
      process.exitCode = 1
      throw new Error(guardMessage(traced, ledger))
    }
  }
}
