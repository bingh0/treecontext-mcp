/**
 * journal-workflow-continuity, unit fx13-clear (debt round 5, 2026-11-28).
 *
 * A /restart (D789 amending D603, D604; D889 "as at a /restart"): the
 * client's resume start under the same session id with no session end
 * before it (D614's probe; step C of terminal-clear-stop-restart, 2.1.327,
 * line 99). Its agent still has its conversation, so the start hands it no
 * re-orientation: no line of the lane's thread, no chapter summary, no
 * bookmark, no developer turn, no snapshot line. The Givens and the When are
 * the fx8 file's (restartableSession, restartFires); these are the Thens
 * that read what the start emitted.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { hookJson } from '../capture-harness.js'
import { sql } from './journal-workflow-continuity-ends.steps.js'
import { type Fx8World } from './journal-workflow-continuity-fx8.steps.js'

/** The start answered, live: its sign names the store it journals into. */
function startAnswered(w: Fx8World): void {
  const out = w.fxRestart?.out ?? []
  const signs = out.map((o) => hookJson(o)?.['systemMessage']).filter((m): m is string => typeof m === 'string')
  expect(signs.some((m) => m.includes('this session journals into store')), `the restart's start answered: ${JSON.stringify(out).slice(0, 400)}`).toBe(true)
}

/** The words of a re-orientation, any of its lines (checkpoints.ts
 *  selfLines, shared.ts buildRehydrationPayload, the /clear packet). */
const REORIENTING = [
  /re-orients on/, /starts fresh/, /starts from the brief/, /chapter summary/i, /bookmark/i,
  /Snapshot #/, /No prior snapshot/, /Recent user messages/, /Continuation from prior context/, /Recent developer turns/i,
]

export const workflowContinuityFx13ClearDefiner = (reg: Registry<Fx8World>): void => {
  reg.define(/^the context the session-start hook emits after the restart carries no re-orientation packet$/, (w: Fx8World) => {
    startAnswered(w)
    const ctx = w.fxRestart!.context
    for (const re of REORIENTING) expect(ctx, `the restart's context: ${ctx.slice(0, 400)}`).not.toMatch(re)
    // The thread it would re-orient on is in the store: the last turn before the restart.
    const last = w.fxRestart!.lastPrompt.slice(0, 40)
    expect(sql(w, 'SELECT 1 FROM nodes WHERE content LIKE ?', `%${last}%`).length, 'the last turn is in the journal').toBeGreaterThan(0)
    expect(ctx).not.toContain(last)
  })

  reg.define(/^the context the session-start hook emits after the restart carries 0 chapter summaries, 0 bookmarks and 0 recent developer turns$/, (w: Fx8World) => {
    startAnswered(w)
    const ctx = w.fxRestart!.context
    // The chapter and the bookmark the store holds, by their text and their ids.
    const marks = sql<{ id: string; content: string }>(w, "SELECT node_id AS id, content FROM nodes WHERE content LIKE 'chapter fx8:%' OR content LIKE 'bookmark fx8:%'")
    expect(marks).toHaveLength(2)
    for (const m of marks) {
      expect(ctx).not.toContain(m.content.slice(0, 40))
      expect(ctx).not.toContain(m.id)
    }
    // The developer's turns the journal holds, none of them in the context.
    const turns = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE source_label = 'auto-capture' AND json_extract(metadata_json, '$.role') = 'user'")
    expect(turns.length, 'developer turns are in the journal').toBeGreaterThan(0)
    for (const t of turns) expect(ctx).not.toContain(String(t.content).slice(0, 40))
    for (const re of [/chapter summary/i, /bookmark/i, /re-orients on/, /Recent user messages/]) expect(ctx).not.toMatch(re)
  })
}
