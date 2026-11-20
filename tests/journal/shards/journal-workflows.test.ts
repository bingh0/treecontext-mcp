/**
 * Charter tier, one feature per test file: features/journal-workflows.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowsWorld, workflowsDefiner } from '../steps/journal-workflows.steps.js'

runCharterShard('journal-workflows', workflowsDefiner satisfies Definer<WorkflowsWorld>)
