/**
 * An event this build's door would act on, met in the upgrade's window,
 * waits whole beside the store (D563, D564: late or visibly gapped, never
 * silently wrong or short).
 *
 * The window: `treecontext install --force` makes the hook scripts this
 * build's at once, while the store may still be at an older schema, because
 * the server that owns it is an older build still running. Hooks never
 * migrate a store (JF-8), and an older server steps aside only once the
 * store HAS been migrated (D265). In that window this build's door cannot
 * write what it writes (a launch, a lane's placement, a reply, a summary
 * row, a resume's mark), and a subagent's captured rows staged as before
 * would be journaled by the older server's drain under a writer every
 * subagent of its type shares, its dedup merging their identical calls
 * across subagents.
 *
 * So, while the store is below this build's schema, every event the door
 * would act on waits whole in the pending ledger beside the store
 * (persistence/held-events.ts, the ledger the session-end and failure
 * events already wait in), in arrival order, with the moment its hook
 * received it:
 *  - `whole`: a subagent's event (its start, its stop, its tool calls'
 *    PostToolUse, PostToolUseFailure and PostToolBatch, the structured
 *    reply and the hand-back among them): nothing of it is written now,
 *    its captured row included;
 *  - `door`: the main agent's event the door acts on (a workflow's launch,
 *    the Agent tool's result, a task notification, a stop's list of
 *    background tasks, a session start's settling of subagents left live):
 *    its captured row is staged as today (an older server journals it as
 *    the main agent's, which it is), and what the door does with it waits.
 * Every other event is staged as today. This build's drain replays the
 * waiting events in order through the same hook code, once the store is at
 * its schema (hooks/door-replay.ts). An event of a session that still has
 * one waiting waits too, whatever the store's schema, so nothing of a
 * session is acted on ahead of an event it received earlier (its session's
 * directory of pending events, persistence/pending-events.ts).
 *
 * This module is the check every hook makes on its ordinary path, reading
 * only the marks beside the store (persistence/held-marks.ts); keeping an
 * event that waits is door-hold.ts, loaded by a hook only once its event
 * waits (#65).
 */
import { openHookDb, HOOK_BUSY_SLICE_MS } from './shared.js'
import { hookNamespaceOf } from './hook-store.js'
import { isCodexHook } from './hook-client.js'
import { replaying } from './replay-context.js'
import { pragmaValue } from '../persistence/node-sqlite.js'
import { SCHEMA_HEAD as maxSupportedVersion } from '../persistence/schema-head.js'
import { conversationChainWith } from '../fork-history-read.js'
import { anyWaiting, sessionsWaiting, sessionOutageOf } from '../persistence/held-marks.js'
import { dbg } from '../debug.js'

/** Why an event waits: the store's schema when it is below this build's,
 *  or null when an earlier event of its session still waits; `outage`, the
 *  store's own refusal when the event met an outage (D564: the store
 *  locked past the hook's budget, read-only, unopenable, its disk full),
 *  and `outageId`, which outage: an event that waits behind its session's
 *  mark while the session is marked by an outage is part of that outage,
 *  whatever the store says by then; `refused`, the store itself refused the
 *  event's own write (admission.ts), no earlier event of its session
 *  waiting. */
export interface DoorWait { schema: number | null; namespace: string | null; outage?: string; outageId?: string; refused?: true }

export { OUTAGE_RE } from './admission.js'

/**
 * Whether an event of `sessionId` waits beside the store before it writes
 * anything (null: the hook writes as today): for this build's door
 * (doorWaitOf), and, where its session already waits behind an outage (D563,
 * D564, D565), as part of that outage. The workflow is never sent back or
 * held up for it: the event is kept whole in the pending ledger, in arrival
 * order, with the moment its hook received it, and this build's drain
 * replays it through the hook's own code once the store can be written
 * (hooks/door-replay.ts); an event that cannot even be kept is a gap in its
 * lane, marked with the outage.
 *
 * The store is not tried here. An event whose session no outage marked yet
 * writes as it always did, and the store's refusal of that write is what
 * tells an outage (admission.ts; the hook then keeps the event whole,
 * holdAtOutage). The first event an outage meets marks its session with it
 * (markSessionOutage); every later event of the session waits behind that
 * mark at once, without trying the store, and is part of the same outage,
 * until the drain has written them all and lets the mark go. Never under a
 * replay. Codex's hooks are left as they were (choice 5): its turn's end
 * stages a no-result entry for every call whose result is not staged, which
 * a call waiting beside the store would be taken for.
 */
export function outageWaitOf(dbPath: string, sessionId: string, also: readonly string[] = []): DoorWait | null {
  if (replaying() !== null) return null
  const door = doorWaitOf(dbPath, sessionId, also)
  if (door === null || isCodexHook()) return door
  const o = sessionOutageOf(dbPath, [sessionId, ...also])
  return o !== null ? { ...door, outage: o.refusal, outageId: o.id } : door
}

/** Whether this live hook's event is admitted by its own write: a Claude
 *  Code hook's, never Codex's (choice 5), never a replay's. */
export function admitsByWrite(): boolean {
  return replaying() === null && !isCodexHook()
}

/**
 * Whether an event of `sessionId` waits (null: the hook acts as today): the
 * store is below this build's schema, or the session, one it continues
 * across a /clear, or one of `also` has an event waiting. Read on one short
 * connection (one busy slice); a store that cannot be read now is the
 * hook's own failure to meet, as before. Never under a replay.
 */
export function doorWaitOf(dbPath: string, sessionId: string, also: readonly string[] = []): DoorWait | null {
  if (replaying() !== null) return null
  try {
    // A read that waits one busy slice at most: in WAL it never waits on a
    // writer, and a store held whole by another process is the hook's own
    // budgets' to meet, as before (so this check adds at most a slice).
    const db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    try {
      const version = pragmaValue(db, 'user_version') as number
      // Below this build's schema, and not a store with nothing in it yet,
      // which the hook's own write brings up to this build's schema
      // (shared.ts bootstrapFreshStore).
      if (version > 0 && version < maxSupportedVersion && !emptyJournal(db)) return { schema: version, namespace: hookNamespaceOf(db, dbPath, sessionId) }
      // The cheap read first: no event waits beside this store at all.
      if (!anyWaiting(dbPath)) return null
      const lookup = (key: string): string | undefined => {
        try { return (db.prepare('SELECT value FROM store_config WHERE key = ?').get(key) as { value: string } | undefined)?.value } catch { return undefined }
      }
      // F8: the conversation, a walked fork edge included: a branch's event
      // waits behind its original's waiting events (a launch, a subagent's
      // start), so its notification or stop never lands before them.
      const chain = [...conversationChainWith(lookup, sessionId), ...also.flatMap((s) => conversationChainWith(lookup, s))]
      return sessionsWaiting(dbPath, chain) ? { schema: null, namespace: hookNamespaceOf(db, dbPath, sessionId) } : null
    } finally { db.close() }
  } catch (err) {
    // A store locked whole cannot be read either: an event of a session
    // that already waits still waits behind it (its mark is beside the
    // store, not in it), its /clear chain unread.
    if (sessionsWaiting(dbPath, [sessionId, ...also])) return { schema: null, namespace: null }
    dbg('hook:door-wait', 'the store could not be read for the wait check — the hook goes on as before', { error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/** Nothing in the journal or in staging: a store the hooks bootstrap. */
export function emptyJournal(db: { prepare(sql: string): { get(): unknown } }): boolean {
  try {
    return db.prepare('SELECT 1 FROM nodes LIMIT 1').get() === undefined && db.prepare('SELECT 1 FROM staging LIMIT 1').get() === undefined
  } catch { return false }
}

