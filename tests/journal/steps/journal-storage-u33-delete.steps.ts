/**
 * Unit u33-tool-words: what a delete leaves behind, and what the tool says
 * of it. D1869, the record of the call that wrote the deleted entry; D1870,
 * the entries it had superseded, which stay retired. For D1869 the
 * calls go through the real server, each one's PostToolUse payload is made
 * of the server's actual reply (tests/helpers/echo-capture.ts) and handed
 * to the real hook process, the production drain journals it, and the
 * journal is read raw through a handle of its own.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type CaptureWorld, openCaptureWorld, drainStaging, rawJournal, runHook, spawnHook } from '../capture-harness.js'
import { mcpOver, openLiveStore, parseTool, rawAll } from '../world.js'
import { callEchoed, echoTool, ftsNodeIds } from '../../helpers/echo-capture.js'
import type { StorageWorld } from './journal-storage.steps.js'

interface Deleted { noteId: string; mark: string; reply?: Record<string, unknown> }
/** D1870: the two entries, the older one's stored row before the delete, the reply, and what the last insert answered. */
interface Replaced { older: string; newer: string; rowBefore: string; reply?: Record<string, unknown>; again?: Record<string, unknown> }
type W = StorageWorld & CaptureWorld & { u33?: Deleted; u33Plans?: Replaced }

/** The tool of every row that holds `word` anywhere in its stored text, read
 *  raw, in name order; a note has none. */
const holding = (w: W, word: string): string[] =>
  rawJournal(w).filter((n) => n.content.includes(word)).map((n) => String(n.metadata['tool_name'] ?? 'a note')).sort()

/** A call the agent makes, and the client's hook journaling it: no call of
 *  the D1869 scenario goes unrecorded, since the client's hooks see each. */
async function callJournaled(w: W, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { payload, response } = await callEchoed(w, w.client!, tool, args, w.sessionId!)
  spawnHook(w, 'post-tool-use', payload)
  await drainStaging(w)
  return response
}

export function deleteWordsDefiner(reg: Registry<W>): void {
  reg.define(/^a note "(.+)" that an agent wrote with treecontext_insert and found again by a search, on a client whose hooks journal its calls$/, async (w: W, words) => {
    await openCaptureWorld(w)
    // The session is registered as the client's own start registers it.
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    await mcpOver(w, { ccSessionId: w.sessionId!, claudeCwd: w.proj!, info: { storePath: w.dbPath! } })
    const said = String(words).split(' ')
    const noteId = String((await callJournaled(w, 'treecontext_insert', { content: String(words) }))['node_id'])
    w.u33 = { noteId, mark: said.at(-1)! }
    // The search names other words of the note, so its record holds the
    // mark by what the reply showed and not by what was asked.
    const found = await callJournaled(w, 'treecontext_query', { query: said.slice(1, 3).join(' ') })
    expect((found['results'] as Array<{ nodeId: string }>).map((r) => r.nodeId), 'the search showed the note').toContain(noteId)
    expect(holding(w, w.u33.mark), 'the note and the records of the two calls').toEqual(['a note', echoTool('treecontext_insert'), echoTool('treecontext_query')])
  })
  reg.define(/^the agent deletes the note by its id$/, async (w: W) => {
    w.u33!.reply = await callJournaled(w, 'treecontext_delete', { node_id: w.u33!.noteId })
  })
  reg.define(/^the note is gone, a search for "(.+)" finds nothing, and the journal's records of those two calls hold the words$/, async (w: W, word) => {
    const d = w.u33!
    expect(d.reply!['deleted']).toBe(true)
    expect(rawJournal(w).some((n) => n.nodeId === d.noteId), 'the note is still there').toBe(false)
    expect(ftsNodeIds(w.dbPath!, String(word)), 'the index still finds the words').toEqual([])
    expect(holding(w, String(word)), 'what still holds the words').toEqual([echoTool('treecontext_insert'), echoTool('treecontext_query')])
    // The check's own search, through the library: no call for a hook to see.
    expect(await w.store!.query(String(word), { topK: 20 }), 'a search found the words').toEqual([])
  })
  reg.define(/^the delete tool's description says that the records of such calls keep the text, and that listing them writes it into one more$/, async (w: W) => {
    const text = (await w.client!.listTools()).tools.find((t) => t.name === 'treecontext_delete')!.description!
    expect(text).toMatch(/the record of the call that wrote it, and of any call whose reply showed it, keeps the text/)
    // The last word on it: no promise follows that the text can be removed,
    // which the step after this one shows to be false.
    expect(text).toMatch(/keeps the text; listing those records with treecontext_export writes the text into one more\.$/)
  })
  reg.define(/^the agent lists its own records to find them$/, async (w: W) => {
    const trail = await callJournaled(w, 'treecontext_export', { writer: 'main' })
    const shown = (trail['nodes'] as Array<{ content: string; metadata: Record<string, unknown> | null }>).filter((n) => n.content.includes(w.u33!.mark))
    expect(shown.map((n) => n.metadata?.['tool_name']).sort(), 'the trail shows both records with the words').toEqual([echoTool('treecontext_insert'), echoTool('treecontext_query')])
  })
  reg.define(/^the journal's record of that listing holds the words too$/, (w: W) => {
    expect(holding(w, w.u33!.mark)).toEqual([echoTool('treecontext_export'), echoTool('treecontext_insert'), echoTool('treecontext_query')])
  })
  const rowOf = (w: W, id: string): string => JSON.stringify(rawAll<Record<string, unknown>>(w, 'SELECT node_id, hex(content) AS content, metadata_json, updated_at FROM nodes WHERE node_id = ?', id))
  const pointersOf = async (w: W): Promise<Array<Record<string, unknown>>> =>
    (parseTool(await w.client!.callTool({ name: 'treecontext_status', arguments: { scope: 'all' } }))['resume_pointers'] ?? []) as Array<Record<string, unknown>>
  const plan = async (w: W, content: string, supersedes?: string[]): Promise<Record<string, unknown>> =>
    parseTool(await w.client!.callTool({ name: 'treecontext_insert', arguments: { content, metadata: { next_session: true }, ...(supersedes ? { supersedes } : {}) } }))
  reg.define(/^a resume pointer "(.+)" that the resume pointer "(.+)" replaced$/, async (w: W, one, two) => {
    await openLiveStore(w)
    await mcpOver(w)
    const older = String((await plan(w, String(one)))['node_id'])
    const second = await plan(w, String(two), [older])
    expect(second['superseded'], 'the newer plan retired the older').toEqual([older])
    const newer = String(second['node_id'])
    expect((await pointersOf(w)).map((p) => p['node_id'])).toEqual([newer])
    w.u33Plans = { older, newer, rowBefore: rowOf(w, older) }
  })
  reg.define(/^the agent deletes the (?:newer plan|correction) by its id$/, async (w: W) => {
    w.u33Plans!.reply = parseTool(await w.client!.callTool({ name: 'treecontext_delete', arguments: { node_id: w.u33Plans!.newer } }))
  })
  const namesTheOlder = (w: W): string => {
    const r = w.u33Plans!.reply!
    expect(r['deleted']).toBe(true)
    expect(r['node_id']).toBe(w.u33Plans!.newer)
    expect(r['left_retired']).toEqual([w.u33Plans!.older])
    expect(String(r['left_retired_note'])).toMatch(/stay retired/)
    return String(r['left_retired_note'])
  }
  reg.define(/^the reply names the older plan, says it stays retired, and says that its text inserted again as a next step brings it back$/, (w: W) => {
    expect(namesTheOlder(w)).toMatch(/To bring a plan back, insert its text again with metadata\.next_session=true from the lane it was written in, or write it in new words from another\./)
  })
  reg.define(/^the reply names the older note, says it stays retired, and says that its own text again leaves it so and new words bring it back$/, (w: W) => {
    expect(namesTheOlder(w)).toMatch(/To bring a plain note back, write it in new words: .*inserting that text again writes no new entry and leaves it retired\./)
  })
  reg.define(/^the older plan is untouched in the store, and status lists no resume pointer$/, async (w: W) => {
    expect(rowOf(w, w.u33Plans!.older), 'the delete changed the older plan').toBe(w.u33Plans!.rowBefore)
    expect(await pointersOf(w)).toEqual([])
  })
  reg.define(/^the agent writes "(.+)" again as its next step$/, async (w: W, text) => { await plan(w, String(text)) })
  reg.define(/^status lists that plan, and no other$/, async (w: W) => {
    expect((await pointersOf(w)).map((p) => p['preview'])).toEqual(['Plan one: the importer first, next the exporter'])
  })
  const note = async (w: W, content: string, supersedes?: string[]): Promise<Record<string, unknown>> =>
    parseTool(await w.client!.callTool({ name: 'treecontext_insert', arguments: { content, ...(supersedes ? { supersedes } : {}) } }))
  const markedBy = (w: W, id: string): unknown => rawAll<{ by: unknown }>(w, "SELECT json_extract(metadata_json, '$.superseded_by') AS by FROM nodes WHERE node_id = ?", id)[0]!.by
  const entries = (w: W): number => rawAll<{ n: number }>(w, 'SELECT COUNT(*) AS n FROM nodes')[0]!.n
  reg.define(/^a note "(.+)" that the note "(.+)" corrected$/, async (w: W, one, two) => {
    await openLiveStore(w)
    await mcpOver(w)
    const older = String((await note(w, String(one)))['node_id'])
    const second = await note(w, String(two), [older])
    expect(second['superseded'], 'the correction retired the older note').toEqual([older])
    w.u33Plans = { older, newer: String(second['node_id']), rowBefore: rowOf(w, older) }
  })
  reg.define(/^the agent writes the note "(.+)" again$/, async (w: W, text) => {
    expect(entries(w), 'the older note alone is left').toBe(1)
    w.u33Plans!.again = await note(w, String(text))
  })
  reg.define(/^no new entry is written, and the older note is still marked as superseded by the deleted one$/, (w: W) => {
    expect(w.u33Plans!.again!['node_id']).toBe(w.u33Plans!.older)
    expect(entries(w)).toBe(1)
    expect(rowOf(w, w.u33Plans!.older), 'the older note changed').toBe(w.u33Plans!.rowBefore)
    expect(markedBy(w, w.u33Plans!.older)).toBe(w.u33Plans!.newer)
  })
  reg.define(/^the agent writes the note in new words, "(.+)"$/, async (w: W, text) => { w.u33Plans!.again = await note(w, String(text)) })
  reg.define(/^a new entry holds them, and nothing marks it as superseded$/, (w: W) => {
    const id = String(w.u33Plans!.again!['node_id'])
    expect(id).not.toBe(w.u33Plans!.older)
    expect(entries(w)).toBe(2)
    expect(markedBy(w, id)).toBeNull()
  })
}
