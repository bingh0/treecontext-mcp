/**
 * What waits for this build stays for this build (D706, D1865;
 * persistence/pending-events.ts, held-events.ts, held-marks.ts): beside an
 * older server that still drains the store, beside what an earlier build
 * left under its own names, and where a later build's hooks kept an event
 * and this build was put back.
 *
 * The events are recorded ones, replayed through the commands install
 * wires. The older server is the stand-in `olderServerHolds`: this build's
 * drain held to schema 54, so it shows the rule each event carries (the
 * schema it waits for). The published 0.1.0-beta.5 has no such rule; what
 * keeps its drain from the events is that nothing stands under the names it
 * reads, asserted here by name, and run by hand against the published
 * package (docs/build/beta.6/u32-upgrade-words.md).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, hookJson, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, storeOfAnEarlierBuild, olderServerHolds } from './journal/standins.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { SCHEMA_HEAD } from '../src/persistence/schema-head.js'
import {
  DOOR_EVENT_KIND, STOP_FAILURE_KIND, HELD_PENDING_DIR, OUTAGE_SESSIONS_DIR, WAITING_TOLD_DIR, readPendingLines, heldEventOfLine, heldForLaterBuild, pendHeldEvent, pendingBytes,
  anyWaiting, pendingLedgerExists, settlePendingHeldEvents, sessionsWaiting, sessionOutageOf, markSessionOutage, tellOnce, type HeldEvent,
} from '../src/persistence/held-events.js'
import { heldNames, parsePendingName, sessionDirExists, sessionDirName } from '../src/persistence/pending-events.js'
import { mergeStores } from '../src/tools/store-merge.js'
import { storesDirIn } from './helpers/store-fixtures.js'
import { spawnCli } from './helpers/cli-spawn.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const ONE = ['2.1.328', 'workflow-1-subagent-1-call.ndjson'] as const
const AGENT = 'a315a5c8875ab623c'
/** The names 0.1.0-beta.5 keeps the events, the outage's marks and the told
 *  marks under, spelled here apart from the source. */
const BETA5_NAMES = ['held-events-pending.d', 'held-events-outage', 'held-events-told']

const pending = (w: CaptureWorld): HeldEvent[] => readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l))
const beside = (w: CaptureWorld, name: string): string => join(dirname(w.dbPath!), name)
const q = <T>(w: CaptureWorld, sql: string, ...args: unknown[]): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return (db.prepare(sql).all(...(args as never[])) as T[]).map((r) => ({ ...r })) } finally { db.close() }
}
const replayedIds = (w: CaptureWorld): string[] => q<{ ledger_id: string }>(w, `SELECT ledger_id FROM held_events WHERE kind = '${DOOR_EVENT_KIND}' ORDER BY id`).map((r) => r.ledger_id)
const gaps = (w: CaptureWorld): string[] => q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.source') = 'capture-gap'").map((r) => decodeContent(r.content))
const summaries = (w: CaptureWorld, agent: string): string[] =>
  q<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'subagent-summary' AND json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY rowid", agent).map((r) => decodeContent(r.content))

async function ticks(w: CaptureWorld, n: number, schemaCeiling?: number): Promise<void> {
  const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0, ...(schemaCeiling !== undefined ? { schemaCeiling } : {}) })
  for (let i = 0; i < n; i++) await loop.ingestBatch()
}

/** A store of the published 0.1.0-beta.5's schema in a sandbox. */
async function earlierWorld(): Promise<CaptureWorld> {
  const w = world()
  openCaptureSandbox(w)
  await storeOfAnEarlierBuild(w.dbPath!)
  return w
}

/** What waits beside `w`'s store moved under the names 0.1.0-beta.5 keeps
 *  it under, each event as that build wrote it (no schema it waits for). */
function asBeta5Left(w: CaptureWorld): void {
  const [events, outage, told] = BETA5_NAMES as [string, string, string]
  for (const [name, earlier] of [[HELD_PENDING_DIR, events], [OUTAGE_SESSIONS_DIR, outage], [WAITING_TOLD_DIR, told]] as const) if (existsSync(beside(w, name))) renameSync(beside(w, name), beside(w, earlier))
  for (const s of readdirSync(beside(w, events))) {
    for (const f of readdirSync(join(beside(w, events), s))) {
      const path = join(beside(w, events), s, f)
      const { needs, ...e } = JSON.parse(readFileSync(path, 'utf8')) as HeldEvent
      expect(needs).toBe(SCHEMA_HEAD)
      writeFileSync(path, JSON.stringify(e))
    }
  }
}

/** A prompt event kept beside the store in-process, for the schema `needs`
 *  (this build's own unless given). */
const LATER = SCHEMA_HEAD + 1
const input = (session: string, prompt: string): Record<string, unknown> => ({ hook_event_name: 'UserPromptSubmit', session_id: session, prompt })
const keep = (w: CaptureWorld, session: string, prompt: string, needs?: number): void => {
  const at = Date.now() / 1000
  expect(pendHeldEvent(w.dbPath!, {
    kind: DOOR_EVENT_KIND, sessionId: session, payload: JSON.stringify({ ...input(session, prompt), cwd: w.proj }), cut: null, receivedAt: at, ledgerId: `${session}:${prompt}`,
    door: { hook: 'user-prompt-submit', shape: 'whole', namespace: null, client: 'claude-code', schema: null }, ...(needs !== undefined ? { needs } : {}),
  })).toBe('whole')
}

describe('beside an older server that still drains the store (D706, D1865)', () => {
  it('its drain takes in no event that waits, spends no attempt and sets none aside; this build\'s drain then replays all, in order', async () => {
    const w = await earlierWorld()
    const server = await olderServerHolds(w)
    const events = recordedSession(ONE[0], ONE[1])
    let before: string[] = []
    for (let from = 0; from < events.length; from += 6) {
      replayRecordedSession(w, events, { lines: (l) => l >= from && l < from + 6 })
      const waiting = readPendingLines(w.dbPath!)
      expect(waiting.slice(0, before.length), 'what waited, unchanged and first').toEqual(before)
      await server.drain(2)
      expect(readPendingLines(w.dbPath!), 'the older drain left every line as it was').toEqual(waiting)
      before = waiting
    }
    const waited = pending(w)
    expect(waited.filter((e) => e.agentId === AGENT).length).toBeGreaterThanOrEqual(4)
    expect(waited.map((e) => [e.needs, e.attempts])).toEqual(waited.map(() => [SCHEMA_HEAD, undefined]))
    expect([replayedIds(w), summaries(w, AGENT), gaps(w)]).toEqual([[], [], []])
    // Nothing stands where the published server's drain looks.
    expect(BETA5_NAMES.filter((n) => existsSync(beside(w, n)))).toEqual([])
    await server.quit()
    await adoptCaptureStore(w)
    await ticks(w, 6)
    expect(pending(w)).toEqual([])
    expect(replayedIds(w)).toEqual(waited.filter((e) => e.kind === DOOR_EVENT_KIND).map((e) => e.ledgerId))
    expect([summaries(w, AGENT).length, gaps(w)]).toEqual([1, []])
  }, 300_000)

  // 2.1.335 sentback-leg-across-clear: a reviewer's closing sentence at its
  // first stop, a /clear while it runs a pause, its report handed back, its
  // second stop. The published server replayed the first stop during the
  // pause, by its own rule, and the summary stayed the closing sentence.
  it('a briefed subagent sent back for its report across a /clear, the older drain running in its pause: its summary is its report', async () => {
    const w = await earlierWorld()
    const server = await olderServerHolds(w)
    const events = recordedSession('2.1.335', 'sentback-leg-across-clear.ndjson')
    const reviewer = String(events.find((e) => e['hook_event_name'] === 'SubagentStart' && e['agent_type'] === 'reviewer')!['agent_id'])
    // The brief the recording's main agent makes, by the server it ran.
    const brief = events.find((e) => e['hook_event_name'] === 'PreToolUse' && String(e['tool_name']).endsWith('__treecontext_insert'))!['tool_input'] as { text?: string; content?: string; metadata: Record<string, unknown> }
    expect(brief.metadata).toMatchObject({ kind: 'brief', brief_for: 'reviewer', run: 'login-rework', key: 'review' })
    await (await server.journal()).writeBrief('Review the login change', { run: 'login-rework', key: 'review', role: 'reviewer', by: 'main', checkpointer: 'reviewer' })
    const clear = events.findIndex((e) => e['hook_event_name'] === 'SessionEnd' && e['reason'] === 'clear')
    replayRecordedSession(w, events, { lines: (l) => l < clear })
    await server.drain(4)
    replayRecordedSession(w, events, { lines: (l) => l >= clear })
    await server.drain(4)
    expect(summaries(w, reviewer)).toEqual([])
    await server.quit()
    await adoptCaptureStore(w)
    await ticks(w, 8)
    expect(pending(w)).toEqual([])
    expect(summaries(w, reviewer)).toEqual(['REPORT-TEXT: login looks fine.'])
    // Its start waited, so the brief was not handed to it: said, once (D706).
    expect(gaps(w)).toEqual([expect.stringMatching(/^\[capture gap\] The subagent-start event of the reviewer subagent .* the store was at schema 54 .* Its role had a brief in effect, which was not handed to it\.$/)])
  }, 300_000)
})

describe('what an earlier build left waiting under its own names (D1865)', () => {
  it('is read by every reader, waited behind in order, and replayed by this build\'s drain ahead of what came after it', async () => {
    const w = await earlierWorld()
    const events = recordedSession(ONE[0], ONE[1])
    const session = String(events[0]!['session_id'])
    const half = Math.floor(events.length / 2)
    replayRecordedSession(w, events, { lines: (l) => l < half })
    markSessionOutage(w.dbPath!, session, 'database is locked', 1_700_000_000_000)
    // The line at the session's start was told under beta.5 as well.
    tellOnce(w.dbPath!, session)
    const first = pending(w).map((e) => e.ledgerId)
    expect(first.length).toBeGreaterThan(1)
    const bytes = pendingBytes(w.dbPath!)
    asBeta5Left(w)
    // Each reader finds it there: the lines, the check a drain makes, the
    // session's wait, its outage's mark, and the bound (which reads names).
    expect(pending(w).map((e) => e.ledgerId)).toEqual(first)
    expect([pendingLedgerExists(w.dbPath!), sessionDirExists(w.dbPath!, [session]), sessionsWaiting(w.dbPath!, [session]), pendingBytes(w.dbPath!)]).toEqual([true, true, true, bytes])
    expect(sessionOutageOf(w.dbPath!, [session])).toEqual({ id: '1700000000000', refusal: 'database is locked' })
    // Its session goes on: what arrives now waits behind it, under this
    // build's name, numbered after it.
    replayRecordedSession(w, events, { lines: (l) => l >= half })
    const seqs = (name: string): number[] => readdirSync(join(beside(w, name), sessionDirName(session))).map((f) => parsePendingName(f)!.seq).sort((a, b) => a - b)
    expect(Math.min(...seqs(HELD_PENDING_DIR))).toBe(Math.max(...seqs(BETA5_NAMES[0]!)) + 1)
    const all = pending(w)
    expect(all.map((e) => e.ledgerId).slice(0, first.length)).toEqual(first)
    expect(all.length).toBeGreaterThan(first.length)
    // Doctor counts both; a merge refuses for both.
    const door = all.filter((e) => e.kind === DOOR_EVENT_KIND)
    const doctor = spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }).out
    const counted = [...doctor.matchAll(/(\d+) events? that arrived while the store (?:waited for its upgrade|could not be written)/g)].reduce((n, m) => n + Number(m[1]), 0)
    expect(counted, doctor).toBe(door.length)
    await adoptCaptureStore(w)
    await ticks(w, 6)
    expect(pending(w)).toEqual([])
    expect(replayedIds(w)).toEqual(door.map((e) => e.ledgerId))
    expect([summaries(w, AGENT).length, gaps(w)]).toEqual([1, []])
    // The window ended: nothing of it is left under any name.
    expect(readdirSync(dirname(w.dbPath!)).filter((f) => f.startsWith('held-events-'))).toEqual([])
  }, 300_000)

  it('a temp of a hook that died, whole or cut short, and an outage\'s mark with no event: each is taken in or let go, while another session still waits', async () => {
    const w = world()
    await openCaptureWorld(w)
    const dbPath = w.dbPath!
    const [events, outage] = BETA5_NAMES as [string, string, string]
    // The mark alone, before anything else stands beside the store.
    for (const s of ['s-marked', 's-whole']) markSessionOutage(dbPath, s, 'database is locked', 1_700_000_000_000)
    renameSync(beside(w, OUTAGE_SESSIONS_DIR), beside(w, outage))
    expect([anyWaiting(dbPath), sessionsWaiting(dbPath, ['s-marked'])]).toEqual([true, true])
    for (const s of ['s-whole', 's-cut']) for (const prompt of ['first', 'second']) keep(w, s, prompt)
    asBeta5Left(w)
    // Each session's first event back to the name it was written under,
    // three minutes old; the second's cut short.
    for (const s of ['s-whole', 's-cut']) {
      const dir = join(beside(w, events), sessionDirName(s))
      const name = readdirSync(dir).sort()[0]!
      const temp = join(dir, `.tmp-${parsePendingName(name)!.seq}-1-ab`)
      renameSync(join(dir, name), temp)
      if (s === 's-cut') writeFileSync(temp, readFileSync(temp, 'utf8').slice(0, -20))
      const then = Date.now() / 1000 - 180
      utimesSync(temp, then, then)
    }
    // What keeps the window open, so that no mark goes with its directory.
    keep(w, 's-later', 'for a later build', LATER)
    await ticks(w, 4)
    expect(pending(w).map((e) => e.ledgerId)).toEqual(['s-later:for a later build'])
    expect(replayedIds(w).sort()).toEqual(['s-cut:second', 's-whole:first', 's-whole:second'])
    expect(gaps(w)).toHaveLength(1)
    // s-whole's mark went with its last event, s-marked's in the sweep.
    expect(readdirSync(beside(w, outage))).toEqual([])
  }, 120_000)

  it('its three names are the ones 0.1.0-beta.5 keeps them under', () => {
    expect([HELD_PENDING_DIR, OUTAGE_SESSIONS_DIR, WAITING_TOLD_DIR].map((n) => heldNames(n))).toEqual([
      ['held-events-kept.d', 'held-events-pending.d'], ['held-events-kept-outage', 'held-events-outage'], ['held-events-kept-told', 'held-events-told'],
    ])
  })
})

describe('an event a later build\'s hooks kept, with this build put back over it (D1865)', () => {
  const rowsOf = (w: CaptureWorld, session: string): string[] => q<{ content: string }>(w, 'SELECT content FROM nodes WHERE session_key = ? ORDER BY rowid', session).map((r) => decodeContent(r.content))

  it('this build\'s drain leaves it and its session\'s later events, untried, and lets every other session in; the later build\'s drain replays them in order', async () => {
    const w = world()
    await openCaptureWorld(w)
    keep(w, 's-later', 'before it')
    keep(w, 's-later', 'the later build kept this', LATER)
    keep(w, 's-later', 'after it')
    keep(w, 's-other', 'another session')
    const lines = readPendingLines(w.dbPath!)
    const stuck = heldForLaterBuild(null, lines.map((l) => heldEventOfLine(l)))
    expect([stuck.schema, stuck.events.map((e) => e.ledgerId)]).toEqual([LATER, ['s-later:the later build kept this', 's-later:after it']])
    await ticks(w, 7)
    expect(replayedIds(w).sort()).toEqual(['s-later:before it', 's-other:another session'])
    const left = pending(w)
    expect(left.map((e) => [e.ledgerId, e.attempts])).toEqual([['s-later:the later build kept this', undefined], ['s-later:after it', undefined]])
    expect(gaps(w)).toEqual([])
    // The later build's own drain.
    await ticks(w, 3, LATER)
    expect(pending(w)).toEqual([])
    expect(rowsOf(w, 's-later')).toEqual(['before it', 'the later build kept this', 'after it'])
  }, 120_000)

  it('a failure or a session\'s end a later build kept is left by the drain that only holds events', async () => {
    const w = world()
    await openCaptureWorld(w)
    const held = (id: string, needs?: number): HeldEvent => ({ kind: STOP_FAILURE_KIND, sessionId: id, payload: '{}', receivedAt: 1, ledgerId: id, ...(needs !== undefined ? { needs } : {}) })
    pendHeldEvent(w.dbPath!, held('own'))
    pendHeldEvent(w.dbPath!, held('later', LATER))
    expect(settlePendingHeldEvents(w.store!.store.database, w.dbPath!)).toBe(1)
    expect(pending(w).map((e) => e.ledgerId)).toEqual(['later'])
  })

  it('does not wait silently: a session\'s start says it once, doctor warns with what lets it in, and a merge refuses', async () => {
    const w = world()
    await openCaptureWorld(w)
    keep(w, 's-later', 'one', LATER)
    keep(w, 's-later', 'two', LATER)
    const events = recordedSession(ONE[0], ONE[1])
    const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const shown = (): string => String(hookJson(replayRecordedSession(w, events, { lines: (l) => l === start })[0]!.stdout[0]!)?.['systemMessage'])
    const line = `treecontext: 2 events kept beside this store wait for a later treecontext than this one (for store schema ${LATER}; this one writes ${SCHEMA_HEAD}), and are not in searches. Install that version again to let them in; treecontext doctor counts them.`
    expect(shown().split('\n')).toContain(line)
    expect(shown().split('\n')).toHaveLength(1)
    const doctor = spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }).out
    expect(doctor).toMatch(new RegExp(`\\[warn\\]\\s+Held events: .*: 2 events wait beside it for a later treecontext than this one \\(for store schema ${LATER}; this one writes ${SCHEMA_HEAD}\\)`))
    expect(doctor).toContain('npm install -g treecontext-mcp@beta')
    const storesDir = storesDirIn(w.home!)
    const d: CaptureWorld = world()
    d.home = w.home!; d.dbPath = join(storesDir, 'merge-dst', 'treecontext.db')
    mkdirSync(dirname(d.dbPath), { recursive: true })
    await adoptCaptureStore(d)
    await d.store!.close()
    const r = await mergeStores({ src: basename(dirname(w.dbPath!)), dst: 'merge-dst', storesDir, backup: false, yes: true, repoint: false, log: () => {} })
    expect(r).toMatchObject({ status: 'refused' })
    expect((r as { message: string }).message).toContain(`2 event(s) wait beside it for a later treecontext than this one (for store schema ${LATER})`)
  }, 120_000)
})
