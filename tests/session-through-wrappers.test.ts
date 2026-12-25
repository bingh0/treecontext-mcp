/**
 * Whose call it is, through the wrappers install writes (D1810, D1812): the
 * proof that the server and every hook of a window have parents of their own
 * on Windows, and that each call is still told its own session there.
 *
 * Every other test of the suite starts node directly, as its own child, so
 * on the Windows lane the session scenarios ran through a process tree
 * Windows never has. Here three windows of Claude Code (standins.ts
 * `startClientWindow`) work on one project at once, each with the server its
 * installed entry names, started through the launcher, and each hook event
 * run through the installed command, the client's shell and the wrapper
 * script: `.cmd` on Windows.
 *
 * The windows are three recorded sessions of Claude Code 2.1.332 (live-caller,
 * r-search-3's first and its second), their events and their MCP messages
 * (`*.mcp-requests.jsonl`: the handshake and each tools/call with its
 * `_meta` id) sent as recorded. Two things are the test's: which window's
 * event comes next (another window is always the one prompted last), and the
 * `supersedes` of the last chapter summary, an id of this store no recording
 * can hold. The one status call is sidecall-auto's PreToolUse (line 8) under
 * window B's session, its request that event's own tool, input and id: no
 * request log holds one.
 *
 * The world runs as install wrote it on every system, and on Linux and macOS
 * once more with a shell left between the client and all it starts, the tree
 * Windows has. The control reads who the parents were from the files the
 * hooks and the servers left: without it the test could pass for the wrong
 * reason.
 *
 * It does not show that Claude Code on Windows sends the call's id or runs
 * PreToolUse before the call there: the recordings are Linux's.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureSandbox, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, startClientWindow, RECORDED_HOOK_EVENTS, type ClientWindow } from './journal/standins.js'
import { placeBuiltPackage } from './helpers/built-package.js'
import { markClaudeCodeInstalled } from './helpers/home.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { sessionsDir } from '../src/session-beacon.js'
import { CALL_RECORDS_DIR } from '../src/hooks/call-record.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const V = '2.1.332'
type Message = { id?: number | string; method: string; params?: { name?: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> } }
const messagesOf = (file: string): Message[] => readFileSync(join(RECORDED_HOOK_EVENTS, V, file.replace(/\.ndjson$/, '.mcp-requests.jsonl')), 'utf8').trim().split('\n')
  .map((l) => (JSON.parse(l) as { request: Message }).request)

const WIN32 = process.platform === 'win32'
/** The three trees: what install wrote, and (POSIX) with a passing shell. */
const TREES = WIN32
  ? [{ tree: 'as install wrote it (.cmd)', passingShell: false, told: 'call' }]
  : [{ tree: 'as install wrote it (exec)', passingShell: false, told: 'pid' }, { tree: 'with a shell of its own above every process, as on Windows', passingShell: true, told: 'call' }]

class Win {
  readonly events: Array<Record<string, unknown>>
  readonly messages: Message[]
  readonly session: string
  readonly replies: Record<string, string> = {}
  /** What each call answered, by the line of its PreToolUse. */
  readonly said = new Map<number, Record<string, unknown>>()
  private rpc = 1000
  constructor(readonly w: CaptureWorld, readonly client: ClientWindow, file: string, first: number) {
    this.events = recordedSession(V, file)
    this.messages = messagesOf(file)
    this.session = String(this.events[first]!['session_id'])
  }
  async handshake(): Promise<void> {
    for (const m of this.messages.slice(0, this.messages.findIndex((x) => x.method === 'tools/call'))) await this.client.send(m as unknown as Record<string, unknown>)
  }
  async fire(...lines: number[]): Promise<string[]> {
    for (const l of lines) expect(this.events[l]!['session_id'], `line ${l}`).toBe(this.session)
    return this.client.fire(this.events, lines, { insertReplies: this.replies })
  }
  /** A tools/call, its JSON-RPC id this connection's next. */
  async request(params: Message['params'], line: number, id: string): Promise<Record<string, unknown>> {
    const r = await this.client.send({ jsonrpc: '2.0', id: ++this.rpc, method: 'tools/call', params })
    const text = ((r!['result'] as { content: Array<{ text: string }> } | undefined)?.content ?? [])[0]?.text
    expect(text, JSON.stringify(r)).toBeDefined()
    this.replies[id] = text!
    const said = JSON.parse(text!) as Record<string, unknown>
    this.said.set(line, said)
    return said
  }
  /** The call whose PreToolUse is at `line`: the hook, the record it left,
   *  then the client's own request, which takes the record. */
  async call(line: number, change: (a: Record<string, unknown>) => Record<string, unknown> = (a) => a): Promise<Record<string, unknown>> {
    const pre = this.events[line]!
    const id = String(pre['tool_use_id'])
    const req = this.messages.find((m) => m.method === 'tools/call' && m.params!._meta!['claudecode/toolUseId'] === id)
    expect(req, `no recorded request for line ${line}`).toBeDefined()
    expect((await this.fire(line)).map((s) => s.trim()), 'the call-record hook decides nothing').toEqual(['{}'])
    const file = join(dirname(this.w.dbPath!), CALL_RECORDS_DIR, `${id}.json`)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ session_id: this.session, agent_id: pre['agent_id'] ?? null, tool_use_id: id })
    const said = await this.request({ ...req!.params, arguments: change(req!.params!.arguments!) }, line, id)
    expect(existsSync(file), 'the call took its record').toBe(false)
    return said
  }
}

interface Row { meta: Record<string, unknown>; key: string }
function rowOf(w: CaptureWorld, reply: Record<string, unknown>): Row {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const r = db.prepare('SELECT metadata_json AS m, session_key AS k FROM nodes WHERE node_id = ?').get(String(reply['node_id'])) as { m: string; k: string } | undefined
    expect(r, JSON.stringify(reply)).toBeDefined()
    return { meta: JSON.parse(r!.m) as Record<string, unknown>, key: r!.k }
  } finally { db.close() }
}
/** The row once a server's own drain has read its call's echo. */
async function settled(w: CaptureWorld, reply: Record<string, unknown>): Promise<Row> {
  const until = Date.now() + 60_000
  for (;;) {
    const r = rowOf(w, reply)
    if (r.meta['_writer_src'] === 'echo') return r
    if (Date.now() > until) throw new Error(`the echo was not read within 60 s: ${JSON.stringify(r.meta)}`)
    await new Promise((x) => setTimeout(x, 200))
  }
}

/** Who the parents were: of each hook that left a session marker, and of
 *  each server, which names its own in its namespace file. */
function parentsSeen(w: CaptureWorld): { hooks: number[]; servers: number[] } {
  const names = readdirSync(sessionsDir(w.dbPath!))
  const of = (re: RegExp): number[] => names.flatMap((n) => { const m = re.exec(n); return m ? [Number(m[1])] : [] })
  return { hooks: of(/^pid-(\d+)\.json$/), servers: of(/^pid-(\d+)\.ns\.json$/) }
}

describe('three windows on one project, through the installed launcher and hook wrappers', () => {
  it.each(TREES)('$tree: each call is told its own session, and the parents are what that tree makes them', async ({ passingShell, told }) => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    openCaptureSandbox(w)
    markClaudeCodeInstalled(w.home!)
    mkdirSync(join(w.home!, '.claude'), { recursive: true })
    const install = spawnCli(['install', '--agent', 'claude', '--yes'], { home: w.home!, cwd: w.proj! })
    expect(install.status, install.out).toBe(0)
    w.defer(placeBuiltPackage(w.home!))
    const open = async (file: string, first: number): Promise<Win> => {
      const win = new Win(w, startClientWindow(w, { passingShell }), file, first)
      await win.handshake()
      return win
    }
    const a = await open('live-caller.ndjson', 0)
    const b = await open('r-search-3.ndjson', 0)
    const c = await open('r-search-3.ndjson', 96)
    expect(new Set([a.session, b.session, c.session]).size).toBe(3)

    await b.fire(0, 2)
    await c.fire(96)
    await a.fire(0, 2) // A is prompted last
    // The control.
    const seen = parentsSeen(w)
    const windows = [a, b, c].map((x) => x.client.pid).sort((x, y) => x - y)
    expect(seen.servers, 'each server named its parent').toHaveLength(3)
    if (told === 'pid') {
      expect(seen.hooks.sort((x, y) => x - y), 'the hooks\' parent is their window').toEqual(windows)
      expect(seen.servers.sort((x, y) => x - y), 'and so is the server\'s').toEqual(windows)
    } else {
      expect(seen.hooks.length, 'a parent of its own for each hook run').toBeGreaterThanOrEqual(3)
      expect(seen.hooks.filter((p) => seen.servers.includes(p)), 'no hook shares its server\'s parent').toEqual([])
      expect([...seen.hooks, ...seen.servers].filter((p) => windows.includes(p)), 'and neither is the window\'s own child').toEqual([])
    }

    // B's chapter summary, A prompted last; B's status.
    const plan = await b.call(6)
    const before = rowOf(w, plan)
    expect(plan).toMatchObject({ writer: 'main', writer_src: 'call' })
    expect(before).toMatchObject({ key: b.session, meta: { _cc_session_id: b.session, _cc_session_src: told, _writer: 'main', _writer_src: 'call' } })
    const others = recordedSession(V, 'sidecall-auto.ndjson')
    const ask = others[8]!
    expect(ask['tool_name']).toBe('mcp__treecontext__treecontext_status')
    await b.client.fire(others, [8], { sessionId: b.session })
    const status = await b.request({ name: 'treecontext_status', arguments: ask['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': String(ask['tool_use_id']) } }, -1, 'status')
    expect(status['scope']).toMatchObject({ lane: 'main' })
    expect(status['resume_pointers']).toMatchObject([{ node_id: plan['node_id'], lane: 'main' }])

    // A's workflow: two subagents' notes and the main agent's search, B prompted last.
    await a.fire(4, 5, 8)
    await b.fire(7, 12)
    const notes = [[12, 13], [17, 18]] as const
    for (const [pre, post] of notes) {
      const agent = String(a.events[pre]!['agent_id'])
      const said = await a.call(pre)
      expect(said).toMatchObject({ writer: `workflow-subagent@${agent}`, writer_src: 'call' })
      expect(rowOf(w, said)).toMatchObject({ key: a.session, meta: { _cc_session_src: told, _writer_agent_id: agent } })
      await a.fire(post)
    }
    expect((await a.call(22))['scope']).toMatchObject({ lane: 'main' })
    for (const line of [32, 37]) {
      const said = await a.call(line)
      expect(said['scope']).toMatchObject({ writer: `workflow-subagent@${String(a.events[line]!['agent_id'])}` })
      expect((said['results'] as unknown[]).length, `line ${line} finds its own note`).toBe(1)
    }

    // C's chapter summary supersedes B's, A prompted last.
    await c.fire(98)
    await a.fire(53)
    const next = await c.call(102, (args) => ({ ...args, supersedes: [String(plan['node_id'])] }))
    expect(next).toMatchObject({ writer: 'main', writer_src: 'call', superseded: [plan['node_id']] })
    expect(rowOf(w, next).key).toBe(c.session)
    expect(rowOf(w, plan).meta).toMatchObject({ superseded_by: next['node_id'] })
    await c.fire(103)

    // The echoes, read by the servers' own drain, confirm every one.
    for (const [win, line] of [[b, 6], [a, 12], [a, 17], [c, 102]] as const) {
      const r = await settled(w, win.said.get(line)!)
      expect(r.key).toBe(win.session)
      expect(r.meta['_cc_session_prev']).toBeUndefined()
      expect(r.meta['_writer_stamped']).toBeUndefined()
    }
    for (const x of [a, b, c]) await x.client.end()
  }, 400_000)
})
