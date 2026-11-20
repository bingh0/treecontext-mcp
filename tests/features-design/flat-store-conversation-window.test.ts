/**
 * Design tier, one feature per test file: features/design/flat-store-conversation-window.feature.
 * Every shard of the directory passes the same manifest, and the vitest
 * config's gherkin-node-test reporter writes it after a full run. A
 * feature added to features/design/ without a shard file fails the run
 * (and tests/feature-guards.test.ts).
 */
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { runFeatures } from 'gherkin-node-test/vitest'
import { flatStoreConversationWindowDefiner } from '../steps/flat-store-conversation-window.steps.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))

runFeatures(join(HERE, '../../features/design'), { 'flat-store-conversation-window': flatStoreConversationWindowDefiner }, {
  only: ['flat-store-conversation-window'],
  manifest: join(HERE, '../../features/design/run-manifest.ndjson'),
})
