import { basename, dirname } from 'node:path'
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { isBusyError } from '../persistence/node-sqlite.js'
import { parseHookInput, resolveDbPath, normalizeSource, buildRehydrationPayload, SOURCE_BUDGETS, openHookDb, isDirectInvocation, HOOK_STARTED_AT, hookDeadlineLeft, payloadWriter } from './shared.js'
import { packetRecordLine } from '../record-guidance.js'
import { dbg } from '../debug.js'
import { writeSessionBeacon } from '../session-beacon.js'
import { readSessionBeacon } from '../session-beacon.js'
import { hookNowSec, buildClearPacket, localDateOf, markNudged, sessionChain, selfThread, CHAPTER_HOWTO, SESSION_LINK_PREFIX } from '../checkpoints.js'
import { hasRegistry, registerSelf, retireAllSubagents, registryChainOf, registryHasColumn, selfOf, type GitSelf, type RegistryRow } from '../persistence/session-registry.js'
import { retirePhantoms, NOTICED_BY_SESSION_START } from '../persistence/leg-registry.js'
import { gitSelfOf, clientKeepsSessionIn, sameCheckout, checkoutStands } from './git-self.js'
import { hookStoreOn, hookTreeOf, hookNamespaceOf } from './hook-store.js'
import { briefsForPacket, liveBriefLinesWithin, type PacketBriefs } from '../brief-policy.js'
import { recordHookGap } from './gap-ledger.js'
import { ticketTextIn, readTicket, trustedWorkerLane } from '../ticket.js'
import { hasLegColumns, legOf, linkClientSession, workerOfSession, recordWorkerProcess, WORKER_AGENT_ID, LINKED_BY_SESSION_START, type LegRegistration } from '../persistence/leg-registry.js'
import { hostProbe, processReadings, sameProcessStart } from '../persistence/process-probe.js'
import { composeFirstMessage, fitHookCap, invalidInstructionsMessage, firstMomentFactsOf } from '../first-moment.js'
import { isCodexHook, hookClientFrom, CLAUDE_CODE_CLIENT } from './hook-client.js'
import { doorWaitOf, outageWaitOf, admitsByWrite, type DoorWait } from './door-wait.js'
import { waitAtDoor, waitingLine, holdAtOutage } from './door-hold.js'
import { admitByWrite, refusedAtAdmission, takeAdmissionRefusal, OUTAGE_RE } from './admission.js'
import { HOOK_BUSY_SLICE_MS } from './hook-deadline.js'
import { SCHEMA_HEAD as maxSupportedVersion } from '../persistence/schema-head.js'
import { hasHeldEvents, takeReplayReport, doorReplayLine, sessionsWaiting, markSessionOutage, readPendingLines, heldEventOfLine } from '../persistence/held-events.js'
import { recordSessionProcess, noticeGoneSessions, markStartedAgain, processIdentityOf, recordableClientProcess, recordClearLink, clearAwaitsLink, isRestartStart } from '../session-ends.js'
import { linkForkAtStart, originFromTranscript, forkStartLine, originChapterAsOfFork, copyChapterPointerLine, forkLinkOf as forkLinkOfStart, type ForkLink } from '../forks.js'
import { markForkPending, forgetForkMarkers, forgetAwaitsPrompt, markForkTell, markAwaitsPrompt } from './fork-event.js'
import { inImmediate } from '../session-ends.js'
import { walksFork, movedNow, forksOf as forksOfStart } from '../persistence/fork-links.js'
import { clearPacketHistoryOf } from '../fork-history-read.js'
import { unlinkForkFoundClear } from '../fork-move.js'
import { takeNewFindings, findingPacketLine } from '../field-check.js'
import { takeOtherHooksLine } from '../other-hooks.js'
import { placedLaneOf } from '../persistence/lane-scope.js'
import { packetRoom, printedName, PRINTED_NAME_CHARS } from '../packet-limit.js'
import { openRunsOf, composeRunsSection, takeStoppedRunLines, lateRunLines } from '../packet-runs.js'
import { placeAtPacket, WORKFLOW_SUBAGENT_TYPE } from '../workflow-runs.js'
import { lateRunTold } from '../persistence/outage.js'
import { nameRunRowsOfSession, savepointHandle, takeRunByPassReport, takeRunByPassReportOf, keepRunByPassReportFor, runByPassLine } from '../persistence/run-by-names.js'

/** The packet when the session before this clear cannot be identified. */
export const UNKNOWN_PREDECESSOR =
  'treecontext could not tell which session this clear continues: no session beacon named the session before it, '
  + 'so this packet cannot show your chapter summary, bookmark or recent turns. Search the journal for them '
  + '(treecontext_query "chapter summary" or status for the live pointers) rather than assuming none exist.\n'
  + CHAPTER_HOWTO

/** D1881: what a default workflow subagent is told once its conversation was
 *  compacted: the line of its start (D593, subagent-start.ts) went with the
 *  text the client summarized, and its instructions may still ask it for the
 *  orientation routine. */
export const WORKFLOW_SUBAGENT_COMPACTED_LINE =
  'treecontext: you are a workflow subagent whose conversation was just compacted. You need not run the Session Start routine '
  + '(treecontext_status, an export of each resume pointer, a query); go on from the summary above.'

/** D1881: whether a SessionStart is a subagent's, not its session's. Claude
 *  Code (from 2.1.323) fires one when it has compacted a subagent's
 *  conversation: `source` compact, the session's own id, and the subagent's
 *  `agent_id` and directory. The session did not start and has not moved, so
 *  the hook, and a replay of such an event, leaves everything of the session
 *  as it is. `agent_type` alone is no sign: a session started with `--agent`
 *  carries it too. */
export function isSubagentsStart(input: Record<string, unknown>): boolean {
  return payloadWriter(input).agentId !== undefined
}

/** The place a registration holds. */
const placeOfRow = (row: RegistryRow, cwd: string): GitSelf =>
  ({ worktree: row.worktree, branch: row.branch, cwd: row.cwd ?? cwd, toplevel: row.toplevel, commonDir: row.commonDir })

/**
 * Register the session's self at a start, live or replayed: where git says
 * the event's directory is (D190). D1884: a compaction is the same session
 * going on, and the directory of its event may be one the agent's shell
 * passed through, or a subagent's (Claude Code below 2.1.323 sends a
 * subagent's compaction as the session's). So a compaction registers another
 * checkout than the one registered only where the folder of the client's
 * transcript says that the client moved the session there itself
 * (clientKeepsSessionIn, with the one move the folder does not say), or where
 * the registered checkout is gone (checkoutStands): the client goes on
 * elsewhere when the worktree a session was started in is removed, and leaves
 * the transcript in the old folder. Else the registration stays as it is.
 * Not Codex CLI's: the directory of its event is the session's own ("Working
 * directory for the session", its hooks page), it says a compaction of the
 * root session alone, and its transcript lies in a folder named for a date.
 * A hook in Codex's file that an earlier build wrote names no client and is
 * read here as Claude Code's, so the rule holds its session, until install is
 * run again (doctor names such a block).
 * In the registered checkout the branch and the directory are read anew, as at
 * every start; a session with no registration is registered where the event
 * is, as at every start. Returns the place the registry now holds.
 */
function registerAtStart(db: DatabaseType, sessionId: string, self: GitSelf, at: number, source: string, transcriptPath: unknown): GitSelf {
  if (source === 'compact' && !isCodexHook()) {
    const known = selfOf(db, sessionId)
    if (known !== null && !sameCheckout(known.toplevel, self.toplevel) && checkoutStands(known.toplevel) && !clientKeepsSessionIn(self, transcriptPath)) {
      dbg('hook:session-start', 'a compaction in another checkout than the session\'s — the registration stays', { registered: known.toplevel, event: self.toplevel })
      return placeOfRow(known, self.cwd)
    }
  }
  return { ...self, worktree: registerSelf(db, sessionId, self, at, maxSupportedVersion) }
}

/** The budget for the /clear packet's reads, by the clock from the open,
 *  for the open and every read and write on that connection after it (the
 *  registration, the chain, the packet). The developer's next prompt waits
 *  on this hook, so a store held by another process costs at most this
 *  long, and one slice's overrun, before the packet says what it could not
 *  read (D175) — well inside every platform's hook budget. */
export const CLEAR_READ_TIMEOUT_MS = 1500

function isLocked(err: unknown): boolean {
  return isBusyError(err)
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The context a `claude -p` child opens on when the ticket door that
 *  spawned it already handed it its first message as its prompt (D298:
 *  "the worker's first moment is its prompt"): who it is and where that
 *  first moment is kept, never the first moment a second time (D295's
 *  road not taken: the first moment spent twice). */
export function workerIdentityLine(leg: LegRegistration, firstMomentId: string | null): string {
  const keyed = leg.key !== null ? `, under the key "${leg.key}"` : ''
  return `treecontext: this session is the ${leg.role ?? 'unnamed'} worker${leg.run ? ` of the run "${leg.run}"` : ''}${keyed}, `
    + `in the lane of session ${leg.sessionId}, never this checkout's self. Your first message, your prompt, came from the ticket door`
    + `${firstMomentId ? ` and is kept as the first-moment row ${firstMomentId}` : ''}; no re-orientation packet follows.`
}

/**
 * D295: a session started with a ticket in its environment is a worker,
 * never a self: no beacon, no self registration, no /clear packet. The
 * ticket wins. When the ticket door that spawned this `claude -p` child
 * registered it already (its lane in the environment, honoured only when
 * the ticket matches that registration, ticket.ts trustedWorkerLane), the
 * child's own Claude Code session id is linked to that registration, so
 * the drain lands the child's captured rows in the worker's lane, and the
 * child is told who it is. With no wrapper, the hook is the ticket door:
 * it registers the child in its own session's lane under the parent the
 * ticket names, composes its first moment from the store, writes it as the
 * first row of that lane and injects it, under the client's cap (D325).
 * A ticket it cannot read whole registers the child with what was read and
 * tells it its instructions were invalid (D303, D342). Returns the hook's
 * output, or null when the store could not be written (the start is then
 * a capture gap).
 */
async function workerStart(db: DatabaseType, dbPath: string, sessionId: string, cwd: string | undefined, raw: string): Promise<{ additionalContext?: string; systemMessage: string }> {
  const at = Date.now() / 1000
  const lane = trustedWorkerLane(db)
  if (lane !== null) {
    const ref = { sessionId: lane, agentId: WORKER_AGENT_ID }
    linkClientSession(db, ref, sessionId, { linkedBy: LINKED_BY_SESSION_START, at })
    const leg = legOf(db, ref)!
    const first = db.prepare(
      "SELECT node_id FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = 'first-moment' ORDER BY created_at, rowid LIMIT 1",
    ).get(lane) as { node_id: string } | undefined
    return {
      systemMessage: `treecontext: this session is the ${leg.role ?? 'unnamed'} worker of the lane ${lane}, read from its ticket.`,
      additionalContext: workerIdentityLine(leg, first?.node_id ?? null),
    }
  }
  const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
  if (!opened || 'refused' in opened) {
    // D265, D314: the worker's start is not lost silently.
    const why = opened ? opened.refused : 'its store predates workers (schema 31)'
    recordHookGap(dbPath, {
      hook: 'session-start', sessionId, at, error: why,
      lost: 'This session held a worker\'s ticket; no worker registration or first moment was recorded for it.',
    })
    return { systemMessage: `treecontext: this session holds a worker's ticket, but ${why}; it is journaled as no one's self, and the start is recorded as a capture gap.` }
  }
  const store = opened.store
  const allNamespaces = opened.namespace === null
  try {
    const reading = readTicket(raw)
    const ref = { sessionId, agentId: WORKER_AGENT_ID }
    const existing = workerOfSession(db, sessionId)
    let message: string
    if (existing === null) {
      const started = store.startWorker({
        reading, prompt: null, sessionId, door: 'ticket', where: gitSelfOf(cwd ?? process.cwd()), host: hostProbe.host(), at,
        hookDoor: { allNamespaces },
      })
      message = started.firstMessage
      // The client process this child runs as: the hook's parent (the
      // wrapper execs into node, as for the session beacon).
      const pid = process.ppid
      recordWorkerProcess(db, ref, { pid, ...processReadings(hostProbe, pid), host: hostProbe.host(), at })
    } else if (reading.valid && existing.run !== null) {
      // A resumed worker session: told again, from the store as it
      // stands, under the client's cap like any first moment (D325).
      const facts = firstMomentFactsOf(db, hookTreeOf(db, opened.namespace), {
        run: existing.run, key: existing.key, role: existing.role ?? 'unnamed', checkpointer: existing.checkpointer, checkpointedBy: existing.checkpointedBy, self: ref,
      })
      message = fitHookCap(facts, { compose: (o) => composeFirstMessage(facts, null, o) }).message
    } else {
      message = invalidInstructionsMessage(reading.absent, { role: reading.ticket.role, run: reading.ticket.run, key: reading.ticket.key })
    }
    linkClientSession(db, ref, sessionId, { linkedBy: LINKED_BY_SESSION_START, at })
    const leg = legOf(db, ref)
    return {
      systemMessage: `treecontext: this session is the ${leg?.role ?? 'unnamed'} worker${leg?.run ? ` of the run "${leg.run}"` : ''}, read from its ticket; it is no self of this checkout.`,
      additionalContext: message,
    }
  } finally {
    await store.close()
  }
}

/**
 * D410: a `codex exec` worker the ticket door started, its ticket and its
 * lane in its environment (honoured only when the ticket matches the
 * door's registration, trustedWorkerLane): its Codex session is linked to
 * the worker's lane, as a `claude -p` child's is, so the drain lands its
 * captured rows there with the worker's role as writer. No first-moment
 * row is written (the door's is the worker's first moment, its prompt) and
 * nothing is printed. A Codex session holding a ticket with no lane the
 * door named is registered as nobody's self and linked to no lane; its
 * start is recorded as a capture gap (D314), since Codex's hooks are no
 * ticket door (the fence: legs on Codex wait for 0.1.0-beta.5).
 */
function codexWorkerStart(db: DatabaseType, dbPath: string, sessionId: string): void {
  const at = Date.now() / 1000
  const lane = trustedWorkerLane(db)
  if (lane !== null) {
    linkClientSession(db, { sessionId: lane, agentId: WORKER_AGENT_ID }, sessionId, { linkedBy: LINKED_BY_SESSION_START, at })
    dbg('hook:session-start', 'a Codex worker linked to its lane', { lane, sessionId })
    return
  }
  recordHookGap(dbPath, {
    hook: 'session-start', sessionId, at, error: 'a Codex session holding a worker\'s ticket with no lane the ticket door named',
    lost: 'This Codex session held a worker\'s ticket, but no ticket door registered a lane for it (it was not started through treecontext run, or its lane did not match its ticket). It is journaled as no one\'s self and as no worker: no registration, no first moment and no leg, since a claimed worker is a leg and legs on Codex wait for 0.1.0-beta.5 (Codex gives no hook to retire one). Its captured rows stay in its own session, writer unknown.',
  })
}

function emit(out: { additionalContext?: string; systemMessage?: string }): void {
  // D410: the one thing treecontext's hooks print to Codex is a main's
  // context; Codex surfaces a systemMessage as a warning, so none is sent.
  if (isCodexHook()) out = out.additionalContext ? { additionalContext: out.additionalContext } : {}
  const json: Record<string, unknown> = {}
  if (out.systemMessage) json['systemMessage'] = out.systemMessage
  if (out.additionalContext) {
    json['hookSpecificOutput'] = { hookEventName: 'SessionStart', additionalContext: out.additionalContext }
  }
  if (Object.keys(json).length > 0) process.stdout.write(JSON.stringify(json) + '\n')
}

/** F3: no subagent survives its session's (re)start: every subagent still
 *  registered live under the session is retired. D490, D1261 (re-ruling
 *  D637): a /clear settles none: the client stops neither a workflow's
 *  subagents nor the Agent tool's, and both work on into the new session,
 *  carried to it with the /clear's link (session-ends.ts recordClearLink);
 *  what is still live then is settled when that session ends. */
export function retireLeftLive(db: DatabaseType, sessionId: string, predecessor: string | null, source: string, at: number): void {
  if (source === 'clear') return
  for (const id of predecessor ? [sessionId, predecessor] : [sessionId]) {
    // D966: only what the session holds: a resume of a session that a /clear
    // continued never retires what the /clear carried to its continuation
    // (`carried_by`), and retires what a /clear carried to it.
    // N F-12, D1041: only what began by the start's moment: a start replayed
    // late never retires a subagent the session it continues started after
    // it (that session resumed elsewhere before the drain, D966, D988).
    const n = retireAllSubagents(db, id, at, undefined, { held: true, startedBy: at })
    if (n > 0) dbg('hook:session-start', 'retired subagents left live', { session: id, retired: n })
  }
}

/**
 * D1157: a /clear's start whose session holds a fork link by an event with
 * its start not seen: the link was written at a subagent's event of this
 * /clear that came before its start (D1155's window: the pre-step took the
 * session for a fork and rewrote the marker). Where the start read no
 * predecessor from the marker, the link's origin must be a session that
 * ended by a /clear no link continues; where it read one (the marker read
 * before the event's link formed, the old session's end not yet acted),
 * the origin must be that predecessor, so a store never holds both a /clear
 * link and a fork link for one session.
 * In the caller's admission write: what the link moved goes back, the link
 * goes, and the late registration's life is this start's (no start again).
 * Returns the origin, the predecessor the start links to; null where the
 * session holds no such link.
 */
export function clearForkMendedOf(db: DatabaseType, sessionId: string, predecessor: string | null = null): string | null {
  const link = forkLinkOfStart(db, sessionId)
  if (link === null || link.kind !== 'event' || link.start !== 'not seen' || link.origin === null || link.origin === sessionId) return null
  if (predecessor !== null ? link.origin !== predecessor : !clearAwaitsLink(db as never, link.origin)) return null
  unlinkForkFoundClear(db as never, sessionId)
  if (registryHasColumn(db as never, 'resumed_at')) db.prepare("UPDATE session_registry SET resumed_at = NULL WHERE session_id = ? AND agent_id = ''").run(sessionId)
  dbg('hook:session-start', 'a fork link by an event of this /clear mended: the /clear is linked', { session: sessionId, predecessor: link.origin })
  return link.origin
}

/** What the developer is told at a start held by an outage (the owner's
 *  ruling of 2026-11-21): the store's own words, and what is written late. */
export function heldSign(storeName: string, refusal: string, source: string, lost = false): string {
  if (lost) {
    return `treecontext: store "${storeName}" could not be written at this session's start (${refusal}), and the start could not be kept beside the store either (the events already waiting there are at their ceiling): `
      + `this session is not registered${source === 'clear' ? ' or linked to the session it continues' : ''} until it starts again, and a capture-gap row says what was lost. Run \`treecontext doctor\` to see what holds the store.`
  }
  return `treecontext: store "${storeName}" could not be written at this session's start (${refusal}); the start waits beside the store and is written once it takes writes again, `
    + `so this session is registered${source === 'clear' ? ' and linked to the session it continues' : ''} late, and its events until then wait behind it. Run \`treecontext doctor\` to see what holds the store.`
}

/** The line in front of a held start's context: what follows was read
 *  from the store as it stands (`read`), or nothing could be read. */
export function heldContext(refusal: string, read: boolean, source?: string, lost = false): string {
  return `treecontext: the journal could not be written at this session's start (${refusal}); ${lost ? 'this session\'s start could not be kept to be written later, so this session is not registered until it starts again' : 'this session\'s start is written late'}. `
    + (read
      ? 'What follows was read from the journal as it stands; lines that are told once (findings, runs stopped or completed late, the upgrade\'s notices) are kept for a later start.'
      : source === 'clear'
        // D175's words for a /clear whose packet could not be read.
        ? `treecontext could not read this session's journal after the clear either: ${/locked|busy/i.test(refusal) ? 'the store is locked by another process' : 'the store could not be read'}. No chapter summary, bookmark or recent developer turn was read; re-orient from the conversation, and run \`treecontext doctor\` to see what holds the store.`
        : 'The journal could not be read either. No chapter summary, bookmark or recent developer turn was read; re-orient from the conversation.')
}

/** A session's chain (itself, then each session it continues): each hop
 *  the store's link, else the predecessor a /clear's start still waiting
 *  beside the store names (its link is written at its replay), else, for
 *  the session itself, the predecessor this start read. */
export function chainThroughPending(db: DatabaseType, dbPath: string, sessionId: string, predecessor: string | null): string[] {
  const pending = new Map<string, string>()
  try {
    for (const l of readPendingLines(dbPath)) {
      const e = heldEventOfLine(l)
      const p = e.door?.hook === 'session-start' ? e.door.extra?.['predecessor'] : undefined
      if (typeof p === 'string' && p !== '' && p !== e.sessionId) pending.set(e.sessionId, p)
    }
  } catch { /* the store's links alone */ }
  const link = db.prepare('SELECT value FROM store_config WHERE key = ?')
  const chain = [sessionId]
  let cur = sessionId
  for (let i = 0; i < 64; i++) {
    let next: unknown = null
    try { next = JSON.parse((link.get(SESSION_LINK_PREFIX + cur) as { value: string } | undefined)?.value ?? 'null') } catch { next = null }
    if (typeof next !== 'string') next = pending.get(cur) ?? (cur === sessionId ? predecessor : null)
    if (typeof next !== 'string' || chain.includes(next)) break
    chain.push(next)
    cur = next
  }
  return chain
}

/** What identifies a process's start, read at a held start so its replay
 *  can tell the same process from a pid used again; null where unread. */
function processStartOf(pid: number): { start: number | null; token: string | null } | null {
  try { const r = processReadings(hostProbe, pid); return { start: r.start, token: r.token } } catch { return null }
}
function processStartOrNull(pid: number): { start: number | null; token: string | null } {
  return processStartOf(pid) ?? { start: null, token: null }
}
/** The whole reading of a held start's client at receipt (R-1); null where
 *  unread. */
function receiptReadingOf(pid: number): { start: number | null; token: string | null; ns: string | null } | null {
  try { const r = processReadings(hostProbe, pid); return { start: r.start, token: r.token, ns: r.ns } } catch { return null }
}
function recordableOrNot(pid: number): boolean {
  try { return recordableClientProcess(pid) } catch { return false }
}

/** A start that waited out an outage (the owner's ruling of 2026-11-21),
 *  replayed by this build's drain at the start's own moment: what the live
 *  start would have written. The session's self registered (as git reported
 *  it at receipt), its runs named, its client's process recorded, a /clear
 *  linked to the session it continues, the subagents its (re)start retires
 *  retired, and the upgrade pass's notice kept for it, as a start that
 *  waited at the door keeps it (sessionStartDoor). Nothing is printed: the
 *  moment has passed. A subagent's (D1881; an earlier build held it as the
 *  session's) writes nothing. */
export function sessionStartWhole(input: Record<string, unknown>, extra: Record<string, unknown> | undefined, at: number): void {
  const sessionId = input['session_id']
  if (typeof sessionId !== 'string' || sessionId === '' || isSubagentsStart(input)) return
  const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : undefined
  const db = openHookDb(resolveDbPath(cwd))
  if (!hasRegistry(db)) return
  const predecessor = typeof extra?.['predecessor'] === 'string' ? extra['predecessor'] : null
  const source = typeof extra?.['source'] === 'string' ? extra['source'] : normalizeSource(input['source'])
  const kept = extra?.['self'] as GitSelf | undefined
  const self: GitSelf = kept !== undefined && kept !== null && typeof kept === 'object' ? kept : gitSelfOf(cwd ?? process.cwd())
  registerAtStart(db, sessionId, self, at, source, input['transcript_path'])
  try { nameRunRowsOfSession(savepointHandle(db), sessionId, at) } catch (err) {
    dbg('hook:session-start', 'the runs of this session not yet named could not be read — named at its echo or a later start', { error: messageOf(err) })
  }
  const pid = extra?.['pid']
  if (typeof pid === 'number') {
    // R-1: the client's process as the hook read it when the start was
    // received, its parent then (host, start, token, numbering): recorded as
    // read, never read again, so a client that exited before this replay is
    // the session's process all the same, and a later start finds the
    // session gone (D528); a pid used again since is another process, its
    // start told apart from the one recorded, so it is never taken for it.
    // A client the receipt could not tell is recorded as none, as live.
    // Its write is the replay's (D912): a failure rolls the start back.
    const receipt = receiptProcessOf(extra)
    if (receipt !== null) recordSessionProcess(db, sessionId, pid, { at, source, ...(receipt.recordable ? { readings: receipt.readings } : { recordable: () => false }) })
    else {
      // A held line of an earlier build, with no receipt reading: the process
      // is the one the start met only where its start, read then (extra.proc),
      // is the one the pid has now, else none, never the wrong one.
      const then = extra?.['proc'] as { start?: number | null; token?: string | null } | null | undefined
      const now = processReadings(hostProbe, pid)
      const same = then !== undefined && then !== null && typeof then === 'object'
        && sameProcessStart({ start: then.start ?? null, token: then.token ?? null }, { start: now.start, token: now.token }) === true
      recordSessionProcess(db, sessionId, pid, { at, source, ...(same ? {} : { recordable: () => false }) })
    }
  }
  // D966: the link carries what the predecessor holds open, in one write;
  // the process the start met (its pid and its start as read then) tells
  // whether the predecessor was started again elsewhere before this replay.
  if (source === 'clear' && predecessor !== null) {
    const then = extra?.['proc'] as { start?: number | null; token?: string | null } | null | undefined
    const met = typeof pid === 'number' && then !== undefined && then !== null && typeof then === 'object' ? { pid, start: then.start ?? null, token: then.token ?? null } : null
    recordClearLink(db as never, sessionId, predecessor, { met })
  }
  if (source !== 'compact') {
    retireLeftLive(db, sessionId, predecessor, source, at)
    // A fork's start held through an outage is linked at its replay as it
    // would have been live (D899: best effort; whether it is the same client
    // process is not told then), after the start's own retirement, as live.
    if (source === 'fork') linkHeldForkStart(db, input, at, typeof pid === 'number' ? pid : -1, resolveDbPath(cwd))
    try { keepRunByPassReportFor(db, sessionId, chainWith(db, sessionId, predecessor)) } catch (err) {
      dbg('hook:session-start', 'the upgrade pass\'s notice could not be kept — told at the next start', { error: messageOf(err) })
    }
  }
}

/** The client's process a held start read at its receipt (holdStart), or
 *  null for a held line of an earlier build, which kept no such reading. */
function receiptProcessOf(extra: Record<string, unknown> | undefined): { recordable: boolean; readings: { host: string | null; start: number | null; token: string | null; ns: string | null } } | null {
  const host = extra?.['host']
  const recordable = extra?.['recordable']
  if (typeof host !== 'string' || typeof recordable !== 'boolean') return null
  const p = extra?.['proc'] as { start?: number | null; token?: string | null; ns?: string | null } | null | undefined
  const proc = p !== undefined && p !== null && typeof p === 'object' ? p : {}
  return { recordable, readings: { host, start: proc.start ?? null, token: proc.token ?? null, ns: proc.ns ?? null } }
}

/** The session and every session it continues, by the store's links and
 *  the predecessor this start named (which the links may not hold yet). */
export function chainWith(db: DatabaseType, sessionId: string, predecessor: string | null): string[] {
  let chain = [sessionId]
  try { chain = sessionChain(db, sessionId) } catch { /* the session alone */ }
  if (predecessor !== null && !chain.includes(predecessor)) {
    let more = [predecessor]
    try { more = sessionChain(db, predecessor) } catch { /* the predecessor alone */ }
    chain = [...chain, ...more.filter((s) => !chain.includes(s))]
  }
  return chain
}

/** The session a fork's transcript names as its origin (originFromTranscript,
 *  the file the link reads too), or null: never read from the store. */
function originOfForkStart(input: Record<string, unknown>, sessionId: string): string | null {
  try { return originFromTranscript(input['transcript_path'], sessionId).origin } catch { return null }
}

/** D904: a fork's start linked AFTER the start's own retirement, which
 *  settles what was left live under its id (none of a new session's): the
 *  link moves the original's open work to it, and nothing of a start then
 *  settles that. A start that waited or was held links at its replay, and
 *  the fork is told its line once at its next prompt (D905). */
function linkHeldForkStart(db: DatabaseType, input: Record<string, unknown>, at: number, pid: number, dbPath: string): void {
  try {
    const link = linkForkAtStart(db, input, { at, clientPid: pid, recordable: false })
    // F10: its later events look again, as a live start's would.
    if (link.kind === 'unknown') markForkPending(dbPath, String(input['session_id']))
    else markForkTell(dbPath, String(input['session_id']))
    markAwaitsPrompt(dbPath, String(input['session_id']), link)
  } catch (err) {
    // K5: its next event links it.
    markForkPending(dbPath, String(input['session_id']))
    dbg('hook:session-start', 'a held fork start could not be linked at its replay', { error: messageOf(err) })
  }
}

/** What a start that waited (door-wait.ts) settles, replayed by this
 *  build's drain at the start's own moment; nothing of a subagent's (D1881). */
export function sessionStartDoor(input: Record<string, unknown>, extra: Record<string, unknown> | undefined, at: number): void {
  const sessionId = input['session_id']
  if (typeof sessionId !== 'string' || sessionId === '' || isSubagentsStart(input)) return
  const db = openHookDb(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined))
  if (!hasRegistry(db)) return
  const predecessor = typeof extra?.['predecessor'] === 'string' ? extra['predecessor'] : null
  const source = typeof extra?.['source'] === 'string' ? extra['source'] : normalizeSource(input['source'])
  // A start that waited at the door of an older store recorded no latest
  // start where the store had no column for it then (session-ends.ts).
  markStartedAgain(db, sessionId, at, source)
  retireLeftLive(db, sessionId, predecessor, source, at)
  // A fork's start that waited is linked now, after its own retirement.
  if (source === 'fork') linkHeldForkStart(db, input, at, -1, resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined))
  // D548, the owner's ruling of 2026-11-20: this start's packet went out
  // before the upgrade's pass had run, so the first session after the
  // upgrade is this one; it takes the pass's notice now, told at its next
  // prompt (user-prompt-submit.ts) or its next start, whichever is first.
  // A /clear's start takes over a notice its chain was kept and not yet told.
  if (source !== 'compact') {
    try { if (keepRunByPassReportFor(db, sessionId, chainWith(db, sessionId, predecessor))) dbg('hook:session-start', 'the upgrade pass\'s notice kept for the session whose start waited', { session: sessionId }) } catch (err) {
      dbg('hook:session-start', 'the upgrade pass\'s notice could not be kept — told at the next start', { error: messageOf(err) })
    }
  }
}

/** D892: the line a /clear's packet in a copy says where its own line
 *  holds no chapter summary: the original's as of the fork, by its id, how
 *  to read it, and no target for supersession; null where the chain holds
 *  no copy (buildClearPacket says then what it always said). */
export function copyPointerOf(db: DatabaseType, chain: readonly string[]): string | null {
  try {
    for (const s of chain) {
      const l = forkLinkOfStart(db, s)
      if (l !== null && l.kind === 'copy' && l.origin !== null) return copyChapterPointerLine(l.origin, l.startedAt ?? l.at, originChapterAsOfFork(db, l.origin, l.startedAt ?? l.at))
    }
  } catch { /* the packet says what it always said */ }
  return null
}

/** D894: the line a session is told at a start when a branch's link moved
 *  the work it had open (a /resume of the original after a /branch): each
 *  run still open that went with it, by id, and the session it went with. */
export function wentWithForkLines(db: DatabaseType, sessionId: string): string[] {
  const out: string[] = []
  for (const f of forksOfStart(db, sessionId)) {
    const moved = movedNow(f.link)
    if (moved === null) continue
    const open = moved.tasks.filter((t) => t.from === sessionId || registryChainOf(db, sessionId).includes(t.from)).flatMap((t) => {
      // Still open wherever it is now (a second branch may have moved it on).
      const r = db.prepare('SELECT run FROM workflow_launches WHERE task_id = ? AND ended_at IS NULL AND unlisted_at IS NULL').get(t.task) as { run: string } | undefined
      return r ? [r.run] : []
    })
    const runs = [...new Set(open)]
    if (runs.length === 0) continue
    out.push(`treecontext: the open ${runs.length === 1 ? 'run' : 'runs'} ${runs.map((r) => `"${printedName(r, PRINTED_NAME_CHARS)}"`).join(', ')} of this session went with the branch ${f.session} at the /branch: ${runs.length === 1 ? 'its' : 'their'} subagents and result are followed there, and this start settles none of them.`)
  }
  return out
}


export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  // D1156: a /clear's marker rewrite not yet made, made on the way out.
  let beaconLeft: (() => void) | null = null
  try {
    const input = preParsed ?? parseHookInput()
    const sessionId = input.session_id
    const cwd = input.cwd

    dbg('hook:session-start', 'invoked', { sessionId: sessionId ?? null, cwd: cwd ?? null, source: input.source ?? null })

    if (!sessionId) {
      dbg('hook:session-start', 'no session_id — skipping')
      process.exit(0)
      return
    }

    const source = normalizeSource(input.source)
    // D1881: a subagent's compaction, not the session's start: no worker's
    // start (a ticket in the environment is its session's), no marker, no
    // registration, no packet and none of the lines told once.
    if (isSubagentsStart(input)) {
      if (source === 'compact' && payloadWriter(input).agentType === WORKFLOW_SUBAGENT_TYPE) emit({ additionalContext: WORKFLOW_SUBAGENT_COMPACTED_LINE })
      dbg('hook:session-start', 'a subagent\'s, not the session\'s start — the session is left as it is', { source })
      process.exit(0)
      return
    }
    const dbPath = resolveDbPath(cwd)

    // D295: the ticket wins. A session holding a worker's ticket writes no
    // beacon, registers no self and gets no packet.
    const ticket = ticketTextIn(process.env)
    if (ticket !== null) {
      let db: DatabaseType | null = null
      try {
        db = openHookDb(dbPath)
        if (isCodexHook()) {
          if (hasLegColumns(db)) codexWorkerStart(db, dbPath, sessionId)
          else recordHookGap(dbPath, { hook: 'session-start', sessionId, at: Date.now() / 1000, error: 'its store predates workers (schema 31)', lost: 'This Codex session held a worker\'s ticket; it was linked to no worker lane.' })
        } else if (!hasLegColumns(db)) {
          recordHookGap(dbPath, {
            hook: 'session-start', sessionId, at: Date.now() / 1000, error: 'its store predates workers (schema 31)',
            lost: 'This session held a worker\'s ticket; no worker registration or first moment was recorded for it.',
          })
          emit({ systemMessage: 'treecontext: this session holds a worker\'s ticket, but its store predates workers (schema 31); it is journaled as no one\'s self.' })
        } else {
          emit(await workerStart(db, dbPath, sessionId, cwd, ticket))
        }
      } catch (err) {
        dbg('hook:session-start', 'worker start FAILED — recorded as a capture gap', { error: messageOf(err) })
        recordHookGap(dbPath, {
          hook: 'session-start', sessionId, at: Date.now() / 1000, error: messageOf(err),
          lost: 'This session held a worker\'s ticket; no worker registration or first moment was recorded for it.',
        })
      } finally {
        if (db) db.close()
      }
      process.exit(0)
      return
    }
    // The store's name is its directory under the stores root.
    const storeName = basename(dirname(dbPath))
    dbg('hook:session-start', 'opening db', { source, dbPath })

    // Session-identity fix (docs/session-identity.md §3,
    // ladder rung 1 "pid"): the hook wrapper `exec`s into this node process
    // (see installer.ts hookScriptContent), so process.ppid IS the claude
    // process's own PID. Always rewrite on SessionStart — a resume fires
    // this hook again with a new session id for the same pid, and the
    // beacon must track the CURRENT session.
    // D216: a /clear mints a NEW session id, so before the beacon is
    // rewritten it still names the session this clear continues — the
    // only place that link exists. Read it first.
    let predecessor: string | null = null
    if (source === 'clear') {
      try {
        const prior = readSessionBeacon(dbPath, process.ppid)
        if (prior && prior.cc_session_id !== sessionId) predecessor = prior.cc_session_id
      } catch (err) {
        dbg('hook:session-start', 'beacon read FAILED', { error: messageOf(err) })
      }
    }

    // C F-1, D904, D1040: a fork's start waits behind the events of the
    // session its transcript names (no store read; the link reads the same
    // row, D905), as a /clear's start waits behind its predecessor's: the
    // fork edge the other events of the conversation are walked by is what
    // this start writes, so nothing else would hold it behind them.
    const forkOrigin = source === 'fork' ? originOfForkStart(input, sessionId) : null
    const waitAlso = [predecessor, forkOrigin].filter((s): s is string => s !== null)

    let beaconDone = false
    const rewriteBeacon = (): void => {
      if (beaconDone) return
      beaconDone = true
      try {
        writeSessionBeacon(dbPath, process.ppid, sessionId, cwd ?? process.cwd(), { rewrite: true })
        dbg('hook:session-start', 'beacon written', { pid: process.ppid, sessionId })
      } catch (err) {
        dbg('hook:session-start', 'beacon write FAILED', { error: messageOf(err) })
      }
    }
    // D1156: a /clear's start rewrites the marker only once its link is
    // written (its admission write, below), and on every other way out of
    // this hook (the `finally` at its end: the store not opened, a throw):
    // a subagent's event of the session that sees the marker name the new
    // session finds the link, and one that still sees it name the session
    // the /clear ended is the pre-step's (fork-event.ts, D1155).
    if (source !== 'clear' || predecessor === null) rewriteBeacon()
    else beaconLeft = rewriteBeacon

    // The owner's ruling of 2026-11-21: a session's start, of any source,
    // that meets a store that cannot be written now (D564: locked past the
    // budget, read-only, unopenable, full; the upgrade's ladder holding its
    // lock) waits it out as every other event does: kept whole beside the
    // store and replayed in order (sessionStartWhole), so the session is
    // registered and, after a /clear, linked to the one it continues; its
    // later events wait behind it. A /clear tries the store only for its
    // packet's budget. Codex's hooks are left as they were (outageWaitOf).
    const clearDeadline = source === 'clear' ? Date.now() + CLEAR_READ_TIMEOUT_MS : null
    let held: string | null = null
    // The start met an outage and could not even be kept beside the store
    // (its waiting ledger at its ceiling): still read-only, said so.
    let heldLost = false
    const at = hookNowSec()
    let doorWait: DoorWait | null = null
    // Keep the start whole beside the store, at its moment: behind its
    // session's outage (`wait`), or because the store refused its own first
    // write (admission.ts, `refusal`).
    const holdStart = (refusal: string, wait: DoorWait | null): void => {
      try {
        const self = gitSelfOf(cwd ?? process.cwd())
        // R-1: the client's process read now, while it is this hook's parent,
        // whole (host, start, token, numbering), and whether it is a client
        // at all: the replay records it as read here.
        const extra = { predecessor, origin: forkOrigin, source, pid: process.ppid, proc: receiptReadingOf(process.ppid), self, host: hostProbe.host(), recordable: recordableOrNot(process.ppid) }
        const kept = wait?.outage !== undefined
          ? waitAtDoor(dbPath, input, { hook: 'session-start', shape: 'whole', at, wait, extra })
          : holdAtOutage(dbPath, input, { hook: 'session-start', at, refusal, wait, extra })
        held = refusal
        heldLost = kept === 'not-kept'
        // The session carries the outage itself, so its own later events (its
        // prompts, its tool calls and their echoes, a further /clear of it) wait
        // whole behind its start as part of the same outage, though the outage
        // was met first by the session this one continues.
        if (kept !== 'not-kept' && wait?.outageId !== undefined) markSessionOutage(dbPath, sessionId, refusal, Date.now(), wait.outageId)
        dbg('hook:session-start', 'the store cannot be written: the start waits beside it', { outage: refusal, kept })
      } catch (err) {
        dbg('hook:session-start', 'the start could not be kept beside the store', { error: messageOf(err) })
      }
    }
    try {
      doorWait = outageWaitOf(dbPath, sessionId, waitAlso)
      if (doorWait?.outage !== undefined) holdStart(doorWait.outage, doorWait)
    } catch (err) {
      dbg('hook:session-start', 'the outage check FAILED — the start meets the store as before', { error: messageOf(err) })
    }
    // Admission by the start's own write (admission.ts): its open for
    // writing and its registration; a store that refuses them with an
    // outage's refusal keeps the start whole, and the packet is read as a
    // held start's. A /clear meets the store only for its packet's budget.
    if (held === null && admitsByWrite()) admitByWrite()

    let db: DatabaseType
    try {
      // A held start is served what can be read now, on a read-only
      // connection (WAL readers are not held up by a writer's lock), within
      // what is left of its budget; it writes nothing.
      const readOnly = (): DatabaseType => {
        const r = openHookDb(dbPath, { readonly: true, deadlineAt: clearDeadline !== null ? Math.max(clearDeadline, Date.now() + HOOK_BUSY_SLICE_MS) : hookDeadlineLeft(HOOK_STARTED_AT) })
        // A lock that keeps readers out too is met here, not inside the packet.
        try { r.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get() } catch (err) { try { r.close() } catch { /* closed */ } throw err }
        return r
      }
      if (held !== null) db = readOnly()
      else {
        try {
          db = openHookDb(dbPath, source === 'clear' ? { timeoutMs: CLEAR_READ_TIMEOUT_MS } : undefined)
        } catch (err) {
          if (!refusedAtAdmission(messageOf(err))) throw err
          holdStart(takeAdmissionRefusal()!, doorWait)
          if (held === null) throw err
          db = readOnly()
        }
      }
    } catch (err) {
      // D1156: no link can be written now; the marker is rewritten on the
      // way out (the `finally` below).
      // D171 and D175: the sign says so when the session is not being
      // journaled, and a /clear's packet says what it could not read.
      const locked = isLocked(err)
      const why = locked ? `the store is locked by another process (${messageOf(err)})` : messageOf(err)
      dbg('hook:session-start', 'store open FAILED', { error: messageOf(err), locked })
      if (held !== null) {
        emit({ systemMessage: heldSign(storeName, held, source, heldLost), additionalContext: heldContext(held, false, source, heldLost) })
        return
      }
      emit({
        systemMessage: locked
          ? `treecontext: store "${storeName}" is locked by another process, so this session's journal could not be read just now — run \`treecontext doctor\`.`
          : `treecontext: this session is NOT being journaled — the store at ${dbPath} cannot be opened: ${why}. Run \`treecontext doctor\`.`,
        ...(source === 'clear'
          ? { additionalContext: `treecontext could not read this session's journal after the clear: ${why}. No chapter summary, bookmark or recent developer turn was read; re-orient from the conversation, and run \`treecontext doctor\` to see what holds the store.` }
          : {}),
      })
      return
    }

    // D190: register the session's self, as git reports it for the
    // payload's directory, under the session id the hook already carries —
    // on every start, so a resume or a clear's new id is registered too.
    // The server stamps every tool-written row from this. Best-effort: a
    // store the ladder has not reached (no registry) or a busy one leaves
    // the session unregistered, which the server stamps as such.
    let self: GitSelf | null = null
    // D372, D373: the packet's self lines claim a checkout only once the
    // registry holds it, so the packet and status agree; a session whose
    // registration did not land is one status says could not be placed.
    let placed = false
    // D860, D885 to D887: a fork's link, as its start shows it (forks.ts).
    let fork = null as ForkLink | null
    // D966, D1156: a /clear's link, written once: in the admission write,
    // else (a store with no registry, a registration that failed) right
    // after the start's writes, before anything is read for the packet.
    let linked = false
    const writeClearLink = (to: string): void => {
      // D966: the link carries what the predecessor holds open, in one
      // write, judged against the client process this start met.
      recordClearLink(db as never, sessionId, to, { met: { pid: process.ppid, ...processStartOrNull(process.ppid) } })
      dbg('hook:session-start', 'session linked to the one this clear continues', { predecessor: to })
    }
    // D789, D889: a /restart (a resume under the same id, no end recorded
    // before it, D614) is the same conversation going on: its agent is
    // handed no re-orientation lines. Read before the start's writes, which
    // reopen an ended registration. A read that fails gives the lines.
    let restart = false
    if (!isCodexHook()) {
      try { restart = isRestartStart(db as never, sessionId, source) } catch (err) {
        dbg('hook:session-start', 'whether this resume is a /restart could not be read — read as a resume', { error: messageOf(err) })
      }
    }
    // A held start writes nothing now: its replay registers it.
    if (held === null) try {
      self = gitSelfOf(cwd ?? process.cwd())
      if (hasRegistry(db)) {
        const at = Date.now() / 1000
        // D528 with D190: the registration and the client's process are one
        // write, the start's admission write (G-5). Apart, a lock taken
        // between them left the process of the session's earlier life
        // recorded (a resumed session's dead one), and the next session's
        // start found the running session gone. Now a refusal keeps the
        // whole start for its replay, which records the process it met.
        const here = self
        let registered: GitSelf = here
        let recorded = true
        let mended: string | null = null
        let linkedInWrite = false
        try {
          inImmediate(db, () => {
            registered = registerAtStart(db, sessionId, here, at, source, input.transcript_path)
            // The wrapper execs into node, so the hook's parent is the client.
            try { recorded = recordSessionProcess(db, sessionId, process.ppid, { at, source }) } catch (err) {
              // An outage's refusal is the start's: nothing of it lands.
              if (OUTAGE_RE.test(messageOf(err))) throw err
              recorded = true
              dbg('hook:session-start', 'the client\'s process was not recorded — this session cannot be found gone', { error: messageOf(err) })
            }
            if (source === 'clear') {
              // D1157: this session linked as a fork by an event whose start
              // was not seen, from the predecessor the marker named, or (none
              // named) from a session ended by a /clear that no link
              // continues: the /clear's event came before its start (D1155's
              // window, on a build without its pre-step, or before the old
              // session's end acted). The fork's move goes back and its link
              // goes; its origin is the predecessor. Read on every /clear
              // start: one keyed read where the session holds no fork link.
              try { mended = clearForkMendedOf(db, sessionId, predecessor) } catch (err) {
                if (OUTAGE_RE.test(messageOf(err))) throw err
                dbg('hook:session-start', 'a fork link of this /clear could not be mended — read as linked', { error: messageOf(err) })
              }
              // D1156: the link in the admission write, before what the
              // start settles and reads, and before the marker names this
              // session.
              const to = mended ?? predecessor
              if (to !== null) {
                try { writeClearLink(to); linkedInWrite = true } catch (err) {
                  if (OUTAGE_RE.test(messageOf(err))) throw err
                  linkedInWrite = true
                  dbg('hook:session-start', 'session link write FAILED — chain read from the beacon alone', { error: messageOf(err) })
                }
              }
            }
          })
          // Committed: the mend's predecessor is this start's, and the
          // link is not tried again below.
          if ((mended as string | null) !== null) predecessor = mended
          if (linkedInWrite as boolean) linked = true
        } catch (err) {
          // The start's first write refused by an outage (admission.ts):
          // nothing of it landed; it is kept whole and read as held below.
          if (refusedAtAdmission(messageOf(err))) holdStart(takeAdmissionRefusal()!, doorWait)
          throw err
        }
        if (!recorded) {
          // Local facts, for the debug log only, never the store.
          const id = processIdentityOf(process.ppid)
          dbg('hook:session-start', 'the hook\'s parent is not a client this build recognises — no client process recorded, so this session is never found gone', { pid: process.ppid, exe: id?.exe ?? null, argv0: id?.argv[0] ?? null })
        }
        self = registered
        placed = true
        // D515: the journal now knows this session; a run its agent opened
        // or closed before it was identified is named where the records show
        // who (the call's echo, run-by-names.ts), never by a guess.
        try {
          const named = nameRunRowsOfSession(savepointHandle(db), sessionId, at)
          if (named.length > 0) dbg('hook:session-start', 'runs named now the session is identified', { rows: named.length })
        } catch (err) {
          dbg('hook:session-start', 'the runs of this session not yet named could not be read — named at its echo or a later start', { error: messageOf(err) })
        }
        // A fork's start records where it came from, by the prompt id it
        // shares with a /branch's end, else its transcript, else as a fork
        // whose origin is not known: never the beacon alone, the folder or
        // the newest session (D868, D885).
        // D904: linked after this start's own retirement (below), so the
        // work the link moves is never settled by the start that took it.
        const linkFork = (): void => {
          if (source !== 'fork') return
          try {
            // K5: one immediate write, so a writer beside it (the carried
            // subagents' hooks) waits for it or makes it fail whole.
            fork = inImmediate(db, () => linkForkAtStart(db, input as Record<string, unknown>, { at, clientPid: process.ppid, recordable: recordableClientProcess(process.ppid) }))
            // D887, D888: its later events look again, while it is not known.
            if (fork.kind === 'unknown') markForkPending(dbPath, sessionId)
            markAwaitsPrompt(dbPath, sessionId, fork)
            dbg('hook:session-start', 'fork linked at its start', { kind: fork.kind, origin: fork.origin })
          } catch (err) {
            // K5: a link whose write failed is looked for again at the
            // fork's next event (fork-event.ts), as one not known is, with
            // the prompt id its start carried (Neon 7, second reading).
            fork = null
            const promptId = typeof input['prompt_id'] === 'string' && input['prompt_id'] !== '' ? input['prompt_id'] : undefined
            markForkPending(dbPath, sessionId, 'unknown', promptId !== undefined ? { kind: 'unknown', reads: 0, first: Date.now(), last: 0, promptId } : undefined)
            dbg('hook:session-start', 'the fork\'s link could not be recorded — a later event may link it', { error: messageOf(err) })
          }
        }
        // F3: no subagent survives its session's (re)start. A startup,
        // resume or clear retires every subagent still registered live
        // under this id (and, on a clear, under the id it continues), so
        // a SubagentStop lost to a crash cannot hold the stamp. A compact
        // runs mid-session beside a working subagent and retires none.
        if (source !== 'compact') {
          // At a store this build's door cannot act on yet (door-wait.ts),
          // what this start settles waits behind the events its session
          // (or the one it continues) received earlier.
          const wait = doorWaitOf(dbPath, sessionId, waitAlso)
          if (wait !== null) waitAtDoor(dbPath, input, { hook: 'session-start', shape: 'door', at, wait, extra: { predecessor, origin: forkOrigin, source } })
          else {
            retireLeftLive(db, sessionId, predecessor, source, at)
            linkFork()
            // D528: a start run live notices every other session of this
            // store whose process is gone and settles it, at this moment;
            // one that waits notices nothing (its moment would be a guess
            // by the time it is replayed), and the next live start does.
            try {
              const pass = noticeGoneSessions(db, { session: sessionId, continues: predecessor !== null ? [predecessor] : [], at, waiting: (s) => sessionsWaiting(dbPath, [s]) })
              for (const s of pass.gone) { try { forgetForkMarkers(dbPath, s); forgetAwaitsPrompt(dbPath, s) } catch { /* left beside the store */ } }
              if (pass.gone.length > 0 || pass.undecided.length > 0) dbg('hook:session-start', 'sessions found gone', { gone: pass.gone.length, undecided: pass.undecided })
            } catch (err) {
              dbg('hook:session-start', 'the sessions gone could not be noticed — a later start notices them', { error: messageOf(err) })
            }
          }
          // D396: the self of the session a clear continues is left as it
          // was; the store records no stop for a self until beta.5.
        }
      }
      else dbg('hook:session-start', 'no session registry in this store — session left unregistered', { dbPath })
    } catch (err) {
      dbg('hook:session-start', 'self registration FAILED', { error: messageOf(err) })
    }
    // The start's writes are done: a later failure is the packet's own. A
    // refusal met by none of the writes above but recorded on the way (a
    // gap of the start's, admission.ts) keeps the start whole as well.
    const lateRefusal = takeAdmissionRefusal()
    if (lateRefusal !== null && held === null) holdStart(lateRefusal, doorWait)
    if (source === 'clear' && predecessor !== null && held === null && !linked) {
      linked = true
      try { writeClearLink(predecessor) } catch (err) {
        dbg('hook:session-start', 'session link write FAILED — chain read from the beacon alone', { error: messageOf(err) })
      }
    }
    // D1156: the link is written (or could not be): the marker names this session now.
    rewriteBeacon()
    // A start held behind an outage still reads the placement its session
    // already has (a resume, a compact): the registry holds it, and its lane's
    // chapter and bookmark are read as at any start (D373, D908).
    if (held !== null && !placed) {
      try {
        const known = selfOf(db, sessionId)
        if (known !== null) { self = placeOfRow(known, cwd ?? process.cwd()); placed = true }
      } catch (err) {
        dbg('hook:session-start', 'the held start\'s placement could not be read — its packet reads as unplaced', { error: messageOf(err) })
      }
    }

    // D297: the session-start hook reads the registry, so it is one of the
    // readers that retires a gone worker of this host as a phantom, with
    // the moment it noticed and itself as what noticed it. Best-effort: a
    // store without the leg columns has no workers to check.
    if (held === null) try {
      const pass = retirePhantoms(db, { noticedBy: NOTICED_BY_SESSION_START })
      if (pass.retired.length > 0) dbg('hook:session-start', 'retired phantom workers', { retired: pass.retired.length })
    } catch (err) {
      dbg('hook:session-start', 'phantom pass FAILED', { error: messageOf(err) })
    }

    try {
      const sign = `treecontext: this session journals into store "${storeName}" (${dbPath}).`
      let payload: string
      /** The self lines' length in the payload (D373: outside the budget). */
      let selfChars = 0
      // D570, D656, D643: a finding of the field check no packet has carried
      // yet rides in this one as one line each, after the chapter summary and
      // the bookmark and before the rest, outside what gives way to the
      // budget; carried once. A compact is no new session.
      let found: string[] = []
      let carriedFound = false
      // D505, D532, D643, D539: a brief in effect is never in effect unseen.
      // The lines of briefs no longer handed out sit with the lines that
      // never give way, after the field check's findings; the briefs in
      // effect come last and give way first, to one line.
      let briefs: PacketBriefs | null = null
      try {
        briefs = briefsForPacket(db, hookTreeOf(db, hookNamespaceOf(db, dbPath, sessionId)), hookNowSec())
      } catch (err) {
        dbg('hook:session-start', 'briefs could not be read — left out of the packet', { error: messageOf(err) })
      }
      // A held start shows none of the lines told once (it cannot mark them
      // told on its read-only connection): each is kept for a later start.
      if (source !== 'compact' && held === null) {
        try {
          found = takeNewFindings(db, Date.now() / 1000).map(findingPacketLine)
        } catch (err) {
          dbg('hook:session-start', 'the field check\'s findings could not be read — carried at a later start', { error: messageOf(err) })
        }
      }
      // D643, D519, D528: the runs stopped unfinished since the last session
      // are lines of the same kind, after the field check's, each carried
      // once, read in the chain of the session this packet is for.
      let stopped: string[] = []
      if (source !== 'compact' && held === null) {
        try {
          stopped = takeStoppedRunLines(db, hookTreeOf(db, hookNamespaceOf(db, dbPath, sessionId)), placedLaneOf(db, sessionId))
        } catch (err) {
          dbg('hook:session-start', 'the runs stopped unfinished could not be read — carried at a later start', { error: messageOf(err) })
        }
      }
      // D588: the runs whose record was completed late after an outage,
      // each said once, beside the runs stopped unfinished.
      let late: string[] = []
      let lateTold: string[] = []
      if (source !== 'compact' && held === null) {
        try {
          const r = lateRunLines(db, placedLaneOf(db, sessionId), sessionId)
          late = r.lines
          lateTold = r.runs
        } catch (err) {
          dbg('hook:session-start', 'the runs completed late could not be read — carried at a later start', { error: messageOf(err) })
        }
      }
      // D541, D548: what the upgrade's pass over runs recorded as "unnamed"
      // did, said once, at the first start after it, with the lines that
      // never give way. A store the pass had nothing to do in says nothing.
      let upgraded: string[] = []
      if (source !== 'compact' && held === null) {
        try {
          // A notice kept for this session (or any session of the chain it
          // continues) by a start that waited for the upgrade, not yet told.
          const r = takeRunByPassReportOf(db, chainWith(db, sessionId, predecessor)) ?? takeRunByPassReport(db)
          if (r !== null) upgraded = [runByPassLine(r)]
        } catch (err) {
          dbg('hook:session-start', 'the upgrade pass\'s report could not be read — told at a later start', { error: messageOf(err) })
        }
      }
      const kept = [...upgraded, ...found, ...stopped, ...late, ...(briefs?.aside ?? [])]
      if (source === 'clear') {
        try {
          const now = new Date()
          const localDate = localDateOf(now)
          // The link was written with the start's writes (D1156). The chain as the store links it, through the links of /clear starts
          // still waiting beside the store (an outage holding them), so a clear
          // made before those starts are replayed re-orients on the whole chain.
          let chain = chainThroughPending(db, dbPath, sessionId, predecessor)
          if (chain.length === 1) {
            // No predecessor: the beacon was absent or already named this
            // id. Say so; never claim the session has no checkpoint (D216).
            payload = UNKNOWN_PREDECESSOR
          } else {
            // D491, D529, D643: the runs still open, after the lines that never give way.
            let runsPlacement: Parameters<typeof buildClearPacket>[5]
            // D669, D1370: a lane still waiting for its run is placed by the
            // client's run file before the open runs are read, so the packet
            // counts it in its run; only a writable start places.
            if (held === null) placeAtPacket(db, sessionId, hookNowSec())
            try {
              const open = openRunsOf(db, hookTreeOf(db, hookNamespaceOf(db, dbPath, sessionId)), chain)
              if (open.length > 0) {
                const at = now.getTime() / 1000
                const live = briefs?.live ?? []
                runsPlacement = {
                  compose: (room) => composeRunsSection(open, room, at),
                  briefs: { full: live.reduce((n, l) => n + l.length + 1, 0), one: briefs?.oneLine != null ? briefs.oneLine.length + 1 : 0 },
                }
              }
            } catch (err) {
              dbg('hook:session-start', 'the open runs could not be read — left out of the packet', { error: messageOf(err) })
            }
            // D891: through a branch, the notes and turns of the original's
            // conversation (fork-history-read.ts, read only); Neon 8: up to
            // the branch where the original went on after it, with a pointer
            // to its chapter as of then.
            const history = clearPacketHistoryOf(db, chain)
            const pointer = copyPointerOf(db, chain) ?? (history.cut !== null ? copyChapterPointerLine(history.cut.origin, history.cut.at, originChapterAsOfFork(db, history.cut.origin, history.cut.at), 'branch') : null)
            const packet = buildClearPacket(db, history.chain, now.getTime() / 1000, localDate, kept, runsPlacement, { ...(pointer !== null ? { noChapterLine: pointer } : {}), recordLine: packetRecordLine })
            carriedFound = true
            if (packet.nudged) {
              // Neon 8: the root the packet's nudge read is the one marked.
              try { markNudged(db, history.chain, localDate) } catch (err) {
                dbg('hook:session-start', 'nudge mark FAILED — the nudge repeats', { error: messageOf(err) })
              }
            }
            payload = packet.text
          }
        } catch (err) {
          const why = isLocked(err) ? `the store is locked by another process (${messageOf(err)})` : messageOf(err)
          payload = `treecontext could not read this session's journal after the clear: ${why}. No chapter summary, bookmark or recent developer turn was read; re-orient from the conversation, and run \`treecontext doctor\`.`
        }
      } else if (source === 'fork') {
        // D889: a fork's agent has the conversation already: no chapter, no
        // bookmark, no line of the checkout's thread and no developer turn.
        // One line says where it came from; a branch's runs still open
        // follow in the words of the /clear packet; a copy is told the
        // original's open runs stay there. The lines told once keep their
        // own rules (kept).
        const now = Date.now() / 1000
        const link = fork
        let runLines: string[] = []
        let stays: string[] = []
        try {
          const tree = hookTreeOf(db, hookNamespaceOf(db, dbPath, sessionId))
          if (link !== null && walksFork(link)) {
            const open = openRunsOf(db, tree, registryChainOf(db, sessionId))
            runLines = composeRunsSection(open, packetRoom(SOURCE_BUDGETS.fork), now)
          } else if (link !== null && link.kind === 'copy' && link.origin !== null) {
            stays = openRunsOf(db, tree, registryChainOf(db, link.origin)).map((r) => r.run)
          }
        } catch (err) {
          dbg('hook:session-start', 'the runs a fork carried could not be read — left out of its line', { error: messageOf(err) })
        }
        const line = link !== null ? forkStartLine(link, stays) : forkStartLine({ origin: null, kind: 'unknown', sign: '', at: now, start: 'seen' })
        payload = [line, ...runLines, ...kept].join('\n')
        carriedFound = true
      } else {
        // D167, D373: a fresh start in a linked worktree or in the main
        // checkout re-orients on its own lane's thread (or the brief
        // addressed to it), told what other lanes exist. The self lines
        // sit outside the start's budget: a resume's budget would cut the
        // lane's own anchor. Shown, they replace the start's "no prior
        // context" fallback, which would contradict them.
        // D789, D889: a /restart's agent still has its conversation: no
        // chapter, no bookmark, no line of the lane's thread and no snapshot
        // line; the lines told once keep their own rules (kept), as a fork's.
        let own: string[] = []
        let opensWith: string | null = null
        if (self && placed && !restart) {
          try {
            ({ lines: own, opensWith } = selfThread(db, self, Date.now() / 1000))
          } catch (err) {
            dbg('hook:session-start', 'self lines read FAILED', { error: messageOf(err) })
          }
        }
        const rest = restart ? '' : buildRehydrationPayload(db, sessionId, source, dbPath, { selfLinesShown: own.length > 0, readOnly: held !== null })
        // D894: a session started again after a /branch carried its work on
        // is told, in one line, that the runs it had open went with the branch.
        let went: string[] = []
        if (source !== 'compact') {
          try { went = wentWithForkLines(db, sessionId) } catch (err) {
            dbg('hook:session-start', 'what went with a branch could not be read — not said', { error: messageOf(err) })
          }
        }
        // D1644: at a fresh start, one line says that a record authorises
        // nothing new, after the lane's own lines and before the rest
        // (record-guidance.ts); a /restart's agent keeps its conversation
        // and is told nothing more. A Codex CLI main is handed the packet a
        // Claude Code session gets, this line included.
        const record = source === 'startup' && !restart ? [packetRecordLine(opensWith)] : []
        payload = [...went, ...own, ...kept, ...record, ...(rest ? [rest] : [])].join('\n')
        // D373: the self lines stay outside the start's budget, so the
        // briefs' room below is not taken by them.
        selfChars = own.length > 0 ? own.join('\n').length + 1 : 0
        carriedFound = true
      }
      // A packet that held no chapter summary or bookmark to follow (an
      // unknown predecessor, a read that failed) opens with the lines.
      if (!carriedFound && kept.length > 0) payload = [...kept, payload].join('\n')
      if (briefs !== null && briefs.oneLine !== null) {
        const room = packetRoom(SOURCE_BUDGETS[source]) - (payload.length - selfChars)
        payload = [payload, ...liveBriefLinesWithin(briefs, room)].filter((l) => l !== '').join('\n')
      }
      // The upgrade's window, told once (door-wait.ts): how many events
      // waited and were replayed, how many could not be, and the gap rows.
      // A held start says why it waits instead, so the report stays for the
      // next start that can tell it (G-3).
      let told: string | null = null
      try { if (held === null && hasHeldEvents(db)) { const r = takeReplayReport(db, sessionId); if (r !== null) told = doorReplayLine(r) } } catch (err) {
        dbg('hook:session-start', 'the upgrade window\'s report could not be read — told at a later start', { error: messageOf(err) })
      }
      // While events still wait for this version's door, one line says so;
      // a held start says why it waits instead.
      const waits = held !== null ? null : waitingLine(db, dbPath, sessionId)
      // D1895, D1897: another tool's hook that changes what treecontext's
      // tools answer, told to the developer once on a machine.
      let others: string | null = null
      if (source !== 'compact' && held === null && hookClientFrom() === CLAUDE_CODE_CLIENT) {
        try { others = takeOtherHooksLine(db, hookNowSec()) } catch (err) {
          dbg('hook:session-start', 'what was seen of other hooks could not be read — told at a later start', { error: messageOf(err) })
        }
      }
      const lines = held !== null ? [heldSign(storeName, held, source, heldLost)] : [sign, ...(told !== null ? [told] : []), ...(waits !== null ? [waits] : []), ...(others !== null ? [others] : [])]
      emit({ systemMessage: lines.join('\n'), additionalContext: held !== null ? [heldContext(held, true, source, heldLost), payload].join('\n') : payload })
      // The completed-late runs said in the packet just emitted are told.
      for (const run of lateTold) { try { lateRunTold(db, run) } catch { /* said again at the next start */ } }

      dbg('hook:session-start', 'complete', { source, payloadChars: payload.length })
      console.error(`[treecontext-hook] session-start: source=${source}, payload=${payload.length} chars`)
    } finally {
      db.close()
    }
  } catch (error) {
    if (error instanceof Error) {
      dbg('hook:session-start', 'ERROR', { error: error.message })
      console.error(`[treecontext-hook] session-start error: ${error.message}`)
    }
  } finally {
    // D1156: the one way out of a /clear's deferred marker rewrite (a store
    // not opened, a throw), so no way out leaves the marker naming the
    // session the /clear ended. Called once at most: a no-op where the
    // marker was rewritten already.
    try { (beaconLeft as (() => void) | null)?.() } catch { /* said in the debug log */ }
  }
  process.exit(0)
}


const isMain = isDirectInvocation(import.meta.url)
if (isMain) void main()
