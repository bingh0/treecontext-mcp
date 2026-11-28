/**
 * journal-workflow-continuity: who opened and who closed a run (unit 8:
 * D515, D516, D540 as D639 restates it, D541, D548).
 *
 * Bound here:
 *  - D515 and D516: a run opened and closed in a session the journal has
 *    not identified reads "not yet known", and is named once the journal
 *    learns the session; never recorded as "unnamed";
 *  - D540's "never identified" outline, its row "ends" (the row "is noticed
 *    gone" stays in the register: see it);
 *  - D540's outline of the four states a closer reads in;
 *  - D541's outline of the upgrade's pass, the doctor's count, D548's
 *    outline of the first session after the upgrade and its store with no
 *    such run.
 *
 * How each Given is reached:
 *  - a session the journal cannot yet identify: a Claude Code session no
 *    hook has registered (no SessionStart under this install), its agent
 *    calling treecontext_insert over the real MCP server (`mcpOver`, the
 *    server knowing the session's id as a client's server does), each call's
 *    PostToolUse echo through the real hook, drained by the real drain. The
 *    journal learns the session when its own SessionStart arrives (a resume:
 *    the shape of issue #14, a session resumed after an upgrade) through the
 *    real hook; it ends through its SessionEnd, the recorded line of a real
 *    session (workflow-3-subagents-2-calls, 2.1.328, reason "other")
 *    replayed under this session's id. These are the states the existing run
 *    tests reach through the tools door and the hooks door (no workflow
 *    payload is needed);
 *  - closed by the workflow finishing: the recorded session
 *    workflow-3-subagents-2-calls (2.1.328) replayed whole;
 *  - a store written before 0.1.0-beta.5: a store the published
 *    0.1.0-beta.4 wrote, recorded by running that build's own library,
 *    insert tool and hook scripts (tests/fixtures/installs/0.1.0-beta.4/
 *    make-unnamed-runs-stores.mjs, its README): nothing in it is this
 *    build's writing. The fixture is copied, then opened by this build.
 *
 * An agent reads a run through the export tool's `run`, its `run_by`: who
 * opened it and who closed it, each in the state it reads as now. A reader
 * of the store by plain SQL reads the file with node:sqlite, read-only. The
 * output of an open is the stderr of a process that opens the store as the
 * server does at its start (tests/helpers/store-opener.ts).
 */
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, drainStaging, runHook, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { spawnNodeTs } from '../../helpers/cli-spawn.js'
import type { CliRun } from '../install-harness.js'
import { TS_ROOT } from '../proc.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { NOT_YET_KNOWN, NEVER_IDENTIFIED, WHY_SESSION_ENDED, WHY_BEFORE_BETA5, BY_NEVER_IDENTIFIED, BY_RECORDS } from '../../../src/run-by.js'
import { RUN_BY_PASS_REPORT_KEY } from '../../../src/persistence/run-by-names.js'
import { STATE_STOPPED_WITH_SESSION, STATE_STOPPED_BEFORE_FINISHING } from '../../../src/run-read.js'
import { killedSession, nextSessionStarts, exitedSession, exitFires, type WorkflowEndsWorld } from './journal-workflow-continuity-ends.steps.js'

interface Wording { state: string; reads: string; by?: string; why?: string }
interface RunBy { opened_by: Wording | null; closed_by: Wording | null }

export interface RunByWorld extends CaptureWorld, WorkflowEndsWorld {
  rb?: {
    /** The scenario's run names, and the run each stands for. */
    runs: Record<string, string>
    /** The scenario's session names, and the client's session id each stands for. */
    sessions: Record<string, string>
    /** The session a run was written in that the journal has not identified. */
    unidentified?: string
    /** Reads of a run, in order. */
    reads: RunBy[]
    /** The fixture a Given names, and what it holds. */
    fixture?: { dir: string; runs: number; named: number; unsettled: number }
    /** The output (stderr) of each open. */
    opens: string[]
    /** The store's run rows by plain SQL after each open. */
    after: string[]
    /** What the session-start hook emitted, and the store at its return. */
    startOut?: string
    atReturn?: Array<Record<string, unknown>>
    /** The run rows as they lay before the open (byte for byte). */
    before?: string
  }
  wcDoctor?: CliRun
  wcCapture?: boolean
}

const FIXTURES = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs')
const OPENER = join(TS_ROOT, 'tests', 'helpers', 'store-opener.ts')
/** The recorded session whose SessionEnd (reason "other") and whose whole
 *  workflow stand in the scenarios. */
const RECORDED = { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' }

const sql = <T = Record<string, unknown>>(path: string, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}

/** Every run open and close row, as SQLite holds it: id, run, kind, the
 *  writer named, the state's mark, why, and the line. */
export const runRows = (path: string): Array<{ id: string; run: string; kind: string; by: string | null; src: string | null; why: string | null; content: string }> =>
  sql(path, `SELECT node_id AS id, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.kind') AS kind,
        COALESCE(json_extract(metadata_json, '$.opened_by'), json_extract(metadata_json, '$.closed_by')) AS by,
        json_extract(metadata_json, '$._by_src') AS src, json_extract(metadata_json, '$._by_why') AS why,
        CAST(content AS TEXT) AS content
      FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') ORDER BY created_at, rowid`)

/** Runs whose opener or closer reads "unnamed", by plain SQL: the name, or
 *  the word anywhere in the open or close row. */
const unnamedRuns = (path: string): string[] =>
  sql<{ run: string }>(path, `SELECT DISTINCT json_extract(metadata_json, '$.run') AS run FROM nodes
      WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')
        AND substr(COALESCE(session_key, ''), 1, 8) != 'handoff:'
        AND (json_extract(metadata_json, '$.opened_by') = 'unnamed' OR json_extract(metadata_json, '$.closed_by') = 'unnamed'
             OR json_extract(metadata_json, '$._writer') = 'unnamed' OR CAST(content AS TEXT) LIKE '%by unnamed%')`).map((r) => r.run)

/** The rows' state by run: the runs every row of which names a writer the
 *  records showed, and the runs a row of which reads never identified. */
const passState = (path: string): { named: Record<string, string[]>; never: string[] } => {
  const named: Record<string, string[]> = {}
  const never = new Set<string>()
  for (const r of runRows(path)) {
    if (r.src === BY_NEVER_IDENTIFIED) { never.add(r.run); expect(r.by, `${r.run} never identified but named`).toBeNull() }
    else if (r.src === BY_RECORDS) (named[r.run] ??= []).push(r.by!)
  }
  for (const run of never) delete named[run]
  return { named, never: [...never].sort() }
}

/** An agent reading a run through the tools: the export's `run_by`. */
export async function readRunBy(w: RunByWorld, run: string): Promise<RunBy> {
  const client = await mcpOver(w)
  const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run } }))
  const by = read['run_by'] as RunBy | undefined
  expect(by, `the read of the run says nothing of who opened or closed it: ${JSON.stringify(read).slice(0, 300)}`).toBeDefined()
  return by!
}

/** The outage steps' "an agent reads the run "r1"" serves this feature's
 *  states too: the read of the run's opener and closer. */
export async function readRunByStep(w: RunByWorld): Promise<void> {
  w.rb!.reads.push(await readRunBy(w, w.rb!.runs['r1'] ?? 'r1'))
}

export const rbOf = (w: RunByWorld): NonNullable<RunByWorld['rb']> => (w.rb ??= { runs: {}, sessions: {}, reads: [], opens: [], after: [] })

/** The session's agent calls treecontext_insert, and Claude Code fires the
 *  call's PostToolUse echo in that session. */
export async function insertIn(w: RunByWorld, session: string, content: string, metadata: Record<string, unknown>): Promise<Record<string, unknown>> {
  const client = await mcpOver(w, { ccSessionId: session })
  const input = { content, metadata }
  const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
  runHook(w, 'post-tool-use', {
    session_id: session, transcript_path: join(w.proj!, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
    tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content,
  })
  return parseTool(res)
}

/** A session no hook has registered: the registry holds nothing of it. */
export function unidentifiedSession(w: RunByWorld, name = 'S1'): string {
  const rb = rbOf(w)
  const session = w.sessionId!
  rb.sessions[name] = session
  rb.unidentified = session
  expect(sql(w.dbPath!, 'SELECT 1 FROM session_registry WHERE session_id = ?', session)).toEqual([])
  return session
}

/** The session's SessionEnd: the recorded line of a real session (reason
 *  "other"), under this session's id. */
export function sessionEnds(w: RunByWorld, session: string): void {
  const events = recordedSession(RECORDED.version, RECORDED.file)
  const line = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
  expect(line, `${RECORDED.file} holds no SessionEnd`).toBeGreaterThan(-1)
  replayRecordedSession(w, events, { lines: (l) => l === line, sessionId: session })
}

/** The journal learns the session: its own SessionStart (a resume). */
export function journalLearns(w: RunByWorld, session: string): void {
  runHook(w, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'resume' })
  expect(sql(w.dbPath!, "SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''", session)).toHaveLength(1)
}

/** A fixture store the published 0.1.0-beta.4 wrote, put where this world's
 *  hooks and server find their store. */
function placeFixture(w: RunByWorld, runs: number, named: number): void {
  const rb = rbOf(w)
  const dir = runs === 0 ? 'runs-0' : `runs-${runs}-named-${named}`
  const src = join(FIXTURES, dir, 'treecontext.db')
  expect(existsSync(src), `no recorded store ${dir}`).toBe(true)
  mkdirSync(dirname(w.dbPath!), { recursive: true })
  copyFileSync(src, w.dbPath!)
  rb.fixture = { dir, runs, named, unsettled: runs - named }
  // The Given as the fixture holds it: the published build's schema, and
  // exactly this many runs recorded "unnamed".
  expect(sql<{ user_version: number }>(w.dbPath!, 'PRAGMA user_version')[0]!.user_version).toBe(37)
  expect(unnamedRuns(w.dbPath!).length).toBe(runs)
  rb.before = JSON.stringify(runRows(w.dbPath!))
}

/** This build opens the store, as its server does at its start. */
function openByThisBuild(w: RunByWorld): void {
  const rb = rbOf(w)
  const r = spawnNodeTs(OPENER, [w.dbPath!], { home: w.home!, cwd: w.proj! })
  expect(r.status, r.stderr).toBe(0)
  rb.opens.push(r.stderr)
  rb.after.push(JSON.stringify(passState(w.dbPath!)))
}

const PASS_LINE = /an earlier version recorded with no name|never identified/

export const workflowContinuityRunByDefiner = (reg: Registry<RunByWorld>): void => {
  // ── D515, D516: not yet known, then named ───────────────────────────

  reg.define(/^a session the journal cannot yet identify, whose agent opens the run "(r1)" and later closes it$/, async (w: RunByWorld, run: unknown) => {
    await openCaptureWorld(w)
    const session = unidentifiedSession(w)
    const name = String(run)
    rbOf(w).runs[name] = name
    const open = await insertIn(w, session, 'opening the run', { kind: 'run-open', run: name })
    const close = await insertIn(w, session, 'all done', { kind: 'run-close', run: name })
    // The tools say so at once: no one is named.
    expect((open['run'] as Record<string, unknown>)['opened_by']).toBeNull()
    expect((close['run'] as Record<string, unknown>)['closed_by']).toBeNull()
    await drainStaging(w)
  })

  reg.define(/^an agent reads the run "(r1)" before the journal learns which session it was, and again after the journal learns that the session was "(S1)"$/, async (w: RunByWorld, run: unknown, session: unknown) => {
    expect(w.rb!.sessions[String(session)]).toBe(w.rb!.unidentified)
    const rb = rbOf(w)
    rb.reads.push(await readRunBy(w, String(run)))
    journalLearns(w, rb.unidentified!)
    rb.reads.push(await readRunBy(w, String(run)))
  })

  reg.define(/^the agent's first read sees the opener and the closer of "r1" each as "not yet known"$/, (w: RunByWorld) => {
    const first = w.rb!.reads[0]!
    expect([first.opened_by?.reads, first.closed_by?.reads]).toEqual([NOT_YET_KNOWN, NOT_YET_KNOWN])
  })

  reg.define(/^the agent's second read sees the agent of the session "S1" named as the one that opened it and the one that closed it$/, (w: RunByWorld) => {
    const second = w.rb!.reads[1]!
    // The agent of the session S1: its own agent, in the main checkout.
    expect([second.opened_by, second.closed_by]).toEqual([{ state: 'named', reads: 'main', by: 'main' }, { state: 'named', reads: 'main', by: 'main' }])
  })

  reg.define(/^the journal learns that the session was "(S1)"$/, (w: RunByWorld, session: unknown) => {
    expect(w.rb!.sessions[String(session)]).toBe(w.rb!.unidentified)
    journalLearns(w, w.rb!.unidentified!)
  })

  reg.define(/^a reader of the store by plain SQL finds the opener and the closer of "r1" each recorded as the agent of the session "S1"$/, (w: RunByWorld) => {
    const rows = runRows(w.dbPath!).filter((r) => r.run === 'r1')
    expect(rows.map((r) => [r.kind, r.by])).toEqual([['run-open', 'main'], ['run-close', 'main']])
    expect(rows.map((r) => r.content.split('\n')[0])).toEqual(['run r1 opened by main', 'run r1 closed by main: all done'])
  })

  reg.define(/^a reader of the store by plain SQL finds 0 runs whose opener or closer reads "unnamed"$/, async (w: RunByWorld) => {
    // The opener, the closer, the row's writer stamp and its line (D516,
    // D541: one word for one state; an unknown writer is "writer unknown").
    expect(unnamedRuns(w.dbPath!)).toEqual([])
    // And an agent's search over the run's rows shows no writer "unnamed".
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'run r1 opened', top_k: 10, scope: 'all' } }))
    expect(JSON.stringify(reply)).toContain('run r1 opened by main')
    const writers: string[] = []
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) { v.forEach(walk); return }
      if (v === null || typeof v !== 'object') return
      for (const [k, x] of Object.entries(v)) { if (k === 'writer' && typeof x === 'string') writers.push(x); else walk(x) }
    }
    walk(reply)
    // Every writer the reply shows is the session's own agent, now known.
    expect([...new Set(writers)]).toEqual(['main'])
  })

  // ── D540: never identified ──────────────────────────────────────────

  reg.define(/^a run "(r1)" whose opener reads "not yet known", in a session the journal has not identified$/, async (w: RunByWorld, run: unknown) => {
    await openCaptureWorld(w)
    const session = unidentifiedSession(w)
    rbOf(w).runs['r1'] = String(run)
    await insertIn(w, session, 'opening the run', { kind: 'run-open', run: String(run) })
    await drainStaging(w)
    expect((await readRunBy(w, String(run))).opened_by?.reads).toBe(NOT_YET_KNOWN)
  })

  reg.define(/^that session ends without ever having been identified$/, (w: RunByWorld) => {
    sessionEnds(w, w.rb!.unidentified!)
  })

  reg.define(/^an agent that reads the run "r1" sees its opener as "never identified", with the reason that the session ended unidentified$/, async (w: RunByWorld) => {
    const by = await readRunBy(w, w.rb!.runs['r1']!)
    expect(by.opened_by).toEqual({ state: 'never identified', reads: NEVER_IDENTIFIED, why: WHY_SESSION_ENDED })
  })

  reg.define(/^a reader of the store by plain SQL finds no agent's name recorded as the opener of "r1"$/, (w: RunByWorld) => {
    const rows = runRows(w.dbPath!).filter((r) => r.run === w.rb!.runs['r1'] && r.kind === 'run-open')
    expect(rows.map((r) => [r.by, r.src])).toEqual([[null, BY_NEVER_IDENTIFIED]])
    expect(rows[0]!.content.split('\n')[0]).toBe(`run ${w.rb!.runs['r1']!} opened`)
  })

  // ── D540: the four states a closer reads in ─────────────────────────

  reg.define(/^a run "(r1)" whose closer is in the state (closed by the agent of the session "S1"|closed by the workflow finishing|closed in a session that can still be identified|closed in a session that ended without being identified)$/, async (w: RunByWorld, run: unknown, state: unknown) => {
    const s = String(state)
    if (s === 'closed by the workflow finishing') {
      openCaptureSandbox(w)
      mkdirSync(dirname(w.dbPath!), { recursive: true })
      await adoptCaptureStore(w)
      const events = recordedSession(RECORDED.version, RECORDED.file)
      const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)
      expect(launch, 'the recording launches no workflow').toBeDefined()
      replayRecordedSession(w, events)
      await drainStaging(w)
      rbOf(w).runs['r1'] = launch!.run
      return
    }
    await openCaptureWorld(w)
    rbOf(w).runs['r1'] = String(run)
    if (s.startsWith('closed by the agent of the session')) {
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      rbOf(w).sessions['S1'] = w.sessionId!
      await insertIn(w, w.sessionId!, 'opening the run', { kind: 'run-open', run: String(run) })
      await insertIn(w, w.sessionId!, 'all done', { kind: 'run-close', run: String(run) })
      await drainStaging(w)
      return
    }
    const session = unidentifiedSession(w)
    await insertIn(w, session, 'opening the run', { kind: 'run-open', run: String(run) })
    await insertIn(w, session, 'all done', { kind: 'run-close', run: String(run) })
    await drainStaging(w)
    if (s.endsWith('ended without being identified')) sessionEnds(w, session)
  })

  reg.define(/^the agent sees the closer of "r1" read (as the agent of the session "S1"|as closed by the workflow finishing, with no agent named|"not yet known"|"never identified")$/, (w: RunByWorld, wording: unknown) => {
    const closer = w.rb!.reads.at(-1)!.closed_by
    const s = String(wording)
    if (s.startsWith('as the agent')) expect(closer).toEqual({ state: 'named', reads: 'main', by: 'main' })
    else if (s.startsWith('as closed by the workflow')) expect(closer).toEqual({ state: 'no agent named', reads: 'closed by the workflow finishing, with no agent named' })
    else if (s === '"not yet known"') expect(closer).toEqual({ state: 'not yet known', reads: NOT_YET_KNOWN })
    else expect(closer).toEqual({ state: 'never identified', reads: NEVER_IDENTIFIED, why: WHY_SESSION_ENDED })
  })

  // ── D541, D548: the upgrade's pass over runs recorded "unnamed" ─────

  reg.define(/^a store written before 0\.1\.0-beta\.5 holding (\d+) runs whose opener or closer is recorded as "unnamed", the (?:journal's own )?records showing who it was for (\d+) of them and not for (\d+)$/, (w: RunByWorld, runs: unknown, named: unknown, unsettled: unknown) => {
    expect(Number(runs)).toBe(Number(named) + Number(unsettled))
    openCaptureSandbox(w)
    placeFixture(w, Number(runs), Number(named))
  })

  reg.define(/^a store written before 0\.1\.0-beta\.5 holding 0 runs whose opener or closer is recorded as "unnamed"$/, (w: RunByWorld) => {
    openCaptureSandbox(w)
    placeFixture(w, 0, 0)
    // A run the published build named at insert is there all the same.
    expect(runRows(w.dbPath!).map((r) => r.by)).toEqual(['main', 'main'])
  })

  reg.define(/^0\.1\.0-beta\.5 opens that store for the first time, and later a second time$/, (w: RunByWorld) => {
    openByThisBuild(w)
    openByThisBuild(w)
  })

  reg.define(/^0\.1\.0-beta\.5 opens that store for the first time$/, (w: RunByWorld) => {
    openByThisBuild(w)
  })

  reg.define(/^0\.1\.0-beta\.5 opens that store and the first session after the upgrade starts$/, async (w: RunByWorld) => {
    const rb = rbOf(w)
    openByThisBuild(w)
    await adoptCaptureStore(w)
    rb.startOut = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' }).stdout
    rb.atReturn = sql(w.dbPath!, `SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')`)
  })

  reg.define(/^a reader of the store by plain SQL finds (\d+) of those runs naming the opener or closer the records show$/, (w: RunByWorld, n: unknown) => {
    const { named } = passState(w.dbPath!)
    expect(Object.keys(named)).toHaveLength(Number(n))
    // The records show the session's own agent (the published build's
    // SessionStart registered each such session afterwards).
    for (const [run, by] of Object.entries(named)) expect(by, run).toEqual(['main', 'main'])
  })

  reg.define(/^a reader of the store by plain SQL finds (\d+) of those runs reading "never identified", with no name given to them$/, (w: RunByWorld, n: unknown) => {
    const { never } = passState(w.dbPath!)
    expect(never).toHaveLength(Number(n))
    for (const r of runRows(w.dbPath!).filter((x) => never.includes(x.run))) {
      expect([r.by, r.src, r.why]).toEqual([null, BY_NEVER_IDENTIFIED, WHY_BEFORE_BETA5])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds no run whose opener or closer reads "unnamed"$/, (w: RunByWorld) => {
    expect(unnamedRuns(w.dbPath!)).toEqual([])
  })

  reg.define(/^the output of the first open says that (\d+) runs were named and (\d+) were not$/, (w: RunByWorld, named: unknown, unsettled: unknown) => {
    const lines = w.rb!.opens[0]!.split('\n').filter((l) => PASS_LINE.test(l))
    expect(lines, w.rb!.opens[0]).toHaveLength(1)
    expect(lines[0]).toContain(`at this version's upgrade, ${String(named)} run${Number(named) === 1 ? '' : 's'} an earlier version recorded with no name`)
    expect(lines[0]).toContain(`and ${String(unsettled)} ${Number(unsettled) === 1 ? 'was' : 'were'} not`)
  })

  reg.define(/^the output of the second open carries no line about runs named or not named$/, (w: RunByWorld) => {
    expect(w.rb!.opens[1]!.split('\n').filter((l) => PASS_LINE.test(l))).toEqual([])
  })

  reg.define(/^the output of the first open carries no line about runs named or "never identified"$/, (w: RunByWorld) => {
    expect(w.rb!.opens[0]!.split('\n').filter((l) => PASS_LINE.test(l))).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds the same (\d+) names and the same (\d+) runs "never identified" after the second open as after the first$/, (w: RunByWorld, named: unknown, never: unknown) => {
    expect(w.rb!.after[1]).toBe(w.rb!.after[0])
    const after = JSON.parse(w.rb!.after[0]!) as { named: Record<string, string[]>; never: string[] }
    expect([Object.keys(after.named).length, after.never.length]).toEqual([Number(named), Number(never)])
  })

  reg.define(/^the developer running the doctor sees (\d+) runs read "never identified", (\d+) of them written before 0\.1\.0-beta\.5$/, (w: RunByWorld, n: unknown, before: unknown) => {
    const out = w.wcDoctor!.stdout
    const line = out.split('\n').find((l) => l.includes('never identified'))
    expect(line, out).toBeDefined()
    expect(line).toContain(`${String(n)} runs read "never identified"`)
    expect(line).toContain(`${String(before)} of them were written before 0.1.0-beta.5`)
  })

  reg.define(/^a store whose upgrade pass left 2 runs written before 0\.1\.0-beta\.5 "never identified", and which holds 1 run written since that reads "never identified"$/, async (w: RunByWorld) => {
    openCaptureSandbox(w)
    placeFixture(w, 7, 5)
    openByThisBuild(w)
    await adoptCaptureStore(w)
    w.wcCapture = true
    expect(passState(w.dbPath!).never).toHaveLength(2)
    // A run since: opened in a session the journal never identified, which ended.
    const session = unidentifiedSession(w, 'S9')
    await insertIn(w, session, 'opening the run', { kind: 'run-open', run: 'r9' })
    await drainStaging(w)
    sessionEnds(w, session)
    expect(passState(w.dbPath!).never).toHaveLength(3)
  })

  reg.define(/^a reader of the store by plain SQL at the moment the session-start hook returns finds no run reading "unnamed"$/, (w: RunByWorld) => {
    const rows = w.rb!.atReturn!
    expect(rows.length).toBe(w.rb!.fixture!.runs * 2)
    expect(rows.filter((r) => {
      const m = JSON.parse(String(r['metadata_json'])) as Record<string, unknown>
      return m['opened_by'] === 'unnamed' || m['closed_by'] === 'unnamed' || m['_writer'] === 'unnamed'
    })).toEqual([])
  })

  /** The context the session-start hook emitted for the session. */
  const startContext = (w: RunByWorld): string => {
    const out = JSON.parse(w.rb!.startOut!.trim()) as { hookSpecificOutput?: { additionalContext?: string } }
    return out.hookSpecificOutput?.additionalContext ?? ''
  }

  reg.define(/^the context the session-start hook emits for that session says (\d+) were named and (\d+) read "never identified"$/, (w: RunByWorld, named: unknown, unsettled: unknown) => {
    const lines = startContext(w).split('\n').filter((l) => PASS_LINE.test(l))
    const n = Number(named)
    const u = Number(unsettled)
    expect(lines).toEqual([`treecontext: at this version's upgrade, ${n} run${n === 1 ? '' : 's'} an earlier version recorded with no name for who opened or closed ${n === 1 ? 'it' : 'them'} ${n === 1 ? 'was' : 'were'} named from the journal's own records, `
      + `and ${u} ${u === 1 ? 'was' : 'were'} not${u === 0 ? '.' : `: ${u === 1 ? 'it reads' : 'they read'} "never identified".`}`])
    // Told once: the report is taken.
    expect(sql(w.dbPath!, 'SELECT 1 FROM store_config WHERE key = ?', RUN_BY_PASS_REPORT_KEY)).toEqual([])
  })

  reg.define(/^a reader of the backup lying beside the store by plain SQL finds the (\d+) runs still reading "unnamed", as before the pass$/, (w: RunByWorld, runs: unknown) => {
    const backup = `${w.dbPath!}.pre-migration-v37.bak`
    expect(existsSync(backup)).toBe(true)
    expect(unnamedRuns(backup)).toHaveLength(Number(runs))
    expect(JSON.stringify(runRows(backup))).toBe(w.rb!.before)
  })

  reg.define(/^the context the session-start hook emits for that session carries no line about runs named or "never identified"$/, (w: RunByWorld) => {
    expect(startContext(w).split('\n').filter((l) => PASS_LINE.test(l))).toEqual([])
  })

  reg.define(/^the session-start hook returns with no upgrade pass over runs having run before it$/, (w: RunByWorld) => {
    // The pass had nothing to do: every run row as it lay, no report left.
    expect(JSON.stringify(runRows(w.dbPath!))).toBe(w.rb!.before)
    expect(sql(w.dbPath!, 'SELECT 1 FROM store_config WHERE key = ?', RUN_BY_PASS_REPORT_KEY)).toEqual([])
  })

  // ── D540 as D639 restates it: a workflow's run closed with no agent named ──
  //
  // Each row's event is a different recorded session, so the Given names
  // the state and each When replays its recording up to that state (the
  // main agent's launch and "s2" started, not yet ended, checked from the
  // file), then the event. The exit row replays
  // terminal-exit-with-workflow-running.

  reg.define(/^a workflow's run "r1" launched by the main agent of the session "S1", with the subagent "s2" not yet ended$/, (w: RunByWorld) => {
    rbOf(w)
  })

  /** "s2" (the second subagent the recording starts) started and not ended. */
  const s2Live = (w: RunByWorld, run: string): string => {
    const lanes = sql<{ agent_id: string; stopped_at: number | null; ended: string | null }>(w.dbPath!,
      'SELECT agent_id, stopped_at, ended FROM session_registry WHERE workflow_run = ? ORDER BY started_at, rowid', run)
    expect(lanes.length, 'the run has a second subagent').toBeGreaterThanOrEqual(2)
    expect([lanes[1]!.stopped_at, lanes[1]!.ended]).toEqual([null, null])
    const open = runRows(w.dbPath!).filter((r) => r.run === run && r.kind === 'run-open')
    expect(open.map((r) => r.by), 'launched by the main agent').toEqual(['main'])
    return lanes[1]!.agent_id
  }

  /** A recording replayed to just past its second SubagentStart, the state
   *  of the Given, then on to line `to` (all of it when absent). */
  const replayThrough = async (w: RunByWorld, rec: { version: string; file: string }, to?: number): Promise<void> => {
    await openCaptureWorld(w)
    const events = recordedSession(rec.version, rec.file)
    const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!
    const second = events.reduce<number[]>((a, e, i) => (e['hook_event_name'] === 'SubagentStart' ? [...a, i] : a), [])[1]!
    replayRecordedSession(w, events, { lines: (l) => l <= second })
    await drainStaging(w)
    rbOf(w).runs['r1'] = launch.run
    s2Live(w, launch.run)
    replayRecordedSession(w, events, { lines: (l) => l > second && (to === undefined || l <= to) })
    await drainStaging(w)
  }

  reg.define(/^its result arrives$/, async (w: RunByWorld) => {
    await replayThrough(w, RECORDED)
  })

  reg.define(/^the client's list of what runs in the background no longer names it$/, async (w: RunByWorld) => {
    const rec = { version: '2.1.327', file: 'workflow-stopped-by-tool.ndjson' }
    const events = recordedSession(rec.version, rec.file)
    // Its Stop whose list of background tasks is empty: the list drops it.
    const drop = events.findIndex((e) => e['hook_event_name'] === 'Stop' && Array.isArray(e['background_tasks']) && (e['background_tasks'] as unknown[]).length === 0)
    expect(drop).toBeGreaterThan(-1)
    await replayThrough(w, rec, drop)
  })

  reg.define(/^the session "S1" is killed and the next session's start notices it$/, async (w: RunByWorld) => {
    await killedSession(w)
    rbOf(w).runs['r1'] = w.weRun!.run
    s2Live(w, w.weRun!.run)
    await nextSessionStarts(w)
  })

  // terminal-exit-with-workflow-running: the client's session end event with
  // the reason "prompt_input_exit", the run's second subagent inside a call.
  reg.define(/^the developer exits Claude Code, stopping it with the session$/, async (w: RunByWorld) => {
    await exitedSession(w)
    rbOf(w).runs['r1'] = w.weRun!.run
    s2Live(w, w.weRun!.run)
    await exitFires(w)
  })

  reg.define(/^an agent that reads the run "r1" sees it (finished|"stopped with its session"|"stopped before finishing"), with no agent named as its closer$/, async (w: RunByWorld, ending: unknown) => {
    const client = await mcpOver(w)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: w.rb!.runs['r1']! } }))
    const state = (read['run_read'] as { facts: Record<string, unknown> }).facts['state']
    const closer = (read['run_by'] as RunBy).closed_by
    const e = String(ending)
    if (e === 'finished') {
      expect(state).toBe('closed')
      expect(closer).toEqual({ state: 'no agent named', reads: 'closed by the workflow finishing, with no agent named' })
    } else {
      const word = e === '"stopped with its session"' ? STATE_STOPPED_WITH_SESSION : STATE_STOPPED_BEFORE_FINISHING
      expect(state).toBe(word)
      expect(closer).toEqual({ state: 'no agent named', reads: `${word}, with no agent named` })
    }
    // No close row names anyone.
    const closes = runRows(w.dbPath!).filter((r) => r.run === w.rb!.runs['r1'] && r.kind === 'run-close')
    expect(closes.filter((r) => r.by !== null)).toEqual([])
    expect(closes).toHaveLength(e === 'finished' ? 1 : 0)
  })
}
