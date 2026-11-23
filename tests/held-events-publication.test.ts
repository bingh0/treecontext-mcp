/**
 * How a held event is published beside the store (persistence/
 * pending-events.ts): written under a private name, linked to its final
 * name, its session's directory the waiting signal the drain removes only
 * while nothing is in it. A writer that dies at any step of it leaves its
 * event drained exactly once; writers of one session publishing at once
 * keep every event, each writer's in its order; a drain running while they
 * publish loses none. Real processes: tests/helpers/pending-publisher.ts,
 * a child that keeps events as a hook does, and the installed hook
 * commands where a hook's own behaviour is the point.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { climbTo44 } from './helpers/store-at-44.js'
import { nodeTsArgs } from './helpers/cli-spawn.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf } from './journal/standins.js'
import { drain, rowsOf } from './journal/steps/journal-workflow-outage.steps.js'
import { claimHookGaps } from '../src/hooks/gap-ledger.js'
import {
  HELD_PENDING_FILE, insertHeldEvent, pendHeldEvent, pendingLedgerExists, readPendingLines, sessionsWaiting, settlePendingEvents, settlePendingHeldEvents,
  type HeldEvent,
} from '../src/persistence/held-events.js'
import { formatPendingName, pendingRoots, sessionDirName } from '../src/persistence/pending-events.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const LONG = 180_000
const PUBLISHER = resolve('tests/helpers/pending-publisher.ts')

function store(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'treecontext.db')
  climbTo44(path, 48)
  return path
}

const publisherArgs = (path: string, session: string, writer: string, count: number, crashAt = '', pauseMs = 0): string[] =>
  nodeTsArgs(PUBLISHER, [path, session, writer, String(count), crashAt, String(pauseMs)])

function publishInChild(path: string, session: string, writer: string, count: number, crashAt = ''): number | null {
  const r = spawnSync(process.execPath, publisherArgs(path, session, writer, count, crashAt), { encoding: 'utf8', timeout: 60_000 })
  return r.status
}

function publishersAtOnce(path: string, session: string, writers: string[], count: number, pauseMs = 0): Promise<number[]> {
  return Promise.all(writers.map((w) => new Promise<number>((done) => {
    const c = spawn(process.execPath, publisherArgs(path, session, w, count, '', pauseMs), { stdio: ['ignore', 'ignore', 'inherit'] })
    c.once('exit', (code) => done(code ?? -1))
  })))
}

/** One drain tick over the store, the order it landed events in kept. */
async function tick(db: DatabaseSync, path: string, landed: string[]): Promise<void> {
  await settlePendingEvents(db as never, path, {
    // An earlier build's ledger file claimed and read in one tick.
    graceMs: 0,
    land: (e: HeldEvent) => { const fresh = insertHeldEvent(db as never, e); if (fresh) landed.push(String(e.ledgerId)); return fresh },
    replay: async () => { throw new Error('no door event here') },
  })
}

const heldIds = (db: DatabaseSync): string[] => (db.prepare('SELECT ledger_id FROM held_events ORDER BY id').all() as Array<{ ledger_id: string }>).map((r) => r.ledger_id)

/** Each writer's events, in the order given, are in their own order. */
function inWriterOrder(ids: readonly string[]): boolean {
  const last = new Map<string, number>()
  for (const id of ids) {
    const [writer, n] = [id.slice(0, id.lastIndexOf('-')), Number(id.slice(id.lastIndexOf('-') + 1))]
    if ((last.get(writer) ?? -1) >= n) return false
    last.set(writer, n)
  }
  return true
}

describe('a writer that dies at a step of publication leaves its event drained exactly once', () => {
  for (const step of ['after-temp', 'after-link', 'before-unlink', ''] as const) {
    it(step === '' ? 'the control: a writer that lives' : `dies ${step.replace('-', ' ')}`, async () => {
      const path = store(`publish-${step || 'ok'}-`)
      expect(publishInChild(path, 'S1', 'w', 1, step)).toBe(step === '' ? 0 : 9)
      // A temp name, published or not, keeps the session waiting.
      expect(sessionsWaiting(path, ['S1'])).toBe(true)
      const db = new DatabaseSync(path)
      try {
        const landed: string[] = []
        await tick(db, path, landed)
        await tick(db, path, landed)
        expect(landed).toEqual(['w-0'])
        expect(heldIds(db)).toEqual(['w-0'])
        expect(readPendingLines(path)).toEqual([])
        expect(pendingLedgerExists(path)).toBe(false)
        expect(sessionsWaiting(path, ['S1'])).toBe(false)
      } finally { db.close() }
    }, LONG)
  }

  it('a temp name a writer that still runs is writing is left alone, and keeps its session waiting', async () => {
    const path = store('publish-live-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    // This process's own temp, half written: not published, not the drain's.
    writeFileSync(join(dir, `.tmp-${process.pid}-feedface`), '{"kind":"stop-fail')
    const db = new DatabaseSync(path)
    try {
      await tick(db, path, [])
      expect(readdirSync(dir)).toEqual([`.tmp-${process.pid}-feedface`])
      expect(sessionsWaiting(path, ['S1'])).toBe(true)
    } finally { db.close() }
  })

  it('a temp name a dead writer left half written is a gap record, and its session waits no more', async () => {
    const path = store('publish-torn-')
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `.tmp-${dead}-0badc0de`), '{"kind":"stop-failure","sessionId":"S1","payl')
    const db = new DatabaseSync(path)
    try {
      await tick(db, path, [])
      expect(sessionsWaiting(path, ['S1'])).toBe(false)
      const gaps = claimHookGaps(path, { graceMs: 0 }).gaps
      expect(gaps.map((g) => [g.hook, g.notKept, g.text])).toEqual([['held-events', true, '{"kind":"stop-failure","sessionId":"S1","payl']])
    } finally { db.close() }
  })

  it('where the filesystem has no hard links, a final name that does not parse yet is skipped, never deleted while its writer runs', async () => {
    const path = store('publish-nolink-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const name = formatPendingName({ seq: 1, sub: 0, us: Date.now() * 1000, pid: process.pid, tag: 'abcd', bytes: 40 })
    writeFileSync(join(dir, name), '{"kind":"stop-failure","sessionId":"S1"')
    expect(readPendingLines(path)).toEqual([])
    const db = new DatabaseSync(path)
    try {
      await tick(db, path, [])
      expect(readdirSync(dir)).toEqual([name])
      // Its writer finishes it: published, and drained.
      writeFileSync(join(dir, name), JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'late' }))
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['late'])
      expect(sessionsWaiting(path, ['S1'])).toBe(false)
    } finally { db.close() }
  })
})

describe('writers of one session publishing at once', () => {
  it('keep every event, each writer\'s in its order, and the drain lands them in that order, once each', async () => {
    const path = store('publish-many-')
    const writers = Array.from({ length: 6 }, (_, i) => `w${i}`)
    expect(await publishersAtOnce(path, 'S1', writers, 8)).toEqual(writers.map(() => 0))
    const lines = readPendingLines(path).map((l) => String((JSON.parse(l) as HeldEvent).ledgerId))
    expect(new Set(lines).size).toBe(48)
    expect(inWriterOrder(lines)).toBe(true)
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(lines)
      expect(heldIds(db)).toHaveLength(48)
      expect(pendingLedgerExists(path)).toBe(false)
    } finally { db.close() }
  }, LONG)

  it('the installed StopFailure hook, fired by six processes at once at a read-only store, keeps all six; the drain lands each once', async () => {
    const w: CaptureWorld = { defer: (f) => { cleanup.push(f) } }
    await openCaptureWorld(w)
    const db = w.dbPath!
    const failure = recordedSession('2.1.328', 'main-turn-refused.ndjson').find((e) => e['hook_event_name'] === 'StopFailure')!
    const payload = { ...failure, cwd: w.proj, transcript_path: join(w.proj!, 'session.jsonl') }
    const cmd = installedCommandsFor(payload).filter((c) => hookDispatchOf(c) !== null)[0]!
    const input = join(w.home!, 'input.json')
    writeFileSync(input, JSON.stringify(payload))
    chmodSync(db, 0o444)
    try {
      const codes = await Promise.all(Array.from({ length: 6 }, () => new Promise<number>((done) => {
        const fd = openSync(input, 'r')
        const c = spawn(process.execPath, nodeTsArgs(resolve('src/server/cli.ts'), ['hook', hookDispatchOf(cmd)!, ...hookArgsOf(cmd)]), {
          cwd: w.proj, env: { HOME: w.home, USERPROFILE: w.home, TMPDIR: process.env['TMPDIR'], PATH: process.env['PATH'] }, stdio: [fd, 'ignore', 'ignore'],
        })
        c.once('exit', (code) => { closeSync(fd); done(code ?? -1) })
      })))
      expect(codes).toEqual([0, 0, 0, 0, 0, 0])
      expect(readPendingLines(db)).toHaveLength(6)
    } finally { chmodSync(db, 0o600) }
    await drain(db)
    expect(rowsOf(db, "SELECT kind FROM held_events WHERE kind = 'stop-failure'")).toHaveLength(6)
    expect(readPendingLines(db)).toEqual([])
    expect(pendingLedgerExists(db)).toBe(false)
  }, LONG)
})

describe('a drain running while writers publish', () => {
  it('loses nothing and lands each writer\'s events in its order, once each', async () => {
    const path = store('publish-drain-')
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      const writers = ['a', 'b', 'c', 'd']
      let running = true
      const publishing = publishersAtOnce(path, 'S1', writers, 12, 15).then((codes) => { running = false; return codes })
      let ticks = 0
      while (running) { await tick(db, path, landed); ticks++; await new Promise((r) => setTimeout(r, 5)) }
      expect(await publishing).toEqual([0, 0, 0, 0])
      await tick(db, path, landed)
      await tick(db, path, landed)
      expect(ticks).toBeGreaterThan(1)
      expect(landed).toHaveLength(48)
      expect(new Set(landed).size).toBe(48)
      expect(inWriterOrder(landed)).toBe(true)
      expect(heldIds(db)).toHaveLength(48)
      expect(readPendingLines(path)).toEqual([])
      expect(pendingLedgerExists(path)).toBe(false)
    } finally { db.close() }
  }, LONG)
})

describe('lines an earlier build left in its pending ledger file', () => {
  it('drain first, ahead of every event published since, in the ledger\'s order', async () => {
    const path = store('publish-legacy-')
    const old = (id: string, at: number): string => JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: at, ledgerId: id })
    writeFileSync(join(path, '..', HELD_PENDING_FILE), `${old('old-1', 300)}\n${old('old-2', 100)}\n`)
    expect(pendHeldEvent(path, { kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 50, ledgerId: 'new-1' })).toBe('whole')
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['old-1', 'old-2', 'new-1'])
      expect(pendingLedgerExists(path)).toBe(false)
      expect(existsSync(join(path, '..', HELD_PENDING_FILE))).toBe(false)
    } finally { db.close() }
  })

  it('a line that fails keeps its place ahead of the new events, its attempts counted in its own file', async () => {
    const path = store('publish-legacy-fail-')
    writeFileSync(join(path, '..', HELD_PENDING_FILE), `${JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 9, ledgerId: 'old' })}\n`)
    pendHeldEvent(path, { kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'new' })
    const db = new DatabaseSync(path)
    try {
      const order: string[] = []
      let fail = true
      const run = (): Promise<unknown> => settlePendingEvents(db as never, path, {
        graceMs: 0,
        land: (e) => { order.push(String(e.ledgerId)); if (fail && e.ledgerId === 'old') { fail = false; throw new Error('refused for the test') } return insertHeldEvent(db as never, e) },
        replay: async () => false,
      })
      await run()
      expect(readPendingLines(path).map((l) => [(JSON.parse(l) as HeldEvent).ledgerId, (JSON.parse(l) as HeldEvent).attempts])).toEqual([['old', 1], ['new', undefined]])
      await run()
      expect(order).toEqual(['old', 'old', 'new'])
      expect(heldIds(db)).toEqual(['old', 'new'])
    } finally { db.close() }
  })

  it('the sync drain (no door replay) moves them too, a door event left waiting', () => {
    const path = store('publish-legacy-sync-')
    writeFileSync(join(path, '..', HELD_PENDING_FILE), `${JSON.stringify({ kind: 'session-end', sessionId: 'S1', payload: '{}', receivedAt: 9, ledgerId: 'old' })}\n`)
    const db = new DatabaseSync(path)
    try {
      expect(settlePendingHeldEvents(db as never, path, { graceMs: 0 })).toBe(1)
      expect(heldIds(db)).toEqual(['old'])
      expect(pendingLedgerExists(path)).toBe(false)
    } finally { db.close() }
  })
})

describe('a hard link made by hand is one event', () => {
  it('a temp name already linked (a writer that died before unlinking it) is unlinked, never published again', async () => {
    const path = store('publish-linked-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const text = JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'once' })
    const name = formatPendingName({ seq: 1, sub: 0, us: Date.now() * 1000, pid: 999_999_999, tag: 'beef', bytes: text.length })
    writeFileSync(join(dir, '.tmp-999999999-beef'), text)
    linkSync(join(dir, '.tmp-999999999-beef'), join(dir, name))
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['once'])
      expect(existsSync(dir)).toBe(false)
    } finally { db.close() }
  })
})
