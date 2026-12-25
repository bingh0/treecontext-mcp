/**
 * Other tools' hooks, for the tests that hold treecontext's install and
 * uninstall to leaving them alone (D1877).
 *
 * CODEBASE_MEMORY_MCP is what the public tool codebase-memory-mcp
 * (github.com/DeusData/codebase-memory-mcp) writes into a client's hooks on
 * Linux and macOS, transcribed from its source, `src/cli/cli.c`, at its own
 * tags: the tool itself was not run. The functions named are the ones that
 * write each entry; an entry's keys stand in the order `upsert_hooks_json`
 * writes them.
 */

export type HookGroup = { matcher?: string; hooks: object[] }
export type HooksMap = Record<string, HookGroup[]>

const command = (cmd: string, rest: Record<string, unknown> = {}): Record<string, unknown> => ({ type: 'command', command: cmd, ...rest })
const SESSION_STARTS = ['startup', 'resume', 'clear', 'compact']
const BINARY = '/home/ada/.local/bin/codebase-memory-mcp'

export const CODEBASE_MEMORY_MCP: Record<'claude v0.5.6' | 'claude v0.10.8' | 'claude v0.13.0' | 'codex v0.13.0', HooksMap> = {
  // cbm_upsert_claude_hooks; CMM_HOOK_COMMAND, CMM_HOOK_MATCHER.
  'claude v0.5.6': {
    PreToolUse: [{ matcher: 'Grep|Glob|Read|Search', hooks: [command('~/.claude/hooks/cbm-code-discovery-gate')] }],
  },
  // cbm_upsert_claude_hooks, cbm_upsert_session_hooks, cbm_upsert_claude_subagent_hooks; cbm_build_claude_hook_command.
  'claude v0.10.8': {
    PreToolUse: [{ matcher: 'Grep|Glob', hooks: [command('"$HOME/.claude/hooks/cbm-code-discovery-gate"', { timeout: 5 })] }],
    PostToolUse: [{ matcher: 'Read', hooks: [command('"$HOME/.claude/hooks/cbm-code-discovery-gate"', { timeout: 5 })] }],
    SessionStart: SESSION_STARTS.map((matcher) => ({ matcher, hooks: [command('"$HOME/.claude/hooks/cbm-session-reminder"', { timeout: 5 })] })),
    SubagentStart: [{ matcher: '*', hooks: [command('"$HOME/.claude/hooks/cbm-subagent-reminder"', { timeout: 5 })] }],
  },
  // The same three, `..._with_binary`, from v0.11.0 on: the binary, its argument beside it (cmm_claude_exec_args).
  'claude v0.13.0': {
    PreToolUse: [{ matcher: 'Grep|Glob|Bash', hooks: [command(BINARY, { args: ['hook-augment'], timeout: 5 })] }],
    PostToolUse: [{ matcher: 'Read|mcp__.*codebase-memory-mcp__.*', hooks: [command(BINARY, { args: ['hook-augment'], timeout: 5 })] }],
    SessionStart: SESSION_STARTS.map((matcher) => ({ matcher, hooks: [command(BINARY, { args: ['hook-augment'], timeout: 5 })] })),
    SubagentStart: [{ matcher: '*', hooks: [command(BINARY, { args: ['hook-augment'], timeout: 5 })] }],
  },
  // cbm_upsert_paired_lifecycle_hooks_json, cbm_upsert_codex_pretool_hooks_json; cbm_build_augment_command and its Windows twin.
  'codex v0.13.0': {
    SessionStart: [{ matcher: 'startup|resume|clear|compact', hooks: [command(`'${BINARY}' hook-augment`, { command_windows: `& '${BINARY}' hook-augment`, timeout: 5 })] }],
    SubagentStart: [{ matcher: '*', hooks: [command(`'${BINARY}' hook-augment`, { command_windows: `& '${BINARY}' hook-augment`, timeout: 5 })] }],
    PreToolUse: [{ matcher: 'Bash', hooks: [command(`'${BINARY}' hook-augment`, { command_windows: `& '${BINARY}' hook-augment`, timeout: 5 })] }],
  },
}

/** The commands that hold `cbm-`, which every release up to 0.1.0-beta.5 deleted from Claude Code's settings unsaid: the first five
 *  rows of the audit's table (2026-12-24, subject 3, finding B2), then the tool's own forms for a profile named by
 *  CLAUDE_CONFIG_DIR and on Windows (`cbm_build_claude_hook_command`, v0.10.8). */
export const CBM_COMMANDS = [
  '~/.claude/hooks/cbm-code-discovery-gate',
  '"$HOME/.claude/hooks/cbm-session-reminder"',
  '/usr/local/bin/libcbm-notify --quiet',
  'bash ~/work/cbm-report/run.sh',
  'notify-send --tag cbm-ok done',
  "'/srv/profile/hooks/cbm-subagent-reminder'",
  'cmd.exe /d /v:off /s /c \'""%USERPROFILE%\\.claude\\hooks\\cbm-code-discovery-gate.cmd""\'',
]

/** Several hooks maps as one: each event's groups one after the other. */
export function hooksTogether(...maps: HooksMap[]): HooksMap {
  const out: HooksMap = {}
  for (const map of maps) for (const [event, groups] of Object.entries(map)) (out[event] ??= []).push(...structuredClone(groups))
  return out
}

/** A hook of some other tool on every event of `block`, once in a group of the matcher treecontext's own stands under and once in a group of the tool's own. */
export function onEveryEventOf(block: Record<string, Array<{ matcher?: string }>>): HooksMap {
  const say = (event: string, where: string): Record<string, unknown> => command(`/opt/othertool/bin/othertool on ${event} '${where} – “ok”'`, { timeout: 7 })
  return Object.fromEntries(Object.entries(block).map(([event, groups]) => [event, [
    ...groups.map(({ matcher }) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [say(event, 'beside'), { type: 'prompt', prompt: `Is ${event} done?` }] })),
    { matcher: 'theirs', hooks: [say(event, 'apart')] },
  ]]))
}
