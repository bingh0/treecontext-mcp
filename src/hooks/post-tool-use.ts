import { resolveDbPath, writeStaging, stageBatchAccount, parseHookInput, isDirectInvocation, payloadWriter, openHookDb, hookDeadlineLeft, type BatchCall } from './shared.js'
import { workflowLaunchOf, toolCallNeedsDoor, holdsJudgedCall, AGENT_TOOL_NAMES } from '../door-tools.js'
import { FULL_TAIL_SEPARATOR } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'
import { eventNowSec } from './replay-context.js'
import { doorWaitOf, outageWaitOf, admitsByWrite, type DoorWait } from './door-wait.js'
import { admitByWrite, admissionRefusal, takeAdmissionRefusal } from './admission.js'
import { hookClientFrom, clientStatesOutcome, isCodexHook, CLAUDE_CODE_CLIENT } from './hook-client.js'
import { stagePreToolUse } from './codex-calls.js'
import { composeToolEntry } from './tool-entry.js'
import type { OwnRow } from '../other-hooks.js'

/** The composer of a tool row (tool-entry.ts, a leaf the store reads too),
 *  exported on under the name its readers know. */
export { composeToolEntry, composeToolText, shieldedPointerOf, TRAIL_TOOLS, type ToolEntry, type ShieldedPointer } from './tool-entry.js'

/** Separator between the indexed preview and the full tail (C4).
 *  Re-exported from capture-constants, which OWNS it: no longer merely
 *  cosmetic since the V2 extractors bound their scans on this exact
 *  string when a row carries no preview_len (`echo-correlation.ts`
 *  outputSection). Two declarations could drift; one cannot. */
export { FULL_TAIL_SEPARATOR }

/** The tool that spawns a subagent (door-tools.ts owns the names). */
export { AGENT_TOOL_NAMES }

/**
 * The subagent an Agent tool call returned, by the id in its result, or
 * null: for any other tool, a result naming no agent, or a BACKGROUND
 * launch. A background Agent call's PostToolUse fires at its launch, its
 * result `{ isAsync: true, status: "async_launched", agentId }` (Claude
 * Code, observed in this developer's transcripts): the subagent has not
 * finished, its return arrives later as a task notification the platform
 * owns, and no pointer is carried for it (a line here would read as a
 * finished leg that left no summary).
 */
export function agentReturned(toolName: unknown, response: unknown): string | null {
  if (typeof toolName !== 'string' || !AGENT_TOOL_NAMES.includes(toolName)) return null
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return null
  const r = response as Record<string, unknown>
  if (r['isAsync'] === true || r['status'] === 'async_launched') return null
  return typeof r['agentId'] === 'string' && r['agentId'] !== '' ? r['agentId'] : null
}

/** The subagent the Agent tool's result names, its return's or its
 *  background launch's (`agentId`), or null. */
export function agentToolNamed(toolName: unknown, response: unknown): string | null {
  if (typeof toolName !== 'string' || !AGENT_TOOL_NAMES.includes(toolName)) return null
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return null
  const id = (response as Record<string, unknown>)['agentId']
  return typeof id === 'string' && id !== '' ? id : null
}

/** The client's id for a call, when the payload names one. */
function callIdOf(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v : undefined
}

/** The Claude Code events this hook serves, by `hook_event_name`: a call
 *  that succeeded, a call that failed (D400), and the batch's account of
 *  every call it resolved (D401). Any other name (an adapter's normalized
 *  payload, a payload with none) is a call that succeeded, as before. */
export const POST_TOOL_USE = 'PostToolUse'
export const POST_TOOL_USE_FAILURE = 'PostToolUseFailure'
export const POST_TOOL_BATCH = 'PostToolBatch'
/** Codex's event before a call runs (D408), wired for Codex alone. */
export const PRE_TOOL_USE = 'PreToolUse'

/** D404: the client whose own event states that a call succeeded: the
 *  client the hook's command names, when that client's events state how a
 *  call ended (hook-client.ts) and the event is its success event,
 *  PostToolUse. Null for any other event, a client naming none, or a client
 *  whose events state nothing (the text then decides the class). */
export function statedSuccessBy(event: unknown, client: string | null): string | null {
  return event === POST_TOOL_USE && clientStatesOutcome(client) ? client : null
}

/** D400: how a failed call ended, as the client said it. */
export function failureOutcome(input: Record<string, unknown>): 'failed' | 'interrupted' {
  return input['is_interrupt'] === true ? 'interrupted' : 'failed'
}

/** How long keeping what was seen of another hook may wait on a store
 *  write-locked now, out of the hook's budget (watchOtherHooks). */
const OTHER_HOOK_NOTE_MS = 1000

/** D1895, D1896: whether this batch shows another tool's hook changing or
 *  refusing a treecontext call (other-hooks.ts), kept in the store's settings
 *  table. Claude Code's batch alone, by the command install wrote. Best
 *  effort: the watching never costs the recording, and a store another process
 *  writes for longer than OTHER_HOOK_NOTE_MS drops the sighting (a miss; a
 *  hook that goes on shows itself again). Its module is loaded only here (#65). */
async function watchOtherHooks(dbPath: string, batch: Record<string, unknown>, at: number): Promise<void> {
  let db: ReturnType<typeof openHookDb> | null = null
  try {
    const { noteOtherHook, sightingsOf } = await import('../other-hooks.js')
    db = openHookDb(dbPath, { deadlineAt: Math.min(hookDeadlineLeft(), Date.now() + OTHER_HOOK_NOTE_MS) })
    // The call's own successful event: neither a failure's nor the batch's account.
    const own = db.prepare('SELECT content, preview_len FROM staging WHERE session_id = ? AND tool_use_id = ? AND outcome IS NULL AND captured_from IS NULL')
    for (const s of sightingsOf(batch, (id) => own.get(String(batch['session_id']), id) as OwnRow | undefined)) noteOtherHook(db, s, at)
  } catch (err) {
    dbg('hook:post-tool', 'other hooks not judged', { error: err instanceof Error ? err.message : String(err) })
  } finally {
    db?.close()
  }
}

/**
 * D401: the batch's account, as the calls it would stage: each call of
 * `tool_calls` with a tool name and the client's id, composed with what the
 * client told the model (`tool_response`) as its Output, marked
 * `captured_from` `batch`, at the batch's moment, as the batch payload's
 * writer. Which of them are staged is decided against staging
 * (stageBatchAccount).
 */
export function batchCallsOf(input: Record<string, unknown>, at: number): BatchCall[] {
  const calls = Array.isArray(input['tool_calls']) ? input['tool_calls'] as unknown[] : []
  const writer = payloadWriter(input)
  const out: BatchCall[] = []
  for (const c of calls) {
    if (c === null || typeof c !== 'object' || Array.isArray(c)) continue
    const call = c as Record<string, unknown>
    const toolName = call['tool_name']
    const toolUseId = callIdOf(call['tool_use_id'])
    if (typeof toolName !== 'string' || toolName === '' || !toolUseId) continue
    // A call is journaled once: an id the account names twice is one call.
    if (out.some((b) => b.toolUseId === toolUseId)) continue
    const e = composeToolEntry(toolName, call['tool_input'], call['tool_response'])
    out.push({
      toolUseId,
      entry: {
        sessionId: typeof input['session_id'] === 'string' ? input['session_id'] : null,
        role: 'assistant', content: e.content, toolName, timestamp: at, priority: e.priority,
        indexLen: e.indexLen, previewLen: e.previewLen, ...writer,
        toolUseId, capturedFrom: 'batch',
      },
    })
  }
  return out
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const input = (preParsed ?? parseHookInput()) as Record<string, unknown>
    // An event this build's door would act on, met at a store below this
    // build's schema (or behind an earlier event of its session that still
    // waits), waits whole beside the store for this build's drain
    // (door-wait.ts): a subagent's event entirely, its captured row
    // included; the main agent's with its row staged as today.
    const shape = doorShapeOfToolEvent(input)
    // D564: any tool event, the main agent's own included, met while the
    // store cannot be written waits whole beside it (its captured row with
    // it) for the drain to write when it can (door-wait.ts outageWaitOf).
    // Codex's PreToolUse is staged as today: its replay would not know it
    // was Codex's.
    const outageable = typeof input['session_id'] === 'string' && input['session_id'] !== '' && input['hook_event_name'] !== PRE_TOOL_USE
    // D653: the event's moment is its arrival, read once, before anything
    // waits, and every path below carries it.
    const at = eventNowSec()
    let wait: DoorWait | null = null
    const dbPath = resolveDbPath(input['cwd'] as string | undefined)
    if (shape !== null || outageable) {
      const sessionId = input['session_id'] as string
      wait = outageable ? outageWaitOf(dbPath, sessionId) : doorWaitOf(dbPath, sessionId)
      const waits = wait !== null && wait.outage !== undefined ? 'whole' : wait !== null ? shape : null
      if (wait !== null && waits !== null) {
        // The main agent's row is staged now, its door waiting: admitted by
        // that row's own write (admission.ts), so a store that refuses it
        // keeps the event whole, never a gap (D564; G-10).
        let refusal: string | null = null
        if (waits === 'door') {
          if (admitsByWrite()) admitByWrite()
          await handlePostToolUse(input, 'stage', at)?.catch(() => undefined)
          refusal = takeAdmissionRefusal()
        }
        // Keeping it loads the ledger's graph, only now (door-hold.ts, #65).
        const { waitAtDoor, holdAtOutage } = await import('./door-hold.js')
        if (refusal !== null) holdAtOutage(dbPath, input, { hook: 'post-tool-use', at, refusal, wait })
        else waitAtDoor(dbPath, input, { hook: 'post-tool-use', shape: waits, at, wait })
        process.exit(0)
        return
      }
    }
    // Admission by the call's own row (admission.ts): a store that refuses
    // it with an outage's refusal keeps the event whole, at its moment.
    if (outageable && admitsByWrite()) admitByWrite()
    try {
      // Synchronous for an ordinary call, so the hook exits as soon as its
      // row is staged; a call the door acts on loads the door's module
      // (post-tool-door.ts), and a workflow's launch opens its run (the one
      // wait).
      const pending = handlePostToolUse(input, 'all', at)
      if (pending) await pending
    } finally {
      const refusal = takeAdmissionRefusal()
      if (refusal !== null) (await import('./door-hold.js')).holdAtOutage(dbPath, input, { hook: 'post-tool-use', at, refusal, wait })
    }
  } catch (error) {
    if (error instanceof Error) {
      console.error(error.message)
    }
  }
  process.exit(0)
}

/** How a tool event waits when the door cannot act on it now
 *  (door-wait.ts), or null when nothing of it waits: `whole` for a
 *  subagent's PostToolUse, PostToolUseFailure or PostToolBatch (its
 *  captured rows would otherwise be staged where an older server's drain
 *  journals them under a writer every subagent of its type shares); `door`
 *  for the main agent's PostToolUse of a workflow's launch or of the Agent
 *  tool (its row staged as today, what the door does with it waits). A
 *  failed call of the main agent's (the Agent tool's included) has no door
 *  act: staged as today. */
export function doorShapeOfToolEvent(input: Record<string, unknown>): 'whole' | 'door' | null {
  const event = input['hook_event_name']
  if (typeof input['session_id'] !== 'string' || input['session_id'] === '') return null
  if (event !== POST_TOOL_USE && event !== POST_TOOL_USE_FAILURE && event !== POST_TOOL_BATCH && event !== undefined) return null
  if (payloadWriter(input).agentId !== undefined) return 'whole'
  if (event !== POST_TOOL_USE && event !== undefined) return null
  const output = input['tool_output'] ?? input['tool_response']
  return workflowLaunchOf(input['tool_name'], output) !== null || agentToolNamed(input['tool_name'], output) !== null ? 'door' : null
}

/**
 * One tool event, as the hook handles it: `all` at receipt; `stage` only
 * its captured row (the door part waits); `door` only what the door does
 * with it (the replay of an event whose row was staged at receipt). `at`
 * is the event's moment: the clock's at receipt, the recorded one when
 * replayed (replay-context.ts).
 */
export function handlePostToolUse(input: Record<string, unknown>, part: 'all' | 'stage' | 'door', at: number = eventNowSec()): Promise<void> | undefined {
  const event = input['hook_event_name']
  const stage = part !== 'door'
  const door = part !== 'stage'

  // D408: Codex's PreToolUse is the account of a call that may end with
  // no result; it is held in staging until the call's PostToolUse or its
  // turn's end. Only for a hook whose command names Codex: Claude Code's
  // block does not wire the event, and a payload never says its client.
  if (event === PRE_TOOL_USE) {
    if (isCodexHook() && stage) stagePreToolUse(resolveDbPath(input['cwd'] as string | undefined), input, at)
    return
  }

  // D401: the batch's account of every call it resolved, after each
  // call's own hooks have finished; it adds only the calls no event of
  // their own captured.
  if (event === POST_TOOL_BATCH) {
    if (!stage) return
    const calls = batchCallsOf(input, at)
    dbg('hook:post-tool', 'batch', { calls: calls.length })
    if (calls.length > 0) {
      const dbPath = resolveDbPath(input['cwd'] as string | undefined)
      stageBatchAccount(dbPath, typeof input['session_id'] === 'string' ? input['session_id'] : null, calls)
      if (hookClientFrom() === CLAUDE_CODE_CLIENT && holdsJudgedCall(input)) return watchOtherHooks(dbPath, input, at)
    }
    return
  }

  // Claude Code's PostToolUse payload carries the result as
  // `tool_response`; the codex/cursor normalizers map their shapes to
  // `tool_output`. Accept both — reading only `tool_output` left the
  // flagship platform's journal INPUT-ONLY (verified: hundreds of
  // captured tool events, zero genuine Output sections). D400: a failed
  // call's PostToolUseFailure carries no response; the client's `error`
  // text is its Output.
  const failed = event === POST_TOOL_USE_FAILURE
  const session_id = input['session_id']
  const cwd = input['cwd'] as string | undefined
  const tool_name = input['tool_name']
  const tool_input = input['tool_input']
  const tool_output = failed ? input['error'] : (input['tool_output'] ?? input['tool_response'])

  dbg('hook:post-tool', 'invoked', { event: event ?? null, tool_name: tool_name ?? null, cwd: cwd ?? null, hasInput: !!tool_input, hasOutput: !!tool_output, part })

  if (typeof tool_name !== 'string' || tool_name === '') {
    dbg('hook:post-tool', 'no tool_name — skipping')
    return
  }

  const dbPath = resolveDbPath(cwd)
  const toolUseId = callIdOf(input['tool_use_id'])

  if (stage) {
    const { content, indexLen, previewLen, priority } = composeToolEntry(tool_name, tool_input, tool_output)
    const stated = statedSuccessBy(event, hookClientFrom())
    writeStaging(dbPath, {
      sessionId: session_id as string,
      role: 'assistant',
      content,
      toolName: tool_name,
      timestamp: at,
      priority,
      indexLen,
      previewLen,
      // D190: a subagent's tool call carries its own agent_id and
      // agent_type (probe of 2026-09-25); the row drains stamped with
      // that writer. The main agent's payload carries neither.
      ...payloadWriter(input),
      // D400: the client's id for the call, on every captured call; a
      // failed call's outcome.
      ...(toolUseId ? { toolUseId } : {}),
      ...(failed ? { outcome: failureOutcome(input) } : {}),
      // D404: the client this hook's command names (never the payload),
      // when its events state how a call ended, stated by its success
      // event that this call succeeded.
      ...(stated !== null ? { statedBy: stated } : {}),
    })
    // Refused by an outage before anything of it landed (admission.ts): the
    // whole event waits beside the store, its door part with it.
    if (admissionRefusal() !== null) return
  }
  if (!door) return

  // #65: the door acts only on a few tools' calls (door-tools.ts); an
  // ordinary call is done here, and the door's graph is loaded only for a
  // call it acts on.
  if (!toolCallNeedsDoor(tool_name, tool_input)) return
  return import('./post-tool-door.js').then((m) => m.toolCallAtDoor({ input, failed, sessionId: session_id, toolName: tool_name, toolInput: tool_input, toolOutput: tool_output, dbPath, toolUseId, at }))
}

/** What a launch whose open could not be written lost, in the gap row's
 *  words (D314). */
export const DROPPED_LAUNCH_LOST =
  'Its workflow\'s run was not opened and its launch was not recorded, so no subagent of that workflow is placed in its run.'

const isMain = isDirectInvocation(import.meta.url)
if (isMain) {
  void main()
}
