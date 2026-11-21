import type { Migration } from '../migrations.js'
import { NOTE_FP_INDEX_DDL } from '../curated-index.js'

// The note lookups of D802 (curated-index.ts): a subagent's own row of a
// text (Persistence.subagentHolder), the twin a heal marks
// (writer-heal.ts settleNoteClass) and the main agent's note beside a
// subagent's slot (Persistence.mainTwinBesideSlot) each read the rows of
// one tree with one fingerprint among the note classes, inside the
// insert's or the heal's write transaction. With no index over those
// classes each read scanned the whole tree (about 10 ms on a store of
// 19,000 rows, warm, the lock held throughout); this partial index makes
// it a seek. Not unique: a lane may hold a text twice (a marked twin), and
// two lanes always may.
//
// Additive: one index, no column, no rewrite and no backfill. Behind the
// backup the runner takes before any pending rung, inside the ladder's one
// transaction. Every column it names exists since 021, so a store rolled
// back to any schema from 021 on keeps a valid index. Hooks never migrate
// (hooks/door-wait.ts); while a store is at 46 and a server of this build
// has not opened it yet, the hooks of this build keep their events beside
// it as for every rung.
const migration: Migration = {
  version: 47,
  kind: 'additive',
  description: 'Add idx_nodes_note_fp: the rows of one text among the note classes, for the lane lookups of D802',
  up(db) {
    db.exec(NOTE_FP_INDEX_DDL)
  },
}

export default migration
