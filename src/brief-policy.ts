/**
 * Briefs and the agent types a workflow's subagents report (D502, D532,
 * D534, D505; features/journal-workflow-briefs.feature).
 *
 * A default workflow subagent reports the type "workflow-subagent", the same
 * for every default subagent of every workflow, so a brief addressed to it
 * cannot reach only the subagents meant: it is refused at the write, and one
 * stored before beta.5 is kept as written and no longer handed out. A brief
 * for a built-in type (`general-purpose`, `Explore`, `Plan`) is kept, with
 * one line on its reach. A brief in effect is never in effect unseen: the
 * packet, the status and the doctor each name it, with its age and when it
 * was last handed out (read from the legs that took it, no row of its own).
 *
 * The role's name rests on a name the client never promised (D504).
 */
import { WORKFLOW_SUBAGENT_AGENT_TYPE } from './persistence/session-registry.js'
import { briefsNotHandedOut, allBriefsInEffect, type BriefRecord, type RunReadHandle } from './runs.js'

/** The role every default subagent of every workflow shares. */
export const CATCH_ALL_BRIEF_ROLE = WORKFLOW_SUBAGENT_AGENT_TYPE

/** The built-in types of D534 (the client's hook reference names them); a
 *  type the client adds later draws no line until this list is updated. */
export const BUILT_IN_AGENT_TYPES: readonly string[] = ['general-purpose', 'Explore', 'Plan']

/** How a workflow's subagents are briefed (said in the refusal, and in the
 *  readers' line on a brief no longer handed out). */
export const BRIEF_A_WORKFLOW_THROUGH_A_NAMED_TYPE =
  'A workflow\'s subagents are briefed through a named agent type: give the workflow\'s subagents a custom agent type of their own and address the brief to that type.'

export const CATCH_ALL_BRIEF_REFUSAL =
  `A brief addressed to the role "${CATCH_ALL_BRIEF_ROLE}" is refused and nothing was stored: that role is every default subagent of every workflow, `
  + 'so a brief for it cannot reach only the subagents meant. ' + BRIEF_A_WORKFLOW_THROUGH_A_NAMED_TYPE

/** Thrown by the store at the write; the tool turns it into a refusal reply. */
export class BriefRefusedError extends Error {
  constructor() {
    super(CATCH_ALL_BRIEF_REFUSAL)
    this.name = 'BriefRefusedError'
  }
}

/** The one line on the reach of a brief for a built-in type, or null. */
export function builtInReachLine(role: string): string | null {
  if (!BUILT_IN_AGENT_TYPES.includes(role)) return null
  return `\`${role}\` is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed; a custom agent type reaches only its own.`
}

const roleWords = (role: string): string => (BUILT_IN_AGENT_TYPES.includes(role) ? `\`${role}\`` : `"${role}"`)

const DAY = 86_400

/** Whole days between two moments, never negative. */
const daysBetween = (nowSec: number, thenSec: number): number => Math.max(0, Math.floor((nowSec - thenSec) / DAY))
const daysAgo = (n: number): string => `${n} day${n === 1 ? '' : 's'} ago`

/**
 * The moment each brief was last handed out: the newest start of a leg
 * that took it (the registry's `brief_id`, or one of an ambiguous start's
 * candidates). A brief no leg took reads null. No row is written at a
 * hand-out, so the reading cannot disagree with what the registry holds.
 */
export function lastHandedOutOf(db: RunReadHandle, briefs: BriefRecord[]): Map<string, number | null> {
  const out = new Map<string, number | null>()
  for (const b of briefs) out.set(b.nodeId, null)
  let rows: Array<{ brief_id: string | null; key_candidates: string | null; started_at: number }> = []
  try {
    rows = db.prepare(
      `SELECT brief_id, key_candidates, started_at FROM session_registry WHERE brief_id IS NOT NULL OR key_candidates IS NOT NULL`,
    ).all() as typeof rows
  } catch { return out } // a store below the legs' schema hands no brief out
  for (const r of rows) {
    const ids = new Set<string>()
    if (r.brief_id) ids.add(r.brief_id)
    if (r.key_candidates) {
      try { for (const c of JSON.parse(r.key_candidates) as Array<{ briefId?: string | null }>) if (c.briefId) ids.add(c.briefId) } catch { /* damaged candidates name none */ }
    }
    for (const id of ids) if (out.has(id) && (out.get(id) === null || r.started_at > out.get(id)!)) out.set(id, r.started_at)
  }
  return out
}

/**
 * The lines every reader of briefs shows (D505, D532): each brief in effect
 * with its role, run and key, when it was written and when it was last
 * handed out, and that closing its run ends it; each stored brief no longer
 * handed out, named as such with the way to brief a workflow. Empty when
 * the store holds neither.
 */
export function briefLines(db: RunReadHandle, treeId: number | null, nowSec: number): string[] {
  const live = allBriefsInEffect(db, treeId)
  const aside = briefsNotHandedOut(db, treeId)
  if (live.length === 0 && aside.length === 0) return []
  const handed = lastHandedOutOf(db, live)
  const lines: string[] = []
  for (const b of live) {
    const last = handed.get(b.nodeId) ?? null
    lines.push(
      `Brief in effect: role ${roleWords(b.role)}, run "${b.run}", key "${b.key}", written ${daysAgo(daysBetween(nowSec, b.createdAt))}, `
      + `${last === null ? 'never handed out' : `last handed out ${daysAgo(daysBetween(nowSec, last))}`}. `
      + `Closing the run "${b.run}" ends the brief${BUILT_IN_AGENT_TYPES.includes(b.role) ? ` for ${roleWords(b.role)}` : ''}.`,
    )
  }
  for (const b of aside) {
    lines.push(
      `Brief no longer handed out: role "${b.role}", run "${b.run}", key "${b.key}", written ${daysAgo(daysBetween(nowSec, b.createdAt))}; `
      + `it is addressed to every default subagent of every workflow, so it is kept as written and handed to none. ${BRIEF_A_WORKFLOW_THROUGH_A_NAMED_TYPE}`,
    )
  }
  return lines
}
