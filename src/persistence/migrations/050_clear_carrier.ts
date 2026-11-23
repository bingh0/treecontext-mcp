import type { Migration } from '../migrations.js'
import { addColumns, hasTable } from './guards.js'
import { CARRIER_INDEX_DDL, CARRIER_TRIGGER_DDL, LIFE_CLEARS_MARK_DDL, CARRIER_LAUNCH_COLUMNS, CARRIER_REGISTRY_COLUMNS, SESSION_LINK_PREFIX, carryHeldWork } from '../session-registry.js'

// Who holds open work across a /clear (D966, D968): the work goes with the
// conversation, and the session that holds it is STORED at the /clear's
// link, never computed from the sessions' moments (as D904 has it for a
// fork). `carried_by` on `workflow_launches` and on the registry's
// subagent rows names the session a /clear carried a row's open work to,
// NULL where its own session holds it; the row's own session id never
// changes (D489). `proc_from` on a session's own row names the session
// whose recorded client process it took at its /clear, where its own start
// recorded none (D967). Five partial indexes let a start read the open
// work and the sessions it may judge without reading every old session.
// On a session's own row `carried_by` names the holder of its line once
// its conversation moved on at a /clear, until its own start again clears
// it; three triggers carry a launch or a lane a /clear leaves live that is
// written or placed under such a session to that holder at its write
// (D969), so a late event of the earlier session goes with its line; two
// more clear the mark at any event of its own main agent after the link,
// so where the store cannot tell, its later work is left with it.
//
// A store with a /clear line already open (D968): each link is carried
// once here, in the order of its successor's start, with the care a link
// written late takes. What the earlier session had begun by its
// successor's recorded start ran in the client process the /clear kept,
// the successor's, so it is carried; what it began after is carried only
// where the two sessions recorded the same client process (it was not
// started again elsewhere). Work an earlier session began after its
// successor's start in another process stays its own.
//
// Additive: nullable columns, indexes, and one pass over the open rows of
// the links' earlier sessions; behind the backup the runner takes before
// any pending rung, inside the ladder's one transaction. Guarded: a minimal
// legacy fixture may have no registry or no launches table.
function hasColumn(db: Parameters<Migration['up']>[0], table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)
}

const migration: Migration = {
  version: 50,
  kind: 'additive',
  description: 'Add carried_by to workflow_launches and session_registry, and proc_from to session_registry: who holds open work across a /clear, stored at the link (D966, D967, D968); carry the open lines once',
  up(db) {
    if (!hasTable(db, 'session_registry') || !hasTable(db, 'workflow_launches')) return
    addColumns(db, 'session_registry', CARRIER_REGISTRY_COLUMNS)
    addColumns(db, 'workflow_launches', CARRIER_LAUNCH_COLUMNS)
    const tracked = ['host', 'pid', 'proc_start', 'proc_start_token', 'ended'].every((c) => hasColumn(db, 'session_registry', c))
    if (tracked) for (const ddl of CARRIER_INDEX_DDL) db.exec(ddl)
    const placed = ['kind', 'workflow_run', 'workflow_wait', 'ended'].every((c) => hasColumn(db, 'session_registry', c))
    if (placed) for (const ddl of CARRIER_TRIGGER_DDL) db.exec(ddl)
    if (placed && hasColumn(db, 'staging', 'agent_id')) db.exec(LIFE_CLEARS_MARK_DDL[0]!)
    if (placed && hasTable(db, 'held_events')) db.exec(LIFE_CLEARS_MARK_DDL[1]!)
    if (!hasTable(db, 'store_config')) return
    const same = tracked
      ? 'p.pid IS NOT NULL AND p.pid = s.pid AND p.host IS s.host AND p.proc_start IS s.proc_start AND p.proc_start_token IS s.proc_start_token'
      : '0'
    const links = db.prepare(
      `SELECT c.value AS pred, s.session_id AS succ, s.started_at AS start, CASE WHEN ${same} THEN 1 ELSE 0 END AS same
         FROM store_config c
         JOIN session_registry s ON s.session_id = substr(c.key, ${SESSION_LINK_PREFIX.length + 1}) AND s.agent_id = ''
         LEFT JOIN session_registry p ON p.session_id = json_extract(CASE WHEN json_valid(c.value) THEN c.value ELSE 'null' END, '$') AND p.agent_id = ''
        WHERE c.key LIKE '${SESSION_LINK_PREFIX}%'
        ORDER BY s.started_at, s.session_id`,
    ).all() as Array<{ pred: string; succ: string; start: number; same: number }>
    for (const l of links) {
      let pred: unknown
      try { pred = JSON.parse(l.pred) } catch { pred = null }
      if (typeof pred !== 'string' || pred === l.succ) continue
      carryHeldWork(db as never, pred, l.succ, l.same === 1 ? null : l.start)
    }
  },
}

export default migration
