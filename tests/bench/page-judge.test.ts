import { afterEach, beforeAll, afterAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite, openRaw } from '../../src/persistence/node-sqlite.js'
import { registerSelf, registerSubagent, retireSubagent, type GitSelf } from '../../src/persistence/session-registry.js'
import { columnForIndex, columnIndex, FTS_COLUMNS, ftsColumnValues } from '../../src/persistence/fts-columns.js'
import { composeToolEntry } from '../../src/hooks/tool-entry.js'
import { SERVED_RULE } from '../../src/search-page.js'
import { SCHEMA_HEAD } from '../../src/persistence/schema-head.js'
import { ORIENTATION_QUERY } from '../../bench/fixtures/mature-journal/shape.js'
import { errorLine, judge, judgeCopies, judgeRules, optionsOf, pageOf, renderJudgement, NOT_THE_SAME, ON_A_SAMPLE, run, together, type JudgeReport } from '../../bench/page-judge.js'
import { RULES, ruleOf } from '../../bench/rules.js'
import { beforeRetirement, JudgeError, keepCopy, keptCopies, keptCopyAt, rewindTo, workOn, type KeptCopy } from '../../bench/lib/judge-copies.js'
import { spreadOver } from '../../bench/lib/journal-reads.js'
import { count, emptyTally, markOf, OUTCOMES } from '../../bench/lib/judge-mark.js'
import { argumentsOf, askOf, callOf, drawSearches, SETS, type Search, type Searcher, type SetId } from '../../bench/lib/judge-sets.js'
import { buildGeneratedStore, freezeClock, generatedCases, NOW_S, runnerOver } from '../search-page/corpus.js'

/**
 * The page judge (D1920 to D1923) on a journal this file plants: each set
 * finds what was planted for it, a planted loss is flagged, one in U or in the
 * seat fails the guard, the same rule moves nothing, a kept copy is never
 * written, and no line of what it prints holds a word or an id of the store.
 *
 * What it does not see: a real journal's shapes (the journal is hand-written,
 * its recorded calls composed by the hooks' own composer from hand-written
 * payloads), and Codex's or Antigravity CLI's calls.
 */

const REPO = fileURLToPath(new URL('../../', import.meta.url))
const DAY = 86_400
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/gen/repo', toplevel: '/gen/repo', commonDir: '/gen/repo/.git' }
const SET_IDS = Object.keys(SETS) as SetId[]

const root = mkdtempSync(join(tmpdir(), 'tc-pj-test-'))
let thaw: () => void
beforeAll(() => { thaw = freezeClock() })
afterAll(() => { thaw(); rmSync(root, { recursive: true, force: true }) })
const open: Array<() => Promise<void>> = []
afterEach(async () => { for (const f of open.splice(0)) await f() })

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

// ── The planted journal ───────────────────────────────────────────────

/** Every word this file invents, so that a report can be searched for each of them. */
const invented = new Set<string>()
const word = (n: number): string => {
  const w = `zq${String(n).replace(/\d/g, (d) => 'bcdfghjklm'[Number(d)]!)}x`
  invented.add(w)
  return w
}
let nextWord = 0
const fresh = (n: number): string[] => Array.from({ length: n }, () => word(nextWord++))

interface Planted { file: string; ids: Record<'turns' | 'notes' | 'reports' | 'retired' | 'named', string[]>; all: string[] }
/** How many of each kind are planted: enough that losing them all is no chance (2 / 2^8). */
const EACH = 8

async function plant(name: string): Promise<Planted> {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(openRaw(file)), ownsDatabase: true, retentionInterval: 1_000_000 })
  const raw = openRaw(file)
  registerSelf(raw as never, 'planted-old', MAIN, NOW_S - 90 * DAY)
  registerSelf(raw as never, 'planted-new', MAIN, NOW_S - 10 * DAY)
  const own = { session_id: 'planted-old', _writer: 'main', _writer_src: 'self' }
  const all: string[] = []
  const add = async (text: string, metadata: Record<string, unknown>, at: number, more: { supersedes?: string[] } = {}): Promise<string> => {
    const captured = metadata['source'] === 'auto-capture'
    const { nodeId } = await store.insert(text, { metadata, createdAt: at, ...(captured ? { sourceLabel: 'auto-capture' } : {}), ...more })
    all.push(nodeId)
    return nodeId
  }
  const ids: Planted['ids'] = { turns: [], notes: [], reports: [], retired: [], named: [] }
  /** Three later replies of the agent that hold half of an entry's words: what takes its page when its own words weigh nothing. */
  const crowd = async (words: string[], at: number): Promise<void> => {
    for (let i = 0; i < 3; i++) await add(`${words.slice(0, 3).join(' ')} ${fresh(6).join(' ')}`, { ...own, source: 'auto-capture', role: 'assistant' }, at + 60 + i)
  }
  const captured = async (tool: string, input: unknown, output: unknown, session: string, at: number, stamp: Record<string, unknown> = {}): Promise<string> =>
    await add(composeToolEntry(tool, input, output).content, { ...own, session_id: session, source: 'auto-capture', role: 'assistant', tool_name: tool, ...stamp }, at)

  for (let i = 0; i < EACH; i++) {
    const at = NOW_S - (80 - i) * DAY
    const turn = fresh(8)
    ids.turns.push(await add(turn.join(' '), { ...own, source: 'auto-capture', role: 'user' }, at))
    await crowd(turn, at)
    const note = fresh(8)
    ids.notes.push(await add(note.join(' '), { ...own, type: 'decision' }, at + 1000))
    await crowd(note, at + 1000)
    // A helper's report, started under a task's name the agent gave it.
    const agent = `aplanted${'bcdfghjk'[i]!}`
    const report = fresh(8)
    const label = [report[0]!, report[1]!, ...fresh(1)].join(' ')
    registerSubagent(raw as never, 'planted-old', agent, 'general-purpose', MAIN, at + 2000)
    const summary = await add(report.join(' '), { ...own, source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _writer: 'general-purpose', _writer_src: 'hook', _writer_agent_id: agent, agent_type: 'general-purpose' }, at + 2100)
    retireSubagent(raw as never, 'planted-old', agent, at + 2100)
    ids.reports.push(summary)
    ids.named.push(summary)
    await captured('Agent', { description: label, prompt: 'go', subagent_type: 'general-purpose' }, [{ type: 'text', text: `done\nagentId: ${agent}` }], 'planted-old', at + 2101)
    await crowd(report, at + 2101)
  }
  // A chain of plans, each replacing the one before, each about work of its own: all but the last are retired today.
  let before: string | undefined
  for (let i = 0; i <= EACH; i++) {
    const id = await add(`${fresh(16).join(' ')}`, { ...own, next_session: true }, NOW_S - (40 - i) * DAY, before ? { supersedes: [before] } : {})
    // The moment of the retirement is the replacement's own, as a live journal has it.
    if (before !== undefined) {
      const m = JSON.parse((raw.prepare('SELECT metadata_json AS j FROM nodes WHERE node_id = ?').get(before) as { j: string }).j) as Record<string, unknown>
      raw.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify({ ...m, superseded_at: NOW_S - (40 - i) * DAY }), before)
      ids.retired.push(before)
    }
    before = id
  }
  raw.close()

  // What an agent searched and then used, through the real search and the real composer: each reply shows a report the
  // agent then opens; and the orientation search, whose seat goes to the newest plan.
  const hits = async (text: string): Promise<Array<{ nodeId: string }>> => (await store.query(text, { rule: SERVED_RULE, lane: 'main', laneSession: 'planted-new' })).map((h) => ({ nodeId: h.nodeId }))
  for (let i = 0; i < EACH; i++) {
    const at = NOW_S - 5 * DAY + i * 3600
    const row = (await store.query('', { topK: 1000 })).find((h) => h.nodeId === ids.reports[i])!
    const text = row.content.split(' ').slice(2).join(' ')
    await captured('mcp__treecontext__treecontext_query', { query: text }, [{ type: 'text', text: JSON.stringify({ fence: 'closed', results: await hits(text) }) }], 'planted-new', at, { session_id: 'planted-new' })
    await captured('mcp__treecontext__treecontext_export', { node_id: ids.reports[i] }, [{ type: 'text', text: '{}' }], 'planted-new', at + 60, { session_id: 'planted-new' })
  }
  await add(`${ORIENTATION_QUERY} ${fresh(1).join(' ')}`, { ...own, next_session: true, kind: 'plan' }, NOW_S - 4 * DAY)
  for (let i = 0; i < 4; i++) await add(`${ORIENTATION_QUERY} ${ORIENTATION_QUERY} ${fresh(1).join(' ')}`, { ...own, source: 'auto-capture', role: 'user' }, NOW_S - 3 * DAY + i)
  await captured('mcp__treecontext__treecontext_query', { query: ORIENTATION_QUERY, top_k: 3 }, [{ type: 'text', text: JSON.stringify({ results: await hits(ORIENTATION_QUERY) }) }], 'planted-new', NOW_S - 2.5 * DAY, { session_id: 'planted-new' })
  // The entry a note names, by the note's own opening: each names a plan that was the newest when it was written.
  for (let i = 0; i < EACH; i++) {
    const named = ids.retired[i]!
    const text = (await store.query('', { topK: 1000 })).find((h) => h.nodeId === named)!.content
    await add(`${text.split(' ').slice(0, 6).join(' ')} ${fresh(3).join(' ')}`, { ...own, type: 'finding', refs: [named] }, NOW_S - (40 - i) * DAY + 3600)
  }
  await store.close()
  return { file, ids, all }
}

/** An empty journal of a test's own. */
async function emptyJournal(name: string): Promise<FlatStore> {
  mkdirSync(join(root, name), { recursive: true })
  return await FlatStore.open({ database: openNodeSqlite(openRaw(join(root, name, 'treecontext.db'))), ownsDatabase: true, retentionInterval: 1_000_000 })
}
/** Close it and keep a copy of it. */
async function keptOf(name: string, store: FlatStore): Promise<KeptCopy> {
  await store.close()
  return await keepCopy({ store: join(root, name, 'treecontext.db'), sets: join(root, `sets-${name}`) })
}

let planted: Planted
let kept: KeptCopy
let sets: string
beforeAll(async () => {
  planted = await plant('journal')
  sets = join(root, 'sets')
  kept = await keepCopy({ store: planted.file, sets, name: 'planted' })
}, 60_000)

const outcomes = (r: JudgeReport): Record<string, string | null> => {
  const t = together(r.copies)
  return Object.fromEntries(SET_IDS.map((id) => [id, markOf(t[id], SETS[id].guard).outcome]))
}

describe('what each set finds', () => {
  it('looks for what was planted for it, and for nothing else', async () => {
    const w = await workOn(kept, 'migrated')
    open.push(w.close)
    const { searches, left } = drawSearches(w.db)
    const sought = (set: SetId): string[] => searches.flatMap((s) => s.golds.filter((g) => g.set === set).map((g) => g.id!)).sort()
    const { ids } = planted
    // The four turns with the orientation search's words have three words of their own at most besides them, and are turns too.
    expect(sought('P2')).toEqual(expect.arrayContaining(ids.turns))
    expect(sought('P2')).toHaveLength(ids.turns.length + 4)
    expect(sought('N')).toEqual(expect.arrayContaining(ids.notes))
    for (const id of [...ids.retired, ...ids.reports]) expect(sought('N')).not.toContain(id)
    expect(sought('S')).toEqual([...ids.reports].sort())
    expect(sought('V')).toEqual([...ids.retired].sort())
    expect(sought('V14')).toEqual([...ids.retired].sort())
    expect(sought('R')).toEqual([...ids.retired].sort())
    expect(sought('U')).toEqual([...ids.reports].sort())
    expect(sought('L')).toEqual([...ids.named].sort())
    expect(sought('O1')).toHaveLength(1)
    expect(sought('O2')).toHaveLength(1)
    expect(left).toEqual({ repliesNotRead: 0, repeats: 0 })
    // Backwards in time after those made as of now.
    const moments = searches.map((s) => s.at ?? Infinity)
    expect(moments).toEqual([...moments].sort((a, b) => b - a))
  })

  it('finds every planted entry on the served page, as of its moment', async () => {
    const r = await judgeRules([kept], SERVED_RULE, SERVED_RULE)
    const t = r.copies[0]!.sets
    for (const id of SET_IDS.filter((x) => x !== 'O2')) {
      expect(t[id].n, id).toBeGreaterThan(0)
      expect(t[id].onA, id).toBe(t[id].n)
    }
    expect(r.copies[0]!.left).toEqual({ repliesNotRead: 0, repeats: 0, notThere: 0, notRun: 0 })
    // A quarter day after the four turns and a day and a half after the plan: the page holds a hit under a day old.
    expect(t.O2).toMatchObject({ n: 1, onA: 1 })
    expect(r.copies[0]!.size.replies).toBe(EACH + 1)
    expect(r.copies[0]!.size.hits[0]).toBeGreaterThan(0)
  })
})

describe('what each set leaves out, and from where and when it is looked for', () => {
  it('a note looks only for what was older than it, as of its own moment; a bookmark is no note', async () => {
    const store = await emptyJournal('links')
    open.push(async () => { await store.close() })
    registerSelf(store.store.database as never, 'links-s', MAIN, NOW_S - 9 * DAY)
    const at = NOW_S - 8 * DAY
    const put = async (metadata: Record<string, unknown>, createdAt: number): Promise<string> =>
      (await store.insert(fresh(16).join(' '), { metadata: { session_id: 'links-s', _writer: 'main', _writer_src: 'self', ...metadata }, createdAt })).nodeId
    const older = await put({ type: 'finding' }, at)
    const younger = await put({ type: 'finding' }, at + 7200)
    const both = await put({ type: 'finding', refs: [younger, older] }, at + 3600)
    const onlyYounger = await put({ type: 'finding', refs: [younger] }, at + 3601)
    const bookmark = await put({ next_session: true, kind: 'bookmark' }, at + 9000)
    const { searches, read } = drawSearches(store.store.database)
    const links = searches.filter((s) => s.golds.some((g) => g.set === 'R'))
    expect(links.map((s) => [s.at, s.golds, s.by])).toEqual([[at + 3600, [{ set: 'R', id: older }], { kind: 'lane', lane: 'main', session: 'links-s' }]])
    expect(read.R).toEqual({ read: 1, there: 1 })
    const notes = searches.flatMap((s) => s.golds.filter((g) => g.set === 'N').map((g) => g.id!))
    expect(notes.sort()).toEqual([older, younger, both, onlyYounger].sort())
    expect(notes).not.toContain(bookmark)
  })

  it('an orientation search is one of the lane, with no filter and a page that has a seat; a hit is young for a day', async () => {
    const store = await emptyJournal('orient')
    registerSelf(store.store.database as never, 'orient-s', MAIN, NOW_S - 20 * DAY)
    const own = { session_id: 'orient-s', _writer: 'main', _writer_src: 'self' }
    const t0 = NOW_S - 7 * DAY
    await store.insert(`${ORIENTATION_QUERY} ${fresh(1).join(' ')}`, { metadata: { ...own, next_session: true, kind: 'plan' }, createdAt: t0 - 1.5 * DAY })
    const ask = async (args: Record<string, unknown>, at: number, stamp: Record<string, unknown> = {}): Promise<unknown> =>
      await store.insert(composeToolEntry('mcp__treecontext__treecontext_query', { query: ORIENTATION_QUERY, ...args }, [{ type: 'text', text: JSON.stringify({ results: [] }) }]).content,
        { sourceLabel: 'auto-capture', createdAt: at, metadata: { ...own, source: 'auto-capture', role: 'assistant', tool_name: 'mcp__treecontext__treecontext_query', ...stamp } })
    await ask({ top_k: 4 }, t0)
    await ask({ top_k: 1 }, t0 + 1)
    await ask({ metadata_filter: { type: 'finding' } }, t0 + 2)
    await ask({ scope: 'all' }, t0 + 3)
    await ask({}, t0 + 4, { _writer: 'Explore', _writer_src: 'hook', _writer_agent_id: 'sub1' })
    const setsAt = (searches: Search[]): Record<string, SetId[]> => Object.fromEntries(searches.filter((s) => s.recorded).map((s) => [String(s.at! - t0), s.golds.map((g) => g.set)]))
    expect(setsAt(drawSearches(store.store.database).searches)).toEqual({ 0: ['O1', 'O2'], 1: ['O2'], 2: [], 3: [], 4: [] })
    // The plan is a day and a half old at the search: on the page, and not a young hit.
    const c = (await judgeRules([await keptOf('orient', store)], SERVED_RULE, SERVED_RULE)).copies[0]!
    expect(c.sets.O1).toMatchObject({ n: 1, onA: 1 })
    expect(c.sets.O2).toMatchObject({ n: 2, onA: 0 })
  })

  it("a subagent's search is made in the subagent's own scope, and an id in the words of a further search is no use of it", async () => {
    const store = await emptyJournal('scopes')
    open.push(async () => { await store.close() })
    registerSelf(store.store.database as never, 'scopes-s', MAIN, NOW_S - 9 * DAY)
    const own = { session_id: 'scopes-s', _writer: 'main', _writer_src: 'self' }
    const t0 = NOW_S - 8 * DAY
    const seen = (await store.insert(fresh(8).join(' '), { metadata: { ...own, type: 'finding' }, createdAt: t0 - 60 })).nodeId
    const ask = async (query: string, results: unknown[], at: number, stamp: Record<string, unknown> = {}): Promise<unknown> =>
      await store.insert(composeToolEntry('mcp__treecontext__treecontext_query', { query }, [{ type: 'text', text: JSON.stringify({ results }) }]).content,
        { sourceLabel: 'auto-capture', createdAt: at, metadata: { ...own, source: 'auto-capture', role: 'assistant', tool_name: 'mcp__treecontext__treecontext_query', ...stamp } })
    await ask(fresh(3).join(' '), [{ nodeId: seen }], t0)
    await ask(`${seen} ${fresh(2).join(' ')}`, [], t0 + 60)
    await ask(fresh(3).join(' '), [], t0 + 120, { _writer: 'Explore', _writer_src: 'hook', _writer_agent_id: 'sub1' })
    const { searches } = drawSearches(store.store.database)
    const at = (s: number): Search => searches.find((x) => x.recorded && x.at === t0 + s)!
    expect(at(0).golds).toEqual([])
    expect(at(0).by).toEqual({ kind: 'lane', lane: 'main', session: 'scopes-s' })
    expect(at(120).by).toEqual({ kind: 'subagent', session: 'scopes-s', writer: 'Explore', agentId: 'sub1', run: null })
  })
})

describe('what an agent went on to use', () => {
  it('is an entry its search first showed, opened or named by the same agent within the half hour, and nothing else', async () => {
    const dir = join(root, 'used')
    mkdirSync(dir)
    const store = await FlatStore.open({ database: openNodeSqlite(openRaw(join(dir, 'treecontext.db'))), ownsDatabase: true, retentionInterval: 1_000_000 })
    open.push(async () => { await store.close() })
    registerSelf(store.store.database as never, 'used-s', MAIN, NOW_S - 9 * DAY)
    const own = { session_id: 'used-s', _writer: 'main', _writer_src: 'self' }
    const seen: string[] = []
    for (let i = 0; i < 9; i++) seen.push((await store.insert(fresh(8).join(' '), { metadata: { ...own, type: 'finding' }, createdAt: NOW_S - 8 * DAY + i })).nodeId)
    const [opened, namedInNote, namedInCall, late, byOther, byDeveloper, metBefore, inAReply, never] = seen as [string, string, string, string, string, string, string, string, string]
    const t0 = NOW_S - 7 * DAY
    const call = async (tool: string, input: unknown, output: unknown, at: number, stamp: Record<string, unknown> = {}): Promise<unknown> =>
      await store.insert(composeToolEntry(tool, input, [{ type: 'text', text: typeof output === 'string' ? output : JSON.stringify(output) }]).content,
        { sourceLabel: 'auto-capture', createdAt: at, metadata: { ...own, source: 'auto-capture', role: 'assistant', tool_name: tool, ...stamp } })
    const Q = 'mcp__treecontext__treecontext_query'
    await call('mcp__treecontext__treecontext_status', {}, { resume_pointers: [{ id: metBefore }] }, t0 - 10)
    const ask = { query: fresh(3).join(' '), top_k: 9 }
    await call(Q, ask, { results: seen.map((nodeId) => ({ nodeId })) }, t0)
    await call('mcp__treecontext__treecontext_export', { node_id: opened }, { nodes: [{ nodeId: inAReply }] }, t0 + 60)
    await call('mcp__treecontext__treecontext_export', { node_id: metBefore }, {}, t0 + 61)
    await store.insert(`${fresh(4).join(' ')} ${namedInNote.slice(0, 8)}`, { metadata: { ...own, type: 'finding' }, createdAt: t0 + 120 })
    await call('Bash', { command: `echo ${namedInCall.slice(0, 12)}` }, `${never}`, t0 + 180)
    await call('mcp__treecontext__treecontext_export', { node_id: byOther }, {}, t0 + 200, { _writer: 'Explore', _writer_src: 'hook', _writer_agent_id: 'other1' })
    await store.insert(`${byDeveloper} ${fresh(3).join(' ')}`, { sourceLabel: 'auto-capture', createdAt: t0 + 210, metadata: { ...own, source: 'auto-capture', role: 'user' } })
    await call('mcp__treecontext__treecontext_export', { node_id: late }, {}, t0 + 1801)
    // The same call again, which showed nothing new; and one whose reply was cut.
    await call(Q, ask, { results: [{ nodeId: opened }] }, t0 + 1900)
    await call(Q, { query: fresh(3).join(' ') }, '{"results": [{"nodeId": "', t0 + 2000)
    const { searches, left } = drawSearches(store.store.database)
    const recorded = searches.filter((s) => s.recorded)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ text: ask.query, ask: { topK: 9 }, at: t0, by: { kind: 'lane', lane: 'main', session: 'used-s' } })
    expect(recorded[0]!.golds).toEqual([opened, namedInNote, namedInCall].map((id) => ({ set: 'U', id })))
    expect(left).toEqual({ repliesNotRead: 1, repeats: 1 })
  })
})

describe('the mark', () => {
  it('the same rule against itself moves nothing, whatever the rule', async () => {
    for (const rule of [SERVED_RULE, ruleOf('served,recency=2,page=2,window=0'), RULES['ruled-2026-12-26']!]) {
      const c = (await judgeRules([kept], rule, { ...rule, weights: { ...rule.weights } })).copies[0]!
      for (const id of SET_IDS) expect(c.sets[id], id).toMatchObject({ left: 0, came: 0 })
      expect(c.size).toMatchObject({ pagesChanged: 0, entriesSwapped: 0 })
      expect(c.size.hits[0]).toBe(c.size.hits[1])
      expect(c.size.windows[0]).toBe(c.size.windows[1])
    }
  }, 60_000)

  it('flags a planted loss, and fails the guard for one an agent had used', async () => {
    const r = await judgeRules([kept], SERVED_RULE, ruleOf('served,summary=0'))
    const t = r.copies[0]!.sets
    expect(t.S).toMatchObject({ n: EACH, onA: EACH, onB: 0, left: EACH, came: 0 })
    expect(outcomes(r)).toMatchObject({ S: 'flagged', U: 'guard failed', P2: 'holds', N: 'holds', V: 'holds', O1: 'holds' })
  })

  it('flags each other set for a loss of its own', async () => {
    expect(outcomes(await judgeRules([kept], SERVED_RULE, ruleOf('served,user=0')))).toMatchObject({ P2: 'flagged', N: 'holds', S: 'holds' })
    expect(outcomes(await judgeRules([kept], SERVED_RULE, ruleOf('served,note=0')))).toMatchObject({ N: 'flagged', P2: 'holds', S: 'holds' })
  })

  it('fails the guard of the seat when the pointer it goes to is off the page, though no other set moves', async () => {
    const r = await judgeRules([kept], SERVED_RULE, ruleOf('served,seat=0,recency=0'))
    expect(r.copies[0]!.sets.O1).toEqual({ n: 1, onA: 1, onB: 0, firstA: 0, firstB: 0, left: 1, came: 0 })
    expect(outcomes(r)['O1']).toBe('guard failed')
  })

  it('judges a page size and a window as parts of a rule', async () => {
    const c = (await judgeRules([kept], SERVED_RULE, ruleOf('served,page=1,window=0'))).copies[0]!
    expect(c.size.windows[1]).toBe(0)
    expect(c.size.windows[0]).toBeGreaterThan(0)
    expect(c.size.hits[1]).toBeLessThan(c.size.hits[0])
  })

  it('looks for a report by its task on twice the page of the rule', async () => {
    const w = await workOn(kept, 'migrated')
    open.push(w.close)
    const { searches } = drawSearches(w.db)
    const asked = (set: SetId, spelling: string): number | undefined => optionsOf(w.store, searches.find((s) => s.golds.some((g) => g.set === set))!, ruleOf(spelling)).topK
    expect(asked('L', 'served')).toBe(6)
    expect(asked('L', 'served,page=5')).toBe(10)
    expect(asked('S', 'served,page=5')).toBeUndefined()
  })

  it('stops when the same search gives two pages', async () => {
    const w = await workOn(kept, 'migrated')
    open.push(w.close)
    const real = w.store.query.bind(w.store)
    let calls = 0
    w.store.query = async (...a: Parameters<typeof real>) => { const page = await real(...a); return calls++ % 2 === 0 ? page : page.slice(1) }
    await expect(judge({ rule: SERVED_RULE, work: w }, { rule: { ...SERVED_RULE }, work: w })).rejects.toThrow(/not still/)
  })

  it('has three outcomes, and none for a set with nothing to look for', () => {
    const t = (left: number, came: number, n = 20): ReturnType<typeof emptyTally> => ({ ...emptyTally(), n, onA: 10, onB: 10 - left + came, left, came })
    expect(markOf(t(0, 0), null)).toMatchObject({ outcome: 'holds', leans: 'level', p: 1 })
    expect(markOf(t(2, 5), null)).toMatchObject({ outcome: 'holds', leans: 'up' })
    // Five of five is chance at the two-sided test (0.0625): it holds, and the leaning says which way.
    expect(markOf(t(5, 0), null)).toMatchObject({ outcome: 'holds', leans: 'down' })
    expect(markOf(t(5, 0), null).p).toBeCloseTo(0.0625, 6)
    expect(markOf(t(6, 0), null)).toMatchObject({ outcome: 'flagged', leans: 'down' })
    // A gain past chance is no flag.
    expect(markOf(t(0, 9), null)).toMatchObject({ outcome: 'holds', leans: 'up' })
    expect(markOf(t(1, 8), 'none lost')).toMatchObject({ outcome: 'guard failed', leans: 'up' })
    expect(markOf(t(0, 0), 'none lost').outcome).toBe('holds')
    expect(markOf(t(0, 3), 'all on').outcome).toBe('guard failed')
    expect(markOf({ ...t(0, 0), onB: 20 }, 'all on').outcome).toBe('holds')
    for (const g of [null, 'none lost', 'all on'] as const) expect(markOf(emptyTally(), g).outcome).toBeNull()
    expect(Object.keys(OUTCOMES)).toEqual(['holds', 'flagged', 'guard failed'])
    const pairs = emptyTally()
    count(pairs, 0, -1); count(pairs, -1, 2); count(pairs, 1, 0); count(pairs, -1, -1)
    expect(pairs).toEqual({ n: 4, onA: 2, onB: 2, firstA: 1, firstB: 1, left: 1, came: 1 })
  })

  it('says what each outcome is in the words of the README', () => {
    const readme = readFileSync(join(REPO, 'bench', 'README.md'), 'utf8').replace(/\s+/g, ' ')
    for (const [name, says] of Object.entries(OUTCOMES)) expect(readme, name).toContain(says)
    for (const [id, s] of Object.entries(SETS)) expect(readme, id).toContain(s.says)
    expect(readme).toContain(ON_A_SAMPLE)
    expect(readme).toContain(NOT_THE_SAME)
  })
})

describe('how much of a set was read', () => {
  it('spreads a sample from the first entry to the last, each drawn once', () => {
    for (const [length, n] of [[81, 80], [1000, 80], [9, 2], [3, 3], [2, 5]] as const) {
      const list = Array.from({ length }, (_, i) => i)
      const some = spreadOver(list, n)
      expect(some).toHaveLength(Math.min(length, n))
      expect([some[0], some.at(-1)], `${n} of ${length}`).toEqual([0, length - 1])
      expect(new Set(some).size).toBe(some.length)
    }
    expect(spreadOver([1, 2, 3], 1)).toEqual([3])
  })

  it('is all of it, unless a sample is asked for, and a sample is said beside the outcome', async () => {
    const whole = await run(['rules', '--a', 'served', '--b', 'served', '--sets', sets])
    const json = join(root, 'sampled.json')
    const some = await run(['rules', '--a', 'served', '--b', 'served,summary=0', '--sets', sets, '--sample', '3', '--json', json])
    const cells = (text: string, id: SetId): string[] => new RegExp(`^\\| ${id} \\|.*$`, 'm').exec(text)![0].split(' | ')
    for (const id of ['N', 'S', 'V', 'V14', 'R', 'L'] as const) {
      const all = cells(whole, id)
      expect(all[3], id).toMatch(/^(\d+) of \1$/)
      expect(all.at(-1), id).toBe('holds |')
      expect(cells(some, id)[3], id).toBe(`3 of ${all[3]!.split(' ')[0]!}`)
      expect(cells(some, id).at(-1), id).toBe('holds, on a sample |')
    }
    expect(cells(whole, 'R')[3]).toBe(`${EACH} of ${EACH}`)
    // What agents searched is whole either way.
    expect(cells(some, 'U')[3]).toBe(`${EACH} of ${EACH}`)
    expect(cells(some, 'U').at(-1)).toBe('guard failed |')
    expect(whole).not.toContain('sample')
    expect(some).toContain(ON_A_SAMPLE)
    expect((JSON.parse(readFileSync(json, 'utf8')) as JudgeReport).copies[0]!.read.R).toEqual({ read: 3, there: EACH })
  })
})

describe('one rule over two copies', () => {
  /** The kept journal as a build before the reports had a column of their own words' weight left it: each report's words in the notes' column. */
  async function earlier(): Promise<KeptCopy> {
    const file = join(root, 'earlier', 'treecontext.db')
    mkdirSync(join(root, 'earlier'), { recursive: true })
    writeFileSync(file, readFileSync(kept.file))
    const db = openRaw(file)
    const row = db.prepare('SELECT rowid AS r, content AS c, index_col AS col FROM nodes WHERE node_id = ?')
    for (const id of planted.ids.reports) {
      const { r, c, col } = row.get(id) as { r: number; c: string; col: number }
      db.prepare(`INSERT INTO nodes_fts(nodes_fts, rowid, ${FTS_COLUMNS.join(', ')}) VALUES ('delete', ?, ?, ?, ?, ?)`).run(r, ...ftsColumnValues(columnForIndex(col), c))
      db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`).run(r, ...ftsColumnValues('note_text', c))
      db.prepare('UPDATE nodes SET index_col = ? WHERE node_id = ?').run(columnIndex('note_text'), id)
    }
    db.exec(`PRAGMA user_version = ${String(SCHEMA_HEAD - 1)}`)
    db.close()
    return await keepCopy({ store: file, sets: join(root, 'sets-earlier') })
  }

  it('sees a migration that moves words between the index columns, which two rules over one copy cannot', async () => {
    const before = await earlier()
    const was = sha(before.file)
    expect(before.manifest.schema).toBe(SCHEMA_HEAD - 1)
    // One rule, under which a report's own column weighs nothing: before the migration its words sat among the notes'.
    const rule = ruleOf('served,summary=0')
    const r = await judgeCopies(before, 'migrated', rule)
    expect(r.copies[0]!.schemas).toEqual([SCHEMA_HEAD - 1, SCHEMA_HEAD])
    expect(r.copies[0]!.sets.S).toMatchObject({ n: EACH, onA: EACH, onB: 0, left: EACH, came: 0 })
    expect(outcomes(r)).toMatchObject({ S: 'flagged', U: 'guard failed', P2: 'holds', N: 'holds', V: 'holds' })
    // Two rules over the copy as this build opens it show nothing of that.
    const rules = (await judgeRules([before], rule, { ...rule })).copies[0]!
    for (const id of SET_IDS) expect(rules.sets[id], id).toMatchObject({ left: 0, came: 0 })
    expect(rules.sets.S.onA).toBe(0)
    // The kept copy is what it was: neither mode migrated it.
    expect(sha(before.file)).toBe(was)
    const db = openRaw(before.file, { readOnly: true })
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(SCHEMA_HEAD - 1)
    db.close()
  })

  it('moves nothing between two kept copies of one moment', async () => {
    const twin = await keepCopy({ store: planted.file, sets: join(root, 'sets-twin') })
    const c = (await judgeCopies(kept, twin, SERVED_RULE)).copies[0]!
    for (const id of SET_IDS) expect(c.sets[id], id).toMatchObject({ left: 0, came: 0 })
    expect(c.left.notThere).toBe(0)
    expect(c.alone).toEqual([0, 0])
  })

  it('says that two copies of different days do not hold the same entries, and how many each holds alone', async () => {
    const file = join(root, 'grown', 'treecontext.db')
    mkdirSync(join(root, 'grown'), { recursive: true })
    writeFileSync(file, readFileSync(kept.file))
    const store = await FlatStore.open({ database: openNodeSqlite(openRaw(file)), ownsDatabase: true, retentionInterval: 1_000_000 })
    for (let i = 0; i < 3; i++) await store.insert(fresh(8).join(' '), { metadata: { session_id: 'planted-new', _writer: 'main', _writer_src: 'self', type: 'finding' }, createdAt: NOW_S - 60 + i })
    store.store.deleteNode(planted.ids.notes[0]!)
    await store.close()
    const grown = await keepCopy({ store: file, sets: join(root, 'sets-grown') })
    const r = await judgeCopies(kept, grown, SERVED_RULE)
    const n = kept.manifest.entries
    expect(r.copies[0]).toMatchObject({ entries: [n, n + 2], alone: [1, 3] })
    const text = renderJudgement(r)
    expect(text).toContain(`${n} entries against ${n + 2}`)
    expect(text).toContain(`1 are in A alone and 3 in B alone. ${NOT_THE_SAME}`)
    // Nothing of it where both sides hold the same.
    expect(await run(['copies', '--before', kept.file, '--after', 'migrated'])).not.toContain(NOT_THE_SAME)
    expect(renderJudgement(await judgeRules([kept], SERVED_RULE, SERVED_RULE))).not.toContain(NOT_THE_SAME)
  })
})

describe('kept copies', () => {
  it('are made only when asked, whole, with a manifest, and leave the store as it was', async () => {
    const was = sha(planted.file)
    const dir = join(root, 'asked')
    const c = await keepCopy({ store: planted.file, sets: dir, name: 'my journal/1', now: new Date(Date.UTC(2027, 0, 2, 3, 4, 5)) })
    expect(readdirSync(dir).sort()).toEqual(['my-journal-1-20270102T030405Z.db', 'my-journal-1-20270102T030405Z.json'])
    expect(c.manifest).toMatchObject({ made: '2027-01-02T03:04:05.000Z', store: planted.file, schema: SCHEMA_HEAD, sessions: 2, sha256: sha(c.file) })
    expect(c.manifest.entries).toBeGreaterThan(100)
    expect(sha(planted.file)).toBe(was)
    // The same name and moment again: refused, nothing overwritten.
    await expect(keepCopy({ store: planted.file, sets: dir, name: 'my journal/1', now: new Date(Date.UTC(2027, 0, 2, 3, 4, 5)) })).rejects.toThrow(JudgeError)
    expect(sha(c.file)).toBe(c.manifest.sha256)
  })

  it('are never written by a judgement, and nothing is left beside them', async () => {
    const was = readdirSync(sets)
    await judgeRules([kept], SERVED_RULE, RULES['ruled-2026-12-26']!)
    expect(sha(kept.file)).toBe(kept.manifest.sha256)
    expect(readdirSync(sets)).toEqual(was)
  })

  it('are refused inside this repository, by a path through a link too, and inside any other', async () => {
    const link = join(root, 'link')
    symlinkSync(join(REPO, 'bench'), link, 'junction')
    const inside = 'kept-by-the-page-judge-test'
    try {
      for (const dir of [REPO, join(REPO, 'bench', inside, 'deep'), join(link, inside)]) {
        await expect(keepCopy({ store: planted.file, sets: dir }), dir).rejects.toThrow(/lies in a git repository/)
        expect(() => keptCopies(dir)).toThrow(/lies in a git repository/)
      }
    } finally { rmSync(join(REPO, 'bench', inside), { recursive: true, force: true }) } // a refusal that failed leaves nothing in the tree
    // A worktree's `.git` is a file; a clone's, of this repository or another, a directory of its own.
    for (const kind of ['worktree', 'clone']) {
      const checkout = join(root, kind)
      mkdirSync(kind === 'clone' ? join(checkout, '.git') : checkout, { recursive: true })
      if (kind === 'worktree') writeFileSync(join(checkout, '.git'), `gitdir: ${join(root, 'nowhere')}\n`)
      await expect(keepCopy({ store: planted.file, sets: join(checkout, 'deep', 'kept') }), kind).rejects.toThrow(/lies in a git repository/)
    }
  })

  it('are refused when the file is not the one the manifest describes, or has none', async () => {
    const dir = join(root, 'tampered')
    const c = await keepCopy({ store: planted.file, sets: dir })
    const db = openRaw(c.file)
    db.exec("UPDATE nodes SET created_at = created_at + 1 WHERE rowid = 1")
    db.close()
    await expect(judgeRules(keptCopies(dir), SERVED_RULE, SERVED_RULE)).rejects.toThrow(/not the file its manifest describes/)
    rmSync(c.file.replace(/\.db$/, '.json'))
    expect(() => keptCopies(dir)).toThrow(/no manifest/)
    expect(() => keptCopyAt(join(dir, 'none.db'))).toThrow(JudgeError)
  })

  it('stand for each store by the newest, unless named', async () => {
    const dir = join(root, 'several')
    await keepCopy({ store: planted.file, sets: dir, name: 'one', now: new Date(Date.UTC(2027, 0, 1)) })
    const newer = await keepCopy({ store: planted.file, sets: dir, name: 'one', now: new Date(Date.UTC(2027, 0, 2)) })
    expect(keptCopies(dir).map((c) => c.file)).toEqual([newer.file])
    expect(keptCopies(dir, ['one-'])).toHaveLength(2)
    expect(() => keptCopies(dir, ['two'])).toThrow(/no kept copy/)
  })
})

describe('a copy taken back to a moment', () => {
  it('holds what had reached the store by then, in its index too, and the plans that were live then', async () => {
    const w = await workOn(kept, 'migrated')
    open.push(w.close)
    const live = (): string[] => (w.db.prepare("SELECT node_id AS id FROM nodes WHERE json_extract(metadata_json, '$.next_session') = 1").all() as Array<{ id: string }>).map((r) => r.id)
    const held = (): number => Number((w.db.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c)
    // A moment after the fourth plan and before the fifth.
    const at = NOW_S - 37 * DAY + 7200
    const expected = Number((w.db.prepare('SELECT COUNT(*) AS c FROM nodes WHERE created_at < ?').get(at) as { c: number }).c)
    const last = (await w.store.query('', { topK: 1000 })).find((h) => h.nodeId === planted.ids.retired[6])!.content.split(' ')[0]!
    expect(await w.store.query(last)).not.toHaveLength(0)
    rewindTo(w, at)
    expect(held()).toBe(expected)
    expect(live()).toEqual([planted.ids.retired[3]])
    expect(await w.store.query(last)).toHaveLength(0)
    w.db.exec("CREATE VIRTUAL TABLE temp.words_then USING fts5vocab(main, 'nodes_fts', 'row')")
    expect(w.db.prepare('SELECT doc FROM temp.words_then WHERE term = ?').get(last)).toBeUndefined()
    // Further back, and never forward.
    rewindTo(w, NOW_S - 40 * DAY + 60)
    expect(live()).toEqual([planted.ids.retired[0]])
    expect(() => { rewindTo(w, at) }).toThrow(/never forward/)
  })

  it('holds no entry before it reached the store: a captured one at its drain, an imported one at its import', async () => {
    const store = await emptyJournal('arrivals')
    const at = NOW_S - 9 * DAY
    const put = async (metadata: Record<string, unknown>): Promise<string> => (await store.insert(fresh(8).join(' '), { metadata: { session_id: 'arrivals-s', ...metadata }, createdAt: at })).nodeId
    const plain = await put({ type: 'finding' })
    const drainedLate = await put({ source: 'auto-capture', role: 'assistant', ingested_at: at + 3 * DAY })
    const importedLate = await put({ _door: 'import', _handoff_imported_at: at + 5 * DAY })
    const w = await workOn(await keptOf('arrivals', store), 'migrated')
    open.push(w.close)
    const held = (): string[] => (w.db.prepare('SELECT node_id AS id FROM nodes').all() as Array<{ id: string }>).map((r) => r.id).sort()
    rewindTo(w, at + 6 * DAY)
    expect(held()).toEqual([plain, drainedLate, importedLate].sort())
    rewindTo(w, at + 4 * DAY)
    expect(held()).toEqual([plain, drainedLate].sort())
    rewindTo(w, at + DAY)
    expect(held()).toEqual([plain])
  })

  it('makes a pointer retired twice what it was at each moment: retired once, then live', async () => {
    const store = await emptyJournal('twice')
    const t0 = NOW_S - 9 * DAY
    const pointer = (await store.insert(fresh(8).join(' '), { metadata: { session_id: 'twice-s', superseded_by: 'y', superseded_at: t0 + 4 * DAY, _superseded_prior: { superseded_by: 'x', superseded_at: t0 + 2 * DAY, prior: { next_session: true } } }, createdAt: t0 })).nodeId
    const w = await workOn(await keptOf('twice', store), 'migrated')
    open.push(w.close)
    const now = (): Record<string, unknown> => JSON.parse((w.db.prepare('SELECT metadata_json AS j FROM nodes WHERE node_id = ?').get(pointer) as { j: string }).j) as Record<string, unknown>
    rewindTo(w, t0 + 3 * DAY)
    expect(now()).toMatchObject({ superseded_by: 'x' })
    rewindTo(w, t0 + DAY)
    expect(now()).toMatchObject({ next_session: true })
    expect(now()).not.toHaveProperty('superseded_by')
  })

  it('undoes one retirement at a time', () => {
    const once = { a: 1, status: 'superseded', superseded_by: 'x', superseded_at: 5, _superseded_prior: { status: 'active', next_session: true } }
    expect(beforeRetirement(once)).toEqual({ a: 1, status: 'active', next_session: true })
    const twice = { a: 1, superseded_by: 'y', superseded_at: 9, _superseded_prior: { superseded_by: 'x', superseded_at: 5, prior: { next_session: true } } }
    expect(beforeRetirement(twice)).toEqual({ a: 1, superseded_by: 'x', superseded_at: 5, _superseded_prior: { next_session: true } })
  })
})

describe('the search the judge runs is the one the tool serves', () => {
  it('gives the page the real query tool gives, for every option of every search, its arguments read back from the captured call', async () => {
    const g = await buildGeneratedStore(join(root, 'generated.db'))
    const runner = runnerOver(g.store, g.dbPath)
    const by: Record<string, Searcher> = {
      m1: { kind: 'lane', lane: 'main', session: 'm1' },
      w1: { kind: 'lane', lane: 'worktree:wt1', session: 'w1' },
      w2: { kind: 'lane', lane: 'worktree:wt2', session: 'w2' },
      u1: { kind: 'whole store' }, none: { kind: 'whole store' },
      'sub:m2:a3:Explore': { kind: 'subagent', session: 'm2', writer: 'Explore', agentId: 'a3', run: null },
      'sub:w1:a4:reviewer': { kind: 'subagent', session: 'w1', writer: 'reviewer', agentId: 'a4', run: null },
    }
    try {
      let asked = 0
      let full = 0
      // m2's own agent has a live subagent beside it, whose calls no record of its own tells apart: its scope is the caller rule's, not the search's.
      for (const c of generatedCases().filter((x) => x.door === 'tool' && x.caller !== 'm2')) {
        const reply = JSON.parse(await runner.run(c)) as { results?: Array<{ nodeId: string }>; error?: string }
        if (reply.results === undefined) continue
        const args = argumentsOf(callOf(composeToolEntry('mcp__treecontext__treecontext_query', { query: c.text, ...c.args }, [{ type: 'text', text: '{}' }]).content).input)
        const s: Search = { text: String(args['query']), ask: askOf(args), by: args['scope'] === 'all' ? { kind: 'whole store' } : by[c.caller!]!, at: null, pages: 1, recorded: true, golds: [] }
        const side = { rule: SERVED_RULE, work: { store: g.store, db: g.raw as never, arrivals: [], retired: [], at: null, close: async () => {} } }
        const page = (await pageOf(side, s)).map((h) => h.nodeId)
        expect(page, `${String(c.caller)} ${c.text} ${JSON.stringify(c.args)}`).toEqual(reply.results.map((h) => h.nodeId))
        // And it is the store's own search: the options, handed to it, give that page.
        expect((await g.store.query(s.text, optionsOf(g.store, s, SERVED_RULE))).map((h) => h.nodeId)).toEqual(page)
        asked++
        if (page.length > 0) full++
      }
      expect(asked).toBeGreaterThan(500)
      expect(full).toBeGreaterThan(300)
    } finally { await runner.close(); await g.close() }
  }, 120_000)
})

describe('what it prints', () => {
  const tokens = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []))

  it('holds no word the journal holds, no id, no path and no name of a copy', async () => {
    const json = join(root, 'out.json')
    const said = [
      await run(['rules', '--a', 'served', '--b', 'served,summary=0', '--sets', sets, '--json', json]),
      await run(['copies', '--before', kept.file, '--after', 'migrated']),
      await run(['keep', '--store', planted.file, '--sets', join(root, 'said'), '--name', 'zqname']),
      await run(['rules', '--a', 'served', '--b', 'served', '--only', 'planted'], { TREECONTEXT_JUDGE_SETS: sets }),
    ]
    said.push(readFileSync(json, 'utf8'))
    for (const argv of [['keep'], ['rules', '--a', 'served', '--b', 'nosuch', '--sets', sets], ['copies', '--before', join(root, 'zqnone.db'), '--after', 'migrated'], ['rules', '--a', 'served', '--b', 'served', '--sets', REPO]]) {
      said.push(errorLine(await run(argv).then(() => { throw new Error('it ran') }, (e: unknown) => e)))
    }
    said.push(errorLine(new Error(`fts5: syntax error near "${word(1)}"`)))
    // The universal: every word this file invented (each is in the journal, below), every entry's id and its first eight characters, every session and agent.
    const db = openRaw(kept.file, { readOnly: true })
    const rows = db.prepare('SELECT node_id AS id, content AS c FROM nodes').all() as Array<{ id: string; c: string }>
    db.close()
    const stored = new Set<string>()
    for (const r of rows) if (typeof r.c === 'string') for (const t of tokens(r.c)) stored.add(t)
    expect([...invented].filter((w) => stored.has(w)).length).toBeGreaterThan(500)
    for (const text of said) {
      const words = tokens(text)
      expect([...words].filter((w) => invented.has(w) || w.startsWith('zq'))).toEqual([])
      for (const r of rows) expect(text.includes(r.id.slice(0, 8)), 'an id').toBe(false)
      for (const secret of [root, planted.file, 'planted', 'aplanted', '/gen/repo', tmpdir()]) expect(text, secret).not.toContain(secret)
    }
  }, 60_000)

  it('names each copy by a letter and every set with its outcome', async () => {
    const twice = await judgeRules([kept, kept], SERVED_RULE, ruleOf('served,summary=0'))
    const text = renderJudgement(twice)
    expect(text).toContain('## All copies together')
    expect(text).toContain('## Copy A')
    expect(text).toContain('## Copy B')
    for (const id of SET_IDS) expect(text.match(new RegExp(`^\\| ${id} \\|`, 'gm')), id).toHaveLength(3)
    // Both copies' pairs together: twice the one copy's.
    expect(together(twice.copies).S).toMatchObject({ n: 2 * EACH, left: 2 * EACH })
  })
})

describe('the rules by name', () => {
  it('are tables of the one search, a rule of a moment what it was whatever is served now', () => {
    expect(RULES['served']).toBe(SERVED_RULE)
    // Never read from the served table: a released rule stays what it was (never edit this to make it green).
    const before = {
      weights: { user: 1, note: 1, summary: 0.25, assistant: 0.25, tool: 0.1 }, recency: 0.25, fusionConstant: 60, fusionTie: 1e-9,
      pageSize: 3, window: 2, adaptiveCeilingPages: 3, adaptive: { minConfidence: 0.25, positionLambda: 0.15, tieDelta: 0.08 },
      pool: { perPlace: 4, least: 50, perCeilingPlace: 2, siftedPerPlace: 5, siftedLeast: 200 },
      chapterOverBookmark: true, seat: { minPlaces: 2 }, commonWords: { minRows: 256, share: 0.5 },
    }
    expect(RULES['before-2026-12-26']).toEqual(before)
    expect(RULES['ruled-2026-12-26']).toEqual({ ...before, recency: 0.1, weights: { ...before.weights, summary: 0.5 } })
    expect(ruleOf('before-2026-12-26,summary=0.5,recency=0.1')).toEqual(RULES['ruled-2026-12-26'])
    expect(ruleOf('served, page=5, window=0, chapters=0, seat=0')).toMatchObject({ pageSize: 5, window: 0, chapterOverBookmark: false, seat: null })
    for (const bad of ['', 'nosuch', 'served,recency', 'served,recency=', 'served,recency=x', 'served,recency=-1', 'served,page=0', 'served,page=2.5', 'served,toString=1', 'constructor']) {
      expect(() => ruleOf(bad), bad).toThrow()
    }
  })

  it('a rule the search refuses stops the run instead of counting nothing', async () => {
    const w = await workOn(kept, 'migrated')
    open.push(w.close)
    await expect(judge({ rule: SERVED_RULE, work: w }, { rule: ruleOf('served,note=99'), work: w })).rejects.toThrow(/most searches could not be run/)
  })
})
