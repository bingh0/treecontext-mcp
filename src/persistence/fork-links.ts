/**
 * A fork's link to the session it came from (features/journal-forks.feature,
 * D860, D885 to D888): its OWN kind of edge, never a `session_chain:` link.
 *
 * The client starts a session with the source `fork` four ways (/branch,
 * /fork, --fork-session, a move to the background). What shows where it
 * came from, and so what the edge records:
 *  - a BRANCH: its start shares its prompt id with the end of another
 *    session given the reason `resume` (D885); the same client process
 *    corroborates where it can be told, and never links by itself. At a
 *    /branch the original has ended in the same conversation, so a branch
 *    edge is walked like a /clear's: the branch's chain reaches the
 *    original and the original's /clear line (D886, D891);
 *  - a COPY (/fork, --fork-session): its transcript names the session it
 *    was copied from (D887). A copy takes nothing: its edge is never walked;
 *  - linked by an EVENT: a fork whose start named nothing of another
 *    session, or whose start the journal never saw, linked at the first of
 *    its events that names a subagent or a task of another session (D888).
 *    Its edge is walked only once an event of it named work of the origin
 *    to follow (`followed`): a task a list of background tasks names is
 *    evidence of the origin only (D887, D888);
 *  - origin NOT KNOWN: no sign (D868); never walked, never a guess.
 *
 * Storage: one store_config row per fork, `session_fork:<forked>`, its
 * value JSON (ForkLink). The /clear chain's own precedent (`session_chain:`
 * in store_config), so no migration: a store of any schema that has
 * store_config holds it, and an earlier build reads past the key.
 *
 * This module is a leaf (no imports): the registry's chain walk reads it.
 */

/** The store_config key prefix of a fork's link. */
export const FORK_LINK_PREFIX = 'session_fork:'

export type ForkKind = 'branch' | 'copy' | 'event' | 'unknown'

/** What the journal records of a fork. */
export interface ForkLink {
  /** The session it was forked from; null where not known (D868). */
  origin: string | null
  kind: ForkKind
  /** What showed it, in the journal's words (the sign). */
  sign: string
  /** The moment the link was recorded (its start's, or its event's). */
  at: number
  /** Whether the journal saw the fork's start (D888: an install from
   *  before the fork's start was wired never does). */
  start: 'seen' | 'not seen'
  /** Linked by an event: whether one of its events named work of the
   *  origin to follow (a subagent's event, a workflow's notification);
   *  only then is the edge walked. */
  followed?: boolean
  /** A branch: whether its start ran in the client process the original's
   *  start recorded (`same`), another (`other`), or that cannot be told. */
  process?: 'same' | 'other' | 'not told'
  /** The moment the fork's start was recorded (its registration), where seen. */
  startedAt?: number
  /** The client's own word for how the fork was made, from its transcript's
   *  provenance row (`via`): kept as corroboration, deciding nothing alone. */
  via?: string
  /** Where two hints named different sessions: what the one not taken named. */
  disagrees?: string
  /** What the walked edge carried: the launches (task ids) and the lanes
   *  (`<session>\u0000<agent>`) of the origin's conversation still open
   *  when the fork was linked or followed (round three, F1). A walked edge
   *  reaches these and nothing the origin starts later. */
  carried?: { tasks: string[]; lanes: string[] }
  /** The prompt id the fork's start carried, kept where the start could not
   *  yet be matched to an end given the reason "resume" (F7). */
  promptId?: string
  /** Where the link was upgraded (to a branch), when and by what (F7). */
  upgraded?: string
}

const KINDS: ReadonlySet<string> = new Set<ForkKind>(['branch', 'copy', 'event', 'unknown'])

/** A stored link's value read whole, or null where it is not one. */
export function parseForkLink(value: string | undefined | null): ForkLink | null {
  if (typeof value !== 'string') return null
  let v: unknown
  try { v = JSON.parse(value) } catch { return null }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o['kind'] !== 'string' || !KINDS.has(o['kind'])) return null
  if (o['origin'] !== null && typeof o['origin'] !== 'string') return null
  return {
    origin: (o['origin'] as string | null) ?? null,
    kind: o['kind'] as ForkKind,
    sign: typeof o['sign'] === 'string' ? o['sign'] : '',
    at: typeof o['at'] === 'number' ? o['at'] : 0,
    start: o['start'] === 'not seen' ? 'not seen' : 'seen',
    ...(o['followed'] === true ? { followed: true } : {}),
    ...(o['process'] === 'same' || o['process'] === 'other' || o['process'] === 'not told' ? { process: o['process'] } : {}),
    ...(typeof o['startedAt'] === 'number' ? { startedAt: o['startedAt'] } : {}),
    ...(typeof o['via'] === 'string' ? { via: o['via'] } : {}),
    ...(typeof o['disagrees'] === 'string' ? { disagrees: o['disagrees'] } : {}),
    ...(carriedOf(o['carried']) !== null ? { carried: carriedOf(o['carried'])! } : {}),
    ...(typeof o['promptId'] === 'string' ? { promptId: o['promptId'] } : {}),
    ...(typeof o['upgraded'] === 'string' ? { upgraded: o['upgraded'] } : {}),
  }
}

function carriedOf(v: unknown): { tasks: string[]; lanes: string[] } | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : [])
  return { tasks: strs(o['tasks']), lanes: strs(o['lanes']) }
}

/** Whether a fork's edge is walked as the same conversation going on: a
 *  branch, or a fork linked by an event once it followed work it named. */
export function walksFork(l: ForkLink | null): l is ForkLink & { origin: string } {
  return l !== null && l.origin !== null && (l.kind === 'branch' || (l.kind === 'event' && l.followed === true))
}

/** The origin a session's walked fork edge leads to, read with `lookup`
 *  (one store_config value), or null. */
export function walkedForkOrigin(lookup: (key: string) => string | undefined, sessionId: string): string | null {
  let l: ForkLink | null = null
  try { l = parseForkLink(lookup(FORK_LINK_PREFIX + sessionId)) } catch { l = null }
  return walksFork(l) ? l.origin : null
}

/** A handle that prepares statements (a hook's raw node:sqlite handle and a
 *  FlatStore's wrapped one alike). */
interface Handle { prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): unknown } }

/** A session's fork link, or null (no link, or a store with no store_config). */
export function forkLinkOf(db: Handle, sessionId: string): ForkLink | null {
  try {
    const r = db.prepare('SELECT value FROM store_config WHERE key = ?').get(FORK_LINK_PREFIX + sessionId) as { value: string } | undefined
    return parseForkLink(r?.value)
  } catch { return null }
}

/** The key that lists, per origin, the sessions forked from it (F9: a
 *  keyed read, no scan of the store's configuration). */
export const FORKS_OF_PREFIX = 'session_forks_of:'
/** The key that names the fork whose start carried a prompt id (F7). */
export const FORK_PROMPT_PREFIX = 'fork_prompt:'

/** Record (or replace) a session's fork link, and its origin's list of
 *  forks, together (a savepoint, so a caller's transaction holds both). A
 *  session is never its own origin. */
export function recordForkLink(db: Handle, sessionId: string, link: ForkLink): void {
  if (link.origin === sessionId) return
  const prior = forkLinkOf(db, sessionId)
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT fork_link')
  try {
    db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(FORK_LINK_PREFIX + sessionId, JSON.stringify(link))
    if (prior?.origin && prior.origin !== link.origin) setForksOf(db, prior.origin, forkIdsOf(db, prior.origin).filter((s) => s !== sessionId))
    if (link.origin !== null && !forkIdsOf(db, link.origin).includes(sessionId)) setForksOf(db, link.origin, [...forkIdsOf(db, link.origin), sessionId])
    if (link.promptId !== undefined && link.promptId !== '') db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(FORK_PROMPT_PREFIX + link.promptId, JSON.stringify(sessionId))
    exec('RELEASE fork_link')
  } catch (err) {
    try { exec('ROLLBACK TO fork_link'); exec('RELEASE fork_link') } catch { /* rolled back */ }
    throw err
  }
}

/** The fork whose start carried `promptId`, or null (F7). */
export function forkOfPrompt(db: Handle, promptId: string): string | null {
  try {
    const r = db.prepare('SELECT value FROM store_config WHERE key = ?').get(FORK_PROMPT_PREFIX + promptId) as { value: string } | undefined
    const v = r ? JSON.parse(r.value) as unknown : null
    return typeof v === 'string' ? v : null
  } catch { return null }
}

function forkIdsOf(db: Handle, origin: string): string[] {
  try {
    const r = db.prepare('SELECT value FROM store_config WHERE key = ?').get(FORKS_OF_PREFIX + origin) as { value: string } | undefined
    const v = r ? JSON.parse(r.value) as unknown : []
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}

function setForksOf(db: Handle, origin: string, ids: string[]): void {
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(FORKS_OF_PREFIX + origin, JSON.stringify(ids))
}

/** The successor rule (F4), one for every reader: the forks of `origin`
 *  ordered by the moment each was linked, then by session id. */
const byLinked = (a: { session: string; link: ForkLink }, b: { session: string; link: ForkLink }): number => a.link.at - b.link.at || a.session.localeCompare(b.session)

/** Every fork link whose origin is `origin`, oldest first (a keyed read). */
export function forksOf(db: Handle, origin: string): Array<{ session: string; link: ForkLink }> {
  return forkIdsOf(db, origin).flatMap((session) => {
    const link = forkLinkOf(db, session)
    return link !== null && link.origin === origin ? [{ session, link }] : []
  }).sort(byLinked)
}

/** The sessions whose walked edge leads to `origin` (the branches of it,
 *  and the forks linked by an event that followed its work), oldest first. */
export function walkedForksOf(db: Handle, origin: string): string[] {
  return forksOf(db, origin).filter((f) => walksFork(f.link)).map((f) => f.session)
}

/** Every walked fork edge of the store, read once by a key range (F9):
 *  forked session to origin, in the successor rule's order. */
export function walkedForkEdges(db: Handle): Map<string, string> {
  const all: Array<{ session: string; link: ForkLink }> = []
  try {
    for (const r of db.prepare("SELECT key, value FROM store_config WHERE key >= 'session_fork:' AND key < 'session_fork;'").all() as Array<{ key: string; value: string }>) {
      const l = parseForkLink(r.value)
      if (walksFork(l)) all.push({ session: r.key.slice(FORK_LINK_PREFIX.length), link: l })
    }
  } catch { /* none */ }
  return new Map(all.sort(byLinked).map((f) => [f.session, f.link.origin!]))
}
