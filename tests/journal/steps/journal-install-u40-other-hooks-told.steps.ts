/**
 * journal-install, beta.6 unit u40 (D1895 to D1897): another tool's hook that
 * changes what treecontext's tools answer is told, with the ways to choose.
 *
 * The events are recordings of a real Claude Code 2.1.358
 * (tests/fixtures/claude-code-hooks/README.md says how each was made),
 * replayed through the commands install wires. Doctor is the real CLI. The
 * session starts are the recorded start under a session id of its own, with
 * the variable the client hands its hooks.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld } from '../install-harness.js'
import { openCaptureWorld, derivedStorePath, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { spawnCli } from '../../helpers/cli-spawn.js'
import { FlatStore } from '../../../src/flat-store.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'

const V = '2.1.358'
const REPLACES = 'other-hook-replaces-answers.ndjson'
const REFUSES = 'other-hook-refuses-calls.ndjson'
const SET_ASIDE = 'large-answers-set-aside.ndjson'

interface Told { c: CaptureWorld; starts: string[]; doctor: string; before: Record<string, string> }
const worlds = new WeakMap<object, Told>()

/** Every file of Claude Code's in this home, with its bytes: all of `.claude`, and `.claude.json` beside it. */
const clientFiles = (home: string): Record<string, string> => {
  const dir = join(home, '.claude')
  const inDir = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => join(e.parentPath, e.name))
  return Object.fromEntries([...inDir, join(home, '.claude.json')].filter((f) => existsSync(f)).sort().map((f) => [f, readFileSync(f, 'latin1')]))
}

/** A home with treecontext's hooks installed in Claude Code's settings beside another tool's. */
const open = async (w: InstallWorld): Promise<Told> => {
  const c: CaptureWorld = { defer: (f) => { w.defer(f) } }
  await openCaptureWorld(c)
  const settings = join(c.home!, '.claude', 'settings.json')
  mkdirSync(dirname(settings), { recursive: true })
  writeFileSync(settings, JSON.stringify({ hooks: { PostToolUse: [{ matcher: '^(Bash|mcp__.*)$', hooks: [{ type: 'command', command: 'node other.mjs' }] }] } }))
  writeFileSync(join(c.home!, '.claude', 'settings.local.json'), '{"permissions":{"allow":["Bash(ls:*)"]}}')
  writeFileSync(join(c.home!, '.claude.json'), '{"mcpServers":{"treecontext":{"command":"treecontext","args":["serve"]}}}')
  const t = { c, starts: [], doctor: '', before: clientFiles(c.home!) }
  expect(Object.keys(t.before)).toHaveLength(3)
  worlds.set(w, t)
  return t
}
const linesOf = (message: string): string[] => message.split('\n').filter((l) => l.includes('This is said once on this machine'))
let session = 0
/** What the developer sees at a start of Claude Code's: the hook's systemMessage. The agent's packet must hold none of it. */
const start = (c: CaptureWorld, entrypoint: string, cwd?: string): string => {
  const begun = recordedSession(V, REPLACES).filter((e) => e['hook_event_name'] === 'SessionStart')
  const [r] = replayRecordedSession(c, begun, { sessionId: `u40-${++session}`, env: { CLAUDE_CODE_ENTRYPOINT: entrypoint }, ...(cwd !== undefined ? { cwd } : {}) })
  const said = r!.stdout.filter((s) => s.trim().startsWith('{')).map((s) => JSON.parse(s) as { systemMessage?: string; hookSpecificOutput?: { additionalContext?: string } })
  expect(linesOf(said.map((s) => s.hookSpecificOutput?.additionalContext ?? '').join('\n')), 'the line is in the agent\'s packet').toEqual([])
  return said.map((s) => s.systemMessage ?? '').join('\n')
}
const rowOf = (out: string): { row: string; fix: string } | null => {
  const at = out.search(/^\[\w+\]\s+Other hooks:/m)
  if (at < 0) return null
  const [row, ...rest] = out.slice(at).split('\n')
  const end = rest.findIndex((l) => l.startsWith('['))
  return { row: row!, fix: rest.slice(0, end < 0 ? undefined : end).join('\n') }
}

export const installU40OtherHooksToldDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^treecontext and the public plugin context-mode in one Claude Code, whose hook put a short pointer in the place of two of treecontext's answers, every event as Claude Code sent it$/, async (w: InstallWorld) => {
    const { c } = await open(w)
    replayRecordedSession(c, recordedSession(V, REPLACES))
  })
  reg.define(/^a Claude Code in which another hook refused three of treecontext's calls, every event as Claude Code sent it$/, async (w: InstallWorld) => {
    const { c } = await open(w)
    replayRecordedSession(c, recordedSession(V, REFUSES))
  })
  reg.define(/^a Claude Code with no other tool's hook, which filed two of treecontext's answers of over 50,000 characters away and gave the model the head of each, every event as Claude Code sent it$/, async (w: InstallWorld) => {
    const { c } = await open(w)
    replayRecordedSession(c, recordedSession(V, SET_ASIDE))
    // The answers did land, whole, or the silence below would prove nothing.
    const db = new DatabaseSync(c.dbPath!, { readOnly: true })
    try { expect((db.prepare("SELECT count(*) n FROM staging WHERE length(content) > 50000 AND captured_from IS NULL").get() as { n: number }).n).toBe(2) } finally { db.close() }
  })

  reg.define(/^the developer starts two sessions one after the other, and then runs doctor$/, (w: InstallWorld) => {
    const t = worlds.get(w)!
    t.starts.push(start(t.c, 'cli'), start(t.c, 'cli'))
    for (const s of t.starts) expect(s).toContain('this session journals into store')
    t.doctor = spawnCli(['doctor'], { home: t.c.home!, cwd: t.c.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(t.c.home!, '.treecontext', 'bindings.json') } }).out
  })

  reg.define(/^one line of the first start alone says that (another tool's hook changes what treecontext's tools answer|a hook refuses treecontext's calls), and names doctor$/, (w: InstallWorld, what: string) => {
    const { starts } = worlds.get(w)!
    const said = what.startsWith('another')
      ? "another tool's hook appears to change what treecontext's tools answer before Claude reads it (query)"
      : "a hook refuses treecontext's calls (insert, query, status)"
    expect(starts.map(linesOf)).toEqual([[
      `treecontext: ${said}. Capture goes on. Run \`treecontext doctor\` in this project: it says what was seen and how to choose between the two. This is said once on this machine.`,
    ], []])
  })

  reg.define(/^doctor's row on other hooks says which tool, how often and when last, and that the developer chooses and an agent changes nothing$/, (w: InstallWorld) => {
    const { row, fix } = rowOf(worlds.get(w)!.doctor)!
    expect(row).toMatch(/^\[warn\]/)
    expect(row).toMatch(/\(query; 2 times since \d{4}-\d\d-\d\dT[\d:.]+Z, last \d{4}-\d\d-\d\dT[\d:.]+Z\): at the last one 336 characters for the 18824 treecontext answered/)
    expect(row).toMatch(/If you have changed the hook since \S+Z, nothing more is needed: this row leaves by itself after \S+Z/)
    expect(fix).toContain('The developer chooses; an agent that reads this shows it and changes nothing.')
  })
  reg.define(/^it gives three ways, keeping both first and with its cost, then each of the two alone, each with how to undo it$/, (w: InstallWorld) => {
    const { fix } = rowOf(worlds.get(w)!.doctor)!
    const ways = fix.split('\n').filter((l) => /^\s+\d\. /.test(l)).map((l) => l.trim())
    expect(ways).toHaveLength(3)
    expect(ways[0]).toBe('1. Keep both: do nothing. The cost: Claude makes an extra call, or several, to read an answer the other hook cut.')
    expect(ways[1]).toContain('* becomes ^(?!mcp__treecontext__) and a list such as ^(Bash|mcp__.*)$ becomes ^(Bash|mcp__(?!treecontext__).*)$); to undo, put the old matcher back.')
    expect(ways[1]).toContain('claude plugin disable <plugin> turns off all of that plugin; to undo, claude plugin enable <plugin>.')
    expect(ways[1]).toContain('A hook in managed settings: you cannot edit it, only whoever manages them can.')
    expect(ways[2]).toContain('treecontext uninstall --agent claude (the journal is kept); to undo, treecontext install --agent claude.')
  })
  reg.define(/^no file of Claude Code's has changed$/, (w: InstallWorld) => {
    const { c, before } = worlds.get(w)!
    expect(clientFiles(c.home!)).toEqual(before)
  })
  reg.define(/^doctor's row on other hooks quotes Claude Code's words for the refusal and says that a refused note is not saved$/, (w: InstallWorld) => {
    const { row, fix } = rowOf(worlds.get(w)!.doctor)!
    expect(row).toMatch(/\(insert, query, status; 3 times since /)
    expect(row).toMatch(/at the last one: "PreToolUse:mcp__treecontext__treecontext_\w+ hook error: \[\/probe\/hooks\/deny2\.sh\]: policy: memory tools are off/)
    expect(row).toContain('a note whose insert was refused is not in the journal as a note')
    expect(fix).toContain('The cost: the calls it refuses stay refused.')
  })
  reg.define(/^neither start says anything of another hook, and doctor has no row on other hooks$/, (w: InstallWorld) => {
    const { starts, doctor, c } = worlds.get(w)!
    expect(starts.map(linesOf)).toEqual([[], []])
    expect(doctor).toContain('Capture debt')
    expect(rowOf(doctor)).toBeNull()
    expect(existsSync(join(c.home!, '.treecontext', 'other-hooks-told'))).toBe(false)
  })

  const second = new WeakMap<object, string>()
  reg.define(/^two projects of one machine in which another tool's hook took the place of treecontext's answers, every event as Claude Code sent it$/, async (w: InstallWorld) => {
    const { c } = await open(w)
    const proj = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-u40-second-')))
    w.defer(() => rmSync(proj, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    mkdirSync(join(proj, '.git'))
    const dbPath = derivedStorePath(c.home!, proj)
    mkdirSync(dirname(dbPath), { recursive: true })
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
    w.defer(() => store.close())
    second.set(w, proj)
    replayRecordedSession(c, recordedSession(V, REPLACES))
    replayRecordedSession(c, recordedSession(V, REPLACES), { cwd: proj, sessionId: 'u40-second' })
  })
  reg.define(/^a headless session starts in the first, then one the developer opens in the second, then one the developer opens in the first$/, (w: InstallWorld) => {
    const t = worlds.get(w)!
    t.starts.push(start(t.c, 'sdk-cli'), start(t.c, 'cli', second.get(w)!), start(t.c, 'cli'))
  })
  reg.define(/^only the start in the second says the line$/, (w: InstallWorld) => {
    expect(worlds.get(w)!.starts.map((s) => linesOf(s).length)).toEqual([0, 1, 0])
  })
}
