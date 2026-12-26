/**
 * PostCompact hook (D1640, R3 of the fence's design): Claude Code's event
 * at the end of a compaction, whose payload carries the client's own
 * summary of the compacted conversation (`compact_summary`). That summary
 * is staged here as ONE row, kind `compaction-summary`, role `assistant`,
 * at the event's moment. The session's own names no agent; the drain stamps
 * it `claude-code` (ingestion.ts, CLIENT_KINDS), and a default search finds
 * it, every hit saying whose it is (D1617).
 *
 * A subagent's compaction names the subagent (Claude Code from 2.1.323), and
 * its summary is staged with that agent, as the subagent's other events are,
 * so the drain files it in the subagent's own lane (D1905). A client below
 * names no one and the summary reads as the session's, a known limit.
 * A ticket-door worker's names no agent either and is staged as a session's own;
 * the drain knows the worker by its session (D1912).
 *
 * One fact per event (D1641): nothing here looks for, joins or updates the
 * summarizer's own SubagentStop, which stays a fenced `client-side-call`
 * beside it (D1612); no state is kept between events and nothing is
 * locked. The same event delivered again stages the same text in the same
 * session, and the store keeps one row however late it comes (D1784, D1909,
 * flat-store.ts `compactionSummaryHeld`: the lane's summary of that text,
 * no time limit). An empty or missing summary stages nothing.
 *
 * Claude Code only: Codex CLI's PostCompact carries no summary and its
 * block wires none (codex-hooks.ts); a Codex command that reaches this hook
 * anyway stages nothing.
 *
 * An event of a session that waits beside the store (an outage, a store
 * below this build's schema, an earlier event of its session still
 * waiting: door-wait.ts) waits whole, and this build's drain replays it at
 * its moment (door-replay.ts `post-compact`). A store that refuses the
 * row's own write keeps the event whole the same way (admission.ts).
 */
import { parseHookInput, payloadWriter, resolveDbPath, writeStaging, isDirectInvocation } from './shared.js'
import { STORE_SAFETY_CAP, activeIndexCap } from '../persistence/capture-constants.js'
import { COMPACTION_SUMMARY_KIND } from '../persistence/session-registry.js'
import { isCodexHook } from './hook-client.js'
import { eventNowSec } from './replay-context.js'
import { outageWaitOf, admitsByWrite } from './door-wait.js'
import { admitByWrite, takeAdmissionRefusal } from './admission.js'
import { dbg } from '../debug.js'

/** The summary a PostCompact payload carries, or null where it carries
 *  none (missing, not a string, or only white space). */
export function compactSummaryOf(input: Record<string, unknown>): string | null {
  const s = input['compact_summary']
  return typeof s === 'string' && s.trim() !== '' ? s : null
}

/** Stage the event's summary as its one row, at `at` (the event's moment,
 *  live or replayed). Nothing for a payload with no summary. */
export function stageCompactionSummary(input: Record<string, unknown>, at: number): void {
  const summary = compactSummaryOf(input)
  if (summary === null) {
    dbg('hook:post-compact', 'no compact_summary in the payload — nothing to capture')
    return
  }
  const capped = summary.substring(0, STORE_SAFETY_CAP)
  // The subagent's id alone says the summary is a subagent's: a session
  // started with `--agent` carries an agent type on its own events (D1881).
  const writer = payloadWriter(input)
  writeStaging(resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined), {
    sessionId: typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null,
    role: 'assistant', content: capped, timestamp: at, priority: 1,
    indexLen: Math.min(activeIndexCap('assistant'), capped.length),
    kind: COMPACTION_SUMMARY_KIND,
    ...(writer.agentId !== undefined ? writer : {}),
  })
}

export async function main(preParsed?: Record<string, unknown>): Promise<void> {
  try {
    const input = (preParsed ?? parseHookInput() ?? {}) as Record<string, unknown>
    // Codex CLI is left as it was: its block wires no PostCompact.
    if (isCodexHook()) { process.exit(0); return }
    const sessionId = typeof input['session_id'] === 'string' && input['session_id'] !== '' ? input['session_id'] : null
    const at = eventNowSec()
    dbg('hook:post-compact', 'invoked', { sessionId, trigger: input['trigger'] ?? null })
    if (compactSummaryOf(input) === null) {
      dbg('hook:post-compact', 'no compact_summary in the payload — nothing to capture')
      process.exit(0)
      return
    }
    const dbPath = resolveDbPath(typeof input['cwd'] === 'string' ? input['cwd'] : undefined)
    if (sessionId !== null) {
      const wait = outageWaitOf(dbPath, sessionId)
      if (wait !== null) {
        const { waitAtDoor } = await import('./door-hold.js')
        waitAtDoor(dbPath, input, { hook: 'post-compact', shape: 'whole', at, wait })
        process.exit(0)
        return
      }
      if (admitsByWrite()) admitByWrite()
    }
    try {
      stageCompactionSummary(input, at)
    } finally {
      const refusal = takeAdmissionRefusal()
      if (refusal !== null && sessionId !== null) {
        try { (await import('./door-hold.js')).holdAtOutage(dbPath, input, { hook: 'post-compact', at, refusal }) } catch { /* the exit code stays 0 */ }
      }
    }
  } catch (error) {
    if (error instanceof Error) console.error(`[treecontext-hook] post-compact error: ${error.message}`)
  }
  process.exit(0)
}

const isMain = isDirectInvocation(import.meta.url)
if (isMain) void main()
