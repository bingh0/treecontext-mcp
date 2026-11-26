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
 *    /branch the original has ended in the same conversation, so the link
 *    MOVES what the original's conversation had open to the branch (D904,
 *    fork-move.ts): from then the branch's id is on those rows and every
 *    action reads the row; the history before the branch is read through
 *    the link by readers only (fork-history-read.ts, D891);
 *  - a COPY (/fork, --fork-session): its transcript names the session it
 *    was copied from (D887). A copy takes nothing: no move, no history;
 *  - linked by an EVENT: a fork whose start named nothing of another
 *    session, or whose start the journal never saw, linked at the first of
 *    its events that names a subagent or a task of another session (D888).
 *    It takes the origin's work only once an event of it named work of the
 *    origin to follow (`followed`): a task a list of background tasks names
 *    is evidence of the origin only (D887, D888);
 *  - origin NOT KNOWN: no sign (D868); takes nothing, never a guess.
 *
 * Storage: one store_config row per fork, `session_fork:<forked>`, its
 * value JSON (ForkLink). The /clear chain's own precedent (`session_chain:`
 * in store_config), so no migration: a store of any schema that has
 * store_config holds it, and an earlier build reads past the key.
 *
 * This module is a leaf (no imports).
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
   *  only then does it take the origin's work. */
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
  /** What the link moved to the fork (the re-key, D904): the launches
   *  (task ids) and the subagent rows (agent ids) of the origin's
   *  conversation still open when the fork was linked as a branch, by the
   *  session each was moved from, and when. Ownership is the row: after
   *  the move the fork's id is on them, and every action reads the row.
   *  `back`: the moved set was moved back (the link was found wrong). */
  moved?: MovedSet
  /** The prompt id the fork's start carried, kept where the start could not
   *  yet be matched to an end given the reason "resume" (F7). */
  promptId?: string
  /** Where the link was upgraded (to a branch), when and by what (F7). */
  upgraded?: string
  /** The fork's start carried a prompt id no end given the reason "resume"
   *  has matched yet (N-C): a branch the client's provenance row alone made
   *  (uncorroborated), or a copy or an unknown fork a late end may upgrade. */
  awaitsPrompt?: boolean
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
    ...(movedOf(o['moved']) !== null ? { moved: movedOf(o['moved'])! } : {}),
    ...(typeof o['promptId'] === 'string' ? { promptId: o['promptId'] } : {}),
    ...(typeof o['upgraded'] === 'string' ? { upgraded: o['upgraded'] } : {}),
    ...(o['awaitsPrompt'] === true ? { awaitsPrompt: true } : {}),
  }
}

/** What a link moved: each launch and subagent row by the session it was
 *  moved from, the moment of the move, and where the move was undone. */
export interface MovedSet {
  at: number
  /** `carried`: the session a /clear had carried the row to (D966), put back with it. */
  tasks: Array<{ task: string; from: string; carried?: string }>
  /** `merged`: the fork held a row of that agent id already; the two are one row now.
   *  `returned`: the session `from` started that subagent again after the
   *  link (C F-5: it was resumed and took it up again), so its one row went
   *  back to that session then, and the fork holds it no more. */
  lanes: Array<{ agent: string; from: string; merged?: true; carried?: string; returned?: { at: number; to: string } }>
  back?: { at: number; why: string }
}

function returnedOf(v: unknown): { returned?: { at: number; to: string } } {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return {}
  const o = v as Record<string, unknown>
  return typeof o['at'] === 'number' && typeof o['to'] === 'string' ? { returned: { at: o['at'], to: o['to'] } } : {}
}

function movedOf(v: unknown): MovedSet | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const objs = (x: unknown): Array<Record<string, unknown>> => (Array.isArray(x) ? x.filter((y): y is Record<string, unknown> => y !== null && typeof y === 'object' && !Array.isArray(y)) : [])
  const back = o['back'] as Record<string, unknown> | undefined
  return {
    at: typeof o['at'] === 'number' ? o['at'] : 0,
    tasks: objs(o['tasks']).flatMap((y) => (typeof y['task'] === 'string' && typeof y['from'] === 'string' ? [{ task: y['task'], from: y['from'], ...(typeof y['carried'] === 'string' ? { carried: y['carried'] } : {}) }] : [])),
    lanes: objs(o['lanes']).flatMap((y) => (typeof y['agent'] === 'string' && typeof y['from'] === 'string'
      ? [{ agent: y['agent'], from: y['from'], ...(y['merged'] === true ? { merged: true as const } : {}), ...(typeof y['carried'] === 'string' ? { carried: y['carried'] } : {}), ...returnedOf(y['returned']) }]
      : [])),
    ...(back && typeof back['at'] === 'number' && typeof back['why'] === 'string' ? { back: { at: back['at'], why: back['why'] } } : {}),
  }
}

/** The moved set a link holds now (none where it was moved back). */
export function movedNow(l: ForkLink | null): MovedSet | null {
  return l?.moved !== undefined && l.moved.back === undefined ? l.moved : null
}

/** Whether a fork is the same conversation going on, so takes the
 *  origin's open work (the move, D904) and its history is read through it
 *  (fork-history-read.ts): a branch, or a fork linked by an event once it
 *  followed work it named. */
export function walksFork(l: ForkLink | null): l is ForkLink & { origin: string } {
  return l !== null && l.origin !== null && (l.kind === 'branch' || (l.kind === 'event' && l.followed === true))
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

/** Fork links for a set of sessions in one batched read per 500 sessions,
 *  so per-session callers never prepare a statement per row. */
export function forkLinksOf(db: Handle, sessionIds: Iterable<string>): Map<string, ForkLink | null> {
  const unique = [...new Set(sessionIds)]
  const out = new Map<string, ForkLink | null>()
  if (unique.length === 0) return out
  try {
    for (let i = 0; i < unique.length; i += 500) {
      const chunk = unique.slice(i, i + 500)
      for (const s of chunk) out.set(s, null)
      const rows = db.prepare(
        `SELECT key, value FROM store_config WHERE key IN (${chunk.map(() => '?').join(', ')})`,
      ).all(...chunk.map((s) => FORK_LINK_PREFIX + s)) as Array<{ key: string; value: string }>
      for (const r of rows) out.set(r.key.slice(FORK_LINK_PREFIX.length), parseForkLink(r.value))
    }
  } catch {
    for (const s of unique) if (!out.has(s)) out.set(s, null)
  }
  return out
}

/** The key that lists, per origin, the sessions forked from it (F9: a
 *  keyed read, no scan of the store's configuration). */
export const FORKS_OF_PREFIX = 'session_forks_of:'
/** The key that names a fork whose start carried a prompt id (F7, N-C):
 *  `fork_prompt:<prompt id>:<fork>`, one row a fork, so two forks sharing
 *  an id never overwrite each other; deleted at the upgrade, at the fork's
 *  end, and once the window for the end has passed. */
export const FORK_PROMPT_PREFIX = 'fork_prompt:'
/** Record (or replace) a session's fork link, its origin's list of forks,
 *  and its prompt row, together (a
 *  savepoint, so a caller's transaction holds them all). A session is never
 *  its own origin. */
export function recordForkLink(db: Handle, sessionId: string, link: ForkLink): void {
  if (link.origin === sessionId) return
  const prior = forkLinkOf(db, sessionId)
  const exec = (sql: string): void => { db.prepare(sql).run() }
  exec('SAVEPOINT fork_link')
  try {
    db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(FORK_LINK_PREFIX + sessionId, JSON.stringify(link))
    if (prior?.origin && prior.origin !== link.origin) setForksOf(db, prior.origin, forkIdsOf(db, prior.origin).filter((s) => s !== sessionId))
    if (link.origin !== null && !forkIdsOf(db, link.origin).includes(sessionId)) setForksOf(db, link.origin, [...forkIdsOf(db, link.origin), sessionId])
    if (prior?.promptId && (prior.promptId !== link.promptId || link.awaitsPrompt !== true)) deleteForkPrompt(db, prior.promptId, sessionId)
    if (link.promptId !== undefined && link.promptId !== '' && link.awaitsPrompt === true) db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(promptKey(link.promptId, sessionId), JSON.stringify(sessionId))
    exec('RELEASE fork_link')
  } catch (err) {
    try { exec('ROLLBACK TO fork_link'); exec('RELEASE fork_link') } catch { /* rolled back */ }
    throw err
  }
}

/** D1157: drop a session's fork link whole (its link, its place in its
 *  origin's list of forks, its prompt row), in a caller's transaction: a
 *  link found to be no fork at all (a /clear's start that came after its
 *  event). */
export function dropForkLink(db: Handle, sessionId: string): void {
  const prior = forkLinkOf(db, sessionId)
  db.prepare('DELETE FROM store_config WHERE key = ?').run(FORK_LINK_PREFIX + sessionId)
  if (prior?.origin) {
    const rest = forkIdsOf(db, prior.origin).filter((s) => s !== sessionId)
    if (rest.length > 0) setForksOf(db, prior.origin, rest)
    else db.prepare('DELETE FROM store_config WHERE key = ?').run(FORKS_OF_PREFIX + prior.origin)
  }
  if (prior?.promptId) deleteForkPrompt(db, prior.promptId, sessionId)
}

const promptKey = (promptId: string, fork: string): string => `${FORK_PROMPT_PREFIX}${promptId}:${fork}`

/** The forks whose start carried `promptId` and still wait for its end (F7, N-C). */
export function forksOfPrompt(db: Handle, promptId: string): string[] {
  try {
    const lo = `${FORK_PROMPT_PREFIX}${promptId}:`
    const hi = `${FORK_PROMPT_PREFIX}${promptId};`
    return (db.prepare('SELECT key FROM store_config WHERE key >= ? AND key < ?').all(lo, hi) as Array<{ key: string }>).map((r) => r.key.slice(lo.length))
  } catch { return [] }
}

/** Drop a fork's prompt row (N-C). */
export function deleteForkPrompt(db: Handle, promptId: string, fork: string): void {
  try { db.prepare('DELETE FROM store_config WHERE key = ?').run(promptKey(promptId, fork)) } catch { /* none */ }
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

/** The forks of `origin` that took its work (the branches of it,
 *  and the forks linked by an event that followed its work), oldest first. */
export function walkedForksOf(db: Handle, origin: string): string[] {
  return forksOf(db, origin).filter((f) => walksFork(f.link)).map((f) => f.session)
}
