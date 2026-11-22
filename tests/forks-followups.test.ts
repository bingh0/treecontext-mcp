/**
 * The fork unit's follow-ups after its merge (item 3 of the beta.5 builder
 * brief of 2026-11-22, and the second Neon reading of the merged code):
 * each row reproduces a fault first, on a migrated store, through the
 * product's own functions or entry paths, and holds the fix. Every row
 * with no fork link keeps a control that reads as at f3dd1ca.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { registerSubagentLeg, legOf, type LegRef } from '../src/persistence/leg-registry.js'
import { recordForkLinkMoving, moveRow } from '../src/fork-move.js'
import { markMovedFromLink, movedFromPath, pruneMovedFrom } from '../src/fork-owner.js'
import { forkLinkOf } from '../src/persistence/fork-links.js'
import { existsSync } from 'node:fs'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../src/server/server.js'
import { resolveStagedCapRefusals } from '../src/persistence/cap-refusals.js'
import { capRefusalsOf } from '../src/persistence/leg-registry.js'
import { parseToolResult } from './helpers/mcp-result.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { settleFromStagedEchoes } from '../src/hooks/subagent-stop.js'
import { clearPacketHistoryOf } from '../src/fork-history-read.js'
import { endingOf, lanesOfRun, recordReply, OUTCOME_WITH_SUMMARY } from '../src/subagent-endings.js'
import { legPointerFor } from '../src/hooks/post-tool-use.js'
import { lookupKey } from '../src/key-lookup.js'
import { placeFromRunFile, restampPlacedLanes, type RunFilesRead } from '../src/workflow-runs.js'
import { withMovedHistory } from '../src/fork-history-read.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

async function fresh(): Promise<{ s: FlatStore; path: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-ffollow-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  return { s, path }
}
function onDb<T>(path: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path)
  try { return fn(db) } finally { db.close() }
}
const end = (db: DatabaseSync, session: string, reason: string, at: number): void =>
  actOnSessionEnd(db as never, { sessionId: session, payload: JSON.stringify({ session_id: session, reason, hook_event_name: 'SessionEnd' }), receivedAt: at })
/** A branch linked as the session-start hook links one: what is open then moved (D904). */
const branch = (db: DatabaseSync, fork: string, origin: string, at: number): void => {
  registerSelf(db as never, fork, MAIN, at)
  recordForkLinkMoving(db as never, fork, { origin, kind: 'branch', at, start: 'seen', startedAt: at, sign: 'test' })
}

/** The insert call's PostToolUse echo, staged as the hook stages it under
 *  the session the client sent, with the caller's agent fields. */
function stageInsertEcho(s: FlatStore, session: string, agentId: string, agentType: string, nodeId: string): void {
  const reply = JSON.stringify([{ type: 'text', text: JSON.stringify({ node_id: nodeId, deduplicated: false }, null, 2) }])
  s.store.insertStaging({
    sessionId: session, role: 'assistant', toolName: 'mcp__treecontext__treecontext_insert', timestamp: Date.now() / 1000,
    content: `Tool: mcp__treecontext__treecontext_insert\nInput:\n{}\nOutput:\n${reply}`, agentId, agentType,
  })
}

describe('3(d): the stop\'s settle from staged echoes reads the leg\'s echoes under every session it was moved from', () => {
  const setup = async (fork: boolean): Promise<{ s: FlatStore; path: string; lane: LegRef }> => {
    const { s, path } = await fresh()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      registerSubagent(db as never, 'S1', 'a-builder', 'builder', MAIN, 110)
      registerSubagentLeg(db as never, { sessionId: 'S1', agentId: 'a-builder', role: 'builder' }, { run: 'r1', key: 'login-form', keySrc: 'inferred', checkpointer: 'builder' }, { at: 110 })
    })
    const target = await s.insert('a note under the run\'s key', { metadata: { run: 'r1', key: 'login-form' } })
    // The leg's echo, staged under the original before the /branch.
    stageInsertEcho(s, 'S1', 'a-builder', 'builder', target.nodeId)
    if (fork) onDb(path, (db) => { end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121) })
    return { s, path, lane: { sessionId: fork ? 'S2' : 'S1', agentId: 'a-builder' } }
  }
  it('a leg moved to a branch settles its key from the echo staged under the original', async () => {
    const { s, path, lane } = await setup(true)
    onDb(path, (db) => { expect(legOf(db as never, lane)?.keySrc).toBe('inferred') })
    expect(onDb(path, (db) => settleFromStagedEchoes(db as never, lane))).toBe(1)
    onDb(path, (db) => { expect(legOf(db as never, lane)?.keySrc).toBe('own') })
    await s.close()
  })
  it('control, no fork: the leg settles from its own session\'s echo as before', async () => {
    const { s, path, lane } = await setup(false)
    expect(onDb(path, (db) => settleFromStagedEchoes(db as never, lane))).toBe(1)
    onDb(path, (db) => { expect(legOf(db as never, lane)?.keySrc).toBe('own') })
    await s.close()
  })
})

describe('Neon 11: a merge at the move keeps the fork\'s newer life whole, its client error too', () => {
  it('a live row the fork already held keeps no error of the original\'s settled row', async () => {
    const { s, path } = await fresh()
    await s.close()
    const row = onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      registerSubagent(db as never, 'S1', 'a2', 'workflow-subagent', MAIN, 110)
      db.prepare("UPDATE session_registry SET stopped_at = 115, ended = 'no-stop', client_error = 'rate_limit' WHERE session_id = 'S1' AND agent_id = 'a2'").run()
      registerSelf(db as never, 'S2', MAIN, 121)
      registerSubagent(db as never, 'S2', 'a2', 'workflow-subagent', MAIN, 122)
      expect(moveRow(db as never, 'S1', 'a2', 'S2', 130)).toBe(true)
      return db.prepare("SELECT session_id, stopped_at, ended, client_error FROM session_registry WHERE agent_id = 'a2'").all()
    })
    expect(row).toEqual([{ session_id: 'S2', stopped_at: null, ended: null, client_error: null }])
  })
})

describe('Neon 6 (second reading): a branch\'s /clear packet stops at the branch only where the original\'s own agent went on', () => {
  const put = (db: DatabaseSync, id: string, meta: Record<string, unknown>, at: number): void => {
    db.prepare('INSERT INTO nodes (node_id, tree_id, content, metadata_json, session_key, created_at, updated_at) VALUES (?, (SELECT MIN(tree_id) FROM trees), ?, ?, ?, ?, ?)').run(id, `row ${id}`, JSON.stringify(meta), 'S1', at, at)
  }
  it('a late row of a moved subagent under the original, never resumed, keeps the original\'s history in the packet; a row of its own agent cuts it', async () => {
    const { s, path } = await fresh()
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      end(db, 'S1', 'resume', 120)
      branch(db, 'S2', 'S1', 121)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S3', ?)").run(JSON.stringify('S2'))
      put(db, 'late-sub', { source: 'auto-capture', role: 'assistant', tool_name: 'Bash', _writer: 'workflow-subagent', _writer_agent_id: 's2' }, 122)
      expect(clearPacketHistoryOf(db as never, ['S3', 'S2'])).toEqual({ chain: ['S3', 'S2', 'S1'], cut: null })
      put(db, 'own', {}, 200)
      expect(clearPacketHistoryOf(db as never, ['S3', 'S2'])).toEqual({ chain: ['S3', 'S2'], cut: { origin: 'S1', at: 121 } })
    })
  })
})

describe('Neon 1 (second reading): a late stop under the original of a lane moved to a branch is read as ended with its summary', () => {
  const setup = async (fork: boolean): Promise<{ s: FlatStore; path: string; owner: string }> => {
    const { s, path } = await fresh()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'r1', 'S1', 110)
      registerSubagent(db as never, 'S1', 'a2', 'workflow-subagent', MAIN, 111)
      db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE session_id = 'S1' AND agent_id = 'a2'").run()
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a2' }, { tool: 'StructuredOutput', text: 'late report', cut: null }, 115)).toBe(true)
      if (fork) { end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121) }
    })
    const owner = fork ? 'S2' : 'S1'
    // The stop under the original's id, the lane read at its owner (the
    // stop hook's LaneRef).
    expect(s.retireWorkflowLane({ sessionId: 'S1', agentId: 'a2', ...(fork ? { laneSessionId: 'S2' } : {}) } as never, { report: 'late report', at: 130 })).not.toBeNull()
    return { s, path, owner }
  }
  for (const fork of [true, false]) {
    it(fork ? 'moved to a branch: its ending, the run\'s lane and its held reply' : 'control, no fork: the same, as before forks', async () => {
      const { s, path, owner } = await setup(fork)
      onDb(path, (db) => {
        const summary = (db.prepare("SELECT node_id, session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'").all() as Array<{ node_id: string; session_key: string }>)
        expect(summary.map((r) => r.session_key)).toEqual(['S1'])
        expect(endingOf(db as never, owner, 'a2')?.outcome).toBe(OUTCOME_WITH_SUMMARY)
        const lane = lanesOfRun(db as never, 'r1')
        expect(lane.map((l) => [l.session_id, l.outcome, l.summary])).toEqual([[owner, OUTCOME_WITH_SUMMARY, summary[0]!.node_id]])
        expect(db.prepare("SELECT reply FROM session_registry WHERE agent_id = 'a2'").all()).toEqual([{ reply: null }])
      })
      await s.close()
    })
  }
})

describe('Neon 1 (second reading): a briefed leg moved to a branch, its late stop under the original, has its return found', () => {
  for (const fork of [true, false]) {
    it(fork ? 'the Agent tool\'s pointer, the key lookup and the leg\'s summary read find the return row the stop kept under the original' : 'control, no fork: the same, as before forks', async () => {
      const { s, path } = await fresh()
      onDb(path, (db) => {
        registerSelf(db as never, 'S1', MAIN, 100)
        registerSubagent(db as never, 'S1', 'a-builder', 'builder', MAIN, 110)
        registerSubagentLeg(db as never, { sessionId: 'S1', agentId: 'a-builder', role: 'builder' }, { run: 'r1', key: 'login-form', keySrc: 'own', checkpointer: 'builder' }, { at: 110 })
      })
      await s.writeCheckpoint('the login form: fields done, the submit next', { run: 'r1', key: 'login-form', leg: { sessionId: 'S1', agentId: 'a-builder' } })
      if (fork) onDb(path, (db) => { end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121) })
      const owner = fork ? 'S2' : 'S1'
      const { summaryId } = s.retireHooksLeg({ sessionId: 'S1', agentId: 'a-builder', ...(fork ? { laneSessionId: 'S2' } : {}) } as never, { report: 'the login form is done', at: 130 })
      expect(summaryId).not.toBeNull()
      expect(s.legSummaryOf({ sessionId: owner, agentId: 'a-builder' })).toBe(summaryId)
      const pointer = legPointerFor(path, owner, 'a-builder')
      expect(pointer).toContain(summaryId!)
      const lookup = onDb(path, (db) => lookupKey(db as never, null, { run: 'r1', key: 'login-form', phantomPass: false }))
      expect(lookup.checkpoints.map((c) => c.legReturn.summary?.nodeId ?? null)).toEqual([summaryId])
      await s.close()
    })
  }
})

describe('Neon 3 (second reading): a session\'s moved-from marker stays while work moved from its line is open or its rows wait to be drained', () => {
  const lanes = (db: DatabaseSync, session: string, at: number): void => {
    db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'r1', session, at)
    registerSubagent(db as never, session, 'a2', 'Explore', MAIN, at + 1)
    db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE session_id = ? AND agent_id = 'a2'").run(session)
  }
  it('A: /clear, then /branch: the origin\'s marker stays while the work moved from its /clear line is live', async () => {
    const { s, path } = await fresh()
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S0', MAIN, 100)
      lanes(db, 'S0', 101)
      end(db, 'S0', 'clear', 110)
      registerSelf(db as never, 'S1', MAIN, 111)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
      end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
      markMovedFromLink(path, forkLinkOf(db as never, 'S2'))
      expect(existsSync(movedFromPath(path, 'S1'))).toBe(true)
      // S1 resumed while t1 and a2 are still live at the branch.
      pruneMovedFrom(db as never, path, 'S1')
      expect(existsSync(movedFromPath(path, 'S1'))).toBe(true)
      // Once the moved work has ended, the marker goes.
      db.prepare("UPDATE workflow_launches SET ended_at = 200 WHERE task_id = 't1'").run()
      db.prepare("UPDATE session_registry SET stopped_at = 199 WHERE agent_id = 'a2'").run()
      pruneMovedFrom(db as never, path, 'S1')
      expect(existsSync(movedFromPath(path, 'S1'))).toBe(false)
    })
  })
  it('B: the moved work ended, the origin\'s marker stays while rows staged under it wait for the drain', async () => {
    const { s, path } = await fresh()
    s.store.insertStaging({ sessionId: 'S1', role: 'assistant', toolName: 'Bash', timestamp: 112, content: 'Tool: Bash\nInput:\n{}\nOutput:\nok', agentId: 'a2', agentType: 'Explore' })
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      lanes(db, 'S1', 101)
      end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
      markMovedFromLink(path, forkLinkOf(db as never, 'S2'))
      db.prepare("UPDATE workflow_launches SET ended_at = 200 WHERE task_id = 't1'").run()
      db.prepare("UPDATE session_registry SET stopped_at = 199 WHERE agent_id = 'a2'").run()
      pruneMovedFrom(db as never, path, 'S1')
      expect(existsSync(movedFromPath(path, 'S1'))).toBe(true)
      db.prepare('UPDATE staging SET processed = 1').run()
      pruneMovedFrom(db as never, path, 'S1')
      expect(existsSync(movedFromPath(path, 'S1'))).toBe(false)
    })
  })
})

describe('Neon 8 (second reading): a refusal pending when a /branch moved its caller is confirmed at the caller\'s owner, never dropped', () => {
  /** Two legs of r1 live in S1 (the stamp ambiguous), one over-cap write
   *  through the insert tool: the refusal sits pending on S1's self row. */
  const setup = async (fork: boolean): Promise<{ s: FlatStore; path: string; refusalId: string; owner: string }> => {
    const { s, path } = await fresh()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      for (const role of ['builder', 'reviewer']) {
        registerSubagent(db as never, 'S1', `a-${role}`, role, MAIN, 110)
        registerSubagentLeg(db as never, { sessionId: 'S1', agentId: `a-${role}`, role }, { run: 'r1', key: 'login-form', keySrc: 'inferred', checkpointer: role }, { at: 110 })
      }
    })
    const server = createServer(s, { ccSessionId: 'S1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'n8', version: '0' })
    await server.connect(st)
    await c.connect(ct)
    const r = parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content: `A${'x'.repeat(19_999)}`, metadata: { kind: 'checkpoint', run: 'r1', key: 'login-form' } } }))
    await c.close(); await server.close()
    expect(r['writer_pending']).toBe(true)
    const refusalId = String(r['refusal_id'])
    // The caller's echo, staged under the original before the /branch.
    s.store.insertStaging({
      sessionId: 'S1', role: 'assistant', toolName: 'mcp__treecontext__treecontext_insert', timestamp: 125,
      content: `Tool: mcp__treecontext__treecontext_insert\nInput:\n{}\nOutput:\n${JSON.stringify(r)}`, agentId: 'a-builder', agentType: 'builder',
    })
    if (fork) onDb(path, (db) => { end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121) })
    return { s, path, refusalId, owner: fork ? 'S2' : 'S1' }
  }
  for (const fork of [true, false]) {
    it(fork ? 'the stop\'s read of the staged echoes confirms it on the moved leg' : 'control, no fork: confirmed on the leg in its own session', async () => {
      const { s, path, refusalId, owner } = await setup(fork)
      onDb(path, (db) => {
        expect(resolveStagedCapRefusals(db as never, 'S1')).toBe(1)
        expect(capRefusalsOf(db as never, { sessionId: 'S1', agentId: '' })?.filter((e) => e.id === refusalId) ?? []).toEqual([])
        expect((capRefusalsOf(db as never, { sessionId: owner, agentId: 'a-builder' }) ?? []).map((e) => [e.id, e.src])).toEqual([[refusalId, 'echo']])
      })
      await s.close()
    })
    it(fork ? 'the drain\'s echo heal confirms it on the moved leg' : 'control, no fork: the drain\'s heal as before', async () => {
      const { s, path, refusalId, owner } = await setup(fork)
      const moved = s.store.healCapRefusalFromEcho({ echoSessionId: 'S1', ...(fork ? { laneSessionId: 'S2' } : {}), refusalId, agentId: 'a-builder' } as never)
      expect(moved.moved).toBe(true)
      onDb(path, (db) => {
        expect((capRefusalsOf(db as never, { sessionId: owner, agentId: 'a-builder' }) ?? []).map((e) => [e.id, e.src])).toEqual([[refusalId, 'echo']])
      })
      await s.close()
    })
  }
})

describe('Neon 2 (second reading): a branch\'s placement pass reads only the lanes of the original it may place', () => {
  const launchAt = (db: DatabaseSync, task: string, run: string, session: string, at: number): void => {
    db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run(task, run, session, at)
  }
  const waiting = (db: DatabaseSync, session: string, agent: string, at: number, candidates: string[]): void => {
    registerSubagent(db as never, session, agent, 'workflow-subagent', MAIN, at)
    db.prepare('UPDATE session_registry SET workflow_wait = 1, workflow_candidates = ? WHERE session_id = ? AND agent_id = ?').run(JSON.stringify(candidates), session, agent)
  }
  const reg = (db: DatabaseSync, agent: string): Record<string, unknown> =>
    db.prepare('SELECT session_id, workflow_run, workflow_wait, stopped_at, ended FROM session_registry WHERE agent_id = ?').get(agent) as Record<string, unknown>
  const file = (run: string, started: string[]): RunFilesRead => ({ files: new Map([[run, { run, started: new Set(started), whole: true }]]) as RunFilesRead['files'] })
  it('the resumed original\'s live waiting lane, started after the branch, is never unwaited or settled by the branch\'s pass', async () => {
    const { s, path } = await fresh()
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      launchAt(db, 't1', 'r1', 'S1', 100)
      end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
      db.prepare("UPDATE session_registry SET resumed_at = 150, ended = NULL WHERE session_id = 'S1' AND agent_id = ''").run()
      launchAt(db, 't2', 'w2', 'S1', 160)
      waiting(db, 'S1', 'b1', 161, ['w2'])
      db.prepare("UPDATE workflow_launches SET ended_at = 170 WHERE task_id = 't2'").run()
      placeFromRunFile(db as never, 'S2', 200, file('w2', []))
      expect(reg(db, 'b1')).toMatchObject({ session_id: 'S1', workflow_wait: 1, stopped_at: null, ended: null })
      // control: the original's own pass still rules its lane out, as before.
      placeFromRunFile(db as never, 'S1', 201, file('w2', []))
      expect(reg(db, 'b1')).toMatchObject({ session_id: 'S1', workflow_wait: null })
    })
  })
  it('a waiting lane that stopped before the branch in the original is placed in a run the original launched and finished before it', async () => {
    const { s, path } = await fresh()
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S1', MAIN, 100)
      launchAt(db, 't0', 'r0', 'S1', 100)
      launchAt(db, 't1', 'r1', 'S1', 101)
      waiting(db, 'S1', 'w1', 102, ['r0', 'r1'])
      db.prepare("UPDATE session_registry SET stopped_at = 105 WHERE agent_id = 'w1'").run()
      db.prepare("UPDATE workflow_launches SET ended_at = 110 WHERE task_id = 't0'").run()
      end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
      expect(placeFromRunFile(db as never, 'S2', 200, file('r0', ['w1']))).toBe(1)
      expect(reg(db, 'w1')).toMatchObject({ session_id: 'S1', workflow_run: 'r0', workflow_wait: null })
    })
  })
})

describe('Neon 9 (second reading): a lane moved by a /branch after a /clear has the rows it wrote in the /clear\'s session read and restamped', () => {
  it('the rows under the intermediate session take the lane\'s run once it is placed, and its history holds that session', async () => {
    const { s, path } = await fresh()
    await s.close()
    onDb(path, (db) => {
      registerSelf(db as never, 'S0', MAIN, 100)
      registerSubagent(db as never, 'S0', 'w1', 'Explore', MAIN, 101)
      db.prepare("UPDATE session_registry SET workflow_wait = 1 WHERE agent_id = 'w1'").run()
      end(db, 'S0', 'clear', 110)
      registerSelf(db as never, 'S1', MAIN, 111)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
      db.prepare('INSERT INTO nodes (node_id, tree_id, content, metadata_json, session_key, created_at, updated_at) VALUES (?, (SELECT MIN(tree_id) FROM trees), ?, ?, ?, ?, ?)')
        .run('w1-call', 'Tool: Bash', JSON.stringify({ source: 'auto-capture', role: 'assistant', tool_name: 'Bash', _writer: 'Explore', _writer_agent_id: 'w1' }), 'S1', 115, 115)
      end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121)
      expect(db.prepare("SELECT session_id FROM session_registry WHERE agent_id = 'w1'").all()).toEqual([{ session_id: 'S2' }])
      db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'r1', 'S2', 125)
      expect(placeFromRunFile(db as never, 'S2', 130, { files: new Map([['r1', { run: 'r1', started: new Set(['w1']), whole: true }]]) as RunFilesRead['files'] })).toBe(1)
      restampPlacedLanes(db as never)
      const m = JSON.parse((db.prepare("SELECT metadata_json AS m FROM nodes WHERE node_id = 'w1-call'").get() as { m: string }).m) as Record<string, unknown>
      expect(m['_writer_run']).toBe('r1')
      const [lane] = withMovedHistory(db as never, [{ session_id: 'S2', agent_id: 'w1', sessions: ['S2'] }])
      expect([...lane!.sessions].sort()).toEqual(['S0', 'S1', 'S2'])
    })
  })
})

describe('Neon 8 (second reading): a deduplicated insert echo of a moved named-type workflow subagent reads its caller at the owner', () => {
  for (const fork of [true, false]) {
    it(fork ? 'the echo staged under the original heals from the subagent\'s own lane' : 'control, no fork: as before', async () => {
      const { s, path } = await fresh()
      onDb(path, (db) => {
        registerSelf(db as never, 'S1', MAIN, 100)
        db.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'r1', 'S1', 110)
        registerSubagent(db as never, 'S1', 'a2', 'Explore', MAIN, 111)
        db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE agent_id = 'a2'").run()
      })
      const row = await s.insert('a note of the explorer', { metadata: { session_id: 'S1', _writer: 'Explore@a2', _writer_agent_id: 'a2', _writer_src: 'hook', _writer_run: 'r1' } })
      if (fork) onDb(path, (db) => { end(db, 'S1', 'resume', 120); branch(db, 'S2', 'S1', 121) })
      const outcome = s.store.healCuratedSessionIdentity({
        nodeId: row.nodeId, echoSessionId: 'S1', ...(fork ? { laneSessionId: 'S2' } : {}), echoTs: Date.now() / 1000, deduplicated: true, agentId: 'a2', agentType: 'Explore',
      } as never)
      expect(outcome).not.toBe('other-lane')
      await s.close()
    })
  }
})
