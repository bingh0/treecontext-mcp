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
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { openCaptureWorld, openCaptureSandbox, adoptCaptureStore, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations } from '../src/persistence/migrations/index.js'
import { WORKFLOW_SUBAGENT_START_LINE, WORKFLOW_RUNNING_START_LINE, briefedLine } from '../src/hooks/subagent-start.js'
import { readRunFile, PROMPT_NOT_FOUND, PROMPT_FOUND_NOTE, EXTRA_DETAIL_MARK, RUN_RECORD_SOURCE, RUN_FILE_MAX_BYTES, REMARKS_MAX_CHARS } from '../src/subagent-endings.js'
import { HOOK_CONTEXT_CAP } from '../src/first-moment.js'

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
function expectToldOnly(s: Array<{ id: string; context: string[] }>, n: number, line: string = WORKFLOW_SUBAGENT_START_LINE): void {
  expect(s).toHaveLength(n)
  for (const x of s) expect(x.context, x.id).toEqual([line])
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

  it('a named type started by a workflow keeps its type name in its lane, is told the conditional line, is not asked or sent back, and its final message is its summary', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
    const fired = replayRecordedSession(w, events)
    expectToldOnly(starts(fired), 2, WORKFLOW_RUNNING_START_LINE)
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
      expect(c.split('\n')[0]).toBe(briefedLine(WORKFLOW_RUNNING_START_LINE))
      expect(c.split('\n')[0]).toMatch(/begin from your brief\.$/)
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

  it('a subagent of a named type whose role has a brief, on a store at another schema than this build\'s: nothing printed, exit 0', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the diff', { run: 'rs1', key: 'k', role: 'limited6', by: 'harness', checkpointer: 'limited6' })
    const events = recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson')
    const at = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    replayRecordedSession(w, events.slice(0, at))
    const raw = new DatabaseSync(w.dbPath!)
    try {
      const v = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      raw.exec(`PRAGMA user_version = ${v + 1}`)
    } finally { raw.close() }
    const fired = replayRecordedSession(w, events.slice(at, at + 1))
    expect(starts(fired)).toEqual([{ id: String(events[at]!['agent_id']), context: [] }])
  }, 300_000)

  it('the same role with no brief in effect: nothing printed, exit 0', async () => {
    const w = world()
    await openCaptureWorld(w)
    const fired = replayRecordedSession(w, recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson'))
    for (const x of starts(fired)) expect(x.context, x.id).toEqual([])
  }, 300_000)
})

describe('a subagent\'s prompt kept as extra detail (D533)', () => {
  const readLanes = async (w: CaptureWorld, run: string, form?: string): Promise<Array<Record<string, unknown>>> => {
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run, ...(form ? { form, secrets_acknowledged: true } : {}) } }))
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
    // The default form says only that a prompt was found (D591).
    for (const l of lanes) expect(l['prompt']).toEqual({ found: true, says: PROMPT_FOUND_NOTE })
    const whole = await readLanes(found, run, 'whole')
    for (const l of whole) {
      const p = l['prompt'] as { mark: string; from: string; text: string }
      expect(p.mark).toBe(EXTRA_DETAIL_MARK)
      expect(p.from).toBe(RUN_RECORD_SOURCE)
      expect(p.text).toMatch(/^Run the Bash command `echo first\d`, then the Bash command `echo second\d`/)
    }
    // Each lane its own subagent's prompt, not another's.
    expect(new Set(whole.map((l) => (l['prompt'] as { text: string }).text)).size).toBe(3)

    const none = world()
    await openCaptureWorld(none)
    replayRecordedSession(none, events)
    for (const l of await readLanes(none, run)) expect(l['prompt']).toEqual({ found: false, says: PROMPT_NOT_FOUND })
  }, 240_000)
})

// ── The words, exactly (D593, the owner's ruling of 2026-11-19) ────────

describe('what each kind of subagent is told, word for word', () => {
  it('the two lines, as literals', () => {
    expect(WORKFLOW_SUBAGENT_START_LINE).toBe('treecontext: you are a workflow subagent. You need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your prompt.')
    expect(WORKFLOW_RUNNING_START_LINE).toBe('treecontext: a workflow is running in this session. If you are one of its subagents, you need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your prompt.')
    expect(briefedLine(WORKFLOW_SUBAGENT_START_LINE)).toBe('treecontext: you are a workflow subagent. You need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your brief.')
    expect(briefedLine(WORKFLOW_RUNNING_START_LINE)).toBe('treecontext: a workflow is running in this session. If you are one of its subagents, you need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your brief.')
    expect(PROMPT_NOT_FOUND).toBe('unknown: the prompt was not found')
    expect(PROMPT_FOUND_NOTE).toBe('a prompt was found; export the run whole to read it')
  })

  it('an Agent-tool subagent of a named type with no workflow open is told nothing', async () => {
    const w = world()
    await openCaptureWorld(w)
    const fired = replayRecordedSession(w, recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson'))
    const s = starts(fired)
    expect(s.length).toBeGreaterThan(0)
    for (const x of s) expect(x.context, x.id).toEqual([])
  }, 120_000)

  it('composed: an Agent-tool subagent of a named type started while a workflow of its session is open gets the conditional line, never the plain one', async () => {
    const w = world()
    await openCaptureWorld(w)
    const wf = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const firstStart = wf.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const session = String(wf[firstStart]!['session_id'])
    const tool = recordedSession('2.1.328', 'agent-tool-turn-limit-6.ndjson').find((e) => e['hook_event_name'] === 'SubagentStart')!
    expect(tool['agent_type']).toBe('limited6')
    tool['session_id'] = session
    const fired = replayRecordedSession(w, [...wf.slice(0, firstStart + 1), tool])
    const s = starts(fired)
    expect(s).toHaveLength(2)
    expect(s[0]!.context).toEqual([WORKFLOW_SUBAGENT_START_LINE])
    expect(s[1]!.context).toEqual([WORKFLOW_RUNNING_START_LINE])
    expect(s[1]!.context[0]).not.toBe(WORKFLOW_SUBAGENT_START_LINE)
  }, 120_000)
})

// ── The line and the cap (D325) ──────────────────────────────────────

describe('a briefed start with the line in front stays at the client\'s cap (D325)', () => {
  const events = (): Array<Record<string, unknown>> => recordedSession('2.1.328', 'workflow-named-agent-type.ndjson')
  async function startsWith(checkpointChars: number): Promise<string[]> {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the diff for CSRF; tests first', { run: 'rw1', key: 'login-form', role: 'reviewer', by: 'harness', checkpointer: 'reviewer' })
    await w.store!.writeCheckpoint('c'.repeat(checkpointChars), { run: 'rw1', key: 'login-form', declared: { role: 'reviewer' } })
    return starts(replayRecordedSession(w, events())).map((x) => x.context[0]!)
  }

  it('at the cap exactly: whole, nothing cut; one over: cut, at the cap, the cut said and the brief\'s head kept', async () => {
    // The message grows with the checkpoint's characters (a probe of the
    // same number of digits in its size measures what surrounds them).
    const exact = HOOK_CONTEXT_CAP - ((await startsWith(5_000))[0]!.length - 5_000)
    const atCap = (await startsWith(exact))[0]!
    expect(atCap.length).toBe(HOOK_CONTEXT_CAP)
    expect(atCap).not.toContain('cut at the client')
    expect(atCap).toContain('c'.repeat(exact))
    expect(atCap.split('\n')[0]).toBe(briefedLine(WORKFLOW_RUNNING_START_LINE))
    for (const c of await startsWith(exact + 1)) {
      expect(c.length).toBeLessThanOrEqual(HOOK_CONTEXT_CAP)
      expect(c).toContain(`cut at the client's ${HOOK_CONTEXT_CAP}-character hook cap`)
      expect(c.split('\n')[0]).toBe(briefedLine(WORKFLOW_RUNNING_START_LINE))
      expect(c).toContain('review the diff for CSRF; tests first')
    }
  }, 600_000)

  it('a 30,000-character checkpoint: both starts at or under the cap, the cut said, the brief whole', async () => {
    const got = await startsWith(30_000)
    expect(got).toHaveLength(2)
    for (const c of got) {
      expect(c.length).toBeLessThanOrEqual(HOOK_CONTEXT_CAP)
      expect(c).toContain('cut at the client')
      expect(c).toContain('review the diff for CSRF; tests first')
    }
  }, 300_000)
})

// ── A run's export file does not hold a prompt (D591), and the prompt is bounded ──

describe('the prompt in an export and in the record', () => {
  const file = 'workflow-3-subagents-2-calls.ndjson'
  const runOf = (events: Array<Record<string, unknown>>): string => String((events.find((e) => e['hook_event_name'] === 'SubagentStop')!['agent_transcript_path'] as string).split('/workflows/')[1]!.split('/')[0])
  const PROMPT = /Run the Bash command `echo first\d`/
  const recordOf = (w: CaptureWorld, run: string): string => {
    const hits: string[] = []
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.name === `${run}.json`) hits.push(p)
      }
    }
    walk(w.proj!)
    expect(hits).toHaveLength(1)
    return hits[0]!
  }
  async function withRecord(edit?: (record: { workflowProgress: Array<Record<string, unknown>> }, path: string, w: CaptureWorld) => void): Promise<{ w: CaptureWorld; run: string }> {
    const events = recordedSession('2.1.328', file)
    const run = runOf(events)
    const w = world()
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', file)
    const path = recordOf(w, run)
    if (edit) edit(JSON.parse(readFileSync(path, 'utf8')) as { workflowProgress: Array<Record<string, unknown>> }, path, w)
    replayRecordedSession(w, events)
    return { w, run }
  }
  const lanesOf = async (w: CaptureWorld, run: string, form?: string): Promise<Array<Record<string, unknown>>> => {
    const client = await mcpOver(w)
    return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run, ...(form ? { form, secrets_acknowledged: true } : {}) } }))['lanes'] as Array<Record<string, unknown>>
  }
  const agentsOf = (record: { workflowProgress: Array<Record<string, unknown>> }): string[] =>
    record.workflowProgress.filter((p) => p['type'] === 'workflow_agent').map((p) => String(p['agentId']))

  it('the default export FILE and reply hold no prompt text; a whole export holds it (D591)', async () => {
    const { w, run } = await withRecord()
    const client = await mcpOver(w, { projectDir: w.proj! })
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run, path: 'handoffs/run.json' } }))
    expect(reply['form']).toBe('skeleton')
    const written = readFileSync(join(w.proj!, 'handoffs', 'run.json'), 'utf8')
    expect(written).not.toMatch(PROMPT)
    expect(written).not.toContain('promptPreview')
    const head = JSON.parse(written) as { lanes: Array<{ prompt: unknown }> }
    expect(head.lanes).toHaveLength(3)
    for (const l of head.lanes) expect(l.prompt).toEqual({ found: true, says: PROMPT_FOUND_NOTE })
    expect(JSON.stringify(await lanesOf(w, run))).not.toMatch(PROMPT)
    await client.callTool({ name: 'treecontext_export', arguments: { run, path: 'handoffs/whole.json', form: 'whole', secrets_acknowledged: true } })
    expect(readFileSync(join(w.proj!, 'handoffs', 'whole.json'), 'utf8')).toMatch(PROMPT)
  }, 240_000)

  it('a prompt preview of 200,130 characters with a NUL, an escape and secret-looking text is cut at the remarks\' limit and the cut is said; no cleaner or redaction exists', async () => {
    const big = `head\u0000\u001b[31m password=hunter2 ${'sk'}-abcdefghijklmnopqrstuvwx ` + 'x'.repeat(200_130 - 70)
    const { w, run } = await withRecord((rec, path) => {
      const first = rec.workflowProgress.find((p) => p['type'] === 'workflow_agent')!
      first['promptPreview'] = big
      writeFileSync(path, JSON.stringify(rec))
    })
    // Read from the whole export's FILE: a reply inline holding a prompt
    // of 16,000 characters sits at the size past which a run's read counts
    // its summarized lanes instead of listing them (D522; the lanes' client
    // detail of D572 took it past), and the file carries every lane.
    const client = await mcpOver(w, { projectDir: w.proj! })
    parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run, form: 'whole', secrets_acknowledged: true, path: 'handoffs/run-whole.json' } }))
    const lanes = (JSON.parse(readFileSync(join(w.proj!, 'handoffs', 'run-whole.json'), 'utf8')) as Record<string, unknown>)['lanes'] as Array<Record<string, unknown>>
    const cut = lanes.filter((l) => (l['prompt'] as { text?: string }).text?.startsWith('head'))
    expect(cut).toHaveLength(1)
    const p = cut[0]!['prompt'] as { text: string; cut: string }
    expect(p.text.length).toBe(REMARKS_MAX_CHARS)
    expect(big.startsWith(p.text)).toBe(true)
    expect(p.cut).toBe(`the prompt was cut at ${REMARKS_MAX_CHARS} characters; ${big.length - REMARKS_MAX_CHARS} characters left out`)
    // A prompt that fits carries no cut.
    for (const l of lanes.filter((x) => x !== cut[0])) expect((l['prompt'] as { cut?: string }).cut).toBeUndefined()
  }, 240_000)

  it('the record\'s type filter and empty-preview filter: only a workflow_agent entry with a non-empty preview counts', async () => {
    let ids: string[] = []
    const { w, run } = await withRecord((rec, path) => {
      ids = agentsOf(rec)
      expect(ids).toHaveLength(3)
      const entries = rec.workflowProgress.filter((p) => p['type'] === 'workflow_agent')
      entries[0]!['type'] = 'something_else'
      entries[1]!['promptPreview'] = ''
      writeFileSync(path, JSON.stringify(rec))
    })
    const by = new Map((await lanesOf(w, run, 'whole')).map((l) => [String(l['agent_id']), l['prompt']]))
    expect(by.get(ids[0]!)).toEqual({ found: false, says: 'unknown: the prompt was not found' })
    expect(by.get(ids[1]!)).toEqual({ found: false, says: 'unknown: the prompt was not found' })
    expect((by.get(ids[2]!) as { text: string }).text).toMatch(PROMPT)
  }, 240_000)

  it('a record reached through a linked directory reads as not found', async () => {
    const { w, run } = await withRecord((_rec, path, world) => {
      const dir = dirname(path)
      const outside = join(world.home!, 'outside-the-transcript-directory')
      mkdirSync(outside, { recursive: true })
      writeFileSync(join(outside, basename(path)), readFileSync(path))
      renameSync(dir, `${dir}-moved`)
      symlinkSync(outside, dir)
    })
    for (const l of await lanesOf(w, run, 'whole')) expect(l['prompt']).toEqual({ found: false, says: 'unknown: the prompt was not found' })
  }, 240_000)

  it('a record that lies outside the session\'s transcript directory reads as not found, one inside it as found', () => {
    const base = mkdtempSync(join(tmpdir(), 'tc-record-'))
    defers.push(() => rmSync(base, { recursive: true, force: true }))
    const root = join(base, 's')
    // A journal this shallow puts its record's place (three levels up) beyond the root.
    const journal = join(root, 'a', 'wf_x', 'journal.jsonl')
    mkdirSync(dirname(journal), { recursive: true })
    writeFileSync(journal, `${JSON.stringify({ type: 'started', agentId: 'ag1', key: 'k' })}\n`)
    const record = JSON.stringify({ workflowProgress: [{ type: 'workflow_agent', agentId: 'ag1', promptPreview: 'review login.ts' }] })
    mkdirSync(join(base, 'workflows'), { recursive: true })
    writeFileSync(join(base, 'workflows', 'wf_x.json'), record)
    const candidates = { root, paths: [journal] }
    expect(readRunFile(candidates, new Set(['ag1']))!.prompts.size).toBe(0)
    // The same journal one level deeper puts the record under the root.
    const deeper = join(root, 'a', 'b', 'wf_x', 'journal.jsonl')
    mkdirSync(dirname(deeper), { recursive: true })
    writeFileSync(deeper, readFileSync(journal))
    mkdirSync(join(root, 'workflows'), { recursive: true })
    writeFileSync(join(root, 'workflows', 'wf_x.json'), record)
    expect([...readRunFile({ root, paths: [deeper] }, new Set(['ag1']))!.prompts.entries()]).toEqual([['ag1', { text: 'review login.ts', chars: 15 }]])
  })

  it('a record over RUN_FILE_MAX_BYTES reads as not found', async () => {
    const { w, run } = await withRecord((rec, path) => {
      writeFileSync(path, JSON.stringify(rec) + ' '.repeat(RUN_FILE_MAX_BYTES + 1))
    })
    for (const l of await lanesOf(w, run, 'whole')) expect(l['prompt']).toEqual({ found: false, says: 'unknown: the prompt was not found' })
  }, 240_000)
})
