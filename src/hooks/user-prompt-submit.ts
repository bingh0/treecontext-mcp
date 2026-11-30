import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import { resolveDbPath, writeStaging, parseHookInput, isDirectInvocation, openHookDb, HOOK_STARTED_AT, HOOK_BUSY_SLICE_MS, hookDeadlineLeft } from './shared.js'
import { existsSync } from 'node:fs'
import { runByPassReportKeyOf } from '../persistence/run-by-notice.js'
import { forkTellPending } from './fork-quick.js'
import { mayBeTaskNotification, agentMessageFromOf, AGENT_MESSAGE_OPEN, AGENT_MESSAGE_CLOSE, TASK_NOTIFICATION_OPEN } from '../door-tools.js'
import { fitResultLines } from '../workflow-result-line.js'
import { dbg } from '../debug.js'
import { eventNowSec } from './replay-context.js'
import { outageWaitOf, admitsByWrite } from './door-wait.js'
import { admitByWrite, takeAdmissionRefusal } from './admission.js'
import { writeSessionBeacon } from '../session-beacon.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'
import { CLIENT_ENVELOPE_KIND } from '../persistence/capture-marks.js'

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


/** The tag that closes the client's task notification (workflow-runs.ts
 *  reads the same). */
const TASK_NOTIFICATION_CLOSE = '</task-notification>'

/** D1663 (amending D1570): a subagent's report ends at the closing tag at
 *  column zero. Claude Code indents every line of a report inside
 *  `<agent-message>` (its own frame says a frame-like line at column zero
 *  inside it would be forged; all 25 recorded reports, 2.1.332), so the
 *  envelope's own closing tag is the one that opens a line, and a closing
 *  tag the report quotes, indented with it, does not end it. */
const AGENT_MESSAGE_CLOSE_LINE = `\n${AGENT_MESSAGE_CLOSE}`

/** D1669: a task notification's opening tag at column zero, where the
 *  client starts every notification it joins into one prompt (D726). It
 *  bounds a notification only where the developer's text could sit before
 *  it (`notificationBoundOf`). */
const TASK_NOTIFICATION_OPEN_LINE = `\n${TASK_NOTIFICATION_OPEN}`

/** D1570: is this prompt wholly the client's, no text the developer typed?
 *  It is when it is a sequence of whole envelopes with nothing but
 *  whitespace between and around them (D726: one message can hold two
 *  results). Each piece, trimmed, is a subagent's `<agent-message>` report
 *  as agentMessageFromOf reads it (the tag, the hand-back frame, the closing
 *  tag at its end), or a task notification readTaskNotificationOf reads
 *  that ends with its closing tag; what follows the last piece is
 *  whitespace. `readNote` is that reader, passed in by a caller that has it
 *  loaded; without it no notification is one. Anything else is the
 *  developer's: hiding a developer turn is the worse error, so a prompt
 *  this cannot read whole (text between two envelopes) stays a turn of the
 *  packet.
 *
 *  A piece ends at its own envelope's closing tag, chosen by its opening
 *  (D1669): a report only at `</agent-message>` at column zero (D1663), so
 *  whatever tag its indented text quotes does not end it; a notification
 *  at any of its `</task-notification>` tags after which the rest of the
 *  prompt reads whole, so a result that quotes the tag (the client's JSON
 *  does not escape `<` or `/`, and 2.1.327's raw result escapes nothing)
 *  does not end it either. A notification never reaches past a
 *  notification opening at column zero that follows its first closing tag
 *  and then text: the developer's text between two notifications stays a
 *  turn (`notificationBoundOf`). The reader reads a notification's head, so
 *  text after a notification that itself ends in the closing tag, or a
 *  closing tag the developer types before a later notification, is read as
 *  the client's (D1669's residual).
 *
 *  D1671 (review 13-3 B1, N2): the prompt is read in one pass from its
 *  start, however many pieces it holds: no call deeper per piece, no
 *  place read twice, its time growing with the prompt's length
 *  (`envelopesWhole`). */
export function isClientEnvelope(prompt: unknown, readNote?: (p: unknown) => object | null): boolean {
  if (typeof prompt !== 'string' || prompt.trim() === '') return false
  return envelopesWhole(prompt, readNote)
}

/** The first character at or after `from` that is not whitespace (the set
 *  `trim` takes off), or the prompt's length; read in place, no slice. */
function textAt(prompt: string, from: number): number {
  const re = /\S/g
  re.lastIndex = from
  return re.exec(prompt)?.index ?? prompt.length
}

/** Where `tag` next occurs at or after `from` in `prompt`, -1 for nowhere.
 *  One pass asks with `from` only growing, so each tag's last answer is
 *  kept and the prompt is searched for it again only past that answer: the
 *  searches for one tag together cross the prompt once. */
type NextOf = (tag: string, from: number) => number
function nextOf(prompt: string): NextOf {
  const kept = new Map<string, { from: number; at: number }>()
  return (tag, from) => {
    const k = kept.get(tag)
    if (k !== undefined && k.from <= from && (k.at === -1 || k.at >= from)) return k.at
    const at = prompt.indexOf(tag, from)
    kept.set(tag, { from, at })
    return at
  }
}

/** D1669 (review 13-2 B1): how far a task notification whose first closing
 *  tag is at `first` may reach. The next notification opening at column
 *  zero bounds it only where the developer's text could sit before it:
 *  after the first closing tag, text that is not whitespace, then that
 *  opening. A raw result (Claude Code 2.1.327 and 2.1.328 carry an
 *  Agent-tool subagent's report unescaped in `<result>`) or a `<summary>`
 *  with a line that opens with the tag, and no closing tag before it, does
 *  not bound its own notification. Text after the first closing tag that
 *  is whitespace alone holds no other closing tag, so the first one is the
 *  only one to read. */
function notificationBoundOf(prompt: string, first: number, next: NextOf): number {
  const text = textAt(prompt, first + TASK_NOTIFICATION_CLOSE.length)
  const open = text === prompt.length ? -1 : next(TASK_NOTIFICATION_OPEN_LINE, text)
  return open === -1 ? prompt.length : open
}

/** D1671 (review 13-3 B1, N2): whether `prompt` is whole envelopes and
 *  whitespace, in one pass from its start. A place is reached when the
 *  text before it reads as whole envelopes and whitespace: the prompt's
 *  start, the end of a report that a reached place opens, and the end of
 *  each `</task-notification>` that a notification opened at a reached
 *  place may end at (after its opening, up to its bound). Places are
 *  reached in the order they stand, each read once: a report's end is the
 *  first column-zero closing tag after its opening, so the ends wait in
 *  order; a notification's ends are every closing tag up to the furthest
 *  bound of the notifications opened so far, since each closing tag not
 *  yet read stands after all of them. A notification's head is read once,
 *  on its text up to its first closing tag (its head ends there or
 *  before, so every end it may take gives the same reading); a quoted
 *  opening with no `<task-id>` before that tag opens nothing. The prompt
 *  is the client's when a reached place has only whitespace after it, and
 *  the developer's when no place is left to reach. */
function envelopesWhole(prompt: string, readNote: ((p: unknown) => object | null) | undefined): boolean {
  const next = nextOf(prompt)
  const reportEnds: number[] = []
  let nextReportEnd = 0
  let reach = -1
  let close = next(TASK_NOTIFICATION_CLOSE, 0)
  let at = 0
  for (;;) {
    const start = textAt(prompt, at)
    if (start === prompt.length) return true
    if (prompt.startsWith(AGENT_MESSAGE_OPEN, start)) {
      const i = next(AGENT_MESSAGE_CLOSE_LINE, start)
      const end = i === -1 ? -1 : i + AGENT_MESSAGE_CLOSE_LINE.length
      if (end !== -1 && reportEnds.at(-1) !== end && agentMessageFromOf(prompt.slice(start, end)) !== null) reportEnds.push(end)
    } else if (readNote !== undefined && prompt.startsWith(TASK_NOTIFICATION_OPEN, start)) {
      const first = next(TASK_NOTIFICATION_CLOSE, start)
      if (first !== -1 && readNote(prompt.slice(start, first + TASK_NOTIFICATION_CLOSE.length)) !== null) reach = Math.max(reach, notificationBoundOf(prompt, first, next))
    }
    const noteEnd = close !== -1 && close + TASK_NOTIFICATION_CLOSE.length <= reach ? close + TASK_NOTIFICATION_CLOSE.length : -1
    const reportEnd = nextReportEnd < reportEnds.length ? reportEnds[nextReportEnd]! : -1
    if (noteEnd === -1 && reportEnd === -1) return false
    if (noteEnd !== -1 && (reportEnd === -1 || noteEnd < reportEnd)) {
      at = noteEnd
      close = next(TASK_NOTIFICATION_CLOSE, at)
    } else {
      at = reportEnd
      nextReportEnd++
      if (close !== -1 && close < at) close = next(TASK_NOTIFICATION_CLOSE, at)
    }
  }
}

/** A prompt's row, staged as the hook stages it (and as the drain stages a
 *  prompt that waited out an outage, at its moment). A prompt that is the
 *  client's envelope is marked with its kind (D1570): a row of the journal
 *  like any prompt, but no developer turn. */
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
    ...(isClientEnvelope(message, readNote) ? { kind: CLIENT_ENVELOPE_KIND } : {}),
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
