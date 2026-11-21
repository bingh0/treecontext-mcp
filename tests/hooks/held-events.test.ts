/**
 * The client's session-end and failure events, held (D519, D607, D637,
 * D647; migration 038): implementation pins beside the two charter
 * scenarios of features/journal-workflow-continuity.feature that bind
 * install's wiring and doctor's row.
 *
 * What these pin: each event, as Claude Code 2.1.327 sent it (recorded),
 * replayed through the commands the block install writes, reaches its own
 * hook, which prints nothing, exits 0 and holds the payload whole in
 * `held_events` under its kind (a subagent's failure under its agent id and
 * type), staging nothing, so no drain of any build reads it; on a store
 * below schema 038 the event waits whole beside the store until this
 * build's drain moves it in, once; a payload with no session holds nothing;
 * a held failure does not defeat the
 * Stop hook's stale-recapture guard; the kept payload is always valid JSON
 * under the per-row cap. What the journal does with either event is the
 * later units'.
 *
 * Payloads marked "recorded" are lines of tests/fixtures/claude-code-hooks
 * as the client wrote them; one marked "constructed" is written here to
 * reach a branch no recording holds, and is never called the client's.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, it, expect, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { gapLedgerPaths } from '../../src/hooks/gap-ledger.js'
import { heldEventContent } from '../../src/hooks/held-event.js'
import { SESSION_END_KIND, STOP_FAILURE_KIND, HELD_EVENTS_TABLE, HELD_PENDING_FILE, pendHeldEvent, settlePendingHeldEvents } from '../../src/persistence/held-events.js'
import { IngestionLoop } from '../../src/server/ingestion.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { STORE_SAFETY_CAP } from '../../src/persistence/capture-constants.js'
import { openCaptureWorld, adoptCaptureStore, runHook, type CaptureWorld } from '../journal/capture-harness.js'
import { recordedSession, replayRecordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf } from '../journal/standins.js'
import { sandboxedSpawnEnv, nodeTsArgs, CLI_TS } from '../helpers/cli-spawn.js'
import { TS_ROOT } from '../journal/proc.js'

const ENDINGS = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
const TERMINAL = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
const lineOf = (events: Array<Record<string, unknown>>, pred: (e: Record<string, unknown>) => boolean): number => {
  const i = events.findIndex(pred)
  if (i < 0) throw new Error('no such recorded line')
  return i
}
const FAILURE = lineOf(ENDINGS, (e) => e['hook_event_name'] === 'StopFailure')
const CLEAR = lineOf(TERMINAL, (e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')

const cleanups: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanups.splice(0).reverse()) await f() })
function world(): CaptureWorld {
  return { defer: (f: () => unknown) => { cleanups.push(f) } } as unknown as CaptureWorld
}
function rows(path: string, sql: string): Array<Record<string, unknown>> {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(sql).all() as Array<Record<string, unknown>> } finally { db.close() }
}
function gaps(path: string): Array<Record<string, unknown>> {
  return gapLedgerPaths(path).filter(existsSync).flatMap((p) => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>))
}
/** A store below schema 038, as an earlier build's server left it: one
 *  journal row (so no hook takes it for a fresh store), no held_events. */
async function storeAt037(w: CaptureWorld): Promise<void> {
  await openCaptureWorld(w)
  await w.store!.insert('a row from before', { metadata: {} })
  await w.store!.close()
  const db = new DatabaseSync(w.dbPath!)
  db.exec(`DROP TABLE ${HELD_EVENTS_TABLE}; PRAGMA user_version = 37`)
  db.close()
}

describe('the two events reach their hooks through the block install writes (recorded payloads)', () => {
  it('a SessionEnd is held whole under its kind, nothing staged, the hook silent', async () => {
    const w = world()
    await openCaptureWorld(w)
    const [r] = replayRecordedSession(w, TERMINAL, { lines: (l) => l === CLEAR })
    expect(r!.hooks).toEqual(['session-end'])
    expect(r!.stdout).toEqual([''])
    const held = rows(w.dbPath!, `SELECT * FROM ${HELD_EVENTS_TABLE}`)
    expect(held).toHaveLength(1)
    expect(held[0]!['kind']).toBe('session-end')
    expect(held[0]!['session_id']).toBe(TERMINAL[CLEAR]!['session_id'])
    expect(held[0]!['agent_id']).toBeNull()
    expect(held[0]!['cut']).toBeNull()
    expect(JSON.parse(String(held[0]!['payload']))).toEqual(r!.payload)
    expect(Number(held[0]!['received_at'])).toBeGreaterThanOrEqual(r!.startedAt - 0.01)
    expect(Number(held[0]!['received_at'])).toBeLessThanOrEqual(r!.endedAt + 0.01)
    // Not in staging, in any role: no drain, of this build or an earlier
    // one, reads a held event.
    expect(rows(w.dbPath!, 'SELECT id FROM staging')).toEqual([])
    expect(gaps(w.dbPath!)).toEqual([])
  })

  it('a subagent\'s StopFailure is held under the subagent\'s id and type, with the client\'s error', async () => {
    const w = world()
    await openCaptureWorld(w)
    const [r] = replayRecordedSession(w, ENDINGS, { lines: (l) => l === FAILURE })
    expect(r!.hooks).toEqual(['stop-failure'])
    expect(r!.stdout).toEqual([''])
    const held = rows(w.dbPath!, `SELECT * FROM ${HELD_EVENTS_TABLE}`)
    expect(held).toHaveLength(1)
    expect(held[0]!['kind']).toBe('stop-failure')
    expect(held[0]!['agent_id']).toBe(ENDINGS[FAILURE]!['agent_id'])
    expect(held[0]!['agent_type']).toBe('workflow-subagent')
    expect((JSON.parse(String(held[0]!['payload'])) as Record<string, unknown>)['error']).toBe('model_not_found')
    expect(rows(w.dbPath!, 'SELECT id FROM staging')).toEqual([])
  })

  it('the kinds are the names later units read', () => {
    expect([SESSION_END_KIND, STOP_FAILURE_KIND]).toEqual(['session-end', 'stop-failure'])
  })
})

describe('a store an earlier build\'s server left below schema 038: the event waits beside the store, whole, until this build\'s drain moves it in', () => {
  it('the real hooks, fired with the recorded events, pend both and stage nothing; the drain moves each in once (recorded payloads)', async () => {
    const w = world()
    await storeAt037(w)
    const [end] = replayRecordedSession(w, TERMINAL, { lines: (l) => l === CLEAR })
    const [failure] = replayRecordedSession(w, ENDINGS, { lines: (l) => l === FAILURE })
    expect(end!.stdout).toEqual([''])
    expect(failure!.stdout).toEqual([''])
    expect(rows(w.dbPath!, 'SELECT id FROM staging')).toEqual([])
    expect(gaps(w.dbPath!)).toEqual([])
    const pendingFile = join(dirname(w.dbPath!), HELD_PENDING_FILE)
    const pending = readFileSync(pendingFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(pending.map((p) => p['kind'])).toEqual(['session-end', 'stop-failure'])
    expect(JSON.parse(String(pending[0]!['payload']))).toEqual(end!.payload)
    expect(pending[1]!['agentId']).toBe(ENDINGS[FAILURE]!['agent_id'])
    // the hooks never migrate
    let db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(37) } finally { db.close() }
    // This build's server opens the store (migration 038) and its drain runs.
    await adoptCaptureStore(w)
    const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    await loop.ingestBatch()
    await loop.ingestBatch()
    const held = rows(w.dbPath!, `SELECT kind, session_id, agent_id, payload, ledger_id FROM ${HELD_EVENTS_TABLE} ORDER BY id`)
    expect(held.map((h) => h['kind'])).toEqual(['session-end', 'stop-failure'])
    expect(JSON.parse(String(held[0]!['payload']))).toEqual(end!.payload)
    expect(held[1]!['agent_id']).toBe(ENDINGS[FAILURE]!['agent_id'])
    expect(held.every((h) => typeof h['ledger_id'] === 'string')).toBe(true)
    expect(existsSync(pendingFile)).toBe(false)
    // nothing of either journaled: only the row from before is a node
    expect(rows(w.dbPath!, 'SELECT node_id FROM nodes')).toHaveLength(1)
    db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(47) } finally { db.close() }
  })

  it('a pending event moved twice (a claim read again after a failed unlink) lands once', async () => {
    const w = world()
    await openCaptureWorld(w)
    const e = { kind: 'session-end', sessionId: 's1', payload: '{"reason":"other"}', receivedAt: 100 }
    expect(pendHeldEvent(w.dbPath!, e)).toBe('whole')
    const line = readFileSync(join(dirname(w.dbPath!), HELD_PENDING_FILE), 'utf8')
    expect(settlePendingHeldEvents(w.store!.store.database, w.dbPath!, { graceMs: 0 })).toBe(1)
    writeFileSync(join(dirname(w.dbPath!), HELD_PENDING_FILE), line)
    settlePendingHeldEvents(w.store!.store.database, w.dbPath!, { graceMs: 0 })
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(1)
  })
})

describe('a payload with no session id', () => {
  it('holds nothing, leaves no gap and exits silently (constructed payload, the real command\'s dispatch)', async () => {
    const w = world()
    await openCaptureWorld(w)
    for (const hook of ['session-end', 'stop-failure']) {
      const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', hook, '--client', 'claude-code']), {
        input: JSON.stringify({ hook_event_name: hook === 'session-end' ? 'SessionEnd' : 'StopFailure', cwd: w.proj, reason: 'other', error: 'unknown' }),
        env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
        cwd: TS_ROOT, encoding: 'utf8', timeout: 30_000,
      })
      expect(r.status).toBe(0)
      expect(r.stdout).toBe('')
    }
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toEqual([])
    expect(gaps(w.dbPath!)).toEqual([])
    expect(existsSync(join(dirname(w.dbPath!), HELD_PENDING_FILE))).toBe(false)
  })
})

describe('a failure past the per-row cap, through the installed command', () => {
  it('is held as valid JSON under the cap, its last message cut and marked with its full length (a recorded StopFailure, its last_assistant_message the recorded text repeated past the cap: constructed from the recording)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const recorded = ENDINGS[FAILURE]!
    const text = String(recorded['last_assistant_message'])
    const long = text.repeat(Math.ceil((STORE_SAFETY_CAP + 1000) / text.length))
    const payload = { ...recorded, cwd: w.proj, last_assistant_message: long }
    // the command the block install writes runs for this event
    const [command] = installedCommandsFor(recorded)
    expect(command).toBeDefined()
    const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', hookDispatchOf(command!)!, ...hookArgsOf(command!)]), {
      input: JSON.stringify(payload),
      env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
      cwd: TS_ROOT, encoding: 'utf8', timeout: 30_000,
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toBe('')
    const held = rows(w.dbPath!, `SELECT payload, cut, json_valid(payload) AS valid FROM ${HELD_EVENTS_TABLE}`)
    expect(held).toHaveLength(1)
    expect(held[0]!['valid']).toBe(1)
    expect(String(held[0]!['payload']).length).toBeLessThanOrEqual(STORE_SAFETY_CAP)
    expect(JSON.parse(String(held[0]!['cut']))).toEqual({ last_assistant_message: long.length })
    const kept = JSON.parse(String(held[0]!['payload'])) as Record<string, unknown>
    expect(kept['error']).toBe('model_not_found')
    expect(long.startsWith(String(kept['last_assistant_message']))).toBe(true)
    expect(String(kept['last_assistant_message']).length).toBeGreaterThan(STORE_SAFETY_CAP - 2000)
  })
})

describe('a held failure leaves the Stop hook\'s stale-recapture guard as it was', () => {
  it('Stop "X", a subagent\'s StopFailure, Stop "X" again: the reply is staged once (recorded failure, constructed stops)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const stop = { hook_event_name: 'Stop', stop_hook_active: false, transcript_path: join(w.proj!, 't.jsonl'), last_assistant_message: 'the same reply X' }
    runHook(w, 'stop', stop)
    replayRecordedSession(w, ENDINGS, { lines: (l) => l === FAILURE, sessionId: w.sessionId! })
    runHook(w, 'stop', stop)
    expect(rows(w.dbPath!, "SELECT id FROM staging WHERE role = 'assistant' AND tool_name IS NULL")).toHaveLength(1)
    expect(rows(w.dbPath!, `SELECT id FROM ${HELD_EVENTS_TABLE}`)).toHaveLength(1)
  })
})

describe('migration 038', () => {
  it('is on this build\'s ladder, and a fresh store carries held_events', async () => {
    expect(maxSupportedVersion).toBeGreaterThanOrEqual(38)
    const w = world()
    await openCaptureWorld(w)
    expect(rows(w.dbPath!, `PRAGMA table_info(${HELD_EVENTS_TABLE})`).map((c) => c['name'])).toEqual(['id', 'kind', 'session_id', 'agent_id', 'agent_type', 'payload', 'cut', 'received_at', 'ledger_id'])
  })
})

describe('the kept payload: always valid JSON under the cap, what was cut named with its full length', () => {
  const fits = (p: string): void => {
    expect(p.length).toBeLessThanOrEqual(STORE_SAFETY_CAP)
    expect(() => JSON.parse(p)).not.toThrow()
  }
  it('is the payload whole while it fits (constructed)', () => {
    const small = { hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: 'short' }
    expect(heldEventContent(small)).toEqual({ payload: JSON.stringify(small), cut: null })
  })
  it('cuts the last message, measured after JSON escaping: a message of quotes is not over-cut (constructed)', () => {
    const msg = '"'.repeat(STORE_SAFETY_CAP)
    const { payload, cut } = heldEventContent({ hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: msg })
    fits(payload)
    // each quote is two characters escaped: about half the cap's worth kept
    expect(payload.length).toBeGreaterThan(STORE_SAFETY_CAP - 3)
    expect(JSON.parse(cut!)).toEqual({ last_assistant_message: STORE_SAFETY_CAP })
    expect((JSON.parse(payload) as Record<string, unknown>)['error']).toBe('server_error')
  })
  it('never splits a surrogate pair (constructed)', () => {
    const msg = '😀'.repeat(STORE_SAFETY_CAP)
    const { payload } = heldEventContent({ hook_event_name: 'StopFailure', last_assistant_message: msg })
    fits(payload)
    const kept = (JSON.parse(payload) as Record<string, string>)['last_assistant_message']!
    expect(kept.length % 2).toBe(0)
    expect(payload).not.toMatch(/\\ud[89ab]/i)
    expect(payload.length).toBeGreaterThan(STORE_SAFETY_CAP - 4)
    // at every cap, wherever the cut falls
    for (let cap = 60; cap < 90; cap++) {
      const small = heldEventContent({ hook_event_name: 'StopFailure', last_assistant_message: '😀'.repeat(100) }, cap)
      expect(small.payload.length, `cap ${cap}`).toBeLessThanOrEqual(cap)
      expect(small.payload, `cap ${cap}`).not.toMatch(/\\ud[89ab]/i)
      expect(((JSON.parse(small.payload) as Record<string, string>)['last_assistant_message']!).length % 2, `cap ${cap}`).toBe(0)
    }
  })
  it('cuts whatever string field is longest, not only the last message (constructed)', () => {
    const { payload, cut } = heldEventContent({ hook_event_name: 'SessionEnd', reason: 'other', transcript_path: 'p'.repeat(STORE_SAFETY_CAP + 10), last_assistant_message: 'short' })
    fits(payload)
    expect(JSON.parse(cut!)).toEqual({ transcript_path: STORE_SAFETY_CAP + 10 })
    expect((JSON.parse(payload) as Record<string, unknown>)['last_assistant_message']).toBe('short')
  })
  it('keeps what can be kept when the bulk is not a string: the array keeps its leading elements, every other field whole (constructed; T6)', () => {
    const big = Array.from({ length: STORE_SAFETY_CAP }, (_, i) => i)
    const input = { hook_event_name: 'SessionEnd', count: 3, flag: true, list: big }
    const { payload, cut } = heldEventContent(input)
    fits(payload)
    const kept = JSON.parse(payload) as { hook_event_name: string; count: number; flag: boolean; list: number[] }
    expect([kept.hook_event_name, kept.count, kept.flag]).toEqual(['SessionEnd', 3, true])
    expect(kept.list.length).toBeGreaterThan(1000)
    expect(kept.list).toEqual(big.slice(0, kept.list.length))
    // The most that fits (U4): one element more would pass the cap.
    expect(JSON.stringify({ ...kept, list: big.slice(0, kept.list.length + 1) }).length).toBeGreaterThan(STORE_SAFETY_CAP)
    expect(JSON.parse(cut!)).toEqual({ list: JSON.stringify(big).length })
  })
})
