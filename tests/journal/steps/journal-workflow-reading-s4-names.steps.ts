/**
 * journal-workflow-reading, unit s4-the-reply-names (2026-12-26): where else a
 * search's reply tells a session's own agent to look (D1925, D1926, D1927),
 * from the first workflow of r-search-3 (Claude Code 2.1.332, lines 0 to 44).
 *
 * Its two default subagents each read `phrase.txt` ("amber gasket mismatch")
 * and echoed it. The developer never typed the phrase and neither did the main
 * agent, so the main lane holds none of its words: the one kind of recording
 * in which a trail holds words the session's own prompt does not. Replayed
 * through the commands install wires; the main agent's notes are written
 * through this build's server, their echo fired as Claude Code fires it, with
 * no subagent live. For the orientation search one line is changed, and said
 * to be: what the second subagent's echo printed.
 */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging, rawJournal, runHook, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { ORIENTATION_QUERY } from '../../../src/orientation-query.js'
import { COUNT_LINE_KEY, IN_THIS_LANE, SET_ASIDE_KEY, TRAILS_KEY, TRAILS_SAY, WORDS_KEY } from '../../../src/search-aside.js'

const PHRASE = 'amber gasket mismatch'
/** The recording's lines: the second subagent's echo, and the last before the developer's next turn. */
const ECHO_2 = 31
const LAST = 44

type Reply = Record<string, unknown>
type Hit = { nodeId: string; content: string }
interface NamesWorld extends CaptureWorld {
  s4?: { session: string; run: string; helpers: string[]; notes: Map<string, string>; reply?: Reply }
}

const state = (w: NamesWorld): NonNullable<NamesWorld['s4']> => {
  expect(w.s4, 'the recording is not replayed yet').toBeDefined()
  return w.s4!
}

/** The rows whose index holds a word, each with the agent that wrote it: read from the index itself. */
const holding = (w: NamesWorld, word: string): Array<{ id: string; agent: string | null }> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    return db.prepare("SELECT n.node_id AS id, json_extract(n.metadata_json, '$._writer_agent_id') AS agent FROM nodes_fts JOIN nodes n ON n.rowid = nodes_fts.rowid WHERE nodes_fts MATCH ?").all(`"${word}"`) as Array<{ id: string; agent: string | null }>
  } finally { db.close() }
}

const replayed = async (w: NamesWorld, printed?: string): Promise<void> => {
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', 'r-search-3.ndjson')
  const echo = events[ECHO_2]!
  expect(echo).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: PHRASE } })
  if (printed !== undefined) echo['tool_response'] = { ...(echo['tool_response'] as object), stdout: printed }
  replayRecordedSession(w, events, { lines: (l) => l <= LAST })
  await drainStaging(w)
  const launch = events.slice(0, LAST).find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')!
  w.s4 = {
    session: String(events[0]!['session_id']), run: workflowLaunchOf(launch['tool_name'], launch['tool_response'])!.run, notes: new Map(),
    helpers: events.slice(0, LAST).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])),
  }
  expect(w.s4.helpers).toHaveLength(2)
}

const note = async (w: NamesWorld, text: string): Promise<void> => {
  const s = state(w)
  const client = w.client ?? await mcpOver(w, { ccSessionId: s.session })
  const input = { content: text }
  const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
  expect(parseTool(res)).toMatchObject({ writer: 'main' })
  runHook(w, 'post-tool-use', {
    session_id: s.session, transcript_path: join(w.proj!, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
    tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: (res as { content: unknown }).content,
  })
  await drainStaging(w)
  s.notes.set(text, String(parseTool(res)['node_id']))
}

const search = async (w: NamesWorld, query: string, top_k: number): Promise<void> => {
  const s = state(w)
  s.reply = parseTool(await (w.client ?? await mcpOver(w, { ccSessionId: s.session })).callTool({ name: 'treecontext_query', arguments: { query, top_k } }))
  expect(s.reply['scope']).toMatchObject({ lane: 'main' })
}
const ids = (w: NamesWorld): string[] => (state(w).reply!['results'] as Hit[]).map((h) => h.nodeId)
const lanesOf = (w: NamesWorld): Reply[] => (state(w).reply![TRAILS_KEY] as { lanes: Reply[] } | undefined)?.lanes ?? []

export const workflowReadingS4NamesDefiner = (reg: Registry<NamesWorld>): void => {
  reg.define(/^a finished workflow run of 2 subagents, each of which read "amber gasket mismatch" from a file and echoed it, no row of the main agent's holding any of the three words$/, async (w: NamesWorld) => {
    await replayed(w)
    const s = state(w)
    for (const word of PHRASE.split(' ')) expect([...new Set(holding(w, word).map((r) => r.agent))].sort(), word).toEqual([...s.helpers].sort())
  })
  reg.define(/^a finished workflow run of 2 subagents, one of which holds the words of the orientation search in a tool call's output$/, async (w: NamesWorld) => {
    await replayed(w, ORIENTATION_QUERY)
  })
  reg.define(/^the main agent's notes "([^"]+)" and "([^"]+)"$/, async (w: NamesWorld, a: unknown, b: unknown) => {
    await note(w, String(a)); await note(w, String(b))
  })
  reg.define(/^the main agent's notes "([^"]+)", "([^"]+)" and "([^"]+)"$/, async (w: NamesWorld, a: unknown, b: unknown, c: unknown) => {
    for (const t of [a, b, c]) await note(w, String(t))
  })
  reg.define(/^the main agent's note "([^"]+)", its lane holding no row with more of those words than that tool call$/, async (w: NamesWorld, text: unknown) => {
    await note(w, String(text))
    const s = state(w)
    // Counted in the index: that call holds every word, and no row of the main agent's or report of a helper's holds as many.
    const held = new Map<string, { agent: string | null; n: number }>()
    const words = [...new Set(ORIENTATION_QUERY.toLowerCase().match(/[a-z]+/g)!)]
    for (const word of words) for (const r of holding(w, word)) held.set(r.id, { agent: r.agent, n: (held.get(r.id)?.n ?? 0) + 1 })
    const best = (own: boolean): number => Math.max(0, ...[...held.values()].filter((r) => (r.agent === s.helpers[1]) !== own).map((r) => r.n))
    expect(best(false)).toBe(words.length)
    expect(best(true)).toBeLessThan(words.length)
  })
  reg.define(/^the main agent searches "([^"]+)" for a page of two$/, async (w: NamesWorld, query: unknown) => { await search(w, String(query), 2) })
  reg.define(/^the main agent makes the orientation search the instructions name, for a page of two$/, async (w: NamesWorld) => {
    await search(w, ORIENTATION_QUERY, 2)
    expect(ids(w).length, 'the search has hits').toBeGreaterThan(0)
  })

  reg.define(/^the main agent's search reply returns those two notes as its hits$/, (w: NamesWorld) => {
    expect(ids(w).sort()).toEqual([...state(w).notes.values()].sort())
  })
  reg.define(/^the main agent's search reply returns the first two of those notes as its hits$/, (w: NamesWorld) => {
    expect(ids(w).sort()).toEqual([...state(w).notes.values()].slice(0, 2).sort())
  })
  reg.define(/^the search reply names the 2 subagents' lanes, each with its run, the way to search that one lane and the way to read the run, and says that its best entry holds 3 of the 3 words searched for$/, async (w: NamesWorld) => {
    const s = state(w)
    const lanes = lanesOf(w)
    expect(lanes.map((l) => l['agent_id']).sort()).toEqual([...s.helpers].sort())
    for (const l of lanes) {
      expect(l).toMatchObject({ run: s.run, holds: '3 of the 3 words', read_run: `treecontext_export with run "${s.run}"` })
      const best = rawJournal(w).find((n) => n.nodeId === l['best_entry'])!
      expect(best.metadata['_writer_agent_id']).toBe(l['agent_id'])
      for (const word of PHRASE.split(' ')) expect(holding(w, word).map((r) => r.id)).toContain(best.nodeId)
      // The way it gives, followed as given.
      const filter = /^treecontext_query with scope "all" and metadata_filter (\{.*\})$/.exec(String(l['search_lane']))![1]!
      const there = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query: PHRASE, scope: 'all', metadata_filter: JSON.parse(filter) as Reply } }))
      expect((there['results'] as Hit[]).map((h) => h.nodeId)).toContain(best.nodeId)
    }
  })
  reg.define(/^the search reply says nothing more of "amber", which no hit holds and those lanes do$/, (w: NamesWorld) => {
    const s = state(w)
    expect(holding(w, 'amber').some((r) => ids(w).includes(r.id))).toBe(false)
    expect(s.reply![WORDS_KEY]).toBeUndefined()
  })
  reg.define(/^the search reply counts no matches, in no trail and in no run$/, (w: NamesWorld) => {
    // All that it says of the trails, and all that it says of each lane: no number but how many of the words one entry holds.
    const trails = state(w).reply![TRAILS_KEY] as Reply
    expect([Object.keys(trails), trails['says']]).toEqual([['says', 'lanes'], TRAILS_SAY])
    for (const l of lanesOf(w)) expect(Object.keys(l).sort()).toEqual(['agent_id', 'best_entry', 'holds', 'label', 'read_run', 'run', 'search_lane'].filter((k) => k !== 'label' || l['label'] !== undefined))
  })
  reg.define(/^the search reply says that no hit holds "cookie", and names the note "the cookie store is rewritten" by its id, in the search's own lane$/, (w: NamesWorld) => {
    const s = state(w)
    expect(s.reply![WORDS_KEY]).toEqual([{ words: ['cookie'], best_entry: s.notes.get('the cookie store is rewritten'), lies: IN_THIS_LANE }])
  })
  reg.define(/^the search reply names no lane$/, (w: NamesWorld) => { expect(state(w).reply![TRAILS_KEY]).toBeUndefined() })
  reg.define(/^the search reply names no lane and no word, and ends with the line counting the lanes with no summary$/, (w: NamesWorld) => {
    const reply = state(w).reply!
    for (const k of [TRAILS_KEY, WORDS_KEY, SET_ASIDE_KEY]) expect(reply[k], k).toBeUndefined()
    for (const a of state(w).helpers) expect(JSON.stringify(reply)).not.toContain(a)
    expect(Object.keys(reply).at(-1)).toBe(COUNT_LINE_KEY)
    expect(reply[COUNT_LINE_KEY]).toBe("No subagent lane of this session's chain lacks a summary.")
  })
}
