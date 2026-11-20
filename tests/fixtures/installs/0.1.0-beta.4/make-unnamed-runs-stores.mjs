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
// The store "runs-mixed" holds the other shapes that build left:
//  - "healed": registered after its calls and before the drain, so the
//    published echo heal set the row's writer and left "unnamed" as opener;
//  - "no-echo": registered afterwards, its calls' echoes never captured;
//  - "subagent": the calls made by a subagent the hooks never registered
//    (its echo carries its agent id and type), the session registered after;
//  - "agent-session": a session started with --agent (its echo carries an
//    agent type and no agent id), registered after;
//  - "compressed": as "settled", the open's words long enough that the
//    store keeps the row compressed;
//  - "imported": a run another 0.1.0-beta.4 store recorded "unnamed",
//    exported and imported through that build's own export and import tools.
import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, realpathSync, unlinkSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo, hostname } from 'node:os'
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
  ['runs-mixed', ['healed', 'no-echo', 'subagent', 'agent-session', 'compressed', 'imported']],
]

const LONG = 'the words an agent left when it opened the run, long enough that the store keeps them compressed. '.repeat(8)

async function serve(store, session, projectDir) {
  const server = createServer(store, { ccSessionId: session, projectDir })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'beta4-recorder', version: '0' })
  await server.connect(st)
  await client.connect(ct)
  return { client, done: async () => { await client.close(); await server.close() } }
}

async function drain(store, dbPath) {
  const loop = new IngestionLoop(store, { batchSize: 50, storePath: dbPath, hookGapGraceMs: 0 })
  for (let i = 0; i < 50 && store.store.countUnprocessedStaging() > 0; i++) await loop.ingestBatch()
}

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
      if (kind === 'imported') {
        // Another store of the same build records the run, exports it to a
        // file in the project, and this store imports that file.
        const senderPath = join(home, 'sender', 'treecontext.db')
        mkdirSync(dirname(senderPath), { recursive: true })
        const sender = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(senderPath)), ownsDatabase: true })
        try {
          const s1 = await serve(sender, session, proj)
          await s1.client.callTool({ name: 'treecontext_insert', arguments: { content: `opening ${run}`, metadata: { kind: 'run-open', run } } })
          await s1.client.callTool({ name: 'treecontext_insert', arguments: { content: `closing ${run}: done`, metadata: { kind: 'run-close', run } } })
          const res = await s1.client.callTool({ name: 'treecontext_export', arguments: { run, path: `handoffs/${run}.json` } })
          if (!JSON.stringify(res).includes(run)) throw new Error(`export said: ${JSON.stringify(res)}`)
          await s1.done()
        } finally { await sender.close() }
        // The one edit: the file names its exporter as `user@host`, this
        // machine's; it is replaced by "dev@host" throughout, the same
        // string, before the import (as the settings recording's home).
        const file = join(proj, 'handoffs', `${run}.json`)
        const text = readFileSync(file, 'utf8')
        writeFileSync(file, text.split(`${userInfo().username}@${hostname()}`).join('dev@host'))
        const s2 = await serve(store, `cc-${randomBytes(6).toString('hex')}`, proj)
        const res = await s2.client.callTool({ name: 'treecontext_import', arguments: { path: `handoffs/${run}.json` } })
        if (res.isError) throw new Error(`import said: ${JSON.stringify(res)}`)
        await s2.done()
        continue
      }
      // "registered": a session registered before its calls, so its run is
      // named at insert (the store's control row, never "unnamed").
      if (kind === 'registered') hook(home, proj, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'startup' })
      const { client, done } = await serve(store, session, proj)
      const who = kind === 'subagent' ? { agent_id: `a${randomBytes(8).toString('hex')}`, agent_type: 'reviewer' }
        : kind === 'agent-session' ? { agent_type: 'planner' } : {}
      for (const metadata of [{ kind: 'run-open', run }, { kind: 'run-close', run }]) {
        const words = metadata.kind === 'run-open' ? (kind === 'compressed' ? `opening ${run}: ${LONG}` : `opening ${run}`) : `closing ${run}: done`
        const input = { content: words, metadata }
        const res = await client.callTool({ name: 'treecontext_insert', arguments: input })
        if (kind !== 'no-echo') {
          hook(home, proj, 'post-tool-use', {
            session_id: session, transcript_path: join(proj, 'transcript.jsonl'), hook_event_name: 'PostToolUse', permission_mode: 'default',
            tool_name: 'mcp__treecontext__treecontext_insert', tool_input: input, tool_response: res.content, ...who,
          })
        }
      }
      await done()
      if (kind === 'healed') hook(home, proj, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'resume' })
      await drain(store, dbPath)
      if (kind !== 'unsettled' && kind !== 'registered' && kind !== 'healed') hook(home, proj, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'resume' })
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
