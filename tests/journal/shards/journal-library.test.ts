/**
 * Charter tier, one feature per test file: features/journal-library.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type LibraryWorld, libraryDefiner } from '../steps/journal-library.steps.js'

runCharterShard('journal-library', libraryDefiner satisfies Definer<LibraryWorld>)
