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
import { REAL_HOME_VAR, SUITE_HOME_VAR, startFileCheck } from './real-home-guard.js'

const suite = process.env[SUITE_HOME_VAR]
const real = process.env[REAL_HOME_VAR]
if (suite !== undefined && real !== undefined) {
  const done = startFileCheck(real, suite, expect.getState().testPath ?? 'unknown file')
  if (done !== null) afterAll(done)
}
