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
 *   build's own install wrote there.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'

const dirs: string[] = []
const locked: string[] = []
afterEach(() => {
  for (const d of locked.splice(0)) { try { chmodSync(d, 0o755) } catch { /* gone */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

type Hook = { type?: string; command?: string; prompt?: string }
type Hooks = Record<string, Array<{ matcher?: string; hooks: Hook[] }>>
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const allHooks = (p: string): Hook[] =>
  existsSync(p) ? Object.values((readJson(p)['hooks'] ?? {}) as Hooks).flatMap((ms) => ms.flatMap((m) => m.hooks)) : []
const tcCommands = (p: string): string[] => allHooks(p).map((h) => h.command ?? '').filter((c) => /tc-[a-z-]+/.test(c))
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
  if (vscode) mkdirSync(join(home, '.config', 'Code', 'User'), { recursive: true })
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
    expect(tcCommands(settings).length).toBe(21)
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
    expect(tcCommands(join(cfg, 'settings.json')).length).toBe(21)
    expect(tcCommands(homeSettings).length).toBe(21)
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
    chmodSync(homeClaude, 0o555); locked.push(homeClaude)
    const r = run(home, proj, ['install', '--yes'], cfg)
    chmodSync(homeClaude, 0o755)
    expect(r.out).not.toMatch(/left unwired/)
    expect(r.out).toContain(`[warn] hooks: could not write treecontext's into ${join(homeClaude, 'settings.json')}`)
    expect(r.status, errorLines(r)).toBe(0)
    const profileSettings = readJson(join(cfg, 'settings.json'))
    expect(tcCommands(join(cfg, 'settings.json')).length).toBe(21)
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
    expect(tcCommands(settings).length).toBe(21)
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
    expect(tcCommands(homeSettings).length).toBe(21)
    const r = run(home, proj, ['uninstall', '--yes'], cfg)
    expect(r.status, errorLines(r)).toBe(0)
    expect(r.out).toContain(`Claude Code: hooks removed from ${homeSettings} too, where install wrote them while CLAUDE_CONFIG_DIR was set`)
    expect(r.out).not.toMatch(/an earlier install wrote them/)
    expect(tcCommands(homeSettings)).toEqual([])
  }, 180_000)
})
