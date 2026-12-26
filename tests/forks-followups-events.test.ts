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
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { nodeTsArgs, CLI_TS, sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { registerSelf, registerSubagent } from '../src/persistence/session-registry.js'
import { recordForkLink, forkLinkOf, type ForkLink } from '../src/persistence/fork-links.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { ownerOf } from '../src/fork-owner.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { laneRowKey } from '../src/subagent-endings.js'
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

/**
 * fx5-lane (D1140, the owner's answer of 2026-11-26 to item 9): a subagent
 * the /branch held, finished there, and taken back by the resumed original
 * (C F-5, D1065) reads as ONE lane through every reader of a lane: the rows
 * it wrote while the branch held it are in it, marked so.
 * Payloads: the recorded lines of 2.1.327 agent-tool-resumed-subagent (the
 * subagent's two Bash calls, lines 9 and 18; its start again, line 15) and
 * 2.1.328 agent-tool-resumed-after-summary (its stop with a summary, line
 * 12), the session and agent ids put in; the registry and the link set up
 * by the product's own functions, as the C F-5 rows above.
 */
describe('fx5-lane: a lane taken back after a /branch reads whole, the branch\'s part marked (D1140, D1065, D609, D904)', () => {
  const recorded = (version: string, file: string, line: number): Record<string, unknown> => {
    const text = readFileSync(join(import.meta.dirname, 'fixtures', 'claude-code-hooks', version, file), 'utf8').split('\n')[line - 1]!
    const p = JSON.parse(text) as Record<string, unknown>
    delete p['cwd']; delete p['transcript_path']; delete p['agent_transcript_path']
    return p
  }
  const as = (p: Record<string, unknown>, session: string, agent: string, patch: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ ...p, session_id: session, agent_id: agent, agent_type: 'limited', ...patch })
  const callOf = (n: 9 | 18, word: string, id: string): Record<string, unknown> => {
    const p = recorded('2.1.327', 'agent-tool-resumed-subagent.ndjson', n)
    return { ...p, tool_input: { command: `echo ${word}`, description: 'Echo' }, tool_response: { stdout: word, stderr: '', interrupted: false, isImage: false }, tool_use_id: id }
  }
  const stopOf = (said: string): Record<string, unknown> => ({ ...recorded('2.1.328', 'agent-tool-resumed-after-summary.ndjson', 12), last_assistant_message: said })
  const startAgain = recorded('2.1.327', 'agent-tool-resumed-subagent.ndjson', 15)

  /** S1's subagent a1 writes before the /branch (laneword before), is moved
   *  to S2 at the link, writes there and stops there with a summary
   *  (laneword branch, "laneword branch summary"); S1 is resumed and starts
   *  it again (the take-back), and it writes under S1 (laneword after). */
  const taken = async (o: { inBranch?: (w: CaptureWorld) => Promise<void> } = {}): Promise<CaptureWorld> => {
    const w = await world()
    const { recordSessionProcess } = await import('../src/session-ends.js')
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); registerSubagent(db as never, 'S1', 'a1', 'limited', self, T0 + 5) })
    dispatch(w, 'post-tool-use', as(callOf(9, 'lanewordbefore', 'toolu_l1'), 'S1', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => {
      end(db, 'S1', 'resume', T0 + 10)
      registerSelf(db as never, 'S2', self, T0 + 11)
      const link = recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 11, startedAt: T0 + 11, start: 'seen', sign: 'test' } as ForkLink)
      expect(link.moved?.lanes.map((l) => `${l.agent}<-${l.from}`)).toEqual(['a1<-S1'])
    })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordbranch', 'toolu_l2'), 'S2', 'a1'))
    dispatch(w, 'subagent-stop', as(stopOf('lanewordbranch summary'), 'S2', 'a1'))
    await drainStaging(w)
    await o.inBranch?.(w)
    onStore(w, (db) => { recordSessionProcess(db as never, 'S1', 999_999_999, { at: T0 + 30, source: 'resume', recordable: () => false }) })
    dispatch(w, 'subagent-start', as(startAgain, 'S1', 'a1'))
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordafter', 'toolu_l3'), 'S1', 'a1'))
    await drainStaging(w)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ session_id: 'S1' }])
    return w
  }
  const words = (contents: string[]): string[] => ['lanewordbefore', 'lanewordbranch', 'lanewordafter'].filter((k) => contents.some((c) => c.includes(k)))
  const all = ['lanewordbefore', 'lanewordbranch', 'lanewordafter']

  const branchMark = { branch: 'S2', takenBackAt: expect.any(Number), takenBackBy: 'S1' }
  const WORDS = 'lanewordbefore lanewordbranch lanewordafter'
  /** Each word's rows as a reader returns them, with the mark each carries. */
  const byWord = (rows: Array<{ content: unknown; heldByBranch?: unknown }>): Record<string, unknown[]> => {
    const out: Record<string, unknown[]> = {}
    for (const k of all) out[k] = rows.filter((r) => String(r.content).includes(k)).map((r) => r.heldByBranch ?? null)
    return out
  }

  it('the lane\'s trail by its agent id (export with writer): the three parts, the branch\'s two rows (its call, its summary) marked with the branch and the take-back', async () => {
    const w = await taken()
    const trail = w.store!.writerTrail('a1', 100)
    expect(words(trail.nodes.map((n) => String(n.content)))).toEqual(all)
    const marked = trail.nodes.filter((n) => n.heldByBranch !== undefined).map((n) => String(n.content).includes('lanewordbranch'))
    expect(marked).toEqual([true, true])
    expect(trail.nodes.find((n) => String(n.content).includes('lanewordbranch'))?.heldByBranch).toEqual(branchMark)
    const at = onStore(w, (db) => forkLinkOf(db as never, 'S2')?.moved?.lanes[0]?.returned?.at)
    expect(trail.nodes.find((n) => n.heldByBranch !== undefined)?.heldByBranch?.takenBackAt).toBe(at)
    // The rows themselves are not rewritten: no stamp of the mark is stored.
    expect(sql(w, "SELECT COUNT(*) AS n FROM nodes WHERE instr(metadata_json, 'heldByBranch') > 0")).toEqual([{ n: 0 }])
  }, 240_000)

  it('a search made as the subagent (its own scope, subagentScopeFor) and a search with metadata_filter _writer_agent_id: the three parts, the branch\'s marked', async () => {
    const w = await taken()
    const store = w.store!
    const role = String(store.writerTrail('a1', 100).nodes[0]!.metadata?.['_writer'])
    const own = await store.query(WORDS, { topK: 50, laneScope: store.subagentScopeFor('S1', role, { agentId: 'a1', run: null }) })
    expect(byWord(own)).toEqual({ lanewordbefore: [null], lanewordbranch: [branchMark, branchMark], lanewordafter: [null] })
    const filtered = await store.query(WORDS, { topK: 50, metadataFilter: { _writer_agent_id: 'a1' } })
    expect(byWord(filtered)).toEqual({ lanewordbefore: [null], lanewordbranch: [branchMark, branchMark], lanewordafter: [null] })
  }, 240_000)

  it('the main lane\'s search (laneRowsSql) cuts the helper\'s trail in every part alike, and what its reply names (laneTrailsSql) holds the branch\'s part', async () => {
    const w = await taken()
    const store = w.store!
    expect(await store.query(WORDS, { topK: 50, lane: 'main', metadataFilter: { _writer_agent_id: 'a1' } }).then((r) => r.filter((h) => !String(h.content).includes('summary')).length)).toBe(0)
    // Each part's own word is found in the lane, the branch's and the one after it alike.
    for (const word of ['lanewordbefore', 'lanewordbranch', 'lanewordafter']) {
      const names = store.searchAside(word, 'main', { metadataFilter: { _writer_agent_id: 'a1' } }).names
      expect(names?.lanes.map((l) => [l.lane, l.held]), word).toEqual([[{ run: null, agent_id: 'a1', writer: 'limited' }, 1]])
    }
  }, 240_000)

  it('the list of lanes (subagentLanes, store-wide and by session) gives the lane the branch\'s session, and its row count (laneRowCounts) counts the branch\'s rows', async () => {
    const w = await taken()
    const store = w.store!
    const counted = (await import('../src/subagent-endings.js')).OUTCOME_LIVE
    for (const lanes of [store.subagentLanes(), store.subagentLanes('S1')]) {
      const lane = lanes.find((l) => l.agent_id === 'a1')!
      expect([lane.session_id, [...lane.sessions].sort()]).toEqual(['S1', ['S1', 'S2']])
      // Every row the subagent wrote: before (1), the branch's call and summary (2), its start-again line and after (2).
      expect(store.laneRowCounts([lane]).get(laneRowKey(lane))).toBe(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1'")[0]!.n)
      expect(lane.outcome).toBe(counted)
    }
  }, 240_000)

  it('the lane\'s return (legSummaryOf) is the newest summary of every part: the branch\'s, until the subagent stops again under the original', async () => {
    const w = await taken()
    const branchSummary = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE session_key = 'S2' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!.node_id
    expect(w.store!.legSummaryOf({ sessionId: 'S1', agentId: 'a1' } as never)).toBe(branchSummary)
    // The lane's ending reads the branch's summary as its evidence (the
    // lane is live again: not yet ended).
    const { endingOf } = await import('../src/subagent-endings.js')
    const branchAt = sql<{ t: number }>(w, `SELECT created_at AS t FROM nodes WHERE node_id = '${branchSummary}'`)[0]!.t
    expect(onStore(w, (db) => endingOf(db as never, 'S1', 'a1'))).toMatchObject({ outcome: 'not yet ended', evidence: { summaryAt: branchAt } })
    dispatch(w, 'subagent-stop', as(stopOf('lanewordafter summary'), 'S1', 'a1'))
    await drainStaging(w)
    const after = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE session_key = 'S1' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!.node_id
    expect(w.store!.legSummaryOf({ sessionId: 'S1', agentId: 'a1' } as never)).toBe(after)
  }, 240_000)

  // ── Second pass (review BACK 1-4; D1141 [I]: one bound for the whole
  // lane, the take-back's moment) ──

  /** The take-back's moment, from the link's `returned` note at `link`. */
  const takenBackAt = (w: CaptureWorld, link = 'S2'): number => onStore(w, (db) => forkLinkOf(db as never, link)!.moved!.lanes.find((l) => l.agent === 'a1')!.returned!.at)
  const markOf = (link: string, branch = link): Record<string, unknown> => ({ branch, takenBackAt: expect.any(Number), takenBackBy: 'S1' })
  const LATER = 'lanewordlater'

  it('D1141, review BACK 1: the branch starts a1 again after the take-back and it writes and stops there: that row is the branch\'s own, never marked, never in the original\'s lane, its row count, its ending or its newest summary', async () => {
    const w = await taken()
    const branchSummary = sql<{ node_id: string; t: number }>(w, "SELECT node_id, created_at AS t FROM nodes WHERE session_key = 'S2' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!
    dispatch(w, 'subagent-start', as(startAgain, 'S2', 'a1'))
    dispatch(w, 'post-tool-use', as(callOf(18, LATER, 'toolu_l4'), 'S2', 'a1'))
    dispatch(w, 'subagent-stop', as(stopOf(`${LATER} summary`), 'S2', 'a1'))
    await drainStaging(w)
    const at = takenBackAt(w)
    const store = w.store!
    // The branch's second life is a registration of its own.
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1' ORDER BY session_id")).toEqual([{ session_id: 'S1' }, { session_id: 'S2' }])
    const later = sql<{ node_id: string; t: number }>(w, `SELECT node_id, created_at AS t FROM nodes WHERE session_key = 'S2' AND instr(CAST(content AS TEXT), '${LATER}') > 0`)
    expect(later.length).toBe(2)
    for (const r of later) expect(r.t).toBeGreaterThanOrEqual(at)
    const laterIds = new Set(later.map((r) => r.node_id))
    // The trail by agent id and the agent-id search: the later rows carry no mark; the branch's of before do.
    const trail = store.writerTrail('a1', 100).nodes
    expect(trail.filter((n) => laterIds.has(String(n.nodeId))).map((n) => n.heldByBranch ?? null)).toEqual([null, null])
    expect(trail.filter((n) => String(n.content).includes('lanewordbranch')).map((n) => n.heldByBranch ?? null)).toEqual([markOf('S2'), markOf('S2')])
    const filtered = await store.query(`${WORDS} ${LATER}`, { topK: 50, metadataFilter: { _writer_agent_id: 'a1' } })
    expect(filtered.filter((h) => laterIds.has(h.nodeId)).map((h) => h.heldByBranch ?? null)).toEqual([null, null])
    // The original's lane: S2 bounded by the take-back; its count leaves the later rows out.
    const inS1Lane = sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1' AND (session_key = 'S1' OR (session_key = 'S2' AND created_at < ?))", at)[0]!.n
    for (const lanes of [store.subagentLanes(), store.subagentLanes('S1')]) {
      const lane = lanes.find((l) => l.agent_id === 'a1' && l.session_id === 'S1')!
      expect([[...lane.sessions].sort(), lane.before]).toEqual([['S1', 'S2'], { S2: at }])
      expect(store.laneRowCounts([lane]).get(laneRowKey(lane))).toBe(inS1Lane)
    }
    // Gate D-forks-5: the list holds both lanes of a1 (the original's and
    // the branch's second life); each reads its own count, not one of them
    // both (laneRowCounts keyed by session and agent id).
    const both = store.subagentLanes().filter((l) => l.agent_id === 'a1')
    const counts = store.laneRowCounts(both)
    expect([both.length, counts.size, counts.get(laneRowKey({ session_id: 'S1', agent_id: 'a1' }))]).toEqual([2, 2, inS1Lane])
    expect(counts.get(laneRowKey({ session_id: 'S2', agent_id: 'a1' }))).toBeGreaterThanOrEqual(later.length)
    // Its ending and its newest summary stay the branch's of before the take-back.
    expect(store.legSummaryOf({ sessionId: 'S1', agentId: 'a1' } as never)).toBe(branchSummary.node_id)
    const { endingOf } = await import('../src/subagent-endings.js')
    expect(onStore(w, (db) => endingOf(db as never, 'S1', 'a1'))?.evidence.summaryAt).toBe(branchSummary.t)
  }, 240_000)

  it('review BACK 2, control: a lane the branch holds and the original never takes back: no row of it is marked, in the trail or the agent-id search', async () => {
    const w = await world()
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); registerSubagent(db as never, 'S1', 'a1', 'limited', self, T0 + 5) })
    dispatch(w, 'post-tool-use', as(callOf(9, 'lanewordbefore', 'toolu_c1'), 'S1', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => {
      end(db, 'S1', 'resume', T0 + 10)
      registerSelf(db as never, 'S2', self, T0 + 11)
      recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 11, startedAt: T0 + 11, start: 'seen', sign: 'test' } as ForkLink)
    })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordbranch', 'toolu_c2'), 'S2', 'a1'))
    dispatch(w, 'subagent-stop', as(stopOf('lanewordbranch summary'), 'S2', 'a1'))
    await drainStaging(w)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ session_id: 'S2' }])
    const trail = w.store!.writerTrail('a1', 100).nodes
    expect(words(trail.map((n) => String(n.content)))).toEqual(['lanewordbefore', 'lanewordbranch'])
    expect(trail.map((n) => n.heldByBranch ?? null)).toEqual(trail.map(() => null))
    const filtered = await w.store!.query(WORDS, { topK: 50, metadataFilter: { _writer_agent_id: 'a1' } })
    expect(filtered.length).toBeGreaterThan(1)
    expect(filtered.map((h) => h.heldByBranch ?? null)).toEqual(filtered.map(() => null))
  }, 240_000)

  it('review BACK 3, a /clear on the branch\'s side before the take-back: S2 cleared to S3, where a1 writes and stops; the lane reads S1, S2 and S3, the rows of S2 and S3 marked as the branch\'s (its link at S2)', async () => {
    const w = await world()
    const { recordSessionProcess, recordClearLink } = await import('../src/session-ends.js')
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); registerSubagent(db as never, 'S1', 'a1', 'limited', self, T0 + 5) })
    dispatch(w, 'post-tool-use', as(callOf(9, 'lanewordbefore', 'toolu_k1'), 'S1', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => {
      end(db, 'S1', 'resume', T0 + 10)
      registerSelf(db as never, 'S2', self, T0 + 11)
      recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 11, startedAt: T0 + 11, start: 'seen', sign: 'test' } as ForkLink)
    })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordbranch', 'toolu_k2'), 'S2', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => { registerSelf(db as never, 'S3', self, T0 + 20); recordClearLink(db as never, 'S3', 'S2', { met: null }) })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordcleared', 'toolu_k3'), 'S3', 'a1'))
    dispatch(w, 'subagent-stop', as(stopOf('lanewordcleared summary'), 'S3', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => { recordSessionProcess(db as never, 'S1', 999_999_999, { at: T0 + 30, source: 'resume', recordable: () => false }) })
    dispatch(w, 'subagent-start', as(startAgain, 'S1', 'a1'))
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordafter', 'toolu_k4'), 'S1', 'a1'))
    await drainStaging(w)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ session_id: 'S1' }])
    const at = takenBackAt(w)
    const store = w.store!
    for (const lanes of [store.subagentLanes(), store.subagentLanes('S1')]) {
      const lane = lanes.find((l) => l.agent_id === 'a1')!
      expect([lane.session_id, [...lane.sessions].sort(), lane.before]).toEqual(['S1', ['S1', 'S2', 'S3'], { S2: at, S3: at }])
      expect(store.laneRowCounts([lane]).get(laneRowKey(lane))).toBe(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1'")[0]!.n)
    }
    const trail = store.writerTrail('a1', 100).nodes
    const marks = (k: string): unknown[] => trail.filter((n) => String(n.content).includes(k)).map((n) => n.heldByBranch ?? null)
    expect([marks('lanewordbefore'), marks('lanewordbranch'), marks('lanewordcleared'), marks('lanewordafter')]).toEqual([[null], [markOf('S2')], [markOf('S2'), markOf('S2')], [null]])
    // The newest summary is the one a1 wrote in S3.
    const cleared = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE session_key = 'S3' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!.node_id
    expect(store.legSummaryOf({ sessionId: 'S1', agentId: 'a1' } as never)).toBe(cleared)
  }, 240_000)

  it('review BACK 3, a /clear on the original\'s side after the take-back: S1 cleared to S4, where a1 writes; the lane read from S4 reads the branch\'s part, marked', async () => {
    const w = await taken()
    const { recordClearLink } = await import('../src/session-ends.js')
    onStore(w, (db) => { registerSelf(db as never, 'S4', self, T0 + 40); recordClearLink(db as never, 'S4', 'S1', { met: null }) })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordcleared', 'toolu_l5'), 'S4', 'a1'))
    await drainStaging(w)
    const at = takenBackAt(w)
    const store = w.store!
    // The registration stays the original's (a /clear carries a live
    // subagent's row by its carrier mark only, D966).
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ session_id: 'S1' }])
    for (const lanes of [store.subagentLanes(), store.subagentLanes('S4')]) {
      const lane = lanes.find((l) => l.agent_id === 'a1')!
      expect([lane.session_id, lane.sessions.includes('S2'), lane.before]).toEqual(['S1', true, { S2: at }])
    }
    const trail = store.writerTrail('a1', 100).nodes
    const marks = (k: string): unknown[] => trail.filter((n) => String(n.content).includes(k)).map((n) => n.heldByBranch ?? null)
    expect([marks('lanewordbranch'), marks('lanewordcleared')]).toEqual([[markOf('S2'), markOf('S2')], [null]])
    const branchSummary = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE session_key = 'S2' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!.node_id
    expect(store.legSummaryOf({ sessionId: 'S1', agentId: 'a1' } as never)).toBe(branchSummary)
  }, 240_000)

  it('review BACK 3, the take-back made by the original\'s /clear successor: S1 resumed, cleared to S4, and S4 starts a1 again; the lane, now S4\'s, reads the branch\'s part through the link of S1\'s line', async () => {
    const w = await world()
    const { recordSessionProcess, recordClearLink } = await import('../src/session-ends.js')
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); registerSubagent(db as never, 'S1', 'a1', 'limited', self, T0 + 5) })
    dispatch(w, 'post-tool-use', as(callOf(9, 'lanewordbefore', 'toolu_s1'), 'S1', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => {
      end(db, 'S1', 'resume', T0 + 10)
      registerSelf(db as never, 'S2', self, T0 + 11)
      recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 11, startedAt: T0 + 11, start: 'seen', sign: 'test' } as ForkLink)
    })
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordbranch', 'toolu_s2'), 'S2', 'a1'))
    dispatch(w, 'subagent-stop', as(stopOf('lanewordbranch summary'), 'S2', 'a1'))
    await drainStaging(w)
    onStore(w, (db) => {
      recordSessionProcess(db as never, 'S1', 999_999_999, { at: T0 + 30, source: 'resume', recordable: () => false })
      registerSelf(db as never, 'S4', self, T0 + 40)
      recordClearLink(db as never, 'S4', 'S1', { met: null })
    })
    dispatch(w, 'subagent-start', as(startAgain, 'S4', 'a1'))
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordafter', 'toolu_s3'), 'S4', 'a1'))
    await drainStaging(w)
    // A late call of a1 under S1, the session the lane was moved from,
    // landing after the take-back: S1 has no bound (D1141: a session a
    // link moved the lane from is the lane's whole).
    dispatch(w, 'post-tool-use', as(callOf(18, 'lanewordlate', 'toolu_s4'), 'S1', 'a1'))
    await drainStaging(w)
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = 'a1'")).toEqual([{ session_id: 'S4' }])
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2')?.moved?.lanes[0]?.returned?.to)).toBe('S4')
    const at = takenBackAt(w)
    const store = w.store!
    // Gate D-forks-1 (D1140, "beside what it wrote before the branch"):
    // the lane is the whole of a1's rows: S4's own, the branch's (bounded
    // by the take-back) and S1's of before the /branch, the session of the
    // original's line the lane was moved from (unbounded).
    expect(sql<{ s: string }>(w, "SELECT DISTINCT session_key AS s FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1' ORDER BY s").map((r) => r.s)).toEqual(['S1', 'S2', 'S4'])
    expect(sql<{ s: string; later: number }>(w, "SELECT session_key AS s, created_at >= ? AS later FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1' AND instr(CAST(content AS TEXT), 'lanewordlate') > 0", at)).toEqual([{ s: 'S1', later: 1 }])
    for (const lanes of [store.subagentLanes(), store.subagentLanes('S4')]) {
      const lane = lanes.find((l) => l.agent_id === 'a1')!
      expect([lane.session_id, [...lane.sessions].sort(), lane.before]).toEqual(['S4', ['S1', 'S2', 'S4'], { S2: at }])
      expect(store.laneRowCounts([lane]).get(laneRowKey(lane))).toBe(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'a1'")[0]!.n)
    }
    const branchSummary = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE session_key = 'S2' AND json_extract(metadata_json, '$.kind') = 'subagent-summary'")[0]!.node_id
    expect(store.legSummaryOf({ sessionId: 'S4', agentId: 'a1' } as never)).toBe(branchSummary)
    // The lane's ending reads the same span (subagent-endings.ts movedSessionsOf).
    const { endingOf } = await import('../src/subagent-endings.js')
    expect(onStore(w, (db) => endingOf(db as never, 'S4', 'a1'))?.evidence.summaryAt).toBe(sql<{ t: number }>(w, "SELECT created_at AS t FROM nodes WHERE node_id = ?", branchSummary)[0]!.t)
    const trail = store.writerTrail('a1', 100).nodes
    expect(trail.filter((n) => String(n.content).includes('lanewordbranch')).map((n) => n.heldByBranch ?? null)).toEqual([
      { branch: 'S2', takenBackAt: at, takenBackBy: 'S4' }, { branch: 'S2', takenBackAt: at, takenBackBy: 'S4' },
    ])
  }, 240_000)

  /** A note of a1 through the tools door (the store's insert, stamped as
   *  the door stamps a writer it could only guess among live subagents,
   *  `concurrent`) and its echo through the real PostToolUse hook (the
   *  recorded line 22 of 2.1.328 workflow-identical-notes, ids and the
   *  row's node id put in), healed at the drain (markLaneTwins). */
  const noteOf = async (w: CaptureWorld, session: string, text: string, id: string): Promise<string> => {
    const r = await w.store!.insert(text, { metadata: { _cc_session_id: session, _writer: 'main', _writer_src: 'concurrent' } })
    const echo = recorded('2.1.328', 'workflow-identical-notes.ndjson', 22)
    const reply = JSON.parse(((echo['tool_response'] as Array<{ text: string }>)[0]!).text) as Record<string, unknown>
    dispatch(w, 'post-tool-use', as({ ...echo, tool_input: { content: text }, tool_use_id: id, tool_response: [{ type: 'text', text: JSON.stringify({ ...reply, node_id: r.nodeId, path: [r.nodeId] }, null, 2) }] }, session, 'a1'))
    await drainStaging(w)
    return r.nodeId
  }
  const noteRows = (w: CaptureWorld, text: string): Array<{ node_id: string; s: string; cls: string; agent: string | null; twin: string | null }> =>
    sql(w, `SELECT node_id, session_key AS s, dedup_class AS cls, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._twin_of') AS twin
      FROM nodes WHERE CAST(content AS TEXT) = ? ORDER BY created_at, rowid`, text)

  it('review BACK 4 (D1141): a note a1 writes after the take-back, the same as one it wrote while the branch held the lane, is a twin of it: one lane (D609, D1065), through the tools door, the real hook and the drain', async () => {
    const TEXT = 'lanenote: the parser is done'
    let first = ''
    const w = await taken({ inBranch: async (x) => { first = await noteOf(x, 'S2', TEXT, 'toolu_n1') } })
    expect(noteRows(w, TEXT).map((r) => [r.s, r.cls, r.agent])).toEqual([['S2', 'curated_subagent', 'a1']])
    const again = await noteOf(w, 'S1', TEXT, 'toolu_n2')
    expect(noteRows(w, TEXT).map((r) => [r.node_id, r.s, r.cls, r.agent, r.twin])).toEqual([
      [first, 'S2', 'curated_subagent', 'a1', null], [again, 'S1', 'curated_dup', 'a1', first],
    ])
    // A later note of the lane with that text, its writer known, folds into the branch's (subagentHolder).
    const known = await w.store!.insert(TEXT, { metadata: { _cc_session_id: 'S1', _writer: 'limited@a1', _writer_src: 'echo', _writer_agent_id: 'a1' } })
    expect([known.deduplicated, known.nodeId]).toEqual([true, first])
  }, 240_000)

  it('D1141, the bound on twins: a note the branch\'s second life writes after the take-back is not the lane\'s, so the original\'s same note after it is the lane\'s first, not a twin', async () => {
    const TEXT = 'lanenote: the lexer is done'
    const w = await taken()
    dispatch(w, 'subagent-start', as(startAgain, 'S2', 'a1'))
    const branchLater = await noteOf(w, 'S2', TEXT, 'toolu_n3')
    const own = await noteOf(w, 'S1', TEXT, 'toolu_n4')
    expect(noteRows(w, TEXT).map((r) => [r.node_id, r.s, r.cls, r.twin])).toEqual([
      [branchLater, 'S2', 'curated_subagent', null], [own, 'S1', 'curated_subagent', null],
    ])
  }, 240_000)
})
