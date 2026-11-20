/**
 * Charter tier, one feature per test file: features/journal-workflow-reading.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowReadingWorld, workflowReadingDefiner } from '../steps/journal-workflow-reading.steps.js'

runCharterShard('journal-workflow-reading', workflowReadingDefiner satisfies Definer<WorkflowReadingWorld>)
