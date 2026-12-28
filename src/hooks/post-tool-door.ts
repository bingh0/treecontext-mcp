/**
 * What the hooks door does with a tool call (#65: split from
 * post-tool-use.ts, which loads this module only for a call the door acts
 * on, door-tools.ts toolCallNeedsDoor): a workflow's launch and its field
 * check, a subagent's held reply, a worker's starting call, the Agent tool's
 * subagent named, settled and pointed to. What it does is as before; only
 * when its graph is loaded changed.
 */
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { payloadWriter, openHookDb, STOP_GUARD_TIMEOUT_MS, HOOK_STARTED_AT, hookDeadlineLeft } from './shared.js'
import { hookStoreOn } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { workflowLaunchOf, unwaitAgentToolSubagent, type WorkflowLaunch } from '../workflow-runs.js'
import { checkLaunch } from '../field-check.js'
import { replyOfCall, recordReply, settleSubagent, NOTICED_BY_AGENT_RETURN } from '../subagent-endings.js'
import { legOf, hasLegColumns, legWriterOf } from '../persistence/leg-registry.js'
import { returnPointerLine } from '../first-moment.js'
import { printedId, printedName, PRINTED_NAME_CHARS } from '../packet-limit.js'
import { SUBAGENT_SUMMARY_KIND } from '../run-kinds.js'
import { dbg } from '../debug.js'
import { actingSessionOf } from './fork-acting.js'
import { noteRehomed } from '../fork-move.js'
import { laneSpanWithMoved, mergeLaneSpan, plainSpan, takenBackCutSql, spanBeforeJson } from '../fork-owner.js'
import { registrationSessionOf, stoppedRegistrationAlongChain } from '../persistence/session-registry.js'
import { replaying, replayGap } from './replay-context.js'
import { isCodexHook } from './hook-client.js'
import { admitsByWrite, OUTAGE_RE } from './door-wait.js'
import { startingCallOf, noteStartingCall } from '../worker-starts.js'
import { agentReturned, agentToolNamed, DROPPED_LAUNCH_LOST } from './post-tool-use.js'

/**
 * D284, D285, D330: the one line the main agent receives beside the Agent
 * tool's result when the subagent it spawned was a leg: its return, the
 * summary row in its lane, with the leg's writer, run and key, or a line
 * saying it left none. The tool's result itself, the subagent's own final
 * message, is the platform's and is not touched; this line rides as the
 * PostToolUse hook's added context, which Claude Code places next to the
 * tool result. The subagent is named by the result's `agentId` (Claude
 * Code's hooks reference: a foreground Agent call's tool_response carries
 * `agentId` and `content`). A subagent with no leg facts gets no line
 * (D305: exactly as today). Read-only, on the guard budget.
 */
export function legPointerFor(dbPath: string, eventOrOwnerSession: string, agentId: string, opts?: { resolveOwner?: boolean }): string | null {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { readonly: true, timeoutMs: STOP_GUARD_TIMEOUT_MS })
    if (!hasLegColumns(db)) return null
    // The lane's present owner (D904), read on this same connection where
    // the caller passes the event's session: one wait under a lock, never
    // an owner read on a connection of its own stacked before this one. An
    // owner read that fails moves nothing: the event's own session.
    let sessionId = eventOrOwnerSession
    if (opts?.resolveOwner) {
      try { sessionId = actingSessionOf(db as never, dbPath, { sessionId: eventOrOwnerSession, agentId }) } catch { /* the event's own session */ }
    }
    // D987: the leg is the subagent's registration the store holds for this
    // session (its own, or the one a /clear carried to it, C F-11); its
    // summary sits under the event's session or under that registration's.
    let reg = registrationSessionOf(db as never, sessionId, agentId)
    let leg = legOf(db, { sessionId: reg, agentId })
    // D1765: a leg that stopped before a /clear and was sent back to hand
    // back its report after it: its report comes under the new session's
    // id, its registration the stopped one along the /clear chain. Read
    // only where no registration of the agent id was found.
    if (!leg) {
      const stopped = stoppedRegistrationAlongChain(db as never, sessionId, agentId)
      if (stopped !== null) { reg = stopped; leg = legOf(db, { sessionId: reg, agentId }) }
    }
    if (!leg || leg.kind !== 'subagent' || (leg.run === null && leg.keyCandidates.length === 0)) return null
    // D1765 (D1363's branch, extended): a leg its own first stop retired
    // that holds the hand-back it made after that stop has its summary
    // written at its next stop, the hand-back's words, and the row its first
    // stop wrote becomes its history then: the line names no row. Read only
    // for a leg so retired.
    if (leg.ended === 'retired' && leg.noticedAt === null && sentBackHolding(db, { sessionId: reg, agentId })) return heldReplyLine(leg, agentId, 'sent back')
    // D904: a leg a fork's link moved keeps a late stop's return row under
    // the session the stop came in.
    // D1141: a /branch's session that held it before it was taken back,
    // its rows before the take-back only.
    const span = mergeLaneSpan(plainSpan([sessionId]), laneSpanWithMoved(db as never, reg, agentId))
    const row = db.prepare(
      `SELECT node_id, metadata_json FROM nodes WHERE session_key IN (${span.sessions.map(() => '?').join(', ')}) AND json_extract(metadata_json, '$._writer_agent_id') = ?
          AND json_extract(metadata_json, '$.kind') = ? AND ${takenBackCutSql()} ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...span.sessions, agentId, SUBAGENT_SUMMARY_KIND, spanBeforeJson(span)) as { node_id: string; metadata_json: string } | undefined
    if (!row) return noSummaryYetLine(db, { sessionId: reg, agentId }, leg)
    const m = JSON.parse(row.metadata_json) as Record<string, unknown>
    return returnPointerLine({
      role: leg.role, writer: typeof m['_writer'] === 'string' ? m['_writer'] : legWriterOf(leg),
      run: typeof m['run'] === 'string' ? m['run'] : null, key: typeof m['key'] === 'string' ? m['key'] : null, summaryId: row.node_id,
    })
  } catch {
    return null
  } finally { if (db) db.close() }
}

/**
 * D1363: the line for a leg whose summary row is not in the store when its
 * return reaches the main agent, saying which of three it is, from its
 * registration (read only on this branch):
 *  - it handed back its report and has not stopped yet (Claude Code 2.1.332
 *    hands the main agent the `<agent-message>` before the subagent's own
 *    stop as often as after it: r-legs, the builder, 67 before 69): its
 *    summary row, the words it handed back, is not written yet and is
 *    written at its stop, under the writer, run and key named here;
 *  - it has not stopped and handed nothing back: no summary row yet;
 *  - it stopped or was settled: it left no summary row, its key lookup
 *    saying how it ended.
 * Never a row id it does not have, and never "ended" for a leg still going.
 */
function noSummaryYetLine(db: DatabaseType, ref: { sessionId: string; agentId: string }, leg: NonNullable<ReturnType<typeof legOf>>): string {
  const { who, at } = legWords(leg, ref.agentId)
  let state: { stopped_at: number | null; ended: string | null; held: number } | undefined
  try {
    state = db.prepare('SELECT stopped_at, ended, reply IS NOT NULL AS held FROM session_registry WHERE session_id = ? AND agent_id = ?')
      .get(ref.sessionId, ref.agentId) as typeof state
  } catch { /* a registry with no reply column: read as stopped, the line of before */ }
  if (state !== undefined && state.stopped_at === null && state.ended === null) {
    return state.held === 1
      ? heldReplyLine(leg, ref.agentId, 'before its stop')
      : `treecontext: ${who} has not stopped yet and its summary row is not written yet (${at}).`
  }
  return `treecontext: ${who} left no summary row in the store; its key lookup says how it ended.`
}

/** How the line names a leg, and where its summary row is written. */
function legWords(leg: NonNullable<ReturnType<typeof legOf>>, agentId: string): { who: string; at: string } {
  const name = (text: string): string => printedName(text, PRINTED_NAME_CHARS)
  return {
    who: `the ${name(leg.role ?? 'unnamed')} leg${leg.run ? ` of the run "${name(leg.run)}"` : ''} (agent ${printedId(agentId)})`,
    at: `writer "${name(legWriterOf(leg))}"${leg.run ? `, run "${name(leg.run)}"` : ''}${leg.key ? `, key "${name(leg.key)}"` : ''}`,
  }
}

/** D1363, D1765: the line for a leg that handed back this report and has not
 *  stopped since: before its one stop (D1363), or after a first stop that
 *  retired it, the client having sent it back to hand back (D1765). Its
 *  summary row, these words, is written at its stop; no row is named. */
function heldReplyLine(leg: NonNullable<ReturnType<typeof legOf>>, agentId: string, when: 'before its stop' | 'sent back'): string {
  const { who, at } = legWords(leg, agentId)
  return when === 'before its stop'
    ? `treecontext: ${who} handed back this report before its own stop: its summary row, these words, is not written yet; it is written at its stop (${at}); fetch it then with treecontext_export.`
    : `treecontext: ${who} handed back this report after its first stop and has not stopped again: its summary row, these words, is not written yet; it is written at its stop (${at}); fetch it then with treecontext_export.`
}

/** D1765: whether a leg its own first stop retired holds a hand-back it made
 *  after that stop (recordReply's leg clause), one statement. */
function sentBackHolding(db: DatabaseType, ref: { sessionId: string; agentId: string }): boolean {
  try {
    const r = db.prepare('SELECT reply_at, stopped_at FROM session_registry WHERE session_id = ? AND agent_id = ? AND reply IS NOT NULL')
      .get(ref.sessionId, ref.agentId) as { reply_at: number | null; stopped_at: number | null } | undefined
    return r !== undefined && r.reply_at !== null && r.stopped_at !== null && r.reply_at >= r.stopped_at
  } catch { return false }
}

/** The door's part of one tool call (post-tool-use.ts handlePostToolUse),
 *  after its row is staged (or, replayed, staged already). */
export async function toolCallAtDoor(c: {
  input: Record<string, unknown>; failed: boolean; sessionId: unknown; toolName: string; toolInput: unknown; toolOutput: unknown
  dbPath: string; toolUseId: string | undefined; at: number
}): Promise<void> {
  const { input, failed, dbPath, toolUseId, at } = c
  const session_id = c.sessionId
  const tool_name = c.toolName
  const tool_input = c.toolInput
  const tool_output = c.toolOutput

  // D487, D517: a workflow's launch opens its run, by the agent that
  // launched it, at the launch's moment, through the hooks door.
  const launch = failed ? null : workflowLaunchOf(tool_name, tool_output)
  // D570, D656: the field check's signs at a launch (a result with no run
  // id; a script naming no agent type), at the launch's own moment.
  if (!failed && tool_name === 'Workflow' && typeof session_id === 'string' && session_id !== '') {
    noteOnRegistry(dbPath, (db) => { checkLaunch(db, { toolName: tool_name, response: tool_output, toolInput: tool_input, transcriptPath: input['transcript_path'], at, run: launch?.run ?? null }); return true }, 'the field check of a launch', null)
  }
  // The one wait of the hook: nothing below applies to the Workflow tool's
  // own call (a reply, the Agent tool's result), so the hook ends with it.
  if (launch !== null && typeof session_id === 'string' && session_id !== '') {
    return openWorkflowRunAt(dbPath, session_id, launch, input, toolUseId ?? null, at)
  }

  // D492, D493: a subagent's reply to its caller through its own tool
  // call (a structured reply, the hand-back tool) is kept on its
  // registration, the evidence its stop's summary is read from: the stop
  // event does not carry it.
  const { agentId: callerAgent, agentType: callerType } = payloadWriter(input)
  // What a registry note that fails loses is a gap of this event (R-3).
  const gapOf = (lost: string): NoteGap => ({ sessionId: typeof session_id === 'string' ? session_id : null, agentId: callerAgent ?? null, agentType: callerType ?? null, at, lost })
  const reply = failed || isCodexHook() ? null : replyOfCall(tool_name, tool_input)
  if (reply !== null && callerAgent && typeof session_id === 'string' && session_id !== '') {
    noteOnRegistry(dbPath, (db) => recordReply(db, { sessionId: actingSessionOf(db, dbPath, { sessionId: session_id, agentId: callerAgent }), agentId: callerAgent }, reply, at), 'reply held',
      gapOf(`The reply it gave through its ${tool_name} call was not kept on its registration, so its stop has no reply to write as its summary; the call's own row holds it.`))
  }

  // D507, D530: a Bash call whose command runs `treecontext run`, made by a
  // subagent or by a worker's own client, is a worker's starting call: it
  // is noted on its starter's registration and the worker it started is
  // tied to it where the evidence allows (worker-starts.ts). Only such a
  // call costs a registry write; nothing here can fail the worker's start,
  // which has already happened.
  const starting = typeof session_id === 'string' && session_id !== ''
    ? startingCallOf({ toolName: tool_name, toolInput: tool_input, response: tool_output, callId: toolUseId ?? null, at, durationMs: input['duration_ms'], failed: failed || input['is_interrupt'] === true })
    : null
  if (starting !== null) {
    noteOnRegistry(dbPath, (db) => noteStartingCall(db, { sessionId: callerAgent ? actingSessionOf(db, dbPath, { sessionId: session_id as string, agentId: callerAgent }) : session_id as string, agentId: callerAgent ?? null, call: starting }), 'a worker\'s starting call noted',
      gapOf(`Its ${tool_name} call that started a headless worker was not noted on its registration, so the worker is not tied to the call that started it.`))
  }

  // D669: the Agent tool's result names the subagent it ran (its return,
  // or its background launch): that subagent is the Agent tool's, no
  // workflow's, and a lane that waited for its run is a plain one again.
  const named = failed || isCodexHook() ? null : agentToolNamed(tool_name, tool_output)
  if (named && typeof session_id === 'string' && session_id !== '') {
    noteOnRegistry(dbPath, (db) => unwaitAgentToolSubagent(db, actingSessionOf(db, dbPath, { sessionId: session_id, agentId: named }), named, at), 'agent-tool subagent is no workflow\'s',
      gapOf(`The subagent ${named} the Agent tool's result names was not marked as the Agent tool's, so it may still read as waiting for a workflow's run.`))
  }

  // D330: the pointer to a leg's return rides on the Agent tool's result.
  const spawned = failed ? null : agentReturned(tool_name, tool_output)
  // D547: the Agent tool returned, so the subagent it ran in the
  // foreground is over; one still live sent no stop event (a turn limit,
  // a stop the client did not report): settled now, by this event.
  if (spawned && typeof session_id === 'string' && session_id !== '' && !isCodexHook()) {
    noteOnRegistry(dbPath, (db) => settleSubagent(db, { sessionId: actingSessionOf(db, dbPath, { sessionId: session_id, agentId: spawned }), agentId: spawned }, { at, by: NOTICED_BY_AGENT_RETURN }), 'agent-tool subagent settled at its return',
      gapOf(`The subagent ${spawned} the Agent tool ran was not settled at its return, so it reads as live until its session next starts.`))
  }
  if (spawned && typeof session_id === 'string') {
    const line = legPointerFor(dbPath, session_id, spawned, { resolveOwner: true })
    if (line && replaying() !== null) {
      // The moment to add a line beside the tool's result has passed.
      replayGap({
        hook: 'post-tool-use', sessionId: session_id, lost: `The line pointing the main agent to the summary of the leg it ran (agent ${spawned}) was not added beside the Agent tool's result.`,
      })
    } else if (line) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: line } }) + '\n')
    }
  }
}

/** What a registry note that could not be written loses, for its gap row. */
interface NoteGap { sessionId: string | null; agentId: string | null; agentType: string | null; at: number; lost: string }

/** One registry write of a subagent's ending evidence, on its own short
 *  connection and what is left of the hook's budget (the call's row's
 *  connection is closed by now, so a fresh 7 s would stack, R-3). A store
 *  that cannot take it after the call's own row landed loses this evidence:
 *  a capture-gap row says what (D564, D314; the coordinator's decision under
 *  D878 on R-3), never only the debug log. A field check's sighting (`gap`
 *  null) is a diagnostic of the client, its loss said in the debug log.
 *  Replayed, a note that fails is the replay's (D912 names "a registry
 *  note"): rolled back whole, an attempt spent. */
function noteOnRegistry(dbPath: string, write: (db: DatabaseType) => boolean, what: string, gap: NoteGap | null): void {
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    const done = write(db)
    dbg('hook:post-tool', done ? what : `${what}: nothing to change`)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    dbg('hook:post-tool', `${what} FAILED`, { error })
    // A gap live; replayed, recordHookGap makes it the replay's failure (D912).
    if (gap !== null) recordHookGap(dbPath, { hook: 'post-tool-use', ...gap, error })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/**
 * Open a workflow's run at its launch (workflow-runs.ts), through the hooks
 * door on the hook's own budget; the launch's own tool row is staged by
 * then. A launch the store refuses with an outage's refusal (OUTAGE_RE: a
 * lock met at the moment of this second write, its first one landed) waits
 * beside the store for the drain to open its run, and its session's later
 * events wait behind it, so its subagents meet their launch (D1934). Any
 * other refusal (another schema, a write that fails for itself) leaves it to
 * the gap ledger, never silently away (D314).
 */
async function openWorkflowRunAt(dbPath: string, sessionId: string, launch: WorkflowLaunch, input: Record<string, unknown>, callId: string | null, at: number): Promise<void> {
  const { agentId, agentType } = payloadWriter(input)
  let db: DatabaseType | null = null
  // Once the launch is in the store a replay would find it and do nothing.
  let landed = false
  try {
    // What is left of the hook's budget: the call's row and the field
    // check's note were written on connections closed by now (R-3).
    db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) })
    const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
    if (!opened || 'refused' in opened) {
      const why = opened && 'refused' in opened ? opened.refused : 'the store carries no registry for legs and runs'
      dbg('hook:post-tool', 'workflow run not opened — recorded as a capture gap', { run: launch.run, why })
      recordHookGap(dbPath, { hook: 'post-tool-use', sessionId, agentId: agentId ?? null, agentType: agentType ?? null, at, error: why, lost: DROPPED_LAUNCH_LOST })
      return
    }
    try {
      const sessionTranscript = typeof input['transcript_path'] === 'string' && input['transcript_path'] !== '' ? input['transcript_path'] : null
      const r = opened.store.openWorkflowRun({ sessionId, launch, at, agentId: agentId ?? null, agentType: agentType ?? null, launchCallId: callId, sessionTranscript })
      landed = true
      dbg('hook:post-tool', 'workflow run opened', { run: launch.run, opened: r.opened, joined: r.joined })
      // D904: a launch of the original made before the fork started and
      // landing after the move (a held one, replayed) is the fork's: its
      // launch row goes there and the link's moved set names it; the run's
      // open row keeps the session the client sent.
      if (r.launched && launch.taskId !== null) {
        const owner = actingSessionOf(db, dbPath, { sessionId, taskId: launch.taskId, start: true })
        if (owner !== sessionId) noteRehomed(db, owner, sessionId, { task: launch.taskId })
      }
    } finally {
      await opened.store.close()
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    if (!landed && admitsByWrite() && OUTAGE_RE.test(error)) {
      const kept = (await import('./door-hold.js')).holdAtOutage(dbPath, input, { hook: 'post-tool-use', shape: 'door', at, refusal: error })
      dbg('hook:post-tool', 'workflow run open refused by an outage — the launch waits beside the store', { run: launch.run, error, kept })
      return
    }
    dbg('hook:post-tool', 'workflow run open FAILED — recorded as a capture gap', { run: launch.run, error })
    recordHookGap(dbPath, { hook: 'post-tool-use', sessionId, agentId: agentId ?? null, agentType: agentType ?? null, at, error, lost: DROPPED_LAUNCH_LOST })
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}
