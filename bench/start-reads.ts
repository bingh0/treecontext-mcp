#!/usr/bin/env node
/**
 * What a session start reads: counts, never text (D1763, beta.6 unit u10).
 *
 * A reporting instrument like the others in bench/README.md: it never
 * gates and never writes history.jsonl. It takes a store path, makes its
 * OWN copy in a temporary folder (a SQLite backup of the original, opened
 * read-only; the original is never written), opens the copy with the build
 * under test (so this build's migrations run on the copy) and prints
 * COUNTS ONLY: no entry text, no id beyond a six-character hash of a lane's
 * name, no path. A result can be pasted into the public repository.
 *
 *   npm run bench:startreads -- --store <path to treecontext.db>
 *   ... --json out.json          write the counts (for a later --baseline)
 *   ... --baseline earlier.json  compare with an earlier run's counts
 *   npm run bench:startreads -- --synthetic   the mature-journal generator with one hand-back a session
 *
 * What it reads, per placed lane (the main checkout and each worktree):
 *  - the seat's target as the build defines it (D1776, D1777), for the lane's
 *    newest session: the newest live non-bookmark pointer that shares a word
 *    with the orientation query, that session's own /clear chain's first,
 *    else the lane's: its kind, age, rank for the orientation query at the
 *    served defaults (fusion 0.25, top_k 3, lane scope), whether it is on the
 *    page of three, whether an older pointer with no kind or kind "chapter"
 *    exists, and how many pointers the seat prefers to it share no word with
 *    the query. Where no pointer shares one, the target is the first the seat
 *    prefers, with no rank and off the page. The match is asked of the store
 *    pointer by pointer, never read from the seat;
 *  - the page's own kinds and ages, and whether one report takes two places
 *    on it (an envelope whose `agent-message from` id or task id matches a
 *    summary on the same page);
 *  - the status reply's bytes, in the lane and with scope "all";
 *  - the startup packet's length.
 * Store-wide: the 80 sampled developer prompts of the main lane (every k-th
 * captured developer turn), the own row on the page at 1 and at 3; the
 * length of the /clear packet of every session chain, chains with open runs
 * apart; the subagent lanes "not yet ended", split as the design's C7 reads
 * them.
 *
 * The acceptance is printed as PASS / FAIL / UNMEASURED lines. A line that
 * compares with "today" is UNMEASURED until a --baseline is given: a run's
 * own numbers are the baseline it records.
 *
 * Reading limits, so a number is not over-read: the clear packet is built
 * without the lines told once (field check, stopped runs, briefs), which
 * need a writable session start; the startup packet is the lane's own lines,
 * the record line and the rehydration payload of a session that has no
 * staged rows. Kind words are the writers' own labels; only a short
 * lowercase slug is printed, anything else reads "other".
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync, backup } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { FlatStore } from '../src/flat-store.js'
import { createServer } from '../src/server/server.js'
import { DEFAULT_RECENCY_WEIGHT } from '../src/server/query-telemetry.js'
import { ORIENTATION_QUERY } from './fixtures/mature-journal/shape.js'
import { buildMatureJournal, scratchFile, type BuildOptions } from './fixtures/mature-journal/index.js'
import { MAIN_WRITER, WORKTREE_WRITER_PREFIX } from '../src/persistence/session-registry.js'
import { placementsOf } from '../src/persistence/lane-scope.js'
import { laneOfRow, laneWriterOf, MAIN_LANE } from '../src/references.js'
import { checkpointKindOf } from '../src/checkpoints.js'
import { parseMeta } from '../src/dedup-identity.js'
import { clientFenceSql } from '../src/persistence/session-registry.js'
import { agentMessageFromOf } from '../src/door-tools.js'
import { readTaskNotificationOf } from '../src/workflow-runs.js'
import { SUBAGENT_SUMMARY_KIND } from '../src/run-kinds.js'
import { OUTCOME_LIVE } from '../src/subagent-endings.js'
import { CLIENT_ENVELOPE_KIND } from '../src/persistence/capture-marks.js'
import { PACKET_BUDGET_CHARS, buildClearPacket, localDateOf, selfLines, sessionChain } from '../src/checkpoints.js'
import { PACKET_RECORD_LINE } from '../src/record-guidance.js'
import { openRunsOf, composeRunsSection } from '../src/packet-runs.js'
import { hookTreeOf } from '../src/hooks/hook-store.js'
import { buildRehydrationPayload } from '../src/hooks/shared.js'
import type { PlacedLane } from '../src/persistence/lane-scope.js'
import type { QueryResult } from '../src/core/types.js'

// ── What the instrument reads, as constants ───────────────────────────

/** The page the served query tool returns by default. */
const PAGE = 3
/** How deep the target's rank is looked for. */
const RANK_DEPTH = 400
/** The number of sampled developer prompts (D1763). */
const PROMPT_SAMPLE = 80
/** The longest a sampled prompt is as a query. */
const PROMPT_CHARS = 400
/** The most chain heads whose clear packet is built (newest first). */
const CHAIN_CAP = 300
/** Acceptance thresholds (D1763). */
export const ACCEPT = { promptDrops: 2, statusBytes: 10 * 1024, statusShare: 0.4 } as const

// ── The report ────────────────────────────────────────────────────────

export interface Target {
  kind: string
  ageDays: number
  /** 1-based rank in the deep list, null when the search does not match it. */
  rank: number | null
  onPage: boolean
  /** An older live pointer of the lane with no kind or kind "chapter". */
  olderChapterLike: boolean
  /** Pointers the seat prefers to this one that share no word with the search (D1778); all of the lane's where none shares one. */
  preferredUnmatched: number
}

export interface LaneReading {
  /** `main`, or `worktree#<six hex of the name's hash>`. */
  lane: string
  livePointers: number
  target: Target | null
  page: Array<{ kind: string; ageDays: number }>
  doubledOnPage: number
  statusBytes: number | null
  startupPacketChars: number | null
}

export interface Spread { n: number; min: number; median: number; p90: number; max: number; overBudget: number }

export interface StartReadsReport {
  store: { nodes: number; livePointers: number; placedLanes: number; selfSessions: number }
  lanes: LaneReading[]
  statusAllBytes: number | null
  prompts: {
    sampled: number; ownAt1: number; ownAt3: number; doubledPages: number
    /** A hash of the sampled row ids and one character per prompt (1 on the page of three, 0 off it), for a later comparison. */
    sampleHash: string; onPageBits: string
  }
  clear: { chains: number; all: Spread; withRuns: Spread }
  notYetEnded: {
    lanesListed: number; live: number
    /** C7: no `started_schema` of its own and started before the store's first stamped session. */
    liveBeforeBeta5: number; liveSinceBeta5: number
    /** The design draft's marker: the lane's session has a self row with no `started_schema`. */
    liveOfUnstampedSession: number
  }
}

export interface AcceptanceLine { name: string; verdict: 'PASS' | 'FAIL' | 'UNMEASURED'; detail: string }

// ── Small helpers ─────────────────────────────────────────────────────

const short = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 6)
const laneLabel = (lane: string): string => lane === MAIN_WRITER ? 'main' : `worktree#${short(lane)}`
const days = (nowSec: number, at: number): number => Math.round(((nowSec - at) / 86400) * 10) / 10
const SLUG = /^[a-z][a-z0-9-]{0,31}$/
/** A writer's own kind word, printed only as a short slug. */
const kindWord = (k: unknown): string => typeof k === 'string' && SLUG.test(k) ? k : k === undefined || k === null ? 'none' : 'other'

function parse(json: string | null): Record<string, unknown> | null {
  if (!json) return null
  try { const v = JSON.parse(json) as unknown; return v !== null && typeof v === 'object' ? v as Record<string, unknown> : null } catch { return null }
}

export function spreadOf(values: number[], budget = PACKET_BUDGET_CHARS): Spread {
  if (values.length === 0) return { n: 0, min: 0, median: 0, p90: 0, max: 0, overBudget: 0 }
  const v = [...values].sort((a, b) => a - b)
  const at = (q: number): number => v[Math.min(v.length - 1, Math.floor(q * v.length))]!
  return { n: v.length, min: v[0]!, median: at(0.5), p90: at(0.9), max: v.at(-1)!, overBudget: v.filter((x) => x > budget).length }
}

/** What a hit is, in a word: a pointer's kind, or the captured row's column. */
function hitKindOf(h: QueryResult): string {
  const m = h.metadata
  if (m?.['source'] === 'auto-capture') {
    if (typeof m['tool_name'] === 'string') return 'tool'
    return m['role'] === 'user' ? (m['kind'] === CLIENT_ENVELOPE_KIND ? 'envelope' : 'developer') : 'assistant'
  }
  if (m?.['kind'] === SUBAGENT_SUMMARY_KIND) return 'summary'
  return `note:${kindWord(m?.['kind'])}`
}

/**
 * How many reports the page shows twice: an envelope (user column, the
 * client's `<agent-message from="id">` or `<task-notification>` with a task
 * id) beside a summary row of the same subagent (its agent id) or of the
 * run that task launched (workflow_launches), both on the page.
 */
export function doubledOn(page: readonly QueryResult[], runOfTask: ReadonlyMap<string, string>): number {
  const agents = new Set<string>()
  const runs = new Set<string>()
  for (const h of page) {
    if (h.metadata?.['kind'] !== SUBAGENT_SUMMARY_KIND) continue
    const a = h.metadata['_writer_agent_id']
    if (typeof a === 'string') agents.add(a)
    const r = h.metadata['run']
    if (typeof r === 'string') runs.add(r)
  }
  let doubled = 0
  for (const h of page) {
    if (h.metadata?.['kind'] === SUBAGENT_SUMMARY_KIND) continue
    const from = agentMessageFromOf(h.content)
    if (from !== null && agents.has(from)) { doubled++; continue }
    const note = readTaskNotificationOf(h.content)
    const run = note ? runOfTask.get(note.done.taskId) : undefined
    if (run !== undefined && runs.has(run)) doubled++
  }
  return doubled
}

// ── The copy ──────────────────────────────────────────────────────────

/** A SQLite backup of `source` into a fresh temporary folder, taken from a
 *  read-only connection: the original is never written. Backup, not a file
 *  copy, so a store in WAL mode is read at one moment, and not VACUUM INTO,
 *  which renumbers rowids the contentless FTS index is keyed on. */
export async function copyStore(source: string): Promise<{ file: string; remove: () => void }> {
  if (!existsSync(source)) throw new Error('no store at the path given')
  const dir = mkdtempSync(join(tmpdir(), 'tc-start-reads-'))
  const file = join(dir, 'copy.db')
  const remove = (): void => rmSync(dir, { recursive: true, force: true })
  const src = new DatabaseSync(source, { readOnly: true })
  try { await backup(src, file) } catch (err) { remove(); throw err } finally { src.close() }
  return { file, remove }
}

// ── The measurement ───────────────────────────────────────────────────

interface SelfRow { session_id: string; worktree: string | null; branch: string | null; toplevel: string | null; started_at: number }

export async function measureStartReads(storePath: string, opts: { nowSec?: number } = {}): Promise<StartReadsReport> {
  const copy = await copyStore(storePath)
  try { return await measureCopy(copy.file, opts.nowSec ?? Math.floor(Date.now() / 1000)) } finally { copy.remove() }
}

/** Measure a store that is already a private copy (the test's seam). */
export async function measureCopy(file: string, nowSec: number): Promise<StartReadsReport> {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(file)), ownsDatabase: true, retentionInterval: 1_000_000_000 })
  // The helpers of the hooks read through a second plain connection.
  const raw = new DatabaseSync(file)
  try {
    return await measure(store, raw, file, nowSec)
  } finally {
    raw.close()
    await store.close()
  }
}

interface LivePointer { nodeId: string; session: string | null; kind: string; createdAt: number; metadata: Record<string, unknown> | null }

/** Every live pointer of one lane, newest first, with no cap: `status` cuts its list to 20 (MAX_RESUME_POINTERS),
 *  which would hide the count and any older chapter. The same rows and order as status reads. */
function livePointersOf(raw: DatabaseSync, lane: PlacedLane): LivePointer[] {
  const rows = raw.prepare(
    `SELECT node_id, created_at, metadata_json, session_key FROM nodes
      WHERE (json_extract(metadata_json, '$.next_session') = 1 OR json_extract(metadata_json, '$.status') = 'active')
        AND ${clientFenceSql('metadata_json')}
      ORDER BY created_at DESC, rowid DESC`,
  ).all() as unknown as Array<{ node_id: string; created_at: number; metadata_json: string | null; session_key: string | null }>
  const placed = placementsOf(raw as never, rows.map((r) => r.session_key))
  const own = laneWriterOf({ _writer: lane })
  const out: LivePointer[] = []
  for (const r of rows) {
    const meta = parseMeta(r.metadata_json)
    if (laneOfRow(meta, placed.get(r.session_key ?? '')) !== own) continue
    out.push({ nodeId: r.node_id, session: r.session_key, kind: checkpointKindOf(meta), createdAt: r.created_at, metadata: meta })
  }
  return out
}

function count(raw: DatabaseSync, sql: string, ...p: Array<string | number>): number {
  return Number((raw.prepare(sql).get(...p) as { c: number }).c)
}

async function measure(store: FlatStore, raw: DatabaseSync, file: string, nowSec: number): Promise<StartReadsReport> {
  const queryAt = (text: string, topK: number, lane: PlacedLane, session: string): Promise<QueryResult[]> =>
    store.query(text, { topK, lane, laneSession: session, recencyWeight: DEFAULT_RECENCY_WEIGHT, conversationWindow: 0 })
  /** Whether the search matches this pointer at all, asked over the rows of its own moment with no seat. */
  const matches = async (text: string, lane: PlacedLane, p: LivePointer): Promise<boolean> =>
    (await store.query(text, { topK: RANK_DEPTH, lane, timeRange: { after: p.createdAt, before: p.createdAt }, chapterPlacement: false, conversationWindow: 0 }))
      .some((h) => h.nodeId === p.nodeId)

  const runOfTask = new Map<string, string>()
  try {
    for (const r of raw.prepare('SELECT task_id, run FROM workflow_launches').all() as Array<{ task_id: string; run: string | null }>) {
      if (r.run) runOfTask.set(r.task_id, r.run)
    }
  } catch { /* a store older than the table has no launches */ }

  // Placed lanes: each lane a self registration names, read through its newest session.
  const hasSchema = ((): boolean => { try { raw.prepare('SELECT started_schema FROM session_registry LIMIT 1').get(); return true } catch { return false } })()
  const selves = raw.prepare(
    "SELECT session_id, worktree, branch, toplevel, started_at FROM session_registry WHERE agent_id = '' ORDER BY started_at DESC, rowid DESC",
  ).all() as unknown as SelfRow[]
  const laneSessions = new Map<PlacedLane, SelfRow>()
  for (const s of selves) {
    const lane: PlacedLane = s.worktree ? `${WORKTREE_WRITER_PREFIX}${s.worktree}` : MAIN_WRITER
    if (!laneSessions.has(lane)) laneSessions.set(lane, s)
  }

  const open = async <T>(session: string, fn: (c: Client) => Promise<T>): Promise<T> => {
    const server = createServer(store, { ccSessionId: session })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'start-reads', version: '0' })
    await server.connect(st)
    await client.connect(ct)
    try { return await fn(client) } finally { await client.close(); await server.close() }
  }
  const statusBytes = (c: Client, scope?: 'all'): Promise<number> =>
    c.callTool({ name: 'treecontext_status', arguments: scope ? { scope } : {} })
      .then((r) => Buffer.byteLength((r as { content: Array<{ text: string }> }).content[0]!.text, 'utf8'))

  const lanes: LaneReading[] = []
  let allBytes: number | null = null
  for (const [lane, self] of laneSessions) {
    const pointers = livePointersOf(raw, lane)
    // The seat's target (D1776): the lane's live pointers that are not bookmarks in the seat's order, the session's
    // own /clear chain first, each newest first; the first of them the search matches (D1777), else the first.
    const chain = new Set(sessionChain(raw as never, self.session_id))
    const plans = pointers.filter((p) => p.kind !== 'bookmark')
    const mine = (p: LivePointer): boolean => chain.has(p.session ?? '')
    const order = [...plans.filter(mine), ...plans.filter((p) => !mine(p))]
    let target: Target | null = null
    let page: QueryResult[] = []
    try {
      page = await queryAt(ORIENTATION_QUERY, PAGE, lane, self.session_id)
      let found = 0
      while (found < order.length && !await matches(ORIENTATION_QUERY, lane, order[found]!)) found++
      const targetPtr = order[found] ?? order[0]
      if (targetPtr) {
        // One place past the depth: the seat gives a target ranked past the list its last place, which is no rank.
        const deep = (await queryAt(ORIENTATION_QUERY, RANK_DEPTH + 1, lane, self.session_id)).slice(0, RANK_DEPTH)
        const rank = deep.findIndex((h) => h.nodeId === targetPtr.nodeId)
        target = {
          kind: kindWord(targetPtr.metadata?.['kind']),
          ageDays: days(nowSec, targetPtr.createdAt),
          rank: rank >= 0 ? rank + 1 : null,
          onPage: page.some((h) => h.nodeId === targetPtr.nodeId),
          preferredUnmatched: found,
          olderChapterLike: pointers.slice(pointers.indexOf(targetPtr) + 1).some((p) => {
            const k = p.metadata?.['kind']
            return k === undefined || k === null || k === 'chapter'
          }),
        }
      }
    } catch { /* a lane the search cannot read is reported without a page */ }
    let bytes: number | null = null
    try { bytes = await open(self.session_id, (c) => statusBytes(c)) } catch { /* left unmeasured */ }
    if (allBytes === null) { try { allBytes = await open(self.session_id, (c) => statusBytes(c, 'all')) } catch { /* left unmeasured */ } }
    let packet: number | null = null
    try {
      const own = selfLines(raw as never, self, nowSec)
      const rest = buildRehydrationPayload(raw, self.session_id, 'startup', file, { selfLinesShown: own.length > 0, readOnly: true })
      packet = [...own, PACKET_RECORD_LINE, ...(rest ? [rest] : [])].join('\n').length
    } catch { /* left unmeasured */ }
    lanes.push({
      lane: laneLabel(lane),
      livePointers: pointers.length,
      target,
      page: page.map((h) => ({ kind: hitKindOf(h), ageDays: days(nowSec, h.createdAt) })),
      doubledOnPage: doubledOn(page, runOfTask),
      statusBytes: bytes,
      startupPacketChars: packet,
    })
  }
  if (allBytes === null) {
    // No placed lane: a status with no caller the server can place reads flat, the whole store.
    try { allBytes = await open('none', (c) => statusBytes(c, 'all')) } catch { /* left unmeasured */ }
  }

  // ── The 80 sampled developer prompts of the main lane ──
  const rows = raw.prepare(
    `SELECT node_id, content, metadata_json, session_key FROM nodes
      WHERE COALESCE(source_label, '') = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user'
        AND json_extract(metadata_json, '$.tool_name') IS NULL
        AND COALESCE(json_extract(metadata_json, '$.kind'), '') != '${CLIENT_ENVELOPE_KIND}'
      ORDER BY created_at ASC, rowid ASC`,
  ).all() as unknown as Array<{ node_id: string; content: string | Buffer | null; metadata_json: string | null; session_key: string | null }>
  const placed = placementsOf(raw as never, rows.map((r) => r.session_key))
  const turns: Array<{ id: string; text: string }> = []
  for (const r of rows) {
    if (laneOfRow(parse(r.metadata_json), placed.get(r.session_key ?? '')) !== MAIN_LANE) continue
    const text = decodeContent(r.content)
    // An old client envelope carries no kind: the notification and the hand-back are read by their own tests.
    if (agentMessageFromOf(text) !== null || readTaskNotificationOf(text) !== null) continue
    turns.push({ id: r.node_id, text })
  }
  const step = Math.max(1, Math.floor(turns.length / PROMPT_SAMPLE))
  const sample = turns.filter((_, i) => i % step === 0).slice(0, PROMPT_SAMPLE)
  const mainSession = laneSessions.get(MAIN_WRITER)?.session_id ?? ''
  let ownAt1 = 0
  let ownAt3 = 0
  let doubledPages = 0
  let bits = ''
  for (const t of sample) {
    const q = t.text.slice(0, PROMPT_CHARS)
    try {
      const one = await queryAt(q, 1, MAIN_WRITER, mainSession)
      const three = await queryAt(q, PAGE, MAIN_WRITER, mainSession)
      if (one.some((h) => h.nodeId === t.id)) ownAt1++
      const on = three.some((h) => h.nodeId === t.id)
      if (on) ownAt3++
      bits += on ? '1' : '0'
      if (doubledOn(three, runOfTask) > 0) doubledPages++
    } catch { bits += '0' }
  }

  // ── The /clear packet of every session chain ──
  const treeId = hookTreeOf(raw as never, store.namespace)
  const chains = selves.map((s) => sessionChain(raw as never, s.session_id))
  const inside = new Set(chains.flatMap((c) => c.slice(1)))
  const heads = chains.filter((c) => !inside.has(c[0]!)).slice(0, CHAIN_CAP)
  const lengths: number[] = []
  const withRuns: number[] = []
  const date = localDateOf(new Date(nowSec * 1000))
  for (const chain of heads) {
    try {
      const openRuns = openRunsOf(raw as never, treeId, chain)
      const placement = openRuns.length > 0
        ? { compose: (room: number) => composeRunsSection(openRuns, room, nowSec), briefs: { full: 0, one: 0 } }
        : undefined
      const text = buildClearPacket(raw as never, chain, nowSec, date, [], placement).text
      ;(openRuns.length > 0 ? withRuns : lengths).push(text.length)
    } catch { /* a chain the packet cannot read is left out of the spread */ }
  }

  // ── Lanes "not yet ended", split as C7 reads them ──
  const stamped = hasSchema
    ? (raw.prepare("SELECT MIN(started_at) AS at FROM session_registry WHERE agent_id = '' AND started_schema IS NOT NULL").get() as { at: number | null }).at
    : null
  const unstampedSessions = new Set(hasSchema
    ? (raw.prepare("SELECT session_id FROM session_registry WHERE agent_id = '' AND started_schema IS NULL").all() as Array<{ session_id: string }>).map((r) => r.session_id)
    : selves.map((s) => s.session_id))
  const ownStamp = new Map<string, number | null>()
  if (hasSchema) {
    for (const r of raw.prepare("SELECT session_id, agent_id, started_schema FROM session_registry WHERE agent_id != ''").all() as Array<{ session_id: string; agent_id: string; started_schema: number | null }>) {
      ownStamp.set(`${r.session_id}\u0000${r.agent_id}`, r.started_schema)
    }
  }
  const lanesListed = store.subagentLanes()
  const live = lanesListed.filter((l) => l.outcome === OUTCOME_LIVE)
  let before = 0
  for (const l of live) {
    const own = ownStamp.get(`${l.session_id}\u0000${l.agent_id}`) ?? null
    if (own === null && (stamped === null || l.started_at < stamped)) before++
  }

  const pointerRows = count(raw, "SELECT COUNT(*) AS c FROM nodes WHERE (json_extract(metadata_json, '$.next_session') = 1 OR json_extract(metadata_json, '$.status') = 'active')")
  return {
    store: { nodes: count(raw, 'SELECT COUNT(*) AS c FROM nodes'), livePointers: pointerRows, placedLanes: laneSessions.size, selfSessions: selves.length },
    lanes,
    statusAllBytes: allBytes,
    prompts: { sampled: sample.length, ownAt1, ownAt3, doubledPages, sampleHash: short(sample.map((t) => t.id).join(',')), onPageBits: bits },
    clear: { chains: heads.length, all: spreadOf([...lengths, ...withRuns]), withRuns: spreadOf(withRuns) },
    notYetEnded: {
      lanesListed: lanesListed.length, live: live.length, liveBeforeBeta5: before, liveSinceBeta5: live.length - before,
      liveOfUnstampedSession: live.filter((l) => unstampedSessions.has(l.session_id)).length,
    },
  }
}

// ── The acceptance ────────────────────────────────────────────────────

/** The acceptance of D1763, as lines. `baseline` is an earlier run's report
 *  (the status size and the prompts' bits "today" are read from it). */
export function acceptanceOf(r: StartReadsReport, baseline?: StartReadsReport | null): AcceptanceLine[] {
  const out: AcceptanceLine[] = []
  const targeted = r.lanes.filter((l) => l.target !== null)
  const off = targeted.filter((l) => !l.target!.onPage).length
  out.push({
    name: "the seat's pointer is on the page in every checkout",
    verdict: targeted.length === 0 ? 'UNMEASURED' : off === 0 ? 'PASS' : 'FAIL',
    detail: targeted.length === 0 ? 'no placed lane holds a live non-bookmark pointer' : `${targeted.length - off} of ${targeted.length} lanes with a target show it on the page of ${PAGE}`,
  })
  const doubled = r.lanes.reduce((n, l) => n + l.doubledOnPage, 0) + r.prompts.doubledPages
  out.push({ name: 'no page shows one report twice', verdict: doubled === 0 ? 'PASS' : 'FAIL', detail: `${doubled} doubled report(s) over ${r.lanes.length} orientation pages and ${r.prompts.sampled} prompt pages` })
  if (baseline && baseline.prompts.sampled > 0) {
    const same = baseline.prompts.sampleHash === r.prompts.sampleHash
    let drops: number
    if (same) { drops = 0; for (let i = 0; i < r.prompts.onPageBits.length; i++) if (baseline.prompts.onPageBits[i] === '1' && r.prompts.onPageBits[i] === '0') drops++ }
    else drops = Math.max(0, baseline.prompts.ownAt3 - r.prompts.ownAt3)
    out.push({
      name: `no more than ${ACCEPT.promptDrops} of ${PROMPT_SAMPLE} sampled prompts drop off their page`,
      verdict: drops <= ACCEPT.promptDrops ? 'PASS' : 'FAIL',
      detail: `${drops} dropped against the baseline (${same ? 'same sample, one by one' : 'the sample differs, compared by count'}); own row on the page of ${PAGE}: ${r.prompts.ownAt3} of ${r.prompts.sampled}`,
    })
  } else {
    out.push({ name: `no more than ${ACCEPT.promptDrops} of ${PROMPT_SAMPLE} sampled prompts drop off their page`, verdict: 'UNMEASURED', detail: `no baseline given; this run is the baseline: own row on the page of ${PAGE} ${r.prompts.ownAt3} of ${r.prompts.sampled}, at 1 ${r.prompts.ownAt1}` })
  }
  const main = r.lanes.find((l) => l.lane === 'main')?.statusBytes ?? null
  if (main === null) {
    out.push({ name: 'status in the main checkout at most 10 KB', verdict: 'UNMEASURED', detail: 'no placed main lane in this store' })
  } else {
    out.push({ name: 'status in the main checkout at most 10 KB', verdict: main <= ACCEPT.statusBytes ? 'PASS' : 'FAIL', detail: `${main} bytes` })
    const was = baseline?.lanes.find((l) => l.lane === 'main')?.statusBytes ?? null
    out.push(was === null
      ? { name: "status in the main checkout at most 40% of today's size", verdict: 'UNMEASURED', detail: `no baseline given; this run's ${main} bytes is the baseline` }
      : { name: "status in the main checkout at most 40% of today's size", verdict: main <= was * ACCEPT.statusShare ? 'PASS' : 'FAIL', detail: `${main} of ${was} bytes, ${Math.round((main / was) * 100)}%` })
  }
  return out
}

// ── The output: counts only ───────────────────────────────────────────

const spread = (s: Spread): string => s.n === 0 ? 'none' : `n ${s.n}, min ${s.min}, median ${s.median}, p90 ${s.p90}, max ${s.max}, over ${PACKET_BUDGET_CHARS}: ${s.overBudget}`

export function renderReport(r: StartReadsReport, baseline?: StartReadsReport | null): string {
  const l: string[] = []
  l.push('start-reads: counts only (no entry text, no id, no path)')
  l.push(`store: ${r.store.nodes} entries, ${r.store.livePointers} live pointers, ${r.store.placedLanes} placed lanes, ${r.store.selfSessions} sessions`)
  for (const lane of r.lanes) {
    l.push(`lane ${lane.lane}: ${lane.livePointers} live pointers`)
    const t = lane.target
    l.push(t === null
      ? '  seat target: none (no live non-bookmark pointer)'
      : `  seat target: kind ${t.kind}, ${t.ageDays} days old, rank ${t.rank ?? `not in the first ${RANK_DEPTH}`}, ${t.onPage ? 'on' : 'off'} the page of ${PAGE}; an older pointer with no kind or kind chapter: ${t.olderChapterLike ? 'yes' : 'no'}; pointers preferred to it that share no word with the search: ${t.preferredUnmatched}`)
    l.push(`  page of ${PAGE}: ${lane.page.length === 0 ? 'empty' : lane.page.map((p) => `${p.kind} ${p.ageDays}d`).join(', ')}; doubled reports: ${lane.doubledOnPage}`)
    l.push(`  status: ${lane.statusBytes ?? 'unmeasured'} bytes; startup packet: ${lane.startupPacketChars ?? 'unmeasured'} chars`)
  }
  l.push(`status with scope "all": ${r.statusAllBytes ?? 'unmeasured'} bytes`)
  l.push(`prompts: ${r.prompts.sampled} sampled; own row at 1: ${r.prompts.ownAt1}, on the page of ${PAGE}: ${r.prompts.ownAt3}; pages with a doubled report: ${r.prompts.doubledPages}`)
  l.push(`clear packet, ${r.clear.chains} chains: ${spread(r.clear.all)}`)
  l.push(`clear packet, chains with open runs: ${spread(r.clear.withRuns)}`)
  const n = r.notYetEnded
  l.push(`subagent lanes: ${n.lanesListed} listed, ${n.live} not yet ended; of those, from before beta.5 by C7: ${n.liveBeforeBeta5}, since: ${n.liveSinceBeta5}; of a session with no started_schema: ${n.liveOfUnstampedSession}`)
  l.push('acceptance:')
  for (const a of acceptanceOf(r, baseline)) l.push(`  ${a.verdict}: ${a.name} (${a.detail})`)
  return l.join('\n')
}

// ── The command ───────────────────────────────────────────────────────

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** The synthetic arm (D1763): the mature-journal generator with one subagent hand-back a session, built into a
 *  scratch folder, measured as a store given by path would be. Slow (it runs the real hooks): a few minutes. */
export async function measureSynthetic(build: Omit<BuildOptions, 'handBacks' | 'mutateText'> = {}): Promise<StartReadsReport> {
  const scratch = scratchFile('tc-start-reads-synthetic-')
  try {
    await buildMatureJournal(scratch.file, { ...build, handBacks: true })
    return await measureCopy(scratch.file, Math.floor(Date.now() / 1000))
  } finally {
    scratch.remove()
  }
}

async function main(): Promise<void> {
  const store = arg('--store')
  if (process.argv.includes('--synthetic')) {
    console.log(renderReport(await measureSynthetic()))
    return
  }
  if (!store) { console.error('usage: start-reads --store <treecontext.db> [--json <out.json>] [--baseline <earlier.json>] | start-reads --synthetic'); process.exit(2) }
  const baselineFile = arg('--baseline')
  const baseline = baselineFile ? JSON.parse(readFileSync(baselineFile, 'utf8')) as StartReadsReport : null
  const report = await measureStartReads(store)
  console.log(renderReport(report, baseline))
  const out = arg('--json')
  if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
}

if (process.argv[1] && /[\\/]start-reads\.ts$/.test(process.argv[1])) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : String(err)); process.exit(1) })
}
