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
 * probe is handed in only where the host cannot stage the case (another
 * host, a gone process judged while a write lands).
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
  judgeSessionProcess, stopWithSession, carriedWork, actOnSessionEnd, clientOf, processIdentityOf, unwatchedSessionsRow, judgeOtherSessions, settleGoneSession, noticeGoneSessions, recordSessionProcess, recordableClientProcess, inImmediate,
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
  it('a result that lands between the judgement and the settling is left as it made the run: finished, its lanes settled by the result', async () => {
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

  it('a resume that registers a new client process between the judgement and the settling leaves the session live and its run open', async () => {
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
  it('a session whose events wait beside the store, one of another host, and one live are left; a session from before beta.5 (no process recorded) is never judged', async () => {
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
  it('its run is stopped with its session, and the packet, the status and the doctor say "stopped unfinished with its session", the read "stopped with its session"', async () => {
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

  it('two workflows at once: both runs are stopped with the session, and a lane whose run is not yet known ends without a stop event, its run still not known (D669)', async () => {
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
  it('reopens it and gives its lanes back, as for a run a list dropped (no settlement is final)', async () => {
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
    it(`a session resumed after an end it received earlier is live (${order})`, async () => {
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

  it('a resume clears an earlier end: found gone, then started again under its id, it is live, its latest life begun then', async () => {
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

  it('a pid handed on to a live process that started at another moment is the session gone; the same start is live; another numbering decides nothing and writes nothing', async () => {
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

  it('a start never judges the session it continues: its /clear chain, or the predecessor its start names (D603)', async () => {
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
    // The control: unlinked and unnamed, S1 is found gone.
    expect(noticeGoneSessions(db as never, { session: S2, at: 2_000_000_000, probe: gone }).gone).toEqual([S1])
  }, 240_000)

  it('a hook whose parent is a process a developer put in front of it (timeout) records no client, and its session is never found gone', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = KILLED()
    const { start, next, nextStart } = killedLines(events)
    replayRecordedSession(w, events, { lines: (l) => l < start })
    replayRecordedSession(w, events, { lines: (l) => l === start, wrapper: ['timeout', '120'] })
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
    expect(unwatchedSessionsRow({ open: 3, unwatched: 2 })?.detail).toBe('2 of 3 sessions with no end recorded have no client process recorded, so a kill of one of them is never noticed (a client this build does not recognise, or a hook command with a process in front of the hook; sessions from before 0.1.0-beta.5 are left out); treecontext_export with session reads one')
  })

  it('no export carries a session\'s process facts: the default handoff, a run\'s export and the whole form', async () => {
    const w = world()
    const k = await killedUpToKill(w, 'alive')
    const facts = rows<{ pid: number; host: string; proc_start_token: string | null; proc_start: number | null }>(w, "SELECT pid, host, proc_start_token, proc_start FROM session_registry WHERE session_id = ? AND agent_id = ''", k.S1)[0]!
    expect(facts.pid).not.toBeNull()
    const client = await mcpOver(w)
    const outs = [
      await client.callTool({ name: 'treecontext_export', arguments: {} }),
      await client.callTool({ name: 'treecontext_export', arguments: { run: k.run } }),
      await client.callTool({ name: 'treecontext_export', arguments: { form: 'whole', secrets_acknowledged: true } }),
    ].map((r) => JSON.stringify(r))
    for (const o of outs) {
      expect(o.length).toBeGreaterThan(50)
      if (facts.proc_start_token !== null) expect(o).not.toContain(facts.proc_start_token)
      expect(o).not.toMatch(new RegExp(`pid\\\\?"\\s*:\\s*${facts.pid}\\b`))
      expect(o).not.toMatch(/proc_start|proc_ns/)
      expect(o).not.toContain(`"host`)
      if (facts.proc_start !== null) expect(o).not.toContain(String(facts.proc_start))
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
      // S0 was resumed elsewhere after the /clear, as a resume records it
      db.prepare("UPDATE session_registry SET resumed_at = 150 WHERE session_id = 'S0' AND agent_id = ''").run()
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
  const session = (db: DatabaseSync, id: string, at: number, o: { pid?: number; resumed?: number; clears?: string } = {}): void => {
    db.prepare("INSERT INTO session_registry(session_id,agent_id,started_at) VALUES(?, '', ?)").run(id, at)
    if (o.pid !== undefined) db.prepare("UPDATE session_registry SET host = 'host', pid = ?, proc_start = 1 WHERE session_id = ? AND agent_id = ''").run(o.pid, id)
    if (o.resumed !== undefined) db.prepare("UPDATE session_registry SET resumed_at = ? WHERE session_id = ? AND agent_id = ''").run(o.resumed, id)
    if (o.clears !== undefined) db.prepare('INSERT INTO store_config(key,value) VALUES(?, ?)').run(`session_chain:${id}`, JSON.stringify(o.clears))
  }
  const launch = (db: DatabaseSync, owner: string, at: number, task: string): void => {
    db.prepare('INSERT INTO workflow_launches(task_id,run,session_id,launched_at) VALUES(?,?,?,?)').run(task, `run-${task}`, owner, at)
  }
  const lane = async (db: DatabaseSync, owner: string, agent: string, at: number, waiting: boolean): Promise<void> => {
    const { registerSubagent } = await import('../src/persistence/session-registry.js')
    registerSubagent(db as never, owner, agent, 'workflow-subagent', where, at)
    if (waiting) db.prepare('UPDATE session_registry SET workflow_wait = 1 WHERE session_id = ? AND agent_id = ?').run(owner, agent)
  }
  const open = (db: DatabaseSync): string[] => (db.prepare('SELECT task_id FROM workflow_launches WHERE unlisted_at IS NULL AND ended_at IS NULL ORDER BY task_id').all() as Array<{ task_id: string }>).map((r) => r.task_id)
  const laneEnd = (db: DatabaseSync, agent: string): string | null => (db.prepare('SELECT ended FROM session_registry WHERE agent_id = ?').get(agent) as { ended: string | null }).ended
  const selfEnd = (db: DatabaseSync, id: string): string | null => (db.prepare("SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''").get(id) as { ended: string | null }).ended
  const exit = (db: DatabaseSync, id: string, at: number): void => actOnSessionEnd(db as never, { sessionId: id, payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: at })

  it('(a) an untracked S1 launched two runs and has a waiting lane, cleared to a tracked S2 that is killed: both runs stop and the lane is settled', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); launch(db, 'S1', 2, 't1'); launch(db, 'S1', 3, 't2'); await lane(db, 'S1', 'w1', 4, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S2'])
      expect(open(db)).toEqual([])
      expect(laneEnd(db, 'w1')).toBe('no-stop')
      expect(selfEnd(db, 'S1')).toBeNull()
    })
  })
  it('(b) S0 -> S1 -> S2, S1 resumed in a process that dies while S2 lives: what S2 carries stays open, only what S1 started after its resume is settled', async () => {
    await withDb(async (db) => {
      session(db, 'S0', 1); launch(db, 'S0', 5, 't0')
      session(db, 'S1', 10, { pid: 701, resumed: 30, clears: 'S0' }); launch(db, 'S1', 12, 't1pre'); launch(db, 'S1', 35, 't1')
      session(db, 'S2', 20, { pid: 702, clears: 'S1' })
      expect(noticeGoneSessions(db, { session: 'S9', at: 40, probe: alive(702) }).gone).toEqual(['S1'])
      expect(open(db)).toEqual(['t0', 't1pre'])
    })
  })
  it('(c) and (e) S1 launched t1, cleared to S2, was resumed elsewhere and runs on: S2 killed or exiting stops t1 and leaves what S1 started after its resume', async () => {
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 701, resumed: 30 }); launch(db, 'S1', 5, 't1'); launch(db, 'S1', 35, 't2'); await lane(db, 'S1', 'old', 6, true); await lane(db, 'S1', 'new', 36, true)
        session(db, 'S2', 10, { pid: 702, clears: 'S1' })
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
      session(db, 'S2', 10, { pid: 777, clears: 'S1' })
      actOnSessionEnd(db as never, { sessionId: 'S1', payload: JSON.stringify({ reason: 'clear' }), receivedAt: 9 })
      expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone.sort()).toEqual(['A', 'S2'])
      expect(selfEnd(db, 'S1')).toBe('session-end')
      expect(open(db)).toEqual([])
    })
  })
  it('a launch a session started after its successor began is carried by that session, the first successor at or after a launch carrying it on', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { resumed: 50 }); launch(db, 'S1', 5, 'a'); launch(db, 'S1', 60, 'b')
      session(db, 'S2', 10, { clears: 'S1' }); session(db, 'S3', 20, { clears: 'S2', pid: 703 })
      expect(carriedWork(db as never, 'S3').launches.map((l) => l.task)).toEqual(['a'])
      expect(carriedWork(db as never, 'S1').launches.map((l) => l.task)).toEqual(['b'])
      expect(carriedWork(db as never, 'S2').launches).toEqual([])
    })
  })
  it('R2: a continuation with no process recorded is never found gone, so the nearest earlier session with one settles the work when it is; an exit still goes to the continuation', async () => {
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1, { pid: 701 }); launch(db, 'S1', 2, 't1')
        session(db, 'S2', 10, { clears: 'S1' })
        if (how === 'killed') expect(noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }).gone).toEqual(['S1'])
        else exit(db, 'S2', 20)
        expect(open(db), how).toEqual([])
      })
    }
  })
  it('a successor whose recorded start is earlier than the work it carried (a held start, a clock gone back) carries all the earlier session has open when that was not resumed', async () => {
    for (const how of ['killed', 'exit'] as const) {
      await withDb(async (db) => {
        session(db, 'S1', 1); launch(db, 'S1', 12, 't1')
        session(db, 'S2', 11, { pid: 702, clears: 'S1' })
        if (how === 'killed') noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() }); else exit(db, 'S2', 20)
        expect(open(db), how).toEqual([])
      })
    }
  })
  it('a carried waiting lane that itself started again after the /clear is carried by its first start', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1); await lane(db, 'S1', 'w1', 4, true)
      db.prepare("UPDATE session_registry SET resumed_at = 15 WHERE agent_id = 'w1'").run()
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      noticeGoneSessions(db, { session: 'S9', at: 20, probe: alive() })
      expect(laneEnd(db, 'w1')).toBe('no-stop')
    })
  })
  it('a resume of the earlier session retires only the lanes it still owns, never those its continuation carries', async () => {
    const { retireLeftLive } = await import('../src/hooks/session-start.js')
    await withDb(async (db) => {
      session(db, 'S1', 1); await lane(db, 'S1', 'old', 4, true)
      session(db, 'S2', 10, { pid: 702, clears: 'S1' })
      db.prepare("UPDATE session_registry SET resumed_at = 30 WHERE session_id = 'S1' AND agent_id = ''").run()
      await lane(db, 'S1', 'new', 36, true)
      retireLeftLive(db as never, 'S1', null, 'resume', 40)
      expect([laneEnd(db, 'old'), laneEnd(db, 'new')]).toEqual([null, 'no-stop'])
    })
  })
  it('the statements a start spends reading what is carried do not grow with the old sessions of the store', async () => {
    const count = async (old: number): Promise<number> => {
      let n = 0
      await withDb(async (db) => {
        for (let i = 0; i < old; i++) {
          session(db, `O${i}`, 1 + i, { pid: 800 + i, ...(i > 0 ? { clears: `O${i - 1}` } : {}) })
          db.prepare("UPDATE session_registry SET ended = 'session-end' WHERE session_id = ? AND agent_id = ''").run(`O${i}`)
        }
        session(db, 'L1', 10_000); launch(db, 'L1', 10_001, 'tl')
        session(db, 'L2', 10_010, { pid: 900, clears: 'L1' })
        const counting = { prepare: (sql: string) => { n++; return db.prepare(sql) }, exec: (sql: string) => db.exec(sql) }
        expect(judgeOtherSessions(counting as never, 'S9', { probe: alive() }).gone.map((g) => g.session)).toEqual(['L2'])
      })
      return n
    }
    expect(await count(500)).toBe(await count(5))
  })
  it('a launch in the same second as its successor\'s start is carried by the successor; a resumed successor is read by its first start; of two successors the earliest carries', async () => {
    await withDb(async (db) => {
      session(db, 'S1', 1, { resumed: 15 }); launch(db, 'S1', 10, 'same')
      session(db, 'S2', 10, { clears: 'S1' }); db.prepare("UPDATE session_registry SET resumed_at = 50 WHERE session_id = 'S2' AND agent_id = ''").run()
      launch(db, 'S1', 20, 'later') // after S2's first start: S1's own, though S2 was started again at 50
      session(db, 'S3', 12, { clears: 'S1' })
      expect(carriedWork(db as never, 'S2').launches.map((l) => l.task)).toEqual(['same'])
      expect(carriedWork(db as never, 'S3').launches).toEqual([])
      expect(carriedWork(db as never, 'S1').launches.map((l) => l.task)).toEqual(['later'])
    })
  })
})
