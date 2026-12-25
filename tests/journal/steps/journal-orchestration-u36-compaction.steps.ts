/**
 * Unit u36-compaction-lane (D1881 to D1885): a subagent's compaction never
 * moves its session, and is not told it is the session.
 *
 * The sessions are recordings of Claude Code 2.1.358 (the fixtures' README):
 * each is replayed through the commands install writes, every event at its
 * own recorded directory and under the folder the client names for the
 * session's transcripts, in a real git repository. A worktree the client had
 * made is made with git before the replay, as no hook carries it. The notes
 * and the searches go through the real server under the session's own id.
 * Nothing here is a registration written by the test.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { drainStaging, hookJson, runHook } from '../capture-harness.js'
import { preCompact, recordedSession, recordedSessionWithout, replayRecordedSession, replayedCwd, type TakenOut } from '../standins.js'
import { mcpOver, parseTool, rawAll } from '../world.js'
import { mcpNote } from './journal-reorientation.steps.js'
import { RECOVERY_SNAPSHOT_SOURCE } from '../../../src/persistence/recovery-snapshot.js'
import { installClaudeHookScripts, SESSION_REMINDER_TEXT } from '../../../src/server/installer.js'
import { redirectHome } from '../../helpers/home.js'
import { openGitWorld, type OrchestrationWorld } from './journal-orchestration.steps.js'

const VERSION = '2.1.358'
const ROOT = '/probe/work'

type Ev = Record<string, unknown>
interface Compaction {
  events: Ev[]
  /** The recorded session, and its line that starts after the compaction. */
  session: string
  compactStart: number
  /** The subagent that was compacted, and its recorded directory. */
  agent?: string
  /** The registration the session's own start left. */
  atStart?: Record<string, unknown>
  plan?: { id: string; text: string }
  /** What the reminder script printed, by the recorded line of its start. */
  reminded?: Map<number, string>
  /** The recorded directory of a compaction, and the checkout it left the
   *  session in. */
  compactedAt?: string
  place?: { dir: string; name: string | null; branch: string }
}
/** The recovery notes of D1885's scenario: the notes unclaimed at the
 *  start, by lane, newest last, and the sessions started after them. */
interface LeftNotes { main: Array<{ id: number; session: string }>; worktree: { dir: string; id: number; session: string }; starts: Array<{ session: string; packet: string }> }
export type CompactionWorld = OrchestrationWorld & { u36?: Compaction; leftNotes?: LeftNotes }
type W = CompactionWorld

/** The three events of one compaction, in the client's order. */
const COMPACTION_EVENTS = ['PreCompact', 'SessionStart', 'PostCompact']
export const ofCompaction = (e: Ev): boolean =>
  COMPACTION_EVENTS.includes(String(e['hook_event_name'])) && (e['hook_event_name'] !== 'SessionStart' || e['source'] === 'compact')

/** The recordings the scenarios' tables name. */
const SUBAGENTS: Record<string, { file: string; type: string; cwd: RegExp }> = {
  'subagent working in a worktree of its own': { file: 'subagent-in-worktree-compacts.ndjson', type: 'general-purpose', cwd: /^\/probe\/work\/\.claude\/worktrees\/agent-[0-9a-f]+$/ },
  'subagent working in the main checkout': { file: 'subagent-in-main-compacts.ndjson', type: 'general-purpose', cwd: /^\/probe\/work$/ },
  'workflow subagent in a worktree of its own': { file: 'workflow-subagent-in-worktree-compacts.ndjson', type: 'workflow-subagent', cwd: /^\/probe\/work\/\.claude\/worktrees\/wf_[0-9a-f-]+$/ },
}

/** Claude Code below 2.1.323: a compaction's events name no subagent. */
export const UNNAMED: TakenOut[] = COMPACTION_EVENTS.flatMap((event) => ['agent_id', 'agent_type'].map((field) => ({ field: [field], of: { event } })))

/** The recordings of a compaction no event says is a subagent's. */
const COMPACTIONS: Record<string, { version: string; file: string; at: string; folder: string; without?: TakenOut[] }> = {
  'while its agent worked in the main checkout': { version: '2.1.332', file: 'sidecall-compact.ndjson', at: ROOT, folder: '-probe-work' },
  'after a command of its agent\'s changed directory into a worktree': { version: VERSION, file: 'cd-into-worktree-then-compact.ndjson', at: `${ROOT}/.claude/worktrees/feat`, folder: '-probe-work' },
  'after Claude Code moved the session into a worktree': { version: VERSION, file: 'enter-worktree-then-compact.ndjson', at: `${ROOT}/.claude/worktrees/feat`, folder: '-probe-work--claude-worktrees-feat' },
  'for a subagent in a worktree, which a client below 2.1.323 does not say': {
    version: VERSION, file: SUBAGENTS['subagent working in a worktree of its own']!.file, at: `${ROOT}/.claude/worktrees/agent-af53c663df796f46f`, folder: '-probe-work', without: UNNAMED,
  },
}

/** Each worktree the recording's events ran in, made with git in the
 *  world's repository before the replay (the client's own act). */
function makeWorktrees(w: W, events: readonly Ev[]): void {
  for (const dir of new Set(events.map((e) => String(e['cwd'])).filter((d) => d !== ROOT))) {
    const path = replayedCwd(w, dir, ROOT)
    mkdirSync(dirname(path), { recursive: true })
    execFileSync('git', ['worktree', 'add', '-q', '-b', `of-${path.split(/[\\/]/).pop()!}`, path], { cwd: w.repo!, stdio: 'ignore' })
  }
}

/** The recorded session's events, delivered as the client delivers them. */
export function deliver(w: W, lines: (line: number, e: Ev) => boolean): ReturnType<typeof replayRecordedSession> {
  return replayRecordedSession(w, w.u36!.events, { recordedCwd: { root: ROOT }, transcriptFolders: true, lines })
}

/** Where the store holds the session (its own registration, no agent's). */
export const placeOf = (w: W, session: string): Record<string, unknown> => {
  const rows = rawAll<Record<string, unknown>>(w, "SELECT worktree, branch, cwd, toplevel, common_dir FROM session_registry WHERE session_id = ? AND agent_id = ''", session)
  expect(rows, `the registration of ${session}`).toHaveLength(1)
  return rows[0]!
}

export async function openRecorded(w: W, events: Ev[]): Promise<Compaction> {
  await openGitWorld(w)
  const compactStart = events.findIndex((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === 'compact')
  expect(events[0], 'the session starts in the main checkout').toMatchObject({ hook_event_name: 'SessionStart', source: 'startup', cwd: ROOT })
  expect(compactStart).toBeGreaterThan(0)
  w.u36 = { events, session: String(events[0]!['session_id']), compactStart }
  makeWorktrees(w, events)
  return w.u36
}

/** The reminder script install writes, written by it under the world's home. */
export function reminderScriptIn(home: string): string {
  const restore = redirectHome(home)
  try { installClaudeHookScripts(false) } finally { restore() }
  return join(home, '.claude', 'hooks', `tc-session-reminder${process.platform === 'win32' ? '.cmd' : ''}`)
}
/** What the script prints with the event on its stdin, as the client runs
 *  a hook. */
export function remind(script: string, stdin: string): string {
  const r = process.platform === 'win32'
    ? spawnSync(process.env['COMSPEC'] ?? 'cmd.exe', ['/d', '/c', script, '--client', 'claude-code'], { input: stdin, encoding: 'utf8', timeout: 30_000 })
    : spawnSync(script, ['--client', 'claude-code'], { input: stdin, encoding: 'utf8', timeout: 30_000 })
  expect(r.status, `${r.error?.message ?? ''}${r.stderr ?? ''}`).toBe(0)
  return r.stdout
}
/** Its words to compare by: each run of characters outside ASCII (the
 *  dashes) one mark, since cmd prints them in its own code page. */
export const plainly = (text: string): string => text.replace(/\r\n/g, '\n').trimEnd().replace(/[^\x20-\x7e\n]+/g, '~')

/** The sessions whose recovery notes a packet names, by the hook's own line. */
export const notesNamedIn = (packet: string): string[] =>
  [...packet.matchAll(/^\[Prior session snapshot #\d+ from session (\S+)\]\nRecovery queries: ./gm)].map((m) => m[1]!)

/** A new session started in a lane's checkout by the real hook: its id and
 *  the packet it is handed. */
export function freshStart(w: W, lane: 'main' | string): { session: string; packet: string } {
  const cwd = lane === 'main' ? w.repo! : lane
  const session = `cc-${randomBytes(6).toString('hex')}`
  const run = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', session_id: session, cwd })
  const packet = String((hookJson(run.stdout)!['hookSpecificOutput'] as Record<string, unknown>)['additionalContext'])
  return { session, packet }
}

export function subagentCompactionSteps(reg: Registry<W>): void {
  // ── D1881: a subagent's compaction is not its session's start ──
  reg.define(/^a session of the main checkout as Claude Code sent it, in which a (.+) was compacted$/, async (w: W, which: unknown) => {
    const rec = SUBAGENTS[String(which)]
    expect(rec, `the table's row "${String(which)}" names no recording`).toBeDefined()
    const u = await openRecorded(w, recordedSession(VERSION, rec!.file))
    // The recording is what the scenario says: one compaction, its three
    // events under the session's id with the subagent's id, kind and place.
    const three = u.events.filter(ofCompaction)
    expect(three.map((e) => e['hook_event_name'])).toEqual(COMPACTION_EVENTS)
    u.agent = String(three[0]!['agent_id'])
    expect(u.agent).toMatch(/^[0-9a-f]+$/)
    for (const e of three) expect(e).toMatchObject({ session_id: u.session, agent_id: u.agent, agent_type: rec!.type, cwd: expect.stringMatching(rec!.cwd) as unknown })
    expect(u.events.filter((e) => e['agent_id'] === undefined).every((e) => e['cwd'] === ROOT), 'the main agent never leaves the main checkout').toBe(true)
  })
  reg.define(/^the main lane's live chapter summary "(plan: wire the login form; next: write its tests)"$/, async (w: W, text$: unknown) => {
    const text = String(text$)
    // Written by the main checkout's session before the recorded one.
    const r = await mcpNote(w, text, { next_session: true })
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    w.u36!.plan = { id: String(r['node_id']), text }
  })
  reg.define(/^the hooks install writes receive every event of that session, and ingestion runs$/, async (w: W) => {
    const u = w.u36!
    deliver(w, (l) => l === 0)
    u.atStart = placeOf(w, u.session)
    expect(u.atStart).toMatchObject({ worktree: null, branch: 'main', cwd: w.repo! })
    const fired = deliver(w, (l) => l > 0)
    // The hooks were run for the compaction, each of its events.
    const ofIt = fired.filter((f) => ofCompaction(u.events[f.line]!))
    expect(ofIt.slice(0, 3).map((f) => f.hooks)).toEqual([['pre-compact'], ['session-start'], ['post-compact']])
    w.hookStdout = ofIt[1]!.stdout.join('')
    await drainStaging(w)
  })
  reg.define(/^the store holds the session registered in the main checkout, exactly as its start registered it$/, (w: W) => {
    expect(placeOf(w, w.u36!.session)).toEqual(w.u36!.atStart)
  })
  reg.define(/^a note the main agent then writes through the tools is stamped as the main checkout's$/, async (w: W) => {
    w.sessionId = w.u36!.session
    const r = await mcpNote(w, 'the login form posts to /session', { kind: 'finding' })
    expect(r).toMatchObject({ writer: 'main', writer_src: 'self' })
    const m = JSON.parse(rawAll<{ m: string }>(w, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', String(r['node_id']))[0]!.m) as Record<string, unknown>
    expect([m['_writer'], m['_worktree'] ?? null, m['_branch']]).toEqual(['main', null, 'main'])
  })
  reg.define(/^the main agent's search for "([^"]+)" reads the main lane and finds that chapter summary$/, async (w: W, q: unknown) => {
    await mcpOver(w, { ccSessionId: w.u36!.session, projectDir: w.repo! })
    const reply = parseTool(await w.client!.callTool({ name: 'treecontext_query', arguments: { query: String(q) } }))
    expect(reply['scope'], JSON.stringify(reply).slice(0, 800)).toMatchObject({ lane: 'main' })
    expect((reply['results'] as Array<{ nodeId: string }>).map((h) => h.nodeId)).toContain(w.u36!.plan!.id)
  })

  reg.define(/^the session-start hook receives the start that follows the subagent's compaction$/, (w: W) => {
    const u = w.u36!
    deliver(w, (l) => l < u.compactStart)
    const [start] = deliver(w, (l) => l === u.compactStart)
    expect(start!.hooks).toEqual(['session-start'])
    w.hookStdout = start!.stdout.join('')
  })
  reg.define(/^the subagent is told (nothing|one line: it need not run the orientation routine, and goes on from its summary)$/, (w: W, told: unknown) => {
    const said = hookJson(w.hookStdout!)
    if (told === 'nothing') { expect(said).toBeNull(); return }
    // One line, to the subagent alone: nothing shown to the developer.
    expect(Object.keys(said!)).toEqual(['hookSpecificOutput'])
    const out = said!['hookSpecificOutput'] as { hookEventName: string; additionalContext: string }
    expect(out.hookEventName).toBe('SessionStart')
    expect(out.additionalContext.split('\n')).toHaveLength(1)
    expect(out.additionalContext).toMatch(/^treecontext: you are a workflow subagent /)
    expect(out.additionalContext).toContain('You need not run the Session Start routine')
    expect(out.additionalContext).toMatch(/go on from the summary above\.$/)
    expect(out.additionalContext, 'nothing of the session\'s packet').not.toContain(w.u36!.plan!.text)
  })

  // ── D1882: the reminder script ──
  reg.define(/^the reminder script install writes receives each start of that session$/, (w: W) => {
    const u = w.u36!
    const script = reminderScriptIn(w.home!)
    u.reminded = new Map()
    u.events.forEach((e, line) => {
      if (e['hook_event_name'] === 'SessionStart') u.reminded!.set(line, remind(script, JSON.stringify(e)))
    })
    expect([...u.reminded.keys()]).toEqual([0, u.compactStart])
  })
  reg.define(/^it says the orientation routine at the session's own start$/, (w: W) => {
    expect(w.u36!.reminded!.get(0)!, 'the whole reminder').toBeTruthy()
    expect(plainly(w.u36!.reminded!.get(0)!)).toBe(plainly(SESSION_REMINDER_TEXT))
  })
  reg.define(/^it says nothing at the start that follows the subagent's compaction$/, (w: W) => {
    expect(w.u36!.reminded!.get(w.u36!.compactStart)).toBe('')
  })

  // ── D1883: no recovery note of a subagent's compaction ──
  reg.define(/^a new session then starts in the main checkout, and ingestion runs again$/, async (w: W) => {
    w.packet = freshStart(w, 'main').packet
    await drainStaging(w)
  })
  reg.define(/^the store holds no recovery note, and no recovery row$/, (w: W) => {
    expect(rawAll(w, 'SELECT session_id, claimed_by FROM snapshots')).toEqual([])
    expect(rawAll(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.source') = ?", RECOVERY_SNAPSHOT_SOURCE)).toEqual([])
  })
  reg.define(/^the new session's packet names no earlier session's recovery note$/, (w: W) => {
    expect(notesNamedIn(w.packet!)).toEqual([])
    // The control: the session's own compaction leaves one, and the next
    // fresh start's packet names it.
    runHook(w, 'pre-compact', { hook_event_name: 'PreCompact', trigger: 'auto', session_id: w.u36!.session, cwd: w.repo! })
    expect(notesNamedIn(freshStart(w, 'main').packet)).toEqual([w.u36!.session])
  })

  // ── D1884: a compaction no event says is a subagent's ──
  reg.define(/^a session of the main checkout as Claude Code sent it, compacted (.+)$/, async (w: W, when: unknown) => {
    const rec = COMPACTIONS[String(when)]
    expect(rec, `the table's row "${String(when)}" names no recording`).toBeDefined()
    const events = rec!.without === undefined ? recordedSession(rec!.version, rec!.file) : recordedSessionWithout(rec!.version, rec!.file, rec!.without).events
    const u = await openRecorded(w, events)
    // The recording is what the scenario says: no event of the compaction
    // names a subagent, its directory is the one the row says, and the
    // client's own word for where the session is stands in the folder of its
    // transcript.
    const three = u.events.filter(ofCompaction).slice(0, 3)
    expect(three.map((e) => e['hook_event_name'])).toEqual(COMPACTION_EVENTS)
    for (const e of three) {
      expect(e).toMatchObject({ session_id: u.session, cwd: rec!.at })
      expect(Object.keys(e).filter((k) => k.startsWith('agent_'))).toEqual([])
      expect(String(e['transcript_path']).split('/').at(-2)).toBe(rec!.folder)
    }
    u.compactedAt = rec!.at
  })
  /** The checkout a row's place names: its directory, its worktree's name,
   *  its branch. */
  const checkoutOf = (w: W, place: unknown): { dir: string; name: string | null; branch: string } => {
    if (place === 'the main checkout') return { dir: w.repo!, name: null, branch: 'main' }
    const dir = replayedCwd(w, w.u36!.compactedAt!, ROOT)
    expect(dir, 'the compaction ran in a worktree').not.toBe(w.repo!)
    return { dir, name: 'feat', branch: 'of-feat' }
  }
  reg.define(/^the store holds the session registered in (the main checkout|the worktree)$/, (w: W, place: unknown) => {
    const u = w.u36!
    u.place = checkoutOf(w, place)
    expect(placeOf(w, u.session)).toMatchObject({ worktree: u.place.name, branch: u.place.branch, cwd: u.place.dir, toplevel: u.place.dir })
  })
  reg.define(/^the packet handed over after the compaction says it runs in (the main checkout|the worktree)$/, (w: W, place: unknown) => {
    const at = checkoutOf(w, place)
    const packet = String((hookJson(w.hookStdout!)!['hookSpecificOutput'] as Record<string, unknown>)['additionalContext'])
    expect(packet.split('\n')[0]).toBe(at.name === null
      ? 'This session runs in the main checkout on the branch "main"; it re-orients on the main lane\'s own thread.'
      : `This session runs in the worktree "${at.name}" on the branch "${at.branch}"; it re-orients on that worktree's own thread.`)
  })
  reg.define(/^a note the main agent then writes through the tools is stamped as that checkout's$/, async (w: W) => {
    const u = w.u36!
    w.sessionId = u.session
    const r = await mcpNote(w, 'the login form posts to /session', { kind: 'finding' })
    const m = JSON.parse(rawAll<{ m: string }>(w, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', String(r['node_id']))[0]!.m) as Record<string, unknown>
    expect([m['_writer'], m['_writer_src'], m['_worktree'] ?? null, m['_branch']]).toEqual([u.place!.name === null ? 'main' : `worktree:${u.place!.name}`, 'self', u.place!.name, u.place!.branch])
  })

  // ── D1885: a claim settles the lane's older notes ──
  /** A running session of a checkout, compacted: the note it left. */
  const compacted = (w: W, session: string, dir: string): { id: number; session: string } => {
    w.sessionId = session
    preCompact(w, dir)
    const rows = rawAll<{ id: number; claimed_by: string | null }>(w, 'SELECT id, claimed_by FROM snapshots WHERE session_id = ?', session)
    expect(rows, `the note of ${session}`).toEqual([{ id: expect.any(Number) as unknown as number, claimed_by: null }])
    return { id: rows[0]!.id, session }
  }
  reg.define(/^three sessions in the main checkout that each compacted, leaving three recovery notes unclaimed$/, async (w: W) => {
    await openGitWorld(w)
    // All three run before the first compacts: none starts on another's note.
    const sessions = [freshStart(w, 'main'), freshStart(w, 'main'), freshStart(w, 'main')].map((s) => s.session)
    w.sessionId = sessions[0]!
    await mcpNote(w, 'the current active plan and next steps: wire the login form', { kind: 'finding' })
    w.leftNotes = { main: sessions.map((s) => compacted(w, s, w.repo!)), worktree: { dir: '', id: 0, session: '' }, starts: [] }
  })
  reg.define(/^a session in the worktree "(subproject)" that compacted after them, leaving its own unclaimed$/, (w: W, name: unknown) => {
    const dir = join(w.repo!, '..', String(name))
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'sub', dir], { cwd: w.repo!, stdio: 'ignore' })
    const start = freshStart(w, dir)
    expect(notesNamedIn(start.packet), 'the main checkout\'s notes are not its lane\'s').toEqual([])
    w.leftNotes!.worktree = { dir, ...compacted(w, start.session, dir) }
  })
  reg.define(/^three new sessions start in the main checkout, one after another, and ingestion runs after each$/, async (w: W) => {
    for (let i = 0; i < 3; i++) {
      w.leftNotes!.starts.push(freshStart(w, 'main'))
      await drainStaging(w)
    }
  })
  reg.define(/^the first is handed the newest of the main checkout's notes, and the other two are handed none$/, (w: W) => {
    const { main, starts } = w.leftNotes!
    expect(starts.map((s) => notesNamedIn(s.packet))).toEqual([[main.at(-1)!.session], [], []])
  })
  reg.define(/^the store holds one recovery row, the first session's, and all three notes, each claimed at that start$/, (w: W) => {
    const { main, starts, worktree } = w.leftNotes!
    expect(rawAll(w, "SELECT session_key, json_extract(metadata_json, '$.original_session_id') AS of FROM nodes WHERE json_extract(metadata_json, '$.source') = ?", RECOVERY_SNAPSHOT_SOURCE))
      .toEqual([{ session_key: starts[0]!.session, of: main.at(-1)!.session }])
    const rows = rawAll<{ id: number; claimed_by: string | null; claimed_at: number | null }>(w, 'SELECT id, claimed_by, claimed_at FROM snapshots ORDER BY id')
    expect(rows.filter((r) => r.id !== worktree.id).map((r) => [r.id, r.claimed_by])).toEqual(main.map((n) => [n.id, starts[0]!.session]))
    expect(new Set(rows.filter((r) => r.id !== worktree.id).map((r) => r.claimed_at)).size, 'one claim').toBe(1)
    expect(rows.find((r) => r.id === worktree.id)).toMatchObject({ claimed_by: null, claimed_at: null })
  })
  reg.define(/^a session then starting in the worktree "(?:subproject)" is handed the worktree's note$/, (w: W) => {
    const { worktree } = w.leftNotes!
    expect(notesNamedIn(freshStart(w, worktree.dir).packet)).toEqual([worktree.session])
  })
}
