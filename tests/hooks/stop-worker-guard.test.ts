/**
 * The Stop hook's guard at a worker's stop (D295, D163; finding B-2.2 of
 * the outside review of area B). A stop whose session is a worker's lane
 * reads the worker's state on the guard's connection (stop-worker.ts
 * workerAtStopOf). When that read throws after the lane was found, the
 * stop is a worker's still: a headless worker is never asked for a
 * bookmark, whatever its interval says.
 *
 * The worker is registered by the ticket door's own act (FlatStore
 * startWorker), its turn staged as the prompt hook stages it; the read's
 * failure is injected (the real causes, a transient WAL lock or a corrupt
 * row, cannot be made to land between the lane read and the next).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { redirectHome } from '../helpers/home.js'

const cleanups: Array<() => void> = []
afterEach(() => { vi.doUnmock('../../src/hooks/stop-worker.js'); vi.restoreAllMocks(); vi.resetModules(); for (const f of cleanups.splice(0).reverse()) f() })

async function workerPastItsInterval(): Promise<{ root: string; dbPath: string }> {
  const root = mkdtempSync(join(tmpdir(), 'tc-stop-worker-guard-'))
  const restore = redirectHome(root)
  cleanups.push(() => { restore(); rmSync(root, { recursive: true, force: true }) })
  const { resolveDbPath, writeStaging } = await import('../../src/hooks/shared.js')
  const { FlatStore } = await import('../../src/flat-store.js')
  const { openNodeSqlite } = await import('../../src/persistence/node-sqlite.js')
  const { readTicket, mintTicket } = await import('../../src/ticket.js')
  const { writeCheckpointInterval } = await import('../../src/checkpoints.js')
  const dbPath = resolveDbPath(root)
  mkdirSync(dirname(dbPath), { recursive: true })
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
  const reading = readTicket(mintTicket({ run: 'r1', key: 'k', role: 'builder', parent: { id: 'p1' } }))
  s.startWorker({ reading, prompt: 'go', sessionId: 'cc-w', host: hostname() })
  await s.close()
  const db = new DatabaseSync(dbPath)
  try { writeCheckpointInterval(db as never, { rounds: 1, minutes: null }, 'test') } finally { db.close() }
  writeStaging(dbPath, { sessionId: 'cc-w', role: 'user', content: 'go on', timestamp: Date.now() / 1000 })
  return { root, dbPath }
}

async function stopOutput(root: string): Promise<string> {
  const out: string[] = []
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => { out.push(String(chunk)); return true })
  vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
  const { main } = await import('../../src/hooks/stop.js')
  await main({ hook_event_name: 'Stop', session_id: 'cc-w', cwd: root, last_assistant_message: 'the tests pass', stop_hook_active: false, transcript_path: join(root, 'none.jsonl') })
  vi.restoreAllMocks()
  return out.join('')
}

describe('a worker\'s stop whose worker read fails (B-2.2)', () => {
  it('B-2.2: a worker whose lane was found is never asked for a bookmark when its worker read throws', async () => {
    const { root, dbPath } = await workerPastItsInterval()
    vi.doMock('../../src/hooks/stop-worker.js', () => ({ workerAtStopOf: () => { throw new Error('the worker read failed') } }))
    const out = await stopOutput(root)
    expect(out).not.toMatch(/"decision":"block"/)
    // The stop's own row is captured as for any stop.
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      expect(db.prepare("SELECT content FROM staging WHERE session_id = 'cc-w' AND role = 'assistant'").all()).toEqual([{ content: 'the tests pass' }])
    } finally { db.close() }
  })

  it('control: the same stop with no worker lane is asked for its bookmark', async () => {
    const { root, dbPath } = await workerPastItsInterval()
    const db = new DatabaseSync(dbPath)
    try { db.prepare("DELETE FROM session_registry WHERE session_id = 'cc-w'").run() } finally { db.close() }
    const out = await stopOutput(root)
    expect(out).toMatch(/"decision":"block"/)
  })
})
