/**
 * What a subagent's ending is (features/journal-workflows.feature, "The
 * three outcomes of a subagent" and around; rulings D492, D493, D483,
 * D494 as D635 amends it, D495, D536, D607, D608, D609, D523 as D611
 * amends it, D328 as D547 amends it, D647, D655).
 *
 * The store keeps what was seen; the words are worked out when read
 * (DESIGN, "the beta.5 workflow cut"). A registration holds evidence only:
 *  - `stopped_at`: its own stop event arrived (SubagentStop), or a door
 *    retired it at its end;
 *  - `ended` ENDED_NO_STOP with `noticed_at` and `noticed_by`: its end was
 *    noticed by something other than its own stop (the client's failure
 *    event, its workflow's result, the client's events showing an
 *    Agent-tool subagent over, the client's list no longer naming its
 *    workflow, a session's next start), and when; `client_error`, the
 *    error the client's failure event stated, as the client stated it;
 *  - `reply`, `reply_at`: the reply it handed back through its own tool
 *    call (a structured reply, the hand-back tool): its stop event does not
 *    carry it (2.1.327: `last_assistant_message` is absent on such stops);
 *  - `resumed_at`: it was started again under the same id after it had
 *    ended (D608): its latest life begins there;
 * and its lane holds its summary row or not. `subagentOutcomeOf` reads one
 * of the three outcomes, or live, from that evidence, and nothing here
 * writes an outcome's words into a row.
 *
 * No settlement is final (D607, D608): a subagent started again under the
 * same id is live again in its one lane, a marked point in its lane where
 * it was resumed, its outcome and summary those of its latest ending.
 *
 * A stalled attempt and its restart are two subagents (D611): the client
 * gives every attempt a new id and nothing in its events joins them. Its
 * own run file (a workflow's `journal.jsonl`, written beside its
 * transcript, D572) gives every attempt of one piece of work the same key;
 * read as a file where it is found, never replayed as events, it joins
 * them as extra detail that nothing depends on.
 */
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  ENDED_NO_STOP, hasRegistry, registryHasColumn, registerSubagent, workflowLaneOf, agentStampOf, MAIN_WRITER,
  type GitSelf, type RegistryHandle,
} from './persistence/session-registry.js'
import { SUBAGENT_SUMMARY_KIND } from './run-kinds.js'

export { ENDED_NO_STOP } from './persistence/session-registry.js'

// ── The words (D655: one literal for each, fixed here) ─────────────

/** The three outcomes of a subagent (D536), and the state before any. */
export const OUTCOME_WITH_SUMMARY = 'ended with a summary'
export const OUTCOME_NO_SUMMARY = 'stopped leaving no summary'
export const OUTCOME_NO_STOP = 'ended without a stop event'
export const OUTCOME_LIVE = 'live'
/** A worker the ticket door saw ended by a signal: the one state "cut"
 *  still names (D547). */
export const OUTCOME_CUT = 'cut'
/** A worker the registry's readers found gone (D297), and one that ended
 *  with no valid instructions (D303): workers' own endings, read as they
 *  were. */
export const OUTCOME_PHANTOM = 'found gone'
export const OUTCOME_INVALID = 'ended with no valid instructions'

export type SubagentOutcome = typeof OUTCOME_WITH_SUMMARY | typeof OUTCOME_NO_SUMMARY | typeof OUTCOME_NO_STOP | typeof OUTCOME_LIVE
  | typeof OUTCOME_CUT | typeof OUTCOME_PHANTOM | typeof OUTCOME_INVALID

/** The mark beside words the client stated (D607, D655): its error, given
 *  as its own, never as the journal's reason. */
export const CLIENT_WORDS_MARK = "the client's words"

/** The mark on what the client's own files show beside a run (D611, D572,
 *  D655): extra detail, which nothing depends on. */
export const EXTRA_DETAIL_MARK = 'extra detail'

/** What noticed a subagent's end when its stop event did not (the
 *  registry's `noticed_by`), each a client event or the start that
 *  noticed it; `session-start hook` is leg-registry.ts's
 *  NOTICED_BY_SESSION_START, spelled the same. */
export const NOTICED_BY_FAILURE_EVENT = "the client's failure event (StopFailure)"
export const NOTICED_BY_WORKFLOW_RESULT = "the workflow's result (task notification)"
export const NOTICED_BY_AGENT_RETURN = "the Agent tool's return (PostToolUse)"
export const NOTICED_BY_AGENT_NOTIFICATION = "the subagent's task notification"
export const noticedByUnlisted = (event: string): string => `the client's list of background tasks at ${event}, no longer naming its workflow`

/** The kind of the row that marks where a subagent was resumed in its
 *  lane (D608, D609), and of the row a failed turn of the main agent
 *  leaves in its lane (D647). */
export const RESUMED_KIND = 'subagent-resumed'
export const TURN_FAILED_KIND = 'turn-failed'

/** The resumed mark's words (D655). */
export const RESUMED_MARK = 'resumed under the same id'

export function resumedLine(writer: string, at: number): string {
  return `treecontext: ${writer} was started again and ${RESUMED_MARK} at ${new Date(at * 1000).toISOString()}; what follows in this lane is its resumed work`
}

/** The row a failed turn of the main agent leaves (D647): the client's
 *  error as the client's words, and nothing settled. */
export function turnFailedLine(error: string | null, at: number): string {
  return `treecontext: the main agent's turn failed at ${new Date(at * 1000).toISOString()}; `
    + (error !== null ? `the client's failure event gave the error ${JSON.stringify(error)} (${CLIENT_WORDS_MARK})` : 'the client\'s failure event gave no error')
    + '. Nothing was settled by it.'
}

// ── The reading (pure) ─────────────────────────────────────────────

/** The evidence one registration and its lane hold. */
export interface EndingEvidence {
  /** `worker` for a ticket-door worker; anything else is a subagent. */
  kind: string | null
  startedAt: number
  resumedAt: number | null
  stoppedAt: number | null
  ended: string | null
  noticedAt: number | null
  noticedBy: string | null
  clientError: string | null
  /** The newest summary row of its lane, by its moment, or null. */
  summaryAt: number | null
}

export interface EndingReading {
  outcome: SubagentOutcome
  /** When it was settled (its stop's moment, or the moment its end was
   *  noticed), and what settled it; null while live. */
  settledAt: number | null
  settledBy: string | null
  /** The client's stated error, given as the client's words; null where
   *  the client stated none. Never a reason of the journal's own. */
  clientWords: string | null
}

/**
 * The reading of one subagent's ending from its evidence (D536, D547,
 * D607, D608). Its latest life begins at `resumedAt`, else `startedAt`;
 * evidence from before that belongs to an earlier ending.
 *  1. A worker the door saw ended by a signal (`ended` `cut`) reads "cut";
 *     a worker found gone or ended with no valid instructions reads so.
 *  2. A stop in its latest life (`stoppedAt` at or after it): "ended with a
 *     summary" when its lane holds a summary row from its latest life,
 *     else "stopped leaving no summary".
 *  3. An end noticed without a stop (`ended` `no-stop`, or `cut` on a
 *     subagent, an earlier build's word for the same want of a stop):
 *     "ended without a stop event", settled when and by what noticed it,
 *     the client's stated error beside it as the client's words.
 *  4. Otherwise live.
 */
export function subagentOutcomeOf(e: EndingEvidence): EndingReading {
  const life = e.resumedAt ?? e.startedAt
  const none = { settledAt: null, settledBy: null, clientWords: null }
  if (e.kind === 'worker') {
    if (e.ended === 'cut') return { outcome: OUTCOME_CUT, settledAt: e.stoppedAt ?? e.noticedAt, settledBy: e.noticedBy, clientWords: null }
    if (e.ended === 'phantom') return { outcome: OUTCOME_PHANTOM, settledAt: e.noticedAt ?? e.stoppedAt, settledBy: e.noticedBy, clientWords: null }
    if (e.ended === 'invalid') return { outcome: OUTCOME_INVALID, settledAt: e.stoppedAt ?? e.noticedAt, settledBy: e.noticedBy, clientWords: null }
  }
  if (e.stoppedAt !== null && e.stoppedAt >= life) {
    const summarized = e.summaryAt !== null && e.summaryAt >= life
    return { outcome: summarized ? OUTCOME_WITH_SUMMARY : OUTCOME_NO_SUMMARY, settledAt: e.stoppedAt, settledBy: 'its stop event', clientWords: null }
  }
  if (e.ended === ENDED_NO_STOP || (e.ended === 'cut' && e.kind !== 'worker')) {
    return { outcome: OUTCOME_NO_STOP, settledAt: e.noticedAt, settledBy: e.noticedBy, clientWords: e.clientError }
  }
  return { outcome: OUTCOME_LIVE, ...none }
}

/** The three outcomes counted apart, and the live (D536). */
export function outcomeCounts(readings: readonly Pick<EndingReading, 'outcome'>[]): Record<string, number> {
  const out: Record<string, number> = { [OUTCOME_WITH_SUMMARY]: 0, [OUTCOME_NO_SUMMARY]: 0, [OUTCOME_NO_STOP]: 0, [OUTCOME_LIVE]: 0 }
  for (const r of readings) out[r.outcome] = (out[r.outcome] ?? 0) + 1
  return out
}

// ── Reads ──────────────────────────────────────────────────────────

const hasEndingColumns = (db: RegistryHandle): boolean => registryHasColumn(db, 'resumed_at')
const hasLegEnded = (db: RegistryHandle): boolean => registryHasColumn(db, 'ended')

interface RawReg {
  session_id: string; agent_id: string; agent_type: string | null; kind?: string | null; started_at: number; stopped_at: number | null
  ended?: string | null; noticed_at?: number | null; noticed_by?: string | null; client_error?: string | null; resumed_at?: number | null
  workflow_run?: string | null
}

/** The newest summary row a subagent's lane holds, by its moment. */
function newestSummaryAt(db: RegistryHandle, sessionIds: readonly string[], agentId: string): { at: number; nodeId: string } | null {
  try {
    const r = db.prepare(
      `SELECT node_id, created_at FROM nodes WHERE session_key IN (${sessionIds.map(() => '?').join(', ')})
          AND json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = ?
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...sessionIds, agentId, SUBAGENT_SUMMARY_KIND) as { node_id: string; created_at: number } | undefined
    return r ? { at: r.created_at, nodeId: r.node_id } : null
  } catch { return null }
}

function evidenceOf(r: RawReg, summaryAt: number | null): EndingEvidence {
  return {
    kind: r.kind ?? null, startedAt: r.started_at, resumedAt: r.resumed_at ?? null, stoppedAt: r.stopped_at,
    ended: r.ended ?? null, noticedAt: r.noticed_at ?? null, noticedBy: r.noticed_by ?? null, clientError: r.client_error ?? null, summaryAt,
  }
}

/** One lane of a run as a reader reads it: who, how it ended, its summary
 *  row, and what the client's run file shows of it. */
export interface LaneRead extends EndingReading {
  agent_id: string
  writer: string
  session_id: string
  started_at: number
  resumed_at: number | null
  summary: string | null
  /** The client's run file, where found (D611): its key and label for this
   *  subagent, and the other subagents it gave the same key. */
  extra_detail?: { mark: typeof EXTRA_DETAIL_MARK; from: string; key: string; label: string | null; one_piece_of_work_with: string[] }
}

/** The ending of one subagent, found along the /clear chain for a workflow
 *  lane (workflowLaneOf) or in its own session. Null when no registration
 *  holds it. */
export function endingOf(db: RegistryHandle, sessionId: string, agentId: string): (EndingReading & { evidence: EndingEvidence }) | null {
  if (!hasRegistry(db)) return null
  const lane = workflowLaneOf(db, sessionId, agentId)
  const s = lane?.sessionId ?? sessionId
  const r = db.prepare('SELECT * FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, agentId) as RawReg | undefined
  if (!r) return null
  const ev = evidenceOf(r, newestSummaryAt(db, laneSessionsOf(db, r), agentId)?.at ?? null)
  return { ...subagentOutcomeOf(ev), evidence: ev }
}

/** The sessions a lane's rows may sit in: its registration's session and,
 *  for a workflow lane, the sessions that continue it across a /clear,
 *  whose ids its later events carry (D489). */
function laneSessionsOf(db: RegistryHandle, r: RawReg): string[] {
  const out = [r.session_id]
  if (!r.workflow_run) return out
  try {
    const later = db.prepare("SELECT key FROM store_config WHERE key LIKE 'session_chain:%' AND value = ?")
    for (let cur = r.session_id, hops = 0; hops < 64; hops++) {
      const next = later.get(JSON.stringify(cur)) as { key: string } | undefined
      if (!next) break
      cur = next.key.slice('session_chain:'.length)
      if (out.includes(cur)) break
      out.push(cur)
    }
  } catch { /* no links */ }
  return out
}

/** Every lane of a workflow run, oldest start first, as a reader reads it
 *  (D494/D635, D536, D611). `runFile` is the client's run file read as a
 *  file (readRunFile), or null where none was found. */
export function lanesOfRun(db: RegistryHandle, run: string, runFile: RunFileAttempts | null = null): LaneRead[] {
  if (!hasRegistry(db) || !registryHasColumn(db, 'workflow_run')) return []
  const rows = db.prepare('SELECT * FROM session_registry WHERE workflow_run = ? ORDER BY started_at, agent_id').all(run) as RawReg[]
  // One read of the summaries for the whole run, by the sessions its lanes'
  // rows sit in (a run of a thousand lanes is one or two sessions), never
  // one scan per lane.
  const sessions = [...new Set(rows.flatMap((r) => laneSessionsOf(db, r)))]
  const newest = new Map<string, { at: number; nodeId: string }>()
  for (let i = 0; i < sessions.length; i += 500) {
    const chunk = sessions.slice(i, i + 500)
    try {
      const found = db.prepare(
        `SELECT node_id, created_at, json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes
          WHERE session_key IN (${chunk.map(() => '?').join(', ')}) AND json_extract(metadata_json, '$.kind') = ?
            AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL ORDER BY created_at, rowid`,
      ).all(...chunk, SUBAGENT_SUMMARY_KIND) as Array<{ node_id: string; created_at: number; agent: string }>
      for (const f of found) if ((newest.get(f.agent)?.at ?? -Infinity) <= f.created_at) newest.set(f.agent, { at: f.created_at, nodeId: f.node_id })
    } catch { /* no journal: no summaries */ }
  }
  return rows.map((r) => {
    const summary = newest.get(r.agent_id) ?? null
    const reading = subagentOutcomeOf(evidenceOf(r, summary?.at ?? null))
    const life = r.resumed_at ?? r.started_at
    const read: LaneRead = {
      agent_id: r.agent_id, writer: agentStampOf(db, r.session_id, r.agent_type, r.agent_id).writer, session_id: r.session_id,
      started_at: r.started_at, resumed_at: r.resumed_at ?? null, ...reading,
      summary: summary !== null && summary.at >= life && reading.outcome === OUTCOME_WITH_SUMMARY ? summary.nodeId : null,
    }
    const attempt = runFile?.byAgent.get(r.agent_id)
    if (runFile && attempt) {
      read.extra_detail = {
        mark: EXTRA_DETAIL_MARK, from: RUN_FILE_SOURCE, key: attempt.key, label: attempt.label,
        one_piece_of_work_with: (runFile.byKey.get(attempt.key) ?? []).filter((a) => a !== r.agent_id),
      }
    }
    return read
  })
}

// ── Writes (evidence only) ─────────────────────────────────────────

/** Settle one subagent whose end something other than its stop event
 *  showed (D547, D607): only a live registration, and only for an event of
 *  its latest life (a failure received before it was started again ends
 *  nothing). Never an exit time, never a reason the client did not state.
 *  Returns whether it was settled. */
export function settleSubagent(db: RegistryHandle, ref: { sessionId: string; agentId: string }, o: { at: number; by: string; clientError?: string | null }): boolean {
  if (!hasRegistry(db) || !hasLegEnded(db)) return false
  const lane = workflowLaneOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? ref.sessionId
  const ending = hasEndingColumns(db)
  const r = db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?${ending ? ', client_error = ?' : ''}
      WHERE session_id = ? AND agent_id = ? AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL
        AND COALESCE(kind, '') != 'worker' AND ${ending ? 'COALESCE(resumed_at, started_at)' : 'started_at'} <= ?`,
  ).run(ENDED_NO_STOP, o.at, o.by, ...(ending ? [o.clientError ?? null] : []), s, ref.agentId, o.at) as { changes?: number }
  return (r.changes ?? 0) > 0
}

/** Settle every lane of a workflow run still live when the run's result
 *  arrives or the client stops listing it (D494/D635, D495, D523/D611):
 *  turn-limited, stalled and never-stopped subagents alike, at that moment
 *  and by that event. Returns how many. */
export function settleLiveLanesOfRun(db: RegistryHandle, run: string, o: { at: number; by: string }): number {
  if (!hasRegistry(db) || !hasLegEnded(db) || !registryHasColumn(db, 'workflow_run')) return 0
  const r = db.prepare(
    `UPDATE session_registry SET ended = ?, noticed_at = ?, noticed_by = ?
      WHERE workflow_run = ? AND agent_id != '' AND stopped_at IS NULL AND ended IS NULL AND ${hasEndingColumns(db) ? 'COALESCE(resumed_at, started_at)' : 'started_at'} <= ?`,
  ).run(ENDED_NO_STOP, o.at, o.by, run, o.at) as { changes?: number }
  return r.changes ?? 0
}

/** Undo a settlement a later event showed wrong (a launch the client's list
 *  named again, workflow-runs.ts noteListedTasks): the run's lanes settled
 *  by exactly that noticer at exactly that moment are live again. */
export function unsettleLanesOfRun(db: RegistryHandle, run: string, o: { at: number; by: string }): number {
  if (!hasRegistry(db) || !hasLegEnded(db) || !registryHasColumn(db, 'workflow_run')) return 0
  const r = db.prepare(
    `UPDATE session_registry SET ended = NULL, noticed_at = NULL, noticed_by = NULL
      WHERE workflow_run = ? AND ended = ? AND noticed_at = ? AND noticed_by = ? AND stopped_at IS NULL`,
  ).run(run, ENDED_NO_STOP, o.at, o.by) as { changes?: number }
  return r.changes ?? 0
}

/** The tools whose call is a subagent's reply to its caller, with where
 *  the reply sits in the call's input: a structured reply is the input
 *  whole, as the script receives it (D492); the hand-back tool's is its
 *  message (D371). */
export const REPLY_TOOLS: Readonly<Record<string, (input: unknown) => string | null>> = {
  StructuredOutput: (input) => (input !== null && typeof input === 'object' ? JSON.stringify(input) : null),
  SubagentHandback: (input) => {
    const m = input !== null && typeof input === 'object' ? (input as Record<string, unknown>)['message'] : null
    return typeof m === 'string' && m.trim() !== '' ? m : null
  },
}

/** The reply a subagent's own successful tool call carried, or null for
 *  any other call. */
export function replyOfCall(toolName: unknown, input: unknown): { tool: string; text: string } | null {
  if (typeof toolName !== 'string' || !Object.hasOwn(REPLY_TOOLS, toolName)) return null
  const text = REPLY_TOOLS[toolName]!(input)
  return text === null ? null : { tool: toolName, text }
}

/** Keep a subagent's reply on its registration (its newest replaces an
 *  earlier one): evidence its stop reads (D492, D493). Bounded: one per
 *  registration, at most `cap` characters. */
export function recordReply(db: RegistryHandle, ref: { sessionId: string; agentId: string }, reply: { tool: string; text: string }, at: number, cap: number): boolean {
  if (!hasRegistry(db) || !hasEndingColumns(db)) return false
  const lane = workflowLaneOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? ref.sessionId
  const r = db.prepare('UPDATE session_registry SET reply = ?, reply_at = ? WHERE session_id = ? AND agent_id = ? AND agent_id != \'\'')
    .run(JSON.stringify({ tool: reply.tool, text: reply.text.slice(0, cap) }), at, s, ref.agentId) as { changes?: number }
  return (r.changes ?? 0) > 0
}

/** The reply a subagent handed back in its latest life, or null. */
export function replyOf(db: RegistryHandle, ref: { sessionId: string; agentId: string }): { tool: string; text: string } | null {
  if (!hasRegistry(db) || !hasEndingColumns(db)) return null
  const lane = workflowLaneOf(db, ref.sessionId, ref.agentId)
  const s = lane?.sessionId ?? ref.sessionId
  const r = db.prepare('SELECT reply, reply_at, started_at, resumed_at FROM session_registry WHERE session_id = ? AND agent_id = ?')
    .get(s, ref.agentId) as { reply: string | null; reply_at: number | null; started_at: number; resumed_at: number | null } | undefined
  if (!r || r.reply === null || r.reply_at === null || r.reply_at < (r.resumed_at ?? r.started_at)) return null
  try {
    const v = JSON.parse(r.reply) as { tool?: unknown; text?: unknown }
    return typeof v.tool === 'string' && typeof v.text === 'string' ? { tool: v.tool, text: v.text } : null
  } catch { return null }
}

/**
 * A subagent's start (SubagentStart): registered as before when no
 * registration holds its id; when one does (in its session, or for a
 * workflow lane along the /clear chain) and it had ended, it is live again
 * in that one registration (D608, D609), its latest life beginning now,
 * and a row marks the point in its lane, staged as its own; a start for a
 * subagent still live changes nothing. Returns what it was.
 */
export function startOrResume(
  db: RegistryHandle, o: { sessionId: string; agentId: string; agentType: string | null; where: GitSelf; at: number },
): 'started' | 'resumed' | 'again' {
  if (!hasEndingColumns(db)) {
    registerSubagent(db, o.sessionId, o.agentId, o.agentType, o.where, o.at)
    return 'started'
  }
  const lane = workflowLaneOf(db, o.sessionId, o.agentId)
  const s = lane?.sessionId ?? o.sessionId
  const r = db.prepare('SELECT stopped_at, ended, kind FROM session_registry WHERE session_id = ? AND agent_id = ?').get(s, o.agentId) as
    { stopped_at: number | null; ended: string | null; kind: string | null } | undefined
  if (!r || r.kind === 'worker') {
    registerSubagent(db, o.sessionId, o.agentId, o.agentType, o.where, o.at)
    return 'started'
  }
  if (r.stopped_at === null && r.ended === null) return 'again'
  db.prepare(
    `UPDATE session_registry SET stopped_at = NULL, ended = NULL, noticed_at = NULL, noticed_by = NULL, client_error = NULL, resumed_at = ?,
        agent_type = COALESCE(?, agent_type) WHERE session_id = ? AND agent_id = ?`,
  ).run(o.at, o.agentType, s, o.agentId)
  const writer = agentStampOf(db, s, o.agentType, o.agentId).writer
  stageRow(db, { sessionId: o.sessionId, agentId: o.agentId, agentType: o.agentType, kind: RESUMED_KIND, content: resumedLine(writer, o.at), at: o.at })
  return 'resumed'
}

/** One row staged on the caller's own connection (inside its
 *  transaction), as a hook stages a capture: the drain journals it in the
 *  lane its writer fields name. Only on a store at 041 or later, whose
 *  staging carries every column named. */
function stageRow(db: RegistryHandle, o: { sessionId: string; agentId: string | null; agentType: string | null; kind: string; content: string; at: number }): void {
  db.prepare(
    `INSERT INTO staging (session_id, role, content, timestamp, priority, created_at, index_len, agent_id, agent_type, kind)
     VALUES (?, 'assistant', ?, ?, 1, ?, ?, ?, ?, ?)`,
  ).run(o.sessionId, o.content, o.at, Date.now() / 1000, o.content.length, o.agentId, o.agentType, o.kind)
}

/**
 * Act on one held failure event (D607, D647), once: the caller inserted it
 * just now, on this connection, in this transaction (a hook at receipt, or
 * the drain moving it in from the pending ledger), so no event is acted on
 * twice and none that a merge or an archive restored is acted on at all.
 *  - naming a subagent: that subagent is settled as ended with no stop
 *    event, at the moment the event was received, by the failure event,
 *    the client's stated error kept as the client's;
 *  - naming none: the main agent's turn failed; one row in its lane says
 *    so, with the client's error as the client's words, and nothing is
 *    settled or retired.
 */
export function actOnFailure(db: RegistryHandle, e: { sessionId: string; agentId: string | null; agentType: string | null; payload: string; receivedAt: number }): 'settled' | 'not-live' | 'turn-failed' | 'none' {
  let error: string | null = null
  try {
    const p = JSON.parse(e.payload) as Record<string, unknown>
    if (typeof p['error'] === 'string' && p['error'].trim() !== '') error = p['error']
  } catch { /* a cut payload: no error read */ }
  if (e.agentId !== null && e.agentId !== '') {
    return settleSubagent(db, { sessionId: e.sessionId, agentId: e.agentId }, { at: e.receivedAt, by: NOTICED_BY_FAILURE_EVENT, clientError: error }) ? 'settled' : 'not-live'
  }
  if (!hasEndingColumns(db)) return 'none'
  stageRow(db, { sessionId: e.sessionId, agentId: null, agentType: null, kind: TURN_FAILED_KIND, content: turnFailedLine(error, e.receivedAt), at: e.receivedAt })
  return 'turn-failed'
}

/** The main agent's lane the D647 row lands in, named for a reader. */
export const MAIN_LANE_WRITER = MAIN_WRITER

// ── The client's run file (extra detail, D611, D572) ───────────────

export const RUN_FILE_SOURCE = "the client's run file"
/** A run file is read whole only up to this size; a larger one is not read
 *  (extra detail, never worth an unbounded read). */
export const RUN_FILE_MAX_BYTES = 8 * 1024 * 1024

export interface RunFileAttempts {
  path: string
  byAgent: Map<string, { key: string; label: string | null }>
  byKey: Map<string, string[]>
}

/** Where the client keeps a workflow run's file: under the directory the
 *  launch's result named (`transcriptDir`), else beside the launching
 *  session's transcript (`<dir>/<session>/subagents/workflows/<run>`), the
 *  layout the client used on 2.1.327. Candidates, in that order. */
export function runFileCandidates(o: { run: string; transcriptDir: string | null; sessionTranscript: string | null; sessionId: string | null }): string[] {
  const out: string[] = []
  if (o.transcriptDir) out.push(join(o.transcriptDir, 'journal.jsonl'))
  if (o.sessionTranscript && o.sessionId) out.push(join(dirname(o.sessionTranscript), o.sessionId, 'subagents', 'workflows', o.run, 'journal.jsonl'))
  return out
}

/** The client's run file, read as a file: each started agent's key and
 *  label. Null where no candidate is a readable file within the bound. */
export function readRunFile(candidates: readonly string[]): RunFileAttempts | null {
  for (const path of candidates) {
    let text: string
    try {
      if (statSync(path).size > RUN_FILE_MAX_BYTES) continue
      text = readFileSync(path, 'utf8')
    } catch { continue }
    const byAgent = new Map<string, { key: string; label: string | null }>()
    const byKey = new Map<string, string[]>()
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      let v: Record<string, unknown>
      try { v = JSON.parse(line) as Record<string, unknown> } catch { continue }
      if (v['type'] !== 'started' || typeof v['agentId'] !== 'string' || typeof v['key'] !== 'string') continue
      byAgent.set(v['agentId'], { key: v['key'], label: typeof v['label'] === 'string' ? v['label'] : null })
      const list = byKey.get(v['key']) ?? []
      if (!list.includes(v['agentId'])) list.push(v['agentId'])
      byKey.set(v['key'], list)
    }
    return { path, byAgent, byKey }
  }
  return null
}
