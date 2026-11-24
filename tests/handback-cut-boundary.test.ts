import { expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { resolveDbPath } from '../src/hooks/shared.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { recordedSession } from './journal/standins.js'
import { redirectHome } from './helpers/home.js'

/** A store under a home of its own (redirectHome: HOME, USERPROFILE and
 *  APPDATA), the main session S1 registered, and the recorded session the
 *  hand-back, its subagent's start and its stop are taken from. */
async function sandbox<T>(prefix: string, fn: (o: { root: string; path: string; db: DatabaseSync; s: FlatStore; ev: ReturnType<typeof recordedSession> }) => Promise<T>): Promise<T> {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const restoreHome = redirectHome(root)
  const path = resolveDbPath(root)
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  const s = await FlatStore.open({ database: openNodeSqlite(db), ownsDatabase: false })
  try {
    const { registerSelf } = await import('../src/persistence/session-registry.js')
    registerSelf(db, 'S1', { cwd: root, toplevel: root, commonDir: root, worktree: null, branch: 'main' }, 1)
    return await fn({ root, path, db, s, ev: recordedSession('2.1.327', 'terminal-clear-stop-restart.ndjson') })
  } finally {
    await s.close()
    db.close()
    restoreHome()
    rmSync(root, { recursive: true, force: true })
  }
}

type Events = ReturnType<typeof recordedSession>
/** The recorded hand-back call, its subagent's start and its stop. */
function shapes(ev: Events) {
  const call = ev.find(e => e.hook_event_name === 'PostToolUse' && e.tool_name === 'SubagentHandback')!
  const start = ev.find(e => e.hook_event_name === 'SubagentStart' && e.agent_id === call.agent_id)!
  const stop = ev.find(e => e.hook_event_name === 'SubagentStop' && e.agent_id === call.agent_id)!
  return { call, start, stop }
}

// D655, R8: a handback over the hold's cap keeps its cut mark in its summary
// at the boundary: one under and at the cap whole, one over marked, the
// mark's room taken from the prefix. The subagent is registered by the
// SubagentStart hook itself, from the recorded start's shape. The last row
// puts the prefix's cut point between the two halves of a surrogate pair:
// the summary keeps the whole character before it or none of it, never half.
it.each([
  ['under the cap', -1],
  ['at the cap', 0],
  ['one over the cap', 1],
  ['over the cap, cut inside a surrogate pair', 'pair'],
] as const)('an ordinary helper handback %s keeps its cut mark when cut', async (_name, delta) => {
  const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
  const { handleSubagentStart } = await import('../src/hooks/subagent-start.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const { REPLY_HOLD_CAP, replyOf, replyCutMark } = await import('../src/subagent-endings.js')
  await sandbox('handback-', async ({ root, path, db, s, ev }) => {
    const { call, start, stop } = shapes(ev)
    // An ordinary named helper, in the recorded hand-back/stop shapes.
    const fields = { session_id: 'S1', agent_id: 'A', agent_type: 'reviewer', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    await handleSubagentStart({ ...start, ...fields })
    expect(db.prepare("SELECT session_id, agent_type, stopped_at FROM session_registry WHERE agent_id = 'A'").all()).toEqual([{ session_id: 'S1', agent_type: 'reviewer', stopped_at: null }])
    let message: string
    let expected: string | null = null
    if (delta === 'pair') {
      // A reply of 'z's then emoji (two UTF-16 units each), long enough to be
      // cut, the 'z's ending one unit before the prefix's cut point: the
      // cut point falls inside the emoji there.
      const len = REPLY_HOLD_CAP + 3
      const note = `\n${replyCutMark({ message: len })}`
      const cutAt = REPLY_HOLD_CAP - note.length
      const head = 'z'.repeat(cutAt - 1)
      message = head + '\u{1F600}'.repeat((len - head.length) / 2)
      expect(message.length).toBe(len)
      expect(message.charCodeAt(cutAt - 1)).toBe(0xd83d)
      expected = head + note
    } else message = 'z'.repeat(REPLY_HOLD_CAP + delta)
    await handlePostToolUse({ ...call, ...fields, tool_input: { ...call.tool_input as object, message } }, 'all')
    const cut = delta === 'pair' || delta > 0
    expect(replyOf(db, { sessionId: 'S1', agentId: 'A' })?.cut ?? null).toEqual(cut ? { message: message.length } : null)
    await handleSubagentStop({ ...stop, ...fields })
    await new IngestionLoop(s, { storePath: path }).ingestBatch()
    const row = db.prepare("SELECT content,metadata_json FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").get()!
    const text = decodeContent(row.content as Uint8Array)
    if (!cut) expect(text).toBe(message)
    else {
      expect(text.length).toBeLessThanOrEqual(REPLY_HOLD_CAP)
      expect(text.endsWith(replyCutMark({ message: message.length }))).toBe(true)
      expect(text.startsWith('z'.repeat(1000))).toBe(true)
      if (expected !== null) expect(text).toBe(expected)
    }
    expect(replyOf(db, { sessionId: 'S1', agentId: 'A' })).toBeNull()
  })
})

// The second reading of #20: a briefed reviewer's stop goes through the
// hooks door's leg path (retireHooksLeg), and a workflow lane's report is
// never marked in its text; its summary says the reply was cut all the
// same, as `reply_cut` beside the text, whatever the reply's tool. The
// reviewer is started by the real SubagentStart hook, from the shape of a
// reviewer's start the 2.1.330 recording `workflow-reviewers-under-a-brief`
// holds (its session's brief for the role, then the start under it), so its
// leg is registered as the hook registers it (note 1 of the review of
// fx-stops, third pass).
it.each([
  ['SubagentHandback', true],
  ['SubagentHandback', false],
  ['StructuredOutput', false],
] as const)('a briefed reviewer whose %s reply is held cut keeps the cut on its summary (a workflow lane: %s)', async (tool, workflow) => {
  const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
  const { handleSubagentStart } = await import('../src/hooks/subagent-start.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { joinWorkflowRun } = await import('../src/workflow-runs.js')
  const { REPLY_HOLD_CAP, replyCutMark } = await import('../src/subagent-endings.js')
  await sandbox('handback-leg-', async ({ root, path, db, s, ev }) => {
    await s.writeBrief('review the one small item', { run: 'brief-B', key: 'review', role: 'reviewer', by: 'harness' })
    const reviewers = recordedSession('2.1.330', 'workflow-reviewers-under-a-brief.ndjson')
    const reviewerStart = reviewers.find(e => e.hook_event_name === 'SubagentStart' && e.agent_type === 'reviewer')!
    await handleSubagentStart({ ...reviewerStart, session_id: 'S1', agent_id: 'A', cwd: root, transcript_path: join(root, 's.jsonl') })
    // Started through the hook, a leg of the brief, as the hooks door registers one.
    expect(db.prepare("SELECT session_id, agent_type, stopped_at FROM session_registry WHERE agent_id = 'A'").all()).toEqual([{ session_id: 'S1', agent_type: 'reviewer', stopped_at: null }])
    expect(db.prepare("SELECT run, run_key AS key FROM session_registry WHERE agent_id = 'A'").all()).toEqual([{ run: 'brief-B', key: 'review' }])
    if (workflow) joinWorkflowRun(db as never, 'S1', 'A', 'wf-run', 'start', 2)
    const { call, stop } = shapes(ev)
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
  })
})

// The review's item 6 (fix round 1, third pass): a workflow lane's report
// the door could not write (here a store at a schema this build's door
// does not write, hook-store.ts hookStoreOn) is staged, and the staged text
// is the only place its cut can be said: it carries the text mark, its
// room taken from the prefix. The lane registers through the SubagentStart
// hook and is placed in its run as a run's start places it.
it("a workflow lane's report held cut, staged because the door refused it, keeps the text mark", async () => {
  const { handlePostToolUse } = await import('../src/hooks/post-tool-use.js')
  const { handleSubagentStart } = await import('../src/hooks/subagent-start.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { joinWorkflowRun } = await import('../src/workflow-runs.js')
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const { maxSupportedVersion } = await import('../src/persistence/migrations/index.js')
  const { REPLY_HOLD_CAP, replyCutMark } = await import('../src/subagent-endings.js')
  await sandbox('handback-staged-', async ({ root, db, ev }) => {
    const { call, start, stop } = shapes(ev)
    const fields = { session_id: 'S1', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    await handleSubagentStart({ ...start, ...fields })
    const agent = String(call.agent_id)
    joinWorkflowRun(db as never, 'S1', agent, 'wf-run', 'start', 2)
    const big = 'z'.repeat(REPLY_HOLD_CAP + 1)
    await handlePostToolUse({ ...call, ...fields, tool_input: { ...call.tool_input as object, message: big } }, 'all')
    expect(maxSupportedVersion).toBeGreaterThan(49)
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: maxSupportedVersion })
    db.exec(`PRAGMA user_version = ${maxSupportedVersion - 1}`)
    try {
      await handleSubagentStop({ ...stop, ...fields, stop_hook_active: true })
    } finally { db.exec(`PRAGMA user_version = ${maxSupportedVersion}`) }
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: maxSupportedVersion })
    expect(db.prepare("SELECT 1 FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").all()).toEqual([])
    const staged = db.prepare("SELECT content FROM staging WHERE agent_id = ? AND kind = 'subagent-summary'").all(agent) as Array<{ content: string | Uint8Array }>
    expect(staged).toHaveLength(1)
    const text = typeof staged[0]!.content === 'string' ? staged[0]!.content : decodeContent(staged[0]!.content)
    const mark = replyCutMark({ message: big.length })
    expect(text.length).toBeLessThanOrEqual(REPLY_HOLD_CAP)
    expect(text.endsWith(`\n${mark}`)).toBe(true)
    expect(text).toBe(`${'z'.repeat(REPLY_HOLD_CAP - mark.length - 1)}\n${mark}`)
  })
})

// G-6 (the outside review of area G, part (1) as triaged): a report not
// held on the registration (its PostToolUse refused as a gap, or its start
// never registered, D334) is read from the subagent's transcript at its
// stop; one over the store's cap is cut there too, and the cut is named in
// its text, the same mark a held reply's cut carries. The subagent starts
// through the SubagentStart hook from the recorded start's shape; its
// transcript holds the recorded hand-back call's shape with an over-cap
// message, and no PostToolUse for it reaches the hooks.
it('G-6: an over-cap report from the transcript\'s hand-back, not held, keeps its cut mark', async () => {
  const { handleSubagentStart } = await import('../src/hooks/subagent-start.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { IngestionLoop: Loop } = await import('../src/server/ingestion.js')
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const { REPLY_HOLD_CAP, replyOf, replyCutMark } = await import('../src/subagent-endings.js')
  const { writeFileSync } = await import('node:fs')
  await sandbox('handback-unheld-', async ({ root, path, db, s, ev }) => {
    const { call, start, stop } = shapes(ev)
    const fields = { session_id: 'S1', agent_id: 'A', agent_type: 'reviewer', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    await handleSubagentStart({ ...start, ...fields })
    const big = 'z'.repeat(REPLY_HOLD_CAP + 5)
    writeFileSync(fields.agent_transcript_path, [
      { type: 'user', message: { role: 'user', content: 'review the item' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: call.tool_use_id, name: 'SubagentHandback', input: { ...call.tool_input as object, message: big } }] } },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n')
    expect(replyOf(db, { sessionId: 'S1', agentId: 'A' })).toBeNull()
    await handleSubagentStop({ ...stop, ...fields })
    await new Loop(s, { storePath: path }).ingestBatch()
    const row = db.prepare("SELECT content FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").get()!
    const text = decodeContent(row.content as Uint8Array)
    const mark = replyCutMark({ message: big.length })
    // Compared by its tail and its length (a diff of 262,144 characters
    // is no help to a reader of a failure).
    expect(text.slice(-mark.length - 2)).toBe(`z\n${mark}`)
    expect(text.length).toBe(REPLY_HOLD_CAP)
  })
})

// G-6, the payload's source and the cap's boundary (review of fx4-stop): a
// report that comes only from the stop's `last_assistant_message` (the
// subagent's transcript holds no hand-back and no text) is named by that
// field when over the cap, and one of exactly the cap is kept whole and
// unmarked. The start runs through the hook from the recorded shape; the
// over-cap message is made by hand.
it.each([
  ['one over the cap is cut and names last_assistant_message', 1],
  ['exactly the cap is kept whole and unmarked', 0],
] as const)('G-6: a report from the stop payload, %s', async (_name, over) => {
  const { handleSubagentStart } = await import('../src/hooks/subagent-start.js')
  const { handleSubagentStop } = await import('../src/hooks/subagent-stop.js')
  const { IngestionLoop: Loop } = await import('../src/server/ingestion.js')
  const { decodeContent } = await import('../src/persistence/content-codec.js')
  const { REPLY_HOLD_CAP, replyCutMark } = await import('../src/subagent-endings.js')
  const { writeFileSync } = await import('node:fs')
  await sandbox('handback-payload-', async ({ root, path, db, s, ev }) => {
    const { start, stop } = shapes(ev)
    const fields = { session_id: 'S1', agent_id: 'A', agent_type: 'reviewer', cwd: root, transcript_path: join(root, 's.jsonl'), agent_transcript_path: join(root, 'a.jsonl') }
    await handleSubagentStart({ ...start, ...fields })
    writeFileSync(fields.agent_transcript_path, JSON.stringify({ type: 'user', message: { role: 'user', content: 'review the item' } }) + '\n')
    const big = 'q'.repeat(REPLY_HOLD_CAP + over)
    await handleSubagentStop({ ...stop, ...fields, last_assistant_message: big })
    await new Loop(s, { storePath: path }).ingestBatch()
    const row = db.prepare("SELECT content FROM nodes WHERE metadata_json->>'$.kind'='subagent-summary'").get()!
    const text = decodeContent(row.content as Uint8Array)
    expect(text.length).toBe(REPLY_HOLD_CAP)
    if (over === 1) {
      const mark = replyCutMark({ last_assistant_message: big.length })
      expect(mark).toContain('last_assistant_message held')
      expect(text.slice(-mark.length - 2)).toBe(`q\n${mark}`)
    } else {
      expect(text).toBe(big)
    }
  })
})
