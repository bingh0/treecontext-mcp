// Derives the cut-down transcript of a session that shows how two interrupted
// turns ended (an Esc during a shell call, an Esc during a reply), by TAKING
// LINES OUT of the client's own transcript file and nothing else. A line is
// kept, byte for byte and in its order, when it is a row of type "user" whose
// `promptId` is one of the turns named on the command line, or a row of type
// "assistant" that stands between the first and the last such row and holds no
// block of type "thinking"; every other line (the request rows, which hold the
// account's own instructions, the snapshots, the titles, the thinking rows) is
// left out. Nothing is added, reordered or changed.
//
//   node derive-interrupt-transcript.mjs <client transcript.jsonl> <out.jsonl> <promptId> [<promptId> ...]
import { readFileSync, writeFileSync } from 'node:fs'

const [, , src, out, ...turns] = process.argv
if (!src || !out || turns.length === 0) {
  console.error('usage: node derive-interrupt-transcript.mjs <client transcript.jsonl> <out.jsonl> <promptId> [<promptId> ...]')
  process.exit(2)
}
const lines = readFileSync(src, 'utf8').split('\n')
const rows = lines.map((line) => { try { return line.trim() === '' ? null : JSON.parse(line) } catch { return null } })
const isObj = (r) => r !== null && typeof r === 'object'
const ofTurn = (r) => isObj(r) && r.type === 'user' && turns.includes(r.promptId)
const first = rows.findIndex(ofTurn)
const last = rows.findLastIndex(ofTurn)
const thinking = (r) => Array.isArray(r.message?.content) && r.message.content.some((b) => isObj(b) && b.type === 'thinking')
const kept = []
rows.forEach((r, i) => {
  if (ofTurn(r)) kept.push(i)
  else if (isObj(r) && r.type === 'assistant' && i > first && i < last && !thinking(r)) kept.push(i)
})
writeFileSync(out, kept.map((i) => lines[i]).join('\n') + '\n')
console.error(`kept lines ${kept.map((i) => i + 1).join(', ')} of ${lines.filter((l) => l.trim() !== '').length}`)
