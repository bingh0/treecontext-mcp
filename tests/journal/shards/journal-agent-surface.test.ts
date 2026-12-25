/**
 * Charter tier, one feature per test file: features/journal-agent-surface.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type AgentSurfaceWorld, agentSurfaceDefiner, agentSurfaceSchemaDefiner } from '../steps/journal-agent-surface.steps.js'
import { orderByTimeSteps } from '../steps/journal-agent-surface-u33-order.steps.js'

runCharterShard('journal-agent-surface', (reg: Registry<AgentSurfaceWorld>) => { agentSurfaceDefiner(reg); agentSurfaceSchemaDefiner(reg); orderByTimeSteps(reg) })
