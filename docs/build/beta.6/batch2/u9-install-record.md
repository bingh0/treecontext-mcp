# Unit u9-install-record: install keeps a record of what it wrote, and uninstall uses it (ruled 2026-12-02)

Branch `b6/u9-install-record`. Docket range D1758 to D1762. Base: given in your prompt (after u5 merges).

The owner ruled 2026-12-02, by structured question, for the recommendation of recs-smalls (the coordinator's notes):
Part 1 item 2, and Part 2 sections A (A6, A7), B (W6 to W8), C2, D (the four `journal-install.feature` scenarios),
E ("Install record") and F (unit S7: its test files, and the end-to-end additions). Read them; they are the spec.
In short:

- The install-state document gains `written: [{real, shown, client, profile, what, sha256?}]`, `what` one of
  mcp-entry, hooks-block, instructions-block, approvals, whole-file. Keyed by real path; one fingerprint per real
  file; uninstall visits a real path once (W6).
- Uninstall visits the union of today's computed places and the record's. Shared files: own entries removed by name
  and content, as today (D51; D413 when the record is lost). Whole files: deleted only if the record names it and the
  hash matches; otherwise kept and named.
- Hooks-folder sweep: a script is removed when its name has an owned prefix AND its first lines carry
  `Installed by: treecontext install`; otherwise kept and named (W7).
- No record (an install from before this build): uninstall behaves as today and says the skill was removed without
  an edit check (W8).
- Reinstall over an edited whole file: replace it, keep the edited copy under the store's home in a dated folder,
  and say where.
- No store migration (install's own document imports older forms; verify `src/server/install-state.ts`). CLI output
  only, no reply key.
- Docket rows `[V]` citing the ruling of 2026-12-02: amending D1542 and D1543 (the "left, and says so" lines go),
  D1440's last clause, and D51's scenario; touches D361, D413, D1544. Mind u5's rows D1744-D1747 if present.

End to end: two profile folders linked to one `skills` folder, and a developer's `tc-notes` file in the hooks folder.

Tests: `tests/server/install-state.test.ts`, `tests/server/installer.test.ts`,
`tests/server/install-beside-developer-hooks.test.ts`, `tests/server/uninstall-lost-record.test.ts`,
`tests/server/uninstall-legacy-agents.test.ts`, `tests/server/uninstall-orphan-wrappers.test.ts`,
`tests/server/uninstall-hooks-only.test.ts`, `tests/server/uninstall-launcher.test.ts`,
`tests/server/claude-config-dir.test.ts`, `tests/journal/shards/journal-install.test.ts`, `tests/feature-guards.test.ts`.

Hand-over: `docs/build/beta.6/u9-install-record.md`.
