/**
 * The two spellings of a worker's run (D1004, D507, D531), on registry rows
 * written by hand: the up-walk `workflowRunOfStarter` (a lane's run, through
 * the ties) and `startersOfRun` (the lanes whose open starting calls close at
 * a run's result). The recorded replays are in worker-ties.test.ts; these
 * rows pin the branches those replays do not reach: the parent a ticket
 * declares where no call was tied, the client session linked to a worker, a
 * worker's own open call closed at its run's result, and a tie cycle.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { workflowRunOfStarter } from '../src/persistence/leg-registry.js'
import { startersOfRun } from '../src/worker-starts.js'
// esbuild through its JS API, not node_modules/.bin/esbuild: on Windows .bin holds
// a .cmd, a .ps1 and an extensionless sh script, and CreateProcess starts none of
// them (ENOENT), so the whole file failed in setup there.
import { buildSync } from 'esbuild'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

async function store(): Promise<DatabaseSync> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-wtr-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  await (await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })).close()
  return new DatabaseSync(path)
}
const subagent = (db: DatabaseSync, agent: string, run: string): void => {
  db.prepare("INSERT INTO session_registry(session_id, agent_id, started_at, workflow_run) VALUES ('S1', ?, 1, ?)").run(agent, run)
}
const worker = (db: DatabaseSync, id: string, o: { startedBy?: string; parent?: string; clients?: string[]; calls?: boolean }): void => {
  db.prepare("INSERT INTO session_registry(session_id, agent_id, kind, started_at, started_by, parent_session, client_sessions, worker_calls) VALUES (?, 'worker', 'worker', 2, ?, ?, ?, ?)")
    .run(id, o.startedBy ?? null, o.parent ?? null, o.clients ? JSON.stringify(o.clients.map((c) => ({ id: c, linkedBy: 'session-start hook', at: 3 }))) : null, o.calls ? JSON.stringify([{ call: 'c1', at: 4 }]) : null)
}

describe('a worker\'s run is read through its ties (D1004)', () => {
  it('a worker no call was tied to is in the run of the lane its ticket declares as its parent (D531)', async () => {
    const db = await store()
    try {
      subagent(db, 'agent-a', 'R')
      worker(db, 'w1', { parent: 'agent-a' })
      expect(workflowRunOfStarter(db as never, 'w1')).toBe('R')
    } finally { db.close() }
  })
  it('a client session linked to a worker is in that worker\'s run', async () => {
    const db = await store()
    try {
      subagent(db, 'agent-a', 'R')
      worker(db, 'w1', { startedBy: 'agent-a', clients: ['client-1'] })
      expect(workflowRunOfStarter(db as never, 'client-1')).toBe('R')
    } finally { db.close() }
  })
  it('a worker placed by its ticket alone closes its own open starting call at the run\'s result, and a worker of another run does not', async () => {
    const db = await store()
    try {
      subagent(db, 'agent-a', 'R')
      subagent(db, 'agent-b', 'X')
      worker(db, 'w1', { parent: 'agent-a', calls: true })
      worker(db, 'w2', { parent: 'agent-b', calls: true })
      expect(startersOfRun(db as never, 'R')).toEqual([{ sessionId: 'w1', agentId: 'worker' }])
    } finally { db.close() }
  })
  it('a tie cycle written by hand ends with no run (the walk is run in a child process with a short timeout, so a loop that never ends fails fast)', async () => {
    const db = await store()
    const dir = dirs[dirs.length - 1]!
    try {
      worker(db, 'w1', { startedBy: 'w2' })
      worker(db, 'w2', { startedBy: 'w1' })
    } finally { db.close() }
    const bundle = join(dir, 'leg-registry.mjs')
    buildSync({ entryPoints: [resolve('src/persistence/leg-registry.ts')], bundle: true, format: 'esm', platform: 'node', target: 'node24', outfile: bundle, logLevel: 'error' })
    const script = join(dir, 'walk.mjs')
    writeFileSync(script, `import { DatabaseSync } from 'node:sqlite'\nimport { workflowRunOfStarter } from './leg-registry.mjs'\nconst db = new DatabaseSync(${JSON.stringify(join(dir, 'treecontext.db'))}, { readOnly: true })\nprocess.stdout.write(JSON.stringify(workflowRunOfStarter(db, 'w1')))\n`)
    const child = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 5000 })
    expect(child.error, 'the walk did not end').toBeUndefined()
    expect(child.stdout).toBe('null')
  }, 20000)
})
