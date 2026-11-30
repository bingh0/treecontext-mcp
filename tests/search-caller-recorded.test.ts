/**
 * A search as Claude Code 2.1.332 sends it (r-search.ndjson, a session typed
 * by a script), told by its call's own record (D1240, item 3.18).
 *
 * The registry's time rule (session-registry.ts resolveWriter) cannot tell a
 * subagent's search on this client: the workflow's launch returns to the main
 * agent after the first start (the Workflow tool's PostToolUse, PostToolBatch,
 * its message and its Stop, lines 14 to 18), so every later search reads as
 * made beside an active main agent ("concurrent"). The recording also holds
 * the caller's own PreToolUse for every search (`agent_id`, `agent_type`, the
 * call's `tool_use_id`), which install now wires to the call-record hook
 * (hooks/call-record.ts) for treecontext's tools, and the query tool reads
 * the record the request's `_meta` id names (D837's id, `claudecode/toolUseId`).
 *
 * Each search below is replayed through the installed hooks up to and with its
 * PreToolUse, then made through this build's server with the recorded input
 * and the recorded id, as the client sends it. Eight searches: seven by a
 * subagent and one by the worktree session's main agent (0-based lines 38,
 * 40, 47, 72, 121, 138, 152 and 171; round 4's report counted "8 subagent
 * searches", its own list names 7).
 *
 * The sibling replays the same lines with no PreToolUse reaching a hook, as
 * an install from before the call record does (the only PreToolUse hook the
 * block holds is the call record's), and gets the time rule's answer with the
 * reason the record did not tell the caller.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Client } from '@modelcontextprotocol/client'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedCwd } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { CALL_RECORDS_DIR } from '../src/hooks/call-record.js'
import { COUNT_LINE_KEY, BREADCRUMBS_KEY } from '../src/search-aside.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const ROOT = '/probe/work'
const INSERTS = [6, 96]
const SEARCHES = [38, 40, 47, 72, 121, 138, 152, 171]

type Told = { line: number; scope: Record<string, unknown>; reply: Record<string, unknown> }

async function replaySearches(o: { withHook: boolean; sendId: boolean }): Promise<Told[]> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', 'r-search.ndjson')
  // The worktree session's directory, made with git as the client's
  // developer made it before starting a session there (no hook carries it).
  const wt = String(events[132]!['cwd'])
  const git = (...a: string[]): void => { execFileSync('git', a, { cwd: w.proj!, stdio: 'ignore' }) }
  git('init', '-q')
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
  mkdirSync(dirname(replayedCwd(w, wt, ROOT)), { recursive: true })
  git('worktree', 'add', '-q', replayedCwd(w, wt, ROOT))
  const clients = new Map<string, Client>()
  const clientOf = async (e: Record<string, unknown>): Promise<Client> => {
    const s = String(e['session_id'])
    let c = clients.get(s)
    if (!c) {
      c = await mcpOver(w, { ccSessionId: s, projectDir: replayedCwd(w, String(e['cwd']), ROOT), info: { storePath: w.dbPath! } })
      clients.set(s, c)
    }
    return c
  }
  const replies: Record<string, string> = {}
  let next = 0
  const replayTo = (to: number): void => {
    replayRecordedSession(w, events, {
      recordedCwd: { root: ROOT }, insertReplies: replies,
      lines: (l, e) => l >= next && l <= to && (o.withHook || e['hook_event_name'] !== 'PreToolUse'),
    })
    next = to + 1
  }
  const call = async (line: number, name: string): Promise<Record<string, unknown>> => {
    const e = events[line]!
    expect(e, `line ${line}`).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: `mcp__treecontext__${name}` })
    replayTo(line)
    await drainStaging(w)
    const c = await clientOf(e)
    const res = await c.callTool({ name, arguments: e['tool_input'] as never, ...(o.sendId ? { _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } } : {}) })
    if (name === 'treecontext_insert') replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
    return parseTool(res)
  }
  const out: Told[] = []
  for (const line of [...INSERTS, ...SEARCHES].sort((a, b) => a - b)) {
    if (INSERTS.includes(line)) { await call(line, 'treecontext_insert'); continue }
    const reply = await call(line, 'treecontext_query')
    out.push({ line, reply, scope: reply['scope'] as Record<string, unknown> })
  }
  replayTo(events.length - 1)
  // Every handler consumed its own record: none is left behind.
  const left = [dirname(w.dbPath!)].map((d) => join(d, CALL_RECORDS_DIR)).filter(existsSync).flatMap((d) => readdirSync(d))
  if (o.withHook && o.sendId) expect(left, 'records left behind').toEqual([])
  return out
}

describe('the searches of r-search (2.1.332), told by their call records', () => {
  it('each search is answered as the agent that made it', async () => {
    const told = await replaySearches({ withHook: true, sendId: true })
    const events = recordedSession('2.1.332', 'r-search.ndjson')
    const agent = (line: number): string => String(events[line]!['agent_id'])
    const at = (line: number): Told => told.find((t) => t.line === line)!
    // The three default subagents of the first workflow, then the worktree's.
    for (const line of [38, 40, 47, 171]) {
      const { scope, reply } = at(line)
      expect(scope['writer'], `line ${line}: ${JSON.stringify(scope)}`).toBe(`workflow-subagent@${agent(line)}`)
      expect(String(scope['searched'])).toContain(`its own lane (workflow-subagent@${agent(line)})`)
      expect(scope['caller']).toBeUndefined()
      expect(reply[COUNT_LINE_KEY], `line ${line}: no count line for a subagent`).toBeUndefined()
      expect(reply[BREADCRUMBS_KEY]).toBeUndefined()
    }
    // The Agent tool's general-purpose subagents (main checkout, worktree)
    // and the reviewer after the /clear: their role's trail and the plan.
    for (const [line, role] of [[72, 'general-purpose'], [152, 'general-purpose'], [121, 'reviewer']] as const) {
      const { scope, reply } = at(line)
      expect(String(scope['searched']), `line ${line}: ${JSON.stringify(scope)}`).toBe(`the ${role} role's trail and the plan it was spawned under`)
      expect(reply[COUNT_LINE_KEY]).toBeUndefined()
    }
    expect(at(121).scope['writer']).toBe(`reviewer@${agent(121)}`)
    // D1351: an Agent-tool subagent is its type's writer whether a workflow
    // was launched in its turn after the Agent tool's result named it (the
    // worktree's, 152: a launch at 148) or not (the main checkout's, 72).
    for (const line of [72, 152]) expect(at(line).scope['writer'], `line ${line}`).toBe('general-purpose')
    // The worktree session's main agent, before any subagent of its started:
    // its own lane, with the count line, and no "could not be told" note.
    const main = at(138)
    expect(String(main.scope['searched']), JSON.stringify(main.scope)).toMatch(/^this worktree's own lane \(/)
    expect(main.scope['caller']).toBeUndefined()
    expect(main.reply[COUNT_LINE_KEY]).toBeDefined()
  }, 240_000)

  it('without the call record (an install from before it) the time rule answers and says why', async () => {
    const told = await replaySearches({ withHook: false, sendId: true })
    const first = told.find((t) => t.line === 38)!
    expect(String(first.scope['caller']), JSON.stringify(first.scope)).toMatch(/^the caller could not be told apart: /)
    expect(first.scope['caller_record']).toBe("no record of this call's caller was found")
  }, 240_000)
})

// D1243's hint at 2.1.332, as the client sent it: r-search-2 kept what the
// client sent the MCP server beside its hook payloads (a pass-through proxy
// in front of the installed server, drive/probe/mcp-tee-proxy.py). Every
// tools/call carries in `_meta` the id the call's PreToolUse gave it, the
// query calls of subagents and of the main agent alike.
describe('the client\'s id for a call, in the request (r-search-2, 2.1.332)', () => {
  it('every tools/call carries the tool_use_id of its PreToolUse, the searches among them', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'claude-code-hooks', '2.1.332')
    const requests = readFileSync(join(dir, 'r-search-2.mcp-requests.jsonl'), 'utf8').trim().split('\n')
      .map((l) => JSON.parse(l) as { t: number; request: { method?: string; params?: { name?: string; _meta?: Record<string, unknown> } } })
      .filter((r) => r.request.method === 'tools/call')
    const pre = recordedSession('2.1.332', 'r-search-2.ndjson').filter((e) => e['hook_event_name'] === 'PreToolUse' && String(e['tool_name']).includes('__treecontext_'))
    expect(requests.map((r) => r.request.params!.name).sort()).toEqual(pre.map((e) => String(e['tool_name']).replace(/^mcp__treecontext__/, '')).sort())
    expect(requests.filter((r) => r.request.params!.name === 'treecontext_query')).toHaveLength(4)
    for (const r of requests) {
      const id = r.request.params!._meta?.['claudecode/toolUseId']
      const hook = pre.find((e) => e['tool_use_id'] === id)
      expect(hook, `no PreToolUse gave the id ${String(id)}`).toBeDefined()
      expect(r.request.params!.name).toBe(String(hook!['tool_name']).replace(/^mcp__treecontext__/, ''))
    }
    // A subagent's search and the main agent's both.
    expect(new Set(pre.filter((e) => e['tool_name'] === 'mcp__treecontext__treecontext_query').map((e) => e['agent_id'] ?? 'main')).size).toBe(4)
  })
})

