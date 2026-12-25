# Review of u35-other-hooks, round 1

Branch `b6/u35-other-hooks` at `ee0c2df`, base `1c76f37`. A fresh reader, far side first. Linux, Node 26.15.1.

VERDICT: MERGEABLE WITH NOTES

Install, a reinstall, an upgrade from each of the seven released builds and an uninstall kept every hook that is not
treecontext's, and took every hook a released build wrote. Two sentences for the public are wrong and should be corrected
before a release (1 and 2). One question goes to the owner that the hand-over does not ask (2).

## Findings, worst first

1. **The changelog says something no release did.** `CHANGELOG.md:7`: "Up to `0.1.0-beta.3.1`, `treecontext install
   --experimental-capture` could write hooks into `~/.cursor/hooks.json` and `~/.copilot/hooks/treecontext.json`". Run with
   beta.1, 2, 2.1, 3 and 3.1, for both clients: each prints "hooks: nothing to write" and neither file is made. The source at
   each of those tags says why (`AS_IS_CLIENTS` holds both; D226 is of 2026-10-08, the day before beta.1). Only builds from before
   beta.1, never published, wrote there. The rest of the entry is right: all seven releases took another tool's hook out of both files.
   *Fix:* "Builds from before `0.1.0-beta.1` could write hooks into ...". For Gemini CLI's settings, "up to beta.3.1" is true.

2. **On Codex CLI an uninstall can still stop another tool's hook, and three texts say otherwise.** Codex keys its trust by a
   hook's place. A tool that adds its hooks after treecontext's (as codebase-memory-mcp does) moves up a place when treecontext's go.
   Asked of the real Codex 0.180.0: `session_start:1:0 trusted` before, `session_start:0:0 modified` after, and Codex runs no such hook
   until the developer trusts it again. An upgrade from beta.1's flagged copy does the same; one from beta.5 does not.
   - The run says it, hook by hook, and it is ruled: D406, ratified by D460, with a scenario. The code is as the record has it.
   - `README.md:2112` ("stays where it is") and `CHANGELOG.md:5` ("stays where it is and as it is") are false for it. The
     hand-over's table says "none lost" for Codex and never mentions trust. *Fix:* one clause in each, pointing at the line uninstall prints.
   - **For the owner.** D1877 is newer than D460 and wider: "should not affect other hooks". *Option:* where another tool's group
     stands after treecontext's, leave an empty group in its place. Tried with the real Codex: the hook stays trusted, with no warning.
     *Case against:* an uninstall then leaves `{"hooks": []}` behind. *Recommendation:* do it, in a unit of its own.

3. **Hooks of a build from before beta.1 are now left without a word.** The base and beta.5 take
   `node ".../old-checkout/ts/dist/hooks/vscode/session-start.js"` out of the Copilot file, and doctor names it. This branch leaves it,
   says "Uninstall complete", and doctor's row is `[ok]`. The hand-over discloses that such entries stay, but says of the changed
   fixtures that "no build wrote them so". The fixture it changed said the opposite: "exactly the state the tester was stuck in"
   (`tests/server/doctor-unmanaged-hooks.test.ts` on the base, a field report). No published build is concerned.
   *Fix, if wanted:* take nothing more, but have uninstall and doctor name such a line in those two files as one to look at by hand.
   At the least, correct the sentence in the hand-over.

4. **Four behaviours this unit added or now leans on are held by no test.** Each mutation lived; the behaviour itself is right when run.
   - `ownedHookView` with the matcher left out (`installer.ts:3038`). D1879 made this the only thing that decides whether a reinstall
     writes. Lived in `installer`, `install-u30-fixes`, `install-beside-developer-hooks`, every `doctor-*` file and the reinstall
     scenarios. Wanted: treecontext's `startup` group renamed `startup|clear`, then a reinstall. Write the row as
     `[matcher && null, owned]`: with `matcher` unused the build does not compile, and scenarios go red for that alone.
   - A wrapper named as `~/...` or `$HOME/...` in a developer's line (`:1917`, `withHomeSpelledOut` taken away). Wanted: that spelling
     in "a line of the developer's that names a wrapper there".
   - The same for Codex CLI's old wrappers (`uninstall --agent codex`, `stillNamedAnywhere()` taken away).
   - Doctor's interpreter reading from treecontext's commands alone (`unmanagedHookState`, `const issue = ours...`).
   - Older, not this unit's: `removeFlatHooks` deleting a file that holds a key of another's beside `hooks`.

5. **A `settings.json` that does not parse: confirmed, and rightly named first.** One bracket short, one hook of another tool's: exit 0,
   "Install complete", the hook only in `settings.json.bak`, one `[warn]` line. The charter has it so (`journal-install`, "a corrupt
   config file is backed up, not destroyed"), so leaving it for the owner is right. I agree with the builder's recommendation. The
   changelog's "stays where it is and as it is" should except it.

6. **Small.**
   - `CHANGELOG.md:5` and D1879's note date the reinstall's moves from beta.2.1. In beta.1 and beta.2 a hook added to a group of
     treecontext's moved too (`T T o` became `o T T`). Whole groups moved from beta.2.1 on.
   - Claude Code's file goes through a JSON parser when install changes it: `"timeout": 5.0` becomes `5`, and a number above 2^53 is
     rounded. Codex's file is safe from this. Exotic; "byte for byte" in the changelog is not claimed, so nothing to correct.

## The brief, point by point

- **D1877** holds his words whole, compared letter by letter with the brief, and is the only new `[V]`. D1544, D1601 and D1769 are
  untouched: the docket only gains lines.
- **The second half of the ruling** is promised nowhere. Every added line of `src/`, the changelog, README, `AGENTS.md`, the design and the
  feature file was read for it. Only the docket's note and the hand-over mention it, as not built.
- **The `cbm-` arm** is gone from every reader of a hook command. The one use left is the scripts folder's (D1769).
- **Private names:** none. **Outside the brief:** D1879 is an addition, but it follows from "reorder no hook" and is marked `[I]`.

## Boundary inventory

| Door | Far side | Where the input came from |
|---|---|---|
| Claude Code's `settings.json` | Claude Code | real hook files of claude-mem, context-mode and superpowers, codebase-memory-mcp's commands, and lines of my own; the client did not read the result |
| Codex's `hooks.json` and `config.toml` | Codex CLI | the real 0.180.0, its own `hooks/list` asked before and after each run |
| Antigravity CLI's `hooks.json` | Antigravity CLI | written by hand; a stand-in for the version line |
| Cursor's and Copilot's files | Cursor, VS Code | the writers of builds from before beta.1, kept in the tests; no client ran |
| hooks of earlier builds | installs already made | the seven released packages from the registry, each run, with the flag where it had one |
| codebase-memory-mcp | its installer | the unit's fixture compared with its source at v0.5.6, v0.10.8 and v0.13.0: events, matchers and commands agree |

"Every hook a published build wrote" was listed by running them. "Every event" is read from the block install writes.

## What ran, with the real command line in throw-away homes

| Run | Result |
|---|---|
| 35 hooks of other tools in Claude Code's file: install, install, uninstall | beta.5 keeps 27, the base 29, this branch 35 at each step |
| the same with Codex's and Antigravity CLI's files filled too | all kept; the reinstall changes no byte; after the uninstall all three files are byte for byte as before |
| upgrade from each of the seven releases (flagged Codex and Gemini copies for beta.1 to 3.1), other tools' hooks before, after and inside treecontext's groups | all kept, same event, group and order; 23 Claude Code and 9 Codex hooks after it; second install changes no byte |
| uninstall after each | nothing of treecontext's in any hooks file, no script left, exit 0 |
| other tools' hooks in Codex's `config.toml` | kept, and still trusted by Codex after all three runs; comments go, which the run says |
| the changelog's claims, on each release | right but for findings 1 and 6 |
| treecontext's hooks changed by hand (matcher, order, timeout), doubled, or on another event | put right by a reinstall |

## Rungs

| Rung | What ran |
|---|---|
| binding | the unit's 17 rows by name: 17 RED. The 11 it re-aimed: 11 RED. Twelve of my own: 7 RED, 5 lived (finding 4) |
| tests | nine install, uninstall and doctor files (345); four Codex and Antigravity files (153); `journal-clients` whole (65); 20 scenarios of `journal-install` by name, the unit's five among them: green |
| guards | mutation-table guard, feature guards, release-notes words, ownership test: green. Typecheck, lint, release-scan clean. Docket lint with the corpus: 158 before, 160 after, the two `[I]` rows |
| replay | not run: no recording holds an install |
| load | the machine's load passed 40 near the end. Two mutation runs were cut by their time limit and are not counted; both were run again, shorter |
| observer | the files read back from disk, by a reader of my own that shares no code with the installer |
| real client | Codex, as above. Claude Code, Cursor, VS Code, Gemini CLI, codebase-memory-mcp: not run |
| full suite, Windows, macOS | not run |

Counts: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 4 (finding 4), absent 0, mirror 0. The hand-over says unlit 0.
