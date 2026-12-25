/**
 * Charter tier, one feature per test file: features/journal-workflow-continuity.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowContinuityWorld, workflowContinuityDefiner } from '../steps/journal-workflow-continuity.steps.js'
import { workflowOutageDefiner } from '../steps/journal-workflow-outage.steps.js'
import { u32Definer } from '../steps/journal-workflow-continuity-u32.steps.js'

runCharterShard('journal-workflow-continuity', (reg: Registry<WorkflowContinuityWorld>) => { workflowContinuityDefiner(reg); workflowOutageDefiner(reg); u32Definer(reg) })
