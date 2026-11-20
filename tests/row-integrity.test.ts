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
import { mcpOver, parseTool } from './journal/world.js'
import {
  recordedSession, replayRecordedSession, replayRecordedAtOnce, replayEventsAtOnce, canHoldHooksAtBarrier, clientRunFilesBeside, installedCommandsFor, RECORDED_HOOK_EVENTS, type ReplayedEvent,
} from './journal/standins.js'
import {
  workflowRunOfTranscriptPath, workflowLaunchOf, taskNotificationOf, markWaiting, joinWorkflowRun, placeAtStart, placeAtStop, placeFromRunFile, PLACED_BY_LAUNCH, PLACED_BY_START, PLACED_BY_STOP_PATH, PLACED_BY_RUN_FILE, WORKFLOW_SUBAGENT_TYPE,
} from '../src/workflow-runs.js'
import { registerSubagent } from '../src/persistence/session-registry.js'
import { decodeContent } from '../src/persistence/content-codec.js'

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

/** The calls the recording says the store folds (D509 keeps the fold of
 *  a repeated identical captured event in one lane "as today": the store's
 *  window, DEDUP_WINDOW_SECS, 300 s from the last occurrence, by the lane's
 *  session and agent): a call whose agent made the identical call (tool,
 *  input and result) earlier in the same session, its hook run within 300 s
 *  of that one's. Read from the recording and the replay's clock only. */
function foldsOf(s: Session, owners: Map<string, Owner>): Set<string> {
  const out = new Set<string>()
  const key = (e: Record<string, unknown>): string => JSON.stringify([e['tool_name'], e['tool_input'], e['tool_response'] ?? e['error']])
  const last = new Map<string, number>()
  for (const [id, o] of [...owners].sort((x, y) => x[1].line - y[1].line)) {
    const e = s.events[o.line]!
    if (!TOOL_EVENTS.has(String(e['hook_event_name']))) continue
    const k = `${o.session}|${o.agent ?? ''}|${key(e)}`
    const at = s.fired.get(o.line)?.startedAt
    const prev = last.get(k)
    if (prev !== undefined && at !== undefined && at - prev <= 300) out.add(id)
    if (at !== undefined) last.set(k, at)
  }
  return out
}

/** A subagent's report at the stop on `line`, as the recording holds it
 *  (D371, D492): the message of its hand-back call since its start, the
 *  delivered report; else the stop's own final message; null for neither. */
function reportOf(events: Events, line: number): string | null {
  const a = events[line]!['agent_id']
  for (let i = line - 1; i >= 0; i--) {
    const e = events[i]!
    if (e['agent_id'] !== a) continue
    if (e['hook_event_name'] === 'SubagentStart' || e['hook_event_name'] === 'SubagentStop') break
    if (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback') {
      const m = (e['tool_input'] as Record<string, unknown> | undefined)?.['message']
      if (typeof m === 'string' && m.trim() !== '') return m
    }
  }
  const m = events[line]!['last_assistant_message']
  return typeof m === 'string' && m.trim() !== '' ? m : null
}

/** The writer the recording says a subagent's rows carry (D488, D671): a
 *  workflow's lane (a default workflow subagent, or one the client's record
 *  puts in a run) its own, `<type>@<id>`; any other its type's. */
const recordedWriterOf = (agent: string, type: string | null, run: string | null): string =>
  type === WORKFLOW_SUBAGENT_TYPE || run !== null ? `${type ?? agent}@${agent}` : (type ?? agent)

interface Row { node_id: string; rowid: number; session_key: string | null; created_at: number; meta: Record<string, unknown> }

export interface Census { calls: number; mainCalls: number; subagentCalls: number; agents: number; summaries: number; folded: number; mismatches: string[] }

/**
 * Every row the journal holds for the sessions, read by plain SQL, against
 * the recordings alone (every expectation is read from the recorded events,
 * the client's run files and the replay's clock, never from the store's
 * registry): each recorded call is one row, or none where the recording
 * says the store folds it (foldsOf); its writer is the agent the payload
 * named, spelled as the recording says (recordedWriterOf; none at all for
 * the main agent's), its run the one the client's record puts that agent
 * in, its time within the moment its hook ran and equal to the moment the
 * hook staged it with, its session the event's; a lane's calls read back
 * in the order its agent made them; each subagent the recording starts and
 * stops with a final message has its summary row, once per stop, of its
 * own writer and run, holding that message, dated within its stop's hook;
 * no other row names an agent the recording holds. Mismatches are
 * collected and returned, the counts beside them.
 */
function census(w: CaptureWorld, sessions: Array<Session & { version: string }>): Census {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  const mismatches: string[] = []
  const miss = (m: string): void => { mismatches.push(m) }
  try {
    const rows = (db.prepare('SELECT node_id, rowid, session_key, created_at, metadata_json FROM nodes').all() as Array<{ node_id: string; rowid: number; session_key: string | null; created_at: number; metadata_json: string | null }>)
      .map((r) => ({ ...r, meta: JSON.parse(r.metadata_json ?? '{}') as Record<string, unknown> })) as Row[]
    const staged = new Map((db.prepare('SELECT tool_use_id, timestamp FROM staging WHERE tool_use_id IS NOT NULL').all() as Array<{ tool_use_id: string; timestamp: number }>).map((r) => [r.tool_use_id, r.timestamp]))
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
      const folds = foldsOf(s, owners)
      const runs = recordedRuns(s.version, s.file, s.events)
      for (const e of s.events) if (typeof e['agent_id'] === 'string') agentsOfRecordings.add(e['agent_id'])
      const lanes = new Map<string, Array<{ line: number; row: Row }>>()
      for (const [id, o] of owners) {
        ownedIds.add(id)
        const got = byCall.get(id) ?? []
        if (folds.has(id)) {
          folded++
          if (got.length !== 0) miss(`${s.file}: call ${id} of ${o.agent ?? 'the main agent'}, a repeat the store folds, is ${got.length} rows`)
          continue
        }
        if (got.length !== 1) { miss(`${s.file}: call ${id} of ${o.agent ?? 'the main agent'} is ${got.length} rows`); continue }
        const r = got[0]!
        calls++
        const fired = s.fired.get(o.line)
        if (!fired) { miss(`${s.file}: line ${o.line} was never fired`); continue }
        // The time its hook received the event, never the drain's (D653):
        // within the hook's run, and the very moment the hook staged.
        if (!(r.created_at >= fired.startedAt - 0.001 && r.created_at <= fired.endedAt + 0.001)) miss(`${s.file}: call ${id}'s time ${r.created_at} is outside its hook's run ${fired.startedAt}..${fired.endedAt}`)
        if (staged.get(id) !== r.created_at) miss(`${s.file}: call ${id}'s time ${r.created_at} is not the moment its hook staged it, ${String(staged.get(id))}`)
        if (r.session_key !== o.session && r.session_key !== fired.payload['session_id']) miss(`${s.file}: call ${id} is in session ${r.session_key}, its event's is ${String(fired.payload['session_id'])}`)
        if (o.agent === null) {
          mainCalls++
          if (r.meta['_writer'] !== undefined || r.meta['_writer_agent_id'] !== undefined || r.meta['_writer_run'] !== undefined) {
            miss(`${s.file}: the main agent's call ${id} is stamped ${JSON.stringify([r.meta['_writer'], r.meta['_writer_agent_id'], r.meta['_writer_run']])}`)
          }
        } else {
          subagentCalls++
          agents.add(o.agent)
          const run = runs.get(o.agent) ?? null
          if (r.meta['_writer_agent_id'] !== o.agent) miss(`${s.file}: ${o.agent}'s call ${id} names ${String(r.meta['_writer_agent_id'])} as its writer`)
          const writer = recordedWriterOf(o.agent, o.type, run)
          if (r.meta['_writer'] !== writer) miss(`${s.file}: ${o.agent}'s call ${id} is written by ${String(r.meta['_writer'])}, the recording's writer is ${writer}`)
          if ((r.meta['_writer_run'] ?? null) !== run) miss(`${s.file}: ${o.agent}'s call ${id} names run ${String(r.meta['_writer_run'] ?? null)}, the client's record ${String(run)}`)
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
      // Each subagent's summaries, from its own stops: one row per stop with
      // a report (reportOf), of a subagent the recording also started.
      const started = new Set(s.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))
      const stops = new Map<string, Array<{ line: number; message: string; type: string | null }>>()
      s.events.forEach((e, line) => {
        if (e['hook_event_name'] !== 'SubagentStop') return
        const a = String(e['agent_id'])
        const m = reportOf(s.events, line)
        if (started.has(a) && m !== null) stops.set(a, [...(stops.get(a) ?? []), { line, message: m, type: typeof e['agent_type'] === 'string' ? e['agent_type'] : null }])
      })
      for (const a of new Set(s.events.flatMap((e) => (typeof e['agent_id'] === 'string' ? [e['agent_id']] : [])))) {
        const got = rows.filter((r) => r.meta['kind'] === 'subagent-summary' && r.meta['_writer_agent_id'] === a)
        const want = stops.get(a) ?? []
        if (got.length !== want.length) { miss(`${s.file}: ${a} has ${got.length} summary rows, the recording ${want.length} stops with a final message`); continue }
        const run = runs.get(a) ?? null
        const sorted = [...got].sort((x, y) => x.created_at - y.created_at || x.rowid - y.rowid)
        want.forEach((st, k) => {
          const r = sorted[k]!
          summaries++
          const writer = recordedWriterOf(a, st.type, run)
          if (r.meta['_writer'] !== writer) miss(`${s.file}: ${a}'s summary is written by ${String(r.meta['_writer'])}, the recording's writer is ${writer}`)
          if ((r.meta['_writer_run'] ?? null) !== run) miss(`${s.file}: ${a}'s summary names run ${String(r.meta['_writer_run'] ?? null)}, the client's record ${String(run)}`)
          const fired = s.fired.get(st.line)
          if (fired && !(r.created_at >= fired.startedAt - 0.001 && r.created_at <= fired.endedAt + 0.001)) miss(`${s.file}: ${a}'s summary's time ${r.created_at} is outside its stop's hook ${fired.startedAt}..${fired.endedAt}`)
          const content = decodeContent((db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(r.node_id) as { content: string | Buffer }).content)
          if (content !== st.message) miss(`${s.file}: ${a}'s summary reads ${JSON.stringify(content.slice(0, 60))}, its stop's message ${JSON.stringify(st.message.slice(0, 60))}`)
        })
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

/** The counts the recording alone gives: its calls (each call id carried
 *  by an event, less the folds), the main agent's and the subagents', the
 *  subagents with a call, and the stops with a final message of subagents
 *  it started. */
function recordedCounts(s: Session): Omit<Census, 'mismatches'> {
  const owners = ownersOf(s)
  const folds = foldsOf(s, owners)
  const kept = [...owners].filter(([id]) => !folds.has(id)).map(([, o]) => o)
  const started = new Set(s.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])))
  return {
    calls: kept.length,
    mainCalls: kept.filter((o) => o.agent === null).length,
    subagentCalls: kept.filter((o) => o.agent !== null).length,
    agents: new Set(kept.flatMap((o) => (o.agent !== null ? [o.agent] : []))).size,
    summaries: s.events.filter((e, line) => e['hook_event_name'] === 'SubagentStop' && started.has(String(e['agent_id'])) && reportOf(s.events, line) !== null).length,
    folded: folds.size,
  }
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
  // The drain after every event: its two lanes' rows all drain before the
  // run file places them at the result, several rows a lane (the restamp's
  // budget a tick, the review's item 4).
  ['2.1.328', 'workflow-turn-limits-3-and-6.ndjson', true],
  ['2.1.327', 'workflow-nested.ndjson', true],
  ['2.1.327', 'workflow-stopped-and-relaunched.ndjson', false],
  ['2.1.327', 'terminal-clear-stop-restart.ndjson', true],
  ['2.1.327', 'agent-tool-failures-and-turn-limits.ndjson', false],
]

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
        expect(counts).toEqual(recordedCounts(s))
        expect(counts.calls).toBeGreaterThan(0)
      }, 300_000)
    }
  }
})

// ── 1b. A lane placed after some of its rows drained, and calls after it ──

describe('a lane placed between its rows (the review\'s item 4): rows drained before its placement and after it', () => {
  // COMPOSED, said as such (R1 of workflow-placement.test.ts): workflow-3-
  // subagents-2-calls (2.1.328) with its first SubagentStart and that
  // subagent's first Bash call moved ahead of the Workflow tool's
  // PostToolUse, the drain run after every event. The subagent's first row
  // drains before any run is known, its launch's open then joins the lane,
  // and its second call drains after the placement: a drain that stamped
  // from a registry read made before the placement (a cached stamp) would
  // leave the second row without its run. Every payload is the client's.
  it('every call of every lane carries its writer and its run, the one drained after the placement included', async () => {
    const w = world()
    await openCaptureWorld(w)
    const s = prepared(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const events = s.events
    const launch = events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const agent = String(events[start]!['agent_id'])
    const calls = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['agent_id'] === agent ? [i] : []))
    expect(calls.length).toBeGreaterThanOrEqual(2)
    const moved = [...events.slice(0, launch), events[start]!, events[calls[0]!]!, ...events.slice(launch).filter((e) => e !== events[start] && e !== events[calls[0]!])]
    const c: Session & { version: string } = { ...s, events: moved, fired: new Map() }
    for (let i = 0; i < moved.length; i++) {
      keep(c, replayRecordedSession(w, moved, { lines: (l) => l === i }))
      await drainStaging(w)
    }
    const r = census(w, [c])
    expect(r.mismatches).toEqual([])
    expect(r.subagentCalls).toBe(6)
    // The case holds: the lane's first row drained with no run and was
    // stamped anew; its later call was drained after the placement.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare(`SELECT json_extract(metadata_json, '$._writer_restamped') AS was FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_use_id') IS NOT NULL ORDER BY created_at`).all(agent) as Array<{ was: string | null }>
      expect(rows.map((x) => x.was !== null)).toEqual([true, ...rows.slice(1).map(() => false)])
    } finally { db.close() }
  }, 300_000)
})

// ── 1c. The tools door beside a workflow (the review's item 3) ──────────

describe('the tools door while a workflow runs: an insert through the real MCP server, mid-replay', () => {
  // A census of the door as built (D240's stamps at insert): the replay
  // stops where the recording has a workflow's subagents live, and an
  // insert is made through the tools of a server serving that session.
  // No recording holds this build's echo of such an insert (the echoes of
  // workflow-identical-notes name rows of the probe's own store), so the
  // echo heal is not reached here: a row whose echo never drains keeps its
  // insert-time stamp, disclosed by its source (D240's residual).
  const insertAt = async (w: CaptureWorld, session: string, content: string): Promise<{ reply: Record<string, unknown>; meta: Record<string, unknown> }> => {
    const client = await mcpOver(w, { ccSessionId: session })
    const reply = parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content, metadata: { kind: 'note' } } }))
    await drainStaging(w)
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const m = db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(String(reply['node_id'])) as { metadata_json: string }
      return { reply, meta: JSON.parse(m.metadata_json) as Record<string, unknown> }
    } finally { db.close() }
  }

  it('one subagent live and the main agent silent since its start: provisional, that subagent, its run', async () => {
    const w = world()
    await openCaptureWorld(w)
    const s = prepared(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const start = s.events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    // Up to the start: the main agent's last event (the launch) came before
    // it, so the main agent has been silent since the subagent started.
    expect(s.events.findIndex((e) => e['tool_name'] === 'Workflow' && e['hook_event_name'] === 'PostToolUse')).toBeLessThan(start)
    replayRecordedSession(w, s.events, { lines: (l) => l <= start })
    await drainStaging(w)
    const agent = String(s.events[start]!['agent_id'])
    const run = recordedRuns('2.1.328', s.file, s.events).get(agent)!
    const { reply, meta } = await insertAt(w, String(s.events[0]!['session_id']), 'note written while one workflow subagent is live')
    expect([reply['writer'], reply['writer_src']]).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${agent}`, 'provisional'])
    expect([meta['_writer'], meta['_writer_src'], meta['_writer_agent_id'], meta['_writer_run']]).toEqual([`${WORKFLOW_SUBAGENT_TYPE}@${agent}`, 'provisional', agent, run])
  }, 300_000)

  it('the main agent working beside the workflow\'s subagents: concurrent, the main agent with the live candidates', async () => {
    const w = world()
    await openCaptureWorld(w)
    const s = prepared(w, '2.1.328', 'workflow-main-agent-works-alongside.ndjson')
    const firstStart = s.events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const mainCall = s.events.findIndex((e, i) => i > firstStart && e['agent_id'] === undefined && e['hook_event_name'] === 'PostToolUse')
    const stops = s.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    expect(mainCall).toBeGreaterThan(firstStart)
    expect(mainCall).toBeLessThan(stops)
    replayRecordedSession(w, s.events, { lines: (l) => l <= mainCall })
    await drainStaging(w)
    const live = s.events.slice(0, mainCall + 1).filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => String(e['agent_id'])).sort()
    const { reply, meta } = await insertAt(w, String(s.events[0]!['session_id']), 'note written while the main agent works beside its workflow')
    expect([reply['writer'], reply['writer_src']]).toEqual(['main', 'concurrent'])
    expect([meta['_writer'], meta['_writer_src'], meta['_writer_agent_id'], meta['_writer_run']]).toEqual(['main', 'concurrent', undefined, undefined])
    expect((meta['_writer_candidates'] as Array<{ agent_id: string }>).map((c) => c.agent_id).sort()).toEqual(live)
  }, 300_000)
})

// ── 2. Writers at once, held at a barrier ──────────────────────────────

/** The waves of a recording's events from its first launch: the hooks the
 *  client would run at once. Every launch with every subagent start before
 *  the first subagent call; then each run of events by distinct agents,
 *  gathered while no agent repeats: tool calls (the main agent's among
 *  them), a subagent's stop beside other agents' calls, and a workflow's
 *  result notification beside the late stops; a subagent's batch account
 *  (and any event no hook is wired for) fired after the run, alone and in
 *  order. Any other event of the main agent (a prompt, its stop) ends the
 *  run and fires alone. No agent's own events are reordered: an agent that
 *  acts again ends the run first.
 *
 *  Orderings of the client's these waves never fire: one agent's own events
 *  out of the recording's order (except its parallel calls of one message,
 *  fired together); a subagent's call or stop ahead of its own start; a
 *  start ahead of its launch (R1 in workflow-placement.test.ts and the
 *  composed case below hold that one); a call's batch account ahead of the
 *  call; a result notification ahead of a stop the recording has before
 *  it in another wave; a main agent's prompt or stop beside anything; the
 *  events of two sessions of one /clear chain beside each other. */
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
    const ev = String(events[i]!['hook_event_name'])
    // A subagent's stop beside other agents' calls, and the result's
    // notification beside the late stops (the review's wave): each joins
    // the run where its agent has nothing in it yet.
    const joins = TOOL_EVENTS.has(ev) || (a !== 'main' && ev === 'SubagentStop')
      || (a === 'main' && ev === 'UserPromptSubmit' && taskNotificationOf(events[i]!['prompt']) !== null)
    if (joins) {
      if (busy) flush()
      run.push(i)
    } else if (a !== 'main' || ev === 'PostToolBatch' || installedCommandsFor(events[i]!).length === 0) {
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
        expect(counts).toEqual(recordedCounts(s))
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

describe('a start\'s hook beside a second launch of its message: the open marks the lane waiting between the start\'s read and its join', () => {
  // The mirror of the race above (the unit's review, item 1): two
  // workflows launched in one message (two-workflows-at-once, 2.1.328). The
  // first launch's hook has opened its run; the first subagent's start
  // reads one joinable run; the second launch's open (another connection,
  // the store's own openWorkflowRun from the recorded launch) then finds the
  // lane unplaced, sees two runs and marks it waiting; the start's join is
  // written last. D669: no lane is placed by counting where two runs could
  // hold it.
  it('the lane keeps waiting with both runs as its candidates, never joined to the first by count', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.328', 'two-workflows-at-once.ndjson')
    const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
    expect(launches).toHaveLength(2)
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    expect(launches[0]!).toBeLessThan(start)
    expect(start).toBeLessThan(launches[1]!)
    replayRecordedSession(w, events, { lines: (l) => l <= launches[0]! })
    const session = String(events[0]!['session_id'])
    const agent = String(events[start]!['agent_id'])
    const [a, b] = launches.map((l) => workflowLaunchOf(events[l]!['tool_name'], events[l]!['tool_response'])!)
    const hookDb = new DatabaseSync(w.dbPath!)
    defers.push(() => hookDb.close())
    const at = Date.now() / 1000
    registerSubagent(hookDb as never, session, agent, WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: w.proj!, toplevel: null, commonDir: null }, at)
    let opened = false
    const staged = {
      prepare(sql: string) {
        const st = hookDb.prepare(sql)
        if (!sql.startsWith('SELECT run, MIN(launched_at)')) return st
        return {
          get: st.get.bind(st), run: st.run.bind(st),
          all: (...p: unknown[]) => {
            const r = (st.all as (...x: unknown[]) => unknown[])(...p)
            w.store!.openWorkflowRun({ sessionId: session, launch: b!, at: at + 0.001, launchCallId: String(events[launches[1]!]!['tool_use_id']) })
            opened = true
            return r
          },
        }
      },
    }
    expect(placeAtStart(staged as never, session, agent, WORKFLOW_SUBAGENT_TYPE, at, true)).toEqual([a!.run])
    expect(opened, 'the staged moment (the start\'s read of the joinable runs) was never reached').toBe(true)
    const reg = hookDb.prepare('SELECT workflow_run, workflow_wait, workflow_placed_by, workflow_candidates FROM session_registry WHERE agent_id = ?').get(agent) as Record<string, unknown>
    expect([reg['workflow_run'], reg['workflow_wait'], reg['workflow_placed_by']]).toEqual([null, 1, null])
    expect(JSON.parse(String(reg['workflow_candidates'])).sort()).toEqual([a!.run, b!.run].sort())
  })
})

describe('an authoritative placement beats a start\'s, in either order (the review\'s table: placeAtStop and placeFromRunFile overwrite)', () => {
  const where = { worktree: null, branch: null, cwd: '/p', toplevel: null, commonDir: null }
  const setup = async (): Promise<{ w: CaptureWorld; db: DatabaseSync }> => {
    const w = world()
    await openCaptureWorld(w)
    // One launch joinable, so a start places by count; the second run is
    // the one the authoritative signal names.
    w.store!.openWorkflowRun({ sessionId: 's1', launch: { run: 'wf_B', taskId: 't-B', label: 'B', transcriptDir: null }, at: 10 })
    w.store!.openWorkflowRun({ sessionId: 's1', launch: { run: 'wf_A', taskId: 't-A', label: 'A', transcriptDir: null }, at: 10.5 })
    w.store!.store.database.prepare("UPDATE workflow_launches SET ended_at = 11 WHERE run = 'wf_B'").run()
    const db = new DatabaseSync(w.dbPath!)
    defers.push(() => db.close())
    registerSubagent(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, where, 12)
    return { w, db }
  }
  const lane = (db: DatabaseSync): unknown[] => { const r = db.prepare("SELECT workflow_run, workflow_wait, workflow_placed_by FROM session_registry WHERE agent_id = 'a1'").get() as Record<string, unknown>; return [r['workflow_run'], r['workflow_wait'], r['workflow_placed_by']] }
  const stopPath = '/p/s1/subagents/workflows/wf_B/agent-a1.jsonl'
  const runFile = { files: new Map([['wf_B', { run: 'wf_B', started: new Set(['a1']), whole: true }]]) }

  it('the stop\'s path after the start\'s join: the path\'s run', async () => {
    const { db } = await setup()
    expect(placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)).toEqual(['wf_A'])
    expect(lane(db)).toEqual(['wf_A', null, PLACED_BY_START])
    expect(placeAtStop(db as never, 's1', 'a1', stopPath, 13)).toBe('wf_B')
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_STOP_PATH])
  })
  it('the start\'s join written after the stop\'s path: still the path\'s run', async () => {
    const { db } = await setup()
    expect(placeAtStop(db as never, 's1', 'a1', stopPath, 13)).toBe('wf_B')
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_STOP_PATH])
  })
  it('the run file after the start\'s join: the file places only what names no run, so the start\'s guess stands until the stop\'s path (as placementOf rules)', async () => {
    const { db } = await setup()
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(placeFromRunFile(db as never, 's1', 13, runFile)).toBe(0)
    expect(lane(db)).toEqual(['wf_A', null, PLACED_BY_START])
  })
  it('the start\'s join written after the run file: still the file\'s run', async () => {
    const { db } = await setup()
    expect(placeFromRunFile(db as never, 's1', 13, runFile)).toBe(1)
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_RUN_FILE])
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
