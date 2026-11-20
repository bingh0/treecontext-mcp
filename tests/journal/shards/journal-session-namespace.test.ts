/**
 * Charter tier, one feature per test file: features/journal-session-namespace.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type SessionNamespaceWorld, sessionNamespaceDefiner } from '../steps/journal-session-namespace.steps.js'

runCharterShard('journal-session-namespace', sessionNamespaceDefiner satisfies Definer<SessionNamespaceWorld>)
