import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { echoReindexer, ECHO_REINDEX_PAGE } from '../echo-reindex.js'

// D1792 (D269 carried to Antigravity CLI): agy journals a treecontext call
// under its own tool, `call_mcp_tool`, which migration 028 and the drain did
// not take for an echo, so a store holds each of them indexed whole: a
// search is found by its own words and by the results it was given, an
// insert beside the note it wrote. This re-stamps and re-indexes them at the
// boundary the drain now stamps, through the row-level routine 028 and the
// echo heal share (../echo-reindex.ts), in every lane. Only agy's rows are
// read, so a store with none is not written. Stored content is never
// touched; another server's call keeps its whole index text; a row already
// at its boundary is left alone. THIS MIGRATION CHANGES ROWS ALREADY IN A
// STORE (their boundaries and index text), inside the runner's one additive
// transaction and behind the copy it takes first (D256).
const migration: Migration = {
  version: 55,
  kind: 'additive',
  description: "Re-stamp and re-index Antigravity CLI's echoes of treecontext calls as every client's are (D1792)",
  up(db) {
    if (!hasTable(db, 'nodes') || !hasTable(db, 'nodes_fts')) return
    const reindex = echoReindexer(db, { skipHandoffLanes: false, agyOnly: true })
    let after = 0
    for (;;) {
      const r = reindex.pass(after, ECHO_REINDEX_PAGE)
      if (r.scanned === 0) break
      after = r.last
    }
  },
}

export default migration
