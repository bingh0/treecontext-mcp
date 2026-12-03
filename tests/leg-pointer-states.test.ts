/**
 * D1363: the line legPointerFor tells beside a leg's return when the store
 * holds no summary row of it, over each state its registration can be in
 * (review6-return.md N-5: two of the three lines were read by no test).
 * Each state is made by the product's own functions on a migrated store:
 *  - live, nothing handed back: "has not stopped yet", the row not written;
 *  - live, its hand-back held (recordReply): the row, these words, written
 *    at its stop;
 *  - stopped (retireSubagent) with no summary row: it left none;
 *  - settled with no stop (settleSubagent, `ended` set, `stopped_at` null):
 *    it left none, never "has not stopped yet" (a leg settled is not going).
 * D1765: a leg its own first stop retired (retireLeg 'retired') that the
 * client sent back, holding the hand-back it made after that stop
 * (recordReply's leg clause): its summary, these words, is written at its
 * stop; a settled leg's hand-back is still refused, and a second hand-back
 * on a leg already holding one (the review's N2), and a hand-back after the
 * stop of a leg in a workflow run (N3).
 * The line names no row id in any of them.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { FlatStore } from '../src/flat-store.js'
import { registerSelf, registerSubagent, retireSubagent, type GitSelf } from '../src/persistence/session-registry.js'
import { registerSubagentLeg, retireLeg } from '../src/persistence/leg-registry.js'
import { recordReply, settleSubagent } from '../src/subagent-endings.js'
import { legPointerFor } from '../src/hooks/post-tool-door.js'

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** A migrated store holding one briefed builder leg, live, of run r1, key
 *  "build", with no summary row; `state` then puts its registration in one
 *  of the states. Returns the line told beside its return. */
async function lineFor(state: (db: DatabaseSync) => void): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-legptr-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  await s.close()
  const db = new DatabaseSync(path)
  try {
    registerSelf(db as never, 'S1', MAIN, 100)
    registerSubagent(db as never, 'S1', 'a-builder', 'builder', MAIN, 110)
    registerSubagentLeg(db as never, { sessionId: 'S1', agentId: 'a-builder', role: 'builder' }, { run: 'r1', key: 'build', keySrc: 'own', checkpointer: 'builder' }, { at: 110 })
    state(db)
    const reg = db.prepare("SELECT stopped_at, ended, reply FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get()
    expect(reg, 'the leg has no registration').toBeDefined()
  } finally { db.close() }
  return legPointerFor(path, 'S1', 'a-builder')
}

const AT = 'writer "builder", run "r1", key "build"'
const WHO = 'the builder leg of the run "r1" (agent a-builder)'
const LEFT_NONE = `treecontext: ${WHO} left no summary row in the store; its key lookup says how it ended.`

describe('D1363: the line beside a leg\'s return with no summary row, by its registration\'s state', () => {
  it('a leg that has not stopped and handed back nothing: its summary row is not written yet', async () => {
    const line = await lineFor(() => {})
    expect(line).toBe(`treecontext: ${WHO} has not stopped yet and its summary row is not written yet (${AT}).`)
  })

  it('a leg that handed back and has not stopped: the row, these words, is written at its stop', async () => {
    const line = await lineFor((db) => {
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { tool: 'SubagentHandback', text: 'the build is done', cut: null }, 120)).toBe(true)
    })
    expect(line).toBe(`treecontext: ${WHO} handed back this report before its own stop: its summary row, these words, is not written yet; it is written at its stop (${AT}); fetch it then with treecontext_export.`)
  })

  it('a leg that stopped and left no summary row: it left none, its key lookup saying how it ended', async () => {
    const line = await lineFor((db) => { expect(retireSubagent(db as never, 'S1', 'a-builder', 130)).toBe(true) })
    expect(line).toBe(LEFT_NONE)
  })

  it('a leg settled with no stop of its own: it left none, never "has not stopped yet"', async () => {
    const line = await lineFor((db) => {
      expect(settleSubagent(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { at: 130, by: 'test' })).toBe(true)
      const r = db.prepare("SELECT stopped_at, ended FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get() as { stopped_at: number | null; ended: string | null }
      expect(r.stopped_at).toBeNull()
      expect(r.ended).not.toBeNull()
    })
    expect(line).toBe(LEFT_NONE)
  })
})

describe('D1765: a leg its own first stop retired, sent back to hand back its report', () => {
  const REPORT = { tool: 'SubagentHandback', text: 'REPORT-TEXT: login looks fine.', cut: null }
  it('holds the hand-back made after that stop, and the line says its summary, these words, is written at its stop', async () => {
    const line = await lineFor((db) => {
      expect(retireLeg(db as never, { sessionId: 'S1', agentId: 'a-builder' }, 'retired', 130)).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, REPORT, 140)).toBe(true)
      // One reply held: a second hand-back on it is refused.
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { ...REPORT, text: 'again' }, 150)).toBe(false)
      const r = db.prepare("SELECT stopped_at, ended, reply FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get() as { stopped_at: number; ended: string; reply: string }
      expect([r.stopped_at, r.ended, JSON.parse(r.reply).text]).toEqual([130, 'retired', REPORT.text])
    })
    expect(line).toBe(`treecontext: ${WHO} handed back this report after its first stop and has not stopped again: its summary row, these words, is not written yet; it is written at its stop (${AT}); fetch it then with treecontext_export.`)
  })

  // The review's N2: the leg clause's `reply IS NULL`. A leg holding the
  // hand-back it made after its first stop keeps that one: a second
  // hand-back before its second stop is refused (C4 of the notes, "whose
  // reply is empty"). Unlike a plain subagent before its one stop, whose
  // later hand-back replaces the earlier (the clause before D1765's).
  it('a second hand-back before the leg\'s second stop is refused: the first one held is the one its stop reads', async () => {
    const line = await lineFor((db) => {
      expect(retireLeg(db as never, { sessionId: 'S1', agentId: 'a-builder' }, 'retired', 130)).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, REPORT, 140)).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { ...REPORT, text: 'a second report' }, 145)).toBe(false)
      const r = db.prepare("SELECT reply, reply_at FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get() as { reply: string; reply_at: number }
      expect([JSON.parse(r.reply).text, r.reply_at]).toEqual([REPORT.text, 140])
    })
    expect(line).toContain('handed back this report after its first stop and has not stopped again')
  })

  // The review's N3: the leg clause's "of no workflow". A workflow's lane
  // whose own stop retired it is never sent back to a reader of its
  // hand-back (T5: subagent-stop takes the after-hand-back path only for a
  // lane of no workflow), so its hand-back after that stop is refused, as
  // is a lane that waits to learn whether it is a workflow's.
  it('a leg in a workflow run, or waiting to learn whether it is a workflow\'s, refuses a hand-back after its own stop', async () => {
    for (const place of ["workflow_run = 'wf-1'", 'workflow_wait = 1']) {
      const line = await lineFor((db) => {
        expect(retireLeg(db as never, { sessionId: 'S1', agentId: 'a-builder' }, 'retired', 130)).toBe(true)
        db.prepare(`UPDATE session_registry SET ${place} WHERE session_id = 'S1' AND agent_id = 'a-builder'`).run()
        expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, REPORT, 140), place).toBe(false)
        const r = db.prepare("SELECT reply, ended FROM session_registry WHERE session_id = 'S1' AND agent_id = 'a-builder'").get() as { reply: string | null; ended: string }
        expect([r.reply, r.ended], place).toEqual([null, 'retired'])
      })
      expect(line, place).not.toContain('handed back this report')
    }
  })

  it('a structured reply after a leg\'s stop is still refused (the hand-back tool alone)', async () => {
    const line = await lineFor((db) => {
      expect(retireLeg(db as never, { sessionId: 'S1', agentId: 'a-builder' }, 'retired', 130)).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { tool: 'StructuredOutput', text: '{}', cut: null }, 140)).toBe(false)
    })
    expect(line).toBe(LEFT_NONE)
  })

  it('a leg settled by something other than its own stop refuses a hand-back after it, and left none', async () => {
    const line = await lineFor((db) => {
      expect(settleSubagent(db as never, { sessionId: 'S1', agentId: 'a-builder' }, { at: 130, by: 'test' })).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, REPORT, 140)).toBe(false)
    })
    expect(line).toBe(LEFT_NONE)
  })

  it('a leg cut (a signal\'s ending, never its own stop) refuses a hand-back after it, and left none', async () => {
    const line = await lineFor((db) => {
      expect(retireLeg(db as never, { sessionId: 'S1', agentId: 'a-builder' }, 'cut', 130)).toBe(true)
      expect(recordReply(db as never, { sessionId: 'S1', agentId: 'a-builder' }, REPORT, 140)).toBe(false)
    })
    expect(line).toBe(LEFT_NONE)
  })
})
