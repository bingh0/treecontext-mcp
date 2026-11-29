/**
 * Makes `killed-on-another-host/treecontext.db`: a store this build's own
 * hooks wrote for the recorded session `session-killed-with-workflow-running`
 * (Claude Code 2.1.328: a workflow of 3 subagents, the client killed, no end
 * event), up to the line before the next session starts, with every one of
 * its hooks run under `unshare -r --uts` after `hostname other-machine`: a
 * user namespace and a host-name namespace of this machine's kernel, in which
 * `os.hostname()` reads "other-machine". The hooks write the session's
 * registration as they always do, its host column included; nothing in the
 * store is written or edited by hand. The test that reads the store never
 * unshares: it reads the committed file.
 *
 * From the repository root, after `npm run build`:
 *   npx tsx tests/fixtures/installs/other-host/make-other-host-store.ts
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openCaptureWorld, drainStaging, type CaptureWorld } from '../../../journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientStandInScript } from '../../../journal/standins.js'

const HOST = 'other-machine'
const here = dirname(fileURLToPath(import.meta.url))
const target = join(here, 'killed-on-another-host', 'treecontext.db')

const defers: Array<() => unknown> = []
const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
await openCaptureWorld(w)

const events = recordedSession('2.1.328', 'session-killed-with-workflow-running.ndjson')
const start = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
const next = events.findIndex((e) => e['session_id'] !== events[start]!['session_id'])

// The client stand-in is a node process at Claude Code's npm entry path that
// runs the hook as its child and exits: the recorded client is then gone, as
// a killed client's is. It runs inside the namespace, so its host is the
// namespace's.
const standIn = clientStandInScript("const r = require('node:child_process').spawnSync(process.argv[2], process.argv.slice(3), { stdio: 'inherit' }); process.exit(r.status === null ? 1 : r.status)")
const wrapper = ['unshare', '-r', '--uts', 'sh', '-c', `hostname ${HOST} && exec "$0" "$@"`, process.execPath, standIn]
// Every event of the killed session, the start included, each hook under the other host name. The replay appends node and the hook's arguments after the wrapper, so the stand-in is the hook's parent.
replayRecordedSession(w, events, { lines: (l) => l < next, wrapper })
await drainStaging(w)
await w.store!.close()

const check = new DatabaseSync(w.dbPath!, { readOnly: true })
try {
  const s = check.prepare("SELECT session_id, host, pid, ended FROM session_registry WHERE agent_id = ''").all() as Array<{ session_id: string; host: string | null; pid: number | null; ended: string | null }>
  if (s.length !== 1 || s[0]!.host !== HOST || s[0]!.pid === null || s[0]!.ended !== null) throw new Error(`not the store wanted: ${JSON.stringify(s)}`)
} finally { check.close() }

mkdirSync(dirname(target), { recursive: true })
if (existsSync(target)) unlinkSync(target)
const db = new DatabaseSync(w.dbPath!)
try { db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`) } finally { db.close() }
for (const f of defers.splice(0).reverse()) await f()
console.log(`other-host: ${target}`)
