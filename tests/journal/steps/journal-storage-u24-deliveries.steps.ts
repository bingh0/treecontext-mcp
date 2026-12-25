/**
 * Unit u24-columns-retention (D1826; the owner's ruling of 2026-12-02): over
 * its byte budget the store makes room from captured tool output first, then
 * from what Claude Code delivered into the conversation, and only then from
 * the developer's or the agents' words.
 *
 * The developer's turns, the tool calls and the 40 reports each came through
 * the real hook and the production drain. A report is the recorded
 * `<agent-message>` prompt of Claude Code 2.1.332 with its closing sentence
 * replaced by a long body. Half of them the hook marked as the client's; the
 * other half are put back as an earlier release left them (no mark, among
 * the developer's words) and are read by this release's first open. The
 * conversation is the oldest and the tool calls the newest, so age alone
 * would make room in the opposite order. The valve is then run under a budget
 * lowered step by step, and what each run shrank is read straight from SQLite.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { FlatStore } from '../../../src/flat-store.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { bashPayload, drainStaging, openCaptureWorld, runHook, spawnHooksInBatches } from '../capture-harness.js'
import { indexedAsBeforeTheColumnMove, recordedSessionWithText } from '../standins.js'
import { rawAll } from '../world.js'
import { type StorageWorld } from './journal-storage.steps.js'

const REPORTS = 40
const REPORT = { version: '2.1.332', file: 'agent-alone-across-clear.ndjson', line: 19, closing: 'It finished with no output and no error.' }
/** Text the store cannot compress away, so a shrunk row gives bytes back. */
const bulk = (chars: number): string => randomBytes(Math.ceil(chars * 3 / 4)).toString('base64').slice(0, chars)

interface Room {
  conversation: string[]
  tools: string[]
  reports: string[]
  /** Each report as it was delivered. */
  whole: Map<string, string>
  bytes: number
  /** The reports oldest first, as the store dates them. */
  byAge: string[]
  /** The rows shrunk after each run of the valve, the budget lowered between. */
  shrunk: Array<Set<string>>
}
type W = StorageWorld & { room?: Room }

interface Row { id: string; content: string; meta: Record<string, unknown>; bytes: number; at: number }
const rowsOf = (w: W): Row[] =>
  rawAll<{ node_id: string; content: string | Uint8Array; metadata_json: string; b: number; created_at: number }>(w, 'SELECT node_id, content, metadata_json, created_at, LENGTH(CAST(content AS BLOB)) AS b FROM nodes ORDER BY rowid')
    .map((r) => ({ id: r.node_id, content: decodeContent(r.content as never), meta: JSON.parse(r.metadata_json) as Record<string, unknown>, bytes: r.b, at: r.created_at }))

export const deliveriesRetentionDefiner = (reg: Registry<StorageWorld>): void => {
  reg.define(/^a store over its byte budget holding the developer's turns, the agent's replies, captured tool calls, and (\d+) reports Claude Code delivered$/, async (w: W, n$) => {
    expect(Number(n$)).toBe(REPORTS)
    await openCaptureWorld(w)
    for (let i = 0; i < 3; i++) {
      runHook(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', prompt: `developer turn ${i}: ${bulk(9_000)}` })
      runHook(w, 'stop', { hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: `agent reply ${i}: ${bulk(9_000)}` })
    }
    const delivered = Array.from({ length: REPORTS }, (_, i) => {
      const e = recordedSessionWithText(REPORT.version, REPORT.file, [{ from: REPORT.closing, to: `report ${i}: ${bulk(5_000)}` }])[REPORT.line - 1]!
      return { ...e, session_id: w.sessionId, cwd: w.proj } as Record<string, unknown>
    })
    await spawnHooksInBatches(w, 'user-prompt-submit', delivered, 8)
    await spawnHooksInBatches(w, 'post-tool-use', Array.from({ length: 6 }, (_, i) => bashPayload(w, `cat log-${i}.txt`, `log ${i}: ${bulk(9_000)}`)), 6)
    await drainStaging(w)
    const rows = rowsOf(w)
    const reports = rows.filter((r) => delivered.some((d) => d['prompt'] === r.content))
    expect(reports).toHaveLength(REPORTS)
    expect(reports.every((r) => r.meta['kind'] === 'client-envelope'), 'the prompt hook marked each').toBe(true)
    const conversation = rows.filter((r) => /^(developer turn|agent reply) \d/.test(r.content))
    const tools = rows.filter((r) => r.meta['tool_name'] === 'Bash')
    expect([conversation.length, tools.length]).toEqual([6, 6])
    await w.store!.close()
    indexedAsBeforeTheColumnMove(w.dbPath!, { unmarked: reports.filter((_, i) => i % 2 === 1).map((r) => r.id) })
    w.room = {
      conversation: conversation.map((r) => r.id), tools: tools.map((r) => r.id), reports: reports.map((r) => r.id),
      whole: new Map(reports.map((r) => [r.id, r.content])), bytes: rows.reduce((a, r) => a + r.bytes, 0), shrunk: [],
      byAge: [...reports].sort((a, b) => a.at - b.at).map((r) => r.id), // stable: a tie keeps the order of capture
    }
  })
  reg.define(/^the store makes room$/, async (w: W) => {
    const room = w.room!
    // Every run opens the store a little further over its budget, until the
    // last can be met only from the conversation.
    for (let part = 0.96; part > 0.2; part -= 0.04) {
      const store = await FlatStore.open({
        database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, retentionInterval: 1_000_000, maxStoreBytes: Math.floor(room.bytes * part),
      })
      try { expect(store.retentionSweep().evicted, 'the one session is the newest, never evicted').toBe(0) } finally { await store.close() }
      room.shrunk.push(new Set(rowsOf(w).filter((r) => r.meta['_demoted'] === true).map((r) => r.id)))
    }
  })
  reg.define(/^the tool calls are archived first, then the delivered reports, before any of the developer's turns or the agent's replies$/, (w: W) => {
    const { conversation, tools, reports, shrunk } = w.room!
    const of = (ids: string[], at: Set<string>): number => ids.filter((id) => at.has(id)).length
    const steps = shrunk.map((at) => [of(tools, at), of(reports, at), of(conversation, at)] as const)
    for (const [t, r, c] of steps) {
      if (r > 0) expect(t, `no report before every tool call: ${JSON.stringify(steps)}`).toBe(tools.length)
      if (c > 0) expect(r, `none of the conversation before every report: ${JSON.stringify(steps)}`).toBe(reports.length)
    }
    // Among the reports the oldest went first, at every run.
    for (const at of shrunk) {
      const gone = w.room!.byAge.map((id) => at.has(id))
      expect(gone.lastIndexOf(true) + 1, `the reports shrunk so far, by age: ${JSON.stringify(gone)}`).toBe(of(reports, at))
    }
    // Each boundary was crossed by some run, so none of the above is empty.
    expect(steps.some(([t, r]) => t > 0 && r === 0), JSON.stringify(steps)).toBe(true)
    expect(steps.some(([, r, c]) => r > 0 && r < reports.length && c === 0), JSON.stringify(steps)).toBe(true)
    expect(steps.at(-1)![2], JSON.stringify(steps)).toBeGreaterThan(0)
  })
  reg.define(/^each archived report can still be read from the archive$/, (w: W) => {
    const { reports, whole } = w.room!
    const rows = new Map(rowsOf(w).map((r) => [r.id, r]))
    for (const id of reports) {
      const row = rows.get(id)!
      const report = whole.get(id)!
      expect(row.content.length, 'the row keeps its opening').toBeLessThan(report.length)
      expect(report.startsWith(row.content)).toBe(true)
      const archive = JSON.parse(readFileSync(String(row.meta['_archive_path']), 'utf8')) as { nodes: Array<{ nodeId?: string; content: string }> }
      expect(archive.nodes.filter((n) => n.content === report), 'the report whole, once, in the archive its row names').toHaveLength(1)
    }
  })
}
