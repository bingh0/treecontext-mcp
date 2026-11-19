/**
 * What a workflow subagent is told at its start (D593, D485 as D583 amends
 * it) and its prompt kept (D533), in the states earlier units introduced:
 * the upgrade window (a start that waits and is replayed), two workflows at
 * once, a relaunch, a /clear, a subagent of a named agent type, a start
 * under an id already held, a brief and a checkpoint in effect. Recorded
 * payloads through the commands install wires, except the unit named. The
 * charter's scenarios bind in tests/journal/steps/journal-workflows.steps.ts
 * where a recording holds their Given; what a recording does not hold is
 * pinned here at the size a recording has.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { WORKFLOW_SUBAGENT_START_LINE } from '../src/hooks/subagent-start.js'
import { PROMPT_NOT_FOUND, EXTRA_DETAIL_MARK, RUN_RECORD_SOURCE } from '../src/subagent-endings.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...(args as never[])) as T[] } finally { db.close() }
}

const contextOf = (stdout: string[]): string[] => stdout.filter((o) => o.trim() !== '')
  .map((o) => (JSON.parse(o) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext)
const starts = (fired: ReturnType<typeof replayRecordedSession>): Array<{ id: string; context: string[] }> =>
  fired.filter((f) => f.event === 'SubagentStart').map((f) => ({ id: String(f.payload['agent_id']), context: contextOf(f.stdout) }))
const stops = (fired: ReturnType<typeof replayRecordedSession>): Array<{ id: string; out: string }> =>
  fired.filter((f) => f.event === 'SubagentStop').map((f) => ({ id: String(f.payload['agent_id']), out: f.stdout.join('') }))
const SAYS = /need not run the Session Start routine/

/** Each start told once, in the one line and nothing else. */
function expectToldOnly(s: Array<{ id: string; context: string[] }>, n: number): void {
  expect(s).toHaveLength(n)
  for (const x of s) expect(x.context, x.id).toEqual([WORKFLOW_SUBAGENT_START_LINE])
}

describe('a workflow subagent with no brief (D485 as D583 amends it, D593)', () => {
  it('default subagents are told the one line and nothing asks them for a summary; no stop sends one back', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const fired = replayRecordedSession(w, events)
    expectToldOnly(starts(fired), 3)
    for (const x of starts(fired)) expect(x.context.join('\n')).not.toMatch(/summary/i)
    for (const x of stops(fired)) expect(x.out, `${x.id}'s stop is not blocked`).not.toMatch(/block/)
    expect(stops(fired)).toHaveLength(3)
  }, 120_000)

  it('a named type started by a workflow keeps its type name in its lane, is told the line, is not asked or sent back, and its final message is its summary', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const fired = replayRecordedSession(w, events)
    expectToldOnly(starts(fired), 2)
    for (const x of stops(fired)) expect(x.out).not.toMatch(/block/)
    const reg = q<{ agent_id: string; agent_type: string; workflow_run: string | null }>(w, "SELECT agent_id, agent_type, workflow_run FROM session_registry WHERE agent_id != ''")
    expect(reg.map((r) => r.agent_type)).toEqual(['reviewer', 'reviewer'])
    expect(reg.every((r) => r.workflow_run !== null)).toBe(true)
    const sums = q<{ w: string; c: string }>(w, "SELECT json_extract(metadata_json, '$._writer') AS w, content AS c FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'")
    expect(sums.map((s) => s.w).sort()).toEqual(reg.map((r) => `reviewer@${r.agent_id}`).sort())
    expect(sums.map((s) => s.c).sort().map((c) => c.includes('r1') ? 'r1' : 'r2')).toEqual(['r1', 'r2'])
  }, 120_000)
})

describe('a brief and the checkpoint in effect (D593)', () => {
  it('a subagent of a named type with a brief starts with the line, then its brief and the checkpoint, once', async () => {
    const w = world()
    await openCaptureWorld(w)
    const run = 'rw1'
    await w.store!.writeBrief('review the diff for CSRF; tests first', { run, key: 'login-form', role: 'reviewer', by: 'harness', checkpointer: 'reviewer' })
    const cp = await w.store!.writeCheckpoint('state of login-form: handler wired; next: token check', { run, key: 'login-form', declared: { role: 'reviewer' } })
    expect(cp.checkpoint!.number).toBe(1)
    const fired = replayRecordedSession(w, recordedSession('2.1.328', 'workflow-named-agent-type.ndjson'))
    const s = starts(fired)
    expect(s).toHaveLength(2)
    // The first start takes the brief's key; each start is one output.
    for (const x of s) {
      expect(x.context, x.id).toHaveLength(1)
      const c = x.context[0]!
      expect(c.split('\n')[0]).toBe(WORKFLOW_SUBAGENT_START_LINE)
      expect(c.split('\n').filter((l) => SAYS.test(l))).toHaveLength(1)
      expect(c).toContain('review the diff for CSRF; tests first')
      expect(c).toContain('state of login-form: handler wired; next: token check')
    }
  }, 120_000)
})

describe('the states earlier units introduced', () => {
  it('two workflows at once: every subagent, its run not yet known, is told once', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const fired = replayRecordedSession(w, events)
    expectToldOnly(starts(fired), 5)
  }, 180_000)

  it('a relaunch: each subagent the client starts is told once; a replayed piece that sends no event is not', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson')
    const fired = replayRecordedSession(w, events)
    const n = events.filter((e) => e['hook_event_name'] === 'SubagentStart').length
    expectToldOnly(starts(fired), n)
  }, 180_000)

  it('after a /clear: the subagents of the workflow launched in the new session are told once, as the first workflow\'s were', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const fired = replayRecordedSession(w, events)
    expectToldOnly(starts(fired), events.filter((e) => e['hook_event_name'] === 'SubagentStart').length)
    expect(new Set(fired.filter((f) => f.event === 'SubagentStart').map((f) => f.payload['session_id'])).size).toBe(2)
  }, 240_000)

  it('a start under an id already held is the same subagent live again: it is not told a second time', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const fired = replayRecordedSession(w, [...events.slice(0, start + 1), events[start]!])
    const s = starts(fired)
    expect(s).toHaveLength(2)
    expect(s[0]!.context).toEqual([WORKFLOW_SUBAGENT_START_LINE])
    expect(s[1]!.context).toEqual([])
  }, 120_000)
})

describe('the upgrade window: a start that waits and is replayed (door-wait.ts)', () => {
  function storeAtSchema(dbPath: string, version: number): void {
    mkdirSync(dirname(dbPath), { recursive: true })
    const all = migrations.slice()
    migrations.length = migrations.findIndex((m) => m.version === version) + 1
    try {
      const db = openNodeSqlite(new DatabaseSync(dbPath))
      try { runMigrations(db, {}) } finally { db.close() }
    } finally { migrations.splice(0, migrations.length, ...all) }
    // A store with a journal already in it: one with nothing in it is
    // brought up to this build's schema by the hook's own write.
    const raw = new DatabaseSync(dbPath)
    try { raw.prepare("INSERT INTO staging (session_id, role, content, timestamp, priority, processed, created_at) VALUES ('before', 'user', 'a turn from before', 1, 1, 1, 1)").run() } finally { raw.close() }
  }

  it('a start received below this build\'s schema prints nothing then, and its replay prints nothing either: no context twice, and the lane is kept', async () => {
    const w = world()
    openCaptureSandbox(w)
    storeAtSchema(w.dbPath!, 37)
    const events = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    clientRunFilesBeside(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const fired = replayRecordedSession(w, events)
    // Waiting whole: the hook handed the subagent nothing.
    expect(starts(fired)[0]!.context).toEqual([])
    await adoptCaptureStore(w)
    const written: string[] = []
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => { written.push(String(c)); return true }) as never)
    try {
      const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
      for (let i = 0; i < 6; i++) await loop.ingestBatch()
    } finally { spy.mockRestore() }
    expect(written.filter((c) => c.includes('additionalContext'))).toEqual([])
    const agent = String(events.find((e) => e['hook_event_name'] === 'SubagentStart')!['agent_id'])
    expect(q(w, 'SELECT workflow_run FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ workflow_run: expect.stringMatching(/^wf_/) }])
  }, 300_000)
})

describe('a subagent\'s prompt kept as extra detail (D533)', () => {
  const readLanes = async (w: CaptureWorld, run: string): Promise<Array<Record<string, unknown>>> => {
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
    return reply['lanes'] as Array<Record<string, unknown>>
  }

  it('where the client\'s run record shows the prompt, the lane carries it marked as extra detail; where it does not, the lane says it was not found', async () => {
    const file = 'workflow-3-subagents-2-calls.ndjson'
    const events = recordedSession('2.1.328', file)
    const run = String((events.find((e) => e['hook_event_name'] === 'SubagentStop')!['agent_transcript_path'] as string).split('/workflows/')[1]!.split('/')[0])

    const found = world()
    await openCaptureWorld(found)
    clientRunFilesBeside(found, '2.1.328', file)
    replayRecordedSession(found, events)
    const lanes = await readLanes(found, run)
    expect(lanes).toHaveLength(3)
    for (const l of lanes) {
      const p = l['prompt'] as { mark: string; from: string; text: string }
      expect(p.mark).toBe(EXTRA_DETAIL_MARK)
      expect(p.from).toBe(RUN_RECORD_SOURCE)
      expect(p.text).toMatch(/^Run the Bash command `echo first\d`, then the Bash command `echo second\d`/)
    }
    // Each lane its own subagent's prompt, not another's.
    expect(new Set(lanes.map((l) => (l['prompt'] as { text: string }).text)).size).toBe(3)

    const none = world()
    await openCaptureWorld(none)
    replayRecordedSession(none, events)
    for (const l of await readLanes(none, run)) expect(l['prompt']).toEqual({ found: false, says: PROMPT_NOT_FOUND })
  }, 240_000)
})
