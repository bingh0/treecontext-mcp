/**
 * Unit u33-tool-words: what a delete leaves behind, and what the tool says
 * of it. D1869, the record of the call that wrote the deleted entry; the
 * calls go through the real server, each one's PostToolUse payload is made
 * of the server's actual reply (tests/helpers/echo-capture.ts) and handed
 * to the real hook process, the production drain journals it, and the
 * journal is read raw through a handle of its own.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type CaptureWorld, openCaptureWorld, drainStaging, rawJournal, runHook, spawnHook } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { callEchoed, echoTool, ftsNodeIds } from '../../helpers/echo-capture.js'
import type { StorageWorld } from './journal-storage.steps.js'

interface Deleted { noteId: string; words: string; mark: string; recordId?: string; reply?: Record<string, unknown> }
type W = StorageWorld & CaptureWorld & { u33?: Deleted }

/** Every row that holds `word` anywhere in its stored text, read raw. */
const holding = (w: W, word: string): Array<{ nodeId: string; tool: unknown }> =>
  rawJournal(w).filter((n) => n.content.includes(word)).map((n) => ({ nodeId: n.nodeId, tool: n.metadata['tool_name'] }))

export function deleteWordsDefiner(reg: Registry<W>): void {
  reg.define(/^a note "(.+)" that an agent wrote with treecontext_insert on a client whose hooks journal its calls$/, async (w: W, words) => {
    await openCaptureWorld(w)
    // The session is registered as the client's own start registers it.
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    const client = await mcpOver(w, { ccSessionId: w.sessionId!, claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
    const { payload, response } = await callEchoed(w, client, 'treecontext_insert', { content: String(words) }, w.sessionId!)
    spawnHook(w, 'post-tool-use', payload)
    await drainStaging(w)
    w.u33 = { noteId: String(response['node_id']), words: String(words), mark: String(words).split(' ').at(-1)! }
    expect(holding(w, w.u33.mark).map((r) => r.tool).sort(), 'the note and the record of its call').toEqual([echoTool('treecontext_insert'), undefined].sort())
  })
  reg.define(/^the agent deletes the note by its id$/, async (w: W) => {
    const { payload, response } = await callEchoed(w, w.client!, 'treecontext_delete', { node_id: w.u33!.noteId }, w.sessionId!)
    spawnHook(w, 'post-tool-use', payload)
    await drainStaging(w)
    w.u33!.reply = response
  })
  reg.define(/^the note is gone, a search for "(.+)" finds nothing, and the journal's record of the call that wrote it holds the words$/, async (w: W, word) => {
    const d = w.u33!
    expect(d.reply!['deleted']).toBe(true)
    expect(rawJournal(w).some((n) => n.nodeId === d.noteId), 'the note is still there').toBe(false)
    expect(ftsNodeIds(w.dbPath!, String(word)), 'the index still finds the words').toEqual([])
    const left = holding(w, String(word))
    expect(left.map((r) => r.tool), 'what still holds the words').toEqual([echoTool('treecontext_insert')])
    d.recordId = left[0]!.nodeId
    const found = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query: String(word), scope: 'all', conversation_window: 0 } }))
    expect(found['results'], 'a search found the words').toEqual([])
  })
  reg.define(/^the delete tool's description says that the record of the call keeps the text, and names the way to find it$/, async (w: W) => {
    const text = (await w.client!.listTools()).tools.find((t) => t.name === 'treecontext_delete')!.description!
    expect(text).toMatch(/record of the call that wrote it/)
    expect(text).toMatch(/keeps? (the|its) text/)
    expect(text).toMatch(/delete (that|those) (entry|entries) too/)
    expect(text).toContain('treecontext_export')
  })
  reg.define(/^the agent finds that record in its own trail and deletes it by its id$/, async (w: W) => {
    // The road the description names, walked as an agent walks it.
    const trail = parseTool(await w.client!.callTool({ name: 'treecontext_export', arguments: { writer: 'main' } }))
    const mine = (trail['nodes'] as Array<{ nodeId: string; content: string }>).filter((n) => n.content.includes(w.u33!.mark))
    expect(mine.map((n) => n.nodeId), 'the trail lists the record').toEqual([w.u33!.recordId])
    const reply = parseTool(await w.client!.callTool({ name: 'treecontext_delete', arguments: { node_id: mine[0]!.nodeId } }))
    expect(reply['deleted']).toBe(true)
  })
  reg.define(/^no entry of the journal holds the words$/, (w: W) => {
    expect(rawJournal(w).length, 'the delete\'s own record is still there, so the read has something to read').toBeGreaterThan(0)
    expect(holding(w, w.u33!.mark)).toEqual([])
  })
}
