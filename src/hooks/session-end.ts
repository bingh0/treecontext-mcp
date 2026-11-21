/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held as the client sent it
 * (hooks/held-event.ts) and acted on in the same transaction
 * (session-ends.ts actOnSessionEnd): the session's own registration has its
 * end recorded with the reason, and an exit stops its workflows with it.
 */
import { parseHookInput, isDirectInvocation, resolveDbPath } from './shared.js'
import { forgetForkMarkers, markMovedFrom } from './fork-event.js'
import { holdEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/held-events.js'
import { actOnSessionEnd } from '../session-ends.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  const input = (preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>
  await holdEvent(input, SESSION_END_KIND, 'session-end', { act: actOnSessionEnd })
  // F9's caveat: the fork pre-step's markers of an ended session go with it.
  if (typeof input['session_id'] === 'string' && input['session_id'] !== '') {
    try { forgetForkMarkers(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), input['session_id']) } catch { /* left beside the store */ }
    // D904: a /branch ends its original with the reason "resume"; its late
    // events then look for the session that owns its moved work.
    if (input['reason'] === 'resume') {
      try { markMovedFrom(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), input['session_id']) } catch { /* acts under its own id */ }
    }
  }
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
