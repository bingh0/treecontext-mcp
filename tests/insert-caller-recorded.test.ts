/**
 * A note as Claude Code 2.1.332 sends it, stamped with its writer at the
 * call by the call's own record (D1350, amending D240's insert clause; item
 * 3.11 of the debt list, D835 made true at the call).
 *
 * The two recordings the D511/D537 outlines bind from (typed by a script,
 * D1223): `r3-workflow-notes-twice` (a workflow of 1 default subagent, then
 * one of 2, every subagent writing "no issues found", one of each workflow
 * writing it a second time) and `r4-agent-tool-notes` (Agent-tool
 * subagents and the main agent writing it, the main agent twice). Each is
 * replayed whole through the commands install wires, the call record's
 * PreToolUse hook among them, and each recorded insert is made through this
 * build's server at its recorded place, just after its PreToolUse, with the
 * recorded input and, as the client sends it (r-search-2's MCP capture,
 * D1243), the recorded `tool_use_id` in `_meta`; the client's echo then
 * carries this build's reply (the standins header's `insertReplies`, D802's
 * bridge). Nothing else of a recording changes.
 *
 * The no-record world beside it: the same replay with no id in the request
 * (a client that sends none), and with the id but no PreToolUse reaching a
 * hook (an install from before the call record): the registry's reading
 * stamps the note, the reply says why the record did not tell, and the
 * repeat of a subagent's note is a twin (D802), as the outline binds it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { CALL_RECORDS_DIR, writeCallRecord } from '../src/hooks/call-record.js'
import { readFindings } from '../src/field-check.js'
import { TWIN_OF_KEY } from '../src/persistence/writer-heal.js'
import { CALL_RECORD_WHY } from '../src/server/server.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const INSERT = 'mcp__treecontext__treecontext_insert'
const TEXT = 'no issues found'

interface Made { line: number; agent: string | null; type: string | null; reply: Record<string, unknown>; atCall: Row }
interface Row { node_id: string; agent: string | null; writer: string | null; src: string | null; cls: string; stamped: string | null; twin: string | null }

const rowsOf = (w: CaptureWorld): Row[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    return db.prepare(
      `SELECT node_id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
              json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls,
              json_extract(metadata_json, '$._writer_stamped') AS stamped, json_extract(metadata_json, '$.${TWIN_OF_KEY}') AS twin
         FROM nodes WHERE CAST(content AS TEXT) = ? AND dedup_class != 'auto' ORDER BY created_at, rowid`,
    ).all(TEXT) as unknown as Row[]
  } finally { db.close() }
}

/** The recording replayed whole, each insert made through this build's
 *  server where its PreToolUse stands. */
async function replayNotes(file: string, o: { withHook: boolean; sendId: boolean }): Promise<{ w: CaptureWorld; made: Made[] }> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', file)
  const session = String(events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
  const client = await mcpOver(w, { ccSessionId: session, projectDir: w.proj!, info: { storePath: w.dbPath! } })
  const replies: Record<string, string> = {}
  let next = 0
  const replayTo = (to: number): void => {
    replayRecordedSession(w, events, {
      insertReplies: replies,
      lines: (l, e) => l >= next && l <= to && (o.withHook || e['hook_event_name'] !== 'PreToolUse'),
    })
    next = to + 1
  }
  const made: Made[] = []
  for (const [line, e] of events.entries()) {
    if (e['hook_event_name'] !== 'PreToolUse' || e['tool_name'] !== INSERT) continue
    expect((e['tool_input'] as Record<string, unknown>)['content']).toBe(TEXT)
    replayTo(line)
    await drainStaging(w)
    const res = await client.callTool({
      name: 'treecontext_insert', arguments: e['tool_input'] as never,
      ...(o.sendId ? { _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } } : {}),
    })
    replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
    const reply = parseTool(res)
    // The row as a reader finds it right after the call, before its echo.
    const atCall = rowsOf(w).find((r) => r.node_id === String(reply['node_id']))!
    made.push({ line, agent: e['agent_id'] === undefined ? null : String(e['agent_id']), type: e['agent_type'] === undefined ? null : String(e['agent_type']), reply, atCall })
  }
  replayTo(events.length - 1)
  await drainStaging(w)
  if (o.withHook && o.sendId) {
    const left = [join(dirname(w.dbPath!), CALL_RECORDS_DIR)].filter(existsSync).flatMap((d) => readdirSync(d))
    expect(left, 'records left behind').toEqual([])
  }
  return { w, made }
}

const firstOf = (made: Made[]): Made[] => made.filter((m, k) => made.findIndex((x) => x.agent === m.agent) === k)
const repeatsOf = (made: Made[]): Made[] => made.filter((m, k) => made.findIndex((x) => x.agent === m.agent) !== k)

describe('a note told by its call record (r3, a workflow\'s default subagents, 2.1.332)', () => {
  it('each subagent\'s note is stamped its own at the call, its reply says so, and its repeat leaves one row', async () => {
    const { w, made } = await replayNotes('r3-workflow-notes-twice.ndjson', { withHook: true, sendId: true })
    expect(made.map((m) => m.line)).toEqual([13, 19, 45, 48, 58])
    const firsts = firstOf(made)
    expect(firsts).toHaveLength(3)
    for (const m of firsts) {
      expect(m.agent, `line ${m.line}`).not.toBeNull()
      const own = `workflow-subagent@${m.agent!}`
      // The reply names the subagent at the call, never the main agent as a guess.
      expect(m.reply, `line ${m.line}`).toMatchObject({ writer: own, writer_src: 'call', deduplicated: false })
      expect(m.reply['writer_note']).toBeUndefined()
      expect(m.reply['caller_record']).toBeUndefined()
      // Its row is in its own lane before any echo drains.
      expect(m.atCall).toMatchObject({ agent: m.agent, writer: own, src: 'call', cls: 'curated_subagent' })
    }
    // Each repeat, its writer known at the call, folds into its first row.
    const repeats = repeatsOf(made)
    expect(repeats.map((m) => m.line)).toEqual([19, 58])
    for (const m of repeats) {
      const first = firsts.find((f) => f.agent === m.agent)!
      expect(m.reply, `line ${m.line}`).toMatchObject({ deduplicated: true, node_id: first.reply['node_id'], writer: `workflow-subagent@${m.agent!}` })
    }
    // One row in each lane, no twin; each echo confirmed its stamp.
    const rows = rowsOf(w)
    expect(rows.map((r) => r.agent).sort()).toEqual(firsts.map((f) => f.agent).sort())
    for (const r of rows) {
      expect(r.twin).toBeNull()
      expect(r.src).toBe('echo')
      expect(r.stamped, 'the echo agreed with the call\'s record').toBeNull()
    }
  }, 240_000)

  it('without an id in the request the registry reads the writer, the reply says why, and the repeat is a twin', async () => {
    const { w, made } = await replayNotes('r3-workflow-notes-twice.ndjson', { withHook: true, sendId: false })
    const second = made.find((m) => m.line === 58)!
    expect(second.reply).toMatchObject({ writer_src: 'concurrent', deduplicated: false, caller_record: CALL_RECORD_WHY.noId })
    const lane = rowsOf(w).filter((r) => r.agent === second.agent)
    expect(lane).toHaveLength(2)
    expect(lane.find((r) => r.node_id === String(second.reply['node_id']))!.twin).toBe(lane.find((r) => r.node_id !== String(second.reply['node_id']))!.node_id)
  }, 240_000)

  it('with the id and no record (an install from before the call record) the reply says no record was found', async () => {
    const { made } = await replayNotes('r3-workflow-notes-twice.ndjson', { withHook: false, sendId: true })
    const first = made.find((m) => m.line === 45)!
    expect(first.reply).toMatchObject({ writer_src: 'concurrent', caller_record: CALL_RECORD_WHY.noRecord })
  }, 240_000)
})

describe('a note told by its call record (r4, Agent-tool subagents and the main agent, 2.1.332)', () => {
  it('each agent\'s note is stamped its own at the call, the main agent\'s as its own while subagents are live, and every repeat leaves one row', async () => {
    const { w, made } = await replayNotes('r4-agent-tool-notes.ndjson', { withHook: true, sendId: true })
    expect(made.map((m) => m.line)).toEqual([14, 24, 31, 55, 57, 73, 79])
    for (const m of made.filter((x) => x.agent !== null)) {
      expect(m.reply, `line ${m.line}`).toMatchObject({ writer: 'general-purpose', writer_src: 'call', deduplicated: false })
      expect(m.atCall).toMatchObject({ agent: m.agent, writer: 'general-purpose', src: 'call', cls: 'curated_subagent' })
    }
    const mains = made.filter((x) => x.agent === null)
    expect(mains.map((m) => m.line)).toEqual([24, 31, 73, 79])
    expect(mains[0]!.reply).toMatchObject({ writer: 'main', writer_src: 'call', deduplicated: false })
    expect(mains[0]!.atCall).toMatchObject({ agent: null, writer: 'main', src: 'call', cls: 'curated' })
    for (const m of mains.slice(1)) expect(m.reply, `line ${m.line}`).toMatchObject({ deduplicated: true, node_id: mains[0]!.reply['node_id'] })
    const rows = rowsOf(w)
    expect(rows.map((r) => r.agent ?? 'main').sort()).toEqual(['a0eebec5c9865b5e8', 'a9dea4e65d726b46b', 'aa3740968948a695d', 'main'].sort())
    for (const r of rows) expect(r.twin).toBeNull()
  }, 240_000)
})

// D1350's rule where a record and its echo disagree: the echo wins, the row
// moves as any heal moves it, keeping the record's stamp as
// `_writer_stamped`, and the field check keeps the sign `call-echo`. No
// client sends such a pair, so the record is this build's own file written
// here (writeCallRecord, as tests/server/call-record-read.test.ts writes
// one) naming the main agent for the Agent-tool subagent's recorded call at
// r4's line 14, whose PreToolUse is left out of the replay so that its hook
// writes none; the echo is the recording's own (line 15), naming the
// subagent. The next call, the main agent's own at line 24 with its hook,
// agrees with its echo: the sign is seen working again.
describe('a record and its echo that disagree (r4, 2.1.332)', () => {
  it('the echo wins, the record\'s stamp is kept on the row, and the field check keeps the sign until an echo agrees', async () => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'r4-agent-tool-notes.ndjson')
    const session = String(events[0]!['session_id'])
    const client = await mcpOver(w, { ccSessionId: session, projectDir: w.proj!, info: { storePath: w.dbPath! } })
    const replies: Record<string, string> = {}
    const replay = (from: number, to: number, skip = -1): void => {
      replayRecordedSession(w, events, { insertReplies: replies, lines: (l) => l >= from && l <= to && l !== skip })
    }
    const call = async (line: number): Promise<Record<string, unknown>> => {
      const e = events[line]!
      const res = await client.callTool({ name: 'treecontext_insert', arguments: e['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } })
      replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
      return parseTool(res)
    }
    const sub = events[14]!
    expect(sub).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: INSERT, agent_id: 'aa3740968948a695d' })
    replay(0, 14, 14)
    await drainStaging(w)
    expect(writeCallRecord(w.dbPath!, { sessionId: session, agentId: null, agentType: null, toolName: INSERT, callId: String(sub['tool_use_id']), at: Date.now() / 1000 })).toBe(true)
    const told = await call(14)
    expect(told).toMatchObject({ writer: 'main', writer_src: 'call' })
    replay(15, 23)
    await drainStaging(w)
    const row = rowsOf(w).find((r) => r.node_id === String(told['node_id']))!
    expect(row).toMatchObject({ agent: 'aa3740968948a695d', writer: 'general-purpose', src: 'echo' })
    expect(JSON.parse(row.stamped!)).toMatchObject({ writer: 'main', src: 'call' })
    const findings = (): ReturnType<typeof readFindings> => {
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      try { return readFindings(db as never).filter((f) => f.id === 'call-echo') } finally { db.close() }
    }
    expect(findings()).toHaveLength(1)
    expect(findings()[0]).toMatchObject({ task: sub['tool_use_id'], clearedAt: null })
    // The main agent's own call, its record written by its hook: the echo agrees.
    replay(24, 24)
    const main = await call(24)
    expect(main).toMatchObject({ writer: 'main', writer_src: 'call' })
    replay(25, 30)
    await drainStaging(w)
    expect(findings()[0]!.clearedAt).not.toBeNull()
  }, 240_000)
})
