/**
 * The line beside a workflow's result (D496, D498 as D538 and D642 amend
 * it, D630), composed from a record of the run: pure, no I/O. The record is
 * read from the store by hooks/workflow-result.ts. Its rules are those of
 * the unit's one-page specification; where the rulings were silent, the
 * builder's picks are marked "choice N" where they are made, each for the
 * owner's read (the list is in the unit's report):
 *  (1) the cap outline's 400-character row was unreachable (the shortest
 *      such line is 615 characters); D695 made the row 620;
 *  (2) a live subagent reads "not yet ended", counted only when above 0;
 *  (3) the unavailable line names no run;
 *  (4) subagents in input order, oldest start first, workers after them,
 *      so workers give way first;
 *  (5) every worker counted, only those still going named;
 *  (6) a status other than "completed" shown, quoted, as the client's words;
 *  (7) the opened-before-/clear time in ISO UTC;
 *  (8) the rounding of the journal's down time (duration);
 *  (9) a relaunch whose replayed count cannot be known says so;
 *  (10) a subagent's label (the reader's choice, hooks/workflow-result.ts);
 *  (11) the client's stated error as its words, an unstated reason never;
 *  (12) the quoting rule (q);
 *  (13) "run not yet known" a count sentence outside the run's total.
 * Unit 11's stage 2 added, in the hook (hooks/user-prompt-submit.ts):
 *  (14) a result that arrives while the run's events wait for this build's
 *       door (the upgrade's window) gets the unavailable line; its replay
 *       closes the run and adds no gap (the agent was told then);
 *  (15) a prompt is read as one notification (unit 11's second fixes), so
 *       it gets one line;
 *  (16) a workflow's result whose launch the journal never saw gets the
 *       line of unseenLaunchLine, the run as the client's diagnostics name
 *       it and no counts (D497); one of another session's chain gets none.
 * Unit 16's fix round added:
 *  (17) the count under each brief takes at most BRIEF_COUNTS_LIMIT
 *       characters, the bound of D728 and D750; the rest counted.
 */
import { HOOK_CONTEXT_CAP } from './persistence/capture-constants.js'
import { prefixWithin } from './persistence/json-cut.js'
export const RESULT_LINE_LIMIT = 3000

export type LaneOutcome = 'summary' | 'no-summary' | 'no-stop' | 'live' | 'no-end'

export interface ResultLineSubagent {
  id: string
  label: string | null
  outcome: LaneOutcome
  toolCalls: number
  clientWords: string | null
  brief: { run: string; key: string | null; checkpoints: readonly number[] } | null
}

export interface ResultLineWorker {
  startedBy: string
  stillGoing: boolean
}

export interface ResultLineRun {
  journal: 'readable'
  run: string
  label: string | null
  openedBeforeClearAt: number | null
  /** D886: the run came into this session's line through a /branch (the
   *  fork it was carried into), not only /clears. */
  carriedByBranch?: boolean
  /** D1180: the run came into this session through a fork an event of its
   *  own named (D888), not through a /clear and not through a /branch. */
  carriedByEvent?: boolean
  status: string | null
  subagents: readonly ResultLineSubagent[]
  workers: readonly ResultLineWorker[]
  launches: number
  replayed: { replayed: number; ran: number } | null
  down: { seconds: number; lost: number } | null
  notYetKnown: number
}

export type ResultLineInput = ResultLineRun | { journal: 'unavailable' }

function codePointLength(s: string): number {
  return Array.from(s).length
}

function plural(n: number, word: string): string {
  return `${String(n)} ${word}${n === 1 ? '' : 's'}`
}

function pluralLength(n: number, word: string): number {
  return String(n).length + 1 + word.length + (n === 1 ? 0 : 1)
}

function normalizeLoneSurrogates(s: string): string {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 < s.length) {
        const d = s.charCodeAt(i + 1)
        if (d >= 0xdc00 && d <= 0xdfff) {
          out += s.slice(i, i + 2)
          i++
          continue
        }
      }
      out += '\uFFFD'
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += '\uFFFD'
    } else {
      out += s[i]
    }
  }
  return out
}

/** Choice 12: an input string as quoted text: lone surrogates to U+FFFD,
 *  control characters (and U+2028, U+2029) to spaces, `"` to `'`, at most
 *  100 code points (99 and an ellipsis). */
function q(s: string): string {
  let text = normalizeLoneSurrogates(s)
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  text = text.replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ')
  text = text.replace(/"/g, "'")

  const chars = Array.from(text)
  if (chars.length > 100) {
    chars.length = 99
    chars.push('\u2026')
  }

  return `"${chars.join('')}"`
}

/** A client's text quoted as the line quotes it (q), for a reader of the
 *  run that gives the same words (run-read.ts). */
export const quoteClientText = (s: string): string => q(s)

/** Choice 7: the moment the run was opened, in ISO UTC. */
function iso(t: number): string {
  return new Date(t * 1000).toISOString()
}

/** Choice 8: seconds under a minute (at least 1), minutes under an hour,
 *  then hours and minutes, each rounded to the nearest. */
function duration(seconds: number): string {
  const r = Math.round(seconds)
  if (r < 60) {
    return plural(Math.max(1, r), 'second')
  }

  const m = Math.round(seconds / 60)
  if (m < 60) {
    return plural(m, 'minute')
  }

  const h = Math.floor(m / 60)
  const mm = m % 60
  return plural(h, 'hour') + (mm > 0 ? ' ' + plural(mm, 'minute') : '')
}

function outcomeWords(outcome: LaneOutcome): string {
  switch (outcome) {
    case 'summary':
      return 'ended with a summary'
    case 'no-summary':
      return 'stopped leaving no summary'
    case 'no-stop':
      return 'ended without a stop event'
    case 'live':
      // Choice 2: a subagent still live reads "not yet ended".
      return 'not yet ended'
    case 'no-end':
      return 'no end recorded (from before 0.1.0-beta.5)'
  }
}

function checkpointText(checkpoints: readonly number[]): string {
  const sorted = Array.from(checkpoints).sort((a, b) => a - b)
  const distinct: number[] = []

  for (const value of sorted) {
    if (distinct.length === 0 || distinct[distinct.length - 1] !== value) {
      distinct.push(value)
    }
  }

  const count = distinct.length
  if (count === 0) {
    return 'writing no checkpoint'
  }
  if (count === 1) {
    return `writing checkpoint ${String(distinct[0])}`
  }
  if (count <= 5) {
    const last = distinct[count - 1]
    const first = distinct.slice(0, count - 1).join(', ')
    return `writing checkpoints ${first} and ${String(last)}`
  }

  const firstFive = distinct.slice(0, 5).join(', ')
  return `writing checkpoints ${firstFive} and ${count - 5} more`
}

function subagentMention(subagent: ResultLineSubagent): string {
  let text = q(subagent.id)

  if (subagent.label !== null) {
    text += ` (label ${q(subagent.label)})`
  }

  text += ' ' + outcomeWords(subagent.outcome)
  text +=
    ', ' +
    (subagent.toolCalls === 0
      ? 'its lane empty'
      : `${plural(subagent.toolCalls, 'tool call')} in its lane`)

  // Choice 11: only what the client stated, as its words.
  if (subagent.clientWords !== null) {
    text += `, the client stated ${q(subagent.clientWords)} (the client's words)`
  }

  if (subagent.brief !== null) {
    text += `, under the brief of the run ${q(subagent.brief.run)}`
    if (subagent.brief.key !== null) {
      text += ` and the key ${q(subagent.brief.key)}`
    }
    text += `, ${checkpointText(subagent.brief.checkpoints)} there`
  }

  return text
}

/** The characters the count under each brief takes at most (D549): the
 *  bound the owner kept for the packet's lines that never give way to
 *  other content (D728, D750), taken for the same kind of part here
 *  (builder's choice 17). Past it the remaining briefs are counted in one
 *  sentence. */
export const BRIEF_COUNTS_LIMIT = 1500

/**
 * D549 (and D538's clause on them): how many of the run's subagents worked
 * under a brief, one sentence per brief (its run and key), in the order
 * the subagents started; '' when none did. It sits among the counts, so it
 * stays when the line gives way and the named subagents are counted
 * instead (D538); bounded in characters (BRIEF_COUNTS_LIMIT), the briefs
 * past the bound counted in one sentence, so the line keeps under its
 * limit at any number of briefs.
 */
function underBriefCounts(subagents: readonly ResultLineSubagent[]): string {
  const briefs = new Map<string, { run: string; key: string | null; n: number }>()
  for (const s of subagents) {
    if (s.brief === null) continue
    const at = JSON.stringify([s.brief.run, s.brief.key])
    const seen = briefs.get(at)
    if (seen) seen.n++
    else briefs.set(at, { run: s.brief.run, key: s.brief.key, n: 1 })
  }
  const all = [...briefs.values()]
  const sentences = all.map((b) => ` ${plural(b.n, 'subagent')} worked under the brief of the run ${q(b.run)}${b.key !== null ? ` and the key ${q(b.key)}` : ''}.`)
  let out = ''
  let used = 0
  let kept = 0
  for (const sentence of sentences) {
    const length = codePointLength(sentence)
    if (used + length > BRIEF_COUNTS_LIMIT) break
    out += sentence
    used += length
    kept++
  }
  if (kept < all.length) {
    const rest = all.slice(kept)
    const under = rest.reduce((n, b) => n + b.n, 0)
    out += ` ${plural(rest.length, 'more brief')}, with ${plural(under, 'subagent')} under ${rest.length === 1 ? 'it' : 'them'}, ${rest.length === 1 ? 'is' : 'are'} not named here.`
  }
  return out
}

function workerMention(worker: ResultLineWorker): string {
  return `a worker of ${q(worker.startedBy)} is still going`
}

function restText(subagentsRemaining: number, workersRemaining: number): string {
  const pieces: string[] = []

  if (subagentsRemaining > 0) {
    pieces.push(plural(subagentsRemaining, 'subagent'))
  }
  if (workersRemaining > 0) {
    pieces.push(plural(workersRemaining, 'worker') + ' still going')
  }

  return pieces.join(' and ') + ' not named here'
}

function restTextLength(subagentsRemaining: number, workersRemaining: number): number {
  let length = 0

  if (subagentsRemaining > 0) {
    length += pluralLength(subagentsRemaining, 'subagent')
  }

  if (workersRemaining > 0) {
    if (length > 0) {
      length += 5
    }
    length += pluralLength(workersRemaining, 'worker') + 12
  }

  return length + 15
}

/**
 * The line beside a workflow's result whose launch the journal never saw
 * (D497: no workflow's result arrives with nothing beside it). Built only
 * from what the journal holds: the run as the client's diagnostics name it
 * (else the task the notification names), the launch not seen, and no
 * counts: with no launch, the journal cannot say which of the subagents it
 * saw were this run's (D573: it claims no count it cannot explain). The
 * label is unknown, unless the journal saw an earlier launch of the run
 * (`earlier`, a relaunch whose own launch it missed): then that launch's
 * label, where known, and the line says it is this launch it did not see.
 * A status other than "completed" as choice 6 gives it.
 */
export function unseenLaunchLine(input: { run: string | null; task: string; status: string | null; earlier?: { label: string | null } | null }): string {
  const earlier = input.run !== null ? input.earlier ?? null : null
  const label = earlier !== null && earlier.label !== null ? `label ${q(earlier.label)}` : 'label unknown'
  let line: string
  if (input.run === null) {
    line = `treecontext: the workflow result of the task ${q(input.task)} (${label}): the journal did not see its launch, so it cannot say which of the subagents it saw were this run's, and gives no counts.`
  } else if (earlier !== null) {
    line = `treecontext: workflow run ${q(input.run)} (${label}): the journal saw an earlier launch of this run but not this one, so it cannot say which of the subagents it saw were this launch's, and gives no counts.`
  } else {
    line = `treecontext: workflow run ${q(input.run)} (${label}): the journal did not see this run's launch, so it cannot say which of the subagents it saw were this run's, and gives no counts.`
  }
  if (input.status !== 'completed') {
    line += input.status === null ? ' The client gave its result no status.' : ` The client gave its result the status ${q(input.status)} (the client's words).`
  }
  return line
}

export function workflowResultLine(
  input: ResultLineInput,
  limit: number = RESULT_LINE_LIMIT
): string {
  if (input.journal === 'unavailable') {
    // Choice 3: no run named, no counts (D642, D588).
    return 'treecontext: the journal is unavailable; treecontext doctor says why.'
  }

  const run = input

  let prefix = `treecontext: workflow run ${q(run.run)} (${
    run.label === null ? 'label unknown' : `label ${q(run.label)}`
  })`

  if (run.openedBeforeClearAt !== null) {
    prefix += `, opened at ${iso(run.openedBeforeClearAt)} before this ${run.carriedByEvent === true ? 'session was forked' : `session's ${run.carriedByBranch === true ? '/branch' : '/clear'}`}`
  }

  let summary = 0
  let noSummary = 0
  let noStop = 0
  let live = 0
  let noEnd = 0

  for (const subagent of run.subagents) {
    switch (subagent.outcome) {
      case 'summary':
        summary++
        break
      case 'no-summary':
        noSummary++
        break
      case 'no-stop':
        noStop++
        break
      case 'live':
        live++
        break
      case 'no-end':
        noEnd++
        break
    }
  }

  const subagentCount = run.subagents.length
  prefix += `: ${plural(subagentCount, 'subagent')}, ${summary} ended with a summary, ${noSummary} stopped leaving no summary, ${noStop} ended without a stop event`
  // Choice 2: the live counted only when there are any.
  if (live > 0) {
    prefix += `, ${live} not yet ended`
  }
  // D1780: counted apart, only when there are any.
  if (noEnd > 0) {
    prefix += `, ${noEnd} with no end recorded (from before 0.1.0-beta.5)`
  }
  prefix += `; ${plural(run.workers.length, 'worker')} apart from them.`
  prefix += underBriefCounts(run.subagents)

  // Choice 6 (D679): a status other than "completed", as the client's words.
  if (run.status !== 'completed') {
    if (run.status === null) {
      prefix += ` The client gave its result no status.`
    } else {
      prefix += ` The client gave its result the status ${q(run.status)} (the client's words).`
    }
  }

  if (run.launches > 1) {
    // Choice 9: where the replayed count cannot be known, the line says so.
    if (run.replayed === null) {
      prefix += ` Launched ${run.launches} times; how many subagents were replayed is not known.`
    } else {
      const replayed = run.replayed.replayed
      const ran = run.replayed.ran
      prefix += ` Launched ${run.launches} times: ${plural(
        replayed,
        'subagent'
      )} ${replayed === 1 ? 'was' : 'were'} replayed and ${ran} ran.`
    }
  }

  if (run.down !== null) {
    prefix += ` The journal was down for ${duration(run.down.seconds)} during the run; `
    prefix += run.down.lost > 0
      ? `${plural(run.down.lost, 'event')} ${run.down.lost === 1 ? 'was' : 'were'} lost, marked as gaps in their lanes, so these counts may be short by what was lost.`
      : 'nothing was lost.'
  }

  // Choice 13: lanes whose run is not yet known, a count of their own
  // outside the run's total, as the run's read gives it (runLanes).
  if (run.notYetKnown > 0) {
    prefix += ` Lanes with their run not yet known, which may be this run's: ${run.notYetKnown}.`
  }

  const read = ` Read the run: treecontext_export with run ${q(
    run.run
  )}; one subagent's lane: treecontext_export with writer set to its id.`

  const mentions: string[] = []

  for (const subagent of run.subagents) {
    if (subagent.outcome !== 'summary' || subagent.brief !== null) {
      mentions.push(subagentMention(subagent))
    }
  }

  const subagentMentionCount = mentions.length

  // Choices 4 and 5: workers after the subagents, so they give way first;
  // every worker counted in the head, only those still going named.
  for (const worker of run.workers) {
    if (worker.stillGoing) {
      mentions.push(workerMention(worker))
    }
  }

  const mentionCount = mentions.length

  if (mentionCount === 0) {
    return prefix + read
  }

  const part8Prefix = ' Worth a look: '
  const part8PrefixLength = codePointLength(part8Prefix)
  const prefixLength = codePointLength(prefix)
  const readLength = codePointLength(read)

  const mentionLengths = mentions.map(codePointLength)

  let allMentionsLength = 0
  for (const length of mentionLengths) {
    allMentionsLength += length
  }
  allMentionsLength += 2 * (mentionCount - 1)

  const fullLineLength =
    prefixLength + part8PrefixLength + allMentionsLength + 1 + readLength

  if (fullLineLength < limit) {
    return prefix + part8Prefix + mentions.join('; ') + '.' + read
  }

  const workerMentionCount = mentionCount - subagentMentionCount

  let bestK: number | null = null
  let sumFirstK = 0

  for (let k = 0; k < mentionCount; k++) {
    if (k > 0) {
      sumFirstK += mentionLengths[k - 1]!
    }

    const joinedLength = k === 0 ? 0 : sumFirstK + 2 * k

    let subagentsRemaining: number
    let workersRemaining: number

    if (k <= subagentMentionCount) {
      subagentsRemaining = subagentMentionCount - k
      workersRemaining = workerMentionCount
    } else {
      subagentsRemaining = 0
      workersRemaining = workerMentionCount - (k - subagentMentionCount)
    }

    const restLength = restTextLength(subagentsRemaining, workersRemaining)
    const candidateLength =
      prefixLength + part8PrefixLength + joinedLength + restLength + 1 + readLength

    if (candidateLength < limit) {
      bestK = k
    }
  }

  const chosenK = bestK === null ? 0 : bestK

  const named = mentions.slice(0, chosenK).join('; ')

  let subagentsRemaining: number
  let workersRemaining: number

  if (chosenK <= subagentMentionCount) {
    subagentsRemaining = subagentMentionCount - chosenK
    workersRemaining = workerMentionCount
  } else {
    subagentsRemaining = 0
    workersRemaining = workerMentionCount - (chosenK - subagentMentionCount)
  }

  let body = named
  if (chosenK > 0) {
    body += '; '
  }
  body += restText(subagentsRemaining, workersRemaining)

  return prefix + part8Prefix + body + '.' + read
}

export const UNAVAILABLE_RESULT_LINE = workflowResultLine({ journal: 'unavailable' })

/**
 * The prompt hook's whole added context under the client's cap on one
 * hook's injection (HOOK_CONTEXT_CAP, D325, the cap every hooks-door
 * injection keeps to): since only one notification is read per prompt,
 * callers pass at most one line; if the joined text still exceeds the
 * cap, it is truncated to `HOOK_CONTEXT_CAP - 1` with an ellipsis so
 * output never exceeds the cap.
 */
export function fitResultLines(lines: readonly string[]): string {
  const whole = lines.join('\n')
  return whole.length <= HOOK_CONTEXT_CAP ? whole : `${prefixWithin(whole, HOOK_CONTEXT_CAP - 1)}…`
}
