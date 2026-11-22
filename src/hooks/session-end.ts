/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held as the client sent it
 * (hooks/held-event.ts) and acted on in the same transaction
 * (session-ends.ts actOnSessionEnd): the session's own registration has its
 * end recorded with the reason, and an exit stops its workflows with it.
 */
import { parseHookInput, isDirectInvocation, resolveDbPath } from './shared.js'
import { forgetForkMarkers, markForkTell, awaitsPromptPath } from './fork-event.js'
import { existsSync, rmSync } from 'node:fs'
import { markMovedFromLink } from '../fork-owner.js'
import { forksOf } from '../persistence/fork-links.js'
import { openHookDb } from './shared.js'
import { holdEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/held-events.js'
import { actOnSessionEnd } from '../session-ends.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  const input = (preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>
  const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
  const dbPath = (() => { try { return resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined) } catch { return null } })()
  await holdEvent(input, SESSION_END_KIND, 'session-end', { act: actOnSessionEnd })
  if (sessionId !== null && dbPath !== null) {
    // F9's caveat: the fork pre-step's markers of an ended session go with it.
    try { forgetForkMarkers(dbPath, sessionId, { keepAwaitsPrompt: input['reason'] === 'clear' }) } catch { /* left beside the store */ }
    // F7, D905, K6: a /branch's original ends with the reason "resume"; a
    // fork its end upgraded to a branch (the fork's start ran first, its
    // prompt id waiting) is told its line at its next prompt, and the
    // link's moved-from markers are written. Only an end whose prompt id a
    // fork's start left waiting beside the store opens the store for it,
    // once, after the end's own hold: every other end costs one stat.
    const promptId = input['prompt_id']
    if (input['reason'] === 'resume' && typeof promptId === 'string' && promptId !== '' && existsSync(awaitsPromptPath(dbPath, promptId))) {
      try {
        const db = openHookDb(dbPath, { timeoutMs: 200 })
        let matched = false
        try {
          for (const f of forksOf(db as never, sessionId)) {
            if (f.link.promptId !== promptId || f.link.kind !== 'branch') continue
            matched = true
            markMovedFromLink(dbPath, f.link)
            if (f.link.upgraded?.includes('when that end landed after the fork\'s start') === true) markForkTell(dbPath, f.session)
          }
        } finally { db.close() }
        // An end held through an outage upgrades at its replay: the marker stays.
        if (matched) rmSync(awaitsPromptPath(dbPath, promptId), { force: true })
      } catch { /* the fork's next events link it as they would */ }
    }
  }
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
