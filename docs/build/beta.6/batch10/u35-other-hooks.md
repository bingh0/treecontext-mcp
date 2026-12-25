# Unit u35-other-hooks: install and uninstall never touch a hook that is not treecontext's (the owner's ruling of 2026-12-25)

Branch `b6/u35-other-hooks`. Docket range D1877 to D1880. Base: `b6/u30-install-fixes` as its review left it (both change
`src/server/installer.ts` and the ownership test); this unit merges after u30.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Finding: `3-install-verified.md`, B2, its `cbm-` part, which
u30 was told to leave.

## The ruling, his words, whole

"i think install and uninstall should not affect other hooks. if they interfere with treecontext, user should be notified with a
pathway to choose one or the other."

This unit builds the first sentence. The second (what interference is, where it is said, what the choice does) is being designed
and goes back to him; build none of it here, and say nothing in a message that promises it.

## Build

1. Docket row D1877, `[V]`, with his words whole and the date: install and uninstall remove, change or reorder no hook that is not
   treecontext's, whatever its name or its command says. It amends the "or is a legacy `cbm-` hook" clause of D1544 (ratified by D1601)
   and what D1769's note left standing (the settings-file filter). Say in its note that the clause's premise was false: no published
   build wrote such a hook (D1769), and the prefix is that of a public tool, codebase-memory-mcp.
2. The `cbm-` arm goes from the merge, from uninstall and from every other reader (`LEGACY_HOOK_PREFIXES`, `ownsClaudeSettingsHook`,
   the filter "Strip legacy hooks from all event types"). The three tests that hold the old clause (tests/server/installer.test.ts, the
   verified report names them) are turned to hold the ruling, each citing D1877.
3. The script side (D1769, `[V]`, and its scenario) keeps its words and its behaviour. If you think its result line now says something
   nobody needs, write that under "For the owner"; do not change it.
4. A scenario in `features/journal-install.feature`, tagged `@D1877`: a settings file, and Codex's hooks file, with other tools' hooks on
   every event treecontext wires, some in the same group as ours; after install, a reinstall and an uninstall each of them is there, in
   its place and order, byte for byte. Use codebase-memory-mcp's real hook commands, read from its source, among them.
5. Every other path that writes a client's hooks (Codex's, Antigravity CLI's, the settings copies install's record names, the take-backs, the
   archived Gemini sweep): show for each that it takes out only what treecontext wrote. What an earlier build wrote for Gemini CLI is
   treecontext's own. A path that fails this is fixed here if it is a few lines, else named first in the hand-over.
6. The changelog says it plainly: earlier versions removed hooks whose command contained `cbm-`, codebase-memory-mcp's among them, with no
   word and no copy; a developer who lost them reinstalls that tool's hooks.

## Proof

- The scenario red with the arm put back. The verified report's table of real tools' commands through install and uninstall, every row kept.
- Mutant rows. `tests/server/installer.test.ts`, `tests/server/install-beside-developer-hooks.test.ts`, the Codex and agy hooks test files,
  the scenarios of `journal-install` by name.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u35-other-hooks.md`.
