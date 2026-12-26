/**
 * Another tool's hook that changes what treecontext's tools answer (D1895 to
 * D1897, the second sentence of D1877's ruling). Claude Code only.
 *
 * Claude Code lets a hook of any tool put a text of its own in place of an
 * MCP tool's answer, or refuse the call. Capture is not touched by either:
 * treecontext's own event carries the whole answer. But the agent is given
 * something else, and nothing told the developer.
 *
 * Judged from what the client reports, never from a hook's name, command or
 * matcher: a call's PostToolUse carries the answer treecontext gave, and the
 * PostToolBatch after it carries what the model was given.
 *  - replaced: what the model was given is under half as long as the answer
 *    AND does not hold the answer's first 200 characters. Both, because
 *    Claude Code itself files an answer over 50,000 characters away and gives
 *    the model its first 2 KB: a length alone reads that as another tool's
 *    work (tests/fixtures/claude-code-hooks/2.1.358/large-answers-set-aside.ndjson).
 *  - refused: the call has no event of its own, and what the model was given
 *    opens with the client's words for a hook's refusal,
 *    `PreToolUse:<tool> hook error:`. A permission rule and auto mode are
 *    worded otherwise and are never counted.
 *
 * Not seen: a hook that keeps the head of the answer or over half of its
 * length, a rewritten input, a call a hook answers `ask` for in a headless
 * run, a call refused under words a later client changes. A miss is
 * acceptable, a false alarm is not.
 *
 * Kept in the store's own `store_config`, a row per sign and tool, no table
 * and no journal row. treecontext never edits, moves or disables the hook.
 */
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { JUDGED_TOOL } from './door-tools.js'
import { composeToolText } from './hooks/tool-entry.js'
import { FULL_TAIL_SEPARATOR } from './persistence/capture-constants.js'
import { isoMoment, printedName, PRINTED_NAME_CHARS } from './packet-limit.js'

/** How much of the answer's head what the model was given must hold for the
 *  answer to count as delivered. */
export const ANSWER_HEAD_CHARS = 200
/** Sightings before anything is said. */
export const SIGHTINGS_BEFORE_TOLD = 2
/** How long after the last sighting doctor still says it. */
export const SIGHTING_WINDOW_SECS = 7 * 86_400
/** The most characters of a refusal's text kept and shown. */
export const REFUSAL_WORDS_CHARS = 300

export type OtherHookSign = 'replaced' | 'refused'
export interface OtherHookSighting {
  sign: OtherHookSign
  /** The tool, without treecontext's prefix: status, query, export, insert. */
  tool: string
  /** The server's key in the tool's name (`mcp__<server>__`): the developer's to choose. */
  server: string
  /** Replaced: the characters treecontext answered and the characters the model was given. */
  answered?: number
  given?: number
  /** Refused: the client's words. */
  words?: string
}
/** What the store holds of one sign on one tool. */
export interface HeldSighting extends OtherHookSighting { n: number; first: number; last: number }

/** A captured call as staging holds it. */
export interface OwnRow { content: string; preview_len: number | null }

/** The answer in a captured call's entry, or null where the entry does not
 *  hold it whole and exactly (a shielded answer, whose pointer is
 *  treecontext's own). Found by the call's own input, never by looking for
 *  the word "Output:", which an input may hold as well. */
function answerIn(row: OwnRow, toolName: string, toolInput: unknown): string | null {
  const input = composeToolText(toolInput)
  const tailed = row.preview_len !== null
  const text = tailed ? row.content.slice(row.preview_len! + FULL_TAIL_SEPARATOR.length + 2) : row.content
  const head = `${tailed ? '' : `Tool: ${toolName}\n`}${input === '' ? '' : `Input:\n${input}\n`}Output:\n`
  return text.startsWith(head) ? text.slice(head.length) : null
}

/** What one PostToolBatch event shows of other tools' hooks. `own` is each
 *  call's own captured row, by the client's id for it. A subagent's batch
 *  shows nothing: only the main agent's calls are judged. */
export function sightingsOf(batch: Record<string, unknown>, own: (callId: string) => OwnRow | undefined): OtherHookSighting[] {
  if (batch['agent_id'] !== undefined || !Array.isArray(batch['tool_calls'])) return []
  const out: OtherHookSighting[] = []
  for (const c of batch['tool_calls'] as unknown[]) {
    if (c === null || typeof c !== 'object') continue
    const { tool_name: name, tool_input: input, tool_response: response, tool_use_id: id } = c as Record<string, unknown>
    const m = typeof name === 'string' ? JUDGED_TOOL.exec(name) : null
    if (m === null || typeof id !== 'string') continue
    const at = { tool: m[2]!, server: m[1]! }
    // Nothing said of what the model was given; a blank text is something said.
    if (response === undefined) continue
    const given = composeToolText(response)
    const row = own(id)
    if (row === undefined) {
      if (given.startsWith(`PreToolUse:${String(name)} hook error:`)) out.push({ sign: 'refused', ...at, words: given.trim().slice(0, REFUSAL_WORDS_CHARS) })
      continue
    }
    const answer = answerIn(row, String(name), input)
    if (answer === null || given.length * 2 >= answer.length || given.includes(answer.slice(0, ANSWER_HEAD_CHARS))) continue
    out.push({ sign: 'replaced', ...at, answered: answer.length, given: given.length })
  }
  return out
}

// ── The record ───────────────────────────────────────────────────────

export const OTHER_HOOK_PREFIX = 'other_hook:'
interface Prepared { all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown }
interface Handle { prepare(sql: string): Prepared }

/** Keep a sighting: one statement, so two hooks at once lose no count and
 *  nothing is read before it is written. A sighting later than the window
 *  after the last one starts the record anew. */
export function noteOtherHook(db: Handle, s: OtherHookSighting, at: number): void {
  db.prepare(
    `INSERT INTO store_config (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = CASE
       WHEN json_extract(value, '$.last') < json_extract(excluded.value, '$.last') - ${SIGHTING_WINDOW_SECS} THEN excluded.value
       ELSE json_set(CASE WHEN json_extract(value, '$.last') > json_extract(excluded.value, '$.last') THEN value ELSE excluded.value END,
         '$.n', json_extract(value, '$.n') + 1,
         '$.first', min(json_extract(value, '$.first'), json_extract(excluded.value, '$.first')),
         '$.last', max(json_extract(value, '$.last'), json_extract(excluded.value, '$.last'))) END`,
  ).run(`${OTHER_HOOK_PREFIX}${s.sign}:${s.tool}`, JSON.stringify({ ...s, n: 1, first: at, last: at }))
}

/** What the store holds within the window, newest first; empty until there
 *  are enough sightings to speak of. */
export function readOtherHooks(db: Handle, now: number): HeldSighting[] {
  const held = (db.prepare('SELECT value FROM store_config WHERE key LIKE ?').all(`${OTHER_HOOK_PREFIX}%`) as Array<{ value: string }>)
    .map((r) => JSON.parse(r.value) as HeldSighting)
    .filter((s) => s.last > now - SIGHTING_WINDOW_SECS)
    .sort((a, b) => b.last - a.last)
  return held.reduce((n, s) => n + s.n, 0) < SIGHTINGS_BEFORE_TOLD ? [] : held
}

// ── The words ────────────────────────────────────────────────────────

const toolsOf = (held: HeldSighting[]): string => held.map((s) => s.tool).sort().join(', ')
const timesOf = (held: HeldSighting[]): string => {
  const n = held.reduce((sum, s) => sum + s.n, 0)
  return `${toolsOf(held)}; ${n} time${n === 1 ? '' : 's'} since ${isoMoment(Math.min(...held.map((s) => s.first)))}, last ${isoMoment(held[0]!.last)}`
}
const bySign = (held: HeldSighting[], sign: OtherHookSign): HeldSighting[] => held.filter((s) => s.sign === sign)

/** The line a session start shows the developer, once on a machine. It
 *  quotes nothing another tool wrote. */
export function otherHooksLine(held: HeldSighting[]): string {
  const [replaced, refused] = [bySign(held, 'replaced'), bySign(held, 'refused')]
  const seen = [
    ...(replaced.length > 0 ? [`another tool's hook appears to change what treecontext's tools answer before Claude reads it (${toolsOf(replaced)})`] : []),
    ...(refused.length > 0 ? [`a hook refuses treecontext's calls (${toolsOf(refused)})`] : []),
  ].join(', and ')
  return `treecontext: ${seen}. Capture goes on. Run \`treecontext doctor\` in this project: it says what was seen and how to choose between the two. This is said once on this machine.`
}

/** The two matchers the row gives: for a hook on every tool, and for one on a list of tools. */
export const matchersPast = (server: string): { every: string; list: string } => ({
  every: `^(?!mcp__${server}__)`, list: `^(Bash|mcp__(?!${server}__).*)$`,
})

/** Doctor's row: what was seen, then the choice. */
export function otherHooksRow(held: HeldSighting[]): { detail: string; fix: string } | null {
  if (held.length === 0) return null
  const [replaced, refused] = [bySign(held, 'replaced'), bySign(held, 'refused')]
  const said: string[] = []
  if (replaced.length > 0) {
    const s = replaced[0]!
    said.push(`Claude was given another text in place of treecontext's answer (${timesOf(replaced)}): at the last one ${s.given} characters for the ${s.answered} treecontext answered, its beginning not among them. `
      + 'A PostToolUse hook of another tool is the likely cause; Claude Code reports the difference and not whose hook it was. The journal holds the whole answer')
  }
  if (refused.length > 0) {
    said.push(`a hook refused treecontext's calls (${timesOf(refused)}); Claude Code's words at the last one: "${printedName(refused[0]!.words, REFUSAL_WORDS_CHARS).replaceAll('"', "'")}". `
      + 'Capture goes on, but a note whose insert was refused is not in the journal as a note')
  }
  const last = held[0]!.last
  said.push(`If you have changed the hook since ${isoMoment(last)}, nothing more is needed: this row leaves by itself after ${isoMoment(last + SIGHTING_WINDOW_SECS)}`)
  const { every, list } = matchersPast(printedName(held[0]!.server, PRINTED_NAME_CHARS))
  const costs = [
    ...(replaced.length > 0 ? ['Claude makes an extra call, or several, to read an answer the other hook cut'] : []),
    ...(refused.length > 0 ? ['the calls it refuses stay refused'] : []),
  ].join(', and ')
  const fix = [
    'The developer chooses; an agent that reads this shows it and changes nothing. To find the hook, type /hooks in Claude Code: it names the settings file or the plugin each one comes from. Start a new session after a change.',
    `1. Keep both: do nothing. The cost: ${costs}.`,
    `2. treecontext's answers whole. A hook in a settings file: change its matcher so that it passes over treecontext's tools (no matcher or * becomes ${every} and a list such as ^(Bash|mcp__.*)$ becomes ${list}); to undo, put the old matcher back. `
      + 'A plugin\'s hook: claude plugin disable <plugin> turns off all of that plugin; to undo, claude plugin enable <plugin>. A hook in managed settings: you cannot edit it, only whoever manages them can.',
    '3. The other tool, without treecontext in Claude Code: treecontext uninstall --agent claude (the journal is kept); to undo, treecontext install --agent claude.',
  ].join('\n            ')
  return { detail: said.join('. '), fix }
}

// ── Told once on a machine ───────────────────────────────────────────

/** The file whose being there says the line was told on this machine. */
export const toldMarkPath = (home: string = homedir()): string => join(home, '.treecontext', 'other-hooks-told')

/** A session Claude Code runs with nobody reading its messages
 *  (`claude -p`). Any other value, or none, is an open session. */
export const isHeadlessStart = (env: NodeJS.ProcessEnv = process.env): boolean => env['CLAUDE_CODE_ENTRYPOINT'] === 'sdk-cli'

/** The line for this start, or null: taken by creating the mark, so of two
 *  starts at once one says it. Where the mark cannot be written nothing is
 *  said, since it would be said at every start; doctor still says it. */
export function takeOtherHooksLine(db: Handle, now: number, mark: string = toldMarkPath()): string | null {
  if (isHeadlessStart() || existsSync(mark)) return null
  const held = readOtherHooks(db, now)
  if (held.length === 0) return null
  try {
    mkdirSync(dirname(mark), { recursive: true })
    writeFileSync(mark, `${isoMoment(now)}\n`, { flag: 'wx' })
  } catch { return null }
  return otherHooksLine(held)
}
