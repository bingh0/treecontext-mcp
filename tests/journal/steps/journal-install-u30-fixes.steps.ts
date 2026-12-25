/**
 * journal-install, beta.6 unit u30 (D1852 to D1859): what the audit of
 * 2026-12-24 found install, uninstall and doctor to do or say wrongly.
 *
 * Every run is the real CLI in the world's scratch home, real files and real
 * symbolic links. The foreign parties are Claude Code and Codex CLI, which
 * read the files; neither is run here. The Claude Code version install reads
 * is the stand-in `claude`'s (setClaudeVersion).
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld, openInstallWorld, setClaudeVersion, tcCli } from '../install-harness.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { maxSupportedVersion } from '../../../src/persistence/migrations/index.js'

const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const writeJson = (p: string, v: unknown): void => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')

/** What a scenario's Given laid down, for its Thens. */
interface U30 { shared?: string; links?: string[]; mode?: number; group?: unknown; afterInstall?: Record<string, unknown>; hooks?: Record<string, unknown[]>; line?: string; fix?: string; bytes?: Map<string, string> }
const facts = new WeakMap<object, U30>()
const factsOf = (w: InstallWorld): U30 => { const f = facts.get(w) ?? {}; facts.set(w, f); return f }

const homeSettings = (w: InstallWorld): string => join(w.ihome!, '.claude', 'settings.json')
const hooksDir = (w: InstallWorld): string => join(w.ihome!, '.claude', 'hooks')
/** The scripts of treecontext's folder a settings text names, whatever its shape (either slash, as Windows writes both). */
const scriptsNamed = (text: string): string[] =>
  [...text.replaceAll('\\\\', '/').matchAll(/\/\.claude\/hooks\/(tc-[a-z-]+(?:\.cmd)?)/g)].map((m) => m[1]!)
const scriptsNamedIn = (file: string): string[] => scriptsNamed(readFileSync(file, 'utf8'))
/** Claude Code's files install writes, and their bytes, absent ones left out. */
function claudeBytes(w: InstallWorld): Map<string, string> {
  const files = [homeSettings(w), join(w.ihome!, '.claude.json'), join(w.ihome!, '.claude', 'skills', 'treecontext-reference', 'SKILL.md')]
  if (existsSync(hooksDir(w))) files.push(...readdirSync(hooksDir(w)).map((n) => join(hooksDir(w), n)))
  // The MCP launcher is every client's: install writes it before any client's part.
  return new Map(files.filter((f) => existsSync(f) && !basename(f).startsWith('tc-mcp-serve')).map((f) => [f, readFileSync(f, 'utf8')]))
}

/** The row of doctor's report that begins with `start`, its `fix:` line with it. */
function doctorRow(out: string, start: string): string {
  const lines = out.split('\n')
  const at = lines.findIndex((l) => l.replace(/^\[\w+\]\s+/, '').startsWith(start))
  expect(at, `doctor has no row "${start}":\n${out}`).toBeGreaterThanOrEqual(0)
  return /^\s+fix: /.test(lines[at + 1] ?? '') ? `${lines[at]}\n${lines[at + 1]}` : lines[at]!
}

export const installU30FixesDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^two Claude Code profiles whose settings\.json links to one shared file that only its owner may read, and install has run for one of them$/, async (w: InstallWorld) => {
    await openInstallWorld(w, [])
    setClaudeVersion(w, '2.1.358')
    // The usual umask, whatever this suite's shell has: under 077 a loosened
    // mode would come out owner-only and not show.
    const umask = process.umask(0o022)
    w.defer(() => { process.umask(umask) })
    const f = factsOf(w)
    f.shared = join(w.ihome!, 'shared', 'settings.json')
    mkdirSync(join(w.ihome!, 'shared'))
    writeJson(f.shared, { theme: 'dark' })
    chmodSync(f.shared, 0o600)
    f.mode = statSync(f.shared).mode
    f.links = ['profile-a', 'profile-b'].map((name) => {
      mkdirSync(join(w.ihome!, name, 'projects'), { recursive: true })
      const link = join(w.ihome!, name, 'settings.json')
      symlinkSync(f.shared!, link)
      return link
    })
    w.iEnv = { CLAUDE_CONFIG_DIR: join(w.ihome!, 'profile-a') }
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(readJson(f.shared)['idleCompaction'], 'install wrote no idle-compaction key to take back').toBe(false)
  })

  reg.define(/^the shared file no longer holds the idle-compaction key install wrote, and may be read by its owner alone$/, (w: InstallWorld) => {
    const f = factsOf(w)
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(Object.hasOwn(readJson(f.shared!), 'idleCompaction')).toBe(false)
    expect(readJson(f.shared!)['theme']).toBe('dark')
    // Windows keeps no owner-only mode: there the mode is only unchanged.
    expect(statSync(f.shared!).mode).toBe(f.mode)
    if (process.platform !== 'win32') expect(f.mode! & 0o777).toBe(0o600)
  })

  reg.define(/^both profiles' settings\.json still link to the shared file$/, (w: InstallWorld) => {
    const f = factsOf(w)
    expect(f.links).toHaveLength(2)
    for (const link of f.links!) {
      expect(lstatSync(link).isSymbolicLink(), `${link} is no longer a link`).toBe(true)
      expect(readlinkSync(link)).toBe(f.shared)
    }
  })

  reg.define(/^a Claude Code settings file whose Stop event holds a group that is (null|without a list of hooks|a list of hooks holding a null)$/, async (w: InstallWorld, shape: string) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    const f = factsOf(w)
    f.group = shape === 'null' ? null
      : shape === 'without a list of hooks' ? { matcher: 'mine' }
        : { matcher: 'mine', hooks: [null, { type: 'prompt', prompt: 'Is the work done?' }] }
    mkdirSync(join(w.ihome!, '.claude'), { recursive: true })
    writeJson(homeSettings(w), { hooks: { Stop: [f.group] } })
  })

  reg.define(/^install is run on it, and then uninstall$/, (w: InstallWorld) => {
    w.iInstallRun = tcCli(w, ['install', '--yes'])
    factsOf(w).afterInstall = readJson(homeSettings(w))
    w.irun = tcCli(w, ['uninstall', '--yes'])
  })

  reg.define(/^install wired every event beside that group and uninstall took all of it back$/, (w: InstallWorld) => {
    expect(w.iInstallRun!.status, w.iInstallRun!.out).toBe(0)
    expect(w.iInstallRun!.out).toContain('hooks: Stop')
    const block = claudeHooksBlock()
    const wired = factsOf(w).afterInstall!['hooks'] as Record<string, unknown[]>
    for (const event of Object.keys(block)) {
      expect(scriptsNamed(JSON.stringify(wired[event])), event).toEqual(scriptsNamed(JSON.stringify(block[event])))
    }
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(scriptsNamedIn(homeSettings(w))).toEqual([])
    expect(readdirSync(hooksDir(w)).filter((n) => n.startsWith('tc-'))).toEqual([])
  })

  reg.define(/^the group is in the settings file as it was$/, (w: InstallWorld) => {
    expect((factsOf(w).afterInstall!['hooks'] as Record<string, unknown[]>)['Stop']).toContainEqual(factsOf(w).group)
    expect(readJson(homeSettings(w))['hooks']).toEqual({ Stop: [factsOf(w).group] })
  })

  reg.define(/^Claude Code (without treecontext|with treecontext in it), and an event in its settings file that is an object where a list belongs$/, async (w: InstallWorld, state: string) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    if (state === 'with treecontext in it') {
      const run = tcCli(w, ['install', '--yes'])
      expect(run.status, run.out).toBe(0)
      expect(scriptsNamedIn(homeSettings(w)).length).toBeGreaterThan(10)
    }
    const data = existsSync(homeSettings(w)) ? readJson(homeSettings(w)) : {}
    data['hooks'] = { ...(data['hooks'] as object | undefined), Notification: { matcher: 'x' } }
    writeJson(homeSettings(w), data)
    factsOf(w).bytes = claudeBytes(w)
  })

  reg.define(/^(install|uninstall) is run on it$/, (w: InstallWorld, command: string) => {
    w.irun = tcCli(w, [command, '--yes'])
  })

  reg.define(/^it fails, naming the settings file and the event$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).not.toBe(0)
    expect(w.irun!.out).toContain(`${join('.claude', 'settings.json')}: the event "Notification" in "hooks" is an object, where Claude Code reads a list`)
  })

  reg.define(/^Claude Code's files are byte for byte what they were, and no hook command names a script that is not there$/, (w: InstallWorld) => {
    const before = factsOf(w).bytes!
    expect([...claudeBytes(w)]).toEqual([...before])
    expect(before.has(homeSettings(w))).toBe(true)
    for (const script of scriptsNamedIn(homeSettings(w))) expect(existsSync(join(hooksDir(w), script)), `${script} is named and gone`).toBe(true)
  })

  reg.define(/^a Claude Code settings file holding other programs' hooks whose commands read like treecontext's, an empty group and an event with no group$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    const commands = [
      'node /opt/othertool/dist/cli.js hook stop', 'my-treecontext hook stop', 'echo "see treecontext hook stop"',
      'node ~/.claude/hooks/codex/session-start.js', 'node /opt/mytool/hooks/gemini/after-tool.js',
    ]
    factsOf(w).hooks = {
      PreToolUse: [...commands.map((command) => ({ matcher: 'Bash', hooks: [{ type: 'command', command }] })), { matcher: 'git', hooks: [] }],
      Notification: [],
    }
    mkdirSync(join(w.ihome!, '.claude'), { recursive: true })
    writeJson(homeSettings(w), { hooks: factsOf(w).hooks })
  })

  reg.define(/^install wrote its own hooks beside them, and after uninstall they are all as they were$/, (w: InstallWorld) => {
    const f = factsOf(w)
    expect(w.iInstallRun!.status, w.iInstallRun!.out).toBe(0)
    const wired = f.afterInstall!['hooks'] as Record<string, unknown[]>
    expect(scriptsNamed(JSON.stringify(wired))).toEqual(scriptsNamed(JSON.stringify({ ...f.hooks, ...claudeHooksBlock() })))
    expect(wired['PreToolUse']!.slice(0, f.hooks!['PreToolUse']!.length)).toEqual(f.hooks!['PreToolUse'])
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(readJson(homeSettings(w))['hooks']).toEqual(f.hooks)
  })

  reg.define(/^treecontext installed, and a Stop hook of the developer's that runs treecontext's stop script and then a script of their own$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    const script = readdirSync(hooksDir(w)).find((n) => /^tc-stop(\.cmd)?$/.test(n))
    expect(script, 'install wrote no stop script').toBeDefined()
    factsOf(w).line = `"${join(hooksDir(w), script!).replace(/\\/g, '/')}"; ~/bin/mine.sh`
    const data = readJson(homeSettings(w)) as { hooks: Record<string, unknown[]> }
    data.hooks['Stop']!.push({ hooks: [{ type: 'command', command: factsOf(w).line }] })
    writeJson(homeSettings(w), data)
  })

  reg.define(/^uninstall names that line, leaves it as it was, and says it is not complete$/, (w: InstallWorld) => {
    const line = factsOf(w).line!
    expect(w.irun!.status, w.irun!.out).not.toBe(0)
    expect(w.irun!.out).toContain(line)
    expect(w.irun!.out).toMatch(/Uninstall incomplete/)
    expect(readJson(homeSettings(w))['hooks']).toEqual({ Stop: [{ hooks: [{ type: 'command', command: line }] }] })
  })

  reg.define(/^the script that line runs is still there, and treecontext's other scripts are gone$/, (w: InstallWorld) => {
    expect(readdirSync(hooksDir(w)).map((n) => n.replace(/\.cmd$/, '')).filter((n) => n.startsWith('tc-'))).toEqual(['tc-stop'])
  })

  reg.define(/^treecontext installed, and its hooks then taken out of Claude Code's settings file, their scripts still there$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    const data = readJson(homeSettings(w))
    expect(scriptsNamed(JSON.stringify(data['hooks'])).length).toBeGreaterThan(10)
    delete data['hooks']
    writeJson(homeSettings(w), data)
    expect(readdirSync(hooksDir(w)).filter((n) => n.startsWith('tc-')).length).toBeGreaterThan(10)
  })

  reg.define(/^Claude Code's row says no hook is wired, naming the settings file, and that nothing of its sessions is captured$/, (w: InstallWorld) => {
    const row = doctorRow(w.irun!.out, 'Claude Code: MCP ')
    expect(row).toMatch(/^\[warn\]/)
    expect(row).toContain(`no hook wired (${homeSettings(w)} holds none of treecontext's): nothing of Claude Code's sessions is captured`)
    expect(row).not.toContain('hooks installed')
  })

  reg.define(/^the conversation indexer's row says the same, and both name the command that wires them$/, (w: InstallWorld) => {
    const row = doctorRow(w.irun!.out, 'Conversation indexer: ')
    expect(row).toMatch(/^\[warn\]/)
    expect(row).toContain('no capture hook of Claude Code is wired, so nothing of its sessions is captured')
    const fixes = [doctorRow(w.irun!.out, 'Claude Code: MCP '), row].map((r) => /\n\s+fix: treecontext (.+)/.exec(r)?.[1]?.trim())
    expect(fixes[0]).toMatch(/^install /)
    expect(fixes[1]).toBe(fixes[0])
    factsOf(w).fix = fixes[0]!
  })

  reg.define(/^after that command doctor says neither$/, (w: InstallWorld) => {
    const run = tcCli(w, [...factsOf(w).fix!.split(' '), '--yes'])
    expect(run.status, run.out).toBe(0)
    const again = tcCli(w, ['doctor']).out
    expect(doctorRow(again, 'Claude Code: MCP ')).toContain('hooks installed')
    expect(doctorRow(again, 'Conversation indexer: ')).toMatch(/^\[ok\]/)
    expect(again).not.toMatch(/no hook wired|no capture hook/)
  })

  reg.define(/^the last word of the install is that it is incomplete, naming Claude Code$/, (w: InstallWorld) => {
    expect(w.irun!.status).not.toBe(0)
    expect(w.irun!.out).toMatch(/Install incomplete: Claude Code could not be wired/)
    expect(w.irun!.out).not.toMatch(/Install complete/)
  })

  reg.define(/^treecontext installed, beside hooks of the developer's that run "([^"]+)" and a script of theirs called (tc-notes)$/, async (w: InstallWorld, greet: string, notes: string) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    const data = readJson(homeSettings(w)) as { hooks: Record<string, unknown[]> }
    data.hooks['Stop']!.push(...[greet, `~/bin/${notes} --lint`].map((command) => ({ hooks: [{ type: 'command', command }] })))
    writeJson(homeSettings(w), data)
  })

  reg.define(/^Claude Code's row says the hooks are installed, and of no hook that it will not run$/, (w: InstallWorld) => {
    const row = doctorRow(w.irun!.out, 'Claude Code: MCP ')
    expect(row).toMatch(/^\[ok\]/)
    expect(row).toContain('hooks installed')
    expect(w.irun!.out).not.toMatch(/will not run|capture records nothing/)
  })

  reg.define(/^a store a newer treecontext than this one has opened$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    const dir = join(w.ihome!, '.treecontext', 'stores', 'mine')
    mkdirSync(dir, { recursive: true })
    const db = new DatabaseSync(join(dir, 'treecontext.db'))
    db.exec(`CREATE TABLE t (x); PRAGMA user_version = ${maxSupportedVersion + 1}`)
    db.close()
  })

  reg.define(/^the store's row gives the whole command that installs the newest beta of this package, by the name the package carries$/, (w: InstallWorld) => {
    const { name } = readJson(join(import.meta.dirname, '..', '..', '..', 'package.json')) as { name: string }
    const row = doctorRow(w.irun!.out, 'Store schema: ')
    expect(row).toMatch(/^\[err\].*newer than this build/)
    expect(row.split('\n')[1]!.trim()).toBe(`fix: Upgrade treecontext: npm install -g ${name}@beta`)
  })
}
