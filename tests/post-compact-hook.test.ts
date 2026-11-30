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
import { chmodSync } from 'node:fs'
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
      expect(found.map((h) => h.content).sort()).toEqual(posts.map((e) => String(e['compact_summary'])).sort())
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
    expect(Math.floor(rows[0]!.at)).toBe(1_010)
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
      // (The second, not the instant: the hook's clock runs on from the receipt, and a loaded
      // machine reads it a millisecond later.)
      expect(readPendingLines(db).map((l) => heldEventOfLine(l)).map((e) => [e.door?.hook, e.door?.shape, Math.floor(e.receivedAt)])).toEqual([['post-compact', 'whole', 2_050]])
    } finally { chmodSync(db, 0o600) }
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND)).toEqual([])
    await drain(db)
    const rows = rowsOfKind(w, COMPACTION_SUMMARY_KIND)
    expect(rows.map((r) => [r.text, Math.floor(r.at), r.meta['_writer']])).toEqual([[String(post['compact_summary']), 2_050, CLIENT_WRITER]])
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
    expect(readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).map((e) => [e.door?.hook, e.door?.shape, Math.floor(e.receivedAt)])).toEqual([['post-compact', 'whole', 3_050]])
    expect(rawAll(w as never, 'SELECT 1 FROM staging WHERE kind = ?', COMPACTION_SUMMARY_KIND)).toEqual([])
    await drain(w.dbPath!)
    expect(rowsOfKind(w, COMPACTION_SUMMARY_KIND).map((r) => [r.text, Math.floor(r.at)])).toEqual([[String(post['compact_summary']), 3_050]])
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
