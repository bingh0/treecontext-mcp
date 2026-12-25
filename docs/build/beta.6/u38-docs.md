# Hand-over: u38-docs, the documentation says what beta.6 does

Branch `b6/u38-docs` on 9701709. No behaviour changed, no `.feature` text, no docket row used (D1890 to D1894 are free).
Under `src/` only served words changed: two descriptions in `src/server/server.ts`, the reference skill in
`src/server/instructions.ts`.

How it was run: this build and the released `0.1.0-beta.5`, each installed in throw-away homes; the installed hooks and the
installed server driven by a script as Claude Code drives them, each treecontext call with its call record; recorded
payloads where the fixtures hold them, models for the rest. Claude Code on PATH read 2.1.358, Codex CLI 0.180.0,
Antigravity CLI 1.6.4 (install and doctor only; no live session of any client).

## The audit's rows

| # | Place | Run, and seen | Written |
| --- | --- | --- | --- |
| 1 | README §7, "Where a task notification ends" | `isClientEnvelope` on 12 shapes made from the recorded 2.1.332 notification, on both builds: text typed after it is the developer's whatever it ends in; the tag quoted alone on a line, and a space or `\r\n` after the closing tag, read as the developer's | the brief's sentence |
| 2 | README, "Upgrading to `0.1.0-beta.6`", and the pointer to it | A store beta.5 wrote at 54 went to 56 at the first server start, with `treecontext.db.pre-migration-v54.bak` at 54 beside it; beta.5 then stops with "Store schema version 56 is newer"; the copy put back, beta.5 opens it. A plain install added `Interrupt` (14 events); with a stand-in `claude` answering 2.1.334 it did not | the brief's, with 056's effect as merged, and three things I found (below) |
| 3 | CHANGELOG, D1788 | install from a project with beta.5's block: `AGENTS.md` byte for byte the same; `init` adds the three lines; Codex CLI's and Antigravity CLI's global files updated by install | as briefed, with **OpenCode** added: install writes its block too |
| 4 | CHANGELOG, five new entries, and D1766 in D1765's | 8 characters read an entry and a session, 7 do not; `supersedes` and merge refuse a prefix; the session read says the checkout or the worktree and branch, with no end and ended; both builds' uninstall for a profile, an edited skill, an edited script and `tc-notes`; D1766 by its test, no recording | five entries; D1754's says what beta.5 did, which was the reverse of the audit's note on one point: beta.5 read a closing tag followed by a space as the client's, so both edges are new, and the entry says "come with this" |
| 5 | README §7; `docs/hooks/claude-code.md`; the skill | the recorded 2.1.335 message: the hit's line and the packet's group, word for word | as briefed |
| 6 | README, "What the replies tell the agent" | delete of an unknown id, a prefix, a word: "Node <id> not found"; `resolved_from` | as briefed |
| 7 | README §5 twice; both hooks guides; the skill | chapter, decision, bookmark, `/clear`: the packet opens on "Resume pointer (decision)", the chapter in no line of it, status lists all three; the fresh start the same | as briefed, with D1830's own plan |
| 8 | `scope` of `treecontext_query`; the skill | two subagents live and the main agent prompted: with the call's record the tester's own trail, without it the whole store | as briefed, "It covers" added so the sentence that follows still stands |
| 9 | `docs/security.md` §2 | the recorded 2.1.358 Esc through the installed hooks: a `no-result` entry with its input, and the turn's line | as briefed. The README's own words (u23) were true and stand |
| 10 | CHANGELOG, "Not in this build yet"; README §5 | the logout and `/compact` scenarios run by name on their 2.1.332 recordings: pass | a new list of 14 items. Dropped from beta.5's: the briefed leg, logout, `/compact`, and "A workflow subagent's note", which describes something that works. Added: a workflow's subagent sent back, a teammate's message |
| 11 | `docs/security.md` table; README §3 | the record's rows read raw; `install-state.made`; an edited skill kept under `replaced/<UTC>/` | as briefed |
| 12 | README §7 | twelve calls, then each echo read: search, entry export, default handoff, status, refusals and an import by the file's name shown; a session read and a file written held (reply only); an import through `./` held whole | as briefed |
| 13 | README, `fence` | a session read, a file written, a key lookup, the lane list, a refused argument: no word; errors, refusals, warnings: "closed" | u33 settled it; nothing to change |
| 14 | README §3 table | install in a home and with `CODEX_HOME` | as briefed. The table also lacked `~/.gemini/config/hooks.json` and OpenCode's `AGENTS.md`: added |
| 15 | README, `_import` | **not run** (Windows only); read in D1725 and its code | as briefed |
| 16 | README §3, §6; `treecontext_delete` | install names `cbm-mine` only, uninstall names both | as briefed. The version (README 22) is left |

## What later units left

- **u24:** the skill's words on weights (D1829), held against `attributeColumn` and the default weights. The 6.6 s on 230 MB is
  the gate's figure, **not run again**.
- **u26:** the skill's trail line. Run: a hand-back of 3,040 characters is a preview naming the summary, which is whole.
- **u29:** no page says `other_lanes` but the changelog's entry on its going. Run: scope "all", lane by lane; no moment or
  metadata on a pointer. The D1788 entry said that the lines of a fresh start still say "chapter summary": untrue since D1848,
  corrected. The packet's counting lines still do, and the entry says so.
- **u33:** row 13. **u30, u35:** uninstall of Codex CLI's hooks with one of mine after them: "Codex will ask you to trust it again
  with /hooks", as the README says. Install's sentences on `[unchanged]`, `cbm-` and the kept lines agree with what it printed.
- **u36:** a `cd` then a compaction leaves the lane; a move by the client moves it, and back. The README is true so far as run;
  `/branch`, `/resume`, `WorktreeCreate` and a removed worktree were **not run by me** (u36's scenarios hold them).
- **`docs/hooks/claude-code.md`** gave the packet's order wrongly: the runs still open come before the developer's turns
  (`placeRuns`). Read, corrected.
- **The changelog** was joined again by a script that failed on an entry lost or met twice: 56 entries kept, 5 new, words
  changed in D1788 and D1765 alone. Everyone first, then install and doctor, then Antigravity CLI, then Windows. The beta.5
  section and older are byte for byte the same.

## Found on the way

1. **An edit made to the skill or a hook script before this upgrade is lost at the first install of beta.6, without a word.** beta.5's
   record has no fingerprint, and D1762 (`[V]`) says a file the record does not name is replaced with nothing said. Run for
   both files. The README and the changelog now tell the developer to copy it first.
2. **beta.5's uninstall leaves `Interrupt` in `settings.json`** and its script. The upgrade notes say to run beta.6's uninstall before
   going back.

## Tests

| Row | Held by |
| --- | --- |
| 1, 2, 5, 10, 12, and the changelog's blank lines | `tests/release-notes-words.test.ts`, five cases |
| 8, 16 (delete), u24's words | `tests/server/instructions-drift.test.ts`, two cases |
| 3, 11, 14 | `tests/server/readme-commands.test.ts` (it is under `tests/server/`), three cases |
| 7 | `tests/pointer-label.test.ts`, in its packet case |

Without a test: row 4 (the audit asked that each `[V]` row be cited or excused: a reader of the docket and a list to
keep, not a few lines); 6 (the behaviour is held by `prefix-ids` and the delete tests, the README's quote is not); 9; 13
(`tool-words` holds it); 15; 16's `cbm-` words and agy versions.

`tests/mutants/u38-docs.json`: 17 rows, 17 RED, 11 controls green. Rows 2, 6, 7, 8, 15 and 17 change a page, the others the
build or a served text. Counts for the new cases: hollow 0, half-lit 0, vacuous 0, narrowed 1 (row 8's words are read in
the served text; the behaviour they describe is held elsewhere), unlit 0, absent 6 (above), mirror 0.

Run: typecheck, lint, release-scan clean; docket lint with the corpus 206, as on the base. `release-notes-words`,
`instructions-drift`, `readme-commands`, `tool-words`, `feature-guards`, `mutation-table-guard`, `pointer-label`,
`forks-recordings`, `hand-kept-event-lists`, `claude-event-list`, `live-caller-recorded`, `search-caller-recorded-3`,
`search-aside`: 185 passed. Shards whole: `journal-clients` 65, `journal-agent-surface` 27, `journal-install` 138. By name:
the delete's scenario of `journal-storage`, D1830's, D1766's test. No failure to put down to load. Not run: the full suite.

## Choices a reviewer may question

- The D1816 entry still says `treecontext install --force`; a plain install does it too. Not false, so left.
- The upgrade notes say "Migration 055" and "Migration 056" and what each does, not that they are additive.
- "Not in this build yet" is written anew and shorter, not copied: beta.5's items were read one by one.
- agy 1.6.4's "four calls, four entries" is the coordinator's account of its recordings, not in the repository and not run by me.

## For the owner

1. **The lost edit above.** Example: you added three lines to the skill; you upgrade; they are gone and install says `[updated]`.
   Against changing it: D1762 is your ruling, and few edit that file. Recommendation: at an install whose record does not name
   the file, keep a copy when its bytes differ from what is written. It would also keep a copy of every unedited old skill, once.
2. **Nothing tells a developer that a project's block is old.** Doctor says "skill outdated" but has no word on `AGENTS.md`.
   Recommendation: a doctor line in the project it runs in, after beta.6.
3. **The instructions card still says "in order: chapter, bookmark, recent developer turns".** True but where a newer decision
   opens the packet. The card is near its 2 KB limit and its bytes are pinned, so it was left. Recommendation: leave it.

## Fix round

On `docs/build/beta.6/review-u38-docs.md`, round 1. No finding rejected; two parts of finding 5 are left for the owner. Everything
below was run on this branch's build and the installed `0.1.0-beta.5`, in new throw-away homes.

| Finding | Run, and seen | Done |
| --- | --- | --- |
| 1 (fix first) | beta.5 store at 54, beta.6 server, 30 notes, SIGKILL, beta.6's uninstall: a `-wal` of 1.9 MB stays. The copy put over `treecontext.db`: "malformed database schema ... orphan index". With `-wal` and `-shm` deleted first: 54, 6 rows, `integrity_check` ok | README, "Going back": step 3 |
| 2 | the same road to its end: uninstall, a plain `treecontext install` of beta.5, the files deleted, the copy put in place, a session start: beta.5 hands over its chapter summary and answers status. The npm step itself was not run (`npm view` lists the version; `beta` is still beta.5 until this release) | README, "Going back": steps 1 and 2 |
| 3 | `clear-then-stop.ndjson` through the installed hooks: the run's lines, then the turns | the skill's "After a /clear": runs ahead of the turns |
| 4 | `tests/agy-echoes.test.ts` (7 passed) holds a new status call | README §7: "any status call, a new one too" |
| 5, `~/.claude.json.treecontext-backup` | written by a first install over a file of mine; still there after uninstall; the next install that changed the file replaced it | a row in README §3 |
| 5, the handoff | chapter, tagged decision, untagged decision, bookmark, a subagent's report: the file holds the chapter, the tagged decision and the report | README §5, and the skill's handoff step, which had the same words |
| 5, the interrupt hook | doctor with the hook missing: 2.1.358 names it on "capture events", no other row; 2.1.334 and no version: the "Interrupted turns" row; wired on 2.1.358: neither | README §3 |
| 5, `docs/security.md` | two broken `config.toml`: `config.toml.corrupt`, then one with the UTC moment; both there after uninstall. The `held-events-*` names are §3's own | two rows |
| 6 | | the case pins 56. While the package says `0.1.0-beta.5` it also holds that 56 is the newest the code has, so a migration added before the release is still told; after it, a new one is not |

Tests: the README case holds the steps of "Going back" and their order; the packet case of `tests/pointer-label.test.ts` holds the
order of runs and turns in the packet and in the skill. Four mutant rows more (18 to 21). All 21 rows by name: 21 RED, 11 controls
green. No test for finding 4, for the new rows of the tables or for the handoff's sentence.

Run: `release-notes-words`, `pointer-label`, `instructions-drift`, `readme-commands`, `tool-words`, `mutation-table-guard`: 97 passed;
`feature-guards` with the shards `journal-clients` and
`journal-agent-surface`: 112 passed; shard `journal-install`: 138 passed. Nothing failed. Typecheck, lint, release-scan clean; docket lint with the corpus 206. Not run: the full
suite, Windows, macOS, a live client.

For the owner, added: **`treecontext_export`'s own description, and the `holds` line of a handoff file, still say "the chapter summaries
and subagent summaries"**, though a tagged decision goes in too. Example: you commit a handoff, and a constraint you tagged for the
next session is in it, unsaid by the file's head. Against changing the words: D177 (`[V]`) rules "summaries only, the chapter summaries
and subagent summaries", so it may be the export that is to change, not its words. The README and the skill now say what the build
does. Recommendation: keep the export, and say "and other notes tagged for the next session" in both, after beta.6.

## After the second review

On `docs/build/beta.6/review-u38-docs-2.md`. Run on a clean export of 1ad6ae4, built, and the published `0.1.0-beta.5` and
`0.1.0-beta.4`, in one throw-away home; notes written through each build's server over stdio, the servers killed with SIGKILL.

| Note | Run, and seen | Done |
| --- | --- | --- |
| 1, a project first used under beta.6 | 30 notes, killed: a `-wal` of 1.4 MB, and only `treecontext.db.pre-migration-v5.bak`, with 0 rows. **With the `-wal` and `-shm` deleted, beta.6 opens the store with 0 notes: all 30 are gone.** beta.5 on the untouched folder: `SchemaVersionError`, 56 against 54. The folder moved out of `stores/`: beta.5 starts an empty journal under the same name and takes notes. That one moved out and the first put back, its `-wal` with it: beta.6 has all 30 | README, "Going back": step 3 is now for a folder that holds `...pre-migration-v54.bak` alone, and a paragraph follows it: a `-wal` is deleted only where a copy is put back, what such a project keeps, how to get it back |
| 1, found on the way | a store beta.4 wrote (37) and beta.6 opened first: its copy is `-v37`, no `-v54`. Put back with the `-wal` deleted, beta.5 opens it with its 3 notes | the paragraph's last sentence |
| 2 | a bookmark, then a developer's turn, then a decision: "No developer turn has arrived since the chapter summary" | the skill: "since the newer of that pointer and the bookmark" |
| 3 | read: `src/server/cli.ts`, the help of `export` | added to the owner's item, below; no word of the build changed |
| 4 | a decision newer than the chapter, and a newer bookmark: the fresh start's lines give both, the decision by its kind. A search with room for one: no pointer; with room for three: the last place is the searching session's own pointer, for each of two sessions | `ARCHITECTURE.md` §8, both phrases |
| 5 | an edited `tc-stop` and an edited skill: both kept and named by uninstall, the other scripts gone | `docs/security.md` §8, one sentence |
| 6, short ids | the fewest characters the reader takes, and the key the reply adds, read from the build | a case in `tests/server/export-prefix.test.ts`. The new rows of the README's tables still have no test |

The owner's item on `treecontext_export`'s words (under "Fix round") has **two more places** beside the two it names, all to be
changed together or not at all: the tool's `form`, and in the command line's own help, `treecontext export <path>`: "this
project's chapter summaries and subagent summaries". The question and the recommendation stand.

For the owner, one more: **the notes of such a project can be carried to beta.5, and the README does not say so.** Run: beta.6's
`treecontext export w.json --whole --yes`, then beta.5's `treecontext import w.json`: 30 of 30 landed, as a handoff's entries, not
as the project's own. Against saying it: a whole export carries captured output with any secret in it, and going back is rare.
Recommendation: leave it out of the README.

Tests: the README case holds the new step and the paragraph; the packet case has a bookmark and a turn older than the decision, and
holds the skill's words. Mutant rows 22 to 27 are new, 18 and 20 re-aimed. Row 2 survived once, since the copy's name now stands
twice in the paragraph: the case reads the sentence that names it. All 27 by name: 27 RED, 12 controls green.

Run after the last change: `release-notes-words`, `pointer-label`, `instructions-drift`, `readme-commands`, `export-prefix`,
`tool-words`, `mutation-table-guard`: 131 passed; `feature-guards` with the shards `journal-clients` and `journal-agent-surface`: 112
passed. Typecheck, lint, release-scan clean; docket lint with the corpus 206. The `-v54` road was run again by the new step 3: beta.5
opened the copy with its 3 notes and took one. Not run: the full suite, Windows, macOS, a live client, the npm line.
