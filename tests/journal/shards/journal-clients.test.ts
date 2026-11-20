/**
 * Charter tier, one feature per test file: features/journal-clients.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type ClientsWorld, clientsDefiner } from '../steps/journal-clients.steps.js'

runCharterShard('journal-clients', clientsDefiner satisfies Definer<ClientsWorld>)
