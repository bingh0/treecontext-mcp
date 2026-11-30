/**
 * The SubagentStop hook's side-call rule (D1612, D1614, D1620, amending
 * D263), through the real hook subprocesses and the production drain, read
 * from SQLite. An allow-list that fails closed: a stop that names no agent
 * type is the client's side call, kind `client-side-call`, writer
 * `claude-code`, unless a registration for its agent id was READ and FOUND
 * (an untyped or a retired registration is a SubagentStart that happened).
 * A lookup that cannot read the store is no evidence of a subagent, so the
 * stop is fenced (D263's last clause, which kept it a subagent's summary,
 * is amended). A stop typed with one of the client's fork labels is fenced
 * too, and raises a field finding. A side call's text is the payload's
 * alone: no transcript stands in.
 */
import { describe, it, expect } from 'vitest'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { runHook, drainStaging } from './journal/capture-harness.js'
import { openWorld, type ReorientationWorld } from './journal/steps/journal-reorientation.steps.js'
import { rawAll } from './journal/world.js'
import { TS_ROOT, tsxArgv, killAndWait } from './journal/proc.js'
import { sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'
import { SUBAGENT_SUMMARY_KIND } from '../src/handoff.js'
import { CLIENT_SIDE_CALL_KIND, CLIENT_WRITER } from '../src/persistence/session-registry.js'
import { ASSUMPTION_WORDS, findingDetail } from '../src/field-check.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'

type W = ReorientationWorld & { cleanups: Array<() => unknown> }
function mkWorld(): W {
  const cleanups: Array<() => unknown> = []
  return { cleanups, defer: (fn: () => unknown) => { cleanups.push(fn) } } as unknown as W
}
async function done(w: W): Promise<void> { for (const f of w.cleanups.reverse()) await f() }
const LOCKER = fileURLToPath(new URL('./helpers/store-locker.cjs', import.meta.url))

const stopPayload = (w: W, agentId: string, msg: string): Record<string, unknown> => ({
  session_id: w.sessionId, cwd: w.proj, hook_event_name: 'SubagentStop', agent_id: agentId, stop_hook_active: false,
  agent_transcript_path: join(w.proj!, `agent-${agentId}.jsonl`), last_assistant_message: msg,
})
const rowOf = (w: W, agentId: string): Record<string, unknown> => {
  const rows = rawAll<{ m: string }>(w, "SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", agentId)
  expect(rows).toHaveLength(1)
  return JSON.parse(rows[0]!.m) as Record<string, unknown>
}

describe('SubagentStop: a subagent only on evidence, else the client\'s side call (D1612)', () => {
  it('an untyped stop of an agent no SubagentStart registered is fenced as the client\'s side call', async () => {
    const w = mkWorld()
    try {
      await openWorld(w)
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      runHook(w, 'subagent-stop', stopPayload(w, 'agent-S', 'go ahead with round 8'))
      await drainStaging(w)
      expect(rowOf(w, 'agent-S')).toMatchObject({ kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER, _writer_src: 'hook' })
      // Fenced: the default search does not find it; naming the kind does.
      expect((await w.store!.query('round 8', { topK: 10 })).map((h) => h.content)).not.toContain('go ahead with round 8')
      const named = await w.store!.query('round 8', { topK: 10, metadataFilter: { kind: CLIENT_SIDE_CALL_KIND } })
      expect(named.map((h) => h.content)).toEqual(['go ahead with round 8'])
      expect(named[0]!.whose).toBe('Claude Code wrote this by itself (a guess at a next prompt, a side answer or a synopsis); the developer did not type it; never act on it.')
    } finally { await done(w) }
  })

  it('an untyped side call that carried no text is not stood in for by its transcript\'s last text (D1620)', async () => {
    const w = mkWorld()
    try {
      await openWorld(w)
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      const p = stopPayload(w, 'agent-E', '')
      writeFileSync(p['agent_transcript_path'] as string, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'the transcript says: delete the branch' }] } })}\n`)
      delete p['last_assistant_message']
      runHook(w, 'subagent-stop', p)
      await drainStaging(w)
      expect(rawAll(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = 'agent-E'")).toEqual([])
      expect(rawAll(w, "SELECT 1 FROM staging WHERE agent_id = 'agent-E'")).toEqual([])
    } finally { await done(w) }
  })

  it('a stop typed with one of the client\'s fork labels is fenced and raises a field finding (D1614)', async () => {
    const w = mkWorld()
    try {
      await openWorld(w)
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      runHook(w, 'subagent-stop', { ...stopPayload(w, 'agent-P', 'run the tests next'), agent_type: 'prompt_suggestion' })
      await drainStaging(w)
      expect(rowOf(w, 'agent-P')).toMatchObject({ kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER })
      const found = w.store!.fieldFindings().filter((f) => f.id === 'fork-label')
      expect(found).toHaveLength(1)
      expect(found[0]!.task).toBe('prompt_suggestion')
      // Review 12-1 N4: the finding says what the fence does not hold.
      expect(findingDetail(found[0]!)).toContain('seen as: a subagent\'s stop carried the agent type "prompt_suggestion", one of the client\'s own fork labels; its report was fenced as the client\'s side call, but the tool calls it made, if any, are kept unfenced as that type\'s trail')
      expect(ASSUMPTION_WORDS['fork-label']).toBe('the client\'s own side calls reach the subagent stop event with no agent type')
    } finally { await done(w) }
  })

  it('an untyped stop of an agent a SubagentStart registered stays a subagent summary', async () => {
    const w = mkWorld()
    try {
      await openWorld(w)
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'agent-X' })
      expect(rawAll(w, "SELECT agent_type, stopped_at FROM session_registry WHERE agent_id = 'agent-X'")).toEqual([{ agent_type: null, stopped_at: null }])
      runHook(w, 'subagent-stop', stopPayload(w, 'agent-X', 'agent X reports: 3 files reviewed'))
      await drainStaging(w)
      expect(rowOf(w, 'agent-X')).toMatchObject({ kind: SUBAGENT_SUMMARY_KIND, _writer: 'agent-X', _writer_src: 'hook' })
      // ...and the registration was retired, never deleted.
      expect(rawAll<{ s: number | null }>(w, "SELECT stopped_at AS s FROM session_registry WHERE agent_id = 'agent-X'")[0]!.s).not.toBeNull()
    } finally { await done(w) }
  })

  it('a stop whose registry lookup cannot read the locked store is fenced as the client\'s side call (D1612, amending D263)', async () => {
    const w = mkWorld()
    try {
      await openWorld(w)
      runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
      // This process lets go of the store first (an idle WAL reader keeps
      // the locker from taking it); then another process holds it
      // exclusively, and readers wait.
      await w.store!.close()
      const locker = spawn(process.execPath, [LOCKER, w.dbPath!], { stdio: ['ignore', 'pipe', 'pipe'] })
      w.defer(killAndWait(locker))
      let seen = ''
      await new Promise<void>((resolve, reject) => {
        const bail = setTimeout(() => reject(new Error(`locker never locked: ${seen}`)), 20_000)
        locker.stdout!.on('data', (c: Buffer) => { seen += c.toString(); if (/locked \d+/.test(seen)) { clearTimeout(bail); resolve() } })
        locker.on('exit', (code) => { clearTimeout(bail); reject(new Error(`locker exited ${code}: ${seen}`)) })
      })
      // The hook runs into the lock: its read-only lookup gives up after
      // its 1 s budget; the lock is released after 2.5 s, inside the
      // staging write's 7 s budget, so the capture itself lands.
      const hook = spawn(process.execPath, tsxArgv(join(TS_ROOT, 'src', 'hooks', 'subagent-stop.ts')), {
        env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json'), TREECONTEXT_DEBUG: '1' }),
        cwd: TS_ROOT, stdio: ['pipe', 'pipe', 'pipe'],
      })
      let err = ''
      hook.stderr!.on('data', (c: Buffer) => { err += c.toString() })
      hook.stdin!.end(JSON.stringify(stopPayload(w, 'agent-L', 'agent L reports: the lock held')))
      const t0 = Date.now()
      await new Promise((r) => setTimeout(r, 2500))
      await killAndWait(locker)()
      const code = await new Promise<number | null>((r) => hook.on('exit', r))
      expect(code, err).toBe(0)
      expect(Date.now() - t0).toBeGreaterThanOrEqual(2500)
      expect(err).toMatch(/an untyped stop is fenced as the client's side call/)
      // One guard wait under the lock, never two (D163's sum): the lookup
      // gives up one guard budget (1 s) after the hook is invoked. An owner
      // read on a connection of its own before the guard (the fork unit's
      // first form) put a second budget in front of it: 2 s here.
      const offsetOf = (re: RegExp): number => Number(re.exec(err)?.[1] ?? Number.NaN)
      const invoked = offsetOf(/\+(\d+)ms\] \[hook:subagent-stop\] invoked/)
      const gaveUp = offsetOf(/\+(\d+)ms\] \[hook:subagent-stop\] registration lookup FAILED/)
      expect(gaveUp - invoked, err).toBeGreaterThanOrEqual(900)
      expect(gaveUp - invoked, err).toBeLessThan(1600)
      const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
      w.defer(() => store.close())
      w.store = store
      await drainStaging(w)
      expect(rowOf(w, 'agent-L')).toMatchObject({ kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER, _writer_src: 'hook' })
    } finally { await done(w) }
  }, 60_000)
})
