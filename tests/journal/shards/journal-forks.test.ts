/**
 * Charter tier, one feature per test file: features/journal-forks.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's. Nothing is bound yet: the whole feature is a
 * ruling of tests/journal/wip-register.ts (the fork unit is not built), so
 * the shard passes no definer.
 */
import { runCharterShard } from '../shard.js'

runCharterShard('journal-forks')
