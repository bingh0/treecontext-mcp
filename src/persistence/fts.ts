/**
 * FTS5 role-weight helpers for the `nodes_fts` bm25() ranking: the score a
 * search reads a row at, as SQL, with the weights the served rule gives
 * (search-page.ts `SERVED_RULE.weights`, the one home of the numbers).
 */

import type { RoleWeights } from '../core/types.js'
import { ValidationError } from '../errors/index.js'
import { SERVED_RULE, type RankingRule } from '../search-page.js'
import { columnIndex, summaryRowSql } from './fts-columns.js'

export type { RoleWeights }

/** The served weights of the four roles a caller can name (`role_weights`),
 *  read from the served rule. Two-corpus evidence (weighted-arm ledger):
 *  assistant 0.25 is the best-of-program weight. Tool text was lowered to
 *  0.25 on 2026-10-10 (D260): on two live stores captured tool output,
 *  echoes of the orientation query's own earlier runs among it, flooded
 *  that query at a tie with curated notes. Then to 0.1 (D272), on the
 *  mature-journal arm's sweep re-run on captures made under D270
 *  (bench/README.md): shell-ordering, how matching shell rows order among
 *  themselves, holds 53.06% MRR@5 at every weight from 1.0 down to 0.1 and
 *  collapses to 8.33% at 0 (weight 0 flattens the column's term frequency);
 *  at the sweep's recency of 0.5 shell rows reached the orientation query's
 *  first page in 6 of 30 slots at 1.0, 1 at 0.25 and none at 0.1, so 0.1
 *  keeps a margin below the weights that let them in; against 0.25 the
 *  aggregate moves within noise. User and note stay at full weight. */
export const DEFAULT_ROLE_WEIGHTS: Required<RoleWeights> = {
  user: SERVED_RULE.weights.user,
  assistant: SERVED_RULE.weights.assistant,
  tool: SERVED_RULE.weights.tool,
  note: SERVED_RULE.weights.note,
}

export const ROLE_WEIGHT_MIN = 0
export const ROLE_WEIGHT_MAX = 10

/** FG-8: negative weights invert a column's contribution (actively
 *  promotes non-matching rows); absurdly large weights swamp the others.
 *  Reject out-of-range weights before they ever reach bm25(). */
export function validateRoleWeights(weights: RoleWeights): void {
  for (const [key, value] of Object.entries(weights)) {
    if (value === undefined) continue
    if (typeof value !== 'number' || !Number.isFinite(value) || value < ROLE_WEIGHT_MIN || value > ROLE_WEIGHT_MAX) {
      throw new ValidationError(
        `role weight "${key}" must be between ${ROLE_WEIGHT_MIN} and ${ROLE_WEIGHT_MAX}, got ${String(value)}`,
      )
    }
  }
}

const RULE_WEIGHT_KEYS = ['user', 'note', 'summary', 'assistant', 'tool'] as const satisfies ReadonlyArray<keyof RankingRule['weights']>

/**
 * The same check (FG-8) for the weights a rule names: a program may hand a
 * search a rule of its own (`QueryOptions.rule`, D1919), and a weight that
 * `role_weights` refuses must not be served because it came in a rule. A rule
 * is whole: unlike a call's weights, none of the five may be left out.
 */
export function validateRuleWeights(weights: RankingRule['weights']): void {
  const given = weights as Readonly<Record<string, unknown>> | null | undefined
  for (const key of RULE_WEIGHT_KEYS) {
    const value = given?.[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < ROLE_WEIGHT_MIN || value > ROLE_WEIGHT_MAX) {
      throw new ValidationError(
        `the rule's weight "${key}" must be a number between ${String(ROLE_WEIGHT_MIN)} and ${String(ROLE_WEIGHT_MAX)}, got ${String(value)}`,
      )
    }
  }
}

/**
 * FG-3: the ONE place that builds the bm25 weight vector of the four index
 * columns. bm25() silently defaults omitted TRAILING weights to 1.0 (pinned in
 * features/design/role-weighted-fts.feature
 * / the role-weighted-fts scenario "an omitted trailing weight silently
 * means one point zero") — a forgotten fourth argument full-weights a
 * column with no error anywhere. Always returning all four, in column
 * order, from a single total function makes that arity mistake structurally
 * impossible for callers.
 */
export function roleWeightVector(overrides?: RoleWeights): [number, number, number, number] {
  if (overrides) validateRoleWeights(overrides)
  const w = { ...DEFAULT_ROLE_WEIGHTS, ...overrides }
  return [w.user, w.assistant, w.tool, w.note]
}

const PROSE_COLUMN = columnIndex('assistant_text')

/**
 * The score of a row, as the search reads it (D1916): the weighted bm25 over
 * the four index columns, all four weights always (FG-3), where the prose
 * column's weight is chosen by the row: a subagent's summary its own
 * (`RankingRule.weights.summary`), any other row of that column an agent's
 * prose. Each row's words sit in exactly one column, so this is the score a
 * fifth index column would give (held by tests/search-page-weights.test.ts
 * against a store that has one). `n` is the alias prefix of `nodes`; bind
 * `scoreParams` to its placeholders, in order.
 *
 * CASE, never AND: it alone promises the order of evaluation, so the row's
 * metadata is read only where its words sit in the prose column. (That it is
 * JSON the store's own index over it holds: idx_nodes_resume_pointers
 * refuses a write of any other text.)
 */
export function scoreSql(n: string = 'n.'): string {
  return 'bm25(nodes_fts, ?, '
    + `CASE WHEN ${n}index_col IS NOT ${String(PROSE_COLUMN)} THEN ? WHEN ${summaryRowSql(`${n}metadata_json`)} THEN ? ELSE ? END`
    + ', ?, ?)'
}

/**
 * The weights `scoreSql` binds, in its placeholders' order, from the rule's
 * and what the call laid over them (both validated, FG-8). A call that weighs
 * an agent's prose weighs its subagents' reports with it, as it did before a
 * report had a number of its own in the rule.
 */
export function scoreParams(overrides: RoleWeights | undefined, weights: RankingRule['weights']): number[] {
  validateRuleWeights(weights)
  if (overrides) validateRoleWeights(overrides)
  // Laid over as `roleWeightVector` lays them: a key the call names wins, whatever it holds.
  const w = { user: weights.user, assistant: weights.assistant, tool: weights.tool, note: weights.note, ...overrides }
  const summary = overrides !== undefined && 'assistant' in overrides ? w.assistant : weights.summary
  return [w.user, w.assistant, summary, w.assistant, w.tool, w.note]
}
