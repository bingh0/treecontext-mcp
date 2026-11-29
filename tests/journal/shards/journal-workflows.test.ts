/**
 * Charter tier, one feature per test file: features/journal-workflows.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type WorkflowsWorld, workflowsDefiner } from '../steps/journal-workflows.steps.js'
import { workflowsFx9Definer } from '../steps/journal-workflows-fx9.steps.js'
import { workflowsFx9HeldDefiner } from '../steps/journal-workflows-fx9-held.steps.js'
import { workflowsFx10Definer } from '../steps/journal-workflows-fx10.steps.js'
import { workflowsFx10NotesDefiner } from '../steps/journal-workflows-fx10-notes.steps.js'
import { workflowsFx13TextDefiner } from '../steps/journal-workflows-fx13-text.steps.js'
import { workflowsFx14InsertDefiner } from '../steps/journal-workflows-fx14-insert.steps.js'
import { workflowsFx16Definer, workflowsFx16HeldDefiner } from '../steps/journal-workflows-fx16.steps.js'
import { workflowsFx17Definer } from '../steps/journal-workflows-fx17.steps.js'
import { workflowsFx18Definer } from '../steps/journal-workflows-fx18.steps.js'

runCharterShard('journal-workflows', (reg: Registry<WorkflowsWorld>) => { workflowsDefiner(reg); workflowsFx9Definer(reg); workflowsFx9HeldDefiner(reg); workflowsFx10Definer(reg); workflowsFx10NotesDefiner(reg); workflowsFx13TextDefiner(reg); workflowsFx14InsertDefiner(reg); workflowsFx16Definer(reg); workflowsFx16HeldDefiner(reg); workflowsFx17Definer(reg); workflowsFx18Definer(reg) })
