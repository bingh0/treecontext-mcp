/**
 * The insert's stamp at the call (D1350, amending D240's insert clause),
 * below the recorded test (tests/insert-caller-recorded.test.ts): what a
 * `call` stamp does where the registry's reading would only guess, for the
 * paths that read a stamp's certainty: a pointer supersession (D420), a run's
 * open and its "by" (D293, D515), the checkpoint cap (D299, D359) and the
 * reply's reason where no record told the writer.
 *
 * The record is this build's own file (hooks/call-record.ts writes it from
 * the client's PreToolUse payload); a record is made here with
 * writeCallRecord from its fields, as the hook makes it, and as
 * tests/server/call-record-read.test.ts makes it. The registry is written
 * with its own functions, as the charter's lower tier does.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { createServer, CALL_RECORD_WHY } from '../../src/server/server.js'
import { registerSelf, registerSubagent, type GitSelf } from '../../src/persistence/session-registry.js'
import { writeCallRecord, type CallRecord } from '../../src/hooks/call-record.js'
import { parseToolResult } from '../helpers/mcp-result.js'
import { CHECKPOINT_CAP_CHARS } from '../../src/runs.js'

let tmpDir: string
beforeEach(() => { tmpDir = mkdtempSync(join(tmpdir(), 'tc-insert-call-')) })
afterEach(() => { rmSync(tmpDir, { recursive: true, force: true }) })

const path = (): string => join(tmpDir, 'store', 'treecontext.db')
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
function withRaw<T>(fn: (db: DatabaseSync) => T): T {
  const raw = new DatabaseSync(path())
  try { return fn(raw) } finally { raw.close() }
}
const rowMeta = (id: string): Record<string, unknown> => withRaw((db) => JSON.parse(String((db.prepare('SELECT metadata_json AS m FROM nodes WHERE node_id = ?').get(id) as { m: string }).m)) as Record<string, unknown>)

/** s1: the main checkout's session, one tester subagent live and the
 *  session's own agent silent since it started: the time rule reads every
 *  call as the tester's, provisionally (D240). */
async function provisionalSession(): Promise<FlatStore> {
  mkdirSync(join(tmpDir, 'store'), { recursive: true })
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path())), retentionInterval: 1_000_000 })
  withRaw((db) => { registerSelf(db, 's1', MAIN, 100); registerSubagent(db, 's1', 'a1', 'tester', MAIN, 200) })
  expect(s.writerStampFor('s1').src).toBe('provisional')
  return s
}
async function client(store: FlatStore): Promise<{ c: Client; close: () => Promise<void> }> {
  const server = createServer(store, { ccSessionId: 's1', info: { storePath: path() }, claudeSettingsPath: join(tmpDir, 'no-settings.json') })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const c = new Client({ name: 'insert-call', version: '0' })
  await server.connect(st)
  await c.connect(ct)
  return { c, close: async () => { await c.close(); await server.close() } }
}
let n = 0
const record = (agentId: string | null, agentType: string | null): string => {
  const rec: CallRecord = { sessionId: 's1', agentId, agentType, toolName: 'mcp__treecontext__treecontext_insert', callId: `toolu_ins${++n}`, at: Date.now() / 1000 }
  expect(writeCallRecord(path(), rec)).toBe(true)
  return rec.callId
}
const insert = async (c: Client, callId: string | null, args: Record<string, unknown>): Promise<Record<string, unknown>> =>
  parseToolResult(await c.callTool({ name: 'treecontext_insert', arguments: args, ...(callId !== null ? { _meta: { 'claudecode/toolUseId': callId } } : {}) }))

describe('an insert stamped at the call by its record', () => {
  it('the main agent\'s bookmark supersedes its earlier one at once, where the time rule would hold it pending (D420)', async () => {
    const s = await provisionalSession()
    const { c, close } = await client(s)
    const first = await insert(c, record(null, null), { content: 'next: wire the submit button', metadata: { kind: 'bookmark', next_session: true } })
    expect(first).toMatchObject({ writer: 'main', writer_src: 'call' })
    const second = await insert(c, record(null, null), { content: 'next: write the form\'s tests', metadata: { kind: 'bookmark', next_session: true }, supersedes: [String(first['node_id'])] })
    expect(second).toMatchObject({ writer: 'main', writer_src: 'call', superseded: [first['node_id']] })
    expect(second['supersession_pending']).toBeUndefined()
    expect(second['caller_record']).toBeUndefined()
    expect(rowMeta(String(first['node_id']))).toMatchObject({ superseded_by: second['node_id'] })
    expect(rowMeta(String(first['node_id']))['next_session']).toBeUndefined()
    // The same call with no record: the registry's reading, held pending, and the reply says why.
    const third = await insert(c, null, { content: 'next: ship the form', metadata: { kind: 'bookmark', next_session: true }, supersedes: [String(second['node_id'])] })
    expect(third).toMatchObject({ writer: 'tester', writer_src: 'provisional', caller_record: CALL_RECORD_WHY.noId })
    expect(third['supersession_pending']).toBeDefined()
    expect(rowMeta(String(second['node_id']))['next_session']).toBe(true)
    await close(); await s.close()
  })

  it('a run opened by a call its record told names its opener at once; the subagent\'s own is its own', async () => {
    const s = await provisionalSession()
    const { c, close } = await client(s)
    const opened = await insert(c, record(null, null), { content: 'opening r1', metadata: { kind: 'run-open', run: 'r1' } })
    expect((opened['run'] as Record<string, unknown>)).toMatchObject({ opened: true, opened_by: 'main' })
    expect((opened['run'] as Record<string, unknown>)['_by_src']).toBeUndefined()
    const byTester = await insert(c, record('a1', 'tester'), { content: 'opening r2', metadata: { kind: 'run-open', run: 'r2' } })
    expect((byTester['run'] as Record<string, unknown>)).toMatchObject({ opened: true, opened_by: 'tester' })
    // With no record, its "by" waits for the echo, as before.
    const pending = await insert(c, null, { content: 'opening r3', metadata: { kind: 'run-open', run: 'r3' } })
    expect((pending['run'] as Record<string, unknown>)).toMatchObject({ opened: true, opened_by: null, _by_src: 'pending' })
    await close(); await s.close()
  })

  it('a checkpoint past the cap is refused for the writer its record names, never as pending (D359)', async () => {
    const s = await provisionalSession()
    const { c, close } = await client(s)
    const big = 'x'.repeat(CHECKPOINT_CAP_CHARS + 1)
    const told = await insert(c, record('a1', 'tester'), { content: big, metadata: { kind: 'checkpoint', run: 'r1', key: 'state' } })
    expect(told).toMatchObject({ refused: true, writer: 'tester', writer_src: 'call' })
    expect(told['writer_pending']).toBeUndefined()
    // The registry's reading of a call with no record: pending, naming the tester as the one it might be.
    const guessed = await insert(c, null, { content: big, metadata: { kind: 'checkpoint', run: 'r2', key: 'state' } })
    expect(guessed).toMatchObject({ refused: true, writer_pending: true })
    await close(); await s.close()
  })
})
