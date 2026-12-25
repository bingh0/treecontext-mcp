/**
 * Unit u24-columns-retention (D1823, D1824; the owner's ruling of
 * 2026-12-02): what Claude Code delivered into the conversation ranks like
 * tool output, a subagent's summary like an agent's prose, and a store an
 * earlier release wrote is put right when this release first opens it.
 *
 * Every delivery, summary and developer's turn here is a recording of Claude
 * Code 2.1.332 replayed through the commands install writes and drained by the
 * production drain: an Agent-tool subagent whose report comes back as an
 * `<agent-message>` prompt, and a workflow whose result comes back as a task
 * notification. Only the words of the report, the verdict and one developer's
 * turn are replaced where the scenario names words; the turn that quotes a
 * report is a prompt a developer could type, run through the prompt hook. The
 * earlier release is standins.ts indexedAsBeforeTheColumnMove. What is asserted
 * is read straight from SQLite, by the search, and by the packet's own builder.
 */
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { buildClearPacket } from '../../../src/checkpoints.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { columnForIndex, type FtsColumn } from '../../../src/persistence/fts-columns.js'
import { maxSupportedVersion } from '../../../src/persistence/migrations/index.js'
import { adoptCaptureStore, drainStaging, openCaptureWorld, runHook } from '../capture-harness.js'
import { indexedAsBeforeTheColumnMove, recordedSession, recordedSessionWithText, replayRecordedSession } from '../standins.js'
import { rawAll } from '../world.js'
import { type RecallWorld } from './journal-recall.steps.js'

const VERSION = '2.1.332'
/** The recording whose Agent-tool subagent's report comes back as a prompt:
 *  the report's line, and the lines that make it (the launch, the subagent's
 *  start, its hand-back and its stops, the /clear between, the report, the
 *  developer's next prompt). */
const AGENT = { file: 'agent-alone-across-clear.ndjson', report: 19, lines: [1, 4, 5, 6, 12, 13, 16, 17, 18, 19, 22, 38] }
/** The recording whose workflow's result comes back as a task notification:
 *  the launch, its subagent's start, structured reply and stop, the result. */
const WORKFLOW = { file: 'headless-remark-reply.ndjson', result: 20, lines: [2, 10, 11, 12, 14, 15, 19, 20] }

interface Row { id: string; content: string; raw: string; meta: Record<string, unknown>; col: FtsColumn }
interface Columns {
  developer?: string
  report?: string
  result?: string
  quoting?: string
  summaries?: string[]
  before?: Map<string, Row>
  /** The packet of the session each delivery came to, as the earlier release's store gave it. */
  packets?: Array<{ session: string; opens: string; text: string }>
}
type W = RecallWorld & { columns?: Columns }

function rowsOf(w: W): Map<string, Row> {
  const rows = rawAll<{ node_id: string; content: string | Uint8Array; metadata_json: string; index_col: number | null }>(w, 'SELECT node_id, content, metadata_json, index_col FROM nodes ORDER BY rowid')
  return new Map(rows.map((r) => [r.node_id, {
    id: r.node_id, content: decodeContent(r.content as never), raw: Buffer.from(r.content as Uint8Array).toString('base64'),
    meta: JSON.parse(r.metadata_json) as Record<string, unknown>, col: columnForIndex(r.index_col),
  }]))
}
const one = (w: W, what: string, is: (r: Row) => boolean): Row => {
  const found = [...rowsOf(w).values()].filter(is)
  expect(found, `${what}: one row of the journal`).toHaveLength(1)
  return found[0]!
}
/** The rows a MATCH of `word` in one column alone returns, straight from the index. */
const matchIn = (w: W, col: FtsColumn, word: string): string[] =>
  rawAll<{ node_id: string }>(w, 'SELECT n.node_id FROM nodes_fts f JOIN nodes n ON n.rowid = f.rowid WHERE nodes_fts MATCH ?', `${col} : "${word}"`).map((r) => r.node_id)

/** The packet a /clear of `session` gives at a fixed moment. */
function packetOf(w: W, session: string): string {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return buildClearPacket(db, [session], 4_000_000_000, '2096-10-02').text } finally { db.close() }
}

export const columnsDefiner = (reg: Registry<RecallWorld>): void => {
  reg.define(/^a subagent's report delivered to the main agent, and the developer's own turn, both mentioning "([^"]+)"$/, async (w: W, words$) => {
    const words = String(words$)
    // Both deliveries say the words more often, in less text, than the
    // developer does: at one weight each of them would lead his turn.
    const said = `${words}: done. The ${words} runs before the login form. The ${words} has a test.`
    const typed = `Before the release look at the login page again, it takes two seconds to come up and the spinner never stops: is it the ${words}, or the session lookup on the old server?`
    await openCaptureWorld(w)
    const agent = recordedSessionWithText(VERSION, AGENT.file, [{ from: 'It finished with no output and no error.', to: said }, { from: 'Reply with only the word ready.', to: typed }])
    const workflow = recordedSessionWithText(VERSION, WORKFLOW.file, [{ from: 'CSRF token mismatch', to: said }])
    const delivered = [String(agent[AGENT.report - 1]!['prompt']), String(workflow[WORKFLOW.result - 1]!['prompt'])]
    for (const d of delivered) expect(d, 'the delivery carries the words').toContain(said)
    replayRecordedSession(w, workflow, { lines: (l) => WORKFLOW.lines.includes(l + 1) })
    replayRecordedSession(w, agent, { lines: (l) => AGENT.lines.includes(l + 1) })
    await drainStaging(w)
    const summaries = [...rowsOf(w).values()].filter((r) => r.meta['kind'] === 'subagent-summary' && r.content.includes(words))
    // The Agent tool's subagent, summarised by the drain, and the
    // workflow's, summarised by the hooks door as a lane of its run.
    expect(summaries.map((r) => r.meta['source'] ?? r.meta['_door']).sort(), 'a summary of each subagent, one by each writer').toEqual(['auto-capture', 'hooks'])
    w.columns = {
      developer: one(w, 'the developer\'s turn', (r) => r.content === typed).id,
      report: one(w, 'the subagent\'s report', (r) => r.content === delivered[0]).id,
      result: one(w, 'the workflow\'s result', (r) => r.content === delivered[1]).id,
      summaries: summaries.map((r) => r.id),
    }
  })
  reg.define(/^the developer's turn ranks above the delivered report, which is still among the hits$/, (w: W) => {
    const order = w.results!.map((h) => h.nodeId)
    const { developer, report, result } = w.columns!
    expect(order).toContain(developer)
    for (const id of [report!, result!]) {
      expect(order, 'a delivery is down-ranked, never dropped').toContain(id)
      expect(order.indexOf(id), 'the developer\'s own words come first').toBeGreaterThan(order.indexOf(developer!))
      expect(rowsOf(w).get(id)!.col).toBe('tool_text')
    }
  })
  reg.define(/^the subagent's summary of that report ranks like any subagent's summary, below the developer's turn$/, (w: W) => {
    const order = w.results!.map((h) => h.nodeId)
    const rows = rowsOf(w)
    for (const id of w.columns!.summaries!) {
      expect(order, 'the summary is among the hits').toContain(id)
      expect(order.indexOf(id)).toBeGreaterThan(order.indexOf(w.columns!.developer!))
      // Whichever door wrote it, an agent's prose.
      expect(rows.get(id)!.col).toBe('assistant_text')
    }
  })

  reg.define(/^a store an earlier release wrote, holding a delivered report with no kind, a task's result with no kind, and a developer's turn that quotes a report$/, async (w: W) => {
    await openCaptureWorld(w)
    const agent = recordedSession(VERSION, AGENT.file)
    const workflow = recordedSession(VERSION, WORKFLOW.file)
    const reported = agent[AGENT.report - 1]!, resulted = workflow[WORKFLOW.result - 1]!
    const quoting = `What does this report mean?\n${String(reported['prompt'])}`
    // Each session's start, then the prompt that is the delivery.
    replayRecordedSession(w, workflow, { lines: (l, e) => e['hook_event_name'] === 'SessionStart' || l === WORKFLOW.result - 1 })
    replayRecordedSession(w, agent, { lines: (l, e) => (e['hook_event_name'] === 'SessionStart' && e['session_id'] === reported['session_id']) || l === AGENT.report - 1 })
    runHook(w, 'user-prompt-submit', { session_id: reported['session_id'], hook_event_name: 'UserPromptSubmit', prompt: quoting })
    await drainStaging(w)
    const c: Columns = {
      report: one(w, 'the report', (r) => r.content === reported['prompt']).id,
      result: one(w, 'the task\'s result', (r) => r.content === resulted['prompt']).id,
      quoting: one(w, 'the quoting turn', (r) => r.content === quoting).id,
    }
    await w.store!.close()
    indexedAsBeforeTheColumnMove(w.dbPath!, { unmarked: [c.report!, c.result!] })
    c.before = rowsOf(w)
    for (const id of [c.report!, c.result!, c.quoting!]) {
      expect(c.before.get(id)!.meta['kind'], 'no kind, as the earlier release staged a prompt').toBeUndefined()
      expect(c.before.get(id)!.col, 'indexed as the developer\'s words').toBe('user_text')
    }
    c.packets = [[reported, '<agent-message from="'], [resulted, '<task-notification>']].map(([e, opens]) => {
      const session = String((e as Record<string, unknown>)['session_id'])
      return { session, opens: String(opens), text: packetOf(w, session) }
    })
    for (const p of c.packets) expect(p.text, 'the earlier release\'s packet lists the delivery as a turn').toContain(p.opens)
    w.columns = c
  })
  reg.define(/^this release first opens it$/, async (w: W) => {
    await adoptCaptureStore(w)
    expect(rawAll<{ user_version: number }>(w, 'PRAGMA user_version')).toEqual([{ user_version: maxSupportedVersion }])
  })
  reg.define(/^the delivered report and the task's result rank like tool output$/, async (w: W) => {
    const c = w.columns!
    const rows = rowsOf(w)
    for (const [id, word] of [[c.report!, 'delegated'], [c.result!, 'diagnostics']] as const) {
      expect(rows.get(id)!.content).toContain(word)
      expect(rows.get(id)!.col).toBe('tool_text')
      expect(matchIn(w, 'tool_text', word), 'found among tool output').toContain(id)
      expect(matchIn(w, 'user_text', word), 'no longer among the developer\'s words').not.toContain(id)
    }
    // The turn that quotes the report holds all its words and more, so at
    // one weight the report, the shorter of the two, led it.
    const order = (await w.store!.query('final report of a subagent this session delegated to', { topK: 10 })).map((h) => h.nodeId)
    expect(order).toContain(c.report)
    expect(order[0], 'the developer\'s turn leads the report it quotes').toBe(c.quoting)
  })
  reg.define(/^neither is marked as the client's, and a packet that reaches back to them lists them as before$/, (w: W) => {
    const c = w.columns!
    const rows = rowsOf(w)
    for (const id of [c.report!, c.result!]) expect(rows.get(id)!.meta, 'no mark of any kind was written').toEqual(c.before!.get(id)!.meta)
    for (const p of c.packets!) expect(packetOf(w, p.session)).toBe(p.text)
  })
  reg.define(/^the developer's turn that quotes a report stays the developer's, in the user column$/, (w: W) => {
    const c = w.columns!
    expect(rowsOf(w).get(c.quoting!)).toEqual(c.before!.get(c.quoting!))
    expect(rowsOf(w).get(c.quoting!)!.col).toBe('user_text')
    expect(matchIn(w, 'user_text', 'delegated')).toEqual([c.quoting])
  })
  reg.define(/^no row's text is changed and no row is removed$/, (w: W) => {
    const was = w.columns!.before!, is = rowsOf(w)
    expect([...is.keys()]).toEqual([...was.keys()])
    for (const [id, r] of is) {
      expect(r.raw, 'the stored bytes').toBe(was.get(id)!.raw)
      expect(r.meta, 'the metadata').toEqual(was.get(id)!.meta)
    }
  })
}
