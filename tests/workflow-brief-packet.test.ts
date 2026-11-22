/**
 * The briefs in the session-start packet (unit 17, D505, D532, D539, D643):
 * any number of briefs and any length of name leave the packet inside its
 * budget, the chapter summary and the bookmark whole, the lines of briefs no
 * longer handed out with the lines that never give way, and the briefs in
 * effect last, giving way first to one line that says how many they are.
 * The hook is run as the client runs it, once per start source.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openCaptureSandbox, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { writeSessionBeacon } from '../src/session-beacon.js'
import { PACKET_BUDGET_CHARS } from '../src/checkpoints.js'
import { HOOK_CONTEXT_CAP } from '../src/first-moment.js'
import { SOURCE_BUDGETS } from '../src/hooks/shared.js'
import { BRIEF_NAME_CHARS, ASIDE_BRIEFS_PACKET_CHARS } from '../src/brief-policy.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

type Source = 'startup' | 'clear' | 'compact' | 'resume'
const SOURCES: Source[] = ['startup', 'clear', 'compact', 'resume']
const DAY = 86_400

interface Setup { live: number; aside: number; names?: number }

/** A store with a chapter summary and a bookmark in a session the next
 *  session continues, the briefs the case names, and the packet the hook
 *  puts in front of the next session at `source`. */
async function packetAt(source: Source, set: Setup): Promise<string> {
  const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
  openCaptureSandbox(w)
  mkdirSync(dirname(w.dbPath!), { recursive: true })
  const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(w.dbPath!)), ownsDatabase: true })
  defers.push(() => store.close())
  w.store = store
  const root = w.sessionId!
  const now = Date.now() / 1000
  await store.insert('plan: wire the login form; next: write its tests', { metadata: { next_session: true, _cc_session_id: root }, createdAt: now - 600 })
  await store.insert('at: CSRF test failing in login.test', { metadata: { kind: 'bookmark', _cc_session_id: root }, createdAt: now - 300 })
  await store.insert('a developer turn after them', { metadata: { _cc_session_id: root, role: 'user' }, createdAt: now - 100 })
  const name = (what: string, i: number): string => (set.names ? `${what}${i}-`.padEnd(set.names, 'x') : `${what}-${i}`)
  const total = set.live + set.aside
  for (let i = 0; i < total; i++) {
    const catchAll = i >= set.live
    const run = name('run', i)
    await store.openRun({ run, by: 'harness', at: now - (i + 1) * DAY })
    await store.writeBrief('review the login form', { run, key: name('key', i), role: catchAll ? 'earlier-build-placeholder' : name('role', i), by: 'harness', at: now - (i + 1) * DAY })
  }
  if (set.aside > 0) {
    const raw = new DatabaseSync(w.dbPath!)
    try { raw.prepare("UPDATE nodes SET metadata_json = json_set(metadata_json, '$.brief_for', 'workflow-subagent') WHERE json_extract(metadata_json, '$.brief_for') = 'earlier-build-placeholder'").run() } finally { raw.close() }
  }
  writeSessionBeacon(w.dbPath!, process.pid, root, w.proj!, { rewrite: true })
  w.sessionId = `cc-${randomBytes(6).toString('hex')}`
  const run = runHook(w, 'session-start', { hook_event_name: 'SessionStart', source, transcript_path: `${w.proj}/t.jsonl` })
  const out = JSON.parse(run.stdout) as { hookSpecificOutput?: { additionalContext?: string } }
  return out.hookSpecificOutput?.additionalContext ?? ''
}

const lineIndex = (lines: string[], re: RegExp): number => lines.findIndex((l) => re.test(l))

/** The self lines a fresh start opens with (D373, D908: checkpoints.ts
 *  selfLines), which stay outside the start's budget: where the session
 *  runs, its lane's own chapter and bookmark with their referrers, its
 *  brief, the other lanes. */
const SELF_LINE = /^(This session runs |The main lane's own |The worktree's own |  referenced by: |The main lane has no |The worktree "|Brief for this |No chapter summary|\d+ other lanes? holds? )/
const selfCount = (lines: string[]): number => { let n = 0; while (n < lines.length && SELF_LINE.test(lines[n]!)) n++; return n }
/** Each self line is bounded by its own clip: a chapter's first line at
 *  280 characters, a bookmark's at 200, a referrer's at 80, with their
 *  words and ids around them. */
const SELF_LINE_MAX = 480
/** What of a packet the start's budget holds: everything after the self
 *  lines, each of which is checked to be bounded on its own. */
function budgetedPart(packet: string): string {
  const lines = packet.split('\n')
  const n = selfCount(lines)
  for (const l of lines.slice(0, n)) expect(l.length, l).toBeLessThanOrEqual(SELF_LINE_MAX)
  return lines.slice(n).join('\n')
}
const liveLines = (lines: string[]): string[] => lines.filter((l) => l.startsWith('Brief in effect:'))
const asideLines = (lines: string[]): string[] => lines.filter((l) => l.startsWith('Brief no longer handed out:'))

describe.each(SOURCES)('the packet at a %s with briefs in effect', (source) => {
  const budget = source === 'clear' ? PACKET_BUDGET_CHARS : SOURCE_BUDGETS[source]

  it.each([40, 70])('gives %i briefs as one line that says how many, inside the packet\'s budget', async (live) => {
    const packet = await packetAt(source, { live, aside: 0 })
    const lines = packet.split('\n')
    expect(budgetedPart(packet).length).toBeLessThanOrEqual(budget)
    expect(liveLines(lines)).toEqual([])
    expect(lines.filter((l) => l.startsWith('Briefs in effect:'))).toEqual([`Briefs in effect: ${live}, the oldest written ${live} days ago; the status lists them.`])
    // The one line closes the packet.
    expect(lines.at(-1)).toMatch(/^Briefs in effect: /)
    if (source === 'clear') {
      expect(packet).toMatch(/^Chapter summary, [^\n]*plan: wire the login form; next: write its tests\n/)
      expect(packet).toContain('Bookmark, ')
      expect(packet).toContain('at: CSRF test failing in login.test')
    }
  }, 120_000)

  it('cuts one brief whose run, key and role are 2,000 characters each, and the packet stays inside its budget', async () => {
    const packet = await packetAt(source, { live: 1, aside: 0, names: 2000 })
    const lines = packet.split('\n')
    expect(budgetedPart(packet).length).toBeLessThanOrEqual(budget)
    const line = (liveLines(lines)[0] ?? lines.filter((l) => l.startsWith('Briefs in effect:'))[0])!
    expect(line, packet.slice(0, 600)).toBeDefined()
    expect(packet).not.toContain('x'.repeat(BRIEF_NAME_CHARS + 1))
    if (liveLines(lines).length > 0) expect(line).toContain(`${'x'.repeat(BRIEF_NAME_CHARS - 4)}`.slice(0, 10))
    if (source === 'clear') {
      expect(packet).toContain('Chapter summary, ')
      expect(packet).toContain('Bookmark, ')
    }
  }, 120_000)

  it('cuts the names of a brief whose line would fit if they were not cut, at the stated length with the mark for cut text', async () => {
    const packet = await packetAt(source, { live: 1, aside: 0, names: 200 })
    const lines = packet.split('\n')
    expect(budgetedPart(packet).length).toBeLessThanOrEqual(budget)
    if (source === 'resume') return // 500 characters of room: the one line stands in
    expect(liveLines(lines)).toHaveLength(1)
    expect(packet).not.toContain('x'.repeat(BRIEF_NAME_CHARS))
    expect(packet).toContain(`role "role0-${'x'.repeat(BRIEF_NAME_CHARS - 'role0-'.length - 1)}…"`)
  }, 120_000)

  it('puts the lines of briefs no longer handed out before the briefs in effect, and counts the ones past their room', async () => {
    const packet = await packetAt(source, { live: 40, aside: 40, names: 300 })
    const lines = packet.split('\n')
    expect(packet.length).toBeLessThanOrEqual(HOOK_CONTEXT_CAP)
    const aside = asideLines(lines)
    expect(aside.length).toBeGreaterThan(0)
    expect(aside.length).toBeLessThan(40)
    expect(aside.join('\n').length).toBeLessThanOrEqual(ASIDE_BRIEFS_PACKET_CHARS + 600)
    const more = lineIndex(lines, /^…and \d+ more briefs? no longer handed out; the status lists them\.$/)
    expect(more).toBeGreaterThan(-1)
    expect(Number(/^…and (\d+) /.exec(lines[more]!)![1]) + aside.length).toBe(40)
    const last = lines.map((l, i) => (l.startsWith('Brief no longer handed out:') ? i : -1)).reduce((a, b) => Math.max(a, b), -1)
    expect(more).toBeGreaterThan(last)
    const one = lineIndex(lines, /^Briefs in effect: 40, /)
    expect(one).toBeGreaterThan(more)
    if (source === 'clear') {
      const bookmark = lineIndex(lines, /^Bookmark, /)
      expect(lineIndex(lines, /^Chapter summary, /)).toBe(0)
      expect(lineIndex(lines, /^Brief no longer handed out:/)).toBeGreaterThan(bookmark)
      // before the rest of the packet (the turns since the bookmark)
      expect(lineIndex(lines, /^(Since|No developer turn)/)).toBeGreaterThan(more)
    }
  }, 120_000)
})

describe('the packet at a clear, briefs in effect that fit', () => {
  it('lists each in full after the rest of the packet, and none past the budget', async () => {
    const packet = await packetAt('clear', { live: 2, aside: 1 })
    const lines = packet.split('\n')
    expect(liveLines(lines)).toHaveLength(2)
    expect(asideLines(lines)).toHaveLength(1)
    expect(lineIndex(lines, /^Brief no longer handed out:/)).toBeLessThan(lineIndex(lines, /^(Since|No developer turn)/))
    expect(lineIndex(lines, /^Brief in effect:/)).toBeGreaterThan(lineIndex(lines, /^To leave a chapter summary/))
    expect(packet.length).toBeLessThanOrEqual(PACKET_BUDGET_CHARS + 600)
  }, 120_000)
})

describe('the packet at a resume: the briefs\' room is the budget\'s, the self lines outside it (D373)', () => {
  it('a lane handed its chapter and a newer bookmark still lists two short briefs in full, the budgeted part inside the budget', async () => {
    const packet = await packetAt('resume', { live: 2, aside: 0 })
    const lines = packet.split('\n')
    // The self lines carry the chapter and the newer bookmark (D908).
    expect(lines.slice(0, selfCount(lines)).filter((l) => l.startsWith("The main lane's own "))).toHaveLength(2)
    expect(liveLines(lines)).toHaveLength(2)
    expect(lines.filter((l) => l.startsWith('Briefs in effect:'))).toEqual([])
    expect(budgetedPart(packet).length).toBeLessThanOrEqual(SOURCE_BUDGETS.resume)
  }, 120_000)
})
