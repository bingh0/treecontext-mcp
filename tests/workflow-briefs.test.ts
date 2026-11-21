/**
 * Briefs and the catch-all role in the states earlier units introduced
 * (unit 17, D502, D532, D534, D505): a store below this build's schema that
 * is then migrated, a lane whose run is not yet known (two workflows at
 * once), a relaunch, after a /clear, and a subagent of a named agent type
 * started by a workflow. The charter scenarios
 * (features/journal-workflow-briefs.feature) bind the plain path; these
 * hold the other states. Every workflow here is a recorded session replayed
 * through the commands install wires (`replayRecordedSession`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, clientRunFilesBeside, briefAsAnEarlierBuildWrote, type ReplayedEvent } from './journal/standins.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { runMigrations } from '../src/persistence/migrations.js'
import { migrations, maxSupportedVersion } from '../src/persistence/migrations/index.js'
import { briefLines, briefsForPacket } from '../src/brief-policy.js'
import { briefsInEffect, briefsNotHandedOut, allBriefsInEffect } from '../src/runs.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { openRunWorld, briefFor, type RunWorld } from './journal/run-world.js'
import { BriefRefusedError } from '../src/brief-policy.js'
import { WORKFLOW_SUBAGENT_START_LINE } from '../src/hooks/subagent-start.js'
import { legFromFacts, legFactsOf, registrationText } from '../src/run-export.js'
import { keyLookupReply } from '../src/key-lookup.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const asCatchAll = (dbPath: string, id: string): void => {
  const db = new DatabaseSync(dbPath)
  try { db.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.brief_for', 'workflow-subagent') WHERE node_id = ?").run(id) } finally { db.close() }
}

/** A brief for the catch-all role as the build before beta.5 left it (it
 *  refused nothing; this build does, so the role is set under the write). */
async function storedCatchAllBrief(w: CaptureWorld, run: string): Promise<string> {
  await w.store!.openRun({ run, by: 'harness' })
  const b = await w.store!.writeBrief('review the login form', { run, key: 'login-form', role: 'earlier-build-placeholder', by: 'harness' })
  asCatchAll(w.dbPath!, b.nodeId)
  return b.nodeId
}

/** The context each SubagentStart hook added ('' when it added none). */
const startContexts = (fired: ReplayedEvent[]): string[] =>
  fired.filter((f) => f.event === 'SubagentStart').map((f) => {
    const out = f.stdout.join('').trim()
    return out === '' ? '' : (JSON.parse(out) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext
  })

const registry = (w: CaptureWorld, sqlText: string): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare(sqlText).all() as Array<Record<string, unknown>> } finally { db.close() }
}

function replay(w: CaptureWorld, version: string, file: string, lines?: (l: number) => boolean): ReplayedEvent[] {
  try { clientRunFilesBeside(w, version, file) } catch { /* a recording with no run files */ }
  return replayRecordedSession(w, recordedSession(version, file), lines ? { lines } : {})
}

describe('a store below this build\'s schema, then migrated (D532)', () => {
  /** A store at an older schema's shape: the ladder run up to `version`. */
  function storeAtSchema(path: string, version: number): void {
    mkdirSync(dirname(path), { recursive: true })
    const all = migrations.slice()
    migrations.length = migrations.findIndex((m) => m.version === version) + 1
    try {
      const db = openNodeSqlite(new DatabaseSync(path))
      try { runMigrations(db, {}) } finally { db.close() }
    } finally { migrations.splice(0, migrations.length, ...all) }
  }

  it('keeps a catch-all brief written by beta.4 byte for byte and hands it to no one once migrated', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-briefs-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    // A scratch store at this build's schema writes the rows the way the
    // earlier build's writer left them...
    const scratch = join(dir, 'scratch.db')
    const s = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(scratch)), ownsDatabase: true })
    await s.openRun({ run: 'login-rework', by: 'harness' })
    const brief = await s.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'earlier-build-placeholder', by: 'harness' })
    await s.writeCheckpoint('state of the login form after leg 1', { run: 'login-rework', key: 'login-form', declared: { role: 'builder' } })
    await s.close()
    asCatchAll(scratch, brief.nodeId)
    // ...and a store below this build's schema (038) is given those rows by
    // their columns, as beta.4's store held them.
    const old = join(dir, 'old.db')
    storeAtSchema(old, 38)
    const from = new DatabaseSync(scratch, { readOnly: true })
    const to = new DatabaseSync(old)
    const cols = (db: DatabaseSync, t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name)
    for (const t of ['trees', 'nodes']) {
      const common = cols(from, t).filter((c) => cols(to, t).includes(c))
      for (const row of from.prepare(`SELECT ${common.join(', ')} FROM ${t}`).all() as Array<Record<string, unknown>>) {
        to.prepare(`INSERT OR IGNORE INTO ${t} (${common.join(', ')}) VALUES (${common.map(() => '?').join(', ')})`).run(...common.map((c) => row[c] as never))
      }
    }
    const before = to.prepare("SELECT content, metadata_json FROM nodes WHERE node_id = ?").get(brief.nodeId)
    expect((to.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(38)
    to.close(); from.close()

    // 0.1.0-beta.5 runs on it: the library open migrates it.
    const opened = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(old)), ownsDatabase: true })
    defers.push(() => opened.close())
    const raw = new DatabaseSync(old, { readOnly: true })
    defers.push(() => raw.close())
    expect((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(maxSupportedVersion)
    expect(raw.prepare('SELECT content, metadata_json FROM nodes WHERE node_id = ?').get(brief.nodeId)).toEqual(before)
    expect(opened.briefsInEffect('workflow-subagent')).toEqual([])
    expect(opened.startHooksLeg({ sessionId: 's', agentId: 'a1', role: 'workflow-subagent' })).toBeNull()
    expect(briefsNotHandedOut(raw as never, null).map((b) => b.nodeId)).toEqual([brief.nodeId])
    expect(opened.briefLines().join('\n')).toMatch(/Brief no longer handed out: role "workflow-subagent", run "login-rework", key "login-form"/)
  })

  it('refuses a new one, which the earlier build would have stored (D502, the library door)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await expect(w.store!.writeBrief('x', { run: 'r', key: 'k', role: 'workflow-subagent', by: 'harness' })).rejects.toBeInstanceOf(BriefRefusedError)
    expect(registry(w, "SELECT 1 FROM nodes WHERE json_extract(metadata_json, '$.kind') = 'brief'")).toEqual([])
  })
})

describe('a lane whose run is not yet known: two workflows at once', () => {
  it('hands the catch-all brief to no subagent of either workflow, the lanes staying lanes of a run', async () => {
    const w = world()
    await openCaptureWorld(w)
    await storedCatchAllBrief(w, 'login-rework')
    const fired = replay(w, '2.1.328', 'two-workflows-at-once.ndjson')
    const starts = startContexts(fired)
    expect(starts).toHaveLength(5)
    expect(starts.every((s) => s === WORKFLOW_SUBAGENT_START_LINE)).toBe(true)
    for (const s of starts) expect(s).not.toContain('review the login form')
    // Not one of them became a leg of the stored brief's run.
    expect(registry(w, "SELECT 1 FROM session_registry WHERE run = 'login-rework'")).toEqual([])
  })
})

describe('a relaunch', () => {
  it('hands the catch-all brief to no subagent of a relaunched workflow either', async () => {
    const w = world()
    await openCaptureWorld(w)
    await storedCatchAllBrief(w, 'login-rework')
    const fired = replay(w, '2.1.328', 'workflow-relaunch-2-replayed-1-ran.ndjson')
    expect(startContexts(fired).length).toBeGreaterThan(0)
    expect(startContexts(fired).every((s) => s === WORKFLOW_SUBAGENT_START_LINE)).toBe(true)
    for (const s of startContexts(fired)) expect(s).not.toContain('review the login form')
    expect(registry(w, "SELECT 1 FROM session_registry WHERE run = 'login-rework'")).toEqual([])
  })
})

describe('after a /clear', () => {
  it('names the briefs in the packet of the session the /clear began, and the stored catch-all one as not handed out', async () => {
    const w = world()
    await openCaptureWorld(w)
    await storedCatchAllBrief(w, 'login-rework')
    await w.store!.openRun({ run: 'search-rework', by: 'harness' })
    await w.store!.writeBrief('search carefully', { run: 'search-rework', key: 'search-box', role: 'reviewer', by: 'harness' })
    const out = JSON.parse(runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'clear' }).stdout) as { hookSpecificOutput: { additionalContext: string } }
    const packet = out.hookSpecificOutput.additionalContext
    expect(packet).toMatch(/Brief in effect: role "reviewer", run "search-rework", key "search-box", written 0 days ago, never handed out\. Closing the run "search-rework" ends the brief\./)
    expect(packet).toMatch(/Brief no longer handed out: role "workflow-subagent", run "login-rework"/)
  })
})

describe('a subagent of a named agent type started by a workflow', () => {
  it('is handed the brief, keeps its type name, and a brief for the catch-all role beside it is handed to no one', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    await w.store!.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness' })
    await storedCatchAllBrief(w, 'old-run')
    const fired = replay(w, '2.1.328', 'workflow-named-agent-type.ndjson')
    const starts = startContexts(fired)
    expect(starts).toHaveLength(2)
    for (const s of starts) expect(s).toContain('review the login form')
    const lanes = registry(w, "SELECT agent_type, run, run_key, workflow_run FROM session_registry WHERE agent_type = 'reviewer'")
    expect(lanes).toHaveLength(2)
    for (const l of lanes) {
      expect(l['run']).toBe('login-rework')
      expect(l['run_key']).toBe('login-form')
    }
    // The stored catch-all brief's run gained no leg.
    expect(registry(w, "SELECT 1 FROM session_registry WHERE run = 'old-run'")).toEqual([])
  })
})

describe('the brief\'s run names the workflow launch each leg ran in (D499)', () => {
  /** The registrations a skeleton of the run lists, by agent id. */
  const registrations = (w: CaptureWorld, run: string): Map<string, { text: string; facts: Record<string, unknown> }> =>
    new Map(w.store!.runRows(run, 'skeleton').nodes
      .filter((n) => n.metadata?.['kind'] === 'leg-registration')
      .map((n) => {
        const facts = n.metadata!['_leg_registration'] as Record<string, unknown>
        return [String(facts['agent_id']), { text: String(n.content), facts }]
      }))

  it('says whether it is a workflow\'s subagent is not yet known until the leg\'s stop places it, then names its run, in the run\'s export and in the key lookup alike (D669)', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness' })
    // workflow-reviewers-under-a-brief: its session's start, then its first
    // launch up to the line before the reviewers' stops (46, 47): each
    // reviewer waits for its run until its stop's transcript path places it.
    const file = 'workflow-reviewers-under-a-brief.ndjson'
    clientRunFilesBeside(w, '2.1.330', file)
    const events = recordedSession('2.1.330', file)
    replayRecordedSession(w, events, { lines: (l) => l === 0 || (l >= 12 && l <= 45) })
    const waiting = registrations(w, 'login-rework')
    expect([...waiting.keys()].sort()).toEqual(['a454e648231006844', 'a7a25bb81db446e3e'])
    for (const r of waiting.values()) {
      expect('workflow_run' in r.facts).toBe(false)
      // Not yet placed: whether it is a workflow's subagent at all is not
      // yet known (an Agent-tool subagent waits the same way, D669).
      expect(r.facts['workflow_subagent_not_yet_known']).toBe(true)
      expect(r.text).toContain(", and whether it is a workflow's subagent is not yet known, spawned from session")
      expect(r.text).not.toContain('workflow launch')
    }
    // The key lookup's legs say the same as the run's export (finding 14).
    const lookupLegs = (): Array<Record<string, unknown>> => keyLookupReply(w.store!.lookupKey({ run: 'login-rework', key: 'login-form' })).legs as unknown as Array<Record<string, unknown>>
    for (const g of lookupLegs()) expect([g['workflow_run'], g['workflow_subagent_not_yet_known']]).toEqual([undefined, true])
    replayRecordedSession(w, events, { lines: (l) => l >= 46 && l <= 51 })
    for (const g of lookupLegs()) expect([g['workflow_run'], g['workflow_subagent_not_yet_known']]).toEqual(['wf_1cc50b51-d11', undefined])
    for (const r of registrations(w, 'login-rework').values()) {
      expect(r.facts['workflow_run']).toBe('wf_1cc50b51-d11')
      expect(r.facts['workflow_subagent_not_yet_known']).toBeUndefined()
      // The store knows the run it was placed in, not which launch of it.
      expect(r.text).toContain(', placed in the workflow run "wf_1cc50b51-d11", spawned from session')
    }
  })

  it('carries the launch through a file\'s claim of the leg, and names none for a leg no workflow started', () => {
    const leg = legFromFacts({ session_id: 's1', agent_id: 'a1', role: 'reviewer', kind: 'subagent', door: 'hooks', run: 'login-rework', key: 'login-form', started_at: 1, workflow_run: 'wf_1' })!
    expect(leg.workflowRun).toBe('wf_1')
    expect(legFactsOf(leg)['workflow_run']).toBe('wf_1')
    expect(registrationText(leg)).toContain('through the hooks door, placed in the workflow run "wf_1";')
    const waiting = legFromFacts({ session_id: 's1', agent_id: 'a1', role: 'reviewer', kind: 'subagent', run: 'r', started_at: 1, workflow_run: null, workflow_subagent_not_yet_known: true })!
    expect(waiting.workflowWaiting).toBe(true)
    expect(legFactsOf(waiting)['workflow_subagent_not_yet_known']).toBe(true)
    const plain = legFromFacts({ session_id: 's1', agent_id: 'a1', role: 'builder', kind: 'subagent', run: 'r', started_at: 1 })!
    expect([plain.workflowRun, plain.workflowWaiting]).toEqual([null, false])
    // An ordinary leg's facts carry no workflow field at all, as no `started_by`.
    expect(Object.keys(legFactsOf(plain)).filter((k) => k.startsWith('workflow_'))).toEqual([])
    expect(registrationText(plain)).not.toContain('workflow launch')
  })
})

describe('a role\'s read reaches the lanes of its workflow subagents (D500, D488)', () => {
  it('returns the rows a workflow lane restamped to "<role>@<agent id>" beside the role\'s own, and no other role\'s', async () => {
    const w = world()
    await openCaptureWorld(w)
    const own = (await w.store!.insert('a reviewer outside any workflow', { metadata: { _writer: 'reviewer', _writer_agent_id: 'a-own' } })).nodeId
    const lane = (await w.store!.insert('a workflow reviewer\'s summary', { metadata: { kind: 'subagent-summary', _writer: 'reviewer@a-wf', _writer_agent_id: 'a-wf' } })).nodeId
    const other = (await w.store!.insert('another role\'s lane', { metadata: { _writer: 'reviewers@a-x', _writer_agent_id: 'a-x' } })).nodeId
    const like = (await w.store!.insert('a role whose name a LIKE pattern would match', { metadata: { _writer: 'rXviewer@a-y', _writer_agent_id: 'a-y' } })).nodeId
    const trail = (who: string): string[] => w.store!.writerTrail(who, 100).nodes.map((n) => String(n.nodeId))
    expect(trail('reviewer').sort()).toEqual([own, lane].sort())
    expect(trail('r_viewer')).not.toContain(like)
    expect(trail('reviewers')).toEqual([other])
  })
})

describe('the brief lines', () => {
  it('say never handed out for a brief no leg took, and name the day counts the registry gives', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.openRun({ run: 'r1', by: 'harness' })
    await w.store!.writeBrief('b', { run: 'r1', key: 'k', role: 'Explore', by: 'harness', at: 1_000 })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    defers.push(() => db.close())
    expect(briefLines(db, null, 1_000 + 3 * 86_400 + 5)).toEqual([
      'Brief in effect: role `Explore`, run "r1", key "k", written 3 days ago, never handed out. Closing the run "r1" ends the brief for `Explore`.',
    ])
    expect(briefsInEffect(db, null, 'Explore')).toHaveLength(1)
    await w.store!.closeRun({ run: 'r1', by: 'harness', reason: 'done' })
    expect(briefLines(db, null, 5_000)).toEqual([])
  })
})

describe('the catch-all brief is not in effect, as well as not handed out (D532)', () => {
  it('is listed once, as no longer handed out, never among the briefs in effect', async () => {
    const w = world()
    await openCaptureWorld(w)
    const stored = await storedCatchAllBrief(w, 'login-rework')
    await w.store!.openRun({ run: 'search-rework', by: 'harness' })
    const live = await w.store!.writeBrief('search carefully', { run: 'search-rework', key: 'search-box', role: 'reviewer', by: 'harness' })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    defers.push(() => db.close())
    expect(allBriefsInEffect(db, null).map((b) => b.nodeId)).toEqual([live.nodeId])
    expect(briefsNotHandedOut(db, null).map((b) => b.nodeId)).toEqual([stored])
    const lines = briefLines(db, null, Date.now() / 1000)
    expect(lines.filter((l) => l.startsWith('Brief in effect:'))).toHaveLength(1)
    expect(lines.filter((l) => l.startsWith('Brief in effect:') && l.includes('"workflow-subagent"'))).toEqual([])
    expect(lines.filter((l) => l.startsWith('Brief no longer handed out:'))).toHaveLength(1)
  })
})

describe('last handed out (D505)', () => {
  it('is the newest leg that took the brief when two legs took it at different times', async () => {
    const w = world()
    await openCaptureWorld(w)
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    const b = await w.store!.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness', at: 1_000 })
    const db = new DatabaseSync(w.dbPath!)
    defers.push(() => db.close())
    // Two legs of the one brief: the older first, then the newer, and an
    // ambiguous start naming the brief among its candidates, older than both.
    const cols = (db.prepare("PRAGMA table_info(session_registry)").all() as Array<{ name: string }>).map((c) => c.name)
    expect(cols).toContain('brief_id')
    const insert = db.prepare('INSERT INTO session_registry (session_id, agent_id, agent_type, brief_id, started_at) VALUES (?, ?, ?, ?, ?)')
    insert.run('s', 'a-newer', 'reviewer', b.nodeId, 1_000 + 5 * 86_400)
    insert.run('s', 'a-older', 'reviewer', b.nodeId, 1_000 + 2 * 86_400)
    const now = 1_000 + 9 * 86_400
    // Handed out 4 days ago (the newer leg), not 7 (the older).
    expect(briefLines(db, null, now)).toEqual([
      'Brief in effect: role "reviewer", run "login-rework", key "login-form", written 9 days ago, last handed out 4 days ago. Closing the run "login-rework" ends the brief.',
    ])
  })
})

describe('the doctor\'s Briefs row', () => {
  const briefsRow = (w: RunWorld): string => {
    const r = spawnCli(['doctor', '--no-debug'], { home: w.home!, cwd: w.proj!, env: { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } })
    const row = r.stdout.split('\n').find((l) => /^\[\w+\]\s+Briefs: /.test(l))
    expect(row, `no Briefs row in:\n${r.stdout.slice(0, 1500)}`).toBeDefined()
    return row!
  }

  it('is ok when every brief is handed out, and warns when a stored one is not', async () => {
    const w: RunWorld = { defer: (f) => { defers.push(f) } } as RunWorld
    await openRunWorld(w)
    await w.store!.openRun({ run: 'search-rework', by: 'harness' })
    await briefFor(w, 'reviewer', 'search-rework', 'search-box')
    expect(briefsRow(w)).toMatch(/^\[ok\]\s+Briefs: /)
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    await briefAsAnEarlierBuildWrote(w, 'workflow-subagent', 'login-rework', 'login-form')
    const row = briefsRow(w)
    expect(row).toMatch(/^\[warn\]\s+Briefs: /)
    expect(row).toContain('Brief no longer handed out: role "workflow-subagent", run "login-rework"')
  }, 120_000)
})

describe('a default subagent\'s search scope (D545, D532, D150)', () => {
  it('does not reach the stored catch-all brief, and a named type still finds its own brief', async () => {
    const w = world()
    await openCaptureWorld(w)
    const stored = await storedCatchAllBrief(w, 'old-run')
    await w.store!.openRun({ run: 'login-rework', by: 'harness' })
    const named = await w.store!.writeBrief('review the login form', { run: 'login-rework', key: 'login-form', role: 'reviewer', by: 'harness' })
    expect(w.store!.subagentScopeFor('s', 'workflow-subagent').ids).not.toContain(stored)
    expect(w.store!.subagentScopeFor('s', 'reviewer').ids).toContain(named.nodeId)
    expect(w.store!.subagentScopeFor('s', 'reviewer').ids).not.toContain(stored)
  })
})

describe('a brief dated ahead of the clock says so (D184)', () => {
  const lineAt = async (createdOffset: number): Promise<string> => {
    const w = world()
    await openCaptureWorld(w)
    const now = 2_000_000_000
    await w.store!.openRun({ run: 'r1', by: 'harness', at: now - 100 })
    await w.store!.writeBrief('b', { run: 'r1', key: 'k', role: 'reviewer', by: 'harness', at: now + createdOffset })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    defers.push(() => db.close())
    return briefLines(db, null, now)[0]!
  }

  it('one hour ahead reads as ahead, shown as written, not corrected, and not as "0 days ago"', async () => {
    const line = await lineAt(3_600)
    expect(line).toContain('written 60 minutes in the future by the writer\'s clock, shown as written, not corrected, never handed out')
    expect(line).not.toContain('0 days ago')
  })

  it('exactly now reads as 0 days ago', async () => {
    expect(await lineAt(0)).toContain('written 0 days ago, never handed out')
  })
})

describe('names in the status and the doctor lines are whole', () => {
  it('keeps a 200-character run whole, the packet cutting it', async () => {
    const w = world()
    await openCaptureWorld(w)
    const run = 'r'.repeat(200)
    await w.store!.openRun({ run, by: 'harness' })
    await w.store!.writeBrief('b', { run, key: 'k', role: 'reviewer', by: 'harness' })
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    defers.push(() => db.close())
    const line = briefLines(db, null, Date.now() / 1000)[0]!
    expect(line).toContain(`run "${run}"`)
    expect(line).toContain(`Closing the run "${run}" ends the brief`)
    const packet = briefsForPacket(db, null, Date.now() / 1000)
    expect(packet.live[0]).not.toContain('r'.repeat(61))
  })
})
