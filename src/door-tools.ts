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
