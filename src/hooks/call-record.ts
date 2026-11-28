/**
 * Who makes a treecontext call on Claude Code: the call record (item 3.18,
 * the ruling D1240, which amends D240).
 *
 * Claude Code fires PreToolUse before it runs a tool call, and runs a
 * command hook of it to its end before the call goes on (documented: such
 * a hook may block the call or change its input). Its payload names the
 * calling agent (`agent_id`, `agent_type`; neither for the main agent) and
 * the call (`tool_use_id`). The request the client then sends to the MCP
 * server carries the same id in `_meta` under `claudecode/toolUseId`
 * (D837, undocumented, held as a hint under D668).
 *
 * This hook writes one small file per treecontext call, named by the call's
 * id, saying which agent made it; the tool handler reads that one file by
 * name at the call and deletes it (server.ts takeCallRecord). One file per
 * fact: two agents calling at once, or two servers over one store, never
 * touch the same file, so nothing is locked and nothing waits. The file is
 * written under a private temp name and renamed, so a reader never sees half
 * of one. It holds no content of the call: its tool's input is never read.
 *
 * A LEAF of the hook path (the attack on the design, break 10): it imports
 * the store lookup the CLI entry already loads (bindings.ts, cli.ts), the
 * temp place of the gap ledger and the echo's tool reader, and never
 * hooks/shared.ts, whose graph (the store, its leases, SQLite, the session
 * beacon) every other hook pays for. It opens no SQLite connection, takes no
 * lock, reads no transcript and runs no fork pre-step. Pinned by
 * tests/hooks/hook-imports.test.ts.
 *
 * It decides no permission: it prints `{}` (the documented "no decision"
 * of a client that reads the Claude settings file as VS Code does; to
 * Claude Code a JSON object with no fields, the same) and its script exits
 * 0 whatever node does (installer.ts hookScriptContent). Exit code 2 would
 * block the call.
 */
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeSync, lstatSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { ledgerPaths, tempStatTrusted } from './gap-ledger.js'
import { echoToolOf } from '../persistence/echo-index.js'

/** The directory beside the store (and, keyed by the store's path, in the
 *  temp directory) the records are kept in. Ephemeral, never the journal. */
export const CALL_RECORDS_DIR = 'call-records.d'

/** The shape a call id must have to name a file: the one the server
 *  already requires of the request's id (server.ts callIdOfRequest). */
export const CALL_ID_RE = /^[A-Za-z0-9_-]{1,128}$/

/** How old a record no call consumed is when it is swept, seconds: the age
 *  at which processed staging rows are pruned. Covers calls that were
 *  denied, blocked by another hook or abandoned in a crash. */
export const CALL_RECORD_TTL_S = 24 * 60 * 60

/** How old a half-written temp file (a hook killed at its timeout) is
 *  when it is swept, seconds: far past the entry's 10 s timeout. */
export const CALL_RECORD_TEMP_TTL_S = 10 * 60

/** One write in this many also sweeps the place (an old server never
 *  sweeps the files a new hook writes). */
export const CALL_RECORD_SWEEP_ONE_IN = 100

/** The PreToolUse entry's matcher: every treecontext tool under any server
 *  key, since the key is the client's choice (echo-index.ts). Anchored by
 *  the client, as every matcher is. */
export const CALL_RECORD_MATCHER = 'mcp__.*__treecontext_.*'

/** The entry's timeout, seconds: a node start that hangs holds the call
 *  no longer than this, never for the client's default. */
export const CALL_RECORD_TIMEOUT_S = 10

/** What a record says. `agentId` null: the main agent (a record that
 *  carries `agent_type` alone is the main agent's: a session started with
 *  `--agent` gives its main thread a type and no id, the attack's break 2). */
export interface CallRecord {
  sessionId: string
  agentId: string | null
  agentType: string | null
  /** The tool as the client named it (`mcp__<key>__treecontext_query`). */
  toolName: string
  callId: string
  /** The moment the hook wrote it, unix seconds. */
  at: number
}

/** The places a store's records may be kept, in the order they are tried:
 *  beside the store, else the temp directory under a name keyed by the
 *  store's path where that place is this user's own (gap-ledger.ts). */
export function callRecordPlaces(dbPath: string): string[] {
  return ledgerPaths(dbPath, CALL_RECORDS_DIR)
}

/** The record a PreToolUse payload makes, or null for any payload that is
 *  not a treecontext call with a usable id and session. */
export function callRecordOf(payload: unknown, at: number): CallRecord | null {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
  const p = payload as Record<string, unknown>
  if (p['hook_event_name'] !== undefined && p['hook_event_name'] !== 'PreToolUse') return null
  const toolName = p['tool_name']
  if (typeof toolName !== 'string' || !toolName.startsWith('mcp__') || echoToolOf(toolName) === null) return null
  const callId = p['tool_use_id']
  if (typeof callId !== 'string' || !CALL_ID_RE.test(callId)) return null
  const sessionId = p['session_id']
  if (typeof sessionId !== 'string' || sessionId === '') return null
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
  return { sessionId, agentId: str(p['agent_id']), agentType: str(p['agent_type']), toolName, callId, at }
}

/** Write one record: a private temp name, then a rename. The first place
 *  that takes it wins; true when one did. */
export function writeCallRecord(dbPath: string, rec: CallRecord): boolean {
  const body = JSON.stringify({ session_id: rec.sessionId, agent_id: rec.agentId, agent_type: rec.agentType, tool_name: rec.toolName, tool_use_id: rec.callId, at: rec.at })
  const places = callRecordPlaces(dbPath)
  for (const [i, dir] of places.entries()) {
    let tmp: string | null = null
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      // A place in the shared temp directory must be this user's own once
      // made, too (gap-ledger.ts tempPlaceTrusted).
      if (i > 0 && !tempStatTrusted(lstatSync(dir))) continue
      tmp = join(dir, `.${rec.callId}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
      const fd = openSync(tmp, 'wx', 0o600)
      try { writeSync(fd, body) } finally { closeSync(fd) }
      renameSync(tmp, join(dir, `${rec.callId}.json`))
      return true
    } catch {
      if (tmp !== null) { try { unlinkSync(tmp) } catch { /* never made */ } }
    }
  }
  return false
}

/** The record of one call, read and deleted, from the first place that
 *  holds it; null where none does or it cannot be read. */
export function takeCallRecord(dbPath: string, callId: string): CallRecord | null {
  if (!CALL_ID_RE.test(callId)) return null
  for (const dir of callRecordPlaces(dbPath)) {
    const file = join(dir, `${callId}.json`)
    let text: string
    try { text = readFileSync(file, 'utf8') } catch { continue }
    try { unlinkSync(file) } catch { /* another reader took it: the read stands */ }
    try {
      const r = JSON.parse(text) as Record<string, unknown>
      const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
      const sessionId = str(r['session_id'])
      const toolName = str(r['tool_name'])
      if (sessionId === null || toolName === null || r['tool_use_id'] !== callId) return null
      return { sessionId, agentId: str(r['agent_id']), agentType: str(r['agent_type']), toolName, callId, at: typeof r['at'] === 'number' ? r['at'] : 0 }
    } catch { return null }
  }
  return null
}

/** The records of a session for a tool written in the last `withinS`
 *  seconds that no call consumed (the field check's sign S1: a call that
 *  carried no id while its record was written). Never deletes. */
export function unconsumedRecordsOf(dbPath: string, sessionId: string, tool: string, nowS: number, withinS: number): CallRecord[] {
  const out: CallRecord[] = []
  for (const dir of callRecordPlaces(dbPath)) {
    let names: string[]
    try { names = readdirSync(dir) } catch { continue }
    for (const n of names) {
      if (!n.endsWith('.json')) continue
      try {
        const r = JSON.parse(readFileSync(join(dir, n), 'utf8')) as Record<string, unknown>
        const at = typeof r['at'] === 'number' ? r['at'] : 0
        if (r['session_id'] !== sessionId || echoToolOf(r['tool_name']) !== tool || nowS - at > withinS || at - nowS > withinS) continue
        out.push({ sessionId, agentId: typeof r['agent_id'] === 'string' ? r['agent_id'] : null, agentType: typeof r['agent_type'] === 'string' ? r['agent_type'] : null, toolName: String(r['tool_name']), callId: n.slice(0, -5), at })
      } catch { /* a file being renamed away, or not a record */ }
    }
  }
  return out
}

/** Delete every record older than CALL_RECORD_TTL_S and every temp file
 *  older than CALL_RECORD_TEMP_TTL_S in a store's places. Idempotent: a
 *  lost race with another sweeper or a reader is no failure. Returns the
 *  number deleted. */
export function sweepCallRecords(dbPath: string, nowMs: number = Date.now()): number {
  let n = 0
  for (const dir of callRecordPlaces(dbPath)) {
    let names: string[]
    try { names = readdirSync(dir) } catch { continue }
    for (const name of names) {
      const ttl = name.endsWith('.tmp') ? CALL_RECORD_TEMP_TTL_S : name.endsWith('.json') ? CALL_RECORD_TTL_S : null
      if (ttl === null) continue
      const file = join(dir, name)
      try {
        if (nowMs - statSync(file).mtimeMs > ttl * 1000) { unlinkSync(file); n++ }
      } catch { /* gone already */ }
    }
  }
  return n
}

/** Whether a Claude Code settings file wires this hook: a PreToolUse entry
 *  holding a command that runs the call-record script. Read once per
 *  server life for the field check's sign S2; a file that cannot be read
 *  or parsed reads as not wired (no sign is raised on a guess). */
export function settingsWireCallRecord(settingsPath: string): boolean {
  try {
    const data = JSON.parse(readFileSync(settingsPath, 'utf8')) as { hooks?: { PreToolUse?: unknown } }
    const arr = data?.hooks?.PreToolUse
    if (!Array.isArray(arr)) return false
    return arr.some((m: { hooks?: Array<{ command?: unknown }> } | null) => Array.isArray(m?.hooks)
      && m!.hooks!.some((h) => typeof h?.command === 'string' && h.command.includes('tc-call-record')))
  } catch { return false }
}

/**
 * The stores a record is written beside (review of D1240, its sign S2): the
 * one the event's directory is bound to, as every hook finds its store, and,
 * where the session's project directory (`CLAUDE_PROJECT_DIR`, which Claude
 * Code documents and sets for every hook it runs: the directory the session
 * started in, where it also starts the session's MCP server) is bound to
 * another, that one too. An agent that changed directory into another
 * repository (an added directory) makes its calls to the server of the
 * session's own store, which would find no record beside it: three such calls
 * in a row would read as a hook that leaves no records. One resolve more only
 * where the two directories differ; a record the other store's server never
 * consumes is swept with the rest.
 */
export function recordStoresOf(cwd: string, projectDir: string | undefined, storeOf: (dir: string) => string): string[] {
  const here = storeOf(cwd)
  if (projectDir === undefined || projectDir === '' || projectDir === cwd) return [here]
  const project = storeOf(projectDir)
  return project === here ? [here] : [project, here]
}

/** The hook (`treecontext hook call-record`): one record for the call the
 *  payload names, in the store the event's directory is bound to. Prints
 *  `{}`, decides nothing, and every failure is silent: a call whose record
 *  is missing is answered by the time rule (D240), which says why. */
export async function main(): Promise<void> {
  try {
    let payload: unknown = null
    try { payload = JSON.parse(readFileSync(0, 'utf8')) } catch { payload = null }
    const rec = callRecordOf(payload, Date.now() / 1000)
    if (rec !== null) {
      const cwd = (payload as Record<string, unknown>)['cwd']
      const { resolveStoreName } = await import('../server/bindings.js')
      const { resolveStorePath } = await import('../server/cli.js')
      for (const dbPath of recordStoresOf(typeof cwd === 'string' && cwd !== '' ? cwd : process.cwd(), process.env['CLAUDE_PROJECT_DIR'], (d) => resolveStorePath(resolveStoreName(d).storeName))) {
        if (writeCallRecord(dbPath, rec) && Math.floor(Math.random() * CALL_RECORD_SWEEP_ONE_IN) === 0) sweepCallRecords(dbPath)
      }
    }
  } catch { /* nothing a hook could do would help the call */ }
  try { process.stdout.write('{}\n') } catch { /* the script prints it too */ }
  process.exit(0)
}
