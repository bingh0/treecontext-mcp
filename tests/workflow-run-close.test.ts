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
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { WorkflowRunCloseRefusedError, WORKFLOW_RUN_CLOSE_REFUSAL, WORKFLOW_RUN_CLOSE_REFUSAL_KIND } from '../src/workflow-run-close.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const sql = <T>(w: CaptureWorld, q: string, ...p: string[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const closesOf = (w: CaptureWorld, run: string): number => sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run).length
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
  it('a finished run is not closed a second time by hand', async () => {
    const { w, run } = await replayed(ALONE, Infinity)
    expect(closesOf(w, run)).toBe(1)
    await expect(w.store!.closeRun({ run, by: 'harness', reason: 'again' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
    expect(closesOf(w, run)).toBe(1)
  })

  it('a run the client\'s list stopped naming is refused, and stays as the journal read it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 25 })
    const run = sql<{ run: string; unlisted_at: number | null }>(w, 'SELECT run, unlisted_at FROM workflow_launches')[0]!
    expect(run.unlisted_at).not.toBeNull()
    await expect(w.store!.closeRun({ run: run.run, by: 'harness', reason: 'done' })).rejects.toBeInstanceOf(WorkflowRunCloseRefusedError)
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
