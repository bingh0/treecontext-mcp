/**
 * A start barrier for child processes racing on one store (D1713): each
 * child says it is ready by an empty file `ready-<who>` in the barrier
 * folder, then waits for the file `go`. The test waits for every child's
 * ready file before it writes `go`, in place of a fixed sleep that stood
 * for "every child has booted" and that a loaded machine outlasts.
 *
 * The child side waits for `go` by the clock of its own (GO_WAIT_MS),
 * counted from its ready file: the slowest sibling's boot falls inside it.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** How long a ready child waits for `go`, and how long the test waits for
 *  every child to be ready: a hang guard, not a bound on any boot. */
export const GO_WAIT_MS = 120_000

/** Child side: say this child is ready, then wait (blocking) for `go`,
 *  looking for it every `pollMs`. */
export function readyThenAwaitGo(barrier: string, who: string, pollMs = 2): void {
  writeFileSync(join(barrier, `ready-${who}`), '')
  const deadline = Date.now() + GO_WAIT_MS
  while (!existsSync(join(barrier, 'go'))) {
    if (Date.now() > deadline) throw new Error('barrier go-file never appeared')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs)
  }
}

/** Test side: wait until `count` children are ready, then write `go`. A
 *  child that exits first (`gone` resolves) stops the wait: its own error
 *  is the one to see. */
export async function goWhenReady(barrier: string, count: number, gone: Promise<unknown>): Promise<void> {
  let ended = false
  void gone.then(() => { ended = true }, () => { ended = true })
  const deadline = Date.now() + GO_WAIT_MS
  for (;;) {
    const ready = readdirSync(barrier).filter((f) => f.startsWith('ready-')).length
    if (ready >= count) break
    if (ended) break
    if (Date.now() > deadline) throw new Error(`${ready} of ${count} children ready after ${GO_WAIT_MS} ms`)
    await new Promise((r) => setTimeout(r, 20))
  }
  writeFileSync(join(barrier, 'go'), '')
}
