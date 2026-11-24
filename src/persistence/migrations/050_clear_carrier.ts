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
// once here, in the order of its line (D1067: from each first session
// along its links, so a hop is carried only after the hop into its
// earlier session, whatever the sessions' recorded starts say), with the
// care a link written late takes. What the earlier session had begun by
// its successor's recorded start ran in the client process the /clear
// kept, the successor's, so it is carried; what it began after is carried
// only where the two sessions recorded the same client process (it was not
// started again elsewhere). Work an earlier session began after its
// successor's start in another process stays its own. A successor with no
// registration of its own (its start's registration failed and its link
// was written all the same) is carried to all the same, with no bound, as
// the live link carries it (session-ends.ts recordClearLink), and the next
// link of its line carries the work on.
//
// Additive: nullable columns, indexes, and one pass over the open rows of
// the links' earlier sessions; behind the backup the runner takes before
// any pending rung, inside the ladder's one transaction. Guarded: a minimal
// legacy fixture may have no registry or no launches table.
function hasColumn(db: Parameters<Migration['up']>[0], table: string, column: string): boolean {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === column)
}

interface Hop { pred: string; succ: string; start: number | null; same: number }

/** The /clear hops in the order of their lines (D1067): depth first from
 *  each session that continues none, a session's later sessions by their
 *  recorded start (one with none last). A hop on no such line (a cycle
 *  only a hand-written store can hold) is not carried. */
function inChainOrder(hops: readonly Hop[]): Hop[] {
  const later = new Map<string, Hop[]>()
  for (const h of hops) { const l = later.get(h.pred); if (l) l.push(h); else later.set(h.pred, [h]) }
  const byStart = (a: Hop, b: Hop): number => (a.start ?? Infinity) - (b.start ?? Infinity) || (a.succ < b.succ ? -1 : a.succ > b.succ ? 1 : 0)
  for (const l of later.values()) l.sort(byStart)
  const continuing = new Set(hops.map((h) => h.succ))
  const roots = [...new Set(hops.map((h) => h.pred))].filter((p) => !continuing.has(p)).sort()
  const out: Hop[] = []
  const seen = new Set<string>()
  const stack: Hop[] = []
  for (const r of [...roots].reverse()) for (const h of [...(later.get(r) ?? [])].reverse()) stack.push(h)
  while (stack.length > 0) {
    const h = stack.pop()!
    if (seen.has(h.succ)) continue
    seen.add(h.succ)
    out.push(h)
    for (const n of [...(later.get(h.succ) ?? [])].reverse()) stack.push(n)
  }
  return out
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
    const rows = db.prepare(
      `SELECT c.value AS pred, substr(c.key, ${SESSION_LINK_PREFIX.length + 1}) AS succ, s.started_at AS start, CASE WHEN ${same} THEN 1 ELSE 0 END AS same
         FROM store_config c
         LEFT JOIN session_registry s ON s.session_id = substr(c.key, ${SESSION_LINK_PREFIX.length + 1}) AND s.agent_id = ''
         LEFT JOIN session_registry p ON p.session_id = json_extract(CASE WHEN json_valid(c.value) THEN c.value ELSE 'null' END, '$') AND p.agent_id = ''
        WHERE c.key LIKE '${SESSION_LINK_PREFIX}%'`,
    ).all() as Array<{ pred: string; succ: string; start: number | null; same: number }>
    const links: Hop[] = rows.flatMap((r) => {
      let pred: unknown
      try { pred = JSON.parse(r.pred) } catch { pred = null }
      return typeof pred === 'string' && pred !== r.succ ? [{ ...r, pred }] : []
    })
    for (const l of inChainOrder(links)) {
      // A successor with no registration of its own has no start: carried
      // with no bound, as the live link carries it.
      carryHeldWork(db as never, l.pred, l.succ, l.same === 1 ? null : l.start)
    }
  },
}

export default migration
