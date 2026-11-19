/**
 * The line beside a workflow's result (D496, D497, D498 as D538 and D642
 * amend it, D630): what the journal holds for the run, read from the store
 * when the client's task notification arrives, and put into words by the
 * pure composer (workflow-result-line.ts). The hook adds it to the
 * conversation as added context; the client's result is the client's, and
 * nothing here touches it.
 *
 * Read here, from what units 1, 2 and 2b store:
 *  - the run and its label: the run's open row (its launch's `workflowName`);
 *  - whether it was opened before this session's /clear: the open row's
 *    session is an earlier session of the chain the notification's session
 *    continues (D489);
 *  - each lane and its outcome: lanesOfRun, oldest start first, the same
 *    reading a reader of the run is given (D536);
 *  - what each lane holds: its tool calls, drained or still staged;
 *  - a relaunch: the run's launches (workflow_launches), and how many were
 *    replayed only where the client's own notification says so;
 *  - the lanes whose run is not yet known (D669): waitingLanesOf, the count
 *    runLanes gives.
 *
 * Not read, said where each is passed: workers a workflow's subagents
 * started (D507, D530) and the span the journal was down (D564) belong to
 * units not built yet; the line counts no worker and says nothing of an
 * outage.
 */
import type { DatabaseSync as DatabaseType } from 'node:sqlite'
import {
  lanesOfRun, readRunFile, runFileCandidates, sessionsContinuing, laneIdsOfRun,
  OUTCOME_WITH_SUMMARY, OUTCOME_NO_SUMMARY, OUTCOME_NO_STOP, OUTCOME_LIVE,
} from '../subagent-endings.js'
import { runOpenOf, CHECKPOINT_NUMBER_KEY } from '../runs.js'
import { RUN_META_KEY, KEY_META_KEY, CHECKPOINT_KIND } from '../run-kinds.js'
import {
  WORKFLOW_LAUNCHES_TABLE, WORKFLOW_LABEL_KEY, WORKFLOW_TRANSCRIPT_DIR_KEY, WORKFLOW_SESSION_TRANSCRIPT_KEY, waitingLanesOf, launchSessionsOf,
  type TaskNotification,
} from '../workflow-runs.js'
import { hasLegColumns } from '../persistence/leg-registry.js'
import { HOOK_CONTEXT_CAP } from '../first-moment.js'
import { workflowResultLine, type LaneOutcome, type ResultLineRun, type ResultLineSubagent } from '../workflow-result-line.js'

/** The client's own count of the subagents a relaunch replayed, from its
 *  notification's diagnostics: `Resume: 2 of the journal's 2 saved results
 *  served from cache.` (recorded, 2.1.327 and 2.1.328, as the first line of
 *  the `<diagnostics>` element the client puts right after the result). The
 *  client sends no event for a replayed subagent, so this sentence is the
 *  only place the count is stated. It is read only from the client's own
 *  diagnostics (readTaskNotificationOf gives them where the notification's
 *  structure is certain, never the result's text,
 *  which a subagent or the workflow's script wrote); where they carry none,
 *  the count is not known and the line says so (choice 9). */
const RESUME_RE = /^\s*Resume: (\d+) of the journal's \d+ saved results? served from cache\./

export function replayedCountOf(diagnostics: string | null): number | null {
  const m = diagnostics !== null ? RESUME_RE.exec(diagnostics) : null
  return m ? Number(m[1]) : null
}

/** A lane's outcome in the composer's terms. A workflow lane is never a
 *  worker, so the worker-only readings (cut, found gone, invalid) do not
 *  arise; one that did would have sent no stop event and is read so. */
function laneOutcomeOf(outcome: string): LaneOutcome {
  switch (outcome) {
    case OUTCOME_WITH_SUMMARY: return 'summary'
    case OUTCOME_NO_SUMMARY: return 'no-summary'
    case OUTCOME_LIVE: return 'live'
    case OUTCOME_NO_STOP:
    default: return 'no-stop'
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const inList = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/** What each lane holds: its captured tool calls by agent id, the drained
 *  rows and those still staged, each call once (by the client's call id,
 *  else by its row). Counting the staged ones gives the same number whether
 *  or not the drain has run when the result arrives (D513: the line's
 *  counts are of the whole run). */
function toolCallsByAgent(db: DatabaseType, sessions: readonly string[], agents: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  if (agents.length === 0 || sessions.length === 0) return out
  const sq = inList(sessions.length)
  const aq = inList(agents.length)
  let stagedSql = ''
  try {
    const cols = (db.prepare('PRAGMA table_info(staging)').all() as Array<{ name: string }>).map((c) => c.name)
    if (cols.includes('agent_id') && cols.includes('tool_use_id')) {
      stagedSql = ` UNION ALL SELECT agent_id AS agent, COALESCE(tool_use_id, 's:' || id) AS k FROM staging
          WHERE processed = 0 AND session_id IN (${sq}) AND tool_name IS NOT NULL AND agent_id IN (${aq})`
    }
  } catch { /* no staging: the drained rows alone */ }
  const rows = db.prepare(
    `SELECT agent, COUNT(DISTINCT k) AS n FROM (
        SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent, COALESCE(json_extract(metadata_json, '$.tool_use_id'), 'n:' || node_id) AS k
          FROM nodes WHERE session_key IN (${sq}) AND json_extract(metadata_json, '$.tool_name') IS NOT NULL
            AND json_extract(metadata_json, '$._writer_agent_id') IN (${aq})${stagedSql}
      ) GROUP BY agent`,
  ).all(...sessions, ...agents, ...(stagedSql ? [...sessions, ...agents] : [])) as Array<{ agent: string; n: number }>
  for (const r of rows) out.set(r.agent, r.n)
  return out
}

/** A lane's brief, where the hooks door registered it as a leg under one
 *  (its role's brief, D320): the brief's run and key, and the numbers of
 *  the checkpoints its lane wrote there. */
function briefsByAgent(db: DatabaseType, run: string, agents: readonly string[]): Map<string, NonNullable<ResultLineSubagent['brief']>> {
  const out = new Map<string, NonNullable<ResultLineSubagent['brief']>>()
  if (agents.length === 0 || !hasLegColumns(db)) return out
  const legs = db.prepare(
    `SELECT agent_id, run, run_key FROM session_registry WHERE workflow_run = ? AND run IS NOT NULL AND agent_id IN (${inList(agents.length)})`,
  ).all(run, ...agents) as Array<{ agent_id: string; run: string; run_key: string | null }>
  const numbers = db.prepare(
    `SELECT DISTINCT json_extract(metadata_json, '$.${CHECKPOINT_NUMBER_KEY}') AS n FROM nodes
      WHERE json_extract(metadata_json, '$.kind') = ? AND json_extract(metadata_json, '$._writer_agent_id') = ?
        AND json_extract(metadata_json, '$.${RUN_META_KEY}') = ? AND (? IS NULL OR json_extract(metadata_json, '$.${KEY_META_KEY}') = ?)
        AND json_extract(metadata_json, '$.${CHECKPOINT_NUMBER_KEY}') IS NOT NULL`,
  )
  for (const l of legs) {
    const ns = (numbers.all(CHECKPOINT_KIND, l.agent_id, l.run, l.run_key, l.run_key) as Array<{ n: unknown }>)
      .map((r) => Number(r.n)).filter((n) => Number.isInteger(n) && n >= 0)
    out.set(l.agent_id, { run: l.run, key: l.run_key, checkpoints: ns })
  }
  return out
}

/**
 * The record the line is composed from, for the run whose launch's task
 * the notification names, read in the session the notification arrived in.
 * Null when no launch names the task (no workflow's result).
 */
export function resultLineInputOf(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): ResultLineRun | null {
  // Only a launch of the notifying session or of a session it continues
  // across a /clear: another session's run is never described here.
  const scope = launchSessionsOf(db, sessionId)
  const launch = db.prepare(`SELECT run, launched_at FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE task_id = ? AND session_id IN (${inList(scope.length)})`)
    .get(done.taskId, ...scope) as { run: string; launched_at: number } | undefined
  if (!launch) return null
  const run = launch.run
  const open = runOpenOf(db, null, run)
  const m = (open?.metadata ?? {}) as Record<string, unknown>
  const openSession = str(m['_cc_session_id'])
  // Opened before this session's /clear: the run's open row belongs to an
  // earlier session of the chain this one continues. The time is the open
  // row's, the launch's moment (choice 7: given in ISO UTC).
  const chain = openSession !== null ? sessionsContinuing(db, openSession) : [sessionId]
  const openedBeforeClearAt = open !== null && openSession !== null && openSession !== sessionId && chain.includes(sessionId) ? open.createdAt : null
  const laneIds = new Set(laneIdsOfRun(db, run))
  const runFile = open !== null
    ? readRunFile(runFileCandidates({ run, transcriptDir: str(m[WORKFLOW_TRANSCRIPT_DIR_KEY]), sessionTranscript: str(m[WORKFLOW_SESSION_TRANSCRIPT_KEY]), sessionId: openSession }), laneIds)
    : null
  const lanes = lanesOfRun(db, run, runFile)
  const agents = lanes.map((l) => l.agent_id)
  const sessions = [...new Set([...chain, ...lanes.flatMap((l) => sessionsContinuing(db, l.session_id))])]
  const calls = toolCallsByAgent(db, sessions, agents)
  const briefs = briefsByAgent(db, run, agents)
  const launches = (db.prepare(`SELECT COUNT(*) AS n FROM ${WORKFLOW_LAUNCHES_TABLE} WHERE run = ?`).get(run) as { n: number }).n
  // A relaunch (D524): how many the client replayed, as its notification
  // states it; how many ran, the lanes this launch started (a replayed
  // subagent sends no event, so every lane started since this launch ran).
  const replayedCount = launches > 1 ? replayedCountOf(diagnostics) : null
  const ran = lanes.filter((l) => l.started_at >= launch.launched_at).length
  return {
    journal: 'readable',
    run,
    label: str(m[WORKFLOW_LABEL_KEY]),
    openedBeforeClearAt,
    status: done.status,
    subagents: lanes.map((l) => ({
      id: l.agent_id,
      // Choice 10: a subagent's label is the one the client's run file gave
      // its attempt, where the file is found; else none is known.
      label: runFile?.byAgent.get(l.agent_id)?.label ?? null,
      outcome: laneOutcomeOf(l.outcome),
      toolCalls: calls.get(l.agent_id) ?? 0,
      // Choice 11: the client's stated error, as the client's words; a
      // reason the client did not state is never given (the reading's
      // clientWords is null then).
      clientWords: l.clientWords,
      brief: briefs.get(l.agent_id) ?? null,
    })),
    // Workers a workflow's subagents started (D507, D530): not built; none
    // is counted.
    workers: [],
    launches: Math.max(1, launches),
    replayed: replayedCount !== null ? { replayed: replayedCount, ran } : null,
    // The span the journal was down during the run (D564): not built.
    down: null,
    notYetKnown: waitingLanesOf(db, run),
  }
}

/** The line itself, for the run the notification names. */
export function resultLineOf(db: DatabaseType, sessionId: string, done: TaskNotification, diagnostics: string | null): string | null {
  const input = resultLineInputOf(db, sessionId, done, diagnostics)
  return input === null ? null : workflowResultLine(input)
}

/** The line when the journal cannot be read when the result arrives (D642,
 *  D588): it says only that, and gives no counts. */
export const UNAVAILABLE_RESULT_LINE = workflowResultLine({ journal: 'unavailable' })

/** The sentence that closes the prompt hook's added context when lines
 *  were left out at the client's cap. */
export function resultLinesLeftOut(n: number): string {
  return `treecontext: ${n} more ${n === 1 ? 'line' : 'lines'} beside these results left out at the client's ${HOOK_CONTEXT_CAP}-character hook cap.`
}

/**
 * The prompt hook's whole added context under the client's cap on one
 * hook's injection (HOOK_CONTEXT_CAP, D325, the cap every hooks-door
 * injection keeps to): whole lines, in order, while they fit with room for
 * the closing sentence; every line after the first that does not fit is
 * left out, and one closing sentence counts them. Never above the cap.
 */
export function fitResultLines(lines: readonly string[]): string {
  const whole = lines.join('\n')
  if (whole.length <= HOOK_CONTEXT_CAP) return whole
  // Room for the closing sentence at its longest (every line left out).
  const room = HOOK_CONTEXT_CAP - 1 - resultLinesLeftOut(lines.length).length
  const kept: string[] = []
  let used = 0
  for (const line of lines) {
    const next = used + (kept.length > 0 ? 1 : 0) + line.length
    if (next > room) break
    kept.push(line)
    used = next
  }
  return [...kept, resultLinesLeftOut(lines.length - kept.length)].join('\n')
}
