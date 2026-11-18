/**
 * The client's session-end and failure events, held (D519, D607, D637,
 * D647): implementation pins beside the two charter scenarios of
 * features/journal-workflow-continuity.feature that bind install's wiring
 * and doctor's row.
 *
 * What these pin: each event, as Claude Code 2.1.327 sent it (recorded),
 * replayed through the commands the block install writes, reaches its own
 * hook, which prints nothing, exits 0 and stages the payload whole under its
 * kind (a subagent's failure under its agent id and type); the drain writes
 * no entry from either and marks it processed; the readers of staged
 * activity skip it; on a store with no kind column it is a gap, never an
 * unmarked row. What the journal does with either event (a session's end
 * recorded, a subagent settled, a failed turn's row) is the later units'.
 *
 * Payloads marked "recorded" are lines of tests/fixtures/claude-code-hooks
 * as the client wrote them; one marked "constructed" is written here to
 * reach a branch no recording holds, and is never called the client's.
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, it, expect, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { gapLedgerPaths } from '../../src/hooks/gap-ledger.js'
import { writeStaging, getRecentStaging } from '../../src/hooks/shared.js'
import { heldEventContent } from '../../src/hooks/held-event.js'
import { countSessionEntries } from '../../src/checkpoints.js'
import { SESSION_END_KIND, STOP_FAILURE_KIND } from '../../src/persistence/capture-marks.js'
import { STORE_SAFETY_CAP } from '../../src/persistence/capture-constants.js'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld } from '../journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from '../journal/standins.js'

const ENDINGS = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')
const TERMINAL = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
const lineOf = (events: Array<Record<string, unknown>>, pred: (e: Record<string, unknown>) => boolean): number => {
  const i = events.findIndex(pred)
  if (i < 0) throw new Error('no such recorded line')
  return i
}

const cleanups: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanups.splice(0).reverse()) await f() })
function world(): CaptureWorld {
  return { defer: (f: () => unknown) => { cleanups.push(f) } } as unknown as CaptureWorld
}
function stagingRows(path: string): Array<Record<string, unknown>> {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return db.prepare('SELECT * FROM staging ORDER BY id').all() as Array<Record<string, unknown>> } finally { db.close() }
}
function gaps(path: string): Array<Record<string, unknown>> {
  return gapLedgerPaths(path).filter(existsSync).flatMap((p) => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>))
}

describe('the two events reach their hooks through the block install writes (recorded payloads)', () => {
  it('a SessionEnd is staged whole under its kind, the hook silent and exiting 0', async () => {
    const w = world()
    await openCaptureWorld(w)
    const at = lineOf(TERMINAL, (e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    const [r] = replayRecordedSession(w, TERMINAL, { lines: (l) => l === at })
    expect(r!.hooks).toEqual(['session-end'])
    expect(r!.stdout).toEqual([''])
    const rows = stagingRows(w.dbPath!)
    expect(rows).toHaveLength(1)
    expect(rows[0]!['kind']).toBe(SESSION_END_KIND)
    expect(rows[0]!['session_id']).toBe(TERMINAL[at]!['session_id'])
    expect(rows[0]!['agent_id']).toBeNull()
    // The payload whole: the replay rewrote only cwd and the transcript path.
    expect(JSON.parse(String(rows[0]!['content']))).toEqual(r!.payload)
    expect((JSON.parse(String(rows[0]!['content'])) as Record<string, unknown>)['reason']).toBe('clear')
    expect(Number(rows[0]!['timestamp'])).toBeGreaterThanOrEqual(r!.startedAt - 0.01)
    expect(Number(rows[0]!['timestamp'])).toBeLessThanOrEqual(r!.endedAt + 0.01)
    expect(gaps(w.dbPath!)).toEqual([])
  })

  it('a subagent\'s StopFailure is staged under the subagent\'s id and type, with the client\'s error', async () => {
    const w = world()
    await openCaptureWorld(w)
    const at = lineOf(ENDINGS, (e) => e['hook_event_name'] === 'StopFailure')
    const [r] = replayRecordedSession(w, ENDINGS, { lines: (l) => l === at })
    expect(r!.hooks).toEqual(['stop-failure'])
    expect(r!.stdout).toEqual([''])
    const rows = stagingRows(w.dbPath!)
    expect(rows).toHaveLength(1)
    expect(rows[0]!['kind']).toBe(STOP_FAILURE_KIND)
    expect(rows[0]!['agent_id']).toBe(ENDINGS[at]!['agent_id'])
    expect(rows[0]!['agent_type']).toBe('workflow-subagent')
    const staged = JSON.parse(String(rows[0]!['content'])) as Record<string, unknown>
    expect(staged).toEqual(r!.payload)
    expect(staged['error']).toBe('model_not_found')
  })

  it('the drain writes no entry from either and marks both processed; the session\'s other events journal as before', async () => {
    const w = world()
    await openCaptureWorld(w)
    replayRecordedSession(w, ENDINGS)
    const staged = stagingRows(w.dbPath!)
    const held = staged.filter((x) => x['kind'] === SESSION_END_KIND || x['kind'] === STOP_FAILURE_KIND)
    expect(held.map((x) => x['kind']).sort()).toEqual([SESSION_END_KIND, STOP_FAILURE_KIND])
    const others = staged.length - held.length
    expect(others).toBeGreaterThan(5)
    await drainStaging(w)
    const journal = rawJournal(w)
    expect(journal.filter((n) => n.metadata['kind'] === SESSION_END_KIND || n.metadata['kind'] === STOP_FAILURE_KIND)).toEqual([])
    expect(journal.filter((n) => n.content.includes('model_not_found') && n.content.includes('"hook_event_name"'))).toEqual([])
    // Every staged row is processed, the held ones kept in staging.
    const after = stagingRows(w.dbPath!)
    expect(after.filter((x) => x['processed'] !== 1)).toEqual([])
    expect(after.filter((x) => x['kind'] === SESSION_END_KIND || x['kind'] === STOP_FAILURE_KIND)).toHaveLength(2)
    // The rest landed: the drain did not stop at the held rows.
    expect(journal.length).toBeGreaterThan(0)
  })

  it('the readers of staged activity skip a held event: a start\'s recent activity, the entries since a checkpoint', async () => {
    const w = world()
    await openCaptureWorld(w)
    const end = lineOf(TERMINAL, (e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'prompt_input_exit')
    replayRecordedSession(w, TERMINAL, { lines: (l) => l === end })
    const sid = String(TERMINAL[end]!['session_id'])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect(db.prepare('SELECT COUNT(*) AS n FROM staging WHERE session_id = ?').get(sid)).toEqual({ n: 1 })
      expect(getRecentStaging(db, sid)).toEqual([])
      expect(countSessionEntries(db, [sid], 0)).toBe(0)
    } finally { db.close() }
  })
})

describe('a store with no kind column: a held event is a gap, never an unmarked row', () => {
  it('stages nothing and records the gap naming the hook (constructed entry, in process)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.insert('a row from before', { metadata: {} })
    await w.store!.close()
    const db = new DatabaseSync(w.dbPath!)
    db.exec('ALTER TABLE staging DROP COLUMN kind')
    db.close()
    writeStaging(w.dbPath!, { sessionId: 's1', role: 'assistant', content: '{"hook_event_name":"SessionEnd","reason":"other"}', timestamp: 100, kind: SESSION_END_KIND }, undefined, { keepKind: true })
    expect(stagingRows(w.dbPath!)).toEqual([])
    const g = gaps(w.dbPath!)
    expect(g).toHaveLength(1)
    expect(g[0]!['hook']).toBe('session-end')
    expect(g[0]!['lost']).toBe('The session end Claude Code reported it captured was not staged.')
    // Without keepKind the same write lands unmarked: what the option prevents.
    writeStaging(w.dbPath!, { sessionId: 's1', role: 'assistant', content: 'x', timestamp: 101, kind: STOP_FAILURE_KIND })
    expect(stagingRows(w.dbPath!)).toHaveLength(1)
  })
})

describe('the staged content', () => {
  it('is the payload whole while it fits, and past the cap cuts only the last message (constructed payload)', () => {
    const small = { hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: 'short' }
    expect(heldEventContent(small)).toBe(JSON.stringify(small))
    const big = { hook_event_name: 'StopFailure', error: 'server_error', last_assistant_message: 'y'.repeat(STORE_SAFETY_CAP + 500) }
    const c = heldEventContent(big)
    expect(c.length).toBeLessThanOrEqual(STORE_SAFETY_CAP)
    const parsed = JSON.parse(c) as Record<string, unknown>
    expect(parsed['error']).toBe('server_error')
    expect(String(parsed['last_assistant_message']).length).toBeGreaterThan(STORE_SAFETY_CAP - 200)
  })
})
