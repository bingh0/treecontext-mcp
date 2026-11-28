/**
 * journal-workflow-continuity, unit fx17-misc (debt round 7, 2026-11-28).
 *
 * D574: the doctor's one section on workflow runs lists the runs open, the
 * runs stopped unfinished, the runs with a gap in a lane, and the findings
 * of the check. The scenario's store holds four runs of four recordings,
 * each replayed through the commands install wires into the ONE store, the
 * scenario's names for them being handles for the client's own run ids:
 *
 *   "r2"  terminal-exit-with-workflow-running (2.1.330), whole: a workflow
 *         of 3 launched at line 9, two of its subagents inside a call, the
 *         client's session end `prompt_input_exit` the last line: the run
 *         stopped with its session;
 *   "r3"  workflow-1-subagent-1-call (2.1.328): the store locked from the
 *         launch to the result (another process holding the write lock, as
 *         the outage steps do it), the subagent's own events lost in the
 *         outage (the ledger the hooks keep waiting events in cannot be
 *         written, so the hook files a gap in the lane), the store written
 *         again and drained, then the result and the rest of the session:
 *         a finished run with a gap in its subagent's lane;
 *   the finding  workflow-3-subagents-2-calls (2.1.328) with the run id of
 *         its launch's result taken out (D1301), whole: the finding that a
 *         launch's result carries no run id (it opens no run: the finding
 *         is all it leaves);
 *   "r1"  terminal-clear-with-subagents-running (2.1.330) up to its /clear,
 *         last so that no later session's start comes after it: a run
 *         still open, the client's list still naming it.
 *
 * The recordings' sessions are separate sessions of one project (each hook's
 * parent is this test's process, which is no client, so none notices another
 * session gone).
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging } from '../capture-harness.js'
import { recordedSession, recordedSessionWithout, replayRecordedSession } from '../standins.js'
import { openWorkflow, fire, lockWrites, unlock, drain, wiredLines, gapsOfLane, type WorkflowOutageWorld } from './journal-workflow-outage.steps.js'
import { workflowLaunchOf } from '../../../src/workflow-runs.js'

export interface Fx17MiscWorld extends WorkflowOutageWorld {
  wcCapture?: boolean
  /** The scenario's name of each run, the client's id of it. */
  f17?: { runs: Record<string, string>; gapAgent: string }
}

const EXITED = { version: '2.1.330', file: 'terminal-exit-with-workflow-running.ndjson' }
const CLEARING = { version: '2.1.330', file: 'terminal-clear-with-subagents-running.ndjson' }
const FINDING = { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' }
const NO_RUN_ID = { field: ['tool_response', 'runId'], of: { event: 'PostToolUse', tool: 'Workflow' } } as const

const launchOf = (events: Array<Record<string, unknown>>): NonNullable<ReturnType<typeof workflowLaunchOf>> =>
  events.flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).find((l) => l !== null)!

/** The workflow-runs section of the doctor's output, one row. */
const sectionRows = (out: string): string[] => out.split('\n').filter((l) => /^\[(ok|warn|fail|info)\]\s+Workflow runs:/.test(l))

export const workflowContinuityFx17MiscDefiner = (reg: Registry<Fx17MiscWorld>): void => {
  reg.define(/^a store holding the open run "(?:r1)", the run "(?:r2)" stopped with its session, the run "(?:r3)" with a gap in a lane, and a finding that a launch's result carries no run id$/, async (w: Fx17MiscWorld) => {
    // r3's recording opens the world.
    const wo = await openWorkflow(w, 1)
    w.wcCapture = true
    // r2: the exit, whole.
    const exited = recordedSession(EXITED.version, EXITED.file)
    replayRecordedSession(w, exited)
    await drainStaging(w)
    // r3: the subagent's own events lost while the store could not be written.
    const agent = wo.agents[0]!
    const lost = wiredLines(wo, wo.outageFrom, wo.resultLine).filter((l) => wo.events[l]!['agent_id'] === agent && wo.events[l]!['hook_event_name'] !== 'SubagentStart' && wo.events[l]!['hook_event_name'] !== 'SubagentStop')
    expect(lost.length, 'the subagent\'s events inside the outage').toBeGreaterThan(1)
    const lostLines = new Set(lost)
    fire(w, wiredLines(wo, 0, wo.outageFrom))
    await lockWrites(w)
    fire(w, wiredLines(wo, wo.outageFrom, wo.resultLine), { lost: (l) => lostLines.has(l) })
    await unlock(w)
    await drain(w.dbPath!)
    fire(w, wiredLines(wo, wo.resultLine, wo.events.length))
    await drainStaging(w)
    // r1: the run still open.
    const clearing = recordedSession(CLEARING.version, CLEARING.file)
    const clearAt = clearing.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    expect(clearAt).toBeGreaterThan(-1)
    replayRecordedSession(w, clearing, { lines: (l) => l < clearAt })
    await drainStaging(w)
    // The finding, last: a later launch result that carries its run id would clear it.
    const found = recordedSessionWithout(FINDING.version, FINDING.file, NO_RUN_ID)
    expect(found.taken, 'the launch\'s run id taken out').toBeGreaterThan(0)
    replayRecordedSession(w, found.events)
    await drainStaging(w)
    w.f17 = { runs: { r1: launchOf(clearing).run, r2: launchOf(exited).run, r3: wo.run }, gapAgent: agent }
    // The Given's four states, read from the store the way the doctor does.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const launch = (run: string): { ended_at: number | null; unlisted_at: number | null; unlisted_by: string | null } | undefined =>
        db.prepare('SELECT ended_at, unlisted_at, unlisted_by FROM workflow_launches WHERE run = ?').get(run) as never
      expect(launch(w.f17.runs['r1']!)).toMatchObject({ ended_at: null, unlisted_at: null })
      expect(launch(w.f17.runs['r2']!)).toMatchObject({ ended_at: null })
      expect(launch(w.f17.runs['r2']!)!.unlisted_at, 'r2 stopped').not.toBeNull()
      expect(launch(w.f17.runs['r3']!)!.ended_at, 'r3 finished').not.toBeNull()
    } finally { db.close() }
    expect(gapsOfLane(w, agent), 'a gap in the lane of r3\'s subagent').toHaveLength(1)
  })

  reg.define(/^the developer running the doctor sees one section on workflow runs naming "(?:r1)" as open, "(?:r2)" as stopped unfinished, "(?:r3)" as having a gap, and the finding about the run id$/, (w: Fx17MiscWorld) => {
    const out = (w as unknown as { wcDoctor: { stdout: string } }).wcDoctor.stdout
    const rows = sectionRows(out)
    expect(rows, `the doctor prints not one section on workflow runs:\n${out}`).toHaveLength(1)
    const row = rows[0]!
    const runs = w.f17!.runs
    expect(row.startsWith('[warn]'), row).toBe(true)
    // Each part, in the doctor's order, names the right run and no other.
    const part = (head: string): string => {
      const found = row.split('; ').find((p) => p.includes(head))
      expect(found, `no part "${head}" in ${row}`).toBeDefined()
      return found!
    }
    const open = part('open: ')
    expect(open).toContain(runs['r1']!)
    expect(open).not.toContain(runs['r2']!)
    expect(open).not.toContain(runs['r3']!)
    const stopped = part('stopped unfinished')
    expect(stopped, 'r2 stopped with its session, as its exit left it').toMatch(/^stopped unfinished with its session: /)
    expect(stopped).toContain(runs['r2']!)
    expect(stopped).not.toContain(runs['r1']!)
    expect(stopped).not.toContain(runs['r3']!)
    const gap = part('with a gap in a lane: ')
    expect(gap).toContain(runs['r3']!)
    expect(gap).not.toContain(runs['r1']!)
    expect(gap).not.toContain(runs['r2']!)
    // The finding, still standing (a finding "cleared" is one a later result with its run id answered).
    expect(part('finding'), row).toMatch(/^finding: the assumption that the launch's result carries the run's id looks broken/)
  })
}
