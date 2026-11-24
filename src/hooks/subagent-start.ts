/**
 * SubagentStart hook: registers a live subagent under the session it was
 * spawned in (D190, D167, D150), and is the hooks door of a leg (D284,
 * D305, D314, D320, D325, D326, D327, D329, D332).
 *
 * The orchestrator and its subagents share one session id and one MCP
 * server, so the server cannot tell from a call who is speaking. Claude
 * Code fires SubagentStart with the PARENT's session_id plus the new
 * subagent's agent_id and agent_type (probe of 2026-09-25); this hook
 * records that registration, and SubagentStop retires it. While exactly one
 * subagent of a session is live, a row written through the tools is that
 * subagent's; with more than one live, the server stamps the session's
 * self and discloses the ambiguity (persistence/session-registry.ts).
 *
 * The hooks door: the payload names the subagent's role and never its
 * prompt (the Agent tool carries the prompt, D320), so the door reads the
 * briefs in effect for the role (D327: until a newer brief for the role
 * and key supersedes one, or its run closes):
 *  - none: a subagent exactly as today, registered, nothing emitted (D305);
 *  - one: a leg under that brief's run and key, marked inferred (D326),
 *    its checkpointer in both tenses, the checkpoint(s) in effect as its
 *    start (D329), its run opened at this first registration (D302, D354),
 *    and its first moment written as the first row of its lane and handed
 *    to it as this hook's context: the brief, the checkpoint(s) in effect
 *    with number, writer and moment, the flag, the recovery line, and
 *    treecontext's own line that a checkpoint is state, not history (D332),
 *    cut at the client's 10,000-character cap with the checkpoint row's id
 *    and the count left out (D325). No query is made on its behalf;
 *  - more than one: a leg whose key is ambiguous, the candidates named
 *    (D320), settled by its first write under a key.
 *
 * SubagentStart is context-only: it cannot decline a spawn. A store this
 * hook cannot write is a leg started cold (D314): nothing is injected, and
 * the dropped start goes to the gap ledger, which the drain turns into a
 * capture-gap row when the store is next written (gap-ledger.ts).
 *
 * The subagent inherits where its session runs: the session's registered
 * self when there is one, else what git reports for the payload's cwd. A
 * failure is logged and the hook exits 0 as every hook does.
 */
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { parseHookInput, resolveDbPath, openHookDb, isDirectInvocation, payloadWriter, HOOK_STARTED_AT } from './shared.js'
import { gitSelfOf } from './git-self.js'
import { hookStoreOn, hookTreeOf, hookNamespaceOf } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { hasRegistry, selfOf, type GitSelf } from '../persistence/session-registry.js'
import { startOrResume } from '../subagent-endings.js'
import { hookNowSec } from '../checkpoints.js'
import { hasLegColumns } from '../persistence/leg-registry.js'
import { briefsInEffect } from '../runs.js'
import { dbg } from '../debug.js'
import { actingSessionOf, takenBackAt } from './fork-acting.js'
import { noteRehomed, takeBackAtStart } from '../fork-move.js'
import { isCodexHook } from './hook-client.js'
import { replaying, replayGap } from './replay-context.js'
import { outageWaitOf, admitsByWrite } from './door-wait.js'
import { waitAtDoor, holdAtOutage } from './door-hold.js'
import { admitByWrite, bookkeeping, takeAdmissionRefusal } from './admission.js'
import { WORKFLOW_SUBAGENT_TYPE, hasWorkflowLanes, placeAtStart } from '../workflow-runs.js'

/** The SubagentStart hook's output: its context, injected into the
 *  subagent at its start (Claude Code's hookSpecificOutput). */
export function subagentStartOutput(context: string): string {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: context } }) + '\n'
}

/** D593: the one line a default workflow subagent is told at its start, as
 *  a headless worker is told today (D382): the routine every session's
 *  instructions open with is not its to run, and it begins from its prompt
 *  (or, where a brief follows the line, from "your brief", the brief and
 *  checkpoint that come after it: briefedLine). It opens with "treecontext: ",
 *  the mark of the journal's own words. */
export const WORKFLOW_SUBAGENT_START_LINE =
  'treecontext: you are a workflow subagent. You need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your prompt.'

/** D593, the owner's ruling of 2026-11-19: a subagent of a NAMED agent type
 *  started while a workflow of its session is open may be one of the
 *  workflow's or an Agent-tool subagent, and nothing at its start says
 *  which, so it is told this instead. True for either: the first sentence
 *  is a fact about the session, the second is addressed to a workflow
 *  subagent only. */
export const WORKFLOW_RUNNING_START_LINE =
  'treecontext: a workflow is running in this session. If you are one of its subagents, you need not run the Session Start routine (treecontext_status, an export of each resume pointer, a query); begin from your prompt.'

const BEGIN_FROM_PROMPT = 'begin from your prompt.'

/** Either line as said to a subagent that has a brief: it begins from its
 *  brief (the brief and checkpoint that follow the line), not its prompt. */
export function briefedLine(line: string): string {
  return line.endsWith(BEGIN_FROM_PROMPT) ? line.slice(0, -BEGIN_FROM_PROMPT.length) + 'begin from your brief.' : line
}

/** What a dropped start lost, in the gap row's words (D314). */
export const DROPPED_START_LOST =
  'No registration, brief or first-moment row was recorded for it, so it started cold: whatever brief its role had in effect was never handed to it.'

/** What a start lost whose registration landed and whose leg facts and
 *  first moment did not. */
export const DROPPED_LEG_START_LOST =
  'It was registered as a subagent, but no leg facts, brief or first-moment row were recorded for it, so it started cold.'

/** The live start's registration that landed ('started' or 'resumed'), for
 *  a start kept whole after it (admitted). */
let registrationLanded: 'started' | 'resumed' | null = null

/** The registration a replayed start's held event says landed. */
function ownRegistration(): 'started' | 'resumed' | undefined {
  const r = replaying()?.extra?.['registration']
  return r === 'started' || r === 'resumed' ? r : undefined
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  let input: Record<string, unknown> | null = null
  try { input = (preParsed ?? parseHookInput()) as Record<string, unknown> } catch { /* nothing to register */ }
  if (input !== null && !(await waited(input))) await admitted(input)
  process.exit(0)
}

/** The start as the live hook handles it, admitted by its own write
 *  (admission.ts): a store that refuses its registration with an outage's
 *  refusal keeps the start whole, at its moment, as if it had waited. */
async function admitted(input: Record<string, unknown>): Promise<void> {
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  const { agentId, agentType } = payloadWriter(input)
  const at = hookNowSec()
  if (sessionId !== null && agentId && admitsByWrite()) admitByWrite()
  try {
    // The start's moment, read once: the registration and a held line carry
    // the same one, and its replay writes at the moment the registration holds.
    await handleSubagentStart(input, at)
  } finally {
    const refusal = takeAdmissionRefusal()
    if (refusal !== null && sessionId !== null) {
      try {
        // What of the start landed before the refusal, kept with it: its
        // replay carries that registration on (startOrResume's `own`).
        holdAtOutage(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), input, {
          hook: 'subagent-start', at, refusal, ...(registrationLanded !== null ? { extra: { registration: registrationLanded } } : {}),
        })
        // D564, D593: told its one line as at any outage (waited, below).
        if (agentType === WORKFLOW_SUBAGENT_TYPE && !isCodexHook()) process.stdout.write(subagentStartOutput(WORKFLOW_SUBAGENT_START_LINE))
      } catch { /* the exit code stays 0 */ }
    }
  }
}

/** A subagent's start at a store this build's door cannot act on yet
 *  (door-wait.ts) waits whole, for this build's drain to replay. */
async function waited(input: Record<string, unknown>): Promise<boolean> {
  try {
    const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
    if (sessionId === null || !payloadWriter(input).agentId) return false
    const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    // The event's moment is its arrival, never after the store was tried.
    const at = hookNowSec()
    // Every subagent's start waits out an outage (D564, as the owner ruled
    // on 2026-11-20 over choice 6): whatever its type, a start met by a
    // store that cannot be written now is kept whole beside it, in arrival
    // order, and this build's drain replays it once the store can be
    // written. Behind an event of its session that already waits, it waits
    // whole too, part of that outage. The store is not tried here: the
    // start's own registration tells an outage (admitted). Only a write that
    // fails once part of the start landed is still a dropped start (D314).
    const { agentType } = payloadWriter(input)
    const workflow = agentType === WORKFLOW_SUBAGENT_TYPE
    const wait = outageWaitOf(dbPath, sessionId)
    if (wait === null) return false
    waitAtDoor(dbPath, input, { hook: 'subagent-start', shape: 'whole', at, wait })
    // D564, D593: a default workflow subagent started while the store
    // cannot be written is still told its one line, which needs nothing of
    // the store; it is told nothing of the outage (no agent is interrupted
    // to be told). Its replay prints nothing, so the line is said once. A
    // subagent of a named type is told nothing: whether a workflow of its
    // session is open is the store's to say (choice 3).
    if (wait.outage !== undefined && workflow && !isCodexHook()) {
      process.stdout.write(subagentStartOutput(WORKFLOW_SUBAGENT_START_LINE))
    }
    return true
  } catch { return false }
}

/** The start as the hook handles it (and as this build's drain replays a
 *  start that waited, replay-context.ts). */
export async function handleSubagentStart(preParsed?: Record<string, unknown>, atEntry?: number): Promise<void> {
  let db: DatabaseType | null = null
  try {
    const input = (preParsed ?? parseHookInput()) as Record<string, unknown>
    const sessionId = typeof input['session_id'] === 'string' ? input['session_id'] : undefined
    const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : undefined
    const { agentId, agentType } = payloadWriter(input)
    dbg('hook:subagent-start', 'invoked', { sessionId: sessionId ?? null, agentId: agentId ?? null, agentType: agentType ?? null })
    if (!sessionId || !agentId) {
      dbg('hook:subagent-start', 'no session_id or agent_id — nothing to register')
      return
    }
    const dbPath = resolveDbPath(cwd)
    const at = atEntry ?? hookNowSec()
    let registered = false
    try {
      db = openHookDb(dbPath)
      if (!hasRegistry(db)) {
        dbg('hook:subagent-start', 'no session registry in this store — subagent left unregistered', { dbPath })
        return
      }
      const self = selfOf(db, sessionId)
      const where: GitSelf = self
        ? { worktree: self.worktree, branch: self.branch, cwd: cwd ?? self.cwd ?? process.cwd(), toplevel: self.toplevel, commonDir: self.commonDir }
        : gitSelfOf(cwd ?? process.cwd())
      // D608, D609: a subagent started again under an id a registration
      // already holds (in this session, or a workflow lane along the /clear
      // chain) is that one subagent, live again in its one lane, the point
      // marked; never a second registration, never a new leg or lane.
      // D904, K4: a subagent whose row a fork's link moved, or a start of
      // the original made before the fork started (live: the original ended
      // by "resume" and was not resumed since), registers at the fork: its
      // lane is the fork's. With no link that took work, `lane` is the
      // event's session.
      const acting = actingSessionOf(db, dbPath, { sessionId, agentId, start: true })
      // C F-5: a subagent a fork holds, started again by this session after
      // the link (resumed, it took the subagent up again), is this session's
      // again: its one row comes back here (takeBackAtStart, below) and is
      // resumed here, never a second registration (D609).
      const back = acting !== sessionId ? takenBackAt(db, dbPath, { sessionId, agentId, start: true }) : null
      const lane = back !== null ? sessionId : acting
      // The registration is the start's bookkeeping (admission.ts): an
      // outage that refuses what follows it (the mark of a resume, the
      // placement, the leg) keeps the whole start, and its replay finds this
      // registration as its own (startOrResume's `own`, kept with the held
      // event), never a second.
      const db0 = db
      const own = ownRegistration()
      const began = bookkeeping(() => {
        if (back !== null) takeBackAtStart(db0, back, sessionId, agentId, at)
        return startOrResume(db0, { sessionId: lane, agentId, agentType: agentType ?? null, where, at, ...(own !== undefined ? { own } : {}) })
      })
      if (replaying() === null && began.began !== 'again') registrationLanded = began.began
      registered = true
      if (lane !== sessionId && began.began === 'started') noteRehomed(db, lane, sessionId, { agent: agentId })
      dbg('hook:subagent-start', began.began, { sessionId, agentId, agentType: agentType ?? null })
      if (began.began === 'resumed') {
        // The mark of the point, the store's own row (FlatStore.markResumed),
        // through the hooks door; a store the door may not write keeps the
        // resume on the registration and no mark.
        const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
        if (opened && !('refused' in opened)) {
          try { opened.store.markResumed({ sessionId, agentId, agentType: agentType ?? null, run: began.run, at }) } finally { await opened.store.close() }
        }
      }
      if (began.began !== 'started') return
      // D487, D488: a default workflow subagent is a lane of the one
      // workflow run its session may hold it (joinableWorkflowRunsOf: a
      // launch with no result that the client still lists). Where the
      // documented rule cannot say which run (D669): with none yet (the
      // launch's hook may still be writing) or more than one, it is a lane
      // of its own whose run is not yet known, until its stop's transcript
      // path or the client's run file places it, or its launch's open
      // joins it. A subagent of a named type started while a workflow of
      // its session runs may be that workflow's (D671) or the Agent tool's:
      // nothing at its start says which, so it waits too.
      // D593: a default workflow subagent is told in one line that it need
      // not orient; a subagent of a named type, started while a workflow
      // of its session is open, is told the conditional line (the same
      // doubt that makes it wait above, and the line is true of an
      // Agent-tool subagent too); a named type with none open, nothing.
      let told: string | null = null
      if (hasWorkflowLanes(db)) {
        const open = placeAtStart(db, lane, agentId, agentType ?? null, at, !isCodexHook())
        if (agentType === WORKFLOW_SUBAGENT_TYPE) {
          told = WORKFLOW_SUBAGENT_START_LINE
          dbg('hook:subagent-start', 'a workflow subagent', { open: open.length, run: open.length === 1 ? open[0] : null })
        } else if (open.length > 0) {
          told = WORKFLOW_RUNNING_START_LINE
          dbg('hook:subagent-start', 'a named type while a workflow runs: its run, if any, not yet known', { open: open.length })
        }
      }
      // D411: a Codex subagent is a registered helper, never a leg: the
      // message that spawned it is an opaque blob no hook can read, so no
      // key is inferred from its role's brief, no first moment is written
      // and nothing is printed to Codex. Legs on Codex wait for beta.5.
      if (isCodexHook()) return
      // A start replayed after the upgrade is never printed to (the moment
      // has passed, replay-context.ts), so the line is never said twice.
      const say = (context: string | null): void => {
        const line = told !== null && replaying() === null ? (context !== null ? briefedLine(told) : told) : null
        const text = [line, context].filter((x): x is string => x !== null).join('\n')
        if (text !== '') process.stdout.write(subagentStartOutput(text))
      }
      if (!agentType || !hasLegColumns(db)) { say(null); return }
      // The hooks door: a role with a brief in effect makes the subagent a
      // leg (D305, D320). A store below 031 has no legs. The cheap read
      // first: a role with no brief in effect costs no journal open. The
      // briefs are the session's namespace's (D320 read with the
      // namespaces fence); every namespace's only when the session's
      // namespace does not resolve.
      const namespace = hookNamespaceOf(db, dbPath, sessionId)
      if (briefsInEffect(db, hookTreeOf(db, namespace), agentType).length === 0) { say(null); return }
      const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
      if (!opened) { say(null); return }
      if (replaying() !== null) {
        // A start replayed after the upgrade: the moment to hand the
        // subagent its brief has passed. It stays a plain subagent, never
        // a leg whose first moment no one received.
        replayGap({ hook: 'subagent-start', sessionId, agentId, agentType, lost: `${DROPPED_LEG_START_LOST} Its role had a brief in effect, which was not handed to it.` })
        if (!('refused' in opened)) await opened.store.close()
        return
      }
      if ('refused' in opened) {
        // D265, D314: the start is not lost silently; the drain marks it.
        dbg('hook:subagent-start', 'leg start refused by the schema — recorded as a capture gap', { why: opened.refused })
        recordHookGap(dbPath, { hook: 'subagent-start', sessionId, agentId, agentType, at, error: opened.refused, lost: DROPPED_LEG_START_LOST })
        say(null)
        return
      }
      const store = opened.store
      try {
        // The line goes in front of the brief and the two stay at the cap.
        const reserve = told !== null ? briefedLine(told).length + 1 : 0
        const leg = store.startHooksLeg({ sessionId: lane, agentId, role: agentType, at, where, allNamespaces: opened.namespace === null, reserve })
        if (leg) {
          dbg('hook:subagent-start', 'a leg', {
            run: leg.leg.run, key: leg.leg.key, keySrc: leg.leg.keySrc, firstMoment: leg.firstMomentId,
            chars: leg.message.length, cut: leg.cut !== null,
          })
          say(leg.message)
        } else say(null)
      } finally {
        await store.close()
      }
    } catch (err) {
      // D314: the leg starts as the platform decides; its start is dropped
      // and marked as a capture gap once the store takes writes again.
      const error = err instanceof Error ? err.message : String(err)
      dbg('hook:subagent-start', 'store write FAILED — start dropped to the gap ledger', { error })
      console.error(`[treecontext-hook] subagent-start: the store could not be written (${error}); the start is recorded as a capture gap`)
      recordHookGap(dbPath, { hook: 'subagent-start', sessionId, agentId, agentType: agentType ?? null, at, error, lost: registered ? DROPPED_LEG_START_LOST : DROPPED_START_LOST })
    }
  } catch (error) {
    if (error instanceof Error) console.error(`[treecontext-hook] subagent-start error: ${error.message}`)
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) void main()
