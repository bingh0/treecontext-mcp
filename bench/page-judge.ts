#!/usr/bin/env node
/**
 * The page judge: what a change to a search's page does to what real journals
 * record (D1920 to D1923). It reports; it never gates.
 *
 *   # keep a copy of a store, in a folder of yours outside every repository
 *   npm run bench:judge -- keep --store <treecontext.db> --sets <dir> [--name <word>]
 *   # two rules over the kept copies
 *   npm run bench:judge -- rules --a served --b ruled-2026-12-26 --sets <dir>
 *   npm run bench:judge -- rules --a served --b served,summary=0.5,recency=0.1 --sets <dir>
 *   # one rule over a copy as it was kept and as this checkout's migrations make it
 *   npm run bench:judge -- copies --before <kept.db> --after migrated [--rule served]
 *   # one rule over two kept copies of one journal
 *   npm run bench:judge -- copies --before <kept.db> --after <kept.db>
 *
 * `--sets` may stand in TREECONTEXT_JUDGE_SETS. `--only <word>[,<word>]` takes
 * the kept copies whose file name starts so (else the newest of each store);
 * `--sample <n>` draws at most n entries of each set from a copy, for a quick
 * look: every entry is read otherwise, and a set read in part says so beside
 * its outcome; `--json <file>` writes the counts.
 *
 * WHAT RUNS THE SEARCH. `FlatStore.query` with the side's rule in it, and so
 * `rankPage` (src/search-page.ts): no search is written a second time here.
 * WHAT IT PRINTS. Counts. The copies are letters, in the order of their file
 * names; no entry's text, no id, no path, no store's name; an error it did not
 * foresee is named by its kind alone, since its message may quote a search.
 * WHAT IT CANNOT SAY. "As of" a moment is a copy taken back to it
 * (lib/judge-copies.ts `rewindTo`): what retention shortened or removed, a
 * text changed since and the registry of sessions stay as they are now, and an
 * entry a merge brought in counts as there from its own moment. It
 * measures whether an entry is on the page, never whether it helped.
 */
import { isDeepStrictEqual } from 'node:util'
import { writeFileSync } from 'node:fs'
import type { FlatStore } from '../src/flat-store.js'
import type { QueryOptions, QueryResult } from '../src/core/types.js'
import type { RankingRule } from '../src/search-page.js'
import { SCHEMA_HEAD } from '../src/persistence/schema-head.js'
import { ORIENTATION_QUERY } from './fixtures/mature-journal/shape.js'
import { RULES, ruleOf } from './rules.js'
import { JudgeError, keepCopy, keptCopies, keptCopyAt, rewindTo, setsFolder, workOn, type KeptCopy, type Work } from './lib/judge-copies.js'
import { addTally, count, emptyTally, markOf, OUTCOMES, type Tally } from './lib/judge-mark.js'
import { drawSearches, SETS, type Read, type Search, type Searcher, type SetId } from './lib/judge-sets.js'
import { livePointersOf, seatTargetOf } from './lib/journal-reads.js'

/** Every so many searches one is asked again, and must give the same page. */
const ASK_AGAIN_EVERY = 10
const DAY = 86_400
const SET_IDS = Object.keys(SETS) as SetId[]

/** One side of a comparison: a rule over a private copy. */
export interface Side { rule: RankingRule; work: Work }

/** The characters of the replies agents' searches get, by part, and how many of their pages changed. */
export interface Size {
  replies: number
  hits: [number, number]
  windows: [number, number]
  /** The middle reply of each side, hits and windows together. */
  middle: [number, number]
  pagesChanged: number
  entriesSwapped: number
}

export interface CopyReading {
  /** The entries of the kept copies, side A's and side B's, and how many of each the other does not hold. */
  entries: [number, number]
  alone: [number, number]
  /** The kept copies' schemas, side A's and side B's. */
  schemas: [number, number]
  sets: Record<SetId, Tally>
  /** How many of each set's entries were read, of how many there are. */
  read: Record<SetId, Read>
  size: Size
  searches: number
  left: { repliesNotRead: number; repeats: number; notThere: number; notRun: number }
}

export interface JudgeReport { mode: 'rules' | 'copies'; copies: CopyReading[] }

// ── One search on one side ────────────────────────────────────────────

/** The scope a search's caller gets, as the query tool gives it. */
function scopeOf(store: FlatStore, by: Searcher): QueryOptions {
  switch (by.kind) {
    case 'lane': return { lane: by.lane, laneSession: by.session }
    case 'subagent': return { laneScope: store.subagentScopeFor(by.session, by.writer, { agentId: by.agentId, run: by.run }) }
    case 'run': { const scope = store.runScopeFor(by.run); return scope ? { laneScope: scope } : {} }
    case 'whole store': return {}
  }
}

/** A search's whole options on one side: the ask, the caller's scope, the side's rule. */
export function optionsOf(store: FlatStore, s: Search, rule: RankingRule): QueryOptions {
  return {
    ...s.ask,
    ...(s.ask.topK === undefined && s.pages !== 1 ? { topK: rule.pageSize * s.pages } : {}),
    // Windows are read for their size alone, on the searches agents made.
    ...(s.recorded ? {} : { conversationWindow: 0 }),
    ...scopeOf(store, s.by),
    rule,
  }
}

export async function pageOf(side: Side, s: Search): Promise<QueryResult[]> {
  return await side.work.store.query(s.text, optionsOf(side.work.store, s, side.rule))
}

const idsOf = (page: readonly QueryResult[]): string[] => page.map((h) => h.nodeId)

/** A reply's characters: its hits, and the windows on them (a window the caller did not name is not sent where it would only say it has no session). */
function sizeOf(page: readonly QueryResult[], named: boolean): { hits: number; windows: number } {
  const sent = page.map((h) => { if (named || h.window?.omitted !== 'no-session-key') return h; const { window: _none, ...rest } = h; return rest })
  const whole = JSON.stringify(sent).length
  const hits = JSON.stringify(sent.map((h) => { const { window: _w, ...rest } = h as QueryResult; return rest })).length
  return { hits, windows: whole - hits }
}

// ── The judgement of one copy ─────────────────────────────────────────

const middle = (v: number[]): number => v.length === 0 ? 0 : [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!

/**
 * Judge side B against side A on one journal. The searches are drawn from
 * side A's copy. The two sides may share one private copy (two rules over
 * one copy); each copy is taken back in time as the searches are.
 */
export async function judge(a: Side, b: Side, o: { sample?: number | undefined; schemas?: [number, number] } = {}): Promise<CopyReading> {
  const oneCopy = a.work === b.work
  const same = oneCopy && isDeepStrictEqual(a.rule, b.rule)
  const drawn = drawSearches(a.work.db, o.sample)
  const sets = Object.fromEntries(SET_IDS.map((id) => [id, emptyTally()])) as Record<SetId, Tally>
  const [idsHeldA, idsHeldB] = [a, b].map((s) => new Set(s.work.arrivals.map((x) => x.id))) as [Set<string>, Set<string>]
  const entries: CopyReading['entries'] = [idsHeldA.size, idsHeldB.size]
  const alone: CopyReading['alone'] = [[...idsHeldA].filter((id) => !idsHeldB.has(id)).length, [...idsHeldB].filter((id) => !idsHeldA.has(id)).length]
  const size: Size = { replies: 0, hits: [0, 0], windows: [0, 0], middle: [0, 0], pagesChanged: 0, entriesSwapped: 0 }
  const lengths: [number[], number[]] = [[], []]
  const left = { ...drawn.left, notThere: 0, notRun: 0 }
  const holds = (w: Work, id: string): boolean => w.db.prepare('SELECT 1 FROM nodes WHERE node_id = ?').get(id) !== undefined

  for (const [i, s] of drawn.searches.entries()) {
    // The store's calls never leave the thread by themselves: an interrupt is heard here, and the private copy removed.
    await new Promise((heard) => { setImmediate(heard) })
    if (s.at !== null) { rewindTo(a.work, s.at); if (!oneCopy) rewindTo(b.work, s.at) }
    let pageA: QueryResult[]
    let pageB: QueryResult[]
    try {
      pageA = await pageOf(a, s)
      pageB = await pageOf(b, s)
    } catch { left.notRun++; continue }
    const [idsA, idsB] = [idsOf(pageA), idsOf(pageB)]
    if ((same && !isDeepStrictEqual(idsA, idsB)) || (i % ASK_AGAIN_EVERY === 0 && !isDeepStrictEqual(idsA, idsOf(await pageOf(a, s))))) {
      throw new JudgeError('the same search under the same rule gave two different pages: the instrument is not still, so nothing it counts can be read')
    }
    for (const g of s.golds) {
      if (g.set === 'O2') {
        const young = (page: readonly QueryResult[]): number => page.findIndex((h) => h.createdAt > s.at! - DAY)
        count(sets.O2, young(pageA), young(pageB))
        continue
      }
      let id = g.id
      if (g.set === 'O1') {
        const target = await seatOf(a.work, s)
        if (target === null) continue // no pointer the search matches: no seat to give
        id = target
      }
      if (!holds(a.work, id!) || (!oneCopy && !holds(b.work, id!))) { left.notThere++; continue }
      count(sets[g.set], idsA.indexOf(id!), idsB.indexOf(id!))
    }
    if (s.recorded) {
      const named = s.ask.conversationWindow !== undefined
      for (const [k, page] of [pageA, pageB].entries()) {
        const z = sizeOf(page, named)
        size.hits[k as 0 | 1] += z.hits
        size.windows[k as 0 | 1] += z.windows
        lengths[k as 0 | 1].push(z.hits + z.windows)
      }
      size.replies++
      const gone = idsA.filter((x) => !idsB.includes(x)).length
      size.entriesSwapped += gone
      if (!isDeepStrictEqual(idsA, idsB)) size.pagesChanged++
    }
  }
  // A judge that could run almost nothing has judged nothing: as kept, a copy below this build's schema may lack what the search reads.
  if (drawn.searches.length > 0 && left.notRun * 2 > drawn.searches.length) {
    throw new JudgeError('most searches could not be run on a copy: a copy judged as it was kept may lack something this checkout\'s search reads')
  }
  size.middle = [middle(lengths[0]), middle(lengths[1])]
  return { entries, alone, schemas: o.schemas ?? [SCHEMA_HEAD, SCHEMA_HEAD], sets, read: drawn.read, size, searches: drawn.searches.length, left }
}

/** The pointer an orientation search's seat goes to at the copy's moment (D1776, D1777), asked of the store pointer by
 *  pointer and never read from the seat; null where the search matches none. */
async function seatOf(w: Work, s: Search): Promise<string | null> {
  if (s.by.kind !== 'lane') return null
  const { lane, session } = s.by
  const found = await seatTargetOf(w.db as never, livePointersOf(w.db as never, lane), session, async (p) =>
    (await w.store.query(ORIENTATION_QUERY, { topK: 400, lane, timeRange: { after: p.createdAt, before: p.createdAt }, chapterPlacement: false, conversationWindow: 0 }))
      .some((h) => h.nodeId === p.nodeId))
  return found.matched ? found.target!.nodeId : null
}

// ── The two modes ─────────────────────────────────────────────────────

/** Two rules over each kept copy, the copy as this build opens it. */
export async function judgeRules(kept: readonly KeptCopy[], a: RankingRule, b: RankingRule, sample?: number): Promise<JudgeReport> {
  const copies: CopyReading[] = []
  for (const k of kept) {
    const work = await workOn(k, 'migrated')
    try { copies.push(await judge({ rule: a, work }, { rule: b, work }, { sample, schemas: [k.manifest.schema, k.manifest.schema] })) } finally { await work.close() }
  }
  return { mode: 'rules', copies }
}

/** One rule over two copies of one journal: as `before` was kept, against `after` as it was kept, or against `before` with this build's migrations run. */
export async function judgeCopies(before: KeptCopy, after: KeptCopy | 'migrated', rule: RankingRule, sample?: number): Promise<JudgeReport> {
  const a = await workOn(before, 'as kept')
  try {
    const b = after === 'migrated' ? await workOn(before, 'migrated') : await workOn(after, 'as kept')
    try {
      return { mode: 'copies', copies: [await judge({ rule, work: a }, { rule, work: b }, { sample, schemas: [before.manifest.schema, after === 'migrated' ? SCHEMA_HEAD : after.manifest.schema] })] }
    } finally { await b.close() }
  } finally { await a.close() }
}

// ── The report: counts only ───────────────────────────────────────────

const letter = (i: number): string => i < 26 ? String.fromCharCode(65 + i) : `A${String(i)}`
const pText = (p: number): string => p < 0.0001 ? '<0.0001' : p.toFixed(4)

function setRows(sets: Record<SetId, Tally>, read: Record<SetId, Read>): string[] {
  return SET_IDS.map((id) => {
    const t = sets[id]
    const m = markOf(t, SETS[id].guard)
    const r = read[id]
    const said = m.outcome === null ? 'nothing to look for' : r.read < r.there ? `${m.outcome}, on a sample` : m.outcome
    return `| ${id} | ${SETS[id].says} | ${SETS[id].favours} | ${r.read} of ${r.there} | ${t.n} | ${t.onA} | ${t.onB} | ${t.firstA} | ${t.firstB} | ${t.left} | ${t.came} | ${pText(m.p)} | ${m.leans} | ${said} |`
  })
}
/** Said of two copies of different entries, in the words bench/README.md has. */
export const NOT_THE_SAME = 'Entries that came or went move pages by themselves, so no outcome below is the change\'s alone: compare a copy with its own migration, or two copies of one moment.'
/** Said of a run that read a sample, in the words bench/README.md has. */
export const ON_A_SAMPLE = '"holds, on a sample" is not "holds": another sample of the same journal may be flagged, so read the set whole before you build on it.'
const HEAD = ['| set | looked for | favours | read | n | on page, A | on page, B | first, A | first, B | left | came | p | leans | outcome |', '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|']

/** All the copies' pairs together, set by set. */
export function together(copies: readonly CopyReading[]): Record<SetId, Tally> {
  return Object.fromEntries(SET_IDS.map((id) => [id, copies.map((c) => c.sets[id]).reduce(addTally, emptyTally())])) as Record<SetId, Tally>
}

/** What was read of each set, over all the copies. */
export function readTogether(copies: readonly CopyReading[]): Record<SetId, Read> {
  return Object.fromEntries(SET_IDS.map((id) => [id, copies.map((c) => c.read[id]).reduce((x, y) => ({ read: x.read + y.read, there: x.there + y.there }), { read: 0, there: 0 })])) as Record<SetId, Read>
}

export function renderJudgement(r: JudgeReport): string {
  const l: string[] = ['page judge: counts only (no entry text, no id, no path, no store\'s name)']
  l.push(r.mode === 'rules'
    ? 'two rules over the same copies: A is the rule judged against, B the rule judged'
    : 'one rule over two copies of one journal: A is the copy before, B the copy after')
  r.copies.forEach((c, i) => l.push(`copy ${letter(i)}: ${c.entries[0]} entries${r.mode === 'copies' ? ` against ${c.entries[1]}` : ''}, schema ${c.schemas[0]}${c.schemas[0] === c.schemas[1] ? '' : ` against ${c.schemas[1]}`}; ${c.searches} searches run on each side; left out: ${c.left.repeats} repeated calls, ${c.left.repliesNotRead} recorded calls whose reply does not read whole, ${c.left.notThere} sought entries not there at the moment, ${c.left.notRun} searches that could not be run`))
  for (const c of r.copies) if (c.alone[0] + c.alone[1] > 0) l.push(`THE TWO COPIES DO NOT HOLD THE SAME ENTRIES: ${c.alone[0]} are in A alone and ${c.alone[1]} in B alone. ${NOT_THE_SAME}`)
  l.push('', `## All copies together`, '', ...HEAD, ...setRows(together(r.copies), readTogether(r.copies)))
  l.push('', 'The replies to the searches agents made, in characters:', '', '| copy | replies | hits, A | hits, B | windows, A | windows, B | middle reply, A | middle reply, B | pages changed | entries swapped |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  r.copies.forEach((c, i) => l.push(`| ${letter(i)} | ${c.size.replies} | ${c.size.hits[0]} | ${c.size.hits[1]} | ${c.size.windows[0]} | ${c.size.windows[1]} | ${c.size.middle[0]} | ${c.size.middle[1]} | ${c.size.pagesChanged} | ${c.size.entriesSwapped} |`))
  if (r.copies.length > 1) r.copies.forEach((c, i) => l.push('', `## Copy ${letter(i)}`, '', ...HEAD, ...setRows(c.sets, c.read)))
  l.push('', 'Outcomes:')
  for (const [name, says] of Object.entries(OUTCOMES)) l.push(`- ${name}: ${says}`)
  if (r.copies.some((c) => SET_IDS.some((id) => c.read[id].read < c.read[id].there))) l.push(`A sample was read of some sets: ${ON_A_SAMPLE}`)
  l.push('It reports and gates nothing; which way each set leans is shown, never averaged.')
  return l.join('\n')
}

// ── The command ───────────────────────────────────────────────────────

const USAGE = `usage:
  page-judge keep --store <treecontext.db> --sets <dir> [--name <word>]
  page-judge rules --a <rule> --b <rule> --sets <dir> [--only <word>,...] [--sample <n>] [--json <file>]
  page-judge copies --before <kept.db> --after <kept.db>|migrated [--rule <rule>] [--sample <n>] [--json <file>]
rules: ${Object.keys(RULES).join(', ')}, or one of them with numbers laid over it (served,summary=0.5,recency=0.1)`

/** Run the command; what it prints, or a JudgeError. Exported for the test, which reads every line of it. */
export async function run(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const rule = (spelling: string | undefined): RankingRule => {
    if (spelling === undefined) throw new JudgeError(USAGE)
    try { return ruleOf(spelling) } catch (err) { throw new JudgeError((err as Error).message) }
  }
  const sampled = arg('--sample')
  const sample = sampled === undefined ? undefined : Number(sampled)
  if (sample !== undefined && (!Number.isInteger(sample) || sample < 1)) throw new JudgeError('--sample is a whole number of 1 or more')
  const sets = arg('--sets') ?? env['TREECONTEXT_JUDGE_SETS']
  let report: JudgeReport
  switch (argv[0]) {
    case 'keep': {
      const store = arg('--store')
      if (store === undefined) throw new JudgeError(USAGE)
      const kept = await keepCopy({ store, sets: setsFolder(sets), name: arg('--name') })
      return `kept one copy in the folder named, with its manifest: ${kept.manifest.entries} entries, ${kept.manifest.sessions} sessions, schema ${kept.manifest.schema}. It holds the journal's text: keep it out of every repository.`
    }
    case 'rules': {
      const [a, b] = [rule(arg('--a')), rule(arg('--b'))]
      report = await judgeRules(keptCopies(setsFolder(sets), arg('--only')?.split(',').filter(Boolean)), a, b, sample)
      break
    }
    case 'copies': {
      const [before, after] = [arg('--before'), arg('--after')]
      if (before === undefined || after === undefined) throw new JudgeError(USAGE)
      report = await judgeCopies(keptCopyAt(before), after === 'migrated' ? 'migrated' : keptCopyAt(after), rule(arg('--rule') ?? 'served'), sample)
      break
    }
    default: throw new JudgeError(USAGE)
  }
  const json = arg('--json')
  if (json !== undefined) writeFileSync(json, JSON.stringify(report, null, 2) + '\n')
  return renderJudgement(report)
}

/** An error in words that may be printed: the judge's own, else its kind alone. */
export function errorLine(err: unknown): string {
  return err instanceof JudgeError ? err.message : `it stopped on an error it did not foresee (${err instanceof Error ? err.name : typeof err}); its message is not printed, since it may quote the journal`
}

if (process.argv[1] && /[\\/]page-judge\.ts$/.test(process.argv[1])) {
  // A private copy is removed as the process ends, an interrupt included.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) process.once(signal, () => process.exit(code))
  run(process.argv.slice(2)).then((text) => console.log(text), (err: unknown) => { console.error(errorLine(err)); process.exit(1) })
}
