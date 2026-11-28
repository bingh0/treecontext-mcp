// Records the store ./cut-legs/treecontext.db by running the PUBLISHED
// treecontext-mcp@0.1.0-beta.4: its own library (a brief written through
// `FlatStore.writeBrief`) and its own session-start and subagent-start hook
// scripts, against a scratch home and project, fed events of one recorded
// Claude Code session as the client sent them. Nothing in the store is
// written by this build or by hand. See ../README.md.
//
//   node make-cut-legs-store.mjs <path to the installed 0.1.0-beta.4 package>
//
// The session is step B and C of tests/fixtures/claude-code-hooks/2.1.327/
// terminal-clear-stop-restart.ndjson: its session 675f1889 starts (line 27,
// source "clear"), launches a workflow whose three default subagents start
// (lines 65 to 67) and are stopped from the /workflows view, so no stop
// event of theirs ever comes, and the client is restarted (line 99,
// SessionStart source "resume", the same session id). A brief for their role
// is written before they start, so 0.1.0-beta.4 registers each as a leg of
// the brief's run (`kind = 'subagent'`), and at the restart its session-start
// hook retires each leg left live as cut (`ended = 'cut'`, D328 as beta.3
// and beta.4 had it): the only kind of subagent a published build ever
// recorded as cut (a plain subagent was given `stopped_at` instead). Only
// those five events are fed, in file order; beta.4 wires no other event this
// store needs. The one edit to a payload is the replay's own: `cwd` and
// `transcript_path` name the scratch project, as tests/journal/standins.ts
// puts the world's project in a recording's place (the recording reads
// /probe/work).
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync, unlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const pkg = resolve(process.argv[2] ?? '')
if (!existsSync(join(pkg, 'dist', 'index.js'))) throw new Error(`no published package at ${pkg}`)
const version = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version
if (version !== '0.1.0-beta.4') throw new Error(`the package at ${pkg} is ${version}, not 0.1.0-beta.4`)
const here = dirname(fileURLToPath(import.meta.url))
const from = (p) => import(pathToFileURL(join(pkg, p)).href)
const { FlatStore } = await from('dist/index.js')
const { openNodeSqlite } = await from('dist/persistence/node-sqlite.js')

const recording = join(here, '..', '..', 'claude-code-hooks', '2.1.327', 'terminal-clear-stop-restart.ndjson')
const events = readFileSync(recording, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
const SESSION = '675f1889'
const FED = [27, 65, 66, 67, 99]
const fed = FED.map((i) => events[i])
const expectEvent = (e, name, more = {}) => {
  if (e.hook_event_name !== name || !String(e.session_id).startsWith(SESSION)) throw new Error(`line ${events.indexOf(e)} is not the recorded ${name} of ${SESSION}`)
  for (const [k, v] of Object.entries(more)) if (e[k] !== v) throw new Error(`line ${events.indexOf(e)}: ${k} is ${e[k]}, not ${v}`)
}
expectEvent(fed[0], 'SessionStart', { source: 'clear' })
for (const e of fed.slice(1, 4)) expectEvent(e, 'SubagentStart', { agent_type: 'workflow-subagent' })
expectEvent(fed[4], 'SessionStart', { source: 'resume' })
// No stop event of the three ever comes in the recording.
const ids = fed.slice(1, 4).map((e) => e.agent_id)
if (events.some((e) => e.hook_event_name === 'SubagentStop' && ids.includes(e.agent_id))) throw new Error('a stop of the three is recorded')

const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-home-')))
const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-proj-')))
mkdirSync(join(proj, '.git'))
const base = proj.split(/[\\/]/).filter(Boolean).pop().replace(/[^A-Za-z0-9._-]/g, '-')
const dbPath = join(home, '.treecontext', 'stores', `${base}-${createHash('sha1').update(`path:${proj}`).digest('hex').slice(0, 6)}`, 'treecontext.db')
mkdirSync(dirname(dbPath), { recursive: true })

function hook(name, event) {
  const payload = { ...event, cwd: proj, transcript_path: join(proj, 'transcript.jsonl') }
  const r = spawnSync(process.execPath, [join(pkg, 'dist', 'hooks', `${name}.js`)], {
    input: JSON.stringify(payload),
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') },
    cwd: proj, encoding: 'utf8', timeout: 30_000,
  })
  if (r.status !== 0) throw new Error(`hook ${name} exited ${r.status}: ${r.stderr}`)
  return r.stdout
}

// The session starts; then, before its workflow, a brief for the role its
// subagents report, through the published library from the project.
hook('session-start', fed[0])
const back = process.cwd()
process.chdir(proj)
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
try {
  await store.writeBrief('workflow-subagent: review the login form against the trail of the key, then report', { run: 'r1', key: 'login-form', role: 'workflow-subagent', by: 'harness' })
} finally { await store.close() }
process.chdir(back)
for (const e of fed.slice(1, 4)) hook('subagent-start', e)
hook('session-start', fed[4])

const target = join(here, 'cut-legs', 'treecontext.db')
mkdirSync(dirname(target), { recursive: true })
if (existsSync(target)) unlinkSync(target)
const db = new DatabaseSync(dbPath)
try {
  const rows = db.prepare("SELECT agent_id, kind, ended, stopped_at, noticed_by FROM session_registry WHERE agent_id != '' ORDER BY agent_id").all()
  const cut = rows.filter((r) => r.kind === 'subagent' && r.ended === 'cut' && r.stopped_at === null)
  if (cut.length !== 3 || rows.length !== 3) throw new Error(`the store holds ${JSON.stringify(rows)}, not three legs recorded as cut`)
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`)
} finally { db.close() }
rmSync(home, { recursive: true, force: true })
rmSync(proj, { recursive: true, force: true })
console.log(`cut-legs: ${target}`)
