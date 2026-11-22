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
import { ContentDecodeError } from '../errors/index.js'
import { warn } from '../debug.js'
import { decodeContent, encodeContent } from './content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from './index-text.js'
import { contentFingerprint } from '../fingerprint.js'
import { columnForIndex, ftsColumnValues, FTS_COLUMNS } from './fts-columns.js'
import { extractInsertEcho } from '../server/echo-correlation.js'
import { agentStampOf, hasRegistry, selfOf, selfWriterOf, AGENT_WRITER_PREFIX, WORKFLOW_SUBAGENT_AGENT_TYPE } from './session-registry.js'
import { healWriterFromEcho } from './writer-heal.js'
import { ECHO_HEAL_WINDOW_SECS } from './capture-constants.js'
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

interface Row { tree_id?: number; node_id: string; session_key: string | null; created_at: number; metadata_json: string | null }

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

/** A captured echo of a treecontext_insert call, as the drain stored it. */
interface EchoSeen { createdAt: number; deduplicated: boolean; meta: Record<string, unknown> }

/**
 * The insert echoes of each session, read once per session (by the
 * session's index) and decoded once, keyed by the row each names: the pass
 * and the naming at a registration look a row's echo up here, never by a
 * scan per row.
 */
export class EchoBook {
  private readonly bySession = new Map<string, Map<string, EchoSeen[]>>()
  private retired: Map<string, Array<{ node_id: string; created_at: number; metadata_json: string | null }>> | null = null
  constructor(private readonly db: Database) {}
  /** Read the retirements again at the next heal. */
  forgetRetired(): void { this.retired = null }
  /** The rows each row retired, read once for every heal of the pass (the
   *  echo heal's own read, one scan instead of one per row). */
  retiredBy(treeId: number, nodeId: string): Array<{ node_id: string; created_at: number; metadata_json: string | null }> {
    if (this.retired === null) {
      this.retired = new Map()
      const rows = this.db.prepare(
        `SELECT tree_id, node_id, created_at, metadata_json, json_extract(metadata_json, '$.superseded_by') AS by FROM nodes
          WHERE metadata_json LIKE '%superseded_by%' AND json_extract(metadata_json, '$.superseded_by') IS NOT NULL`,
      ).all() as Array<{ tree_id: number; node_id: string; created_at: number; metadata_json: string | null; by: string }>
      for (const r of rows) {
        const k = `${r.tree_id}\0${r.by}`
        const list = this.retired.get(k) ?? []
        list.push({ node_id: r.node_id, created_at: r.created_at, metadata_json: r.metadata_json })
        this.retired.set(k, list)
      }
    }
    return this.retired.get(`${treeId}\0${nodeId}`) ?? []
  }
  /**
   * The echo to attribute a row from (D541): a receipt of a call that
   * created the row, never a deduplicated repeat (a retry's receipt names no
   * writer, and can be stamped earlier than the creating one); of several,
   * the nearest that meets the writer heal's time rule against the row's own
   * time (`rowAt`, when given; none when none does, or when two that do name
   * different callers), else the first. A receipt whose content
   * cannot be decoded is kept as it is and left out of the evidence, its
   * node id said once (D541, as migrations 024, 030 and 048 leave such rows).
   */
  echoOf(session: string, nodeId: string, rowAt?: number): EchoSeen | null {
    let book = this.bySession.get(session)
    if (book === undefined) {
      book = new Map()
      const rows = this.db.prepare(
        `SELECT node_id, content, preview_len, metadata_json, created_at FROM nodes
          WHERE tree_id IN (SELECT tree_id FROM trees) AND session_key = ?
            AND json_extract(metadata_json, '$.tool_name') LIKE '%treecontext_insert'
          ORDER BY created_at, rowid`,
      ).all(session) as Array<{ node_id: string; content: unknown; preview_len: number | null; metadata_json: string | null; created_at: number }>
      for (const e of rows) {
        const meta = parse(e.metadata_json) ?? {}
        if (meta['source'] !== 'auto-capture') continue
        let text: string
        try { text = decodeContent(e.content as string | Buffer | null) } catch (err) {
          if (!(err instanceof ContentDecodeError)) throw err
          warn(`treecontext: the upgrade's pass left receipt ${e.node_id} out of its evidence: its content cannot be decoded`)
          continue
        }
        const echo = extractInsertEcho(text, e.preview_len)
        if (echo === null || echo.deduplicated) continue
        const list = book.get(echo.nodeId) ?? []
        list.push({ createdAt: e.created_at, deduplicated: false, meta })
        book.set(echo.nodeId, list)
      }
      this.bySession.set(session, book)
    }
    const list = book.get(nodeId)
    if (list === undefined || list.length === 0) return null
    if (rowAt === undefined) return list[0]!
    // Only a creating receipt inside the heal's window can name the row's
    // writer; the nearest in time is the one. Two inside the window that name
    // different callers cannot be told apart, and a wrong opener named is
    // worse than "never identified": none.
    const inside = list.filter((e) => Math.abs(e.createdAt - rowAt) <= ECHO_HEAL_WINDOW_SECS)
      .sort((a, b) => Math.abs(a.createdAt - rowAt) - Math.abs(b.createdAt - rowAt))
    if (inside.length === 0) return null
    const callerOf = (e: EchoSeen): string => JSON.stringify(echoCallerOf(this.db, session, e.meta))
    if (inside.some((e) => callerOf(e) !== callerOf(inside[0]!))) return null
    return inside[0]!
  }
}

/** The caller's agent fields an echo carried, as the drain kept them: an
 *  echo stamped by the hook's payload (`_writer_src` `hook`) carried agent
 *  fields, its id kept as `_writer_agent_id` and its type as the writer the
 *  type gave (session-registry.ts agentWriterOf, read back; the registry's
 *  type where it holds the agent); an echo with no such stamp carried none. */
function echoCallerOf(db: Database, session: string, em: Record<string, unknown>): { agentId: string | null; agentType: string | null } {
  if (em['_writer_src'] !== 'hook') return { agentId: null, agentType: null }
  const agentId = typeof em['_writer_agent_id'] === 'string' ? em['_writer_agent_id'] : null
  if (agentId !== null && hasRegistry(db)) {
    const reg = db.prepare('SELECT agent_type FROM session_registry WHERE session_id = ? AND agent_id = ?').get(session, agentId) as { agent_type: string | null } | undefined
    if (reg !== undefined) return { agentId, agentType: reg.agent_type }
  }
  const w = typeof em['_writer'] === 'string' ? em['_writer'] : null
  const type = w === null ? null
    : w.startsWith(`${WORKFLOW_SUBAGENT_AGENT_TYPE}@`) ? WORKFLOW_SUBAGENT_AGENT_TYPE
      : w.startsWith(AGENT_WRITER_PREFIX) ? w.slice(AGENT_WRITER_PREFIX.length) : w
  return { agentId, agentType: type }
}

/**
 * Name a run's open or close row from the journal's own records, or leave
 * it not yet known; returns who, or null. The row is first made not yet
 * known (its earlier word and line taken off: `wasBy`), then:
 *  - a writer the echo heal already set on it (`_writer_src` `echo`) names
 *    it;
 *  - a row the hooks wrote (a workflow's launch): the hook's own payload
 *    named the agent, and its registration names it now;
 *  - else its call's echo, through the live echo heal itself
 *    (writer-heal.ts healWriterFromEcho), with the caller's fields the echo
 *    carried: the same rule, the same writer, the same line.
 * Inside the caller's transaction.
 */
function nameFromRecords(db: Database, book: EchoBook, r: Row, meta: Record<string, unknown>, wasBy: string | null, now: number): string | null {
  const key = meta['kind'] === RUN_OPEN_KIND ? OPENED_BY_KEY : CLOSED_BY_KEY
  const pending: Record<string, unknown> = { ...meta, [BY_SRC_KEY]: BY_PENDING }
  delete pending[key]
  delete pending[BY_WHY_KEY]
  rewriteRunLine(db, r.node_id, lineOf(meta, wasBy), lineOf(meta, null))
  db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(JSON.stringify(pending), r.node_id)
  const stamped = meta['_writer']
  if (meta['_writer_src'] === 'echo' && typeof stamped === 'string' && stamped !== '' && stamped !== UNNAMED_BY) {
    settleRow(db, r, pending, null, stamped, BY_RECORDS, now)
    return stamped
  }
  const session = sessionOfRow(r, meta)
  if (session === null || !hasRegistry(db)) return null
  if (meta['_door'] === 'hooks') {
    // Only the session's own agent: a hooks-door run row naming an agent
    // is named at its write (agentStampOf names any agent, registered or
    // not, flat-store.ts openWorkflowRun), and 0.1.0-beta.4 wrote no
    // hooks-door run row with no name (its registration opens name the
    // leg). One that names an agent and reached here would be left as it
    // is, never given the session's own agent.
    if (typeof meta['_writer_agent_id'] === 'string') return null
    const by = writerOfAgent(db, session, null)
    if (by !== null) settleRow(db, r, pending, null, by, BY_RECORDS, now)
    return by
  }
  const echo = book.echoOf(session, r.node_id, r.created_at)
  if (echo === null) return null
  const healed = healWriterFromEcho(db, {
    nodeId: r.node_id, echoSessionId: session, echoTs: echo.createdAt, deduplicated: echo.deduplicated,
    ...echoCallerOf(db, session, echo.meta), windowSecs: ECHO_HEAL_WINDOW_SECS,
    rewriteContent: (id, from, to) => rewriteRunLine(db, id, from, to),
    retiredBy: (treeId, nodeId) => book.retiredBy(treeId, nodeId),
  })
  // A heal that put a retirement back changed what rows retire whom: the
  // book reads them again before the next row's heal (none is expected:
  // run rows retire nothing, but the book never trusts that).
  if ((healed.reverted?.length ?? 0) > 0 || healed.unretired !== undefined || (healed.retired?.length ?? 0) > 0 || healed.supersededByNewer !== undefined) book.forgetRetired()
  if (healed.runBy === undefined) return null
  const after = parse((db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(r.node_id) as { metadata_json: string | null }).metadata_json) ?? {}
  db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?')
    .run(JSON.stringify({ ...after, [BY_SRC_KEY]: BY_RECORDS, [BY_NAMED_AT_KEY]: now }), now, r.node_id)
  return healed.runBy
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
  let old: string
  try { old = decodeContent(row.content as string | Buffer | null) } catch (err) {
    if (err instanceof ContentDecodeError) return
    throw err
  }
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
  // D376, D541: a writer an earlier library recorded as "unnamed" (its
  // declared role) is written as this build's library writes a caller who
  // named no one: no writer and no writer source, the fields that place
  // the row (its door, directory, worktree, branch) kept, so it stays in
  // the lane it was searched in; a reader shows its writer as unknown. One
  // word for one state, and no row moved.
  if (next['_writer'] === UNNAMED_BY) {
    delete next['_writer']
    if (next['_writer_src'] === 'declared') delete next['_writer_src']
    if (next['_identity'] === 'declared') delete next['_identity']
  }
  rewriteRunLine(db, r.node_id, lineOf(meta, wasBy), lineOf(meta, by))
  db.prepare('UPDATE nodes SET metadata_json = ?, updated_at = ? WHERE node_id = ?').run(JSON.stringify(next), now, r.node_id)
}

const RUN_ROW_SQL = `SELECT tree_id, node_id, session_key, created_at, metadata_json FROM nodes
  WHERE json_valid(metadata_json) AND json_extract(metadata_json, '$.kind') IN ('${RUN_OPEN_KIND}', '${RUN_CLOSE_KIND}')`

/** A row recorded "unnamed" on the side its kind carries: an open's
 *  opener, a close's closer (D541). The other side of a row is not its
 *  word to give. */
const UNNAMED_ON_ITS_SIDE_SQL = `((json_extract(metadata_json, '$.kind') = '${RUN_OPEN_KIND}' AND json_extract(metadata_json, '$.${OPENED_BY_KEY}') = '${UNNAMED_BY}')
    OR (json_extract(metadata_json, '$.kind') = '${RUN_CLOSE_KIND}' AND json_extract(metadata_json, '$.${CLOSED_BY_KEY}') = '${UNNAMED_BY}'))`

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
  const book = new EchoBook(db)
  for (const r of rows) {
    const meta = parse(r.metadata_json)
    if (!meta || meta['_writer_src'] !== 'unregistered' && meta[BY_SRC_KEY] === BY_PENDING) continue
    db.transaction(() => {
      if (nameFromRecords(db, book, r, meta, null, now) !== null) named.push(r.node_id)
      else db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?').run(r.metadata_json, r.node_id)
    })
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
      AND ${UNNAMED_ON_ITS_SIDE_SQL}
      AND substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) != '${HANDOFF_LANE_PREFIX}'
    ORDER BY created_at, rowid`).all() as unknown as Row[]
  if (rows.length === 0) return null
  const runs = new Map<string, boolean>()
  const book = new EchoBook(db)
  for (const r of rows) {
    const meta = parse(r.metadata_json)
    if (!meta) continue
    const run = `${r.tree_id}\0${String(meta['run'])}`
    const by = nameFromRecords(db, book, r, meta, UNNAMED_BY, now)
    if (by === null) {
      const now2 = parse((db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(r.node_id) as { metadata_json: string | null }).metadata_json) ?? meta
      settleRow(db, r, now2, null, null, BY_NEVER_IDENTIFIED, now, WHY_BEFORE_BETA5)
    }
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

/** A raw node:sqlite handle (a hook's) as the store's Database for these
 *  writes: its statements, and transactions as savepoints, so they nest in
 *  whatever the caller holds. */
export function savepointHandle(raw: { prepare(sql: string): unknown; exec(sql: string): void }): Database {
  let depth = 0
  return {
    prepare: (sql: string) => raw.prepare(sql),
    exec: (sql: string) => raw.exec(sql),
    transaction: <T>(fn: () => T): T => {
      const name = `tc_runby_${++depth}`
      raw.exec(`SAVEPOINT ${name}`)
      try {
        const out = fn()
        raw.exec(`RELEASE SAVEPOINT ${name}`)
        return out
      } catch (err) {
        try { raw.exec(`ROLLBACK TO SAVEPOINT ${name}`); raw.exec(`RELEASE SAVEPOINT ${name}`) } catch { /* the outer transaction decides */ }
        throw err
      } finally { depth-- }
    },
  } as unknown as Database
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

/** The notice at a key, claimed by one statement (`DELETE ... RETURNING`):
 *  of two sessions claiming together, one gets the value and the other
 *  nothing, so it is told once (D548). */
function claimNotice(db: ConfigDb, key: string): string | null {
  const row = db.prepare('DELETE FROM store_config WHERE key = ? RETURNING value').get(...([key] as never[])) as { value: string } | undefined
  return row === undefined ? null : row.value
}

/** Several statements as one: a savepoint where the handle can open one
 *  (nesting in whatever transaction the caller holds), else as they are. */
function atomically<T>(db: ConfigDb, fn: () => T): T {
  const raw = db as unknown as { exec?: (sql: string) => void }
  if (typeof raw.exec !== 'function') return fn()
  const name = 'tc_runby_notice'
  raw.exec(`SAVEPOINT ${name}`)
  try {
    const out = fn()
    raw.exec(`RELEASE SAVEPOINT ${name}`)
    return out
  } catch (err) {
    try { raw.exec(`ROLLBACK TO SAVEPOINT ${name}`); raw.exec(`RELEASE SAVEPOINT ${name}`) } catch { /* the outer transaction decides */ }
    throw err
  }
}

/** The pass's report, taken (claimed and cleared in one statement) so it is told once. */
export function takeRunByPassReport(db: { prepare(sql: string): { get(...a: never[]): unknown; run(...a: never[]): unknown } }): RunByPassReport | null {
  try {
    const value = claimNotice(db, RUN_BY_PASS_REPORT_KEY)
    return value === null ? null : JSON.parse(value) as RunByPassReport
  } catch { return null }
}

/** The store_config key of the pass's report kept for one session: the
 *  first session after the upgrade, whose start waited out the upgrade and
 *  was replayed after the migration (keepRunByPassReportFor). */
export const runByPassReportKeyOf = (sessionId: string): string => `${RUN_BY_PASS_REPORT_KEY}:${sessionId}`

type ConfigDb = { prepare(sql: string): { get(...a: never[]): unknown; run(...a: never[]): unknown } }

/**
 * The first session after the upgrade is told of the pass (D548, the
 * owner's ruling of 2026-11-20): a start that waited for the upgrade
 * emitted its packet before the pass had run, so when that start is
 * replayed after the migration it takes the pass's report and keeps it
 * for its own session, to be told at that session's next prompt, or at its
 * next start if that comes first (takeRunByPassReportOf). A start that
 * continues other sessions (a /clear: `continues`, its chain) takes over a
 * notice kept for one of them and not yet told, so the notice follows the
 * chain to its live session. True when there was a report to keep.
 */
export function keepRunByPassReportFor(db: ConfigDb, sessionId: string, continues: readonly string[] = []): boolean {
  return atomically(db, () => {
    const r = takeRunByPassReportOf(db, continues.filter((s) => s !== sessionId)) ?? takeRunByPassReport(db)
    if (r === null) return false
    db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(...([runByPassReportKeyOf(sessionId), JSON.stringify(r)] as never[]))
    return true
  })
}

/** A session's end hands a notice kept for it and never told back to the
 *  next session start, of any session (session-ends.ts actOnSessionEnd):
 *  told late to another session rather than kept for ever. A report the
 *  next start would already take is left as it is. */
export function releaseRunByPassReportOf(db: ConfigDb, sessionId: string): boolean {
  try {
    return atomically(db, () => {
      const value = claimNotice(db, runByPassReportKeyOf(sessionId))
      if (value === null) return false
      db.prepare('INSERT OR IGNORE INTO store_config (key, value) VALUES (?, ?)').run(...([RUN_BY_PASS_REPORT_KEY, value] as never[]))
      return true
    })
  } catch { return false }
}

/** The pass's report kept for one of these sessions, taken (read and
 *  cleared) so it is told once; null when none is kept for them. */
export function takeRunByPassReportOf(db: ConfigDb, sessionIds: readonly string[]): RunByPassReport | null {
  let out: RunByPassReport | null = null
  for (const s of sessionIds) {
    try {
      const value = claimNotice(db, runByPassReportKeyOf(s))
      if (value === null) continue
      out ??= JSON.parse(value) as RunByPassReport
    } catch { /* told at a later prompt or start */ }
  }
  return out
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
        MAX(json_extract(metadata_json, '$.${BY_WHY_KEY}') = ? OR ${UNNAMED_ON_ITS_SIDE_SQL}) AS before FROM nodes
       WHERE (metadata_json LIKE '%${BY_NEVER_IDENTIFIED}%' OR metadata_json LIKE '%${UNNAMED_BY}%') AND json_valid(metadata_json)
         AND json_extract(metadata_json, '$.kind') IN ('${RUN_OPEN_KIND}', '${RUN_CLOSE_KIND}')
         AND (json_extract(metadata_json, '$.${BY_SRC_KEY}') = '${BY_NEVER_IDENTIFIED}' OR ${UNNAMED_ON_ITS_SIDE_SQL})
         AND substr(COALESCE(session_key, ''), 1, ${HANDOFF_LANE_PREFIX.length}) != '${HANDOFF_LANE_PREFIX}'
       GROUP BY tree_id, run`).all(...([WHY_BEFORE_BETA5] as never[])) as Array<{ run: string | null; before: number }>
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
