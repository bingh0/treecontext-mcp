/**
 * What every subagent of every recorded session reads as (unit 2 of the
 * beta.5 build, src/subagent-endings.ts): each recording of Claude Code
 * replayed whole through the commands install wires, drained, and each
 * subagent's ending read from the store, beside its summary row. The
 * expected table is the census the unit's report gives; a change in what
 * any recorded subagent reads as fails here, by name.
 *
 * Each recording that has the client's run files is replayed with them
 * where the client keeps them, as the client writes them beside every
 * workflow it runs; and each lane's placement in its run is held (D669:
 * at its start or launch, by its stop's transcript path, or by the run
 * file), no lane left waiting for its run.
 *
 * Also the run's read: a stalled attempt and its restarts joined by the
 * client's run file as extra detail where the file is found, "unknown"
 * where it is not (D611).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, RECORDED_HOOK_EVENTS } from './journal/standins.js'
import type { FlatStore } from '../src/flat-store.js'
import { AGENT_TOOL_NAMED_WAIT, workflowRunOfTranscriptPath } from '../src/workflow-runs.js'
import { endingOf, NOTICED_BY_FAILURE_EVENT, OUTCOME_WITH_SUMMARY as S, OUTCOME_NO_SUMMARY as N, OUTCOME_NO_STOP as X, OUTCOME_LIVE as L, CLIENT_DETAIL_SAYS } from '../src/subagent-endings.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

/** Each recorded subagent (its id's first 8 characters) and what it reads
 *  as: its outcome, and its summary row's text or null. An agent the
 *  client's own internal agent sent only a stop for (no start, no type)
 *  is no subagent of the registry, `unregistered`. */
type Row = [agent: string, outcome: string, summary: string | null]
const EXPECTED: Record<string, Row[]> = {
  '2.1.319/manual-compaction.ndjson': [],
  '2.1.319/parallel-batch-hook-block-mcp-errors-subagent.ndjson': [['a9f2af13', S, 'done']],
  '2.1.319/repo-reading-and-long-output.ndjson': [],
  '2.1.319/serial-failures-and-denials.ndjson': [],
  '2.1.321/success-reading-like-trouble.ndjson': [],
  '2.1.327/agent-tool-background-return.ndjson': [['a20b207a', S, 'gamma']],
  '2.1.327/agent-tool-failures-and-turn-limits.ndjson': [['a8fac67e', X, null], ['aa86246d', X, null], ['a387f545', X, null], ['a2f5d27b', X, null]],
  '2.1.327/agent-tool-resumed-subagent.ndjson': [['ac085a6c', X, null]],
  '2.1.327/terminal-clear-stop-restart.ndjson': [
    ['a9b0d663', S, 'done'], ['a855a6c0', S, 'done'], ['aa2d6d88', S, 'done'],
    ['a352e3ec', 'unregistered', null], ['a6248958', 'unregistered', null],
    ['a50f7f04', X, null], ['a82b73d4', X, null], ['aa5e7e2c', X, null],
    ['abea0b80', 'unregistered', null], ['a02e96f5', 'unregistered', null], ['af032f03', 'unregistered', null],
    ['a8f238da', 'unregistered', null], ['abacd99a', 'unregistered', null], ['ad488f24', 'unregistered', null],
  ],
  '2.1.327/workflow-identical-subagents.ndjson': [['acf7c533', S, 'same'], ['a098f155', S, 'same'], ['aaa023d6', S, 'same']],
  '2.1.327/workflow-launch-and-result.ndjson': [['ab46aa52', S, 'alpha'], ['a6f22726', S, 'beta']],
  '2.1.327/workflow-nested.ndjson': [['a991caea', S, 'outer1'], ['a5620e84', S, 'outer2'], ['ab792b1f', S, 'inner1'], ['a51ed048', S, 'inner2'], ['ac380417', S, 'inner3']],
  '2.1.327/workflow-stall-all-attempts.ndjson': [
    ['a0e9d442', X, null], ['aa447fd8', S, 'w700'], ['adec5e7c', S, 'w1100'], ['a2bc0c7f', S, 'w1600'], ['ab622c8b', S, 'w2400'],
    ['a940f5ec', X, null], ['a72b3f1e', X, null], ['ade63a0f', X, null], ['a45219dc', X, null], ['a4f8c3c5', X, null],
  ],
  '2.1.327/workflow-stall-restarts.ndjson': [
    ['a4322340', S, 'a0'], ['af6478e1', X, null], ['af4c5870', X, null], ['a20e2966', X, null], ['a834f6fc', S, 'a4'], ['a45de3b1', S, 'a5'],
    ['a8504ee3', X, null], ['a2923967', X, null], ['a3f05cf8', X, null], ['a47013ce', X, null], ['a52f2219', S, 'a3'], ['a81dadbf', S, 'a9'],
    ['ae6cf83d', S, 'a6'], ['ab32cde4', X, null], ['af6912e4', S, 'a8'], ['a538b4a4', S, 'a2'], ['a4247e04', S, 'a7'], ['a35b376a', S, 'a1'],
  ],
  '2.1.327/workflow-stopped-and-relaunched.ndjson': [['af648895', S, 'quick'], ['a814dfe5', X, null], ['a28a77ef', X, null], ['a2606745', S, 'slow1'], ['a455058f', S, 'slow2']],
  '2.1.327/workflow-stopped-by-tool.ndjson': [['a894bdea', S, 'quick'], ['a3776675', X, null], ['ab8f6ecf', X, null]],
  '2.1.327/workflow-structured-reply-fails-validation.ndjson': [['aa26a05c', N, null], ['ab5fdbba', S, 'fine']],
  '2.1.327/workflow-subagent-endings.ndjson': [
    // a48961e0, of the named type `limited` (maxTurns 1), read as live until
    // unit 2b: a named type a workflow's script starts is a lane of its run
    // (D671), placed here by the client's run file (D669), and the run's
    // result settles its live lanes as ended without a stop event
    // (D494 as D635 amends it).
    ['ab3a5708', S, '{"answer":"x"}'], ['a0911c81', S, 'zebra-quartz-71'], ['a48961e0', X, null], ['a1eb4c6f', X, null],
    ['a5438e79', S, null], ['abc91545', S, null], ['aa3c80bb', S, null], ['a541d5e6', S, '{"answer":"y"}'],
  ],
  // 2.1.328 (unit 2b, D669): a lane its start could not place is placed by
  // its stop's transcript path (two-workflows-*, the named type `reviewer`)
  // or, never stopping, by the client's run file at its run's result or when
  // the client's list drops its run (the turn limits, the stopped run of
  // one-name-one-stopped). The killed session's three are live: the session
  // after the kill is a new one no event links to it, and its start noticed
  // nothing (journal-workflow-continuity's D489/D528 scenarios own that).
  '2.1.328/agent-tool-resumed-after-summary.ndjson': [['acab69e9', S, 'found 3 callers']],
  '2.1.328/agent-tool-turn-limit-6.ndjson': [['a750250f', X, null]],
  '2.1.328/main-turn-output-cap.ndjson': [],
  '2.1.328/main-turn-refused.ndjson': [],
  '2.1.328/session-killed-with-workflow-running.ndjson': [['a3d009d9', L, null], ['a2eeaa79', L, null], ['a84d8a95', L, null]],
  '2.1.328/two-workflows-at-once.ndjson': [['a397b883', S, 'a1'], ['a3335190', S, 'a2'], ['a8f2f708', S, 'a3'], ['a7e2d13b', S, 'b1'], ['a66df05b', S, 'b2']],
  '2.1.328/two-workflows-one-name-one-stopped.ndjson': [['a0a06680', X, null], ['a0c19531', X, null], ['a9be6b74', S, 's1'], ['aedb179e', S, 's2']],
  '2.1.328/workflow-1-subagent-1-call.ndjson': [['a315a5c8', S, 'one']],
  '2.1.328/workflow-2-subagents-no-calls.ndjson': [['a7fc8b87', S, 'word1'], ['abb81ee0', S, 'word2']],
  '2.1.328/workflow-3-subagents-2-calls.ndjson': [['a646b21b', S, 'done1'], ['a7376df1', S, 'done2'], ['a392e259', S, 'done3']],
  '2.1.328/workflow-identical-notes.ndjson': [['afcd8873', S, 'noted'], ['a2002d14', S, 'noted'], ['ad28b271', S, 'noted']],
  '2.1.328/workflow-identical-read.ndjson': [
    ['a18f1f59', S, 'Step 1 and step 2 are both done. The file `/probe/work/src/auth.ts` was read twice with the same parameter, and both reads returned the same content.\n\nread'],
    ['a9ec7f31', S, 'read'], ['ae3d01c3', S, 'read'],
  ],
  '2.1.328/workflow-main-agent-works-alongside.ndjson': [['a921a7a4', S, 'done1'], ['af7daa9a', S, 'done2'], ['ac4df8b7', S, 'done3']],
  '2.1.328/workflow-named-agent-type.ndjson': [['a83ee46d', S, 'r1'], ['afd596c4', S, 'r2']],
  '2.1.328/workflow-relaunch-2-replayed-1-ran.ndjson': [['ad41ab4e', S, 'q1'], ['afabaaf4', S, 'q2'], ['abf8bad2', X, null], ['a7f7dcba', S, 'slow']],
  '2.1.328/workflow-relaunch-of-finished-run.ndjson': [['afc78599', S, 'q1'], ['a9257295', S, 'q2'], ['aec8a29e', S, 'q3']],
  '2.1.328/workflow-relaunched-twice-none-replayed.ndjson': [
    ['a3d1cab7', X, null], ['a8ac832e', X, null], ['a6224114', X, null], ['a407708f', X, null], ['ae4d593b', X, null], ['a0506cab', X, null],
    ['a6cd7074', S, 's1'], ['a83de27a', S, 's2'], ['a99b70cb', S, 's3'],
  ],
  '2.1.328/workflow-subagent-in-worktree.ndjson': [['a1f07a08', S, 'main'], ['ae4d432b', S, 'tree']],
  '2.1.328/workflow-subagent-resume-refused.ndjson': [['a5145439', S, 'first']],
  '2.1.328/workflow-turn-limits-3-and-6.ndjson': [['a7eaa86e', X, null], ['a9562df2', X, null]],
  '2.1.328/workflow-worktree-create-hook-prints-no-path.ndjson': [['a00ee607', S, 'main']],
}

/** How each lane of a workflow recording is placed in its run (D669): the
 *  run each of the census's subagents names and what placed it; any
 *  subagent not listed names no run. */
const PLACED: Record<string, Array<[agent: string, by: string]>> = {
  '2.1.327/workflow-subagent-endings.ndjson': [['a48961e0', 'run-file']],
  '2.1.328/two-workflows-at-once.ndjson': [['a397b883', 'stop-path'], ['a3335190', 'stop-path'], ['a8f2f708', 'stop-path'], ['a7e2d13b', 'stop-path'], ['a66df05b', 'stop-path']],
  '2.1.328/two-workflows-one-name-one-stopped.ndjson': [['a0a06680', 'run-file'], ['a0c19531', 'run-file'], ['a9be6b74', 'stop-path'], ['aedb179e', 'stop-path']],
  '2.1.328/workflow-named-agent-type.ndjson': [['a83ee46d', 'stop-path'], ['afd596c4', 'stop-path']],
  '2.1.328/workflow-turn-limits-3-and-6.ndjson': [['a7eaa86e', 'run-file'], ['a9562df2', 'run-file']],
}

describe('every recorded subagent reads as one of the three outcomes, or live, by its own events', () => {
  const files = ['2.1.319', '2.1.321', '2.1.327', '2.1.328'].flatMap((v) => readdirSync(join(RECORDED_HOOK_EVENTS, v)).filter((f) => f.endsWith('.ndjson')).map((f) => `${v}/${f}`))

  it('the census names every recording', () => {
    expect(files.sort()).toEqual(Object.keys(EXPECTED).sort())
  })

  for (const file of files) {
    it(file, async () => {
      const [version, name] = file.split('/') as [string, string]
      const w = world()
      await openCaptureWorld(w)
      const events = recordedSession(version, name)
      // The client's own run files where it keeps them, where the recording
      // has them: the client writes them beside every workflow it runs, and
      // a lane its events could not place is placed by them (D669).
      if (existsSync(join(RECORDED_HOOK_EVENTS, version, 'run-files', name.replace(/\.ndjson$/, '')))) clientRunFilesBeside(w, version, name)
      replayRecordedSession(w, events)
      await drainStaging(w)
      const db = new DatabaseSync(w.dbPath!, { readOnly: true })
      const got: Row[] = []
      const census: string[] = []
      // Which run the client's own record puts each subagent in (R9): the
      // run its stop's transcript path names, else the one run file that
      // names it among the agents it started; none for any other.
      const recordedRun = new Map<string, string>()
      const runFiles = join(RECORDED_HOOK_EVENTS, version, 'run-files', name.replace(/\.ndjson$/, ''))
      if (existsSync(runFiles)) {
        for (const f of readdirSync(runFiles, { recursive: true }).map(String).filter((p) => p.endsWith('journal.jsonl'))) {
          const run = workflowRunOfTranscriptPath(join(runFiles, f))!
          for (const l of readFileSync(join(runFiles, f), 'utf8').split('\n').filter(Boolean)) {
            const v = JSON.parse(l) as Record<string, unknown>
            if (v['type'] === 'started' && typeof v['agentId'] === 'string') {
              expect(recordedRun.get(v['agentId']) ?? run, `${v['agentId']} named by two run files`).toBe(run)
              recordedRun.set(v['agentId'], run)
            }
          }
        }
      }
      for (const e of events) {
        const run = e['hook_event_name'] === 'SubagentStop' ? workflowRunOfTranscriptPath(e['agent_transcript_path']) : null
        if (run !== null) recordedRun.set(String(e['agent_id']), run)
      }
      try {
        const agents = new Map<string, { session: string; seen: string[]; type: string }>()
        for (const e of events) {
          const a = e['agent_id']
          if (typeof a !== 'string') continue
          const g = agents.get(a) ?? { session: String(e['session_id']), seen: [], type: String(e['agent_type'] ?? '') }
          const ev = String(e['hook_event_name'])
          if (ev !== 'PreToolUse' && ev !== 'PostToolBatch') g.seen.push(ev.startsWith('PostToolUse') ? `${ev}:${String(e['tool_name'])}` : ev)
          agents.set(a, g)
        }
        for (const [a, g] of agents) {
          const e = endingOf(db as never, g.session, a)
          // The summary of its latest ending (D608): a lane's summary rows
          // newest first; an earlier life's stay in the lane as history,
          // so the count is no rule, the reading is.
          const sums = db.prepare("SELECT content, created_at FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary' ORDER BY created_at DESC, rowid DESC").all(a) as Array<{ content: string; created_at: number }>
          const outcome = e?.outcome ?? 'unregistered'
          const life = e ? (e.evidence.resumedAt ?? e.evidence.startedAt) : -Infinity
          const ofLife = sums.filter((x) => x.created_at >= life)
          // A summary row of its latest life exists exactly where the
          // reading says it ended with one, and then it is one row.
          expect(ofLife.length, `${a}: summary rows of its latest life beside "${outcome}"`).toBe(outcome === S ? 1 : 0)
          // A subagent the client's failure event named was settled by that
          // event, at once, its stated error kept as the client's words
          // (D607), whatever came after it.
          const failure = events.find((x) => x['hook_event_name'] === 'StopFailure' && x['agent_id'] === a)
          if (failure !== undefined) expect([e?.settledBy, e?.clientWords], `${a}: settled by its failure event`).toEqual([NOTICED_BY_FAILURE_EVENT, failure['error']])
          else if (e !== null) expect(e.clientWords, `${a}: no client words where the client stated none`).toBeNull()
          const expectedRow = EXPECTED[file]?.find((r) => a.startsWith(r[0]))
          got.push([a.slice(0, 8), outcome, expectedRow?.[2] === null ? null : sums[0]?.content ?? null])
          const reg = db.prepare('SELECT workflow_run, workflow_wait, workflow_placed_by FROM session_registry WHERE agent_id = ?').get(a) as { workflow_run: string | null; workflow_wait: number | null; workflow_placed_by: string | null } | undefined
          // Where its lane is placed and by what (D669): a start's or a
          // launch's join where the census lists none, else as listed; a
          // subagent of no workflow (the Agent tool's, the client's own)
          // names no run and is not waiting.
          const placed = PLACED[file]?.find((p) => a.startsWith(p[0]))
          if (placed) expect([reg?.workflow_placed_by, reg?.workflow_wait], `${a}: placed`).toEqual([placed[1], null])
          else if (reg && reg.workflow_run !== null) expect(['start', 'launch'], `${a}: placed by ${reg.workflow_placed_by}`).toContain(reg.workflow_placed_by)
          // No lane is left waiting for its run. A subagent the Agent tool's
          // own result named carries the mark that says so (D1351,
          // AGENT_TOOL_NAMED_WAIT) and is in no run; every other lane carries none.
          if (reg && reg.workflow_wait === AGENT_TOOL_NAMED_WAIT) expect([g.type !== 'workflow-subagent', reg.workflow_run], `${a}: marked as the Agent tool's own`).toEqual([true, null])
          else if (reg) expect(reg.workflow_wait, `${a}: left waiting for its run`).toBeNull()
          if (reg) expect(reg.workflow_run, `${a}: not the run the client's own record puts it in`).toBe(recordedRun.get(a) ?? null)
          if (reg && g.type !== 'workflow-subagent' && !placed) expect(reg.workflow_run, `${a}: a subagent of no workflow placed in a run`).toBeNull()
          census.push([file, a.slice(0, 8), g.type || '(no type)', reg ? (reg.workflow_run !== null ? `${reg.workflow_placed_by ?? 'start'}:${reg.workflow_run}` : reg.workflow_wait === 1 ? 'not placed (waiting)' : 'no workflow') : 'unregistered', g.seen.join(','), outcome, e?.settledBy ?? '', e?.clientWords ?? '', sums[0] ? JSON.stringify(sums[0].content.slice(0, 40)) : 'none'].join('\t'))
        }
      } finally { db.close() }
      if (process.env['CENSUS_OUT']) writeFileSync(`${process.env['CENSUS_OUT']}.${name}`, `${census.join('\n')}\n`)
      expect(got).toEqual((EXPECTED[file] ?? []).map((r) => [r[0], r[1], r[2]]))
    }, 120_000)
  }
})

describe('the run read: each lane\'s outcome, and the client\'s run file as extra detail (D611)', () => {
  it('stall-restarts: with the run file beside the session\'s transcript, every attempt of one piece of work names the others; without it, "unknown"', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.327', 'workflow-stall-restarts.ndjson')
    const run = String((events.find((e) => e['tool_name'] === 'Workflow' && e['hook_event_name'] === 'PostToolUse')!['tool_response'] as Record<string, unknown>)['runId'])
    replayRecordedSession(w, events)
    const read = (): ReturnType<FlatStore['runLanes']> => w.store!.runLanes(run)
    // No run file where the client keeps it: nothing joins the attempts.
    const bare = read()!
    expect(bare.run_file).toEqual({ mark: 'extra detail', from: "the client's run file", found: false, client_status: 'unknown', inner_workflows: 'unknown', lanes_say: CLIENT_DETAIL_SAYS })
    expect(bare.lanes.every((l) => l.extra_detail === undefined)).toBe(true)
    expect(bare.outcomes).toEqual({ [S]: 10, [N]: 0, [X]: 8, [L]: 0 })
    // The client's run file where it keeps it, beside the session's
    // transcript (the replay points the transcript into the project).
    clientRunFilesBeside(w, '2.1.327', 'workflow-stall-restarts.ndjson')
    const withFile = read()!
    expect(withFile.run_file.found).toBe(true)
    const byAgent = new Map(withFile.lanes.map((l) => [l.agent_id, l]))
    // try-1-395 took three attempts: af6478e1 and ab32cde4 stalled, and the
    // third ended with a summary.
    const first = [...byAgent.values()].find((l) => l.agent_id.startsWith('af6478e1'))!
    expect(first.outcome).toBe(X)
    expect(first.extra_detail?.label).toBe('try-1-395')
    const others = first.extra_detail!.one_piece_of_work_with
    expect(others).toHaveLength(2)
    expect(others.map((a) => byAgent.get(a)!.extra_detail!.label)).toEqual(['try-1-395', 'try-1-395'])
    expect(others.map((a) => byAgent.get(a)!.outcome).sort()).toEqual([S, X].sort())
    // A piece of work the client started once (try-0-390, ended at its
    // first attempt): the file shows no join, and the read says nothing.
    const once = [...byAgent.values()].find((l) => l.agent_id.startsWith('a4322340'))!
    expect(once.outcome).toBe(S)
    expect(once).not.toHaveProperty('extra_detail')
    expect(withFile.lanes.filter((l) => l.extra_detail !== undefined).every((l) => l.extra_detail!.one_piece_of_work_with.length > 0)).toBe(true)
    // Identical outcomes with the file or without: nothing depends on it.
    expect(withFile.outcomes).toEqual(bare.outcomes)
    expect(withFile.lanes.map((l) => [l.agent_id, l.outcome])).toEqual(bare.lanes.map((l) => [l.agent_id, l.outcome]))
  }, 120_000)
})
