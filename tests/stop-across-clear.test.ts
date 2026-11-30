import { afterEach, beforeAll, afterAll, expect, it } from 'vitest'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, installedCommandsFor, hookDispatchOf, hookArgsOf, replayedTranscriptPath } from './journal/standins.js'
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, mkdtempSync, closeSync, openSync, writeFileSync, copyFileSync, symlinkSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homeEnv } from './helpers/home.js'
import { tmpdir } from 'node:os'
// esbuild through its JS API, not node_modules/.bin/esbuild: on Windows .bin holds
// a .cmd, a .ps1 and an extensionless sh script, and CreateProcess starts none of
// them (ENOENT), so the whole file failed in setup there.
import { buildSync } from 'esbuild'

const build = mkdtempSync(join(tmpdir(), 'area-d-cli-'))
beforeAll(() => {
  const files = readdirSync('src', {recursive:true,encoding:'utf8'}).filter(f => f.endsWith('.ts')).map(f => join('src',f))
  // A junction on Windows, which needs no privilege a directory symlink does.
  symlinkSync(resolve('node_modules'), join(build,'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  copyFileSync('package.json', join(build,'package.json'))
  // esbuild's own API: node_modules/.bin/esbuild is a .cmd shim on Windows,
  // which execFileSync cannot run by that name.
  buildSync({ entryPoints: files, format: 'esm', platform: 'node', target: 'node24', outbase: 'src', outdir: join(build, 'dist'), logLevel: 'error' })
})
afterAll(() => rmSync(build,{force:true,recursive:true}))

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
async function world() {
  const w: CaptureWorld = { defer: f => cleanup.push(f) }
  await openCaptureWorld(w)
  return w
}
function read(w: CaptureWorld, sql: string, ...args: SQLInputValue[]) {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sql).all(...args) } finally { db.close() }
}
const rec = (version: string, name: string) => recordedSession(version, name + '.ndjson')
type Events = ReturnType<typeof rec>
function fire(w: CaptureWorld, events: Events, lines: number[], sessionId: string, extra: {at?:number; reply?:string; worker?:string; recordedWorker?:string; env?:Record<string,string>; patch?:(payload: Record<string, unknown>) => void} = {}) {
  for (const i of lines) {
    const recorded = events[i]!
    const payload = {...recorded,cwd:w.proj,session_id:sessionId} as Record<string, unknown>
    for (const key of ['transcript_path','agent_transcript_path'] as const) {
      if (typeof recorded[key] === 'string') payload[key] = replayedTranscriptPath(w,recorded,key)
    }
    if (extra.reply) {
      payload.tool_response = (recorded.tool_response as Array<{text:string}>).map(p => ({...p,text:extra.reply}))
    }
    if (extra.worker) {
      const output = recorded.tool_response as {stdout:string}
      payload.tool_response = {...output,stdout:output.stdout.replace(extra.recordedWorker ?? 'worker-d56b769f19d04e12',extra.worker)}
    }
    extra.patch?.(payload)
    for (const cmd of installedCommandsFor(payload)) {
      const hook = hookDispatchOf(cmd)
      if (!hook) continue
      const input = join(w.home!,'hook-input.json')
      writeFileSync(input, JSON.stringify(payload))
      const fd = openSync(input,'r')
      const log = join(w.home!,'hook-output')
      const output = openSync(log,'w')
      try {
        const clock = extra.at === undefined ? {} : {NODE_OPTIONS:'--import=' + new URL('./helpers/hook-clock.mjs', import.meta.url).href, TC_HOOK_CLOCK_AT:String(extra.at)}
        const child = spawnSync(process.execPath, [join(build,'dist/server/cli.js'),'hook',hook,...hookArgsOf(cmd)], {
          cwd:w.proj, env:{...homeEnv(w.home!),TMPDIR:process.env.TMPDIR,PATH:process.env.PATH,...extra.env,...clock},
          stdio:[fd,output,output],encoding:'utf8',timeout:10000,
        })
        expect(child.status,hook + ': ' + readFileSync(log,'utf8') + String(child.error ?? '')).toBe(0)
      } finally { closeSync(fd); closeSync(output) }
    }
  }
}
const parallel = rec('2.1.328', 'two-workflows-at-once')
const structured = rec('2.1.327', 'workflow-subagent-endings')
const clears = rec('2.1.330', 'terminal-two-clears-with-subagents-running')
const launch = (events: Events, line: number) => (events[line]!.tool_response as {runId: string}).runId

it('a waiting lane structured reply stopping across a clear is held and becomes its summary', async () => {
  const w = await world()
  fire(w, structured, [1, 2, 4], 'S1')
  fire(w, parallel, [7], 'S1')
  fire(w, structured, [5], 'S1')
  const agent = String(structured[5]!.agent_id)
  expect(read(w, 'SELECT workflow_wait FROM session_registry WHERE agent_id=?', agent)).toEqual([{workflow_wait: 1}])
  fire(w, clears, [27], 'S1')
  fire(w, clears, [28], 'S2')
  expect(read(w, "SELECT value FROM store_config WHERE key='session_chain:S2'")).toEqual([{value: '"S1"'}])
  fire(w, structured, [20, 22], 'S2')
  await drainStaging(w)
  expect(read(w, "SELECT workflow_run, stopped_at IS NOT NULL AS stopped FROM session_registry WHERE agent_id=?", agent))
    .toEqual([{workflow_run: launch(structured, 4), stopped: 1}])
  expect(read(w, 'SELECT session_id, reply IS NULL AS released FROM session_registry WHERE agent_id=?', agent)).toEqual([{session_id: 'S1', released: 1}])
  expect(read(w, "SELECT json_extract(metadata_json,'$.tool_name') AS tool FROM nodes WHERE json_extract(metadata_json,'$.tool_use_id')=?", String(structured[20]!.tool_use_id))).toEqual([{tool: 'StructuredOutput'}])
  expect(read(w, "SELECT session_key, json_extract(metadata_json,'$.run') AS run FROM nodes WHERE json_extract(metadata_json,'$.kind')='subagent-summary' AND json_extract(metadata_json,'$._writer_agent_id')=?", agent))
    .toEqual([{session_key: 'S2', run: launch(structured, 4)}])
  // The summary is the structured reply the script received, whole.
  const summary = read(w, "SELECT content FROM nodes WHERE json_extract(metadata_json,'$.kind')='subagent-summary' AND json_extract(metadata_json,'$._writer_agent_id')=?", agent) as Array<{content: Uint8Array | string}>
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const text = typeof summary[0]!.content === 'string' ? summary[0]!.content : decodeContent(summary[0]!.content)
  expect(JSON.parse(text)).toEqual(structured[20]!.tool_input)
}, 120000)

it('a reviewer briefed under one session returns to the brief run when it stops across a clear', async () => {
  const w = await world()
  const reviewers = rec('2.1.330', 'workflow-reviewers-under-a-brief')
  fire(w, reviewers, [0, 12, 14], 'S1')
  await w.store!.writeBrief('review this change', {run:'brief-B', key:'review', role:'reviewer', by:'harness'})
  fire(w, reviewers, [16], 'S1')
  const agent = String(reviewers[16]!.agent_id)
  expect(read(w, 'SELECT run FROM session_registry WHERE agent_id=?', agent)).toEqual([{run:'brief-B'}])
  fire(w, clears, [27], 'S1')
  fire(w, clears, [28], 'S2')
  fire(w, reviewers, [46], 'S2')
  await drainStaging(w)
  expect(read(w, "SELECT session_key, json_extract(metadata_json,'$.run') AS run FROM nodes WHERE json_extract(metadata_json,'$.kind')='subagent-summary' AND json_extract(metadata_json,'$._writer_agent_id')=?", agent))
    .toEqual([{session_key:'S2', run:'brief-B'}])
  expect(w.store!.runRows('brief-B','skeleton').nodes.some(n => n.metadata?.['kind'] === 'subagent-summary')).toBe(true)
  // Its one registration, under the session that briefed it, is retired by
  // the stop that came under the continuing one; none is left live.
  expect(read(w, "SELECT session_id, stopped_at IS NOT NULL OR ended IS NOT NULL AS over FROM session_registry WHERE agent_id=?", agent)).toEqual([{session_id:'S1', over:1}])
}, 120000)


// The review's items 2 and 3 (fix round 1, third pass): a reviewer briefed
// under S1 writes under its run and key after a /clear, its insert's echo
// staged under S2, and stops under S2 before any drain has run. Its stop
// reads that echo (settleFromStagedEchoes over the sessions continuing the
// registration's), and a refusal of the cap pending on its registration in
// S1 is met by the echo staged under S2 (resolveStagedCapRefusals over the
// same sessions).
const reviewers = rec('2.1.330', 'workflow-reviewers-under-a-brief')
async function briefedThenCleared() {
  const w = await world()
  fire(w, reviewers, [0, 12, 14], 'S1')
  await w.store!.writeBrief('review this change', {run:'brief-B', key:'review', role:'reviewer', by:'harness'})
  fire(w, reviewers, [16], 'S1')
  const agent = String(reviewers[16]!.agent_id)
  // Briefed with no key of its own: the brief's key is inferred (D320).
  expect(read(w, 'SELECT session_id, run, run_key, key_src FROM session_registry WHERE agent_id=?', agent)).toEqual([{session_id:'S1', run:'brief-B', run_key:'review', key_src:'inferred'}])
  fire(w, clears, [27], 'S1')
  fire(w, clears, [28], 'S2')
  return { w, agent }
}
/** The recorded insert echo (line 39), its reply naming `output` instead. */
const echoSaying = (output: Record<string, unknown>) => (p: Record<string, unknown>) => {
  p.tool_input = {content:'reviewer 1 checked: ok', metadata:{kind:'checkpoint', run:'brief-B', key:'review'}}
  p.tool_response = JSON.stringify([{type:'text', text:JSON.stringify(output, null, 2)}])
}
const summaryMeta = (w: CaptureWorld, agent: string) => (read(w, "SELECT metadata_json FROM nodes WHERE json_extract(metadata_json,'$.kind')='subagent-summary' AND json_extract(metadata_json,'$._writer_agent_id')=?", agent) as Array<{metadata_json: string}>)
  .map(r => JSON.parse(r.metadata_json) as Record<string, unknown>)

it("a reviewer briefed under one session settles its key at its stop across a clear from its echo staged under the continuing one", async () => {
  const { w, agent } = await briefedThenCleared()
  const written = await w.store!.insert('reviewer 1 checked: ok', {metadata:{kind:'checkpoint', run:'brief-B', key:'review'}})
  fire(w, reviewers, [39], 'S2', {patch: echoSaying({node_id: written.nodeId, deduplicated: false})})
  expect(read(w, 'SELECT session_id FROM staging WHERE agent_id=? AND tool_name LIKE ?', agent, '%treecontext_insert')).toEqual([{session_id:'S2'}])
  fire(w, reviewers, [46], 'S2')
  // No drain yet: the stop itself read the echo under S2.
  expect(read(w, 'SELECT session_id, run_key, key_src FROM session_registry WHERE agent_id=?', agent)).toEqual([{session_id:'S1', run_key:'review', key_src:'own'}])
  const meta = summaryMeta(w, agent)
  expect(meta).toHaveLength(1)
  expect(meta[0]).toMatchObject({run:'brief-B', key:'review', _cc_session_id:'S2'})
}, 120000)

it("a refusal of the cap pending on a reviewer's registration before a clear is resolved at its stop by its echo staged under the continuing session", async () => {
  const { w, agent } = await briefedThenCleared()
  const refusalId = 'ab'.repeat(16)
  // The refusal as the insert leaves it when the stamp was not exact
  // (D359): pending on the registration it named, with its candidates.
  const db = new DatabaseSync(w.dbPath!)
  try {
    db.prepare('UPDATE session_registry SET cap_refused = ? WHERE session_id = ? AND agent_id = ?').run(JSON.stringify([
      {run:'brief-B', key:'review', size:20_000, at:1, id:refusalId, src:'pending', candidates:[{agent_id:agent, agent_type:'reviewer'}, {agent_id:'', agent_type:null}]},
    ]), 'S1', agent)
  } finally { db.close() }
  fire(w, reviewers, [39], 'S2', {patch: echoSaying({refused:true, reason:'checkpoint over the cap', refusal_id:refusalId})})
  fire(w, reviewers, [46], 'S2')
  // No drain yet: the stop met the echo under S2 and confirmed the refusal
  // on the registration it sat on in S1.
  const after = read(w, 'SELECT session_id, cap_refused FROM session_registry WHERE agent_id=?', agent) as Array<{session_id: string; cap_refused: string | null}>
  expect(after.map(r => r.session_id)).toEqual(['S1'])
  expect((JSON.parse(after[0]!.cap_refused ?? '[]') as Array<Record<string, unknown>>).map(e => [e['id'], e['src']])).toEqual([[refusalId, 'echo']])
}, 120000)
