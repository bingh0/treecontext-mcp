/**
 * This build's drain replays the events that waited through the upgrade
 * (hooks/door-wait.ts), once the store is at its schema: each through the
 * same hook code that would have acted on it at receipt, at the moment its
 * hook recorded, exactly once.
 *
 * Exactly once, as a failure event is landed (FlatStore.landHeldEvent): the
 * replay of one event and its mark (a `door-event` row in held_events under
 * the ledger id made when the event was received) are ONE transaction on
 * the drain's connection, every connection the hook code opens being that
 * one (replay-context.ts). A crash before the commit leaves neither, and
 * the line is read again; a crash after it leaves the mark, and the line,
 * read again, is skipped. The replayed code awaits nothing that is not
 * already settled: a replay that yields to the event loop (another caller
 * could then write inside its transaction) is rolled back and counted as a
 * failed attempt.
 *
 * What the moment of an event decided and the replay cannot do (hand a
 * subagent its brief at its start, send a stopped subagent back, add a line
 * beside a tool result) is not attempted: the hook code records a gap
 * record naming what and why, as it does for a store that refuses a write.
 * An event cut to fit the pending ledger's bound is replayed as kept, with
 * a gap record naming each cut field and its full length.
 */
import type { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../flat-store.js'
import { openNodeSqlite, markAfterBegin, checkWriteSchema } from '../persistence/node-sqlite.js'
import { SchemaVersionError } from '../errors/index.js'
import {
  DOOR_EVENT_KIND, HELD_EVENTS_TABLE, landingLedgerId, insertHeldEvent, settlePendingEvents, doorEventName, addToReplayReport, countCutEvent, settleCutGaps, type HeldEvent, type PendingSettled,
} from '../persistence/held-events.js'
import { recordHookGap } from './gap-ledger.js'
import { replayHandle, withReplay, unclosable, whyLate, type ReplayContext } from './replay-context.js'
import { handlePostToolUse } from './post-tool-use.js'
import { handleSubagentStart } from './subagent-start.js'
import { handleSubagentStop } from './subagent-stop.js'
import { stagePrompt } from './user-prompt-submit.js'
import { promptDoor } from './user-prompt-door.js'
import { readTaskNotificationOf } from '../workflow-runs.js'
import { stageStopText } from './stop.js'
import { stageCompactionSummary } from './post-compact.js'
import { noteOutage } from '../persistence/outage.js'
import { noteBackgroundTasks } from './background-tasks.js'
import { sessionStartDoor, sessionStartWhole } from './session-start.js'
import { dbg } from '../debug.js'
import { forkPreStepAtReplay } from './fork-event.js'
import { carryAfterReplay } from '../persistence/session-registry.js'

/** Replay one waiting event through its hook's code, the recorded moment
 *  its clock. Throws for a hook with no replay (a ledger line of a build
 *  this one does not know). */
async function dispatch(e: HeldEvent, input: Record<string, unknown>, ctx: ReplayContext): Promise<void> {
  const door = e.door!
  switch (door.hook) {
    case 'post-tool-use': await handlePostToolUse(input, door.shape === 'whole' ? 'all' : 'door', ctx.at); return
    case 'subagent-start': await handleSubagentStart(input); return
    case 'subagent-stop': await handleSubagentStop(input); return
    case 'user-prompt-submit':
      // An outage's prompt waited whole (D564): its row is staged now, at its moment.
      if (door.shape === 'whole') stagePrompt(input, ctx.at, readTaskNotificationOf)
      await promptDoor(input, ctx.at)
      return
    case 'stop':
      if (door.shape === 'whole') stageStopText(input, ctx.at, door.extra)
      noteBackgroundTasks(ctx.dbPath, input, ctx.at)
      return
    // D1640: a compaction's end waits whole; its summary is staged now, at its moment.
    case 'post-compact': stageCompactionSummary(input, ctx.at); return
    // A start an outage held waited whole (the owner's ruling of 2026-11-21).
    case 'session-start': if (door.shape === 'whole') sessionStartWhole(input, door.extra, ctx.at); else sessionStartDoor(input, door.extra, ctx.at); return
    default: throw new Error(`no replay is known for an event of the ${door.hook} hook`)
  }
}

/** The replayer of one store for one drain tick: the journals it writes
 *  through, one per namespace, opened before any transaction over the
 *  drain's own connection, closed by `close`. */
export class DoorReplayer {
  private readonly stores = new Map<string, FlatStore>()
  private readonly handle: DatabaseSync

  constructor(private readonly raw: DatabaseSync, private readonly dbPath: string) {
    this.handle = replayHandle(raw)
  }

  private async storeFor(namespace: string | null): Promise<FlatStore> {
    const key = namespace ?? ''
    const cached = this.stores.get(key)
    if (cached) return cached
    const store = await FlatStore.open({
      database: openNodeSqlite(this.handle), ownsDatabase: false, migrate: false, retentionInterval: Number.MAX_SAFE_INTEGER,
      ...(namespace ? { namespace } : {}),
    })
    this.stores.set(key, store)
    return store
  }

  /** Replay one door event; false when it was replayed before. */
  async replay(e: HeldEvent): Promise<boolean> {
    if (e.kind !== DOOR_EVENT_KIND || !e.door) throw new Error('not a door event')
    const input = JSON.parse(e.payload) as Record<string, unknown>
    const store = await this.storeFor(e.door.namespace)
    const raw = this.raw
    raw.exec('BEGIN IMMEDIATE')
    let yielded = false
    const tripwire = setImmediate(() => { yielded = true })
    try {
      // D928: the replay's writes are savepoints inside this transaction,
      // so the store's schema is checked here, under the write lock.
      checkWriteSchema(raw)
      const ledgerId = landingLedgerId(raw, e.ledgerId ?? '', e.receivedAt)
      if (ledgerId === null || raw.prepare(`SELECT 1 FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ?`).get(ledgerId) !== undefined) {
        raw.exec('ROLLBACK')
        return false
      }
      const ctx: ReplayContext = {
        at: e.receivedAt, dbPath: this.dbPath, handle: this.handle, store: unclosable(store), namespace: e.door.namespace,
        client: e.door.client, waitedAt: e.door.schema, outage: e.door.outage ?? null, gaps: [],
        ...(e.door.extra ? { extra: e.door.extra } : {}),
      }
      // D904, Argon 7: the fork link this event shows, on this connection,
      // in this transaction, inside the replay (a Codex event passed over).
      await withReplay(ctx, async () => {
        forkPreStepAtReplay(raw as never, this.dbPath, input, e.receivedAt)
        await dispatch(e, input, ctx)
      })
      if (yielded) throw new Error('the replay waited on the event loop inside its transaction; rolled back')
      // D988: a /clear linked while this event waited applies to what its
      // replay wrote as it would have at the event's moment, before the link.
      // R-5: a replay of the session's own start also marks it (its own
      // row was not there when the link was written).
      const ownStart = input['hook_event_name'] === 'SessionStart' && !input['agent_id'] && input['session_id'] === e.sessionId
      carryAfterReplay(raw as never, e.sessionId, e.receivedAt, { ownStart })
      // D912: a write of the event the hook's code met failing is the
      // event's: rolled back whole, an attempt spent.
      if (ctx.failed !== undefined) throw new Error(ctx.failed)
      if (e.cut) {
        // Counted for the session's one gap row, written when its window
        // ends (cutGapOfSession); the marks are on the rows themselves.
        let cut: Record<string, number> = {}
        try { cut = JSON.parse(e.cut) as Record<string, number> } catch { /* counted as the whole payload */ }
        const fields = Object.keys(cut).filter((k) => k !== 'pending_over')
        countCutEvent(raw, e.sessionId, fields.length > 0 ? fields : ['*'], e.receivedAt)
      }
      // The mark: the event held, its payload cut to what names it.
      let names: Record<string, unknown> = {}
      for (const k of ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'tool_use_id']) if (typeof input[k] === 'string') names[k] = input[k]
      names = { ...names, replayed_by: e.door.hook, shape: e.door.shape }
      insertHeldEvent(raw, {
        kind: DOOR_EVENT_KIND, sessionId: e.sessionId, agentId: e.agentId ?? null, agentType: e.agentType ?? null,
        payload: JSON.stringify(names), cut: JSON.stringify({ '*': e.payload.length, replayed_at: Date.now() / 1000 }), receivedAt: e.receivedAt, ledgerId,
      })
      // An event that waited out an outage (D564) is the outage's to count,
      // with its moment, for the line beside a run's result; the upgrade's
      // window has its own report, told once at a session's start. An event
      // the outage held while the store was below this build's schema (the
      // upgrade's ladder holding its lock) waited during the upgrade too,
      // and the upgrade's one line counts it, whichever path held it (the
      // owner's ruling of 2026-11-20); an outage of a store already at this
      // build's schema is no upgrade's. Known and accepted: an event met
      // after the ladder set the new schema but while the open still holds
      // the write lock (its VACUUM, migrations.ts) reads the store at this
      // build's schema, so it is counted as an outage's, beside the run's
      // result, and not in the upgrade's line. The store keeps no moment of
      // its migration to tell the two apart by.
      if (e.door.outage) noteOutage(raw, e.sessionId, e.door.outageId, { from: e.receivedAt, to: e.receivedAt, held: 1 })
      if (!e.door.outage || e.door.schema !== null) addToReplayReport(raw, { replayed: 1, gaps: ctx.gaps.length })
      // Its gap records, each once by an id made from the ledger id, before
      // the commit: a crash between leaves them to be written again, and the
      // drain writes a gap row once per id.
      const late = whyLate(ctx)
      ctx.gaps.forEach((g, i) => {
        const cause = g.cause ?? (g.error === late ? late : undefined)
        recordHookGap(this.dbPath, { ...g, ...(cause !== undefined ? { cause } : {}), id: `door-${ledgerId}-${i}` })
      })
      raw.exec('COMMIT')
      dbg('ingest', 'a waiting event replayed', { hook: e.door.hook, event: doorEventName(e), gaps: ctx.gaps.length })
      return true
    } catch (err) {
      if (raw.isTransaction) { try { raw.exec('ROLLBACK') } catch { /* rolled back */ } }
      // Met after the BEGIN above took the write lock: the replay's own.
      throw markAfterBegin(err)
    } finally {
      clearImmediate(tripwire)
    }
  }

  async close(): Promise<void> {
    for (const s of this.stores.values()) { try { await s.close() } catch { /* the drain's connection stays open */ } }
    this.stores.clear()
  }
}

/** The drain's step: every pending line, held events landed and door events
 *  replayed, in order (persistence/held-events.ts settlePendingEvents). */
export async function settleWaitingEvents(raw: DatabaseSync, db: Parameters<typeof settlePendingEvents>[0], dbPath: string, opts: {
  graceMs?: number; schema?: number; land: (e: HeldEvent) => boolean | Promise<boolean>; stopping?: () => boolean
}): Promise<PendingSettled> {
  const replayer = new DoorReplayer(raw, dbPath)
  try {
    const out = await settlePendingEvents(db, dbPath, {
      ...opts, replay: (e) => replayer.replay(e),
      onSessionsDone: (sessions) => { settleCutGaps(raw, dbPath, sessions) },
    })
    if (out.setAside > 0) {
      try { addToReplayReport(raw, { setAside: out.setAside }) } catch (err) {
        if (err instanceof SchemaVersionError) throw err
        /* counted next time */
      }
    }
    return out
  } finally {
    await replayer.close()
  }
}
