/**
 * Capture census: the dogfood routine's far-side check (D402).
 *
 * Counts a real Claude Code transcript's tool calls against the store (and a
 * Codex CLI rollout's, D409: parseCodexRollout). The
 * transcript is the client's account of what it ran; the store is what
 * treecontext kept. Two kinds of answer, never mixed:
 *
 * OBSERVED, matched by the client's call id:
 *   stored        a node whose metadata `tool_use_id` is the call's id
 *   staged        a staging row with the id the drain has not processed yet
 *   archived      a node with the id in an archive the store's own tombstones
 *                 name (retention moved it out: D55, D579, D645). Read there,
 *                 never assumed from the tombstone: a call of an archived
 *                 session that no archive holds is LOST like any other
 * INFERRED, unverified (no id to match):
 *   before-id     the call predates the build that stores ids: an unclaimed
 *                 node of the same session and tool, with no `tool_use_id`,
 *                 made within INFER_WINDOW_SECS of the call's result, whose
 *                 Input section holds the call's input text. One node
 *                 accounts for at most one call.
 *   deduplicated  session-scoped dedup (D80): an EARLIER node of the same
 *                 session and tool, inside the product's dedup window,
 *                 whose Input section equals the call's composed input
 *                 exactly. One node may stand for several calls. Output
 *                 equality is NOT checked. Only a call captured with no id
 *                 reaches here (owner ruling 14: a call captured with its
 *                 id is never folded, and is found by it); such a call
 *                 folds into its lane's identical row whether or not that
 *                 row carries an id, so the survivor may carry one.
 *   archive-gone  retention archived the call's session, or its workflow run,
 *                 and the archive cannot be read: it may have held the call
 * LOST            none of the above
 *
 * The transcripts of a session are its own, its Agent-tool subagents' and its
 * workflow subagents' (transcriptFiles).
 *
 * Exit 0 only when every call is observed; 1 when any call is LOST; 3 when
 * none is LOST but some are inferred. Needs a real client: nothing here runs
 * under `npm test` (the classifier is unit-tested on a synthetic transcript
 * and store, tests/capture-census.test.ts).
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { lookupStoreName } from '../src/server/bindings.js'
import { resolveStorePath } from '../src/server/cli.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { composeToolText } from '../src/hooks/post-tool-use.js'
import { DEDUP_WINDOW_SECS, FULL_TAIL_SEPARATOR } from '../src/persistence/capture-constants.js'
import { ARCHIVED_RUN_KEY } from '../src/run-kinds.js'
import { workflowRunOfTranscriptPath } from '../src/workflow-runs.js'

// ── Types ──────────────────────────────────────────────────────────────

export type Outcome = 'succeeded' | 'failed' | 'no result'
export type Status = 'stored' | 'staged' | 'archived' | 'before-id' | 'deduplicated' | 'inferred' | 'archive-gone' | 'LOST'
export const OUTCOMES: readonly Outcome[] = ['succeeded', 'failed', 'no result']
export const OBSERVED: readonly Status[] = ['stored', 'staged', 'archived']
export const INFERRED: readonly Status[] = ['before-id', 'deduplicated', 'inferred', 'archive-gone']
export const STATUSES: readonly Status[] = [...OBSERVED, ...INFERRED, 'LOST']

/** How far a node's moment may be from the call's result moment in the
 *  transcript for the node to be taken for that call. A hook fires as the
 *  client resolves the call, so the two moments differ by the hook's start
 *  and the client's write, milliseconds on an idle machine; a few seconds
 *  allows a busy one without letting a neighbouring call's node stand in. */
export const INFER_WINDOW_SECS = 5

export interface TranscriptCall {
  id: string
  name: string
  input: Record<string, unknown>
  /** The transcript's own word: `failed` is a tool_result with is_error
   *  true (a denied, rejected or interrupted call included). */
  outcome: Outcome
  /** The session the call's line names (a subagent's transcript names its parent's). */
  session: string
  /** The call's result moment, else its own, in epoch seconds; null if the line has none. */
  at: number | null
  /** The assistant message the call was made in. */
  messageId: string | null
  file: string
  /** The workflow run whose subagent made the call, from its transcript's place; absent for any other call. */
  run?: string
  /** Codex (D409): how the call was made, a direct call or a call inside
   *  a code-mode script, and whether the transcript gives the call the id
   *  Codex's hooks carry (`id`) or the census must infer it (`inference`),
   *  with why. Absent for a Claude Code transcript, whose every call has
   *  its id. */
  codex?: { made: 'direct' | 'code-mode'; by: 'id' | 'inference'; why?: string; script?: string }
}

export interface CensusRow { call: TranscriptCall; status: Status }

export interface NodeView { text: string; toolUseId: string | null; at: number | null }

/** What the classifier asks of a store. */
export interface StoreView {
  hasNodeWithId(id: string): boolean
  hasStagedWithId(id: string): boolean
  /** Whether an archive this store's tombstones name holds a captured call with the id. */
  hasArchivedWithId(id: string, session: string, run?: string): boolean
  /** Whether a tombstone names the session, or the run, with an archive that cannot be read. */
  archiveGoneFor(session: string, run?: string): boolean
  /** The nodes of one session and tool, the archived ones included. */
  nodesOf(session: string, tool: string): NodeView[]
}

// ── Transcript ─────────────────────────────────────────────────────────

/** The text a call's input is looked for by in a node's Input section: its
 *  longest string value's first line, up to 80 characters; '' when the
 *  input has none (an empty input then matches on tool and time alone). */
export function inputNeedle(input: Record<string, unknown>): string {
  let best = ''
  for (const v of Object.values(input)) if (typeof v === 'string' && v.length > best.length) best = v
  return (best.split('\n').find((l) => l.trim() !== '') ?? '').slice(0, 80)
}

/**
 * The calls of one transcript (JSONL). An assistant `tool_use` block gives
 * id, name and input; a user `tool_result` block gives `tool_use_id` and
 * `is_error`. Only lines of type `assistant` and `user` count: the client
 * also writes request blobs that repeat earlier blocks. A call seen twice
 * (a streamed message written in parts) counts once. The session is the one
 * the call's own line names.
 */
export function parseTranscript(jsonl: string, file: string, since?: Date): TranscriptCall[] {
  const calls = new Map<string, TranscriptCall>()
  const results = new Map<string, { error: boolean; at: number | null }>()
  const epoch = (v: unknown): number | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t / 1000 }
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') continue
    let d: Record<string, unknown>
    try { d = JSON.parse(line) as Record<string, unknown> } catch { continue }
    if (d['type'] !== 'assistant' && d['type'] !== 'user') continue
    const message = d['message'] as { content?: unknown; id?: unknown } | undefined
    const content = message?.content
    if (!Array.isArray(content)) continue
    const at = epoch(d['timestamp'])
    const session = typeof d['sessionId'] === 'string' ? d['sessionId'] : ''
    for (const block of content as Array<Record<string, unknown>>) {
      if (d['type'] === 'assistant' && block['type'] === 'tool_use' && typeof block['id'] === 'string') {
        if (since && at !== null && at < since.getTime() / 1000) continue
        if (!calls.has(block['id'])) {
          calls.set(block['id'], {
            id: block['id'], name: String(block['name']),
            input: (block['input'] && typeof block['input'] === 'object' ? block['input'] : {}) as Record<string, unknown>,
            outcome: 'no result', session, at, messageId: typeof message?.id === 'string' ? message.id : null, file,
          })
        }
      } else if (d['type'] === 'user' && block['type'] === 'tool_result' && typeof block['tool_use_id'] === 'string') {
        results.set(block['tool_use_id'], { error: block['is_error'] === true, at })
      }
    }
  }
  for (const c of calls.values()) {
    const r = results.get(c.id)
    if (r) { c.outcome = r.error ? 'failed' : 'succeeded'; if (r.at !== null) c.at = r.at }
  }
  return [...calls.values()]
}

// ── Codex CLI's transcript (D409) ──────────────────────────────────────

/** The text of every string literal in a code-mode script fragment, decoded. */
function stringLiterals(src: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) { try { out.push(JSON.parse(m[0]) as string) } catch { /* not JSON's spelling */ } }
  return out
}

/** One tool a code-mode script calls (`tools.<name>(...)`), named as
 *  Codex's hooks name it, with the input text the census looks for. */
interface ScriptCall { tool: string; name: string; input: Record<string, unknown>; item: Record<string, unknown> | null }

function scriptCalls(script: string): ScriptCall[] {
  const out: ScriptCall[] = []
  const re = /tools\.([A-Za-z_][\w]*)\(/g
  for (const m of script.matchAll(re)) {
    const tool = m[1]!
    // The call's arguments: up to the next call of a tool, or the end.
    const rest = script.slice(m.index! + m[0].length)
    const next = rest.search(/tools\.[A-Za-z_][\w]*\(/)
    const args = next === -1 ? rest : rest.slice(0, next)
    const lits = stringLiterals(args)
    if (tool === 'exec_command') {
      const cmd = /cmd\s*:\s*("(?:[^"\\\n]|\\.)*")/.exec(args)
      out.push({ tool, name: 'Bash', input: { command: cmd ? JSON.parse(cmd[1]!) as string : (lits[0] ?? '') }, item: null })
    } else if (tool === 'apply_patch') {
      out.push({ tool, name: 'apply_patch', input: { command: lits[0] ?? '' }, item: null })
    } else {
      const longest = lits.reduce((a, b) => (b.length > a.length ? b : a), '')
      out.push({ tool, name: tool, input: longest ? { text: longest } : {}, item: null })
    }
  }
  return out
}

/** Whether a completed-call record of Codex's transcript is the record of a script's call. */
function itemIsCall(item: Record<string, unknown>, c: ScriptCall): boolean {
  if (c.item) return false
  if (item['type'] === 'CommandExecution') {
    const cmd = item['command']
    return c.tool === 'exec_command' && Array.isArray(cmd) && cmd[cmd.length - 1] === c.input['command']
  }
  if (item['type'] === 'McpToolCall') return c.tool === `mcp__${String(item['server'])}__${String(item['tool'])}`
  if (item['type'] === 'FileChange') return c.tool === 'apply_patch'
  return false
}

/** Why a code-mode call is inferred: the transcript holds no record of it as a completed call. */
export const CODEX_INFER_WHY = 'the transcript holds no record of this call as a completed call (Codex writes none for a call the sandbox refused or a patch that failed), so no id names it'

/**
 * The calls of one Codex CLI rollout (its transcript, JSONL), D409.
 * A direct call (`response_item` `function_call`) carries `call_id`, the
 * id Codex's hooks carry for it. A code-mode script (`custom_tool_call`
 * `exec`) runs tools of its own; each completed one has a record of its
 * own (`event_msg` `item_completed`: a command, an MCP tool call, a file
 * change) whose `id` is the id Codex's hooks carry, and the census counts
 * the call by it. A call the script made that no completed-call record
 * names is counted by inference, from its tool and the input text the
 * script gave it. The session is the rollout's own (`session_meta`).
 */
export function parseCodexRollout(jsonl: string, file: string): TranscriptCall[] {
  let session = ''
  const out: TranscriptCall[] = []
  const scripts = new Map<string, { calls: ScriptCall[]; at: number | null }>()
  const direct = new Map<string, TranscriptCall>()
  const epoch = (v: unknown): number | null => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isNaN(t) ? null : t / 1000 }
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') continue
    let d: Record<string, unknown>
    try { d = JSON.parse(line) as Record<string, unknown> } catch { continue }
    const p = (d['payload'] ?? {}) as Record<string, unknown>
    const at = epoch(d['timestamp'])
    if (d['type'] === 'session_meta') { session = String(p['session_id'] ?? p['id'] ?? ''); continue }
    if (d['type'] === 'response_item' && p['type'] === 'function_call' && typeof p['call_id'] === 'string') {
      let input: Record<string, unknown> = {}
      try { input = JSON.parse(String(p['arguments'] ?? '{}')) as Record<string, unknown> } catch { /* kept empty */ }
      const call: TranscriptCall = {
        id: p['call_id'], name: `${typeof p['namespace'] === 'string' ? p['namespace'] : ''}${String(p['name'])}`, input,
        outcome: 'no result', session, at, messageId: null, file, codex: { made: 'direct', by: 'id' },
      }
      direct.set(p['call_id'], call)
      out.push(call)
    } else if (d['type'] === 'response_item' && p['type'] === 'function_call_output' && typeof p['call_id'] === 'string') {
      const call = direct.get(p['call_id'])
      if (call) call.outcome = 'succeeded'
    } else if (d['type'] === 'response_item' && p['type'] === 'custom_tool_call' && p['name'] === 'exec' && typeof p['call_id'] === 'string') {
      scripts.set(p['call_id'], { calls: scriptCalls(String(p['input'] ?? '')), at })
    } else if (d['type'] === 'event_msg' && p['type'] === 'item_completed') {
      const item = (p['item'] ?? {}) as Record<string, unknown>
      for (const sc of scripts.values()) {
        const c = sc.calls.find((x) => itemIsCall(item, x))
        if (c) { c.item = item; break }
      }
    } else if (d['type'] === 'response_item' && p['type'] === 'custom_tool_call_output' && typeof p['call_id'] === 'string') {
      const script = p['call_id']
      const sc = scripts.get(script)
      if (!sc) continue
      scripts.delete(script)
      sc.calls.forEach((c, n) => {
        const status = c.item ? String(c.item['status'] ?? '') : ''
        out.push({
          id: c.item ? String(c.item['id']) : `${script}#${n}`, name: c.name, input: c.input,
          outcome: c.item ? (status === 'failed' ? 'failed' : 'succeeded') : 'no result', session, at: at ?? sc.at, messageId: null, file,
          codex: c.item ? { made: 'code-mode', by: 'id', script } : { made: 'code-mode', by: 'inference', why: CODEX_INFER_WHY, script },
        })
      })
    }
  }
  for (const c of out) if (c.session === '') c.session = session
  return out
}

/** What the census says of a Codex transcript's calls: how many it found
 *  by Codex's id (direct calls, code-mode calls) and how many it inferred,
 *  and why (D409). */
export function codexCounts(rows: CensusRow[]): { byId: { direct: number; codeMode: number }; inferred: number; lost: number; lines: string[] } {
  const codex = rows.filter((r) => r.call.codex)
  const byIdDirect = codex.filter((r) => r.call.codex!.by === 'id' && r.call.codex!.made === 'direct' && OBSERVED.includes(r.status)).length
  const byIdCode = codex.filter((r) => r.call.codex!.by === 'id' && r.call.codex!.made === 'code-mode' && OBSERVED.includes(r.status)).length
  const inferred = codex.filter((r) => r.status === 'inferred')
  const lost = codex.filter((r) => r.status === 'LOST').length
  const lines = [
    `found by Codex's id: ${byIdDirect + byIdCode} (${byIdDirect} direct, ${byIdCode} in code mode, each named by the transcript's record of the completed call)`,
    `matched by inference: ${inferred.length}${inferred.length > 0 ? `, because ${CODEX_INFER_WHY}` : ''}`,
    ...inferred.map((r) => `  inferred ${r.call.name} ${JSON.stringify(inputNeedle(r.call.input))}`),
  ]
  return { byId: { direct: byIdDirect, codeMode: byIdCode }, inferred: inferred.length, lost, lines }
}

/**
 * A session's transcript and its subagents': an Agent-tool subagent's at
 * `<session>/subagents/agent-<id>.jsonl`, a workflow subagent's at
 * `<session>/subagents/workflows/<run>/agent-<id>.jsonl` (assumed, never
 * documented: workflow-runs.ts workflowRunOfTranscriptPath). A run's folder
 * also holds `journal.jsonl`, its results file: no transcript, not read.
 */
export function transcriptFiles(sessionFile: string): string[] {
  const sub = join(sessionFile.replace(/\.jsonl$/, ''), 'subagents')
  const list = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : [])
  const runs = join(sub, 'workflows')
  return [
    sessionFile,
    ...list(sub).filter((f) => f.endsWith('.jsonl')).map((f) => join(sub, f)),
    ...list(runs).filter((r) => statSync(join(runs, r)).isDirectory())
      .flatMap((r) => list(join(runs, r)).filter((f) => /^agent-.*\.jsonl$/.test(f)).map((f) => join(runs, r, f))),
  ]
}

export function callsOf(sessionFile: string, since?: Date): TranscriptCall[] {
  const out: TranscriptCall[] = []
  for (const f of transcriptFiles(sessionFile)) {
    const calls = parseTranscript(readFileSync(f, 'utf8'), f, since)
    const run = workflowRunOfTranscriptPath(f)
    for (const c of calls) {
      if (c.session === '') c.session = basename(sessionFile, '.jsonl')
      if (run !== null) c.run = run
    }
    out.push(...calls)
  }
  return out
}

// ── Classification ─────────────────────────────────────────────────────

/** A node's Input section: from `Input:` to the last `Output:` of the
 *  preview, or of the full tail when the node has one (the tail holds the
 *  whole input, the preview a cut one); never the Output. */
export function inputSectionOf(content: string): string | null {
  const sep = `\n${FULL_TAIL_SEPARATOR}\n`
  const cut = content.indexOf(sep)
  const region = cut === -1 ? content : content.slice(cut + sep.length)
  const at = region.startsWith('Input:\n') ? 0 : region.indexOf('\nInput:\n') + 1
  if (at <= 0 && !region.startsWith('Input:\n')) return null
  const rest = region.slice(at + 'Input:\n'.length)
  const end = rest.lastIndexOf('\nOutput:\n')
  return (end === -1 ? rest : rest.slice(0, end)).replace(/\n$/, '')
}

export function classify(calls: TranscriptCall[], store: StoreView): CensusRow[] {
  const claimed = new Set<NodeView>()
  const ordered = [...calls].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
  const status = new Map<TranscriptCall, Status>()
  const notFound = (c: TranscriptCall): Status => (store.archiveGoneFor(c.session, c.run) ? 'archive-gone' : 'LOST')
  // Codex (D409): the ids the transcript itself gives its calls. A call
  // the census must infer is matched only to a captured row whose id is
  // none of these: that row is some call's, and not one of the others.
  const known = new Set(calls.filter((c) => c.codex?.by !== 'inference').map((c) => c.id))
  for (const call of ordered) {
    if (call.codex?.by === 'inference') {
      // Matched by session, tool and input text alone: a code-mode call's
      // moment in the transcript is Codex's, its row's the hook's, and the
      // two are not one clock's reading of one event.
      const needle = inputNeedle(call.input)
      const hit = store.nodesOf(call.session, call.name).find((n) => !claimed.has(n) && (n.toolUseId === null || !known.has(n.toolUseId))
        && needle !== '' && (inputSectionOf(n.text) ?? '').includes(needle))
      if (hit) { claimed.add(hit); status.set(call, 'inferred') } else status.set(call, notFound(call))
      continue
    }
    if (store.hasNodeWithId(call.id)) { status.set(call, 'stored'); continue }
    if (store.hasStagedWithId(call.id)) { status.set(call, 'staged'); continue }
    if (store.hasArchivedWithId(call.id, call.session, call.run)) { status.set(call, 'archived'); continue }
    const nodes = store.nodesOf(call.session, call.name)
    const needle = inputNeedle(call.input)
    const emptyInput = composeToolText(call.input) === '{}'
    let best: NodeView | null = null
    if (call.at !== null) {
      for (const n of nodes) {
        if (n.toolUseId !== null || claimed.has(n) || n.at === null) continue
        if (Math.abs(n.at - call.at) > INFER_WINDOW_SECS) continue
        if (!emptyInput) {
          const input = inputSectionOf(n.text)
          if (input === null || (needle !== '' ? !input.includes(needle) : input.trim() === '')) continue
        }
        if (best === null || Math.abs(n.at - call.at) < Math.abs(best.at! - call.at)) best = n
      }
    }
    if (best) { claimed.add(best); status.set(call, 'before-id'); continue }
    if (call.at !== null && !emptyInput) {
      const composed = composeToolText(call.input)
      // A call captured with no id folds into its lane's identical row,
      // which may carry an id (flat-store.ts autoFoldTarget).
      const survivor = nodes.some((n) => n.at !== null && n.at < call.at! && call.at! - n.at <= DEDUP_WINDOW_SECS && inputSectionOf(n.text) === composed)
      if (survivor) { status.set(call, 'deduplicated'); continue }
    }
    status.set(call, notFound(call))
  }
  return calls.map((call) => ({ call, status: status.get(call)! }))
}

/** Outcome × status counts. */
export function tabulate(rows: CensusRow[]): Record<Outcome, Record<Status, number>> {
  const t = {} as Record<Outcome, Record<Status, number>>
  for (const o of OUTCOMES) { t[o] = {} as Record<Status, number>; for (const s of STATUSES) t[o][s] = 0 }
  for (const r of rows) t[r.call.outcome][r.status]++
  return t
}

export function renderTable(rows: CensusRow[]): string {
  const t = tabulate(rows)
  const w = 13
  const lines = [
    ''.padEnd(w) + 'OBSERVED (by id)'.padStart(OBSERVED.length * w) + 'INFERRED (unverified)'.padStart(INFERRED.length * w) + 'LOST'.padStart(w),
    ['outcome'.padEnd(w), ...STATUSES.map((s) => s.padStart(w)), 'total'.padStart(w)].join(''),
  ]
  for (const o of OUTCOMES) {
    const total = STATUSES.reduce((n, s) => n + t[o][s], 0)
    lines.push([o.padEnd(w), ...STATUSES.map((s) => String(t[o][s]).padStart(w)), String(total).padStart(w)].join(''))
  }
  return lines.join('\n')
}

const describe = (c: TranscriptCall): string => JSON.stringify(inputNeedle(c.input) || JSON.stringify(c.input).slice(0, 80))

export function renderLost(rows: CensusRow[]): string {
  return rows.filter((r) => r.status === 'LOST').map((r) => `  LOST ${r.call.name} ${r.call.id} (${r.call.outcome}) ${describe(r.call)}`).join('\n')
}

export function renderInferred(rows: CensusRow[]): string {
  return rows.filter((r) => INFERRED.includes(r.status)).map((r) => `  ${r.status} ${r.call.name} ${r.call.id} (${r.call.outcome}) ${describe(r.call)}`).join('\n')
}

/** The census's exit code: 0 all observed, 1 any LOST, 3 none LOST but some
 *  inferred. `stagedIsPresent` is false in --live, where a staged row is a
 *  drain that did not finish. */
export function exitCodeOf(rows: CensusRow[], stagedIsPresent = true): number {
  if (rows.some((r) => r.status === 'LOST')) return 1
  if (!stagedIsPresent && rows.some((r) => r.status === 'staged')) return 1
  return rows.some((r) => INFERRED.includes(r.status)) ? 3 : 0
}

// ── The store, read-only ───────────────────────────────────────────────

interface Archives {
  /** The archives that name the call's session or run are read first, then the rest (a subagent that worked on
   *  across a /clear has its calls under the session after it). */
  hasId(id: string, session: string, run?: string): boolean
  goneFor(session: string, run?: string): boolean
  /** The captured calls of an archived session, as `nodesOf` gives the live ones. */
  nodesOf(session: string, tool: string): NodeView[]
}
interface ArchivedNode { content?: unknown; sourceLabel?: unknown; createdAt?: unknown; metadata?: Record<string, unknown> | null }

/**
 * What retention moved out of the store (D55 a session, D579 and D645 a
 * workflow run's calls), found by its own account: each tombstone names what
 * it archived and the file. A file no longer at that path is looked for by
 * name in the `archive` folder beside the store. One file is in memory at a
 * time; what stays is its ids, and the calls of the sessions asked for.
 */
function archivesOf(db: DatabaseSync): Archives {
  const at = db.location()
  const tombstones = (db.prepare(
    `SELECT json_extract(metadata_json, '$._archived_session') AS session, json_extract(metadata_json, '$.${ARCHIVED_RUN_KEY}') AS run, `
    + "json_extract(metadata_json, '$._archive_path') AS path FROM nodes WHERE json_extract(metadata_json, '$._tombstone') = 1",
  ).all() as Array<{ session: string | null; run: string | null; path: string | null }>)
    .map((t) => ({ session: t.session === null ? null : String(t.session), run: t.run, places: t.path === null ? [] : [t.path, ...(at ? [join(dirname(at), 'archive', basename(t.path))] : [])] }))
  type Tombstone = (typeof tombstones)[number]
  /** The captured tool rows of an archive (as in the store, only such a row is a call's), or null where it cannot be read. */
  const callsIn = (t: Tombstone): Array<{ session: string; tool: string; view: NodeView }> | null => {
    let nodes: ArchivedNode[] | undefined
    try { nodes = (JSON.parse(readFileSync(t.places.find((p) => existsSync(p))!, 'utf8')) as { nodes?: ArchivedNode[] }).nodes } catch { return null }
    if (!Array.isArray(nodes)) return null
    return nodes.filter((n) => n.sourceLabel === 'auto-capture' && typeof n.metadata?.['tool_name'] === 'string').map((n) => {
      const meta = n.metadata!
      const when = meta['created_at'] ?? n.createdAt
      const id = meta['tool_use_id']
      return { session: String(meta['session_id']), tool: String(meta['tool_name']), view: { text: String(n.content ?? ''), toolUseId: typeof id === 'string' ? id : null, at: typeof when === 'number' ? when : null } }
    })
  }
  const ids = new Map<Tombstone, Set<string> | null>()
  const idsOf = (t: Tombstone): Set<string> | null => {
    let known = ids.get(t)
    if (known === undefined) {
      const calls = callsIn(t)
      known = calls === null ? null : new Set(calls.flatMap((c) => c.view.toolUseId ?? []))
      ids.set(t, known)
    }
    return known
  }
  const named = (session: string, run?: string): Tombstone[] => tombstones.filter((t) => t.session === session || (run !== undefined && t.run === run))
  const sessions = new Map<string, ReturnType<typeof callsIn>>()
  return {
    hasId: (id, session, run) => [...named(session, run), ...tombstones].some((t) => idsOf(t)?.has(id) === true),
    goneFor: (session, run) => named(session, run).some((t) => idsOf(t) === null),
    nodesOf: (session, tool) => {
      if (!sessions.has(session)) sessions.set(session, tombstones.filter((t) => t.session === session).flatMap((t) => callsIn(t) ?? []))
      return sessions.get(session)!.filter((c) => c.session === session && c.tool === tool).map((c) => c.view)
    },
  }
}

export function storeViewOf(db: DatabaseSync): StoreView {
  const hasStagingId = (db.prepare('PRAGMA table_info(staging)').all() as Array<{ name: string }>).some((c) => c.name === 'tool_use_id')
  // The ids are read once: no index serves them, and a session with workflow
  // subagents has thousands of calls to look up. The store is live, and a call
  // moves from staging to a node to an archive: read in that order, none is
  // missed by moving between two reads.
  const staged = new Set(hasStagingId ? (db.prepare('SELECT tool_use_id AS id FROM staging WHERE tool_use_id IS NOT NULL AND processed = 0').all() as Array<{ id: unknown }>).map((r) => r.id) : [])
  // Only a captured tool row counts as the call's (D400, D401): the drain's
  // auto-capture with a tool name. A note's metadata can carry any key, a
  // `tool_use_id` included, and is never the client's account of a call.
  const stored = new Set((db.prepare("SELECT json_extract(metadata_json, '$.tool_use_id') AS id FROM nodes WHERE source_label = 'auto-capture' "
    + "AND json_extract(metadata_json, '$.tool_use_id') IS NOT NULL AND json_extract(metadata_json, '$.tool_name') IS NOT NULL").all() as Array<{ id: unknown }>).map((r) => r.id))
  const nodes = db.prepare(
    "SELECT content, json_extract(metadata_json, '$.tool_use_id') AS tool_use_id, " +
    "COALESCE(json_extract(metadata_json, '$.created_at'), created_at) AS at FROM nodes " +
    "WHERE json_extract(metadata_json, '$.session_id') = ? AND json_extract(metadata_json, '$.tool_name') = ? AND source_label = 'auto-capture'")
  const cache = new Map<string, NodeView[]>()
  // Read at the first call the store does not hold, and once.
  let read: Archives | null = null
  const archives = (): Archives => (read ??= archivesOf(db))
  return {
    hasNodeWithId: (id) => stored.has(id),
    hasStagedWithId: (id) => staged.has(id),
    hasArchivedWithId: (id, session, run) => archives().hasId(id, session, run),
    archiveGoneFor: (session, run) => archives().goneFor(session, run),
    nodesOf: (session, tool) => {
      const key = `${session}\n${tool}`
      let hit = cache.get(key)
      if (!hit) {
        hit = (nodes.all(session, tool) as Array<{ content: string | Uint8Array; tool_use_id: string | null; at: number | null }>)
          .map((r) => ({ text: decodeContent(r.content as string | Uint8Array), toolUseId: r.tool_use_id ?? null, at: typeof r.at === 'number' ? r.at : null }))
          .concat(archives().nodesOf(session, tool))
        cache.set(key, hit)
      }
      return hit
    },
  }
}

/** The store a project directory is bound to, opened read-only. Reads the
 *  bindings; never writes one. */
export function openProjectStore(projectDir: string): { name: string; path: string; db: DatabaseSync } {
  const name = lookupStoreName(projectDir)
  if (!name) throw new Error(`no store is bound to ${projectDir} (treecontext has never captured there)`)
  const path = resolveStorePath(name)
  if (!existsSync(path)) throw new Error(`store ${name} has no database at ${path}`)
  return { name, path, db: new DatabaseSync(path, { readOnly: true }) }
}

// ── The event list (D402) ──────────────────────────────────────────────

const HERE = dirname(fileURLToPath(import.meta.url))
const EVENTS_JSON = join(HERE, '..', 'tests', 'fixtures', 'claude-code-hooks', 'events.json')

export function eventList(): { version: string; events: string[] } {
  const j = JSON.parse(readFileSync(EVENTS_JSON, 'utf8')) as { version: string; events: Array<{ event: string }> }
  return { version: j.version, events: j.events.map((e) => e.event) }
}

// ── CLI ────────────────────────────────────────────────────────────────

const HELP = `capture-census: count a real Claude Code session's tool calls against the store

  npm run dogfood:census -- --transcript <session.jsonl> [--transcript ...] [--since <ISO date>] [--project <dir>] [--verbose]
  npm run dogfood:census -- --codex <rollout.jsonl> [--codex ...] [--store <treecontext.db> | --project <dir>]
  npm run dogfood:census -- --session <id> [--since <ISO date>] [--project <dir>] [--verbose]
  npm run dogfood:census -- --live
  npm run dogfood:census -- --help

--transcript  a session transcript (repeatable); the subagent transcripts under
              <session>/subagents/ are included, a workflow's subagents' under
              <session>/subagents/workflows/<run>/ among them
--codex       a Codex CLI rollout (~/.codex/sessions/.../rollout-*.jsonl,
              repeatable, D409): direct calls and the calls of code-mode
              scripts, counted by Codex's id where the transcript's record of
              the completed call carries it and by inference where it does not
--store       the store database to read (default: the project's)
--session     a session id, resolved under ~/.claude/projects/ for the project
              directory (--project, default: the current directory)
--since       only calls made at or after this moment
--project     the project directory whose store is read (default: the one the
              transcript ran in, else the current directory)
--verbose     list every inferred call
--live        run one real headless session (claude -p, haiku) in a fresh
              temporary project with the installed hooks, making one of each
              outcome (a success, a failing Bash, a Read of a missing file, an
              Edit that is rejected, a Write that is denied, a parallel pair);
              check it made them; start the installed treecontext server for
              the project the way a client does so staging drains; then count.
              Needs the build under test installed globally.
              WHAT --live WRITES OUTSIDE ITS TEMPORARY DIRECTORY: a store and a
              binding under ~/.treecontext for the temporary project, and the
              session's transcript under ~/.claude/projects. It removes the
              temporary directory only. Remove the store with the command it
              prints: treecontext stores rm <name> --yes

What is counted:
  OBSERVED  stored (a node carries the call's id), staged (a staging row
            carries it, not yet drained; present only in --transcript mode) and
            archived (retention moved the call's node out of the store, and the
            archive its tombstone names carries the id)
  INFERRED  before-id and deduplicated, unverified: matched by session, tool,
            time and input text, one node per call (a deduplicated survivor
            may stand for several; output equality is not checked);
            archive-gone: retention archived the call's session or its
            workflow run, and the archive cannot be read
  LOST      none of these. A call no archive holds is LOST in an archived
            session as in any other.
"failed" is the transcript's own is_error: a denied, rejected or interrupted
call is failed.

Exit codes: 0 every call observed; 1 any call LOST (in --live, also any row
still staged after the drain); 2 the script could not run, or --live's probe
did not run as scripted; 3 nothing LOST but some calls inferred (unverified),
or --live's client version differs from the event list's.`

interface Args { transcripts: string[]; codex: string[]; store: string | null; session: string | null; since: Date | undefined; project: string | null; live: boolean; verbose: boolean; help: boolean }

export function parseArgs(argv: string[]): Args {
  const a: Args = { transcripts: [], codex: [], store: null, session: null, since: undefined, project: null, live: false, verbose: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!
    const v = (): string => { const x = argv[++i]; if (x === undefined) throw new Error(`${k} needs a value`); return x }
    if (k === '--transcript') a.transcripts.push(resolve(v()))
    else if (k === '--codex') a.codex.push(resolve(v()))
    else if (k === '--store') a.store = resolve(v())
    else if (k === '--session') a.session = v()
    else if (k === '--since') { const d = new Date(v()); if (Number.isNaN(d.getTime())) throw new Error('--since needs an ISO date'); a.since = d }
    else if (k === '--project') a.project = resolve(v())
    else if (k === '--live') a.live = true
    else if (k === '--verbose') a.verbose = true
    else if (k === '--help' || k === '-h') a.help = true
    else throw new Error(`unknown argument ${k}`)
  }
  return a
}

/** Claude Code's directory name for a project: every character that is not a letter or digit is a dash. */
export function projectsDirName(cwd: string): string { return cwd.replace(/[^A-Za-z0-9]/g, '-') }

function firstCwd(file: string): string | null {
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue
    try { const d = JSON.parse(line) as { cwd?: unknown }; if (typeof d.cwd === 'string') return d.cwd } catch { /* next */ }
  }
  return null
}

/** What the census prints of its rows. A call whose archive cannot be read was matched with nothing: it has a sentence of its own. */
export function renderReport(rows: CensusRow[], store: { name: string }, verbose: boolean): string {
  const count = (is: (s: Status) => boolean): number => rows.filter((r) => is(r.status)).length
  const lines = [`store: ${store.name}`, `calls: ${rows.length}\n`, renderTable(rows)]
  const matched = count((s) => INFERRED.includes(s) && s !== 'archive-gone')
  const gone = count((s) => s === 'archive-gone')
  if (matched > 0) lines.push(`\n${matched} call(s) are INFERRED, unverified: matched by session, tool, time and input text, not by id (output equality is not checked).`)
  if (gone > 0) lines.push(`\n${gone} call(s) may be in an archive that cannot be read: retention archived their session or their workflow run, and the archive is missing or damaged.`)
  if (matched + gone > 0) lines.push(verbose ? renderInferred(rows) : '  (--verbose lists them)')
  const lost = renderLost(rows)
  if (lost) lines.push(`\n${count((s) => s === 'LOST')} call(s) LOST:\n${lost}`)
  return lines.join('\n')
}

function censusTranscripts(a: Args): number {
  const files = [...a.transcripts]
  const projectDir = a.project ?? process.cwd()
  if (a.session) files.push(join(homedir(), '.claude', 'projects', projectsDirName(projectDir), `${a.session}.jsonl`))
  if (files.length === 0) throw new Error('give --transcript, --session or --live (--help)')
  const calls: TranscriptCall[] = []
  for (const f of files) {
    if (!existsSync(f)) throw new Error(`no transcript at ${f}`)
    calls.push(...callsOf(f, a.since))
  }
  const dir = a.project ?? firstCwd(files[0]!) ?? projectDir
  const store = openProjectStore(dir)
  try {
    const rows = classify(calls, storeViewOf(store.db))
    console.log(renderReport(rows, store, a.verbose))
    return exitCodeOf(rows)
  } finally { store.db.close() }
}

// ── --live ─────────────────────────────────────────────────────────────

const LIVE_PROMPT = [
  'Make exactly these tool calls, in this order, one at a time except where told, and do not retry or fix any that fail.',
  '1. Bash: echo census-ok',
  '2. Bash: sh -c "echo census-fail >&2; exit 3"',
  '3. Read the file ./no-such-file-census.txt',
  '4. Edit ./seed.txt replacing the text "string-that-is-not-there" with "x"',
  '5. Write the file /etc/census-denied.txt with the text "x"',
  '6. In ONE message, make these two calls in parallel: Bash: echo census-par-a and Bash: echo census-par-b',
  'Then reply with the single word done.',
].join('\n')

/** What the prompt asks for, as the transcript must show it. Returns what is missing. */
export function scriptedCallsMissing(calls: TranscriptCall[]): string[] {
  const text = (c: TranscriptCall): string => JSON.stringify(c.input)
  const find = (name: string, outcome: Outcome, has: string): TranscriptCall | undefined =>
    calls.find((c) => c.name === name && c.outcome === outcome && text(c).includes(has))
  const missing: string[] = []
  const need = (label: string, c: TranscriptCall | undefined): TranscriptCall | undefined => { if (!c) missing.push(label); return c }
  need('a Bash call that succeeded (census-ok)', find('Bash', 'succeeded', 'census-ok'))
  need('a Bash call that failed (census-fail)', find('Bash', 'failed', 'census-fail'))
  need('a Read of a missing file that failed', find('Read', 'failed', 'no-such-file-census'))
  need('an Edit that failed', find('Edit', 'failed', 'string-that-is-not-there'))
  need('a Write that failed', find('Write', 'failed', 'census-denied'))
  const a = need('the parallel Bash census-par-a', calls.find((c) => c.name === 'Bash' && text(c).includes('census-par-a')))
  const b = need('the parallel Bash census-par-b', calls.find((c) => c.name === 'Bash' && text(c).includes('census-par-b')))
  if (a && b && (a.messageId === null || a.messageId !== b.messageId)) missing.push('the two parallel calls in one assistant message')
  return missing
}

/** Start the installed `treecontext serve` for the project directory the way
 *  a client does (the entry Claude Code's own config holds, stdio, an
 *  `initialize` sent), wait until the session's staging rows are processed or
 *  `capMs` passes, then close its stdin and wait for it to exit. Only a
 *  running server drains staging (IngestionLoop). Returns the unprocessed
 *  count at the end. */
async function drainWithServer(dir: string, session: string, capMs: number): Promise<{ remaining: number; waitedMs: number }> {
  const cfg = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')) as { mcpServers?: Record<string, { command?: string; args?: string[] }> }
  const entry = cfg.mcpServers?.['treecontext']
  if (!entry?.command) throw new Error("no treecontext entry in Claude Code's config (~/.claude.json): is the build under test installed?")
  const child = spawn(entry.command, entry.args ?? [], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] })
  child.stdout.resume()
  child.stderr.resume()
  const exited = new Promise<void>((r) => { child.once('exit', () => r()); child.once('error', () => r()) })
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'capture-census', version: '1' } } }) + '\n')
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const started = Date.now()
  let remaining = 1
  try {
    for (;;) {
      try {
        const s = openProjectStore(dir)
        try { remaining = (s.db.prepare('SELECT count(*) AS n FROM staging WHERE session_id = ? AND processed = 0').get(session) as { n: number }).n } finally { s.db.close() }
      } catch { remaining = 1 }
      if (remaining === 0 || Date.now() - started >= capMs || child.exitCode !== null) break
      await sleep(1000)
    }
  } finally {
    child.stdin.end()
    const killer = setTimeout(() => child.kill('SIGTERM'), 15_000)
    await exited
    clearTimeout(killer)
  }
  return { remaining, waitedMs: Date.now() - started }
}

function clientVersion(): string | null {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8' })
  return /\d+\.\d+\.\d+/.exec(r.stdout ?? '')?.[0] ?? null
}

async function censusLive(): Promise<number> {
  const list = eventList()
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-census-')))
  let exit = 0
  try {
    writeFileSync(join(dir, 'seed.txt'), 'census seed\n')
    const dump = join(dir, '.census-events.ndjson')
    const hooks: Record<string, unknown> = {}
    for (const ev of list.events) hooks[ev] = [{ hooks: [{ type: 'command', command: `cat >> '${dump}'; echo >> '${dump}'` }] }]
    const settings = join(dir, '.census-settings.json')
    writeFileSync(settings, JSON.stringify({ hooks }))
    console.log(`running a real headless session in ${dir} (claude -p, haiku)`)
    const r = spawnSync('claude', ['-p', LIVE_PROMPT, '--model', 'haiku', '--settings', settings, '--allowedTools', 'Bash,Read,Edit'], {
      cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000,
    })
    if (r.error) throw new Error(`could not run claude: ${r.error.message}`)
    if (r.status !== 0) console.log(`claude exited ${String(r.status)}: ${(r.stderr ?? '').slice(0, 300)}`)
    if (!existsSync(dump)) throw new Error('no hook event was recorded: is the client installed and are hooks enabled?')
    const events = readFileSync(dump, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>)
    const fired = new Map<string, number>()
    for (const e of events) fired.set(String(e['hook_event_name']), (fired.get(String(e['hook_event_name'])) ?? 0) + 1)
    console.log('\nevents the client fired:')
    for (const [k, n] of [...fired].sort()) console.log(`  ${k.padEnd(22)} ${n}`)

    const transcript = events.map((e) => e['transcript_path']).find((p): p is string => typeof p === 'string')
    const session = events.map((e) => e['session_id']).find((p): p is string => typeof p === 'string')
    if (!transcript || !session) throw new Error('the recorded events name no transcript or session')
    const calls = callsOf(transcript)
    const missing = scriptedCallsMissing(calls)
    if (missing.length > 0) {
      console.error(`\nthe probe did not run as scripted; the session did not make: ${missing.join('; ')}`)
      return 2
    }
    const drain = await drainWithServer(dir, session, 90_000)
    console.log(drain.remaining === 0
      ? `\nstaging drained (waited ${(drain.waitedMs / 1000).toFixed(0)}s)`
      : `\n${drain.remaining} staged row(s) of the session were not processed after ${(drain.waitedMs / 1000).toFixed(0)}s`)
    const store = openProjectStore(dir)
    try {
      const rows = classify(calls, storeViewOf(store.db))
      console.log('')
      console.log(renderReport(rows, store, true))
      exit = exitCodeOf(rows, false)
      const staged = rows.filter((x) => x.status === 'staged')
      if (staged.length > 0) console.log(`\nstill staged after the drain (a failure in --live): ${staged.map((x) => `${x.call.name} ${x.call.id}`).join(', ')}`)
      console.log(`\nthe temporary project is bound to store "${store.name}"; remove it with: treecontext stores rm ${store.name} --yes`)
      console.log('(not removed here: the name is derived from the project path, and this script does not own the bindings file)')
    } finally { store.db.close() }
    const version = clientVersion()
    if (version !== list.version) {
      console.log(`\nthe event list was read at Claude Code ${list.version}, this client is ${version ?? 'of unknown version'}: the hooks reference must be re-read before the list is trusted`)
      if (exit === 0) exit = 3
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    console.log(`removed ${dir}`)
  }
  return exit
}

function censusCodex(a: Args): number {
  const calls: TranscriptCall[] = []
  for (const f of a.codex) {
    if (!existsSync(f)) throw new Error(`no Codex rollout at ${f}`)
    calls.push(...parseCodexRollout(readFileSync(f, 'utf8'), f))
  }
  const store = a.store
    ? { name: a.store, path: a.store, db: new DatabaseSync(a.store, { readOnly: true }) }
    : openProjectStore(a.project ?? process.cwd())
  try {
    const rows = classify(calls, storeViewOf(store.db))
    console.log(renderReport(rows, store, a.verbose))
    console.log(`\n${codexCounts(rows).lines.join('\n')}`)
    return exitCodeOf(rows)
  } finally { store.db.close() }
}

async function main(): Promise<number> {
  const a = parseArgs(process.argv.slice(2))
  if (a.help) { console.log(HELP); return 0 }
  if (a.codex.length > 0) return censusCodex(a)
  return a.live ? censusLive() : censusTranscripts(a)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((c) => process.exit(c), (e: unknown) => { console.error(`capture-census: ${e instanceof Error ? e.message : String(e)}`); process.exit(2) })
}
