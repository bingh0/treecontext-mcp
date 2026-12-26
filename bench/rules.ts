/**
 * The ranking rules a judge can compare, by name (D1920). A rule is a table of
 * `src/search-page.ts` and nothing else: there is no second search anywhere.
 *
 * `served` follows the product. Every other row is a rule of a moment, with
 * every number of it written out and none read from the served table, so that
 * it stays what it was when the served table moves on. A rule that was
 * released, or that is put to the owner, gets a row here.
 *
 * A rule may also be spelled at the command line, a name with numbers laid
 * over it: `served,summary=0.5,recency=0.1,page=5,window=0`.
 */
import { SERVED_RULE, type RankingRule } from '../src/search-page.js'

/** Served from 0.1.0-beta.3 (D273) with a report at an agent's prose (D1824), until the ruling of 2026-12-26. */
const BEFORE_2026_12_26: RankingRule = {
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
}

export const RULES: Readonly<Record<string, RankingRule>> = {
  /** What the query tool serves in this checkout. */
  served: SERVED_RULE,
  'before-2026-12-26': BEFORE_2026_12_26,
  /** The same with the two numbers the owner ruled on 2026-12-26: a report at a weight of its own, and a smaller push for newer entries. */
  'ruled-2026-12-26': { ...BEFORE_2026_12_26, weights: { ...BEFORE_2026_12_26.weights, summary: 0.5 }, recency: 0.1 },
}

/** What a rule's spelling may lay over a name, and where it lands. */
const NUMBERS: Readonly<Record<string, (r: RankingRule, v: number) => RankingRule>> = {
  user: (r, v) => ({ ...r, weights: { ...r.weights, user: v } }),
  note: (r, v) => ({ ...r, weights: { ...r.weights, note: v } }),
  summary: (r, v) => ({ ...r, weights: { ...r.weights, summary: v } }),
  assistant: (r, v) => ({ ...r, weights: { ...r.weights, assistant: v } }),
  tool: (r, v) => ({ ...r, weights: { ...r.weights, tool: v } }),
  recency: (r, v) => ({ ...r, recency: v }),
  page: (r, v) => ({ ...r, pageSize: v }),
  window: (r, v) => ({ ...r, window: v }),
  /** 0 takes the seat away; any other number is the fewest places a page must have for it. */
  seat: (r, v) => ({ ...r, seat: v === 0 ? null : { minPlaces: v } }),
  /** 0 leaves a chapter below the bookmark it shares a match with. */
  chapters: (r, v) => ({ ...r, chapterOverBookmark: v !== 0 }),
}
const WHOLE: ReadonlySet<string> = new Set(['page', 'window', 'seat', 'chapters'])

/** The rule a spelling names; throws, saying what it could have been, on a word it does not know. */
export function ruleOf(spelling: string): RankingRule {
  const [name = '', ...laid] = spelling.split(',').map((s) => s.trim())
  if (!Object.hasOwn(RULES, name)) throw new Error(`no such rule: a rule starts with one of ${Object.keys(RULES).join(', ')}`)
  let rule = RULES[name]!
  for (const part of laid) {
    const [key = '', value = ''] = part.split('=')
    const n = Number(value)
    if (!Object.hasOwn(NUMBERS, key) || value === '' || !Number.isFinite(n) || n < 0 || (WHOLE.has(key) && !Number.isInteger(n)) || (key === 'page' && n < 1)) {
      throw new Error(`a rule's numbers are ${Object.keys(NUMBERS).join(', ')}, each as name=number`)
    }
    rule = NUMBERS[key]!(rule, n)
  }
  return rule
}
