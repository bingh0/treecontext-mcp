/**
 * Charter tier, one feature per test file: features/journal-media.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type MediaWorld, mediaDefiner } from '../steps/journal-media.steps.js'

runCharterShard('journal-media', mediaDefiner satisfies Definer<MediaWorld>)
