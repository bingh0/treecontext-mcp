/**
 * journal-workflow-briefs: the scenarios of the beta.5 briefs cut bound in
 * unit 17 (D502, D503, D532, D534, D505) and unit 16 (D499, D500: a named
 * type `reviewer` in a workflow under a brief). The rest of the feature is
 * held open in tests/journal/wip-register.ts, each with why.
 *
 * Unit 16's workflows are workflow-reviewers-under-a-brief (2.1.330: a
 * brief, a launch of 2 reviewers and 2 default subagents, a launch of 1
 * reviewer) and, for 2 reviewers alone, workflow-named-agent-type
 * (2.1.328). A step that names a launch's size binds only the sizes a
 * recording holds (LAUNCH_SIZES); the outline's other rows stay unbound.
 * The recorded main agent's own brief (under the run "wrev") is left out of
 * the replay: the scenario's brief is the harness's, through the library,
 * as is the checkpoint in effect. The recorded reviewers' checkpoint
 * inserts are replayed as recorded, their beta.4 replies included: no Then
 * here reads them (they name the run "wrev" and the key "review").
 *
 * Every Given that is a workflow is a session recorded from Claude Code
 * (tests/fixtures/claude-code-hooks), replayed event by event through the
 * commands install wires (`replayRecordedSession`): no payload here is
 * written by hand. A brief is written through the production writers (the
 * tools' insert for "someone writes a brief", `writeBrief` for the harness's
 * brief); a store written before beta.5 is the earlier build's act, stood
 * in for in standins.ts (`briefAsAnEarlierBuildWrote`). A subagent the
 * scenarios hand a brief to is started by the real SubagentStart hook
 * (`hooksSubagent`), at the moment the scenario names through the hook's
 * test clock (TREECONTEXT_TEST_NOW), so a hand-out is a registration the
 * registry holds, not a row the test wrote.
 *
 * The readers: "the session-start packet" is the SessionStart hook's added
 * context, "the status" the status tool's reply and "the doctor" the CLI's
 * output, each read over the same store.
 */
import { expect } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { type Registry } from 'gherkin-node-test/vitest'
import { mcpOver, parseTool } from '../world.js'
import { type RunWorld, stringSteps, openRunWorld, sessionClient, briefFor, seedCheckpoints, sessionStartHook, startContext, cpLabel } from '../run-world.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, hooksSubagent, hooksLeg, briefAsAnEarlierBuildWrote, type ReplayedEvent } from '../standins.js'
import { workflowLaunchOf, taskNotificationOf } from '../../../src/workflow-runs.js'
import { WORKFLOW_SUBAGENT_START_LINE, WORKFLOW_RUNNING_START_LINE } from '../../../src/hooks/subagent-start.js'
import { spawnCli } from '../../helpers/cli-spawn.js'
import { drainStaging } from '../capture-harness.js'
import { FlatStore } from '../../../src/flat-store.js'
import { openNodeSqlite } from '../../../src/persistence/node-sqlite.js'
import { decodeContent } from '../../../src/persistence/content-codec.js'
import { indexTextFor, applyLiftedBoundaries } from '../../../src/persistence/index-text.js'
import { columnForIndex, ftsColumnValues, FTS_COLUMNS } from '../../../src/persistence/fts-columns.js'
import { TS_ROOT } from '../proc.js'

type Reader = 'the session-start packet' | 'the status' | 'the doctor'

export interface WorkflowBriefsWorld extends RunWorld {
  /** What the tools answered the last brief written. */
  briefReply?: Record<string, unknown>
  /** The recorded session a scenario replays, and what the replay fired. */
  recorded?: { file: string; version: string; events: Array<Record<string, unknown>> }
  fired?: ReplayedEvent[]
  /** What the reader a scenario names printed. */
  readerText?: string
  /** Rows exactly as SQLite held them before the store was run, by id. */
  heldRows?: Record<string, Record<string, string>>
  /** What the search index held for each of those rows, before the upgrade. */
  heldSearch?: Record<string, string[]>
  /** The store is a published 0.1.0-beta.4 store with those rows put in; the upgrade is still to run. */
  awaitingUpgrade?: boolean
  /** The launch of the recorded session a scenario names, and the launches
   *  replayed so far, in order. */
  launch?: RecordedLaunch
  launches?: RecordedLaunch[]
  /** The brief's run and key the scenario wrote. */
  brief?: { run: string; key: string }
  /** The subagents a scenario picked from a launch, by agent id. */
  picked?: { reviewer: string; default?: string }
  /** The replies of an agent's reads, by what was read. */
  replies?: Record<string, Record<string, unknown>>
  /** D802's bridge: this build's reply text to each recorded
   *  treecontext_insert, by the call's id, and the client the session's
   *  one server is reached through. */
  insertReplies?: Record<string, string>
  recordingClient?: import('@modelcontextprotocol/client').Client
}

const DAY = 86_400
const sql = <T>(w: WorkflowBriefsWorld, query: string, ...params: Array<string | number>): T[] => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(query).all(...params) as T[] } finally { db.close() }
}
const briefRows = (w: WorkflowBriefsWorld): Array<{ node_id: string; role: string; run: string; key: string }> =>
  sql(w, `SELECT node_id, json_extract(metadata_json, '$.brief_for') AS role, json_extract(metadata_json, '$.run') AS run, json_extract(metadata_json, '$.key') AS key
            FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'`)

/** The text of every brief the store holds (what a hand-out would carry). */
/** Every named column of the rows of a run, each as SQLite quotes it (a blob
 *  in hex), keyed by row: "byte for byte" is every column, none left out. */
const snapshotOfRun = (w: WorkflowBriefsWorld, run: string, columns?: string[]): Record<string, Record<string, string>> => {
  const cols = columns ?? sql<{ name: string }>(w, 'PRAGMA table_info(nodes)').map((c) => c.name)
  return Object.fromEntries(sql<{ node_id: string; row: string }>(w, `SELECT node_id, json_object(${cols.map((c) => `'${c}', quote(${c})`).join(', ')}) AS row FROM nodes WHERE json_extract(metadata_json, '$.run') = ?`, run)
    .map((r) => [r.node_id, JSON.parse(r.row) as Record<string, string>]))
}
/** The columns an upgrade is ruled to change in a row it keeps, and how: the
 *  capture sequence number (ruling 15) is given where the row had none, and
 *  where it had one it keeps it. */
const RULED_TO_CHANGE: Record<string, (was: string, now: string) => boolean> = {
  insert_generation: (was, now) => was === 'NULL' || was === now,
}
/** What the search index holds for each row of a run: every term it indexed,
 *  with its column and place (the index's own vocabulary, read through a
 *  temporary table), and a column-qualified lookup of each word of the row's
 *  text, as the ranked search runs one (among the run's rows: rows a later
 *  session adds are not what the upgrade kept). */
const searchHeldFor = (w: WorkflowBriefsWorld, run: string): Record<string, string[]> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try {
    db.exec("CREATE VIRTUAL TABLE temp.tc_vocab USING fts5vocab(main, nodes_fts, 'instance')")
    const out: Record<string, string[]> = {}
    const rows = db.prepare("SELECT rowid AS rid, node_id, content, index_col FROM nodes WHERE json_extract(metadata_json, '$.run') = ?").all(run) as Array<{ rid: number; node_id: string; content: Uint8Array | string; index_col: number | null }>
    const ids = new Set(rows.map((r) => r.node_id))
    for (const r of rows) {
      const held = (db.prepare('SELECT col, term, offset FROM temp.tc_vocab WHERE doc = ? ORDER BY col, offset, term').all(r.rid) as Array<{ col: string; term: string; offset: number }>)
        .map((v) => `${v.col}:${v.term}@${v.offset}`)
      const col = columnForIndex(r.index_col)
      const words = [...new Set(decodeContent(r.content).match(/[A-Za-z]{4,}/g) ?? [])].map((x) => x.toLowerCase()).sort()
      const hits = words.map((x) => `${col}:${x} -> ${(db.prepare('SELECT n.node_id FROM nodes_fts f JOIN nodes n ON n.rowid = f.rowid WHERE nodes_fts MATCH ? ORDER BY n.node_id').all(`${col} : "${x}"`) as Array<{ node_id: string }>).map((h) => h.node_id).filter((id) => ids.has(id)).join(',')}`)
      out[r.node_id] = [...held, ...hits]
    }
    return out
  } finally { db.close() }
}

/**
 * The store the Given describes, as the 0.1.0-beta.4 build left stores: a
 * published beta.4 store (tests/fixtures/installs/0.1.0-beta.4/unnamed-runs/
 * runs-0, schema 37) with the run, brief and checkpoints put in by plain
 * SQL, their rows written by this build's own writers in a scratch store and
 * their search entries made as the store makes them (a composed stand-in: no
 * published build is at hand to write a brief). The upgrade is then still
 * to run: the When opens the store, as the server does.
 */
async function composeOnBeta4Store(w: WorkflowBriefsWorld, run: string): Promise<void> {
  const scratch = new DatabaseSync(w.dbPath!)
  const rows = scratch.prepare("SELECT rowid AS rid, * FROM nodes WHERE json_extract(metadata_json, '$.run') = ? ORDER BY rowid").all(run) as Array<Record<string, unknown>>
  scratch.close()
  await w.store!.close()
  for (const f of ['', '-wal', '-shm']) rmSync(`${w.dbPath}${f}`, { force: true })
  copyFileSync(join(TS_ROOT, 'tests', 'fixtures', 'installs', '0.1.0-beta.4', 'unnamed-runs', 'runs-0', 'treecontext.db'), w.dbPath!)
  const db = new DatabaseSync(w.dbPath!)
  try {
    const have = (db.prepare('PRAGMA table_info(nodes)').all() as Array<{ name: string }>).map((c) => c.name)
    const tree = (db.prepare("SELECT tree_id FROM trees WHERE namespace = 'project' ORDER BY ensemble_index").get() as { tree_id: number }).tree_id
    const cols = have.filter((c) => c in rows[0]! && c !== 'rid')
    const put = db.prepare(`INSERT INTO nodes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    const fts = db.prepare(`INSERT INTO nodes_fts(rowid, ${FTS_COLUMNS.join(', ')}) VALUES (?, ?, ?, ?, ?)`)
    db.exec('BEGIN')
    for (const r of rows) {
      const out: Record<string, unknown> = { ...r, tree_id: tree, insert_generation: null }
      const res = put.run(...cols.map((c) => out[c] as never))
      const meta = applyLiftedBoundaries(JSON.parse(String(r['metadata_json'])) as Record<string, unknown>, r['index_len'] as number | null, r['preview_len'] as number | null)
      fts.run(Number(res.lastInsertRowid), ...ftsColumnValues(columnForIndex(r['index_col'] as number | null), indexTextFor(decodeContent(r['content'] as Uint8Array | string), meta)))
    }
    db.exec('COMMIT')
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 37 })
  } finally { db.close() }
}

/** The store opened by 0.1.0-beta.5, as its server opens it: the upgrade runs. */
async function upgradeStore(w: WorkflowBriefsWorld): Promise<void> {
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true, retentionInterval: 1_000_000_000 })
  w.defer(() => store.close())
  w.store = store
  w.awaitingUpgrade = false
  expect(sql(w, 'PRAGMA user_version')).toEqual([{ user_version: 53 }])
  sessionStartHook(w)
}

const briefTexts = (w: WorkflowBriefsWorld): string[] => {
  const texts = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'").map((r) => String(r.content))
  expect(texts.length, 'the store holds a brief to look for').toBeGreaterThan(0)
  for (const t of texts) expect(t.length).toBeGreaterThan(20)
  return texts
}

/** A role as the scenario spells it: "reviewer" or `general-purpose`. */
const roleOf = (spelled: string): string => spelled.slice(1, -1)
const SPELLED = '(`[^`]+`|"[^"]+")'

/** A brief written through the tools (`treecontext_insert`), as an agent
 *  writes one; the reply is parsed whether it refuses or stores. */
async function writeBriefThroughTools(w: WorkflowBriefsWorld, role: string, run: string, key: string): Promise<void> {
  if (!w.store) await openRunWorld(w)
  await sessionClient(w)
  const reply = await w.client!.callTool({
    name: 'treecontext_insert',
    arguments: { content: `${role}: carry the ${key} of ${run} forward from the checkpoint in effect`, metadata: { kind: 'brief', run, key, brief_for: role } },
  })
  w.briefReply = parseTool(reply)
}

/** The recorded workflow's events, a launch and its result located in them. */
function recordWorkflow(w: WorkflowBriefsWorld, version: string, file: string): void {
  const events = recordedSession(version, file)
  const launches = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null ? [i] : []))
  expect(launches, `${file}: not one workflow launch`).toHaveLength(1)
  w.recorded = { file, version, events }
}
const resultLineOf = (w: WorkflowBriefsWorld): number => {
  const events = w.recorded!.events
  const launch = workflowLaunchOf(events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_name'], events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_response'])!
  const at = events.findIndex((e) => e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.taskId === launch.taskId)
  expect(at, 'the recording holds the workflow\'s result').toBeGreaterThan(-1)
  return at
}
const subagentStartLines = (w: WorkflowBriefsWorld): number[] =>
  w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' ? [i] : []))

/** The recorded session replayed (every line up to `last`, or all), the
 *  client's run files beside it where it has them. */
function replay(w: WorkflowBriefsWorld, last = Infinity): ReplayedEvent[] {
  const { version, file, events } = w.recorded!
  try { clientRunFilesBeside(w, version, file) } catch { /* a recording with no run files */ }
  w.fired = [...(w.fired ?? []), ...replayRecordedSession(w, events, { lines: (l) => l <= last })]
  return w.fired
}

/** One workflow launch of a recorded session: the run its launch names,
 *  the recorded lines from the prompt that launched it to the line before
 *  the next launch's prompt, and the subagents it started, by type. */
export interface RecordedLaunch { run: string; from: number; to: number; reviewers: string[]; defaults: string[] }

/** The launches of a recorded session, in order, and the lines before its
 *  first prompt (the session's start). */
export function launchesOf(events: Array<Record<string, unknown>>): { head: number; launches: RecordedLaunch[] } {
  const prompts = events.flatMap((e, i) => (e['hook_event_name'] === 'UserPromptSubmit' ? [i] : []))
  const at = events.flatMap((e, i) => {
    const launch = e['hook_event_name'] === 'PostToolUse' ? workflowLaunchOf(e['tool_name'], e['tool_response']) : null
    return launch !== null ? [{ line: i, run: launch.run }] : []
  })
  const froms = at.map((l) => prompts.filter((p) => p < l.line).at(-1)!)
  const launches = at.map((l, i) => {
    const to = i + 1 < at.length ? froms[i + 1]! - 1 : events.length - 1
    const starts = events.slice(froms[i]!, to + 1).filter((e) => e['hook_event_name'] === 'SubagentStart')
    const of = (type: string): string[] => starts.filter((e) => e['agent_type'] === type).map((e) => String(e['agent_id']))
    return { run: l.run, from: froms[i]!, to, reviewers: of('reviewer'), defaults: of('workflow-subagent') }
  })
  return { head: prompts[0]!, launches }
}

/** The recording of reviewers under a brief (2.1.330): one session, a brief
 *  written by the main agent, then two launches, the first of 2 reviewers
 *  and 2 default subagents, the second of 1 reviewer (README, 2.1.330). */
const REVIEWERS = { version: '2.1.330', file: 'workflow-reviewers-under-a-brief.ndjson' } as const

/** Recording 2b (2.1.330, D811): one session, a brief written by the main
 *  agent under the run "login-rework" and the key "login-form" for the
 *  role "reviewer", then three launches: 1 reviewer beside 2 default
 *  subagents, 1 reviewer, 2 reviewers; each reviewer writes a checkpoint
 *  under that run and key before it stops (four in all). The recorded brief
 *  and the reviewers' checkpoint inserts were the probe machine's server's;
 *  here the brief is the harness's, and an insert's call replayed as a hook
 *  event writes nothing to this store (no Then here reads a checkpoint a
 *  reviewer wrote). */
const ONE_THEN_ONE_THEN_TWO = { version: '2.1.330', file: 'workflow-reviewers-one-then-one-then-two.ndjson' } as const

/** The recorded launches whose script started reviewers beside default
 *  subagents, by those two numbers: the only sizes a step may name. */
const LAUNCH_SIZES: ReadonlyArray<{ reviewers: number; defaults: number; version: string; file: string; launch: number }> = [
  { reviewers: 2, defaults: 0, version: '2.1.328', file: 'workflow-named-agent-type.ndjson', launch: 0 },
  { reviewers: 2, defaults: 2, ...REVIEWERS, launch: 0 },
  { reviewers: 1, defaults: 2, ...ONE_THEN_ONE_THEN_TWO, launch: 0 },
]

/** The recorded session `file`, its launch number `n` picked as the
 *  scenario's launch (`w.launch`); none replayed yet. */
function pickLaunch(w: WorkflowBriefsWorld, version: string, file: string, n: number): RecordedLaunch {
  const events = recordedSession(version, file)
  const { launches } = launchesOf(events)
  w.recorded = { file, version, events }
  w.launch = launches[n]!
  return w.launch
}

/** The session's start, then the launch picked, replayed; the recorded
 *  lines between them (in 2.1.330 the main agent's own brief, under the
 *  run "wrev") are left out: the scenario's brief is the harness's. */
async function replayLaunch(w: WorkflowBriefsWorld, launch: RecordedLaunch): Promise<void> {
  const { head } = launchesOf(w.recorded!.events)
  const { version, file, events } = w.recorded!
  if (w.fired === undefined) {
    clientRunFilesBeside(w, version, file)
    w.fired = replayRecordedSession(w, events, { lines: (l) => l < head })
  }
  if (file !== ONE_THEN_ONE_THEN_TWO.file) {
    w.fired = [...w.fired, ...replayRecordedSession(w, events, { lines: (l) => l >= launch.from && l <= launch.to })]
  } else await replayBridged(w, launch)
  // What the server's drain does before any agent reads: the staged calls
  // land in their lanes, and a placed lane's rows are stamped
  // "<type>@<agent id>" (workflow-runs.ts restampPlacedLanes).
  await drainStaging(w)
}

/**
 * Recording 2b's launch, its reviewers' checkpoints written through this
 * build (D802's bridge, the standins header's table): each recorded
 * treecontext_insert is made through this build's server at its recorded
 * moment, just after the call's PreToolUse, by the one server the session's
 * agents share (its session the recording's), the call's own id carried in
 * the request's `_meta` as Claude Code sends it (D837); the client's echo
 * (PostToolUse, PostToolBatch) then carries this build's reply. The server's
 * drain has landed what arrived before the result by the time the result
 * comes (seconds later in the recording), so the staged rows are drained
 * just before the result's line. Nothing else of the recording changes.
 */
async function replayBridged(w: WorkflowBriefsWorld, launch: RecordedLaunch, through?: number): Promise<void> {
  const events = w.recorded!.events
  const replies: Record<string, string> = (w.insertReplies ??= {})
  if (w.recordingClient === undefined) {
    const own = w.client
    const ownSession = w.clientSession
    w.recordingClient = await mcpOver(w, { ccSessionId: String(events[0]!['session_id']), projectDir: w.proj! })
    // The harness's own client stays the one its reads go through.
    if (own !== undefined) w.client = own
    else delete w.client
    if (ownSession !== undefined) w.clientSession = ownSession
    else delete w.clientSession
  }
  const found = events.findIndex((e, i) => i >= launch.from && i <= launch.to && e['hook_event_name'] === 'UserPromptSubmit' && taskNotificationOf(e['prompt'])?.status === 'completed')
  expect(found, "the launch's result").toBeGreaterThan(launch.from)
  // Through a line before the result: the launch so far, no result.
  const result = through !== undefined ? through + 1 : found
  const inserts = events.flatMap((e, i) => (i >= launch.from && i < result && e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'mcp__treecontext__treecontext_insert' ? [i] : []))
  let from = launch.from
  const upTo = (to: number): void => {
    const start = from
    w.fired = [...w.fired!, ...replayRecordedSession(w, events, { lines: (l) => l >= start && l <= to, insertReplies: replies })]
    from = to + 1
  }
  for (const line of inserts) {
    upTo(line)
    const pre = events[line]!
    const id = String(pre['tool_use_id'])
    const res = await w.recordingClient.callTool({ name: 'treecontext_insert', arguments: pre['tool_input'] as Record<string, unknown>, _meta: { 'claudecode/toolUseId': id } }) as { content: Array<{ type: string; text: string }> }
    replies[id] = res.content[0]!.text
  }
  upTo(result - 1)
  await drainStaging(w)
  if (through === undefined) upTo(launch.to)
}

/** The checkpoints the recorded reviewers of `launch` wrote, as this build
 *  answered their calls, by reviewer. */
function writtenBy(w: WorkflowBriefsWorld, launch: RecordedLaunch): Map<string, string> {
  const out = new Map<string, string>()
  for (const e of w.recorded!.events.slice(launch.from, launch.to + 1)) {
    if (e['hook_event_name'] !== 'PreToolUse' || e['tool_name'] !== 'mcp__treecontext__treecontext_insert') continue
    const reply = w.insertReplies?.[String(e['tool_use_id'])]
    expect(reply, `the call ${String(e['tool_use_id'])} went through this build`).toBeDefined()
    out.set(String(e['agent_id']), String((JSON.parse(reply!) as Record<string, unknown>)['node_id']))
  }
  return out
}

/** What the prompt hook printed beside the launch's result. */
function besideTheResult(w: WorkflowBriefsWorld): string {
  const f = w.fired!.find((x) => x.line >= w.launch!.from && x.line <= w.launch!.to && x.event === 'UserPromptSubmit' && taskNotificationOf(x.payload['prompt'])?.status === 'completed')
  expect(f, "the launch's result reached the prompt hook").toBeDefined()
  for (const out of f!.stdout) for (const l of out.split('\n')) {
    try {
      const ctx = ((JSON.parse(l) as Record<string, unknown>)['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext']
      if (typeof ctx === 'string') return ctx
    } catch { /* not the hook's JSON */ }
  }
  throw new Error('no line beside the result')
}

/** A read through the tools, parsed. */
async function read(w: WorkflowBriefsWorld, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  await sessionClient(w)
  return parseTool(await w.client!.callTool({ name, arguments: args }))
}
const nodesOf = (reply: Record<string, unknown>): Array<Record<string, unknown>> =>
  (reply['nodes'] ?? []) as Array<Record<string, unknown>>
const metaOf = (n: Record<string, unknown>): Record<string, unknown> => (n['metadata'] ?? {}) as Record<string, unknown>

/** The leg registrations a read of a brief's run lists, by agent id. */
function registrationsOf(reply: Record<string, unknown>): Map<string, { text: string; facts: Record<string, unknown> }> {
  const out = new Map<string, { text: string; facts: Record<string, unknown> }>()
  for (const n of nodesOf(reply)) {
    if (metaOf(n)['kind'] !== 'leg-registration') continue
    const facts = metaOf(n)['_leg_registration'] as Record<string, unknown>
    out.set(String(facts['agent_id']), { text: String(n['content']), facts })
  }
  return out
}

/** Whether a leg's registration, as a read of its brief's run gives it,
 *  names the workflow launch `run` as where it ran (D499). */
function namesLaunch(reg: { text: string; facts: Record<string, unknown> } | undefined, run: string): void {
  expect(reg, 'the read lists the leg').toBeDefined()
  expect(reg!.facts['workflow_run']).toBe(run)
  expect(reg!.text).toContain(`placed in the workflow run "${run}"`)
}

/** What the SubagentStart hook printed for each subagent the replay started,
 *  by recorded line. */
const startContexts = (w: WorkflowBriefsWorld): Map<number, string | null> => {
  const out = new Map<number, string | null>()
  for (const f of w.fired!) {
    if (f.event !== 'SubagentStart') continue
    expect(f.hooks, 'the start reached the subagent-start hook').toContain('subagent-start')
    out.set(f.line, startContext(f.stdout.join('')))
  }
  return out
}

async function readerOutput(w: WorkflowBriefsWorld, reader: Reader): Promise<string> {
  if (reader === 'the session-start packet') {
    const out = JSON.parse(sessionStartHook(w).trim()) as Record<string, unknown>
    const h = out['hookSpecificOutput'] as Record<string, unknown> | undefined
    return String(h?.['additionalContext'] ?? '')
  }
  if (reader === 'the status') {
    await sessionClient(w)
    const status = parseTool(await w.client!.callTool({ name: 'treecontext_status', arguments: {} }))
    return ((status['briefs'] ?? []) as string[]).join('\n')
  }
  const r = spawnCli(['doctor', '--no-debug'], {
    home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') },
  })
  return r.stdout
}

export const workflowBriefsDefiner = (reg: Registry<WorkflowBriefsWorld>): void => {
  const define = stringSteps(reg)

  // ── D502: the catch-all role's brief is refused ───────────────────

  define(/^a store holding no brief$/, async (w) => {
    await openRunWorld(w)
    expect(briefRows(w)).toEqual([])
  })

  define(/^someone writes a brief addressed to the role "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await writeBriefThroughTools(w, role!, run!, key!)
  })

  define(/^a reader of the store by plain SQL finds no brief row$/, (w) => {
    expect(briefRows(w)).toEqual([])
  })

  define(/^the writer of the brief receives a refusal saying the role is every default subagent of every workflow, so a brief for it cannot reach only the subagents meant$/, (w) => {
    const r = w.briefReply!
    expect(r['refused']).toBe(true)
    expect(String(r['reason'])).toContain('that role is every default subagent of every workflow, so a brief for it cannot reach only the subagents meant')
    expect(r['node_id']).toBeUndefined()
  })

  define(/^the same reply says a workflow's subagents are briefed through a named agent type$/, (w) => {
    expect(String(w.briefReply!['reason'])).toContain("A workflow's subagents are briefed through a named agent type")
  })

  // ── D503: and it makes no subagent of a later workflow its leg ────

  define(/^an open run "([^"]+)" with 1 leg, a reviewer$/, async (w, run) => {
    await openRunWorld(w)
    await hooksLeg(w, 'reviewer', 'reviewer', { run: run!, key: 'login-form' })
    const legs = sql<{ agent_type: string }>(w, 'SELECT agent_type FROM session_registry WHERE run = ?', run!)
    expect(legs.map((l) => l.agent_type)).toEqual(['reviewer'])
  })

  define(/^someone wrote a brief addressed to the role "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await writeBriefThroughTools(w, role!, run!, key!)
    expect(w.briefReply!['refused'], 'the brief was refused').toBe(true)
  })

  define(/^a later, unrelated workflow starts (\d+) subagents of the type "([^"]+)" and its result arrives$/, (w, n, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-3-subagents-2-calls.ndjson')
    const starts = w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart')
    expect(starts).toHaveLength(Number(n))
    for (const s of starts) expect(s['agent_type']).toBe(type)
    replay(w)
  })

  define(/^an agent that reads the run "([^"]+)" sees exactly (\d+) leg listed, the reviewer$/, async (w, run, n) => {
    const client = w.client ?? await mcpOver(w)
    const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { run: run! } }))
    const nodes = (reply['nodes'] ?? (reply['handoff'] as Record<string, unknown> | undefined)?.['nodes']) as Array<Record<string, unknown>> | undefined
    expect(nodes, `the read of the run lists its entries: ${JSON.stringify(reply).slice(0, 400)}`).toBeDefined()
    // A run's read lists each leg as its registration (D300).
    const legs = nodes!.filter((x) => (x['metadata'] as Record<string, unknown> | undefined)?.['kind'] === 'leg-registration')
    expect(legs).toHaveLength(Number(n))
    expect(JSON.stringify(legs[0]!['metadata'])).toMatch(/"role":"reviewer"/)
  })

  define(/^a reader of the store by plain SQL finds (\d+) lanes of the type "([^"]+)", each naming the later workflow's run as its only run$/, (w, n, type) => {
    const lanes = sql<{ agent_id: string; workflow_run: string | null; run: string | null }>(w, 'SELECT agent_id, workflow_run, run FROM session_registry WHERE agent_type = ?', type!)
    expect(lanes).toHaveLength(Number(n))
    const launch = workflowLaunchOf(
      w.recorded!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_name'],
      w.recorded!.events.find((e) => e['hook_event_name'] === 'PostToolUse' && workflowLaunchOf(e['tool_name'], e['tool_response']) !== null)!['tool_response'],
    )!
    for (const l of lanes) {
      expect(l.workflow_run).toBe(launch.run)
      expect(l.run, 'no run of a brief').toBeNull()
    }
  })

  // ── D532: a brief stored before beta.5 is kept and not handed out ──

  define(/^a store written before 0\.1\.0-beta\.5 holding a brief addressed to the role "([^"]+)" under the open run "([^"]+)", and checkpoint number (\d+) under the key "([^"]+)"$/, async (w, role, run, n, key) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefAsAnEarlierBuildWrote(w, role!, run!, key!)
    await seedCheckpoints(w, run!, key!, Number(n))
    expect(briefRows(w).map((b) => b.role)).toEqual([role])
    await composeOnBeta4Store(w, run!)
    w.awaitingUpgrade = true
    w.heldRows = snapshotOfRun(w, run!)
    w.heldSearch = searchHeldFor(w, run!)
    expect(sql(w, 'PRAGMA user_version'), 'the store is the beta.4 build\'s').toEqual([{ user_version: 37 }])
    expect(Object.keys(w.heldRows)).toHaveLength(1 + 1 + Number(n))
  })

  define(/^0\.1\.0-beta\.5 runs on that store and a workflow starts a subagent of the type "([^"]+)"$/, async (w, type) => {
    if (w.awaitingUpgrade) await upgradeStore(w)
    recordWorkflow(w, '2.1.328', 'workflow-1-subagent-1-call.ndjson')
    const start = subagentStartLines(w)
    expect(start).toHaveLength(1)
    expect(w.recorded!.events[start[0]!]!['agent_type']).toBe(type)
    replay(w, start[0]!)
  })

  define(/^the context the subagent-start hook emits for that subagent carries no brief$/, (w) => {
    const contexts = startContexts(w)
    expect([...contexts.keys()]).toHaveLength(1)
    const context = [...contexts.values()][0]
    // The hook tells it the one line of D593 and nothing of the brief: the
    // brief's text, which the earlier build wrote and a hand-out would carry,
    // is nowhere in it.
    expect(context).toBe(WORKFLOW_SUBAGENT_START_LINE)
    for (const b of briefTexts(w)) expect(String(context)).not.toContain(b)
  })

  define(/^a reader of the store by plain SQL finds the brief row, the run "([^"]+)" and checkpoint number (\d+) unchanged byte for byte$/, (w, run, n) => {
    expect(sql(w, 'PRAGMA user_version'), 'the store was upgraded').toEqual([{ user_version: 53 }])
    const was = w.heldRows!
    // The columns the earlier store had: any column since added is the
    // upgrade's own and no row's word.
    const now = snapshotOfRun(w, run!, Object.keys(Object.values(was)[0]!))
    for (const [id, row] of Object.entries(was)) {
      expect(now[id], `row ${id} still there`).toBeDefined()
      for (const [col, v] of Object.entries(row)) {
        const ruled = RULED_TO_CHANGE[col]
        if (ruled !== undefined) expect(ruled(v, now[id]![col]!), `row ${id} column ${col}: ${v} to ${now[id]![col]}`).toBe(true)
        else expect(now[id]![col], `row ${id} column ${col} as it was`).toBe(v)
      }
    }
    // The search index holds the same terms for each row, and finds each
    // word of its text in the column it was indexed in, in the same rows.
    expect(searchHeldFor(w, run!)).toEqual(w.heldSearch)
    expect(briefRows(w)).toHaveLength(1)
    const cps = sql(w, `SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$._checkpoint_number') = ?`, run!, Number(n))
    expect(cps).toHaveLength(1)
  })

  define(/^a store written before 0\.1\.0-beta\.5 holding a brief addressed to the role "([^"]+)" under the open run "([^"]+)"$/, async (w, role, run) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefAsAnEarlierBuildWrote(w, role!, run!, 'login-form')
    expect(briefRows(w).map((b) => b.role)).toEqual([role])
  })

  define(/^0\.1\.0-beta\.5 runs on that store and (the session-start packet|the status|the doctor) is read$/, async (w, reader) => {
    w.readerText = await readerOutput(w, reader as Reader)
  })

  define(/^(the session-start packet|the status|the doctor) names that brief as no longer handed out because it is addressed to every default subagent$/, (w, _reader) => {
    expect(w.readerText!).toMatch(/Brief no longer handed out: role "workflow-subagent", run "login-rework", key "login-form"[^\n]*addressed to every default subagent/)
  })

  define(/^(the session-start packet|the status|the doctor) says a workflow's subagents are briefed through a named agent type$/, (w, _reader) => {
    expect(w.readerText!).toContain("A workflow's subagents are briefed through a named agent type")
  })

  // ── D534: a brief for a built-in type, and for a custom one ───────

  define(new RegExp(`^someone writes a brief addressed to the agent type ${SPELLED} naming the run "([^"]+)" and the key "([^"]+)"$`), async (w, type, run, key) => {
    await writeBriefThroughTools(w, roleOf(type!), run!, key!)
  })

  define(new RegExp(`^a reader of the store by plain SQL finds the brief row for ${SPELLED}$`), (w, type) => {
    const rows = briefRows(w)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.role).toBe(roleOf(type!))
    expect(w.briefReply!['refused']).toBeUndefined()
  })

  define(new RegExp(`^the writer of the brief receives one line saying ${SPELLED} is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed$`), (w, type) => {
    const note = w.briefReply!['brief_note']
    expect(typeof note).toBe('string')
    expect(String(note).split('\n')).toHaveLength(1)
    expect(note).toContain(`${type} is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed`)
  })

  define(/^the same line says a custom agent type reaches only its own$/, (w) => {
    expect(String(w.briefReply!['brief_note'])).toContain('a custom agent type reaches only its own')
  })

  define(/^the writer of the brief receives a reply with no line on a built-in type's reach$/, (w) => {
    expect(w.briefReply!['node_id']).toEqual(expect.any(String))
    expect(w.briefReply!['brief_note']).toBeUndefined()
    // No string of the reply speaks of a built-in type: the line the
    // outline's rows draw is the one reply field that does, and it is absent.
    expect(Object.values(w.briefReply!).filter((v) => typeof v === 'string' && v.includes('built-in'))).toEqual([])
  })

  // ── D505: a brief stays in effect until its run is closed ─────────

  define(/^a brief for the agent type "([^"]+)" naming the open run "([^"]+)" and the key "([^"]+)", written in an earlier session$/, async (w, role, run, key) => {
    await openRunWorld(w)
    await w.store!.openRun({ run: run!, by: 'harness' })
    await briefFor(w, role!, run!, key!, { at: Date.now() / 1000 - 3 * DAY })
  })

  define(/^a brief for the agent type "([^"]+)" naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, role, run, key) => {
    await openRunWorld(w)
    await briefFor(w, role!, run!, key!)
    w.brief = { run: run!, key: key! }
  })

  define(/^the run "([^"]+)" closed$/, async (w, run) => {
    await w.store!.openRun({ run: run!, by: 'harness' })
    await w.store!.closeRun({ run: run!, by: 'harness', reason: 'the login form shipped' })
  })

  define(/^a new session starts and a workflow it launches starts a subagent of the type "([^"]+)"$/, (w, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    expect(w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => e['agent_type'])).toContain(type)
    // The recording's session is a session of its own: not the one the
    // brief was written in.
    expect(String(w.recorded!.events[0]!['session_id'])).not.toBe(w.sessionId)
    replay(w, resultLineOf(w))
  })

  define(/^a workflow starts a subagent of the type "([^"]+)"$/, (w, type) => {
    recordWorkflow(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    expect(w.recorded!.events.filter((e) => e['hook_event_name'] === 'SubagentStart').map((e) => e['agent_type'])).toContain(type)
    replay(w, resultLineOf(w))
  })

  define(/^the context the subagent-start hook emits for the reviewer carries the brief$/, (w) => {
    const contexts = startContexts(w)
    expect(contexts.size).toBeGreaterThan(0)
    const brief = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")
    expect(brief).toHaveLength(1)
    for (const [line, context] of contexts) {
      expect(context, `the reviewer started at line ${line} was handed a context`).not.toBeNull()
      expect(context).toContain('carry the login-form of login-rework forward from the checkpoint in effect')
    }
  })

  define(/^the context the subagent-start hook emits for the reviewer carries no brief$/, (w) => {
    const contexts = startContexts(w)
    expect(contexts.size).toBeGreaterThan(0)
    // The reviewer is a named type, so it is told the conditional line of
    // D593 and none of the brief's text.
    for (const [line, context] of contexts) {
      expect(context, `the reviewer started at line ${line}`).toBe(WORKFLOW_RUNNING_START_LINE)
      for (const b of briefTexts(w)) expect(String(context)).not.toContain(b)
    }
  })

  // The six rows: a brief for "reviewer" written <written> days ago and
  // handed out <handed> days ago, and one for `general-purpose`, written 9
  // days ago and handed out 0 days ago.
  define(/^a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written (\d+) days ago and last handed out (\d+) days ago$/, async (w, written, handed) => {
    await openRunWorld(w)
    const now = Date.now() / 1000
    await w.store!.openRun({ run: 'login-rework', by: 'harness', at: now - Number(written) * DAY })
    await briefFor(w, 'reviewer', 'login-rework', 'login-form', { at: now - Number(written) * DAY })
    hooksSubagent(w, 'reviewer', 'reviewer', { TREECONTEXT_TEST_NOW: String(now - Number(handed) * DAY) })
  })

  define(/^a brief for the agent type `general-purpose` naming the open run "search-rework" and the key "search-box", written (\d+) days ago and last handed out (\d+) days ago$/, async (w, written, handed) => {
    const now = Date.now() / 1000
    await w.store!.openRun({ run: 'search-rework', by: 'harness', at: now - Number(written) * DAY })
    await briefFor(w, 'general-purpose', 'search-rework', 'search-box', { at: now - Number(written) * DAY })
    hooksSubagent(w, 'explorer', 'general-purpose', { TREECONTEXT_TEST_NOW: String(now - Number(handed) * DAY) })
  })

  define(/^(the session-start packet|the status|the doctor) is read$/, async (w, reader) => {
    w.readerText = await readerOutput(w, reader as Reader)
  })

  define(new RegExp(`^(the session-start packet|the status|the doctor) names the brief with the role ${SPELLED}, the run "([^"]+)", the key "([^"]+)", its writing (\\d+) days ago and its last handing out (\\d+) days ago$`), (w, _reader, role, run, key, written, handed) => {
    const line = w.readerText!.split('\n').find((l) => l.includes(`Brief in effect: role ${role}, run "${run}", key "${key}"`))
    expect(line, `no line names the brief:\n${w.readerText}`).toBeDefined()
    expect(line).toContain(`written ${written} days ago, last handed out ${handed} days ago`)
  })

  define(new RegExp(`^(the session-start packet|the status|the doctor) says that closing the run "([^"]+)" ends the brief(?: for ${SPELLED})?$`), (w, _reader, run, role) => {
    const lines = w.readerText!.split('\n').filter((l) => l.includes(`Closing the run "${run}" ends the brief`))
    expect(lines, `no line says closing the run "${run}" ends the brief:\n${w.readerText}`).not.toHaveLength(0)
    if (role !== undefined) expect(lines.some((l) => l.includes(`Closing the run "${run}" ends the brief for ${role}`))).toBe(true)
    else expect(lines.some((l) => /role "reviewer"/.test(l))).toBe(true)
  })

  // ── D500: a reviewer and a default subagent, by every route ───────

  define(/^a reviewer subagent of a workflow that worked under the brief naming the run "([^"]+)" and the key "([^"]+)"$/, async (w, run, key) => {
    await openRunWorld(w)
    await briefFor(w, 'reviewer', run!, key!)
    w.brief = { run: run!, key: key! }
    const launch = pickLaunch(w, REVIEWERS.version, REVIEWERS.file, 0)
    await replayLaunch(w, launch)
    const reviewer = launch.reviewers[0]!
    const row = sql<{ run: string | null; run_key: string | null; workflow_run: string | null }>(w, 'SELECT run, run_key, workflow_run FROM session_registry WHERE agent_id = ?', reviewer)
    expect(row).toEqual([{ run: run!, run_key: key!, workflow_run: launch.run }])
    w.picked = { reviewer }
  })

  define(/^a default subagent of the same workflow launch$/, (w) => {
    const d = w.launch!.defaults[0]!
    expect(sql(w, "SELECT 1 FROM session_registry WHERE agent_id = ? AND agent_type = 'workflow-subagent' AND workflow_run = ? AND run IS NULL", d, w.launch!.run)).toHaveLength(1)
    w.picked!.default = d
  })

  define(/^an agent reads the role "([^"]+)", then the workflow's run, then the run "([^"]+)" under the key "([^"]+)", then asks for the default subagent by its id$/, async (w, role, run, key) => {
    w.replies = {
      role: await read(w, 'treecontext_export', { writer: role! }),
      workflow: await read(w, 'treecontext_export', { run: w.launch!.run }),
      briefKey: await read(w, 'treecontext_query', { key_lookup: { run: run!, key: key! } }),
      byId: await read(w, 'treecontext_export', { writer: w.picked!.default! }),
    }
  })

  define(/^each of the agent's three replies, to the read of the role, of the workflow's run and of the brief's run and key, carries the reviewer's lane id$/, (w) => {
    const id = w.picked!.reviewer
    const r = w.replies!
    // The lane's own rows, not its first moment alone (a placed lane's rows
    // are stamped "reviewer@<id>"): its tool calls and its summary row.
    const own = nodesOf(r['role']!).filter((n) => metaOf(n)['_writer_agent_id'] === id)
    expect(own.map((n) => metaOf(n)['kind']), 'the read of the role holds the summary row of the lane').toContain('subagent-summary')
    expect(own.filter((n) => metaOf(n)['kind'] !== 'first-moment' && metaOf(n)['kind'] !== 'subagent-summary').length, 'and its tool calls').toBeGreaterThan(0)
    expect(((r['workflow']!['lanes'] ?? []) as Array<Record<string, unknown>>).map((l) => l['agent_id']), "the read of the workflow's run").toContain(id)
    expect(((r['briefKey']!['legs'] ?? []) as Array<Record<string, unknown>>).map((l) => l['agent_id']), "the read of the brief's run and key").toContain(id)
  })

  define(/^the agent's reply to the read of the workflow's run and its reply to the read by id each carry the default subagent's lane id$/, (w) => {
    const id = w.picked!.default!
    const r = w.replies!
    expect(((r['workflow']!['lanes'] ?? []) as Array<Record<string, unknown>>).map((l) => l['agent_id']), "the read of the workflow's run").toContain(id)
    const own = nodesOf(r['byId']!)
    expect(own.length, 'the read by id').toBeGreaterThan(0)
    for (const n of own) expect(metaOf(n)['_writer_agent_id']).toBe(id)
  })

  // ── D499: a briefed reviewer registered in both runs (recording 2b) ──

  define(/^a workflow launch whose script starts (1) subagent of the type "reviewer" and (2) subagents of the type "workflow-subagent"$/, (w, r, d) => {
    const launch = pickLaunch(w, ONE_THEN_ONE_THEN_TWO.version, ONE_THEN_ONE_THEN_TWO.file, 0)
    expect([launch.reviewers.length, launch.defaults.length]).toEqual([Number(r), Number(d)])
  })

  // D499's When as D812 has it: a named type started while its session's
  // workflow is open waits at its start and is placed in the run at its
  // stop (D669, D671), so the reads come once all 3 have stopped: the
  // launch replayed through the last of their stops, the reviewer's
  // checkpoint written through this build (D802's bridge).
  define(/^the workflow's (3) subagents have stopped$/, async (w, n) => {
    const launch = w.launch!
    const ids = new Set([...launch.reviewers, ...launch.defaults])
    expect(ids.size).toBe(Number(n))
    const lastStop = Math.max(...w.recorded!.events.flatMap((e, i) => (i <= launch.to && e['hook_event_name'] === 'SubagentStop' && ids.has(String(e['agent_id'])) ? [i] : [])))
    const { head } = launchesOf(w.recorded!.events)
    clientRunFilesBeside(w, w.recorded!.version, w.recorded!.file)
    w.fired = replayRecordedSession(w, w.recorded!.events, { lines: (l) => l < head })
    await replayBridged(w, launch, lastStop)
    // Every one of the 3 stopped, the result not yet arrived.
    expect(sql(w, 'SELECT COUNT(*) AS n FROM session_registry WHERE workflow_run = ? AND stopped_at IS NOT NULL', launch.run)).toEqual([{ n: Number(n) }])
  })

  define(/^an agent that reads the workflow's run sees (3) subagents listed, the reviewer among them$/, async (w, n) => {
    const reply = await read(w, 'treecontext_export', { run: w.launch!.run })
    const lanes = ((reply['lanes'] ?? []) as Array<Record<string, unknown>>).map((l) => String(l['agent_id']))
    expect(lanes.sort()).toEqual([...w.launch!.reviewers, ...w.launch!.defaults].sort())
    expect(lanes).toHaveLength(Number(n))
    expect(lanes).toContain(w.launch!.reviewers[0])
    w.replies = { workflow: reply }
  })

  define(/^a reader of the store by plain SQL finds the reviewer's lane naming the workflow's run and the run "([^"]+)" with the key "([^"]+)"$/, (w, run, key) => {
    expect(sql(w, 'SELECT workflow_run, run, run_key FROM session_registry WHERE agent_id = ?', w.launch!.reviewers[0]!)).toEqual([{ workflow_run: w.launch!.run, run: run!, run_key: key! }])
  })

  define(/^an agent that reads the workflow's run sees "([^"]+)" and "([^"]+)" beside the reviewer and beside neither default subagent$/, (w, run, key) => {
    const runRead = w.replies!['workflow']!['run_read'] as Record<string, unknown>
    const briefed = (runRead['under_a_brief'] ?? []) as Array<Record<string, unknown>>
    expect(briefed.map((b) => [b['agent_id'], b['brief_run'], b['brief_key']])).toEqual([[w.launch!.reviewers[0], run, key]])
    for (const d of w.launch!.defaults) expect(briefed.map((b) => b['agent_id'])).not.toContain(d)
  })

  // ── D499: the brief's run names each leg's launch (recording 2b) ─────

  define(/^a reviewer leg of that brief that ran in a first workflow launch$/, async (w) => {
    const launch = pickLaunch(w, ONE_THEN_ONE_THEN_TWO.version, ONE_THEN_ONE_THEN_TWO.file, 0)
    expect(launch.reviewers).toHaveLength(1)
    await replayLaunch(w, launch)
    w.launches = [launch]
  })

  define(/^a second workflow launch starts a subagent of the type "reviewer"$/, async (w) => {
    const { launches } = launchesOf(w.recorded!.events)
    const second = launches[1]!
    expect([second.reviewers.length, second.defaults.length]).toEqual([1, 0])
    w.launch = second
    await replayLaunch(w, second)
    w.launches = [...w.launches!, second]
  })

  define(/^an agent that reads the run "([^"]+)" sees the first leg beside the first launch's run and the second leg beside the second launch's run$/, async (w, run) => {
    const [first, second] = w.launches!
    const regs = registrationsOf(await read(w, 'treecontext_export', { run: run! }))
    expect([...regs.keys()].sort()).toEqual([first!.reviewers[0]!, second!.reviewers[0]!].sort())
    expect(first!.run).not.toBe(second!.run)
    namesLaunch(regs.get(first!.reviewers[0]!), first!.run)
    namesLaunch(regs.get(second!.reviewers[0]!), second!.run)
  })

  // ── D500: a reviewer writes the next number; D500: its default
  // neighbours; D549: one launch's reviewers each write their own ────────
  // Recording 2b (D811), its reviewers' calls made through this build
  // (replayBridged). Its second launch is 1 reviewer alone, its third 2
  // reviewers at once; its first 1 reviewer beside 2 default subagents.

  const launchOf2b = (w: WorkflowBriefsWorld, n: number, reviewers: number, defaults: number): RecordedLaunch => {
    const launch = pickLaunch(w, ONE_THEN_ONE_THEN_TWO.version, ONE_THEN_ONE_THEN_TWO.file, n)
    expect([launch.reviewers.length, launch.defaults.length]).toEqual([reviewers, defaults])
    return launch
  }

  define(/^a workflow's script starts a subagent of the type "reviewer", which writes a checkpoint and stops$/, async (w) => {
    await replayLaunch(w, launchOf2b(w, 1, 1, 0))
    expect(writtenBy(w, w.launch!).size, 'the reviewer wrote through this build').toBe(1)
  })

  define(/^a workflow's script starts (1|2) subagents of the type "reviewer" and each writes a checkpoint$/, async (w, n) => {
    await replayLaunch(w, launchOf2b(w, Number(n) === 1 ? 1 : 2, Number(n), 0))
    expect(writtenBy(w, w.launch!).size).toBe(Number(n))
  })

  /** The context the start hook printed for each of the launch's reviewers. */
  const reviewerContexts = (w: WorkflowBriefsWorld): string[] => {
    const starts = new Set(w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && w.launch!.reviewers.includes(String(e['agent_id'])) ? [i] : [])))
    const out = [...startContexts(w)].filter(([line]) => starts.has(line)).map(([, c]) => String(c ?? ''))
    expect(out).toHaveLength(w.launch!.reviewers.length)
    return out
  }

  define(/^the context the subagent-start hook emits for the reviewer carries the brief and checkpoint number (\d+)'s text whole$/, (w, n) => {
    const [brief] = sql<{ content: string }>(w, "SELECT content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")
    const cp = w.cps![cpLabel(w.brief!.run, w.brief!.key, Number(n))]!
    const [row] = sql<{ content: string }>(w, 'SELECT content FROM nodes WHERE node_id = ?', cp)
    for (const c of reviewerContexts(w)) {
      expect(c).toContain(String(brief!.content))
      expect(c).toContain(String(row!.content))
      expect(c).toContain(`Checkpoint number ${n} is in effect under "${w.brief!.key}"`)
    }
  })

  define(/^a reader of the store by plain SQL finds no query in the reviewer's lane before that context$/, (w) => {
    const reviewer = w.launch!.reviewers[0]!
    const tools = sql<{ tool: string | null }>(w, "SELECT json_extract(metadata_json, '$.tool_name') AS tool FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? ORDER BY created_at", reviewer).map((r) => r.tool)
    // The lane holds its calls (positive), none of them a read of the journal.
    expect(tools.filter((t) => t !== null).length, 'the reviewer\'s calls').toBeGreaterThan(0)
    expect(tools.filter((t) => t === 'mcp__treecontext__treecontext_query' || t === 'mcp__treecontext__treecontext_export'), 'a query of the journal').toEqual([])
  })

  define(/^the harness looking up the key "([^"]+)" receives checkpoint number (\d+), superseding number (\d+)$/, (w, key, num, prev) => {
    const l = w.store!.lookupKey({ run: w.brief!.run, key: key! })
    expect(l.checkpoints.map((c) => c.number)).toEqual([Number(num)])
    const cp = l.checkpoints[0]!
    const reviewer = w.launch!.reviewers[0]!
    // The reviewer's own call wrote it: its node, its lane once the echo
    // drained, superseding the one it started from.
    expect(cp.nodeId).toBe(writtenBy(w, w.launch!).get(reviewer))
    expect(cp.writerAgentId, 'its writer, from the echo').toBe(reviewer)
    const [prior] = sql<{ node_id: string }>(w, "SELECT node_id FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$._checkpoint_number') = ?", Number(prev))
    const [m] = sql<{ m: string }>(w, 'SELECT metadata_json AS m FROM nodes WHERE node_id = ?', cp.nodeId)
    const meta = JSON.parse(m!.m) as Record<string, unknown>
    expect([meta['_checkpoint_number'], meta['supersedes']]).toEqual([Number(num), [prior!.node_id]])
  })

  define(/^the context the subagent-start hook emits for each default subagent carries no brief$/, (w) => {
    const starts = new Set(w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && w.launch!.defaults.includes(String(e['agent_id'])) ? [i] : [])))
    const contexts = [...startContexts(w)].filter(([line]) => starts.has(line))
    expect(contexts).toHaveLength(w.launch!.defaults.length)
    for (const [, c] of contexts) expect(c).toBe(WORKFLOW_SUBAGENT_START_LINE)
  })

  define(/^the harness looking up the key "([^"]+)" receives no checkpoint written by either default subagent$/, (w, key) => {
    const l = w.store!.lookupKey({ run: w.brief!.run, key: key! })
    // The lookup holds the reviewer's checkpoint (the needle can fire), and
    // none of the defaults'.
    expect(l.checkpoints.map((c) => c.writerAgentId)).toEqual([w.launch!.reviewers[0]])
    for (const d of w.launch!.defaults) expect(sql(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$._writer_agent_id') = ?", d)).toEqual([])
  })

  define(/^a reader of the store by plain SQL finds a lane for each default subagent holding its tool calls and a summary row$/, (w) => {
    for (const d of w.launch!.defaults) {
      const rows = sql<{ kind: string | null; tool: string | null }>(w, "SELECT json_extract(metadata_json, '$.kind') AS kind, json_extract(metadata_json, '$.tool_name') AS tool FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", d)
      expect(rows.filter((r) => r.tool !== null).length, `${d}'s calls`).toBeGreaterThan(0)
      expect(rows.filter((r) => r.kind === 'subagent-summary'), `${d}'s summary`).toHaveLength(1)
    }
  })

  define(/^the subagent-stop hook's output blocks neither default subagent's stop$/, (w) => {
    const stops = w.fired!.filter((f) => f.event === 'SubagentStop' && w.launch!.defaults.includes(String(f.payload['agent_id'])))
    expect(stops).toHaveLength(w.launch!.defaults.length)
    for (const f of stops) {
      expect(f.hooks, 'the stop reached the subagent-stop hook').toContain('subagent-stop')
      const decisions = f.stdout.flatMap((o) => o.split('\n')).flatMap((l) => { try { return [(JSON.parse(l) as Record<string, unknown>)['decision']] } catch { return [] } })
      expect(decisions.filter((d) => d === 'block')).toEqual([])
    }
  })

  define(/^the context the subagent-start hook emits for each of the (\d+) reviewers carries checkpoint number (\d+)$/, (w, n, num) => {
    const contexts = reviewerContexts(w)
    expect(contexts).toHaveLength(Number(n))
    for (const c of contexts) expect(c).toContain(`Checkpoint number ${num} is in effect under "${w.brief!.key}"`)
  })

  define(/^the harness looking up the key "([^"]+)" receives (\d+) checkpoints in effect, numbered (\d+) to (\d+), no number written twice$/, (w, key, n, first, last) => {
    const l = w.store!.lookupKey({ run: w.brief!.run, key: key! })
    const numbers = l.checkpoints.map((c) => c.number)
    expect(numbers).toHaveLength(Number(n))
    expect(new Set(numbers).size).toBe(numbers.length)
    expect([Math.min(...numbers.map(Number)), Math.max(...numbers.map(Number))]).toEqual([Number(first), Number(last)])
    // Each the reviewer's own, in its own lane once its echo drained.
    const wrote = writtenBy(w, w.launch!)
    expect(l.checkpoints.map((c) => [c.writerAgentId, c.nodeId]).sort()).toEqual([...wrote.entries()].sort())
  })

  define(/^the line beside the workflow's result says (\d+) subagents worked under the brief$/, (w, n) => {
    expect(besideTheResult(w)).toContain(` ${n} subagent${Number(n) === 1 ? '' : 's'} worked under the brief of the run "${w.brief!.run}" and the key "${w.brief!.key}".`)
  })

  const numberOf = (w: WorkflowBriefsWorld, node: string): number => Number(sql<{ n: number }>(w, "SELECT json_extract(metadata_json, '$._checkpoint_number') AS n FROM nodes WHERE node_id = ?", node)[0]!.n)

  define(/^the line beside the workflow's result names the reviewer with checkpoint number (\d+)$/, (w, num) => {
    const wrote = [...writtenBy(w, w.launch!).entries()]
    expect(wrote).toHaveLength(1)
    const [reviewer, node] = wrote[0]!
    expect(numberOf(w, node!)).toBe(Number(num))
    expect(besideTheResult(w)).toMatch(new RegExp(`"${reviewer}"[^;]*, under the brief of the run "${w.brief!.run}" and the key "${w.brief!.key}", writing checkpoint ${num} there`))
  })

  define(/^the line beside the workflow's result names each reviewer with the checkpoint number it wrote$/, (w) => {
    const line = besideTheResult(w)
    for (const [reviewer, node] of writtenBy(w, w.launch!)) {
      expect(line).toMatch(new RegExp(`"${reviewer}"[^;]*, under the brief of the run "${w.brief!.run}" and the key "${w.brief!.key}", writing checkpoint ${numberOf(w, node)} there`))
    }
  })

  // ── D505 outline, the row of 1 reviewer among 1 subagent: the second
  // launch of recording 2b (wreviewtwo), a launch that has nothing to do with
  // the brief's run "login-rework" under the key "login-form". The brief is
  // 9 days old (the test clock moves the hand-out), its reviewer writes a
  // checkpoint through this build; the line beside the result names it.
  define(/^a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written (\d+) days ago$/, async (w, written) => {
    await openRunWorld(w)
    const now = Date.now() / 1000
    await w.store!.openRun({ run: 'login-rework', by: 'harness', at: now - Number(written) * DAY })
    await briefFor(w, 'reviewer', 'login-rework', 'login-form', { at: now - Number(written) * DAY })
    w.brief = { run: 'login-rework', key: 'login-form' }
  })

  // The two rows (D1327): 1 reviewer among 3 (the first launch of recording
  // 2b: a reviewer beside 2 default subagents) and 2 reviewers among 2 (its
  // third launch).
  define(/^a workflow that has nothing to do with "login-rework" starts (1|2) subagents of the type "reviewer" among its (3|2), each writing a checkpoint, and its result arrives$/, async (w, reviewers, among) => {
    const launch = launchOf2b(w, Number(reviewers) === 1 ? 0 : 2, Number(reviewers), Number(among) - Number(reviewers))
    expect(launch.run, 'the launch is not the brief\'s run').not.toBe(w.brief!.run)
    await replayLaunch(w, launch)
    expect(writtenBy(w, launch).size, 'the reviewer wrote through this build').toBe(Number(reviewers))
  })

  define(/^the line beside the workflow's result names each of the (1|2) reviewers by its id with the run "login-rework" and the checkpoint number it wrote there$/, (w, n) => {
    const line = besideTheResult(w)
    const wrote = [...writtenBy(w, w.launch!).entries()]
    expect(wrote).toHaveLength(Number(n))
    // the reviewers are picked out from the launch's other subagents: no
    // default subagent of it, which ended with a summary under no brief, is named
    // step-lint: allow unearned-absence -- tests/mutants/fx13-text-reading.json row "names every subagent that ended with a summary, the defaults among the reviewers" makes the line name the defaults and turns this red
    for (const d of w.launch!.defaults) expect(line, `the default subagent "${d}" is not named`).not.toContain(`"${d}"`)
    for (const [reviewer, node] of wrote) {
      expect(numberOf(w, node)).toBeGreaterThan(0)
      expect(line).toContain(`"${reviewer}"`)
      expect(line).toMatch(new RegExp(`"${reviewer}"[^;]*, under the brief of the run "login-rework" and the key "login-form", writing checkpoint ${numberOf(w, node)} there`))
    }
  })

  // ── D500/D499 outline: a launch of reviewers and default subagents ─
  // Only the sizes a recording holds bind (LAUNCH_SIZES): 2 reviewers and
  // 0 default subagents (2.1.328), 2 and 2 (2.1.330's first launch), 1 and
  // 2 (recording 2b's first launch). The
  // checkpoint in effect is the journal's own state, written through the
  // library before the replay.

  define(/^a brief for the agent type "([^"]+)" naming the run "([^"]+)", the key "([^"]+)" and the reviewer as its checkpointer$/, async (w, role, run, key) => {
    await openRunWorld(w)
    await briefFor(w, role!, run!, key!, { checkpointer: role! })
    w.brief = { run: run!, key: key! }
  })

  define(/^checkpoint number (\d+) in effect under the key "([^"]+)"$/, async (w, n, key) => {
    // Earlier reviewer legs' checkpoints, the last of them number n.
    await seedCheckpoints(w, w.brief!.run, key!, Number(n), 'reviewer')
  })

  // "1 subagent" where the scenario spells one, "1 subagents" where an
  // outline's row puts its number in the plural sentence.
  const sizes = LAUNCH_SIZES.map((s) => `${s.reviewers} subagents? of the type "reviewer" and ${s.defaults}`).join('|')
  define(new RegExp(`^a workflow's script that starts (${sizes}) subagents of the type "workflow-subagent"$`), (w, size) => {
    const [reviewers, defaults] = /^(\d+) .* and (\d+)$/.exec(size!)!.slice(1).map(Number)
    const s = LAUNCH_SIZES.find((x) => x.reviewers === reviewers && x.defaults === defaults)!
    const launch = pickLaunch(w, s.version, s.file, s.launch)
    expect(launch.reviewers).toHaveLength(reviewers!)
    expect(launch.defaults).toHaveLength(defaults!)
  })

  define(/^the workflow runs and its result arrives$/, async (w) => {
    await replayLaunch(w, w.launch!)
    const result = w.fired!.find((f) => f.line >= w.launch!.from && f.line <= w.launch!.to && f.event === 'UserPromptSubmit' && taskNotificationOf(f.payload['prompt'])?.status === 'completed')
    expect(result, "the launch's result arrived").toBeDefined()
  })

  define(/^an agent that reads the workflow's run sees (\d+) subagents listed, with "([^"]+)" and "([^"]+)" beside each of the (\d+) reviewers$/, async (w, total, run, key, n) => {
    const reply = await read(w, 'treecontext_export', { run: w.launch!.run })
    const lanes = (reply['lanes'] ?? []) as Array<Record<string, unknown>>
    expect(lanes.map((l) => l['agent_id']).sort()).toEqual([...w.launch!.reviewers, ...w.launch!.defaults].sort())
    expect(lanes).toHaveLength(Number(total))
    const runRead = reply['run_read'] as Record<string, unknown>
    const briefed = (runRead['under_a_brief'] ?? []) as Array<Record<string, unknown>>
    expect(briefed.map((b) => b['agent_id']).sort()).toEqual([...w.launch!.reviewers].sort())
    expect(briefed).toHaveLength(Number(n))
    for (const b of briefed) expect([b['brief_run'], b['brief_key']]).toEqual([run, key])
  })

  define(/^the context the subagent-start hook emits for each reviewer carries checkpoint number (\d+)$/, (w, n) => {
    const reviewerStarts = new Set(w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && w.launch!.reviewers.includes(String(e['agent_id'])) ? [i] : [])))
    const contexts = [...startContexts(w)].filter(([line]) => reviewerStarts.has(line))
    expect(contexts).toHaveLength(w.launch!.reviewers.length)
    const cp = sql<{ node_id: string; content: string }>(w, `SELECT node_id, content FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'checkpoint' AND json_extract(metadata_json, '$._checkpoint_number') = ?`, Number(n))
    expect(cp).toHaveLength(1)
    for (const [line, context] of contexts) {
      expect(context, `the reviewer started at line ${line}`).toContain(`Checkpoint number ${n} is in effect under "${w.brief!.key}"`)
      expect(context).toContain(cp[0]!.node_id)
      expect(context).toContain(String(cp[0]!.content))
    }
  })

  define(/^a reader of the store by plain SQL finds (\d+) lanes of the type "workflow-subagent", none handed a brief$/, (w, n) => {
    const lanes = sql<{ agent_id: string; run: string | null; brief_id: string | null; kind: string | null }>(w, "SELECT agent_id, run, brief_id, kind FROM session_registry WHERE agent_type = 'workflow-subagent' AND workflow_run = ?", w.launch!.run)
    expect(lanes).toHaveLength(Number(n))
    for (const l of lanes) expect({ run: l.run, brief_id: l.brief_id, kind: l.kind }, `the lane ${l.agent_id}`).toEqual({ run: null, brief_id: null, kind: null })
    // What each was told at its start: the one line of D593, no brief.
    const defaultStarts = new Set(w.recorded!.events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStart' && w.launch!.defaults.includes(String(e['agent_id'])) ? [i] : [])))
    for (const [line, context] of startContexts(w)) if (defaultStarts.has(line)) expect(context).toBe(WORKFLOW_SUBAGENT_START_LINE)
  })

  define(/^an agent that reads the run "([^"]+)" sees this workflow launch named beside each of its (\d+) reviewer legs$/, async (w, run, n) => {
    const regs = registrationsOf(await read(w, 'treecontext_export', { run: run! }))
    expect([...regs.keys()].sort()).toEqual([...w.launch!.reviewers].sort())
    expect(regs.size).toBe(Number(n))
    for (const id of w.launch!.reviewers) namesLaunch(regs.get(id), w.launch!.run)
  })

  define(/^an agent that reads the role "([^"]+)" sees (\d+) lanes from this launch, each with its own id$/, async (w, role, n) => {
    const nodes = nodesOf(await read(w, 'treecontext_export', { writer: role! }))
    // Each lane by its own rows (its summary row), not its first moment alone.
    const ids = new Set(nodes.filter((x) => metaOf(x)['kind'] === 'subagent-summary').map((x) => String(metaOf(x)['_writer_agent_id'])).filter((id) => w.launch!.reviewers.includes(id)))
    expect(ids.size).toBe(Number(n))
    expect([...ids].sort()).toEqual([...w.launch!.reviewers].sort())
  })

  // ── fx9, read list MOVED: an old brief and the subagent that joins its run ──
  // The checkpoint number is a size that does not repeat (D664's note): the
  // harness writes numbers 1 to 3 through the library, as earlier legs
  // did, and the recorded reviewer of the second launch of
  // workflow-reviewers-one-then-one-then-two (a launch with nothing to do
  // with the run "login-rework"), replayed through this build, writes
  // number 4. The session that starts is a session start's hook over the
  // store after the brief was written and before the launch.
  define(/^a session starts, and an unrelated workflow starts a subagent of the type "reviewer" that writes checkpoint number (4) under "login-form" and its result arrives$/, async (w, n) => {
    expect(w.brief, 'the Given wrote the brief').toEqual({ run: 'login-rework', key: 'login-form' })
    await seedCheckpoints(w, 'login-rework', 'login-form', Number(n) - 1, 'reviewer')
    w.readerText = await readerOutput(w, 'the session-start packet')
    const launch = launchOf2b(w, 1, 1, 0)
    expect(launch.run, 'the launch is not the brief\'s run').not.toBe('login-rework')
    await replayLaunch(w, launch)
    expect(writtenBy(w, launch).size, 'the reviewer wrote through this build').toBe(1)
  })

  define(/^the session-start packet names the brief with the role "reviewer", the run "login-rework" and the key "login-form"$/, (w) => {
    const line = w.readerText!.split('\n').find((l) => l.includes('Brief in effect: role "reviewer", run "login-rework", key "login-form"'))
    expect(line, `no line names the brief:\n${w.readerText}`).toBeDefined()
    expect(line).toContain('written 9 days ago')
  })

  define(/^the line beside the workflow's result names the reviewer subagent by its id with the run "login-rework" and checkpoint number (4)$/, (w, num) => {
    const wrote = [...writtenBy(w, w.launch!).entries()]
    expect(wrote).toHaveLength(1)
    const [reviewer, node] = wrote[0]!
    expect(numberOf(w, node!)).toBe(Number(num))
    expect(besideTheResult(w)).toMatch(new RegExp(`"${reviewer}"[^;]*, under the brief of the run "login-rework" and the key "login-form", writing checkpoint ${num} there`))
  })
}
