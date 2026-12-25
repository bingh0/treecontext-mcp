/**
 * journal-workflow-continuity, unit u7-prefix-ids (beta.6 batch 2).
 *
 * Bound here: D1750, a session asked for by the first characters of its id.
 * The Given replays the start of each of three Codex CLI 0.167.0 sessions
 * recorded on 2026-11-09 (tests/fixtures/codex-hooks: headless-session,
 * file-edit and subagent), whose ids share "01a1c284", through the real
 * session-start hook the install writes for Codex; the store they land in is
 * read raw, and the reads are an agent's: the export tool's `session`.
 */
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { recordedSession, replayRecordedSession } from '../standins.js'
import { openCaptureSandbox, adoptCaptureStore } from '../capture-harness.js'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { mcpOver, parseTool } from '../world.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { type U4World } from './journal-workflow-continuity-u4-read.steps.js'
import { sql } from './journal-workflow-continuity-ends.steps.js'

const RECORDINGS = ['headless-session.ndjson', 'file-edit.ndjson', 'subagent.ndjson'] as const

interface U7 { ids: string[] }
type U7World = U4World & { u7?: U7 }

const read = async (w: U7World, session: string): Promise<Record<string, unknown>> => {
  const client = await mcpOver(w)
  return parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session } }))
}

export const workflowContinuityU7PrefixDefiner = (reg: Registry<U7World>): void => {
  reg.define(/^three Codex CLI sessions started within one minute, as recorded$/, async (w: U7World) => {
    openCaptureSandbox(w)
    const ids: string[] = []
    for (const file of RECORDINGS) {
      const events = recordedSession('0.167.0', file, 'codex')
      expect(events[0]!['hook_event_name'], `${file} opens with a start`).toBe('SessionStart')
      const replayed = replayRecordedSession(w, events, { lines: (l) => l === 0 })
      expect(replayed[0]!.hooks, `${file}'s start ran the session-start hook`).toEqual(['session-start'])
      ids.push(String(events[0]!['session_id']))
    }
    // The recorded ids: one start, "01a1c284", and a different continuation each.
    expect(new Set(ids.map((i) => i.slice(0, 8))), 'the three share their first eight characters').toEqual(new Set(['01a1c284']))
    expect(new Set(ids).size).toBe(3)
    const stores = readdirSync(storesDirIn(w.home!)).filter((d) => existsSync(join(storesDirIn(w.home!), d, 'treecontext.db')))
    expect(stores, 'the hooks made one store').toHaveLength(1)
    w.dbPath = join(storesDirIn(w.home!), stores[0]!, 'treecontext.db')
    const wd = sql<{ session_id: string }>(w, "SELECT session_id FROM session_registry WHERE agent_id = '' ORDER BY session_id")
    expect(wd.map((r) => r.session_id), 'all three are registered').toEqual([...ids].sort())
    await adoptCaptureStore(w)
    w.u7 = { ids }
  })

  reg.define(/^an agent reads the session by its first eight characters$/, async (w: U7World) => {
    w.mcpResponse = await read(w, w.u7!.ids[0]!.slice(0, 8))
  })

  reg.define(/^the reply lists the three sessions with when each started, and reads none of them$/, (w: U7World) => {
    const r = w.mcpResponse!
    expect(r['session_read'], 'no session was read').toBeUndefined()
    expect(r['found']).toBe(false)
    expect(r['ambiguous']).toBe(true)
    expect(r['given']).toBe('01a1c284')
    expect(r['more']).toBe(0)
    const listed = r['candidates'] as Array<{ id: string; kind: string; age: string }>
    expect(listed.map((c) => c.id).sort()).toEqual([...w.u7!.ids].sort())
    for (const c of listed) {
      expect(c.kind).toBe('main')
      // The three starts were replayed just now: any age past nine minutes is not
      // when the session started (audit of 2026-12-25, subject 6, finding 3).
      expect(c.age, 'when it started').toMatch(/^\d minutes?$/)
    }
  })

  reg.define(/^with the first thirteen characters of one, the agent reads that session$/, async (w: U7World) => {
    for (const id of w.u7!.ids) {
      const given = id.slice(0, 13)
      // Thirteen characters separate the three (the dash counts as one of them).
      expect(w.u7!.ids.filter((o) => o.startsWith(given)), `${given} names one`).toEqual([id])
      const r = await read(w, given)
      expect(r['resolved_from']).toBe(given)
      const got = r['session_read'] as Record<string, unknown> | undefined
      expect(got, JSON.stringify(r).slice(0, 300)).toBeDefined()
      expect(got!['session_id']).toBe(id)
    }
  })
}
