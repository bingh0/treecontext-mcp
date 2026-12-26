/**
 * The searches of r-search-3 (Claude Code 2.1.332, a session typed by a
 * script: README of tests/fixtures/claude-code-hooks), told by their call
 * records (D1240) and answered as the caller each is (D545, D590, D646).
 *
 * The phrase "amber gasket mismatch" is in no script, prompt or plan of the
 * main checkout's session: only in a file the subagents read, so the only
 * rows that mention it are the subagents' own. Three default subagents of
 * the workflow `wreviewers` each Read the file and search the phrase (lines
 * 70, 72, 73); an earlier workflow of two (`wearlier`) and the reviewers'
 * own siblings hold rows that mention it too.
 *
 * The worktree session's workflow `wlive` (run `wf_688d14af-72c`) is
 * launched from a git worktree: three default subagents echo "CSRF token
 * mismatch"; one hands back and stops, two keep working; the worktree's main
 * agent then searches the phrase (line 129): its own lane, with the three
 * lanes that hold more of the words than any hit named (D1925) and the count line saying 2
 * lanes of its chain have no summary, both not yet ended. This is the part of
 * reading:365 (D590) a recording shows. The scenario's other half (a default
 * subagent of the worktree session's run and an Agent-tool tester searching)
 * is not in any recording: reading:365 stays unbound.
 *
 * Replayed whole through the commands install wires (PreToolUse included),
 * each treecontext call made through this build's server where its PreToolUse
 * stands, with the client's id in `_meta` (D837); the recorded run's server
 * was the owner's installed one, older than this build, so the replies in the
 * recording are not held against.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Client } from '@modelcontextprotocol/client'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedCwd } from './journal/standins.js'
import { mcpOver, parseTool } from './journal/world.js'
import { CALL_RECORDS_DIR } from '../src/hooks/call-record.js'
import { COUNT_LINE_KEY, TRAILS_KEY } from '../src/search-aside.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const ROOT = '/probe/work'
const CALLS = [6, 70, 72, 73, 102, 129]
const WORKTREE_MAIN_CALL = 129
const RUN_REVIEWERS = 'wf_2b062346-003'
const RUN_LIVE = 'wf_688d14af-72c'
/** The key of the search asked with one word more. */
const WITH_STDOUT = -1

async function replayAll(): Promise<{ events: Array<Record<string, unknown>>; told: Map<number, Record<string, unknown>> }> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', 'r-search-3.ndjson')
  // The worktree session's directory, made with git as its developer made it.
  const wt = String(events[96]!['cwd'])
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
    replayRecordedSession(w, events, { recordedCwd: { root: ROOT }, insertReplies: replies, lines: (l) => l >= next && l <= to })
    next = to + 1
  }
  const told = new Map<number, Record<string, unknown>>()
  for (const line of CALLS) {
    const e = events[line]!
    expect(e, `line ${line}`).toMatchObject({ hook_event_name: 'PreToolUse' })
    replayTo(line)
    await drainStaging(w)
    const tool = String(e['tool_name']).replace('mcp__treecontext__', '')
    const res = await (await clientOf(e)).callTool({ name: tool, arguments: e['tool_input'] as never, _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } })
    if (tool === 'treecontext_insert') replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
    told.set(line, parseTool(res))
    // D1824: a subagent's summary is searched at the weight of prose, so the
    // recorded call's page of three need not hold it. The same search asked
    // again for a longer page (no record of this second call: the journal
    // cannot tell its caller and answers it as the session's own agent's,
    // D646) shows what the lane's search reaches.
    if (line === WORKTREE_MAIN_CALL) {
      const wide = await (await clientOf(e)).callTool({ name: tool, arguments: { ...(e['tool_input'] as Record<string, unknown>), top_k: 20 } as never })
      told.set(-line, parseTool(wide))
      // And with one word more, which only the subagents' own calls hold: the
      // recorded words the developer's prompt holds whole (D1925).
      const more = await (await clientOf(e)).callTool({ name: tool, arguments: { query: `${String((e['tool_input'] as { query: string }).query)} stdout` } })
      told.set(WITH_STDOUT, parseTool(more))
    }
  }
  replayTo(events.length - 1)
  const left = [dirname(w.dbPath!)].map((d) => join(d, CALL_RECORDS_DIR)).filter(existsSync).flatMap((d) => readdirSync(d))
  expect(left, 'records left behind').toEqual([])
  return { events, told }
}

describe('the searches of r-search-3 (2.1.332), told by their call records', () => {
  it('each reviewer of the main checkout\'s run searches its own lane alone, and the worktree\'s main agent is told its trails and its lanes with no summary', async () => {
    const { events, told } = await replayAll()
    // The three default subagents of the run that read a file: each answered as itself.
    for (const line of [70, 72, 73]) {
      const agent = String(events[line]!['agent_id'])
      const reply = told.get(line)!
      const scope = reply['scope'] as Record<string, unknown>
      expect(scope['writer'], `line ${line}`).toBe(`workflow-subagent@${agent}`)
      expect(String(scope['searched'])).toContain(`its own lane (workflow-subagent@${agent})`)
      expect(String(scope['searched'])).toContain(`the launch of the workflow run "${RUN_REVIEWERS}"`)
      // Its own row alone: the other lanes of the store hold rows that mention the phrase too.
      const hits = (reply['results'] ?? []) as Array<{ metadata: Record<string, unknown>; content: string }>
      expect(hits, `line ${line}: ${JSON.stringify(reply).slice(0, 600)}`).toHaveLength(1)
      expect(hits[0]!.metadata['_writer_agent_id']).toBe(agent)
      expect(hits[0]!.content).toContain('amber gasket mismatch')
      // A subagent gets neither names nor the count line.
      expect(reply[TRAILS_KEY]).toBeUndefined()
      expect(reply[COUNT_LINE_KEY]).toBeUndefined()
    }
    // The worktree session's main agent, while two of its run's subagents still work.
    const main = told.get(129)!
    const scope = main['scope'] as Record<string, unknown>
    expect(scope['lane']).toBe('worktree:wt1')
    expect(String(scope['searched'])).toMatch(/^this worktree's own lane \(worktree:wt1\)/)
    expect(scope['caller']).toBeUndefined()
    const lanes = ['ac87eaa87ae445eab', 'aa009ff9ba24b06e1', 'a579797f09ea4d034']
    const hits = (main['results'] ?? []) as Array<{ metadata: Record<string, unknown>; content: string }>
    expect(hits.some((h) => h.content.startsWith('Plan: trace the CSRF token mismatch')), 'the plan').toBe(true)
    // The first subagent's summary is within the lane's reach, after the plan
    // (D1824: prose below a note); on the recorded page of three the plan and
    // the developer's two prompts that quote the phrase stand ahead of it.
    const wide = told.get(-WORKTREE_MAIN_CALL)!
    expect((wide['scope'] as Record<string, unknown>)['lane']).toBe('worktree:wt1')
    const reach = (wide['results'] ?? []) as Array<{ metadata: Record<string, unknown>; content: string }>
    const summaryAt = reach.findIndex((h) => h.content === 'CSRF token mismatch seen.' && h.metadata['_writer_agent_id'] === lanes[0])
    const planAt = reach.findIndex((h) => h.content.startsWith('Plan: trace the CSRF token mismatch'))
    expect(planAt, 'the plan, on the longer page').toBeGreaterThanOrEqual(0)
    expect(summaryAt, 'the first subagent\'s summary, on the longer page').toBeGreaterThan(planAt)
    expect(reach.filter((h) => lanes.slice(1).includes(String(h.metadata['_writer_agent_id'])))).toEqual([])
    // No tool call of a subagent comes back as a hit: they are named, not returned.
    expect(hits.filter((h) => lanes.slice(1).includes(String(h.metadata['_writer_agent_id'])))).toEqual([])
    // The page holds every word searched for, so the recorded search is told of no lane;
    // the one word more is in the three lanes' calls and in no hit.
    expect(main[TRAILS_KEY]).toBeUndefined()
    const named = (told.get(WITH_STDOUT)![TRAILS_KEY] as { more?: string; lanes: Array<{ run: string; agent_id: string; holds: string }> })
    expect(named.lanes.map((l) => [l.agent_id, l.run, l.holds]).sort(), JSON.stringify(named)).toEqual([...lanes].sort().map((a) => [a, RUN_LIVE, '4 of the 4 words']))
    expect(named.more).toBeUndefined()
    const keys = Object.keys(main)
    expect(keys[keys.length - 1], 'the count line is last').toBe(COUNT_LINE_KEY)
    expect(String(main[COUNT_LINE_KEY])).toMatch(/^2 subagent lanes of this session's chain have no summary, 2 of them not yet ended; /)
  }, 240_000)
})
