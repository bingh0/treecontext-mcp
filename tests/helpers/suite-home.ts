/**
 * Vitest setup file, first in the list: names the test file that made
 * something under the real home (tests/helpers/real-home-guard.ts). The temp
 * home itself comes from the global setup, which sets it in the main process
 * before a worker exists, so the worker (a fork or a thread) and its children
 * begin in it and no module freezes the real home as it loads; a test that
 * redirects its own home later does, through redirectHome, and gets the
 * suite's home back from it.
 */
import { afterAll, expect } from 'vitest'
import { REAL_HOME_EXCEPTIONS, REAL_HOME_VAR, SUITE_HOME_VAR, appendLedger, diffRealHome, snapshotRealHome } from './real-home-guard.js'

const suite = process.env[SUITE_HOME_VAR]
const real = process.env[REAL_HOME_VAR]
if (suite !== undefined && real !== undefined) {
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
