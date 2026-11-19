/**
 * The waiting ledger of the upgrade's window (hooks/door-wait.ts,
 * hooks/door-replay.ts, persistence/held-events.ts): exactly once across a
 * crash and a line read twice, one event delivered twice held once, its
 * bounds, a line set aside after its attempts with a gap row saying so,
 * a workflow subagent's writer whatever its lane, the merge's refusal, and
 * the one line the developer is told. Recorded payloads through the
 * commands install wires, except where a unit is named.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import {
  DOOR_EVENT_KIND, HELD_PENDING_FILE, HELD_SET_ASIDE_FILE, HELD_LAND_ATTEMPTS, SET_ASIDE_MAX_BYTES, DOOR_PENDING_CUT_CAP, WAITING_SESSIONS_DIR,
  readPendingLines, heldEventOfLine, pendHeldEvent, eventLedgerId, takeReplayReport, doorReplayLine, addToReplayReport, setAsideLines,
} from '../src/persistence/held-events.js'
import { agentStampOf, registerSubagent } from '../src/persistence/session-registry.js'
import { hookGapText } from '../src/hooks/gap-ledger.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { spawnCli } from './helpers/cli-spawn.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const ONE = ['2.1.328', 'workflow-1-subagent-1-call.ndjson'] as const
const AGENT = 'a315a5c8875ab623c'

function storeAtSchema(dbPath: string, version: number): void {
  mkdirSync(dirname(dbPath), { recursive: true })
  const all = migrations.slice()
  migrations.length = migrations.findIndex((m) => m.version === version) + 1
  try {
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    try { runMigrations(db, {}) } finally { db.close() }
  } finally { migrations.splice(0, migrations.length, ...all) }
  const raw = new DatabaseSync(dbPath)
  try { raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before', 'user', 'a turn from before', 1, 1, 1, 1)").run() } finally { raw.close() }
}

/** A window world: the store at 37, the recording replayed through the
 *  installed hooks, then opened (migrated) by this build. */
async function windowWorld(lines?: (l: number) => boolean): Promise<CaptureWorld> {
  const w = world()
  openCaptureSandbox(w)
  storeAtSchema(w.dbPath!, 37)
  clientRunFilesBeside(w, ONE[0], ONE[1])
  replayRecordedSession(w, recordedSession(ONE[0], ONE[1]), lines ? { lines } : {})
  return w
}

async function ticks(w: CaptureWorld, n: number): Promise<void> {
  const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
  for (let i = 0; i < n; i++) await loop.ingestBatch()
}

const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...(args as never[])) as T[] } finally { db.close() }
}
const gapTexts = (w: CaptureWorld): string[] => q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").map((r) => decodeContent(r.content))
const laneRows = (w: CaptureWorld): number => q<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", AGENT)[0]!.n

describe('exactly once (a crash mid-replay, a line read twice)', () => {
  it('a replay whose mark cannot land rolls back whole and is replayed once later; a line read again is skipped', async () => {
    const w = await windowWorld()
    const lines = readPendingLines(w.dbPath!)
    expect(lines.map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND && e.agentId === AGENT).length).toBe(4)
    await adoptCaptureStore(w)
    // The crash: the mark's insert refused, after the hook code acted.
    w.store!.store.database.exec(`CREATE TRIGGER no_mark BEFORE INSERT ON held_events WHEN NEW.kind = '${DOOR_EVENT_KIND}' BEGIN SELECT RAISE(ABORT, 'the mark could not land'); END`)
    await ticks(w, 1)
    // Nothing of any replay is left: no lane, no row, no staged row.
    expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([])
    expect(q(w, 'SELECT 1 FROM staging WHERE agent_id = ?', AGENT)).toEqual([])
    expect(q(w, 'SELECT 1 FROM workflow_launches')).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_mark')
    await ticks(w, 6)
    expect(q<{ workflow_run: string | null; stopped: number }>(w, 'SELECT workflow_run, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', AGENT))
      .toEqual([{ workflow_run: expect.stringMatching(/^wf_/), stopped: 1 }])
    const rows = laneRows(w)
    expect(rows).toBe(2) // its Bash call and its summary
    expect(gapTexts(w)).toEqual([])
    // The same lines read again (a crash after the commit, before the
    // ledger was let go): every one is known by its ledger id.
    appendFileSync(join(dirname(w.dbPath!), HELD_PENDING_FILE), lines.map((l) => `${l}\n`).join(''))
    await ticks(w, 4)
    expect(laneRows(w)).toBe(rows)
    expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', AGENT)).toHaveLength(1)
    expect(q(w, 'SELECT 1 FROM workflow_launches')).toHaveLength(1)
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)
})

describe('one event delivered twice is held and acted on once', () => {
  it('a failure event fired twice gives one turn-failed row (recorded payload, installed hooks)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    replayRecordedSession(w, events, { lines: (l) => l <= failure })
    replayRecordedSession(w, events, { lines: (l) => l === failure })
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'turn-failed'")).toHaveLength(1)
    expect(q(w, 'SELECT 1 FROM held_events')).toHaveLength(1)
  }, 120_000)

  it('a subagent\'s call fired twice in the window is replayed once; a resumed subagent\'s start, byte for byte its first, is never taken for it', async () => {
    const events = recordedSession(ONE[0], ONE[1])
    const call = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === AGENT)
    const w = await windowWorld()
    replayRecordedSession(w, events, { lines: (l) => l === call })
    const door = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND && e.door?.hook === 'post-tool-use' && e.agentId === AGENT && e.payload.includes('"PostToolUse"'))
    expect(door).toHaveLength(2)
    expect(door[0]!.ledgerId).toBe(door[1]!.ledgerId)
    await adoptCaptureStore(w)
    await ticks(w, 6)
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", String(events[call]!['tool_use_id']))).toHaveLength(1)
    // The ids: a call's, derived from the event; a start's, its receipt's.
    const start = events.find((e) => e['hook_event_name'] === 'SubagentStart')!
    expect(eventLedgerId(DOOR_EVENT_KIND, events[call]!, 1)).toBe(eventLedgerId(DOOR_EVENT_KIND, events[call]!, 2))
    expect(eventLedgerId(DOOR_EVENT_KIND, start, 1)).not.toBe(eventLedgerId(DOOR_EVENT_KIND, start, 1))
  }, 300_000)
})

describe('a line that will not replay is set aside, bounded, and said', () => {
  it('after its attempts it is set aside whole with a gap row saying so; its session\'s later lines wait behind it until then', async () => {
    const w = await windowWorld()
    await adoptCaptureStore(w)
    w.store!.store.database.exec(`CREATE TRIGGER no_mark BEFORE INSERT ON held_events WHEN NEW.kind = '${DOOR_EVENT_KIND}' AND json_extract(NEW.payload, '$.hook_event_name') = 'SubagentStart' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, HELD_LAND_ATTEMPTS - 1)
    // Behind the start, nothing of its session was acted on.
    expect(q(w, 'SELECT 1 FROM staging WHERE agent_id = ?', AGENT)).toEqual([])
    await ticks(w, 4)
    const aside = setAsideLines(w.dbPath!)
    expect(aside.lines).toBe(1)
    const gaps = gapTexts(w).filter((t) => t.includes(HELD_SET_ASIDE_FILE))
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toContain(`it was set aside after ${HELD_LAND_ATTEMPTS} attempts to replay it failed (refused for the test)`)
    expect(gaps[0]).not.toContain('was dropped')
    expect(gaps[0]).not.toContain('could not be written')
    // The rest of its session was replayed once the start was set aside.
    expect(laneRows(w)).toBeGreaterThan(0)
  }, 300_000)

  it('past the set-aside file\'s ceiling an event is not kept, and its gap row says so', async () => {
    const w = await windowWorld((l) => l <= 12)
    writeFileSync(join(dirname(w.dbPath!), HELD_SET_ASIDE_FILE), `${'x'.repeat(SET_ASIDE_MAX_BYTES)}\n`)
    await adoptCaptureStore(w)
    w.store!.store.database.exec(`CREATE TRIGGER no_mark BEFORE INSERT ON held_events WHEN NEW.kind = '${DOOR_EVENT_KIND}' AND json_extract(NEW.payload, '$.hook_event_name') = 'SubagentStart' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, HELD_LAND_ATTEMPTS + 2)
    expect(readFileSync(join(dirname(w.dbPath!), HELD_SET_ASIDE_FILE), 'utf8').length).toBe(SET_ASIDE_MAX_BYTES + 1)
    expect(gapTexts(w).some((t) => t.includes(`it was not kept: the set-aside file beside the store already holds`) && t.includes(`past its ${SET_ASIDE_MAX_BYTES}-byte ceiling`))).toBe(true)
  }, 300_000)
})

describe('the ledger\'s bounds for a waiting event (unit)', () => {
  it('whole under the soft bound, cut past it with each cut field named, a gap past the hard ceiling', async () => {
    const w = world()
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    const big = recordedSession(ONE[0], ONE[1]).find((e) => e['hook_event_name'] === 'SubagentStop')!
    const input: Record<string, unknown> = { ...big, last_assistant_message: 'r'.repeat(20_000) }
    const e = { kind: DOOR_EVENT_KIND, sessionId: String(input['session_id']), agentId: AGENT, payload: JSON.stringify(input), receivedAt: 5, ledgerId: 'x1',
      door: { hook: 'subagent-stop', shape: 'whole' as const, namespace: null, client: 'claude-code', schema: 37 } }
    expect(pendHeldEvent(w.dbPath!, e, { soft: 100_000, hard: 200_000 })).toBe('whole')
    expect(pendHeldEvent(w.dbPath!, { ...e, ledgerId: 'x2' }, { soft: 1000, hard: 200_000 })).toBe('cut')
    const cut = heldEventOfLine(readPendingLines(w.dbPath!)[1]!)
    expect(cut.payload.length).toBeLessThanOrEqual(DOOR_PENDING_CUT_CAP)
    expect(JSON.parse(cut.cut!)).toMatchObject({ last_assistant_message: 20_000, pending_over: 1000 })
    expect(JSON.parse(cut.payload)['agent_id']).toBe(AGENT)
    expect(pendHeldEvent(w.dbPath!, { ...e, ledgerId: 'x3' }, { soft: 1000, hard: 2000 })).toBe('not-kept')
  })
})

describe('a workflow subagent is always its own writer (U3, unit)', () => {
  it('with no lane at all, or a registration no run names, its writer is workflow-subagent@<id>, never the bare type', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.store!.store.database
    expect(agentStampOf(db, 's1', 'workflow-subagent', 'a1')).toEqual({ writer: 'workflow-subagent@a1', run: null })
    registerSubagent(db as never, 's1', 'a2', 'workflow-subagent', { worktree: null, branch: null, cwd: '/x', toplevel: null, commonDir: null }, 1)
    expect(agentStampOf(db, 's1', 'workflow-subagent', 'a2')).toEqual({ writer: 'workflow-subagent@a2', run: null })
    expect(agentStampOf(db, 's1', 'general-purpose', 'a3')).toEqual({ writer: 'general-purpose', run: null })
  })
})

describe('what the developer is told, and what a gap row says (U4)', () => {
  it('a gap row names no drop where its event was kept', () => {
    expect(hookGapText({ hook: 'post-tool-use', sessionId: 's', at: 0, error: 'e', lost: 'Its workflow\'s run was not opened.' })).not.toContain('dropped')
  })

  it('the first session start after the replay says how many waited and were replayed, once (recorded payload, installed hooks)', async () => {
    const w = await windowWorld()
    await adoptCaptureStore(w)
    await ticks(w, 6)
    const start = recordedSession(ONE[0], ONE[1])
    const first = replayRecordedSession(w, start, { lines: (l) => start[l]!['hook_event_name'] === 'SessionStart' })
    const told = (r: typeof first): string => String((JSON.parse(r[0]!.stdout[0]!.trim().split('\n').at(-1)!) as Record<string, unknown>)['systemMessage'])
    expect(told(first)).toMatch(/^treecontext: this session journals into store .*\ntreecontext: \d+ events that arrived while the store waited for this version's upgrade were replayed in the order they arrived; 0 could not be \(0 set aside after repeated failures, 0 not kept past the waiting ledger's ceiling\), and 0 capture-gap rows in the journal say what was lost and why\.$/)
    const second = replayRecordedSession(w, start, { lines: (l) => start[l]!['hook_event_name'] === 'SessionStart' })
    expect(told(second)).not.toContain('replayed')
    // Unit: the line's arithmetic.
    const db = w.store!.store.database
    addToReplayReport(db, { replayed: 3, gaps: 1, setAside: 1, notKept: 2 })
    expect(doorReplayLine(takeReplayReport(db)!)).toContain('3 events that arrived while the store waited for this version\'s upgrade were replayed in the order they arrived; 3 could not be (1 set aside after repeated failures, 2 not kept past the waiting ledger\'s ceiling), and 4 capture-gap rows')
    expect(takeReplayReport(db)).toBeNull()
  }, 300_000)
})

describe('stores merge refuses a source whose waiting events are not yet replayed', () => {
  it('names how many wait and leaves both stores as they were', async () => {
    const w = await windowWorld((l) => l <= 12)
    // The source migrated by a normal open, its drain not yet run.
    await adoptCaptureStore(w)
    // Its staged rows drained (the merge refuses an undrained backlog first).
    w.store!.store.database.exec('UPDATE staging SET processed = 1')
    await w.store!.close()
    const storesDir = dirname(dirname(w.dbPath!))
    const dst = join(storesDir, 'merge-dst', 'treecontext.db')
    const d = world()
    d.home = w.home!; d.dbPath = dst
    mkdirSync(dirname(dst), { recursive: true })
    await adoptCaptureStore(d)
    await d.store!.close()
    const waiting = readPendingLines(w.dbPath!).filter((l) => heldEventOfLine(l).kind === DOOR_EVENT_KIND).length
    expect(waiting).toBeGreaterThan(0)
    const r = await mergeStores({ src: dirname(w.dbPath!).split('/').at(-1)!, dst: 'merge-dst', storesDir, backup: false, yes: true, repoint: false, log: () => {} })
    expect(r).toMatchObject({ status: 'refused' })
    expect((r as { message: string }).message).toContain(`${waiting} event(s) that arrived while it waited for an upgrade are still waiting`)
    expect(existsSync(join(dirname(w.dbPath!), WAITING_SESSIONS_DIR))).toBe(true)
  }, 300_000)
})

describe('doctor names what waits and what was set aside beside the store', () => {
  it('a "Held events" row: the events still waiting, then the set-aside lines with their count (the doctor as a developer runs it)', async () => {
    const w = await windowWorld((l) => l <= 12)
    const doctor = (): string => spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }).out
    const waiting = readPendingLines(w.dbPath!).filter((l) => heldEventOfLine(l).kind === DOOR_EVENT_KIND).length
    expect(doctor()).toMatch(new RegExp(`\\[ok\\]\\s+Held events: .*: ${waiting} events that arrived while the store waited for its upgrade still wait beside it, for this version's drain to replay`))
    writeFileSync(join(dirname(w.dbPath!), HELD_SET_ASIDE_FILE), '{"kind":"stop-failure"}\n{"kind":"door-event"}\n')
    expect(doctor()).toMatch(/\[warn\]\s+Held events: .*: 2 events set aside in .*held-events-set-aside\.jsonl after repeated attempts to land them failed; each has a "\[capture gap\]" entry/)
  }, 300_000)
})
