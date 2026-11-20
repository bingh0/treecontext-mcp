/**
 * Charter tier, one feature per test file: features/journal-workers.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkersWorld, workersDefiner } from '../steps/journal-workers.steps.js'

runCharterShard('journal-workers', workersDefiner satisfies Definer<WorkersWorld>)
