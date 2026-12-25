/**
 * D1830 to D1833: the packet after a /clear keeps a session's own chapter and
 * bookmark though another session of its checkout retired them, with one line
 * naming the entry that replaced each. The fresh start and status show the
 * lane's live pointers, as before.
 *
 * Every pointer and every supersession is written through the insert tool of
 * a server whose caller resolves to the writing session, so the lane rule
 * (D169: only a lane's own writer retires its pointers) and the stamps are the
 * store's. Each session's self registration is seeded by the registry's own
 * writer, in the main checkout. The packet is read as the session-start hook
 * reads it, from a raw handle; the hook's own walk (the /clear's link, a
 * session's end and resume) is the last test's, through the real hooks.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { FlatStore } from '../src/flat-store.js'
import { createServer } from '../src/server/server.js'
import { writeSessionBeacon } from '../src/session-beacon.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, type GitSelf } from '../src/persistence/session-registry.js'
import { buildClearPacket, newestOwn, newestLive, selfLines, localDateOf, PACKET_BUDGET_CHARS, CHAPTER_HOWTO } from '../src/checkpoints.js'
import { entryNamed, retirementsOf, writerNamedOf, FENCED_REFERRER_LINE, REFERRER_LINE_CHARS } from '../src/references.js'
import { CLIENT_SIDE_CALL_KIND } from '../src/persistence/session-registry.js'
import { PEER_MESSAGE_KIND } from '../src/persistence/capture-marks.js'
import { PACKET_RECORD_LINE, packetRecordLine } from '../src/record-guidance.js'
import { composeRunsSection, type PacketRun } from '../src/packet-runs.js'
import { parseToolResult } from './helpers/mcp-result.js'
import { openCaptureWorld, runHook, hookJson, type CaptureWorld } from './journal/capture-harness.js'
import { mcpOver } from './journal/world.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
const closers: Array<() => unknown> = []
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

interface Put { id: string; reply: Record<string, unknown> }

/** A store with the sessions named registered in the main checkout, and for
 *  each a server whose caller resolves to it. */
async function world(sessions: string[] = ['a', 'b']) {
  const d = mkdtempSync(join(tmpdir(), 'tc-u25-')); dirs.push(d)
  const path = join(d, 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
  closers.push(() => store.close())
  const now = Date.now() / 1000
  const raw = new DatabaseSync(path)
  closers.push(() => raw.close())
  const clients = new Map<string, Client>()
  const serve = async (name: string, opts: Parameters<typeof createServer>[1]): Promise<void> => {
    const server = createServer(store, opts)
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const c = new Client({ name: 'u25', version: '0' })
    await server.connect(st); await c.connect(ct)
    closers.push(async () => { await c.close(); await server.close() })
    clients.set(name, c)
  }
  for (const s of sessions) {
    registerSelf(raw, s, MAIN, now - 5000)
    await serve(s, { ccSessionId: s })
  }
  /** One entry by `session`'s agent through the insert tool, dated `ago`
   *  seconds back. */
  const put = async (session: string, content: string, metadata: Record<string, unknown>, ago: number, supersedes?: string[]): Promise<Put> => {
    const reply = parseToolResult(await clients.get(session)!.callTool({
      name: 'treecontext_insert', arguments: { content, metadata, ...(supersedes ? { supersedes } : {}) },
    }))
    const id = String(reply['node_id'])
    raw.prepare('UPDATE nodes SET created_at = ? WHERE node_id = ?').run(now - ago, id)
    return { id, reply }
  }
  const chapter = (session: string, content: string, ago: number, supersedes?: string[]): Promise<Put> => put(session, content, { next_session: true }, ago, supersedes)
  const bookmark = (session: string, content: string, ago: number, supersedes?: string[]): Promise<Put> => put(session, content, { kind: 'bookmark' }, ago, supersedes)
  const meta = (id: string): Record<string, unknown> => JSON.parse((raw.prepare('SELECT metadata_json AS m FROM nodes WHERE node_id = ?').get(id) as { m: string }).m) as Record<string, unknown>
  const packet = (chain: string[]): string[] => buildClearPacket(raw as never, chain, now, localDateOf(new Date())).text.split('\n')
  const status = async (session: string): Promise<Array<{ node_id: string; kind: string }>> =>
    (parseToolResult(await clients.get(session)!.callTool({ name: 'treecontext_status', arguments: {} }))['resume_pointers'] as Array<{ node_id: string; kind: string }> | undefined) ?? []
  return { path, serve, store, raw, now, put, chapter, bookmark, meta, packet, status }
}

const REPLACED = /^ {2}replaced in the lane's list by: /

describe('a session\'s packet keeps its own chapter when another session retired it (D1830)', () => {
  it('opens with the chapter, names the entry that replaced it on the next line, and leaves status and the fresh start to the lane\'s live chapter', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer\nits header row first', 7200)
    const theirs = await w.chapter('b', 'take over the importer\nthe totals first', 3600, [mine.id])
    // The supersession is a retirement of the lane's own writer (D169), made
    // by an entry of another session.
    expect(theirs.reply['superseded']).toEqual([mine.id])
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: theirs.id, _cc_session_id: 'a' })
    expect(w.meta(mine.id)['next_session']).toBeUndefined()
    expect(w.meta(theirs.id)).toMatchObject({ next_session: true, _cc_session_id: 'b', _writer: 'main' })

    const lines = w.packet(['a2', 'a'])
    expect(lines[0]).toBe(`Chapter summary, 2 hours old (id ${mine.id}): rework the importer [40 characters in full; treecontext_export("${mine.id}")]`)
    expect(lines[1]).toBe(`  replaced in the lane's list by: chapter summary ${theirs.id}, main, 60 minutes old: "take over the importer". Read it before you resume.`)
    expect(lines[2]!.startsWith('  referenced by: ')).toBe(true)
    // One hop: the replacing entry's first line only, never its text in full.
    expect(lines.join('\n')).not.toContain('the totals first')
    // The chapter is the packet's chapter everywhere below it: the tail runs
    // from it, and the packet closes as one with a chapter does.
    expect(lines.some((l) => l.startsWith('No developer turn has arrived since the chapter summary'))).toBe(true)
    expect(lines.at(-1)).toBe(CHAPTER_HOWTO)

    // The other session's packet is its own chapter, with no such line.
    const other = w.packet(['b'])
    expect(other[0]!.startsWith(`Chapter summary, 60 minutes old (id ${theirs.id}): take over the importer`)).toBe(true)
    expect(other.filter((l) => REPLACED.test(l))).toEqual([])

    // Status and the fresh start: the lane's live chapter, as before.
    for (const session of ['a', 'b']) expect((await w.status(session)).map((p) => p.node_id)).toEqual([theirs.id])
    const fresh = selfLines(w.raw as never, { worktree: null, branch: 'main' }, w.now)
    expect(fresh.some((l) => l.startsWith(`The main lane's own chapter summary, 60 minutes old (id ${theirs.id}): take over the importer`))).toBe(true)
    expect(fresh.join('\n')).not.toContain(mine.id)
    expect(fresh.filter((l) => REPLACED.test(l))).toEqual([])
  })

  it('a pointer another session retired with a plain note is still the session\'s own, while the lane has none', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const tidy = await w.put('b', 'tidied: the importer plan is stale', {}, 600, [mine.id])
    expect(tidy.reply['superseded']).toEqual([mine.id])
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]).toBe(`Chapter summary, 2 hours old (id ${mine.id}): rework the importer`)
    expect(lines[1]).toBe(`  replaced in the lane's list by: ${tidy.id}, main, 10 minutes old: "tidied: the importer plan is stale". Read it before you resume.`)
    // The lane's list is empty: status lists nothing and the fresh start
    // says the lane starts fresh, neither showing the retired chapter.
    expect(await w.status('a')).toEqual([])
    const fresh = selfLines(w.raw as never, { worktree: null, branch: 'main' }, w.now)
    expect(fresh).toEqual([
      'This session runs in the main checkout on the branch "main"; it re-orients on the main lane\'s own thread.',
      'No chapter summary, bookmark or brief exists for the main lane yet; it starts fresh.',
    ])
    expect(newestLive(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('a bookmark retired from outside is kept the same way, beside the session\'s live chapter', async () => {
    const w = await world()
    const chapter = await w.chapter('a', 'rework the importer', 7200)
    const mark = await w.bookmark('a', 'at: the header row parses; next the totals', 1800)
    const tidy = await w.put('b', 'tidied: stale bookmark of the importer session', {}, 600, [mark.id])
    expect(tidy.reply['superseded']).toEqual([mark.id])
    expect(w.meta(mark.id)).toMatchObject({ kind: 'bookmark', superseded_by: tidy.id })
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith(`Chapter summary, 2 hours old (id ${chapter.id}): rework the importer`)).toBe(true)
    expect(lines[1]).toBe('  referenced by: none')
    expect(lines[2]!.startsWith(`Bookmark, 30 minutes old (id ${mark.id}), `)).toBe(true)
    expect(lines[3]).toBe(`  replaced in the lane's list by: ${tidy.id}, main, 10 minutes old: "tidied: stale bookmark of the importer session". Read it before you resume.`)
    expect(lines[4]!.startsWith('  referenced by: ')).toBe(true)
    // The tail runs from the bookmark, the newer of the two.
    expect(lines.some((l) => l.startsWith('No developer turn has arrived since the bookmark'))).toBe(true)
  })

  it('a newer live pointer of the chain stands before an older one retired from outside, and an older live one gives way to a newer one retired from outside', async () => {
    const w = await world()
    const first = await w.chapter('a', 'plan one: the header row', 9000)
    await w.put('b', 'tidied: plan one', {}, 8000, [first.id])
    const second = await w.chapter('a', 'plan two: the totals', 7000)
    expect(w.packet(['a2', 'a'])[0]!.startsWith(`Chapter summary, 116 minutes old (id ${second.id})`)).toBe(true)
    expect(w.packet(['a2', 'a']).filter((l) => REPLACED.test(l))).toEqual([])
    const third = await w.chapter('a', 'plan three: the rounding', 5000)
    const tidy = await w.put('b', 'tidied: plan three', {}, 4000, [third.id])
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith(`Chapter summary, 83 minutes old (id ${third.id})`)).toBe(true)
    expect(lines[1]!.startsWith(`  replaced in the lane's list by: ${tidy.id}, main, `)).toBe(true)
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: third.id }, replacedBy: tidy.id })
    expect(newestLive(w.raw as never, ['a2', 'a'], 'chapter')?.nodeId).toBe(second.id)
  })

  it('a live pointer of the same moment as one retired from outside stands (D1832)', async () => {
    const w = await world()
    const tidied = await w.chapter('a', 'plan one: the header row', 7200)
    const live = await w.chapter('a', 'plan two: the totals', 7200)
    await w.put('b', 'tidied: plan one', {}, 600, [tidied.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: live.id }, replacedBy: null })
  })

  it('a chapter other sessions retired twice is followed by the line naming the later entry alone', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const first = await w.put('b', 'tidied: the importer plan is stale', {}, 3600, [mine.id])
    const second = await w.chapter('b', 'take over the importer', 600, [mine.id])
    expect(retirementsOf(w.meta(mine.id)).by.map((r) => r.id)).toEqual([second.id, first.id])
    const lines = w.packet(['a2', 'a'])
    expect(lines.filter((l) => REPLACED.test(l))).toEqual([
      `  replaced in the lane's list by: chapter summary ${second.id}, main, 10 minutes old: "take over the importer". Read it before you resume.`,
    ])
    expect(lines.join('\n')).not.toContain(first.id)
  })
})

describe('what the chain itself retired stays retired (D1830, D1832)', () => {
  it('the chain\'s own later supersession: the newer chapter is shown and the older one never comes back', async () => {
    const w = await world(['a', 'a2', 'b'])
    const first = await w.chapter('a', 'plan one: the header row', 9000)
    // After a /clear the session writes under its new id; the chain holds both.
    const second = await w.chapter('a2', 'plan two: the totals', 7000, [first.id])
    expect(second.reply['superseded']).toEqual([first.id])
    const lines = w.packet(['a3', 'a2', 'a'])
    expect(lines[0]!.startsWith(`Chapter summary, 116 minutes old (id ${second.id})`)).toBe(true)
    expect(lines.filter((l) => REPLACED.test(l))).toEqual([])
    expect(lines.join('\n')).not.toContain(first.id)
  })

  it('a chapter the chain retired with a note that is no pointer leaves the packet with none', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    await w.put('a', 'done: the importer shipped, nothing to resume', {}, 600, [mine.id])
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith('No chapter summary or bookmark exists for this session')).toBe(true)
    expect(lines.join('\n')).not.toContain(mine.id)
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('a chapter closed by a plain note written after a /clear stays closed, whichever session of the chain clears next', async () => {
    const w = await world(['a', 'a2', 'b'])
    const mine = await w.chapter('a', 'rework the importer', 7200)
    // The /clear gave the session its new id; the note that closes the plan
    // is filed under that id, not the chapter's.
    const done = await w.put('a2', 'done: the importer shipped, nothing to resume', {}, 600, [mine.id])
    expect(done.reply['superseded']).toEqual([mine.id])
    expect(w.meta(done.id)).toMatchObject({ _cc_session_id: 'a2' })
    expect(newestOwn(w.raw as never, ['a3', 'a2', 'a'], 'chapter')).toBeNull()
    const lines = w.packet(['a3', 'a2', 'a'])
    expect(lines[0]!.startsWith('No chapter summary or bookmark exists for this session')).toBe(true)
    expect(lines.join('\n')).not.toContain(mine.id)
  })

  it('a chapter the chain retired and another session retired again stays retired (D1832)', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const done = await w.put('a', 'done: the importer shipped, nothing to resume', {}, 3600, [mine.id])
    const tidy = await w.put('b', 'tidied: every importer entry', {}, 600, [mine.id])
    // The latest retirement is the other session's, the first the chain's own.
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: tidy.id, _superseded_prior: { superseded_by: done.id, prior: { next_session: true } } })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
    expect(w.packet(['a2', 'a']).join('\n')).not.toContain(mine.id)
  })

  it('a chapter another session retired and the chain then retired itself stays retired (D1832)', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const tidy = await w.put('b', 'tidied: the importer plan is stale', {}, 3600, [mine.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: mine.id }, replacedBy: tidy.id })
    const done = await w.put('a', 'done: read it, the importer moved on', {}, 600, [mine.id])
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: done.id, _superseded_prior: { superseded_by: tidy.id } })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('a chapter the chain retired, then wrote again as its plan, is the session\'s own when another session retires it after that (D1832)', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 9000)
    const done = await w.put('a', 'on hold: the importer waits for the schema', {}, 8000, [mine.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
    // The same text again, tagged as the plan: the store folds it into the
    // one row it has and arms that row, its earlier retirement still on it.
    const again = await w.put('a', 'rework the importer', { next_session: true }, 7200)
    expect(again.id).toBe(mine.id)
    expect(w.meta(mine.id)).toMatchObject({ next_session: true, superseded_by: done.id })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: mine.id }, replacedBy: null })
    const theirs = await w.chapter('b', 'take over the importer', 600, [mine.id])
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: theirs.id, _superseded_prior: { next_session: true, superseded_by: done.id } })
    // Retired since it was last live by the other session alone.
    expect(retirementsOf(w.meta(mine.id))).toMatchObject({ by: [{ id: theirs.id }], wasPointer: true })
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith(`Chapter summary, 2 hours old (id ${mine.id}): rework the importer`)).toBe(true)
    expect(lines[1]).toBe(`  replaced in the lane's list by: chapter summary ${theirs.id}, main, 10 minutes old: "take over the importer". Read it before you resume.`)
  })

  it('a note that never was a pointer is no chapter of the packet, whoever superseded it', async () => {
    const w = await world()
    const note = await w.put('a', 'finding: the header row has a byte order mark', {}, 7200)
    const tidy = await w.put('b', 'tidied: that finding is fixed', {}, 600, [note.id])
    expect(w.meta(note.id)).toMatchObject({ superseded_by: tidy.id })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('a subagent\'s pointer is never the session\'s own, retired from outside or not', async () => {
    const w = await world()
    // A subagent shares its orchestrator's session; its rows name its agent
    // id (the store's stamp), and its lane is its role's. Written through the
    // library with the stamp the store gives such a row, and retired by a row
    // of the same role in the other session.
    const sub = await w.store.insert('builder: the importer, step two', { metadata: { next_session: true, _cc_session_id: 'a', _writer: 'builder', _writer_agent_id: 'agent-1', _writer_src: 'hook' }, createdAt: w.now - 7200 })
    const other = await w.store.insert('builder: tidied the importer plan', { metadata: { _cc_session_id: 'b', _writer: 'builder', _writer_agent_id: 'agent-2', _writer_src: 'hook' }, supersedes: [sub.nodeId], createdAt: w.now - 600 })
    expect(w.meta(sub.nodeId)).toMatchObject({ superseded_by: other.nodeId, _superseded_prior: { next_session: true } })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('a retiring entry the store no longer holds decides nothing: the pointer stays retired (D1832)', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const tidy = await w.put('b', 'tidied: the importer plan is stale', {}, 600, [mine.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')?.replacedBy).toBe(tidy.id)
    await w.store.delete(tidy.id)
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: tidy.id })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('an earlier retirement by an entry the store no longer holds keeps the pointer retired, though the latest is another session\'s (D1832)', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const done = await w.put('a', 'done: the importer shipped', {}, 3600, [mine.id])
    const tidy = await w.put('b', 'tidied: every importer entry', {}, 600, [mine.id])
    await w.store.delete(done.id)
    expect(retirementsOf(w.meta(mine.id))).toMatchObject({ by: [{ id: tidy.id }, { id: done.id }], wasPointer: true })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })

  it('an entry Claude Code wrote by itself is never the session\'s own, whatever flag a file carried onto it (D1615)', async () => {
    const w = await world()
    const fenced = await w.store.insert('a side call of the client', { metadata: { kind: CLIENT_SIDE_CALL_KIND, next_session: true, session_id: 'a' }, createdAt: w.now - 7200 })
    const tidy = await w.store.insert('tidied: a stale pointer', { metadata: { session_id: 'b' }, supersedes: [fenced.nodeId], createdAt: w.now - 600 })
    expect(w.meta(fenced.nodeId)).toMatchObject({ superseded_by: tidy.nodeId, _superseded_prior: { next_session: true } })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
  })
})

describe('what the session has itself moved past does not come back (D1832)', () => {
  it('a bookmark another session retired gives way to the session\'s own next bookmark, though that one is closed since', async () => {
    // The same history with and without the other session's tidying: the
    // session's packet is the same, since its second bookmark took the
    // first one's place either way (D166).
    for (const tidied of [false, true]) {
      const w = await world()
      const one = await w.bookmark('a', 'bookmark one: at the header row', 9000)
      if (tidied) await w.put('b', 'tidied: a stale bookmark', {}, 8000, [one.id])
      else expect(newestOwn(w.raw as never, ['a2', 'a'], 'bookmark')).toMatchObject({ row: { nodeId: one.id }, replacedBy: null })
      const two = await w.bookmark('a', 'bookmark two: at the totals', 7000)
      expect(newestOwn(w.raw as never, ['a2', 'a'], 'bookmark')).toMatchObject({ row: { nodeId: two.id }, replacedBy: null })
      const chapter = await w.chapter('a', 'the importer is done; next the exporter', 5000, [two.id])
      expect(chapter.reply['superseded']).toEqual([two.id])
      expect(newestOwn(w.raw as never, ['a2', 'a'], 'bookmark')).toBeNull()
      const lines = w.packet(['a2', 'a'])
      expect(lines[0]!.startsWith(`Chapter summary, 83 minutes old (id ${chapter.id})`)).toBe(true)
      expect(lines.join('\n')).not.toContain(one.id)
      expect(lines.filter((l) => l.startsWith('Bookmark, ') || REPLACED.test(l))).toEqual([])
    }
  })

  it('of two bookmarks other sessions retired, the newer is the session\'s own', async () => {
    const w = await world()
    const one = await w.bookmark('a', 'bookmark one: at the header row', 9000)
    await w.put('b', 'tidied: a stale bookmark', {}, 8000, [one.id])
    const two = await w.bookmark('a', 'bookmark two: at the totals', 7000)
    const tidy = await w.put('b', 'tidied: another stale bookmark', {}, 6000, [two.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'bookmark')).toMatchObject({ row: { nodeId: two.id }, replacedBy: tidy.id })
  })

  it.each([
    ['with a note', false],
    ['with a plan it closed later', true],
  ])('a chapter whose replacement the session closed stays retired: %s', async (_how, planned) => {
    const w = await world()
    const one = await w.chapter('a', 'plan one: rework the importer', 9000)
    const theirs = await w.chapter('b', 'take over the importer', 8000, [one.id])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: one.id }, replacedBy: theirs.id })
    // The session reads the entry the line names, as it is asked to, and
    // goes on from there.
    let last = theirs.id
    if (planned) {
      const two = await w.chapter('a', 'plan two: the totals, from the other session\'s plan', 7000, [theirs.id])
      expect(two.reply['superseded']).toEqual([theirs.id])
      expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: two.id }, replacedBy: null })
      last = two.id
    }
    const done = await w.put('a', 'done: the importer shipped', {}, 6000, [last])
    expect(done.reply['superseded']).toEqual([last])
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toBeNull()
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith('No chapter summary or bookmark exists for this session')).toBe(true)
    expect(lines.join('\n')).not.toContain(one.id)
  })

  it('the same where the other session had replaced its own entry before the session closed it, after a /clear', async () => {
    const w = await world(['a', 'a2', 'b'])
    const one = await w.chapter('a', 'plan one: rework the importer', 9000)
    const theirs = await w.chapter('b', 'take over the importer', 8000, [one.id])
    const next = await w.chapter('b', 'the importer, second pass', 7000, [theirs.id])
    // Replaced by an entry that was itself replaced, by the same other
    // session: still the session's own, the line naming the entry that
    // replaced it.
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: one.id }, replacedBy: theirs.id })
    await w.put('a2', 'done: the importer shipped', {}, 6000, [next.id])
    expect(newestOwn(w.raw as never, ['a3', 'a2', 'a'], 'chapter')).toBeNull()
  })

  it('an entry the session had retired before that entry replaced its chapter closes nothing', async () => {
    const w = await world()
    const theirs = await w.put('b', 'the importer waits for the schema', {}, 9000)
    const mine = await w.chapter('a', 'rework the importer', 8000, [theirs.id])
    expect(mine.reply['superseded']).toEqual([theirs.id])
    // The other session records the same finding again and retires the plan
    // with it: the store has that entry already, and it is what replaced it.
    const again = await w.put('b', 'the importer waits for the schema', {}, 9000, [mine.id])
    expect(again.id).toBe(theirs.id)
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: theirs.id })
    expect(w.meta(theirs.id)).toMatchObject({ superseded_by: mine.id })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: mine.id }, replacedBy: theirs.id })
  })

  it('an entry further on that the store no longer holds says nothing: the chapter is kept, the entry that replaced it named', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 9000)
    const theirs = await w.chapter('b', 'take over the importer', 8000, [mine.id])
    const next = await w.chapter('b', 'the importer, second pass', 7000, [theirs.id])
    await w.store.delete(next.id)
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: mine.id }, replacedBy: theirs.id })
  })
})

describe('the entry named is an entry and a writer, never a session (D1831)', () => {
  it('an entry the server filed under a guessed session counts as outside, and the line names it by id and writer', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    // The session's own newer plan, through a server that is told no session
    // and finds one live marker, the other session's: it files the plan there
    // (session-beacon.ts, rung 3a). Where two live markers disagree the entry
    // has no writer and retires nothing, so no line follows.
    writeSessionBeacon(w.path, 222, 'b', '/repo', { rewrite: true })
    await w.serve('guessing', { info: { storePath: w.path }, claudePid: 111, claudeCwd: '/repo' })
    const guessed = await w.chapter('guessing', 'rework the importer, second pass', 600, [mine.id])
    expect(guessed.reply['superseded']).toEqual([mine.id])
    expect(w.meta(guessed.id)).toMatchObject({ _cc_session_id: 'b', _cc_session_src: 'beacon-unanimous', _writer: 'main', _writer_src: 'self' })
    const lines = w.packet(['a2', 'a'])
    expect(lines[0]!.startsWith(`Chapter summary, 2 hours old (id ${mine.id})`)).toBe(true)
    expect(lines[1]).toBe(`  replaced in the lane's list by: chapter summary ${guessed.id}, main, 10 minutes old: "rework the importer, second pass". Read it before you resume.`)
  })

  it('an entry with no writer stamp is named "unknown writer", never by the session it is keyed to', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    // A row a program wrote through the library in the other session: no
    // writer stamp at all, only its session.
    const lib = await w.store.insert('library note: the importer plan is replaced', { metadata: { _cc_session_id: 'session-b-0123456789', session_id: 'session-b-0123456789' }, supersedes: [mine.id], createdAt: w.now - 600 })
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: lib.nodeId })
    const lines = w.packet(['a2', 'a'])
    expect(lines[1]).toBe(`  replaced in the lane's list by: ${lib.nodeId}, unknown writer, 10 minutes old: "library note: the importer plan is replaced". Read it before you resume.`)
    expect(lines.join('\n')).not.toContain('session-b-0123456789')
    expect(writerNamedOf({ _cc_session_id: 's', session_id: 's' })).toBe('unknown writer')
    expect(writerNamedOf({ _writer: 'worktree:login', session_id: 's' })).toBe('worktree:login')
    expect(writerNamedOf({ agent_type: 'tester', session_id: 's' })).toBe('tester')
    expect(writerNamedOf({ _writer_src: 'unregistered', agent_type: 'tester' })).toBe('writer unknown')
  })

  it('a pointer is named by its label, live or since retired, and an entry that never was one has none (D1788, D1831)', async () => {
    const w = await world()
    const mine = await w.put('a', 'the importer is rewritten, not patched', { next_session: true, kind: 'decision' }, 7200)
    const theirs = await w.put('b', 'the importer is patched, not rewritten', { next_session: true, kind: 'decision' }, 3600, [mine.id])
    // The retired pointer keeps its own label on the opening line, and the
    // entry that took its place is named by the same rule.
    const named = `  replaced in the lane's list by: resume pointer (decision) ${theirs.id}, main, 60 minutes old: "the importer is patched, not rewritten". Read it before you resume.`
    expect(w.packet(['a2', 'a']).slice(0, 2)).toEqual([`Resume pointer (decision), 2 hours old (id ${mine.id}): the importer is rewritten, not patched`, named])
    // Retired in its turn it was a pointer still, and the line does not
    // follow to what replaced it.
    const last = await w.put('b', 'the importer is gone', {}, 600, [theirs.id])
    expect(w.meta(theirs.id)['next_session']).toBeUndefined()
    expect(w.packet(['a2', 'a'])[1]).toBe(named)
    expect(w.packet(['a2', 'a']).join('\n')).not.toContain(last.id)
    expect(entryNamed(w.raw as never, last.id, w.now)?.label).toBeNull()
    const mark = await w.bookmark('b', 'at: the importer', 300)
    expect(entryNamed(w.raw as never, mark.id, w.now)?.label).toBe('bookmark')
    const active = await w.put('b', 'the schema first', { status: 'active' }, 200)
    expect(entryNamed(w.raw as never, active.id, w.now)?.label).toBe('chapter summary')
    // A word past the clip of the line is cut there, as the writer is.
    const long = await w.put('b', 'a long kind word', { next_session: true, kind: 'k'.repeat(40) }, 100)
    expect(entryNamed(w.raw as never, long.id, w.now)?.label).toBe(`resume pointer (${'k'.repeat(32)})`)
    const plan = await w.chapter('a', 'the next plan', 90)
    await w.put('b', 'took it over', { next_session: true, kind: 'k'.repeat(40) }, 80, [plan.id])
    expect(w.packet(['a2', 'a'])[1]!.startsWith(`  replaced in the lane's list by: resume pointer (${'k'.repeat(23)}… `)).toBe(true)
  })

  it('an entry filed under no session at all is outside the chain', async () => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const lib = await w.store.insert('library note with no session', { supersedes: [mine.id], createdAt: w.now - 600 })
    expect(w.meta(mine.id)).toMatchObject({ superseded_by: lib.nodeId })
    expect(newestOwn(w.raw as never, ['a2', 'a'], 'chapter')).toMatchObject({ row: { nodeId: mine.id }, replacedBy: lib.nodeId })
  })

  it('the entry is named as a referrer is: its first line cut at the referrer\'s clip, a fenced entry never quoted', async () => {
    const w = await world()
    const long = await w.put('b', `tidied: ${'x'.repeat(200)}\nsecond line`, {}, 600)
    const named = entryNamed(w.raw as never, long.id, w.now)!
    expect(named).toMatchObject({ nodeId: long.id, writer: 'main', age: '10 minutes' })
    expect(named.firstLine).toHaveLength(REFERRER_LINE_CHARS)
    expect(named.firstLine.endsWith('…')).toBe(true)
    const fenced = await w.store.insert('a side call of the client', { metadata: { kind: CLIENT_SIDE_CALL_KIND, source: 'auto-capture', session_id: 'b' }, createdAt: w.now - 60 })
    expect(entryNamed(w.raw as never, fenced.nodeId, w.now)).toMatchObject({ firstLine: FENCED_REFERRER_LINE, label: null })
    expect(entryNamed(w.raw as never, 'no-such-entry', w.now)).toBeNull()
  })
})

describe('the two added lines at the packet\'s budget (D1830, D1833)', () => {
  /** A chain whose chapter and bookmark another session replaced, every
   *  line of its packet at its clip: long first lines, a referrer of each,
   *  twelve long turns since, `handoffs` handoff files; with `open` a
   *  section on one workflow run still open, composed by its own composer;
   *  with `kind` the kind word the chapter's opening line is labelled by
   *  (none reads "Chapter summary", the shortest); with `peers` messages
   *  from other sessions; with `ahead` the handoffs' chapters stamped ahead
   *  of this machine's clock, which their lines then say. Whole, and under
   *  the limit unless `overLimit` says it is not. With `live` nobody replaced
   *  the two, and the packet is handed back unread. */
  async function fullPacket(handoffs: number, opts: { open?: PacketRun; kind?: string; peers?: boolean; ahead?: boolean; overLimit?: boolean; live?: boolean } = {}) {
    const { open, kind } = opts
    const w = await world()
    const chapter = await w.put('a', `chapter: ${'the login form is wired and its submit handler validates; next the session expiry. '.repeat(30)}`.slice(0, 2400), { next_session: true, ...(kind === undefined ? {} : { kind }) }, 3 * 86400)
    const mark = await w.bookmark('a', `bookmark: ${'at the submit handler, the expiry test failing on the refresh path; '.repeat(10)}`.slice(0, 600), 2 * 86400)
    // Each replaced by a pointer of a long kind word whose first line passes
    // the clip, written by a lane with a long name.
    const long = (head: string): string => `${head}: ${'the importer moved to the other session, read this first. '.repeat(4)}`
    const z1 = await w.put('b', long('replaced the chapter'), { next_session: true, kind: 'k'.repeat(40) }, 86400 + 60, opts.live ? [] : [chapter.id])
    const z2 = await w.put('b', long('replaced the bookmark'), { next_session: true, kind: 'k'.repeat(40) }, 86400, opts.live ? [] : [mark.id])
    for (const id of [z1.id, z2.id]) {
      w.raw.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify({ ...w.meta(id), _writer: `worktree:${'w'.repeat(60)}` }), id)
    }
    for (const [target, i] of [[chapter.id, 0], [mark.id, 1]] as const) {
      const r = await w.put('b', `referrer ${i}: ${'y'.repeat(200)}`, { refs: [target] }, 500)
      // Its writer at the clip too (since D1847 the packet's own line is 75
      // characters shorter, and a packet under its limit proves nothing here).
      w.raw.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify({ ...w.meta(r.id), _writer: `worktree:${'r'.repeat(60)}` }), r.id)
    }
    for (let i = 0; i < 12; i++) {
      await w.store.insert(`turn ${i}: ${'z'.repeat(300)}`, { metadata: { source: 'auto-capture', role: 'user', session_id: 'a' }, createdAt: w.now - 400 + i })
    }
    for (let i = 0; i < (opts.peers ? 5 : 0); i++) {
      await w.store.insert(`<cross-session-message from="uds:/tmp/cc-socks/1.sock" from-name="${'n'.repeat(60)}" from-mode="prompting">\nmessage ${i}: ${'m'.repeat(200)}\n</cross-session-message>`,
        { metadata: { source: 'auto-capture', role: 'user', session_id: 'a', kind: PEER_MESSAGE_KIND }, createdAt: w.now - 300 + i })
    }
    for (let n = 1; n <= handoffs; n++) {
      const file = JSON.stringify({ exported_by: 's'.repeat(80), nodes: [{ nodeId: `h${n}`, content: `handoff chapter ${n}: ${'q'.repeat(200)}`, createdAt: w.now + (opts.ahead ? 3 * 86400 : -50), metadata: { next_session: true, session_id: `other-${n}` } }] })
      await w.store.importJson(file, { handoff: { file: `handoffs/${'f'.repeat(60)}-${n}.json`, importer: 'main' } })
    }
    const text = buildClearPacket(w.raw as never, ['a2', 'a'], w.now, localDateOf(new Date()), [],
      open === undefined ? undefined : { compose: (room) => composeRunsSection([open], room, w.now), briefs: { full: 0, one: 0 } }, { recordLine: packetRecordLine }).text
    const lines = text.split('\n')
    if (opts.live) return { text, lines, replaced: lines.filter((l) => REPLACED.test(l)), z1: z1.id, z2: z2.id }
    // The packet is whole: nothing was cut at the budget, the five turns are
    // listed, and it closes with the record line and the way to checkpoint.
    expect(text).not.toContain('packet cut at its budget')
    expect(lines.filter((l) => /^ {2}- "/.test(l))).toHaveLength(5)
    // D1848: the line names the pointer the packet opens with.
    expect(lines.at(-2)).toBe(lines[0]!.startsWith('Resume pointer (') ? PACKET_RECORD_LINE.replace('A chapter or', 'A resume pointer or') : PACKET_RECORD_LINE)
    expect(lines.at(-1)).toBe(CHAPTER_HOWTO)
    if (!opts.overLimit) expect(text.length).toBeLessThan(PACKET_BUDGET_CHARS)
    const replaced = lines.filter((l) => REPLACED.test(l))
    expect(replaced).toHaveLength(2)
    // Each stands right after the line of the pointer it is about.
    expect(lines[0]!.startsWith(`${kind === undefined ? 'Chapter summary' : `Resume pointer (${[...kind].slice(0, 32).join('')})`}, 3 days old `)).toBe(true)
    expect(lines[1]).toBe(replaced[0])
    expect(lines[3]!.startsWith('Bookmark, 2 days old ')).toBe(true)
    expect(lines[4]).toBe(replaced[1])
    return { text, lines, replaced, z1: z1.id, z2: z2.id }
  }

  it('beside every other line at its clip but the handoffs, both lines are whole: label cut at 40, id, writer cut at 40, age, first line cut at 80', async () => {
    const p = await fullPacket(0)
    expect(p.replaced).toEqual([
      `  replaced in the lane's list by: resume pointer (${'k'.repeat(23)}… ${p.z1}, worktree:${'w'.repeat(30)}…, 24 hours old: "replaced the chapter: the importer moved to the other session, read this first.…". Read it before you resume.`,
      `  replaced in the lane's list by: resume pointer (${'k'.repeat(23)}… ${p.z2}, worktree:${'w'.repeat(30)}…, 24 hours old: "replaced the bookmark: the importer moved to the other session, read this first…". Read it before you resume.`,
    ])
    console.log(`the /clear packet with both replaced-by lines whole and no handoff: ${p.text.length} characters of ${PACKET_BUDGET_CHARS} (the two lines: ${p.replaced.map((l) => l.length).join(' + ')})`)
  })

  it('beside every other line at its clip, two handoffs among them, both lines give way to the id and the ask, and nothing after them is cut', async () => {
    const p = await fullPacket(3)
    expect(p.lines.filter((l) => l.startsWith('Handoff '))).toHaveLength(2)
    expect(p.lines).toContain('…and 1 more handoffs; search for them.')
    expect(p.replaced).toEqual([
      `  replaced in the lane's list by: ${p.z1}. Read it before you resume.`,
      `  replaced in the lane's list by: ${p.z2}. Read it before you resume.`,
    ])
    console.log(`the /clear packet with every line at its clip, two handoffs among them, and both replaced-by lines as ids: ${p.text.length} characters of ${PACKET_BUDGET_CHARS} (the two lines: ${p.replaced.map((l) => l.length).join(' + ')})`)
  })

  const LONGEST_KIND = '\u{1F600}'.repeat(80)
  it.each([
    ['a kind word of 19 letters on the opening line', { kind: 'consolidated-ruling' }, 1],
    ['the longest kind word the opening line shows', { kind: LONGEST_KIND }, 1],
    ['the longest kind word, and messages from other sessions', { kind: LONGEST_KIND, peers: true }, 1],
    ['the longest kind word, messages from other sessions, and handoffs stamped ahead of this clock', { kind: LONGEST_KIND, peers: true, ahead: true }, 0],
  ])('the same with %s: the handoffs give way to their count, and nothing after them is cut', async (_name, opts, named) => {
    // Neither the label nor the one line on the messages gives way: beside
    // them both id forms and two named handoffs pass the limit.
    const p = await fullPacket(3, opts)
    expect(p.replaced).toEqual([
      `  replaced in the lane's list by: ${p.z1}. Read it before you resume.`,
      `  replaced in the lane's list by: ${p.z2}. Read it before you resume.`,
    ])
    // The rest of the packet stands: the turns end where the messages' line
    // or the handoffs begin, and the handoffs' count is the line before the
    // record line.
    expect(p.lines.filter((l) => l.startsWith('Handoff '))).toHaveLength(named)
    expect(p.lines.at(-3)).toBe(named === 1 ? '…and 2 more handoffs; search for them.' : "3 handoffs, not named for the packet's room; search for them.")
    expect(p.lines.at(-3 - named)!.startsWith(named === 1 ? 'Handoff claimed from ' : '3 handoffs, ')).toBe(true)
    const before = p.lines.at(-4 - named)!
    if ('peers' in opts) expect(before).toBe("Messages from other sessions and teammates (not the developer): 5 messages since the bookmark, not listed for the packet's room; search for them.")
    else expect(before.startsWith('  - "turn 11: ')).toBe(true)
    console.log(`the same with ${_name}, ${named} handoffs named: ${p.text.length} characters of ${PACKET_BUDGET_CHARS}`)
  })

  it('a packet with live pointers does at its limit what it did before the two lines: the handoffs stay named', async () => {
    const p = await fullPacket(3, { live: true, kind: LONGEST_KIND, peers: true, ahead: true })
    expect(p.replaced).toEqual([])
    // Past its limit, so the step on the handoffs would be taken if it were
    // this packet's: it is cut at its end instead.
    expect(p.text).toContain('packet cut at its budget')
    expect(p.lines.filter((l) => l.startsWith('Handoff '))).toHaveLength(2)
  })

  it('the messages from other sessions give way before the two lines, which stay whole', async () => {
    const p = await fullPacket(0, { peers: true })
    expect(p.lines.some((l) => l.startsWith('Messages from other sessions') && l.includes("not listed for the packet's room"))).toBe(true)
    for (const l of p.replaced) expect(l).toContain('24 hours old: "replaced the ')
  })

  it.each([
    ['the briefs\' one line', [], 2600],
    ['a line that never gives way', ['k'.repeat(2600)], 0],
  ])('beside a run, %s is counted: the line gives way for it', async (_name, kept, one) => {
    const w = await world()
    const mine = await w.chapter('a', 'rework the importer', 7200)
    const theirs = await w.chapter('b', 'take over the importer', 3600, [mine.id])
    const open: PacketRun = { run: 'wf_0123abcd', label: null, total: 41, noStop: 0, lastHeard: null, notYetEnded: [] }
    const second = (lines: readonly string[], briefs: number): string => buildClearPacket(w.raw as never, ['a2', 'a'], w.now, localDateOf(new Date()), lines,
      { compose: (room) => composeRunsSection([open], room, w.now), briefs: { full: briefs, one: briefs } }).text.split('\n')[1]!
    expect(second([], 0)).toContain('"take over the importer"')
    expect(second(kept, one)).toBe(`  replaced in the lane's list by: ${theirs.id}. Read it before you resume.`)
  })

  it('beside an open run\'s section, both lines give way where the packet with that section at its least would pass the limit', async () => {
    // Without the run both lines are whole (above); the run's own line with
    // its counts and the line on reading a run never give way (D643, D539),
    // so the two lines do. The run's names take what is left.
    const p = await fullPacket(0, { open: {
      run: 'wf_0123abcd', label: null, total: 41, noStop: 0, lastHeard: null,
      notYetEnded: Array.from({ length: 40 }, (_, i) => ({ id: `agent-${String(i).padStart(4, '0')}`, label: null })),
    } })
    expect(p.replaced).toEqual([
      `  replaced in the lane's list by: ${p.z1}. Read it before you resume.`,
      `  replaced in the lane's list by: ${p.z2}. Read it before you resume.`,
    ])
    const line = p.lines.find((l) => l.startsWith('Workflow run "wf_0123abcd"'))!
    expect(line).toContain('41 subagents, 1 ended, 40 not yet ended')
    expect(line).toMatch(/Not yet ended: agent-0000, .* and \d+ more counted and not named\.$/)
    console.log(`the /clear packet with an open run's section, no handoff, both replaced-by lines as ids: ${p.text.length} characters of ${PACKET_BUDGET_CHARS}`)
  })

  it.each([
    ['the shortest label', undefined],
    ['the longest label', LONGEST_KIND],
  ])('beside an open run\'s section and two handoffs, under %s, both lines give way and the handoffs stay: such a packet is never cut, and passes the limit as it did before the two lines', async (label, kind) => {
    const open: PacketRun = { run: 'wf_0123abcd', label: null, total: 41, noStop: 0, lastHeard: null, notYetEnded: [] }
    const p = await fullPacket(3, { open, overLimit: true, ...(kind === undefined ? {} : { kind }) })
    expect(p.replaced).toEqual([
      `  replaced in the lane's list by: ${p.z1}. Read it before you resume.`,
      `  replaced in the lane's list by: ${p.z2}. Read it before you resume.`,
    ])
    expect(p.lines.filter((l) => l.startsWith('Handoff '))).toHaveLength(2)
    expect(p.lines.at(-3)).toBe('…and 1 more handoffs; search for them.')
    // Past the limit with neither of the two lines there at all.
    const without = p.text.length - p.replaced.reduce((n, l) => n + l.length + 1, 0)
    expect(without).toBeGreaterThan(PACKET_BUDGET_CHARS)
    console.log(`the /clear packet with an open run's section and two handoffs, ${label}, both replaced-by lines as ids: ${p.text.length} characters of ${PACKET_BUDGET_CHARS}, ${without} without the two lines`)
  })
})

describe('through the session-start hook (D1830)', () => {
  it('a session that ended and was resumed later is handed its chapter and the line at its next /clear', async () => {
    const w: CaptureWorld = { defer: (f) => { closers.push(f) } }
    await openCaptureWorld(w)
    const first = w.sessionId!
    const fire = (session: string, event: string, extra: Record<string, unknown>): Record<string, unknown> | null => {
      w.sessionId = session
      return hookJson(runHook(w, event === 'SessionEnd' ? 'session-end' : 'session-start', { hook_event_name: event, ...extra }).stdout)
    }
    const insertAs = async (session: string, content: string, metadata: Record<string, unknown>, supersedes?: string[]): Promise<Record<string, unknown>> => {
      const client = await mcpOver(w as never, { ccSessionId: session, projectDir: w.proj! })
      return parseToolResult(await client.callTool({ name: 'treecontext_insert', arguments: { content, metadata, ...(supersedes ? { supersedes } : {}) } }))
    }
    fire(first, 'SessionStart', { source: 'startup' })
    const mine = await insertAs(first, 'rework the importer', { next_session: true })
    expect(mine).toMatchObject({ writer: 'main', writer_src: 'self' })
    // The session ends; another starts in the same checkout and retires its chapter.
    fire(first, 'SessionEnd', { reason: 'prompt_input_exit' })
    const second = `cc-${randomBytes(6).toString('hex')}`
    fire(second, 'SessionStart', { source: 'startup' })
    const theirs = await insertAs(second, 'take over the importer', { next_session: true }, [String(mine['node_id'])])
    expect(theirs).toMatchObject({ writer: 'main', writer_src: 'self', superseded: [mine['node_id']] })
    fire(second, 'SessionEnd', { reason: 'prompt_input_exit' })
    // The first session is resumed under its own id, then cleared.
    fire(first, 'SessionStart', { source: 'resume' })
    const cleared = `cc-${randomBytes(6).toString('hex')}`
    const out = fire(cleared, 'SessionStart', { source: 'clear' })
    const packet = String((out?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext'] ?? '').split('\n')
    expect(packet[0]!.startsWith(`Chapter summary, 0 minutes old (id ${String(mine['node_id'])}): rework the importer`), packet.join('\n')).toBe(true)
    expect(packet[1]).toBe(`  replaced in the lane's list by: chapter summary ${String(theirs['node_id'])}, main, 0 minutes old: "take over the importer". Read it before you resume.`)
  }, 120_000)
})
