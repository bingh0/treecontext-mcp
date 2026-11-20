/**
 * Charter tier, one feature per test file: features/journal-search-modes.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type SearchModesWorld, searchModesDefiner } from '../steps/journal-search-modes.steps.js'

runCharterShard('journal-search-modes', searchModesDefiner satisfies Definer<SearchModesWorld>)
