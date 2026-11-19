import type { Migration } from '../migrations.js'
import { HELD_EVENTS_DDL } from '../held-events.js'

// The client events the journal holds before it acts on them (D519, D607,
// D637, D647): Claude Code's session-end event and its failure event, each
// kept as the client sent it by its own hook (hooks/held-event.ts). A table
// of their own, never staging: every build's drain journals what staging
// holds unprocessed, and every build's purge deletes processed staging after
// a day, so a held event in staging would be journaled as raw JSON by an
// earlier build's drain (the published beta.4 one did, 2026-11-18) or lost
// before a later unit read it. No earlier build reads this table, and one
// that meets the store at this version steps aside (D265): it neither
// drains nor purges. Nothing deletes a held event.
//
// Additive: one new table and its index, no rewrite, no backfill.
const migration: Migration = {
  version: 38,
  kind: 'additive',
  description: 'Add held_events: the client events the journal holds before acting on them (D519, D607)',
  up(db) {
    db.exec(HELD_EVENTS_DDL)
  },
}

export default migration
