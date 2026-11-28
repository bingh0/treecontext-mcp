/**
 * D1261 (re-ruling D637 and D638): Claude Code does not stop an Agent-tool
 * subagent at a /clear; it goes on under the new session's id. The /clear's
 * start settles none of the session's subagents, the /clear's link carries
 * the Agent tool's live subagents with a workflow's (carryHeldWork with
 * `agentTool`), and what is still live is settled when the session it was
 * carried to ends.
 *
 * Every session is the recording agent-alone-across-clear (2.1.332: one
 * background general-purpose subagent, no workflow) replayed through the
 * commands install wires, cut where a case needs: the exit case is the
 * recording up to its /clear and then its own last line, the new session's
 * `SessionEnd` `prompt_input_exit`, with the subagent's later lines left out.
 * A resume after the /clear (a SendMessage to the subagent) has no
 * recording: it is the library's startOrResume called as the start hook
 * calls it, no payload written.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession } from './journal/standins.js'
import { fire } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { startOrResume, endingOf, OUTCOME_LIVE, OUTCOME_NO_STOP } from '../src/subagent-endings.js'
import { carryHeldWork } from '../src/persistence/session-registry.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const rows = <T = Record<string, unknown>>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}

const EV = (): Array<Record<string, unknown>> => recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
const L = { start: 4, call: 10, end: 11, clear: 12, stop1: 15, stop2: 21, exit: 41 } as const

async function upToClear(w: CaptureWorld, t0: number): Promise<{ ev: Array<Record<string, unknown>>; S1: string; S2: string; a1: string }> {
  await openCaptureWorld(w)
  const ev = EV()
  fire(w, ev, 0, L.clear, t0)
  await drainStaging(w)
  return { ev, S1: String(ev[0]!['session_id']), S2: String(ev[L.clear]!['session_id']), a1: String(ev[L.start]!['agent_id']) }
}

describe('an Agent-tool subagent across a /clear (D1261)', () => {
  it('is left not yet ended at the /clear and carried to the new session', async () => {
    const w = world()
    const { S1, S2, a1 } = await upToClear(w, 1_000_000)
    expect(rows(w, 'SELECT session_id, ended, stopped_at, carried_by FROM session_registry WHERE agent_id = ?', a1)).toEqual([{ session_id: S1, ended: null, stopped_at: null, carried_by: S2 }])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect(endingOf(db as never, S2, a1)?.outcome).toBe(OUTCOME_LIVE) } finally { db.close() }
  })

  it('is settled as ended without a stop event when the session it was carried to exits before it stops', async () => {
    const w = world()
    const t0 = 1_000_000
    const { ev, S2, a1 } = await upToClear(w, t0)
    expect(ev[L.exit]).toMatchObject({ hook_event_name: 'SessionEnd', reason: 'prompt_input_exit', session_id: S2 })
    fire(w, ev, L.exit, L.exit, t0 + 100)
    await drainStaging(w)
    const [r] = rows<{ ended: string | null; noticed_at: number | null; stopped_at: number | null }>(w, 'SELECT ended, noticed_at, stopped_at FROM session_registry WHERE agent_id = ?', a1)
    expect(r).toMatchObject({ ended: 'no-stop', stopped_at: null })
    expect(r!.noticed_at).toBeCloseTo(t0 + 100, 0)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect(endingOf(db as never, S2, a1)?.outcome).toBe(OUTCOME_NO_STOP) } finally { db.close() }
  })

  it('started again in the new session after its stop is revived in its one lane, never a second registration (D608)', async () => {
    const w = world()
    const t0 = 1_000_000
    const { ev, S1, S2, a1 } = await upToClear(w, t0)
    fire(w, ev, L.clear + 1, L.stop2, t0 + L.clear + 1)
    await drainStaging(w)
    expect(rows(w, 'SELECT stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', a1)).toEqual([{ stopped: 1 }])
    const db = new DatabaseSync(w.dbPath!)
    try {
      const where = { cwd: '/probe/work', toplevel: null, commonDir: null, branch: null, worktree: null }
      const began = startOrResume(db as never, { sessionId: S2, agentId: a1, agentType: 'general-purpose', where, at: t0 + 200 })
      expect(began).toMatchObject({ began: 'resumed', laneSession: S1 })
    } finally { db.close() }
    expect(rows(w, 'SELECT session_id, stopped_at, ended, resumed_at FROM session_registry WHERE agent_id = ?', a1)).toEqual([{ session_id: S1, stopped_at: null, ended: null, resumed_at: t0 + 200 }])
  })

  it('migration 050 carries as before: without `agentTool` an Agent-tool subagent is not carried', async () => {
    const w = world()
    const { S1, S2, a1 } = await upToClear(w, 1_000_000)
    const db = new DatabaseSync(w.dbPath!)
    try {
      db.prepare('UPDATE session_registry SET carried_by = NULL WHERE agent_id = ?').run(a1)
      expect(carryHeldWork(db as never, S1, S2, null)).toBe(0)
      expect(carryHeldWork(db as never, S1, S2, null, { agentTool: true })).toBe(1)
    } finally { db.close() }
  })
})
