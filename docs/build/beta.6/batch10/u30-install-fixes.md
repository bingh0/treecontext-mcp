# Unit u30-install-fixes: install, uninstall and doctor say and do what is true (audit subjects 1 and 3)

Branch `b6/u30-install-fixes`. Docket range D1852 to D1859. Base: `b6/base-u23` (beta.6/scoping with u23 merged on trial,
because both change `src/server/installer.ts`); this unit merges after u23.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Findings: `3-install-verified.md` (B1, B3, B4, W1 to
W5, and the ruled part of B2), `1-upgrade-verified.md` (2 and 4).

## Fix, one commit each, in this order

1. **Uninstall through a linked `settings.json`** (B1, W1). The link stays a link, the idle-compaction key leaves the
   shared file, the file's mode stays as it was. D1440, D361.
2. **A settings group with no `hooks` list, an event that is not a list, a null entry** (W3). Install and uninstall
   finish, the odd group stays byte for byte; a shape they cannot work with fails before anything is removed, naming the
   file and the event. An uninstall never again removes scripts that settings still name. D1540.
3. **Only treecontext's own hook commands are taken** (B2, the part D1544 already rules: "only"). `cli.js hook <event>`
   of another program, `my-treecontext hook <event>`, `hooks/codex/<stem>.js` and `hooks/gemini/<stem>.js` outside the
   places an earlier build wrote them, the empty group and the empty event: all stay, in Claude Code's file and in
   Codex's. A command that joins a developer's half with ours (`a.sh && treecontext hook stop`) is not silently deleted
   whole: say what you do with it. LEAVE the `cbm-` arm and its three tests exactly as they are: they are the owner's.
   Every form a published build wrote (beta.1 on, both platforms) is still recognised: list them from the tags, with the
   test that holds each.
4. **Doctor says when no hook is wired** (B3): the "hooks installed" row and the indexer row; and install does not say
   "Install complete" where `hooks` is not an object and nothing was written.
5. **Doctor does not blame a developer's own `tc-` hook** (B4), with the verified report's fix, not the first report's;
   the CCS copy of the same test too.
6. **Doctor's command for a newer store names this package** (upgrade 2): `npm install -g treecontext-mcp@beta`, the name
   read from `package.json`, the test holding the whole command.
7. **A reinstall that changes nothing writes nothing and says so** (W2, upgrade 4): compare the bytes first; scripts and
   settings are replaced whole, never cut in place, never missing for a moment (Windows' own rule kept).
8. **A second broken `config.toml` does not destroy the first copy** (W5), and the run says where the copy is. The
   scenario "install side-files a corrupt config before replacing it" keeps its words.
9. **Uninstall with its record gone says what it leaves** (W4): the four rules and the key, by the words the lost-record
   case already uses. It removes nothing more.

## Not yours

- What u23 added (the `Interrupt` entry, its floor, its doctor row): keep it working.
- Which client's version install reads: a design is being judged.

## Proof

- For each fix a test that is red without it, through the real command line in a throw-away home where the finding was
  shown so; a table test of real tools' hook commands through install and uninstall (the verified report's matrix).
- Mutant rows for each. Test files: every file under `tests/server/` and `tests/` that names a function you change, the
  scenarios of `journal-install` and `journal-clients` that touch what you change, the `config-file` design feature.
- Typecheck, lint, the docket lint with the corpus (150 on this base), release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u30-install-fixes.md`.
