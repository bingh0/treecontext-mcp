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
import { FULL_TAIL_SEPARATOR, OUTPUT_SECTION_LABEL, STORE_CAP_NOTICE } from './capture-constants.js'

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

/** Antigravity CLI journals every MCP call under its own tool,
 *  `call_mcp_tool`, its arguments `{Arguments, ServerName, ToolName}`
 *  composed as text (agy.ts, D270): the server's tool on a line of its
 *  own after `ToolName:` (review 12-4 B5, D1624). */
export const AGY_MCP_TOOL = 'call_mcp_tool'
const AGY_TOOL_LINE_RE = /(?:^|\n)ToolName:\n(treecontext_[a-z]+(?:_[a-z]+)*)(?=\n|$)/g

/** The treecontext tools an Antigravity CLI call's text names, on every
 *  `ToolName:` line of it: fail closed, a line the agent's own Arguments
 *  hold counts too, so a forged line can only hold its own echo back. */
function agyToolsOf(toolName: unknown, content: string): string[] {
  if (toolName !== AGY_MCP_TOOL) return []
  return [...content.matchAll(AGY_TOOL_LINE_RE)].map((m) => m[1]!)
}

/** Whether this row is the echo of a read: query, export or status, by
 *  its tool name (`mcp__<key>__treecontext_query`), or on Antigravity CLI
 *  by the tool its `call_mcp_tool` names (D1624). */
export function isReadEcho(toolName: unknown, content: string): boolean {
  const tool = echoToolOf(toolName)
  if (tool !== null) return READ_TOOLS.has(tool)
  return agyToolsOf(toolName, content).some((t) => READ_TOOLS.has(t))
}

/** Whether a reader must show this row through echoReadView: a read echo
 *  shown as stored only when a drain of this build stamped it AND its
 *  stored reply, read again, says "closed" (D1622, D1623). The second
 *  test is review 12-4 N25: a stamp the fix-round-2 build wrote on every
 *  read echo it drained, an opened read's included, stands for nothing. */
export function needsEchoReadView(meta: Record<string, unknown> | null | undefined, content: string): boolean {
  return !!meta && isReadEcho(meta['tool_name'], content) && !(meta[ECHO_OUTPUT_FENCED_KEY] === true && replyFenceOf(content) === 'closed')
}

/** The fields an import echo's Input may hold to be shown as stored
 *  (D1627, review 12-6 B13): an import by `path` alone, with its label.
 *  Claude Code and Codex CLI compose them as `path:` and `label:`;
 *  Antigravity CLI as `Arguments.path:`, `Arguments.label:`, then its
 *  own `ServerName:` and `ToolName:`. */
const IMPORT_BY_PATH_FIELDS = new Set(['path', 'label'])
const AGY_IMPORT_BY_PATH_FIELDS = new Set(['Arguments.path', 'Arguments.label', 'ServerName', 'ToolName'])
const INPUT_LINE = 'Input:'
const FIELD_LINE_RE = /^([A-Za-z][\w.]*):$/

/**
 * D1627 (review 12-6 B13): whether an import echo is the echo of an
 * import by `path` alone, the one shape shown as stored. An allow-list,
 * read from the stored text only: after the tool line and any Label line,
 * the Input is field after field, each a line `name:` and its value on
 * the ONE line after it, every name an allowed one and none twice, `path`
 * among them; then the Output line, and no other Output line before the
 * full tail. Fail closed, everything else is held: a field of any other
 * name, a value of more than one line, a field inside a pasted handoff
 * (it never stands at the Input's top level here), an Input the preview
 * cut (the full tail holds an `Input:` then, and so does an echo cut at
 * the store's cap).
 * A label must be the one D261's Label line was made from (a label of more
 * lines than one shows as one there); on Antigravity CLI the call's own
 * `ToolName:` must name the import. An echo a hook before D270 wrote holds
 * its Input as one line of JSON: an object of `path` and an optional
 * `label`, strings, and nothing else (JSON escapes a line break, so no
 * value can stand for a field there).
 */
function importByPathAlone(agy: boolean, content: string): boolean {
  if (content.includes(`\n${FULL_TAIL_SEPARATOR}\n${INPUT_LINE}\n`)) return false
  const tail = content.indexOf(`\n${FULL_TAIL_SEPARATOR}\n`)
  const lines = (tail === -1 ? content : content.slice(0, tail)).split('\n')
  let i = 1
  let labelLine: string | null = null
  if (lines[i]?.startsWith(ECHO_LABEL_PREFIX)) labelLine = lines[i++]!.slice(ECHO_LABEL_PREFIX.length)
  if (lines[i++] !== INPUT_LINE) return false
  const fields = new Map<string, string>()
  const json = i < lines.length && lines[i]!.startsWith('{')
  if (json) {
    if (agy) return false
    let input: unknown
    try { input = JSON.parse(lines[i++]!) } catch { return false }
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return false
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (!IMPORT_BY_PATH_FIELDS.has(k) || typeof v !== 'string') return false
      fields.set(k, v.replace(/[\r\n]+/g, ' '))
    }
  } else {
    const allowed = agy ? AGY_IMPORT_BY_PATH_FIELDS : IMPORT_BY_PATH_FIELDS
    while (i < lines.length && !lines[i]!.startsWith(OUTPUT_SECTION_LABEL)) {
      const name = FIELD_LINE_RE.exec(lines[i]!)?.[1]
      if (name === undefined || !allowed.has(name) || fields.has(name) || i + 1 >= lines.length) return false
      fields.set(name, lines[i + 1]!)
      i += 2
    }
  }
  if (i >= lines.length || lines.slice(i + 1).some((l) => l.startsWith(OUTPUT_SECTION_LABEL))) return false
  const path = fields.get(agy ? 'Arguments.path' : 'path')
  if (path === undefined) return false
  if (agy) return fields.get('ToolName') === 'treecontext_import'
  if (json) return true
  const label = fields.get('label')
  if (label === undefined) return labelLine === null
  return label.trim() === '' ? labelLine === null : labelLine === label.trim()
}

/** What an import echo with pasted data holds in its Input's place (D1624). */
export const IMPORT_INPUT_STAND_IN =
  '(not shown: a handoff pasted as data, which may hold the text Claude Code writes by itself. The whole export keeps it as stored.)'

/** Any `ToolName:` line of an Antigravity CLI call, a treecontext tool's or
 *  another server's. */
const AGY_ANY_TOOL_LINE_RE = /(?:^|\n)ToolName:\n/
/** An Antigravity CLI call's pasted `data` argument, a string or an object. */
const AGY_ARGUMENTS_DATA_RE = /(?:^|\n)Arguments\.data(?::\n|[.[])/

/**
 * D1626 (review 12-5 B9): an Antigravity CLI call whose own `ToolName:`
 * line is gone cannot be told to be treecontext's or another server's.
 * agy writes its arguments in its own key order, `Arguments` ahead of
 * `ToolName`, so a pasted handoff past STORE_SAFETY_CAP cuts the line
 * away. Fail closed: every such call that carries the cap's notice is
 * held as an import echo is, whatever `ToolName:` lines are left, since
 * a line left in a cut call is one the pasted text holds (D1627, review
 * 12-6 B12); so is a call that names no tool and carries an
 * `Arguments.data` field.
 */
function agyNamelessEchoHolds(toolName: unknown, content: string): boolean {
  return toolName === AGY_MCP_TOOL
    && (content.includes(STORE_CAP_NOTICE) || (!AGY_ANY_TOOL_LINE_RE.test(content) && AGY_ARGUMENTS_DATA_RE.test(content)))
}

/**
 * D1624 (review 12-4 B6): the echo of `treecontext_import` called with
 * `data` holds the pasted handoff as its Input, the very rows of a fenced
 * kind the import just fenced among them. Every reader but the whole
 * export shows it through importEchoView, whenever it was journaled.
 * D1626, D1627 (review 12-5 B11, review 12-6 B13): fail closed, every
 * import echo is held but the echo of an import by `path` alone
 * (importByPathAlone), whatever shape its data took and whatever other
 * argument the agent sent. An Antigravity CLI call cut at the cap, or
 * naming no tool, is held the same way (agyNamelessEchoHolds, review
 * 12-5 B9, review 12-6 B12), ahead of any tool its text names.
 */
export function importEchoHolds(meta: Record<string, unknown> | null | undefined, content: string): boolean {
  if (!meta) return false
  const tool = echoToolOf(meta['tool_name'])
  if (tool === null && agyNamelessEchoHolds(meta['tool_name'], content)) return true
  const agy = tool === null && agyToolsOf(meta['tool_name'], content).includes('treecontext_import')
  if (tool === 'treecontext_import' || agy) return !importByPathAlone(agy, content)
  return false
}

/** An import echo as a reader shows it: its tool line and its Label line
 *  (D261's index boundary), then the Input's stand-in; the Input and the
 *  Output are held (the reply's counts with them: fail closed). */
export function importEchoView(content: string): string {
  const first = firstLineEnd(content)
  let end = first
  if (first < content.length && content.startsWith(ECHO_LABEL_PREFIX, first + 1)) {
    const nl = content.indexOf('\n', first + 1)
    end = nl === -1 ? content.length : nl
  }
  return `${content.slice(0, end)}\nInput:\n${IMPORT_INPUT_STAND_IN}`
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

/** What names a reply the server shielded to a file, or a file that
 *  holds the store's rows as stored (D1624, review 12-4 B7):
 *  - the bare prefix of the name shielding.ts `shieldResponse` gives a
 *    reply of the three tools whose reply quotes rows
 *    (`<tool>-<ms>-<8 hex>.json`): a Read of the file, a `cat` with a
 *    glob, every line of a Grep's Output;
 *  - the default shield folder `~/.treecontext/shield` and the stores
 *    folder `~/.treecontext/stores` (a store's database, its held events,
 *    its retention archive, review 12-4 N23): a Grep or an `ls` of the
 *    folder, a `sqlite3` of the store;
 *  - this build's word that a reply opened the fence, `"fence": "opened"`:
 *    the shielded reply itself, printed by a call that named only its
 *    folder. */
const SHIELD_NAME_RE = /treecontext_(?:query|export|status)-/
const TREECONTEXT_FILES_RE = /\.treecontext[\\/]+(?:shield|stores)(?![\w-])/
const OPENED_REPLY_RE = new RegExp(`"${REPLY_FENCE_KEY}"\\s*:\\s*"opened"`)

/**
 * D1623, D1624 (the Read of a shielded reply; review 12-4 B7): the echo of
 * any other tool call whose text, its Input or its Output, names a reply
 * the server shielded to a file or the files of a store (SHIELD_NAME_RE,
 * TREECONTEXT_FILES_RE, OPENED_REPLY_RE) may hold that text in its
 * Output, and no reply's own word can be read from it. It is shown
 * through echoReadView, whenever it was journaled. Fail closed: a call
 * that only names such a file loses its Output from every reader but the
 * whole export. A shield folder set by `shield_dir` is named by the files
 * in it only.
 */
export function quotesShieldedReply(meta: Record<string, unknown> | null | undefined, content: string): boolean {
  if (!meta || meta['source'] !== 'auto-capture' || typeof meta['tool_name'] !== 'string' || isTreecontextEcho(meta['tool_name'])) return false
  return SHIELD_NAME_RE.test(content) || TREECONTEXT_FILES_RE.test(content) || OPENED_REPLY_RE.test(content)
}

/**
 * The one view a reader applies to an echo (D1622, D1623, D1624), or
 * null when the row is shown as stored: a read echo no reply's own word
 * let through, and the echo of a call that read a shielded reply's file,
 * through echoReadView; an import echo with pasted data through
 * importEchoView.
 */
export function heldEchoView(meta: Record<string, unknown> | null | undefined, content: string): string | null {
  if (importEchoHolds(meta, content)) return importEchoView(content)
  if (needsEchoReadView(meta, content) || quotesShieldedReply(meta, content)) return echoReadView(content)
  return null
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
