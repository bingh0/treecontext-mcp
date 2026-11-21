/**
 * The hook dispatcher — its own leaf module, NOT part of installer.ts:
 * this is the hot path of every hook fire (five per tool call on an
 * active session), and importing it used to drag the whole 3k-line
 * installer graph (agents registry, TOML codec, lease client) into
 * every capture spawn (F review 2026-08-15).
 */
import { dbg } from '../debug.js'

/**
 * The event's payload, read once here and handed to its hook, after a fork
 * whose origin the journal does not know yet, or whose start it never saw,
 * is linked where this event shows it (hooks/fork-event.ts, D887, D888),
 * and after an event under a session whose open work a link moved is given
 * the session that owns it now (D904, fork-owner.ts: the hook entry, one of
 * its three entry paths; the drain and the held replay are the others).
 */
async function forkLinkedInput(): Promise<Record<string, unknown>> {
  const { parseHookInput } = await import('../hooks/shared.js')
  const input = parseHookInput() as Record<string, unknown>
  if (input !== null && typeof input === 'object') {
    try {
      const { linkForkAtEvent, ownerAtEntry } = await import('../hooks/fork-event.js')
      linkForkAtEvent(input)
      ownerAtEntry(input)
    } catch (err) {
      dbg('hook', 'the fork check failed — the event goes to its hook', { error: String(err) })
    }
  }
  return input
}

export async function dispatchHook(event: string): Promise<void> {
  // Each hook's main() calls process.exit(0) internally, which is the
  // expected behavior — this is a short-lived CLI command, not a library call.
  try {
    switch (event) {
      case 'session-start': {
        const mod = await import('../hooks/session-start.js')
        await mod.main()
        break
      }
      case 'pre-compact': {
        const mod = await import('../hooks/pre-compact.js')
        await mod.main()
        break
      }
      case 'post-tool-use': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/post-tool-use.js')
        await mod.main(input)
        break
      }
      case 'user-prompt-submit': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/user-prompt-submit.js')
        await mod.main(input)
        break
      }
      case 'stop': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/stop.js')
        await mod.main(input)
        break
      }
      case 'subagent-start': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/subagent-start.js')
        await mod.main(input)
        break
      }
      case 'agy': {
        // D413: `hook agy <Event> --client agy`, the event named by the
        // command install wrote, never by the payload.
        const mod = await import('../hooks/agy.js')
        const evt = process.argv[4]
        mod.main(evt && !evt.startsWith('-') ? evt : '')
        break
      }
      case 'subagent-stop': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/subagent-stop.js')
        await mod.main(input)
        break
      }
      case 'session-end': {
        const mod = await import('../hooks/session-end.js')
        await mod.main()
        break
      }
      case 'stop-failure': {
        const input = await forkLinkedInput()
        const mod = await import('../hooks/stop-failure.js')
        await mod.main(input)
        break
      }
      default:
        // Ruling 2026-08-15: capture may be lost for a reason, never for
        // a formality. An event this dispatcher does not know still exits
        // 0 — a hook must never break the agent — but its name lands in
        // the debug log instead of vanishing.
        dbg('hook', 'unknown hook event', { event })
        process.exit(0)
    }
  } catch (err) {
    try {
      dbg('hook', 'hook dispatch failed', { event, error: String(err) })
    } catch { /* the exit code stays 0 regardless */ }
    process.exit(0)
  }
}
