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
import { ageText } from './references.js'
import { FUTURE_SLACK_SECS } from './checkpoints.js'
import { printedName } from './packet-limit.js'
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

/** How long a role, run or key is shown in a brief's line: the names are
 *  written by a client or a model, and one line must not grow with them. */
export const BRIEF_NAME_CHARS = 60

/** A name as a reader shows it, on one line (D1860): whole, or (the packet) cut. */
type Names = (text: string) => string
const whole: Names = (text) => printedName(text)
const clipName: Names = (text) => printedName(text, BRIEF_NAME_CHARS)

/** The room the lines of briefs no longer handed out may take in the packet,
 *  past the lines before them (D643: they never give way to the budget, but
 *  a count of them has no bound of its own, so the lines past this room are
 *  counted in one line). */
export const ASIDE_BRIEFS_PACKET_CHARS = 1500

/** What the packet carries of briefs: the lines that sit with those that never
 *  give way (D643), and the briefs in effect, which give way first (D539). */
export interface PacketBriefs {
  /** Briefs no longer handed out, one line each (the first whole, with the way to brief a workflow). */
  aside: string[]
  /** Each brief in effect, one line each. */
  live: string[]
  /** What the briefs in effect become when they do not fit, or null with none in effect. */
  oneLine: string | null
}

/** When a brief was written: its age, or, where its time is ahead of this
 *  machine's clock by more than the slack the packet allows a sender's
 *  clock (D184), said so and not corrected. */
function writtenWords(nowSec: number, createdAt: number): string {
  return createdAt - nowSec > FUTURE_SLACK_SECS
    ? `${ageText(nowSec, createdAt)} in the future by the writer's clock, shown as written, not corrected`
    : daysAgo(daysBetween(nowSec, createdAt))
}

function liveLine(b: BriefRecord, last: number | null, nowSec: number, names: Names): string {
  const role = roleWords(names(b.role)), run = names(b.run), key = names(b.key)
  return `Brief in effect: role ${role}, run "${run}", key "${key}", written ${writtenWords(nowSec, b.createdAt)}, `
    + `${last === null ? 'never handed out' : `last handed out ${daysAgo(daysBetween(nowSec, last))}`}. `
    + `Closing the run "${run}" ends the brief${BUILT_IN_AGENT_TYPES.includes(b.role) ? ` for ${role}` : ''}.`
}

const asideLine = (b: BriefRecord, nowSec: number, full: boolean, names: Names): string =>
  `Brief no longer handed out: role "${names(b.role)}", run "${names(b.run)}", key "${names(b.key)}", written ${writtenWords(nowSec, b.createdAt)}`
  + (full ? `; it is addressed to every default subagent of every workflow, so it is kept as written and handed to none. ${BRIEF_A_WORKFLOW_THROUGH_A_NAMED_TYPE}` : '.')

/**
 * The lines every reader of briefs shows (D505, D532): each brief in effect
 * with its role, run and key, when it was written and when it was last
 * handed out, and that closing its run ends it; each stored brief no longer
 * handed out, named as such with the way to brief a workflow. Empty when
 * the store holds neither. Names are whole: a developer types the run's
 * name to close it.
 */
export function briefLines(db: RunReadHandle, treeId: number | null, nowSec: number): string[] {
  const live = allBriefsInEffect(db, treeId)
  const aside = briefsNotHandedOut(db, treeId)
  if (live.length === 0 && aside.length === 0) return []
  const handed = lastHandedOutOf(db, live)
  return [
    ...live.map((b) => liveLine(b, handed.get(b.nodeId) ?? null, nowSec, whole)),
    ...aside.map((b) => asideLine(b, nowSec, true, whole)),
  ]
}

/** The briefs as the session-start packet places them (D643, D539, D505). */
export function briefsForPacket(db: RunReadHandle, treeId: number | null, nowSec: number): PacketBriefs {
  const liveRows = allBriefsInEffect(db, treeId)
  const asideRows = briefsNotHandedOut(db, treeId)
  const handed = lastHandedOutOf(db, liveRows)
  const aside: string[] = []
  let used = 0
  for (const [i, b] of asideRows.entries()) {
    const line = asideLine(b, nowSec, i === 0, clipName)
    const rest = asideRows.length - i
    // The line that says how many more is kept inside the room too.
    const more = `…and ${rest - 1} more briefs no longer handed out; the status lists them.`
    if (used + line.length + 1 + (rest > 1 ? more.length + 1 : 0) > ASIDE_BRIEFS_PACKET_CHARS && i > 0) {
      aside.push(`…and ${rest} more brief${rest === 1 ? '' : 's'} no longer handed out; the status lists them.`)
      break
    }
    aside.push(line)
    used += line.length + 1
  }
  const oldest = liveRows.reduce((m, b) => Math.min(m, b.createdAt), Infinity)
  return {
    aside,
    live: liveRows.map((b) => liveLine(b, handed.get(b.nodeId) ?? null, nowSec, clipName)),
    oneLine: liveRows.length === 0 ? null
      : `Briefs in effect: ${liveRows.length}, the oldest written ${daysAgo(daysBetween(nowSec, oldest))}; the status lists them.`,
  }
}

/** The briefs in effect as far as `room` characters hold them: every line, or
 *  when they would not all fit, the one line (kept whatever the room). */
export function liveBriefLinesWithin(b: PacketBriefs, room: number): string[] {
  if (b.oneLine === null) return []
  const total = b.live.reduce((n, l) => n + l.length + 1, 0)
  return total <= room ? b.live : [b.oneLine]
}
