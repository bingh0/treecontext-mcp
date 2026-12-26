/**
 * D1895 to D1897, below the charter: what counts as another tool's hook
 * changing treecontext's answers, held against every treecontext call the
 * repository's recordings of Claude Code hold, and the edges of the record.
 * The scenarios (journal-install.feature) replay the recordings through the
 * installed hooks; here the rule reads each recorded event with the entry the
 * hook composes from it. The events below the census are hand-made models.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  matchersPast, noteOtherHook, otherHooksRow, readOtherHooks, sightingsOf, takeOtherHooksLine, SIGHTING_WINDOW_SECS,
  type OtherHookSighting, type OwnRow,
} from '../src/other-hooks.js'
import { composeToolEntry } from '../src/hooks/tool-entry.js'
import { APPROVED_TOOLS } from '../src/server/tool-approvals.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { openCaptureWorld, runHook, type CaptureWorld } from './journal/capture-harness.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

const FIXTURES = join(import.meta.dirname, 'fixtures', 'claude-code-hooks')
type Event = Record<string, unknown>
const entryOf = (e: Event): OwnRow => {
  const c = composeToolEntry(String(e['tool_name']), e['tool_input'], e['tool_response'])
  return { content: c.content, preview_len: c.previewLen }
}
/** The rule over one session's events, as the hooks would meet them; `asMain`
 *  reads a subagent's calls as the main agent's, for the rule alone. */
function judge(events: Event[], asMain = false): { sightings: OtherHookSighting[]; calls: number } {
  const own = new Map<string, OwnRow>()
  const sightings: OtherHookSighting[] = []
  let calls = 0
  for (const recorded of events) {
    const e = asMain ? { ...recorded, agent_id: undefined } : recorded
    if (e['hook_event_name'] === 'PostToolUse') own.set(String(e['tool_use_id']), entryOf(e))
    if (e['hook_event_name'] !== 'PostToolBatch') continue
    sightings.push(...sightingsOf(e, (id) => { const r = own.get(id); if (r) calls++; return r }))
  }
  return { sightings, calls }
}

const Q = 'mcp__treecontext__treecontext_query'
const answer = `{"fence":"closed","results":"${'a word of the answer '.repeat(200)}"}`
const text = (t: string): unknown => [{ type: 'text', text: t }]
/** One call as a model of the client's two events. */
const call = (given: unknown, o: { name?: string; input?: unknown; agent?: string; own?: unknown } = {}): Event[] => {
  const base = { tool_name: o.name ?? Q, tool_input: o.input ?? { query: 'x' }, tool_use_id: 'toolu_1' }
  return [
    ...(o.own === null ? [] : [{ hook_event_name: 'PostToolUse', ...base, tool_response: o.own ?? text(answer) }]),
    { hook_event_name: 'PostToolBatch', ...(o.agent ? { agent_id: o.agent } : {}), tool_calls: [{ ...base, tool_response: given }] },
  ]
}
const signs = (events: Event[]): string[] => judge(events).sightings.map((s) => `${s.sign} ${s.tool}`)

describe('D1896: what counts', () => {
  it('no treecontext call recorded without another tool\'s hook counts, the client\'s own set-aside answers among them', () => {
    let judged = 0
    let controls = 0
    const spoke: string[] = []
    for (const v of readdirSync(FIXTURES).filter((d) => /^\d/.test(d))) {
      for (const f of readdirSync(join(FIXTURES, v)).filter((n) => n.endsWith('.ndjson') && !n.startsWith('other-hook-'))) {
        let events: Event[]
        try { events = recordedSession(v, f) } catch { continue } // a file beside the recordings that is none
        const r = judge(events, true)
        judged += r.calls
        // The control: the same calls, the model given a word instead, all count.
        controls += judge(events.map((e) => e['hook_event_name'] !== 'PostToolBatch' ? e
          : { ...e, tool_calls: (e['tool_calls'] as Event[]).map((c) => ({ ...c, tool_response: 'x' })) }), true).sightings.filter((x) => x.sign === 'replaced').length
        spoke.push(...r.sightings.map((s) => `${v}/${f}: ${s.sign} ${s.tool}`))
      }
    }
    expect(spoke).toEqual([])
    expect(judged).toBeGreaterThanOrEqual(120)
    expect(controls).toBe(judged)
  })

  it('the real plugin\'s two answers and the three refusals count', () => {
    expect(judge(recordedSession('2.1.358', 'other-hook-replaces-answers.ndjson')).sightings.map((s) => [s.tool, s.answered, s.given])).toEqual([['query', 18838, 336], ['query', 18824, 336]])
    expect(judge(recordedSession('2.1.358', 'other-hook-refuses-calls.ndjson')).sightings.map((s) => `${s.sign} ${s.tool} ${s.server}`)).toEqual(['refused insert treecontext', 'refused status treecontext', 'refused query treecontext'])
  })

  it('an answer counts only where it is both short and without the answer\'s head', () => {
    expect(signs(call(text('see ctx_search s1')))).toEqual(['replaced query'])
    expect(signs(call(text(answer)))).toEqual([])
    // The head kept, the rest cut: the client's own way, and a hook's that is let pass.
    expect(signs(call(text(answer.slice(0, 200))))).toEqual([])
    expect(signs(call(text(answer.slice(0, 199))))).toEqual(['replaced query'])
    // Another text of over half the length.
    expect(signs(call(text('z'.repeat(Math.ceil(answer.length / 2)))))).toEqual([])
    // A blank text in the answer's place.
    expect(signs(call(''))).toEqual(['replaced query'])
    expect(signs(call(text('')))).toEqual(['replaced query'])
    // Nothing said of what the model was given.
    expect(signs(call(undefined))).toEqual([])
  })

  it('an input that holds a line "Output:" does not move where the answer begins', () => {
    const input = { content: `first\nOutput:\n${'the log of the run\n'.repeat(400)}` }
    const name = 'mcp__treecontext__treecontext_insert'
    expect(signs(call(text('{"id":"1"}'), { name, input, own: text('{"id":"1"}') }))).toEqual([])
    expect(signs(call(text('short'), { name, input }))).toEqual(['replaced insert'])
  })

  it('a shielded answer, a subagent\'s call, another server\'s tool and a tool install leaves asking are not judged', () => {
    expect(signs(call(text('short'), { own: text(JSON.stringify({ shielded: true, file: '/f', bytes: 9000, note: 'n'.repeat(400) })) }))).toEqual([])
    expect(signs(call(text('short'), { agent: 'a1' }))).toEqual([])
    expect(signs(call(text('short'), { name: 'mcp__github__search' }))).toEqual([])
    expect(signs(call(text('short'), { name: 'mcp__treecontext__treecontext_clear' }))).toEqual([])
    for (const t of APPROVED_TOOLS) expect(signs(call(text('short'), { name: `mcp__my_journal__${t}` }))).toHaveLength(1)
  })

  it('only the client\'s words for a hook\'s refusal count, and only for a call with no event of its own', () => {
    const refusal = `PreToolUse:${Q} hook error: [policy.sh]: off\n`
    expect(signs(call(refusal, { own: null }))).toEqual(['refused query'])
    expect(signs(call('Permission to use this tool has been denied.', { own: null }))).toEqual([])
    expect(signs(call(`the text says ${refusal}`, { own: null }))).toEqual([])
    expect(signs(call(text(refusal), { own: text(refusal) }))).toEqual([])
  })
})

describe('D1895, D1896: the record', () => {
  const NOW = 1_800_000_000
  const open = (): DatabaseSync => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    defers.push(() => db.close())
    return db
  }
  const cut: OtherHookSighting = { sign: 'replaced', tool: 'query', server: 'treecontext', answered: 9000, given: 90 }

  it('says nothing at one sighting and speaks at two, on one tool or on two', () => {
    const [one, two] = [open(), open()]
    noteOtherHook(one as never, cut, NOW)
    expect(readOtherHooks(one as never, NOW)).toEqual([])
    noteOtherHook(one as never, { ...cut, given: 80 }, NOW + 5)
    expect(readOtherHooks(one as never, NOW + 9)).toEqual([{ ...cut, given: 80, n: 2, first: NOW, last: NOW + 5 }])
    noteOtherHook(two as never, cut, NOW)
    noteOtherHook(two as never, { ...cut, tool: 'status' }, NOW + 1)
    expect(readOtherHooks(two as never, NOW + 9).map((s) => s.tool)).toEqual(['status', 'query'])
  })

  it('leaves 7 days after the last sighting, and one after that starts anew', () => {
    const db = open()
    noteOtherHook(db as never, cut, NOW)
    noteOtherHook(db as never, cut, NOW + 10)
    const end = NOW + 10 + SIGHTING_WINDOW_SECS
    expect(readOtherHooks(db as never, end - 1)).toHaveLength(1)
    expect(readOtherHooks(db as never, end)).toEqual([])
    noteOtherHook(db as never, cut, end + 1)
    expect(readOtherHooks(db as never, end + 2)).toEqual([])
    noteOtherHook(db as never, cut, end + 3)
    expect(readOtherHooks(db as never, end + 4)).toMatchObject([{ n: 2, first: end + 1, last: end + 3 }])
  })

  it('an event replayed after a later one moves the first moment back and keeps what the later one showed', () => {
    const db = open()
    noteOtherHook(db as never, { ...cut, given: 80 }, NOW)
    noteOtherHook(db as never, { ...cut, given: 70 }, NOW - 60)
    expect(readOtherHooks(db as never, NOW)).toMatchObject([{ n: 2, first: NOW - 60, last: NOW, given: 80 }])
  })

  it('the matchers the row gives pass over treecontext\'s tools and over no other', () => {
    for (const server of ['treecontext', 'my_journal']) {
      const { every, list } = matchersPast(server)
      const tried = [Q.replace('treecontext__', `${server}__`), 'Bash', 'mcp__github__search'].map((n) => [new RegExp(every).test(n), new RegExp(list).test(n)])
      expect(tried).toEqual([[false, false], [true, true], [true, true]])
      const row = otherHooksRow([{ ...cut, server, n: 2, first: NOW, last: NOW }])!
      expect(row.fix).toContain(`becomes ${every} and`)
      expect(row.fix).toContain(`becomes ${list})`)
    }
  })

  it('where the mark cannot be written the line is not said, and where it stands it is not said again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-u40-mark-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const held = process.env['CLAUDE_CODE_ENTRYPOINT']
    defers.push(() => { if (held === undefined) delete process.env['CLAUDE_CODE_ENTRYPOINT']; else process.env['CLAUDE_CODE_ENTRYPOINT'] = held })
    process.env['CLAUDE_CODE_ENTRYPOINT'] = 'a-later-value'
    const db = open()
    const mark = join(dir, '.treecontext', 'told')
    expect(takeOtherHooksLine(db as never, NOW, mark)).toBeNull()
    noteOtherHook(db as never, cut, NOW)
    noteOtherHook(db as never, cut, NOW)
    writeFileSync(join(dir, 'file'), '')
    expect(takeOtherHooksLine(db as never, NOW, join(dir, 'file', 'told'))).toBeNull()
    expect(takeOtherHooksLine(db as never, NOW, mark)).toContain('treecontext doctor')
    expect(readFileSync(mark, 'utf8')).toBe(`${new Date(NOW * 1000).toISOString()}\n`)
    expect(takeOtherHooksLine(db as never, NOW, mark)).toBeNull()
  })

  it('of two starts at once the one that leaves the mark second says nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-u40-race-'))
    defers.push(() => rmSync(dir, { recursive: true, force: true }))
    const db = open()
    noteOtherHook(db as never, cut, NOW)
    noteOtherHook(db as never, cut, NOW)
    const mark = join(dir, 'told')
    // The other start leaves its mark after this one found none and before it leaves its own.
    const raced = { prepare: (sql: string) => { writeFileSync(mark, 'the other start'); return db.prepare(sql) } }
    expect(takeOtherHooksLine(raced as never, NOW, mark)).toBeNull()
    expect(readFileSync(mark, 'utf8')).toBe('the other start')
  })
})

describe('D1895: Claude Code alone', () => {
  const world = async (): Promise<CaptureWorld> => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    mkdirSync(join(w.home!, '.treecontext'), { recursive: true })
    return w
  }
  const keptIn = (w: CaptureWorld): number => {
    const db = new DatabaseSync(w.dbPath!, { readOnly: true })
    try { return (db.prepare("SELECT count(*) AS n FROM store_config WHERE key LIKE 'other_hook:%'").get() as { n: number }).n } finally { db.close() }
  }

  it('a hook whose command names no client keeps nothing', async () => {
    const w = await world()
    const events = recordedSession('2.1.358', 'other-hook-replaces-answers.ndjson')
    for (const e of events.filter((x) => String(x['hook_event_name']).startsWith('PostTool'))) runHook(w, 'post-tool-use', { ...e, cwd: w.proj })
    expect(keptIn(w)).toBe(0)
    replayRecordedSession(w, events)
    expect(keptIn(w)).toBe(1)
  })

  it('a compaction\'s start does not say the line and leaves it to the next start', async () => {
    const w = await world()
    replayRecordedSession(w, recordedSession('2.1.358', 'other-hook-replaces-answers.ndjson'))
    const starts = (file: string, source: string): string => {
      const at = recordedSession('2.1.358', file).filter((e) => e['hook_event_name'] === 'SessionStart' && e['source'] === source)
      expect(at.length).toBeGreaterThan(0)
      return replayRecordedSession(w, at.slice(0, 1), { env: { CLAUDE_CODE_ENTRYPOINT: 'cli' } })[0]!.stdout.join('')
    }
    expect(starts('cd-into-worktree-then-compact.ndjson', 'compact')).not.toContain('said once on this machine')
    expect(starts('other-hook-replaces-answers.ndjson', 'startup')).toContain('said once on this machine')
  })

  const REPLACED = 'other-hook-replaces-answers.ndjson'
  const markOf = (w: CaptureWorld): string => join(w.home!, '.treecontext', 'other-hooks-told')
  /** What the developer sees at an open Claude Code session's start. */
  const claudeStart = (w: CaptureWorld, sessionId: string): string =>
    replayRecordedSession(w, recordedSession('2.1.358', REPLACED).filter((e) => e['hook_event_name'] === 'SessionStart'), { sessionId, env: { CLAUDE_CODE_ENTRYPOINT: 'cli' } })[0]!.stdout.join('')
  /** Another writer on the store: no other connection can write, readers read on. */
  const writeLocked = <T>(w: CaptureWorld, run: () => T): T => {
    const holder = new DatabaseSync(w.dbPath!)
    holder.exec('BEGIN IMMEDIATE')
    try { return run() } finally { holder.exec('ROLLBACK'); holder.close() }
  }

  it('a start that waits for a store another process writes does not say the line and leaves it to the next start', async () => {
    const w = await world()
    replayRecordedSession(w, recordedSession('2.1.358', REPLACED))
    const waiting = writeLocked(w, () => claudeStart(w, 'u40-waits'))
    expect(waiting).toContain('the start waits beside the store')
    expect(waiting).not.toContain('said once on this machine')
    expect(existsSync(markOf(w))).toBe(false)
    expect(claudeStart(w, 'u40-after')).toContain('said once on this machine')
  })

  it('a start of Codex CLI, or of a hook that names no client, does not say the line and leaves it to Claude Code\'s', async () => {
    const w = await world()
    replayRecordedSession(w, recordedSession('2.1.358', REPLACED))
    const codex = recordedSession('0.167.0', 'interactive.ndjson', 'codex').filter((e) => e['hook_event_name'] === 'SessionStart').slice(0, 1)
    const others = [
      replayRecordedSession(w, codex)[0]!.stdout.join(''),
      runHook(w, 'session-start', { ...recordedSession('2.1.358', REPLACED).find((e) => e['hook_event_name'] === 'SessionStart'), session_id: 'u40-no-client', cwd: w.proj }).stdout,
    ]
    for (const said of others) {
      expect(said).toContain('main lane') // the start did run
      expect(said).not.toContain('said once on this machine')
    }
    expect(existsSync(markOf(w))).toBe(false)
    expect(claudeStart(w, 'u40-claude')).toContain('said once on this machine')
  })

  it('a sighting waits about a second for a store another process writes, never the hook\'s whole budget', async () => {
    const w = await world()
    const events = recordedSession('2.1.358', REPLACED)
    const batches = events.filter((e) => e['hook_event_name'] === 'PostToolBatch')
    replayRecordedSession(w, events.filter((e) => e['hook_event_name'] === 'PostToolUse'))
    const took = (): number => batches.reduce((most, b) => {
      const [r] = replayRecordedSession(w, [b])
      return Math.max(most, r!.endedAt - r!.startedAt)
    }, 0)
    const locked = writeLocked(w, took)
    expect(keptIn(w)).toBe(0)
    const free = took()
    expect(keptIn(w)).toBe(1)
    // The hook's budget is 8 seconds; the same batches on a free store are the measure of this machine.
    expect(locked - free).toBeLessThan(4)
  })
})
