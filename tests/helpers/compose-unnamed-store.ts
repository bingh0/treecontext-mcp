/**
 * A store of many runs recorded "unnamed", composed from the published
 * 0.1.0-beta.4's own rows (tests/fixtures/installs/0.1.0-beta.4/
 * unnamed-runs/runs-1-named-1: one run opened and closed through that
 * build's insert tool by a session no hook had registered, the calls'
 * echoes captured, the session registered afterwards). Its two run rows and
 * their two echoes are copied `runs` times by plain SQL, each copy a run of
 * its own (`r1`, `r2`, ...) with fresh row ids, its echoes naming the copy;
 * in one session (`sessions: 'one'`) or each in a session of its own (the
 * registration copied too). The search index gets each copy's entry as the
 * store writes one. A stand-in at a size no recording holds (D665): marked
 * composed wherever it is used, for timing the upgrade's pass only.
 */
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { decodeContent, encodeContent } from '../../src/persistence/content-codec.js'
import { contentFingerprint } from '../../src/fingerprint.js'
import { indexTextFor, applyLiftedBoundaries } from '../../src/persistence/index-text.js'
import { columnForIndex, ftsColumnValues, FTS_COLUMNS } from '../../src/persistence/fts-columns.js'
import { TS_ROOT } from '../journal/proc.js'

const SOURCE = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs', 'runs-1-named-1', 'treecontext.db')

export function composeUnnamedStore(target: string, runs: number, sessions: 'one' | 'each'): void {
  copyFileSync(SOURCE, target)
  const db = new DatabaseSync(target)
  try {
    const rowsOf = (where: string): Array<Record<string, unknown>> => db.prepare(`SELECT rowid AS rid, * FROM nodes WHERE ${where} ORDER BY rowid`).all() as Array<Record<string, unknown>>
    const runRows = rowsOf("json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close')")
    const echoes = rowsOf("json_extract(metadata_json, '$.tool_name') LIKE '%treecontext_insert'")
    const session = String(runRows[0]!['session_key'])
    const reg = db.prepare('SELECT * FROM session_registry WHERE session_id = ?').all(session) as Array<Record<string, unknown>>
    const cols = Object.keys(runRows[0]!).filter((c) => c !== 'rid')
    const insert = db.prepare(`INSERT INTO nodes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    const fts = db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
    const regCols = Object.keys(reg[0]!)
    const insertReg = db.prepare(`INSERT INTO session_registry (${regCols.join(', ')}) VALUES (${regCols.map(() => '?').join(', ')})`)
    const put = (row: Record<string, unknown>, swap: (t: string) => string): void => {
      const content = swap(decodeContent(row['content'] as Buffer | string | null))
      const metaJson = swap(String(row['metadata_json']))
      const out: Record<string, unknown> = { ...row, node_id: randomBytes(16).toString('hex'), content: encodeContent(content), fingerprint: contentFingerprint(content), metadata_json: metaJson }
      if (typeof row['session_key'] === 'string') out['session_key'] = swap(row['session_key'])
      const r = insert.run(...cols.map((c) => out[c] as never))
      const meta = applyLiftedBoundaries(JSON.parse(metaJson) as Record<string, unknown>, row['index_len'] as number | null, row['preview_len'] as number | null)
      fts.run(Number(r.lastInsertRowid), ...ftsColumnValues(columnForIndex(row['index_col'] as number | null), indexTextFor(content, meta)))
      ids.set(String(row['node_id']), String(out['node_id']))
    }
    const ids = new Map<string, string>()
    db.exec('BEGIN')
    for (let i = 2; i <= runs; i++) {
      const s = sessions === 'one' ? session : `cc-${randomBytes(6).toString('hex')}`
      if (sessions === 'each') insertReg.run(...regCols.map((c) => (c === 'session_id' ? s : reg[0]![c]) as never))
      ids.clear()
      const runSwap = (t: string): string => t.replaceAll('r1', `r${i}`).replaceAll(session, s)
      for (const r of runRows) put(r, runSwap)
      // The echoes name the copies' ids.
      for (const e of echoes) put(e, (t) => { let x = t.replaceAll(session, s); for (const [a, b] of ids) x = x.replaceAll(a, b); return x })
    }
    db.exec('COMMIT')
  } finally { db.close() }
}
