# Unit u13-install-fixes: install and uninstall leftovers of u5 and u9 (ruled 2026-12-03)

Branch `b6/u13-install-fixes`. Docket range D1768 to D1771. Base: `beta.6/scoping`.
Rules for builder, reviewer and fixer: `docs/build/beta.6/batch2/COMMON.md` (they hold for this batch unchanged).

The owner ruled on 2026-12-03, in chat ("agree with the rest", after the coordinator put each item to him in plain
words with a recommendation; and, on item 1 below, his question "shouldn't uninstall only remove the specific skill
entry", answered that treecontext's whole entry is its own `SKILL.md` in its own folder). Rows for 1 and 2 are `[V]`
citing "the owner's ruling of 2026-12-03, in chat"; the rest are bug fixes under existing rows and need no new row
unless the docket's grammar asks for one.

1. **A skill folder holding a file of the developer's.** Today uninstall removes `skills/treecontext-reference/`
   whole when its `SKILL.md` is unedited, taking a file the developer put beside it. Ruled: remove only treecontext's
   `SKILL.md` (when unedited, as today's edit check says), then the folder only if it is left empty; a kept file is
   named, as kept files are today (D1758 to D1762). Hand-over u9 "For the owner" item 4.
2. **The `cbm-` removal at install goes by name alone.** Ruled: apply the marker rule there too (a `cbm-` script is
   removed only when it carries the `Installed by: treecontext install` line, as D1761 has for `tc-`). First look at
   whether any published `cbm-` build wrote the marker (git history of the templates); if none did, say so in the
   hand-over and in the row, and decide narrowly: the ruling says apply the rule; a `cbm-` file with no marker is then
   kept and named, never removed silently.
3. **Dry-run uninstall prints the `~/.claude.json` MCP line twice** (review u9 N1, `src/server/installer.ts`
   `visitedFiles`; the review gives the fix).
4. **A skill folder that is itself a link shared by two profiles is reported removed while its file stays** (review
   u9 N2; the review gives the fix: follow the link where its `SKILL.md` matches the record; at least never say
   "removed" of a skill whose file is still there).
5. **README** (section 3's files table, near the `~/.claude/hooks/tc-*` row): name `cbm-` beside `tc-` as an owned
   prefix (review u9 N3); and the relocated-config paragraph's sentence on when install writes the hook block into
   `~/.claude/settings.json`, which the u5 gate found imprecise (`docs/build/beta.6/gate-batch2-run-a.md`, notes,
   item 1): make it say what the code does (`home.hooks || home.clients.length > 0`). Plain words.
6. A CHANGELOG "Unreleased" entry for 1 and 2, in plain words a developer understands without the docket.

Tests: `tests/server/installer.test.ts`, `tests/server/install-state.test.ts`,
`tests/server/install-beside-developer-hooks.test.ts`, `tests/server/uninstall-*.test.ts`,
`tests/server/claude-config-dir.test.ts`, `tests/journal/shards/journal-install.test.ts`,
`tests/release-notes-words.test.ts`, `tests/feature-guards.test.ts`; AND search `tests/` for every function, constant
and printed line you change and run each file that names them (u11's lesson: two guard tests outside the named list
broke). Windows: the hook scripts are `.cmd` there and paths use `\` (u9's Windows round,
`docs/build/beta.6/u9-install-record.md`); write the tests so they hold on Windows. Typecheck, lint, docket lint (no
new finding beyond your rows), release-scan. One heavy test command at a time.

Hand-over: `docs/build/beta.6/u13-install-fixes.md`.
