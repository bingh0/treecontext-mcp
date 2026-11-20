/**
 * Charter tier, one feature per test file: features/journal-namespaces.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type NamespacesWorld, namespacesDefiner } from '../steps/journal-namespaces.steps.js'

runCharterShard('journal-namespaces', namespacesDefiner satisfies Definer<NamespacesWorld>)
