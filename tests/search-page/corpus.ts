/**
 * The differential check of a search's page (unit s1, batch 13 of beta.6):
 * a generated journal, the searches run over it, and the canonical form two
 * builds' replies are compared in.
 *
 * What this stands in for. The generated journal is HAND-WRITTEN: its rows
 * are made by the library's `insert` with the marks the drain, the hooks
 * door and the insert tool would have stamped, and its registry rows by the
 * registry's own writers. It is no recording and proves nothing about what a
 * client sends. It exists so that two builds can be handed the very same
 * store and the very same calls: `scripts/search-page-diff.ts` records what
 * one build replies and checks another against it, and
 * `tests/search-page-differential.test.ts` holds this build against the
 * replies recorded beside it (`tests/fixtures/search-page/generated-pages.json`).
 * A recorded page that changes is a change of behaviour: re-record it only
 * with the ruling that changes it, and read the diff.
 *
 * Every search goes through one of two doors, as a caller would: the query
 * tool over an in-process client (`door: 'tool'`), told who calls by the
 * session the server is opened for and, for a subagent, by a call record as
 * the PreToolUse hook writes one; or the library's `store.query`
 * (`door: 'library'`).
 */
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../../src/server/server.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { registerSelf, registerSubagent, retireSubagent, SESSION_LINK_PREFIX, type GitSelf } from '../../src/persistence/session-registry.js'
import { writeCallRecord } from '../../src/hooks/call-record.js'
import type { QueryOptions, QueryResult } from '../../src/core/types.js'

/** The moment every run of the check reads as now (unix seconds). */
export const NOW_S = 1_800_000_000

/** Hold the clock at `ms` for everything that reads it through `Date`.
 *  Returns the undo. A reply holds ages ("3 days ago"), and two runs must
 *  write the same ones. */
export function freezeClock(ms: number = NOW_S * 1000): () => void {
  const Real = Date
  class Frozen extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(ms)
      else super(...(a as [number]))
    }
    static override now(): number { return ms }
  }
  globalThis.Date = Frozen as unknown as DateConstructor
  return () => { globalThis.Date = Real }
}

// ── The generated journal ─────────────────────────────────────────────

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/gen/repo', toplevel: '/gen/repo', commonDir: '/gen/repo/.git' }
const WT: GitSelf = { worktree: 'wt1', branch: 'feat', cwd: '/gen/repo-wt1', toplevel: '/gen/repo-wt1', commonDir: '/gen/repo/.git' }
const WT2: GitSelf = { worktree: 'wt2', branch: 'pool', cwd: '/gen/repo-wt2', toplevel: '/gen/repo-wt2', commonDir: '/gen/repo/.git' }

/** A generator with a seed, so that every build makes the same journal. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TOPICS: ReadonlyArray<readonly string[]> = [
  ['csrf', 'token', 'mismatch', 'login', 'form', 'cookie'],
  ['retention', 'valve', 'archive', 'tombstone', 'evict', 'budget'],
  ['doctor', 'table', 'remedy', 'client', 'mode', 'install'],
  ['ranking', 'recency', 'fusion', 'bm25', 'column', 'weight'],
  ['worktree', 'branch', 'checkout', 'lane', 'placement', 'registry'],
  ['compaction', 'summary', 'snapshot', 'recovery', 'packet', 'chapter'],
  ['hook', 'payload', 'staging', 'drain', 'capture', 'gap'],
  ['ticket', 'worker', 'door', 'spawn', 'leg', 'brief'],
  ['migration', 'schema', 'backup', 'additive', 'index', 'trigger'],
  ['windows', 'pid', 'marker', 'beacon', 'namespace', 'wrapper'],
  ['gasket', 'amber', 'quokka', 'narwhal', 'omega', 'zephyr'],
  ['workflow', 'launch', 'subagent', 'result', 'notification', 'census'],
]
/** Words most rows hold, so that the store's pruning of common words runs. */
const FILLER = ['the', 'next', 'step', 'what', 'was', 'working', 'on', 'plan', 'and', 'then', 'with', 'for']

export interface GeneratedStore {
  store: FlatStore
  raw: DatabaseSync
  dbPath: string
  /** A node id as the canonical form names it: the row's place in the store. */
  ordinals: Map<string, string>
  close: () => Promise<void>
}

/** Build the generated journal at `dbPath` (a new file). The clock must be
 *  frozen by the caller. */
export async function buildGeneratedStore(dbPath: string): Promise<GeneratedStore> {
  const raw = new DatabaseSync(dbPath)
  const store = await FlatStore.open({ database: openNodeSqlite(raw), ownsDatabase: false })
  const rnd = mulberry32(20261226)
  const int = (n: number): number => Math.floor(rnd() * n)
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
  const day = 86_400

  // Two sessions of the main checkout, the second after a /clear of the
  // first; one in a linked worktree; `u1` is known to no registry row.
  registerSelf(raw as never, 'm1', MAIN, NOW_S - 50 * day)
  registerSelf(raw as never, 'm2', MAIN, NOW_S - 9 * day)
  registerSelf(raw as never, 'w1', WT, NOW_S - 20 * day)
  raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`${SESSION_LINK_PREFIX}m2`, JSON.stringify('m1'))
  // Helpers: two ended in the first session, one live in the second, one in the worktree.
  registerSubagent(raw as never, 'm1', 'a1', 'Explore', MAIN, NOW_S - 40 * day)
  retireSubagent(raw as never, 'm1', 'a1', NOW_S - 40 * day + 600)
  registerSubagent(raw as never, 'm1', 'a2', 'reviewer', MAIN, NOW_S - 30 * day)
  retireSubagent(raw as never, 'm1', 'a2', NOW_S - 30 * day + 900)
  registerSubagent(raw as never, 'm2', 'a3', 'Explore', MAIN, NOW_S - 2 * day)
  registerSubagent(raw as never, 'w1', 'a4', 'reviewer', WT, NOW_S - 5 * day)
  retireSubagent(raw as never, 'w1', 'a4', NOW_S - 5 * day + 300)

  const lane = (session: string): Record<string, unknown> => (session === 'u1' ? {}
    : session === 'w1' ? { _writer: 'worktree:wt1', _writer_src: 'self' } : { _writer: 'main', _writer_src: 'self' })
  const startOf: Record<string, number> = { m1: NOW_S - 50 * day, m2: NOW_S - 9 * day, w1: NOW_S - 20 * day, u1: NOW_S - 60 * day }
  const spanOf: Record<string, number> = { m1: 40 * day, m2: 9 * day - 3600, w1: 19 * day, u1: 59 * day }
  const sentence = (topic: readonly string[], len: number): string => {
    const out: string[] = []
    for (let i = 0; i < len; i++) out.push(rnd() < 0.5 ? pick(topic) : pick(FILLER))
    return out.join(' ')
  }
  const ids: string[] = []
  const add = async (text: string, metadata: Record<string, unknown>, createdAt: number, more: Partial<Parameters<FlatStore['insert']>[1]> = {}): Promise<string> => {
    const captured = metadata['source'] === 'auto-capture'
    const r = await store.insert(text, { metadata, createdAt, ...(captured ? { sourceLabel: 'auto-capture' } : {}), ...more })
    ids.push(r.nodeId)
    return r.nodeId
  }

  // The bulk: turns, prose, tool calls and notes of every session.
  const sessions = ['m1', 'm1', 'm1', 'm2', 'm2', 'w1', 'w1', 'u1']
  for (let i = 0; i < 620; i++) {
    const session = sessions[i % sessions.length]!
    const topic = TOPICS[int(TOPICS.length)]!
    const at = startOf[session]! + Math.floor(rnd() * spanOf[session]!)
    // Two words most rows hold, one in nearly all and one in some seven of ten: what the search sets aside as too common (D54).
    const common = `${rnd() < 0.97 ? 'journal ' : ''}${rnd() < 0.7 ? 'entry ' : ''}`
    const text = `${common}${sentence(topic, 6 + int(10))} r${String(i)}`
    const kind = i % 10
    if (kind < 3) {
      // Every thirteenth turn carries a key no SQL predicate can read (its name is no JSON path), for the filter that sifts the candidates.
      await add(text, { source: 'auto-capture', role: 'user', session_id: session, ...lane(session), ...(i % 13 === 0 ? { 'gen-tag': 'deep' } : {}) }, at)
    } else if (kind < 5) {
      await add(text, { source: 'auto-capture', role: 'assistant', session_id: session, ...lane(session) }, at)
    } else if (kind < 8) {
      // A tool call; in the main checkout's sessions every third is a helper's (its trail).
      const helper = session === 'm1' && i % 3 === 0 ? (i % 2 === 0 ? ['a1', 'Explore'] : ['a2', 'reviewer'])
        : session === 'm2' && i % 3 === 0 ? ['a3', 'Explore'] : session === 'w1' && i % 4 === 0 ? ['a4', 'reviewer'] : null
      // Every other call of a helper's trail is tagged with a namespace, for a search that leaves one out (the aside counts trails too).
      const stamp = helper ? { _writer: helper[1], _writer_src: 'hook', _writer_agent_id: helper[0], ...(i % 2 === 0 ? { _namespace: 'alpha' } : {}) } : lane(session)
      await add(`Tool: ${pick(['Bash', 'Read', 'Grep'])}\nInput: ${sentence(topic, 4)}\nOutput: ${text} ${sentence(topic, 12)}`,
        { source: 'auto-capture', role: 'assistant', tool_name: pick(['Bash', 'Read', 'Grep']), session_id: session, ...stamp }, at)
    } else if (kind === 8) {
      await add(text, { type: pick(['decision', 'finding', 'note']), session_id: session, ...lane(session), ...(i % 40 === 8 ? { _namespace: i % 80 === 8 ? 'alpha' : 'beta' } : {}) }, at)
    } else {
      // A note that refers to an earlier entry (a hit shows who refers to it).
      const ref = ids.length > 20 ? ids[int(ids.length)]! : undefined
      await add(text, { type: 'note', session_id: session, ...lane(session), ...(ref ? { refs: [ref] } : {}) }, at)
    }
  }

  // Pointers: a chain of chapters in the first session, each replacing the one before.
  const orient = 'what was I working on, what was the next step'
  let before: string | undefined
  for (let i = 0; i < 4; i++) {
    before = await add(`Chapter ${String(i)}: ${orient}. ${sentence(TOPICS[i]!, 14)}`, { next_session: true, session_id: 'm1', ...lane('m1') },
      NOW_S - (40 - i * 8) * day, before ? { supersedes: [before] } : {})
  }
  // The second session's own plan: a weak match of the orientation words, newer than the chain's end.
  await add(`Plan of the second session: omega zephyr ${sentence(TOPICS[10]!, 30)} step`, { next_session: true, kind: 'plan', session_id: 'm2', ...lane('m2') }, NOW_S - 3 * day)
  await add(`Decision in force: ${sentence(TOPICS[3]!, 10)} next`, { status: 'active', kind: 'decision', session_id: 'm1', ...lane('m1') }, NOW_S - 15 * day)
  // Bookmarks: replaced ones and a live one in each lane, matching the orientation words well.
  let mark: string | undefined
  for (let i = 0; i < 3; i++) {
    mark = await add(`Bookmark ${String(i)}: where I am: ${orient} ${sentence(TOPICS[4 + i]!, 5)}`, { next_session: true, kind: 'bookmark', session_id: 'm2', ...lane('m2') },
      NOW_S - (6 - i * 2) * day, mark ? { supersedes: [mark] } : {})
  }
  await add(`Chapter of the worktree: ${orient}. ${sentence(TOPICS[4]!, 12)}`, { next_session: true, session_id: 'w1', ...lane('w1') }, NOW_S - 6 * day)
  await add(`Bookmark of the worktree: ${orient} ${sentence(TOPICS[5]!, 4)}`, { next_session: true, kind: 'bookmark', session_id: 'w1', ...lane('w1') }, NOW_S - 4 * day)
  // Briefs: one addressed to the main checkout, one to a role.
  await add(`Brief for the main checkout: ${sentence(TOPICS[7]!, 12)}`, { brief_for: 'main', session_id: 'm1', ...lane('m1') }, NOW_S - 12 * day)
  await add(`Brief for reviewers: ${sentence(TOPICS[7]!, 12)}`, { brief_for: 'reviewer', session_id: 'm1', ...lane('m1') }, NOW_S - 31 * day)

  // Helpers' reports, as the drain writes a SubagentStop's: an agent's prose column, the summary's kind.
  const summary = (agent: string, type: string, session: string, text: string, at: number): Promise<string> =>
    add(text, { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', session_id: session, _writer: type, _writer_src: 'hook', _writer_agent_id: agent, agent_type: type }, at)
  await summary('a1', 'Explore', 'm1', `Report: the csrf token mismatch comes from the login form cookie. ${sentence(TOPICS[0]!, 20)}`, NOW_S - 40 * day + 600)
  await summary('a2', 'reviewer', 'm1', `Review: the retention valve archives before the tombstone. ${sentence(TOPICS[1]!, 20)}`, NOW_S - 30 * day + 900)
  await summary('a4', 'reviewer', 'w1', `Review of the worktree: the lane placement reads the registry. ${sentence(TOPICS[4]!, 20)}`, NOW_S - 5 * day + 300)
  for (let i = 0; i < 6; i++) {
    await summary(i % 2 === 0 ? 'a1' : 'a2', i % 2 === 0 ? 'Explore' : 'reviewer', 'm1', `Report ${String(i)}: ${sentence(TOPICS[(i * 2) % TOPICS.length]!, 24)}`, NOW_S - (38 - i) * day)
  }
  // The same kind named by a row written through the insert tool: its caller's own note or capture, no summary.
  await add(`Not a report: the csrf token mismatch as a note of the insert tool. ${sentence(TOPICS[0]!, 8)}`,
    { kind: 'subagent-summary', _door: 'tools', session_id: 'm2', ...lane('m2') }, NOW_S - 2 * day)
  await add(`Not a report either: csrf token mismatch, labelled a capture through the insert tool. ${sentence(TOPICS[0]!, 8)}`,
    { source: 'auto-capture', role: 'assistant', kind: 'subagent-summary', _door: 'tools', session_id: 'm2', ...lane('m2') }, NOW_S - 2 * day + 60)

  // What the client delivered into the conversation, and what it wrote by itself (fenced).
  for (let i = 0; i < 6; i++) {
    await add(`<task-notification> ${sentence(TOPICS[11]!, 14)} csrf token d${String(i)}`,
      { source: 'auto-capture', role: 'user', kind: 'client-envelope', session_id: i % 2 === 0 ? 'm1' : 'm2', ...lane('m1') }, NOW_S - (20 - i) * day)
    await add(`Side call: ${orient}. ${sentence(TOPICS[5]!, 10)} csrf s${String(i)}`,
      { source: 'auto-capture', role: 'assistant', kind: 'client-side-call', session_id: i % 2 === 0 ? 'm1' : 'm2', _writer: 'claude-code', _writer_src: 'hook' }, NOW_S - (20 - i) * day + 30)
  }
  // Entries with a file, for the media filter.
  for (let i = 0; i < 4; i++) {
    await add(`Screenshot ${String(i)} of the doctor table ${sentence(TOPICS[2]!, 6)}`, { type: 'note', session_id: 'm2', ...lane('m2') }, NOW_S - (8 - i) * day,
      { mediaRef: { uri: `file:///gen/shot-${String(i)}.${i % 2 === 0 ? 'png' : 'pdf'}`, mimeType: i % 2 === 0 ? 'image/png' : 'application/pdf', filename: `shot-${String(i)}.${i % 2 === 0 ? 'png' : 'pdf'}`, extension: i % 2 === 0 ? 'png' : 'pdf' } })
  }
  // Equal strength, different moments: the same words in another order (recency decides a tie).
  const tie = ['gasket', 'amber', 'quokka', 'narwhal', 'zephyr', 'omega', 'tiebreak']
  for (let i = 0; i < 8; i++) {
    const words = [...tie.slice(i % tie.length), ...tie.slice(0, i % tie.length)]
    await add(words.join(' '), { source: 'auto-capture', role: 'user', session_id: i % 2 === 0 ? 'm1' : 'm2', ...lane('m1') }, NOW_S - (30 - i * 3) * day)
  }
  // Dates no calendar holds (D1889), and one before every other.
  await add(`A date past the calendar: gasket amber tiebreak ${sentence(TOPICS[10]!, 4)}`, { source: 'auto-capture', role: 'user', session_id: 'm2', ...lane('m2') }, 9e15)
  await add(`A date before the calendar: gasket amber tiebreak ${sentence(TOPICS[10]!, 4)}`, { source: 'auto-capture', role: 'user', session_id: 'm2', ...lane('m2') }, -9e15)
  await add(`The oldest entry: gasket amber tiebreak ${sentence(TOPICS[10]!, 4)}`, { type: 'note', session_id: 'u1' }, 1)

  // A word only entries of one namespace hold: left out, nothing matches anywhere.
  await add('alphaonlyword in a note of the alpha namespace', { type: 'note', session_id: 'm2', ...lane('m2'), _namespace: 'alpha' }, NOW_S - 7 * day)
  await add('Tool: Bash\nInput: echo\nOutput: alphaonlyword in a helper\'s call', { source: 'auto-capture', role: 'assistant', tool_name: 'Bash', session_id: 'm2', _writer: 'Explore', _writer_src: 'hook', _writer_agent_id: 'a3', _namespace: 'alpha' }, NOW_S - 2 * day + 90)

  // One word in 110 entries of a second worktree, each a little weaker than the one before (one word
  // longer), so that an entry's place in the candidates is known: the newest stands 46th, the next
  // newest 101st, a bookmark second, an older chapter 48th and the newest chapter 71st. What reads
  // 50 candidates, 80 or 120 reaches a different one of them.
  registerSelf(raw as never, 'w2', WT2, NOW_S - 45 * day)
  const w2 = { _writer: 'worktree:wt2', _writer_src: 'self' }
  for (let i = 0; i < 110; i++) {
    const text = ['zzpool', ...Array.from({ length: i }, (_, j) => `q${String(i)}x${String(j)}`)].join(' ')
    if (i === 1) await add(text, { next_session: true, kind: 'bookmark', session_id: 'w2', ...w2 }, NOW_S - 44 * day)
    else if (i === 47) await add(text, { next_session: true, session_id: 'w2', ...w2 }, NOW_S - 43 * day)
    else if (i === 70) await add(text, { next_session: true, session_id: 'w2', ...w2 }, NOW_S - 42 * day)
    else await add(text, { source: 'auto-capture', role: 'user', session_id: 'w2', ...w2 }, i === 45 ? NOW_S - 600 : i === 100 ? NOW_S - 900 : NOW_S - 41 * day + i * 60)
  }

  const ordinals = new Map<string, string>()
  for (const r of raw.prepare('SELECT node_id, rowid FROM nodes ORDER BY rowid').all() as Array<{ node_id: string; rowid: number }>) {
    ordinals.set(r.node_id, `#${String(r.rowid)}`)
  }
  return { store, raw, dbPath, ordinals, close: async () => { await store.close(); raw.close() } }
}

// ── The searches ──────────────────────────────────────────────────────

/** Who makes a search of the generated journal. */
export type Caller = 'm2' | 'm1' | 'w1' | 'w2' | 'u1' | 'none' | 'sub:m2:a3:Explore' | 'sub:w1:a4:reviewer'

export interface Case {
  door: 'tool' | 'library'
  /** A session's id (its own agent), `none`, or `sub:<session>:<agent id>:<agent type>`. */
  caller?: Caller | (string & {})
  /** The id of a call record already written for this call (a subagent's, in a real store). */
  callId?: string
  text: string
  /** The tool's arguments (door `tool`) or the library's options (door `library`). */
  args: Record<string, unknown>
}

const TEXTS = [
  'what was I working on, what was the next step',
  'csrf token mismatch',
  'retention valve archive tombstone evict budget',
  'gasket amber tiebreak',
  'omega zephyr plan step',
  'doctor table',
  'report review lane placement registry',
  'nothingmatchesthisword',
  'the next step',
  'r17',
  'zzpool',
  'journal entry r17',
  'entry r23 csrf',
  'journal entry',
] as const

/** Every option a caller of the query tool can give, one at a time and then mixed. */
const TOOL_VARIANTS: ReadonlyArray<Record<string, unknown>> = [
  {},
  { top_k: 1 }, { top_k: 2 }, { top_k: 6 }, { top_k: 20 },
  { recency_weight: 0 }, { recency_weight: 0.1 }, { recency_weight: 0.5 }, { recency_weight: 2 },
  { sort_by: 'relevance' }, { sort_by: 'chronological' }, { sort_by: 'reverse_chronological' },
  { sort_by: 'chronological', recency_weight: 0.5 }, { sort_by: 'reverse_chronological', top_k: 8 },
  { adaptive: true }, { adaptive: true, adaptive_max: 4 }, { adaptive: true, top_k: 5, adaptive_max: 12 },
  { adaptive: true, recency_weight: 0.25 }, { adaptive: true, sort_by: 'chronological' }, { adaptive: true, top_k: 1 },
  { role_weights: { assistant: 1 } }, { role_weights: { assistant: 0 } }, { role_weights: { tool: 1, user: 0.2 } },
  { role_weights: { note: 0, user: 0, assistant: 0, tool: 0 } }, { role_weights: { note: 10 } },
  { namespace_weights: { alpha: 3 } }, { namespace_weights: { alpha: 0, beta: 2 } }, { namespace_weights: { nosuch: 5 } },
  { namespace_weights: { beta: 2 }, sort_by: 'chronological' }, { namespace_weights: { alpha: 2 }, top_k: 8, recency_weight: 0 },
  { namespace_weights: { beta: 4 }, adaptive: true },
  { exclude_namespaces: ['alpha'] }, { exclude_namespaces: ['alpha', 'beta'], top_k: 8 },
  { metadata_filter: { role: 'user' } }, { metadata_filter: { role: 'assistant' }, top_k: 6 }, { metadata_filter: { kind: 'bookmark' } },
  { metadata_filter: { kind: 'client-side-call' } }, { metadata_filter: { kind: 'subagent-summary' }, top_k: 6 },
  { metadata_filter: { next_session: true } }, { metadata_filter: { session_id: 'm1' } }, { metadata_filter: { refs: ['x'] } },
  { metadata_filter: { type: 'note', session_id: 'm2' }, top_k: 5 }, { metadata_filter: { _namespace: 'alpha' } },
  { media_filter: { extension: 'png' } }, { media_filter: { mime_prefix: 'application/' }, top_k: 5 }, { media_filter: { filename: 'shot' }, metadata_filter: { type: 'note' } },
  { time_range: { after: NOW_S - 10 * 86_400 } }, { time_range: { before: NOW_S - 25 * 86_400 } },
  { time_range: { after: NOW_S - 35 * 86_400, before: NOW_S - 5 * 86_400 }, top_k: 6 }, { time_range: { after: NOW_S - 35 * 86_400 }, sort_by: 'chronological' },
  { conversation_window: 0 }, { conversation_window: 1 }, { conversation_window: 5, top_k: 4 },
  { scope: 'all' }, { scope: 'all', top_k: 8, recency_weight: 0 }, { scope: 'all', sort_by: 'reverse_chronological' }, { scope: 'all', adaptive: true },
  { scope: 'all', metadata_filter: { kind: 'client-side-call' }, top_k: 5 },
  { top_k: 5, recency_weight: 0.1, role_weights: { assistant: 0.5 }, conversation_window: 1 },
  { top_k: 4, metadata_filter: { role: 'user' }, time_range: { after: NOW_S - 30 * 86_400 }, exclude_namespaces: ['beta'], namespace_weights: { alpha: 2 } },
  { top_k: 10, sort_by: 'chronological', metadata_filter: { session_id: 'm2' }, conversation_window: 0 },
  { top_k: 3, adaptive: true, adaptive_max: 9, role_weights: { tool: 0.5 }, media_filter: { extension: 'pdf' } },
  { metadata_filter: { 'gen-tag': 'deep' } }, { metadata_filter: { 'gen-tag': 'deep' }, top_k: 20, recency_weight: 0 }, { metadata_filter: {} },
  { adaptive: true, top_k: 20, adaptive_max: 20 },
]

const CALLERS: readonly Caller[] = ['m2', 'm1', 'w1', 'u1', 'none', 'sub:m2:a3:Explore', 'sub:w1:a4:reviewer']

/** The library's options, as a program that opens the store gives them. */
const LIBRARY_VARIANTS: ReadonlyArray<Record<string, unknown>> = [
  {},
  { topK: 1 }, { topK: 3 }, { topK: 12 },
  { recencyWeight: 0.25 }, { recencyWeight: 0.1, topK: 3 }, { recencyWeight: 1.5, topK: 8 },
  { sortBy: 'chronological' }, { sortBy: 'reverse_chronological', topK: 4 }, { sortBy: 'chronological', recencyWeight: 0.5 }, { sortBy: 'relevance', topK: 3 },
  { adaptive: true }, { adaptive: true, adaptiveMax: 4, topK: 2 }, { adaptive: true, recencyWeight: 0.25 }, { adaptive: true, sortBy: 'chronological' },
  { chapterPlacement: false }, { chapterPlacement: false, recencyWeight: 0.25, topK: 3 },
  { roleWeights: { assistant: 1, tool: 0 } }, { roleWeights: { note: 0.1 }, recencyWeight: 0.25 },
  { lane: 'main' }, { lane: 'main', laneSession: 'm2', topK: 3, recencyWeight: 0.25 }, { lane: 'main', laneSession: 'm1', topK: 3, recencyWeight: 0.25 },
  { lane: 'main', topK: 2, recencyWeight: 0.25 }, { lane: 'main', topK: 1, recencyWeight: 0.25 }, { lane: 'main', laneSession: 'm2', topK: 3 },
  { lane: 'main', laneSession: 'm2', adaptive: true, topK: 3 }, { lane: 'main', laneSession: 'm2', chapterPlacement: false, topK: 3 },
  { lane: 'main', laneSession: 'm2', sortBy: 'chronological', topK: 3 }, { lane: 'main', laneSession: 'm2', topK: 60, recencyWeight: 0.25 },
  { lane: 'main', laneSession: 'm2', topK: 3, recencyWeight: 0.25, metadataFilter: { next_session: true } },
  { lane: 'main', laneSession: 'm2', topK: 3, recencyWeight: 0.25, metadataFilter: { refs: ['x'] } },
  { lane: 'main', laneSession: 'm2', topK: 3, recencyWeight: 0.25, timeRange: { before: NOW_S - 5 * 86_400 } },
  { lane: 'worktree:wt1', laneSession: 'w1', topK: 3, recencyWeight: 0.25 }, { lane: 'worktree:wt1', topK: 5, conversationWindow: 2 },
  { laneScope: { writers: ['Explore'], ids: [] } }, { laneScope: { writers: ['reviewer'], ids: [], writerPrefixes: ['reviewer@'] }, topK: 4, conversationWindow: 2 },
  { laneScope: { writers: [], ids: [], agentIds: ['a1', 'a3'] }, lane: 'main', topK: 4 },
  { metadataFilter: { role: 'user' } }, { metadataFilter: { kind: 'client-side-call' } }, { metadataFilter: { refs: ['x'] }, topK: 3 },
  { mediaFilter: { extension: 'png' } }, { mediaFilter: { mimePrefix: 'image/' }, recencyWeight: 0.25 },
  { excludeNamespaces: ['alpha'] }, { excludeNamespaces: ['beta'], topK: 8, recencyWeight: 0.25 },
  { timeRange: { after: NOW_S - 10 * 86_400 } }, { timeRange: { after: NOW_S - 35 * 86_400, before: NOW_S - 5 * 86_400 }, sortBy: 'reverse_chronological' },
  { conversationWindow: 1 }, { conversationWindow: 3, topK: 3, recencyWeight: 0.25 }, { conversationWindow: 10, topK: 2 },
  { metadataFilter: { 'gen-tag': 'deep' }, topK: 60 }, { metadataFilter: { 'gen-tag': 'deep' }, topK: 60, recencyWeight: 0.25 },
  { metadataFilter: { 'gen-tag': 'deep' }, topK: 60, sortBy: 'chronological' }, { metadataFilter: { 'gen-tag': 'deep' }, topK: 12, sortBy: 'reverse_chronological' },
  { adaptive: true, topK: 20, adaptiveMax: 20 }, { recencyWeight: 0.25, topK: 20, adaptiveMax: 1 },
]

/** The cases of the generated journal, in a fixed order. */
export function generatedCases(): Case[] {
  const cases: Case[] = []
  // Every option with two searches and the two callers a page differs most by; every caller and search with a few.
  TOOL_VARIANTS.forEach((args, v) => {
    for (const [t, text] of TEXTS.entries()) {
      for (const [c, caller] of CALLERS.entries()) {
        const full = t < 2 && c < 3
        const sampled = (v * 7 + t * 3 + c * 5) % 11 === 0
        if (full || sampled || v === 0) cases.push({ door: 'tool', caller, text, args })
      }
    }
  })
  LIBRARY_VARIANTS.forEach((args, v) => {
    for (const [t, text] of [...TEXTS, '', '?! ...'].entries()) {
      // The last ten options (the sifted candidates, the sizes of the list) with every search.
      if (t < 2 || v === 0 || v >= LIBRARY_VARIANTS.length - 10 || (v * 5 + t * 3) % 7 === 0) cases.push({ door: 'library', text, args })
    }
  })
  // The word whose candidates stand in a known order: what each size of the candidate list reaches.
  for (const caller of ['w2', 'none'] as const) {
    for (const args of [{}, { recency_weight: 2 }, { top_k: 20 }, { top_k: 20, recency_weight: 2 }, { top_k: 20, recency_weight: 0 }, { recency_weight: 0 },
      { adaptive: true, adaptive_max: 50 }, { adaptive: true, adaptive_max: 30, recency_weight: 2 }, { top_k: 12, recency_weight: 0.25 }, { sort_by: 'chronological', top_k: 20 },
      { metadata_filter: { session_id: 'w2' }, top_k: 2 }, { metadata_filter: { refs: ['x'] } }]) {
      cases.push({ door: 'tool', caller, text: 'zzpool', args })
    }
  }
  for (const args of [{ topK: 3 }, { topK: 3, recencyWeight: 2 }, { topK: 20 }, { topK: 20, recencyWeight: 2 }, { topK: 13, recencyWeight: 0.25 }, { adaptive: true, adaptiveMax: 50, topK: 3 },
    { lane: 'worktree:wt2', laneSession: 'w2', topK: 3, recencyWeight: 0.25 }, { lane: 'worktree:wt2', laneSession: 'w2', topK: 3 }, { lane: 'worktree:wt2', topK: 2, recencyWeight: 2 },
    { lane: 'worktree:wt2', laneSession: 'w2', topK: 3, adaptive: true }, { lane: 'worktree:wt2', topK: 1 }, { topK: 60 }, { topK: 3, sortBy: 'chronological' }]) {
    cases.push({ door: 'library', text: 'zzpool', args })
  }
  // A namespace left out, where the aside reads: the helpers' trails, and whether anything matched anywhere.
  for (const caller of ['m2', 'm1', 'none'] as const) {
    for (const args of [{ exclude_namespaces: ['alpha'] }, { exclude_namespaces: ['beta'] }, {}, { exclude_namespaces: ['alpha'], metadata_filter: { 'gen-tag': 'deep' } }]) {
      cases.push({ door: 'tool', caller, text: 'alphaonlyword', args })
      cases.push({ door: 'tool', caller, text: 'csrf token mismatch', args })
    }
  }
  const seen = new Set<string>()
  return cases.filter((c) => { const k = caseKey(c); if (seen.has(k)) return false; seen.add(k); return true })
}

/** A case's name in a recording: what was asked, in full. */
export function caseKey(c: Case): string {
  return JSON.stringify([c.door, c.caller ?? null, c.text, c.args])
}

// ── Running a case, and the canonical form of what came back ──────────

export interface Runner {
  run: (c: Case) => Promise<string>
  close: () => Promise<void>
}

/**
 * A runner over one store: the query tool through an in-process client per
 * caller (door `tool`), or `store.query` (door `library`). What it returns is
 * the reply as text: the tool's own text, or the library's hits (and the
 * adaptive decision) as JSON.
 */
export function runnerOver(store: FlatStore, dbPath: string): Runner {
  const clients = new Map<string, Client>()
  const closers: Array<() => Promise<void>> = []
  let calls = 0
  const clientFor = async (session: string | null): Promise<Client> => {
    const key = session ?? ''
    let c = clients.get(key)
    if (!c) {
      const server = createServer(store, { ...(session !== null ? { ccSessionId: session } : {}), info: { storePath: dbPath } })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      c = new Client({ name: 'search-page-diff', version: '0' })
      await server.connect(st)
      await c.connect(ct)
      clients.set(key, c)
      const client = c
      closers.push(async () => { await client.close(); await server.close() })
    }
    return c
  }
  return {
    run: async (c) => {
      if (c.door === 'library') {
        let adaptive: unknown
        const opts = { ...c.args, ...(c.args['adaptive'] === true ? { onAdaptive: (m: unknown) => { adaptive = m } } : {}) } as QueryOptions
        try {
          const hits: QueryResult[] = await store.query(c.text, opts)
          return JSON.stringify({ results: hits, ...(adaptive !== undefined ? { _adaptive: adaptive } : {}) })
        } catch (err) {
          return JSON.stringify({ error: String(err) })
        }
      }
      const caller = c.caller ?? 'none'
      const sub = caller.startsWith('sub:') ? caller.split(':') : null
      const session = caller === 'none' ? null : sub ? sub[1]! : caller
      const client = await clientFor(session)
      let meta: Record<string, unknown> | undefined
      if (c.callId !== undefined) meta = { 'claudecode/toolUseId': c.callId }
      else if (sub) {
        // The caller told as the client's PreToolUse hook tells it: a call record under the call's id.
        const callId = `spd_${String(++calls)}`
        writeCallRecord(dbPath, { sessionId: sub[1]!, agentId: sub[2]!, agentType: sub[3]!, toolName: 'mcp__treecontext__treecontext_query', callId, at: Math.floor(Date.now() / 1000) })
        meta = { 'claudecode/toolUseId': callId }
      }
      try {
        const res = await client.callTool({ name: 'treecontext_query', arguments: { query: c.text, ...c.args } as never, ...(meta ? { _meta: meta } : {}) })
        return (res as { content: Array<{ text: string }> }).content[0]!.text
      } catch (err) {
        return JSON.stringify({ error: String(err) })
      }
    },
    close: async () => { for (const f of closers.splice(0).reverse()) await f() },
  }
}

/** The name the query tool's own description is recorded under. */
export const SURFACE_KEY = 'the query tool as a client is told of it'

/** The query tool as `tools/list` gives it: its description, every parameter's words and every default a client reads. */
export async function querySurface(store: FlatStore): Promise<string> {
  const server = createServer(store, {})
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'search-page-diff', version: '0' })
  await server.connect(st)
  await client.connect(ct)
  try {
    const tools = (await client.listTools()).tools
    return JSON.stringify(tools.find((t) => t.name === 'treecontext_query') ?? null)
  } finally {
    await client.close()
    await server.close()
  }
}

/** A score as two builds, or two machines' math libraries, must agree on it. */
function roundScore(v: number): number {
  return Number.isFinite(v) ? Number(v.toPrecision(12)) : v
}

/**
 * A reply in the form two runs are compared in: node ids replaced by the
 * row's place in the store where `ordinals` is given (a generated journal's
 * ids are new at every build), every `similarity` rounded to twelve digits
 * and so the adaptive decision's `confidence`, which is a quotient of those
 * scores (unrounded, it differed in its last digits on macOS's processors:
 * the release matrix of 0.1.0-beta.6, 76 of 183 adaptive searches), and
 * nothing else touched: every hit, its order, its text, its window, the
 * adaptive decision and every aside are in it.
 */
export function canonical(replyText: string, ordinals?: ReadonlyMap<string, string>): string {
  let text = replyText
  if (ordinals) text = text.replace(/\b[0-9a-f]{32}\b/g, (id) => ordinals.get(id) ?? id)
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return text }
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) out[k] = (k === 'similarity' || k === 'confidence') && typeof x === 'number' ? roundScore(x) : walk(x)
      return out
    }
    return v
  }
  return JSON.stringify(walk(parsed))
}

export interface Recorded {
  /** The page in short, for a reader of a difference: each hit's id and score, in order. */
  page: string
  /** The whole canonical reply, hashed. */
  sha: string
}

/** What a recording keeps of one reply. */
export function recordOf(canonicalText: string): Recorded {
  let page = ''
  try {
    const r = JSON.parse(canonicalText) as { results?: Array<{ nodeId?: string; similarity?: number }>; error?: unknown; isError?: unknown }
    page = Array.isArray(r.results) ? r.results.map((h) => `${String(h.nodeId)}@${String(h.similarity)}`).join(' ') : 'no page'
  } catch { page = 'not JSON' }
  return { page, sha: createHash('sha256').update(canonicalText).digest('hex').slice(0, 16) }
}
