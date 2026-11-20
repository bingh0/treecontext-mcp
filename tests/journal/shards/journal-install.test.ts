/**
 * Charter tier, one feature per test file: features/journal-install.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type InstallWorld } from '../install-harness.js'
import { installDefiner } from '../steps/journal-install.steps.js'

runCharterShard('journal-install', installDefiner satisfies Definer<InstallWorld>)
