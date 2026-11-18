/**
 * StopFailure hook (D607, D647): Claude Code's failure event, fired in
 * place of a stop when a turn ends on an error of the client's service or
 * the model's refusal, the main agent's or a subagent's (a subagent's
 * carries its `agent_id` and `agent_type`; recorded at 2.1.327:
 * `model_not_found`, with `last_assistant_message`). Held in staging as the
 * client sent it (hooks/held-event.ts); it settles no subagent and writes
 * no row in a lane yet.
 */
import { parseHookInput, isDirectInvocation } from './shared.js'
import { stageHeldEvent } from './held-event.js'
import { STOP_FAILURE_KIND } from '../persistence/capture-marks.js'

export function main(preParsed?: Record<string, unknown>): void {
  stageHeldEvent((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, STOP_FAILURE_KIND, 'hook:stop-failure')
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) main()
