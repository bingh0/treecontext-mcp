// Derives the cut-down transcript of a subagent that wrote a remark and then
// gave its reply (D1278, D690), by TAKING LINES OUT of the client's own
// transcript file and nothing else: a line is kept, byte for byte and in its
// order, when it is a row of type "assistant" whose message holds a block of
// type "text" with some text, or a block of type "tool_use"; every other line
// (the prompt, the attachments, the request shapes and blobs, the thinking
// row, the tool's result) is left out. Nothing is added, reordered or changed.
//
//   node derive-remark-transcript.mjs <client transcript.jsonl> <out.jsonl>
//
// The client's whole transcript holds the account's own instructions in its
// request rows, which is why only the rows the build reads (the remarks
// before a reply, `remarksBeforeReply`) are committed. The fixtures' README
// names the file this made as derived.
import { readFileSync, writeFileSync } from 'node:fs'

export function keeps(line) {
  if (line.trim() === '') return false
  let row
  try { row = JSON.parse(line) } catch { return false }
  if (row === null || typeof row !== 'object' || row.type !== 'assistant') return false
  const content = row.message?.content
  if (!Array.isArray(content)) return false
  return content.some((b) => b !== null && typeof b === 'object' && ((b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') || b.type === 'tool_use'))
}

export function derive(text) {
  const kept = text.split('\n').filter(keeps)
  return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  const [src, out] = process.argv.slice(2)
  if (!src || !out) { console.error('usage: node derive-remark-transcript.mjs <client transcript.jsonl> <out.jsonl>'); process.exit(2) }
  writeFileSync(out, derive(readFileSync(src, 'utf8')))
}
