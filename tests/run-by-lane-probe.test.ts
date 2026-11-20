/**
 * A run a library caller opened and closed naming no one keeps the lane
 * its directory's other library rows are searched in (D376, D379): the
 * review's probe. The main checkout's session (registered by the real
 * SessionStart hook) searches with its default scope, lane "main", and
 * finds the plain library note and both run rows, as it did before this
 * unit (15176fd; this test passes there and fails at f7f3bac, where the
 * rows were stamped the undetermined writer); no reader shows the word
 * "unnamed" for them.
 */
import { afterEach, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { mcpOver, parseTool } from './journal/world.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

it('lane "main" finds the library note and both run rows of a run opened and closed naming no one', async () => {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  await openCaptureWorld(w)
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
  const note = await w.store!.insert('a plain library note about the zebra crossing', {})
  const open = await w.store!.openRun({ run: 'r1', note: 'zebra crossing run opened' })
  const close = await w.store!.closeRun({ run: 'r1', reason: 'zebra crossing done' })
  const client = await mcpOver(w as never, { ccSessionId: w.sessionId! })
  const reply = parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query: 'zebra crossing', top_k: 20 } }))
  const text = JSON.stringify(reply)
  for (const id of [note.nodeId, open.nodeId, close.nodeId]) expect(text, id).toContain(id)
  // Stored: no writer and no writer source (never "unnamed", never the
  // undetermined writers'), the library door and the directory it ran in.
  const raw = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    const rows = raw.prepare("SELECT metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$.kind') IN ('run-open', 'run-close') ORDER BY rowid").all() as Array<{ m: string }>
    expect(rows.map((r) => { const m = JSON.parse(r.m) as Record<string, unknown>; return [m['_writer'] ?? null, m['_writer_src'] ?? null, m['_door'], typeof m['_cwd']] }))
      .toEqual([[null, null, 'library', 'string'], [null, null, 'library', 'string']])
  } finally { raw.close() }
  // Shown: an unknown writer, in the reply and in the run's handoff.
  const writers = new Set<string>()
  const walk = (v: unknown): void => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'writer' && typeof x === 'string') writers.add(x); else walk(x) } }
  walk(reply)
  expect([...writers].filter((x) => x.includes('unnamed'))).toEqual([])
  const handoff = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: 'r1' } }))
  expect(JSON.stringify(handoff).match(/unnamed/g) ?? []).toEqual([])
}, 60_000)
