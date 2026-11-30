/**
 * A driver process that ends itself abruptly at one step of a write
 * (install-record-driver.ts, bindings-driver.ts), and the test's reading of
 * how it ended. No vitest here: the drivers import it.
 *
 * `process.kill(process.pid, 'SIGKILL')` is an abrupt end on every system:
 * no exit handler, no `finally`, no flush. Only how the parent sees it
 * differs. On Linux and macOS the child reports the signal (`signal:
 * 'SIGKILL'`, no exit code). Windows has no signals: libuv ends the process
 * with TerminateProcess and exit code 1, so the parent sees `code: 1,
 * signal: null`, the same as a driver that threw. The line the driver writes
 * to stderr just before (synchronously, so it is in the pipe before the end)
 * tells the two apart on every system.
 */
import { writeSync } from 'node:fs'

const MARK = 'self-kill: ending abruptly'

/** End this process abruptly, after saying so on stderr. */
export function selfKill(): never {
  writeSync(2, `${MARK}\n`)
  process.kill(process.pid, 'SIGKILL')
  throw new Error('unreachable: the process was killed')
}

/** How a driver run ended, as the tests' execFile wrappers report it. */
export interface DriverEnd { code: number | null; signal: string | null; stderr: string }

/** Did the run end at its own abrupt kill, and nowhere else? The mark on every
 *  system; the signal's name only where the system has signals. */
export function endedBySelfKill(r: DriverEnd): boolean {
  if (!r.stderr.includes(MARK)) return false
  return process.platform === 'win32' ? r.code === 1 && r.signal === null : r.signal === 'SIGKILL'
}
