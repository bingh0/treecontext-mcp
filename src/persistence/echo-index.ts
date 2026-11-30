/**
 * D261 — a treecontext echo enters the search index by its tool name, or
 * by the arguments of a call that changes the store.
 *
 * An echo is the PostToolUse capture of a treecontext tool call: the row
 * whose `tool_name` ends in `__treecontext_<tool>` (see echoToolOf), composed by the hook as
 * `Tool: <name>\n[Label: <label>\n]Input:\n<input>\nOutput:\n<output>`, the
 * input and output written as their text since D270 (JSON before it)
 * (plus a full tail after the C4 separator when the preview truncated). It
 * is stored in full and displayed in full; only its reach into the FTS index
 * narrows, because its Output repeats what other rows already index (a
 * query's hits, an insert's note, a status call's resume pointers): a
 * query, insert, export or status echo indexes its tool name only, an
 * import echo its tool name and label, a delete, merge or clear echo what
 * it was given.
 *
 * The rule lives in the stamp, never in the recompute: `indexTextFor` keeps
 * slicing at `_index_len`, so every binary, a beta.1 server included,
 * recomputes the same index text on update and delete. This module computes
 * the boundary and the stamp; the drain, the import door and migration 028
 * all call it, so the three cannot drift.
 */
import { EXPLICIT_INDEX_LEN_KEY, EXPLICIT_PREVIEW_LEN_KEY } from './index-text.js'
import { FULL_TAIL_SEPARATOR, OUTPUT_SECTION_LABEL } from './capture-constants.js'

/** The separator ahead of a treecontext tool's own name in an echo's tool
 *  name: `mcp__<server key>__treecontext_<tool>`. The server key is the
 *  client's choice (the installer writes `treecontext`); only the suffix is
 *  ours, so an echo is recognized by it under any key. */
const ECHO_SUFFIX_MARK = '__treecontext_'
const ECHO_TOOL_RE = /^treecontext_[a-z]+(?:_[a-z]+)*$/

/** The line the hook writes ahead of an import echo's Input (D261). */
export const ECHO_LABEL_PREFIX = 'Label: '

/** Tools whose echo indexes its first line only (the tool name). A query
 *  echo is among them (ruled 2026-10-10 on the mature-journal
 *  counterfactual): indexing its own query text made it the best match
 *  for every repeat of that query, ahead of the notes it exists to find. */
const FIRST_LINE_TOOLS = new Set(['treecontext_query', 'treecontext_insert', 'treecontext_export', 'treecontext_status'])

/** The treecontext tool an echo's tool name names (`treecontext_query`
 *  for `mcp__<key>__treecontext_query`), or null when it names none. The
 *  one echo predicate: the drain, the import door, migration 028, the hook
 *  and the echo heals (echo-correlation.ts) all recognize an echo by it. */
export function echoToolOf(toolName: unknown): string | null {
  if (typeof toolName !== 'string') return null
  const at = toolName.lastIndexOf(ECHO_SUFFIX_MARK)
  if (at === -1) return null
  const tool = toolName.slice(at + 2)
  return ECHO_TOOL_RE.test(tool) ? tool : null
}

/** The tools whose reply quotes the store's own rows: a query's hits, an
 *  export's entries, status's previews (review 12-2 B2). */
const READ_TOOLS = new Set(['treecontext_query', 'treecontext_export', 'treecontext_status'])

/** `metadata._output_fenced`: stamped by the drain on a read echo whose
 *  own reply says the fence held for it (REPLY_FENCE_KEY is "closed",
 *  D1623), so a reader shows it as stored. Any other read echo was
 *  journaled before (its Output may quote the client's own text, which a
 *  default search returned then), answered by a server that does not say
 *  (an older one still running in the upgrade window), answered by a read
 *  that opened the fence, or carried in by a file, and is shown through
 *  echoReadView. */
export const ECHO_OUTPUT_FENCED_KEY = '_output_fenced'

/** D1623: the one top-level key a server of this build puts in every reply
 *  of a read whose rows went through the fence: "closed" when no row of a
 *  fenced kind is in the reply, "opened" when the caller named the kind,
 *  a fenced row's id, the `claude-code` writer or the whole export. The
 *  answering server's own word, read from the reply's top level, where a
 *  row's quoted text cannot reach (rows sit inside `results` or `nodes`). */
export const REPLY_FENCE_KEY = 'fence'
export type ReplyFence = 'closed' | 'opened'

/** A reply's JSON text with REPLY_FENCE_KEY as its first key. Text that is
 *  no JSON object is returned as is: it says nothing, so its echo is held. */
export function withReplyFence(text: string, fence: ReplyFence): string {
  if (!text.startsWith('{')) return text
  const rest = text.slice(1)
  const field = `${JSON.stringify(REPLY_FENCE_KEY)}:${JSON.stringify(fence)}`
  return rest.trimStart().startsWith('}') ? `{${field}${rest}` : `{${field},${rest}`
}

/** The wrapper Codex CLI's tool output adds ahead of its content blocks,
 *  as the hook composes it (`{content: [...]}`, D270). */
const CONTENT_WRAPPER_LINE = 'content:\n'

/**
 * D1623: what a read echo's own reply says of the fence, from the staged
 * echo text: its last Output section (the full tail's when the preview was
 * cut), which the hook writes as the reply's text verbatim (D270), parsed
 * whole as one JSON object, and its top-level REPLY_FENCE_KEY. Null when
 * the reply says nothing: no Output, a shielded pointer, text cut at the
 * store's cap, text that is not one JSON object (a hook before D270
 * encoded it), or no key (a server before this build). Fail closed: only
 * "closed" stamps the echo.
 */
export function replyFenceOf(content: string): ReplyFence | null {
  if (content.includes(`\n${OUTPUT_SECTION_LABEL} [shielded to `)) return null
  const mark = `\n${OUTPUT_SECTION_LABEL}\n`
  const at = content.lastIndexOf(mark)
  if (at === -1) return null
  let out = content.slice(at + mark.length)
  if (out.startsWith(CONTENT_WRAPPER_LINE)) out = out.slice(CONTENT_WRAPPER_LINE.length)
  let reply: unknown
  try { reply = JSON.parse(out) } catch { return null }
  if (reply === null || typeof reply !== 'object' || Array.isArray(reply)) return null
  const fence = (reply as Record<string, unknown>)[REPLY_FENCE_KEY]
  return fence === 'closed' || fence === 'opened' ? fence : null
}

/** What a read echo shown through its view holds in its Output's place
 *  (D1622, D1623). */
export const ECHO_OUTPUT_STAND_IN =
  '(not shown: a reply that may quote the text Claude Code writes by itself, from before treecontext held that text back, from a read that asked for it, or carried in by a file. The whole export keeps it as stored.)'

/** Whether `toolName` names the echo of a read: query, export or status. */
export function isReadEcho(toolName: unknown): boolean {
  const tool = echoToolOf(toolName)
  return tool !== null && READ_TOOLS.has(tool)
}

/** Whether a reader must show this row through echoReadView: a read echo
 *  no drain of this build stamped (D1622). */
export function needsEchoReadView(meta: Record<string, unknown> | null | undefined): boolean {
  return !!meta && isReadEcho(meta['tool_name']) && meta[ECHO_OUTPUT_FENCED_KEY] !== true
}

/**
 * D1622 (review 12-2 B2): an unstamped read echo as a reader shows it. The
 * tool line, any Label line and the Input (the agent's own arguments) as
 * stored; the Output, and the full tail after it, one stand-in line. An
 * echo with no Output section shows its first line and the stand-in. Fail
 * closed: nothing of a reply is judged, all of it is held. The stored bytes
 * never change (D1618): the whole export, the echo heals and the writer
 * heal read the row itself.
 */
export function echoReadView(content: string): string {
  const at = content.indexOf(`\n${OUTPUT_SECTION_LABEL}`)
  const head = at === -1 ? content.slice(0, firstLineEnd(content)) : content.slice(0, at + 1 + OUTPUT_SECTION_LABEL.length)
  return at === -1 ? `${head}\n${OUTPUT_SECTION_LABEL}\n${ECHO_OUTPUT_STAND_IN}` : `${head}\n${ECHO_OUTPUT_STAND_IN}`
}

/** The name the server gives a reply it shields to a file
 *  (shielding.ts `shieldResponse`: `<tool>-<ms>-<8 hex>.json`), for the
 *  three tools whose reply quotes rows. */
const SHIELD_FILE_RE = /treecontext_(?:query|export|status)-\d+-[0-9a-f]{8}\.json/

/**
 * D1623 (round 10 fix round 3, the Read of a shielded reply): the echo of
 * any other tool call whose Input names a reply the server shielded to a
 * file (a Read of it, a `cat` of it) holds that reply's text in its
 * Output, and no reply's own word can be read from a preview. It is shown
 * through echoReadView, whenever it was journaled. Fail closed: a call
 * that only names such a file loses its Output from every reader but the
 * whole export.
 */
export function quotesShieldedReply(meta: Record<string, unknown> | null | undefined, content: string): boolean {
  if (!meta || meta['source'] !== 'auto-capture' || typeof meta['tool_name'] !== 'string' || isTreecontextEcho(meta['tool_name'])) return false
  const at = content.indexOf(`\n${OUTPUT_SECTION_LABEL}`)
  return at !== -1 && SHIELD_FILE_RE.test(content.slice(0, at))
}

/** True when `toolName` names a treecontext tool call's echo. */
export function isTreecontextEcho(toolName: unknown): toolName is string {
  return echoToolOf(toolName) !== null
}

function firstLineEnd(content: string): number {
  const nl = content.indexOf('\n')
  return nl === -1 ? content.length : nl
}

/**
 * Where an echo's index text ends, in UTF-16 code units on the exact
 * stored string, or null when `toolName` is not a treecontext echo.
 *
 * - delete, merge_from_agent, clear (and any other treecontext tool):
 *   the end of the Input section, everything before the first `\nOutput:`
 *   (else before the full-tail separator, else the whole content).
 * - query, insert, export, status: the end of the first line, the tool name.
 * - import: the end of the `Label:` line when the second line is one, else
 *   the end of the first line. An import echo stored before the rule has no
 *   Label line and so matches its tool name only.
 */
export function echoIndexBoundary(toolName: unknown, content: string): number | null {
  const tool = echoToolOf(toolName)
  if (tool === null) return null
  const first = firstLineEnd(content)
  if (FIRST_LINE_TOOLS.has(tool)) return first
  if (tool === 'treecontext_import') {
    if (first < content.length && content.startsWith(ECHO_LABEL_PREFIX, first + 1)) {
      const nl = content.indexOf('\n', first + 1)
      return nl === -1 ? content.length : nl
    }
    return first
  }
  const out = content.indexOf(`\n${OUTPUT_SECTION_LABEL}`)
  if (out !== -1) return out
  const full = content.indexOf(`\n${FULL_TAIL_SEPARATOR}\n`)
  return full === -1 ? content.length : full
}

/**
 * The metadata an echo row carries under D261: `_index_len` at its
 * arguments boundary (never wider than a boundary it already carries), and
 * `_preview_len` at its display boundary: the one it carries, else the old
 * `_index_len` (the pre-018 shape, where one number was both), else the
 * whole content. The display boundary is stamped even when the echo fits,
 * so the read side never mistakes the narrow index boundary for a display
 * cut. Returns `meta` itself, untouched, for anything that is not an
 * auto-captured treecontext echo; otherwise a fresh object. Idempotent.
 */
export function stampEchoBoundaries(
  content: string,
  meta: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!meta || meta['source'] !== 'auto-capture') return meta
  const boundary = echoIndexBoundary(meta['tool_name'], content)
  if (boundary === null) return meta
  const validLen = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null
  const oldIndex = validLen(meta[EXPLICIT_INDEX_LEN_KEY])
  const oldPreview = validLen(meta[EXPLICIT_PREVIEW_LEN_KEY])
  return {
    ...meta,
    [EXPLICIT_INDEX_LEN_KEY]: oldIndex === null ? boundary : Math.min(oldIndex, boundary),
    [EXPLICIT_PREVIEW_LEN_KEY]: Math.min(oldPreview ?? oldIndex ?? content.length, content.length),
  }
}
