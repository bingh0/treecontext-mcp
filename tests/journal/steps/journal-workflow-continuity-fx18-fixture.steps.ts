/**
 * journal-workflow-continuity, unit fx18-fixture (debt round 8, 2026-11-28).
 *
 * Bound here:
 *  - D528's session registered on another machine (the owner's ruling 6,
 *    D1480): the Given reads a store this build's own hooks wrote under a
 *    host-name namespace of this machine (tests/fixtures/installs/other-host,
 *    its maker and the README beside it): the recorded session
 *    session-killed-with-workflow-running (2.1.328) up to the line before
 *    the next session's start, every hook run with the host name
 *    "other-machine". The store is committed; the test never makes a
 *    namespace. The When is the recording's own second session starting in
 *    that checkout (its client a stand-in that stays alive, so the start is
 *    a real one that judges the first session and finds it is not this
 *    machine's to judge).
 *  - D652's first half (the owner's ruling 7, D1481): an imported workflow
 *    run that was open when exported is left out of the lists of runs still
 *    open and nothing here closes it. TWO stores: "r1" is
 *    workflow-main-agent-works-alongside (2.1.328) cut at line 33 in a store
 *    of its own, exported with the library's export of a run; this store is
 *    the world's, holding "r2", terminal-clear-with-subagents-running
 *    (2.1.330) up to its /clear, whose next session's start (the
 *    recording's own SessionStart of the /clear) hands the packet and after
 *    which the doctor runs. The read of the imported run is unit
 *    fx18-import's (D1482): the Given of its scenario is the one defined
 *    here.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { TS_ROOT } from '../proc.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { spawnCli } from '../../helpers/cli-spawn.js'
import { exportRun } from '../../../src/handoff.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { type WorkflowEndsWorld, contextOf, sql } from './journal-workflow-continuity-ends.steps.js'

export interface Fx18FixtureWorld extends WorkflowEndsWorld {
  f18?: {
    /** The first session's rows as SQLite held them before the start: its registration and its lanes, the launch, the run's rows. */
    before?: string
    /** The first session's id and run in the fixture store. */
    s9?: string
    r9?: string
    /** The exported run: its file, its run id, the lanes not yet ended; and
     *  the exporting store's world, which the read's steps read by plain SQL
     *  (unit fx18-import). */
    exported?: { file: string; run: string; open: string[]; exporter?: CaptureWorld }
    /** This store's own run, and what the next session's start and the doctor said. */
    r2?: string
    packet?: string
    doctor?: string
  }
}

const OTHER_HOST_STORE = join(TS_ROOT, 'tests', 'fixtures', 'installs', 'other-host', 'killed-on-another-host', 'treecontext.db')
const KILLED = { version: '2.1.328', file: 'session-killed-with-workflow-running.ndjson' }
const ALONGSIDE = { version: '2.1.328', file: 'workflow-main-agent-works-alongside.ndjson' }
const ALONGSIDE_CUT = 33
const CLEARING = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }

const launchOf = (events: Array<Record<string, unknown>>): NonNullable<ReturnType<typeof workflowLaunchOf>> =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!

/** The first session's registration with its lanes, the launch, and every row of its run, as the store holds them. */
const heldOf = (w: CaptureWorld, session: string, run: string): string => JSON.stringify({
  registry: sql(w, 'SELECT * FROM session_registry WHERE session_id = ? ORDER BY agent_id', session),
  launches: sql(w, 'SELECT * FROM workflow_launches WHERE run = ? ORDER BY task_id', run),
  rows: sql(w, "SELECT node_id, metadata_json FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY node_id", run),
})

const doctorOver = (w: CaptureWorld): string =>
  (spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }) as unknown as { stdout: string }).stdout

export const workflowContinuityFx18FixtureDefiner = (reg: Registry<Fx18FixtureWorld>): void => {
  // ── a session registered on another machine (D528, D1480) ───────────
  reg.define(/^a store that holds the session "S9", registered on another machine, with the workflow's run "r9" open$/, (w: Fx18FixtureWorld) => {
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(OTHER_HOST_STORE, w.dbPath!)
    const events = recordedSession(KILLED.version, KILLED.file)
    const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const s9 = String(events[start]!['session_id'])
    const r9 = launchOf(events).run
    const own = sql<{ host: string | null; pid: number | null; ended: string | null }>(w, "SELECT host, pid, ended FROM session_registry WHERE session_id = ? AND agent_id = ''", s9)
    expect(own, 'the store holds the session').toHaveLength(1)
    // Registered by the hooks of a machine of another name, with its client's process on record and no end.
    expect(own[0]!.host, 'the machine the registration names').toMatch(/\S/)
    expect(own[0]!.host).not.toBe(hostname())
    expect(own[0]!.pid, 'its client process is on record').not.toBeNull()
    expect(own[0]!.ended, 'no end recorded').toBeNull()
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', r9), 'the run is open').toEqual([{ ended_at: null, unlisted_at: null }])
    expect(sql<{ ended: string | null }>(w, 'SELECT ended FROM session_registry WHERE workflow_run = ?', r9).map((l) => l.ended), 'its three subagents not yet ended').toEqual([null, null, null])
    w.f18 = { s9, r9 }
  })

  reg.define(/^a session starts in that checkout on this machine$/, async (w: Fx18FixtureWorld) => {
    // The server of this build opens the store, then the recording's second session starts under a client that stays alive.
    await adoptCaptureStore(w)
    const f = w.f18!
    f.before = heldOf(w, f.s9!, f.r9!)
    const events = recordedSession(KILLED.version, KILLED.file)
    const next = events.findIndex((e) => e['session_id'] !== f.s9)
    const nextStart = events.findIndex((e, i) => i >= next && e['hook_event_name'] === 'SessionStart')
    replayRecordedSession(w, events, { lines: (l) => l === nextStart, lingering: { onClient: (pid) => w.defer(() => { try { process.kill(pid) } catch { /* ended */ } }) } })
    await drainStaging(w)
    const s2 = String(events[nextStart]!['session_id'])
    // The start did run its pass: its own session is registered with the
    // client's process (on Windows with none: no client process is recorded
    // there, and the pass runs all the same).
    const [own] = sql<{ pid: number | null }>(w, "SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = ''", s2)
    expect(own, 'the new session is registered').toBeDefined()
    expect(own!.pid === null, 'the new session has its client process recorded, wherever one is').toBe(process.platform === 'win32')
  })

  reg.define(/^a reader of the store by plain SQL finds the session "S9" and the run "r9" unchanged$/, (w: Fx18FixtureWorld) => {
    const f = w.f18!
    const now = heldOf(w, f.s9!, f.r9!)
    expect(JSON.parse(now).registry, 'the session and its three lanes are still there').toHaveLength(4)
    expect(now).toBe(f.before)
    // Not settled by the start: no end, no noticing, the run open, its lanes not yet ended.
    expect(sql(w, "SELECT ended, noticed_at, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", f.s9!)).toEqual([{ ended: null, noticed_at: null, noticed_by: null }])
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', f.r9!)).toEqual([{ ended_at: null, unlisted_at: null }])
  })

  reg.define(/^an agent that reads the session "S9" sees that it cannot be checked from here$/, async (w: Fx18FixtureWorld) => {
    const client = await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session: w.f18!.s9! } }))
    const read = reply['session_read'] as Record<string, unknown> | undefined
    expect(read, `no read of the session: ${JSON.stringify(reply).slice(0, 300)}`).toBeDefined()
    // Neither live nor gone: no end recorded, and why it cannot be told from here (the machine it was registered on, by name).
    expect(read!['state']).toBe('no end recorded')
    const stored = sql<{ host: string }>(w, "SELECT host FROM session_registry WHERE session_id = ? AND agent_id = ''", w.f18!.s9!)[0]!.host
    expect(String(read!['checked'])).toBe(`cannot be checked from here: it was registered on another machine (${JSON.stringify(stored)})`)
    expect(read!['ended_at'], 'no end is claimed').toBeUndefined()
  })

  // ── an imported open run (D652, D1481) ──────────────────────────────
  reg.define(/^a workflow's run "r1" that was open, with "s2" "not yet ended", when it was exported from another store$/, async (w: Fx18FixtureWorld) => {
    // The exporting store is a world of its own, ended with the scenario.
    const wa: CaptureWorld = { defer: (f) => w.defer(f) }
    await openCaptureWorld(wa)
    const events = recordedSession(ALONGSIDE.version, ALONGSIDE.file)
    replayRecordedSession(wa, events, { lines: (l) => l <= ALONGSIDE_CUT })
    await drainStaging(wa)
    const run = launchOf(events).run
    expect(sql(wa, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', run), 'the run was open when exported').toEqual([{ ended_at: null, unlisted_at: null }])
    const lanes = sql<{ agent_id: string; ended: string | null }>(wa, 'SELECT agent_id, ended FROM session_registry WHERE workflow_run = ? ORDER BY started_at', run)
    const open = lanes.filter((l) => l.ended === null).map((l) => l.agent_id)
    expect(lanes.length, 'the run has subagents').toBeGreaterThan(1)
    expect(open.length, 'one of them is not yet ended').toBeGreaterThan(0)
    const dir = mkdtempSync(join(tmpdir(), 'tc-fx18-'))
    w.defer(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, 'run.json')
    expect(exportRun(wa.store!, { run, project: 'p', path: 'run.json', abs: file })).toMatchObject({ status: 'built', written: true })
    w.f18 = { ...w.f18, exported: { file, run, open, exporter: wa } }
  })

  reg.define(/^this store's own workflow run "r2" still open$/, async (w: Fx18FixtureWorld) => {
    await openCaptureWorld(w)
    const events = recordedSession(CLEARING.version, CLEARING.file)
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(clearAt).toBeGreaterThan(-1)
    replayRecordedSession(w, events, { lines: (l) => l < clearAt })
    await drainStaging(w)
    const r2 = launchOf(events).run
    expect(r2, 'two runs, not one').not.toBe(w.f18!.exported!.run)
    expect(sql(w, 'SELECT ended_at, unlisted_at FROM workflow_launches WHERE run = ?', r2)).toEqual([{ ended_at: null, unlisted_at: null }])
    w.f18!.r2 = r2
  })

  reg.define(/^it is imported into this store and the next session starts and the developer runs the doctor$/, async (w: Fx18FixtureWorld) => {
    const f = w.f18!
    await w.store!.importJson(readFileSync(f.exported!.file, 'utf8'), { label: 'run.json', handoff: { file: 'run.json', importer: 'me' }, fromFile: true } as never)
    // The imported run is in the store: its rows are there, in the handoff lane, so nothing below is an empty store's.
    expect(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.run') = ? AND substr(COALESCE(session_key, ''), 1, 8) = 'handoff:'", f.exported!.run)[0]!.n, 'the imported run\'s rows').toBeGreaterThan(0)
    // The next session: the recording's own end of the /clear and start of the new session.
    const events = recordedSession(CLEARING.version, CLEARING.file)
    const clearAt = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    const startAt = events.findIndex((e, i) => i > clearAt && e['hook_event_name'] === 'SessionStart')
    const fired = replayRecordedSession(w, events, { lines: (l) => l >= clearAt && l <= startAt })
    await drainStaging(w)
    f.packet = contextOf(fired.flatMap((r) => r.stdout))
    f.doctor = doctorOver(w)
    // The imported run is a handle of the existing steps of a harness asking to close a run.
    ;(w as unknown as { weRun: unknown }).weRun = { run: f.exported!.run, task: '', names: {}, events: [] }
  })

  reg.define(/^the packet handed to the new session's agent names "r2" and not "r1" among the runs still open$/, (w: Fx18FixtureWorld) => {
    const f = w.f18!
    expect(f.packet, 'the packet names the store\'s own run, still open').toContain(`Workflow run "${f.r2}"`)
    expect(f.packet).toMatch(/still open: /)
    expect(f.packet, 'and not the imported one').not.toContain(f.exported!.run)
  })

  reg.define(/^the developer running the doctor sees "r2" and not "r1" among the runs still open$/, (w: Fx18FixtureWorld) => {
    const f = w.f18!
    const rows = f.doctor!.split('\n').filter((l) => /^\[(ok|warn|fail|info)\]\s+Workflow runs:/.test(l))
    expect(rows, `the doctor prints not one section on workflow runs:\n${f.doctor}`).toHaveLength(1)
    const open = rows[0]!.split('; ').find((p) => p.includes('open: '))
    expect(open, `no part on the runs open in ${rows[0]}`).toBeDefined()
    expect(open).toContain(f.r2!)
    expect(open).not.toContain(f.exported!.run)
  })

  reg.define(/^a reader of the store by plain SQL finds no close of the run "r1" written in this store, and no launch of it$/, (w: Fx18FixtureWorld) => {
    const run = w.f18!.exported!.run
    // The imported run is there, in the handoff lane (not an empty store's silence)...
    expect(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-open' AND json_extract(metadata_json, '$.run') = ? AND substr(COALESCE(session_key, ''), 1, 8) = 'handoff:'", run)[0]!.n).toBeGreaterThan(0)
    // ...and nothing in this store closed it or launched it.
    expect(sql(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close' AND json_extract(metadata_json, '$.run') = ?", run)).toEqual([])
    expect(sql(w, 'SELECT task_id FROM workflow_launches WHERE run = ?', run)).toEqual([])
  })
}
