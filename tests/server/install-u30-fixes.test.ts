/**
 * Unit u30-install-fixes (D1852 to D1859): what the audit of 2026-12-24 found
 * install, uninstall and doctor to do or say wrongly, each case through the
 * real CLI in a scratch home (spawnCli: the home redirected, every leak key
 * scrubbed, the machine's own `claude` and `agy` hidden from PATH), and read
 * back off disk and off what the command printed.
 *
 * The far side is Claude Code, Codex CLI and Antigravity CLI, which read these
 * files; none runs a session here. Where a case needs Claude Code's version (the idle-compaction
 * key, the Interrupt event) a stand-in `claude` prints it, `2.1.358`
 * (tests/journal/standins.ts writeFakeClaude).
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { writeFakeAgy, writeFakeClaude } from '../journal/standins.js'
import { forgetRecord, legacyRecordPath, readRecord } from '../helpers/install-record.js'
import { CBM_COMMANDS } from '../helpers/other-tools-hooks.js'
import { upsertClaudeSettingsHooks, upsertInstructions } from '../../src/server/installer.js'
import { writeAtomic } from '../../src/server/install-state.js'
import { applyWire, planWire } from '../../src/server/ccr-pane.js'

const posix = process.platform !== 'win32'
const dirs: string[] = []
// The usual umask, whatever the shell that runs the suite has: under 077 a
// file written 0644 comes out 0600 and a loosened mode would not show.
const umaskBefore = process.umask(0o022)
afterAll(() => { process.umask(umaskBefore) })
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

interface Home { home: string; settings: string; run: (args: string[], env?: Record<string, string>) => CliSpawnResult }
/** A scratch home with Claude Code installed (its `projects`, and a `claude` on PATH that says 2.1.358). */
function mkHome(): Home {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-u30-'))); dirs.push(home)
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  const bin = join(home, 'client-bin')
  mkdirSync(bin)
  writeFakeClaude(bin, '2.1.358')
  const PATH = `${bin}${delimiter}${process.env['PATH'] ?? ''}`
  return { home, settings: join(home, '.claude', 'settings.json'), run: (args, env = {}) => spawnCli(args, { home, cwd: home, env: { PATH, ...env } }) }
}
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const writeJson = (p: string, v: unknown): void => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
const modeOf = (p: string): number => statSync(p).mode & 0o777
type Group = { matcher?: string; hooks?: unknown } | null
const groupsOf = (settings: string, event: string): Group[] => ((readJson(settings)['hooks'] ?? {}) as Record<string, Group[]>)[event] ?? []
/** treecontext's own commands in a settings file's bytes, whatever its shape: how many scripts of its folder are named. */
const scriptsNamed = (settings: string): number => (readFileSync(settings, 'utf8').replaceAll('\\\\', '/').match(/\/\.claude\/hooks\/tc-[a-z-]+/g) ?? []).length
const scriptsHere = (home: string): string[] => existsSync(join(home, '.claude', 'hooks')) ? readdirSync(join(home, '.claude', 'hooks')).filter((n) => n.startsWith('tc-') && !n.startsWith('tc-mcp-serve')) : []
const mcpHere = (home: string): boolean => existsSync(join(home, '.claude.json')) && Object.hasOwn((readJson(join(home, '.claude.json'))['mcpServers'] ?? {}) as object, 'treecontext')
/** The hook commands and entries of Claude Code's block for a client that has every event: 22 and the Interrupt entry. */
const BLOCK_COMMANDS = 23
const ok = (r: CliSpawnResult): CliSpawnResult => { expect(r.status, r.out).toBe(0); return r }

describe('D1852: uninstall takes the idle-compaction key back through a link, and keeps the file\'s mode', () => {
  it('a settings.json two profiles share by a link stays a link, and the key leaves the shared file', () => {
    const h = mkHome()
    const shared = join(h.home, 'shared', 'settings.json')
    mkdirSync(join(h.home, 'shared'))
    writeJson(shared, { theme: 'dark' })
    chmodSync(shared, 0o600)
    const before = modeOf(shared)
    for (const p of ['pa', 'pb']) {
      mkdirSync(join(h.home, p, 'projects'), { recursive: true })
      symlinkSync(join('..', 'shared', 'settings.json'), join(h.home, p, 'settings.json'))
    }
    const env = { CLAUDE_CONFIG_DIR: join(h.home, 'pa') }
    ok(h.run(['install', '--yes'], env))
    expect(readJson(shared)['idleCompaction'], 'install wrote no key, so this case shows nothing').toBe(false)
    const out = ok(h.run(['uninstall', '--yes'], env)).out
    expect(out).toContain('idle compaction setting that install wrote removed')
    for (const p of ['pa', 'pb']) {
      const link = join(h.home, p, 'settings.json')
      expect(lstatSync(link).isSymbolicLink(), `${p}/settings.json is no longer a link`).toBe(true)
      expect(readlinkSync(link)).toBe(join('..', 'shared', 'settings.json'))
    }
    expect(Object.hasOwn(readJson(shared), 'idleCompaction')).toBe(false)
    expect(readJson(shared)['theme']).toBe('dark')
    expect(modeOf(shared)).toBe(before)
  }, 180_000)

  it.skipIf(!posix)('a settings.json its owner alone reads is still so after an uninstall that took the key back', () => {
    const h = mkHome()
    writeJson(h.settings, { env: { TOKEN: 'mine' } })
    chmodSync(h.settings, 0o600)
    ok(h.run(['install', '--yes']))
    expect(modeOf(h.settings)).toBe(0o600)
    expect(readJson(h.settings)['idleCompaction']).toBe(false)
    ok(h.run(['uninstall', '--yes']))
    expect(Object.hasOwn(readJson(h.settings), 'idleCompaction')).toBe(false)
    expect(modeOf(h.settings)).toBe(0o600)
  }, 180_000)
})

describe('D1853: a settings file with a shape of its own neither stops an install halfway nor an uninstall', () => {
  const PROMPT = { type: 'prompt', prompt: 'Is the work done?' }
  const ODD: Array<[string, string, Group]> = [
    ['a group with no "hooks" list, on an event install does not wire', 'Notification', { matcher: 'x' }],
    ['a group with no "hooks" list, on an event install wires', 'SessionStart', { matcher: 'startup' }],
    ['a group that is null', 'Stop', null],
    ['a group whose "hooks" is not a list', 'Stop', { hooks: { type: 'command', command: '~/bin/mine.sh' } }],
    ['a group whose list holds a null beside a hook', 'Stop', { matcher: 'mine', hooks: [null, PROMPT] }],
  ]
  for (const [what, event, group] of ODD) {
    it(`${what}: install and uninstall finish, and leave it as it was`, () => {
      const h = mkHome()
      writeJson(h.settings, { hooks: { [event]: [group] } })
      const installed = ok(h.run(['install', '--yes']))
      expect(installed.out).not.toMatch(/TypeError|Cannot read properties|left unwired/)
      expect(scriptsNamed(h.settings)).toBe(BLOCK_COMMANDS)
      expect(groupsOf(h.settings, event)).toContainEqual(group)
      // Once more beside the installed block: doctor reads the same file.
      expect(h.run(['doctor']).out).not.toMatch(/TypeError|Cannot read properties|is not iterable/)
      const gone = ok(h.run(['uninstall', '--yes']))
      expect(gone.out).toMatch(/Uninstall complete\./)
      expect(readJson(h.settings)['hooks']).toEqual({ [event]: [group] })
      expect(scriptsHere(h.home)).toEqual([])
      expect(mcpHere(h.home)).toBe(false)
    }, 180_000)
  }

  for (const [value, kind] of [[{ hooks: [PROMPT] }, 'an object'], [null, 'null'], ['mine', 'a string']] as Array<[unknown, string]>) {
    it(`an event that is ${kind} and not a list: install fails naming the file and the event, and writes nothing of Claude Code's`, () => {
      const h = mkHome()
      writeJson(h.settings, { hooks: { Notification: value } })
      const before = readFileSync(h.settings, 'utf8')
      const r = h.run(['install', '--yes'])
      expect(r.status, r.out).not.toBe(0)
      expect(r.out).toContain(`${join('.claude', 'settings.json')}: the event "Notification" in "hooks" is ${kind}, where Claude Code reads a list; install changed nothing of Claude Code's`)
      expect(readFileSync(h.settings, 'utf8')).toBe(before)
      expect(mcpHere(h.home)).toBe(false)
      expect(scriptsHere(h.home)).toEqual([])
    }, 180_000)
  }

  it('the same in a settings file install also writes for CCS: that file is named, and Claude Code\'s own is not touched', () => {
    const h = mkHome()
    const shared = join(h.home, '.ccs', 'shared', 'settings.json')
    mkdirSync(join(h.home, '.ccs', 'shared'), { recursive: true })
    writeJson(shared, { hooks: { Stop: {} } })
    const r = h.run(['install', '--yes'])
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toContain(`${join('.ccs', 'shared', 'settings.json')}: the event "Stop" in "hooks" is an object`)
    expect(existsSync(h.settings)).toBe(false)
    expect(mcpHere(h.home)).toBe(false)
  }, 180_000)

  it('an event that is no longer a list: uninstall says the file and the event, takes nothing out, and finishes once the file is corrected', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const good = readFileSync(h.settings, 'utf8')
    const broken = JSON.parse(good) as { hooks: Record<string, unknown> }
    broken.hooks['Notification'] = { matcher: 'x' }
    writeJson(h.settings, broken)
    const bytes = readFileSync(h.settings, 'utf8')
    const scripts = scriptsHere(h.home)
    expect(scripts.length).toBeGreaterThan(10)
    for (const args of [['uninstall', '--yes', '--dry-run'], ['uninstall', '--yes'], ['uninstall', '--yes', '--hooks-only']]) {
      const r = h.run(args)
      expect(r.status, r.out).not.toBe(0)
      expect(r.out).toMatch(/Claude Code: refused — .*settings\.json: the event "Notification" in "hooks" is an object, where Claude Code reads a list/)
      expect(r.out).not.toMatch(/Uninstall complete/)
      expect(readFileSync(h.settings, 'utf8')).toBe(bytes)
      expect(scriptsHere(h.home)).toEqual(scripts)
      expect(mcpHere(h.home)).toBe(true)
      expect(existsSync(join(h.home, '.claude', 'skills', 'treecontext-reference', 'SKILL.md'))).toBe(true)
    }
    writeFileSync(h.settings, good)
    ok(h.run(['uninstall', '--yes']))
    expect(scriptsNamed(h.settings)).toBe(0)
    expect(scriptsHere(h.home)).toEqual([])
    expect(readJson(h.settings)).toEqual({ hooks: {} })
  }, 180_000)

  it('a settings file that no longer parses and names treecontext\'s hooks: uninstall keeps the scripts they run, and says why', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    writeFileSync(h.settings, readFileSync(h.settings, 'utf8').replace(/\}\s*$/, ''))
    const scripts = scriptsHere(h.home)
    const r = h.run(['uninstall', '--yes'])
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toMatch(/refused — .*settings\.json does not parse as a settings file, and treecontext's hooks are written in it/)
    expect(scriptsHere(h.home)).toEqual(scripts)
    expect(mcpHere(h.home)).toBe(true)
  }, 180_000)

  it('a comment in the settings file does not hide treecontext\'s hooks from uninstall or doctor', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    writeFileSync(h.settings, `// mine\n${readFileSync(h.settings, 'utf8')}`)
    expect(h.run(['doctor']).out).not.toMatch(/not wired/)
    ok(h.run(['uninstall', '--yes']))
    expect(scriptsNamed(h.settings)).toBe(0)
    expect(scriptsHere(h.home)).toEqual([])
  }, 180_000)

  it('with Claude Code\'s own file and install\'s record gone, uninstall takes the hooks out with the scripts they run', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    rmSync(join(h.home, '.claude.json'))
    forgetRecord(h.home)
    ok(h.run(['uninstall', '--yes']))
    expect(scriptsHere(h.home)).toEqual([])
    expect(scriptsNamed(h.settings), 'the settings name scripts uninstall deleted').toBe(0)
  }, 180_000)

  it('a hook of treecontext\'s in a group with no list of hooks: its script stays, and uninstall says so and is not complete', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings) as { hooks: Record<string, Array<{ hooks: unknown }>> }
    const stop = (data.hooks['Stop']![0]!.hooks as unknown[])[0]
    data.hooks['Stop']!.push({ hooks: stop })
    writeJson(h.settings, data)
    const r = h.run(['uninstall', '--yes'])
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toMatch(/Claude Code: left as it is in .*settings\.json, Stop: .*tc-stop/)
    expect(r.out).toMatch(/Uninstall incomplete/)
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))).toEqual(['tc-stop'])
    expect(readJson(h.settings)['hooks']).toEqual({ Stop: [{ hooks: stop }] })
  }, 180_000)

  it.skipIf(!posix || process.getuid?.() === 0)('a settings file that refuses the write: the scripts its hooks run are still there', () => {
    const h = mkHome()
    const cfg = join(h.home, 'profile')
    mkdirSync(join(cfg, 'projects'), { recursive: true })
    ok(h.run(['install', '--yes'], { CLAUDE_CONFIG_DIR: cfg }))
    const file = join(cfg, 'settings.json')
    const named = scriptsNamed(file)
    expect(named).toBe(BLOCK_COMMANDS)
    chmodSync(cfg, 0o555)
    try {
      const r = h.run(['uninstall', '--yes'])
      expect(r.status, r.out).not.toBe(0)
      expect(scriptsNamed(file)).toBe(named)
      expect(scriptsHere(h.home).length).toBeGreaterThan(10)
    } finally { chmodSync(cfg, 0o755) }
  }, 180_000)
})

/** Other programs' and developers' hook commands that every release up to 0.1.0-beta.5 deleted unsaid, or that share their words
 *  (the audit's matrix, subject 3, finding B2; its `cbm-` rows are D1877's). */
const NOT_OURS = [
  ...CBM_COMMANDS,
  'node /opt/othertool/dist/cli.js hook stop',
  'node "/opt/other tool/cli.js" hook session-start --json',
  'node /opt/x/mycli.js hook stop',
  'node /opt/x/cli.js hook stop-all',
  'my-treecontext hook stop',
  'echo "see treecontext hook stop"',
  'node ~/.claude/hooks/codex/session-start.js',
  'node /opt/mytool/hooks/gemini/after-tool.js',
  'node /opt/othertool/dist/hooks/codex/session-start.js',
  '/opt/othertool/bin/othertool hook post-tool-use',
  'treecontext-mcp hook stop',
  'treecontext doctor',
  'bash ~/opt/etc-tools/greet.sh',
]
/** Each command in a group of its own, an empty group after them, and an empty event: what a developer's file holds. */
const developersHooks = (): Record<string, Group[]> => ({
  PreToolUse: [...NOT_OURS.map((command) => ({ matcher: 'Bash', hooks: [{ type: 'command', command }] })), { matcher: 'git', hooks: [] }],
  Notification: [],
})

describe('D1854: install and uninstall take only treecontext\'s own hook commands', () => {
  it('other programs\' commands, an empty group and an empty event stay through install and uninstall, in Claude Code\'s file', () => {
    const h = mkHome()
    writeJson(h.settings, { hooks: developersHooks() })
    const r = ok(h.run(['install', '--yes']))
    expect(scriptsNamed(h.settings)).toBe(BLOCK_COMMANDS)
    // Every group, whole and in its order; treecontext's own comes after them.
    expect(groupsOf(h.settings, 'PreToolUse').slice(0, NOT_OURS.length + 1)).toEqual(developersHooks()['PreToolUse'])
    expect(groupsOf(h.settings, 'Notification')).toEqual([])
    expect(Object.hasOwn(readJson(h.settings)['hooks'] as object, 'Notification')).toBe(true)
    expect(r.out).not.toMatch(/kept as it is/)
    ok(h.run(['uninstall', '--yes']))
    expect(readJson(h.settings)['hooks']).toEqual(developersHooks())
    expect(scriptsHere(h.home)).toEqual([])
  }, 180_000)

  it('the same commands put there after the install stay through uninstall', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings) as { hooks: Record<string, Group[]> }
    data.hooks['PreToolUse']!.push(...developersHooks()['PreToolUse']!)
    data.hooks['Notification'] = []
    writeJson(h.settings, data)
    ok(h.run(['uninstall', '--yes']))
    expect(readJson(h.settings)['hooks']).toEqual(developersHooks())
  }, 180_000)

  // The Codex on PATH reads the file (install asks it): 0.167.0 is the oldest install writes hooks for.
  const codex = /(\d+)\.(\d+)\.\d+/.exec(spawnSync('codex', ['--version'], { encoding: 'utf8', shell: !posix }).stdout ?? '')
  it.skipIf(codex === null || (codex[1] === '0' && Number(codex[2]) < 167))('the same commands stay in Codex\'s hooks file, through install and uninstall', () => {
    const h = mkHome()
    const file = join(h.home, '.codex', 'hooks.json')
    mkdirSync(join(h.home, '.codex'), { recursive: true })
    const theirs = { PreToolUse: developersHooks()['PreToolUse']! }
    writeJson(file, { hooks: theirs })
    const r = ok(h.run(['install', '--yes', '--agent', 'codex']))
    expect(scriptsNamed(file), r.out).toBeGreaterThan(5)
    expect(groupsOf(file, 'PreToolUse').slice(0, theirs.PreToolUse.length)).toEqual(theirs.PreToolUse)
    ok(h.run(['uninstall', '--yes', '--agent', 'codex']))
    expect(readJson(file)).toEqual({ hooks: theirs })
  }, 180_000)

  it.skipIf(codex === null || (codex[1] === '0' && Number(codex[2]) < 167))('a line in Codex\'s hooks file that names one of the scripts: said by install and uninstall, and that script stays', () => {
    const h = mkHome()
    const file = join(h.home, '.codex', 'hooks.json')
    mkdirSync(join(h.home, '.codex'), { recursive: true })
    const line = `"${join(h.home, '.claude', 'hooks', posix ? 'tc-post-tool-use' : 'tc-post-tool-use.cmd').replace(/\\/g, '/')}" --client codex; ~/bin/mine.sh`
    const theirs = { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: line }] }] }
    writeJson(file, { hooks: theirs })
    expect(ok(h.run(['install', '--yes'])).out).toContain(`PostToolUse: ${line} — it names treecontext's hook, but install did not write that line`)
    // A second run finds the line where the first left it, though nothing else of treecontext's names Codex.
    for (const again of [false, true]) {
      if (again) rmSync(join(h.home, '.codex', 'config.toml'), { force: true })
      const gone = h.run(['uninstall', '--yes'])
      expect(gone.status, gone.out).not.toBe(0)
      expect(gone.out).toContain(`Codex CLI: left as it is in ${file}, PostToolUse: ${line}`)
      expect(readJson(file)).toEqual({ hooks: theirs })
    }
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))).toEqual(['tc-post-tool-use'])
    expect(readJson(h.settings)['hooks']).toEqual({})
  }, 180_000)

  it.skipIf(!posix || process.getuid?.() === 0 || codex === null || (codex[1] === '0' && Number(codex[2]) < 167))('such a line where install may not write Codex\'s hooks file: no run says that treecontext\'s own entry is beside it', () => {
    const h = mkHome()
    const file = join(h.home, '.codex', 'hooks.json')
    mkdirSync(join(h.home, '.codex'), { recursive: true })
    writeJson(file, { hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/bin/after.sh && treecontext hook stop' }] }] } })
    chmodSync(file, 0o444)
    const r = h.run(['install', '--yes', '--agent', 'codex'])
    expect(r.status, r.out).not.toBe(0)
    expect(scriptsNamed(file)).toBe(0)
    expect(r.out).not.toMatch(/own entry is beside it/)
  }, 180_000)

  it('a line of the developer\'s that runs treecontext\'s hook beside a command of theirs is kept whole and said, and its script stays', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const script = join(h.home, '.claude', 'hooks', posix ? 'tc-stop' : 'tc-stop.cmd').replace(/\\/g, '/')
    const lines = ['~/bin/after.sh && treecontext hook stop', `"${script}"; ~/bin/mine.sh`]
    const theirs = lines.map((command) => ({ hooks: [{ type: 'command', command }] }))
    const data = readJson(h.settings) as { hooks: Record<string, Group[]> }
    data.hooks['Stop']!.push(...theirs)
    writeJson(h.settings, data)

    const again = ok(h.run(['install', '--yes', '--force']))
    const commands = groupsOf(h.settings, 'Stop').flatMap((g) => (g!.hooks as Array<{ command: string }>).map((x) => x.command))
    expect(commands.filter((c) => lines.includes(c))).toEqual(lines)
    expect(commands).toHaveLength(lines.length + 1)
    expect(scriptsNamed(h.settings)).toBe(BLOCK_COMMANDS + 1)
    for (const l of lines) expect(again.out).toContain(`Stop: ${l} — it names treecontext's hook, but install did not write that line; treecontext's own entry is beside it, so that hook may run twice`)

    const gone = h.run(['uninstall', '--yes'])
    expect(gone.status, gone.out).not.toBe(0)
    expect(gone.out).toMatch(/Uninstall incomplete/)
    for (const l of lines) expect(gone.out).toContain(`Stop: ${l} — it names treecontext's hook, but install did not write that line, so uninstall does not take it out`)
    expect(readJson(h.settings)['hooks']).toEqual({ Stop: theirs })
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))).toEqual(['tc-stop'])
    expect(mcpHere(h.home)).toBe(false)

    // Their part taken out by hand, as the line asks: the next uninstall finishes.
    writeJson(h.settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/bin/after.sh' }] }] } })
    ok(h.run(['uninstall', '--yes']))
    expect(scriptsHere(h.home)).toEqual([])
  }, 180_000)
})

/** The row of doctor's report that begins with `start`, its `fix:` line with it; '' where there is none. */
function doctorRow(out: string, start: string): string {
  const lines = out.split('\n')
  const at = lines.findIndex((l) => l.replace(/^\[\w+\]\s+/, '').startsWith(start))
  return at < 0 ? '' : /^\s+fix: /.test(lines[at + 1] ?? '') ? `${lines[at]}\n${lines[at + 1]}` : lines[at]!
}

describe('D1855: doctor says when no hook is wired', () => {
  const NONE: Array<[string, (settings: string) => void, RegExp]> = [
    ['the settings file is gone', (p) => rmSync(p), /settings\.json is not there\)/],
    ['the file holds the developer\'s hooks alone', (p) => writeJson(p, { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash ~/x.sh' }] }] } }), /settings\.json holds none of treecontext's\)/],
    ['the file does not parse', (p) => writeFileSync(p, '{"hooks": {'), /settings\.json does not parse\)/],
  ]
  for (const [name, change, words] of NONE) {
    it(`${name}: the row and the indexer's row warn, and neither says hooks installed`, () => {
      const h = mkHome()
      ok(h.run(['install', '--yes']))
      change(h.settings)
      const out = h.run(['doctor']).out
      const row = doctorRow(out, 'Claude Code: MCP ')
      expect(row).toMatch(/^\[warn\]/)
      expect(row).toMatch(/no hook wired \(/)
      expect(row).toMatch(words)
      expect(row).not.toMatch(/hooks installed/)
      expect(row).toContain('fix: treecontext install --force --agent claude')
      expect(doctorRow(out, 'Conversation indexer: ')).toMatch(/^\[warn\] .*no capture hook of Claude Code is wired.*\n\s+fix: treecontext install --force --agent claude/)
      // Said once: no second row for the session start alone.
      expect(doctorRow(out, 'Claude Code: re-orientation hooks')).toBe('')
    }, 180_000)
  }

  it('hooks and scripts both taken out (uninstall --hooks-only): the row says hooks missing, and the indexer\'s row warns too', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    ok(h.run(['uninstall', '--yes', '--hooks-only']))
    const out = h.run(['doctor']).out
    expect(doctorRow(out, 'Claude Code: MCP ')).toMatch(/^\[warn\] .*hooks missing/)
    expect(doctorRow(out, 'Conversation indexer: ')).toMatch(/^\[warn\]/)
  }, 180_000)

  it('hooks wired in another settings file Claude Code reads there: no false alarm', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings)
    // The project doctor runs in is the scratch home: its local settings file.
    writeJson(join(h.home, '.claude', 'settings.local.json'), { hooks: data['hooks'] })
    delete data['hooks']
    writeJson(h.settings, data)
    const out = h.run(['doctor']).out
    expect(out).not.toMatch(/no hook wired/)
    expect(doctorRow(out, 'Conversation indexer: ')).toMatch(/^\[ok\]/)
  }, 180_000)

  it('`hooks` that is no object: install fails and does not say it is complete, a dry run too, and doctor names the file and what to do by hand', () => {
    const h = mkHome()
    writeJson(h.settings, { hooks: [] })
    for (const args of [['install', '--yes'], ['install', '--yes', '--dry-run']]) {
      const r = h.run(args)
      expect(r.status, r.out).not.toBe(0)
      expect(r.out).toMatch(/Install incomplete: Claude Code could not be wired/)
      expect(r.out).not.toMatch(/Install complete/)
    }
    const row = doctorRow(h.run(['doctor']).out, 'Claude Code: MCP ')
    expect(row).toMatch(/^\[warn\] .*settings\.json: "hooks" is a list, where Claude Code reads an object of events, so install writes nothing there/)
    expect(row).toMatch(/fix: correct "hooks" in .*settings\.json by hand, then run treecontext install --agent claude/)
    expect(readJson(h.settings)).toEqual({ hooks: [] })
  }, 180_000)
})

describe('D1856: doctor blames no hook of the developer\'s for the letters tc-', () => {
  const THEIRS = ['bash ~/opt/etc-tools/greet.sh', '~/bin/tc-notes --lint', 'rustc-wrapper --check x', '/usr/local/bin/tc-notes']
  it('four commands of the developer\'s that hold tc-: the row is ok, and a script of treecontext\'s that is gone is still named', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings) as { hooks: Record<string, Group[]> }
    data.hooks['Stop']!.push(...THEIRS.map((command) => ({ hooks: [{ type: 'command', command }] })))
    writeJson(h.settings, data)
    const row = doctorRow(h.run(['doctor']).out, 'Claude Code: MCP ')
    expect(row).toMatch(/^\[ok\] .*hooks installed/)
    expect(row).not.toMatch(/will not run|capture records nothing/)
    // The grade itself still stands: a command of treecontext's under a home that is gone.
    data.hooks['Stop']!.push({ hooks: [{ type: 'command', command: 'exec "/nowhere/.claude/hooks/tc-stop" --client claude-code' }] })
    writeJson(h.settings, data)
    expect(doctorRow(h.run(['doctor']).out, 'Claude Code: MCP ')).toMatch(/^\[warn\] .*1 hook command will not run \(names a script that is not there\)/)
  }, 180_000)

  it('the same in a settings file of CCS: a hook of the developer\'s is no dead one, and does not pass for treecontext\'s', () => {
    const h = mkHome()
    const shared = join(h.home, '.ccs', 'shared', 'settings.json')
    mkdirSync(join(h.home, '.ccs', 'shared'), { recursive: true })
    writeJson(shared, { hooks: { Stop: THEIRS.map((command) => ({ hooks: [{ type: 'command', command }] })) } })
    ok(h.run(['install', '--yes']))
    expect(doctorRow(h.run(['doctor']).out, 'CCS: ')).toMatch(/^\[ok\] .*hooks synced$/)
    writeJson(shared, { hooks: { Stop: THEIRS.map((command) => ({ hooks: [{ type: 'command', command }] })) } })
    expect(doctorRow(h.run(['doctor']).out, 'CCS: ')).toMatch(/^\[warn\] .*hooks not synced\n\s+fix: treecontext install$/)
  }, 180_000)
})

describe('D1858: a reinstall writes only what changes, and replaces that whole', () => {
  /** Every file under the home with its identity, its moment and its bytes; the run's own debug logs left out. */
  function filesOf(home: string): Map<string, string> {
    const out = new Map<string, string>()
    for (const e of readdirSync(home, { recursive: true, withFileTypes: true })) {
      const p = join(e.parentPath, e.name)
      if (!e.isFile() || p.includes(join('.treecontext', 'logs'))) continue
      const st = statSync(p, { bigint: true })
      out.set(p, `${st.ino} ${st.mtimeNs} ${readFileSync(p).toString('base64')}`)
    }
    return out
  }
  const WATCH = join(import.meta.dirname, '..', 'helpers', 'watch-writes.cjs')
  /** Install once more, and say how it changed each of the files named. */
  function watchedInstall(h: Home, args: string[] = []): { out: string; changes: (path: string) => Array<{ how: string; there: boolean }> } {
    const log = join(h.home, 'writes.log')
    rmSync(log, { force: true })
    const r = ok(h.run(['install', '--yes', ...args], { NODE_OPTIONS: `--require "${WATCH.replace(/\\/g, '/')}"`, TC_WATCH_WRITES: log }))
    const all = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { how: string; path: string; there: boolean }) : []
    expect(all.length, 'the watch saw no write at all').toBeGreaterThan(0)
    return { out: r.out, changes: (path) => all.filter((c) => c.path === path).map(({ how, there }) => ({ how, there })) }
  }
  const REPLACED_WHOLE = [{ how: 'rename', there: true }]

  for (const args of [[], ['--force']]) {
    it(`install ${args.join(' ')} again over an install nothing changed: no file is written, and it says so`, () => {
      const h = mkHome()
      ok(h.run(['install', '--yes']))
      const before = filesOf(h.home)
      expect(before.size).toBeGreaterThan(18)
      const r = ok(h.run(['install', '--yes', ...args]))
      const after = filesOf(h.home)
      expect([...after.keys()].filter((p) => after.get(p) !== before.get(p))).toEqual([])
      expect([...before.keys()].filter((p) => !after.has(p))).toEqual([])
      expect(r.out).not.toMatch(/\[(updated|created)/)
      expect(r.out.match(/hooks: .*tc-[a-z-]+(\.cmd)? \[unchanged\]/g)).toHaveLength(14)
      expect(r.out).toMatch(/tc-mcp-serve(\.cmd)? \[unchanged\]/)
      expect(r.out).toMatch(/hooks: .*settings\.json \[unchanged\]/)
    }, 180_000)
  }

  it('scripts and settings an earlier build wrote: each is replaced in one step, never cut in place and never gone', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const hooks = join(h.home, '.claude', 'hooks')
    const files = readdirSync(hooks).filter((n) => n.startsWith('tc-')).map((n) => join(hooks, n))
    expect(files).toHaveLength(15)
    // An install from before the record: nothing says whether these bytes were edited, so each is copied (D1890).
    forgetRecord(h.home)
    for (const f of files) writeFileSync(f, `${readFileSync(f, 'utf8')}\n`)
    const data = readJson(h.settings) as { hooks: Record<string, unknown> }
    delete data.hooks['Stop']
    writeJson(h.settings, data)
    const { out, changes } = watchedInstall(h)
    for (const f of [...files, h.settings]) expect(changes(f), f).toEqual(REPLACED_WHOLE)
    expect(out.match(/tc-[a-z-]+(\.cmd)? \[updated — the file is from an earlier install/g)).toHaveLength(15)
    expect(scriptsNamed(h.settings)).toBe(BLOCK_COMMANDS)
  }, 180_000)

  it('one script edited and one that lost its executable bit: those two are put right, the rest stay unwritten, and the modes of the developer\'s stay', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const script = (n: string): string => join(h.home, '.claude', 'hooks', posix ? n : `${n}.cmd`)
    const good = readFileSync(script('tc-stop'), 'utf8')
    writeFileSync(script('tc-stop'), `${good}\nREM mine\n`)
    chmodSync(script('tc-stop'), 0o700)
    chmodSync(script('tc-session-start'), 0o600)
    const { out, changes } = watchedInstall(h)
    expect(readFileSync(script('tc-stop'), 'utf8')).toBe(good)
    expect(changes(script('tc-stop'))).toEqual(REPLACED_WHOLE)
    expect(out).toMatch(/tc-stop(\.cmd)? \[updated — /)
    expect(changes(script('tc-post-tool-use'))).toEqual([])
    if (posix) {
      expect(modeOf(script('tc-stop'))).toBe(0o700)
      expect(modeOf(script('tc-session-start'))).toBe(0o755)
      expect(out).toMatch(/tc-session-start \[updated\]/)
    }
  }, 180_000)

  it('settings that say the same in the developer\'s own words are left as they are: a comment, their order, their spacing', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings)
    const text = `// my settings\n${JSON.stringify(Object.fromEntries(Object.entries(data).reverse()), null, 4)}\n`
    writeFileSync(h.settings, text)
    expect(ok(h.run(['install', '--yes'])).out).toMatch(/hooks: .*settings\.json \[unchanged\]/)
    expect(readFileSync(h.settings, 'utf8')).toBe(text)
  }, 180_000)

  it('the copy of ~/.claude.json is taken before a write that changes it, and not on a run that leaves it alone', () => {
    const h = mkHome()
    const config = join(h.home, '.claude.json')
    writeJson(config, { projects: { '/work': { seen: true } } })
    const first = readFileSync(config, 'utf8')
    ok(h.run(['install', '--yes']))
    expect(readFileSync(`${config}.treecontext-backup`, 'utf8')).toBe(first)
    ok(h.run(['install', '--yes']))
    expect(readFileSync(`${config}.treecontext-backup`, 'utf8'), 'the copy worth having is replaced by install\'s own output').toBe(first)
  }, 180_000)
})

// The platform is said to be Windows and the refusal is made here: what a
// real Windows answers, and for how long, only a run there shows.
describe('D1932: a refused rename never leaves the developer with neither file', () => {
  const MINE = '# My own notes\nnever lose these\n'
  const SETTINGS = JSON.stringify({ theme: 'dark', env: { MINE: '1' } })
  const WRITERS: Array<[string, string, string, (file: string) => void, string]> = [
    ['an instructions file', 'AGENTS.md', MINE, (f) => { upsertInstructions(f, false, false) }, 'treecontext'],
    ['a settings file', 'settings.json', SETTINGS, (f) => { upsertClaudeSettingsHooks(f, false, '2.1.358') }, 'tc-stop'],
    ['a hooks file of another client', 'hooks.json', '{"mine":1}', (f) => { writeAtomic(f, '{"mine":1,"new":2}', 0o600) }, '"new":2'],
    ['ccr\'s configuration', 'config.json', '{"mine":1}', (f) => { applyWire({ configPath: f, content: '{"mine":1,"new":2}', backedUpTo: null } as Parameters<typeof applyWire>[0]) }, '"new":2'],
  ]
  /** One write over `seed` with the first `refusals` renames onto it refused: what was thrown, the renames tried, whether the file was ever gone at one, and what is left. */
  function refused(platform: NodeJS.Platform, code: string, refusals: number, file: string, seed: string, act: (file: string) => void): { threw: string | undefined; tries: number; gone: boolean; left: string[]; text: string | null } {
    const dir = mkdtempSync(join(tmpdir(), 'tc-r1-')); dirs.push(dir)
    const path = join(dir, file)
    writeFileSync(path, seed)
    const real = fs.renameSync, was = Object.getOwnPropertyDescriptor(process, 'platform')!
    let tries = 0, gone = false, threw: string | undefined
    fs.renameSync = ((from: string, to: string) => {
      if (to === path) {
        tries++
        if (!existsSync(path)) gone = true
        if (tries <= refusals) throw Object.assign(new Error(`${code}: rename`), { code })
      }
      real(from, to)
    }) as typeof fs.renameSync
    syncBuiltinESMExports()
    Object.defineProperty(process, 'platform', { ...was, value: platform })
    try { act(path) } catch (e) { threw = (e as NodeJS.ErrnoException).code } finally {
      Object.defineProperty(process, 'platform', was)
      fs.renameSync = real
      syncBuiltinESMExports()
    }
    return { threw, tries, gone, left: readdirSync(dir), text: existsSync(path) ? readFileSync(path, 'utf8') : null }
  }

  for (const [what, file, seed, act, sign] of WRITERS) {
    it(`${what}, on Windows: refused once, the new text is there; refused every time, the old file is as it was and nothing is left beside it`, () => {
      for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
        const once = refused('win32', code, 1, file, seed, act)
        expect(once, code).toMatchObject({ threw: undefined, tries: 2, gone: false, left: [file] })
        expect(once.text).toContain(sign)
      }
      const from = performance.now()
      const always = refused('win32', 'EPERM', Infinity, file, seed, act)
      expect(performance.now() - from, 'the tries are spread over about half a second').toBeGreaterThanOrEqual(600)
      expect(always).toEqual({ threw: 'EPERM', tries: 6, gone: false, left: [file], text: seed })
    })
    it(`${what}: a refusal of another kind, or on another system, is not tried again, and the old file is as it was`, () => {
      expect(refused('win32', 'ENOSPC', Infinity, file, seed, act)).toEqual({ threw: 'ENOSPC', tries: 1, gone: false, left: [file], text: seed })
      expect(refused('linux', 'EPERM', Infinity, file, seed, act)).toEqual({ threw: 'EPERM', tries: 1, gone: false, left: [file], text: seed })
    })
  }

  // `ccr wire --force` over a file that does not parse keeps the file under a
  // name of its own first: no refusal, at whichever step, loses its text.
  const BROKEN = '{ "mine": 1, ]'
  function wiredOverBroken(refusals: number, before: (dir: string) => void = () => {}): { threw: string | undefined; files: Record<string, string> } {
    const dir = mkdtempSync(join(tmpdir(), 'tc-r1-')); dirs.push(dir)
    const cfg = join(dir, 'config.json')
    writeFileSync(cfg, BROKEN)
    const plan = planWire({ panePaths: ['/store/sidecar.json'], configPath: cfg, home: dir, force: true })
    expect(plan.backedUpTo).toBe(`${cfg}.bak`)
    before(dir)
    const real = fs.renameSync, was = Object.getOwnPropertyDescriptor(process, 'platform')!
    let tries = 0, threw: string | undefined
    fs.renameSync = ((from: string, to: string) => {
      if (++tries <= refusals) throw Object.assign(new Error('EBUSY: rename'), { code: 'EBUSY' })
      real(from, to)
    }) as typeof fs.renameSync
    syncBuiltinESMExports()
    Object.defineProperty(process, 'platform', { ...was, value: 'win32' })
    try { applyWire(plan) } catch (e) { threw = (e as Error).message } finally {
      Object.defineProperty(process, 'platform', was)
      fs.renameSync = real
      syncBuiltinESMExports()
    }
    return { threw, files: Object.fromEntries(readdirSync(dir).map((n) => [n, readFileSync(join(dir, n), 'utf8')])) }
  }

  it('ccr\'s configuration that does not parse, wired with --force: its text is kept whichever rename is refused', () => {
    for (const refusals of [0, 1]) {
      const { threw, files } = wiredOverBroken(refusals)
      expect(threw, String(refusals)).toBeUndefined()
      expect(Object.keys(files).sort(), String(refusals)).toEqual(['config.json', 'config.json.bak'])
      expect(files['config.json.bak']).toBe(BROKEN)
      expect(files['config.json']).toContain('/store/sidecar.json')
    }
    const always = wiredOverBroken(Infinity)
    expect(always.threw).toContain('EBUSY')
    expect(always.files).toEqual({ 'config.json': BROKEN, 'config.json.bak': BROKEN })
  })

  it('ccr\'s configuration that does not parse and cannot be kept aside: nothing is written, and the error says so', () => {
    // Another program took the name between the look and the copy.
    const { threw, files } = wiredOverBroken(0, (dir) => writeFileSync(join(dir, 'config.json.bak'), 'another\'s'))
    expect(files).toEqual({ 'config.json': BROKEN, 'config.json.bak': 'another\'s' })
    expect(threw).toMatch(/could not be kept aside as .*config\.json\.bak \(EEXIST\); nothing was written/)
  })
})

describe('D1859: a broken global config.toml is kept, each one, and said', () => {
  const broken = (n: number): string => `# broken ${n}\n[server\nmax_store_bytes = ${n}\n`
  it('three broken files over three installs: three copies, each named by its run, the first as config.toml.corrupt', () => {
    const h = mkHome()
    const dir = join(h.home, '.treecontext')
    const config = join(dir, 'config.toml')
    mkdirSync(dir, { recursive: true })
    const named = [1, 2, 3].map((n) => {
      writeFileSync(config, broken(n))
      const dry = ok(h.run(['install', '--yes', '--dry-run'])).out
      expect(dry).toMatch(/config\.toml \[dry-run — it does not parse as TOML; install would keep it as it is at .*config\.toml\.corrupt/)
      expect(readFileSync(config, 'utf8')).toBe(broken(n))
      const out = ok(h.run(['install', '--yes'])).out
      expect(readFileSync(config, 'utf8')).toMatch(/^capture = true$/m)
      return /config\.toml \[created — it did not parse as TOML, .*back at the defaults; the file as it was is at (.*)\]/.exec(out)?.[1] ?? `not named:\n${out}`
    })
    expect(named[0]).toBe(`${config}.corrupt`)
    expect(new Set(named).size).toBe(3)
    expect(named.map((p) => readFileSync(p, 'utf8'))).toEqual([1, 2, 3].map(broken))
    expect(readdirSync(dir).filter((n) => n.startsWith('config.toml.'))).toHaveLength(3)
  }, 180_000)

  it.skipIf(!posix)('one that is a link stays a link: the copy is beside it, and the fresh file where it points', () => {
    const h = mkHome()
    const config = join(h.home, '.treecontext', 'config.toml')
    const target = join(h.home, 'dotfiles', 'treecontext.toml')
    for (const d of ['.treecontext', 'dotfiles']) mkdirSync(join(h.home, d))
    writeFileSync(target, broken(7))
    symlinkSync(join('..', 'dotfiles', 'treecontext.toml'), config)
    expect(ok(h.run(['install', '--yes'])).out).toContain(`the file as it was is at ${config}.corrupt]`)
    expect(readFileSync(`${config}.corrupt`, 'utf8')).toBe(broken(7))
    expect(readlinkSync(config)).toBe(join('..', 'dotfiles', 'treecontext.toml'))
    expect(readFileSync(target, 'utf8')).toMatch(/^capture = true$/m)
  }, 180_000)

  it.skipIf(!posix || process.getuid?.() === 0)('one that cannot be kept aside is left as it is, and the run says so', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const dir = join(h.home, '.treecontext')
    writeFileSync(join(dir, 'config.toml'), broken(9))
    writeFileSync(join(dir, 'config.toml.corrupt'), broken(8))
    chmodSync(dir, 0o500)
    let out: string
    try { out = h.run(['install', '--yes']).out } finally { chmodSync(dir, 0o700) }
    expect(out).toMatch(/config\.toml \[skipped — unparseable config could not be side-filed; left untouched\]/)
    expect(readFileSync(join(dir, 'config.toml'), 'utf8')).toBe(broken(9))
    expect(readFileSync(join(dir, 'config.toml.corrupt'), 'utf8')).toBe(broken(8))
  }, 180_000)
})

describe('D1859: an uninstall with no install record at all names what it leaves', () => {
  const CLAUDE_FOUR = ['status', 'query', 'export', 'insert'].map((t) => `mcp__treecontext__treecontext_${t}`)
  const NOT_THERE = "Uninstall incomplete: install's record is not there, so what it would have named was left: see the warning above."
  const endOf = (r: CliSpawnResult): string[] => r.stdout.split('\n').filter((l) => /^(Uninstall (in)?complete|Nothing to uninstall)/.test(l))
  const warnings = (r: CliSpawnResult): string[] => r.stderr.split('\n').filter((l) => l.startsWith('[warn]'))
  const withAgy = (h: Home): string => {
    mkdirSync(join(h.home, '.gemini', 'antigravity-cli'), { recursive: true })
    return join(h.home, '.gemini', 'antigravity-cli', 'settings.json')
  }
  const forgetAll = (h: Home): void => rmSync(join(h.home, '.treecontext'), { recursive: true })

  it('names only what each file holds, for the clients in its scope, in a dry run too, and removes none of it', () => {
    const h = mkHome()
    const agy = withAgy(h)
    ok(h.run(['install', '--yes']))
    forgetAll(h)
    // The developer took two of the four out of Claude Code's file by hand.
    const settings = readJson(h.settings)
    writeJson(h.settings, { ...settings, permissions: { allow: ['Bash(ls)', CLAUDE_FOUR[0]!, CLAUDE_FOUR[3]!] } })
    const claudeLine = `  Claude Code: ${h.settings} — the permissions.allow rules ${CLAUDE_FOUR[0]!} and ${CLAUDE_FOUR[3]!}, and "idleCompaction": false`

    const one = ok(h.run(['uninstall', '--yes', '--dry-run', '--agent', 'agy']))
    expect(one.stderr).toContain(`  Antigravity CLI: ${agy} — the permissions.allow rules mcp(treecontext/treecontext_status), `)
    expect(one.stderr.split('\n').filter((l) => l.startsWith('  Claude Code: '))).toEqual([])
    const dry = ok(h.run(['uninstall', '--yes', '--dry-run']))
    expect(dry.stderr.split('\n')).toContain(claudeLine)
    expect(endOf(dry)).toEqual([`${NOT_THERE} (dry-run)`])

    const run = ok(h.run(['uninstall', '--yes']))
    expect(run.stderr).toContain(`[warn] treecontext's install record ${join(h.home, '.treecontext', 'install-state.db')} is not there.`)
    expect(run.stderr.split('\n')).toContain(claudeLine)
    expect(endOf(run)).toEqual([NOT_THERE])
    expect(readJson(h.settings)['permissions']).toEqual({ allow: ['Bash(ls)', CLAUDE_FOUR[0], CLAUDE_FOUR[3]] })
    expect(readJson(h.settings)['idleCompaction']).toBe(false)
  }, 180_000)

  it('a key install wrote beside no approvals is named by the hooks beside it; one in a home install never saw is not', () => {
    const wired = mkHome()
    ok(wired.run(['install', '--yes', '--no-tool-approvals']))
    forgetAll(wired)
    const run = ok(wired.run(['uninstall', '--yes']))
    expect(run.stderr.split('\n')).toContain(`  Claude Code: ${wired.settings} — "idleCompaction": false`)
    expect(endOf(run)).toEqual([NOT_THERE])
    expect(warnings(run)).toHaveLength(2)

    const never = mkHome()
    writeJson(never.settings, { idleCompaction: false, permissions: { allow: ['Bash(ls)'] } })
    const quiet = ok(never.run(['uninstall', '--yes']))
    expect(warnings(quiet)).toEqual([])
    expect(endOf(quiet)).toEqual(['Nothing to uninstall.'])
  }, 180_000)

  it("an older build's record is a record: what it names is taken back, and nothing is said to be left", () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const doc = readRecord(h.home)
    forgetRecord(h.home)
    writeJson(legacyRecordPath(h.home), doc)
    const run = ok(h.run(['uninstall', '--yes']))
    expect(endOf(run)).toEqual(['Uninstall complete.'])
    expect(warnings(run)).toEqual([])
    expect(readJson(h.settings)['permissions']).toBeUndefined()
  }, 180_000)
})

describe("D1758 beside D1853: install's record alone still names a profile to uninstall", () => {
  it('a profile whose hooks the developer took out by hand: its MCP entry and skill go from a shell without its folder too', () => {
    const h = mkHome()
    rmSync(join(h.home, '.claude', 'projects'), { recursive: true })
    const profile = join(h.home, 'profile')
    mkdirSync(join(profile, 'projects'), { recursive: true })
    ok(h.run(['install', '--yes', '--no-tool-approvals'], { CLAUDE_CONFIG_DIR: profile }))
    const settings = join(profile, 'settings.json')
    const skill = join(profile, 'skills', 'treecontext-reference')
    const entry = (): unknown => ((readJson(join(profile, '.claude.json'))['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']
    expect(scriptsNamed(settings)).toBe(BLOCK_COMMANDS)
    expect(entry()).toBeDefined()
    expect(existsSync(skill)).toBe(true)
    const { hooks: _hooks, ...rest } = readJson(settings)
    writeJson(settings, rest)
    ok(h.run(['uninstall', '--yes']))
    expect(entry()).toBeUndefined()
    expect(existsSync(skill)).toBe(false)
  }, 180_000)
})

// ── Round 1 of the unit's review (docs/build/beta.6/review-u30-install-fixes.md) ──

/** Antigravity CLI 1.5.3 beside the home's Claude Code: its hooks file, and its `agy` (a stand-in for `--version` alone). */
function withAgyHere(h: Home): string {
  writeFakeAgy(join(h.home, 'client-bin'), '1.5.3')
  mkdirSync(join(h.home, '.gemini', 'config'), { recursive: true })
  return join(h.home, '.gemini', 'config', 'hooks.json')
}
/** The command of one of treecontext's scripts in this home, as a developer may write it into a line of their own. */
const scriptIn = (h: Home, name: string): string => join(h.home, '.claude', 'hooks', posix ? name : `${name}.cmd`).replace(/\\/g, '/')

describe('D1854: a line of the developer\'s in Antigravity CLI\'s hooks file that names a hook of treecontext\'s', () => {
  /** The developer's own named hook, a line on an event agy keeps flat and one on the event it groups by a matcher. */
  function theirs(h: Home): { mine: Record<string, unknown[]>; lines: Array<[string, string]> } {
    const stop = `"${scriptIn(h, 'tc-agy')}" Stop --client agy; ~/bin/mine.sh`
    const tool = `~/bin/before.sh && "${scriptIn(h, 'tc-agy')}" PostToolUse --client agy`
    return {
      mine: { Stop: [{ type: 'command', command: stop }, { type: 'command', command: '~/bin/other.sh' }], PostToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: tool }] }] },
      lines: [['Stop', stop], ['PostToolUse', tool]],
    }
  }

  it('install names each, uninstall names each and is not complete until they are gone, a second run too, and the script stays as long', () => {
    const h = mkHome()
    const file = withAgyHere(h)
    const { mine, lines } = theirs(h)
    writeJson(file, { mine })
    for (const args of [['install', '--yes', '--dry-run'], ['install', '--yes'], ['install', '--yes']]) {
      const { out } = ok(h.run(args))
      for (const [event, line] of lines) expect(out, args.join(' ')).toContain(`  hooks: kept as it is in ${file}, the named hook "mine", ${event}: ${line} — it names treecontext's hook, but install did not write that line; treecontext's own entry is beside it, so that hook may run twice`)
      expect(out.match(/kept as it is in/g)).toHaveLength(2)
    }
    expect(Object.keys(readJson(file))).toEqual(['mine', 'treecontext'])

    for (const args of [['uninstall', '--yes', '--dry-run'], ['uninstall', '--yes'], ['uninstall', '--yes']]) {
      const gone = h.run(args)
      expect(gone.status, gone.out).not.toBe(0)
      expect(gone.out).toMatch(/Uninstall incomplete/)
      for (const [event, line] of lines) expect(gone.out, args.join(' ')).toContain(`Antigravity CLI: left as it is in ${file}, the named hook "mine", ${event}: ${line} — it names treecontext's hook, but install did not write that line, so uninstall does not take it out`)
    }
    expect(readJson(file)).toEqual({ mine })
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))).toEqual(['tc-agy'])

    // Their part taken out by hand, as the line asks: the next uninstall finishes.
    writeJson(file, { mine: { Stop: [{ type: 'command', command: '~/bin/mine.sh' }] } })
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Uninstall complete\./)
    expect(scriptsHere(h.home)).toEqual([])
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Nothing to uninstall\./)
  }, 240_000)

  it('uninstall naming Claude Code alone says why the script such a line names stays', () => {
    const h = mkHome()
    const file = withAgyHere(h)
    const { mine, lines } = theirs(h)
    writeJson(file, { mine })
    ok(h.run(['install', '--yes']))
    // With treecontext's own named hook still there every script stays, and that refusal says so by itself.
    const kept = h.run(['uninstall', '--yes', '--agent', 'claude', '--dry-run'])
    expect(kept.out).toMatch(/refused — kept the Claude Code hook scripts/)
    expect(kept.out).not.toMatch(/left as it is in/)
    expect(h.run(['uninstall', '--yes', '--agent', 'agy']).status).not.toBe(0)
    const gone = h.run(['uninstall', '--yes', '--agent', 'claude'])
    expect(gone.status, gone.out).not.toBe(0)
    expect(gone.out).toContain(`Claude Code: left as it is in ${file}, the named hook "mine", Stop: ${lines[0]![1]}`)
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))).toEqual(['tc-agy'])
  }, 240_000)
})

describe('D1854: a line that only says the words, and a script named by the home\'s short names', () => {
  it('in a home treecontext was never installed in, an echo and a comment that say its command are no reason for an uninstall to fail', () => {
    const h = mkHome()
    const hooks = { Stop: ['echo treecontext hook stop', '~/bin/mine.sh # treecontext hook stop'].map((command) => ({ hooks: [{ type: 'command', command }] })) }
    writeJson(h.settings, { hooks })
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Nothing to uninstall\./)
    const out = ok(h.run(['install', '--yes'])).out
    expect(out).not.toMatch(/kept as it is in/)
    ok(h.run(['uninstall', '--yes']))
    expect(readJson(h.settings)['hooks']).toEqual(hooks)
  }, 180_000)

  it('a script a line names by ~ or $HOME stays with the line, and no other does', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const theirs = ['~/.claude/hooks/tc-stop; ~/bin/mine.sh', '"$HOME/.claude/hooks/tc-session-end" | tee /tmp/log'].map((command) => ({ hooks: [{ type: 'command', command }] }))
    const data = readJson(h.settings) as { hooks: Record<string, Group[]> }
    data.hooks['Stop']!.push(...theirs)
    writeJson(h.settings, data)
    const gone = h.run(['uninstall', '--yes'])
    expect(gone.status, gone.out).not.toBe(0)
    expect(readJson(h.settings)['hooks']).toEqual({ Stop: theirs })
    expect(scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, '')).sort()).toEqual(['tc-session-end', 'tc-stop'])
  }, 180_000)
})

describe('D1855: doctor over a line of the developer\'s that names a hook of treecontext\'s', () => {
  for (const line of ['~/bin/after.sh && treecontext hook stop', 'cat ~/.claude/hooks/tc-stop']) {
    it(`"${line}" is the only one: the events nothing is wired on are named, and what each loses`, () => {
      const h = mkHome()
      ok(h.run(['install', '--yes']))
      writeJson(h.settings, { hooks: { Stop: [{ hooks: [{ type: 'command', command: line }] }] } })
      const out = h.run(['doctor']).out
      const row = doctorRow(out, 'Claude Code: capture events')
      expect(row).toMatch(/^\[warn\] .*not wired: .*PostToolUse \(no tool call is journaled\)/)
      expect(row).toContain('SessionStart (no session is registered and no re-orientation packet is shown)')
      expect(row).toMatch(/fix: treecontext install --force --agent claude/)
      // The one event the line stands on is not among them, and the main row does not say that nothing at all is wired.
      expect(row).not.toMatch(/ Stop \(/)
      expect(out).not.toMatch(/no hook wired/)
    }, 180_000)
  }

  it('in the place of treecontext\'s own entry for one event: that event is not said to be unwired', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings) as { hooks: Record<string, Group[]> }
    data.hooks['Stop'] = [{ hooks: [{ type: 'command', command: `~/bin/after.sh && "${scriptIn(h, 'tc-stop')}" --client claude-code` }] }]
    writeJson(h.settings, data)
    expect(doctorRow(h.run(['doctor']).out, 'Claude Code: capture events')).toBe('')
  }, 180_000)

  it('another program\'s script whose name holds that of one covers neither the session start on /clear nor the call record', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const data = readJson(h.settings) as { hooks: Record<string, Array<{ matcher?: string; hooks: unknown[] }>> }
    data.hooks['SessionStart'] = data.hooks['SessionStart']!.filter((g) => g.matcher !== 'clear' && g.matcher !== 'resume')
    data.hooks['SessionStart'].push(...['clear', 'resume'].map((matcher) => ({ matcher, hooks: [{ type: 'command', command: '/opt/tools/my-tc-session-start' }] })))
    for (const g of data.hooks['PreToolUse']!) g.matcher = 'mcp__treecontext__treecontext_insert'
    data.hooks['PreToolUse']!.push({ matcher: '*', hooks: [{ type: 'command', command: '/opt/tools/my-tc-call-record' }] })
    writeJson(h.settings, data)
    const out = h.run(['doctor']).out
    expect(doctorRow(out, 'Claude Code: re-orientation hooks')).toMatch(/^\[warn\] .*session-start is not wired on clear and resume/)
    expect(doctorRow(out, 'Claude Code: call record')).toMatch(/^\[warn\] .*has the matcher "mcp__treecontext__treecontext_insert", which does not match/)
  }, 180_000)
})

describe('D1853: uninstall asks every settings file it takes hooks out of, before anything is removed', () => {
  it.skipIf(!posix || process.getuid?.() === 0)('one that cannot be read: refused, and every hook and script stays', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const scripts = scriptsHere(h.home)
    chmodSync(h.settings, 0o000)
    let r: CliSpawnResult
    try { r = h.run(['uninstall', '--yes']) } finally { chmodSync(h.settings, 0o644) }
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toMatch(/Claude Code: refused — .*settings\.json cannot be read \(EACCES\); uninstall changed nothing of Claude Code's/)
    expect(scriptsNamed(h.settings)).toBe(BLOCK_COMMANDS)
    expect(scriptsHere(h.home)).toEqual(scripts)
    expect(mcpHere(h.home)).toBe(true)
  }, 180_000)

  it('a profile only install\'s record names, and a settings file of CCS\'s: each is named, and nothing goes', () => {
    const h = mkHome()
    const profile = join(h.home, 'profile')
    const ccs = join(h.home, '.ccs', 'shared')
    for (const d of [join(profile, 'projects'), ccs]) mkdirSync(d, { recursive: true })
    writeJson(join(ccs, 'settings.json'), {})
    ok(h.run(['install', '--yes']))
    ok(h.run(['install', '--yes'], { CLAUDE_CONFIG_DIR: profile }))
    const scripts = scriptsHere(h.home)
    const own = readFileSync(h.settings, 'utf8')
    for (const file of [join(profile, 'settings.json'), join(ccs, 'settings.json')]) {
      const good = readFileSync(file, 'utf8')
      expect(scriptsNamed(file), file).toBe(BLOCK_COMMANDS)
      writeFileSync(file, good.replace(/\}\s*$/, ''))
      const r = h.run(['uninstall', '--yes'])
      expect(r.status, r.out).not.toBe(0)
      expect(r.out).toContain(`Claude Code: refused — ${file} does not parse as a settings file`)
      expect(readFileSync(h.settings, 'utf8')).toBe(own)
      expect(scriptsHere(h.home)).toEqual(scripts)
      writeFileSync(file, good)
    }
  }, 240_000)
})

describe('D1858: what a reinstall says of the launcher and of an instructions file', () => {
  it('a launcher edited since install wrote it is put right, and the run names where the edited copy is', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const launcher = join(h.home, '.claude', 'hooks', posix ? 'tc-mcp-serve' : 'tc-mcp-serve.cmd')
    const good = readFileSync(launcher, 'utf8')
    writeFileSync(launcher, `${good}\nREM mine\n`)
    const { out } = ok(h.run(['install', '--yes']))
    const copy = /tc-mcp-serve(?:\.cmd)? \[updated — the file had been edited since install wrote it: your edited copy is kept at (.*)\]/.exec(out)?.[1]
    expect(copy, out).toBeDefined()
    expect(readFileSync(copy!, 'utf8')).toBe(`${good}\nREM mine\n`)
    expect(readFileSync(launcher, 'utf8')).toBe(good)
  }, 180_000)

  it('an instructions file a forced install finds right is left unwritten, and is not said to be updated', () => {
    const h = mkHome()
    withAgyHere(h)
    ok(h.run(['install', '--yes']))
    const file = join(h.home, '.gemini', 'GEMINI.md')
    const before = statSync(file, { bigint: true })
    const { out } = ok(h.run(['install', '--yes', '--force']))
    expect(out).toContain(`  instructions: ${file} [unchanged]`)
    const after = statSync(file, { bigint: true })
    expect([after.ino, after.mtimeNs]).toEqual([before.ino, before.mtimeNs])
  }, 180_000)
})

// ── Round 2 of the unit's review (docs/build/beta.6/review-u30-install-fixes-2.md) ──

describe('D1855: doctor where the settings spell the home another way than this run does', () => {
  it.skipIf(!posix)('a home reached through a link: the hooks run, and doctor says so', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const link = `${h.home}-link`; dirs.push(link)
    symlinkSync(h.home, link)
    const PATH = `${join(h.home, 'client-bin')}${delimiter}${process.env['PATH'] ?? ''}`
    const { out } = spawnCli(['doctor'], { home: link, cwd: link, env: { PATH } })
    expect(doctorRow(out, 'Claude Code: MCP ')).toMatch(/^\[ok\] .*hooks installed/)
    expect(doctorRow(out, 'Conversation indexer: ')).toMatch(/^\[ok\]/)
  }, 180_000)

  it('settings copied from another machine: the row says that the commands will not run, not that the file holds none', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const text = readFileSync(h.settings, 'utf8')
    writeFileSync(h.settings, text.replaceAll(JSON.stringify(h.home.replace(/\\/g, '/')).slice(1, -1), '/nowhere'))
    const row = doctorRow(h.run(['doctor']).out, 'Claude Code: MCP ')
    expect(row).toMatch(new RegExp(`^\\[warn\\] .*${BLOCK_COMMANDS} hook commands will not run`))
    expect(row).not.toMatch(/no hook wired/)
  }, 180_000)
})

describe('D1853: a script Antigravity CLI\'s hooks file still names stays, and is said', () => {
  const agyScripts = (h: Home): string[] => scriptsHere(h.home).map((n) => n.replace(/\.cmd$/, ''))

  it('a copy of treecontext\'s own command under a name of the developer\'s: install and uninstall name it, and its script goes once the copy is gone', () => {
    const h = mkHome()
    const file = withAgyHere(h)
    ok(h.run(['install', '--yes']))
    const [copy] = (readJson(file)['treecontext'] as { Stop: Array<{ command: string }> }).Stop
    const mine = { Stop: [copy] }
    writeJson(file, { ...readJson(file), mine })
    expect(ok(h.run(['install', '--yes'])).out).toContain(`kept as it is in ${file}, the named hook "mine", Stop: ${copy!.command} — `)
    for (const args of [['uninstall', '--yes', '--dry-run'], ['uninstall', '--yes'], ['uninstall', '--yes']]) {
      const gone = h.run(args)
      expect(gone.status, gone.out).not.toBe(0)
      expect(gone.out).toMatch(/Uninstall incomplete/)
      expect(gone.out).toContain(`Antigravity CLI: left as it is in ${file}, the named hook "mine", Stop: ${copy!.command} — uninstall takes out only the named hook "treecontext" that install wrote`)
      // The hook uninstall takes back is not among them, in a dry run either.
      expect(gone.out.match(/left as it is in/g)).toHaveLength(1)
    }
    expect(readJson(file)).toEqual({ mine })
    expect(agyScripts(h)).toEqual(['tc-agy'])
    writeJson(file, {})
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Uninstall complete\./)
    expect(agyScripts(h)).toEqual([])
  }, 240_000)

  it('a file that no longer parses and holds treecontext\'s hook: uninstall is not complete, twice, and finishes once the file is corrected', () => {
    const h = mkHome()
    const file = withAgyHere(h)
    ok(h.run(['install', '--yes']))
    const good = readFileSync(file, 'utf8')
    const broken = good.replace(/\}\s*$/, '')
    writeFileSync(file, broken)
    for (const args of [['uninstall', '--yes', '--dry-run'], ['uninstall', '--yes'], ['uninstall', '--yes']]) {
      const gone = h.run(args)
      expect(gone.status, gone.out).not.toBe(0)
      expect(gone.out).toMatch(/Uninstall incomplete/)
      expect(gone.out).toContain(`Antigravity CLI: left as it is in ${file}, which agy cannot read now: `)
    }
    expect(readFileSync(file, 'utf8')).toBe(broken)
    expect(agyScripts(h)).toEqual(['tc-agy'])
    writeFileSync(file, good)
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Uninstall complete\./)
    expect(existsSync(file) ? readFileSync(file, 'utf8') : '').not.toContain('tc-agy')
    expect(agyScripts(h)).toEqual([])
  }, 240_000)

  it('Claude Code never wired: a line in Codex CLI\'s file that names the script keeps it from the sweep of orphaned scripts', () => {
    const h = mkHome()
    withAgyHere(h)
    ok(h.run(['install', '--yes', '--agent', 'agy']))
    expect(agyScripts(h)).toContain('tc-agy')
    // An install from before the record: with one, the scripts it names bring Claude Code's own step in, and no sweep runs.
    forgetRecord(h.home)
    const file = join(h.home, '.codex', 'hooks.json')
    mkdirSync(join(h.home, '.codex'), { recursive: true })
    const theirs = { hooks: { Stop: [{ hooks: [{ type: 'command', command: `"${scriptIn(h, 'tc-agy')}" Stop --client agy; ~/bin/mine.sh` }] }] } }
    writeJson(file, theirs)
    for (let i = 0; i < 2; i++) {
      const gone = h.run(['uninstall', '--yes'])
      expect(gone.status, gone.out).not.toBe(0)
      expect(gone.out).toContain(`Codex CLI: left as it is in ${file}, Stop: `)
      expect(gone.out).not.toMatch(/^Claude Code: left/m)
      expect(agyScripts(h)).toEqual(['tc-agy'])
    }
    expect(readJson(file)).toEqual(theirs)
    writeJson(file, { hooks: {} })
    expect(ok(h.run(['uninstall', '--yes'])).out).toMatch(/Claude Code: orphaned hook scripts removed/)
    expect(agyScripts(h)).toEqual([])
  }, 240_000)
})

describe('D1854: where install says a line of the developer\'s, and where such a line alone holds uninstall back', () => {
  it.skipIf(!posix || process.getuid?.() === 0)('a line in Antigravity CLI\'s hooks file where install may not write: no run says that treecontext\'s own entry is beside it', () => {
    const h = mkHome()
    const file = withAgyHere(h)
    writeJson(file, { mine: { Stop: [{ type: 'command', command: `"${scriptIn(h, 'tc-agy')}" Stop; ~/bin/mine.sh` }] } })
    chmodSync(file, 0o444)
    const r = h.run(['install', '--yes'])
    expect(r.out).toMatch(/Antigravity CLI stays tools-only/)
    expect(Object.keys(readJson(file))).toEqual(['mine'])
    expect(r.out).not.toMatch(/own entry is beside it/)
  }, 180_000)

  it('a line in a settings file of CCS\'s is named by install, with that file', () => {
    const h = mkHome()
    const shared = join(h.home, '.ccs', 'shared', 'settings.json')
    mkdirSync(join(h.home, '.ccs', 'shared'), { recursive: true })
    const line = '~/bin/after.sh && treecontext hook stop'
    writeJson(shared, { hooks: { Stop: [{ hooks: [{ type: 'command', command: line }] }] } })
    const { out } = ok(h.run(['install', '--yes']))
    expect(out).toContain(`kept as it is in ${shared}, Stop: ${line} — it names treecontext's hook`)
    expect(out.match(/kept as it is in/g)).toHaveLength(1)
  }, 180_000)

  it('a settings file that does not parse and holds such a line alone: uninstall refuses, and every script stays', () => {
    const h = mkHome()
    ok(h.run(['install', '--yes']))
    const scripts = scriptsHere(h.home)
    writeFileSync(h.settings, `{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "~/bin/after.sh && treecontext hook stop"}]}]}`)
    const r = h.run(['uninstall', '--yes'])
    expect(r.status, r.out).not.toBe(0)
    expect(r.out).toMatch(/Claude Code: refused — .*settings\.json does not parse/)
    expect(scriptsHere(h.home)).toEqual(scripts)
  }, 180_000)
})
