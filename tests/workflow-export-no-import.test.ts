/**
 * A store with NO import writes the same run export as before the run
 * read learned to flag imported workers (D957, D343): the export of a
 * workflow run whose subagent started a worker through this build's own
 * door is compared with a committed file, `tests/expected/run-export-no-import.json`,
 * written by the build at 71e09c5 for the same store; a second shape, a
 * run cleared in the middle, with `run-export-no-import-clear.json`. To
 * remake a file, run this test in an extract of 71e09c5 with WRITE_EXPECTED
 * (first shape) or WRITE_EXPECTED_CLEAR (second) set to the file's path. Ids this build
 * mints per run, the moments of the run and the package version are replaced
 * by fixed tokens before the comparison, in both the file and the export.
 *
 * Since unit fx10-read (D572, D527) the files also hold what a lane read
 * and the run's `run_file` say of the client's run record: each lane's
 * `label` ("label unknown" where it was null), `client_status` and
 * `inner_workflow`, the run file's `client_status`, `inner_workflows` and
 * `lanes_say`, and "unknown: the prompt was not found". The files were
 * remade at that merge and compared line by line with 71e09c5's: those
 * lines are the whole difference, so a remake in an extract of 71e09c5
 * needs them added.
 *
 * Since unit fx18-import (D1525) each export of the run also carries, as its
 * last row, the run's state as this store's census read it at the export
 * (`workflow-run-state`), and the head's `holds` says so; `node_count` and
 * `total` count it. The files were remade then and compared with the ones
 * before: with that row, its clause in `holds` and the counts taken out (and
 * the `<id-n>` tokens renumbered), each of the four parts of both files is
 * the same. An extract of 71e09c5 no longer makes these files: remake them
 * with this build (WRITE_EXPECTED, WRITE_EXPECTED_CLEAR) and check the
 * difference the same way.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { buildHandoff } from '../src/handoff.js'
import { spawnWorker } from '../src/ticket-door.js'
import { homeEnv } from './helpers/home.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const EXPECTED = join(import.meta.dirname, 'expected', 'run-export-no-import.json')
const EXPECTED_CLEAR = join(import.meta.dirname, 'expected', 'run-export-no-import-clear.json')

/** The two shapes of run the golden covers: a worker under a subagent of
 *  the run (the recording of a subagent starting a worker), and a worker
 *  under a subagent with a /clear in the middle of the run (the recording
 *  of a workflow whose session was cleared while two subagents ran; the
 *  worker starts after the /clear, under the subagent that began before it). */
type Shape = 'worker-under-subagent' | 'worker-after-clear'
const SHAPES: Record<Shape, { file: string; session: string | undefined; lines: (l: number) => boolean; launch: number; parent: number }> = {
  'worker-under-subagent': { file: 'workflow-worker-starts-a-worker.ndjson', session: 'S1', lines: (l) => [0, 10, 11].includes(l), launch: 10, parent: 11 },
  'worker-after-clear': { file: 'workflow-worker-before-and-after-clear.ndjson', session: undefined, lines: (l) => l <= 44, launch: 8, parent: 9 },
}

/** The store's exports of the run, ids and moments made fixed. */
async function exportsOfNoImportStore(shape: Shape): Promise<string> {
  const sh = SHAPES[shape]
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const nested = recordedSession('2.1.330', sh.file)
  replayRecordedSession(w, nested, { ...(sh.session !== undefined ? { sessionId: sh.session } : {}), lines: sh.lines })
  const outer = await spawnWorker({
    store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
    env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
    ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: String(nested[sh.parent]!['agent_id']) } },
  })
  const e = nested[sh.launch]!
  const l = workflowLaunchOf(e['tool_name'], e['tool_response'])!
  const run = l.run
  const parts = [
    buildHandoff(w.store! as never, { run, form: 'skeleton', project: 'p', path: 'run.json' }).text,
    buildHandoff(w.store! as never, { run, form: 'whole', project: 'p', path: 'run.json' }).text,
    JSON.stringify(w.store!.runRows(run, 'skeleton')),
    JSON.stringify(w.store!.runRows(run, 'whole')),
  ]
  const fixed = [outer.sessionId, outer.summaryId, w.home, w.proj, hostname(), userInfo().username].filter((s): s is string => typeof s === 'string' && s.length > 0)
  const hexes = new Map<string, string>()
  return parts.map((p) => {
    let t = p
    // A path is also met as JSON wrote it: on Windows its separators are
    // backslashes, doubled once for each time the text was made a JSON string.
    const asJson = (s: string): string => JSON.stringify(s).slice(1, -1)
    fixed.forEach((s, i) => { for (const form of [asJson(asJson(s)), asJson(s), s]) t = t.split(form).join(`<fixed-${i}>`) })
    t = t.replace(/(<fixed-\d+>)\\+/g, '$1/')
    return t
      .replace(/"last_heard":\s*"[^"]*"/g, '"last_heard": "<time>"')
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<iso>')
      .replace(/"(?:[a-z_]*(?:_at|At)|moment|ts|time)":\s*[\d.]+/g, (m) => m.replace(/[\d.]+$/, '0'))
      .replace(/"exported_by":\s*"[^"]*"/g, '"exported_by": "<exporter>"')
      .replace(/"treecontext_version":\s*"[^"]*"/g, '"treecontext_version": "<version>"')
      .replace(/\b[0-9a-f]{32}\b/g, (h) => { if (!hexes.has(h)) hexes.set(h, `<id-${hexes.size + 1}>`); return hexes.get(h)! })
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
  }).join('\n----\n')
}

describe('a store with no import writes the run export it wrote before the imported flag (D957, D343)', () => {
  it('its skeleton and whole exports, as the handoff and as the run rows, equal the committed file of 71e09c5', async () => {
    const got = await exportsOfNoImportStore('worker-under-subagent')
    if (process.env['WRITE_EXPECTED'] !== undefined) writeFileSync(process.env['WRITE_EXPECTED'], got)
    expect(got).toBe(readFileSync(EXPECTED, 'utf8'))
  }, 180_000)

  it('a run whose session was cleared in the middle, with a worker under a subagent, equals its committed file of 71e09c5 too', async () => {
    const got = await exportsOfNoImportStore('worker-after-clear')
    if (process.env['WRITE_EXPECTED_CLEAR'] !== undefined) writeFileSync(process.env['WRITE_EXPECTED_CLEAR'], got)
    expect(got).toBe(readFileSync(EXPECTED_CLEAR, 'utf8'))
  }, 180_000)
})
