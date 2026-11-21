/**
 * The upgrade's window, end to end (hooks/door-wait.ts, hooks/door-replay.ts;
 * D265, D563, D564): `treecontext install --force` makes the hooks this
 * build's at once while the store is still at an older schema, its older
 * server still running. Every event this build's door acts on waits whole
 * beside the store; this build's drain, once it has migrated the store,
 * replays them in order through the hooks' own code.
 *
 * The judgement: the same recordings, replayed through the commands
 * install wires against a store at an older schema's shape and then
 * migrated and drained by this build, give the journal a store at this
 * build's schema from the start gives: runs, launches, lanes, placement,
 * outcomes, summaries, writers, rows, counts; and no gap row in either.
 * While the store waits, no subagent's row is in staging, where the older
 * server's drain would journal it under the writer every subagent of its
 * type shares (the published 0.1.0-beta.4's).
 *
 * The recordings, a sample that still covers every event kind the door
 * acts on (the full 39 are the build report's probe):
 *  - 2.1.327 workflow-subagent-endings: a workflow's launch and its result
 *    (task notification), structured replies (StructuredOutput), a
 *    subagent's failure event (StopFailure), a subagent's failed call
 *    (PostToolUseFailure), its batches, background lists at Stop and
 *    SubagentStop;
 *  - 2.1.327 terminal-clear-stop-restart: hand-backs (SubagentHandback), a
 *    /clear and a restart (SessionStart's settling of subagents left live),
 *    session ends (SessionEnd);
 *  - 2.1.328 agent-tool-resumed-after-summary: the Agent tool's return, a
 *    resumed subagent (its `subagent-resumed` mark), the notification of an
 *    Agent-tool subagent;
 *  - 2.1.328 two-workflows-at-once: lanes whose run their start cannot
 *    name, placed by their stop's transcript path;
 *  - 2.1.328 main-turn-refused: the main agent's failure event;
 *  - 2.1.327 agent-tool-background-return: a background Agent launch.
 * Schema 37 is the published 0.1.0-beta.4's.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations, maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { endingOf } from '../src/subagent-endings.js'
import { readPendingLines, heldEventOfLine, DOOR_EVENT_KIND } from '../src/persistence/held-events.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const SAMPLE: Array<[string, string]> = [
  ['2.1.327', 'workflow-subagent-endings.ndjson'],
  ['2.1.327', 'terminal-clear-stop-restart.ndjson'],
  ['2.1.328', 'agent-tool-resumed-after-summary.ndjson'],
  ['2.1.328', 'two-workflows-at-once.ndjson'],
  ['2.1.328', 'main-turn-refused.ndjson'],
  ['2.1.327', 'agent-tool-background-return.ndjson'],
]

/** A store at an older schema's shape: the ladder run up to `version` and
 *  no further, and one row in staging so no hook takes it for a fresh
 *  store to bring up to this build's schema (hooks/shared.ts
 *  bootstrapFreshStore). */
function storeAtSchema(dbPath: string, version: number): void {
  mkdirSync(dirname(dbPath), { recursive: true })
  const all = migrations.slice()
  migrations.length = migrations.findIndex((m) => m.version === version) + 1
  try {
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    try { runMigrations(db, {}) } finally { db.close() }
  } finally { migrations.splice(0, migrations.length, ...all) }
  const raw = new DatabaseSync(dbPath)
  try {
    raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before-the-upgrade', 'user', 'a turn from before', 1, 1, 1, 1)").run()
    expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(version)
  } finally { raw.close() }
}

function replaySample(w: CaptureWorld): void {
  for (const [v, f] of SAMPLE) {
    if (existsSync(join('tests', 'fixtures', 'claude-code-hooks', v, 'run-files', f.replace(/\.ndjson$/, '')))) clientRunFilesBeside(w, v, f)
    replayRecordedSession(w, recordedSession(v, f))
  }
}

/** This build's drain, as a server runs it, until staging and the pending
 *  ledger are empty, and a few ticks more (a replay's gap records become
 *  rows on the tick after). Returns when it started. */
async function drain(w: CaptureWorld): Promise<number> {
  const started = Date.now() / 1000
  const handles = new Map<string, FlatStore>([[w.store!.namespace, w.store!]])
  const storeFor = async (ns: string): Promise<FlatStore> => {
    let h = handles.get(ns)
    if (!h) {
      h = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, namespace: ns })
      handles.set(ns, h)
      defers.push(() => h!.close())
    }
    return h
  }
  const loop = new IngestionLoop(w.store!, { batchSize: 50, storeFor, storePath: w.dbPath!, hookGapGraceMs: 0 })
  for (let i = 0; i < 400; i++) {
    await loop.ingestBatch()
    if (i > 3 && w.store!.store.countUnprocessedStaging() === 0 && readPendingLines(w.dbPath!).length === 0) break
  }
  for (let i = 0; i < 3; i++) await loop.ingestBatch()
  expect(w.store!.store.countUnprocessedStaging()).toBe(0)
  expect(readPendingLines(w.dbPath!)).toEqual([])
  return started
}

/** The journal of the sample's sessions, as comparable facts. */
function digest(w: CaptureWorld): { rows: string[]; gaps: string[]; lanes: string[]; launches: string[]; newest: number } {
  const sessions = new Set<string>()
  for (const [v, f] of SAMPLE) for (const e of recordedSession(v, f)) sessions.add(String(e['session_id']))
  const S = [...sessions]
  const inl = S.map(() => '?').join(',')
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const norm = (t: string): string => t.split(w.proj!).join('<PROJ>').split(w.home!).join('<HOME>')
      .replace(/\b[0-9a-f]{32}\b/g, '<NODE>').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, '<T>')
    const raw = db.prepare(`SELECT content, created_at, source_label, metadata_json FROM nodes WHERE session_key IN (${inl}) OR json_extract(metadata_json, '$._client_session_id') IN (${inl})`)
      .all(...S, ...S) as Array<{ content: string | Uint8Array; created_at: number; source_label: string | null; metadata_json: string }>
    const rows: string[] = []
    const gaps: string[] = []
    let newest = 0
    for (const r of raw) {
      const m = JSON.parse(r.metadata_json) as Record<string, unknown>
      const text = norm(decodeContent(r.content as string))
      if (m['source'] === 'capture-gap') { gaps.push(text); continue }
      newest = Math.max(newest, r.created_at)
      rows.push([m['session_id'], m['kind'], r.source_label, m['role'], m['tool_use_id'], m['_writer'], m['_writer_run'], m['run'], m['_writer_agent_id'],
        createHash('sha1').update(text).digest('hex').slice(0, 12)].map((x) => (x ?? '') as string).join('|'))
    }
    const regs = db.prepare(`SELECT session_id, agent_id, agent_type, workflow_run, workflow_wait, workflow_placed_by, workflow_candidates, ended, noticed_by, client_error,
        stopped_at IS NOT NULL AS stopped, resumed_at IS NOT NULL AS resumed FROM session_registry WHERE session_id IN (${inl}) ORDER BY session_id, agent_id`).all(...S) as Array<Record<string, unknown>>
    const lanes = regs.map((r) => JSON.stringify({ ...r, outcome: r['agent_id'] ? endingOf(db, String(r['session_id']), String(r['agent_id']))?.outcome ?? null : null }))
    const launches = (db.prepare(`SELECT task_id, run, session_id, ended_at IS NOT NULL AS ended, client_status, unlisted_at IS NOT NULL AS unlisted FROM workflow_launches WHERE session_id IN (${inl}) ORDER BY task_id`)
      .all(...S) as Array<Record<string, unknown>>).map((x) => JSON.stringify(x))
    return { rows: rows.sort(), gaps: gaps.sort(), lanes, launches, newest }
  } finally { db.close() }
}

describe('the upgrade\'s window: events wait whole and are replayed in order (recorded sessions, installed hooks)', () => {
  let want: ReturnType<typeof digest> | null = null
  const baseline = async (): Promise<ReturnType<typeof digest>> => {
    if (want !== null) return want
    const b = world()
    await openCaptureWorld(b)
    replaySample(b)
    await drain(b)
    want = digest(b)
    expect(want.gaps).toEqual([])
    return want
  }

  // 37: the published 0.1.0-beta.4's schema, no held_events table (the
  // session ends and failures wait in the ledger too); 42: the last before
  // this build's, where the registry's workflow columns already exist.
  it.each([37, 42])('a store held at schema %i through the sample, then migrated and drained by this build, holds the journal a store at this build\'s schema holds', async (version) => {
    const expected = await baseline()
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, version)
    replaySample(w)
    // While it waits: still at its schema (hooks never migrate), and no
    // subagent's row is in staging, where the older server's drain would
    // journal it under a shared writer; the events wait beside the store.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(version)
      expect((db.prepare('SELECT COUNT(*) AS n FROM staging WHERE agent_id IS NOT NULL').get() as { n: number }).n).toBe(0)
    } finally { db.close() }
    const waiting = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l))
    expect(waiting.filter((e) => e.kind === DOOR_EVENT_KIND).length).toBeGreaterThan(100)

    await adoptCaptureStore(w)
    const drainedAt = await drain(w)
    const got = digest(w)
    expect(got.gaps).toEqual([])
    expect(got.launches).toEqual(expected.launches)
    expect(got.lanes).toEqual(expected.lanes)
    expect(got.rows).toEqual(expected.rows)
    // Each replayed row carries its event's moment, never the drain's.
    expect(got.newest).toBeLessThan(drainedAt)
    expect(maxSupportedVersion).toBe(47)
  }, 900_000)
})
