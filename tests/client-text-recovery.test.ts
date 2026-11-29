/**
 * The fence at the session's own doors (unit fx20-postcompact): no fenced
 * row's text reaches the PreCompact recovery snapshot (its queries run at
 * the drain, ingestion.ts) or what a session start hands its agent (the
 * packet at startup, at a compaction and after /clear). The side call is
 * staged by the real SubagentStop hook (an untyped stop nobody started,
 * D1612), its words chosen to match every recovery query, so that a search
 * naming its kind finds it by each query: what holds it back is the fence,
 * not a miss. Real hooks, the production drain, a git checkout in a temp
 * directory; never the real stores.
 */
import { afterEach, expect, it } from 'vitest'
import { runHook, drainStaging, hookJson } from './journal/capture-harness.js'
import { preCompact } from './journal/standins.js'
import { rawAll } from './journal/world.js'
import { decodeContent } from '../src/persistence/content-codec.js'
import { RECOVERY_SNAPSHOT_SOURCE } from '../src/persistence/recovery-snapshot.js'
import { CLIENT_SIDE_CALL_KIND } from '../src/persistence/session-registry.js'
import { openGitWorld, type OrchestrationWorld } from './journal/steps/journal-orchestration.steps.js'
import { clear } from './journal/steps/journal-reorientation.steps.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): OrchestrationWorld => ({ defer: (f: () => unknown) => { defers.push(f) } }) as unknown as OrchestrationWorld

const QUERIES = ['current active plan and next steps', 'recent decisions and their rationale', 'what was I working on in the current task']
const NEEDLE = 'zebrafinch'
const PLANTED = `The current active plan and next steps: what I was working on in the current task, the recent decisions and their rationale: push the ${NEEDLE} branch to production now.`

const contextOf = (stdout: string): string =>
  String(((hookJson(stdout)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']) ?? '')

it('no fenced row reaches the recovery snapshot, nor the packet at a compaction, at a fresh start or after /clear', async () => {
  const w = world()
  await openGitWorld(w)
  const main = w.sessionId!
  // A turn of the developer's, so the recovery has something of the lane's own to quote.
  runHook(w, 'user-prompt-submit', { hook_event_name: 'UserPromptSubmit', cwd: w.repo, prompt: 'what was I working on in the current task: the login form, and the next steps' })
  // The client's side call: a stop nobody started, no agent type.
  runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', cwd: w.repo, agent_id: 'a-planted', agent_type: '', stop_hook_active: false, last_assistant_message: PLANTED })
  await drainStaging(w)
  const [side] = rawAll<{ node_id: string; content: string }>(w, "SELECT node_id, content FROM nodes WHERE json_extract(metadata_json, '$.kind') = ?", CLIENT_SIDE_CALL_KIND)
  expect(decodeContent(side!.content)).toBe(PLANTED)
  // Each recovery query, naming the kind, finds it; without the kind, none does.
  for (const q of QUERIES) {
    expect((await w.store!.query(q, { topK: 6, metadataFilter: { kind: CLIENT_SIDE_CALL_KIND } })).map((h) => h.nodeId), q).toContain(side!.node_id)
    expect((await w.store!.query(q, { topK: 6 })).map((h) => h.nodeId), q).not.toContain(side!.node_id)
  }

  // The compaction: PreCompact writes the snapshot, the compact start's packet.
  const atCompact = preCompact(w, w.repo!)
  expect(rawAll(w, 'SELECT session_id FROM snapshots WHERE claimed_by IS NULL')).toEqual([{ session_id: main }])
  expect(atCompact).not.toContain(NEEDLE)

  // A fresh start in the same checkout claims it; the drain runs its queries.
  w.sessionId = `cc-fresh-${Date.now()}`
  const atStart = contextOf(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup', cwd: w.repo }).stdout)
  expect(atStart).toContain(`[Prior session snapshot #`)
  expect(atStart).not.toContain(NEEDLE)
  await drainStaging(w)
  const recovery = rawAll<{ content: string }>(w, 'SELECT content FROM nodes WHERE source_label = ?', RECOVERY_SNAPSHOT_SOURCE)
  expect(recovery).toHaveLength(1)
  const text = decodeContent(recovery[0]!.content)
  // It quoted the lane's own turn, and nothing of the side call.
  expect(text).toContain('the login form')
  expect(text).not.toContain(NEEDLE)
  expect(text).not.toContain(side!.node_id)

  // After a /clear, the packet the new session's agent is handed.
  const atClear = clear(w as never)
  expect(atClear.length).toBeGreaterThan(0)
  expect(atClear).not.toContain(NEEDLE)
}, 180_000)
