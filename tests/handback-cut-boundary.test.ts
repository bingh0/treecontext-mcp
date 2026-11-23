import { expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { resolveDbPath } from '../src/hooks/shared.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { recordedSession } from './journal/standins.js'

// D655, R8: a handback over the hold's cap keeps its cut mark in its summary
// at the boundary: one under and at the cap whole, one over marked, the
// mark's room taken from the prefix.
it.each([-1, 0, 1])('an ordinary helper handback at the cap %i keeps its cut mark when cut', async (delta) => {
  const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const { REPLY_HOLD_CAP, replyOf, replyCutMark } = await import('../src/subagent-endings.js')
  const root = mkdtempSync(join(tmpdir(), 'handback-'))
  vi.stubEnv('HOME', root)
  vi.stubEnv('USERPROFILE', root)
  const path = resolveDbPath(root)
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  const s = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  try {
    const where = { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }
    registerSelf(db, 'S1', where, 1)
    registerSubagent(db, 'S1', 'A', 'reviewer', where, 2)
    const ev = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const call = ev.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'SubagentHandback')!
    const stop = ev.find(e => e.hook_event_name === 'SubagentStop' && e.agent_id === call.agent_id)!
    // Model the size boundary and an ordinary named helper using the recorded handback/stop shapes.
    const fields = { session_id: 'S1', agent_id: 'A', agent_type: 'reviewer', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    const message = 'z'.repeat(REPLY_HOLD_CAP + delta)
    await handlePostToolUse({ ...call, ...fields, tool_input: { ...call.tool_input as object, message } }, 'all')
    expect(replyOf(db, { sessionId: 'S1', agentId: 'A' })?.cut ?? null).toEqual(delta > 0 ? { message: message.length } : null)
    await handleSubagentStop({ ...stop, ...fields })
    await new IngestionLoop(s, { storePath: path }).ingestBatch()
    const row = db.prepare("SELECT content,metadata_json FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").get()!
    const text = decodeContent(row.content as Uint8Array)
    if (delta <= 0) expect(text).toBe(message)
    else {
      expect(text.length).toBeLessThanOrEqual(REPLY_HOLD_CAP)
      expect(text.endsWith(replyCutMark({ message: message.length }))).toBe(true)
      expect(text.startsWith('z'.repeat(1000))).toBe(true)
    }
    expect(replyOf(db, { sessionId: 'S1', agentId: 'A' })).toBeNull()
  } finally {
    await s.close()
    db.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})

// The second reading of #20: a briefed reviewer's stop goes through the
// hooks door's leg path (retireHooksLeg), and a workflow lane's report is
// never marked in its text; its summary says the reply was cut all the
// same, as `reply_cut` beside the text, whatever the reply's tool.
it.each([
  ['SubagentHandback', true],
  ['SubagentHandback', false],
  ['StructuredOutput', false],
] as const)('a briefed reviewer whose %s reply is held cut keeps the cut on its summary (a workflow lane: %s)', async (tool, workflow) => {
  const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { registerSelf, registerSubagent } = await import('../src/persistence/session-registry.js')
  const { registerSubagentLeg } = await import('../src/persistence/leg-registry.js')
  const { joinWorkflowRun } = await import('../src/workflow-runs.js')
  const { REPLY_HOLD_CAP, replyCutMark } = await import('../src/subagent-endings.js')
  const root = mkdtempSync(join(tmpdir(), 'handback-leg-'))
  vi.stubEnv('HOME', root)
  vi.stubEnv('USERPROFILE', root)
  const path = resolveDbPath(root)
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  const s = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  try {
    const where = { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }
    registerSelf(db, 'S1', where, 1)
    registerSubagent(db, 'S1', 'A', 'reviewer', where, 2)
    registerSubagentLeg(db, { sessionId: 'S1', agentId: 'A', role: 'reviewer' }, { run: 'brief-B', key: 'review' }, { at: 2 })
    if (workflow) joinWorkflowRun(db as never, 'S1', 'A', 'wf-run', 'start', 2)
    const ev = recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson')
    const call = ev.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'SubagentHandback')!
    const stop = ev.find(e => e.hook_event_name === 'SubagentStop' && e.agent_id === call.agent_id)!
    const fields = { session_id: 'S1', agent_id: 'A', agent_type: 'reviewer', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    const big = 'z'.repeat(REPLY_HOLD_CAP + 1)
    // The recorded hand-back's shape; for a structured reply its tool name
    // and an input the script would receive.
    const input = tool === 'SubagentHandback' ? { ...call.tool_input as object, message: big } : { verdict: 'done', notes: big }
    await handlePostToolUse({ ...call, ...fields, tool_name: tool, tool_input: input }, 'all')
    await handleSubagentStop({ ...stop, ...fields, stop_hook_active: true })
    await new IngestionLoop(s, { storePath: path }).ingestBatch()
    const rows = db.prepare("SELECT metadata_json FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").all() as Array<{ metadata_json: string }>
    expect(rows).toHaveLength(1)
    const m = JSON.parse(rows[0]!.metadata_json) as Record<string, unknown>
    expect(m['run']).toBe('brief-B')
    const cut = tool === 'SubagentHandback' ? { message: big.length } : { notes: big.length }
    expect(m['reply_cut']).toEqual(cut)
    expect(m['reply_cut_mark']).toBe(replyCutMark(cut))
  } finally {
    await s.close()
    db.close()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})
