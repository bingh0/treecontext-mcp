/**
 * What an ordinary hook fire loads (#65 of the beta.5 review: a healthy,
 * serial fire cost 21 to 33 ms more than on main, most of it the modules
 * every hook loaded). An ordinary fire is a main agent's tool call, prompt
 * and stop in a session with no workflow, no fork, no outage, no worker, on
 * a store at this build's schema. Each hook decides that the door's
 * handling is unnecessary before it imports that graph (door-tools.ts,
 * door-wait.ts, schema-head.ts, the hook's *-door.ts module), so the list
 * of modules such a fire loads is small, and it is held here.
 *
 * No timing is asserted: timings on a loaded machine fail from load. The
 * modules are counted instead, by the installed command's own shape
 * (`cli hook <event>`, through the dispatcher), in a child process.
 *
 * WHEN THIS FAILS: a change made an ordinary fire load a module it did not
 * load before (named in the message). Either
 *  - the ordinary path does not need it: import it where the branch that
 *    needs it is taken (`await import(...)`, as post-tool-use.ts does with
 *    post-tool-door.ts), or move what the ordinary path reads into a leaf
 *    module (as door-tools.ts holds the door's tool names); or
 *  - it does (a new duty of every fire, ruled): add it to the list below,
 *    and say in the commit what it costs a fire.
 * A module that leaves the list needs no change here; take it out of the
 * list when convenient, so a later return is caught.
 */
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { CLI_TS, nodeTsArgs, sandboxedSpawnEnv } from '../helpers/cli-spawn.js'
import { recordedSession } from '../journal/standins.js'
import { SCHEMA_HEAD } from '../../src/persistence/schema-head.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { REPLY_TOOL_NAMES, AGENT_TOOL_NAMES, WORKFLOW_TOOL_NAME, TASK_NOTIFICATION_OPEN } from '../../src/door-tools.js'
import { REPLY_TOOLS } from '../../src/subagent-endings.js'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** The modules under src/ an ordinary fire of each hook loads, the
 *  dispatcher and the CLI included (recorded 2026-11-23, unit fx-diet). */
const COMMON = [
  'debug.ts', 'door-tools.ts', 'errors/index.ts', 'fork-history-read.ts',
  'hooks/admission.ts', 'hooks/door-wait.ts', 'hooks/fork-quick.ts', 'hooks/gap-ledger.ts', 'hooks/hook-client.ts',
  'hooks/hook-deadline.ts', 'hooks/hook-store.ts', 'hooks/replay-context.ts', 'hooks/shared.ts',
  'packet-limit.ts', 'persistence/capture-constants.ts', 'persistence/capture-marks.ts', 'persistence/fork-links.ts',
  'persistence/held-marks.ts', 'persistence/leases.ts', 'persistence/leg-registry.ts', 'persistence/node-sqlite.ts',
  'persistence/pending-events.ts', 'persistence/process-probe.ts', 'persistence/schema-head.ts', 'persistence/session-registry.ts',
  'run-kinds.ts', 'server/bindings.ts', 'server/cli.ts', 'server/hook-dispatch.ts', 'server/policy.ts', 'session-beacon.ts',
  'tools/store-name.ts',
]
const BASELINE: Record<string, readonly string[]> = {
  // tool-entry.ts (unit u26): the composer of a tool row, which the tool hook
  // always ran; moved out of the hook into a leaf so that the store reads it
  // without loading a hook script. One module, no import of its own that is new.
  'post-tool-use': [...COMMON, 'hooks/codex-calls.ts', 'hooks/post-tool-use.ts', 'hooks/tool-entry.ts', 'persistence/echo-index.ts', 'persistence/index-text.ts'],
  // prompt-kind.ts (unit u24): the prompt's own kind test, which the prompt
  // hook always ran; moved out of the hook into a leaf of two leaf imports so
  // that migration 056 reads it without the hooks' graph. One small module.
  'user-prompt-submit': [...COMMON, 'hooks/user-prompt-submit.ts', 'persistence/json-cut.ts', 'persistence/run-by-notice.ts', 'prompt-kind.ts', 'workflow-result-line.ts'],
  'stop': [], // filled from the recording below: see STOP_EXTRA
}
/** The ordinary stop's own duties beyond the common set: the stale-recapture
 *  guard, the bookmark check (checkpoints.ts and its readers), the list of
 *  background tasks (workflow-runs.ts, D487). */
const STOP_EXTRA = [
  'characters.ts', 'checkpoints.ts', 'dedup-identity.ts', 'field-check-marks.ts', 'field-check.ts', 'fork-owner.ts', 'handoff.ts',
  'heard-at.ts', 'hooks/background-tasks.ts', 'hooks/codex-calls.ts', 'hooks/post-tool-use.ts', 'hooks/stop.ts', 'hooks/tool-entry.ts',
  'persistence/content-codec.ts', 'persistence/curated-index.ts', 'persistence/echo-index.ts', 'persistence/index-text.ts',
  'persistence/json-cut.ts', 'persistence/lane-scope.ts', 'persistence/recovery-snapshot.ts', 'references.ts', 'run-export.ts',
  'run-read.ts', 'subagent-endings.ts', 'worker-starts.ts', 'workflow-handoff.ts', 'workflow-result-line.ts', 'workflow-runs.ts',
]
BASELINE['stop'] = [...COMMON, ...STOP_EXTRA]

/** D1240: the call record's own fire, a leaf (hooks/call-record.ts): the
 *  CLI entry and the store lookup it already loads, the gap ledger's temp
 *  place and the echo's tool reader; never hooks/shared.ts, the store, its
 *  leases or SQLite. Its budget is this list. */
const CALL_RECORD = [
  'debug.ts', 'hooks/admission.ts', 'hooks/call-record.ts', 'hooks/gap-ledger.ts', 'hooks/replay-context.ts',
  'persistence/capture-constants.ts', 'persistence/echo-index.ts', 'persistence/index-text.ts',
  'server/bindings.ts', 'server/cli.ts', 'server/hook-dispatch.ts', 'server/policy.ts', 'tools/store-name.ts',
]

/** Records every src module the child loads, by its file URL. */
const RECORDER = `import { registerHooks } from 'node:module'
import { writeFileSync } from 'node:fs'
const seen = new Set()
registerHooks({ load(url, ctx, next) { if (url.startsWith('file:')) seen.add(url); return next(url, ctx) } })
process.on('exit', () => { if (process.env.TC_IMPORTS_OUT) writeFileSync(process.env.TC_IMPORTS_OUT, [...seen].join('\\n')) })
`

const EVENTS = recordedSession('2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson')
const recorded = (name: string): Record<string, unknown> => EVENTS.find((e) => e['hook_event_name'] === name && !e['agent_id'])!

describe('an ordinary hook fire loads only what an ordinary fire needs (#65)', () => {
  it('the schema head a hook reads without the ladder is the ladder\'s head', () => {
    expect(SCHEMA_HEAD).toBe(maxSupportedVersion)
  })

  it('the door\'s tool names are the ones its readers use', () => {
    expect([...REPLY_TOOL_NAMES].sort()).toEqual(Object.keys(REPLY_TOOLS).sort())
    expect(AGENT_TOOL_NAMES).toEqual(['Agent', 'Task'])
    expect(WORKFLOW_TOOL_NAME).toBe('Workflow')
    expect(TASK_NOTIFICATION_OPEN).toBe('<task-notification>')
  })

  it('PostToolUse, UserPromptSubmit and Stop of an ordinary session, by the installed command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-hook-imports-'))
    try {
      const home = join(dir, 'home')
      const proj = join(dir, 'work')
      for (const d of [home, proj]) mkdirSync(d, { recursive: true })
      const recorder = join(dir, 'recorder.mjs')
      writeFileSync(recorder, RECORDER)
      const fire = (hook: string, payload: Record<string, unknown>, out?: string): void => {
        const r = spawnSync(process.execPath, [...(out ? ['--import', pathToFileURL(recorder).href] : []), ...nodeTsArgs(CLI_TS, ['hook', hook])], {
          input: JSON.stringify({ ...payload, session_id: 'S1', cwd: proj, transcript_path: join(proj, 'session.jsonl') }),
          env: sandboxedSpawnEnv(home, { TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json'), ...(out ? { TC_IMPORTS_OUT: out } : {}) }),
          cwd: proj, encoding: 'utf8', timeout: 60_000,
        })
        expect(r.status, `${hook}: ${r.stderr}`).toBe(0)
      }
      // The session's start makes the store (its bootstrap loads the
      // ladder, which no fire after it needs) and its client's beacon.
      fire('session-start', recorded('SessionStart'))
      fire('user-prompt-submit', { ...recorded('UserPromptSubmit'), prompt: 'list the files' })
      const loaded = (hook: string, payload: Record<string, unknown>): string[] => {
        const out = join(dir, `${hook}.txt`)
        fire(hook, payload, out)
        expect(existsSync(out), `${hook} wrote no list`).toBe(true)
        return readFileSync(out, 'utf8').split('\n').filter((u) => u.startsWith('file:'))
          .map((u) => relative(join(ROOT, 'src'), fileURLToPath(u)).split('\\').join('/'))
          .filter((p) => !p.startsWith('..')).sort()
      }
      const lists: Record<string, string[]> = {
        'post-tool-use': loaded('post-tool-use', recorded('PostToolUse')),
        'user-prompt-submit': loaded('user-prompt-submit', { ...recorded('UserPromptSubmit'), prompt: 'and now the tests' }),
        'stop': loaded('stop', { ...recorded('Stop'), last_assistant_message: 'the tests pass' }),
      }
      if (process.env['TC_IMPORTS_PRINT']) console.log(JSON.stringify(lists))
      for (const [hook, list] of Object.entries(lists)) {
        const allowed = new Set(BASELINE[hook])
        const grown = list.filter((m) => !allowed.has(m))
        expect(grown, `an ordinary ${hook} now loads ${grown.length} module(s) it did not: ${grown.join(', ')}. See this file's head for what to do.`).toEqual([])
        // The ordinary fire really ran the hook (not an early exit).
        expect(list, hook).toContain(`hooks/${hook}.ts`)
      }
      // D1240: the call record of a recorded search (r-search, 2.1.332, the
      // first subagent's PreToolUse), by its installed command's dispatch.
      const search = recordedSession('2.1.332', 'r-search.ndjson')[38]!
      expect(search).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'mcp__treecontext__treecontext_query' })
      const callRecord = loaded('call-record', search)
      if (process.env['TC_IMPORTS_PRINT']) console.log(JSON.stringify(callRecord))
      expect(callRecord, 'the call record loads exactly its leaf list').toEqual([...CALL_RECORD].sort())
      expect(callRecord).not.toContain('hooks/shared.ts')
      expect(callRecord).not.toContain('persistence/node-sqlite.ts')
      // It really wrote the record (not an early exit), beside the store.
      // (a walk, not Unix find: Windows's find.exe is a text search)
      const recordName = `${String(search['tool_use_id'])}.json`
      const written = (readdirSync(home, { recursive: true }) as string[])
        .filter((p) => p.split(/[\\/]/).slice(-2).join('/') === `call-records.d/${recordName}`)
      expect(written, 'the call record was written').toHaveLength(1)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }, 180_000)
})

describe('what a program that uses the package as a library loads', () => {
  it('no hook script: each runs itself where the program\'s own file is named as the hook\'s is (shared.ts isDirectInvocation), and would read that program\'s input', () => {
    const src = join(ROOT, 'src')
    const RUNS_ITSELF = /isDirectInvocation\(import\.meta\.url\)/
    const scripts = (readdirSync(src, { recursive: true }) as string[]).map((f) => f.split('\\').join('/'))
      .filter((f) => f.endsWith('.ts') && RUNS_ITSELF.test(readFileSync(join(src, f), 'utf8')))
    expect(scripts).toContain('hooks/post-tool-use.ts')
    const dir = mkdtempSync(join(tmpdir(), 'tc-library-imports-'))
    try {
      // The program is named as treecontext's own tool hook is.
      mkdirSync(join(dir, 'hooks'))
      writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
      const program = join(dir, 'hooks', 'post-tool-use.ts')
      writeFileSync(program, `import { FlatStore } from ${JSON.stringify(pathToFileURL(join(src, 'index.ts')).href)}
let read = ''
process.stdin.on('data', (d) => { read += String(d) })
process.stdin.on('end', () => { console.log(typeof FlatStore, read) })
`)
      const recorder = join(dir, 'recorder.mjs')
      writeFileSync(recorder, RECORDER)
      const out = join(dir, 'library.txt')
      const home = join(dir, 'home')
      mkdirSync(home)
      const r = spawnSync(process.execPath, ['--import', pathToFileURL(recorder).href, ...nodeTsArgs(program)], {
        input: 'the program\'s own input', env: sandboxedSpawnEnv(home, { TC_IMPORTS_OUT: out }), cwd: dir, encoding: 'utf8', timeout: 60_000,
      })
      expect([r.status, r.stdout.trim()], r.stderr).toEqual([0, 'function the program\'s own input'])
      const loaded = readFileSync(out, 'utf8').split('\n').filter((u) => u.startsWith('file:'))
        .map((u) => relative(src, fileURLToPath(u)).split('\\').join('/'))
      expect(loaded).toContain('flat-store.ts')
      expect(loaded.filter((f) => scripts.includes(f))).toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }, 90_000)
})
