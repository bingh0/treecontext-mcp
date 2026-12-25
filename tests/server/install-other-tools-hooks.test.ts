/**
 * Unit u35-other-hooks (D1877, D1878): install and uninstall take no hook that
 * is not treecontext's out of any client's hooks file.
 *
 * The commands are the audit's table of 2026-12-24 (subject 3, finding B2),
 * whole, and what codebase-memory-mcp writes, transcribed from its source
 * (../helpers/other-tools-hooks.ts). Each case is the real CLI in a scratch
 * home and reads the files back off disk. The far side is the clients that
 * read them: Codex CLI is asked by install where it is on PATH; no other runs
 * here. What earlier builds wrote for Cursor, VS Code and Gemini CLI comes
 * from those builds' own writers (../journal/earlier-hooks-files.ts).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { delimiter, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { redirectHome } from '../helpers/home.js'
import { installAgentHookWrappers, upsertVscodeHooks } from '../helpers/earlier-build-writers.js'
import { CODEBASE_MEMORY_MCP, CODEBASE_MEMORY_MCP_CODEX_TOML, KEPT, TAKEN_WRONGLY } from '../helpers/other-tools-hooks.js'
import { EARLIER_HOOKS_FILES } from '../journal/earlier-hooks-files.js'
import { writeFakeAgy, writeFakeClaude } from '../journal/standins.js'

const posix = process.platform !== 'win32'
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

interface Home { home: string; run: (args: string[], env?: Record<string, string>) => CliSpawnResult; at: (...parts: string[]) => string }
/** A scratch home with Claude Code (2.1.358, a stand-in for its version line). */
function mkHome(): Home {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-u35-'))); dirs.push(home)
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  mkdirSync(join(home, 'client-bin'))
  writeFakeClaude(join(home, 'client-bin'), '2.1.358')
  const PATH = `${join(home, 'client-bin')}${delimiter}${process.env['PATH'] ?? ''}`
  return { home, at: (...parts) => join(home, ...parts), run: (args, env = {}) => spawnCli(args, { home, cwd: home, env: { PATH, ...env } }) }
}
const writeJson = (p: string, v: unknown): void => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v, null, 2) + '\n') }
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const hooksOf = (p: string): Record<string, unknown[]> => readJson(p)['hooks'] as Record<string, unknown[]>
/** How many of treecontext's scripts and wrappers a file's bytes name (either slash). */
const ours = (p: string): number => (readFileSync(p, 'utf8').replaceAll('\\\\', '/').match(/\/\.claude\/hooks\/tc-[a-z-]+/g) ?? []).length

/** The table's commands in this home, none of them treecontext's. */
const table = (h: Home): string[] => [...TAKEN_WRONGLY, ...KEPT].map((c) => c.replaceAll('/home/ada', h.home.replace(/\\/g, '/')))
type Group = { matcher: string; hooks: Array<{ type: string; command: string }> }
const grouped = (commands: string[]): Group[] => commands.map((command) => ({ matcher: 'Bash', hooks: [{ type: 'command', command }] }))

const codex = /(\d+)\.(\d+)\.\d+/.exec(spawnSync('codex', ['--version'], { encoding: 'utf8', shell: !posix }).stdout ?? '')
const codexReadsHooks = codex !== null && !(codex[1] === '0' && Number(codex[2]) < 167)

describe('D1877: the audit\'s table through install, a reinstall and an uninstall, every row kept', () => {
  it('in every settings file of Claude Code\'s: the one it reads, a profile\'s that install\'s record names, and one of CCS\'s', () => {
    const h = mkHome()
    // The two rows that name a hook of treecontext's beside something else are the developer's lines: kept, and said (D1854).
    const lines = ['~/bin/after.sh && treecontext hook stop', `${h.home.replace(/\\/g, '/')}/.claude/hooks/tc-stop${posix ? '' : '.cmd'}; ~/bin/mine.sh`]
    const theirs = { ...CODEBASE_MEMORY_MCP['claude v0.10.8'], Notification: [], Stop: [...grouped([...table(h), ...lines]), { matcher: 'git', hooks: [] }] }
    const files = [h.at('.claude', 'settings.json'), h.at('profile', 'settings.json'), h.at('.ccs', 'shared', 'settings.json')]
    mkdirSync(h.at('profile', 'projects'), { recursive: true })
    for (const f of files) writeJson(f, { hooks: theirs })
    for (const what of ['install', 'reinstall']) {
      for (const env of [{}, { CLAUDE_CONFIG_DIR: h.at('profile') }] as Array<Record<string, string>>) {
        const r = h.run(['install', '--yes', '--agent', 'claude'], env)
        expect(r.status, r.out).toBe(0)
      }
      for (const f of files) expect(ours(f), f).toBeGreaterThan(20)
      // A group of theirs may hold treecontext's hooks after its own: read by its start.
      for (const f of files) for (const [event, groups] of Object.entries(theirs)) {
        groups.forEach((g, i) => {
          const now = hooksOf(f)[event]![i] as Group
          expect(now.matcher, `${what}, ${f}, ${event} group ${i}`).toBe(g.matcher)
          expect(now.hooks.slice(0, g.hooks.length), `${what}, ${f}, ${event} group ${i}`).toEqual(g.hooks)
        })
      }
    }
    // From a shell without the profile's folder: its file is one install's record names.
    const gone = h.run(['uninstall', '--yes', '--agent', 'claude'])
    expect(gone.status, gone.out).toBe(1)
    for (const f of files) expect(hooksOf(f), f).toEqual(theirs)
    const said = gone.out.split('\n').filter((l) => l.includes('left as it is in '))
    expect(said).toHaveLength(files.length * lines.length)
    for (const f of files) for (const line of lines) expect(said.filter((l) => l.includes(`left as it is in ${f}, Stop: ${line} — it names treecontext's hook`)), `${f}: ${line}`).toHaveLength(1)
  }, 180_000)

  it.skipIf(!codexReadsHooks)('in Codex CLI\'s hooks.json, byte for byte, and in the [hooks] of its config.toml', () => {
    const h = mkHome()
    const theirs = { ...CODEBASE_MEMORY_MCP['codex v0.13.0'], Stop: grouped(table(h)) }
    // Not laid out or escaped as install writes JSON: only edits of the text keep it.
    const text = JSON.stringify({ hooks: theirs }, null, 4).replaceAll('"Bash"', '"\\u0042ash"')
    mkdirSync(h.at('.codex'))
    writeFileSync(h.at('.codex', 'hooks.json'), text)
    const toml = `# >>> codebase-memory-mcp SessionStart >>>\n${CODEBASE_MEMORY_MCP_CODEX_TOML}# <<< codebase-memory-mcp SessionStart <<<\n`
    writeFileSync(h.at('.codex', 'config.toml'), toml)
    for (const args of [['install', '--yes', '--agent', 'codex'], ['install', '--yes', '--agent', 'codex'], ['uninstall', '--yes', '--agent', 'codex']]) {
      const r = h.run(args)
      expect(r.status, r.out).toBe(0)
      // Its comment markers go with every other comment of a config.toml install rewrites (the run says where the copy is); the hooks' own text does not.
      expect(readFileSync(h.at('.codex', 'config.toml'), 'utf8')).toContain(CODEBASE_MEMORY_MCP_CODEX_TOML)
      if (args[0] === 'install') {
        expect(ours(h.at('.codex', 'hooks.json')), r.out).toBeGreaterThan(5)
        for (const [event, groups] of Object.entries(theirs)) expect(hooksOf(h.at('.codex', 'hooks.json'))[event]!.slice(0, groups.length)).toEqual(groups)
      }
    }
    expect(readFileSync(h.at('.codex', 'hooks.json'), 'utf8')).toBe(text)
  }, 180_000)

  it('in Antigravity CLI\'s hooks.json, byte for byte, in named hooks of the developer\'s', () => {
    const h = mkHome()
    writeFakeAgy(h.at('client-bin'), '1.5.3')
    const file = h.at('.gemini', 'config', 'hooks.json')
    mkdirSync(dirname(file), { recursive: true })
    const text = JSON.stringify({ mine: { PostToolUse: grouped(table(h)) }, 'treecontext-too': { Stop: table(h).map((command) => ({ command, timeout: 5 })) } }, null, 4)
    writeFileSync(file, text)
    for (const again of [false, true]) {
      const r = h.run(['install', '--yes', '--agent', 'agy'])
      expect(r.status, `${again} ${r.out}`).toBe(0)
      expect(ours(file), r.out).toBeGreaterThanOrEqual(5)
    }
    const gone = h.run(['uninstall', '--yes', '--agent', 'agy'])
    expect(gone.status, gone.out).toBe(0)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(text))
    for (const line of text.split('\n').filter((l) => l.includes('"command": '))) expect(readFileSync(file, 'utf8')).toContain(line)
  }, 180_000)
})

describe('D1878: what an earlier build wrote into another client\'s hooks file is known as Claude Code\'s is', () => {
  for (const c of EARLIER_HOOKS_FILES) {
    it(`${c.client}: uninstall takes back what that build wrote and keeps every row of the table`, () => {
      const h = mkHome()
      const theirs = c.lay(h.home, table(h))
      expect(ours(c.file(h.home))).toBeGreaterThan(3)
      const r = h.run(['uninstall', '--yes', '--agent', c.agent])
      expect(r.status, r.out).toBe(0)
      expect(hooksOf(c.file(h.home))).toEqual(theirs)
      expect(readdirSync(h.at('.claude', 'hooks')).filter((n) => n.startsWith(c.wrapper.replace(/(tc-[a-z]+-).*/, '$1')))).toEqual([])
    }, 180_000)

    it(`${c.client}: a line of the developer's that names a wrapper there is kept and said, its wrapper too, until it is gone`, () => {
      const h = mkHome()
      const laid = `"${h.home.replace(/\\/g, '/')}/.claude/hooks/${c.wrapper}"; ~/bin/mine.sh`
      let theirs = c.lay(h.home, [laid])
      const inJson = (s: string): string => JSON.stringify(s).slice(1, -1)
      let now = laid
      const respelled = (json: string, line: string): string => json.replaceAll(inJson(now), () => inJson(line))
      const wrappers = (): string[] => existsSync(h.at('.claude', 'hooks')) ? readdirSync(h.at('.claude', 'hooks')).map((n) => n.replace(/\.cmd$/, '')).filter((n) => n.startsWith('tc-')) : []
      // The wrapper named by its whole path, then by each name a shell knows the home by, and by no other line.
      for (const [args, line] of [
        [['--agent', c.agent], laid], [[], laid],
        [['--agent', c.agent], `~/.claude/hooks/${c.wrapper}; ~/bin/mine.sh`],
        [[], `"$HOME/.claude/hooks/${c.wrapper}"; ~/bin/mine.sh`],
      ] as Array<[string[], string]>) {
        writeFileSync(c.file(h.home), respelled(readFileSync(c.file(h.home), 'utf8'), line))
        theirs = JSON.parse(respelled(JSON.stringify(theirs), line)) as typeof theirs
        now = line
        const r = h.run(['uninstall', '--yes', ...args])
        expect(r.status, r.out).toBe(1)
        expect(r.out).toContain(`${c.name}: left as it is in ${c.file(h.home)}, `)
        expect(r.out).toContain(`${line} — it names treecontext's hook, but install did not write that line`)
        expect(hooksOf(c.file(h.home)), line).toEqual(theirs)
        expect(wrappers(), line).toEqual([c.wrapper])
      }
      writeJson(c.file(h.home), {})
      const done = h.run(['uninstall', '--yes'])
      expect(done.status, done.out).toBe(0)
      expect(wrappers()).toEqual([])
    }, 180_000)
  }

  it('such lines in all three files are each said once by an uninstall that takes Claude Code out too, and Gemini CLI\'s by a hooks-only one, which sweeps nothing of it', () => {
    const h = mkHome()
    expect(h.run(['install', '--yes', '--agent', 'claude']).status).toBe(0)
    const lineOf = (c: (typeof EARLIER_HOOKS_FILES)[number]): string => `"${h.home.replace(/\\/g, '/')}/.claude/hooks/${c.wrapper}"; ~/bin/mine.sh`
    for (const c of EARLIER_HOOKS_FILES) c.lay(h.home, [lineOf(c)])
    for (const [args, clients] of [[['--hooks-only', '--agent', 'claude'], ['Gemini CLI']], [[], ['Cursor', 'VS Code', 'Gemini CLI']]] as Array<[string[], string[]]>) {
      const r = h.run(['uninstall', '--yes', ...args])
      expect(r.status, r.out).toBe(1)
      const said = r.out.split('\n').filter((l) => l.includes('left as it is in '))
      for (const c of EARLIER_HOOKS_FILES) {
        if (!clients.includes(c.client)) continue
        // The line stands on two events in Cursor's file, and once for each shell in VS Code's.
        expect(said.filter((l) => l.includes(`left as it is in ${c.file(h.home)}, `)).length, `${c.client}: ${r.out}`).toBe(c.agent === 'gemini' ? 1 : 2)
      }
      expect(readdirSync(h.at('.claude', 'hooks')).map((n) => n.replace(/\.cmd$/, ''))).toEqual(expect.arrayContaining(EARLIER_HOOKS_FILES.map((c) => c.wrapper)))
    }
  }, 180_000)

  it('Codex CLI: a line of the developer\'s that names an old wrapper of its there keeps that wrapper, the others go', () => {
    const h = mkHome()
    const undo = redirectHome(h.home)
    try { installAgentHookWrappers('codex') } finally { undo() }
    const file = h.at('.codex', 'hooks.json')
    const line = `"${h.home.replace(/\\/g, '/')}/.claude/hooks/tc-codex-session-start"; ~/bin/mine.sh`
    const theirs = { SessionStart: grouped([line]) }
    writeJson(file, { hooks: theirs })
    const wrappers = (): string[] => readdirSync(h.at('.claude', 'hooks')).map((n) => n.replace(/\.cmd$/, '')).filter((n) => n.startsWith('tc-codex-'))
    expect(wrappers()).toHaveLength(4)
    const r = h.run(['uninstall', '--yes', '--agent', 'codex'])
    expect(r.status, r.out).toBe(1)
    expect(r.out).toContain(`${line} — it names treecontext's hook, but install did not write that line`)
    expect(hooksOf(file)).toEqual(theirs)
    expect(wrappers()).toEqual(['tc-codex-session-start'])
  }, 180_000)

  it('a script of the developer\'s with the very name of one of those builds\' wrappers is kept, and named (D1761)', () => {
    const h = mkHome()
    const mine = h.at('.claude', 'hooks', 'tc-cursor-pre-compact')
    const c = EARLIER_HOOKS_FILES[0]!
    c.lay(h.home, [])
    writeFileSync(mine, '#!/bin/bash\necho mine\n', { mode: 0o755 })
    const r = h.run(['uninstall', '--yes'])
    expect(r.status, r.out).toBe(0)
    expect(readFileSync(mine, 'utf8')).toBe('#!/bin/bash\necho mine\n')
    expect(r.out).toContain(`kept ${mine}: it has no "Installed by: treecontext install" line, so install did not write it`)
    expect(readdirSync(h.at('.claude', 'hooks')).filter((n) => n.startsWith('tc-'))).toEqual(['tc-cursor-pre-compact'])
  }, 180_000)

  it('a Copilot entry whose bash command is treecontext\'s and whose powershell command is the developer\'s keeps the developer\'s', () => {
    const h = mkHome()
    const file = h.at('.copilot', 'hooks', 'treecontext.json')
    const undo = redirectHome(h.home)
    try { upsertVscodeHooks(file) } finally { undo() }
    const data = readJson(file) as { hooks: Record<string, Array<Record<string, unknown>>> }
    data.hooks['agentStop']![0]!['powershell'] = '& "C:\\mine\\stop.ps1"'
    writeJson(file, data)
    expect(h.run(['uninstall', '--yes', '--agent', 'vscode']).status).toBe(0)
    expect(hooksOf(file)).toEqual({ agentStop: [{ type: 'command', powershell: '& "C:\\mine\\stop.ps1"', timeoutSec: 15 }] })
  }, 180_000)
})
