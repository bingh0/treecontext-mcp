/**
 * Charter tier, one feature per test file: features/journal-reorientation.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type ReorientationWorld, reorientationDefiner } from '../steps/journal-reorientation.steps.js'

runCharterShard('journal-reorientation', reorientationDefiner satisfies Definer<ReorientationWorld>)
