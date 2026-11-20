/**
 * What every charter shard shares: the host skips, the debt register
 * (wip-list.ts) and the run manifest. Each file of tests/journal/shards/
 * runs one feature of features/ through runCharterShard; gherkin-node-test's
 * reporter (vitest.config.ts) joins the shards into one run and writes the
 * manifest after a full run. Step bodies live in ./steps/, one definer
 * module per feature (composed ones are composed in the shard file); what a
 * wave shares sits beside this file (world.ts, capture-harness.ts,
 * install-harness.ts, sidecar-world.ts). The binding rule is in
 * tests/journal/README.md: steps drive the real library against a real
 * on-disk store, never a mock.
 *
 * A host that skips scenarios writes no manifest for the directory, and
 * says so (gherkin-node-test, "Scenarios the test file itself skips").
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'
import gnt from 'gherkin-node-test'
import { type Definer } from 'gherkin-node-test/vitest'
import { CHARTER_WIP } from './wip-list.js'
import { canMakePidSandbox } from './standins.js'
import { hostProbe, MACHINE_PID_NAMESPACE } from '../../src/persistence/process-probe.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))

// ── Host skips ──────────────────────────────────────────────────────────
// A scenario whose promise this host's OS cannot keep is SKIPPED here, by
// title and with its reason, never passed hollow: gherkin-node-test has no
// per-platform tag, and an early return inside a step would be green while
// proving nothing. An entry that names no scenario of a charter feature fails in tests/feature-guards.test.ts.
const WIN32_SKIPS: Record<string, string> = {
  // process-probe.ts reads no process start moment on win32 (startMoment
  // returns null): telling a reused process number from the worker needs
  // one. Windows is the host of D317's "a host whose process start moment
  // cannot be read" scenario, which runs here; exists() works on win32,
  // so a dead worker is still a phantom.
  "a reused process number is told from the worker by the process's start moment": 'win32: no process start moment (process-probe.ts)',
  'a live worker with its own start moment stays live': 'win32: no process start moment (process-probe.ts)',
  "a worker's re-run for its missing checkpoint is the same leg in the same lane": 'win32: the scenario asserts each process carries its start moment (process-probe.ts)',
  // D393: the promise is the worker's process group on Linux and macOS;
  // on Windows the door makes no group and ends the direct child alone.
  "a worker ended by the wrapper's timeout leaves no process of its group running [1]": 'win32: no process groups; only the direct child is ended (D393)',
  "a worker ended by a kill the door did not send, sent to the worker's process leaves no process of its group running [2]": 'win32: no process groups; only the direct child is ended (D393)',
  // Windows has no signals: a worker killed from outside ends with an exit
  // code, which the door reads as a worker that finished (retired, with a
  // summary row), never as a cut. The row for a worker that exits by
  // itself runs here; README, "Headless workers", states the limit (owner,
  // 2026-11-11).
  'a worker taken for a phantom while it ran is set right by its door when it is ended by a signal [2]': 'win32: no signals; a kill from outside reads as an exit with a code (README, Headless workers)',
}
// D403: the sandbox that numbers its own processes is Linux's, and these
// scenarios need a real one (the stand-in harness's PID_SANDBOX, a user and
// pid namespace `unshare` makes) and a suite run in the machine's own
// numbering, which the readers "outside the sandbox" are. A host that
// cannot make one (CI runners that restrict unprivileged user namespaces,
// macOS, Windows), or a suite run inside a container's numbering, shows
// them skipped with the reason, never green.
const D403_SANDBOX_SCENARIOS = [
  'a live worker is never retired as a phantom by a reader whose processes are numbered apart from its own, the worker inside a sandbox [1]',
  'a live worker is never retired as a phantom by a reader whose processes are numbered apart from its own, the reader inside a sandbox [2]',
  'a live worker is never retired as a phantom by a reader whose processes are numbered apart from its own, the worker registered by an earlier build, the reader inside a sandbox [3]',
  'a reader inside a sandbox says a worker outside it cannot be checked from there',
  'a worker whose sandbox has ended is retired as a phantom by a reader that can see the sandbox is gone',
  'a live worker is never retired as a phantom by a reader whose processes are numbered apart from its own, the worker inside a sandbox that shows the machine\'s processes as its own [4]',
]
const sandboxUnavailable = !canMakePidSandbox()
  ? `${process.platform}: this host cannot make a sandbox that numbers its own processes (an unprivileged user and pid namespace, D403)`
  : hostProbe.pidNamespace?.('self') !== MACHINE_PID_NAMESPACE
    ? 'this suite runs in a numbering of processes other than the machine\'s own (a container), where the readers outside the sandbox are not (D403)'
    : null
const HOST_SKIPS: Record<string, string> = process.platform === 'win32' ? { ...WIN32_SKIPS } : {}
if (sandboxUnavailable !== null) for (const sc of D403_SANDBOX_SCENARIOS) HOST_SKIPS[sc] = sandboxUnavailable

/** Every scenario title a host may skip, on any host: tests/feature-guards.test.ts
 *  checks that each names a scenario of a charter feature. The check that
 *  used to close the single runner (every skip names a scenario the run
 *  registered) cannot live in one shard, which sees only its own feature. */
export const ALL_HOST_SKIP_TITLES: string[] = [...Object.keys(WIN32_SKIPS), ...D403_SANDBOX_SCENARIOS]
type TestFn = (name: string, fn: () => unknown) => unknown
const hostTest = Object.assign((name: string, fn: () => unknown): unknown => {
  const hit = Object.keys(HOST_SKIPS).find((sc) => name.endsWith(` :: ${sc}`))
  if (hit === undefined) return (test as unknown as TestFn)(name, fn)
  return (test.skip as unknown as TestFn)(`${name} [host skip: ${HOST_SKIPS[hit]}]`, fn)
}, { skip: test.skip, todo: test.todo })
const { runFeatures } = gnt.bindRunner(hostTest) as { runFeatures: typeof import('gherkin-node-test/vitest').runFeatures }

/** Run one feature of features/ as its own test file. A feature with nothing bound yet (a whole-feature wip ruling) passes no definer. */
export function runCharterShard(base: string, definer?: Definer<any>): void {
  runFeatures(join(HERE, '../../features'), definer === undefined ? {} : { [base]: definer }, {
    only: [base],
    manifest: join(HERE, '../../run-manifest.ndjson'),
    wip: CHARTER_WIP,
  })
}
