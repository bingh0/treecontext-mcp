/**
 * The fork unit's guards (round three: the review's findings F1 to F10;
 * round four: N-A to N-E; round six: the re-key at the link, D904, and
 * Argon's findings), each on a migrated store, the product's functions
 * called directly: every row here is one a build without the guard fails
 * (the review's probes, kept as tests). Since the re-key a branch's link
 * MOVES the original's open work (src/fork-move.ts), and every action reads
 * the row: rows that were about a computed scope now hold by construction,
 * and stay as regression rows.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent } from '../src/persistence/session-registry.js'
import { recordForkLink, forkLinkOf, walkedForksOf, type ForkLink } from '../src/persistence/fork-links.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { conversationContinuing } from '../src/fork-history-read.js'
import { actOnSessionEnd, noticeGoneSessions, recordClearLink, settleGoneSession, markStartedAgain } from '../src/session-ends.js'
import { noteListedTasks, joinableWorkflowRunsOf } from '../src/workflow-runs.js'
import { unlistedByOfSessionStop } from '../src/subagent-endings.js'
import { sessionsContinuing } from '../src/subagent-endings.js'
import { linkForkAtStart } from '../src/forks.js'
import { readRunCensus } from '../src/workflow-run-census.js'
import { keptClientWordsOfStopped } from '../src/hooks/user-prompt-door.js'
import { doorWaitOf } from '../src/hooks/door-wait.js'
import { markSessionWaiting } from '../src/persistence/held-events.js'
import { retireLeftLive } from '../src/hooks/session-start.js'
import { redirectHome } from './helpers/home.js'

const self = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }

/** The home redirected (tests/helpers/home.ts), the bindings file in it and
 *  any further variables set; the returned call puts everything back. */
function inHome(home: string, more: Record<string, string> = {}): () => void {
  const undoHome = redirectHome(home)
  const vars: Record<string, string> = { TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json'), ...more }
  const prev = new Map(Object.keys(vars).map((k) => [k, process.env[k]] as const))
  Object.assign(process.env, vars)
  return () => {
    for (const [k, v] of prev) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    undoHome()
  }
}
const dirs: string[] = []
/** The raw handles fresh() hands out, closed before the folders go: Windows
 *  will not remove a database file a handle still holds open. */
const handles: DatabaseSync[] = []
afterEach(() => {
  for (const h of handles.splice(0)) if (h.isOpen) h.close()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
async function fresh(): Promise<{ db: DatabaseSync; path: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-fguard-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  await s.close()
  const db = new DatabaseSync(path)
  handles.push(db)
  return { db, path }
}
const launch = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
  db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
}
const lane = (db: DatabaseSync, session: string, agent: string, run: string, at: number): void => {
  registerSubagent(db as never, session, agent, 'workflow-subagent', self, at)
  db.prepare('UPDATE session_registry SET workflow_run = ? WHERE session_id = ? AND agent_id = ?').run(run, session, agent)
}
const end = (db: DatabaseSync, session: string, reason: string, at: number, promptId?: string): void =>
  actOnSessionEnd(db as never, { sessionId: session, payload: JSON.stringify({ session_id: session, reason, hook_event_name: 'SessionEnd', ...(promptId ? { prompt_id: promptId } : {}) }), receivedAt: at })
/** A branch linked as the session-start hook links one: what is open then moved (D904). */
const branch = (db: DatabaseSync, fork: string, origin: string, at: number): ForkLink =>
  recordForkLinkMoving(db as never, fork, { origin, kind: 'branch', at, start: 'seen', startedAt: at, sign: 'test' } as ForkLink)
const ownerOfTask = (db: DatabaseSync, task: string): string => (db.prepare('SELECT session_id FROM workflow_launches WHERE task_id = ?').get(task) as { session_id: string }).session_id
const ownerOfLane = (db: DatabaseSync, agent: string): string[] => (db.prepare("SELECT session_id FROM session_registry WHERE agent_id = ? ORDER BY session_id").all(agent) as Array<{ session_id: string }>).map((r) => r.session_id)
const movedTasks = (l: ForkLink | null): string[] => (l?.moved?.tasks ?? []).map((x) => x.task)
const launches = (db: DatabaseSync): Record<string, { unlisted_at: number | null; ended_at: number | null }> =>
  Object.fromEntries((db.prepare('SELECT task_id, unlisted_at, ended_at FROM workflow_launches').all() as Array<{ task_id: string; unlisted_at: number | null; ended_at: number | null }>).map((r) => [r.task_id, { unlisted_at: r.unlisted_at, ended_at: r.ended_at }]))
const laneEnded = (db: DatabaseSync, agent: string): string | null => (db.prepare('SELECT ended FROM session_registry WHERE agent_id = ?').get(agent) as { ended: string | null }).ended
const pid = (db: DatabaseSync, session: string, p: number): void => { db.prepare("UPDATE session_registry SET pid = ?, host = ? WHERE session_id = ? AND agent_id = ''").run(p, hostname(), session) }
const goneProbe = { host: () => hostname(), exists: () => false, startMoment: () => null, startToken: () => null, pidNamespace: () => null } as never

/** S1 launches r1 (lanes a2, a3), ends at a /branch into S2, and is resumed
 *  elsewhere at 150, launching w2 (lane b1). */
async function branchedThenResumed(): Promise<DatabaseSync> {
  const { db } = await fresh()
  registerSelf(db as never, 'S1', self, 100)
  launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111); lane(db, 'S1', 'a3', 'r1', 112)
  end(db, 'S1', 'resume', 120)
  registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
  db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id='S1' AND agent_id=''").run()
  launch(db, 't2', 'w2', 'S1', 160); lane(db, 'S1', 'b1', 'w2', 161)
  return db
}

describe('F1: a branch and its resumed original never stop, settle or unlist each other\'s work', () => {
  it('(a) the resumed original\'s exit leaves the run its branch carried', async () => {
    const db = await branchedThenResumed()
    end(db, 'S1', 'prompt_input_exit', 300)
    expect(launches(db)['t1']!.unlisted_at).toBeNull()
    expect(launches(db)['t2']!.unlisted_at).toBe(300)
    expect([laneEnded(db, 'a2'), laneEnded(db, 'a3')]).toEqual([null, null])
    expect(laneEnded(db, 'b1')).toBe('no-stop')
  })
  it('(b) the branch\'s exit stops what it carried and nothing the original started after', async () => {
    const db = await branchedThenResumed()
    end(db, 'S2', 'prompt_input_exit', 300)
    expect(launches(db)['t1']!.unlisted_at).toBe(300)
    expect(launches(db)['t2']!.unlisted_at).toBeNull()
    expect(laneEnded(db, 'b1')).toBeNull()
    expect(laneEnded(db, 'a2')).toBe('no-stop')
  })
  it('(c) the branch\'s list judges what it carried, never the original\'s new task, whose subagents still have a run to join', async () => {
    const db = await branchedThenResumed()
    noteListedTasks(db as never, 'S2', ['t1'], 200, 'Stop of S2 at 200')
    expect(launches(db)['t2']!.unlisted_at).toBeNull()
    expect(joinableWorkflowRunsOf(db as never, 'S1')).toEqual(['w2'])
    expect(joinableWorkflowRunsOf(db as never, 'S2')).toEqual(['r1'])
    noteListedTasks(db as never, 'S2', [], 210, 'Stop of S2 at 210')
    expect(launches(db)['t1']!.unlisted_at).toBe(210)
    expect(launches(db)['t2']!.unlisted_at).toBeNull()
  })
  it('(d) the resumed original is judged gone by its own process, its notice reaching only its own work', async () => {
    const db = await branchedThenResumed()
    pid(db, 'S1', 999_991)
    registerSelf(db as never, 'S9', self, 400)
    const pass = noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneProbe })
    expect(pass.gone).toContain('S1')
    expect(launches(db)['t2']!.unlisted_at).toBe(400)
    expect(launches(db)['t1']!.unlisted_at).toBeNull()
  })
  it('a start of the resumed original retires its own lanes and leaves the branch\'s', async () => {
    const db = await branchedThenResumed()
    retireLeftLive(db as never, 'S1', null, 'resume', 500)
    expect(laneEnded(db, 'b1')).toBe('no-stop')
    expect([laneEnded(db, 'a2'), laneEnded(db, 'a3')]).toEqual([null, null])
  })
})

describe('F2: work a fork carried is judged with the fork, even when the fork ended by its client\'s word', () => {
  const setup = async (linked: boolean): Promise<DatabaseSync> => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); pid(db, 'S1', 999_992)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    end(db, 'S1', 'resume', 120)
    if (linked) {
      registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121); pid(db, 'S2', 999_993)
      end(db, 'S2', 'other', 200)
    }
    registerSelf(db as never, 'S9', self, 400)
    return db
  }
  it('a branch ended by `claude stop` whose process is gone: the carried run stops, once, with the branch', async () => {
    const db = await setup(true)
    const pass = noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneProbe })
    expect(pass.gone).toContain('S2')
    expect(launches(db)['t1']!.unlisted_at).toBe(400)
    expect(laneEnded(db, 'a2')).toBe('no-stop')
    // once: a later start finds nothing left
    registerSelf(db as never, 'S10', self, 500)
    expect(noticeGoneSessions(db as never, { session: 'S10', at: 500, probe: goneProbe }).gone).toEqual([])
    expect(launches(db)['t1']!.unlisted_at).toBe(400)
    // the branch's own registration keeps its client's word
    expect((db.prepare("SELECT ended FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").get() as { ended: string }).ended).toBe('session-end')
  })
  it('the control, no fork: the original is judged as before', async () => {
    const db = await setup(false)
    const pass = noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneProbe })
    expect(pass.gone).toEqual(['S1'])
  })
})

describe('F3: a session of a /clear line found gone stops its own work only, as before forks', () => {
  it('S0 -/clear-> S1, S0 resumed running w2; S1 found gone leaves w2', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S0', self, 100)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
    registerSelf(db as never, 'S1', self, 120); pid(db, 'S1', 999_994)
    launch(db, 't2', 'w2', 'S0', 160); lane(db, 'S0', 'b1', 'w2', 161)
    settleGoneSession(db as never, { session: 'S1', host: hostname(), pid: 999_994, start: null, token: null, ns: null, life: 120 }, { noticingSession: 'S9', at: 300 })
    expect(launches(db)['t2']!.unlisted_at).toBeNull()
    expect(laneEnded(db, 'b1')).toBeNull()
  })
})

describe('F4: one successor rule', () => {
  it('two branches of one original: every reader sees both, in the order they were linked; the run read names the fork that carried it', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    branch(db, 'zz-S2', 'S1', 121)
    db.prepare("UPDATE workflow_launches SET ended_at = 130 WHERE task_id = 't1'").run()
    launch(db, 't3', 'r3', 'S1', 140)
    branch(db, 'aa-S4', 'S1', 200)
    expect(conversationContinuing(db as never, 'S1')).toEqual(['S1', 'zz-S2', 'aa-S4'])
    // The /clear-only read every action keeps is unchanged by forks.
    expect(sessionsContinuing(db as never, 'S1')).toEqual(['S1'])
    expect(walkedForksOf(db as never, 'S1')).toEqual(['zz-S2', 'aa-S4'])
    expect(readRunCensus(db as never, 'r1', { treeId: null }).carriedInto?.session).toBe('zz-S2')
    expect(readRunCensus(db as never, 'r3', { treeId: null }).carriedInto?.session).toBe('aa-S4')
  })
  it('an original resumed and then cleared: the /clear successor and the branch both continue it, and the census keeps the branch', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110)
    branch(db, 'S2', 'S1', 121)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S1'))
    expect(conversationContinuing(db as never, 'S1')).toEqual(['S1', 'S3', 'S2'])
    expect(readRunCensus(db as never, 'r1', { treeId: null }).carriedInto?.session).toBe('S2')
  })
})

describe('F6: the client\'s words are kept only for a failed notification in a fork of the stopped run\'s session', () => {
  const stopped = async (): Promise<{ db: DatabaseSync; path: string }> => {
    const f = await fresh()
    registerSelf(f.db as never, 'S1', self, 100)
    launch(f.db, 't1', 'r1', 'S1', 110)
    end(f.db, 'S1', 'prompt_input_exit', 120)
    return f
  }
  const words = (db: DatabaseSync): unknown => db.prepare("SELECT value FROM store_config WHERE key = 'workflow_client_words:t1'").get()
  it('a "failed" notification in a copy of it keeps the words and closes nothing', async () => {
    const { db, path } = await stopped()
    registerSelf(db as never, 'S2', self, 130)
    recordForkLink(db as never, 'S2', { origin: 'S1', kind: 'copy', at: 130, start: 'seen', sign: 'test' })
    expect(await keptClientWordsOfStopped(db as never, path, 'S2', { taskId: 't1', toolUseId: null, status: 'failed' }, '<summary>could not be resumed</summary>', 140)).toBe(true)
    expect(words(db)).toBeDefined()
  })
  it('a "completed" result after the exit goes on as before (it closes the run late)', async () => {
    const { db, path } = await stopped()
    expect(await keptClientWordsOfStopped(db as never, path, 'S1', { taskId: 't1', toolUseId: null, status: 'completed' }, '', 140)).toBe(false)
    registerSelf(db as never, 'S2', self, 130)
    recordForkLink(db as never, 'S2', { origin: 'S1', kind: 'copy', at: 130, start: 'seen', sign: 'test' })
    expect(await keptClientWordsOfStopped(db as never, path, 'S2', { taskId: 't1', toolUseId: null, status: 'completed' }, '', 140)).toBe(false)
    expect(words(db)).toBeUndefined()
  })
  it('a "failed" one in an unrelated session changes nothing', async () => {
    const { db, path } = await stopped()
    registerSelf(db as never, 'S7', self, 130)
    expect(await keptClientWordsOfStopped(db as never, path, 'S7', { taskId: 't1', toolUseId: null, status: 'failed' }, '', 140)).toBe(false)
    expect(words(db)).toBeUndefined()
  })
})

describe('F7: a /branch whose two hooks race', () => {
  const heldEnd = (db: DatabaseSync, session: string, promptId: string, at: number): void => {
    db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', ?, ?, ?)").run(session, JSON.stringify({ session_id: session, reason: 'resume', prompt_id: promptId, hook_event_name: 'SessionEnd' }), at)
    end(db, session, 'resume', at, promptId)
  }
  const setup = async (): Promise<DatabaseSync> => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    return db
  }
  it('the end first: the start links a branch by the shared prompt id, carrying the open run', async () => {
    const db = await setup()
    heldEnd(db, 'S1', 'p-1', 120)
    const link = linkForkAtStart(db as never, { session_id: 'S2', prompt_id: 'p-1' }, { at: 121, clientPid: -1, recordable: false })
    expect(link).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(movedTasks(link)).toEqual(['t1'])
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['S2', 'S2'])
  })
  it('the start first: an origin not known, upgraded to a branch when the end with the same prompt id lands, carrying what is open then', async () => {
    const db = await setup()
    const first = linkForkAtStart(db as never, { session_id: 'S2', prompt_id: 'p-2' }, { at: 119, clientPid: -1, recordable: false })
    expect(first.kind).toBe('unknown')
    expect(ownerOfTask(db, 't1')).toBe('S1')
    heldEnd(db, 'S1', 'p-2', 120)
    const link = forkLinkOf(db as never, 'S2')!
    expect(link).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(link.upgraded).toMatch(/from origin not known/)
    // Until the upgrade the fork owned nothing; the upgrade moved what was open then.
    expect(movedTasks(link)).toEqual(['t1'])
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['S2', 'S2'])
  })
  it('the provenance row saying via "branch" makes a branch by itself, the late end corroborating it', async () => {
    const db = await setup()
    const dir = mkdtempSync(join(tmpdir(), 'tc-fguard-t-')); dirs.push(dir)
    const t = join(dir, 'S2.jsonl')
    writeFileSync(t, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: 'S2', sessions: [{ type: 'claude_code_session', id: 'S1', via: 'branch' }] })}\n`)
    const link = linkForkAtStart(db as never, { session_id: 'S2', prompt_id: 'p-3', transcript_path: t }, { at: 119, clientPid: -1, recordable: false })
    expect(link).toMatchObject({ kind: 'branch', origin: 'S1', via: 'branch' })
    heldEnd(db, 'S1', 'p-3', 120)
    expect(forkLinkOf(db as never, 'S2')!.sign).toMatch(/corroborated by the prompt id p-3/)
  })
})

describe('F8: a branch\'s event waits behind its original\'s waiting events', () => {
  it('the wait check reads the conversation, the fork edge included', async () => {
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    branch(db, 'S2', 'S1', 121)
    db.close()
    expect(doorWaitOf(path, 'S2')).toBeNull()
    markSessionWaiting(path, 'S1')
    expect(doorWaitOf(path, 'S2')).not.toBeNull()
  })
})

describe('F10: a fork start held through an outage and replayed with its origin not known looks again', () => {
  it('its replay writes the marker its later events read', async () => {
    const { sessionStartWhole } = await import('../src/hooks/session-start.js')
    const { forkPendingPath } = await import('../src/hooks/fork-event.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const home = mkdtempSync(join(tmpdir(), 'tc-fguard-home-')); dirs.push(home)
    const proj = mkdtempSync(join(tmpdir(), 'tc-fguard-proj-')); dirs.push(proj)
    const undo = inHome(home)
    try {
      const dbPath = resolveDbPath(proj)
      const { mkdirSync } = await import('node:fs')
      const { dirname } = await import('node:path')
      mkdirSync(dirname(dbPath), { recursive: true })
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 }); await s.close()
      sessionStartWhole({ session_id: 'F10', cwd: proj, source: 'fork', hook_event_name: 'SessionStart' }, { source: 'fork', self }, 100)
      const db = new DatabaseSync(dbPath)
      try { expect(forkLinkOf(db as never, 'F10')?.kind).toBe('unknown') } finally { db.close() }
      const { existsSync } = await import('node:fs')
      expect(existsSync(forkPendingPath(dbPath, 'F10'))).toBe(true)
    } finally {
      undo()
    }
  })
})

describe('F5: a late link and its registration land together or not at all', () => {
  it('a registration that fails leaves no link, and the next event links and registers', async () => {
    const { linkForkAtEvent } = await import('../src/hooks/fork-event.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { mkdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const home = mkdtempSync(join(tmpdir(), 'tc-fguard-home-')); dirs.push(home)
    const proj = mkdtempSync(join(tmpdir(), 'tc-fguard-proj-')); dirs.push(proj)
    const undo = inHome(home)
    try {
      const dbPath = resolveDbPath(proj)
      mkdirSync(dirname(dbPath), { recursive: true })
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 }); await s.close()
      const db = new DatabaseSync(dbPath)
      registerSelf(db as never, 'S1', self, 100)
      launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
      db.exec("CREATE TRIGGER no_s2 BEFORE INSERT ON session_registry WHEN NEW.session_id = 'S2' AND NEW.agent_id = '' BEGIN SELECT RAISE(ABORT, 'refused'); END")
      const event = { session_id: 'S2', cwd: proj, hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'a2', agent_type: 'workflow-subagent' }
      linkForkAtEvent(event)
      expect(forkLinkOf(db as never, 'S2')).toBeNull()
      db.exec('DROP TRIGGER no_s2')
      linkForkAtEvent(event)
      expect(forkLinkOf(db as never, 'S2')).toMatchObject({ kind: 'event', origin: 'S1', followed: true, start: 'not seen' })
      expect(db.prepare("SELECT 1 AS one FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").all()).toEqual([{ one: 1 }])
      db.close()
    } finally {
      undo()
    }
  })
})

// ── round four ─────────────────────────────────────────────────────────

describe('N-A: a launch a stale list dropped at the /branch is carried, and the branch\'s list names it again', () => {
  it('the branch\'s Stop relists it and the branch\'s exit stops it', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    db.prepare("UPDATE workflow_launches SET unlisted_at = 115, unlisted_by = 'SubagentStop at 115' WHERE task_id = 't1'").run()
    end(db, 'S1', 'resume', 120)
    registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
    expect(movedTasks(forkLinkOf(db as never, 'S2'))).toEqual(['t1'])
    noteListedTasks(db as never, 'S2', ['t1'], 200, 'Stop of S2 at 200')
    expect(launches(db)['t1']!.unlisted_at).toBeNull()
    end(db, 'S2', 'prompt_input_exit', 300)
    expect(launches(db)['t1']!.unlisted_at).toBe(300)
  })
})

describe('N-B: the provenance row is found in the transcript\'s tail as well as its head', () => {
  const pad = 'x'.repeat(900)
  const carried = (fork: string, origin: string, n: number): string[] => Array.from({ length: n }, (_, i) => JSON.stringify({ type: 'user', sessionId: fork, session_id: origin, timestamp: new Date(1e12 + i * 1000).toISOString(), pad }))
  const df = (fork: string, id: string, via: string): string => JSON.stringify({ type: 'derived-from', v: 1, sessionId: fork, sessions: [{ type: 'claude_code_session', id, via }] })
  const write = (lines: string[]): string => { const d = mkdtempSync(join(tmpdir(), 'tc-fguard-nb-')); dirs.push(d); const p = join(d, 'f.jsonl'); writeFileSync(p, lines.join('\n') + '\n'); return p }
  it('a long branch\'s own row past the head is read', async () => {
    const { originFromTranscript: read } = await import('../src/forks.js')
    expect(read(write([...carried('B', 'S1', 5000), df('B', 'S1', 'branch')]), 'B')).toMatchObject({ origin: 'S1', by: 'derived-from', via: 'branch' })
  })
  it('a long copy of a branch is read by its own row (the newest), never by the branch\'s inherited one', async () => {
    const { originFromTranscript: read } = await import('../src/forks.js')
    expect(read(write([...carried('C', 'S1', 100), df('C', 'S1', 'branch'), ...carried('C', 'S2', 5000), df('C', 'S2', 'fork')]), 'C')).toMatchObject({ origin: 'S2', via: 'fork' })
  })
  it('a branch made from the provenance row alone reads as not yet corroborated until the prompt id is matched', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    const t = write([df('S2', 'S1', 'branch')])
    const link = linkForkAtStart(db as never, { session_id: 'S2', prompt_id: 'p-nb', transcript_path: t }, { at: 119, clientPid: -1, recordable: false })
    expect(link).toMatchObject({ kind: 'branch', awaitsPrompt: true })
    registerSelf(db as never, 'S2', self, 119)
    const { sessionReadOf } = await import('../src/session-ends.js')
    expect((sessionReadOf(db as never, 'S2', { clientWordsMark: 'm' })!['forked_from'] as Record<string, unknown>)['corroborated']).toMatch(/^not yet/)
    db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 120)").run(JSON.stringify({ session_id: 'S1', reason: 'resume', prompt_id: 'p-nb' }))
    end(db, 'S1', 'resume', 120, 'p-nb')
    expect((sessionReadOf(db as never, 'S2', { clientWordsMark: 'm' })!['forked_from'] as Record<string, unknown>)['corroborated']).toBeUndefined()
  })
})

describe('N-C: the upgrade by prompt id is bounded in time, never collides, and leaves no row behind', () => {
  const promptRows = (db: DatabaseSync): string[] => (db.prepare("SELECT key FROM store_config WHERE key LIKE 'fork_prompt:%' ORDER BY key").all() as Array<{ key: string }>).map((r) => r.key)
  it('an end with the same prompt id later than the window upgrades nothing, and its row goes', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); registerSelf(db as never, 'X', self, 100)
    linkForkAtStart(db as never, { session_id: 'C2', prompt_id: 'P1' }, { at: 121, clientPid: -1, recordable: false })
    expect(promptRows(db)).toEqual(['fork_prompt:P1:C2'])
    end(db, 'X', 'resume', 500, 'P1')
    expect(forkLinkOf(db as never, 'C2')).toMatchObject({ kind: 'unknown', origin: null })
    expect(promptRows(db)).toEqual([])
  })
  it('two forks sharing a prompt id each keep their row; the upgrade drops the one it used', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    linkForkAtStart(db as never, { session_id: 'A', prompt_id: 'P2' }, { at: 121, clientPid: -1, recordable: false })
    linkForkAtStart(db as never, { session_id: 'B', prompt_id: 'P2' }, { at: 200, clientPid: -1, recordable: false })
    expect(promptRows(db)).toEqual(['fork_prompt:P2:A', 'fork_prompt:P2:B'])
    end(db, 'S1', 'resume', 122, 'P2')
    expect(forkLinkOf(db as never, 'A')!.kind).toBe('branch')
    expect(forkLinkOf(db as never, 'B')!.kind).toBe('unknown')
    expect(promptRows(db)).toEqual([])
  })
  it('a fork\'s own end drops its row', async () => {
    const { db } = await fresh()
    linkForkAtStart(db as never, { session_id: 'C3', prompt_id: 'P3' }, { at: 121, clientPid: -1, recordable: false })
    registerSelf(db as never, 'C3', self, 121)
    end(db, 'C3', 'other', 130)
    expect(promptRows(db)).toEqual([])
  })
})

describe('item 4: a session with no fork walks its /clear successors exactly as before the fork unit', () => {
  it('a session cleared, resumed and cleared again: both successors, breadth first, each with its own line (D1050 amends D903\'s one successor)', async () => {
    const { db } = await fresh()
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:A1', ?)").run(JSON.stringify('S0'))
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:B1', ?)").run(JSON.stringify('S0'))
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:A2', ?)").run(JSON.stringify('A1'))
    expect(sessionsContinuing(db as never, 'S0')).toEqual(['S0', 'A1', 'B1', 'A2'])
  })
  it('the store-wide read of the lanes follows both successors, as every reader now does (D1050)', async () => {
    const { subagentLanesOfStore } = await import('../src/subagent-endings.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S0', self, 100)
    lane(db, 'S0', 'w1', 'r1', 101)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:A1', ?)").run(JSON.stringify('S0'))
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:B1', ?)").run(JSON.stringify('S0'))
    expect(subagentLanesOfStore(db as never).find((l) => l.agent_id === 'w1')!.sessions).toEqual(['S0', 'A1', 'B1'])
  })
})

describe('N-D: the count line in a branch shows what the branch carried and its own, not a resumed original\'s new lanes', () => {
  it('the resumed original\'s new lane is not the branch\'s', async () => {
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    end(db, 'S1', 'resume', 120)
    registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
    db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id='S1' AND agent_id=''").run()
    launch(db, 't2', 'w2', 'S1', 160); lane(db, 'S1', 'b1', 'w2', 161)
    db.close()
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    try {
      expect(store.subagentLanes('S2').map((l) => l.agent_id).sort()).toEqual(['a2'])
      // a2 is the branch's row now: the resumed original's own lanes alone.
      expect(store.subagentLanes('S1').map((l) => l.agent_id).sort()).toEqual(['b1'])
    } finally { await store.close() }
  })
})

describe('F9: a start judges no list of forks (the re-key: the owner is the row)', () => {
  it('no open-forks key is written, and a fork whose moved work ended is judged as any session is', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110)
    branch(db, 'S2', 'S1', 121)
    expect(db.prepare("SELECT key FROM store_config WHERE key = 'session_forks_open'").get()).toBeUndefined()
    db.prepare("UPDATE workflow_launches SET ended_at = 130 WHERE task_id = 't1'").run()
    registerSelf(db as never, 'S9', self, 400)
    expect(noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneProbe }).gone).toEqual([])
  })
})

describe('N-E and F9: a stale worker ticket is looked up once; a session\'s markers go at its end', () => {
  it('the negative marker is written, and forgetForkMarkers takes the markers away', async () => {
    const { linkForkAtEvent, forgetForkMarkers } = await import('../src/hooks/fork-event.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { sessionsDir } = await import('../src/session-beacon.js')
    const { mkdirSync, readdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const home = mkdtempSync(join(tmpdir(), 'tc-fguard-home-')); dirs.push(home)
    const proj = mkdtempSync(join(tmpdir(), 'tc-fguard-proj-')); dirs.push(proj)
    const undo = inHome(home, { TREECONTEXT_TICKET: JSON.stringify({ v: 1, run: 'gone', no_key: true, role: 'r', parent: { id: 'p' }, minted_at: 1 }), TREECONTEXT_WORKER_SESSION: 'worker-stale' })
    try {
      const dbPath = resolveDbPath(proj)
      mkdirSync(dirname(dbPath), { recursive: true })
      const st = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 }); await st.close()
      linkForkAtEvent({ session_id: 'W1', cwd: proj, hook_event_name: 'Stop' })
      expect(readdirSync(sessionsDir(dbPath))).toContain('worker-linked-W1')
      forgetForkMarkers(dbPath, 'W1')
      expect(readdirSync(sessionsDir(dbPath))).not.toContain('worker-linked-W1')
    } finally {
      undo()
    }
  })
})

// ── round six: the re-key at the link (D904) ──────────────────────────

describe('the mover: what a branch\'s link moves, in one transaction, and what it never moves', () => {
  it('open launches and every lane of a moved run but one ended by its own stop, and the live Agent-tool subagents; never the ended ones, the stopped-with-session ones or the selves', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S0', self, 90)
    // The /clear's link as the start records it (D966: what S0 holds goes
    // with its line, written later or not; R-9 of the second outside review).
    registerSelf(db as never, 'S1', self, 100)
    recordClearLink(db as never, 'S1', 'S0', { met: null })
    // r0 launched in S0 before the /clear, still open: the original's conversation.
    launch(db, 't0', 'r0', 'S0', 95); lane(db, 'S0', 'z1', 'r0', 96)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111); lane(db, 'S1', 'a3', 'r1', 112)
    db.prepare("UPDATE session_registry SET stopped_at = 113, ended = 'stop' WHERE agent_id = 'a3'").run()
    // a launch that ended, and one stopped with its session.
    launch(db, 'te', 're', 'S1', 105); db.prepare("UPDATE workflow_launches SET ended_at = 106 WHERE task_id = 'te'").run()
    launch(db, 'ts', 'rs', 'S1', 107); db.prepare("UPDATE workflow_launches SET unlisted_at = 108, unlisted_by = ? WHERE task_id = 'ts'").run(unlistedByOfSessionStop('test at 108'))
    // Agent-tool subagents: one live, one ended.
    registerSubagent(db as never, 'S1', 'g1', 'Explore', self, 114)
    registerSubagent(db as never, 'S1', 'g2', 'Explore', self, 115)
    db.prepare("UPDATE session_registry SET stopped_at = 116 WHERE agent_id = 'g2'").run()
    end(db, 'S1', 'resume', 120)
    registerSelf(db as never, 'S2', self, 121)
    const link = branch(db, 'S2', 'S1', 121)
    expect(Object.fromEntries(['t0', 't1', 'te', 'ts'].map((k) => [k, ownerOfTask(db, k)]))).toEqual({ t0: 'S2', t1: 'S2', te: 'S1', ts: 'S1' })
    // a3 ended by its own stop: finished, it stays where its stop and summary are.
    expect(Object.fromEntries(['z1', 'a2', 'a3', 'g1', 'g2'].map((k) => [k, ownerOfLane(db, k)]))).toEqual({ z1: ['S2'], a2: ['S2'], a3: ['S1'], g1: ['S2'], g2: ['S1'] })
    expect(link.moved!.tasks).toEqual(expect.arrayContaining([{ task: 't0', from: 'S0', carried: 'S1' }, { task: 't1', from: 'S1' }]))
    expect(link.moved!.lanes.map((l) => `${l.agent}<${l.from}`).sort()).toEqual(['a2<S1', 'g1<S1', 'z1<S0'])
    // the selves stay, and the run read says where it was launched and that the branch took it.
    expect(db.prepare("SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY session_id").all()).toEqual([{ session_id: 'S0' }, { session_id: 'S1' }, { session_id: 'S2' }])
    expect(readRunCensus(db as never, 'r0', { treeId: null })).toMatchObject({ launchedIn: 'S0', carriedInto: { session: 'S2', by: 'branch' } })
    expect(readRunCensus(db as never, 're', { treeId: null })).toMatchObject({ launchedIn: null, carriedInto: null })
  })
  it('Argon 5: a run stopped with its session and relaunched to its end before the branch moves nothing and reads as no fork\'s', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110)
    db.prepare("UPDATE workflow_launches SET unlisted_at = 111, unlisted_by = ? WHERE task_id = 't1'").run(unlistedByOfSessionStop('test at 111'))
    launch(db, 't2', 'r1', 'S1', 112); db.prepare("UPDATE workflow_launches SET ended_at = 113 WHERE task_id = 't2'").run()
    const link = branch(db, 'S2', 'S1', 121)
    expect(movedTasks(link)).toEqual([])
    expect(readRunCensus(db as never, 'r1', { treeId: null }).carriedInto).toBeNull()
  })
  it('Argon 4: a lane a real list settled before the branch moves with its run, so the branch\'s relist revives it and the original\'s /resume never retires it', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    noteListedTasks(db as never, 'S1', [], 115, 'Stop of S1 at 115')
    expect(launches(db)['t1']!.unlisted_at).toBe(115)
    end(db, 'S1', 'resume', 120)
    registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
    expect(ownerOfLane(db, 'a2')).toEqual(['S2'])
    noteListedTasks(db as never, 'S2', ['t1'], 200, 'Stop of S2 at 200')
    expect(laneEnded(db, 'a2')).toBeNull()
    retireLeftLive(db as never, 'S1', null, 'resume', 300)
    expect(laneEnded(db, 'a2')).toBeNull()
  })
  it('a resumed original\'s launch after the fork\'s start is its own: a late link (an upgrade) never moves it', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110)
    launch(db, 't2', 'r2', 'S1', 130)
    recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: 140, start: 'seen', startedAt: 121, sign: 'test' })
    expect([ownerOfTask(db, 't1'), ownerOfTask(db, 't2')]).toEqual(['S2', 'S1'])
  })
  it('a copy, an unknown fork and an event link that followed nothing take nothing', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    recordForkLinkMoving(db as never, 'C', { origin: 'S1', kind: 'copy', at: 121, start: 'seen', sign: 'test' })
    recordForkLinkMoving(db as never, 'U', { origin: null, kind: 'unknown', at: 121, start: 'seen', sign: 'test' })
    recordForkLinkMoving(db as never, 'E', { origin: 'S1', kind: 'event', at: 121, start: 'not seen', sign: 'test' })
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['S1', 'S1'])
    expect([forkLinkOf(db as never, 'C')!.moved, forkLinkOf(db as never, 'E')!.moved]).toEqual([undefined, undefined])
    // the event link that then follows the origin's work takes it.
    recordForkLinkMoving(db as never, 'E', { origin: 'S1', kind: 'event', at: 130, start: 'not seen', followed: true, sign: 'test' })
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['E', 'E'])
  })
  it('a link found wrong moves back exactly its recorded set, and says what happened and when', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    branch(db, 'S2', 'S1', 121)
    // S1's work started after the move is S1's and is never "moved back" to it twice.
    launch(db, 't3', 'r3', 'S2', 130)
    const back = recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'copy', at: 150, start: 'seen', startedAt: 121, sign: 'its transcript says a copy' })
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2'), ownerOfTask(db, 't3')]).toEqual(['S1', 'S1', 'S2'])
    expect(back.moved!.back).toEqual({ at: 150, why: 'the link was found to be a copy (its transcript says a copy)' })
    expect(readRunCensus(db as never, 'r1', { treeId: null }).carriedInto).toBeNull()
  })
  it('a row the fork already holds under the same agent id is merged: one row, the earlier start kept', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    // an old install: a2's event registered it under the fork before the late link.
    registerSubagent(db as never, 'S2', 'a2', 'workflow-subagent', self, 150)
    const link = recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'event', followed: true, at: 160, start: 'not seen', sign: 'test' })
    const rows = db.prepare("SELECT session_id, started_at, workflow_run FROM session_registry WHERE agent_id = 'a2'").all()
    expect(rows).toEqual([{ session_id: 'S2', started_at: 111, workflow_run: 'r1' }])
    expect(link.moved!.lanes).toEqual([{ agent: 'a2', from: 'S1', merged: true }])
  })
  it('a move that fails leaves nothing moved and no link', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    db.exec("CREATE TRIGGER no_move BEFORE UPDATE OF session_id ON session_registry WHEN NEW.agent_id = 'a2' BEGIN SELECT RAISE(ABORT, 'refused'); END")
    expect(() => branch(db, 'S2', 'S1', 121)).toThrow(/refused/)
    expect([ownerOfTask(db, 't1'), forkLinkOf(db as never, 'S2')]).toEqual(['S1', null])
  })
})

describe('owner resolution (D904, round seven): the owner of a lane or launch an event names, never the event\'s session', () => {
  /** S1 launches r1 with lane a2, ends at a /branch into S2 at 121 (the move). */
  const moved = async (): Promise<{ db: DatabaseSync; path: string }> => {
    const f = await fresh()
    registerSelf(f.db as never, 'S1', self, 100)
    launch(f.db, 't1', 'r1', 'S1', 110); lane(f.db, 'S1', 'a2', 'r1', 111)
    end(f.db, 'S1', 'resume', 120)
    registerSelf(f.db as never, 'S2', self, 121); branch(f.db, 'S2', 'S1', 121)
    return f
  }
  it('the rule answers from moved sets only: a moved subagent and task; a registered row; an ordinary /clear line; an unrelated session\'s task', async () => {
    const { ownerOf } = await import('../src/fork-owner.js')
    const { db } = await moved()
    registerSelf(db as never, 'X', self, 100); registerSubagent(db as never, 'X', 'x1', 'Explore', self, 101)
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'a2' })).toBe('S2')
    expect(ownerOf(db as never, { sessionId: 'S1', taskId: 't1' })).toBe('S2')
    expect(ownerOf(db as never, { sessionId: 'X', agentId: 'x1' })).toBe('X')
    expect(ownerOf(db as never, { sessionId: 'S1' })).toBe('S1')
    // K1: an unrelated session naming S2's task is itself, not S2
    expect(ownerOf(db as never, { sessionId: 'X', taskId: 't1' })).toBe('X')
    // a second branch moves it on; the event under the first original still finds it.
    registerSelf(db as never, 'S4', self, 200); branch(db, 'S4', 'S2', 200)
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'a2' })).toBe('S4')
    // K1: an ordinary /clear line, no fork: the notification's session is itself
    const c = await fresh()
    registerSelf(c.db as never, 'C0', self, 100); launch(c.db, 'u1', 'q1', 'C0', 105)
    c.db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:C1', ?)").run(JSON.stringify('C0'))
    registerSelf(c.db as never, 'C1', self, 111)
    expect(ownerOf(c.db as never, { sessionId: 'C1', taskId: 'u1' })).toBe('C1')
    expect(ownerOf(c.db as never, { sessionId: 'C1', taskId: 'u1', start: true })).toBe('C1')
  })
  it('the probe R1, R2 and R2b: the replay pre-step changes no event\'s session', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const { db, path } = await moved()
    const ev = (o: Record<string, unknown>): Record<string, unknown> => ({ session_id: 'S1', cwd: '/x', ...o })
    const note = ev({ hook_event_name: 'UserPromptSubmit', prompt: '<task-notification><task-id>t1</task-id><status>completed</status></task-notification>' })
    const call = ev({ hook_event_name: 'PostToolUse', agent_id: 'a2', tool_name: 'Bash' })
    db.exec('BEGIN IMMEDIATE')
    forkPreStepAtReplay(db as never, path, note, 115)
    forkPreStepAtReplay(db as never, path, call, 115)
    db.exec('COMMIT')
    expect([note['session_id'], call['session_id']]).toEqual(['S1', 'S1'])
  })
  it('re-homing a start: at a replay by its moment; live by the original\'s state (K4)', async () => {
    const { ownerOf } = await import('../src/fork-owner.js')
    const { db } = await moved()
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'a9', start: true, at: 115 })).toBe('S2')
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'b9', start: true, at: 160 })).toBe('S1')
    // K4: live (no moment): S1 ended by "resume", a link took its work, no resume since
    const { sessionEndNoticer } = await import('../src/session-ends.js')
    const resumeEndNoticer = sessionEndNoticer('resume')
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 's4', start: true, resumeEndNoticer })).toBe('S2')
    // the same agent not a start (a late PostToolUse of an unknown agent) is S1's
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 's4' })).toBe('S1')
    // resumed after the link: its own again
    db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run()
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 's5', start: true, resumeEndNoticer })).toBe('S1')
  })
  it('Argon 7: a fork whose start was never seen is linked at a replayed event, inside the replay\'s own transaction, and takes the work then', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    db.exec('BEGIN IMMEDIATE')
    const ev = { session_id: 'S2', hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'a2', agent_type: 'workflow-subagent' }
    forkPreStepAtReplay(db as never, path, ev, 130)
    db.exec('COMMIT')
    expect(forkLinkOf(db as never, 'S2')).toMatchObject({ kind: 'event', origin: 'S1', followed: true, start: 'not seen', at: 130 })
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['S2', 'S2'])
    expect(ev.session_id).toBe('S2')
  })
})

describe('the read-only history edge (D904): no action path reads it, and it writes nothing', () => {
  const ACTION_FILES = [
    'src/session-ends.ts', 'src/workflow-runs.ts', 'src/persistence/session-registry.ts', 'src/persistence/leg-registry.ts',
    'src/subagent-endings.ts', 'src/worker-starts.ts', 'src/hooks/subagent-stop.ts', 'src/hooks/subagent-start.ts',
    'src/hooks/stop.ts', 'src/hooks/stop-failure.ts', 'src/hooks/post-tool-use.ts', 'src/fork-move.ts', 'src/fork-owner.ts',
    // Neon's Area F: every other path an event's acts pass through.
    'src/hooks/user-prompt-submit.ts', 'src/hooks/session-end.ts', 'src/hooks/fork-event.ts', 'src/hooks/door-replay.ts',
    'src/hooks/background-tasks.ts', 'src/server/ingestion.ts', 'src/persistence/writer-heal.ts', 'src/server/hook-dispatch.ts',
  ]
  it('no action file imports fork-history-read', () => {
    const importing = ACTION_FILES.filter((f) => /from '[^']*fork-history-read(\.js)?'|import\([^)]*fork-history-read/.test(readFileSync(join(process.cwd(), f), 'utf8')))
    expect(importing).toEqual([])
  })
  it('the module holds no statement that writes, and imports nothing that does', () => {
    const src = readFileSync(join(process.cwd(), 'src/fork-history-read.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(src.match(/\b(UPDATE|INSERT|DELETE|REPLACE INTO)\b/g)).toBeNull()
    expect(src.match(/^import .*$/gm)).toEqual([
      "import { SESSION_LINK_PREFIX, type RegistryHandle } from './persistence/session-registry.js'",
      "import { FORK_LINK_PREFIX, forkLinkOf, forksOf, movedNow, parseForkLink, walksFork, walkedForksOf } from './persistence/fork-links.js'",
    ])
  })
})

describe('the readers of the history edge (D904)', () => {
  it('Argon 6: the branch\'s count line holds the earlier lanes that started before it, the moved ones, and never the resumed original\'s new ones', async () => {
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't0', 'r0', 'S1', 101); lane(db, 'S1', 's1', 'r0', 102)
    db.prepare("UPDATE workflow_launches SET ended_at = 105 WHERE task_id = 't0'").run()
    db.prepare("UPDATE session_registry SET stopped_at = 104, ended = 'stop' WHERE agent_id = 's1'").run()
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    end(db, 'S1', 'resume', 120)
    registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
    db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id='S1' AND agent_id=''").run()
    lane(db, 'S1', 'b1', 'w2', 161)
    db.close()
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    try {
      expect(store.subagentLanes('S2').map((l) => l.agent_id).sort()).toEqual(['a2', 's1'])
      expect(store.subagentLanes('S1').map((l) => l.agent_id).sort()).toEqual(['b1', 's1'])
      // a moved lane's rows before the move are read under the original's id too.
      expect(store.subagentLanes().find((l) => l.agent_id === 'a2')!.sessions).toEqual(expect.arrayContaining(['S2', 'S1']))
    } finally { await store.close() }
  })
  it('a copy\'s count line holds none of the original\'s lanes', async () => {
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    recordForkLinkMoving(db as never, 'C', { origin: 'S1', kind: 'copy', at: 121, start: 'seen', startedAt: 121, sign: 'test' })
    db.close()
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    try { expect(store.subagentLanes('C')).toEqual([]) } finally { await store.close() }
  })
  it('D891: a /clear in a branch reads its notes and turns through the branch to the original\'s line; in a copy it does not', async () => {
    const { clearPacketHistoryOf } = await import('../src/fork-history-read.js')
    const { db } = await fresh()
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
    branch(db, 'S2', 'S1', 121)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S2'))
    expect(clearPacketHistoryOf(db as never, ['S3', 'S2'])).toEqual({ chain: ['S3', 'S2', 'S1', 'S0'], cut: null })
    recordForkLinkMoving(db as never, 'C', { origin: 'S1', kind: 'copy', at: 130, start: 'seen', sign: 'test' })
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:C2', ?)").run(JSON.stringify('C'))
    expect(clearPacketHistoryOf(db as never, ['C2', 'C'])).toEqual({ chain: ['C2', 'C'], cut: null })
  })
  it('the census of a moved run reads the rows under the original and the branch, and the result line can say "/branch"', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
    branch(db, 'S2', 'S1', 121)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S2'))
    const c = readRunCensus(db as never, 'r1', { treeId: null })
    expect(c.carriedInto).toEqual({ session: 'S2', by: 'branch' })
    expect(c.launchedIn).toBe('S1')
  })
})

describe('the link decision (round six: D906, Argon 9, 13, 14, 15)', () => {
  const write = (lines: unknown[]): string => { const d = mkdtempSync(join(tmpdir(), 'tc-fguard-ld-')); dirs.push(d); const p = join(d, 't.jsonl'); writeFileSync(p, lines.map((l) => JSON.stringify(l)).join('\n') + '\n'); return p }
  const df = (self: string, sessions: Array<{ id: string; via: string }>): unknown => ({ type: 'derived-from', v: 1, sessionId: self, sessions: sessions.map((s) => ({ type: 'claude_code_session', ...s })) })
  it('D906: a --fork-session copy started from another session\'s shell is a copy of the original via "fork", never of the launching session', async () => {
    const { originFromTranscript } = await import('../src/forks.js')
    const t = write([df('C', [{ id: 'L', via: 'subprocess' }, { id: 'O', via: 'fork' }, { id: 'L', via: 'subprocess' }])])
    expect(originFromTranscript(t, 'C')).toMatchObject({ origin: 'O', via: 'fork', by: 'derived-from' })
  })
  it('D906: an ordinary session with only a "subprocess" entry is no fork, and an unknown via is ignored', async () => {
    const { originFromTranscript } = await import('../src/forks.js')
    expect(originFromTranscript(write([df('W', [{ id: 'P', via: 'subprocess' }])]), 'W')).toEqual({ origin: null, readable: true })
    expect(originFromTranscript(write([df('X', [{ id: 'P', via: 'teleport' }])]), 'X')).toEqual({ origin: null, readable: true })
    // a fork's start reading such a transcript is told its origin is not known
    const { db } = await fresh()
    registerSelf(db as never, 'P', self, 100)
    const link = linkForkAtStart(db as never, { session_id: 'W', transcript_path: write([df('W', [{ id: 'P', via: 'subprocess' }])]) }, { at: 121, clientPid: -1, recordable: false })
    expect(link).toMatchObject({ origin: null, kind: 'unknown' })
  })
  it('Argon 13: an inherited provenance row older than newer carried rows of another session is passed over for the carried rows', async () => {
    const { originFromTranscript } = await import('../src/forks.js')
    const row = (origin: string, i: number): unknown => ({ type: 'user', sessionId: 'C', session_id: origin, timestamp: new Date(1e12 + i * 1000).toISOString() })
    const t = write([row('S1', 1), df('C', [{ id: 'S1', via: 'branch' }]), row('S2', 2), row('S2', 3)])
    expect(originFromTranscript(t, 'C')).toEqual({ origin: 'S2', readable: true, by: 'carried rows' })
  })
  it('Argon 9.1: an end sharing the prompt id long before the fork\'s start is no /branch of it', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 100)").run(JSON.stringify({ session_id: 'S1', reason: 'resume', prompt_id: 'p-old' }))
    const link = linkForkAtStart(db as never, { session_id: 'S2', prompt_id: 'p-old' }, { at: 500, clientPid: -1, recordable: false })
    expect(link.kind).toBe('unknown')
  })
  it('Argon 9.2: an unrelated session\'s resume end with the same prompt id leaves the fork\'s row for its origin\'s end', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); registerSelf(db as never, 'X', self, 100)
    const dir = mkdtempSync(join(tmpdir(), 'tc-fguard-t-')); dirs.push(dir)
    const t = join(dir, 'A.jsonl')
    writeFileSync(t, `${JSON.stringify(df('A', [{ id: 'S1', via: 'background' }]))}\n`)
    const first = linkForkAtStart(db as never, { session_id: 'A', prompt_id: 'P9', transcript_path: t }, { at: 121, clientPid: -1, recordable: false })
    expect(first).toMatchObject({ kind: 'copy', origin: 'S1', awaitsPrompt: true })
    end(db, 'X', 'resume', 122, 'P9')
    expect(forkLinkOf(db as never, 'A')!.kind).toBe('copy')
    end(db, 'S1', 'resume', 123, 'P9')
    expect(forkLinkOf(db as never, 'A')).toMatchObject({ kind: 'branch', origin: 'S1' })
  })
  it('Argon 14: a late-linked copy\'s pointer names the moment of its start, not of the event that linked it', async () => {
    const { copyChapterPointerLine } = await import('../src/forks.js')
    const src = readFileSync(join(process.cwd(), 'src/hooks/session-start.ts'), 'utf8')
    expect(src).toContain('copyChapterPointerLine(l.origin, l.startedAt ?? l.at, originChapterAsOfFork(db, l.origin, l.startedAt ?? l.at))')
    expect(copyChapterPointerLine('S1', 100, null)).toContain(new Date(100_000).toISOString())
  })
  it('Argon 15A: a session a /clear started (its link in the store) is never linked as a fork of an unseen start', async () => {
    const { linkForkAtEvent } = await import('../src/hooks/fork-event.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { mkdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const home = mkdtempSync(join(tmpdir(), 'tc-fguard-home-')); dirs.push(home)
    const proj = mkdtempSync(join(tmpdir(), 'tc-fguard-proj-')); dirs.push(proj)
    const undo = inHome(home)
    try {
      const dbPath = resolveDbPath(proj)
      mkdirSync(dirname(dbPath), { recursive: true })
      const st = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 }); await st.close()
      const db = new DatabaseSync(dbPath)
      registerSelf(db as never, 'S1', self, 100)
      launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
      // S3 continues S1 by a /clear; its own registration not landed (a held start, an outage).
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S1'))
      linkForkAtEvent({ session_id: 'S3', cwd: proj, hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'a2', agent_type: 'workflow-subagent' })
      expect(forkLinkOf(db as never, 'S3')).toBeNull()
      expect(ownerOfTask(db, 't1')).toBe('S1')
      db.close()
    } finally { undo() }
  })
  // R-8: the guard reads ANY start of the session waiting beside the store,
  // whatever its source, not only a /clear's: a /branch held by an outage is
  // linked by its own start's replay (D899), never as a fork of an unseen one.
  it('Argon 15A (R-8): a /branch whose start waits beside the store (an outage) is never linked as a fork of an unseen start by a live event naming its original\'s subagent', async () => {
    const { linkForkAtEvent } = await import('../src/hooks/fork-event.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { pendHeldEvent, eventLedgerId, DOOR_EVENT_KIND } = await import('../src/persistence/held-events.js')
    const { mkdirSync } = await import('node:fs')
    const { dirname } = await import('node:path')
    const home = mkdtempSync(join(tmpdir(), 'tc-fguard-home-')); dirs.push(home)
    const proj = mkdtempSync(join(tmpdir(), 'tc-fguard-proj-')); dirs.push(proj)
    const undo = inHome(home)
    try {
      const dbPath = resolveDbPath(proj)
      mkdirSync(dirname(dbPath), { recursive: true })
      const st = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 }); await st.close()
      const db = new DatabaseSync(dbPath)
      registerSelf(db as never, 'S1', self, 100)
      launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a2', 'r1', 111)
      // S2's start, a /branch of S1, kept whole beside the store by an outage.
      const start = { hook_event_name: 'SessionStart', session_id: 'S2', cwd: proj, source: 'fork' }
      expect(pendHeldEvent(dbPath, {
        kind: DOOR_EVENT_KIND, sessionId: 'S2', agentId: null, agentType: null, payload: JSON.stringify(start), cut: null, receivedAt: 120, ledgerId: eventLedgerId(DOOR_EVENT_KIND, start, 120),
        door: { hook: 'session-start', shape: 'whole', namespace: null, client: 'claude-code', schema: null, outage: 'database is locked', extra: { predecessor: null, source: 'fork' } },
      })).toBe('whole')
      // S1's subagent stops under S2's id before the drain (the client sends the late stop under the branch).
      linkForkAtEvent({ session_id: 'S2', cwd: proj, hook_event_name: 'SubagentStop', agent_id: 'a2', agent_type: 'workflow-subagent', last_assistant_message: 'done' })
      expect(forkLinkOf(db as never, 'S2')).toBeNull()
      expect(db.prepare("SELECT 1 FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").all()).toEqual([])
      expect(ownerOfTask(db, 't1')).toBe('S1')
      db.close()
    } finally { undo() }
  })
  it('Argon 15B: below the worker schema no worker-linked marker is written, so the event after the upgrade looks again', async () => {
    const src = readFileSync(join(process.cwd(), 'src/hooks/fork-event.ts'), 'utf8')
    const body = src.slice(src.indexOf('function linkWorkerClientSession'), src.indexOf('/** What an event names of a session'))
    expect(body.indexOf('if (!hasLegColumns(db)) return')).toBeGreaterThan(-1)
    expect(body.indexOf('if (!hasLegColumns(db)) return')).toBeLessThan(body.indexOf('writeFileSync(workerLinkedPath'))
  })
})

describe('Argon\'s action probes (A1 to A3) as regression rows: after the move every action reads the row as before forks', () => {
  const L = (db: DatabaseSync): string => (db.prepare('SELECT task_id, session_id, unlisted_at, ended_at FROM workflow_launches ORDER BY task_id').all() as Array<{ task_id: string; session_id: string; unlisted_at: number | null; ended_at: number | null }>)
    .map((r) => `${r.task_id}@${r.session_id}:${r.ended_at !== null ? 'ended' : r.unlisted_at !== null ? `unlisted${r.unlisted_at}` : 'open'}`).join(' ')
  const A = (db: DatabaseSync): string => (db.prepare("SELECT session_id, agent_id, ended, stopped_at FROM session_registry WHERE agent_id != '' ORDER BY agent_id").all() as Array<{ session_id: string; agent_id: string; ended: string | null; stopped_at: number | null }>)
    .map((r) => `${r.agent_id}@${r.session_id}:${r.ended ?? (r.stopped_at !== null ? 'stopped' : 'live')}`).join(' ')
  // The /clear's link as the session-start hook writes it (D966: it carries
  // what the earlier session holds open), the start having read no process.
  const clear = (db: DatabaseSync, to: string, from: string): void => { recordClearLink(db as never, to, from, { met: null }) }
  const goneOnly = (p: number): never => ({ host: () => hostname(), exists: (x: number) => (x === p ? false : null), startMoment: () => null, startToken: () => null, pidNamespace: () => null }) as never
  it('A1a: S1 -/clear-> S2 -/branch-> S3: the resumed S1\'s start and its empty list leave what S3 took', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 's2', 'r1', 106)
    end(db, 'S1', 'clear', 110); registerSelf(db as never, 'S2', self, 111); clear(db, 'S2', 'S1')
    end(db, 'S2', 'resume', 120); registerSelf(db as never, 'S3', self, 121); branch(db, 'S3', 'S2', 121)
    retireLeftLive(db as never, 'S1', null, 'resume', 150)
    noteListedTasks(db as never, 'S1', [], 200, 'Stop of resumed S1')
    expect([L(db), A(db)]).toEqual(['t1@S3:open', 's2@S3:live'])
  })
  it('A1b: the same, S1 and S2\'s process gone and S3 alive: a later start settles nothing S3 took', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); pid(db, 'S1', 999_991); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 's2', 'r1', 106)
    end(db, 'S1', 'clear', 110); registerSelf(db as never, 'S2', self, 111); pid(db, 'S2', 999_991); clear(db, 'S2', 'S1')
    end(db, 'S2', 'resume', 120); registerSelf(db as never, 'S3', self, 121); pid(db, 'S3', process.pid); branch(db, 'S3', 'S2', 121)
    registerSelf(db as never, 'S9', self, 400)
    noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneOnly(999_991) })
    expect([L(db), A(db)]).toEqual(['t1@S3:open', 's2@S3:live'])
  })
  /** The control: the same work launched in S2 itself, then S2 -/clear-> S3. */
  const control = async (s2pid: number | null, s3pid: number): Promise<DatabaseSync> => {
    const { db } = await fresh()
    registerSelf(db as never, 'S2', self, 121); if (s2pid !== null) pid(db, 'S2', s2pid)
    launch(db, 't1', 'r1', 'S2', 105); lane(db, 'S2', 's2', 'r1', 106)
    end(db, 'S2', 'clear', 130); registerSelf(db as never, 'S3', self, 131); clear(db, 'S3', 'S2'); pid(db, 'S3', s3pid)
    return db
  }
  const branched = async (s2pid: number | null, s3pid: number): Promise<DatabaseSync> => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); pid(db, 'S1', 999_991); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 's2', 'r1', 106)
    end(db, 'S1', 'resume', 120); registerSelf(db as never, 'S2', self, 121); if (s2pid !== null) pid(db, 'S2', s2pid); branch(db, 'S2', 'S1', 121)
    end(db, 'S2', 'clear', 130); registerSelf(db as never, 'S3', self, 131); clear(db, 'S3', 'S2'); pid(db, 'S3', s3pid)
    return db
  }
  it('A2a: S1 -/branch-> S2 -/clear-> S3, S2\'s process gone and S3 alive elsewhere: judged as the same work launched in S2 and cleared', async () => {
    const run = async (db: DatabaseSync): Promise<string> => {
      registerSelf(db as never, 'S9', self, 400)
      noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneOnly(999_991) })
      return `${L(db)} | ${A(db)}`
    }
    expect(await run(await branched(999_991, process.pid))).toBe(await run(await control(999_991, process.pid)))
  })
  it('A2b: S2 with no process recorded and S3 killed: judged as the same work launched in S2 and cleared', async () => {
    const run = async (db: DatabaseSync): Promise<string> => {
      registerSelf(db as never, 'S9', self, 400)
      noticeGoneSessions(db as never, { session: 'S9', at: 400, probe: goneProbe })
      return `${L(db)} | ${A(db)}`
    }
    const b = await run(await branched(null, 999_991))
    expect(b).toBe(await run(await control(null, 999_991)))
    // D966 amends D902: a /clear line's earlier session with no process
    // recorded is never found gone itself (D648), but its successor's gone
    // notice stops the work the successor carried from it, as an exit does,
    // equal to the control where the work was launched in the session that
    // was killed.
    expect(b).toBe('t1@S2:unlisted400 | s2@S2:no-stop')
  })
  it('A3: the branch\'s empty list unlists what it took and settles its lanes, as a session\'s own list does', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 's2', 'r1', 106)
    end(db, 'S1', 'resume', 120); registerSelf(db as never, 'S2', self, 121); branch(db, 'S2', 'S1', 121)
    noteListedTasks(db as never, 'S2', [], 200, 'Stop of S2')
    const c = await fresh()
    registerSelf(c.db as never, 'S2', self, 100); launch(c.db, 't1', 'r1', 'S2', 105); lane(c.db, 'S2', 's2', 'r1', 106)
    noteListedTasks(c.db as never, 'S2', [], 200, 'Stop of S2')
    expect(`${L(db)} | ${A(db)}`).toBe(`${L(c.db)} | ${A(c.db)}`)
  })
})

// ── round seven: the reviews of 78f7d94 (K3, Neon 4 to 10) ─────────────

describe('round seven: the mover, the late link and the readers', () => {
  it('K3: a late link (an old install) never moves what the original started after it was resumed: the move is bounded by its "resume" end', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 's2', 'r1', 106)
    db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 120)").run(JSON.stringify({ session_id: 'S1', reason: 'resume' }))
    end(db, 'S1', 'resume', 120)
    db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run()
    launch(db, 't2', 'w2', 'S1', 160); lane(db, 'S1', 'b1', 'w2', 161); registerSubagent(db as never, 'S1', 'x1', 'general-purpose', self, 162)
    registerSelf(db as never, 'S2', self, 200)
    recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'event', followed: true, at: 200, start: 'not seen', sign: 'event' })
    expect([ownerOfTask(db, 't1'), ownerOfTask(db, 't2'), ...ownerOfLane(db, 's2'), ...ownerOfLane(db, 'b1'), ...ownerOfLane(db, 'x1')]).toEqual(['S2', 'S1', 'S2', 'S1', 'S1'])
  })
  it('Neon 4: S0 -/clear-> S1 -/branch-> S2: a row staged under S0 finds its lane at S2; the late link across the /clear line names one origin', async () => {
    const { ownerOf } = await import('../src/fork-owner.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S0', self, 90); launch(db, 't1', 'r1', 'S0', 95); lane(db, 'S0', 'a2', 'r1', 96)
    registerSelf(db as never, 'S1', self, 100)
    recordClearLink(db as never, 'S1', 'S0', { met: null })
    end(db, 'S1', 'resume', 120)
    const link = branch(db, 'S2', 'S1', 121)
    expect(link.moved!.lanes).toEqual([{ agent: 'a2', from: 'S0', carried: 'S1' }])
    expect(ownerOf(db as never, { sessionId: 'S0', agentId: 'a2' })).toBe('S2')
    expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'a2' })).toBe('S2')
  })
  it('Neon 5B: a waiting lane that stopped before the /branch is placed by the branch\'s run file, its row staying with the original', async () => {
    const { placeFromRunFile } = await import('../src/workflow-runs.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
    registerSubagent(db as never, 'S1', 'w1', 'Explore', self, 106)
    db.prepare("UPDATE session_registry SET workflow_wait = 1, stopped_at = 110 WHERE agent_id = 'w1'").run()
    end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
    expect(ownerOfLane(db, 'w1')).toEqual(['S1'])
    const read = { files: new Map([['r1', { run: 'r1', started: new Set(['w1']), whole: true }]]) } as never
    expect(placeFromRunFile(db as never, 'S2', 200, read)).toBe(1)
    expect(db.prepare("SELECT session_id, workflow_run FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ session_id: 'S1', workflow_run: 'r1' })
  })
  it('Neon 6A: a launch a list dropped, of a run relaunched and finished before the /branch, is not moved and the run is no fork\'s', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    launch(db, 't1', 'r1', 'S1', 110); db.prepare("UPDATE workflow_launches SET unlisted_at = 115, unlisted_by = 'Stop' WHERE task_id = 't1'").run()
    launch(db, 't2', 'r1', 'S1', 116); db.prepare("UPDATE workflow_launches SET ended_at = 118 WHERE task_id = 't2'").run()
    const link = branch(db, 'S2', 'S1', 121)
    expect(movedTasks(link)).toEqual([])
    expect(readRunCensus(db as never, 'r1', { treeId: null }).carriedInto).toBeNull()
  })
  it('Neon 6B: an upgrade bounded by the fork\'s start never moves a lane the resumed original started for its relaunch', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 110)
    launch(db, 't2', 'r1', 'S1', 130); lane(db, 'S1', 'a_new', 'r1', 131)
    recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: 140, startedAt: 121, start: 'seen', sign: 'upgrade' })
    expect(ownerOfLane(db, 'a_new')).toEqual(['S1'])
  })
  // Finding 37 of the beta.5 review, the order constructed (no recording
  // resumes a workflow's subagent under its own id across a /branch): the
  // lane had stopped before the fork started; the resumed original started
  // it again after; the link lands late. Its latest life began after the
  // fork's start, so it is the original's (the bound every other move and
  // carry reads: COALESCE(resumed_at, started_at)), while the launch, open
  // by the fork's start, moves.
  it('finding 37: a late link leaves with the original a lane of a moved run that the resumed original started again after the fork started', async () => {
    const { startOrResume } = await import('../src/subagent-endings.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a1', 'r1', 112)
    db.prepare("UPDATE session_registry SET stopped_at = 115 WHERE agent_id = 'a1'").run()
    end(db, 'S1', 'resume', 120)
    expect(startOrResume(db as never, { sessionId: 'S1', agentId: 'a1', agentType: 'workflow-subagent', where: self, at: 135 })).toMatchObject({ began: 'resumed' })
    const link = recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at: 140, startedAt: 121, start: 'seen', sign: 'late' })
    expect(movedTasks(link)).toEqual(['t1'])
    expect(link.moved!.lanes).toEqual([])
    expect(db.prepare("SELECT session_id, resumed_at, stopped_at FROM session_registry WHERE agent_id = 'a1'").all()).toEqual([{ session_id: 'S1', resumed_at: 135, stopped_at: null }])
  })
  it('Neon 6C: a merged row keeps the fork\'s life, waits no more once placed, and is restamped', async () => {
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105); lane(db, 'S1', 'a2', 'r1', 106)
    db.prepare("UPDATE session_registry SET ended = 'no-stop', noticed_at = 115 WHERE agent_id = 'a2'").run()
    registerSubagent(db as never, 'S2', 'a2', 'workflow-subagent', self, 150)
    db.prepare("UPDATE session_registry SET workflow_wait = 1 WHERE session_id = 'S2' AND agent_id = 'a2'").run()
    recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'event', followed: true, at: 160, start: 'not seen', sign: 'test' })
    expect(db.prepare("SELECT session_id, workflow_run, workflow_wait, ended, workflow_restamp FROM session_registry WHERE agent_id = 'a2'").all())
      .toEqual([{ session_id: 'S2', workflow_run: 'r1', workflow_wait: null, ended: null, workflow_restamp: 160 }])
  })
  it('Neon 7: a fork\'s own provenance row at the head of its transcript stands before carried rows of an earlier ancestor; a later "subprocess" row leaves it', async () => {
    const { originFromTranscript } = await import('../src/forks.js')
    const d = mkdtempSync(join(tmpdir(), 'tc-fguard-n7-')); dirs.push(d)
    const p = join(d, 'S2.jsonl')
    const row = (origin: string, i: number): string => JSON.stringify({ type: 'user', sessionId: 'S2', session_id: origin, timestamp: new Date(1e12 + i * 1000).toISOString() })
    const df = (sessions: Array<{ id: string; via: string }>): string => JSON.stringify({ type: 'derived-from', v: 1, sessionId: 'S2', sessions: sessions.map((s) => ({ type: 'claude_code_session', ...s })) })
    writeFileSync(p, [df([{ id: 'S1', via: 'branch' }]), row('S0', 1), row('S0', 2)].join('\n') + '\n')
    expect(originFromTranscript(p, 'S2')).toMatchObject({ origin: 'S1', via: 'branch', by: 'derived-from' })
    writeFileSync(p, [df([{ id: 'S1', via: 'fork' }]), row('S1', 1), df([{ id: 'P', via: 'subprocess' }])].join('\n') + '\n')
    expect(originFromTranscript(p, 'S2')).toMatchObject({ origin: 'S1', via: 'fork' })
    // the committed 4b06f3ae projection: its row at line 5, the carried rows after it naming the same session
    const fx = join(process.cwd(), 'tests/fixtures/claude-code-hooks/2.1.330/transcripts/4b06f3ae-9a50-4c8b-b53f-5ec286c923f2.jsonl')
    expect(originFromTranscript(fx, '4b06f3ae-9a50-4c8b-b53f-5ec286c923f2')).toMatchObject({ by: 'derived-from', via: 'fork' })
  })
  it('Neon 8: a /clear in a branch whose original went on after it reads history only to the branch, with a pointer to the chapter as of then', async () => {
    const { clearPacketHistoryOf } = await import('../src/fork-history-read.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    branch(db, 'S2', 'S1', 121)
    db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S2'))
    expect(clearPacketHistoryOf(db as never, ['S3', 'S2'])).toEqual({ chain: ['S3', 'S2', 'S1'], cut: null })
    // the resumed original writes after the branch (a row of its own)
    db.prepare("INSERT INTO nodes (node_id, tree_id, content, metadata_json, session_key, created_at, updated_at) VALUES ('later1', (SELECT MIN(tree_id) FROM trees), 'a chapter the resumed original wrote after the branch', '{}', 'S1', 200, 200)").run()
    expect(clearPacketHistoryOf(db as never, ['S3', 'S2'])).toEqual({ chain: ['S3', 'S2'], cut: { origin: 'S1', at: 121 } })
  })
  it('Neon 9: an event-linked fork is told where it came from, and a fork upgraded at the "resume" end keeps its prompt id when a list linked it first', async () => {
    const { forkStartLine } = await import('../src/forks.js')
    expect(forkStartLine({ origin: 'S1', kind: 'event', followed: true, at: 1, start: 'seen', sign: 'its event Stop named the task t1' })).toContain('forked from session S1')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
    recordForkLink(db as never, 'S2', { origin: 'S1', kind: 'event', at: 121, startedAt: 119, start: 'seen', sign: 'list', promptId: 'P7', awaitsPrompt: true })
    db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 120)").run(JSON.stringify({ session_id: 'S1', reason: 'resume', prompt_id: 'P7' }))
    end(db, 'S1', 'resume', 120, 'P7')
    expect(forkLinkOf(db as never, 'S2')).toMatchObject({ kind: 'branch', origin: 'S1' })
    expect(ownerOfTask(db, 't1')).toBe('S2')
  })
  it('Neon 10: a run\'s census reads the forks that took it, never a sibling branch of its original', async () => {
    const { runConversationFrom } = await import('../src/fork-history-read.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
    branch(db, 'S2', 'S1', 121)
    launch(db, 't4', 'r4', 'S1', 160)
    branch(db, 'S4', 'S1', 200)
    expect(runConversationFrom(db as never, 'r1', 'S1')).toEqual(['S1', 'S2'])
    expect(runConversationFrom(db as never, 'r4', 'S1')).toEqual(['S1', 'S4'])
  })
})

describe('round eight: rows for the fixes that had none', () => {
  it('Neon 4B: an old install\'s late link across a /clear line names one origin, the newest session of the named row\'s line, and moves the whole line\'s work', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const { db, path } = await fresh()
    registerSelf(db as never, 'S0', self, 90); launch(db, 't1', 'r1', 'S0', 95)
    registerSelf(db as never, 'S1', self, 100)
    recordClearLink(db as never, 'S1', 'S0', { met: null })
    lane(db, 'S1', 'a2', 'r1', 101)
    end(db, 'S1', 'resume', 120)
    db.exec('BEGIN IMMEDIATE')
    forkPreStepAtReplay(db as never, path, { session_id: 'S2', hook_event_name: 'Stop', background_tasks: [{ id: 't1', type: 'workflow', status: 'running' }] }, 130)
    forkPreStepAtReplay(db as never, path, { session_id: 'S2', hook_event_name: 'PostToolUse', agent_id: 'a2', agent_type: 'workflow-subagent', tool_name: 'Bash' }, 131)
    db.exec('COMMIT')
    expect(forkLinkOf(db as never, 'S2')).toMatchObject({ origin: 'S1', kind: 'event', followed: true })
    expect([ownerOfTask(db, 't1'), ...ownerOfLane(db, 'a2')]).toEqual(['S2', 'S2'])
  })
  it('Neon 5A: a moved lane placed in its run has the rows it wrote under the original restamped', async () => {
    const { restampPlacedLanes } = await import('../src/workflow-runs.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
    registerSubagent(db as never, 'S1', 'w1', 'workflow-subagent', self, 106)
    db.prepare("INSERT INTO nodes (node_id, tree_id, content, metadata_json, session_key, created_at, updated_at) VALUES ('pre1', (SELECT MIN(tree_id) FROM trees), 'Tool: Bash', ?, 'S1', 110, 110)").run(JSON.stringify({ _writer: 'workflow-subagent@w1', _writer_agent_id: 'w1', _writer_src: 'hook' }))
    end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
    expect(ownerOfLane(db, 'w1')).toEqual(['S2'])
    db.prepare("UPDATE session_registry SET workflow_run = 'r1', workflow_restamp = 200 WHERE agent_id = 'w1'").run()
    expect(restampPlacedLanes(db as never)).toBe(1)
    const meta = JSON.parse((db.prepare("SELECT metadata_json AS m FROM nodes WHERE node_id = 'pre1'").get() as { m: string }).m) as Record<string, unknown>
    expect(meta['_writer_run']).toBe('r1')
  })
})

describe('round eight: a briefed leg\'s late stop', () => {
  it('retires the leg at its owner and keeps its return row with the stop\'s own session', async () => {
    const { db, path } = await fresh()
    registerSelf(db as never, 'S1', self, 100)
    registerSubagent(db as never, 'S1', 'l1', 'reviewer', self, 105)
    db.prepare("UPDATE session_registry SET kind = 'subagent', run = 'r1', run_key = 'k1' WHERE agent_id = 'l1'").run()
    end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
    expect(ownerOfLane(db, 'l1')).toEqual(['S2'])
    db.close()
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    let summaryId: string | null = null
    try { summaryId = store.retireHooksLeg({ sessionId: 'S1', agentId: 'l1', laneSessionId: 'S2' } as never, { report: 'the late return of l1', at: 200 }).summaryId } finally { await store.close() }
    const d = new DatabaseSync(path)
    try {
      expect(d.prepare('SELECT session_key FROM nodes WHERE node_id = ?').get(summaryId)).toEqual({ session_key: 'S1' })
      expect(d.prepare("SELECT session_id, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = 'l1'").get()).toEqual({ session_id: 'S2', stopped: 1 })
    } finally { d.close() }
  })
})

describe('round eight: the resumed original\'s line', () => {
  it('names a run that went with its branch even when a second branch moved it on', async () => {
    const { wentWithForkLines } = await import('../src/hooks/session-start.js')
    const { db } = await fresh()
    registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
    end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
    end(db, 'S2', 'resume', 140); branch(db, 'S3', 'S2', 141)
    expect(ownerOfTask(db, 't1')).toBe('S3')
    const lines = wentWithForkLines(db as never, 'S1')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('"r1"')
  })
})

/** S1 launches t-old (run-old); a /clear continues it in S2 (t-old carried);
 *  S1 is resumed elsewhere at 150 (its mark cleared) and launches t-new
 *  (run-new) with its lane A-new. The second outside review's R-9 and R-14. */
async function clearedThenResumed(): Promise<DatabaseSync> {
  const { markStartedAgain } = await import('../src/session-ends.js')
  const { db } = await fresh()
  registerSelf(db as never, 'S1', self, 100)
  launch(db, 't-old', 'run-old', 'S1', 110)
  registerSelf(db as never, 'S2', self, 120)
  recordClearLink(db as never, 'S2', 'S1', { met: null })
  markStartedAgain(db as never, 'S1', 150, 'resume')
  launch(db, 't-new', 'run-new', 'S1', 160); lane(db, 'S1', 'A-new', 'run-new', 161)
  expect(db.prepare("SELECT task_id, session_id, carried_by FROM workflow_launches ORDER BY task_id").all().map((r) => ({ ...r }))).toEqual([
    { task_id: 't-new', session_id: 'S1', carried_by: null }, { task_id: 't-old', session_id: 'S1', carried_by: 'S2' },
  ])
  return db
}
const carrierOf = (db: DatabaseSync, table: 'workflow_launches' | 'session_registry', where: string, id: string): unknown =>
  db.prepare(`SELECT session_id, carried_by FROM ${table} WHERE ${where} = ?`).get(id)

describe('the second outside review: a /clear line\'s readers read what each session holds (R-9, R-14; D966, D969)', () => {
  it('R-9: a /branch of the continuing session takes what it holds (t-old), never the resumed earlier session\'s own work begun after the link', async () => {
    const db = await clearedThenResumed()
    try {
      end(db, 'S2', 'resume', 190)
      const link = branch(db, 'S3', 'S2', 200)
      expect(movedTasks(link)).toEqual(['t-old'])
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-old') as object }).toEqual({ session_id: 'S3', carried_by: null })
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-new') as object }).toEqual({ session_id: 'S1', carried_by: null })
      expect({ ...carrierOf(db, 'session_registry', 'agent_id', 'A-new') as object }).toEqual({ session_id: 'S1', carried_by: null })
    } finally { db.close() }
  })

  it('R-14: each session joins the runs it holds: S2 the carried run-old, the resumed S1 its own run-new', async () => {
    const db = await clearedThenResumed()
    try {
      expect(joinableWorkflowRunsOf(db as never, 'S2')).toEqual(['run-old'])
      expect(joinableWorkflowRunsOf(db as never, 'S1')).toEqual(['run-new'])
    } finally { db.close() }
  })

  it('R-14 in the events\' order (D988): for an event of S1 whose moment came before S2 started (a start replayed after the link), the launch the link carried is still S1\'s to join; for one after, it is not', async () => {
    const db = await clearedThenResumed()
    try {
      expect(joinableWorkflowRunsOf(db as never, 'S1', 115)).toEqual(['run-old', 'run-new'])
      expect(joinableWorkflowRunsOf(db as never, 'S1', 161)).toEqual(['run-new'])
      expect(joinableWorkflowRunsOf(db as never, 'S2', 115)).toEqual(['run-old'])
    } finally { db.close() }
  })

  it('R-14 in the events\' order, two successors (D988): a launch carried by the second /clear is still S1\'s to join for an event before that successor started, though the first successor started before it', async () => {
    const db = await clearedThenResumed()
    try {
      registerSelf(db as never, 'S3', self, 200)
      recordClearLink(db as never, 'S3', 'S1', { met: null })
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-new') as object }).toEqual({ session_id: 'S1', carried_by: 'S3' })
      expect(joinableWorkflowRunsOf(db as never, 'S1', 170)).toEqual(['run-new'])
      expect(joinableWorkflowRunsOf(db as never, 'S1', 210)).toEqual([])
    } finally { db.close() }
  })

  it('R-14, kept on the chain: a waiting lane of the earlier session that stopped before the /clear (never carried) is placed by the continuing session\'s run file', async () => {
    const { placeFromRunFile } = await import('../src/workflow-runs.js')
    const { db } = await fresh()
    try {
      registerSelf(db as never, 'S1', self, 100); launch(db, 't1', 'r1', 'S1', 105)
      registerSubagent(db as never, 'S1', 'w1', 'Explore', self, 106)
      db.prepare("UPDATE session_registry SET workflow_wait = 1, workflow_candidates = '[\"r1\"]', stopped_at = 110 WHERE agent_id = 'w1'").run()
      registerSelf(db as never, 'S2', self, 120)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      expect({ ...carrierOf(db, 'session_registry', 'agent_id', 'w1') as object }).toEqual({ session_id: 'S1', carried_by: null })
      const read = { files: new Map([['r1', { run: 'r1', started: new Set(['w1']), whole: true }]]) } as never
      expect(placeFromRunFile(db as never, 'S2', 200, read)).toBe(1)
      expect(db.prepare("SELECT session_id, workflow_run FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ session_id: 'S1', workflow_run: 'r1' })
    } finally { db.close() }
  })

  it('R-9 part 2: what a fork takes or re-homes goes to the holder of the fork\'s line where the fork\'s conversation has moved on at a /clear, as moveBack writes it', async () => {
    const { moveOpenWork, noteRehomed } = await import('../src/fork-move.js')
    const { db } = await fresh()
    try {
      registerSelf(db as never, 'S1', self, 100)
      launch(db, 't1', 'r1', 'S1', 110); lane(db, 'S1', 'a1', 'r1', 111)
      registerSubagent(db as never, 'S1', 'm1', 'workflow-subagent', self, 112)
      end(db, 'S1', 'resume', 120)
      registerSelf(db as never, 'F', self, 121)
      registerSubagent(db as never, 'F', 'm1', 'workflow-subagent', self, 125)
      // The fork's conversation moved on to F2 (its own row names the holder).
      registerSelf(db as never, 'F2', self, 130)
      recordClearLink(db as never, 'F2', 'F', { met: null })
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'F' AND agent_id = ''").get()).toEqual({ carried_by: 'F2' })
      const moved = moveOpenWork(db as never, 'F', 'S1', 121, 121)
      expect(moved.tasks.map((t) => t.task)).toEqual(['t1'])
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't1') as object }).toEqual({ session_id: 'F', carried_by: 'F2' })
      expect({ ...carrierOf(db, 'session_registry', 'agent_id', 'a1') as object }).toEqual({ session_id: 'F', carried_by: 'F2' })
      // Merged into the fork's own row of the same agent.
      expect(db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = 'm1'").all().map((r) => ({ ...r }))).toEqual([{ session_id: 'F', carried_by: 'F2' }])
      // A launch of the original begun before the fork started, landing late, re-homed.
      recordForkLink(db as never, 'F', { origin: 'S1', kind: 'branch', at: 121, startedAt: 121, start: 'seen', sign: 'test', moved } as ForkLink)
      launch(db, 't-late', 'r2', 'S1', 118)
      noteRehomed(db as never, 'F', 'S1', { task: 't-late' })
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-late') as object }).toEqual({ session_id: 'F', carried_by: 'F2' })
    } finally { db.close() }
  })
})

describe('C F-4: cleared, resumed and cleared again: the readers look in both continuations (D1050, amending D903)', () => {
  // S1 is cleared into one successor, resumed (its own conversation again,
  // D969), starts a workflow subagent, and is cleared again into another,
  // which holds the subagent from then (D966). Each order of the two
  // successors' ids is tried, so a reader that takes one successor (the
  // first row the store's scan returns) misses the lane in one of them.
  const setup = (db: DatabaseSync, first: string, second: string): void => {
    registerSelf(db as never, 'S1', self, 100)
    registerSelf(db as never, first, self, 110)
    recordClearLink(db as never, first, 'S1', { met: null })
    markStartedAgain(db as never, 'S1', 120, 'resume')
    registerSubagent(db as never, 'S1', 'w1', 'workflow-subagent', self, 125)
    db.prepare("UPDATE session_registry SET workflow_wait = 1 WHERE session_id = 'S1' AND agent_id = 'w1'").run()
    registerSelf(db as never, second, self, 130)
    recordClearLink(db as never, second, 'S1', { met: null })
  }
  it('a run\'s history from S1 reads both continuations', async () => {
    const { runConversationFrom } = await import('../src/fork-history-read.js')
    const { db } = await fresh()
    setup(db, 'Sa', 'Sz')
    launch(db, 't1', 'r1', 'S1', 124)
    expect(runConversationFrom(db as never, 'r1', 'S1')).toEqual(['S1', 'Sa', 'Sz'])
  })
  for (const [first, second] of [['Sa', 'Sz'], ['Sz', 'Sa']] as const) {
    it(`restamp: the lane's rows under the second successor (${second}, the first ${first}) take its run once it is placed`, async () => {
      const { restampPlacedLanes, placeFromRunFile } = await import('../src/workflow-runs.js')
      const { db } = await fresh()
      setup(db, first, second)
      expect(db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = 'w1'").get()).toEqual({ session_id: 'S1', carried_by: second })
      db.prepare("INSERT INTO nodes (node_id, tree_id, content, metadata_json, session_key, created_at, updated_at) VALUES ('w1-call', (SELECT MIN(tree_id) FROM trees), 'Tool: Bash', ?, ?, 135, 135)")
        .run(JSON.stringify({ source: 'auto-capture', role: 'assistant', tool_name: 'Bash', _writer: 'workflow-subagent@w1', _writer_agent_id: 'w1', _writer_src: 'hook' }), second)
      launch(db, 't1', 'r1', 'S1', 124)
      expect(placeFromRunFile(db as never, second, 140, { files: new Map([['r1', { run: 'r1', started: new Set(['w1']), whole: true }]]) } as never)).toBe(1)
      restampPlacedLanes(db as never)
      const m = JSON.parse((db.prepare("SELECT metadata_json AS m FROM nodes WHERE node_id = 'w1-call'").get() as { m: string }).m) as Record<string, unknown>
      expect(m['_writer_run']).toBe('r1')
    })
    it(`ownerOf: a late event under S1 naming the lane a /branch of the second successor (${second}) moved reads it at the branch`, async () => {
      const { ownerOf } = await import('../src/fork-owner.js')
      const { db } = await fresh()
      setup(db, first, second)
      end(db, second, 'resume', 150)
      registerSelf(db as never, 'S4', self, 151)
      branch(db, 'S4', second, 151)
      expect(ownerOfLane(db, 'w1')).toEqual(['S4'])
      expect(ownerOf(db as never, { sessionId: 'S1', agentId: 'w1' })).toBe('S4')
    })
  }
})

describe('the third outside review, C F-3: an event-linked /branch takes its origin from the stored holder of the work its event names (D903, D969)', () => {
  it('C F-3: a /branch of the resumed earlier session (its start unseen) links to that session, never to its /clear successor: its own work moves, the successor keeps what the /clear carried', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const db = await clearedThenResumed()
    const path = (db.prepare('PRAGMA database_list').get() as { file: string }).file
    try {
      // The /branch ends S1 with the reason "resume" (its held end bounds the move, moveBoundOf).
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 190)").run(JSON.stringify({ session_id: 'S1', reason: 'resume', hook_event_name: 'SessionEnd' }))
      end(db, 'S1', 'resume', 190)
      db.exec('BEGIN IMMEDIATE')
      const ev = { session_id: 'B', hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'A-new', agent_type: 'workflow-subagent' }
      forkPreStepAtReplay(db as never, path, ev, 200)
      db.exec('COMMIT')
      expect(forkLinkOf(db as never, 'B')).toMatchObject({ kind: 'event', origin: 'S1', followed: true })
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-new') as object }).toEqual({ session_id: 'B', carried_by: null })
      expect(ownerOfLane(db, 'A-new')).toEqual(['B'])
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-old') as object }).toEqual({ session_id: 'S1', carried_by: 'S2' })
    } finally { db.close() }
  })

  it('C F-3, the ordinary case: a /branch of the continuing session whose event names a lane that ended in the earlier session before the /clear links to the holder of that line, the continuing session', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const { db, path } = await fresh()
    try {
      registerSelf(db as never, 'S1', self, 100)
      lane(db, 'S1', 'a-old', 'r0', 105)
      db.prepare("UPDATE session_registry SET stopped_at = 108 WHERE agent_id = 'a-old'").run()
      registerSelf(db as never, 'S2', self, 120)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      launch(db, 't2', 'r2', 'S2', 130)
      expect({ ...carrierOf(db, 'session_registry', 'agent_id', 'a-old') as object }).toEqual({ session_id: 'S1', carried_by: null })
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S2', ?, 190)").run(JSON.stringify({ session_id: 'S2', reason: 'resume', hook_event_name: 'SessionEnd' }))
      end(db, 'S2', 'resume', 190)
      db.exec('BEGIN IMMEDIATE')
      const ev = { session_id: 'B', hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'a-old', agent_type: 'workflow-subagent' }
      forkPreStepAtReplay(db as never, path, ev, 200)
      db.exec('COMMIT')
      expect(forkLinkOf(db as never, 'B')).toMatchObject({ kind: 'event', origin: 'S2' })
      expect(ownerOfTask(db, 't2')).toBe('B')
    } finally { db.close() }
  })

  it('C F-3, the carried row: a /branch of the continuing session whose event names a lane the /clear carried to it links to the carrier, never to the resumed earlier session, whose own new work stays', async () => {
    const { forkPreStepAtReplay } = await import('../src/hooks/fork-event.js')
    const { markStartedAgain } = await import('../src/session-ends.js')
    const { db, path } = await fresh()
    try {
      registerSelf(db as never, 'S1', self, 100)
      launch(db, 't-old', 'run-old', 'S1', 105); lane(db, 'S1', 'A-old', 'run-old', 106)
      registerSelf(db as never, 'S2', self, 120)
      recordClearLink(db as never, 'S2', 'S1', { met: null })
      expect({ ...carrierOf(db, 'session_registry', 'agent_id', 'A-old') as object }).toEqual({ session_id: 'S1', carried_by: 'S2' })
      markStartedAgain(db as never, 'S1', 150, 'resume')
      launch(db, 't-new', 'run-new', 'S1', 160); lane(db, 'S1', 'A-new', 'run-new', 161)
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S2', ?, 190)").run(JSON.stringify({ session_id: 'S2', reason: 'resume', hook_event_name: 'SessionEnd' }))
      end(db, 'S2', 'resume', 190)
      db.exec('BEGIN IMMEDIATE')
      const ev = { session_id: 'B', hook_event_name: 'PostToolUse', tool_name: 'Bash', agent_id: 'A-old', agent_type: 'workflow-subagent' }
      forkPreStepAtReplay(db as never, path, ev, 200)
      db.exec('COMMIT')
      expect(forkLinkOf(db as never, 'B')).toMatchObject({ kind: 'event', origin: 'S2', followed: true })
      expect({ ...carrierOf(db, 'workflow_launches', 'task_id', 't-new') as object }).toEqual({ session_id: 'S1', carried_by: null })
      expect(ownerOfLane(db, 'A-new')).toEqual(['S1'])
    } finally { db.close() }
  })
})
