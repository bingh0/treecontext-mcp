/**
 * The newest account of an imported workflow run (D1525, D1550, D1551; unit
 * fx19-import, the second gate's rows C-1 and C-4, its probe
 * zz-probe-C-import.test.ts made a test). Two stores on this machine, each a
 * recording replayed through this build's hooks, as
 * tests/workflow-run-imported-state.test.ts makes them.
 *
 * The client's list drops a workflow and a later list names it again
 * (workflow-runs.ts noteListedTasks: "no settlement is final", D608, D914,
 * D991), with no subagent heard in between. Built as tests/workflow-runs.test.ts
 * builds its relist case: recorded payloads of one recording
 * (workflow-main-agent-works-alongside, 2.1.328), the order changed, under
 * the recording's own session id: the launch and its subagents' starts
 * (lines 0-20), the recording's own empty-list Stop (line 42), then its own
 * Stop whose list names the task (line 21). The relist clears the launch's
 * unlisted moment and moves nothing else the census holds, so before D1550
 * the account exported after it read older than the one before it, and an
 * account exported after it had the first account's id.
 *
 * The counts each test holds the read to are read from the exporting
 * store by plain SQL, never from the composer.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { buildHandoff, exportRun } from '../src/handoff.js'
import { workflowLaunchOf, namedAgainAtOf, runNamedAgainAt } from '../src/workflow-runs.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { RUN_STATE_NOT_CARRIED } from '../src/run-read.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const sql = <T>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const ALONGSIDE = ['2.1.328', 'workflow-main-agent-works-alongside.ndjson'] as const
const STATE = 'workflow-run-state'

const runOf = (events: Array<Record<string, unknown>>): string =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!.run

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
type FileOf = { path: string; name: string; file: Record<string, unknown> & { nodes: Array<Record<string, unknown> & { metadata: Record<string, unknown> }> } }
function exported(w: CaptureWorld, run: string, name = 'run.json'): FileOf {
  const dir = mkdtempSync(join(tmpdir(), 'tc-relist-imp-'))
  dirs.push(dir)
  const path = join(dir, name)
  expect(exportRun(w.store!, { run, project: 'p', path: name, abs: path })).toMatchObject({ status: 'built', written: true })
  return { path, name, file: JSON.parse(readFileSync(path, 'utf8')) }
}
const importInto = async (w: CaptureWorld, f: { path: string; name: string }): Promise<Record<string, unknown>> =>
  await w.store!.importJson(readFileSync(f.path, 'utf8'), { label: f.name, handoff: { file: f.name, importer: 'me' }, fromFile: true } as never) as unknown as Record<string, unknown>
const readOf = (w: CaptureWorld, run: string): Record<string, unknown> => JSON.parse(buildHandoff(w.store! as never, { run, form: 'skeleton', project: 'p', path: null, inlineLimit: 10_000 }).text) as Record<string, unknown>
const stateRowOf = (f: FileOf): Record<string, unknown> & { metadata: Record<string, unknown> } => f.file.nodes.find((n) => n.metadata['kind'] === STATE)!
const factsOf = (f: FileOf): Record<string, unknown> => stateRowOf(f).metadata['_run_state'] as Record<string, unknown>
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** The run's subagents the exporting store holds as not yet ended, by plain SQL. */
const liveLanes = (w: CaptureWorld, run: string): number =>
  sql<{ n: number }>(w, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run = ? AND ended IS NULL', run)[0]!.n

describe('the newest account of an imported workflow run (D1550, D1551)', () => {
  it('an account exported after the client named the run again is the one the importing store reads (not the older "stopped" one)', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 20 })
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 42 })
    const launch1 = sql<{ unlisted_at: number | null }>(a, 'SELECT unlisted_at FROM workflow_launches WHERE run = ?', run)
    expect(launch1[0]!.unlisted_at, 'the empty list dropped the launch').not.toBeNull()
    expect(liveLanes(a, run), 'the drop settled every lane').toBe(0)
    const stopped = exported(a, run, 'stopped.json')
    expect(factsOf(stopped)['state']).toBe('stopped before finishing')
    expect(factsOf(stopped), 'never named again yet: no such moment').not.toHaveProperty('named_again_at')
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 21 })
    const launch2 = sql<{ unlisted_at: number | null; unlisted_by: string | null }>(a, 'SELECT unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?', run)
    expect(launch2[0]!.unlisted_at, 'the next list named it again').toBeNull()
    expect(String(launch2[0]!.unlisted_by)).toMatch(/named again by Stop/)
    const live = liveLanes(a, run)
    expect(live, 'the relist gave the lanes back').toBe(3)
    const again = exported(a, run, 'open-again.json')
    const fStopped = factsOf(stopped)
    const fAgain = factsOf(again)
    expect(fAgain['state'], 'the exporting store reads the run as open again').toBe('open')
    expect(Number(fAgain['held_at'])).toBeGreaterThan(Number(fStopped['held_at']))
    // The moment it was named again is the store's own trace, carried in the facts and in changed_at.
    expect(fAgain['named_again_at']).toBe(namedAgainAtOf(launch2[0]!.unlisted_by))
    expect(Number(fAgain['changed_at'])).toBeGreaterThan(Number(fStopped['changed_at']))
    expect((readOf(a, run)['run_by'] as { closed_by: unknown }).closed_by).toBeNull()

    const b = world()
    await openCaptureWorld(b)
    await importInto(b, stopped)
    await importInto(b, again)
    const s = readOf(b, run)['imported_run_state'] as Record<string, unknown>
    expect(s['accounts']).toBe(2)
    expect(s['file'], 'the account shown is the one exported last').toBe('open-again.json')
    expect(s['when_exported']).toBe('in progress when exported')
    expect((s['counts'] as Record<string, number>)['not yet ended']).toBe(live)

    // An earlier beta.5 build's file of the same run carries no named_again_at
    // (and so the earlier id): it still imports, and of one store's accounts
    // the one exported last is read, whatever its changed_at says.
    const oldAgain = JSON.parse(readFileSync(again.path, 'utf8')) as FileOf['file']
    const row = oldAgain.nodes.find((n) => n.metadata['kind'] === STATE)!
    const oldFacts = { ...(row.metadata['_run_state'] as Record<string, unknown>) }
    delete oldFacts['named_again_at']
    // An earlier build's changed_at after the relist went back (the
    // unlisted moment cleared, nothing else moved): older than the stopped one's.
    oldFacts['changed_at'] = Number(fStopped['changed_at']) - 1
    row.metadata['_run_state'] = oldFacts
    row['nodeId'] = 'e'.repeat(32)
    const oldPath = join(dirs.at(-1)!, 'old-again.json')
    writeFileSync(oldPath, JSON.stringify(oldAgain))
    const c = world()
    await openCaptureWorld(c)
    await importInto(c, stopped)
    expect(await importInto(c, { path: oldPath, name: 'old-again.json' })).toMatchObject({ importedCount: 1 })
    const sc = readOf(c, run)['imported_run_state'] as Record<string, unknown>
    expect(sc['accounts']).toBe(2)
    expect(sc['file'], 'one store\'s accounts: the one it exported last, by its own clock').toBe('old-again.json')
    expect(sc['when_exported']).toBe('in progress when exported')
  }, 240_000)

  it('open, dropped, named again, each exported and imported: the third account lands and is read', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 20 })
    const first = exported(a, run, 'open.json')
    // A run never dropped carries no named_again_at: its id is the one an earlier beta.5 build gave it.
    expect(factsOf(first)).not.toHaveProperty('named_again_at')
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 42 })
    const stopped = exported(a, run, 'stopped.json')
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 21 })
    const again = exported(a, run, 'open-again.json')
    const id = (f: FileOf): unknown => stateRowOf(f)['nodeId']
    expect(factsOf(again)['state']).toBe(factsOf(first)['state'])
    expect(factsOf(again)['counts']).toEqual(factsOf(first)['counts'])
    expect(id(again), 'an account of a run that changed twice since is a new row').not.toBe(id(first))
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, first)
    await importInto(b, stopped)
    const third = await importInto(b, again)
    expect(third['importedCount'], 'the third account lands: the one row the run changed').toBe(1)
    const s = readOf(b, run)['imported_run_state'] as Record<string, unknown>
    expect(s['accounts']).toBe(3)
    expect(s['file']).toBe('open-again.json')
    expect(s['when_exported']).toBe('in progress when exported')
    expect((s['counts'] as Record<string, number>)['not yet ended']).toBe(liveLanes(a, run))
  }, 240_000)

  it('a whole-journal file and a backup of this build, by the store that owns the run: the words are true of them', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 33 })
    const dir = mkdtempSync(join(tmpdir(), 'tc-relist-imp-'))
    dirs.push(dir)
    const read: string[] = []
    for (const [label, text] of [
      ['whole-journal handoff', buildHandoff(a.store! as never, { form: 'whole', project: 'p', path: 'whole.json', confirmedWhole: true, acknowledged: true } as never).text],
      ['exportJson backup', a.store!.exportJson()],
    ] as const) {
      const path = join(dir, `${label.replace(/\W+/g, '-')}.json`)
      writeFileSync(path, text)
      const parsed = JSON.parse(text) as { nodes: Array<{ metadata?: Record<string, unknown> }> }
      const kinds = new Set(parsed.nodes.map((n) => n.metadata?.['kind']))
      expect(kinds.has('run-open'), `${label}: the run's open row crosses`).toBe(true)
      expect(kinds.has(STATE), `${label}: only the run's own export carries the state row`).toBe(false)
      const b = world()
      await openCaptureWorld(b)
      await importInto(b, { path, name: `${label}.json` })
      const s = readOf(b, run)['imported_run_state'] as Record<string, unknown>
      expect(s['carried'], label).toBe(false)
      expect(s).not.toHaveProperty('counts')
      expect(String(s['says']), label).toContain("only the run's own export, made by the store the run ran in, makes an account of it; any other file, a whole-journal file or backup among them, carries only an account its store had imported, and a file an earlier build made carries none")
      expect(String(s['says']), `${label}: no longer "held the run only by such a file"`).not.toMatch(/only by such a file/)
      expect(s['says']).toBe(RUN_STATE_NOT_CARRIED['says'])
      read.push(label)
    }
    expect(read).toEqual(['whole-journal handoff', 'exportJson backup'])
  }, 240_000)

  it('A to B to A: the round trip changes no own read of A, and A\'s file after it holds one state row, its own', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 33 })
    const before = readOf(a, run)
    const censusBefore = JSON.stringify(a.store!.runCensus(run), (_k, v) => (v instanceof Map ? [...v] : v))
    const fa = exported(a, run, 'a.json')
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, fa)
    const fb = exported(b, run, 'b.json')
    expect(fb.file.nodes.filter((n) => n.metadata['kind'] === STATE), 'B sends on the account it holds').toHaveLength(1)
    await importInto(a, fb)
    const after = readOf(a, run)
    const strip = (r: Record<string, unknown>): string => JSON.stringify({ run_by: r['run_by'], run_read: r['run_read'], lanes: r['lanes'], outcomes: r['outcomes'], imported_run_state: r['imported_run_state'] ?? null })
    expect(strip(after)).toBe(strip(before))
    expect(JSON.stringify(a.store!.runCensus(run), (_k, v) => (v instanceof Map ? [...v] : v))).toBe(censusBefore)
    const fa2 = exported(a, run, 'a2.json')
    expect(fa2.file.nodes.filter((n) => n.metadata['kind'] === STATE)).toHaveLength(1)
    expect(fa2.file['node_count']).toBe(fa2.file.nodes.length)
    expect(new Set(fa2.file.nodes.map((n) => n['nodeId'])).size, 'no id twice').toBe(fa2.file.nodes.length)
  }, 240_000)

  it('a whole-journal file and a backup of a store that holds an imported account carry it on, and a third store reads it as carried (review11 R-1)', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 20 })
    const fa = exported(a, run, 'a.json')
    expect(factsOf(fa)['state']).toBe('open')
    const live = liveLanes(a, run)
    const b = world()
    await openCaptureWorld(b)
    await importInto(b, fa)
    const dir = mkdtempSync(join(tmpdir(), 'tc-relist-imp-'))
    dirs.push(dir)
    const read: string[] = []
    for (const [label, text] of [
      ['wholeB', buildHandoff(b.store! as never, { form: 'whole', project: 'p', path: 'wholeB.json', confirmedWhole: true, acknowledged: true } as never).text],
      ['backupB', b.store!.exportJson()],
    ] as const) {
      const path = join(dir, `${label}.json`)
      writeFileSync(path, text)
      const parsed = JSON.parse(text) as { nodes: Array<{ nodeId?: unknown; metadata?: Record<string, unknown> }> }
      const states = parsed.nodes.filter((n) => n.metadata?.['kind'] === STATE)
      expect(states.map((n) => n.nodeId), `${label}: B's file carries the account it imported, A's`).toEqual([stateRowOf(fa)['nodeId']])
      const c = world()
      await openCaptureWorld(c)
      await importInto(c, { path, name: `${label}.json` })
      const s = readOf(c, run)['imported_run_state'] as Record<string, unknown>
      expect(s['carried'], label).not.toBe(false)
      expect(s['file'], `${label}: the account's file is the one C imported`).toBe(`${label}.json`)
      expect(s['when_exported'], label).toBe('in progress when exported')
      expect((s['counts'] as Record<string, number>)['not yet ended'], label).toBe(live)
      read.push(label)
    }
    expect(read).toEqual(['wholeB', 'backupB'])
    // So the words of a file without the row never say such a file carries none.
    expect(String(RUN_STATE_NOT_CARRIED['says'])).not.toMatch(/whole-journal file or backup carries none/)
    expect(String(RUN_STATE_NOT_CARRIED['says'])).toContain('a whole-journal file or backup among them, carries only an account its store had imported')
  }, 240_000)

  it('the relist moment of a launch of the same run id in another namespace is not this namespace\'s account (review11 R-A)', async () => {
    const a = world()
    await openCaptureWorld(a)
    const events = recordedSession(ALONGSIDE[0], ALONGSIDE[1])
    const run = runOf(events)
    replayRecordedSession(a, events, { lines: (l) => l <= 20 })
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 42 })
    await sleep(1100)
    replayRecordedSession(a, events, { lines: (l) => l === 21 })
    const own = sql<{ unlisted_by: string | null }>(a, 'SELECT unlisted_by FROM workflow_launches WHERE run = ?', run)
    expect(own).toHaveLength(1)
    const ownMoment = namedAgainAtOf(own[0]!.unlisted_by)
    expect(ownMoment, 'this namespace\'s launch was named again').not.toBeNull()
    // Another namespace of the same database runs a workflow of the same run id.
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(a.dbPath!)), namespace: 'S2-team', ownsDatabase: true })
    defers.push(() => other.close())
    await other.openRun({ run, by: 'S2' })
    // COMPOSED: that namespace's launch, dropped and named again later than this one's, written by SQL.
    const later = ownMoment! + 1000
    const db = new DatabaseSync(a.dbPath!)
    try {
      db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at, unlisted_by) VALUES (?, ?, ?, ?, ?)')
        .run('composed-other-namespace', run, 'S2', ownMoment! - 10, `Stop at ${ownMoment! - 5}, named again by Stop at ${later}`)
      expect(runNamedAgainAt(db, run, () => true), 'unscoped, the other launch\'s moment is the newest').toBe(later)
    } finally { db.close() }
    const f = exported(a, run, 'again.json')
    expect(factsOf(f)['named_again_at'], 'only this namespace\'s launch moves its account').toBe(ownMoment)
    expect(Number(factsOf(f)['changed_at'])).toBeLessThan(later)
  }, 240_000)

  it('the newest relist of any of a run\'s launches in scope is the run\'s (review11 R-C)', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec('CREATE TABLE workflow_launches (task_id TEXT PRIMARY KEY, run TEXT NOT NULL, session_id TEXT NOT NULL, launched_at REAL NOT NULL, unlisted_by TEXT)')
      const put = db.prepare('INSERT INTO workflow_launches VALUES (?, ?, ?, ?, ?)')
      put.run('t1', 'r', 'S1', 1, 'Stop at 2, named again by Stop at 5')
      put.run('t2', 'r', 'S1', 6, 'Stop at 7, named again by Stop at 9')
      put.run('t3', 'r', 'S1', 10, 'Stop at 11')
      put.run('t4', 'r', 'SX', 12, 'Stop at 13, named again by Stop at 50')
      put.run('t5', 'q', 'S1', 1, 'Stop at 2, named again by Stop at 70')
      expect(runNamedAgainAt(db, 'r', (s) => s === 'S1')).toBe(9)
      expect(runNamedAgainAt(db, 'none', () => true)).toBeNull()
    } finally { db.close() }
  })

  it('the relist moment is read from the launch\'s own trace, the newest relist last', () => {
    expect(namedAgainAtOf(null)).toBeNull()
    expect(namedAgainAtOf('Stop at 1795917451.914')).toBeNull()
    expect(namedAgainAtOf('Stop at 1795917451.914, named again by Stop at 1795917453.2')).toBe(1795917453.2)
    expect(namedAgainAtOf('Stop at 10, named again by Stop at 12 at 14, named again by SubagentStop at 20')).toBe(20)
  })
})
