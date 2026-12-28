/**
 * Keeping an event whole beside the store, once the check (door-wait.ts)
 * found that it waits or the store refused its own write (D563, D564,
 * admission.ts): the pending ledger's graph (persistence/held-events.ts),
 * loaded by a hook only then (#65).
 */
import { openHookDb, payloadWriter, HOOK_BUSY_SLICE_MS } from './shared.js'
import { recordHookGap } from './gap-ledger.js'
import { hookNamespaceOf } from './hook-store.js'
import { hookClientFrom } from './hook-client.js'
import { pragmaValue } from '../persistence/node-sqlite.js'
import { SCHEMA_HEAD as maxSupportedVersion } from '../persistence/schema-head.js'
import { leaseHolders } from '../persistence/leases.js'
import {
  DOOR_EVENT_KIND, PENDING_HARD_BYTES, anyWaiting, eventLedgerId, markSessionWaiting, pendHeldEvent, pendingBytes,
  doorEventName, readPendingLines, heldEventOfLine, heldForLaterBuild, tellOnce, markSessionOutage, type HeldEvent,
} from '../persistence/held-events.js'
import { dbg } from '../debug.js'
import { emptyJournal, type DoorWait } from './door-wait.js'

/**
 * Keep an event whole beside the store because the store refused its own
 * first write with an outage's refusal (admission.ts), at its receipt
 * moment `at`: its session marked with the outage (so its later events wait
 * behind it, and a waiting mark never stands without the outage that set
 * it), the event kept as an outage's, `wait` the door's wait it met first,
 * if any. `shape` `door`: its own row is staged already and only what the
 * door does with it was refused (D1934: a workflow's launch), so the replay
 * writes that part alone. Returns how it was kept, as waitAtDoor.
 */
export function holdAtOutage(dbPath: string, input: Record<string, unknown>, o: {
  hook: string; at: number; refusal: string; shape?: 'whole' | 'door'; wait?: DoorWait | null; extra?: Record<string, unknown>
}): 'whole' | 'cut' | 'not-kept' {
  const sessionId = String(input['session_id'])
  const id = markSessionOutage(dbPath, sessionId, o.refusal, Date.now())
  const wait: DoorWait = {
    schema: o.wait?.schema ?? null, namespace: o.wait?.namespace ?? namespaceIfReadable(dbPath, sessionId),
    outage: o.refusal, outageId: id, refused: true,
  }
  return waitAtDoor(dbPath, input, { hook: o.hook, shape: o.shape ?? 'whole', at: o.at, wait, ...(o.extra ? { extra: o.extra } : {}) })
}

/** The namespace a session resolves to, read on one short connection; null
 *  where the store cannot be read now. */
function namespaceIfReadable(dbPath: string, sessionId: string): string | null {
  try {
    const db = openHookDb(dbPath, { readonly: true, timeoutMs: HOOK_BUSY_SLICE_MS })
    try { return hookNamespaceOf(db, dbPath, sessionId) } finally { db.close() }
  } catch { return null }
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
  // The mark first, then the event: the mark is the session's pending
  // directory, which the drain removes only while nothing is in it, and the
  // event is published inside it (persistence/pending-events.ts).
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

/** Whether a server holds the store now: a live row of `leases`, which every
 *  server from schema 021 on keeps while it runs and gives back when it
 *  ends. One killed outright gives nothing back: its row reads live until
 *  its time runs out (NS_LEASE_TTL_SECS, 90 s). Only the two roles a running
 *  server holds count: a retention sweep's lease outlives a kill by up to
 *  300 s (SWEEP_LEASE_TTL_SECS) and says nothing of a server. A store that
 *  cannot say (no such table) is held by no server this can name. */
function heldByServer(db: { prepare(sql: string): { get(...a: never[]): unknown } }): boolean {
  try { return leaseHolders(db as never).some((l) => l.live && (l.role === 'drain' || l.role.startsWith('ns:'))) } catch { return false }
}

/**
 * The one line a session start says while this build's hooks see events
 * waiting for an upgrade (what the developer is told, (c)): what waits, and
 * what lets it in. That an older server holds the store is said only while
 * one does (D706, D711, D1864): a store below this build's schema with a
 * live lease, since this build's server migrates a store before it takes a
 * lease on it. Below it with no lease is the ordinary first start after an
 * upgrade, whose hook runs before its own server has opened the store.
 * Null when nothing waits, when no older server holds the store and only
 * this session's own start waits (its own server takes that in as it opens),
 * or when this session was told already (never twice within a session; the
 * marks go when the window ends). Reads the ledger, bounded by its own
 * ceiling; any failure says nothing.
 */
export function waitingLine(db: { prepare(sql: string): { get(...a: never[]): unknown } }, dbPath: string, sessionId: string): string | null {
  try {
    const version = pragmaValue(db as never, 'user_version') as number
    const below = version > 0 && version < maxSupportedVersion && !emptyJournal(db as never)
    if (!below && !anyWaiting(dbPath)) return null
    const all = readPendingLines(dbPath).map((l) => heldEventOfLine(l))
    // D1865: what a later build's hooks kept, which no server of this one
    // lets in, is said first: it is the one wait that does not end by itself.
    const later = heldForLaterBuild(db as never, all)
    if (later.events.length > 0) {
      const n = later.events.length
      return tellOnce(dbPath, sessionId)
        ? `treecontext: ${n} event${n === 1 ? '' : 's'} kept beside this store ${n === 1 ? 'waits' : 'wait'} for a later treecontext than this one (for store schema ${later.schema}; this one writes ${maxSupportedVersion}), and ${n === 1 ? 'is' : 'are'} not in searches. Install that version again to let ${n === 1 ? 'it' : 'them'} in; treecontext doctor counts them.`
        : null
    }
    const events = all.filter((e) => e.kind === DOOR_EVENT_KIND)
    const waiting = events.length
    if (waiting === 0) return null
    const older = below && heldByServer(db)
    if (!older && events.every((e) => e.sessionId === sessionId && e.door?.hook === 'session-start')) return null
    if (!tellOnce(dbPath, sessionId)) return null
    return older
      ? `treecontext: this store is still at schema ${version}, served by an older treecontext; ${waiting} event${waiting === 1 ? '' : 's'} wait${waiting === 1 ? 's' : ''} beside it and ${waiting === 1 ? 'is' : 'are'} not in searches yet. Restart every session on this version to let ${waiting === 1 ? 'it' : 'them'} in.`
      : `treecontext: ${waiting} event${waiting === 1 ? '' : 's'} that arrived while this store waited for its upgrade ${waiting === 1 ? 'waits' : 'wait'} for this version's server to replay ${waiting === 1 ? 'it' : 'them'}, and ${waiting === 1 ? 'is' : 'are'} not in searches until then.`
  } catch { return null }
}
