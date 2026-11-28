/**
 * journal-workflow-continuity, unit fx10-read: D572's outline, "enrichment
 * that can no longer be read". Each row replays a recorded workflow session
 * whole through the commands install wires, and places the client's own run
 * files beside it as the client kept them (run-files/, copied byte for
 * byte), with ONE committed file left out: the file the enrichment is read
 * from. A run file left out of the replay is the recording with that file
 * absent (what a client release that stopped writing it would leave); no
 * field is edited and no payload is written by hand.
 *
 *  - the label of a subagent is read from the run's `journal.jsonl`
 *    (`started` lines): left out, the label reads "label unknown";
 *  - the client's own status word for the run (`status`), a subagent's
 *    prompt (`promptPreview`) and the saved workflow that started it (a
 *    phase of kind `child`) are read from the run record
 *    `<session>/workflows/<run>.json`: left out, each reads as unknown.
 *
 * Every Then then places the file it left out and reads the run again,
 * seeing the enrichment read from it: the "unknown" is the file's absence,
 * not a read that never gives the enrichment.
 *
 * Recordings: workflow-3-subagents-2-calls (2.1.328), "s2" the second
 * subagent it starts; workflow-nested (2.1.327), a workflow of 2 running the
 * saved workflow "child" of 3, "s2" the subagent the run file labels
 * "inner-2" (one the inner workflow started, the scenario's "the inner
 * workflow of s2").
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from '../standins.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'
import { mcpOver, parseTool } from '../world.js'

export interface Fx10World extends CaptureWorld {
  f10?: { version: string; file: string; run: string; s2: string; left: string; enrichment: string; read?: Record<string, unknown> }
}

const LABEL = 'the label of the subagent "s2"'
const STATUS = "the client's own status word for the run"
const PROMPT = 'the prompt of the subagent "s2"'
const INNER = 'which subagents the inner workflow of "s2" started'

/** Each row's recording and the committed file its enrichment is read from. */
const ROWS: Record<string, { version: string; file: string; from: 'journal' | 'record'; s2: 'second started' | { label: string } }> = {
  [LABEL]: { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson', from: 'journal', s2: 'second started' },
  [STATUS]: { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson', from: 'record', s2: 'second started' },
  [PROMPT]: { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson', from: 'record', s2: 'second started' },
  [INNER]: { version: '2.1.327', file: 'workflow-nested.ndjson', from: 'record', s2: { label: 'inner-2' } },
}

const runFilesOf = (version: string, file: string): string => {
  const base = join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, ''))
  const sessions = readdirSync(base)
  expect(sessions, 'one session folder of run files').toHaveLength(1)
  return join(base, sessions[0]!)
}

/** The committed run journal's labels, read as a file only to hold the
 *  scenario's names to the recording. */
function labelsOf(version: string, file: string, run: string): Map<string, string> {
  const lines = readFileSync(join(runFilesOf(version, file), 'subagents', 'workflows', run, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l['type'] === 'started')
  return new Map(lines.map((l) => [String(l['agentId']), String(l['label'])]))
}

/** The committed run record, read as a file only to hold a Then's control
 *  to what the recording holds. */
function recordOf(version: string, file: string, run: string): { status: string; agents: Array<Record<string, unknown>> } {
  const r = JSON.parse(readFileSync(join(runFilesOf(version, file), 'workflows', `${run}.json`), 'utf8')) as { status: string; workflowProgress: Array<Record<string, unknown>> }
  return { status: r.status, agents: r.workflowProgress.filter((p) => p['type'] === 'workflow_agent') }
}

async function readRun(w: Fx10World): Promise<Record<string, unknown>> {
  const client = w.client ?? await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: w.f10!.run } }))
}

interface LaneOfRead { agent_id: string; label?: unknown; client_status?: unknown; inner_workflow?: unknown; prompt?: unknown }
const laneOf = (read: Record<string, unknown>, id: string): LaneOfRead => {
  const l = ((read['lanes'] ?? []) as LaneOfRead[]).find((x) => x.agent_id === id)
  expect(l, `the read of the run lists no lane for "s2" (${id}): ${JSON.stringify(read).slice(0, 400)}`).toBeDefined()
  return l!
}
const runFileOf = (read: Record<string, unknown>): Record<string, unknown> => {
  const f = read['run_file'] as Record<string, unknown> | undefined
  expect(f, 'the read of the run carries no run_file part').toBeDefined()
  return f!
}
/** s2's entry in the read's run_read part (named, or listed among those
 *  that ended with a summary): the run's read and its lanes must agree. */
const runReadEntryOf = (read: Record<string, unknown>, id: string): Record<string, unknown> => {
  const rr = read['run_read'] as Record<string, unknown>
  const listed = (rr['ended_with_a_summary'] as Record<string, unknown>)['listed']
  const all = [...(rr['named'] as Array<Record<string, unknown>>), ...(Array.isArray(listed) ? listed as Array<Record<string, unknown>> : [])]
  const e = all.find((x) => x['agent_id'] === id)
  expect(e, `the run's read names no entry for "s2" (${id})`).toBeDefined()
  return e!
}
const clientWords = (text: string, from: string): Record<string, string> => ({ text: `"${text}"`, mark: "the client's words", detail: 'extra detail', from })

export const workflowContinuityFx10Definer = (reg: Registry<Fx10World>): void => {
  reg.define(/^a client release after which (.+) can no longer be read$/, async (w: Fx10World, enrichment: unknown) => {
    const row = ROWS[String(enrichment)]
    expect(row, `no recording is named for the enrichment ${String(enrichment)}`).toBeDefined()
    await openCaptureWorld(w)
    const events = recordedSession(row!.version, row!.file)
    const launch = events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
    expect(launch, 'one workflow launch').toHaveLength(1)
    const run = launch[0]!.run
    const started = events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id']))
    let s2: string
    if (row!.s2 === 'second started') s2 = started[1]!
    else {
      const want = row!.s2.label
      const ids = [...labelsOf(row!.version, row!.file, run)].filter(([, l]) => l === want).map(([id]) => id)
      expect(ids, `the run file labels exactly one subagent "${want}"`).toHaveLength(1)
      s2 = ids[0]!
    }
    expect(started).toContain(s2)
    const target = row!.from === 'journal' ? `subagents/workflows/${run}/journal.jsonl` : `workflows/${run}.json`
    const left = clientRunFilesBeside(w, row!.version, row!.file, { leaveOut: (p) => p.endsWith(target) })
    expect(left, `the one committed file left out is ${target}`).toHaveLength(1)
    replayRecordedSession(w, events)
    await drainStaging(w)
    w.f10 = { version: row!.version, file: row!.file, run, s2, left: left[0]!, enrichment: String(enrichment) }
  })

  reg.define(/^an agent reads the run "r1" holding the subagent "s2"$/, async (w: Fx10World) => {
    const read = await readRun(w)
    // The run and its subagent are read: s2's lane is there.
    laneOf(read, w.f10!.s2)
    w.f10!.read = read
  })

  reg.define(/^the agent sees (.+) read ("label unknown"|as unknown)$/, async (w: Fx10World, enrichment: unknown, reads: unknown) => {
    const f = w.f10!
    expect(String(enrichment)).toBe(f.enrichment)
    const unknownWord = String(reads) === '"label unknown"' ? 'label unknown' : 'unknown'
    const lane = laneOf(f.read!, f.s2)
    const runFile = runFileOf(f.read!)
    // What the read says with the file absent.
    const said = (read: Record<string, unknown>): unknown => {
      const l = laneOf(read, f.s2)
      if (f.enrichment === LABEL) return l.label
      if (f.enrichment === STATUS) return runFileOf(read)['client_status']
      if (f.enrichment === PROMPT) return l.prompt
      return { lane: l.inner_workflow, run: runFileOf(read)['inner_workflows'] }
    }
    if (f.enrichment === PROMPT) {
      expect(lane.prompt).toEqual({ found: false, says: expect.stringMatching(/^unknown: /) })
    } else if (f.enrichment === INNER) {
      expect(said(f.read!)).toEqual({ lane: unknownWord, run: unknownWord })
    } else {
      expect(said(f.read!)).toBe(unknownWord)
    }
    // fx11 (review3-read S1): a lane's own client_status reads from the same
    // record, so with the record left out it is unknown too.
    if (f.enrichment === STATUS) expect(laneOf(f.read!, f.s2).client_status, "s2's own status word with the run record left out").toBe('unknown')
    if (f.enrichment === LABEL) expect(runReadEntryOf(f.read!, f.s2)['label'], "the run's read says the same of s2's label").toBe(unknownWord)
    // The run file itself was there for every row but the label's.
    expect(runFile['found']).toBe(f.enrichment !== LABEL)
    // Control: the left-out file placed as the client kept it, the same
    // read gives the enrichment from it.
    clientRunFilesBeside(w, f.version, f.file)
    const again = await readRun(w)
    if (f.enrichment === LABEL) {
      const label = `"${labelsOf(f.version, f.file, f.run).get(f.s2)!}"`
      expect(said(again)).toBe(label)
      expect(runReadEntryOf(again, f.s2)['label']).toEqual({ text: label, mark: "the client's words" })
    } else if (f.enrichment === STATUS) {
      expect(said(again)).toEqual(clientWords(recordOf(f.version, f.file, f.run).status, "the client's run record"))
      // fx11 (review3-read S1): the lane's own word is the record's state for
      // s2 (the CHANGELOG's `"done"`), read from the committed run record.
      const state = String(recordOf(f.version, f.file, f.run).agents.find((x) => x['agentId'] === f.s2)!['state'])
      expect(state, 'the recording\'s state for s2').toBe('done')
      expect(laneOf(again, f.s2).client_status, "s2's own status word with the run record placed").toBe(`"${state}"`)
    } else if (f.enrichment === PROMPT) {
      expect(laneOf(again, f.s2).prompt).toEqual({ found: true, says: 'a prompt was found; export the run whole to read it' })
    } else {
      const agents = recordOf(f.version, f.file, f.run).agents
      const phase = String(agents.find((a) => a['agentId'] === f.s2)!['phaseTitle'])
      const inner = agents.filter((a) => a['phaseTitle'] === phase).map((a) => String(a['agentId']))
      expect(inner, 'the saved workflow started 3 subagents, s2 among them').toHaveLength(3)
      expect(said(again)).toEqual({ lane: `"${phase}"`, run: [{ workflow: clientWords(phase, "the client's run record"), started: inner }] })
    }
  })
}
