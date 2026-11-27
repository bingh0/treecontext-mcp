/**
 * Vitest setup file, first in the list: every test file starts in the
 * suite's temp home (tests/helpers/real-home-guard.ts says why), before any
 * of its imports, and a per-file check names a file that made something under
 * the real home. A test that redirects its own home later still does, through
 * redirectHome, and gets the suite's home back from it.
 */
import { afterAll, expect } from 'vitest'
import { REAL_HOME_EXCEPTIONS, REAL_HOME_VAR, SUITE_HOME_VAR, appendLedger, diffRealHome, enterHome, snapshotRealHome } from './real-home-guard.js'

const suite = process.env[SUITE_HOME_VAR]
const real = process.env[REAL_HOME_VAR]
if (suite !== undefined && real !== undefined) {
  enterHome(suite)
  const file = expect.getState().testPath ?? 'unknown file'
  const exempt = [...REAL_HOME_EXCEPTIONS.keys()].some(f => file.replaceAll('\\', '/').endsWith(`tests/${f}`))
  if (!exempt) {
    const before = snapshotRealHome(real)
    afterAll(() => {
      const found = diffRealHome(before, snapshotRealHome(real))
      if (found.length > 0) appendLedger(suite, file, found)
    })
  }
}
