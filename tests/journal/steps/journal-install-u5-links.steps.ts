/**
 * journal-install, beta.6 unit u5 (D1740, D1741; the owner's rulings of
 * 2026-12-02): install writes a settings file that is a link to a file not
 * made yet where the link points, and never replaces a link without saying
 * so; with CLAUDE_CONFIG_DIR set, install never takes treecontext's hooks out
 * of ~/.claude/settings.json.
 *
 * Every run is the real CLI in the world's scratch home, CLAUDE_CONFIG_DIR
 * set deliberately to a directory inside it (the world's `iEnv`), real
 * symbolic links, real files. The reader on the far side is Claude Code,
 * which is not run here: "Claude Code reads this file" is the client's
 * documented claim (tests/server/claude-config-dir.test.ts, header), and what
 * a launcher does with ~/.claude/settings.json is not run at all (D1741).
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld, openInstallWorld, setClaudeVersion, tcCli } from '../install-harness.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { readEventList } from '../event-list.js'

const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
type Hooks = Record<string, Array<{ hooks: Array<{ command: string }> }>>
const tcCommands = (p: string): string[] => {
  if (!existsSync(p)) return []
  const hooks = (readJson(p)['hooks'] ?? {}) as Hooks
  return Object.values(hooks).flatMap((ms) => ms.flatMap((m) => m.hooks.map((h) => h.command))).filter((c) => /tc-[a-z-]+/.test(c))
}
/** treecontext's hooks of a settings file, one line each: the event, its matcher, the command. */
const tcHooks = (p: string): Array<{ event: string; matcher: string | null; command: string }> =>
  Object.entries((readJson(p)['hooks'] ?? {}) as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>)
    .flatMap(([event, ms]) => ms.flatMap((m) => m.hooks.map((h) => ({ event, matcher: m.matcher ?? null, command: h.command }))))
    .filter((h) => /tc-[a-z-]+/.test(h.command))
/**
 * The file holds the block. The events are held against the list of Claude
 * Code's own (events.json, itself held against the client's reference and the
 * recordings), so an event missing from the block shows here too: read from
 * the block's writer they could not differ. The matchers are the writer's.
 */
function holdsTheBlock(p: string): void {
  const found = tcHooks(p)
  const wired = readEventList().events.filter((e) => e.disposition === 'wired').map((e) => e.event)
  expect([...new Set(found.map((h) => h.event))].sort(), p).toEqual(wired.sort())
  const matchers = Object.entries(claudeHooksBlock()).flatMap(([event, ms]) => ms.map((m) => `${event} ${m.matcher ?? ''}`))
  expect([...new Set(found.map((h) => `${h.event} ${h.matcher ?? ''}`))].sort(), p).toEqual(matchers.sort())
}
const homeSettings = (w: InstallWorld): string => join(w.ihome!, '.claude', 'settings.json')
const profileSettings = (w: InstallWorld): string => join(w.iProfile!, 'settings.json')

/** A world with no Claude Code of its own in ~/.claude, and a profile directory CLAUDE_CONFIG_DIR names. */
async function profileWorld(w: InstallWorld): Promise<void> {
  await openInstallWorld(w, [])
  w.iProfile = join(w.ihome!, 'profile-a')
  mkdirSync(join(w.iProfile, 'projects'), { recursive: true })
  w.iEnv = { CLAUDE_CONFIG_DIR: w.iProfile }
  // A Claude Code that has every event of the block (D1821).
  setClaudeVersion(w, '2.1.358')
}

/** ~/.claude/settings.json as an earlier build wrote it: the block, one command's text older, and no Claude Code profile of its own there. */
function olderBlockInHome(w: InstallWorld): void {
  const env = w.iEnv
  delete w.iEnv
  mkdirSync(join(w.ihome!, '.claude', 'projects'), { recursive: true })
  const run = tcCli(w, ['install', '--yes'])
  if (env) w.iEnv = env
  expect(run.status, run.out).toBe(0)
  const data = readJson(homeSettings(w))
  const first = Object.values(data['hooks'] as Hooks).flat().flatMap((m) => m.hooks).find((h) => /tc-[a-z-]+/.test(h.command))!
  first.command = `${first.command} --from-an-older-build`
  writeFileSync(homeSettings(w), JSON.stringify(data, null, 2) + '\n')
  // What marked ~/.claude as a Claude Code profile (its `projects`) goes, so nothing reads the file.
  rmDir(join(w.ihome!, '.claude', 'projects'))
  expect(existsSync(profileSettings(w))).toBe(false)
}
const rmDir = (p: string): void => rmSync(p, { recursive: true, force: true })

export const installU5LinksDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^a Claude Code profile named by CLAUDE_CONFIG_DIR whose settings\.json links to a file not made yet, in a directory that exists and can be written$/, async (w: InstallWorld) => {
    await profileWorld(w)
    const store = join(w.ihome!, 'shared')
    mkdirSync(store)
    w.iLinkTarget = join(store, 'settings.json')
    symlinkSync(w.iLinkTarget, profileSettings(w))
    expect(existsSync(w.iLinkTarget)).toBe(false)
  })

  reg.define(/^a Claude Code profile named by CLAUDE_CONFIG_DIR whose settings\.json links to a file in a directory that does not exist$/, async (w: InstallWorld) => {
    await profileWorld(w)
    w.iLinkTarget = join(w.ihome!, 'not-made', 'settings.json')
    symlinkSync(w.iLinkTarget, profileSettings(w))
    expect(existsSync(join(w.ihome!, 'not-made'))).toBe(false)
  })

  reg.define(/^the file the link points to holds the hooks block this build writes$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(existsSync(w.iLinkTarget!), 'the file the link points to was not made').toBe(true)
    holdsTheBlock(w.iLinkTarget!)
  })

  reg.define(/^settings\.json is still a link to it$/, (w: InstallWorld) => {
    expect(lstatSync(profileSettings(w)).isSymbolicLink()).toBe(true)
    expect(readlinkSync(profileSettings(w))).toBe(w.iLinkTarget)
    expect(realpathSync(profileSettings(w))).toBe(realpathSync(w.iLinkTarget!))
  })

  reg.define(/^settings\.json is a plain file holding the hooks block this build writes$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(lstatSync(profileSettings(w)).isSymbolicLink()).toBe(false)
    holdsTheBlock(profileSettings(w))
  })

  reg.define(/^install says settings\.json was a link, naming where it pointed$/, (w: InstallWorld) => {
    expect(w.irun!.out).toContain(`${profileSettings(w)} was a link to ${w.iLinkTarget}, which does not exist and cannot be created there (ENOENT): the link is replaced by a plain file holding the merged content`)
  })

  reg.define(/^the directory the link pointed into is still not there$/, (w: InstallWorld) => {
    expect(existsSync(join(w.ihome!, 'not-made'))).toBe(false)
  })

  reg.define(/^a Claude Code profile named by CLAUDE_CONFIG_DIR, and ~\/\.claude\/settings\.json holding treecontext's hooks block as an older build wrote it, with nothing on the machine that reads that file$/, async (w: InstallWorld) => {
    await profileWorld(w)
    olderBlockInHome(w)
  })

  reg.define(/^~\/\.claude\/settings\.json holds the same hooks block as the profile's settings\.json, as this build writes it$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).toBe(0)
    holdsTheBlock(profileSettings(w))
    // Hook for hook: the event, the matcher and the command.
    expect(tcHooks(homeSettings(w))).toEqual(tcHooks(profileSettings(w)))
    expect(tcCommands(homeSettings(w)).some((c) => c.includes('--from-an-older-build'))).toBe(false)
  })

  reg.define(/^install says treecontext's block is kept in ~\/\.claude\/settings\.json$/, (w: InstallWorld) => {
    expect(w.irun!.out).toContain(`treecontext's also in ${homeSettings(w)}, kept and written as this build writes them`)
  })

  reg.define(/^install has run$/, (w: InstallWorld) => {
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(tcCommands(profileSettings(w)).length).toBeGreaterThan(0)
    expect(tcCommands(homeSettings(w)).length).toBeGreaterThan(0)
  })

  reg.define(/^neither settings file holds any hook of treecontext's$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(tcCommands(profileSettings(w))).toEqual([])
    expect(tcCommands(homeSettings(w))).toEqual([])
  })
}
