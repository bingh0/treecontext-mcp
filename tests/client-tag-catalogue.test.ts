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
 *     read" is read by `promptKindOf` as the kind its tag's origin stages
 *     (the client's envelope, or D1767 another Claude session's message),
 *     or is on the named list of exceptions, each with its reason;
 *  3. shapes built as the client's builders build them, each citing the
 *     binary's version and the builder's constants, are read as the
 *     client's.
 *
 * The binary's tag lists below are a committed constant with the version
 * they were read from: a reference for the next reader of a newer binary,
 * not a pin of any client version (no test runs or requires that version).
 *
 * D1767: the "client's, read" tags are the source's table (door-tools.ts
 * PROMPT_TAGS, which the prompt hook's scan and the hit line read): the
 * labels below are written here by hand and held equal to it, tag and
 * origin, so neither moves alone.
 */
import { describe, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { recordedSession, builtTaskNotifications, BUILT_NOTIFICATIONS_READ_FROM } from './journal/standins.js'
import { isClientEnvelope, promptKindOf } from '../src/hooks/user-prompt-submit.js'
import { PROMPT_TAGS, TASK_TYPES_WITHOUT_TASK_ID, clientNotificationWithoutTaskIdOf } from '../src/door-tools.js'
import { CLIENT_ENVELOPE_KIND, PEER_MESSAGE_KIND } from '../src/persistence/capture-marks.js'
import { readTaskNotificationOf } from '../src/workflow-runs.js'

const FIXTURES = join(import.meta.dirname, 'fixtures', 'claude-code-hooks')

type Label =
  /** The client's own envelope, and the reader reads it whole (D1570). */
  | 'client-read'
  /** The developer's own words in the client's wrapper (D1668): never an envelope. */
  | 'developer'
  /** Not recorded as a prompt and not read: read as the developer's, a visible error and never a hidden one. */
  | 'unknown'

/** The table. D1767: `cross-session-message` is "client's, read" on its
 *  recorded shape (Claude Code 2.1.335, cross-session-message-receiver
 *  and -2), staged as another session's message; `teammate-message` stays
 *  "unknown": no recording shows how the client delivers it (the teammate
 *  feature is turned on by Claude Code's server, not on the machine that
 *  recorded), so it is the developer's until one does. */
const LABELS: Record<string, Label> = {
  'task-notification': 'client-read',
  'agent-message': 'client-read',
  'cross-session-message': 'client-read',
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

/** The kind each "client's, read" tag is staged with (D1570, D1767). */
const KIND_OF: Record<string, string> = {
  'task-notification': CLIENT_ENVELOPE_KIND,
  'agent-message': CLIENT_ENVELOPE_KIND,
  'cross-session-message': PEER_MESSAGE_KIND,
}

/** The prompts that carry a "client's, read" tag and are not read as the
 *  client's, each with why. A key is `<version>/<file>:<line>`. Empty: all
 *  341 recorded prompts of the Claude Code fixtures (at D1767) lead as the table says,
 *  and every envelope and peer message among them reads as its tag's kind. */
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

  it('D1767: the table\'s "client\'s, read" tags are the source\'s table, each staged as its origin says', () => {
    expect(PROMPT_TAGS.map((t) => t.tag).sort()).toEqual(Object.keys(LABELS).filter((t) => labelOf(t) === 'client-read').sort())
    for (const t of PROMPT_TAGS) expect(t.origin === 'peer' ? PEER_MESSAGE_KIND : CLIENT_ENVELOPE_KIND, t.tag).toBe(KIND_OF[t.tag])
    // No recorded tag of the client's says what follows a closing tag.
    for (const t of PROMPT_TAGS) expect(t.frames, t.tag).toEqual([])
  })

  it('1. every recorded prompt\'s leading tag is in the table', () => {
    const missing = prompts.flatMap((p) => { const t = leadingTag(p.prompt); return t !== null && !(t in LABELS) ? [`${p.where}: <${t}>`] : [] })
    expect(missing, 'a tag a client version starts a prompt with, that the table does not label').toEqual([])
  })

  it('2. every recorded prompt that leads with a "client\'s, read" tag is read as its tag\'s kind, or is a named exception', () => {
    const unread: string[] = []
    let read = 0
    const peers: string[] = []
    for (const p of prompts) {
      const t = leadingTag(p.prompt)
      if (t === null || labelOf(t) !== 'client-read') continue
      if (promptKindOf(p.prompt, readTaskNotificationOf) === KIND_OF[t]) {
        read++
        if (t === 'cross-session-message') peers.push(p.where)
        expect(EXCEPTIONS[p.where], `${p.where} is read as its tag's kind, so it is no exception`).toBeUndefined()
      } else if (!(p.where in EXCEPTIONS)) unread.push(`${p.where}: ${p.prompt.slice(0, 80)}`)
    }
    expect(unread, 'a recorded envelope of the client, or a peer message, that the reader reads as the developer\'s').toEqual([])
    expect(read, 'the recordings hold envelopes').toBeGreaterThan(100)
    // D1767: the five recorded peer messages, idle and busy, two recordings.
    expect(peers).toEqual([
      '2.1.335/cross-session-message-receiver-2.ndjson:3', '2.1.335/cross-session-message-receiver-2.ndjson:12', '2.1.335/cross-session-message-receiver-2.ndjson:13',
      '2.1.335/cross-session-message-receiver.ndjson:3', '2.1.335/cross-session-message-receiver.ndjson:12',
    ])
    expect(Object.entries(EXCEPTIONS).filter(([w]) => !prompts.some((p) => p.where === w)), 'an exception that names no recorded prompt').toEqual([])
    for (const [where, why] of Object.entries(EXCEPTIONS)) expect(why.length, `${where} says why`).toBeGreaterThan(10)
  })

  it('a tag no recording shows, and the developer\'s wrappers, are never read as the client\'s envelope', () => {
    const named = new Set<string>([...BINARY_TAG_LISTS.harnessEnvelopeTags, ...BINARY_TAG_LISTS.metaTags, ...BINARY_TAG_LISTS.developerWrappers, ...Object.keys(LABELS)])
    for (const t of named) {
      if (labelOf(t) === 'client-read') continue
      expect(promptKindOf(`<${t}>\ntext\n</${t}>`, readTaskNotificationOf), `<${t}> reads as the developer's`).toBeNull()
    }
    // The table gives each tag of the binary's lists a label, "unknown" by default.
    for (const t of BINARY_TAG_LISTS.developerWrappers) expect(labelOf(t), `${t} is the developer's`).toBe('developer')
    expect(labelOf('cross-session-message')).toBe('client-read')
    expect(labelOf('teammate-message')).toBe('unknown')
    expect(labelOf('tick')).toBe('unknown')
  })

  it('D1767: a teammate\'s message, not recorded, stays the developer\'s, even in a peer message\'s own shape', () => {
    // The ruling: "until a recording exists, they stay yours". The shape is
    // the recorded cross-session one with the tag changed, never a guess at
    // the teammate's own.
    const shaped = '<teammate-message from="uds:/tmp/cc-socks/1.sock" from-name="lead" from-mode="prompting">\nrun the import check\n</teammate-message>'
    for (const t of [shaped, '<teammate-message>\nrun the import check\n</teammate-message>']) {
      expect(promptKindOf(t, readTaskNotificationOf), t).toBeNull()
    }
  })

  describe('3. shapes built as the client\'s builders build them are read as the client\'s', () => {
    // Cited from the Claude Code binary's builders (BUILT_NOTIFICATIONS_READ_FROM,
    // BINARY_TAG_LISTS.version); the builders' constants are in
    // builtTaskNotifications' own comment (tests/journal/standins.ts).
    const built = builtTaskNotifications()
    it('cites the binary the shapes were read from', () => {
      expect(BUILT_NOTIFICATIONS_READ_FROM).toBe(BINARY_TAG_LISTS.version)
      expect(Object.keys(built), 'the worktree tail, the inPlace tail, a note of two lines, a failed summary of two lines, no usage line, a log watch\'s event (two); D1774, with no task id: a log watch\'s event (two), an artifact watch, a call left running, the queued remote notices, an artifact\'s auto-reply').toHaveLength(13)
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

  describe('D1774: a notification with no task id is the client\'s only in its builder\'s shapes', () => {
    const built = builtTaskNotifications()
    const watch = built['a log watch\'s event with no watch id']!
    const artifact = built['an artifact watch that ended']!
    it('every task type the builder gives one with no task id is read, and every shape of them is built here', () => {
      for (const t of TASK_TYPES_WITHOUT_TASK_ID) {
        expect(isClientEnvelope(`<task-notification>\n<task-type>${t}</task-type>\n<summary>s</summary>\n</task-notification>`, readTaskNotificationOf), t).toBe(true)
      }
      const shaped = Object.values(built).map((p) => /^<task-notification>(?:\n<tool-use-id>[^<]*<\/tool-use-id>)?\n<task-type>([^<]*)<\/task-type>/.exec(p)?.[1]).filter((t) => t !== undefined)
      expect(shaped.length, 'built shapes with a task type').toBeGreaterThanOrEqual(4)
      for (const t of shaped) expect(TASK_TYPES_WITHOUT_TASK_ID, t).toContain(t)
    })
    // A developer who types the tags, or text in a shape no builder writes:
    // the developer's (D1570), never hidden.
    const near: Array<[string, string]> = [
      ['a task type no builder gives one with no task id', artifact.replace('artifact-watch-lifecycle', 'local_bash')],
      ['a task type the developer made up', artifact.replace('artifact-watch-lifecycle', 'my-own-type')],
      ['the fields out of the builder\'s order', artifact.replace('<task-type>artifact-watch-lifecycle</task-type>\n<summary>Stopped watching the release notes (signed out)</summary>', '<summary>Stopped watching the release notes (signed out)</summary>\n<task-type>artifact-watch-lifecycle</task-type>')],
      ['a summary alone that is no log watch\'s', watch.replace('Monitor event: "watch the log"', 'please read the log')],
      ['a log watch\'s summary with no event', watch.replace('<event>ERROR connection refused</event>', 'ERROR connection refused')],
      ['a log watch\'s summary beside a status', watch.replace('<summary>', '<status>completed</status>\n<summary>')],
      ['a log watch\'s summary not closed by its quote', watch.replace('watch the log"', 'watch the log')],
      ['a log watch\'s summary that is only its lead', watch.replace('Monitor event: "watch the log"', 'Monitor event: "')],
      // A head field after the matched head (review N1, the gate's three
      // shapes): out of the builder's order, though each prefix is in order.
      ['a tool-use id after the task type', '<task-notification>\n<task-type>tool_call</task-type>\n<tool-use-id>t</tool-use-id>\n</task-notification>'],
      ['a status after a log watch\'s summary, then its event', '<task-notification>\n<summary>Monitor event: "a"</summary>\n<status>completed</status>\n<event>e</event>\n</task-notification>'],
      ['a task type after a log watch\'s summary, then its event', watch.replace('</summary>\n', '</summary>\n<task-type>tool_call</task-type>\n')],
      ['text right after the head, on the same line', artifact.replace('</summary>\n<event>', '</summary> and mine\n<event>')],
      ['no head at all, a body only', '<task-notification>\nplease review this\n</task-notification>'],
      ['an empty notification', '<task-notification>\n</task-notification>'],
    ]
    for (const [what, prompt] of near) {
      it(`${what}: the developer's`, () => {
        expect(prompt, 'the shape was changed').not.toBe(artifact)
        expect(prompt, 'the shape was changed').not.toBe(watch)
        expect(promptKindOf(prompt, readTaskNotificationOf)).toBeNull()
        expect(clientNotificationWithoutTaskIdOf(prompt)).toBeNull()
      })
    }
    it('a task id after the task type: no notification without a task id; it carries one, so D1754 reads it (review N1, the gate\'s first shape)', () => {
      // The no-task-id reader turns it down (a head field after the head).
      // The prompt still reads as the client's, through the reader of a
      // notification with a task id (D1754, which finds the task id anywhere
      // in the head and accepts a typed one): unchanged by D1774.
      const prompt = '<task-notification>\n<task-type>tool_call</task-type>\n<task-id>x</task-id>\n</task-notification>'
      expect(clientNotificationWithoutTaskIdOf(prompt)).toBeNull()
      expect(readTaskNotificationOf(prompt)?.done.taskId).toBe('x')
    })
    it('the developer\'s words before, after or between such notifications stay the developer\'s', () => {
      expect(isClientEnvelope(`${watch}\n${artifact}`, readTaskNotificationOf), 'two of them, nothing between').toBe(true)
      expect(isClientEnvelope(`${watch}\nwhy did the watch fire?`, readTaskNotificationOf)).toBe(false)
      expect(isClientEnvelope(`why did the watch fire?\n${watch}`, readTaskNotificationOf)).toBe(false)
      expect(isClientEnvelope(`${watch}\nwhy?\n${artifact}`, readTaskNotificationOf)).toBe(false)
    })
    it('without the notification\'s reader loaded, none is read, as for one with a task id', () => {
      expect(isClientEnvelope(watch)).toBe(false)
      expect(isClientEnvelope(artifact)).toBe(false)
    })
  })
})
