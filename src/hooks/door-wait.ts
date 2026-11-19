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
 * session is acted on ahead of an event it received earlier
 * (`WAITING_SESSIONS_DIR`).
 */
import { openHookDb, payloadWriter, HOOK_BUSY_SLICE_MS } from './shared.js'
import { recordHookGap, ledgerPaths } from './gap-ledger.js'
import { hookNamespaceOf } from './hook-store.js'
import { hookClientFrom } from './hook-client.js'
import { replaying } from './replay-context.js'
import { pragmaValue } from '../persistence/node-sqlite.js'
import { maxSupportedVersion } from '../persistence/migrations/index.js'
import { sessionChainWith } from '../persistence/session-registry.js'
import {
  DOOR_EVENT_KIND, PENDING_HARD_BYTES, WAITING_SESSIONS_DIR, eventLedgerId, markSessionWaiting, pendHeldEvent, pendingBytes, sessionsWaiting,
  doorEventName, readPendingLines, heldEventOfLine, tellOnce, type HeldEvent,
} from '../persistence/held-events.js'
import { existsSync } from 'node:fs'
import { dbg } from '../debug.js'

/** Why an event waits: the store's schema when it is below this build's,
 *  or null when an earlier event of its session still waits. */
export interface DoorWait { schema: number | null; namespace: string | null }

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
      if (!ledgerPaths(dbPath, WAITING_SESSIONS_DIR).some((p) => existsSync(p))) return null
      const lookup = (key: string): string | undefined => {
        try { return (db.prepare('SELECT value FROM store_config WHERE key = ?').get(key) as { value: string } | undefined)?.value } catch { return undefined }
      }
      const chain = [...sessionChainWith(lookup, sessionId), ...also.flatMap((s) => sessionChainWith(lookup, s))]
      return sessionsWaiting(dbPath, chain) ? { schema: null, namespace: hookNamespaceOf(db, dbPath, sessionId) } : null
    } finally { db.close() }
  } catch (err) {
    dbg('hook:door-wait', 'the store could not be read for the wait check — the hook goes on as before', { error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

/** Nothing in the journal or in staging: a store the hooks bootstrap. */
function emptyJournal(db: { prepare(sql: string): { get(): unknown } }): boolean {
  try {
    return db.prepare('SELECT 1 FROM nodes LIMIT 1').get() === undefined && db.prepare('SELECT 1 FROM staging LIMIT 1').get() === undefined
  } catch { return false }
}

/** Keep one event waiting, whole (or cut past the ledger's soft bound),
 *  its session marked; one the ledger cannot keep (past its hard ceiling,
 *  or nowhere writable) is a gap record that says what was not kept. */
export function waitAtDoor(dbPath: string, input: Record<string, unknown>, o: {
  hook: string; shape: 'whole' | 'door'; at: number; wait: DoorWait; extra?: Record<string, unknown>
}): 'whole' | 'cut' | 'not-kept' {
  const sessionId = String(input['session_id'])
  const { agentId, agentType } = payloadWriter(input)
  const payload = JSON.stringify(input)
  const e: HeldEvent = {
    kind: DOOR_EVENT_KIND, sessionId, agentId: agentId ?? null, agentType: agentType ?? null, payload, cut: null,
    receivedAt: o.at, ledgerId: eventLedgerId(DOOR_EVENT_KIND, input, o.at),
    door: { hook: o.hook, shape: o.shape, namespace: o.wait.namespace, client: hookClientFrom(), schema: o.wait.schema, ...(o.extra ? { extra: o.extra } : {}) },
  }
  // The mark first, then the line: the drain clears a mark only when no
  // line names its session, read again after the unlink.
  markSessionWaiting(dbPath, sessionId)
  let kept: 'whole' | 'cut' | 'not-kept' = 'not-kept'
  try { kept = pendHeldEvent(dbPath, e) } catch { kept = 'not-kept' }
  dbg(`hook:${o.hook}`, kept === 'not-kept' ? 'event NOT kept to wait for the door' : `event waits for this build's door (${kept})`, { shape: o.shape, schema: o.wait.schema })
  if (kept === 'not-kept') {
    const pending = pendingBytes(dbPath)
    recordHookGap(dbPath, {
      hook: o.hook, sessionId, ...(agentId ? { agentId } : {}), ...(agentType ? { agentType } : {}), at: o.at,
      error: o.wait.schema !== null ? `the store is at schema ${o.wait.schema}, below this build's ${maxSupportedVersion}` : 'an earlier event of its session waits beside the store',
      cause: pending >= PENDING_HARD_BYTES
        ? `it could not wait for this build's door: ${pending} bytes of events already wait beside the store, past its ${PENDING_HARD_BYTES}-byte ceiling`
        : 'it could not wait for this build\'s door: no ledger beside the store or in the temp directory could be written',
      lost: `The ${doorEventName(e)} Claude Code sent was not kept: `
        + (o.shape === 'door' ? 'its captured row was staged, but nothing the journal does with the event was done.' : 'nothing it carried was journaled and nothing the journal does with it was done.'),
      text: payload, notKept: true,
    })
  }
  return kept
}

/**
 * The one line a session start says while this build's hooks see events
 * waiting for an upgrade (what the developer is told, (c)): what waits, and
 * what lets it in. Null when nothing waits, or when this session was told
 * already (never twice within a session; the marks go when the window ends).
 * Reads the ledger, bounded by its own ceiling; any failure says nothing.
 */
export function waitingLine(db: { prepare(sql: string): { get(...a: never[]): unknown } }, dbPath: string, sessionId: string): string | null {
  try {
    const version = pragmaValue(db as never, 'user_version') as number
    const below = version > 0 && version < maxSupportedVersion && !emptyJournal(db as never)
    if (!below && !ledgerPaths(dbPath, WAITING_SESSIONS_DIR).some((p) => existsSync(p))) return null
    const waiting = readPendingLines(dbPath).filter((l) => heldEventOfLine(l).kind === DOOR_EVENT_KIND).length
    if (waiting === 0) return null
    if (!tellOnce(dbPath, sessionId)) return null
    return below
      ? `treecontext: this store is still at schema ${version}, served by an older treecontext; ${waiting} event${waiting === 1 ? '' : 's'} of subagents and workflows wait${waiting === 1 ? 's' : ''} beside it and ${waiting === 1 ? 'is' : 'are'} not in searches yet. Restart every session on this version to let ${waiting === 1 ? 'it' : 'them'} in.`
      : `treecontext: ${waiting} event${waiting === 1 ? '' : 's'} that arrived while this store waited for its upgrade ${waiting === 1 ? 'waits' : 'wait'} for this version's server to replay ${waiting === 1 ? 'it' : 'them'}, and ${waiting === 1 ? 'is' : 'are'} not in searches until then.`
  } catch { return null }
}
