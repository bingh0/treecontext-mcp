/**
 * What a handoff and an export carry of a workflow's run (D567, D586, D589,
 * D591), in one place so the store's rows and the reply's words cannot part.
 *
 * A default handoff carries no summary of a workflow subagent that worked
 * under no brief (D586): the reply says how many were left out and how to
 * export a run, and the file holds one line for each workflow run, its id,
 * its label when known, when it ran and its counts. A briefed subagent's
 * summary is prose written for whoever takes the work next and goes as it
 * is. A run's own default export carries every summary it has (D589, D721)
 * and says how many summaries the file holds and that they can quote whatever
 * those subagents saw; it is a notice, never a question.
 *
 * A subagent is a workflow's, for this, when its registration names a run
 * (`workflow_run`) or reports the type a default workflow subagent reports
 * (D612): leaving one of those out of a handoff costs a reader a pointer,
 * and putting one in could commit what a script's subagent quoted. A
 * default-type subagent never matched to a run is left out and counted all
 * the same, even where no run is named at all. A subagent of another type
 * that the journal never matched to a run (for example, one that only
 * waited via `workflow_wait`, D669) keeps its summary in a default handoff.
 * It worked under a brief when its registration names a brief's run
 * (`run`, D320), as the census counts it.
 */
import { SUBAGENT_SUMMARY_KIND, HANDOFF_CLAIMS_KEY, WORKFLOW_SUMMARY_CLAIM } from './run-kinds.js'
import { hasRegistry, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'
import { WORKFLOW_SUBAGENT_TYPE } from './workflow-runs.js'
import { runReadOf } from './run-read.js'
import type { RunCensus } from './workflow-run-census.js'

/** The registry rows that are a workflow subagent's, as a WHERE term; null
 *  where the store has no registry or no column that could name one.
 *  `unbriefed` narrows them to those that worked under no brief, `briefed`
 *  to those that worked under one. */
function workflowLaneTerm(db: RegistryHandle, which: 'unbriefed' | 'briefed' = 'unbriefed'): string | null {
  if (!hasRegistry(db)) return null
  const terms: string[] = []
  if (registryHasColumn(db, 'workflow_run')) terms.push('workflow_run IS NOT NULL')
  terms.push(`COALESCE(agent_type, '') = '${WORKFLOW_SUBAGENT_TYPE}'`)
  const lane = `(${terms.join(' OR ')})`
  // Choice 1: a lane of a briefed role is read as the census reads it, by
  // the brief's run on its registration; a store with no such column holds
  // no brief for any lane.
  const hasRun = registryHasColumn(db, 'run')
  if (which === 'briefed' && !hasRun) return null
  const brief = which === 'briefed' ? ' AND run IS NOT NULL' : hasRun ? ' AND run IS NULL' : ''
  return `agent_id != ''${brief} AND ${lane}`
}

/** WORKFLOW_SUMMARY_CLAIM (run-kinds.ts) is a claim on import (handoff.ts
 *  HANDOFF_CLAIM_KEYS), never a writer of the receiving store: provenance
 *  the receiver reads only to keep an unbriefed workflow subagent's summary
 *  out of its own default handoff (D586), and forwards on its own exports
 *  (FlatStore.exportProvenance). */
export type WorkflowSummaryClass = 'unbriefed' | 'briefed'

/** How this store reads a summary row's writer for the file it exports:
 *  `unbriefed` where any registration of that agent is an unbriefed
 *  workflow lane (the rows a default handoff leaves out), `briefed` where
 *  it is a workflow lane under a brief, with the workflow's run its
 *  registration names; null for any other writer. */
export function workflowSummaryClassOf(db: RegistryHandle): (agentId: string) => { class: WorkflowSummaryClass; workflowRun: string | null } | null {
  const unbriefed = workflowLaneTerm(db, 'unbriefed')
  const briefed = workflowLaneTerm(db, 'briefed')
  const run = registryHasColumn(db, 'workflow_run') ? 'workflow_run' : 'NULL'
  const u = unbriefed === null ? null : db.prepare(`SELECT ${run} AS r FROM session_registry WHERE agent_id = ? AND ${unbriefed} ORDER BY ${run} IS NULL LIMIT 1`)
  const b = briefed === null ? null : db.prepare(`SELECT ${run} AS r FROM session_registry WHERE agent_id = ? AND ${briefed} ORDER BY ${run} IS NULL LIMIT 1`)
  return (agentId) => {
    const ur = u?.get(agentId) as { r: string | null } | undefined
    if (ur !== undefined) return { class: 'unbriefed', workflowRun: ur.r }
    const br = b?.get(agentId) as { r: string | null } | undefined
    return br !== undefined ? { class: 'briefed', workflowRun: br.r } : null
  }
}

/** The claims an imported row's file made, by key. */
const claimSql = (key: string): string => `json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}.${key}')`

/**
 * An imported summary the file says an unbriefed workflow subagent wrote:
 * by the exporting store's reading (WORKFLOW_SUMMARY_CLAIM), and, where the
 * file carries no reading (one written before this build, the coordinator's
 * ruling on #48), by its own claims: the writer the default workflow type
 * names (`workflow-subagent@<id>`, never briefed, D532), or a writer's run
 * that is the row's own run (an unbriefed lane's summary names its
 * workflow's run; a briefed lane's names its brief's). A file's `briefed`
 * reading is kept over that evidence. A file with neither goes through.
 */
const CLAIMED_UNBRIEFED_SQL = `(${claimSql(WORKFLOW_SUMMARY_CLAIM)} = 'unbriefed' OR (${claimSql(WORKFLOW_SUMMARY_CLAIM)} IS NULL AND json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}') IS NOT NULL AND (`
  + `substr(${claimSql('_writer')}, 1, ${WORKFLOW_SUBAGENT_TYPE.length + 1}) = '${WORKFLOW_SUBAGENT_TYPE}@' OR ${claimSql('_writer_run')} = json_extract(metadata_json, '$.run'))))`

/** A node WHERE term (over a namespace's own rows) for the summary rows a
 *  default handoff leaves out: those whose writer is an unbriefed workflow
 *  subagent of this store's registry, and those an import brought whose
 *  file says so (CLAIMED_UNBRIEFED_SQL). Two-valued (#31 of the beta.5
 *  review): a row with no `kind` or no writer's agent id reads false, never
 *  SQL NULL, so `NOT` of it keeps every chapter summary. */
export function leftOutSummariesTerm(db: RegistryHandle): string {
  const lane = workflowLaneTerm(db)
  const local = lane === null ? '' : `json_extract(metadata_json, '$._writer_agent_id') IN (SELECT agent_id FROM session_registry WHERE ${lane}) OR `
  return `COALESCE(json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}' AND (${local}${CLAIMED_UNBRIEFED_SQL}), 0)`
}

/** What a left-out summary row is counted by (the subagents, not the rows):
 *  its own writer's agent id, else the one its file claims, each kept
 *  apart (a local id and an imported one are never one subagent), else the
 *  row itself, so a summary naming no writer is still counted. */
export const LEFT_OUT_WRITER_SQL = `CASE WHEN json_extract(metadata_json, '$._writer_agent_id') IS NOT NULL THEN 'local:' || json_extract(metadata_json, '$._writer_agent_id')`
  + ` WHEN ${claimSql('_writer_agent_id')} IS NOT NULL THEN 'imported:' || ${claimSql('_writer_agent_id')} ELSE 'row:' || node_id END`

/** The workflow runs this namespace's store holds, by name: a run a lane's
 *  session has rows of here, or one whose open row is here and one of
 *  whose lanes is this namespace's (`laneHere`, D196: a harness run of the
 *  same name opened here does not make another namespace's workflow one
 *  of this store's). */
export function workflowRunsOfTree(db: RegistryHandle, treeId: number | null, openedHere: (run: string) => boolean, laneHere: (run: string) => boolean = () => true): string[] {
  if (!hasRegistry(db) || !registryHasColumn(db, 'workflow_run')) return []
  const rows = db.prepare(
    `SELECT DISTINCT workflow_run AS run FROM session_registry r WHERE workflow_run IS NOT NULL AND agent_id != ''
       AND EXISTS (SELECT 1 FROM nodes n WHERE n.session_key = r.session_id ${treeId === null ? '' : 'AND n.tree_id = ?'}) ORDER BY workflow_run`,
  ).all(...(treeId === null ? [] : [treeId])) as Array<{ run: string }>
  const runs = new Set(rows.map((r) => r.run))
  const named = db.prepare('SELECT DISTINCT workflow_run AS run FROM session_registry WHERE workflow_run IS NOT NULL AND agent_id != \'\' ORDER BY workflow_run').all() as Array<{ run: string }>
  for (const r of named) if (!runs.has(r.run) && openedHere(r.run) && laneHere(r.run)) runs.add(r.run)
  return [...runs].sort()
}

/** One workflow run's line in a default handoff (D567): its id, its label
 *  when known, when it ran and its counts, as the read of the run gives
 *  them, from the same census. */
export function runLineOf(census: RunCensus): Record<string, unknown> {
  const rr = runReadOf(census, { list: false }).runRead
  const facts = rr['facts'] as Record<string, unknown>
  return {
    run: facts['run'],
    ...(facts['label'] !== null ? { label: facts['label'] } : {}),
    ...(facts['opened_at'] !== undefined ? { opened_at: facts['opened_at'] } : {}),
    ...(facts['closed_at'] !== undefined ? { closed_at: facts['closed_at'] } : {}),
    state: facts['state'],
    counts: rr['counts'],
  }
}

/** What a default handoff says of the workflow subagents' summaries it
 *  left out, and how to export a run (D567). */
export function leftOutSentence(n: number): string {
  return `${String(n)} workflow subagent${n === 1 ? "'s summary was" : "s' summaries were"} left out of this handoff: a workflow subagent's summary can quote whatever the subagent saw. `
    + 'Export one run with treecontext_export and run set to its id (the file holds each subagent\'s summary), '
    + 'or read a run in the conversation the same way without a path.'
}

/** What a workflow run's export that holds summaries says of them (D589):
 *  a notice, nothing to acknowledge. */
export function repliesSentence(n: number): string {
  return `This file holds ${String(n)} subagent${n === 1 ? "'s summary" : "s' summaries"}, written by the subagents and not for a reader, and ${n === 1 ? 'it' : 'they'} can quote whatever ${n === 1 ? 'that subagent' : 'those subagents'} saw: read ${n === 1 ? 'it' : 'them'} before the file is committed.`
}
