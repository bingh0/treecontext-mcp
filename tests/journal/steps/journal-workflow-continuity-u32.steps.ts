/**
 * journal-workflow-continuity, beta.6 unit u32-upgrade-words: what the first
 * start after an upgrade tells the developer (D1864), and an older server's
 * drain beside the events that wait for this build (D1865).
 *
 * The events are recorded ones (2.1.328 workflow-1-subagent-1-call, its first
 * event, a session's start; workflow-3-subagents-2-calls whole), handed to
 * the commands install wires. The store is this build's ladder run to the
 * published 0.1.0-beta.5's schema; its server is the stand-in
 * `olderServerHolds` (tests/journal/standins.ts), whose drain is this
 * build's held to that schema. What the published server reads instead, the
 * directory of its own name, is asserted to hold nothing.
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureSandbox, openCaptureWorld, adoptCaptureStore, drainStaging, hookJson, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, storeOfAnEarlierBuild, olderServerHolds, BETA5_SCHEMA, type OlderServer } from '../standins.js'
import { readPendingLines, heldEventOfLine, DOOR_EVENT_KIND } from '../../../src/persistence/held-events.js'
import { type Fx8World, journalDigest, open } from './journal-workflow-continuity-fx8.steps.js'

export interface U32World extends Fx8World {
  /** What the start hook showed the developer (its `systemMessage`). */
  u32Shown?: string
  u32Server?: OlderServer
  /** What waited beside the store when the older server ended, in the order
   *  it is read: each door event's ledger id and moment. */
  u32Waited?: Array<{ ledger_id: string; received_at: number }>
  /** What the older server left in the store of the events that wait. */
  u32TakenByOlder?: { replayed: number; subagentRows: number; earlierName: boolean }
}

const START = { version: '2.1.328', file: 'workflow-1-subagent-1-call.ndjson' }
const WORKFLOW = { version: '2.1.328', file: 'workflow-3-subagents-2-calls.ndjson' }

const read = <T>(w: CaptureWorld, sql: string): T[] => {
  const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return raw.prepare(sql).all() as T[] } finally { raw.close() }
}

export function u32Definer(reg: Registry<U32World>): void {
  reg.define(/^a store at the schema of 0\.1\.0-beta\.5, (held by no server|once held by a server that has quit|still held by its 0\.1\.0-beta\.5 server), and this build's hooks installed over it$/, async (w: U32World, held: string) => {
    openCaptureSandbox(w)
    await storeOfAnEarlierBuild(w.dbPath!)
    if (held === 'held by no server') return
    const server = await olderServerHolds(w)
    if (held.startsWith('once held')) await server.quit()
  })

  reg.define(/^the first session after the upgrade starts, its start hook running before this build's server opens the store$/, (w: U32World) => {
    const events = recordedSession(START.version, START.file)
    const line = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const shown = replayRecordedSession(w, events, { lines: (l) => l === line }).flatMap((r) => r.stdout).map((o) => hookJson(o)?.['systemMessage']).filter((m) => typeof m === 'string')
    expect(shown, 'the start hook showed one message').toHaveLength(1)
    w.u32Shown = shown[0] as string
    // It met the store as the earlier build left it: hooks never migrate.
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: BETA5_SCHEMA }) } finally { raw.close() }
  })

  reg.define(/^the words the start hook shows the developer say nothing of waiting events, of an older treecontext or of restarting sessions$/, (w: U32World) => {
    // The start's own sign, whole, and nothing after it.
    expect(w.u32Shown).toBe(`treecontext: this session journals into store "${basename(dirname(w.dbPath!))}" (${w.dbPath}).`)
  })

  reg.define(/^the words the start hook shows the developer say that an older treecontext serves the store and ask the developer to restart every session$/, (w: U32World) => {
    const lines = w.u32Shown!.split('\n').filter((l) => /older treecontext/.test(l))
    expect(lines, `the start showed: ${w.u32Shown}`).toHaveLength(1)
    expect(lines[0]).toMatch(/^treecontext: this store is still at schema 54, served by an older treecontext; .*Restart every session on this version /)
  })

  reg.define(/^a store at the schema of 0\.1\.0-beta\.5, still held by its server whose drain goes on running, and this build's hooks installed over it by treecontext install --force$/, async (w: U32World) => {
    // The baseline: the same session at this build's schema from the start.
    const events = recordedSession(WORKFLOW.version, WORKFLOW.file)
    const b: CaptureWorld = { defer: (f) => w.defer(f) }
    await openCaptureWorld(b)
    replayRecordedSession(b, events)
    await drainStaging(b)
    const want = journalDigest(b, events)
    expect(want.gaps, 'the baseline holds no gap').toEqual([])
    expect(want.lanes.length, 'the session holds its main agent and 3 subagents').toBe(4)
    openCaptureSandbox(w)
    await storeOfAnEarlierBuild(w.dbPath!)
    w.u32Server = await olderServerHolds(w)
    w.fxRec = open(WORKFLOW.version, WORKFLOW.file)
    w.fxUpgrade = { want, waiting: 0, next: '', drainStart: 0 }
  })

  reg.define(/^that session's hook events arrive while the older server's drain runs, and then this build's server opens the store, migrates it and drains it$/, async (w: U32World) => {
    // The older server's drain runs between the events, eight times over the recording and once after it.
    const n = w.fxRec!.events.length
    const step = Math.ceil(n / 8)
    for (let from = 0; from < n; from += step) {
      replayRecordedSession(w, w.fxRec!.events, { lines: (l) => l >= from && l < from + step })
      await w.u32Server!.drain(2)
    }
    w.u32Waited = readPendingLines(w.dbPath!).map((l) => heldEventOfLine(l)).filter((e) => e.kind === DOOR_EVENT_KIND).map((e) => ({ ledger_id: e.ledgerId!, received_at: e.receivedAt }))
    w.u32TakenByOlder = {
      replayed: read(w, `SELECT 1 FROM held_events WHERE kind = '${DOOR_EVENT_KIND}'`).length,
      subagentRows: read(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL").length + read(w, 'SELECT 1 FROM staging WHERE agent_id IS NOT NULL').length,
      earlierName: existsSync(join(dirname(w.dbPath!), 'held-events-pending.d')),
    }
    await w.u32Server!.quit()
    w.fxUpgrade!.drainStart = Date.now() / 1000
    await adoptCaptureStore(w)
    for (let i = 0; i < 5; i++) await drainStaging(w)
    expect(readPendingLines(w.dbPath!), 'nothing waits any longer').toEqual([])
  })

  reg.define(/^every event that waited was still waiting beside the store when the older server ended, and was replayed once, in the order it arrived$/, (w: U32World) => {
    const waited = w.u32Waited!
    // The recording's door events: its 3 subagents' (a start, 2 calls and their batches, a stop, each), the launch, the result, the stops, the start.
    expect(waited.length, 'the events that waited').toBeGreaterThan(20)
    expect(w.u32TakenByOlder, 'what the older server took in, and whether anything stood under the name the published one reads').toEqual({ replayed: 0, subagentRows: 0, earlierName: false })
    const replayed = read<{ ledger_id: string; received_at: number }>(w, `SELECT ledger_id, received_at FROM held_events WHERE kind = '${DOOR_EVENT_KIND}' ORDER BY id`)
    expect(replayed.map((r) => ({ ...r }))).toEqual(waited)
    const at = waited.map((e) => e.received_at)
    expect(at, 'in the order it arrived').toEqual([...at].sort((a, b) => a - b))
  })
}
