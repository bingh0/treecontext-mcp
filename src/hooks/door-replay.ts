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
import { openNodeSqlite } from '../persistence/node-sqlite.js'
import {
  DOOR_EVENT_KIND, HELD_EVENTS_TABLE, landingLedgerId, insertHeldEvent, settlePendingEvents, doorEventName, addToReplayReport, type HeldEvent, type PendingSettled,
} from '../persistence/held-events.js'
import { recordHookGap } from './gap-ledger.js'
import { replayHandle, withReplay, unclosable, whyLate, type ReplayContext } from './replay-context.js'
import { handlePostToolUse } from './post-tool-use.js'
import { handleSubagentStart } from './subagent-start.js'
import { handleSubagentStop } from './subagent-stop.js'
import { promptDoor } from './user-prompt-submit.js'
import { noteBackgroundTasks } from './background-tasks.js'
import { sessionStartDoor } from './session-start.js'
import { dbg } from '../debug.js'

/** Replay one waiting event through its hook's code, the recorded moment
 *  its clock. Throws for a hook with no replay (a ledger line of a build
 *  this one does not know). */
async function dispatch(e: HeldEvent, input: Record<string, unknown>, ctx: ReplayContext): Promise<void> {
  const door = e.door!
  switch (door.hook) {
    case 'post-tool-use': await handlePostToolUse(input, door.shape === 'whole' ? 'all' : 'door', ctx.at); return
    case 'subagent-start': await handleSubagentStart(input); return
    case 'subagent-stop': await handleSubagentStop(input); return
    case 'user-prompt-submit': await promptDoor(input, ctx.at); return
    case 'stop': noteBackgroundTasks(ctx.dbPath, input, ctx.at); return
    case 'session-start': sessionStartDoor(input, door.extra, ctx.at); return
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
      const ledgerId = landingLedgerId(raw, e.ledgerId ?? '', e.receivedAt)
      if (ledgerId === null || raw.prepare(`SELECT 1 FROM ${HELD_EVENTS_TABLE} WHERE ledger_id = ?`).get(ledgerId) !== undefined) {
        raw.exec('ROLLBACK')
        return false
      }
      const ctx: ReplayContext = {
        at: e.receivedAt, dbPath: this.dbPath, handle: this.handle, store: unclosable(store), namespace: e.door.namespace,
        client: e.door.client, waitedAt: e.door.schema, gaps: [],
      }
      await withReplay(ctx, () => dispatch(e, input, ctx))
      if (yielded) throw new Error('the replay waited on the event loop inside its transaction; rolled back')
      if (e.cut) {
        let cut: Record<string, number> = {}
        try { cut = JSON.parse(e.cut) as Record<string, number> } catch { /* named generically */ }
        const fields = Object.entries(cut).filter(([k]) => k !== 'pending_over').map(([k, n]) => `${k === '*' ? 'the whole payload' : k} (${n} characters)`)
        ctx.gaps.push({
          hook: e.door.hook, sessionId: e.sessionId, ...(e.agentId ? { agentId: e.agentId } : {}), ...(e.agentType ? { agentType: e.agentType } : {}),
          at: e.receivedAt, error: `the pending ledger was past its ${cut['pending_over'] ?? 'soft'}-byte bound`,
          cause: `it waited through the upgrade cut to fit the ledger beside the store, past its ${cut['pending_over'] ?? 'soft'}-byte bound`,
          lost: `It was replayed as kept; cut were ${fields.join(', ') || 'some of its fields'}.`,
        })
      }
      // The mark: the event held, its payload cut to what names it.
      let names: Record<string, unknown> = {}
      for (const k of ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'tool_use_id']) if (typeof input[k] === 'string') names[k] = input[k]
      names = { ...names, replayed_by: e.door.hook, shape: e.door.shape }
      insertHeldEvent(raw, {
        kind: DOOR_EVENT_KIND, sessionId: e.sessionId, agentId: e.agentId ?? null, agentType: e.agentType ?? null,
        payload: JSON.stringify(names), cut: JSON.stringify({ '*': e.payload.length, replayed_at: Date.now() / 1000 }), receivedAt: e.receivedAt, ledgerId,
      })
      addToReplayReport(raw, { replayed: 1, gaps: ctx.gaps.length })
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
      throw err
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
  graceMs?: number; land: (e: HeldEvent) => boolean
}): Promise<PendingSettled> {
  const replayer = new DoorReplayer(raw, dbPath)
  try {
    const out = await settlePendingEvents(db, dbPath, { ...opts, replay: (e) => replayer.replay(e) })
    if (out.setAside > 0) { try { addToReplayReport(raw, { setAside: out.setAside }) } catch { /* counted next time */ } }
    return out
  } finally {
    await replayer.close()
  }
}
