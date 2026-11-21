/**
 * The journal when its store cannot be written (D563, D564, D565, D588),
 * beside the charter's scenarios (journal-workflow-continuity, unit 9):
 * what tells an outage from a busy store, what an outage drops and how the
 * line says so, what the next session is told, each outage kept apart, the
 * session's mark let go, and the store making room. The client's events are
 * the recordings' (2.1.328), fired through the real hooks; the condition is
 * made by the test as the comment of each says.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { probeWrite, storeWriteRefusal } from '../src/hooks/door-wait.js'
import { DOOR_EVENT_KIND, DOOR_REPLAY_REPORT_KEY, heldEventOfLine, markSessionWaiting, readPendingLines } from '../src/persistence/held-events.js'
import { noteOutage, downDuring, LATE_RUN_KEY_PREFIX } from '../src/persistence/outage.js'
import { UNAVAILABLE_RESULT_LINE } from '../src/hooks/workflow-result.js'
import { mcpOver, parseTool } from './journal/world.js'
import { runHook } from './journal/capture-harness.js'
import {
  openWorkflow, fire, lockWrites, unlock, drain, wiredLines, contextOf, rowsOf, runCalls, tombstonesOf, autoEntries,
  type WorkflowOutageWorld,
} from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })

const LONG = 180_000

/** The session's events kept waiting beside the store, with why. */
const waiting = (w: WorkflowOutageWorld): Array<{ hook: string; outage: string | undefined }> =>
  readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND).map((e) => ({ hook: e.door!.hook, outage: e.door!.outage }))

/** A workflow session's start, its prompt and its first calls, written:
 *  the store exists and holds the session. */
async function started(w: WorkflowOutageWorld, subagents: number): Promise<number> {
  const wo = await openWorkflow(w, subagents)
  const pre = wiredLines(wo, 0, wo.outageFrom)
  fire(w, pre.slice(0, 2))
  return pre[2]!
}

describe('what tells an outage from a store that takes writes (D564: "locked or unreadable")', () => {
  it('a store that takes a write is no outage', async () => {
    const w = world()
    await started(w, 1)
    expect(storeWriteRefusal(w.dbPath!, Date.now() + 2000)).toBeNull()
  }, LONG)

  it('a store another process holds the write lock of is an outage, its refusal SQLite\'s "locked"', async () => {
    const w = world()
    await started(w, 1)
    await lockWrites(w)
    expect(storeWriteRefusal(w.dbPath!, Date.now() + 300)).toMatch(/locked/i)
    await unlock(w)
    expect(storeWriteRefusal(w.dbPath!, Date.now() + 300)).toBeNull()
  }, LONG)

  it('a store whose file is read-only (chmod 0444) is an outage, though a write lock is still granted on it', async () => {
    const w = world()
    await started(w, 1)
    chmodSync(w.dbPath!, 0o444)
    defers.push(() => chmodSync(w.dbPath!, 0o600))
    // the lock alone is granted: what refuses is the write
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.exec('BEGIN IMMEDIATE'); raw.exec('ROLLBACK') } finally { raw.close() }
    expect(storeWriteRefusal(w.dbPath!, Date.now() + 300)).toMatch(/readonly/i)
  }, LONG)

  it('a store that cannot be opened (chmod 000) is an outage', async () => {
    const w = world()
    await started(w, 1)
    chmodSync(w.dbPath!, 0o000)
    defers.push(() => chmodSync(w.dbPath!, 0o600))
    expect(storeWriteRefusal(w.dbPath!, Date.now() + 300)).toMatch(/unable to open database file/i)
  }, LONG)

  it('a full store (its page count at its limit) is an outage, its refusal SQLite\'s "full"', async () => {
    const w = world()
    await started(w, 1)
    // The limit is a connection's (PRAGMA max_page_count is not kept in the
    // file), so this is the probe's write on a connection that has it: a
    // hook process cannot be handed it, and no test here fills a disk.
    const db = new DatabaseSync(w.dbPath!)
    try {
      const pages = Number((db.prepare('PRAGMA page_count').get() as { page_count: number }).page_count)
      db.exec(`PRAGMA max_page_count = ${pages}`)
      expect(probeWrite(db)).toMatch(/full/i)
      // and nothing was kept of the probe
      expect(db.prepare("SELECT 1 FROM store_config WHERE key = 'treecontext_write_probe'").all()).toEqual([])
    } finally { db.close() }
  }, LONG)

  for (const [what, make, refusal] of [
    ['locked by a second process', async (w: WorkflowOutageWorld) => { await lockWrites(w) }, /locked/i],
    ['read-only (chmod 0444)', (w: WorkflowOutageWorld) => { chmodSync(w.dbPath!, 0o444); defers.push(() => chmodSync(w.dbPath!, 0o600)) }, /readonly/i],
    ['unopenable (chmod 000)', (w: WorkflowOutageWorld) => { chmodSync(w.dbPath!, 0o000); defers.push(() => chmodSync(w.dbPath!, 0o600)) }, /unable to open/i],
  ] as const) {
    it(`through a hook: the main agent's call met by a store ${what} waits whole beside it, marked with the outage, and is not staged`, async () => {
      const w = world()
      const line = await started(w, 1)
      const staged = Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
      await make(w)
      const [f] = fire(w, [line])
      expect(f!.event).toBe('PostToolUse')
      await unlock(w)
      chmodSync(w.dbPath!, 0o600)
      expect(waiting(w)).toEqual([{ hook: 'post-tool-use', outage: expect.stringMatching(refusal) }])
      expect(Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged)
    }, LONG)
  }
})

describe('a named-type subagent\'s start and stop wait out an outage like a default subagent\'s, and nothing is lost (2.1.328 workflow-named-agent-type; the owner\'s ruling of 2026-11-20 over choice 6)', () => {
  it('locked from the first SubagentStart (line 12) to line 24, then drained, then the result', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    expect(wo.file).toBe('workflow-named-agent-type.ndjson')
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const held = fire(w, wiredLines(wo, 12, 25))
    await unlock(w)
    const first = wo.agents[0]!
    const types = new Set(wo.events.slice(12, 25).filter((e) => e['agent_id'] === first).map((e) => e['agent_type']))
    expect([...types].filter((t) => t !== undefined && t !== 'workflow-subagent')).not.toEqual([])
    // the first reviewer's start met the store first: it waits whole, as
    // its later events do, beside the store; no gap, nothing printed to it
    const startLine = wiredLines(wo, 12, 25).find((l) => wo.events[l]!['hook_event_name'] === 'SubagentStart' && wo.events[l]!['agent_id'] === first)!
    expect(held[wiredLines(wo, 12, 25).indexOf(startLine)]!.stdout.trim()).toBe('')
    expect(waiting(w).filter((e) => e.hook === 'subagent-start').length).toBeGreaterThanOrEqual(1)
    expect(waiting(w).every((e) => e.outage !== undefined)).toBe(true)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const [result] = fire(w, [wo.resultLine])
    expect(wo.resultLine).toBe(25)
    const gaps = rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.hook') AS hook FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")
    expect(gaps).toEqual([])
    // replayed at its moment: registered, its lane in the store
    expect(rowsOf(w.dbPath!, 'SELECT agent_type FROM session_registry WHERE agent_id = ?', first).map((r) => r['agent_type'])).toEqual([wo.events[startLine]!['agent_type']])
    const line = contextOf(result!.stdout)!
    expect(line).toContain('during the run; nothing was lost.')
    expect(line).not.toContain('may be short')
    const client = await mcpOver(w)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: wo.run } }))['run_read'] as Record<string, { lost: number; says: string }>
    expect(read['journal_down']!.lost).toBe(0)
  }, LONG)

  it('a named-type stop met first by the outage (line 20) waits whole and lands at the drain; a stop naming no agent type (the client\'s own internal agent, D263) is never probed and is not held', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 20))
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const first = wo.agents[0]!
    expect(wo.events[20]!['hook_event_name']).toBe('SubagentStop')
    expect(wo.events[20]!['agent_id']).toBe(first)
    await lockWrites(w)
    // The untyped stop first: no event of its session waits yet, and it is
    // not probed, so it meets the store at its own moment and is not held.
    const internal = runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'internal-agent-1', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(internal.status).toBe(0)
    expect(waiting(w)).toEqual([])
    // The reviewer's stop: probed, refused, held whole with the outage.
    fire(w, [20])
    expect(waiting(w)).toEqual([{ hook: 'subagent-stop', outage: expect.stringMatching(/locked/i) }])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Replayed: the reviewer's stop is recorded, nothing of it a gap.
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at IS NOT NULL AS s FROM session_registry WHERE agent_id = ?', first)).toEqual([{ s: 1 }])
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' AND json_extract(metadata_json, '$.agent_id') = ?", first)).toEqual([])
  }, LONG)

  /** What an untyped stop came to: held or not, then its rows once drained. */
  const untypedOutcome = (w: WorkflowOutageWorld, agent: string): Record<string, unknown> => ({
    rows: rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$._writer') AS writer FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY rowid", agent),
    gaps: rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$.hook') AS hook FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' AND json_extract(metadata_json, '$.agent_id') = ?", agent),
  })
  const sessionOfAgent = (w: WorkflowOutageWorld, agent: string): string => String(rowsOf(w.dbPath!, 'SELECT session_id AS s FROM session_registry WHERE agent_id = ?', agent)[0]!['s'])

  it('D263: a stop naming no agent type, in the recorded workflow\'s own session, under a lock no event of the session met yet: not held, and it comes to what it came to before every subagent waited out an outage', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 20))
    const session = sessionOfAgent(w, wo.agents[0]!)
    await lockWrites(w)
    const internal = runHook(w, 'subagent-stop', { session_id: session, hook_event_name: 'SubagentStop', agent_id: 'internal-agent-2', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(internal.status).toBe(0)
    expect(waiting(w)).toEqual([])
    await unlock(w)
    await drain(w.dbPath!)
    // As at 5d82e1c, before every subagent waited out an outage: its staging
    // write meets the lock past its budget and the stop is a gap, nothing held.
    expect(untypedOutcome(w, 'internal-agent-2')).toEqual({ rows: [], gaps: [{ hook: 'subagent-stop' }] })
  }, LONG)

  it('D263: a stop naming no agent type, in the session of a named start held by the outage, is held behind it and drains after it, in order', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    fire(w, [12])
    expect(waiting(w)).toEqual([{ hook: 'subagent-start', outage: expect.stringMatching(/locked/i) }])
    const session = String(readPendingLines(w.dbPath!).map(heldEventOfLine)[0]!.sessionId)
    runHook(w, 'subagent-stop', { session_id: session, hook_event_name: 'SubagentStop', agent_id: 'internal-agent-3', stop_hook_active: false, last_assistant_message: 'the client\'s own agent' })
    expect(waiting(w).map((e) => e.hook)).toEqual(['subagent-start', 'subagent-stop'])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const order = rowsOf(w.dbPath!, `SELECT json_extract(payload, '$.agent_id') AS agent FROM held_events WHERE kind = ? AND session_id = ? ORDER BY id`, DOOR_EVENT_KIND, session).map((r) => r['agent'])
    expect(order).toEqual([wo.agents[0], 'internal-agent-3'])
    // Replayed after the start it waited behind: the internal agent's report, no gap.
    expect(untypedOutcome(w, 'internal-agent-3')).toEqual({ rows: [{ kind: 'internal-summary', writer: 'claude-code' }], gaps: [] })
  }, LONG)
})

describe('after an outage', () => {
  /** workflow-1-subagent-1-call with the store locked from the subagent's
   *  start to its stop. */
  async function outage(w: WorkflowOutageWorld): Promise<NonNullable<WorkflowOutageWorld['wo']>> {
    const wo = await openWorkflow(w, 1)
    fire(w, wiredLines(wo, 0, wo.outageFrom))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom, wo.resultLine))
    await unlock(w)
    return wo
  }

  it('the next session is told nothing of an upgrade, and the upgrade\'s report holds nothing', async () => {
    const w = world()
    const wo = await outage(w)
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', DOOR_REPLAY_REPORT_KEY)).toEqual([])
    const start = wo.events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const [next] = fire(w, [start], { sessionId: `${String(wo.events[start]!['session_id'])}-next` })
    expect(next!.stdout).toContain('journals into store')
    expect(next!.stdout).not.toMatch(/upgrade/i)
  }, LONG)

  it('once drained, the session\'s next event is written straight to the store: nothing of it waits', async () => {
    const w = world()
    const wo = await outage(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const staged = Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])
    // the main agent's stop after the result, as the client sent it
    const lastStop = wo.events.map((e, i) => (e['hook_event_name'] === 'Stop' ? i : -1)).filter((i) => i > wo.resultLine)[0]!
    fire(w, [lastStop])
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(Number(rowsOf(w.dbPath!, 'SELECT COUNT(*) AS n FROM staging')[0]!['n'])).toBe(staged + 1)
  }, LONG)

  it('a result that arrives once the lock is gone but before the drain is told the journal is unavailable, and the next session is told the run was completed late', async () => {
    const w = world()
    const wo = await outage(w)
    const [result] = fire(w, [wo.resultLine])
    expect(contextOf(result!.stdout)).toBe(UNAVAILABLE_RESULT_LINE)
    await drain(w.dbPath!)
    const start = wo.events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const [next] = fire(w, [start], { sessionId: `${String(wo.events[start]!['session_id'])}-next` })
    const packet = contextOf(next!.stdout) ?? ''
    expect(packet).toContain(`The record of workflow run "${wo.run}" was completed late: its result arrived at `)
    // said once: the mark went with the packet that carried it
    expect(rowsOf(w.dbPath!, 'SELECT key FROM store_config WHERE key = ?', `${LATE_RUN_KEY_PREFIX}${wo.run}`)).toEqual([])
  }, LONG)

  it('a result replayed after waiting for an upgrade, not an outage, marks no run late', async () => {
    const w = world()
    const wo = await openWorkflow(w, 1)
    fire(w, wiredLines(wo, 0, wo.resultLine))
    await drain(w.dbPath!)
    // an event of the session waits for this build's door (the upgrade's
    // window's mark, no outage): the result waits behind it
    markSessionWaiting(w.dbPath!, String(wo.events[wo.resultLine]!['session_id']))
    fire(w, [wo.resultLine])
    expect(waiting(w)).toEqual([{ hook: 'user-prompt-submit', outage: undefined }])
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)[0]!['ended_at']).not.toBeNull()
    expect(rowsOf(w.dbPath!, 'SELECT key FROM store_config WHERE key = ?', `${LATE_RUN_KEY_PREFIX}${wo.run}`)).toEqual([])
  }, LONG)
})

describe('each outage is its own, and counts only inside the run (persistence/outage.ts)', () => {
  const h = (hh: number, mm: number): number => Date.UTC(2026, 10, 19, hh, mm) / 1000
  function store(): DatabaseSync {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT)')
    return db
  }

  it('outages at 09:00 and 11:00 say nothing of a run from 10:00 to 10:30', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(9, 0), to: h(9, 10), lost: 2 })
    noteOutage(db as never, 's', '2', { from: h(11, 0), to: h(11, 10), held: 3 })
    expect(downDuring(db as never, ['s'], h(10, 0), h(10, 30))).toBeNull()
  })

  it('an outage that began before the run counts only its time inside the run', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(9, 50), to: h(10, 10), lost: 1 })
    expect(downDuring(db as never, ['s'], h(10, 0), h(10, 30))).toEqual({ seconds: 600, lost: 1 })
  })

  it('two outages inside one run are summed, not spanned', () => {
    const db = store()
    noteOutage(db as never, 's', '1', { from: h(10, 0), to: h(10, 5) })
    noteOutage(db as never, 's', '2', { from: h(10, 20), to: h(10, 25) })
    expect(downDuring(db as never, ['s'], h(9, 0), h(11, 0))).toEqual({ seconds: 600, lost: 0 })
  })
})

describe('the store making room under its byte budget takes a finished run\'s calls, never an open run\'s (D579)', () => {
  it('a run with no result yet keeps its calls under byte pressure, and gives them up under the count of entries (D645)', async () => {
    const w = world()
    const wo = await openWorkflow(w, 1)
    // the session up to the subagent's stop: the run is open
    fire(w, wiredLines(wo, 0, wo.resultLine))
    await drain(w.dbPath!)
    expect(rowsOf(w.dbPath!, 'SELECT ended_at FROM workflow_launches WHERE run = ?', wo.run)[0]!['ended_at']).toBeNull()
    const calls = runCalls(w, wo.run)
    expect(calls.length).toBeGreaterThan(0)
    const total = Number(rowsOf(w.dbPath!, 'SELECT SUM(LENGTH(CAST(content AS BLOB))) AS b FROM nodes')[0]!['b'])
    const sweep = async (opts: Record<string, number>): Promise<void> => {
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, ...opts })
      try { s.retentionSweep() } finally { await s.close() }
    }
    await sweep({ maxStoreBytes: total - 1 })
    expect(tombstonesOf(w, wo.run)).toEqual([])
    expect(runCalls(w, wo.run).map((c) => c.node_id)).toEqual(calls.map((c) => c.node_id))
    await sweep({ maxAutoEntries: autoEntries(w) - 1 })
    expect(tombstonesOf(w, wo.run)).toHaveLength(1)
    expect(existsSync(tombstonesOf(w, wo.run)[0]!.path)).toBe(true)
    expect(runCalls(w, wo.run)).toEqual([])
  }, LONG)
})

