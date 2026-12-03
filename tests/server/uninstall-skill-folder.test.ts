/**
 * Unit u13 (D1768, D1769, review u9 N1 and N2): what uninstall does with the
 * reference skill's folder, what a dry-run uninstall prints for the MCP file,
 * and what install does with a `cbm-` script. The real CLI in scratch homes
 * (spawnCli), real files and real symbolic links; paths built with join, so
 * they hold on Windows.
 *
 * - D1768: uninstall removes treecontext's own `SKILL.md`, then the folder only
 *   if it is left empty; a file of the developer's beside it stays and is named.
 *   A skill folder that is itself a link is followed to the real folder.
 * - N1: a dry run says `mcp removed from ~/.claude.json` once.
 * - D1769: install removes a `cbm-` script only when it carries install's
 *   marker line; one without is kept and named.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function mkHome(): { home: string; proj: string } {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-u13-home-'))); dirs.push(home)
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-u13-proj-'))); dirs.push(proj)
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  return { home, proj }
}
const run = (home: string, proj: string, args: string[], cfg: string | null): CliSpawnResult =>
  spawnCli(args, { home, cwd: proj, env: cfg === null ? {} : { CLAUDE_CONFIG_DIR: cfg } })
const SKILL = 'treecontext-reference'
const count = (text: string, needle: string): number => text.split(needle).length - 1

describe('D1768: a file of the developer\'s beside the reference skill', () => {
  it('uninstall removes the skill\'s file, keeps the developer\'s file unchanged and names it, and keeps the folder', () => {
    const { home, proj } = mkHome()
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    const dir = join(home, '.claude', 'skills', SKILL)
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(true)
    writeFileSync(join(dir, 'notes.md'), 'mine\n')
    writeFileSync(join(dir, 'todo.md'), 'mine too\n')
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, r.out).toBe(0)
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(false)
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('mine\n')
    expect(readFileSync(join(dir, 'todo.md'), 'utf8')).toBe('mine too\n')
    expect(r.out).toContain(`${join(dir, 'notes.md')}`)
    // Two files: the line says "files", not "a file".
    expect(r.out).toMatch(/beside the skill: not files install wrote, and the folder stays/)
  }, 180_000)

  it('with nothing else in it, the folder goes with the file; a dry run removes nothing and says what it would do', () => {
    const { home, proj } = mkHome()
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    const dir = join(home, '.claude', 'skills', SKILL)
    const dry = run(home, proj, ['uninstall', '--yes', '--dry-run'], null)
    expect(dry.status, dry.out).toBe(0)
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(true)
    expect(dry.out).toContain(`skill removed from ${dir}`)
    const r = run(home, proj, ['uninstall', '--yes'], null)
    expect(r.status, r.out).toBe(0)
    expect(existsSync(dir)).toBe(false)
    expect(r.out).toContain(`skill removed from ${dir}`)
  }, 180_000)

  it('a skill folder shared by two profiles as a link: the file goes from the real folder, the link and folder with it when nothing else is there', () => {
    const { home, proj } = mkHome()
    rmSync(join(home, '.claude', 'projects'), { recursive: true, force: true })
    const shared = join(home, 'shared-ref')
    mkdirSync(shared)
    const profiles = ['pa', 'pb'].map((n) => {
      const cfg = join(home, n)
      mkdirSync(join(cfg, 'skills'), { recursive: true })
      mkdirSync(join(cfg, 'projects'), { recursive: true })
      symlinkSync(shared, join(cfg, 'skills', SKILL), 'dir')
      return cfg
    })
    for (const cfg of profiles) expect(run(home, proj, ['install', '--yes'], cfg).status).toBe(0)
    expect(existsSync(join(shared, 'SKILL.md'))).toBe(true)
    const r = run(home, proj, ['uninstall', '--yes'], profiles[0]!)
    expect(r.status, r.out).toBe(0)
    expect(existsSync(join(shared, 'SKILL.md'))).toBe(false)
    expect(existsSync(shared)).toBe(false)
    expect(() => lstatSync(join(profiles[0]!, 'skills', SKILL)), 'the link is still there').toThrow()
    expect(r.out).toContain(`skill removed from ${join(profiles[0]!, 'skills', SKILL)}`)
  }, 180_000)

  it('a shared skill folder that also holds a file of the developer\'s: the skill\'s file goes, the link and the folder stay, the file is named', () => {
    const { home, proj } = mkHome()
    rmSync(join(home, '.claude', 'projects'), { recursive: true, force: true })
    const shared = join(home, 'shared-ref')
    mkdirSync(shared)
    const cfg = join(home, 'pa')
    mkdirSync(join(cfg, 'skills'), { recursive: true })
    mkdirSync(join(cfg, 'projects'), { recursive: true })
    symlinkSync(shared, join(cfg, 'skills', SKILL), 'dir')
    expect(run(home, proj, ['install', '--yes'], cfg).status).toBe(0)
    writeFileSync(join(shared, 'notes.md'), 'mine\n')
    const r = run(home, proj, ['uninstall', '--yes'], cfg)
    expect(r.status, r.out).toBe(0)
    expect(existsSync(join(shared, 'SKILL.md'))).toBe(false)
    expect(readdirSync(shared)).toEqual(['notes.md'])
    expect(existsSync(join(cfg, 'skills', SKILL, 'notes.md'))).toBe(true)
    expect(r.out).toContain(`kept ${join(shared, 'notes.md')} beside the skill`)
  }, 180_000)
})

describe('review u9 N1: a dry-run uninstall says the MCP entry of ~/.claude.json once', () => {
  it('with no variable set, the line for ~/.claude.json appears once', () => {
    const { home, proj } = mkHome()
    expect(run(home, proj, ['install', '--yes'], null).status).toBe(0)
    const r = run(home, proj, ['uninstall', '--yes', '--dry-run'], null)
    expect(r.status, r.out).toBe(0)
    expect(count(r.out, `mcp removed from ${join(home, '.claude.json')}`)).toBe(1)
  }, 180_000)
})

describe('D1769: install and a script named cbm-', () => {
  it('keeps one with no marker line and names it; removes one that carries the marker, and says so', () => {
    const { home, proj } = mkHome()
    const hooks = join(home, '.claude', 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(join(hooks, 'cbm-notes'), '#!/bin/bash\necho mine\n', { mode: 0o755 })
    // Hand-written: no published build wrote a cbm- script, so there is no recording of a marked one.
    writeFileSync(join(hooks, 'cbm-marked'), '#!/bin/bash\n# Installed by: treecontext install\nexit 0\n', { mode: 0o755 })
    const r = run(home, proj, ['install', '--yes'], null)
    expect(r.status, r.out).toBe(0)
    expect(readFileSync(join(hooks, 'cbm-notes'), 'utf8')).toBe('#!/bin/bash\necho mine\n')
    expect(existsSync(join(hooks, 'cbm-marked'))).toBe(false)
    expect(count(r.out, `${join(hooks, 'cbm-notes')} [skipped — kept: it has no "Installed by: treecontext install" line, so install did not write it]`)).toBe(1)
    expect(count(r.out, join(hooks, 'cbm-notes'))).toBe(1)
  }, 180_000)

  it('a dry run removes neither and names the unmarked one as kept', () => {
    const { home, proj } = mkHome()
    const hooks = join(home, '.claude', 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(join(hooks, 'cbm-notes'), 'mine\n')
    writeFileSync(join(hooks, 'cbm-marked'), '# Installed by: treecontext install\n')
    const r = run(home, proj, ['install', '--yes', '--dry-run'], null)
    expect(r.status, r.out).toBe(0)
    expect(readdirSync(hooks).sort()).toEqual(['cbm-marked', 'cbm-notes'])
    expect(count(r.out, `${join(hooks, 'cbm-notes')} [skipped — kept:`)).toBe(1)
  }, 180_000)
})
