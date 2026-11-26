/**
 * (D1181) From the gate's probe, area B (the ordinary session): the task notification of an
 * ordinary background Agent-tool subagent (no workflow anywhere in the
 * session), met by a store another writer holds.
 *
 * At main the prompt hook staged the prompt and exited. At beta.5 it then
 * goes to the door (user-prompt-door.ts closeWorkflowRunAt), which settles
 * the subagent with an UPDATE; that UPDATE waits on the write lock for what
 * is left of the hook's budget, and when it fails the catch records a
 * capture gap whose words are a workflow's: "The workflow's run was not
 * closed at its result, so it reads as open." There is no workflow.
 *
 * Driven with the recorded session 2.1.327 agent-tool-background-return
 * (its events through the real hooks, its own notification prompt).
 */
import { describe, it, expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { type CaptureWorld, openCaptureWorld, runHook } from './journal/capture-harness.js'
import { recordedSession } from './journal/standins.js'
import { notificationAtDoor } from '../src/hooks/user-prompt-door.js'
import { DROPPED_TASK_NOTICE_LOST } from '../src/hooks/user-prompt-submit.js'
import { claimHookGaps } from '../src/hooks/gap-ledger.js'

type W = CaptureWorld & { cleanups: Array<() => unknown> }
function mkWorld(): W {
  const cleanups: Array<() => unknown> = []
  return { cleanups, defer: (fn: () => unknown) => { cleanups.push(fn) } } as unknown as W
}
async function done(w: W): Promise<void> { for (const f of w.cleanups.reverse()) await f() }

const HOOK_OF: Record<string, Parameters<typeof runHook>[1]> = {
  SessionStart: 'session-start', UserPromptSubmit: 'user-prompt-submit', PostToolUse: 'post-tool-use', Stop: 'stop',
  SubagentStart: 'subagent-start', SubagentStop: 'subagent-stop',
}

describe('D1181: an ordinary task notification at a write-locked store', () => {
  it('leaves a capture gap that speaks of the task, not of a workflow', async () => {
    const w = mkWorld()
    try {
      await openCaptureWorld(w)
      const events = recordedSession('2.1.327', 'agent-tool-background-return.ndjson')
      const note = events.find((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).trimStart().startsWith('<task-notification>'))!
      const until = events.indexOf(note)
      // The session up to the notification, through the real hooks.
      for (const e of events.slice(0, until)) {
        const hook = HOOK_OF[String(e['hook_event_name'])]
        if (hook === undefined) continue
        runHook(w, hook, { ...e, cwd: w.proj })
      }
      const session = String(note['session_id'])
      // No workflow in this session: the store holds no launch at all.
      const look = new DatabaseSync(w.dbPath!, { readOnly: true })
      try { expect((look.prepare('SELECT COUNT(*) AS n FROM workflow_launches').get() as { n: number }).n).toBe(0) } finally { look.close() }
      // Another writer takes the store (the prompt's own row is staged by
      // now in the live hook; this is the door part that follows it).
      const holder = new DatabaseSync(w.dbPath!)
      holder.exec('BEGIN IMMEDIATE')
      const t0 = Date.now()
      const told: string[][] = []
      try {
        await notificationAtDoor(w.dbPath!, session, { ...note, cwd: w.proj }, String(note['prompt']), Date.now() / 1000, (lines) => { told.push(lines) })
      } finally { holder.exec('ROLLBACK'); holder.close() }
      const waited = Date.now() - t0
      const gaps = claimHookGaps(w.dbPath!, { graceMs: 0 }).gaps
      expect(waited, 'the hook waited out its budget, not longer').toBeLessThan(20_000)
      expect(gaps.map((g) => g.lost).filter((l) => /workflow/i.test(String(l))), 'gap words about a workflow, in a session that ran none').toEqual([])
      // D1181: what the gap says was not done is the task notification's own settling.
      expect(gaps.map((g) => g.lost), 'the gap names what was not done').toEqual([DROPPED_TASK_NOTICE_LOST])
    } finally { await done(w) }
  }, 60_000)
})
