/**
 * A worker's tie to its starter (fix round 1 of the beta.5 gate, findings
 * 51 and 54; D1004): the run a tied worker belongs to is its starter's,
 * read through the tie when the run is read, never a second copy on the
 * worker's row that a later placement of the starter leaves stale.
 *  - 51: a starter first counted into one open workflow and placed in the
 *    other at its stop takes its worker with it;
 *  - 54: a worker tied by its door line to a worker that its ticket alone
 *    placed in the run is listed under it.
 * Replayed through the hooks install wires from the recordings of 2.1.328
 * and 2.1.330, with the real door running a stand-in worker.
 */
import { afterEach, beforeAll, afterAll, expect, it } from 'vitest'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf, replayedTranscriptPath } from './journal/standins.js'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, mkdtempSync, closeSync, openSync, writeFileSync, copyFileSync, symlinkSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { homeEnv } from './helpers/home.js'
import { mintTicket } from '../src/ticket.js'
import { spawnWorker } from '../src/ticket-door.js'
import { buildHandoff } from '../src/handoff.js'
import { legOf, WORKER_AGENT_ID } from '../src/persistence/leg-registry.js'
// esbuild through its JS API, not node_modules/.bin/esbuild: on Windows .bin holds
// a .cmd, a .ps1 and an extensionless sh script, and CreateProcess starts none of
// them (ENOENT), so the whole file failed in setup there.
import { buildSync } from 'esbuild'

const build = mkdtempSync(join(tmpdir(), 'worker-ties-cli-'))
beforeAll(() => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => join('src', f))
  symlinkSync(resolve('node_modules'), join(build, 'node_modules'), 'junction')
  copyFileSync('package.json', join(build, 'package.json'))
  buildSync({ entryPoints: files, format: 'esm', platform: 'node', target: 'node24', outbase: 'src', outdir: join(build, 'dist'), logLevel: 'error' })
})
afterAll(() => rmSync(build, { force: true, recursive: true }))

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
async function world(): Promise<CaptureWorld> {
  const w: CaptureWorld = { defer: (f) => cleanup.push(f) }
  await openCaptureWorld(w)
  return w
}
function read(w: CaptureWorld, sql: string, ...args: SQLInputValue[]): unknown[] {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...args) } finally { db.close() }
}
const rec = (version: string, name: string): Array<Record<string, unknown>> => recordedSession(version, name + '.ndjson')
type Events = ReturnType<typeof rec>
function fire(w: CaptureWorld, events: Events, lines: number[], sessionId: string, extra: { worker?: string; recordedWorker?: string; env?: Record<string, string> } = {}): void {
  for (const i of lines) {
    const recorded = events[i]!
    const payload = { ...recorded, cwd: w.proj, session_id: sessionId } as Record<string, unknown>
    for (const key of ['transcript_path', 'agent_transcript_path'] as const) {
      if (typeof recorded[key] === 'string') payload[key] = replayedTranscriptPath(w, recorded, key)
    }
    if (extra.worker) {
      const output = recorded['tool_response'] as { stdout: string }
      payload['tool_response'] = { ...output, stdout: output.stdout.replace(extra.recordedWorker ?? 'worker-d56b769f19d04e12', extra.worker) }
    }
    for (const cmd of installedCommandsFor(payload)) {
      const hook = hookDispatchOf(cmd)
      if (!hook) continue
      const input = join(w.home!, 'hook-input.json')
      writeFileSync(input, JSON.stringify(payload))
      const fd = openSync(input, 'r')
      const log = join(w.home!, 'hook-output')
      const output = openSync(log, 'w')
      try {
        const child = spawnSync(process.execPath, [join(build, 'dist/server/cli.js'), 'hook', hook, ...hookArgsOf(cmd)], {
          cwd: w.proj, env: { ...homeEnv(w.home!), TMPDIR: process.env['TMPDIR'] ?? '', PATH: process.env['PATH'] ?? '', ...extra.env },
          stdio: [fd, output, output], encoding: 'utf8', timeout: 10000,
        })
        expect(child.status, hook + ': ' + readFileSync(log, 'utf8') + String(child.error ?? '')).toBe(0)
      } finally { closeSync(fd); closeSync(output) }
    }
  }
}
const launch = (events: Events, line: number): string => (events[line]!['tool_response'] as { runId: string }).runId
const workerEnv = (w: CaptureWorld): Record<string, string> => ({ ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' })
const standIn = ['-e', "process.stdin.resume();process.stdout.write('ok')"]

it('51: a starter counted into one open workflow and placed in the other at its stop takes its tied worker with it', async () => {
  const waited = rec('2.1.330', 'workflow-1-subagent-1-worker')
  const parallel = rec('2.1.328', 'two-workflows-at-once')
  const w = await world()
  // The order is composed from two recordings (D634): each payload is
  // recorded, but no recording holds two open workflows with a worker.
  // The recorded workflow R is launched; its subagent A starts while a
  // second workflow X (another recording's launch) is open beside it.
  fire(w, waited, [0, 2], 'S1')
  fire(w, parallel, [4], 'S1')
  fire(w, waited, [5], 'S1')
  const worker = await spawnWorker({
    store: w.store!, cwd: w.proj!, command: process.execPath, args: standIn, env: workerEnv(w), prompt: 'ok',
    ticket: { run: 'wfw1a', role: 'probe-worker', noKey: true, parent: { id: 'probe-parent' } },
  })
  expect(worker.exitCode, worker.line).toBe(0)
  fire(w, waited, [18], 'S1', { worker: worker.sessionId! })
  fire(w, waited, [4, 20, 21], 'S1')
  const agent = String(waited[5]!['agent_id'])
  const R = launch(waited, 4)
  const X = launch(parallel, 4)
  // A's stop placed it in R; the worker its call started is tied to it.
  expect(read(w, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: R }])
  expect(read(w, 'SELECT started_by FROM session_registry WHERE session_id = ?', worker.sessionId!)).toEqual([{ started_by: agent }])
  // The worker reads as R's, once, under A; X has none.
  expect(w.store!.runCensus(R)?.workers?.map((x) => [x.id, x.under])).toEqual([[worker.sessionId, agent]])
  expect(w.store!.runCensus(X)?.workers ?? []).toEqual([])
  // Its registration names R as the run its starter belongs to.
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    expect(legOf(db as never, { sessionId: worker.sessionId!, agentId: WORKER_AGENT_ID })?.startedBy?.workflowRun).toBe(R)
  } finally { db.close() }
  // No second copy of the run is left on the worker's row to go stale.
  expect(read(w, 'SELECT worker_of_run FROM session_registry WHERE session_id = ?', worker.sessionId!)).toEqual([{ worker_of_run: null }])
}, 120000)

it('54: a worker tied by its door line to a worker its ticket alone placed is listed under it, and travels with the run', async () => {
  const nested = rec('2.1.330', 'workflow-worker-starts-a-worker')
  const w = await world()
  fire(w, nested, [0, 10, 11], 'S1')
  const agent = String(nested[11]!['agent_id'])
  const ticketFor = (parent: string): { run: string; role: string; noKey: boolean; parent: { id: string } } => ({ run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: parent } })
  const spawn = (parent: string): ReturnType<typeof spawnWorker> => spawnWorker({ store: w.store!, cwd: w.proj!, command: process.execPath, args: standIn, env: workerEnv(w), ticket: ticketFor(parent), prompt: 'ok' })
  // The outer worker P: the journal misses its starting call, so its
  // ticket alone places it under A.
  const outer = await spawn(agent)
  expect(outer.exitCode).toBe(0)
  const outerEnv = { TREECONTEXT_TICKET: mintTicket(ticketFor(agent)), TREECONTEXT_WORKER_SESSION: outer.sessionId! }
  fire(w, nested, [27], 'S2', { env: outerEnv })
  // P's client session S2 starts C, whose door line names it.
  const inner = await spawn('S2')
  expect(inner.exitCode).toBe(0)
  fire(w, nested, [36], 'S2', { env: outerEnv, worker: inner.sessionId!, recordedWorker: 'worker-9ffbfa89be434731' })
  const run = launch(nested, 10)
  expect(read(w, 'SELECT started_by FROM session_registry WHERE session_id = ?', inner.sessionId!)).toEqual([{ started_by: outer.sessionId }])
  const census = w.store!.runCensus(run)?.workers ?? []
  expect(census.map((x) => [x.id, x.under, x.placedBy === 'declared'])).toEqual([
    [outer.sessionId, agent, true],
    [inner.sessionId, outer.sessionId, false],
  ])
  // The run's export carries both, C naming the run through its starter.
  const text = buildHandoff(w.store!, { run, form: 'skeleton', project: 'probe', path: 'run.json' }).text
  const legs = (JSON.parse(text).nodes as Array<{ metadata: Record<string, unknown> }>)
    .filter((n) => n.metadata['kind'] === 'leg-registration')
    .map((n) => JSON.stringify(n.metadata))
  expect(legs.some((m) => m.includes(inner.sessionId!) && m.includes(`"workflow_run":"${run}"`))).toBe(true)
  // A receiving store reads the same tree from the imported registrations.
  const receiver = await world()
  await receiver.store!.importJson(text, { handoff: { file: 'run.json', importer: 'S3' }, fromFile: true })
  expect((receiver.store!.runCensus(run)?.workers ?? []).map((x) => [x.id, x.under]).sort()).toEqual([
    [inner.sessionId, outer.sessionId],
    [outer.sessionId, agent],
  ].sort())
}, 120000)
