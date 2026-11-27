// Records the store ./sessions-40/treecontext.db by running the PUBLISHED
// treecontext-mcp@0.1.0-beta.4: its own session-start hook script against a
// scratch home and project, once for each of 40 recorded Claude Code
// sessions, fed that session's first event as the client sent it
// (tests/fixtures/claude-code-hooks: every recorded session opens with a
// SessionStart, source "startup"). Nothing in the store is written by this
// build or by hand. See ../README.md.
//
//   node make-sessions-store.mjs <path to the installed 0.1.0-beta.4 package>
//
// The one edit to a payload is the replay's own: `cwd` and `transcript_path`
// name the scratch project, as tests/journal/standins.ts puts the world's
// project in a recording's place (the recordings read /probe/work).
// 0.1.0-beta.4 wires no SessionEnd, so no session in the store has an end
// recorded; it records no client process either (its registry has no such
// column), which is what the journal-workflow-continuity binding of "sessions
// from before 0.1.0-beta.5 with no end recorded" reads.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync, unlinkSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const pkg = resolve(process.argv[2] ?? '')
if (!existsSync(join(pkg, 'dist', 'index.js'))) throw new Error(`no published package at ${pkg}`)
const here = dirname(fileURLToPath(import.meta.url))
const recorded = join(here, '..', '..', 'claude-code-hooks')
const COUNT = 40

// The first SessionStart of each recorded session file, in file order, one
// per distinct session id, the first COUNT of them.
const starts = []
const seen = new Set()
for (const version of readdirSync(recorded, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
  for (const file of readdirSync(join(recorded, version)).filter((f) => f.endsWith('.ndjson')).sort()) {
    const first = readFileSync(join(recorded, version, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.hook_event_name === 'SessionStart')
    if (first === undefined || seen.has(first.session_id)) continue
    seen.add(first.session_id)
    starts.push(first)
  }
}
if (starts.length < COUNT) throw new Error(`only ${starts.length} recorded sessions`)

const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-home-')))
const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-proj-')))
mkdirSync(join(proj, '.git'))
const base = proj.split(/[\\/]/).filter(Boolean).pop().replace(/[^A-Za-z0-9._-]/g, '-')
const dbPath = join(home, '.treecontext', 'stores', `${base}-${createHash('sha1').update(`path:${proj}`).digest('hex').slice(0, 6)}`, 'treecontext.db')
mkdirSync(dirname(dbPath), { recursive: true })

for (const start of starts.slice(0, COUNT)) {
  const payload = { ...start, cwd: proj, transcript_path: join(proj, 'transcript.jsonl') }
  const r = spawnSync(process.execPath, [join(pkg, 'dist', 'hooks', 'session-start.js')], {
    input: JSON.stringify(payload),
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') },
    cwd: proj, encoding: 'utf8', timeout: 30_000,
  })
  if (r.status !== 0) throw new Error(`hook exited ${r.status}: ${r.stderr}`)
}

const target = join(here, 'sessions-40', 'treecontext.db')
mkdirSync(dirname(target), { recursive: true })
if (existsSync(target)) unlinkSync(target)
const db = new DatabaseSync(dbPath)
try {
  const n = db.prepare("SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ''").get().n
  if (n !== COUNT) throw new Error(`the store holds ${n} registered sessions, not ${COUNT}`)
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`)
} finally { db.close() }
rmSync(home, { recursive: true, force: true })
rmSync(proj, { recursive: true, force: true })
console.log(`sessions-40: ${target}`)
