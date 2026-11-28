/**
 * journal-workflows, unit fx14-insert (2026-11-28): the call-record world of
 * D835 and D836 (D1350: an insert is stamped with its writer at the call,
 * from the call's own record), bound from the two sessions the D511/D537
 * outlines bind from (typed by a script, D1223; README of the fixtures,
 * `r3-workflow-notes-twice` and `r4-agent-tool-notes`).
 *
 * Every Given is what the client did, replayed event by event through the
 * commands install wires, the call record's PreToolUse hook among them
 * (hooks/call-record.ts, D1240). Each recorded insert is made through this
 * build's server just after its PreToolUse, with the recorded input and, as
 * the client sends every tools/call (r-search-2's MCP capture, D1243), the
 * recorded `tool_use_id` in `_meta`; the client's echo then carries this
 * build's reply (the standins header's `insertReplies`, D802's bridge), as
 * the fx10 notes binding does. That binding is the same recordings with no
 * id in the request: a call with no record of its caller. A recording of
 * several turns is bound one turn at a time: the session's start and that
 * turn's own events.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { MAIN_WRITER } from '../../../src/persistence/session-registry.js'
import { TWIN_OF_KEY } from '../../../src/persistence/writer-heal.js'
import { WORKFLOW_SUBAGENT_TYPE } from '../../../src/workflow-runs.js'
import { type WorkflowsWorld, type RecordedWorkflow, sql } from './journal-workflows.steps.js'
import { turnWindow, turnLines, FX9_VERSION } from './journal-workflows-fx9.steps.js'

const R3 = 'r3-workflow-notes-twice.ndjson'
const R4 = 'r4-agent-tool-notes.ndjson'
const TEXT = 'no issues found'
const INSERT = 'mcp__treecontext__treecontext_insert'

interface Row { node_id: string; agent: string | null; writer: string | null; src: string | null; cls: string; twin: string | null }
/** The rows of the note's text a reader of the store by plain SQL sees, oldest first. */
const noteRows = (w: WorkflowsWorld): Row[] => sql<Row>(w,
  `SELECT node_id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
          json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls, json_extract(metadata_json, '$.${TWIN_OF_KEY}') AS twin
     FROM nodes WHERE CAST(content AS TEXT) = ? AND dedup_class != 'auto' ORDER BY created_at, rowid`, TEXT)

interface Made { line: number; agent: string | null; reply: Record<string, unknown>; atCall: Row | undefined; liveAtCall: number }
interface Told { wf: RecordedWorkflow; session: string; inserts: number[]; upTo: number; replies: Record<string, string>; made: Made[] }
let told: Told | undefined

/** The recording's `k`th developer turn (the session's start and that turn's events). */
function plainTurn(file: string, k: number): RecordedWorkflow {
  const all = recordedSession(FX9_VERSION, file)
  const turns = turnLines(all)
  expect(turns.length, `${file}: turn ${k}`).toBeGreaterThan(k)
  const events = [...all.slice(0, turns[0]!), ...all.slice(turns[k]!, turns[k + 1] ?? all.length)]
  return { file, events, launchLine: -1, resultLine: -1, run: '', taskId: '', label: '' }
}

async function open(w: WorkflowsWorld, wf: RecordedWorkflow): Promise<void> {
  w.wf = wf
  const inserts = wf.events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === INSERT ? [i] : []))
  for (const i of inserts) expect((wf.events[i]!['tool_input'] as Record<string, unknown>)['content']).toBe(TEXT)
  const session = String(wf.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
  await openCaptureWorld(w)
  await mcpOver(w, { ccSessionId: session, projectDir: w.proj!, info: { storePath: w.dbPath! } })
  told = { wf, session, inserts, upTo: -1, replies: {}, made: [] }
}

const replayTo = (w: WorkflowsWorld, to: number): void => {
  const t = told!
  replayRecordedSession(w, t.wf.events, { lines: (l) => l > t.upTo && l <= to, insertReplies: t.replies })
  t.upTo = to
}
const agentAt = (line: number): string | null => {
  const id = told!.wf.events[line]!['agent_id']
  return id === undefined ? null : String(id)
}
const liveSubagents = (w: WorkflowsWorld): number => sql<{ n: number }>(w,
  "SELECT count(*) AS n FROM session_registry WHERE session_id = ? AND agent_id != '' AND stopped_at IS NULL", told!.session)[0]!.n

/** One recorded insert, as the client makes it: its PreToolUse (the hook
 *  writes its record), the call with its id, then its echo. */
async function insertAt(w: WorkflowsWorld, line: number): Promise<Made> {
  const t = told!
  const pre = t.wf.events[line]!
  replayTo(w, line)
  await drainStaging(w)
  const liveAtCall = liveSubagents(w)
  const res = await w.client!.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(pre['tool_use_id']) } })
  t.replies[String(pre['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
  const reply = parseTool(res)
  const made: Made = { line, agent: agentAt(line), reply, atCall: noteRows(w).find((r) => r.node_id === String(reply['node_id'])), liveAtCall }
  t.made.push(made)
  replayTo(w, line + 2)
  return made
}
const firsts = (): Made[] => told!.made.filter((m, k) => told!.made.findIndex((x) => x.agent === m.agent) === k)
const repeatOf = (agent: string | null): Made => told!.made.find((m, k) => m.agent === agent && told!.made.findIndex((x) => x.agent === agent) !== k)!
/** The agent that writes twice in the turn ("a1"): the one whose id two inserts carry. */
const twice = (): string | null => {
  const who = told!.inserts.map(agentAt)
  const again = who.filter((a, k) => who.indexOf(a) !== k)
  expect(again, 'one agent writes the note twice').toHaveLength(1)
  return again[0]!
}

export const workflowsFx14InsertDefiner = (reg: Registry<WorkflowsWorld>): void => {
  // ── D835 (D1350): a workflow's default subagents, told at the call ──
  reg.define(/^a workflow of (1|2) subagents, each of which writes a note to the journal with the identical text "no issues found", each call carrying its own record of its caller$/, async (w: WorkflowsWorld, n: unknown) => {
    const size = Number(n)
    const wf = turnWindow(R3, size === 1 ? 0 : 1)
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(size)
    for (const e of starts) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    await open(w, wf)
    // Each insert's own PreToolUse names its caller, and the call record's
    // hook is what install wired for it (the replay runs the commands the
    // block holds, by their matchers).
    for (const i of told!.inserts) expect(wf.events[i]!['agent_id'], `line ${i}`).toBeDefined()
    expect(new Set(told!.inserts.map(agentAt)).size).toBe(size)
    replayTo(w, told!.inserts[0]! - 1)
  })

  reg.define(/^each subagent inserts its note$/, async (w: WorkflowsWorld) => {
    const a1 = twice()
    const second = told!.inserts.filter((l) => agentAt(l) === a1)[1]!
    for (const line of told!.inserts) if (line !== second) await insertAt(w, line)
  })

  reg.define(/^the subagent "a1" inserts the note "no issues found" a second time$/, async (w: WorkflowsWorld) => {
    const a1 = twice()
    await insertAt(w, told!.inserts.filter((l) => agentAt(l) === a1)[1]!)
    replayTo(w, told!.wf.events.length - 1)
    await drainStaging(w)
  })

  reg.define(/^the insert reply each subagent receives for its first insert names that subagent as the writer, told by the call's own record$/, (w: WorkflowsWorld) => {
    const own = firsts()
    expect(own.length).toBeGreaterThanOrEqual(1)
    for (const m of own) {
      expect(m.agent, `line ${m.line}`).not.toBeNull()
      expect(m.reply, `line ${m.line}`).toMatchObject({ writer: `${WORKFLOW_SUBAGENT_TYPE}@${m.agent!}`, writer_src: 'call', deduplicated: false })
      // Never the main agent as a guess, and no word that the record did not tell.
      expect(m.reply['writer_note']).toBeUndefined()
      expect(m.reply['caller_record']).toBeUndefined()
    }
    expect(noteRows(w).filter((r) => r.writer === MAIN_WRITER)).toEqual([])
  })

  reg.define(/^a reader of the store by plain SQL finds each first note in its writer's own lane before the call's echo is captured$/, () => {
    for (const m of firsts()) {
      expect(m.atCall, `line ${m.line}: the row the reply names`).toBeDefined()
      expect(m.atCall, `line ${m.line}`).toMatchObject({ agent: m.agent, src: 'call', cls: 'curated_subagent' })
    }
  })

  reg.define(/^a reader of the store by plain SQL finds the lane of "a1" holding one row with "no issues found", the row the reply to its second insert names$/, (w: WorkflowsWorld) => {
    const a1 = twice()
    const lane = noteRows(w).filter((r) => r.agent === a1)
    expect(lane).toHaveLength(1)
    expect(lane[0]!.twin).toBeNull()
    const again = repeatOf(a1)
    expect(again.reply).toMatchObject({ deduplicated: true, node_id: lane[0]!.node_id })
    // Its echo confirmed the record's stamp.
    expect(lane[0]!.src).toBe('echo')
  })

  // ── D836 (D1350): Agent-tool subagents and the main agent ───────────
  reg.define(/^a session with no workflow whose main agent starts 2 subagents with the Agent tool, each call carrying its own record of its caller$/, async (w: WorkflowsWorld) => {
    const wf = plainTurn(R4, 1)
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(2)
    expect(wf.events.filter((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Agent')).toHaveLength(2)
    await open(w, wf)
    replayTo(w, told!.inserts[0]! - 1)
  })

  reg.define(/^each subagent and the main agent inserts a note with the identical text "no issues found", the subagents while both are live$/, async (w: WorkflowsWorld) => {
    const mainLines = told!.inserts.filter((l) => agentAt(l) === null)
    for (const line of told!.inserts) {
      if (line === mainLines[1]) continue
      const m = await insertAt(w, line)
      if (m.agent !== null) expect(m.liveAtCall, `line ${line}: both subagents live`).toBe(2)
    }
  })

  reg.define(/^the main agent inserts the note "no issues found" a second time$/, async (w: WorkflowsWorld) => {
    await insertAt(w, told!.inserts.filter((l) => agentAt(l) === null)[1]!)
    replayTo(w, told!.wf.events.length - 1)
    await drainStaging(w)
  })

  reg.define(/^the insert reply each subagent receives names that subagent as the writer, and the main agent's names the main agent, each told by the call's own record$/, () => {
    const own = firsts()
    expect(own.map((m) => m.agent === null ? 'main' : 'sub').sort()).toEqual(['main', 'sub', 'sub'])
    for (const m of own) {
      expect(m.reply, `line ${m.line}`).toMatchObject({ writer: m.agent === null ? MAIN_WRITER : 'general-purpose', writer_src: 'call', deduplicated: false })
      expect(m.atCall, `line ${m.line}`).toMatchObject({ agent: m.agent, src: 'call' })
    }
    expect(repeatOf(null).reply).toMatchObject({ deduplicated: true, node_id: own.find((m) => m.agent === null)!.reply['node_id'] })
  })

  reg.define(/^a reader of the store by plain SQL finds one row holding "no issues found" in the main agent's lane and one in each subagent's lane$/, (w: WorkflowsWorld) => {
    const rows = noteRows(w)
    const subs = firsts().filter((m) => m.agent !== null).map((m) => m.agent!)
    expect(rows.map((r) => r.agent ?? 'main').sort()).toEqual(['main', ...subs].sort())
    for (const r of rows) expect(r.twin).toBeNull()
  })
}
