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
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli, type CliSpawnResult } from '../helpers/cli-spawn.js'
import { writeFakeClaude } from '../journal/standins.js'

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
