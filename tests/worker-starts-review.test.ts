/**
 * The review of unit 18 (src/worker-starts.ts), "a wrong tie is worse
 * than none": each case the reviewer reproduced, each rule a mutant showed
 * no test held, what one tie pass reads, the tree's bounds, and the tree
 * an import brings. The registries here are built by hand (the rows the
 * door and the hooks write, through plain SQL), as tests/worker-starts.test.ts
 * builds them; the recorded workflows are replayed there.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import {
  runInvocationsOf, startingCallOf, noteStartingCall, tieWorkerStarts, workersOfRun,
  TIED_BY_DOOR_LINE, TIED_BY_COMMAND, type StartingCall, type RunWorker,
} from '../src/worker-starts.js'
import { runReadOf, WORKERS_LISTED_LIMIT, WORKERS_DEPTH_LIMIT, PLACED_BY_COMMAND_WORDS } from '../src/run-read.js'
import { buildHandoff } from '../src/handoff.js'
import { MERGE_SRC_ALIAS } from '../src/persistence/merge-source.js'
import type { RunCensus } from '../src/workflow-run-census.js'

const dirs: string[] = []
const defers: Array<() => unknown> = []
afterEach(async () => {
  for (const f of defers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-worker-review-')); dirs.push(d); return d }

const T = 1_790_000_000
interface Reg { db: DatabaseSync; path: string }
async function registry(): Promise<Reg> {
  const path = join(tmp(), 'treecontext.db')
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
  await store.close()
  const db = new DatabaseSync(path)
  defers.push(() => db.close())
  return { db, path }
}
const subagent = (r: Reg, session: string, agent: string, run: string | null, at = T): void => {
  r.db.prepare("INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, workflow_run) VALUES (?, ?, 'workflow-subagent', ?, ?)").run(session, agent, at, run)
}
const self = (r: Reg, session: string): void => {
  r.db.prepare("INSERT INTO session_registry (session_id, agent_id, started_at) VALUES (?, '', ?)").run(session, T - 100)
}
const worker = (r: Reg, id: string, t: { run: string; role: string; key?: string | null; parent: string }, at: number): void => {
  r.db.prepare(`INSERT INTO session_registry (session_id, agent_id, agent_type, started_at, kind, door, identity, run, run_key, parent_session, parent_src, parent_declared)
    VALUES (?, 'worker', ?, ?, 'worker', 'ticket', 'declared', ?, ?, ?, 'declared', ?)`)
    .run(id, t.role, at, t.run, t.key ?? null, t.parent, JSON.stringify({ id: t.parent }))
}
type Inv = { run: string; role: string; noKey?: boolean; key?: string; parent?: string }
const call = (id: string, at: number, inv: Inv, o: { workers?: string[]; began?: number | null; background?: boolean; failed?: boolean } = {}): StartingCall => ({
  call: id, at, began: o.began === undefined ? at - 1 : o.began,
  invocations: [{ run: inv.run, role: inv.role, key: inv.key ?? null, noKey: inv.noKey ?? false, parent: inv.parent ?? null, expanded: [] }],
  workers: o.workers ?? [], background: o.background ?? false, detaches: o.background ?? false, failed: o.failed ?? false,
})
const note = (r: Reg, agent: string | null, c: StartingCall, session = 's1'): boolean => noteStartingCall(r.db as never, { sessionId: session, agentId: agent, call: c })
const tieOf = (r: Reg, id: string): { started_by: string | null; started_by_src: string | null } =>
  r.db.prepare("SELECT started_by, started_by_src FROM session_registry WHERE session_id = ? AND agent_id = 'worker'").get(id) as never
const W = (n: number): string => `worker-${String(n).padStart(16, '0')}`
const bash = (command: string, response: unknown = { stdout: '', stderr: '' }, more: Record<string, unknown> = {}): StartingCall | null =>
  startingCallOf({ toolName: 'Bash', toolInput: { command, ...more }, response, callId: 'toolu_x', at: T, durationMs: 1000 })

describe('1 (a): a door line always replaces a tie by command, which is provisional', () => {
  it('the reviewer\'s case: A\'s call (no door line) takes B\'s worker by its command; B\'s call, naming it by its door line, takes it back', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    subagent(r, 's1', 'aB', 'wf_1')
    // B's foreground call is still running when its worker registers.
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    note(r, 'aA', call('toolu_A', T + 2, { run: 'w', role: 'r', noKey: true }))
    expect(tieOf(r, W(1))).toEqual({ started_by: 'aA', started_by_src: TIED_BY_COMMAND })
    note(r, 'aB', call('toolu_B', T + 60, { run: 'w', role: 'r', noKey: true }, { workers: [W(1)], began: T }))
    expect(tieOf(r, W(1))).toEqual({ started_by: 'aB', started_by_src: TIED_BY_DOOR_LINE })
    // And the read says which is which.
    expect(TIED_BY_COMMAND).toMatch(/provisional/)
    expect(PLACED_BY_COMMAND_WORDS).toMatch(/^provisional:/)
  })

  it('a door line never replaces another door line', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    subagent(r, 's1', 'aB', 'wf_1')
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    note(r, 'aA', call('toolu_A', T + 5, { run: 'w', role: 'r' }, { workers: [W(1)], began: T }))
    note(r, 'aB', call('toolu_B', T + 6, { run: 'w', role: 'r' }, { workers: [W(1)], began: T }))
    expect(tieOf(r, W(1))).toEqual({ started_by: 'aA', started_by_src: TIED_BY_DOOR_LINE })
  })
})

describe('1 (b): no tie by command for a failed call, a refusal, or a foreground call that returned before the worker registered', () => {
  it('a failed call (PostToolUseFailure) ties nothing by its command', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    note(r, 'aA', call('toolu_A', T + 2, { run: 'w', role: 'r' }, { failed: true }))
    expect(tieOf(r, W(1)).started_by).toBeNull()
    expect(startingCallOf({ toolName: 'Bash', toolInput: { command: 'treecontext run --run w --role r -- x' }, response: 'exit 1', callId: 'c', at: T, durationMs: 5, failed: true })!.failed).toBe(true)
  })

  it('an output in which the door spoke and named no worker (a refusal) is a failed call', () => {
    expect(bash('treecontext run --run w --role r -- x', { stdout: '', stderr: 'treecontext: the store /s could not be read after waiting 5 s (busy); the worker was not started.' })!.failed).toBe(true)
    expect(bash('treecontext run --run w --role r -- x', { stdout: 'ok', stderr: '' })!.failed).toBe(false)
  })

  it('a foreground call that returned before any matching worker registered ties nothing; a background one may, up to 120 s after it returned', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    // The worker's registration is in the store when the call's pass runs,
    // but its moment is after the call returned: not the call's.
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 5)
    note(r, 'aA', call('toolu_A', T, { run: 'w', role: 'r' }))
    expect(tieOf(r, W(1)).started_by).toBeNull()
    note(r, 'aA', call('toolu_B', T + 10, { run: 'v', role: 'r' }, { background: true }))
    worker(r, W(2), { run: 'v', role: 'r', parent: 'p' }, T + 15)
    tieWorkerStarts(r.db as never, T + 16)
    expect(tieOf(r, W(2)).started_by).toBe('aA')
  })

  it('a detached start is told by `&` or the client\'s run_in_background; a redirect or nohup alone hides the output and still waits', () => {
    expect(bash('nohup treecontext run --run w --role r -- x > /dev/null 2>&1 &')).toMatchObject({ background: true, detaches: true })
    expect(bash('treecontext run --run w --role r -- x', undefined, { run_in_background: true })).toMatchObject({ background: true })
    expect(bash('treecontext run --run w --role r -- x > log 2>&1')).toMatchObject({ background: false, detaches: true })
    expect(bash('nohup treecontext run --run w --role r -- x')).toMatchObject({ background: false, detaches: true })
    expect(bash('treecontext run --run w --role r -- x && echo done')).toMatchObject({ background: false, detaches: false })
  })
})

describe('1 (c): only an actual invocation counts', () => {
  it('a here-document body, a comment, an argument of echo or printf, a --help, a substitution and a command that cannot be read whole run none', () => {
    const t = '--run w --role r --no-key -- claude -p'
    expect(runInvocationsOf(`cat > launch.sh <<'EOF'\ntreecontext run ${t}\nEOF\nchmod +x launch.sh`)).toEqual([])
    expect(runInvocationsOf(`cat <<-EOF > x\n\ttreecontext run ${t}\n\tEOF`)).toEqual([])
    expect(runInvocationsOf(`ls # treecontext run ${t}`)).toEqual([])
    expect(runInvocationsOf(`echo treecontext run ${t}`)).toEqual([])
    expect(runInvocationsOf(`printf '%s' treecontext run ${t}`)).toEqual([])
    expect(runInvocationsOf(`treecontext run ${t.replace(' --', ' --help --')}`)).toEqual([])
    expect(runInvocationsOf(`x=$(treecontext run ${t})`)).toEqual([])
    expect(runInvocationsOf(`x=\`treecontext run ${t}\``)).toEqual([])
    expect(runInvocationsOf(`treecontext run --run 'w --role r`)).toEqual([])
    expect(runInvocationsOf(`cat <<EOF\ntreecontext run ${t}`)).toEqual([])
  })

  it('an invocation after an operator, a newline, a here-document or a prefix still counts', () => {
    const t = '--run w --role r --no-key -- claude -p'
    for (const c of [`cd x && treecontext run ${t}`, `true; treecontext run ${t}`, `cat <<'EOF' > a\nbody\nEOF\ntreecontext run ${t}`,
      `nohup treecontext run ${t} &`, `env A=1 treecontext run ${t}`, `ls # a comment\ntreecontext run ${t}`, `( treecontext run ${t} )`]) {
      expect(runInvocationsOf(c).map((i) => [i.run, i.role]), c).toEqual([['w', 'r']])
    }
  })

  it('the reviewer\'s second case: a subagent that writes a launch script is not tied to the worker the main agent started', async () => {
    const r = await registry()
    self(r, 's1')
    subagent(r, 's1', 'aA', 'wf_1')
    worker(r, W(3), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    const c = startingCallOf({ toolName: 'Bash', toolInput: { command: "cat > launch.sh <<'EOF'\ntreecontext run --run w --role r --no-key -- claude -p\nEOF" }, response: { stdout: '' }, callId: 'toolu_A', at: T + 2, durationMs: 100 })
    expect(c).toBeNull()
    // The main agent's own call is noted nowhere (choice 1).
    expect(note(r, null, call('toolu_M', T + 2, { run: 'w', role: 'r' }))).toBe(false)
    expect(tieOf(r, W(3)).started_by).toBeNull()
  })
})

describe('1 (d): a door line ties only a worker of the ticket the command spells, started while the call ran', () => {
  it('another worker\'s door line read back from a log (`treecontext run ...; cat /tmp/b.log`) ties nothing: another run, or a start long before the call', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    worker(r, W(4), { run: 'other', role: 'r', parent: 'p' }, T + 100)
    worker(r, W(5), { run: 'w', role: 'r', parent: 'p' }, T)
    note(r, 'aA', call('toolu_A', T + 110, { run: 'w', role: 'r' }, { workers: [W(4), W(5)], began: T + 100 }))
    expect(tieOf(r, W(4)).started_by).toBeNull()
    expect(tieOf(r, W(5)).started_by).toBeNull()
    // The same worker named by a call that did start it is tied.
    worker(r, W(6), { run: 'w', role: 'r', parent: 'p' }, T + 101)
    note(r, 'aA', call('toolu_B', T + 110, { run: 'w', role: 'r' }, { workers: [W(6)], began: T + 100 }))
    expect(tieOf(r, W(6))).toEqual({ started_by: 'aA', started_by_src: TIED_BY_DOOR_LINE })
  })
})

describe('1 (e): no tie by command where the worker\'s declared parent points elsewhere', () => {
  it('a declared parent naming another lane vetoes it; the caller itself, its session, or a name no lane has, leave it', async () => {
    const r = await registry()
    self(r, 's1')
    self(r, 's2')
    subagent(r, 's1', 'aA', 'wf_1')
    subagent(r, 's1', 'aOther', 'wf_1')
    const cases: Array<[string, string, string | null]> = [['aOther', 'r1', null], ['s2', 'r2', null], ['aA', 'r3', 'aA'], ['s1', 'r4', 'aA'], ['night-shift', 'r5', 'aA']]
    cases.forEach(([parent, run], i) => {
      worker(r, W(10 + i), { run, role: 'r', parent }, T + 1)
      note(r, 'aA', call(`toolu_${i}`, T + 2, { run, role: 'r' }))
    })
    expect(cases.map((_, i) => tieOf(r, W(10 + i)).started_by)).toEqual(cases.map((c) => c[2]))
  })
})

describe('3: the rules a mutant showed no test held', () => {
  it('W1: one worker that two calls each match alone is tied to neither', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    subagent(r, 's1', 'aB', 'wf_1')
    note(r, 'aA', call('toolu_A', T, { run: 'w', role: 'r' }, { background: true }))
    note(r, 'aB', call('toolu_B', T, { run: 'w', role: 'r' }, { background: true }))
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    tieWorkerStarts(r.db as never, T + 2)
    expect(tieOf(r, W(1)).started_by).toBeNull()
  })

  it('W2: one call that two workers match ties neither', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    note(r, 'aA', call('toolu_A', T, { run: 'w', role: 'r' }, { background: true }))
    worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + 1)
    worker(r, W(2), { run: 'w', role: 'r', parent: 'p' }, T + 2)
    tieWorkerStarts(r.db as never, T + 3)
    expect([tieOf(r, W(1)).started_by, tieOf(r, W(2)).started_by]).toEqual([null, null])
  })

  it('W3: a background call\'s window is 120 s after it returned: 119 s ties, 121 s does not', async () => {
    for (const [after, expected] of [[119, 'aA'], [121, null]] as const) {
      const r = await registry()
      subagent(r, 's1', 'aA', 'wf_1')
      note(r, 'aA', call('toolu_A', T, { run: 'w', role: 'r' }, { background: true }))
      worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T + after)
      tieWorkerStarts(r.db as never, T + after)
      expect(tieOf(r, W(1)).started_by, `${after} s after`).toBe(expected)
    }
  })

  it('W3b: the slack before a call began is 2 s: 1 s before ties, 3 s before does not', async () => {
    for (const [before, expected] of [[1, 'aA'], [3, null]] as const) {
      const r = await registry()
      subagent(r, 's1', 'aA', 'wf_1')
      worker(r, W(1), { run: 'w', role: 'r', parent: 'p' }, T - before)
      note(r, 'aA', call('toolu_A', T + 10, { run: 'w', role: 'r' }, { began: T }))
      expect(tieOf(r, W(1)).started_by, `${before} s before`).toBe(expected)
    }
  })

  it('W8, W9, W10: a spelled parent, a spelled key and --no-key must match the ticket', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    const cases: Array<[Inv, { key?: string | null; parent: string }, string | null]> = [
      [{ run: 'r8', role: 'r', parent: 'pp' }, { parent: 'qq' }, null],
      [{ run: 'r8b', role: 'r', parent: 'pp' }, { parent: 'pp' }, 'aA'],
      [{ run: 'r9', role: 'r', key: 'k1' }, { key: 'k2', parent: 'p' }, null],
      [{ run: 'r9b', role: 'r', key: 'k1' }, { key: 'k1', parent: 'p' }, 'aA'],
      [{ run: 'r10', role: 'r', noKey: true }, { key: 'k1', parent: 'p' }, null],
      [{ run: 'r10b', role: 'r', noKey: true }, { key: null, parent: 'p' }, 'aA'],
    ]
    cases.forEach(([inv, t], i) => {
      worker(r, W(20 + i), { run: inv.run, role: 'r', key: t.key ?? null, parent: t.parent }, T + 1)
      note(r, 'aA', call(`toolu_${i}`, T + 2, inv))
    })
    expect(cases.map((_, i) => tieOf(r, W(20 + i)).started_by)).toEqual(cases.map((c) => c[2]))
  })
})

describe('2: what one tie pass reads', () => {
  /** A handle that counts the rows its statements return. */
  function counting(db: DatabaseSync): { handle: never; rows: () => number } {
    let n = 0
    const handle = {
      prepare(sql: string) {
        const st = db.prepare(sql)
        return {
          get: (...p: never[]) => { const r = st.get(...p); if (r !== undefined) n++; return r },
          all: (...p: never[]) => { const r = st.all(...p); if (!sql.startsWith("PRAGMA")) n += r.length; return r },
          run: (...p: never[]) => st.run(...p),
        }
      },
    }
    return { handle: handle as never, rows: () => n }
  }

  it('over thousands of old calls and workers, a pass reads only the calls still open and the workers their windows hold', async () => {
    const r = await registry()
    const N = 2000
    r.db.exec('BEGIN')
    for (let i = 0; i < N; i++) {
      subagent(r, `old-${i}`, `a-old-${i}`, `wf_old_${i % 50}`, T - 100_000 - i)
      worker(r, `worker-old${String(i).padStart(12, '0')}`, { run: `w${i % 7}`, role: 'r', parent: 'p' }, T - 100_000 - i)
      r.db.prepare('UPDATE session_registry SET worker_calls = ? WHERE session_id = ? AND agent_id = ?')
        .run(JSON.stringify([call(`toolu_old_${i}`, T - 100_000 - i, { run: `w${i % 7}`, role: 'r' }, { background: true })]), `old-${i}`, `a-old-${i}`)
    }
    r.db.exec('COMMIT')
    // The first pass after them closes every call whose window has passed.
    tieWorkerStarts(r.db as never, T)
    expect(r.db.prepare('SELECT COUNT(*) AS n FROM session_registry WHERE worker_calls IS NOT NULL').get()).toEqual({ n: 0 })
    // A later pass, for one fresh call and its worker, reads a handful of rows.
    subagent(r, 's1', 'aA', 'wf_1')
    worker(r, W(1), { run: 'w0', role: 'r', parent: 'p' }, T + 1)
    const c = counting(r.db)
    const t0 = performance.now()
    noteStartingCall(c.handle, { sessionId: 's1', agentId: 'aA', call: call('toolu_A', T + 2, { run: 'w0', role: 'r' }) })
    const ms = performance.now() - t0
    expect(tieOf(r, W(1)).started_by).toBe('aA')
    expect(c.rows(), 'rows the pass read').toBeLessThan(40)
    expect(ms).toBeLessThan(500)
  })

  it('a call closes: a foreground call after its pass, a background one when its window passes or at its starter\'s close', async () => {
    const r = await registry()
    subagent(r, 's1', 'aA', 'wf_1')
    const open = (): number => (r.db.prepare("SELECT worker_calls AS c FROM session_registry WHERE agent_id = 'aA'").get() as { c: string | null }).c === null ? 0
      : (JSON.parse((r.db.prepare("SELECT worker_calls AS c FROM session_registry WHERE agent_id = 'aA'").get() as { c: string }).c) as unknown[]).length
    note(r, 'aA', call('toolu_F', T, { run: 'w', role: 'r' }))
    expect(open()).toBe(0)
    note(r, 'aA', call('toolu_B', T, { run: 'w', role: 'r' }, { background: true }))
    expect(open()).toBe(1)
    tieWorkerStarts(r.db as never, T + 121)
    expect(open()).toBe(0)
    note(r, 'aA', call('toolu_C', T + 200, { run: 'w', role: 'r' }, { background: true }))
    tieWorkerStarts(r.db as never, T + 201, [{ sessionId: 's1', agentId: 'aA' }])
    expect(open()).toBe(0)
  })
})

describe('5: the tree\'s bounds are said, and no worker is re-rooted', () => {
  const rw = (id: string, under: string, kind: 'subagent' | 'worker', at: number): RunWorker => ({
    id, role: 'r', key: null, ticketRun: 'w', under, underKind: kind, placedBy: TIED_BY_DOOR_LINE, call: null, declaredParent: null, parentsDiffer: false,
    startedAt: at, stoppedAt: null, ended: null, noticedAt: null, noticedBy: null, summary: null,
  })
  const read = (workers: RunWorker[]): { count: number; tree: Array<{ lane: string }>; not_listed?: number; not_listed_says?: string } => {
    const census = { run: 'wf', open: null, openSession: null, chain: [], runFileFound: false, lanes: [], subagents: [], gaps: new Map(), closedAt: null, closed: null,
      launches: 0, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null, workers } as unknown as RunCensus
    return runReadOf(census).runRead['workers'] as never
  }

  it('a chain deeper than the bound is listed to it and the rest said', () => {
    const chain = Array.from({ length: WORKERS_DEPTH_LIMIT + 3 }, (_, i) => rw(`w${i}`, i === 0 ? 'agent-a2' : `w${i - 1}`, i === 0 ? 'subagent' : 'worker', T + i))
    const t = read(chain)
    expect(t.tree.map((x) => x.lane)).toEqual(['agent-a2'])
    expect(t.not_listed).toBe(3)
    expect(t.not_listed_says).toContain(`deeper than ${WORKERS_DEPTH_LIMIT} levels`)
  })

  it('past the listing bound, a worker is counted, never made a top of the tree', () => {
    const many = Array.from({ length: WORKERS_LISTED_LIMIT }, (_, i) => rw(`w${i}`, 'agent-a2', 'subagent', T + i))
    // One more, a worker under the last listed... and one under one never listed.
    many.push(rw('late-outer', 'agent-a3', 'subagent', T + 1000), rw('late-inner', 'late-outer', 'worker', T + 1001))
    const t = read(many)
    expect(t.tree.map((x) => x.lane)).toEqual(['agent-a2'])
    expect(t.not_listed).toBe(2)
    expect(t.not_listed_says).toContain(`past the ${WORKERS_LISTED_LIMIT} a read lists`)
  })
})

describe('4: a run\'s workers cross an export and import, and a stores merge of the importing store', () => {
  it('the importing store reads the same tree, from the imported registrations', async () => {
    const dir = tmp()
    const aPath = join(dir, 'a.db')
    const a = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(aPath)), ownsDatabase: true, retentionInterval: 1_000_000 })
    const raw = new DatabaseSync(aPath)
    defers.push(() => raw.close())
    const r: Reg = { db: raw, path: aPath }
    subagent(r, 's1', 'aA', 'wf_x')
    worker(r, W(1), { run: 'w', role: 'r', parent: 's1' }, T + 1)
    worker(r, W(2), { run: 'w', role: 'r', parent: 's1' }, T + 2)
    // Each worker's lane holds a row of its own, as a worker's does.
    await a.insert('a note of the first worker', { createdAt: T + 1, metadata: { session_id: W(1), _writer: 'r', _writer_agent_id: 'worker' } })
    await a.insert('a note of the second worker', { createdAt: T + 2, metadata: { session_id: W(2), _writer: 'r', _writer_agent_id: 'worker' } })
    note(r, 'aA', call('toolu_1', T + 5, { run: 'w', role: 'r' }, { workers: [W(1)], began: T }))
    worker(r, W(3), { run: 'w', role: 'r', parent: W(1) }, T + 6)
    await a.insert('a note of the third worker', { createdAt: T + 6, metadata: { session_id: W(3), _writer: 'r', _writer_agent_id: 'worker' } })
    // W(2) declared the session, which is no lane of the run: not its worker.
    const tree = (ws: readonly RunWorker[] | undefined): unknown => ws?.map((w) => [w.id, w.under, w.placedBy])
    const own = tree(workersOfRun(raw as never, 'wf_x', ['aA']))
    expect(own).toEqual([[W(1), 'aA', TIED_BY_DOOR_LINE], [W(3), W(1), 'declared']])
    const file = buildHandoff(a as never, { form: 'skeleton', project: 'p', path: join(dir, 'x.json'), run: 'wf_x' }).text
    await a.close()
    const bPath = join(dir, 'b.db')
    const b = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(bPath)), ownsDatabase: true, retentionInterval: 1_000_000 })
    await b.importJson(file, { label: 'x.json', handoff: { file: 'x.json', importer: 'me' }, fromFile: true })
    const census = b.runCensus('wf_x')
    expect(tree(census?.workers)).toEqual(own)
    await b.close()
    // A stores merge of the importing store into a third carries the rows.
    const cPath = join(dir, 'c.db')
    const cDb = openNodeSqlite(new DatabaseSync(cPath))
    const c = await FlatStore.open({ database: cDb, ownsDatabase: false, retentionInterval: 1_000_000 })
    cDb.prepare(`ATTACH DATABASE ? AS ${MERGE_SRC_ALIAS}`).run(bPath)
    try { c.mergeFromAttachedStore({ label: 'b', sourceStore: 'b' }) } finally { cDb.prepare(`DETACH DATABASE ${MERGE_SRC_ALIAS}`).run() }
    expect(tree(c.runCensus('wf_x')?.workers)).toEqual(own)
    await c.close()
    cDb.close()
  })
})
