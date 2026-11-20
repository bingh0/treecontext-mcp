// Records the stores under ./unnamed-runs/ by running the PUBLISHED
// treecontext-mcp@0.1.0-beta.4: its own library, its own MCP server's
// insert tool and its own hook scripts, against a scratch home. Nothing in
// the stores is written by this build or by hand. See ../README.md.
//
//   node make-unnamed-runs-stores.mjs <path to the installed 0.1.0-beta.4 package>
//
// Each store holds runs opened and closed through the insert tool by a
// Claude Code session no hook had registered (the published build records
// such a run's opener and closer as "unnamed"), with the insert calls'
// PostToolUse echoes captured and drained by the published build's own
// drain. A session named "settled" is registered afterwards by the
// published build's SessionStart hook (source "resume"), so the journal's
// own records then show who it was; a session named "unsettled" never is.
// A run opened through the library with no one named ("library") is
// recorded "unnamed" by the published library and nothing records more.
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const pkg = resolve(process.argv[2] ?? '')
if (!existsSync(join(pkg, 'dist', 'index.js'))) throw new Error(`no published package at ${pkg}`)
const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'unnamed-runs')
const from = (p) => import(pathToFileURL(join(pkg, p)).href)

const { FlatStore } = await from('dist/index.js')
const { openNodeSqlite } = await from('dist/persistence/node-sqlite.js')
const { createServer } = await from('dist/server/server.js')
const { IngestionLoop } = await from('dist/server/ingestion.js')
// The caller is Claude Code's part: an MCP client over a linked pair, the
// one the test tier uses (this repository's dev dependency).
const { Client, InMemoryTransport } = await import('@modelcontextprotocol/client')

// The stores: [name, the sessions in order]. Each session opens and closes
// one run of its own ("r1", "r2", ...).
const STORES = [
  ['runs-0', ['registered']],
  ['runs-1-named-1', ['settled']],
  ['runs-1-named-0', ['unsettled']],
  ['runs-7-named-5', ['settled', 'unsettled', 'settled', 'settled', 'library', 'settled', 'settled']],
]

function hook(home, proj, name, payload) {
  const r = spawnSync(process.execPath, [join(pkg, 'dist', 'hooks', `${name}.js`)], {
    input: JSON.stringify({ cwd: proj, ...payload }),
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') },
    cwd: proj, encoding: 'utf8', timeout: 30_000,
  })
  if (r.status !== 0) throw new Error(`hook ${name} exited ${r.status}: ${r.stderr}`)
  return r.stdout
}

async function record(name, sessions) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-home-')))
  const proj = realpathSync(mkdtempSync(join(tmpdir(), 'tc-b4-proj-')))
  mkdirSync(join(proj, '.git'))
  const base = proj.split(/[\\/]/).filter(Boolean).pop().replace(/[^A-Za-z0-9._-]/g, '-')
  const dbPath = join(home, '.treecontext', 'stores', `${base}-${createHash('sha1').update(`path:${proj}`).digest('hex').slice(0, 6)}`, 'treecontext.db')
  mkdirSync(dirname(dbPath), { recursive: true })
  // The library reads where its caller runs from the process's directory:
  // the scratch project, never the directory this script was run from.
  const back = process.cwd()
  process.chdir(proj)
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath)), ownsDatabase: true })
  try {
    let n = 0
    for (const kind of sessions) {
      n++
      const run = `r${n}`
      const session = `cc-${randomBytes(6).toString('hex')}`
      if (kind === 'library') {
        await store.openRun({ run })
        await store.closeRun({ run, reason: 'done' })
        continue
      }
      // "registered": a session registered before its calls, so its run is
      // named at insert (the store's control row, never "unnamed").
      if (kind === 'registered') hook(home, proj, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'startup' })
      const server = createServer(store, { ccSessionId: session })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'beta4-recorder', version: '0' })
      await server.connect(st)
      await client.connect(ct)
      for (const metadata of [{ kind: 'run-open', run }, { kind: 'run-close', run }]) {
        const input = { content: metadata.kind === 'run-open' ? `opening ${run}` : `closing ${run}: done`, metadata }
        const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
        hook(home, proj, 'post-tool-use', {
          session_id: session, transcript_path: join(proj, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
          tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: res.content,
        })
      }
      await client.close()
      await server.close()
      const loop = new IngestionLoop(store, { batchSize: 50, storePath: dbPath, hookGapGraceMs: 0 })
      for (let i = 0; i < 50 && store.store.countUnprocessedStaging() > 0; i++) await loop.ingestBatch()
      if (kind === 'settled') hook(home, proj, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'resume' })
    }
  } finally {
    await store.close()
    process.chdir(back)
  }
  const target = join(out, name, 'treecontext.db')
  mkdirSync(dirname(target), { recursive: true })
  if (existsSync(target)) unlinkSync(target)
  const db = new DatabaseSync(dbPath)
  try { db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`) } finally { db.close() }
  rmSync(home, { recursive: true, force: true })
  rmSync(proj, { recursive: true, force: true })
  console.log(`${name}: ${target}`)
}

for (const [name, sessions] of STORES) await record(name, sessions)
