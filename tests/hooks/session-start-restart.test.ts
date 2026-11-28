/**
 * D789 (amending D603), D889, D614: a /restart (a resume start under the
 * same session id, with no session end recorded before it) hands the agent
 * no re-orientation lines; every other resume keeps them (D373, D908). The
 * second half is the guard: a /restart branch that swallowed an ordinary
 * resume turns these red. The real hook (main) over a real store; the
 * session's end through the session-end hook's own act (actOnSessionEnd).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'path'
import os from 'os'
import * as shared from '../../src/hooks/shared.js'
import { main } from '../../src/hooks/session-start.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { runMigrations } from '../../src/persistence/migrations.js'
import { actOnSessionEnd, isRestartStart, settleGoneSession, SESSION_GONE } from '../../src/session-ends.js'

/** The words of the lane's own line (checkpoints.ts selfLines). */
const SELF_LINE = /re-orients on the main lane's own thread/

describe('SessionStart at a /restart and at a resume', () => {
  let dir: string
  let dbPath: string
  let stdout: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-restart-'))
    dbPath = path.join(dir, 'treecontext.db')
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    runMigrations(db, { migrate: true })
    db.close()
    vi.spyOn(shared, 'resolveDbPath').mockReturnValue(dbPath)
    stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  /** One start of the hook; what it handed the agent. */
  function start(sessionId: string, source: string): string {
    stdout.mockClear()
    vi.spyOn(shared, 'parseHookInput').mockReturnValue({ session_id: sessionId, cwd: '/tmp', source })
    main()
    for (const call of stdout.mock.calls) {
      const out = JSON.parse(String(call[0])) as { hookSpecificOutput?: { additionalContext?: string }; systemMessage?: string }
      expect(out.systemMessage ?? '', 'the start answered').toContain('this session journals into store')
      return out.hookSpecificOutput?.additionalContext ?? ''
    }
    throw new Error('the start printed nothing')
  }

  function endSession(sessionId: string, reason: string): void {
    const db = new DatabaseSync(dbPath)
    try {
      actOnSessionEnd(db as never, { sessionId, payload: JSON.stringify({ session_id: sessionId, hook_event_name: 'SessionEnd', reason }), receivedAt: Date.now() / 1000 })
      expect(db.prepare("SELECT ended FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId), 'the end is recorded').not.toEqual({ ended: null })
    } finally { db.close() }
  }

  it('a startup gets the lane line (the control: the line this file looks for is given)', () => {
    expect(start('s-a', 'startup')).toMatch(SELF_LINE)
  })

  it('a /restart (a resume under the same id with no end before it) gets no re-orientation lines', () => {
    start('s-r', 'startup')
    const ctx = start('s-r', 'resume')
    expect(ctx).not.toMatch(SELF_LINE)
    expect(ctx).not.toMatch(/Snapshot #|No prior snapshot/)
  })

  it('D908 guard: a resume after the session ended by an exit gets its lines', () => {
    start('s-e', 'startup')
    endSession('s-e', 'prompt_input_exit')
    const ctx = start('s-e', 'resume')
    expect(ctx).toMatch(SELF_LINE)
    expect(ctx).toMatch(/No prior snapshot/)
  })

  it('D908 guard: a resume of a session a later start found gone (its client\'s process no longer runs) gets its lines', () => {
    start('s-g', 'startup')
    const db = new DatabaseSync(dbPath)
    try {
      // The write a later session's start makes when it finds this one gone
      // (D528): the registration's own tuple, judged as it stands. The
      // test's start records no client process, so one is put in the row.
      db.prepare("UPDATE session_registry SET host = 'testhost', pid = 4242 WHERE session_id = 's-g' AND agent_id = ''").run()
      const row = db.prepare("SELECT host, pid, proc_start AS start, proc_start_token AS token, proc_ns AS ns, COALESCE(resumed_at, started_at) AS life FROM session_registry WHERE session_id = 's-g' AND agent_id = ''").get() as { host: string | null; pid: number; start: number | null; token: string | null; ns: string | null; life: number }
      expect(settleGoneSession(db as never, { session: 's-g', ...row }, { noticingSession: 's-later', at: Date.now() / 1000 }), 'found gone and settled').toBe(true)
      expect(db.prepare("SELECT ended FROM session_registry WHERE session_id = 's-g' AND agent_id = ''").get()).toEqual({ ended: SESSION_GONE })
    } finally { db.close() }
    const ctx = start('s-g', 'resume')
    expect(ctx).toMatch(SELF_LINE)
    expect(ctx).toMatch(/No prior snapshot/)
  })

  it('D908 guard: a resume of a session the store never registered gets its lines', () => {
    expect(start('s-new', 'resume')).toMatch(SELF_LINE)
  })

  it('D908 guard: the resume reopens the session, so a /restart in its second life gets none, and a resume after its second end gets them again', () => {
    start('s-2', 'startup')
    endSession('s-2', 'prompt_input_exit')
    expect(start('s-2', 'resume')).toMatch(SELF_LINE)
    expect(start('s-2', 'resume')).not.toMatch(SELF_LINE)
    endSession('s-2', 'other')
    expect(start('s-2', 'resume')).toMatch(SELF_LINE)
  })

  it('only a resume is read as a /restart: a startup, a /clear or a compaction never is', () => {
    start('s-k', 'startup')
    const db = new DatabaseSync(dbPath)
    try {
      expect(isRestartStart(db as never, 's-k', 'resume')).toBe(true)
      for (const source of ['startup', 'clear', 'compact', 'fork']) expect(isRestartStart(db as never, 's-k', source)).toBe(false)
      expect(isRestartStart(db as never, 'never-seen', 'resume')).toBe(false)
    } finally { db.close() }
  })
})
