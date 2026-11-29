/**
 * The read of an imported workflow run (D652, D1482, D1525; unit
 * fx18-import, the owner's ruling 7 of 2026-11-28): a workflow run's export
 * carries one row of the run's state as the exporting store's census read
 * it, and the importing store's read of the run shows that state, marked
 * as imported and as the exporter's account, with its count and that the
 * subagents not yet ended have no summary; a file that carried no such row
 * reads as not carrying it, never as "0 subagents".
 *
 * Every store is a recording replayed through this build's hooks
 * (tests/fixtures/claude-code-hooks): workflow-main-agent-works-alongside
 * (2.1.328) cut at line 33, a run open with a subagent ended and two not
 * yet ended; workflow-relaunch-of-finished-run (2.1.328), exported open
 * (line 11), closed by its result (line 14) and open again after its
 * relaunch (line 17); workflow-worker-starts-a-worker (2.1.330) with this
 * build's own ticket door starting a worker under its subagent, as
 * tests/workflow-export-no-import.test.ts makes it; workflow-stopped-by-tool
 * (2.1.327) replayed whole, a run stopped before finishing with one subagent
 * ended with a summary and two ended without a stop event. The counts each test
 * holds the read to are read from the exporting store by plain SQL, never
 * from the composer. The one exception is the wording of a resumed
 * subagent (no recording holds a workflow subagent resumed after its
 * summary: the only workflow resume recorded was refused by the client,
 * workflow-subagent-resume-refused): it is held on the pure functions with
 * a census given by hand, and said so there.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { buildHandoff, exportRun } from '../src/handoff.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { spawnWorker } from '../src/ticket-door.js'
import { runStateFactsOf, importedRunStateRead, RUN_STATE_NOT_CARRIED } from '../src/run-read.js'
import { runStateText } from '../src/run-export.js'
import type { RunCensus } from '../src/workflow-run-census.js'
import type { LaneRead } from '../src/subagent-endings.js'
import { homeEnv } from './helpers/home.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const sql = <T>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}

const ALONGSIDE = ['2.1.328', 'workflow-main-agent-works-alongside.ndjson'] as const
const RELAUNCH = ['2.1.328', 'workflow-relaunch-of-finished-run.ndjson'] as const
const WORKER = ['2.1.330', 'workflow-worker-starts-a-worker.ndjson'] as const
const STOPPED = ['2.1.327', 'workflow-stopped-by-tool.ndjson'] as const
const STATE = 'workflow-run-state'

const runOf = (events: Array<Record<string, unknown>>): string =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!.run

async function replayed(file: readonly [string, string], lines: (l: number) => boolean, w = world()): Promise<{ w: CaptureWorld; run: string; events: Array<Record<string, unknown>> }> {
  if (w.store === undefined) await openCaptureWorld(w)
  const events = recordedSession(file[0], file[1])
  replayRecordedSession(w, events, { lines })
  return { w, run: runOf(events), events }
}

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
function exported(w: CaptureWorld, run: string, name = 'run.json'): { path: string; name: string; file: Record<string, unknown> & { nodes: Array<Record<string, unknown> & { metadata: Record<string, unknown> }> } } {
  const dir = mkdtempSync(join(tmpdir(), 'tc-fx18i-'))
  dirs.push(dir)
  const path = join(dir, name)
  expect(exportRun(w.store!, { run, project: 'p', path: name, abs: path })).toMatchObject({ status: 'built', written: true })
  return { path, name, file: JSON.parse(readFileSync(path, 'utf8')) }
}
const importInto = async (w: CaptureWorld, f: { path: string; name: string }): Promise<Record<string, unknown>> =>
  await w.store!.importJson(readFileSync(f.path, 'utf8'), { label: f.name, handoff: { file: f.name, importer: 'me' }, fromFile: true } as never) as unknown as Record<string, unknown>
/** The reply an agent gets for the run, inline (the export tool's reply). */
const readOf = (w: CaptureWorld, run: string): Record<string, unknown> => JSON.parse(buildHandoff(w.store! as never, { run, form: 'skeleton', project: 'p', path: null, inlineLimit: 10_000 }).text) as Record<string, unknown>
const stateRows = (f: { nodes: Array<{ metadata: Record<string, unknown> }> }): Array<{ nodeId?: unknown; content?: unknown; metadata: Record<string, unknown> }> => f.nodes.filter((n) => n.metadata?.['kind'] === STATE)
/** The exporting store's lanes of the run, by plain SQL. */
const lanesOf = (w: CaptureWorld, run: string): Array<{ agent_id: string; stopped_at: number | null; ended: string | null }> =>
  sql(w, "SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ? AND agent_id != '' ORDER BY started_at", run)

describe('a workflow run\'s export carries the run\'s state as the exporting store held it (D1525)', () => {
  it('one row, its counts and its not-yet-ended subagents those of the store\'s lanes; an unchanged run exported twice is the same row', async () => {
    const { w, run } = await replayed(ALONGSIDE, (l) => l <= 33)
    const lanes = lanesOf(w, run)
    const live = lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id)
    expect(lanes.length, 'the run has subagents').toBe(3)
    expect(live.length, 'two of them not yet ended').toBe(2)
    const one = exported(w, run)
    const rows = stateRows(one.file)
    expect(rows).toHaveLength(1)
    const facts = rows[0]!.metadata['_run_state'] as Record<string, unknown>
    expect(facts['state']).toBe('open')
    expect(facts['held_by']).toBe(one.file['exported_by'])
    expect(facts['counts']).toEqual({ subagents: 3, ended_with_a_summary: 1, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 0, 'not yet ended': 2 })
    expect((facts['not_yet_ended'] as Array<{ agent_id: string }>).map((s) => s.agent_id).sort()).toEqual([...live].sort())
    expect(one.file['node_count'], 'the count is of the rows the file holds, the state row among them').toBe(one.file.nodes.length)
    // The whole form's warning states the file's true size, the state row counted.
    const gate = exportRun(w.store!, { run, form: 'whole', project: 'p', path: 'whole.json' }) as { status: string; entries: number }
    expect(gate.status).toBe('warning')
    const whole = w.store!.runRows(run, 'whole')
    expect(whole.nodes.filter((n) => (n.metadata as Record<string, unknown> | null)?.['kind'] === STATE)).toHaveLength(1)
    expect(gate.entries).toBe(whole.nodes.length)
    const two = exported(w, run)
    expect(stateRows(two.file)[0]!.nodeId).toBe(rows[0]!.nodeId)
    expect(stateRows(two.file)[0]!.content).toBe(rows[0]!.content)
  }, 180_000)

  it('a run a harness opened carries no state row, and its read in another store has no imported account', async () => {
    const a = world()
    await openCaptureWorld(a)
    await a.store!.openRun({ run: 'harness-run', by: 'harness' })
    const f = exported(a, 'harness-run')
    expect(f.file.nodes.length, 'the run exported').toBeGreaterThan(0)
    expect(stateRows(f.file)).toEqual([])
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, f)
    expect(readOf(b, 'harness-run')['imported_run_state']).toBeUndefined()
  }, 120_000)
})

describe('the importing store reads the run as the exporter held it, marked as imported (D652, D1482, D1525)', () => {
  it('in progress when exported, the count, each not yet ended named with no summary; nothing here settles it and its census stays empty', async () => {
    const { w: a, run } = await replayed(ALONGSIDE, (l) => l <= 33)
    const lanes = lanesOf(a, run)
    const live = lanes.filter((l) => l.stopped_at === null && l.ended === null).map((l) => l.agent_id)
    const f = exported(a, run)
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, f)
    const reply = readOf(b, run)
    const s = reply['imported_run_state'] as Record<string, unknown>
    expect(s['marked']).toBe('imported')
    expect(s['account']).toBe("the exporter's")
    expect(String(s['reads'])).toMatch(/^the account of the store that exported this run, as that store held it when it exported it: the file's claim/)
    expect(s['held_by']).toBe(f.file['exported_by'])
    expect(s['file']).toBe('run.json')
    expect(s['when_exported']).toBe('in progress when exported')
    expect((s['counts'] as Record<string, number>)['subagents']).toBe(lanes.length)
    expect((s['counts'] as Record<string, number>)['not yet ended']).toBe(live.length)
    const named = s['not_yet_ended'] as Array<{ agent_id: string; outcome: string }>
    expect(named.map((x) => x.agent_id).sort()).toEqual([...live].sort())
    expect(named.every((x) => x.outcome === 'not yet ended')).toBe(true)
    expect(String(s['no_summary'])).toMatch(/^the 2 subagents not yet ended when it was exported had left no summary of their current work/)
    expect((reply['run_by'] as { closed_by: unknown }).closed_by).toBeNull()
    expect(reply['run_read'], 'this store saw none of its subagents').toBeUndefined()
    expect(b.store!.runCensus(run), 'no lane, launch or open of its own (the census the line is made from)').toBeNull()
    // No summary of a not-yet-ended subagent is in this store at all.
    for (const id of live) {
      expect(sql(b, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND (json_extract(metadata_json, '$._writer_agent_id') = ? OR json_extract(metadata_json, '$._handoff_claims._writer_agent_id') = ?)", id, id)).toEqual([])
    }
  }, 180_000)

  it('a file made before this build (no state row) reads as not carrying the run\'s state, with no count at all', async () => {
    const { w: a, run } = await replayed(ALONGSIDE, (l) => l <= 33)
    const f = exported(a, run)
    const old = { ...f.file, nodes: f.file.nodes.filter((n) => n.metadata['kind'] !== STATE) }
    expect(old.nodes.length).toBe(f.file.nodes.length - 1)
    writeFileSync(f.path, JSON.stringify(old))
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, f)
    const s = readOf(b, run)['imported_run_state'] as Record<string, unknown>
    expect(s['marked']).toBe('imported')
    expect(s['carried']).toBe(false)
    expect(String(s['says'])).toMatch(/^the file this run was imported from did not carry the run's state/)
    expect(s['counts']).toBeUndefined()
    expect(JSON.stringify(s)).not.toMatch(/\b0\b/)
  }, 180_000)

  it('the same file twice is one account; a later export of a changed run is a second, and the read shows the newest by the run\'s own moments, not by import order', async () => {
    const a = world()
    const { run } = await replayed(RELAUNCH, (l) => l <= 11, a)
    const x1 = exported(a, run, 'x1.json')
    await replayed(RELAUNCH, (l) => l >= 12 && l <= 14, a)
    const x2 = exported(a, run, 'x2.json')
    await replayed(RELAUNCH, (l) => l >= 15 && l <= 17, a)
    const x3 = exported(a, run, 'x3.json')
    const states = [x1, x2, x3].map((x) => (stateRows(x.file)[0]!.metadata['_run_state'] as { state: string }).state)
    expect(states, 'open, closed by its result, open again after the relaunch').toEqual(['open', 'closed', 'open'])
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, x3)
    expect((await importInto(b, x3))['alreadyPresent'], 'the same file again lands nothing new').toBe(x3.file.nodes.length)
    await importInto(b, x1)
    await importInto(b, x2)
    expect(sql(b, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$.run') = ?", STATE, run)).toHaveLength(3)
    const reply = readOf(b, run)
    const s = reply['imported_run_state'] as Record<string, unknown>
    expect(s['when_exported'], 'the newest account, the relaunch, though the closed one was imported last').toBe('in progress when exported')
    expect(s['file']).toBe('x3.json')
    expect(s['accounts']).toBe(3)
    // A relaunch whose earlier close is in the file: no closer is named beside an account that says it was in progress.
    expect(sql(b, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ? AND session_key LIKE 'handoff:%'", run).length).toBeGreaterThan(0)
    expect((reply['run_by'] as { closed_by: unknown }).closed_by).toBeNull()
  }, 240_000)

  it('a round trip: the owning store sends only its own account, and its read has no imported one', async () => {
    const { w: a, run } = await replayed(ALONGSIDE, (l) => l <= 33)
    const first = exported(a, run)
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, first)
    const back = exported(b, run, 'b.json')
    expect(stateRows(back.file), 'the store that holds it by import sends the account on').toHaveLength(1)
    await importInto(a, back)
    expect(sql(a, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? AND session_key LIKE 'handoff:%'", STATE).length, 'the owner holds a copy of its own account by import').toBe(1)
    expect(readOf(a, run)['imported_run_state']).toBeUndefined()
    expect(a.store!.importedRunState(run), 'the store\'s own read of an imported account is none for a run it owns').toBeNull()
    const again = exported(a, run, 'again.json')
    const ids = again.file.nodes.map((n) => String(n.nodeId))
    expect(new Set(ids).size, 'no row twice in the file').toBe(ids.length)
    expect(stateRows(again.file)).toHaveLength(1)
    expect((stateRows(again.file)[0]!.metadata['_handoff_file']), 'its own fresh account, not the imported copy').toBeUndefined()
    expect(again.file['node_count']).toBe(again.file.nodes.length)
  }, 180_000)

  it('another hop: the third store reads the first exporter\'s account, from the second store\'s file', async () => {
    const { w: a, run } = await replayed(ALONGSIDE, (l) => l <= 33)
    const first = exported(a, run)
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, first)
    const hop = exported(b, run, 'b.json')
    const c = world()
    await openCaptureWorld(c)
    await importInto(c, hop)
    const s = readOf(c, run)['imported_run_state'] as Record<string, unknown>
    expect(s['held_by']).toBe(first.file['exported_by'])
    expect(s['when_exported']).toBe('in progress when exported')
    expect(s['file']).toBe('b.json')
    expect((s['counts'] as Record<string, number>)['not yet ended']).toBe(2)
  }, 180_000)

  it('a run that came with its workers: this store\'s own count says whose it is beside the exporter\'s account', async () => {
    const a = world()
    const { run, events } = await replayed(WORKER, (l) => [0, 10, 11].includes(l), a)
    await spawnWorker({
      store: a.store!, cwd: a.proj!, command: process.execPath, args: ['-e', "process.stdin.resume();process.stdout.write('ok')"],
      env: { ...homeEnv(a.home!), PATH: process.env['PATH'] ?? '' }, prompt: 'ok',
      ticket: { run: 'wfw1f', role: 'probe-worker', noKey: true, parent: { id: String(events[11]!['agent_id']) } },
    })
    const f = exported(a, run)
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, f)
    expect((b.store!.runCensus(run)?.workers ?? []).length, 'the worker crossed, so this store has a census of the run').toBeGreaterThan(0)
    const reply = readOf(b, run)
    const s = reply['imported_run_state'] as Record<string, unknown>
    expect((s['counts'] as Record<string, number>)['subagents']).toBe(lanesOf(a, run).length)
    const read = reply['run_read'] as Record<string, unknown>
    expect((read['counts'] as Record<string, number>)['subagents'], 'this store\'s own journal saw none start').toBe(0)
    expect(String(read['this_store_only'])).toMatch(/^this store's own journal, which saw no subagent of this run start; the exporter's account is imported_run_state/)
  }, 180_000)
})

describe('a run stopped before finishing, read in another store (D652, D1525; review10-import R-A, R-B, R-C)', () => {
  // workflow-stopped-by-tool (2.1.327), replayed whole: one subagent ended
  // with a summary and two ended without a stop event when the main agent
  // stopped the run with TaskStop. Every count, the newest moment and the
  // closer the importing store reads are held to the exporting store's own
  // rows by plain SQL (its lanes, their summaries, its launch row) and to
  // its own read of who closed the run.
  it('the importer\'s counts are the exporter\'s lanes by how each ended, its changed_at the exporter\'s newest moment, and its closer the exporter\'s', async () => {
    const a = world()
    await openCaptureWorld(a)
    clientRunFilesBeside(a, STOPPED[0], STOPPED[1])
    const { run } = await replayed(STOPPED, () => true, a)
    await drainStaging(a)
    const lanes = sql<{ agent_id: string; started_at: number; resumed_at: number | null; stopped_at: number | null; ended: string | null }>(a,
      "SELECT agent_id, started_at, resumed_at, stopped_at, ended FROM session_registry WHERE workflow_run = ? AND agent_id != ''", run)
    const summarized = (id: string): boolean => sql(a, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", id).length > 0
    const stopped = lanes.filter((l) => l.stopped_at !== null)
    const want = {
      subagents: lanes.length,
      ended_with_a_summary: stopped.filter((l) => summarized(l.agent_id)).length,
      stopped_leaving_no_summary: stopped.filter((l) => !summarized(l.agent_id)).length,
      ended_without_a_stop_event: lanes.filter((l) => l.stopped_at === null && l.ended === 'no-stop').length,
      'not yet ended': lanes.filter((l) => l.stopped_at === null && l.ended === null).length,
    }
    expect(want, 'the recording: one ended with a summary, two without a stop event').toEqual({ subagents: 3, ended_with_a_summary: 1, stopped_leaving_no_summary: 0, ended_without_a_stop_event: 2, 'not yet ended': 0 })
    const launch = sql<{ launched_at: number; ended_at: number | null; unlisted_at: number | null }>(a, 'SELECT launched_at, ended_at, unlisted_at FROM workflow_launches WHERE run = ?', run)
    expect(launch).toHaveLength(1)
    expect(launch[0]!.ended_at, 'no result line: the run was stopped').toBeNull()
    const written = sql<{ at: number | null }>(a, `SELECT MAX(created_at) AS at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IN (${lanes.map(() => '?').join(',')})`, ...lanes.map((l) => l.agent_id))[0]!.at
    const heard = Math.max(...lanes.flatMap((l) => [l.started_at, l.resumed_at ?? -Infinity]), written ?? -Infinity)
    const newest = Math.max(heard, launch[0]!.launched_at, launch[0]!.unlisted_at ?? -Infinity)
    expect(launch[0]!.unlisted_at, 'the run was unlisted after its subagents were last heard from').toBeGreaterThan(heard)
    const f = exported(a, run)
    const facts = stateRows(f.file)[0]!.metadata['_run_state'] as Record<string, unknown>
    expect(facts['state']).toBe('stopped before finishing')
    expect(facts['changed_at'], 'the newest moment of the run: its unlisting').toBe(newest)
    const closer = a.store!.runBy(run).closed_by
    expect(closer).toEqual({ state: 'no agent named', reads: 'stopped before finishing, with no agent named' })
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, f)
    expect(b.store!.runCensus(run), 'no lane, launch or open of its own').toBeNull()
    const reply = readOf(b, run)
    const s = reply['imported_run_state'] as Record<string, unknown>
    expect(s['when_exported']).toBe('stopped before finishing, when exported')
    expect(s['counts']).toEqual(want)
    expect(s['no_summary'], 'none was not yet ended').toBeUndefined()
    expect((reply['run_by'] as { closed_by: unknown }).closed_by, 'the closer the exporter read').toEqual(closer)
    expect(b.store!.runBy(run).closed_by).toEqual(closer)
  }, 240_000)
})

describe('a resumed subagent not yet ended (wording only, on the pure functions)', () => {
  // No recording holds a workflow subagent resumed after its summary (the
  // only one recorded was refused by the client), so this census is given
  // by hand and only the words are held: the counts and the flag come from
  // the lane's resumed_at, as subagent-endings.ts reads a resumed lane.
  const lane = (id: string, outcome: string, resumedAt: number | null): LaneRead => ({ agent_id: id, outcome, resumed_at: resumedAt, started_at: 1, summary: null } as unknown as LaneRead)
  const census = {
    run: 'r', open: null, openSession: null, chain: [], runFileFound: false, gaps: new Map(), closedAt: null, closed: false, launches: 1, launchedAt: [5],
    notYetKnown: 1, lastHeard: 9, unlistedAt: null, archived: [], down: { seconds: 3, lost: 2 },
    lanes: [lane('s1', 'ended with a summary', null), lane('s2', 'not yet ended', 7)],
    subagents: [{ id: 's1', label: null }, { id: 's2', label: 'step two' }],
  } as unknown as RunCensus

  it('says the summary of an earlier ending crossed, and keeps the exporter\'s qualifications of its count', () => {
    const facts = runStateFactsOf(census, 'x@y', 10)
    expect(facts.not_yet_ended).toEqual([{ agent_id: 's2', label: '"step two"', resumed: true }])
    expect(facts.changed_at).toBe(9)
    expect(runStateText(facts)).toContain('had left no summary of its current work, so none crossed with the run; 1 of them was resumed, and the summary of an earlier ending crossed as an imported row.')
    const read = importedRunStateRead({ facts, file: 'f.json', importedAt: 11, nodeId: 'n' }, [{ facts, file: 'f.json', importedAt: 11, nodeId: 'n' }])
    expect(String(read['no_summary'])).toContain('1 of them was resumed, and the summary of an earlier ending crossed as an imported row')
    expect((read['not_yet_ended'] as Array<Record<string, unknown>>)[0]).toMatchObject({ agent_id: 's2', label: { text: '"step two"' }, resumed: true })
    expect((read['run_not_yet_known'] as { lanes: number }).lanes).toBe(1)
    expect(String((read['journal_down'] as { says: string }).says)).toContain('2 events were lost there, so these counts may be short')
  })

  it('the not-carried read has no count', () => {
    expect(RUN_STATE_NOT_CARRIED['counts']).toBeUndefined()
  })
})

