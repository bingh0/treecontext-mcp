/**
 * Charter tier, one feature per test file: features/journal-capture.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type CaptureWorld } from '../capture-harness.js'
import { captureDefiner } from '../steps/journal-capture.steps.js'

runCharterShard('journal-capture', captureDefiner satisfies Definer<CaptureWorld>)
