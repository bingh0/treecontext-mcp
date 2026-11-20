/**
 * Design tier, one feature per test file: features/design/fingerprint-digest.feature.
 * Every shard of the directory passes the same manifest, and the vitest
 * config's gherkin-node-test reporter writes it after a full run. A
 * feature added to features/design/ without a shard file fails the run
 * (and tests/feature-guards.test.ts).
 */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { runFeatures } from 'gherkin-node-test/vitest'
import { fingerprintDigestDefiner } from '../steps/fingerprint-digest.steps.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))

runFeatures(join(HERE, '../../features/design'), { 'fingerprint-digest': fingerprintDigestDefiner }, {
  only: ['fingerprint-digest'],
  manifest: join(HERE, '../../features/design/run-manifest.ndjson'),
})
