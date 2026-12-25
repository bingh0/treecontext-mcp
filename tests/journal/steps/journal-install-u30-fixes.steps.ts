/**
 * journal-install, beta.6 unit u30 (D1852 to D1859): what the audit of
 * 2026-12-24 found install, uninstall and doctor to do or say wrongly.
 *
 * Every run is the real CLI in the world's scratch home, real files and real
 * symbolic links. The foreign parties are Claude Code and Codex CLI, which
 * read the files; neither is run here. The Claude Code version install reads
 * is the stand-in `claude`'s (setClaudeVersion).
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld, openInstallWorld, setClaudeVersion, tcCli } from '../install-harness.js'

const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const writeJson = (p: string, v: unknown): void => writeFileSync(p, JSON.stringify(v, null, 2) + '\n')

/** What a scenario's Given laid down, for its Thens. */
interface U30 { shared?: string; links?: string[]; mode?: number }
const facts = new WeakMap<object, U30>()
const factsOf = (w: InstallWorld): U30 => { const f = facts.get(w) ?? {}; facts.set(w, f); return f }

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
}
