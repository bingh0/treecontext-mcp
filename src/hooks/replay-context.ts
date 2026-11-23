/**
 * A hook's own code run again by this build's drain, for an event that
 * waited through an upgrade (hooks/door-wait.ts, hooks/door-replay.ts).
 *
 * While a store is below the schema this build's door writes at, an older
 * build's server may still serve it (D265: hooks never migrate, and an
 * older server steps aside only once the store HAS been migrated). The
 * hooks of this build then keep every event their door would act on
 * whole, beside the store, and this build's drain replays each one, in
 * the order the hooks received them, through the same hook code, once the
 * store is at its schema. This module is what that code reads to know it
 * is being replayed, and from where:
 *
 *  - the event's moment is the one the hook recorded at receipt, never
 *    the drain's (`eventNowSec`);
 *  - every store connection the hook code opens (openHookDb, hookStoreOn)
 *    is the drain's own connection, inside the one transaction that also
 *    marks the event replayed, so the replay of one event lands whole or
 *    not at all (`replayHandle`: its close is a no-op, and a hook's own
 *    BEGIN IMMEDIATE / COMMIT become a savepoint inside it);
 *  - the store path, the namespace and the client are the ones recorded at
 *    receipt, never read again from the server's process (its cwd, its
 *    parent pid, its argv);
 *  - a gap record is collected, not appended: the replay writes them with
 *    ids made from the event's ledger id, so a replay run again after a
 *    crash writes each once;
 *  - nothing is ever printed: the moment for handing a subagent context,
 *    sending it back or adding a line beside a tool result has passed, and
 *    the hook code records that as a gap instead (`replayGap`).
 */
import type { DatabaseSync } from 'node:sqlite'
import type { FlatStore } from '../flat-store.js'
import type { HookGap } from './gap-ledger.js'

export interface ReplayContext {
  /** The moment the hook received the event, unix seconds. */
  at: number
  /** The store the event was received for. */
  dbPath: string
  /** The drain's connection, as the hook code sees it (replayHandle). */
  handle: DatabaseSync
  /** The journal over that same connection, for the event's namespace. */
  store: FlatStore
  /** The namespace the hook resolved at receipt (null: unresolved). */
  namespace: string | null
  /** The client the hook's command named at receipt. */
  client: string | null
  /** The store's schema when the event waited, for the gap's words. */
  waitedAt: number | null
  /** The store's refusal when the event waited because the store could not
   *  be written (D564), or null. */
  outage?: string | null
  /** Gap records the replayed code made, written by the replay. */
  gaps: HookGap[]
  /** What the live hook recorded beside the held event (its door `extra`):
   *  for a start, the registration that landed before the outage. */
  extra?: Record<string, unknown>
  /** The first failure the replayed code met and would have recorded as a
   *  gap (recordHookGap): the replay rolls back and the event spends an
   *  attempt instead, its payload still kept (D912). */
  failed?: string
}

let current: ReplayContext | null = null

/** The replay under way, or null in a hook process. */
export function replaying(): ReplayContext | null {
  return current
}

/** Run `fn` as the replay of one event. Never nested. */
export async function withReplay<T>(ctx: ReplayContext, fn: () => Promise<T>): Promise<T> {
  if (current !== null) throw new Error('a door event is already being replayed')
  current = ctx
  try { return await fn() } finally { current = null }
}

/** The event's moment, unix seconds: the recorded one under a replay, the
 *  clock's otherwise. */
export function eventNowSec(): number {
  return current !== null ? current.at : Date.now() / 1000
}

/** What the replay could not do because its moment had passed, recorded
 *  as a gap of the event's own hook. */
export function replayGap(gap: Omit<HookGap, 'at' | 'error'> & { error?: string }): void {
  if (current === null) return
  current.gaps.push({ ...gap, at: current.at, error: gap.error ?? whyLate(current) })
}

/** Why a replayed act came late, in the gap's words. */
export function whyLate(ctx: ReplayContext): string {
  if (ctx.outage) return `the store could not be written when the event arrived (${ctx.outage}), so it waited beside the store until it could`
  return `the store was at schema ${ctx.waitedAt ?? 'below this build\'s'} when the event arrived, so it waited until this build's server had migrated the store`
}

/** The SQL a hook's own transaction statements become inside the
 *  replay's transaction. */
const NESTED: Array<[RegExp, string]> = [
  [/^\s*BEGIN(\s+(IMMEDIATE|EXCLUSIVE))?(\s+TRANSACTION)?\s*;?\s*$/i, 'SAVEPOINT door_replay_inner'],
  [/^\s*(COMMIT|END)(\s+TRANSACTION)?\s*;?\s*$/i, 'RELEASE door_replay_inner'],
  [/^\s*ROLLBACK(\s+TRANSACTION)?\s*;?\s*$/i, 'ROLLBACK TO door_replay_inner; RELEASE door_replay_inner'],
]

/** The drain's raw connection as the replayed hook code holds it: its
 *  `close` does nothing (the drain owns it), and a hook's own BEGIN,
 *  COMMIT or ROLLBACK runs as a savepoint inside the replay's transaction. */
export function replayHandle(raw: DatabaseSync): DatabaseSync {
  // A transaction begun through this handle while none was open (the
  // replay's journal writing at its open, outside any replay, D928's
  // checked write) is its own: its COMMIT or ROLLBACK is the real one.
  let own = false
  return new Proxy(raw, {
    get(target, key) {
      if (key === 'close') return () => { /* the drain's connection */ }
      if (key === 'exec') {
        return (sql: string) => {
          if (target.isTransaction && !own) for (const [re, nested] of NESTED) if (re.test(sql)) return target.exec(nested)
          if (!target.isTransaction && NESTED[0]![0].test(sql)) { target.exec(sql); own = true; return }
          try { return target.exec(sql) } finally { if (own && !target.isTransaction) own = false }
        }
      }
      const v = Reflect.get(target, key, target) as unknown
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
}

/** A journal whose `close` does nothing: the replay's, shared by every
 *  door call of one event and closed by the replay. */
export function unclosable(store: FlatStore): FlatStore {
  return new Proxy(store, {
    get(target, key) {
      if (key === 'close') return async () => { /* the replay closes it */ }
      const v = Reflect.get(target, key, target) as unknown
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
}
