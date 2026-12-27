/**
 * The Interrupt hook (D1816 to D1820) beside its scenarios in
 * journal-capture: the reader's rule for which calls were stopped, a second
 * delivery, a client closed while the hook waits, and where a refused write
 * goes.
 *
 * PROVENANCE. The recorded shapes are the client's (2.1.358/
 * esc-during-call-and-reply). Three shapes are NOT recorded: a parallel batch
 * cut by an Esc (a call marked `stopped_before_run` among them), a closing
 * line that names no message, and one that names a message with no line. The
 * rows `model` builds below are a MODEL of them, hand-written after the
 * recorded lines' shape, with the marks the 2.1.358 client's own string table
 * lists. They show what the reader does with such rows, never what the client
 * writes. A driven recording (an Esc during a parallel batch; a call declined
 * at its prompt) is asked for in docs/build/beta.6/u23-interrupt.md.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { chmodSync, existsSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readInterruptedTurn, interruptedCallLine } from '../../src/interrupted-turn.js'
import { INTERRUPT_TAIL_BYTES, INTERRUPT_WAIT_MS, turnOf } from '../../src/hooks/interrupt.js'
import { gapLedgerPaths } from '../../src/hooks/gap-ledger.js'
import { stagingHookOf } from '../../src/hooks/shared.js'
import { CLI_TS, nodeTsArgs, sandboxedSpawnEnv } from '../helpers/cli-spawn.js'
import { type CaptureWorld, openCaptureWorld, drainStaging, rawJournal } from '../journal/capture-harness.js'
import { mcpOver, parseTool, type World } from '../journal/world.js'
import { TS_ROOT, sleep } from '../journal/proc.js'
import { clientTranscriptAsItStood, recordedSession, recordedTranscriptLines } from '../journal/standins.js'

const VERSION = '2.1.358'
const FILE = 'esc-during-call-and-reply.ndjson'
const CALL = 'toolu_01MrPD7yzxfmjqRHKqDYs27p'
const [CALL_TURN, REPLY_TURN] = recordedSession(VERSION, FILE).filter((e) => e['hook_event_name'] === 'Interrupt') as [Record<string, unknown>, Record<string, unknown>]
const TURN_ONE = String(CALL_TURN['prompt_id'])
const LINES = recordedTranscriptLines(VERSION, FILE)

const cleanups: Array<() => unknown> = []
afterEach(async () => { for (const f of cleanups.splice(0).reverse()) await f() })
async function world(): Promise<CaptureWorld> {
  const w = { defer: (fn: () => unknown) => { cleanups.push(fn) } } as unknown as CaptureWorld
  await openCaptureWorld(w)
  return w
}
const envOf = (w: CaptureWorld): NodeJS.ProcessEnv => sandboxedSpawnEnv(w.home!, { TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') })
/** The recorded event at the world's paths, a field of it changed where a test says so. */
const at = (w: CaptureWorld, e: Record<string, unknown>, path: string, change: Record<string, unknown> = {}): Record<string, unknown> => ({ ...e, cwd: w.proj, transcript_path: path, ...change })
const fire = (w: CaptureWorld, payload: Record<string, unknown>, client = 'claude-code', hook = 'interrupt'): void => {
  const r = spawnSync(process.execPath, nodeTsArgs(CLI_TS, ['hook', hook, '--client', client]), { input: JSON.stringify(payload), env: envOf(w), cwd: TS_ROOT, encoding: 'utf8', timeout: 60_000 })
  expect(r.status, r.stderr).toBe(0)
  expect(r.stdout).toBe('')
}
const linesOf = (w: CaptureWorld) => rawJournal(w).filter((r) => r.metadata['kind'] === 'interrupted-turn')
const staged = (w: CaptureWorld): Array<Record<string, unknown>> => {
  const db = new DatabaseSync(w.dbPath!, { readOnly: true })
  try { return db.prepare('SELECT * FROM staging ORDER BY id').all() as Array<Record<string, unknown>> } finally { db.close() }
}
const gapsOf = (w: CaptureWorld): Array<Record<string, unknown>> => gapLedgerPaths(w.dbPath!).filter(existsSync)
  .flatMap((p) => readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>))

/** Hand-written transcript rows (see the header): one message of parallel
 *  calls, each on a line of its own, and what stands for each result.
 *  `names`: the message the closing line names, null for none. */
function model(calls: Array<{ id: string; result?: Record<string, unknown>; isError?: boolean }>, o: { closing?: boolean; promptId?: string; message?: string; names?: string | null } = {}): string[] {
  const promptId = o.promptId ?? 'p1'
  const id = o.message ?? 'msg_1'
  const row = (r: Record<string, unknown>): string => JSON.stringify({ isSidechain: false, timestamp: '2026-12-24T10:00:01.000Z', ...r })
  return [
    row({ type: 'user', promptId, message: { role: 'user', content: 'do four things' } }),
    ...calls.map((c) => row({ type: 'assistant', uuid: `a-${c.id}`, message: { id, role: 'assistant', content: [{ type: 'tool_use', id: c.id, name: 'Bash', input: { command: c.id } }] } })),
    ...calls.filter((c) => c.result !== undefined).map((c) => row({ type: 'user', promptId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: c.id, content: 'words of the client', is_error: c.isError ?? true }] }, ...c.result })),
    ...(o.closing === false ? [] : [row({ type: 'user', promptId, ...(o.names === null ? {} : { interruptedMessageId: o.names ?? id }), rowSource: 'harness', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } })]),
  ]
}
const read = (lines: string[], prompt = 'p1', fromStart = true) => readInterruptedTurn(lines.join('\n') + '\n', prompt, fromStart)

describe('which calls of a turn its interrupt stopped', () => {
  it('the recorded turns: the one call, stopped while running, at every length of the file; none for the reply', () => {
    const seen = [1, 2, 3, 4, 7].map((n) => read(LINES.slice(0, n), TURN_ONE))
    expect(seen.map((r) => [r.whole, r.calls.map((c) => [c.id, c.ending])])).toEqual([
      [false, []], [false, [[CALL, 'none']]], [false, [[CALL, 'running']]], [true, [[CALL, 'running']]], [true, [[CALL, 'running']]],
    ])
    expect(seen[1]!.calls[0]).toMatchObject({ name: 'Bash', input: { command: 'sleep 40' }, at: Date.parse('2026-12-24T14:46:43.069Z') / 1000 })
    expect(read(LINES, String(REPLY_TURN['prompt_id']))).toEqual({ closed: true, whole: true, calls: [] })
  })

  it('a parallel batch (a model, not recorded): every call of the message, each worded by what its result line shows', () => {
    const r = read(model([
      { id: 'c-rule', result: { toolDenialKind: 'permission-rule' } },
      { id: 'c-auto', result: { toolDenialKind: 'automode-blocked' } },
      { id: 'c-input', result: {} },
      { id: 'c-done', result: {}, isError: false },
      { id: 'c-run', result: { toolDenialKind: 'user-rejected', toolCallEnded: 'stopped_during_run' } },
      { id: 'c-before', result: { toolDenialKind: 'user-rejected', toolCallEnded: 'stopped_before_run' } },
      { id: 'c-older', result: { toolDenialKind: 'user-rejected' } },
      { id: 'c-none' },
    ]))
    expect(r.whole).toBe(true)
    expect(r.calls.map((c) => [c.id, c.ending, c.word])).toEqual([
      ['c-rule', 'refused', 'permission-rule'], ['c-auto', 'refused', 'automode-blocked'], ['c-input', 'error', null], ['c-done', 'ended', null],
      ['c-run', 'running', 'stopped_during_run'], ['c-before', 'before', 'stopped_before_run'], ['c-older', 'stopped', 'user-rejected'], ['c-none', 'none', null],
    ])
    expect(interruptedCallLine(r.calls[5]!)).toBe('Result: none. The turn was interrupted before this call ran (Claude Code\'s transcript says so).')
    // A refused call is never said to be the interrupt's, and no line repeats the client's result text.
    expect(interruptedCallLine(r.calls[0]!)).toBe('Result: none. Claude Code refused this call before it ran ("permission-rule" in its transcript); the interrupt did not stop it.')
    for (const c of r.calls) expect(interruptedCallLine(c)).not.toContain('words of the client')
  })

  it('only the interrupted message: not an earlier batch of the turn, not another turn\'s, not a side chain\'s (a model)', () => {
    const earlier = model([{ id: 'early', result: {}, isError: false }], { closing: false, message: 'msg_0' })
    const later = model([{ id: 'late', result: { toolCallEnded: 'stopped_during_run' } }])
    const side = JSON.stringify({ type: 'assistant', isSidechain: true, message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'side', name: 'Bash', input: {} }] } })
    expect(read([...earlier, side, '{ not json', ...later]).calls.map((c) => c.id)).toEqual(['late'])
    expect(read([...model([{ id: 'other' }], { promptId: 'p0', message: 'msg_9' }), ...later]).calls.map((c) => c.id)).toEqual(['late'])
    // With no closing line yet: the turn's last message with a call.
    expect(read([...earlier, ...later.slice(1, -1)])).toMatchObject({ whole: false, calls: [{ id: 'late' }] })
  })

  it('a tail that may begin inside the interrupted message is not said to be whole (a model)', () => {
    const rows = model([{ id: 'c1' }, { id: 'c2' }])
    expect(read(rows.slice(2), 'p1', false)).toMatchObject({ whole: false, calls: [{ id: 'c2' }] })
    expect(read(rows.slice(-1), 'p1', false)).toEqual({ closed: true, whole: false, calls: [] })
    // A text line of the client's stands after a call's line too, and a call's
    // result before the next call's line of its message: neither, and no
    // other `user` line, shows that nothing of the message is cut.
    const meta = JSON.stringify({ type: 'user', promptId: 'p1', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: 'a line of the client\'s' }] } })
    expect(read([meta, rows.at(-1)!], 'p1', false)).toEqual({ closed: true, whole: false, calls: [] })
    expect(read([meta, ...rows.slice(2)], 'p1', false)).toMatchObject({ whole: false, calls: [{ id: 'c2' }] })
    // An earlier message before it: nothing of it is cut.
    expect(read([...model([{ id: 'early' }], { closing: false, message: 'msg_0' }).slice(1), ...rows.slice(1)], 'p1', false).whole).toBe(true)
  })

  it('a closing line that names no message ends the turn all the same, and only the client\'s own (a model, not recorded)', () => {
    const early = model([{ id: 'early', result: {}, isError: false }], { closing: false, message: 'msg_0' })
    const declined = model([{ id: 'c-declined', result: { toolDenialKind: 'user-rejected' } }], { names: null })
    const calls = [{ id: 'c-declined', ending: 'stopped', word: 'user-rejected' }]
    expect(read([...early, ...declined.slice(1)])).toMatchObject({ closed: true, whole: true, calls })
    expect(read([...early.slice(1), ...declined.slice(1)], 'p1', false)).toMatchObject({ closed: true, whole: true, calls })
    // The same words typed by the developer are no closing line.
    const typed = JSON.parse(declined.at(-1)!) as Record<string, unknown>
    delete typed['rowSource']
    expect(read([...declined.slice(0, -1), JSON.stringify(typed)])).toMatchObject({ closed: false, whole: false, calls })
    // Nor is a line of the client's own with other words.
    const other = JSON.parse(declined.at(-1)!) as Record<string, unknown>
    other['message'] = { role: 'user', content: [{ type: 'text', text: 'other words of the client' }] }
    expect(other['rowSource']).toBe('harness')
    expect(read([...declined.slice(0, -1), JSON.stringify(other)])).toMatchObject({ closed: false, whole: false, calls })
    // A tail that begins after the message's calls, with a text line of it.
    const said = JSON.stringify({ type: 'assistant', message: { id: 'msg_1', role: 'assistant', content: [{ type: 'text', text: 'and so' }] } })
    expect(read([said, ...declined.slice(-1)], 'p1', false)).toEqual({ closed: true, whole: false, calls: [] })
  })

  it('a closing line that names a message with no line: nothing of it is cut where another message stands before it (a model, not recorded)', () => {
    const rows = model([{ id: 'early', result: {}, isError: false }], { message: 'msg_0', names: 'msg_never_written' })
    expect(read(rows.slice(1), 'p1', false)).toEqual({ closed: true, whole: true, calls: [] })
    // The closing line alone, and a later turn's message after it: neither shows it.
    expect(read(rows.slice(-1), 'p1', false)).toEqual({ closed: true, whole: false, calls: [] })
    const later = model([{ id: 'late' }], { closing: false, promptId: 'p2', message: 'msg_2' })
    expect(read([rows.at(-1)!, ...later], 'p1', false)).toEqual({ closed: true, whole: false, calls: [] })
  })
})

describe("what the line's row and the entries keep", () => {
  it('the stored list holds the calls the interrupt stopped, not one it did not (the recorded event, a model of the transcript)', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE)
    writeFileSync(path, model([
      { id: 'c-rule', result: { toolDenialKind: 'permission-rule' } },
      { id: 'c-input', result: {} },
      { id: 'c-done', result: {}, isError: false },
      { id: 'c-run', result: { toolDenialKind: 'user-rejected', toolCallEnded: 'stopped_during_run' } },
      { id: 'c-before', result: { toolDenialKind: 'user-rejected', toolCallEnded: 'stopped_before_run' } },
      { id: 'c-word', result: { toolDenialKind: 'user-rejected' } },
      { id: 'c-none' },
    ], { promptId: TURN_ONE }).map((l) => `${l}\n`).join(''))
    fire(w, at(w, CALL_TURN, path))
    const [line] = linesOf(w)
    expect(line!.metadata).toMatchObject({ calls_read: 'whole', stopped_calls: ['c-run', 'c-before', 'c-word', 'c-none'] })
    // Each of the seven is named in the text, and has an entry of its own.
    expect(line!.content).toContain('Refused before it ran, not stopped by the interrupt: Bash (c-rule).')
    expect(line!.content).toContain('Stopped while running: Bash (c-run). Stopped before it ran: Bash (c-before). Stopped with it, whether it had started not known: Bash (c-word).')
    expect(String(staged(w).find((r) => r['tool_use_id'] === 'c-before')!['content'])).toMatch(/\nResult: none\. The turn was interrupted before this call ran \(Claude Code's transcript says so\)\.$/)
    expect(staged(w).map((r) => r['tool_use_id'])).toEqual(['c-rule', 'c-input', 'c-done', 'c-run', 'c-before', 'c-word', 'c-none'])
    for (const r of staged(w)) expect(line!.content).toContain(`(${String(r['tool_use_id'])})`)
  }, 60_000)

  for (const size of [600, 9_000]) {
    it(`a stopped call whose input has ${size} characters: the hit says it was stopped, those words find it, and its export holds the whole input (the recorded lines, the command alone made longer)`, async () => {
      const w = await world()
      const path = clientTranscriptAsItStood(w, VERSION, FILE)
      const start = 'echo zebra; ', end = '; echo quagga'
      const command = start + 'x'.repeat(size - start.length - end.length) + end
      expect(LINES[1], 'the recorded call').toContain('"command":"sleep 40"')
      writeFileSync(path, LINES.map((l, i) => `${i === 1 ? l.replaceAll('"command":"sleep 40"', `"command":"${command}"`) : l}\n`).join(''))
      fire(w, at(w, CALL_TURN, path))
      await drainStaging(w)
      const said = 'Result: none. The turn was interrupted while this call was running (Claude Code\'s transcript says so); what it had done by then is not known.'
      const id = rawJournal(w).find((r) => r.metadata['tool_use_id'] === CALL)!.nodeId
      const client = await mcpOver(w as unknown as World)
      const hitFor = async (query: string): Promise<{ content: string } | undefined> =>
        (parseTool(await client.callTool({ name: 'treecontext_query', arguments: { query, scope: 'all', top_k: 20 } }))['results'] as Array<{ nodeId: string; content: string }>).find((h) => h.nodeId === id)
      for (const words of ['zebra', 'what it had done by then is not known']) {
        const hit = await hitFor(words)
        expect(hit, words).toBeDefined()
        expect(hit!.content, words).toContain(`\n${said}`)
        expect(hit!.content, 'the hit shows the preview, not the whole input').not.toContain('quagga')
      }
      const [node] = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { node_id: id } }))['nodes'] as Array<{ content: string }>
      expect(node!.content).toContain(command)
      expect(node!.content.split(said)).toHaveLength(2)
      const row = staged(w).find((r) => r['tool_use_id'] === CALL)!
      expect(row['index_len']).toBe(Math.min(8_000, String(row['content']).length))
    }, 60_000)
  }

  it('a result that lands later resolves the call\'s entry, both rows kept (a recorded success, its session and call id changed)', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE, 2)
    fire(w, at(w, CALL_TURN, path))
    await drainStaging(w)
    const success = recordedSession('2.1.321', 'success-reading-like-trouble.ndjson').find((e) => e['hook_event_name'] === 'PostToolUse' && e['tool_name'] === 'Bash')!
    fire(w, at(w, success, path, { session_id: CALL_TURN['session_id'], tool_use_id: CALL }), 'claude-code', 'post-tool-use')
    await drainStaging(w)
    const rows = rawJournal(w).filter((r) => r.metadata['tool_use_id'] === CALL)
    const [stopped, result] = [rows.find((r) => r.metadata['captured_from'] === 'no-result')!, rows.find((r) => r.metadata['captured_from'] === undefined)!]
    expect(rows).toHaveLength(2)
    expect(stopped.metadata).toMatchObject({ resolved_by: result.nodeId, resolved_how: 'result' })
  }, 60_000)

  it('an event that names a subagent gets its line in that lane and reads no transcript (the recorded event, an agent id added)', async () => {
    const w = await world()
    const event = at(w, CALL_TURN, clientTranscriptAsItStood(w, VERSION, FILE), { agent_id: 'a1b2', agent_type: 'reviewer' })
    fire(w, event)
    fire(w, event)
    expect(linesOf(w)).toHaveLength(1)
    expect(linesOf(w)[0]!.metadata).toMatchObject({ _writer_agent_id: 'a1b2', calls_read: 'never', stopped_calls: [] })
    expect(linesOf(w)[0]!.content).toContain('The event names a subagent')
    expect(staged(w)).toEqual([])
  }, 60_000)
})

describe('the event delivered again', () => {
  it('adds nothing and takes nothing back, before and after the drain; a line written before the calls were known is completed in place', async () => {
    const w = await world()
    // First with the transcript at the call alone, then whole.
    const path = clientTranscriptAsItStood(w, VERSION, FILE, 2)
    fire(w, at(w, CALL_TURN, path))
    const [first] = linesOf(w)
    expect(first!.content).toContain('Claude Code\'s transcript did not show the end of the turn when it was read, so a call it stopped may be missing here')
    expect(first!.metadata['calls_read']).toBe('partial')
    clientTranscriptAsItStood(w, VERSION, FILE, 4)
    fire(w, at(w, CALL_TURN, path))
    const [second] = linesOf(w)
    expect(second!.nodeId).toBe(first!.nodeId)
    expect(second!.content).not.toMatch(/may be missing here/)
    expect(second!.metadata).toMatchObject({ calls_read: 'whole', stopped_calls: [CALL], created_at: first!.metadata['created_at'] })
    await drainStaging(w)
    // Again, and once with less to read than before.
    fire(w, at(w, CALL_TURN, path))
    clientTranscriptAsItStood(w, VERSION, FILE, 1)
    fire(w, at(w, CALL_TURN, path))
    await drainStaging(w)
    expect(linesOf(w).map((r) => [r.nodeId, r.content])).toEqual([[second!.nodeId, second!.content]])
    expect(staged(w).filter((r) => r['tool_use_id'] === CALL)).toHaveLength(1)
    expect(rawJournal(w).filter((r) => r.metadata['tool_use_id'] === CALL)).toHaveLength(1)
  }, 60_000)

  it('an event that names no prompt gets a line and reads no transcript (the recorded event, its prompt_id taken out)', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE)
    const bare = at(w, CALL_TURN, path)
    delete bare['prompt_id']
    fire(w, bare)
    fire(w, bare)
    expect(linesOf(w)).toHaveLength(1)
    expect(linesOf(w)[0]!.content).toContain('(no prompt named; Claude Code says: source user')
    expect(linesOf(w)[0]!.content).toContain('The event names no prompt to look for')
    expect(staged(w)).toEqual([])
  }, 60_000)

  it('another source than the developer\'s terminal is not called the developer (the recorded event, two words changed)', async () => {
    const w = await world()
    fire(w, at(w, REPLY_TURN, clientTranscriptAsItStood(w, VERSION, FILE), { source: 'session', via: 'client' }))
    expect(linesOf(w)[0]!.content).toMatch(/^treecontext: this turn was interrupted at .*source session, reason stop, via client/)
  }, 60_000)
})

describe('nothing waits for the wait', () => {
  it('the line is in the store, never in staging, when the hook is killed while it waits', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE, 2)
    const child = spawn(process.execPath, nodeTsArgs(CLI_TS, ['hook', 'interrupt', '--client', 'claude-code']), { env: envOf(w), cwd: TS_ROOT, stdio: ['pipe', 'ignore', 'ignore'] })
    const gone = new Promise<void>((done) => { child.once('exit', () => done()) })
    child.stdin.end(JSON.stringify(at(w, CALL_TURN, path)))
    const until = Date.now() + 30_000
    while (linesOf(w).length === 0 && child.exitCode === null && Date.now() < until) await sleep(5)
    child.kill('SIGKILL')
    await gone
    expect(linesOf(w)).toHaveLength(1)
    expect(linesOf(w)[0]!.metadata['calls_read']).toBe('not-yet')
    expect(linesOf(w)[0]!.content).toMatch(/had not been read for the calls when this was written, so a call it stopped may be missing here/)
    expect(staged(w).filter((r) => r['kind'] !== null)).toEqual([])
  }, 60_000)
})

describe('what the hook reads', () => {
  it.skipIf(process.platform === 'win32')('never a transcript that is a link; the line says it could not be read', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE)
    renameSync(path, `${path}.real`)
    symlinkSync(`${path}.real`, path)
    fire(w, at(w, CALL_TURN, path))
    expect(staged(w)).toEqual([])
    expect(linesOf(w)[0]!.content).toContain('Claude Code\'s transcript could not be read, so a call it stopped may be missing here.')
  }, 60_000)

  it('the end of a long transcript: the call in it, after an earlier message; or the call before what is read, which the line says may be so', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE)
    const filler = `${JSON.stringify({ type: 'file-history-snapshot', pad: 'x'.repeat(64 * 1024) })}\n`
    const long = filler.repeat(Math.ceil(INTERRUPT_TAIL_BYTES / filler.length) + 1)
    // The call's own lines out of reach, then a text line and the closing one.
    writeFileSync(path, [...LINES.slice(0, 3), long.trimEnd(), LINES[0]!, LINES[3]!].map((l) => `${l}\n`).join(''))
    fire(w, at(w, CALL_TURN, path))
    expect(linesOf(w)[0]!.metadata).toMatchObject({ calls_read: 'partial', stopped_calls: [] })
    // The closing line was read, so the line does not say that it was not.
    expect(linesOf(w)[0]!.content).toContain('What was read of Claude Code\'s transcript, its end, may not hold the whole of the interrupted message, so a call it stopped may be missing here')
    expect(linesOf(w)[0]!.content).not.toContain('did not show the end')
    expect(linesOf(w)[0]!.content).not.toContain('No call was stopped')
    // Nor is it waited for: the message's beginning does not come with time.
    const since = Date.now()
    expect(await turnOf(path, TURN_ONE)).toEqual({ closed: true, whole: false, calls: [] })
    expect(Date.now() - since).toBeLessThan(INTERRUPT_WAIT_MS)
    // An earlier message's line (hand-written) in what is read, before the turn.
    const earlier = model([{ id: 'early' }], { closing: false, promptId: 'p0', message: 'msg_0' })
    writeFileSync(path, long + [...earlier, ...LINES].map((l) => `${l}\n`).join(''))
    fire(w, at(w, CALL_TURN, path))
    expect(linesOf(w)[0]!.metadata).toMatchObject({ calls_read: 'whole', stopped_calls: [CALL] })
  }, 60_000)

  it('a call declined at its prompt: its turn\'s closing line names no message, and the line says all there is (the recorded event, a model of the transcript)', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE)
    writeFileSync(path, model([{ id: 'c-declined', result: { toolDenialKind: 'user-rejected' } }], { promptId: TURN_ONE, names: null }).map((l) => `${l}\n`).join(''))
    fire(w, at(w, CALL_TURN, path))
    expect(linesOf(w)[0]!.metadata).toMatchObject({ calls_read: 'whole', stopped_calls: ['c-declined'] })
    expect(linesOf(w)[0]!.content).toContain('via terminal). Stopped with it, whether it had started not known: Bash (c-declined). Any reply')
    const since = Date.now()
    expect(await turnOf(path, TURN_ONE)).toMatchObject({ closed: true, whole: true })
    expect(Date.now() - since).toBeLessThan(INTERRUPT_WAIT_MS)
  }, 60_000)

  it('nothing for Codex CLI, whose own Interrupt runs its own script (D408)', async () => {
    const w = await world()
    fire(w, at(w, CALL_TURN, clientTranscriptAsItStood(w, VERSION, FILE)), 'codex')
    expect(linesOf(w)).toEqual([])
    expect(staged(w)).toEqual([])
    expect(stagingHookOf({ role: 'assistant', kind: 'turn-interrupted' })).toBe('stop')
  }, 60_000)
})

describe('a write that fails (D314, D1820)', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a store the hook cannot write: one record for the line and one for the call, each saying what it is, the call\'s input kept', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE, 4)
    await w.store!.close()
    const dir = dirname(w.dbPath!)
    chmodSync(w.dbPath!, 0o444)
    chmodSync(dir, 0o555)
    cleanups.push(() => { chmodSync(dir, 0o755); chmodSync(w.dbPath!, 0o644) })
    fire(w, at(w, CALL_TURN, path))
    const gaps = gapsOf(w).filter((g) => g['sessionId'] === CALL_TURN['session_id'])
    expect(gaps.map((g) => [g['hook'], g['toolUseId']])).toEqual([['interrupt', undefined], ['interrupt', CALL]])
    expect(gaps[0]!['lost']).toBe('The line saying that this turn was interrupted was not written.')
    expect(gaps[0]!['text']).toContain(`prompt ${TURN_ONE}`)
    expect(gaps[1]!['lost']).toBe(`The Bash call ${CALL}, of the message the developer's interrupt ended, was not staged; whether an event of its own had captured it was not checked.`)
    expect(String(gaps[1]!['text'])).toMatch(/^Tool: Bash\nInput:\ncommand:\nsleep 40\n[\s\S]*while this call was running/)
  }, 60_000)

  it('a refusal of the call\'s row alone: its record, and a line that still says a call may be missing', async () => {
    const w = await world()
    const path = clientTranscriptAsItStood(w, VERSION, FILE, 4)
    w.store!.store.database.exec("CREATE TRIGGER refuse_call BEFORE INSERT ON staging WHEN NEW.captured_from = 'no-result' BEGIN SELECT RAISE(ABORT, 'refused for the test'); END")
    fire(w, at(w, CALL_TURN, path))
    const gaps = gapsOf(w)
    expect(gaps.map((g) => [g['hook'], g['toolUseId'], g['lost']])).toEqual([
      ['interrupt', CALL, `The Bash call ${CALL}, which an interrupt left with no result, was not staged.`],
    ])
    expect(String(gaps[0]!['text'])).toContain('sleep 40')
    expect(linesOf(w)[0]!.metadata['calls_read']).toBe('not-yet')
    // The drain's gap row names the interrupt and the call.
    await drainStaging(w)
    const [row] = rawJournal(w).filter((r) => r.metadata['source'] === 'capture-gap')
    expect(row!.metadata).toMatchObject({ hook: 'interrupt', gap_tool_use_id: CALL })
    expect(row!.content).toMatch(/^\[capture gap\] The interrupt event of session /)
    expect(row!.content).toContain('sleep 40')
  }, 60_000)
})
