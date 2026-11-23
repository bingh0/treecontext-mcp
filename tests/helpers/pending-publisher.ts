/**
 * A child process that keeps held events beside a store as a hook does
 * (persistence/held-events.ts pendHeldEvent), for the publication tests
 * (tests/held-events-publication.test.ts). Arguments: the store's path, the
 * session, a name for this writer, how many events, and optionally the
 * step of publication at which it dies (`after-temp`, `after-link`,
 * `before-unlink`: exit 9 there, as a crash would end it) and a pause
 * between events (ms). Each event's ledger id is `<writer>-<n>`, in order.
 */
import { pendHeldEvent } from '../../src/persistence/held-events.js'
import { publicationSeams } from '../../src/persistence/pending-events.js'

const [dbPath, session, writer, count, crashAt, pauseMs] = process.argv.slice(2)
const die = (): never => process.exit(9)
if (crashAt === 'after-temp') publicationSeams.afterTemp = die
if (crashAt === 'after-link') publicationSeams.afterLink = die
if (crashAt === 'before-unlink') publicationSeams.beforeUnlink = die
const pause = Number(pauseMs ?? 0)
const sleep = (ms: number): void => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }
for (let n = 0; n < Number(count); n++) {
  const kept = pendHeldEvent(dbPath!, {
    kind: 'stop-failure', sessionId: session!, payload: JSON.stringify({ hook_event_name: 'StopFailure', session_id: session, writer, n }),
    receivedAt: Date.now() / 1000, ledgerId: `${writer}-${n}`,
  })
  if (kept !== 'whole') { process.stderr.write(`not kept: ${writer}-${n} (${kept})\n`); process.exit(3) }
  sleep(pause)
}
