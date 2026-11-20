/**
 * Charter tier, one feature per test file: features/journal-orchestration.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type OrchestrationWorld, orchestrationDefiner } from '../steps/journal-orchestration.steps.js'

runCharterShard('journal-orchestration', orchestrationDefiner satisfies Definer<OrchestrationWorld>)
