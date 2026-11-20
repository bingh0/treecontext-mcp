/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held as the client sent it
 * (hooks/held-event.ts) and acted on in the same transaction
 * (session-ends.ts actOnSessionEnd): the session's own registration has its
 * end recorded with the reason, and an exit stops its workflows with it.
 */
import { parseHookInput, isDirectInvocation } from './shared.js'
import { holdEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/held-events.js'
import { actOnSessionEnd } from '../session-ends.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  await holdEvent((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, SESSION_END_KIND, 'session-end', { act: actOnSessionEnd })
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
