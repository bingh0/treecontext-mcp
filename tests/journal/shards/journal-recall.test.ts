/**
 * Charter tier, one feature per test file: features/journal-recall.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type RecallWorld, recallDefiner, recallNoModelDefiner } from '../steps/journal-recall.steps.js'
import { columnsDefiner } from '../steps/journal-recall-u24-columns.steps.js'

runCharterShard('journal-recall', (reg: Registry<RecallWorld>) => { recallDefiner(reg); recallNoModelDefiner(reg); columnsDefiner(reg) })
