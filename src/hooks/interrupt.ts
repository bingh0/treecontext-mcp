/**
 * Interrupt hook (D1816 to D1820): Claude Code's event for a turn an
 * interrupt ended (Esc, from 2.1.335), which fires no Stop, no
 * PostToolUseFailure and no PostToolBatch for the call it cut (recorded,
 * 2.1.358). The journal keeps:
 *
 *  - one line saying the turn was interrupted, with the client's words for
 *    who and why, written at once by the hook's own door
 *    (FlatStore.recordInterruptedTurn), before anything is waited for: a
 *    client closed straight after the Esc still leaves it;
 *  - one entry for each call of the interrupted message the journal holds
 *    none for, read from the client's transcript, under the client's own id
 *    and with the existing `no-result` mark, no exit class, at the call's
 *    moment. The line is then rewritten to name them.
 *
 * The transcript may lag the event (the hooks reference), so the file is
 * read again until it shows the turn's closing line, for at most
 * INTERRUPT_WAIT_MS. What never showed is said in the line.
 *
 * It ends nothing and asks nothing: no session, subagent, leg or workflow is
 * settled (the payload lists no background tasks, and an absent list is no
 * list), no reply is staged, and no bookmark ask is made or recorded, since
 * the client ignores this hook's output.
 *
 * A store that refuses a write leaves a gap record (D314) that says what was
 * lost: the event does not wait beside the store as a stop does (D564), for
 * an earlier build's drain knows no replay of it.
 *
 * Claude Code only. Codex CLI's own Interrupt runs `tc-stop` (D408).
 */
import { statSync } from 'node:fs'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  parseHookInput, resolveDbPath, openHookDb, stageBatchAccount, payloadWriter, isDirectInvocation, hookDeadlineLeft, HOOK_STARTED_AT, type BatchCall,
} from './shared.js'
import { hookStoreOn, type HookStore } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { composeToolEntry } from './post-tool-use.js'
import { hookClientFrom, CLAUDE_CODE_CLIENT } from './hook-client.js'
import { NO_RESULT_MARK } from '../persistence/capture-marks.js'
import { activeIndexCap } from '../persistence/capture-constants.js'
import { readClientFile } from '../subagent-endings.js'
import {
  readInterruptedTurn, interruptedCallLine, interruptedTurnLine, interruptWordsOf, stoppedCallsOf, type CallsKnown, type InterruptedCall, type InterruptedTurnRead,
} from '../interrupted-turn.js'
import { dbg } from '../debug.js'

/** How long the transcript is waited for, from the line's write. The
 *  recorded lines are stamped 20 to 30 ms before the hook's start; how long
 *  they take to reach the file is not measured. */
export const INTERRUPT_WAIT_MS = 2000
const POLL_MS = 50
/** How much of the transcript's end is read. */
export const INTERRUPT_TAIL_BYTES = 4 * 1024 * 1024

/** The turn as the transcript shows it, read again while the file grows
 *  until it shows the turn's closing line or the wait is over, never longer: a
 *  message whose beginning lies before the part read does not come with time.
 *  Null where the file could not be read. A file that has not grown is not read again. */
export async function turnOf(path: string, promptId: string): Promise<InterruptedTurnRead | null> {
  const until = Date.now() + INTERRUPT_WAIT_MS
  let read: InterruptedTurnRead | null = null
  let size = -1
  for (;;) {
    let now = -1
    try { now = statSync(path).size } catch { /* not there yet */ }
    if (now !== size) {
      size = now
      const text = readClientFile(path, INTERRUPT_TAIL_BYTES, dirname(path), 'tail')
      if (text !== null) read = readInterruptedTurn(text, promptId, now <= INTERRUPT_TAIL_BYTES)
    }
    if (read?.closed === true || Date.now() >= until) return read
    await sleep(POLL_MS)
  }
}

/** A call's entry with the line that says how it ended. Where the entry's
 *  preview is cut and its full input follows, the line ends the preview, so a
 *  hit shows it and its words are found however long the input (D1818). */
function withResultLine(e: ReturnType<typeof composeToolEntry>, line: string): Pick<ReturnType<typeof composeToolEntry>, 'content' | 'indexLen' | 'previewLen'> {
  const added = `\n${line}`
  if (e.previewLen === null) return { content: e.content + added, indexLen: e.indexLen, previewLen: null }
  return {
    content: e.content.slice(0, e.previewLen) + added + e.content.slice(e.previewLen),
    previewLen: e.previewLen + added.length,
    indexLen: Math.min(activeIndexCap('tool'), (e.indexLen ?? e.content.length) + added.length),
  }
}

/** The calls as the rows they would be staged as (D1818). */
function entriesOf(sessionId: string, calls: readonly InterruptedCall[], at: number): BatchCall[] {
  return calls.map((c) => {
    const e = composeToolEntry(c.name, c.input, undefined)
    return {
      toolUseId: c.id,
      entry: {
        sessionId, role: 'assistant' as const, ...withResultLine(e, interruptedCallLine(c)), toolName: c.name,
        timestamp: c.at ?? at, priority: e.priority,
        toolUseId: c.id, capturedFrom: NO_RESULT_MARK,
      },
    }
  })
}

const GAP_WORDS = {
  hook: 'interrupt',
  unchecked: (c: BatchCall): string => `The ${c.entry.toolName} call ${c.toolUseId}, of the message the developer's interrupt ended, was not staged; whether an event of its own had captured it was not checked.`,
  lost: (c: BatchCall): string => `The ${c.entry.toolName} call ${c.toolUseId}, which an interrupt left with no result, was not staged.`,
}

/** One interrupt, at the hook's arrival `at` (unix seconds). */
export async function handleInterrupt(input: Record<string, unknown>, at: number): Promise<void> {
  const str = (k: string): string | null => (typeof input[k] === 'string' && input[k] !== '' ? input[k] : null)
  const sessionId = str('session_id')
  if (sessionId === null) { dbg('hook:interrupt', 'no session id — nothing to place it in'); return }
  const dbPath = resolveDbPath(str('cwd') ?? undefined)
  const promptId = str('prompt_id')
  const words = interruptWordsOf(input)
  const { agentId = null, agentType = null } = payloadWriter(input)
  const path = str('transcript_path')
  // What can be read at all: the client says the event is the main
  // conversation's and carries no agent id; the transcript is the main
  // agent's, so a subagent's interrupt, should one come, reads none.
  const unread = agentId !== null ? 'The event names a subagent, and the transcript it gives is the main agent\'s'
    : promptId === null ? 'The event names no prompt to look for in Claude Code\'s transcript'
      : path === null ? 'The event names no transcript of Claude Code\'s' : null

  // The line first, by the hook's own door, on a connection kept open for
  // its rewriting (no transaction stands open through the wait).
  const line = (calls: CallsKnown): string => interruptedTurnLine({ promptId, words, at, calls })
  let db: ReturnType<typeof openHookDb> | null = null
  let door: Extract<NonNullable<HookStore>, { store: unknown }> | null = null
  const write = (calls: CallsKnown): void => {
    door!.store.recordInterruptedTurn({
      sessionId, agentId, agentType, promptId, at, text: line(calls), words, read: calls.read,
      stoppedCalls: stoppedCallsOf(calls),
    })
  }
  const first: CallsKnown = unread === null ? { read: 'not-yet' } : { read: 'never', why: unread }
  try {
    try {
      db = openHookDb(dbPath)
      const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
      if (opened === null || 'refused' in opened) throw new Error(opened === null ? 'the store is at a schema this build does not write a turn\'s line at' : opened.refused)
      door = opened
      write(first)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      dbg('hook:interrupt', 'the turn\'s line was not written', { error })
      recordHookGap(dbPath, {
        hook: 'interrupt', sessionId, ...(agentId !== null ? { agentId } : {}), ...(agentType !== null ? { agentType } : {}), at, error,
        lost: 'The line saying that this turn was interrupted was not written.', text: line(first),
      })
      if (door !== null) await door.store.close()
      door = null
    }
    if (unread !== null) return

    const turn = await turnOf(path!, promptId!)
    if (turn === null) {
      if (door !== null) write({ read: 'never', why: 'Claude Code\'s transcript could not be read' })
      return
    }
    const kept = stageCalls(dbPath, sessionId, turn.calls, at)
    // Where the calls could not be staged, their gap records say so and the
    // line stays as it was written: a call may be missing.
    if (door !== null && kept !== null) write({ read: turn.whole ? 'whole' : 'partial', closed: turn.closed, calls: turn.calls.filter((c) => kept.has(c.id)) })
  } finally {
    try { if (door !== null) await door.store.close() } catch { /* gone */ }
    try { db?.close() } catch { /* gone */ }
  }
}

/** Stage the calls no row of the session holds. Returns the ids of the calls
 *  whose entry is an interrupt's, this delivery's or an earlier one's, or
 *  null where they could not be staged. */
function stageCalls(dbPath: string, sessionId: string, calls: readonly InterruptedCall[], at: number): Set<string> | null {
  if (calls.length === 0) return new Set()
  const deadlineAt = hookDeadlineLeft()
  const entries = entriesOf(sessionId, calls, at)
  const done = stageBatchAccount(dbPath, sessionId, entries, { deadlineAt, words: GAP_WORDS })
  if ('skipped' in done) {
    // A store below 034 has no call id to tell what was captured by.
    for (const c of entries) recordHookGap(dbPath, { hook: 'interrupt', sessionId, at: c.entry.timestamp, toolUseId: c.toolUseId, error: 'the store\'s schema keeps no call id', lost: GAP_WORDS.unchecked(c), text: c.entry.content })
    return null
  }
  if (done.staged.length + done.captured.length === 0) return null
  if (done.captured.length === 0) return new Set(done.staged)
  try {
    const db = openHookDb(dbPath, { readonly: true, deadlineAt })
    try {
      const earlier = db.prepare(`SELECT tool_use_id AS id FROM staging WHERE session_id = ? AND captured_from = ? AND tool_use_id IN (${done.captured.map(() => '?').join(', ')})`)
        .all(sessionId, NO_RESULT_MARK, ...done.captured) as Array<{ id: string }>
      return new Set([...done.staged, ...earlier.map((r) => r.id)])
    } finally { db.close() }
  } catch { return null }
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const at = Date.now() / 1000
    const client = hookClientFrom()
    if (client === null || client === CLAUDE_CODE_CLIENT) await handleInterrupt((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, at)
  } catch (error) {
    if (error instanceof Error) console.error(`[treecontext-hook] interrupt error: ${error.message}`)
  }
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
