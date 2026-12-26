/**
 * Unit u39-kept-copy (D1890 to D1892): the first install over one whose record
 * names none of the files it wrote whole (`0.1.0-beta.5` and earlier) keeps a
 * copy of each it replaces. The real CLI in a scratch home (spawnCli), read
 * back off disk and off what the command printed.
 *
 * What such a release leaves is made here from this build's own install: the
 * same files, with older or edited text, and install's record without its
 * `written` list. The upgrade from the published release was run by hand
 * (docs/build/beta.6/u39-kept-copy.md).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { appendFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnCli } from '../helpers/cli-spawn.js'
import { writeFakeAgy, writeFakeClaude, writeFakeCodex } from '../journal/standins.js'
import { readRecord, writeRecord } from '../helpers/install-record.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

const WHY = "the file is from an earlier install that left no record of it, so install cannot tell an edit of yours from an older build's text"
/** The file's folder and name, as a copy is named. */
const stemOf = (p: string): string => p.split(/[\\/]/).slice(-2).join('-')

function mkInstalled(): { home: string; PATH: string; files: string[]; skill: string; install: (...args: string[]) => string; copies: () => string[]; tree: () => string[] } {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-u39-'))); dirs.push(home)
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true })
  const bin = join(home, 'client-bin')
  mkdirSync(bin)
  writeFakeClaude(bin, '2.1.358')
  const PATH = `${bin}${delimiter}${process.env['PATH'] ?? ''}`
  const install = (...args: string[]): string => {
    const r = spawnCli(['install', '--yes', ...args], { home, cwd: home, env: { PATH } })
    expect(r.status, r.out).toBe(0)
    return r.out
  }
  install()
  const hooks = join(home, '.claude', 'hooks')
  const skill = join(home, '.claude', 'skills', 'treecontext-reference', 'SKILL.md')
  const walk = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath, d.name)).sort() : []
  return {
    home, PATH, skill, install,
    files: [skill, ...readdirSync(hooks).map((n) => join(hooks, n))],
    copies: () => walk(join(home, '.treecontext', 'replaced')),
    // Every file but the logs, each with its bytes' place in time.
    tree: () => walk(home).filter((p) => !p.includes(join('.treecontext', 'logs'))).map((p) => `${p} ${statSync(p, { bigint: true }).mtimeNs}`),
  }
}
/** Install's record as a release up to 0.1.0-beta.5 leaves it: there, and naming no file. */
function unname(home: string): void {
  const state = readRecord<Record<string, unknown>>(home)!
  expect(Array.isArray(state['written'])).toBe(true)
  delete state['written']
  writeRecord(home, state)
}

describe('D1890 to D1892: an install whose record does not name the files it replaces', () => {
  it('copies every file install writes whole, the skill, each script and the launcher, once, and a dry run names each and copies none', () => {
    const h = mkInstalled()
    // The list is install's own record: what it says it wrote whole is what is in the two folders.
    const recorded = (readRecord<{ written: Array<{ real: string; what: string }> }>(h.home)!.written).filter((w) => w.what === 'whole-file').map((w) => w.real)
    expect([...h.files].sort()).toEqual(recorded.sort())
    expect(h.files.map(stemOf).some((s) => s.startsWith('hooks-tc-mcp-serve'))).toBe(true)
    const good = new Map(h.files.map((p) => [p, readFileSync(p, 'utf8')]))
    for (const p of h.files) appendFileSync(p, `older or edited: ${stemOf(p)}\n`)
    const was = new Map(h.files.map((p) => [p, readFileSync(p, 'utf8')]))
    unname(h.home)

    const before = h.tree()
    const plan = h.install('--dry-run').split('\n')
    expect(h.tree()).toEqual(before)
    for (const p of h.files) expect(plan.find((l) => l.includes(`${p} [`)), p).toContain(`${p} [dry-run — ${WHY}: a copy of it as it was would be kept at ${join(h.home, '.treecontext', 'replaced', '<UTC moment>', stemOf(p))}]`)

    // Under a umask that lets others read, so a folder's mode below is install's own doing.
    const umask = process.umask(0o022)
    let out: string[]
    try { out = h.install().split('\n') } finally { process.umask(umask) }
    const said = h.files.map((p) => {
      const line = out.find((l) => l.includes(`${p} [updated`))
      expect(line, p).toContain(`${WHY}: a copy of it as it was is kept at `)
      const copy = line!.slice(line!.indexOf(' is kept at ') + ' is kept at '.length, -1)
      expect(readFileSync(copy, 'utf8')).toBe(was.get(p))
      expect(readFileSync(p, 'utf8')).toBe(good.get(p))
      return copy
    })
    expect(h.copies()).toEqual(said.sort())
    // A copy may hold anything the developer wrote: its folders are his alone, whatever the umask (the install above ran under 022; a mode Windows does not keep).
    if (process.platform !== 'win32') for (const dir of new Set(said.flatMap((c) => [dirname(c), dirname(dirname(c))]))) expect((statSync(dir).mode & 0o777).toString(8), dir).toBe('700')

    // The next install has a record: nothing is copied, whatever way it is run.
    for (const args of [[], ['--force'], ['--dry-run']]) expect(h.install(...args)).not.toMatch(/(?:is|would be) kept at/)
    expect(h.copies()).toEqual(said)
  }, 240_000)

  it('copies nothing where the files are already as this build writes them, and names them in its record from then on', () => {
    const h = mkInstalled()
    unname(h.home)
    expect(h.install()).not.toContain(WHY)
    expect(h.copies()).toEqual([])
    appendFileSync(h.skill, 'my own line\n')
    const plan = h.install('--dry-run')
    expect(plan).toContain(`${h.skill} [dry-run — the file had been edited since install wrote it: your edited copy would be kept at ${join(h.home, '.treecontext', 'replaced', '<UTC moment>', stemOf(h.skill))}]`)
    expect(h.copies()).toEqual([])
    const out = h.install()
    expect(out).toContain('the file had been edited since install wrote it: your edited copy is kept at ')
    expect(out).not.toContain(WHY)
    expect(h.copies()).toHaveLength(1)
  }, 240_000)

  it('says once of each script that a copy would be kept, though three clients run it, as the install copies it once', () => {
    const h = mkInstalled()
    for (const dir of ['.codex', join('.gemini', 'antigravity-cli')]) mkdirSync(join(h.home, dir), { recursive: true })
    writeFakeCodex(join(h.home, 'client-bin'), { version: '0.167.0', sandbox: { exit: 0, stderr: '' } })
    writeFakeAgy(join(h.home, 'client-bin'), '1.5.3')
    for (const p of h.files) appendFileSync(p, 'older or edited\n')
    unname(h.home)
    const plan = h.install('--dry-run').split('\n')
    const stop = h.files.find((p) => stemOf(p).startsWith('hooks-tc-stop') && !p.includes('failure'))!
    // The script's own line stands under each client; the copy is said under the first.
    expect(plan.filter((l) => l.includes(`${stop} [dry-run`))).toHaveLength(3)
    expect(plan.filter((l) => l.includes(' would be kept at '))).toHaveLength(h.files.length)
    expect(h.install().match(/ is kept at /g)).toHaveLength(h.files.length)
    expect(h.copies()).toHaveLength(h.files.length)
  }, 240_000)

  it('leaves a file it cannot keep a copy of as it was, names it, and fails', () => {
    const h = mkInstalled()
    const replaced = join(h.home, '.treecontext', 'replaced')
    const blocked = (): string => {
      const r = spawnCli(['install', '--yes'], { home: h.home, cwd: h.home, env: { PATH: h.PATH } })
      expect(r.status, r.out).not.toBe(0)
      return r.out
    }
    const left = (p: string): string => `${p.replace(h.home, '~')} was left as it was: it may hold an edit of yours, and install could not keep a copy of it under ${replaced.replace(h.home, '~')} (`
    // A plain file stands where the folder of the copies goes.
    writeFileSync(replaced, 'not a folder\n')
    // The skill, a script and the launcher, the last written first: each stops the install where it is reached.
    const launcher = h.files.find((p) => stemOf(p).startsWith('hooks-tc-mcp-serve'))!
    const script = h.files.find((p) => stemOf(p).startsWith('hooks-tc-stop') && !p.includes('failure'))!
    for (const p of [h.skill, script, launcher]) {
      appendFileSync(p, 'my own line\n')
      const mine = readFileSync(p, 'utf8')
      const out = blocked()
      expect(out).toContain(left(p))
      expect(out).toContain('Once a folder can be made there, run install again')
      expect(readFileSync(p, 'utf8')).toBe(mine)
    }
    expect(readFileSync(replaced, 'utf8')).toBe('not a folder\n')
    // Once it can, the same command keeps all three and completes.
    rmSync(replaced)
    h.install()
    expect(h.copies().map((c) => c.split(/[\\/]/).at(-1))).toEqual([script, launcher, h.skill].map(stemOf).sort())
  }, 240_000)
})
