/**
 * Charter tier, one feature per test file: features/journal-handoff.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type HandoffWorld, handoffDefiner } from '../steps/journal-handoff.steps.js'

runCharterShard('journal-handoff', handoffDefiner satisfies Definer<HandoffWorld>)
