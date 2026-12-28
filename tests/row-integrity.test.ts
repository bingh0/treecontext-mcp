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
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { cpSync, existsSync, readdirSync, readFileSync, mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { TS_ROOT, tsxArgv, killAndWait } from './journal/proc.js'
import { lockStore, killAndReap } from './journal/run-world.js'
import { sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { storesDirIn } from './helpers/home.js'
import { join } from 'node:path'
import { builtPackageRoot } from './helpers/built-package.js'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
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
// The cleanup is timed, each step on its own, and given a minute rather
// than vitest's 10 s: on the Windows runner R2's locked-store case once ran
// out of the 10 s here with no word of which step hung (the release matrix of
// beta.5). A cleanup still over 10 s fails as before, now naming the step,
// how long it took and how it ended (an rmSync's error names the file still
// held), so the next run tells slowness from a handle left open.
const CLEANUP_BUDGET_MS = 10_000
afterEach(async () => {
  const steps: string[] = []
  let total = 0
  let failed: unknown = null
  for (const f of defers.splice(0).reverse()) {
    const t0 = Date.now()
    let how = 'done'
    try { await f() } catch (err) { how = `threw ${String(err)}`; failed ??= err }
    const ms = Date.now() - t0
    total += ms
    steps.push(`${ms} ms, ${how}: ${String(f).replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  if (total > CLEANUP_BUDGET_MS) throw new Error(`the cleanup took ${total} ms (over ${CLEANUP_BUDGET_MS} ms), step by step:\n${steps.join('\n')}`)
  if (failed !== null) throw failed
}, 60_000)
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

type Events = Array<Record<string, unknown>>
interface Session { file: string; events: Events; fired: Map<number, ReplayedEvent> }

const TOOL_EVENTS = new Set(['PostToolUse', 'PostToolUseFailure'])
/** The start's read of the joinable runs, found by what it reads (the open,
 *  listed launches, grouped by run), never by its first words: the select's
 *  aliases and its holder clause change with the store's schema. */
const readsJoinableRuns = (sql: string): boolean =>
  /\bFROM workflow_launches\b/.test(sql) && /\bended_at IS NULL\b/.test(sql) && /\bunlisted_at IS NULL\b/.test(sql) && /\bGROUP BY (\w+\.)?run\b/.test(sql)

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
 *  of that one's. Read from the recording and the replay's clock only.
 *  Owner ruling 14: a call the client gave its own id (`tool_use_id`) is
 *  never folded, so only a call with none can be. */
function foldsOf(s: Session, owners: Map<string, Owner>): Set<string> {
  const out = new Set<string>()
  const key = (e: Record<string, unknown>): string => JSON.stringify([e['tool_name'], e['tool_input'], e['tool_response'] ?? e['error']])
  const last = new Map<string, number>()
  for (const [id, o] of [...owners].sort((x, y) => x[1].line - y[1].line)) {
    const e = s.events[o.line]!
    if (!TOOL_EVENTS.has(String(e['hook_event_name']))) continue
    if (typeof e['tool_use_id'] === 'string' && e['tool_use_id'] !== '') continue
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
  // An Agent-tool subagent's summary, resumed after it (two stops, two
  // summary rows): its report staged and stamped by the drain from the
  // staged agent type, the path no workflow lane takes.
  ['2.1.328', 'agent-tool-resumed-after-summary.ndjson', false],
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
          // Before any drain: a workflow lane's summary is in the store when
          // its stop's hook returns, written by the hooks door (D487, D654),
          // never left to a staged row the drain stamps later.
          const runs = recordedRuns(version, file, s.events)
          const before = new DatabaseSync(w.dbPath!, { readOnly: true })
          try {
            for (const [agent, run] of runs) {
              const reports = s.events.flatMap((e, line) => (e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent && reportOf(s.events, line) !== null ? [line] : []))
              if (reports.length === 0 || !s.events.some((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === agent)) continue
              const got = before.prepare("SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_run') AS run FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?").all(agent) as Array<{ writer: string; run: string }>
              expect(got.length, `${agent}: its summary in the store at its stop, before any drain`).toBe(reports.length)
              const type = s.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === agent)!['agent_type']
              // Its writer's label as the door wrote it, before a drain's
              // restamp of a marked lane could set it right.
              for (const g of got) expect([g.writer, g.run], `${agent}: its summary's writer and run at its stop`).toEqual([recordedWriterOf(agent, typeof type === 'string' ? type : null, run), run])
            }
          } finally { before.close() }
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

// ── 1d. The owner's ruling 16 on the probe of the confirmation's item 4 ─

describe('owner ruling 16: two live workflow subagents insert the same note while the main agent works beside them', () => {
  // As workflow-identical-notes' subagents did (beta.4 answered the second
  // and third "deduplicated", "already in your own lane"). The replay of
  // workflow-main-agent-works-alongside stops after the main agent's own
  // call beside its three live subagents; two inserts of the same text are
  // made through the real MCP server of that session, as two subagents'
  // calls reach it (one server, one connection: nothing in the call names
  // the caller). No echo of this build's inserts is recorded, so no heal
  // follows. The owner ruled (16) that a note is never folded into a row
  // whose writer is only a guess: two rows, each its own call's, each
  // healed by its own echo when one comes (tests/dedup-rulings.test.ts).
  it('the first is stored stamped main, concurrent; the second is its own row, not deduplicated, two rows in all', async () => {
    const w = world()
    await openCaptureWorld(w)
    const s = prepared(w, '2.1.328', 'workflow-main-agent-works-alongside.ndjson')
    const firstStart = s.events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const mainCall = s.events.findIndex((e, i) => i > firstStart && e['agent_id'] === undefined && e['hook_event_name'] === 'PostToolUse')
    replayRecordedSession(w, s.events, { lines: (l) => l <= mainCall })
    await drainStaging(w)
    const client = await mcpOver(w, { ccSessionId: String(s.events[0]!['session_id']) })
    const call = async (): Promise<Record<string, unknown>> => parseTool(await client.callTool({ name: 'treecontext_insert', arguments: { content: 'no issues found' } }))
    const first = await call()
    const second = await call()
    await drainStaging(w)
    expect([first['writer'], first['writer_src'], first['deduplicated'] ?? false]).toEqual(['main', 'concurrent', false])
    expect([second['writer'], second['writer_src'], second['deduplicated'] ?? false]).toEqual(['main', 'concurrent', false])
    expect(second['node_id']).not.toBe(first['node_id'])
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare("SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_src') AS src FROM nodes WHERE content = 'no issues found'").all()
      expect(rows).toEqual([{ writer: 'main', src: 'concurrent' }, { writer: 'main', src: 'concurrent' }])
    } finally { db.close() }
  }, 300_000)
})

describe('D802: the three subagents of workflow-identical-notes, in their recorded order, each keep their note in their own lane', () => {
  // Each recorded insert is made through this build's server just after
  // the call's PreToolUse, and the client's echo carries this build's
  // reply (standins `insertReplies`). The drain runs after each insert's
  // echo, before the next insert (notes more than a drain tick apart, as
  // in the recording, where the first subagent's echo and its stop come
  // before the second subagent's insert): the order in which, before
  // D802, the first healed row took the slot and the second and third
  // subagents' notes were folded into it, their lanes holding none.
  for (const tick of ['between notes', 'only at the end'] as const) {
    it(`three rows, one in each lane, each healed to its own writer, drain ${tick}`, async () => {
      const w = world()
      await openCaptureWorld(w)
      const s = prepared(w, '2.1.328', 'workflow-identical-notes.ndjson')
      const inserts = s.events.flatMap((e, i) => (e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' ? [i] : []))
      expect(inserts).toHaveLength(3)
      const session = String(s.events[0]!['session_id'] ?? s.events.find((e) => e['session_id'])!['session_id'])
      const client = await mcpOver(w, { ccSessionId: session })
      const replies: Record<string, string> = {}
      let upTo = -1
      const replay = async (to: number): Promise<void> => {
        replayRecordedSession(w, s.events, { lines: (l) => l > upTo && l <= to, insertReplies: replies })
        upTo = to
      }
      for (const line of inserts) {
        await replay(line)
        const pre = s.events[line]!
        const res = await client.callTool({ name: 'treecontext_insert', arguments: { content: (pre['tool_input'] as Record<string, unknown>)['content'] } }) as { content: Array<{ text: string }> }
        replies[String(pre['tool_use_id'])] = res.content[0]!.text
        const reply = JSON.parse(res.content[0]!.text) as Record<string, unknown>
        expect([reply['writer_src'], reply['deduplicated'] ?? false]).toEqual(['concurrent', false])
        await replay(line + 2)
        if (tick === 'between notes') await drainStaging(w)
      }
      await replay(s.events.length - 1)
      await drainStaging(w)
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      try {
        const rows = db.prepare(`SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls
          FROM nodes WHERE dedup_class != 'auto' AND CAST(content AS TEXT) = 'no issues found' ORDER BY created_at, rowid`).all()
        expect(rows).toEqual(inserts.map((l) => ({ agent: s.events[l]!['agent_id'], src: 'echo', cls: 'curated_subagent' })))
      } finally { db.close() }
    }, 300_000)
  }
})

describe('D802 at a larger count, through the real hooks and the shipped drain', () => {
  // 16 workflow subagents of one session, started by the real SubagentStart
  // hook; each inserts "no issues found" through this build's server (the
  // tools door cannot tell 16 live subagents apart), its call's echo is the
  // real PostToolUse hook's capture of the reply the server gave, and the
  // drain runs after each echo, before the next insert: notes more than a
  // drain tick apart. The payloads are written here in the shape of
  // workflow-identical-notes (2.1.328); no recording holds 16.
  it('16 rows, one in each subagent\'s lane, each healed to its own writer', async () => {
    const w = world()
    await openCaptureWorld(w)
    const transcript = join(w.proj!, 'transcript.jsonl')
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', transcript_path: transcript })
    const agents = Array.from({ length: 16 }, (_, i) => `a${String(i).padStart(2, '0')}d802beef`)
    for (const a of agents) runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', transcript_path: transcript, agent_id: a, agent_type: WORKFLOW_SUBAGENT_TYPE })
    await drainStaging(w)
    const client = await mcpOver(w, { ccSessionId: w.sessionId! })
    for (const [i, a] of agents.entries()) {
      const res = await client.callTool({ name: 'treecontext_insert', arguments: { content: 'no issues found' } }) as { content: Array<{ type: string; text: string }> }
      const reply = JSON.parse(res.content[0]!.text) as Record<string, unknown>
      expect([reply['writer_src'], reply['deduplicated'] ?? false]).toEqual(['ambiguous', false])
      runHook(w, 'post-tool-use', {
        hook_event_name: 'PostToolUse', transcript_path: transcript, agent_id: a, agent_type: WORKFLOW_SUBAGENT_TYPE, permission_mode: 'default',
        tool_name: 'mcp__treecontext__treecontext_insert', tool_input: { content: 'no issues found' }, tool_response: res.content, tool_use_id: `toolu_d802_${String(i)}`,
      })
      await drainStaging(w)
    }
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare(`SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, json_extract(metadata_json, '$._writer_src') AS src, dedup_class AS cls
        FROM nodes WHERE dedup_class != 'auto' AND CAST(content AS TEXT) = 'no issues found' ORDER BY created_at, rowid`).all()
      expect(rows).toEqual(agents.map((a) => ({ agent: a, src: 'echo', cls: 'curated_subagent' })))
    } finally { db.close() }
  }, 300_000)
})

describe('D802: a fold whose echoes still wait in staging or beside the store is never judged before they are drained', () => {
  // The survivor and the fold were written, and their echoes captured, by
  // a server that then stopped; the echoes wait in staging or, the store
  // locked by another process, beside it in the pending ledger. The next
  // server opens 300 s later (this process's clock moved on 300 s; the
  // hooks ran at their own moment). The expiry (the sweep's, or the
  // drain's once it has nothing to claim) leaves them alone; the drain
  // settles each note into its true lane.
  const echoOf = (w: CaptureWorld, reply: Record<string, unknown>, callId: string, agent: string | null): void => {
    runHook(w, 'post-tool-use', {
      hook_event_name: 'PostToolUse', transcript_path: join(w.proj!, 'transcript.jsonl'), permission_mode: 'default',
      ...(agent !== null ? { agent_id: agent, agent_type: WORKFLOW_SUBAGENT_TYPE } : {}),
      tool_name: 'mcp__treecontext__treecontext_insert', tool_input: { content: 'waiting text' },
      tool_response: [{ type: 'text', text: JSON.stringify(reply) }], tool_use_id: callId,
    })
  }
  const lanes = (w: CaptureWorld): Array<[string | null, string | null]> => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return (db.prepare(`SELECT json_extract(metadata_json, '$._writer_agent_id') AS a, json_extract(metadata_json, '$._writer_src') AS src FROM nodes
        WHERE dedup_class != 'auto' AND CAST(content AS TEXT) = 'waiting text' ORDER BY created_at, rowid`).all() as Array<{ a: string | null; src: string | null }>).map((r) => [r.a, r.src])
    } finally { db.close() }
  }
  for (const [name, survivorAgent, foldAgent, end] of [
    ['R: the survivor really a1\'s, the fold really main\'s', 'a1rrrr', null, [['a1rrrr', 'echo'], [null, 'echo']]],
    ['R2: the survivor really main\'s, the fold really a2\'s', null, 'a2rrrr', [[null, 'echo'], ['a2rrrr', 'echo']]],
  ] as const) {
    for (const where of ['staging', 'held beside a locked store'] as const) {
      it(`${name}, its echoes ${where}: each note ends in its true lane`, async () => {
        const w = world()
        await openCaptureWorld(w)
        runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', transcript_path: join(w.proj!, 'transcript.jsonl') })
        await drainStaging(w)
        const t = Date.now() / 1000
        const stamp = { _cc_session_id: w.sessionId!, _writer: 'main', _writer_src: 'self' }
        const r = await w.store!.insert('waiting text', { metadata: stamp, createdAt: t })
        const f = await w.store!.insert('waiting text', { metadata: stamp, createdAt: t + 1, callId: 'toolu_rwaitfold' })
        expect(f.nodeId).toBe(r.nodeId)
        let locker: ReturnType<typeof spawn> | null = null
        if (where !== 'staging') {
          await w.store!.close()
          delete w.store
          locker = await lockStore(w as never, 'whole')
        }
        echoOf(w, { node_id: r.nodeId, deduplicated: false }, 'toolu_rwaitsurv', survivorAgent)
        echoOf(w, { node_id: r.nodeId, deduplicated: true }, 'toolu_rwaitfold', foldAgent)
        if (locker !== null) {
          await killAndReap(locker)
          const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, retentionInterval: 1_000_000 })
          defers.push(() => store.close())
          w.store = store
        }
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 300_000 })
        try {
          // An expiry now, 300 s on, as the sweep or a server's first drain
          // would run it, judges nothing: the session's echoes still wait.
          expect(w.store!.store.expireFoldMemories()).toBe(0)
          await drainStaging(w)
          await drainStaging(w)
        } finally { vi.useRealTimers() }
        expect(lanes(w)).toEqual(end)
      }, 300_000)
    }
  }
})

describe('D802: a server opening a quiet store judges the folds no echo can settle any more', () => {
  // A store whose servers never reach the retention sweep's trigger (50
  // inserts) would keep a never-echoed fold waiting; the real `serve`
  // judges them at its open.
  it('a fold remembered past the echo window is judged and forgotten when `treecontext serve` opens the store', async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-fold-open-')))
    defers.push(() => rmSync(home, { recursive: true, force: true }))
    const dir = join(storesDirIn(home), 'fold-open')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'treecontext.db')
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    const t = Date.now() / 1000 - 300
    const stamp = { _cc_session_id: 's1', _writer: 'main', _writer_src: 'self' }
    const r = await s.insert('quiet text', { metadata: stamp, createdAt: t })
    await s.insert('quiet text', { metadata: stamp, createdAt: t + 1 })
    await s.close()
    const keys = (): unknown[] => { const db = new DatabaseSync(path, { readOnly: true }); try { return db.prepare("SELECT key FROM store_config WHERE key LIKE 'fold_memory:%'").all() } finally { db.close() } }
    expect(keys()).toEqual([{ key: `fold_memory:${r.nodeId}` }])
    const child = spawn(process.execPath, tsxArgv(join(TS_ROOT, 'src', 'server', 'cli.ts'), 'serve', '--transport', 'stdio', '--capture', '--lexical', '--store', 'fold-open'),
      { env: sandboxedSpawnEnv(home), cwd: TS_ROOT, stdio: ['pipe', 'pipe', 'pipe'] })
    defers.push(killAndWait(child))
    const deadline = Date.now() + 60_000
    while (keys().length > 0 && Date.now() < deadline) await new Promise((res) => setTimeout(res, 250))
    expect(keys()).toEqual([])
  }, 120_000)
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
        if (!readsJoinableRuns(sql)) return st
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

describe('an authoritative placement beats a start\'s count, in either order: the stop\'s path and the client\'s run file', () => {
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
  it('the run file after the start\'s join: the client\'s record overrules a placement by count, the lane marked to be stamped anew', async () => {
    const { db } = await setup()
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(placeFromRunFile(db as never, 's1', 13, runFile)).toBe(1)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_RUN_FILE])
    expect((db.prepare("SELECT workflow_restamp AS r FROM session_registry WHERE agent_id = 'a1'").get() as { r: number }).r).toBe(13)
  })
  it('the run file\'s overrule outside a transaction is a compare-and-set: a stop\'s path written between its read and its write stands (forced)', async () => {
    // noteListedTasks runs the run file's placement on the hook's own handle
    // with no transaction (a run dropping off the client's list): the lanes
    // it may overrule are read first, then each is written. A stop's hook
    // placing the lane by its path between the two must not be overwritten.
    const { db } = await setup()
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(lane(db)).toEqual(['wf_A', null, PLACED_BY_START])
    let interleaved = false
    const staged = {
      prepare(sql: string) {
        const st = db.prepare(sql)
        if (!sql.startsWith('UPDATE session_registry SET workflow_run = ?, workflow_wait = NULL, workflow_placed_by = ?')) return st
        return {
          get: st.get.bind(st), all: st.all.bind(st),
          run: (...p: unknown[]) => {
            // The stop's hook, on its own connection, between the read and the write.
            const other = new DatabaseSync(db.location()!)
            try { expect(placeAtStop(other as never, 's1', 'a1', stopPath, 13)).toBe('wf_B') } finally { other.close() }
            interleaved = true
            return (st.run as (...x: unknown[]) => unknown)(...p)
          },
        }
      },
    }
    placeFromRunFile(staged as never, 's1', 13.5, runFile)
    expect(interleaved, 'the staged moment (the overrule\'s write) was never reached').toBe(true)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_STOP_PATH])
  })
  it('a run file confirming the start\'s join changes nothing: no placement, no new mark to stamp anew', async () => {
    const { db } = await setup()
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    db.prepare("UPDATE session_registry SET workflow_restamp = NULL WHERE agent_id = 'a1'").run()
    expect(placeFromRunFile(db as never, 's1', 13, { files: new Map([['wf_A', { run: 'wf_A', started: new Set(['a1']), whole: true }]]) })).toBe(0)
    expect(lane(db)).toEqual(['wf_A', null, PLACED_BY_START])
    expect((db.prepare("SELECT workflow_restamp AS r FROM session_registry WHERE agent_id = 'a1'").get() as { r: number | null }).r).toBeNull()
  })
  it('the run file never moves a lane its stop\'s path placed, and the stop\'s path moves one the run file placed', async () => {
    const { db } = await setup()
    expect(placeAtStop(db as never, 's1', 'a1', stopPath, 13)).toBe('wf_B')
    expect(placeFromRunFile(db as never, 's1', 14, { files: new Map([['wf_A', { run: 'wf_A', started: new Set(['a1']), whole: true }]]) })).toBe(0)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_STOP_PATH])
    const other = await setup()
    expect(placeFromRunFile(other.db as never, 's1', 13, { files: new Map([['wf_A', { run: 'wf_A', started: new Set(['a1']), whole: true }]]) })).toBe(1)
    expect(placeAtStop(other.db as never, 's1', 'a1', stopPath, 14)).toBe('wf_B')
    expect(lane(other.db)).toEqual(['wf_B', null, PLACED_BY_STOP_PATH])
  })
  it('the start\'s join written after the run file: still the file\'s run', async () => {
    const { db } = await setup()
    expect(placeFromRunFile(db as never, 's1', 13, runFile)).toBe(1)
    placeAtStart(db as never, 's1', 'a1', WORKFLOW_SUBAGENT_TYPE, 12, true)
    expect(lane(db)).toEqual(['wf_B', null, PLACED_BY_RUN_FILE])
  })
})

describe('a run of an earlier turn still open when a new turn launches another (the confirmation\'s defect, cross-turn)', () => {
  // COMPOSED, said as such: one session S. workflow-main-agent-works-
  // alongside (2.1.328) through the main agent's Stop (line 21): its run A
  // open, its three subagents mid-call, the client still listing it. Then a
  // new turn: workflow-1-subagent-1-call (2.1.328) from its prompt, replayed
  // under S's id, with its subagent's SubagentStart fired before its
  // launch's PostToolUse (the client runs the two hooks at once; the start
  // reads the joinable runs while the launch's hook is still writing).
  // Every payload is the client's; the client's run files of both are where
  // the client keeps them, B's under S.
  const compose = async (): Promise<{ w: CaptureWorld; a: Events; b: Events; S: string; runA: string; runB: string; agent: string; bStart: number; bLaunch: number }> => {
    const w = world()
    await openCaptureWorld(w)
    clientRunFilesBeside(w, '2.1.328', 'workflow-main-agent-works-alongside.ndjson')
    const a = recordedSession('2.1.328', 'workflow-main-agent-works-alongside.ndjson')
    const b = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    // B's run files, byte for byte, where the client keeps a run's files for
    // the session that launched it: under S, the session B is replayed in.
    const bFiles = join(RECORDED_HOOK_EVENTS, '2.1.328', 'run-files', 'workflow-1-subagent-1-call')
    cpSync(join(bFiles, String(b[0]!['session_id'])), join(w.proj!, String(a[0]!['session_id'])), { recursive: true })
    const aStop = a.findIndex((e, i) => i > 4 && e['hook_event_name'] === 'Stop')
    expect(a.slice(0, aStop).some((e) => e['hook_event_name'] === 'SubagentStop')).toBe(false)
    replayRecordedSession(w, a, { lines: (l) => l <= aStop })
    const S = String(a[0]!['session_id'])
    const bLaunch = b.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')
    const bStart = b.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    expect(bStart).toBe(bLaunch + 1)
    const runA = workflowLaunchOf(a[4]!['tool_name'], a[4]!['tool_response'])!.run
    const runB = workflowLaunchOf(b[bLaunch]!['tool_name'], b[bLaunch]!['tool_response'])!.run
    const prompt = b.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit')
    replayRecordedSession(w, b, { sessionId: S, lines: (l) => l >= prompt && l < bLaunch })
    return { w, a, b, S, runA, runB, agent: String(b[bStart]!['agent_id']), bStart, bLaunch }
  }
  const reg = (w: CaptureWorld, agent: string): Record<string, unknown> => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { return db.prepare('SELECT workflow_run, workflow_wait, workflow_placed_by, workflow_candidates FROM session_registry WHERE agent_id = ?').get(agent) as Record<string, unknown> } finally { db.close() }
  }

  it('the start written before the new launch\'s open: the open leaves it waiting on both runs, never in the earlier run by count', async () => {
    const c = await compose()
    replayRecordedSession(c.w, c.b, { sessionId: c.S, lines: (l) => l === c.bStart })
    // The start counted one joinable run, the earlier turn's.
    expect([reg(c.w, c.agent)['workflow_run'], reg(c.w, c.agent)['workflow_placed_by']]).toEqual([c.runA, PLACED_BY_START])
    replayRecordedSession(c.w, c.b, { sessionId: c.S, lines: (l) => l === c.bLaunch })
    const r = reg(c.w, c.agent)
    expect([r['workflow_run'], r['workflow_wait'], r['workflow_placed_by']]).toEqual([null, 1, null])
    expect(JSON.parse(String(r['workflow_candidates'])).sort()).toEqual([c.runA, c.runB].sort())
  }, 300_000)

  it('the new launch\'s open between the start\'s read and its join: the join is not written over the wait', async () => {
    const c = await compose()
    const hookDb = new DatabaseSync(c.w.dbPath!)
    defers.push(() => hookDb.close())
    const at = Date.now() / 1000
    registerSubagent(hookDb as never, c.S, c.agent, WORKFLOW_SUBAGENT_TYPE, { worktree: null, branch: null, cwd: c.w.proj!, toplevel: null, commonDir: null }, at)
    let opened = false
    const staged = {
      prepare(sql: string) {
        const st = hookDb.prepare(sql)
        if (!readsJoinableRuns(sql)) return st
        return {
          get: st.get.bind(st), run: st.run.bind(st),
          all: (...p: unknown[]) => {
            const r = (st.all as (...x: unknown[]) => unknown[])(...p)
            c.w.store!.openWorkflowRun({ sessionId: c.S, launch: workflowLaunchOf(c.b[c.bLaunch]!['tool_name'], c.b[c.bLaunch]!['tool_response'])!, at: at + 0.001 })
            opened = true
            return r
          },
        }
      },
    }
    expect(placeAtStart(staged as never, c.S, c.agent, WORKFLOW_SUBAGENT_TYPE, at, true)).toEqual([c.runA])
    expect(opened, 'the staged moment (the start\'s read of the joinable runs) was never reached').toBe(true)
    const r = reg(c.w, c.agent)
    expect([r['workflow_run'], r['workflow_wait'], r['workflow_placed_by']]).toEqual([null, 1, null])
    expect(JSON.parse(String(r['workflow_candidates'])).sort()).toEqual([c.runA, c.runB].sort())
  }, 300_000)

  it('never stopped: the new run\'s file places it in the new run at the result, its call stamped anew with that run', async () => {
    const c = await compose()
    const stop = c.b.findIndex((e) => e['hook_event_name'] === 'SubagentStop')
    const end = c.b.findIndex((e) => e['hook_event_name'] === 'SessionEnd')
    const order = [c.bStart, c.bLaunch, ...c.b.map((_, i) => i).filter((i) => i > c.bStart && i !== stop && i < end)]
    for (const i of order) {
      replayRecordedSession(c.w, c.b, { sessionId: c.S, lines: (l) => l === i })
      await drainStaging(c.w)
    }
    await drainStaging(c.w)
    const r = reg(c.w, c.agent)
    expect([r['workflow_run'], r['workflow_wait'], r['workflow_placed_by']]).toEqual([c.runB, null, PLACED_BY_RUN_FILE])
    const db = new DatabaseSync(c.w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare(`SELECT json_extract(metadata_json, '$._writer') AS writer, json_extract(metadata_json, '$._writer_run') AS run FROM nodes
          WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.tool_use_id') IS NOT NULL`).all(c.agent) as Array<{ writer: string; run: string }>
      expect(rows).toEqual([{ writer: `${WORKFLOW_SUBAGENT_TYPE}@${c.agent}`, run: c.runB }])
    } finally { db.close() }
  }, 300_000)
})

// ── 3. Best effort at size: every 2.1.328 session at once in one store ──

/** One count read from the store. */
const countIn = (path: string, q: string): number => {
  const db = new DatabaseSync(path, { readOnly: true })
  try { return Number((db.prepare(q).get() as { n: number }).n) } finally { db.close() }
}

describe('best effort at size (D665): every 2.1.328 recording\'s session writing at once into one store', () => {
  it.skipIf(!canHoldHooksAtBarrier())('every row of every session keeps its writer, lane, run and moment', async () => {
    const w = world()
    await openCaptureWorld(w)
    // The hooks as users run them, compiled (tests/workflow-outage.test.ts
    // holds the launch refused between its hook's two writes, D1934, which
    // the source under tsx met here by its slowness alone).
    const cli = join(builtPackageRoot(), 'dist', 'server', 'cli.js')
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
      const fired = await replayEventsAtOnce(w, wave.map((s) => ({ events: s.events, line: i })), { cli })
      wave.forEach((s, j) => keep(s, [fired[j]!]))
      if (i % 8 === 7) await drainStaging(w)
    }
    await drainStaging(w)
    const c = census(w, sessions)
    // The launches the store refused at their second write, for the report:
    // those kept beside the store and replayed, and those a gap says were lost.
    const kept = countIn(w.dbPath!, "SELECT COUNT(*) AS n FROM held_events WHERE kind = 'door-event' AND json_extract(payload, '$.tool_name') = 'Workflow' AND json_extract(payload, '$.shape') = 'door'")
    const lost = countIn(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'")
    console.log(`[row-integrity] launches refused at their second write and kept: ${kept}; capture gaps: ${lost}; mismatches: ${c.mismatches.length}`)
    expect(c.mismatches).toEqual([])
    // The sizes, for the report: every agent's calls and summaries.
    expect(c.agents).toBeGreaterThan(30)
    console.log(`[row-integrity] best effort at size: ${sessions.length} sessions, ${c.agents} subagents with calls, ${c.calls} calls (${c.mainCalls} the main agents', ${c.subagentCalls} subagents'), ${c.summaries} summaries`)
  }, 900_000)
})
