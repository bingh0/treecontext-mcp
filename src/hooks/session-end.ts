/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held as the client sent it
 * (hooks/held-event.ts) and acted on in the same transaction
 * (session-ends.ts actOnSessionEnd): the session's own registration has its
 * end recorded with the reason, and an exit stops its workflows with it.
 */
import { parseHookInput, isDirectInvocation, resolveDbPath } from './shared.js'
import { forgetForkMarkers, markForkTell } from './fork-event.js'
import { markMovedFromLink } from '../fork-owner.js'
import { forksOf, type ForkLink } from '../persistence/fork-links.js'
import { openHookDb } from './shared.js'
import { holdEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/held-events.js'
import { actOnSessionEnd } from '../session-ends.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  const input = (preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  const dbPath = (() => { try { return resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined) } catch { return null } })()
  // F7, D905: a /branch's original ends with the reason "resume"; a fork
  // its end upgrades to a branch (the two hooks raced) is told its line at
  // its next prompt, and the link's moved-from markers are written (K6).
  const resume = input['reason'] === 'resume' && sessionId !== null && dbPath !== null
  const before = resume ? forkKindsOf(dbPath!, sessionId!) : null
  await holdEvent(input, SESSION_END_KIND, 'session-end', { act: actOnSessionEnd })
  if (sessionId !== null && dbPath !== null) {
    // F9's caveat: the fork pre-step's markers of an ended session go with it.
    try { forgetForkMarkers(dbPath, sessionId) } catch { /* left beside the store */ }
    if (resume && before !== null) {
      for (const f of forkLinksOf(dbPath, sessionId)) {
        markMovedFromLink(dbPath, f.link)
        if (f.link.kind === 'branch' && before.get(f.session) !== 'branch') markForkTell(dbPath, f.session)
      }
    }
  }
  process.exit(0)
}

/** The forks of a session with their links, read once (none where the store cannot be read). */
function forkLinksOf(dbPath: string, sessionId: string): Array<{ session: string; link: ForkLink }> {
  try {
    const db = openHookDb(dbPath, { timeoutMs: 400 })
    try { return forksOf(db as never, sessionId) } finally { db.close() }
  } catch { return [] }
}
function forkKindsOf(dbPath: string, sessionId: string): Map<string, string> {
  return new Map(forkLinksOf(dbPath, sessionId).map((f) => [f.session, f.link.kind]))
}

if (isDirectInvocation(import.meta.url)) void main()
