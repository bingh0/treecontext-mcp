/**
 * Unit u25-packet-chapter (D1830): a session's packet after a /clear keeps
 * its own chapter when another session of its checkout retired it, with one
 * line naming the entry that replaced it.
 *
 * Both sessions are started by the real SessionStart hook in a git checkout,
 * so the registry places each in the main lane; each chapter is written
 * through the server's own insert tool by a client under its session's id,
 * so the supersession passes the store's lane rule (D169) and carries the
 * store's stamps; the /clear is the real hook's, reading the predecessor from
 * the pid beacon; status is the server's tool, and the fresh start is the
 * real hook's again. Nothing here writes a row or a registration by hand.
 */
import { randomBytes } from 'node:crypto'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { writeSessionBeacon } from '../../../src/session-beacon.js'
import { hookJson, runHook } from '../capture-harness.js'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { clear, lines, mcpNote, now } from './journal-reorientation.steps.js'
import { openGitWorld, type OrchestrationWorld } from './journal-orchestration.steps.js'

interface Written { session: string; id: string; text: string }
interface OwnChapter {
  first?: Written
  second?: Written
  /** The id the first session has after its /clear. */
  cleared?: string
}
type W = OrchestrationWorld & { own?: OwnChapter }

const metaOf = (w: W, id: string): Record<string, unknown> =>
  JSON.parse(rawAll<{ m: string }>(w, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', id)[0]!.m) as Record<string, unknown>

/** A chapter summary by `session`'s agent, through the insert tool. */
async function chapterBy(w: W, session: string, text: string, at: number, supersedes?: string[]): Promise<{ written: Written; reply: Record<string, unknown> }> {
  w.sessionId = session
  const reply = await mcpNote(w, text, { next_session: true }, { at, ...(supersedes ? { supersedes } : {}) })
  // The store's own reading of the writer: the checkout's main agent, exactly.
  expect(reply).toMatchObject({ writer: 'main', writer_src: 'self' })
  return { written: { session, id: String(reply['node_id']), text }, reply }
}

export function ownChapterSteps(reg: Registry<W>): void {
  reg.define(/^two sessions in the main checkout, the first holding a live chapter summary "([^"]+)"$/, async (w: W, text$: unknown) => {
    await openGitWorld(w)
    const firstSession = w.sessionId!
    const { written } = await chapterBy(w, firstSession, String(text$), now() - 7200)
    // The second session, by the real SessionStart hook, in the same checkout.
    const secondSession = `cc-${randomBytes(6).toString('hex')}`
    w.sessionId = secondSession
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', cwd: w.repo! })
    expect(metaOf(w, written.id)).toMatchObject({ next_session: true, _cc_session_id: firstSession })
    w.own = { first: written, second: { session: secondSession, id: '', text: '' } }
  })
  reg.define(/^the second session's agent writes a chapter summary "([^"]+)" that supersedes the first session's chapter$/, async (w: W, text$: unknown) => {
    const { first, second } = w.own!
    const { written, reply } = await chapterBy(w, second!.session, String(text$), now() - 3600, [first!.id])
    // A retirement, not a reference: the two sessions are one lane's writer.
    expect(reply['superseded']).toEqual([first!.id])
    const retired = metaOf(w, first!.id)
    expect(retired['superseded_by']).toBe(written.id)
    expect(retired['next_session']).toBeUndefined()
    expect(metaOf(w, written.id)).toMatchObject({ next_session: true, _cc_session_id: second!.session })
    w.own!.second = written
  })
  reg.define(/^the developer types \/clear in the first session and sends the next prompt$/, (w: W) => {
    const { first } = w.own!
    // The process the /clear runs in is the first session's (the beacon names it).
    writeSessionBeacon(w.dbPath!, process.pid, first!.session, w.repo!, { rewrite: true })
    w.sessionId = first!.session
    clear(w)
    expect(w.sessionId).not.toBe(first!.session)
    w.own!.cleared = w.sessionId!
  })
  reg.define(/^the packet handed to the first session's agent opens with "([^"]+)"$/, (w: W, text$: unknown) => {
    const { first } = w.own!
    expect(String(text$)).toBe(first!.text)
    expect(lines(w.packet!)[0]).toBe(`Chapter summary, 2 hours old (id ${first!.id}): ${first!.text}`)
  })
  reg.define(/^the next line names the second session's chapter by its id, age and first line "([^"]+)", and asks the agent to read it before resuming$/, (w: W, text$: unknown) => {
    const { first, second, cleared } = w.own!
    expect(String(text$)).toBe(second!.text)
    const line = lines(w.packet!)[1]!
    // The age is the hook's own reading of a chapter dated an hour back.
    const m = /^ {2}replaced in the lane's list by: chapter summary (\S+), main, (\d+) minutes old: "([^"]*)"\. Read it before you resume\.$/.exec(line)
    expect(m, line).not.toBeNull()
    expect(m![1]).toBe(second!.id)
    expect(Number(m![2])).toBeGreaterThanOrEqual(60)
    expect(Number(m![2])).toBeLessThanOrEqual(62)
    expect(m![3]).toBe(second!.text)
    // An entry and a writer, never a session: no id of either session is on it.
    for (const session of [first!.session, second!.session, cleared!]) expect(line.includes(session), `${line} names the session ${session}`).toBe(false)
    // Then the chapter's own referrers, as every packet has them.
    expect(lines(w.packet!)[2]!.startsWith('  referenced by: ')).toBe(true)
  })
  reg.define(/^the developer calling status sees "([^"]+)" as the lane's live chapter$/, async (w: W, text$: unknown) => {
    const { first, second, cleared } = w.own!
    expect(String(text$)).toBe(second!.text)
    // From either session: the first as it is after its /clear, and the second.
    for (const session of [cleared!, second!.session]) {
      const client = await mcpOver(w, { ccSessionId: session, projectDir: w.repo! })
      const panel = parseTool(await client.callTool({ name: 'treecontext_status', arguments: {} }))
      const pointers = (panel['resume_pointers'] as Array<{ node_id: string; kind: string; preview: string }> | undefined) ?? []
      expect(pointers.map((p) => [p.node_id, p.kind, p.preview]), `status by ${session}`).toEqual([[second!.id, 'chapter summary', second!.text]])
      expect(pointers.some((p) => p.node_id === first!.id)).toBe(false)
    }
  })
  reg.define(/^a session then starting in the main checkout is handed "([^"]+)" as the main lane's own chapter summary$/, (w: W, text$: unknown) => {
    const { first, second } = w.own!
    expect(String(text$)).toBe(second!.text)
    w.sessionId = `cc-${randomBytes(6).toString('hex')}`
    const out = hookJson(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', cwd: w.repo! }).stdout)
    const packet = lines(String((out?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext'] ?? ''))
    const own = packet.filter((l) => l.startsWith("The main lane's own chapter summary, "))
    expect(own, packet.join('\n')).toHaveLength(1)
    expect(own[0]).toContain(`(id ${second!.id}): ${second!.text}`)
    // The lane's live chapter alone: the retired one and the line about it
    // belong to the first session's packet after its /clear, which carried
    // both (the two steps above).
    expect(packet.some((l) => l.includes(first!.id)), packet.join('\n')).toBe(false)
    expect(packet.filter((l) => l.startsWith('  replaced in the lane')), packet.join('\n')).toEqual([])
  })
}
