/**
 * SessionEnd hook (D519, D637): Claude Code's session-end event, carrying
 * the reason the client gave (`clear`, `resume`, `logout`,
 * `prompt_input_exit`, `other`), held in staging as the client sent it
 * (hooks/held-event.ts). It records no end on the session's registration
 * and settles nothing yet.
 */
import { parseHookInput, isDirectInvocation } from './shared.js'
import { stageHeldEvent } from './held-event.js'
import { SESSION_END_KIND } from '../persistence/capture-marks.js'

export function main(preParsed?: Record<string, unknown>): void {
  stageHeldEvent((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, SESSION_END_KIND, 'hook:session-end')
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) main()
