/**
 * A live session of Claude Code 2.1.332 with THIS build installed
 * (live-caller.ndjson, a session typed by a script: sy run, a scratch home,
 * this build's own installer, a pass-through proxy in front of the server),
 * told call by call by the call's own record (D1240, D1350; item 3.18).
 *
 * The recording is the first run of the PreToolUse call-record hook on a real
 * client. Workflow `livecaller` (run `wf_19ab0cf7-12f`): two workflow
 * subagents each insert a note, pause, and search their own word and the
 * other's; the main agent searches once while both are in their pause. Seven
 * treecontext calls, each with its PreToolUse in the dump and its request in
 * `live-caller.mcp-requests.jsonl` (the `_meta` id `claudecode/toolUseId` is
 * the PreToolUse's `tool_use_id`, as `r-search-2` showed for 2.1.332).
 *
 * The session is replayed through the commands install wires, the
 * PreToolUse hooks among them, and each of the seven calls is made through
 * this build's server where its PreToolUse stands, with the REQUEST the
 * client sent (its name, its arguments and its `_meta` id), exactly as
 * search-caller-recorded.test.ts and insert-caller-recorded.test.ts do for
 * r-search-2 and r3/r4. What each reply names is held beside the reply the
 * recorded run's server gave (the PostToolUse's `tool_response`).
 *
 * Why the stored notes read `_writer_src` "echo" where the reply said
 * "call": the insert's reply says how the writer was told AT THE CALL (the
 * call's record, `call`); the call's own echo (the PostToolUse the client
 * sends after it) is then drained, and the echo heal (writer-heal.ts) sets
 * `_writer_src` `echo` on every row it confirms or corrects, with the writer
 * the echo names, whatever the stamp it replaces. So the stored `echo`
 * confirms the call's stamp and does not contradict it: the heal found the
 * same agent the record named, so it moved nothing and kept no
 * `_writer_stamped` (that key holds the record's stamp only where an echo
 * disagreed, as insert-caller-recorded.test.ts shows for a record and an echo
 * that do). D1350: "the call's echo still drains and confirms the stamp".
 * D802: a stamp told by the record is exact, and a note of an exact stamp
 * folds only into a row of its own lane: the two notes here are two lanes'
 * and fold into nothing, no twin.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, RECORDED_HOOK_EVENTS } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { CALL_RECORDS_DIR } from '../src/hooks/call-record.js'
import { TWIN_OF_KEY } from '../src/persistence/writer-heal.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const RUN = 'wf_19ab0cf7-12f'
const ONE = 'a8de38b913be7233a'
const TWO = 'a08ca6607e336ee5d'
const NOTE_ONE = 'alpha note from one about the quokka'
const NOTE_TWO = 'beta note from two about the narwhal'

/** The seven calls, by the 0-based line of their PreToolUse, in the order
 *  the client made them: report8-record.md's table. */
const CALLS = [
  { line: 12, id: 'toolu_01XF21gerBt8w45uvWGDjosZ', tool: 'treecontext_insert', agent: ONE },
  { line: 17, id: 'toolu_01VhBNbNx6gexmhVCGT91Eop', tool: 'treecontext_insert', agent: TWO },
  { line: 22, id: 'toolu_01Tr3uRXU9TP8QixPxqpfZk9', tool: 'treecontext_query', agent: null },
  { line: 32, id: 'toolu_01E4w3VQ6J4F5Cxn5pdWRPaN', tool: 'treecontext_query', agent: ONE },
  { line: 37, id: 'toolu_01DbcPqmJWE2TGBEZ77zLdbR', tool: 'treecontext_query', agent: TWO },
  { line: 39, id: 'toolu_014dTQWj8UewbbiGKJSPphoJ', tool: 'treecontext_query', agent: TWO },
  { line: 41, id: 'toolu_01YBnJxe81RhrYtkBSMyXtBC', tool: 'treecontext_query', agent: ONE },
] as const

interface Row { node_id: string; agent: string | null; writer: string | null; src: string | null; cls: string; stamped: string | null; twin: string | null; run: string | null }
const rowsOf = (w: CaptureWorld): Row[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    return db.prepare(
      `SELECT node_id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
              json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls, json_extract(metadata_json, '$._writer_stamped') AS stamped,
              json_extract(metadata_json, '$.${TWIN_OF_KEY}') AS twin, json_extract(metadata_json, '$._writer_run') AS run
         FROM nodes WHERE CAST(content AS TEXT) IN (?, ?) AND dedup_class != 'auto' ORDER BY created_at, rowid`,
    ).all(NOTE_ONE, NOTE_TWO) as unknown as Row[]
  } finally { db.close() }
}

/** The reply the recorded run's server gave a call: the PostToolUse's `tool_response`. */
const recordedReply = (events: Array<Record<string, unknown>>, id: string): Record<string, unknown> => {
  const post = events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === id)!
  return JSON.parse((post['tool_response'] as Array<{ text: string }>)[0]!.text) as Record<string, unknown>
}

/** The request the client sent for a call: name, arguments, `_meta`. */
const requestOf = (id: string): { name: string; arguments: Record<string, unknown>; _meta: Record<string, unknown> } => {
  const file = join(RECORDED_HOOK_EVENTS, '2.1.332', 'live-caller.mcp-requests.jsonl')
  const calls = readFileSync(file, 'utf8').trim().split('\n')
    .map((l) => (JSON.parse(l) as { request: { method?: string; params?: { name: string; arguments: Record<string, unknown>; _meta: Record<string, unknown> } } }).request)
    .filter((r) => r.method === 'tools/call')
  const found = calls.find((r) => r.params!._meta['claudecode/toolUseId'] === id)
  expect(found, `no request carries the id ${id}`).toBeDefined()
  return found!.params!
}

interface Made { line: number; reply: Record<string, unknown>; atCall: Row | null }

async function replayLive(): Promise<{ w: CaptureWorld; events: Array<Record<string, unknown>>; made: Made[] }> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', 'live-caller.ndjson')
  const session = String(events[0]!['session_id'])
  const client = await mcpOver(w, { ccSessionId: session, projectDir: w.proj!, info: { storePath: w.dbPath! } })
  const replies: Record<string, string> = {}
  let next = 0
  const replayTo = (to: number): void => {
    replayRecordedSession(w, events, { insertReplies: replies, lines: (l) => l >= next && l <= to })
    next = to + 1
  }
  const made: Made[] = []
  for (const c of CALLS) {
    const pre = events[c.line]!
    expect(pre, `line ${c.line}`).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: `mcp__treecontext__${c.tool}`, tool_use_id: c.id })
    expect(pre['agent_id'] ?? null, `line ${c.line}: the caller the client's own PreToolUse names`).toBe(c.agent)
    // The request the client sent is the one the hook saw.
    const req = requestOf(c.id)
    expect(req.name).toBe(c.tool)
    expect(req.arguments).toEqual(pre['tool_input'])
    replayTo(c.line)
    await drainStaging(w)
    const res = await client.callTool({ name: req.name, arguments: req.arguments as never, _meta: { 'claudecode/toolUseId': String(req._meta['claudecode/toolUseId']) } })
    if (c.tool === 'treecontext_insert') replies[c.id] = (res as { content: Array<{ text: string }> }).content[0]!.text
    const reply = parseTool(res)
    const atCall = c.tool === 'treecontext_insert' ? (rowsOf(w).find((r) => r.node_id === String(reply['node_id'])) ?? null) : null
    made.push({ line: c.line, reply, atCall })
  }
  replayTo(events.length - 1)
  await drainStaging(w)
  // Every call's record was taken by its call: none is left behind.
  const left = [join(dirname(w.dbPath!), CALL_RECORDS_DIR)].filter(existsSync).flatMap((d) => readdirSync(d))
  expect(left, 'records left behind').toEqual([])
  return { w, events, made }
}

describe('the seven treecontext calls of live-caller (2.1.332, this build installed), told by their call records', () => {
  it('each reply names the caller the client\'s PreToolUse names, as the recorded run\'s replies did, and each note lands in its writer\'s lane', async () => {
    const { w, events, made } = await replayLive()
    const at = (line: number): Made => made.find((m) => m.line === line)!
    const recorded = (id: string): Record<string, unknown> => recordedReply(events, id)

    // Calls 1 and 2: each subagent's insert names that subagent, at the call.
    for (const [line, agent, id] of [[12, ONE, CALLS[0].id], [17, TWO, CALLS[1].id]] as const) {
      const m = at(line)
      expect(m.reply, `line ${line}`).toMatchObject({ writer: `workflow-subagent@${agent}`, writer_src: 'call', deduplicated: false })
      const was = recorded(id)
      for (const key of ['writer', 'writer_src', 'deduplicated', 'drift_detected']) expect(m.reply[key], `line ${line}: ${key} as the recorded run's server said`).toEqual(was[key])
      // Its row is in its own lane at the call, before any echo drains.
      expect(m.atCall, `line ${line}`).toMatchObject({ agent, writer: `workflow-subagent@${agent}`, src: 'call', cls: 'curated_subagent', run: RUN })
    }

    // Call 3: the main agent's query, made while both subagents work: the main checkout's own lane.
    const main = at(22).reply
    const mainWas = recorded(CALLS[2].id)
    // D1610: the recording was made before the words named the lane's
    // one-hop reach; this build's words are the recorded ones and that
    // clause after them, the rest of the block as recorded.
    const scopeWas = mainWas['scope'] as Record<string, unknown>
    expect(main['scope'], 'the main agent is told by its record').toEqual({
      ...scopeWas,
      searched: `${String(scopeWas['searched'])}; and the entries its live resume pointers and briefs refer to, whichever lane holds them`,
    })
    expect((main['scope'] as Record<string, unknown>)['lane']).toBe('main')
    // Its two hits are its own prompt and its Workflow call, neither a subagent's note.
    const mainHits = (main['results'] as Array<{ nodeId: string; content: string }>)
    // The recorded text is scrubbed (the committed paths are shorter than the
    // recording's), so the preview's count of characters is left out of the comparison.
    const bare = (text: string): string => text.replace(/full content \d+ chars/, 'full content N chars')
    expect(mainHits.map((h) => bare(h.content)).sort(), 'the hits as the recorded run found them').toEqual((mainWas['results'] as Array<{ content: string }>).map((h) => bare(h.content)).sort())
    expect(mainHits).toHaveLength(2)
    const noteIds = [String(at(12).reply['node_id']), String(at(17).reply['node_id'])]
    for (const h of mainHits) expect(noteIds).not.toContain(h.nodeId)
    for (const h of mainHits) expect([NOTE_ONE, NOTE_TWO]).not.toContain(h.content)

    // Calls 4 to 7: each subagent's searches name that subagent and its own lane, the launch and the plan.
    const own: Array<[number, string, string, string]> = [[32, ONE, NOTE_ONE, CALLS[3].id], [37, TWO, NOTE_TWO, CALLS[4].id]]
    for (const [line, agent, note, id] of own) {
      const { reply } = at(line)
      expect(reply['scope'], `line ${line}`).toEqual(recorded(id)['scope'])
      expect((reply['scope'] as Record<string, unknown>)['writer']).toBe(`workflow-subagent@${agent}`)
      expect(String((reply['scope'] as Record<string, unknown>)['searched'])).toContain(`its own lane (workflow-subagent@${agent})`)
      const hits = reply['results'] as Array<{ content: string; metadata: Record<string, unknown> }>
      expect(hits.map((h) => h.content), `line ${line}: its own word finds its own note`).toEqual([note])
      expect(hits[0]!.metadata).toMatchObject({ _writer: `workflow-subagent@${agent}`, _writer_agent_id: agent, _writer_run: RUN })
    }
    for (const [line, agent, id] of [[39, TWO, CALLS[5].id], [41, ONE, CALLS[6].id]] as const) {
      const { reply } = at(line)
      expect(reply['scope'], `line ${line}`).toEqual(recorded(id)['scope'])
      expect((reply['scope'] as Record<string, unknown>)['writer']).toBe(`workflow-subagent@${agent}`)
      expect(reply['results'], `line ${line}: the other's word finds nothing in its lane`).toEqual([])
    }

    // The stored notes: one in each lane; the echo confirmed each call's stamp (see the head comment).
    const rows = rowsOf(w)
    expect(rows.map((r) => r.agent).sort()).toEqual([ONE, TWO].sort())
    for (const r of rows) {
      expect(r.writer).toBe(`workflow-subagent@${r.agent!}`)
      expect(r.src, 'the echo heal confirmed the call\'s stamp').toBe('echo')
      expect(r.stamped, 'the echo named the agent the record had named: nothing was corrected').toBeNull()
      expect(r.twin).toBeNull()
      expect(r.cls).toBe('curated_subagent')
      expect(r.run).toBe(RUN)
    }
  }, 240_000)
})
