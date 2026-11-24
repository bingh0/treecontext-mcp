/**
 * The fork unit's follow-ups on a fork's later events (Neon's second
 * reading of the merged code, findings 5, 7 and 10) through the REAL entry
 * paths: the hook dispatcher as install runs it (`treecontext hook
 * <event>`, a child process under a sandboxed home) and the held replay
 * (DoorReplayer). Test-made payloads in the client's shape; the store's
 * rows set up by the product's own registry functions.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { nodeTsArgs, CLI_TS, sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { registerSelf, registerSubagent } from '../src/persistence/session-registry.js'
import { recordForkLink, forkLinkOf, type ForkLink } from '../src/persistence/fork-links.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { ownerOf } from '../src/fork-owner.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { markForkPending } from '../src/hooks/fork-event.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND, SESSION_END_KIND, insertHeldEvent } from '../src/persistence/held-events.js'
import { maxSupportedVersion } from '../src/persistence/migrations/index.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = async (): Promise<CaptureWorld> => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  return w
}
const self = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
const T0 = Math.floor(Date.now() / 1000) - 3600

function onStore<T>(w: CaptureWorld, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(w.dbPath!)
  try { return fn(db) } finally { db.close() }
}
const sql = <R>(w: CaptureWorld, q: string, ...p: Array<string | number>): R[] => onStore(w, (db) => db.prepare(q).all(...p) as R[])
const launch = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
  db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
}
const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
  registerSubagent(db as never, session, agent, 'workflow-subagent', self, at)
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
}
const end = (db: DatabaseSync, session: string, reason: string, at: number, promptId?: string): void =>
  actOnSessionEnd(db as never, { sessionId: session, payload: JSON.stringify({ session_id: session, reason, hook_event_name: 'SessionEnd', ...(promptId ? { prompt_id: promptId } : {}) }), receivedAt: at })
const note = (task: string): string => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>completed</status>\n<summary>Workflow done</summary>\n</task-notification>`

function dispatch(w: CaptureWorld, event: string, payload: Record<string, unknown>): { stdout: string } {
  const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', event]), {
    input: JSON.stringify({ cwd: w.proj, ...payload }),
    env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
    cwd: w.proj, encoding: 'utf8', timeout: 60_000,
  })
  expect(r.status, `hook ${event}: ${r.stderr}`).toBe(0)
  return { stdout: r.stdout ?? '' }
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
const bash = (session: string, agent: string, id: string): Record<string, unknown> => ({
  session_id: session, hook_event_name: 'PostToolUse', agent_id: agent, agent_type: 'workflow-subagent',
  tool_name: 'Bash', tool_input: { command: 'echo n' }, tool_response: { stdout: 'n', stderr: '', interrupted: false }, tool_use_id: id,
})

describe('Neon 5 (second reading): a fork whose origin is not known, past its transcript retry bound, is linked by an event naming its origin\'s subagent', () => {
  it('a subagent\'s call under the fork links it and moves the subagent\'s lane', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 's2', 'r1', T0 + 11)
      registerSelf(db as never, 'S2', self, T0 + 21)
      recordForkLink(db as never, 'S2', { origin: null, kind: 'unknown', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'none' })
    })
    const now = Date.now()
    markForkPending(w.dbPath!, 'S2', 'unknown', { kind: 'unknown', reads: 5, first: now, last: now })
    dispatch(w, 'post-tool-use', bash('S2', 's2', 'toolu_n5'))
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ origin: 'S1', kind: 'event' })
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 's2'")).toEqual([{ session_id: 'S2' }])
  }, 120_000)
  it('control, no fork: a session\'s call naming its own subagent links nothing', async () => {
    const w = await world()
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 's2', 'r1', T0 + 11) })
    dispatch(w, 'post-tool-use', bash('S1', 's2', 'toolu_n5c'))
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S1'))).toBeNull()
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 's2'")).toEqual([{ session_id: 'S1' }])
  }, 120_000)
})

describe('Neon 7 (second reading): a fork whose start\'s link could not be written is linked at its next event by the work it names', () => {
  it('a workflow\'s result arriving at the fork\'s first prompt links it to the original and closes the run at the fork', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
      end(db, 'S1', 'resume', T0 + 20, 'p1')
      // The fork's start registered it; its link's write failed (K5).
      registerSelf(db as never, 'S2', self, T0 + 21)
    })
    markForkPending(w.dbPath!, 'S2')
    dispatch(w, 'user-prompt-submit', { session_id: 'S2', hook_event_name: 'UserPromptSubmit', prompt: note('t1') })
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ origin: 'S1' })
    expect(sql(w, "SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2', ended: 1 }])
  }, 120_000)
})

describe('Neon 7 (second reading): the prompt id a fork\'s start carried, kept where its link could not be written, links it at its next event', () => {
  it('a plain call of the fork, the marker holding the prompt id the start wrote, links it as the branch its original\'s "resume" end names', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
      // Held as the end hook holds it, and acted on.
      insertHeldEvent(db as never, { kind: SESSION_END_KIND, sessionId: 'S1', payload: JSON.stringify({ session_id: 'S1', reason: 'resume', hook_event_name: 'SessionEnd', prompt_id: 'p1' }), receivedAt: T0 + 20, ledgerId: 'n7-end' })
      end(db, 'S1', 'resume', T0 + 20, 'p1')
      registerSelf(db as never, 'S2', self, T0 + 21)
    })
    // As session-start.ts writes it when the start's link write fails.
    markForkPending(w.dbPath!, 'S2', 'unknown', { kind: 'unknown', reads: 0, first: Date.now(), last: 0, promptId: 'p1' })
    dispatch(w, 'post-tool-use', { session_id: 'S2', hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '', stderr: '', interrupted: false }, tool_use_id: 'toolu_n7b' })
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ origin: 'S1', kind: 'branch', promptId: 'p1' })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2' }])
  }, 120_000)
})

describe('Neon 10 (second reading): a start of the original made before its first /branch is the first branch\'s', () => {
  const twice = (db: DatabaseSync): void => {
    registerSelf(db as never, 'S1', self, T0)
    launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
    end(db, 'S1', 'resume', T0 + 20)
    registerSelf(db as never, 'S2', self, T0 + 21)
    recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' } as ForkLink)
    db.prepare("UPDATE session_registry SET resumed_at = ?, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run(T0 + 50)
    launch(db, 't3', 'r3', 'S1', T0 + 60); lane(db, 'S1', 'a3', 'r3', T0 + 61)
    end(db, 'S1', 'resume', T0 + 100)
    registerSelf(db as never, 'S3', self, T0 + 101)
    recordForkLinkMoving(db as never, 'S3', { origin: 'S1', kind: 'branch', at: T0 + 101, startedAt: T0 + 101, start: 'seen', sign: 'test' } as ForkLink)
  }
  it('the owner of a start of the original at a moment before both branches is the first branch, not the newest', async () => {
    const w = await world()
    onStore(w, (db) => {
      twice(db)
      expect(ownerOf(db as never, { sessionId: 'S1', start: true, at: T0 + 15 })).toBe('S2')
      expect(ownerOf(db as never, { sessionId: 'S1', start: true, at: T0 + 70 })).toBe('S3')
      // The first branch branched again, before the start landed: followed.
      end(db, 'S2', 'resume', T0 + 30)
      registerSelf(db as never, 'S4', self, T0 + 31)
      recordForkLinkMoving(db as never, 'S4', { origin: 'S2', kind: 'branch', at: T0 + 31, startedAt: T0 + 31, start: 'seen', sign: 'test' } as ForkLink)
      expect(ownerOf(db as never, { sessionId: 'S1', start: true, at: T0 + 15 })).toBe('S4')
    })
  }, 120_000)
  /** A held subagent start of S1 from before the branch, replayed, then
   *  its held launch, replayed: s4's placement, with or without the branch. */
  const sequence = async (fork: boolean): Promise<{ owner: string; s4: Record<string, unknown> }> => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
      if (fork) {
        end(db, 'S1', 'resume', T0 + 20)
        registerSelf(db as never, 'S2', self, T0 + 21)
        recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' } as ForkLink)
      }
    })
    await replay(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 's4', agent_type: 'workflow-subagent' }, T0 + 12, 'n10-start')
    await replay(w, 'post-tool-use', {
      session_id: 'S1', hook_event_name: 'PostToolUse', tool_name: 'Workflow', tool_input: {}, tool_use_id: 'toolu_wf9',
      tool_response: { status: 'async_launched', taskType: 'local_workflow', runId: 'r9', taskId: 't9', workflowName: 'w9' },
    }, T0 + 13, 'n10-launch')
    const owner = sql<{ s: string }>(w, "SELECT session_id AS s FROM workflow_launches WHERE task_id = 't9'")[0]!.s
    const s4 = sql<Record<string, unknown>>(w, "SELECT session_id, workflow_run, workflow_wait, workflow_candidates FROM session_registry WHERE agent_id = 's4'")[0]!
    return { owner, s4 }
  }
  it('a held subagent start and then the held launch of the original, from before the branch, replayed after it: the start is placed as with no fork, at the branch', async () => {
    const plain = await sequence(false)
    const forked = await sequence(true)
    expect([plain.owner, plain.s4['session_id']]).toEqual(['S1', 'S1'])
    expect([forked.owner, forked.s4['session_id']]).toEqual(['S2', 'S2'])
    const { session_id: _a, ...placedPlain } = plain.s4
    const { session_id: _b, ...placedForked } = forked.s4
    expect(placedForked).toEqual(placedPlain)
  }, 120_000)
})

describe('the third outside review, C F-5: a subagent the branch finished, started again by the resumed original after the link, is the original\'s again, one lane (D609, D904)', () => {
  /** S1 has a background Agent-tool subagent a1 live at its /branch into S2
   *  (moved); a1 ends in the branch; S1 is resumed in another terminal at
   *  T0 + 30 (its start again, recordSessionProcess). */
  const branchedFinishedResumed = async (resume: boolean | 'door' = true): Promise<CaptureWorld> => {
    const w = await world()
    const { retireSubagent } = await import('../src/persistence/session-registry.js')
    const { recordSessionProcess, markStartedAgain } = await import('../src/session-ends.js')
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      registerSubagent(db as never, 'S1', 'a1', 'Explore', self, T0 + 5)
      end(db, 'S1', 'resume', T0 + 10)
      registerSelf(db as never, 'S2', self, T0 + 11)
      const link = recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 11, startedAt: T0 + 11, start: 'seen', sign: 'test' } as ForkLink)
      expect(link.moved?.lanes.map((l) => `${l.agent}<-${l.from}`)).toEqual(['a1<-S1'])
      retireSubagent(db as never, 'S2', 'a1', T0 + 20)
      if (resume === 'door') markStartedAgain(db as never, 'S1', T0 + 30, 'resume')
      else if (resume) recordSessionProcess(db as never, 'S1', 999_999_999, { at: T0 + 30, source: 'resume', recordable: () => false })
    })
    return w
  }
  const rowsOf = (w: CaptureWorld): Array<Record<string, unknown>> =>
    sql<Record<string, unknown>>(w, "SELECT session_id, stopped_at, ended FROM session_registry WHERE agent_id = 'a1' ORDER BY session_id").map((r) => ({ ...r }))

  it('C F-5 live: the resumed original\'s SubagentStart takes the one row back to the original, live there, and the branch\'s exit leaves it so', async () => {
    const w = await branchedFinishedResumed()
    dispatch(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })
    expect(rowsOf(w)).toEqual([{ session_id: 'S1', stopped_at: null, ended: null }])
    // The link's moved set says the row went back, and to whom.
    onStore(w, (db) => { expect(forkLinkOf(db as never, 'S2')?.moved?.lanes).toEqual([{ agent: 'a1', from: 'S1', returned: { at: expect.any(Number), to: 'S1' } }]) })
    onStore(w, (db) => { end(db, 'S2', 'prompt_input_exit', T0 + 50) })
    expect(rowsOf(w)).toEqual([{ session_id: 'S1', stopped_at: null, ended: null }])
  }, 120_000)

  it('C F-5 live, control: with the original not resumed since its /branch, a start under its id is a late one of before the move: the branch keeps the row', async () => {
    const w = await branchedFinishedResumed(false)
    dispatch(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })
    expect(rowsOf(w)).toEqual([{ session_id: 'S2', stopped_at: null, ended: null }])
  }, 120_000)

  it('C F-5 live, the resume replayed from the door: a resume of the original that waited at an older store\'s door is replayed (sessionStartDoor: its latest start, the branch\'s "resume" end left as it was); a start under its id after that is the original\'s again', async () => {
    const w = await branchedFinishedResumed('door')
    onStore(w, (db) => { expect(db.prepare("SELECT ended, resumed_at FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get()).toMatchObject({ ended: 'session-end', resumed_at: T0 + 30 }) })
    dispatch(w, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' })
    expect(rowsOf(w)).toEqual([{ session_id: 'S1', stopped_at: null, ended: null }])
  }, 120_000)

  it('C F-5 at a replay, by the start\'s moment: one made after the link goes back to the original; one made before it (a late start of the original) stays with the branch', async () => {
    const after = await branchedFinishedResumed()
    await replay(after, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' }, T0 + 40, 'f5-after')
    expect(rowsOf(after)).toEqual([{ session_id: 'S1', stopped_at: null, ended: null }])
    const before = await branchedFinishedResumed()
    await replay(before, 'subagent-start', { session_id: 'S1', hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'Explore' }, T0 + 8, 'f5-before')
    expect(rowsOf(before)).toEqual([{ session_id: 'S2', stopped_at: null, ended: null }])
  }, 120_000)
})
