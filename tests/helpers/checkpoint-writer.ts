/**
 * Subprocess writer for the checkpoint numbering race (D329): opens the
 * store file it is given, says it is ready and waits for the barrier's go
 * file (barrier.ts), then writes
 * `count` checkpoints under one run's key as fast as it can, printing the
 * numbers the store gave them as JSON. Two of these at once are two
 * genuinely separate writers on one file, which an in-process interleaving
 * of synchronous inserts can never be.
 */
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { readyThenAwaitGo } from './barrier.js'

const [dbPath, barrier, who, countArg] = process.argv.slice(2)
if (!dbPath || !barrier || !who || !countArg) throw new Error('usage: checkpoint-writer <db> <barrierDir> <who> <count>')
readyThenAwaitGo(barrier, who)
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), retentionInterval: 1_000_000 })
const numbers: number[] = []
for (let i = 0; i < Number(countArg); i++) {
  const r = await store.writeCheckpoint(`state from ${who}, write ${i}`, { run: 'race', key: 'one-key', declared: { role: who } })
  numbers.push(r.checkpoint!.number)
}
await store.close()
process.stdout.write(JSON.stringify(numbers))
