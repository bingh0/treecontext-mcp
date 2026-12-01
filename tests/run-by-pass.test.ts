/**
 * The upgrade's pass over runs an earlier build recorded as "unnamed"
 * (migration 44, persistence/run-by-names.ts; D541, D548), on a store the
 * published 0.1.0-beta.4 wrote (tests/fixtures/installs/0.1.0-beta.4/
 * unnamed-runs, recorded by that build's own library, insert tool and
 * hooks):
 *  - the backup is taken before anything changes: a process killed inside
 *    the pass, after it settled a row, leaves the backup holding every run
 *    as the earlier build wrote it and the store untouched (the ladder's
 *    transaction undone whole);
 *  - the next open does the pass whole, once, keeping that backup as it
 *    lay, and says what it did once;
 *  - a run's evidence is the echo of its call read with the registry: the
 *    published build's own SessionStart registered the settled sessions
 *    after their calls, never before.
 * And this build's own doors write no "unnamed" (D516).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { spawnNodeTs, spawnNodeTsAsync } from './helpers/cli-spawn.js'
import { KILLED_STATUS, OPENER_KILL_MARK } from './helpers/opener-killed.js'
import { lockStore, killAndReap } from './journal/run-world.js'
import { readPendingLines } from '../src/persistence/held-events.js'
import { composeUnnamedStore } from './helpers/compose-unnamed-store.js'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { writerOf } from '../src/references.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { neverIdentifiedRunsRow, runByPassLine } from '../src/persistence/run-by-names.js'
import { actOnSessionEnd } from '../src/session-ends.js'
import { DoorReplayer } from '../src/hooks/door-replay.js'
import { passNoticeOf, PASS_NOTICE_TAKE_MS } from '../src/hooks/user-prompt-submit.js'
import { DOOR_EVENT_KIND } from '../src/persistence/held-events.js'
import { TS_ROOT } from './journal/proc.js'
import { MOMENT_SLACK_S } from './helpers/platform.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { BY_NEVER_IDENTIFIED, BY_RECORDS, WHY_LIBRARY_NAMED_NO_ONE, WHY_IMPORTED_UNNAMED, WHY_OLDER_SERVER_UNNAMED, WHY_SESSION_ENDED, runByWordingOf } from '../src/run-by.js'

const FIXTURES = join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs')
const OPENER = join(TS_ROOT, 'tests', 'helpers', 'store-opener.ts')
const HOOK_CLOCK = new URL('./helpers/hook-clock.mjs', import.meta.url).href
const dirs: string[] = []
const worldDefers: Array<() => unknown> = []
afterEach(async () => {
  for (const f of worldDefers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function copyOf(fixture: string): { home: string; db: string } {
  const home = mkdtempSync(join(tmpdir(), 'tc-run-by-pass-'))
  dirs.push(home)
  const db = join(home, 'treecontext.db')
  copyFileSync(join(FIXTURES, fixture, 'treecontext.db'), db)
  return { home, db }
}

const rows = (db: string): Array<{ run: string; by: string | null; src: string | null; content: string }> => {
  const raw = new DatabaseSync(db, { readOnly: true })
  try {
    return raw.prepare(`SELECT json_extract(metadata_json, '$.run') AS run,
        COALESCE(json_extract(metadata_json, '$.opened_by'), json_extract(metadata_json, '$.closed_by')) AS by,
        json_extract(metadata_json, '$._by_src') AS src, CAST(content AS TEXT) AS content
      FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') ORDER BY created_at, rowid`).all() as never
  } finally { raw.close() }
}
const version = (db: string): number => {
  const raw = new DatabaseSync(db, { readOnly: true })
  try { return (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version } finally { raw.close() }
}
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
const passLines = (stderr: string): string[] => stderr.split('\n').filter((l) => l.includes('an earlier version recorded with no name'))

describe('the upgrade\'s pass over runs recorded "unnamed" (D541, D548)', () => {
  it('a kill inside the pass leaves the backup as the earlier build wrote it and the store untouched; the next open does it whole, once', () => {
    const { home, db } = copyOf('runs-7-named-5')
    const before = rows(db)
    expect(before.filter((r) => r.by === 'unnamed')).toHaveLength(14)
    const killed = spawnNodeTs(OPENER, [db, '--die-in-run-by-pass'], { home })
    expect(killed.stderr).toContain(OPENER_KILL_MARK)
    expect(killed.status, killed.stderr).toBe(KILLED_STATUS)
    const backup = `${db}.pre-migration-v37.bak`
    expect(existsSync(backup)).toBe(true)
    expect(rows(backup)).toEqual(before)
    // Undone whole: the store is at the earlier build's schema, every row as it was.
    expect(version(db)).toBe(37)
    expect(rows(db)).toEqual(before)
    const bak = sha(backup)

    const t0 = Date.now()
    const first = spawnNodeTs(OPENER, [db], { home })
    const ms = Date.now() - t0
    expect(first.status, first.stderr).toBe(0)
    expect(passLines(first.stderr)).toHaveLength(1)
    expect(version(db)).toBe(54)
    const after = rows(db)
    expect(after.filter((r) => r.src === BY_RECORDS).map((r) => r.by)).toEqual(Array(10).fill('main'))
    expect(after.filter((r) => r.src === BY_NEVER_IDENTIFIED).map((r) => r.by)).toEqual([null, null, null, null])
    expect(after.some((r) => r.content.includes('unnamed'))).toBe(false)
    // The backup the killed open took is kept as it lay, never overwritten.
    expect(sha(backup)).toBe(bak)
    const second = spawnNodeTs(OPENER, [db], { home })
    expect(passLines(second.stderr)).toEqual([])
    expect(rows(db)).toEqual(after)
    // The whole open, the ladder from 37 and the pass, in one process's life.
    expect(ms).toBeLessThan(30_000)
  })

  it('this build\'s library names no one "unnamed": a run opened with no one named is never identified, with why', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-run-by-lib-'))
    dirs.push(home)
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(home, 'treecontext.db'))), ownsDatabase: true })
    try {
      const o = await s.openRun({ run: 'r1' })
      const c = await s.closeRun({ run: 'r1', reason: 'done' })
      expect([o.by, c.by]).toEqual([null, null])
      const read = s.runBy('r1')
      expect(read).toEqual({
        opened_by: { state: 'never identified', reads: 'never identified', why: WHY_LIBRARY_NAMED_NO_ONE },
        closed_by: { state: 'never identified', reads: 'never identified', why: WHY_LIBRARY_NAMED_NO_ONE },
      })
    } finally { await s.close() }
    expect(rows(join(home, 'treecontext.db')).map((r) => [r.by, r.src, r.content])).toEqual([[null, BY_NEVER_IDENTIFIED, 'run r1 opened'], [null, BY_NEVER_IDENTIFIED, 'run r1 closed: done']])
  })

  it('the wording of each state', () => {
    expect(runByWordingOf({ opened_by: 'main' }, 'open')).toEqual({ state: 'named', reads: 'main', by: 'main' })
    expect(runByWordingOf({ _by_src: 'pending' }, 'open')).toEqual({ state: 'not yet known', reads: 'not yet known' })
    // D541: the word is never a name.
    expect(runByWordingOf({ opened_by: 'unnamed' }, 'open')).toEqual({ state: 'never identified', reads: 'never identified', why: WHY_OLDER_SERVER_UNNAMED })
    expect(runByWordingOf({ opened_by: 'unnamed', _handoff_file: 'h.json' }, 'open')).toEqual({ state: 'never identified', reads: 'never identified', why: WHY_IMPORTED_UNNAMED })
    expect(runByWordingOf({ _by_src: 'never-identified', _by_why: 'x' }, 'close')).toEqual({ state: 'never identified', reads: 'never identified', why: 'x' })
    expect(runByWordingOf({ closed_via: 'workflow-finished', reason: 'the workflow finished' }, 'close'))
      .toEqual({ state: 'no agent named', reads: 'closed by the workflow finishing, with no agent named' })
  })
})

// ── The review's cases (unit 8 fixes) ──────────────────────────────────

const decoded = (db: string): Array<{ id: string; run: string; kind: string; by: string | null; src: string | null; why: string | null; writer: string | null; wsrc: string | null; key: string | null; content: string; raw: Uint8Array | string }> => {
  const raw = new DatabaseSync(db, { readOnly: true })
  try {
    return (raw.prepare(`SELECT node_id AS id, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.kind') AS kind,
        COALESCE(json_extract(metadata_json, '$.opened_by'), json_extract(metadata_json, '$.closed_by')) AS by,
        json_extract(metadata_json, '$._by_src') AS src, json_extract(metadata_json, '$._by_why') AS why,
        json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_src') AS wsrc, session_key AS key, content AS raw
      FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') ORDER BY created_at, rowid`).all() as Array<Record<string, unknown>>)
      .map((r) => ({ ...r, content: decodeContent(r['raw'] as never) }) as never)
  } finally { raw.close() }
}
const byRun = (db: string): Record<string, Array<{ by: string | null; src: string | null }>> => {
  const out: Record<string, Array<{ by: string | null; src: string | null }>> = {}
  for (const r of decoded(db)) (out[r.run] ??= []).push({ by: r.by, src: r.src })
  return out
}
const open1 = (home: string, db: string): string => {
  const r = spawnNodeTs(OPENER, [db], { home })
  expect(r.status, r.stderr).toBe(0)
  return r.stderr
}

describe('the pass over the other shapes 0.1.0-beta.4 left (runs-mixed)', () => {
  it('names a row by the echo heal\'s own rule, and only on a record: a subagent\'s echo names the subagent, an --agent session\'s its type, a registration with no echo nobody; an imported row is the file\'s', () => {
    const { home, db } = copyOf('runs-mixed')
    const before = decoded(db)
    // The compressed row is stored compressed (flag 0x01), as the published build kept it.
    expect(before.filter((r) => typeof r.raw !== 'string' && (r.raw as Uint8Array)[0] === 1).map((r) => r.run)).toEqual(['r5'])
    open1(home, db)
    expect(byRun(db)).toEqual({
      r1: [{ by: 'main', src: BY_RECORDS }, { by: 'main', src: BY_RECORDS }],
      r2: [{ by: null, src: BY_NEVER_IDENTIFIED }, { by: null, src: BY_NEVER_IDENTIFIED }],
      r3: [{ by: 'reviewer', src: BY_RECORDS }, { by: 'reviewer', src: BY_RECORDS }],
      r4: [{ by: 'planner', src: BY_RECORDS }, { by: 'planner', src: BY_RECORDS }],
      r5: [{ by: 'main', src: BY_RECORDS }, { by: 'main', src: BY_RECORDS }],
      // Imported: the file's word, left as it came.
      r6: [{ by: 'unnamed', src: null }, { by: 'unnamed', src: null }],
    })
    const after = decoded(db)
    const r5 = after.find((r) => r.run === 'r5' && r.kind === 'run-open')!
    expect(r5.content.startsWith('run r5 opened by main\n\nopening r5: the words an agent left')).toBe(true)
    expect((r5.raw as Uint8Array)[0]).toBe(1)
    // No local row names "unnamed", as opener, closer, writer or line.
    for (const r of after.filter((x) => !String(x.key).startsWith('handoff:'))) {
      expect([r.by, r.writer, r.content.includes('unnamed')], r.run).not.toContain('unnamed')
      expect(r.content.includes('unnamed'), r.run).toBe(false)
    }
  })

  it('the search follows the rewrite: the new name is found and "unnamed" finds only the imported run', async () => {
    const { home, db } = copyOf('runs-mixed')
    open1(home, db)
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(db)), ownsDatabase: true })
    try {
      const hits = await s.query('run r5 opened by main', { topK: 20 })
      const r5 = decoded(db).find((r) => r.run === 'r5' && r.kind === 'run-open')!.id
      expect(hits.map((h) => h.nodeId)).toContain(r5)
      const unnamed = await s.query('unnamed', { topK: 50 })
      const runIds = new Map(decoded(db).map((r) => [r.id, r]))
      expect(unnamed.map((h) => runIds.get(h.nodeId)).filter((r) => r !== undefined).map((r) => r!.run)).toEqual(expect.arrayContaining(['r6']))
      expect(unnamed.map((h) => runIds.get(h.nodeId)).filter((r) => r !== undefined && r.run !== 'r6')).toEqual([])
      // The imported run reads never identified, with why, never as a name.
      expect(s.runBy('r6').opened_by).toEqual({ state: 'never identified', reads: 'never identified', why: WHY_IMPORTED_UNNAMED })
    } finally { await s.close() }
  })

  it('a writer the published echo heal already set names the row when its echo is gone (the echo rows trimmed: composed)', () => {
    const { home, db } = copyOf('runs-mixed')
    const raw = new DatabaseSync(db)
    try { raw.exec("DELETE FROM nodes WHERE json_extract(metadata_json, '$.tool_name') LIKE '%treecontext_insert'") } finally { raw.close() }
    open1(home, db)
    const runs = byRun(db)
    expect(runs['r1']).toEqual([{ by: 'main', src: BY_RECORDS }, { by: 'main', src: BY_RECORDS }])
    // With no echo and no stamp of the heal, nothing names it.
    expect(runs['r5']).toEqual([{ by: null, src: BY_NEVER_IDENTIFIED }, { by: null, src: BY_NEVER_IDENTIFIED }])
  })

  it('with the published heal\'s stamp taken off (composed), the pass reads the caller from the echo as the live heal does: a subagent\'s id names its type, an --agent session\'s type names it', () => {
    const { home, db } = copyOf('runs-mixed')
    const raw = new DatabaseSync(db)
    try {
      raw.exec(`UPDATE nodes SET metadata_json = json_set(json_remove(metadata_json, '$._writer'), '$._writer_src', 'unregistered')
        WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') AND json_extract(metadata_json, '$._writer_src') = 'echo'`)
    } finally { raw.close() }
    open1(home, db)
    const runs = byRun(db)
    expect([runs['r1'], runs['r3'], runs['r4']]).toEqual([
      [{ by: 'main', src: BY_RECORDS }, { by: 'main', src: BY_RECORDS }],
      [{ by: 'reviewer', src: BY_RECORDS }, { by: 'reviewer', src: BY_RECORDS }],
      [{ by: 'planner', src: BY_RECORDS }, { by: 'planner', src: BY_RECORDS }],
    ])
  })

  it('a library row recorded with the writer "unnamed" keeps its place after the pass: no writer, its door and directory kept, found by lane "main" as before, read as an unknown writer', async () => {
    const { home, db } = copyOf('runs-7-named-5')
    const raw0 = new DatabaseSync(db, { readOnly: true })
    const placeOf = (m: Record<string, unknown>): unknown[] => [m['_door'], m['_cwd'], m['_worktree'] ?? null, m['_branch'] ?? null, m['session_id'] ?? null]
    const before = (raw0.prepare("SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.run') = 'r5' ORDER BY rowid").all() as Array<{ m: string }>).map((r) => JSON.parse(r.m) as Record<string, unknown>)
    raw0.close()
    expect(before.map((m) => [m['_writer'], m['_writer_src']])).toEqual([['unnamed', 'declared'], ['unnamed', 'declared']])
    open1(home, db)
    const raw = new DatabaseSync(db, { readOnly: true })
    const after = (raw.prepare("SELECT node_id AS id, metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.run') = 'r5' ORDER BY rowid").all() as Array<{ id: string; m: string }>)
    raw.close()
    const metas = after.map((r) => JSON.parse(r.m) as Record<string, unknown>)
    expect(metas.map((m) => [m['_writer'] ?? null, m['_writer_src'] ?? null, m['_by_src']])).toEqual([[null, null, BY_NEVER_IDENTIFIED], [null, null, BY_NEVER_IDENTIFIED]])
    // The fields that placed it, as they were.
    expect(metas.map(placeOf)).toEqual(before.map(placeOf))
    // A main checkout's session searches its lane and finds both rows; the
    // reply and the run's handoff name no writer "unnamed".
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(db, w.dbPath!)
    await adoptCaptureStore(w)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    const client = await mcpOver(w as never, { ccSessionId: w.sessionId! })
    const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'run r5 opened', top_k: 20 } }))
    expect((reply as { scope?: { lane?: string } }).scope?.lane).toBe('main')
    const found = JSON.stringify(reply)
    for (const r of after) expect(found, r.id).toContain(r.id)
    const writers = new Set<string>()
    const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'writer' && typeof x === 'string') writers.add(x); else walk(x) } }
    walk(reply)
    expect([...writers].filter((x) => x.includes('unnamed'))).toEqual([])
    const handoff = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: 'r5' } }))
    expect(JSON.stringify(handoff).match(/unnamed/g) ?? []).toEqual([])
    expect(writerOf(metas[0])).toBe('unknown writer')
  })

  it('a hooks-door run row naming an agent the registry does not hold is never given the session\'s own agent (the row composed: no build writes one)', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    await openCaptureWorld(w)
    // Written as the store writes a workflow's open (flat-store.ts), with
    // the facts no build sets together: no name, and an agent's id.
    const st = w.store as unknown as { treeId: number; store: { insertNode(t: number, n: Record<string, unknown>): boolean } }
    const now = Date.now() / 1000
    st.store.insertNode(st.treeId, {
      nodeId: 'hooksdoor0000000000000000000000a', treeId: st.treeId, parentId: null, depth: 0, isLeaf: true,
      content: 'run rH opened at the launch of the workflow (label unknown)', summary: '', createdAt: now, updatedAt: now,
      summaryStale: false, readOnly: false, decayExempt: false, decayRate: undefined, utilityScore: 0.5, sourceLabel: null,
      metadata: {
        kind: 'run-open', run: 'rH', opened_via: 'workflow-launch', _by_src: 'pending', _cc_session_id: w.sessionId!,
        _writer_src: 'unregistered', _writer_agent_id: 'aunregistered01', _door: 'hooks', _identity: 'hook',
      },
    })
    // The session is identified: its own agent is registered.
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'resume' })
    expect(w.store!.runBy('rH').opened_by).toEqual({ state: 'not yet known', reads: 'not yet known' })
  })

  it('a row an older server writes after the pass reads never identified, and the doctor counts it (the row is the published build\'s, copied in: composed)', async () => {
    const { home, db } = copyOf('runs-1-named-0')
    const raw0 = new DatabaseSync(db, { readOnly: true })
    const old = raw0.prepare("SELECT * FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'").get() as Record<string, unknown>
    raw0.close()
    open1(home, db)
    const raw = new DatabaseSync(db)
    try {
      const cols = Object.keys(old).filter((c) => c !== 'node_id')
      raw.prepare(`INSERT INTO nodes (node_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`)
        .run('b4after00000000000000000000000000', ...cols.map((c) => (c === 'metadata_json' ? String(old[c]).replaceAll('"r1"', '"r9"') : old[c]) as never))
      expect(neverIdentifiedRunsRow(raw as never)?.detail).toContain('2 runs read "never identified"')
      expect(neverIdentifiedRunsRow(raw as never)?.detail).toContain('2 of them were written before 0.1.0-beta.5')
    } finally { raw.close() }
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(db)), ownsDatabase: true })
    try {
      expect(s.runBy('r9').closed_by).toEqual({ state: 'never identified', reads: 'never identified', why: WHY_OLDER_SERVER_UNNAMED })
    } finally { await s.close() }
  })
})

describe('the pass\'s cost and a hook met during it', () => {
  it('a composed store of 800 runs in one session passes in well under the hook\'s budget', () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-run-by-cost-'))
    dirs.push(home)
    const db = join(home, 'treecontext.db')
    composeUnnamedStore(db, 800, 'one')
    const t0 = Date.now()
    open1(home, db)
    const ms = Date.now() - t0
    // Measured about 1 s (open and pass); 44 s before the echoes were read once.
    expect(ms).toBeLessThan(20_000)
    expect(decoded(db).filter((r) => r.src === BY_RECORDS)).toHaveLength(1600)
  }, 60_000)

  /**
   * A store an earlier build wrote (schema 37, the 7-run recording), its
   * write lock held by another process as the upgrade's ladder holds it
   * (store-write-locker.cjs: BEGIN IMMEDIATE, readers left reading), and
   * the main agent's recorded prompt and Bash call (2.1.327
   * workflow-stopped-by-tool) fired through the real hooks at a set moment.
   * `releaseAfterMs`: a killer process ends the lock that long after the
   * hooks start (inside the hooks' 7 s budget), or null: held until the
   * hooks have returned (past it). Then this build opens the store
   * (migration and pass) and the drain runs.
   */
  async function hookAgainstHeldStore(releaseAfterMs: number | null): Promise<{ calls: Array<{ created_at: number }>; prompts: number; gaps: number; pending: number; heldWhole: number; at: number; ms: number }> {
    const w: CaptureWorld & { dbPath?: string } = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    const locker = await lockStore(w as never, 'writes')
    if (releaseAfterMs !== null) {
      const killer = spawn(process.execPath, ['-e', `setTimeout(() => { try { process.kill(${locker.pid!}, 'SIGKILL') } catch {} }, ${releaseAfterMs})`], { stdio: 'ignore' })
      worldDefers.push(() => { try { killer.kill('SIGKILL') } catch { /* gone */ } })
    }
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    const bash = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && e['agent_id'] === undefined)
    const prompt = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit')
    const session = String(events[bash]!['session_id'])
    const at = Math.floor(Date.now() / 1000) - 3600
    const t0 = Date.now()
    // The hook's clock runs here (not TC_HOOK_CLOCK_FROZEN), in both cases:
    // the hook meets a locked store, and it gives up on the lock at a
    // deadline it reads from Date.now. A frozen clock never reaches that
    // deadline, so the hook would wait out any release, however short its
    // budget, and neither case could tell a budget from no budget (D1720).
    // So the moment is asserted with the shared slack (MOMENT_SLACK_S).
    replayRecordedSession(w, events, { lines: (l) => l === prompt || l === bash, env: { NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at) } })
    const ms = Date.now() - t0
    const heldWhole = readPendingLines(w.dbPath!).length
    await killAndReap(locker)
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return {
        calls: raw.prepare("SELECT created_at FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.tool_name') = 'Bash'").all(session) as Array<{ created_at: number }>,
        prompts: (raw.prepare("SELECT count(*) AS n FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.role') = 'user'").get(session) as { n: number }).n,
        gaps: (raw.prepare("SELECT count(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").get() as { n: number }).n,
        pending: readPendingLines(w.dbPath!).length,
        heldWhole, at, ms,
      }
    } finally { raw.close() }
  }

  it('a store released inside the hooks\' budget: the prompt and the call are stored once, at their moment, no gap, nothing held', async () => {
    const r = await hookAgainstHeldStore(2000)
    expect([r.calls.length, r.prompts, r.gaps, r.pending, r.heldWhole]).toEqual([1, 1, 0, 0, 0])
    // The running clock (above): not earlier than the moment given, and
    // within the shared slack after it.
    expect(r.calls[0]!.created_at).toBeGreaterThanOrEqual(r.at)
    expect(r.calls[0]!.created_at).toBeLessThan(r.at + MOMENT_SLACK_S)
  }, 120_000)

  it('a store held past the hooks\' budget (an upgrade\'s long pass): both events wait whole, and after the open and a drain are stored once at their moment, no gap, nothing left pending', async () => {
    const r = await hookAgainstHeldStore(null)
    // Held whole beside the store, not dropped as gaps.
    expect(r.heldWhole).toBe(2)
    expect([r.calls.length, r.prompts, r.gaps, r.pending]).toEqual([1, 1, 0, 0])
    // The running clock (above): not earlier than the moment given, and
    // within the shared slack after it.
    expect(r.calls[0]!.created_at).toBeGreaterThanOrEqual(r.at)
    expect(r.calls[0]!.created_at).toBeLessThan(r.at + MOMENT_SLACK_S)
  }, 120_000)

  it('smoke: a real pass over a composed 5,000-run store with a hook fired during it loses nothing', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    composeUnnamedStore(w.dbPath!, 5000, 'each')
    const events = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
    const bash = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && e['agent_id'] === undefined)
    const session = String(events[bash]!['session_id'])
    const opener = spawnNodeTsAsync(OPENER, [w.dbPath!], { home: w.home! })
    const exited = new Promise<number | null>((resolve) => opener.once('exit', (code) => resolve(code)))
    const backup = `${w.dbPath!}.pre-migration-v37.bak`
    const deadline = Date.now() + 60_000
    while (!existsSync(backup)) { if (Date.now() > deadline) throw new Error('no backup'); await new Promise((r) => setTimeout(r, 20)) }
    replayRecordedSession(w, events, { lines: (l) => l === bash })
    expect(await exited).toBe(0)
    await adoptCaptureStore(w)
    await drainStaging(w)
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const calls = raw.prepare("SELECT count(*) AS n FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.tool_name') = 'Bash'").get(session) as { n: number }
      const gaps = raw.prepare("SELECT count(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").get() as { n: number }
      expect([calls.n, gaps.n, readPendingLines(w.dbPath!).length]).toEqual([1, 0, 0])
    } finally { raw.close() }
  }, 180_000)
})

describe('one rule with the live heal, and a session end settles only its own', () => {
  it('an echo carrying an agent type and no agent id (a session started with --agent) names that type, live as at the pass', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    await openCaptureWorld(w)
    const session = w.sessionId!
    const client = await mcpOver(w as never, { ccSessionId: session })
    const input = { content: 'opening', metadata: { kind: 'run-open', run: 'rA' } }
    const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
    runHook(w, 'post-tool-use', {
      session_id: session, transcript_path: join(w.proj!, 't.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
      tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content, agent_type: 'planner',
    })
    await drainStaging(w)
    expect(w.store!.runBy('rA').opened_by).toEqual({ state: 'named', reads: 'planner', by: 'planner' })
  })

  it('a SessionEnd of one unidentified session leaves another\'s rows not yet known', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    await openCaptureWorld(w)
    for (const [s, run] of [['cc-aaaaaaaaaaaa', 'rS1'], ['cc-bbbbbbbbbbbb', 'rS2']] as const) {
      const c = await mcpOver(w as never, { ccSessionId: s })
      await c.callTool({ name: 'treecontext_insert', arguments: { content: 'opening', metadata: { kind: 'run-open', run } } })
    }
    const raw = new DatabaseSync(w.dbPath!)
    try { actOnSessionEnd(raw as never, { sessionId: 'cc-bbbbbbbbbbbb', payload: '{"reason":"other"}', receivedAt: Date.now() / 1000 }) } finally { raw.close() }
    expect(w.store!.runBy('rS1').opened_by?.state).toBe('not yet known')
    expect(w.store!.runBy('rS2').opened_by).toEqual({ state: 'never identified', reads: 'never identified', why: WHY_SESSION_ENDED })
  })
})

/**
 * The owner's rulings of 2026-11-20 on the upgrade's window: the one line
 * the next session is told counts every event that waited during the
 * upgrade, an outage's hold of a store below this build's schema among
 * them; and the first session after the upgrade, whose start waited for
 * it, is told of the pass when that start is replayed after the migration
 * (at its next prompt), never a later session instead.
 */
describe('the upgrade\'s window, told (rulings of 2026-11-20)', () => {
  const STOPPED = recordedSession('2.1.327', 'workflow-stopped-by-tool.ndjson')
  const lineOf = (event: string): number => STOPPED.findIndex((e) => e['hook_event_name'] === event && e['agent_id'] === undefined && (event !== 'PostToolUse' || e['tool_name'] === 'Bash'))
  const systemMessageOf = (stdout: string): string => {
    const last = stdout.trim().split('\n').at(-1) ?? ''
    try { return String((JSON.parse(last) as Record<string, unknown>)['systemMessage'] ?? '') } catch { return '' }
  }
  const contextOf = (out: string[]): string => out.map((s) => s.trim()).filter((s) => s !== '').map((s) => {
    try { return String(((JSON.parse(s.split('\n').at(-1)!) as Record<string, Record<string, unknown>>)['hookSpecificOutput'] ?? {})['additionalContext'] ?? '') } catch { return '' }
  }).join('\n')
  const PASS_LINE = /an earlier version recorded with no name|never identified/

  it('events an outage held while the store was below this build\'s schema are counted in the one line the next session is told', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    const locker = await lockStore(w as never, 'writes')
    replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('UserPromptSubmit') || l === lineOf('PostToolUse') })
    // Held by the outage (the write lock past the hooks' budget), on a store at 37.
    expect(readPendingLines(w.dbPath!)).toHaveLength(2)
    await killAndReap(locker)
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    const told = systemMessageOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' }).stdout)
    expect(told).toContain('treecontext: 2 events of 1 session that waited for this version\'s upgrade were replayed in order.')
    // said once
    expect(systemMessageOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'resume' }).stdout)).not.toContain('replayed')
  }, 120_000)

  it('the first session after the upgrade, its start waiting for it, is told of the pass at its next prompt once that start is replayed; a later session is not told', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    // The session starts while the store is still at 37: its start waits
    // for this build's door, and its packet goes out with no pass line (the
    // pass has not run).
    const [start] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('SessionStart') })
    expect(start!.stdout.join('\n')).not.toMatch(PASS_LINE)
    expect(readPendingLines(w.dbPath!).length).toBeGreaterThanOrEqual(1)
    // This build opens the store (migration and pass), and the drain
    // replays the start that waited.
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // The session's next prompt carries the notice, once.
    const [prompt] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('UserPromptSubmit') })
    const lines = contextOf(prompt!.stdout).split('\n').filter((l) => PASS_LINE.test(l))
    expect(lines).toEqual([runByPassLine({ named: 5, unsettled: 2 })])
    const [again] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('UserPromptSubmit') })
    expect(contextOf(again!.stdout)).not.toMatch(PASS_LINE)
    // Another session starting later is told nothing of the pass.
    expect(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' }).stdout).not.toMatch(PASS_LINE)
  }, 120_000)

  /** The fixture store at 37; session A's recorded start, then session B's
   *  /clear of it, both held for the upgrade; then this build opens the
   *  store and drains. B is the world's session. */
  async function clearInTheWindow(w: CaptureWorld): Promise<void> {
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    const [start] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('SessionStart') })
    const a = String(start!.payload['session_id'])
    w.sessionId = `${a}-clear`
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear' })
    const held = readPendingLines(w.dbPath!).map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(held.length, 'both starts waited for the upgrade').toBeGreaterThanOrEqual(2)
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(a).not.toBe(w.sessionId)
  }
  const configKeys = (w: CaptureWorld, like: string): Array<{ key: string; value: string }> => {
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { return raw.prepare('SELECT key, value FROM store_config WHERE key LIKE ? ORDER BY key').all(like) as never } finally { raw.close() }
  }

  it('a /clear inside the upgrade\'s window: the notice follows the chain to the live session, told once at its prompt, and no notice is left kept', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    await clearInTheWindow(w)
    const first = runHook(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', prompt: 'carry on' })
    expect(contextOf([first.stdout]).split('\n').filter((l) => PASS_LINE.test(l))).toEqual([runByPassLine({ named: 5, unsettled: 2 })])
    expect(contextOf([runHook(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', prompt: 'and again' }).stdout])).not.toMatch(PASS_LINE)
    expect(configKeys(w, 'run_by_pass_report%')).toEqual([])
    expect(runHook(w, 'session-start', { session_id: 'a-fresh-session', hook_event_name: 'SessionStart', source: 'startup' }).stdout).not.toMatch(PASS_LINE)
  }, 180_000)

  it('a notice kept for a session that ends untold goes to the next session to start', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    const [start] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('SessionStart') })
    const a = String(start!.payload['session_id'])
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual([`run_by_pass_report:${a}`])
    // A's end, as the client sent it, before A was ever prompted again.
    replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('SessionEnd') })
    await drainStaging(w)
    const next = runHook(w, 'session-start', { session_id: 'the-next-session', hook_event_name: 'SessionStart', source: 'startup' })
    expect(next.stdout).toContain(runByPassLine({ named: 5, unsettled: 2 }).slice(0, 60))
    expect(configKeys(w, 'run_by_pass_report%')).toEqual([])
  }, 180_000)

  it('a /clear after the window: the new session\'s start is told the notice kept for the session it continues', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    const [start] = replayRecordedSession(w, STOPPED, { lines: (l) => l === lineOf('SessionStart') })
    const a = String(start!.payload['session_id'])
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    await drainStaging(w)
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual([`run_by_pass_report:${a}`])
    // A /clear of A, live now the store is at this build's schema.
    w.sessionId = `${a}-clear`
    const clear = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear' })
    expect(clear.stdout).toContain(runByPassLine({ named: 5, unsettled: 2 }).slice(0, 60))
    expect(configKeys(w, 'run_by_pass_report%')).toEqual([])
  }, 180_000)

  it('taking a kept notice from a store write-locked now waits a bounded share of a just-started hook\'s budget, and the notice stays for a later prompt', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    open1(w.home!, w.dbPath!)
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare("UPDATE store_config SET key = 'run_by_pass_report:s-locked' WHERE key = 'run_by_pass_report'").run() } finally { raw.close() }
    const locker = await lockStore(w as never, 'writes')
    const t0 = Date.now()
    // A hook that started just now has its whole 7 s write budget left.
    expect(await passNoticeOf(w.dbPath!, 's-locked', Date.now())).toBeNull()
    const ms = Date.now() - t0
    expect(ms, `the take waited ${ms} ms`).toBeLessThan(PASS_NOTICE_TAKE_MS + 1500)
    await killAndReap(locker)
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual(['run_by_pass_report:s-locked'])
  }, 60_000)

  it('a compact start composed at the door, replayed, takes no notice (the hook holds a compact start only whole, by an outage: next test)', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual(['run_by_pass_report'])
    const raw = new DatabaseSync(w.dbPath!)
    const replayer = new DoorReplayer(raw, w.dbPath!)
    try {
      const at = Date.now() / 1000
      expect(await replayer.replay({
        kind: DOOR_EVENT_KIND, sessionId: 'compacting', payload: JSON.stringify({ session_id: 'compacting', hook_event_name: 'SessionStart', source: 'compact', cwd: w.proj }),
        receivedAt: at, ledgerId: 'compact-1', door: { hook: 'session-start', shape: 'door', namespace: null, client: 'claude', schema: 37, extra: { source: 'compact', predecessor: null } },
      })).toBe(true)
    } finally { await replayer.close(); raw.close() }
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual(['run_by_pass_report'])
  }, 180_000)

  it('a compact start the hook held whole by an outage takes no notice at its replay (sessionStartWhole): the notice stays for the next session to start', async () => {
    const w: CaptureWorld = { defer: (f) => { worldDefers.push(f) } }
    openCaptureSandbox(w)
    mkdirSync(dirname(w.dbPath!), { recursive: true })
    copyFileSync(join(FIXTURES, 'runs-7-named-5', 'treecontext.db'), w.dbPath!)
    open1(w.home!, w.dbPath!)
    await adoptCaptureStore(w)
    const locker = await lockStore(w as never, 'writes')
    // A session's compaction: the recording's SessionStart with the source a compaction sends.
    const compacting = 'a-session-compacting'
    runHook(w, 'session-start', { ...STOPPED[lineOf('SessionStart')]!, session_id: compacting, cwd: w.proj, source: 'compact' })
    expect(readPendingLines(w.dbPath!).map((l) => JSON.parse(l) as { door?: { hook?: string; shape?: string; extra?: { source?: string } } })
      .filter((e) => e.door?.extra?.source === 'compact').map((e) => [e.door?.hook, e.door?.shape])).toEqual([['session-start', 'whole']])
    await killAndReap(locker)
    await drainStaging(w)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    // A compaction is no new session: the notice is left for the next start.
    expect(configKeys(w, 'run_by_pass_report%').map((r) => r.key)).toEqual(['run_by_pass_report'])
  }, 180_000)
})
