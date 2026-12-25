/**
 * Charter tier, one feature per test file: features/journal-storage.feature.
 * The host skips, the shared debt register and the run manifest are
 * tests/journal/shard.ts's.
 */
import { type Registry } from 'gherkin-node-test/vitest'
import { runCharterShard } from '../shard.js'
import { type StorageWorld, storageDefiner, storageRefusalDefiner, storageBudgetDefiner, storageAdditiveBackupDefiner, storageStaleServerDefiner, storageWorkerRowsDefiner } from '../steps/journal-storage.steps.js'
import { deliveriesRetentionDefiner } from '../steps/journal-storage-u24-deliveries.steps.js'
import { deleteWordsDefiner } from '../steps/journal-storage-u33-delete.steps.js'

runCharterShard('journal-storage', (reg: Registry<StorageWorld>) => { storageDefiner(reg); storageRefusalDefiner(reg); storageBudgetDefiner(reg); storageAdditiveBackupDefiner(reg); storageStaleServerDefiner(reg); storageWorkerRowsDefiner(reg); deliveriesRetentionDefiner(reg); deleteWordsDefiner(reg as never) })
