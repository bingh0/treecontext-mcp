// Derives the cut-down transcript of a subagent that shows how its work ended
// (D1281, D494), by TAKING LINES OUT of the client's own transcript file and
// nothing else: a line is kept, byte for byte and in its order, when it is a
// row of type "assistant" whose message holds a block of type "text" with some
// text or a block of type "tool_use", or a row of type "user" whose message
// holds a block of type "tool_result"; every other line (the prompt, the
// attachments, the request shapes and blobs, the thinking rows) is left out.
// Nothing is added, reordered or changed.
//
//   node derive-transcript-ends.mjs <client transcript.jsonl> <out.jsonl>
//
// The client's whole transcript holds the account's own instructions in its
// request rows, which is why only the rows that show what the subagent did
// and what it was answered are committed. The fixtures' README names the
// files this made as derived.
import { readFileSync, writeFileSync } from 'node:fs'

const blocks = (row) => (row !== null && typeof row === 'object' && Array.isArray(row.message?.content) ? row.message.content : [])
const isBlock = (b) => b !== null && typeof b === 'object'

export function keeps(line) {
  if (line.trim() === '') return false
  let row
  try { row = JSON.parse(line) } catch { return false }
  if (row === null || typeof row !== 'object') return false
  if (row.type === 'assistant') return blocks(row).some((b) => isBlock(b) && ((b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') || b.type === 'tool_use'))
  if (row.type === 'user') return blocks(row).some((b) => isBlock(b) && b.type === 'tool_result')
  return false
}

export function derive(text) {
  const kept = text.split('\n').filter(keeps)
  return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const [src, out] = process.argv.slice(2)
  if (!src || !out) { console.error('usage: node derive-transcript-ends.mjs <client transcript.jsonl> <out.jsonl>'); process.exit(2) }
  writeFileSync(out, derive(readFileSync(src, 'utf8')))
}
