/**
 * A measurement, not a test (unit 18's review, point 2): what one tie pass
 * costs over a store holding N old starters with an open call each and N
 * old workers. Run by hand: `npx tsx tests/helpers/tie-cost.ts 5000`.
 */
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'
import { tieWorkerStarts, noteStartingCall } from '../../src/worker-starts.js'

const N = Number(process.argv[2] ?? 5000)
const T = 1_790_000_000
const dir = mkdtempSync(join(tmpdir(), 'tc-tie-cost-'))
const path = join(dir, 'treecontext.db')
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
await store.close()
const db = new DatabaseSync(path)
const sub = db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run, worker_calls) VALUES (?, ?, 'workflow-subagent', ?, ?, ?)")
const wk = db.prepare(`INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, run, parent_session, parent_declared) VALUES (?, 'worker', 'r', ?, 'worker', ?, 'p', '{"id":"p"}')`)
db.exec('BEGIN')
for (let i = 0; i < N; i++) {
  const at = T - 10_000 + i
  sub.run(`s${i}`, `a${i}`, at, 'wf', JSON.stringify([{ call: `c${i}`, at, began: at - 1, invocations: [{ run: `w${i % 7}`, role: 'r', key: null, noKey: false, parent: null, expanded: [] }], workers: [], background: true, detaches: true, failed: false }]))
  wk.run(`worker-${String(i).padStart(16, '0')}`, at + 0.5, `w${(i + 3) % 7}`)
}
db.exec('COMMIT')
let t0 = performance.now()
tieWorkerStarts(db as never, T)
const first = performance.now() - t0
db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run) VALUES ('fresh', 'af', 'workflow-subagent', ?, 'wf')").run(T)
t0 = performance.now()
noteStartingCall(db as never, { sessionId: 'fresh', agentId: 'af', call: { call: 'cf', at: T + 1, began: T, invocations: [{ run: 'wx', role: 'r', key: null, noKey: false, parent: null, expanded: [] }], workers: [], background: true, detaches: true, failed: false } })
const later = performance.now() - t0
console.log(JSON.stringify({ N, firstPassMs: Math.round(first), laterPassMs: Math.round(later * 10) / 10 }))
db.close()
rmSync(dir, { recursive: true, force: true })
