/**
 * The page judge's sets (D1922): what is looked for, by which words, from
 * where and as of when. This file makes the list of searches and reads what
 * the journal says should be found; it runs no search and ranks nothing.
 *
 * The sets lean in different ways on purpose: words of an entry's own reward
 * word match (P2, N, S, V, V14), a note's links reward nearness in time (R),
 * what an agent went on to use rewards what was served then (U).
 */
import type { DatabaseSync } from 'node:sqlite'
import type { MediaFilter, QueryOptions, RoleWeights } from '../../src/core/types.js'
import type { Database } from '../../src/persistence/database.js'
import { decodeContent } from '../../src/persistence/content-codec.js'
import { echoToolOf } from '../../src/persistence/echo-index.js'
import { FULL_TAIL_SEPARATOR } from '../../src/persistence/capture-constants.js'
import { STORE_ONLY_SOURCES } from '../../src/persistence/capture-marks.js'
import { isStoreNotice, isSummaryRow } from '../../src/persistence/fts-columns.js'
import { isPlacedLane, placedLaneOf, type PlacedLane } from '../../src/persistence/lane-scope.js'
import { runRowKindOf } from '../../src/run-kinds.js'
import { refIdsOf } from '../../src/references.js'
import { parseMeta } from '../../src/dedup-identity.js'
import { ORIENTATION_QUERY } from '../fixtures/mature-journal/shape.js'
import { developerTurnsOf, spreadOver } from './journal-reads.js'
import type { Guard } from './judge-mark.js'

// ── The sets ──────────────────────────────────────────────────────────

export type SetId = 'P2' | 'N' | 'S' | 'V' | 'V14' | 'R' | 'U' | 'O1' | 'O2' | 'L'

/** Each set in a report's words, which hold nothing of a store: what is looked for, and which way the set leans by itself. */
export const SETS: Readonly<Record<SetId, { says: string; favours: string; guard: Guard | null }>> = {
  P2: { says: "a developer's turn, six rarest words", favours: 'word match', guard: null },
  N: { says: 'a curated note, six rarest words', favours: 'word match', guard: null },
  S: { says: "a helper's report, six rarest words", favours: 'word match', guard: null },
  V: { says: 'a retired pointer, six rarest words', favours: 'word match', guard: null },
  V14: { says: 'a retired pointer, opening fourteen words', favours: 'word match', guard: null },
  R: { says: 'an entry a note names in refs, as of the note', favours: 'nearness in time', guard: null },
  U: { says: 'an entry the agent then opened or named, as of the search', favours: 'what was served then', guard: 'none lost' },
  O1: { says: 'orientation: the pointer its seat goes to', favours: 'the seat', guard: 'all on' },
  O2: { says: 'orientation: a hit under a day old', favours: 'newer entries', guard: null },
  L: { says: "a helper's report by its task's name, twice the page (nobody was seen asking so)", favours: 'nothing known', guard: null },
}

/** Who searches: the session's own agent in its lane, a session's subagent, or no one the registry places. */
export type Searcher =
  | { kind: 'lane'; lane: PlacedLane; session: string }
  | { kind: 'subagent'; session: string; writer: string; agentId: string; run: string | null }
  | { kind: 'run'; run: string }
  | { kind: 'whole store' }

export interface Search {
  text: string
  /** What the call asked, without the rule and the scope: those are the side's and the searcher's. */
  ask: QueryOptions
  by: Searcher
  /** The moment the search is made as of; null is the copy as it was kept. */
  at: number | null
  /** How many of the rule's pages it asks for, where the ask names no number. */
  pages: number
  /** An agent made it: its reply is measured. */
  recorded: boolean
  /** What should be found: an entry (by id), the seat's pointer, or any hit under a day old. */
  golds: Array<{ set: SetId; id?: string }>
}

// ── The words of a search ─────────────────────────────────────────────

/** The words of a text as the index reads them (flat-store.ts `ftsTokens`). */
const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}_]+/gu) ?? []
/** An id's first characters, a hash: words nobody would search by. */
const ID_LIKE = /\b[0-9a-f]{8,}\b/gi
const READ_CHARS = 2000
const PROMPT_CHARS = 400
const RARE = 6
const OPENING = 14
/** Fewer rare words than this make no search worth asking. */
const FEWEST = 3

/** How many entries hold a word, from the index itself. */
function frequencyIn(db: Database): (word: string) => number {
  db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS temp.judge_words USING fts5vocab(main, 'nodes_fts', 'row')")
  const one = db.prepare('SELECT doc FROM temp.judge_words WHERE term = ?')
  const held = new Map<string, number>()
  return (word) => {
    let n = held.get(word)
    if (n === undefined) { n = Number((one.get(word) as { doc: number } | undefined)?.doc ?? 0); held.set(word, n) }
    return n
  }
}

function rarest(text: string, frequency: (w: string) => number): string | null {
  const words = [...new Set(wordsOf(text.replace(ID_LIKE, ' ')).map((w) => w.toLowerCase()))]
    .filter((w) => w.length > 2 && !/^\d+$/.test(w))
    .map((w) => ({ w, n: frequency(w) })).filter((x) => x.n > 0)
    .sort((a, b) => a.n - b.n).slice(0, RARE).map((x) => x.w)
  return words.length >= FEWEST ? words.join(' ') : null
}

const opening = (text: string): string | null => {
  const words = wordsOf(text.replace(ID_LIKE, ' ')).slice(0, OPENING)
  return words.length >= FEWEST ? words.join(' ') : null
}

// ── A captured tool call, read back ───────────────────────────────────

/** The query tool's arguments that are written `name: value` or `name:` and the text below (hooks/tool-entry.ts `composeToolText`). */
const ARGUMENT = /^((?:query|top_k|conversation_window|scope|run|sort_by|recency_weight|adaptive|adaptive_max|exclude_namespaces|node_id|description|subagent_type|prompt|model|name|isolation|run_in_background)|(?:time_range|key_lookup|metadata_filter|media_filter|role_weights|namespace_weights|list_lanes_with_no_summary)(?:\.[^:\s]+)?):(?: (.*))?$/

/** A captured call's input and output as text: from the whole copy behind the preview where there is one. */
export function callOf(content: string): { input: string; output: string } {
  const full = content.indexOf(`\n${FULL_TAIL_SEPARATOR}\n`)
  const whole = full >= 0 ? `\n${content.slice(full + FULL_TAIL_SEPARATOR.length + 2)}` : content
  const i = whole.indexOf('\nInput:')
  if (i < 0) return { input: '', output: '' }
  const o = whole.indexOf('\nOutput:', i)
  return { input: whole.slice(i + '\nInput:'.length, o < 0 ? undefined : o).trim(), output: o < 0 ? '' : whole.slice(o + '\nOutput:'.length).trim() }
}

const scalar = (v: string): unknown => v === 'true' ? true : v === 'false' ? false : v === 'null' ? null
  : /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v) ? Number(v) : /^\[.*\]$/.test(v) ? v.slice(1, -1).split(', ').filter((x) => x !== '') : v

/** A captured input's arguments, a nested one under its dotted name; an earlier build's is one line of JSON. */
export function argumentsOf(input: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (input.startsWith('{')) {
    try {
      for (const [k, v] of Object.entries(JSON.parse(input) as Record<string, unknown>)) {
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) out[`${k}.${k2}`] = v2
        else out[k] = v
      }
      return out
    } catch { /* read as text below */ }
  }
  let open: string | null = null
  for (const line of input.split('\n')) {
    const m = ARGUMENT.exec(line)
    if (m) {
      if (m[2] !== undefined) { out[m[1]!] = scalar(m[2]); open = null } else { out[m[1]!] = ''; open = m[1]! }
    } else if (open !== null) out[open] = `${String(out[open])}${out[open] === '' ? '' : '\n'}${line}`
  }
  return out
}

/** The arguments under one dotted name, as an object; undefined where there is none. */
function under(args: Record<string, unknown>, name: string): Record<string, unknown> | undefined {
  const found = Object.entries(args).filter(([k]) => k.startsWith(`${name}.`)).map(([k, v]) => [k.slice(name.length + 1), v] as const)
  return found.length > 0 ? Object.fromEntries(found) : undefined
}

/** What a recorded call asked of the store, as the query tool hands it over (server.ts, the treecontext_query handler; the
 *  two are held together by a test that asks both). The rule and the scope are not in it. */
export function askOf(args: Record<string, unknown>): QueryOptions {
  const ask: QueryOptions = {}
  if (typeof args['top_k'] === 'number') ask.topK = args['top_k']
  const filter = under(args, 'metadata_filter')
  if (filter) ask.metadataFilter = filter
  const media = under(args, 'media_filter')
  if (media) {
    ask.mediaFilter = {
      ...(typeof media['filename'] === 'string' ? { filename: media['filename'] } : {}),
      ...(typeof media['extension'] === 'string' ? { extension: media['extension'] } : {}),
      ...(typeof media['mime_prefix'] === 'string' ? { mimePrefix: media['mime_prefix'] } : {}),
    } as MediaFilter
  }
  const roles = under(args, 'role_weights')
  if (roles) ask.roleWeights = roles as RoleWeights
  if (typeof args['recency_weight'] === 'number') ask.recencyWeight = args['recency_weight']
  if (args['sort_by'] === 'chronological' || args['sort_by'] === 'reverse_chronological') ask.listing = args['sort_by']
  if (args['adaptive'] === true) {
    ask.adaptive = true
    if (typeof args['adaptive_max'] === 'number') ask.adaptiveMax = args['adaptive_max']
  }
  if (typeof args['conversation_window'] === 'number') ask.conversationWindow = args['conversation_window']
  const namespaces = under(args, 'namespace_weights')
  if (namespaces) ask.namespaceWeights = namespaces as Record<string, number>
  const range = under(args, 'time_range')
  if (range) ask.timeRange = { ...(typeof range['after'] === 'number' ? { after: range['after'] } : {}), ...(typeof range['before'] === 'number' ? { before: range['before'] } : {}) }
  if (Array.isArray(args['exclude_namespaces']) && args['exclude_namespaces'].length > 0) ask.excludeNamespaces = args['exclude_namespaces'] as string[]
  return ask
}

/** The ids of a recorded reply's hits, in order; null where the reply does not read whole (cut, shielded, an error). */
export function hitsOf(output: string): string[] | null {
  try {
    let reply = JSON.parse(output) as unknown
    if (Array.isArray(reply)) reply = JSON.parse((reply[0] as { text: string }).text) as unknown
    const results = (reply as { results?: unknown }).results
    return Array.isArray(results) ? results.map((r) => String((r as { nodeId: unknown }).nodeId)) : null
  } catch { return null }
}

// ── The list of searches ──────────────────────────────────────────────

interface Row {
  id: string; at: number; session: string | null; source: string | null; content: string | Buffer | null
  metadata_json: string | null; index_col: number | null; meta: Record<string, unknown>
}

/** How long after a search what the agent opens or names is taken for its use (section 7a of the scout's facts). */
const USE_SECONDS = 1800
/** The most entries of a note's `refs` that are looked for. */
const REFS_READ = 3

/** How many of a set's entries were read, of how many the journal holds (R's are the notes, which may name several). */
export interface Read { read: number; there: number }

export interface Drawn {
  searches: Search[]
  /** Set by set. An entry read whose words make no search is among them and is not looked for. */
  read: Record<SetId, Read>
  /** What was met and left out, in counts. */
  left: { repliesNotRead: number; repeats: number }
}

/**
 * Every search of a copy, those made as of now first and then backwards in
 * time, so that the copy is only ever taken back. Every entry of every set is
 * read, unless `sample` names the most of each to draw; what agents searched
 * is whole either way.
 */
export function drawSearches(db: Database, sample = Infinity): Drawn {
  const rows = (db.prepare(
    `SELECT node_id AS id, created_at AS at, session_key AS session, source_label AS source, content, metadata_json, index_col FROM nodes ORDER BY created_at, rowid`,
  ).all() as Array<Omit<Row, 'meta'>>).map((r): Row => ({ ...r, meta: parseMeta(r.metadata_json) ?? {} }))
  const byId = new Map(rows.map((r) => [r.id, r]))
  const text = (r: Row): string => decodeContent(r.content)
  const frequency = frequencyIn(db)
  const newest = newestSessions(db)
  const lanes = new Map<string, PlacedLane | null>()
  const laneOf = (session: string | null): PlacedLane | null => {
    if (session === null) return null
    if (!lanes.has(session)) lanes.set(session, placedLaneOf(db, session))
    return lanes.get(session)!
  }
  /** The newest session of the lane an entry sits in; an entry in no checkout's lane is looked for in the whole store. */
  const today = (session: string | null): Searcher => {
    const lane = laneOf(session)
    const own = lane === null ? undefined : newest.get(lane)
    return lane !== null && own !== undefined ? { kind: 'lane', lane, session: own } : { kind: 'whole store' }
  }

  const read = Object.fromEntries(Object.keys(SETS).map((id) => [id, { read: 0, there: 0 }])) as Record<SetId, Read>
  /** The entries of a set that are read, counted against those there are. */
  const drawn = <T>(ids: readonly SetId[], all: readonly T[]): T[] => {
    const some = spreadOver(all, sample)
    for (const id of ids) read[id] = { read: some.length, there: all.length }
    return some
  }

  const now: Search[] = []
  const look = (set: SetId, words: string | null, id: string, by: Searcher, pages = 1): void => {
    if (words !== null) now.push({ text: words, ask: {}, by, at: null, pages, recorded: false, golds: [{ set, id }] })
  }

  // P2: the developer's turns.
  for (const t of drawn(['P2'], developerTurnsOf(db as unknown as DatabaseSync))) look('P2', rarest(t.text.slice(0, PROMPT_CHARS), frequency), t.id, today(t.session))

  // N: the agent's curated notes, a live pointer among them; bookmarks, a run's rows and the store's own lines are none,
  // and a retired pointer is V's.
  const written = rows.filter((r) => r.source !== 'auto-capture' && !STORE_ONLY_SOURCES.includes(String(r.meta['source'])) && !isSummaryRow(r.meta)
    && !isStoreNotice(r.meta) && runRowKindOf(r.meta) === null && laneOf(r.session) !== null)
  const retired = written.filter((r) => typeof r.meta['superseded_by'] === 'string')
  const notes = written.filter((r) => typeof r.meta['superseded_by'] !== 'string' && r.meta['kind'] !== 'bookmark')
  for (const r of drawn(['N'], notes)) look('N', rarest(text(r).slice(0, READ_CHARS), frequency), r.id, today(r.session))
  // V and V14: the same retired pointers, by two sets of words.
  for (const r of drawn(['V', 'V14'], retired)) {
    look('V', rarest(text(r).slice(0, READ_CHARS), frequency), r.id, today(r.session))
    look('V14', opening(text(r)), r.id, today(r.session))
  }

  // S: the helpers' reports. L: the same kind of entry, by the name the agent gave the task when it started the helper.
  const reports = rows.filter((r) => isSummaryRow(r.meta))
  for (const r of drawn(['S'], reports)) look('S', rarest(text(r).slice(0, READ_CHARS), frequency), r.id, today(r.session))
  const lastReport = new Map<string, Row>()
  for (const r of reports) if (typeof r.meta['_writer_agent_id'] === 'string') lastReport.set(r.meta['_writer_agent_id'], r)
  const named: Array<{ label: string; report: Row }> = []
  for (const r of rows) {
    if (r.source !== 'auto-capture' || (r.meta['tool_name'] !== 'Agent' && r.meta['tool_name'] !== 'Task')) continue
    const call = callOf(text(r))
    // A task's name is one line; what stands below it is an argument this reader does not know.
    const label = String(argumentsOf(call.input)['description'] ?? '').split('\n')[0]!
    const report = lastReport.get(/\bagentId"?:\s*"?([0-9A-Za-z_-]+)/.exec(call.output)?.[1] ?? '')
    if (report !== undefined && new Set(wordsOf(label.toLowerCase())).size >= 2) named.push({ label, report })
  }
  for (const n of drawn(['L'], named)) look('L', n.label, n.report.id, today(n.report.session), 2)

  // R: what a note names in its refs, by the note's own opening, as of the note's moment.
  const then: Search[] = []
  /** What a note names that the journal holds and that is older than the note. */
  const olderNamed = (r: Row): string[] => refIdsOf(r.meta).filter((id) => byId.has(id) && byId.get(id)!.at < r.at)
  const linking = written.filter((r) => olderNamed(r).length > 0)
  for (const r of drawn(['R'], linking)) {
    const words = opening(text(r))
    const golds = olderNamed(r).slice(0, REFS_READ).map((id) => ({ set: 'R' as const, id }))
    const lane = laneOf(r.session)
    if (words !== null) then.push({ text: words, ask: {}, by: lane !== null ? { kind: 'lane', lane, session: r.session! } : { kind: 'whole store' }, at: r.at, pages: 1, recorded: false, golds })
  }

  const recorded = recordedSearches(rows, laneOf)
  then.push(...recorded.searches)
  then.sort((a, b) => b.at! - a.at!)
  for (const g of recorded.searches.flatMap((s) => s.golds)) { read[g.set].read++; read[g.set].there++ }
  return { searches: [...now, ...then], read, left: recorded.left }
}

/** Each placed lane's newest session, as its self registrations have it. */
function newestSessions(db: Database): Map<PlacedLane, string> {
  const out = new Map<PlacedLane, string>()
  for (const r of db.prepare("SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY started_at DESC, rowid DESC").all() as Array<{ session_id: string }>) {
    const lane = placedLaneOf(db, r.session_id)
    if (lane !== null && !out.has(lane)) out.set(lane, r.session_id)
  }
  return out
}

/** The searches agents made, from the journal's own record of each call, with what each agent went on to use. */
function recordedSearches(rows: readonly Row[], laneOf: (s: string | null) => PlacedLane | null): Omit<Drawn, 'read'> {
  const sessions = new Map<string, Row[]>()
  for (const r of rows) {
    if (r.session === null || r.session === '') continue
    const own = sessions.get(r.session)
    if (own) own.push(r)
    else sessions.set(r.session, [r])
  }
  const isSearch = (r: Row): boolean => r.source === 'auto-capture' && echoToolOf(r.meta['tool_name']) === 'treecontext_query' && r.meta['outcome'] === undefined
  const out: Search[] = []
  const left: Drawn['left'] = { repliesNotRead: 0, repeats: 0 }
  for (const [session, own] of sessions) {
    if (!own.some(isSearch)) continue
    const texts = own.map((r) => decodeContent(r.content))
    /** The first eight characters of every id this session's rows have held so far. */
    const met = new Set<string>()
    const asked = new Set<string>()
    own.forEach((r, i) => {
      if (isSearch(r)) {
        const call = callOf(texts[i]!)
        const args = argumentsOf(call.input)
        const text = args['query']
        const hits = hitsOf(call.output)
        if (hits === null) left.repliesNotRead++
        if (typeof text === 'string' && text.trim() !== '' && hits !== null) {
          const fresh = hits.filter((id) => !met.has(id.slice(0, 8)))
          const used = usedAfter(own, texts, i, fresh)
          const agent = typeof r.meta['_writer_agent_id'] === 'string' ? r.meta['_writer_agent_id'] : null
          const again = JSON.stringify([agent, args])
          const lane = laneOf(session)
          const by: Searcher = typeof args['run'] === 'string' ? { kind: 'run', run: args['run'] }
            : args['scope'] === 'all' ? { kind: 'whole store' }
              : agent !== null && typeof r.meta['_writer'] === 'string' && !isPlacedLane(r.meta['_writer']) && lane !== null
                ? { kind: 'subagent', session, writer: r.meta['_writer'], agentId: agent, run: typeof r.meta['_writer_run'] === 'string' ? r.meta['_writer_run'] : null }
                : agent === null && lane !== null ? { kind: 'lane', lane, session } : { kind: 'whole store' }
          const ask = askOf(args)
          const golds: Search['golds'] = used.map((id) => ({ set: 'U', id }))
          const plain = Object.keys(ask).every((k) => k === 'topK' || k === 'conversationWindow' || k === 'recencyWeight')
          if (by.kind === 'lane' && plain && text.trim().toLowerCase() === ORIENTATION_QUERY.toLowerCase()) {
            // A page of one keeps its best hit (D1776), so a call that asked for one is no test of the seat.
            if (ask.topK !== 1) golds.push({ set: 'O1' })
            golds.push({ set: 'O2' })
          }
          // The same call again in the same session says nothing new, unless the agent used what it showed.
          if (asked.has(again) && used.length === 0) left.repeats++
          else out.push({ text, ask, by, at: r.at, pages: 1, recorded: true, golds })
          asked.add(again)
        }
      }
      for (const m of texts[i]!.matchAll(/(?<![0-9a-zA-Z])[0-9a-f]{8}/g)) met.add(m[0])
    })
  }
  return { searches: out, left }
}

/** Of the ids a page first showed, those the same agent opened by id, or named in a note, a reply or a tool call, within the half hour. */
function usedAfter(rows: readonly Row[], texts: readonly string[], i: number, fresh: readonly string[]): string[] {
  if (fresh.length === 0) return []
  const agent = rows[i]!.meta['_writer_agent_id'] ?? null
  const until = rows[i]!.at + USE_SECONDS
  const used = new Set<string>()
  for (let j = i + 1; j < rows.length && rows[j]!.at <= until; j++) {
    const r = rows[j]!
    if ((r.meta['_writer_agent_id'] ?? null) !== agent) continue
    if (r.source === 'auto-capture' && r.meta['role'] === 'user' && typeof r.meta['tool_name'] !== 'string') continue // the developer's words
    if (isSummaryRow(r.meta) || isStoreNotice(r.meta)) continue
    const echo = echoToolOf(r.meta['tool_name'])
    // An id in the words of a further search, or of a status call, is looking for it still and not using it.
    if (echo === 'treecontext_query' || echo === 'treecontext_status') continue
    const said = typeof r.meta['tool_name'] === 'string' ? callOf(texts[j]!).input
      : `${texts[j]!} ${refIdsOf(r.meta).join(' ')}`
    for (const m of said.matchAll(/(?<![0-9a-zA-Z])[0-9a-f]{8}[0-9a-f-]*/g)) for (const id of fresh) if (id.startsWith(m[0])) used.add(id)
  }
  return fresh.filter((id) => used.has(id))
}
