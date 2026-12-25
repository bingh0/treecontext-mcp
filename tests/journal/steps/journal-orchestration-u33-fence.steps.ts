/**
 * Unit u33-tool-words, D1871: the refusal of a read shows no entry and says
 * the fence closed, so the journal shows it in its record of the call. Each
 * call goes through the real server; what the client got back is the hook's
 * payload in Claude Code's shape, a refusal's text in the `error` of a
 * PostToolUseFailure (the keys of tests/fixtures/claude-code-hooks/2.1.319,
 * parallel-batch-hook-block-mcp-errors-subagent.ndjson); the hook is the
 * real process and the drain is production's.
 */
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging, openCaptureWorld, rawJournal, runHook } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { echoTool } from '../../helpers/echo-capture.js'
import { CLIENT_SIDE_CALL_KIND, CLIENT_WRITER } from '../../../src/persistence/session-registry.js'
import type { OrchestrationWorld } from './journal-orchestration.steps.js'

type Args = Record<string, unknown>
type W = OrchestrationWorld & { u33Side?: string; u33Call?: { tool: string; args: Args; text: string } }

const UNKNOWN_ID = '0000000000000000000000000000beef'
const ALIKE = 'feedbeef'
/** The calls the scenario's table names. */
const READS: Record<string, { tool: string; args: Args; isError: boolean; before?: (w: W) => Promise<void> }> = {
  'an entry by an id the journal does not hold': { tool: 'treecontext_export', args: { node_id: UNKNOWN_ID }, isError: true },
  'an entry by first characters that fit two entries': {
    tool: 'treecontext_export', args: { node_id: ALIKE }, isError: false,
    before: async (w) => {
      // Two entries whose ids start alike: ids are random, so they are
      // renamed as test setup (as tests/server/export-prefix.test.ts does).
      for (const n of ['1', '2']) {
        const id = (await w.store!.insert(`one of two notes alike, ${n}`, {})).nodeId
        const db = new DatabaseSync(w.dbPath!)
        try { db.prepare('UPDATE nodes SET node_id = ? WHERE node_id = ?').run(`${ALIKE}${n.repeat(24)}`, id) } finally { db.close() }
      }
    },
  },
  'a handoff written outside the project': { tool: 'treecontext_export', args: { path: '../plan.json' }, isError: true },
  'the whole journal with no acknowledgement': { tool: 'treecontext_export', args: { form: 'whole' }, isError: false },
  'a search of a run nobody recorded': { tool: 'treecontext_query', args: { query: 'bandicoot table', run: 'nobody-recorded-this' }, isError: true },
}

/** Make the call, hand the client's event of it to the real hook, drain. */
async function askAndJournal(w: W, tool: string, args: Args): Promise<{ text: string; refused: boolean }> {
  const res = await w.client!.callTool({ name: tool, arguments: args }) as { content: Array<{ type: string; text: string }>; isError?: boolean }
  const text = res.content[0]!.text
  const refused = res.isError === true
  runHook(w, 'post-tool-use', {
    hook_event_name: refused ? 'PostToolUseFailure' : 'PostToolUse', tool_name: echoTool(tool), tool_input: args,
    tool_use_id: `toolu_01${randomBytes(11).toString('hex')}`, duration_ms: 4,
    ...(refused ? { error: text, is_interrupt: false } : { tool_response: res.content }),
  })
  await drainStaging(w)
  w.u33Call = { tool, args, text }
  return { text, refused }
}
/** The one echo of the call in the main checkout's trail, as a reader gets it, and its stored text. */
async function echoInTrail(w: W): Promise<{ shown: string; stored: string }> {
  const trail = parseTool(await w.client!.callTool({ name: 'treecontext_export', arguments: { writer: 'main' } }))
  const echoes = (trail['nodes'] as Array<{ nodeId: string; content: string; metadata: Record<string, unknown> | null }>).filter((n) => n.metadata?.['tool_name'] === echoTool(w.u33Call!.tool))
  expect(echoes, 'the trail lists one echo of the call').toHaveLength(1)
  return { shown: echoes[0]!.content, stored: rawJournal(w).find((n) => n.nodeId === echoes[0]!.nodeId)!.content }
}

export function closedReplySteps(reg: Registry<W>): void {
  reg.define(/^a store holding the client's side call "([^"]+)", and an agent on Claude Code whose hooks journal its calls$/, async (w: W, side: unknown) => {
    await openCaptureWorld(w)
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    w.u33Side = String(side)
    await w.store!.insert(w.u33Side, { metadata: { source: 'auto-capture', role: 'assistant', session_id: w.sessionId, kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER } })
    await mcpOver(w, { ccSessionId: w.sessionId!, projectDir: w.proj! })
  })
  reg.define(/^the agent asks treecontext for (.+), and the hook journals the call's echo and the drain lands it$/, async (w: W, what: unknown) => {
    const read = READS[String(what)]
    expect(read, `the table's row "${String(what)}" has no call here`).toBeDefined()
    await read!.before?.(w)
    const { refused } = await askAndJournal(w, read!.tool, read!.args)
    expect(refused, w.u33Call!.text).toBe(read!.isError)
  })
  reg.define(/^the main checkout's trail shows the echo with the words the server answered: "(.+)"$/, async (w: W, words: unknown) => {
    expect(w.u33Call!.text, 'the server said them').toContain(String(words))
    const { shown, stored } = await echoInTrail(w)
    expect(shown, 'shown as stored').toBe(stored)
    expect(shown.slice(shown.indexOf('\nOutput:\n')), 'the reply is in it whole').toContain(w.u33Call!.text)
  })
  reg.define(/^none of the side call's words are in it$/, async (w: W) => {
    const { shown } = await echoInTrail(w)
    for (const word of ['bandicoot table, then', 'wallaroo']) expect(w.u33Side, 'the control').toContain(word)
    for (const word of ['bandicoot table, then', 'wallaroo']) expect(shown).not.toContain(word)
  })
  reg.define(/^the agent looks up the key "([^"]+)" of the run "([^"]+)", and the hook journals the call's echo and the drain lands it$/, async (w: W, key: unknown, run: unknown) => {
    const text = 'CHECKPOINT: the numbat export is half written'
    await w.client!.callTool({ name: 'treecontext_insert', arguments: { content: text, metadata: { kind: 'checkpoint', run: String(run), key: String(key) } } })
    await askAndJournal(w, 'treecontext_query', { key_lookup: { run: String(run), key: String(key) } })
    expect(w.u33Call!.text, 'the reply holds an entry\'s text').toContain(text)
  })
  reg.define(/^the main checkout's trail shows the echo's input as journaled, and in its reply's place the line "(\(not shown: .+\))"$/, async (w: W, line: unknown) => {
    const { shown, stored } = await echoInTrail(w)
    expect(stored, 'the stored bytes hold the reply').toContain('half written')
    expect(shown).toBe(`${stored.slice(0, stored.indexOf('\nOutput:\n'))}\nOutput:\n${String(line)}`)
  })
}
