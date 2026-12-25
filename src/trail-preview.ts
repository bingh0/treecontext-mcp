/**
 * Reading a subagent's lane gives its report once (D1835, the owner's
 * ruling of 2026-12-02; D1836 and D1837 for what the ruling left to the
 * build).
 *
 * A subagent's report is stored by each party that held it: the call it
 * handed the report back through (a captured tool row, the report in its
 * whole copy), and the lane's summary (kind `subagent-summary`). Every copy
 * stays stored. On the writer-trail read alone (`treecontext_export` with
 * `writer`, flat-store.ts `writerTrail`) the call's row is shown as its
 * display preview, with its full length, how to fetch it whole and the
 * summary that holds the report, where the same reply gives that summary
 * and it holds the same report. Any other row, and the same row read by its
 * id, is whole. A presentation of that read: nothing is written.
 *
 * "The same report" is decided from the two texts the reply would give
 * (D1836): the call's row is, character for character, the row the capture
 * writes for a call of that tool that handed back the summary's text
 * (hooks/tool-entry.ts `composeToolEntry`, the one composer of a tool row).
 * Nothing is read from the registry, and neither row's moment is compared:
 * a summary written before the call that holds the same text (D1362: the
 * first stop's row kept as the summary) counts, and one written after it
 * that holds other text (a later hand-back's, a later life's closing words,
 * a reply cut at the store's cap and marked) does not. Whatever the
 * composer cannot reproduce stays whole: a row an earlier build composed
 * another way, one retention shortened, a call whose input carried a field
 * beside the report.
 *
 * The summary is looked for among the rows the reply gives, never in the
 * rest of the lane: a page the cap cut between the two (a summary older
 * than the call) keeps the call whole, so no reply shows a preview of a
 * report it does not also give whole.
 */
import { FULL_TAIL_SEPARATOR } from './persistence/capture-constants.js'
import { REPLY_TOOL_NAMES } from './door-tools.js'
import { isCapturedRow } from './persistence/capture-marks.js'
import { SUBAGENT_SUMMARY_KIND } from './run-kinds.js'
import { composeToolEntry, composeToolText } from './hooks/tool-entry.js'

/**
 * A reply's text back as the input of the call that carried it: the
 * inverse of subagent-endings.ts REPLY_TOOLS (a structured reply is the
 * input whole, as JSON; the hand-back tool's is its `message`), or null
 * for a text no call of that tool handed back. One entry per reply tool
 * (tests/trail-preview.test.ts holds the keys to REPLY_TOOL_NAMES and each
 * entry to REPLY_TOOLS, both ways).
 */
export const REPLY_INPUT_OF: Readonly<Record<string, (text: string) => unknown>> = {
  StructuredOutput: (text) => {
    let reply: unknown
    try { reply = JSON.parse(text) } catch { return null }
    return reply !== null && typeof reply === 'object' && !Array.isArray(reply) ? reply : null
  },
  SubagentHandback: (text) => (text.trim() !== '' ? { message: text } : null),
}

/** What of an exported row this read looks at. */
export interface TrailRow {
  nodeId: unknown
  content: string
  sourceLabel?: unknown
  metadata: Record<string, unknown> | null
}

/** A captured row of a call a subagent replies to its caller through, in
 *  that subagent's lane: its tool and the subagent's id. Null for any other
 *  row: another tool's, a note an agent wrote through the tools whatever
 *  label it carries, an imported row or a merge's copy (isCapturedRow), and
 *  a row naming no subagent. */
export function handBackRowOf(row: TrailRow): { tool: string; agentId: string } | null {
  const meta = row.metadata
  if (meta === null || !isCapturedRow(row.sourceLabel, meta)) return null
  const tool = meta['tool_name']
  if (typeof tool !== 'string' || !REPLY_TOOL_NAMES.includes(tool)) return null
  const agentId = meta['_writer_agent_id']
  return typeof agentId === 'string' && agentId !== '' ? { tool, agentId } : null
}

/** A text as SQLite gives it back: half a character, which the cut of a
 *  preview can leave (most emoji are two units), is stored as U+FFFD. */
const asStored = (text: string): string => Buffer.from(text, 'utf8').toString('utf8')

/**
 * Whether `content`, a hand-back call's stored row whose display preview
 * ends at `previewLen`, is the row of a call that handed back `report` (a
 * summary's text): its whole copy opens with the input such a call
 * carries, and the row composed again from that input and the output the
 * whole copy holds after it is, as the store keeps it, the stored row,
 * character for character (white space too, which the store's dedup ignores).
 * The split of the whole copy into input and output is a guess the second
 * test checks: a wrong split composes another row.
 */
export function rowHandedBack(tool: string, content: string, previewLen: number, report: string): boolean {
  const asInput = Object.hasOwn(REPLY_INPUT_OF, tool) ? REPLY_INPUT_OF[tool]!(report) : null
  if (asInput === null) return false
  const input = composeToolText(asInput)
  const head = `\n${FULL_TAIL_SEPARATOR}\nInput:\n${input}\n`
  const whole = content.slice(previewLen)
  if (!whole.startsWith(head)) return false
  const output = whole.slice(head.length + 'Output:\n'.length)
  return asStored(composeToolEntry(tool, input, output).content) === content
}

/** The hand-back row as the lane read shows it (D1837): its display preview
 *  and one bracketed line, opening as a search hit's does for a preview,
 *  with the row's full length, the call that fetches it whole, the report's
 *  length and the summary that holds the report. "Carried", not "handed
 *  back": a call the client refused carries the same report in its input
 *  and reads the same way, its error in the preview above the line. */
export function handBackPreview(content: string, previewLen: number, o: { nodeId: string; summaryId: string; reportLength: number }): string {
  return `${content.slice(0, previewLen)}…[preview; full content ${content.length} chars via treecontext_export with node_id "${o.nodeId}"; `
    + `the report this call carried, ${o.reportLength} chars, is whole in this lane's summary, entry ${o.summaryId}]`
}

/**
 * The rows of one lane read, each report given once: a hand-back call's row
 * as its preview where a summary among these rows, of the same subagent,
 * holds the report the call carried; every other row as it came, in place.
 * `previewLenOf` is the display boundary the store holds for a row, null
 * where the row has no whole copy past its preview. The newest summary that
 * holds the report is the one named (`rows` are oldest first).
 */
export function reportsGivenOnce<N extends TrailRow>(rows: readonly N[], previewLenOf: (row: N, at: number) => number | null): N[] {
  const summaries = rows.filter((r) => r.metadata?.['kind'] === SUBAGENT_SUMMARY_KIND).reverse()
  return rows.map((row, at) => {
    const call = handBackRowOf(row)
    if (call === null) return row
    const own = summaries.filter((s) => s.metadata!['_writer_agent_id'] === call.agentId)
    const previewLen = own.length > 0 ? previewLenOf(row, at) : null
    if (previewLen === null) return row
    const held = own.find((s) => rowHandedBack(call.tool, row.content, previewLen, s.content))
    if (held === undefined) return row
    return { ...row, content: handBackPreview(row.content, previewLen, { nodeId: String(row.nodeId), summaryId: String(held.nodeId), reportLength: held.content.length }) }
  })
}
