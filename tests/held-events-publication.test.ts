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
import { chmodSync, closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, renameSync, rmdirSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { climbTo44 } from './helpers/store-at-44.js'
import { nodeTsArgs } from './helpers/cli-spawn.js'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf } from './journal/standins.js'
import { drain, rowsOf, lockWrites, unlock, type WorkflowOutageWorld } from './journal/steps/journal-workflow-outage.steps.js'
import { claimHookGaps } from '../src/hooks/gap-ledger.js'
import {
  HELD_PENDING_FILE, anyWaiting, insertHeldEvent, mergeHeldEvents, markSessionOutage, pendHeldEvent, pendingLedgerExists, readPendingLines, sessionsWaiting, settlePendingEvents, settlePendingHeldEvents,
  takeReplayReport, GAP_KEPT_AFTER_ALL_NOTE, type HeldEvent,
} from '../src/persistence/held-events.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { formatPendingName, parsePendingName, pendingRoots, publicationSeams, publishPending, sessionDirName, sweepPendingTemps, PENDING_WHOLE_TEMP_MS, PENDING_WRITER_GONE_MS } from '../src/persistence/pending-events.js'
import { homeEnv } from './helpers/home.js'
import { DEAD_LETTER_SQL } from '../src/server/store-audit.js'

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const LONG = 180_000
const PUBLISHER = resolve('tests/helpers/pending-publisher.ts')

function store(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'treecontext.db')
  climbTo44(path, 54)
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

/** Every file in a session's directory made older than a writer can still
 *  be writing (PENDING_WRITER_GONE_MS): its writer gone by its age. */
function age(dir: string, pastMs: number = PENDING_WRITER_GONE_MS): void {
  const then = (Date.now() - pastMs - 5_000) / 1000
  for (const n of readdirSync(dir)) utimesSync(join(dir, n), then, then)
}
/** A process id this process cannot see running (one that has exited). */
const deadPid = (): string => spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout

/** A read on a handle of its own, closed when the read is done. */
const peek = <T,>(path: string, read: (db: DatabaseSync) => T): T => {
  const db = new DatabaseSync(path)
  try { return read(db) } finally { db.close() }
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
      // Its writer gone by the file's age (never by its process id).
      age(join(pendingRoots(path)[0]!, sessionDirName('S1')))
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

  it('a temp name younger than a writer can still be writing is left alone, whatever its process id says (one this process cannot see, as across PID namespaces), and keeps its session waiting', async () => {
    const path = store('publish-live-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const name = `.tmp-1-${deadPid()}-feedface`
    writeFileSync(join(dir, name), '{"kind":"stop-fail')
    const db = new DatabaseSync(path)
    try {
      await tick(db, path, [])
      expect(readdirSync(dir)).toEqual([name])
      expect(sessionsWaiting(path, ['S1'])).toBe(true)
    } finally { db.close() }
  })

  it('a temp name a dead writer left half written is a gap record, and its session waits no more', async () => {
    const path = store('publish-torn-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    // Its own process's id: the age alone says its writer is gone.
    writeFileSync(join(dir, `.tmp-1-${process.pid}-0badc0de`), '{"kind":"stop-failure","sessionId":"S1","payl')
    const db = new DatabaseSync(path)
    try {
      // Young: left alone, the session still waiting, no gap yet.
      await tick(db, path, [])
      expect(readdirSync(dir)).toEqual([`.tmp-1-${process.pid}-0badc0de`])
      expect(sessionsWaiting(path, ['S1'])).toBe(true)
      age(dir)
      await tick(db, path, [])
      expect(sessionsWaiting(path, ['S1'])).toBe(false)
      const gaps = claimHookGaps(path, { graceMs: 0 }).gaps
      expect(gaps.map((g) => [g.hook, g.notKept, g.text])).toEqual([['held-events', true, '{"kind":"stop-failure","sessionId":"S1","payl']])
    } finally { db.close() }
  })

  it('where the filesystem has no hard links, a final name that does not parse yet is skipped, never deleted while its writer may still write it, whatever its process id says', async () => {
    const path = store('publish-nolink-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const name = formatPendingName({ seq: 1, sub: 0, us: Date.now() * 1000, pid: Number(deadPid()), tag: 'abcd', bytes: 40 })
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

describe('a writer stopped past the age (the system suspended it between its temp and its link)', () => {
  it('its temp is adopted by the drain, the writer then publishes again: two final names, one held row', async () => {
    const path = store('publish-suspended-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    const text = JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'suspended' })
    let adopted = false
    publicationSeams.afterTemp = () => {
      if (adopted) return
      adopted = true
      // The writer stopped here long enough: the drain's sweep adopts it.
      age(dir)
      expect(sweepPendingTemps(path)).toEqual([])
    }
    try { expect(publishPending(path, 'S1', text)).toBe(true) } finally { delete publicationSeams.afterTemp }
    expect(adopted).toBe(true)
    expect(readdirSync(dir).filter((n) => !n.startsWith('.tmp-'))).toHaveLength(2)
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(heldIds(db)).toEqual(['suspended'])
      expect(readPendingLines(path)).toEqual([])
      expect(sessionsWaiting(path, ['S1'])).toBe(false)
    } finally { db.close() }
  })
})

describe('an event adopted from a dead writer\'s temp keeps its place in its session', () => {
  it('agent-tool-resumed-after-summary through an outage: its SubagentStart\'s writer dies after its temp, then the stop and the Agent tool\'s result are kept; the drain replays the start first: registered once, stopped once, its report in its lane', async () => {
    const w: WorkflowOutageWorld = { defer: (f) => { cleanup.push(f) } }
    await openCaptureWorld(w)
    w.wo = { locker: null } as never
    const events = recordedSession('2.1.328', 'agent-tool-resumed-after-summary.ndjson')
    const start = events.findIndex((e) => e['hook_event_name'] === 'SubagentStart')
    const agent = String(events[start]!['agent_id'])
    expect([events[start + 1]!['hook_event_name'], events[start + 2]!['hook_event_name'], events[start + 2]!['tool_name']]).toEqual(['SubagentStop', 'PostToolUse', 'Agent'])
    replayRecordedSession(w, events, { lines: (l) => l < start })
    await lockWrites(w)
    replayRecordedSession(w, events, { lines: (l) => l === start })
    // Its writer died after its temp: the published file put back as the
    // temp it was, under the sequence it took, its writer's id unseen.
    const kept = pendingRoots(w.dbPath!).flatMap((root) => (existsSync(root) ? readdirSync(root).flatMap((d) => readdirSync(join(root, d)).map((n) => join(root, d, n))) : []))
    expect(kept).toHaveLength(1)
    const final = parsePendingName(basename(kept[0]!))!
    const temp = join(kept[0]!, '..', `.tmp-${final.seq}-${deadPid()}-0dead0`)
    renameSync(kept[0]!, temp)
    replayRecordedSession(w, events, { lines: (l) => l === start + 1 || l === start + 2 })
    await unlock(w)
    age(join(temp, '..'))
    await drain(w.dbPath!)
    expect(readPendingLines(w.dbPath!)).toEqual([])
    expect(rowsOf(w.dbPath!, 'SELECT stopped_at IS NOT NULL AS stopped, stopped_at >= started_at AS after FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ stopped: 1, after: 1 }])
    expect(rowsOf(w.dbPath!, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ?", agent)).toEqual([{ n: 1 }])
  }, LONG)
})

describe('a session an outage marked waits, with no event kept yet', () => {
  it('its outage mark alone (no pending directory) counts as waiting, for its own events and for the cheap check', () => {
    const path = store('publish-outage-mark-')
    expect([sessionsWaiting(path, ['S1']), anyWaiting(path)]).toEqual([false, false])
    markSessionOutage(path, 'S1', 'database is locked', Date.now())
    expect(pendingRoots(path).some((p) => existsSync(p))).toBe(false)
    expect([sessionsWaiting(path, ['S1']), sessionsWaiting(path, ['S2']), anyWaiting(path)]).toEqual([true, false, true])
  })
})

describe('a session\'s order behind a temp not yet published (its writer dead or still writing)', () => {
  const ev = (id: string): string => JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: id })
  it('a whole temp under a lower sequence holds the session\'s later event back, is adopted once it is older than a writer takes to link (long before a torn one is a gap), and lands ahead of it', async () => {
    const path = store('publish-order-whole-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const temp = join(dir, `.tmp-1-${deadPid()}-0a0a0a`)
    writeFileSync(temp, ev('first'))
    // The session's next event took the sequence after the temp's.
    expect(publishPending(path, 'S1', ev('second'))).toBe(true)
    expect(readdirSync(dir).filter((n) => parsePendingName(n) !== null).map((n) => parsePendingName(n)!.seq)).toEqual([2])
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual([])
      const then = (Date.now() - PENDING_WHOLE_TEMP_MS - 2_000) / 1000
      utimesSync(temp, then, then)
      expect(PENDING_WHOLE_TEMP_MS).toBeLessThan(PENDING_WRITER_GONE_MS)
      await tick(db, path, landed)
      expect(landed).toEqual(['first', 'second'])
    } finally { db.close() }
  })

  it('a temp cut short holds its session\'s later events back until it is old enough to be a gap; then they land, after its gap', async () => {
    const path = store('publish-order-torn-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `.tmp-1-${deadPid()}-0b0b0b`), '{"kind":"stop-failure","sessionId":"S1","pay')
    expect(publishPending(path, 'S1', ev('second'))).toBe(true)
    // Another session's event is not held back.
    expect(publishPending(path, 'S2', JSON.stringify({ kind: 'stop-failure', sessionId: 'S2', payload: '{}', receivedAt: 1, ledgerId: 'other' }))).toBe(true)
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['other'])
      expect(sessionsWaiting(path, ['S1'])).toBe(true)
      age(dir)
      await tick(db, path, landed)
      expect(landed).toEqual(['other', 'second'])
      expect(claimHookGaps(path, { graceMs: 0 }).gaps.map((g) => g.notKept)).toEqual([true])
    } finally { db.close() }
  })

  it('a whole temp of the same sequence as a later-published event (two hooks took it at once) sorts by when it was written, not when it was adopted', async () => {
    const path = store('publish-order-tie-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    const temp = join(dir, `.tmp-1-${deadPid()}-0c0c0c`)
    writeFileSync(temp, ev('written-first'))
    const then = (Date.now() - PENDING_WHOLE_TEMP_MS - 2_000) / 1000
    utimesSync(temp, then, then)
    // The other hook took the same sequence and published.
    const name = formatPendingName({ seq: 1, sub: 0, us: Date.now() * 1000, pid: process.pid, tag: 'beef', bytes: ev('published').length })
    writeFileSync(join(dir, name), ev('published'))
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['written-first', 'published'])
    } finally { db.close() }
  })
})

describe('events waiting behind a session\'s unresolved temp are pending: counted and moved by every reader that is not the drain', () => {
  const ev = (id: string, session = 'S1'): string => JSON.stringify({ kind: 'stop-failure', sessionId: session, payload: '{}', receivedAt: 1, ledgerId: id })
  const behindATemp = (prefix: string): string => {
    const path = store(prefix)
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `.tmp-1-${deadPid()}-0d0d0d`), '{"kind":"stop-failure","sessionId":"S1","pay')
    expect(publishPending(path, 'S1', ev('behind-1'))).toBe(true)
    expect(publishPending(path, 'S1', ev('behind-2'))).toBe(true)
    expect(publishPending(path, 'S2', ev('free', 'S2'))).toBe(true)
    return path
  }
  const ids = (lines: string[]): string[] => lines.map((l) => String((JSON.parse(l) as HeldEvent).ledgerId)).sort()

  it('a count (doctor, a session start\'s waiting line) sees them; the drain still lands only what is free', async () => {
    const path = behindATemp('publish-count-behind-')
    expect(ids(readPendingLines(path))).toEqual(['behind-1', 'behind-2', 'free'])
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['free'])
      expect(ids(readPendingLines(path))).toEqual(['behind-1', 'behind-2'])
    } finally { db.close() }
  })

  it('a store merge moves them, and the drain\'s own reading (settlePendingHeldEvents) leaves them', () => {
    const path = behindATemp('publish-merge-behind-')
    const dst = store('publish-merge-dst-')
    const db = new DatabaseSync(dst)
    try {
      db.exec(`ATTACH DATABASE '${path.replace(/'/g, "''")}' AS src`)
      expect(mergeHeldEvents(db as never, 'src', 'source', path).pending).toBe(3)
      expect(heldIds(db).sort()).toEqual(['behind-1', 'behind-2', 'free'])
    } finally { db.close() }
    const own = new DatabaseSync(path)
    try {
      expect(settlePendingHeldEvents(own as never, path)).toBe(1)
      expect(heldIds(own)).toEqual(['free'])
    } finally { own.close() }
  })
})

describe('a writer whose file the drain took as cut short while the writer still wrote it (a sleep past the age, no hard links)', () => {
  it('finishes its write into the file it had open and publishes no second copy: the gap the drain recorded is the event\'s only trace', () => {
    const path = store('publish-unlinked-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    let taken = false
    publicationSeams.noLinks = true
    publicationSeams.midWrite = (file: string) => { if (!taken && !file.includes('.tmp-')) { taken = true; rmSync(file) } }
    try {
      expect(publishPending(path, 'S1', JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'once' }))).toBe(true)
    } finally { delete publicationSeams.noLinks; delete publicationSeams.midWrite }
    expect(taken).toBe(true)
    expect(readdirSync(dir)).toEqual([])
  })
})

describe('a writer suspended mid-write, its file taken as cut short and its gap recorded, that then publishes (the reviewer\'s sequence, real processes)', () => {
  /** The writer stops after writing its temp; the temp is torn and aged past the writer's age. */
  async function suspended(path: string, links: 'links' | 'none', torn = true): Promise<{ resume: () => Promise<number | null>; temp: string }> {
    const gate = join(dirname(path), 'gate')
    const child = spawn(process.execPath, publisherArgs(path, 'S1', 'w', 1, '', 0).concat([gate, links]), { stdio: ['ignore', 'ignore', 'inherit'] })
    const exited = new Promise<number | null>((done) => { child.once('exit', (c) => done(c)) })
    for (let i = 0; i < 1500 && !existsSync(`${gate}.ready`); i++) await new Promise((r) => setTimeout(r, 20))
    expect(existsSync(`${gate}.ready`)).toBe(true)
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    const temp = join(dir, readdirSync(dir).find((n) => n.startsWith('.tmp-'))!)
    // Torn and past the writer's age (a gap), or whole and past the whole temp's (adopted).
    if (torn) { truncateSync(temp, 40); age(dir) } else age(dir, PENDING_WHOLE_TEMP_MS)
    return { resume: () => { writeFileSync(gate, '1'); return exited }, temp }
  }
  const gapRows = (path: string): Array<Record<string, unknown>> =>
    peek(path, (db) => db.prepare("SELECT metadata_json FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").all() as Array<{ metadata_json: string }>).map((r) => JSON.parse(r.metadata_json) as Record<string, unknown>)
  const noteKeys = (path: string): string[] =>
    peek(path, (db) => db.prepare("SELECT key FROM store_config WHERE key LIKE 'gap\\_kept:%' ESCAPE '\\' OR key LIKE 'gap\\_counted:%' ESCAPE '\\' ORDER BY key").all() as Array<{ key: string }>).map((r) => r.key)
  const reportOf = (path: string): unknown => {
    const r = peek(path, (db) => db.prepare("SELECT value FROM store_config WHERE key = 'door_replay_report'").get() as { value: string } | undefined)
    return r === undefined ? null : (JSON.parse(r.value) as { notKept: number }).notKept
  }

  for (const links of ['links', 'none'] as const) {
    it(`${links === 'links' ? 'on the hard-link path' : 'on the no-hard-link path'}: the event lands once and the gap row is marked kept, the loss taken back`, async () => {
      const path = store(`publish-suspended-gap-${links}-`)
      const w = await suspended(path, links)
      await drain(path)
      // The gap's row landed and counted its loss, the writer being gone by its age.
      expect(gapRows(path)).toHaveLength(1)
      expect(reportOf(path)).toBe(1)
      expect(await w.resume()).toBe(0)
      await drain(path)
      const db = new DatabaseSync(path)
      try {
        expect(heldIds(db)).toEqual(['w-0'])
        expect(gapRows(path).map((m) => m['event_kept'])).toEqual([true])
        expect(db.prepare(DEAD_LETTER_SQL).get()).toEqual({ n: 0 })
        expect(reportOf(path)).toBe(0)
        expect(readPendingLines(path)).toEqual([])
      } finally { db.close() }
    }, LONG)
  }

  it('the event landing before the gap\'s row is written: no row at all, nothing counted', async () => {
    const path = store('publish-suspended-gap-first-')
    const w = await suspended(path, 'links')
    // The sweep records the gap in the ledger; the writer then publishes; the event lands before any row.
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(await w.resume()).toBe(0)
      await tick(db, path, landed)
      expect(landed).toEqual(['w-0'])
    } finally { db.close() }
    await drain(path)
    expect(gapRows(path)).toEqual([])
    expect(reportOf(path)).toBeNull()
    expect(peek(path, heldIds)).toEqual(['w-0'])
  }, LONG)

  it('a whole temp the drain adopted, whose writer then publishes again, names no gap: no note, no row, nothing counted', async () => {
    const path = store('publish-adopted-nogap-')
    const w = await suspended(path, 'links', false)
    await drain(path)
    expect(await w.resume()).toBe(0)
    await drain(path)
    expect(peek(path, heldIds)).toEqual(['w-0'])
    expect(gapRows(path)).toEqual([])
    expect(reportOf(path)).toBeNull()
    expect(noteKeys(path)).toEqual([])
  }, LONG)

  it('the notes are let go where they stop being needed: the kept note once the replay settled its gap record, the counted note once the report is told', async () => {
    const path = store('publish-notes-gone-')
    const w = await suspended(path, 'links')
    await drain(path)
    expect(noteKeys(path)).toEqual([expect.stringMatching(/^gap_counted:/)])
    expect(await w.resume()).toBe(0)
    await drain(path)
    // Kept after all: the counted note is taken with the loss; the kept note was never needed (the row was there).
    expect(noteKeys(path)).toEqual([])

    const first = store('publish-notes-first-')
    const w2 = await suspended(first, 'links')
    const db = new DatabaseSync(first)
    try {
      const landed: string[] = []
      await tick(db, first, landed)
      expect(await w2.resume()).toBe(0)
      await tick(db, first, landed)
    } finally { db.close() }
    // The event landed before the record's row: the kept note waits for the replay of the record, which writes no row and lets it go.
    expect(noteKeys(first)).toEqual([expect.stringMatching(/^gap_kept:/)])
    await drain(first)
    expect(gapRows(first)).toEqual([])
    expect(noteKeys(first)).toEqual([])

    const never = store('publish-notes-never-')
    const w3 = await suspended(never, 'links')
    try {
      await drain(never)
      expect(noteKeys(never)).toEqual([expect.stringMatching(/^gap_counted:/)])
      const own = new DatabaseSync(never)
      try { takeReplayReport(own as never) } finally { own.close() }
      expect(noteKeys(never)).toEqual([])
    } finally { await w3.resume() }
  }, LONG)

  it('a gap kept after all is told so by search and by export, in the words of a kept event', async () => {
    const path = store('publish-readers-')
    const w = await suspended(path, 'links')
    await drain(path)
    expect(await w.resume()).toBe(0)
    await drain(path)
    const reader = new DatabaseSync(path)
    let row: { node_id: string }
    try { row = reader.prepare("SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").get() as { node_id: string } } finally { reader.close() }
    const store_ = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000_000 })
    try {
      const exported = JSON.parse(store_.exportJson({ nodeId: row.node_id })) as { nodes: Array<{ content: string }> }
      expect(exported.nodes[0]!.content).toContain(GAP_KEPT_AFTER_ALL_NOTE)
      const hits = await store_.query('capture gap cut short', { topK: 10 })
      const hit = hits.find((h) => h.nodeId === row.node_id)
      expect(hit?.content).toContain(GAP_KEPT_AFTER_ALL_NOTE)
    } finally { await store_.close() }
  }, LONG)

  it('a gap kept after all stays kept through an export and an import, by the restore door and by handoff (a review note said event_kept was dropped on import: not reproduced)', async () => {
    const path = store('publish-import-')
    const w = await suspended(path, 'links')
    await drain(path)
    expect(await w.resume()).toBe(0)
    await drain(path)
    const src = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000_000 })
    let file = ''
    try { file = src.exportJson({ maxExportNodes: 100 }) } finally { await src.close() }
    expect(file).toContain('event_kept')
    for (const door of ['restore', 'handoff'] as const) {
      const dst = store(`publish-import-${door}-`)
      const t = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dst)), retentionInterval: 1_000_000_000 })
      try {
        await t.importJson(file, { fromFile: true, ...(door === 'handoff' ? { handoff: { file: 'kept.json', importer: null } } : {}) })
      } finally { await t.close() }
      const db = new DatabaseSync(dst)
      try {
        const rows = db.prepare("SELECT metadata_json FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' OR json_extract(metadata_json, '$._handoff_claims.source') = 'capture-gap'").all() as Array<{ metadata_json: string }>
        expect(rows).toHaveLength(1)
        const m = JSON.parse(rows[0]!.metadata_json) as Record<string, unknown>
        // The mark says something about the row (its event was kept), not about the sender's store: on the row by either door, doctor leaving the gap out.
        expect(m['event_kept']).toBe(true)
        expect(db.prepare(DEAD_LETTER_SQL).get()).toEqual({ n: 0 })
      } finally { db.close() }
    }
  }, LONG)

  /** A store holding one gap row kept after all, and its export. */
  async function keptGapStore(prefix: string): Promise<{ path: string; nodeId: string; stored: string; file: string }> {
    const path = store(prefix)
    const w = await suspended(path, 'links')
    await drain(path)
    expect(await w.resume()).toBe(0)
    await drain(path)
    const db = new DatabaseSync(path)
    let row: { node_id: string; content: string }
    try { row = db.prepare("SELECT node_id, content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").get() as { node_id: string; content: string } } finally { db.close() }
    const src = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000_000 })
    try { return { path, nodeId: row.node_id, stored: row.content, file: src.exportJson({ maxExportNodes: 100 }) } } finally { await src.close() }
  }
  const storedOf = (path: string, nodeId: string): string => {
    const db = new DatabaseSync(path)
    try { return (db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(nodeId) as { content: string }).content } finally { db.close() }
  }

  it('the export of a gap kept after all, imported into the same store, is already present: no id conflict', async () => {
    const k = await keptGapStore('publish-reimport-same-')
    expect(k.file).toContain(GAP_KEPT_AFTER_ALL_NOTE)
    const t = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(k.path)), retentionInterval: 1_000_000_000 })
    try {
      const r = await t.importJson(k.file, { fromFile: true })
      const rows = (JSON.parse(k.file) as { nodes: unknown[] }).nodes.length
      expect([r.importedCount, r.alreadyPresent, r.idConflicts]).toEqual([0, rows, 0])
    } finally { await t.close() }
    expect(storedOf(k.path, k.nodeId)).toBe(k.stored)
  }, LONG)

  it('export, clear, import by the restore door and by handoff: the stored text is the original, byte for byte, the line only added by the readers', async () => {
    const k = await keptGapStore('publish-restore-bytes-')
    expect(k.stored).not.toContain(GAP_KEPT_AFTER_ALL_NOTE)
    for (const door of ['restore', 'handoff'] as const) {
      const dst = store(`publish-restore-bytes-${door}-`)
      const t = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dst)), retentionInterval: 1_000_000_000 })
      try {
        await t.importJson(k.file, { fromFile: true, ...(door === 'handoff' ? { handoff: { file: 'kept.json', importer: null } } : {}) })
        const db = new DatabaseSync(dst)
        try {
          const row = db.prepare("SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' OR json_extract(metadata_json, '$._handoff_claims.source') = 'capture-gap'").get() as { content: string }
          expect(row.content).toBe(k.stored)
        } finally { db.close() }
        // The restore door: export, clear (the row gone), import again: the same text.
        if (door === 'restore') {
          const again = t.exportJson({ maxExportNodes: 100 })
          const gone = new DatabaseSync(dst)
          try { gone.prepare('DELETE FROM nodes').run() } finally { gone.close() }
          await t.importJson(again, { fromFile: true })
        }
      } finally { await t.close() }
      const db = new DatabaseSync(dst)
      try {
        const row = db.prepare("SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap' OR json_extract(metadata_json, '$._handoff_claims.source') = 'capture-gap'").get() as { content: string }
        expect(row.content).toBe(k.stored)
      } finally { db.close() }
    }
  }, LONG)

  it('a row whose stored text already ends with the line (a store an earlier build imported) says it once, in a search hit and in an export', async () => {
    const k = await keptGapStore('publish-line-once-')
    const db = new DatabaseSync(k.path)
    try { db.prepare('UPDATE nodes SET content = ? WHERE node_id = ?').run(`${k.stored}\n${GAP_KEPT_AFTER_ALL_NOTE}`, k.nodeId) } finally { db.close() }
    const times = (text: string): number => text.split(GAP_KEPT_AFTER_ALL_NOTE).length - 1
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(k.path)), retentionInterval: 1_000_000_000 })
    try {
      const exported = JSON.parse(s.exportJson({ nodeId: k.nodeId })) as { nodes: Array<{ content: string }> }
      expect(times(exported.nodes[0]!.content)).toBe(1)
      const hit = (await s.query('capture gap cut short', { topK: 10 })).find((h) => h.nodeId === k.nodeId)
      expect(hit).toBeDefined()
      expect(times(hit!.content)).toBe(1)
      // And it is the same row coming back: present, not a conflict.
      const r = await s.importJson(s.exportJson({ maxExportNodes: 100 }), { fromFile: true })
      expect([r.importedCount, r.idConflicts]).toEqual([0, 0])
    } finally { await s.close() }
  }, LONG)

  it('a record claimed for its row, its retry pending, when the event lands: the kept note is made (the claimed ledger counts as waiting), and let go once the retry settles the record', async () => {
    const path = store('publish-claimed-waits-')
    const w = await suspended(path, 'links')
    const db = new DatabaseSync(path)
    let claim: ReturnType<typeof claimHookGaps>
    try {
      const landed: string[] = []
      // The sweep records the gap; a drain claims it and its row does not land (the claim is not let go).
      await tick(db, path, landed)
      claim = claimHookGaps(path, { graceMs: 0 })
      expect(claim.gaps).toHaveLength(1)
      expect(readdirSync(dirname(path)).some((n) => n.includes('.claimed-'))).toBe(true)
      expect(await w.resume()).toBe(0)
      await tick(db, path, landed)
      expect(landed).toEqual(['w-0'])
    } finally { db.close() }
    expect(noteKeys(path)).toEqual([expect.stringMatching(/^gap_kept:/)])
    // The retry: no row for a record whose event was kept; the note let go with the claim.
    await drain(path)
    expect(gapRows(path)).toEqual([])
    expect(noteKeys(path)).toEqual([])
  }, LONG)

  it('the event landing between the drain\'s look at the kept note and its row\'s insert: the row is marked kept at once, nothing counted, the note let go', async () => {
    const path = store('publish-insert-race-')
    const w = await suspended(path, 'links')
    // Not yet claimed by this tick: the sweep's record sits in the live ledger when the drain claims it.
    const sweeper = new DatabaseSync(path)
    try { await tick(sweeper, path, []) } finally { sweeper.close() }
    const flat = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true })
    try {
      const real = flat.insert.bind(flat)
      let landedBetween = false
      ;(flat as unknown as { insert: typeof flat.insert }).insert = async (...a: Parameters<typeof flat.insert>) => {
        if (!landedBetween && String(a[1]?.metadata?.['source']) === 'capture-gap') {
          landedBetween = true
          // The writer publishes now: its event lands in its own transaction, on another connection.
          expect(await w.resume()).toBe(0)
          const other = new DatabaseSync(path)
          try { await tick(other, path, []) } finally { other.close() }
        }
        return real(...a)
      }
      const loop = new IngestionLoop(flat, { batchSize: 50, storePath: path, hookGapGraceMs: 0 })
      await loop.ingestBatch()
      await loop.ingestBatch()
      expect(landedBetween).toBe(true)
    } finally { await flat.close() }
    expect(gapRows(path).map((m) => m['event_kept'])).toEqual([true])
    expect(reportOf(path)).toBeNull()
    expect(peek(path, (db) => db.prepare(DEAD_LETTER_SQL).get())).toEqual({ n: 0 })
    expect(noteKeys(path)).toEqual([])
  }, LONG)

  it('a gap of a writer that never publishes stays a gap, counted', async () => {
    const path = store('publish-cut-stays-')
    const w = await suspended(path, 'links')
    await drain(path)
    expect(gapRows(path).map((m) => m['event_kept'])).toEqual([undefined])
    expect(reportOf(path)).toBe(1)
    await w.resume()
  }, LONG)
})

describe('a hook that finds its session\'s directory removed by the drain', () => {
  it('makes it again and publishes there', () => {
    const path = store('publish-regone-')
    const dir = join(pendingRoots(path)[0]!, sessionDirName('S1'))
    let removed = false
    // The drain's rmdir lands between the hook's mkdir and its temp's write.
    publicationSeams.beforeTemp = () => { if (!removed) { removed = true; rmdirSync(dir) } }
    try {
      expect(publishPending(path, 'S1', JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 1, ledgerId: 'again' }))).toBe(true)
    } finally { delete publicationSeams.beforeTemp }
    expect(removed).toBe(true)
    // Beside the store, in the directory made again: not the temp directory's.
    expect(readdirSync(dir).filter((n) => parsePendingName(n) !== null)).toHaveLength(1)
    expect(readPendingLines(path).map((l) => (JSON.parse(l) as HeldEvent).ledgerId)).toEqual(['again'])
    expect(sessionsWaiting(path, ['S1'])).toBe(true)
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
          cwd: w.proj, env: { ...homeEnv(w.home!), TMPDIR: process.env['TMPDIR'], PATH: process.env['PATH'] }, stdio: [fd, 'ignore', 'ignore'],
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

  it('a line no place takes when it is moved keeps the old ledger\'s claim: nothing is lost, and it drains once a place takes it', async () => {
    const path = store('publish-legacy-blocked-')
    writeFileSync(join(path, '..', HELD_PENDING_FILE), `${JSON.stringify({ kind: 'stop-failure', sessionId: 'S1', payload: '{}', receivedAt: 9, ledgerId: 'old' })}\n`)
    // Neither place takes a pending directory: a file where each would be.
    const blocked = pendingRoots(path).filter((p) => !existsSync(p))
    expect(blocked).toHaveLength(pendingRoots(path).length)
    for (const p of blocked) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, '') }
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual([])
      expect(readPendingLines(path).map((l) => (JSON.parse(l) as HeldEvent).ledgerId)).toEqual(['old'])
      for (const p of blocked) rmSync(p, { force: true })
      await tick(db, path, landed)
      expect(landed).toEqual(['old'])
      expect(pendingLedgerExists(path)).toBe(false)
    } finally { db.close(); for (const p of blocked) rmSync(p, { force: true, recursive: true }) }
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
    writeFileSync(join(dir, '.tmp-1-999999999-beef'), text)
    linkSync(join(dir, '.tmp-1-999999999-beef'), join(dir, name))
    const db = new DatabaseSync(path)
    try {
      const landed: string[] = []
      await tick(db, path, landed)
      expect(landed).toEqual(['once'])
      expect(existsSync(dir)).toBe(false)
    } finally { db.close() }
  })
})
