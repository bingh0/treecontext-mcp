/**
 * journal-install, beta.6 unit u9 (D1758 to D1762; the owner's ruling of
 * 2026-12-02): install keeps a record of every file it wrote, by real path and
 * by what went there, and uninstall uses it from any shell; a whole file the
 * developer edited since install wrote it is kept by uninstall and by a
 * reinstall (which keeps the edited copy under the store's home); a script of
 * the developer's whose name starts like treecontext's is never removed.
 *
 * Every run is the real CLI in the world's scratch home, CLAUDE_CONFIG_DIR set
 * deliberately where a scenario names a profile folder (the world's `iEnv`),
 * real files and real symbolic links. The foreign party is Claude Code, which
 * reads the profile folder's files; it is not run here (the documented claim
 * that it reads them is tests/server/claude-config-dir.test.ts's header).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld, openInstallWorld, tcCli } from '../install-harness.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { readRecord, writeRecord } from '../../helpers/install-record.js'
import { skillFileContent } from '../../../src/server/installer.js'

const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
type Hooks = Record<string, Array<{ hooks: Array<{ command: string }> }>>
const tcCommands = (p: string): string[] => {
  if (!existsSync(p)) return []
  const hooks = (readJson(p)['hooks'] ?? {}) as Hooks
  return Object.values(hooks).flatMap((ms) => ms.flatMap((m) => m.hooks.map((h) => h.command))).filter((c) => /tc-[a-z-]+/.test(c))
}
const mcpEntry = (p: string): unknown => ((readJson(p)['mcpServers'] ?? {}) as Record<string, unknown>)['treecontext']
const allowed = (settings: string): string[] => (((readJson(settings)['permissions'] ?? {}) as { allow?: string[] }).allow ?? []).filter((r) => r.startsWith('mcp__treecontext__'))
const skillDirIn = (cfg: string): string => join(cfg, 'skills', 'treecontext-reference')
const hooksDirOf = (w: InstallWorld): string => join(w.ihome!, '.claude', 'hooks')
const EDIT = '\nMy own note about this skill.\n'

/** The outputs of the runs a scenario made, in order (the world holds only the last). */
const outputs = new WeakMap<object, string[]>()
const say = (w: InstallWorld): string => (outputs.get(w) ?? [w.irun!.out]).join('\n')

/** Every file under the world's home with its bytes, the store's own directory apart (install's record and the logs change at every run). */
const filesOf = (w: InstallWorld): Map<string, string> => new Map(readdirSync(w.ihome!, { recursive: true, withFileTypes: true })
  .filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name))
  .filter((p) => !p.startsWith(join(w.ihome!, '.treecontext') + sep))
  .map((p) => [p, readFileSync(p, 'utf8')]))
/** What a run changed or removed, from the files as they were before it. */
const changedBy = new WeakMap<object, string[]>()

/** A store the journal keeps, for the Then that says uninstall left the stores alone. */
function keepAStore(w: InstallWorld): void {
  const storeDir = join(storesDirIn(w.ihome!), 'keepme')
  mkdirSync(storeDir, { recursive: true })
  writeFileSync(join(storeDir, 'treecontext.db'), 'journal bytes')
}

/** A world whose Claude Code is `~/.claude`, treecontext installed, and the reference skill's path. */
async function installedHome(w: InstallWorld): Promise<string> {
  await openInstallWorld(w, ['.claude'])
  const run = tcCli(w, ['install', '--yes'])
  expect(run.status, run.out).toBe(0)
  const skill = join(skillDirIn(join(w.ihome!, '.claude')), 'SKILL.md')
  expect(existsSync(skill), 'install wrote no skill').toBe(true)
  return skill
}

export const installU9RecordDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^treecontext installed for a Claude Code profile kept in a folder of its own$/, async (w: InstallWorld) => {
    await openInstallWorld(w, [])
    w.iProfile = join(w.ihome!, 'profile-a')
    mkdirSync(join(w.iProfile, 'projects'), { recursive: true })
    w.iEnv = { CLAUDE_CONFIG_DIR: w.iProfile }
    keepAStore(w)
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    // The positive half of the Then's absences: each thing is there before uninstall runs, in this same world.
    expect(mcpEntry(join(w.iProfile, '.claude.json')), 'install wrote no MCP entry in the profile').toBeDefined()
    expect(tcCommands(join(w.iProfile, 'settings.json')).length, 'install wrote no hooks in the profile').toBeGreaterThan(0)
    expect(allowed(join(w.iProfile, 'settings.json')).length, 'install wrote no approvals in the profile').toBeGreaterThan(0)
    expect(existsSync(join(skillDirIn(w.iProfile), 'SKILL.md')), 'install wrote no skill in the profile').toBe(true)
  })

  reg.define(/^the developer runs uninstall from a shell where that folder is not set$/, (w: InstallWorld) => {
    delete w.iEnv
    const before = filesOf(w)
    w.irun = tcCli(w, ['uninstall', '--yes'])
    expect(w.irun.status, w.irun.out).toBe(0)
    const after = filesOf(w)
    changedBy.set(w, [...before].filter(([p, bytes]) => after.get(p) !== bytes).map(([p]) => p))
  })

  reg.define(/^the profile's MCP entry, hooks, approvals and reference skill are gone$/, (w: InstallWorld) => {
    const profile = w.iProfile!
    // Guarded: the Given asserts, after its install and in this same world, the MCP entry, the hooks, the approvals and the skill are all in the profile
    expect(mcpEntry(join(profile, '.claude.json'))).toBeUndefined()
    // Guarded: the Given asserts the profile's hooks present after install
    expect(tcCommands(join(profile, 'settings.json'))).toEqual([])
    // Guarded: the Given asserts the profile's approvals present after install
    expect(allowed(join(profile, 'settings.json'))).toEqual([])
    // Guarded: the Given asserts the profile's skill present after install
    expect(existsSync(skillDirIn(profile))).toBe(false)
  })

  reg.define(/^uninstall names each file it changed, and the journal stores are untouched$/, (w: InstallWorld) => {
    const profile = w.iProfile!
    const out = w.irun!.out
    expect(out).toContain(`mcp removed from ${join(profile, '.claude.json')}`)
    expect(out).toContain(`removed from ${join(profile, 'settings.json')}`)
    expect(out).toContain(`skill removed from ${skillDirIn(profile)}`)
    // Each file the run changed or removed, found by comparing the home before and after it: named by its path,
    // the skill by its folder. The hook scripts, which every profile shares, are the exception: they all go
    // under the one line "hooks removed", and none is named (unit u34-test-debt's hand-over says so).
    const changed = changedBy.get(w)!
    const scripts = changed.filter((p) => p.startsWith(hooksDirOf(w) + sep))
    expect(changed.length - scripts.length, changed.join('\n')).toBeGreaterThanOrEqual(3)
    const nameOf = (p: string): string => (p.startsWith(skillDirIn(profile) + sep) ? skillDirIn(profile) : p)
    expect(changed.filter((p) => !scripts.includes(p) && !out.includes(nameOf(p))), out).toEqual([])
    expect(scripts.length).toBeGreaterThan(0)
    expect(out).toMatch(/^Claude Code: hooks removed$/m)
    const kept = join(storesDirIn(w.ihome!), 'keepme', 'treecontext.db')
    expect(existsSync(kept), 'uninstall deleted a journal store').toBe(true)
    expect(readFileSync(kept, 'utf8')).toBe('journal bytes')
  })

  reg.define(/^treecontext installed, and the developer has since edited the reference skill$/, async (w: InstallWorld) => {
    const skill = await installedHome(w)
    appendFileSync(skill, EDIT)
    w.iDeveloperBefore = readFileSync(skill, 'utf8')
    expect(w.iDeveloperBefore).not.toBe(skillFileContent())
  })

  reg.define(/^the edited skill is still there, unchanged, and uninstall says it was kept because it was edited$/, (w: InstallWorld) => {
    const skill = join(skillDirIn(join(w.ihome!, '.claude')), 'SKILL.md')
    expect(readFileSync(skill, 'utf8')).toBe(w.iDeveloperBefore)
    expect(w.irun!.out).toContain(`skill kept in ${skillDirIn(join(w.ihome!, '.claude'))} — you edited it after install wrote it`)
  })

  reg.define(/^two Claude Code profiles whose skills folder links to one shared folder, treecontext installed for both, then reinstalled from one$/, async (w: InstallWorld) => {
    await openInstallWorld(w, [])
    const shared = join(w.ihome!, 'shared-skills')
    mkdirSync(shared)
    const profiles = ['profile-a', 'profile-b'].map((n) => {
      const cfg = join(w.ihome!, n)
      mkdirSync(join(cfg, 'projects'), { recursive: true })
      symlinkSync(shared, join(cfg, 'skills'), 'dir')
      return cfg
    })
    w.iProfile = profiles[0]!
    w.iLinkTarget = shared
    for (const cfg of [...profiles, profiles[0]!]) {
      w.iEnv = { CLAUDE_CONFIG_DIR: cfg }
      const run = tcCli(w, ['install', '--yes'])
      expect(run.status, run.out).toBe(0)
    }
    expect(existsSync(join(shared, 'treecontext-reference', 'SKILL.md')), 'install wrote no skill in the shared folder').toBe(true)
    expect(realpathSync(skillDirIn(profiles[1]!))).toBe(realpathSync(join(shared, 'treecontext-reference')))
    // The record keeps one entry, keyed by the real path, for the one file the two profiles reach (D1758): this
    // is where the keying is observed, since an entry per profile holds the same fingerprint until a build changes the text.
    const named = (readRecord<{ written?: Array<{ real: string; what: string }> }>(w.ihome!)?.written ?? []).filter((e) => e.what === 'whole-file' && e.real.endsWith(join('treecontext-reference', 'SKILL.md')))
    expect(named.map((e) => e.real)).toEqual([realpathSync(join(shared, 'treecontext-reference', 'SKILL.md'))])
  })

  reg.define(/^uninstall runs for both$/, (w: InstallWorld) => {
    const runs: string[] = []
    for (const n of ['profile-a', 'profile-b']) {
      w.iEnv = { CLAUDE_CONFIG_DIR: join(w.ihome!, n) }
      w.irun = tcCli(w, ['uninstall', '--yes'])
      expect(w.irun.status, w.irun.out).toBe(0)
      runs.push(w.irun.out)
    }
    outputs.set(w, runs)
  })

  reg.define(/^the reference skill is gone, and uninstall does not call it edited$/, (w: InstallWorld) => {
    // Guarded: the Given asserts the skill present in the shared folder after install, in this same world
    expect(existsSync(join(w.iLinkTarget!, 'treecontext-reference'))).toBe(false)
    // step-lint: allow unearned-absence -- the needle is the wording of the line the edited-skill scenario's Then asserts present, `skill kept in <dir> — you edited it after install wrote it`, from this same uninstall command; and tests/server/install-beside-developer-hooks.test.ts asserts the same line for an edited skill
    expect(say(w)).not.toMatch(/edited|skill kept/)
  })

  reg.define(/^a script of the developer's named "tc-notes" in the folder that holds treecontext's hook scripts$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    mkdirSync(hooksDirOf(w), { recursive: true })
    writeFileSync(join(hooksDirOf(w), 'tc-notes'), '#!/bin/bash\necho my own notes\n', { mode: 0o755 })
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    // The positive half: treecontext's own scripts are there beside it, and go.
    expect(readdirSync(hooksDirOf(w)).filter((f) => f.startsWith('tc-') && f !== 'tc-notes').length, 'install wrote no script').toBeGreaterThan(0)
  })

  reg.define(/^"tc-notes" is still there, and uninstall names it as kept$/, (w: InstallWorld) => {
    const file = join(hooksDirOf(w), 'tc-notes')
    expect(readFileSync(file, 'utf8')).toBe('#!/bin/bash\necho my own notes\n')
    expect(w.irun!.out).toContain(`kept ${file}: it has no "Installed by: treecontext install" line, so install did not write it`)
    // Everything else of treecontext's in that folder went: the keeping is by the script's own line, not a blanket.
    expect(readdirSync(hooksDirOf(w))).toEqual(['tc-notes'])
  })

  reg.define(/^install is run again over what it wrote$/, (w: InstallWorld) => {
    // Install as the developer types it; `install --force` over an edited file is
    // tests/server/install-beside-developer-hooks.test.ts, through the same CLI.
    w.irun = tcCli(w, ['install', '--yes'])
    expect(w.irun.status, w.irun.out).toBe(0)
  })

  reg.define(/^the reference skill is as this build writes it$/, (w: InstallWorld) => {
    expect(readFileSync(join(skillDirIn(join(w.ihome!, '.claude')), 'SKILL.md'), 'utf8')).toBe(skillFileContent())
  })

  reg.define(/^the edited copy is kept in a dated folder under the store's home, and install says where$/, (w: InstallWorld) => {
    const replaced = join(w.ihome!, '.treecontext', 'replaced')
    const folders = readdirSync(replaced)
    expect(folders).toHaveLength(1)
    expect(folders[0]).toMatch(/^\d{8}T\d{6}Z$/)
    const copy = join(replaced, folders[0]!, 'treecontext-reference-SKILL.md')
    expect(readFileSync(copy, 'utf8'), 'the kept copy is not the developer\'s edited file').toBe(w.iDeveloperBefore)
    expect(w.irun!.out).toContain(`your edited copy is kept at ${copy}`)
  })

  // ── u39: the first install over one that kept no record of its files (D1890) ──
  // This build's install, taken back to what 0.1.0-beta.5 leaves (run: its record is there and has no `written`),
  // with an older text in one script no one edited. The run over the published release itself is in the unit's
  // hand-over: no test may count on a release installed on the machine.
  const recordless = new WeakMap<object, { asBuilt: Map<string, string>; replaced: Map<string, string> }>()
  const wholeFiles = (w: InstallWorld): string[] => [
    join(skillDirIn(join(w.ihome!, '.claude')), 'SKILL.md'),
    ...readdirSync(hooksDirOf(w)).filter((f) => f.startsWith('tc-')).map((f) => join(hooksDirOf(w), f)),
  ]
  const keptCopies = (w: InstallWorld): string[] => readdirSync(join(w.ihome!, '.treecontext', 'replaced'), { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name)).sort()

  reg.define(/^treecontext as an earlier release installed it, with no record of its files, and the developer's edits in the reference skill and one hook script$/, async (w: InstallWorld) => {
    const skill = await installedHome(w)
    const ext = process.platform === 'win32' ? '.cmd' : ''
    const asBuilt = new Map(wholeFiles(w).map((p) => [p, readFileSync(p, 'utf8')]))
    // Every script this build writes and the launcher: more than the three changed below.
    expect(asBuilt.size).toBeGreaterThan(10)
    appendFileSync(skill, EDIT)
    appendFileSync(join(hooksDirOf(w), `tc-stop${ext}`), '# my own line\n')
    const older = join(hooksDirOf(w), `tc-pre-compact${ext}`)
    writeFileSync(older, asBuilt.get(older)!.replace('pre-compact hook', 'pre-compact hook of an older release'))
    const state = readRecord<Record<string, unknown>>(w.ihome!)!
    expect(state['written'], 'install recorded nothing, so taking it out shows nothing').toBeDefined()
    delete state['written']
    writeRecord(w.ihome!, state)
    const replaced = new Map([...asBuilt.keys()].map((p) => [p, readFileSync(p, 'utf8')] as const).filter(([p, now]) => now !== asBuilt.get(p)))
    expect(replaced.size).toBe(3)
    recordless.set(w, { asBuilt, replaced })
  })

  reg.define(/^the reference skill and every hook script are as this build writes them$/, (w: InstallWorld) => {
    const { asBuilt } = recordless.get(w)!
    expect(new Map(wholeFiles(w).map((p) => [p, readFileSync(p, 'utf8')]))).toEqual(asBuilt)
  })

  reg.define(/^each file it replaced is kept, byte for byte, in a dated folder under the store's home, and install says where and why$/, (w: InstallWorld) => {
    const lines = w.irun!.out.split('\n')
    const said: string[] = []
    for (const [path, bytes] of recordless.get(w)!.replaced) {
      const line = lines.find((l) => l.includes(`${path} [updated`))
      expect(line, w.irun!.out).toContain("the file is from an earlier install that left no record of it, so install cannot tell an edit of yours from an older build's text")
      const copy = /a copy of it as it was is kept at (.*)\]$/.exec(line!)![1]!
      expect(copy.slice(join(w.ihome!, '.treecontext', 'replaced').length + 1).split(sep)[0]).toMatch(/^\d{8}T\d{6}Z$/)
      expect(readFileSync(copy, 'utf8'), path).toBe(bytes)
      said.push(copy)
    }
    // Those and no other: a file that was already right is not copied.
    expect(keptCopies(w)).toEqual(said.sort())
  })

  reg.define(/^the install after that one keeps no further copy$/, (w: InstallWorld) => {
    const before = keptCopies(w)
    expect(before.length).toBeGreaterThan(0)
    const run = tcCli(w, ['install', '--yes'])
    expect(run.status, run.out).toBe(0)
    expect(keptCopies(w)).toEqual(before)
    // Each line is the file's name and its state, with nothing said beside it.
    for (const path of recordless.get(w)!.replaced.keys()) {
      expect(run.out).toMatch(path.endsWith('SKILL.md') ? /skill: .*SKILL\.md \[skipped — already present\]/ : new RegExp(`${basename(path)} \\[unchanged\\]`))
    }
  })

  // ── u13: a file of the developer's beside the skill, and a `cbm-` script of the developer's (D1768, D1769) ──
  const BESIDE = '# My own notes, kept beside the skill.\n'
  reg.define(/^treecontext installed, and the developer has put a file of their own beside the reference skill$/, async (w: InstallWorld) => {
    const skill = await installedHome(w)
    writeFileSync(join(skillDirIn(join(w.ihome!, '.claude')), 'notes.md'), BESIDE)
    expect(existsSync(skill), 'install wrote no skill').toBe(true)
  })

  reg.define(/^the reference skill's file is gone, the developer's file is still there unchanged, and uninstall names it as kept$/, (w: InstallWorld) => {
    const dir = skillDirIn(join(w.ihome!, '.claude'))
    // Guarded: the Given asserts the skill's file present after install, in this same world
    expect(existsSync(join(dir, 'SKILL.md'))).toBe(false)
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe(BESIDE)
    expect(w.irun!.out).toContain(`kept ${join(realpathSync(dir), 'notes.md')} beside the skill`)
  })

  reg.define(/^a script of the developer's named "cbm-notes" in the folder that holds treecontext's hook scripts$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    mkdirSync(hooksDirOf(w), { recursive: true })
    writeFileSync(join(hooksDirOf(w), 'cbm-notes'), '#!/bin/bash\necho my own notes\n', { mode: 0o755 })
  })

  reg.define(/^"cbm-notes" is still there, and install names it as kept$/, (w: InstallWorld) => {
    const file = join(hooksDirOf(w), 'cbm-notes')
    expect(readFileSync(file, 'utf8')).toBe('#!/bin/bash\necho my own notes\n')
    const said = `kept: it has no "Installed by: treecontext install" line, so install did not write it`
    // Once, counted by the path alone so any other line naming it is caught: the result line the caller prints is the one place the fact is said.
    const named = w.irun!.out.split('\n').filter((l) => l.includes(file))
    expect(named.length).toBe(1)
    expect(named[0]).toContain(said)
    // The positive half: this same install did write treecontext's own scripts beside it.
    expect(readdirSync(hooksDirOf(w)).filter((f) => f.startsWith('tc-')).length, 'install wrote no script').toBeGreaterThan(0)
  })
}
