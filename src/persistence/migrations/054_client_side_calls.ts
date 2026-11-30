import type { Migration } from '../migrations.js'
import { hasTable } from './guards.js'
import { HANDOFF_LANE_PREFIX, SUBAGENT_SUMMARY_KIND } from '../../handoff.js'
import { AGENT_WRITER_PREFIX, CLIENT_SIDE_CALL_KIND, CLIENT_WRITER, FENCED_INDEX_DDL, INTERNAL_SUMMARY_KIND } from '../session-registry.js'

/** A key of the row's own metadata, or, on a handoff lane where the
 *  importer kept the sender's stamps as the file's claims (handoff.ts
 *  HANDOFF_CLAIM_KEYS), the claim's. */
const k = (key: string): string =>
  `COALESCE(json_extract(metadata_json, '$.${key}'), json_extract(metadata_json, '$._handoff_claims.${key}'))`

/**
 * D1618: migration 029's predicate (029_internal_summary.ts
 * untypedSubagentSummaryWhere) run again WITHOUT its handoff-lane
 * exception: a report the SubagentStop hook stored as a subagent's summary
 * though its payload named no agent type and no registration for its agent
 * id is held. Those are the rows D263's fail-open let through since
 * October (a registry the hook could not read, attack F1) and the side
 * calls a beta.1 handoff file carried into a lane. On a handoff lane the
 * type and the writer are read from the file's claims, where the importer
 * keeps them: a typed teammate's report names its role there and is left
 * alone. A handoff lane holds no registration, so the registry clause asks
 * nothing of it.
 */
export function untypedReportWhere(withRegistry: boolean): string {
  const writer = k('_writer')
  const agent = k('_writer_agent_id')
  return `CASE WHEN json_valid(metadata_json) THEN (
    json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}'
    AND source_label = 'auto-capture'
    AND NULLIF(${k('agent_type')}, '') IS NULL
    AND (${writer} IS NULL OR ${writer} = ${agent} OR ${writer} = '${AGENT_WRITER_PREFIX}' || ${agent})
    ${withRegistry ? `AND NOT EXISTS (SELECT 1 FROM session_registry r
      WHERE r.session_id = COALESCE(nodes.session_key, json_extract(metadata_json, '$.session_id'))
        AND r.agent_id = ${agent})` : ''}
  ) ELSE 0 END`
}

/** Whether a row sits in a handoff lane (an import). */
const IN_HANDOFF_LANE = `substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) = '${HANDOFF_LANE_PREFIX}'`

// D1611, D1612, D1618 (amending D263): every row the client wrote by itself
// that a store already holds is fenced, with no guessing which side call it
// was: there is no proof beside an old row (the owner, 2026-11-29: old rows
// all fenced). Two passes, in the runner's one additive transaction, behind
// the copy every migration is taken behind (`treecontext.db.pre-migration-
// v<N>.bak`, D256):
//  1. 029's predicate without its handoff exception: those rows become
//     `client-side-call`; outside a handoff lane they take the writer
//     `claude-code` as 029 stamped (a handoff lane's writer stays the
//     file's claim, never a stamp of this store's);
//  2. every `internal-summary` row (029's and the hook's since D263, a
//     compaction summarizer's stop among them) becomes `client-side-call`.
// Only `kind` (and pass 1's writer) change: the content's bytes, the index,
// the ids and every other key are untouched. This migration CHANGES ROWS
// ALREADY IN A STORE. Then the fence's partial index (idx_nodes_fenced,
// D1615): the rowids of the fenced rows, so the fence every reader ANDs
// reads them by the index. Runs once by its version.
const migration: Migration = {
  version: 54,
  kind: 'additive',
  description: "Fence the client's own side calls a store holds: untyped, unregistered subagent reports (handoff lanes too) and every internal summary become kind client-side-call (D1618); add idx_nodes_fenced (D1615)",
  up(db) {
    if (!hasTable(db, 'nodes')) return
    db.prepare(
      `UPDATE nodes SET metadata_json = CASE WHEN ${IN_HANDOFF_LANE}
           THEN json_set(metadata_json, '$.kind', ?)
           ELSE json_set(metadata_json, '$.kind', ?, '$._writer', ?) END
        WHERE ${untypedReportWhere(hasTable(db, 'session_registry'))}`,
    ).run(CLIENT_SIDE_CALL_KIND, CLIENT_SIDE_CALL_KIND, CLIENT_WRITER)
    db.prepare(
      `UPDATE nodes SET metadata_json = json_set(metadata_json, '$.kind', ?)
        WHERE CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, '$.kind') = ? ELSE 0 END`,
    ).run(CLIENT_SIDE_CALL_KIND, INTERNAL_SUMMARY_KIND)
    db.exec(FENCED_INDEX_DDL)
  },
}

export default migration
