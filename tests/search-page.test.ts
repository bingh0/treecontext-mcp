/**
 * The one ranking function (src/search-page.ts, D1915): each stage's work and
 * its place in the one order, on candidates written by hand, and what
 * `planPage` settles for each caller's rule. No store: the function is pure.
 *
 * The pages themselves, on a journal and through the doors, are held by
 * tests/search-page-differential.test.ts; this file says WHY each is what it
 * is, one condition a test.
 */
import { describe, expect, it } from 'vitest'
import {
  LIBRARY_RULE, SERVED_RULE, countAdaptive, fuseRecency, listByTime, newnessOf, planPage, rankPage, recencyAsked, seatLast, weighNamespaces,
  type Candidate, type PageAsk, type PageFacts, type RankingRule,
} from '../src/search-page.js'

const DAY = 86_400
const NOW = 1_800_000_000

/** A candidate: `c('a', 9, 3)` is entry a, score 9, three days old. */
function c(nodeId: string, similarity: number, daysOld: number, more: Partial<Candidate> = {}): Candidate {
  return { nodeId, similarity, createdAt: NOW - daysOld * DAY, checkpoint: null, namespace: undefined, ...more }
}
const ids = (xs: readonly Candidate[]): string => xs.map((x) => x.nodeId).join(' ')
const WORDS: PageFacts = { words: true, sifted: false, lane: false }
const IN_LANE: PageFacts = { words: true, sifted: false, lane: true }
const plan = (ask: PageAsk, facts: PageFacts = WORDS, rule: RankingRule = SERVED_RULE) => planPage(ask, rule, facts)

describe('the two rules: what the query tool serves, and what a program that names no rule gets', () => {
  it('the library rule is the served rule with recency off, a page of five and no window (D273 keeps the library at 0)', () => {
    expect(LIBRARY_RULE).toEqual({ ...SERVED_RULE, recency: 0, pageSize: 5, window: 0 })
    expect(SERVED_RULE.recency).toBeGreaterThan(0)
    expect(SERVED_RULE.window).toBeGreaterThan(0)
  })

  it('neither table can be written to: a program that tries a number makes a rule of its own', () => {
    // Every object of both tables, the inner ones too, which the two share.
    const parts = (rule: RankingRule): object[] => [rule, ...Object.values(rule).filter((v): v is object => typeof v === 'object' && v !== null)]
    for (const rule of [SERVED_RULE, LIBRARY_RULE]) {
      expect(parts(rule).length).toBeGreaterThanOrEqual(6)
      for (const part of parts(rule)) expect(Object.isFrozen(part)).toBe(true)
    }
    const open = (rule: RankingRule): Record<string, Record<string, number>> => rule as unknown as Record<string, Record<string, number>>
    const flat = (rule: RankingRule): Record<string, unknown> => rule as unknown as Record<string, unknown>
    // The review's two: the served page size, and the library's weight, which is the served one's object.
    expect(() => { flat(SERVED_RULE)['pageSize'] = 9 }).toThrow(TypeError)
    expect(() => { open(LIBRARY_RULE)['weights']!['user'] = 0 }).toThrow(TypeError)
    expect(() => { open(SERVED_RULE)['adaptive']!['tieDelta'] = 1 }).toThrow(TypeError)
    expect(() => { open(SERVED_RULE)['seat']!['minPlaces'] = 1 }).toThrow(TypeError)
    expect(() => { delete flat(SERVED_RULE)['seat'] }).toThrow(TypeError)
    expect([SERVED_RULE.pageSize, LIBRARY_RULE.weights.user, SERVED_RULE.weights.user, SERVED_RULE.adaptive.tieDelta, SERVED_RULE.seat?.minPlaces]).toEqual([3, 1, 1, 0.08, 2])
    // A rule of one's own is an ordinary object, and a search plans by it.
    const mine: RankingRule = { ...SERVED_RULE, pageSize: 9, weights: { ...SERVED_RULE.weights, user: 0 } }
    expect(plan({}, WORDS, mine).places).toBe(9)
    expect(plan({}).places).toBe(3)
  })

  it('a report weighs what an agent\'s prose weighs (D1824), as a number of its own', () => {
    expect(SERVED_RULE.weights.summary).toBe(SERVED_RULE.weights.assistant)
    expect(Object.keys(SERVED_RULE.weights).sort()).toEqual(['assistant', 'note', 'summary', 'tool', 'user'])
  })
})

describe('planPage settles what was asked against the rule', () => {
  it('a call that names nothing gets the rule\'s page size, recency and window', () => {
    const served = plan({})
    expect([served.places, served.recency, served.window]).toEqual([SERVED_RULE.pageSize, SERVED_RULE.recency, SERVED_RULE.window])
    const library = plan({}, WORDS, LIBRARY_RULE)
    expect([library.places, library.recency, library.window]).toEqual([5, 0, 0])
  })

  it('what the call names wins, a zero too', () => {
    const p = plan({ topK: 7, recencyWeight: 0, conversationWindow: 0 })
    expect([p.places, p.recency, p.window]).toEqual([7, 0, 0])
    expect(plan({ recencyWeight: 1.5 }).recency).toBe(1.5)
  })

  it('the served recency is not given to an adaptive call nor to a listing by time; one the call names is', () => {
    expect(recencyAsked({ adaptive: true }, SERVED_RULE)).toBe(0)
    expect(recencyAsked({ listing: 'chronological' }, SERVED_RULE)).toBe(0)
    expect(recencyAsked({ adaptive: true, recencyWeight: 0.4 }, SERVED_RULE)).toBe(0.4)
    expect(plan({ listing: 'reverse_chronological', recencyWeight: 0.4 }).recency).toBe(0.4)
  })

  it('no stage of a ranking runs on a search with no words, nor on candidates taken by time', () => {
    for (const p of [plan({ adaptive: true, recencyWeight: 1 }, { ...IN_LANE, words: false }), plan({ adaptive: true, recencyWeight: 1, sortBy: 'chronological' }, IN_LANE)]) {
      expect([p.recency, p.adaptiveCeiling, p.placement, p.seat]).toEqual([0, null, false, false])
    }
    // Only the page is read, unless a filter sifts it.
    expect(plan({ topK: 4, sortBy: 'chronological' }).pool).toBe(4)
    expect(plan({ topK: 4 }, { ...WORDS, words: false }).pool).toBe(4)
    expect(plan({ topK: 4, sortBy: 'chronological' }, { ...WORDS, sifted: true }).pool).toBe(SERVED_RULE.pool.siftedLeast)
  })

  it('the candidates read: four a place and never fewer than fifty; twice the adaptive ceiling under recency or an adaptive count; five a place and never fewer than 200 where a filter sifts them', () => {
    const { pool } = SERVED_RULE
    expect(plan({ topK: 3, recencyWeight: 0 }).pool).toBe(pool.least)
    expect(plan({ topK: 20, recencyWeight: 0 }).pool).toBe(20 * pool.perPlace)
    // Under recency the ceiling is three pages when the call names none.
    expect(plan({ topK: 20 }).pool).toBe(20 * SERVED_RULE.adaptiveCeilingPages * pool.perCeilingPlace)
    expect(plan({ topK: 20, adaptiveMax: 1 }).pool).toBe(20 * pool.perPlace)
    expect(plan({ topK: 3, adaptive: true, adaptiveMax: 50 }).pool).toBe(50 * pool.perCeilingPlace)
    expect(plan({ topK: 3 }, { ...WORDS, sifted: true }).pool).toBe(pool.siftedLeast)
    expect(plan({ topK: 60, recencyWeight: 0 }, { ...WORDS, sifted: true }).pool).toBe(60 * pool.siftedPerPlace)
  })

  it('the seat is looked for only in a lane, on a page of two places or more, and never on a listing', () => {
    expect(plan({ topK: 3 }, IN_LANE).seat).toBe(true)
    expect(plan({ topK: 3 }, WORDS).seat).toBe(false)
    expect(plan({ topK: 1 }, IN_LANE).seat).toBe(false)
    expect(plan({ topK: 2 }, IN_LANE).seat).toBe(true)
    expect(plan({ topK: 3, listing: 'chronological' }, IN_LANE).seat).toBe(false)
    expect(plan({ topK: 3, chapterPlacement: false }, IN_LANE).seat).toBe(false)
    // An adaptive page may grow to its ceiling: a budget of one with a ceiling of three can take a seat.
    expect(plan({ topK: 1, adaptive: true }, IN_LANE).seat).toBe(true)
    expect(plan({ topK: 1, adaptive: true, adaptiveMax: 1 }, IN_LANE).seat).toBe(false)
    expect(plan({ topK: 3 }, IN_LANE, { ...SERVED_RULE, seat: null }).seat).toBe(false)
  })

  it('a listing by time places no chapter; namespace weights that name nothing are no stage', () => {
    expect(plan({}).placement).toBe(true)
    expect(plan({ listing: 'chronological' }).placement).toBe(false)
    expect(plan({ chapterPlacement: false }).placement).toBe(false)
    expect(plan({}, WORDS, { ...SERVED_RULE, chapterOverBookmark: false }).placement).toBe(false)
    expect(plan({ namespaceWeights: {} }).namespaceWeights).toBeNull()
    expect(plan({ namespaceWeights: { a: 2 } }).namespaceWeights).toEqual({ a: 2 })
  })
})

describe('stage 1: recency fusion (D56, D273, D1889)', () => {
  it('equal strength: the newer first; the best match by its words keeps the first place from the newest, twelve places below it', () => {
    const tied = [c('old', 5, 30), c('new', 5, 1), c('mid', 5, 10)]
    expect(ids(fuseRecency(tied, 0.25, SERVED_RULE))).toBe('new mid old')
    // The best is the oldest of thirteen; each weaker one is newer than the one above it.
    const strong = [c('best', 9, 400), ...Array.from({ length: 12 }, (_, i) => c(`w${String(i)}`, 5 - i * 0.1, 12 - i))]
    expect(fuseRecency(strong, SERVED_RULE.recency, SERVED_RULE)[0]!.nodeId).toBe('best')
    // Where the second by its words is also the newest of them all, it passes the best: the price of the served weight.
    const passed = [c('best', 9, 400), c('second', 8.9, 0), ...Array.from({ length: 11 }, (_, i) => c(`w${String(i)}`, 5 - i * 0.1, 30 + i))]
    expect(fuseRecency(passed, SERVED_RULE.recency, SERVED_RULE)[0]!.nodeId).toBe('second')
    expect(fuseRecency(passed, 0, SERVED_RULE)[0]!.nodeId).toBe('best')
  })

  it('scores closer than the tie share a rank, so recency decides between them', () => {
    const near = [c('a', 5, 9), c('b', 5 - 1e-12, 1)]
    expect(ids(fuseRecency(near, 0.25, SERVED_RULE))).toBe('b a')
    const apart = [c('a', 5, 9), c('b', 4, 8), c('x', 3, 7), c('y', 2, 6)]
    expect(ids(fuseRecency(apart, 0.25, SERVED_RULE))).toBe('a b x y')
  })

  it('the weight is the price: at a large one the newest of the candidates leads; the fusion\'s constant sets how far a rank reaches', () => {
    const list = [c('best', 9, 50), c('second', 8, 40), c('newest', 1, 0)]
    expect(fuseRecency(list, 0.25, SERVED_RULE)[0]!.nodeId).toBe('best')
    expect(fuseRecency(list, 2, SERVED_RULE)[0]!.nodeId).toBe('newest')
    // 1/60 + w/62 against 1/62 + w/60: the first wins while w < 1; with a constant of 1 rank weighs more and the newest needs more.
    const two = [c('a', 9, 5), c('m', 8, 3), c('b', 7, 1)]
    expect(fuseRecency(two, 1.2, SERVED_RULE)[0]!.nodeId).toBe('b')
    expect(fuseRecency(two, 0.8, SERVED_RULE)[0]!.nodeId).toBe('a')
  })

  it('a date no calendar holds ranks as the oldest, never as the newest for ever', () => {
    expect(newnessOf(NOW)).toBe(NOW)
    expect(newnessOf(9e15)).toBe(-Number.MAX_VALUE)
    expect(newnessOf(-9e15)).toBe(-Number.MAX_VALUE)
    const tied = [c('odd', 5, 0, { createdAt: 9e15 }), c('real', 5, 3)]
    expect(ids(fuseRecency(tied, 0.25, SERVED_RULE))).toBe('real odd')
  })
})

describe('stage 2: the adaptive count reads the scores before the placement (D44)', () => {
  it('a clear break cuts the page below the budget; a fused order has none and returns the budget, flat', () => {
    const list = [c('a', 10, 1), c('b', 9.9, 2), c('x', 2, 3), c('y', 1.9, 4), c('z', 1.8, 5)]
    expect(countAdaptive(list, 3, 9, false, SERVED_RULE)).toMatchObject({ returnedK: 2, flat: false })
    expect(countAdaptive(list, 3, 9, true, SERVED_RULE)).toEqual({ returnedK: 3, confidence: 0, flat: true })
    // Never more than the ceiling, nor than there are; a page of none still says one (as the reply always has).
    expect(countAdaptive(list, 9, 4, true, SERVED_RULE).returnedK).toBe(4)
    expect(countAdaptive([], 3, 9, false, SERVED_RULE).returnedK).toBe(1)
  })

  // The three numbers of where the cut falls (`RankingRule.adaptive`), each held from both sides by
  // score lists written from their breaks: `falling(0.5, 0.2)` is three scores, 100, 99.5 and 99.3.
  const falling = (...breaks: number[]): Candidate[] => {
    const list = [c('s0', 100, 0)]
    for (const [i, b] of breaks.entries()) list.push(c(`s${String(i + 1)}`, list[i]!.similarity - b, i + 1))
    return list
  }
  const cutOf = (list: Candidate[], rule: RankingRule = SERVED_RULE): number => countAdaptive(list, 3, list.length, false, rule).returnedK
  const small = [0.01, 0.01, 0.01, 0.01, 0.01, 0.01]
  // Ten scores: a break after the second, and the largest break of all after the ninth.
  const earlyAndLate = (early: number): Candidate[] => falling(0.01, early, ...small, 1)
  // Ten scores: the largest break first, the next right behind it.
  const twoSteps = (second: number): Candidate[] => falling(1, second, ...small, 0.01)
  // Six scores whose first break is `share` of the whole range, the rest of it in four equal breaks.
  const firstBreakOf = (share: number): Candidate[] => falling(share, ...Array.from({ length: 4 }, () => (1 - share) / 4))

  it('a list whose largest break is under a quarter of its range is flat and gets its budget; at a quarter or more it is cut at the break', () => {
    expect(countAdaptive(firstBreakOf(0.24), 3, 6, false, SERVED_RULE)).toMatchObject({ returnedK: 3, flat: true })
    expect(countAdaptive(firstBreakOf(0.26), 3, 6, false, SERVED_RULE)).toMatchObject({ returnedK: 1, flat: false })
  })

  it('a second step within the tie of the first is one cliff, cut after it; a smaller one is left below the cut', () => {
    // The second step scores `second` less a tenth of the position's price, against 1: within 0.08 of it from 0.935 up.
    expect(cutOf(twoSteps(0.94))).toBe(2)
    expect(cutOf(twoSteps(0.93))).toBe(1)
  })

  it('a break late in the list pays for its place: the page is cut there only while an earlier break does not beat it by more than the tie', () => {
    // The early break scores `early` less 0.1 of the price, the late one 1 less 0.8 of it: at 0.15 a place and
    // a tie of 0.08 the late break holds the cut while the early one is no more than 0.975.
    expect(cutOf(earlyAndLate(0.97))).toBe(9)
    expect(cutOf(earlyAndLate(0.98))).toBe(2)
  })

  it('a rule that names other numbers is cut by them: the count reads the rule it is handed, no number of its own', () => {
    const rule = (adaptive: Partial<RankingRule['adaptive']>): RankingRule => ({ ...SERVED_RULE, adaptive: { ...SERVED_RULE.adaptive, ...adaptive } })
    expect(cutOf(firstBreakOf(0.24), rule({ minConfidence: 0.2 }))).toBe(1)
    expect(cutOf(twoSteps(0.93), rule({ tieDelta: 0.1 }))).toBe(2)
    expect(cutOf(earlyAndLate(0.97), rule({ positionLambda: 0.3 }))).toBe(2)
    // And through the whole function: the plan carries the rule to the stage.
    const flatter = rankPage(firstBreakOf(0.24), plan({ topK: 3, adaptive: true, adaptiveMax: 6 }, WORDS, rule({ minConfidence: 0.2 })), null)
    expect(flatter.adaptive).toMatchObject({ returnedK: 1, flat: false })
    expect(rankPage(firstBreakOf(0.24), plan({ topK: 3, adaptive: true, adaptiveMax: 6 }), null).adaptive).toMatchObject({ returnedK: 3, flat: true })
  })

  it('a chapter lifted above a bookmark does not change the count: the break is read from the order fusion left', () => {
    // By score: a bookmark, a second strong row, then a chapter after the break.
    const list = [c('mark', 10, 1, { checkpoint: 'bookmark' }), c('b', 9.9, 2), c('chap', 2, 3, { checkpoint: 'chapter' }), c('y', 1.9, 4)]
    const page = rankPage(list, plan({ topK: 3, adaptive: true }), null)
    expect(page.adaptive).toMatchObject({ returnedK: 2 })
    // The count is two; the placement then decides which two.
    expect(ids(page.ranked)).toBe('chap mark')
  })
})

describe('stage 3: chapter over bookmark, after fusion and before the cut (D275)', () => {
  const list = [c('mark', 9, 1, { checkpoint: 'bookmark' }), c('a', 8, 2), c('b', 7, 3), c('chap', 6, 40, { checkpoint: 'chapter' })]

  it('a chapter behind a bookmark is placed just above it, and so reaches a page it had not', () => {
    expect(ids(rankPage(list, plan({ topK: 3, recencyWeight: 0 }), null).ranked)).toBe('chap mark a')
    expect(ids(rankPage(list, plan({ topK: 3, recencyWeight: 0, chapterPlacement: false }), null).ranked)).toBe('mark a b')
  })

  it('it runs on the fused order: fusion decides which bookmark stands first', () => {
    // By words the old bookmark leads; fused, the new row passes it, and the chapter goes above the bookmark, not above the new row.
    const fused = [c('mark', 5, 300, { checkpoint: 'bookmark' }), c('new', 5, 0), c('chap', 4.9, 200, { checkpoint: 'chapter' })]
    expect(ids(rankPage(fused, plan({ topK: 3, recencyWeight: 0.25 }), null).ranked)).toBe('new chap mark')
    // And it runs after it: a chapter stands above the bookmark it follows though the bookmark is the newest of all.
    const newest = [c('mark', 9, 0, { checkpoint: 'bookmark' }), c('a', 8, 5), c('chap', 7, 300, { checkpoint: 'chapter' })]
    expect(ids(rankPage(newest, plan({ topK: 3, recencyWeight: 0.25 }), null).ranked)).toBe('chap mark a')
  })
})

describe('stages 4 and 5: the cut, then the seat in the last place (D374, D1776)', () => {
  const list = [c('a', 9, 1), c('b', 8, 2), c('x', 7, 3), c('y', 6, 4)]
  const seat = c('plan', 0.5, 9)

  it('the seat takes the last place of the cut page and keeps its own score; the page keeps its length', () => {
    const page = rankPage(list, plan({ topK: 3, recencyWeight: 0 }, IN_LANE), seat).ranked
    expect(ids(page)).toBe('a b plan')
    expect(page[2]!.similarity).toBe(0.5)
  })

  it('never the first place: a page of one keeps its best hit', () => {
    expect(ids(seatLast([list[0]!], seat, SERVED_RULE.seat!.minPlaces))).toBe('a')
    expect(ids(seatLast(list.slice(0, 2), seat, SERVED_RULE.seat!.minPlaces))).toBe('a plan')
  })

  it('a page that already holds the pointer is left as it ranked', () => {
    expect(ids(seatLast([list[0]!, seat, list[1]!], seat, 2))).toBe('a plan b')
  })

  it('the seat is given after the placement and after the adaptive count', () => {
    const marks = [c('mark', 9, 1, { checkpoint: 'bookmark' }), c('a', 8, 2), c('chap', 7, 3, { checkpoint: 'chapter' }), c('y', 6, 4)]
    // Placed: chap mark a; cut at three; the seat takes the last of those.
    expect(ids(rankPage(marks, plan({ topK: 3, recencyWeight: 0 }, IN_LANE), seat).ranked)).toBe('chap mark plan')
    // An adaptive page of two: the seat takes its second place.
    const broken = [c('a', 10, 1), c('b', 9.9, 2), c('x', 2, 3), c('y', 1.9, 4)]
    expect(ids(rankPage(broken, plan({ topK: 3, adaptive: true }, IN_LANE), seat).ranked)).toBe('a plan')
  })
})

describe('stage 6: a listing by time lists the page already chosen (D1872)', () => {
  const list = [c('strong-old', 9, 300), c('mid', 8, 5), c('strong-new', 7, 1), c('weak-newest', 1, 0)]

  it('the same entries a relevance page holds, in the order of their moments; a newer, weaker match stays off', () => {
    const p = plan({ topK: 3, listing: 'reverse_chronological' })
    const page = rankPage(list, p, null)
    expect(ids(page.ranked)).toBe('strong-old mid strong-new')
    expect(ids(page.listed)).toBe('strong-new mid strong-old')
    expect(ids(rankPage(list, plan({ topK: 3, listing: 'chronological' }), null).listed)).toBe('strong-old mid strong-new')
  })

  it('entries of one moment keep the order they ranked in; a date no calendar holds is listed by its number', () => {
    const same = [c('a', 9, 2), c('b', 8, 2), c('x', 7, 9)]
    expect(ids(listByTime(same, 'reverse_chronological'))).toBe('a b x')
    expect(ids(listByTime([c('real', 9, 1), c('odd', 8, 0, { createdAt: 9e15 })], 'reverse_chronological'))).toBe('odd real')
  })

  it('the windows\' order is the ranked page, not the listing', () => {
    const page = rankPage(list, plan({ topK: 3, listing: 'chronological' }), null)
    expect(page.ranked[0]!.nodeId).toBe('strong-old')
    expect(page.listed).not.toBe(page.ranked)
    // With no listing and no namespace weights the two are one page.
    const plain = rankPage(list, plan({ topK: 3 }), null)
    expect(plain.listed).toBe(plain.ranked)
  })
})

describe('stage 7: the namespace weights re-rank the chosen page, last', () => {
  const list = [c('a', 9, 1, { namespace: 'x' }), c('b', 8, 2, { namespace: 'y' }), c('plain', 7, 3), c('off', 6, 4, { namespace: 'y' })]

  it('each hit by its score times its namespace\'s weight; a namespace not named, and a hit with none, weigh one', () => {
    expect(ids(weighNamespaces(list.slice(0, 3), { y: 2 }))).toBe('b a plain')
    expect(ids(weighNamespaces(list.slice(0, 3), { x: 0 }))).toBe('b plain a')
    expect(ids(weighNamespaces(list.slice(0, 3), { nosuch: 9 }))).toBe('a b plain')
  })

  it('it moves no entry on or off the page: a heavier namespace below the cut stays below it', () => {
    const page = rankPage(list, plan({ topK: 3, recencyWeight: 0, namespaceWeights: { y: 5 } }), null)
    expect(ids(page.listed)).toBe('b a plain')
    expect(ids(page.ranked)).toBe('a b plain')
  })

  it('it orders by the weighted score alone: the seat\'s last place and a listing by time do not survive it', () => {
    const seat = c('plan', 8.5, 9)
    const seated = rankPage(list, plan({ topK: 3, recencyWeight: 0, namespaceWeights: { nosuch: 1 } }, IN_LANE), seat)
    expect(ids(seated.ranked)).toBe('a b plan')
    expect(ids(seated.listed)).toBe('a plan b')
    const listed = rankPage(list, plan({ topK: 3, listing: 'chronological', namespaceWeights: { nosuch: 1 } }), null)
    expect(ids(listed.listed)).toBe('a b plain')
  })
})

describe('the one order of the stages', () => {
  it('fusion, the count, the placement, the cut, the seat, the listing, the namespaces: one page shows each in its place', () => {
    const list = [
      c('mark', 9, 300, { checkpoint: 'bookmark' }),
      c('new', 9, 0, { namespace: 'n' }),
      c('b', 8, 2),
      c('chap', 7, 100, { checkpoint: 'chapter' }),
      c('y', 6, 4),
    ]
    const seat = c('plan', 0.2, 50)
    // Fused: new leads the tie with mark. Placed: chap above mark. Cut at three: new chap mark. Seat: new chap plan.
    const ranked = rankPage(list, plan({ topK: 3 }, IN_LANE), seat)
    expect(ids(ranked.ranked)).toBe('new chap plan')
    expect(ranked.listed).toBe(ranked.ranked)
    // The seat is given after the placement: a pointer in the seat is not lifted above a bookmark the page holds.
    const pointer = c('plan', 0.2, 50, { checkpoint: 'chapter' })
    expect(ids(rankPage(list, plan({ topK: 4 }, IN_LANE), pointer).ranked)).toBe('new chap mark plan')
    // The namespaces come after the seat: 'new' at a weight of 0 falls to the end.
    expect(ids(rankPage(list, plan({ topK: 3, namespaceWeights: { n: 0 } }, IN_LANE), seat).listed)).toBe('chap plan new')
  })
})
