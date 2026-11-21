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
import { openHookDb, payloadWriter, hookDeadlineLeft, hookHandle, HOOK_BUSY_SLICE_MS, HOOK_STARTED_AT } from './shared.js'
import { openRaw } from '../persistence/node-sqlite.js'
import type { DatabaseSync } from 'node:sqlite'
import { recordHookGap, ledgerPaths } from './gap-ledger.js'
import { hookNamespaceOf } from './hook-store.js'
import { hookClientFrom, isCodexHook } from './hook-client.js'
import { replaying } from './replay-context.js'
import { pragmaValue } from '../persistence/node-sqlite.js'
import { maxSupportedVersion } from '../persistence/migrations/index.js'
import { conversationChainWith } from '../persistence/session-registry.js'
import {
  DOOR_EVENT_KIND, PENDING_HARD_BYTES, WAITING_SESSIONS_DIR, eventLedgerId, markSessionWaiting, pendHeldEvent, pendingBytes, sessionsWaiting,
  doorEventName, readPendingLines, heldEventOfLine, tellOnce, markSessionOutage, sessionOutageOf, type HeldEvent,
} from '../persistence/held-events.js'
import { existsSync, statSync } from 'node:fs'
import { dbg } from '../debug.js'

/** Why an event waits: the store's schema when it is below this build's,
 *  or null when an earlier event of its session still waits; `outage`, the
 *  store's own refusal when the event met an outage (D564: the store
 *  locked past the hook's budget, read-only, unopenable, its disk full),
 *  and `outageId`, which outage: an event that waits behind its session's
 *  mark while the session is marked by an outage is part of that outage,
 *  whatever the store says by then; `probed`, the store itself refused the
 *  event (no earlier event of its session waits). */
export interface DoorWait { schema: number | null; namespace: string | null; outage?: string; outageId?: string; probed?: true }

/** The bytes the probe writes and rolls back: more than any page, so a
 *  store whose file may not grow (its disk full, its page count at its
 *  limit) refuses it as it would refuse the hook's own row. */
const PROBE_BYTES = 70_000

/** The store's refusal of a write now, in SQLite's words, or null when it
 *  takes one: a row larger than a page written and rolled back within
 *  `deadlineAt` (by the clock), nothing kept. A store not yet made, or an
 *  empty file, is the hook's own to bootstrap: null. Only a refusal of the
 *  kind an outage is (locked, read-only, unopenable, full, its disk
 *  failing) counts; any other failure (an older schema with no config
 *  table, say) is the hook's to meet, as before. On its own connection,
 *  opened bare: no pragma is set, nothing is bootstrapped. */
/** The probe's write on an open connection: null when the store took it
 *  (and it was rolled back), else SQLite's words when they are an outage's. */
export function probeWrite(db: DatabaseSync): string | null {
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run('treecontext_write_probe', 'x'.repeat(PROBE_BYTES))
    } finally { if (db.isTransaction) db.exec('ROLLBACK') }
    return null
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err)
    return OUTAGE_RE.test(m) ? m : null
  }
}

export function storeWriteRefusal(dbPath: string, deadlineAt: number): string | null {
  try { if (!existsSync(dbPath) || statSync(dbPath).size === 0) return null } catch { /* unreadable: tried below */ }
  let db: DatabaseSync | null = null
  try {
    db = hookHandle(openRaw(dbPath, { timeoutMs: HOOK_BUSY_SLICE_MS }), deadlineAt, { write: true })
    return probeWrite(db)
  } catch (err) {
    const m = err instanceof Error ? err.message : String(err)
    return OUTAGE_RE.test(m) ? m : null
  } finally {
    if (db) { try { db.close() } catch { /* closed */ } }
  }
}

/** The SQLite errors that mean the store cannot be written for a while. */
export const OUTAGE_RE = /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED|readonly|read-only|SQLITE_READONLY|unable to open database file|SQLITE_CANTOPEN|database or disk is full|SQLITE_FULL|disk I\/O error|SQLITE_IOERR/i

/**
 * Whether an event of `sessionId` waits beside the store (null: the hook
 * acts as today): for this build's door (doorWaitOf), or because the store
 * cannot be written now (D563, D564, D565): an outage. The workflow is
 * never sent back or held up for it: the event is kept whole in the
 * pending ledger, in arrival order, with the moment its hook received it,
 * and this build's drain replays it through the hook's own code once the
 * store can be written (hooks/door-replay.ts); an event that cannot even
 * be kept is a gap in its lane, marked with the outage.
 *
 * The store is tried with a write rolled back (storeWriteRefusal) within
 * what is left of the hook's budget, so a store merely busy gets its write
 * as before. The first event an outage meets marks its session with it
 * (markSessionOutage); every later event of the session waits behind that
 * mark at once, without trying the store, and is part of the same outage,
 * until the drain has written them all and lets the mark go. Never under a
 * replay. `deadlineAt`: a caller with a shorter budget of its own (a
 * /clear's packet) tries the store only that long.
 */
export function outageWaitOf(dbPath: string, sessionId: string, also: readonly string[] = [], opts: { probe?: boolean; deadlineAt?: number } = {}): DoorWait | null {
  if (replaying() !== null) return null
  // Codex's hooks are left as they were (choice 5): its turn's end stages a
  // no-result entry for every call whose result is not staged, which a
  // call waiting beside the store would be taken for.
  if (isCodexHook()) return doorWaitOf(dbPath, sessionId, also)
  const door = doorWaitOf(dbPath, sessionId, also)
  if (door !== null) {
    if (door.schema !== null) {
      // A store below this build's schema can still be one that cannot be
      // written now: the upgrade's own ladder holds its write lock while it
      // migrates (the pass over runs recorded "unnamed", D548, can outlast
      // a hook's budget on a large store). An event met then waits whole
      // as at any outage, never staged into a lock it cannot get past (it
      // was a gap there: unit 8's review). A store merely served by an
      // older build takes the probe's write and its events go as before.
      if (opts.probe === false || sessionOutageOf(dbPath, [sessionId, ...also]) === null) {
        if (opts.probe === false) return door
        const refused = storeWriteRefusal(dbPath, opts.deadlineAt ?? hookDeadlineLeft(HOOK_STARTED_AT))
        if (refused === null) return door
        const id = markSessionOutage(dbPath, sessionId, refused, Date.now())
        return { ...door, outage: refused, outageId: id, probed: true }
      }
      const o = sessionOutageOf(dbPath, [sessionId, ...also])!
      return { ...door, outage: o.refusal, outageId: o.id }
    }
    const o = sessionOutageOf(dbPath, [sessionId, ...also])
    return o !== null ? { ...door, outage: o.refusal, outageId: o.id } : door
  }
  // `probe: false`: only an outage already met waits; the store is not
  // tried here, so the hook's own reads meet the store as they always did.
  if (opts.probe === false) return null
  const refused = storeWriteRefusal(dbPath, opts.deadlineAt ?? hookDeadlineLeft(HOOK_STARTED_AT))
  if (refused === null) return null
  const id = markSessionOutage(dbPath, sessionId, refused, Date.now())
  return { schema: null, namespace: namespaceIfReadable(dbPath, sessionId), outage: refused, outageId: id, probed: true }
}

/** The namespace a session resolves to, read on one short connection; null
 *  where the store cannot be read now. */
function namespaceIfReadable(dbPath: string, sessionId: string): string | null {
  try {
    const db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    try { return hookNamespaceOf(db, dbPath, sessionId) } finally { db.close() }
  } catch { return null }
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
      if (!ledgerPaths(dbPath, WAITING_SESSIONS_DIR).some((p) => existsSync(p))) return null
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
    door: {
      hook: o.hook, shape: o.shape, namespace: o.wait.namespace, client: hookClientFrom(), schema: o.wait.schema,
      ...(o.extra ? { extra: o.extra } : {}), ...(o.wait.outage !== undefined ? { outage: o.wait.outage, outageId: o.wait.outageId ?? null } : {}),
    },
  }
  // The mark first, then the line: the drain clears a mark only when no
  // line names its session, read again after the unlink.
  markSessionWaiting(dbPath, sessionId)
  let kept: 'whole' | 'cut' | 'not-kept' = 'not-kept'
  try { kept = pendHeldEvent(dbPath, e) } catch { kept = 'not-kept' }
  dbg(`hook:${o.hook}`, kept === 'not-kept' ? 'event NOT kept to wait for the door' : `event waits for this build's door (${kept})`, { shape: o.shape, schema: o.wait.schema })
  if (kept === 'not-kept') {
    const pending = pendingBytes(dbPath)
    const outage = o.wait.outage
    const full = pending >= PENDING_HARD_BYTES
      ? `${pending} bytes of events already wait beside the store, past its ${PENDING_HARD_BYTES}-byte ceiling`
      : 'no ledger beside the store or in the temp directory could be written'
    recordHookGap(dbPath, {
      hook: o.hook, sessionId, ...(agentId ? { agentId } : {}), ...(agentType ? { agentType } : {}), at: o.at,
      error: outage ?? (o.wait.schema !== null ? `the store is at schema ${o.wait.schema}, below this build's ${maxSupportedVersion}` : 'an earlier event of its session waits beside the store'),
      cause: outage !== undefined
        ? `the store could not be written (${outage}) and the event could not wait beside it: ${full}`
        : `it could not wait for this build's door: ${full}`,
      lost: `The ${doorEventName(e)} Claude Code sent was not kept: `
        + (o.shape === 'door' ? 'its captured row was staged, but nothing the journal does with the event was done.' : 'nothing it carried was journaled and nothing the journal does with it was done.'),
      text: payload, notKept: true, ...(outage !== undefined ? { outage: true, outageId: o.wait.outageId ?? null } : {}),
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
