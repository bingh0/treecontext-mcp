/**
 * journal-workflow-continuity: the scenarios of the beta.5 workflow cut
 * bound so far. The rest of the feature is held open in
 * tests/journal/wip-register.ts until the units that build it.
 *
 * Bound here (unit 0c, D519, D607): install wires the client's session-end
 * event and its failure event, and doctor names both on an install from
 * before them. Which events those are is read from the recordings
 * (tests/fixtures/claude-code-hooks/2.1.327), never named by this file: the
 * session-end event is the one a session typed at the terminal fired last,
 * carrying the reason the developer ended it with; the failure event is the
 * one a workflow's subagent the client refused fired in place of a stop,
 * carrying the client's error. Install is the real CLI under a redirected
 * HOME (install-harness.ts); Claude Code firing an event is the replay of
 * its recorded payload through the commands install wrote
 * (`replayRecordedSession`, standins.ts), and what the hook kept is read
 * from the store with SQLite.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { TS_ROOT } from '../proc.js'
import { type InstallWorld, openInstallWorld, tcCli, type CliRun } from '../install-harness.js'
import { type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, hookDispatchOf, hookArgsOf } from '../standins.js'
import { readEventList, type EventList } from '../event-list.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'

export interface WorkflowContinuityWorld extends InstallWorld, CaptureWorld {
  /** The release a Given names, and the settings and list a When read. */
  wcSettings?: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string; timeout?: number }> }>>
  wcList?: EventList
  wcDoctor?: CliRun
}

// ── The two events, as the client sent them ───────────────────────────

const V = '2.1.327'
/** A session typed at the terminal: it ends with the event the client fires
 *  at a session's end, carrying the reason the developer ended it with. */
const TERMINAL = recordedSession(V, 'terminal-clear-stop-restart.ndjson')
/** A workflow one of whose subagents the client refused before its first
 *  turn: that subagent's start is followed by the client's failure event
 *  for it, carrying the error, and by no stop. */
const ENDINGS = recordedSession(V, 'workflow-subagent-endings.ndjson')

/** The session-end event: the last event of the terminal session, which
 *  carries the reason the session ended with. */
function sessionEndLine(): { line: number; event: string; payload: Record<string, unknown> } {
  const line = TERMINAL.length - 1
  const payload = TERMINAL[line]!
  expect(typeof payload['reason'], 'the terminal session\'s last event carries no reason').toBe('string')
  expect(payload['reason']).toBe('prompt_input_exit')
  return { line, event: String(payload['hook_event_name']), payload }
}

/** The failure event: the event naming a subagent and the client's error,
 *  for a subagent the client started and that sent no stop. */
function failureLine(): { line: number; event: string; payload: Record<string, unknown> } {
  const line = ENDINGS.findIndex((e) => typeof e['error'] === 'string' && typeof e['agent_id'] === 'string' && e['tool_name'] === undefined)
  expect(line, 'no recorded event names a subagent and an error').toBeGreaterThanOrEqual(0)
  const payload = ENDINGS[line]!
  const id = payload['agent_id']
  const event = String(payload['hook_event_name'])
  const others = ENDINGS.filter((e) => e['agent_id'] === id && e !== payload).map((e) => String(e['hook_event_name']))
  // started by the client, and ended by this event alone: no stop for it
  expect(others).toContain('SubagentStart')
  expect(others.filter((e) => e !== 'SubagentStart')).toEqual([])
  expect(ENDINGS.filter((e) => String(e['hook_event_name']) === event).every((e) => typeof e['error'] === 'string')).toBe(true)
  return { line, event, payload }
}

// ── Reading what install wrote ─────────────────────────────────────────

const settingsOf = (w: InstallWorld): NonNullable<WorkflowContinuityWorld['wcSettings']> =>
  ((JSON.parse(readFileSync(join(w.ihome!, '.claude', 'settings.json'), 'utf8')) as { hooks?: unknown }).hooks ?? {}) as NonNullable<WorkflowContinuityWorld['wcSettings']>

/** The commands under an event of the settings Claude Code reads that run a
 *  hook script install keeps in `~/.claude/hooks`. */
const ownCommandsUnder = (settings: NonNullable<WorkflowContinuityWorld['wcSettings']>, event: string, home: string): Array<{ command: string; timeout?: number }> =>
  (settings[event] ?? []).flatMap((m) => m.hooks).filter((h) => h.command.includes(join(home, '.claude', 'hooks')))

/** The release this build is cut for: the package's version, or the one
 *  after it while the version is bumped only at the release. */
function isThisRelease(release: string): boolean {
  const pkg = (JSON.parse(readFileSync(join(TS_ROOT, 'package.json'), 'utf8')) as { version: string }).version
  if (pkg === release) return true
  const beta = (v: string): [string, number] | null => { const m = /^(.*-beta\.)(\d+)$/.exec(v); return m ? [m[1]!, Number(m[2])] : null }
  const a = beta(pkg)
  const b = beta(release)
  return a !== null && b !== null && a[0] === b[0] && b[1] === a[1] + 1
}

/** Claude Code firing a recorded event at this world's install: the replay
 *  runs the commands of the block install writes, so the installed ones are
 *  first held equal to them, script and arguments. Returns the store the
 *  hook wrote. */
function fireAtInstall(w: WorkflowContinuityWorld, events: Array<Record<string, unknown>>, line: number, event: string): { dbPath: string; stdout: string[]; hooks: string[] } {
  const installed = ownCommandsUnder(settingsOf(w), event, w.ihome!).map((h) => [hookDispatchOf(h.command), hookArgsOf(h.command)])
  const block = (claudeHooksBlock()[event] ?? []).flatMap((m) => m.hooks).map((h) => [hookDispatchOf(h.command), hookArgsOf(h.command)])
  expect(installed, `what install wrote under ${event} is not the block the replay runs`).toEqual(block)
  if (w.proj === undefined) {
    // The project the client runs in, inside the install's home: a store
    // resolved for it lands in that home's stores directory.
    w.home = w.ihome!
    w.proj = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-wc-proj-')))
    w.defer(() => rmSync(w.proj!, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    mkdirSync(join(w.proj, '.git'))
  }
  const [r] = replayRecordedSession(w, events, { lines: (l) => l === line })
  expect(r!.event).toBe(event)
  const stores = existsSync(storesDirIn(w.ihome!)) ? readdirSync(storesDirIn(w.ihome!)).map((d) => join(storesDirIn(w.ihome!), d, 'treecontext.db')).filter(existsSync) : []
  expect(stores, 'no store was written in the install\'s home').toHaveLength(1)
  return { dbPath: stores[0]!, stdout: r!.stdout, hooks: r!.hooks }
}

const stagedRows = (dbPath: string, sessionId: string): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try { return db.prepare('SELECT * FROM staging WHERE session_id = ? ORDER BY id').all(sessionId) as Array<Record<string, unknown>> } finally { db.close() }
}

/** The event is wired: Claude Code's settings hold install's command for
 *  it, the command's script is in place, the list says wired, and the
 *  client's own payload fired through it is kept in the store as sent. */
function expectWired(w: WorkflowContinuityWorld, which: { line: number; event: string; payload: Record<string, unknown> }, events: Array<Record<string, unknown>>): Record<string, unknown> {
  const ours = ownCommandsUnder(w.wcSettings!, which.event, w.ihome!)
  expect(ours, `install wrote no command of its own under ${which.event}`).toHaveLength(1)
  const script = /"([^"]+)"/.exec(ours[0]!.command)?.[1] ?? ''
  expect(existsSync(script), `${which.event}'s command runs ${script}, which install did not write`).toBe(true)
  const listed = w.wcList!.events.find((e) => e.event === which.event)
  expect(listed, `${which.event} is not on the client's list`).toBeDefined()
  expect(listed!.disposition).toBe('wired')
  expect(listed!.lost).toBeUndefined()
  const fired = fireAtInstall(w, events, which.line, which.event)
  expect(fired.hooks, `${which.event} reached no hook`).toHaveLength(1)
  // A capture hook prints nothing to the client and exits 0 (the replay
  // throws on any other exit).
  expect(fired.stdout).toEqual([''])
  const rows = stagedRows(fired.dbPath, String(which.payload['session_id']))
  expect(rows, `${which.event} left no row in the store`).toHaveLength(1)
  const kept = JSON.parse(String(rows[0]!['content'])) as Record<string, unknown>
  // The client's payload as it sent it: only the world's cwd and transcript
  // path put in by the replay.
  for (const [k, v] of Object.entries(which.payload)) if (k !== 'cwd' && k !== 'transcript_path') expect(kept[k], k).toEqual(v)
  return rows[0]!
}

export const workflowContinuityDefiner = (reg: Registry<WorkflowContinuityWorld>): void => {
  reg.define(/^a fresh install of (\S+)$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    expect(isThisRelease(String(release)), `this build is not cut for ${release}`).toBe(true)
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
  })

  reg.define(/^the hooks install wires are compared with the client's list of hook events$/, (w: WorkflowContinuityWorld) => {
    w.wcSettings = settingsOf(w)
    w.wcList = readEventList()
    expect(w.wcList.version).toBe(V)
  })

  reg.define(/^the client's session-end event is wired$/, (w: WorkflowContinuityWorld) => {
    const end = sessionEndLine()
    const row = expectWired(w, end, TERMINAL)
    expect(row['agent_id']).toBeNull()
    expect((JSON.parse(String(row['content'])) as Record<string, unknown>)['reason']).toBe(end.payload['reason'])
    // Claude Code runs SessionEnd hooks within a shared 1.5 s unless an
    // entry asks for longer; the hook's write may wait longer on a busy store.
    expect(ownCommandsUnder(w.wcSettings!, end.event, w.ihome!)[0]!.timeout ?? 0).toBeGreaterThan(1.5)
  })

  reg.define(/^the client's failure event is wired$/, (w: WorkflowContinuityWorld) => {
    const failure = failureLine()
    const row = expectWired(w, failure, ENDINGS)
    // kept under the subagent it names, with the client's error
    expect(row['agent_id']).toBe(failure.payload['agent_id'])
    expect(row['agent_type']).toBe(failure.payload['agent_type'])
    expect((JSON.parse(String(row['content'])) as Record<string, unknown>)['error']).toBe(failure.payload['error'])
  })

  reg.define(/^an installation made before (\S+), which wired neither the client's session-end event nor its failure event$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    expect(isThisRelease(String(release)), `this build is not cut for ${release}`).toBe(true)
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    // The earlier build's install: this build's, less what it added for the
    // two events, the commands under them and the scripts they run. The
    // block is otherwise the earlier build's (beta.4 wired the nine events
    // the list marked wired then).
    const path = join(w.ihome!, '.claude', 'settings.json')
    const data = JSON.parse(readFileSync(path, 'utf8')) as { hooks: Record<string, unknown> }
    for (const { event } of [sessionEndLine(), failureLine()]) {
      const ours = ownCommandsUnder(data.hooks as never, event, w.ihome!)
      expect(ours, `install wired no ${event} to take out`).toHaveLength(1)
      const script = /"([^"]+)"/.exec(ours[0]!.command)![1]!
      rmSync(script)
      delete data.hooks[event]
    }
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
    expect(Object.keys(data.hooks).length).toBeGreaterThan(5)
  })

  reg.define(/^the developer runs the doctor$/, (w: WorkflowContinuityWorld) => {
    w.wcDoctor = tcCli(w, ['doctor'])
  })

  /** Doctor's row for the events of the block a settings file wires none
   *  of treecontext's under: each item `Event (what is missed)`. */
  const unwiredItems = (out: string): { items: Map<string, string>; fix: string | null } => {
    const lines = out.split('\n')
    const i = lines.findIndex((l) => /capture events: not wired: /.test(l))
    expect(i, `doctor names no event as not wired:\n${out}`).toBeGreaterThanOrEqual(0)
    const items = new Map(lines[i]!.split('not wired: ')[1]!.split('; ').map((item) => {
      const m = /^(\S+) \((.*)\)$/.exec(item.trim())
      expect(m, `an item without what is missed: ${item}`).not.toBeNull()
      return [m![1]!, m![2]!] as const
    }))
    return { items, fix: /^\s+fix: (.+)$/.exec(lines[i + 1] ?? '')?.[1] ?? null }
  }

  reg.define(/^the developer running the doctor sees the (session-end|failure) event named as not wired, with what the journal does not capture because of it: (.+)$/, (w: WorkflowContinuityWorld, which: unknown, missed: unknown) => {
    const event = (which === 'session-end' ? sessionEndLine() : failureLine()).event
    const { items } = unwiredItems(w.wcDoctor!.stdout)
    // exactly the two the earlier install lacks
    expect([...items.keys()].sort()).toEqual([sessionEndLine().event, failureLine().event].sort())
    expect(items.get(event)).toBe(missed)
  })

  reg.define(/^the developer running the doctor sees the command that wires them$/, (w: WorkflowContinuityWorld) => {
    const { fix } = unwiredItems(w.wcDoctor!.stdout)
    expect(fix).toBe('treecontext install --force --agent claude')
    // The command, run as the developer would, wires both and the row is gone.
    expect(tcCli(w, [...fix!.split(' ').slice(1), '--yes']).status).toBe(0)
    const settings = settingsOf(w)
    for (const { event } of [sessionEndLine(), failureLine()]) {
      const ours = ownCommandsUnder(settings, event, w.ihome!)
      expect(ours, `${event} is still not wired`).toHaveLength(1)
      expect(existsSync(/"([^"]+)"/.exec(ours[0]!.command)![1]!), `${event}'s script is still missing`).toBe(true)
      expect(basename(/"([^"]+)"/.exec(ours[0]!.command)![1]!)).toMatch(/^tc-/)
    }
    // step-lint: allow unearned-absence -- the step's own first read found the row by this same text (unwiredItems): the needle fires
    expect(tcCli(w, ['doctor']).stdout).not.toMatch(/capture events/)
  })
}
