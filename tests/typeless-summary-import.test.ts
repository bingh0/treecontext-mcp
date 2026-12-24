/**
 * D1785, D1786: what an export can write as a subagent's summary lands as a
 * summary at an import, though none of these rows names an agent type. Each
 * row is written by its own writer's door (the hooks install wires, replayed
 * from recordings; the hooks door for a briefed leg; the ticket door for a
 * worker), exported by the whole handoff, and imported into another store.
 * The writers are every place in src/ that writes the kind
 * `subagent-summary`: the SubagentStop hook's staged row (the drain),
 * FlatStore.retireWorkflowLane, retireHooksLeg and retireWorker, and an
 * import or a merge of one of those rows. Temp stores only.
 * So no export of a subagent's or a worker's report is newly fenced. One
 * other row can be: beta.1 to beta.4 let the insert tool keep a caller's
 * `subagent-summary` kind, so their journals may hold the main agent's own
 * note of that kind (writer `main`, no agent id), which D1785 fences.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, type RecordedClient } from './journal/standins.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { buildHandoff } from '../src/handoff.js'
import { spawnWorker } from '../src/ticket-door.js'
import { decodeContent } from '../src/persistence/content-codec.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } }) as CaptureWorld
const LONG = 180_000

type Summary = { text: string; meta: Record<string, unknown> }
const summariesOf = (s: FlatStore): Summary[] =>
  (s.store.database.prepare("SELECT content, metadata_json AS m FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL OR json_extract(metadata_json, '$._handoff_claims._writer_agent_id') IS NOT NULL OR json_extract(metadata_json, '$._handoff_file') IS NOT NULL").all() as Array<{ content: string; m: string }>)
    .map((r) => ({ text: decodeContent(r.content), meta: JSON.parse(r.m) as Record<string, unknown> }))

/** The summary rows a store holds, by the whole export's own entries. */
function written(s: FlatStore): Summary[] {
  const file = JSON.parse(buildHandoff(s, { form: 'whole', project: 'p', path: 'handoffs/x.json' }).text) as { nodes: Array<{ content: string; metadata: Record<string, unknown> | null }> }
  return file.nodes.filter((n) => n.metadata?.['kind'] === 'subagent-summary').map((n) => ({ text: n.content, meta: n.metadata! }))
}

async function emptyStore(): Promise<FlatStore> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-typeless-'))
  const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(join(dir, 'treecontext.db'))), ownsDatabase: true, retentionInterval: 1_000_000_000 })
  defers.push(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }) })
  return s
}

/** `from`'s whole handoff imported into a store of its own, by the door
 *  named; the kind each of `texts` landed as. */
async function imported(from: FlatStore, texts: string[], door: 'handoff' | 'restore'): Promise<{ to: FlatStore; kinds: unknown[] }> {
  const to = await emptyStore()
  await to.importJson(buildHandoff(from, { form: 'whole', project: 'p', path: 'handoffs/x.json' }).text, door === 'handoff' ? { handoff: { file: 'handoffs/x.json', importer: 'm' } } : {})
  const rows = summariesOf(to)
  return { to, kinds: texts.map((t) => rows.find((r) => r.text === t)?.meta['kind']) }
}

async function landsAsItCame(s: FlatStore): Promise<void> {
  const rows = written(s)
  for (const r of rows) expect(r.meta['agent_type'], 'no writer stamps a type on a summary').toBeUndefined()
  const texts = rows.map((r) => r.text)
  for (const door of ['handoff', 'restore'] as const) {
    expect((await imported(s, texts, door)).kinds, door).toEqual(texts.map(() => 'subagent-summary'))
  }
}

async function replayed(version: string, file: string, client: RecordedClient = 'claude-code'): Promise<FlatStore> {
  const w = world()
  await openCaptureWorld(w)
  const events = recordedSession(version, file, client)
  w.sessionId = String(events[0]!['session_id'])
  replayRecordedSession(w, events)
  await drainStaging(w)
  return w.store!
}

describe('every summary an export writes lands as a summary (D1785, D1786)', () => {
  it.each([
    ["a plain Agent-tool subagent's (Claude Code 2.1.319)", '2.1.319', 'parallel-batch-hook-block-mcp-errors-subagent.ndjson', 'claude-code'],
    ["a plain subagent's (Codex CLI 0.167.0)", '0.167.0', 'subagent.ndjson', 'codex'],
    ["a workflow's subagents' (the default type)", '2.1.328', 'workflow-3-subagents-2-calls.ndjson', 'claude-code'],
    ["a workflow's subagents' (a named type)", '2.1.328', 'workflow-named-agent-type.ndjson', 'claude-code'],
    ['Agent-tool and workflow subagents in one session', '2.1.332', 'r-legs-gp.ndjson', 'claude-code'],
  ] as const)('%s', async (_name, version, file, client) => {
    const s = await replayed(version, file, client)
    expect(written(s).length).toBeGreaterThan(0)
    await landsAsItCame(s)
  }, LONG)

  it("a briefed leg's, written by the hooks door", async () => {
    const w = world()
    await openCaptureWorld(w)
    w.sessionId = 'cc-typeless-leg'
    await w.store!.insert('brief: review the login form', { metadata: { kind: 'brief', run: 'r1', key: 'review', brief_for: 'reviewer' } })
    runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'a1f0c2d3', agent_type: 'reviewer' })
    runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'a1f0c2d3', agent_type: 'reviewer', stop_hook_active: true, last_assistant_message: 'the login form is reviewed' })
    await drainStaging(w)
    expect(written(w.store!).map((r) => [r.text, r.meta['_writer'], r.meta['run'], r.meta['_door']])).toEqual([['the login form is reviewed', 'reviewer', 'r1', 'hooks']])
    await landsAsItCame(w.store!)
  }, LONG)

  // The ticket door writes a worker's summary the same way whichever client
  // the command runs (retireWorker reads the registration alone), so one
  // command stands for them. The role is the writer's name.
  it.each(['builder', 'main', 'worktree:x', 'claude-code', 'treecontext', 'worker'])("a ticket-door worker's, of the role %s", async (role) => {
    const s = await emptyStore()
    await spawnWorker({ store: s, ticket: { run: 'r1', key: 'k', role, checkpointer: role, parent: { id: 'p1' } }, prompt: 'go', command: process.execPath, args: ['-e', `process.stdout.write('the worker is done')`], onStderr: () => undefined })
    expect(written(s).map((r) => r.text)).toEqual(['the worker is done'])
    await landsAsItCame(s)
  }, LONG)

  it.each(['builder', 'worker'])('an imported summary exported again lands as a summary, of the role %s', async (role) => {
    const s = await emptyStore()
    await spawnWorker({ store: s, ticket: { run: 'r1', key: 'k', role, checkpointer: role, parent: { id: 'p1' } }, prompt: 'go', command: process.execPath, args: ['-e', `process.stdout.write('the worker is done')`], onStderr: () => undefined })
    const first = await imported(s, ['the worker is done'], 'handoff')
    expect(first.kinds).toEqual(['subagent-summary'])
    expect((await imported(first.to, ['the worker is done'], 'handoff')).kinds).toEqual(['subagent-summary'])
  }, LONG)
})
