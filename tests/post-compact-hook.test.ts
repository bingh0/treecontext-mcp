/**
 * The PostCompact hook (D1640, D1641; R3 of the fence's design): the
 * client's own summary of a compaction staged as ONE row, kind
 * `compaction-summary`, writer `claude-code`, no agent id, at the event's
 * moment, through the commands install writes and the production drain,
 * read from SQLite. Recorded on Claude Code 2.1.332: two manual
 * compactions (`sidecall-compact.ndjson`) and an automatic one, mid-turn
 * (`sidecall-auto.ndjson`). The summarizer's own stop stays fenced beside
 * it (D1612); nothing joins the two. An empty or missing summary stages
 * nothing; the same event twice is one row; a store that refuses the
 * row's write keeps the event whole, and the drain replays it at its
 * moment. Claude Code only. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { rawAll } from './journal/world.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { COMPACTION_SUMMARY_KIND, CLIENT_SIDE_CALL_KIND, CLIENT_WRITER, clientKindLine } from '../src/persistence/session-registry.js'
import { claudeHooksBlock, claudeUnwiredEventsDetail, claudeCaptureEventsUnwired } from '../src/server/installer.js'
import { codexHooksBlock } from '../src/server/codex-hooks.js'
import { DOOR_EVENT_KIND, heldEventOfLine, readPendingLines } from '../src/persistence/held-events.js'
import { markSessionWaiting } from '../src/persistence/held-marks.js'
import { stagingHookOf } from '../src/hooks/shared.js'
import { drain } from './journal/steps/journal-workflow-outage.steps.js'
import { previewOfSummary } from './journal/steps/journal-orchestration-fx20.steps.js'
import { clockAt } from './journal/steps/journal-workflow-continuity-ends.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } }) as CaptureWorld
const LONG = 120_000

type Row = { content: string; metadata_json: string; created_at: number }
const rowsOfKind = (w: CaptureWorld, kind: string): Array<{ text: string; meta: Record<string, unknown>; at: number }> =>
  rawAll<Row>(w as never, "SELECT content, metadata_json, created_at FROM nodes WHERE json_extract(metadata_json, '$.kind') = ? ORDER BY created_at, rowid", kind)
    .map((r) => ({ text: decodeContent(r.content), meta: JSON.parse(r.metadata_json) as Record<string, unknown>, at: r.created_at }))
const ofEvent = (events: Array<Record<string, unknown>>, name: string): Array<Record<string, unknown>> => events.filter((e) => e['hook_event_name'] === name)

/** A recorded session replayed whole through the installed commands, each
 *  event its own hook process, then drained. */
async function replayed(file: string): Promise<{ w: CaptureWorld; events: Array<Record<string, unknown>> }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', file)
  w.sessionId = String(events[0]!['session_id'])
  replayRecordedSession(w, events)
  await drainStaging(w)
  return { w, events }
}

describe('PostCompact stages the compaction summary as one row (D1640)', () => {
  for (const [file, compactions, trigger] of [['sidecall-compact.ndjson', 2, 'manual'], ['sidecall-auto.ndjson', 1, 'auto']] as const) {
    it(`${file}: ${compactions} ${trigger} compaction(s), one compaction-summary row each, the client's text, writer claude-code, no agent id`, async () => {
      const { w, events } = await replayed(file)
      const posts = ofEvent(events, 'PostCompact')
      expect(posts.map((e) => e['trigger'])).toEqual(Array(compactions).fill(trigger))
      const rows = rowsOfKind(w, COMPACTION_SUMMARY_KIND)
      expect(rows.map((r) => r.text)).toEqual(posts.map((e) => String(e['compact_summary'])))
      for (const r of rows) {
        expect(r.meta).toMatchObject({ kind: COMPACTION_SUMMARY_KIND, _writer: CLIENT_WRITER, role: 'assistant', source: 'auto-capture', session_id: w.sessionId })
        expect(r.meta['_writer_agent_id']).toBeUndefined()
      }
      // The summarizer's own stop is fenced beside it, its text the same:
      // nothing joined the two or changed the stop's row.
      const sides = rowsOfKind(w, CLIENT_SIDE_CALL_KIND)
      for (const p of posts) expect(sides.map((s) => s.text)).toContain(String(p['compact_summary']))
      // A default search finds the summary, saying whose it is.
      const words = 'Primary Request and Intent'
      const hits = await w.store!.query(words, { topK: 20 })
      const found = hits.filter((h) => h.metadata?.['kind'] === COMPACTION_SUMMARY_KIND)
      // Each hit the summary's opening and its whole length (D1906, D1911).
      expect(found.map((h) => h.content).sort()).toEqual(posts.map((e) => String(e['compact_summary'])).map(previewOfSummary).sort())
      for (const h of found) expect(h.whose).toBe(clientKindLine(COMPACTION_SUMMARY_KIND, h.createdAt))
      expect(hits.some((h) => h.metadata?.['kind'] === CLIENT_SIDE_CALL_KIND)).toBe(false)
    }, LONG)
  }

  it('the same PostCompact delivered twice is one row; an empty or missing summary stages nothing', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'sidecall-compact.ndjson')
    const post = ofEvent(events, 'PostCompact')[0]!
    w.sessionId = String(post['session_id'])
    runHook(w, 'session-start', { ...events[0]!, cwd: w.proj }, clockAt(1_000))
    runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(1_010))
    runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(1_011))
    runHook(w, 'post-compact', { ...post, cwd: w.proj, compact_summary: '' }, clockAt(1_012))
    runHook(w, 'post-compact', { ...post, cwd: w.proj, compact_summary: '  \n ' }, clockAt(1_013))
    const missing: Record<string, unknown> = { ...post, cwd: w.proj }
    delete missing['compact_summary']
    runHook(w, 'post-compact', missing, clockAt(1_014))
    // Staged: the two deliveries of the summary, nothing for the rest.
    expect(rawAll<{ kind: string; agent_id: string | null }>(w as never, 'SELECT kind, agent_id FROM staging WHERE kind = ?', COMPACTION_SUMMARY_KIND))
      .toEqual([{ kind: COMPACTION_SUMMARY_KIND, agent_id: null }, { kind: COMPACTION_SUMMARY_KIND, agent_id: null }])
    await drainStaging(w)
    const rows = rowsOfKind(w, COMPACTION_SUMMARY_KIND)
    expect(rows.map((r) => r.text)).toEqual([String(post['compact_summary'])])
    // At the event's moment, the first delivery's.
    expect(rows[0]!.at).toBe(1_010)
  }, LONG)

  it('a store that refuses the write keeps the event whole beside it, and the drain stages the summary at its moment', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'sidecall-auto.ndjson')
    const post = ofEvent(events, 'PostCompact')[0]!
    w.sessionId = String(post['session_id'])
    runHook(w, 'session-start', { ...events[0]!, cwd: w.proj }, clockAt(2_000))
    const db = w.dbPath!
    chmodSync(db, 0o444)
    try {
      runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(2_050))
      // The instant itself: the hook's clock is frozen at the moment it was given (D1713).
      expect(readPendingLines(db).map((l) => heldEventOfLine(l)).map((e) => [e.door?.hook, e.door?.shape, e.receivedAt])).toEqual([['post-compact', 'whole', 2_050]])
    } finally { chmodSync(db, 0o600) }
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND)).toEqual([])
    await drain(db)
    const rows = rowsOfKind(w, COMPACTION_SUMMARY_KIND)
    expect(rows.map((r) => [r.text, r.at, r.meta['_writer']])).toEqual([[String(post['compact_summary']), 2_050, CLIENT_WRITER]])
    expect(rawAll(w as never, 'SELECT kind FROM held_events')).toEqual([{ kind: DOOR_EVENT_KIND }])
    expect(rawAll(w as never, "SELECT node_id FROM nodes WHERE source_label = 'capture-gap'")).toEqual([])
  }, LONG)

  it('an event of a session that already waits beside the store waits behind it, on a store that could be written, and the drain stages it in order', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'sidecall-compact.ndjson')
    const post = ofEvent(events, 'PostCompact')[0]!
    w.sessionId = String(post['session_id'])
    runHook(w, 'session-start', { ...events[0]!, cwd: w.proj }, clockAt(3_000))
    // An earlier event of the session waits (its session's mark beside the store).
    markSessionWaiting(w.dbPath!, w.sessionId)
    runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(3_050))
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).map((e) => [e.door?.hook, e.door?.shape, e.receivedAt])).toEqual([['post-compact', 'whole', 3_050]])
    expect(rawAll(w as never, 'SELECT 1 FROM staging WHERE kind = ?', COMPACTION_SUMMARY_KIND)).toEqual([])
    await drain(w.dbPath!)
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND).map((r) => [r.text, r.at])).toEqual([[String(post['compact_summary']), 3_050]])
  }, LONG)

  it('a refused staging write of the summary is named as the PostCompact hook\'s', () => {
    expect(stagingHookOf({ role: 'assistant', kind: COMPACTION_SUMMARY_KIND })).toBe('post-compact')
    expect(stagingHookOf({ role: 'assistant', kind: CLIENT_SIDE_CALL_KIND })).toBe('subagent-stop')
  })
})

describe('install wires PostCompact for Claude Code alone, and doctor names it when it is missing (D1640)', () => {
  it("Claude Code's block runs tc-post-compact on PostCompact; Codex CLI's block has no PostCompact", () => {
    const [entry] = claudeHooksBlock()['PostCompact']!
    expect(entry!.matcher).toBeUndefined()
    expect(entry!.hooks.map((h) => h.command)).toEqual([expect.stringMatching(/tc-post-compact(\.cmd)?"? --client claude-code$/)])
    expect(Object.keys(codexHooksBlock())).not.toContain('PostCompact')
  })
  it("an install's settings with no PostCompact are named by the capture-events row, with what is missed", () => {
    const older = { hooks: claudeHooksBlock() as Record<string, unknown> }
    delete (older.hooks as Record<string, unknown>)['PostCompact']
    expect(claudeCaptureEventsUnwired(older)).toEqual(['PostCompact'])
    expect(claudeUnwiredEventsDetail(['PostCompact'])).toBe('PostCompact (no compaction summary is captured)')
  })
})

describe('one compaction, one summary entry, however late it is delivered again (D1784)', () => {
  const HOUR = 3_600

  /** The recorded session replayed at one moment, its first PostCompact
   *  delivered a second time an hour later, each drained. */
  async function redelivered(): Promise<{ w: CaptureWorld; sent: string[] }> {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'sidecall-compact.ndjson')
    w.sessionId = String(events[0]!['session_id'])
    replayRecordedSession(w, events, { env: clockAt(10_000) })
    await drainStaging(w)
    const post = ofEvent(events, 'PostCompact')
    replayRecordedSession(w, [post[0]!], { env: clockAt(10_000 + HOUR) })
    await drainStaging(w)
    return { w, sent: post.map((e) => String(e['compact_summary'])) }
  }

  it('a redelivery an hour later adds nothing and keeps the first moment; the second compaction stays its own entry', async () => {
    const { w, sent } = await redelivered()
    expect(sent).toHaveLength(2)
    expect(sent[0]).not.toBe(sent[1])
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND).map((r) => [r.text, r.at])).toEqual([[sent[0], 10_000], [sent[1], 10_000]])
  }, LONG)

  const summary = (text: string, session: string, id: string, at: number) => ({
    nodeId: id.repeat(32).slice(0, 32), content: text, createdAt: at, updatedAt: at, sourceLabel: 'auto-capture',
    metadata: { kind: COMPACTION_SUMMARY_KIND, source: 'auto-capture', role: 'assistant', session_id: session, _writer: CLIENT_WRITER, _writer_src: 'hook' },
  })
  /** The summarizer's own stop, its text the summary's: a fenced side call
   *  with an agent id, never a copy of the summary. */
  const stop = (text: string, session: string) => ({
    nodeId: 'e'.repeat(32), content: text, createdAt: 90, updatedAt: 90, sourceLabel: 'auto-capture',
    metadata: { kind: CLIENT_SIDE_CALL_KIND, source: 'auto-capture', role: 'assistant', session_id: session, _writer: CLIENT_WRITER, _writer_agent_id: 'a1b2', _writer_src: 'hook' },
  })
  const file = (nodes: unknown[]): string => JSON.stringify({ version: 1, namespace: 'project', exported_by: 'a@host', nodes })
  const nodes = [
    stop('one compaction', 's1'),
    summary('one compaction', 's1', 'a', 100),
    summary('one compaction', 's1', 'b', 100 + HOUR),
    summary('another compaction', 's1', 'c', 200 + HOUR),
    summary('one compaction', 's2', 'd', 300 + HOUR),
  ]
  const landed = (s: FlatStore): Array<[string, number]> =>
    (s.store.database.prepare("SELECT content, created_at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NULL AND json_extract(metadata_json, '$._handoff_claims._writer_agent_id') IS NULL ORDER BY created_at, rowid").all() as Array<{ content: unknown; created_at: number }>)
      .map((r) => [decodeContent(r.content as string), r.created_at])
  const once: Array<[string, number]> = [['one compaction', 100], ['another compaction', 200 + HOUR], ['one compaction', 300 + HOUR]]

  async function fresh(namespace = 'project'): Promise<FlatStore> {
    const dir = mkdtempSync(join(tmpdir(), 'tc-post-compact-'))
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db'))), ownsDatabase: true, namespace, retentionInterval: 1_000_000_000 })
    defers.push(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }) })
    return s
  }

  for (const door of ['a restore', 'a handoff'] as const) {
    it(`${door} of a file that carries the second copy lands one entry, and again adds none`, async () => {
      const s = await fresh()
      const opts = door === 'a handoff' ? { handoff: { file: 'handoffs/x.json', importer: 'm' } } : {}
      const first = await s.importJson(file(nodes), opts)
      expect([first.importedCount, first.alreadyPresent]).toEqual([4, 1])
      expect(landed(s)).toEqual(once)
      // Under new ids, over what the store holds: nothing lands.
      const again = await s.importJson(file([summary('one compaction', 's1', 'f', 500 + HOUR)]), opts)
      expect([again.importedCount, again.alreadyPresent]).toEqual([0, 1])
      // A file with no ids carries the same entry: nothing lands.
      const { nodeId: _id, ...bare } = summary('one compaction', 's1', 'f', 900 + HOUR)
      expect((await s.importJson(file([bare]), opts)).importedCount).toBe(0)
      expect(landed(s)).toEqual(once)
    }, LONG)
  }

  it('a merge of a namespace that holds the second copy lands one entry, and a store that held it keeps its own', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-post-compact-'))
    const db = openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db')))
    const from = await FlatStore.open({ database: db, namespace: 'agent-x', ownsDatabase: false })
    const to = await FlatStore.open({ database: db, namespace: 'project', ownsDatabase: false })
    defers.push(async () => { await to.close(); await from.close(); db.close(); rmSync(dir, { recursive: true, force: true }) })
    // The source holds the two copies as an earlier build left them: written
    // as rows of another kind, then named compaction summaries.
    for (const n of nodes.slice(1)) await from.insert(n.content, { metadata: { ...n.metadata, kind: 'note' }, sourceLabel: 'auto-capture', createdAt: n.createdAt })
    db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.kind', ?)").run(COMPACTION_SUMMARY_KIND)
    const merged = (): unknown[] => db.prepare("SELECT content, created_at FROM nodes WHERE json_extract(metadata_json, '$._merge_label') IS NOT NULL ORDER BY created_at, rowid").all()
      .map((r) => [decodeContent((r as { content: string }).content), (r as { created_at: number }).created_at])
    expect(to.mergeFromNamespace('agent-x', { label: 'x' }).importedCount).toBe(3)
    expect(merged()).toEqual(once)
    expect(to.mergeFromNamespace('agent-x', { label: 'x' }).importedCount).toBe(0)
    expect(merged()).toEqual(once)
  }, LONG)
})

describe('what the fold of a compaction summary leaves alone (D1784)', () => {
  /** A session of the recording with nothing captured yet, and its first
   *  compaction's payload. */
  async function started(): Promise<{ w: CaptureWorld; events: Array<Record<string, unknown>>; post: Record<string, unknown>; text: string }> {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'sidecall-compact.ndjson')
    const post = ofEvent(events, 'PostCompact')[0]!
    w.sessionId = String(post['session_id'])
    runHook(w, 'session-start', { ...events[0]!, cwd: w.proj }, clockAt(1_000))
    return { w, events, post, text: String(post['compact_summary']) }
  }

  it('a summary delivered again after a restore is an entry of its own, not folded into the fenced copy', async () => {
    const { w, post, text } = await started()
    // The summary as an export holds it, restored: it lands as a side call.
    const node = {
      nodeId: 'a'.repeat(32), content: text, createdAt: 1_010, updatedAt: 1_010, sourceLabel: 'auto-capture',
      metadata: { kind: COMPACTION_SUMMARY_KIND, source: 'auto-capture', role: 'assistant', session_id: w.sessionId, _writer: CLIENT_WRITER, _writer_src: 'hook' },
    }
    await w.store!.importJson(JSON.stringify({ version: 1, namespace: 'project', exported_by: 'a@host', nodes: [node] }))
    expect(rowsOfKind(w, CLIENT_SIDE_CALL_KIND).map((r) => r.text)).toEqual([text])
    runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(10_000))
    await drainStaging(w)
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND).map((r) => [r.text, r.at])).toEqual([[text, 10_000]])
    expect(rowsOfKind(w, CLIENT_SIDE_CALL_KIND).map((r) => [r.text, r.at])).toEqual([[text, 1_010]])
  }, LONG)

  it("a developer's prompt that holds the summary's exact text, in the same session, is kept", async () => {
    const { w, events, post, text } = await started()
    runHook(w, 'post-compact', { ...post, cwd: w.proj }, clockAt(1_010))
    await drainStaging(w)
    const prompt = ofEvent(events, 'UserPromptSubmit')[0]!
    runHook(w, 'user-prompt-submit', { ...prompt, cwd: w.proj, prompt: text }, clockAt(10_000))
    await drainStaging(w)
    const rows = rawAll<Row>(w as never, 'SELECT content, metadata_json, created_at FROM nodes ORDER BY created_at, rowid')
      .filter((r) => decodeContent(r.content) === text)
      .map((r) => [(JSON.parse(r.metadata_json) as Record<string, unknown>)['role'], r.created_at])
    expect(rows).toEqual([['assistant', 1_010], ['user', 10_000]])
  }, LONG)
})
