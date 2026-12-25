/**
 * Unit u30-install-fixes (D1852 to D1859): what the audit of 2026-12-24 found
 * install, uninstall and doctor to do or say wrongly, each case through the
 * real CLI in a scratch home (spawnCli: the home redirected, every leak key
 * scrubbed, the machine's own `claude` and `agy` hidden from PATH), and read
 * back off disk and off what the command printed.
 *
 * The far side is Claude Code and Codex CLI, which read these files; neither
 * is run here. Where a case needs Claude Code's version (the idle-compaction
 * key, the Interrupt event) a stand-in `claude` prints it, `2.1.358`
 * (tests/journal/standins.ts writeFakeClaude).
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { writeFakeClaude } from '../journal/standins.js'
import { forgetRecord } from '../helpers/install-record.js'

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
    expect(r.out).toMatch(/Claude Code: left in .*settings\.json: .*tc-stop/)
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
