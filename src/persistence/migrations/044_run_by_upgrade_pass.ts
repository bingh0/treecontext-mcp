import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { passOverUnnamedRuns, RUN_BY_PASS_REPORT_KEY } from '../run-by-names.js'

// The upgrade's pass over runs an earlier build recorded as "unnamed"
// (D541, D548): each is named where the journal's own records show who
// opened or closed it, once, and otherwise reads "never identified", with
// why (persistence/run-by-names.ts passOverUnnamedRuns). A migration
// because the ruling puts it where every change to a store's existing rows
// at an upgrade goes (D548, D59): behind the backup the runner takes before
// any pending migration, in the ladder's transaction (killed halfway, it
// is undone whole and done again at the next open; the backup already
// beside the store is kept, never overwritten), and once, the store's
// schema saying it was done. The first session after the upgrade waits for
// it as it waits for the upgrade: hooks never migrate, and a hook's event
// met while the store is below this schema waits whole and is replayed
// after (hooks/door-wait.ts). What it did is left in store_config for the
// open's output (store.ts) and the next session start's packet, each said
// once; a store with no such run gets no report and no line.
//
// Data, not schema: no column, no index. Guarded: a minimal legacy fixture
// may have no nodes table or no store_config.
const migration: Migration = {
  version: 44,
  kind: 'additive',
  description: 'Name the runs an earlier build recorded as "unnamed" from the journal\'s own records, or mark them never identified (D541, D548)',
  up(db) {
    if (!hasTable(db, 'nodes')) return
    const report = passOverUnnamedRuns(db, Date.now() / 1000)
    if (report !== null && hasTable(db, 'store_config')) {
      db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(RUN_BY_PASS_REPORT_KEY, JSON.stringify(report))
    }
  },
}

export default migration
