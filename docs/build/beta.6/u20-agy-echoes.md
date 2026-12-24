# u20-agy-echoes: hand-over

Branch `b6/u20-agy-echoes`, from `beta.6/scoping`. Docket D1792 (`[V]`), D1793 and D1794 (`[I]`); D1795 (`[I]`)
was added in the fix round, D1796 is not used. Migration 055. The fix round, at the end, corrects this file where it says so.

## Built

1. **agy's echoes in the index (D1792).** `echoIndexBoundary` sends every `call_mcp_tool` row to `agyIndexBoundary`
   (`src/persistence/echo-index.ts:371`). A search, insert, export, status or import ends at the tool line; a
   delete, merge or clear at the first `Output:`; another server's call is not touched; any doubt ends at the tool
   line. The drain, the import door, the echo heal and the migration all go through it.
   - `echoReindexer` (`src/persistence/echo-reindex.ts:48`) now selects agy's rows as well, so the heal covers them.
   - Migration 055 (`src/persistence/migrations/055_agy_echo_index.ts`) runs the same routine over agy's rows alone
     (`agyOnly`), in every lane.
2. **The reply's word on agy (D1793).** `replyTopOf` (`echo-index.ts:127`) takes the row's tool name. In a
   `call_mcp_tool` row it requires agy's two lines, whole, in order, with `{` right after them, and steps over them
   once. `replyFenceOf` takes the tool name too.
3. **A refused call is an error (D1794).** Cause: agy writes `Encountered error in step execution: {"error":...}`,
   and `classifyExit` looks for `error:`, which is not there. One line-anchored test was added
   (`src/server/event-processing.ts:64`), held by the 1.5.3 fixture's refused export.

Also: `CHANGELOG.md`, `README.md` (agy's known limits), `AGENTS.md`, `ARCHITECTURE.md`, `features/DESIGN.md`.

## The hollow bindings

`tests/read-echo-view.test.ts` staged 20 agy echoes with the bare reply, in 5 tests. **4 of them, in 2 tests, were
hollow**: the closed search shown, and the three imports by path shown. With the real shape and the old reader
those 2 tests go red and no other does. The other 16 are echoes that must be held; they were vacuous about the
reply, since every agy echo was held. All 20 now carry agy's own head (`agyMcpResult`), and a refused call agy's
words for a refusal. No other test file stages an agy echo by hand: `journal-capture` replays the recordings.

`agyMcpResult` and `replayRecordedSession`'s `agyCalls` (`tests/journal/standins.ts`) are derived, not recorded: the
head is copied from the recorded insert and the recorded refused export of 1.5.3, the text after it is what this
build's server answered. The repository holds no recorded agy search, successful export or import.

## Tried and rejected

- Reading the tool from the text before the first `Output:`, as C6a says. See "Wrong claims".
- Making the head optional in an agy row. The brief wants a row without it held, and no recorded result lacks it.
- Letting the migration read every client's echoes. It would have rewritten a store with no agy row where an old
  Claude Code echo was still unhealed.

## What surprised me

- agy cuts a tool result of about 10,000 characters in its transcript and puts a notice and a file path in its
  place (the `subagent` fixture, step 16). A search or export with a large reply therefore stays held on agy, and
  the reply is not in the journal at all.
- An agy status echo stays held (below).

## Choices a reviewer may question

(The first, second, third and fourth stand in D1795 since the fix round.)

- **"More than one `ToolName:` line" is a doubt only if one of them names a treecontext tool.** B line 11 reads
  as any two; C6a says another server's call is indexed whole. Two lines that both name other tools cannot be a
  treecontext call, whose real line is always there unless cut.
- **An agy call retention shortened, its arguments cut before the tool's name, goes to the tool line**, whichever
  server it went to. That is the ruled "any doubt", but it costs: such a call to another server loses its words in
  the index at the next heal. The changelog says so. The same for any call cut at the store's cap. (Changed in the fix
  round: only a call shortened before the upgrade, or one an import brings in shortened, loses its words; the heal no
  longer judges a shortened call.)
- An unknown treecontext tool is indexed by what it was given, as on Claude Code.
- An insert whose note quotes a whole agy call to another server, agy's two lines included, is still read as that
  call and indexed whole, as today.
- The words of D1794 are matched in any client's row, at the start of a line. `classifyExit` does not know the client.

## Wrong claims of the notes and the brief

- C6a, "Read the `ToolName:` lines of the Input only, the text before the first `\nOutput:`": the hook shows only
  the first 500 characters of the arguments there, and agy writes `ToolName` last. For a longer call the line is
  only in the full tail. Read literally, every long call to another server would have lost its index.
  `agyInputOf` reads the tail when the shown Input was cut.
- The same sentence: an `Output:` line inside an argument would end the Input early and hide the real tool. The
  Input now ends at the `Output:` that agy's two lines follow. The boundary itself stays at the first one.
- C6a's line numbers had moved. The recordings' account was right on everything I could check against the fixtures;
  its new shapes (agy 1.6.4) I have only from the account.

## Tests run

One command at a time; all green unless said.

- `tests/agy-echoes.test.ts` (new, 6), `tests/persistence/migration-055.test.ts` (new, 2),
  `tests/persistence/echo-index.test.ts`, `tests/read-echo-view.test.ts`.
- 24 files whose schema number moved to 55: 427 tests.
- Shards journal-recall, journal-orchestration, journal-clients, journal-capture, journal-storage, with
  feature-guards and release-notes-words: 286. Shard journal-workflow-briefs with the agy hook, agy client, hook
  imports, codex turns, event-processing, import cycles, retention and others: 326.
- Typecheck, lint, release-scan: clean. Docket lint: 141 findings, 139 on the base; the two new ones are the
  `[inferred]` marks of D1793 and D1794.
- Not run: the full suite, the full mutation table, the three-OS matrix. `run-manifest.ndjson` is not updated (a
  full run writes it): one new scenario.

## Revert checks and mutants

- The agy branch out of the boundary: the scenario goes red. The step over the head out: 4 tests red, in both
  files. The pre-filter not widened: the migration's test and the heal's go red.
- `tests/mutants/u20-agy-echoes.json`: 18 rows, 18 RED. It holds the brief's five.
- 9 rows my change made stale are re-aimed (7 in `fx20-fence.json`, 2 in `fx18-migration.json`). I ran those and
  the other rows on these files, 48 in all: 48 RED.

## Bindings

One new scenario. hollow 0, half-lit 1, vacuous 0, narrowed 0, unlit 0, absent 0, mirror 0. Half-lit: the scenario
drives a search only; the other seven tools are unit cases, and a delete goes through the hook. The search's scope
is the whole store there, and a control finds the echo by its tool line, so the echo is not absent for another reason.

## Not done

- An agy status echo is still held (next section).
- No recording was copied in. A real 1.6.4 closed search and import by path would replace the derived cases.

## For the owner

(The fix round adds item 4, and says more of item 1.)

1. **An agy status echo stays held.** Its reply says "closed", but it also names the store's own file, and D1624
   holds any call whose text names one. That rule exempts treecontext's own calls by the tool's name, which on agy
   is `call_mcp_tool`. A closed search that quotes such a path is held for the same reason. The brief said to step
   over the two lines and nothing else, so I left it. Recommendation: exempt an agy echo whose own reply gave the
   word, and only that. It hides less, so it is yours to say.
2. **agy says itself when a call failed** (its event's `error` field, the step's `ERROR` status). Reading it would
   make the class agy's word instead of a reading of the text. It is a new rule about agy's events, so nothing was
   built. Recommendation: leave it; the text now gives the right class for the recorded refusal.
3. **Large replies on agy are cut by agy**, so the journal never has them. Recommendation: none needed for beta.6;
   the README could say it.

## Fix round

By a new agent, from the review and the merge gate's notes. Every item the gate required is done; none is rejected.
Under `src/` only `src/persistence/echo-reindex.ts` (the heal) and `agyInputOf` in `src/persistence/echo-index.ts`
changed. The migration file is untouched.

1. **A call to another server stays found after retention shortens it (N1).** The heal passes `skipShortenedAgy`, and
   its page leaves out agy rows marked `_demoted`. The migrations do not pass it, so 055 still judges such a row, once.
   Test: a store that shortens an agy call to another server and an agy insert, then heals; an older server's echo beside
   them is still healed. Red before the fix.
2. **The tool is never read from the reply (N4).** Where agy's two lines are not found, the Input ends at the first
   `Output:` line. Test: the review's composed row, and its mirror for another server. Red before the fix.
3. **The migration past one page (N2).** 501 agy searches, the last in a handoff lane.
4. **"At the start of a line" (N3).** An export through this build's server of a note that quotes agy's words stays a
   success.
5. **D1795 `[I]`** holds the builder's readings, the heal's rule and the exception of N5; D1792 is back to the ruled
   words. The exception is pinned by a test, so that a change to it is seen. It is wider than the review had it: where agy
   left no output, the quoted text needs only a `ToolName:` line and an `Output:` line (run once by hand).
6. **Changelog.** What drops to its tool line, what stays held from before the upgrade, and D1794's headline. The empty
   line that split the list is out.

**Found on the way.** An imported file that carries a call already shortened puts it at its tool line: the import door
stamps from the text it is given (run once by hand; the call imported whole keeps its words). That is `flat-store.ts`,
which the gate did not name, so it is said in D1795 and the changelog and not changed. It also reaches a store exported,
cleared and imported again.

**One narrow case left.** The heal does not repair an agy echo an older server both drained whole and shortened after the
upgrade. An older server steps aside at its next tick once the store is migrated, so I built nothing for it.

**Tests.** `tests/agy-echoes.test.ts`, all of `tests/persistence`, `tests/read-echo-view.test.ts`,
`tests/release-notes-words.test.ts`, `tests/feature-guards.test.ts` and the shards journal-recall, journal-clients,
journal-capture and journal-orchestration: 45 files, 505 tests, green. Typecheck, lint, release-scan: clean. Docket lint
with the corpus: 142, the base's 139 and the `[inferred]` marks of D1793, D1794 and D1795.

**Mutants.** `tests/mutants/u20-agy-echoes.json` has six new rows (24 in all) and one re-aimed (`agy echo: an Output line
in an argument taken for the reply`). Run by name with `--all`: the 24, the nine re-aimed rows of fx18 and fx20, and every
other row on the two changed source files: 53, all RED. Of the 1300 rows here 13 are stale, the count the review found at
the base (unit u21's). The table guard is in u21's branch, not here: on a scratch merge of the base, u19, this branch and
u21 it is green, and the docket lint gives 147, the number the gate expects.

**For the coordinator.** u19's fix round now also adds a line at the end of `features/DESIGN.md`, so u19 with u20
conflicts there as well. Keep both sides.

**Not run:** the full suite, the full mutation table, the three-OS matrix, a live agy session.

**For the owner, changed or added.**

- Item 1 above also covers a closed search or export whose results quote a path under `.treecontext/stores` or
  `.treecontext/shield`: held, for the same reason.
- Item 4: **A cost of the ruling (D1792, D1795).** agy writes the tool's name last. Where it is cut away the journal cannot
  tell a treecontext call from a call to another server, and "any doubt" makes it findable by its tool line only. That
  reaches calls to other servers with long arguments that the size limit shortened before the upgrade, or that an
  imported file brings in shortened, and calls past the store's cap on one entry (about a quarter of a million
  characters). Nothing is removed from the store. Recommendation: accept.
- D1795's readings are for you to ratify or change. Recommendation: ratify.
