/**
 * The line beside a workflow's result (D496, D497, D498 as D538 and D642
 * amend it, D630), composed by a pure function. These tests are its
 * specification's examples (the page of build4, prompt.md), the cap's edges
 * at the outline's rows, and properties over generated runs, checked by
 * parsing the line rather than by a second copy of the composition:
 *  - under the limit (code points), one line, deterministic, input untouched;
 *  - the counts are the run's own and add up to its total;
 *  - a subagent that ended with a summary and worked under no brief is never
 *    named; every other subagent (and every worker still going) is named
 *    once or counted, never both, the named a prefix of the list;
 *  - the give-way: the line with everything named when it is under the
 *    limit, else the most mentions that keep it under, workers before
 *    subagents giving way, the fixed parts never.
 *
 * Run against a candidate dropped at src/workflow-result-line.ts:
 *   npx vitest run tests/workflow-result-line.test.ts
 */
import { describe, it, expect } from 'vitest'
import {
  workflowResultLine, unseenLaunchLine, RESULT_LINE_LIMIT, BRIEF_COUNTS_LIMIT,
  type ResultLineRun, type ResultLineSubagent, type ResultLineWorker, type LaneOutcome,
} from '../src/workflow-result-line.js'

// ── Helpers ─────────────────────────────────────────────────────────

const cp = (s: string): number => [...s].length

function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v)
  }
  return o
}

function sub(id: string, outcome: LaneOutcome, o: Partial<ResultLineSubagent> = {}): ResultLineSubagent {
  return { id, label: null, outcome, toolCalls: 0, clientWords: null, brief: null, ...o }
}

function runOf(o: Partial<ResultLineRun> & { run: string; subagents: ResultLineSubagent[] }): ResultLineRun {
  return {
    journal: 'readable', label: null, openedBeforeClearAt: null, status: 'completed', workers: [], launches: 1,
    replayed: null, down: null, notYetKnown: 0, ...o,
  }
}

/** The candidate, on a deeply frozen input, called twice (purity). */
function line(input: ResultLineRun | { journal: 'unavailable' }, limit?: number): string {
  const frozen = deepFreeze(structuredClone(input))
  const a = limit === undefined ? workflowResultLine(frozen) : workflowResultLine(frozen, limit)
  const b = limit === undefined ? workflowResultLine(frozen) : workflowResultLine(frozen, limit)
  expect(b).toBe(a)
  return a
}

const READ = (r: string): string =>
  ` Read the run: treecontext_export with run "${r}"; one subagent's lane: treecontext_export with writer set to its id.`

const UNAVAILABLE = 'treecontext: the journal is unavailable; treecontext doctor says why.'

// ── The page's worked examples ──────────────────────────────────────

describe('the line beside a workflow result: worked examples', () => {
  it('1. one subagent, ended with a summary (the outline row 1|1|0)', () => {
    expect(line(runOf({ run: 'r7', subagents: [sub('a1', 'summary')] }))).toBe(
      'treecontext: workflow run "r7" (label unknown): 1 subagent, 1 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + READ('r7'))
  })

  it('2. three subagents, two with a summary and one without a stop (the outline row 3|2|1)', () => {
    expect(line(runOf({
      run: 'r7', label: 'audit the login flow',
      subagents: [sub('agent-a', 'summary'), sub('agent-b', 'summary'), sub('agent-c', 'no-stop')],
    }))).toBe(
      'treecontext: workflow run "r7" (label "audit the login flow"): 3 subagents, 2 ended with a summary, 0 stopped leaving no summary, 1 ended without a stop event; 0 workers apart from them.'
      + ' Worth a look: "agent-c" ended without a stop event, its lane empty.' + READ('r7'))
  })

  it('3. a relaunched run of 68 subagents with a brief and workers (D498\'s scenario)', () => {
    const subagents = [
      sub('agent-a01', 'summary'),
      sub('agent-a03', 'no-summary', { label: 'reviewer', toolCalls: 12 }),
      sub('agent-a05', 'no-summary', { toolCalls: 3 }),
      sub('agent-a07', 'no-stop', { toolCalls: 5, brief: { run: 'r2', key: 'login-form', checkpoints: [4, 3] } }),
      sub('agent-a41', 'no-stop'),
      sub('agent-a42', 'no-stop', { toolCalls: 2 }),
      sub('agent-a43', 'no-stop', { toolCalls: 1 }),
      ...Array.from({ length: 61 }, (_, i) => sub(`agent-b${String(i + 1).padStart(2, '0')}`, 'summary')),
    ]
    const workers: ResultLineWorker[] = [{ startedBy: 'agent-a12', stillGoing: true }, { startedBy: 'agent-a20', stillGoing: false }]
    const got = line(runOf({ run: 'r7', launches: 2, replayed: { replayed: 60, ran: 4 }, subagents, workers }))
    expect(got).toBe(
      'treecontext: workflow run "r7" (label unknown): 68 subagents, 62 ended with a summary, 2 stopped leaving no summary, 4 ended without a stop event; 2 workers apart from them.'
      + ' 1 subagent worked under the brief of the run "r2" and the key "login-form".'
      + ' Launched 2 times: 60 subagents were replayed and 4 ran.'
      + ' Worth a look: "agent-a03" (label "reviewer") stopped leaving no summary, 12 tool calls in its lane;'
      + ' "agent-a05" stopped leaving no summary, 3 tool calls in its lane;'
      + ' "agent-a07" ended without a stop event, 5 tool calls in its lane, under the brief of the run "r2" and the key "login-form", writing checkpoints 3 and 4 there;'
      + ' "agent-a41" ended without a stop event, its lane empty;'
      + ' "agent-a42" ended without a stop event, 2 tool calls in its lane;'
      + ' "agent-a43" ended without a stop event, 1 tool call in its lane;'
      + ' a worker of "agent-a12" is still going.' + READ('r7'))
    expect(got).not.toContain('agent-a01')
    expect(got).not.toContain('agent-a20')
  })

  it('4. a run opened before this session\'s /clear', () => {
    expect(line(runOf({
      run: 'r7', label: 'audit the login flow', openedBeforeClearAt: 1795096920,
      subagents: [sub('a1', 'summary'), sub('a2', 'summary'), sub('a3', 'summary')],
    }))).toBe(
      'treecontext: workflow run "r7" (label "audit the login flow"), opened at 2026-11-19T14:02:00.000Z before this session\'s /clear: 3 subagents, 3 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + READ('r7'))
  })

  it('4b. a run opened before this session was forked by an event (D1180), not before a /clear', () => {
    const got = line(runOf({
      run: 'r7', label: 'audit the login flow', openedBeforeClearAt: 1795096920, carriedByEvent: true,
      subagents: [sub('a1', 'summary')],
    }))
    expect(got).toContain(', opened at 2026-11-19T14:02:00.000Z before this session was forked: ')
    expect(got).not.toContain('/clear')
  })

  const sixtyFour = Array.from({ length: 64 }, (_, i) => sub(`s${String(i + 1).padStart(2, '0')}`, 'summary'))

  it('5. the journal was down and nothing was lost', () => {
    expect(line(runOf({ run: 'r7', subagents: sixtyFour, down: { seconds: 240, lost: 0 } }))).toBe(
      'treecontext: workflow run "r7" (label unknown): 64 subagents, 64 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + ' The journal was down for 4 minutes during the run; nothing was lost.' + READ('r7'))
  })

  it('6. the journal was down and something was lost', () => {
    expect(line(runOf({ run: 'r7', subagents: sixtyFour, down: { seconds: 5400, lost: 3 } }))).toBe(
      'treecontext: workflow run "r7" (label unknown): 64 subagents, 64 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + ' The journal was down for 1 hour 30 minutes during the run; 3 events were lost, marked as gaps in their lanes, so these counts may be short by what was lost.' + READ('r7'))
  })

  it('7. the journal is unavailable: that alone, no counts, whatever the limit', () => {
    expect(line({ journal: 'unavailable' })).toBe(UNAVAILABLE)
    expect(line({ journal: 'unavailable' }, 10)).toBe(UNAVAILABLE)
    expect(UNAVAILABLE).not.toMatch(/\d/)
  })

  it('8. a status not "completed", a subagent not yet ended, lanes whose run is not yet known', () => {
    expect(line(runOf({
      run: 'wf_1', label: 'nightly', status: 'failed', notYetKnown: 2,
      subagents: [sub('x1', 'summary'), sub('x2', 'live', { label: 'scan', toolCalls: 4 })],
    }))).toBe(
      'treecontext: workflow run "wf_1" (label "nightly"): 2 subagents, 1 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event, 1 not yet ended; 0 workers apart from them.'
      + ' The client gave its result the status "failed" (the client\'s words).'
      + ' Lanes with their run not yet known, which may be this run\'s: 2.'
      + ' Worth a look: "x2" (label "scan") not yet ended, 4 tool calls in its lane.' + READ('wf_1'))
  })

  it('9. no status; relaunches with and without what was replayed', () => {
    const head = 'treecontext: workflow run "r3" (label unknown): 1 subagent, 1 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
    expect(line(runOf({ run: 'r3', status: null, launches: 3, subagents: [sub('q1', 'summary')] }))).toBe(
      head + ' The client gave its result no status. Launched 3 times; how many subagents were replayed is not known.' + READ('r3'))
    expect(line(runOf({ run: 'r3', launches: 2, replayed: { replayed: 1, ran: 0 }, subagents: [sub('q1', 'summary')] }))).toBe(
      head + ' Launched 2 times: 1 subagent was replayed and 0 ran.' + READ('r3'))
    expect(line(runOf({ run: 'r3', launches: 1, replayed: { replayed: 5, ran: 5 }, subagents: [sub('q1', 'summary')] }))).toBe(head + READ('r3'))
  })

  it('10. quotes, newlines, the client\'s words and a long value', () => {
    expect(line(runOf({
      run: 'r10', label: 'night "audit"\nphase 2',
      subagents: [sub('agent-z', 'no-stop', { clientWords: 'API Error: 529 {"type":"overloaded_error"}' })],
      workers: [{ startedBy: 'w'.repeat(150), stillGoing: true }],
    }))).toBe(
      'treecontext: workflow run "r10" (label "night \'audit\' phase 2"): 1 subagent, 0 ended with a summary, 0 stopped leaving no summary, 1 ended without a stop event; 1 worker apart from them.'
      + ' Worth a look: "agent-z" ended without a stop event, its lane empty, the client stated "API Error: 529 {\'type\':\'overloaded_error\'}" (the client\'s words);'
      + ` a worker of "${'w'.repeat(99)}…" is still going.` + READ('r10'))
  })

  it('11. briefed subagents that ended with a summary are named, with their checkpoints', () => {
    expect(line(runOf({
      run: 'r11',
      subagents: [
        sub('b1', 'summary', { toolCalls: 7, brief: { run: 'r2', key: null, checkpoints: [9, 3, 4, 3, 12, 5, 7, 8] } }),
        sub('b2', 'summary', { brief: { run: 'r2', key: 'k', checkpoints: [] } }),
        sub('b3', 'summary', { toolCalls: 1, brief: { run: 'r2', key: 'k', checkpoints: [6] } }),
        sub('b4', 'summary'),
      ],
    }))).toBe(
      'treecontext: workflow run "r11" (label unknown): 4 subagents, 4 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + ' 1 subagent worked under the brief of the run "r2". 2 subagents worked under the brief of the run "r2" and the key "k".'
      + ' Worth a look: "b1" ended with a summary, 7 tool calls in its lane, under the brief of the run "r2", writing checkpoints 3, 4, 5, 7, 8 and 2 more there;'
      + ' "b2" ended with a summary, its lane empty, under the brief of the run "r2" and the key "k", writing no checkpoint there;'
      + ' "b3" ended with a summary, 1 tool call in its lane, under the brief of the run "r2" and the key "k", writing checkpoint 6 there.' + READ('r11'))
  })

  it('12. every fixed part at once, in order', () => {
    expect(line(runOf({
      run: 'r5', label: 'fix', openedBeforeClearAt: 1795096920, status: 'killed', launches: 2, replayed: { replayed: 2, ran: 1 },
      down: { seconds: 30, lost: 0 }, notYetKnown: 1,
      subagents: [sub('c1', 'summary'), sub('c2', 'summary'), sub('c3', 'no-summary', { toolCalls: 9 })],
    }))).toBe(
      'treecontext: workflow run "r5" (label "fix"), opened at 2026-11-19T14:02:00.000Z before this session\'s /clear: 3 subagents, 2 ended with a summary, 1 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.'
      + ' The client gave its result the status "killed" (the client\'s words).'
      + ' Launched 2 times: 2 subagents were replayed and 1 ran.'
      + ' The journal was down for 30 seconds during the run; nothing was lost.'
      + ' Lanes with their run not yet known, which may be this run\'s: 1.'
      + ' Worth a look: "c3" stopped leaving no summary, 9 tool calls in its lane.' + READ('r5'))
  })

  it('13. giving way under a small limit: workers first, then subagents from the end; the fixed parts never', () => {
    const input = runOf({
      run: 'r9',
      subagents: [sub('s1', 'summary'), sub('s2', 'no-stop'), sub('s3', 'no-summary', { toolCalls: 2 }), sub('s4', 'no-stop', { toolCalls: 1 })],
      workers: [{ startedBy: 's1', stillGoing: true }],
    })
    const HEAD = 'treecontext: workflow run "r9" (label unknown): 4 subagents, 1 ended with a summary, 1 stopped leaving no summary, 2 ended without a stop event; 1 worker apart from them. Worth a look: '
    const e = ['"s2" ended without a stop event, its lane empty', '"s3" stopped leaving no summary, 2 tool calls in its lane', '"s4" ended without a stop event, 1 tool call in its lane', 'a worker of "s1" is still going']
    const L = [
      HEAD + '3 subagents and 1 worker still going not named here.' + READ('r9'),
      HEAD + e[0] + '; 2 subagents and 1 worker still going not named here.' + READ('r9'),
      HEAD + e.slice(0, 2).join('; ') + '; 1 subagent and 1 worker still going not named here.' + READ('r9'),
      HEAD + e.slice(0, 3).join('; ') + '; 1 worker still going not named here.' + READ('r9'),
      HEAD + e.join('; ') + '.' + READ('r9'),
    ]
    expect(L.map(cp)).toEqual([352, 401, 459, 502, 498])
    const want: Array<[number | undefined, number]> = [
      [undefined, 4], [3000, 4], [499, 4], [498, 2], [460, 2], [459, 1], [402, 1], [401, 0], [353, 0], [352, 0], [10, 0],
    ]
    for (const [limit, k] of want) expect(line(input, limit), `limit ${String(limit)}`).toBe(L[k])
  })
})

// ── The q rule, the durations, the checkpoints ──────────────────────

describe('the line beside a workflow result: text values and words', () => {
  const head = (label: string): string => line(runOf({ run: 'r', label, subagents: [] })).split(': 0 subagents')[0]!

  it('quotes a value whole up to 100 characters and cuts past it with an ellipsis', () => {
    expect(head('w'.repeat(100))).toBe(`treecontext: workflow run "r" (label "${'w'.repeat(100)}")`)
    expect(head('w'.repeat(101))).toBe(`treecontext: workflow run "r" (label "${'w'.repeat(99)}…")`)
    expect(head('😀'.repeat(101))).toBe(`treecontext: workflow run "r" (label "${'😀'.repeat(99)}…")`)
    expect(head('😀'.repeat(100))).toBe(`treecontext: workflow run "r" (label "${'😀'.repeat(100)}")`)
  })

  it('replaces lone surrogates, control characters and line separators, and turns double quotes into single', () => {
    expect(head('\uD800x')).toBe('treecontext: workflow run "r" (label "\uFFFDx")')
    expect(head('x\uDC00')).toBe('treecontext: workflow run "r" (label "x\uFFFD")')
    expect(head('a\tb\rc\u0000d\u007fe\u2028f\u2029g')).toBe('treecontext: workflow run "r" (label "a b c d e f g")')
    // D1860: the breaks past the first 32 codes, and the marks no reader sees.
    expect(head('a\u0085b\u202Ec\u2066d\u200Be\uFEFFf')).toBe('treecontext: workflow run "r" (label "a b c d e f")')
    expect(head('back\\slash "q"')).toBe('treecontext: workflow run "r" (label "back\\slash \'q\'")')
    expect(head('')).toBe('treecontext: workflow run "r" (label "")')
  })

  it('cuts after cleaning, so a cleaned value is counted as written', () => {
    expect(head('\n'.repeat(100) + 'x')).toBe(`treecontext: workflow run "r" (label "${' '.repeat(99)}…")`)
  })

  it('says how long the journal was down in seconds, minutes and hours', () => {
    const table: Array<[number, string]> = [
      [0, '1 second'], [0.4, '1 second'], [1, '1 second'], [30, '30 seconds'], [59.4, '59 seconds'], [59.5, '1 minute'],
      [90, '2 minutes'], [240, '4 minutes'], [3569, '59 minutes'], [3570, '1 hour'], [5400, '1 hour 30 minutes'], [7200, '2 hours'], [7260, '2 hours 1 minute'],
    ]
    for (const [seconds, words] of table) {
      expect(line(runOf({ run: 'r', subagents: [], down: { seconds, lost: 0 } })), String(seconds))
        .toContain(` The journal was down for ${words} during the run; nothing was lost.`)
    }
  })

  it('lists checkpoints distinct and ascending without sorting the input, and counts past five', () => {
    const named = (checkpoints: number[]): string =>
      line(runOf({ run: 'r', subagents: [sub('b', 'summary', { brief: { run: 'r2', key: null, checkpoints } })] }))
    expect(named([4, 3])).toContain(', writing checkpoints 3 and 4 there.')
    expect(named([5, 3, 4])).toContain(', writing checkpoints 3, 4 and 5 there.')
    expect(named([10, 2, 1, 1])).toContain(', writing checkpoints 1, 2 and 10 there.')
    expect(named([1, 2, 3, 4, 5])).toContain(', writing checkpoints 1, 2, 3, 4 and 5 there.')
    expect(named([6, 5, 4, 3, 2, 1])).toContain(', writing checkpoints 1, 2, 3, 4, 5 and 1 more there.')
    expect(named([7, 7])).toContain(', writing checkpoint 7 there.')
    expect(named([0])).toContain(', writing checkpoint 0 there.')
  })

  it('a status word is the client\'s, quoted; "completed" alone says nothing', () => {
    expect(line(runOf({ run: 'r', status: 'Completed', subagents: [] }))).toContain(' The client gave its result the status "Completed" (the client\'s words).')
    expect(line(runOf({ run: 'r', status: '', subagents: [] }))).toContain(' The client gave its result the status "" (the client\'s words).')
    expect(line(runOf({ run: 'r', status: 'completed', subagents: [] }))).not.toContain('status')
  })

  it('a run with no subagent at all still gets its counts and the reading line', () => {
    expect(line(runOf({ run: 'r0', subagents: [] }))).toBe(
      'treecontext: workflow run "r0" (label unknown): 0 subagents, 0 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 0 workers apart from them.' + READ('r0'))
  })

  it('the default limit is 3000', () => {
    expect(RESULT_LINE_LIMIT).toBe(3000)
  })
})

// ── The cap's edges at the outline's rows (D498 as D642 has it, D630) ─

describe('the line beside a workflow result: where naming every subagent would take 620, 2999, 3000 and 3001 characters', () => {
  // The outline's first row says 400; five subagents named with an id, a
  // label and what their lanes hold cannot be put in 400 characters beside
  // the head and the reading line (615 at the least), so the row's meaning,
  // well under the limit, is held at 620.
  const head = (n: number): string =>
    `treecontext: workflow run "r7" (label unknown): 1000 subagents, ${1000 - n} ended with a summary, 0 stopped leaving no summary, ${n} ended without a stop event; 0 workers apart from them. Worth a look: `
  const id = (i: number): string => `a${String(i + 1).padStart(3, '0')}`
  const mention = (i: number, pad: number): string => `"${id(i)}" (label "${'x'.repeat(pad)}") ended without a stop event, its lane empty`
  const composed = (n: number, pads: number[], k: number): string => {
    const named = pads.slice(0, k).map((p, i) => mention(i, p))
    if (k === n) return head(n) + named.join('; ') + '.' + READ('r7')
    const rest = n - k
    return head(n) + named.join('; ') + (k > 0 ? '; ' : '') + `${rest} subagent${rest === 1 ? '' : 's'} not named here.` + READ('r7')
  }
  const padsFor = (n: number, full: number): number[] => {
    const extra = full - cp(composed(n, Array.from({ length: n }, () => 0), n))
    return Array.from({ length: n }, (_, i) => Math.floor(extra / n) + (i < extra % n ? 1 : 0))
  }
  const inputFor = (n: number, pads: number[]): ResultLineRun => runOf({
    run: 'r7',
    subagents: [
      ...pads.map((p, i) => sub(id(i), 'no-stop', { label: 'x'.repeat(p) })),
      ...Array.from({ length: 1000 - n }, (_, i) => sub(`s${String(i + 1).padStart(4, '0')}`, 'summary')),
    ],
  })

  const rows: Array<{ full: number; n: number; named: number; length: number }> = [
    { full: 620, n: 5, named: 5, length: 620 },
    { full: 2999, n: 40, named: 40, length: 2999 },
    { full: 3000, n: 41, named: 40, length: 2962 },
    { full: 3001, n: 41, named: 40, length: 2963 },
  ]
  for (const row of rows) {
    it(`full ${row.full}: ${row.named} of ${row.n} named, ${row.n - row.named} counted, ${row.length} characters`, () => {
      const pads = padsFor(row.n, row.full)
      expect(cp(composed(row.n, pads, row.n))).toBe(row.full)
      const got = line(inputFor(row.n, pads))
      expect(got).toBe(composed(row.n, pads, row.named))
      expect(cp(got)).toBe(row.length)
      expect(cp(got)).toBeLessThan(3000)
      if (row.named < row.n) expect(cp(composed(row.n, pads, row.named + 1))).toBeGreaterThanOrEqual(3000)
    })
  }
})

// ── Properties over generated runs ──────────────────────────────────

/** A small seeded generator, so a failure is reproducible by its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32 }
}

/** Values the generator puts in labels, words and briefs: quotes, newlines,
 *  emoji, long text; never a `;` (the parse below splits on "; ") and never
 *  a quote-wrapped id. */
const LABELS: Array<string | null> = [null, null, 'reviewer', 'a "q"', 'x\ny', 'é😀', 'L'.repeat(130), '', 'tab\there']
const WORDS: Array<string | null> = [null, null, null, 'API Error: 529', 'say "no"', 'M'.repeat(140)]
const STATUSES: Array<string | null> = ['completed', 'completed', 'completed', null, 'failed', 'killed "x"']
const OUTCOMES: LaneOutcome[] = ['summary', 'summary', 'summary', 'no-summary', 'no-stop', 'live']

function generate(r: () => number): { input: ResultLineRun; limit: number | undefined } {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
  const big = r() < 0.15
  const n = big ? 100 + Math.floor(r() * 400) : Math.floor(r() * 30)
  const briefP = r() < 0.5 ? 0 : r() * 0.3
  const subagents: ResultLineSubagent[] = Array.from({ length: n }, (_, i) => sub(`g${i}`, pick(OUTCOMES), {
    label: pick(LABELS), toolCalls: r() < 0.3 ? 0 : Math.floor(r() * 3000), clientWords: pick(WORDS),
    brief: r() < briefP ? { run: pick(['r2', 'login-rework', 'B'.repeat(120)]), key: pick([null, 'login-form', 'k']), checkpoints: Array.from({ length: Math.floor(r() * 9) }, () => Math.floor(r() * 20)) } : null,
  }))
  const workers: ResultLineWorker[] = Array.from({ length: Math.floor(r() * (big ? 40 : 4)) }, () => ({ startedBy: `w-${Math.floor(r() * 50)}`, stillGoing: r() < 0.5 }))
  const launches = r() < 0.7 ? 1 : 1 + Math.floor(r() * 4)
  const input = runOf({
    run: pick(['r7', 'wf_a286fd37-9a9', 'R'.repeat(130)]), label: pick(LABELS),
    openedBeforeClearAt: r() < 0.3 ? Math.floor(r() * 2e9) : null, status: pick(STATUSES), subagents, workers, launches,
    replayed: r() < 0.5 ? { replayed: Math.floor(r() * 100), ran: Math.floor(r() * 100) } : null,
    down: r() < 0.3 ? { seconds: r() * 20000, lost: r() < 0.5 ? Math.floor(r() * 50) + 1 : 0 } : null, notYetKnown: r() < 0.3 ? Math.floor(r() * 5) : 0,
  })
  const limit = r() < 0.6 ? undefined : 200 + Math.floor(r() * 3000)
  return { input, limit }
}

/** The spec's q, for the values the properties look for in the line. */
function q(s: string): string {
  const c = s
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
    // The spec's step 2, its set widened by D1860 to every control, format and separator character.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/"/g, "'")
  const cps = [...c]
  return `"${cps.length > 100 ? cps.slice(0, 99).join('') + '…' : c}"`
}

const restText = (s: number, w: number): string =>
  [s > 0 ? `${s} subagent${s === 1 ? '' : 's'}` : null, w > 0 ? `${w} worker${w === 1 ? '' : 's'} still going` : null]
    .filter((x) => x !== null).join(' and ') + ' not named here'

interface Parsed { before: string; mentions: string[]; rest: { s: number; w: number } | null }

/** Split a line into what precedes "Worth a look", the mentions named and
 *  the count of those not named. */
function parse(text: string, run: string): Parsed {
  const read = ` Read the run: treecontext_export with run ${q(run)}; one subagent's lane: treecontext_export with writer set to its id.`
  expect(text.endsWith(read), 'the reading line closes the line').toBe(true)
  const body = text.slice(0, text.length - read.length)
  const at = body.indexOf(' Worth a look: ')
  if (at < 0) return { before: body, mentions: [], rest: null }
  expect(body.endsWith('.')).toBe(true)
  const pieces = body.slice(at + ' Worth a look: '.length, -1).split('; ')
  const last = pieces[pieces.length - 1]!
  const m = /^(?:(\d+) subagents?)?(?: and )?(?:(\d+) workers? still going)? not named here$/.exec(last)
  if (m) {
    pieces.pop()
    return { before: body.slice(0, at), mentions: pieces, rest: { s: Number(m[1] ?? 0), w: Number(m[2] ?? 0) } }
  }
  return { before: body.slice(0, at), mentions: pieces, rest: null }
}

describe('the line beside a workflow result: properties over generated runs', () => {
  const SEEDS = 1500

  it('is one line, under the limit, and its fixed parts are the run\'s own', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { input, limit } = generate(rng(seed))
      const got = line(input, limit)
      const tag = `seed ${seed}`
      expect(got, tag).not.toMatch(/[\n\r\u2028\u2029]/)
      if (limit === undefined) expect(cp(got), tag).toBeLessThan(RESULT_LINE_LIMIT)
      const p = parse(got, input.run)
      const count = (o: LaneOutcome): number => input.subagents.filter((s) => s.outcome === o).length
      const live = count('live')
      const W = input.workers.length
      const counts = `: ${input.subagents.length} subagent${input.subagents.length === 1 ? '' : 's'}, ${count('summary')} ended with a summary, ${count('no-summary')} stopped leaving no summary, ${count('no-stop')} ended without a stop event`
        + (live > 0 ? `, ${live} not yet ended` : '') + `; ${W} worker${W === 1 ? '' : 's'} apart from them.`
      expect(p.before, tag).toContain(counts)
      expect(count('summary') + count('no-summary') + count('no-stop') + live, tag).toBe(input.subagents.length)
      const opened = input.openedBeforeClearAt !== null ? `, opened at ${new Date(input.openedBeforeClearAt * 1000).toISOString()} before this session's /clear` : ''
      expect(p.before.startsWith(`treecontext: workflow run ${q(input.run)} (${input.label === null ? 'label unknown' : `label ${q(input.label)}`})${opened}${counts}`), tag).toBe(true)
      // The fixed sentences, in order, never given way.
      const tail = p.before.slice(p.before.indexOf(counts) + counts.length)
      const status = input.status === 'completed' ? '' : input.status === null ? ' The client gave its result no status.' : ` The client gave its result the status ${q(input.status)} (the client's words).`
      const relaunch = input.launches <= 1 ? '' : input.replayed === null ? ` Launched ${input.launches} times; how many subagents were replayed is not known.`
        : ` Launched ${input.launches} times: ${input.replayed.replayed} subagent${input.replayed.replayed === 1 ? ' was' : 's were'} replayed and ${input.replayed.ran} ran.`
      const down = input.down === null ? '' : ' The journal was down for '
      const nyk = input.notYetKnown > 0 ? ` Lanes with their run not yet known, which may be this run's: ${input.notYetKnown}.` : ''
      // D549: how many worked under each brief, in the order they started.
      const briefs: Array<{ at: string; text: string; n: number }> = []
      for (const s of input.subagents) {
        if (s.brief === null) continue
        const at = `${s.brief.run}\0${String(s.brief.key)}`
        const seen = briefs.find((b) => b.at === at)
        if (seen) seen.n++
        else briefs.push({ at, text: `the brief of the run ${q(s.brief.run)}${s.brief.key !== null ? ` and the key ${q(s.brief.key)}` : ''}`, n: 1 })
      }
      const underBriefs = briefs.map((b) => ` ${b.n} subagent${b.n === 1 ? '' : 's'} worked under ${b.text}.`).join('')
      expect(tail.startsWith(underBriefs + status + relaunch + down), tag).toBe(true)
      expect(tail.endsWith(nyk), tag).toBe(true)
      if (input.down !== null) expect(tail, tag).toContain(input.down.lost > 0 ? `${input.down.lost} event${input.down.lost === 1 ? ' was' : 's were'} lost, marked as gaps in their lanes, so these counts may be short by what was lost.` : 'nothing was lost.')
    }
  })

  it('names every subagent worth a look once or counts it, never both, and never names one that ended with a summary under no brief', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { input, limit } = generate(rng(seed))
      const got = line(input, limit)
      const tag = `seed ${seed}`
      const p = parse(got, input.run)
      const worth = input.subagents.filter((s) => s.outcome !== 'summary' || s.brief !== null)
      const going = input.workers.filter((w) => w.stillGoing)
      const M = worth.length + going.length
      // The named are a prefix of the mentions: subagents in order, then workers.
      const k = p.mentions.length
      for (let i = 0; i < k; i++) {
        if (i < worth.length) expect(p.mentions[i]!.startsWith(`${q(worth[i]!.id)} `), `${tag} mention ${i}`).toBe(true)
        else expect(p.mentions[i], `${tag} mention ${i}`).toBe(`a worker of ${q(going[i - worth.length]!.startedBy)} is still going`)
      }
      if (k === M) expect(p.rest, tag).toBeNull()
      else {
        expect(p.rest, tag).not.toBeNull()
        expect(p.rest!.s, tag).toBe(Math.max(0, worth.length - k))
        expect(p.rest!.w, tag).toBe(going.length - Math.max(0, k - worth.length))
      }
      if (M === 0) expect(got, tag).not.toContain(' Worth a look: ')
      // Never named twice; the counted never named.
      for (const [i, s] of worth.entries()) {
        const times = got.split(`${q(s.id)} `).length - 1
        expect(times, `${tag} ${s.id}`).toBe(i < k ? 1 : 0)
      }
      for (const s of input.subagents) if (s.outcome === 'summary' && s.brief === null) expect(got, `${tag} ${s.id}`).not.toContain(q(s.id))
    }
  })

  it('gives way only as far as it must: the whole when it is under the limit, else the most mentions that keep it under', () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { input, limit } = generate(rng(seed))
      const cap = limit ?? RESULT_LINE_LIMIT
      const got = line(input, limit)
      const whole = line(input, Number.POSITIVE_INFINITY)
      const tag = `seed ${seed}`
      const pw = parse(whole, input.run)
      const pg = parse(got, input.run)
      expect(pw.rest, `${tag}: nothing gives way without a limit`).toBeNull()
      expect(pg.before, tag).toBe(pw.before)
      const M = pw.mentions.length
      if (cp(whole) < cap || M === 0) { expect(got, tag).toBe(whole); continue }
      expect(got, `${tag}: exactly the limit, or past it, gives way`).not.toBe(whole)
      const worthCount = input.subagents.filter((s) => s.outcome !== 'summary' || s.brief !== null).length
      const k = pg.mentions.length
      expect(pg.mentions, tag).toEqual(pw.mentions.slice(0, k))
      // The line with k named, composed from the whole line's own mentions,
      // is what was returned; with k + 1 named it would not be under.
      const read = whole.slice(pw.before.length + (M > 0 ? ' Worth a look: '.length + pw.mentions.join('; ').length + 1 : 0))
      const withK = (j: number): string => pw.before + ' Worth a look: ' + pw.mentions.slice(0, j).join('; ') + (j > 0 ? '; ' : '')
        + restText(Math.max(0, worthCount - j), (M - worthCount) - Math.max(0, j - worthCount)) + '.' + read
      expect(got, tag).toBe(withK(k))
      // Under the limit, unless nothing fits and line(0) stands anyway.
      expect(cp(got) < cap || k === 0, tag).toBe(true)
      if (k + 1 < M) expect(cp(withK(k + 1)), tag).toBeGreaterThanOrEqual(cap)
    }
  })

  it('stays under 3000 characters for runs of many subagents with long values (best effort at scale)', () => {
    const r = rng(4242)
    for (let i = 0; i < 20; i++) {
      const n = 500 + Math.floor(r() * 1500)
      const input = runOf({
        run: 'R'.repeat(200), label: '"'.repeat(200), openedBeforeClearAt: 1795096920, status: 'S'.repeat(300), launches: 5,
        replayed: { replayed: 123456, ran: 654321 }, down: { seconds: 1e7, lost: 99999 }, notYetKnown: 99999,
        subagents: Array.from({ length: n }, (_, j) => sub(`g${j}`, j % 2 === 0 ? 'no-stop' : 'summary', {
          label: 'L'.repeat(300), clientWords: 'E\n'.repeat(200), toolCalls: 123456,
          brief: j % 3 === 0 ? { run: 'B'.repeat(300), key: 'K'.repeat(300), checkpoints: Array.from({ length: 50 }, (_, c) => c * 1000) } : null,
        })),
        workers: Array.from({ length: 300 }, (_, j) => ({ startedBy: 'W'.repeat(300) + j, stillGoing: true })),
      })
      const got = line(input)
      expect(cp(got)).toBeLessThan(3000)
      expect(got).not.toMatch(/\n/)
      const p = parse(got, input.run)
      expect(p.rest).not.toBeNull()
    }
  })
})

describe('the line beside a workflow\'s result whose launch the journal never saw (D497)', () => {
  it('names the run as the client\'s diagnostics name it, the label unknown, the launch not seen, and no counts', () => {
    expect(unseenLaunchLine({ run: 'wf_b9a66a20-bbb', task: 'wvbosk537', status: 'completed' })).toBe(
      'treecontext: workflow run "wf_b9a66a20-bbb" (label unknown): the journal did not see this run\'s launch, so it cannot say which of the subagents it saw were this run\'s, and gives no counts.')
  })

  it('with no run id in the diagnostics, names the task; a status other than completed is the client\'s words', () => {
    expect(unseenLaunchLine({ run: null, task: 'wvbosk537', status: 'failed' })).toBe(
      'treecontext: the workflow result of the task "wvbosk537" (label unknown): the journal did not see its launch, so it cannot say which of the subagents it saw were this run\'s, and gives no counts.'
      + ' The client gave its result the status "failed" (the client\'s words).')
    expect(unseenLaunchLine({ run: 'r', task: 't', status: null })).toMatch(/ The client gave its result no status\.$/)
  })

  it('a relaunch whose own launch was not seen: the label of the launch the journal saw, and this launch not seen; with no run id, no earlier launch is claimed', () => {
    expect(unseenLaunchLine({ run: 'wf_37c65fb5-40a', task: 'wx', status: 'completed', earlier: { label: 'wrel21' } })).toBe(
      'treecontext: workflow run "wf_37c65fb5-40a" (label "wrel21"): the journal saw an earlier launch of this run but not this one, so it cannot say which of the subagents it saw were this launch\'s, and gives no counts.')
    expect(unseenLaunchLine({ run: 'r', task: 'wx', status: 'completed', earlier: { label: null } })).toMatch(/^treecontext: workflow run "r" \(label unknown\): the journal saw an earlier launch of this run but not this one,/)
    expect(unseenLaunchLine({ run: null, task: 'wx', status: 'completed', earlier: { label: 'l' } })).toBe(unseenLaunchLine({ run: null, task: 'wx', status: 'completed' }))
  })

  it('quotes and cuts the client\'s text as the line does, and stays one line under the limit', () => {
    const long = `a"b\n${'x'.repeat(5000)}`
    const line = unseenLaunchLine({ run: long, task: long, status: long })
    expect(line).not.toContain('\n')
    expect(line).toContain(`"a'b ${'x'.repeat(95)}…"`)
    expect(cp(line)).toBeLessThan(RESULT_LINE_LIMIT)
    expect(line.match(/(label unknown)/g)).toHaveLength(1)
    expect(line).not.toMatch(/\d+ subagents?/)
  })
})

describe('the workers clause beside the count under each brief (units 16 and 18 together)', () => {
  it('the workers follow the subagent count they stand apart from, then the count under each brief, then the worker still going is named', () => {
    const out = line(runOf({
      run: 'wf_both',
      subagents: [
        sub('agent-a1', 'summary', { brief: { run: 'login-rework', key: 'login-form', checkpoints: [3] } }),
        sub('agent-a2', 'summary'),
      ],
      workers: [{ startedBy: 'agent-a2', stillGoing: true }, { startedBy: 'agent-a2', stillGoing: false }],
    }))
    const counts = out.indexOf(': 2 subagents, 2 ended with a summary, 0 stopped leaving no summary, 0 ended without a stop event; 2 workers apart from them.')
    const brief = out.indexOf(' 1 subagent worked under the brief of the run "login-rework" and the key "login-form".')
    const going = out.indexOf('a worker of "agent-a2" is still going')
    expect(counts).toBeGreaterThan(-1)
    expect(brief).toBeGreaterThan(counts)
    expect(going).toBeGreaterThan(brief)
  })
})

describe('the count under each brief is bounded as the line\'s other fixed parts are (D549, the bound of D728 and D750)', () => {
  const briefed = (n: number, len: number): ResultLineSubagent[] => Array.from({ length: n }, (_, i) =>
    sub(`agent-b${i}`, 'summary', { brief: { run: `R${i}-`.padEnd(len, 'r'), key: `K${i}-`.padEnd(len, 'k'), checkpoints: [] } }))

  it('40 briefs with names past the quoting cut keep the line under the limit, the briefs past the bound counted in one sentence', () => {
    const out = line(runOf({ run: 'wf_many', subagents: briefed(40, 150) }))
    expect(cp(out)).toBeLessThan(RESULT_LINE_LIMIT)
    const named = out.match(/ \d+ subagents? worked under the brief of the run /g) ?? []
    expect(named.length).toBeGreaterThan(0)
    expect(named.length).toBeLessThan(40)
    expect(out).toContain(` ${40 - named.length} more briefs, with ${40 - named.length} subagents under them, are not named here.`)
    // The sentences the bound keeps take at most its characters.
    const at = out.indexOf(' 1 subagent worked under')
    const end = out.indexOf(' more briefs, with ')
    expect(cp(out.slice(at, end))).toBeLessThanOrEqual(BRIEF_COUNTS_LIMIT)
  })

  it('a handful of briefs is named whole, with no counting sentence', () => {
    const out = line(runOf({ run: 'wf_few', subagents: [...briefed(3, 10), ...briefed(1, 10)] }))
    expect(out).toContain(' 2 subagents worked under the brief of the run "R0-rrrrrrr" and the key "K0-kkkkkkk".')
    expect(out).not.toContain('more brief')
  })

  it('at every number of briefs from 1 to 120 at the longest names, the line stays under the limit', () => {
    for (let n = 1; n <= 120; n += 7) expect(cp(line(runOf({ run: 'wf', subagents: briefed(n, 150) }))), `${n} briefs`).toBeLessThan(RESULT_LINE_LIMIT)
  })
})
