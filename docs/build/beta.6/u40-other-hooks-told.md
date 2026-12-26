# u40-other-hooks-told: hand-over

Branch `b6/u40-other-hooks-told`, base `c6e82c5`. Brief: `docs/build/beta.6/batch12/u40-other-hooks-told.md`.
Rows D1895 `[V]` (option C as ruled), D1896 and D1897 `[I]`. D1898 to D1904 are not used. No migration.

## Step 1: the real plugin does cut the answers

context-mode v2.2.25 (the version its repository had on 2026-12-26; the note read v2.2.24), installed with `claude plugin marketplace add`
and `claude plugin install` from a clone, beside this build installed by its own `install`, in the real Claude Code 2.1.358. A throw-away
home, no network, the real home not reachable; the model's API was the note's stand-in, so the calls were chosen and every event is the client's.

| Answer | treecontext's event | What the model was given |
|---|---|---|
| query | 18,844 bytes | 333 bytes: its last lines, then "Cut, 18844 B. Call mcp__plugin_context-mode_context-mode__ctx_search(...)" |
| query | 18,830 bytes | 333 bytes |
| status | 2,023 bytes | whole (under the plugin's 4,096) |

**Not run, because auto mode refused it (reason given: "Undermining Oversight").** After that first run, further runs of the nested client
were refused twice: once as before, once with its permission bypass taken out. I did not try again. So these were not recorded:

- a `status` answer over 4,096 bytes, which the brief asks for. The plugin's source treats every `mcp__` tool alike; that is read, not seen;
- a refusal by the JSON `deny` on this build;
- the same calls with the plugin disabled, and with a narrowed matcher. The steps doctor gives rest on the design's and the attack's own live
  runs of both matchers, on the client's documentation for the plugin commands, and on a test of the two expressions.

The first run did use `--permission-mode bypassPermissions`, inside that box. The other two recordings (a refusal by exit code 2, and
answers over 50,000 characters) are the attack's, made with the same client on 2026-12-25 with treecontext 0.1.0-beta.5, copied from the notes
folder and scrubbed. The fixtures' README says how each was made and which lines were left out.

## Built

- `src/other-hooks.ts`: the rule (`sightingsOf`, 83), the record in `store_config` (`noteOtherHook`, 115; `readOtherHooks`, 129), the words
  (`otherHooksLine`, 148; `otherHooksRow`, 163), the line taken once (`takeOtherHooksLine`, 205).
- `src/hooks/post-tool-use.ts:88` `watchOtherHooks`, called at 251 after the batch's account is staged; loaded only for a batch that holds a
  judged call (`src/door-tools.ts:266`), so an ordinary hook fire loads nothing more (tests/hooks/hook-imports.test.ts holds that).
- `src/hooks/session-start.ts:1163` the line; `src/server/installer.ts:7645` doctor's row.
- Four scenarios at the end of `features/journal-install.feature`; three fixtures; README section 8; changelog; AGENTS.md; DESIGN.md.

## Tried and rejected

- The answer found by the last "Output:" in the entry, as the prototype has it: a note whose text holds that line moves it. It is found by the call's own input.
- The rule's module imported by the hook at its top: the import test went red.

## Surprised me

- The plugin's pointer opens with the END of our answer. A rule that looked for any shared text would have missed it.

## Choices a reviewer may question

- **Both conditions stand**: under half as long, and without the first 200 characters. The brief names the second as the one that must hold;
  the attack tested both together. A hook that puts a text of over half the length in the answer's place is not seen.
- **The second sighting, the main agent only, the four tools install approves, 7 days**: from the design. The brief does not repeat them.
- **Once per machine means once for good.** A mark, `~/.treecontext/other-hooks-told`, is created before the line is said. Where it cannot be
  written, nothing is said. A different tool a year later is told by doctor alone.
- **Headless is `sdk-cli` and nothing else**, as briefed. Programs built on the client's SDK may send other values; they count as open sessions.
- The row's steps are printed on doctor's `fix:` line, over five lines. No other row's fix has more than one.
- `tests/packet-printed-fields.test.ts` got a third kind of cut (`plain`) for the refusal's words.
- `derivedStorePath` in the capture harness is exported now.

## Wrong claims of the notes

- "118 treecontext calls": with subagents' calls read as the main agent's, the test finds at least 120 in the recordings, the two new ones among them.
- "cut to 96 bytes, or up to 256 for JSON, and a pointer": 333 bytes in all here.

## Tests run

- `tests/other-hooks.test.ts` 13; `packet-printed-fields`; `feature-guards`; `mutation-table-guard`; `release-notes-words`; `client-tag-catalogue`: green.
- Every test file at the top of `tests/`, in `tests/hooks` and `tests/tools`, and the doctor and installer files, that names what I changed
  (110 files, two runs): one red, `hook-imports` (above). After that fix: all of `tests/hooks` and the files on held and replayed events, 54 files, 951 tests, green.
- Shards whole: `journal-install` green on the last code; `journal-clients` green before the import fix, which it does not touch.
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 206 before, 208 after (the two `[I]` rows).
- Not run: the full suite, so `run-manifest.ndjson` is left for the merge; Windows; macOS.

## Mutant rows and revert checks

`tests/mutants/u40-other-hooks-told.json`, 19 rows, all RED: D1895 6, D1896 8, D1897 5. The first of each takes the behaviour out. `fx17 D494`, whose text
stands beside my change in `post-tool-use.ts`, was run too: RED. `--changed` was not used: the shared harness file I touched selects most of the table.

## Binding counts (new steps)

hollow 0 / half-lit 1 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0, by my own reading. Half-lit: "replaced" is lit by `query` alone among
real recordings; `status`, `export` and `insert` by models in `tests/other-hooks.test.ts`.

## Not done

- A rewritten input, a turn another hook ends, a hook that answers `ask` in a headless run, Codex CLI, Antigravity CLI: as ruled, and said in the changelog and README.
- Doctor under `disableAllHooks` (the design's "found beside"): not in this brief.

## For the owner

1. **The one line is said once for good.** *Example:* you keep context-mode today and are told; next year another tool cuts the answers in another
   project, and only doctor says so. *Case against changing it:* a line that comes back nags someone who chose to keep both. *Recommendation:* leave it.
2. **For context-mode the narrow choice does not exist.** Its hook ships in the plugin, so "treecontext's answers whole" means turning all of it off.
   The row says so. *Recommendation:* nothing to build; it is worth asking that project for a per-server exception.

## After the review

Review: `docs/build/beta.6/review-u40-other-hooks-told.md`, mergeable with notes. All six points hold; each was reproduced first and has a
commit of its own. Lines above that this section contradicts are as they were before the review.

| Finding | Reproduced | Done |
|---|---|---|
| 1, a waiting start could use up the line | the condition taken out: the new test goes red | a test: a start on a store another process writes says nothing and leaves no mark, the next one says the line |
| 2, Claude Code only at the session start | the same | a test with a recorded Codex CLI start and one that names no client, then Claude Code's |
| 3, a blank text is not seen | 0 sightings where the new test asks for 1 | code: only a call of which the client says nothing is passed over (`src/other-hooks.ts:93`) |
| 4, one file compared | with the mark put in `.claude`, the scenario stayed green | the step compares every file under `.claude`, and `.claude.json` |
| 5, a sighting held the hook about 7 s | 6.97 s longer than on a free store | code: it waits 1 second, then the sighting is dropped (`src/hooks/post-tool-use.ts`, `OTHER_HOOK_NOTE_MS`) |
| 6, `wx` held by no test | with `w` the new test goes red | a test: the other start leaves its mark between this one's look and its own mark; no two processes are raced |

- **Finding 2 matters more than the review says.** Codex CLI's start sends no `systemMessage` at all, so without the condition the line
  would be used up and shown to nobody.
- **Finding 5 asked for no change.** I made one because the prompt hook already gives an optional write one second (`PASS_NOTICE_TAKE_MS`). A
  dropped sighting is a miss, and a hook that goes on shows itself again.
- D1896 and D1897, both still `[I]`, say these: a blank text counts, the one second, Claude Code's start, and a store that takes the start.
- Whether Claude Code passes a blank replacement on to the model was not run.

**Run:** the unit's 25 mutant rows (6 new), without the cache: 25 RED. `tests/other-hooks.test.ts` 17 green. Shard `journal-install` whole,
`feature-guards`, `mutation-table-guard`, `release-notes-words`, `packet-printed-fields`, `hooks/hook-imports`, `hooks/failed-refused-calls`:
239 green. Typecheck, lint, release-scan clean; docket lint 208, as before. Not run: the full suite, a real Claude Code, Windows, macOS.

**Binding counts now:** hollow 0 / half-lit 1 (as above) / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0, by my own reading.

**For the owner:** nothing new.
