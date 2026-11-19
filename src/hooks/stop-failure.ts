/**
 * StopFailure hook (D607, D647): Claude Code's failure event, fired in
 * place of a stop when a turn ends on an error of the client's service or
 * the model's refusal, the main agent's or a subagent's (a subagent's
 * carries its `agent_id` and `agent_type`; recorded at 2.1.327:
 * `model_not_found`, with `last_assistant_message`). Held as the client
 * sent it and acted on in the same transaction, through the hooks door
 * (hooks/held-event.ts, FlatStore.landHeldEvent): the subagent it names is
 * settled at once as ended with no stop event, the client's stated error
 * kept as the client's; a failure naming no subagent is the store's row in
 * the main agent's lane and settles nothing.
 */
import { parseHookInput, isDirectInvocation } from './shared.js'
import { holdEvent } from './held-event.js'
import { STOP_FAILURE_KIND } from '../persistence/held-events.js'

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  await holdEvent((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, STOP_FAILURE_KIND, 'stop-failure', { viaStore: true })
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) void main()
