/**
 * journal-workflow-continuity, beta.6 unit u32-upgrade-words (D1864): what the
 * first start after an upgrade tells the developer.
 *
 * The start is a recorded one (2.1.328 workflow-1-subagent-1-call, its first
 * event), handed to the commands install wires. The store is this build's
 * ladder run to the published 0.1.0-beta.5's schema; its server is the
 * stand-in `olderServerHolds` (tests/journal/standins.ts).
 */
import { DatabaseSync } from 'node:sqlite'
import { basename, dirname } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureSandbox, hookJson, type CaptureWorld } from '../capture-harness.js'
import { recordedSession, replayRecordedSession, storeOfAnEarlierBuild, olderServerHolds, BETA5_SCHEMA } from '../standins.js'

export interface U32World extends CaptureWorld {
  /** What the start hook showed the developer (its `systemMessage`). */
  u32Shown?: string
}

const START = { version: '2.1.328', file: 'workflow-1-subagent-1-call.ndjson' }

export function u32Definer(reg: Registry<U32World>): void {
  reg.define(/^a store at the schema of 0\.1\.0-beta\.5, (held by no server|once held by a server that has quit|still held by its 0\.1\.0-beta\.5 server), and this build's hooks installed over it$/, async (w: U32World, held: string) => {
    openCaptureSandbox(w)
    await storeOfAnEarlierBuild(w.dbPath!)
    if (held === 'held by no server') return
    const server = await olderServerHolds(w)
    if (held.startsWith('once held')) await server.quit()
  })

  reg.define(/^the first session after the upgrade starts, its start hook running before this build's server opens the store$/, (w: U32World) => {
    const events = recordedSession(START.version, START.file)
    const line = events.findIndex((e) => e['hook_event_name'] === 'SessionStart')
    const shown = replayRecordedSession(w, events, { lines: (l) => l === line }).flatMap((r) => r.stdout).map((o) => hookJson(o)?.['systemMessage']).filter((m) => typeof m === 'string')
    expect(shown, 'the start hook showed one message').toHaveLength(1)
    w.u32Shown = shown[0] as string
    // It met the store as the earlier build left it: hooks never migrate.
    const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: BETA5_SCHEMA }) } finally { raw.close() }
  })

  reg.define(/^the words the start hook shows the developer say nothing of waiting events, of an older treecontext or of restarting sessions$/, (w: U32World) => {
    // The start's own sign, whole, and nothing after it.
    expect(w.u32Shown).toBe(`treecontext: this session journals into store "${basename(dirname(w.dbPath!))}" (${w.dbPath}).`)
  })

  reg.define(/^the words the start hook shows the developer say that an older treecontext serves the store and ask the developer to restart every session$/, (w: U32World) => {
    const lines = w.u32Shown!.split('\n').filter((l) => /older treecontext/.test(l))
    expect(lines, `the start showed: ${w.u32Shown}`).toHaveLength(1)
    expect(lines[0]).toMatch(/^treecontext: this store is still at schema 54, served by an older treecontext; .*Restart every session on this version /)
  })
}
