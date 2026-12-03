# Unit u5-install-links: install and settings links (D1740, D1741, both ruled 2026-12-02)

Branch `b6/u5-install-links`. Docket range D1744 to D1747. Base: `beta.6/scoping`.

The rows D1740 and D1741 are already in the docket, `[V]`, ruled: read them word for word, they are the spec.
The field report behind them: on the published 0.1.0-beta.5, with `CLAUDE_CONFIG_DIR` set and the profile's
`settings.json` a link to a file not yet made, in a directory the user can write, install replaced the link with a
plain file and printed only the hooks line. And with `CLAUDE_CONFIG_DIR` set, install took treecontext's hooks out
of `~/.claude/settings.json`, which a launcher merges into the file Claude Code reads.

Where to look (verify): `src/server/installer.ts` `atomicWrite` (reads a link that resolves nowhere as no link),
`claudeHomeSettings` and the branch that decides to take the hooks out of the home settings (near line 4145);
`src/server/agents.ts` `claudeCodeArtifactsIn`; `tests/server/claude-config-dir.test.ts`. No test holds a dangling
link today.

Build:
1. D1740: a settings file that is a link to a file that does not exist yet is written where the link points (the
   file created there, the link kept) when that directory exists and can be written. Otherwise install replaces the
   link with a plain file holding the merged content and SAYS so, naming the link and where it pointed. Install never
   replaces a link without that line. Covers every settings file install writes through `atomicWrite`, not only
   Claude Code's (check each caller; say in the hand-over which callers exist).
2. D1741: with `CLAUDE_CONFIG_DIR` set, install never takes treecontext's hooks out of `~/.claude/settings.json`;
   where that file holds them, install writes this build's block there and says so, whatever else is found on the
   machine. Uninstall takes them out of both files, as before.
3. Scenarios in `features/journal-install.feature` (one per behaviour: the link written through; the unwritable
   target replaced and said; the home settings block kept current with the profile dir set; uninstall clears both),
   bound through real files in a sandbox HOME (real symlinks; on Windows-only paths skip with a reason the guard
   accepts, as existing install tests do). Revert checks. Mutant rows for the link branch and the keep-the-block rule.
4. Amend D1740 and D1741 only by a new row if you must (from your range, `[I]`); a row saying "built" is not needed.

Tests: `tests/server/claude-config-dir.test.ts`, `tests/server/installer.test.ts`,
`tests/server/install-beside-developer-hooks.test.ts`, `tests/journal/shards/journal-install.test.ts`,
`tests/feature-guards.test.ts`.

Not in this unit: the install record for uninstall (unit u9), any launcher detection or opt-out.
Hand-over: `docs/build/beta.6/u5-install-links.md`.
