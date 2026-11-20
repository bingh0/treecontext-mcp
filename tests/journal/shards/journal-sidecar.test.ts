/**
 * Charter tier, one feature per test file: features/journal-sidecar.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type SidecarWorld } from '../sidecar-world.js'
import { sidecarDefiner } from '../steps/journal-sidecar.steps.js'

runCharterShard('journal-sidecar', sidecarDefiner satisfies Definer<SidecarWorld>)
