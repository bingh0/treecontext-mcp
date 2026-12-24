/**
 * Antigravity CLI's echoes of treecontext calls (D1792, D1793, D1794), as
 * agy leaves them: a call journaled under agy's own `call_mcp_tool`, its
 * output read from agy's transcript, where agy writes two lines of its own
 * ahead of the server's text. The calls the recordings hold (an insert, a
 * refused export) are replayed as recorded; a call they do not hold is put in
 * a recorded call's place with what this build's server answered it
 * (`agyCalls` in tests/journal/standins.ts), through the commands of the
 * named hook install writes and the production drain. Temp homes only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Client } from '@modelcontextprotocol/client'
import { agyEventOf, agyMcpResult, recordedSession, replayRecordedSession } from './journal/standins.js'
import { openCaptureWorld, drainStaging, rawJournal, type CaptureWorld, type RawNode } from './journal/capture-harness.js'
import { mcpOver } from './journal/world.js'
import { ftsNodeIds } from './helpers/echo-capture.js'
import { composeToolEntry } from '../src/hooks/post-tool-use.js'
import {
  AGY_MCP_TOOL, ECHO_OUTPUT_FENCED_KEY, ECHO_OUTPUT_STAND_IN, IMPORT_INPUT_STAND_IN, REPLY_FENCE_KEY, REPLY_FROM_FILE_KEY, heldEchoView, replyFenceOf,
} from '../src/persistence/echo-index.js'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => { while (cleanups.length) { try { await cleanups.pop()!() } catch { /* gone */ } } })
const world = async (): Promise<CaptureWorld> => {
  const w = { defer: (fn: () => void | Promise<void>) => { cleanups.push(fn) } } as unknown as CaptureWorld
  await openCaptureWorld(w)
  return w
}
const SESSION = (): Array<Record<string, unknown>> => recordedSession('1.5.3', 'headless-session.ndjson', 'agy')
/** The recording's one call_mcp_tool that succeeded, and its place. */
const STEP = 8

/** One treecontext call made through this build's server and journaled as
 *  agy reports it: the row it leaves. */
async function agyCall(w: CaptureWorld, client: Client, tool: string, args: Record<string, unknown>): Promise<{ row: RawNode; reply: string }> {
  const before = new Set(rawJournal(w).map((r) => r.nodeId))
  const r = await client.callTool({ name: tool, arguments: args }) as { content: Array<{ text: string }>; isError?: boolean }
  const reply = r.content[0]!.text
  const events = SESSION()
  const at = events.findIndex((e) => agyEventOf(e) === 'PostToolUse' && e['stepIdx'] === STEP)
  replayRecordedSession(w, events, { lines: (l) => l === at || l === at + 1, agyCalls: { [STEP]: { tool, args, reply, refused: r.isError === true } } })
  await drainStaging(w)
  const rows = rawJournal(w).filter((x) => !before.has(x.nodeId) && x.metadata['tool_name'] === AGY_MCP_TOOL)
  expect(rows, tool).toHaveLength(1)
  expect(rows[0]!.content).toContain(`\nToolName:\n${tool}`)
  return { row: rows[0]!, reply }
}
const shownOf = (w: CaptureWorld, id: string): string => (JSON.parse(w.store!.exportJson({ nodeId: id })) as { nodes: Array<{ content: string }> }).nodes[0]!.content

describe('agy\'s echo of a read or an import says what the server said (D1793)', () => {
  it('a closed read is shown as stored, an opened one held; an import by path is shown, one by data held', async () => {
    const w = await world()
    const client = await mcpOver(w, { claudeCwd: w.proj!, projectDir: w.proj!, info: { storePath: w.dbPath! } })
    const note = String((JSON.parse(((await client.callTool({ name: 'treecontext_insert', arguments: { content: 'decision: the numbat ledger stays weekly', metadata: { type: 'decision' } } })) as { content: Array<{ text: string }> }).content[0]!.text) as { node_id: string }).node_id)
    const handoff = JSON.stringify({ format: 'treecontext-handoff', version: 1, nodes: [{ nodeId: 'p-1', content: 'plan: the wallaby branch is rebased', createdAt: 1_700_000_000, metadata: { source: 'agent', role: 'assistant' } }] })
    writeFileSync(join(w.proj!, 'plan.json'), handoff)

    for (const [tool, args] of [['treecontext_query', { query: 'numbat ledger' }], ['treecontext_export', { node_id: note }]] as Array<[string, Record<string, unknown>]>) {
      const { row, reply } = await agyCall(w, client, tool, args)
      expect((JSON.parse(reply) as Record<string, unknown>)[REPLY_FENCE_KEY], tool).toBe('closed')
      expect(row.metadata[ECHO_OUTPUT_FENCED_KEY], tool).toBe(true)
      expect(shownOf(w, row.nodeId), tool).toBe(row.content)
      expect(row.content, tool).toContain('the numbat ledger stays weekly')
    }
    const opened = await agyCall(w, client, 'treecontext_query', { query: 'numbat ledger', metadata_filter: { kind: 'client-side-call' } })
    expect((JSON.parse(opened.reply) as Record<string, unknown>)[REPLY_FENCE_KEY]).toBe('opened')
    expect(opened.row.metadata[ECHO_OUTPUT_FENCED_KEY]).toBeUndefined()
    expect(shownOf(w, opened.row.nodeId).endsWith(`\nOutput:\n${ECHO_OUTPUT_STAND_IN}`)).toBe(true)

    // A status says "closed" too, and names the store's own file: held by D1624's
    // rule on such files, which Claude Code's echo of a status is exempt from
    // (left as it is, for the owner: docs/build/beta.6/u20-agy-echoes.md).
    const status = await agyCall(w, client, 'treecontext_status', {})
    expect(status.row.metadata[ECHO_OUTPUT_FENCED_KEY]).toBe(true)
    expect(shownOf(w, status.row.nodeId).endsWith(`\nOutput:\n${ECHO_OUTPUT_STAND_IN}`)).toBe(true)

    const byPath = await agyCall(w, client, 'treecontext_import', { path: 'plan.json' })
    expect((JSON.parse(byPath.reply) as Record<string, unknown>)[REPLY_FROM_FILE_KEY]).toBe(true)
    expect(shownOf(w, byPath.row.nodeId)).toBe(byPath.row.content)
    const byData = await agyCall(w, client, 'treecontext_import', { data: handoff, label: 'plan.json' })
    expect(shownOf(w, byData.row.nodeId)).toBe(`Tool: ${AGY_MCP_TOOL}\nInput:\n${IMPORT_INPUT_STAND_IN}`)
  }, 120_000)

  // The rule's edges, on rows composed as the hook composes them.
  const args = (tool: string): Record<string, unknown> => ({ Arguments: tool === 'treecontext_import' ? { path: 'plan.json' } : { query: 'numbat' }, ServerName: 'treecontext', ToolName: tool })
  const viewOf = (tool: string, out: string): string | null => heldEchoView({ source: 'auto-capture', tool_name: AGY_MCP_TOOL, [ECHO_OUTPUT_FENCED_KEY]: true }, composeToolEntry(AGY_MCP_TOOL, args(tool), out).content)
  const CLOSED = JSON.stringify({ [REPLY_FENCE_KEY]: 'closed', results: [] }, null, 2)
  const FROM_FILE = JSON.stringify({ [REPLY_FROM_FILE_KEY]: true, imported_count: 1 }, null, 2)
  const [C, D] = agyMcpResult('').split('\n') as [string, string]

  it('only agy\'s two lines, whole and in order, are stepped over, and only once', () => {
    expect([C, D]).toEqual([expect.stringMatching(/^Created At: 2026-/), expect.stringMatching(/^Completed At: 2026-/)])
    for (const [tool, reply] of [['treecontext_query', CLOSED], ['treecontext_import', FROM_FILE]] as const) {
      expect(viewOf(tool, `${C}\n${D}\n${reply}`), `${tool}: control`).toBeNull()
      for (const [what, out] of Object.entries({
        'no lines': reply,
        'the second line missing': `${C}\n${reply}`,
        'the first line missing': `${D}\n${reply}`,
        'the lines the other way round': `${D}\n${C}\n${reply}`,
        'the first line twice': `${C}\n${C}\n${reply}`,
        'a moment with no zone': `${C.slice(0, -1)}\n${D}\n${reply}`,
        'a moment that is words': `${C}\nCompleted At: just now\n${reply}`,
        'words after a moment': `${C} (retried)\n${D}\n${reply}`,
        'another name': `${C.replace('Created', 'Started')}\n${D}\n${reply}`,
        'a third line': `${C}\n${D}\nCommand exited with code 0.\n${reply}`,
        'an empty line after them': `${C}\n${D}\n\n${reply}`,
        'a line ahead of them': `note\n${C}\n${D}\n${reply}`,
        // The server's text is a note's own words, made to look like agy's head.
        'a reply that begins as they do': `${C}\n${D}\n${C}\n${D}\n${reply}`,
        'agy\'s words for a refused call': agyMcpResult(reply, true),
      })) expect(viewOf(tool, out), `${tool}: ${what}`).not.toBeNull()
    }
    // A quoted value that holds the two lines and a word of its own gives none.
    expect(viewOf('treecontext_query', agyMcpResult(JSON.stringify({ results: [{ content: `x\nOutput:\n${C}\n${D}\n${CLOSED}` }] })))).not.toBeNull()
  })

  it('no other client\'s Output is stepped into', () => {
    const tool = 'mcp__treecontext__treecontext_query'
    const e = (out: string): string => composeToolEntry(tool, { query: 'numbat' }, out).content
    expect(replyFenceOf(tool, e(CLOSED)), 'control').toBe('closed')
    expect(replyFenceOf(tool, e(`${C}\n${D}\n${CLOSED}`))).toBeNull()
  })
})

describe('agy\'s echoes in the search index (D1792)', () => {
  it('the recorded insert and refused export are indexed by their tool line; the shell and file calls as before', async () => {
    const w = await world()
    replayRecordedSession(w, SESSION())
    await drainStaging(w)
    const calls = rawJournal(w).filter((r) => typeof r.metadata['tool_name'] === 'string')
    expect(calls).toHaveLength(6)
    const mcp = calls.filter((r) => r.metadata['tool_name'] === AGY_MCP_TOOL)
    expect(mcp).toHaveLength(2)
    for (const r of mcp) expect(r.metadata['_index_len']).toBe(`Tool: ${AGY_MCP_TOOL}`.length)
    const ids = mcp.map((r) => r.nodeId)
    // Words of the insert's note, of its reply, and of the refused export.
    for (const word of ['fixture', 'deduplicated', 'node_id', '06123fb1adc3416d894649a8ad427736']) {
      expect(mcp.some((r) => r.content.toLowerCase().includes(word)), word).toBe(true)
      expect(ftsNodeIds(w.dbPath!, word).filter((id) => ids.includes(id)), word).toEqual([])
    }
    expect(ftsNodeIds(w.dbPath!, AGY_MCP_TOOL)).toEqual(expect.arrayContaining(ids))
    for (const r of calls.filter((x) => !ids.includes(x.nodeId))) expect(r.metadata['_index_len'] === undefined || Number(r.metadata['_index_len']) > 100, String(r.metadata['tool_name'])).toBe(true)
  }, 120_000)

  it('a delete is found by the id it was given and not by its reply', async () => {
    const w = await world()
    const client = await mcpOver(w, { claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
    const { nodeId } = await w.store!.insert('scratch: the numbat ledger', { metadata: { type: 'scratch' } })
    const { row, reply } = await agyCall(w, client, 'treecontext_delete', { node_id: nodeId })
    expect(JSON.parse(reply)).toMatchObject({ deleted: true })
    expect(row.content.slice(0, Number(row.metadata['_index_len']))).toBe(`Tool: ${AGY_MCP_TOOL}\nInput:\nArguments.node_id:\n${nodeId}\nServerName:\ntreecontext\nToolName:\ntreecontext_delete`)
    expect(ftsNodeIds(w.dbPath!, nodeId)).toEqual([row.nodeId])
    expect(ftsNodeIds(w.dbPath!, 'deleted')).toEqual([])
  }, 120_000)
})

describe('a call agy\'s MCP server refused (D1794)', () => {
  it('is classed an error by agy\'s own words, and a call that succeeded is not', async () => {
    const w = await world()
    replayRecordedSession(w, SESSION())
    await drainStaging(w)
    const mcp = rawJournal(w).filter((r) => r.metadata['tool_name'] === AGY_MCP_TOOL)
    const classOf = (tool: string): unknown[] => mcp.filter((r) => r.content.includes(`\nToolName:\n${tool}`)).map((r) => [r.metadata['exit_type'], r.metadata['exit_by']])
    expect(classOf('treecontext_export')).toEqual([['error', 'text']])
    expect(classOf('treecontext_insert')).toEqual([['success', 'text']])
  }, 120_000)

  it('the same words inside a line, as a note that quotes them has them, make no error', async () => {
    const w = await world()
    const client = await mcpOver(w, { claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
    const { nodeId } = await w.store!.insert('note: agy wrote Encountered error in step execution: and stopped', { metadata: { type: 'finding' } })
    const { row } = await agyCall(w, client, 'treecontext_export', { node_id: nodeId })
    expect(row.content).toContain('agy wrote Encountered error in step execution: and stopped')
    expect([row.metadata['exit_type'], row.metadata['exit_by']]).toEqual(['success', 'text'])
  }, 120_000)
})
