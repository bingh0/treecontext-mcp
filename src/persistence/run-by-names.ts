/**
 * Naming a run's opener or closer late, from the journal's own records
 * (D515, D518 as D541 amends it, D540), and saying it can never be named
 * (D540). See run-by.ts for what a reader is told.
 *
 * The one rule of evidence, the echo heal applied late (writer-heal.ts,
 * D190): a run's open or close the tools wrote names its writer once the
 * call's own echo, the captured PostToolUse of that treecontext_insert in
 * the same session naming the row it created, can be read as the echo heal
 * reads it: the caller's own agent id (a subagent the registry holds), else
 * a worker's session, else the session's own agent, which needs the
 * session's own registration (D376: a session the registry never placed
 * names no writer). A row whose writer the echo heal already set
 * (`_writer_src` `echo`) is named by it. Nothing else names anyone: not the
 * session alone, not the caller's words, never a guess (D283, D540).
 *
 * The content of the row moves with it, the line and its search entry
 * together (`run r1 opened` becomes `run r1 opened by main`), as the echo
 * heal moves it; the caller's words after the line are kept.
 */
import type { Database } from './database.js'
import { decodeContent, encodeContent } from './content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from './index-text.js'
import { contentFingerprint } from '../fingerprint.js'
import { columnForIndex, ftsColumnValues, FTS_COLUMNS } from './fts-columns.js'
import { extractInsertEcho } from '../server/echo-correlation.js'
import { agentStampOf, hasRegistry, selfOf, selfWriterOf } from './session-registry.js'
import { legWriterOf, workerOfSession } from './leg-registry.js'
import {
  BY_SRC_KEY, BY_PENDING, OPENED_BY_KEY, CLOSED_BY_KEY, RUN_OPEN_KIND, RUN_CLOSE_KIND, REASON_KEY, PARENT_RUN_KEY,
  runOpenLine, runCloseLine,
} from '../runs.js'
import { BY_NEVER_IDENTIFIED, BY_RECORDS, BY_WHY_KEY, BY_NAMED_AT_KEY, WHY_BEFORE_BETA5 } from '../run-by.js'

/** handoff.ts HANDOFF_LANE_PREFIX, spelled here: handoff.ts reads the store
 *  this module is part of. */
const HANDOFF_LANE_PREFIX = 'handoff:'

/** The word an earlier build recorded for a run's opener or closer it
 *  could not name (D516). Read only by the upgrade's pass. */
export const UNNAMED_BY = 'unnamed'

/** Where the upgrade's pass leaves its report for the open's output and
 *  the next session start's packet (store_config). */
export const RUN_BY_PASS_REPORT_KEY = 'run_by_pass_report'

interface Row { node_id: string; session_key: string | null; created_at: number; metadata_json: string | null }

const parse = (json: string | null): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(json ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null
  } catch { return null }
}

/** The session a row was written in, as the server or the echo heal
 *  placed it; null for none (the library door) or a handoff lane. */
function sessionOfRow(r: Row, meta: Record<string, unknown>): string | null {
  const cc = meta['_cc_session_id']
  if (typeof cc === 'string' && cc !== '') return cc
  const s = r.session_key
  if (s === null || s === '' || s.startsWith('__') || s.startsWith(HANDOFF_LANE_PREFIX)) return null
  return s
}

/**
 * Who the journal's own records show wrote a run's open or close row, or
 * null when they do not. See the module's header for the one rule.
 */
export function recordsShowWriterOf(db: Database, r: Row, meta: Record<string, unknown>): string | null {
  const stamped = meta['_writer']
  if (meta['_writer_src'] === 'echo' && typeof stamped === 'string' && stamped !== '' && stamped !== UNNAMED_BY) return stamped
  const session = sessionOfRow(r, meta)
  if (session === null || !hasRegistry(db)) return null
  // A row the hooks wrote (a workflow's launch, D487): the hook's own
  // payload named the agent exactly, so its registration names it now.
  if (meta['_door'] === 'hooks') return writerOfAgent(db, session, typeof meta['_writer_agent_id'] === 'string' ? meta['_writer_agent_id'] : null)
  const echoes = db.prepare(
    `SELECT content, preview_len, metadata_json FROM nodes
      WHERE session_key = ? AND json_extract(metadata_json, '$.tool_name') LIKE '%treecontext_insert'
        AND json_extract(metadata_json, '$.source') = 'auto-capture'
      ORDER BY created_at, rowid`,
  ).all(session) as Array<{ content: unknown; preview_len: number | null; metadata_json: string | null }>
  for (const e of echoes) {
    const echo = extractInsertEcho(decodeContent(e.content as string | Buffer | null), e.preview_len)
    if (echo === null || echo.nodeId !== r.node_id || echo.deduplicated) continue
    const em = parse(e.metadata_json) ?? {}
    const agentId = typeof em['_writer_agent_id'] === 'string' ? em['_writer_agent_id'] : typeof em['agent_id'] === 'string' ? em['agent_id'] : null
    return writerOfAgent(db, session, agentId)
  }
  return null
}

/** The writer the registry names for an agent of a session (a subagent it
 *  holds), or for the session's own agent (`agentId` null: a worker's
 *  session, else its self); null where the registry holds neither. */
function writerOfAgent(db: Database, session: string, agentId: string | null): string | null {
  if (agentId !== null) {
    const reg = db.prepare('SELECT agent_type FROM session_registry WHERE session_id = ? AND agent_id = ?').get(session, agentId) as { agent_type: string | null } | undefined
    return reg === undefined ? null : agentStampOf(db as never, session, reg.agent_type, agentId).writer
  }
  const worker = (() => { try { return workerOfSession(db as never, session) } catch { return null } })()
  if (worker) return legWriterOf(worker)
  const self = selfOf(db as never, session)
  return self !== null ? selfWriterOf(self) : null
}

/** Replace the start of a row's content, keeping the rest, its fingerprint
 *  and its search entry moving with it (store.ts rewriteContentPrefixInTxn,
 *  over any handle). A row not starting with `from` is left as it is. */
export function rewriteRunLine(db: Database, nodeId: string, from: string, to: string): void {
  if (from === to) return
  const row = db.prepare('SELECT rowid AS rid, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id = ?').get(nodeId) as
    | { rid: number; content: unknown; metadata_json: string | null; index_col: number | null; index_len: number | null; preview_len: number | null }
    | undefined
  if (!row) return
  const old = decodeContent(row.content as string | Buffer | null)
  if (!old.startsWith(from)) return
  const content = to + old.slice(from.length)
  const meta = applyLiftedBoundaries(parse(row.metadata_json), row.index_len, row.preview_len)
  const col = columnForIndex(row.index_col)
  db.prepare('UPDATE nodes SET content = ?, fingerprint = ? WHERE node_id = ?').run(encodeContent(content), contentFingerprint(content), nodeId)
  db.prepare(`INSERT INTO nodes_fts(nodes_fts, rowid, ${FTS_COLUMNS.join(', ')}) VALUES ('delete', ?, ?, ?, ?, ?)`).run(row.rid, ...ftsColumnValues(col, indexTextFor(old, meta)))
  db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`).run(row.rid, ...ftsColumnValues(col, indexTextFor(content, meta)))
}

const lineOf = (meta: Record<string, unknown>, by: string | null): string => {
  const run = String(meta['run'])
  return meta['kind'] === RUN_OPEN_KIND
    ? runOpenLine(run, by, typeof meta[PARENT_RUN_KEY] === 'string' ? meta[PARENT_RUN_KEY] : null)
    : runCloseLine(run, by, typeof meta[REASON_KEY] === 'string' ? meta[REASON_KEY] : '')
}

/** Set a run row's writer as named (`by`) or never identified (`by` null,
 *  with why), its line moving with it from `wasBy` (the name the line
 *  carried, or null). Inside the caller's transaction. */
function settleRow(db: Database, r: Row, meta: Record<string, unknown>, wasBy: string | null, by: string | null, src: string, now: number, why?: string): void {
  const key = meta['kind'] === RUN_OPEN_KIND ? OPENED_BY_KEY : CLOSED_BY_KEY
  const next: Record<string, unknown> = { ...meta }
  if (by !== null) {
    next[key] = by
    next[BY_SRC_KEY] = src
    next[BY_NAMED_AT_KEY] = now
    delete next[BY_WHY_KEY]
  } else {
    delete next[key]
    next[BY_SRC_KEY] = BY_NEVER_IDENTIFIED
    if (why !== undefined) next[BY_WHY_KEY] = why
  }
  rewriteRunLine(db, r.node_id, lineOf(meta, wasBy), lineOf(meta, by))
  db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?').run(JSON.stringify(next), now, r.node_id)
}

const RUN_ROW_SQL = `SELECT node_id, session_key, created_at, metadata_json FROM nodes
  WHERE json_valid(metadata_json) AND json_extract(metadata_json, '$.kind') IN ('${RUN_OPEN_KIND}', '${RUN_CLOSE_KIND}')`

/**
 * The runs of a session whose opener or closer is not yet known or never
 * identified, named where the records now show who (D515: the journal has
 * learned which session it was; D540: evidence that turned up later).
 * Returns the rows named. Inside the caller's transaction or alone.
 */
export function nameRunRowsOfSession(db: Database, sessionId: string, now: number): string[] {
  const rows = db.prepare(`${RUN_ROW_SQL}
      AND json_extract(metadata_json, '$.${BY_SRC_KEY}') IN ('${BY_PENDING}', '${BY_NEVER_IDENTIFIED}')
      AND (json_extract(metadata_json, '$._cc_session_id') = ? OR session_key = ?)`).all(sessionId, sessionId) as unknown as Row[]
  const named: string[] = []
  for (const r of rows) {
    const meta = parse(r.metadata_json)
    if (!meta || meta['_writer_src'] !== 'unregistered' && meta[BY_SRC_KEY] === BY_PENDING) continue
    const by = recordsShowWriterOf(db, r, meta)
    if (by === null) continue
    settleRow(db, r, meta, null, by, BY_RECORDS, now)
    named.push(r.node_id)
  }
  return named
}

/**
 * The runs of a session the journal never identified, said to be never
 * identified with why, at its end (D540): each open or close of the session
 * still not yet known because the session was not identified. A row not
 * yet known only because the writer could not be told apart in a session
 * the journal knows waits for its own echo, as before. Returns the rows.
 */
export function neverIdentifiedRunRowsOfSession(db: Database, sessionId: string, why: string, now: number): string[] {
  const rows = db.prepare(`${RUN_ROW_SQL}
      AND json_extract(metadata_json, '$.${BY_SRC_KEY}') = '${BY_PENDING}'
      AND json_extract(metadata_json, '$._writer_src') = 'unregistered'
      AND (json_extract(metadata_json, '$._cc_session_id') = ? OR session_key = ?)`).all(sessionId, sessionId) as unknown as Row[]
  const out: string[] = []
  for (const r of rows) {
    const meta = parse(r.metadata_json)
    if (!meta) continue
    settleRow(db, r, meta, null, null, BY_NEVER_IDENTIFIED, now, why)
    out.push(r.node_id)
  }
  return out
}

export interface RunByPassReport {
  /** Runs an earlier build recorded with an "unnamed" opener or closer. */
  runs: number
  /** Of those, the runs every such row of which the records named. */
  named: number
  /** Of those, the runs left reading "never identified". */
  unsettled: number
  at: number
}

/**
 * The upgrade's pass (D541, D548): every run whose opener or closer an
 * earlier build recorded as "unnamed" is named where the records show who,
 * once, and otherwise reads "never identified", with why; no row reads
 * "unnamed" afterwards. Runs inside the migration that carries it, behind
 * the backup every migration runs behind (D59), in its transaction: killed
 * halfway it is undone whole and done again at the next open. A row
 * imported from another store keeps the file's word (its claims), never
 * this store's to rename. Returns null when no row was recorded "unnamed".
 */
export function passOverUnnamedRuns(db: Database, now: number): RunByPassReport | null {
  const rows = db.prepare(`${RUN_ROW_SQL}
      AND (json_extract(metadata_json, '$.${OPENED_BY_KEY}') = '${UNNAMED_BY}' OR json_extract(metadata_json, '$.${CLOSED_BY_KEY}') = '${UNNAMED_BY}')
      AND substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) != '${HANDOFF_LANE_PREFIX}'
    ORDER BY created_at, rowid`).all() as unknown as Row[]
  if (rows.length === 0) return null
  const runs = new Map<string, boolean>()
  for (const r of rows) {
    const meta = parse(r.metadata_json)
    if (!meta) continue
    const run = String(meta['run'])
    const by = recordsShowWriterOf(db, r, meta)
    settleRow(db, r, meta, UNNAMED_BY, by, BY_RECORDS, now, by === null ? WHY_BEFORE_BETA5 : undefined)
    runs.set(run, (runs.get(run) ?? true) && by !== null)
  }
  const named = [...runs.values()].filter((v) => v).length
  return { runs: runs.size, named, unsettled: runs.size - named, at: now }
}

/** The line the developer is told once about the pass (D541, D548). */
export function runByPassLine(r: Pick<RunByPassReport, 'named' | 'unsettled'>): string {
  const were = (n: number): string => (n === 1 ? 'was' : 'were')
  return `treecontext: at this version's upgrade, ${r.named} run${r.named === 1 ? '' : 's'} an earlier version recorded with no name for who opened or closed ${r.named === 1 ? 'it' : 'them'} ${were(r.named)} named from the journal's own records, `
    + `and ${r.unsettled} ${were(r.unsettled)} not${r.unsettled === 0 ? '.' : `: ${r.unsettled === 1 ? 'it reads' : 'they read'} "never identified".`}`
}

/** The migration that carries the pass (migrations/044). */
export const RUN_BY_PASS_VERSION = 44

/** The pass's report as it lies, left for the next session start. */
export function readRunByPassReport(db: { prepare(sql: string): { get(...a: never[]): unknown } }): RunByPassReport | null {
  try {
    const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([RUN_BY_PASS_REPORT_KEY] as never[])) as { value: string } | undefined
    return row ? JSON.parse(row.value) as RunByPassReport : null
  } catch { return null }
}

/** The pass's report, taken (read and cleared) so it is told once. */
export function takeRunByPassReport(db: { prepare(sql: string): { get(...a: never[]): unknown; run(...a: never[]): unknown } }): RunByPassReport | null {
  try {
    const row = db.prepare('SELECT value FROM store_config WHERE key = ?').get(...([RUN_BY_PASS_REPORT_KEY] as never[])) as { value: string } | undefined
    if (!row) return null
    db.prepare('DELETE FROM store_config WHERE key = ?').run(...([RUN_BY_PASS_REPORT_KEY] as never[]))
    return JSON.parse(row.value) as RunByPassReport
  } catch { return null }
}

/**
 * The doctor's count (D541): how many runs read "never identified" (a run
 * counts once, by its open or its close), and how many of those were
 * written before 0.1.0-beta.5 (the upgrade's pass left them so). Null where
 * there are none. A row imported from another store is the file's word and
 * not counted.
 */
export function neverIdentifiedRunsRow(db: { prepare(sql: string): { all(...a: never[]): unknown[] } }): { status: 'ok'; detail: string } | null {
  let rows: Array<{ run: string | null; before: number }>
  try {
    rows = db.prepare(`SELECT json_extract(metadata_json, '$.run') AS run,
        MAX(json_extract(metadata_json, '$.${BY_WHY_KEY}') = ?) AS before FROM nodes
       WHERE metadata_json LIKE '%${BY_NEVER_IDENTIFIED}%' AND json_valid(metadata_json)
         AND json_extract(metadata_json, '$.kind') IN ('${RUN_OPEN_KIND}', '${RUN_CLOSE_KIND}')
         AND json_extract(metadata_json, '$.${BY_SRC_KEY}') = '${BY_NEVER_IDENTIFIED}'
         AND substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) != '${HANDOFF_LANE_PREFIX}'
       GROUP BY run`).all(...([WHY_BEFORE_BETA5] as never[])) as Array<{ run: string | null; before: number }>
  } catch { return null }
  const n = rows.length
  if (n === 0) return null
  const before = rows.filter((r) => r.before === 1).length
  return {
    status: 'ok',
    detail: `${n} run${n === 1 ? '' : 's'} read${n === 1 ? 's' : ''} "never identified": the journal has no record of who opened or closed ${n === 1 ? 'it' : 'them'}, and names no one by a guess; `
      + `${before} of them ${before === 1 ? 'was' : 'were'} written before 0.1.0-beta.5`,
  }
}
