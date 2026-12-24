/**
 * The call's own record names the session where nothing exact does (D1810 to
 * D1814, ending D598's deferral; what a moved note says beside its session,
 * D1822), below the recorded scenarios of
 * journal-session-echo.feature: the cases of the design's probe and of its
 * attack (X1 to X7), each with the world a server on Windows has: two
 * sessions' markers live in its directory and none under its own parent's
 * number.
 *
 * The record is this build's own file (hooks/call-record.ts writes it from
 * the client's PreToolUse payload); a record is made here with
 * writeCallRecord from its fields, as the hook makes it, and the echo is
 * staged as the PostToolUse hook stages it, then read by the real drain. The
 * markers are written as the prompt hook writes them, at the ages a case
 * needs. The registry is written with its own functions, as the charter's
 * lower tier does.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { createServer, CALL_RECORD_WHY, CALL_SESSION_MAX_AGE_S } from '../src/server/server.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { registerSelf, registerSubagent, SESSION_LINK_PREFIX, type GitSelf } from '../src/persistence/session-registry.js'
import { recordForkLink } from '../src/persistence/fork-links.js'
import { readFindings } from '../src/field-check.js'
import { sessionsDir } from '../src/session-beacon.js'
import { writeCallRecord } from '../src/hooks/call-record.js'
import { parseToolResult } from './helpers/mcp-result.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const FEATURE: GitSelf = { ...MAIN, branch: 'feature' }
const WT: GitSelf = { ...MAIN, worktree: 'wt', branch: 'wt', cwd: '/repo-wt', toplevel: '/repo-wt' }
/** The number the server would look for its marker under. */
const SERVER_PARENT = 999

type Reply = Record<string, unknown>
type Meta = Record<string, unknown>
interface Who { session: string; agent?: [id: string, type: string]; at?: number; tool?: string; id?: string }

let dir: string
let dbPath: string
let store: FlatStore
let raw: DatabaseSync
let closers: Array<() => Promise<void>>
let callN = 0
const nowS = (): number => Date.now() / 1000

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-told-by-call-'))
  dbPath = join(dir, 'store', 'treecontext.db')
  mkdirSync(sessionsDir(dbPath), { recursive: true })
  store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true, retentionInterval: 1_000_000 })
  raw = new DatabaseSync(dbPath)
  closers = []
})
afterEach(async () => {
  for (const c of closers.reverse()) await c()
  raw.close()
  await store.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A session's marker, as a hook under the process `pid` left it `ago` seconds ago. */
function marker(pid: number, session: string, ago: number): void {
  writeFileSync(join(sessionsDir(dbPath), `pid-${pid}.json`), JSON.stringify({ cc_session_id: session, cwd: '/repo', started_at: nowS() - 3600, last_seen: nowS() - ago }))
}
/** Two windows of the main checkout, A and B, B prompted last. */
function twoWindows(): void {
  for (const s of ['A', 'B']) registerSelf(raw, s, MAIN, nowS() - 3600)
  marker(101, 'A', 60)
  marker(102, 'B', 5)
}
/** The server the client starts, on Windows unless told. */
async function serverOf(o: { platform?: NodeJS.Platform; clientName?: string } = {}): Promise<Client> {
  const server = createServer(store, {
    claudePid: SERVER_PARENT, claudeCwd: '/repo', clientPlatform: o.platform ?? 'win32', projectDir: dir,
    info: { storePath: dbPath }, claudeSettingsPath: join(dir, 'no-settings.json'),
  })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: o.clientName ?? 'claude-code', version: '0' })
  await server.connect(st)
  await c.connect(ct)
  closers.push(async () => { await c.close(); await server.close() })
  return c
}
/** The record the PreToolUse hook leaves for a call, and the call's id. */
function record(who: Who, tool: string): string {
  const callId = who.id ?? `toolu_told${++callN}`
  expect(writeCallRecord(dbPath, {
    sessionId: who.session, agentId: who.agent?.[0] ?? null, agentType: who.agent?.[1] ?? null,
    toolName: `mcp__treecontext__${who.tool ?? tool}`, callId, at: who.at ?? nowS(),
  })).toBe(true)
  return callId
}
/** One call: `who` null is a call whose hook left no record. */
async function call(c: Client, who: Who | null, tool: string, args: Record<string, unknown> = {}): Promise<Reply> {
  const id = who === null ? `toolu_told${++callN}` : record(who, tool)
  return parseToolResult(await c.callTool({ name: tool, arguments: args, _meta: { 'claudecode/toolUseId': id } }))
}
const insert = (c: Client, who: Who | null, content: string, more: Record<string, unknown> = {}): Promise<Reply> => call(c, who, 'treecontext_insert', { content, ...more })
/** The call's PostToolUse, as the hook stages it, and a drain tick. */
async function echo(reply: Reply, session: string, agent?: [string, string]): Promise<void> {
  const text = JSON.stringify([{ type: 'text', text: JSON.stringify(reply, null, 2) }])
  store.store.insertStaging({
    sessionId: session, role: 'assistant', toolName: 'mcp__treecontext__treecontext_insert', timestamp: nowS(), priority: 3,
    content: `Tool: mcp__treecontext__treecontext_insert\nInput:\n{"content":"x"}\nOutput:\n${text}`,
    ...(agent ? { agentId: agent[0], agentType: agent[1] } : {}),
  } as Parameters<FlatStore['store']['insertStaging']>[0])
  await new IngestionLoop(store, { batchSize: 50 }).ingestBatch()
}
const idOf = (r: Reply): string => String(r['node_id'])
function rowOf(r: Reply): { meta: Meta; key: string } {
  const x = raw.prepare('SELECT metadata_json AS m, session_key AS k FROM nodes WHERE node_id = ?').get(idOf(r)) as { m: string; k: string }
  return { meta: JSON.parse(x.m) as Meta, key: x.k }
}
const finding = (id: string): ReturnType<typeof readFindings>[number] | null => readFindings(raw as never).find((f) => f.id === id) ?? null
const bookmark = { metadata: { kind: 'bookmark' } }
const chapter = { metadata: { next_session: true } }

describe('who the record names, for the one call (D1810)', () => {
  it('two windows, B prompted last: each of A\'s calls is A\'s, the status, the search, the note and its writer, before any echo', async () => {
    twoWindows()
    const c = await serverOf()
    expect((await call(c, { session: 'A' }, 'treecontext_status'))['scope']).toMatchObject({ lane: 'main' })
    expect((await call(c, { session: 'A' }, 'treecontext_query', { query: 'anything' }))['scope']).toMatchObject({ lane: 'main' })
    const r = await insert(c, { session: 'A' }, 'a note of A')
    expect(r).toMatchObject({ writer: 'main', writer_src: 'call' })
    const { meta, key } = rowOf(r)
    expect(meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'call', _writer: 'main', _writer_src: 'call' })
    expect(meta['_cc_session_candidates']).toBeUndefined()
    expect(key).toBe('A')
    // Its echo confirms it: the same session, the same writer, nothing displaced.
    await echo(r, 'A')
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'echo', _writer: 'main', _writer_src: 'echo' })
    expect(rowOf(r).meta['_cc_session_prev']).toBeUndefined()
    expect(finding('call-echo')).toBeNull()
  })

  it('a subagent\'s call is told its session and its agent from the one record', async () => {
    twoWindows()
    registerSubagent(raw, 'A', 'a1', 'tester', MAIN, nowS() - 30)
    const r = await insert(await serverOf(), { session: 'A', agent: ['a1', 'tester'] }, 'a note of a subagent')
    expect(r).toMatchObject({ writer: 'tester', writer_src: 'call' })
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'tester', _writer_agent_id: 'a1' })
  })

  it('only B\'s marker is recent (A in one long turn): A\'s call is A\'s, where the one marker would be taken as sure', async () => {
    twoWindows()
    marker(101, 'A', 20 * 60)
    const c = await serverOf()
    expect(rowOf(await insert(c, { session: 'A' }, 'told by the record')).meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'call' })
    expect(rowOf(await insert(c, null, 'told by the one marker')).meta).toMatchObject({ _cc_session_id: 'B', _cc_session_src: 'beacon-unanimous' })
  })

  it('no marker is recent: the record names the session, where the server would know none', async () => {
    registerSelf(raw, 'A', MAIN, nowS() - 3600)
    const c = await serverOf()
    expect(rowOf(await insert(c, { session: 'A' }, 'after an hour of silence')).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'main' })
  })

  it('a record of a session nothing registered: said to be placed by no hook, never another session\'s', async () => {
    twoWindows()
    const c = await serverOf()
    const scope = (await call(c, { session: 'Z' }, 'treecontext_status'))['scope'] as Record<string, unknown>
    expect(scope['unplaced']).toBe('this session could not be placed: no session-start hook registered it in a checkout, so status lists every lane')
    const r = await insert(c, { session: 'Z' }, 'a note of a session nothing registered')
    expect(r['writer_src']).toBe('unregistered')
    expect(String(r['writer_note'])).toMatch(/^No session-start hook placed this session in a checkout/)
    expect(rowOf(r).key).toBe('Z')
  })

  it('X7: sixty calls at once on one connection, records alternating A and B: none is answered for another\'s session', async () => {
    twoWindows()
    const c = await serverOf()
    const said = await Promise.all(Array.from({ length: 60 }, async (_, i) => {
      const who = i % 2 === 0 ? 'A' : 'B'
      return [who, rowOf(await insert(c, { session: who }, `note ${i}`)).meta['_cc_session_id']]
    }))
    expect(said).toHaveLength(60)
    expect(said.filter(([who, got]) => who !== got)).toEqual([])
  })

  it('the record is never remembered: the next call with none is a guess again', async () => {
    twoWindows()
    const c = await serverOf()
    await insert(c, { session: 'A' }, 'told')
    expect(rowOf(await insert(c, null, 'not told')).meta).toMatchObject({ _cc_session_id: 'B', _cc_session_src: 'beacon-ambiguous' })
  })

  it('a record of another tool than the one served names nothing', async () => {
    twoWindows()
    const r = await insert(await serverOf(), { session: 'A', tool: 'treecontext_query' }, 'a note under a search\'s record')
    expect(rowOf(r).meta['_cc_session_src']).toBe('beacon-ambiguous')
    expect(r['caller_record']).toBe(CALL_RECORD_WHY.otherTool)
  })

  it('an exact rung comes first: the client\'s process on Linux, whose marker names A, keeps the call from a record naming B', async () => {
    twoWindows()
    marker(SERVER_PARENT, 'A', 5)
    const r = await insert(await serverOf({ platform: 'linux' }), { session: 'B' }, 'told by the process')
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'pid' })
  })

  it('the import records the call\'s session as its importer', async () => {
    twoWindows()
    const note = await store.insert('a note to hand over', { metadata: {} })
    const file = store.exportJson({ nodeId: note.nodeId })
    const r = await call(await serverOf(), { session: 'A' }, 'treecontext_import', { data: file.replaceAll(note.nodeId, 'f'.repeat(note.nodeId.length)), label: 'plan.json' })
    expect(r['landed'], JSON.stringify(r)).toBe(1)
    const importers = raw.prepare("SELECT json_extract(metadata_json, '$._handoff_importer') AS i FROM nodes WHERE json_extract(metadata_json, '$._handoff_file') = 'plan.json'").all() as Array<{ i: string }>
    expect(importers).toEqual([{ i: 'A' }])
  })
})

describe('on Windows a marker under the server\'s own parent number is a stranger\'s (D1812)', () => {
  it('a dead hook\'s number, given out again to the server\'s shell, names nobody; the call is its record\'s, and its echo is not kept out', async () => {
    twoWindows()
    marker(SERVER_PARENT, 'STRANGER', 60 * 60)
    const c = await serverOf()
    expect(rowOf(await insert(c, { session: 'A' }, 'told')).meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'call' })
    const guessed = await insert(c, null, 'not told')
    expect(rowOf(guessed).meta).toMatchObject({ _cc_session_src: 'beacon-ambiguous' })
    await echo(guessed, 'A')
    expect(rowOf(guessed).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'main', _writer_src: 'echo' })
  })
})

describe('the age of a record that names a session (D1811)', () => {
  it('X4: one id sent again after a /clear with no new record is not answered with the session before it', async () => {
    twoWindows()
    const c = await serverOf()
    const old = nowS() - CALL_SESSION_MAX_AGE_S - 5
    // The record as it was read when it was fresh, now past the bound: read
    // from its file, and read again from the records used.
    const first = await insert(c, { session: 'A', id: 'call_0', at: old }, 'one')
    expect(rowOf(first).meta['_cc_session_src']).toBe('beacon-ambiguous')
    expect(first['caller_record']).toBe(CALL_RECORD_WHY.stale)
    const again = parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content: 'two' }, _meta: { 'claudecode/toolUseId': 'call_0' } })) as Reply
    expect(rowOf(again).meta['_cc_session_src']).toBe('beacon-ambiguous')
    expect(again['caller_record']).toBe(CALL_RECORD_WHY.stale)
  })

  it('inside the bound a retried call is still its record\'s, and a record from a clock ahead by more than the bound is not', async () => {
    twoWindows()
    const c = await serverOf()
    await insert(c, { session: 'A', id: 'call_1', at: nowS() - CALL_SESSION_MAX_AGE_S + 30 }, 'one')
    const again = parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: { content: 'two' }, _meta: { 'claudecode/toolUseId': 'call_1' } })) as Reply
    expect(rowOf(again).meta).toMatchObject({ _cc_session_id: 'A', _cc_session_src: 'call' })
    expect(rowOf(await insert(c, { session: 'A', at: nowS() + CALL_SESSION_MAX_AGE_S + 30 }, 'ahead')).meta['_cc_session_src']).toBe('beacon-ambiguous')
  })

  it('an old record still names the agent of a session the server knows exactly (D1240, unchanged)', async () => {
    twoWindows()
    marker(SERVER_PARENT, 'A', 5)
    registerSubagent(raw, 'A', 'a1', 'tester', MAIN, nowS() - 600)
    const r = await insert(await serverOf({ platform: 'linux' }), { session: 'A', agent: ['a1', 'tester'], at: nowS() - 3600 }, 'after a long permission prompt')
    expect(r).toMatchObject({ writer: 'tester', writer_src: 'call' })
  })
})

describe('what the echo puts right (D1814): the session first, then the writer', () => {
  it('X1: A\'s bookmark guessed into B\'s session leaves B\'s live bookmark alone, and is A\'s after its echo', async () => {
    twoWindows()
    const c = await serverOf()
    const b = await insert(c, { session: 'B' }, 'B: where I am', bookmark)
    await echo(b, 'B')
    const a = await insert(c, null, 'A: where I am', bookmark)
    expect(rowOf(a).meta).toMatchObject({ _cc_session_id: 'B', _writer_src: 'unregistered' })
    await echo(a, 'A')
    expect(rowOf(a)).toMatchObject({ key: 'A', meta: { _cc_session_id: 'A', _writer: 'main', _writer_src: 'echo', next_session: true } })
    expect(rowOf(b).meta['next_session'], 'B\'s bookmark is still live').toBe(true)
    expect(rowOf(b).meta['superseded_by']).toBeUndefined()
  })

  it('X2: a newer bookmark of B\'s, settled before A\'s echo drains, does not retire A\'s', async () => {
    twoWindows()
    const c = await serverOf()
    const a = await insert(c, null, 'A: where I am', bookmark)
    const b = await insert(c, { session: 'B' }, 'B: where I am', bookmark)
    await echo(b, 'B')
    await echo(a, 'A')
    for (const r of [a, b]) {
      expect(rowOf(r).meta['next_session']).toBe(true)
      expect(rowOf(r).meta['superseded_by']).toBeUndefined()
    }
    expect([rowOf(a).key, rowOf(b).key]).toEqual(['A', 'B'])
  })

  it('X6: a worktree\'s chapter guessed into the main checkout\'s session never retires main\'s', async () => {
    registerSelf(raw, 'A', WT, nowS() - 3600)
    registerSelf(raw, 'B', MAIN, nowS() - 3600)
    marker(101, 'A', 60)
    marker(102, 'B', 5)
    const c = await serverOf()
    const main = await insert(c, { session: 'B' }, 'main\'s chapter', chapter)
    await echo(main, 'B')
    const wt = await insert(c, null, 'the worktree\'s chapter', { ...chapter, supersedes: [idOf(main)] })
    await echo(wt, 'A')
    expect(rowOf(wt).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'worktree:wt', next_session: true })
    expect(rowOf(main).meta['next_session']).toBe(true)
    expect(rowOf(main).meta['superseded_by']).toBeUndefined()
  })

  it.each([['no session_id', {}], ['a session_id of its own', { session_id: 'A' }]])('a worktree\'s chapter filed as sure under the main checkout\'s session retired main\'s at the insert: its echo puts main\'s back (%s named)', async (_, named) => {
    registerSelf(raw, 'A', WT, nowS() - 3600)
    registerSelf(raw, 'B', MAIN, nowS() - 3600)
    marker(102, 'B', 5)
    const c = await serverOf()
    const main = await insert(c, { session: 'B' }, 'main\'s chapter', chapter)
    await echo(main, 'B')
    const wt = await insert(c, null, 'the worktree\'s chapter', { metadata: { ...chapter.metadata, ...named }, supersedes: [idOf(main)] })
    expect(rowOf(wt).key, 'filed under the one recent window').toBe('B')
    expect(rowOf(main).meta['superseded_by'], 'retired under the wrong session').toBe(idOf(wt))
    await echo(wt, 'A')
    expect(rowOf(wt).key).toBe('A')
    expect(rowOf(wt).meta).toMatchObject({ _writer: 'worktree:wt', _writer_heal_reverted: [idOf(main)], refs: [idOf(main)] })
    expect(rowOf(main).meta['next_session']).toBe(true)
    expect(rowOf(main).meta['superseded_by']).toBeUndefined()
    // A replayed echo changes nothing.
    const before = [rowOf(wt), rowOf(main)]
    await echo(wt, 'A')
    expect([rowOf(wt), rowOf(main)]).toEqual(before)
  })

  it('a stated limit (README, "Windows and sessions"): a bookmark filed as sure under the one recent window\'s session has retired that window\'s, and its echo does not undo it', async () => {
    twoWindows()
    marker(101, 'A', 20 * 60)
    const c = await serverOf()
    const b = await insert(c, { session: 'B' }, 'B: where I am', bookmark)
    await echo(b, 'B')
    const a = await insert(c, null, 'A: where I am', bookmark)
    expect(rowOf(b).meta['superseded_by']).toBe(idOf(a))
    await echo(a, 'A')
    expect(rowOf(a)).toMatchObject({ key: 'A', meta: { _writer: 'main', next_session: true } })
    expect(rowOf(b).meta['superseded_by']).toBe(idOf(a))
  })

  it('a chapter of the same checkout, guessed, retires the earlier one at its echo', async () => {
    twoWindows()
    const c = await serverOf()
    const earlier = await insert(c, { session: 'B' }, 'the earlier chapter', chapter)
    await echo(earlier, 'B')
    const later = await insert(c, null, 'the later chapter', { ...chapter, supersedes: [idOf(earlier)] })
    expect(rowOf(earlier).meta['next_session']).toBe(true)
    await echo(later, 'A')
    expect(rowOf(earlier).meta['superseded_by']).toBe(idOf(later))
  })

  it('a session_id the note named: kept as the claim it was, the row moved to its own session with its echo', async () => {
    twoWindows()
    const c = await serverOf()
    const right = await insert(c, null, 'names its own session', { metadata: { session_id: 'A' } })
    expect(right).toMatchObject({ session_id_ignored: 'A' })
    expect(String(right['session_id_note'])).toMatch(/^Several sessions were live in this directory/)
    expect(rowOf(right)).toMatchObject({ key: 'B', meta: { claimed_session_id: 'A' } })
    const wrong = await insert(c, null, 'names the window it was guessed into', { metadata: { session_id: 'B' } })
    for (const r of [right, wrong]) {
      await echo(r, 'A')
      expect(rowOf(r)).toMatchObject({ key: 'A', meta: { session_id: 'A', _cc_session_id: 'A', _writer: 'main', _writer_src: 'echo' } })
    }
    expect(rowOf(right).meta['claimed_session_id'], 'it was right').toBeUndefined()
    expect(rowOf(wrong).meta['claimed_session_id'], 'it was not').toBe('B')
  })

  it('the status and the search of a guess say why, and only of a guess', async () => {
    twoWindows()
    const c = await serverOf()
    const scopeOf = (r: Reply): unknown => r['scope']
    const said = 'this session could not be placed: its session id is ambiguous on this machine, so '
    const old = nowS() - CALL_SESSION_MAX_AGE_S - 5
    const search = { query: 'anything' }
    for (const [who, why] of [
      [null, CALL_RECORD_WHY.noRecord],
      [{ session: 'A', at: old }, CALL_RECORD_WHY.stale],
      [{ session: 'A', tool: 'treecontext_insert' }, CALL_RECORD_WHY.otherTool],
    ] as const) {
      expect(scopeOf(await call(c, who, 'treecontext_status'))).toMatchObject({ unplaced: `${said}status lists every lane`, caller_record: why })
      expect(scopeOf(await call(c, who, 'treecontext_query', search))).toMatchObject({ unplaced: `${said}the search covers the whole store`, caller_record: why })
    }
    // A client that sends no id for its call, as Codex CLI does.
    for (const [name, args] of [['treecontext_status', {}], ['treecontext_query', search]] as const) {
      expect(scopeOf(parseToolResult(await c.callTool({ name, arguments: args })) as Reply)).toMatchObject({ caller_record: CALL_RECORD_WHY.noId })
    }
    // Told by its record, placed or not, there is nothing to explain.
    for (const session of ['A', 'Z']) {
      expect(scopeOf(await call(c, { session }, 'treecontext_status'))).not.toHaveProperty('caller_record')
      expect(scopeOf(await call(c, { session }, 'treecontext_query', search))).not.toHaveProperty('caller_record')
    }
  })

  it('the reply of a guess says why, in words that are true', async () => {
    twoWindows()
    const r = await insert(await serverOf(), null, 'a guess')
    expect(r).toMatchObject({ writer: null, writer_src: 'unregistered', caller_record: CALL_RECORD_WHY.noRecord })
    expect(String(r['writer_note'])).toMatch(/^Several sessions were live in this directory and nothing named the one that made this call.*filed under the session last seen here \("B"\) as a guess\. The call's own echo corrects both/)
  })
})

describe('a record that named the wrong session: the echo wins, and the sign is raised (D1813)', () => {
  it('X3: B\'s record written over A\'s under one id: the echo corrects the session, and the two main agents do not agree', async () => {
    twoWindows()
    const c = await serverOf()
    record({ session: 'A', id: 'call_0' }, 'treecontext_insert')
    const r = await insert(c, { session: 'B', id: 'call_0' }, 'A\'s chapter', chapter)
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'B', _cc_session_src: 'call' })
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _cc_session_id: 'A', _cc_session_prev: 'B', _writer: 'main', _writer_src: 'echo' } })
    expect(finding('call-echo')).toMatchObject({ id: 'call-echo' })
  })

  it('X5: the echo of a subagent of A corrects the writer too', async () => {
    twoWindows()
    registerSubagent(raw, 'A', 'a1', 'tester', MAIN, nowS() - 30)
    const r = await insert(await serverOf(), { session: 'B' }, 'a subagent\'s note')
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'B', _writer: 'main', _writer_src: 'call' })
    await echo(r, 'A', ['a1', 'tester'])
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'tester', _writer_agent_id: 'a1', _writer_src: 'echo', _writer_stamped: { writer: 'main', src: 'call' } })
    expect(finding('call-echo')).toMatchObject({ id: 'call-echo' })
  })

  it('a caller\'s copy of the store\'s own session keys (an exported entry\'s metadata on a new note) is dropped: no displaced session, no sign, no undoing', async () => {
    registerSelf(raw, 'A', MAIN, nowS() - 3600)
    registerSelf(raw, 'B', WT, nowS() - 3600)
    marker(SERVER_PARENT, 'A', 5)
    const c = await serverOf({ platform: 'linux' })
    const copied = { _cc_session_prev: 'B', _cc_session_echo_asserts: ['B'], _cc_session_ambiguous: true, _cc_session_candidates: ['A', 'B'] }
    const r = await insert(c, { session: 'A' }, 'a chapter with copied metadata', { metadata: { topic: 'x', next_session: true, ...copied } })
    expect(rowOf(r).meta).toMatchObject({ topic: 'x', _cc_session_id: 'A', _cc_session_src: 'pid', _writer_src: 'call' })
    for (const k of Object.keys(copied)) expect(rowOf(r).meta, k).not.toHaveProperty(k)
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _writer: 'main', _writer_src: 'echo' } })
    expect(rowOf(r).meta['_writer_heal_note']).toBeUndefined()
    expect(finding('call-echo')).toBeNull()
  })

  it('one conversation under two ids is no sign: a /clear or a /branch while the call ran', async () => {
    twoWindows()
    for (const s of ['A2', 'A3']) registerSelf(raw, s, MAIN, nowS() - 10)
    raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`${SESSION_LINK_PREFIX}A2`, JSON.stringify('A'))
    recordForkLink(raw as never, 'A3', { origin: 'A', kind: 'branch', sign: 'test', at: nowS() - 10, start: 'seen' })
    const c = await serverOf()
    for (const s of ['A2', 'A3']) {
      const r = await insert(c, { session: 'A' }, `a call that ran into ${s}`)
      await echo(r, s)
      expect(rowOf(r).key).toBe(s)
      expect(finding('call-echo'), s).toBeNull()
    }
  })
})

describe('the sign that a client sends no id, with several sessions live (D1813)', () => {
  const noId = async (c: Client): Promise<unknown> => c.callTool({ name: 'treecontext_status', arguments: {} })
  it('Claude Code: a call with no id while a live session\'s record waits raises it, as it does where the session is known', async () => {
    twoWindows()
    const c = await serverOf()
    await noId(c)
    expect(finding('call-id')).toBeNull()
    const id = record({ session: 'A' }, 'treecontext_status')
    await noId(c)
    expect(finding('call-id')).toMatchObject({ id: 'call-id', task: id })
  })

  it('another client in the same directory never sends one: a window\'s record in flight beside its call is no sign', async () => {
    twoWindows()
    record({ session: 'A' }, 'treecontext_status')
    await noId(await serverOf({ clientName: 'codex-mcp-client' }))
    expect(finding('call-id')).toBeNull()
  })
})

describe('what a note moved out of another window\'s session says beside its session (D1822)', () => {
  /** B is the one window seen in the last 15 minutes, so a call of A's with no record is filed as B's, as sure. */
  function onlyB(a: GitSelf | null, b: GitSelf): void {
    if (a !== null) registerSelf(raw, 'A', a, nowS() - 3600)
    registerSelf(raw, 'B', b, nowS() - 3600)
    marker(102, 'B', 5)
  }
  const place = (m: Meta): Meta => ({ worktree: m['_worktree'], branch: m['_branch'] })

  it.each([
    ['A in main, B in a worktree', MAIN, WT, 'main'],
    ['both in main, on two branches', FEATURE, MAIN, 'main'],
    ['A in a worktree, B in main', WT, MAIN, 'worktree:wt'],
  ])('its checkout and its branch are its own session\'s, not the other\'s: %s', async (_, a, b, writer) => {
    onlyB(a, b)
    const r = await insert(await serverOf(), null, 'a note of A')
    expect(rowOf(r).key, 'filed under the one recent window').toBe('B')
    expect(place(rowOf(r).meta)).toEqual({ worktree: b.worktree ?? undefined, branch: b.branch })
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _writer: writer, _writer_src: 'echo' } })
    expect(place(rowOf(r).meta)).toEqual({ worktree: a.worktree ?? undefined, branch: a.branch })
  })

  it('a subagent\'s note says the checkout and the branch of the session it ran in; where only the subagent is registered, its own', async () => {
    onlyB(FEATURE, WT)
    registerSubagent(raw, 'A', 'a1', 'tester', FEATURE, nowS() - 30)
    registerSubagent(raw, 'C', 'c1', 'tester', FEATURE, nowS() - 30)
    const c = await serverOf()
    for (const [session, agent] of [['A', 'a1'], ['C', 'c1']] as const) {
      const r = await insert(c, null, `a note of ${agent}`)
      expect(place(rowOf(r).meta)).toEqual({ worktree: 'wt', branch: 'wt' })
      await echo(r, session, [agent, 'tester'])
      expect(rowOf(r)).toMatchObject({ key: session, meta: { _writer: 'tester', _writer_agent_id: agent } })
      expect(place(rowOf(r).meta), session).toEqual({ worktree: undefined, branch: 'feature' })
    }
  })

  it('its echo names a session no hook registered: the writer is unknown, never "main" told as exact, and what it retired under the first stamp is live again', async () => {
    onlyB(null, WT)
    const c = await serverOf()
    const earlier = await insert(c, { session: 'B' }, 'the worktree\'s chapter', chapter)
    await echo(earlier, 'B')
    const r = await insert(c, null, 'A\'s chapter', { ...chapter, supersedes: [idOf(earlier)] })
    expect(rowOf(r).meta).toMatchObject({ _writer: 'worktree:wt', _writer_src: 'self', _identity: 'hook', _worktree: 'wt' })
    expect(rowOf(earlier).meta['superseded_by']).toBe(idOf(r))
    await echo(r, 'A')
    const { key, meta } = rowOf(r)
    expect(key).toBe('A')
    expect(meta).toMatchObject({ _writer_src: 'unregistered', _writer_stamped: { writer: 'worktree:wt', src: 'self' }, next_session: true, refs: [idOf(earlier)] })
    expect(String(meta['_writer_heal_note'])).toMatch(/^stamped worktree:wt \(self\) at insert; its echo names a session no hook registered, so its writer is unknown\. the pointer it retired under the first stamp was restored/)
    for (const k of ['_writer', '_writer_agent_id', '_writer_run', '_worktree', '_branch', '_identity']) expect(meta, k).not.toHaveProperty(k)
    expect(rowOf(earlier).meta['next_session']).toBe(true)
    expect(rowOf(earlier).meta['superseded_by']).toBeUndefined()
    // A replayed echo changes nothing.
    const before = [rowOf(r), rowOf(earlier)]
    await echo(r, 'A')
    expect([rowOf(r), rowOf(earlier)]).toEqual(before)
  })

  it('a record that named the wrong session, the echo\'s session registered by no hook: the writer is unknown, and the sign is raised', async () => {
    onlyB(null, MAIN)
    const r = await insert(await serverOf(), { session: 'B' }, 'a note of A')
    expect(rowOf(r).meta).toMatchObject({ _writer: 'main', _writer_src: 'call' })
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _writer_src: 'unregistered', _writer_stamped: { writer: 'main', src: 'call' } } })
    expect(rowOf(r).meta).not.toHaveProperty('_writer')
    expect(finding('call-echo')).toMatchObject({ id: 'call-echo' })
  })

  it('a run opened so stays "not yet known", and names nobody', async () => {
    onlyB(null, MAIN)
    registerSubagent(raw, 'B', 'b1', 'tester', MAIN, nowS() - 30)
    const r = await insert(await serverOf(), null, 'opening', { metadata: { kind: 'run-open', run: 'r1' } })
    expect(rowOf(r).meta).toMatchObject({ kind: 'run-open', _writer: 'tester', _writer_src: 'provisional', _by_src: 'pending' })
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _writer_src: 'unregistered', _by_src: 'pending' } })
    expect(rowOf(r).meta).not.toHaveProperty('opened_by')
  })

  it('a stated limit (README, "Windows and sessions"): a run opened under the one recent window\'s session, taken as sure, keeps the name it was given', async () => {
    onlyB(MAIN, WT)
    const r = await insert(await serverOf(), null, 'opening', { metadata: { kind: 'run-open', run: 'r1' } })
    await echo(r, 'A')
    expect(rowOf(r)).toMatchObject({ key: 'A', meta: { _writer: 'main', _writer_src: 'echo', opened_by: 'worktree:wt' } })
  })
})

describe('the two heals of one echo fail apart (D1814)', () => {
  it('a session heal that fails does not cost the row its writer', async () => {
    twoWindows()
    registerSubagent(raw, 'A', 'a1', 'tester', MAIN, nowS() - 30)
    const r = await insert(await serverOf(), { session: 'A' }, 'a note of A\'s subagent')
    expect(rowOf(r).meta).toMatchObject({ _cc_session_id: 'A', _writer: 'main', _writer_src: 'call' })
    const failed = vi.spyOn(store.store, 'healCuratedSessionIdentity').mockImplementation(() => { throw new Error('the session heal failed') })
    await echo(r, 'A', ['a1', 'tester'])
    expect(failed).toHaveBeenCalledTimes(1)
    expect(rowOf(r).meta).toMatchObject({ _cc_session_src: 'call', _writer: 'tester', _writer_agent_id: 'a1', _writer_src: 'echo' })
  })
})
