/**
 * SubagentStop hook (D147, D190): captures the subagent's report and
 * retires its registration.
 *
 * Claude Code fires SubagentStop with the parent's session_id, the
 * subagent's agent_id and agent_type, and its `last_assistant_message`
 * (probe of 2026-09-25) — the report the subagent hands its orchestrator.
 * D492, D493: a subagent that replies through its own tool call (a
 * structured reply, `StructuredOutput`; the hand-back tool) sends a stop
 * with no `last_assistant_message` at all (2.1.327); the reply its call's
 * PostToolUse kept on its registration (subagent-endings.ts) is its report
 * first, whole. A workflow subagent with no reply and no final message
 * leaves no summary (D536): the transcript's last text never stands in.
 * That report is staged as the subagent's summary: an assistant row with
 * kind `subagent-summary`, stamped with the subagent as its writer, so the
 * orchestrator finds it by search marked as that subagent's summary. On
 * Claude Code 2.1.271 and later in auto mode the subagent delivers its
 * report through the `SubagentHandback` tool instead, and the payload's
 * text is only its closing words, if any: the newest hand-back call in
 * the subagent's own transcript (`agent_transcript_path`) is then the
 * report (D371, live on 2.1.316, 2026-11-02). When a payload carries no
 * message and no hand-back was made, the last assistant text of that
 * transcript stands in for it, as the Stop hook reads the main transcript. Then the registration is retired, on the
 * same connection, so the next tool-written row is no longer the
 * subagent's. The capture comes first: retiring never displaces it.
 *
 * A SubagentStop whose payload names no agent type is the client's own
 * side call (D1612, amending D263) unless a registration for its agent id
 * was READ and FOUND: one the store could not be read for is a side call
 * too, as is a stop whose agent type is one of the client's own fork labels
 * (D1614, which also raises a field finding). Its report is captured whole,
 * from the payload's text alone (D1620), staged with kind
 * `client-side-call`, and the drain stamps it with the writer
 * `claude-code`; the fence holds it back from every reader that does not
 * name the kind (D1615).
 *
 * The hooks door at a leg's end (D279, D280, D281, D284, D295, D326,
 * D334): a subagent registered as a leg (subagent-start.ts) whose key is
 * its own (it wrote under it) or declared, whose registration names its
 * own role as the checkpointer, with no checkpoint under its key newer
 * than its start, by anyone, and never sent back before by either door, is
 * sent back once: this hook blocks the stop and hands the subagent the
 * reason naming the missing checkpoint, its first moment composed again
 * from the store, and the pointer to its trail, as its next instruction,
 * and the send-back's row lands in its lane. Never a second time, never
 * when the store cannot be written, never for a key the door only
 * inferred (D326), never when the brief names another role (D281).
 * Otherwise the leg's report is its summary row, written by this door in
 * its lane stamped with its run and key (as the ticket door writes a
 * worker's), and the leg is retired. A subagent with no leg facts, or
 * whose start was dropped, stops as today, asked nothing (D305, D334). A
 * stop this hook cannot write goes to the gap ledger (gap-ledger.ts).
 */
import { noteBackgroundTasks } from './background-tasks.js'
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { parseHookInput, resolveDbPath, writeStaging, openHookDb, isDirectInvocation, payloadWriter, storeRefusesWrites, blockOutput, STOP_GUARD_TIMEOUT_MS, HOOK_STARTED_AT, hookDeadlineLeft } from './shared.js'
import { actingSessionAt, actingSessionOf } from './fork-acting.js'
import { movedFromOf, type LaneRef } from '../fork-owner.js'
import { extractLastAssistantText, extractHandbackReport } from './stop.js'
import { hookStoreOn, hookTreeOf } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { legOf, hasLegColumns, isLiveLeg, legOwnsKey, capRefusalOf, retireLeg, settleLegKey, type LegRegistration, type LegRef } from '../persistence/leg-registry.js'
import { extractInsertEcho, isInsertEchoTool } from '../server/echo-correlation.js'
import { resolveStagedCapRefusals } from '../persistence/cap-refusals.js'
import { checkpointsUnder } from '../runs.js'
import {
  owesCheckpoint, composeSendBackMessage, composeFirstMessage, fitHookCap, laneRowsOf, firstMomentFactsOf, type FirstMomentFacts,
} from '../first-moment.js'
import { FIRST_MOMENT_KIND } from '../run-kinds.js'
import type { FlatStore } from '../flat-store.js'
import { prefixWithin } from '../persistence/json-cut.js'
import { hasRegistry, retireSubagent, subagentOf, laneRegistrationOf, stoppedRegistrationAlongChain, CLIENT_SIDE_CALL_KIND, CLIENT_FORK_LABELS } from '../persistence/session-registry.js'
import { SUBAGENT_SUMMARY_KIND } from '../handoff.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'
import { isCodexHook } from './hook-client.js'
import { eventNowSec, replaying, replayGap } from './replay-context.js'
import { outageWaitOf, admitsByWrite } from './door-wait.js'
import { waitAtDoor, holdAtOutage } from './door-hold.js'
import { admitByWrite, bookkeeping, refusedAtAdmission, takeAdmissionRefusal } from './admission.js'
import { stageNoResultCalls } from './codex-calls.js'
import { workflowRunOfLane, workflowRunOfTranscriptPath, placeAtStop } from '../workflow-runs.js'
import { tieWorkerStarts, startedWorkers } from '../worker-starts.js'
import { stopLosesItsRun, stopKeepsItsRun, raiseStopPath, clearStopPath, raiseForkLabel, FIELD_FINDING_PREFIX } from '../field-check.js'
import { type HeldReply, replyAtStopOf, releaseReply, replyCutMark, remarksBeforeReply, sessionsContinuing, endAfterHandback, earlierSummaryTextsOf } from '../subagent-endings.js'
import { contentFingerprint } from '../fingerprint.js'

/**
 * What this stop is, read once on the connection the hook writes with
 * (one busy wait under a lock, never a guard read stacked on the write's):
 *  - a live leg (leg facts on its registration), with whether a checkpoint
 *    under its key is newer than its start, by anyone;
 *  - else, for a stop that names no agent type, whether its registration
 *    was READ and FOUND (`registered`): a registry row for (session, agent
 *    id), live or retired, or its leg. Only that is evidence a subagent
 *    started (D1612, amending D263's last clause): a registry that was
 *    read and holds no row, a store with no registry, and a read that
 *    failed all leave `registered` false, and the stop is the client's
 *    side call. A real subagent's report wrongly fenced is still kept
 *    whole and read by its kind; a side call let through reaches every
 *    reader, the worse error now.
 */
export function atStopOn(db: DatabaseType, ref: LegRef | null, agentType: string | undefined): {
  leg: LegRegistration | null; checkpointSinceStart: boolean; registered: boolean; workflowRun: string | null; reply: HeldReply | null
  /** D1360: the moment of the subagent's own earlier stop, where the reply
   *  held is a hand-back it made after that stop (replyAtStopOf); null else. */
  stopBeforeHandback: number | null
  /** D1765 (the review's N1): where stopBeforeHandback is set, the moment up
   *  to which the earlier summaries are read and made history
   *  (replyAtStopOf's summariesUpTo); null else. */
  summariesUpTo: number | null
  /** D1362: where stopBeforeHandback is set, the texts of the summary rows
   *  that earlier stop left (earlierSummaryTextsOf); empty else. */
  earlierSummaries: string[]
  /** D1362: where stopBeforeHandback is set, the sessions continuing the
   *  lane's (sessionsContinuing of registeredAt), read once here for both
   *  the earlier summaries' read and the retire (B-2); null else. */
  continuing: string[] | null
  /** The session the registration sits in (laneRegistrationOf): the event's
   *  own, or, for a workflow's lane stopping across a /clear, the earlier
   *  session that registered it. */
  registeredAt: string | null
} {
  let leg: LegRegistration | null = null
  let checkpointSinceStart = false
  let registered = false
  let workflowRun: string | null = null
  let reply: HeldReply | null = null
  let stopBeforeHandback: number | null = null
  let summariesUpTo: number | null = null
  let earlierSummaries: string[] = []
  let continuing: string[] | null = null
  let registeredAt: string | null = null
  try {
    // D1765: a typed stop whose registration neither its session nor a
    // /clear's carry holds may be a subagent's second stop after a /clear
    // typed between its two stops (sentback-leg-across-clear): its stopped
    // registration is searched along the /clear chain. Never for an untyped
    // stop (perhaps the client's side call, D1612), which reads as before.
    if (ref) {
      registeredAt = laneRegistrationOf(db, ref.sessionId, ref.agentId)?.sessionId
        ?? (agentType ? stoppedRegistrationAlongChain(db, ref.sessionId, ref.agentId) : null) ?? ref.sessionId
    }
    if (ref) workflowRun = workflowRunOfLane(db, ref.sessionId, ref.agentId)
    let life: number | null = null
    if (ref) ({ reply, stopBeforeHandback, summariesUpTo, life } = replyAtStopOf(db, ref, registeredAt!))
    // D1362: read only at the stop after a hand-back made after the
    // subagent's own stop, never at an ordinary stop. The lane's session,
    // the life and the sessions are the ones this stop reads anyway (B-2):
    // the sessions continuing the lane's are read once, here, and handed to
    // the retire (endAfterHandback), which read them itself before.
    if (ref && stopBeforeHandback !== null && life !== null) {
      const at = registeredAt ?? ref.sessionId
      continuing = sessionsContinuing(db as never, at)
      earlierSummaries = earlierSummaryTextsOf(db, ref.agentId, { life, earlierStop: summariesUpTo ?? stopBeforeHandback, sessions: [ref.sessionId, at, ...continuing] })
    }
    if (ref && hasLegColumns(db)) {
      // The leg's registration sits where the lane's does (a reviewer
      // briefed under one session stops under the one a /clear made).
      const l = legOf(db, { sessionId: registeredAt!, agentId: ref.agentId })
      // D1765: a leg its own first stop retired that holds the hand-back it
      // made after that stop is read above (replyAtStopOf: the reply and
      // `stopBeforeHandback`), not here: its stop after the hand-back takes
      // the path of D1360 (the hand-back staged as its summary, the first
      // stop's row made its history), never the door's retire again, which
      // would write a second summary beside the first; its end stays its
      // first stop's (W9, endAfterHandback moves no `ended` registration).
      if (l && l.kind === 'subagent' && isLiveLeg(l)) {
        leg = l
        const since = l.startedAt
        checkpointSinceStart = l.run !== null && l.key !== null
          && checkpointsUnder(db, null, l.run, l.key).some((c) => !c.imported && c.createdAt >= since)
      }
    }
    if (leg) registered = true
    else if (ref && !agentType && hasRegistry(db)) registered = subagentOf(db, registeredAt!, ref.agentId) !== null
  } catch (err) {
    registered = false
    dbg('hook:subagent-stop', 'registration read FAILED — an untyped stop is fenced as the client\'s side call', { error: err instanceof Error ? err.message : String(err) })
  }
  return { leg, checkpointSinceStart, registered, workflowRun, reply, stopBeforeHandback, summariesUpTo, earlierSummaries, continuing, registeredAt }
}

function retire(db: DatabaseType, actingSession: string, agentId: string, at: number): void {
  if (!hasRegistry(db)) return
  // The registration's own session (a workflow lane stopping across a /clear).
  const sessionId = laneRegistrationOf(db, actingSession, agentId)?.sessionId ?? actingSession
  // A leg falls here only when the door could not write its stop: it is
  // retired as finished all the same.
  if (hasLegColumns(db) && legOf(db, { sessionId, agentId })?.kind === 'subagent') {
    retireLeg(db, { sessionId, agentId }, 'retired', at)
    releaseReply(db, { sessionId, agentId })
    return
  }
  const retired = retireSubagent(db, sessionId, agentId, at)
  // The held reply was read into this stop's report: released (R8).
  releaseReply(db, { sessionId, agentId })
  dbg('hook:subagent-stop', retired ? 'retired' : 'no live registration to retire', { sessionId, agentId })
}

/**
 * D320, D326: the leg's own writes under a key settle its key at their
 * echo, which the drain reads; a leg can stop before the drain has run.
 * The echoes are already staged, each with the caller's own agent fields
 * from its PostToolUse payload, exact evidence of who wrote: this hook
 * settles the key from them as the drain's heal would (writer-heal.ts),
 * so the stop asks, and the summary row and the pointer carry the key, by
 * the same rule whichever runs first. Never from a row's text alone.
 */
export function settleFromStagedEchoes(db: DatabaseType, ref: LegRef): number {
  // D904: a leg a fork's link moved keeps its echoes staged under the
  // session the client sent them in; they are read under its present
  // session and every session its lane was moved from. D489, D966: a leg
  // whose registration sits in an earlier session writes, after a /clear,
  // under the sessions that continue it, whose ids its echoes carry. With
  // no link the list is the leg's own session alone.
  const sessions = [...new Set([...sessionsContinuing(db as never, ref.sessionId), ...movedFromOf(db as never, [ref.sessionId], ref.agentId)])]
  const rows = db.prepare(
    // A failed call's row and the batch's account of a call are not the
    // call's own reply (D400, D401): only the own event of a call that
    // succeeded is evidence.
    `SELECT content, tool_name, preview_len FROM staging WHERE session_id IN (${sessions.map(() => '?').join(', ')}) AND agent_id = ? AND tool_name LIKE '%treecontext_insert'
        AND outcome IS NULL AND captured_from IS NULL ORDER BY id`,
  ).all(...sessions, ref.agentId) as Array<{ content: string; tool_name: string; preview_len: number | null }>
  let settled = 0
  for (const r of rows) {
    if (!isInsertEchoTool(r.tool_name)) continue
    const echo = extractInsertEcho(r.content, r.preview_len)
    if (!echo) continue
    const node = db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?').get(echo.nodeId) as { metadata_json: string | null } | undefined
    if (!node?.metadata_json) continue
    const m = JSON.parse(node.metadata_json) as Record<string, unknown>
    if (typeof m['run'] === 'string' && typeof m['key'] === 'string' && m['key'].trim() !== '' && settleLegKey(db, ref, m['run'], m['key'], echo.nodeId)) settled++
  }
  return settled
}

/** The send-back decision at a hooks-door leg's stop (D279, D280, D281,
 *  D295, D326): only a key the leg made its own (or one declared), a
 *  registration naming its own role as the checkpointer, no checkpoint
 *  under the key newer than its start by anyone, and no send-back before
 *  by either door. The store's writability is asked separately. */
export function owesSendBack(leg: LegRegistration, checkpointSinceStart: boolean): boolean {
  return leg.run !== null && leg.key !== null && legOwnsKey(leg)
    && owesCheckpoint(leg) && leg.sendBacks < 1 && !checkpointSinceStart
}

/** The send-back message a hooks-door leg is handed (D279, D332, D335):
 *  the reason, its first moment composed again from the store as it now
 *  stands, the pointer to its trail; under the client's cap, the
 *  checkpoint cut with its row id as at the start (D325). */
export function hooksSendBackMessage(o: { facts: FirstMomentFacts; ref: LegRef; firstMomentId: string | null; rows: number; capRefused?: { size: number } | null }): string {
  const compose = (opts: Parameters<typeof composeFirstMessage>[2]): string => composeSendBackMessage({
    facts: o.facts, prompt: null, sessionId: o.ref.sessionId, agentId: o.ref.agentId, firstMomentId: o.firstMomentId, rows: o.rows, capRefused: o.capRefused ?? null,
    firstMessage: composeFirstMessage(o.facts, null, { door: 'hooks', keyOwn: true, ...opts }),
  })
  return fitHookCap(o.facts, { compose }).message
}

/** Send the leg back once, through the hook's connection: count it and
 *  write its row in the leg's lane in one transaction (refused when either
 *  door spent the leg's one send-back first), with the message composed
 *  from the store as it stands. Null when nothing was sent. */
async function sendBack(store: FlatStore, db: DatabaseType, ref: LegRef, leg: LegRegistration, at: number, scope: number | null): Promise<string | null> {
  const facts = firstMomentFactsOf(db, scope, {
    run: leg.run!, key: leg.key, role: leg.role ?? 'unnamed', checkpointer: leg.checkpointer, checkpointedBy: leg.checkpointedBy, self: ref,
  })
  const first = db.prepare(
    `SELECT node_id FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$._writer_agent_id') = ?
        AND json_extract(metadata_json, '$.kind') = ? ORDER BY created_at, rowid LIMIT 1`,
  ).get(ref.sessionId, ref.agentId, FIRST_MOMENT_KIND) as { node_id: string } | undefined
  const message = hooksSendBackMessage({ facts, ref, firstMomentId: first?.node_id ?? null, rows: laneRowsOf(db, leg), capRefused: capRefusalOf(leg) })
  const sent = store.recordWorkerSendBack(ref, {
    message, refs: [...(first ? [first.node_id] : []), ...facts.checkpoints.map((c) => c.nodeId)], at, door: 'hooks',
  })
  return sent ? message : null
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  let input: Record<string, unknown> | undefined
  try { input = (preParsed ?? parseHookInput()) as Record<string, unknown> } catch (error) {
    if (error instanceof Error) console.error(`[treecontext-hook] subagent-stop error: ${error.message}`)
  }
  if (input && !waited(input)) await admitted(input)
  process.exit(0)
}

/** The stop as the live hook handles it, admitted by its own write
 *  (admission.ts): a store that refuses the stop's first write with an
 *  outage's refusal keeps the stop whole, at its moment, as if it had
 *  waited. A stop that names no agent type (perhaps the client's own
 *  side call, D1612) is not admitted so: its registry lookup meets the
 *  store at its own moment, and a write it cannot make is its gap, as
 *  before. */
async function admitted(input: Record<string, unknown>): Promise<void> {
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  const { agentId, agentType } = payloadWriter(input)
  const at = eventNowSec()
  if (sessionId !== null && agentId && agentType !== undefined && admitsByWrite()) admitByWrite()
  try {
    // The stop's moment, read once: its placement, its row and a held line
    // carry the same one.
    await handleSubagentStop(input, at)
  } finally {
    const refusal = takeAdmissionRefusal()
    if (refusal !== null && sessionId !== null) {
      try { holdAtOutage(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), input, { hook: 'subagent-stop', at, refusal }) } catch { /* the exit code stays 0 */ }
    }
  }
}

/** A subagent's stop at a store this build's door cannot act on yet
 *  (door-wait.ts) waits whole, its report and its list included, for this
 *  build's drain to replay. */
function waited(input: Record<string, unknown>): boolean {
  try {
    const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
    if (sessionId === null || !payloadWriter(input).agentId) return false
    const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    // D565: a stop met while the store cannot be written waits whole too,
    // and is never sent back for the journal's sake: the hook prints
    // nothing, so the client allows the stop at its first attempt.
    // The event's moment is its arrival, never after the store was tried.
    const at = eventNowSec()
    // Every subagent's stop waits out an outage (D564, as the owner ruled on
    // 2026-11-20 over choice 6): behind an event of its session that already
    // waits, here, part of its outage if one marked it; else its own first
    // write tells (admitted). A stop that names no agent type may be the
    // client's own side call (D1612): it waits only behind its session.
    const wait = outageWaitOf(dbPath, sessionId, [])
    if (wait === null) return false
    waitAtDoor(dbPath, input, { hook: 'subagent-stop', shape: 'whole', at, wait })
    return true
  } catch { return false }
}

/** The stop as the hook handles it, its client's list after it (and as
 *  this build's drain replays a stop that waited, replay-context.ts). */
export async function handleSubagentStop(input: Record<string, unknown>, atEntry?: number): Promise<void> {
  await run(input, atEntry)
  // Live, best effort (the list's own catch keeps an outage's refusal for
  // admission); replayed, the list is the replay's to land or roll back
  // (D912 names it), never dropped here.
  try { noteListAtStop(input) } catch (err) { if (replaying() !== null) throw err }
}

/** The stop's placement (workflow-runs.ts placeAtStop), on its own short
 *  connection within the hook's budget; a store that cannot take it leaves
 *  the lane as it was, said in the debug log. It is the stop's bookkeeping
 *  (admission.ts): a placement made writes nothing when made again, nor
 *  does a tie, so a stop whose report an outage refuses after it is kept
 *  whole and replays to the same store. */
function placeAtStopOn(dbPath: string, ref: LegRef, transcript: string, at: number): void {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    const w = db
    bookkeeping(() => {
      const run = placeAtStop(w, ref.sessionId, ref.agentId, transcript, at)
      if (run !== null) dbg('hook:subagent-stop', 'placed in its run by its transcript path', { agent: ref.agentId, run })
      // D507, D530: the workers this lane's calls started are tied at its stop
      // too (a worker started detached registers after its call returned),
      // and take the run the stop placed the lane in; only a lane that made
      // such a call costs more than the one indexed read.
      if (startedWorkers(w, ref)) dbg('hook:subagent-stop', 'workers tied at the stop', { agent: ref.agentId, tied: tieWorkerStarts(w, at) })
    })
  } catch (err) {
    // The stop's first write refused by an outage (admission.ts): the whole
    // stop waits, its placement with it.
    if (refusedAtAdmission(err instanceof Error ? err.message : String(err))) return
    // D912: replayed, a placement that fails is the replay's: rolled back
    // whole, an attempt spent, never a report staged outside its run.
    if (replaying() !== null) throw err
    dbg('hook:subagent-stop', 'placement by the transcript path FAILED — the lane stays as it was', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** D1614: the fork-label sighting at a stop, on its own short connection;
 *  only a stop typed with one of the client's fork labels opens one. */
function raiseForkLabelOn(dbPath: string, label: string, sessionTranscript: unknown, at: number): void {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    raiseForkLabel(db, { label, transcriptPath: sessionTranscript, at })
  } catch (err) {
    dbg('hook:subagent-stop', 'field check at a stop FAILED', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** The field check's sighting at a stop (see stopLosesItsRun), on its own
 *  short connection; only a stop that shows the sign opens one. */
function raiseStopPathOn(dbPath: string, run: string, sessionTranscript: unknown, at: number): void {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    raiseStopPath(db, { run, transcriptPath: sessionTranscript, at })
  } catch (err) {
    dbg('hook:subagent-stop', 'field check at a stop FAILED', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** The stop's sign seen working again (field-check.ts stopKeepsItsRun); called
 *  only where the guard's read found a finding of it held. */
function clearStopPathOn(dbPath: string, at: number): void {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    clearStopPath(db, { at })
  } catch (err) {
    dbg('hook:subagent-stop', 'field check at a stop FAILED', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** D487: the client's list of background tasks at a subagent's stop
 *  (background-tasks.ts), after the stop itself is written. */
function noteListAtStop(input: Record<string, unknown>): void {
  if (isCodexHook()) return
  noteBackgroundTasks(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), input, replaying()?.at)
}

/** What a leg's stop could not record, in the gap row's words: only what
 *  failed (the send-back, or the summary row and the retirement). */
const STOP_LOST = {
  sendBack: 'It was owed its one send-back for the missing checkpoint and was not sent back.',
  retire: 'Its summary row and its retirement were not recorded, so it reads as live until its session next starts. Its report is kept below as far as the prefix reaches.',
  open: 'Nothing of its stop was recorded: the store could not be opened for writing.',
  retireOnly: 'It stopped with no report, and its stop was not recorded, so it reads as live until its session next starts.',
} as const

async function run(preParsed?: Record<string, unknown>, atEntry?: number): Promise<void> {
  try {
    const input = (preParsed ?? parseHookInput()) as Record<string, unknown>
    const sessionId = typeof input['session_id'] === 'string' ? input['session_id'] : undefined
    const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : undefined
    const { agentId, agentType } = payloadWriter(input)
    dbg('hook:subagent-stop', 'invoked', { sessionId: sessionId ?? null, agentId: agentId ?? null, agentType: agentType ?? null })

    // The report, from where the client put it: a hand-back tool call in
    // the subagent's transcript is the delivered report and the payload's
    // `last_assistant_message` then only its closing text, if any (Claude
    // Code 2.1.271 and later, auto mode; D371); with no hand-back the
    // payload's text is the report, and with neither the transcript's
    // last assistant text stands in.
    // D411: a Codex subagent's report is read from the payload alone, never
    // from its transcript first: Codex's transcript is not Claude Code's.
    const codex = isCodexHook()
    const transcript = !codex && typeof input['agent_transcript_path'] === 'string' && input['agent_transcript_path'] !== '' ? input['agent_transcript_path'] : null

    const dbPath = resolveDbPath(cwd)
    const at = atEntry ?? eventNowSec()
    const ref = sessionId && agentId ? { sessionId, agentId } : null
    // D904, round seven: the lane this stop settles is read at its present
    // owner where a fork's link moved it (a late stop under the original's
    // id); the stop's own rows and its list keep the session the client
    // sent. With no link that moved this subagent, `lane` is `ref`.
    // Read on the guard's own connection and inside its one budget (a
    // Claude Code stop), never on a connection of its own before it: under
    // a lock that would be a second guard wait stacked on the first (D163's
    // sum), and the guard would then read a store the lock had just left.
    // A guard that cannot open or read moves nothing: the event's session.
    let guard: DatabaseType | null = null
    let guardError: unknown = null
    let laneSession: string | null = ref ? ref.sessionId : null
    if (ref && !codex) {
      try {
        guard = openHookDb(dbPath, { readonly: true, timeoutMs: STOP_GUARD_TIMEOUT_MS })
        guard.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()
        try { laneSession = actingSessionOf(guard as never, dbPath, { sessionId: ref.sessionId, agentId: ref.agentId }) } catch { /* the event's own session */ }
      } catch (err) {
        guardError = err ?? new Error('the store could not be read')
        if (guard) { try { guard.close() } catch { /* nothing held */ } }
        guard = null
      }
    } else if (ref) {
      laneSession = actingSessionAt(dbPath, { sessionId: ref.sessionId, agentId: ref.agentId }, (p) => openHookDb(p, { readonly: true, timeoutMs: STOP_GUARD_TIMEOUT_MS }))
    }
    const lane = ref && laneSession !== null ? { sessionId: laneSession, agentId: ref.agentId } : null

    // The guard read, once, on its own budget (STOP_GUARD_TIMEOUT_MS, by
    // the clock from the open, for every read on the connection): the
    // leg and the registration evidence together, so a locked store
    // costs one guard wait and then the write's, never more (D163's sum).
    // A lookup that cannot read the store in that budget is no evidence: a
    // stop that names no agent type is then the client's side call (D1612).
    let stop: ReturnType<typeof atStopOn> = { leg: null, checkpointSinceStart: false, registered: false, workflowRun: null, reply: null, stopBeforeHandback: null, summariesUpTo: null, earlierSummaries: [], continuing: null, registeredAt: null }
    // D408: the subagent's calls Codex reported no result for, at its stop.
    if (codex && sessionId && agentId) stageNoResultCalls(dbPath, sessionId, agentId, at)
    // D669: a workflow's subagent whose run its start could not name is
    // placed by the run its stop's transcript path names, where its session
    // launched that run; before the stop is read, so its summary is the
    // run's. Only a path that names a run opens the store for it.
    if (lane && !codex && workflowRunOfTranscriptPath(transcript) !== null) placeAtStopOn(dbPath, lane, transcript!, at)
    // The field check's sign at a stop (field-check.ts stopLosesItsRun): a
    // lane the registry places in an open run stops with a path naming none;
    // read on the guard's connection below, written only where it shows.
    let lostRun: string | null = null
    let keptRun = false
    if (ref && !codex) {
      try {
        if (guardError !== null || guard === null) throw guardError ?? new Error('the store could not be read')
        stop = atStopOn(guard, lane, agentType)
        if (transcript !== null && workflowRunOfTranscriptPath(transcript) === null) lostRun = stopLosesItsRun(guard, { sessionId: lane!.sessionId, agentId: ref.agentId, agentTranscriptPath: transcript })
        // The sign working again, only where a finding of it is held.
        else if (transcript !== null && stopKeepsItsRun(guard, { sessionId: lane!.sessionId, agentId: ref.agentId, agentTranscriptPath: transcript }) !== null) {
          keptRun = guard.prepare('SELECT 1 FROM store_config WHERE key = ?').get(`${FIELD_FINDING_PREFIX}stop-path`) !== undefined
        }
      } catch (err) {
        dbg('hook:subagent-stop', 'registration lookup FAILED — an untyped stop is fenced as the client\'s side call', { error: err instanceof Error ? err.message : String(err) })
      } finally { if (guard) guard.close() }
    }
    if (lostRun !== null && ref) raiseStopPathOn(dbPath, lostRun, input['transcript_path'], at)
    else if (keptRun) clearStopPathOn(dbPath, at)
    // D1612, D1614: the client's own side call. Allow-list, fail closed: a
    // stop that names no agent type is one unless its registration was read
    // and found; a stop typed with one of the client's own fork labels is
    // one whatever the registry holds, and raises the field finding that the
    // client now sends its side calls typed. Codex CLI sends no such stop
    // (its subagents carry a type) and is left as it was.
    const forkLabel = !codex && agentType !== undefined && CLIENT_FORK_LABELS.has(agentType)
    const sideCall = !codex && (forkLabel || (!agentType && !stop.registered))
    if (forkLabel) raiseForkLabelOn(dbPath, agentType!, input['transcript_path'], at)
    // The report, from where the client put it (D492, D493, D371):
    //  - the reply the subagent handed back through its own tool call (a
    //    structured reply, whole, as the script received it; or the
    //    hand-back tool's message), kept from that call's PostToolUse: the
    //    stop event does not carry it, and the remark before it is never
    //    the summary;
    //  - a hand-back call in its transcript, the payload's text then only
    //    its closing words (Claude Code 2.1.271 and later, auto mode);
    //  - the payload's `last_assistant_message`;
    //  - and, for a subagent of no workflow, the transcript's last
    //    assistant text standing in (D371). A workflow subagent's stop
    //    with no reply and no final message leaves no summary (D536: it
    //    stopped leaving none): the last thing it said is not one.
    let report: string | null = stop.reply?.text ?? null
    let reportSrc: 'reply' | 'handback' | 'payload' | 'transcript' | null = report !== null ? 'reply' : null
    // D1620: a side call's report is the payload's own text and nothing
    // else: no reply held on a registration, no hand-back and no last text
    // read from a transcript stand in for one that carried none.
    if (sideCall) { report = null; reportSrc = null }
    if (!report && transcript && !sideCall) {
      report = extractHandbackReport(transcript)
      if (report) reportSrc = 'handback'
    }
    if (!report && typeof input['last_assistant_message'] === 'string' && input['last_assistant_message'].trim() !== '') {
      report = input['last_assistant_message']
      reportSrc = 'payload'
    }
    if (!report && transcript && stop.workflowRun === null && !sideCall) {
      report = extractLastAssistantText(transcript)
      if (report) reportSrc = 'transcript'
    }
    if (reportSrc) dbg('hook:subagent-stop', 'report read', { from: reportSrc, chars: report!.length })
    // A held reply cut to its cap (R8) is marked: on the summary row the
    // door writes, and, for a reply that is not JSON, in the text a staged
    // report carries (a structured reply stays valid JSON there). A report
    // read anywhere else that is over the store's cap is cut below all the
    // same, and named the same way, by the field it came from (G-6).
    const replyCut = reportSrc === 'reply' ? stop.reply!.cut : report !== null && report.length > STORE_SAFETY_CAP
      ? { [reportSrc === 'handback' ? 'message' : reportSrc === 'payload' ? 'last_assistant_message' : 'text']: report.length }
      : null
    // The mark has its room before the prefix is taken: appended after a
    // full-size prefix and cut back to the cap, it was cut off again, and a
    // reader could not tell a report at the cap from one that lost its end.
    // The text carries the mark wherever the reply is not JSON and the row
    // has no field to carry it: an ordinary subagent's report, and any
    // report the door could not write and staged (a workflow lane's, a
    // leg's). The door's summary rows carry it as `reply_cut` beside the
    // text (retireWorkflowLane, retireHooksLeg); a structured reply staged
    // keeps none, staging having no field for it (a gate note).
    const textMark = replyCut !== null && !(reportSrc === 'reply' && stop.reply!.tool === 'StructuredOutput')
    const cutNote = textMark ? `\n${replyCutMark(replyCut!)}` : ''
    const marked = report
      ? `${textMark ? prefixWithin(report, Math.max(0, STORE_SAFETY_CAP - cutNote.length)) : report}${cutNote}`.substring(0, STORE_SAFETY_CAP)
      : null
    const content = report ? (stop.workflowRun === null ? marked : report.substring(0, STORE_SAFETY_CAP)) : null
    // D690: a workflow subagent that replied through its own call wrote
    // remarks before the reply only in its transcript: read there now, as
    // extra detail (a regular file within its cap, never followed or
    // waited on, subagent-endings.ts readClientFile), unknown where it
    // cannot be read.
    const remarks = stop.workflowRun !== null && (reportSrc === 'reply' || reportSrc === 'handback')
      ? (transcript !== null ? remarksBeforeReply(transcript, typeof input['transcript_path'] === 'string' && input['transcript_path'] !== '' ? input['transcript_path'] : null) : null)
      : undefined
    let legStopped = false
    if (ref && stop.leg && !sideCall) {
      let db: DatabaseType | null = null
      try { db = openHookDb(dbPath) } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        dbg('hook:subagent-stop', 'store open FAILED — recorded as a capture gap', { error })
        recordHookGap(dbPath, { hook: 'subagent-stop', sessionId: ref.sessionId, agentId: ref.agentId, agentType: agentType ?? null, at, error, lost: STOP_LOST.open, text: content })
        return
      }
      try {
        legStopped = await legStop(db, dbPath, { ...ref, ...(stop.leg.sessionId !== ref.sessionId ? { laneSessionId: stop.leg.sessionId } : {}) }, stop.leg, stop.checkpointSinceStart, { input, content, at, agentType, replyCut })
      } finally {
        db.close()
      }
    }
    if (legStopped) return

    // D487: a workflow subagent's report is the summary row of its lane,
    // in the store when its stop's hook returns (D654), written by the
    // hooks door with its own writer and its run. A store the door may not
    // write takes the report staged, as below, and the drain stamps it the
    // same way from the registration.
    if (ref && !stop.leg && stop.workflowRun !== null) {
      if (!sideCall && await workflowLaneStop(dbPath, { ...ref, ...(lane!.sessionId !== ref.sessionId ? { laneSessionId: lane!.sessionId } : {}) }, content, at, { replyCut, ...(remarks !== undefined ? { remarks } : {}) })) return
    }

    // A subagent exactly as today (D305), one whose start was dropped
    // (D334), a leg the hook may not write as the journal, or the client's
    // own side call (D1612): its report staged, its registration, if any,
    // retired (a leg's as finished).
    // D1360: the stop after a hand-back the subagent made after its own
    // earlier stop (Claude Code 2.1.332 sends a subagent that stopped without
    // handing back its report back to do so): the hand-back staged above is
    // its summary, the earlier stop's summary row becomes a row of its
    // history, and it ends here, once, in its one registration. D1765: a
    // briefed leg so sent back, whose first stop retired it, takes this path
    // too (atStopOn: never the door's retire again): its first stop's row
    // becomes its history and the hand-back its summary, the drain stamping
    // its run from its registration, and it keeps the end its first stop
    // gave it (W9).
    const afterHandback = lane && stop.workflowRun === null && stop.stopBeforeHandback !== null && reportSrc === 'reply' ? stop.stopBeforeHandback : null
    // D1362: the hand-back said what its first stop said, as the store
    // identifies a text (the drain's lane dedup would fold a second summary
    // of it into the first, leaving the lane none once that row is made
    // history): the first stop's row stays the summary and nothing is staged.
    const keepSummary = afterHandback !== null && content !== null
      && stop.earlierSummaries.some((t) => contentFingerprint(t) === contentFingerprint(marked ?? content))
    const andRetire = lane
      ? afterHandback !== null
        ? (w: DatabaseType) => {
          const made = endAfterHandback(w, lane, { earlierStop: afterHandback, ...(stop.summariesUpTo !== null ? { summariesUpTo: stop.summariesUpTo } : {}), at, keepSummary, sessions: [ref!.sessionId, lane.sessionId, stop.registeredAt ?? lane.sessionId, ...(stop.continuing ?? sessionsContinuing(w as never, stop.registeredAt ?? lane.sessionId))] })
          dbg('hook:subagent-stop', 'ended at the stop after its hand-back; its earlier stop\'s summary is its history', { agentId: lane.agentId, made })
        }
        : (w: DatabaseType) => retire(w, lane.sessionId, lane.agentId, at)
      : undefined
    let retired = false
    if (content && !keepSummary) {
      dbg('hook:subagent-stop', sideCall ? 'the client\'s own side call — fenced' : 'a subagent\'s report', { agentId: agentId ?? null })
      writeStaging(dbPath, {
        sessionId: sessionId ?? null,
        role: 'assistant',
        content: marked ?? content,
        timestamp: at,
        priority: 1,
        indexLen: Math.min(activeIndexCap('assistant'), (marked ?? content).length),
        ...(agentId ? { agentId } : {}),
        ...(agentType ? { agentType } : {}),
        kind: sideCall ? CLIENT_SIDE_CALL_KIND : SUBAGENT_SUMMARY_KIND,
      }, andRetire ? (w) => { andRetire(w); retired = true } : undefined)
    } else if (keepSummary) {
      dbg('hook:subagent-stop', 'the hand-back says what its first stop said — that row stays its summary, nothing staged')
    } else {
      dbg('hook:subagent-stop', 'no report in the payload or the transcript — nothing to capture')
    }
    // With no report there was no staging write to retire on; a staging
    // write that failed recorded its gap, and its retirement waits for the
    // session's next start (one budget per stop, never a second).
    // That retire is the stop's only write, its own row (never bookkeeping),
    // and its failure goes to recordHookGap, which tells the three cases
    // apart: refused by an outage before anything landed, no gap and the
    // whole stop waits beside the store (admitted); replayed, the replay's
    // failure (D912); else a gap says the stop was not recorded.
    if (andRetire && !retired && (!content || keepSummary)) {
      let w: DatabaseType | null = null
      try { w = openHookDb(dbPath); andRetire(w) } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        dbg('hook:subagent-stop', 'retire FAILED', { error: msg })
        recordHookGap(dbPath, { hook: 'subagent-stop', sessionId: ref!.sessionId, agentId: lane!.agentId, agentType: agentType ?? null, at, error: msg, lost: STOP_LOST.retireOnly })
      } finally { if (w) w.close() }
    }
  } catch (error) {
    // D912: a replayed stop's failure is its replay's (rolled back whole, an
    // attempt spent); a live hook's is logged and its exit code stays 0.
    if (replaying() !== null) throw error
    if (error instanceof Error) console.error(`[treecontext-hook] subagent-stop error: ${error.message}`)
  }
}

/** A workflow subagent's stop through the hooks door (FlatStore
 *  retireWorkflowLane); false when the door could not write it, so the
 *  report is staged as any subagent's. */
async function workflowLaneStop(dbPath: string, ref: LaneRef, content: string | null, at: number, extra: { replyCut: Record<string, number> | null; remarks?: string[] | null }): Promise<boolean> {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath)
    const opened = await hookStoreOn(db, dbPath, ref.sessionId, HOOK_STARTED_AT)
    if (!opened || 'refused' in opened) {
      dbg('hook:subagent-stop', 'workflow lane stop not written by the door — the report is staged', { why: opened && 'refused' in opened ? opened.refused : 'no legs' })
      return false
    }
    try {
      const r = opened.store.retireWorkflowLane(ref, { report: content, at, replyCut: extra.replyCut, ...(extra.remarks !== undefined ? { remarks: extra.remarks } : {}) })
      dbg('hook:subagent-stop', 'workflow lane stopped', { summary: r?.summaryId ?? null })
      return r !== null
    } finally {
      await opened.store.close()
    }
  } catch (err) {
    // Refused by an outage before anything of the stop landed (admission.ts):
    // the whole stop waits beside the store; nothing is staged in its place.
    if (refusedAtAdmission(err instanceof Error ? err.message : String(err))) return true
    // D912: replayed, the lane's stop is the replay's; never staged as a
    // plain subagent's report in its place.
    if (replaying() !== null) throw err
    dbg('hook:subagent-stop', 'workflow lane stop FAILED — the report is staged', { error: err instanceof Error ? err.message : String(err) })
    return false
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/**
 * A leg's stop at the hooks door, on the hook's one connection. Returns
 * true when the stop was handled here (sent back, retired with its return,
 * or recorded as a gap), false when it falls to the plain path: a leg with
 * no run of its own (an ambiguous key across runs), or a store the hook
 * may not write as the journal (its schema skew recorded as a gap when a
 * send-back was owed).
 */
async function legStop(
  db: DatabaseType, dbPath: string, ref: LaneRef, legAtStart: LegRegistration, checkpointSinceStart: boolean,
  o: { input: Record<string, unknown>; content: string | null; at: number; agentType: string | undefined; replyCut?: Record<string, number> | null },
): Promise<boolean> {
  // D904: the leg's registry acts read its row at its present owner (a
  // late stop under the original's id); its journal rows (the turn kept at
  // a send-back, the return) keep the stop's own session.
  const lane: LegRef = { sessionId: ref.laneSessionId ?? ref.sessionId, agentId: ref.agentId }
  let leg = legAtStart
  // What failed, each named once in the one gap row this stop leaves.
  const lost: Array<keyof typeof STOP_LOST> = []
  const errors: string[] = []
  const gap = (): void => {
    recordHookGap(dbPath, {
      hook: 'subagent-stop', sessionId: ref.sessionId, agentId: ref.agentId, agentType: o.agentType ?? null, at: o.at,
      error: errors.join('; '), lost: lost.map((k) => STOP_LOST[k]).join(' '), text: o.content,
    })
  }
  let store: FlatStore | null = null
  let stage: keyof typeof STOP_LOST = 'retire'
  // A store that refuses writes is asked of the filesystem first (D163):
  // the send-back it would have owed is named before anything is tried.
  const refusedAtStop = storeRefusesWrites(dbPath)
  if (refusedAtStop !== null && owesSendBack(leg, checkpointSinceStart) && o.input['stop_hook_active'] !== true) {
    lost.push('sendBack')
    errors.push(refusedAtStop)
  }
  try {
    const opened = await hookStoreOn(db, dbPath, ref.sessionId, HOOK_STARTED_AT)
    if (!opened || 'refused' in opened) {
      if (opened && owesSendBack(leg, checkpointSinceStart) && !lost.includes('sendBack')) { lost.push('sendBack'); errors.push(opened.refused) }
      if (lost.length > 0) gap()
      return false
    }
    store = opened.store
    const scope = hookTreeOf(db, opened.namespace)
    // D359: a refusal made while the writer stamp was not exact sits pending
    // until a call's echo names the writer; the leg's own staged echoes
    // (and the session's) are read here as the drain would, so a leg refused
    // at the cap is known to be, and its key is its own, before the ask.
    // The stop's bookkeeping (admission.ts): a refusal moved, a key settled
    // and the run it names opened each find their effect there when the stop
    // is replayed, and do nothing again; an outage refusing the send-back or
    // the return after them keeps the whole stop.
    const door = store
    bookkeeping(() => {
      // The stop's own session and every session the leg's lane runs
      // through across a /clear: a refusal pending on its registration in
      // the earlier session, met by an echo staged under the later one.
      const capMoved = resolveStagedCapRefusals(db, [...new Set([ref.sessionId, ...sessionsContinuing(db as never, lane.sessionId)])])
      if (settleFromStagedEchoes(db, lane) > 0 || capMoved > 0) {
        leg = legOf(db, lane) ?? leg
        // D302: a settle that named the run opens it, as a registration does.
        door.openRunOfLeg(lane)
      }
    })
    const owed = owesSendBack(leg, checkpointSinceStart) && o.input['stop_hook_active'] !== true
    const refusal = owed ? storeRefusesWrites(dbPath) : null
    const replay = replaying()
    if (owed && replay !== null) {
      // A stop replayed after the upgrade or an outage: the subagent has
      // stopped, and the moment to send it back has passed. Retired with its
      // return; the send-back not made is the replay's own gap (replayGap),
      // never a failure of the replay (recordHookGap's D912 path rolls the
      // replay back).
      if (!lost.includes('sendBack')) {
        replayGap({ hook: 'subagent-stop', sessionId: ref.sessionId, agentId: ref.agentId, agentType: o.agentType ?? null, lost: STOP_LOST.sendBack, text: o.content })
      }
    } else if (owed && refusal !== null) {
      if (!lost.includes('sendBack')) { lost.push('sendBack'); errors.push(refusal) }
    } else if (owed) {
      stage = 'sendBack'
      const message = await sendBack(store, db, lane, leg, o.at, scope)
      if (message !== null) {
        // What the subagent said at this stop is captured as its turn,
        // not as its return: it is not done.
        if (o.content) {
          // Behind the door's writes, opened while `db` is open: what is
          // left of its deadline, never a fresh budget (openWriteDeadline).
          writeStaging(dbPath, {
            sessionId: ref.sessionId, role: 'assistant', content: o.content, timestamp: o.at, priority: 1,
            indexLen: Math.min(activeIndexCap('assistant'), o.content.length), agentId: ref.agentId, ...(o.agentType ? { agentType: o.agentType } : {}),
          })
        }
        dbg('hook:subagent-stop', 'sent back once for the missing checkpoint', { run: leg.run, key: leg.key })
        process.stdout.write(blockOutput(message))
        return true
      }
    }
    if (leg.run === null) {
      if (lost.length > 0) gap()
      return false
    }
    stage = 'retire'
    const r = store.retireHooksLeg(ref, { report: o.content, at: o.at, replyCut: o.replyCut ?? null })
    dbg('hook:subagent-stop', 'leg retired with its return', { summary: r.summaryId })
    if (lost.length > 0) gap()
    return true
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    dbg('hook:subagent-stop', 'leg stop write FAILED — recorded as a capture gap', { error, stage })
    if (!lost.includes(stage)) lost.push(stage)
    if (!errors.includes(error)) errors.push(error)
    gap()
    return true
  } finally {
    if (store) await store.close()
  }
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) void main()
