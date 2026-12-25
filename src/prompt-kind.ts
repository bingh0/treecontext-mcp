/**
 * Whose words a prompt is, read from its text alone (D1570, D1754, D1767,
 * D1774): the client's envelope, a message another Claude session sent, or
 * the developer's. A leaf beside door-tools.ts, whose table it scans: the
 * prompt hook stages a prompt's kind with it (hooks/user-prompt-submit.ts,
 * which hands these names on), the drain's replay reads it there, and
 * migration 056 re-reads with it the prompts a store already holds (D1823),
 * so the ladder reaches it without the hooks' graph.
 */
import { agentMessageFromOf, crossSessionMessageOf, clientNotificationWithoutTaskIdOf, PROMPT_TAGS, type PromptTag, type PromptTagOrigin } from './door-tools.js'
import { CLIENT_ENVELOPE_KIND, PEER_MESSAGE_KIND } from './persistence/capture-marks.js'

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
