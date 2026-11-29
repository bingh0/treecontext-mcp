/**
 * carryAfterReplay (D988): an event replayed after a /clear's link is
 * carried by the link whose successor started at or after the event's
 * moment, the earliest such, whatever order the successors' ids sort in.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { carryAfterReplay, carryHeldWork } from '../src/persistence/session-registry.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND } from '../src/persistence/held-events.js'
import { maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'

const dirs: string[] = []
const defers: Array<() => unknown> = []
afterEach(async () => {
  for (const f of defers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

async function store(): Promise<DatabaseSync> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-car-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  await (await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })).close()
  return new DatabaseSync(path)
}

describe('carryAfterReplay chooses the successor by its start, not by its id (D988)', () => {
  // S1 holds a launch begun at 50. Two sessions each name S1 as their
  // predecessor: the early one started at 100, the late one at 300.
  for (const [early, late] of [['Sa', 'Sz'], ['Sz', 'Sa']] as const) {
    it(`the early successor is ${early} and the late one ${late}: an event at 50 carries to the early one`, async () => {
      const raw = await store()
      try {
        const self = (id: string, at: number): void => { raw.prepare("INSERT INTO session_registry(session_id, agent_id, started_at) VALUES (?, '', ?)").run(id, at) }
        const link = (to: string, from: string): void => { raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`session_chain:${to}`, JSON.stringify(from)) }
        self('S1', 1); self(early, 100); self(late, 300)
        link(early, 'S1'); link(late, 'S1')
        raw.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'run-t1', 'S1', 50)
        expect(carryAfterReplay(raw as never, 'S1', 50)).toBe(1)
        expect(raw.prepare('SELECT carried_by FROM workflow_launches WHERE task_id = ?').get('t1')).toEqual({ carried_by: early })
      } finally { raw.close() }
    })
  }
})

describe('carryHeldWork bounds a subagent by its latest life (D966, D1005)', () => {
  it('a workflow subagent the earlier session started before the link and started again after it stays the earlier session\'s; one resumed by the link\'s start is carried', async () => {
    const raw = await store()
    try {
      const lane = (agent: string, started: number, resumed: number | null): void => {
        raw.prepare("INSERT INTO session_registry(session_id, agent_id, agent_type, started_at, resumed_at) VALUES ('S1', ?, 'workflow-subagent', ?, ?)").run(agent, started, resumed)
      }
      lane('plain', 5, null)
      lane('resumed-by', 5, 90)
      lane('resumed-after', 5, 200)
      expect(carryHeldWork(raw as never, 'S1', 'S2', 100)).toBe(2)
      expect(raw.prepare("SELECT agent_id, carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id != '' ORDER BY agent_id").all())
        .toEqual([{ agent_id: 'plain', carried_by: 'S2' }, { agent_id: 'resumed-after', carried_by: null }, { agent_id: 'resumed-by', carried_by: 'S2' }])
    } finally { raw.close() }
  })
})

// The second outside review's R-13 and R-5: D988's "after the link means the
// events' order" applied to what the INSERT triggers stamp and to the
// earlier session's own mark.
const MAIN = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const carriedOf = (raw: DatabaseSync, session: string, agent: string): unknown =>
  (raw.prepare('SELECT carried_by FROM session_registry WHERE session_id = ? AND agent_id = ?').get(session, agent) as { carried_by: unknown } | undefined)?.carried_by
const launchOf = (raw: DatabaseSync, task: string): unknown => ({ ...raw.prepare('SELECT session_id, carried_by FROM workflow_launches WHERE task_id = ?').get(task) as object })

describe('cleared, resumed, cleared again: work begun before the first successor started is that successor\'s (R-13, D988)', () => {
  it('a replayed launch and lane of 150, stamped by the triggers with the second successor, are carried to the first', async () => {
    const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
    const { recordClearLink, markStartedAgain } = await import('../src/session-ends.js')
    const raw = await store()
    try {
      registerSelf(raw as never, 'S1', MAIN, 100)
      registerSelf(raw as never, 'S2', MAIN, 200)
      recordClearLink(raw as never, 'S2', 'S1', { met: null })
      markStartedAgain(raw as never, 'S1', 300, 'resume')
      registerSelf(raw as never, 'S3', MAIN, 400)
      recordClearLink(raw as never, 'S3', 'S1', { met: null })
      expect(carriedOf(raw, 'S1', '')).toBe('S3')
      // S1's own launch of 350 (after its resume, before S3) is S3's, as is
      // what it began after S2: never moved back.
      raw.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('t350', 'run-350', 'S1', 350)").run()
      raw.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('t150', 'run-150', 'S1', 150)").run()
      registerSubagent(raw as never, 'S1', 'A350', 'workflow-subagent', MAIN, 350)
      registerSubagent(raw as never, 'S1', 'A150', 'workflow-subagent', MAIN, 150)
      expect([launchOf(raw, 't150'), carriedOf(raw, 'S1', 'A150')]).toEqual([{ session_id: 'S1', carried_by: 'S3' }, 'S3'])
      carryAfterReplay(raw as never, 'S1', 150)
      expect(launchOf(raw, 't150')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      expect(carriedOf(raw, 'S1', 'A150')).toBe('S2')
      expect(launchOf(raw, 't350')).toEqual({ session_id: 'S1', carried_by: 'S3' })
      expect(carriedOf(raw, 'S1', 'A350')).toBe('S3')
      expect(carriedOf(raw, 'S1', '')).toBe('S3')
    } finally { raw.close() }
  })
})

describe('a /clear linked before the earlier session\'s held start: the start replayed marks it (R-5, D969, D988)', () => {
  it('the replayed start, launch and lane are the successor\'s, and the earlier session\'s own row names it, so a later write of it is carried too', async () => {
    const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const raw = await store()
    try {
      registerSelf(raw as never, 'S2', MAIN, 110)
      recordClearLink(raw as never, 'S2', 'S1', { met: null })
      // The drain replays S1's start (100), its launch (101) and lane (102),
      // each followed by the replay's bounded carry.
      registerSelf(raw as never, 'S1', MAIN, 100)
      carryAfterReplay(raw as never, 'S1', 100, { ownStart: true })
      raw.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('tR', 'run-R', 'S1', 101)").run()
      carryAfterReplay(raw as never, 'S1', 101)
      registerSubagent(raw as never, 'S1', 'A', 'workflow-subagent', MAIN, 102)
      carryAfterReplay(raw as never, 'S1', 102)
      expect(launchOf(raw, 'tR')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      expect(carriedOf(raw, 'S1', 'A')).toBe('S2')
      expect(carriedOf(raw, 'S1', '')).toBe('S2')
      // A write of S1 that is no replay (a hook delayed on the lock): carried at its write.
      raw.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('tL', 'run-L', 'S1', 105)").run()
      expect(launchOf(raw, 'tL')).toEqual({ session_id: 'S1', carried_by: 'S2' })
    } finally { raw.close() }
  })

  it('a successor cleared again before the start is replayed: the earlier session\'s own row names the end of the line, as the second link would have carried its mark (D969)', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const raw = await store()
    try {
      registerSelf(raw as never, 'S2', MAIN, 110)
      recordClearLink(raw as never, 'S2', 'S1', { met: null })
      registerSelf(raw as never, 'S3', MAIN, 130)
      recordClearLink(raw as never, 'S3', 'S2', { met: null })
      registerSelf(raw as never, 'S1', MAIN, 100)
      carryAfterReplay(raw as never, 'S1', 100, { ownStart: true })
      expect(carriedOf(raw, 'S1', '')).toBe('S3')
      raw.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('tL', 'run-L', 'S1', 105)").run()
      expect(launchOf(raw, 'tL')).toEqual({ session_id: 'S1', carried_by: 'S3' })
    } finally { raw.close() }
  })

  it('a replayed start of the earlier session after its successor started leaves it unmarked; so does an old start replayed once it was started again elsewhere after the link (D966)', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink, markStartedAgain } = await import('../src/session-ends.js')
    const raw = await store()
    try {
      registerSelf(raw as never, 'S2', MAIN, 110)
      recordClearLink(raw as never, 'S2', 'S1', { met: null })
      registerSelf(raw as never, 'S1', MAIN, 120)
      carryAfterReplay(raw as never, 'S1', 120, { ownStart: true })
      expect(carriedOf(raw, 'S1', '')).toBeNull()
    } finally { raw.close() }
    const raw2 = await store()
    try {
      registerSelf(raw2 as never, 'S1', MAIN, 90)
      registerSelf(raw2 as never, 'S2', MAIN, 110)
      recordClearLink(raw2 as never, 'S2', 'S1', { met: null })
      // S1 resumed in another terminal at 150, recorded live; then a start
      // of S1 from 100, held through an outage, is replayed.
      markStartedAgain(raw2 as never, 'S1', 150, 'resume')
      expect(carriedOf(raw2, 'S1', '')).toBeNull()
      carryAfterReplay(raw2 as never, 'S1', 100, { ownStart: true })
      expect(carriedOf(raw2, 'S1', '')).toBeNull()
    } finally { raw2.close() }
  })
})

// The same two, through the server's replayer of events held beside the
// store (DoorReplayer): the event's own hook code writes the rows, then the
// replay's carry runs, as door-replay.ts runs it.
describe('through the replayer of held events (R-13, R-5)', () => {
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
  async function replay(w: CaptureWorld, hook: string, payload: Record<string, unknown>, at: number, id: string): Promise<void> {
    const raw = new DatabaseSync(w.dbPath!)
    const r = new DoorReplayer(raw, w.dbPath!)
    try {
      expect(await r.replay({
        kind: DOOR_EVENT_KIND, sessionId: String(payload['session_id']), payload: JSON.stringify({ cwd: w.proj, ...payload }),
        receivedAt: at, ledgerId: id, door: { hook, shape: 'whole', namespace: null, client: 'claude', schema: maxSupportedVersion } as never,
      })).toBe(true)
    } finally { await r.close(); raw.close() }
  }

  it('R-13: a workflow subagent\'s start from before the first /clear, replayed after the second, is the first successor\'s', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink, markStartedAgain } = await import('../src/session-ends.js')
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', MAIN, T0)
      registerSelf(db as never, 'S2', MAIN, T0 + 100)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      markStartedAgain(db as never, 'S1', T0 + 200, 'resume')
      registerSelf(db as never, 'S3', MAIN, T0 + 300)
      recordClearLink(db as never, 'S3', 'S1', { met: null })
    })
    await replay(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a50', agent_type: 'workflow-subagent' }, T0 + 50, 'r13-start')
    onStore(w, (db) => {
      expect(carriedOf(db, 'S1', 'a50')).toBe('S2')
      expect(carriedOf(db, 'S1', '')).toBe('S3')
    })
  })

  it('R-5: a replayed event that is not the session\'s own start never marks it: the earlier session showed life after its link, and a subagent\'s start of its from before the link, replayed, is carried alone', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', MAIN, T0)
      registerSelf(db as never, 'S2', MAIN, T0 + 100)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      expect(carriedOf(db, 'S1', '')).toBe('S2')
    })
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'go on' }, T0 + 120, 'r5-prompt')
    onStore(w, (db) => { expect(carriedOf(db, 'S1', '')).toBeNull() })
    await replay(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a50', agent_type: 'workflow-subagent' }, T0 + 50, 'r5-sub')
    onStore(w, (db) => {
      expect(carriedOf(db, 'S1', 'a50')).toBe('S2')
      expect(carriedOf(db, 'S1', '')).toBeNull()
    })
  })

  // D1261: a /clear carries an Agent-tool subagent as it carries a
  // workflow's, and the replay's carry does so too (carryHeldWork with
  // agentTool, no type clause): a start of the Agent tool's from before the
  // link, replayed after it, goes with the line.
  it('D1261: an Agent-tool subagent\'s start from before the link, replayed after it, is carried to the successor (the earlier session showed life after its link, so no trigger stamped it)', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', MAIN, T0)
      registerSelf(db as never, 'S2', MAIN, T0 + 100)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
    })
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'go on' }, T0 + 120, 'agt-prompt')
    onStore(w, (db) => { expect(carriedOf(db, 'S1', '')).toBeNull() })
    await replay(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'g50', agent_type: 'general-purpose' }, T0 + 50, 'agt-sub')
    onStore(w, (db) => {
      expect(db.prepare("SELECT agent_type FROM session_registry WHERE session_id = 'S1' AND agent_id = 'g50'").get()).toEqual({ agent_type: 'general-purpose' })
      expect(carriedOf(db, 'S1', 'g50')).toBe('S2')
    })
  })

  it('D1261 with R-13: an Agent-tool subagent\'s start from before the first /clear, replayed after the second, is the first successor\'s', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink, markStartedAgain } = await import('../src/session-ends.js')
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', MAIN, T0)
      registerSelf(db as never, 'S2', MAIN, T0 + 100)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      markStartedAgain(db as never, 'S1', T0 + 200, 'resume')
      registerSelf(db as never, 'S3', MAIN, T0 + 300)
      recordClearLink(db as never, 'S3', 'S1', { met: null })
    })
    await replay(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'g50', agent_type: 'general-purpose' }, T0 + 50, 'agt-r13')
    onStore(w, (db) => {
      expect(carriedOf(db, 'S1', 'g50')).toBe('S2')
      expect(carriedOf(db, 'S1', '')).toBe('S3')
    })
  })

  it('R-5: the earlier session\'s start, held while its /clear was linked and replayed, marks it with its successor', async () => {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { recordClearLink } = await import('../src/session-ends.js')
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S2', MAIN, T0 + 100)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
    })
    await replay(w, 'session-start', { session_id: 'S1', hook_event_name: 'SessionStart', source: 'startup' }, T0 + 10, 'r5-start')
    onStore(w, (db) => {
      expect(carriedOf(db, 'S1', '')).toBe('S2')
      // A write of S1 that is no replay is carried at its write (D969).
      db.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('tL', 'run-L', 'S1', ?)").run(T0 + 20)
      expect(launchOf(db, 'tL')).toEqual({ session_id: 'S1', carried_by: 'S2' })
    })
  })
})
