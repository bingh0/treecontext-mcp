/**
 * The census script's classification (scripts/capture-census.ts), on a
 * SYNTHETIC transcript and a SYNTHETIC store built here: neither is a
 * client's or treecontext's own output; they exist to pin how a call is
 * judged. The script's far-side check (a real client, a real store) is
 * `npm run dogfood:census`.
 */
import { afterEach, describe, it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import {
  callsOf, transcriptFiles, parseTranscript, classify, tabulate, renderLost, renderReport, storeViewOf, inputNeedle, inputSectionOf, exitCodeOf, parseArgs, projectsDirName,
  scriptedCallsMissing, INFER_WINDOW_SECS,
} from '../scripts/capture-census.js'
import { DEDUP_WINDOW_SECS } from '../src/persistence/capture-constants.js'

const S = 'synthetic-session'
const T0 = Date.parse('2026-11-09T10:00:00Z') / 1000
const iso = (secs: number): string => new Date((T0 + secs) * 1000).toISOString()
const line = (o: Record<string, unknown>, at: number): string => JSON.stringify({ sessionId: S, timestamp: iso(at), ...o })
const use = (id: string, name: string, input: Record<string, unknown>, at: number, msg = `m_${id}`): string =>
  line({ type: 'assistant', message: { id: msg, content: [{ type: 'tool_use', id, name, input }] } }, at)
const result = (id: string, isError: boolean, at: number): string =>
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' }] } }, at)
const call = (id: string, name: string, input: Record<string, unknown>, at: number, isError = false): string =>
  [use(id, name, input, at), result(id, isError, at + 1)].join('\n')

const TRANSCRIPT = [
  call('t_stored', 'Bash', { command: 'echo stored-call' }, 0),
  call('t_failed', 'Bash', { command: 'ls /synthetic-missing' }, 10, true),
  call('t_staged', 'Read', { file_path: '/synthetic/staged.txt' }, 20),
  call('t_old', 'Grep', { pattern: 'synthetic-old' }, 30),
  call('t_empty', 'mcp__x__status', {}, 40),
  call('t_twin1', 'Bash', { command: 'echo twin' }, 50),
  call('t_twin2', 'Bash', { command: 'echo twin' }, 51),
  call('t_output_only', 'Bash', { command: 'echo only-in-output' }, 70),
  call('t_late', 'Bash', { command: 'echo late-call' }, 80),
  use('t_noresult', 'Bash', { command: 'sleep 99' }, 90),
  line({ type: 'api-request-blob', message: { content: [{ type: 'tool_use', id: 't_blob', name: 'Bash', input: { command: 'x' } }] } }, 0),
  use('t_stored', 'Bash', { command: 'echo stored-call' }, 0),
].join('\n')

function syntheticStore(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec("CREATE TABLE nodes (node_id TEXT PRIMARY KEY, content TEXT NOT NULL, metadata_json TEXT, created_at INTEGER NOT NULL DEFAULT 0, source_label TEXT DEFAULT 'auto-capture')")
  db.exec('CREATE TABLE staging (id INTEGER PRIMARY KEY, session_id TEXT, tool_use_id TEXT, processed INTEGER NOT NULL DEFAULT 0)')
  let n = 0
  const node = (content: string, meta: Record<string, unknown>, at: number): void => {
    db.prepare('INSERT INTO nodes (node_id, content, metadata_json) VALUES (?, ?, ?)')
      .run(`n${++n}`, content, JSON.stringify({ session_id: S, created_at: T0 + at, ...meta }))
  }
  node('Tool: Bash\nInput:\ncommand:\necho stored-call\nOutput:\nstored-call', { tool_name: 'Bash', tool_use_id: 't_stored' }, 1)
  node('Tool: Grep\nInput:\npattern:\nsynthetic-old\nOutput:\nx', { tool_name: 'Grep' }, 31)
  node('Tool: mcp__x__status\nOutput:\n{"ok":true}', { tool_name: 'mcp__x__status' }, 41)
  // one node for two identical calls: the first call's own, no id
  node('Tool: Bash\nInput:\ncommand:\necho twin\nOutput:\ntwin', { tool_name: 'Bash' }, 51)
  // the needle only in an Output section
  node('Tool: Bash\nInput:\ncommand:\necho something-else\nOutput:\necho only-in-output', { tool_name: 'Bash' }, 71)
  // a node for t_late, but far outside the window
  node('Tool: Bash\nInput:\ncommand:\necho late-call\nOutput:\nx', { tool_name: 'Bash' }, 81 + INFER_WINDOW_SECS + 30)
  db.prepare("INSERT INTO staging (session_id, tool_use_id, processed) VALUES (?, 't_staged', 0)").run(S)
  // A note whose metadata names a lost call's id (any caller can write the
  // key): not a captured tool row, so never the call's (constructed).
  db.prepare("INSERT INTO nodes (node_id, content, metadata_json, source_label) VALUES ('note1', 'a note about t_failed', ?, 'manual')")
    .run(JSON.stringify({ session_id: S, created_at: T0 + 2, tool_use_id: 't_failed', tool_name: 'Bash' }))
  return db
}

describe('capture census classification (synthetic transcript and store)', () => {
  const calls = parseTranscript(TRANSCRIPT, 'synthetic.jsonl')
  const statusOf = (db = syntheticStore(), cs = calls): Record<string, string> =>
    Object.fromEntries(classify(cs, storeViewOf(db)).map((r) => [r.call.id, r.status]))

  it('reads calls, outcomes and the session of each line, each call once', () => {
    expect(calls.map((c) => [c.id, c.outcome]).slice(0, 3)).toEqual([['t_stored', 'succeeded'], ['t_failed', 'failed'], ['t_staged', 'succeeded']])
    expect(calls.find((c) => c.id === 't_noresult')!.outcome).toBe('no result')
    expect(calls.filter((c) => c.id === 't_stored')).toHaveLength(1)
    expect(calls.every((c) => c.session === S)).toBe(true)
    const two = parseTranscript([
      JSON.stringify({ type: 'assistant', sessionId: 'a', message: { content: [{ type: 'tool_use', id: 'x1', name: 'Bash', input: {} }] } }),
      JSON.stringify({ type: 'assistant', sessionId: 'b', message: { content: [{ type: 'tool_use', id: 'x2', name: 'Bash', input: {} }] } }),
    ].join('\n'), 'f')
    expect(two.map((c) => c.session)).toEqual(['a', 'b'])
  })

  it('--since drops earlier calls', () => {
    expect(parseTranscript(TRANSCRIPT, 'f', new Date('2026-11-10T00:00:00Z'))).toEqual([])
  })

  it('observes by id; infers one node per call; an empty input matches on tool and time', () => {
    const s = statusOf()
    expect(s['t_stored']).toBe('stored')
    expect(s['t_staged']).toBe('staged')
    expect(s['t_old']).toBe('before-id')
    expect(s['t_empty']).toBe('before-id')
    expect(s['t_failed']).toBe('LOST')
  })

  it('a call journaled twice, a no-result entry and its result entry (D408), is one call, stored: the census counts calls by id and never reads the resolved mark', () => {
    // The census asks only whether a captured tool row carries the call's
    // id (storeViewOf byId); whether the drain marked the earlier entry
    // `resolved_by` is not its question, so the classification is the same
    // with the mark, without it, and with the no-result entry alone.
    const statusWith = (resolvedBy: string | undefined, withResult: boolean): string[] => {
      const db = syntheticStore()
      db.prepare("INSERT INTO nodes (node_id, content, metadata_json) VALUES ('nr', 'Tool: Bash\nInput:\ncommand:\nsleep 99\nResult: none reported.', ?)")
        .run(JSON.stringify({ session_id: S, created_at: T0 + 90, tool_name: 'Bash', tool_use_id: 't_noresult', captured_from: 'no-result', ...(resolvedBy ? { resolved_by: resolvedBy } : {}) }))
      if (withResult) {
        db.prepare("INSERT INTO nodes (node_id, content, metadata_json) VALUES ('res', 'Tool: Bash\nInput:\ncommand:\nsleep 99\nOutput:\n', ?)")
          .run(JSON.stringify({ session_id: S, created_at: T0 + 190, tool_name: 'Bash', tool_use_id: 't_noresult' }))
      }
      const rows = classify(calls, storeViewOf(db)).filter((r) => r.call.id === 't_noresult')
      expect(tabulate(rows)['no result']['stored']).toBe(rows.length)
      return rows.map((r) => r.status)
    }
    expect(statusWith('res', true)).toEqual(['stored'])
    expect(statusWith(undefined, true)).toEqual(['stored'])
    expect(statusWith(undefined, false)).toEqual(['stored'])
  })

  it('two identical calls with one node: the first claims it, the second is deduplicated, never a second claim', () => {
    const s = statusOf()
    expect(s['t_twin1']).toBe('before-id')
    expect(s['t_twin2']).toBe('deduplicated')
  })

  it('a needle that appears only in an Output section does not match', () => {
    expect(statusOf()['t_output_only']).toBe('LOST')
  })

  it('a call with nothing within the window is LOST', () => {
    expect(statusOf()['t_late']).toBe('LOST')
    expect(statusOf()['t_noresult']).toBe('LOST')
  })

  it('a call captured with no id is deduplicated into an identical node that carries another call\'s id, as the store folds it', () => {
    const db = syntheticStore()
    db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.tool_use_id', 't_other') WHERE node_id = 'n4'").run()
    expect(statusOf(db)['t_twin2']).toBe('deduplicated')
  })

  it('a call the drain journals between the view\'s two reads is not LOST', () => {
    const db = syntheticStore()
    const before = statusOf(db)
    expect(before['t_staged']).toBe('staged')
    let drained = false
    const drain = (): void => {
      drained = true
      db.prepare("DELETE FROM staging WHERE tool_use_id = 't_staged'").run()
      db.prepare("INSERT INTO nodes (node_id, content, created_at, source_label, metadata_json) VALUES ('n_drained', 'x', ?, 'auto-capture', ?)")
        .run(T0, JSON.stringify({ session_id: S, tool_name: 'Bash', tool_use_id: 't_staged', created_at: T0 }))
    }
    const live = { location: () => null, prepare: (sql: string) => {
      const st = db.prepare(sql)
      if (drained || !sql.startsWith('SELECT') || !/FROM (staging|nodes)/.test(sql)) return st
      return { all: (...a: string[]) => { const rows = st.all(...a); if (!drained) drain(); return rows } }
    } } as unknown as DatabaseSync
    expect(Object.fromEntries(classify(calls, storeViewOf(live)).map((r) => [r.call.id, r.status]))).toEqual({ ...before, t_staged: 'stored' })
    expect(drained).toBe(true)
  })

  it('a survivor outside the dedup window, or later than the call, does not deduplicate', () => {
    const db = syntheticStore()
    db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.created_at', ?) WHERE node_id = 'n4'").run(T0 + 51 - DEDUP_WINDOW_SECS - 10)
    expect(statusOf(db)['t_twin2']).toBe('LOST')
  })

  it('counts by outcome and status, and says which are observed', () => {
    const rows = classify(calls, storeViewOf(syntheticStore()))
    const t = tabulate(rows)
    expect(t.succeeded).toMatchObject({ stored: 1, staged: 1 })
    expect(t.failed.LOST).toBe(1)
    expect(renderLost(rows)).toContain('Bash t_failed')
  })

  it('exits 0 only when all observed, 1 on LOST, 3 on inferred only', () => {
    const rows = (...s: string[]) => s.map((status) => ({ call: calls[0]!, status })) as Parameters<typeof exitCodeOf>[0]
    expect(exitCodeOf(rows('stored', 'staged'))).toBe(0)
    expect(exitCodeOf(rows('stored', 'before-id'))).toBe(3)
    expect(exitCodeOf(rows('before-id', 'LOST'))).toBe(1)
    expect(exitCodeOf(rows('staged'), false)).toBe(1)
  })

  it("reads a node's Input section only", () => {
    expect(inputSectionOf('Tool: Bash\nInput:\ncommand:\nls\nOutput:\nout')).toBe('command:\nls')
    expect(inputSectionOf('Tool: Bash\nInput:\ncommand:\nls...\nOutput:\nout\n--- FULL ---\nInput:\ncommand:\nls -la\nOutput:\nlong')).toBe('command:\nls -la')
    expect(inputSectionOf('Tool: x\nOutput:\nonly')).toBeNull()
  })

  it('reads the longest string of an input, first line, 80 characters', () => {
    expect(inputNeedle({ a: 'x', b: 'first line\nsecond' })).toBe('first line')
    expect(inputNeedle({ n: 3 })).toBe('')
    expect(inputNeedle({ a: 'y'.repeat(200) })).toHaveLength(80)
  })

  it("checks a live run made the scripted calls, by name, outcome and message", () => {
    const mk = (id: string, name: string, cmd: Record<string, unknown>, outcome: 'succeeded' | 'failed', messageId: string) =>
      ({ id, name, input: cmd, outcome, session: S, at: T0, messageId, file: 'f' })
    const full = [
      mk('1', 'Bash', { command: 'echo census-ok' }, 'succeeded', 'a'), mk('2', 'Bash', { command: 'exit 3 census-fail' }, 'failed', 'b'),
      mk('3', 'Read', { file_path: './no-such-file-census.txt' }, 'failed', 'c'), mk('4', 'Edit', { old_string: 'string-that-is-not-there' }, 'failed', 'd'),
      mk('5', 'Write', { file_path: '/etc/census-denied.txt' }, 'failed', 'e'),
      mk('6', 'Bash', { command: 'echo census-par-a' }, 'succeeded', 'f'), mk('7', 'Bash', { command: 'echo census-par-b' }, 'succeeded', 'f'),
    ]
    expect(scriptedCallsMissing(full)).toEqual([])
    expect(scriptedCallsMissing(full.filter((c) => c.id !== '3'))).toHaveLength(1)
    expect(scriptedCallsMissing(full.map((c) => (c.id === '7' ? { ...c, messageId: 'g' } : c)))).toEqual(['the two parallel calls in one assistant message'])
  })

  it('parses the command line and names the project directory as the client does', () => {
    expect(parseArgs(['--transcript', 'a.jsonl', '--transcript', 'b.jsonl', '--since', '2026-11-09', '--verbose']).verbose).toBe(true)
    expect(() => parseArgs(['--since', 'nope'])).toThrow(/ISO/)
    expect(() => parseArgs(['--probe-event', 'X'])).toThrow(/unknown/)
    expect(projectsDirName('/a/b.c_d')).toBe('-a-b-c-d')
  })
})

// D1874 (the audit of beta.6, subject 2, finding 3). The folder is made here
// in the shape Claude Code gives a session's (2.1.328 on; the same shape
// workflowRunOfTranscriptPath reads), its lines the synthetic ones above. The
// store, its retention, the tombstones and the archives are treecontext's own.
describe('a session with workflow subagents, and calls retention archived', () => {
  const defers: Array<() => unknown> = []
  afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
  const RUN = 'wf_1a2b3c4d-5e6'

  /** `<project>/<session>.jsonl` with an Agent-tool subagent's transcript and two workflow runs' beside it. */
  const sessionFolder = (): { file: string; ids: string[]; sub: string } => {
    const project = mkdtempSync(join(tmpdir(), 'tc-census-folder-'))
    defers.push(() => rmSync(project, { recursive: true, force: true }))
    const file = join(project, `${S}.jsonl`)
    const sub = join(project, S, 'subagents')
    mkdirSync(join(sub, 'workflows', RUN), { recursive: true })
    mkdirSync(join(sub, 'workflows', 'wf_other'), { recursive: true })
    writeFileSync(file, call('c_main', 'Bash', { command: 'echo main' }, 0))
    writeFileSync(join(sub, 'agent-a1.jsonl'), call('c_agent', 'Bash', { command: 'echo agent' }, 10))
    writeFileSync(join(sub, 'agent-a1.meta.json'), '{}')
    writeFileSync(join(sub, 'workflows', RUN, 'agent-b1.jsonl'), call('c_wf1', 'Bash', { command: 'echo wf1' }, 20))
    writeFileSync(join(sub, 'workflows', RUN, 'agent-b2.jsonl'), call('c_wf2', 'Read', { file_path: '/x' }, 30))
    writeFileSync(join(sub, 'workflows', 'wf_other', 'agent-c1.jsonl'), call('c_other', 'Bash', { command: 'echo other' }, 40))
    // The run's results file: no transcript, so nothing in it is a call.
    writeFileSync(join(sub, 'workflows', RUN, 'journal.jsonl'), use('c_journal', 'Bash', { command: 'echo no' }, 50))
    return { file, sub, ids: ['c_main', 'c_agent', 'c_wf1', 'c_wf2', 'c_other'] }
  }

  /** A real store that captured `ids`, each under the run its transcript is of. */
  const storeOf = async (knobs: Partial<Parameters<typeof FlatStore.open>[0]>, calls: ReturnType<typeof callsOf>): Promise<{ store: FlatStore; path: string; archive: string }> => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-census-store-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'treecontext.db')
    const archive = join(dir, 'archive')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000_000, archiveDir: archive, ...knobs })
    defers.push(() => store.close())
    for (const c of calls) {
      await store.insert(`Tool: ${c.name}\nInput:\ncommand:\n${c.id}\nOutput:\nx`, {
        createdAt: c.at!,
        metadata: { source: 'auto-capture', role: 'tool', session_id: c.session, tool_name: c.name, tool_use_id: c.id, ...(c.run ? { _writer_run: c.run } : {}) },
      })
    }
    return { store, path, archive }
  }
  /** Retention keeps one session: a newer one sends every other session into its archive. */
  const archiveAllBut = async (store: FlatStore): Promise<void> => {
    await store.insert('a newer session', { createdAt: T0 + 9_000, metadata: { source: 'auto-capture', role: 'user', session_id: 'newer' } })
    store.retentionSweep()
  }
  const reportOf = (path: string, calls: ReturnType<typeof callsOf>, verbose = false): string => {
    const db = new DatabaseSync(path, { readOnly: true })
    try { return renderReport(classify(calls, storeViewOf(db)), { name: 's' }, verbose) } finally { db.close() }
  }
  const census = (path: string, calls: ReturnType<typeof callsOf>): { status: Record<string, string>; exit: number } => {
    const db = new DatabaseSync(path, { readOnly: true })
    try {
      const rows = classify(calls, storeViewOf(db))
      return { status: Object.fromEntries(rows.map((r) => [r.call.id, r.status])), exit: exitCodeOf(rows) }
    } finally { db.close() }
  }

  it('reads the session\'s transcript, each Agent-tool subagent\'s and each workflow subagent\'s, and no other file', () => {
    const { file, sub, ids } = sessionFolder()
    expect(transcriptFiles(file)).toEqual([
      file, join(sub, 'agent-a1.jsonl'),
      join(sub, 'workflows', RUN, 'agent-b1.jsonl'), join(sub, 'workflows', RUN, 'agent-b2.jsonl'), join(sub, 'workflows', 'wf_other', 'agent-c1.jsonl'),
    ])
    const calls = callsOf(file)
    expect(calls.map((c) => c.id)).toEqual(ids)
    expect(calls.map((c) => c.run)).toEqual([undefined, undefined, RUN, RUN, 'wf_other'])
    // A session with no subagent has no such folder.
    rmSync(sub, { recursive: true })
    expect(transcriptFiles(file)).toEqual([file])
  })

  it('a workflow subagent\'s call the store does not hold is LOST', async () => {
    const calls = callsOf(sessionFolder().file)
    const { path } = await storeOf({}, calls.filter((c) => c.id !== 'c_wf2'))
    expect(census(path, calls)).toEqual({ status: { c_main: 'stored', c_agent: 'stored', c_wf1: 'stored', c_wf2: 'LOST', c_other: 'stored' }, exit: 1 })
  })

  it('the calls of a workflow run retention archived are archived, one the archive does not hold is LOST, and an archive that is gone is said', async () => {
    const calls = callsOf(sessionFolder().file)
    const { store, path, archive } = await storeOf({ maxAutoEntries: 3 }, calls.filter((c) => c.id !== 'c_wf2'))
    store.openWorkflowRun({ sessionId: S, launch: { run: RUN, taskId: 't1', label: null, transcriptDir: null }, at: T0 })
    expect(store.retentionSweep().evicted, 'the run\'s one captured call moved out').toBe(1)
    expect(readdirSync(archive).some((f) => f.includes(RUN))).toBe(true)
    // The tombstone alone never vouches for a call: c_wf2 is of the archived run and in no archive.
    expect(census(path, calls)).toEqual({ status: { c_main: 'stored', c_agent: 'stored', c_wf1: 'archived', c_wf2: 'LOST', c_other: 'stored' }, exit: 1 })
    expect(census(path, calls.filter((c) => c.id !== 'c_wf2')).exit).toBe(0)
    // Nobody can say then: neither archived nor LOST, and never exit 0.
    renameSync(archive, `${archive}-moved`)
    expect(census(path, calls)).toEqual({ status: { c_main: 'stored', c_agent: 'stored', c_wf1: 'archive-gone', c_wf2: 'archive-gone', c_other: 'stored' }, exit: 3 })
  })

  it('the calls of a session retention archived are archived, its workflow subagents\' among them, and one made since is LOST', async () => {
    const calls = callsOf(sessionFolder().file)
    const { store, path } = await storeOf({ maxSessions: 1 }, calls)
    await store.insert('a newer session', { createdAt: T0 + 9_000, metadata: { source: 'auto-capture', role: 'user', session_id: 'newer' } })
    expect(store.retentionSweep().evicted).toBe(calls.length)
    const newer = { ...calls[0]!, id: 'c_newer', session: 'newer', input: { command: 'echo newer' } }
    expect(census(path, [...calls, newer])).toEqual({ status: { c_main: 'archived', c_agent: 'archived', c_wf1: 'archived', c_wf2: 'archived', c_other: 'archived', c_newer: 'LOST' }, exit: 1 })
  })

  it('says apart how many calls were matched by their text and how many may be in an archive that cannot be read', async () => {
    const calls = callsOf(sessionFolder().file)
    const { store, path, archive } = await storeOf({ maxSessions: 1 }, calls)
    await archiveAllBut(store)
    // Two calls of a session the store holds, journaled with no id: matched by their text.
    const old = [1, 2].map((n) => ({ ...calls[0]!, id: `c_old${n}`, session: 'newer', input: { command: `echo old${n}` }, at: T0 + 9_000 + 100 * n }))
    for (const c of old) {
      await store.insert(`Tool: Bash\nInput:\ncommand:\n${String(c.input['command'])}\nOutput:\nx`, {
        createdAt: c.at, metadata: { source: 'auto-capture', role: 'tool', session_id: 'newer', tool_name: 'Bash' },
      })
    }
    const matched = '2 call(s) are INFERRED, unverified: matched by session, tool, time and input text'
    const gone = '5 call(s) may be in an archive that cannot be read'
    expect(reportOf(path, old)).toContain(matched)
    expect(reportOf(path, [...calls, ...old])).not.toContain('cannot be read')
    renameSync(archive, `${archive}-moved`)
    const both = reportOf(path, [...calls, ...old])
    expect(both).toContain(matched)
    expect(both).toContain(gone)
    expect(both).not.toContain('LOST:')
    // Nothing was matched here, and the report does not say that anything was.
    const only = reportOf(path, calls, true)
    expect(only).toContain(gone)
    expect(only).not.toContain('matched by')
    expect(only).toContain('  archive-gone Bash c_main')
  })

  it('a call journaled under a later session is found in that session\'s archive, and is LOST once that archive is gone', async () => {
    const calls = callsOf(sessionFolder().file)
    // The subagent worked on across a /clear: its transcript names the first session, its entries the one after it.
    const { store, path, archive } = await storeOf({ maxSessions: 1 }, calls.map((c) => (c.id === 'c_agent' ? { ...c, session: 'after-clear' } : c)))
    await archiveAllBut(store)
    expect(census(path, calls)).toEqual({ status: { c_main: 'archived', c_agent: 'archived', c_wf1: 'archived', c_wf2: 'archived', c_other: 'archived' }, exit: 0 })
    // Nothing names that archive for this call, so its loss is not told from a real one (--help says which archives count).
    const file = readdirSync(archive).filter((f) => f.includes('after-clear'))
    expect(file).toHaveLength(1)
    rmSync(join(archive, file[0]!))
    expect(census(path, calls)).toEqual({ status: { c_main: 'archived', c_agent: 'LOST', c_wf1: 'archived', c_wf2: 'archived', c_other: 'archived' }, exit: 1 })
  })

  it('an archive that is no longer where its tombstone says is found in the archive folder beside the store', async () => {
    const calls = callsOf(sessionFolder().file)
    const elsewhere = mkdtempSync(join(tmpdir(), 'tc-census-elsewhere-'))
    defers.push(() => rmSync(elsewhere, { recursive: true, force: true }))
    const { store, path, archive } = await storeOf({ maxSessions: 1, archiveDir: elsewhere }, calls)
    await archiveAllBut(store)
    renameSync(elsewhere, archive)
    expect(census(path, calls)).toEqual({ status: { c_main: 'archived', c_agent: 'archived', c_wf1: 'archived', c_wf2: 'archived', c_other: 'archived' }, exit: 0 })
  })

  it('an archived entry that is no captured call does not count as the call whose id it carries', async () => {
    const calls = callsOf(sessionFolder().file)
    const { store, path, archive } = await storeOf({ maxSessions: 1 }, calls.filter((c) => c.id !== 'c_wf2'))
    // An entry with the id and no tool name, as the store's own read of a call has it (D400, D401).
    await store.insert('a note about the call', { createdAt: T0 + 60, metadata: { source: 'auto-capture', role: 'user', session_id: S, tool_use_id: 'c_wf2' } })
    await archiveAllBut(store)
    expect(readdirSync(archive).some((f) => readFileSync(join(archive, f), 'utf8').includes('a note about the call')), 'the note was archived').toBe(true)
    expect(census(path, calls)).toEqual({ status: { c_main: 'archived', c_agent: 'archived', c_wf1: 'archived', c_wf2: 'LOST', c_other: 'archived' }, exit: 1 })
  })

  it('an archived call journaled with no id is matched by its text, as one the store holds is', async () => {
    const [main] = callsOf(sessionFolder().file)
    const { store, path } = await storeOf({ maxSessions: 1 }, [])
    await store.insert('Tool: Bash\nInput:\ncommand:\necho main\nOutput:\nx', {
      createdAt: main!.at!, metadata: { source: 'auto-capture', role: 'tool', session_id: S, tool_name: 'Bash' },
    })
    await archiveAllBut(store)
    expect(census(path, [main!])).toEqual({ status: { c_main: 'before-id' }, exit: 3 })
  })
})
