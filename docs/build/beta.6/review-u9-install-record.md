# Review: u9-install-record (beta.6 build batch 2, round 1)

Branch `b6/u9-install-record` at 51f6ff2, base `beta.6/scoping` at c9845c8 (merge base is the base's tip). Reviewer
worked in the builder's worktree. Tracked files were only read. One probe test file and one hand-made mutant were made
and then removed. `git status` is clean and HEAD is unchanged.

VERDICT: MERGEABLE WITH NOTES

## Summary

The unit builds what the brief and the ruling ask for:

- the `written` record, keyed by real path;
- uninstall over the union of the places this shell computes and the record's places;
- the hash rule for whole files;
- the marker rule for the hooks-folder sweep;
- W8's words when there is no record;
- the edited copy kept on reinstall;
- docket rows D1758 to D1762 `[V]`, citing the ruling.

Every named test file is green. Every mutant I ran went RED. Probes of the real CLI behave as ruled in each case the
brief names. I found three small defects (none in a ruled case) and no owner-level decision taken without being marked.

## Rung 1: boundary inventory (reading only)

| Door | Foreign party behind it | Stand-in inputs and provenance |
|---|---|---|
| Claude Code profile folders (`CLAUDE_CONFIG_DIR`, `~/.claude`, linked `skills`) | Claude Code, which reads `.claude.json`, `settings.json`, `skills/` | No stand-in. The real CLI writes real files and real symbolic links. That profile folders are links to shared folders is the coordinator's `ls -la` (recs-smalls A7, cited). Claude Code is not run. |
| `~/.claude/hooks` scripts | Claude Code runs them; the developer may put their own scripts there | The `tc-notes` content and the edits are hand-written. The marker claim covers every published build. |
| Install's SQLite document (`install-state.db`) | Earlier and later builds of treecontext | Real store. "No record" is simulated by deleting the key with `writeRecord` (hand-made, in the builder's tests and my probe). |
| `~/.treecontext/replaced/<UTC>` | The developer, who reads the kept copy | Real files |

The domains of the "every" and "never" claims:

- **"Every published build writes the marker."** The coordinator enumerated this (A6, 703db72). I checked it again by
  census (rung 2).
- **"Every file install writes."** The builder enumerated it through the writers in `install()` plus the three
  whole-file writers. Agent hook wrappers (`agentHookWrapperContent`) are not recorded, so their hash rule
  (`removeAgentHookWrappers`, installer.ts:1873) never fires today, and they go as before. That is harmless and
  matches D1761's "where the record does not name it, it goes as before". Codex, agy, Cursor and VS Code entries are
  recorded but uninstall does not read them. This is said in D1758's comment and in the hand-over.

## Rung 2: each rung's own catch

- **Census against the foreign record: ran.** For each published tag v0.1.0-beta.1, beta.2, beta.2.1, beta.3,
  beta.3.1, beta.4 and beta.5, `git show <tag>:src/server/installer.ts`. Every template carries
  `Installed by: treecontext install`, on line 3 of the POSIX and `.cmd` forms (8 sites in beta.1 to beta.3.1, 9 in
  beta.4 and beta.5). So `carriesInstallMarker`'s first-8-lines window (installer.ts:1305) holds for every published
  script. There is no earlier tag.
- **Mutation: ran.** Two of the table's rows, forced with `--all`, were RED:
  - `u9-install-record D1761 [1]`
  - `u9-install-record D1758 [4]`

  One hand-made mutant outside the table was also RED: the D1542 "left" line said even where the record names the
  file (the `!named(...)` guards removed at installer.ts:4824-4825). It failed in
  `install-beside-developer-hooks.test.ts` ("everything install wrote for the profile is taken back by its record...").
  The file was restored and its diff is empty.
- **Executing the built thing: ran.** A probe test spawned the real CLI in scratch homes (deleted afterwards):
  - (A) A developer's `tc-notes` and an edited `tc-stop`, then uninstall. Each is kept and named once. The record
    keeps the edited script's entry. `install --force` then keeps `replaced/<UTC>/hooks-tc-stop` and says where.
  - (B) Two unlinked profiles, installed with each variable, then uninstall from a bare shell. Both profiles' MCP
    entries, hooks, approvals and skills are gone. The record is empty afterwards.
  - (D) A record with no `written` key, an edited skill and `tc-notes`. The skill goes "without an edit check" (W8).
    `tc-notes` is kept.
  - (E) An edited skill with a dry run, then two real runs. The skill is kept in each and the record keeps it.
  - (C) The skill directory itself is a link shared by two profiles: see N2.

## Rung 3: tests run (one at a time, in the foreground)

| Test file | Result |
|---|---|
| `tests/journal/shards/journal-install.test.ts` | 108/108 |
| `tests/server/install-state.test.ts` | 29/29 |
| `tests/server/install-beside-developer-hooks.test.ts` | 19/19 |
| `tests/server/claude-config-dir.test.ts` | 24/24 |
| `tests/feature-guards.test.ts` | 20/20 |
| `tests/server/installer.test.ts` | 220/220 |
| `uninstall-lost-record` | 2/2 |
| `uninstall-legacy-agents` | 2/2 |
| `uninstall-orphan-wrappers` | 4/4 |
| `uninstall-hooks-only` | 3/3 |
| `uninstall-launcher` | 2/2 |

`npm run typecheck`, `npm run lint` and `npm run release-scan` are clean. The docket lint prints no finding for
D1758 to D1762; they appear only in the informational list of visionary-tagged relations.

Not run: the full suite, the whole mutation table, Windows and macOS, and a real Claude Code.

## Rung 4: binding counts (new bindings)

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 2 / mirror 0.

I agree with the builder:

- **Narrowed (1):** in the first scenario, "names each file it changed" checks the MCP, settings and skill lines, not
  the scripts.
- **Absent (2):** D1759 and D1760 have no scenario of their own. Unit tests hold them, as D1543 was held.

The shared-skills Given asserts the record's one entry. That is the only place where keying by real path can be seen.
Its negative Then is guarded by the positive line in the edited-skill scenario. The `tc-notes` Then asserts that the
folder holds only `tc-notes`, so the keeping is not a blanket keep.

## Findings

### N1 (nit): a dry-run uninstall prints the MCP line for `~/.claude.json` twice

- **Where:** src/server/installer.ts:4979-4990, the record sweep's `visitedFiles`.
- **Reproduction:** run `install --yes`, then `uninstall --yes --dry-run` with no variable set. The output has both
  `Claude Code: mcp removed from ~/.claude.json` and
  `Claude Code: mcp removed from ~/.claude.json (the profile ~/.claude, from install's record)`. In a real run the
  first removal empties the entry, so the line appears once.
- **Fix:** seed `visitedFiles` with `mcp:${samePath(configPath)}` (and the CCS targets the agent branch already
  removed) before the loop over `recordedClaude`.

### N2 (note): a skill directory that is itself a link shared by two profiles is reported removed, and stays

- **Where:** src/server/installer.ts:3210 (`rmSync(skillDir, …)` on a link) and the `skillsVisited` dedupe at
  installer.ts:4965.
- **Reproduction:**
  1. Make `pa/skills/treecontext-reference` and `pb/skills/treecontext-reference` links to one `shared-ref` folder.
  2. Run install with each variable.
  3. Run `uninstall --yes` with `CLAUDE_CONFIG_DIR=pa`.

  The run says `skill removed from pa/skills/treecontext-reference`, but only the link goes. `shared-ref/SKILL.md`
  and `pb`'s link stay, and so does the record's entry. Because the real path is marked visited, `pb`'s link is not
  reached in the same run.
- **Assessment:** the rm-of-a-link behaviour is older than this unit, and the ruled case (A7, W6, the scenario) links
  the `skills` folder, which works.
- **Fix:** in `removeClaudeSkill`, when `lstatSync(skillDir).isSymbolicLink()`, take the real directory where its
  SKILL.md matches the record, then the link. At least, do not say "removed" of a skill whose file is still there.

### N3 (nit): the README's files-table row names only `tc-` as an owned prefix

- **Where:** README.md:407.
- **Detail:** the row says a script is removed only if "its name starts `tc-`". The sweep also owns `cbm-`
  (D1761 says so).
- **Fix:** "starts `tc-` (or an earlier build's `cbm-`)".

## Other checks

- **Owner's decisions:** none was taken without being marked. The copy's name, an uninstall that only keeps files
  ending "Uninstall complete" with exit 0, install's prefix-only `cbm-` removal, and the recursive skill-directory
  removal are each marked in the code or the docket comment and under "For the owner". Each is narrow.
- **Choices beyond the letter of the brief:**
  - Applying the hash rule to scripts (choice 1) follows C2's whole-file rule, so it is not an extension.
  - The fifth scenario (the reinstall, D1762) goes beyond the brief's "four scenarios". It holds the ruled reinstall
    sentence of Part 1 item 2 and C2. I accept it.
- **Match with the brief and the ruled rows:** D1758 to D1762 are `[V]` and cite the ruling with the chosen option in
  the coordinator's wording. They amend D1542, D1543, D1440 (last clause) and D51, and touch D361, D413 and D1544.
  D1762 amends D1761, not D361. The reason is the lint, and it is explained. The four D-section scenario sentences are
  word for word.
- **Rows D1744 to D1747 (u5):** not present at the base, so there was nothing to reconcile.
- **Files outside the brief:**
  - The README edit makes true two statements that became false. Fine.
  - `tests/mutants/fx17-config.json` and `fx19-install.json`: rows re-aimed because their text changed. Fine.
  - The builder names three stale fx17 rows from u5 (their `find` text is gone at the base). That is a coordinator
    item, not this unit's.
- **Private data:** `release-scan` is clean, and a grep of the changed files for home paths found nothing.
- **Notes claims:** the builder found none wrong. My census confirms A6's marker claim for every published tag.
