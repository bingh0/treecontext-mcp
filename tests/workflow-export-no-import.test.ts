/**
 * A store with NO import writes the same run export as before the run
 * read learned to flag imported workers (D957, D343): the export of a
 * workflow run whose subagent started a worker through this build's own
 * door is compared with a committed file, `tests/expected/run-export-no-import.json`,
 * written by the build at 71e09c5 for the same store. Ids this build
 * mints per run and the moments of the run are replaced by fixed tokens
 * before the comparison, in both the file and the export.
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

/** The store's exports of the run, ids and moments made fixed. */
async function exportsOfNoImportStore(): Promise<string> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const nested = recordedSession('2.1.330', 'workflow-worker-starts-a-worker.ndjson')
  replayRecordedSession(w, nested, { sessionId: 'S1', lines: (l) => [0, 10, 11].includes(l) })
  const outer = await spawnWorker({
    store: w.store!, cwd: w.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
    env: { ...homeEnv(w.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
    ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: String(nested[11]!['agent_id']) } },
  })
  const e = nested[10]!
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
    fixed.forEach((s, i) => { t = t.split(s).join(`<fixed-${i}>`) })
    return t
      .replace(/"last_heard":\s*"[^"]*"/g, '"last_heard": "<time>"')
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<iso>')
      .replace(/"(?:[a-z_]*(?:_at|At)|moment|ts|time)":\s*[\d.]+/g, (m) => m.replace(/[\d.]+$/, '0'))
      .replace(/"exported_by":\s*"[^"]*"/g, '"exported_by": "<exporter>"')
      .replace(/\b[0-9a-f]{32}\b/g, (h) => { if (!hexes.has(h)) hexes.set(h, `<id-${hexes.size + 1}>`); return hexes.get(h)! })
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
  }).join('\n----\n')
}

describe('a store with no import writes the run export it wrote before the imported flag (D957, D343)', () => {
  it('its skeleton and whole exports, as the handoff and as the run rows, equal the committed file of 71e09c5', async () => {
    const got = await exportsOfNoImportStore()
    if (process.env['WRITE_EXPECTED'] !== undefined) writeFileSync(process.env['WRITE_EXPECTED'], got)
    expect(got).toBe(readFileSync(EXPECTED, 'utf8'))
  }, 180_000)
})
