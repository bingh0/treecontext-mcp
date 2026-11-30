/**
 * A session's end and a session found gone (src/session-ends.ts; D519,
 * D528, D637, D648, D649, D669, D712), in the states earlier units brought
 * in: the race with a late event of the killed session, a resume in between,
 * a session whose events wait beside the store, another host, a session
 * from before beta.5, a hook whose parent is a shell, an exit after a
 * /clear, the exit event held through an outage and replayed, two workflows
 * at once (lanes whose run is not yet known), a run the client's list
 * already dropped, and a list that names a stopped run again.
 *
 * Every session is a recording of Claude Code (tests/fixtures/claude-code-
 * hooks) replayed through the commands install wires, cut where the case
 * needs; a session composed of two recordings says so where it is built.
 * A process found gone is the real one where the case allows (a client
 * stand-in that exits after the session's start, `client: 'passing'`); a
 * probe is handed in only where the host cannot stage the case (a gone
 * process judged while a write lands, a reader on another machine than the
 * row names). A session whose row names another machine is staged for real,
 * as the hooks of this build write it under a host-name namespace: the
 * committed store tests/fixtures/installs/other-host, which the
 * journal-workflow-continuity binding of D528 reads.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { openCaptureWorld, drainStaging, hookJson, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { workflowLaunchOf, noteListedTasks } from '../src/workflow-runs.js'
import { markSessionWaiting } from '../src/persistence/held-events.js'
import { hostProbe, type ProcessProbe } from '../src/persistence/process-probe.js'
import { AGENTS } from '../src/server/agents.js'
import {
  judgeSessionProcess, stopWithSession, carriedWork, actOnSessionEnd, recordClearLink, markStartedAgain, sessionReadOf, clientOf, processIdentityOf, unwatchedSessionsRow, judgeOtherSessions, settleGoneSession, noticeGoneSessions, recordSessionProcess, recordableClientProcess, inImmediate,
  SESSION_GONE, SESSION_ENDED_BY_EVENT, sessionGoneNoticer,
} from '../src/session-ends.js'
import { OUTCOME_NO_STOP, NOTICED_BY_WORKFLOW_RESULT, sessionStopNoticerOf } from '../src/subagent-endings.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })
type Events = Array<Record<string, unknown>>

const rows = <T = Record<string, unknown>>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const writable = (w: CaptureWorld): DatabaseSync => { const db = new DatabaseSync(w.dbPath!); defers.push(() => db.close()); return db }
const launchOf = (events: Events): { run: string; taskId: string } => {
  const l = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((x) => x !== null)!
  return { run: l.run, taskId: l.taskId! }
}
const self = (w: CaptureWorld, session: string): Record<string, unknown> =>
  rows(w, "SELECT ended, noticed_at, noticed_by, pid, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ''", session)[0]!
const launch = (w: CaptureWorld, run: string): Record<string, unknown> => rows(w, 'SELECT ended_at, unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?', run)[0]!
const lanes = (w: CaptureWorld, run: string): Array<{ agent_id: string; ended: string | null; noticed_by: string | null; stopped_at: number | null }> =>
  rows(w, 'SELECT agent_id, ended, noticed_by, stopped_at FROM session_registry WHERE workflow_run = ? ORDER BY started_at', run)

/** A probe that reads this host as it is but takes `gone` for gone. */
const probeWith = (o: { gone?: number; host?: string }): ProcessProbe => ({
  ...hostProbe,
  host: () => o.host ?? hostProbe.host(),
  exists: (pid) => (pid === o.gone ? false : hostProbe.exists(pid)),
})

/** Windows records no client process for a session: recordableClientProcess
 *  refuses every pid there (the hook's parent is the shell that runs it, not
 *  the client) and process-probe.ts reads no process start moment there. So
 *  on Windows a killed session is never found gone, live or gone is never
 *  read, and a resume in the same client process is never told; README
 *  ("Session ends") and CHANGELOG (0.1.0-beta.5: "any session on Windows,
 *  where no process is recorded") say so. A test that needs a recorded
 *  client process is skipped there for that reason, and only that; what
 *  Windows does instead is held by "on Windows no client process is
 *  recorded" below, and an exit settles there as everywhere (the exit tests
 *  run on every host). */
const NO_CLIENT_PROCESS_RECORDED = process.platform === 'win32'

const KILLED = (): Events => recordedSession('2.1.328', 'session-killed-with-workflow-running.ndjson')
/** session-killed-with-workflow-running's killed session S1: its start's
 *  line, the next session's first line and its start's. */
const killedLines = (events: Events): { start: number; next: number; nextStart: number } => {
  const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
  const next = events.findIndex((e) => e['session_id'] !== events[start]!['session_id'])
  const nextStart = events.findIndex((e, i) => i >= next && e['hook_event_name'] === 'SessionStart')
  return { start, next, nextStart }
}

/** A client stand-in that stays alive (a node process running a script at
 *  Claude Code's npm entry path, standins.ts), ended when the test ends. */
const lingering = (w: CaptureWorld): { lingering: { onClient: (pid: number) => void } } =>
  ({ lingering: { onClient: (pid) => w.defer(() => { try { process.kill(pid) } catch { /* ended */ } }) } })

/** The killed session to its last event, its client a stand-in that stays
 *  alive (alive) or one that exits after its start (passing). */
async function killedUpToKill(w: CaptureWorld, client: 'alive' | 'passing'): Promise<{ events: Events; S1: string; S2: string; run: string; taskId: string }> {
  await openCaptureWorld(w)
  const events = KILLED()
  const { start, next } = killedLines(events)
  replayRecordedSession(w, events, { lines: (l) => l < start })
  replayRecordedSession(w, events, { lines: (l) => l === start, ...(client === 'passing' ? { client: 'passing' as const } : lingering(w)) })
  replayRecordedSession(w, events, { lines: (l) => l > start && l < next })
  await drainStaging(w)
  return { events, S1: String(events[start]!['session_id']), S2: String(events[next]!['session_id']), ...launchOf(events) }
}

describe('a later start finds a killed session gone: the race with the store\'s other writers (forced)', () => {
  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a result that lands between the judgement and the settling is left as it made the run: finished, its lanes settled by the result', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    const pid = Number(self(w, k.S1)['pid'])
    const judged = judgeOtherSessions(db as never, k.S2, { probe: probeWith({ gone: pid }) })
    expect(judged.gone.map((g) => g.session)).toEqual([k.S1])
    // The killed session's result, held and landed late, between the two.
    expect(w.store!.closeWorkflowRun({ sessionId: k.S1, taskId: k.taskId, status: 'completed', at: 2_000_000_000 })?.run).toBe(k.run)
    inImmediate(db as never, () => settleGoneSession(db as never, judged.gone[0]!, { noticingSession: k.S2, at: 2_000_000_001 }))
    expect(launch(w, k.run)).toEqual({ ended_at: 2_000_000_000, unlisted_at: null, unlisted_by: null })
    expect(lanes(w, k.run).map((l) => l.noticed_by)).toEqual([NOTICED_BY_WORKFLOW_RESULT, NOTICED_BY_WORKFLOW_RESULT, NOTICED_BY_WORKFLOW_RESULT])
    // The session itself is still found gone.
    expect(self(w, k.S1)).toMatchObject({ ended: SESSION_GONE, noticed_at: 2_000_000_001, noticed_by: sessionGoneNoticer(k.S2) })
  }, 120_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a resume that registers a new client process between the judgement and the settling leaves the session live and its run open', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    const pid = Number(self(w, k.S1)['pid'])
    const judged = judgeOtherSessions(db as never, k.S2, { probe: probeWith({ gone: pid }) })
    expect(judged.gone).toHaveLength(1)
    // `claude --resume` of S1 in another process, registered in between.
    expect(pid).not.toBe(process.pid)
    expect(recordSessionProcess(db, k.S1, process.pid, { recordable: () => true })).toBe(true)
    inImmediate(db as never, () => settleGoneSession(db as never, judged.gone[0]!, { noticingSession: k.S2, at: 2_000_000_001 }))
    expect(self(w, k.S1)['ended']).toBeNull()
    expect(launch(w, k.run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
    expect(lanes(w, k.run).every((l) => l.ended === null)).toBe(true)
  }, 120_000)
})

describe('what a start leaves as it is, and says why', () => {
  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a session whose events wait beside the store, one of another host, and one live are left; a session from before beta.5 (no process recorded) is never judged', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'passing')
    const db = writable(w)
    // Waiting: its record is not whole yet.
    markSessionWaiting(w.dbPath!, k.S1)
    let pass = noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000, waiting: () => true })
    expect([pass.gone, pass.undecided]).toEqual([[], [{ session: k.S1, why: 'waiting' }]])
    // Another host: cannot be checked from here.
    pass = noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000, probe: probeWith({ host: 'another-machine' }) })
    expect([pass.gone, pass.undecided]).toEqual([[], [{ session: k.S1, why: 'other-host' }]])
    // A session registered before beta.5 records no process: never judged.
    db.prepare("UPDATE session_registry SET pid = NULL, host = NULL WHERE session_id = ? AND agent_id = ''").run(k.S1)
    pass = noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000 })
    expect([pass.gone, pass.undecided]).toEqual([[], []])
    expect(self(w, k.S1)['ended']).toBeNull()
    expect(launch(w, k.run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
  }, 120_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a session registered on another machine reads "cannot be checked from here" and names the machine it was registered on (D528)', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'passing')
    const db = writable(w)
    const stored = String(rows(w, "SELECT host FROM session_registry WHERE session_id = ? AND agent_id = ''", k.S1)[0]!['host'])
    // A reader on another machine than the one the row names.
    const read = sessionReadOf(db as never, k.S1, { probe: probeWith({ host: 'another-machine' }), clientWordsMark: 'm' })!
    expect(read['state']).toBe('no end recorded')
    expect(read['checked']).toBe(`cannot be checked from here: it was registered on another machine (${JSON.stringify(stored)})`)
    // The same row read on the machine that wrote it: judged by its process, which is gone.
    expect(sessionReadOf(db as never, k.S1, { clientWordsMark: 'm' })!['checked']).toMatch(/no longer runs on this machine/)
  }, 120_000)

  it('on Windows no client process is recorded: the start records none, the read says why, and the session is never judged', async () => {
    // The Windows path run on any host: process.platform reads "win32" for
    // the two calls that ask it, and nothing else.
    const asWindows = <T>(f: () => T): T => {
      const real = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { ...real, value: 'win32' })
      try { return f() } finally { Object.defineProperty(process, 'platform', real) }
    }
    const client = (): { exe: string; argv: string[] } => ({ exe: '/opt/bin/claude', argv: ['claude'] })
    expect(asWindows(() => recordableClientProcess(process.pid, client))).toBe(false)
    if (!NO_CLIENT_PROCESS_RECORDED) expect(recordableClientProcess(process.pid, client), 'the control: the same client is recorded off Windows').toBe(true)
    const w = world()
    const k = await killedUpToKill(w, 'passing')
    const db = writable(w)
    // S1's start again, as a Windows hook makes it: no process recorded.
    expect(asWindows(() => recordSessionProcess(db, k.S1, process.pid))).toBe(false)
    expect(self(w, k.S1)['pid']).toBeNull()
    const read = sessionReadOf(db as never, k.S1, { clientWordsMark: 'm' })!
    expect(read['state']).toBe('no end recorded')
    expect(read['checked']).toBe('cannot be checked from here: no client process was recorded for it (a session registered before 0.1.0-beta.5, a client this build cannot check, or any session on Windows, where the hook\'s parent is the shell that runs it, not the client), so it is never found gone')
    // Its client is gone, and nothing is judged: the run stays open.
    expect(noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000 })).toEqual({ gone: [], undecided: [] })
    expect(self(w, k.S1)['ended']).toBeNull()
    expect(launch(w, k.run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
  }, 120_000)

  it('the client is judged from what it is: its executable, never a bare name (clientOf)', () => {
    const v = '/home/u/.local/share/claude/versions/2.1.329'
    expect(clientOf({ exe: v, argv: ['claude bg-spare', '--bg-spare', '/tmp/x.sock'] })).toBe('claude')
    expect(clientOf({ exe: '/home/u/.local/bin/claude', argv: ['claude'] })).toBe('claude')
    expect(clientOf({ exe: '/usr/bin/codex', argv: ['codex'] })).toBe('codex')
    expect(clientOf({ exe: '/usr/bin/node', argv: ['node', '/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js'] })).toBe('claude')
    expect(clientOf({ exe: '/usr/bin/node', argv: ['node', '-e', 'setTimeout(()=>{},1500)'] })).toBeNull()
    expect(clientOf({ exe: '/usr/bin/node', argv: ['claude bg-spare'] })).toBeNull()
    expect(clientOf({ exe: '/usr/bin/dash', argv: ['sh', '-c', 'x'] })).toBeNull()
    expect(clientOf({ exe: '/usr/bin/timeout', argv: ['timeout', '60', 'node'] })).toBeNull()
    // The executable unreadable (another user's process): argv[0]'s first word.
    expect(clientOf({ exe: null, argv: ['claude bg-pty-host'] })).toBe('claude')
    expect(clientOf({ exe: null, argv: ['node', '/x/node_modules/@anthropic-ai/claude-code/cli.js'] })).toBeNull()
    // D950: the npm launcher counts only as the script node runs.
    const entry = '/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js'
    const node = (...argv: string[]): ReturnType<typeof clientOf> => clientOf({ exe: '/usr/bin/node', argv: ['node', ...argv] })
    expect(node('--no-warnings', entry, '--resume')).toBe('claude')
    for (const flags of [['--use-system-ca'], ['--dns-result-order=ipv4first'], ['-r', '/tmp/m.js'], ['--import', 'mod'], ['--env-file', 'f'], ['--max-old-space-size', '8192'], ['--max-old-space-size=8192', '--'], ['--require=x', '--use-system-ca']]) {
      expect(node(...flags, entry), flags.join(' ')).toBe('claude')
    }
    expect(node('/tmp/hook-wrapper.cjs', entry)).toBeNull()
    for (const f of ['-e', '--eval', '-p', '--print', '-c', '--check', '-i', '--interactive', '-', '--eval=1', '-p=1']) expect(node(f, '1', entry), f).toBeNull()
    expect(node('--unknown-flag-with-value', 'v', entry)).toBeNull()
    expect(node('--eval=1', entry)).toBeNull()
    expect(node('--print=1', entry)).toBeNull()
    expect(node('-pe', '1', entry)).toBeNull()
    expect(node('-pe', entry)).toBeNull()
    expect(node('--run', entry, '/tmp/wrapper.js')).toBeNull()
    expect(node('--test', entry)).toBeNull()
    expect(node('--watch', entry)).toBeNull()
    // --watch-path turns watch mode on as --watch does: the process is the watcher, not the client.
    expect(node('--watch-path=/x', entry)).toBeNull()
    expect(node('--watch-path', '/x', entry)).toBeNull()
    expect(node('inspect', entry)).toBeNull()
    for (const f of ['--disable-warning', '--report-dir', '--openssl-config', '--icu-data-dir', '--snapshot-blob', '--localstorage-file', '--test-reporter-destination', '--experimental-config-file']) {
      expect(node(f, entry, '/tmp/wrapper.js'), f).toBeNull()
      expect(node(f, 'v', entry), f).toBe('claude')
    }
    expect(recordableClientProcess(1, () => ({ exe: v, argv: ['claude'] }))).toBe(false)
  })

  it('a session still running beside the start (its client this test\'s own process) is left open with its run', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const { next, nextStart } = killedLines(k.events)
    replayRecordedSession(w, k.events, { lines: (l) => l >= next && l <= nextStart })
    expect(self(w, k.S1)['ended']).toBeNull()
    expect(launch(w, k.run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
    expect(lanes(w, k.run).every((l) => l.ended === null)).toBe(true)
  }, 120_000)
})

describe('the killed session found gone by the next start, through the hooks', () => {
  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('its run is stopped with its session, and the packet, the status and the doctor say "stopped unfinished with its session", the read "stopped with its session"', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'passing')
    const { next, nextStart } = killedLines(k.events)
    const fired = replayRecordedSession(w, k.events, { lines: (l) => l >= next && l <= nextStart })
    await drainStaging(w)
    const noticer = sessionGoneNoticer(k.S2)
    expect(self(w, k.S1)).toMatchObject({ ended: SESSION_GONE, noticed_by: noticer, stopped_at: null })
    expect(sessionStopNoticerOf(String(launch(w, k.run)['unlisted_by']))).toBe(noticer)
    expect(lanes(w, k.run).map((l) => [l.ended, l.noticed_by, l.stopped_at])).toEqual([['no-stop', noticer, null], ['no-stop', noticer, null], ['no-stop', noticer, null]])
    const packet = fired.flatMap((f) => f.stdout).map((o) => (hookJson(o)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']).find((x) => typeof x === 'string') as string
    expect(packet).toMatch(new RegExp(`^Workflow run "${k.run}" \\(label [^)]*\\) stopped unfinished with its session: the start of session ${k.S2}, which found its process gone, and no result arrived; 3 subagents, 0 ended with a summary, 0 stopped leaving no summary, 3 ended without a stop event\\. Read the run: treecontext_export with run "${k.run}"\\.$`, 'm'))
    const client = await mcpOver(w)
    const status = parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
    const stopped = (status['workflow_runs'] as { stopped_unfinished?: Array<Record<string, unknown>> } | undefined)?.stopped_unfinished
    expect(stopped?.map((s) => [s['run'], s['state'], s['noticed_by'], 'client_list_stopped_naming_it' in s])).toEqual([[k.run, 'stopped unfinished', noticer, false]])
    const doctor = spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }) as unknown as { stdout: string }
    const row = doctor.stdout.split('\n').find((l) => /Workflow runs:/.test(l))
    expect(row).toContain(`stopped unfinished with its session: ${k.run} (the session ended at an exit or was found gone, noticed `)
    expect(row).not.toContain('stopped unfinished: ')
    // S2's start ran under this test's own process, which is no client: the
    // doctor counts it among the sessions a kill of which is never noticed.
    expect(doctor.stdout.split('\n').find((l) => /Session ends:/.test(l))).toMatch(/: 1 of 1 session with no end recorded has no client process recorded, so a kill of it is never noticed \(/)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: k.run } }))
    expect((read['run_read'] as { facts: Record<string, unknown> }).facts).toMatchObject({ state: 'stopped with its session', noticed_by: noticer })
    const session = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session: k.S1 } }))
    expect(session['session_read']).toMatchObject({ state: 'gone', noticed_by: noticer })
  }, 180_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('two workflows at once: both runs are stopped with the session, and a lane whose run is not yet known ends without a stop event, its run still not known (D669)', async () => {
    // COMPOSED, said as such: two-workflows-at-once (2.1.328) to its five
    // subagents' starts, its client a passing stand-in, then the next
    // session of session-killed-with-workflow-running started in the same
    // checkout.
    const w = world()
    await openCaptureWorld(w)
    const two = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const start = two.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const cut = two.findIndex((e) => e['hook_event_name'] === 'Stop')
    replayRecordedSession(w, two, { lines: (l) => l < start })
    replayRecordedSession(w, two, { lines: (l) => l === start, client: 'passing' })
    replayRecordedSession(w, two, { lines: (l) => l > start && l < cut })
    await drainStaging(w)
    const waiting = rows<{ agent_id: string }>(w, "SELECT agent_id FROM session_registry WHERE workflow_wait = 1 AND workflow_run IS NULL AND agent_id != ''")
    expect(waiting.length, 'lanes whose run is not yet known').toBeGreaterThan(0)
    const killed = KILLED()
    const { next, nextStart } = killedLines(killed)
    replayRecordedSession(w, killed, { lines: (l) => l >= next && l <= nextStart })
    const runs = rows<{ run: string; unlisted_by: string | null }>(w, 'SELECT run, unlisted_by FROM workflow_launches ORDER BY launched_at')
    expect(runs).toHaveLength(2)
    for (const r of runs) expect(sessionStopNoticerOf(r.unlisted_by)).toBe(sessionGoneNoticer(String(killed[next]!['session_id'])))
    for (const a of waiting) {
      expect(rows(w, 'SELECT ended, workflow_run, workflow_wait FROM session_registry WHERE agent_id = ?', a.agent_id)).toEqual([{ ended: 'no-stop', workflow_run: null, workflow_wait: 1 }])
    }
    expect(rows(w, "SELECT 1 FROM session_registry WHERE agent_id != '' AND stopped_at IS NULL AND ended IS NULL")).toEqual([])
  }, 180_000)

  it('a run the client\'s list already dropped stays "stopped before finishing", by the list', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const end = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    replayRecordedSession(w, events, { lines: (l) => l < start })
    replayRecordedSession(w, events, { lines: (l) => l === start, client: 'passing' })
    replayRecordedSession(w, events, { lines: (l) => l > start && l < end })
    const { run } = launchOf(events)
    const before = launch(w, run)
    expect(before['unlisted_at']).not.toBeNull()
    const killed = KILLED()
    const { next, nextStart } = killedLines(killed)
    replayRecordedSession(w, killed, { lines: (l) => l >= next && l <= nextStart })
    expect(launch(w, run)).toEqual(before)
    expect(sessionStopNoticerOf(String(before['unlisted_by']))).toBeNull()
  }, 180_000)
})

describe('an exit stops the workflow with its session (D519), also after a /clear and through an outage', () => {
  // COMPOSED, said as such: step A of terminal-clear-stop-restart (2.1.327)
  // to the new session's start after the /clear (line 27), its three
  // subagents still working, then that session's exit (line 116, the
  // client's session end event with the reason "prompt_input_exit"): the
  // developer exits right after the /clear. The run was launched before the
  // /clear, in the session the exiting one continues.
  const exitAfterClear = async (o: { held?: boolean } = {}): Promise<{ w: CaptureWorld; run: string; S1: string; S2: string; at: number }> => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    expect([events[116]!['hook_event_name'], events[116]!['reason'], events[116]!['session_id']]).toEqual(['SessionEnd', 'prompt_input_exit', events[27]!['session_id']])
    replayRecordedSession(w, events, { lines: (l) => l <= 27 })
    await drainStaging(w)
    const S2 = String(events[27]!['session_id'])
    if (o.held) markSessionWaiting(w.dbPath!, S2)
    replayRecordedSession(w, events, { lines: (l) => l === 116 })
    const [held] = rows<{ received_at: number }>(w, "SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ?", S2)
    if (o.held) expect(held, 'held at the door: not in the store yet').toBeUndefined()
    await drainStaging(w)
    const at = rows<{ received_at: number }>(w, "SELECT received_at FROM held_events WHERE kind = 'session-end' AND session_id = ?", S2)[0]!.received_at
    return { w, run: launchOf(events).run, S1: String(events[0]!['session_id']), S2, at }
  }

  const expectStopped = (x: { w: CaptureWorld; run: string; S1: string; S2: string; at: number }): void => {
    const noticer = 'the client\'s session end event (SessionEnd), reason "prompt_input_exit"'
    expect(self(x.w, x.S2)).toMatchObject({ ended: SESSION_ENDED_BY_EVENT, noticed_at: x.at, noticed_by: noticer, stopped_at: null })
    // The session before the /clear keeps its end by the clear.
    expect(self(x.w, x.S1)).toMatchObject({ ended: SESSION_ENDED_BY_EVENT, noticed_by: 'the client\'s session end event (SessionEnd), reason "clear"' })
    expect(launch(x.w, x.run)).toEqual({ ended_at: null, unlisted_at: x.at, unlisted_by: `stopped with its session: ${noticer}` })
    expect(lanes(x.w, x.run).map((l) => [l.ended, l.noticed_by])).toEqual([['no-stop', noticer], ['no-stop', noticer], ['no-stop', noticer]])
  }

  it('at receipt: the run stopped with its session at the exit\'s moment, its three lanes ended without a stop event then', async () => {
    const x = await exitAfterClear()
    expectStopped(x)
    const client = await mcpOver(x.w)
    const read = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: x.run } }))
    expect((read['run_read'] as { facts: Record<string, unknown> }).facts['state']).toBe('stopped with its session')
    expect((read['lanes'] as Array<{ outcome: string }>).map((l) => l.outcome)).toEqual([OUTCOME_NO_STOP, OUTCOME_NO_STOP, OUTCOME_NO_STOP])
  }, 180_000)

  it('held beside the store (an outage) and replayed by the drain: the same, at the exit\'s recorded moment', async () => {
    expectStopped(await exitAfterClear({ held: true }))
  }, 180_000)
})

describe('a session cleared and then killed settles the run it carried, through the real hooks (D966)', () => {
  const once = async (e: import('node:child_process').ChildProcess, ev: string): Promise<void> => { await new Promise<void>((r) => e.once(ev, () => r())) }
  // The recording is terminal-clear-stop-restart (2.1.327), its lines up to
  // the new session's start after the /clear (line 27), as the exit row
  // above: the run was launched in the session before the /clear, whose own
  // end is the clear's.
  it('a start that finds the continuation gone stops the run once, by that start, and leaves the cleared session\'s own end', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l <= 27 })
    await drainStaging(w)
    const S1 = String(events[0]!['session_id'])
    const S2 = String(events[27]!['session_id'])
    const { run } = launchOf(events)
    const db = writable(w)
    // D969: no event of S1's own main agent reached the store after its link
    // (its end by the clear is not one): its conversation reads moved on.
    expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = ? AND agent_id = ''").get(S1)).toEqual({ carried_by: S2 })
    // The recorded /clear is linked by the hooks (the client's own process is
    // the one the beacon is keyed by, so one stand-in cannot be given to each
    // hook): the continuation's client is then given as a process that has
    // exited, recorded as a start would have recorded it.
    const dead = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    await once(dead, 'exit')
    expect(recordSessionProcess(db as never, S2, dead.pid!, { recordable: () => true })).toBe(true)
    expect(launch(w, run)['unlisted_at']).toBeNull()
    const pass = noticeGoneSessions(db as never, { session: 'a-later-session', at: 2_000_000_000, probe: hostProbe })
    expect(pass.gone).toContain(S2)
    expect(launch(w, run)).toMatchObject({ ended_at: null, unlisted_at: 2_000_000_000, unlisted_by: `stopped with its session: ${sessionGoneNoticer('a-later-session')}` })
    expect(self(w, S1)).toMatchObject({ ended: SESSION_ENDED_BY_EVENT, noticed_by: 'the client\'s session end event (SessionEnd), reason "clear"' })
    expect(noticeGoneSessions(db as never, { session: 'b-later-session', at: 2_000_000_001, probe: hostProbe }).gone).toEqual([])
  }, 180_000)
})

describe('a list that names a run stopped with its session again', () => {
  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('reopens it and gives its lanes back, as for a run a list dropped (no settlement is final)', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    const pid = Number(self(w, k.S1)['pid'])
    noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000, probe: probeWith({ gone: pid }) })
    expect(lanes(w, k.run).every((l) => l.ended === 'no-stop')).toBe(true)
    noteListedTasks(db as never, k.S1, [k.taskId], 2_000_000_010, 'Stop')
    expect(launch(w, k.run)['unlisted_at']).toBeNull()
    expect(lanes(w, k.run).every((l) => l.ended === null)).toBe(true)
  }, 120_000)
})

describe('unit 5 fixes: what the review found the suite did not hold', () => {
  const tableDump = (w: CaptureWorld): string => JSON.stringify([rows(w, 'SELECT * FROM session_registry ORDER BY session_id, agent_id'), rows(w, 'SELECT * FROM workflow_launches ORDER BY task_id')])

  // terminal-clear-stop-restart (2.1.327): S2 (after the /clear) is resumed
  // at line 99 and exits at line 116. Composed by order only: the exit is
  // fired before the resume's start, held at the door, so the drain lands
  // it after the resume registered.
  const resumedAndExited = async (order: 'exit-held-then-resume' | 'exit-then-resume'): Promise<{ w: CaptureWorld; S2: string }> => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    expect([events[99]!['source'], events[116]!['reason']]).toEqual(['resume', 'prompt_input_exit'])
    replayRecordedSession(w, events, { lines: (l) => l < 99 })
    await drainStaging(w)
    const S2 = String(events[99]!['session_id'])
    if (order === 'exit-held-then-resume') markSessionWaiting(w.dbPath!, S2)
    replayRecordedSession(w, events, { lines: (l) => l === 116 })
    if (order === 'exit-then-resume') await drainStaging(w)
    replayRecordedSession(w, events, { lines: (l) => l === 99, ...lingering(w) })
    await drainStaging(w)
    expect(rows(w, "SELECT 1 FROM held_events WHERE kind = 'session-end' AND session_id = ?", S2), 'the exit is held').toHaveLength(1)
    return { w, S2 }
  }

  for (const order of ['exit-held-then-resume', 'exit-then-resume'] as const) {
    it.skipIf(NO_CLIENT_PROCESS_RECORDED)(`a session resumed after an end it received earlier is live (${order})`, async () => {
      const { w, S2 } = await resumedAndExited(order)
      expect(self(w, S2)).toMatchObject({ ended: null, noticed_at: null, noticed_by: null })
      const client = await mcpOver(w)
      expect((parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session: S2 } }))['session_read'] as Record<string, unknown>)['state']).toBe('live')
    }, 180_000)
  }

  it('an end or a session stop settles no launch made after it and no subagent started after it', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    const [l] = rows<{ launched_at: number }>(w, 'SELECT launched_at FROM workflow_launches WHERE run = ?', k.run)
    const before = tableDump(w)
    inImmediate(db as never, () => stopWithSession(db as never, [k.S1], l!.launched_at - 1, 'a stop before the launch'))
    expect(tableDump(w)).toBe(before)
  }, 120_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a resume clears an earlier end: found gone, then started again under its id, it is live, its latest life begun then', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000, probe: probeWith({ gone: Number(self(w, k.S1)['pid']) }) })
    expect(self(w, k.S1)['ended']).toBe(SESSION_GONE)
    recordSessionProcess(db, k.S1, process.pid, { at: 2_000_000_100, source: 'resume' })
    expect(self(w, k.S1)).toMatchObject({ ended: null, noticed_at: null, noticed_by: null })
    expect(rows(w, "SELECT resumed_at FROM session_registry WHERE session_id = ? AND agent_id = ''", k.S1)).toEqual([{ resumed_at: 2_000_000_100 }])
  }, 120_000)

  it('an end with the reason "other" while the run is open records the end and settles nothing (D649)', async () => {
    // COMPOSED, said as such: session-killed-with-workflow-running's S1 to
    // its subagents' calls, then the recording's own end event (line 19,
    // reason "other") fired under S1's id.
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const end = k.events.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    expect(k.events[end]!['reason']).toBe('other')
    const before = JSON.stringify([lanes(w, k.run), launch(w, k.run)])
    replayRecordedSession(w, k.events, { lines: (l) => l === end, sessionId: k.S1 })
    expect(self(w, k.S1)).toMatchObject({ ended: SESSION_ENDED_BY_EVENT, noticed_by: 'the client\'s session end event (SessionEnd), reason "other"' })
    expect(JSON.stringify([lanes(w, k.run), launch(w, k.run)])).toBe(before)
  }, 120_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a pid handed on to a live process that started at another moment is the session gone; the same start is live; another numbering decides nothing and writes nothing', async () => {
    const row = { host: hostProbe.host(), pid: process.pid, start: hostProbe.startMoment(process.pid), token: hostProbe.startToken!(process.pid), ns: hostProbe.pidNamespace!('self') }
    expect(judgeSessionProcess(row, hostProbe)).toBe('live')
    // pid reuse: the id is held by a live process (this one) whose start is another.
    expect(judgeSessionProcess({ ...row, start: (row.start ?? 0) - 3600, token: row.token === null ? null : `${row.token}0` }, hostProbe)).toBe('gone')
    expect(judgeSessionProcess({ ...row, ns: 'pid:[1]' }, hostProbe)).toBe('other-numbering')
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const db = writable(w)
    const before = tableDump(w)
    const pass = noticeGoneSessions(db as never, { session: k.S2, at: 2_000_000_000, probe: { ...hostProbe, pidNamespace: () => 'pid:[1]' } })
    expect(pass.undecided).toEqual([{ session: k.S1, why: 'other-numbering' }])
    expect(tableDump(w)).toBe(before)
  }, 120_000)

  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('a start never judges the session it continues: its /clear chain, or the predecessor its start names (D603)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    replayRecordedSession(w, events, { lines: (l) => l === 0, ...lingering(w) })
    replayRecordedSession(w, events, { lines: (l) => l > 0 && l <= 27 })
    const S1 = String(events[0]!['session_id'])
    expect(self(w, S1)['pid']).not.toBeNull()
    const S2 = String(events[27]!['session_id'])
    const db = writable(w)
    const gone = probeWith({ gone: Number(self(w, S1)['pid']) })
    const before = tableDump(w)
    // S1 has live workflow lanes and a process this probe calls gone: only its link to S2 keeps it.
    expect(noticeGoneSessions(db as never, { session: S2, at: 2_000_000_000, probe: gone })).toEqual({ gone: [], undecided: [] })
    // A predecessor named by the start, not yet linked in the store.
    db.prepare("DELETE FROM store_config WHERE key LIKE 'session_chain:%'").run()
    expect(noticeGoneSessions(db as never, { session: S2, continues: [S1], at: 2_000_000_000, probe: gone })).toEqual({ gone: [], undecided: [] })
    expect(tableDump(w)).toBe(before)
    // The control: unlinked and unnamed, and holding its lanes as it would
    // with no /clear (D966: the link carried them to S2), S1 is found gone.
    db.prepare('UPDATE session_registry SET carried_by = NULL').run()
    expect(noticeGoneSessions(db as never, { session: S2, at: 2_000_000_000, probe: gone }).gone).toEqual([S1])
  }, 240_000)

  // GNU timeout where there is one (Linux); macOS has none, and Windows's
  // TIMEOUT.EXE is another program that runs nothing: there a node script
  // that runs the hook and exits with it stands in front of it.
  const IN_FRONT = process.platform === 'linux'
    ? ['timeout', '120']
    : [process.execPath, '-e', "process.exit(require('node:child_process').spawnSync(process.argv[1], process.argv.slice(2), { stdio: 'inherit' }).status ?? 1)"]

  it('a hook whose parent is a process a developer put in front of it (timeout, or a node script where there is no GNU timeout) records no client, and its session is never found gone', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = KILLED()
    const { start, next, nextStart } = killedLines(events)
    replayRecordedSession(w, events, { lines: (l) => l < start })
    replayRecordedSession(w, events, { lines: (l) => l === start, wrapper: IN_FRONT })
    replayRecordedSession(w, events, { lines: (l) => l > start && l < next })
    const S1 = String(events[start]!['session_id'])
    expect(self(w, S1)['pid']).toBeNull()
    const { run } = launchOf(events)
    replayRecordedSession(w, events, { lines: (l) => l >= next && l <= nextStart })
    expect(self(w, S1)['ended']).toBeNull()
    expect(launch(w, run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
    // Every capture client install detects by its command is a client by that executable name.
    for (const a of AGENTS.filter((x) => ['claude', 'codex', 'agy'].includes(x.slug))) for (const c of a.detectCommands ?? []) expect(clientOf({ exe: `/opt/bin/${c}`, argv: [c] }), c).toBe(c)
  }, 180_000)

  // Real processes, as the review read them: a copy of a binary at a path
  // shaped as Claude Code's native install is a client whatever its title;
  // node is not, whatever its title, unless it runs the npm entry script.
  const copiedAt = (rel: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-native-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const file = join(dir, rel)
    mkdirSync(join(file, '..'), { recursive: true })
    copyFileSync('/bin/sh', file)
    chmodSync(file, 0o755)
    return file
  }
  const alive = (cmd: string, args: string[], o: { argv0?: string } = {}): number => {
    const c = spawn(cmd, args, { stdio: 'ignore', ...o })
    defers.push(() => { try { c.kill() } catch { /* ended */ } })
    return c.pid!
  }
  const settle = (): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200) }

  it.skipIf(process.platform !== 'linux')('a process whose executable sits at …/claude/versions/9.9.9 is a client, under the title "claude bg-spare" too; a node process under that title, or a bare node one-liner, is not', () => {
    const native = copiedAt(join('claude', 'versions', '9.9.9'))
    const a = alive(native, ['-c', 'sleep 30; exit 0'])
    const b = alive(native, ['-c', 'sleep 30; exit 0'], { argv0: 'claude bg-spare' })
    const c = alive(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { argv0: 'claude bg-spare' })
    const d = alive(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'])
    settle()
    expect(processIdentityOf(b)?.argv[0]).toBe('claude bg-spare')
    expect([a, b, c, d].map((p) => recordableClientProcess(p))).toEqual([true, true, false, false])
  })

  it.skipIf(process.platform !== 'linux')('a session whose start ran under a native-shaped client is recorded; one under a bare node one-liner records nothing and is never found gone', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = KILLED()
    const { start, next, nextStart } = killedLines(events)
    const S1 = String(events[start]!['session_id'])
    const native = copiedAt(join('claude', 'versions', '9.9.9'))
    replayRecordedSession(w, events, { lines: (l) => l < start })
    replayRecordedSession(w, events, { lines: (l) => l === start, wrapper: [native, '-c', '"$@"; exit $?', 'claude'] })
    expect(self(w, S1)['pid'], 'the native-shaped parent was recorded').not.toBeNull()
    // The same start under a node one-liner standing in front of the hook.
    replayRecordedSession(w, events, { lines: (l) => l === start, wrapper: [process.execPath, '-e', "process.exit(require('node:child_process').spawnSync(process.argv[1], process.argv.slice(2), { stdio: 'inherit' }).status ?? 1)"] })
    expect(self(w, S1)['pid']).toBeNull()
    replayRecordedSession(w, events, { lines: (l) => l > start && l < next })
    const { run } = launchOf(events)
    replayRecordedSession(w, events, { lines: (l) => l >= next && l <= nextStart })
    expect(self(w, S1)['ended']).toBeNull()
    expect(launch(w, run)).toEqual({ ended_at: null, unlisted_at: null, unlisted_by: null })
  }, 180_000)

  it('the doctor\'s row counts the sessions a kill of which is never noticed', () => {
    expect(unwatchedSessionsRow({ open: 3, unwatched: 0 })).toBeNull()
    expect(unwatchedSessionsRow({ open: 3, unwatched: 2 })?.detail).toBe('2 of 3 sessions with no end recorded have no client process recorded, so a kill of one of them is never noticed (a client this build does not recognise, a hook command with a process in front of the hook, or any session on Windows, where the hook\'s parent is the shell that runs it, not the client; sessions from before 0.1.0-beta.5 are left out); treecontext_export with session reads one')
  })

  it('no export carries a session\'s process facts: the default handoff, a run\'s export and the whole form', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const facts = rows<{ pid: number; host: string; proc_start_token: string | null; proc_start: number | null }>(w, "SELECT pid, host, proc_start_token, proc_start FROM session_registry WHERE session_id = ? AND agent_id = ''", k.S1)[0]!
    // Windows records none (NO_CLIENT_PROCESS_RECORDED); the checks of the
    // exports' keys below run there too.
    expect(facts.pid === null, 'a client process is recorded wherever this build records one').toBe(NO_CLIENT_PROCESS_RECORDED)
    const client = await mcpOver(w)
    const outs = [
      await client.callTool({ name: 'treecontext_export', arguments: {} }),
      await client.callTool({ name: 'treecontext_export', arguments: { run: k.run } }),
      await client.callTool({ name: 'treecontext_export', arguments: { form: 'whole', secrets_acknowledged: true } }),
    ].map((r) => JSON.stringify(r))
    for (const o of outs) {
      expect(o.length).toBeGreaterThan(50)
      if (facts.proc_start_token !== null) expect(o).not.toContain(facts.proc_start_token)
      if (facts.pid !== null) expect(o).not.toMatch(new RegExp(`pid\\\\?"\\s*:\\s*${facts.pid}\\b`))
      expect(o).not.toMatch(/proc_start|proc_ns/)
      expect(o).not.toContain(`"host`)
      // The start moment as a bare number, where it is not a second of the wall clock: on macOS
      // it is one (read from the process's start time), and an export's own rows carry moments of
      // the same second, so there the keys above are the check.
      if (facts.proc_start !== null && Math.abs(facts.proc_start - Date.now() / 1000) > 86_400) expect(o).not.toContain(String(facts.proc_start))
    }
  }, 180_000)
})

// The fork unit's review, finding F3 (its probe P4): with no fork anywhere,
// a session of a /clear line found gone stops its own work only, as before
// the fork unit; the session it continues, resumed and running a workflow
// of its own, is judged for itself.
describe('a /clear line\'s later session found gone (F3)', () => {
  it('leaves the earlier session\'s new run and lane alone', async () => {
    const { FlatStore } = await import('../src/flat-store.js')
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
    const { hostname } = await import('node:os')
    const dir = mkdtempSync(join(tmpdir(), 'tc-f3-'))
    try {
      const p = join(dir, 'db.sqlite')
      const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(p)), ownsDatabase: true, retentionInterval: 1_000_000 }); await s.close()
      const db = new DatabaseSync(p)
      const self = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
      registerSelf(db as never, 'S0', self, 100)
      db.prepare("INSERT INTO store_config (key, value) VALUES ('session_chain:S1', ?)").run(JSON.stringify('S0'))
      registerSelf(db as never, 'S1', self, 120)
      db.prepare("UPDATE session_registry SET pid = 999999, host = ? WHERE session_id = 'S1' AND agent_id = ''").run(hostname())
      db.prepare("INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES ('t2', 'w2', 'S0', 160)").run()
      registerSubagent(db as never, 'S0', 'b1', 'workflow-subagent', self, 161)
      db.prepare("UPDATE session_registry SET workflow_run = 'w2' WHERE agent_id = 'b1'").run()
      settleGoneSession(db as never, { session: 'S1', host: hostname(), pid: 999999, start: null, token: null, ns: null, life: 120 }, { noticingSession: 'S9', at: 300 })
      expect(db.prepare('SELECT unlisted_at FROM workflow_launches').all()).toEqual([{ unlisted_at: null }])
      expect(db.prepare("SELECT ended FROM session_registry WHERE agent_id = 'b1'").all()).toEqual([{ ended: null }])
      db.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('a session found gone is settled on the whole tuple it was judged on, and with what it carried (D951, D952)', () => {
  const probe = { host: () => 'host', exists: () => false, startMoment: () => 1 }
  const withDb = async (work: (db: DatabaseSync) => void | Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'gone-tuple-'))
    const db = new DatabaseSync(join(dir, 'journal.db'))
    const { FlatStore } = await import('../src/flat-store.js')
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const store = await FlatStore.open({ database: openNodeSqlite(db) })
    try { await work(db) } finally { await store.close(); if (db.isOpen) db.close(); rmSync(dir, { force: true, recursive: true }) }
  }
  it('a resume that took the same process number on a host without start tokens is left live and not reported gone', async () => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',1)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 1, source: 'startup' })
      const [judged] = judgeOtherSessions(db, 'S2', { probe }).gone
      expect(judged).toBeDefined()
      recordSessionProcess(db, 'S1', 777, { probe: { ...probe, exists: () => true, startMoment: () => 1 }, recordable: () => true, at: 21, source: 'resume' })
      expect(inImmediate(db, () => settleGoneSession(db, judged!, { noticingSession: 'S2', at: 20 }))).toBe(false)
      expect(db.prepare("SELECT ended, resumed_at FROM session_registry WHERE session_id = 'S1'").get()).toMatchObject({ ended: null, resumed_at: 21 })
    })
  })
  it('a session settled by another start between the verdict and the write is not reported by this pass', async () => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',1)").run()
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at) VALUES('t1','r1','S1',1)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 1, source: 'startup' })
      db.prepare("UPDATE session_registry SET ended = 'session-end' WHERE session_id = 'S1'").run()
      // the other start settles it from inside the verdict's own callback
      const waiting = (): boolean => {
        db.prepare("UPDATE workflow_launches SET unlisted_at = 19 WHERE task_id = 't1'").run()
        return false
      }
      expect(noticeGoneSessions(db, { session: 'S2', at: 20, probe, waiting }).gone).toEqual([])
    })
  })
  it('a session whose verdict was made while another start settled it first is reported once', async () => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',1)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 1, source: 'startup' })
      const [judged] = judgeOtherSessions(db, 'S2', { probe }).gone
      expect(inImmediate(db, () => settleGoneSession(db, judged!, { noticingSession: 'S2', at: 20 }))).toBe(true)
      expect(inImmediate(db, () => settleGoneSession(db, judged!, { noticingSession: 'S3', at: 21 }))).toBe(false)
    })
  })
  it('two starts that judged one session whose own end is recorded and whose work is open: only the first settles and reports it', async () => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',1)").run()
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at) VALUES('t1','r1','S1',1)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 1, source: 'startup' })
      db.prepare("UPDATE session_registry SET ended = 'session-end' WHERE session_id = 'S1'").run()
      expect(noticeGoneSessions(db, { session: 'S2', at: 20, probe }).gone).toEqual(['S1'])
      expect(noticeGoneSessions(db, { session: 'S3', at: 21, probe }).gone).toEqual([])
      expect(db.prepare('SELECT unlisted_at FROM workflow_launches').get()).toEqual({ unlisted_at: 20 })
      // the verdict of a start that judged before the first settled it
      const stale = { session: 'S1', host: 'host', pid: 777, start: 1, token: null, ns: null, life: 1 }
      expect(inImmediate(db, () => settleGoneSession(db, stale, { noticingSession: 'S3', at: 21 }))).toBe(false)
    })
  })
  it.each([
    ['host', { host: 'other' }],
    ['proc_start', { start: 99 }],
    ['proc_ns', { ns: 'pid:[4026531836]' }],
    ['token', { token: 'boot:1' }],
    ['pid', { pid: 778 }],
    ['life', { life: 5 }],
  ])('a verdict whose %s differs from the registration at the write leaves the session open', async (_name, change) => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',1)").run()
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at) VALUES('t1','r1','S1',1)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 1, source: 'startup' })
      const [judged] = judgeOtherSessions(db, 'S2', { probe }).gone
      expect(judged).toBeDefined()
      expect(inImmediate(db, () => settleGoneSession(db, { ...judged!, ...change }, { noticingSession: 'S2', at: 20 }))).toBe(false)
      expect(db.prepare("SELECT ended FROM session_registry WHERE session_id = 'S1'").get()).toEqual({ ended: null })
      expect(db.prepare('SELECT unlisted_at FROM workflow_launches').get()).toEqual({ unlisted_at: null })
    })
  })
  it('a resume in the same moment as the start, by a process of another start moment, is left live', async () => {
    await withDb((db) => {
      db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES('S1','',5)").run()
      recordSessionProcess(db, 'S1', 777, { probe, recordable: () => true, at: 5, source: 'startup' })
      const [judged] = judgeOtherSessions(db, 'S2', { probe }).gone
      recordSessionProcess(db, 'S1', 777, { probe: { ...probe, exists: () => true, startMoment: () => 5 }, recordable: () => true, at: 5, source: 'resume' })
      expect(inImmediate(db, () => settleGoneSession(db, judged!, { noticingSession: 'S2', at: 20 }))).toBe(false)
    })
  })
  it.skipIf(process.platform !== 'linux')('a node hook wrapper given the client path as data is never recorded as the client, so S1 and its helper are not settled when it exits (D950)', async () => {
    const { once } = await import('node:events')
    const { writeFileSync } = await import('node:fs')
    const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
    const root = mkdtempSync(join(tmpdir(), 'wrap-'))
    const script = join(root, 'hook-wrapper.cjs')
    writeFileSync(script, 'setTimeout(() => {}, 250)\n')
    const wrapper = spawn(process.execPath, [script, join(root, 'node_modules/@anthropic-ai/claude-code/cli.js')], { stdio: 'ignore' })
    const exited = once(wrapper, 'exit')
    try {
      await once(wrapper, 'spawn')
      await withDb(async (db) => {
        const where = { cwd: root, toplevel: null, commonDir: null, branch: null, worktree: null }
        registerSelf(db as never, 'S1', where, 1)
        registerSubagent(db as never, 'S1', 'A', 'reviewer', where, 2)
        expect(recordSessionProcess(db, 'S1', wrapper.pid!)).toBe(false)
        await exited
        registerSelf(db as never, 'S2', where, 3)
        expect(noticeGoneSessions(db, { session: 'S2', at: 3 }).gone).toEqual([])
        expect(db.prepare("SELECT agent_id, ended FROM session_registry WHERE session_id = 'S1' ORDER BY agent_id").all())
          .toEqual([{ agent_id: '', ended: null }, { agent_id: 'A', ended: null }])
      })
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})


// D966: who holds open work across a /clear is stored at the link
// (recordClearLink, `carried_by`), never computed from the sessions'
// moments. Every row builds its line in the order things happen, each /clear
// linked by the function the session-start hook calls, given the client
// process the successor's start met (a /clear keeps the client's process).
describe('a session ending settles the work it carries across a /clear, by one rule for an exit and for being found gone (D966)', () => {
  const where = { cwd: '/x', toplevel: null, commonDir: null, branch: null, worktree: null }
  const alive = (...pids: number[]) => ({ host: () => 'host', exists: (p: number) => pids.includes(p), startMoment: () => 1 })
  const withDb = async (work: (db: DatabaseSync) => void | Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'carried-'))
    const db = new DatabaseSync(join(dir, 'journal.db'))
    const { FlatStore } = await import('../src/flat-store.js')
    const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
    const store = await FlatStore.open({ database: openNodeSqlite(db) })
    try { await work(db) } finally { await store.close(); if (db.isOpen) db.close(); rmSync(dir, { force: true, recursive: true }) }
  }
  const pidOf = (db: DatabaseSync, id: string): number | null => (db.prepare("SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = ''").get(id) as { pid: number | null } | undefined)?.pid ?? null
  /** A session's start: its registration, the client process its start
   *  recorded, and, after a /clear, the link written as the hook writes it,
   *  with the process the start met (`met`: by default its own, else the one
   *  the /clear kept, its predecessor's; null where none was read). */
  const session = (db: DatabaseSync, id: string, at: number, o: { pid?: number; clears?: string; met?: number | null } = {}): void => {
    db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES(?, '', ?)").run(id, at)
    if (o.pid !== undefined) db.prepare("UPDATE session_registry SET host = 'host', pid = ?, proc_start = 1 WHERE session_id = ? AND agent_id = ''").run(o.pid, id)
    if (o.clears !== undefined) {
      const met = o.met !== undefined ? o.met : (o.pid ?? pidOf(db, o.clears))
      recordClearLink(db as never, id, o.clears, { met: met === null ? null : { pid: met, start: 1, token: null }, probe: alive() })
    }
  }
  /** A session started again under its id: in another client process
   *  (`pid`), as recordSessionProcess records a resume, or with none. */
  const resume = (db: DatabaseSync, id: string, at: number, pid?: number, o: { noMoment?: boolean } = {}): void => {
    if (pid !== undefined) recordSessionProcess(db as never, id, pid, { probe: alive(pid), recordable: () => true, ...(o.noMoment ? {} : { at, source: 'resume' }) })
    else markStartedAgain(db as never, id, at, 'resume')
  }
  const cleared = (db: DatabaseSync, id: string, at: number): void => actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'clear' }), receivedAt: at })
  const launch = (db: DatabaseSync, owner: string, at: number, task: string): void => {
    db.prepare('INSERT INTO workflow_launches(task_id,run,session_id,launched_at) VALUES(?,?,?,?)').run(task, `run-${task}`, owner, at)
  }
  const lane = async (db: DatabaseSync, owner: string, agent: string, at: number, waiting: boolean, type = 'workflow-subagent'): Promise<void> => {
    const { registerSubagent } = await import('../src/persistence/session-registry.js')
    registerSubagent(db as never, owner, agent, type, where, at)
    if (waiting) db.prepare('UPDATE session_registry SET workflow_wait = 1 WHERE session_id = ? AND agent_id = ?').run(owner, agent)
  }
  const open = (db: DatabaseSync): string[] => (db.prepare('SELECT task_id FROM workflow_launches WHERE unlisted_at IS NULL AND ended_at IS NULL ORDER BY task_id').all() as Array<{ task_id: string }>).map((r) => r.task_id)
  const laneEnd = (db: DatabaseSync, agent: string): string | null => (db.prepare('SELECT ended FROM session_registry WHERE agent_id = ?').get(agent) as { ended: string | null }).ended
  const selfEnd = (db: DatabaseSync, id: string): string | null => (db.prepare("SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''").get(id) as { ended: string | null }).ended
  const exit = (db: DatabaseSync, id: string, at: number): void => actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: at })
  const holder = (db: DatabaseSync, task: string): unknown => db.prepare('SELECT session_id, carried_by FROM workflow_launches WHERE task_id = ?').get(task)

  it('(a) an untracked S1 launched two runs and has a waiting lane, cleared to a tracked S2 that is killed: both runs stop and the lane is settled', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 2, 't1'); launch(db, 'S1', 3, 't2'); await lane(db, 'S1', 'w1', 4, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      expect(holder(db, 't1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
      expect(open(db)).toEqual([])
      expect(laneEnd(db, 'w1')).toBe('no-stop')
      expect(selfEnd(db, 'S1')).toBeNull()
    })
  })
  it('(b) S0 -> S1 -> S2, S1 resumed in a process that dies while S2 lives: what S2 carries stays open, only what S1 started after its resume is settled', async () => {
    await withDb(async (db) => {
      session(db, 'S0', 1); launch(db, 'S0', 5, 't0')
      session(db, 'S1', 10, { pid: 701, clears: 'S0' }); launch(db, 'S1', 12, 't1pre')
      cleared(db, 'S1', 19); session(db, 'S2', 20, { clears: 'S1', pid: 701 })
      resume(db, 'S1', 30, 703); launch(db, 'S1', 35, 't1')
      expect(noticeGoneSessions(db, { session: 'S9', at: 40, probe: alive(701) }).gone).toEqual(['S1'])
      expect(open(db)).toEqual(['t0', 't1pre'])
    })
  })
  it('(c) and (e) S1 launched t1, cleared to S2, was resumed elsewhere and runs on: S2 killed or exiting stops t1 and leaves what S1 started after its resume', async () => {
    const { retireLeftLive } = await import('../src/hooks/session-start.js')
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1'); await lane(db, 'S1', 'old', 6, true)
        cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
        resume(db, 'S1', 30, 701); retireLeftLive(db as never, 'S1', null, 'resume', 30)
        launch(db, 'S1', 35, 't2'); await lane(db, 'S1', 'new', 36, true)
        if (how === 'killed') expect(noticeGoneSessions(db, { session: 'S9', at: 40, probe: alive(701) }).gone).toEqual(['S2'])
        else exit(db, 'S2', 40)
        expect(open(db), how).toEqual(['t2'])
        expect([laneEnd(db, 'old'), laneEnd(db, 'new')], how).toEqual(['no-stop', null])
        expect(selfEnd(db, 'S1'), how).toBeNull()
      })
    }
  })
  it('(d) a continuation that ended by the client\'s word and then died settles the work that sits on its predecessor, at the next start', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 2, 't1')
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      actOnSessionEnd(db as never, { sessionId: 'S2', payload: JSON.stringify({ reason: 'other' }), receivedAt: 15 })
      expect(selfEnd(db, 'S2')).toBe('session-end')
      expect(open(db)).toEqual(['t1'])
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
      expect(open(db)).toEqual([])
      expect(selfEnd(db, 'S2')).toBe('session-end')
      expect(noticeGoneSessions(db, { session: 'S10', at: 21, probe: alive() }).gone).toEqual([])
    })
  })
  it('(f) a launch a fork took from the line, by the real link, is left alone by both ways', async () => {
    const { recordForkLinkMoving } = await import('../src/fork-move.js')
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1); launch(db, 'S1', 2, 't1'); launch(db, 'S1', 3, 't2')
        session(db, 'F', 5)
        inImmediate(db, () => recordForkLinkMoving(db as never, 'F', { origin: 'S1', kind: 'branch', at: 5, start: 'seen', startedAt: 5, sign: 'test' } as never))
        expect(db.prepare("SELECT DISTINCT session_id FROM workflow_launches").all()).toEqual([{ session_id: 'F' }])
        launch(db, 'S1', 4, 't3')
        session(db, 'S2', 10, { pid: 702, clears: 'S1' })
        if (how === 'killed') noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }); else exit(db, 'S2', 20)
        expect(open(db), how).toEqual(['t1', 't2'])
      })
    }
  })
  it('(g) the ordinary case: a session with no /clear, and S1 and S2 of one process, both found gone, stop their work as before', async () => {
    await withDb(async (db) => {
      session(db, 'A', 1, { pid: 703 }); launch(db, 'A', 2, 'ta')
      session(db, 'S1', 1, { pid: 777 }); launch(db, 'S1', 2, 't1')
      actOnSessionEnd(db as never, { sessionId: 'S1', payload: JSON.stringify({ reason: 'clear' }), receivedAt: 9 })
      session(db, 'S2', 10, { pid: 777, clears: 'S1' })
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone.sort()).toEqual(['A', 'S2'])
      expect(selfEnd(db, 'S1')).toBe('session-end')
      expect(open(db)).toEqual([])
    })
  })
  it('work a resumed earlier session starts after its /clear is its own; what the /clear carried goes on down the line', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 5, 'a')
      session(db, 'S2', 10, { clears: 'S1' }); session(db, 'S3', 20, { clears: 'S2', pid: 703 })
      resume(db, 'S1', 50); launch(db, 'S1', 60, 'b')
      expect(carriedWork(db as never, 'S3').launches.map((l) => l.task)).toEqual(['a'])
      expect(carriedWork(db as never, 'S1').launches.map((l) => l.task)).toEqual(['b'])
      expect(carriedWork(db as never, 'S2').launches).toEqual([])
    })
  })
  it('R2 (D967): a continuation whose start recorded no process takes the one its /clear kept, so it is found gone with it; an exit goes to it too', async () => {
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 701 }); launch(db, 'S1', 2, 't1')
        cleared(db, 'S1', 9); session(db, 'S2', 10, { clears: 'S1' })
        expect(db.prepare("SELECT pid, proc_start, proc_from FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").get(), how).toEqual({ pid: 701, proc_start: 1, proc_from: 'S1' })
        if (how === 'killed') expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
        else exit(db, 'S2', 20)
        expect(open(db), how).toEqual([])
      })
    }
  })
  it('R2 where the /clear\'s process cannot be told (none read at the start): the continuation stays untracked and its work open, never settled by the resumed earlier session\'s death (Neon, point 3)', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 701 }); launch(db, 'S1', 2, 't1')
      cleared(db, 'S1', 9); session(db, 'S2', 10, { clears: 'S1', met: null })
      expect(pidOf(db, 'S2')).toBeNull()
      resume(db, 'S1', 15, 800)
      // Q (800), the resumed S1's process, dies; P (701) runs S2 and its run.
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive(701) }).gone).toEqual(['S1'])
      expect(open(db)).toEqual(['t1'])
    })
  })
  it('a successor whose recorded start is earlier than the work it carried (a held start, a clock gone back) carries all the earlier session has open when that was not started again', async () => {
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1); launch(db, 'S1', 12, 't1')
        session(db, 'S2', 11, { pid: 702, clears: 'S1' })
        if (how === 'killed') noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }); else exit(db, 'S2', 20)
        expect(open(db), how).toEqual([])
      })
    }
  })
  it('a carried waiting lane that itself started again after the /clear stays carried', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); await lane(db, 'S1', 'w1', 4, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      db.prepare("UPDATE session_registry SET resumed_at = 15 WHERE agent_id = 'w1'").run()
      noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() })
      expect(laneEnd(db, 'w1')).toBe('no-stop')
    })
  })
  it('a resume of the earlier session retires only the lanes it holds, never those its continuation carries', async () => {
    const { retireLeftLive } = await import('../src/hooks/session-start.js')
    await withDb(async (db) => {
      session(db, 'S1', 1); await lane(db, 'S1', 'old', 4, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      resume(db, 'S1', 30)
      await lane(db, 'S1', 'new', 36, true)
      retireLeftLive(db as never, 'S1', null, 'resume', 40)
      expect([laneEnd(db, 'old'), laneEnd(db, 'new')]).toEqual([null, 'no-stop'])
      // A resume of the continuation retires what the /clear carried to it.
      retireLeftLive(db as never, 'S2', null, 'resume', 50)
      expect(laneEnd(db, 'old')).toBe('no-stop')
    })
  })
  it('the statements a start spends, and the rows it reads, do not grow with the old sessions of the store', async () => {
    const partial = /USING (COVERING )?INDEX (idx_workflow_launches_open|idx_workflow_launches_carried|idx_session_registry_live|idx_session_registry_carried|idx_session_registry_watched|sqlite_autoindex_session_registry_1|sqlite_autoindex_store_config_1)\b/
    const count = async (old: number): Promise<{ n: number; scans: string[] }> => {
      let n = 0
      const scans: string[] = []
      await withDb(async (db) => {
        for (let i = 0; i < old; i++) {
          session(db, `O${i}`, 1 + i, { pid: 800 + i, ...(i > 0 ? { clears: `O${i - 1}` } : {}) })
          launch(db, `O${i}`, 1 + i, `done${i}`)
          db.prepare("UPDATE workflow_launches SET ended_at = ? WHERE task_id = ?").run(2 + i, `done${i}`)
          await lane(db, `O${i}`, `old${i}`, 1 + i, false)
          db.prepare("UPDATE session_registry SET stopped_at = ? WHERE agent_id = ?").run(2 + i, `old${i}`)
          db.prepare("UPDATE session_registry SET ended = 'session-end' WHERE session_id = ? AND agent_id = ''").run(`O${i}`)
        }
        session(db, 'L1', 10_000); launch(db, 'L1', 10_001, 'tl')
        session(db, 'L2', 10_010, { pid: 900, clears: 'L1' })
        const counting = {
          prepare: (sql: string) => {
            n++
            if (!/^\s*PRAGMA/i.test(sql)) {
              for (const p of db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => null)) as Array<{ detail: string }>) {
                if (/^SCAN (s|session_registry|workflow_launches|store_config)\b/.test(p.detail) && !partial.test(p.detail)) scans.push(p.detail)
              }
            }
            return db.prepare(sql)
          },
          exec: (sql: string) => db.exec(sql),
        }
        expect(judgeOtherSessions(counting as never, 'S9', { probe: alive() }).gone.map((g) => g.session)).toEqual(['L2'])
      })
      return { n, scans }
    }
    const few = await count(5)
    const many = await count(500)
    expect(many.n).toBe(few.n)
    // No statement reads a whole table: each is a seek or a scan of a partial
    // index that holds only open work or sessions with no end.
    expect(many.scans).toEqual([])
  })
  it('a launch in the same second as its successor\'s start is carried; a second /clear of the resumed earlier session carries what it holds then, never what the first carried', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 10, 'same')
      session(db, 'S2', 10, { clears: 'S1' })
      resume(db, 'S1', 15); launch(db, 'S1', 20, 'later')
      session(db, 'S3', 25, { clears: 'S1' })
      expect(carriedWork(db as never, 'S2').launches.map((l) => l.task)).toEqual(['same'])
      expect(carriedWork(db as never, 'S3').launches.map((l) => l.task)).toEqual(['later'])
      expect(carriedWork(db as never, 'S1').launches).toEqual([])
    })
  })

  // The four sequences of the review's confirmation round (Neon, points 2 to 5).
  it('Neon 4: a resume that records no moment (a fork event\'s, an old build\'s) keeps what it starts after: the continuation\'s end leaves it, its own death settles it', async () => {
    for (const how of ['S2 killed', 'S2 exits', 'S1 killed'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1')
        cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
        resume(db, 'S1', 30, 701, { noMoment: true })
        expect(db.prepare("SELECT resumed_at FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get()).toEqual({ resumed_at: null })
        launch(db, 'S1', 35, 't2'); await lane(db, 'S1', 'b1', 36, true)
        if (how === 'S2 killed') noticeGoneSessions(db, { session: 'S9', at: 40, probe: alive(701) })
        else if (how === 'S2 exits') exit(db, 'S2', 40)
        else noticeGoneSessions(db, { session: 'S9', at: 40, probe: alive(702) })
        expect(open(db), how).toEqual(how === 'S1 killed' ? ['t1'] : ['t2'])
        expect(laneEnd(db, 'b1'), how).toBe(how === 'S1 killed' ? 'no-stop' : null)
      })
    }
  })
  // Neon 2 was written before D1261, when a /clear settled the Agent tool's
  // subagents, so one of the earlier session's landing after the link was
  // read as run by no successor. D1261: the client stops none at a /clear
  // and the one it kept runs on in the process the /clear kept; migration
  // 053 (D1520) carries its late start with the line, as the link carries
  // one already live.
  it('Neon 2 under D1261 (D1520): an Agent-tool subagent\'s start of an unresumed earlier session, landing after the link, goes with the line, and the successor\'s exit settles it', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 })
      cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      // An Agent-tool subagent's start of S1 landing after the /clear's link.
      await lane(db, 'S1', 'h1', 8, false, 'reviewer')
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = 'h1'").get()).toEqual({ carried_by: 'S2' })
      expect(laneEnd(db, 'h1')).toBeNull()
      exit(db, 'S2', 20)
      expect(laneEnd(db, 'h1')).toBe('no-stop')
    })
  })
  // What the placement trigger still carries once 053 carries every
  // subagent at its INSERT: a live lane left uncarried under a session its
  // /clear marked. Migration 050's pass over a line already open carried a
  // workflow's subagents only (carryHeldWork without agentTool) and marked
  // the earlier session, so an Agent-tool subagent of it stayed its own;
  // placed in a run afterwards, it goes with the line (D969).
  it('D969 placement: a live lane that migration 050\'s pass left with the earlier session it marked is carried when it is placed, and the continuation\'s exit settles it', async () => {
    const { carryHeldWork } = await import('../src/persistence/session-registry.js')
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 })
      await lane(db, 'S1', 'u1', 5, false, 'general-purpose')
      session(db, 'S2', 10, { pid: 702 })
      db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run('session_chain:S2', JSON.stringify('S1'))
      carryHeldWork(db as never, 'S1', 'S2', null)
      expect(db.prepare("SELECT agent_id, carried_by FROM session_registry WHERE session_id = 'S1' ORDER BY agent_id").all().map((r) => ({ ...r })))
        .toEqual([{ agent_id: '', carried_by: 'S2' }, { agent_id: 'u1', carried_by: null }])
      db.prepare("UPDATE session_registry SET workflow_wait = 1 WHERE session_id = 'S1' AND agent_id = 'u1'").run()
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = 'u1'").get()).toEqual({ carried_by: 'S2' })
      exit(db, 'S2', 20)
      expect(laneEnd(db, 'u1')).toBe('no-stop')
    })
  })
  it('Neon 3 and item 3: a link written late (a start held through an outage) after the earlier session was resumed elsewhere carries only what had begun by the /clear; the resumed session\'s death leaves the live continuation\'s run', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1')
      cleared(db, 'S1', 9)
      // S2's start is held; S1 is resumed in Q (800) and launches t2 there.
      resume(db, 'S1', 15, 800); launch(db, 'S1', 16, 't2')
      // The held start replayed: S2's client P (702) had exited by then, so
      // no process is recorded of its own; the start met P.
      session(db, 'S2', 10, { clears: 'S1', met: 702 })
      expect([holder(db, 't1'), holder(db, 't2')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: null }])
      // S1's recorded process is Q's, not the one the /clear kept: none taken.
      expect(pidOf(db, 'S2')).toBeNull()
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive(702) }).gone).toEqual(['S1'])
      expect(open(db)).toEqual(['t1'])
    })
  })
  it('item 3: a link written late with the earlier session not started again carries what its conversation began between the /clear and the link, and the continuation takes the /clear\'s process', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1')
      cleared(db, 'S1', 9)
      launch(db, 'S1', 12, 'tmid') // a late launch of S1's, in P after the /clear
      session(db, 'S2', 10, { clears: 'S1', met: 702 })
      expect([holder(db, 't1'), holder(db, 'tmid')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: 'S2' }])
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
      expect(open(db)).toEqual([])
    })
  })
  it('N F-3 (D1066): a link written late after the earlier session was resumed in the same client process before the link (a /resume typed in that terminal) carries only what had begun by the /clear: what it began after its resume is its own, and its own row stays unmarked', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1')
      cleared(db, 'S1', 9)
      // S2's start is held; the developer types /resume in the same
      // terminal (P, 702, the same start), picks S1 and launches t2.
      resume(db, 'S1', 15, 702); launch(db, 'S1', 16, 't2')
      // The held start replayed: it met P, the process S1's row records.
      session(db, 'S2', 10, { clears: 'S1', met: 702 })
      expect([holder(db, 't1'), holder(db, 't2')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: null }])
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get()).toEqual({ carried_by: null })
    })
  })
  it.skipIf(NO_CLIENT_PROCESS_RECORDED)('N F-3 (D1066) through the held start\'s replay (sessionStartWhole): the earlier session resumed in the very client process the start met, before the replay, keeps what it began after its resume; what it began by the /clear goes to the continuation', async () => {
    const { sessionStartWhole } = await import('../src/hooks/session-start.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { redirectHome } = await import('./helpers/home.js')
    const { dirname } = await import('node:path')
    const { hostname } = await import('node:os')
    const home = mkdtempSync(join(tmpdir(), 'carried-home-'))
    const proj = mkdtempSync(join(tmpdir(), 'carried-proj-'))
    const undo = redirectHome(home)
    const bindings = process.env['TREECONTEXT_BINDINGS_FILE']
    process.env['TREECONTEXT_BINDINGS_FILE'] = join(home, '.treecontext', 'bindings.json')
    try {
      const dbPath = resolveDbPath(proj)
      mkdirSync(dirname(dbPath), { recursive: true })
      const { FlatStore } = await import('../src/flat-store.js')
      const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
      await (await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 })).close()
      const db = new DatabaseSync(dbPath)
      defers.push(() => db.close())
      // S1 runs in P (this live process), launches t1 and /clears to S2,
      // whose start is held; /resume in the same terminal picks S1 (P again)
      // and S1 launches t2; then S2's held start is replayed, meeting P.
      const start = hostProbe.startMoment(process.pid)
      const token = hostProbe.startToken?.(process.pid) ?? null
      expect(start).not.toBeNull()
      db.prepare("INSERT INTO session_registry(session_id, agent_id, started_at, host, pid, proc_start, proc_start_token) VALUES ('S1', '', 1, ?, ?, ?, ?)").run(hostname(), process.pid, start, token)
      launch(db, 'S1', 5, 't1')
      cleared(db, 'S1', 9)
      recordSessionProcess(db as never, 'S1', process.pid, { at: 15, source: 'resume', recordable: () => true })
      launch(db, 'S1', 16, 't2')
      sessionStartWhole({ session_id: 'S2', cwd: proj, source: 'clear', hook_event_name: 'SessionStart' },
        { predecessor: 'S1', source: 'clear', pid: process.pid, proc: { start, token }, self: { worktree: null, branch: null, cwd: proj, toplevel: null, commonDir: null } }, 10)
      expect(db.prepare("SELECT pid, resumed_at FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get()).toEqual({ pid: process.pid, resumed_at: 15 })
      expect([holder(db, 't1'), holder(db, 't2')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: null }])
    } finally {
      undo()
      if (bindings === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']; else process.env['TREECONTEXT_BINDINGS_FILE'] = bindings
      rmSync(home, { recursive: true, force: true }); rmSync(proj, { recursive: true, force: true })
    }
  })
  it('Neon 5: a lane a dead continuation carries, its earlier session resumed, is settled when the continuation is found gone, never left live for ever', async () => {
    const { retireLeftLive } = await import('../src/hooks/session-start.js')
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 }); await lane(db, 'S1', 'a1', 4, true)
      cleared(db, 'S1', 9); session(db, 'S2', 10, { clears: 'S1' })
      // P (702) dies; S1 is resumed in Q (701): its start retires what it
      // holds and finds S2 gone by the process S2 took at the /clear.
      resume(db, 'S1', 30, 701); retireLeftLive(db as never, 'S1', null, 'resume', 30)
      expect(laneEnd(db, 'a1')).toBeNull()
      expect(noticeGoneSessions(db, { session: 'S1', at: 30, probe: alive(701) }).gone).toEqual(['S2'])
      expect(laneEnd(db, 'a1')).toBe('no-stop')
    })
  })

  it('items 3 and 4 through the held start\'s replay (sessionStartWhole): the client gone by the replay, the continuation takes the process the /clear kept and is found gone with it; an earlier session resumed elsewhere in between keeps what it began there', async () => {
    const { sessionStartWhole } = await import('../src/hooks/session-start.js')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { redirectHome } = await import('./helpers/home.js')
    const { dirname } = await import('node:path')
    const { hostname } = await import('node:os')
    const once = async (e: import('node:child_process').ChildProcess): Promise<void> => { await new Promise<void>((r) => e.once('exit', () => r())) }
    const dead = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    await once(dead)
    for (const resumedBetween of [false, true]) {
      const home = mkdtempSync(join(tmpdir(), 'carried-home-'))
      const proj = mkdtempSync(join(tmpdir(), 'carried-proj-'))
      const undo = redirectHome(home)
      const bindings = process.env['TREECONTEXT_BINDINGS_FILE']
      process.env['TREECONTEXT_BINDINGS_FILE'] = join(home, '.treecontext', 'bindings.json')
      try {
        const dbPath = resolveDbPath(proj)
        mkdirSync(dirname(dbPath), { recursive: true })
        const { FlatStore } = await import('../src/flat-store.js')
        const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
        await (await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 })).close()
        const db = new DatabaseSync(dbPath)
        defers.push(() => db.close())
        // S1 ran in P (a client that has exited by the replay), launched t1, and /cleared to S2.
        db.prepare("INSERT INTO session_registry(session_id, agent_id, started_at, host, pid, proc_start, proc_ns) VALUES ('S1', '', 1, ?, ?, 12345, ?)").run(hostname(), dead.pid!, hostProbe.pidNamespace?.('self') ?? null)
        launch(db, 'S1', 5, 't1')
        cleared(db, 'S1', 9)
        if (resumedBetween) { resume(db, 'S1', 15, process.pid); launch(db, 'S1', 16, 't2') }
        sessionStartWhole({ session_id: 'S2', cwd: proj, source: 'clear', hook_event_name: 'SessionStart' },
          { predecessor: 'S1', source: 'clear', pid: dead.pid!, proc: { start: 12345, token: null }, self: { worktree: null, branch: null, cwd: proj, toplevel: null, commonDir: null } }, 10)
        const s2 = db.prepare("SELECT pid, proc_from FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").get()
        if (!resumedBetween) {
          expect(s2).toEqual({ pid: dead.pid!, proc_from: 'S1' })
          expect(holder(db, 't1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
          expect(noticeGoneSessions(db as never, { session: 'S9', at: 20, probe: hostProbe }).gone).toEqual(['S2'])
          expect(open(db)).toEqual([])
        } else {
          expect(s2).toEqual({ pid: null, proc_from: null })
          expect([holder(db, 't1'), holder(db, 't2')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: null }])
          expect(open(db)).toEqual(['t1', 't2'])
        }
      } finally {
        undo()
        if (bindings === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']; else process.env['TREECONTEXT_BINDINGS_FILE'] = bindings
        rmSync(home, { recursive: true, force: true }); rmSync(proj, { recursive: true, force: true })
      }
    }
  })
  // D969: work of the earlier session written after its link (a late event)
  // is carried at its write while its conversation has moved on, and is its
  // own again once its own start comes again.
  it('D969 (a): a late launch and a late waiting lane of an untracked earlier session, written after the link, are carried and settled at the continuation\'s exit and at its being found gone; after the earlier session started again, they are its own', async () => {
    for (const how of ['exit', 'killed', 'resumed'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1); launch(db, 'S1', 2, 't1')
        cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
        if (how === 'resumed') resume(db, 'S1', 15)
        launch(db, 'S1', 8, 'late'); await lane(db, 'S1', 'wl', 8, true, 'reviewer')
        expect(holder(db, 'late'), how).toEqual({ session_id: 'S1', carried_by: how === 'resumed' ? null : 'S2' })
        expect(db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'wl'").get(), how).toEqual({ carried_by: how === 'resumed' ? null : 'S2' })
        if (how === 'killed') expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
        else exit(db, 'S2', 20)
        expect(open(db), how).toEqual(how === 'resumed' ? ['late'] : [])
        expect(laneEnd(db, 'wl'), how).toBe(how === 'resumed' ? null : 'no-stop')
      })
    }
  })
  /** An event of a session's own main agent reaching the store, as every
   *  hook stages one (a prompt here). */
  const prompt = (db: DatabaseSync, id: string, at: number): void => {
    db.prepare("INSERT INTO staging (session_id, role, content, timestamp) VALUES (?, 'user', 'a prompt', ?)").run(id, at)
  }
  it('D969: an earlier session resumed with no start recorded, then its first prompt, a launch and a lane: the continuation\'s exit and its being found gone leave both (the review\'s probe)', async () => {
    for (const how of ['exit', 'killed'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 702 }); cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
        expect(db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get()).toEqual({ carried_by: 'S2' })
        // `claude --resume S1` with no start reaching the store (its resume hook not wired).
        prompt(db, 'S1', 20); launch(db, 'S1', 21, 't2'); await lane(db, 'S1', 'b1', 22, true)
        expect([holder(db, 't2'), db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'b1'").get()], how).toEqual([{ session_id: 'S1', carried_by: null }, { carried_by: null }])
        // S2's gone notice alone (S1's own record still names P, the process
        // it was resumed away from, which judges S1 for itself: D528).
        if (how === 'killed') {
          const s2 = judgeOtherSessions(db as never, 'S9', { probe: alive() }).gone.find((g) => g.session === 'S2')!
          expect(inImmediate(db as never, () => settleGoneSession(db as never, s2, { noticingSession: 'S9', at: 30 }))).toBe(true)
        } else exit(db, 'S2', 30)
        expect(open(db), how).toEqual(['t2'])
        expect(laneEnd(db, 'b1'), how).toBeNull()
      })
    }
  })
  it('D969: a subagent\'s event or the earlier session\'s end by the /clear does not clear the mark; a held event of its own main agent does', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); session(db, 'S2', 10, { clears: 'S1' })
      const mark = (): unknown => (db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get() as { carried_by: unknown }).carried_by
      db.prepare("INSERT INTO staging (session_id, role, content, timestamp, agent_id, agent_type) VALUES ('S1', 'assistant', 'a subagent call', 11, 'x1', 'workflow-subagent')").run()
      cleared(db, 'S1', 12)
      expect(mark()).toBe('S2')
      actOnSessionEnd(db as never, { sessionId: 'S1', payload: JSON.stringify({ reason: 'other' }), receivedAt: 13 })
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('stop-failure', 'S1', '{}', 14)").run()
      expect(mark()).toBeNull()
    })
  })
  it('D969: a /clear whose new start waits at the door: the earlier session\'s held session-end (reason clear), inserted after the link, leaves the mark, and a late lane of it is carried', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); session(db, 'S2', 10, { clears: 'S1' })
      const mark = (): unknown => (db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get() as { carried_by: unknown }).carried_by
      expect(mark()).toBe('S2')
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('session-end', 'S1', ?, 11)").run(JSON.stringify({ reason: 'clear' }))
      expect(mark()).toBe('S2')
      await lane(db, 'S1', 'late', 12, true, 'reviewer')
      expect(db.prepare("SELECT carried_by FROM session_registry WHERE agent_id = 'late'").get()).toEqual({ carried_by: 'S2' })
    })
  })
  it('D969: a held event with an agent id under the earlier session leaves the mark; one with no agent id clears it', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); session(db, 'S2', 10, { clears: 'S1' })
      const mark = (): unknown => (db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get() as { carried_by: unknown }).carried_by
      db.prepare("INSERT INTO held_events (kind, session_id, agent_id, payload, received_at) VALUES ('stop-failure', 'S1', 'x1', '{}', 11)").run()
      expect(mark()).toBe('S2')
      db.prepare("INSERT INTO held_events (kind, session_id, payload, received_at) VALUES ('stop-failure', 'S1', '{}', 12)").run()
      expect(mark()).toBeNull()
    })
  })
  it('D969, the accepted side: a late event of the earlier session\'s own main agent (its last turn\'s Stop, written after the link) clears the mark, and a late lane after it stays with that session, open where it has no process', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      // D988 (R-12 of the second outside review, migration 052): "after the
      // link" is the events' order. A reply whose moment came before S2
      // started, written late, is no life after the link and leaves the mark;
      // one after S2's start clears it.
      db.prepare("INSERT INTO staging (session_id, role, content, timestamp) VALUES ('S1', 'assistant', 'the last turn''s reply', 8)").run()
      expect((db.prepare("SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''").get() as { carried_by: unknown }).carried_by).toBe('S2')
      db.prepare("INSERT INTO staging (session_id, role, content, timestamp) VALUES ('S1', 'assistant', 'a reply of its own after the link', 12)").run()
      await lane(db, 'S1', 'late', 13, true)
      exit(db, 'S2', 20)
      expect(noticeGoneSessions(db, { session: 'S9', at: 30, probe: alive() }).gone).toEqual([])
      expect(laneEnd(db, 'late')).toBeNull()
    })
  })
  it('D969: a launch of a session resumed with no start recorded, written before any event of its own main agent reached the store (its call\'s row refused), is carried by the mark: the one case the store cannot tell', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      launch(db, 'S1', 21, 't2')
      expect(holder(db, 't2')).toEqual({ session_id: 'S1', carried_by: 'S2' })
    })
  })

  it('D969 (b): a fork link found wrong moves each row back to the holder of its line now, also where the session it goes back to has /cleared since', async () => {
    const { recordForkLinkMoving } = await import('../src/fork-move.js')
    const branch = (db: DatabaseSync, fork: string, origin: string, at: number): void => { inImmediate(db, () => recordForkLinkMoving(db as never, fork, { origin, kind: 'branch', at, start: 'seen', startedAt: at, sign: 'test' } as never)) }
    const copy = (db: DatabaseSync, fork: string, origin: string, at: number, started: number): void => { inImmediate(db, () => recordForkLinkMoving(db as never, fork, { origin, kind: 'copy', at, start: 'seen', startedAt: started, sign: 'test' } as never)) }
    // Back to its own session, which /cleared after the fork.
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 2, 't1')
      session(db, 'F', 5); branch(db, 'F', 'S1', 5)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      copy(db, 'F', 'S1', 12, 5)
      expect(holder(db, 't1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      exit(db, 'S2', 20)
      expect(open(db)).toEqual([])
    })
    // Carried to S2, which /cleared to S3 after the fork: to S3, never the stale S2.
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 2, 't1')
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      session(db, 'F', 15); branch(db, 'F', 'S2', 15)
      session(db, 'S3', 20, { pid: 702, clears: 'S2' })
      copy(db, 'F', 'S2', 22, 15)
      expect(holder(db, 't1')).toEqual({ session_id: 'S1', carried_by: 'S3' })
      exit(db, 'S3', 30)
      expect(open(db)).toEqual([])
    })
  })
  it('D969: a link written again carries nothing again: a late launch is carried at its write, and what the earlier session started after starting again stays its own', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); session(db, 'S2', 10, { clears: 'S1' })
      launch(db, 'S1', 8, 'late')
      expect(holder(db, 'late')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      // Started again with no moment recorded (Neon 4), so no time would tell.
      resume(db, 'S1', 15, 701, { noMoment: true }); launch(db, 'S1', 16, 'own')
      recordClearLink(db as never, 'S2', 'S1', { met: null, probe: alive() })
      expect([holder(db, 'late'), holder(db, 'own')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'S1', carried_by: null }])
    })
  })
  it('D967: the session read says the process was taken at the /clear, and no longer once the session\'s own start records one', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 701 }); cleared(db, 'S1', 9); session(db, 'S2', 10, { clears: 'S1' })
      const read = (): Record<string, unknown> => sessionReadOf(db as never, 'S2', { probe: alive(701), clientWordsMark: 'm' })!
      expect(read()).toMatchObject({ state: 'live', client_process: expect.stringContaining('taken from the session it continued, S1') })
      recordSessionProcess(db as never, 'S2', 703, { probe: alive(703), recordable: () => true, at: 30, source: 'resume' })
      expect(db.prepare("SELECT pid, proc_from FROM session_registry WHERE session_id = 'S2' AND agent_id = ''").get()).toEqual({ pid: 703, proc_from: null })
      expect(read()).not.toHaveProperty('client_process')
    })
  })

  it('item 5: a fork of a continuation takes what the continuation carries, its carrier cleared; a link found wrong puts each row back with its carrier', async () => {
    const { recordForkLinkMoving } = await import('../src/fork-move.js')
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 5, 't1'); await lane(db, 'S1', 'l1', 6, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      session(db, 'F', 20)
      inImmediate(db, () => recordForkLinkMoving(db as never, 'F', { origin: 'S2', kind: 'branch', at: 20, start: 'seen', startedAt: 20, sign: 'test' } as never))
      expect(holder(db, 't1')).toEqual({ session_id: 'F', carried_by: null })
      expect(db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = 'l1'").get()).toEqual({ session_id: 'F', carried_by: null })
      exit(db, 'S2', 25)
      expect(open(db)).toEqual(['t1'])
      inImmediate(db, () => recordForkLinkMoving(db as never, 'F', { origin: 'S2', kind: 'copy', at: 26, start: 'seen', startedAt: 20, sign: 'test' } as never))
      expect(holder(db, 't1')).toEqual({ session_id: 'S1', carried_by: 'S2' })
      expect(db.prepare("SELECT session_id, carried_by FROM session_registry WHERE agent_id = 'l1'").get()).toEqual({ session_id: 'S1', carried_by: 'S2' })
    })
  })
  it('item 5: a branch of the resumed earlier session never takes what its /clear carried on', async () => {
    const { recordForkLinkMoving } = await import('../src/fork-move.js')
    await withDb(async (db) => {
      session(db, 'S1', 1, { pid: 702 }); launch(db, 'S1', 5, 't1')
      cleared(db, 'S1', 9); session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      resume(db, 'S1', 30, 701); launch(db, 'S1', 35, 't2')
      session(db, 'F', 40)
      inImmediate(db, () => recordForkLinkMoving(db as never, 'F', { origin: 'S1', kind: 'branch', at: 40, start: 'seen', startedAt: 40, sign: 'test' } as never))
      expect([holder(db, 't1'), holder(db, 't2')]).toEqual([{ session_id: 'S1', carried_by: 'S2' }, { session_id: 'F', carried_by: null }])
    })
  })
})
