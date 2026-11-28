import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { carriedAtInsert053Ddl } from '../session-registry.js'

// A subagent written under a session whose conversation moved on at a
// /clear (its own row names the holder of its line, migration 050, D969)
// goes with the line at its write whatever started it (D1261): the INSERT
// trigger of 050 carried only a workflow's (its type, a run, a wait), older
// than the ruling that a /clear leaves an Agent-tool subagent live and
// carries it as a workflow's (carryHeldWork with agentTool). An Agent-tool
// start written live just after the link (its hook waited on the write
// lock while the /clear's start wrote the link) stayed under the old
// session, not yet ended, its stop arriving under the new session and
// finding no registration there. A worker is still kept out (its INSERT
// writes kind 'worker' in the same statement); the placement trigger of
// 050 is a workflow's and is unchanged.
//
// Additive in effect: no column, no row rewritten; the trigger 050 made is
// dropped and made again without the type clause, inside the ladder's one
// transaction, as 052 did for two others. Where 050 made none (a minimal
// legacy fixture), none is made.
function hasTrigger(db: Parameters<Migration['up']>[0], name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?").get(name) !== undefined
}

const migration: Migration = {
  version: 53,
  kind: 'additive',
  description: 'Recreate trg_session_registry_carried so any subagent but a worker written under a session its /clear moved on is carried to the line\'s holder, an Agent-tool subagent too (D1261, D966, D969)',
  up(db) {
    if (!hasTable(db, 'session_registry')) return
    if (hasTrigger(db, 'trg_session_registry_carried')) {
      db.exec('DROP TRIGGER trg_session_registry_carried')
      db.exec(carriedAtInsert053Ddl())
    }
  },
}

export default migration
