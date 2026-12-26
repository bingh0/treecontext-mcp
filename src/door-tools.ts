/**
 * Which tool calls the hooks door acts on, told from the call alone (#65):
 * a leaf, so the tool hook decides that an ordinary call (a Read, an Edit, a
 * Bash command that runs no worker) needs none of the door's graph (the
 * workflow registry, the subagent endings, the worker starts, the fork
 * owner) BEFORE it imports any of it (hooks/post-tool-door.ts).
 *
 * toolCallNeedsDoor says "no" only where the door's own reads would each
 * come to nothing: no workflow launch or field check (only the Workflow
 * tool), no reply held (only a reply tool), no worker's starting call (only
 * a Bash call whose command names `treecontext` and `run`, startingCallOf's
 * own first test), no Agent-tool subagent named or settled (only the Agent
 * tool). Every other call goes to the door, which decides as before.
 * The prompt hook's like test (mayBeTaskNotification) says "no" only for a
 * prompt that does not open with the client's task notification.
 */

/** The client's tool that launches a dynamic workflow (workflow-runs.ts
 *  re-exports it). */
export const WORKFLOW_TOOL_NAME = 'Workflow'

/** The tool that spawns a subagent, by its names on the reference
 *  platform: `Agent`, and `Task` before it was renamed (post-tool-use.ts
 *  re-exports it). */
export const AGENT_TOOL_NAMES: readonly string[] = ['Agent', 'Task']

/** The tools a subagent replies to its caller through (subagent-endings.ts
 *  REPLY_TOOLS' names; tests/hooks/hook-imports.test.ts holds the two
 *  lists equal). */
export const REPLY_TOOL_NAMES: readonly string[] = ['StructuredOutput', 'SubagentHandback']

/** startingCallOf's first test of a Bash command (worker-starts.ts). */
export const STARTING_COMMAND_RE = /\btreecontext\b[\s\S]*\brun\b/

/** False only for a call nothing of the door acts on (see above). */
export function toolCallNeedsDoor(toolName: unknown, toolInput: unknown): boolean {
  if (typeof toolName !== 'string') return false
  if (toolName === WORKFLOW_TOOL_NAME || AGENT_TOOL_NAMES.includes(toolName) || REPLY_TOOL_NAMES.includes(toolName)) return true
  if (toolName !== 'Bash') return false
  const command = toolInput !== null && typeof toolInput === 'object' ? (toolInput as Record<string, unknown>)['command'] : null
  return typeof command === 'string' && STARTING_COMMAND_RE.test(command)
}

export interface WorkflowLaunch {
  run: string
  taskId: string | null
  label: string | null
  transcriptDir: string | null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null)

/** A workflow's launch, from the `Workflow` tool's result, or null for any
 *  other call or a result that launched nothing in the background
 *  (workflow-runs.ts re-exports it). */
export function workflowLaunchOf(toolName: unknown, response: unknown): WorkflowLaunch | null {
  if (toolName !== WORKFLOW_TOOL_NAME) return null
  if (response === null || typeof response !== 'object' || Array.isArray(response)) return null
  const r = response as Record<string, unknown>
  if (r['status'] !== 'async_launched' || r['taskType'] !== 'local_workflow') return null
  const run = str(r['runId'])
  if (run === null) return null
  return { run, taskId: str(r['taskId']), label: str(r['workflowName']), transcriptDir: str(r['transcriptDir']) }
}

/** The opening of the client's notification that a background task ended
 *  (workflow-runs.ts readTaskNotificationOf reads it, from this name). */
export const TASK_NOTIFICATION_OPEN = '<task-notification>'

/** readTaskNotificationOf's first test: false for a prompt that is no task
 *  notification, so the prompt hook loads none of the door's graph for it. */
export function mayBeTaskNotification(prompt: unknown): boolean {
  return typeof prompt === 'string' && prompt.trimStart().startsWith(TASK_NOTIFICATION_OPEN)
}

/** The opening of the prompt by which Claude Code 2.1.332 hands the main
 *  agent a background Agent-tool subagent's report (`<agent-message
 *  from="<agent id>">[Subagent hand-back] ...`, recorded in r-legs and
 *  agent-alone-across-clear), in place of the `<task-notification>` of
 *  2.1.327 for the Agent tool (D1361). */
export const AGENT_MESSAGE_OPEN = '<agent-message from="'

/** The frame the client puts right after the tag of a subagent's
 *  hand-back, and the tag that closes the envelope (every recorded
 *  `<agent-message>`: r-legs 54 and 67, r-legs-gp 68, 69 and 84,
 *  agent-alone-across-clear 18, agent-foreground-interrupted-clear-2 16). */
export const AGENT_MESSAGE_FRAME = '\n[Subagent hand-back] '
export const AGENT_MESSAGE_CLOSE = '</agent-message>'

/** The agent id the client's `<agent-message>` hand-back names, or null for
 *  a prompt that is none: the prompt hook's first test, so an ordinary
 *  prompt loads none of the door's graph and makes no read for it. Only the
 *  client's whole envelope is one (R-2 of review6-return): the tag, the
 *  hand-back frame right after it, and the closing tag at the end, as
 *  readTaskNotificationOf requires a notification's inner tags; a prompt
 *  the developer typed that only begins with the tag is the developer's. */
export function agentMessageFromOf(prompt: unknown): string | null {
  if (typeof prompt !== 'string') return null
  const head = prompt.trimStart()
  if (!head.startsWith(AGENT_MESSAGE_OPEN)) return null
  const m = /^<agent-message from="([A-Za-z0-9_-]{1,128})">/.exec(head)
  if (!m) return null
  if (!head.startsWith(AGENT_MESSAGE_FRAME, m.index + m[0].length)) return null
  if (!head.trimEnd().endsWith(AGENT_MESSAGE_CLOSE)) return null
  return m[1]!
}

// ── The client's tags read as a whole prompt (D1754, D1755, D1767) ──────
//
// One table, read by the prompt scan (prompt-kind.ts promptKindOf), by the
// catalogue test (tests/client-tag-catalogue.test.ts) and by the hit line
// (session-registry.ts clientKindLine, through PROMPT_ORIGIN_LINES). A tag
// that is not in it (`teammate-message`, which no recording shows, and every
// other tag of the client's) opens no piece: a prompt that holds one is the
// developer's.

/** Whose a prompt read whole by the table is: `client`, Claude Code's own
 *  (a background task's notification, a subagent's report: staged as kind
 *  `client-envelope`, D1570); `peer`, a message another Claude session sent
 *  this one (staged as kind `peer-message`, D1767). */
export type PromptTagOrigin = 'client' | 'peer'

/** Where a piece that opens with a tag of the table ends:
 *  `close-at-column-zero`, after the first `\n</tag>`: Claude Code indents
 *  every line of a subagent's report (D1663), and escapes a closing tag
 *  quoted in a peer message's body as `<\/tag>` (D1767, both 2.1.335
 *  recordings), so the first closing tag at column zero is the piece's own;
 *  `close-line`, after the first `\n</tag>` alone on its line (D1754). */
export type PromptTagEnd = 'close-at-column-zero' | 'close-line'

export interface PromptTag {
  tag: string
  origin: PromptTagOrigin
  /** What a piece of this tag opens with (its reader then reads it whole). */
  open: string
  end: PromptTagEnd
  /** The sentences the client puts after the closing tag as part of the
   *  piece: none for any tag recorded so far (D1767: nothing follows a peer
   *  message's closing tag, idle or busy). */
  frames: readonly string[]
}

/** The opening and closing of the message another Claude Code session sends
 *  this one with `SendMessage` (Claude Code 2.1.335, recorded in
 *  cross-session-message-receiver.ndjson and -2.ndjson). */
export const CROSS_SESSION_MESSAGE_OPEN = '<cross-session-message from="'
export const CROSS_SESSION_MESSAGE_CLOSE = '</cross-session-message>'

export const PROMPT_TAGS: readonly PromptTag[] = [
  { tag: 'task-notification', origin: 'client', open: TASK_NOTIFICATION_OPEN, end: 'close-line', frames: [] },
  { tag: 'agent-message', origin: 'client', open: AGENT_MESSAGE_OPEN, end: 'close-at-column-zero', frames: [] },
  { tag: 'cross-session-message', origin: 'peer', open: CROSS_SESSION_MESSAGE_OPEN, end: 'close-at-column-zero', frames: [] },
]

/** D1774: the task types Claude Code gives a notification it builds with no
 *  task id, cited from the 2.1.333 binary (its builder `ca`, which writes
 *  `<task-notification>`, then each field its caller sets, in the order
 *  task-id, tool-use-id, task-type, output-file, status, summary, each on a
 *  line of its own, then the body, then `\n</task-notification>`; the same
 *  builder in 2.1.336): the artifact room's view (`artifact-room-view`, the
 *  prefix the client tests its own notices by), an artifact watch's notices
 *  (`artifact-watch-lifecycle`), an artifact's auto-replies and changes
 *  (`artifact-auto-react`, `artifact-changed`), the queued remote
 *  notifications (`queued-remote-notifications`) and the result of a call
 *  that went on running in the background (`tool_call`, which carries a
 *  tool-use id and no task id). A notification with another task type and
 *  no task id stays the developer's: visible, never hidden. A reference,
 *  not a pin of any client version. */
export const TASK_TYPES_WITHOUT_TASK_ID: readonly string[] = [
  'artifact-room-view', 'artifact-watch-lifecycle', 'artifact-auto-react', 'artifact-changed', 'queued-remote-notifications', 'tool_call',
]

/** D1774: how a log watch's (Monitor) event summary opens (2.1.333:
 *  `summary: \`${'Monitor event:'} "${description}"\``); the call passes
 *  a task id only when the watch has an id. */
export const MONITOR_SUMMARY_LEAD = 'Monitor event: "'

/** The builder's fields after the opening tag, in its order, with no task
 *  id: each optional, each on a line of its own; a summary may run over
 *  lines (a failed agent's), a field's value holds no `<`. */
const NO_TASK_ID_HEAD = /^<task-notification>(?:\n<tool-use-id>([^<\n]*)<\/tool-use-id>)?(?:\n<task-type>([^<\n]*)<\/task-type>)?(?:\n<output-file>([^<\n]*)<\/output-file>)?(?:\n<status>([^<\n]*)<\/status>)?(?:\n<summary>([^<]*)<\/summary>)?/
const NOTIFICATION_CLOSE_LINE = '\n</task-notification>'
/** D1774: a head field on the line after the matched head is a field out
 *  of the builder's order (every body the builder writes opens otherwise:
 *  `<event>`, `<result>`, the tool-use prefix, free text or the queued
 *  notices' sentence), so the prompt is the developer's. */
const HEAD_FIELD_AFTER_HEAD = /^\n<(?:task-id|tool-use-id|task-type|output-file|status|summary)>/

/**
 * D1774 (amending D1754): a task notification Claude Code builds with no
 * task id, read whole, or null. `piece` is what the prompt scan cut (it ends
 * at the notification's closing line). It is the client's only in the
 * shapes its builder writes: the head is the builder's fields in its order
 * with no task id, and
 *  - it carries a task type of TASK_TYPES_WITHOUT_TASK_ID, or
 *  - it is a log watch's event: a summary alone, opening with
 *    MONITOR_SUMMARY_LEAD and ending with `"`, and a body that holds the
 *    event (`<event>...</event>`);
 * and what follows the head, before the closing line, is nothing or opens
 * on a new line, as every builder's body does, and does not open with a
 * head field (one out of the builder's order). Anything else is null, so
 * the prompt is the developer's (D1570: hiding a developer turn is the
 * worse error). A developer who types a whole notification in one of these
 * shapes is read as the client, as D1754 accepts for one with a task id.
 */
export function clientNotificationWithoutTaskIdOf(piece: unknown): { taskType: string | null } | null {
  if (typeof piece !== 'string' || !piece.endsWith(NOTIFICATION_CLOSE_LINE)) return null
  const head = NO_TASK_ID_HEAD.exec(piece)
  if (head === null) return null
  const [whole, toolUseId, taskType, outputFile, status, summary] = head
  const rest = piece.slice(whole.length, piece.length - NOTIFICATION_CLOSE_LINE.length)
  if (rest !== '' && !rest.startsWith('\n')) return null
  if (HEAD_FIELD_AFTER_HEAD.test(rest)) return null
  if (taskType !== undefined) return TASK_TYPES_WITHOUT_TASK_ID.includes(taskType) ? { taskType } : null
  const monitor = toolUseId === undefined && outputFile === undefined && status === undefined
    && summary !== undefined && summary.startsWith(MONITOR_SUMMARY_LEAD) && summary.endsWith('"') && summary.length > MONITOR_SUMMARY_LEAD.length
    && /<event>[\s\S]*<\/event>/.test(rest)
  return monitor ? { taskType: null } : null
}

/** D1665, D1767: the line a returned hit or window entry of a prompt read
 *  whole by the table carries, by whose it is. */
export const PROMPT_ORIGIN_LINES: Readonly<Record<PromptTagOrigin, string>> = {
  client: 'Claude Code delivered this (a task\'s result or a subagent\'s message); the developer did not type it.',
  peer: 'Another Claude session or a teammate sent this; the developer did not type it.',
}

/** D1767: a peer message's head exactly as recorded: the attributes `from`
 *  (a `uds:` socket), `from-name` and `from-mode`, in that order, each with
 *  a value, then the newline that ends the head. Another attribute, one
 *  missing, another order or another `from` transport is no peer message's
 *  head (the prompt is then the developer's: visible, never hidden). */
const CROSS_SESSION_HEAD = /^<cross-session-message from="uds:[^"\r\n]+" from-name="([^"\r\n]+)" from-mode="[A-Za-z_-]+">\n/
const CROSS_SESSION_CLOSE_LINE = `\n${CROSS_SESSION_MESSAGE_CLOSE}`

/** D1767: a peer message read whole, or null: the recorded head, the body,
 *  then `\n</cross-session-message>` at column zero as the piece's last
 *  thing. `piece` is what the scan cut (ending at the first such closing
 *  tag, the table's end rule). */
export function crossSessionMessageOf(piece: unknown): { fromName: string; body: string } | null {
  if (typeof piece !== 'string' || !piece.endsWith(CROSS_SESSION_CLOSE_LINE)) return null
  const head = CROSS_SESSION_HEAD.exec(piece)
  if (head === null) return null
  return { fromName: head[1]!, body: piece.slice(head[0].length, piece.length - CROSS_SESSION_CLOSE_LINE.length) }
}

/** D1767: the heading under which the packet (checkpoints.ts) and the
 *  session start's text after a compaction (hooks/shared.ts, D1773) list
 *  the messages other Claude sessions sent, apart from the developer's. */
export const PEER_MESSAGES_HEADING = 'Messages from other sessions and teammates (not the developer)'

/** D1767: a stored peer message as the packet lists it, the sender's name
 *  and the body, read from the head alone (a row cut at the store's safety
 *  cap has lost its closing tag); null for text with no peer message's head. */
export function peerMessageShownOf(content: string): { fromName: string; body: string } | null {
  const head = CROSS_SESSION_HEAD.exec(content)
  if (head === null) return null
  const body = content.slice(head[0].length)
  return { fromName: head[1]!, body: body.endsWith(CROSS_SESSION_CLOSE_LINE) ? body.slice(0, -CROSS_SESSION_CLOSE_LINE.length) : body }
}

/** The treecontext tools whose answers are held against what the client says
 *  the model was given (other-hooks.ts, D1896): the server's key and the
 *  tool. The four install approves; the other four always ask, so a refusal
 *  there is the developer's own business. */
export const JUDGED_TOOL = /^mcp__(.+)__treecontext_(status|query|export|insert)$/

/** Whether the main agent's batch holds a call of one of them: any other
 *  batch loads and reads nothing for it. */
export const holdsJudgedCall = (batch: Record<string, unknown>): boolean =>
  batch['agent_id'] === undefined && Array.isArray(batch['tool_calls'])
  && (batch['tool_calls'] as unknown[]).some((c) => JUDGED_TOOL.test(String((c as Record<string, unknown> | null)?.['tool_name'])))
