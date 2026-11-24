/**
 * The joins of a workflow's launch and of a subagent's start for events
 * that land after a /clear's link was recorded (N F-8a, C F-7, N F-9 of the
 * third outside review pass; D669, D966, D988, D1020).
 *
 * The replayed shapes are the upgrade window's (D265, D988's case), the one
 * way these orders are reached: the starts register and the /clear links
 * are recorded at once, every door event waits, and the drain replays them
 * in their order through the hooks' own code (DoorReplayer). The payloads
 * are shaped as the recordings name them (two-workflows-at-once, 2.1.328:
 * a launch, a start, a second launch in one turn). Each row has its
 * control, the same events with no link or one hop fewer.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND } from '../src/persistence/held-events.js'
import { maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, retireSubagent } from '../src/persistence/session-registry.js'
import { recordClearLink, markStartedAgain } from '../src/session-ends.js'
import { startOrResume } from '../src/subagent-endings.js'
import { placeAtStart, WORKFLOW_SUBAGENT_TYPE } from '../src/workflow-runs.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const MAIN = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const T0 = Math.floor(Date.now() / 1000) - 3600

const world = async (): Promise<CaptureWorld> => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  return w
}
const onStore = <T>(w: CaptureWorld, fn: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(w.dbPath!)
  try { return fn(db) } finally { db.close() }
}
async function replay(w: CaptureWorld, hook: string, shape: 'whole' | 'door', payload: Record<string, unknown>, at: number, id: string): Promise<void> {
  const raw = new DatabaseSync(w.dbPath!)
  const r = new DoorReplayer(raw, w.dbPath!)
  try {
    expect(await r.replay({
      kind: DOOR_EVENT_KIND, sessionId: String(payload['session_id']), payload: JSON.stringify({ cwd: w.proj, ...payload }),
      receivedAt: at, ledgerId: id, door: { hook, shape, namespace: null, client: 'claude', schema: maxSupportedVersion } as never,
    })).toBe(true)
  } finally { await r.close(); raw.close() }
}
const launch = (session: string, run: string, task: string): Record<string, unknown> => ({
  session_id: session, hook_event_name: 'PostToolUse', tool_name: 'Workflow', tool_use_id: `call-${task}`, tool_input: { script: '' },
  tool_response: { status: 'async_launched', taskType: 'local_workflow', runId: run, taskId: task, workflowName: run },
})
const subStart = (session: string, agent: string): Record<string, unknown> => ({ session_id: session, hook_event_name: 'SubagentStart', agent_id: agent, agent_type: 'workflow-subagent' })
const prompt = (session: string): Record<string, unknown> => ({ session_id: session, hook_event_name: 'UserPromptSubmit', prompt: 'go' })
const laneOf = (w: CaptureWorld, agent: string): unknown => onStore(w, (db) => db.prepare('SELECT session_id, carried_by, workflow_run, workflow_wait, workflow_candidates FROM session_registry WHERE agent_id = ?').get(agent))
const launchOf = (w: CaptureWorld, task: string): unknown => onStore(w, (db) => db.prepare('SELECT session_id, carried_by FROM workflow_launches WHERE task_id = ?').get(task))
/** S1 registered; with `linked`, S2 registered and linked as S1's /clear at once (the upgrade window). */
const sessions = (w: CaptureWorld, linked: boolean): void => onStore(w, (db) => {
  registerSelf(db as never, 'S1', MAIN, T0)
  if (linked) {
    registerSelf(db as never, 'S2', MAIN, T0 + 20)
    recordClearLink(db as never, 'S2', 'S1', { met: null })
  }
})

describe('N F-8a: the same-turn loop of a launch reads the session\'s OWN starts, not what it holds (D669)', () => {
  describe('a subagent\'s start replayed before its own launch, both after the /clear was linked', () => {
    async function run(linked: boolean): Promise<CaptureWorld> {
      const w = await world()
      sessions(w, linked)
      await replay(w, 'user-prompt-submit', 'whole', prompt('S1'), T0 + 1, 'p1')
      await replay(w, 'subagent-start', 'whole', subStart('S1', 'A1'), T0 + 5, 'a1')
      await replay(w, 'post-tool-use', 'door', launch('S1', 'R1', 'T1'), T0 + 6, 'l1')
      return w
    }
    it('control, no /clear: the launch joins the start that landed before it (D669 alone)', async () => {
      const w = await run(false)
      expect(laneOf(w, 'A1')).toMatchObject({ session_id: 'S1', workflow_run: 'R1' })
    })
    it('the /clear linked before the drain: the launch joins its own turn\'s start all the same, the lane carried on with it', async () => {
      const w = await run(true)
      expect(launchOf(w, 'T1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      expect(laneOf(w, 'A1')).toMatchObject({ session_id: 'S1', carried_by: 'S2', workflow_run: 'R1' })
    })
  })

  describe('the recorded shape (2.1.328 two-workflows-at-once: a launch, a start, a second launch in one turn)', () => {
    async function run(linked: boolean): Promise<CaptureWorld> {
      const w = await world()
      sessions(w, linked)
      await replay(w, 'user-prompt-submit', 'whole', prompt('S1'), T0 + 1, 'p1')
      await replay(w, 'post-tool-use', 'door', launch('S1', 'R1', 'T1'), T0 + 4, 'l1')
      await replay(w, 'subagent-start', 'whole', subStart('S1', 'A1'), T0 + 5, 'a1')
      await replay(w, 'post-tool-use', 'door', launch('S1', 'R2', 'T2'), T0 + 6, 'l2')
      return w
    }
    it('control, no /clear: the second launch makes the start\'s join by count a guess; it waits for its run, both runs its candidates', async () => {
      const w = await run(false)
      const lane = laneOf(w, 'A1') as Record<string, unknown>
      expect(lane).toMatchObject({ session_id: 'S1', workflow_run: null, workflow_wait: 1 })
      expect(JSON.parse(String(lane['workflow_candidates'])).sort()).toEqual(['R1', 'R2'])
    })
    it('the /clear linked before the drain: the same, never left in R1 by count (a guessed run)', async () => {
      const w = await run(true)
      const lane = laneOf(w, 'A1') as Record<string, unknown>
      expect(lane).toMatchObject({ session_id: 'S1', carried_by: 'S2', workflow_run: null, workflow_wait: 1 })
      expect(JSON.parse(String(lane['workflow_candidates'])).sort()).toEqual(['R1', 'R2'])
    })
  })
})

describe('N F-8a: the same-turn loop takes only the session\'s LIVE subagents', () => {
  // The writers the hooks call, in the order a live session makes them: the
  // turn's prompt, then what began in it, then the Workflow call's launch
  // (alone in its turn, so a start of the turn would be joined or marked
  // waiting, D669, D671).
  async function setup(before: (db: never, where: Record<string, unknown>) => void): Promise<{ db: DatabaseSync; launch: () => void }> {
    const dir = mkdtempSync(join(tmpdir(), 'tc-joins-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const store = await FlatStore.open({ database: openNodeSqlite(join(dir, 's.db')) })
    defers.push(() => store.close())
    const db = store.store.database
    const where = { worktree: null, branch: 'main', cwd: dir, toplevel: dir, commonDir: dir }
    registerSelf(db, 'S1', where, 5)
    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'p1', timestamp: 10 })
    before(db as never, where)
    return {
      db: db as unknown as DatabaseSync,
      launch: () => { store.openWorkflowRun({ sessionId: 'S1', launch: { run: 'R1', taskId: 'T1', label: 'wf', transcriptDir: null }, at: 14, agentId: null, agentType: null, launchCallId: 'c1', sessionTranscript: null }) },
    }
  }
  const rowOf = (db: DatabaseSync, agent: string): unknown => db.prepare('SELECT workflow_run, workflow_wait FROM session_registry WHERE agent_id = ?').get(agent)
  it('a named-type Agent-tool subagent that started and stopped earlier in the turn is left as it is', async () => {
    const { db, launch } = await setup((d, where) => {
      startOrResume(d, { sessionId: 'S1', agentId: 'Ar', agentType: 'reviewer', where: where as never, at: 11 })
      placeAtStart(d, 'S1', 'Ar', 'reviewer', 11, true)
      retireSubagent(d, 'S1', 'Ar', 12)
    })
    launch()
    expect(rowOf(db, 'Ar')).toEqual({ workflow_run: null, workflow_wait: null })
  })
  it('control: the same subagent still live at the launch may be its script\'s, and waits for its run (D671)', async () => {
    const { db, launch } = await setup((d, where) => {
      startOrResume(d, { sessionId: 'S1', agentId: 'Ar', agentType: 'reviewer', where: where as never, at: 11 })
      placeAtStart(d, 'S1', 'Ar', 'reviewer', 11, true)
    })
    launch()
    expect(rowOf(db, 'Ar')).toEqual({ workflow_run: null, workflow_wait: 1 })
  })
  // The worker filter is defensive: markWaiting refuses a worker's row, and
  // only a ticket whose role is the client's own workflow-subagent type
  // would reach the join.
})

describe('C F-7: a launch after a /clear never takes a lane the /clear carried (only reached after a capture gap)', () => {
  // The writers the hooks call, in the order a live session makes them:
  // S1's prompt and a workflow subagent's start with no run open (it waits),
  // the /clear (S2's registration and its link), S2's prompt unless it was
  // lost (a capture gap: the client always sends UserPromptSubmit before a
  // Workflow call), then S2's launch. What `joined` counts goes only to a
  // debug line; the row is what is stored.
  async function setup(withS2Prompt: boolean): Promise<{ joined: number; a1: unknown }> {
    const dir = mkdtempSync(join(tmpdir(), 'tc-joins-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const store = await FlatStore.open({ database: openNodeSqlite(join(dir, 's.db')) })
    defers.push(() => store.close())
    const db = store.store.database
    const where = { worktree: null, branch: 'main', cwd: dir, toplevel: dir, commonDir: dir }
    registerSelf(db, 'S1', where, 5)
    store.store.insertStaging({ sessionId: 'S1', role: 'user', content: 'p1', timestamp: 10 })
    startOrResume(db, { sessionId: 'S1', agentId: 'A1', agentType: WORKFLOW_SUBAGENT_TYPE, where, at: 11 })
    placeAtStart(db, 'S1', 'A1', WORKFLOW_SUBAGENT_TYPE, 11, true)
    registerSelf(db, 'S2', where, 12)
    recordClearLink(db, 'S2', 'S1')
    if (withS2Prompt) store.store.insertStaging({ sessionId: 'S2', role: 'user', content: 'p2', timestamp: 12.5 })
    const res = store.openWorkflowRun({
      sessionId: 'S2', launch: { run: 'R1', taskId: 'T1', label: 'wf', transcriptDir: null },
      at: 13, agentId: null, agentType: null, launchCallId: 'c1', sessionTranscript: null,
    })
    return { joined: res.joined, a1: db.prepare("SELECT session_id, carried_by, workflow_run, workflow_wait FROM session_registry WHERE agent_id = 'A1'").get() }
  }
  it('with the S2 prompt the client sends: joined 0, the carried lane unchanged', async () => {
    expect(await setup(true)).toEqual({ joined: 0, a1: { session_id: 'S1', carried_by: 'S2', workflow_run: null, workflow_wait: 1 } })
  })
  it('carried lane after a lost prompt: joined 0, the lane still waits for a launch of its own session', async () => {
    expect(await setup(false)).toEqual({ joined: 0, a1: { session_id: 'S1', carried_by: 'S2', workflow_run: null, workflow_wait: 1 } })
  })
})

describe('N F-9: a start of the middle session of two /clears, replayed after the second link, joins the run its session held at its moment (D988, D1020)', () => {
  async function run(hops: 1 | 2): Promise<CaptureWorld> {
    const w = await world()
    sessions(w, true)
    if (hops === 2) onStore(w, (db) => {
      registerSelf(db as never, 'S3', MAIN, T0 + 40)
      recordClearLink(db as never, 'S3', 'S2', { met: null })
    })
    await replay(w, 'user-prompt-submit', 'whole', prompt('S1'), T0 + 1, 'p1')
    await replay(w, 'post-tool-use', 'door', launch('S1', 'R1', 'T1'), T0 + 10, 'l1')
    await replay(w, 'user-prompt-submit', 'whole', prompt('S2'), T0 + 21, 'p2')
    await replay(w, 'subagent-start', 'whole', subStart('S2', 'A2'), T0 + 25, 'a2')
    return w
  }
  it('control, one /clear: the subagent of S2 joins the run S1 launched and the /clear carried to S2', async () => {
    const w = await run(1)
    expect(launchOf(w, 'T1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
    expect(laneOf(w, 'A2')).toMatchObject({ session_id: 'S2', workflow_run: 'R1' })
  })
  it('two /clears, the second linked before the drain: the same start joins R1, carried on to S3 with it', async () => {
    const w = await run(2)
    expect(launchOf(w, 'T1')).toEqual({ session_id: 'S1', carried_by: 'S3' })
    expect(laneOf(w, 'A2')).toMatchObject({ session_id: 'S2', carried_by: 'S3', workflow_run: 'R1' })
  })
})

describe('N F-9\'s bounds: joinableWorkflowRunsOf down the /clear line', () => {
  // The store's own writers in the order the hooks make them live; the
  // question asked is the replayed start's (`at`).
  async function line(): Promise<{ db: DatabaseSync; joinable: (s: string, at: number) => string[] }> {
    const dir = mkdtempSync(join(tmpdir(), 'tc-joins-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const store = await FlatStore.open({ database: openNodeSqlite(join(dir, 's.db')) })
    defers.push(() => store.close())
    const db = store.store.database
    const { joinableWorkflowRunsOf } = await import('../src/workflow-runs.js')
    return { db: db as unknown as DatabaseSync, joinable: (s, at) => joinableWorkflowRunsOf(db, s, at) }
  }
  const open = (db: DatabaseSync, session: string, run: string, at: number): void => {
    db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(`t-${run}`, run, session, at)
  }
  it('a launch of S1 made after S2 started (S1 resumed elsewhere, D966 R1) is never S2\'s, at any moment', async () => {
    const { db, joinable } = await line()
    registerSelf(db as never, 'S1', MAIN, 0)
    registerSelf(db as never, 'S2', MAIN, 20)
    recordClearLink(db as never, 'S2', 'S1', { met: null })
    markStartedAgain(db as never, 'S1', 28, 'resume')
    open(db, 'S1', 'R-late', 30)
    registerSelf(db as never, 'S2b', MAIN, 35)
    recordClearLink(db as never, 'S2b', 'S1', { met: null })
    registerSelf(db as never, 'S3', MAIN, 40)
    recordClearLink(db as never, 'S3', 'S2', { met: null })
    expect(db.prepare("SELECT carried_by FROM workflow_launches WHERE run = 'R-late'").get()).toEqual({ carried_by: 'S2b' })
    expect(joinable('S2', 25)).toEqual([])
    expect(joinable('S2b', 36)).toEqual(['R-late'])
  })
  it('a start at or after the second successor\'s start is S3\'s moment, not S2\'s: S2 joins nothing then', async () => {
    const { db, joinable } = await line()
    registerSelf(db as never, 'S1', MAIN, 0)
    open(db, 'S1', 'R1', 10)
    registerSelf(db as never, 'S2', MAIN, 20)
    recordClearLink(db as never, 'S2', 'S1', { met: null })
    registerSelf(db as never, 'S3', MAIN, 40)
    recordClearLink(db as never, 'S3', 'S2', { met: null })
    expect(joinable('S2', 25)).toEqual(['R1'])
    expect(joinable('S2', 40)).toEqual([])
    expect(joinable('S3', 41)).toEqual(['R1'])
  })
  it('a launch the OTHER continuation of a session cleared twice holds is never the second continuation\'s (D1020)', async () => {
    // S1 launches R0; its /clear to S2 carries R0 to S2. S1 is resumed and
    // cleared again to S2b, and S2b's /clear to S4 is linked before the
    // drain. S2b's start at 36 asks: R0 is S2's, not S2b's.
    const { db, joinable } = await line()
    registerSelf(db as never, 'S1', MAIN, 0)
    open(db, 'S1', 'R0', 10)
    registerSelf(db as never, 'S2', MAIN, 20)
    recordClearLink(db as never, 'S2', 'S1', { met: null })
    markStartedAgain(db as never, 'S1', 28, 'resume')
    registerSelf(db as never, 'S2b', MAIN, 35)
    recordClearLink(db as never, 'S2b', 'S1', { met: null })
    registerSelf(db as never, 'S4', MAIN, 50)
    recordClearLink(db as never, 'S4', 'S2b', { met: null })
    expect(db.prepare("SELECT carried_by FROM workflow_launches WHERE run = 'R0'").get()).toEqual({ carried_by: 'S2' })
    expect(joinable('S2b', 36)).toEqual([])
    expect(joinable('S2', 25)).toEqual(['R0'])
  })
})
