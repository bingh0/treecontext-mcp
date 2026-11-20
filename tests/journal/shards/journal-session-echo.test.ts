/**
 * Charter tier, one feature per test file: features/journal-session-echo.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type SessionEchoWorld, sessionEchoDefiner } from '../steps/journal-session-echo.steps.js'

runCharterShard('journal-session-echo', sessionEchoDefiner satisfies Definer<SessionEchoWorld>)
