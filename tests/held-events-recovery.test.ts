/**
 * The held events' recovery (D564, D565, D706): what the drain does with an
 * event kept beside the store, so that nothing kept is lost, counted twice,
 * landed in the wrong place or acknowledged before it is written. Each case
 * is a finding of the beta.5 gate's review, pinned at its correct state.
 * The client's events are the recordings' (2.1.328), fired through the
 * installed hooks where a hook's own behaviour is the point.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { climbTo44 } from './helpers/store-at-44.js'
import { nodeTsArgs } from './helpers/cli-spawn.js'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf } from './journal/standins.js'
import { drain, openWorkflow, rowsOf } from './journal/steps/journal-workflow-outage.steps.js'
import { gapLedgerPaths, ledgerPaths, recordHookGap, claimHookGaps } from '../src/hooks/gap-ledger.js'
import {
  DOOR_EVENT_KIND, HELD_LAND_ATTEMPTS, HELD_PENDING_DIR, HELD_PENDING_FILE, HELD_SET_ASIDE_FILE, eventLedgerId, insertHeldEvent, pendHeldEvent, readPendingLines,
  settlePendingEvents, settlePendingHeldEvents, sessionOutageOf, type HeldEvent, addToReplayReport, takeReplayReport, countNotKeptGap, countCutEvent, cutGapOfSession, settleCutGaps,
} from '../src/persistence/held-events.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { writeSessionNamespaceAnnotation } from '../src/session-beacon.js'
import { publicationSeams } from '../src/persistence/pending-events.js'
import { homeEnv } from './helpers/home.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { cleanup.push(f) } })
const LONG = 120_000
const MAIN = recordedSession('2.1.328', 'main-turn-refused.ndjson')
const ofKind = (kind: string): Record<string, unknown> => MAIN.find((e) => e['hook_event_name'] === kind)!

/** A store at this build's schema in a directory of its own. */
function store(prefix: string): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'treecontext.db')
  climbTo44(path, 52)
  return { dir, path }
}

/** A recorded event fired through the command install wrote for it. */
function fire(w: CaptureWorld, recorded: Record<string, unknown>): void {
  const payload = { ...recorded, cwd: w.proj, transcript_path: join(w.proj!, 'session.jsonl') }
  const cmd = installedCommandsFor(payload).filter((c) => hookDispatchOf(c) !== null)[0]!
  const input = join(w.home!, 'input.json')
  writeFileSync(input, JSON.stringify(payload))
  const fd = openSync(input, 'r')
  try {
    const r = spawnSync(process.execPath, nodeTsArgs(resolve('src/server/cli.ts'), ['hook', hookDispatchOf(cmd)!, ...hookArgsOf(cmd)]), {
      cwd: w.proj, env: { ...homeEnv(w.home!), TMPDIR: process.env['TMPDIR'], PATH: process.env['PATH'] },
      stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 15_000,
    })
    expect(r.status, r.stderr).toBe(0)
  } finally { closeSync(fd) }
}

describe('a held event\'s identity (#5)', () => {
  it('two prompts asked alike in two turns, each with its own prompt id, are two held occurrences', () => {
    const { path } = store('held-id-')
    const db = openNodeSqlite(path)
    try {
      for (const [at, promptId] of [[100, 'p1'], [200, 'p2']] as const) {
        const input = { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'Explain the <task-notification> element.', prompt_id: promptId }
        insertHeldEvent(db, { kind: DOOR_EVENT_KIND, sessionId: 'S1', payload: JSON.stringify(input), receivedAt: at, cut: null, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, at) })
      }
      expect(db.prepare('SELECT received_at FROM held_events ORDER BY received_at').all()).toEqual([{ received_at: 100 }, { received_at: 200 }])
    } finally { db.close() }
  })

  it('two copies of one prompt (one prompt id), received apart and pended each, are held once; two prompt ids of the same words, twice', () => {
    const { path } = store('held-id-copy-')
    const db = openNodeSqlite(path)
    try {
      const prompt = (promptId: string) => ({ session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'Run the tests again.', prompt_id: promptId })
      const held = (input: Record<string, unknown>, at: number): boolean =>
        insertHeldEvent(db, { kind: DOOR_EVENT_KIND, sessionId: 'S1', payload: JSON.stringify(input), receivedAt: at, cut: null, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, at) })
      expect([held(prompt('p1'), 100), held(prompt('p1'), 105)]).toEqual([true, false])
      expect(held(prompt('p2'), 200)).toBe(true)
      expect(db.prepare('SELECT received_at FROM held_events ORDER BY received_at').all()).toEqual([{ received_at: 100 }, { received_at: 200 }])
    } finally { db.close() }
  })

  it('C-1: two prompts of one turn share a prompt id (the recordings) and are two held occurrences; a second copy of either is still held once', () => {
    const pairs: Array<[string, string, number, number]> = [
      ['2.1.328', 'workflow-relaunch-of-finished-run.ndjson', 15, 19],
      ['2.1.327', 'agent-tool-failures-and-turn-limits.ndjson', 3, 25],
    ]
    for (const [version, file, a, b] of pairs) {
      // The recording's line numbers count its events (1-based); a prompt is found by its line.
      const lines = readFileSync(join(resolve('tests/fixtures/claude-code-hooks'), version, file), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>)
      const [first, second] = [lines[a - 1]!, lines[b - 1]!]
      expect(first['hook_event_name']).toBe('UserPromptSubmit')
      expect(second['hook_event_name']).toBe('UserPromptSubmit')
      expect(first['prompt_id']).toBe(second['prompt_id'])
      expect(first['prompt']).not.toBe(second['prompt'])
      const { path } = store('held-id-turn-')
      const db = openNodeSqlite(path)
      try {
        const held = (input: Record<string, unknown>, at: number): boolean =>
          insertHeldEvent(db, { kind: DOOR_EVENT_KIND, sessionId: String(input['session_id']), payload: JSON.stringify(input), receivedAt: at, cut: null, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, at) })
        expect([held(first, 100), held(second, 110), held(first, 120), held(second, 130)]).toEqual([true, true, false, false])
      } finally { db.close() }
    }
  })

  it('a prompt with no prompt id that only mentions the element keeps a receipt\'s own id; one that is a notification is named by its text', () => {
    const mention = { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: 'Explain the <task-notification> element.' }
    expect(eventLedgerId(DOOR_EVENT_KIND, mention, 1)).not.toBe(eventLedgerId(DOOR_EVENT_KIND, mention, 2))
    const note = { session_id: 'S1', hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>\n<task-id>t1</task-id>\n<status>completed</status>\n</task-notification>' }
    expect(eventLedgerId(DOOR_EVENT_KIND, note, 1)).toBe(eventLedgerId(DOOR_EVENT_KIND, note, 2))
  })
})

describe('the replay window\'s report (#67)', () => {
  it('an increment another connection commits between the take\'s read and its clear is told, now or at the next take', () => {
    const { path } = store('held-report-')
    const db = new DatabaseSync(path)
    const other = new DatabaseSync(path)
    try {
      addToReplayReport(db, { replayed: 1 })
      const interleave = { prepare(sql: string) {
        if (sql.startsWith('DELETE FROM store_config') && sql.includes('RETURNING')) addToReplayReport(other, { replayed: 1 })
        return db.prepare(sql)
      } }
      const first = takeReplayReport(interleave as never, 'S1')?.replayed ?? 0
      const next = takeReplayReport(db, 'S2')?.replayed ?? 0
      expect(first + next).toBe(2)
      addToReplayReport(db, { gaps: 1 })
      addToReplayReport(db, { gaps: 2, setAside: 1 })
      expect(takeReplayReport(db)).toMatchObject({ replayed: 0, gaps: 3, setAside: 1, notKept: 0 })
    } finally { other.close(); db.close() }
  })
})

describe('the replay window\'s report, and the notes of the losses it counted (D984)', () => {
  it('a loss another server counts between the take\'s two deletes is never split from its note: the report over-counts nothing', () => {
    const { path } = store('held-report-notes-')
    const db = new DatabaseSync(path)
    const other = new DatabaseSync(path)
    try {
      countNotKeptGap(db as never, 'g1')
      let attempted = false
      const interleave = { prepare(sql: string) {
        // The take's second statement (the counted notes), reached: another server counts a loss now.
        if (sql.includes('gap_counted') === false && sql.startsWith('DELETE FROM store_config WHERE key >= ?')) { attempted = true; try { countNotKeptGap(other as never, 'g2') } catch { /* the take holds the store: it waits for its turn */ } }
        return db.prepare(sql)
      }, exec: (sql: string) => db.exec(sql), get isTransaction() { return db.isTransaction } }
      expect(takeReplayReport(interleave as never, 'S1')).toMatchObject({ notKept: 1 })
      expect(attempted).toBe(true)
      // What is left is whole: a count in the report for each note, nothing for a note the take deleted.
      countNotKeptGap(other as never, 'g2')
      const notes = (db.prepare("SELECT key FROM store_config WHERE key LIKE 'gap\\_counted:%' ESCAPE '\\'").all() as unknown[]).length
      const report = db.prepare("SELECT json_extract(value, '$.notKept') AS n FROM store_config WHERE key = 'door_replay_report'").get() as { n: number } | undefined
      expect([notes, report?.n ?? 0]).toEqual([1, 1])
    } finally { other.close(); db.close() }
  })
})

describe('a session\'s cut-field gap (#30)', () => {
  it('a gap no ledger takes leaves the count, and a later tick writes it once a ledger takes it', () => {
    const { path } = store('held-cut-')
    const db = new DatabaseSync(path)
    try {
      countCutEvent(db, 'S1', ['tool_response'], 10)
      const places = gapLedgerPaths(path)
      for (const p of places) mkdirSync(p)
      try {
        expect(cutGapOfSession(db, path, 'S1')).toBe(false)
        expect(db.prepare("SELECT 1 AS k FROM store_config WHERE key = 'door_cut:S1'").get()).toEqual({ k: 1 })
      } finally { for (const p of places) rmSync(p, { recursive: true }) }
      settleCutGaps(db, path)
      const claim = claimHookGaps(path, { graceMs: 0 })
      expect(claim.gaps.map((g) => g.hook)).toEqual(['upgrade-window'])
      claim.done()
      expect(db.prepare("SELECT 1 FROM store_config WHERE key = 'door_cut:S1'").get()).toBeUndefined()
      expect(takeReplayReport(db)).toMatchObject({ gaps: 1 })
    } finally { db.close() }
  })
})

describe('a replay whose captured row cannot be staged (#2)', () => {
  it('rolls back whole: no receipt, and the event replays once the failure is gone', async () => {
    const { path } = store('held-replay-')
    const db = new DatabaseSync(path)
    const replayer = new DoorReplayer(db, path)
    try {
      const held = {
        kind: DOOR_EVENT_KIND, sessionId: String(ofKind('UserPromptSubmit')['session_id']), payload: JSON.stringify(ofKind('UserPromptSubmit')), cut: null, receivedAt: 1, ledgerId: 'retry-me',
        door: { hook: 'user-prompt-submit', shape: 'whole' as const, namespace: null, client: 'claude-code', schema: 37 },
      }
      db.exec("CREATE TRIGGER fail_stage BEFORE INSERT ON staging BEGIN SELECT RAISE(ABORT, 'transient failure'); END")
      await expect(replayer.replay(held)).rejects.toThrow(/transient failure/)
      expect(db.prepare('SELECT ledger_id FROM held_events').all()).toEqual([])
      db.exec('DROP TRIGGER fail_stage')
      expect(await replayer.replay(held)).toBe(true)
      expect(db.prepare("SELECT role FROM staging").all()).toEqual([{ role: 'user' }])
    } finally { await replayer.close(); db.close() }
  })
})

describe('a store refusing every writer for a while (#27)', () => {
  it('more lock refusals than an event\'s attempts spend none of them: the event lands once the lock is gone', async () => {
    const { path } = store('held-busy-')
    const db = new DatabaseSync(path)
    const locker = new DatabaseSync(path)
    try {
      db.exec('PRAGMA busy_timeout = 0')
      expect(pendHeldEvent(path, { kind: 'stop-failure', sessionId: 'S1', receivedAt: 100, payload: JSON.stringify(ofKind('StopFailure')) })).toBe('whole')
      locker.exec('BEGIN IMMEDIATE')
      for (let n = 0; n < HELD_LAND_ATTEMPTS + 1; n++) {
        await settlePendingEvents(db, path, { graceMs: 0, now: Date.now() + n * 10_000, land: (e) => insertHeldEvent(db, e), replay: () => { throw new Error('no door event') } })
      }
      locker.exec('ROLLBACK')
      expect(ledgerPaths(path, HELD_SET_ASIDE_FILE).some((p) => existsSync(p))).toBe(false)
      await settlePendingEvents(db, path, { graceMs: 0, now: Date.now() + 100_000, land: (e) => insertHeldEvent(db, e), replay: () => { throw new Error('no door event') } })
      expect(db.prepare('SELECT kind FROM held_events').all()).toEqual([{ kind: 'stop-failure' }])
      expect(readPendingLines(path)).toEqual([])
    } finally { locker.close(); db.close() }
  })
})

describe('a lock refusal met after the event\'s own transaction began (#27, the review of 2a)', () => {
  it('is the event\'s own failure: it spends its attempts and is set aside whole, and the other sessions\' events land meanwhile', async () => {
    const { path } = store('held-own-busy-')
    const db = openNodeSqlite(path)
    const other = new DatabaseSync(path)
    try {
      other.exec('PRAGMA busy_timeout = 0')
      for (const [s, id] of [['S1', 'stuck'], ['S2', 'fine']] as const) {
        expect(pendHeldEvent(path, { kind: 'stop-failure', sessionId: s, receivedAt: 100, payload: JSON.stringify(ofKind('StopFailure')), ledgerId: id })).toBe('whole')
      }
      // The event's work writes through a second connection while its own
      // transaction holds the write lock: a real SQLITE_BUSY, after the BEGIN.
      const land = (e: HeldEvent): boolean => db.transaction(() => {
        const fresh = insertHeldEvent(db, e)
        if (e.ledgerId === 'stuck') other.exec("INSERT INTO store_config (key, value) VALUES ('x', 'y')")
        return fresh
      })
      for (let n = 0; n < HELD_LAND_ATTEMPTS; n++) {
        await settlePendingEvents(db, path, { graceMs: 0, land, replay: async () => false })
      }
      expect(db.prepare('SELECT ledger_id FROM held_events').all()).toEqual([{ ledger_id: 'fine' }])
      expect(readPendingLines(path)).toEqual([])
      const aside = readFileSync(ledgerPaths(path, HELD_SET_ASIDE_FILE).find((p) => existsSync(p))!, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as HeldEvent & { attempts: number })
      expect(aside.map((a) => [a.ledgerId, a.attempts, a.payload])).toEqual([['stuck', HELD_LAND_ATTEMPTS, JSON.stringify(ofKind('StopFailure'))]])
    } finally { other.close(); db.close() }
  })
})

describe('an outage\'s lost events, counted (#29)', () => {
  it('a claim read again after a crash does not hide the next lost event of the same lane: both are counted', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.dbPath!
    const gap = { sessionId: 'S1', hook: 'stop', outage: true, outageId: 'O', error: 'readonly', lost: 'turn' }
    expect(recordHookGap(db, { ...gap, at: 100, id: 'first' })).toBe(true)
    const [live] = gapLedgerPaths(db)
    const first = readFileSync(live!)
    await drain(db)
    // The claim a crash left after the commits and before the unlink.
    writeFileSync(`${live!}.claimed-1-42`, first)
    expect(recordHookGap(db, { ...gap, at: 110, id: 'second' })).toBe(true)
    await drain(db)
    expect(rowsOf(db, "SELECT json_extract(value, '$.lost') AS n FROM store_config WHERE key = 'journal_outage:S1:O'")).toEqual([{ n: 2 }])
    expect(rowsOf(db, "SELECT json_extract(metadata_json, '$.gap_id') AS id FROM nodes WHERE source_label = 'capture-gap' ORDER BY created_at")).toEqual([{ id: 'first' }, { id: 'second' }])
    expect(existsSync(`${live!}.claimed-1-42`)).toBe(false)
  }, LONG)
})

describe('an outage\'s lost event whose gap row landed before a crash (#29)', () => {
  it('the loss is counted once, at the next drain, from the row already there', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.dbPath!
    expect(recordHookGap(db, { sessionId: 'S1', hook: 'stop', outage: true, outageId: 'O', error: 'readonly', lost: 'turn', at: 100, id: 'only' })).toBe(true)
    // The crash: the row commits, the count's transaction does not.
    const raw = new DatabaseSync(db)
    try { raw.exec("CREATE TRIGGER no_count BEFORE INSERT ON store_config WHEN NEW.key LIKE 'gap_member:%' BEGIN SELECT RAISE(ABORT, 'killed before the count'); END") } finally { raw.close() }
    await drain(db)
    expect(rowsOf(db, "SELECT json_extract(metadata_json, '$.gap_id') AS id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([{ id: 'only' }])
    expect(rowsOf(db, "SELECT 1 FROM store_config WHERE key = 'journal_outage:S1:O'")).toEqual([])
    const again = new DatabaseSync(db)
    try { again.exec('DROP TRIGGER no_count') } finally { again.close() }
    await drain(db)
    await drain(db)
    expect(rowsOf(db, "SELECT json_extract(value, '$.lost') AS n FROM store_config WHERE key = 'journal_outage:S1:O'")).toEqual([{ n: 1 }])
    expect(rowsOf(db, "SELECT 1 FROM nodes WHERE source_label = 'capture-gap'")).toHaveLength(1)
  }, LONG)
})

describe('a failure that meets an outage first (#23)', () => {
  it('marks its session with the outage, the store\'s refusal its cause, beside the event it keeps', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.dbPath!
    chmodSync(db, 0o444)
    try {
      fire(w, { ...ofKind('StopFailure'), session_id: 'S-first' })
    } finally { chmodSync(db, 0o600) }
    expect(readPendingLines(db)).toHaveLength(1)
    expect(sessionOutageOf(db, ['S-first'])).toMatchObject({ refusal: expect.stringMatching(/readonly/) })
    expect(sessionOutageOf(db, ['S-other'])).toBeNull()
  }, LONG)
})

describe('a held failure\'s namespace (#28)', () => {
  it('a failure that waited out a read-only store lands in the namespace its session\'s live failure lands in', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.dbPath!
    for (const s of ['S1', 'S2']) writeSessionNamespaceAnnotation(db, s, 'alpha', 'status-echo')
    fire(w, { ...ofKind('StopFailure'), session_id: 'S1' })
    chmodSync(db, 0o444)
    try {
      fire(w, { ...ofKind('StopFailure'), session_id: 'S2' })
      expect(readPendingLines(db)).toHaveLength(1)
    } finally { chmodSync(db, 0o600) }
    // The server's drain: a journal per namespace (server.ts storeFor).
    await drainStaging(w)
    expect(rowsOf(db, `SELECT session_key, namespace FROM nodes JOIN trees USING (tree_id)
      WHERE json_extract(metadata_json, '$.kind') = 'turn-failed' ORDER BY session_key`))
      .toEqual([{ session_key: 'S1', namespace: 'alpha' }, { session_key: 'S2', namespace: 'alpha' }])
  }, LONG)
})

describe('a failed retry whose replacement no place takes (#1)', () => {
  it('keeps the original claim: the event is still pending, and lands once the disk takes writes again', async () => {
    const fs = (await import('node:fs')).default
    const { syncBuiltinESMExports } = await import('node:module')
    const { vi } = await import('vitest')
    const { path } = store('held-retry-')
    const db = openNodeSqlite(path)
    try {
      const start = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson').find((e) => e['hook_event_name'] === 'SubagentStart')!
      expect(pendHeldEvent(path, { kind: 'stop-failure', sessionId: String(start['session_id']), payload: JSON.stringify(start), cut: null, receivedAt: 1, ledgerId: 'L1' })).toBe('whole')
      const full = (): never => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }) }
      vi.spyOn(fs, 'writeFileSync').mockImplementation(full)
      vi.spyOn(fs, 'appendFileSync').mockImplementation(full)
      syncBuiltinESMExports()
      try {
        const r = await settlePendingEvents(db, path, { graceMs: 0, land: () => { throw new Error('a refused act') }, replay: async () => false })
        expect(r.putBack).toBe(1)
      } finally { vi.restoreAllMocks(); syncBuiltinESMExports() }
      expect(readPendingLines(path)).toHaveLength(1)
      await settlePendingEvents(db, path, { graceMs: 0, now: Date.now() + 10_000, land: (e) => insertHeldEvent(db, e), replay: async () => false })
      expect(db.prepare('SELECT ledger_id FROM held_events').all()).toEqual([{ ledger_id: 'L1' }])
      expect(readPendingLines(path)).toEqual([])
    } finally { db.close() }
  })
})

describe('an event published while the drain runs (#22)', () => {
  it('a drain that runs to its end between a hook writing its event and publishing it neither loses it nor reads it half done', async () => {
    const { path } = store('held-publish-')
    const db = new DatabaseSync(path)
    try {
      const failure = { kind: 'stop-failure', sessionId: 'S1', receivedAt: 100, payload: JSON.stringify(ofKind('StopFailure')), ledgerId: 'late' }
      const drainNow = (): void => { settlePendingHeldEvents(db as never, path, { graceMs: 0 }); settlePendingHeldEvents(db as never, path, { graceMs: 0 }) }
      publicationSeams.afterTemp = drainNow
      try { expect(pendHeldEvent(path, failure)).toBe('whole') } finally { delete publicationSeams.afterTemp }
      expect(readPendingLines(path)).toHaveLength(1)
      expect(db.prepare('SELECT ledger_id FROM held_events').all()).toEqual([])
      drainNow()
      expect(db.prepare('SELECT ledger_id FROM held_events').all()).toEqual([{ ledger_id: 'late' }])
      expect(readPendingLines(path)).toEqual([])
    } finally { db.close() }
  })
})

describe('an event kept in the temp directory and a later one kept beside the store (#26)', () => {
  it('the workflow\'s launch, kept in the temp directory, is replayed before its result kept beside the store: the launch closes at the result', async () => {
    const w = world()
    const wo = await openWorkflow(w, 1)
    const db = w.dbPath!
    fire(w, wo.events.find((e) => e['hook_event_name'] === 'SessionStart')!)
    // Beside the store, nothing can be kept (the ledger file's place and
    // the pending directory's both taken by what is not one).
    const [legacy] = ledgerPaths(db, HELD_PENDING_FILE)
    const [primary, fallback] = ledgerPaths(db, HELD_PENDING_DIR)
    chmodSync(db, 0o444)
    try {
      mkdirSync(legacy!)
      writeFileSync(primary!, '')
      fire(w, wo.events[wo.outageFrom - 1]!)
      expect(existsSync(fallback!)).toBe(true)
      rmSync(legacy!, { recursive: true })
      rmSync(primary!)
      fire(w, wo.events[wo.resultLine]!)
      expect(existsSync(primary!)).toBe(true)
    } finally { chmodSync(db, 0o600) }
    await drain(db)
    expect(rowsOf(db, "SELECT json_extract(payload,'$.replayed_by') AS hook FROM held_events ORDER BY id"))
      .toEqual([{ hook: 'post-tool-use' }, { hook: 'user-prompt-submit' }])
    expect(rowsOf(db, 'SELECT ended_at IS NOT NULL AS ended FROM workflow_launches WHERE task_id=?', wo.task)).toEqual([{ ended: 1 }])
    expect(readPendingLines(db)).toEqual([])
  }, LONG)
})

/** Take the report through `handle`, with another connection counting a loss between the take's two deletes. */
function takeWithInterleave(path: string, handle: { prepare(sql: string): unknown }, extra: Record<string, unknown>): [number, number] {
  const other = new DatabaseSync(path)
  try {
    const seed = new DatabaseSync(path)
    try { countNotKeptGap(seed as never, 'g1') } finally { seed.close() }
    const interleave = {
      prepare(sql: string) {
        if (sql.startsWith('DELETE FROM store_config WHERE key >= ?')) { try { countNotKeptGap(other as never, 'g2') } catch { /* held: waits its turn */ } }
        return handle.prepare(sql)
      },
      ...extra,
    }
    takeReplayReport(interleave as never, 'S1')
    countNotKeptGap(other as never, 'g2')
    const notes = (other.prepare("SELECT key FROM store_config WHERE key LIKE 'gap\\_counted:%' ESCAPE '\\'").all() as unknown[]).length
    const report = other.prepare("SELECT json_extract(value, '$.notKept') AS n FROM store_config WHERE key = 'door_replay_report'").get() as { n: number } | undefined
    return [notes, report?.n ?? 0]
  } finally { other.close() }
}

describe('takeReplayReport\'s one write, by handle kind (E-2)', () => {
  it('a raw DatabaseSync (the hook\'s handle): the note and its count stay together', () => {
    const path = store('e2-').path
    const db = new DatabaseSync(path)
    try {
      expect(takeWithInterleave(path, db, { exec: (s: string) => db.exec(s), get isTransaction() { return db.isTransaction } })).toEqual([1, 1])
    } finally { db.close() }
  })

  it('a NodeSqliteDatabase handle: the two deletes are not one write (the hook passes a raw handle; this one is the test-only twin)', () => {
    const path = store('e2-').path
    const db = openNodeSqlite(path)
    try {
      const h = db as unknown as { exec(s: string): void; inTransaction: boolean }
      expect(takeWithInterleave(path, db as never, { exec: (s: string) => h.exec(s), get inTransaction() { return h.inTransaction } })).toEqual([1, 1])
    } finally { db.close() }
  })

  it('a NodeSqliteDatabase handle whose take throws inside the write: the transaction is rolled back, and a second write gets through', () => {
    const path = store('e2-').path
    const db = openNodeSqlite(path)
    try {
      const h = db as unknown as { exec(s: string): void; inTransaction: boolean }
      const failing = {
        prepare(sql: string) {
          if (sql.startsWith('DELETE FROM store_config WHERE key >= ?')) throw new Error('the second delete failed')
          return (db as unknown as { prepare(s: string): unknown }).prepare(sql)
        },
        exec: (s: string) => h.exec(s),
        get inTransaction() { return h.inTransaction },
      }
      expect(() => takeReplayReport(failing as never, 'S1')).toThrow('the second delete failed')
      expect(h.inTransaction).toBe(false)
      const other = new DatabaseSync(path)
      try { expect(() => countNotKeptGap(other as never, 'g9')).not.toThrow() } finally { other.close() }
    } finally { db.close() }
  })
})
