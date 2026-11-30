/**
 * The call-record hook (D1240, hooks/call-record.ts): one file per
 * treecontext call naming the agent that makes it, written where the server
 * reads it, and never a permission decision.
 *
 * The payloads are recorded ones (r-search.ndjson, Claude Code 2.1.332): a
 * workflow subagent's search (line 38), the main agent's search in the
 * worktree session (line 138) and the first Bash call's PreToolUse. A field is changed
 * only where the test is about that field's absence or shape, and says so.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spawnCli } from '../helpers/cli-spawn.js'
import { recordedSession } from '../journal/standins.js'
import {
  CALL_RECORDS_DIR, CALL_RECORD_TTL_S, callRecordOf, callRecordPlaces, settingsWireCallRecord, sweepCallRecords,
  takeCallRecord, unconsumedRecordsOf, writeCallRecord,
} from '../../src/hooks/call-record.js'
import { hookScriptContent } from '../../src/server/installer.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-call-record-')); dirs.push(d); return d }

const EVENTS = recordedSession('2.1.332', 'r-search.ndjson')
const SUBAGENT_SEARCH = EVENTS[38]!
const MAIN_SEARCH = EVENTS[138]!
const BASH = EVENTS.find((e) => e['hook_event_name'] === 'PreToolUse' && e['tool_name'] === 'Bash')!

/** The hook by its CLI dispatch, in a sandbox home whose bindings file is
 *  its own; the store the event's directory resolves to, and what the
 *  process said. */
function fire(payload: unknown, raw?: string): { status: number | null; stdout: string; home: string; recordsDir: string } {
  const root = scratch()
  const home = join(root, 'home')
  const proj = join(root, 'work')
  mkdirSync(home, { recursive: true })
  mkdirSync(proj, { recursive: true })
  const input = raw ?? JSON.stringify({ ...(payload as Record<string, unknown>), cwd: proj })
  const r = spawnCli(['hook', 'call-record'], { home, cwd: proj, input, env: { TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') } })
  const found = spawnSyncFind(home)
  return { status: r.status, stdout: r.stdout, home, recordsDir: found }
}
function spawnSyncFind(home: string): string {
  const walk = (d: string): string | null => {
    let names: string[] = []
    try { names = readdirSync(d) } catch { return null }
    for (const n of names) {
      const p = join(d, n)
      if (n === CALL_RECORDS_DIR) return p
      const deeper = walk(p)
      if (deeper) return deeper
    }
    return null
  }
  return walk(home) ?? ''
}

describe('the call-record hook, by its CLI dispatch', () => {
  it('writes one record named by the call id, saying which agent called, and answers {} with exit 0', () => {
    const r = fire(SUBAGENT_SEARCH)
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe('{}')
    const names = readdirSync(r.recordsDir)
    expect(names).toEqual([`${String(SUBAGENT_SEARCH['tool_use_id'])}.json`])
    const rec = JSON.parse(readFileSync(join(r.recordsDir, names[0]!), 'utf8'))
    expect(rec).toMatchObject({
      session_id: SUBAGENT_SEARCH['session_id'], agent_id: SUBAGENT_SEARCH['agent_id'], agent_type: 'workflow-subagent',
      tool_name: 'mcp__treecontext__treecontext_query', tool_use_id: SUBAGENT_SEARCH['tool_use_id'],
    })
    // Nothing of the call's input is kept.
    expect(JSON.stringify(rec)).not.toContain('CSRF')
    // The store it sits beside is the one the event's directory resolves to.
    expect(dirname(r.recordsDir)).toMatch(/\.treecontext[\\/]stores[\\/]/)
  })

  it('the main agent\'s record names no agent', () => {
    const r = fire(MAIN_SEARCH)
    const rec = JSON.parse(readFileSync(join(r.recordsDir, `${String(MAIN_SEARCH['tool_use_id'])}.json`), 'utf8'))
    expect(rec).toMatchObject({ agent_id: null, agent_type: null })
  })

  it('writes nothing for a tool that is not treecontext\'s, an id of the wrong shape, or no session, and still answers {} with exit 0', () => {
    expect(BASH).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: expect.any(String) })
    for (const p of [
      BASH,
      { ...SUBAGENT_SEARCH, tool_use_id: '../../escape' }, // the shape check: changed on purpose
      { ...SUBAGENT_SEARCH, session_id: '' }, // a missing session: changed on purpose
    ]) {
      const r = fire(p)
      expect(r.status).toBe(0)
      expect(r.stdout.trim()).toBe('{}')
      expect(r.recordsDir === '' || readdirSync(r.recordsDir).length === 0, JSON.stringify(p).slice(0, 80)).toBe(true)
    }
  })

  // D1350 (the review of D1240, its sign S2): an agent that changed
  // directory into another repository calls the server of the session's own
  // store. The payload's cwd is changed on purpose to that other directory;
  // CLAUDE_PROJECT_DIR is what the client sets for every hook it runs.
  it('an agent in another repository\'s directory: the record is also written beside the session\'s project store', () => {
    const root = scratch()
    const home = join(root, 'home')
    const proj = join(root, 'work')
    const other = join(root, 'elsewhere')
    for (const d of [home, proj, other]) mkdirSync(d, { recursive: true })
    const env = { TREECONTEXT_BINDINGS_FILE: join(home, '.treecontext', 'bindings.json') }
    const run = (cwd: string, extra: Record<string, string> = {}): void => {
      const r = spawnCli(['hook', 'call-record'], { home, cwd, input: JSON.stringify({ ...SUBAGENT_SEARCH, cwd }), env: { ...env, ...extra } })
      expect(r.status).toBe(0)
      expect(r.stdout.trim()).toBe('{}')
    }
    const placesUnder = (): string[] => {
      const out: string[] = []
      const walk = (d: string): void => {
        let names: string[] = []
        try { names = readdirSync(d) } catch { return }
        for (const n of names) { const p = join(d, n); if (n === CALL_RECORDS_DIR) out.push(p); else walk(p) }
      }
      walk(home)
      return out.sort()
    }
    const name = `${String(SUBAGENT_SEARCH['tool_use_id'])}.json`
    // Where each directory's store keeps its records: one fire in each, then cleared.
    run(proj)
    const projPlace = placesUnder()[0]!
    rmSync(projPlace, { recursive: true, force: true })
    run(other)
    const otherPlace = placesUnder()[0]!
    rmSync(otherPlace, { recursive: true, force: true })
    expect(otherPlace).not.toBe(projPlace)
    // Without the project directory, the record lands beside the other store only.
    run(other)
    expect(placesUnder()).toEqual([otherPlace])
    rmSync(otherPlace, { recursive: true, force: true })
    // With it, beside the project's store too, where the session's server reads it.
    run(other, { CLAUDE_PROJECT_DIR: proj })
    expect(placesUnder()).toEqual([otherPlace, projPlace].sort())
    expect(readdirSync(projPlace)).toEqual([name])
    expect(readdirSync(otherPlace)).toEqual([name])
    rmSync(projPlace, { recursive: true, force: true }); rmSync(otherPlace, { recursive: true, force: true })
    // The project's own directory: one record, beside its store alone.
    run(proj, { CLAUDE_PROJECT_DIR: proj })
    expect(placesUnder()).toEqual([projPlace])
  })

  it('answers {} with exit 0 on input that is not JSON', () => {
    const r = fire(null, 'not json at all {')
    expect(r.status).toBe(0)
    expect(r.stdout.trim()).toBe('{}')
  })
})

describe('the record itself', () => {
  it('a type with no agent id is the main agent (a session started with --agent)', () => {
    // agent_id taken out on purpose: the main thread of `claude --agent` sends a type alone.
    const { agent_id: _, ...typed } = SUBAGENT_SEARCH
    expect(callRecordOf(typed, 1)).toMatchObject({ agentId: null, agentType: 'workflow-subagent' })
    expect(callRecordOf(SUBAGENT_SEARCH, 1)).toMatchObject({ agentId: SUBAGENT_SEARCH['agent_id'] })
  })

  it('accepts any server key, and nothing that is not a treecontext tool', () => {
    expect(callRecordOf({ ...SUBAGENT_SEARCH, tool_name: 'mcp__tc-work__treecontext_query' }, 1)).not.toBeNull()
    expect(callRecordOf({ ...SUBAGENT_SEARCH, tool_name: 'mcp__other__query' }, 1)).toBeNull()
    expect(callRecordOf({ ...SUBAGENT_SEARCH, hook_event_name: 'PostToolUse' }, 1)).toBeNull()
  })

  it('is written whole under its final name, read once and deleted', () => {
    const db = join(scratch(), 'store', 'treecontext.db')
    const rec = callRecordOf(SUBAGENT_SEARCH, 100)!
    expect(writeCallRecord(db, rec)).toBe(true)
    const dir = callRecordPlaces(db)[0]!
    expect(readdirSync(dir)).toEqual([`${rec.callId}.json`]) // no temp name left
    expect(takeCallRecord(db, rec.callId)).toEqual(rec)
    expect(existsSync(join(dir, `${rec.callId}.json`))).toBe(false)
    expect(takeCallRecord(db, rec.callId)).toBeNull()
  })

  it('goes to the temp place when the store\'s directory takes no file, and to nothing when neither does', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const base = scratch()
    const db = join(base, 'store', 'treecontext.db')
    mkdirSync(join(base, 'store'))
    chmodSync(join(base, 'store'), 0o500)
    try {
      const rec = callRecordOf(SUBAGENT_SEARCH, 100)!
      expect(writeCallRecord(db, rec)).toBe(true)
      const temp = callRecordPlaces(db)[1]!
      dirs.push(temp)
      expect(readdirSync(temp)).toEqual([`${rec.callId}.json`])
      expect(takeCallRecord(db, rec.callId)).toEqual(rec)
      // The temp place taken by someone else's link: refused.
      rmSync(temp, { recursive: true, force: true })
      writeFileSync(temp, 'not a directory')
      expect(writeCallRecord(db, rec)).toBe(false)
      rmSync(temp, { force: true })
    } finally { chmodSync(join(base, 'store'), 0o700) }
  })

  it('the records of a session and tool no call consumed, written within the window', () => {
    const db = join(scratch(), 'store', 'treecontext.db')
    const rec = callRecordOf(SUBAGENT_SEARCH, 1000)!
    writeCallRecord(db, rec)
    expect(unconsumedRecordsOf(db, rec.sessionId, 'treecontext_query', 1005, 10).map((r) => r.callId)).toEqual([rec.callId])
    expect(unconsumedRecordsOf(db, rec.sessionId, 'treecontext_query', 1020, 10)).toEqual([])
    expect(unconsumedRecordsOf(db, rec.sessionId, 'treecontext_insert', 1005, 10)).toEqual([])
    expect(unconsumedRecordsOf(db, 'another-session', 'treecontext_query', 1005, 10)).toEqual([])
  })

  it('the sweep takes a record past its day and a temp file past its ten minutes, and nothing fresh', () => {
    const db = join(scratch(), 'store', 'treecontext.db')
    const old = callRecordOf(SUBAGENT_SEARCH, 1)!
    const fresh = callRecordOf(MAIN_SEARCH, 1)!
    writeCallRecord(db, old)
    writeCallRecord(db, fresh)
    const dir = callRecordPlaces(db)[0]!
    const tmp = join(dir, '.x.1.ab.tmp')
    writeFileSync(tmp, '{')
    const now = Date.now()
    const ago = (s: number): Date => new Date(now - s * 1000)
    utimesSync(join(dir, `${old.callId}.json`), ago(CALL_RECORD_TTL_S + 60), ago(CALL_RECORD_TTL_S + 60))
    utimesSync(tmp, ago(11 * 60), ago(11 * 60))
    expect(sweepCallRecords(db, now)).toBe(2)
    expect(readdirSync(dir)).toEqual([`${fresh.callId}.json`])
  })
})

describe('the settings the sign S2 reads, and the script install writes', () => {
  it('reads whether a PreToolUse entry runs the call-record script', () => {
    const d = scratch()
    const f = join(d, 'settings.json')
    writeFileSync(f, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'mcp__.*__treecontext_.*', hooks: [{ type: 'command', command: 'exec "/h/.claude/hooks/tc-call-record" --client claude-code' }] }] } }))
    expect(settingsWireCallRecord(f)).toBe(true)
    writeFileSync(f, JSON.stringify({ hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'tc-post-tool-use' }] }] } }))
    expect(settingsWireCallRecord(f)).toBe(false)
    expect(settingsWireCallRecord(join(d, 'absent.json'))).toBe(false)
  })

  it('the script answers {} and exits 0 whatever node does, and never execs into it', () => {
    if (process.platform === 'win32') return
    const body = hookScriptContent('call-record')
    expect(body).toContain('hook call-record "$@" >/dev/null 2>&1')
    expect(body).toMatch(/printf '\{\}\\n'\nexit 0\n$/)
    expect(body).not.toMatch(/\bexec "\$TC_NODE"/)
  })
})
