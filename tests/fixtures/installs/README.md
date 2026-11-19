# Recorded installs

What a published build of treecontext wrote when it installed, kept so a
binding can stand an earlier build's install up from the build's own
output rather than from this build with parts taken out. Each directory is
named for the published version it was recorded from. Nothing here was
written by hand.

## 0.1.0-beta.4 (recorded 2026-11-18, Linux)

`claude-settings-hooks.json`: the `hooks` block the published
`treecontext-mcp@0.1.0-beta.4` (the npm package, installed globally under
Node 24.22.3) wrote into `~/.claude/settings.json`, and the names of the
hook scripts it wrote into `~/.claude/hooks` (`hook_scripts`). Produced by
`treecontext install --yes --agent claude` with `HOME` pointed at an empty
scratch directory holding only `~/.claude/projects` (so Claude Code reads
as installed) and an environment cleared to `PATH` and `HOME`. The only
edit is the substitution of that scratch home with `/home/dev`, the same
string throughout; `npm run release-scan` was run over the file.

What it shows: beta.4 wired nine events (SessionStart on `startup`,
`resume`, `clear` and `compact`, PreCompact, PostToolUse,
PostToolUseFailure, PostToolBatch, UserPromptSubmit, Stop, SubagentStart,
SubagentStop), each command naming `--client claude-code`, and neither
SessionEnd nor StopFailure; it wrote no `tc-session-end` and no
`tc-stop-failure` script. Read by the journal-workflow-continuity binding
of "an installation made before 0.1.0-beta.5".
