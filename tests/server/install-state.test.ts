import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, describe, expect, test } from 'vitest'
import { writeAtomic } from '../../src/server/install-state.js'
import { nodeTsArgs, sandboxedSpawnEnv, spawnCli } from '../helpers/cli-spawn.js'
import { markClaudeCodeInstalled } from '../helpers/home.js'
import { corruptRecord, legacyRecordPath, readRecord, recordPath, writeRecord } from '../helpers/install-record.js'

// Install's record as a small SQLite database (D976; the owner's rulings of
// 2026-11-22 and 2026-11-23 on findings 46 and 66 of the beta.5 gate review,
// which retired the lock file beside it): N real processes by M coupled
// updates, a writer killed inside its transaction, a corrupt database, a
// read-only doctor, the one import of an older build's install-state.json,
// and a crash's leftover temporary file of the client files install writes.

const DRIVER = fileURLToPath(new URL('../helpers/install-record-driver.ts', import.meta.url))
const execFileAsync = promisify(execFile)
const N = 8
const M = 20

const dirs: string[] = []
const dir = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-install-state-')); dirs.push(d); return d }
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

interface Run { stdout: string; code: number | null; signal: string | null }
const driver = (home: string, args: string[], env: Record<string, string> = {}): Promise<Run> =>
  execFileAsync(process.execPath, nodeTsArgs(DRIVER, args), { env: sandboxedSpawnEnv(home, env), timeout: 120_000 })
    .then((r) => ({ stdout: r.stdout, code: 0, signal: null }) as Run)
    .catch((e: { stdout?: string; code?: number; signal?: string }) => ({ stdout: e.stdout ?? '', code: e.code ?? null, signal: e.signal ?? null }))

async function fleet(home: string, workers: number, updates: number): Promise<string[][]> {
  const barrier = join(home, 'barrier')
  mkdirSync(barrier)
  const runs = Array.from({ length: workers }, (_, w) => driver(home, [barrier, String(w), String(updates)]))
  const deadline = Date.now() + 60_000
  while (readdirSync(barrier).filter((f) => f.startsWith('ready-')).length < workers) {
    if (Date.now() > deadline) throw new Error('drivers never reached the barrier')
    await new Promise((r) => setTimeout(r, 10))
  }
  writeFileSync(join(barrier, 'go'), '')
  return (await Promise.all(runs)).map((r) => {
    expect(r.code, r.stdout).toBe(0)
    return JSON.parse(r.stdout) as string[]
  })
}

interface Rec {
  toolApprovals?: { off?: Record<string, unknown>; unknown?: Record<string, unknown> }
  createdFiles?: Record<string, unknown>
  codexHooks?: { file: string; commands: string[] }
  codexWired?: string[]
}

/** The final record is one a serial order of the workers' updates gives. */
function holdsSerialOutcome(rec: Rec, logs: string[][], initiallyOff: string[] = []): void {
  // Each worker's own keys: exactly what its own updates leave, none lost.
  const created = new Set<string>()
  const wired = new Set<string>()
  const lastHooks = new Map<string, string>()
  logs.forEach((log) => {
    for (const op of log) {
      const [kind, a, b] = op.split(' ')
      if (kind === 'created') created.add(a!)
      if (kind === 'forgot') created.delete(a!)
      if (kind === 'hooks') { wired.add(a!); lastHooks.set(a!, b!) }
      if (kind === 'unhooked') { wired.delete(a!); lastHooks.delete(a!) }
    }
  })
  expect(Object.keys(rec.createdFiles ?? {}).sort()).toEqual([...created].sort())
  expect([...(rec.codexWired ?? [])].sort()).toEqual([...wired].sort())
  // The one hooks slot all share: the last writer's, coupled to its wired entry.
  if (rec.codexHooks) {
    expect(rec.codexWired).toContain(rec.codexHooks.file)
    expect(rec.codexHooks.commands).toEqual([lastHooks.get(rec.codexHooks.file)])
  }
  // Each client's choice: the last a worker made for it, never unknown.
  expect(rec.toolApprovals?.unknown).toBeUndefined()
  for (const client of ['claude', 'codex', 'agy']) {
    const lasts = new Set(logs.map((log) => [...log].reverse().find((op) => op.startsWith(`approvals ${client} `))?.split(' ')[2]).filter(Boolean))
    if (lasts.size === 0) lasts.add(initiallyOff.includes(client) ? 'off' : 'on')
    const now = rec.toolApprovals?.off?.[client] ? 'off' : 'on'
    expect([...lasts]).toContain(now)
  }
}

describe(`${N} processes by ${M} coupled updates`, () => {
  test('every update lands, and the record is one a serial order of them gives', async () => {
    const home = dir()
    const logs = await fleet(home, N, M)
    holdsSerialOutcome(readRecord<Rec>(home)!, logs)
    // The record's journal mode leaves nothing beside it.
    expect(readdirSync(join(home, '.treecontext')).filter((f) => f.startsWith('install-state'))).toEqual(['install-state.db'])
  }, 240_000)

  test('two processes meeting an older build\'s install-state.json import it once, and leave it as it was', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'))
    const legacy = JSON.stringify({ createdFiles: { '/older/build': { at: '2026-11-01T00:00:00.000Z' } }, toolApprovals: { off: { agy: { at: 'x', how: 'config' } } } }, null, 2) + '\n'
    writeFileSync(legacyRecordPath(home), legacy)
    const logs = await fleet(home, 2, 4)
    const rec = readRecord<Rec>(home)!
    // The import's entries survive both workers' updates: imported once, before either.
    expect(rec.createdFiles?.['/older/build']).toBeDefined()
    holdsSerialOutcome({ ...rec, createdFiles: Object.fromEntries(Object.entries(rec.createdFiles ?? {}).filter(([k]) => k !== '/older/build')) }, logs, ['agy'])
    expect(readFileSync(legacyRecordPath(home), 'utf8')).toBe(legacy)
  }, 120_000)
})

describe('a writer killed inside its transaction', () => {
  test('leaves the record as it was before, readable, and the next writer succeeds at once', async () => {
    const home = dir()
    writeRecord(home, { createdFiles: { '/before': { at: 'x' } } })
    const killed = await driver(home, ['-', '0', '2'], { KILL_AT: 'commit' })
    expect(killed.signal).toBe('SIGKILL')
    // SQLite's lock went with the process; a doctor run reads the record as it was.
    const doctor = spawnCli(['doctor'], { home })
    expect(doctor.stdout).not.toMatch(/tool approvals: not known/)
    const t0 = Date.now()
    const next = await driver(home, ['-', '1', '2'])
    expect(next.code, next.stdout).toBe(0)
    expect(Date.now() - t0).toBeLessThan(15_000)
    const rec = readRecord<Rec>(home)!
    expect(Object.keys(rec.createdFiles ?? {}).sort()).toEqual(['/before', '/w1/f1'])
    expect(rec.toolApprovals?.off?.['codex']).toBeDefined()
  }, 120_000)
})

describe('a record that cannot be read', () => {
  test('a database that is not one reads as unknown for every client, never as on', async () => {
    const home = dir()
    corruptRecord(home)
    const { readInstallState, installStateUnreadable } = await import('../../src/server/install-state.js')
    const prev = process.env['HOME']
    process.env['HOME'] = home
    try {
      expect(installStateUnreadable()).toBe(true)
      expect(Object.keys(readInstallState().toolApprovals?.unknown ?? {}).sort()).toEqual(['agy', 'claude', 'codex'])
    } finally {
      if (prev === undefined) delete process.env['HOME']; else process.env['HOME'] = prev
    }
  })

  test('a read-only doctor run leaves the record\'s directory byte-identical, with no file beside the database', () => {
    const home = dir()
    markClaudeCodeInstalled(home)
    expect(spawnCli(['install', '--yes', '--agent', 'claude'], { home }).status).toBe(0)
    expect(spawnCli(['config', 'tool-approvals', 'off'], { home }).status).toBe(0)
    const where = join(home, '.treecontext')
    const snapshot = (): string => readdirSync(where).sort().map((f) => {
      const p = join(where, f)
      return statSync(p).isFile() ? `${f}:${readFileSync(p).toString('base64')}:${statSync(p).mtimeMs}` : f
    }).join('|')
    const before = snapshot()
    const run = spawnCli(['doctor'], { home })
    expect(run.stdout).toMatch(/tool approvals: off by your choice/)
    expect(snapshot()).toBe(before)
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(false)
  })
})

describe('the client files\' temporary files', () => {
  test('a write removes the leftovers of a process that is gone, and keeps a live one\'s', () => {
    const d = dir()
    const file = join(d, 'hooks.json')
    const dead = spawnSync(process.execPath, ['-e', '0']).pid!
    writeFileSync(`${file}.tmp.${dead}`, 'half')
    writeFileSync(`${file}.tmp.${process.ppid}`, 'alive')
    writeFileSync(join(d, 'other.json.tmp.' + dead), 'not ours')
    writeAtomic(file, '{}\n', 0o600)
    expect(readdirSync(d).sort()).toEqual(['hooks.json', `hooks.json.tmp.${process.ppid}`, `other.json.tmp.${dead}`].sort())
  })
})

describe('the clients a corrupt record leaves unknown', () => {
  test('are every client install approves for, so none is left "on" by a corrupt record', async () => {
    const { RECORDED_CLIENTS } = await import('../../src/server/install-state.js')
    const { APPROVAL_CLIENTS } = await import('../../src/server/tool-approvals.js')
    expect([...RECORDED_CLIENTS].sort()).toEqual([...APPROVAL_CLIENTS].sort())
  })
})

describe('no hook reaches the record', () => {
  test('no hook\'s static imports load install-state.ts', async () => {
    const { importGraph } = await import('../helpers/import-graph.js')
    const files = new Map<string, string>()
    const walk = (d: string): void => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) files.set(p.split('\\').join('/'), readFileSync(p, 'utf8'))
      }
    }
    walk('src')
    const graph = importGraph(files)
    const seen = new Set<string>()
    const stack = [...files.keys()].filter((f) => f.startsWith('src/hooks/'))
    expect(stack.length).toBeGreaterThan(10)
    while (stack.length) {
      const f = stack.pop()!
      if (seen.has(f)) continue
      seen.add(f)
      stack.push(...(graph.get(f) ?? []))
    }
    expect(seen.has('src/server/bindings.ts')).toBe(true)
    expect([...seen].filter((f) => f === 'src/server/install-state.ts')).toEqual([])
  })
})
