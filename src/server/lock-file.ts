import { randomBytes } from 'node:crypto'
import { readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'

// ── A lock file beside a record (install-state.json, bindings.json) ───────
//
// A lock is a file created exclusively ('wx') holding `<pid> <random>\n`,
// one holder's token. It is judged stale when the pid it names is gone, or
// when it has stood past the lock's own age (a pid reused by another process,
// or a lock whose content cannot be read as a pid: an older build's that died
// before writing, or a file that is not a lock). A live holder is never
// broken before that age. An older build's lock, which holds a bare pid,
// reads the same way.
//
// A read and then an unlink are two steps, and between them a waiter that
// judged the same lock stale can remove it and take a fresh one, which the
// unlink would then remove: two holders, and an update lost (six processes
// over one stale install-record lock kept 26 updates of 30). So every removal
// of a lock, a takeover's and a holder's own release, re-reads and unlinks it
// holding a guard file beside it (`<lock>.guard`, taken exclusively): no
// other removal can come between the read and the unlink, and no lock is
// created while the read one stands. A guard is held for a few file
// operations; only one whose holder died, or that stood past GUARD_STALE_MS,
// is taken over, so the gap is left only to a process dying inside a guard
// while another takes the guard over at that moment.

const GUARD_STALE_MS = 30_000

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** The content of `file` when it reads as stale (its pid gone, or older than `staleMs`); null when it is live or gone. */
function staleContent(file: string, staleMs: number): string | null {
  try {
    const held = readFileSync(file, 'utf8')
    const pid = Number.parseInt(held, 10)
    if (Number.isInteger(pid) && pid > 0 && !processAlive(pid)) return held
    return Date.now() - statSync(file).mtimeMs > staleMs ? held : null
  } catch { return null /* gone between the two reads */ }
}

/**
 * Unlink the lock only while it still holds `token`: 'removed', 'other' when
 * it holds another's token or is gone, 'busy' when another process is
 * removing it at this moment (its guard is held).
 */
export function removeHolding(lock: string, token: string): 'removed' | 'other' | 'busy' {
  const guard = `${lock}.guard`
  const mine = `${process.pid} ${randomBytes(8).toString('hex')}\n`
  try {
    writeFileSync(guard, mine, { flag: 'wx', mode: 0o600 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return 'busy'
    const held = staleContent(guard, GUARD_STALE_MS)
    try { if (held !== null && readFileSync(guard, 'utf8') === held) unlinkSync(guard) } catch { /* gone */ }
    return 'busy'
  }
  try {
    let held: string
    try { held = readFileSync(lock, 'utf8') } catch { return 'other' /* gone */ }
    if (held !== token) return 'other'
    try { unlinkSync(lock) } catch { return 'other' }
    return 'removed'
  } finally {
    try { if (readFileSync(guard, 'utf8') === mine) unlinkSync(guard) } catch { /* taken over as stale */ }
  }
}

/** Unlink the lock only while it still holds `token`: a fresh lock another waiter took after the stale one was judged stays. False also while another process is removing it. */
export function removeIfHolding(lock: string, token: string): boolean {
  return removeHolding(lock, token) === 'removed'
}

export interface LockRule {
  /** Past this age a lock is stale even when its pid reads as alive. */
  staleMs: number
  /** How long to wait for a live holder before giving up. */
  waitMs: number
  /** How long to sleep between looks at a live holder's lock. */
  pollMs: number
}

/**
 * Take the lock: the token to release it with, or null when a live holder
 * kept it past `waitMs`. A stale lock is taken over (only the one judged
 * stale is removed). An error creating the lock other than its existing
 * is thrown.
 */
export function acquireLock(lock: string, rule: LockRule): string | null {
  const deadline = Date.now() + rule.waitMs
  const token = `${process.pid} ${randomBytes(8).toString('hex')}\n`
  for (;;) {
    try {
      writeFileSync(lock, token, { flag: 'wx', mode: 0o600 })
      return token
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const stale = staleContent(lock, rule.staleMs)
    if (stale !== null && removeHolding(lock, stale) !== 'busy') continue
    if (Date.now() > deadline) return null
    sleepMs(stale !== null ? 5 : rule.pollMs)
  }
}

/** Let go of the lock: this holder's only, never one another took over (judged stale by its age) while it held. */
export function releaseLock(lock: string, token: string, waitMs: number): void {
  const until = Date.now() + waitMs
  while (removeHolding(lock, token) === 'busy' && Date.now() < until) sleepMs(5)
}
