/**
 * The server's read of a call's own record (D1240, server.ts takeCall and
 * callerOf, session-registry.ts resolveWriter's `call` rung), below the
 * recorded canary (tests/search-caller-recorded.test.ts): each branch of who
 * the record tells, when it is set aside and why, the records consumed by
 * every handler, a retried call, and the field check's signs S1 and S2.
 *
 * The record is this build's own file (hooks/call-record.ts writes it from
 * the client's PreToolUse payload); a record is made here with
 * writeCallRecord from its fields, as the hook makes it. The registry is
 * written with its own functions, as the charter's lower tier does
 * (tests/session-registry.test.ts).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { createServer, CALL_RECORD_WHY, CALL_RECORD_MISSES_FOR_SIGN } from '../../src/server/server.js'
import { registerSelf, registerSubagent, retireSubagent, resolveWriter, SESSION_LINK_PREFIX, type GitSelf } from '../../src/persistence/session-registry.js'
import { registerWorkerLeg } from '../../src/persistence/leg-registry.js'
import { readFindings } from '../../src/field-check.js'
import { writeCallRecord, callRecordPlaces, type CallRecord } from '../../src/hooks/call-record.js'
import { parseToolResult } from '../helpers/mcp-result.js'
import { COUNT_LINE_KEY } from '../../src/search-aside.js'

let tmpDir: string
beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'tc-call-read-')) })
afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

const path = (): string => join(tmpDir, 'store', 'treecontext.db')
const open = async (): Promise<FlatStore> => {
  const { mkdirSync } = await import('node:fs')
  mkdirSync(join(tmpDir, 'store'), { recursive: true })
  return FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path())), retentionInterval: 1_000_000 })
}
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
function withRaw<T>(fn: (db: DatabaseSync) => T): T {
  const raw = new DatabaseSync(path())
  try { return fn(raw) } finally { raw.close() }
}

async function client(store: FlatStore, session: string, settings?: string): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = createServer(store, { ccSessionId: session, info: { storePath: path() }, claudeSettingsPath: settings ?? join(tmpDir, 'no-settings.json') })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'call-read', version: '0' })
  await server.connect(st)
  await c.connect(ct)
  return { c, close: async () => { await c.close(); await server.close() } }
}
let n = 0
const record = (session: string, agentId: string | null, agentType: string | null, tool = 'treecontext_query'): CallRecord => {
  const rec: CallRecord = { sessionId: session, agentId, agentType, toolName: `mcp__treecontext__${tool}`, callId: `toolu_test${++n}`, at: Date.now() / 1000 }
  expect(writeCallRecord(path(), rec)).toBe(true)
  return rec
}
const search = async (c: Client, callId: string | null, args: Record<string, unknown> = { query: 'note' }): Promise<Record<string, unknown>> =>
  parseToolResult(await c.callTool({ name: 'treecontext_query', arguments: args, ...(callId !== null ? { _meta: { 'claudecode/toolUseId': callId } } : {}) }))
const scopeOf = (r: Record<string, unknown>): Record<string, unknown> => r['scope'] as Record<string, unknown>
const recordsLeft = (): string[] => callRecordPlaces(path()).filter(existsSync).flatMap((d) => readdirSync(d))

/** s1: the main checkout's session, a tester subagent live, the session's
 *  own agent seen by a hook after it started: the time rule says
 *  concurrent, and cannot tell the caller. */
async function concurrentSession(): Promise<FlatStore> {
  const s = await open()
  withRaw((db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'tester', MAIN, 200) })
  s.store.insertStaging({ sessionId: 's1', role: 'user', content: 'keep going', timestamp: 300 })
  expect(s.writerStampFor('s1').src).toBe('concurrent')
  return s
}

describe('who a call record tells', () => {
  it('a subagent\'s record: its role\'s trail, where the time rule could not tell it; the record is consumed', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    const rec = record('s1', 'a1', 'tester')
    expect(scopeOf(await search(c, rec.callId))).toEqual({ writer: 'tester', searched: "the tester role's trail and the plan it was spawned under", widen: 'pass scope "all" to search the whole store' })
    expect(recordsLeft()).toEqual([])
    await close(); await s.close()
  })

  it('the main agent\'s record: its own lane with the count line, and no "could not be told" note while a subagent is live', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    const r = await search(c, record('s1', null, null).callId)
    expect(scopeOf(r)).toMatchObject({ lane: 'main' })
    expect(scopeOf(r)['caller']).toBeUndefined()
    expect(r[COUNT_LINE_KEY]).toBeDefined()
    await close(); await s.close()
  })

  it('a record with a type and no id is the main agent\'s (a session started with --agent)', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    expect(scopeOf(await search(c, record('s1', null, 'reviewer').callId))).toMatchObject({ lane: 'main' })
    await close(); await s.close()
  })

  it('a subagent that has ended is still told; one no start registered is told by its type and id, its run not yet known', async () => {
    const s = await concurrentSession()
    withRaw((db) => { registerSubagent(db, 's1', 'a2', 'reviewer', MAIN, 210); retireSubagent(db, 's1', 'a2', 250) })
    const { c, close } = await client(s, 's1')
    expect(scopeOf(await search(c, record('s1', 'a2', 'reviewer').callId))).toMatchObject({ writer: 'reviewer', searched: "the reviewer role's trail and the plan it was spawned under" })
    expect(scopeOf(await search(c, record('s1', 'zz9', 'workflow-subagent').callId))).toEqual({
      writer: 'workflow-subagent@zz9',
      searched: 'its own lane (workflow-subagent@zz9) and the plan it was launched under; its run is not yet known',
      widen: 'pass scope "all" to search the whole store',
    })
    await close(); await s.close()
  })

  it('a record of the session the connection\'s continues across a /clear is accepted', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 's0', MAIN, 50); registerSubagent(db, 's0', 'a1', 'tester', MAIN, 60)
      registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'b1', 'builder', MAIN, 110); registerSubagent(db, 's1', 'b2', 'builder', MAIN, 111)
      db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`${SESSION_LINK_PREFIX}s1`, JSON.stringify('s0'))
    })
    expect(s.writerStampFor('s1').src).toBe('ambiguous')
    const { c, close } = await client(s, 's1')
    expect(scopeOf(await search(c, record('s0', 'a1', 'tester').callId))).toMatchObject({ writer: 'tester' })
    // A session the connection's does not continue is set aside.
    const r = scopeOf(await search(c, record('s9', 'a1', 'tester').callId))
    expect(r['caller_record']).toBe(CALL_RECORD_WHY.otherSession)
    expect(String(r['why'])).toMatch(/several subagents of this session are live/)
    await close(); await s.close()
  })

  it('a ticket door worker\'s session is the worker\'s whatever its record says', async () => {
    const s = await open()
    withRaw((db) => {
      registerSelf(db, 'm', MAIN, 100)
      registerWorkerLeg(db, {
        sessionId: 'wk', door: 'library', at: 102, where: { worktree: null },
        ticket: { parent: { id: 'm' }, run: 'r1', key: 'k', role: 'builder', checkpointer: 'builder' },
        process: { pid: null, start: null, host: 'laptop' },
      })
    })
    withRaw((db) => { expect(resolveWriter(db, 'wk', { sessionId: 'wk', agentId: null, agentType: null }).src).toBe('declared') })
    const { c, close } = await client(s, 'wk')
    expect(scopeOf(await search(c, record('wk', 'a1', 'tester').callId))).toMatchObject({ worker: expect.stringMatching(/a worker of the ticket door/) })
    await close(); await s.close()
  })
})

describe('when the record is not used, and why', () => {
  it('no id, no record, a record of another tool: the time rule answers and the reply says why', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    const want = (why: string) => ({ searched: 'the whole store', why: "a subagent of this session is live but the session's own agent has been active beside it, so the caller cannot be told apart and no subagent scope applies", caller_record: why })
    expect(scopeOf(await search(c, null))).toEqual(want(CALL_RECORD_WHY.noId))
    expect(scopeOf(await search(c, 'toolu_nothing_written'))).toEqual(want(CALL_RECORD_WHY.noRecord))
    expect(scopeOf(await search(c, record('s1', 'a1', 'tester', 'treecontext_insert').callId))).toEqual(want(CALL_RECORD_WHY.otherTool))
    await close(); await s.close()
  })

  it('the reason is said only where the time rule cannot tell the caller', async () => {
    const s = await open()
    withRaw((db) => { registerSelf(db, 's1', MAIN, 100) })
    const { c, close } = await client(s, 's1')
    const r = scopeOf(await search(c, null))
    expect(r).toMatchObject({ lane: 'main' })
    expect(r['caller_record']).toBeUndefined()
    await close(); await s.close()
  })

  it('a call retried with the same id after its record was consumed is told from the records used', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    const rec = record('s1', 'a1', 'tester')
    expect(scopeOf(await search(c, rec.callId))).toMatchObject({ writer: 'tester' })
    expect(recordsLeft()).toEqual([])
    expect(scopeOf(await search(c, rec.callId))).toMatchObject({ writer: 'tester' })
    await close(); await s.close()
  })

  it('every other handler consumes its own record too', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    const ins = record('s1', 'a1', 'tester', 'treecontext_insert')
    await c.callTool({ name: 'treecontext_insert', arguments: { content: 'a note' }, _meta: { 'claudecode/toolUseId': ins.callId } })
    const st = record('s1', 'a1', 'tester', 'treecontext_status')
    await c.callTool({ name: 'treecontext_status', arguments: {}, _meta: { 'claudecode/toolUseId': st.callId } })
    expect(recordsLeft()).toEqual([])
    await close(); await s.close()
  })
})

describe('the field check\'s signs (S1, S2)', () => {
  const finding = (_s: FlatStore, id: string) => withRaw((db) => readFindings(db as never)).find((f) => f.id === id) ?? null

  it('S1: a call with no id while its record was just written raises the finding; with no such record it does not', async () => {
    const s = await concurrentSession()
    const { c, close } = await client(s, 's1')
    await search(c, null)
    expect(finding(s, 'call-id')).toBeNull()
    const rec = record('s1', 'a1', 'tester')
    await search(c, null)
    expect(finding(s, 'call-id')).toMatchObject({ id: 'call-id', task: rec.callId })
    await close(); await s.close()
  })

  it('S2: with the hook wired, calls carrying ids that find no record raise the finding at the third in a row; not wired, never', async () => {
    const wired = join(tmpDir, 'settings.json')
    writeFileSync(wired, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'mcp__.*__treecontext_.*', hooks: [{ type: 'command', command: 'exec "/h/.claude/hooks/tc-call-record" --client claude-code' }] }] } }))
    const s = await concurrentSession()
    const a = await client(s, 's1', wired)
    for (let i = 1; i < CALL_RECORD_MISSES_FOR_SIGN; i++) await search(a.c, `toolu_miss${i}`)
    expect(finding(s, 'call-record')).toBeNull()
    // A record found resets the count.
    await search(a.c, record('s1', 'a1', 'tester').callId)
    for (let i = 1; i < CALL_RECORD_MISSES_FOR_SIGN; i++) await search(a.c, `toolu_again${i}`)
    expect(finding(s, 'call-record')).toBeNull()
    await search(a.c, 'toolu_third')
    expect(finding(s, 'call-record')).toMatchObject({ id: 'call-record', agents: CALL_RECORD_MISSES_FOR_SIGN })
    await a.close(); await s.close()
  })

  it('S2: with the hook not wired, misses raise nothing', async () => {
    const s = await concurrentSession()
    const b = await client(s, 's1')
    for (let i = 0; i < CALL_RECORD_MISSES_FOR_SIGN + 1; i++) await search(b.c, `toolu_unwired${i}`)
    expect(finding(s, 'call-record')).toBeNull()
    await b.close(); await s.close()
  })

  it('S2 with no settings file named reads the one Claude Code reads: CLAUDE_CONFIG_DIR\'s where that is set (D1440)', async () => {
    const cfg = join(tmpDir, 'profile-a')
    mkdirSync(cfg, { recursive: true })
    writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'mcp__.*__treecontext_.*', hooks: [{ type: 'command', command: 'exec "/h/.claude/hooks/tc-call-record" --client claude-code' }] }] } }))
    const was = process.env['CLAUDE_CONFIG_DIR']
    process.env['CLAUDE_CONFIG_DIR'] = cfg
    try {
      const s = await concurrentSession()
      const server = createServer(s, { ccSessionId: 's1', info: { storePath: path() } })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      const c = new Client({ name: 'call-read', version: '0' })
      await server.connect(st)
      await c.connect(ct)
      for (let i = 0; i < CALL_RECORD_MISSES_FOR_SIGN; i++) await search(c, `toolu_relocated${i}`)
      expect(finding(s, 'call-record')).toMatchObject({ id: 'call-record', agents: CALL_RECORD_MISSES_FOR_SIGN })
      await c.close(); await server.close(); await s.close()
    } finally {
      if (was === undefined) delete process.env['CLAUDE_CONFIG_DIR']
      else process.env['CLAUDE_CONFIG_DIR'] = was
    }
  })
})

describe('the records no call consumed', () => {
  it('the retention sweep every server runs takes a record past its day and keeps a fresh one', async () => {
    const s = await open()
    const old = record('s1', 'a1', 'tester')
    const fresh = record('s1', null, null)
    const day = (Date.now() / 1000) - 2 * 24 * 60 * 60
    utimesSync(join(callRecordPlaces(path())[0]!, `${old.callId}.json`), day, day)
    const { IngestionLoop } = await import('../../src/server/ingestion.js')
    await new IngestionLoop(s, { batchSize: 50, storePath: path() }).runSweep()
    expect(recordsLeft()).toEqual([`${fresh.callId}.json`])
    await s.close()
  })
})
