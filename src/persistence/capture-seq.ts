/**
 * The capture sequence number (owner ruling 15, migration 045): rows
 * captured in the same instant are ordered by the order of their capture.
 *
 * The column is `nodes.insert_generation`, which migration 008 added to
 * every store for a decay gate that was never built, and which no build
 * ever wrote. Reusing it means every store at every rung of the ladder has
 * the column, so a reader that runs inside an earlier ladder step (044's
 * pass over unnamed runs reads bookmarks and run rows in capture order)
 * never meets a missing column.
 *
 * Correct by construction:
 *  - every row insert takes `NEXT_CAPTURE_SEQ_SQL` inside the INSERT
 *    statement itself, so the number is read and written under the one
 *    write lock that statement holds: two connections' inserts can never
 *    take the same number, and a later insert always takes a larger one;
 *  - the unique index (045) makes a repeated number impossible and keeps
 *    the MAX a single index probe;
 *  - an import or a merge inserts its rows in the source's capture order,
 *    so the numbers the destination gives them keep that order. The number
 *    itself never crosses stores: it is the order of capture in the store
 *    that holds the row.
 *
 * Inside one store the number orders the rows exactly as rowid does: both
 * are MAX + 1 at each insert, and the backfill set the number to the rowid
 * (tests/capture-seq.test.ts holds this over random inserts and deletes
 * from two processes). So every reading inside a store breaks a tie at one
 * instant by rowid (`captureOrder`), which every index on `created_at`
 * already supplies, and which places a row with no number where it was
 * written. The number is for what leaves the store: an export's
 * `captureSeq`, an import's order (importOrder), and the files' sorts.
 *
 * A row with no number: one an older server still running in the upgrade
 * window inserted. Readings in the store place it by its rowid like any
 * other; an export carries no `captureSeq` for it, so an import places it
 * after the numbered rows of its instant. The next open of the store by
 * this build numbers it (numberUnnumberedRows), so the window is short.
 */

/** The column holding the capture sequence number. */
export const CAPTURE_SEQ_COLUMN = 'insert_generation'

/** The field an exported row carries it in. A file written by an older
 *  build carries none; its rows' file order stands in (importJson). */
export const CAPTURE_SEQ_FIELD = 'captureSeq'

/** The next number, read inside the INSERT that writes it. */
export const NEXT_CAPTURE_SEQ_SQL = `(SELECT COALESCE(MAX(${CAPTURE_SEQ_COLUMN}), 0) + 1 FROM nodes)`

export const CAPTURE_SEQ_INDEX_DDL =
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_nodes_capture_seq ON nodes(${CAPTURE_SEQ_COLUMN});`

/** The order of capture inside a store: `created_at`, then rowid, in one
 *  direction (the number orders the store's rows as rowid does; see the
 *  header). `alias` is a table alias with its dot (`'n.'`), or empty. */
export function captureOrder(dir: 'ASC' | 'DESC' = 'ASC', alias = ''): string {
  return `${alias}created_at ${dir}, ${alias}rowid ${dir}`
}

/**
 * Number the rows that carry no number (an older server's inserts in the
 * upgrade window), at an open of the store by this build. Every row is
 * numbered again by its rowid, which is the order the numbered rows
 * already had (header) and the place each unnumbered row was written: two
 * passes, through negative numbers, so the unique index never sees a
 * repeat mid-update. Linear in the store, and run only when a row with no
 * number exists (one index probe otherwise). Returns how many rows had
 * none; 0 on a store below 045 (no index yet).
 */
export function numberUnnumberedRows(db: { prepare(sql: string): { get(...a: unknown[]): unknown }; exec(sql: string): void; transaction<T>(fn: () => T): T }): number {
  if (db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'index' AND name = 'idx_nodes_capture_seq'").get() === undefined) return 0
  if (db.prepare(`SELECT 1 AS x FROM nodes WHERE ${CAPTURE_SEQ_COLUMN} IS NULL LIMIT 1`).get() === undefined) return 0
  return db.transaction(() => {
    const n = (db.prepare(`SELECT COUNT(*) AS n FROM nodes WHERE ${CAPTURE_SEQ_COLUMN} IS NULL`).get() as { n: number }).n
    if (n === 0) return 0
    db.exec(`UPDATE nodes SET ${CAPTURE_SEQ_COLUMN} = -rowid`)
    db.exec(`UPDATE nodes SET ${CAPTURE_SEQ_COLUMN} = rowid`)
    return n
  })
}

/** The order of two rows of one store read into JS at one instant: by
 *  rowid when both carry it, else by the number when both carry one (the
 *  two agree, header), else by their place in the list (`ia`, `ib`), the
 *  order the store's reading gave them. */
export function rowTiebreak(a: { seq: number | null; rid: number | null }, b: { seq: number | null; rid: number | null }, ia: number, ib: number): number {
  if (a.rid !== null && b.rid !== null && a.rid !== b.rid) return a.rid - b.rid
  if (a.seq !== null && b.seq !== null && a.seq !== b.seq) return a.seq - b.seq
  return ia - ib
}

/** Sort key of an exported row read back: its capture sequence number when
 *  the file carries one, else null. */
export function fileCaptureSeq(n: Record<string, unknown>): number | null {
  const v = n[CAPTURE_SEQ_FIELD]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * The order an import inserts a file's rows in: by `createdAt`, then, at
 * one instant, the rows that carry a capture sequence number in its order,
 * then the rows that carry none in file order. A strict, total order (the
 * file position breaks every remaining tie), so the result never depends on
 * the sort's stability. Returns the indexes of `nodes` in that order.
 */
export function importOrder(nodes: unknown[]): number[] {
  // A row with no readable moment (the import stamps it with the moment of
  // the import, the latest of all) sorts after every row that has one, in
  // file order: one key, so the comparison stays transitive.
  const keyOf = (i: number): { at: number; seq: number | null } => {
    const n = nodes[i]
    if (n === null || typeof n !== 'object' || Array.isArray(n)) return { at: Number.POSITIVE_INFINITY, seq: null }
    const r = n as Record<string, unknown>
    const at = r['createdAt'] == null ? Number.NaN : Number(r['createdAt'])
    return { at: Number.isFinite(at) ? at : Number.POSITIVE_INFINITY, seq: fileCaptureSeq(r) }
  }
  const keys = nodes.map((_, i) => keyOf(i))
  return nodes.map((_, i) => i).sort((a, b) => {
    const ka = keys[a]!
    const kb = keys[b]!
    if (ka.at !== kb.at) return ka.at < kb.at ? -1 : 1
    if (ka.seq !== null && kb.seq !== null && ka.seq !== kb.seq) return ka.seq - kb.seq
    if ((ka.seq === null) !== (kb.seq === null)) return ka.seq === null ? 1 : -1
    return a - b
  })
}
