/**
 * journal-install, beta.6 unit u35 (D1877 to D1879): install and uninstall never
 * touch a hook that is not treecontext's.
 *
 * Every run is the real CLI in the world's scratch home. The foreign parties
 * are the clients that read the files (Codex CLI reads its own here, asked by
 * install; no Claude Code runs) and the tools whose hooks stand in them:
 * codebase-memory-mcp's are transcribed from its source
 * (tests/helpers/other-tools-hooks.ts), the rest are made up. The events are
 * the ones the block install writes names, never a list of this file's.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld, codexReading, openInstallWorld, setClaudeVersion, tcCli } from '../install-harness.js'
import { EARLIER_HOOKS_FILES, type EarlierHooksFile } from '../earlier-hooks-files.js'
import { CBM_COMMANDS, CODEBASE_MEMORY_MCP, hooksTogether, onEveryEventOf, type HooksMap } from '../../helpers/other-tools-hooks.js'
import { claudeHooksBlock } from '../../../src/server/installer.js'
import { codexHooksBlock } from '../../../src/server/codex-hooks.js'

/** A hooks file other tools' hooks stand in: what they are, the file's text before, and after each run. */
interface HooksFile { path: string; theirs: HooksMap; before: string; block: HooksMap; after: string[] }
const files = new WeakMap<object, HooksFile[]>()

const lay = (path: string, theirs: HooksMap, block: HooksMap, rest: Record<string, unknown> = {}): HooksFile => {
  mkdirSync(dirname(path), { recursive: true })
  const before = JSON.stringify({ ...rest, hooks: theirs }, null, 2) + '\n'
  writeFileSync(path, before)
  return { path, theirs, before, block, after: [] }
}
const hooksIn = (text: string): HooksMap => (JSON.parse(text) as { hooks: HooksMap }).hooks
/** The hooks of treecontext's in a file, by the folder and the name of the script each runs (either slash, as Windows writes both). */
const ours = (text: string): string[] => [...text.replaceAll('\\\\', '/').matchAll(/\/\.claude\/hooks\/tc-[a-z-]+/g)].map((m) => m[0])

/** Every hook of `theirs` stands in `text` at the event, the group and the index it had, the group's matcher as it was and its text byte for byte, in order. */
function expectTheirsAtTheirPlaces(text: string, theirs: HooksMap, when: string): void {
  const now = hooksIn(text)
  let from = 0
  for (const event of Object.keys(theirs)) {
    theirs[event]!.forEach((group, g) => {
      expect(now[event]?.[g]?.matcher, `${when}: ${event} group ${g}`).toBe(group.matcher)
      group.hooks.forEach((hook, i) => {
        expect(JSON.stringify(now[event]![g]!.hooks[i]), `${when}: ${event} group ${g} hook ${i}`).toBe(JSON.stringify(hook))
        const written = JSON.stringify(hook, null, 2).replaceAll('\n', '\n          ')
        const at = text.indexOf(written, from)
        expect(at, `${when}: the text of ${event} group ${g} hook ${i} is not where it was in the order`).toBeGreaterThanOrEqual(0)
        from = at + written.length
      })
    })
  }
}

export const installU35OtherHooksDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^Claude Code and Codex CLI 0\.167\.0, their hooks files holding other tools' hooks on every event treecontext wires there, codebase-memory-mcp's among them and some of Claude Code's in the very group treecontext's own hook joins$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude', '.codex'])
    setClaudeVersion(w, '2.1.358')
    codexReading(w, '0.167.0')
    const claude = claudeHooksBlock()
    const codex = codexHooksBlock()
    const { 'claude v0.5.6': first, 'claude v0.10.8': shell, 'claude v0.13.0': binary, 'codex v0.13.0': forCodex } = CODEBASE_MEMORY_MCP
    files.set(w, [
      // `Notification`: an event treecontext wires nothing on.
      lay(join(w.ihome!, '.claude', 'settings.json'), hooksTogether(shell, onEveryEventOf(claude), binary, first, { Notification: [{ hooks: [{ type: 'command', command: 'notify-send --tag cbm-ok done' }] }] }), claude, { theme: 'dark' }),
      lay(join(w.ihome!, '.codex', 'hooks.json'), hooksTogether(forCodex, onEveryEventOf(codex)), codex),
    ])
    for (const f of files.get(w)!) {
      expect(Object.keys(f.theirs), f.path).toEqual(expect.arrayContaining(Object.keys(f.block)))
      expect(ours(f.before)).toEqual([])
    }
  })

  reg.define(/^install is run, then run again, and then uninstall$/, (w: InstallWorld) => {
    for (const args of [['install', '--yes'], ['install', '--yes'], ['uninstall', '--yes']]) {
      w.irun = tcCli(w, args)
      expect(w.irun.status, w.irun.out).toBe(0)
      for (const f of files.get(w)!) f.after.push(readFileSync(f.path, 'utf8'))
    }
  })

  reg.define(/^after each of the three every one of those hooks is where it was, on its event, in its group and at its place there, byte for byte$/, (w: InstallWorld) => {
    for (const f of files.get(w)!) {
      expect(f.after).toHaveLength(3)
      f.after.forEach((text, run) => { expectTheirsAtTheirPlaces(text, f.theirs, `${f.path} after ${['the install', 'the reinstall', 'the uninstall'][run]}`) })
    }
  })

  reg.define(/^treecontext's own hooks stood in both files from the first install until the uninstall$/, (w: InstallWorld) => {
    for (const f of files.get(w)!) {
      const wanted = ours(JSON.stringify(f.block)).sort()
      expect(wanted.length).toBeGreaterThan(5)
      expect(f.after.map((text) => ours(text).sort()), f.path).toEqual([wanted, wanted, []])
    }
    // Some of Claude Code's stand in a group another tool's hook is in: the case where a hook of theirs could move.
    const shared = Object.values(hooksIn(files.get(w)![0]!.after[0]!)).flat().filter((g) => ours(JSON.stringify(g)).length > 0 && g.hooks.some((h) => ours(JSON.stringify(h)).length === 0))
    expect(shared.length).toBeGreaterThanOrEqual(Object.values(claudeHooksBlock()).flat().length)
  })

  reg.define(/^after the uninstall both files are byte for byte what they were before the first install$/, (w: InstallWorld) => {
    for (const f of files.get(w)!) expect(f.after[2], f.path).toBe(f.before)
  })

  const earlier = new WeakMap<object, { of: EarlierHooksFile; theirs: Record<string, unknown[]> }>()
  reg.define(/^(Cursor|VS Code|Gemini CLI)'s hooks file as an earlier build left it, with other tools' hooks beside its own whose commands read like its own, codebase-memory-mcp's among them$/, async (w: InstallWorld, client: string) => {
    await openInstallWorld(w, ['.claude'])
    const of = EARLIER_HOOKS_FILES.find((f) => f.client === client)!
    // That build registered the server too, as this one does; Gemini CLI's entry is in the file laid below.
    if (of.agent !== 'gemini') expect(tcCli(w, ['install', '--yes', '--agent', of.agent]).status).toBe(0)
    const theirs = of.lay(w.ihome!, [
      ...CBM_COMMANDS, 'bash ~/bin/etc-cursor-notes.sh', 'bash ~/bin/tc-vscode-mine', 'bash ~/bin/tc-gemini-mine',
      ...['cursor', 'vscode', 'gemini'].map((c) => `node /opt/othertool/dist/hooks/${c}/session-start.js`),
    ])
    expect(ours(readFileSync(of.file(w.ihome!), 'utf8')).length).toBeGreaterThan(3)
    earlier.set(w, { of, theirs })
  })

  reg.define(/^every hook of those tools is in that file as it was and in its order, and none of treecontext's$/, (w: InstallWorld) => {
    const { of, theirs } = earlier.get(w)!
    expect(w.irun!.status, w.irun!.out).toBe(0)
    const text = readFileSync(of.file(w.ihome!), 'utf8')
    expect(JSON.stringify(hooksIn(text))).toBe(JSON.stringify(theirs))
    expect(ours(text)).toEqual([])
  })

  const added = new WeakMap<object, string>()
  reg.define(/^Claude Code with treecontext installed by this build, and codebase-memory-mcp's hooks then added to its settings file after treecontext's, some under the matchers treecontext's stand under$/, async (w: InstallWorld) => {
    await openInstallWorld(w, ['.claude'])
    setClaudeVersion(w, '2.1.358')
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    const file = join(w.ihome!, '.claude', 'settings.json')
    const data = JSON.parse(readFileSync(file, 'utf8')) as { hooks: HooksMap }
    const theirs = CODEBASE_MEMORY_MCP['claude v0.13.0']
    data.hooks = hooksTogether(data.hooks, theirs)
    const shared = theirs['SessionStart']!.map((g) => g.matcher)
    expect(claudeHooksBlock()['SessionStart']!.map((g) => g.matcher)).toEqual(expect.arrayContaining(shared))
    added.set(w, JSON.stringify(data, null, 2) + '\n')
    writeFileSync(file, added.get(w)!)
  })

  reg.define(/^the settings file is byte for byte as that tool left it, and install says it is unchanged$/, (w: InstallWorld) => {
    const file = join(w.ihome!, '.claude', 'settings.json')
    expect(w.irun!.status, w.irun!.out).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(added.get(w))
    expect(w.irun!.out).toContain(`  hooks: ${file} [unchanged]`)
  })
}
