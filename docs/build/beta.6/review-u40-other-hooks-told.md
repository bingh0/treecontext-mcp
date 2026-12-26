# Review of u40-other-hooks-told

Head `77427ac`, base `c6e82c5`. **Verdict: MERGEABLE WITH NOTES.** I found no wrong behaviour in what was ruled. Two rules the
code has are held by no test (1, 2). They are best added before the merge, since each is one short test and one mutant row.

## Findings

1. **A start that waits for a locked store could use up the only notice, and no test would say so (test gap).**
   `src/hooks/session-start.ts:1162`, `held === null`. *Reproduction:* take the condition out. All 17 tests that name D1895 to D1897 stay green.
   With the store locked by another writer, that start writes `~/.treecontext/other-hooks-told` and shows only the words on the lock, so the
   line is never said on that machine. As built, the mark is not written (probed). *Fix:* a test beside "a compaction's start does not say the
   line" in `tests/other-hooks.test.ts`: lock the store, start, expect no mark; unlock, start, expect the line. Add the mutant row.
2. **"Claude Code only" is not held at the session start (test gap).** Same line, `hookClientFrom() === CLAUDE_CODE_CLIENT`. *Reproduction:*
   take it out; the same 17 stay green. A Codex CLI start in a project both clients use would then say the line and use it up. The mutant
   `u40 D1895 [4]` covers the batch hook alone. *Fix:* one test that starts with no client or `--client codex`, then with Claude Code; a row.
3. **A blank text in the answer's place is not seen, and nothing says so (low).** `src/other-hooks.ts:93`, `if (given === '') continue`. By
   D1896's words a blank text counts: it is under half as long and lacks the head. *Reproduction:* `sightingsOf` with a `tool_response` of
   `''` or of one empty text block gives 0; with `'gone'` it gives 1. *Fix:* skip only where `response === undefined` (the case the test
   "Nothing said of what the model was given" names), or add it to the cases not seen in D1896, the module's head and the README.
   Whether the client passes a blank replacement on was not run.
4. **"no file of Claude Code's has changed" reads one file (narrowed).** `tests/journal/steps/journal-install-u40-other-hooks-told.steps.ts:115`
   compares `settings.json` only. *Fix:* compare every file under `.claude`, and `.claude.json`, before and after. My own run of the
   installed hooks left the other tool's hook as it was.
5. **A sighting's write can hold the hook for up to 7 s while another process holds the store (note, no change asked).** A batch whose calls were
   all captured used to return after a read. Now, with a sighting and a held write lock, it took 7,058 ms and the sighting was dropped. The same
   batch without a sighting took 66 ms. Nothing captured is lost, no event is kept waiting, and the next call was staged.
6. **The `wx` flag of the mark is held by no test (low).** `src/other-hooks.ts:211`; with `w` all stay green. It matters only for two starts at the
   same moment. A test can hold it only by racing two processes, so I ask for nothing.

## Boundary inventory

| Door | Far side | Where the stand-in's input comes from |
|---|---|---|
| PostToolUse and PostToolBatch, judged in `watchOtherHooks` | Claude Code 2.1.358, another tool's hook | three recordings of the real client; the model's API was a stand-in, so calls were chosen. Edge cases in `tests/other-hooks.test.ts` are models and say so |
| SessionStart, `systemMessage` | Claude Code's screen | recorded start; `CLAUDE_CODE_ENTRYPOINT` set by hand to values the attack measured (`sdk-cli`) or saw (`cli`) |
| doctor's row and its steps | the developer, or an agent | the real CLI; the matchers were run live by the attack; the plugin commands are cited from the client's pages |
| `store_config` | the drain, other hooks | real SQLite |
| the mark in `~/.treecontext` | every project of the machine | real file |

"Never a false alarm" was enumerated by a census over every recording in the repository, with a control that every judged call can speak.

## Rungs

- **Far side, recordings against their sources:** ran. For all 9 judged calls of the three fixtures, the batch's text is what the client then sent to
  the model's API, read from the raw request logs of those runs; the client only adds its own reminder after it. So "what the model was given" is
  observed, and the two 333-byte answers are real. A model did not read them: the API was a stand-in.
- **Mutation:** the 19 rows, run again without the cache: 19 RED. Ten of my own: 7 RED, 3 survive (findings 1, 2, 6).
- **Executed:** the built program in a throw-away home, its `install`, then each hook command as the settings file names it. One sighting: no row, no line.
  Two: a row. Then a headless start and a compaction said nothing, the first open start said the line, the next did not. Doctor prints the
  row and its steps readably. `uninstall --agent claude` did what step 3 says and left the other hook in place.
- **Tests:** `other-hooks`, `packet-printed-fields`, `feature-guards`, `mutation-table-guard`, `release-notes-words`, `hooks/hook-imports`: 90 pass.
  Shard `journal-install`: 142 pass. Typecheck, lint, release-scan clean. Docket lint 208, the two new ones being the `[I]` rows.
- **Not run:** a real Claude Code (the builder was refused further runs, and I did not try), the plugin's own scripts, Windows, macOS, the full suite.

Counts for the new steps: hollow 0, half-lit 1 (as the hand-over says: `query` alone among real replaced answers), vacuous 0, narrowed 1
(finding 4), unlit 2 (findings 1 and 2), absent 0, mirror 0.

## Decisions, docket, privacy

- **The owner's decisions:** none taken. D1895 `[V]` stays within the brief. The two conditions together, the second sighting, 7 days, four tools and
  the main agent alone are `[I]` in D1896 and come from the design and its attack. "Once for good" is put to the owner in the hand-over.
- **Existing rows and steps:** no line of the docket or of the feature file was changed or removed; no step was worded down.
- **Not done from the brief, and said:** a `status` answer over 4,096 bytes was not recorded with the plugin.
- **Privacy:** the fixtures and all added lines hold no name, account, host or real home path.
