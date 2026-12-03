/**
 * D1755: the client's tags as a test. Claude Code starts some prompts with a
 * tag of its own (a task's notification, a subagent's report, and others it
 * frames as "not the user's"). Which of them the journal reads as the
 * client's (D1570) is catalogued here, over every recorded prompt and over
 * shapes cited from the client's builders, so that a new tag, or a new tail
 * on a known one, fails a test and never quietly becomes a turn the
 * developer typed (or hides one).
 *
 * Three assertions:
 *  1. every recorded `UserPromptSubmit` prompt of every fixture version
 *     leads with a tag that is in the table (or with none);
 *  2. every recorded prompt whose leading tag the table labels "client's,
 *     read" is read as the client's by `isClientEnvelope`, or is on the
 *     named list of exceptions, each with its reason;
 *  3. shapes built as the client's builders build them, each citing the
 *     binary's version and the builder's constants, are read as the
 *     client's.
 *
 * The binary's tag lists below are a committed constant with the version
 * they were read from: a reference for the next reader of a newer binary,
 * not a pin of any client version (no test runs or requires that version).
 */
import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { recordedSession, builtTaskNotifications, BUILT_NOTIFICATIONS_READ_FROM } from './journal/standins.js'
import { isClientEnvelope } from '../src/hooks/user-prompt-submit.js'
import { readTaskNotificationOf } from '../src/workflow-runs.js'

const FIXTURES = join(import.meta.dirname, 'fixtures', 'claude-code-hooks')

type Label =
  /** The client's own envelope, and the reader reads it whole (D1570). */
  | 'client-read'
  /** The developer's own words in the client's wrapper (D1668): never an envelope. */
  | 'developer'
  /** Not recorded as a prompt and not read: read as the developer's, a visible error and never a hidden one. */
  | 'unknown'

/** The table. `cross-session-message` and `teammate-message` stay "unknown":
 *  no recording shows how the client delivers them (no peer-message kind in
 *  this unit; recs-turns C2 waits on recordings). */
const LABELS: Record<string, Label> = {
  'task-notification': 'client-read',
  'agent-message': 'client-read',
  'cross-session-message': 'unknown',
  'teammate-message': 'unknown',
  // D1668: the developer's own wrappers.
  'pasted_content': 'developer',
  'bash-input': 'developer',
  'bash-stdout': 'developer',
  'bash-stderr': 'developer',
  'bash-exit-code': 'developer',
  'command-name': 'developer',
  'command-message': 'developer',
  'command-args': 'developer',
  'local-command-stdout': 'developer',
  'local-command-stderr': 'developer',
  'local-command-caveat': 'developer',
  'user-memory-input': 'developer',
}

/** The tag lists read from the Claude Code 2.1.333 binary (a string search,
 *  recs-turns F8): a reference, not a pin. `harnessEnvelopeTags` is the
 *  pattern of the client's control-tag neutralizer; `metaTags` are other
 *  wrappers it holds beside the developer's own; the rest are the lists the
 *  recommendation names. Every tag of them is in the table above or is
 *  "unknown" by default (a tag the journal has not seen as a prompt). */
export const BINARY_TAG_LISTS = {
  version: '2.1.333',
  harnessEnvelopeTags: ['task-notification', 'agent-message', 'teammate-message', 'cross-session-message', 'remote-review', 'slack-ping', 'slack-tag-message', 'tick', 'fetched-web-content', 'untrusted-widget-state', 'coordinator-relay', 'artifact-type-instructions', 'cowritten-artifact-html', 'artifact-file-content', 'artifact-origin-notes', 'artifact-stored-declaration'],
  metaTags: ['fork-boilerplate', 'ide_selection', 'ide_opened_file', 'terminal', 'browser', 'browser_instruction', 'post-tool-use-hook', 'channel', 'voice-call-talk'],
  developerWrappers: ['bash-input', 'bash-stdout', 'bash-stderr', 'bash-exit-code', 'local-command-stdout', 'local-command-stderr', 'local-command-caveat', 'command-name', 'command-message', 'command-args', 'user-memory-input'],
} as const

const labelOf = (tag: string): Label => LABELS[tag] ?? 'unknown'

/** The prompts that carry a "client's, read" tag and are not read as the
 *  client's, each with why. A key is `<version>/<file>:<line>`. Empty: all
 *  325 recorded prompts of the Claude Code fixtures lead as the table says, and every envelope among them reads as the client's. */
const EXCEPTIONS: Record<string, string> = {}

/** The tag a prompt leads with (after whitespace), or null for none. */
function leadingTag(prompt: string): string | null {
  return /^\s*<([A-Za-z][A-Za-z0-9_-]*)[\s>]/.exec(prompt)?.[1] ?? null
}

interface Recorded { where: string; prompt: string }
function recordedPrompts(): Recorded[] {
  const out: Recorded[] = []
  for (const version of readdirSync(FIXTURES).filter((d) => /^\d/.test(d)).sort()) {
    for (const f of readdirSync(join(FIXTURES, version)).filter((n) => n.endsWith('.ndjson')).sort()) {
      recordedSession(version, f).forEach((e, i) => {
        if (e['hook_event_name'] === 'UserPromptSubmit' && typeof e['prompt'] === 'string') out.push({ where: `${version}/${f}:${i + 1}`, prompt: e['prompt'] })
      })
    }
  }
  return out
}

describe('D1755: the catalogue of the client\'s tags', () => {
  const prompts = recordedPrompts()

  it('holds the recorded prompts of every fixture version', () => {
    expect(prompts.length, 'the fixtures hold recorded prompts').toBeGreaterThan(300)
    expect(new Set(prompts.map((p) => p.where.split('/')[0])).size, 'more than one client version').toBeGreaterThan(3)
  })

  it('1. every recorded prompt\'s leading tag is in the table', () => {
    const missing = prompts.flatMap((p) => { const t = leadingTag(p.prompt); return t !== null && !(t in LABELS) ? [`${p.where}: <${t}>`] : [] })
    expect(missing, 'a tag a client version starts a prompt with, that the table does not label').toEqual([])
  })

  it('2. every recorded prompt that leads with a "client\'s, read" tag is read as the client\'s, or is a named exception', () => {
    const unread: string[] = []
    let read = 0
    for (const p of prompts) {
      const t = leadingTag(p.prompt)
      if (t === null || labelOf(t) !== 'client-read') continue
      if (isClientEnvelope(p.prompt, readTaskNotificationOf)) { read++; expect(EXCEPTIONS[p.where], `${p.where} is read as the client's, so it is no exception`).toBeUndefined() } else if (!(p.where in EXCEPTIONS)) unread.push(`${p.where}: ${p.prompt.slice(0, 80)}`)
    }
    expect(unread, 'a recorded envelope of the client that the reader reads as the developer\'s').toEqual([])
    expect(read, 'the recordings hold envelopes').toBeGreaterThan(100)
    expect(Object.entries(EXCEPTIONS).filter(([w]) => !prompts.some((p) => p.where === w)), 'an exception that names no recorded prompt').toEqual([])
    for (const [where, why] of Object.entries(EXCEPTIONS)) expect(why.length, `${where} says why`).toBeGreaterThan(10)
  })

  it('a tag no recording shows, and the developer\'s wrappers, are never read as the client\'s envelope', () => {
    const named = new Set<string>([...BINARY_TAG_LISTS.harnessEnvelopeTags, ...BINARY_TAG_LISTS.metaTags, ...BINARY_TAG_LISTS.developerWrappers, ...Object.keys(LABELS)])
    for (const t of named) {
      if (labelOf(t) === 'client-read') continue
      expect(isClientEnvelope(`<${t}>\ntext\n</${t}>`, readTaskNotificationOf), `<${t}> reads as the developer's`).toBe(false)
    }
    // The table gives each tag of the binary's lists a label, "unknown" by default.
    for (const t of BINARY_TAG_LISTS.developerWrappers) expect(labelOf(t), `${t} is the developer's`).toBe('developer')
    expect(labelOf('cross-session-message')).toBe('unknown')
    expect(labelOf('teammate-message')).toBe('unknown')
    expect(labelOf('tick')).toBe('unknown')
  })

  describe('3. shapes built as the client\'s builders build them are read as the client\'s', () => {
    // Cited from the Claude Code binary's builders (BUILT_NOTIFICATIONS_READ_FROM,
    // BINARY_TAG_LISTS.version); the builders' constants are in
    // builtTaskNotifications' own comment (tests/journal/standins.ts).
    const built = builtTaskNotifications()
    it('cites the binary the shapes were read from', () => {
      expect(BUILT_NOTIFICATIONS_READ_FROM).toBe(BINARY_TAG_LISTS.version)
      expect(Object.keys(built), 'the worktree tail, the inPlace tail, a note of two lines, a failed summary of two lines, no usage line, a log watch\'s event').toHaveLength(7)
    })
    for (const [what, prompt] of Object.entries(built)) {
      it(`${what}: the client's`, () => {
        expect(isClientEnvelope(prompt, readTaskNotificationOf)).toBe(true)
        expect(isClientEnvelope(`${prompt}\n\n${prompt}`, readTaskNotificationOf), 'two of them joined').toBe(true)
        expect(isClientEnvelope(`${prompt}\nand what next?`, readTaskNotificationOf), 'the developer\'s words after it').toBe(false)
        expect(isClientEnvelope(`why?\n${prompt}`, readTaskNotificationOf), 'the developer\'s words before it').toBe(false)
      })
    }
    it('a notification that quotes its own closing tag inline is still the client\'s', () => {
      const prompt = built['an agent that ran in its own worktree']!
      expect(isClientEnvelope(prompt.replace('<result>done', '<result>it ends with </task-notification> in 2.1'), readTaskNotificationOf)).toBe(true)
    })
  })
})
