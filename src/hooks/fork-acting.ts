/**
 * The hooks' entry to owner resolution (D904, fork-owner.ts): the session
 * whose rows an event's registry or launch act reads, behind the marker
 * beside the store that a link moved work from the event's session. A
 * session no link moved work from costs one stat and resolves to itself.
 * The hook layer supplies what the leaf cannot import: a replay's recorded
 * moment, and the words a "resume" end is recorded with.
 */
import { existsSync } from 'node:fs'
import { movedFromPath, ownerOf, type OwnerQuery } from '../fork-owner.js'
import type { RegistryHandle } from '../persistence/session-registry.js'
import { replaying } from './replay-context.js'
import { sessionEndNoticer } from '../session-ends.js'

/** The session whose rows an event's registry or launch act reads (the
 *  rule of fork-owner.ts), behind the marker: a hook's entry point. */
export function actingSessionOf(db: RegistryHandle, dbPath: string, q: OwnerQuery): string {
  try {
    if (!existsSync(movedFromPath(dbPath, q.sessionId))) return q.sessionId
  } catch { return q.sessionId }
  const at = q.at ?? replaying()?.at
  return ownerOf(db, { ...q, ...(at !== undefined ? { at } : {}), resumeEndNoticer: sessionEndNoticer('resume') })
}

/** actingSessionOf on its own short connection, opened only behind the
 *  marker: a hook with no connection open yet. */
export function actingSessionAt(dbPath: string, q: OwnerQuery, open: (path: string) => { close(): void } & RegistryHandle): string {
  try {
    if (!existsSync(movedFromPath(dbPath, q.sessionId))) return q.sessionId
    const db = open(dbPath)
    try { return actingSessionOf(db, dbPath, q) } finally { db.close() }
  } catch { return q.sessionId }
}
