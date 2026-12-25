/**
 * Unit u36-compaction-lane: what the scenarios tagged @D1881 to @D1884
 * (features/journal-orchestration.feature) do not reach.
 *
 * Every event is a recorded one (Claude Code 2.1.358, the fixtures' README),
 * run through the commands install writes, or replayed from the held events'
 * ledger as the drain replays it, in a real git repository.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { drainStaging, hookJson, runHook } from '../journal/capture-harness.js'
import { clientFolderName, recordedSession, recordedSessionWithout, replayRecordedSession, RECORDED_HOOK_EVENTS, RECORDED_CODEX_EVENTS } from '../journal/standins.js'
import { parseTool, rawAll } from '../journal/world.js'
import { mcpNote } from '../journal/steps/journal-reorientation.steps.js'
import { openGitWorld } from '../journal/steps/journal-orchestration.steps.js'
import { deliver, freshStart, openRecorded, placeOf, plainly, remind, reminderScriptIn, UNNAMED, type CompactionWorld } from '../journal/steps/journal-orchestration-u36-compaction.steps.js'
import { sessionReminderContent, SESSION_REMINDER_TEXT } from '../../src/server/installer.js'
import { mintTicket, TICKET_ENV } from '../../src/ticket.js'
import { readSessionBeacon } from '../../src/session-beacon.js'
import { clientKeepsSessionIn, gitSelfOf } from '../../src/hooks/git-self.js'
import { registerSelf } from '../../src/persistence/session-registry.js'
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
  for (const file of [IN_WORKTREE, OF_WORKFLOW, 'subagent-in-main-compacts.ndjson', 'enter-worktree-then-compact.ndjson', 'cd-into-worktree-then-compact.ndjson', 'worktree-removed-then-compact.ndjson']) {
    const three = recordedSession('2.1.358', file).filter((e) => ['PreCompact', 'PostCompact'].includes(String(e['hook_event_name'])) || e['source'] === 'compact')
    expect(three.map((e) => e['hook_event_name']), file).toEqual(['PreCompact', 'SessionStart', 'PostCompact'])
    const ids = new Set(three.map((e) => e['agent_id']))
    expect(ids.size, file).toBe(1)
    expect(ids.has(undefined), file).toBe(!file.includes('subagent'))
  }
})

it('a session started with --agent leaves its own recovery note: an agent type names no subagent (D1883)', async () => {
  const { w, session } = await running(IN_WORKTREE)
  const own = { ...w.u36!.events.find((e) => e['hook_event_name'] === 'PreCompact')!, cwd: w.repo!, agent_type: 'reviewer' } as Record<string, unknown>
  const notes = (): unknown[] => rawAll(w, 'SELECT session_id FROM snapshots')
  runHook(w, 'pre-compact', own)
  expect(notes(), 'with the subagent\'s id').toEqual([])
  delete own['agent_id']
  runHook(w, 'pre-compact', own)
  expect(notes()).toEqual([{ session_id: session }])
}, LONG)

describe('the reminder script and the event on its stdin (D1882)', () => {
  /** Every SessionStart the recordings hold, of Claude Code and of Codex CLI. */
  const starts = ((): Array<{ from: string; event: Record<string, unknown> }> => [['claude-code', RECORDED_HOOK_EVENTS], ['codex', RECORDED_CODEX_EVENTS]].flatMap(([client, root]) =>
    readdirSync(root!).filter((v) => /^\d/.test(v)).flatMap((version) => readdirSync(join(root!, version)).filter((f) => f.endsWith('.ndjson')).flatMap((file) =>
      readFileSync(join(root!, version, file), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((e) => e['hook_event_name'] === 'SessionStart').map((event) => ({ from: `${client!} ${version}/${file}`, event }))))))()
  const isSubagents = (e: Record<string, unknown>): boolean => e['agent_id'] !== undefined
  /** The event as text: as the client writes it (one line, a newline at its
   *  end), the same with no newline, and with a space after each colon, on
   *  one line and on lines of their own. */
  const spellings = (e: Record<string, unknown>): string[] => [
    `${JSON.stringify(e)}\n`, JSON.stringify(e), `{${Object.entries(e).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')}}`, `${JSON.stringify(e, null, 2)}\n`,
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

describe('a compaction in another checkout than the one registered (D1884)', () => {
  /** A session started at home whose registration an earlier build's
   *  compaction left in the worktree: the row that build wrote. */
  async function misplaced(): Promise<{ w: CompactionWorld; session: string; worktree: string; start: Record<string, unknown> }> {
    const w = world()
    const u = await openRecorded(w, recordedSessionWithout('2.1.358', IN_WORKTREE, UNNAMED).events)
    deliver(w, (l) => l === 0)
    const worktree = realpathSync(join(w.repo!, '.claude', 'worktrees', readdirSync(join(w.repo!, '.claude', 'worktrees'))[0]!))
    const raw = new DatabaseSync(w.dbPath!)
    try { registerSelf(raw, u.session, gitSelfOf(worktree), Date.now() / 1000) } finally { raw.close() }
    expect(placeOf(w, u.session)).toMatchObject({ cwd: worktree, branch: expect.stringMatching(/^of-agent-/) as unknown })
    return { w, session: u.session, worktree, start: u.events[u.compactStart]! }
  }
  const folder = (w: CompactionWorld, dir: string, session: string): string => join(w.home!, '.claude', 'projects', clientFolderName(dir), `${session}.jsonl`)
  const says = (stdout: string): string => context(stdout).split('\n')[0]!
  const AT_HOME = 'This session runs in the main checkout on the branch "main"; it re-orients on the main lane\'s own thread.'

  it('at home, puts right a session that was registered elsewhere, and its packet says so', async () => {
    const { w, session, start } = await misplaced()
    const run = runHook(w, 'session-start', { ...start, cwd: w.repo!, transcript_path: folder(w, w.repo!, session) })
    expect(placeOf(w, session)).toMatchObject({ worktree: null, branch: 'main', cwd: w.repo!, toplevel: w.repo! })
    expect(says(run.stdout)).toBe(AT_HOME)
  }, LONG)

  it('in a directory below home, where the client started the session at the top, puts it right as well', async () => {
    const { w, session, start } = await misplaced()
    mkdirSync(join(w.repo!, 'src', 'deep'), { recursive: true })
    runHook(w, 'session-start', { ...start, cwd: join(w.repo!, 'src', 'deep'), transcript_path: folder(w, w.repo!, session) })
    expect(placeOf(w, session)).toMatchObject({ worktree: null, branch: 'main', toplevel: w.repo! })
  }, LONG)

  it('with a transcript that names neither checkout, or none, leaves the registration as it is', async () => {
    const { w, session, start } = await misplaced()
    const before = registered(w, session)
    const bare = { ...start, cwd: w.repo! } as Record<string, unknown>
    delete bare['transcript_path']
    for (const event of [bare, { ...bare, transcript_path: null }, { ...bare, transcript_path: 'x.jsonl' }, { ...bare, transcript_path: folder(w, `${w.repo!}-other`, session) }]) {
      const run = runHook(w, 'session-start', event)
      expect(registered(w, session), String(event['transcript_path'])).toEqual(before)
      expect(says(run.stdout)).toMatch(/^This session runs in the worktree "agent-/)
    }
  }, LONG)

  it('in the registered checkout, reads the branch anew whatever the transcript says', async () => {
    const { w, session, worktree, start } = await misplaced()
    const below = join(worktree, 'src')
    mkdirSync(below)
    // At its top, then in a directory below it: one checkout, not one directory.
    for (const [branch, cwd] of [['renamed', worktree], ['renamed-again', below]] as const) {
      execFileSync('git', ['checkout', '-q', '-b', branch], { cwd: worktree, stdio: 'ignore' })
      const run = runHook(w, 'session-start', { ...start, cwd, transcript_path: folder(w, w.repo!, session) })
      expect(placeOf(w, session)).toMatchObject({ branch, cwd, toplevel: worktree })
      expect(says(run.stdout)).toContain(`on the branch "${branch}"`)
    }
  }, LONG)

  it.each([
    ['', false],
    [', though a directory with build output is left in its place', true],
  ])('of a session whose worktree was removed, registers it where Claude Code went on%s', async (_of, leftover) => {
    const w = world()
    await openGitWorld(w)
    const plan = await mcpNote(w, 'plan: wire the login form; next: write its tests', { next_session: true })
    const events = recordedSession('2.1.358', 'worktree-removed-then-compact.ndjson')
    const compactStart = events.findIndex((e) => e['source'] === 'compact')
    // What the recording holds: started in the worktree, compacted in the
    // main checkout, its transcript left in the worktree's folder.
    expect(events[0]).toMatchObject({ source: 'startup', cwd: '/probe/work/.claude/worktrees/feat' })
    expect(events[compactStart]).toMatchObject({ cwd: '/probe/work' })
    expect(new Set(events.map((e) => String(e['transcript_path']).split('/').at(-2)))).toEqual(new Set(['-probe-work--claude-worktrees-feat']))
    const session = String(events[0]!['session_id'])
    w.u36 = { events, session, compactStart }
    const worktree = join(w.repo!, '.claude', 'worktrees', 'feat')
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'of-feat', worktree], { cwd: w.repo!, stdio: 'ignore' })
    deliver(w, (l) => l === 0)
    expect(placeOf(w, session)).toMatchObject({ worktree: 'feat', cwd: worktree })
    // The act of the agent's first command.
    execFileSync('git', ['worktree', 'remove', '--force', worktree], { cwd: w.repo!, stdio: 'ignore' })
    if (leftover) mkdirSync(join(worktree, 'dist'), { recursive: true })
    const compacted = deliver(w, (l) => l > 0 && l <= compactStart).at(-1)!
    expect(placeOf(w, session)).toMatchObject({ worktree: null, branch: 'main', cwd: w.repo!, toplevel: w.repo! })
    expect(says(compacted.stdout.join(''))).toBe(AT_HOME)
    // The chapter it then writes is the main lane's, and replaces its plan.
    w.sessionId = session
    const chapter = await mcpNote(w, 'chapter: the branch is finished; next: release it', { next_session: true }, { supersedes: [String(plan['node_id'])] })
    expect(chapter).toMatchObject({ writer: 'main', writer_src: 'self' })
    const { packet } = freshStart(w, 'main')
    expect(packet).toContain('chapter: the branch is finished')
    expect(packet).not.toContain('plan: wire the login form')
  }, LONG)

  it('of a session registered outside git, whose place names no checkout that could be gone, leaves it there', async () => {
    const { w, session, start } = await misplaced()
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'tc-outside-git-')))
    w.defer!(() => rmSync(outside, { recursive: true, force: true }))
    const self = gitSelfOf(outside)
    expect(self, 'the directory lies in no repository').toMatchObject({ cwd: outside, toplevel: null })
    const raw = new DatabaseSync(w.dbPath!)
    try { registerSelf(raw, session, self, Date.now() / 1000) } finally { raw.close() }
    const before = registered(w, session)
    runHook(w, 'session-start', { ...start, cwd: w.repo!, transcript_path: folder(w, outside, session) })
    expect(registered(w, session)).toEqual(before)
    expect(placeOf(w, session)).toMatchObject({ cwd: outside, toplevel: null })
  }, LONG)

  it('of a session with no registration, registers it where the event is; a start that is no compaction registers wherever it is', async () => {
    const { w, session, worktree, start } = await misplaced()
    const unknown = `never-registered-${randomBytes(4).toString('hex')}`
    runHook(w, 'session-start', { ...start, session_id: unknown, cwd: worktree, transcript_path: folder(w, w.repo!, unknown) })
    expect(placeOf(w, unknown)).toMatchObject({ cwd: worktree, toplevel: worktree })
    runHook(w, 'session-start', { ...start, source: 'resume', cwd: w.repo!, transcript_path: folder(w, worktree, session) })
    expect(placeOf(w, session)).toMatchObject({ cwd: w.repo!, worktree: null })
  }, LONG)

  it('held beside the store, follows the same rule at its replay', async () => {
    const { w, session, worktree, start } = await misplaced()
    const before = registered(w, session)
    const held = async (transcript: string): Promise<void> =>
      replayHeld(w, { ...start, cwd: w.repo!, transcript_path: transcript }, 'whole', { source: 'compact', predecessor: null, self: gitSelfOf(w.repo!) })
    await held(folder(w, worktree, session))
    expect(registered(w, session)).toEqual(before)
    await held(folder(w, w.repo!, session))
    expect(placeOf(w, session)).toMatchObject({ worktree: null, branch: 'main', cwd: w.repo! })
  }, LONG)

  it('of Codex CLI, registers the session where its event is: the directory in it is the session\'s own, and its transcript\'s folder a date', async () => {
    const w = world()
    await openGitWorld(w, { mainStart: false })
    const recorded = recordedSession('0.167.0', 'interactive.ndjson', 'codex')
    const start = recorded[0]!
    const compacted = recorded.find((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'compact')!
    const session = String(start['session_id'])
    expect(start).toMatchObject({ hook_event_name: 'SessionStart', source: 'startup' })
    expect(compacted['session_id']).toBe(session)
    expect(String(compacted['transcript_path'])).toMatch(/\/sessions\/2026\/11\/09\/rollout-[^/]+$/)
    const worktree = join(w.repo!, '..', 'feature')
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'of-feature', worktree], { cwd: w.repo!, stdio: 'ignore' })
    const at = realpathSync.native(worktree)
    expect(replayRecordedSession(w, [start], { cwd: w.repo! })[0]!.hooks).toEqual(['session-start'])
    expect(placeOf(w, session)).toMatchObject({ worktree: null, cwd: w.repo! })
    const [run] = replayRecordedSession(w, [compacted], { cwd: at })
    expect(placeOf(w, session)).toMatchObject({ worktree: 'feature', branch: 'of-feature', cwd: at, toplevel: at })
    expect(says(run!.stdout.join(''))).toContain('in the worktree "feature"')
  }, LONG)

  describe('the folder the client names for a session, read against a checkout', () => {
    const at = (cwd: string, top: string | null, of: string): boolean => clientKeepsSessionIn({ cwd, toplevel: top }, `/h/.claude/projects/${clientFolderName(of)}/s.jsonl`)
    it('matches a directory from the event\'s own up to the checkout\'s top, and none beside or above it', () => {
      expect(at('/p/work', '/p/work', '/p/work')).toBe(true)
      expect(at('/p/work/src/a', '/p/work', '/p/work/src')).toBe(true)
      expect(at('/p/work/src/a', '/p/work', '/p/work')).toBe(true)
      expect(at('/p/work/src', '/p/work', '/p/work/docs')).toBe(false)
      expect(at('/p/work', '/p/work', '/p')).toBe(false)
      expect(at('/p/work/.claude/worktrees/feat', '/p/work/.claude/worktrees/feat', '/p/work')).toBe(false)
      expect(at('/p/work', '/p/work', '/p/work/.claude/worktrees/feat')).toBe(false)
      expect(at('/p/work-2', '/p/work-2', '/p/work')).toBe(false)
    })
    it('is the name the client itself wrote for a directory with a letter outside ASCII, an underscore, a dot and a space', () => {
      // Read from the client's own transcripts' folder (2.1.358), not made by
      // the rule under test: each such character is one dash.
      const [dir, written] = ['/work/Fr\u00fch_2.x \u00e9\u65e5\u672c', '-work-Fr-h-2-x----']
      const kept = (folder: string): boolean => clientKeepsSessionIn({ cwd: dir, toplevel: dir }, `/h/.claude/projects/${folder}/s.jsonl`)
      expect(kept(written)).toBe(true)
      for (const other of ['-work-Fr-h_2-x----', '-work-Fr\u00fch-2-x-\u00e9\u65e5\u672c', '-work-Fr-h-2-x-']) expect(kept(other), other).toBe(false)
      expect(clientFolderName(dir), 'the stand-in names it as the client does').toBe(written)
    })
    it('outside git, matches the event\'s own directory alone', () => {
      expect(at('/p/notes', null, '/p/notes')).toBe(true)
      expect(at('/p/notes', null, '/p')).toBe(false)
    })
    it('reads a path written with either separator', () => {
      expect(clientKeepsSessionIn({ cwd: '/p/work', toplevel: '/p/work' }, 'C:\\u\\.claude\\projects\\-p-work\\s.jsonl')).toBe(true)
    })
    it.skipIf(process.platform === 'win32')('through a link to the checkout: git names the real directory, the client either', () => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-link-')))
      defers.push(() => rmSync(dir, { recursive: true, force: true }))
      mkdirSync(join(dir, 'real', 'src'), { recursive: true })
      symlinkSync(join(dir, 'real'), join(dir, 'link'))
      for (const cwd of [join(dir, 'link'), join(dir, 'link', 'src')]) {
        expect(at(cwd, join(dir, 'real'), join(dir, 'link')), cwd).toBe(true)
        expect(at(cwd, join(dir, 'real'), join(dir, 'real')), cwd).toBe(true)
        expect(at(cwd, join(dir, 'real'), dir), cwd).toBe(false)
      }
    })
  })
})
