/**
 * journal-workflow-reading, unit fx18-reading (debt round 8, 2026-11-28):
 * reading:347 (D590), the breadcrumbs and the count line go to a session's
 * own agent and to no subagent, from r-search-4 alone (Claude Code 2.1.332, a
 * session typed by a script: README of tests/fixtures/claude-code-hooks,
 * `r-search-4.py`).
 *
 * ONE session, in a git worktree ("wt1"). Its workflow `wlive` has three
 * default subagents. The first echoes "CSRF token mismatch", hands back
 * "CSRF token mismatch seen." and stops (line 30): the scenario's
 * "agent-a17". The second pauses first, then reads `phrase.txt` (a file that
 * holds the phrase) and searches it (line 73): "agent-a05". The third only
 * pauses and stops at line 72. The recording's order is the scenario's:
 * a17 stops; the worktree's own agent searches (line 32) while the other two
 * still work; a tester the Agent tool started searches (line 49); a05 reads
 * the file (line 70) and searches (line 73). So at the first search a17's is
 * the only subagent lane that holds a match, and at each later search it is
 * the other lane that does. The run is still going at every search.
 *
 * Replayed through the commands install wires (PreToolUse included, the call
 * record of each call among them); the plan note and each search are made
 * through this build's server with the client's id in `_meta` (D1240, D837).
 * The recorded run's own server was the owner's installed one, older than
 * this build: it gave the subagents breadcrumbs and the line too, so the
 * recorded replies are not held against.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import type { Client } from '@modelcontextprotocol/client'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, replayedCwd } from '../standins.js'
import { mcpOver, parseTool } from '../world.js'
import { CALL_RECORDS_DIR } from '../../../src/hooks/call-record.js'
import { COUNT_LINE_KEY, TRAILS_KEY, WORDS_KEY } from '../../../src/search-aside.js'

const ROOT = '/probe/work'
const PHRASE = 'CSRF token mismatch'
/** The recording's lines (r-search-4.ndjson): the plan note, the worktree's
 *  own agent's search, the tester's, the second workflow subagent's. */
export const RS4 = { plan: 6, own: 32, tester: 49, read: 70, a05: 73, a17Stop: 30 } as const

type Events = Array<Record<string, unknown>>
type Hit = { metadata: Record<string, unknown>; content: string }

export interface RSearch4 {
  events: Events
  /** The recorded agent ids the scenario names. */
  a17: string; a05: string; third: string; tester: string
  run: string
  /** Replay to a recorded PreToolUse line, make the call through this build's server and give its reply; `more` is a word laid beside a search's recorded ones. */
  callAt: (line: number, more?: string) => Promise<Record<string, unknown>>
  replayTo: (line: number) => Promise<void>
  /** The agent ids of the lanes whose rows mention the phrase, as the store holds them now. */
  lanesHolding: () => string[]
  /** The lanes that held a match when the call at a line was made. */
  heldAt: Map<number, string[]>
  finish: () => Promise<void>
}

export interface Fx18ReadWorld extends CaptureWorld {
  rs4?: RSearch4
  rs4Reply?: Map<number, Record<string, unknown>>
}

/** r-search-4 opened in a capture world, the worktree made with git as its
 *  developer made it; nothing replayed yet. */
export async function openRSearch4(w: CaptureWorld & { rs4?: RSearch4 }): Promise<RSearch4> {
  if (w.rs4) return w.rs4
  await openCaptureWorld(w)
  const events = recordedSession('2.1.332', 'r-search-4.ndjson')
  const wt = String(events[0]!['cwd'])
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
  const replayTo = async (to: number): Promise<void> => {
    if (to < next) return
    replayRecordedSession(w, events, { recordedCwd: { root: ROOT }, insertReplies: replies, lines: (l) => l >= next && l <= to })
    next = to + 1
    await drainStaging(w)
  }
  const lanesHolding = (): string[] => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      return (db.prepare("SELECT DISTINCT json_extract(metadata_json, '$._writer_agent_id') AS a FROM nodes WHERE content LIKE ? AND json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL").all(`%${PHRASE}%`) as Array<{ a: string }>).map((r) => r.a).sort()
    } finally { db.close() }
  }
  const heldAt = new Map<number, string[]>()
  const callAt = async (line: number, more?: string): Promise<Record<string, unknown>> => {
    const e = events[line]!
    expect(e, `line ${line}`).toMatchObject({ hook_event_name: 'PreToolUse' })
    await replayTo(line)
    heldAt.set(line, lanesHolding())
    const tool = String(e['tool_name']).replace('mcp__treecontext__', '')
    const res = await (await clientOf(e)).callTool({ name: tool, arguments: (more === undefined ? e['tool_input'] : { ...(e['tool_input'] as object), query: `${String((e['tool_input'] as { query: string }).query)} ${more}` }) as never, _meta: { 'claudecode/toolUseId': String(e['tool_use_id']) } })
    if (tool === 'treecontext_insert') replies[String(e['tool_use_id'])] = (res as { content: Array<{ text: string }> }).content[0]!.text
    return parseTool(res)
  }
  const idOf = (line: number): string => String(events[line]!['agent_id'])
  const echoed = events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash' && String((e['tool_input'] as Record<string, unknown>)['command']).includes(PHRASE))!
  const started = events.filter((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'workflow-subagent').map((e) => String(e['agent_id']))
  const a17 = String(echoed['agent_id'])
  const a05 = idOf(RS4.a05)
  const launch = events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Workflow')!
  w.rs4 = {
    events, a17, a05, third: started.find((a) => a !== a17 && a !== a05)!, tester: idOf(RS4.tester),
    run: String((launch['tool_response'] as Record<string, unknown>)['runId']),
    callAt, replayTo, lanesHolding, heldAt,
    finish: async () => {
      await replayTo(events.length - 1)
      const left = [dirname(w.dbPath!)].map((d) => join(d, CALL_RECORDS_DIR)).filter(existsSync).flatMap((d) => readdirSync(d))
      expect(left, 'records left behind').toEqual([])
    },
  }
  return w.rs4
}

export const workflowReadingFx18Definer = (reg: Registry<Fx18ReadWorld>): void => {
  const told = (w: Fx18ReadWorld, line: number): Record<string, unknown> => w.rs4Reply!.get(line)!
  /** The recorded searches ask for the phrase, which the developer's prompt
   *  holds whole, so a17's trail holds no more of it than the page does and
   *  is not named (D1925). Each search here asks for one word more, a field
   *  of a17's call: with it that lane is named to whoever is told of lanes. */
  const ONLY_A17 = 'stdout'
  const search = async (w: Fx18ReadWorld, line: number): Promise<void> => {
    const l = w.rs4!
    const e = l.events[line]!
    expect(e).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'mcp__treecontext__treecontext_query', tool_input: { query: PHRASE } })
    w.rs4Reply ??= new Map()
    w.rs4Reply.set(line, await l.callAt(line, ONLY_A17))
  }

  reg.define(/^a session in the worktree "wt1" that launched the workflow run "r7", still going, whose subagent "agent-a17" echoed "CSRF token mismatch" in a tool call's output and stopped, the only subagent lane that holds a match for it, and the only entry of the store that holds "stdout" beside it$/, async (w: Fx18ReadWorld) => {
    const l = await openRSearch4(w)
    const ev = l.events
    // One session, in a git worktree, launched the workflow.
    expect(new Set(ev.map((e) => e['session_id'])).size).toBe(1)
    expect(ev.every((e) => String(e['cwd'] ?? '/.claude/worktrees/wt1').includes('/.claude/worktrees/wt1'))).toBe(true)
    // a17 echoed the phrase (Bash), handed back and stopped before the first search; the run is still going then.
    const stop = ev.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === l.a17)
    expect(stop).toBe(RS4.a17Stop)
    expect(stop).toBeLessThan(RS4.own)
    const notified = ev.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && String(e['prompt']).startsWith('<task-notification>'))
    expect(notified, 'the run\'s result arrives after the last search').toBeGreaterThan(RS4.a05)
    // The plan note, through this build's server, then everything up to just before the first search.
    await l.callAt(RS4.plan)
    await l.replayTo(RS4.own - 1)
    // Of the subagents, a17's lane alone holds a match: a05 has read nothing yet, the third only waits.
    expect(l.lanesHolding().filter((a) => [l.a17, l.a05, l.third, l.tester].includes(a))).toEqual([l.a17])
    const more = (await w.store!.query(ONLY_A17, { topK: 20 })).map((h) => h.metadata?.['_writer_agent_id'])
    expect(more).toEqual([l.a17])
  })

  reg.define(/^2 subagent lanes of the worktree session's chain that have no summary and are not yet ended: the subagent "agent-a05" of the run "r7" and a third subagent of it$/, (w: Fx18ReadWorld) => {
    const l = w.rs4!
    const stopOf = (a: string): number => l.events.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === a)
    for (const a of [l.a05, l.third]) {
      expect(l.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === a)).toMatchObject({ agent_type: 'workflow-subagent' })
      expect(stopOf(a), `${a} still working at the first search`).toBeGreaterThan(RS4.own)
    }
    expect(l.a05).not.toBe(l.third)
    // The store knows no summary of either yet.
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try {
      const rows = db.prepare("SELECT json_extract(metadata_json, '$._writer_agent_id') AS a FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary'").all() as Array<{ a: string }>
      expect(rows.map((r) => r.a).filter((a) => a === l.a05 || a === l.third)).toEqual([])
    } finally { db.close() }
  })

  reg.define(/^a tester subagent the Agent tool started$/, (w: Fx18ReadWorld) => {
    const l = w.rs4!
    const call = l.events.findIndex((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Agent' && !e['agent_id'])
    expect(call, 'the main agent called the Agent tool').toBeGreaterThan(-1)
    expect(l.events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_id'] === l.tester)).toMatchObject({ agent_type: 'general-purpose' })
    // Started after the first search and not of the workflow.
    expect(call).toBeGreaterThan(RS4.own)
    expect([l.a17, l.a05, l.third]).not.toContain(l.tester)
  })

  reg.define(/^the worktree session's own agent searches "CSRF token mismatch stdout" without asking for the whole store$/, async (w: Fx18ReadWorld) => {
    const e = w.rs4!.events[RS4.own]!
    expect(e['agent_id'], 'the main agent\'s own call').toBeUndefined()
    expect((e['tool_input'] as Record<string, unknown>)['scope']).toBeUndefined()
    await search(w, RS4.own)
  })

  reg.define(/^the worktree session's agent's search reply names "agent-a17" as a breadcrumb$/, (w: Fx18ReadWorld) => {
    const l = w.rs4!
    const main = told(w, RS4.own)
    const scope = main['scope'] as Record<string, unknown>
    expect(scope['lane']).toBe('worktree:wt1')
    expect(scope['caller']).toBeUndefined()
    const trails = main[TRAILS_KEY] as { lanes: Array<Record<string, unknown>> } | undefined
    expect(trails, JSON.stringify(main).slice(0, 800)).toBeDefined()
    expect(trails!.lanes).toHaveLength(1)
    expect(trails!.lanes[0]).toMatchObject({ run: l.run, agent_id: l.a17, holds: '4 of the 4 words' })
  })

  reg.define(/^that reply ends with the line counting 2 subagent lanes of the worktree session's chain with no summary$/, (w: Fx18ReadWorld) => {
    const main = told(w, RS4.own)
    const keys = Object.keys(main)
    expect(keys[keys.length - 1], 'the count line is last').toBe(COUNT_LINE_KEY)
    expect(String(main[COUNT_LINE_KEY])).toMatch(/^2 subagent lanes of this session's chain have no summary, 2 of them not yet ended; /)
  })

  reg.define(/^the tester searches "CSRF token mismatch stdout" without asking for more$/, async (w: Fx18ReadWorld) => {
    const l = w.rs4!
    const e = l.events[RS4.tester]!
    expect(e['agent_id']).toBe(l.tester)
    expect((e['tool_input'] as Record<string, unknown>)['scope']).toBeUndefined()
    await search(w, RS4.tester)
  })

  /** A subagent's reply: no breadcrumb, no count line, and not for want of
   *  a lane that holds the match (a17's did, at the moment of the search). */
  const noAside = (w: Fx18ReadWorld, line: number, agent: string): void => {
    const l = w.rs4!
    expect(l.events[line]!['agent_id'], `line ${line}`).toBe(agent)
    expect(l.heldAt.get(line), `line ${line}: another lane holds the match`).toContain(l.a17)
    const reply = told(w, line)
    const hits = (reply['results'] ?? []) as Hit[]
    expect(hits.some((h) => h.metadata['_writer_agent_id'] === l.a17), `line ${line}: a17's row is not handed to it`).toBe(false)
    expect(reply[TRAILS_KEY], `line ${line}`).toBeUndefined()
    expect(reply[WORDS_KEY], `line ${line}`).toBeUndefined()
    expect(reply[COUNT_LINE_KEY], `line ${line}`).toBeUndefined()
    expect(JSON.stringify(reply), `line ${line}: no lane named`).not.toContain(l.a17)
  }

  reg.define(/^the reply the tester receives names no lane as a breadcrumb and carries no line counting lanes with no summary$/, (w: Fx18ReadWorld) => {
    noAside(w, RS4.tester, w.rs4!.tester)
    // Answered as the default subagent it is.
    expect((told(w, RS4.tester)['scope'] as Record<string, unknown>)['writer']).toBe('general-purpose')
  })

  reg.define(/^"agent-a05" reads the file "phrase\.txt" and then searches "CSRF token mismatch stdout" without asking for more$/, async (w: Fx18ReadWorld) => {
    const l = w.rs4!
    const read = l.events.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Read' && e['agent_id'] === l.a05)
    expect(String((l.events[read]!['tool_input'] as Record<string, unknown>)['file_path'])).toMatch(/phrase\.txt$/)
    expect(read).toBe(RS4.read)
    expect(read).toBeGreaterThan(RS4.tester)
    expect(read).toBeLessThan(RS4.a05)
    await search(w, RS4.a05)
    await l.finish()
  })

  reg.define(/^the reply "agent-a05" receives names no lane as a breadcrumb and carries no line counting lanes with no summary$/, (w: Fx18ReadWorld) => {
    const l = w.rs4!
    noAside(w, RS4.a05, l.a05)
    expect((told(w, RS4.a05)['scope'] as Record<string, unknown>)['writer']).toBe(`workflow-subagent@${l.a05}`)
  })
}
