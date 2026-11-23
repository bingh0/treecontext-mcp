/**
 * Faults found in the upgrade's pass over runs recorded "unnamed" (migration
 * 044, persistence/run-by-names.ts; D541, D548) and in the rungs beside it
 * (migration 049): each asserts the right state on a store copied from the
 * published 0.1.0-beta.4's own rows (tests/fixtures/installs/0.1.0-beta.4/
 * unnamed-runs), changed by plain SQL where the fault needs a shape the
 * fixture does not hold.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnNodeTs, CLI_TS } from './helpers/cli-spawn.js'
import { composeUnnamedStore } from './helpers/compose-unnamed-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { decodeContent, encodeContent } from '../src/persistence/content-codec.js'
import { contentFingerprint } from '../src/fingerprint.js'
import { indexTextFor, applyLiftedBoundaries } from '../src/persistence/index-text.js'
import { columnForIndex, ftsColumnValues, FTS_COLUMNS } from '../src/persistence/fts-columns.js'
import { FlatStore } from '../src/flat-store.js'
import {
  neverIdentifiedRunsRow, takeRunByPassReport, takeRunByPassReportOf, keepRunByPassReportFor, releaseRunByPassReportOf,
  RUN_BY_PASS_REPORT_KEY, runByPassReportKeyOf,
} from '../src/persistence/run-by-names.js'
import { TS_ROOT } from './journal/proc.js'

const FIXTURES = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs')
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function copyOf(fixture: string): { home: string; path: string } {
  const home = mkdtempSync(join(tmpdir(), 'tc-run-by-faults-'))
  dirs.push(home)
  const path = join(home, 'treecontext.db')
  copyFileSync(join(FIXTURES, fixture, 'treecontext.db'), path)
  return { home, path }
}
const runRows = (handle: unknown): unknown[] => (handle as DatabaseSync).prepare(`SELECT t.namespace AS ns, json_extract(n.metadata_json,'$.kind') AS kind,
    json_extract(n.metadata_json,'$.opened_by') AS opener, json_extract(n.metadata_json,'$.closed_by') AS closer,
    json_extract(n.metadata_json,'$._by_src') AS src, CAST(n.content AS TEXT) AS content
  FROM nodes n JOIN trees t USING(tree_id) WHERE json_extract(n.metadata_json,'$.kind') IN ('run-open','run-close')
  ORDER BY n.created_at, n.rowid`).all() as unknown[]
const report = (handle: unknown): Record<string, unknown> =>
  JSON.parse(String(((handle as DatabaseSync).prepare("SELECT value FROM store_config WHERE key='run_by_pass_report'").get() as { value: string }).value))

describe('migration 044 on damaged or unusual stores', () => {
  it('#11: one undecodable insert receipt is left out of the evidence and the upgrade goes on', () => {
    const { path } = copyOf('runs-1-named-1')
    composeUnnamedStore(path, 5, 'one')
    const db = openNodeSqlite(path)
    try {
      db.exec(`INSERT INTO nodes(node_id,tree_id,session_key,created_at,updated_at,content,metadata_json,dedup_class)
        SELECT 'damaged-receipt',tree_id,session_key,created_at+5,updated_at+5,x'ff',metadata_json,'auto'
        FROM nodes WHERE dedup_class='auto' LIMIT 1`)
      // A zstd payload that does not decompress: the flag, then garbage.
      db.exec(`INSERT INTO nodes(node_id,tree_id,session_key,created_at,updated_at,content,metadata_json,dedup_class)
        SELECT 'damaged-zstd-receipt',tree_id,session_key,created_at+6,updated_at+6,x'01deadbeef',metadata_json,'auto'
        FROM nodes WHERE dedup_class='auto' LIMIT 1`)
      const total = (db.prepare('SELECT count(*) AS n FROM nodes').get() as { n: number }).n
      expect(() => runMigrations(db)).not.toThrow()
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 51 })
      // The receipt is kept as it lay; the runs are named from the others.
      expect((db.prepare('SELECT count(*) AS n FROM nodes').get() as { n: number }).n).toBe(total)
      expect(db.prepare("SELECT count(*) AS n FROM nodes WHERE node_id IN ('damaged-receipt', 'damaged-zstd-receipt')").get()).toEqual({ n: 2 })
      expect(report(db)).toMatchObject({ runs: 5, named: 5, unsettled: 0 })
    } finally { db.close() }
  })

  it('#12: a close whose opener field alone reads "unnamed" keeps its known closer', () => {
    const { path } = copyOf('runs-1-named-1')
    const raw = new DatabaseSync(path)
    raw.exec(`UPDATE nodes SET metadata_json = json_set(metadata_json, '$.closed_by', 'reviewer', '$.opened_by', 'unnamed')
      WHERE json_extract(metadata_json,'$.kind')='run-close'`)
    raw.close()
    const db = openNodeSqlite(path)
    try {
      // The doctor counts the open (unnamed) and not the close, whose own
      // side is known.
      expect(neverIdentifiedRunsRow(db as never)?.detail).toContain('1 run reads "never identified"')
      db.exec(`UPDATE nodes SET metadata_json = json_set(metadata_json, '$.opened_by', 'main') WHERE json_extract(metadata_json,'$.kind')='run-open'`)
      expect(neverIdentifiedRunsRow(db as never)).toBeNull()
      db.exec(`UPDATE nodes SET metadata_json = json_set(metadata_json, '$.opened_by', 'unnamed') WHERE json_extract(metadata_json,'$.kind')='run-open'`)
      runMigrations(db)
      const close = (runRows(db as never) as Array<{ kind: string; closer: string | null }>).find((r) => r.kind === 'run-close')
      expect(close?.closer).toBe('reviewer')
    } finally { db.close() }
  })

  it('#14: a deduplicated repeat receipt stamped earlier does not hide the creating receipt', () => {
    const { path } = copyOf('runs-1-named-1')
    const raw = new DatabaseSync(path)
    try {
      const open = raw.prepare("SELECT node_id FROM nodes WHERE json_extract(metadata_json,'$.kind')='run-open'").get() as { node_id: string }
      const echo = (raw.prepare("SELECT * FROM nodes WHERE json_extract(metadata_json,'$.tool_name') LIKE '%treecontext_insert'").all() as Array<Record<string, unknown>>)
        .find((e) => decodeContent(e['content'] as Uint8Array).includes(open.node_id))!
      const body = decodeContent(echo['content'] as Uint8Array)
      const dup = body.replace('"deduplicated": false', '"deduplicated": true').replace('"opened": true', '"opened": false')
      expect(dup).not.toBe(body)
      const cols = Object.keys(echo)
      const out = { ...echo, node_id: 'repeat-receipt', content: encodeContent(dup), fingerprint: contentFingerprint(dup), created_at: (echo['created_at'] as number) - 0.010 }
      raw.prepare(`INSERT INTO nodes (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => (out as Record<string, unknown>)[c] as never))
    } finally { raw.close() }
    const db = openNodeSqlite(path)
    try {
      runMigrations(db)
      expect((runRows(db as never) as Array<{ src: string }>).map((r) => r.src)).toEqual(['records', 'records'])
    } finally { db.close() }
  })

  describe('#14: which creating receipt names the opener', () => {
    /** The open's creating receipt, and a copy of it as another receipt of the same call. */
    const withReceipts = (path: string, edit: (echo: Record<string, unknown>, copy: (id: string, at: number, text: string, meta?: Record<string, unknown>) => void, move: (at: number) => void) => void): void => {
      const raw = new DatabaseSync(path)
      try {
        const open = raw.prepare("SELECT node_id FROM nodes WHERE json_extract(metadata_json,'$.kind')='run-open'").get() as { node_id: string }
        const echo = (raw.prepare("SELECT * FROM nodes WHERE json_extract(metadata_json,'$.tool_name') LIKE '%treecontext_insert'").all() as Array<Record<string, unknown>>)
          .find((e) => decodeContent(e['content'] as Uint8Array).includes(open.node_id))!
        const cols = Object.keys(echo)
        const copy = (id: string, at: number, text: string, meta: Record<string, unknown> = {}): void => {
          const row = { ...echo, node_id: id, content: encodeContent(text), fingerprint: contentFingerprint(text), created_at: at,
            metadata_json: JSON.stringify({ ...JSON.parse(String(echo['metadata_json'])), ...meta }) }
          raw.prepare(`INSERT INTO nodes (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c as keyof typeof row] as never))
        }
        edit(echo, copy, (at) => raw.prepare('UPDATE nodes SET created_at = ? WHERE node_id = ?').run(at, echo['node_id'] as never))
      } finally { raw.close() }
    }
    const openSrc = (path: string): unknown => {
      const db = openNodeSqlite(path)
      try { runMigrations(db); return (runRows(db as never) as Array<{ kind: string; src: string }>).find((r) => r.kind === 'run-open')?.src } finally { db.close() }
    }

    it('names the opener from the receipt inside the window when an earlier one lies outside it', () => {
      const { path } = copyOf('runs-1-named-1')
      withReceipts(path, (echo, copy) => copy('early-receipt', (echo['created_at'] as number) - 3600, decodeContent(echo['content'] as Uint8Array) + ' '))
      expect(openSrc(path)).toBe('records')
    })

    it('names no one when the only creating receipt lies outside the window', () => {
      const { path } = copyOf('runs-1-named-1')
      withReceipts(path, (echo, _copy, move) => move((echo['created_at'] as number) + 3600))
      expect(openSrc(path)).toBe('never-identified')
    })

    it('names no one when two creating receipts inside the window name different callers', () => {
      const { path } = copyOf('runs-1-named-1')
      withReceipts(path, (echo, copy) => copy('other-caller-receipt', (echo['created_at'] as number) + 0.01, decodeContent(echo['content'] as Uint8Array) + ' ',
        { _writer_src: 'hook', _writer_agent_id: 'agent-x', _writer: 'agent:reviewer' }))
      expect(openSrc(path)).toBe('never-identified')
    })
  })

  it('#60: runs of one name in two namespaces are two runs, in the report and in the doctor', () => {
    const { path } = copyOf('runs-1-named-1')
    const raw = new DatabaseSync(path)
    raw.exec(`INSERT INTO trees(namespace, ensemble_index, created_at) VALUES ('other', 0, 1)`)
    // The same run opened in another namespace: no echo names it.
    raw.exec(`INSERT INTO nodes(node_id,tree_id,session_key,created_at,updated_at,content,fingerprint,metadata_json,dedup_class)
      SELECT 'other-open',(SELECT tree_id FROM trees WHERE namespace='other'),session_key,created_at,updated_at,content,'fp-other-open',metadata_json,dedup_class
      FROM nodes WHERE json_extract(metadata_json,'$.kind')='run-open'`)
    const copy = raw.prepare("SELECT rowid AS rid, content, metadata_json, index_col, index_len, preview_len FROM nodes WHERE node_id='other-open'").get() as
      { rid: number; content: Uint8Array; metadata_json: string; index_col: number | null; index_len: number | null; preview_len: number | null }
    raw.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`).run(copy.rid,
      ...ftsColumnValues(columnForIndex(copy.index_col), indexTextFor(decodeContent(copy.content), applyLiftedBoundaries(JSON.parse(copy.metadata_json), copy.index_len, copy.preview_len))) as [never, never, never, never])
    raw.close()
    const db = openNodeSqlite(path)
    try {
      expect(neverIdentifiedRunsRow(db as never)?.detail).toContain('2 runs read "never identified"')
      runMigrations(db)
      expect(report(db)).toMatchObject({ runs: 2, named: 1, unsettled: 1 })
      expect(neverIdentifiedRunsRow(db as never)?.detail).toContain('1 run reads "never identified"')
    } finally { db.close() }
  })
})

describe('migration 049: guessed notes leave the curated slot where the first 045 left them', () => {
  it('#13: a store at 48 holding a guessed note in the curated class is reclassified once; later notes are no longer folded into it', async () => {
    const { path } = copyOf('runs-0')
    let store = await FlatStore.open({ database: openNodeSqlite(path) })
    const guessed = await store.insert('same text', { createdAt: 100, metadata: { _cc_session_id: 'S1', _writer_src: 'ambiguous' } })
    const healed = await store.insert('healed text', { createdAt: 101, metadata: { _cc_session_id: 'S1', _writer: 'main', _writer_src: 'echo' } })
    await store.close()
    // Input: a store this build wrote, set by hand to schema 48 with the guessed note in the curated class (a real store of the intermediate build cannot be had).
    const raw = new DatabaseSync(path)
    raw.exec("UPDATE nodes SET dedup_class='curated' WHERE content IN ('same text','healed text')")
    raw.exec('PRAGMA user_version = 48')
    raw.close()
    store = await FlatStore.open({ database: openNodeSqlite(path) })
    try {
      const db = store.store.database
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 51 })
      expect(db.prepare('SELECT node_id, dedup_class FROM nodes WHERE content IN (?, ?) ORDER BY content').all('same text', 'healed text'))
        .toEqual([{ node_id: healed.nodeId, dedup_class: 'curated' }, { node_id: guessed.nodeId, dedup_class: 'curated_guessed' }])
      const later = await store.insert('same text', { createdAt: 5000, metadata: { _cc_session_id: 'S2', _writer: 'main', _writer_src: 'self' } })
      expect(later.deduplicated).not.toBe(true)
    } finally { await store.close() }
    // Idempotent: a further open changes nothing.
    const again = openNodeSqlite(path)
    try {
      runMigrations(again)
      expect(again.prepare("SELECT count(*) AS n FROM nodes WHERE dedup_class='curated_guessed'").get()).toEqual({ n: 1 })
    } finally { again.close() }
  })
})

describe('migration 049 run directly', () => {
  it('is idempotent: its up, run twice on a store, leaves the second run nothing to change', async () => {
    const { path } = copyOf('runs-0')
    const store = await FlatStore.open({ database: openNodeSqlite(path) })
    await store.insert('same text', { createdAt: 100, metadata: { _cc_session_id: 'S1', _writer_src: 'ambiguous' } })
    const db = store.store.database
    db.exec("UPDATE nodes SET dedup_class='curated' WHERE content='same text'")
    const m049 = (await import('../src/persistence/migrations/049_guessed_curated_reclass.js')).default
    const classes = (): unknown => db.prepare("SELECT node_id, dedup_class FROM nodes WHERE content = 'same text'").all()
    m049.up(db)
    const once = classes()
    expect(once).toEqual([expect.objectContaining({ dedup_class: 'curated_guessed' })])
    expect(() => m049.up(db)).not.toThrow()
    expect(classes()).toEqual(once)
    await store.close()
  })
})

describe('the first open prints the upgrade line, whoever migrates (#61)', () => {
  it('runMigrations on a bare handle (the serve command\'s own call) says what the pass did, once', () => {
    const { path } = copyOf('runs-7-named-5')
    const said: string[] = []
    const db = openNodeSqlite(path)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      runMigrations(db)
    } finally {
      const lines = spy.mock.calls.map((c) => c.join(' '))
      spy.mockRestore()
      db.close()
      said.push(...lines)
    }
    expect(said.join('\n').match(/an earlier version recorded with no name/g)).toHaveLength(1)
    const check = new DatabaseSync(path, { readOnly: true })
    try {
      // The persisted notice for the session hook stays.
      expect(report(check)).toMatchObject({ named: 5, unsettled: 2 })
    } finally { check.close() }
  })

  it('treecontext serve prints it on the first start after the upgrade', () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-run-by-serve-'))
    dirs.push(home)
    const path = join(home, '.treecontext', 'stores', 'review', 'treecontext.db')
    mkdirSync(dirname(path), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), path)
    const result = spawnNodeTs(CLI_TS, ['serve', '--store', 'review'], { home })
    expect(result.status, result.out).toBe(0)
    expect(result.out).toMatch(/5 runs an earlier version recorded with no name .* were named from the journal's own records, and 2 were not/)
  })
})

describe('the once-only notice is claimed once (#59)', () => {
  const store = (): { db: DatabaseSync; path: string } => {
    const home = mkdtempSync(join(tmpdir(), 'tc-run-by-notice-'))
    dirs.push(home)
    const path = join(home, 'n.db')
    const db = new DatabaseSync(path)
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    return { db, path }
  }
  const notice = JSON.stringify({ runs: 2, named: 1, unsettled: 1, at: 1 })
  const keys = (db: DatabaseSync): string[] => (db.prepare('SELECT key FROM store_config ORDER BY key').all() as Array<{ key: string }>).map((r) => r.key)
  // Two synchronous connections cannot be interleaved between a read and a
  // delete, so these check the results (one winner, an empty store), which a
  // select-then-delete claim also meets when run in turn; the claim being one
  // statement is the implementation's, held by its comment.

  it('two handles on one store both take the global notice: one gets it, the store ends empty', () => {
    const { db, path } = store()
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run(RUN_BY_PASS_REPORT_KEY, notice)
    const other = new DatabaseSync(path)
    try {
      const got = [takeRunByPassReport(db as never), takeRunByPassReport(other as never)]
      expect(got.filter((r) => r !== null)).toEqual([{ runs: 2, named: 1, unsettled: 1, at: 1 }])
      expect(keys(db)).toEqual([])
    } finally { other.close(); db.close() }
  })

  it('two handles on one store both take the notice kept for a session: one gets it, the store ends empty', () => {
    const { db, path } = store()
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run(runByPassReportKeyOf('S1'), notice)
    const other = new DatabaseSync(path)
    try {
      const got = [takeRunByPassReportOf(db as never, ['S1']), takeRunByPassReportOf(other as never, ['S1'])]
      expect(got.filter((r) => r !== null)).toHaveLength(1)
      expect(keys(db)).toEqual([])
    } finally { other.close(); db.close() }
  })

  it('moving or releasing the notice is one transaction: a failed write leaves it where it was', () => {
    const { db } = store()
    const failing = {
      exec: (sql: string) => db.exec(sql),
      prepare: (sql: string) => (sql.startsWith('INSERT') ? { get: () => { throw new Error('disk') }, run: () => { throw new Error('disk') } } : db.prepare(sql)),
    }
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run(runByPassReportKeyOf('S1'), notice)
    expect(() => keepRunByPassReportFor(failing as never, 'S2', ['S1'])).toThrow('disk')
    expect(keys(db)).toEqual([runByPassReportKeyOf('S1')])
    // A release that fails to hand the notice on keeps it for its session.
    expect(releaseRunByPassReportOf(failing as never, 'S1')).toBe(false)
    expect(keys(db)).toEqual([runByPassReportKeyOf('S1')])
    expect(keepRunByPassReportFor(db as never, 'S2', ['S1'])).toBe(true)
    expect(keys(db)).toEqual([runByPassReportKeyOf('S2')])
    expect(releaseRunByPassReportOf(db as never, 'S2')).toBe(true)
    expect(keys(db)).toEqual([RUN_BY_PASS_REPORT_KEY])
    db.close()
  })
})
