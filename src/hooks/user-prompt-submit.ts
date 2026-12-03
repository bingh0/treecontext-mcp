import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { resolveDbPath, writeStaging, parseHookInput, isDirectInvocation, openHookDb, HOOK_STARTED_AT, HOOK_BUSY_SLICE_MS, hookDeadlineLeft } from './shared.js'
import { existsSync } from 'node:fs'
import { runByPassReportKeyOf } from '../persistence/run-by-notice.js'
import { forkTellPending } from './fork-quick.js'
import { mayBeTaskNotification, agentMessageFromOf, crossSessionMessageOf, clientNotificationWithoutTaskIdOf, PROMPT_TAGS, TASK_NOTIFICATION_OPEN, type PromptTag, type PromptTagOrigin } from '../door-tools.js'
import { fitResultLines } from '../workflow-result-line.js'
import { dbg } from '../debug.js'
import { eventNowSec } from './replay-context.js'
import { outageWaitOf, admitsByWrite } from './door-wait.js'
import { admitByWrite, takeAdmissionRefusal } from './admission.js'
import { writeSessionBeacon } from '../session-beacon.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'
import { CLIENT_ENVELOPE_KIND, PEER_MESSAGE_KIND } from '../persistence/capture-marks.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const input = preParsed ?? parseHookInput()

    dbg('hook:user-prompt', 'invoked', { hasMessage: !!(input.user_message || input.prompt), cwd: input.cwd ?? null })

    // Find user message explicitly
    let userMessage = input.user_message || input.prompt

    // Extract from transcript_path if requested and available
    if (!userMessage && input.transcript_path) {
      // For now we don't read full transcript unless necessary,
      // but the prompt says to extract from transcript_path if needed.
    }

    if (!userMessage) {
      dbg('hook:user-prompt', 'no user message found — skipping')
      process.exit(0)
      return
    }

    const { session_id, cwd } = input
    const dbPath = resolveDbPath(cwd)

    // Session-identity fix (docs/session-identity.md §3):
    // refresh last_seen on the same pid-keyed beacon SessionStart wrote (see
    // session-start.ts) — rewrite:false preserves cc_session_id/started_at,
    // only bumping last_seen, unless no beacon exists yet (SessionStart
    // missed/hasn't landed), in which case this creates one defensively.
    if (session_id) {
      try {
        writeSessionBeacon(dbPath, process.ppid, session_id, cwd ?? process.cwd(), { rewrite: false })
      } catch (err) {
        dbg('hook:user-prompt', 'beacon refresh FAILED', { error: err instanceof Error ? err.message : String(err) })
      }
    }

    // C4/AC4b: stage the full message (capped only at the generous
    // STORE_SAFETY_CAP). The searchable view is bounded by indexLen,
    // stamped here so the row is self-describing at FTS recompute time —
    // by default the whole message is indexed (activeIndexCap('user') is
    // Infinity unless TREECONTEXT_INDEX_CAP narrows it).
    const at = eventNowSec()
    // D1570: a task notification's reader is loaded only for a prompt that
    // holds one's opening anywhere (#65), so that a report followed by a
    // notification is read here as the drain's replay reads it.
    const readNote = typeof userMessage === 'string' && userMessage.includes(TASK_NOTIFICATION_OPEN) ? (await import('../workflow-runs.js')).readTaskNotificationOf : undefined
    // D564, D588: a store that cannot be written now keeps the prompt whole
    // beside it, for the drain to write when it can, a workflow's result
    // closing its run then at the result's own moment. A workflow's result
    // is given the line that says the journal is unavailable, no counts.
    // The store is not tried ahead of the prompt's own row: that write is
    // what tells an outage (admission.ts), and its refusal keeps the prompt
    // whole at its moment (holdAtOutage).
    if (typeof session_id === 'string' && session_id !== '') {
      const wait = outageWaitOf(dbPath, session_id)
      let waits = wait?.outage !== undefined
      // Keeping it loads the ledger's graph, only now (door-hold.ts, #65).
      if (waits) (await import('./door-hold.js')).waitAtDoor(dbPath, input, { hook: 'user-prompt-submit', shape: 'whole', at, wait: wait! })
      else {
        if (admitsByWrite()) admitByWrite()
        const refused = stagePrompt(input, at, readNote)
        const refusal = takeAdmissionRefusal()
        if (refused !== null && refusal !== null) {
          ;(await import('./door-hold.js')).holdAtOutage(dbPath, input, { hook: 'user-prompt-submit', at, refusal, wait })
          waits = true
        }
      }
      if (waits) {
        // A notification's graph is loaded only for a prompt that is one
        // (door-tools.ts, #65).
        if (mayBeTaskNotification(userMessage)) (await import('./user-prompt-door.js')).unavailableWhileKept(dbPath, session_id, userMessage)
        process.exit(0)
        return
      }
    } else stagePrompt(input, at, readNote)

    // D548: the upgrade pass's notice kept for this session by its start
    // that waited for the upgrade (session-start.ts sessionStartDoor), told
    // once, as context beside this prompt.
    const notice = typeof session_id === 'string' && session_id !== '' ? await passNoticeOf(dbPath, session_id) : null
    // D905: a fork linked after its start is told, once, the line its
    // start would have told it.
    // The fork graph is loaded only where a tell waits (fork-quick.ts, #65).
    const forkLine = typeof session_id === 'string' && session_id !== '' && forkTellPending(dbPath, session_id)
      ? (await import('./fork-event.js')).forkTellLineOf(dbPath, session_id) : null
    const tell = (lines: string[]): void => {
      const text = promptContextOf(notice, forkLine !== null ? [forkLine, ...lines] : lines)
      if (text !== '') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }) + '\n')
    }

    // D487, D517: a background task's result arrives as this prompt; the
    // workflow run whose launch gave the client that task closes now, by
    // nobody's call. The prompt itself is staged above as any prompt is.
    // One notification per prompt, its fields from its head only.
    // D1361: on Claude Code 2.1.332 a background Agent-tool subagent's report
    // arrives as an `<agent-message>` prompt, no task notification: a briefed
    // leg's pointer to its summary row is told beside it (D369, D535). Only a
    // prompt that is one loads the door's graph and reads the store for it.
    const agentFrom = typeof session_id === 'string' && session_id !== '' ? agentMessageFromOf(userMessage) : null
    if (agentFrom !== null) await (await import('./user-prompt-door.js')).agentMessageAtDoor(dbPath, session_id as string, agentFrom, tell)
    else if (!mayBeTaskNotification(userMessage) || typeof session_id !== 'string' || session_id === '') tell([])
    else await (await import('./user-prompt-door.js')).notificationAtDoor(dbPath, session_id, input, userMessage, at, tell)

  } catch (error) {
    if (error instanceof Error) {
      console.error(error.message)
    }
  }
  process.exit(0)
}


/** D1570: is this prompt wholly the client's, no text the developer typed?
 *  (promptKindOf reads it as the client's envelope.) */
export function isClientEnvelope(prompt: unknown, readNote?: (p: unknown) => object | null): boolean {
  return promptKindOf(prompt, readNote) === CLIENT_ENVELOPE_KIND
}

/** The staged kind of each origin of door-tools.ts PROMPT_TAGS. */
const KIND_OF_ORIGIN: Readonly<Record<PromptTagOrigin, string>> = { client: CLIENT_ENVELOPE_KIND, peer: PEER_MESSAGE_KIND }

/** D1570, D1767: the kind a prompt is staged with when it is wholly
 *  pieces of door-tools.ts PROMPT_TAGS, no text the developer typed:
 *  `client-envelope` when each piece is the client's own (a task's
 *  notification, a subagent's report), `peer-message` when each is a
 *  message another Claude session sent; null for every other prompt, the
 *  developer's. It is a sequence of whole pieces with nothing but
 *  whitespace between and around them (D726: one message can hold two
 *  results). Anything else is the developer's: hiding a developer turn is
 *  the worse error, so a prompt this cannot read whole stays a turn of the
 *  packet. A prompt that joins a peer message with a piece of the client's
 *  is the developer's too (D1767: never recorded).
 *
 *  D1754 (amending D1669, D1671): the prompt is cut into pieces left to
 *  right, in one forward scan, each piece ending where the table's end rule
 *  for its tag says and no place read twice. A report (`<agent-message
 *  from="...">`) ends at `</agent-message>` at column zero (D1663). A task
 *  notification ends at the first `</task-notification>` alone on its line
 *  (at column zero, the line's next character a newline or the prompt's
 *  end): a closing tag a result quotes inline, or at the end of a line of
 *  text, does not end it, and whatever follows the first closing line is
 *  read as a piece of its own, so the developer's words after a
 *  notification stay his. A peer message ends at
 *  `</cross-session-message>` at column zero (D1767: the client escapes
 *  one its body quotes). The table's frame sentences after a closing tag
 *  belong to the piece (none so far). Each piece must read whole
 *  (agentMessageFromOf, crossSessionMessageOf, or readTaskNotificationOf,
 *  passed in as `readNote` by a caller that has it loaded; without it no
 *  notification is one); only whitespace may stand between pieces. A
 *  report quoting a whole notification's closing line (Claude Code 2.1.327
 *  and 2.1.328, whose raw result escapes nothing) is therefore cut early
 *  and read as the developer's: visible, never hidden. */
export function promptKindOf(prompt: unknown, readNote?: (p: unknown) => object | null, tags: readonly PromptTag[] = PROMPT_TAGS): string | null {
  if (typeof prompt !== 'string') return null
  let origin: PromptTagOrigin | null = null
  let at = 0
  for (;;) {
    const start = textAt(prompt, at)
    // Whitespace alone (no piece read) is nobody's envelope.
    if (start === prompt.length) return origin === null ? null : KIND_OF_ORIGIN[origin]
    const tag = tags.find((t) => prompt.startsWith(t.open, start))
    if (tag === undefined) return null
    if (origin !== null && tag.origin !== origin) return null
    origin = tag.origin
    let end = pieceEnd(prompt, start, tag)
    if (end === -1 || !readsWhole(tag.tag, prompt.slice(start, end), readNote)) return null
    for (const frame of tag.frames) {
      const f = textAt(prompt, end)
      if (prompt.startsWith(frame, f)) end = f + frame.length
    }
    at = end
  }
}

/** Whether a piece cut by the table's end rule is its tag's whole. A tag
 *  with no reader here reads nothing (the developer's). */
function readsWhole(tag: string, piece: string, readNote?: (p: unknown) => object | null): boolean {
  switch (tag) {
    case 'agent-message': return agentMessageFromOf(piece) !== null
    // The reader reads a notification's head, which ends at its first
    // closing tag at the latest (D1671, HEAD_ENDS): an opening with no
    // task id before that tag opens nothing, so `<task-notification>why?
    // </task-notification>` typed before a whole notification stays the
    // developer's. D1774: a notification Claude Code builds with no task id
    // is read whole only in its builder's shapes
    // (door-tools.ts clientNotificationWithoutTaskIdOf); like one with a
    // task id, only where the caller loaded the notification's reader.
    case 'task-notification': return readNote !== undefined && (readNote(piece) !== null || clientNotificationWithoutTaskIdOf(piece) !== null)
    case 'cross-session-message': return crossSessionMessageOf(piece) !== null
    default: return false
  }
}

/** The first character at or after `from` that is not whitespace (the set
 *  `trim` takes off), or the prompt's length; read in place, no slice. */
function textAt(prompt: string, from: number): number {
  const re = /\S/g
  re.lastIndex = from
  return re.exec(prompt)?.index ?? prompt.length
}

/** Where the piece of `tag` that opens at `start` ends, by the table's end
 *  rule (door-tools.ts PromptTagEnd); -1 where it does not. Each search
 *  starts past the last, so the scan crosses the prompt once. */
function pieceEnd(prompt: string, start: number, tag: PromptTag): number {
  const closeLine = `\n</${tag.tag}>`
  // D1663, D1767: the first closing tag at column zero.
  if (tag.end === 'close-at-column-zero') {
    const i = prompt.indexOf(closeLine, start)
    return i === -1 ? -1 : i + closeLine.length
  }
  // D1754: a task notification's closing tag alone on its line, at column
  // zero: the client writes `\n</task-notification>` at the end of every
  // notification it builds (log-watch events, agents in a worktree and the
  // rest too, whatever section comes last).
  for (let i = prompt.indexOf(closeLine, start); i !== -1; i = prompt.indexOf(closeLine, i + 1)) {
    const end = i + closeLine.length
    if (end === prompt.length || prompt[end] === '\n') return end
  }
  return -1
}

/** A prompt's row, staged as the hook stages it (and as the drain stages a
 *  prompt that waited out an outage, at its moment). A prompt that is the
 *  client's envelope (D1570) or another Claude session's message (D1767) is
 *  marked with its kind: a row of the journal like any prompt, but no
 *  developer turn. */
export function stagePrompt(input: Record<string, unknown>, at: number, readNote?: (p: unknown) => object | null): string | null {
  const message = input['user_message'] || input['prompt']
  if (typeof message !== 'string' || message === '') return null
  const content = message.substring(0, STORE_SAFETY_CAP)
  return writeStaging(resolveDbPath(input['cwd'] as string | undefined), {
    sessionId: typeof input['session_id'] === 'string' ? input['session_id'] : null,
    role: 'user',
    content,
    timestamp: at,
    priority: 1,
    indexLen: Math.min(activeIndexCap('user'), content.length),
    ...((kind) => (kind !== null ? { kind } : {}))(promptKindOf(message, readNote)),
  })
}

/** All the prompt hook adds to one turn, the pass's notice first, fitted
 *  whole under the client's cap on one hook's injection (D325). */
export function promptContextOf(notice: string | null, lines: readonly string[]): string {
  return fitResultLines([...(notice !== null ? [notice] : []), ...lines])
}

/** How long taking the pass's notice may wait on a store write-locked now
 *  (passNoticeOf), out of the hook's write budget. */
export const PASS_NOTICE_TAKE_MS = 1000

/** The line of the upgrade pass's notice kept for this session, taken so
 *  it is told once; null when none is kept (the common case: one read of
 *  one key, on a read-only connection that waits one busy slice at most). */
export async function passNoticeOf(dbPath: string, sessionId: string, startedAt: number = HOOK_STARTED_AT): Promise<string | null> {
  if (!existsSync(dbPath)) return null
  let db: DatabaseType | null = null
  try {
    db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    // Kept for this session: a start that continues another session takes
    // over the notice its chain was kept (keepRunByPassReportFor, and the
    // session start's own take), so the live session's key is the one.
    if (db.prepare('SELECT 1 FROM store_config WHERE key = ?').get(runByPassReportKeyOf(sessionId)) === undefined) return null
    db.close()
    // A bounded share of the hook's budget: a store write-locked now keeps
    // the notice for a later prompt, and the notification's close after
    // this keeps the rest of the budget.
    // The pass's graph, loaded only for a session a notice is kept for (#65),
    // before the take's share of the budget starts.
    const { takeRunByPassReportOf, runByPassLine } = await import('../persistence/run-by-names.js')
    db = openHookDb(dbPath, { deadlineAt: Math.min(hookDeadlineLeft(startedAt), Date.now() + PASS_NOTICE_TAKE_MS) })
    const r = takeRunByPassReportOf(db, [sessionId])
    return r !== null ? runByPassLine(r) : null
  } catch (err) {
    dbg('hook:user-prompt', 'the upgrade pass\'s notice could not be read — told at a later prompt or start', { error: err instanceof Error ? err.message : String(err) })
    return null
  } finally { if (db) { try { db.close() } catch { /* closed */ } } }
}

/** What a result whose close could not be written lost (D314). */
export const DROPPED_RESULT_LOST =
  'The workflow\'s run was not closed at its result, so it reads as open.'

/** D1181: what a background task's notification whose settling could not be
 *  written lost: no workflow is named (the session ran none). */
export const DROPPED_TASK_NOTICE_LOST =
  'A background task\'s notification was not applied, so its subagent may read as still running.'

const isMain = isDirectInvocation(import.meta.url)
if (isMain) {
  void main()
}
