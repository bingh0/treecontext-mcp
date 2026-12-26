/**
 * Charter tier, one feature per test file: features/journal-workflow-reading.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { runCharterShard } from '../shard.js'
import { workflowReadingDefiner } from '../steps/journal-workflow-reading.steps.js'
import { workflowReadingFx10Definer } from '../steps/journal-workflow-reading-fx10.steps.js'
import { workflowReadingFx11MixDefiner } from '../steps/journal-workflow-reading-fx11-mix.steps.js'
import { workflowReadingFx11SearchDefiner } from '../steps/journal-workflow-reading-fx11-search.steps.js'
import { workflowReadingFx13CallerDefiner } from '../steps/journal-workflow-reading-fx13-caller.steps.js'
import { workflowReadingFx13Definer } from '../steps/journal-workflow-reading-fx13.steps.js'
import { workflowReadingFx14ReturnDefiner } from '../steps/journal-workflow-reading-fx14-return.steps.js'
import { workflowReadingFx14PlaceDefiner } from '../steps/journal-workflow-reading-fx14-place.steps.js'
import { workflowReadingFx14TidyDefiner } from '../steps/journal-workflow-reading-fx14-tidy.steps.js'
import { workflowReadingFx15RestDefiner } from '../steps/journal-workflow-reading-fx15-rest.steps.js'
import { workflowReadingFx17MiscDefiner } from '../steps/journal-workflow-reading-fx17-misc.steps.js'
import { workflowReadingS4NamesDefiner } from '../steps/journal-workflow-reading-s4-names.steps.js'
import { workflowReadingFx18Definer } from '../steps/journal-workflow-reading-fx18-reading.steps.js'
import { workflowReadingU17Definer } from '../steps/journal-workflow-reading-u17.steps.js'
import { workflowReadingU26Definer } from '../steps/journal-workflow-reading-u26.steps.js'



runCharterShard('journal-workflow-reading', (reg) => { workflowReadingDefiner(reg); workflowReadingFx10Definer(reg as never); workflowReadingFx11MixDefiner(reg as never); workflowReadingFx11SearchDefiner(reg as never); workflowReadingFx13CallerDefiner(reg as never); workflowReadingFx13Definer(reg as never); workflowReadingFx14ReturnDefiner(reg as never); workflowReadingFx14PlaceDefiner(reg as never); workflowReadingFx14TidyDefiner(reg as never); workflowReadingFx15RestDefiner(reg as never); workflowReadingFx17MiscDefiner(reg as never); workflowReadingFx18Definer(reg as never); workflowReadingU17Definer(reg as never); workflowReadingU26Definer(reg as never); workflowReadingS4NamesDefiner(reg as never) })
