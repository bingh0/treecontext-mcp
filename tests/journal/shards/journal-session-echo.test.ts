/**
 * Charter tier, one feature per test file: features/journal-session-echo.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer, type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type SessionEchoWorld, sessionEchoDefiner } from '../steps/journal-session-echo.steps.js'
import { type U22World, sessionEchoU22Definer } from '../steps/journal-session-echo-u22.steps.js'

const definer = (reg: Registry<SessionEchoWorld & U22World>): void => {
  sessionEchoDefiner(reg as unknown as Registry<SessionEchoWorld>)
  sessionEchoU22Definer(reg as unknown as Registry<U22World>)
}

runCharterShard('journal-session-echo', definer satisfies Definer<SessionEchoWorld & U22World>)
