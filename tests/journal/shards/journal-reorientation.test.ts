/**
 * Charter tier, one feature per test file: features/journal-reorientation.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer, type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type ReorientationWorld, reorientationDefiner } from '../steps/journal-reorientation.steps.js'
import { ownChapterSteps } from '../steps/journal-reorientation-own-chapter.steps.js'

// D1830's steps are registered here, not from the feature's own steps file:
// they open the git world of the orchestration steps, which import that file.
const definer = (reg: Registry<ReorientationWorld>): void => {
  reorientationDefiner(reg)
  ownChapterSteps(reg as never)
}

runCharterShard('journal-reorientation', definer satisfies Definer<ReorientationWorld>)
