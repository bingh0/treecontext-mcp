/**
 * The fork unit's follow-ups (item 3 of the beta.5 builder brief of
 * 2026-11-22, and Neon's reading of the merged code) through the REAL entry
 * paths: the hook dispatcher as install runs it (`treecontext hook
 * <event>`, a child process under a sandboxed home), the held replay
 * (DoorReplayer) and the drain (IngestionLoop). The events are test-made
 * payloads in the client's shape; the store's rows are set up by the
 * product's own registry functions. Each row has a control with no fork.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { nodeTsArgs, CLI_TS, sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { registerSelf, registerSubagent } from '../src/persistence/session-registry.js'
import { recordForkLink, forkLinkOf, type ForkLink } from '../src/persistence/fork-links.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { ownerOf } from '../src/fork-owner.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { awaitsPromptPath, markAwaitsPrompt, takeForkTell } from '../src/hooks/fork-event.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND, SESSION_END_KIND, pendHeldEvent, newHeldLedgerId, markSessionWaiting, readPendingLines } from '../src/persistence/held-events.js'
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
const end = (db: DatabaseSync, session: string, reason: string, at: number): void =>
  actOnSessionEnd(db as never, { sessionId: session, payload: JSON.stringify({ session_id: session, reason, hook_event_name: 'SessionEnd' }), receivedAt: at })
const note = (task: string): string => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<status>completed</status>\n<summary>Workflow done</summary>\n</task-notification>`

/** S1 launched t1 (lane a2 live), ended at a /branch into S2 (the move). */
function branched(w: CaptureWorld): ForkLink {
  return onStore(w, (db) => {
    registerSelf(db as never, 'S1', self, T0)
    launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
    end(db, 'S1', 'resume', T0 + 20)
    registerSelf(db as never, 'S2', self, T0 + 21)
    return recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'test' })
  })
}

/** A held event replayed by the server's replayer, at its recorded moment;
 *  `outage` when it waited out a store that could not be written. */
async function replay(w: CaptureWorld, hook: string, payload: Record<string, unknown>, at: number, id: string, outage?: string): Promise<void> {
  const raw = new DatabaseSync(w.dbPath!)
  const r = new DoorReplayer(raw, w.dbPath!)
  try {
    expect(await r.replay({
      kind: DOOR_EVENT_KIND, sessionId: String(payload['session_id']), payload: JSON.stringify({ cwd: w.proj, ...payload }),
      receivedAt: at, ledgerId: id, door: { hook, shape: 'whole', namespace: null, client: 'claude', schema: maxSupportedVersion, ...(outage ? { outage } : {}) } as never,
    })).toBe(true)
  } finally { await r.close(); raw.close() }
}
const contextOf = (out: { stdout: string }): string => {
  const j = JSON.parse(out.stdout) as { hookSpecificOutput?: { additionalContext?: string } }
  return j.hookSpecificOutput?.additionalContext ?? ''
}

/** The dispatcher as install runs it, one event, the client's payload. */
function dispatch(w: CaptureWorld, event: string, payload: Record<string, unknown>): { stdout: string } {
  const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', event]), {
    input: JSON.stringify({ cwd: w.proj, ...payload }),
    env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
    cwd: w.proj, encoding: 'utf8', timeout: 60_000,
  })
  expect(r.status, `hook ${event}: ${r.stderr}`).toBe(0)
  return { stdout: r.stdout ?? '' }
}

describe('3(c): a fork\'s prompt-id marker goes at the fork\'s own end', () => {
  /** S2's start carried the prompt id P7 that no end has matched: the
   *  start's link and its marker, as the start hook writes them. S1 had
   *  t1 and a2 open. */
  const waiting = (w: CaptureWorld): void => {
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 5); lane(db, 'S1', 'a2', 'r1', T0 + 6)
      // Started just now: the original's end, landing next, is within the
      // window of its /branch (forks.ts FORK_PROMPT_WINDOW_S).
      const now = Date.now() / 1000 - 2
      registerSelf(db as never, 'S2', self, now)
      registerSelf(db as never, 'S9', self, now)
      const link: ForkLink = { origin: null, kind: 'unknown', at: now, startedAt: now, start: 'seen', sign: 'none', promptId: 'P7', awaitsPrompt: true }
      recordForkLink(db as never, 'S2', link)
      markAwaitsPrompt(w.dbPath!, 'S2', link)
    })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
  }
  it('the fork\'s SessionEnd removes it', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
  }, 120_000)
  it('a /clear of the fork removes it too: its end dropped the fork\'s prompt row, which no later end may claim (N-C)', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'clear' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
    expect(onStore(w, (db) => db.prepare("SELECT key FROM store_config WHERE key LIKE 'fork\\_prompt:%' ESCAPE '\\'").all())).toEqual([])
  }, 120_000)
  it('probe of the review\'s race: the fork ending before its original\'s "resume" end leaves nothing that end could still do, the marker kept or not', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    // Put the marker back, as a build that kept it would have.
    onStore(w, (db) => markAwaitsPrompt(w.dbPath!, 'S2', forkLinkOf(db as never, 'S2')))
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
    dispatch(w, 'session-end', { session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'P7' })
    // The fork's end dropped its prompt row: no upgrade, no work moved, so
    // no owner but the original's or tell was owed.
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ origin: null, kind: 'unknown' })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S1' }])
    expect(onStore(w, (db) => ownerOf(db as never, { sessionId: 'S1', taskId: 't1' }))).toBe('S1')
  }, 120_000)
  it('control: another session\'s end leaves it', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S9', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
  }, 120_000)
})

describe('the review\'s held-end gap: a fork\'s prompt-id marker stays while its own end waits beside the store', () => {
  /** S1 had t1 and a2 open; S2's start (live) carried P7, its link waiting. */
  const waiting = (w: CaptureWorld, withFork = true): void => {
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 5); lane(db, 'S1', 'a2', 'r1', T0 + 6)
      const now = Date.now() / 1000 - 2
      registerSelf(db as never, 'S2', self, now)
      if (withFork) {
        const link: ForkLink = { origin: null, kind: 'unknown', at: now, startedAt: now, start: 'seen', sign: 'none', promptId: 'P7', awaitsPrompt: true }
        recordForkLink(db as never, 'S2', link)
        markAwaitsPrompt(w.dbPath!, 'S2', link)
      }
    })
  }
  it('the original\'s "resume" end and then the fork\'s exit, both held, landed by the drain in that order: the fork is a branch, the work read there, and the fork\'s markers gone with its end as live', async () => {
    const w = await world()
    waiting(w)
    // The door is closed for both sessions (an outage, an upgrade window):
    // each end waits beside the store, in the order it came.
    markSessionWaiting(w.dbPath!, 'S1'); markSessionWaiting(w.dbPath!, 'S2')
    dispatch(w, 'session-end', { session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'P7' })
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(readPendingLines(w.dbPath!).length).toBeGreaterThanOrEqual(2)
    // The fork's end has not acted: its marker stays.
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
    await drainStaging(w)
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2' }])
    expect(onStore(w, (db) => ownerOf(db as never, { sessionId: 'S1', taskId: 't1' }))).toBe('S2')
    // Its own end landed after: its markers went then, the prompt id's and
    // the line its original's end left to tell it, as its live end lets them
    // go (F9's caveat; R-4: the drain forgets them for each end it lands).
    expect(takeForkTell(w.dbPath!, 'S2')).toBe(false)
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
  }, 120_000)
  it('the same two ends live, in that order: the work moved at the original\'s end, the prompt-id marker gone at the fork\'s', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'P7' })
    expect(onStore(w, (db) => ownerOf(db as never, { sessionId: 'S1', taskId: 't1' }))).toBe('S2')
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
    // The fork's own end lets its markers go (F9's caveat), the line its
    // original's end left to tell it among them: the held twin above agrees.
    expect(takeForkTell(w.dbPath!, 'S2')).toBe(false)
  }, 120_000)
  it('control, no fork: two held ends landed by the drain write no fork marker and move nothing', async () => {
    const w = await world()
    waiting(w, false)
    markSessionWaiting(w.dbPath!, 'S1'); markSessionWaiting(w.dbPath!, 'S2')
    dispatch(w, 'session-end', { session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'P7' })
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    await drainStaging(w)
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toBeNull()
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S1' }])
    expect(onStore(w, (db) => ownerOf(db as never, { sessionId: 'S1', taskId: 't1' }))).toBe('S1')
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
  }, 120_000)
})

describe('3(b): a run whose result waited out an outage under the original, moved to a branch, is told to the branch', () => {
  const LATE = 'The record of workflow run "r1" was completed late'
  it('the late run is the branch\'s: the resumed original\'s start is not told it, the branch\'s next start is', async () => {
    const w = await world()
    branched(w)
    onStore(w, (db) => { db.prepare("UPDATE session_registry SET resumed_at = ?, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run(T0 + 25) })
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') }, T0 + 30, 'late-1', 'locked')
    expect(sql(w, "SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2', ended: 1 }])
    const late = sql<{ value: string }>(w, "SELECT value FROM store_config WHERE key = 'late_run:r1'").map((r) => JSON.parse(r.value) as { session: string })
    expect(late.map((r) => r.session)).toEqual(['S2'])
    expect(contextOf(dispatch(w, 'session-start', { session_id: 'S1', hook_event_name: 'SessionStart', source: 'resume' }))).not.toContain(LATE)
    expect(contextOf(dispatch(w, 'session-start', { session_id: 'S2', hook_event_name: 'SessionStart', source: 'resume' }))).toContain(LATE)
  }, 120_000)
  it('control, no fork: the session the result arrived in is told at its next start', async () => {
    const w = await world()
    onStore(w, (db) => { registerSelf(db as never, 'S1', self, T0); launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11) })
    await replay(w, 'user-prompt-submit', { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: note('t1') }, T0 + 30, 'late-0', 'locked')
    const late = sql<{ value: string }>(w, "SELECT value FROM store_config WHERE key = 'late_run:r1'").map((r) => JSON.parse(r.value) as { session: string })
    expect(late.map((r) => r.session)).toEqual(['S1'])
    expect(contextOf(dispatch(w, 'session-start', { session_id: 'S1', hook_event_name: 'SessionStart', source: 'resume' }))).toContain(LATE)
  }, 120_000)
})

describe('Neon 4 (second reading): a held "resume" end that upgrades a fork when the drain lands it moves the work to it', () => {
  it('the drain lands the original\'s end: the fork is a branch with the work, an event under the original reads it there, the fork is to be told, the prompt id no longer waits', async () => {
    const w = await world()
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      launch(db, 't1', 'r1', 'S1', T0 + 10); lane(db, 'S1', 'a2', 'r1', T0 + 11)
      registerSelf(db as never, 'S2', self, T0 + 21)
      const link: ForkLink = { origin: null, kind: 'unknown', at: T0 + 21, startedAt: T0 + 21, start: 'seen', sign: 'none', promptId: 'p1', awaitsPrompt: true }
      recordForkLink(db as never, 'S2', link)
      markAwaitsPrompt(w.dbPath!, 'S2', link)
    })
    // The end waited beside the store (an outage at the /branch).
    const at = T0 + 20
    expect(pendHeldEvent(w.dbPath!, { kind: SESSION_END_KIND, sessionId: 'S1', payload: JSON.stringify({ session_id: 'S1', hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'p1' }), receivedAt: at, ledgerId: newHeldLedgerId(at) })).toBe('whole')
    await drainStaging(w)
    expect(onStore(w, (db) => forkLinkOf(db as never, 'S2'))).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(sql(w, "SELECT session_id FROM workflow_launches WHERE task_id = 't1'")).toEqual([{ session_id: 'S2' }])
    expect(onStore(w, (db) => ownerOf(db as never, { sessionId: 'S1', taskId: 't1' }))).toBe('S2')
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'p1'))).toBe(false)
    expect(takeForkTell(w.dbPath!, 'S2')).toBe(true)
  }, 120_000)
})
