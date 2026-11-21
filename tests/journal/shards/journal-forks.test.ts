/**
 * Charter tier, one feature per test file: features/journal-forks.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's; the scenarios still held are named in
 * tests/journal/wip-register.ts, each with why.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type ForksWorld, forksDefiner } from '../steps/journal-forks.steps.js'

runCharterShard('journal-forks', (reg: Registry<ForksWorld>) => { forksDefiner(reg) })
