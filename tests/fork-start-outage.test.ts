/**
 * A fork's start waits behind its origin's waiting events (C F-1 with C F-2,
 * C F-10, N F-1, N F-7, N F-10 of the outside reviews of area F; D904, D889's
 * restatement under D905, D1040). A /branch (or a copy) typed while the
 * journal is still catching up after an outage reads the origin its
 * transcript names (no store read) and waits behind that origin's waiting
 * events as a /clear start waits behind its predecessor's: kept whole while
 * the origin is part of an outage, its door part waiting otherwise, and
 * replayed in their family's order, so its link moves what the origin's
 * conversation holds by the time the fork started.
 *
 * Every case is driven through the REAL hook processes: the recorded
 * workflow (2.1.328, two subagents), a real write lock held by another
 * process (tests/helpers/store-write-locker.cjs), the real session-start and
 * session-end hooks for the /clear and the /branch (the client's sequence of
 * 2.1.330 terminal-branch-*: the original's SessionEnd "resume", then the
 * branch's SessionStart "fork" under the same prompt id, its transcript
 * already holding the provenance row), and the real drain.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { readPendingLines, heldEventOfLine } from '../src/persistence/held-events.js'
import { SCHEMA_HEAD } from '../src/persistence/schema-head.js'
import { runHook, type HookRun } from './journal/capture-harness.js'
import { openWorkflow, fire, lockWrites, unlock, drain, wiredLines, rowsOf, summariesNow, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })
const LONG = 180_000

type Wo = NonNullable<WorkflowOutageWorld['wo']>
const lastStartOf = (wo: Wo): number => wo.events.reduce((m, e, i) => (e['hook_event_name'] === 'SubagentStart' ? i : m), -1)
const firstSession = (w: WorkflowOutageWorld): string => String(rowsOf(w.dbPath!, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY started_at LIMIT 1")[0]!['session_id'])
/** The session-start lines waiting beside the store: session, shape, origin named. */
const startsWaiting = (w: WorkflowOutageWorld): Array<[string, string | undefined, unknown]> =>
  readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.door?.hook === 'session-start')
    .map((e) => [e.sessionId, e.door?.shape, e.door?.extra?.['origin'] ?? null])
const forkLink = (w: WorkflowOutageWorld, s: string): { kind: string; origin: string | null; moved?: { tasks: unknown[]; lanes: unknown[] } } | null => {
  const r = rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_fork:${s}`)[0]
  return r === undefined ? null : JSON.parse(String(r['value'])) as never
}
const systemOf = (r: HookRun): string => (JSON.parse(r.stdout.trim().split('\n').at(-1)!) as { systemMessage?: string }).systemMessage ?? ''

/** A /branch (via "branch") or a copy (via "fork") of `from` to `to`, as the
 *  client sends it: the original's end "resume" (a branch only), then the
 *  fork's start under the same prompt id, its transcript naming `from`. A
 *  transcript of no row (`via` null) names no origin, and no end shares its
 *  prompt id. */
function forkOf(w: WorkflowOutageWorld, from: string, to: string, prompt: string, via: 'branch' | 'fork' | null = 'branch'): HookRun {
  const transcript = join(w.proj!, `${to}.jsonl`)
  writeFileSync(transcript, via === null ? '' : JSON.stringify({ type: 'derived-from', v: 1, sessionId: to, sessions: [{ type: 'claude_code_session', id: from, via }] }) + '\n')
  if (via === 'branch') runHook(w, 'session-end' as never, { session_id: from, hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: prompt })
  return runHook(w, 'session-start', { session_id: to, hook_event_name: 'SessionStart', source: 'fork', transcript_path: transcript, prompt_id: prompt })
}

/** The run's own record: the launch, its two lanes, its summaries. */
function runState(w: WorkflowOutageWorld, name: (s: unknown) => unknown) {
  const wo = w.wo!
  return {
    launch: rowsOf(w.dbPath!, 'SELECT session_id, carried_by, ended_at FROM workflow_launches WHERE task_id = ?', wo.task)
      .map((r) => ({ session: name(r['session_id']), carried: name(r['carried_by']), ended: r['ended_at'] !== null })),
    lanes: rowsOf(w.dbPath!, "SELECT session_id, carried_by, stopped_at, workflow_run FROM session_registry WHERE agent_id != '' ORDER BY agent_id")
      .map((r) => ({ session: name(r['session_id']), carried: name(r['carried_by']), stopped: r['stopped_at'] !== null, run: r['workflow_run'] })),
    summaries: summariesNow(w).map((x) => x.agent).sort(),
  }
}

/** A /clear of a (to b) held by an outage, the lock let go, then a fork of b
 *  (to c) before the drain; workHeld: the outage met the launch itself (the
 *  launch and its subagents' starts wait too, F-2's shape). */
async function forkOfHeldClear(w: WorkflowOutageWorld, via: 'branch' | 'fork' | null, workHeld = false) {
  const wo = await openWorkflow(w, 2)
  const lastStart = lastStartOf(wo)
  if (workHeld) {
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
  } else {
    fire(w, wiredLines(wo, 0, lastStart + 1))
    await lockWrites(w)
  }
  const a = firstSession(w)
  const b = `${a}-after-clear`
  runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
  expect(startsWaiting(w)).toEqual([[b, 'whole', null]])
  await unlock(w)
  const c = `${a}-fork`
  const start = forkOf(w, b, c, 'P-fork', via)
  return { wo, a, b, c, start, lastStart, name: (s: unknown) => (s === a ? 'a' : s === b ? 'b' : s === c ? 'c' : s) }
}

describe('a fork\'s start waits behind its origin\'s waiting events (C F-1, D904, D1040)', () => {
  it('C F-1: an outage at the /clear, the lock let go, a /branch of the /clear successor before the drain: the branch\'s start waits whole and is told it is written late; replayed after its origin\'s start, its link takes the run and both lanes, and the run\'s stops and result land in the branch', async () => {
    const w = world()
    const r = await forkOfHeldClear(w, 'branch')
    expect(startsWaiting(w)).toEqual([[r.b, 'whole', null], [r.c, 'whole', r.b]])
    expect(systemOf(r.start)).toContain('the start waits beside the store and is written once it takes writes again')
    expect(forkLink(w, r.c)).toBeNull()
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const link = forkLink(w, r.c)!
    expect([link.kind, link.origin]).toEqual(['branch', r.b])
    expect(link.moved?.tasks).toHaveLength(1)
    expect(link.moved?.lanes).toHaveLength(2)
    fire(w, wiredLines(r.wo, r.lastStart + 1, r.wo.resultLine + 1), { sessionId: r.c })
    await drain(w.dbPath!)
    const after = runState(w, r.name)
    expect(after.summaries).toEqual([...r.wo.agents].sort())
    expect(after.launch).toEqual([{ session: 'c', carried: null, ended: true }])
    for (const l of after.lanes) expect([l.session, l.stopped]).toEqual(['c', true])
  }, LONG)

  it('C F-2 shape: the outage meets the launch, the /clear start waits behind it, the lock lets go, the /clear successor is branched before the drain: the run reaches the branch and closes there', async () => {
    const w = world()
    const r = await forkOfHeldClear(w, 'branch', true)
    expect(startsWaiting(w)).toEqual([[r.b, 'whole', null], [r.c, 'whole', r.b]])
    await drain(w.dbPath!)
    expect(forkLink(w, r.c)!.moved?.tasks).toHaveLength(1)
    fire(w, wiredLines(r.wo, r.lastStart + 1, r.wo.resultLine + 1), { sessionId: r.c })
    await drain(w.dbPath!)
    const after = runState(w, r.name)
    expect(after.summaries).toEqual([...r.wo.agents].sort())
    expect(after.launch).toEqual([{ session: 'c', carried: null, ended: true }])
  }, LONG)

  it('a copy (/fork, --fork-session) of the held /clear successor waits behind it for order too, and takes nothing: the run stays with the session the /clear carried it to', async () => {
    const w = world()
    const r = await forkOfHeldClear(w, 'fork')
    expect(startsWaiting(w)).toEqual([[r.b, 'whole', null], [r.c, 'whole', r.b]])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const link = forkLink(w, r.c)!
    expect([link.kind, link.origin]).toEqual(['copy', r.b])
    expect(link.moved?.tasks ?? []).toEqual([])
    expect(runState(w, r.name).launch).toEqual([{ session: 'a', carried: 'b', ended: false }])
  }, LONG)

  it('a fork whose transcript names no origin behaves as before: its start does not wait, and it is linked at once as one whose origin is not known', async () => {
    const w = world()
    const r = await forkOfHeldClear(w, null)
    expect(startsWaiting(w)).toEqual([[r.b, 'whole', null]])
    expect(forkLink(w, r.c)?.kind).toBe('unknown')
    await drain(w.dbPath!)
    expect(runState(w, r.name).launch).toEqual([{ session: 'a', carried: 'b', ended: false }])
  }, LONG)

  it('C F-10: a subagent\'s start kept ahead of its launch by the outage, the lock let go, a /branch before the drain: the branch waits, the pair replays in the original, the link takes both, and the run\'s later events place both lanes in its run and close it in the branch', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = lastStartOf(wo)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    const a = firstSession(w)
    await lockWrites(w)
    // The two hooks met the fresh lock at once and the start kept its event
    // first: in the ledger the first SubagentStart is ahead of the launch.
    const held = wiredLines(wo, wo.outageFrom - 1, lastStart + 1)
    const firstStart = held.find((l) => wo.events[l]!['hook_event_name'] === 'SubagentStart')!
    fire(w, [firstStart, ...held.filter((l) => l !== firstStart)])
    const order = readPendingLines(w.dbPath!).map(heldEventOfLine).map((e) => (JSON.parse(e.payload) as Record<string, unknown>)['hook_event_name'])
    expect(order.indexOf('SubagentStart')).toBeLessThan(order.indexOf('PostToolUse'))
    await unlock(w)
    const c = `${a}-branch`
    forkOf(w, a, c, 'P-branch')
    expect(startsWaiting(w).map((s) => s[0])).toEqual([c])
    await drain(w.dbPath!)
    const name = (s: unknown) => (s === a ? 'a' : s === c ? 'c' : s)
    const before = runState(w, name)
    expect(before.launch).toEqual([{ session: 'c', carried: null, ended: false }])
    for (const l of before.lanes) expect(l.session).toBe('c')
    fire(w, wiredLines(wo, lastStart + 1, wo.resultLine + 1), { sessionId: c })
    await drain(w.dbPath!)
    const after = runState(w, name)
    expect(after.summaries).toEqual([...wo.agents].sort())
    expect(after.launch).toEqual([{ session: 'c', carried: null, ended: true }])
    for (const l of after.lanes) expect([l.session, l.stopped, l.run]).toEqual(['c', true, wo.run])
  }, LONG)

  it('N F-7: the outage at the launch, the store back, a /branch, a /clear in the branch and a resume of the branch before the drain: the run is the branch\'s /clear successor\'s and closes there with both summaries', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = lastStartOf(wo)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
    await unlock(w)
    const a = firstSession(w)
    const c = `${a}-branch`
    const d = `${a}-branch-cleared`
    forkOf(w, a, c, 'P-branch')
    // A /clear in the branch (its beacon names c), then c resumed elsewhere.
    runHook(w, 'session-end' as never, { session_id: c, hook_event_name: 'SessionEnd', reason: 'clear' })
    runHook(w, 'session-start', { session_id: d, hook_event_name: 'SessionStart', source: 'clear' })
    runHook(w, 'session-start', { session_id: c, hook_event_name: 'SessionStart', source: 'resume' })
    expect(startsWaiting(w).map((s) => s[0])).toEqual([c, d, c])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const name = (s: unknown) => (s === a ? 'a' : s === c ? 'c' : s === d ? 'd' : s)
    expect(runState(w, name).launch).toEqual([{ session: 'c', carried: 'd', ended: false }])
    fire(w, wiredLines(wo, lastStart + 1, wo.resultLine + 1), { sessionId: d })
    await drain(w.dbPath!)
    const after = runState(w, name)
    expect(after.launch[0]!.ended).toBe(true)
    expect(after.summaries).toEqual([...wo.agents].sort())
    for (const l of after.lanes) expect([l.carried, l.stopped]).toEqual(['d', true])
  }, LONG)

  it('N F-10: the outage holds the whole run (its stops too), the store back, two /branches before the drain: each start waits behind the one before, the stops land in the original, and the result closes the run in the last branch', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, wo.resultLine))
    await unlock(w)
    const a = firstSession(w)
    const c = `${a}-b1`
    const e = `${a}-b2`
    forkOf(w, a, c, 'P-1')
    forkOf(w, c, e, 'P-2')
    expect(startsWaiting(w)).toEqual([[c, 'whole', a], [e, 'whole', c]])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    fire(w, wiredLines(wo, wo.resultLine, wo.resultLine + 1), { sessionId: e })
    await drain(w.dbPath!)
    const after = runState(w, (s) => (s === a ? 'a' : s === c ? 'c' : s === e ? 'e' : s))
    expect(after.summaries).toEqual([...wo.agents].sort())
    expect(after.launch).toEqual([{ session: 'e', carried: null, ended: true }])
    for (const l of after.lanes) expect(l.stopped).toBe(true)
  }, LONG)

  it('N F-1: a fork start held whole behind a put-back origin line: while the origin\'s earlier line fails in a tick, the fork\'s start is not replayed ahead of it; once it lands, the link takes the run', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = lastStartOf(wo)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
    const a = firstSession(w)
    const c = `${a}-branch`
    // The outage is still on at the /branch: the fork's start is kept whole.
    forkOf(w, a, c, 'P-branch')
    expect(startsWaiting(w)).toEqual([[c, 'whole', a]])
    await unlock(w)
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    // The origin's lines fail this tick on their own (a write the hook code
    // met failing), not the store: the rest of the ledger goes on.
    store.store.database.exec(`CREATE TRIGGER no_a BEFORE INSERT ON held_events WHEN NEW.session_id = '${a}' BEGIN SELECT RAISE(ABORT, 'the origin fails this tick'); END`)
    await loop.ingestBatch()
    expect(forkLink(w, c)).toBeNull()
    store.store.database.exec('DROP TRIGGER no_a')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(forkLink(w, c)!.moved?.tasks).toHaveLength(1)
    fire(w, wiredLines(wo, lastStart + 1, wo.resultLine + 1), { sessionId: c })
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(runState(w, (s) => (s === a ? 'a' : s === c ? 'c' : s)).summaries).toEqual([...wo.agents].sort())
  }, LONG)

  /* Property 3 (review note N1): only a fork start reads its transcript for an origin. */
  it('a resume of a branch does not wait behind its origin\'s waiting events: its transcript names the origin, but the start is not a fork\'s, so it registers at once and nothing waits', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = lastStartOf(wo)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
    await unlock(w)
    const a = firstSession(w)
    expect(readPendingLines(w.dbPath!).length).toBeGreaterThan(0)
    const c = `${a}-branch`
    const transcript = join(w.proj!, `${c}.jsonl`)
    writeFileSync(transcript, JSON.stringify({ type: 'derived-from', v: 1, sessionId: c, sessions: [{ type: 'claude_code_session', id: a, via: 'branch' }] }) + '\n')
    runHook(w, 'session-start', { session_id: c, hook_event_name: 'SessionStart', source: 'resume', transcript_path: transcript })
    expect(startsWaiting(w)).toEqual([])
    expect(rowsOf(w.dbPath!, "SELECT 1 AS n FROM session_registry WHERE session_id = ? AND agent_id = ''", c)).toEqual([{ n: 1 }])
  }, LONG)

  it('a start that is not a fork reads no origin from its transcript: a /clear start held behind its predecessor names no origin in its held line, whatever its transcript holds', async () => {
    const w = world()
    const r0 = await openWorkflow(w, 2)
    fire(w, wiredLines(r0, 0, r0.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(r0, r0.outageFrom - 1, lastStartOf(r0) + 1))
    await unlock(w)
    const a = firstSession(w)
    const b = `${a}-after-clear`
    const transcript = join(w.proj!, `${b}.jsonl`)
    writeFileSync(transcript, JSON.stringify({ type: 'derived-from', v: 1, sessionId: b, sessions: [{ type: 'claude_code_session', id: `${a}-elsewhere`, via: 'branch' }] }) + '\n')
    runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear', transcript_path: transcript })
    expect(startsWaiting(w)).toEqual([[b, 'whole', null]])
  }, LONG)

  /* The upgrade's window stood in for by the store's version set one below this build's and back (as
   * tests/handback-cut-boundary.test.ts does): the hooks read the version only, and no hook migrates a store. */
  it('the upgrade\'s window holds the original\'s launch, the store is migrated, a /branch before the drain: the branch registers at once and its settling waits at the door behind the original\'s events, its replay never ahead of a put-back line of theirs, and its link takes the run', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = lastStartOf(wo)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await drain(w.dbPath!)
    const a = firstSession(w)
    const version = (v: number): void => { const db = new DatabaseSync(w.dbPath!); try { db.exec(`PRAGMA user_version = ${v}`) } finally { db.close() } }
    version(SCHEMA_HEAD - 1)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
    version(SCHEMA_HEAD)
    const c = `${a}-branch`
    forkOf(w, a, c, 'P-branch')
    expect(startsWaiting(w)).toEqual([[c, 'door', a]])
    expect(rowsOf(w.dbPath!, "SELECT 1 AS n FROM session_registry WHERE session_id = ? AND agent_id = ''", c)).toEqual([{ n: 1 }])
    expect(forkLink(w, c)).toBeNull()
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    store.store.database.exec(`CREATE TRIGGER no_a BEFORE INSERT ON held_events WHEN NEW.session_id = '${a}' BEGIN SELECT RAISE(ABORT, 'the origin fails this tick'); END`)
    await loop.ingestBatch()
    expect(forkLink(w, c)).toBeNull()
    store.store.database.exec('DROP TRIGGER no_a')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(forkLink(w, c)!.moved?.tasks).toHaveLength(1)
    fire(w, wiredLines(wo, lastStart + 1, wo.resultLine + 1), { sessionId: c })
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    const after = runState(w, (s) => (s === a ? 'a' : s === c ? 'c' : s))
    expect(after.summaries).toEqual([...wo.agents].sort())
    expect(after.launch).toEqual([{ session: 'c', carried: null, ended: true }])
  }, LONG)
})
