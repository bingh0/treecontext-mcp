/**
 * Row integrity under load (unit 4 of the beta.5 build, D560, D561, D653):
 * every row lands in the right lane with the right writer, its run and the
 * time its hook received its event, when a main agent and a workflow's
 * subagents write at once.
 *
 * Three parts, each checked against the recording's own record of who made
 * each call (the payload's `agent_id`, absent on the main agent's events)
 * and of which run each subagent was in (its stop's transcript path, the
 * client's run file), never against the journal's own reading:
 *
 *  1. The census: the recordings that have a main agent working beside a
 *     workflow (or beside an Agent-tool subagent), replayed through the
 *     commands install wires in both drain modes the census tests use: the
 *     drain once after the whole session, and the drain after every event,
 *     as a serving process drains between hooks.
 *  2. Writers at once: the hooks of a launch and its subagents' starts, and
 *     then each agent's next call, started as separate processes and held
 *     at a common barrier (every hook loaded and blocked on its stdin before
 *     any gets its payload: replayRecordedAtOnce), the way the client runs
 *     the hooks of agents that work side by side.
 *  3. Best effort at size (D665: extremes are attended to, not contract
 *     rows): every 2.1.328 recording's session at once in one store, its
 *     events fired in waves, the i-th event of every session together, each
 *     session's own events in its own order. COMPOSED, said as such: no
 *     payload is written or repeated; what is composed is only that the
 *     sessions share one store and one clock.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import {
  recordedSession, replayRecordedSession, replayRecordedAtOnce, replayEventsAtOnce, canHoldHooksAtBarrier, clientRunFilesBeside, installedCommandsFor, RECORDED_HOOK_EVENTS, type ReplayedEvent,
} from './journal/standins.js'
import { workflowRunOfTranscriptPath, workflowLaunchOf, markWaiting, joinWorkflowRun, PLACED_BY_LAUNCH, WORKFLOW_SUBAGENT_TYPE } from '../src/workflow-runs.js'
import { agentStampOf, registerSubagent } from '../src/persistence/session-registry.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
interface Session { file: string; events: Events; fired: Map<number, ReplayedEvent> }

const TOOL_EVENTS = new Set(['PostToolUse', 'PostToolUseFailure'])

/** Which run the client's own record puts each subagent of a recording in:
 *  the run its stop's transcript path names, else the one run file that
 *  names it among the agents it started (as subagent-endings-census reads
 *  it). */
function recordedRuns(version: string, file: string, events: Events): Map<string, string> {
  const out = new Map<string, string>()
  const dir = join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, ''))
  if (existsSync(dir)) {
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((p) => p.endsWith('journal.jsonl'))) {
      const run = workflowRunOfTranscriptPath(join(dir, f))!
      for (const l of readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)) {
        const v = JSON.parse(l) as Record<string, unknown>
        if (v['type'] === 'started' && typeof v['agentId'] === 'string') out.set(v['agentId'], run)
      }
    }
  }
  for (const e of events) {
    const run = e['hook_event_name'] === 'SubagentStop' ? workflowRunOfTranscriptPath(e['agent_transcript_path']) : null
    if (run !== null) out.set(String(e['agent_id']), run)
  }
  return out
}

interface Owner { agent: string | null; type: string | null; session: string; line: number; file: string }

/** Who made each call, by the client's id for it: the agent of the event
 *  that carried the call (its own PostToolUse or PostToolUseFailure, else
 *  the batch's account of it), and the line that delivered it. */
function ownersOf(s: Session): Map<string, Owner> {
  const own = new Map<string, Owner>()
  const viaBatch = new Map<string, Owner>()
  s.events.forEach((e, line) => {
    const agent = typeof e['agent_id'] === 'string' && e['agent_id'] !== '' ? e['agent_id'] : null
    const o = (id: unknown): void => {
      if (typeof id !== 'string') return
      const who: Owner = { agent, type: typeof e['agent_type'] === 'string' ? e['agent_type'] : null, session: String(e['session_id']), line, file: s.file }
      const ev = String(e['hook_event_name'])
      if (TOOL_EVENTS.has(ev)) { expect(own.has(id), `${s.file}: call ${id} carried by two events of its own`).toBe(false); own.set(id, who) }
      else if (!viaBatch.has(id)) viaBatch.set(id, who)
    }
    if (TOOL_EVENTS.has(String(e['hook_event_name']))) o(e['tool_use_id'])
    if (e['hook_event_name'] === 'PostToolBatch' && Array.isArray(e['tool_calls'])) for (const c of e['tool_calls'] as Array<Record<string, unknown>>) o(c['tool_use_id'])
  })
  // The recording agrees with itself: a batch names a call's own agent.
  for (const [id, b] of viaBatch) { const x = own.get(id); if (x) expect(b.agent, `${s.file}: call ${id}'s batch and its own event name two agents`).toBe(x.agent) }
  for (const [id, b] of viaBatch) if (!own.has(id)) own.set(id, b)
  return own
}

/** The call an identical earlier call of the same agent was folded into,
 *  or null: D509 keeps the fold of a repeated identical captured event in
 *  one lane "as today" (the store's window, DEDUP_WINDOW_SECS, 300 s from
 *  the last occurrence, by the lane's session and agent): the same agent,
 *  the same session, the same tool, input and result, an earlier call that
 *  has its row, its hook run within the window. */
function foldedInto(s: Session, owners: Map<string, Owner>, byCall: Map<string, Row[]>, id: string): string | null {
  const o = owners.get(id)!
  const e = s.events[o.line]!
  const same = (x: Record<string, unknown>): boolean => x['tool_name'] === e['tool_name'] && JSON.stringify(x['tool_input']) === JSON.stringify(e['tool_input'])
    && JSON.stringify(x['tool_response'] ?? x['error']) === JSON.stringify(e['tool_response'] ?? e['error'])
  const at = s.fired.get(o.line)?.startedAt
  for (const [other, p] of owners) {
    if (other === id || p.line >= o.line || p.agent !== o.agent || p.session !== o.session) continue
    if (!same(s.events[p.line]!) || (byCall.get(other) ?? []).length !== 1) continue
    const then = s.fired.get(p.line)?.endedAt
    if (at !== undefined && then !== undefined && at - then <= 300) return other
  }
  return null
}

interface Row { node_id: string; rowid: number; session_key: string | null; created_at: number; meta: Record<string, unknown> }

export interface Census { calls: number; mainCalls: number; subagentCalls: number; agents: number; summaries: number; folded: number; mismatches: string[] }

/**
 * Every row the journal holds for the sessions, read by plain SQL, against
 * the recordings: each recorded call is one row, no more; its writer is the
 * agent the payload named (none for the main agent's: no `_writer`, no
 * `_writer_agent_id`), its run the run the client's own record puts that
 * agent in, its time within the moment its hook ran, its session the
 * event's; a lane's calls read back in the order its agent made them; every
 * row naming an agent names one the recording holds. Mismatches are
 * collected and returned, the counts beside them.
 */
function census(w: CaptureWorld, sessions: Array<Session & { version: string }>): Census {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  const mismatches: string[] = []
  const miss = (m: string): void => { mismatches.push(m) }
  try {
    const rows = (db.prepare('SELECT node_id, rowid, session_key, created_at, metadata_json FROM nodes').all() as Array<{ node_id: string; rowid: number; session_key: string | null; created_at: number; metadata_json: string | null }>)
      .map((r) => ({ ...r, meta: JSON.parse(r.metadata_json ?? '{}') as Record<string, unknown> })) as Row[]
    const byCall = new Map<string, Row[]>()
    for (const r of rows) {
      const id = r.meta['tool_use_id']
      if (typeof id === 'string') byCall.set(id, [...(byCall.get(id) ?? []), r])
    }
    let calls = 0, mainCalls = 0, subagentCalls = 0, summaries = 0, folded = 0
    const agents = new Set<string>()
    const agentsOfRecordings = new Set<string>()
    const ownedIds = new Set<string>()
    for (const s of sessions) {
      const owners = ownersOf(s)
      const runs = recordedRuns(s.version, s.file, s.events)
      for (const e of s.events) if (typeof e['agent_id'] === 'string') agentsOfRecordings.add(e['agent_id'])
      const lanes = new Map<string, Array<{ line: number; row: Row }>>()
      for (const [id, o] of owners) {
        ownedIds.add(id)
        const got = byCall.get(id) ?? []
        if (got.length === 0 && foldedInto(s, owners, byCall, id) !== null) { folded++; continue }
        if (got.length !== 1) { miss(`${s.file}: call ${id} of ${o.agent ?? 'the main agent'} is ${got.length} rows`); continue }
        const r = got[0]!
        calls++
        const fired = s.fired.get(o.line)
        if (!fired) { miss(`${s.file}: line ${o.line} was never fired`); continue }
        // The time its hook received the event, never the drain's (D653).
        if (!(r.created_at >= fired.startedAt - 0.001 && r.created_at <= fired.endedAt + 0.001)) miss(`${s.file}: call ${id}'s time ${r.created_at} is outside its hook's run ${fired.startedAt}..${fired.endedAt}`)
        if (r.session_key !== o.session && r.session_key !== fired.payload['session_id']) miss(`${s.file}: call ${id} is in session ${r.session_key}, its event's is ${String(fired.payload['session_id'])}`)
        if (o.agent === null) {
          mainCalls++
          if (r.meta['_writer'] !== undefined || r.meta['_writer_agent_id'] !== undefined || r.meta['_writer_run'] !== undefined) {
            miss(`${s.file}: the main agent's call ${id} is stamped ${JSON.stringify([r.meta['_writer'], r.meta['_writer_agent_id'], r.meta['_writer_run']])}`)
          }
        } else {
          subagentCalls++
          agents.add(o.agent)
          if (r.meta['_writer_agent_id'] !== o.agent) miss(`${s.file}: ${o.agent}'s call ${id} names ${String(r.meta['_writer_agent_id'])} as its writer`)
          const stamp = agentStampOf(db as never, String(fired.payload['session_id']), o.type, o.agent)
          if (r.meta['_writer'] !== stamp.writer) miss(`${s.file}: ${o.agent}'s call ${id} is written by ${String(r.meta['_writer'])}, its lane's writer is ${stamp.writer}`)
          const run = runs.get(o.agent) ?? null
          if ((r.meta['_writer_run'] ?? null) !== run) miss(`${s.file}: ${o.agent}'s call ${id} names run ${String(r.meta['_writer_run'] ?? null)}, the client's record ${String(run)}`)
          if (stamp.run !== run) miss(`${s.file}: ${o.agent}'s lane is in run ${String(stamp.run)}, the client's record ${String(run)}`)
        }
        const lane = o.agent ?? `main:${o.session}`
        lanes.set(lane, [...(lanes.get(lane) ?? []), { line: o.line, row: r }])
      }
      // Each lane's calls, ordered by their times (ties by rowid), read back
      // in the order the agent made them: no call ahead of one whose hook
      // ran wholly before it. Calls fired at once (one agent's parallel
      // calls of one message, whose hooks the client runs side by side) have
      // no order between them to keep.
      for (const [lane, xs] of lanes) {
        const byTime = [...xs].sort((a, b) => a.row.created_at - b.row.created_at || a.row.rowid - b.row.rowid)
        for (let k = 1; k < byTime.length; k++) {
          const before = s.fired.get(byTime[k - 1]!.line)!, later = s.fired.get(byTime[k]!.line)!
          if (later.endedAt < before.startedAt) miss(`${s.file}: lane ${lane} reads line ${byTime[k]!.line} after line ${byTime[k - 1]!.line}, whose hook ran after it`)
        }
      }
      // Its subagents' summaries: in the lane of the agent that stopped,
      // and of that agent's run.
      for (const r of rows) {
        if (r.meta['kind'] !== 'subagent-summary') continue
        const a = r.meta['_writer_agent_id']
        if (typeof a !== 'string' || !s.events.some((e) => e['agent_id'] === a)) continue
        summaries++
        const run = runs.get(a) ?? null
        if ((r.meta['_writer_run'] ?? null) !== run) miss(`${s.file}: ${a}'s summary names run ${String(r.meta['_writer_run'] ?? null)}, the client's record ${String(run)}`)
      }
    }
    for (const [id, rs] of byCall) if (!ownedIds.has(id)) miss(`a row for call ${id}, which no recording holds (${rs.length})`)
    // No row names an agent no recording holds, and no developer turn or
    // turn's reply names a subagent.
    for (const r of rows) {
      const a = r.meta['_writer_agent_id']
      if (typeof a === 'string' && !agentsOfRecordings.has(a) && r.meta['_writer_src'] === 'hook') miss(`row ${r.node_id} names ${a}, an agent no recording holds`)
      if (r.meta['source'] === 'auto-capture' && r.meta['tool_name'] === undefined && r.meta['kind'] === undefined && (r.meta['_writer'] !== undefined || a !== undefined)) {
        miss(`row ${r.node_id} (${String(r.meta['role'])}, the main agent's turn) is stamped ${String(r.meta['_writer'])}`)
      }
    }
    return { calls, mainCalls, subagentCalls, agents: agents.size, summaries, folded, mismatches }
  } finally { db.close() }
}

/** One recorded session with the client's run files where the client keeps
 *  them, where the recording has them. */
function prepared(w: CaptureWorld, version: string, file: string): Session & { version: string } {
  if (existsSync(join(RECORDED_HOOK_EVENTS, version, 'run-files', file.replace(/\.ndjson$/, '')))) clientRunFilesBeside(w, version, file)
  return { version, file, events: recordedSession(version, file), fired: new Map() }
}
const keep = (s: Session, fired: ReplayedEvent[]): void => { for (const f of fired) s.fired.set(f.line, f) }

// ── 1. The census, in both drain modes ─────────────────────────────────

/** Recordings with a main agent working beside subagents (its own events
 *  between a subagent's start and its last call), the two workflows at
 *  once, the nested one, the /clear, the relaunches and stops; the drain
 *  after every event for the five that hold the most interleaving. */
const CENSUS: Array<[version: string, file: string, everyEvent: boolean]> = [
  ['2.1.328', 'workflow-main-agent-works-alongside.ndjson', true],
  ['2.1.328', 'two-workflows-at-once.ndjson', true],
  ['2.1.328', 'two-workflows-one-name-one-stopped.ndjson', false],
  ['2.1.328', 'workflow-relaunched-twice-none-replayed.ndjson', true],
  ['2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson', false],
  ['2.1.328', 'workflow-identical-read.ndjson', false],
  ['2.1.328', 'workflow-named-agent-type.ndjson', false],
  ['2.1.328', 'workflow-turn-limits-3-and-6.ndjson', false],
  ['2.1.327', 'workflow-nested.ndjson', true],
  ['2.1.327', 'workflow-stopped-and-relaunched.ndjson', false],
  ['2.1.327', 'terminal-clear-stop-restart.ndjson', true],
  ['2.1.327', 'agent-tool-failures-and-turn-limits.ndjson', false],
]

/** The census's counts, for the unit's report (the census itself fails on
 *  any mismatch). */
const COUNTS: Record<string, Omit<Census, 'mismatches'>> = {
  'workflow-main-agent-works-alongside.ndjson': { calls: 10, mainCalls: 4, subagentCalls: 6, agents: 3, summaries: 3, folded: 0 },
  'two-workflows-at-once.ndjson': { calls: 7, mainCalls: 2, subagentCalls: 5, agents: 5, summaries: 5, folded: 0 },
  'two-workflows-one-name-one-stopped.ndjson': { calls: 6, mainCalls: 4, subagentCalls: 2, agents: 2, summaries: 2, folded: 0 },
  'workflow-relaunched-twice-none-replayed.ndjson': { calls: 11, mainCalls: 8, subagentCalls: 3, agents: 3, summaries: 3, folded: 2 },
  'workflow-relaunch-2-replayed-1-ran.ndjson': { calls: 7, mainCalls: 6, subagentCalls: 1, agents: 1, summaries: 3, folded: 0 },
  'workflow-identical-read.ndjson': { calls: 5, mainCalls: 2, subagentCalls: 3, agents: 3, summaries: 3, folded: 0 },
  'workflow-named-agent-type.ndjson': { calls: 5, mainCalls: 3, subagentCalls: 2, agents: 2, summaries: 2, folded: 0 },
  'workflow-turn-limits-3-and-6.ndjson': { calls: 10, mainCalls: 1, subagentCalls: 9, agents: 2, summaries: 0, folded: 0 },
  'workflow-nested.ndjson': { calls: 1, mainCalls: 1, subagentCalls: 0, agents: 0, summaries: 5, folded: 0 },
  'workflow-stopped-and-relaunched.ndjson': { calls: 8, mainCalls: 6, subagentCalls: 2, agents: 2, summaries: 3, folded: 1 },
  'terminal-clear-stop-restart.ndjson': { calls: 16, mainCalls: 11, subagentCalls: 5, agents: 3, summaries: 3, folded: 0 },
  'agent-tool-failures-and-turn-limits.ndjson': { calls: 6, mainCalls: 4, subagentCalls: 2, agents: 2, summaries: 0, folded: 0 },
}

describe('the census: every recorded call is one row, of its own writer, lane, run and moment', () => {
  for (const [version, file, everyEvent] of CENSUS) {
    for (const mode of everyEvent ? ['at the end', 'after every event'] as const : ['at the end'] as const) {
      it(`${version}/${file}, the drain ${mode}`, async () => {
        const w = world()
        await openCaptureWorld(w)
        const s = prepared(w, version, file)
        if (mode === 'at the end') {
          keep(s, replayRecordedSession(w, s.events))
          await drainStaging(w)
        } else {
          for (let i = 0; i < s.events.length; i++) {
            keep(s, replayRecordedSession(w, s.events, { lines: (l) => l === i }))
            await drainStaging(w)
          }
        }
        const c = census(w, [s])
        expect(c.mismatches).toEqual([])
        const { mismatches: _m, ...counts } = c
        console.log(`[row-integrity] ${file} ${mode}: ${JSON.stringify(counts)}`)
        expect(counts).toEqual(COUNTS[file])
      }, 300_000)
    }
  }
})

// ── 2. Writers at once, held at a barrier ──────────────────────────────

/** The waves of a recording's events from its first launch: the hooks the
 *  client would run at once. Every launch with every subagent start before
 *  the first subagent call; then each run of tool calls by distinct agents
 *  (the main agent's among them), gathered while no agent repeats, the
 *  other events of a subagent not in the run (its batch's account, its
 *  stop) fired after the run, alone and in their order. A main agent's
 *  event that is no tool call (a prompt, a result, a stop) ends the run
 *  and fires alone. No agent's own events are reordered: an agent that
 *  acts again ends the run first. */
function waves(events: Events): Array<number[]> {
  const isLaunch = (e: Record<string, unknown>): boolean => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null
  const launch = events.findIndex(isLaunch)
  const out: Array<number[]> = []
  for (let i = 0; i < launch; i++) out.push([i])
  const firstCall = events.findIndex((e, i) => i > launch && typeof e['agent_id'] === 'string' && TOOL_EVENTS.has(String(e['hook_event_name'])))
  // One message can launch two workflows, and their starts come beside
  // them (two-workflows-at-once: a start before the second launch).
  const opening = events.map((e, i) => (i >= launch && (firstCall < 0 || i < firstCall) && (isLaunch(e) || e['hook_event_name'] === 'SubagentStart') ? i : -1)).filter((i) => i >= 0)
  out.push(opening)
  const used = new Set(opening)
  let run: number[] = []
  let after: number[] = []
  const agentOf = (i: number): string => (typeof events[i]!['agent_id'] === 'string' ? String(events[i]!['agent_id']) : 'main')
  const flush = (): void => {
    if (run.length > 0) out.push(run)
    for (const x of after) out.push([x])
    run = []; after = []
  }
  for (let i = launch + 1; i < events.length; i++) {
    if (used.has(i)) continue
    const a = agentOf(i)
    const busy = run.some((x) => agentOf(x) === a) || after.some((x) => agentOf(x) === a)
    if (TOOL_EVENTS.has(String(events[i]!['hook_event_name']))) {
      if (busy) flush()
      run.push(i)
    } else if (a !== 'main' || events[i]!['hook_event_name'] === 'PostToolBatch' || installedCommandsFor(events[i]!).length === 0) {
      after.push(i)
    } else {
      flush()
      out.push([i])
    }
  }
  flush()
  return out
}

describe('writers at once: the hooks of agents side by side, separate processes held at a barrier', () => {
  const ROUNDS = Number(process.env['ROW_INTEGRITY_ROUNDS'] ?? 3)
  for (const file of ['workflow-main-agent-works-alongside.ndjson', 'two-workflows-at-once.ndjson']) {
    it.skipIf(!canHoldHooksAtBarrier())(`2.1.328/${file}: ${ROUNDS} rounds, every row of its own writer, lane and run`, async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const w = world()
        await openCaptureWorld(w)
        const s = prepared(w, '2.1.328', file)
        const plan = waves(s.events)
        // Every event fired exactly once, and no agent's own events reordered.
        expect(plan.flat().sort((a, b) => a - b)).toEqual(s.events.map((_, i) => i))
        const order = plan.flat()
        for (const a of new Set(s.events.map((e) => e['agent_id'] ?? 'main'))) {
          // An agent's events that reach a hook (a batch's account comes
          // after its calls' own, whichever wave they fired in).
          const mine = order.filter((i) => (s.events[i]!['agent_id'] ?? 'main') === a && s.events[i]!['hook_event_name'] !== 'PostToolBatch' && installedCommandsFor(s.events[i]!).length > 0)
          expect(mine, `${String(a)}'s events reordered`).toEqual([...mine].sort((x, y) => x - y))
        }
        const atOnce = plan.filter((xs) => xs.length > 1)
        expect(atOnce.length).toBeGreaterThan(1)
        for (const xs of plan) {
          if (xs.length === 1) keep(s, replayRecordedSession(w, s.events, { lines: (l) => l === xs[0] }))
          else keep(s, await replayRecordedAtOnce(w, s.events, xs))
        }
        await drainStaging(w)
        const c = census(w, [s])
        expect(c.mismatches, `round ${round}`).toEqual([])
        const { mismatches: _m, ...counts } = c
        expect(counts).toEqual(COUNTS[file])
        // Every lane placed in the run the client's record names, none
        // left waiting with a run beside it or without one.
        const db = new DatabaseSync(w.dbPath!, { readOnly: true })
        try {
          const regs = db.prepare("SELECT agent_id, workflow_run, workflow_wait, workflow_placed_by, workflow_candidates, started_at FROM session_registry WHERE agent_id != ''").all() as Array<{ agent_id: string; workflow_run: string | null; workflow_wait: number | null }>
          const runs = recordedRuns('2.1.328', file, s.events)
          for (const r of regs) expect([r.agent_id, r.workflow_run, r.workflow_wait], `round ${round}: ${JSON.stringify(regs)}`).toEqual([r.agent_id, runs.get(r.agent_id) ?? null, null])
        } finally { db.close() }
        for (const f of defers.splice(0).reverse()) await f()
      }
    }, 600_000)
  }
})

// ── 2b. The interleaving the barrier found, forced ─────────────────────

describe('a start\'s hook beside its launch\'s: the open joins the lane between the start\'s read and its write', () => {
  // Seen with the hooks held at the barrier above (workflow-main-agent-
  // works-alongside, 1 round in 25 on the machine of 2026-11-20): the
  // start read no launch, the launch's open joined the lane, and the
  // start's wait was written after it, a lane in its run left waiting.
  // Here the moment is staged: markWaiting's read of the lane returns, and
  // the launch's open (a second connection) joins it before the write.
  it('the lane keeps the run the open joined, with no wait beside it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const db = w.store!.store.database
    registerSubagent(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }, 11)
    const other = new DatabaseSync(w.dbPath!)
    defers.push(() => other.close())
    let joined = false
    const staged = {
      prepare(sql: string) {
        const st = db.prepare(sql)
        if (!sql.startsWith('SELECT workflow_run, workflow_wait')) return st
        return { get: (...p: unknown[]) => { const r = (st.get as (...a: unknown[]) => unknown)(...p); joinWorkflowRun(other as never, 's1', 'a1', 'wf_A', PLACED_BY_LAUNCH, 12); joined = true; return r }, all: st.all.bind(st), run: st.run.bind(st) }
      },
    }
    expect(markWaiting(staged as never, 's1', 'a1', 12, [])).toBe(false)
    expect(joined).toBe(true)
    const reg = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      expect(reg.prepare("SELECT workflow_run, workflow_wait, workflow_placed_by FROM session_registry WHERE agent_id = 'a1'").get()).toEqual({ workflow_run: 'wf_A', workflow_wait: null, workflow_placed_by: PLACED_BY_LAUNCH })
    } finally { reg.close() }
  })
})

// ── 3. Best effort at size: every 2.1.328 session at once in one store ──

describe('best effort at size (D665): every 2.1.328 recording\'s session writing at once into one store', () => {
  it.skipIf(!canHoldHooksAtBarrier())('every row of every session keeps its writer, lane, run and moment', async () => {
    const w = world()
    await openCaptureWorld(w)
    // The workflow and Agent-tool sessions of 2.1.328, each its own session
    // id as recorded; the killed session is left out (its second session
    // starts in the same directory 20 s later, an order waves would break).
    const files = readdirSync(join(RECORDED_HOOK_EVENTS, '2.1.328')).filter((f) => f.endsWith('.ndjson') && f !== 'session-killed-with-workflow-running.ndjson').sort()
    const sessions = files.map((f) => prepared(w, '2.1.328', f))
    const depth = Math.max(...sessions.map((s) => s.events.length))
    for (let i = 0; i < depth; i++) {
      // The i-th event of every session, at once: one store, its sessions'
      // hooks contending for it together.
      const wave = sessions.filter((s) => i < s.events.length)
      const fired = await replayEventsAtOnce(w, wave.map((s) => ({ events: s.events, line: i })))
      wave.forEach((s, j) => keep(s, [fired[j]!]))
      if (i % 8 === 7) await drainStaging(w)
    }
    await drainStaging(w)
    const c = census(w, sessions)
    expect(c.mismatches).toEqual([])
    // The sizes, for the report: every agent's calls and summaries.
    expect(c.agents).toBeGreaterThan(30)
    console.log(`[row-integrity] best effort at size: ${sessions.length} sessions, ${c.agents} subagents with calls, ${c.calls} calls (${c.mainCalls} the main agents', ${c.subagentCalls} subagents'), ${c.summaries} summaries`)
  }, 900_000)
})
