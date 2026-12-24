import { describe, it, expect, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../src/server/server.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent, SESSION_LINK_PREFIX, type GitSelf } from '../src/persistence/session-registry.js'
import type { QueryOptions } from '../src/core/types.js'
import { Gen, PROMPTS, SAID, TOPICS, ORIENTATION_QUERY } from '../bench/fixtures/mature-journal/shape.js'

/**
 * The last place of a lane's relevance page goes to the newest live pointer
 * that is not a bookmark (D1776, amending D374; D1777), at the library, one
 * condition a test. The two journal-orchestration scenarios tagged `@D1776`
 * hold the same promise through the hooks and the server's own tools.
 */

const defers: Array<() => Promise<void> | void> = []
afterEach(async () => { vi.restoreAllMocks(); for (const d of defers.splice(0).reverse()) await d() })

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/r', toplevel: '/r', commonDir: '/r/.git' }
const FUSED = { recencyWeight: 0.25 }
const T0 = Math.floor(Date.now() / 1000)
/** The words of the search; a pointer of these tests shares `omega` alone. */
const Q = 'omega next step the doctor table'

interface World {
  s: FlatStore
  db: DatabaseSync
  /** A live pointer of `session`'s own agent, `ago` seconds old. */
  pointer: (text: string, ago: number, meta?: Record<string, unknown>) => Promise<string>
  /** `n` captured turns of session `m` that match Q better than any pointer. */
  turns: (n: number) => Promise<void>
  page: (opts?: QueryOptions, q?: string) => Promise<string[]>
}

async function world(): Promise<World> {
  const root = mkdtempSync(join(tmpdir(), 'tc-seat-'))
  const db = new DatabaseSync(join(root, 'treecontext.db'))
  const s = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  defers.push(async () => { await s.close(); db.close(); rmSync(root, { recursive: true, force: true }) })
  for (const id of ['m', 'n', 'm0', 'm1']) registerSelf(db as never, id, MAIN, 100)
  return {
    s, db,
    pointer: async (text, ago, meta = {}) => (await s.insert(text, {
      metadata: { session_id: 'm', next_session: true, _writer: 'main', _writer_src: 'self', ...meta }, createdAt: T0 - ago,
    })).nodeId,
    turns: async (n) => {
      for (let i = 0; i < n; i++) {
        await s.insert(`omega next step ${i}: the doctor table rows`, {
          metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: T0 - 600 + i,
        })
      }
    },
    page: async (opts = {}, q = Q) => (await s.query(q, { topK: 3, lane: 'main', ...FUSED, ...opts })).map((h) => h.nodeId),
  }
}

describe('the last place of the page goes to the newest live pointer that is not a bookmark (D1776)', () => {
  it('an older live decision on the page does not stand in for the newest pointer', async () => {
    const w = await world()
    const decision = await w.pointer('omega next step the doctor table', 500, { kind: 'decision' })
    const plan = await w.pointer('plan: omega, and a good many other words that make this one a weaker match', 300)
    await w.turns(6)
    // The decision is on the page by its own words, the plan is not.
    const earned = await w.page({ chapterPlacement: false })
    expect(earned).toContain(decision)
    expect(earned).not.toContain(plan)
    expect(await w.page()).toEqual([...earned.slice(0, 2), plan])
  })

  it('the newest takes it, not the older pointer that shares more words with the search', async () => {
    const w = await world()
    const old = await w.pointer('plan: omega, the table', 86_400)
    const plan = await w.pointer('plan: omega, and a good many other words that make this one a weaker match', 3600)
    await w.turns(6)
    const wide = await w.page({ topK: 50, chapterPlacement: false })
    expect(wide.indexOf(old)).toBeGreaterThan(2)
    expect(wide.indexOf(plan)).toBeGreaterThan(wide.indexOf(old))
    expect((await w.page())[2]).toBe(plan)
  })

  it('the newest takes it from past the candidate pool, though the pool or the page holds an older one', async () => {
    const w = await world()
    const old = await w.pointer('omega next step the doctor table: the old plan', 700)
    const plan = await w.pointer('plan: omega, and a good many other words that make this one a weaker match', 300)
    await w.turns(60)
    // The pool of 50 holds the old one and not the plan.
    const pool = await w.page({ topK: 50, recencyWeight: 0, chapterPlacement: false })
    expect(pool).toContain(old)
    expect(pool).not.toContain(plan)
    const hits = await w.s.query(Q, { topK: 3, lane: 'main', ...FUSED })
    expect(hits).toHaveLength(3)
    expect(hits[2]!.nodeId).toBe(plan)
    // Its own score, as a page wide enough to hold it gives it.
    const wide = await w.s.query(Q, { topK: 100, lane: 'main', ...FUSED })
    expect(hits[2]!.similarity).toBe(wide.find((h) => h.nodeId === plan)!.similarity)
  })

  it('a decision that is the newest takes it, not the older chapter; a newer bookmark never does', async () => {
    const w = await world()
    const chapter = await w.pointer('chapter: omega', 7200)
    const decision = await w.pointer('omega decided', 3600, { kind: 'decision' })
    const bookmark = await w.pointer('omega bookmark', 1800, { kind: 'bookmark' })
    await w.turns(6)
    const page = await w.page()
    expect(page[2]).toBe(decision)
    expect(page).not.toContain(chapter)
    expect(page).not.toContain(bookmark)
  })

  it('never takes the first place, and a page of one keeps its best hit, cut there by the adaptive count too', async () => {
    const w = await world()
    const plan = await w.pointer('plan: omega', 3600)
    await w.turns(6)
    const earned = await w.page({ chapterPlacement: false })
    expect(await w.page({ topK: 2 })).toEqual([earned[0], plan])
    expect(await w.page({ topK: 1 })).toEqual([earned[0]])
    const one = await w.s.insert('zircon '.repeat(12), { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, sourceLabel: 'auto-capture', createdAt: T0 - 5 })
    const weak = await w.pointer(`plan: ${'other words of the plan '.repeat(40)} zircon`, 100)
    let returnedK = -1
    const cut = await w.page({ topK: 3, recencyWeight: 0, adaptive: true, adaptiveMax: 6, onAdaptive: (a) => { returnedK = a.returnedK } }, 'zircon')
    expect(returnedK).toBe(1)
    expect(cut).toEqual([one.nodeId])
    expect(cut).not.toContain(weak)
  })

  it('never past the filters and never on a temporal listing', async () => {
    const w = await world()
    const plan = await w.pointer('plan: omega', 3600)
    await w.turns(6)
    for (const extra of [{ metadataFilter: { role: 'user' } }, { timeRange: { after: T0 - 1200 } }, { sortBy: 'reverse_chronological' as const, recencyWeight: 0 }]) {
      const page = await w.page(extra)
      expect(page, JSON.stringify(extra)).toHaveLength(3)
      expect(page, JSON.stringify(extra)).not.toContain(plan)
    }
  })
})

describe('the session\'s own pointer before a newer one of another session in the checkout (D1776, D216)', () => {
  it('reads the whole /clear chain of the session that searches, then the checkout', async () => {
    const w = await world()
    const mine = await w.pointer('plan: omega of the first', 7200, { session_id: 'm0' })
    const theirs = await w.pointer('plan: omega of the other', 3600, { session_id: 'n' })
    await w.turns(6)
    const link = w.db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)')
    // m0 cleared into m1, m1 into m: two links back.
    link.run(`${SESSION_LINK_PREFIX}m`, JSON.stringify('m1'))
    link.run(`${SESSION_LINK_PREFIX}m1`, JSON.stringify('m0'))
    expect((await w.page({ laneSession: 'm' }))[2]).toBe(mine)
    expect((await w.page({ laneSession: 'n' }))[2]).toBe(theirs)
    // A session with none of its own, and a caller that names no session: the checkout's newest.
    expect((await w.page({ laneSession: 'elsewhere' }))[2]).toBe(theirs)
    expect((await w.page())[2]).toBe(theirs)
  })

  it('of the chain\'s own pointers the newest, whichever session of the chain wrote it', async () => {
    const w = await world()
    await w.pointer('plan: omega, the next table', 7200, { session_id: 'm' })
    const later = await w.pointer('plan: omega, and a good many other words beside it', 5400, { session_id: 'm1' })
    await w.pointer('plan: omega of the other', 3600, { session_id: 'n' })
    await w.turns(6)
    w.db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`${SESSION_LINK_PREFIX}m`, JSON.stringify('m1'))
    expect((await w.page({ laneSession: 'm' }))[2]).toBe(later)
  })
})

describe('the session\'s own pointer first where every plan is past the candidate pool (D1776)', () => {
  it('each session of the checkout gets its own, though another\'s is newer', async () => {
    const w = await world()
    const mine = await w.pointer('plan: omega, and a good many other words that make this one a weaker match', 7200)
    const theirs = await w.pointer('plan: omega, and a good many other words of the other session beside it', 3600, { session_id: 'n' })
    await w.turns(60)
    // The pool of 50 holds neither.
    const pool = await w.page({ topK: 50, recencyWeight: 0, chapterPlacement: false })
    expect(pool).toHaveLength(50)
    expect(pool).not.toContain(mine)
    expect(pool).not.toContain(theirs)
    expect((await w.page({ laneSession: 'm' }))[2]).toBe(mine)
    expect((await w.page({ laneSession: 'n' }))[2]).toBe(theirs)
  })
})

describe('the query tool names the session that searches (D1776)', () => {
  it('for the session\'s own agent, and for a caller answered as the session\'s own agent because it cannot be told apart', async () => {
    const w = await world()
    const mine = await w.pointer('plan: omega of the first', 7200)
    await w.pointer('plan: omega of the other', 3600, { session_id: 'n' })
    await w.turns(6)
    const server = createServer(w.s, { ccSessionId: 'm' })
    const client = new Client({ name: 'seat', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.connect(st)
    await client.connect(ct)
    defers.push(async () => { await client.close(); await server.close() })
    const search = async (): Promise<{ results: Array<{ nodeId: string }>; scope: Record<string, unknown> }> => {
      const r = await client.callTool({ name: 'treecontext_query', arguments: { query: Q } }) as { content: Array<{ text: string }> }
      return JSON.parse(r.content[0]!.text) as { results: Array<{ nodeId: string }>; scope: Record<string, unknown> }
    }
    const own = await search()
    expect(own.scope).toMatchObject({ lane: 'main' })
    expect(own.scope['caller']).toBeUndefined()
    expect(own.results.map((h) => h.nodeId)[2]).toBe(mine)
    // Two subagents of a workflow live in the session: the caller could be any of the three (D646).
    for (const a of ['w1', 'w2']) registerSubagent(w.db as never, 'm', a, 'workflow-subagent', MAIN, T0 - 50)
    w.db.prepare("UPDATE session_registry SET workflow_run = 'r1' WHERE session_id = 'm' AND agent_id != ''").run()
    const untold = await search()
    expect(String(untold.scope['caller'])).toMatch(/^the caller could not be told apart: /)
    expect(untold.results.map((h) => h.nodeId)[2]).toBe(mine)
  })
})

describe('the pointer must share a word with the search (D1776, D1777)', () => {
  it('a page the search\'s words fill without the pointer is left as it is', async () => {
    const w = await world()
    const plan = await w.pointer('plan: something else entirely', 3600)
    for (const n of [6, 60]) {
      await w.turns(n)
      const page = await w.page()
      expect(page).toEqual(await w.page({ chapterPlacement: false }))
      expect(page).not.toContain(plan)
    }
  })

  it('where the newest shares no word, the next newest that does takes the place, the session\'s own chain first', async () => {
    const w = await world()
    const old = await w.pointer('plan: omega, the table', 86_400 * 2)
    const matched = await w.pointer('plan: omega', 86_400)
    const silent = await w.pointer('plan: something else entirely', 3600)
    await w.turns(6)
    expect((await w.page())[2]).toBe(matched)
    const theirs = await w.pointer('plan: omega of the other', 1800, { session_id: 'n' })
    expect((await w.page({ laneSession: 'm' }))[2]).toBe(matched)
    expect((await w.page({ laneSession: 'n' }))[2]).toBe(theirs)
    const pages = [...await w.page({ laneSession: 'm' }), ...await w.page({ laneSession: 'n' })]
    for (const id of [old, silent]) expect(pages).not.toContain(id)
  })
})

describe('what the seat costs', () => {
  it('prepares and runs no more statements beside forty pointers than beside two', async () => {
    const w = await world()
    await w.pointer('omega next step the doctor table: the old plan', 700)
    await w.pointer('plan: omega, and a good many other words that make this one a weaker match', 300)
    await w.turns(60)
    await w.page({ laneSession: 'm' })
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare')
    const count = async (): Promise<number> => { spy.mockClear(); await w.page({ laneSession: 'm' }); return spy.mock.calls.length }
    const two = await count()
    for (let i = 0; i < 38; i++) await w.pointer(`finding ${i} on something else`, 280 - i)
    expect(await count()).toBe(two)
  })

  /** The cost the owner accepted (recs-reads, Part 1 item 1: "about 2 in 80 ordinary lookups lose their third hit"),
   *  read as the note read it: each of 80 developer turns used as a search in its own lane, whether its own row is
   *  still on the page of three, and against the rule before D1776 (the best-ranked own pointer, only where the page
   *  holds none). The corpus is the mature journal's own vocabulary: one lane, twenty sessions, forty live pointers
   *  (the owner's lane held thirty-nine). Each page is also read with no seat at all, so the whole cost of keeping a
   *  place for a plan is on record beside the part this rule adds. */
  it('of 80 ordinary lookups in a lane of forty live pointers, no more than two lose the row they look for to the change', async () => {
    const w = await world()
    const g = new Gen(0x5ea7)
    const prompts: Array<{ id: string; text: string }> = []
    const pointers = new Set<string>()
    let newest = ''
    for (let k = 0; k < 20; k++) {
      const t = TOPICS[k % TOPICS.length]!
      const at = T0 - (20 - k) * 86_400
      registerSelf(w.db as never, `d${k}`, MAIN, at)
      for (let i = 0; i < 4; i++) {
        const text = `${g.fill(t, PROMPTS[(k * 4 + i) % PROMPTS.length]!)} ${g.sentence(t, 6)}`
        const meta = (role: string): Record<string, unknown> => ({ source: 'auto-capture', role, session_id: `d${k}` })
        prompts.push({ id: (await w.s.insert(text, { metadata: meta('user'), sourceLabel: 'auto-capture', createdAt: at + i * 600 })).nodeId, text })
        await w.s.insert(`${g.fill(t, SAID[i % SAID.length]!)} ${g.sentence(t, 12)}`, { metadata: meta('assistant'), sourceLabel: 'auto-capture', createdAt: at + i * 600 + 60 })
        await w.s.insert(g.sentence(t, 40), { metadata: { ...meta('tool'), tool_name: 'Bash' }, sourceLabel: 'auto-capture', createdAt: at + i * 600 + 30 })
      }
      for (const [j, kind] of (['decision', 'finding'] as const).entries()) {
        const last = k === 19 && j === 1
        const id = await w.pointer(last ? t.checkpoint : `${t[kind]} ${g.sentence(t, 8)}`, T0 - at - 3000 - j, { session_id: `d${k}`, ...(last ? {} : { kind }) })
        pointers.add(id)
        if (last) newest = id
      }
    }
    expect([prompts.length, pointers.size]).toEqual([80, 40])
    const has = (page: string[], id: string): number => (page.includes(id) ? 1 : 0)
    const own = { noSeat: 0, before: 0, now: 0 }
    let took = 0
    let changed = 0
    let lost = 0
    let next = 0
    for (const p of prompts) {
      const earned = await w.page({ chapterPlacement: false }, p.text)
      const deep = await w.page({ topK: 400, chapterPlacement: false }, p.text)
      const best = deep.find((id) => pointers.has(id))
      // A model of the rule before D1776, not the old code: a page of 400 draws a wider pool than the old query's,
      // so fusion ranks the pointers differently and `changed` is the model's number.
      const before = earned.some((id) => pointers.has(id)) || best === undefined ? earned : [...earned.slice(0, 2), best]
      const page = await w.page({ laneSession: 'd19' }, p.text)
      // The seat changes the last place alone.
      expect(page.slice(0, 2)).toEqual(earned.slice(0, 2))
      if (page[2] !== earned[2]) { took++; if (page[2] !== newest) next++ }
      if (page[2] !== before[2]) changed++
      own.noSeat += has(earned, p.id); own.before += has(before, p.id); own.now += has(page, p.id)
      if (has(before, p.id) === 1 && has(page, p.id) === 0) lost++
    }
    console.error(`[seat] 80 lookups: the seat took the last place of ${took} (${next} of them by a pointer after the newest, which shares no word), and changed the page the rule before D1776 gave for ${changed}; own row on the page of three: ${own.noSeat} with no seat, ${own.before} before D1776, ${own.now} now; lost to the change ${lost}`)
    expect(took).toBeGreaterThan(0)
    expect(changed).toBeGreaterThan(0)
    expect(own.noSeat).toBeGreaterThan(60)
    expect(lost).toBeLessThanOrEqual(2)
    // What the place buys: the orientation search of the same lane shows its newest plan.
    expect(await w.page({ laneSession: 'd19' }, ORIENTATION_QUERY)).toContain(newest)
  })
})
