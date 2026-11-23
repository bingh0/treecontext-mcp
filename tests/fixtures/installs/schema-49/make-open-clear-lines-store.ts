/**
 * Makes `open-clear-lines/treecontext.db`: a store written at schema 49 by
 * the build of commit 71e09c5 (the last before migration 050), with /clear
 * lines whose work is still open. Run from a checkout of that commit's
 * `src` (`git archive 71e09c5 src | tar -x -C <dir>`, its node_modules
 * linked), with `tsx`: `tsx make-open-clear-lines-store.ts <dir> <out.db>`.
 * Every row is written by that build's own functions (FlatStore,
 * registerSelf, recordSessionProcess, recordSessionLink, registerSubagent,
 * actOnSessionEnd); the client process is given by a probe (host "host", a
 * start moment of 1) since no real client runs. Nothing names a path,
 * user or machine.
 */
import { DatabaseSync } from 'node:sqlite'
import { join, resolve } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const [srcDir, out] = process.argv.slice(2) as [string, string]
const at = (p: string): string => resolve(srcDir, 'src', p)
const { FlatStore } = await import(at('flat-store.ts'))
const { openNodeSqlite } = await import(at('persistence/node-sqlite.ts'))
const { registerSelf, registerSubagent } = await import(at('persistence/session-registry.ts'))
const { recordSessionLink } = await import(at('checkpoints.ts'))
const { recordSessionProcess, actOnSessionEnd } = await import(at('session-ends.ts'))
const { maxSupportedVersion } = await import(at('persistence/migrations/index.ts'))
if (maxSupportedVersion !== 49) throw new Error(`not a schema 49 build: ${maxSupportedVersion}`)

const dir = mkdtempSync(join(tmpdir(), 'tc-at49-'))
const path = join(dir, 'treecontext.db')
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
const where = { worktree: null, branch: null, cwd: '/x', toplevel: null, commonDir: null }
const probe = { host: () => 'host', exists: () => true, startMoment: () => 1 }
const db = new DatabaseSync(path)
const start = (id: string, t: number, pid: number | null, source = 'startup'): void => {
  registerSelf(db, id, where, t, 49)
  if (pid !== null) recordSessionProcess(db, id, pid, { probe, recordable: () => true, at: t, source })
}
const launch = (session: string, task: string, t: number): void => { store.openWorkflowRun({ sessionId: session, launch: { run: `run-${task}`, taskId: task, label: null, transcriptDir: null }, at: t }) }
const clear = (from: string, t: number): void => actOnSessionEnd(db, { sessionId: from, payload: JSON.stringify({ reason: 'clear' }), receivedAt: t })
// S: one process throughout; a live workflow carried across the /clear, and
// a launch of S1 that landed after the link.
start('S1', 1, 702); launch('S1', 's_pre', 5); registerSubagent(db, 'S1', 'w1', 'workflow-subagent', where, 6)
clear('S1', 9); start('S2', 10, 702, 'clear'); recordSessionLink(db, 'S2', 'S1'); launch('S1', 's_late', 12)
// B: B1 resumed in another process (803) after B2 began in its own (802).
start('B1', 1, 801); launch('B1', 'b_pre', 5)
clear('B1', 9); start('B2', 10, 802, 'clear'); recordSessionLink(db, 'B2', 'B1')
start('B1', 15, 803, 'resume'); launch('B1', 'b_post', 20)
// C: sessions from before beta.5, no process recorded.
start('C1', 1, null); launch('C1', 'c_pre', 5)
clear('C1', 9); start('C2', 10, null); recordSessionLink(db, 'C2', 'C1'); launch('C1', 'c_post', 20)
db.close()
await store.close()
const v = new DatabaseSync(path)
v.exec(`VACUUM INTO '${resolve(out).replace(/'/g, "''")}'`)
v.close()
rmSync(dir, { recursive: true, force: true })
