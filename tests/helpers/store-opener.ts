/**
 * Opens a store the way this build's server does at its start (the
 * library's open: the schema's ladder, behind the backup it takes first),
 * then closes it. Whatever the open says goes to stderr, as under serve.
 *
 * argv: <db path> [--die-in-run-by-pass]
 *  --die-in-run-by-pass: the upgrade's pass over runs recorded as "unnamed"
 *  (migration 44) is cut by a SIGKILL of this process after it has settled
 *  its first row, inside the ladder's transaction, as a machine losing
 *  power mid-upgrade would cut it. The patch is this process's own copy of
 *  the ladder; the store's code is this build's.
 *  --die-in-capture-seq: the same for migration 45, killed after it has
 *  numbered every row, before the ladder's transaction commits.
 */
import { writeSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { migrations } from '../../src/persistence/migrations/index.js'
import { OPENER_KILL_MARK } from './opener-killed.js'

/** Die as a machine losing power would, saying so first (opener-killed.ts). */
const die = (): void => { writeSync(2, `${OPENER_KILL_MARK}\n`); process.kill(process.pid, 'SIGKILL') }

const [dbPath, flag] = process.argv.slice(2)
if (!dbPath) throw new Error('usage: store-opener <db> [--die-in-run-by-pass]')
if (flag === '--die-in-run-by-pass') {
  const i = migrations.findIndex((m) => m.version === 44)
  const m = migrations[i]!
  migrations[i] = {
    ...m,
    up(db) {
      // Settle the first row as the pass would, then die before the rest.
      const prepare = db.prepare.bind(db)
      let settled = 0
      ;(db as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
        const st = prepare(sql)
        if (!sql.startsWith('UPDATE nodes SET metadata_json')) return st
        return new Proxy(st, { get: (t, k) => (k === 'run' ? (...a: unknown[]) => { const r = (t.run as (...x: unknown[]) => unknown)(...a); if (++settled === 1) die(); return r } : Reflect.get(t, k)) })
      }) as typeof db.prepare
      m.up(db)
    },
  }
}
if (flag === '--die-in-capture-seq') {
  // Migration 45 numbers every row, then this process is killed before
  // the ladder's transaction commits, as a machine losing power would.
  const i = migrations.findIndex((m) => m.version === 45)
  const m = migrations[i]!
  migrations[i] = { ...m, up(db) { m.up(db); die() } }
}
const { FlatStore } = await import('../../src/flat-store.js')
const { openNodeSqlite } = await import('../../src/persistence/node-sqlite.js')
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
await store.close()
