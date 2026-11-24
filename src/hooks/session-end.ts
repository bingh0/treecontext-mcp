/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held as the client sent it
 * (hooks/held-event.ts) and acted on in the same transaction
 * (session-ends.ts actOnSessionEnd): the session's own registration has its
 * end recorded with the reason, and an exit stops its workflows with it.
 */
import { parseHookInput, isDirectInvocation, resolveDbPath } from './shared.js'
import { forgetForkMarkers, forgetAwaitsPrompt, awaitsPromptPath, markResumeEndLinks } from './fork-event.js'
import { existsSync } from 'node:fs'
import { openHookDb } from './shared.js'
import { holdEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/held-events.js'
import { actOnSessionEnd } from '../session-ends.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  const input = (preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  const dbPath = (() => { try { return resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined) } catch { return null } })()
  const acted = await holdEvent(input, SESSION_END_KIND, 'session-end', { act: actOnSessionEnd })
  if (sessionId !== null && dbPath !== null) {
    // F9's caveat: the fork pre-step's markers of an ended session go with
    // it, once its end has acted: an end held beside the store has not, and
    // the replays of the session's earlier events that wait with it still
    // read them; the drain lets them go when it lands the end (ingestion.ts,
    // R-4).
    if (acted) { try { forgetForkMarkers(dbPath, sessionId) } catch { /* left beside the store */ } }
    // A fork's prompt id waiting for its original's end goes with the
    // fork's own end, which dropped its prompt row (N-C), once that end has
    // acted: an end held beside the store has not, and the drain lets the
    // marker go when it lands it (ingestion.ts), after any "resume" end of
    // the original landed before it has upgraded the link.
    if (acted) forgetAwaitsPrompt(dbPath, sessionId)
    // F7, D905: a /branch's original ends with the reason "resume"; a fork
    // its end upgraded to a branch (the fork's start ran first, its prompt
    // id waiting) is told its line at its next prompt. Only an end whose
    // prompt id a fork's start left waiting beside the store opens the
    // store for it, once, after the end's own hold: every other end costs
    // one stat.
    const promptId = input['prompt_id']
    if (input['reason'] === 'resume' && typeof promptId === 'string' && promptId !== '' && existsSync(awaitsPromptPath(dbPath, promptId))) {
      try {
        const db = openHookDb(dbPath, { timeoutMs: 200 })
        // An end held through an outage upgrades when the drain lands it,
        // which writes the markers then (ingestion.ts): the marker stays.
        try { markResumeEndLinks(db, dbPath, sessionId, promptId) } finally { db.close() }
      } catch { /* the fork's next events link it as they would */ }
    }
  }
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
