import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { GUESSED_CURATED_CLASS, GUESSED_WRITER_SRCS } from '../curated-index.js'

// The reclassification of guessed notes (ruling 16) for a store that ran
// migration 045 before it carried it. 045 was first cut without that step,
// then amended, unreleased, to include it; a store that took the first 045
// is recorded at 45 and never gets the reclassification, so a note whose
// writer is a guess would keep the curated slot and fold a later note
// into it (D753, D802). This step does it where it is still undone; the
// UPDATE is idempotent (it matches only rows still `curated`), so a store
// that took the amended 045 is left as it is and every store climbs to one
// shape. As 040 does for the first revision of 039.
//
// Additive: one pass, a class changed and an index entry removed, never a
// row merged or deleted. Guarded: a minimal legacy fixture may have no
// nodes table or no dedup_class column.
const migration: Migration = {
  version: 49,
  kind: 'additive',
  description: 'Take notes whose writer is a guess out of the curated slot where the first migration 045 left them in (D753, D802)',
  up(db) {
    if (!hasTable(db, 'nodes')) return
    if (!(db.prepare('PRAGMA table_info(nodes)').all() as Array<{ name: string }>).some((c) => c.name === 'dedup_class')) return
    db.prepare(
      `UPDATE nodes SET dedup_class = ? WHERE dedup_class = 'curated' AND json_valid(metadata_json)
         AND json_extract(metadata_json, '$._writer_src') IN (${GUESSED_WRITER_SRCS.map(() => '?').join(', ')})`,
    ).run(GUESSED_CURATED_CLASS, ...GUESSED_WRITER_SRCS)
  },
}

export default migration
