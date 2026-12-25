/**
 * Unit u26 of beta.6 batch 8 (D1835, the owner's ruling of 2026-12-02;
 * D1836, D1837): reading a subagent's lane gives its report once. On the
 * writer-trail read (`treecontext_export` with `writer`) the row of the
 * call a subagent handed its report back through is its display preview,
 * with its full length, how to fetch it and the summary that holds the
 * report, where the lane's summary holds the same report. Every other row,
 * and the same row read by its id, is whole. Nothing stored changes.
 *
 * What is recorded and what is not:
 *  - every hand-back, stop and call below is a recorded event of Claude
 *    Code replayed through the commands install wires
 *    (replayRecordedSession), read back through this build's server;
 *  - one recorded hand-back is long enough for its call's row to keep a
 *    whole copy past its preview (stop-turn-relaunch, 2.1.332: 531
 *    characters): it is replayed as recorded, nothing replaced;
 *  - every other case is DERIVED, because no recording holds it at a size
 *    that keeps a whole copy: the recording with the subagent's own words
 *    replaced by a longer text (standins.ts recordedSessionWithText; no
 *    key, id, event or field is added, dropped or renamed);
 *  - two events are hand-written models, said where they are used: another
 *    subagent whose closing words are the same report, and a test run with
 *    a long output in the lane (capture-harness.ts bashPayload).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { openCaptureWorld, drainStaging, runHook, bashPayload, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, recordedSessionWithText } from './journal/standins.js'
import { fire } from './journal/steps/journal-workflow-continuity-ends.steps.js'
import { openSentback, SAID, type SentbackWorld } from './journal/steps/journal-legs-u11-sentback.steps.js'
import { mcpOver } from './journal/world.js'
import {
  reportOf, sqlOf, trailOf as readTrail, byId, toolOf, handBacks, summariesIn, previewOwed, othersWhole, PREVIEW_MARK,
  type TrailClient, type Trail,
} from './journal/steps/journal-workflow-reading-u26.steps.js'
import { REPLY_INPUT_OF, handBackRowOf, rowHandedBack, handBackPreview, reportsGivenOnce, type TrailRow } from '../src/trail-preview.js'
import { REPLY_TOOLS } from '../src/subagent-endings.js'
import { REPLY_TOOL_NAMES } from '../src/door-tools.js'
import { composeToolEntry } from '../src/hooks/tool-entry.js'
import { demotionTextFor } from '../src/persistence/index-text.js'
import { FULL_TAIL_SEPARATOR } from '../src/persistence/capture-constants.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

const REPORT = reportOf(16000)
const sql = sqlOf
type Client = TrailClient
const trailOf = async (client: Client, writer: string, cap?: number): Promise<Trail> => (await readTrail(client, writer, cap)).trail
const count = (hay: string, needle: string): number => hay.split(needle).length - 1

// ── the pure rule ───────────────────────────────────────────────────────

const HANDBACK_OUT = { success: true, message: 'Report delivered to your caller.' }
const rowOf = (tool: string, input: unknown, output: unknown): { content: string; previewLen: number } => {
  const e = composeToolEntry(tool, input, output)
  expect(e.previewLen, 'the composed row keeps a whole copy past its preview').not.toBeNull()
  return { content: e.content, previewLen: e.previewLen! }
}

/** Every recorded call of a reply tool that succeeded, of every recording. */
function recordedReplyCalls(): Array<{ file: string; tool: string; input: unknown; output: unknown }> {
  const root = fileURLToPath(new URL('./fixtures/claude-code-hooks', import.meta.url))
  const out: Array<{ file: string; tool: string; input: unknown; output: unknown }> = []
  for (const version of readdirSync(root)) {
    if (!statSync(join(root, version)).isDirectory()) continue
    for (const file of readdirSync(join(root, version))) {
      if (!file.endsWith('.ndjson')) continue
      for (const line of readFileSync(join(root, version, file), 'utf8').split('\n')) {
        if (line.trim() === '') continue
        const e = JSON.parse(line) as Record<string, unknown>
        if (e['hook_event_name'] === 'PostToolUse' && typeof e['tool_name'] === 'string' && REPLY_TOOL_NAMES.includes(e['tool_name'])) {
          out.push({ file: `${version}/${file}`, tool: e['tool_name'], input: e['tool_input'], output: e['tool_response'] })
        }
      }
    }
  }
  return out
}

describe('a reply\'s text back as its call\'s input (REPLY_INPUT_OF, the inverse of REPLY_TOOLS)', () => {
  it('has one entry per reply tool, and no other', () => {
    expect(Object.keys(REPLY_INPUT_OF).sort()).toEqual([...REPLY_TOOL_NAMES].sort())
    expect(Object.keys(REPLY_TOOLS).sort()).toEqual([...REPLY_TOOL_NAMES].sort())
  })

  it('census of the recordings: every recorded reply call carries its report and nothing beside it, so the inverse gives back the recorded input', () => {
    const calls = recordedReplyCalls()
    // 86 on 2026-12-24 (82 hand-backs, 4 structured replies); a recording
    // added later only raises it.
    expect(calls.length).toBeGreaterThanOrEqual(86)
    expect(new Set(calls.map((c) => c.tool))).toEqual(new Set(REPLY_TOOL_NAMES))
    let withWholeCopy = 0
    for (const c of calls) {
      const text = REPLY_TOOLS[c.tool]!(c.input)
      expect(text, `${c.file}: the recorded ${c.tool} call carries a reply`).not.toBeNull()
      expect(REPLY_INPUT_OF[c.tool]!(text!), `${c.file}: ${c.tool}`).toEqual(c.input)
      // The row the capture composes for the recorded call, where it keeps
      // a whole copy, is the row of a call that handed back that text.
      const e = composeToolEntry(c.tool, c.input, c.output)
      if (e.previewLen === null) continue
      withWholeCopy++
      expect(rowHandedBack(c.tool, e.content, e.previewLen, text!), `${c.file}: ${c.tool}`).toBe(true)
      expect(rowHandedBack(c.tool, e.content, e.previewLen, `${text!} and more`), `${c.file}: ${c.tool}, another text`).toBe(false)
    }
    expect(withWholeCopy, 'recorded reply calls long enough to keep a whole copy').toBeGreaterThanOrEqual(1)
  })

  it('reads a text no call of the tool handed back as none', () => {
    expect(REPLY_INPUT_OF['SubagentHandback']!('')).toBeNull()
    expect(REPLY_INPUT_OF['SubagentHandback']!('  \n ')).toBeNull()
    expect(REPLY_INPUT_OF['StructuredOutput']!('no issues found')).toBeNull()
    expect(REPLY_INPUT_OF['StructuredOutput']!('["a"]')).toBeNull()
    expect(REPLY_INPUT_OF['StructuredOutput']!('"a"')).toBeNull()
    expect(REPLY_INPUT_OF['StructuredOutput']!('null')).toBeNull()
  })
})

describe('whether a hand-back call\'s row holds the report a summary holds (rowHandedBack, D1836)', () => {
  it('a hand-back: the summary\'s text exactly, line endings as the capture writes them, and no other text', () => {
    const r = rowOf('SubagentHandback', { message: REPORT }, HANDBACK_OUT)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT)).toBe(true)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, `${REPORT}!`)).toBe(false)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT.slice(0, -1))).toBe(false)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT.slice(1))).toBe(false)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, '')).toBe(false)
    // A report with Windows line endings: the row holds them as "\n"
    // (D270), the summary as they came.
    const crlf = REPORT.replace(/\n/g, '\r\n')
    const w = rowOf('SubagentHandback', { message: crlf }, HANDBACK_OUT)
    expect(rowHandedBack('SubagentHandback', w.content, w.previewLen, crlf)).toBe(true)
  })

  it('a hand-back whose call failed carries the same report and reads the same', () => {
    const r = rowOf('SubagentHandback', { message: REPORT }, 'Error: the caller is gone')
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT)).toBe(true)
    const none = rowOf('SubagentHandback', { message: REPORT }, undefined)
    expect(rowHandedBack('SubagentHandback', none.content, none.previewLen, REPORT)).toBe(true)
  })

  it('a summary that is only the report\'s opening, up to a line "Output:" inside it, is not the same report', () => {
    // The whole copy opens with the summary's text as an input and goes on
    // with "Output:", so only composing the row again tells them apart.
    for (const opening of [reportOf(900, 'opening'), reportOf(200, 'opening')]) {
      const r = rowOf('SubagentHandback', { message: `${opening}\nOutput:\n${reportOf(900, 'rest')}` }, HANDBACK_OUT)
      expect(r.content.slice(r.previewLen).startsWith(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${opening}\nOutput:\n`)).toBe(true)
      expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, opening)).toBe(false)
    }
  })

  it('a call whose input carried a field beside the report stays whole', () => {
    const r = rowOf('SubagentHandback', { message: REPORT, status: 'final' }, HANDBACK_OUT)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT)).toBe(false)
  })

  it('a report with an emoji where the preview is cut: the row holds half of it as SQLite stores it, and is still that report\'s', () => {
    const db = new DatabaseSync(':memory:')
    defers.push(() => { db.close() })
    const stored = (text: string): string => String((db.prepare('SELECT ? AS t').get(text) as { t: string }).t)
    // The input's preview is its first 500 units: the field's name and a
    // line break, then the report up to the emoji's first half.
    for (const [tool, field] of [['SubagentHandback', 'message'], ['StructuredOutput', 'verdict']] as const) {
      const at = 499 - `${field}:\n`.length
      const report = `${REPORT.slice(0, at)}\u{1F600}${REPORT.slice(at)}`
      const r = rowOf(tool, { [field]: report }, HANDBACK_OUT)
      const content = stored(r.content)
      expect(content, `${tool}: the cut fell inside the emoji`).not.toBe(r.content)
      expect(content.slice(0, r.previewLen)).toContain('\uFFFD')
      const summary = stored(tool === 'SubagentHandback' ? report : JSON.stringify({ [field]: report }))
      expect(rowHandedBack(tool, content, r.previewLen, summary), tool).toBe(true)
    }
  })

  it('a summary that differs from the report in white space alone is not the same report', () => {
    const r = rowOf('SubagentHandback', { message: REPORT }, HANDBACK_OUT)
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, REPORT.replace(' ', '  '))).toBe(false)
  })

  it('a structured reply: the summary is the reply as JSON, the row its fields as text', () => {
    const reply = { verdict: REPORT, score: 3, notes: ['one', 'two'], nested: { ok: true, why: 'line one\nline two' } }
    const r = rowOf('StructuredOutput', reply, 'Structured output provided successfully')
    expect(rowHandedBack('StructuredOutput', r.content, r.previewLen, JSON.stringify(reply))).toBe(true)
    expect(rowHandedBack('StructuredOutput', r.content, r.previewLen, JSON.stringify({ ...reply, score: 4 }))).toBe(false)
    expect(rowHandedBack('StructuredOutput', r.content, r.previewLen, REPORT)).toBe(false)
    // The other tool's reading of the same text is not this row's.
    expect(rowHandedBack('SubagentHandback', r.content, r.previewLen, JSON.stringify(reply))).toBe(false)
    expect(rowHandedBack('Bash', r.content, r.previewLen, JSON.stringify(reply))).toBe(false)
  })

  it('a row an earlier build composed another way stays whole', () => {
    // Before D270 an input was written as its JSON encoding.
    const preview = `Tool: SubagentHandback\nInput: ${JSON.stringify({ message: REPORT }).slice(0, 500)}...\nOutput: {"success":true}`
    const content = `${preview}\n${FULL_TAIL_SEPARATOR}\nInput: ${JSON.stringify({ message: REPORT })}\nOutput: {"success":true}`
    expect(rowHandedBack('SubagentHandback', content, preview.length, REPORT)).toBe(false)
  })
})

describe('which rows of a lane are a hand-back call\'s (handBackRowOf)', () => {
  const meta = { source: 'auto-capture', tool_name: 'SubagentHandback', _writer: 'builder', _writer_agent_id: 'a1', session_id: 's1' }
  const of = (sourceLabel: string, metadata: Record<string, unknown> | null): ReturnType<typeof handBackRowOf> => handBackRowOf({ nodeId: 'n1', content: 'x', sourceLabel, metadata })
  it('a captured row of a reply tool, in a subagent\'s lane', () => {
    expect(of('auto-capture', meta)).toEqual({ tool: 'SubagentHandback', agentId: 'a1' })
    expect(of('auto-capture', { ...meta, tool_name: 'StructuredOutput' })).toEqual({ tool: 'StructuredOutput', agentId: 'a1' })
  })
  it('never a row of another tool: a test run, a file read, a search', () => {
    for (const tool of ['Bash', 'Read', 'mcp__treecontext__treecontext_query', 'Agent', 'Workflow']) {
      expect(of('auto-capture', { ...meta, tool_name: tool }), tool).toBeNull()
    }
    expect(of('auto-capture', { ...meta, tool_name: undefined })).toBeNull()
  })
  it('never a note an agent wrote through the tools, an imported row, a merge\'s copy or a row naming no subagent', () => {
    expect(of('auto-capture', { ...meta, _door: 'tools' })).toBeNull()
    expect(of('agent-authored', { ...meta, source: 'agent-authored' })).toBeNull()
    expect(of('auto-capture', { ...meta, session_id: 'handoff:s1' })).toBeNull()
    expect(of('auto-capture', { ...meta, _merge_label: 'other' })).toBeNull()
    expect(of('auto-capture', { ...meta, _writer_agent_id: undefined })).toBeNull()
    expect(of('auto-capture', { ...meta, _writer_agent_id: '' })).toBeNull()
    expect(of('auto-capture', null)).toBeNull()
  })
})

describe('the rows of one read, each report given once (reportsGivenOnce, D1836)', () => {
  const call = rowOf('SubagentHandback', { message: REPORT }, HANDBACK_OUT)
  const row = (nodeId: string, content: string, metadata: Record<string, unknown>): TrailRow => ({ nodeId, content, sourceLabel: 'auto-capture', metadata: { source: 'auto-capture', _writer_agent_id: 'a1', ...metadata } })
  const handBack = (id: string, agent = 'a1'): TrailRow => row(id, call.content, { tool_name: 'SubagentHandback', _writer_agent_id: agent })
  const summary = (id: string, text = REPORT, agent = 'a1'): TrailRow => row(id, text, { kind: 'subagent-summary', _writer_agent_id: agent })
  const read = (rows: TrailRow[]): TrailRow[] => reportsGivenOnce(rows, (r) => (r.metadata?.['tool_name'] === 'SubagentHandback' ? call.previewLen : null))
  const previewed = (rows: TrailRow[]): unknown[] => read(rows).filter((r, i) => r.content !== rows[i]!.content).map((r) => r.nodeId)

  it('the summary before the call, after it, or among other rows: the call is a preview naming it, and no other row changes', () => {
    for (const rows of [[handBack('c'), summary('s')], [summary('s'), handBack('c')], [row('x', 'other', {}), summary('s'), row('y', REPORT, {}), handBack('c')]]) {
      const shown = read(rows)
      expect(previewed(rows)).toEqual(['c'])
      expect(shown.find((r) => r.nodeId === 'c')!.content).toBe(handBackPreview(call.content, call.previewLen, { nodeId: 'c', summaryId: 's', reportLength: REPORT.length }))
      expect(shown.map((r) => r.nodeId)).toEqual(rows.map((r) => r.nodeId))
    }
  })
  it('no summary among the rows, one of other words, one of another subagent, or a row of the same words that is no summary: whole', () => {
    expect(previewed([handBack('c')])).toEqual([])
    expect(previewed([handBack('c'), summary('s', 'done')])).toEqual([])
    expect(previewed([handBack('c'), summary('s', REPORT, 'a2')])).toEqual([])
    expect(previewed([handBack('c'), row('h', REPORT, {})])).toEqual([])
  })
  it('two lives, each with its summary: each call is held against both, and the newest that holds its words is named', () => {
    const rows = [handBack('c1'), summary('s1'), handBack('c2'), summary('s2'), summary('s3', 'later words')]
    expect(previewed(rows)).toEqual(['c1', 'c2'])
    for (const r of read(rows).filter((x) => String(x.nodeId).startsWith('c'))) expect(r.content.endsWith('entry s2]')).toBe(true)
    // A later life that said other words leaves the earlier call its own.
    expect(previewed([handBack('c1'), summary('s1'), summary('s3', 'later words')])).toEqual(['c1'])
  })
  it('a call row retention shortened is given as it is', () => {
    const stump = demotionTextFor(call.content, { source: 'auto-capture', _preview_len: call.previewLen })
    expect(stump).toBe(call.content.slice(0, call.previewLen))
    const rows = [{ ...handBack('c'), content: stump }, summary('s')]
    expect(reportsGivenOnce(rows, () => stump.length).map((r) => r.content)).toEqual(rows.map((r) => r.content))
  })
})

describe('the line a previewed hand-back row ends with (handBackPreview, D1837)', () => {
  it('says the row\'s full length, the call that fetches it whole, the report\'s length and the summary that holds it', () => {
    const r = rowOf('SubagentHandback', { message: REPORT }, HANDBACK_OUT)
    const shown = handBackPreview(r.content, r.previewLen, { nodeId: 'row-1', summaryId: 'sum-1', reportLength: REPORT.length })
    expect(shown.startsWith(r.content.slice(0, r.previewLen))).toBe(true)
    const line = shown.slice(r.previewLen)
    expect(line).toBe(`${PREVIEW_MARK} full content ${String(r.content.length)} chars via treecontext_export with node_id "row-1"; `
      + 'the report this call carried, 16000 chars, is whole in this lane\'s summary, entry sum-1]')
    // The search hit's own words for a preview open it.
    expect(line.startsWith(`${PREVIEW_MARK} full content ${String(r.content.length)} chars via treecontext_export`)).toBe(true)
    expect(shown).not.toContain(FULL_TAIL_SEPARATOR)
    expect(shown.length).toBeLessThan(1000)
  })
})

// ── through the hooks and the server ────────────────────────────────────

describe('reading a subagent\'s lane through the server (D1835)', () => {
  /** stop-turn-relaunch (2.1.332), as recorded: a workflow's subagent
   *  whose hand-back of 531 characters is the one recorded reply long
   *  enough for its call's row to keep a whole copy. */
  it('as recorded, nothing replaced: the 531 characters are whole once, in the summary, and the call is a preview; another subagent\'s short hand-back in the same recording is as stored', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', 'stop-turn-relaunch.ndjson')
    const calls = events.flatMap((e, i) => (e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' ? [{ i, agent: String(e['agent_id']), said: String((e['tool_input'] as Record<string, unknown>)['message']) }] : []))
    const long = calls.find((c) => c.said.length === 531)!
    const short = calls.find((c) => c.said === 'quick')!
    expect([long !== undefined, short !== undefined]).toEqual([true, true])
    fire(w, events, 0, events.length - 1, 6_000_000)
    await drainStaging(w)
    const client = await mcpOver(w)
    const lane = await trailOf(client, long.agent)
    const [summary] = summariesIn(lane)
    expect(summary!.content).toBe(long.said)
    const [call] = handBacks(lane)
    const whole = await byId(client, call!.nodeId)
    expect(whole.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${long.said}\nOutput:\n`)
    expect(call!.content).toBe(previewOwed(w, whole, summary!))
    expect(count(JSON.stringify(lane), JSON.stringify(long.said).slice(1, -1))).toBe(1)
    await othersWhole(client, lane)
    // A hand-back short enough to be stored once has no preview to cut to.
    const other = await trailOf(client, short.agent)
    expect(summariesIn(other).map((n) => n.content)).toEqual(['quick'])
    expect(handBacks(other)[0]!.content).toBe((await byId(client, handBacks(other)[0]!.nodeId)).content)
    expect(handBacks(other)[0]!.content).not.toContain(PREVIEW_MARK)
  }, 180_000)

  /** r-legs-gp (2.1.332): the builder's lane, an Agent-tool subagent that
   *  runs a command, saves a note, hands back and stops once. */
  const B = { handback: 83, stop: 86 } as const
  const builderCase = (): { events: Array<Record<string, unknown>>; builder: string } => {
    const rec = recordedSession('2.1.332', 'r-legs-gp.ndjson')
    expect(rec[B.handback]).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', agent_type: 'builder' })
    expect(rec[B.stop]).toMatchObject({ hook_event_name: 'SubagentStop', agent_type: 'builder' })
    expect(rec[B.stop]!['last_assistant_message']).toBeUndefined()
    const said = String((rec[B.handback]!['tool_input'] as Record<string, unknown>)['message'])
    // DERIVED: the builder's handed-back words alone, to the long report.
    return { events: recordedSessionWithText('2.1.332', 'r-legs-gp.ndjson', [{ from: said, to: REPORT }]), builder: String(rec[B.handback]!['agent_id']) }
  }

  it('gives the report whole once, as the lane\'s summary, and the hand-back call as a preview; by its id the call is whole; the cap and omitted are as before; nothing stored changes', async () => {
    const w = world()
    await openCaptureWorld(w)
    const { events, builder } = builderCase()
    fire(w, events, 0, B.stop, 1_000_000)
    await drainStaging(w)
    // A hand-written model, not a recording: a test run with a long output
    // in the same lane (its moment the real clock's, so it is the lane's
    // newest row).
    const testRun = `${Array.from({ length: 120 }, (_, i) => ` ✓ tests/login/form-${String(i)}.test.ts (4 tests) 12ms`).join('\n')}\n Test Files  120 passed (120)`
    runHook(w, 'post-tool-use', { ...bashPayload(w, 'npx vitest run tests/login', testRun), session_id: String(events[B.handback]!['session_id']), agent_id: builder, agent_type: 'builder' })
    await drainStaging(w)
    const stored = (): Array<{ n: number; bytes: number }> => sql(w, 'SELECT COUNT(*) AS n, SUM(length(content)) AS bytes FROM nodes')
    const before = stored()
    const client = await mcpOver(w)

    const lane = await trailOf(client, builder)
    const total = Number(sql<{ n: number }>(w, "SELECT COUNT(*) AS n FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ?", builder)[0]!.n)
    expect(lane.node_count).toBe(total)
    expect(lane.omitted).toBeUndefined()
    expect(lane.nodes.map((n) => toolOf(n) ?? String(n.metadata?.['kind']))).toEqual(['Bash', 'ToolSearch', 'mcp__treecontext__treecontext_insert', 'SubagentHandback', 'subagent-summary', 'Bash'])
    // The report whole, once: in the summary.
    const [summary] = summariesIn(lane)
    expect(summary!.content).toBe(REPORT)
    expect(count(JSON.stringify(lane), JSON.stringify(REPORT).slice(1, -1))).toBe(1)
    // The hand-back call: its preview and the line.
    const [call] = handBacks(lane)
    const whole = await byId(client, call!.nodeId)
    expect(call!.content).toBe(previewOwed(w, whole, summary!))
    expect(call!.content.startsWith(`Tool: SubagentHandback\nInput:\nmessage:\n${REPORT.slice(0, 480)}`)).toBe(true)
    expect(call!.content).toContain('Report delivered to your caller.')
    expect(call!.content.length).toBeLessThan(1000)
    // By its id the same row is whole, as stored: no line, the report in it.
    expect(whole.content).not.toContain(PREVIEW_MARK)
    expect(whole.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nmessage:\n${REPORT}\nOutput:\n`)
    expect(whole.content.length).toBeGreaterThan(REPORT.length)
    // Every other row whole: the test run with its whole output among them.
    await othersWhole(client, lane)
    const run = lane.nodes.at(-1)!
    expect(run.content).toContain(`\n${FULL_TAIL_SEPARATOR}\n`)
    expect(run.content).toContain(testRun)
    expect(run.content).not.toContain(PREVIEW_MARK)

    // The cap and `omitted`, as before: the newest entries, oldest first.
    const two = await trailOf(client, builder, 3)
    expect(two.node_count).toBe(3)
    expect(two.omitted).toBe(total - 3)
    expect(two.omitted_note).toBe(`The trail holds ${String(total)} entries; the newest 3 are shown, oldest first. Narrow it with treecontext_query and its time_range, or export the whole journal to a file.`)
    expect(two.nodes.map((n) => n.nodeId)).toEqual(lane.nodes.slice(-3).map((n) => n.nodeId))
    expect(two.nodes[0]!.content).toBe(call!.content)
    // The role's trail holds the same lane and reads it the same way.
    const role = await trailOf(client, 'builder')
    expect(role.nodes.map((n) => [n.nodeId, n.content])).toEqual(lane.nodes.map((n) => [n.nodeId, n.content]))

    // A read: no row was added or taken and no row's stored text changed.
    expect(stored()).toEqual(before)
  }, 180_000)

  /** skip-orientation (2.1.332): a workflow's subagent that reads a file,
   *  hands back and stops. */
  it('a lane with no summary yet, and another lane\'s summary of the same words, leave the hand-back whole; its own stop\'s summary makes it a preview (a workflow\'s subagent)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'skip-orientation.ndjson')
    const at = rec.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'SubagentHandback' && String((e['tool_input'] as Record<string, unknown>)['message']).startsWith('The login function returns a boolean'))
    expect(at).toBeGreaterThan(0)
    const agent = String(rec[at]!['agent_id'])
    expect(rec[at]).toMatchObject({ agent_type: 'workflow-subagent' })
    const stop = rec.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    expect(stop).toBeGreaterThan(at)
    // DERIVED: the subagent's handed-back sentence alone, to the long report.
    const events = recordedSessionWithText('2.1.332', 'skip-orientation.ndjson', [{ from: String((rec[at]!['tool_input'] as Record<string, unknown>)['message']), to: REPORT }])
    fire(w, events, 0, at, 2_000_000)
    await drainStaging(w)
    const client = await mcpOver(w)
    // Handed back, not stopped: no summary in the lane.
    const open = await trailOf(client, agent)
    expect(summariesIn(open)).toEqual([])
    const [held] = handBacks(open)
    expect(held!.content).toBe((await byId(client, held!.nodeId)).content)
    expect(held!.content).toContain(REPORT)
    // A hand-written model, not a recording: another subagent, of the
    // session the world made, whose closing words are the same report.
    runHook(w, 'subagent-start', { hook_event_name: 'SubagentStart', agent_id: 'a-other-lane', agent_type: 'general-purpose' })
    runHook(w, 'subagent-stop', { hook_event_name: 'SubagentStop', agent_id: 'a-other-lane', agent_type: 'general-purpose', last_assistant_message: REPORT })
    await drainStaging(w)
    expect(summariesIn(await trailOf(client, 'a-other-lane')).map((n) => n.content)).toEqual([REPORT])
    const still = await trailOf(client, agent)
    expect(handBacks(still)[0]!.content).toBe(held!.content)
    // Its own stop: the summary of its lane holds the report.
    fire(w, events, at + 1, stop, 2_000_000 + at + 1)
    await drainStaging(w)
    const done = await trailOf(client, agent)
    const [summary] = summariesIn(done)
    expect(summary!.content).toBe(REPORT)
    expect(handBacks(done)[0]!.content).toBe(previewOwed(w, await byId(client, held!.nodeId), summary!))
    await othersWhole(client, done)
  }, 180_000)

  /** agent-alone-across-clear (2.1.332, D1360): stops with its closing
   *  words, is sent back, hands back, stops again. */
  it('a lane whose summary says other words than the hand-back gives both whole; once the hand-back is its summary, the call is a preview', async () => {
    const w = world()
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'agent-alone-across-clear.ndjson')
    const A = { stop1: 15, handback: 17, stop2: 21 } as const
    expect(rec[A.stop1]).toMatchObject({ hook_event_name: 'SubagentStop', last_assistant_message: 'SubagentHandback({message: "agentdone"})' })
    expect(rec[A.handback]).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback' })
    const agent = String(rec[A.handback]!['agent_id'])
    // DERIVED: the hand-back's words alone, to the long report.
    const events = recordedSessionWithText('2.1.332', 'agent-alone-across-clear.ndjson', [{ from: String((rec[A.handback]!['tool_input'] as Record<string, unknown>)['message']), to: REPORT }])
    fire(w, events, 0, A.handback, 3_000_000)
    await drainStaging(w)
    const client = await mcpOver(w)
    const between = await trailOf(client, agent)
    expect(summariesIn(between).map((n) => n.content)).toEqual(['SubagentHandback({message: "agentdone"})'])
    const [held] = handBacks(between)
    expect(held!.content).toBe((await byId(client, held!.nodeId)).content)
    expect(held!.content).toContain(REPORT)
    await othersWhole(client, between)
    fire(w, events, A.handback + 1, A.stop2, 3_000_000 + A.handback + 1)
    await drainStaging(w)
    const done = await trailOf(client, agent)
    // The lane's summary now is the hand-back's; what its first stop said
    // is a row of its history, whole.
    const [summary] = summariesIn(done)
    expect(summariesIn(done)).toHaveLength(1)
    expect(summary!.content).toBe(REPORT)
    expect(done.nodes.filter((n) => n.content === 'SubagentHandback({message: "agentdone"})').map((n) => n.metadata?.['kind'])).toEqual([undefined])
    expect(handBacks(done)[0]!.content).toBe(previewOwed(w, await byId(client, held!.nodeId), summary!))
    expect(count(JSON.stringify(done), JSON.stringify(REPORT).slice(1, -1))).toBe(1)
  }, 180_000)

  /** agent-foreground-interrupted-clear-2 (2.1.332, D1362): its first stop
   *  says the words it then hands back. */
  it('a lane whose summary is its first stop\'s row, written before the hand-back and holding the same words, gives the report once (the rows\' order is not read)', async () => {
    const w = world()
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'agent-foreground-interrupted-clear-2.ndjson')
    const C = { stop1: 13, handback: 15, stop2: 19 } as const
    expect(rec[C.stop1]).toMatchObject({ hook_event_name: 'SubagentStop', last_assistant_message: 'agentdone' })
    expect(rec[C.handback]).toMatchObject({ hook_event_name: 'PostToolUse', tool_name: 'SubagentHandback', tool_input: { message: 'agentdone' } })
    const agent = String(rec[C.handback]!['agent_id'])
    // DERIVED: the word it closed with and handed back, everywhere it
    // stands, to the long report.
    const events = recordedSessionWithText('2.1.332', 'agent-foreground-interrupted-clear-2.ndjson', [{ from: 'agentdone', to: REPORT }])
    expect(events[C.stop1]!['last_assistant_message']).toBe(REPORT)
    fire(w, events, 0, C.stop2, 4_000_000)
    await drainStaging(w)
    const client = await mcpOver(w)
    const lane = await trailOf(client, agent)
    const [summary] = summariesIn(lane)
    expect(summariesIn(lane)).toHaveLength(1)
    expect(summary!.content).toBe(REPORT)
    const [call] = handBacks(lane)
    expect(Number(summary!.createdAt)).toBe(4_000_000 + C.stop1)
    expect(Number(call!.createdAt)).toBe(4_000_000 + C.handback)
    const whole = await byId(client, call!.nodeId)
    expect(call!.content).toBe(previewOwed(w, whole, summary!))
    expect(count(JSON.stringify(lane), JSON.stringify(REPORT).slice(1, -1))).toBe(1)
    // At every cap a reply that holds the call or the summary holds the
    // report whole once: a page cut between the two, the summary left out,
    // gives the call whole.
    const cutBetween: number[] = []
    for (let cap = 1; cap <= lane.nodes.length; cap++) {
      const page = await trailOf(client, agent, cap)
      const ids = page.nodes.map((n) => n.nodeId)
      const [withCall, withSummary] = [ids.includes(call!.nodeId), ids.includes(summary!.nodeId)]
      expect(count(JSON.stringify(page), JSON.stringify(REPORT).slice(1, -1)), `cap ${String(cap)}`).toBe(withCall || withSummary ? 1 : 0)
      if (withCall && !withSummary) {
        cutBetween.push(cap)
        expect(handBacks(page)[0]!.content).toBe(whole.content)
      }
      expect(page.omitted ?? 0).toBe(lane.nodes.length - cap)
    }
    expect(cutBetween.length, 'some cap cuts the page between the summary and the call').toBeGreaterThan(0)
  }, 180_000)

  /** headless-remark-reply (2.1.332): a workflow's subagent that replies
   *  through StructuredOutput and stops with no message. */
  it('a structured reply: the summary is the reply as JSON, and its call\'s row is a preview', async () => {
    const w = world()
    await openCaptureWorld(w)
    const rec = recordedSession('2.1.332', 'headless-remark-reply.ndjson')
    const at = rec.findIndex((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'StructuredOutput')
    expect(rec[at]).toMatchObject({ tool_input: { verdict: 'CSRF token mismatch' }, tool_response: 'Structured output provided successfully' })
    const agent = String(rec[at]!['agent_id'])
    const stop = rec.findIndex((e) => e['hook_event_name'] === 'SubagentStop' && e['agent_id'] === agent)
    // DERIVED: the verdict's words, everywhere they stand, to a long one.
    const verdict = reportOf(6000, 'verdict')
    const events = recordedSessionWithText('2.1.332', 'headless-remark-reply.ndjson', [{ from: 'CSRF token mismatch', to: verdict }])
    fire(w, events, 0, stop, 5_000_000)
    await drainStaging(w)
    const client = await mcpOver(w)
    const lane = await trailOf(client, agent)
    const [summary] = summariesIn(lane)
    expect(summary!.content).toBe(JSON.stringify({ verdict }))
    const [call] = handBacks(lane)
    expect(toolOf(call!)).toBe('StructuredOutput')
    const whole = await byId(client, call!.nodeId)
    expect(whole.content).toContain(`\n${FULL_TAIL_SEPARATOR}\nInput:\nverdict:\n${verdict}\nOutput:\nStructured output provided successfully`)
    expect(call!.content).toBe(previewOwed(w, whole, summary!))
    await othersWhole(client, lane)
  }, 180_000)

  /** sentback-leg-plain (2.1.335, D1765): a briefed leg its first stop
   *  retired, sent back to hand back, stopped again. */
  it('a briefed leg the client sent back: whole while its summary is its closing words, a preview once the hand-back is its one summary', async () => {
    const w = world() as never as SentbackWorld
    // DERIVED: the reviewer's handed-back text alone, to the long report.
    const l = await openSentback(w, 'plain', REPORT)
    await l.upTo(l.handback)
    const between = await trailOf(l.client, l.reviewer)
    expect(summariesIn(between).map((n) => n.content)).toEqual([SAID])
    const [held] = handBacks(between)
    expect(held!.content).toBe((await byId(l.client, held!.nodeId)).content)
    expect(held!.content).toContain(REPORT)
    await l.upTo(l.stop2)
    const done = await trailOf(l.client, l.reviewer)
    const [summary] = summariesIn(done)
    expect(summariesIn(done)).toHaveLength(1)
    expect(summary!.content).toBe(REPORT)
    expect(summary!.metadata?.['run']).toBe('login-rework')
    expect(handBacks(done)[0]!.content).toBe(previewOwed(w, await byId(l.client, held!.nodeId), summary!))
    expect(done.nodes.filter((n) => n.content === SAID).map((n) => n.metadata?.['kind'])).toEqual([undefined])
    await othersWhole(l.client, done)
  }, 180_000)
})
