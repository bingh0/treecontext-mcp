/** The machine's one time factor for waits: 1 when unset, larger on a loaded or slow machine. */
const SCALE = Number(process.env['ABDD_TIME_SCALE'] || 1) || 1

/**
 * Wait until `done` holds, at most `ms` (times ABDD_TIME_SCALE), looking every 25 ms, and return whether it did.
 * For what another process, or this one's own event loop, does a moment after the sign a test waits for (a file):
 * the assertion that follows is the test's, exact as before, and says what was there when the wait ran out.
 */
export async function waitUntil(done: () => boolean, ms = 20_000): Promise<boolean> {
  const deadline = Date.now() + ms * SCALE
  while (!done()) {
    if (Date.now() > deadline) return false
    await new Promise((r) => setTimeout(r, 25))
  }
  return true
}
