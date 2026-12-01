/**
 * A session's start that meets a store that cannot be written now waits it
 * out (the owner's ruling of 2026-11-21): kept whole beside the store and
 * replayed in order, so the session is registered and, after a /clear,
 * linked to the session it continues; its later events wait behind it.
 * The client's events are the recordings' (2.1.328) fired through the real
 * hooks; the session starts are the recordings' own SessionStart payloads
 * (2.1.330 terminal-two-clears-with-subagents-running, or another session
 * id and source on the recording's start where no recording has that
 * shape: a compaction), except the first block's, which are the hook's
 * payload shape written by hand; the store's write lock held by another
 * process (tests/helpers/store-write-locker.cjs), as in workflow-outage.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { TS_ROOT, tsxArgv } from './journal/proc.js'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { DOOR_EVENT_KIND, PENDING_HARD_BYTES, heldEventOfLine, markSessionWaiting, pendHeldEvent, readPendingLines } from '../src/persistence/held-events.js'
import { listPendingFiles, publishPending, rewritePending } from '../src/persistence/pending-events.js'
import { HOOK_DB_TIMEOUT_MS } from '../src/hooks/shared.js'
import { SESSION_GONE, sessionGoneNoticer } from '../src/session-ends.js'
import { mcpOver, parseTool } from './journal/world.js'
import { runHook, type HookRun } from './journal/capture-harness.js'
import { lockStore, killAndReap } from './journal/run-world.js'
import { noteSighting, findingPacketLine, readFindings } from '../src/field-check.js'
import { markRunLate } from '../src/persistence/outage.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { openWorkflow, fire, lockWrites, unlock, drain, wiredLines, rowsOf, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): WorkflowOutageWorld => ({ defer: (f) => { defers.push(f) } })
const LONG = 180_000

/** What the session-start hook printed: its sign and its context. */
const told = (r: HookRun): { system: string; context: string } => {
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1)!) as { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string } }
  return { system: out.systemMessage ?? '', context: out.hookSpecificOutput?.additionalContext ?? '' }
}
/** The events kept beside the store: hook, session, shape, predecessor. */
const held = (w: WorkflowOutageWorld): Array<[string | undefined, string, string | undefined, unknown]> =>
  readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND)
    .map((e) => [e.door?.hook, e.sessionId, e.door?.shape, e.door?.extra?.['predecessor'] ?? null])
const selfOf = (w: WorkflowOutageWorld, session: string): Array<Record<string, unknown>> =>
  rowsOf(w.dbPath!, "SELECT started_at FROM session_registry WHERE session_id = ? AND agent_id = ''", session)

describe('a session start held by an outage (the owner\'s ruling of 2026-11-21)', () => {
  it('a /clear under a write lock: its start waits behind the session it continues, is told it waits, and its replay registers it and links the two, so a search from it counts the earlier session\'s lanes', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    // A named start of session A, held by the outage.
    fire(w, [12])
    const a = held(w)[0]![1]
    const b = `${a}-after-clear`
    const clear = runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    expect(held(w)).toEqual([['subagent-start', a, 'whole', null], ['session-start', b, 'whole', a]])
    const t = told(clear)
    expect(t.system).toContain('could not be written at this session\'s start')
    expect(t.system).toContain('registered and linked to the session it continues late')
    // A write lock leaves readers reading: the packet is served as it stands.
    expect(t.context).toMatch(/^treecontext: the journal could not be written at this session's start \(.*locked.*\); this session's start is written late\. What follows was read/)
    expect(selfOf(w, b)).toEqual([])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`).map((r) => JSON.parse(String(r['value'])) as string)).toEqual([a])
    // The /clear carried the live lane to b (D966): b's tool calls are read as
    // that lane's until b's own agent is seen after it started (D240; R-10 of
    // the second outside review). The developer's first prompt in b is that.
    runHook(w, 'user-prompt-submit', { session_id: b, hook_event_name: 'UserPromptSubmit', prompt: 'carry on' })
    const client = await mcpOver(w as never, { ccSessionId: b })
    const reply = JSON.stringify(parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'anything at all', top_k: 3 } })))
    expect(reply).toContain('1 subagent lane of this session\'s chain has no summary')
  }, LONG)

  it('a startup under a write lock: the start waits, is told so, and its replay registers the session at the start\'s own moment', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const s = 'a-session-started-under-a-lock'
    const t0 = Date.now() / 1000
    const start = runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    expect(held(w)).toEqual([['session-start', s, 'whole', null]])
    expect(told(start).system).toMatch(/could not be written at this session's start \(.*locked.*\)/)
    await unlock(w)
    await drain(w.dbPath!)
    const reg = selfOf(w, s)
    expect(reg).toHaveLength(1)
    expect(Number(reg[0]!['started_at'])).toBeGreaterThanOrEqual(Math.floor(t0) - 1)
    expect(Number(reg[0]!['started_at'])).toBeLessThan(t0 + 15)
    // its parent is the test runner, no client the hook can tell: no process is recorded (D1011)
    expect(pidOf(w, s)).toBeNull()
  }, LONG)

  it('a startup under a lock that keeps readers out too: the start waits, and is told the journal could not be read either', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await w.store!.close()
    delete w.store
    const locker = await lockStore(w as never, 'whole')
    const s = 'a-session-started-under-a-whole-lock'
    const start = runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    await killAndReap(locker)
    expect(held(w)).toEqual([['session-start', s, 'whole', null]])
    const t = told(start)
    expect(t.system).toContain('could not be written at this session\'s start')
    expect(t.context).toMatch(/this session's start is written late\. The journal could not be read either\. No chapter summary/)
    await drain(w.dbPath!)
    expect(selfOf(w, s)).toHaveLength(1)
  }, LONG)

  it('a registered session started again under a write lock, with another session\'s snapshot to claim in its lane: served its packet, the snapshot left unclaimed for a later start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    // Another session of the same checkout, and a snapshot it left (the
    // row pre-compact writes, composed by plain SQL).
    runHook(w, 'session-start', { session_id: 'the-snapshot-owner', hook_event_name: 'SessionStart', source: 'startup' })
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare('INSERT INTO snapshots (session_id, queries) VALUES (?, ?)').run('the-snapshot-owner', JSON.stringify(['what was I doing'])) } finally { raw.close() }
    await lockWrites(w)
    const start = runHook(w, 'session-start', { session_id: a, hook_event_name: 'SessionStart', source: 'startup' })
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', a]])
    expect(told(start).context).toContain('What follows was read from the journal as it stands')
    await unlock(w)
    expect(rowsOf(w.dbPath!, "SELECT claimed_by FROM snapshots WHERE session_id = 'the-snapshot-owner'")).toEqual([{ claimed_by: null }])
  }, LONG)

  it('a start held, then two prompts and a subagent\'s start and stop of that session: all wait behind it and are replayed in order', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const s = 'a-held-session-with-events'
    runHook(w, 'session-start', { session_id: s, hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'user-prompt-submit', { session_id: s, hook_event_name: 'UserPromptSubmit', prompt: 'the first prompt' })
    runHook(w, 'user-prompt-submit', { session_id: s, hook_event_name: 'UserPromptSubmit', prompt: 'the second prompt' })
    runHook(w, 'subagent-start', { session_id: s, hook_event_name: 'SubagentStart', agent_id: 'held-builder-1', agent_type: 'builder' })
    runHook(w, 'subagent-stop', { session_id: s, hook_event_name: 'SubagentStop', agent_id: 'held-builder-1', agent_type: 'builder', stop_hook_active: false, last_assistant_message: 'the builder is done' })
    expect(held(w).map((e) => e[0])).toEqual(['session-start', 'user-prompt-submit', 'user-prompt-submit', 'subagent-start', 'subagent-stop'])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // Replayed in arrival order, each once.
    expect(rowsOf(w.dbPath!, `SELECT json_extract(payload, '$.replayed_by') AS hook FROM held_events WHERE kind = ? AND session_id = ? ORDER BY id`, DOOR_EVENT_KIND, s).map((r) => r['hook']))
      .toEqual(['session-start', 'user-prompt-submit', 'user-prompt-submit', 'subagent-start', 'subagent-stop'])
    expect(selfOf(w, s)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE session_id = ? AND agent_id = ?', s, 'held-builder-1')).toEqual([{ stopped: 1 }])
    const prompts = rowsOf(w.dbPath!, "SELECT CAST(content AS TEXT) AS c FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.role') = 'user' ORDER BY created_at, rowid", s)
    expect(prompts).toHaveLength(2)
    expect(rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")).toEqual([])
  }, LONG)

  it('a drain killed inside the held start\'s replay leaves nothing of it; the next drain replays it once, and the line read again is skipped', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    const b = `${a}-cleared-then-killed`
    runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    // The start held whole; nothing else of the session waits.
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', b]])
    const lines = readPendingLines(w.dbPath!)
    await unlock(w)
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    // The kill: the replay's mark refused after the hook code acted, as a
    // process killed before its commit leaves it.
    store.store.database.exec(`CREATE TRIGGER no_mark BEFORE INSERT ON held_events WHEN NEW.kind = '${DOOR_EVENT_KIND}' BEGIN SELECT RAISE(ABORT, 'killed before the commit'); END`)
    await loop.ingestBatch()
    expect(selfOf(w, b)).toEqual([])
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM store_config WHERE key = ?', `session_chain:${b}`)).toEqual([])
    store.store.database.exec('DROP TRIGGER no_mark')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`)).toHaveLength(1)
    // A crash after the commit, before its files were let go: read again, skipped.
    for (const l of lines) expect(pendHeldEvent(w.dbPath!, heldEventOfLine(l))).toBe('whole')
    for (let i = 0; i < 3; i++) await loop.ingestBatch()
    expect(rowsOf(w.dbPath!, `SELECT COUNT(*) AS n FROM held_events WHERE kind = ? AND session_id = ?`, DOOR_EVENT_KIND, b)).toEqual([{ n: 1 }])
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, LONG)
})

/** The recording's own SessionStart payload for another session id (and,
 *  where named, another source), with this world's directory. */
const recordedStart = (w: WorkflowOutageWorld, events: ReadonlyArray<Record<string, unknown>>, sessionId: string, source?: string): Record<string, unknown> => {
  const start = events.find((e) => e['hook_event_name'] === 'SessionStart')!
  return { ...start, session_id: sessionId, cwd: w.proj, ...(source !== undefined ? { source } : {}) }
}
const findingsOf = (w: WorkflowOutageWorld): ReturnType<typeof readFindings> => {
  const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return readFindings(raw as never) } finally { raw.close() }
}

/**
 * The session-start hook run as Claude Code runs it, its parent a process
 * whose executable is named `claude` (a copy of node: the client the hook
 * recognises by its executable, session-ends.ts clientOf), which stays alive
 * after the hook returns, as the client does. Returns the client's pid, the
 * hook's output, and a kill for the client.
 */
async function startUnderAClient(w: WorkflowOutageWorld, payload: Record<string, unknown>, extraEnv: Record<string, string> = {}): Promise<{ pid: number; out: HookRun; kill: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-client-'))
  defers.push(() => rmSync(dir, { recursive: true, force: true }))
  const exe = join(dir, 'claude')
  copyFileSync(process.execPath, exe)
  chmodSync(exe, 0o755)
  const input = join(dir, 'input.json'); const out = join(dir, 'out.json'); const script = join(dir, 'client.cjs')
  writeFileSync(input, JSON.stringify({ ...payload, cwd: w.proj }))
  writeFileSync(script, `const { spawnSync } = require('node:child_process'); const fs = require('node:fs')
const [node, args, input, out, env, cwd] = process.argv.slice(2)
const r = spawnSync(node, JSON.parse(args), { input: fs.readFileSync(input), env: JSON.parse(env), cwd, encoding: 'utf8', timeout: 30000 })
// Through a temporary file and a rename, so the test's poll never reads half a file.
fs.writeFileSync(out + '.tmp', JSON.stringify({ status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' }))
fs.renameSync(out + '.tmp', out)
setInterval(() => {}, 1000)
`)
  const env = sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json'), ...extraEnv })
  const client = spawn(exe, [script, process.execPath, JSON.stringify(tsxArgv(join(TS_ROOT, 'src', 'hooks', 'session-start.ts'))), input, out, JSON.stringify(env), TS_ROOT], { stdio: 'ignore' })
  const kill = async (): Promise<void> => {
    if (client.exitCode !== null || client.signalCode !== null) return
    const gone = new Promise<void>((resolve) => client.once('exit', () => resolve()))
    client.kill('SIGKILL'); await gone
  }
  defers.push(kill)
  const deadline = Date.now() + 60_000
  while (!existsSync(out)) { if (Date.now() > deadline) throw new Error('the hook never returned'); await new Promise((r) => setTimeout(r, 50)) }
  const r = JSON.parse(readFileSync(out, 'utf8')) as { status: number; stdout: string; stderr: string }
  return { pid: client.pid!, out: { status: r.status, stdout: r.stdout, stderr: r.stderr, ms: 0 }, kill }
}
const pidOf = (w: WorkflowOutageWorld, session: string): unknown => rowsOf(w.dbPath!, "SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = ''", session)[0]?.['pid']

describe.skipIf(process.platform !== 'linux')('the client\'s process of a held start, recorded at its replay', () => {
  it('the client still running at the replay, the same process: its pid is recorded', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const c = await startUnderAClient(w, recordedStart(w, wo.events, 'under-a-client', 'startup'))
    expect(held(w).map((e) => e[1])).toEqual(['under-a-client'])
    await unlock(w)
    await drain(w.dbPath!)
    expect(pidOf(w, 'under-a-client')).toBe(c.pid)
  }, LONG)

  // R-1 (D528): the process recorded is the one that sent the start, as the
  // hook read it then, its parent; a pid used again since is another
  // process, whose start is not the one recorded, so it is never taken for
  // the session's: the next start finds the session gone.
  it('the pid at the replay belongs to another process than the one the start met (its start told apart): the process the start met is recorded as read then, and the next start finds the session gone, never taking the pid\'s new process for it', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const c = await startUnderAClient(w, recordedStart(w, wo.events, 'pid-used-again', 'startup'))
    // The held line as a start met by an earlier process of that pid would
    // have written it: another start of the process (composed in its file).
    for (const f of listPendingFiles(w.dbPath!)) {
      const e = JSON.parse(f.text) as { door?: { extra?: { proc?: { start: number | null; token: string | null; ns?: string | null } } } }
      if (!e.door?.extra?.proc) continue
      // Its numbering of processes as read then, kept: the same machine.
      e.door.extra.proc = { ...e.door.extra.proc, start: (e.door.extra.proc.start ?? 0) - 3600, token: 'another-boot:1' }
      expect(rewritePending(f.path, JSON.stringify(e))).toBe(true)
    }
    await unlock(w)
    await drain(w.dbPath!)
    expect(selfOf(w, 'pid-used-again')).toHaveLength(1)
    expect(pidOf(w, 'pid-used-again')).toBe(c.pid)
    expect(rowsOf(w.dbPath!, "SELECT proc_start_token FROM session_registry WHERE session_id = ? AND agent_id = ''", 'pid-used-again')).toEqual([{ proc_start_token: 'another-boot:1' }])
    runHook(w, 'session-start', recordedStart(w, wo.events, 'next-session', 'startup'))
    expect(rowsOf(w.dbPath!, "SELECT ended, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", 'pid-used-again'))
      .toEqual([{ ended: SESSION_GONE, noticed_by: sessionGoneNoticer('next-session') }])
  }, LONG)

  it('a held line of an earlier build (no host, no receipt reading of the process), its pid used again since: the pid it re-reads is another process than the one the start met, so none is recorded', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    await startUnderAClient(w, recordedStart(w, wo.events, 'earlier-build-line', 'startup'))
    for (const f of listPendingFiles(w.dbPath!)) {
      const e = JSON.parse(f.text) as { door?: { extra?: Record<string, unknown> & { proc?: { start: number | null; token: string | null } } } }
      if (!e.door?.extra?.proc) continue
      delete e.door.extra['host']
      delete e.door.extra['recordable']
      e.door.extra.proc = { ...e.door.extra.proc, start: (e.door.extra.proc.start ?? 0) - 3600, token: 'another-boot:1' }
      expect(rewritePending(f.path, JSON.stringify(e))).toBe(true)
    }
    await unlock(w)
    await drain(w.dbPath!)
    expect(selfOf(w, 'earlier-build-line')).toHaveLength(1)
    expect(pidOf(w, 'earlier-build-line')).toBeNull()
  }, LONG)

  it('the client killed before the drain: the process the start met is recorded as read then, and the next session\'s start finds the session gone and settles it (D528)', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    const c = await startUnderAClient(w, recordedStart(w, wo.events, 'killed-client', 'startup'))
    // A subagent of the held session, started under the lock: it waits behind the start.
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', session_id: 'killed-client', agent_id: 'akilledclientsub', agent_type: 'general-purpose' })
    await c.kill()
    await unlock(w)
    await drain(w.dbPath!)
    expect(pidOf(w, 'killed-client')).toBe(c.pid)
    expect(rowsOf(w.dbPath!, "SELECT ended FROM session_registry WHERE session_id = 'killed-client'")).toEqual([{ ended: null }, { ended: null }])
    runHook(w, 'session-start', recordedStart(w, wo.events, 'next-session', 'startup'))
    expect(rowsOf(w.dbPath!, "SELECT ended, noticed_by FROM session_registry WHERE session_id = ? AND agent_id = ''", 'killed-client'))
      .toEqual([{ ended: SESSION_GONE, noticed_by: sessionGoneNoticer('next-session') }])
    expect(rowsOf(w.dbPath!, "SELECT ended IS NOT NULL AS settled FROM session_registry WHERE session_id = 'killed-client' AND agent_id = 'akilledclientsub'")).toEqual([{ settled: 1 }])
  }, LONG)
})

/** A preload that lets a hook's first statement matching a pattern land
 *  and then takes the store's write lock on a second connection, held till
 *  the hook exits (tests/helpers/lock-after-sql.mjs). */
const LOCK_AFTER_SQL = new URL('./helpers/lock-after-sql.mjs', import.meta.url).href
const lockAfter = (w: WorkflowOutageWorld, sql: RegExp): Record<string, string> => {
  const mark = join(w.home!, `lock-mark-${Math.random().toString(36).slice(2)}`)
  return { NODE_OPTIONS: `--import=${LOCK_AFTER_SQL}`, TC_LOCK_AFTER_SQL: sql.source, TC_LOCK_DB: w.dbPath!, TC_LOCK_MARK: mark }
}

// G-5, path B (Neon's second outside review, triage-G-notes): a resumed
// session's start registers it and records the client process it runs
// under now. Were those two writes apart, a lock taken between them (by any
// writer: a backup, another build's ladder, a long drain batch) would leave
// the process of the session's earlier life recorded, a dead one, and the
// next session's start would find the running session gone and settle its
// work (D528). They are one write: the lock can only come before both,
// which keeps the start whole (session-start-outage above), or after both.
describe.skipIf(process.platform !== 'linux')('a resumed start registers the session and records its process as one write (G-5)', () => {
  it('a resumed start\'s process: a write lock taken the moment its registration lands leaves the new client\'s process recorded, so the next session\'s start never finds the running session gone', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const s = 'resumed-under-a-new-client'
    const first = await startUnderAClient(w, recordedStart(w, wo.events, s, 'startup'))
    expect(pidOf(w, s)).toBe(first.pid)
    // The session's earlier life ends with its client.
    await first.kill()
    const env = lockAfter(w, /^\s*INSERT INTO session_registry \(session_id, agent_id, agent_type, worktree/)
    const again = await startUnderAClient(w, recordedStart(w, wo.events, s, 'resume'), env)
    expect(existsSync(env['TC_LOCK_MARK']!), 'the lock was taken once the registration landed').toBe(true)
    expect(held(w)).toEqual([])
    expect(pidOf(w, s)).toBe(again.pid)
    runHook(w, 'session-start', recordedStart(w, wo.events, 'next-session', 'startup'))
    expect(rowsOf(w.dbPath!, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", s)).toEqual([{ ended: null }])
  }, LONG)

  // The other half: the store refuses the process write itself, inside the
  // one transaction, with an outage's refusal (here a full disk). The
  // refusal is injected into the real hook process (tests/helpers/
  // refuse-sql.mjs) at the moment no real disk can be filled to: the
  // registration's INSERT has run, the process UPDATE has not.
  it('a resumed start\'s process: the store refusing the process write with an outage holds the whole start, the registration included, and its replay records the new client\'s process', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const s = 'resumed-with-its-process-refused'
    const first = await startUnderAClient(w, recordedStart(w, wo.events, s, 'startup'))
    expect(pidOf(w, s)).toBe(first.pid)
    await first.kill()
    const before = rowsOf(w.dbPath!, "SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ''", s)
    const mark = join(w.home!, `refuse-mark-${Math.random().toString(36).slice(2)}`)
    const env = {
      NODE_OPTIONS: `--import=${new URL('./helpers/refuse-sql.mjs', import.meta.url).href}`,
      TC_REFUSE_SQL: /^\s*UPDATE session_registry SET host = \?, pid = \?[\s\S]*ended = CASE WHEN ended IN/.source,
      TC_REFUSE_MESSAGE: 'database or disk is full', TC_REFUSE_ERRCODE: '13', TC_REFUSE_MARK: mark,
    }
    const again = await startUnderAClient(w, recordedStart(w, wo.events, s, 'resume'), env)
    expect(existsSync(mark), 'the process write was refused').toBe(true)
    expect(held(w)).toEqual([['session-start', s, 'whole', null]])
    expect(rowsOf(w.dbPath!, "SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ''", s), 'nothing of the live start landed').toEqual(before)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(pidOf(w, s)).toBe(again.pid)
  }, LONG)
})

describe('a held start\'s writes at its replay are the replay\'s (D912)', () => {
  it('D912: the client\'s process the store refuses to record at the replay rolls the start back and spends an attempt; recorded once taken', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    await lockWrites(w)
    runHook(w, 'session-start', recordedStart(w, wo.events, 'refused-process', 'startup'))
    await unlock(w)
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.exec("CREATE TRIGGER no_process BEFORE UPDATE OF pid ON session_registry WHEN NEW.session_id = 'refused-process' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END") } finally { raw.close() }
    await new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 }).ingestBatch()
    const start = readPendingLines(w.dbPath!).map(heldEventOfLine).find((e) => e.kind === DOOR_EVENT_KIND && e.sessionId === 'refused-process')
    expect(start?.attempts).toBe(1)
    expect(selfOf(w, 'refused-process')).toEqual([])
    const raw2 = new DatabaseSync(w.dbPath!)
    try { raw2.exec('DROP TRIGGER no_process') } finally { raw2.close() }
    await drain(w.dbPath!)
    expect(selfOf(w, 'refused-process')).toHaveLength(1)
    expect(readPendingLines(w.dbPath!)).toEqual([])
  }, LONG)
})

describe('a start that meets an outage and cannot be kept beside the store', () => {
  it('waiting ledger at its ceiling: the hook still writes nothing, answers within one wait, and says the start is not kept', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    // The events beside the store at their hard ceiling (one file of filler).
    expect(publishPending(w.dbPath!, 'filler', JSON.stringify('x'.repeat(PENDING_HARD_BYTES)))).toBe(true)
    await lockWrites(w)
    const start = runHook(w, 'session-start', recordedStart(w, wo.events, 'not-kept-session', 'startup'))
    const t = told(start)
    expect(t.system).toContain('the start could not be kept beside the store either')
    expect(t.system).toContain('a capture-gap row says what was lost')
    expect(t.context).toMatch(/this session's start could not be kept to be written later/)
    // One wait on the store (the probe's), not a second one for the writes.
    expect(start.ms, `the hook took ${start.ms} ms`).toBeLessThan(HOOK_DB_TIMEOUT_MS + 3500)
    await unlock(w)
    expect(selfOf(w, 'not-kept-session')).toEqual([])
  }, LONG)
})

describe('a held start shows no line told once, and each is kept for a later start', () => {
  it('a finding of the field check: not in the held start\'s context, told once at the next start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const raw = new DatabaseSync(w.dbPath!)
    try { noteSighting(raw as never, { id: 'subagent-events', at: Date.now() / 1000 - 50, version: '2.1.330' }) } finally { raw.close() }
    const line = findingPacketLine(findingsOf(w)[0]!)
    await lockWrites(w)
    const heldStart = runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-held', 'startup'))
    expect(held(w).map((e) => e[1])).toEqual(['p1-held'])
    expect(told(heldStart).context).not.toContain(line)
    await unlock(w)
    await drain(w.dbPath!)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-next', 'startup'))).context).toContain(line)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p1-after', 'startup'))).context).not.toContain(line)
  }, LONG)

  it('a run completed late: not in the held start\'s context, told once at the next start', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    fire(w, wiredLines(wo, 0, 12))
    const a = String(rowsOf(w.dbPath!, "SELECT session_id AS s FROM session_registry WHERE agent_id = '' LIMIT 1")[0]!['s'])
    const raw = new DatabaseSync(w.dbPath!)
    try { markRunLate(raw as never, { run: wo.run, session: a, resultAt: Date.now() / 1000 - 100, recordedAt: Date.now() / 1000 - 10 }) } finally { raw.close() }
    const late = `The record of workflow run "${wo.run}" was completed late`
    await lockWrites(w)
    // The session whose run it is, started again: its lane is known, so the line would be read.
    const heldStart = runHook(w, 'session-start', recordedStart(w, wo.events, a, 'resume'))
    expect(held(w).map((e) => e[1])).toEqual([a])
    expect(told(heldStart).context).not.toContain(late)
    await unlock(w)
    await drain(w.dbPath!)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p2-next', 'startup'))).context).toContain(late)
    expect(told(runHook(w, 'session-start', recordedStart(w, wo.events, 'p2-after', 'startup'))).context).not.toContain(late)
  }, LONG)
})

/** 2.1.330: a session A that launches a workflow, then two /clears (B at
 *  line 28, C at line 43), its subagents running across them. */
const TWO = recordedSession('2.1.330', 'terminal-two-clears-with-subagents-running.ndjson')
const sid = (l: number): string => String(TWO[l]!['session_id'])
/** TWO's events through the installed hooks, by line. */
const fireTwo = (w: WorkflowOutageWorld, lines: (l: number) => boolean): ReturnType<typeof replayRecordedSession> => replayRecordedSession(w, TWO, { lines })
/** A's events up to line 18 written and drained, then the write lock, and
 *  A's subagent's call at line 19 meets it (held, A marked by the outage). */
async function aHeld(w: WorkflowOutageWorld): Promise<void> {
  await openWorkflow(w, 2)
  fireTwo(w, (l) => l <= 18)
  await drain(w.dbPath!)
  await lockWrites(w)
  fireTwo(w, (l) => l === 19)
  expect(held(w).map((e) => [e[0], e[1]])).toEqual([['post-tool-use', sid(19)]])
}
const startOut = (r: ReturnType<typeof replayRecordedSession>): HookRun => ({ status: 0, stdout: r[0]!.stdout.join('\n'), stderr: '', ms: 0 })

describe('/clears while the session they continue waits out an outage (2.1.330 terminal-two-clears-with-subagents-running)', () => {
  it('B cleared from A, then C from B, under the lock: each start and each one\'s prompt wait whole, in order, and the replay links C to B to A', async () => {
    const w = world()
    await aHeld(w)
    const a = sid(0); const b = sid(28); const c = sid(43)
    fireTwo(w, (l) => l === 27 || l === 28 || l === 29 || l === 42)
    const cStart = fireTwo(w, (l) => l === 43)
    fireTwo(w, (l) => l === 44)
    const order = held(w).map((e) => [e[0], e[1], e[2]])
    expect(order.filter((e) => e[0] === 'session-start')).toEqual([['session-start', b, 'whole'], ['session-start', c, 'whole']])
    // B's and C's prompts wait whole behind their starts, part of the outage.
    expect(order.filter((e) => e[0] === 'user-prompt-submit')).toEqual([['user-prompt-submit', b, 'whole'], ['user-prompt-submit', c, 'whole']])
    // C's packet, read as the store stands, walks the chain through B's
    // link still waiting beside the store to A: A's open run is in it.
    expect(told(startOut(cStart)).context).toMatch(/Workflow run "wf_[^"]+" \(label "wclear2"/)
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const link = (s: string): unknown => rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${s}`).map((r) => JSON.parse(String(r['value'])))[0]
    expect([link(c), link(b)]).toEqual([b, a])
    expect([selfOf(w, b).length, selfOf(w, c).length]).toEqual([1, 1])
  }, LONG)

  it('a /clear made after the lock clears, while A\'s event still waits for the drain: B\'s start waits behind it, writes nothing of its own on the way, and is replayed after it', async () => {
    const w = world()
    await aHeld(w)
    const a = sid(0); const b = sid(28)
    await unlock(w)
    // The store takes writes again; the drain has not run.
    fireTwo(w, (l) => l === 27)
    const bStart = fireTwo(w, (l) => l === 28)
    expect(held(w).filter((e) => e[0] === 'session-start')).toEqual([['session-start', b, 'whole', a]])
    expect(told(startOut(bStart)).system).toContain('could not be written at this session\'s start')
    // Nothing of B written ahead of A's event: no registration, no link.
    expect(selfOf(w, b)).toEqual([])
    expect(rowsOf(w.dbPath!, 'SELECT 1 FROM store_config WHERE key = ?', `session_chain:${b}`)).toEqual([])
    await drain(w.dbPath!)
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, `SELECT session_id AS s FROM held_events WHERE kind = ? AND session_id IN (?, ?) AND json_extract(payload, '$.replayed_by') IN ('post-tool-use', 'session-start') ORDER BY id`, DOOR_EVENT_KIND, a, b).map((r) => r['s'])).toEqual([a, b])
  }, LONG)

  it('a compact start held by the outage retires none of the session\'s live subagents at its replay (a compaction is the same life going on)', async () => {
    const w = world()
    await openWorkflow(w, 2)
    fireTwo(w, (l) => l <= 18)
    await drain(w.dbPath!)
    const a = sid(0)
    const live = (): number => Number(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM session_registry WHERE session_id = ? AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL", a)[0]!['n'])
    const before = live()
    expect(before).toBeGreaterThan(0)
    await lockWrites(w)
    runHook(w, 'session-start', recordedStart(w, TWO, a, 'compact'))
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', a]])
    await unlock(w)
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(live()).toBe(before)
  }, LONG)

  it('B\'s /clear under a lock that keeps readers out too: it waits, and is told in D175\'s words what could not be read', async () => {
    const w = world()
    await openWorkflow(w, 2)
    fireTwo(w, (l) => l <= 26)
    await drain(w.dbPath!)
    await w.store!.close()
    delete w.store
    const locker = await lockStore(w as never, 'whole')
    const bStart = fireTwo(w, (l) => l === 28)
    await killAndReap(locker)
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', sid(28)]])
    const t = told(startOut(bStart))
    expect(t.context).toContain('could not read this session\'s journal after the clear either: the store is locked by another process. No chapter summary, bookmark or recent developer turn was read')
  }, LONG)

  it('a drain tick on which an earlier waiting event of A fails replays nothing of B, whose /clear start continues A and is not yet linked to it', async () => {
    const w = world()
    await aHeld(w)
    const a = sid(0); const b = sid(28)
    fireTwo(w, (l) => l === 28)
    await unlock(w)
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
    defers.push(() => store.close())
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
    // A's event fails to land this tick (its mark refused, as a crash would).
    store.store.database.exec(`CREATE TRIGGER no_a BEFORE INSERT ON held_events WHEN NEW.session_id = '${a}' BEGIN SELECT RAISE(ABORT, 'A fails this tick'); END`)
    await loop.ingestBatch()
    expect(selfOf(w, b)).toEqual([])
    store.store.database.exec('DROP TRIGGER no_a')
    for (let i = 0; i < 4; i++) await loop.ingestBatch()
    expect(selfOf(w, b)).toHaveLength(1)
    expect(rowsOf(w.dbPath!, `SELECT session_id AS s FROM held_events WHERE kind = ? AND session_id IN (?, ?) ORDER BY id`, DOOR_EVENT_KIND, a, b).map((r) => r['s'])).toEqual([a, b])
  }, LONG)

  it('a row B\'s agent writes through the tools while B\'s start still waits is stamped unregistered at insert, and its echo, waiting behind the start, heals it once B is registered', async () => {
    const w = world()
    await aHeld(w)
    const b = sid(28)
    fireTwo(w, (l) => l === 27 || l === 28)
    await unlock(w)
    // The store takes writes again; the drain has not run yet.
    const client = await mcpOver(w as never, { ccSessionId: b })
    const input = { content: 'a note B\'s agent wrote while its start waited' }
    const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
    const row = (): Record<string, unknown> => JSON.parse(String(rowsOf(w.dbPath!, "SELECT metadata_json AS m FROM nodes WHERE CAST(content AS TEXT) LIKE '%while its start waited%'")[0]!['m'])) as Record<string, unknown>
    expect([row()['_writer'] ?? null, row()['_writer_src']]).toEqual([null, 'unregistered'])
    runHook(w, 'post-tool-use', {
      session_id: b, transcript_path: join(w.proj!, 't.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
      tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content,
    })
    // The echo waits whole behind B's start, part of the outage.
    expect(held(w).filter((e) => e[1] === b).map((e) => [e[0], e[2]])).toEqual([['session-start', 'whole'], ['post-tool-use', 'whole']])
    await drain(w.dbPath!)
    expect(selfOf(w, b)).toHaveLength(1)
    expect([row()['_writer'], row()['_writer_src']]).toEqual(['main', 'echo'])
  }, LONG)
})

describe('a resume held behind an earlier outage of its session (#62, D373, D908)', () => {
  it('the lock has cleared but the session\'s earlier event still waits: the held resume reads the placement its session already has and shows its lane\'s chapter', async () => {
    const { vi } = await import('vitest')
    const { mkdirSync } = await import('node:fs')
    const { resolveDbPath } = await import('../src/hooks/shared.js')
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    const { markSessionWaiting, markSessionOutage } = await import('../src/persistence/held-events.js')
    const { main: start } = await import('../src/hooks/session-start.js')
    const dir = mkdtempSync(join(tmpdir(), 'held-resume-'))
    vi.stubEnv('HOME', dir)
    vi.stubEnv('USERPROFILE', dir)
    const path = resolveDbPath(dir)
    mkdirSync(dirname(path), { recursive: true })
    const db = new DatabaseSync(path)
    const s = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
    try {
      registerSelf(db, 'S1', { cwd: dir, toplevel: null, commonDir: null, branch: null, worktree: null }, 1)
      const chapter = await s.insert('Continue the regression triage', { metadata: { _cc_session_id: 'S1', _writer: 'main', _writer_src: 'echo', next_session: true } })
      const resume = recordedSession('2.1.319', 'manual-compaction.ndjson').find((e) => e['source'] === 'resume')!
      const packet = async (): Promise<string> => {
        const out: string[] = []
        vi.spyOn(process.stdout, 'write').mockImplementation((c) => { out.push(String(c)); return true })
        vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
        try {
          await start({ ...resume, session_id: 'S1', cwd: dir })
          return String((JSON.parse(out.join('')) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext)
        } finally { vi.restoreAllMocks() }
      }
      // D789: a resume with no end before it is a /restart, handed no
      // re-orientation; this one follows an exit, an ordinary resume (D908).
      const { actOnSessionEnd } = await import('../src/session-ends.js')
      const exited = (): void => actOnSessionEnd(db as never, { sessionId: 'S1', payload: JSON.stringify({ reason: 'prompt_input_exit' }), receivedAt: Date.now() / 1000 + 1 })
      exited()
      expect(await packet()).toContain(chapter.nodeId)
      exited()
      markSessionWaiting(path, 'S1')
      markSessionOutage(path, 'S1', 'database is locked', Date.now())
      const heldPacket = await packet()
      expect(heldPacket).toContain('What follows was read from the journal')
      expect(heldPacket).toContain(chapter.nodeId)
      expect(heldPacket).toContain('Continue the regression triage')
    } finally {
      vi.restoreAllMocks()
      await s.close()
      db.close()
      vi.unstubAllEnvs()
      rmSync(dir, { recursive: true, force: true })
    }
  }, LONG)
})

/* The race below is not reproducible here: A's waiting is a mark made by hand (a stand-in for a lock that ended between
 * A's end's deadline and B's start); the events are the 2.1.330 recording's, through the installed hooks. */
describe('a /clear start waits behind its predecessor\'s predecessor (E-4)', () => {
  it('B linked to A, A waiting (hand mark), B unmarked: C\'s /clear start continuing B waits whole', async () => {
    const w = world()
    await openWorkflow(w, 2)
    fireTwo(w, (l) => l <= 28)
    await drain(w.dbPath!)
    const a = sid(0); const b = sid(28); const c = sid(43)
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`).map((r) => JSON.parse(String(r['value'])))).toEqual([a])
    markSessionWaiting(w.dbPath!, a)
    fireTwo(w, (l) => l === 42 || l === 43)
    const starts = readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND && e.door?.hook === 'session-start').map((e) => e.sessionId)
    expect(starts).toEqual([c])
  }, 240_000)

  /* Since D1156 the /clear start above writes its own link (C to B) in its admission write, before its door check, so
   * C's own chain already reaches A and that case holds without the walk of `also`. A fork's start writes its fork link
   * only after its door check (D904): its origin, read from its transcript, comes in `also`, and only the walk of that
   * origin's chain reaches the session the origin continues across a /clear. */
  it('B linked to A, A waiting (hand mark), B unmarked: a /branch of B, its origin named by its transcript, waits behind A and is not linked yet', async () => {
    const w = world()
    await openWorkflow(w, 2)
    fireTwo(w, (l) => l <= 28)
    await drain(w.dbPath!)
    const a = sid(0); const b = sid(28); const f = `${b}-branch`
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${b}`).map((r) => JSON.parse(String(r['value'])))).toEqual([a])
    markSessionWaiting(w.dbPath!, a)
    const transcript = join(w.proj!, `${f}.jsonl`)
    writeFileSync(transcript, JSON.stringify({ type: 'derived-from', v: 1, sessionId: f, sessions: [{ type: 'claude_code_session', id: b, via: 'branch' }] }) + '\n')
    runHook(w, 'session-end' as never, { session_id: b, hook_event_name: 'SessionEnd', reason: 'resume', prompt_id: 'P-branch' })
    runHook(w, 'session-start', { session_id: f, hook_event_name: 'SessionStart', source: 'fork', transcript_path: transcript, prompt_id: 'P-branch' })
    const starts = readPendingLines(w.dbPath!).map(heldEventOfLine).filter((e) => e.kind === DOOR_EVENT_KIND && e.door?.hook === 'session-start').map((e) => [e.sessionId, e.door?.shape])
    expect(starts).toEqual([[f, 'door']])
    expect(rowsOf(w.dbPath!, 'SELECT value FROM store_config WHERE key = ?', `session_fork:${f}`)).toEqual([])
  }, 240_000)
})

/* C F-12 and N F-12 of the outside reviews of area F (Carbon, Neon), through the real hooks: a /clear start held by an
 * outage and what happens on either side of it before the drain. */
describe('a held /clear start and the sessions on either side of it before the drain', () => {
  it('C F-12: the outage meets the launch, the store takes writes again, a /clear and the successor\'s exit before the drain: the /clear start waits behind its predecessor\'s events, its end waits behind its held start and, replayed after it, stops what the /clear carried to it', async () => {
    const w = world()
    const wo = await openWorkflow(w, 2)
    const lastStart = wo.events.reduce((m, e, i) => (e['hook_event_name'] === 'SubagentStart' ? i : m), -1)
    fire(w, wiredLines(wo, 0, wo.outageFrom - 1))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom - 1, lastStart + 1))
    const a = String(rowsOf(w.dbPath!, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY started_at LIMIT 1")[0]!['session_id'])
    const b = `${a}-after-clear`
    // The store takes writes again before the /clear; the drain has not run.
    await unlock(w)
    runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    expect(held(w).filter((e) => e[0] === 'session-start')).toEqual([['session-start', b, 'whole', a]])
    runHook(w, 'session-end' as never, { session_id: b, hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    // The exit did not land live: it waits behind b's held start, b not registered yet.
    const pend = readPendingLines(w.dbPath!).map(heldEventOfLine)
    expect([pend.at(-1)!.sessionId, pend.at(-1)!.kind]).toEqual([b, 'session-end'])
    expect(selfOf(w, b)).toEqual([])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const launch = rowsOf(w.dbPath!, 'SELECT carried_by, ended_at, unlisted_at FROM workflow_launches WHERE task_id = ?', wo.task)
    expect(launch).toHaveLength(1)
    expect(launch[0]!['carried_by']).toBe(b)
    expect([launch[0]!['ended_at'] === null, launch[0]!['unlisted_at'] !== null]).toEqual([true, true])
    const lanes = rowsOf(w.dbPath!, "SELECT stopped_at, ended FROM session_registry WHERE agent_id != ''")
    expect(lanes).toHaveLength(2)
    for (const l of lanes) expect([l['stopped_at'], l['ended']]).toEqual([null, 'no-stop'])
    expect(rowsOf(w.dbPath!, "SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''", b)).toEqual([{ ended: 'session-end' }])
  }, LONG)

  it('N F-12: the session the /clear continues is resumed elsewhere and starts an Agent-tool subagent before the drain: the replayed /clear start retires only what began by its moment, so that subagent stays live', async () => {
    const w = world()
    await openWorkflow(w, 1) // the world and the locker's slot; none of the recording's events are fired
    const a = 'n-f12-a'
    const b = 'n-f12-b'
    runHook(w, 'session-start', { session_id: a, hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'user-prompt-submit', { session_id: a, hook_event_name: 'UserPromptSubmit', prompt: 'hello' })
    runHook(w, 'subagent-start', { session_id: a, hook_event_name: 'SubagentStart', agent_id: 'g1', agent_type: 'Explore' })
    await lockWrites(w)
    runHook(w, 'session-start', { session_id: b, hook_event_name: 'SessionStart', source: 'clear' })
    expect(held(w)).toEqual([['session-start', b, 'whole', a]])
    await unlock(w)
    // a resumed in another terminal: its events land live, none waits.
    runHook(w, 'session-start', { session_id: a, hook_event_name: 'SessionStart', source: 'resume' })
    runHook(w, 'user-prompt-submit', { session_id: a, hook_event_name: 'UserPromptSubmit', prompt: 'look around' })
    runHook(w, 'subagent-start', { session_id: a, hook_event_name: 'SubagentStart', agent_id: 'g2', agent_type: 'Explore' })
    expect(held(w).map((e) => [e[0], e[1]])).toEqual([['session-start', b]])
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const lane = (agent: string): Record<string, unknown> => rowsOf(w.dbPath!, 'SELECT ended, noticed_by FROM session_registry WHERE agent_id = ?', agent)[0]!
    // g1, live at a's resume, was retired by that start; g2 began after the /clear's moment and is a's own.
    expect(lane('g1')['ended']).not.toBeNull()
    expect(lane('g2')).toEqual({ ended: null, noticed_by: null })
  }, LONG)
})
