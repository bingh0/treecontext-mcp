/**
 * Charter tier, one feature per test file: features/journal-install.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Definer } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type InstallWorld } from '../install-harness.js'
import { installDefiner } from '../steps/journal-install.steps.js'
import { installFx17MiscDefiner } from '../steps/journal-install-fx17-misc.steps.js'
import { installU5LinksDefiner } from '../steps/journal-install-u5-links.steps.js'
import { installU30FixesDefiner } from '../steps/journal-install-u30-fixes.steps.js'
import { installU35OtherHooksDefiner } from '../steps/journal-install-u35-other-hooks.steps.js'
import { installU40OtherHooksToldDefiner } from '../steps/journal-install-u40-other-hooks-told.steps.js'
import { installU9RecordDefiner } from '../steps/journal-install-u9-record.steps.js'

runCharterShard('journal-install', (reg) => { (installDefiner satisfies Definer<InstallWorld>)(reg); installFx17MiscDefiner(reg); installU5LinksDefiner(reg); installU9RecordDefiner(reg); installU30FixesDefiner(reg); installU35OtherHooksDefiner(reg); installU40OtherHooksToldDefiner(reg) })
