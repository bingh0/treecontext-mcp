/**
 * A session's start that meets a store that cannot be written now waits it
 * out (the owner's ruling of 2026-11-21): kept whole beside the store and
 * replayed in order, so the session is registered and, after a /clear,
 * linked to the session it continues; its later events wait behind it.
 * The client's events are the recordings' (2.1.328) fired through the real
 * hooks; the session starts beside them are the hook's own payload shape
 * (session id, cwd, source), the store's write lock held by another
 * process (tests/helpers/store-write-locker.cjs), as in workflow-outage.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { DOOR_EVENT_KIND, HELD_PENDING_FILE, heldEventOfLine, readPendingLines } from '../src/persistence/held-events.js'
import { mcpOver, parseTool } from './journal/world.js'
import { runHook, type HookRun } from './journal/capture-harness.js'
import { lockStore, killAndReap } from './journal/run-world.js'
import { noteSighting, findingPacketLine, readFindings } from '../src/field-check.js'
import { markRunLate } from '../src/persistence/outage.js'
import { openWorkflow, fire, lockWrites, unlock, drain, wiredLines, rowsOf, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })
const LONG = 180_000

/** What the session-start hook printed: its sign and its context. */
const told = (r: HookRun): { system: string; context: string } => {
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1)!) as { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string } }
  return { system: out.systemMessage ?? '', context: out.hookSpecificOutput?.additionalContext ?? '' }
}
/** The events kept beside the store: hook, session, shape, predecessor. */
const held = (w: WorkflowOutageWorld): Array<[string | undefined, string, string | undefined, unknown]> =>
  readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND)
    .map((e) => [e.door?.hook, e.sessionId, e.door?.shape, e.door?.extra?.['predecessor'] ?? null])
const selfOf = (w: WorkflowOutageWorld, session: string): Array<Record<string, unknown>> =>
  rowsOf(w.dbPath!, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", session)

describe('a session start held by an outage (the owner\'s ruling of 2026-11-21)', () => {
  it('a /clear under a write lock: its start waits behind the session it continues, is told it waits, and its replay registers it and links the two, so a search from it counts the earlier session\'s lanes', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    // A named start of session A, held by the outage.
    fire(w, [12])
    const a = held(w)[0]![1]
    const b = `${a}-after-clear`
    const clear = runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    expect(held(w)).toEqual([['subagent-start', a, 'whole', null], ['session-start', b, 'whole', a]])
    const t = told(clear)
    expect(t.system).toContain('could not be written at this session\'s start')
    expect(t.system).toContain('registered and linked to the session it continues late')
    // A write lock leaves readers reading: the packet is served as it stands.
    expect(t.context).toMatch(/^treecontext: the journal could not be written at this session's start \(.*locked.*\); this session's start is written late\. What follows was read/)
    expect(selfOf(w, b)).toEqual([])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`).map((r) => JSON.parse(String(r['value'])) as string)).toEqual([a])
    const client = await mcpOver(w as never, { ccSessionId: b })
    const reply = JSON.stringify(parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'anything at all', top_k: 3 } })))
    expect(reply).toContain('1 subagent lane of this session\'s chain has no summary')
  }, LONG)

  it('a startup under a write lock: the start waits, is told so, and its replay registers the session at the start\'s own moment', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const s = 'a-session-started-under-a-lock'
    const t0 = Date.now() / 1000
    const start = runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    expect(held(w)).toEqual([['session-start', s, 'whole', null]])
    expect(told(start).system).toMatch(/could not be written at this session's start \(.*locked.*\)/)
    await unlock(w)
    await drain(w.dbPath!)
    const reg = selfOf(w, s)
    expect(reg).toHaveLength(1)
    expect(Number(reg[0]!['started_at'])).toBeGreaterThanOrEqual(Math.floor(t0) - 1)
    expect(Number(reg[0]!['started_at'])).toBeLessThan(t0 + 15)
  }, LONG)

  it('a startup under a lock that keeps readers out too: the start waits, and is told the journal could not be read either', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await w.store!.close()
    delete w.store
    const locker = await lockStore(w as never, 'whole')
    const s = 'a-session-started-under-a-whole-lock'
    const start = runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    await killAndReap(locker)
    expect(held(w)).toEqual([['session-start', s, 'whole', null]])
    const t = told(start)
    expect(t.system).toContain('could not be written at this session\'s start')
    expect(t.context).toMatch(/this session's start is written late\. The journal could not be read either\. No chapter summary/)
    await drain(w.dbPath!)
    expect(selfOf(w, s)).toHaveLength(1)
  }, LONG)

  it('a registered session started again under a write lock, with another session\'s snapshot to claim in its lane: served its packet, the snapshot left unclaimed for a later start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    // Another session of the same checkout, and a snapshot it left (the
    // row pre-compact writes, composed by plain SQL).
    runHook(w, 'session-start', { session_id: 'the-snapshot-owner', hook_event_name: 'SessionStart', source: 'startup' })
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare('INSERT INTO snapshots (session_id, queries) VALUES (?, ?)').run('the-snapshot-owner', JSON.stringify(['what was I doing'])) } finally { raw.close() }
    await lockWrites(w)
    const start = runHook(w, 'session-start', { session_id: a, hook_event_name: 'SessionStart', source: 'startup' })
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', a]])
    expect(told(start).context).toContain('What follows was read from the journal as it stands')
    await unlock(w)
    expect(rowsOf(w.dbPath!, "SELECT claimed_by FROM snapshots WHERE session_id = 'the-snapshot-owner'")).toEqual([{ claimed_by: null }])
  }, LONG)

  it('a start held, then two prompts and a subagent\'s start and stop of that session: all wait behind it and are replayed in order', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const s = 'a-held-session-with-events'
    runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'user-prompt-submit', { session_id: s, hook_event_name: 'UserPromptSubmit', prompt: 'the first prompt' })
    runHook(w, 'user-prompt-submit', { session_id: s, hook_event_name: 'UserPromptSubmit', prompt: 'the second prompt' })
    runHook(w, 'subagent-start', { session_id: s, hook_event_name: 'SubagentStart', agent_id: 'held-builder-1', agent_type: 'builder' })
    runHook(w, 'subagent-stop', { session_id: s, hook_event_name: 'SubagentStop', agent_id: 'held-builder-1', agent_type: 'builder', stop_hook_active: false, last_assistant_message: 'the builder is done' })
    expect(held(w).map((e) => e[0])).toEqual(['session-start', 'user-prompt-submit', 'user-prompt-submit', 'subagent-start', 'subagent-stop'])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Replayed in arrival order, each once.
    expect(rowsOf(w.dbPath!, `SELECT json_extract(payload, '$.replayed_by') AS hook FROM held_events WHERE kind = ? AND session_id = ? ORDER BY id`, DOOR_EVENT_KIND, s).map((r) => r['hook']))
      .toEqual(['session-start', 'user-prompt-submit', 'user-prompt-submit', 'subagent-start', 'subagent-stop'])
    expect(selfOf(w, s)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE session_id = ? AND agent_id = ?', s, 'held-builder-1')).toEqual([{ stopped: 1 }])
    const prompts = rowsOf(w.dbPath!, "SELECT CAST(content AS TEXT) AS c FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.role') = 'user' ORDER BY created_at, rowid", s)
    expect(prompts).toHaveLength(2)
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([])
  }, LONG)

  it('a drain killed inside the held start\'s replay leaves nothing of it; the next drain replays it once, and the line read again is skipped', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    const b = `${a}-cleared-then-killed`
    runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    // The start held whole; nothing else of the session waits.
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', b]])
    const lines = readPendingLines(w.dbPath!)
    await unlock(w)
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    // The kill: the replay's mark refused after the hook code acted, as a
    // process killed before its commit leaves it.
    store.store.database.exec(`CREATE TRIGGER no_mark BEFORE INSERT ON held_events WHEN NEW.kind = '${DOOR_EVENT_KIND}' BEGIN SELECT RAISE(ABORT, 'killed before the commit'); END`)
    await loop.ingestBatch()
    expect(selfOf(w, b)).toEqual([])
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM store_config WHERE key = ?', `session_chain:${b}`)).toEqual([])
    store.store.database.exec('DROP TRIGGER no_mark')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`)).toHaveLength(1)
    // A crash after the commit, before the ledger was let go: read again, skipped.
    appendFileSync(join(dirname(w.dbPath!), HELD_PENDING_FILE), lines.map((l) => `${l}\n`).join(''))
    for (let i = 0; i < 3; i++) await loop.ingestBatch()
    expect(rowsOf(w.dbPath!, `SELECT COUNT(*) AS n FROM held_events WHERE kind = ? AND session_id = ?`, DOOR_EVENT_KIND, b)).toEqual([{ n: 1 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, LONG)
})

/** The recording's own SessionStart payload for another session id (and,
 *  where named, another source), with this world's directory. */
const recordedStart = (w: WorkflowOutageWorld, events: ReadonlyArray<Record<string, unknown>>, sessionId: string, source?: string): Record<string, unknown> => {
  const start = events.find((e) => e['hook_event_name'] === 'SessionStart')!
  return { ...start, session_id: sessionId, cwd: w.proj, ...(source !== undefined ? { source } : {}) }
}
const findingsOf = (w: WorkflowOutageWorld): ReturnType<typeof readFindings> => {
  const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return readFindings(raw as never) } finally { raw.close() }
}

describe('a held start shows no line told once, and each is kept for a later start', () => {
  it('a finding of the field check: not in the held start\'s context, told once at the next start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const raw = new DatabaseSync(w.dbPath!)
    try { noteSighting(raw as never, { id: 'subagent-events', at: Date.now() / 1000 - 50, version: '2.1.330' }) } finally { raw.close() }
    const line = findingPacketLine(findingsOf(w)[0]!)
    await lockWrites(w)
    const heldStart = runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-held', 'startup'))
    expect(held(w).map((e) => e[1])).toEqual(['p1-held'])
    expect(told(heldStart).context).not.toContain(line)
    await unlock(w)
    await drain(w.dbPath!)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-next', 'startup'))).context).toContain(line)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-after', 'startup'))).context).not.toContain(line)
  }, LONG)

  it('a run completed late: not in the held start\'s context, told once at the next start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    const raw = new DatabaseSync(w.dbPath!)
    try { markRunLate(raw as never, { run: wo.run, session: a, resultAt: Date.now() / 1000 - 100, recordedAt: Date.now() / 1000 - 10 }) } finally { raw.close() }
    const late = `The record of workflow run "${wo.run}" was completed late`
    await lockWrites(w)
    // The session whose run it is, started again: its lane is known, so the line would be read.
    const heldStart = runHook(w, 'session-start', recordedStart(w, wo.events, a, 'resume'))
    expect(held(w).map((e) => e[1])).toEqual([a])
    expect(told(heldStart).context).not.toContain(late)
    await unlock(w)
    await drain(w.dbPath!)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p2-next', 'startup'))).context).toContain(late)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p2-after', 'startup'))).context).not.toContain(late)
  }, LONG)
})
