/**
 * Charter tier, one feature per test file: features/journal-workflow-briefs.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowBriefsWorld, workflowBriefsDefiner } from '../steps/journal-workflow-briefs.steps.js'

runCharterShard('journal-workflow-briefs', workflowBriefsDefiner satisfies Definer<WorkflowBriefsWorld>)
