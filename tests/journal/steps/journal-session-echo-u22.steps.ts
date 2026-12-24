/**
 * journal-session-echo, beta.6 unit u22-windows-identity (D1810 to D1815,
 * ending D598's deferral): the call's own record names the session where
 * nothing exact does.
 *
 * The windows are recorded sessions of Claude Code 2.1.332, replayed through
 * the commands install wires, the PreToolUse call record among them:
 *  - r-search-3 (its first session): a start, a prompt, the main agent's
 *    note (a chapter summary, kind plan) with its PreToolUse and its echo;
 *  - r-search-4: another session of the same checkout, the same shape.
 * Every hook runs as the child of a client stand-in that ends with it
 * (`client: 'passing'`), so each marker is keyed by a process number that is
 * nobody's once the hook is done, and no server's: what a `.cmd` wrapper's
 * own cmd.exe makes of every marker on Windows. The servers here are
 * therefore never told by their client's process, on any system.
 *
 * The calls are the client's own requests, from the recordings' request logs
 * (`*.mcp-requests.jsonl`: the name, the arguments and the `_meta` id the
 * PreToolUse carries as `tool_use_id`), with three exceptions, each named
 * where it is made:
 *  - no request log holds a treecontext_status: its PreToolUse is
 *    sidecall-auto's (2.1.332, line 8), replayed under the asking session's
 *    id, and its request is that event's own tool, input and id, as each of
 *    the logs' requests is its PreToolUse's;
 *  - the chapter that supersedes another names this store's own entry id,
 *    which no recording can hold: `supersedes` is added to the recorded
 *    arguments;
 *  - the bookmarks: the recorded note with its `kind` made "bookmark", its
 *    words the recording's, since no recording holds two windows' bookmarks.
 * An echo carries this build's own reply (`insertReplies`, D802).
 *
 * The Thens read the store file by plain SQL and the replies' own words.
 */
import { expect, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import type { Client } from '@modelcontextprotocol/client'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { type CaptureWorld, openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, RECORDED_HOOK_EVENTS } from '../standins.js'
import { sessionsDir } from '../../../src/session-beacon.js'
import { callRecordPlaces } from '../../../src/hooks/call-record.js'
import { CALL_SESSION_MAX_AGE_S } from '../../../src/server/server.js'

const V = '2.1.332'
type Events = Array<Record<string, unknown>>
type Request = { name: string; arguments: Record<string, unknown>; _meta: Record<string, unknown> }

/** One window: a recorded session, the lines it starts, is prompted and
 *  writes its note at, and this build's server beside it. */
interface Window { file: string; events: Events; session: string; client: Client; replies: Record<string, string> }
/** The lines of the start, the first prompt, and the note's PreToolUse and
 *  echo, the same in the two recordings used. */
const START = 0
const PROMPT = 2
const NOTE = 6
const NOTE_ECHO = 7

export interface U22World extends CaptureWorld {
  u22?: {
    first: Window
    second: Window
    status?: Record<string, unknown>
    /** What each insert answered, by the name the step gave it. */
    notes: Record<string, Record<string, unknown>>
    withoutRecord?: boolean
  }
}
const u22Of = (w: U22World): NonNullable<U22World['u22']> => { expect(w.u22, 'the Given opened no windows').toBeDefined(); return w.u22! }

async function openWindow(w: U22World, file: string): Promise<Window> {
  const events = recordedSession(V, file)
  expect(events.slice(0, 8).map((e) => [e['hook_event_name'], e['tool_name'] ?? null]), file).toEqual([
    ['SessionStart', null], ['InstructionsLoaded', null], ['UserPromptSubmit', null], ['PreToolUse', 'ToolSearch'], ['PostToolUse', 'ToolSearch'],
    ['PostToolBatch', null], ['PreToolUse', 'mcp__treecontext__treecontext_insert'], ['PostToolUse', 'mcp__treecontext__treecontext_insert'],
  ])
  // The server the client starts for this window: nothing told to it but its
  // directory and its store, as `serve` is told.
  const client = await mcpOver(w, { claudeCwd: w.proj!, projectDir: w.proj!, info: { storePath: w.dbPath! } })
  return { file, events, session: String(events[0]!['session_id']), client, replies: {} }
}

/** Fire some of a window's recorded events, each hook under a client that
 *  ends with it. */
function fire(w: U22World, win: Window, ...lines: number[]): void {
  for (const line of lines) replayRecordedSession(w, win.events, { client: 'passing', insertReplies: win.replies, lines: (l) => l === line })
}

/** The request the client sent for the call whose PreToolUse is at `line`. */
function requestAt(win: Window, line: number): Request {
  const pre = win.events[line]!
  const log = readFileSync(join(RECORDED_HOOK_EVENTS, V, win.file.replace(/\.ndjson$/, '.mcp-requests.jsonl')), 'utf8').trim().split('\n')
    .map((l) => (JSON.parse(l) as { request: { method?: string; params?: Request } }).request)
  const found = log.find((r) => r.method === 'tools/call' && r.params!._meta['claudecode/toolUseId'] === pre['tool_use_id'])
  expect(found, `no recorded request carries the id of ${win.file} line ${line}`).toBeDefined()
  expect(found!.params!.arguments).toEqual(pre['tool_input'])
  return found!.params!
}

/** A window's agent writes its recorded note: the PreToolUse (unless the
 *  hook is said not to have run), then the client's request, then nothing:
 *  its echo waits for the step that fires it. */
async function writes(w: U22World, win: Window, o: { record?: boolean; change?: (a: Record<string, unknown>) => Record<string, unknown> } = {}): Promise<Record<string, unknown>> {
  if (o.record !== false) fire(w, win, NOTE)
  const req = requestAt(win, NOTE)
  const res = await win.client.callTool({ name: req.name, arguments: (o.change ? o.change(req.arguments) : req.arguments) as never, _meta: { 'claudecode/toolUseId': String(req._meta['claudecode/toolUseId']) } })
  win.replies[String(win.events[NOTE]!['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
  return parseTool(res)
}

/** The same window's bookmark: the recorded note's words, its kind made
 *  "bookmark" (the header's third exception). */
const asBookmark = (a: Record<string, unknown>): Record<string, unknown> => ({ ...a, metadata: { kind: 'bookmark' } })

/** A window's agent asks for the status (the header's first exception). */
async function asksStatus(w: U22World, win: Window, o: { record?: boolean } = {}): Promise<Record<string, unknown>> {
  const others = recordedSession(V, 'sidecall-auto.ndjson')
  const pre = others[8]!
  expect(pre).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'mcp__treecontext__treecontext_status' })
  if (o.record !== false) replayRecordedSession(w, others, { client: 'passing', sessionId: win.session, lines: (l) => l === 8 })
  return parseTool(await win.client.callTool({ name: 'treecontext_status', arguments: pre['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } }))
}

interface Row { meta: Record<string, unknown>; sessionKey: string }
function rowOf(w: U22World, reply: Record<string, unknown>): Row {
  const [r] = rawAll<{ metadata_json: string; session_key: string }>(w, 'SELECT metadata_json, session_key FROM nodes WHERE node_id = ?', String(reply['node_id']))
  expect(r, `no row for ${JSON.stringify(reply)}`).toBeDefined()
  return { meta: JSON.parse(r!.metadata_json) as Record<string, unknown>, sessionKey: r!.session_key }
}
const markers = (w: U22World): Array<{ pid: number; session: string }> => readdirSync(sessionsDir(w.dbPath!))
  .flatMap((f) => { const m = /^pid-(\d+)\.json$/.exec(f); return m ? [{ pid: Number(m[1]), session: String((JSON.parse(readFileSync(join(sessionsDir(w.dbPath!), f), 'utf8')) as { cc_session_id: string }).cc_session_id) }] : [] })
/** The world the scenarios stand on: both sessions leave a live marker, and
 *  none is keyed by the process this server would look under. */
function neitherToldByProcess(w: U22World, ...sessions: string[]): void {
  const m = markers(w)
  expect([...new Set(m.map((x) => x.session))].sort()).toEqual([...sessions].sort())
  expect(m.map((x) => x.pid), 'a marker is keyed by the server\'s own parent').not.toContain(process.ppid)
}
const placed = (w: U22World, ...sessions: string[]): Array<string | null | undefined> => sessions.map((s) =>
  rawAll<{ worktree: string | null }>(w, "SELECT worktree FROM session_registry WHERE session_id = ? AND agent_id = ''", s)[0]?.worktree)

/** Two windows on one checkout, the second prompted last. */
async function twoWindows(w: U22World): Promise<NonNullable<U22World['u22']>> {
  await openCaptureWorld(w)
  const first = await openWindow(w, 'r-search-3.ndjson')
  const second = await openWindow(w, 'r-search-4.ndjson')
  expect(first.session).not.toBe(second.session)
  fire(w, first, START, PROMPT)
  fire(w, second, START)
  expect(placed(w, first.session, second.session), 'both are the main checkout\'s').toEqual([null, null])
  w.u22 = { first, second, notes: {} }
  return w.u22
}

export const sessionEchoU22Definer = (reg: Registry<U22World>): void => {
  reg.define(/^two sessions of the main checkout are live over one store and the server of the first cannot tell its session by its client's process$/, async (w: U22World) => {
    const u = await twoWindows(w)
    neitherToldByProcess(w, u.first.session, u.second.session)
  })
  reg.define(/^the second session was prompted last$/, (w: U22World) => {
    const u = u22Of(w)
    fire(w, u.second, PROMPT)
    neitherToldByProcess(w, u.first.session, u.second.session)
  })
  reg.define(/^the first session's agent asks for the status and then writes a note$/, async (w: U22World) => {
    const u = u22Of(w)
    u.status = await asksStatus(w, u.first)
    u.notes['first'] = await writes(w, u.first)
  })
  reg.define(/^the status lists the main checkout's own lane$/, (w: U22World) => {
    const s = u22Of(w).status!
    expect(s['scope'], JSON.stringify(s).slice(0, 600)).toMatchObject({ lane: 'main', listed: "the resume pointers of the main checkout's own lane (main)" })
  })
  reg.define(/^the note is filed under the first session with its own agent as the writer, before any echo is read$/, (w: U22World) => {
    const u = u22Of(w)
    expect(u.notes['first']).toMatchObject({ writer: 'main', writer_src: 'call' })
    const { meta, sessionKey } = rowOf(w, u.notes['first']!)
    expect(meta).toMatchObject({ _cc_session_id: u.first.session, _cc_session_src: 'call', _writer: 'main', _writer_src: 'call' })
    expect(meta['_cc_session_ambiguous']).toBeUndefined()
    expect(sessionKey).toBe(u.first.session)
    // No echo of a treecontext call is staged yet, so none can have been read.
    expect(rawAll<{ n: number }>(w, "SELECT COUNT(*) AS n FROM staging WHERE tool_name LIKE '%treecontext_insert'")[0]!.n).toBe(0)
  })

  // ── one window, two ids (the tester's report on issue 14) ───────────
  // The reload's start registers a new id (r-search-4's start), while the
  // conversation goes on under the older one (r-search-3's), as he read in
  // his store; no recording of that reload exists.
  reg.define(/^one window whose start registered a new session and whose conversation runs under an older one$/, async (w: U22World) => {
    await openCaptureWorld(w)
    const older = await openWindow(w, 'r-search-3.ndjson')
    const newer = await openWindow(w, 'r-search-4.ndjson')
    fire(w, older, START, PROMPT)
    fire(w, newer, START)
    neitherToldByProcess(w, older.session, newer.session)
    w.u22 = { first: older, second: newer, notes: {} }
  })
  reg.define(/^its agent writes a note$/, async (w: U22World) => { const u = u22Of(w); u.notes['first'] = await writes(w, u.first) })
  reg.define(/^the note is filed under the older session$/, (w: U22World) => {
    const u = u22Of(w)
    const { meta, sessionKey } = rowOf(w, u.notes['first']!)
    expect(meta).toMatchObject({ _cc_session_id: u.first.session, _cc_session_src: 'call', _writer: 'main' })
    expect(sessionKey).toBe(u.first.session)
  })

  // ── a call with no record ──────────────────────────────────────────
  reg.define(/^two sessions of the main checkout are live and a call whose own record was not found$/, async (w: U22World) => {
    const u = await twoWindows(w)
    fire(w, u.second, PROMPT)
    u.withoutRecord = true
  })
  reg.define(/^the agent asks for the status$/, async (w: U22World) => {
    const u = u22Of(w)
    expect(u.withoutRecord).toBe(true)
    u.status = await asksStatus(w, u.first, { record: false })
  })
  reg.define(/^the reply says the session could not be told, and names no session as this one$/, (w: U22World) => {
    const u = u22Of(w)
    const said = JSON.stringify(u.status)
    expect(said).toContain('this session could not be placed: its session id is ambiguous on this machine, so status lists every lane')
    expect((u.status!['scope'] as Record<string, unknown>)['lane']).toBeUndefined()
    expect((u.status!['scope'] as Record<string, unknown>)['caller_record'], 'and why').toBe('no record of this call\'s caller was found')
    for (const s of [u.first.session, u.second.session]) expect(said).not.toContain(s)
  })

  // ── a call id that comes again (D1811) ─────────────────────────────
  // Claude Code's ids do not repeat; a gateway that numbers each
  // conversation's calls may. The /clear is the second recorded session's
  // start: no recording holds a repeated id, so the test sends the first
  // note's request again, its record already used, with the clock past the
  // bound (the server's clock alone; the hooks ran before it).
  reg.define(/^a call id the client used before a \/clear and sends again long after it, with no new record$/, async (w: U22World) => {
    const u = await twoWindows(w)
    u.notes['before'] = await writes(w, u.first)
    expect(rowOf(w, u.notes['before']!).meta['_cc_session_src']).toBe('call')
    fire(w, u.second, PROMPT)
    expect(callRecordPlaces(w.dbPath!).filter(existsSync).flatMap((d) => readdirSync(d)), 'its record was used').toEqual([])
  })
  reg.define(/^the later call writes a note$/, async (w: U22World) => {
    const u = u22Of(w)
    const at = Date.now()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(at + (CALL_SESSION_MAX_AGE_S + 60) * 1000))
      u.notes['later'] = await writes(w, u.first, { record: false, change: (a) => ({ ...a, content: `${String(a['content'])}, again` }) })
    } finally { vi.useRealTimers() }
  })
  reg.define(/^the note is not filed as told by the call's record$/, (w: U22World) => {
    const u = u22Of(w)
    const { meta } = rowOf(w, u.notes['later']!)
    expect(meta['_cc_session_src']).toBe('beacon-ambiguous')
    expect(meta['_cc_session_candidates']).toEqual([u.second.session, u.first.session])
    expect(meta['_writer']).toBeUndefined()
    expect(u.notes['later']!['caller_record']).toBe('the call\'s own record was too old to say which session made it')
  })

  // ── the echo's heal of a guess (D1814) ─────────────────────────────
  reg.define(/^a note filed by a guess under the other window's session$/, async (w: U22World) => {
    const u = await twoWindows(w)
    fire(w, u.second, PROMPT)
    u.notes['first'] = await writes(w, u.first, { record: false })
    const { meta, sessionKey } = rowOf(w, u.notes['first']!)
    expect(meta).toMatchObject({ _cc_session_id: u.second.session, _cc_session_src: 'beacon-ambiguous', _writer_src: 'unregistered' })
    expect(sessionKey).toBe(u.second.session)
  })
  reg.define(/^the note's echo is read$/, async (w: U22World) => { fire(w, u22Of(w).first, NOTE_ECHO); await drainStaging(w) })
  reg.define(/^the note names the session that wrote it and that session's agent as its writer$/, (w: U22World) => {
    const u = u22Of(w)
    const { meta, sessionKey } = rowOf(w, u.notes['first']!)
    expect(meta).toMatchObject({ _cc_session_id: u.first.session, _cc_session_src: 'echo', _cc_session_prev: u.second.session, _writer: 'main', _writer_src: 'echo' })
    expect(sessionKey).toBe(u.first.session)
  })

  reg.define(/^the second window's live bookmark and a bookmark of the first filed by a guess under the second's session$/, async (w: U22World) => {
    const u = await twoWindows(w)
    fire(w, u.second, PROMPT)
    u.notes['second'] = await writes(w, u.second, { change: asBookmark })
    fire(w, u.second, NOTE_ECHO)
    await drainStaging(w)
    expect(rowOf(w, u.notes['second']!).meta).toMatchObject({ _writer_src: 'echo', next_session: true })
    u.notes['first'] = await writes(w, u.first, { record: false, change: asBookmark })
    expect(rowOf(w, u.notes['first']!).meta).toMatchObject({ _cc_session_id: u.second.session, _cc_session_src: 'beacon-ambiguous', next_session: true })
  })
  reg.define(/^the first window's bookmark has its echo read$/, async (w: U22World) => { fire(w, u22Of(w).first, NOTE_ECHO); await drainStaging(w) })
  reg.define(/^each window's bookmark is live in its own session$/, (w: U22World) => {
    const u = u22Of(w)
    for (const [name, win] of [['first', u.first], ['second', u.second]] as const) {
      const { meta, sessionKey } = rowOf(w, u.notes[name]!)
      expect(meta, name).toMatchObject({ next_session: true, _writer: 'main', _writer_src: 'echo', _cc_session_id: win.session })
      expect(meta['superseded_by'], name).toBeUndefined()
      expect(sessionKey, name).toBe(win.session)
    }
  })

  // ── a chapter superseded (design case 6) ───────────────────────────
  reg.define(/^the main checkout's chapter summary and two sessions of it live$/, async (w: U22World) => {
    const u = await twoWindows(w)
    // The second window's recorded chapter summary, written before.
    u.notes['chapter'] = await writes(w, u.second)
    fire(w, u.second, NOTE_ECHO, PROMPT)
    await drainStaging(w)
    expect(rowOf(w, u.notes['chapter']!).meta).toMatchObject({ next_session: true, _writer: 'main' })
  })
  reg.define(/^the first session's agent writes a chapter summary that supersedes it$/, async (w: U22World) => {
    const u = u22Of(w)
    u.notes['first'] = await writes(w, u.first, { change: (a) => ({ ...a, supersedes: [String(u.notes['chapter']!['node_id'])] }) })
  })
  reg.define(/^the earlier one is no longer a live resume pointer$/, async (w: U22World) => {
    const u = u22Of(w)
    expect(u.notes['first']!['superseded']).toEqual([u.notes['chapter']!['node_id']])
    const { meta } = rowOf(w, u.notes['chapter']!)
    expect(meta['next_session']).toBeUndefined()
    expect(meta['superseded_by']).toBe(u.notes['first']!['node_id'])
    // Read back by the status the agent asks for: one live pointer, the new one.
    const pointers = (await asksStatus(w, u.first))['resume_pointers'] as Array<{ node_id: string }>
    expect(pointers.map((p) => p.node_id)).toEqual([u.notes['first']!['node_id']])
  })
}
