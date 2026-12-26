/**
 * Unit u46-summary-preview-workers (D1911): what the scenario tagged with
 * that row (features/journal-orchestration.feature) does not reach. Rows are
 * staged as the PostCompact hook stages them, their texts the recorded
 * summaries' shape with one thing changed; temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { notesLengthOf } from '../src/compaction-preview.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { COMPACTION_SUMMARY_KIND, registerSelf, type GitSelf } from '../src/persistence/session-registry.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
async function fresh(): Promise<FlatStore> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-summary-preview-'))
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db'))), ownsDatabase: true, namespace: 'project', retentionInterval: 1_000_000_000 })
  defers.push(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }) })
  registerSelf(s.store.database, 'm', MAIN, 1)
  return s
}
type Staged = { content: string; timestamp: number; sessionId?: string; kind?: string | undefined; agentId?: string; agentType?: string; indexLen?: number }
async function stage(s: FlatStore, rows: Staged[]): Promise<void> {
  for (const r of rows) s.store.insertStaging({ sessionId: 'm', role: 'assistant', priority: 1, kind: COMPACTION_SUMMARY_KIND, indexLen: r.content.length, ...r } as never)
  const loop = new IngestionLoop(s)
  while (await loop.ingestBatch() > 0) { /* the next batch */ }
}

// ── D1911: where the preview begins ──
const notes = (n: number, words = 'a note on the work. '): string => words.repeat(Math.ceil(n / words.length)).slice(0, n)
const body = (n: number): string => `1. Primary Request: the narwhal. ${notes(n, 'what is left to do. ')}`

describe('where the preview of a compaction summary begins (D1911)', () => {
  /** Each shape, with the number of characters before the summary. */
  const shapes: Array<[string, string, number]> = []
  for (const n of [0, 1, 900, 1_000, 2_500]) {
    for (const [name, gap, nl] of [['as recorded', '\n\n', '\n'], ['no blank line', '', ''], ['Windows line ends', '\r\n\r\n', '\r\n']] as const) {
      const head = `<analysis>${notes(n)}</analysis>${gap}<summary>${nl}`
      shapes.push([`${n} characters of notes, ${name}`, `${head}${body(1_500)}\n</summary>`, head.length])
    }
  }
  const real = `<analysis>\n${notes(600)}\n</analysis>\n\n<summary>\n`
  shapes.push(
    ['the notes quote the opening tag', `<analysis>\n${notes(300)} \`<summary>\` ${notes(300)}\n</analysis>\n\n<summary>\n${body(1_500)}`, `<analysis>\n${notes(300)} \`<summary>\` ${notes(300)}\n</analysis>\n\n<summary>\n`.length],
    ['the summary quotes both tags', `${real}${body(200)} it writes </analysis>\n\n<summary>\n and goes on. ${body(1_500)}`, real.length],
    ['no notes, the tag first', `<summary>\n${body(1_500)}\n</summary>`, 0],
    ['no tag at all, as another client may write', body(1_500), 0],
    ['no tag, the text quoting the pair', `${body(300)} the client writes <analysis>x</analysis>\n<summary>\n and then ${body(1_500)}`, 0],
    ['notes and no summary after them', `<analysis>\n${notes(1_500)}\n</analysis>\n`, 0],
    ['notes that never close, the tag quoted in them', `<analysis>\n${notes(300)} <summary> ${notes(1_500)}`, 0],
    ['words between the notes and the tag', `<analysis>\n${notes(300)}\n</analysis>\nHere it is:\n<summary>\n${body(1_500)}`, 0],
    ['an empty summary', `<analysis>\n${notes(1_500)}\n</analysis>\n\n<summary>\n`, 0],
  )

  it('for every shape: the part shown is the text from that place, and both counts and the total add up', async () => {
    const s = await fresh()
    await stage(s, shapes.map(([, text], i) => ({ content: `${text} okapi${i}`, timestamp: 10 + i })))
    for (const [i, [name, bare, before]] of shapes.entries()) {
      const text = `${bare} okapi${i}`
      // An empty summary is empty no longer with the word the search needs.
      const at = name === 'an empty summary' ? bare.length : before
      expect(notesLengthOf(text), name).toBe(at)
      const [hit] = await s.query(`okapi${i}`, { topK: 1 })
      const part = text.slice(at, at + 1_000)
      const after = text.length - at - part.length
      expect(hit!.content, name).toBe(`${part}…[preview; full content ${text.length} chars via treecontext_export${at === 0 ? '' : `; left out: the ${at} before it, Claude Code's working notes, and ${after} after it`}]`)
      expect(at + part.length + after).toBe(text.length)
    }
    expect(notesLengthOf(shapes.at(-1)![1]), 'nothing after the tag').toBe(0)
  })

  it('a text that fits is shown whole, notes and all, and an ordinary reply of the same shape is not cut', async () => {
    const s = await fresh()
    const short = `<analysis>ok</analysis>\n<summary>\n${notes(900)} gecko\n</summary>`
    const reply = `${real}${body(1_500)} lemur`
    await stage(s, [{ content: short, timestamp: 10 }, { content: reply, timestamp: 11, kind: undefined }])
    expect((await s.query('gecko', { topK: 1 }))[0]!.content).toBe(short)
    expect((await s.query('lemur', { topK: 1 }))[0]!.content).toBe(reply)
  })

  it('in a window: a summary that fits after its notes says the notes were left out', async () => {
    const s = await fresh()
    const long = `<analysis>\n${notes(800)}\n</analysis>\n\n<summary>\n`
    await stage(s, [{ content: 'the ibex turn', timestamp: 10, kind: undefined }, { content: `${long}the short plan`, timestamp: 11 }])
    const [hit] = await s.query('ibex', { topK: 1, conversationWindow: 3 })
    expect(hit!.window!.after.map((e) => [e.content, e.truncated])).toEqual([[`the short plan…[truncated ${long.length} chars: the ${long.length} before it, Claude Code's working notes, and 0 after it]`, true]])
  })

  it('of what retention kept, from the same place where it was kept, else from its start', async () => {
    const s = await fresh()
    const texts = [`${real}${body(9_000)}`, `<analysis>\n${notes(5_000)}\n</analysis>\n\n<summary>\n${body(9_000)}`]
    await stage(s, texts.map((content, i) => ({ content, timestamp: 10 + i })))
    for (const t of texts) {
      s.store.database.prepare("UPDATE nodes SET content = ?, metadata_json = json_set(metadata_json, '$._demoted', json('true'), '$._full_len', ?, '$._archive_path', '/archive/x.json') WHERE created_at = ?").run(t.slice(0, 4_000), t.length, 10 + texts.indexOf(t))
    }
    const shown = (await s.query('narwhal note', { topK: 5 })).sort((a, b) => a.createdAt - b.createdAt).map((h) => h.content)
    const end = (t: string): string => `…[demoted; full content ${t.length} chars archived — path in _archive_path]`
    expect(shown).toEqual([
      `${texts[0]!.slice(real.length, real.length + 1_000)}…[preview; the 4000 chars kept via treecontext_export; left out: the ${real.length} before it, Claude Code's working notes, and ${3_000 - real.length} after it]${end(texts[0]!)}`,
      `${texts[1]!.slice(0, 1_000)}…[preview; the 4000 chars kept via treecontext_export]${end(texts[1]!)}`,
    ])
  })
})
