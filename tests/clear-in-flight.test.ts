// A workflow's subagents go on working across a /clear (D489), and from the
// /clear on the client's events carry the new session id. The new session's
// start is a hook process like any other, so a subagent's event can carry
// the new id before that hook has written the /clear's link (the Fable
// gate's D1-1 and D1-2, fix round 5).
//  - D1155: while this client's process marker still names the session the
//    /clear ended, the event's pre-step (hooks/fork-event.ts) writes the
//    /clear's link, never a fork link.
//  - D1156: the start writes its link in its admission write and only then
//    rewrites the marker, so no event sees the marker name the new session
//    before the link exists (the gate's window B cannot arise).
//  - D1157: a store that already took such a session for a fork by an
//    event (a build without D1155, or the event before the old session's
//    end acted) is mended at the /clear's start, whether or not the start
//    read its predecessor from the marker.
// Each case fires the recorded events through the built hooks.
import { afterEach, beforeAll, afterAll, expect, it } from 'vitest'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf, replayedTranscriptPath } from './journal/standins.js'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, mkdtempSync, closeSync, openSync, writeFileSync, copyFileSync, symlinkSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homeEnv } from './helpers/home.js'
import { tmpdir } from 'node:os'
import { lockStore, killAndReap } from './journal/run-world.js'
import { readSessionBeacon, writeSessionBeacon } from '../src/session-beacon.js'
import { readPendingLines, heldEventOfLine } from '../src/persistence/held-events.js'
// esbuild through its JS API, not node_modules/.bin/esbuild: on Windows .bin holds
// a .cmd, a .ps1 and an extensionless sh script, and CreateProcess starts none of
// them (ENOENT), so the whole file failed in setup there.
import { buildSync } from 'esbuild'

const build = mkdtempSync(join(tmpdir(), 'clear-in-flight-cli-'))
beforeAll(() => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => join('src', f))
  // A junction on Windows, which needs no privilege a directory symlink does.
  symlinkSync(resolve('node_modules'), join(build, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  copyFileSync('package.json', join(build, 'package.json'))
  // esbuild's own API: node_modules/.bin/esbuild is a .cmd shim on Windows,
  // which execFileSync cannot run by that name.
  buildSync({ entryPoints: files, format: 'esm', platform: 'node', target: 'node24', outbase: 'src', outdir: join(build, 'dist'), logLevel: 'error' })
})
afterAll(() => rmSync(build, { force: true, recursive: true }))

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
async function world(): Promise<CaptureWorld> {
  const w: CaptureWorld = { defer: (f) => cleanup.push(f) }
  await openCaptureWorld(w)
  return w
}
function read(w: CaptureWorld, sql: string, ...args: SQLInputValue[]): unknown[] {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...args) } finally { db.close() }
}
const rec = (version: string, name: string) => recordedSession(version, name + '.ndjson')
type Events = ReturnType<typeof rec>
/** Fires recorded events through the built hooks; returns the last hook's output (stdout and stderr). */
function fire(w: CaptureWorld, events: Events, lines: number[], sessionId: string, env: Record<string, string> = {}, patch?: (p: Record<string, unknown>) => void): string {
  let last = ''
  for (const i of lines) {
    const recorded = events[i]!
    const payload = { ...recorded, cwd: w.proj, session_id: sessionId } as Record<string, unknown>
    patch?.(payload)
    for (const key of ['transcript_path', 'agent_transcript_path'] as const) {
      if (typeof recorded[key] === 'string') payload[key] = replayedTranscriptPath(w, recorded, key)
    }
    for (const cmd of installedCommandsFor(payload)) {
      const hook = hookDispatchOf(cmd)
      if (!hook) continue
      const input = join(w.home!, 'hook-input.json')
      writeFileSync(input, JSON.stringify(payload))
      const fd = openSync(input, 'r')
      const log = join(w.home!, 'hook-output')
      const output = openSync(log, 'w')
      try {
        const child = spawnSync(process.execPath, [join(build, 'dist/server/cli.js'), 'hook', hook, ...hookArgsOf(cmd)], {
          cwd: w.proj, env: { ...homeEnv(w.home!), TMPDIR: process.env.TMPDIR, PATH: process.env.PATH, ...env },
          stdio: [fd, output, output], encoding: 'utf8', timeout: 10000,
        })
        last = readFileSync(log, 'utf8')
        expect(child.status, hook + ': ' + last + String(child.error ?? '')).toBe(0)
      } finally { closeSync(fd); closeSync(output) }
    }
  }
  return last
}
const structured = rec('2.1.327', 'workflow-subagent-endings')
const clears = rec('2.1.330', 'terminal-two-clears-with-subagents-running')
const run = (structured[4]!.tool_response as { runId: string }).runId
const agent = String(structured[5]!.agent_id)
const second = String(structured[6]!.agent_id)
const links = (w: CaptureWorld): string[] => (read(w, "SELECT key FROM store_config WHERE key LIKE 'session_chain:%' OR key LIKE 'session_fork:%' OR key LIKE 'session_forks_of:%' ORDER BY key") as Array<{ key: string }>).map((r) => r.key)
const UNKNOWN = 'could not tell which session this clear continues'
const summaries = async (w: CaptureWorld): Promise<unknown[]> => {
  const rows = read(w, "SELECT content FROM nodes WHERE json_extract(metadata_json,'$.kind')='subagent-summary' AND json_extract(metadata_json,'$._writer_agent_id')=?", agent) as Array<{ content: Uint8Array | string }>
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  return rows.map((r) => { const t = typeof r.content === 'string' ? r.content : decodeContent(r.content); try { return JSON.parse(t) as unknown } catch { return t } })
}
/** What the /clear's link carries, as at an ordinary /clear: the launch and
 *  the lanes stay S1's rows, held by S2, and S1's own line moved on to S2. */
function expectCarried(w: CaptureWorld, lanes: string[]): void {
  expect(read(w, 'SELECT session_id, carried_by FROM workflow_launches WHERE run = ?', run)).toEqual([{ session_id: 'S1', carried_by: 'S2' }])
  for (const a of lanes) expect(read(w, 'SELECT session_id, carried_by FROM session_registry WHERE agent_id = ?', a), a).toEqual([{ session_id: 'S1', carried_by: 'S2' }])
  expect(read(w, "SELECT carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id = ''")).toEqual([{ carried_by: 'S2' }])
}

it('control: the start first, then the reply and the stop', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  fire(w, clears, [27], 'S1')
  const told = fire(w, clears, [28], 'S2')
  expect(told).not.toContain(UNKNOWN)
  fire(w, structured, [20, 22], 'S2')
  await drainStaging(w)
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, 'SELECT session_id, stopped_at IS NOT NULL AS stopped, reply IS NULL AS released FROM session_registry WHERE agent_id=?', agent)).toEqual([{ session_id: 'S1', stopped: 1, released: 1 }])
  expect(await summaries(w)).toEqual([structured[20]!.tool_input])
}, 120000)

it('D1155: a subagent\'s tool result under the new id before the /clear\'s start links the /clear, not a fork, and the packet is the ordinary one', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5, 6], 'S1')
  fire(w, clears, [27], 'S1')
  fire(w, structured, [20], 'S2')
  // Before the start: the /clear's link, nothing registered under S2.
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, "SELECT 1 FROM session_registry WHERE session_id = 'S2'")).toEqual([])
  const told = fire(w, clears, [28], 'S2')
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, "SELECT value FROM store_config WHERE key = 'session_chain:S2'")).toEqual([{ value: '"S1"' }])
  expect(told).not.toContain(UNKNOWN)
  // The packet's runs section names the carried run (the hook's output is JSON).
  expect(told).toContain(`Workflow run \\"${run}\\"`)
  expectCarried(w, [agent, second])
}, 120000)

it('D1155 (the gate\'s B1): a structured reply under the new id before the start is still the lane\'s summary', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  fire(w, clears, [27], 'S1')
  fire(w, structured, [20], 'S2')
  // Its reply held on its registration at once, under the link its event wrote.
  expect([links(w), read(w, 'SELECT reply IS NOT NULL AS held FROM session_registry WHERE agent_id=?', agent)]).toEqual([['session_chain:S2'], [{ held: 1 }]])
  fire(w, clears, [28], 'S2')
  expect(links(w)).toEqual(['session_chain:S2'])
  fire(w, structured, [22], 'S2')
  await drainStaging(w)
  expect(await summaries(w)).toEqual([structured[20]!.tool_input])
}, 120000)

it('D1155 (the gate\'s B2): a stop under the new id before the start ends its lane with its held reply as its summary', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  // Its structured reply, held on its registration while still under S1.
  fire(w, structured, [20], 'S1')
  fire(w, clears, [27], 'S1')
  fire(w, structured, [22], 'S2')
  // Its lane stopped by its own stop at once, under the link its event wrote.
  expect([links(w), read(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id=?', agent)]).toEqual([['session_chain:S2'], [{ stopped: 1 }]])
  fire(w, clears, [28], 'S2')
  await drainStaging(w)
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, 'SELECT session_id, stopped_at IS NOT NULL AS stopped, ended, reply IS NULL AS released FROM session_registry WHERE agent_id=?', agent))
    .toEqual([{ session_id: 'S1', stopped: 1, ended: null, released: 1 }])
  expect(await summaries(w)).toEqual([structured[20]!.tool_input])
}, 120000)

it('D1155 (the gate\'s B3): a workflow subagent starting under the new id before the start names the carried run, and the result settles it', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  fire(w, clears, [27], 'S1')
  fire(w, structured, [6], 'S2')
  fire(w, clears, [28], 'S2')
  const r = (read(w, 'SELECT workflow_run, workflow_candidates FROM session_registry WHERE agent_id=?', second) as Array<{ workflow_run: string | null; workflow_candidates: string | null }>)[0]!
  expect(r.workflow_run === run || (r.workflow_candidates ?? '').includes(run), `the lane names no run and no candidate: ${JSON.stringify(r)}`).toBe(true)
  fire(w, structured, [44], 'S2')
  expect(read(w, 'SELECT ended FROM session_registry WHERE agent_id=?', second)).toEqual([{ ended: 'no-stop' }])
}, 120000)

it('D1155: an event under an id the marker does not name, while the session the marker names has no end, or ended otherwise than by a /clear, is no /clear', async () => {
  for (const reason of [null, 'resume']) {
    const w = await world()
    fire(w, structured, [1, 2, 4, 5], 'S1')
    // A /branch's original ends with the reason "resume" (D888's fork whose
    // start was not seen); with no end at all, nothing says a /clear either.
    if (reason !== null) fire(w, clears, [27], 'S1', {}, (p) => { p['reason'] = reason })
    fire(w, structured, [20], 'S2')
    expect(links(w), String(reason)).toEqual(['session_fork:S2', 'session_forks_of:S1'])
  }
}, 120000)

it('D1155: a session is a /clear in flight while it ended by its end event with the reason clear and no link continues it', async () => {
  const { clearAwaitsLink, recordClearLink } = await import('../src/session-ends.js')
  const w = await world()
  fire(w, structured, [1, 2], 'S1')
  const db = (): DatabaseSync => new DatabaseSync(w.dbPath!)
  const awaits = (s: string): boolean => { const d = db(); try { return clearAwaitsLink(d as never, s) } finally { d.close() } }
  expect(awaits('S1'), 'live').toBe(false)
  fire(w, clears, [27], 'S1')
  expect(awaits('S1'), 'ended by a /clear').toBe(true)
  const d = db()
  try { recordClearLink(d as never, 'S2', 'S1') } finally { d.close() }
  expect(awaits('S1'), 'continued').toBe(false)
  const v = await world()
  fire(v, structured, [1, 2], 'S1')
  fire(v, clears, [27], 'S1', {}, (p) => { p['reason'] = 'prompt_input_exit' })
  const e = new DatabaseSync(v.dbPath!)
  try { expect(clearAwaitsLink(e as never, 'S1'), 'ended by an exit').toBe(false) } finally { e.close() }
}, 120000)

it('D1156: a /clear\'s start writes its link before it rewrites the process marker', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  fire(w, clears, [27], 'S1')
  const log = fire(w, clears, [28], 'S2', { TREECONTEXT_DEBUG: '1' })
  const linked = log.indexOf('session linked to the one this clear continues')
  const beacon = log.indexOf('beacon written')
  expect([linked >= 0, beacon >= 0], log).toEqual([true, true])
  expect(linked, log).toBeLessThan(beacon)
  // And reads it (the marker named S1 when the start began).
  expect(links(w)).toEqual(['session_chain:S2'])
}, 120000)

it('D1157: a session taken for a fork by an event of its /clear (the event before the old session\'s end acted) is mended at its start', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5, 6], 'S1')
  // The event under S2 lands before S1's end has acted: no /clear is seen in
  // flight, so the pre-step links S2 as a fork by an event (D888) and
  // rewrites the marker; then S1's end, then S2's start.
  fire(w, structured, [20], 'S2')
  expect(links(w)).toEqual(['session_fork:S2', 'session_forks_of:S1'])
  expect(read(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', run)).toEqual([{ session_id: 'S2' }])
  fire(w, clears, [27], 'S1')
  const told = fire(w, clears, [28], 'S2')
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, "SELECT value FROM store_config WHERE key = 'session_chain:S2'")).toEqual([{ value: '"S1"' }])
  expect(told).not.toContain(UNKNOWN)
  expectCarried(w, [agent, second])
  // The late registration's life is the start's: no start again recorded.
  expect(read(w, "SELECT resumed_at FROM session_registry WHERE session_id = 'S2' AND agent_id = ''")).toEqual([{ resumed_at: null }])
  // The lane goes on: its stop under S2 ends it with its reply.
  fire(w, structured, [22], 'S2')
  await drainStaging(w)
  expect(await summaries(w)).toEqual([structured[20]!.tool_input])
}, 120000)

it('D1157 (ORD-1): a start that read its predecessor from the marker before its own event took the session for a fork mends the fork link, so the store holds the /clear\'s link alone', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5, 6], 'S1')
  // The start's hook read the marker (S1) first; then a subagent's event
  // under S2, before S1's end acted, took S2 for a fork by an event (D888)
  // and rewrote the marker. Two hook processes interleaved: the marker is
  // set back by hand to what the start read, and S1's end has not acted.
  fire(w, structured, [20], 'S2')
  expect(links(w)).toEqual(['session_fork:S2', 'session_forks_of:S1'])
  writeSessionBeacon(w.dbPath!, process.pid, 'S1', w.proj!, { rewrite: true })
  const told = fire(w, clears, [28], 'S2')
  expect(links(w)).toEqual(['session_chain:S2'])
  expect(read(w, "SELECT value FROM store_config WHERE key = 'session_chain:S2'")).toEqual([{ value: '"S1"' }])
  expect(told).not.toContain(UNKNOWN)
  expect(read(w, 'SELECT session_id, carried_by FROM workflow_launches WHERE run = ?', run)).toEqual([{ session_id: 'S1', carried_by: 'S2' }])
  for (const a of [agent, second]) expect(read(w, 'SELECT session_id, carried_by FROM session_registry WHERE agent_id = ?', a), a).toEqual([{ session_id: 'S1', carried_by: 'S2' }])
  // S1's end lands after: nothing of the fork comes back.
  fire(w, clears, [27], 'S1')
  expect(links(w)).toEqual(['session_chain:S2'])
}, 120000)

it('D1156 (REV-4): a /clear\'s start on a store locked to readers too leaves the process marker naming the new session', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4, 5], 'S1')
  fire(w, clears, [27], 'S1')
  expect(readSessionBeacon(w.dbPath!, process.pid)?.cc_session_id).toBe('S1')
  await w.store!.close()
  delete w.store
  const locker = await lockStore(w as never, 'whole')
  let told: string
  try { told = fire(w, clears, [28], 'S2') } finally { await killAndReap(locker) }
  // The store could not be opened: the start waits beside it, its packet unread.
  expect(told).toContain('could not be written at this session')
  expect(told).toContain('could not read this session\'s journal after the clear either')
  // No link could be written; the marker names S2 all the same, so S2's
  // writes are stamped S2 and its next /clear reads S2 as its predecessor.
  expect(readSessionBeacon(w.dbPath!, process.pid)?.cc_session_id).toBe('S2')
  // The held start keeps the predecessor it read, for its replay's link.
  const held = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.sessionId === 'S2' && e.door?.hook === 'session-start')
  expect(held.map((e) => e.door?.extra?.['predecessor'])).toEqual(['S1'])
}, 120000)
