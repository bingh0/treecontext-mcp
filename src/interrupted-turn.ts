/**
 * An interrupted turn of Claude Code (D1816 to D1820): what the client's
 * transcript shows of it, and the words the journal keeps. Pure: the hook
 * (hooks/interrupt.ts) reads the file, waits and writes.
 *
 * Claude Code's `Interrupt` event (from 2.1.335) names the session and the
 * prompt, never a call. What was stopped is in the client's transcript,
 * recorded at 2.1.358 (tests/fixtures/claude-code-hooks/2.1.358): the
 * assistant message with the call; a `user` line with the call's result,
 * which the client writes itself (`toolDenialKind`, `toolCallEnded`); and a
 * closing `user` line whose `interruptedMessageId` names that message. The
 * client also closes a turn with that line and no id, and names a message no
 * line of which it wrote (an Esc before the reply's first line): both counted
 * in the client's own transcripts, neither in a recording kept here. None of
 * the keys is documented: a client that drops them leaves the entry saying
 * less, never something else.
 *
 * WHICH calls: every call of the interrupted message, whatever its result
 * line says (the hook then leaves out the ones the journal holds an entry
 * for). Never "the calls marked as denied": that mark also sits on a call a
 * permission rule or auto mode refused, which the interrupt did not stop,
 * and a call refused for its input has none. Earlier messages' batches had
 * completed, so their calls are not looked at.
 */
import { INTERRUPTED_TURN_KIND } from './run-kinds.js'

export { INTERRUPTED_TURN_KIND }

/** How the transcript shows a call of the interrupted message ended:
 *  - `running`: the client says it was stopped during its run;
 *  - `before`: the client says it was stopped before it ran;
 *  - `stopped`: the client marks it as denied or cancelled with a word that
 *    does not say whether it had started;
 *  - `refused`: refused before it ran, by a rule or by auto mode: not the
 *    interrupt's doing;
 *  - `error`: an error with no mark: refused for its input, or failed;
 *  - `ended`: an ordinary result, the call over before the interrupt;
 *  - `none`: no result line. */
export type CallEnding = 'running' | 'before' | 'stopped' | 'refused' | 'error' | 'ended' | 'none'

export interface InterruptedCall {
  id: string
  name: string
  input: unknown
  /** The call's own moment, unix seconds, or null where its line has none. */
  at: number | null
  ending: CallEnding
  /** The client's word for it, where it gave one. */
  word: string | null
}

export interface InterruptedTurnRead {
  /** The transcript shows the turn's closing line, the last the client writes
   *  of the turn: there is nothing more to wait for. */
  closed: boolean
  /** `closed`, and the whole of the interrupted message is in what was read,
   *  so no call of it is missing here. */
  whole: boolean
  calls: InterruptedCall[]
}

/** The `toolCallEnded` of a call cut while it ran (recorded, 2.1.358). */
const STOPPED_DURING_RUN = 'stopped_during_run'
/** The `toolCallEnded` of a call that never ran, one that waited for another
 *  of its batch: the other value of the 2.1.358 client's string table,
 *  counted in its transcripts, in no recording kept here. */
const STOPPED_BEFORE_RUN = 'stopped_before_run'

/** The `toolDenialKind`s of a call refused before it ran, by something that
 *  is not the interrupt: from the 2.1.358 client's own string table, where
 *  they stand beside `user-rejected`, `cancelled` and `interrupted`; not one
 *  of the four is in a recording kept here. */
const REFUSED_KINDS: ReadonlySet<string> = new Set(['permission-rule', 'automode-blocked', 'automode-parsing-error', 'automode-unavailable'])

type Row = Record<string, unknown>
const isObj = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const blocksOf = (r: Row): Row[] => {
  const c = isObj(r['message']) ? r['message']['content'] : null
  return Array.isArray(c) ? c.filter(isObj) : []
}
/** One API message is several lines of the transcript, one per block. */
const messageOf = (r: Row): string | null => (isObj(r['message']) ? text(r['message']['id']) : null) ?? text(r['uuid'])
const callsIn = (r: Row): Row[] => (r['type'] === 'assistant' ? blocksOf(r).filter((b) => b['type'] === 'tool_use' && text(b['id']) !== null && text(b['name']) !== null) : [])
/** The line the client closes an interrupted turn with: it names the message,
 *  or is the client's own (`rowSource`) with these words, which a developer
 *  could type too. */
const closes = (r: Row): boolean => r['type'] === 'user' && (text(r['interruptedMessageId']) !== null
  || (r['rowSource'] === 'harness' && blocksOf(r).some((b) => b['type'] === 'text' && String(b['text']).startsWith('[Request interrupted by user'))))
const resultsIn = (r: Row): Row[] => (r['type'] === 'user' ? blocksOf(r).filter((b) => b['type'] === 'tool_result' && text(b['tool_use_id']) !== null) : [])

/**
 * The interrupted turn `promptId` as a transcript's text shows it.
 * `fromStart`: the text begins at the file's first line (else it is the
 * file's tail, whose first lines may lie inside the turn).
 *
 * The message is the one the closing line names; with no closing line yet, or
 * one that names none, the turn's last assistant message that makes a call,
 * else its last assistant message.
 */
export function readInterruptedTurn(transcript: string, promptId: string, fromStart: boolean): InterruptedTurnRead {
  const rows: Row[] = []
  for (const line of transcript.split('\n')) {
    if (line === '') continue
    let r: unknown
    try { r = JSON.parse(line) } catch { continue }
    if (isObj(r) && (r['type'] === 'user' || r['type'] === 'assistant') && r['isSidechain'] !== true) rows.push(r)
  }
  // Only `user` lines name their prompt: an assistant line is of the turn of
  // the user line before it, or, at a tail's head, of the first one after.
  let prompt = text(rows.find((r) => r['type'] === 'user' && text(r['promptId']) !== null)?.['promptId'])
  const inTurn = rows.map((r) => {
    if (r['type'] === 'user') prompt = text(r['promptId']) ?? prompt
    return prompt === promptId
  })
  const turn = rows.filter((_, i) => inTurn[i])
  const closing = turn.filter(closes).at(-1)
  const target = text(closing?.['interruptedMessageId'])
    ?? messageOf(turn.filter((r) => callsIn(r).length > 0).at(-1) ?? turn.filter((r) => r['type'] === 'assistant').at(-1) ?? {})
  const first = target === null ? -1 : rows.findIndex((r) => r['type'] === 'assistant' && messageOf(r) === target)
  // The whole of the message is in what was read: the file's start, or an
  // earlier message's line before it. Never a `user` line: the client writes
  // text lines of its own after a call's line too, and a call's result before
  // the next call's line of the same message, so one shows no beginning. A
  // message with no line in what was read stands nowhere, or before it: an
  // assistant line between there and the closing line shows it was not cut.
  const before = first !== -1 ? first : closing !== undefined ? rows.indexOf(closing) : 0
  const startSeen = fromStart || rows.slice(0, before).some((r) => r['type'] === 'assistant')
  const results = new Map<string, { row: Row; block: Row; alone: boolean }>()
  for (const row of rows) {
    const found = resultsIn(row)
    for (const block of found) results.set(String(block['tool_use_id']), { row, block, alone: found.length === 1 })
  }
  const calls = new Map<string, InterruptedCall>()
  for (const r of rows) {
    if (target === null || messageOf(r) !== target) continue
    const ms = Date.parse(String(r['timestamp']))
    for (const b of callsIn(r)) {
      const id = String(b['id'])
      const res = results.get(id)
      calls.set(id, { id, name: String(b['name']), input: b['input'], at: Number.isFinite(ms) ? ms / 1000 : null, ...endingOf(res) })
    }
  }
  return { closed: closing !== undefined, whole: closing !== undefined && startSeen, calls: [...calls.values()] }
}

function endingOf(res: { row: Row; block: Row; alone: boolean } | undefined): Pick<InterruptedCall, 'ending' | 'word'> {
  if (res === undefined) return { ending: 'none', word: null }
  // The marks sit on the line: a line that carried several results would
  // not say whose they are (none is recorded).
  const ended = res.alone ? text(res.row['toolCallEnded']) : null
  const denial = res.alone ? text(res.row['toolDenialKind']) : null
  if (ended === STOPPED_DURING_RUN) return { ending: 'running', word: ended }
  if (ended === STOPPED_BEFORE_RUN) return { ending: 'before', word: ended }
  if (denial !== null && REFUSED_KINDS.has(denial)) return { ending: 'refused', word: denial }
  if (ended !== null || denial !== null) return { ending: 'stopped', word: ended ?? denial }
  return res.block['is_error'] === true ? { ending: 'error', word: null } : { ending: 'ended', word: null }
}

/** A word of the client's, quoted, cut to 40 characters. */
const quoted = (w: string): string => JSON.stringify(w.slice(0, 40))

/** The line a call's entry carries after its input. The client's own result
 *  text is never copied: it says the call was rejected, of a call that ran. */
export function interruptedCallLine(c: Pick<InterruptedCall, 'ending' | 'word'>): string {
  switch (c.ending) {
    case 'running': return 'Result: none. The turn was interrupted while this call was running (Claude Code\'s transcript says so); what it had done by then is not known.'
    case 'before': return 'Result: none. The turn was interrupted before this call ran (Claude Code\'s transcript says so).'
    case 'stopped': return `Result: none. The turn was interrupted; Claude Code's transcript marks this call ${quoted(c.word ?? '')} and does not say whether it had started.`
    case 'refused': return `Result: none. Claude Code refused this call before it ran (${quoted(c.word ?? '')} in its transcript); the interrupt did not stop it.`
    case 'error': return 'Result: none in the journal. Claude Code\'s transcript gives this call an error and does not say whether it ran: refused before it ran, or failed with its own event not received by the journal.'
    case 'ended': return 'Result: none in the journal. Claude Code\'s transcript shows this call ended before the turn was interrupted; its own event had not reached the journal.'
    case 'none': return 'Result: none on record when the turn was interrupted; whether this call had started is not known.'
  }
}

/** The client's three words for an interrupt, as its event gives them. */
export interface InterruptWords { source: string | null; reason: string | null; via: string | null }

export function interruptWordsOf(input: Record<string, unknown>): InterruptWords {
  const word = (k: string): string | null => text(input[k])?.slice(0, 40) ?? null
  return { source: word('source'), reason: word('reason'), via: word('via') }
}

/** What the turn's line says of the calls: nothing was read yet; nothing can
 *  be read, and why; or what a read showed (`whole`: InterruptedTurnRead)
 *  with the calls the journal holds an entry of this interrupt's for.
 *  `partial` says why: the turn's closing line was not there (`closed`
 *  false), or the interrupted message may begin before what was read. */
export type CallsKnown =
  | { read: 'not-yet' }
  | { read: 'never'; why: string }
  | { read: 'partial' | 'whole'; closed: boolean; calls: ReadonlyArray<Pick<InterruptedCall, 'id' | 'name' | 'ending'>> }

/** The endings of a call the interrupt left with no result. The others were
 *  over without it: refused, in error, or ended. */
const STOPPED: ReadonlySet<CallEnding> = new Set(['running', 'before', 'stopped', 'none'])

/** The ids of the calls the interrupt stopped, as the line's row keeps them
 *  (`stopped_calls`): never a call its text says the interrupt did not stop. */
export function stoppedCallsOf(k: CallsKnown): string[] {
  return 'calls' in k ? k.calls.filter((c) => STOPPED.has(c.ending)).map((c) => c.id) : []
}

/** What the line says of each way a call ended, in this order. */
const GROUPS: ReadonlyArray<readonly [CallEnding, string]> = [
  ['running', 'Stopped while running'],
  ['before', 'Stopped before it ran'],
  ['stopped', 'Stopped with it, whether it had started not known'],
  ['none', 'No result on record'],
  ['refused', 'Refused before it ran, not stopped by the interrupt'],
  ['error', 'In error, whether it ran not known'],
  ['ended', 'Over before the interrupt, its result not in the journal'],
]

function callsSentence(k: CallsKnown): string {
  const missing = 'so a call it stopped may be missing here.'
  if (k.read === 'not-yet') return `Claude Code's transcript had not been read for the calls when this was written, ${missing}`
  if (k.read === 'never') return `${k.why}, ${missing}`
  const named = GROUPS.map(([ending, words]) => [words, k.calls.filter((c) => c.ending === ending)] as const)
    .filter(([, calls]) => calls.length > 0)
    .map(([words, calls]) => `${words}: ${calls.map((c) => `${c.name} (${c.id})`).join(', ')}.`).join(' ')
  if (k.read === 'whole') return named === '' ? 'No call was stopped with it.' : named
  const why = k.closed ? 'What was read of Claude Code\'s transcript, its end, may not hold the whole of the interrupted message'
    : 'Claude Code\'s transcript did not show the end of the turn when it was read'
  return `${named === '' ? '' : `${named} `}${why}, ${missing}`
}

/** The interrupted turn's line. Not a `[capture gap]` marker, although the
 *  reply it had begun is a known loss: a gap row counts as capture debt for
 *  good, and an interrupt is an everyday key. The line says the loss. */
export function interruptedTurnLine(o: { promptId: string | null; words: InterruptWords; at: number; calls: CallsKnown }): string {
  const { source, reason, via } = o.words
  const who = source === 'user' && via === 'terminal' ? 'the developer interrupted this turn' : 'this turn was interrupted'
  const said = [source !== null ? `source ${source}` : '', reason !== null ? `reason ${reason}` : '', via !== null ? `via ${via}` : ''].filter((s) => s !== '')
  const about = [o.promptId !== null ? `prompt ${o.promptId}` : 'no prompt named', said.length > 0 ? `Claude Code says: ${said.join(', ')}` : ''].filter((s) => s !== '')
  return `treecontext: ${who} at ${new Date(o.at * 1000).toISOString()} (${about.join('; ')}). ${callsSentence(o.calls)} `
    + 'Any reply it had begun is missing here: Claude Code\'s event does not carry it.'
}
