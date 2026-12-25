/**
 * Migration 056 (D1823 to D1825, the owner's ruling of 2026-12-02, closing
 * D1668's column item): on first open this build moves, in a store an
 * earlier release wrote, (a) each captured prompt that is wholly Claude
 * Code's delivery to the tool column, (b) each subagent's summary to the
 * assistant column, (c) each of the store's own notices to the tool column.
 * No content byte, metadata or boundary changes, no row is removed, no kind
 * is stamped, and a second run moves nothing.
 *
 * The first case is written by the real doors: two recordings of Claude
 * Code 2.1.332 replayed through the commands install writes (a workflow
 * with its launch, its subagent's stop and its result's notification; an
 * Agent-tool subagent whose report arrives as a prompt) and drained by the
 * production drain. The second case is rows by shape, for what must stay.
 * In both the store is then put back as a release before the move indexed
 * it (standins.ts indexedAsBeforeTheColumnMove) and opened by this build,
 * and every row and posting is read straight from SQLite. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { rmTree } from '../helpers/fs.js'
import { ftsVocab } from '../helpers/echo-capture.js'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../journal/capture-harness.js'
import { recordedSession, replayRecordedSession, indexedAsBeforeTheColumnMove } from '../journal/standins.js'
import { openNodeSqlite, pragmaValue } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { moveDeliveriesSummariesAndNotices } from '../../src/persistence/migrations/056_delivery_and_notice_columns.js'
import { decodeContent } from '../../src/persistence/content-codec.js'
import { FTS_COLUMNS, type FtsColumn } from '../../src/persistence/fts-columns.js'
import { RECOVERY_SNAPSHOT_SOURCE } from '../../src/persistence/recovery-snapshot.js'
import { CAPTURE_GAP_SOURCE } from '../../src/persistence/capture-marks.js'

type Raw = { rowid: number; node_id: string; content: Buffer | string; metadata_json: string; index_len: number | null; preview_len: number | null; index_col: number | null; source_label: string | null }

const dirs: string[] = []
const defers: Array<() => unknown> = []
afterEach(async () => {
  for (const f of defers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmTree(d)
})
const pathOf = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-m056-')); dirs.push(d); return join(d, 's.db') }
const open = (path: string): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
const rowsOf = (path: string): Raw[] => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare('SELECT rowid, node_id, content, metadata_json, index_len, preview_len, index_col, source_label FROM nodes ORDER BY rowid').all() as unknown as Raw[] } finally { db.close() }
}
const metaOf = (r: Raw): Record<string, unknown> => JSON.parse(r.metadata_json) as Record<string, unknown>
const textOf = (r: Raw): string => decodeContent(r.content as never)
const colOf = (r: Raw): FtsColumn => FTS_COLUMNS[r.index_col ?? 0]!
const versionOf = (path: string): unknown => { const db = new DatabaseSync(path, { readOnly: true }); try { return pragmaValue(db, 'user_version') } finally { db.close() } }
/** Everything of a row but where it is indexed. */
const bodyOf = (r: Raw): unknown => ({ id: r.node_id, content: Buffer.from(r.content as Buffer).toString('base64'), meta: r.metadata_json, index_len: r.index_len, preview_len: r.preview_len, source: r.source_label })

/** The columns of the index that hold any posting of each row (fts5vocab
 *  'instance': one line per word of a row, with its column): what the index
 *  holds of a row, whichever words it has. */
function columnsHolding(path: string): Map<number, FtsColumn[]> {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec("CREATE VIRTUAL TABLE temp.m056_vocab USING fts5vocab(main, 'nodes_fts', 'instance')")
    const out = new Map<number, FtsColumn[]>()
    for (const r of db.prepare('SELECT DISTINCT doc, col FROM temp.m056_vocab ORDER BY doc, col').all() as Array<{ doc: number; col: FtsColumn }>) {
      out.set(r.doc, [...(out.get(r.doc) ?? []), r.col])
    }
    return out
  } finally { db.close() }
}

/** The rowids a MATCH of `word` restricted to one column returns. */
function matchIn(path: string, col: FtsColumn, word: string): number[] {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return (db.prepare('SELECT rowid FROM nodes_fts WHERE nodes_fts MATCH ? ORDER BY rowid').all(`${col} : "${word.replace(/"/g, '""')}"`) as Array<{ rowid: number }>).map((r) => r.rowid)
  } finally { db.close() }
}

/** What the index's own totals record says (FTS5's structure: `%_data` id 1
 *  holds the number of rows, then the number of words of each column, as
 *  varints) beside what the index holds. Ranking averages over it, and a
 *  move that forgets to take the old words out shows here alone: the new
 *  posting of the same row hides the old one from every MATCH. */
function expectTotalsTrue(path: string): void {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const block = (db.prepare('SELECT block FROM nodes_fts_data WHERE id = 1').get() as { block: Uint8Array }).block
    const said: number[] = []
    for (let i = 0, v = 0; i < block.length; i++) { v = v * 128 + (block[i]! & 0x7f); if (block[i]! < 0x80) { said.push(v); v = 0 } }
    db.exec("CREATE VIRTUAL TABLE temp.m056_totals USING fts5vocab(main, 'nodes_fts', 'instance')")
    const held = new Map((db.prepare('SELECT col, COUNT(*) AS n FROM temp.m056_totals GROUP BY col').all() as Array<{ col: FtsColumn; n: number }>).map((r) => [r.col, r.n]))
    const { rows } = db.prepare('SELECT COUNT(*) AS rows FROM nodes').get() as { rows: number }
    expect(said, 'the rows and the words of each column, as the ranking averages over them').toEqual([rows, ...FTS_COLUMNS.map((c) => held.get(c) ?? 0)])
  } finally { db.close() }
}

/** A word of the row's own text the index holds (its first of five letters or more). */
const wordOf = (r: Raw): string => /[A-Za-z]{5,}/.exec(textOf(r))![0]

/** Per moved row (attack F8 of the design): a MATCH on its old column no
 *  longer returns it, a MATCH on the new one does, and the index holds its
 *  words in the new column alone. */
function expectMoved(path: string, before: Raw, after: Raw, from: FtsColumn, to: FtsColumn, holding: Map<number, FtsColumn[]>, what: string): void {
  expect(colOf(before), `${what}: where the earlier release indexed it`).toBe(from)
  expect(colOf(after), `${what}: where this build moved it`).toBe(to)
  expect(bodyOf(after), `${what}: nothing of the row but its column changed`).toEqual(bodyOf(before))
  const word = wordOf(after)
  expect(matchIn(path, from, word), `${what}: a MATCH on the old column`).not.toContain(after.rowid)
  expect(matchIn(path, to, word), `${what}: a MATCH on the new column`).toContain(after.rowid)
  expect(holding.get(after.rowid), `${what}: every posting`).toEqual([to])
}

function expectLeft(path: string, before: Raw, after: Raw, at: FtsColumn, holding: Map<number, FtsColumn[]>, what: string): void {
  expect(colOf(before), `${what}: before`).toBe(at)
  expect({ ...after }, `${what}: the row is as it was`).toEqual({ ...before })
  expect(matchIn(path, at, wordOf(after)), `${what}: still found in its column`).toContain(after.rowid)
  expect(holding.get(after.rowid), `${what}: every posting`).toEqual([at])
}

const byId = (rows: Raw[]): Map<string, Raw> => new Map(rows.map((r) => [r.node_id, r]))

describe('migration 056: deliveries, summaries and the store\'s notices move column (D1823 to D1825)', () => {
  it('rows the real doors wrote, re-indexed as an earlier release left them: each of the three moves, per row, behind the copy; run again it moves none', async () => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    // A workflow: its launch (the run's open), its subagent's stop (the
    // lane's summary), its result's task notification (the run's close, and
    // the notification as a prompt). An Agent-tool subagent: its report
    // delivered as an `<agent-message>` prompt, and its summary.
    replayRecordedSession(w, recordedSession('2.1.332', 'headless-remark-reply.ndjson'))
    replayRecordedSession(w, recordedSession('2.1.332', 'agent-alone-across-clear.ndjson'))
    await drainStaging(w)
    await w.store!.close()
    const path = w.dbPath!

    const written = rowsOf(path)
    const kindOf = (r: Raw): unknown => metaOf(r)['kind']
    const envelopes = written.filter((r) => kindOf(r) === 'client-envelope')
    expect(envelopes.map((r) => textOf(r).slice(0, 14)).sort(), 'the hook marked both deliveries').toEqual(['<agent-message', '<task-notifica'])
    // This build's own insert already ranks them as tool output.
    for (const r of envelopes) expect(colOf(r)).toBe('tool_text')
    const [marked, unmarked] = [envelopes.find((r) => textOf(r).startsWith('<task-notification>'))!, envelopes.find((r) => textOf(r).startsWith('<agent-message'))!]

    // As an earlier release left the store: the report's prompt staged
    // before the hook marked envelopes (no kind), the notification's by
    // 0.1.0-beta.5 (marked, and indexed as the developer's words).
    const reindexed = indexedAsBeforeTheColumnMove(path, { unmarked: [unmarked.node_id] })
    const before = byId(rowsOf(path))
    expect(versionOf(path)).toBe(55)

    const summaries = written.filter((r) => kindOf(r) === 'subagent-summary')
    const opens = written.filter((r) => kindOf(r) === 'run-open')
    const closes = written.filter((r) => kindOf(r) === 'run-close')
    expect(summaries.length, 'a summary of each subagent').toBeGreaterThanOrEqual(2)
    expect([opens.length, closes.length], 'the workflow run opened and closed').toEqual([1, 1])
    // The doors' summaries sat at the note weight; the drain's own (a
    // captured SubagentStop report) was an assistant row already.
    const doorSummaries = summaries.filter((r) => colOf(before.get(r.node_id)!) === 'note_text')
    expect(doorSummaries.length).toBeGreaterThanOrEqual(1)
    expect(reindexed).toBe(envelopes.length + doorSummaries.length + opens.length + closes.length)

    await (await open(path)).close()
    expect(versionOf(path)).toBe(maxSupportedVersion)
    expect(existsSync(`${path}.pre-migration-v55.bak`), 'behind the copy every migration is').toBe(true)
    const after = byId(rowsOf(path))
    expect([...after.keys()], 'no row removed, none added').toEqual([...before.keys()])
    const holding = columnsHolding(path)

    // (a) by the hook's mark, and by the text test alone, with no kind stamped.
    expectMoved(path, before.get(marked.node_id)!, after.get(marked.node_id)!, 'user_text', 'tool_text', holding, 'the marked notification')
    expectMoved(path, before.get(unmarked.node_id)!, after.get(unmarked.node_id)!, 'user_text', 'tool_text', holding, 'the unmarked report')
    expect(metaOf(after.get(unmarked.node_id)!)['kind'], 'not relabelled (D1570\'s last clause)').toBeUndefined()
    // (b)
    for (const r of doorSummaries) expectMoved(path, before.get(r.node_id)!, after.get(r.node_id)!, 'note_text', 'assistant_text', holding, 'a door\'s summary')
    // (c)
    for (const r of [...opens, ...closes]) expectMoved(path, before.get(r.node_id)!, after.get(r.node_id)!, 'note_text', 'tool_text', holding, `the run's ${String(kindOf(r))}`)
    // Every other row: the developer's prompts, the agents' replies, the tool calls.
    const moved = new Set([...envelopes, ...doorSummaries, ...opens, ...closes].map((r) => r.node_id))
    const developer = [...before.values()].filter((r) => !moved.has(r.node_id) && metaOf(r)['role'] === 'user' && r.source_label === 'auto-capture' && metaOf(r)['kind'] === undefined)
    expect(developer.length, 'the developer\'s own prompts of both recordings').toBeGreaterThanOrEqual(2)
    for (const r of developer) expect(colOf(after.get(r.node_id)!), 'a developer\'s prompt keeps the user column').toBe('user_text')
    for (const [id, r] of before) if (!moved.has(id)) expect({ ...after.get(id)! }, 'an unmoved row').toEqual({ ...r })

    // Again, from the schema rewound over the moved store: nothing changes.
    const vocab = ftsVocab(path)
    { const db = new DatabaseSync(path); try { db.exec('PRAGMA user_version = 55') } finally { db.close() } }
    await (await open(path)).close()
    expect(byId(rowsOf(path))).toEqual(after)
    expect(ftsVocab(path)).toEqual(vocab)
  }, 180_000)

  it('what must stay, stays: a quoted report, a report cut short, another session\'s message, a tool caller\'s row, a door\'s row, a note, a gap warning; a copy of a delivery and an earlier release\'s archive notices move, each by the words the index held', async () => {
    const prompt = (version: string, file: string, opens: string): string =>
      String(recordedSession(version, file).find((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith(opens))!['prompt'])
    const notification = prompt('2.1.332', 'headless-remark-reply.ndjson', '<task-notification>')
    const report = prompt('2.1.332', 'agent-alone-across-clear.ndjson', '<agent-message from="')
    const peer = prompt('2.1.335', 'cross-session-message-receiver.ndjson', '<cross-session-message')
    const path = pathOf()
    const s = await open(path)
    const captured = { source: 'auto-capture', role: 'user', session_id: 's-1' }
    const ids: Record<string, string> = {}
    const put = async (name: string, content: string, metadata: Record<string, unknown>): Promise<void> => { ids[name] = (await s.insert(content, { metadata: { seed: name, ...metadata } })).nodeId }
    // ── (a): what the text test leaves, and rows that are no unmarked prompt ──
    await put('developer', 'please run the valve tests again', captured)
    await put('quoted', `This is the report I got, is it right?\n${report}`, captured)
    await put('peerUnmarked', peer, captured)
    await put('peerMarked', peer, { ...captured, kind: 'peer-message', session_id: 's-2' })
    await put('toolRow', notification, { ...captured, _door: 'tools' })
    await put('toolMarked', notification, { ...captured, session_id: 's-5', kind: 'client-envelope', _door: 'tools' })
    await put('importedToolRow', notification, { ...captured, session_id: 'handoff:teammate-2', _door: 'import', _handoff_claims: { _door: 'tools' } })
    await put('doorRow', notification, { ...captured, session_id: 's-4', kind: 'first-moment' })
    // ── (a): a delivery's copy is a delivery: an import's and a merge's, marked or not ──
    await put('importedMarked', notification, { ...captured, session_id: 'handoff:teammate', kind: 'client-envelope' })
    await put('importedUnmarked', report, { ...captured, session_id: 'handoff:teammate' })
    await put('mergeCopy', notification, { ...captured, session_id: 's-3', _merge_label: 'other-store' })
    // ── (a): a delivery stored longer than it is indexed moves by the words
    // the index held, never by all of it: by the default cap (no boundary on
    // the row), by a boundary of its own, and by one only the row's column
    // still says (index-text.ts applyLiftedBoundaries) ──
    const longer = (word: string): string => report.replace(/\n<\/agent-message>$/, () => `\n${'the audit goes on. '.repeat(150)}${word}\n</agent-message>`)
    await put('longReport', longer('pastthecapword'), { ...captured, session_id: 's-6' })
    await put('boundedReport', longer('pasttheboundword'), { ...captured, session_id: 's-7', _index_len: 300 })
    await put('liftedReport', longer('pasttheliftedword'), { ...captured, session_id: 's-8', _index_len: 400 })
    // ── (a), D1827: a report cut short before the upgrade cannot be read
    // whole: by the cap on one entry or by the size limit it keeps the
    // developer's weight, unless the hook had marked it ──
    const cut = longer('cutword').slice(0, 2_000)
    await put('cutReport', cut, { ...captured, session_id: 's-9' })
    await put('shrunkReport', cut, { ...captured, session_id: 's-10', _demoted: true, _full_len: 3_600, _index_len: 2_000, _archive_path: 'archive/demoted.json' })
    await put('cutMarked', cut, { ...captured, session_id: 's-11', kind: 'client-envelope' })
    // ── (b) ──
    await put('ticketSummary', 'workersummaryword: the worker finished the audit', { kind: 'subagent-summary', _door: 'ticket', session_id: 'worker-1' })
    await put('toolSummary', 'toolsummaryword: a note an agent saved as a summary', { kind: 'subagent-summary', _door: 'tools' })
    await put('importedToolSummary', 'claimsummaryword: an imported note an agent saved as a summary', { kind: 'subagent-summary', _door: 'import', session_id: 'handoff:teammate', _handoff_claims: { _door: 'tools' } })
    await put('beta2Summary', 'betasummaryword: a note saved as a summary through the insert tool of 0.1.0-beta.2, which stamped no door', { kind: 'subagent-summary' })
    // ── (c) ──
    await put('sessionNotice', '[session archived] s-old: 3 entries (2026-10-01T00:00:00.000Z — 2026-10-01T01:00:00.000Z) evicted by session-count retention → archive/s-old.json', { kind: 'archive-notice', _tombstone: true, _archived_session: 's-old', _archive_path: 'archive/s-old.json', _archive_entries: 3 })
    await put('runNotice', '[workflow run archived] wf_1: 2 captured tool calls of its subagents (2026-10-01T00:00:00.000Z — 2026-10-01T01:00:00.000Z) moved out to make room, because the store was over its byte budget; its summaries stay → archive/run.json', { kind: 'archive-notice', _tombstone: true, _archived_run: 'wf_1', _archive_path: 'archive/run.json', _archive_entries: 2 })
    await put('noteLikeNotice', '[session archived] is how the tombstone opens; noteword about it', { type: 'note' })
    await put('toolTombstone', '[session archived] forgedword: a tool caller wrote this', { _tombstone: true, _archived_session: 's-old', _door: 'tools' })
    await put('toolRunClose', 'run r-1 closed by main: done. closenoteword', { kind: 'run-close', run: 'r-1', _door: 'tools' })
    await put('runlessOpen', 'runlessword: a note that says it opens a run', { kind: 'run-open', _door: 'library' })
    await put('beta2Close', 'betacloseword: a note that says it closes a run, saved through the insert tool of 0.1.0-beta.2', { kind: 'run-close', run: 'r-9' })
    await put('libraryOpen', 'run r-2 opened by harness', { kind: 'run-open', run: 'r-2', _door: 'library' })
    await put('gap', '[capture gap] gapword: one event was dropped while the store was locked', { source: CAPTURE_GAP_SOURCE })
    await put('recovery', 'Recovery quote: recoveryword and its next step', { source: RECOVERY_SNAPSHOT_SOURCE, original_session_id: 's-old', recovered_at: 1 })
    await put('note', 'decision: decisionword stays a note', { type: 'decision' })
    await s.close()

    indexedAsBeforeTheColumnMove(path, { unmarked: [ids['sessionNotice']!, ids['runNotice']!] })
    // The metadata's copy of one row's boundary is lost; the column keeps it.
    { const db = new DatabaseSync(path); try { db.prepare("UPDATE nodes SET metadata_json = json_remove(metadata_json, '$._index_len') WHERE node_id = ?").run(ids['liftedReport']!) } finally { db.close() } }
    const before = byId(rowsOf(path))
    for (const [k, len, claimed] of [['longReport', null, undefined], ['boundedReport', 300, 300], ['liftedReport', 400, undefined]] as const) {
      const r = before.get(ids[k]!)!
      expect([r.index_len, metaOf(r)['_index_len']], `${k}: its boundary, in the column and in the metadata`).toEqual([len, claimed])
      expect(textOf(r).length, `${k}: stored longer than it is indexed`).toBeGreaterThan(2_000)
    }
    // The store's stamps are the test's inputs: read back, not assumed.
    expect(metaOf(before.get(ids['toolRow']!)!)['_door']).toBe('tools')
    expect(before.get(ids['importedUnmarked']!)!.source_label).toBe('auto-capture')
    for (const k of ['sessionNotice', 'runNotice']) expect(metaOf(before.get(ids[k]!)!)['kind'], `${k}: no kind, as every earlier release wrote it`).toBeUndefined()

    expectTotalsTrue(path)
    await (await open(path)).close()
    expect(versionOf(path)).toBe(maxSupportedVersion)
    const after = byId(rowsOf(path))
    expect([...after.keys()]).toEqual([...before.keys()])
    const holding = columnsHolding(path)
    const at = (k: string): [Raw, Raw] => [before.get(ids[k]!)!, after.get(ids[k]!)!]

    for (const k of ['developer', 'quoted', 'peerUnmarked', 'peerMarked', 'toolRow', 'toolMarked', 'importedToolRow', 'doorRow', 'cutReport', 'shrunkReport']) expectLeft(path, ...at(k), 'user_text', holding, k)
    for (const k of ['toolSummary', 'importedToolSummary', 'beta2Summary', 'noteLikeNotice', 'toolTombstone', 'toolRunClose', 'runlessOpen', 'beta2Close', 'gap', 'note']) expectLeft(path, ...at(k), 'note_text', holding, k)
    expectLeft(path, ...at('recovery'), 'tool_text', holding, 'recovery')
    for (const k of ['importedMarked', 'importedUnmarked', 'mergeCopy', 'longReport', 'boundedReport', 'liftedReport', 'cutMarked']) expectMoved(path, ...at(k), 'user_text', 'tool_text', holding, k)
    for (const word of ['pastthecapword', 'pasttheboundword', 'pasttheliftedword']) for (const col of FTS_COLUMNS) expect(matchIn(path, col, word), `${word}: stored, and never indexed`).toEqual([])
    expectMoved(path, ...at('ticketSummary'), 'note_text', 'assistant_text', holding, 'ticketSummary')
    for (const k of ['sessionNotice', 'runNotice', 'libraryOpen']) expectMoved(path, ...at(k), 'note_text', 'tool_text', holding, k)
    expectTotalsTrue(path)
  })

  it('a store with nothing to move has no row and no posting rewritten', async () => {
    const path = pathOf()
    const s = await open(path)
    await s.insert('please run the valve tests again', { metadata: { source: 'auto-capture', role: 'user', session_id: 's-1' } })
    await s.insert('the valve tests pass', { metadata: { source: 'auto-capture', role: 'assistant', session_id: 's-1' } })
    await s.insert('Tool: Bash\nInput: npm test\nOutput: ok', { metadata: { source: 'auto-capture', role: 'assistant', tool_name: 'Bash', session_id: 's-1' } })
    await s.insert('decision: keep the valve', { metadata: { type: 'decision' } })
    await s.insert('[capture gap] one event was dropped', { metadata: { source: CAPTURE_GAP_SOURCE } })
    await s.close()
    expect(indexedAsBeforeTheColumnMove(path), 'no row of this store sat elsewhere before the move').toBe(0)
    const rows = rowsOf(path), vocab = ftsVocab(path)
    const raw = new DatabaseSync(path)
    try {
      expect(moveDeliveriesSummariesAndNotices(openNodeSqlite(raw))).toEqual({ scanned: 1, deliveriesByKind: 0, deliveriesByText: 0, summaries: 0, runNotices: 0, archiveNotices: 0 })
    } finally { raw.close() }
    await (await open(path)).close()
    expect(versionOf(path)).toBe(maxSupportedVersion)
    expect(rowsOf(path)).toEqual(rows)
    expect(ftsVocab(path)).toEqual(vocab)
  })
})
