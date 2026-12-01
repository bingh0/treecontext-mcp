/**
 * The fork unit's rows on the three 2.1.330 recordings of round six
 * (tests/fixtures/claude-code-hooks/README.md, "Three more 2.1.330
 * recordings"), replayed whole through the hooks install wires, each
 * session under a client stand-in, as journal-forks' steps replay them.
 * No client event is written here.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { openCaptureWorld, drainStaging, hookJson, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayPerSession, startSessionClient, type SessionClient } from './journal/standins.js'
import { forkLinkOf } from '../src/persistence/fork-links.js'
import { forkStartLine } from '../src/forks.js'
import { workflowLaunchOf, taskNotificationOf } from '../src/workflow-runs.js'
import { takeForkTell, forkPendingPath } from '../src/hooks/fork-event.js'
import { forkTellPath } from '../src/hooks/fork-quick.js'
import { lockWrites, unlock, drain, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const V = '2.1.330'
const HOOK_CLOCK = new URL('./helpers/hook-clock.mjs', import.meta.url).href
// The hook clock frozen at the moment given (D1713): the store holds that
// moment exactly. Where a hook meets a locked store the clock must run
// (runningClockAt): the hook gives up at a deadline it reads from Date.now.
const runningClockAt = (at: number): Record<string, string> => ({ NODE_OPTIONS: `--import=${HOOK_CLOCK}`, TC_HOOK_CLOCK_AT: String(at) })
const clockAt = (at: number): Record<string, string> => ({ ...runningClockAt(at), TC_HOOK_CLOCK_FROZEN: '1' })
const base = Math.floor(Date.now() / 1000) - 86_400

const sql = <T>(w: CaptureWorld, q: string, ...p: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(q).all(...p) as T[] } finally { db.close() }
}
const contextOf = (stdout: readonly string[]): string => {
  for (const o of stdout) {
    const ctx = (hookJson(o)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
    if (typeof ctx === 'string') return ctx
  }
  return ''
}

async function replay(file: string, o: { share: boolean; oldInstall?: boolean; before?: (line: number, events: Array<Record<string, unknown>>, w: CaptureWorld) => void }): Promise<{ w: CaptureWorld; events: Array<Record<string, unknown>>; out: Map<number, string[]> }> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession(V, file)
  const ids = [...new Set(events.map((e) => String(e['session_id'])))]
  const clients: Record<string, SessionClient> = {}
  const shared = o.share ? startSessionClient(w) : null
  for (const id of ids) clients[id] = shared ?? startSessionClient(w)
  const out = new Map<number, string[]>()
  for (let i = 0; i < events.length; i++) {
    o.before?.(i, events, w)
    const r = replayPerSession(w, events, clients, { lines: (l) => l === i, env: clockAt(base + i), ...(o.oldInstall ? { oldInstall: true } : {}) })
    out.set(i, r.flatMap((x) => x.stdout))
  }
  await drainStaging(w)
  return { w, events, out }
}

describe('rec5f under an install from before the fork\'s start was wired', () => {
  // S1 -/branch-> S2 -/clear-> S3, the carried subagents' events under S3.
  // The journal never sees S2's start; S3's start is a /clear's, its
  // predecessor read from the client process's marker, which S1's start
  // wrote last (S2's start reached no hook, and S2 sent nothing before its
  // end): S3 continues S1 as an ordinary /clear. No fork is linked: S2 is
  // known only by its end (a stray end, D872), and the run is followed in
  // S3 by the /clear line, as before forks.
  it('links S3 to S1 as a /clear, links no fork, and the run closes in S3 with one lane per subagent', async () => {
    const { w, events } = await replay('terminal-branch-then-clear-with-subagents-running.ndjson', { share: true, oldInstall: true })
    const s1 = String(events[0]!['session_id'])
    const start2 = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'fork')
    const s2 = String(events[start2]!['session_id'])
    const start3 = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'clear')
    const s3 = String(events[start3]!['session_id'])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect([forkLinkOf(db as never, s2), forkLinkOf(db as never, s3)]).toEqual([null, null])
    } finally { db.close() }
    expect(sql(w, 'SELECT value FROM store_config WHERE key = ?', `session_chain:${s3}`)).toEqual([{ value: JSON.stringify(s1) }])
    expect(sql(w, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY session_id")).toEqual([s1, s3].sort().map((s) => ({ session_id: s })))
    const launch = events.map((e) => (e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null)).find((l) => l !== null)!
    const result = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
    const [l] = sql<{ session_id: string; ended_at: number | null }>(w, 'SELECT session_id, ended_at FROM workflow_launches WHERE run = ?', launch.run)
    expect(l!.session_id).toBe(s1)
    expect(l!.ended_at!).toBe(base + result)
    const lanes = sql<{ agent_id: string; n: number; session_id: string }>(w, 'SELECT agent_id, COUNT(*) AS n, session_id FROM session_registry WHERE workflow_run = ? GROUP BY agent_id', launch.run)
    expect(lanes.map((x) => [x.n, x.session_id])).toEqual([[1, s1], [1, s1], [1, s1]])
  })
})

describe('rec5e: a /fork copy, linked at its first prompt as the field has it (D905)', () => {
  it('is told its origin is not known at its start, then linked as a copy at its prompt and told its line there, once', async () => {
    let path = ''
    const { w, events, out } = await replay('terminal-fork-copy-takes-a-turn-then-stopped.ndjson', {
      share: false,
      before: (i, ev, wo) => {
        // TEST-MADE from the README's words: the copy's provenance row
        // (via "background") written before its first prompt, after its start.
        const e = ev[i]!
        const copyStart = ev.findIndex((x) => x['hook_event_name'] === 'SessionStart' && x['source'] === 'fork')
        if (i === copyStart) path = join(wo.proj!, String(e['transcript_path']).split('/').pop()!)
        if (copyStart >= 0 && i > copyStart && e['hook_event_name'] === 'UserPromptSubmit' && e['session_id'] === ev[copyStart]!['session_id'] && path !== '') {
          writeFileSync(path, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: e['session_id'], sessions: [{ type: 'claude_code_session', id: ev[0]!['session_id'], via: 'background' }] })}\n`)
        }
      },
    })
    const s1 = String(events[0]!['session_id'])
    const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'fork')
    const s2 = String(events[start]!['session_id'])
    const prompt = events.findIndex((e, i) => i > start && e['hook_event_name'] === 'UserPromptSubmit' && e['session_id'] === s2)
    expect(contextOf(out.get(start)!)).toBe(forkStartLine({ origin: null, kind: 'unknown', sign: '', at: 0, start: 'seen' }))
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    let link
    try { link = forkLinkOf(db as never, s2) } finally { db.close() }
    expect(link).toMatchObject({ origin: s1, kind: 'copy', via: 'background' })
    expect(link!.moved).toBeUndefined()
    // the copy's line, at its prompt, once (the original's run still open, staying there)
    const told = contextOf(out.get(prompt)!)
    const run = events.map((e) => (e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null)).find((l) => l !== null)!.run
    expect(told.split('\n')[0]).toBe(forkStartLine(link!, [run]))
    expect(takeForkTell(w.dbPath!, s2)).toBe(false)
    // the copy's turn and its claude stop leave the original's run and lanes S1's
    expect(sql(w, 'SELECT session_id FROM workflow_launches WHERE run = ?', run)).toEqual([{ session_id: s1 }])
    expect(sql(w, 'SELECT COUNT(*) AS n FROM session_registry WHERE session_id = ? AND agent_id != \'\'', s2)).toEqual([{ n: 0 }])
  })
})

describe('R-4: a /fork copy whose every later event waits out an outage, its end too (rec5e, D905)', () => {
  it('outage: a lock taken after the copy\'s start holds its prompt, its stop and its end; the drain reads its transcript again at the replayed prompt, links it as a copy, and lets its markers go once its end lands', async () => {
    const w = world() as WorkflowOutageWorld
    await openCaptureWorld(w)
    w.wo = { locker: null } as unknown as NonNullable<WorkflowOutageWorld['wo']>
    const events = recordedSession(V, 'terminal-fork-copy-takes-a-turn-then-stopped.ndjson')
    const s1 = String(events[0]!['session_id'])
    const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'fork')
    const s2 = String(events[start]!['session_id'])
    const prompt = events.findIndex((e, i) => i > start && e['hook_event_name'] === 'UserPromptSubmit' && e['session_id'] === s2)
    const end = events.findIndex((e, i) => i > start && e['hook_event_name'] === 'SessionEnd' && e['session_id'] === s2)
    expect([start < prompt, prompt < end]).toEqual([true, true])
    const clients: Record<string, SessionClient> = {}
    for (const id of new Set(events.map((e) => String(e['session_id'])))) clients[id] = startSessionClient(w)
    let path = ''
    for (let i = 0; i <= end; i++) {
      if (i === start + 1) await lockWrites(w)
      if (i === start) path = join(w.proj!, String(events[i]!['transcript_path']).split('/').pop()!)
      // TEST-MADE from the README's words, as rec5e: the copy's provenance
      // row (via "background") written before its first prompt.
      if (i === prompt) writeFileSync(path, `${JSON.stringify({ type: 'derived-from', v: 1, sessionId: s2, sessions: [{ type: 'claude_code_session', id: s1, via: 'background' }] })}\n`)
      replayPerSession(w, events, clients, { lines: (l) => l === i, env: runningClockAt(base + i) })
    }
    await unlock(w)
    // The end only waited: the markers its replays read stay beside the store.
    expect(existsSync(forkPendingPath(w.dbPath!, s2))).toBe(true)
    await drain(w.dbPath!)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    let link
    try { link = forkLinkOf(db as never, s2) } finally { db.close() }
    expect(link).toMatchObject({ origin: s1, kind: 'copy', via: 'background' })
    // None of the copy's markers outlives its landed end (F9's caveat): the
    // pending one its link took away, and the line to tell that the link at
    // the replayed prompt left, no prompt of the ended copy ever to tell it.
    expect([existsSync(forkPendingPath(w.dbPath!, s2)), existsSync(forkTellPath(w.dbPath!, s2))]).toEqual([false, false])
  }, 180_000)
})
