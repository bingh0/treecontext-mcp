import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { lifeClearsMark052Ddl } from '../session-registry.js'

// The mark an earlier session's own row carries once its conversation moved
// on at a /clear (migration 050, D969) gives way only to life after its
// link, and "after" is the events' order (D988), never the order the store
// wrote them in: the two triggers of 050 that clear it at any event of its
// main agent clear it now only for an event whose moment is later than the
// start of the latest successor linked from that session (R-12 of the
// second outside review). A replayed, lock-delayed, restored or merged
// event from before the link leaves the mark, so the session's later late
// writes still go with its line.
//
// Additive in effect: no column, no row rewritten; each trigger 050 made is
// dropped and made again with the guard, inside the ladder's one
// transaction. Where 050 made none (a minimal legacy fixture), none is made.
function hasTrigger(db: Parameters<Migration['up']>[0], name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name) !== undefined
}

const migration: Migration = {
  version: 52,
  kind: 'additive',
  description: 'Recreate trg_staging_main_life and trg_held_events_main_life so an earlier session\'s /clear mark is cleared only by an event later than its latest successor\'s start (D969, D988)',
  up(db) {
    if (!hasTable(db, 'session_registry') || !hasTable(db, 'store_config')) return
    const [staging, held] = lifeClearsMark052Ddl()
    if (hasTrigger(db, 'trg_staging_main_life')) { db.exec('DROP TRIGGER trg_staging_main_life'); db.exec(staging!) }
    if (hasTrigger(db, 'trg_held_events_main_life')) { db.exec('DROP TRIGGER trg_held_events_main_life'); db.exec(held!) }
  },
}

export default migration
