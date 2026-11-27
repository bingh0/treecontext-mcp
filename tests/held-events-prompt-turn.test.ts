/**
 * C-1 (fix round 5): a held prompt's identity is its prompt id AND its text.
 * (From the gate's probe.)
 *
 * held-events.ts eventLedgerId takes a UserPromptSubmit's `prompt_id` for
 * the client's name of ONE occurrence. The recordings say otherwise: a task
 * notification delivered while a turn runs carries that turn's prompt id
 * (2.1.328 workflow-relaunch-of-finished-run: the results of launch
 * w455w6sj9 and of its relaunch wjsl37125, lines 15 and 19, share one;
 * 2.1.327 agent-tool-failures-and-turn-limits: a typed prompt and a
 * notification share one). Two such prompts that both wait beside the store
 * (the upgrade's window, an outage) get ONE ledger id, and the drain skips
 * the second as "replayed before": its run is never closed, and in an outage
 * its captured row is not written either. No gap row says so.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, runHook, rawJournal, type CaptureWorld } from './journal/capture-harness.js'
import { homeEnv } from './helpers/home.js'
import { markSessionOutage } from '../src/persistence/held-marks.js'
import { markSessionWaiting, pendHeldEvent } from '../src/persistence/held-events.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { DOOR_EVENT_KIND, eventLedgerId, readPendingLines, heldEventOfLine } from '../src/persistence/held-events.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const V = '2.1.328'
const FILE = 'workflow-relaunch-of-finished-run.ndjson'
const TASKS = ['w455w6sj9', 'wjsl37125']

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

const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...(args as never[])) as T[] } finally { db.close() }
}

async function ticks(w: CaptureWorld, n: number): Promise<void> {
  const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
  for (let i = 0; i < n; i++) await loop.ingestBatch()
}

const launches = (w: CaptureWorld): Array<{ task_id: string; ended: number }> =>
  q<{ task_id: string; ended: number }>(w, 'SELECT task_id, ended_at IS NOT NULL AS ended FROM workflow_launches ORDER BY launched_at')

describe('C-1: two task notifications of one turn share a prompt id', () => {
  it('the recording: the two results are two prompts with one prompt id, so they must be two held occurrences', () => {
    const notes = recordedSession(V, FILE).filter((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>'))
    expect(notes).toHaveLength(2)
    expect(notes.map((e) => TASKS.find((t) => String(e['prompt']).includes(`<task-id>${t}</task-id>`)))).toEqual(TASKS)
    expect(notes[0]!['prompt_id']).toBe(notes[1]!['prompt_id'])
    // Two different events (two tasks' results): two ledger ids. FAILS on f83fc16.
    expect(eventLedgerId(DOOR_EVENT_KIND, notes[0]!, 100)).not.toBe(eventLedgerId(DOOR_EVENT_KIND, notes[1]!, 200))
  })

  it('control, no window: replayed live, both launches end at their results', async () => {
    const w = world()
    await openCaptureWorld(w)
    clientRunFilesBeside(w, V, FILE)
    replayRecordedSession(w, recordedSession(V, FILE))
    expect(launches(w)).toEqual([{ task_id: TASKS[0], ended: 1 }, { task_id: TASKS[1], ended: 1 }])
  }, 120_000)

  it('the upgrade\'s window: both results wait, and both launches end once this build replays them', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    clientRunFilesBeside(w, V, FILE)
    replayRecordedSession(w, recordedSession(V, FILE))
    // Both notifications wait beside the store, as two files.
    const waiting = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND && e.door?.hook === 'user-prompt-submit')
    expect(waiting).toHaveLength(2)
    await adoptCaptureStore(w)
    await ticks(w, 6)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Nothing says an event was not replayed.
    expect(q(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([])
    // FAILS on f83fc16: the relaunch's result was skipped as "replayed before"; its launch never ends.
    expect(launches(w)).toEqual([{ task_id: TASKS[0], ended: 1 }, { task_id: TASKS[1], ended: 1 }])
  }, 180_000)

  it('an outage: a typed prompt and the notification that arrives in its turn (one prompt id, 2.1.327) both wait whole, and both rows are written', async () => {
    const w = world()
    await openCaptureWorld(w)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    for (const [k, v] of Object.entries(homeEnv(w.home!))) vi.stubEnv(k, v)
    defers.push(() => vi.unstubAllEnvs())
    const recorded = recordedSession('2.1.327', 'agent-tool-failures-and-turn-limits.ndjson').filter((e) => e['hook_event_name'] === 'UserPromptSubmit')
    const [typed, note] = [recorded[0]!, recorded[1]!]
    expect(String(note['prompt']).startsWith('<task-notification>')).toBe(true)
    expect(typed['prompt_id']).toBe(note['prompt_id'])
    const now = Date.now() / 1000
    const pend = (recordedEvent: Record<string, unknown>, at: number): void => {
      const input = { ...recordedEvent, session_id: w.sessionId, cwd: w.proj }
      markSessionWaiting(w.dbPath!, String(w.sessionId))
      const id = markSessionOutage(w.dbPath!, String(w.sessionId), 'database is locked', Date.now())
      expect(pendHeldEvent(w.dbPath!, {
        kind: DOOR_EVENT_KIND, sessionId: String(w.sessionId), agentId: null, agentType: null, payload: JSON.stringify(input), cut: null,
        receivedAt: at, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, at),
        door: { hook: 'user-prompt-submit', shape: 'whole', namespace: null, client: 'claude-code', schema: null, outage: 'database is locked', outageId: id },
      })).toBe('whole')
    }
    pend(typed, now - 30)
    pend(note, now - 20)
    expect(readPendingLines(w.dbPath!)).toHaveLength(2)
    await ticks(w, 6)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const texts = rawJournal(w).map((n) => n.content)
    expect(texts.some((t) => t.includes(String(typed['prompt']).slice(0, 40)))).toBe(true)
    // FAILS on f83fc16: the notification's own row was never written, and no gap says so.
    expect(texts.filter((t) => t.includes('[capture gap]'))).toEqual([])
    expect(texts.some((t) => t.includes('<task-id>a387f545dce6f1b8c</task-id>'))).toBe(true)
  }, 120_000)
})
