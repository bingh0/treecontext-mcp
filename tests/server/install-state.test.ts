import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import { forgetWritten, readWritten, recordWritten, writeAtomic, type WrittenFile } from '../../src/server/install-state.js'
import { nodeTsArgs, sandboxedSpawnEnv, spawnCli } from '../helpers/cli-spawn.js'
import { markClaudeCodeInstalled, redirectHome } from '../helpers/home.js'
import { corruptRecord, corruptRecordRow, legacyRecordPath, readRecord, recordMarkPath, recordPath, writeRecord } from '../helpers/install-record.js'
import { endedBySelfKill } from '../helpers/self-kill.js'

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

interface Run { stdout: string; stderr: string; code: number | null; signal: string | null }
const driver = (home: string, args: string[], env: Record<string, string> = {}): Promise<Run> =>
  execFileAsync(process.execPath, nodeTsArgs(DRIVER, args), { env: sandboxedSpawnEnv(home, env), timeout: 120_000 })
    .then((r) => ({ stdout: r.stdout, stderr: r.stderr, code: 0, signal: null }) as Run)
    .catch((e: { stdout?: string; stderr?: string; code?: number; signal?: string }) => ({ stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? null, signal: e.signal ?? null }))

/** What a process that failed said: one that waited out the record's lock (RECORD_BUSY_MS) names it on its error
 *  stream, as any other reason is (flake record, row 9). */
const said = (r: Run): string => `signal ${r.signal}; its error stream: ${r.stderr}\nits output: ${r.stdout}`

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
    expect(r.code, said(r)).toBe(0)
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
    expect(readdirSync(join(home, '.treecontext')).filter((f) => f.startsWith('install-state'))).toEqual(['install-state.db', 'install-state.made'])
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
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    // SQLite's lock went with the process; a doctor run reads the record as it was.
    const doctor = spawnCli(['doctor'], { home })
    expect(doctor.stdout).not.toMatch(/tool approvals: not known/)
    const t0 = Date.now()
    const next = await driver(home, ['-', '1', '2'])
    expect(next.code, said(next)).toBe(0)
    expect(Date.now() - t0).toBeLessThan(15_000)
    const rec = readRecord<Rec>(home)!
    expect(Object.keys(rec.createdFiles ?? {}).sort()).toEqual(['/before', '/w1/f1'])
    expect(rec.toolApprovals?.off?.['codex']).toBeDefined()
  }, 120_000)
})

describe('B-1.2: a writer killed at the COMMIT of the first transaction on an upgraded home', () => {
  const LEGACY = {
    toolApprovals: {
      off: { agy: { at: '2026-11-01T00:00:00.000Z', how: 'config' } },
      written: { claude: { '/fake/settings.json': { items: ['mcp__treecontext__treecontext_status'], at: '2026-11-01T00:00:00.000Z' } } },
    },
    idleCompaction: { '/fake/settings.json': { value: false, at: '2026-11-01T00:00:00.000Z' } },
    createdFiles: { '/older/build': { at: '2026-11-01T00:00:00.000Z' } },
  }

  test('B-1.2: the mark is not left before the commit, so the next writer still imports install-state.json', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'))
    writeFileSync(legacyRecordPath(home), JSON.stringify(LEGACY, null, 2) + '\n')
    const killed = await driver(home, ['-', '0', '1'], { KILL_AT: 'commit' })
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    // Nothing committed: no mark.
    expect(existsSync(recordMarkPath(home))).toBe(false)
    const next = await driver(home, ['-', '1', '1'])
    expect(next.code, said(next)).toBe(0)
    const rec = readRecord<{ toolApprovals?: { off?: object; written?: object }; idleCompaction?: object; createdFiles?: object }>(home)!
    expect(rec.idleCompaction).toHaveProperty('/fake/settings.json')
    expect(rec.createdFiles).toHaveProperty('/older/build')
    expect(rec.toolApprovals?.written).toHaveProperty('claude')
    expect(rec.toolApprovals?.off).toHaveProperty('agy')
    expect(existsSync(recordMarkPath(home))).toBe(true)
  }, 120_000)

  test('B-1.2 control: a killed later transaction (record already committed) loses nothing', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'))
    writeFileSync(legacyRecordPath(home), JSON.stringify(LEGACY, null, 2) + '\n')
    const first = await driver(home, ['-', '0', '1'])
    expect(first.code, said(first)).toBe(0)
    const killed = await driver(home, ['-', '1', '2'], { KILL_AT: 'commit' })
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    const rec = readRecord<{ createdFiles?: object; idleCompaction?: object }>(home)!
    expect(rec.createdFiles).toHaveProperty('/older/build')
    expect(rec.idleCompaction).toHaveProperty('/fake/settings.json')
  }, 120_000)
})

describe('B-1.4: a repair of a corrupt record meeting a live writer', () => {
  test('B-1.4: a writer that made the record at the empty name while a repair was paused after its move keeps its journal, and its COMMIT succeeds', async () => {
    const home = dir()
    corruptRecord(home)
    const pause = join(home, 'pause')
    mkdirSync(pause)
    // The repair (a real process): paused just after it renamed the corrupt record aside.
    const repair = driver(home, ['-', 'repair'], { PAUSE_DIR: pause })
    const deadline = Date.now() + 60_000
    while (!existsSync(join(pause, 'paused'))) {
      if (Date.now() > deadline) throw new Error('repair never paused')
      await new Promise((r) => setTimeout(r, 10))
    }
    expect(existsSync(recordPath(home))).toBe(false)
    // Another writer at that moment, as transact does: create the name, BEGIN IMMEDIATE, write.
    writeFileSync(recordPath(home), '', { mode: 0o600 })
    const db = new DatabaseSync(recordPath(home))
    db.exec('PRAGMA journal_mode = DELETE')
    db.exec('BEGIN IMMEDIATE')
    db.exec('CREATE TABLE IF NOT EXISTS record (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL, imported_from TEXT, legacy TEXT)')
    db.prepare('INSERT INTO record (id, doc) VALUES (1, ?)').run(JSON.stringify({ createdFiles: { '/writer': { at: 'x' } } }))
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(true)
    writeFileSync(join(pause, 'resume'), '')
    // The repair goes on, and its next attempt waits on this writer's lock: let it get there.
    await new Promise((r) => setTimeout(r, 1500))
    // The writer's journal is still at its name, and no journal went with the backup.
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(true)
    expect(readdirSync(join(home, '.treecontext')).filter((f) => f.startsWith('install-state.db.corrupt-') && f.endsWith('-journal'))).toEqual([])
    expect(() => db.exec('COMMIT')).not.toThrow()
    try { db.close() } catch { /* closed */ }
    const r = await repair
    expect(r.code, said(r)).toBe(0)
    expect(readRecord<{ createdFiles?: object }>(home)?.createdFiles).toHaveProperty('/writer')
  }, 120_000)
})

describe('B-1.4: the corrupt record\'s own stale journal', () => {
  test('B-1.4: a journal beside a corrupt record goes with its backup, and none is left beside the fresh record', async () => {
    const home = dir()
    corruptRecord(home)
    // A first byte of zero: SQLite reads it as no hot journal and leaves it where it is (a journal with any other
    // first byte it plays, finds invalid and deletes, on the very open that judges the record corrupt).
    writeFileSync(`${recordPath(home)}-journal`, Buffer.concat([Buffer.alloc(8), Buffer.from('a stale journal of the corrupt database')]))
    const r = await driver(home, ['-', 'repair'])
    expect(r.code, said(r)).toBe(0)
    const files = readdirSync(join(home, '.treecontext'))
    const backup = files.filter((f) => f.startsWith('install-state.db.corrupt-') && !f.endsWith('-journal'))
    expect(backup).toHaveLength(1)
    expect(files).toContain(`${backup[0]}-journal`)
    expect(readFileSync(join(home, '.treecontext', `${backup[0]}-journal`)).subarray(8).toString()).toBe('a stale journal of the corrupt database')
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(false)
    expect(readRecord(home)).not.toBeNull()
  }, 60_000)
})

describe('a record that cannot be read', () => {
  test('a database that is not one reads as unknown for every client, never as on', async () => {
    const home = dir()
    corruptRecord(home)
    const { readInstallState, installStateUnreadable } = await import('../../src/server/install-state.js')
    const restore = redirectHome(home)
    try {
      expect(installStateUnreadable()).toBe(true)
      expect(Object.keys(readInstallState().toolApprovals?.unknown ?? {}).sort()).toEqual(['agy', 'claude', 'codex'])
    } finally {
      restore()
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

/** Run `fn` with this process's home at `home`: the record's paths read HOME per call. */
function asHome<T>(home: string, fn: () => T): T {
  const restore = redirectHome(home)
  try { return fn() } finally { restore() }
}
const unknownClients = (rec: { toolApprovals?: { unknown?: object } }): string[] => Object.keys(rec.toolApprovals?.unknown ?? {}).sort()

describe('an off, or an unknown, never reads as on (D976)', () => {
  test('while a corrupt database is replaced, a reader never finds it missing and never reads the older record', async () => {
    const home = dir()
    const { readInstallState } = await import('../../src/server/install-state.js')
    // The record said off; install-state.json, frozen since its import, says nothing (on).
    writeRecord(home, { toolApprovals: { off: { claude: { at: 'x', how: 'config' } } } })
    writeFileSync(legacyRecordPath(home), '{}\n')
    corruptRecord(home)
    const pause = join(home, 'pause')
    mkdirSync(pause)
    const repair = driver(home, ['-', 'repair', '0'], { PAUSE_DIR: pause })
    const deadline = Date.now() + 30_000
    while (!existsSync(join(pause, 'paused'))) {
      if (Date.now() > deadline) throw new Error('the repair never reached its rename')
      await new Promise((r) => setTimeout(r, 10))
    }
    // The moment between the corrupt database's move and its replacement's.
    const mid = asHome(home, () => readInstallState())
    writeFileSync(join(pause, 'resume'), '')
    expect((await repair).code).toBe(0)
    expect(mid.toolApprovals?.off?.['claude'] ?? mid.toolApprovals?.unknown?.['claude']).toBeDefined()
    expect(unknownClients(readRecord(home)!)).toEqual(['agy', 'claude', 'codex'])
  }, 60_000)

  for (const at of ['after-move', 'before-swap'] as const) {
    test(`a writer that commits while a repair of a corrupt database is paused ${at === 'after-move' ? 'with the name empty' : 'before its fresh record takes the name'} keeps its update`, async () => {
      const home = dir()
      mkdirSync(join(home, '.treecontext'), { recursive: true })
      writeFileSync(legacyRecordPath(home), JSON.stringify({ createdFiles: { '/legacy': { at: 'x' } } }))
      writeFileSync(join(home, '.treecontext', 'install-state.made'), 'made\n')
      corruptRecord(home)
      const pause = join(home, 'pause')
      mkdirSync(pause)
      const repair = driver(home, ['-', 'repair', '0'], { PAUSE_DIR: pause, ...(at === 'before-swap' ? { PAUSE_AT: 'before-swap' } : {}) })
      const deadline = Date.now() + 30_000
      while (!existsSync(join(pause, 'paused'))) {
        if (Date.now() > deadline) throw new Error('the repair never paused')
        await new Promise((r) => setTimeout(r, 10))
      }
      // Another command's update, committed in that moment, reported done.
      const writer = await driver(home, ['-', '0', '2'])
      expect(writer.code, said(writer)).toBe(0)
      writeFileSync(join(pause, 'resume'), '')
      expect((await repair).code).toBe(0)
      const rec = readRecord<{ createdFiles?: Record<string, unknown>; toolApprovals?: { unknown?: object } }>(home)!
      // The writer's two updates, both kept: claude's choice (off), a file recorded; the rest unknown.
      expect(Object.keys(rec.createdFiles ?? {})).toEqual(['/w0/f1'])
      expect(unknownClients(rec)).toEqual(['agy', 'codex'])
      expect((rec.toolApprovals as { off?: object }).off).toHaveProperty('claude')
      const kept = readdirSync(join(home, '.treecontext')).filter((f) => f.startsWith('install-state.db.corrupt-') && !f.endsWith('-journal'))
      expect(kept.map((f) => readFileSync(join(home, '.treecontext', f), 'utf8'))).toContain('these bytes are not a database, not even its header')
    }, 60_000)
  }

  // E-7, real processes (the inode guard of replaceCorrupt): repair 1 judges the record corrupt and pauses
  // before it moves the name aside; repair 2 runs whole (moves the corrupt file aside, makes a healthy record)
  // and a command writes the developer's state into it; repair 1 then moves aside what is at the name, a
  // healthy record it did not judge, and must put it back. Two processes, not a mocked rename: the other
  // repair's backup keeps the corrupt inode alive, as in the product, so the new record has another inode.
  test('a repair that judged a corrupt record and finds a healthy one at the name when it moves it aside puts it back', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'), { recursive: true })
    writeFileSync(join(home, '.treecontext', 'install-state.made'), 'made\n')
    corruptRecord(home)
    const pause = join(home, 'pause')
    mkdirSync(pause)
    const first = driver(home, ['-', 'repair', '0'], { PAUSE_DIR: pause, PAUSE_AT: 'before-move' })
    const deadline = Date.now() + 30_000
    while (!existsSync(join(pause, 'paused'))) {
      if (Date.now() > deadline) throw new Error('the repair never reached its move aside')
      await new Promise((r) => setTimeout(r, 10))
    }
    const other = await driver(home, ['-', 'repair', '0'])
    expect(other.code, said(other)).toBe(0)
    const writer = await driver(home, ['-', '0', '2'])
    expect(writer.code, said(writer)).toBe(0)
    writeFileSync(join(pause, 'resume'), '')
    expect((await first).code).toBe(0)
    const rec = readRecord<{ createdFiles?: Record<string, unknown>; toolApprovals?: { off?: object } }>(home)!
    // The writer's two updates are in the record at the name: the healthy record was put back, whole.
    expect(Object.keys(rec.createdFiles ?? {})).toEqual(['/w0/f1'])
    expect(rec.toolApprovals?.off).toHaveProperty('claude')
  }, 60_000)

  test('a database lost after one existed reads as unknown for every client, and install-state.json is never imported again', async () => {
    const home = dir()
    const { readInstallState, updateInstallState } = await import('../../src/server/install-state.js')
    mkdirSync(join(home, '.treecontext'), { recursive: true })
    writeFileSync(legacyRecordPath(home), '{}\n')
    asHome(home, () => updateInstallState((s) => { s.toolApprovals = { off: { claude: { at: 'x', how: 'config' } } }; return s }))
    rmSync(recordPath(home))
    expect(unknownClients(asHome(home, () => readInstallState()))).toEqual(['agy', 'claude', 'codex'])
    asHome(home, () => updateInstallState(() => false))
    expect(unknownClients(readRecord(home)!)).toEqual(['agy', 'claude', 'codex'])
  })

  test('an empty database file beside the mark is not an absent one', async () => {
    const home = dir()
    const { readInstallState } = await import('../../src/server/install-state.js')
    corruptRecord(home, '')
    // A database has existed here (its mark): an empty file is a record lost, never a first run.
    writeFileSync(recordMarkPath(home), 'made\n')
    expect(unknownClients(asHome(home, () => readInstallState()))).toEqual(['agy', 'claude', 'codex'])
  })

  test('B-1.3: an empty database file with no mark beside it (a first transaction never committed) reads as absent: install-state.json answers', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'), { recursive: true })
    writeFileSync(legacyRecordPath(home), JSON.stringify({ createdFiles: { '/older/build': { at: 'x' } } }))
    corruptRecord(home, '')
    const { readInstallState, installStateUnreadable } = await import('../../src/server/install-state.js')
    expect(asHome(home, () => installStateUnreadable())).toBe(false)
    expect(asHome(home, () => readInstallState()).createdFiles).toHaveProperty('/older/build')
    // And with no install-state.json either: nothing recorded, nothing unknown.
    rmSync(legacyRecordPath(home))
    expect(asHome(home, () => readInstallState()).toolApprovals).toBeUndefined()
  })

  test('B-1.3: a writer killed at its first COMMIT leaves a database that reads as install-state.json, not as unknown', async () => {
    const home = dir()
    mkdirSync(join(home, '.treecontext'))
    writeFileSync(legacyRecordPath(home), JSON.stringify({ createdFiles: { '/older/build': { at: 'x' } } }))
    const killed = await driver(home, ['-', '0', '1'], { KILL_AT: 'commit' })
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    const { readInstallState, installStateUnreadable } = await import('../../src/server/install-state.js')
    expect(asHome(home, () => installStateUnreadable())).toBe(false)
    expect(asHome(home, () => readInstallState()).createdFiles).toHaveProperty('/older/build')
  }, 120_000)

  test('a record row that does not parse gives every client unknown, its text kept beside the database', async () => {
    const home = dir()
    const { readInstallState, updateInstallState } = await import('../../src/server/install-state.js')
    corruptRecordRow(home, '{"toolApprovals": {"off": {"claude"')
    expect(unknownClients(asHome(home, () => readInstallState()))).toEqual(['agy', 'claude', 'codex'])
    asHome(home, () => updateInstallState(() => false))
    const rec = readRecord<{ toolApprovals: { unknown: Record<string, { backup: string }> } }>(home)!
    expect(unknownClients(rec)).toEqual(['agy', 'claude', 'codex'])
    expect(readFileSync(rec.toolApprovals.unknown['claude']!.backup, 'utf8')).toBe('{"toolApprovals": {"off": {"claude"')
  })

  test('two databases that are not one, replaced in the same second, keep both backups', async () => {
    const home = dir()
    const { updateInstallState } = await import('../../src/server/install-state.js')
    for (const bytes of ['first damaged bytes', 'second damaged bytes']) {
      corruptRecord(home, bytes)
      asHome(home, () => updateInstallState(() => false))
    }
    const kept = readdirSync(join(home, '.treecontext')).filter((f) => f.startsWith('install-state.db.corrupt-'))
    expect(kept.map((f) => readFileSync(join(home, '.treecontext', f), 'utf8')).sort()).toEqual(['first damaged bytes', 'second damaged bytes'])
  })

  test('a record that is a link is refused for reading and writing', async () => {
    const home = dir()
    const { readInstallState, updateInstallState } = await import('../../src/server/install-state.js')
    const elsewhere = join(home, 'elsewhere.db')
    writeRecord(home, { toolApprovals: {} })
    renameSync(recordPath(home), elsewhere)
    symlinkSync(elsewhere, recordPath(home))
    expect(unknownClients(asHome(home, () => readInstallState()))).toEqual(['agy', 'claude', 'codex'])
    expect(() => asHome(home, () => updateInstallState(() => false))).toThrow(/not a regular file/)
  })

  test('the database is made 0600', async () => {
    const home = dir()
    const { updateInstallState } = await import('../../src/server/install-state.js')
    asHome(home, () => updateInstallState(() => false))
    if (process.platform !== 'win32') expect(statSync(recordPath(home)).mode & 0o777).toBe(0o600)
  })
})

describe('a writer killed with its pages already in the database (a hot journal)', () => {
  test('a read-only reader reads the committed record, never unknown, and the next writer goes on', async () => {
    const home = dir()
    writeRecord(home, { createdFiles: { '/committed': { at: 'x' } } })
    const killed = await driver(home, ['-', '0', '2'], { KILL_AT: 'spill' })
    expect(endedBySelfKill(killed), `${killed.code} ${killed.signal} ${killed.stderr}`).toBe(true)
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(true)
    const { readInstallState } = await import('../../src/server/install-state.js')
    const rec = asHome(home, () => readInstallState())
    expect(rec.toolApprovals?.unknown).toBeUndefined()
    expect(Object.keys(rec.createdFiles ?? {})).toEqual(['/committed'])
    expect(existsSync(`${recordPath(home)}-journal`)).toBe(false)
  }, 60_000)
})

describe('an older build writing install-state.json after its import (D975)', () => {
  test('is named, key by key; an unchanged one is not', async () => {
    const home = dir()
    const { frozenInstallStateChange, updateInstallState } = await import('../../src/server/install-state.js')
    mkdirSync(join(home, '.treecontext'), { recursive: true })
    writeFileSync(legacyRecordPath(home), JSON.stringify({ createdFiles: { '/a': { at: 'x' } } }))
    asHome(home, () => updateInstallState(() => false))
    expect(asHome(home, () => frozenInstallStateChange())).toBeNull()
    writeFileSync(legacyRecordPath(home), JSON.stringify({ createdFiles: { '/a': { at: 'x' } }, toolApprovals: { written: { claude: {} } } }))
    expect(asHome(home, () => frozenInstallStateChange())).toEqual({ recorded: true, present: true, keys: ['toolApprovals'] })
  })
})

describe('the client files\' temporary files', () => {
  test('a write removes leftovers by their age alone: a fresh one is kept whatever its pid, an old one goes whatever its pid', () => {
    const d = dir()
    const file = join(d, 'hooks.json')
    const dead = spawnSync(process.execPath, ['-e', '0']).pid!
    // A writer whose pid this process cannot see (another numbering of processes) reads as dead: its fresh temp stays.
    writeFileSync(`${file}.tmp.${dead}`, 'in flight')
    writeFileSync(`${file}.tmp-0123456789ab`, 'in flight too')
    const old = [`${file}.tmp.${process.ppid}`, `${file}.tmp-ba9876543210`]
    for (const f of old) {
      writeFileSync(f, 'left long ago')
      const past = (Date.now() - 2 * 3600_000) / 1000
      utimesSync(f, past, past)
    }
    writeFileSync(join(d, 'other.json.tmp-aaaa'), 'not ours')
    writeAtomic(file, '{}\n', 0o600)
    expect(readdirSync(d).sort()).toEqual(['hooks.json', `hooks.json.tmp-0123456789ab`, `hooks.json.tmp.${dead}`, 'other.json.tmp-aaaa'].sort())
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

describe('the files install wrote (D1758)', () => {
  const entry = (real: string, what: 'mcp-entry' | 'hooks-block' | 'whole-file', extra: Record<string, string> = {}): WrittenFile =>
    ({ real, shown: real, client: 'claude', profile: '', what, ...extra })

  test('one entry for a real path, what and client: a second record replaces the first; another what on the same file is another entry', () => {
    const home = dir()
    const restore = redirectHome(home)
    try {
      expect(readWritten()).toEqual([])
      recordWritten([entry('/p/a/settings.json', 'hooks-block'), entry('/p/a/skill', 'whole-file', { sha256: 'aa' })])
      recordWritten([entry('/p/a/skill', 'whole-file', { shown: '/p/b/skills/skill', profile: '/p/b', sha256: 'bb' }), entry('/p/a/settings.json', 'mcp-entry')])
      const now = readWritten()
      expect(now.map((w) => `${w.what} ${w.real}`).sort()).toEqual(['hooks-block /p/a/settings.json', 'mcp-entry /p/a/settings.json', 'whole-file /p/a/skill'])
      expect(now.find((w) => w.what === 'whole-file')).toMatchObject({ shown: '/p/b/skills/skill', sha256: 'bb' })
      // The record is install's own document: its other keys are untouched, and no store is touched.
      expect(Object.keys(readRecord(home)!).sort()).toEqual(['written'])
    } finally { restore() }
  })

  test('forgetting removes what the predicate names, and the key with the last entry', () => {
    const home = dir()
    const restore = redirectHome(home)
    try {
      recordWritten([entry('/p/a', 'whole-file', { sha256: 'aa' }), entry('/p/b', 'whole-file', { sha256: 'bb' })])
      forgetWritten((w) => w.real === '/p/a')
      expect(readWritten().map((w) => w.real)).toEqual(['/p/b'])
      forgetWritten((w) => w.real === '/p/b')
      expect(readWritten()).toEqual([])
      expect('written' in readRecord(home)!).toBe(false)
    } finally { restore() }
  })

  test('a record from before this build, with no written list, reads as naming no file, and a record that cannot be read names none and is not written by the read', () => {
    const home = dir()
    const restore = redirectHome(home)
    try {
      writeRecord(home, { createdFiles: { '/x': { at: 'now' } } })
      expect(readWritten()).toEqual([])
      corruptRecord(home)
      expect(readWritten()).toEqual([])
    } finally { restore() }
  })
})
