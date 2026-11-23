/**
 * Late events under a session a fork's link moved work from (D904, D910),
 * through the installed hooks (`treecontext hook <event>` as install runs
 * it, under a sandboxed home), from the recorded payloads of Claude Code
 * 2.1.330: `terminal-branch-with-subagents-running` (a /branch while a
 * workflow's subagents work) and `terminal-two-clears-with-subagents-running`
 * (two /clears while they work). The ORDER is constructed: the recordings
 * hold no event arriving late under an earlier session, so each row puts a
 * recorded payload under the session the case needs (replayRecordedSession's
 * `sessionId`), and says so.
 *
 * Findings 41, 52 and 56 of the beta.5 review.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { recordForkLinkMoving } from '../src/fork-move.js'
import { inImmediate } from '../src/session-ends.js'
import { registerSelf } from '../src/persistence/session-registry.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
async function world(): Promise<CaptureWorld> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  return w
}
function read(w: CaptureWorld, q: string, ...args: SQLInputValue[]): unknown[] {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...args) } finally { db.close() }
}
const branch = recordedSession('2.1.330', 'terminal-branch-with-subagents-running.ndjson')
const clears = recordedSession('2.1.330', 'terminal-two-clears-with-subagents-running.ndjson')
/** The recorded lines `lines` of `events`, each under `sessionId`. */
function fire(w: CaptureWorld, events: typeof branch, lines: number[], sessionId: string): void {
  const want = new Set(lines)
  replayRecordedSession(w, events, { sessionId, lines: (l) => want.has(l) })
}
// The recording's lines (2.1.330, terminal-branch-with-subagents-running):
// 0 the start, 2 the prompt, 4 the Workflow launch, 7 a subagent's start,
// 18 the original's end given "resume", 19 the branch's start, 29 that
// subagent's stop, 30 the workflow's result (a task notification).
const SUBAGENT = String(branch[7]!['agent_id'])
const NOTIFICATION = 30

it('the recorded lines are the ones the rows name', () => {
  expect([0, 2, 4, 7, 18, 19].map((l) => branch[l]!['hook_event_name'])).toEqual(['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'SubagentStart', 'SessionEnd', 'SessionStart'])
  expect([branch[18]!['reason'], branch[19]!['source']]).toEqual(['resume', 'fork'])
  expect(branch[NOTIFICATION]!['hook_event_name']).toBe('UserPromptSubmit')
  expect(String(branch[NOTIFICATION]!['prompt'])).toContain('<task-notification>')
  expect([branch[29]!['hook_event_name'], branch[29]!['agent_id']]).toEqual(['SubagentStop', SUBAGENT])
  expect([27, 28, 42, 43].map((l) => [clears[l]!['hook_event_name'], clears[l]!['reason'] ?? clears[l]!['source']])).toEqual([['SessionEnd', 'clear'], ['SessionStart', 'clear'], ['SessionEnd', 'clear'], ['SessionStart', 'clear']])
})

describe('a fork\'s move is read from what it committed (finding 41)', () => {
  // The move as the branch's start hook commits it, in one immediate
  // transaction, and nothing else written beside the store after it (the
  // hook killed, or a write beside the store refused, right after its
  // commit): a result under the original's id closes the launch where the
  // move put it.
  it('a result under the original right after the committed move closes the branch\'s moved launch', async () => {
    const w = await world()
    fire(w, branch, [0, 2, 4, 7], 'S1')
    const db = new DatabaseSync(w.dbPath!)
    try {
      registerBranch(db)
    } finally { db.close() }
    expect(read(w, 'SELECT session_id, ended_at FROM workflow_launches')).toEqual([{ session_id: 'S2', ended_at: null }])
    fire(w, branch, [NOTIFICATION], 'S1')
    expect(read(w, 'SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches')).toEqual([{ session_id: 'S2', ended: 1 }])
  }, 120_000)
})

/** The branch's registration and its link, the move committed in one
 *  immediate transaction as the start hook commits it (session-start.ts
 *  linkFork), and nothing else. */
function registerBranch(db: DatabaseSync): void {
  const at = Math.ceil(Date.now() / 1000) + 1
  registerSelf(db as never, 'S2', { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }, at)
  inImmediate(db as never, () => recordForkLinkMoving(db as never, 'S2', { origin: 'S1', kind: 'branch', at, startedAt: at, start: 'seen', sign: 'test' }))
}

describe('a late stop under an intermediate /clear session (finding 52)', () => {
  // S1 starts the workflow and its subagent; two /clears continue it as S2
  // and S3; S3 branches to S4, which takes the launch and the lane; the
  // subagent's stop comes under S2.
  it('retires the lane where the branch holds it, its summary filed under the session it came in', async () => {
    const w = await world()
    fire(w, branch, [0, 2, 4, 7], 'S1')
    fire(w, clears, [27], 'S1')
    fire(w, clears, [28, 42], 'S2')
    fire(w, clears, [43], 'S3')
    fire(w, branch, [18], 'S3')
    fire(w, branch, [19], 'S4')
    const lane = (): unknown[] => read(w, 'SELECT session_id, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id = ?', SUBAGENT)
    expect(read(w, "SELECT value FROM store_config WHERE key IN ('session_chain:S2', 'session_chain:S3') ORDER BY key")).toEqual([{ value: '"S1"' }, { value: '"S2"' }])
    expect(lane()).toEqual([{ session_id: 'S4', stopped: 0 }])
    fire(w, branch, [29], 'S2')
    expect(lane()).toEqual([{ session_id: 'S4', stopped: 1 }])
    // D910: the summary the stop writes is filed under the session it came in.
    expect(read(w, "SELECT session_key FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", SUBAGENT)).toEqual([{ session_key: 'S2' }])
  }, 120_000)
})

describe('a late result under the original after a /branch (finding 56, D910)', () => {
  it('ends the launch at the branch and files the run\'s close row under the original, where the result arrived', async () => {
    const w = await world()
    fire(w, branch, [0, 2, 4, 7, 18], 'S1')
    fire(w, branch, [19], 'S2')
    expect(read(w, 'SELECT session_id FROM workflow_launches')).toEqual([{ session_id: 'S2' }])
    fire(w, branch, [NOTIFICATION], 'S1')
    await drainStaging(w)
    expect(read(w, 'SELECT session_id, ended_at IS NOT NULL AS ended FROM workflow_launches')).toEqual([{ session_id: 'S2', ended: 1 }])
    expect(read(w, "SELECT session_key, json_extract(metadata_json, '$._cc_session_id') AS cc FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'run-close'"))
      .toEqual([{ session_key: 'S1', cc: 'S1' }])
    expect(read(w, "SELECT session_id FROM staging WHERE role = 'user' AND content LIKE '%<task-notification>%'")).toEqual([{ session_id: 'S1' }])
  }, 120_000)
})
