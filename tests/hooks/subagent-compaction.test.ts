/**
 * Unit u36-compaction-lane: what the scenarios tagged @D1881 to @D1885
 * (features/journal-orchestration.feature) do not reach.
 *
 * Every event is a recorded one (Claude Code 2.1.358, the fixtures' README),
 * run through the commands install writes, or replayed from the held events'
 * ledger as the drain replays it, in a real git repository.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { drainStaging, hookJson, runHook } from '../journal/capture-harness.js'
import { recordedSession, RECORDED_HOOK_EVENTS, RECORDED_CODEX_EVENTS } from '../journal/standins.js'
import { parseTool, rawAll } from '../journal/world.js'
import { mcpNote } from '../journal/steps/journal-reorientation.steps.js'
import { deliver, freshStart, openRecorded, placeOf, plainly, remind, reminderScriptIn, type CompactionWorld } from '../journal/steps/journal-orchestration-u36-compaction.steps.js'
import { sessionReminderContent, SESSION_REMINDER_TEXT } from '../../src/server/installer.js'
import { mintTicket, TICKET_ENV } from '../../src/ticket.js'
import { readSessionBeacon } from '../../src/session-beacon.js'
import { DoorReplayer } from '../../src/hooks/door-replay.js'
import { DOOR_EVENT_KIND, DOOR_REPLAY_REPORT_KEY, addToReplayReport } from '../../src/persistence/held-events.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CompactionWorld => ({ defer: (f) => { defers.push(f) } })
const LONG = 120_000

const IN_WORKTREE = 'subagent-in-worktree-compacts.ndjson'
const OF_WORKFLOW = 'workflow-subagent-in-worktree-compacts.ndjson'

/** The world with the recorded session started and its subagent running. */
async function running(file: string): Promise<{ w: CompactionWorld; session: string; start: Record<string, unknown> }> {
  const w = world()
  const u = await openRecorded(w, recordedSession('2.1.358', file))
  const subagent = u.events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
  deliver(w, (l) => l === 0 || l === subagent)
  // The start as the replay hands it: the recorded payload in the world.
  return { w, session: u.session, start: u.events[u.compactStart]! }
}
const context = (stdout: string): string =>
  String((hookJson(stdout)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext'] ?? '')
const configOf = (w: CompactionWorld, key: string): unknown[] => rawAll(w, 'SELECT value FROM store_config WHERE key = ?', key)
const registered = (w: CompactionWorld, session: string): unknown[] =>
  rawAll(w, 'SELECT * FROM session_registry WHERE session_id = ? ORDER BY agent_id', session)

/** A held start replayed as the drain replays it. */
async function replayHeld(w: CompactionWorld, payload: Record<string, unknown>, shape: 'whole' | 'door', extra: Record<string, unknown>): Promise<void> {
  const raw = new DatabaseSync(w.dbPath!)
  const replayer = new DoorReplayer(raw, w.dbPath!)
  try {
    expect(await replayer.replay({
      kind: DOOR_EVENT_KIND, sessionId: String(payload['session_id']), agentId: String(payload['agent_id'] ?? '') || null, agentType: null,
      payload: JSON.stringify(payload), receivedAt: Date.now() / 1000, ledgerId: randomBytes(8).toString('hex'),
      door: { hook: 'session-start', shape, namespace: null, client: 'claude-code', schema: null, extra },
    })).toBe(true)
  } finally { await replayer.close(); raw.close() }
}

describe('a subagent\'s compaction is not its session\'s start (D1881)', () => {
  it('leaves the session\'s marker, its registrations and the line told once as they are', async () => {
    const { w, session } = await running(IN_WORKTREE)
    // The upgrade's report, which the next session's start tells once.
    const raw = new DatabaseSync(w.dbPath!)
    try { addToReplayReport(raw, { replayed: 3 }) } finally { raw.close() }
    const marker = readSessionBeacon(w.dbPath!, process.pid)
    expect(marker).toMatchObject({ cc_session_id: session, cwd: w.repo! })
    const before = registered(w, session)
    expect(before, 'the session and its subagent').toHaveLength(2)
    const report = configOf(w, DOOR_REPLAY_REPORT_KEY)
    expect(report).toHaveLength(1)
    const [start] = deliver(w, (l) => l === w.u36!.compactStart)
    expect(start!.stdout.join('')).toBe('')
    expect(readSessionBeacon(w.dbPath!, process.pid)).toEqual(marker)
    expect(registered(w, session)).toEqual(before)
    expect(configOf(w, DOOR_REPLAY_REPORT_KEY)).toEqual(report)
  }, LONG)

  it('of a session holding a worker\'s ticket starts no worker, and its workflow subagent is told its line, never the worker\'s first moment', async () => {
    const { w, start } = await running(OF_WORKFLOW)
    const session = `worker-of-${randomBytes(4).toString('hex')}`
    const ticket = mintTicket({ run: 'r1', key: 'k1', role: 'builder', parent: { id: w.u36!.session } })
    const legs = (): unknown[] => rawAll(w, "SELECT session_id FROM session_registry WHERE kind = 'worker'")
    const run = runHook(w, 'session-start', { ...start, session_id: session, cwd: w.repo! }, { [TICKET_ENV]: ticket })
    expect(legs()).toEqual([])
    expect(registered(w, session)).toEqual([])
    expect(context(run.stdout)).toMatch(/^treecontext: you are a workflow subagent whose conversation was just compacted\./)
    // The control: the same ticket, the session's own start.
    const own = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: session, cwd: w.repo! }, { [TICKET_ENV]: ticket })
    expect(legs()).toEqual([{ session_id: session }])
    expect(context(own.stdout)).not.toBe('')
  }, LONG)

  it('says the workflow subagent\'s line after a compaction alone: a start with a subagent\'s id and another source says and writes nothing', async () => {
    const { w, session, start } = await running(OF_WORKFLOW)
    const before = registered(w, session)
    for (const source of ['startup', 'resume', 'clear']) {
      expect(runHook(w, 'session-start', { ...start, source, cwd: w.repo! }).stdout, source).toBe('')
      expect(registered(w, session), source).toEqual(before)
    }
  }, LONG)

  it('is told by the subagent\'s id, never by an agent type: a session started with --agent compacts as itself', async () => {
    const { w, session, start } = await running(IN_WORKTREE)
    const own = { ...start, cwd: w.repo!, agent_type: 'reviewer' } as Record<string, unknown>
    delete own['agent_id']
    const run = runHook(w, 'session-start', own)
    expect(hookJson(run.stdout)!['systemMessage']).toContain('this session journals into store')
    expect(context(run.stdout)).not.toBe('')
    expect(placeOf(w, session)).toMatchObject({ worktree: null, cwd: w.repo! })
    // An id with nothing in it names no subagent.
    for (const agent_id of ['', '  ', null]) expect(context(runHook(w, 'session-start', { ...own, agent_id }).stdout), JSON.stringify(agent_id)).not.toBe('')
  }, LONG)

  it('held beside the store by an earlier build as the session\'s, its replay registers nothing and starts nothing again', async () => {
    const { w, session, start } = await running(IN_WORKTREE)
    const self = { worktree: 'agent-x', branch: 'b', cwd: `${w.repo!}/x`, toplevel: `${w.repo!}/x`, commonDir: `${w.repo!}/.git` }
    const unknown = `never-registered-${randomBytes(4).toString('hex')}`
    await replayHeld(w, { ...start, session_id: unknown, agent_id: 'a0000000000000001', cwd: w.repo! }, 'whole', { source: 'compact', predecessor: null, self })
    expect(registered(w, unknown)).toEqual([])
    // At the door: a start would mark the session started again and settle its live subagent.
    const before = registered(w, session)
    await replayHeld(w, { ...start, source: 'resume', cwd: w.repo! }, 'door', { source: 'resume', predecessor: null })
    expect(registered(w, session)).toEqual(before)
    // The control: the same two without the subagent's id are the session's.
    const own = { ...start, cwd: w.repo! } as Record<string, unknown>
    delete own['agent_id']
    await replayHeld(w, { ...own, session_id: unknown }, 'whole', { source: 'compact', predecessor: null, self })
    expect(registered(w, unknown)).toHaveLength(1)
    await replayHeld(w, { ...own, source: 'resume' }, 'door', { source: 'resume', predecessor: null })
    expect(registered(w, session)).not.toEqual(before)
  }, LONG)
})

it('the recordings hold what these tests rest on: a compaction names its subagent, and a session\'s own names none', () => {
  for (const file of [IN_WORKTREE, OF_WORKFLOW, 'subagent-in-main-compacts.ndjson', 'enter-worktree-then-compact.ndjson', 'cd-into-worktree-then-compact.ndjson']) {
    const three = recordedSession('2.1.358', file).filter((e) => ['PreCompact', 'PostCompact'].includes(String(e['hook_event_name'])) || e['source'] === 'compact')
    expect(three.map((e) => e['hook_event_name']), file).toEqual(['PreCompact', 'SessionStart', 'PostCompact'])
    const ids = new Set(three.map((e) => e['agent_id']))
    expect(ids.size, file).toBe(1)
    expect(ids.has(undefined), file).toBe(!file.includes('subagent'))
  }
})

describe('the reminder script and the event on its stdin (D1882)', () => {
  /** Every SessionStart the recordings hold, of Claude Code and of Codex CLI. */
  const starts = ((): Array<{ from: string; event: Record<string, unknown> }> => [['claude-code', RECORDED_HOOK_EVENTS], ['codex', RECORDED_CODEX_EVENTS]].flatMap(([client, root]) =>
    readdirSync(root!).filter((v) => /^\d/.test(v)).flatMap((version) => readdirSync(join(root!, version)).filter((f) => f.endsWith('.ndjson')).flatMap((file) =>
      readFileSync(join(root!, version, file), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((e) => e['hook_event_name'] === 'SessionStart').map((event) => ({ from: `${client!} ${version}/${file}`, event }))))))()
  const isSubagents = (e: Record<string, unknown>): boolean => e['agent_id'] !== undefined
  /** The event as text: as the client writes it, and with a space after
   *  each colon, on one line and on lines of their own. */
  const spellings = (e: Record<string, unknown>): string[] => [
    JSON.stringify(e), `{${Object.entries(e).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')}}`, `${JSON.stringify(e, null, 2)}\n`,
  ]
  /** Starts with a subagent's id in every way that is not one: another
   *  field's words, an id with nothing in it, a type alone. */
  const own = starts.find((s) => !isSubagents(s.event))!.event
  const notOne: Array<Record<string, unknown>> = [
    { ...own, agent_type: 'reviewer' }, { ...own, agent_id: '' }, { ...own, agent_id: null },
    { ...own, session_title: 'why does "agent_id": "a1" show here' }, { ...own, cwd: '/w/agent_id' }, { ...own, my_agent_id: 'a1' },
  ]

  it('the recordings hold both kinds', () => {
    expect(starts.filter((s) => isSubagents(s.event)).map((s) => s.event['source'])).toEqual(['compact', 'compact', 'compact'])
    expect(starts.filter((s) => !isSubagents(s.event)).length).toBeGreaterThan(150)
  })

  it('as install writes it on this system, says nothing for a start that names a subagent, and all of its text for every other', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-reminder-'))
    defers.push(() => rmSync(home, { recursive: true, force: true }))
    const script = reminderScriptIn(home)
    const says = (text: string): boolean => {
      const out = plainly(remind(script, text))
      expect(['', plainly(SESSION_REMINDER_TEXT)]).toContain(out)
      return out !== ''
    }
    // One start of each shape the client writes: its fields and its source.
    const shapes = new Map(starts.map((s) => [`${Object.keys(s.event).sort().join()} ${String(s.event['source'])}`, s]))
    for (const { from, event } of shapes.values()) for (const text of spellings(event)) expect(says(text), `${from}: ${text}`).toBe(!isSubagents(event))
    for (const event of notOne) for (const text of spellings(event)) expect(says(text), text).toBe(true)
    // Nothing on stdin at all: the reminder, as before.
    expect(says('')).toBe(true)
  }, LONG)

  it('in its Windows form, reads the same from the same text (the findstr pattern, run here as a pattern)', () => {
    const body = sessionReminderContent('win32')
    const lines = body.split('\r\n')
    const test = lines.findIndex((l) => l.startsWith('findstr '))
    // Before a word is echoed, and outside every quote: cmd reads the rest of the line as a redirection and a condition.
    expect(test).toBeGreaterThan(0)
    expect(lines.findIndex((l) => l.startsWith('echo '))).toBeGreaterThan(test)
    const m = /^findstr \/R \/C:"([^"]+)" >nul && exit \/b 0$/.exec(lines[test]!)
    expect(m, lines[test]).not.toBeNull()
    expect(m![1], 'a percent sign or an exclamation mark is cmd\'s').not.toMatch(/[%!]/)
    const pattern = new RegExp(m![1]!)
    const says = (text: string): boolean => !text.split('\n').some((l) => pattern.test(l))
    for (const { from, event } of starts) for (const text of spellings(event)) expect(says(text), `${from}: ${text}`).toBe(!isSubagents(event))
    for (const event of notOne) for (const text of spellings(event)) expect(says(text), text).toBe(true)
    // The rest of the script is the reminder, line for line.
    expect(lines.slice(test + 1).filter((l) => l !== '').map((l) => l.replace(/^echo /, '')).join('\n')).toBe(SESSION_REMINDER_TEXT)
  })
})

describe('a session one of whose subagents was compacted, beside the same session with no compaction (D1881, D1883)', () => {
  /** The recorded session whole, or without the start and the recovery note
   *  its subagent's compaction would have made (the client's summary, which
   *  the PostCompact hook keeps, is in both), then what a reader finds. */
  async function after(compacted: boolean): Promise<Record<string, unknown>> {
    const w = world()
    const u = await openRecorded(w, recordedSession('2.1.358', IN_WORKTREE))
    const plan = await mcpNote(w, 'plan: wire the login form; next: write its tests', { next_session: true })
    const isPreOrStart = (e: Record<string, unknown>): boolean => e['hook_event_name'] === 'PreCompact' || e['source'] === 'compact'
    expect(u.events.filter(isPreOrStart)).toHaveLength(2)
    deliver(w, (_l, e) => compacted || !isPreOrStart(e))
    await drainStaging(w)
    w.sessionId = u.session
    const note = await mcpNote(w, 'the login form posts to /session', { kind: 'finding' })
    const reply = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query: 'login form' } }))
    const next = freshStart(w, 'main')
    const named = new Map([[String(plan['node_id']), 'the-plan'], [String(note['node_id']), 'the-note'], [next.session, 'the-next-session']])
    const plain = (text: string): string => [...named].reduce((t, [id, name]) => t.replaceAll(id, name), text).replace(/less than a minute old|\d+ (?:seconds?|minutes?) old/g, 'just written')
    return {
      place: Object.fromEntries(Object.entries(placeOf(w, u.session)).map(([k, v]) => [k, typeof v === 'string' ? v.replaceAll(w.repo!, '<repo>') : v])),
      stamp: [note['writer'], note['writer_src']],
      scope: reply['scope'],
      hits: (reply['results'] as Array<{ nodeId: string }>).map((h) => named.get(h.nodeId) ?? 'another entry'),
      packet: plain(next.packet),
      // The registrations the store holds of the session, but for their ids.
      agents: rawAll(w, 'SELECT agent_id, agent_type, worktree FROM session_registry WHERE session_id = ? ORDER BY agent_id', u.session),
    }
  }

  it('the session\'s place, a note\'s stamp, a search and the next fresh start\'s packet are the same', async () => {
    const [with_, without] = [await after(true), await after(false)]
    expect(with_).toEqual(without)
    expect(with_).toMatchObject({ place: { worktree: null, branch: 'main', cwd: '<repo>' }, stamp: ['main', 'self'], scope: { lane: 'main' } })
    expect(with_['hits']).toContain('the-plan')
    expect(with_['packet']).toContain('the-plan')
  }, LONG)
})
