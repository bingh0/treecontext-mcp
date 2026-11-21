/**
 * An import cycle through the persistence layer fails here, not only in the
 * built CLI (round three of the fork unit's reviews: a cycle left
 * `HANDOFF_LANE_PREFIX` read before its module had initialised, and the CLI
 * died at start on export, import and handoff). Each module named is
 * imported FIRST, on its own, in a fresh process, so a cycle that only
 * bites in one load order shows; the built CLI is started on the commands
 * that died; and the owner resolution's leaf stays a leaf.
 */
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { nodeTsArgs, sandboxedSpawnEnv } from './helpers/cli-spawn.js'

const ROOT = process.cwd()
const FIRST = [
  'src/runs.ts', 'src/persistence/writer-heal.ts', 'src/persistence/run-by-names.ts', 'src/persistence/store.ts',
  'src/fork-owner.ts', 'src/fork-move.ts', 'src/fork-history-read.ts', 'src/workflow-runs.ts', 'src/flat-store.ts',
  'src/server/ingestion.ts', 'src/handoff.ts', 'src/session-ends.ts', 'src/hooks/fork-acting.ts', 'src/hooks/user-prompt-submit.ts',
]

function withHome<T>(fn: (home: string) => T): T {
  const home = mkdtempSync(join(tmpdir(), 'tc-cycles-'))
  try { return fn(home) } finally { rmSync(home, { recursive: true, force: true }) }
}

describe('no import cycle reads a module before it has initialised', () => {
  for (const f of FIRST) {
    it(`${f} imported first, alone`, () => withHome((home) => {
      const probe = join(home, 'probe.mts')
      writeFileSync(probe, `const m = await import(${JSON.stringify(pathToFileURL(join(ROOT, f)).href)})\nfor (const k of Object.keys(m)) void m[k]\nconsole.log('ok')\n`)
      const r = spawnSync(process.execPath, nodeTsArgs(probe), { env: sandboxedSpawnEnv(home), cwd: ROOT, encoding: 'utf8', timeout: 60_000 })
      expect(r.stderr, f).not.toMatch(/before initialization|Cannot read properties of undefined/)
      expect(r.stdout.trim(), r.stderr).toBe('ok')
    }), 60_000)
  }

  it('the built CLI starts on the commands a cycle killed', () => withHome((home) => {
    const cli = join(ROOT, 'dist', 'server', 'cli.js')
    expect(existsSync(cli), 'run npm run build first').toBe(true)
    // With a file argument the command loads its modules (help alone does not).
    for (const args of [['--help'], ['export', join(home, 'out.json')], ['import', join(home, 'in.json')], ['handoff']]) {
      const r = spawnSync(process.execPath, [cli, ...args], { env: sandboxedSpawnEnv(home), cwd: home, encoding: 'utf8', timeout: 60_000 })
      expect(`${r.stdout}${r.stderr}`, args.join(' ')).not.toMatch(/Fatal|before initialization/)
    }
  }), 120_000)

  it('the owner resolution is a leaf: it imports node, fork-links, session-registry and session-beacon only', () => {
    const src = readFileSync(join(ROOT, 'src', 'fork-owner.ts'), 'utf8')
    const from = [...src.matchAll(/^import [^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
    expect(from.filter((s): s is string => s !== undefined && !s.startsWith("node:"))).toEqual(['./persistence/fork-links.js', './persistence/session-registry.js', './session-beacon.js'])
  })
})
