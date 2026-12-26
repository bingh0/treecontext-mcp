/**
 * The page judge's mark (D1923): for one set, the entries that left the page
 * against those that came on, one by one, and what is said of it. Pure.
 */
import { mcnemarExactP } from './paired.js'

/** The three outcomes, and only three, in the words bench/README.md has. */
export const OUTCOMES = {
  holds: 'the set loses no more than it gains, or what more it loses is within chance (p of 0.05 or more), and is then shown as a leaning',
  flagged: 'the set loses more than it gains, p below 0.05',
  'guard failed': 'U lost an entry, or an orientation page of the judged rule is without the pointer its seat goes to (O, first line)',
} as const
export type Outcome = keyof typeof OUTCOMES

export const CHANCE = 0.05

/** One set's pairs, side A (the rule or copy judged against) and side B (the one judged). */
export interface Tally { n: number; onA: number; onB: number; firstA: number; firstB: number; left: number; came: number }

export const emptyTally = (): Tally => ({ n: 0, onA: 0, onB: 0, firstA: 0, firstB: 0, left: 0, came: 0 })

/** Where the entry stands on each page: 0 is the first place, -1 is off the page. */
export function count(t: Tally, atA: number, atB: number): void {
  t.n++
  if (atA >= 0) t.onA++
  if (atB >= 0) t.onB++
  if (atA === 0) t.firstA++
  if (atB === 0) t.firstB++
  if (atA >= 0 && atB < 0) t.left++
  if (atA < 0 && atB >= 0) t.came++
}

export function addTally(a: Tally, b: Tally): Tally {
  return { n: a.n + b.n, onA: a.onA + b.onA, onB: a.onB + b.onB, firstA: a.firstA + b.firstA, firstB: a.firstB + b.firstB, left: a.left + b.left, came: a.came + b.came }
}

/** `none lost`: a set that may lose no entry (U). `all on`: every page of side B must have it (O, first line). */
export type Guard = 'none lost' | 'all on'
export type Leaning = 'up' | 'down' | 'level'

/** The set's outcome (null where it had nothing to look for), the sign test's p, and which way it leans. */
export function markOf(t: Tally, guard: Guard | null): { outcome: Outcome | null; p: number; leans: Leaning } {
  const p = mcnemarExactP(t.came, t.left)
  const leans: Leaning = t.came > t.left ? 'up' : t.came < t.left ? 'down' : 'level'
  if (t.n === 0) return { outcome: null, p, leans }
  if (guard !== null) return { outcome: (guard === 'none lost' ? t.left > 0 : t.onB < t.n) ? 'guard failed' : 'holds', p, leans }
  return { outcome: t.left > t.came && p < CHANCE ? 'flagged' : 'holds', p, leans }
}
