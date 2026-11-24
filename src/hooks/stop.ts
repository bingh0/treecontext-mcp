/**
 * Stop hook (C4): captures the assistant's final response of a turn.
 *
 * Before this hook existed, assistant prose was never captured at all (only
 * user messages and tool-event previews were staged), so the journal indexed
 * fragments of a conversation rather than its conclusions. Claude Code fires
 * `Stop` once per turn. The turn's text is the payload's own
 * `last_assistant_message` when it carries one (D249): at Stop time the
 * session transcript does not yet hold the turn that just ended, so
 * reading `transcript_path` captured the PREVIOUS turn's text and the
 * session's final answer never at all (live probe, Claude Code 2.1.293
 * headless, 2026-10-08 — every Stop row of five runs held the prior
 * turn). Only a payload without the field (an older platform) falls back
 * to the transcript, extracting its last assistant TEXT content block
 * (never a tool_use block). Either way the text is staged with role
 * 'assistant' and no `tool_name` — the same (role, tool_name) shape
 * `indexTextFor` (C2) already uses to distinguish real assistant prose from
 * a post-tool-use preview, and the shape `ingestion.ts` uses to attach the
 * `event: "response"` metadata marker.
 *
 * Repeated Stop fires for the same turn (or a Stop with no new text) stage
 * identical content; FlatStore's existing content-fingerprint dedup (see
 * flat-store.ts `insert`) is what prevents double-capture, not this hook.
 */
import { noteBackgroundTasks } from './background-tasks.js'
import { listedWorkflowTasksOf } from '../workflow-runs.js'
import { doorWaitOf, outageWaitOf, admitsByWrite, type DoorWait } from './door-wait.js'
import { admitByWrite, admissionRefusal, takeAdmissionRefusal } from './admission.js'
import { eventNowSec } from './replay-context.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { DatabaseSync } from 'node:sqlite'
import { resolveDbPath, writeStaging, parseHookInput, isDirectInvocation, openHookDb, STOP_GUARD_TIMEOUT_MS, storeRefusesWrites, HOOK_STARTED_AT, hookDeadlineLeft } from './shared.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'
import { checkpointDue, bookmarkRequest, markBookmarkAsked, hookNowSec, type CheckpointDue } from '../checkpoints.js'
import { workerLaneOf, type LegRegistration } from '../persistence/leg-registry.js'
import type { WorkerAtStop } from './stop-worker.js'
import { isCodexHook } from './hook-client.js'
import { stageNoResultCalls } from './codex-calls.js'
import { TURN_INTERRUPTED_KIND, interruptedTurnText } from '../persistence/capture-marks.js'

/**
 * Stale-recapture guard: `extractLastAssistantText` deliberately scans past
 * text-free turns (pure tool runs, interrupts) to an EARLIER turn's text,
 * and a re-fired payload's `last_assistant_message` repeats the text it
 * carried before; the guard compares whichever source supplied the text
 * (D249). Since D2 shrank the store-side dedup from global to a 300s capture-time
 * window, a re-fire more than 300s later would insert a duplicate node
 * asserting the assistant said the same thing at a new timestamp. Compare
 * against the newest staged assistant response for this session (processed
 * or not — processed rows are retained ~24h) and skip identical content.
 * Best-effort: any error means "not a duplicate".
 */
export function isStaleRecapture(dbPath: string, sessionId: string | undefined, text: string, source: TextSource = 'payload'): boolean {
  if (!sessionId) return false
  let db: DatabaseSync | null = null
  try {
    // Through the one opener, at the GUARD budget (1 s by the clock from
    // here): this hook opens the store twice (this guard, then
    // writeStaging's write), and the two budgets sum against the
    // platform's kill — the full write budget here made the worst case
    // 16s, converting a duplicate-capture risk into total capture loss
    // (pass-2 review 2026-08-15).
    db = openHookDb(dbPath, { readonly: true, timeoutMs: STOP_GUARD_TIMEOUT_MS })
    return staleOn(db, sessionId, text, source)
  } catch {
    return false
  } finally {
    if (db) db.close()
  }
}

type TextSource = 'payload' | 'transcript'

function staleOn(db: DatabaseSync, sessionId: string, text: string, source: TextSource): boolean {
  // A re-fired Stop repeats the main agent's own previous response with no
  // new turn between: stale only when the newest main reply staged for the
  // session reads the same AND no developer turn (a prompt, a task
  // notification) was staged after it. Text read from the transcript (the
  // fallback, D249) is stale whatever came after: at Stop time the
  // transcript still ends at the previous turn, whose prompt is always
  // staged after its reply (G-2, D1101). A subagent's report is not the main
  // agent's turn (its row carries the agent id), and the same words in a
  // later turn ("Waiting for the workflow.") are a new reply. A staging
  // table from before the writer columns (027) cannot tell a subagent's
  // report apart: the newest response there.
  const newest = (mainOnly: boolean): { id: number; content: string } | undefined => db
    .prepare(
      `SELECT id, content FROM staging
       WHERE session_id = ? AND role = 'assistant' AND tool_name IS NULL${mainOnly ? ' AND agent_id IS NULL' : ''}
       ORDER BY id DESC LIMIT 1`,
    )
    .get(sessionId) as { id: number; content: string } | undefined
  try {
    let row: { id: number; content: string } | undefined
    try { row = newest(true) } catch { row = newest(false) }
    if (row === undefined || row.content !== text) return false
    const turnSince = db.prepare("SELECT 1 FROM staging WHERE session_id = ? AND role = 'user' AND id > ? LIMIT 1").get(sessionId, row.id)
    return source === 'transcript' || turnSince === undefined
  } catch {
    return false
  }
}

/** The guard read, once: the stale-recapture check and the checkpoint
 *  check share ONE read-only open at the guard budget, so the second duty
 *  adds no term to the guard+write sum the platform kill budget pins. */
type Guard = { stale: boolean; due: CheckpointDue | null; worker: WorkerAtStop | null }

function guardRead(
  dbPath: string, sessionId: string, text: string | null, checkpoint: boolean, source: TextSource = 'payload',
): Guard | Promise<Guard> {
  let db: DatabaseSync | null = null
  let handedOn = false
  try {
    db = openHookDb(dbPath, { readonly: true, timeoutMs: STOP_GUARD_TIMEOUT_MS })
    // One wait for the whole guard: the connection's deadline is the
    // guard's 1 s from its open, by the clock, shared by every read on it,
    // so a store another process holds answers this probe at the deadline
    // and every read after it one short try (the guard's reads never
    // stack past the platform's kill with the write behind).
    db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()
    const stale = text !== null && staleOn(db, sessionId, text, source)
    // A worker's stop (D295) is read on the same guard connection, so a
    // locked store costs the worker read no wait of its own. Its lane first:
    // only a worker's stop loads the rest of what it reads (stop-worker.ts,
    // #65), and the guard stays synchronous for every other stop.
    let leg: LegRegistration | null = null
    try { leg = workerLaneOf(db, sessionId) } catch { leg = null }
    if (leg) {
      handedOn = true
      return workerGuard(db, leg, sessionId, stale, checkpoint)
    }
    return { stale, due: checkpoint ? dueOn(db, sessionId) : null, worker: null }
  } catch {
    return { stale: false, due: null, worker: null }
  } finally {
    if (db && !handedOn) db.close()
  }
}

/** The bookmark check on the guard's connection (D156, D207). */
function dueOn(db: DatabaseSync, sessionId: string): CheckpointDue | null {
  try { return checkpointDue(db, sessionId, hookNowSec()) } catch (err) {
    // A store too old for the checkpoint reads (no nodes, no
    // session_key): no bookmark is asked for, capture goes on.
    dbg('hook:stop', 'checkpoint check skipped', { error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/** The guard's read of a worker's lane (D295), on the guard's connection,
 *  which it closes: a read that fails is no worker, as before, and the
 *  bookmark check then reads as for any stop. */
async function workerGuard(db: DatabaseSync, leg: LegRegistration, sessionId: string, stale: boolean, checkpoint: boolean): Promise<Guard> {
  try {
    let worker: WorkerAtStop | null = null
    try {
      const { workerAtStopOf } = await import('./stop-worker.js')
      worker = workerAtStopOf(db, leg)
    } catch { worker = null }
    return { stale, due: checkpoint && worker === null ? dueOn(db, sessionId) : null, worker }
  } catch {
    return { stale: false, due: null, worker: null }
  } finally { db.close() }
}

/** True the first time this session reports an unwritable bookmark: an
 *  exclusive-create of a mark file in the temp directory, keyed by the
 *  payload's session id. */
function firstReport(sessionId: string): boolean {
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, '_')
  try {
    writeFileSync(join(tmpdir(), `treecontext-bookmark-unwritable-${safe}`), String(Date.now()), { flag: 'wx', mode: 0o600 })
    return true
  } catch (err) {
    // Already reported, or a temp directory that takes no files — in the
    // second case silence is the lesser failure than a report every stop.
    void err
    return false
  }
}

interface TranscriptContentBlock {
  type?: string
  text?: string
  name?: string
  input?: Record<string, unknown>
}

interface TranscriptEntry {
  type?: string
  message?: {
    role?: string
    content?: TranscriptContentBlock[] | string
  }
}

/**
 * Scan a Claude Code JSONL transcript backward for the last assistant TEXT
 * content block. Tool_use blocks (and any other block type) are skipped;
 * scanning continues past assistant entries whose content is text-free
 * (e.g. a pure tool-call turn) until a text block or the start of the file
 * is reached. Returns null if the file is unreadable, empty, or contains no
 * assistant text at all.
 */
export function extractLastAssistantText(transcriptPath: string): string | null {
  for (const content of assistantContentsNewestFirst(transcriptPath)) {
    if (typeof content === 'string') {
      if (content.trim()) return content
      continue
    }
    if (!Array.isArray(content)) continue

    for (let j = content.length - 1; j >= 0; j--) {
      const block = content[j]
      if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        return block.text
      }
    }
  }
  return null
}

/** The client's hand-back tool: on Claude Code 2.1.271 and later, in auto
 *  mode, a subagent delivers its report through a `SubagentHandback` tool
 *  call "rather than returning it as text" (hooks reference, read
 *  2026-11-02); SubagentStop's `last_assistant_message` then holds its
 *  closing text, if any, which is not the report. */
export const HANDBACK_TOOL = 'SubagentHandback'

/**
 * The report a subagent handed back through the client's tool in the
 * finish just ended: the `message` of the newest `SubagentHandback` call
 * after the newest prompting user turn (a user entry that is not a tool
 * result: the prompt, or the message that resumed the subagent), or null
 * when that finish made none, its message is blank, or the file is
 * unreadable. The scan stops at that turn: a subagent resumed and
 * finished again with text alone must not be summarised by the hand-back
 * of its earlier finish (review of 2026-11-02). The newest call within
 * the finish, because a hand-back a hook denied is made again.
 */
export function extractHandbackReport(transcriptPath: string): string | null {
  for (const entry of entriesNewestFirst(transcriptPath)) {
    const content = entry.message?.content
    if (entry.type === 'user' || entry.message?.role === 'user') {
      if (isPromptingTurn(content)) return null
      continue
    }
    if (entry.type !== 'assistant' && entry.message?.role !== 'assistant') continue
    if (!Array.isArray(content)) continue
    for (let j = content.length - 1; j >= 0; j--) {
      const block = content[j]
      if (block?.type !== 'tool_use' || block.name !== HANDBACK_TOOL) continue
      const message = block.input?.['message']
      return typeof message === 'string' && message.trim() ? message : null
    }
  }
  return null
}

/** A user entry that prompts the subagent (its task, or the message
 *  that resumed it) rather than carrying a tool's result back. */
function isPromptingTurn(content: TranscriptContentBlock[] | string | undefined): boolean {
  if (typeof content === 'string') return content.trim() !== ''
  if (!Array.isArray(content)) return false
  return content.some((b) => b?.type !== 'tool_result')
}

/** Each assistant entry's content in the transcript, newest first; an
 *  unreadable file or a line that is not JSON yields nothing for it. */
function* assistantContentsNewestFirst(transcriptPath: string): Generator<TranscriptContentBlock[] | string | undefined> {
  for (const entry of entriesNewestFirst(transcriptPath)) {
    if (entry.type !== 'assistant' && entry.message?.role !== 'assistant') continue
    yield entry.message?.content
  }
}

/** The transcript's JSONL entries, newest first; an unreadable file
 *  yields nothing and a line that is not JSON is skipped. */
function* entriesNewestFirst(transcriptPath: string): Generator<TranscriptEntry> {
  let raw: string
  try {
    raw = readFileSync(transcriptPath, 'utf8')
  } catch {
    return
  }
  const lines = raw.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim()
    if (!line) continue
    let entry: TranscriptEntry
    try {
      entry = JSON.parse(line) as TranscriptEntry
    } catch {
      continue
    }
    yield entry
  }
}

/**
 * The turn's text and where it came from (D249). The payload's
 * `last_assistant_message`, when it is a non-blank string, is the turn
 * that just ended; the transcript is read only when the payload carries
 * no such field (or a blank one), because at Stop time the transcript
 * still ends at the previous turn.
 */
export function turnText(input: Record<string, unknown>): { text: string; source: 'payload' | 'transcript' } | null {
  const fromPayload = input['last_assistant_message']
  if (typeof fromPayload === 'string' && fromPayload.trim() !== '') return { text: fromPayload, source: 'payload' }
  const transcript = input['transcript_path']
  if (typeof transcript !== 'string' || transcript === '') return null
  const fromTranscript = extractLastAssistantText(transcript)
  return fromTranscript ? { text: fromTranscript, source: 'transcript' } : null
}

/**
 * D408, D410: a Codex turn's end, for a hook whose command names Codex. At
 * `Stop` the turn's last reply is staged from the payload's
 * `last_assistant_message`, never from Codex's transcript (its format is
 * no stable interface); at `Interrupt`, which fires no Stop, the turn is
 * staged as interrupted, a capture-gap entry naming its reply as not
 * captured, and no assistant text is written. Either way every call of the
 * main thread Codex reported no result for is staged. The hook prints
 * Codex nothing: no bookmark ask and no send-back on Codex (D410, deferred
 * to 0.1.0-beta.5), since Codex honours a Stop block and `codex exec`
 * prints only the last reply, which the block's extra turn would replace.
 */
/** The Interrupt hook's own budget from its start: Codex's ceiling for
 *  the event is 3 s, process start and the ledger write included. */
export const INTERRUPT_BUDGET_MS = 1500

export function codexTurnEnd(input: Record<string, unknown>): void {
  const sessionId = typeof input['session_id'] === 'string' ? input['session_id'] : null
  const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
  const at = Date.now() / 1000
  if (input['hook_event_name'] === 'Interrupt') {
    // Codex gives an Interrupt hook 1 s by default and 3 s at most (its
    // hooks documentation, read 2026-11-10; install asks for the 3), and
    // kills it there. Both writes share one deadline well inside that, so
    // a busy store costs a gap-ledger line (D314), never a silent kill.
    const deadlineAt = HOOK_STARTED_AT + INTERRUPT_BUDGET_MS
    const turnId = typeof input['turn_id'] === 'string' ? input['turn_id'] : null
    writeStaging(dbPath, { sessionId, role: 'assistant', content: interruptedTurnText(turnId), timestamp: at, priority: 2, kind: TURN_INTERRUPTED_KIND }, undefined, { deadlineAt })
    stageNoResultCalls(dbPath, sessionId, null, at, deadlineAt)
    return
  }
  const said = input['last_assistant_message']
  const text = typeof said === 'string' && said.trim() !== '' ? said.substring(0, STORE_SAFETY_CAP) : null
  if (text && !isStaleRecapture(dbPath, sessionId ?? undefined, text)) {
    writeStaging(dbPath, {
      sessionId, role: 'assistant', content: text, timestamp: at, priority: 2,
      indexLen: Math.min(activeIndexCap('assistant'), text.length),
    })
  }
  stageNoResultCalls(dbPath, sessionId, null, at)
}

/** A stop that waited out an outage whole (D564), replayed by the drain at
 *  its moment: its turn's text staged as the stop would have staged it. The
 *  bookmark the stop might have asked for is not asked: its moment passed. */
export function stageStopText(input: Record<string, unknown>, at: number, extra?: Record<string, unknown>): void {
  // The turn's text as the hook read it at receipt (D653): the transcript
  // goes on past the turn, so a stop held before that text was kept with it
  // reads it again only where it was kept without (an older ledger line).
  // A stop kept with `text: null` read none at receipt: none is staged now.
  if (extra !== undefined && extra['text'] === null) return
  const kept = typeof extra?.['text'] === 'string' ? extra['text'] : null
  const text = kept !== null ? { text: kept } : turnText(input)
  if (!text) return
  const capped = text.text.substring(0, STORE_SAFETY_CAP)
  writeStaging(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), {
    sessionId: typeof input['session_id'] === 'string' ? input['session_id'] : null,
    role: 'assistant', content: capped, timestamp: at, priority: 2,
    indexLen: Math.min(activeIndexCap('assistant'), capped.length),
  })
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const input = preParsed ?? parseHookInput()
    if (isCodexHook()) {
      codexTurnEnd(input)
      process.exit(0)
      return
    }
    const { session_id, cwd } = input

    const text = turnText(input)
    dbg('hook:stop', 'invoked', { sessionId: session_id ?? null, cwd: cwd ?? null, source: text?.source ?? null })
    if (!text) dbg('hook:stop', 'no assistant text in the payload or the transcript — nothing to capture')

    const dbPath = resolveDbPath(cwd)
    // D653: the stop's moment is its arrival, read once, before the store is
    // met; its row carries it whether it is written now or waits.
    const at = eventNowSec()
    const capped = text ? text.text.substring(0, STORE_SAFETY_CAP) : null
    // D564: a store that cannot be written now keeps the stop whole beside
    // it for the drain to write when it can, with the turn's text the hook
    // read now (the transcript goes on past this turn); the agent stops as
    // usual. D163 still holds: a bookmark due then cannot be written, and the
    // developer is told so once per session (read from the store where it
    // can still be read), the agent never asked. The store is not tried
    // ahead of the stop's own row: that write tells an outage (admission.ts).
    const live = typeof session_id === 'string' && session_id !== ''
    const kept = async (refusal: string, wait: DoorWait | null): Promise<void> => {
      // Keeping it loads the ledger's graph, only now (door-hold.ts, #65).
      const { waitAtDoor, holdAtOutage } = await import('./door-hold.js')
      // No text read at receipt is kept as such (`text: null`), so the replay
      // tells it from an older line kept without the field.
      const extra = capped !== null ? { text: capped, source: text!.source } : { text: null }
      if (wait?.outage !== undefined) waitAtDoor(dbPath, input, { hook: 'stop', shape: 'whole', at, wait, ...(extra ? { extra } : {}) })
      else holdAtOutage(dbPath, input, { hook: 'stop', at, refusal, wait, ...(extra ? { extra } : {}) })
      let due = false
      try { due = (await guardRead(dbPath, session_id as string, null, input.stop_hook_active !== true)).due?.due === true } catch { /* unreadable: nothing said */ }
      if (due && firstReport(session_id as string)) {
        process.stdout.write(JSON.stringify({
          systemMessage: `treecontext: a bookmark was due but could not be written — ${storeRefusesWrites(dbPath) ?? refusal}. The agent stops as usual; this is reported once per session. Run \`treecontext doctor\`.`,
        }) + '\n')
      }
    }
    let wait: DoorWait | null = null
    if (live) {
      wait = outageWaitOf(dbPath, session_id)
      if (wait?.outage !== undefined) {
        await kept(wait.outage, wait)
        process.exit(0)
        return
      }
      if (admitsByWrite()) admitByWrite()
    }
    try {
      await stopAt(input, dbPath, at, capped, text)
    } finally {
      const refusal = takeAdmissionRefusal()
      if (refusal !== null && live) await kept(refusal, wait)
    }
  } catch (error) {
    if (error instanceof Error) {
      console.error(error.message)
    }
  }
  process.exit(0)
}

/** The stop as the live hook handles it, once the store is met. Returns as
 *  soon as the store refuses the stop's own row (admission.ts): the caller
 *  then keeps the stop whole. */
async function stopAt(input: Record<string, unknown>, dbPath: string, at: number, capped: string | null, text: ReturnType<typeof turnText>): Promise<void> {
  {
    const session_id = typeof input['session_id'] === 'string' ? input['session_id'] : null
    // Never block twice (D163): a stop the platform marks as already
    // continuing because of this hook is never asked again.
    const askable = input.stop_hook_active !== true
    // Synchronous for any stop but a worker's (guardRead), so an ordinary
    // stop stages its row in the same turn as before.
    const read = session_id
      ? guardRead(dbPath, session_id, capped, askable, text?.source)
      : { stale: false, due: null, worker: null }
    const guard = read instanceof Promise ? await read : read
    if (guard.worker && typeof session_id === 'string') {
      await (await import('./stop-worker.js')).workerStop(input, dbPath, session_id, guard.worker, guard.stale ? null : capped, at)
      return
    }

    // Second duty (D156, D207), decided before the write so the ask can
    // be recorded on the capture's own connection.
    const due = guard.due?.due ? guard.due : null
    const refusal = due ? storeRefusesWrites(dbPath) : null
    const nowSec = hookNowSec()
    const recordAsk = due && refusal === null && session_id
      ? (db: Parameters<typeof markBookmarkAsked>[0]) => markBookmarkAsked(db, session_id, nowSec)
      : undefined

    // First duty: capture the response. The second duty never displaces it.
    let asked = false
    if (capped && guard.stale) {
      dbg('hook:stop', 'stale recapture of prior turn text — skipping')
    } else if (capped) {
      writeStaging(dbPath, {
        sessionId: session_id,
        role: 'assistant',
        content: capped,
        timestamp: at,
        priority: 2,
        indexLen: Math.min(activeIndexCap('assistant'), capped.length),
      }, recordAsk ? (db) => { recordAsk(db); asked = true } : undefined)
      // Refused by an outage before anything of it landed (admission.ts):
      // the whole stop waits beside the store; no bookmark is asked.
      if (admissionRefusal() !== null) return
    }
    if (recordAsk && !asked) {
      // Nothing was captured this stop, so no write connection is open:
      // the ask still gets its mark, or the next stop would ask again.
      let db: DatabaseSync | null = null
      // A later phase behind the guard and a staging write that may have
      // waited its whole budget: what is left of the hook's, never a fresh
      // 7 s (a write-locked store measured 14 s here with one).
      try { db = openHookDb(dbPath, { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) }); recordAsk(db) } catch (err) {
        dbg('hook:stop', 'bookmark ask mark FAILED', { error: err instanceof Error ? err.message : String(err) })
      } finally { if (db) db.close() }
    }

    // D487: the client's list of background tasks at this stop: a workflow
    // launch it no longer names is no run a new subagent joins.
    // At a store this build's door cannot act on yet (door-wait.ts), the
    // list waits, the turn's text staged above.
    if (listedWorkflowTasksOf(input) !== null && typeof session_id === 'string' && session_id !== '') {
      const wait = doorWaitOf(dbPath, session_id)
      if (wait !== null) (await import('./door-hold.js')).waitAtDoor(dbPath, input, { hook: 'stop', shape: 'door', at, wait })
      else noteBackgroundTasks(dbPath, input, at)
    } else noteBackgroundTasks(dbPath, input, at)
    if (admissionRefusal() !== null) return

    if (due && refusal === null) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: bookmarkRequest(due) }) + '\n')
    } else if (due && session_id && firstReport(session_id)) {
      // Reported once per session (D163), and the agent stops: no block.
      // The once-mark lives outside the store, which is the thing that
      // cannot be written.
      process.stdout.write(JSON.stringify({
        systemMessage: `treecontext: a bookmark was due but could not be written — ${refusal}. The agent stops as usual; this is reported once per session. Run \`treecontext doctor\`.`,
      }) + '\n')
    }
  }
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) {
  void main()
}
