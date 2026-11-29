/**
 * journal-workflow-continuity, unit fx18-rule (debt round 8, the owner's
 * rulings of 2026-11-28). Composed into the feature's definer beside the
 * run-by and outage steps, whose harnesses it uses.
 *
 * Bound here:
 *  - D1462 (amending D639): a run "never identified" stays so when an
 *    imported store claims who opened it. Two stores on one machine, each
 *    its own sandbox (home, project, store): this store, where a session no
 *    hook registered opened the run "r1" through the real insert tool and
 *    then ended (the recorded SessionEnd of workflow-3-subagents-2-calls,
 *    2.1.328, under its id), the way the run-by steps reach "never
 *    identified"; and the store of "the machine that ran the session",
 *    where the SAME session id is registered by the real session-start hook
 *    and opens "r1" through its own server's insert tool, so its journal
 *    names the session's agent as the opener. That store's whole journal is
 *    written to a file by its own server's treecontext_export (form whole,
 *    the secrets warning acknowledged), and this store's server imports the
 *    file by path through treecontext_import. The scenario's "S7" is that
 *    session. Matching by session id would name the opener here; the
 *    scenario says it must not.
 *  - D1463 (D563's journal that is behind): the recording
 *    workflow-3-subagents-2-calls (2.1.328) fired through the real hooks,
 *    one process each, with no server running: nothing drains, so the
 *    journal is behind; no lock and no outage. Each subagent's stop writes
 *    its summary through the hooks door; its captured tool calls wait in
 *    staging. The result's own hook puts the line together; the store is
 *    read just before and just after it, with nothing written in between
 *    but what that hook writes; then this build's drain writes what waited.
 */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureSandbox, adoptCaptureStore, openCaptureWorld, drainStaging } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import {
  type RunByWorld, rbOf, readRunBy, insertIn, unidentifiedSession, sessionEnds, journalLearns,
} from './journal-workflow-continuity-run-by.steps.js'
import { type WorkflowOutageWorld, openWorkflow, fire, wiredLines, drain, summariesNow, contextOf, rowsOf } from './journal-workflow-outage.steps.js'
import { NOT_YET_KNOWN, NEVER_IDENTIFIED, WHY_SESSION_ENDED, BY_NEVER_IDENTIFIED } from '../../../src/run-by.js'

export interface Fx18RuleWorld extends RunByWorld, WorkflowOutageWorld {
  fx18?: {
    /** This store's own open of "r1", whole, as SQLite held it before the import. */
    localBefore?: Record<string, unknown>
    /** The client session id the file claims ("S7"): the one this store never identified. */
    claimed?: string
    /** The import's reply. */
    imported?: Record<string, unknown>
    /** D1463: the summaries and the run's captured calls in the store just before and just after the result's hook. */
    before?: { summaries: Array<{ agent: string; content: string }>; calls: string[] }
    after?: { summaries: Array<{ agent: string; content: string }>; calls: string[] }
    /** The subagents' captured calls of the recording, by tool_use_id. */
    callIds?: string[]
    line?: string | null
  }
}

type Row = { node_id: string; session_key: string | null; metadata_json: string; content: string; created_at: number }

/** Every row holding an open of `run`, whole, by plain SQL. */
const opensOf = (dbPath: string, run: string): Row[] => {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare(`SELECT node_id, session_key, metadata_json, CAST(content AS TEXT) AS content, created_at FROM nodes
        WHERE json_valid(metadata_json) AND json_extract(metadata_json, '$.run') = ? AND json_extract(metadata_json, '$.kind') = 'run-open'
        ORDER BY created_at, rowid`).all(run) as unknown as Row[]
  } finally { db.close() }
}

/** The recording's subagents' captured calls in the store's rows, by tool_use_id. */
const callsInStore = (w: Fx18RuleWorld, ids: string[]): string[] =>
  ids.filter((id) => rowsOf(w.dbPath!, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", id).length > 0)

export const workflowContinuityFx18RuleDefiner = (reg: Registry<Fx18RuleWorld>): void => {
  // ── D1462: an imported store never renames who opened a run here ────

  reg.define(/^a run "(r1)" whose opener reads "never identified"$/, async (w: Fx18RuleWorld, run: unknown) => {
    await openCaptureWorld(w)
    const session = unidentifiedSession(w)
    rbOf(w).runs['r1'] = String(run)
    await insertIn(w, session, 'opening the run', { kind: 'run-open', run: String(run) })
    await drainStaging(w)
    expect((await readRunBy(w, String(run))).opened_by?.reads).toBe(NOT_YET_KNOWN)
    sessionEnds(w, session)
    // The Given as a reader finds it: never identified, with why.
    expect((await readRunBy(w, String(run))).opened_by).toEqual({ state: 'never identified', reads: NEVER_IDENTIFIED, why: WHY_SESSION_ENDED })
    const local = opensOf(w.dbPath!, String(run))
    expect(local).toHaveLength(1)
    w.fx18 = { localBefore: { ...local[0]! } }
  })

  reg.define(/^a store imported from the machine that ran the session claims that the agent of the session "(S7)" opened it$/, async (w: Fx18RuleWorld, name: unknown) => {
    const run = w.rb!.runs['r1']!
    const claimed = w.rb!.unidentified!
    w.rb!.sessions[String(name)] = claimed
    w.fx18!.claimed = claimed
    // The other machine: a sandbox and a store of its own, where the same
    // session is registered by its own start and opens the run.
    const other = { defer: (fn: () => void | Promise<void>) => w.defer(fn) } as RunByWorld
    openCaptureSandbox(other)
    other.sessionId = claimed
    mkdirSync(dirname(other.dbPath!), { recursive: true })
    await adoptCaptureStore(other)
    journalLearns(other, claimed)
    await insertIn(other, claimed, 'opening the run', { kind: 'run-open', run })
    await drainStaging(other)
    // That journal's own account: the session's agent opened it.
    expect((await readRunBy(other, run)).opened_by).toEqual({ state: 'named', reads: 'main', by: 'main' })
    // Its whole journal written to a file by its own server.
    const exporter = await mcpOver(other, { ccSessionId: claimed, projectDir: other.proj! })
    const file = 'handoffs/runs.json'
    const warned = await exporter.callTool({ name: 'treecontext_export', arguments: { form: 'whole', path: file } }) as { isError?: boolean }
    expect(warned.isError).toBeFalsy()
    const res = await exporter.callTool({ name: 'treecontext_export', arguments: { form: 'whole', path: file, secrets_acknowledged: true } }) as { isError?: boolean; content?: Array<{ text?: string }> }
    expect(res.isError, res.content?.[0]?.text).toBeFalsy()
    const written = JSON.parse(readFileSync(join(other.proj!, file), 'utf8')) as { nodes: Array<{ content: string; metadata?: Record<string, unknown> }> }
    // The file's claim, as the export wrote it: the run's open by the session's agent.
    const claim = written.nodes.filter((n) => n.metadata?.['kind'] === 'run-open' && n.metadata?.['run'] === run)
    expect(claim.map((n) => n.content.split('\n')[0])).toEqual([`run ${run} opened by main`])
    expect(JSON.stringify(claim[0]!.metadata)).toContain(claimed)
    // Pulled into this machine's project, imported through this store's server.
    const pulled = join(w.proj!, file)
    mkdirSync(dirname(pulled), { recursive: true })
    copyFileSync(join(other.proj!, file), pulled)
    // A later session of this checkout imports it: its own start registers it.
    const later = `cc-later-${claimed.slice(3)}`
    journalLearns(w, later)
    const importer = await mcpOver(w, { ccSessionId: later, projectDir: w.proj! })
    const imp = await importer.callTool({ name: 'treecontext_import', arguments: { path: file } }) as { isError?: boolean; content?: Array<{ text?: string }> }
    expect(imp.isError, imp.content?.[0]?.text).toBeFalsy()
    w.fx18!.imported = parseTool(imp)
    expect(Number(w.fx18!.imported['landed'])).toBeGreaterThan(0)
  })

  reg.define(/^a reader of the store by plain SQL finds the opening of "r1" this store wrote unchanged, and the imported opening of "r1" beside it naming the session "S7" only as the file's claim$/, (w: Fx18RuleWorld) => {
    const run = w.rb!.runs['r1']!
    const claimed = w.fx18!.claimed!
    const before = w.fx18!.localBefore!
    const opens = opensOf(w.dbPath!, run)
    const own = opens.filter((r) => !String(r.session_key ?? '').startsWith('handoff:'))
    const imported = opens.filter((r) => String(r.session_key ?? '').startsWith('handoff:'))
    // This store's own open: the same row, byte for byte, still naming no one.
    expect(own).toEqual([before])
    const ownMeta = JSON.parse(own[0]!.metadata_json) as Record<string, unknown>
    expect([ownMeta['opened_by'] ?? null, ownMeta['_by_src']]).toEqual([null, BY_NEVER_IDENTIFIED])
    // The file's open beside it, under its import's lane.
    expect(imported).toHaveLength(1)
    const meta = JSON.parse(imported[0]!.metadata_json) as Record<string, unknown>
    expect(imported[0]!.content.split('\n')[0]).toBe(`run ${run} opened by main`)
    expect(typeof meta['_handoff_file']).toBe('string')
    // The claimed session is the file's claim: under the claims, and in
    // the import's own lane key (the handoff prefix, which no session of
    // this store carries); nowhere else in the row.
    const claims = meta['_handoff_claims'] as Record<string, unknown> | undefined
    expect(JSON.stringify(claims ?? {})).toContain(claimed)
    expect(imported[0]!.session_key).toBe(`handoff:${claimed}`)
    const { _handoff_claims: _c, session_id: lane, ...top } = meta
    expect(lane).toBe(`handoff:${claimed}`)
    expect(JSON.stringify(top), 'the claimed session at the row\'s top level').not.toContain(claimed)
  })

  // ── D1463: a journal behind has the summaries in the store at the line ─

  reg.define(/^a journal behind while a workflow of (3) subagents runs, their (3) summaries written as each subagent stops and their (6) captured tool calls waiting to be written, with room on the disk$/, async (w: Fx18RuleWorld, n: unknown, sums: unknown, calls: unknown) => {
    const wo = await openWorkflow(w, Number(n))
    const ids = wo.events
      .filter((e) => e['hook_event_name'] === 'PostToolUse' && typeof e['agent_id'] === 'string' && typeof e['tool_use_id'] === 'string')
      .map((e) => String(e['tool_use_id']))
    expect(ids).toHaveLength(Number(calls))
    w.fx18 = { callIds: ids }
    // The workflow runs up to its result, with no server: nothing drains.
    fire(w, wiredLines(wo, 0, wo.resultLine))
    // As each subagent stopped, its summary was written: the Given's state.
    expect(summariesNow(w)).toHaveLength(Number(sums))
    // and every captured call still waits outside the rows.
    expect(callsInStore(w, ids)).toEqual([])
    expect(w.store!.store.countUnprocessedStaging()).toBeGreaterThanOrEqual(Number(calls))
  })

  reg.define(/^the workflow's result arrives and the line beside it is put together, and later the journal has written what was waiting$/, async (w: Fx18RuleWorld) => {
    const wo = w.wo!
    const fx = w.fx18!
    fx.before = { summaries: summariesNow(w), calls: callsInStore(w, fx.callIds!) }
    const [result] = fire(w, [wo.resultLine])
    fx.after = { summaries: summariesNow(w), calls: callsInStore(w, fx.callIds!) }
    fx.line = contextOf(result!.stdout)
    expect(fx.line, 'no line beside the result').not.toBeNull()
    expect(fx.line!).toContain(wo.run)
    await drain(w.dbPath!)
  })

  reg.define(/^a reader of the store by plain SQL at the moment the line is put together finds the (3) summaries in the store, whether or not the (6) captured tool calls are in it yet$/, (w: Fx18RuleWorld, n: unknown, calls: unknown) => {
    const wo = w.wo!
    const fx = w.fx18!
    // Each subagent's final message is its summary: the three of the run.
    const finals = wo.events.filter((e) => e['hook_event_name'] === 'SubagentStop')
      .map((e) => ({ agent: String(e['agent_id']), content: String(e['last_assistant_message']) }))
    expect(finals).toHaveLength(Number(n))
    const byAgent = (xs: Array<{ agent: string; content: string }>): Array<{ agent: string; content: string }> => [...xs].sort((a, b) => a.agent.localeCompare(b.agent))
    // Just before the result's hook and just after it, nothing drained between.
    expect(byAgent(fx.before!.summaries)).toEqual(byAgent(finals))
    expect(byAgent(fx.after!.summaries)).toEqual(byAgent(finals))
    // "whether or not": the calls may still wait; at most the six are in.
    expect(fx.after!.calls.length).toBeLessThanOrEqual(Number(calls))
  })

  reg.define(/^a reader of the store by plain SQL afterwards finds all (6) captured tool calls$/, (w: Fx18RuleWorld, calls: unknown) => {
    const ids = w.fx18!.callIds!
    expect(ids).toHaveLength(Number(calls))
    // Each once, in its subagent's lane.
    const wo = w.wo!
    for (const id of ids) {
      const rows = rowsOf(w.dbPath!, "SELECT json_extract(metadata_json, '$._writer_agent_id') AS agent FROM nodes WHERE json_extract(metadata_json, '$.tool_use_id') = ?", id)
      const agent = String(wo.events.find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_use_id'] === id)!['agent_id'])
      expect(rows.map((r) => r['agent']), `the call ${id}`).toEqual([agent])
    }
  })
}
