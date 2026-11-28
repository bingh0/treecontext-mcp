/**
 * Charter tier, one feature per test file: features/journal-workflow-briefs.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's. The briefs' own steps and the workers' (unit
 * 18) are composed here, over one world.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowBriefsWorld, workflowBriefsDefiner } from '../steps/journal-workflow-briefs.steps.js'
import { type WorkflowWorkersWorld, workflowWorkersDefiner } from '../steps/journal-workflow-workers.steps.js'
import { workflowBriefsFx11MixDefiner } from '../steps/journal-workflow-briefs-fx11-mix.steps.js'

runCharterShard('journal-workflow-briefs', (reg: Registry<WorkflowBriefsWorld & WorkflowWorkersWorld>) => { workflowBriefsDefiner(reg); workflowWorkersDefiner(reg); workflowBriefsFx11MixDefiner(reg as never) })
