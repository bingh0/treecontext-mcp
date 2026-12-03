/**
 * An id asked for by its first characters (D1750, amending D1712 item 1).
 *
 * Only `treecontext_export` takes one, for `node_id` and for `session`. The
 * server resolves it BEFORE the read, so what the read records (reliance,
 * `referencedBy`, the fence, the `whose` label) sees the whole id. Delete,
 * merge `node_id`, `supersedes` and `refs` never take a prefix.
 *
 * The match is exact, never a guess: `GLOB '<prefix>*'`, and only for a
 * prefix of `[0-9A-Za-z-]` (so the pattern holds no glob character); any
 * other character takes the whole-id path alone. A whole id that exists
 * always wins over a prefix.
 */
import { ageText } from './references.js'
import { forkLinkOf } from './forks.js'
import { hasRegistry, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'

/** At least this many characters, not counting `-` or a leading `worker-` (W3). */
export const PREFIX_MIN_CHARS = 8
/** Candidates listed at most; the rest are counted in `more` (W5). */
export const PREFIX_CANDIDATES_MAX = 10
const PREFIX_CHARS = /^[0-9A-Za-z-]+$/
const WORKER_LEAD = 'worker-'

export interface IdCandidate { id: string; kind: string; age: string }

/** What the lookup of an id gives: take the id as given (`as-given`: it is
 *  whole, or not a prefix this rule takes, or fits nothing), the one id it
 *  stands for, or the several it could be. */
export type IdResolution =
  | { outcome: 'as-given' }
  | { outcome: 'one'; id: string }
  | { outcome: 'many'; candidates: IdCandidate[]; more: number }

/** Whether `given` may be taken as a prefix at all. */
export function isPrefixCandidate(given: string): boolean {
  if (!PREFIX_CHARS.test(given)) return false
  const rest = given.startsWith(WORKER_LEAD) ? given.slice(WORKER_LEAD.length) : given
  return rest.replaceAll('-', '').length >= PREFIX_MIN_CHARS
}

/** The entry lookup. `+tree_id`: no ANALYZE ever runs on a store, so with a plain
 *  `tree_id = ?` the planner scans the whole tree by idx_nodes_tree_leaf (27 ms
 *  at 100000 rows) instead of the primary key's range for the literal prefix
 *  (0.1 ms); the plus sign takes the tree index out of the choice.
 *  tests/server/export-prefix.test.ts holds the plan (EXPLAIN QUERY PLAN). */
export const NODE_PREFIX_SQL = "SELECT node_id, created_at, json_extract(metadata_json, '$.kind') AS kind FROM nodes WHERE +tree_id = ? AND node_id GLOB ? ORDER BY created_at DESC, rowid DESC LIMIT ?"

/** An entry's id by its first characters, inside the tree `treeId` (W2). */
export function resolveNodePrefix(db: RegistryHandle, treeId: number, given: string, nowSec: number = Date.now() / 1000): IdResolution {
  if (db.prepare('SELECT 1 FROM nodes WHERE node_id = ? AND tree_id = ?').get(given, treeId) !== undefined) return { outcome: 'as-given' }
  if (!isPrefixCandidate(given)) return { outcome: 'as-given' }
  const rows = db.prepare(NODE_PREFIX_SQL).all(treeId, `${given}*`, PREFIX_CANDIDATES_MAX + 1) as Array<{ node_id: string; created_at: number; kind: unknown }>
  if (rows.length === 0) return { outcome: 'as-given' }
  if (rows.length === 1) return { outcome: 'one', id: rows[0]!.node_id }
  const total = (db.prepare('SELECT COUNT(*) AS n FROM nodes WHERE +tree_id = ? AND node_id GLOB ?').get(treeId, `${given}*`) as { n: number }).n
  const shown = rows.slice(0, PREFIX_CANDIDATES_MAX)
  return {
    outcome: 'many',
    candidates: shown.map((r) => ({ id: r.node_id, kind: typeof r.kind === 'string' && r.kind !== '' ? r.kind : 'entry', age: ageText(r.created_at, nowSec) })),
    more: total - shown.length,
  }
}

/** A session's id by its first characters (W4): the sessions registered
 *  (self rows) and the client sessions linked to a worker lane, in one list,
 *  newest first. Call it only where the whole id read none. */
export function resolveSessionPrefix(db: RegistryHandle, given: string, nowSec: number = Date.now() / 1000): IdResolution {
  if (!isPrefixCandidate(given) || !hasRegistry(db)) return { outcome: 'as-given' }
  const found = new Map<string, { at: number; kind: string }>()
  const pattern = `${given}*`
  for (const r of db.prepare("SELECT session_id, started_at FROM session_registry WHERE agent_id = '' AND session_id GLOB ?").all(pattern) as Array<{ session_id: string; started_at: number }>) {
    found.set(r.session_id, { at: r.started_at, kind: forkLinkOf(db, r.session_id) !== null ? 'fork' : 'main' })
  }
  if (registryHasColumn(db, 'client_sessions')) {
    const workers = db.prepare(
      "SELECT started_at, client_sessions FROM session_registry WHERE kind = 'worker' AND client_sessions IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(client_sessions) WHERE json_extract(value, '$.id') GLOB ?)",
    ).all(pattern) as Array<{ started_at: number; client_sessions: string }>
    for (const w of workers) {
      let links: Array<{ id?: unknown; at?: unknown }> = []
      try { links = JSON.parse(w.client_sessions) as typeof links } catch { /* an unreadable link list names nothing */ }
      for (const l of links) {
        if (typeof l.id !== 'string' || !l.id.startsWith(given) || found.has(l.id)) continue
        found.set(l.id, { at: typeof l.at === 'number' ? l.at : w.started_at, kind: 'worker' })
      }
    }
  }
  const all = [...found.entries()].sort((a, b) => b[1].at - a[1].at || (a[0] < b[0] ? -1 : 1))
  if (all.length === 0) return { outcome: 'as-given' }
  if (all.length === 1) return { outcome: 'one', id: all[0]![0] }
  const shown = all.slice(0, PREFIX_CANDIDATES_MAX)
  return {
    outcome: 'many',
    candidates: shown.map(([id, v]) => ({ id, kind: v.kind, age: ageText(v.at, nowSec) })),
    more: all.length - shown.length,
  }
}

/** The refusal an ambiguous prefix gets: nothing read, nothing counted. */
export function ambiguousReply(given: string, what: 'entry' | 'session', res: Extract<IdResolution, { outcome: 'many' }>): Record<string, unknown> {
  const n = res.candidates.length + res.more
  return {
    found: false, ambiguous: true, given, candidates: res.candidates, more: res.more,
    message: `${n} ${what === 'entry' ? 'entries' : 'sessions'} start with "${given}", so none was read${what === 'entry' ? ' and none counted as relied on' : ''}. `
      + `Give more characters of the id, or the whole id of the one you want${res.more > 0 ? ` (${res.more} more than the ${res.candidates.length} listed)` : ''}.`,
  }
}
