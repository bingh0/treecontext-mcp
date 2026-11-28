/**
 * journal-workflows, unit fx10-reword-workflows (2026-11-27): the notes
 * outlines of D511 and D537 (both D802), bound from the two sessions a
 * script typed on Claude Code 2.1.332 (D1223; README of the fixtures,
 * `r3-workflow-notes-twice` and `r4-agent-tool-notes`).
 *
 * Every Given is what the client did, replayed event by event through the
 * commands install wires. The recordings' replies to treecontext_insert
 * are the probe machine's server's: each insert is made here through this
 * build's server at the recorded moment, just after the call's
 * PreToolUse, and the client's echo carries this build's reply (the
 * standins header's `insertReplies`), as the D512 binding does. Nothing
 * else of a recording changes. A recording of several turns is bound one
 * turn at a time: the session's start and that turn's own events.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { openCaptureWorld, drainStaging } from '../capture-harness.js'
import { recordedSession } from '../standins.js'
import { MAIN_WRITER } from '../../../src/persistence/session-registry.js'
import { TWIN_OF_KEY } from '../../../src/persistence/writer-heal.js'
import { WORKFLOW_SUBAGENT_TYPE } from '../../../src/workflow-runs.js'
import { CALL_RECORD_WHY } from '../../../src/server/server.js'
import { type WorkflowsWorld, type RecordedWorkflow, sql, notesReplay, notesInsert } from './journal-workflows.steps.js'
import { turnWindow, turnLines, FX9_VERSION } from './journal-workflows-fx9.steps.js'

const R3 = 'r3-workflow-notes-twice.ndjson'
const R4 = 'r4-agent-tool-notes.ndjson'
const TEXT = 'no issues found'
const INSERT = 'mcp__treecontext__treecontext_insert'

/** The recording's `k`th developer turn (the session's start and that
 *  turn's events), for a recording with no workflow launch to cut by. */
function plainTurn(file: string, k: number): RecordedWorkflow {
  const all = recordedSession(FX9_VERSION, file)
  const turns = turnLines(all)
  expect(turns.length, `${file}: turn ${k}`).toBeGreaterThan(k)
  const events = [...all.slice(0, turns[0]!), ...all.slice(turns[k]!, turns[k + 1] ?? all.length)]
  return { file, events, launchLine: -1, resultLine: -1, run: '', taskId: '', label: '' }
}

/** Who inserted, line by line: the agent id, or null for the main agent. */
const insertersOf = (wf: RecordedWorkflow): Array<{ line: number; agent: string | null }> => wf.events.flatMap((e, i) => (
  e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === INSERT
    ? [{ line: i, agent: e['agent_id'] === undefined ? null : String(e['agent_id']) }] : []))

interface Plan { first: number[]; second: number[]; agents: string[]; who: Array<string | null> }
/** The recorded inserts as indexes into `notes.inserts`: each agent's first, and the repeats. */
function planOf(wf: RecordedWorkflow): Plan {
  const ins = insertersOf(wf)
  const seen = new Set<string>()
  const first: number[] = []
  const second: number[] = []
  ins.forEach((x, k) => {
    const key = x.agent ?? '(main)'
    if (seen.has(key)) second.push(k)
    else { seen.add(key); first.push(k) }
  })
  return { first, second, agents: ins.map((x) => x.agent ?? ''), who: ins.map((x) => x.agent) }
}

async function open(w: WorkflowsWorld, wf: RecordedWorkflow): Promise<Plan> {
  w.wf = wf
  const ins = insertersOf(wf)
  for (const x of ins) expect((wf.events[x.line]!['tool_input'] as Record<string, unknown>)['content']).toBe(TEXT)
  const session = String(wf.events.find((e) => e['hook_event_name'] === 'SessionStart')!['session_id'])
  await openCaptureWorld(w)
  w.notes = { inserts: ins.map((x) => x.line), agents: ins.map((x) => x.agent ?? ''), upTo: -1, replies: {}, session }
  await mcpOver(w, { ccSessionId: session, projectDir: w.proj! })
  return planOf(wf)
}

interface NoteRow { node_id: string; agent: string | null; writer: string | null; src: string | null; cls: string; at: number }
/** The rows of the note's text a reader of the store by plain SQL sees, oldest first. */
const noteRows = (w: WorkflowsWorld): NoteRow[] => sql<NoteRow>(w,
  `SELECT node_id, json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer') AS writer,
          json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls, created_at AS at
     FROM nodes WHERE CAST(content AS TEXT) = ? AND dedup_class != 'auto' ORDER BY created_at, rowid`, TEXT)

const twinOf = (w: WorkflowsWorld, nodeId: string): string | null => sql<{ t: string | null }>(w,
  `SELECT json_extract(metadata_json, '$.${TWIN_OF_KEY}') AS t FROM nodes WHERE node_id = ?`, nodeId)[0]?.t ?? null

/** The reply to the `k`th insert, parsed (this build's, by the client's call id). */
const replyOf = (w: WorkflowsWorld, k: number): Record<string, unknown> => {
  const id = String(w.wf!.events[w.notes!.inserts[k]!]!['tool_use_id'])
  return JSON.parse(w.notes!.replies[id]!) as Record<string, unknown>
}

/** Every subagent's first insert in the recorded order, each with its echo. */
async function eachInserts(w: WorkflowsWorld, plan: Plan, skipMain: boolean): Promise<void> {
  for (const k of plan.first) {
    if (skipMain && plan.who[k] === null) continue
    await notesInsert(w, k, { echo: true })
  }
}

/** A repeat of an agent's note, made once the journal has confirmed who wrote the agent's first. */
async function repeatsOnceConfirmed(w: WorkflowsWorld, plan: Plan, whoRepeats: string | null): Promise<void> {
  const k = plan.second.find((j) => plan.who[j] === whoRepeats)!
  notesReplay(w, w.notes!.inserts[k]! - 1)
  await drainStaging(w)
  // The journal has confirmed the first note's writer: its echo named the agent.
  const firstK = plan.first.find((j) => plan.who[j] === whoRepeats)!
  const firstId = String(replyOf(w, firstK)['node_id'])
  const held = noteRows(w).find((r) => r.node_id === firstId)!
  expect(held.src, 'the first note\'s writer was confirmed by its echo').toBe('echo')
  await notesInsert(w, k, { echo: true })
  notesReplay(w, w.wf!.events.length - 1)
  await drainStaging(w)
}

export const workflowsFx10NotesDefiner = (reg: Registry<WorkflowsWorld>): void => {
  // ── D511, D802: workflow subagents writing the identical note ──────
  // r3-workflow-notes-twice: a workflow of 1 (turn 0), then one of 2
  // (turn 1). Every subagent is of the type "workflow-subagent" and
  // writes "no issues found"; "a1" writes it a second time after a pause
  // of 6 seconds (the recording's own wait for its first note's echo).
  let plan: Plan | undefined
  reg.define(/^a workflow of (1|2) subagents, each of which writes a note to the journal with the identical text "no issues found"$/, async (w: WorkflowsWorld, n: unknown) => {
    const size = Number(n)
    const wf = turnWindow(R3, size === 1 ? 0 : 1)
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(size)
    for (const e of starts) expect(e['agent_type']).toBe(WORKFLOW_SUBAGENT_TYPE)
    plan = await open(w, wf)
    // Each subagent writes it; "a1" (the one that writes twice) twice.
    expect(new Set(plan.who.filter((x) => x !== null)).size).toBe(size)
    expect(plan.second).toHaveLength(1)
    notesReplay(w, w.notes!.inserts[0]! - 1)
  })

  reg.define(/^each of them inserts its note$/, async (w: WorkflowsWorld) => { await eachInserts(w, plan!, false) })

  reg.define(/^the subagent "a1" inserts the note "no issues found" a second time, once the journal has confirmed that "a1" wrote the first$/, async (w: WorkflowsWorld) => {
    const twice = plan!.who[plan!.second[0]!]!
    await repeatsOnceConfirmed(w, plan!, twice)
  })

  reg.define(/^a reader of the store by plain SQL finds a row holding "no issues found" in each of the (1|2) subagents' lanes, each with its own writer and time$/, (w: WorkflowsWorld, n: unknown) => {
    const ids = [...new Set(plan!.who.filter((x): x is string => x !== null))]
    expect(ids).toHaveLength(Number(n))
    const rows = noteRows(w)
    const now = Date.now() / 1000
    for (const id of ids) {
      const mine = rows.filter((r) => r.agent === id)
      expect(mine.length, id).toBeGreaterThanOrEqual(1)
      for (const r of mine) {
        expect(r.writer).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id}`)
        expect(r.src).toBe('echo')
        expect(r.at).toBeGreaterThan(now - 3600)
        expect(r.at).toBeLessThanOrEqual(now + 1)
      }
    }
    // None of the rows is the main agent's.
    expect(rows.filter((r) => r.writer === MAIN_WRITER)).toEqual([])
  })

  /** A search of the whole store for the text: the hits' metadata name their writer. */
  const searchHits = async (w: WorkflowsWorld): Promise<Array<Record<string, unknown>>> => {
    const r = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query: TEXT, top_k: 20, scope: 'all' } }))
    return (r['results'] ?? []) as Array<Record<string, unknown>>
  }

  reg.define(/^a search of the whole store for "no issues found" returns a hit for each subagent, each naming its subagent$/, async (w: WorkflowsWorld) => {
    const hits = await searchHits(w)
    const held = noteRows(w)
    const ids = [...new Set(plan!.who.filter((x): x is string => x !== null))]
    const named = (h: Record<string, unknown>): unknown => (h['metadata'] as Record<string, unknown>)['_writer_agent_id']
    for (const id of ids) {
      const mine = hits.filter((h) => h['content'] === TEXT && named(h) === id)
      expect(mine.length, `a hit naming ${id}`).toBeGreaterThanOrEqual(1)
      for (const h of mine) {
        expect(held.some((r) => r.node_id === h['nodeId'] && r.agent === id), 'the hit is a row of its lane').toBe(true)
        expect((h['metadata'] as Record<string, unknown>)['_writer']).toBe(`${WORKFLOW_SUBAGENT_TYPE}@${id}`)
      }
    }
  })

  reg.define(/^the insert reply each subagent receives for its first insert says a row was stored in its own lane$/, (w: WorkflowsWorld) => {
    const rows = noteRows(w)
    for (const k of plan!.first) {
      const reply = replyOf(w, k)
      // A row was stored (never folded into another's), and it is the row of the subagent's own lane.
      expect(reply['deduplicated']).toBe(false)
      const row = rows.find((r) => r.node_id === String(reply['node_id']))
      expect(row, `the reply's row for insert ${k}`).toBeDefined()
      expect(row!.agent).toBe(plan!.who[k])
    }
  })

  reg.define(/^a reader of the store by plain SQL finds in the lane of "a1" its first row and, written in a call with no record of its caller while the journal could not tell which agent was writing, the row of its second insert, marked as a twin of the first and naming it$/, (w: WorkflowsWorld) => {
    const twice = plan!.who[plan!.second[0]!]!
    const firstK = plan!.first.find((j) => plan!.who[j] === twice)!
    const secondK = plan!.second[0]!
    const r1 = replyOf(w, firstK)
    const r2 = replyOf(w, secondK)
    // Written in a call with no record of its caller (D1350: these inserts
    // carry no id of the client's), while the journal could not tell: the
    // reply stamped a guess, and says why no record told the writer.
    expect(r2['writer_src']).toBe('concurrent')
    expect(r2['caller_record']).toBe(CALL_RECORD_WHY.noId)
    expect(r2['deduplicated']).toBe(false)
    const lane = noteRows(w).filter((r) => r.agent === twice)
    expect(lane.map((r) => r.node_id).sort()).toEqual([String(r1['node_id']), String(r2['node_id'])].sort())
    const first = lane.find((r) => r.node_id === String(r1['node_id']))!
    const second = lane.find((r) => r.node_id === String(r2['node_id']))!
    expect(first.cls).toBe('curated_subagent')
    expect(second.cls).toBe('curated_dup')
    expect(twinOf(w, second.node_id)).toBe(first.node_id)
    expect(twinOf(w, first.node_id)).toBeNull()
  })

  // ── D537, D802: Agent-tool subagents and the main agent writing the identical note ──
  // r4-agent-tool-notes: turn 0 starts 1 Agent-tool subagent, turn 1
  // starts 2. Each subagent inserts the note once; the main agent
  // inserts it twice per turn, the first after its subagents stopped
  // (the recording's own order), the second after a pause of 6 seconds.
  let plan4: Plan | undefined
  reg.define(/^a session with no workflow whose main agent starts (1|2) subagents with the Agent tool$/, async (w: WorkflowsWorld, n: unknown) => {
    const size = Number(n)
    const wf = plainTurn(R4, size === 1 ? 0 : 1)
    const starts = wf.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(size)
    for (const e of starts) expect(e['agent_type']).toBe('general-purpose')
    expect(wf.events.some((e) => e['tool_name'] === 'Workflow')).toBe(false)
    plan4 = await open(w, wf)
    expect(plan4.second).toHaveLength(1)
    expect(plan4.who[plan4.second[0]!]).toBeNull()
    notesReplay(w, w.notes!.inserts[0]! - 1)
  })

  reg.define(/^each subagent and the main agent inserts a note with the identical text "no issues found"$/, async (w: WorkflowsWorld) => {
    await eachInserts(w, plan4!, false)
    // In the recording the main agent writes only once its subagents have stopped.
    const mainFirst = w.notes!.inserts[plan4!.first.find((j) => plan4!.who[j] === null)!]!
    const started = new Set(w.wf!.events.flatMap((e) => (e['hook_event_name'] === 'SubagentStart' ? [String(e['agent_id'])] : [])))
    const stops = w.wf!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' && started.has(String(e['agent_id'])) ? [i] : []))
    expect(stops).toHaveLength(started.size)
    expect(stops.every((i) => i < mainFirst)).toBe(true)
  })

  reg.define(/^the main agent inserts the note "no issues found" a second time, once its subagents have stopped and the journal has confirmed that the main agent wrote the first$/, async (w: WorkflowsWorld) => {
    await repeatsOnceConfirmed(w, plan4!, null)
  })

  reg.define(/^a reader of the store by plain SQL finds (2|3) rows holding "no issues found", one in each subagent's lane and one in the main agent's lane, each with its own writer and time$/, (w: WorkflowsWorld, rows: unknown) => {
    const held = noteRows(w)
    expect(held).toHaveLength(Number(rows))
    const now = Date.now() / 1000
    const subs = [...new Set(plan4!.who.filter((x): x is string => x !== null))]
    for (const id of subs) {
      const mine = held.filter((r) => r.agent === id)
      expect(mine, id).toHaveLength(1)
      expect(mine[0]!.writer).toBe("general-purpose")
    }
    const main = held.filter((r) => r.writer === MAIN_WRITER)
    expect(main).toHaveLength(1)
    for (const r of held) {
      expect(r.at).toBeGreaterThan(now - 3600)
      expect(r.at).toBeLessThanOrEqual(now + 1)
    }
  })

  reg.define(/^the reader finds one row holding "no issues found" in the main agent's lane and one in each subagent's lane$/, (w: WorkflowsWorld) => {
    const held = noteRows(w)
    // The main agent's second note folded into its first, whose writer the journal knew.
    const second = replyOf(w, plan4!.second[0]!)
    expect(second['deduplicated']).toBe(true)
    expect(held.filter((r) => r.writer === MAIN_WRITER).map((r) => r.node_id)).toEqual([String(replyOf(w, plan4!.first.find((j) => plan4!.who[j] === null)!)['node_id'])])
    expect(new Set(held.map((r) => r.agent ?? 'main')).size).toBe(held.length)
  })
}
