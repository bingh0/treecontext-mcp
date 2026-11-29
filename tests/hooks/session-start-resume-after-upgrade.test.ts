/**
 * Round 9 (fx19-sessions), from the gate-2 probes of areas B-sessions and
 * D-words: D1560.
 *
 * D1260 / D789: a resume under the same id "with no session end recorded
 * before it" is read as a /restart and handed no re-orientation line. The
 * CHANGELOG: "every other resume keeps its lines ... A resume after an exit
 * ... gets its lines as before (D908)".
 *
 * A session that beta.4 registered has no end recorded, whatever happened
 * to it: beta.4 wired no session-end hook and recorded no end of a session. Nor
 * has a session that was started before `treecontext install --force` and
 * exited after it (a running session reads its hooks only when it starts,
 * so its exit ran no session-end hook). Both exited; both are resumed.
 *
 * The real hook (main) over a store the published beta.4 build wrote
 * (tests/fixtures/installs/0.1.0-beta.4), migrated by this build.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import { DatabaseSync } from 'node:sqlite'
import path from 'path'
import os from 'os'
import { fileURLToPath } from 'node:url'
import * as shared from '../../src/hooks/shared.js'
import { main } from '../../src/hooks/session-start.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { runMigrations } from '../../src/persistence/migrations.js'

const FIXTURES = ['unnamed-runs/runs-7-named-5', 'sessions-40'].map((d) => fileURLToPath(new URL(`../fixtures/installs/0.1.0-beta.4/${d}/treecontext.db`, import.meta.url)))
/** The words of the lane's own line (checkpoints.ts selfLines). */
const SELF_LINE = /re-orients on the main lane's own thread/

for (const FIXTURE of FIXTURES) describe(`D1560: a resume after the upgrade of a session beta.4 registered (${path.basename(path.dirname(FIXTURE))})`, () => {
  let dir: string
  let dbPath: string
  let stdout: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate2-restart-'))
    dbPath = path.join(dir, 'treecontext.db')
    fs.copyFileSync(FIXTURE, dbPath)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = openNodeSqlite(new DatabaseSync(dbPath))
    runMigrations(db, { migrate: true })
    db.close()
    vi.spyOn(shared, 'resolveDbPath').mockReturnValue(dbPath)
    stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  function start(sessionId: string, source: string): string {
    stdout.mockClear()
    vi.spyOn(shared, 'parseHookInput').mockReturnValue({ session_id: sessionId, cwd: '/tmp', source })
    main()
    for (const call of stdout.mock.calls) {
      const out = JSON.parse(String(call[0])) as { hookSpecificOutput?: { additionalContext?: string }; systemMessage?: string }
      return out.hookSpecificOutput?.additionalContext ?? ''
    }
    throw new Error('the start printed nothing')
  }

  const beta4Session = (): string => {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const rows = db.prepare("SELECT session_id, ended FROM session_registry WHERE agent_id = '' ORDER BY started_at LIMIT 1").all() as Array<{ session_id: string; ended: string | null }>
      expect(rows, 'the beta.4 store holds a registered session').toHaveLength(1)
      // What beta.4 left: no end of any session, exited or not.
      expect(rows[0]!.ended).toBeNull()
      return rows[0]!.session_id
    } finally { db.close() }
  }

  it('control: a startup in the upgraded store gets the lane line', () => {
    expect(start('s-new-startup', 'startup')).toMatch(SELF_LINE)
  })

  it('control: a session this store never registered, resumed, gets the lane line', () => {
    expect(start('never-seen', 'resume')).toMatch(SELF_LINE)
  })

  it('a session beta.4 registered (it exited under beta.4, which recorded no end), resumed after the upgrade, gets its lines', () => {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const row = db.prepare("SELECT session_id, ended, pid FROM session_registry WHERE agent_id = '' ORDER BY started_at LIMIT 1").get() as { session_id: string; ended: string | null; pid: number | null }
    const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    db.close()
    console.log('[gate 2 B] the beta.4 registration after the upgrade:', JSON.stringify(row), 'schema', version)
    const ctx = start(row.session_id, 'resume')
    console.log('[gate 2 B] context handed to the resumed beta.4 session:', JSON.stringify(ctx.slice(0, 300)))
    expect(ctx, 'a resume after an exit keeps its lines (CHANGELOG, D908)').toMatch(SELF_LINE)
  })

  it('the same session resumed twice stays an ordinary resume (its started_schema stays empty, a resume never writes it)', () => {
    const id = beta4Session()
    expect(start(id, 'resume')).toMatch(SELF_LINE)
    expect(start(id, 'resume'), 'a resume re-registers the id but never sets started_schema').toMatch(SELF_LINE)
  })
})

describe('D1560: a registry without started_schema reads no resume as a /restart', () => {
  it('a registration with an empty ended and no started_schema column is an ordinary resume', async () => {
    const { isRestartStart } = await import('../../src/session-ends.js')
    const db = new DatabaseSync(':memory:')
    db.exec("CREATE TABLE session_registry (session_id TEXT, agent_id TEXT, ended TEXT)")
    db.exec("INSERT INTO session_registry VALUES ('s', '', NULL)")
    expect(isRestartStart(db as never, 's', 'resume')).toBe(false)
    db.exec('ALTER TABLE session_registry ADD COLUMN started_schema INTEGER')
    expect(isRestartStart(db as never, 's', 'resume'), 'empty started_schema').toBe(false)
    db.exec("UPDATE session_registry SET started_schema = 53")
    expect(isRestartStart(db as never, 's', 'resume'), 'set started_schema and no end').toBe(true)
    db.close()
  })
})
