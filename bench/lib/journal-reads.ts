/**
 * What the instruments over a real journal read of it (bench/start-reads.ts,
 * bench/page-judge.ts), each spelled once: a private copy of a store, a
 * lane's live pointers, the pointer the seat goes to, the developer's turns.
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, type DatabaseSync } from 'node:sqlite'
import { openRaw } from '../../src/persistence/node-sqlite.js'
import { decodeContent } from '../../src/persistence/content-codec.js'
import { clientFenceSql } from '../../src/persistence/session-registry.js'
import { placementsOf, type PlacedLane } from '../../src/persistence/lane-scope.js'
import { CLIENT_ENVELOPE_KIND, PEER_MESSAGE_KIND } from '../../src/persistence/capture-marks.js'
import { laneOfRow, laneWriterOf } from '../../src/references.js'
import { checkpointKindOf, sessionChain } from '../../src/checkpoints.js'
import { parseMeta } from '../../src/dedup-identity.js'
import { agentMessageFromOf } from '../../src/door-tools.js'
import { readTaskNotificationOf } from '../../src/workflow-runs.js'
import { promptKindOf } from '../../src/prompt-kind.js'

/** A SQLite backup of `source` as `file`, taken from a read-only connection:
 *  the source is never written. Backup, not a file copy, so a store in WAL
 *  mode is read at one moment, and not VACUUM INTO, which renumbers rowids
 *  the contentless FTS index is keyed on. */
export async function backupTo(source: string, file: string): Promise<void> {
  const src = openRaw(source, { readOnly: true })
  try { await backup(src, file) } finally { src.close() }
}

/** `backupTo` into a fresh temporary folder of its own. */
export async function copyStore(source: string, prefix = 'tc-start-reads-'): Promise<{ file: string; remove: () => void }> {
  if (!existsSync(source)) throw new Error('no store at the path given')
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const file = join(dir, 'copy.db')
  const remove = (): void => rmSync(dir, { recursive: true, force: true })
  try { await backupTo(source, file) } catch (err) { remove(); throw err }
  return { file, remove }
}

export interface LivePointer { nodeId: string; session: string | null; kind: string; createdAt: number; metadata: Record<string, unknown> | null }

/** Every live pointer of one lane, newest first, with no cap: `status` cuts its list to 20 (MAX_RESUME_POINTERS),
 *  which would hide the count and any older chapter. The same rows and order as status reads. */
export function livePointersOf(raw: DatabaseSync, lane: PlacedLane): LivePointer[] {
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

/** The seat's target (D1776): the lane's live pointers that are not bookmarks in the seat's order, the session's
 *  own /clear chain first, each newest first; the first of them the search matches (D1777), else the first, with how
 *  many stand before it that the search does not match. */
export async function seatTargetOf(
  raw: DatabaseSync, pointers: readonly LivePointer[], session: string, matches: (p: LivePointer) => Promise<boolean>,
): Promise<{ target: LivePointer | null; matched: boolean; passed: number }> {
  const chain = new Set(sessionChain(raw as never, session))
  const plans = pointers.filter((p) => p.kind !== 'bookmark')
  const mine = (p: LivePointer): boolean => chain.has(p.session ?? '')
  const order = [...plans.filter(mine), ...plans.filter((p) => !mine(p))]
  let passed = 0
  while (passed < order.length && !await matches(order[passed]!)) passed++
  return { target: order[passed] ?? order[0] ?? null, matched: passed < order.length, passed }
}

export interface DeveloperTurn { id: string; text: string; session: string; lane: PlacedLane }

/** The developer's turns the hooks captured in a placed lane, oldest first: what the client delivered as a prompt
 *  and what another session sent are not theirs. */
export function developerTurnsOf(raw: DatabaseSync): DeveloperTurn[] {
  const rows = raw.prepare(
    `SELECT node_id, content, metadata_json, session_key FROM nodes
      WHERE COALESCE(source_label, '') = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user'
        AND json_extract(metadata_json, '$.tool_name') IS NULL
        AND COALESCE(json_extract(metadata_json, '$.kind'), '') NOT IN ('${CLIENT_ENVELOPE_KIND}', '${PEER_MESSAGE_KIND}')
      ORDER BY created_at ASC, rowid ASC`,
  ).all() as unknown as Array<{ node_id: string; content: string | Buffer | null; metadata_json: string | null; session_key: string | null }>
  const placed = placementsOf(raw as never, rows.map((r) => r.session_key))
  const turns: DeveloperTurn[] = []
  for (const r of rows) {
    const lane = placed.get(r.session_key ?? '')
    if (!lane || laneOfRow(parseMeta(r.metadata_json), lane) !== laneWriterOf({ _writer: lane })) continue
    const text = decodeContent(r.content)
    // An old client envelope carries no kind: each is read by its own test.
    if (agentMessageFromOf(text) !== null || readTaskNotificationOf(text) !== null || promptKindOf(text, readTaskNotificationOf) !== null) continue
    turns.push({ id: r.node_id, text, session: r.session_key!, lane })
  }
  return turns
}

/** At most `n` of a list, spread evenly from its first to its last, both among them (its last alone where `n` is 1): the same list gives the same sample. */
export function spreadOver<T>(list: readonly T[], n: number): T[] {
  if (list.length <= n) return [...list]
  return n === 1 ? [list.at(-1)!] : Array.from({ length: n }, (_, i) => list[Math.floor((i * (list.length - 1)) / (n - 1))]!)
}
