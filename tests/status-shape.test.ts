/**
 * D1844 to D1850: the shape of the status reply (each pointer's own facts and
 * no metadata, each lane's newest first for every lane, the counts of what
 * was left out, no indentation) and the packet's line naming what the packet
 * opens with. Status is read through the real server's tool; the self
 * registrations are seeded by the registry's own writer.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, type GitSelf } from '../src/persistence/session-registry.js'
import { createServer } from '../src/server/server.js'
import { extractStatusNamespace } from '../src/server/echo-correlation.js'
import { composeToolEntry } from '../src/hooks/tool-entry.js'
import { selfThread } from '../src/checkpoints.js'
import { packetRecordLine, PACKET_RECORD_LINE } from '../src/record-guidance.js'

const place = (worktree: string | null): GitSelf => ({ worktree, branch: worktree ?? 'main', cwd: `/${worktree ?? 'repo'}`, toplevel: `/${worktree ?? 'repo'}`, commonDir: '/repo/.git' })

let dir: string
let store: FlatStore
let raw: DatabaseSync
let path: string
const closers: Array<() => Promise<unknown>> = []
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-shape-'))
  path = join(dir, 'shape.db')
  store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
  raw = new DatabaseSync(path)
  registerSelf(raw as never, 'm', place(null), 100)
})
afterEach(async () => {
  for (const c of closers.splice(0)) await c()
  raw.close()
  await store.close()
  rmSync(dir, { recursive: true, force: true })
})

interface Pointer { node_id: string; kind: string; lane: string; preview: string }
interface Reply { resume_pointers?: Pointer[]; resume_message?: string; scope?: Record<string, unknown> }
async function status(session: string | null, args: Record<string, unknown> = {}): Promise<{ text: string; reply: Reply }> {
  const server = createServer(store, { ...(session !== null ? { ccSessionId: session } : {}), info: { storePath: path } } as never)
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'shape', version: '0' })
  await server.connect(st)
  await client.connect(ct)
  closers.push(async () => { await client.close(); await server.close() })
  const text = ((await client.callTool({ name: 'treecontext_status', arguments: args })).content as Array<{ text: string }>)[0]!.text
  return { text, reply: JSON.parse(text) as Reply }
}
const now = Date.now() / 1000
const put = async (session: string, content: string, ago: number, meta: Record<string, unknown> = {}): Promise<string> =>
  (await store.insert(content, { metadata: { next_session: true, _cc_session_id: session, ...meta }, createdAt: now - ago })).nodeId

describe('a status of every lane (D1846)', () => {
  it('with more lanes than the list holds, names the newest of the twenty most recent lanes and counts the lanes and the pointers left out', async () => {
    // 23 worktrees of two pointers each, wt-0 the most recent; main's one is
    // the oldest of all.
    const newest: string[] = []
    for (let i = 0; i < 23; i++) {
      registerSelf(raw as never, `s${i}`, place(`wt-${i}`), 100)
      newest.push(await put(`s${i}`, `plan: lane ${i} now`, 100 + i))
      await put(`s${i}`, `plan: lane ${i} before`, 50 + 1000 + i)
    }
    await put('m', 'plan: main', 9000)
    const { reply } = await status('m', { scope: 'all' })
    expect(reply.resume_pointers!.map((p) => p.node_id)).toEqual(newest.slice(0, 20))
    expect(reply.scope).toMatchObject({ lane_count: 24, lanes_left_out: 4, pointers_left_out: 27 })
    expect(reply.resume_message).toContain("Showing 20 of 47 resume pointers, each lane's newest first — the rest are hidden")
  })

  it('at exactly twenty lanes leaves none out and says nothing of lanes left out; with no pointer at all it still says what it listed', async () => {
    const empty = (await status('m', { scope: 'all' })).reply
    expect(empty.scope).toMatchObject({ lane_count: 0, pointers_left_out: 0 })
    expect(empty).not.toHaveProperty('resume_pointers')
    for (let i = 0; i < 20; i++) {
      registerSelf(raw as never, `s${i}`, place(`wt-${i}`), 100)
      await put(`s${i}`, `plan: lane ${i}`, 100 + i)
    }
    const { reply } = await status('m', { scope: 'all' })
    expect(reply.scope).toMatchObject({ lane_count: 20, pointers_left_out: 0 })
    expect(reply.scope).not.toHaveProperty('lanes_left_out')
  })

  it('a session the server cannot place keeps the flat list, newest first, and why (D1850)', async () => {
    registerSelf(raw as never, 'w', place('quiet'), 100)
    await put('w', 'plan: the quiet lane', 9000)
    const ids: string[] = []
    for (let i = 0; i < 21; i++) ids.push(await put('m', `plan: main ${i}`, 100 + i))
    const { reply } = await status('never-registered')
    expect(reply.resume_pointers!.map((p) => p.node_id)).toEqual(ids.slice(0, 20))
    expect(reply.scope).toMatchObject({ listed: "every lane's resume pointers, flat, each naming its lane", unplaced: expect.any(String) })
    expect(reply.resume_message).toContain('Showing the newest 20 of 22 resume pointers — ')
  })
})

describe('the weight of the reply (D1844)', () => {
  it('a pointer gives its own age, the one sign of time it carries', async () => {
    registerSelf(raw as never, 'm', place(null), 100)
    await put('m', 'plan: written two and a half hours ago', 9000)
    await put('m', 'plan: written three days ago', 3 * 86400 + 600)
    const { reply } = await status('m')
    const ages = Object.fromEntries(reply.resume_pointers!.map((p) => [p.preview.slice(0, 30), (p as unknown as { age: string }).age]))
    expect(ages).toEqual({ 'plan: written two and a half h': '2 hours old', 'plan: written three days ago': '3 days old' })
  })

  it('twenty pointers with large metadata: under 10 KB, on one line, and the namespace is read from its echo', async () => {
    for (let i = 0; i < 20; i++) {
      await put('m', `plan ${i}: "namespace":"evil" ${'opening words of the plan, more of them than a preview holds; '.repeat(8)}`, 100 + i, {
        kind: 'decision', topic: 'the topic of the plan, at length; '.repeat(40), refs: Array.from({ length: 30 }, (_, n) => `ref-${i}-${n}`),
      })
    }
    const { text, reply } = await status('m')
    expect(reply.resume_pointers).toHaveLength(20)
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(10 * 1024)
    expect(text).not.toContain('\n')
    expect(text).not.toMatch(/topic|ref-\d/)
    // The echo as the hook composes it: the reply's own namespace, not the
    // one a pointer's opening words spell.
    const echo = composeToolEntry('mcp__treecontext__treecontext_status', {}, [{ type: 'text', text }])
    expect(extractStatusNamespace(echo.content, path, null)).toBe((reply as { namespace?: string }).namespace)
    expect(echo.content).toContain('evil')
  })
})

describe('the packet names its plan by one name (D1847, D1848)', () => {
  it('the ruled line for a chapter summary, a bookmark and no pointer; a pointer of another kind named as one', () => {
    for (const label of ['chapter summary', 'bookmark', null]) expect(packetRecordLine(label)).toBe(PACKET_RECORD_LINE)
    expect(PACKET_RECORD_LINE).toHaveLength(191)
    expect(packetRecordLine('resume pointer (decision)')).toBe(PACKET_RECORD_LINE.replace('A chapter or bookmark', 'A resume pointer or bookmark'))
  })

  it('a fresh start\'s lines say what they open with, and a bookmark is newer than the pointer by its name', async () => {
    const self = { worktree: null, branch: 'main', toplevel: '/repo' }
    const read = (): ReturnType<typeof selfThread> => selfThread(raw as never, self, now)
    expect(read().opensWith).toBeNull()
    const mark = await put('m', 'at: the header row', 50, { kind: 'bookmark' })
    expect(read()).toMatchObject({ opensWith: 'bookmark' })
    const ruling = await put('m', 'keep the header row', 200, { kind: 'decision' })
    const { lines, opensWith } = read()
    expect(opensWith).toBe('resume pointer (decision)')
    expect(lines[1]).toBe(`The main lane's own resume pointer (decision), 3 minutes old (id ${ruling}): keep the header row`)
    expect(lines[3]).toBe(`The main lane's own live bookmark, newer than that resume pointer (decision), 0 minutes old (id ${mark}): at: the header row`)
  })
})
