/**
 * carryAfterReplay (D988): an event replayed after a /clear's link is
 * carried by the link whose successor started at or after the event's
 * moment, the earliest such, whatever order the successors' ids sort in.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { carryAfterReplay, carryHeldWork } from '../src/persistence/session-registry.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

async function store(): Promise<DatabaseSync> {
  const dir = mkdtempSync(join(tmpdir(), 'tc-car-'))
  dirs.push(dir)
  const path = join(dir, 'treecontext.db')
  await (await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })).close()
  return new DatabaseSync(path)
}

describe('carryAfterReplay chooses the successor by its start, not by its id (D988)', () => {
  // S1 holds a launch begun at 50. Two sessions each name S1 as their
  // predecessor: the early one started at 100, the late one at 300.
  for (const [early, late] of [['Sa', 'Sz'], ['Sz', 'Sa']] as const) {
    it(`the early successor is ${early} and the late one ${late}: an event at 50 carries to the early one`, async () => {
      const raw = await store()
      try {
        const self = (id: string, at: number): void => { raw.prepare("INSERT INTO session_registry(session_id, agent_id, started_at) VALUES (?, '', ?)").run(id, at) }
        const link = (to: string, from: string): void => { raw.prepare('INSERT INTO store_config (key, value) VALUES (?, ?)').run(`session_chain:${to}`, JSON.stringify(from)) }
        self('S1', 1); self(early, 100); self(late, 300)
        link(early, 'S1'); link(late, 'S1')
        raw.prepare('INSERT INTO workflow_launches (task_id, run, session_id, launched_at) VALUES (?, ?, ?, ?)').run('t1', 'run-t1', 'S1', 50)
        expect(carryAfterReplay(raw as never, 'S1', 50)).toBe(1)
        expect(raw.prepare('SELECT carried_by FROM workflow_launches WHERE task_id = ?').get('t1')).toEqual({ carried_by: early })
      } finally { raw.close() }
    })
  }
})

describe('carryHeldWork bounds a subagent by its latest life (D966, D1005)', () => {
  it('a workflow subagent the earlier session started before the link and started again after it stays the earlier session\'s; one resumed by the link\'s start is carried', async () => {
    const raw = await store()
    try {
      const lane = (agent: string, started: number, resumed: number | null): void => {
        raw.prepare("INSERT INTO session_registry(session_id, agent_id, agent_type, started_at, resumed_at) VALUES ('S1', ?, 'workflow-subagent', ?, ?)").run(agent, started, resumed)
      }
      lane('plain', 5, null)
      lane('resumed-by', 5, 90)
      lane('resumed-after', 5, 200)
      expect(carryHeldWork(raw as never, 'S1', 'S2', 100)).toBe(2)
      expect(raw.prepare("SELECT agent_id, carried_by FROM session_registry WHERE session_id = 'S1' AND agent_id != '' ORDER BY agent_id").all())
        .toEqual([{ agent_id: 'plain', carried_by: 'S2' }, { agent_id: 'resumed-after', carried_by: null }, { agent_id: 'resumed-by', carried_by: 'S2' }])
    } finally { raw.close() }
  })
})
