import { describe, it, expect, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { registerSelf, registerSubagent, SESSION_LINK_PREFIX, type GitSelf } from '../../src/persistence/session-registry.js'
import { SUBAGENT_SUMMARY_KIND } from '../../src/run-kinds.js'
import type { QueryResult } from '../../src/core/types.js'
import {
  ACCEPT, acceptanceOf, doubledOn, measureCopy, measureStartReads, renderReport, spreadOf, type StartReadsReport,
} from '../../bench/start-reads.js'
import { ORIENTATION_QUERY } from '../../bench/fixtures/mature-journal/shape.js'
import { buildMatureJournal, scratchFile } from '../../bench/fixtures/mature-journal/index.js'
import { tsxArgv } from '../journal/proc.js'
import { sandboxedSpawnEnv } from '../helpers/cli-spawn.js'

/**
 * The start-reads instrument (D1763) on a store this test generates: the
 * counts it reports, that it never writes the store it is given, and that
 * nothing the store holds as text (an entry, a pointer's words, a path, a
 * worktree's name, a kind word that is not a plain slug) reaches its output.
 */

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/home/someone/repo', toplevel: '/home/someone/repo', commonDir: '/home/someone/repo/.git' }
const WT: GitSelf = { worktree: 'secret-worktree-name', branch: 'b', cwd: '/home/someone/wt', toplevel: '/home/someone/wt', commonDir: '/home/someone/repo/.git' }
/** Words no output of the instrument may carry. */
const FORBIDDEN = ['zqxvmark', 'secret-worktree-name', '/home/someone', 'Odd Kind With Spaces', 'agentzed']

/** A number as letters, so a word made with it is one token of its own. */
const letters = (n: number): string => String(n).replace(/\d/g, (d) => 'abcdefghij'[Number(d)]!)

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

/** A store of two placed lanes (main, a worktree), live pointers of several kinds, 90 captured developer turns,
 *  a hand-back's summary beside its delivered envelope, and two subagent lanes never stopped, one of a session
 *  registered before the schema stamp. */
async function generate(): Promise<{ file: string; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-sr-test-'))
  dirs.push(dir)
  const file = join(dir, 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, retentionInterval: 1_000_000 })
  const raw = new DatabaseSync(file)
  registerSelf(raw as never, 's-old', MAIN, 100)
  raw.prepare("UPDATE session_registry SET started_schema = NULL WHERE session_id = 's-old'").run()
  registerSubagent(raw as never, 's-old', 'agold', 'workflow-subagent', MAIN, 101)
  raw.prepare("UPDATE session_registry SET started_schema = NULL WHERE agent_id = 'agold'").run()
  registerSelf(raw as never, 's-main', MAIN, 1000)
  registerSubagent(raw as never, 's-main', 'agnew', 'workflow-subagent', MAIN, 1001)
  registerSelf(raw as never, 's-wt', WT, 1002)
  raw.close()
  const now = Math.floor(Date.now() / 1000)
  const at = (daysAgo: number): number => now - Math.round(daysAgo * 86400)
  // The main lane's pointers: an old chapter (no kind), a newer decision, a newest bookmark.
  await store.insert('zqxvmark working next step chapter about the valve', { createdAt: at(5), metadata: { session_id: 's-main', next_session: true } })
  await store.insert('zqxvmark decision about retention', { createdAt: at(2), metadata: { session_id: 's-main', next_session: true, kind: 'decision' } })
  await store.insert('zqxvmark bookmark', { createdAt: at(1), metadata: { session_id: 's-main', next_session: true, kind: 'bookmark' } })
  // The worktree's: one pointer whose kind is no plain slug.
  await store.insert('zqxvmark worktree plan', { createdAt: at(3), metadata: { session_id: 's-wt', next_session: true, kind: 'Odd Kind With Spaces' } })
  // A hand-back and its envelope, both about the orientation words.
  await store.insert('zqxvmark working next step: the report of the subagent', {
    createdAt: at(0.5), metadata: { session_id: 's-main', kind: SUBAGENT_SUMMARY_KIND, _writer_agent_id: 'agentzed', run: 'r1' },
  })
  await store.insert('<agent-message from="agentzed">\n[Subagent hand-back] working next step: the report of the subagent</agent-message>', {
    createdAt: at(0.4), sourceLabel: 'auto-capture', metadata: { session_id: 's-main', source: 'auto-capture', role: 'user' },
  })
  // 90 captured developer turns of the main lane, each with its own words.
  for (let i = 0; i < 90; i++) {
    await store.insert(`zqxvmark${letters(i)} ${['lathe', 'spindle', 'chuck', 'tailstock', 'collet'].map((w) => w + letters(i)).join(' ')}`, {
      createdAt: at(10 + i / 10), sourceLabel: 'auto-capture', metadata: { session_id: 's-main', source: 'auto-capture', role: 'user' },
    })
  }
  await store.close()
  return { file, dir }
}

describe('the start-reads instrument on a generated store', () => {
  it('reports the lanes, the seat target, the prompts, the packets and the old lanes as counts', async () => {
    const { file } = await generate()
    const r = await measureStartReads(file)
    expect(r.store).toMatchObject({ placedLanes: 2, selfSessions: 3 })
    const main = r.lanes.find((l) => l.lane === 'main')!
    expect(main.livePointers).toBe(3)
    // The target is the newest live pointer that is not a bookmark and shares a word with the orientation query (D1776,
    // D1777): the chapter of no kind, since the newer decision shares none, which is counted.
    expect(main.target).toMatchObject({ kind: 'none', olderChapterLike: false, preferredUnmatched: 1, onPage: true })
    expect(main.target!.rank).not.toBeNull()
    expect(main.target!.ageDays).toBeGreaterThanOrEqual(4.9)
    expect(main.target!.ageDays).toBeLessThanOrEqual(5.1)
    expect(main.page.length).toBeGreaterThan(0)
    expect(main.statusBytes).toBeGreaterThan(100)
    expect(main.startupPacketChars).toBeGreaterThan(50)
    const wt = r.lanes.find((l) => l.lane.startsWith('worktree#'))!
    expect(wt.lane).toMatch(/^worktree#[0-9a-f]{6}$/)
    expect(wt.target).toMatchObject({ kind: 'other', olderChapterLike: false })
    expect(r.statusAllBytes).toBeGreaterThan(100)
    // 90 turns plus the envelope's: every k-th, k = 1, so 80 sampled; each finds its own row on the page of three.
    expect(r.prompts.sampled).toBe(80)
    expect(r.prompts.ownAt3).toBe(80)
    expect(r.prompts.onPageBits).toBe('1'.repeat(80))
    // The clear packets: the sessions have no chain links, so one chain each.
    expect(r.clear.chains).toBe(3)
    expect(r.clear.all.n).toBe(3)
    // Lanes never stopped: the old session's is from before the stamp (C7), the new one's is not.
    expect(r.notYetEnded).toMatchObject({ live: 2, liveBeforeBeta5: 1, liveSinceBeta5: 1, liveOfUnstampedSession: 1 })
  })

  it('counts a report the page shows twice: the summary and the envelope that delivered it', async () => {
    const { file } = await generate()
    const r = await measureStartReads(file)
    const main = r.lanes.find((l) => l.lane === 'main')!
    expect(main.page.map((p) => p.kind)).toEqual(expect.arrayContaining(['summary', 'developer']))
    expect(main.doubledOnPage).toBe(1)
  })

  it('never writes the store it is given', async () => {
    const { file } = await generate()
    const before = { hash: sha(file), mtime: statSync(file).mtimeMs, size: statSync(file).size }
    await measureStartReads(file)
    expect({ hash: sha(file), mtime: statSync(file).mtimeMs, size: statSync(file).size }).toEqual(before)
  })

  it('prints no entry text, no worktree name, no path and no kind word that is not a plain slug', async () => {
    const { file, dir } = await generate()
    const r = await measureStartReads(file)
    const text = renderReport(r) + JSON.stringify(r)
    for (const word of FORBIDDEN) expect(text, word).not.toContain(word)
    expect(text).not.toContain(dir)
    expect(text).not.toContain(file)
    // No node id (a UUID) either.
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/)
  })

  it('fails on a store whose seat target is off the page, and does not on one that shows it', async () => {
    const { file } = await generate()
    const r = await measureStartReads(file)
    const line = (rep: StartReadsReport, name: string): string => acceptanceOf(rep).find((a) => a.name.startsWith(name))!.verdict
    const forced = (onPage: boolean): StartReadsReport => ({ ...r, lanes: r.lanes.map((l) => ({ ...l, target: l.target ? { ...l.target, onPage } : null })) })
    expect(line(forced(false), "the seat's pointer")).toBe('FAIL')
    expect(line(forced(true), "the seat's pointer")).toBe('PASS')
  })
})

/** A store of one main lane built from `fill`, for the measurement's edges. */
async function smallStore(fill: (store: FlatStore, at: (d: number) => number) => Promise<void>): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-sr-small-'))
  dirs.push(dir)
  const file = join(dir, 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, retentionInterval: 1_000_000 })
  const raw = new DatabaseSync(file)
  registerSelf(raw as never, 's-main', MAIN, 1000)
  // Sessions of the same checkout, so that a session's newer bookmark does not supersede its own older one.
  for (let i = 0; i < 25; i++) registerSelf(raw as never, `s-b${i}`, MAIN, 900 + i)
  raw.close()
  const now = Math.floor(Date.now() / 1000)
  await fill(store, (d) => now - Math.round(d * 86400))
  await store.close()
  return file
}

describe('the seat target, on and off the page', () => {
  it('reads rank and onPage: a target that shares the orientation words is ranked and on the page, one that shares none is neither', async () => {
    const ranked = await smallStore(async (store, at) => {
      await store.insert(ORIENTATION_QUERY, { createdAt: at(1), metadata: { session_id: 's-main', next_session: true, kind: 'chapter' } })
    })
    const on = (await measureStartReads(ranked)).lanes[0]!.target!
    expect(on.onPage).toBe(true)
    expect(on.rank).toBe(1)
    const unranked = await smallStore(async (store, at) => {
      await store.insert('zqxvmark', { createdAt: at(1), metadata: { session_id: 's-main', next_session: true, kind: 'chapter' } })
      // Newer entries that match the orientation words fill the page of three.
      for (let i = 0; i < 6; i++) {
        await store.insert(`${ORIENTATION_QUERY} ${letters(i)}`, { createdAt: at(0.5 - i / 100), metadata: { session_id: 's-main', next_session: true, kind: 'decision' } })
      }
    })
    const lane = (await measureStartReads(unranked)).lanes[0]!
    // The newest non-bookmark pointer is a decision; its rank is a position behind or on the page, and onPage says which.
    expect(lane.target!.kind).toBe('decision')
    expect(lane.target!.onPage).toBe(lane.target!.rank !== null && lane.target!.rank <= 3)
    const off = await smallStore(async (store, at) => {
      for (let i = 0; i < 6; i++) {
        await store.insert(`${ORIENTATION_QUERY} ${letters(i)}`, { createdAt: at(2 + i / 100), metadata: { session_id: 's-main' } })
      }
      await store.insert('zzqq unrelated vocabulary only', { createdAt: at(0.1), metadata: { session_id: 's-main', next_session: true, kind: 'chapter' } })
    })
    const t = (await measureStartReads(off)).lanes[0]!.target!
    expect(t.onPage).toBe(false)
    expect(t.rank).toBeNull()
  })
})

describe('pointers past the cap of twenty that status shows', () => {
  it('counts every live pointer and finds an older chapter behind more than twenty newer ones', async () => {
    const file = await smallStore(async (store, at) => {
      await store.insert('the old chapter', { createdAt: at(30), metadata: { session_id: 's-main', next_session: true } })
      for (let i = 0; i < 21; i++) {
        await store.insert(`the finding ${letters(i)}`, { createdAt: at(20 - i / 10), metadata: { session_id: 's-main', next_session: true, kind: 'finding' } })
      }
    })
    const lane = (await measureStartReads(file)).lanes[0]!
    expect(lane.livePointers).toBe(22)
    expect(lane.target!.kind).toBe('finding')
    expect(lane.target!.olderChapterLike).toBe(true)
  })

  it('finds the target behind twenty-five newer bookmarks', async () => {
    const file = await smallStore(async (store, at) => {
      await store.insert('the decision', { createdAt: at(30), metadata: { session_id: 's-main', next_session: true, kind: 'decision' } })
      for (let i = 0; i < 25; i++) {
        await store.insert(`bookmark ${letters(i)}`, { createdAt: at(20 - i / 10), metadata: { session_id: `s-b${i}`, next_session: true, kind: 'bookmark' } })
      }
    })
    const lane = (await measureStartReads(file)).lanes[0]!
    expect(lane.livePointers).toBe(26)
    expect(lane.target).not.toBeNull()
    expect(lane.target!.kind).toBe('decision')
  })
})

describe('the acceptance lines', () => {
  const base: StartReadsReport = {
    store: { nodes: 10, livePointers: 1, placedLanes: 1, selfSessions: 1 },
    lanes: [{ lane: 'main', livePointers: 1, target: { kind: 'chapter', ageDays: 0, rank: 1, onPage: true, olderChapterLike: false, preferredUnmatched: 0 }, page: [], doubledOnPage: 0, statusBytes: 20000, startupPacketChars: 1 }],
    statusAllBytes: 20000,
    prompts: { sampled: 80, ownAt1: 50, ownAt3: 70, doubledPages: 0, sampleHash: 'abc', onPageBits: '1'.repeat(70) + '0'.repeat(10) },
    clear: { chains: 0, all: spreadOf([]), withRuns: spreadOf([]) },
    notYetEnded: { lanesListed: 0, live: 0, liveBeforeBeta5: 0, liveSinceBeta5: 0, liveOfUnstampedSession: 0 },
  }

  it('leaves the comparisons with today unmeasured until a baseline is given, and the rest measured', () => {
    expect(acceptanceOf(base).find((a) => a.name === 'no page shows one report twice')!.verdict).toBe('PASS')
    expect(acceptanceOf(base).filter((a) => a.verdict === 'UNMEASURED').map((a) => a.name)).toEqual([
      `no more than ${ACCEPT.promptDrops} of 80 sampled prompts drop off their page`,
      "status in the main checkout at most 40% of today's size",
    ])
    // 20000 bytes is over the 10 KB line.
    expect(acceptanceOf(base).find((a) => a.name.endsWith('at most 10 KB'))!.verdict).toBe('FAIL')
  })

  it('counts a drop against the baseline prompt by prompt, and allows two', () => {
    const lost = (n: number): StartReadsReport => ({ ...base, prompts: { ...base.prompts, ownAt3: 70 - n, onPageBits: '1'.repeat(70 - n) + '0'.repeat(10 + n) } })
    const drops = (r: StartReadsReport): string => acceptanceOf(r, base).find((a) => a.name.includes('drop off'))!.verdict
    expect(drops(lost(2))).toBe('PASS')
    expect(drops(lost(3))).toBe('FAIL')
  })

  it('holds the status to 40% of the baseline and to 10 KB', () => {
    const at = (bytes: number): StartReadsReport => ({ ...base, lanes: base.lanes.map((l) => ({ ...l, statusBytes: bytes })) })
    const share = (r: StartReadsReport): string => acceptanceOf(r, base).find((a) => a.name.includes('40%'))!.verdict
    expect(share(at(8000))).toBe('PASS')
    expect(share(at(8001))).toBe('FAIL')
    expect(acceptanceOf(at(10240)).find((a) => a.name.endsWith('at most 10 KB'))!.verdict).toBe('PASS')
    expect(acceptanceOf(at(10241)).find((a) => a.name.endsWith('at most 10 KB'))!.verdict).toBe('FAIL')
  })
})

// The synthetic arm: the mature-journal generator with one subagent hand-back a session, through the real hooks.
describe('the synthetic arm (one hand-back a session)', () => {
  const recipe = {
    hookArgv: (script: string) => tsxArgv(script),
    hookEnv: (home: string) => sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') }),
  }

  it('adds a stopped subagent lane with its summary and the delivered envelope to every session, and is read as counts only', async () => {
    const scratch = scratchFile('tc-sr-synth-')
    try {
      const journal = await buildMatureJournal(scratch.file, { ...recipe, handBacks: true })
      for (let k = 0; k < 6; k++) {
        expect(journal.ids[`s${k}:summary`], `session ${k}'s summary`).toBeTruthy()
        expect(journal.ids[`s${k}:envelope`], `session ${k}'s envelope`).toBeTruthy()
      }
      const raw = new DatabaseSync(scratch.file, { readOnly: true })
      const kindCount = (kind: string): number =>
        Number((raw.prepare("SELECT COUNT(*) AS c FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?").get(kind) as { c: number }).c)
      // The summary is the hook's own row of the stop (a subagent's, by its agent id); the envelope is marked the client's.
      expect([kindCount('subagent-summary'), kindCount('client-envelope')]).toEqual([6, 6])
      raw.close()
      const r = await measureCopy(scratch.file, Math.floor(Date.now() / 1000))
      expect(r.lanes.map((l) => l.lane)).toEqual(['main'])
      expect(r.notYetEnded.lanesListed).toBe(6)
      expect(r.notYetEnded.live).toBe(0)
      const text = renderReport(r) + JSON.stringify(r)
      expect(text).not.toContain('HAND-BACK')
      expect(text).not.toContain('agent-mature')
    } finally {
      scratch.remove()
    }
  }, 280_000)
})

describe('doubledOn', () => {
  const hit = (nodeId: string, content: string, metadata: Record<string, unknown> | null): QueryResult =>
    ({ nodeId, content, summary: '', similarity: 0, depth: 0, isLeaf: true, createdAt: 0, metadata, ancestorChain: [] })
  const summary = hit('s', 'the report', { kind: SUBAGENT_SUMMARY_KIND, _writer_agent_id: 'a1', run: 'run-1' })
  const delivered = hit('e', '<agent-message from="a1">\n[Subagent hand-back] the report</agent-message>', { source: 'auto-capture', role: 'user' })

  it('matches an agent-message envelope to the summary of the same subagent', () => {
    expect(doubledOn([summary, delivered], new Map())).toBe(1)
    expect(doubledOn([delivered], new Map())).toBe(0)
    expect(doubledOn([summary], new Map())).toBe(0)
  })
  it('matches a workflow\'s task notification to a summary of the run its task launched', () => {
    const note = hit('n', '<task-notification>\n<task-id>t1</task-id>\n<tool-use-id>u</tool-use-id>\n<status>completed</status>\n</task-notification>', { source: 'auto-capture', role: 'user' })
    const ofRun = hit('r', 'the report', { kind: SUBAGENT_SUMMARY_KIND, _writer_agent_id: 'other', run: 'run-1' })
    expect(doubledOn([ofRun, note], new Map([['t1', 'run-1']]))).toBe(1)
    expect(doubledOn([ofRun, note], new Map([['t1', 'run-2']]))).toBe(0)
    expect(doubledOn([ofRun, note], new Map())).toBe(0)
  })
  it('does not match another subagent', () => {
    expect(doubledOn([{ ...summary, metadata: { ...summary.metadata, _writer_agent_id: 'a2' } }, delivered], new Map())).toBe(0)
  })
})

describe('spreadOf', () => {
  it('reads the spread and the count over the budget', () => {
    expect(spreadOf([100, 200, 300, 4000], 3000)).toMatchObject({ n: 4, min: 100, max: 4000, overBudget: 1 })
    expect(spreadOf([]).n).toBe(0)
  })
})

// Unit u16-seat: the target follows the seat as built (D1776, D1777, D1778).
describe('the seat target as the seat is built', () => {
  it('is the newest session\'s own pointer before a newer one of another session, the /clear chain read, and is on the page', async () => {
    const file = await smallStore(async (store, at) => {
      // s-main is the lane's newest session; it continues s-b1 across a /clear.
      await store.insert('the plan of the chain', { createdAt: at(5), metadata: { session_id: 's-b1', next_session: true } })
      await store.insert('the finding of another session', { createdAt: at(1), metadata: { session_id: 's-b2', next_session: true, kind: 'finding' } })
      for (let i = 0; i < 6; i++) await store.insert(`${ORIENTATION_QUERY} ${letters(i)}`, { createdAt: at(2 + i / 100), metadata: { session_id: 's-main' } })
    })
    const kindOf = async (): Promise<{ kind: string; onPage: boolean; preferredUnmatched: number }> => {
      const { kind, onPage, preferredUnmatched } = (await measureStartReads(file)).lanes[0]!.target!
      return { kind, onPage, preferredUnmatched }
    }
    // No link yet: the session has no pointer of its own, so the checkout's newest.
    expect(await kindOf()).toEqual({ kind: 'finding', onPage: true, preferredUnmatched: 0 })
    const raw = new DatabaseSync(file)
    raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`${SESSION_LINK_PREFIX}s-main`, JSON.stringify('s-b1'))
    raw.close()
    expect(await kindOf()).toEqual({ kind: 'none', onPage: true, preferredUnmatched: 0 })
  })

  it('gives no rank to a target the search ranks past its depth, though the seat puts it last on the deep list', async () => {
    const file = await smallStore(async (store, at) => {
      await store.insert(`the plan ${'and other words '.repeat(60)}`, { createdAt: at(30), metadata: { session_id: 's-main', next_session: true } })
      for (let i = 0; i < 420; i++) await store.insert(`working next step ${letters(i)} the`, { createdAt: at(20 - i / 100), metadata: { session_id: 's-main' } })
      for (let i = 0; i < 440; i++) await store.insert(`filler ${letters(i)}`, { createdAt: at(10 - i / 100), metadata: { session_id: 's-main' } })
    })
    expect((await measureStartReads(file)).lanes[0]!.target).toMatchObject({ kind: 'none', onPage: true, rank: null })
  })
})
