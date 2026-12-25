/**
 * The waiting ledger of the upgrade's window (hooks/door-wait.ts,
 * hooks/door-replay.ts, persistence/held-events.ts): exactly once across a
 * crash and a line read twice, one event delivered twice held once, its
 * bounds, a line set aside after its attempts with a gap row saying so,
 * a workflow subagent's writer whatever its lane, the merge's refusal, and
 * the one line the developer is told. Recorded payloads through the
 * commands install wires, except where a unit is named.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { homeEnv } from './helpers/home.js'
import { lockStore, killAndReap } from './journal/run-world.js'
import { markSessionOutage } from '../src/persistence/held-marks.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, storeOfAnEarlierBuild, olderServerHolds, BETA5_SCHEMA, type OlderServer } from './journal/standins.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { LeaseClient, leaseHolders, NS_LEASE_TTL_SECS, SWEEP_LEASE_TTL_SECS } from '../src/persistence/leases.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import {
  DOOR_EVENT_KIND, DOOR_REPLAY_REPORT_KEY, HELD_PENDING_DIR, HELD_PENDING_FILE, HELD_SET_ASIDE_FILE, HELD_LAND_ATTEMPTS, SET_ASIDE_MAX_BYTES, DOOR_PENDING_CUT_CAP,
  readPendingLines, heldEventOfLine, pendHeldEvent, eventLedgerId, takeReplayReport, doorReplayLine, addToReplayReport, setAsideLines,
} from '../src/persistence/held-events.js'
import { agentStampOf, registerSubagent } from '../src/persistence/session-registry.js'
import { hookGapText, GAP_CLAIM_GRACE_MS } from '../src/hooks/gap-ledger.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { settlePendingEvents, PUTBACK_TEMP_STALE_MS, clearWaitingMarks, markSessionWaiting, sessionsWaiting, type HeldEvent } from '../src/persistence/held-events.js'
import { doorWaitOf } from '../src/hooks/door-wait.js'
import { publicationSeams } from '../src/persistence/pending-events.js'
import { isStaleRecapture } from '../src/hooks/stop.js'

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

/** A window world of another recording: the store at 37, the recording
 *  (its chosen lines) replayed through the installed hooks, every event of
 *  its session waiting, then opened (migrated) by this build. */
async function windowOf(version: string, file: string, lines?: (l: number) => boolean): Promise<CaptureWorld> {
  const w = world()
  openCaptureSandbox(w)
  storeAtSchema(w.dbPath!, 37)
  clientRunFilesBeside(w, version, file)
  replayRecordedSession(w, recordedSession(version, file), lines ? { lines } : {})
  await adoptCaptureStore(w)
  return w
}

/** The waiting door event of a hook and agent, read again. */
const waitingOf = (w: CaptureWorld, hook: string, agent: string): HeldEvent | undefined =>
  readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).find((e) => e.kind === DOOR_EVENT_KIND && e.door?.hook === hook && e.agentId === agent)

/** A door event kept whole beside the store as an outage's, in-process (the
 *  payload a live hook would have kept). */
function pendOutageEvent(w: CaptureWorld, hook: string, input: Record<string, unknown>, at: number): void {
  const sessionId = String(input['session_id'])
  markSessionWaiting(w.dbPath!, sessionId)
  const id = markSessionOutage(w.dbPath!, sessionId, 'database is locked', Date.now())
  const kept = pendHeldEvent(w.dbPath!, {
    kind: DOOR_EVENT_KIND, sessionId, agentId: typeof input['agent_id'] === 'string' ? input['agent_id'] : null,
    agentType: typeof input['agent_type'] === 'string' ? input['agent_type'] : null, payload: JSON.stringify(input), cut: null,
    receivedAt: at, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, at),
    door: { hook, shape: 'whole', namespace: null, client: 'claude-code', schema: null, outage: 'database is locked', outageId: id },
  })
  expect(kept).toBe('whole')
}

/** A plain subagent (general-purpose) registered live in a capture world. */
async function plainSubagentWorld(agent: string): Promise<CaptureWorld> {
  const w = world()
  await openCaptureWorld(w)
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
  runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: agent, agent_type: 'general-purpose' })
  expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ? AND stopped_at IS NULL', agent)).toHaveLength(1)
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
    // The same events read again (a crash after the commit, before their
    // files were let go): every one is known by its ledger id.
    for (const l of lines) expect(pendHeldEvent(w.dbPath!, heldEventOfLine(l))).toBe('whole')
    expect(readPendingLines(w.dbPath!)).toHaveLength(lines.length)
    await ticks(w, 4)
    expect(laneRows(w)).toBe(rows)
    expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', AGENT)).toHaveLength(1)
    expect(q(w, 'SELECT 1 FROM workflow_launches')).toHaveLength(1)
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)
})

describe('a replayed event whose other write fails (D912)', () => {
  it('a subagent\'s registration refused at replay rolls the start back and spends an attempt: no gap while it is still kept, registered once the write is taken', async () => {
    const w = await windowWorld()
    await adoptCaptureStore(w)
    w.store!.store.database.exec("CREATE TRIGGER no_lane BEFORE INSERT ON session_registry WHEN NEW.agent_id IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END")
    await ticks(w, 1)
    const start = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).find((e) => e.door?.hook === 'subagent-start' && e.agentId === AGENT)
    expect(start?.attempts).toBe(1)
    expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([])
    expect(gapTexts(w)).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_lane')
    await ticks(w, 6)
    expect(q(w, 'SELECT 1 FROM session_registry WHERE agent_id = ?', AGENT)).toHaveLength(1)
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  // R-2: every write the replayed stop's code makes is the replay's; none is
  // caught and logged inside the hook code while the replay commits.
  it('R-2: a workflow lane\'s stop whose summary the store refuses at replay rolls back and spends an attempt, never staged as a plain subagent\'s report; it lands as the lane\'s once taken', async () => {
    const w = await windowWorld()
    await adoptCaptureStore(w)
    w.store!.store.database.exec(`CREATE TRIGGER no_summary BEFORE INSERT ON nodes WHEN json_extract(NEW.metadata_json, '$.kind') = 'subagent-summary' AND json_extract(NEW.metadata_json, '$._writer_agent_id') = '${AGENT}' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', AGENT)?.attempts).toBe(1)
    expect(q(w, 'SELECT 1 FROM staging WHERE agent_id = ? AND kind = ?', AGENT, 'subagent-summary')).toEqual([])
    expect(q(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([{ stopped_at: null }])
    expect(gapTexts(w)).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_summary')
    await ticks(w, 6)
    expect(q<{ stopped: number }>(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([{ stopped: 1 }])
    expect(q<{ run: string | null }>(w, "SELECT json_extract(metadata_json, '$.run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", AGENT))
      .toEqual([{ run: expect.stringMatching(/^wf_/) }])
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-2: a subagent\'s stop whose list of background tasks the store refuses at replay rolls back and spends an attempt; the list lands with it once taken', async () => {
    // Its session's main-agent stops, which carry a list too, left out: the
    // subagent's stop is the one list the refusal meets.
    const w = await windowWorld((l) => l <= 18 && l !== 14)
    await adoptCaptureStore(w)
    w.store!.store.database.exec("CREATE TRIGGER no_list BEFORE UPDATE OF list_seen_at ON workflow_launches BEGIN SELECT RAISE(ABORT, 'refused for the test'); END")
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', AGENT)?.attempts).toBe(1)
    expect(q(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([{ stopped_at: null }])
    expect(q(w, 'SELECT list_seen_at FROM workflow_launches')).toEqual([{ list_seen_at: null }])
    w.store!.store.database.exec('DROP TRIGGER no_list')
    await ticks(w, 6)
    expect(q<{ seen: number }>(w, 'SELECT list_seen_at IS NOT NULL AS seen FROM workflow_launches')).toEqual([{ seen: 1 }])
    expect(q<{ stopped: number }>(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', AGENT)).toEqual([{ stopped: 1 }])
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-2: a named-type subagent\'s stop whose placement by its transcript path the store refuses at replay rolls back and spends an attempt, never a report staged outside its run (2.1.328 workflow-named-agent-type)', async () => {
    const file = 'workflow-named-agent-type.ndjson'
    const events = recordedSession('2.1.328', file)
    expect(events[20]!['hook_event_name']).toBe('SubagentStop')
    const agent = String(events[20]!['agent_id'])
    const w = await windowOf('2.1.328', file, (l) => l <= 20)
    w.store!.store.database.exec(`CREATE TRIGGER no_place BEFORE UPDATE OF workflow_run ON session_registry WHEN NEW.agent_id = '${agent}' AND NEW.workflow_run IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', agent)?.attempts).toBe(1)
    expect(q(w, 'SELECT workflow_run, stopped_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: null, stopped_at: null }])
    expect(q(w, 'SELECT 1 FROM staging WHERE agent_id = ? AND kind = ?', agent, 'subagent-summary')).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_place')
    await ticks(w, 6)
    expect(q<{ placed: number; stopped: number }>(w, 'SELECT workflow_run IS NOT NULL AS placed, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ placed: 1, stopped: 1 }])
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-2: a plain subagent\'s stop whose staged report the store refuses at replay rolls back and spends an attempt, the pending event kept; staged once taken', async () => {
    const agent = 'aplainreport'
    const w = await plainSubagentWorld(agent)
    for (const [k, v] of Object.entries(homeEnv(w.home!))) vi.stubEnv(k, v)
    defers.push(() => vi.unstubAllEnvs())
    pendOutageEvent(w, 'subagent-stop', {
      hook_event_name: 'SubagentStop', session_id: w.sessionId, cwd: w.proj, agent_id: agent, agent_type: 'general-purpose',
      last_assistant_message: 'the report R-2', stop_hook_active: false,
    }, Date.now() / 1000 - 30)
    w.store!.store.database.exec(`CREATE TRIGGER no_report BEFORE INSERT ON staging WHEN NEW.agent_id = '${agent}' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', agent)?.attempts).toBe(1)
    expect(q(w, 'SELECT 1 FROM held_events WHERE kind = ?', DOOR_EVENT_KIND)).toEqual([])
    expect(gapTexts(w)).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_report')
    await ticks(w, 3)
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)).toHaveLength(1)
    expect(q<{ stopped: number }>(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped: 1 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-2: a plain subagent\'s stop whose report is staged and whose retirement the store refuses at replay rolls both back and spends an attempt', async () => {
    const agent = 'aplainretire'
    const w = await plainSubagentWorld(agent)
    for (const [k, v] of Object.entries(homeEnv(w.home!))) vi.stubEnv(k, v)
    defers.push(() => vi.unstubAllEnvs())
    pendOutageEvent(w, 'subagent-stop', {
      hook_event_name: 'SubagentStop', session_id: w.sessionId, cwd: w.proj, agent_id: agent, agent_type: 'general-purpose',
      last_assistant_message: 'the report R-2', stop_hook_active: false,
    }, Date.now() / 1000 - 30)
    w.store!.store.database.exec(`CREATE TRIGGER no_retire BEFORE UPDATE OF stopped_at ON session_registry WHEN NEW.agent_id = '${agent}' AND NEW.stopped_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', agent)?.attempts).toBe(1)
    expect(q(w, 'SELECT 1 FROM staging WHERE agent_id = ?', agent)).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_retire')
    await ticks(w, 3)
    expect(q<{ stopped: number }>(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped: 1 }])
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)).toHaveLength(1)
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-2: a plain subagent\'s stop with no report whose retirement the store refuses at replay rolls back and spends an attempt; retired once taken', async () => {
    const agent = 'aplainnoreport'
    const w = await plainSubagentWorld(agent)
    for (const [k, v] of Object.entries(homeEnv(w.home!))) vi.stubEnv(k, v)
    defers.push(() => vi.unstubAllEnvs())
    pendOutageEvent(w, 'subagent-stop', {
      hook_event_name: 'SubagentStop', session_id: w.sessionId, cwd: w.proj, agent_id: agent, agent_type: 'general-purpose',
      last_assistant_message: '', stop_hook_active: false,
    }, Date.now() / 1000 - 30)
    w.store!.store.database.exec(`CREATE TRIGGER no_retire BEFORE UPDATE OF stopped_at ON session_registry WHEN NEW.agent_id = '${agent}' AND NEW.stopped_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END`)
    await ticks(w, 1)
    expect(waitingOf(w, 'subagent-stop', agent)?.attempts).toBe(1)
    expect(q(w, 'SELECT stopped_at FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped_at: null }])
    w.store!.store.database.exec('DROP TRIGGER no_retire')
    await ticks(w, 3)
    expect(q<{ stopped: number }>(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped: 1 }])
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)

  it('R-3: a workflow subagent\'s structured reply whose registry note the store refuses at replay rolls back and spends an attempt; held once taken, and its stop\'s summary is the reply (2.1.327 workflow-subagent-endings)', async () => {
    const file = 'workflow-subagent-endings.ndjson'
    const events = recordedSession('2.1.327', file)
    expect(events[20]!['tool_name']).toBe('StructuredOutput')
    const agent = String(events[20]!['agent_id'])
    expect(events[22]!['hook_event_name']).toBe('SubagentStop')
    const w = await windowOf('2.1.327', file, (l) => l <= 22)
    w.store!.store.database.exec("CREATE TRIGGER no_reply BEFORE UPDATE OF reply ON session_registry WHEN NEW.reply IS NOT NULL BEGIN SELECT RAISE(ABORT, 'refused for the test'); END")
    await ticks(w, 1)
    expect(waitingOf(w, 'post-tool-use', agent)?.attempts).toBe(1)
    expect(q(w, 'SELECT reply FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ reply: null }])
    expect(q(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', String(events[20]!['tool_use_id']))).toEqual([])
    expect(gapTexts(w)).toEqual([])
    w.store!.store.database.exec('DROP TRIGGER no_reply')
    await ticks(w, 6)
    const summary = q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)
    expect(summary.map((r) => decodeContent(r.content as never))).toEqual([JSON.stringify(events[20]!['tool_input'])])
    expect(gapTexts(w)).toEqual([])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, 300_000)
})

describe('one event delivered twice: a copy is told apart only by the client\'s own id for its occurrence (W4)', () => {
  it('a failure event fired twice, which nothing tells from a second failure, is acted on twice: two turn-failed rows, the visible side (recorded payload, installed hooks)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'main-turn-refused.ndjson')
    const failure = events.findIndex((e) => e['hook_event_name'] === 'StopFailure')
    replayRecordedSession(w, events, { lines: (l) => l <= failure })
    replayRecordedSession(w, events, { lines: (l) => l === failure })
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'turn-failed'")).toHaveLength(2)
    expect(q(w, 'SELECT 1 FROM held_events')).toHaveLength(2)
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
    // A stop, byte for byte a second one (a subagent resumed in the same
    // turn stopping with the same words), is never taken for a copy.
    const stop = events.find((e) => e['hook_event_name'] === 'SubagentStop')!
    expect(eventLedgerId(DOOR_EVENT_KIND, stop, 1)).not.toBe(eventLedgerId(DOOR_EVENT_KIND, stop, 1))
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
    expect(cut.payload.length).toBeLessThanOrEqual(DOOR_PENDING_CUT_CAP + 200)
    expect(JSON.parse(cut.payload)['last_assistant_message']).toMatch(/\[cut while waiting for this version's upgrade: 20000 characters/)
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
    // A clean upgrade: how many and whose, nothing about what was not lost.
    expect(told(first)).toMatch(/^treecontext: this session journals into store .*\ntreecontext: \d+ events of 1 session, this one, that waited for this version's upgrade were replayed in order\.$/)
    const second = replayRecordedSession(w, start, { lines: (l) => start[l]!['hook_event_name'] === 'SessionStart' })
    expect(told(second)).not.toContain('replayed')
    // Unit: the line's arithmetic.
    const db = w.store!.store.database
    addToReplayReport(db, { replayed: 3, gaps: 1, setAside: 1, notKept: 2 })
    expect(doorReplayLine(takeReplayReport(db, 'someone-else')!)).toMatch(/^treecontext: 3 events[^.]* that waited for this version's upgrade were replayed in order\. 3 could not be, 1 set aside after repeated failures, 2 not kept past the waiting ledger's ceiling\. 4 capture-gap rows say what was lost\.$/)
    expect(takeReplayReport(db)).toBeNull()
  }, 300_000)

  // G-3 (Neon's second outside review, triage-G-hot): a start the store
  // refused at its registration is held, and says why it waits instead of
  // the report; the report stays for the next start that can tell it. The
  // refusal is injected into the real hook process (tests/helpers/refuse-sql.mjs):
  // a lock that refuses the registration and is gone by the packet's read a
  // few milliseconds later cannot be timed with a real one. The coordinator
  // took that stand-in as the triage recommended (D878's delegation).
  it('G-3: a start held at its registration leaves the report untold, and the next start tells it (recorded payload, installed hooks, the refusal injected)', async () => {
    const w = await windowWorld()
    await adoptCaptureStore(w)
    await ticks(w, 6)
    const reportKey = (): unknown[] => q(w, 'SELECT 1 FROM store_config WHERE key = ?', DOOR_REPLAY_REPORT_KEY)
    expect(reportKey()).toHaveLength(1)
    const start = recordedSession(ONE[0], ONE[1])
    const starts = (l: number): boolean => start[l]!['hook_event_name'] === 'SessionStart'
    const mark = join(w.home!, 'refused')
    const refuse = { NODE_OPTIONS: `--import=${new URL('./helpers/refuse-sql.mjs', import.meta.url).href}`, TC_REFUSE_SQL: /^\s*INSERT INTO session_registry \(session_id, agent_id, agent_type, worktree/.source, TC_REFUSE_MARK: mark }
    const told = (r: ReturnType<typeof replayRecordedSession>): string => String((JSON.parse(r[0]!.stdout[0]!.trim().split('\n').at(-1)!) as Record<string, unknown>)['systemMessage'])
    const heldStart = replayRecordedSession(w, start, { lines: starts, sessionId: 'held-at-registration', env: refuse })
    expect(existsSync(mark), 'the registration was refused').toBe(true)
    expect(told(heldStart)).toContain('could not be written at this session\'s start')
    expect(told(heldStart)).not.toContain('replayed')
    expect(reportKey()).toHaveLength(1)
    const next = replayRecordedSession(w, start, { lines: starts, sessionId: 'the-next-start' })
    // The held start itself still waits, and the next start says so too.
    expect(told(next)).toMatch(/\ntreecontext: \d+ events of 1 session[^.]* that waited for this version's upgrade were replayed in order\.\ntreecontext: 1 event that arrived while this store waited/)
    expect(reportKey()).toEqual([])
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
    const r = await mergeStores({ src: basename(dirname(w.dbPath!)), dst: 'merge-dst', storesDir, backup: false, yes: true, repoint: false, log: () => {} })
    expect(r).toMatchObject({ status: 'refused' })
    expect((r as { message: string }).message).toContain(`${waiting} event(s) that arrived while it waited for an upgrade are still waiting`)
    // The waiting sessions' marks stay: each one's directory of pending events.
    const waitingSessions = [...new Set(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l).sessionId))]
    expect(waitingSessions.length).toBeGreaterThan(0)
    expect(waitingSessions.every((s) => sessionsWaiting(w.dbPath!, [s]))).toBe(true)
    expect(existsSync(join(dirname(w.dbPath!), HELD_PENDING_DIR))).toBe(true)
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

// ── The gate's findings on the first review (W1 to W5, D9 to D15, (a) to (d)) ──

/** A door event line for the units below (the shape a hook pends). */
const line = (sessionId: string, at: number, name: string, agentId: string | null = null): HeldEvent => ({
  kind: DOOR_EVENT_KIND, sessionId, agentId, payload: JSON.stringify({ hook_event_name: name, session_id: sessionId, ...(agentId ? { agent_id: agentId } : {}) }),
  receivedAt: at, ledgerId: `${name}-${sessionId}-${at}`, door: { hook: 'subagent-stop', shape: 'whole', namespace: null, client: 'claude-code', schema: 37 },
})

async function unitStore(): Promise<CaptureWorld> {
  const w = world()
  await openCaptureWorld(w)
  return w
}

describe('the order lines are acted on (W1, W2, unit)', () => {
  it('within a session ledger order holds, whatever the clock said; across unrelated sessions, the moment', async () => {
    const w = await unitStore()
    for (const e of [line('S', 100, 'SubagentStart'), line('S', 50, 'SubagentStop'), line('T', 75, 'UserPromptSubmit')]) pendHeldEvent(w.dbPath!, e)
    const order: string[] = []
    await settlePendingEvents(w.store!.store.database, w.dbPath!, { graceMs: 0, land: () => true, replay: async (e) => { order.push(e.ledgerId!); return true } })
    expect(order).toEqual(['UserPromptSubmit-T-75', 'SubagentStart-S-100', 'SubagentStop-S-50'])
  })

  it('a failed line holds back its whole family: the sessions a /clear links and a subagent\'s events under another session', async () => {
    const w = await unitStore()
    w.store!.store.database.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run('session_chain:B', JSON.stringify('A'))
    for (const e of [line('A', 1, 'SubagentStart', 'x1'), line('B', 2, 'UserPromptSubmit'), line('C', 3, 'PostToolUse', 'x1'), line('D', 4, 'UserPromptSubmit')]) pendHeldEvent(w.dbPath!, e)
    const replayed: string[] = []
    const r = await settlePendingEvents(w.store!.store.database, w.dbPath!, {
      graceMs: 0, land: () => true,
      replay: async (e) => { if (e.sessionId === 'A') throw new Error('refused for the test'); replayed.push(e.sessionId); return true },
    })
    expect(replayed).toEqual(['D'])
    expect(r.putBack).toBe(3)
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l).sessionId)).toEqual(['A', 'B', 'C'])
  })

  it('the event loop runs between two lines (W3)', async () => {
    const w = await unitStore()
    for (let i = 0; i < 5; i++) pendHeldEvent(w.dbPath!, line(`S${i}`, i, 'UserPromptSubmit'))
    let ran = -1
    let n = 0
    await settlePendingEvents(w.store!.store.database, w.dbPath!, {
      graceMs: 0, land: () => true,
      replay: async () => { if (n === 0) setImmediate(() => { ran = n }); n++; return true },
    })
    expect(ran).toBe(1)
  })
})

describe('the waiting marks (D9, D10, unit)', () => {
  it('a mark is put back when a hook appends a line of its session between the drain\'s read and its unlink (D9)', async () => {
    const w = await unitStore()
    markSessionWaiting(w.dbPath!, 'S')
    clearWaitingMarks(w.dbPath!, { beforeUnlink: () => { markSessionWaiting(w.dbPath!, 'S'); pendHeldEvent(w.dbPath!, line('S', 1, 'SubagentStop')) } })
    expect(sessionsWaiting(w.dbPath!, ['S'])).toBe(true)
  })

  it('the drain\'s cleanup between a hook\'s mark and its event leaves the session waiting once the event is published (#6)', async () => {
    const w = await unitStore()
    markSessionWaiting(w.dbPath!, 'S')
    clearWaitingMarks(w.dbPath!)
    pendHeldEvent(w.dbPath!, line('S', 1, 'SubagentStart'))
    expect(readPendingLines(w.dbPath!)).toHaveLength(1)
    expect(sessionsWaiting(w.dbPath!, ['S'])).toBe(true)
  })

  it('the drain\'s cleanup while a hook is publishing (its event written, not yet linked) leaves the session marked (#6)', async () => {
    const w = await unitStore()
    publicationSeams.afterTemp = () => { clearWaitingMarks(w.dbPath!); expect(sessionsWaiting(w.dbPath!, ['S'])).toBe(true) }
    try { expect(pendHeldEvent(w.dbPath!, line('S', 1, 'SubagentStart'))).toBe('whole') } finally { delete publicationSeams.afterTemp }
    expect(sessionsWaiting(w.dbPath!, ['S'])).toBe(true)
    expect(doorWaitOf(w.dbPath!, 'S')).toEqual({ schema: null, namespace: null })
  })

  it('an event of the session a /clear began waits behind its predecessor\'s waiting events (D10)', async () => {
    const w = await unitStore()
    w.store!.store.database.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run('session_chain:B', JSON.stringify('A'))
    markSessionWaiting(w.dbPath!, 'A')
    expect(doorWaitOf(w.dbPath!, 'B')).toEqual({ schema: null, namespace: null })
    expect(doorWaitOf(w.dbPath!, 'Z')).toBeNull()
  })
})

describe('a shutdown in the middle of the replay counts an attempt only against a line tried before it (X2)', () => {
  const attemptsOf = (w: CaptureWorld): Array<[string, number | undefined]> =>
    readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).map((e) => [e.sessionId, e.attempts])

  it('unit: the line that failed before the stop is counted; the one failing under it and every untried line are put back uncounted, in order', async () => {
    const w = await unitStore()
    for (const s of ['S1', 'S2', 'S3', 'S4', 'S5']) pendHeldEvent(w.dbPath!, line(s, Number(s.slice(1)), 'UserPromptSubmit'))
    let stopping = false
    const tried: string[] = []
    const r = await settlePendingEvents(w.store!.store.database, w.dbPath!, {
      graceMs: 0, land: () => true, stopping: () => stopping,
      replay: async (e) => {
        tried.push(e.sessionId)
        if (e.sessionId === 'S1') throw new Error('refused for the test')
        // S2: the server shuts down while this line replays, the store
        // closing behind it.
        if (e.sessionId === 'S2') { stopping = true; throw new Error('the database connection is not open') }
        return true
      },
    })
    expect(tried).toEqual(['S1', 'S2'])
    expect(r).toMatchObject({ moved: 0, replayed: 0, setAside: 0, putBack: 5 })
    expect(attemptsOf(w)).toEqual([['S1', 1], ['S2', undefined], ['S3', undefined], ['S4', undefined], ['S5', undefined]])
  })

  it('a hook appends a line of the family during the replay, then the shutdown: the put-back lines keep their place ahead of it', async () => {
    const w = await unitStore()
    for (const e of [line('S', 1, 'A'), line('S', 2, 'B'), line('S', 3, 'C')]) pendHeldEvent(w.dbPath!, e)
    let stopping = false
    await settlePendingEvents(w.store!.store.database, w.dbPath!, {
      graceMs: 0, land: () => true, stopping: () => stopping,
      replay: async (e) => {
        if (e.ledgerId === 'A-S-1') { pendHeldEvent(w.dbPath!, line('S', 9, 'Z')); stopping = true }
        return true
      },
    })
    const tried: string[] = []
    await settlePendingEvents(w.store!.store.database, w.dbPath!, { graceMs: 0, land: () => true, stopping: () => false, replay: async (e) => { tried.push(String(e.ledgerId)); return true } })
    expect(tried).toEqual(['B-S-2', 'C-S-3', 'Z-S-9'])
  })

  it('a hook appends a line of the family while a line fails: the failed line and those blocked behind it keep their place ahead of it', async () => {
    const w = await unitStore()
    for (const e of [line('S', 1, 'A'), line('S', 2, 'B'), line('S', 3, 'C')]) pendHeldEvent(w.dbPath!, e)
    await settlePendingEvents(w.store!.store.database, w.dbPath!, {
      graceMs: 0, land: () => true,
      replay: async (e) => {
        if (e.ledgerId === 'A-S-1') { pendHeldEvent(w.dbPath!, line('S', 9, 'Z')); throw new Error('refused for the test') }
        return true
      },
    })
    const tried: string[] = []
    await settlePendingEvents(w.store!.store.database, w.dbPath!, { graceMs: 0, land: () => true, replay: async (e) => { tried.push(String(e.ledgerId)); return true } })
    expect(tried).toEqual(['A-S-1', 'B-S-2', 'C-S-3', 'Z-S-9'])
  })

  it('at the production grace, a failed line keeps its place ahead of a later line of its session claimed in an earlier tick', async () => {
    // GAP_CLAIM_GRACE_MS: a claim is read only once the grace has passed
    // since its rename, so A's put-back and B's claim are never read in the
    // same tick; the put-back must still come first.
    const w = await unitStore()
    const db = w.store!.store.database
    const t = 1_900_000_000_000
    const tried: string[] = []
    let fail = true
    const tick = (now: number): Promise<unknown> => settlePendingEvents(db, w.dbPath!, {
      graceMs: GAP_CLAIM_GRACE_MS, now, land: () => true,
      replay: async (e) => { tried.push(String(e.ledgerId)); if (fail && e.ledgerId === 'A-S-1') { fail = false; throw new Error('refused for the test') } return true },
    })
    pendHeldEvent(w.dbPath!, line('S', 1, 'A'))
    await tick(t)
    pendHeldEvent(w.dbPath!, line('S', 2, 'B'))
    for (const at of [t + 2000, t + 4000, t + 6000, t + 8000]) await tick(at)
    expect(tried).toEqual(['A-S-1', 'A-S-1', 'B-S-2'])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  })

  it('a put-back temp file a crash left between its write and its rename is swept at a tick; one being written now is kept', async () => {
    const w = await unitStore()
    const pending = join(dirname(w.dbPath!), HELD_PENDING_FILE)
    const stray = `${pending}.putback-1234-bdeadbeef`
    const fresh = `${pending}.putback-1234-bfeedface`
    writeFileSync(stray, `${JSON.stringify(line('S', 1, 'A'))}\n`)
    writeFileSync(fresh, `${JSON.stringify(line('S', 2, 'B'))}\n`)
    const old = (Date.now() - PUTBACK_TEMP_STALE_MS - 5000) / 1000
    utimesSync(stray, old, old)
    pendHeldEvent(w.dbPath!, line('S', 3, 'C'))
    const tried: string[] = []
    await settlePendingEvents(w.store!.store.database, w.dbPath!, { graceMs: 0, land: () => true, replay: async (e) => { tried.push(String(e.ledgerId)); return true } })
    expect(tried).toEqual(['C-S-3'])
    expect([existsSync(stray), existsSync(fresh)]).toEqual([false, true])
  })

  it('a drain stopped before its tick replays nothing and counts no attempt against any waiting line', async () => {
    const w = await unitStore()
    // Lines of a hook this build has no replay for: each one tried fails.
    const odd = (s: string, at: number): HeldEvent => ({ ...line(s, at, 'UserPromptSubmit'), door: { hook: 'no-such-hook', shape: 'door', namespace: null, client: 'claude-code', schema: 37 } })
    for (const [s, at] of [['S1', 1], ['S2', 2], ['S3', 3]] as const) pendHeldEvent(w.dbPath!, odd(s, at))
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    loop.stop()
    await loop.ingestBatch()
    expect(attemptsOf(w)).toEqual([['S1', undefined], ['S2', undefined], ['S3', undefined]])
    // The same lines with the drain running: each tried, each counted once.
    await new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 }).ingestBatch()
    expect(attemptsOf(w)).toEqual([['S1', 1], ['S2', 1], ['S3', 1]])
  })
})

describe('the replay through the hooks\' own code (D11, D12, D15)', () => {
  it('a subagent\'s batch account, whose own transaction runs inside the replay\'s, lands its calls with no gap (D11)', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    replayRecordedSession(w, recordedSession('2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson'))
    await adoptCaptureStore(w)
    await ticks(w, 6)
    for (const id of ['toolu_01M7pR8G3pzPXhq8xQkcfzSY', 'toolu_01VCEYEndqs8NLCYxquxWvuZ']) {
      expect(q<{ a: string }>(w, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS a FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", id)).toEqual([{ a: 'a9f2af13f809ba211' }])
    }
    expect(gapTexts(w)).toEqual([])
  }, 300_000)

  it('a start whose role had a brief in effect, replayed after its moment, leaves a gap saying the brief was not handed (D12)', async () => {
    const events = recordedSession('2.1.328', 'agent-tool-resumed-after-summary.ndjson')
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    replayRecordedSession(w, events)
    await adoptCaptureStore(w)
    const role = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_type'])
    await w.store!.insert('build the thing', { metadata: { kind: 'brief', run: 'r1', key: 'k', brief_for: role } })
    await ticks(w, 6)
    const gaps = gapTexts(w).filter((t) => t.includes('Its role had a brief in effect, which was not handed to it.'))
    expect(gaps.length).toBeGreaterThan(0)
    expect(gaps[0]).toContain('waited until this build\'s server had migrated the store')
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'first-moment'")).toEqual([])
  }, 300_000)

  it('a main agent\'s door event is replayed without its captured row staged again (D15)', async () => {
    const events = recordedSession(ONE[0], ONE[1])
    const launch = events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')!
    const w = await windowWorld()
    expect(q(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', launch['tool_use_id'])).toHaveLength(1)
    await adoptCaptureStore(w)
    await ticks(w, 6)
    expect(q(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', launch['tool_use_id'])).toHaveLength(1)
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", launch['tool_use_id'])).toHaveLength(1)
  }, 300_000)

  // G-10 (Neon's second outside review, triage-G-hot): the main agent's
  // launch at a store below this build's schema stages its row before its
  // door waits. When the store refuses that row (a write lock another
  // process holds past the hook's budget; readers free, as the ladder's
  // BEGIN IMMEDIATE leaves them), the launch is kept whole for the replay
  // (D564), never cut to a 500-character gap. The control: no lock, the row
  // staged at 37 and the door alone waiting. The recorded launch through the
  // installed hook, the lock a real process, the store migrated and drained
  // by this build.
  it('G-10: the main agent\'s workflow launch whose staged row a write lock refuses in the window is kept whole: no gap, its row and its run land once at the replay (recorded payload, installed hooks)', async () => {
    const events = recordedSession(ONE[0], ONE[1])
    const line = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const launch = events[line]!
    const run = String((launch['tool_response'] as Record<string, unknown>)['runId'])
    for (const locked of [false, true]) {
      const w = world()
      openCaptureSandbox(w)
      storeAtSchema(w.dbPath!, 37)
      clientRunFilesBeside(w, ONE[0], ONE[1])
      const locker = locked ? await lockStore(w as never, 'writes') : null
      const t0 = Date.now()
      replayRecordedSession(w, events, { lines: (l) => l === line })
      const ms = Date.now() - t0
      if (locker !== null) await killAndReap(locker)
      if (locked) expect(ms).toBeGreaterThan(6_000)
      const kept = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND)
      expect(kept.map((e) => [e.door?.hook, e.door?.shape])).toEqual([['post-tool-use', locked ? 'whole' : 'door']])
      expect(q(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', launch['tool_use_id'])).toHaveLength(locked ? 0 : 1)
      await adoptCaptureStore(w)
      await ticks(w, 6)
      expect(readPendingLines(w.dbPath!)).toEqual([])
      expect(gapTexts(w)).toEqual([])
      expect(q(w, 'SELECT 1 FROM staging WHERE tool_use_id = ?', launch['tool_use_id'])).toHaveLength(1)
      expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", launch['tool_use_id'])).toHaveLength(1)
      expect(q(w, 'SELECT 1 FROM workflow_launches WHERE run = ?', run)).toHaveLength(1)
    }
  }, 300_000)
})

describe('what a reply is a re-capture of (W5, unit)', () => {
  const staged = (w: CaptureWorld, rows: Array<{ role: string; content: string; agentId?: string }>): void => {
    rows.forEach((r, i) => w.store!.store.insertStaging({ sessionId: 's1', role: r.role as 'user', content: r.content, timestamp: i + 1, ...(r.agentId ? { agentId: r.agentId, agentType: 'general-purpose' } : {}) }))
  }
  it('a re-fired Stop repeating the main reply with no turn between is stale', async () => {
    const w = await unitStore()
    staged(w, [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'Waiting for the workflow.' }, { role: 'assistant', content: 'done', agentId: 'a1' }])
    expect(isStaleRecapture(w.dbPath!, 's1', 'Waiting for the workflow.')).toBe(true)
  })
  it('the same words in a later turn are a new reply, whatever subagent rows came between', async () => {
    const w = await unitStore()
    staged(w, [{ role: 'user', content: 'go' }, { role: 'assistant', content: 'Waiting for the workflow.' }, { role: 'assistant', content: 'r', agentId: 'a1' }, { role: 'user', content: '<task-notification>x</task-notification>' }])
    expect(isStaleRecapture(w.dbPath!, 's1', 'Waiting for the workflow.')).toBe(false)
  })
  it('a main reply that reads as a subagent\'s summary is kept (recorded: 2.1.319 parallel-batch, the main "done" after the subagent\'s "done")', async () => {
    const w = await unitStore()
    replayRecordedSession(w, recordedSession('2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson'))
    expect(q(w, "SELECT 1 FROM staging WHERE role = 'assistant' AND tool_name IS NULL AND agent_id IS NULL AND content = 'done'")).toHaveLength(1)
  }, 300_000)
})

describe('what the developer is told while events wait, and of events cut to fit ((c), (d))', () => {
  const sys = (r: ReturnType<typeof replayRecordedSession>): string => String((JSON.parse(r[0]!.stdout[0]!.trim().split('\n').at(-1)!) as Record<string, unknown>)['systemMessage'])
  const events = recordedSession(ONE[0], ONE[1])
  const starts = (l: number): boolean => events[l]!['hook_event_name'] === 'SessionStart'
  const start = (w: CaptureWorld): string => sys(replayRecordedSession(w, events, { lines: starts }))
  const waitingEvents = (w: CaptureWorld): HeldEvent[] => readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND)

  it('a session start while events wait and an older server holds the store says so in one line, once per session (recorded payload, installed hooks)', async () => {
    // The recording's events after its own start: the start replayed below
    // is the first this session sends while events wait.
    const w = await windowWorld((l) => l >= 2 && l <= 12)
    await olderServerHolds(w)
    expect(start(w)).toMatch(/\ntreecontext: this store is still at schema 37, served by an older treecontext; \d+ events wait beside it and are not in searches yet\. Restart every session on this version to let them in\.$/)
    expect(start(w)).not.toContain('wait beside it')
  }, 300_000)

  it('the same events with no server holding the store: no word of an older treecontext, only that this version\'s server will replay them (D1864)', async () => {
    const w = await windowWorld((l) => l >= 2 && l <= 12)
    const said = start(w)
    expect(said).toContain(`\ntreecontext: ${waitingEvents(w).length} events that arrived while this store waited for its upgrade wait for this version's server to replay them, and are not in searches until then.`)
    expect(said).not.toMatch(/older treecontext|Restart every session/)
  }, 300_000)

  it('the first start after an upgrade, its hook ahead of its own server on a store nothing holds: nothing is said, and its start is taken in when the server opens (D1864)', async () => {
    const w = world()
    openCaptureSandbox(w)
    await storeOfAnEarlierBuild(w.dbPath!)
    const said = start(w)
    // The hook met the store below this build's schema, and its start waits.
    expect(q<{ user_version: number }>(w, 'PRAGMA user_version')).toEqual([{ user_version: BETA5_SCHEMA }])
    expect(waitingEvents(w).map((e) => e.door?.hook)).toEqual(['session-start'])
    expect(said).toMatch(/^treecontext/)
    expect(said).not.toMatch(/\bwaits?\b|older treecontext|Restart every session/)
    // Its own server opens the store after the hook, as a client starts them.
    await adoptCaptureStore(w)
    await ticks(w, 3)
    expect(waitingEvents(w)).toEqual([])
    expect(gapTexts(w)).toEqual([])
  }, 300_000)

  it('beside an older server that is running the start says so; after it quit it does not; killed outright, its lease speaks for it until it runs out (D1864)', async () => {
    const older = /\ntreecontext: this store is still at schema 54, served by an older treecontext; 1 event waits beside it and is not in searches yet\. Restart every session on this version to let it in\.$/
    const held = async (): Promise<{ w: CaptureWorld; server: OlderServer }> => {
      const w = world()
      openCaptureSandbox(w)
      await storeOfAnEarlierBuild(w.dbPath!)
      return { w, server: await olderServerHolds(w) }
    }
    const running = await held()
    expect(start(running.w)).toMatch(older)
    const quit = await held()
    await quit.server.quit()
    expect(start(quit.w)).not.toMatch(/older treecontext|waits beside/)
    const killed = await held()
    await killed.server.killed()
    expect(start(killed.w)).toMatch(older)
    const after = await held()
    await after.server.killed()
    const raw = new DatabaseSync(after.w.dbPath!)
    try { raw.prepare('UPDATE leases SET heartbeat_at = heartbeat_at - ttl_secs - 1').run() } finally { raw.close() }
    expect(start(after.w)).not.toMatch(/older treecontext|waits beside/)
  }, 300_000)

  it('a retention sweep\'s lease left by a kill names no older server (D1864)', async () => {
    const w = world()
    openCaptureSandbox(w)
    await storeOfAnEarlierBuild(w.dbPath!)
    const raw = new DatabaseSync(w.dbPath!)
    try {
      new LeaseClient(openNodeSqlite(raw), { pid: process.pid, host: 'here' }).tryAcquire('sweep:project', SWEEP_LEASE_TTL_SECS)
      raw.prepare('UPDATE leases SET heartbeat_at = heartbeat_at - 200').run()
      expect(leaseHolders(openNodeSqlite(raw)).map((l) => [l.role, l.live])).toEqual([['sweep:project', true]])
    } finally { raw.close() }
    expect(start(w)).not.toMatch(/older treecontext|waits beside/)
  }, 300_000)

  it('at this build\'s own schema, its own server holding the store and another session\'s event waiting, no older treecontext is named (D1864)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const raw = new DatabaseSync(w.dbPath!)
    try { new LeaseClient(openNodeSqlite(raw), { pid: process.pid, host: 'here' }).tryAcquire('ns:project', NS_LEASE_TTL_SECS) } finally { raw.close() }
    pendOutageEvent(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', session_id: 'another', prompt: 'waits' }, Date.now() / 1000)
    const said = start(w)
    expect(said).toContain('treecontext: 1 event that arrived while this store waited for its upgrade waits for this version\'s server to replay it')
    expect(said).not.toMatch(/older treecontext|Restart every session/)
  }, 300_000)

  it('events cut to fit leave one gap row for their session, the marks on the rows themselves', async () => {
    const w = await windowWorld()
    // The window past its soft bound: every waiting door event as the hook
    // pends it there.
    const lines = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l))
    rmSync(join(dirname(w.dbPath!), HELD_PENDING_DIR), { recursive: true })
    let cut = 0
    for (const e of lines) {
      const p = JSON.parse(e.payload) as Record<string, unknown>
      const field = p['hook_event_name'] === 'PostToolUse' ? 'tool_response' : p['hook_event_name'] === 'SubagentStop' ? 'last_assistant_message' : null
      if (e.kind === DOOR_EVENT_KIND && e.agentId === AGENT && field !== null) {
        // A long output, as a busy window's would be.
        p[field] = field === 'tool_response' ? { ...(p[field] as Record<string, unknown>), stdout: 'o'.repeat(6000) } : `${String(p[field])}${'r'.repeat(6000)}`
        pendHeldEvent(w.dbPath!, { ...e, payload: JSON.stringify(p) }, { soft: 0, hard: 1 << 30 })
        cut++
      } else pendHeldEvent(w.dbPath!, e)
    }
    expect(cut).toBeGreaterThan(1)
    await adoptCaptureStore(w)
    await ticks(w, 6)
    const gaps = gapTexts(w)
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toContain(`${cut} of its events waited through the upgrade cut to fit the ledger beside the store`)
    const marked = q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", AGENT).map((r) => decodeContent(r.content))
    expect(marked.some((t) => t.includes('cut while waiting for this version\'s upgrade'))).toBe(true)
  }, 300_000)
})
