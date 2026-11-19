import type { Migration } from '../migrations.js'
import { WORKFLOW_LAUNCHES_DDL } from '../../workflow-runs.js'

// The launches table for a store that ran migration 039 before it carried
// it. 039 was first cut with the registry's workflow_run column alone, then
// amended, unreleased, to create workflow_launches too; a store that took
// the first 039 is recorded at 39 and never gets the table, so every launch
// there would fail to be kept. This step creates it where it is absent;
// the DDL is idempotent, so a store that took the amended 039 is left as it
// is, and every store climbs to one shape.
//
// Additive: one table and its indexes, created only where absent.
const migration: Migration = {
  version: 40,
  kind: 'additive',
  description: 'Create workflow_launches where the first migration 039 left it out (D487, D524)',
  up(db) {
    db.exec(WORKFLOW_LAUNCHES_DDL)
  },
}

export default migration
