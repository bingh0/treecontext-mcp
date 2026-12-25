import { parseHookInput, resolveDbPath, writeSnapshot, isDirectInvocation, payloadWriter } from './shared.js'
import { dbg } from '../debug.js'

export function main(preParsed?: Record<string, unknown>) {
  try {
    const input = preParsed ?? parseHookInput()
    const sessionId = input.session_id
    const cwd = input.cwd

    dbg('hook:pre-compact', 'invoked', { sessionId: sessionId ?? null, cwd: cwd ?? null })

    // D1883: a subagent's compaction (Claude Code from 2.1.323 names the
    // subagent in the event, under the session's id) leaves no recovery note:
    // the note is the session's, for the next fresh start in its lane, and
    // the session still holds its conversation. The subagent goes on from the
    // client's summary, which the PostCompact hook keeps.
    if (payloadWriter(input).agentId !== undefined) {
      dbg('hook:pre-compact', 'a subagent\'s compaction — no recovery note', { sessionId: sessionId ?? null })
    } else if (sessionId) {
      const dbPath = resolveDbPath(cwd)
      const queries = [
        "current active plan and next steps",
        "recent decisions and their rationale",
        "what was I working on in the current task"
      ]
      writeSnapshot(dbPath, sessionId, queries)
      dbg('hook:pre-compact', 'snapshot written', { sessionId })
    }
  } catch (error) {
    if (error instanceof Error) {
      console.error(`[treecontext-hook] pre-compact error: ${error.message}`)
    }
  }
  process.exit(0)
}


const isMain = isDirectInvocation(import.meta.url)
if (isMain) main()
