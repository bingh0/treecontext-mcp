/**
 * The Claude Code hook events a client must be new enough for (D1821).
 *
 * A settings file that names an event the client does not know opens each
 * interactive session of that client with a warning dialog ("Unknown hook
 * event ... was ignored", the hooks reference on PreSkillShellCommand, read
 * 2026-12-24), so install writes such an event only where the client found
 * has it, read as the idle-compaction key's floor is read
 * (idle-compaction.ts): the `claude` on PATH, by its `--version`.
 *
 * A version that cannot be read (no `claude` on PATH, as with the editor
 * extension alone, or a slow start past the probe's limit) follows what that
 * key does then: nothing is written. An entry already there is left there, so
 * one slow start never takes out a working hook. The builder's choice, put to
 * the owner in docs/build/beta.6/u23-interrupt.md.
 */
import { compareTriples, parseClaudeVersion } from './idle-compaction.js'

/** The first Claude Code release with the event (the hooks reference: "Requires Claude Code v2.1.335 or later"). */
export const INTERRUPT_EVENT = 'Interrupt'
export const INTERRUPT_FLOOR = '2.1.335'

export type EventSupport = 'unreadable' | 'below-floor' | 'has-it'

export function interruptSupport(version: string | null): EventSupport {
  const v = parseClaudeVersion(version)
  if (v === null) return 'unreadable'
  return compareTriples(v, INTERRUPT_FLOOR) < 0 ? 'below-floor' : 'has-it'
}

/** Whether install leaves the event wired in a settings file: `held`, the
 *  file holds treecontext's entry for it now. */
export function wiresInterrupt(version: string | null, held: boolean): boolean {
  const support = interruptSupport(version)
  return support === 'has-it' || (support === 'unreadable' && held)
}

const LOST = 'a turn you interrupt, and a call it stops, leave nothing in the journal'

/** Install's line where the event is not simply wired; null where it is. */
export function interruptInstallLine(version: string | null, held: boolean, dryRun: boolean): string | null {
  const support = interruptSupport(version)
  if (support === 'has-it') return null
  if (support === 'below-floor') {
    const did = held ? (dryRun ? 'would be taken out' : 'taken out') : 'not written'
    return `  hooks: ${INTERRUPT_EVENT} ${did}: Claude Code ${parseClaudeVersion(version)} has no such event and would warn about it at every start; ${LOST}. It comes with ${INTERRUPT_FLOOR}: upgrade, then run install again`
  }
  return held
    ? `  hooks: ${INTERRUPT_EVENT} left as it was: Claude Code's version could not be read (no \`claude\` on PATH that answers), and a Claude Code older than ${INTERRUPT_FLOOR} warns about it at every start`
    : `  hooks: ${INTERRUPT_EVENT} not written: Claude Code's version could not be read (no \`claude\` on PATH that answers), and one older than ${INTERRUPT_FLOOR} would warn about it at every start; ${LOST}`
}

export interface InterruptRow { status: 'ok' | 'warn'; detail: string; fix?: string }

/** Doctor's row where the event's state is not told by the capture-events
 *  row; null for a client that has the event (that row then names it when it
 *  is missing). `fix` is the install command that clears the warning. */
export function interruptRow(version: string | null, held: boolean, fix: string): InterruptRow | null {
  const support = interruptSupport(version)
  if (support === 'has-it') return null
  if (support === 'below-floor') {
    const named = `Claude Code ${parseClaudeVersion(version)} has no ${INTERRUPT_EVENT} event`
    return held
      ? { status: 'warn', detail: `${named}, and the settings name it, so this client warns "Unknown hook event" at every start; install takes it out`, fix }
      : { status: 'ok', detail: `${named}, so ${LOST}; it comes with ${INTERRUPT_FLOOR}, then run install again` }
  }
  return {
    status: 'ok',
    detail: `Claude Code's version could not be read, so whether it has the ${INTERRUPT_EVENT} event (from ${INTERRUPT_FLOOR}) is not known; `
      + (held ? 'the event is wired, and install leaves it so' : `the event is not wired, so ${LOST}; install writes it once \`claude --version\` answers`),
  }
}
