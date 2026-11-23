import { expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, utimesSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { recordedSession } from './journal/standins.js'
import { listedWorkflowTasksOf, noteListedTasks, workflowLaunchOf } from '../src/workflow-runs.js'
import { insertHeldEvent } from '../src/persistence/held-events.js'
import { LeaseClient } from '../src/persistence/leases.js'
import { registerSubagent } from '../src/persistence/session-registry.js'
import { markWaiting } from '../src/workflow-runs.js'

const fault = vi.hoisted(() => ({ shortWrite: false, zeroWrite: false, onWrite: null as null | (() => void), during: null as null | (() => void) }))
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, writeSync(fd: number, data: string | Buffer, ...rest: number[]) {
    const text = typeof data === 'string' ? data : data.toString('utf8')
    if (fault.during && text.startsWith('{"version":1')) { const f = fault.during; fault.during = null; f() }
    if (text.startsWith('{"version":1') && fault.zeroWrite) return 0
    if (text.includes('"held_events"') && fault.shortWrite) {
      fault.shortWrite = false
      // the first call takes 50 bytes only; the caller must write the rest
      return typeof data === 'string' ? fs.writeSync(fd, data.slice(0, 50)) : fs.writeSync(fd, data, rest[0] ?? 0, Math.min(50, rest[1] ?? data.length))
    }
    const n = (fs.writeSync as (...a: unknown[]) => number)(fd, data, ...rest)
    if (fault.onWrite && text.includes('whose session is no row')) { const f = fault.onWrite; fault.onWrite = null; f() }
    return n
  } }
})

async function withStore(work: (store: FlatStore, path: string, archive: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'C-archive-'))
  const path = join(dir, 'journal.db')
  const archive = join(dir, 'archive')
  const store = await FlatStore.open({ database: openNodeSqlite(path), ownsDatabase: true,
    maxSessions: 1, retentionInterval: 1_000_000, archiveDir: archive })
  try {
    for (const [id, at] of [['S1', 100], ['S2', 200]] as const) {
      await store.insert('turn of ' + id, { createdAt: at, metadata: { session_id: id, source: 'auto-capture', role: 'user' } })
    }
    work(store, path, archive)
  } finally {
    fault.shortWrite = false
    fault.zeroWrite = false
    await store.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

it('D953: a short archive write is completed: the archive is whole and valid before S1 and its held event are deleted', async () => {
  await withStore((store, path, archive) => {
    const end = recordedSession('2.1.328', 'main-turn-refused.ndjson').find(e => e.hook_event_name === 'SessionEnd')!
    expect(end).toBeDefined()
    insertHeldEvent(store.store.database, { kind: 'session-end', sessionId: 'S1',
      payload: JSON.stringify({ ...end, session_id: 'S1' }), receivedAt: 101 })
    fault.shortWrite = true
    expect(store.retentionSweep().evicted).toBe(1)
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('SELECT id FROM held_events').all()).toEqual([])
      expect(db.prepare("SELECT node_id FROM nodes WHERE session_key='S1' AND source_label='auto-capture'").all()).toEqual([])
      expect(db.prepare("SELECT node_id FROM nodes WHERE json_extract(metadata_json,'$._archive_held_events')=1").all()).toHaveLength(1)
      const bytes = readFileSync(join(archive, readdirSync(archive)[0]!))
      expect(bytes.length).toBeGreaterThan(50)
      expect(JSON.parse(bytes.toString()).held_events).toHaveLength(1)
    } finally { db.close() }
  })
})

it('D953: an archive that cannot be written whole leaves every row in place and no archive file', async () => {
  await withStore((store, path, archive) => {
    const end = recordedSession('2.1.328', 'main-turn-refused.ndjson').find(e => e.hook_event_name === 'SessionEnd')!
    insertHeldEvent(store.store.database, { kind: 'session-end', sessionId: 'S1',
      payload: JSON.stringify({ ...end, session_id: 'S1' }), receivedAt: 101 })
    fault.zeroWrite = true
    expect(() => store.retentionSweep()).toThrow(/could not be written whole/)
    fault.zeroWrite = false
    const db = new DatabaseSync(path)
    try {
      expect(db.prepare('SELECT id FROM held_events').all()).toHaveLength(1)
      expect(db.prepare("SELECT node_id FROM nodes WHERE session_key='S1' AND source_label='auto-capture'").all()).toHaveLength(1)
      expect(readdirSync(archive)).toEqual([])
    } finally { db.close() }
  })
})

it('D954: a launch another connection relists between the archive and the delete stays, and the archive that is kept does not hold it', async () => {
  await withStore((store, path, archive) => {
    const rec = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const payload = rec.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'Workflow')!
    const launch = workflowLaunchOf(payload.tool_name, payload.tool_response)!
    const list = rec.find(e => e.hook_event_name === 'Stop' && listedWorkflowTasksOf(e)?.includes(launch.taskId!))!
    const db = new DatabaseSync(path)
    const beforeDelete = vi.spyOn(LeaseClient.prototype, 'renewStrict')
    try {
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at,unlisted_at,unlisted_by) VALUES(?,?,'S1',80,90,'Stop')").run(launch.taskId!, launch.run)
      const query = db.prepare('SELECT unlisted_at FROM workflow_launches WHERE task_id=?')
      beforeDelete.mockImplementationOnce(() => {
        expect(readdirSync(archive)).toContain('S1.json')
        noteListedTasks(db, 'S1', listedWorkflowTasksOf(list)!, Date.now() / 1000, 'Stop')
        expect(query.get(launch.taskId!)).toMatchObject({ unlisted_at: null })
        return true
      })
      expect(store.retentionSweep().evicted).toBe(1)
      expect(query.get(launch.taskId!)).toMatchObject({ unlisted_at: null })
      expect(readdirSync(archive)).toEqual(['S1.json'])
      expect(JSON.parse(readFileSync(join(archive, 'S1.json'), 'utf8')).workflow_launches).toBeUndefined()
    } finally { beforeDelete.mockRestore(); db.close() }
  })
})

it('D954: the stranded sweep leaves a launch relisted between its archive and its delete, and keeps its marks for the next sweep', async () => {
  await withStore((store, path, archive) => {
    const rec = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const payload = rec.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'Workflow')!
    const launch = workflowLaunchOf(payload.tool_name, payload.tool_response)!
    const list = rec.find(e => e.hook_event_name === 'Stop' && listedWorkflowTasksOf(e)?.includes(launch.taskId!))!
    const db = new DatabaseSync(path)
    try {
      const old = Date.now() / 1000 - 40 * 86_400
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at,unlisted_at,unlisted_by) VALUES(?,?,'ghost',?,?,'Stop')").run(launch.taskId!, launch.run, old, old + 10)
      fault.onWrite = () => { noteListedTasks(db, 'ghost', listedWorkflowTasksOf(list)!, Date.now() / 1000, 'Stop') }
      store.retentionSweep()
      expect(db.prepare('SELECT unlisted_at FROM workflow_launches WHERE task_id=?').get(launch.taskId!)).toMatchObject({ unlisted_at: null })
      expect(readdirSync(archive).filter(f => f.startsWith('held-unplaced'))).toEqual([])
      expect(db.prepare("SELECT value FROM store_config WHERE key='held_stranded_swept_at'").get()).toBeUndefined()
    } finally { fault.onWrite = null; db.close() }
  })
})

it('D955: an insert whose swept archive cannot be written returns its row, which is in the store; a direct sweep still throws', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'C-archive-'))
  const path = join(dir, 'journal.db')
  const store = await FlatStore.open({ database: openNodeSqlite(path), ownsDatabase: true, maxSessions: 1, retentionInterval: 2, archiveDir: join(dir, 'archive') })
  try {
    await store.insert('turn of S1', { createdAt: 100, metadata: { session_id: 'S1', source: 'auto-capture', role: 'user' } })
    fault.zeroWrite = true
    const r = await store.insert('turn of S2', { createdAt: 200, metadata: { session_id: 'S2', source: 'auto-capture', role: 'user' } })
    expect(r.nodeId).toBeTruthy()
    const db = new DatabaseSync(path)
    try { expect(db.prepare('SELECT node_id FROM nodes WHERE node_id = ?').all(r.nodeId)).toHaveLength(1) } finally { db.close() }
    expect(() => store.retentionSweep()).toThrow(/could not be written whole/)
  } finally { fault.zeroWrite = false; await store.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('D953: a write that fails partway leaves nothing at the archive name or beside it, and a success leaves only the archive', async () => {
  await withStore((store, _path, archive) => {
    fault.zeroWrite = true
    expect(() => store.retentionSweep()).toThrow()
    fault.zeroWrite = false
    expect(readdirSync(archive)).toEqual([])
    expect(store.retentionSweep().evicted).toBe(1)
    expect(readdirSync(archive)).toEqual(['S1.json'])
  })
})

it('D954: a run that goes awaited between the archive and the delete, its launch row unchanged, keeps the launch', async () => {
  await withStore((store, path, _archive) => {
    const rec = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const payload = rec.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'Workflow')!
    const launch = workflowLaunchOf(payload.tool_name, payload.tool_response)!
    const db = new DatabaseSync(path)
    const beforeDelete = vi.spyOn(LeaseClient.prototype, 'renewStrict')
    try {
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at,unlisted_at,unlisted_by) VALUES(?,?,'S1',80,90,'Stop')").run(launch.taskId!, launch.run)
      beforeDelete.mockImplementationOnce(() => {
        const self = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
        registerSubagent(db as never, 'S1', 'w1', 'reviewer', self, 100)
        expect(markWaiting(db as never, 'S1', 'w1', 101, [launch.run])).toBe(true)
        return true
      })
      store.retentionSweep()
      expect(db.prepare('SELECT task_id FROM workflow_launches WHERE task_id=?').all(launch.taskId!)).toHaveLength(1)
    } finally { beforeDelete.mockRestore(); db.close() }
  })
})

it('D953: while the archive is being written nothing is at its final name', async () => {
  await withStore((store, _path, archive) => {
    let seen: string[] | null = null
    fault.during = () => { seen = readdirSync(archive) }
    expect(store.retentionSweep().evicted).toBe(1)
    expect(seen).not.toBeNull()
    expect(seen!).not.toContain('S1.json')
    expect(readdirSync(archive)).toEqual(['S1.json'])
  })
})

it('D954: a launch whose row changed between the archive and the delete, and stays eligible, is not deleted with a stale archive', async () => {
  await withStore((store, path, archive) => {
    const rec = recordedSession('2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const payload = rec.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'Workflow')!
    const launch = workflowLaunchOf(payload.tool_name, payload.tool_response)!
    const db = new DatabaseSync(path)
    const beforeDelete = vi.spyOn(LeaseClient.prototype, 'renewStrict')
    try {
      db.prepare("INSERT INTO workflow_launches(task_id,run,session_id,launched_at,unlisted_at,unlisted_by) VALUES(?,?,'S1',80,90,'Stop')").run(launch.taskId!, launch.run)
      beforeDelete.mockImplementationOnce(() => { db.prepare('UPDATE workflow_launches SET unlisted_at = 95 WHERE task_id = ?').run(launch.taskId!); return true })
      store.retentionSweep()
      expect(db.prepare('SELECT task_id FROM workflow_launches WHERE task_id=?').all(launch.taskId!)).toEqual([])
      const kept = JSON.parse(readFileSync(join(archive, readdirSync(archive).find(f => f.endsWith('.json'))!), 'utf8'))
      expect(kept.workflow_launches[0].unlisted_at).toBe(95)
    } finally { beforeDelete.mockRestore(); db.close() }
  })
})

it('D953: at the start of a sweep a temp archive file older than an hour is removed and a younger one is left', async () => {
  await withStore((store, _path, archive) => {
    mkdirSync(archive, { recursive: true })
    const old = join(archive, 'S9.json.tmp-1-aaaaaaaa'), young = join(archive, 'S8.json.tmp-1-bbbbbbbb')
    writeFileSync(old, 'x'); writeFileSync(young, 'x')
    const t = Date.now() / 1000
    utimesSync(old, t - 7200, t - 7200); utimesSync(young, t - 600, t - 600)
    store.retentionSweep()
    expect(readdirSync(archive).sort()).toEqual(['S1.json', 'S8.json.tmp-1-bbbbbbbb'])
  })
})

it('D955: a failing sweep after inserts warns once on the warning channel for an error code and archive directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'C-archive-'))
  const path = join(dir, 'journal.db')
  const store = await FlatStore.open({ database: openNodeSqlite(path), ownsDatabase: true, maxSessions: 1, retentionInterval: 1, archiveDir: join(dir, 'archive') })
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await store.insert('turn of S1', { createdAt: 100, metadata: { session_id: 'S1', source: 'auto-capture', role: 'user' } })
    fault.zeroWrite = true
    await store.insert('turn of S2', { createdAt: 200, metadata: { session_id: 'S2', source: 'auto-capture', role: 'user' } })
    await store.insert('turn of S3', { createdAt: 300, metadata: { session_id: 'S3', source: 'auto-capture', role: 'user' } })
    const lines = spy.mock.calls.filter(c => String(c[0]).includes('retention sweep after an insert failed'))
    expect(lines).toHaveLength(1)
  } finally { spy.mockRestore(); fault.zeroWrite = false; await store.close(); rmSync(dir, { recursive: true, force: true }) }
})
