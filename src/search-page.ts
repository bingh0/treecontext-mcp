/**
 * What decides a page of a search, in one place (D1915): the served rule as
 * ONE table, and one pure function from the candidates in lexical order to
 * the page. A leaf: no SQL and no store; it reads its arguments and nothing
 * else, so the same candidates under the same rule give the same page, in a
 * search, in a bench and in a judge alike.
 *
 * The path of every search (FlatStore.query is the one caller that makes
 * candidates):
 *
 *   what was asked ──planPage──▶ the plan: how many candidates to read, which
 *                                stages run, with which numbers
 *   the store      ──SQL──────▶ the candidates the plan asks for, in lexical
 *                                order, each with its score
 *   the candidates ──rankPage──▶ the page
 *
 * The stages of `rankPage`, in their one order:
 *   1. recency fusion (D56, D273; D1889 through `newnessOf`);
 *   2. the adaptive count, read from the scores as they stand here (D44);
 *   3. chapter over bookmark (D275);
 *   4. the cut;
 *   5. the seat (D374, D1776);
 *   6. the listing by time, of the page already chosen (D1872);
 *   7. the namespace weights, last (they re-rank what stages 1 to 6 gave).
 *
 * WHO GETS WHICH RULE. Every caller of the search, from the source:
 *  - the query tool (server/server.ts): `SERVED_RULE`, with what the call
 *    gave laid over it;
 *  - a program that calls `store.query` with no rule (the library, N10):
 *    `LIBRARY_RULE`, which is the served rule with recency off (D273 keeps
 *    the library's at 0), a page of five and no conversation window: the
 *    library's API is explicit, a caller gets what it names;
 *  - the recovery snapshot's own searches after a compaction
 *    (server/ingestion.ts): the library's rule, with the lane of the session
 *    that claimed the snapshot and no session for the seat, so the seat is
 *    the lane's newest pointer;
 *  - the opt-in telemetry's shadow search (server/server.ts): the served
 *    rule with recency turned the other way (off where the reply had it, the
 *    served weight where the call turned it off), no adaptive count, no
 *    window and no namespace weights;
 *  - the benches: bench/start-reads.ts the served rule with no window (its
 *    own check of whether a search matches a pointer: the library's, with no
 *    placement); bench/page-judge.ts the two rules it compares, whichever they
 *    are (bench/rules.ts); bench/arms/mature-journal.ts the library's rule,
 *    asked from the main checkout's lane so the seat runs, with the
 *    served recency named (`SERVED_RULE.recency`) or the sweep's; the other
 *    arms (lme, code-fixture, cap-cost, the retrievers) the library's rule
 *    as it is.
 *
 * To try another number, hand a search another rule (`QueryOptions.rule`):
 * nothing else has to be written again.
 */
import { computeAdaptiveCount, type AdaptiveShape } from './adaptive-count.js'
import { onCalendar } from './packet-limit.js'

// ── The table ─────────────────────────────────────────────────────────

/**
 * Every number that shapes a page, each beside the ruling it stands on.
 * Read-only: to try a number, make a rule of one's own from a table
 * (`{ ...SERVED_RULE, recency: 0.1 }`) and hand it to the search.
 */
export interface RankingRule {
  /**
   * Whose words weigh what: the weight of the index column a row's words sit
   * in (persistence/fts-columns.ts `attributeColumn`). D260 as D272 amends
   * it: the developer's turns and the agent's notes 1.0, an agent's prose
   * 0.25, tool output 0.1 (and with it what the client delivered and the
   * store's own notices, D1823, D1825). A weight never hides a row: it ranks
   * it lower.
   *
   * `summary` is a subagent's report (D1824, D1827). Its words sit in the
   * prose column; its weight is read from the row's own marks at the search
   * (`summaryRowSql`), so it is a number of its own here. Today it equals
   * `assistant`, as D1824 rules.
   */
  readonly weights: Readonly<{ user: number; note: number; summary: number; assistant: number; tool: number }>
  /**
   * The push for newer entries: the weight of the age ranking in the rank
   * fusion (D56 as D273 amends it, ratified by D274). 0 is words alone.
   */
  readonly recency: number
  /** The rank fusion's own constant: each ranking gives `1 / (constant + rank)` (D56; a rank formula, never a score formula, D41). */
  readonly fusionConstant: number
  /** Two scores, or two moments, closer than this share a rank in the fusion (D56: "equal lexical strength"). */
  readonly fusionTie: number
  /** How many hits a page holds when the caller names no number. */
  readonly pageSize: number
  /** How many neighbours each side of a hit when the caller names no number; 0 is none. */
  readonly window: number
  /** The adaptive count's ceiling when the caller names none, in pages (D44). */
  readonly adaptiveCeilingPages: number
  /**
   * Where an adaptive page is cut (D44; adaptive-count.ts says how each is
   * read): a list whose largest break is less than `minConfidence` of its
   * whole range of scores is flat and gets its budget; `positionLambda` is
   * what a break costs for standing late in the list; breaks within
   * `tieDelta` of the best count as one cliff, cut after its last step.
   */
  readonly adaptive: AdaptiveShape
  /**
   * How many candidates are read for a page of `k` (D275, D56, D44, D268):
   * `perPlace` × k and never fewer than `least`; under an adaptive count or
   * recency also `perCeilingPlace` × the adaptive ceiling; where a filter
   * sifts the candidates after they are read (a filter key the query cannot
   * carry, a namespace left out, a media filter), `siftedPerPlace` × k and
   * never fewer than `siftedLeast`.
   */
  readonly pool: Readonly<{ perPlace: number; least: number; perCeilingPlace: number; siftedPerPlace: number; siftedLeast: number }>
  /** Whether a live chapter summary is placed above the bookmarks it shares a match with (D183, D262, D275). */
  readonly chapterOverBookmark: boolean
  /**
   * The seat (D374 as D1776 amends it, D1777): the last place of a lane's
   * page goes to the newest of the lane's own live pointers that is no
   * bookmark and that the search matched. `minPlaces` is the fewest places a
   * page must have for that: never the first place. Null is no seat.
   */
  readonly seat: Readonly<{ minPlaces: number }> | null
  /**
   * The words a search sets aside as too common (D54): in a store of
   * `minRows` rows or more, a word that more than `share` of the rows hold,
   * unless nothing useful would be left.
   */
  readonly commonWords: Readonly<{ minRows: number; share: number }>
}

/**
 * A table no program can write to: frozen with every object in it. The two
 * tables are exported and the library's shares the served one's inner
 * objects, so an assignment into either (`SERVED_RULE.pageSize = 9`,
 * `LIBRARY_RULE.weights.user = 0`) would change what the query tool serves
 * in the same process. It throws instead.
 */
function frozen(rule: RankingRule): RankingRule {
  const freeze = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
    Object.freeze(value)
    for (const inner of Object.values(value)) freeze(inner)
  }
  freeze(rule)
  return rule
}

/** What the query tool serves. The one table. */
export const SERVED_RULE: RankingRule = frozen({
  weights: { user: 1.0, note: 1.0, summary: 0.25, assistant: 0.25, tool: 0.1 },
  recency: 0.25,
  fusionConstant: 60,
  fusionTie: 1e-9,
  pageSize: 3,
  window: 2,
  adaptiveCeilingPages: 3,
  adaptive: { minConfidence: 0.25, positionLambda: 0.15, tieDelta: 0.08 },
  pool: { perPlace: 4, least: 50, perCeilingPlace: 2, siftedPerPlace: 5, siftedLeast: 200 },
  chapterOverBookmark: true,
  seat: { minPlaces: 2 },
  commonWords: { minRows: 256, share: 0.5 },
})

/**
 * What a program gets that calls `store.query` and names no rule: the served
 * rule, with the three numbers the library's explicit API has always left
 * off. D273 keeps the library's recency at 0.
 */
export const LIBRARY_RULE: RankingRule = frozen({ ...SERVED_RULE, recency: 0, pageSize: 5, window: 0 })

// ── What was asked, and the plan made of it ───────────────────────────

/** A listing's order by time. */
export type TimeOrder = 'chronological' | 'reverse_chronological'

/** What a caller asked of a search, as far as it shapes the page (a part of `QueryOptions`). */
export interface PageAsk {
  topK?: number | undefined
  /** How the candidates themselves are taken: by score, or the first of the matches in time (the library's own order by time). */
  sortBy?: 'relevance' | TimeOrder | undefined
  /** The page is chosen by score and then listed by time (the query tool's `sort_by`, D1872). */
  listing?: TimeOrder | undefined
  recencyWeight?: number | undefined
  adaptive?: boolean | undefined
  adaptiveMax?: number | undefined
  chapterPlacement?: boolean | undefined
  namespaceWeights?: Record<string, number> | undefined
  conversationWindow?: number | undefined
}

/** What the store knows of a search before it reads a candidate. */
export interface PageFacts {
  /** The search has words to match. */
  words: boolean
  /** A filter sifts the candidates after they are read. */
  sifted: boolean
  /** The search is confined to a placed lane (so a seat may be given). */
  lane: boolean
}

/** The plan of one search: what is read and which stages run, every default settled. */
export interface PagePlan {
  /** The places of the page (the count the adaptive stage may change). */
  places: number
  /** How the candidates are taken. */
  order: 'relevance' | TimeOrder
  /** How many candidates the store reads. */
  pool: number
  /** The recency weight the fusion runs at; 0 skips the stage. */
  recency: number
  /** The adaptive count's ceiling; null skips the stage. */
  adaptiveCeiling: number | null
  /** Whether chapters are placed above bookmarks. */
  placement: boolean
  /** Whether the store looks for the pointer the seat goes to. */
  seat: boolean
  /** The order the chosen page is listed in; null leaves it as ranked. */
  listing: TimeOrder | null
  /** The namespace weights the page is re-ranked by, last; null skips the stage. */
  namespaceWeights: Record<string, number> | null
  /** The neighbours each side of a hit. */
  window: number
  rule: RankingRule
}

/**
 * The recency weight a call is served at: the one it names, else the rule's,
 * which is not given to an adaptive call (a fused list has no score break to
 * find, D44) nor to a listing by time (D1872: the page is the strongest
 * matches, unpushed).
 */
export function recencyAsked(ask: PageAsk, rule: RankingRule): number {
  return ask.recencyWeight ?? (ask.adaptive || ask.listing !== undefined ? 0 : rule.recency)
}

/** Settle every default of a search and say what its stages are. */
export function planPage(ask: PageAsk, rule: RankingRule, facts: PageFacts): PagePlan {
  const places = ask.topK ?? rule.pageSize
  const order = ask.sortBy ?? 'relevance'
  const listing = ask.listing ?? null
  // Fusion, the adaptive count, the placement and the seat act on a ranking
  // by score: an order by time taken in the store already is a decision
  // about time, and a search with no words has no score.
  const ranked = facts.words && order === 'relevance'
  const recency = ranked ? recencyAsked(ask, rule) : 0
  const adaptive = ranked && !!ask.adaptive
  const ceiling = Math.max(1, ask.adaptiveMax ?? places * rule.adaptiveCeilingPages)
  let pool = facts.sifted ? Math.max(places * rule.pool.siftedPerPlace, rule.pool.siftedLeast) : places
  if (recency > 0 || adaptive) {
    pool = Math.max(pool, places * rule.pool.perPlace, ceiling * rule.pool.perCeilingPlace, rule.pool.least)
  } else if (ranked) {
    // D275: the placement reads a list wider than the page, so a chapter a
    // few ranks behind a bookmark lands on the page.
    pool = Math.max(pool, places * rule.pool.perPlace, rule.pool.least)
  }
  // A listing by time holds the strongest matches as they ranked: nothing is
  // placed and no seat is given (D1777). A caller may also switch both off.
  const placed = ranked && ask.chapterPlacement !== false && listing === null
  return {
    places,
    order,
    pool,
    recency,
    adaptiveCeiling: adaptive ? ceiling : null,
    placement: placed && rule.chapterOverBookmark,
    // A page of one keeps its best hit: nothing is read where no page could take a seat.
    seat: placed && facts.lane && rule.seat !== null && (adaptive ? ceiling : places) >= rule.seat.minPlaces,
    listing,
    namespaceWeights: ask.namespaceWeights !== undefined && Object.keys(ask.namespaceWeights).length > 0 ? ask.namespaceWeights : null,
    window: ask.conversationWindow ?? rule.window,
    rule,
  }
}

// ── The candidates, and the page ──────────────────────────────────────

/** What the ranking reads of a row. */
export interface Candidate {
  nodeId: string
  /** The lexical score, larger the better (the weighted bm25, its sign turned); 0 where the search had no words. */
  similarity: number
  /** The entry's moment, unix seconds, as stored. */
  createdAt: number
  /** What the chapter-over-bookmark placement takes the row for (checkpoints.ts `searchCheckpointKindOf`). */
  checkpoint: 'chapter' | 'bookmark' | null
  /** `metadata._namespace`, as stored. */
  namespace: unknown
}

/** What the adaptive count decided: the reply shows it as `_adaptive`. */
export interface AdaptiveDecision { returnedK: number; confidence: number; flat: boolean }

export interface Page<T> {
  /** The page as ranked: stages 1 to 5. Conversation windows are claimed in this order, the better hit first. */
  ranked: T[]
  /** The page as the reply lists it: `ranked`, then listed by time and re-ranked by namespace where asked. */
  listed: T[]
  /** The adaptive count's decision, where that stage ran. */
  adaptive: AdaptiveDecision | null
}

/**
 * How new an entry is, for every ranking that reads it (D1889): its moment,
 * and for a date no calendar holds the oldest there can be, so that such an
 * entry is never the newest for ever. The one reading; a rule about an
 * entry's time (an imported entry is no newer than its import, say) is a
 * change here.
 */
export function newnessOf(createdAt: number): number {
  return onCalendar(createdAt) ? createdAt : -Number.MAX_VALUE
}

/**
 * Stage 1. Reciprocal rank fusion of the lexical order with the same
 * candidates ranked by how new they are (D56). Rank-space on purpose: BM25
 * scores are unbounded and corpus-dependent, so a multiplicative decay's
 * tradeoff slope varies per query (measured: it banished the strongest
 * lexical hit to #44 where fusion kept it at #4); rank fusion pays one
 * uniform price everywhere. Entries with EQUAL scores share a rank
 * (competition ranking), so recency decides exactly the case the charter
 * names, equal lexical strength; ranks by position would freeze ties for
 * ever. `lexical` is in lexical order, best first.
 */
export function fuseRecency<T extends Candidate>(lexical: readonly T[], weight: number, rule: RankingRule): T[] {
  const K = rule.fusionConstant
  const lexRank = new Map<string, number>()
  for (let i = 0, rank = 0; i < lexical.length; i++) {
    if (i > 0 && lexical[i]!.similarity < lexical[i - 1]!.similarity - rule.fusionTie) rank = i
    lexRank.set(lexical[i]!.nodeId, rank)
  }
  const byAge = [...lexical].sort((a, b) => newnessOf(b.createdAt) - newnessOf(a.createdAt))
  const ageRank = new Map<string, number>()
  for (let i = 0, rank = 0; i < byAge.length; i++) {
    if (i > 0 && newnessOf(byAge[i]!.createdAt) < newnessOf(byAge[i - 1]!.createdAt) - rule.fusionTie) rank = i
    ageRank.set(byAge[i]!.nodeId, rank)
  }
  return [...lexical].sort((a, b) => {
    const fa = 1 / (K + lexRank.get(a.nodeId)!) + weight / (K + ageRank.get(a.nodeId)!)
    const fb = 1 / (K + lexRank.get(b.nodeId)!) + weight / (K + ageRank.get(b.nodeId)!)
    return fb - fa || lexRank.get(a.nodeId)! - lexRank.get(b.nodeId)!
  })
}

/**
 * Stage 2. How many places an adaptive page has (D44), read from the scores
 * of the order as it stands after fusion and BEFORE the placement, which
 * changes the order the count is cut from, never the count. A fused order is
 * rank-shaped and has no score break to find, so where fusion ran the count
 * is the budget and says so (flat), never an invented cut. Where the cut
 * falls is the rule's to say (`RankingRule.adaptive`).
 */
export function countAdaptive<T extends Candidate>(ordered: readonly T[], budget: number, ceiling: number, fused: boolean, rule: RankingRule): AdaptiveDecision {
  const applied = fused
    ? { k: Math.min(budget, ordered.length), confidence: 0, flat: true }
    : computeAdaptiveCount(ordered.map((c) => c.similarity), budget, ceiling, rule.adaptive)
  return { returnedK: Math.max(1, Math.min(applied.k, ceiling, ordered.length)), confidence: applied.confidence, flat: applied.flat }
}

/**
 * Stage 3. The chapter-over-bookmark placement (D275, amending D262), over
 * the ordered candidates: each chapter summary that some bookmark precedes
 * is moved to just above the first bookmark that precedes it; everything
 * else keeps its relative order (a stable pass: bookmarks and the rows
 * between shift down by one). It reaches as far as the candidates read and
 * no further (`RankingRule.pool`), so the same words can place a deep
 * chapter differently by the filter's shape. A new array; scores are
 * untouched, so a page may show a lower score above a higher one.
 */
export function placeChaptersAboveBookmarks<T>(items: readonly T[], kindOf: (item: T) => 'chapter' | 'bookmark' | null): T[] {
  const out: T[] = []
  let firstBookmark = -1
  for (const item of items) {
    const kind = kindOf(item)
    if (kind === 'chapter' && firstBookmark >= 0) {
      out.splice(firstBookmark, 0, item)
      firstBookmark++
      continue
    }
    if (kind === 'bookmark' && firstBookmark < 0) firstBookmark = out.length
    out.push(item)
  }
  return out
}

/**
 * Stage 5. D374 as D1776 amends it: a page of `minPlaces` places or more
 * gives its LAST place to `seat`, unless the page already holds it; an older
 * pointer on the page does not stand in for it. Never the first place: a
 * page of one keeps its best hit. The seated entry keeps its own score and
 * the page its length. Which pointer the seat goes to is the store's to say
 * (the lane's own live pointers, the searching session's chain first, each
 * newest first, matched under the search's own filters); null is none.
 */
export function seatLast<T extends { nodeId: string }>(page: readonly T[], seat: T | null, minPlaces: number): T[] {
  if (seat === null || page.length < minPlaces || page.some((h) => h.nodeId === seat.nodeId)) return [...page]
  return [...page.slice(0, page.length - 1), seat]
}

/**
 * Stage 6. The chosen page listed by time (D1872): the same entries, in the
 * order of their moments as stored (D1889: an order by time stays the order
 * of the numbers). It chooses no entry. Entries of one moment keep the order
 * they ranked in.
 */
export function listByTime<T extends Candidate>(page: readonly T[], order: TimeOrder): T[] {
  return order === 'chronological'
    ? [...page].sort((a, b) => a.createdAt - b.createdAt)
    : [...page].sort((a, b) => b.createdAt - a.createdAt)
}

/**
 * Stage 7. The page re-ranked by each hit's score times its namespace's
 * weight, a namespace not named weighing 1. It runs last, over the page the
 * earlier stages chose: it moves no entry on or off the page, and it orders
 * by the weighted score alone, so the fused order, a placed chapter, the
 * seat's last place and a listing by time do not survive it.
 */
export function weighNamespaces<T extends Candidate>(page: readonly T[], weights: Record<string, number>): T[] {
  const weighted = page.map((c) => {
    const ns = (c.namespace as string | undefined) ?? null
    const w = ns !== null && weights[ns] !== undefined ? weights[ns]! : 1.0
    return { c, weighted: c.similarity * w }
  })
  weighted.sort((a, b) => b.weighted - a.weighted)
  return weighted.map((x) => x.c)
}

/**
 * The page of a search: the candidates in lexical order in (best first, as
 * many as `plan.pool` asked for), the page out. `seat` is the pointer the
 * last place is kept for, found by the store where `plan.seat` says to look.
 * Pure: the same arguments give the same page.
 */
export function rankPage<T extends Candidate>(candidates: readonly T[], plan: PagePlan, seat: T | null): Page<T> {
  // 1. Recency fusion.
  let ordered: readonly T[] = plan.recency > 0 ? fuseRecency(candidates, plan.recency, plan.rule) : candidates
  // 2. The adaptive count, from the scores before any placement.
  let places = plan.places
  let adaptive: AdaptiveDecision | null = null
  if (plan.adaptiveCeiling !== null) {
    adaptive = countAdaptive(ordered, plan.places, plan.adaptiveCeiling, plan.recency > 0, plan.rule)
    places = adaptive.returnedK
  }
  // 3. Chapter over bookmark.
  if (plan.placement) ordered = placeChaptersAboveBookmarks(ordered, (c) => c.checkpoint)
  // 4. The cut, and 5. the seat.
  const ranked = seatLast(ordered.slice(0, places), seat, plan.rule.seat?.minPlaces ?? Number.POSITIVE_INFINITY)
  // 6. The listing by time, then 7. the namespace weights.
  let listed = plan.listing !== null ? listByTime(ranked, plan.listing) : ranked
  if (plan.namespaceWeights !== null) listed = weighNamespaces(listed, plan.namespaceWeights)
  return { ranked, listed, adaptive }
}
