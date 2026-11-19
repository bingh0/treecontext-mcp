/**
 * journal-workflow-continuity: the scenarios of the beta.5 workflow cut
 * bound so far. The rest of the feature is held open in
 * tests/journal/wip-register.ts until the units that build it.
 *
 * Bound here (unit 0c, D519, D607): install wires the client's session-end
 * event and its failure event, and doctor names both on an install from
 * before them. Which events those are is read from the recordings
 * (tests/fixtures/claude-code-hooks), never named by this file: the
 * session-end event is the one a session typed at the terminal fired last,
 * carrying the reason the developer ended it with; the failure event is the
 * one a workflow's subagent the client refused fired in place of a stop,
 * carrying the client's error. Every recorded instance of each (every
 * reason, every failure, of every recorded version) is fired at the install.
 *
 * Install is the real CLI under a redirected HOME (install-harness.ts);
 * Claude Code firing an event is the replay of its recorded payload through
 * the commands of the block install writes, matched as the client matches
 * them (`replayRecordedSession`, standins.ts), the installed settings first
 * held equal to that block; what the hook kept is read from the store with
 * SQLite, and this build's drain is run over it. The install from before
 * beta.5 is the hooks block a published 0.1.0-beta.4 install wrote,
 * recorded (tests/fixtures/installs/0.1.0-beta.4, README there).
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
import { recordedSession, replayRecordedSession, hookDispatchOf, hookArgsOf, RECORDED_HOOK_EVENTS } from '../standins.js'
import { readEventList, type EventList } from '../event-list.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { SESSION_END_KIND, STOP_FAILURE_KIND } from '../../../src/persistence/held-events.js'
import { TURN_FAILED_KIND } from '../../../src/subagent-endings.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../../src/flat-store.js'
import { IngestionLoop } from '../../../src/server/ingestion.js'

type HookBlock = Record<string, Array<{ matcher?: string; hooks: Array<{ command: string; timeout?: number }> }>>

export interface WorkflowContinuityWorld extends InstallWorld, CaptureWorld {
  wcSettings?: HookBlock
  wcList?: EventList
  wcDoctor?: CliRun
}

// ── The two events, as the client sent them ───────────────────────────

/** A session typed at the terminal: it ends with the event the client fires
 *  at a session's end, carrying the reason the developer ended it with. */
const TERMINAL = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
/** A workflow one of whose subagents the client refused before its first
 *  turn: that subagent's start is followed by the client's failure event
 *  for it, carrying the error, and by no stop. */
const ENDINGS = recordedSession('2.1.327', 'workflow-subagent-endings.ndjson')

/** The session-end event's name: the last event of the terminal session,
 *  which carries the reason the session ended with. */
function sessionEndEvent(): string {
  const last = TERMINAL[TERMINAL.length - 1]!
  expect(last['reason'], 'the terminal session\'s last event carries no reason').toBe('prompt_input_exit')
  return String(last['hook_event_name'])
}

/** The failure event's name: the event naming a subagent and the client's
 *  error, for a subagent the client started and that sent no stop. */
function failureEvent(): string {
  const payload = ENDINGS.find((e) => typeof e['error'] === 'string' && typeof e['agent_id'] === 'string' && e['tool_name'] === undefined)
  expect(payload, 'no recorded event names a subagent and an error').toBeDefined()
  const others = ENDINGS.filter((e) => e['agent_id'] === payload!['agent_id'] && e !== payload).map((e) => String(e['hook_event_name']))
  // started by the client, and ended by this event alone: no stop for it
  expect(others).toContain('SubagentStart')
  expect(others.filter((e) => e !== 'SubagentStart')).toEqual([])
  return String(payload!['hook_event_name'])
}

/** Every recorded instance of an event, of every recorded version of the
 *  client: the file, its events and the lines that are that event. */
function everyRecorded(event: string): Array<{ version: string; file: string; events: Array<Record<string, unknown>>; lines: number[] }> {
  const out: Array<{ version: string; file: string; events: Array<Record<string, unknown>>; lines: number[] }> = []
  for (const v of readdirSync(RECORDED_HOOK_EVENTS, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(RECORDED_HOOK_EVENTS, v.name)).filter((x) => x.endsWith('.ndjson'))) {
      const events = recordedSession(v.name, f)
      const lines = events.flatMap((e, i) => (e['hook_event_name'] === event ? [i] : []))
      if (lines.length > 0) out.push({ version: v.name, file: f, events, lines })
    }
  }
  return out
}

// ── Reading what install wrote ─────────────────────────────────────────

/** A command spells its script with forward slashes on every platform
 *  (claudeHookCommand); a path joined here has the platform's separator. */
const fwd = (p: string): string => p.replace(/\\/g, '/')

const settingsPath = (w: InstallWorld): string => join(w.ihome!, '.claude', 'settings.json')
const settingsOf = (w: InstallWorld): HookBlock =>
  ((JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks?: unknown }).hooks ?? {}) as HookBlock

/** The entries under an event that run a hook script install keeps in
 *  `~/.claude/hooks`, with their matchers. */
const ownUnder = (settings: HookBlock, event: string, home: string): Array<{ matcher: string | undefined; command: string; timeout?: number }> =>
  (settings[event] ?? []).flatMap((m) => m.hooks.map((h) => ({ matcher: m.matcher, ...h })))
    .filter((h) => fwd(h.command).includes(fwd(join(home, '.claude', 'hooks'))))
const scriptOf = (command: string): string => /"([^"]+)"/.exec(command)?.[1] ?? ''

/** The release this build is cut for: the package's version, or, until the
 *  release bumps package.json (the release gate's version check refuses a
 *  pack whose files disagree), the beta before it: so until the bump this
 *  checks only that the Given names the next beta. */
function isThisRelease(release: string): { ok: boolean; why: string } {
  const pkg = (JSON.parse(readFileSync(join(TS_ROOT, 'package.json'), 'utf8')) as { version: string }).version
  if (pkg === release) return { ok: true, why: '' }
  const beta = (v: string): [string, number] | null => { const m = /^(.*-beta\.)(\d+)$/.exec(v); return m ? [m[1]!, Number(m[2])] : null }
  const a = beta(pkg)
  const b = beta(release)
  const ok = a !== null && b !== null && a[0] === b[0] && b[1] === a[1] + 1
  return { ok, why: `package.json is ${pkg}: the Given's ${release} is accepted only as this version or the beta after it (the release bumps package.json)` }
}

/** The one store the install's home holds. */
function storeOf(w: InstallWorld): string {
  const dir = storesDirIn(w.ihome!)
  const stores = existsSync(dir) ? readdirSync(dir).map((d) => join(dir, d, 'treecontext.db')).filter(existsSync) : []
  expect(stores, 'no single store in the install\'s home').toHaveLength(1)
  return stores[0]!
}

/** Claude Code firing every recorded instance of an event at this world's
 *  install. The replay runs the block install writes, matched as the
 *  client matches; the installed settings are first held equal to it,
 *  matcher, script and arguments. Returns each fired payload with the
 *  hooks it reached and what they printed. */
function fireEveryRecorded(w: WorkflowContinuityWorld, event: string): Array<{ payload: Record<string, unknown>; recorded: Record<string, unknown>; hooks: string[]; stdout: string[] }> {
  const shape = (hs: Array<{ matcher: string | undefined; command: string }>): unknown[] => hs.map((h) => [h.matcher ?? null, hookDispatchOf(h.command), hookArgsOf(h.command)])
  const block = (claudeHooksBlock()[event] ?? []).flatMap((m) => m.hooks.map((h) => ({ matcher: m.matcher, command: h.command })))
  expect(shape(ownUnder(settingsOf(w), event, w.ihome!)), `what install wrote under ${event} is not the block the replay runs`).toEqual(shape(block))
  if (w.proj === undefined) {
    // The project the client runs in; its store lands in the install's home.
    w.home = w.ihome!
    w.proj = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-wc-proj-')))
    w.defer(() => rmSync(w.proj!, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    mkdirSync(join(w.proj, '.git'))
  }
  const out: Array<{ payload: Record<string, unknown>; recorded: Record<string, unknown>; hooks: string[]; stdout: string[] }> = []
  for (const set of everyRecorded(event)) {
    for (const r of replayRecordedSession(w, set.events, { lines: (l) => set.lines.includes(l) })) {
      out.push({ payload: r.payload, recorded: set.events[r.line]!, hooks: r.hooks, stdout: r.stdout })
    }
  }
  return out
}

const rowsOf = (dbPath: string, sql: string, ...args: Array<string | number>): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try { return db.prepare(sql).all(...args) as Array<Record<string, unknown>> } finally { db.close() }
}

/** This build's drain over the store, as a serving process runs it. */
async function drain(dbPath: string): Promise<void> {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
  try {
    const loop = new IngestionLoop(store, { batchSize: 50, storePath: dbPath, hookGapGraceMs: 0 })
    for (let i = 0; i < 20 && store.store.countUnprocessedStaging() > 0; i++) await loop.ingestBatch()
    await loop.ingestBatch()
  } finally { await store.close() }
}

/** The event is wired: Claude Code's settings hold install's command for
 *  it, its script is in place, the list says wired, and every recorded
 *  instance fired through it is held in the store as the client sent it,
 *  under its kind, with nothing staged and no entry written by the drain. */
async function expectWired(w: WorkflowContinuityWorld, event: string, kind: string): Promise<Array<{ row: Record<string, unknown>; recorded: Record<string, unknown> }>> {
  const ours = ownUnder(w.wcSettings!, event, w.ihome!)
  expect(ours, `install wrote no command of its own under ${event}`).toHaveLength(1)
  expect(existsSync(scriptOf(ours[0]!.command)), `${event}'s command runs ${scriptOf(ours[0]!.command)}, which install did not write`).toBe(true)
  const listed = w.wcList!.events.find((e) => e.event === event)
  expect(listed, `${event} is not on the client's list`).toBeDefined()
  expect(listed!.disposition).toBe('wired')
  expect(listed!.lost).toBeUndefined()
  const fired = fireEveryRecorded(w, event)
  expect(fired.length).toBeGreaterThan(0)
  for (const f of fired) {
    // Every instance reached the hook (a matcher that leaves one out fails
    // here), and the hook printed nothing to the client (the replay throws
    // on an exit other than 0).
    expect(f.hooks, `${event} ${JSON.stringify(f.recorded['reason'] ?? f.recorded['error'])} reached no hook`).toHaveLength(1)
    expect(f.stdout).toEqual([''])
  }
  const dbPath = storeOf(w)
  const held = rowsOf(dbPath, 'SELECT * FROM held_events WHERE kind = ? ORDER BY id', kind)
  expect(held.length, `${event}: not one held row per event fired`).toBe(fired.length)
  const pairs = fired.map((f, i) => ({ row: held[i]!, recorded: f.recorded, payload: f.payload }))
  // A held event's kind is the client's event name spelled as the hooks'
  // script names are (SessionEnd: session-end), the name later units read.
  const named = event.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
  expect(kind).toBe(named)
  for (const { row, recorded, payload } of pairs) {
    expect(row['kind']).toBe(named)
    expect(row['session_id']).toBe(recorded['session_id'])
    expect(row['cut']).toBeNull()
    // The client's payload as it sent it: the replay put in only the
    // world's cwd and transcript path.
    expect(JSON.parse(String(row['payload']))).toEqual(payload)
    for (const [k, v] of Object.entries(recorded)) if (k !== 'cwd' && k !== 'transcript_path') expect((JSON.parse(String(row['payload'])) as Record<string, unknown>)[k], k).toEqual(v)
  }
  // Nothing staged, and this build's drain writes no entry from a held event:
  // the only rows are the ones the hook's act wrote at receipt (a failure of
  // the main agent's own turn leaves its turn-failed row, D647), and the
  // drain adds none.
  expect(rowsOf(dbPath, 'SELECT id FROM staging')).toEqual([])
  const before = rowsOf(dbPath, "SELECT node_id, json_extract(metadata_json, '$.kind') AS kind FROM nodes ORDER BY node_id")
  expect(before.filter((r) => r['kind'] !== TURN_FAILED_KIND), `${event}: a row other than the act's own`).toEqual([])
  await drain(dbPath)
  expect(rowsOf(dbPath, "SELECT node_id, json_extract(metadata_json, '$.kind') AS kind FROM nodes ORDER BY node_id")).toEqual(before)
  expect(rowsOf(dbPath, 'SELECT id FROM held_events WHERE kind = ?', kind)).toHaveLength(fired.length)
  return pairs
}

export const workflowContinuityDefiner = (reg: Registry<WorkflowContinuityWorld>): void => {
  reg.define(/^a fresh install of (\S+)$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
  })

  reg.define(/^the hooks install wires are compared with the client's list of hook events$/, (w: WorkflowContinuityWorld) => {
    w.wcSettings = settingsOf(w)
    w.wcList = readEventList()
    expect(w.wcList.version).toBe('2.1.328')
  })

  reg.define(/^the client's session-end event is wired$/, async (w: WorkflowContinuityWorld) => {
    const event = sessionEndEvent()
    const held = await expectWired(w, event, SESSION_END_KIND)
    // Every reason the client was recorded giving reached the hook.
    expect([...new Set(held.map((h) => h.recorded['reason']))].sort()).toEqual(['clear', 'other', 'prompt_input_exit'])
    for (const { row } of held) expect(row['agent_id']).toBeNull()
    // Claude Code runs SessionEnd hooks within a shared 1.5 s unless an
    // entry asks for longer; the hook's write may wait longer on a busy store.
    expect(ownUnder(w.wcSettings!, event, w.ihome!)[0]!.timeout ?? 0).toBeGreaterThan(1.5)
  })

  // The recorded failures carry two errors: `model_not_found` (2.1.327's
  // three subagent failures, and 2.1.328's main-turn refusal) and
  // `max_output_tokens` (2.1.328's main turn cut at its output cap). Every
  // instance must reach install's hook, so a failure matcher naming one
  // error (`model_not_found`, say) leaves the other unheld and fails here.
  // Errors no probe could make the client produce (a rate limit, a server
  // error) are not recorded: a matcher listing every recorded error and
  // no other would still pass.
  reg.define(/^the client's failure event is wired$/, async (w: WorkflowContinuityWorld) => {
    const held = await expectWired(w, failureEvent(), STOP_FAILURE_KIND)
    const subagents = held.filter((h) => typeof h.recorded['agent_id'] === 'string')
    const mainTurns = held.filter((h) => h.recorded['agent_id'] === undefined)
    // A subagent's failure is kept under the subagent it names.
    for (const { row, recorded } of subagents) {
      expect(row['agent_id']).toBe(recorded['agent_id'])
      expect(row['agent_type']).toBe(recorded['agent_type'])
    }
    // The main agent's own failure names no subagent (no agent fields at
    // all) and is kept naming none.
    for (const { row, recorded } of mainTurns) {
      expect(recorded['agent_type']).toBeUndefined()
      expect(row['agent_id']).toBeNull()
      expect(row['agent_type']).toBeNull()
    }
    expect(subagents.length).toBeGreaterThanOrEqual(3)
    expect(mainTurns.length).toBeGreaterThanOrEqual(2)
    expect(subagents.length + mainTurns.length).toBe(held.length)
    // More than one error reached the hook: what makes a one-error matcher
    // fail above.
    expect([...new Set(held.map((h) => String(h.recorded['error'])))].sort()).toEqual(['max_output_tokens', 'model_not_found'])
  })

  reg.define(/^an installation made before (\S+), which wired neither the client's session-end event nor its failure event$/, async (w: WorkflowContinuityWorld, release: unknown) => {
    const r = isThisRelease(String(release))
    expect(r.ok, `this build is not cut for ${String(release)}: ${r.why}`).toBe(true)
    // The hooks block and the hook scripts a published 0.1.0-beta.4 install
    // wrote, recorded (tests/fixtures/installs/0.1.0-beta.4/README.md). It
    // was recorded on Linux: on Windows this lays POSIX commands under the
    // world's home, which the doctor's row reads by the scripts they name;
    // CI's Windows leg is this step's first run there.
    const recorded = JSON.parse(readFileSync(join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'claude-settings-hooks.json'), 'utf8')) as { hooks: HookBlock; hook_scripts: string[] }
    for (const event of [sessionEndEvent(), failureEvent()]) expect(Object.keys(recorded.hooks)).not.toContain(event)
    await openInstallWorld(w, ['.claude'])
    // The rest of an install (the MCP entry, the skill, the approvals) is
    // this build's; the hooks block and the scripts are beta.4's.
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    const data = JSON.parse(readFileSync(settingsPath(w), 'utf8')) as { hooks: unknown }
    data.hooks = JSON.parse(JSON.stringify(recorded.hooks).split('/home/dev').join(fwd(w.ihome!)))
    writeFileSync(settingsPath(w), JSON.stringify(data, null, 2) + '\n')
    const hooksDir = join(w.ihome!, '.claude', 'hooks')
    const kept = new Set(recorded.hook_scripts)
    for (const f of readdirSync(hooksDir)) if (!kept.has(f.replace(/\.cmd$/, ''))) rmSync(join(hooksDir, f))
    for (const event of [sessionEndEvent(), failureEvent()]) expect(ownUnder(settingsOf(w), event, w.ihome!)).toEqual([])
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
    const event = which === 'session-end' ? sessionEndEvent() : failureEvent()
    const { items } = unwiredItems(w.wcDoctor!.stdout)
    // exactly the two the earlier install lacks
    expect([...items.keys()].sort()).toEqual([sessionEndEvent(), failureEvent()].sort())
    expect(items.get(event)).toBe(missed)
  })

  reg.define(/^the developer running the doctor sees the command that wires them$/, async (w: WorkflowContinuityWorld) => {
    const { fix } = unwiredItems(w.wcDoctor!.stdout)
    expect(fix).toBe('treecontext install --force --agent claude')
    // Claude Code's own row, which prints the same fix for the scripts the
    // earlier install lacks, says its approvals' "nothing to do" is the
    // approvals', never the row's.
    const lines = w.wcDoctor!.stdout.split('\n')
    const row = lines.findIndex((l) => l.startsWith('[warn] Claude Code: MCP configured'))
    expect(row, `doctor printed no Claude Code row:\n${w.wcDoctor!.stdout}`).toBeGreaterThanOrEqual(0)
    expect(lines[row]).toMatch(/hooks incomplete \(missing: [^)]*\)/)
    expect(lines[row]).toMatch(/; remedy: nothing to do for the approvals$/)
    expect(lines[row + 1]).toMatch(/^\s+fix: treecontext install --force --agent claude$/)
    // The command, run as the developer would, wires both and the row is gone.
    expect(tcCli(w, [...fix!.split(' ').slice(1), '--yes']).status).toBe(0)
    const settings = settingsOf(w)
    for (const event of [sessionEndEvent(), failureEvent()]) {
      const ours = ownUnder(settings, event, w.ihome!)
      expect(ours, `${event} is still not wired`).toHaveLength(1)
      expect(existsSync(scriptOf(ours[0]!.command)), `${event}'s script is still missing`).toBe(true)
      expect(basename(scriptOf(ours[0]!.command))).toMatch(/^tc-/)
    }
    // step-lint: allow unearned-absence -- the step's own first read found the row by this same text (unwiredItems): the needle fires
    expect(tcCli(w, ['doctor']).stdout).not.toMatch(/capture events/)
    // And the re-wired hooks hold what the client sends: every recorded
    // session end and failure, fired through the block now installed.
    w.wcSettings = settingsOf(w)
    w.wcList = readEventList()
    await expectWired(w, sessionEndEvent(), SESSION_END_KIND)
    await expectWired(w, failureEvent(), STOP_FAILURE_KIND)
  })
}
