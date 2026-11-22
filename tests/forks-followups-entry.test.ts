/**
 * The fork unit's follow-ups (item 3 of the beta.5 builder brief of
 * 2026-11-22, and Neon's reading of the merged code) through the REAL entry
 * paths: the hook dispatcher as install runs it (`treecontext hook
 * <event>`, a child process under a sandboxed home), the held replay
 * (DoorReplayer) and the drain (IngestionLoop). The events are test-made
 * payloads in the client's shape; the store's rows are set up by the
 * product's own registry functions. Each row has a control with no fork.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { openCaptureWorld, type CaptureWorld } from './journal/capture-harness.js'
import { nodeTsArgs, CLI_TS, sandboxedSpawnEnv } from './helpers/cli-spawn.js'
import { registerSelf } from '../src/persistence/session-registry.js'
import { recordForkLink, type ForkLink } from '../src/persistence/fork-links.js'
import { awaitsPromptPath, markAwaitsPrompt } from '../src/hooks/fork-event.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = async (): Promise<CaptureWorld> => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  return w
}
const self = { worktree: null, branch: 'main', cwd: '/x', toplevel: '/x', commonDir: '/x/.git' }
const T0 = Math.floor(Date.now() / 1000) - 3600

function onStore<T>(w: CaptureWorld, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(w.dbPath!)
  try { return fn(db) } finally { db.close() }
}

/** The dispatcher as install runs it, one event, the client's payload. */
function dispatch(w: CaptureWorld, event: string, payload: Record<string, unknown>): { stdout: string } {
  const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', event]), {
    input: JSON.stringify({ cwd: w.proj, ...payload }),
    env: sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') }),
    cwd: w.proj, encoding: 'utf8', timeout: 60_000,
  })
  expect(r.status, `hook ${event}: ${r.stderr}`).toBe(0)
  return { stdout: r.stdout ?? '' }
}

describe('3(c): a fork\'s prompt-id marker goes at the fork\'s own end', () => {
  /** S2's start carried the prompt id P7 that no end has matched: the
   *  start's link and its marker, as the start hook writes them. */
  const waiting = (w: CaptureWorld): void => {
    onStore(w, (db) => {
      registerSelf(db as never, 'S1', self, T0)
      registerSelf(db as never, 'S2', self, T0 + 10)
      registerSelf(db as never, 'S9', self, T0 + 11)
      const link: ForkLink = { origin: null, kind: 'unknown', at: T0 + 10, startedAt: T0 + 10, start: 'seen', sign: 'none', promptId: 'P7', awaitsPrompt: true }
      recordForkLink(db as never, 'S2', link)
      markAwaitsPrompt(w.dbPath!, 'S2', link)
    })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
  }
  it('the fork\'s SessionEnd removes it', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(false)
  }, 120_000)
  it('a /clear of the fork keeps it: its conversation goes on', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S2', hook_event_name: 'SessionEnd', reason: 'clear' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
  }, 120_000)
  it('control: another session\'s end leaves it', async () => {
    const w = await world()
    waiting(w)
    dispatch(w, 'session-end', { session_id: 'S9', hook_event_name: 'SessionEnd', reason: 'prompt_input_exit' })
    expect(existsSync(awaitsPromptPath(w.dbPath!, 'P7'))).toBe(true)
  }, 120_000)
})
