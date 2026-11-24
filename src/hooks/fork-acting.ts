/**
 * The hooks' entry to owner resolution (D904, fork-owner.ts): the session
 * whose rows an event's registry or launch act reads, from what the store
 * holds (the moved sets the links committed; finding 41 of the beta.5
 * review: never a marker beside the store, which could be missing while
 * the move it stood for had committed). A store where no fork was ever
 * linked resolves every event to its own session in one indexed read.
 * The hook layer supplies what the leaf cannot import: a replay's recorded
 * moment, and the words a "resume" end is recorded with.
 */
import { ownerOf, takenBackBy, type OwnerQuery } from '../fork-owner.js'
import type { RegistryHandle } from '../persistence/session-registry.js'
import { replaying } from './replay-context.js'
import { sessionEndNoticer } from '../session-ends.js'

/** The session whose rows an event's registry or launch act reads (the
 *  rule of fork-owner.ts): a hook's entry point. */
export function actingSessionOf(db: RegistryHandle, _dbPath: string, q: OwnerQuery): string {
  const at = q.at ?? replaying()?.at
  return ownerOf(db, { ...q, ...(at !== undefined ? { at } : {}), resumeEndNoticer: sessionEndNoticer('resume') })
}

/** C F-5: the fork that gives a subagent's one row back to the session a
 *  start after the link came in (fork-owner.ts takenBackBy), or null: a
 *  hook's entry point, with the replay's moment and the "resume" words. */
export function takenBackAt(db: RegistryHandle, _dbPath: string, q: OwnerQuery): { holder: string; link: string } | null {
  const at = q.at ?? replaying()?.at
  return takenBackBy(db, { ...q, ...(at !== undefined ? { at } : {}), resumeEndNoticer: sessionEndNoticer('resume') })
}

/** actingSessionOf on its own short connection: a hook with no connection
 *  open yet. A store that cannot be opened is read as having moved
 *  nothing: the event's own session. */
export function actingSessionAt(dbPath: string, q: OwnerQuery, open: (path: string) => { close(): void } & RegistryHandle): string {
  try {
    const db = open(dbPath)
    try { return actingSessionOf(db, dbPath, q) } finally { db.close() }
  } catch { return q.sessionId }
}
