/**
 * Who may close a workflow's run (D542, D543, D640, D641), in the states the
 * charter scenarios do not bind: the store's own close (the harness's door),
 * the tools' reply, a run still going, a run that finished, a run the
 * client's list stopped naming, and the runs that are not a workflow's.
 * Every workflow is a recorded session replayed through the commands
 * install wires (`replayRecordedSession`).
 *
 * States of the rule that cannot touch this unit: the upgrade window (the
 * refusal reads the launches table and the run's open row, both written by
 * the hooks, never by a held event), a run not yet known to a lane (the
 * refusal is by run, not by lane), a /clear (by run, not by session) and
 * two workflows at once (each run is judged alone).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { exportRun } from '../src/handoff.js'
import { readWorkflowRuns } from '../src/field-check.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { WorkflowRunCloseRefusedError, WORKFLOW_RUN_CLOSE_REFUSAL, WORKFLOW_RUN_CLOSE_REFUSAL_ENDED, WORKFLOW_RUN_CLOSE_REFUSAL_KIND } from '../src/workflow-run-close.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const sql = <T>(w: CaptureWorld, q: string, ...p: string[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const closesOf = (w: CaptureWorld, run: string): number => sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run).length
const closesIn = (w: CaptureWorld, namespace: string, run: string): number =>
  sql(w, "SELECT 1 FROM nodes n JOIN trees t ON t.tree_id = n.tree_id WHERE t.namespace = ? AND json_extract(n.metadata_json, '$.kind') = 'run-close' AND json_extract(n.metadata_json, '$.run') = ?", namespace, run).length
const rowsOf = (w: CaptureWorld, run: string): string[] =>
  sql<{ node_id: string; metadata_json: string }>(w, "SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY node_id", run).map((r) => `${r.node_id} ${r.metadata_json}`)

const ALONGSIDE = ['2.1.328', 'workflow-main-agent-works-alongside.ndjson'] as const
const ALONE = ['2.1.327', 'workflow-launch-and-result.ndjson'] as const

async function replayed(file: readonly [string, string], upTo: number): Promise<{ w: CaptureWorld; run: string; session: string }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession(file[0], file[1])
  replayRecordedSession(w, events, { lines: (l) => l <= upTo })
  const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!
  return { w, run: launch.run, session: String(events[0]!['session_id']) }
}

const closeThroughTools = async (w: CaptureWorld, session: string, run: string): Promise<Record<string, unknown>> => {
  const client = await mcpOver(w, { ccSessionId: session })
  return parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content: 'done', metadata: { kind: 'run-close', run, reason: 'done' } } }))
}

describe('a workflow still going', () => {
  it('is refused through the tools with the reply of D641, and nothing changes', async () => {
    const { w, run, session } = await replayed(ALONGSIDE, 33)
    const before = rowsOf(w, run)
    const reply = await closeThroughTools(w, session, run)
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run, reason: WORKFLOW_RUN_CLOSE_REFUSAL })
    expect(reply['reason']).toMatch(/never closed by hand.*when the workflow finishes, when it is stopped, or when its session ends/)
    expect(closesOf(w, run)).toBe(0)
    expect(rowsOf(w, run)).toEqual(before)
  })

  it('is refused at the store for a harness too, the one close path every door takes', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const before = rowsOf(w, run)
    await expect(w.store!.closeRun({ run, by: 'harness', reason: 'done' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
    expect(closesOf(w, run)).toBe(0)
    expect(rowsOf(w, run)).toEqual(before)
  })
})

describe('a workflow that finished, and one the client stopped listing', () => {
  it('a finished run is not closed a second time by hand, and gets the short refusal form', async () => {
    const { w, run, session } = await replayed(ALONE, Infinity)
    expect(closesOf(w, run)).toBe(1)
    const reply = await closeThroughTools(w, session, run)
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run, reason: WORKFLOW_RUN_CLOSE_REFUSAL_ENDED })
    expect(reply['reason']).toBe("This workflow's run has already ended, and nothing was changed: a workflow's run is never closed by hand.")
    await expect(w.store!.closeRun({ run, by: 'harness', reason: 'again' })).rejects.toMatchObject({ name: 'WorkflowRunCloseRefusedError', ended: true, message: WORKFLOW_RUN_CLOSE_REFUSAL_ENDED })
    expect(closesOf(w, run)).toBe(1)
  })

  it('a run the client\'s list stopped naming is refused with the short form, and stays as the journal read it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 25 })
    const run = sql<{ run: string; unlisted_at: number | null }>(w, 'SELECT run, unlisted_at FROM workflow_launches')[0]!
    expect(run.unlisted_at).not.toBeNull()
    const reply = await closeThroughTools(w, String(events[0]!['session_id']), run.run)
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run: run.run, reason: WORKFLOW_RUN_CLOSE_REFUSAL_ENDED })
    await expect(w.store!.closeRun({ run: run.run, by: 'harness', reason: 'done' })).rejects.toMatchObject({ name: 'WorkflowRunCloseRefusedError', ended: true, message: WORKFLOW_RUN_CLOSE_REFUSAL_ENDED })
    expect(closesOf(w, run.run)).toBe(0)
  })
})

describe('a run that is not a workflow\'s', () => {
  it('is closed by hand beside a workflow\'s run, through the tools and the store', async () => {
    const { w, run, session } = await replayed(ALONGSIDE, 33)
    await w.store!.openRun({ run: 'mine', by: 'harness' })
    await w.store!.openRun({ run: 'also-mine', by: 'harness' })
    expect((await closeThroughTools(w, session, 'mine'))['refused']).toBeUndefined()
    await w.store!.closeRun({ run: 'also-mine', by: 'harness', reason: 'done' })
    expect(closesOf(w, 'mine')).toBe(1)
    expect(closesOf(w, 'also-mine')).toBe(1)
    expect(closesOf(w, run)).toBe(0)
  })
})


/** The store's rows of a run's kind, by plain SQL. */
const rawDb = (w: CaptureWorld, fn: (db: DatabaseSync) => void): void => {
  const db = new DatabaseSync(w.dbPath!)
  try { fn(db) } finally { db.close() }
}
/** The runs the packet, the status and the doctor list as open, read in the
 *  namespace's tree where one is named, as the packet and the status read it. */
const openRuns = (w: CaptureWorld, namespace?: string): string[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const tree = namespace === undefined ? undefined : (db.prepare('SELECT tree_id AS t FROM trees WHERE namespace = ? AND ensemble_index = 0').get(namespace) as { t: number }).t
    return readWorkflowRuns(db as never, tree === undefined ? undefined : { treeId: tree }).open
  } finally { db.close() }
}
const importFile = (file: string): { label: string; handoff: { file: string; importer: string }; fromFile: true } => ({ label: file, handoff: { file, importer: 'me' }, fromFile: true })

describe('the run a brief names, with a workflow\'s reviewers working under the brief (D499, D542)', () => {
  it('is closed by hand through the tools: the close lands with its reason, its closer pending until the call\'s echo names it, since two subagents are working', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    await w.store!.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness' })
    const lastStart = events.map((e, i) => (e['hook_event_name'] === 'SubagentStart' ? i : -1)).filter((i) => i >= 0).pop()!
    replayRecordedSession(w, events, { lines: (l) => l <= lastStart })
    expect(sql<{ run: string }>(w, "SELECT run FROM session_registry WHERE agent_type = 'reviewer'").map((r) => r.run)).toEqual(['login-rework', 'login-rework'])
    const reply = await closeThroughTools(w, String(events[0]!['session_id']), 'login-rework')
    expect(reply['refused']).toBeUndefined()
    const rows = sql<{ why: string; by: string | null; src: string | null }>(w, "SELECT json_extract(metadata_json, '$.reason') AS why, json_extract(metadata_json, '$.closed_by') AS by, json_extract(metadata_json, '$._by_src') AS src FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = 'login-rework'")
    expect(rows).toEqual([{ why: 'done', by: null, src: 'pending' }])
  })
})

describe('the library\'s insert is a door too (D542, D543)', () => {
  it('a run-close row for a workflow\'s run is refused by insert, nothing is written and the run stays listed open', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const before = rowsOf(w, run)
    await expect(w.store!.insert('closed by hand', { metadata: { kind: 'run-close', run, closed_by: 'harness' } })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
    expect(rowsOf(w, run)).toEqual(before)
    expect(openRuns(w)).toEqual([run])
  })

  it('the result still closes the run afterwards, by nobody\'s call (the refused close did not take its place)', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    await expect(w.store!.insert('closed by hand', { metadata: { kind: 'run-close', run, closed_by: 'harness' } })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
    replayRecordedSession(w, recordedSession(...ALONGSIDE), { lines: (l) => l > 33 && l < 43 })
    expect(sql<{ by: string | null; via: string | null }>(w, "SELECT json_extract(metadata_json, '$.closed_by') AS by, json_extract(metadata_json, '$.closed_via') AS via FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run)).toEqual([{ by: null, via: 'workflow-finished' }])
  })

  it('a close row an earlier build wrote for a workflow\'s run (put in by SQL) hides the run from the packet, status and doctor, as before; the read still says open until the result', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    await w.store!.openRun({ run: 'tmp', by: 'harness' })
    await w.store!.closeRun({ run: 'tmp', by: 'harness', reason: 'an earlier build' })
    rawDb(w, (db) => { db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.run', ?) WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = 'tmp'").run(run) })
    expect(closesOf(w, run)).toBe(1)
    expect(openRuns(w)).toEqual([])
  })

  it('#55: a close row naming an earlier launch\'s task, written after the relaunch (as the build before the fix wrote a late result\'s), leaves the relaunch open (D524)', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    await w.store!.openRun({ run: 'tmp', by: 'harness' })
    await w.store!.closeRun({ run: 'tmp', by: 'harness', reason: 'an earlier launch' })
    rawDb(w, (db) => { db.prepare("UPDATE nodes SET created_at = 9e9, metadata_json = json_set(metadata_json, '$.run', ?, '$.task_id', 'an-earlier-task') WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = 'tmp'").run(run) })
    expect(closesOf(w, run)).toBe(1)
    expect(openRuns(w)).toEqual([run])
  })

  it('#55: a close row naming the newest launch\'s own task beside that launch with no result (as a merge leaves it: the destination\'s launch kept, the source\'s close copied) ends the run for these readers, whenever it was written (D524)', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const task = sql<{ task_id: string; launched_at: number }>(w, 'SELECT task_id, launched_at FROM workflow_launches WHERE run = ? ORDER BY launched_at DESC LIMIT 1', run)[0]!
    expect(sql(w, 'SELECT ended_at FROM workflow_launches WHERE task_id = ?', task.task_id)).toEqual([{ ended_at: null }])
    await w.store!.openRun({ run: 'tmp', by: 'harness' })
    await w.store!.closeRun({ run: 'tmp', by: 'harness', reason: 'the source store\'s result' })
    // Written before the launch's moment: only the task it names ties it to the launch.
    rawDb(w, (db) => { db.prepare("UPDATE nodes SET created_at = ?, metadata_json = json_set(metadata_json, '$.run', ?, '$.task_id', ?) WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = 'tmp'").run(task.launched_at - 1, run, task.task_id) })
    expect(closesOf(w, run)).toBe(1)
    expect(openRuns(w)).toEqual([])
  })
})

describe('the two signals that a run is a workflow\'s, each alone', () => {
  it('a launch the journal saw and no open row', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    rawDb(w, (db) => { db.prepare("DELETE FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?").run(run) })
    expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?", run)).toEqual([])
    await expect(w.store!.closeRun({ run, by: 'harness', reason: 'done' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
  })

  it('an open row saying a workflow\'s launch opened it and no launch row', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    rawDb(w, (db) => { db.prepare('DELETE FROM workflow_launches').run() })
    expect(sql(w, "SELECT json_extract(metadata_json, '$.opened_via') AS v FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ?", run)).toEqual([{ v: 'workflow-launch' }])
    await expect(w.store!.closeRun({ run, by: 'harness', reason: 'done' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
  })
})

describe('a store that holds a workflow\'s run by import, or beside another namespace\'s (D652, D360)', () => {
  let dir: string
  // The folder's removal is deferred with the store's close, so the stores
  // opened in it close first (the defers run newest first): Windows will not
  // remove a database file a store still holds open.
  const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-wrc-')); dir = d; defers.push(() => rmSync(d, { recursive: true, force: true })); return d }
  const exported = async (w: CaptureWorld, run: string): Promise<string> => {
    const file = join(tmp(), 'run.json')
    const r = exportRun(w.store!, { run, project: 'p', path: 'run.json', abs: file })
    expect(r).toMatchObject({ status: 'built', written: true })
    return file
  }
  const fresh = async (namespace?: string): Promise<{ store: FlatStore; path: string }> => {
    const path = join(tmp(), 'b.db')
    mkdirSync(dir, { recursive: true })
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000, ...(namespace ? { namespace } : {}) })
    defers.push(() => store.close())
    return { store, path }
  }

  it('an imported workflow run, open when exported, is not closed by hand in the importing store', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const file = await exported(w, run)
    const b = await fresh()
    await b.store.importJson(readFileSync(file, 'utf8'), importFile('run.json'))
    await expect(b.store.closeRun({ run, by: 'harness', reason: 'done' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
  })

  it('an imported close of a live workflow\'s run ends nothing: the run stays listed open', async () => {
    // the live run's launch first, then the other store's run of the same
    // id finishing, so the exported close is newer than the live launch
    const { w, run } = await replayed(ALONGSIDE, 33)
    const done = await replayed(ALONGSIDE, Infinity)
    expect(closesOf(done.w, done.run)).toBe(1)
    const file = await exported(done.w, done.run)
    expect(run).toBe(done.run)
    expect(openRuns(w)).toEqual([run])
    await w.store!.importJson(readFileSync(file, 'utf8'), importFile('run.json'))
    expect(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND session_key LIKE 'handoff:%'")[0]!.n).toBe(1)
    expect(openRuns(w)).toEqual([run])
  })

  it('a close that another namespace holds for a workflow\'s run is not merged in, so the run stays listed open', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), retentionInterval: 1_000_000, namespace: 'src' })
    defers.push(() => other.close())
    // in the other namespace the same id is a harness's own run, closed there as any is
    await other.openRun({ run, by: 'harness' })
    await other.closeRun({ run, by: 'harness', reason: 'done there' })
    const merged = w.store!.mergeFromNamespace('src', { label: 'src' })
    expect(merged.importedCount).toBeGreaterThan(0)
    expect(closesIn(w, w.store!.namespace, run)).toBe(0)
    expect(closesIn(w, 'src', run)).toBe(1)
    expect(openRuns(w, w.store!.namespace)).toEqual([run])
  })

  it('a harness run in one namespace is closed by hand though a workflow run of another namespace has its id', async () => {
    const { w, run } = await replayed(ALONGSIDE, 33)
    const other = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), retentionInterval: 1_000_000, namespace: 'src' })
    defers.push(() => other.close())
    await other.openRun({ run, by: 'harness' })
    await other.closeRun({ run, by: 'harness', reason: 'done there' })
    expect(closesIn(w, 'src', run)).toBe(1)
    expect(closesIn(w, w.store!.namespace, run)).toBe(0)
  })
})

describe('whether a run has ended is read from its newest launch (D760)', () => {

  it('a run closed by an earlier build and launched again is open: the open refusal, byte for byte', async () => {
    const { w, run, session } = await replayed(ALONE, Infinity)
    expect(closesOf(w, run)).toBe(1)
    // The launch is made again after the close: open, with no result.
    const db = new DatabaseSync(w.dbPath!)
    try {
      db.prepare('UPDATE workflow_launches SET ended_at = NULL, unlisted_at = NULL, launched_at = (SELECT MAX(created_at) FROM nodes) + 100 WHERE run = ?').run(run)
    } finally { db.close() }
    const reply = await closeThroughTools(w, session, run)
    expect(reply).toEqual({ refused: true, kind: WORKFLOW_RUN_CLOSE_REFUSAL_KIND, run, reason: WORKFLOW_RUN_CLOSE_REFUSAL })
  })

  it('an imported run that had ended when it was exported, with no launch of it here, gets the short form', async () => {
    const { w, run } = await replayed(ALONE, Infinity)
    const dir = mkdtempSync(join(tmpdir(), 'tc-wrc-'))
    // Removed after the store below is closed (the defers run newest first).
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'run.json')
    expect(exportRun(w.store!, { run, project: 'p', path: 'run.json', abs: file })).toMatchObject({ status: 'built', written: true })
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'b.db'))), retentionInterval: 1_000_000 })
    defers.push(() => store.close())
    await store.importJson(readFileSync(file, 'utf8'), { label: 'run.json', handoff: { file: 'run.json', importer: 'me' }, fromFile: true })
    await expect(store.closeRun({ run, by: 'harness', reason: 'done' })).rejects.toMatchObject({ name: 'WorkflowRunCloseRefusedError', ended: true, message: WORKFLOW_RUN_CLOSE_REFUSAL_ENDED })
  })
})
