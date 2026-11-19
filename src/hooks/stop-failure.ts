/**
 * StopFailure hook (D607, D647): Claude Code's failure event, fired in
 * place of a stop when a turn ends on an error of the client's service or
 * the model's refusal, the main agent's or a subagent's (a subagent's
 * carries its `agent_id` and `agent_type`; recorded at 2.1.327:
 * `model_not_found`, with `last_assistant_message`). Held as the client
 * sent it (hooks/held-event.ts), and acted on in the same transaction
 * (subagent-endings.ts actOnFailure): the subagent it names is settled at
 * once as ended with no stop event, the client's stated error kept as the
 * client's; a failure naming no subagent leaves one row in the main
 * agent's lane and settles nothing.
 */
import { parseHookInput, isDirectInvocation } from './shared.js'
import { holdEvent } from './held-event.js'
import { STOP_FAILURE_KIND } from '../persistence/held-events.js'
import { actOnFailure } from '../subagent-endings.js'
import { dbg } from '../debug.js'

export function main(preParsed?: Record<string, unknown>): void {
  holdEvent((preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>, STOP_FAILURE_KIND, 'stop-failure', (db, e) => {
    const done = actOnFailure(db, { sessionId: e.sessionId, agentId: e.agentId ?? null, agentType: e.agentType ?? null, payload: e.payload, receivedAt: e.receivedAt })
    dbg('hook:stop-failure', 'acted on', { done, agentId: e.agentId ?? null })
  })
  process.exit(0)
}

if (isDirectInvocation(import.meta.url)) main()
