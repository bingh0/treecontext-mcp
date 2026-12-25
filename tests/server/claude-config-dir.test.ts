/**
 * D1440: install, uninstall, `install --force` and doctor when
 * CLAUDE_CONFIG_DIR relocates Claude Code's config directory.
 *
 * Claude Code's documentation (code.claude.com/docs/en/env-vars): "Override
 * the configuration directory (default: `~/.claude`). All settings, session
 * history, and plugins are stored under this path"; and
 * (code.claude.com/docs/en/claude-directory) "If you set CLAUDE_CONFIG_DIR,
 * every `~/.claude` path on this page lives under that directory instead.
 * The same applies to `.claude.json`". So the hooks block, the four allow
 * rules and the skill go where the MCP entry already went; treecontext's own
 * scripts stay in `~/.claude/hooks`, named by absolute path.
 *
 * Every run is the real CLI in a scratch home (spawnCli: homeEnv, every leak
 * key scrubbed), CLAUDE_CONFIG_DIR set back deliberately to a directory
 * inside that home. Never the real home, never a real CLAUDE_CONFIG_DIR.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { homedir, tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { claudeHooksBlock } from '../../src/server/installer.js'
import { SKILL_REFERENCE_NAME } from '../../src/server/instructions.js'
import { installedCommandsFor, matcherSubject, recordedSession, writeFakeClaude } from '../journal/standins.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

type Hooks = Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const tcCommands = (p: string): string[] => {
  if (!existsSync(p)) return []
  const hooks = (readJson(p)['hooks'] ?? {}) as Hooks
  return Object.values(hooks).flatMap((ms) => ms.flatMap((m) => m.hooks.map((h) => h.command))).filter((c) => /tc-[a-z-]+/.test(c))
}

interface Box { home: string; proj: string; cfg: string; claudeBin?: string }

/** A scratch home whose Claude Code profile lives in `<home>/profile-a`
 *  (its `projects/` is Claude Code's own artifact there, D51), and a project
 *  directory apart from the home. */
function box(): Box {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-cfgdir-home-'))); dirs.push(home)
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-cfgdir-proj-'))); dirs.push(proj)
  const cfg = join(home, 'profile-a')
  mkdirSync(join(cfg, 'projects'), { recursive: true })
  return { home, proj, cfg }
}

function tc(b: Box, args: string[], cfg: string | null = b.cfg): CliSpawnResult {
  return spawnCli(args, { home: b.home, cwd: b.proj, env: { ...(cfg === null ? {} : { CLAUDE_CONFIG_DIR: cfg }), ...(b.claudeBin !== undefined ? { PATH: `${b.claudeBin}${delimiter}${process.env['PATH'] ?? ''}` } : {}) } })
}

const homeSettings = (b: Box): string => join(b.home, '.claude', 'settings.json')
/** A path with forward slashes: a hook command names its script so on Windows
 *  too (claudeHookCommand, for Git Bash), where join() writes backslashes. */
const slashed = (p: string): string => p.replace(/\\/g, '/')
const cfgSettings = (b: Box): string => join(b.cfg, 'settings.json')
const skillIn = (dir: string): string => join(dir, 'skills', SKILL_REFERENCE_NAME, 'SKILL.md')

/** The doctor row (and its fix line) whose check names Claude Code's config directory. */
function configRow(out: string): { line: string; fix: string | undefined } | null {
  const lines = out.split('\n')
  const i = lines.findIndex((l) => /^\[(ok|warn|err)\]\s+Claude Code: config directory:/.test(l))
  if (i < 0) return null
  const next = lines[i + 1]
  return { line: lines[i]!, fix: next !== undefined && /^\s+fix: /.test(next) ? next.replace(/^\s+fix: /, '') : undefined }
}

describe('install with CLAUDE_CONFIG_DIR set', () => {
  it('writes the hooks block, the allow rules and the skill where Claude Code reads them, beside the MCP entry; the scripts stay in ~/.claude/hooks', () => {
    const b = box()
    // A Claude Code that has every event of the block (D1821).
    b.claudeBin = join(b.home, 'bin')
    mkdirSync(b.claudeBin)
    writeFakeClaude(b.claudeBin, '2.1.358')
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    // The MCP entry, as before.
    expect(Object.keys((readJson(join(b.cfg, '.claude.json'))['mcpServers'] ?? {}) as object)).toContain('treecontext')
    // The settings Claude Code reads hold the block and the grant.
    const settings = readJson(cfgSettings(b))
    expect(Object.keys((settings['hooks'] ?? {}) as object).sort()).toEqual(Object.keys(claudeHooksBlock()).sort())
    expect((settings['permissions'] as { allow: string[] }).allow).toEqual(expect.arrayContaining(['mcp__treecontext__treecontext_query', 'mcp__treecontext__treecontext_insert']))
    expect(existsSync(skillIn(b.cfg))).toBe(true)
    // Nothing of it under ~/.claude, which Claude Code does not read now.
    expect(existsSync(homeSettings(b))).toBe(false)
    expect(existsSync(skillIn(join(b.home, '.claude')))).toBe(false)
    // Every command names a script in ~/.claude/hooks that install wrote.
    const commands = tcCommands(cfgSettings(b))
    expect(commands.length).toBeGreaterThan(0)
    for (const c of commands) {
      const script = /"?([^"\s]*tc-[a-z-]+(?:\.cmd)?)"?/.exec(c)![1]!
      expect(slashed(script).startsWith(slashed(join(b.home, '.claude', 'hooks'))), c).toBe(true)
      expect(existsSync(script), script).toBe(true)
    }
    // The run says where it wrote.
    expect(run.stdout).toContain(`hooks: ${cfgSettings(b)}`)
    expect(run.stdout).toContain(`skill: ${skillIn(b.cfg)}`)
  }, 180_000)

  it('a recorded session\'s hooks are found in the file Claude Code reads (2.1.332 r-search), each event\'s commands as the replays run them', () => {
    const b = box()
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    const hooks = (readJson(cfgSettings(b))['hooks'] ?? {}) as Hooks
    const events = recordedSession('2.1.332', 'r-search.ndjson')
    const fired = new Set<string>()
    for (const e of events) {
      const event = String(e['hook_event_name'])
      const subject = matcherSubject(e)
      const read = (hooks[event] ?? []).filter((m) => m.matcher === undefined || m.matcher === '' || m.matcher === '*' || subject === null
        || new RegExp(`^(?:${m.matcher})$`).test(subject)).flatMap((m) => m.hooks.map((h) => h.command.replaceAll(b.home, homedir()).replaceAll(slashed(b.home), slashed(homedir()))))
      expect(read, `${event} ${subject ?? ''}`).toEqual(installedCommandsFor(e))
      if (read.length > 0) fired.add(event)
    }
    // (Each command with the scratch home spelled as this process's home, in
    // either slash, where installedCommandsFor's block names the scripts.)
    // The session's own capture events all fire from there.
    for (const ev of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SubagentStart', 'SubagentStop']) expect(fired.has(ev), ev).toBe(true)
    expect(existsSync(homeSettings(b))).toBe(false)
  }, 180_000)

  it('a settings.json that links to a file several profiles share is written where it points, and stays a link', () => {
    const b = box()
    const shared = join(b.home, 'shared-settings.json')
    writeFileSync(shared, JSON.stringify({ theme: 'dark' }, null, 2))
    symlinkSync(shared, cfgSettings(b))
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(true)
    const data = readJson(shared)
    expect(data['theme']).toBe('dark')
    expect(tcCommands(shared).length).toBeGreaterThan(0)
  }, 180_000)

  it('a settings.json that links to a file not made yet, in a directory that can be written, is written there and stays a link (D1740)', () => {
    const b = box()
    const store = join(b.home, 'shared')
    mkdirSync(store)
    const target = join(store, 'settings.json')
    symlinkSync(target, cfgSettings(b))
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(true)
    expect(tcCommands(target).length).toBeGreaterThan(0)
    expect(run.out).not.toContain('was a link to')
  }, 180_000)

  it('a chain of links that ends at a file not made yet is written at its end, and every link stays', () => {
    const b = box()
    const store = join(b.home, 'shared')
    mkdirSync(store)
    const target = join(store, 'settings.json')
    symlinkSync(target, join(store, 'middle.json'))
    symlinkSync(join(store, 'middle.json'), cfgSettings(b))
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(true)
    expect(lstatSync(join(store, 'middle.json')).isSymbolicLink()).toBe(true)
    expect(lstatSync(target).isSymbolicLink()).toBe(false)
    expect(tcCommands(target).length).toBeGreaterThan(0)
  }, 180_000)

  it('a relative link to a file not made yet is read from the link\'s own directory', () => {
    const b = box()
    mkdirSync(join(b.cfg, 'shared'))
    symlinkSync(join('shared', 'settings.json'), cfgSettings(b))
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(true)
    expect(tcCommands(join(b.cfg, 'shared', 'settings.json')).length).toBeGreaterThan(0)
  }, 180_000)

  it('a settings.json that links into a directory that is not there is replaced by a plain file, and install names the link and where it pointed (D1740)', () => {
    const b = box()
    const target = join(b.home, 'not-made', 'settings.json')
    symlinkSync(target, cfgSettings(b))
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(false)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(existsSync(join(b.home, 'not-made'))).toBe(false)
    expect(run.out).toContain(`${cfgSettings(b)} was a link to ${target}, which does not exist and cannot be created there (ENOENT)`)
  }, 180_000)

  it('a settings.json that is a link to itself is replaced by a plain file, and install says so (D1740)', () => {
    const b = box()
    symlinkSync(cfgSettings(b), cfgSettings(b))
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(false)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(run.out).toContain(`${cfgSettings(b)} was a link to ${cfgSettings(b)}, which does not exist and cannot be created there (ELOOP)`)
  }, 180_000)

  it('a relative link inside a directory reached through a link is read from the real directory, as the kernel reads it (D1740)', () => {
    const b = box()
    const real = join(b.home, 'real', 'profile-a')
    mkdirSync(real, { recursive: true })
    mkdirSync(join(real, 'projects'))
    mkdirSync(join(b.home, 'real', 'shared'))
    mkdirSync(join(b.home, 'shared'))
    symlinkSync('../shared/settings.json', join(real, 'settings.json'))
    rmSync(b.cfg, { recursive: true, force: true })
    symlinkSync(real, b.cfg)
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(lstatSync(join(real, 'settings.json')).isSymbolicLink()).toBe(true)
    expect(tcCommands(join(b.home, 'real', 'shared', 'settings.json')).length).toBeGreaterThan(0)
    expect(existsSync(join(b.home, 'shared', 'settings.json'))).toBe(false)
  }, 180_000)

  // Modes do not bind for root, and Windows links and modes are another matter.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a settings.json that links to a file not made yet, in a directory that cannot be written, is replaced by a plain file, and install says so (D1740)', () => {
    const b = box()
    const store = join(b.home, 'shared')
    mkdirSync(store)
    const target = join(store, 'settings.json')
    symlinkSync(target, cfgSettings(b))
    chmodSync(store, 0o555)
    try {
      const run = tc(b, ['install', '--yes'])
      expect(run.status, run.out).toBe(0)
      expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(false)
      expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
      expect(existsSync(target)).toBe(false)
      expect(run.out).toContain(`${cfgSettings(b)} was a link to ${target}, which does not exist and cannot be created there (EACCES): the link is replaced by a plain file holding the merged content`)
    } finally {
      chmodSync(store, 0o755)
    }
  }, 180_000)

  it('a profile whose settings.json links to ~/.claude/settings.json reads that one file: one block, nothing taken out, no config-directory row', () => {
    const b = box()
    mkdirSync(join(b.home, '.claude'), { recursive: true })
    writeFileSync(homeSettings(b), '{}\n')
    symlinkSync(homeSettings(b), cfgSettings(b))
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
    expect(lstatSync(cfgSettings(b)).isSymbolicLink()).toBe(true)
    expect(run.stdout).not.toMatch(/treecontext's (also in|out of)/)
    expect(configRow(tc(b, ['doctor']).stdout)).toBeNull()
  }, 180_000)
})

describe('an install from before D1440, on a machine with CLAUDE_CONFIG_DIR set', () => {
  /** What such an install left: the hooks and the skill under ~/.claude
   *  (this build run without the variable writes exactly there). */
  function before(b: Box): void {
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    const r = tc(b, ['install', '--yes'], null)
    expect(r.status, r.out).toBe(0)
    rmSync(join(b.home, '.claude', 'projects'), { recursive: true })
    expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
    expect(existsSync(cfgSettings(b))).toBe(false)
  }

  it('doctor names the directory Claude Code reads holding no hooks while ~/.claude does, with the command that fixes it; that command writes them there and keeps the block in ~/.claude (D1741)', () => {
    const b = box()
    before(b)
    const docRun = tc(b, ['doctor'])
    const doc = configRow(docRun.stdout)
    expect(doc, docRun.out).not.toBeNull()
    expect(doc!.line).toMatch(/^\[err\]/)
    expect(doc!.line).toContain(`Claude Code reads ${cfgSettings(b)} (CLAUDE_CONFIG_DIR is set), which holds no hooks of treecontext's; they are in ${homeSettings(b)}`)
    expect(doc!.fix).toBe('treecontext install --force --agent claude')
    const fix = tc(b, [...doc!.fix!.replace(/^treecontext /, '').split(' '), '--yes'])
    expect(fix.status, fix.out).toBe(0)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    // D1741: nothing install can see reads ~/.claude, and the block there is kept, current, and said.
    expect(tcCommands(homeSettings(b)).sort()).toEqual(tcCommands(cfgSettings(b)).sort())
    expect(fix.stdout).toContain(`treecontext's also in ${homeSettings(b)}, kept and written as this build writes them`)
    expect(fix.stdout).not.toContain(`out of ${homeSettings(b)}`)
    expect(configRow(tc(b, ['doctor']).stdout)?.line).toMatch(/^\[ok\]/)
  }, 300_000)

  it('where ~/.claude is a Claude Code profile of its own, install keeps its block and says so, and doctor reads both as they are', () => {
    const b = box()
    before(b)
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
    expect(run.stdout).toContain(`treecontext's also in ${homeSettings(b)}, kept and written as this build writes them [unchanged] — Claude Code run without CLAUDE_CONFIG_DIR reads it (${join(b.home, '.claude', 'projects')} is there)`)
    const doc = configRow(tc(b, ['doctor']).stdout)
    expect(doc?.line).toMatch(/^\[ok\]\s+Claude Code: config directory: Claude Code reads .* where the hooks are;/)
  }, 300_000)

  it('where Cursor is detected, install keeps the block in ~/.claude/settings.json, which Cursor reads as it is, and names it', () => {
    const b = box()
    before(b)
    mkdirSync(join(b.home, '.cursor'), { recursive: true })
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(tcCommands(homeSettings(b)).sort()).toEqual(tcCommands(cfgSettings(b)).sort())
    expect(run.stdout).toContain(`treecontext's also in ${homeSettings(b)}, kept and written as this build writes them [unchanged] — Cursor reads it as it is`)
    const doc = configRow(tc(b, ['doctor']).stdout)
    expect(doc?.line).toMatch(/^\[ok\]\s+Claude Code: config directory: .*Cursor reads it as it is/)
  }, 300_000)

  it('a kept block from an older build is written again as this build writes it, so the two files hold the same block', () => {
    const b = box()
    before(b)
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    // The home block as an older build wrote it: one command's text differs.
    const data = readJson(homeSettings(b))
    const hooks = data['hooks'] as Hooks
    const first = Object.values(hooks).flat().flatMap((m) => m.hooks).find((h) => /tc-[a-z-]+/.test(h.command))!
    first.command = `${first.command} --from-an-older-build`
    writeFileSync(homeSettings(b), JSON.stringify(data, null, 2) + '\n')
    expect(tcCommands(homeSettings(b))).toContain(first.command)
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(homeSettings(b))).not.toContain(first.command)
    expect(tcCommands(homeSettings(b)).sort()).toEqual(tcCommands(cfgSettings(b)).sort())
  }, 300_000)

  it('uninstall takes the hooks and the skill out of both places, since the scripts both blocks run go with it', () => {
    const b = box()
    before(b)
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    expect(existsSync(skillIn(b.cfg))).toBe(true)
    expect(existsSync(skillIn(join(b.home, '.claude')))).toBe(true)
    const run = tc(b, ['uninstall', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(cfgSettings(b))).toEqual([])
    expect(tcCommands(homeSettings(b))).toEqual([])
    expect(existsSync(skillIn(b.cfg))).toBe(false)
    expect(existsSync(skillIn(join(b.home, '.claude')))).toBe(false)
  }, 300_000)

  it('uninstall takes the hooks and the skill out of both places where install\'s record names none of its files (an install from before the record), the skill without an edit check', () => {
    const b = box()
    before(b)
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    // The record as an earlier build kept it: it names no file but the approvals' (D1758).
    const db = new DatabaseSync(join(b.home, '.treecontext', 'install-state.db'))
    try {
      const doc = JSON.parse((db.prepare('SELECT doc FROM record WHERE id = 1').get() as { doc: string }).doc) as Record<string, unknown>
      delete doc['written']
      db.prepare('UPDATE record SET doc = ? WHERE id = 1').run(JSON.stringify(doc))
    } finally { db.close() }
    expect(existsSync(skillIn(join(b.home, '.claude')))).toBe(true)
    const run = tc(b, ['uninstall', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(cfgSettings(b))).toEqual([])
    expect(tcCommands(homeSettings(b))).toEqual([])
    expect(existsSync(skillIn(b.cfg))).toBe(false)
    expect(existsSync(skillIn(join(b.home, '.claude')))).toBe(false)
    expect(run.out).toContain(`skill removed from ${join(b.cfg, 'skills', SKILL_REFERENCE_NAME)} (without an edit check: install's record does not name it)`)
  }, 300_000)
})

describe('D1741: a block in ~/.claude/settings.json is never taken out by install', () => {
  it('a fresh install with the block there and nothing that reads the file leaves it current; uninstall takes it out of both files', () => {
    const b = box()
    mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true })
    expect(tc(b, ['install', '--yes'], null).status).toBe(0)
    rmSync(join(b.home, '.claude', 'projects'), { recursive: true })
    const data = readJson(homeSettings(b))
    const first = Object.values(data['hooks'] as Hooks).flat().flatMap((m) => m.hooks).find((h) => /tc-[a-z-]+/.test(h.command))!
    first.command = `${first.command} --from-an-older-build`
    writeFileSync(homeSettings(b), JSON.stringify(data, null, 2) + '\n')
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(homeSettings(b)).sort()).toEqual(tcCommands(cfgSettings(b)).sort())
    expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
    expect(run.stdout).toContain(`treecontext's also in ${homeSettings(b)}, kept and written as this build writes them [updated]`)
    const gone = tc(b, ['uninstall', '--yes'])
    expect(gone.status, gone.out).toBe(0)
    expect(tcCommands(homeSettings(b))).toEqual([])
    expect(tcCommands(cfgSettings(b))).toEqual([])
  }, 300_000)
})

describe('install with CLAUDE_CONFIG_DIR set beside Cursor, which reads ~/.claude/settings.json as it is', () => {
  it('a fresh install writes the current block to both files and gives Cursor\'s entry capture', () => {
    const b = box()
    mkdirSync(join(b.home, '.cursor'), { recursive: true })
    const run = tc(b, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(tcCommands(homeSettings(b)).sort()).toEqual(tcCommands(cfgSettings(b)).sort())
    expect(run.stdout).toContain(`hooks: also ${homeSettings(b)} [updated] — Cursor reads it as it is`)
    const entry = (readJson(join(b.home, '.cursor', 'mcp.json'))['mcpServers'] as { treecontext: { args: string[] } }).treecontext
    expect(entry.args).toContain('--capture')
  }, 180_000)

  it('Cursor\'s capture is graded from ~/.claude/settings.json, not from the file CLAUDE_CONFIG_DIR names', () => {
    const b = box()
    // Claude Code wired with no Cursor about: the block is in the relocated file alone.
    expect(tc(b, ['install', '--yes']).status).toBe(0)
    expect(tcCommands(cfgSettings(b)).length).toBeGreaterThan(0)
    expect(existsSync(homeSettings(b))).toBe(false)
    // Cursor comes later and is wired on its own: it reads a file with no block.
    mkdirSync(join(b.home, '.cursor'), { recursive: true })
    const run = tc(b, ['install', '--agent', 'cursor', '--yes'])
    expect(run.status, run.out).toBe(0)
    const entry = (readJson(join(b.home, '.cursor', 'mcp.json'))['mcpServers'] as { treecontext: { args: string[] } }).treecontext
    expect(entry.args).not.toContain('--capture')
    expect(tc(b, ['doctor']).stdout).toContain(`the Claude Code hooks block is not installed in ${homeSettings(b)} — Cursor has nothing to read`)
  }, 300_000)
})

describe('install with CLAUDE_CONFIG_DIR unset', () => {
  /** A Claude Code profile in ~/.claude, as on most machines. */
  function plain(b: Box): void { mkdirSync(join(b.home, '.claude', 'projects'), { recursive: true }) }

  it('keeps its own block in ~/.claude/settings.json and names no other file', () => {
    const b = box()
    plain(b)
    const run = tc(b, ['install', '--yes'], null)
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
    expect(run.stdout).not.toMatch(/treecontext's (also in|out of)|hooks: also /)
  }, 180_000)

  it('doctor shows no config-directory row', () => {
    const b = box()
    plain(b)
    expect(tc(b, ['install', '--yes'], null).status).toBe(0)
    const doc = tc(b, ['doctor'], null)
    expect(doc.stdout).toMatch(/Claude Code/)
    expect(configRow(doc.stdout)).toBeNull()
  }, 180_000)

  // Modes do not bind for root, and Windows links and modes are another matter.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a settings.json linked to a read-only file in a read-only directory is replaced by a plain file holding the merged content, and install says so', () => {
    const b = box()
    plain(b)
    const store = join(b.home, 'store')
    const target = join(store, 'settings.json')
    mkdirSync(store)
    writeFileSync(target, JSON.stringify({ theme: 'dark' }, null, 2))
    chmodSync(target, 0o444)
    chmodSync(store, 0o555)
    try {
      symlinkSync(target, homeSettings(b))
      const run = tc(b, ['install', '--yes'], null)
      expect(run.status, run.out).toBe(0)
      expect(lstatSync(homeSettings(b)).isSymbolicLink()).toBe(false)
      expect(readJson(homeSettings(b))['theme']).toBe('dark')
      expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
      expect(readJson(target)).toEqual({ theme: 'dark' })
      expect(run.out).toContain(`${homeSettings(b)} was a link to ${target}, which cannot be written there (EACCES): the link is replaced by a plain file holding the merged content`)
    } finally {
      // Back to modes the temp folder can be removed with.
      chmodSync(store, 0o755)
      chmodSync(target, 0o644)
    }
  }, 180_000)

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a settings.json linked to a read-only file in a directory that can be written is replaced the same way, and the read-only file is left as it was', () => {
    const b = box()
    plain(b)
    const store = join(b.home, 'store')
    const target = join(store, 'settings.json')
    mkdirSync(store)
    writeFileSync(target, JSON.stringify({ theme: 'dark' }, null, 2))
    chmodSync(target, 0o444)
    try {
      symlinkSync(target, homeSettings(b))
      const run = tc(b, ['install', '--yes'], null)
      expect(run.status, run.out).toBe(0)
      expect(lstatSync(homeSettings(b)).isSymbolicLink()).toBe(false)
      expect(tcCommands(homeSettings(b)).length).toBeGreaterThan(0)
      expect(readJson(target)).toEqual({ theme: 'dark' })
      expect(run.out).toContain(`${homeSettings(b)} was a link to ${target}, which cannot be written there (EACCES)`)
    } finally {
      chmodSync(target, 0o644)
    }
  }, 180_000)
})
