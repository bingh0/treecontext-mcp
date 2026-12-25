/**
 * A probe, not a rule (D1842, D1843): does a system hold the echo of an
 * import whose `path` differs from the handoff file's name only in letter
 * case? The owner ruled that nothing is built for macOS until a run on the
 * macOS lane of the release matrix shows the problem, and macOS cannot be
 * run where this is built. So this test runs on every system, through the
 * real tools door (the door of tests/server/handoff-path.test.ts, D1725),
 * and prints one line that says what it saw:
 *
 *   tc-probe u28-import-letter-case: platform=… fs_folds_case=… import=… from_file=… echo=… … answer=…
 *
 * Linux is held to "no such file" (its file systems keep letter case
 * apart) and Windows to D1725's word. macOS is held to NOTHING about the
 * outcome: whatever the import by the other spelling does, the test passes
 * there, and the line in the macOS job's log is the result. What can fail
 * there is the probe itself: its setup, its line not printed, its control. Nothing under src/ depends on it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { createServer } from '../../src/server/server.js'
import { pathNamesFile, resolveProjectPath } from '../../src/handoff.js'
import { composeToolEntry } from '../../src/hooks/post-tool-use.js'
import { REPLY_FROM_FILE_KEY, importEchoHolds } from '../../src/persistence/echo-index.js'
import {
  IMPORT_CASE_PROBE_MARKER, type ImportCaseSeen, importCaseAnswer, importCaseBreaches, importCaseProbeLine, importCaseProbeOutput,
  sayImportCase,
} from '../helpers/import-case-probe.js'

/** The file as it is written, and the spelling the import names it by. */
const ON_DISK = 'plan.json'
const ASKED = 'Plan.json'
const IMPORT_ECHO_TOOL = 'mcp__treecontext__treecontext_import'

let dir: string
let project: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-import-case-')))
  project = join(dir, 'project')
  mkdirSync(project)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

type Res = { isError?: boolean; content: Array<{ text: string }> }

const codeOf = (err: unknown): string => String((err as { code?: unknown } | null)?.code ?? (err as Error | null)?.message ?? err)

/** Whether the file system of `where` opens a file under another letter
 *  case: one is made and opened by its name in capitals. */
function foldsCase(where: string): string {
  writeFileSync(join(where, 'case-probe.txt'), 'x')
  try {
    closeSync(openSync(join(where, 'CASE-PROBE.TXT'), 'r'))
    return 'yes'
  } catch (err) {
    const code = codeOf(err)
    return code === 'ENOENT' ? 'no' : code
  }
}

/** A real path of the other spelling, as the project names it, or the
 *  error's code. */
function realOf(read: (p: string) => string): string {
  try { return relative(project, read(join(project, ASKED))) } catch (err) { return codeOf(err) }
}

/** One import through the real server, and what its reply and its echo say. */
interface Imported { refused: boolean; why: string | null; landed: number | null; fromFile: boolean; echoHeld: boolean; label: string | null }

async function importBy(client: Client, path: string): Promise<Imported> {
  const args = { path }
  const res = await client.callTool({ name: 'treecontext_import', arguments: args }) as Res
  const text = res.content[0]?.text ?? ''
  // A reply that is not one JSON object is reported, not thrown: the probe
  // says what it saw.
  let reply: Record<string, unknown> = {}
  try { reply = JSON.parse(text) as Record<string, unknown> } catch { reply = { error: text } }
  // The echo as the PostToolUse hook composes it from the call's arguments
  // and the reply's own content (D261, D270), judged by the store's rule.
  const echo = composeToolEntry(IMPORT_ECHO_TOOL, args, res.content)
  const refused = res.isError === true
  const reason = typeof reply['error'] === 'string' ? reply['error'] : ''
  return {
    refused,
    // The refusal's own words between the path and the rule ("Refused:
    // "Plan.json" does not exist. A handoff may be read only inside …").
    why: refused ? (/^Refused: "[^"]*" (.*?)\. A handoff may be /.exec(reason)?.[1] ?? reason.split(project).join('<project>').slice(0, 120)) : null,
    landed: refused ? null : Number(reply['landed']),
    fromFile: reply[REPLY_FROM_FILE_KEY] === true,
    echoHeld: importEchoHolds({ tool_name: IMPORT_ECHO_TOOL }, echo.content),
    label: typeof reply['label'] === 'string' ? reply['label'] : null,
  }
}

/** The run: a project holding `plan.json`, imported as `Plan.json`, then by
 *  its own name as the control. */
async function probe(): Promise<ImportCaseSeen> {
  const fsFoldsCase = foldsCase(dir)
  writeFileSync(join(project, ON_DISK), JSON.stringify({ exported_by: 'a@host', nodes: [{ nodeId: 'p1', content: 'plan: wire the login form', createdAt: 1_700_000_000 }] }))
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'store.db'))), ownsDatabase: true })
  const server = createServer(store, { projectDir: project })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 't', version: '0' })
  await server.connect(st); await client.connect(ct)
  try {
    const other = await importBy(client, ASKED)
    const control = await importBy(client, ON_DISK)
    return {
      platform: process.platform,
      node: process.version,
      fsFoldsCase,
      found: !other.refused,
      why: other.why,
      landed: other.landed,
      fromFile: other.fromFile,
      echoHeld: other.echoHeld,
      label: other.label,
      realNative: realOf((p) => realpathSync.native(p)),
      realJs: realOf((p) => realpathSync(p)),
      controlFromFile: control.fromFile && !control.echoHeld,
    }
  } finally { await client.close(); await server.close(); await store.close() }
}

describe("a probe: an import whose path differs from the file's name only in letter case (D1842, D1843)", () => {
  it('on this system: Linux finds no such file, Windows gives the word (D1725), macOS is held to no outcome, and the run prints the line that says what happened', async () => {
    const seen = await probe()
    // The one line, in every system's log; the macOS job's is the result.
    // The spy passes the call on, so the line is still printed; without it a
    // job that says nothing would be green.
    const log = vi.spyOn(console, 'log')
    let said: string[]
    try {
      sayImportCase(seen, process.platform, process.env)
      said = log.mock.calls.map((call) => call.join(' '))
    } finally { log.mockRestore() }
    expect(said, 'the run prints one line').toHaveLength(1)
    expect(said[0]).toContain(`${IMPORT_CASE_PROBE_MARKER} platform=${process.platform} `)
    // The control, on every system: the instrument reads the word where
    // D1629 gives it, so "not-given" and "held" above mean what they say.
    expect(seen.controlFromFile, 'the control: an import by the file\'s own name is given the word and its echo is shown').toBe(true)
    // What this system is held to: nothing on macOS.
    expect(importCaseBreaches(process.platform, seen)).toEqual([])
  })
})

describe('the probe\'s pure parts, the platform given', () => {
  // What a run sees, written by hand from what each system does: Linux as
  // the run above sees it here, Windows as D1725 has it, and the two things
  // macOS may do with a found file. None is a recording of that system.
  const base = { node: 'v24.16.0', realJs: 'Plan.json', controlFromFile: true }
  const linux: ImportCaseSeen = { ...base, platform: 'linux', fsFoldsCase: 'no', found: false, why: 'does not exist', landed: null, fromFile: false, echoHeld: true, label: null, realNative: 'ENOENT', realJs: 'ENOENT' }
  const windows: ImportCaseSeen = { ...base, platform: 'win32', fsFoldsCase: 'yes', found: true, why: null, landed: 1, fromFile: true, echoHeld: false, label: 'plan.json', realNative: 'plan.json' }
  const macHeld: ImportCaseSeen = { ...base, platform: 'darwin', fsFoldsCase: 'yes', found: true, why: null, landed: 1, fromFile: false, echoHeld: true, label: 'plan.json', realNative: 'plan.json' }
  const macGiven: ImportCaseSeen = { ...base, platform: 'darwin', fsFoldsCase: 'yes', found: true, why: null, landed: 1, fromFile: true, echoHeld: false, label: 'Plan.json', realNative: 'Plan.json' }
  const macApart: ImportCaseSeen = { ...linux, platform: 'darwin' }
  const every = [linux, windows, macHeld, macGiven, macApart]

  it('holds Linux to "no such file" and no word', () => {
    expect(importCaseBreaches('linux', linux)).toEqual([])
    // A file found under the other spelling, with the word or without it.
    expect(importCaseBreaches('linux', { ...macHeld, platform: 'linux' })).toEqual([
      'on Linux the import by "Plan.json" found a file where only "plan.json" exists (the temp folder\'s file system folds letter case: yes)',
    ])
    expect(importCaseBreaches('linux', { ...macGiven, platform: 'linux' })).toHaveLength(3)
    // Refused, but for another reason.
    expect(importCaseBreaches('linux', { ...linux, why: 'is a symbolic link' })).toEqual([
      'on Linux the import by "Plan.json" was refused, but not as a file that does not exist: is a symbolic link',
    ])
  })

  it('holds Windows to the file found, its one entry landed and the word given (D1725)', () => {
    expect(importCaseBreaches('win32', windows)).toEqual([])
    expect(importCaseBreaches('win32', { ...linux, platform: 'win32' })).toEqual([
      'on Windows the import by "Plan.json" did not find "plan.json": does not exist',
      'on Windows the import by "Plan.json" was not given the word "from_file" (D1725)',
      'on Windows the echo of the import by "Plan.json" is held (D1725)',
    ])
    expect(importCaseBreaches('win32', { ...macHeld, platform: 'win32' })).toEqual([
      'on Windows the import by "Plan.json" was not given the word "from_file" (D1725)',
      'on Windows the echo of the import by "Plan.json" is held (D1725)',
    ])
    expect(importCaseBreaches('win32', { ...windows, landed: 0 })).toEqual([
      'on Windows the import by "Plan.json" landed 0 entries, not the handoff\'s one',
    ])
  })

  it('holds macOS, and any system it does not name, to nothing, whatever the run saw', () => {
    for (const platform of ['darwin', 'freebsd']) {
      for (const seen of every) expect(importCaseBreaches(platform, { ...seen, platform }), `${platform} ${importCaseProbeLine(seen)}`).toEqual([])
      // Even a run no system gives.
      expect(importCaseBreaches(platform, { ...macHeld, platform, found: false, fromFile: true, echoHeld: false, landed: 7, fsFoldsCase: 'EPERM' })).toEqual([])
    }
  })

  it('says each run in one line that starts with the marker, and what it answers', () => {
    expect(IMPORT_CASE_PROBE_MARKER).toBe('tc-probe u28-import-letter-case:')
    expect(importCaseProbeLine(macHeld)).toBe('tc-probe u28-import-letter-case: platform=darwin node=v24.16.0 fs_folds_case=yes import=found landed=1 '
      + 'from_file=not-given echo=held label=plan.json realpath_native=plan.json realpath_js=Plan.json control_from_file=given answer=problem-shown')
    expect(importCaseProbeLine(macGiven)).toBe('tc-probe u28-import-letter-case: platform=darwin node=v24.16.0 fs_folds_case=yes import=found landed=1 '
      + 'from_file=given echo=shown label=Plan.json realpath_native=Plan.json realpath_js=Plan.json control_from_file=given answer=no-problem')
    expect(importCaseProbeLine(macApart)).toBe('tc-probe u28-import-letter-case: platform=darwin node=v24.16.0 fs_folds_case=no import=not-found why=does-not-exist '
      + 'from_file=not-given echo=held realpath_native=ENOENT realpath_js=ENOENT control_from_file=given answer=not-answered')
    expect(every.map(importCaseAnswer)).toEqual(['not-answered', 'no-problem', 'problem-shown', 'no-problem', 'not-answered'])
    // One line, whatever a value holds.
    const odd = importCaseProbeLine({ ...macHeld, label: 'my plan\n.json', realNative: '../x y' })
    expect(odd).not.toMatch(/[\n\r\t]/)
    expect(odd).toContain(' label=my-plan-.json realpath_native=../x-y ')
  })

  it('prints the line as a notice on the macOS job of a GitHub Actions run, and as it is anywhere else', () => {
    const line = importCaseProbeLine(macHeld)
    expect(importCaseProbeOutput(line, 'darwin', { GITHUB_ACTIONS: 'true' }))
      .toBe(`::notice title=treecontext probe u28 (letter case in an import's path)::${line}`)
    expect(importCaseProbeOutput('50% [x]', 'darwin', { GITHUB_ACTIONS: 'true' })).toMatch(/::50%25 \[x\]$/)
    for (const [platform, env] of [['darwin', {}], ['darwin', { GITHUB_ACTIONS: 'false' }], ['linux', { GITHUB_ACTIONS: 'true' }], ['win32', { GITHUB_ACTIONS: 'true' }]] as const) {
      expect(importCaseProbeOutput(line, platform, env), platform).toBe(line)
    }
  })

  it("the server's own comparison, the platform given, over the names this system resolved the file to: which word each macOS answer gets today", () => {
    writeFileSync(join(project, ON_DISK), '{}')
    const where = resolveProjectPath(project, ON_DISK, 'read')
    if (!where.ok) throw new Error(where.reason)
    expect(where.rel).toBe(ON_DISK)
    // Windows folds letter case (D1725): the other spelling names the file.
    expect(pathNamesFile(ASKED, where, 'win32')).toBe(true)
    // macOS today compares exactly. Where its real path is the name on disk
    // the other spelling gets no word (the problem the probe looks for);
    // where it is the caller's spelling, the word is given.
    expect(pathNamesFile(ASKED, where, 'darwin')).toBe(false)
    expect(pathNamesFile(ASKED, { rel: ASKED, abs: join(project, ASKED) }, 'darwin')).toBe(true)
    expect(pathNamesFile(ASKED, where, 'linux')).toBe(false)
  })
})
