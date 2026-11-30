/**
 * Install and uninstall beside a developer's hooks and a relocated profile
 * (D1540 to D1543; gate 2, reader C, rows C-2, C-3 and C-N1). The real CLI
 * in scratch homes (spawnCli: homeEnv, leak keys scrubbed), CLAUDE_CONFIG_DIR
 * set back only where a case says so.
 *
 * - D1540: a hook of the developer's with no `command` (Claude Code's
 *   `prompt`, `agent` and `http` hooks carry a `prompt` or a `url`) neither
 *   fails install nor crashes uninstall: treecontext's block is written
 *   beside it, or taken out, and the developer's hook kept.
 * - D1541: with CLAUDE_CONFIG_DIR set, the second copy of the block in
 *   `~/.claude/settings.json` (D1441) fails on its own: the agent is wired
 *   by then, and the run never says it was left unwired.
 * - D1542: uninstall takes treecontext's hooks out of every settings file
 *   install's record names, whatever CLAUDE_CONFIG_DIR says now; the
 *   profile's MCP entry, in a file the record does not name, is left and
 *   said; a file the record does not name is not touched.
 * - D1543: the uninstall line for the home file is true of a block this
 *   build's own install wrote there, with the variable set or unset; an
 *   uninstall with it set says the MCP entry in `~/.claude.json` is left.
 * - D1544: install and uninstall know treecontext's hooks by what
 *   treecontext writes: an earlier build's command is taken out, and a
 *   developer's command that contains `tc-` is kept.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { redirectHome } from '../helpers/home.js'

// VS Code's settings folder under a home, from the agent registry: the
// Linux folder (~/.config/Code/User) is never read on macOS (~/Library/
// Application Support/Code/User) or Windows (%APPDATA%\Code\User, which
// homeEnv puts under the home), so a literal left VS Code undetected there.
// agents.ts freezes its paths from the home at module load, so the registry
// is read under a redirected home and kept as a path relative to it.
const VSCODE_USER_IN_HOME: string = await (async () => {
  const anchor = join(tmpdir(), 'tc-fx19-registry-home')
  const restore = redirectHome(anchor)
  try {
    const { getAgent, getConfigPath } = await import('../../src/server/agents.js')
    const agent = getAgent('vscode')
    if (!agent) throw new Error('agent registry no longer defines a vscode agent')
    const mcp = getConfigPath(agent)
    if (!mcp) throw new Error(`agent registry defines no vscode config path for ${process.platform}`)
    const rel = relative(anchor, dirname(mcp))
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`agents.ts read its home before the redirect: ${mcp}`)
    return rel
  } finally { restore() }
})()

const dirs: string[] = []
const locked: string[] = []
/** A folder no new file can be made in. Linux and macOS: mode 0o555. Windows
 *  sets no folder's rights from a mode, so there a deny entry for Everyone
 *  (by its SID, S-1-1-0, which no language renames) on adding a file or a
 *  folder to it; not inherited, so the folders inside stay writable as they
 *  do under 0o555. */
function lockDir(d: string): void {
  if (process.platform === 'win32') execFileSync('icacls', [d, '/deny', '*S-1-1-0:(WD,AD)'], { stdio: 'ignore' })
  else chmodSync(d, 0o555)
  locked.push(d)
}
function unlockDir(d: string): void {
  if (process.platform === 'win32') execFileSync('icacls', [d, '/remove:d', '*S-1-1-0'], { stdio: 'ignore' })
  else chmodSync(d, 0o755)
}
afterEach(() => {
  for (const d of locked.splice(0)) { try { unlockDir(d) } catch { /* gone */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

type Hook = { type?: string; command?: string; prompt?: string }
type Hooks = Record<string, Array<{ matcher?: string; hooks: Hook[] }>>
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const allHooks = (p: string): Hook[] =>
  existsSync(p) ? Object.values((readJson(p)['hooks'] ?? {}) as Hooks).flatMap((ms) => ms.flatMap((m) => m.hooks)) : []
// treecontext's own commands, by the folder they run from: never a bare `tc-`,
// which a developer's `bash /opt/etc-tools/greet.sh` contains (D1544). Either
// slash: Windows without Git Bash writes the PowerShell form, its own separators.
const tcCommands = (p: string): string[] => allHooks(p).map((h) => h.command ?? '').filter((c) => /\/\.claude\/hooks\/tc-[a-z-]+/.test(c.replace(/\\/g, '/')))
const keepsPrompt = (p: string): boolean => allHooks(p).some((h) => h.type === 'prompt' && h.prompt === PROMPT_HOOK.prompt)
const PROMPT_HOOK = { type: 'prompt', prompt: 'Is the work done?' }
const errorLines = (r: CliSpawnResult): string => r.out.split('\n').filter((l) => /error|unwired|fatal/i.test(l)).join('\n')

function mkHome(): { home: string; proj: string } {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-fx19-home-'))); dirs.push(home)
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-fx19-proj-'))); dirs.push(proj)
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  return { home, proj }
}
/** A relocated profile, and VS Code detected (a reader of ~/.claude/settings.json, D1441). */
function mkProfile(home: string, vscode: boolean): string {
  const cfg = join(home, 'profile-a')
  mkdirSync(join(cfg, 'projects'), { recursive: true })
  if (vscode) mkdirSync(join(home, VSCODE_USER_IN_HOME), { recursive: true })
  return cfg
}
const run = (home: string, proj: string, args: string[], cfg: string | null): CliSpawnResult =>
  spawnCli(args, { home, cwd: proj, env: cfg === null ? {} : { CLAUDE_CONFIG_DIR: cfg } })

describe('D1540: a hook of the developer\'s with no command', () => {
  it('install (variable unset) wires Claude Code beside a prompt hook of the developer\'s, and keeps it', () => {
    const { home, proj } = mkHome()
    const settings = join(home, '.claude', 'settings.json')
    writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [PROMPT_HOOK] }] } }, null, 2))
    const r = run(home, proj, ['install', '--yes'], null)
    expect(r.out).not.toMatch(/Cannot read properties of undefined/)
    expect(r.status, errorLines(r)).toBe(0)
    expect(tcCommands(settings).length).toBe(22)
    expect(keepsPrompt(settings)).toBe(true)
  }, 180_000)

  it('uninstall takes treecontext\'s hooks out of a file that also holds a prompt hook, and keeps it', () => {
    const { home, proj } = mkHome()
    const settings = join(home, '.claude', 'settings.json')
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    const data = readJson(settings) as { hooks: Hooks }
    data.hooks['Stop']!.push({ hooks: [PROMPT_HOOK] })
    writeFileSync(settings, JSON.stringify(data, null, 2))
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.out).not.toMatch(/TypeError/)
    expect(r.status, errorLines(r)).toBe(0)
    expect(tcCommands(settings)).toEqual([])
    expect(keepsPrompt(settings)).toBe(true)
  }, 180_000)

  it('with CLAUDE_CONFIG_DIR set and VS Code detected, a prompt hook in ~/.claude/settings.json gets the block beside it, and the install is whole', () => {
    const { home, proj } = mkHome()
    const cfg = mkProfile(home, true)
    const homeSettings = join(home, '.claude', 'settings.json')
    writeFileSync(homeSettings, JSON.stringify({ hooks: { Stop: [{ hooks: [PROMPT_HOOK] }] } }, null, 2))
    const r = run(home, proj, ['install', '--yes'], cfg)
    expect(r.status, errorLines(r)).toBe(0)
    expect(r.out).not.toMatch(/left unwired/)
    expect(tcCommands(join(cfg, 'settings.json')).length).toBe(22)
    expect(tcCommands(homeSettings).length).toBe(22)
    expect(keepsPrompt(homeSettings)).toBe(true)
  }, 180_000)
})

describe('D1541: the home file\'s copy fails on its own', () => {
  it('a ~/.claude that cannot be written: the relocated profile is wired whole, the run warns of the home file and never says "left unwired"', () => {
    const { home, proj } = mkHome()
    const cfg = mkProfile(home, true)
    const homeClaude = join(home, '.claude')
    // The scripts' folder is there already and stays writable; only the
    // home settings file cannot be written (its folder refuses the temp file).
    mkdirSync(join(homeClaude, 'hooks'), { recursive: true })
    writeFileSync(join(homeClaude, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2))
    lockDir(homeClaude)
    const r = run(home, proj, ['install', '--yes'], cfg)
    unlockDir(homeClaude)
    expect(r.out).not.toMatch(/left unwired/)
    expect(r.out).toContain(`[warn] hooks: could not write treecontext's into ${join(homeClaude, 'settings.json')}`)
    expect(r.status, errorLines(r)).toBe(0)
    const profileSettings = readJson(join(cfg, 'settings.json'))
    expect(tcCommands(join(cfg, 'settings.json')).length).toBe(22)
    // What comes after the home file in the run: the allow rules and the skill.
    expect(JSON.stringify(profileSettings['permissions'] ?? null)).toContain('mcp__treecontext__treecontext_status')
    expect(existsSync(join(cfg, 'skills', 'treecontext-reference', 'SKILL.md'))).toBe(true)
    expect(readJson(join(homeClaude, 'settings.json'))).toEqual({ theme: 'dark' })
  }, 180_000)
})

describe('D1542: installed with CLAUDE_CONFIG_DIR set, uninstalled without it', () => {
  it('the profile\'s settings file, named by install\'s record, keeps no hook of treecontext\'s; its MCP entry and skill are left and said; a profile the record does not name is untouched', () => {
    const { home, proj } = mkHome()
    rmSync(join(home, '.claude', 'projects'), { recursive: true, force: true })
    const cfg = mkProfile(home, false)
    expect(run(home, proj, ['install', '--yes'], cfg).status).toBe(0)
    const settings = join(cfg, 'settings.json')
    expect(tcCommands(settings).length).toBe(22)
    // A second profile holding the same block by hand: install's record does not name it.
    const other = join(home, 'profile-b')
    mkdirSync(other, { recursive: true })
    const otherText = readFileSync(settings, 'utf8')
    writeFileSync(join(other, 'settings.json'), otherText)
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, errorLines(r)).toBe(0)
    // The same run takes install's allow rules out of this very file, by its record.
    expect(r.out).toContain(`removed from ${settings}`)
    expect(r.out).toContain(`Claude Code: hooks removed from ${settings} too, which install's record names`)
    expect(tcCommands(settings)).toEqual([])
    const mcp = join(cfg, '.claude.json')
    expect(((readJson(mcp)['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']).toBeDefined()
    const skill = join(cfg, 'skills', 'treecontext-reference')
    expect(existsSync(join(skill, 'SKILL.md'))).toBe(true)
    expect(r.out).toContain(`Claude Code: the MCP entry in ${mcp} and the skill in ${skill} are left, since install's record does not name them: run uninstall again with CLAUDE_CONFIG_DIR set as that profile's sessions set it to take them out`)
    expect(readFileSync(join(other, 'settings.json'), 'utf8')).toBe(otherText)
    // And the run the line names takes it out.
    const again = run(home, proj, ['uninstall', '--yes'], cfg)
    expect(again.status, errorLines(again)).toBe(0)
    expect(((readJson(mcp)['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']).toBeUndefined()
    expect(existsSync(skill)).toBe(false)
  }, 180_000)
})

describe('D1543: the uninstall line for the home file', () => {
  it('a block this build\'s install wrote to ~/.claude/settings.json for VS Code is said to be where install wrote it, not an earlier install', () => {
    const { home, proj } = mkHome()
    const cfg = mkProfile(home, true)
    const homeSettings = join(home, '.claude', 'settings.json')
    expect(run(home, proj, ['install', '--yes'], cfg).status).toBe(0)
    expect(tcCommands(homeSettings).length).toBe(22)
    const r = run(home, proj, ['uninstall', '--yes'], cfg)
    expect(r.status, errorLines(r)).toBe(0)
    expect(r.out).toContain(`Claude Code: hooks removed from ${homeSettings} too, where install wrote them for the programs that read that file`)
    expect(r.out).not.toMatch(/an earlier install wrote them/)
    expect(tcCommands(homeSettings)).toEqual([])
  }, 180_000)

  it('the other way round: installed with the variable unset, uninstalled with it set, the line is true and the MCP entry in ~/.claude.json is said to be left', () => {
    const { home, proj } = mkHome()
    const homeSettings = join(home, '.claude', 'settings.json')
    const homeMcp = join(home, '.claude.json')
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    expect(tcCommands(homeSettings).length).toBe(22)
    const cfg = mkProfile(home, false)
    const r = run(home, proj, ['uninstall', '--yes'], cfg)
    expect(r.status, errorLines(r)).toBe(0)
    expect(r.out).toContain(`Claude Code: hooks removed from ${homeSettings} too, where install wrote them for the programs that read that file`)
    expect(r.out).not.toMatch(/while CLAUDE_CONFIG_DIR was set/)
    expect(tcCommands(homeSettings)).toEqual([])
    // Not this run's to take out, and said.
    expect(((readJson(homeMcp)['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']).toBeDefined()
    expect(r.out).toContain(`Claude Code: the MCP entry in ${homeMcp} is left, since CLAUDE_CONFIG_DIR names another profile: run uninstall again with CLAUDE_CONFIG_DIR unset to take it out`)
    // And the run the line names takes it out.
    const again = run(home, proj, ['uninstall', '--yes'], null)
    expect(again.status, errorLines(again)).toBe(0)
    expect(((readJson(homeMcp)['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']).toBeUndefined()
  }, 180_000)
})

describe('D1542: a file install\'s record names that is gone', () => {
  it.each([
    ['the profile\'s settings file deleted', (cfg: string) => rmSync(join(cfg, 'settings.json'))],
    ['the whole profile deleted', (cfg: string) => rmSync(cfg, { recursive: true, force: true })],
  ])('%s: uninstall without the variable says nothing of it, creates nothing, and ends 0', (_name, remove) => {
    const { home, proj } = mkHome()
    rmSync(join(home, '.claude', 'projects'), { recursive: true, force: true })
    const cfg = mkProfile(home, false)
    expect(run(home, proj, ['install', '--yes'], cfg).status).toBe(0)
    const settings = join(cfg, 'settings.json')
    expect(tcCommands(settings).length).toBe(22)
    remove(cfg)
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, errorLines(r)).toBe(0)
    expect(r.out).not.toMatch(/which install's record names/)
    expect(existsSync(settings)).toBe(false)
  }, 180_000)
})

describe('D1544: treecontext\'s hooks known by what treecontext writes', () => {
  const DEV_HOOK = { type: 'command', command: 'bash /opt/etc-tools/greet.sh' }
  const keepsDev = (p: string): boolean => allHooks(p).some((h) => h.command === DEV_HOOK.command)

  it('uninstall takes out the commands a beta.1 to beta.3 install wrote (no --client)', () => {
    const { home, proj } = mkHome()
    const settings = join(home, '.claude', 'settings.json')
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    // The block as 0.1.0-beta.1 to beta.3 wrote it: `exec "<home>/.claude/hooks/tc-<script>"`;
    // on Windows no `exec` (a .cmd cannot exec), the wrapper's .cmd, quoted with
    // forward slashes for Git Bash or behind PowerShell's `&` (claudeHookDispatch).
    writeFileSync(settings, readFileSync(settings, 'utf8').replaceAll(' --client claude-code', ''))
    const old = tcCommands(settings)
    expect(old.length).toBe(22)
    const oldForm = process.platform === 'win32'
      ? /^(?:& )?"[^"]+[\\/]\.claude[\\/]hooks[\\/]tc-[a-z-]+\.cmd"$/
      : /^exec "[^"]+\/\.claude\/hooks\/tc-[a-z-]+"$/
    expect(old.filter((c) => !oldForm.test(c))).toEqual([])
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, errorLines(r)).toBe(0)
    expect(tcCommands(settings)).toEqual([])
  }, 180_000)

  it('install, beside a command of the developer\'s that contains tc-, keeps it in the matcher install writes its own Stop hook into', () => {
    const { home, proj } = mkHome()
    const settings = join(home, '.claude', 'settings.json')
    writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [DEV_HOOK] }] } }, null, 2))
    const r = run(home, proj, ['install', '--yes'], null)
    expect(r.status, errorLines(r)).toBe(0)
    expect(tcCommands(settings).length).toBe(22)
    expect(keepsDev(settings)).toBe(true)
  }, 180_000)

  it('uninstall keeps a command of the developer\'s that contains tc-', () => {
    const { home, proj } = mkHome()
    const settings = join(home, '.claude', 'settings.json')
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    const data = readJson(settings) as { hooks: Hooks }
    data.hooks['Stop']!.push({ hooks: [DEV_HOOK] })
    writeFileSync(settings, JSON.stringify(data, null, 2))
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, errorLines(r)).toBe(0)
    expect(tcCommands(settings)).toEqual([])
    expect(keepsDev(settings)).toBe(true)
  }, 180_000)
})
