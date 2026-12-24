# u20-agy-echoes: review, round 1

Branch `b6/u20-agy-echoes` at `1bc177c`, read against `batch6/u20-agy-echoes.md`, D1792 to D1794 and recs-turns
(Part 2, B lines 11 and 12, C6a, T6). Worktree clean and HEAD unchanged at the end; probe files deleted.

VERDICT: MERGEABLE WITH NOTES

The three items are built as briefed. The loosening of item 2 held under every attack I tried. No finding shows held
text. N1 is the one I would fix before the merge: the index loses words it does not need to lose. N2 to N6 are cheap.

## Findings

### N1. A call agy made to another MCP server drops out of search after retention shortens it, at every later sweep

`src/persistence/echo-index.ts` `agyInputOf` / `agyIndexBoundary`, reached from `healEchoIndex`
(`src/persistence/echo-reindex.ts`).

- Reproduction (executed on a temp store with a small byte budget): an agy `create_issue` call with arguments over 500
  characters is stored and found by a word of its body. `retentionSweep()` demotes it: still found. `healEchoes()`
  runs: no longer found, by any word but its tool line.
- Cause: demotion keeps the preview, whose Input is cut at 500 characters. agy names the tool last, so the name is
  gone, and the heal reads that as a doubt.
- It is disclosed (changelog, hand-over) and "cut away" is in D1792's own list of doubts. But the row also says
  another server's call is indexed whole, "as before", and this is not only a cost of the upgrade: it happens to calls
  this build drained and had already judged whole, for as long as the store lives.
- Fix: the doubt is real for rows shortened before the upgrade, and migration 055 settles those once. In the heal
  (not in the migration), leave an agy row with `_demoted: true` alone. A treecontext echo demoted afterwards keeps
  its narrow boundary, since demotion never widens one, and a server older than the schema steps aside (D265). Add a
  test that demotes and then heals, correct D1792 and the changelog sentence.
- If it is not fixed, move it from "Choices" to "For the owner".

### N2. Migration 055's page loop is not bound

`src/persistence/migrations/055_agy_echo_index.ts:24`. Hand mutation: stop after the first page. All four of the
unit's test files stay green. A store with more than 500 agy MCP calls would keep the rest indexed whole; in a handoff
lane nothing would heal them later. The code is right; the test holds nine rows. Fix: a case with more than
`ECHO_REINDEX_PAGE` rows, and a mutant row.

### N3. "At the start of a line" (D1794) is not bound

`src/server/event-processing.ts:64`. Hand mutation: drop the `(?:^|\n)`. Green. Fix: one negative case in
`tests/agy-echoes.test.ts` (the words in the middle of a line stay a success), and a mutant row.

### N4. The boundary reads agy's reply when agy's two lines are missing

`src/persistence/echo-index.ts`, `inputFrom` inside `agyInputOf`. When the arguments are over 500 characters and the
output has no head, `ends` holds only the separator, so the "shown Input" runs through the Output.

- Reproduction (composed row): `treecontext_query` with an 800-character query, output `ToolName:\nsearch_issues\n`
  with no head: boundary `null`, so the echo is indexed whole. The same shape on another server's call goes to the
  tool line.
- D1792 says the tool is read "never from its reply". No recorded result lacks the head (census below), so this waits
  for an agy that changes it.
- Fix: where `AGY_OUTPUT_RE` finds nothing, end at `inputEnd(rest)`, whether or not a separator follows.

### N5. An insert whose note quotes a whole agy call to another server is indexed whole, its reply included

`agyIndexBoundary`. Confirmed: `boundary === null`. The builder reports it, and C6a read literally gives the same
answer. It still breaks D1792's "replies never". It affects the index only, nothing held is shown. It is acceptable
to leave, but the docket row should name the exception.

Related: the `[V]` row D1792 carries a narrowing that is the builder's. B line 11 says a doubt is "no `ToolName:` line
in the Input or more than one"; the row says more than one "with a treecontext tool among them". The reason given is
sound, but the owner did not rule it. Mark it as the builder's in the row's `#` comment.

### N6. The changelog does not say that searches already recorded stay held

`CHANGELOG.md`, the D1793 entry. The `_output_fenced` stamp is set only at the drain, and `v0.1.0-beta.5` already
carried the fence word. So an agy search or export journaled by beta.5 with "closed" in its reply is still held after
the upgrade; only imports by path are shown retroactively. That is fail closed and within D1622. The entry reads as if
every record were shown. Add one sentence, as the D1794 entry has.

## For the owner (the builder's list, checked)

- The agy status echo that stays held: confirmed. A closed agy search whose results quote a path under
  `.treecontext/stores` is held for the same reason (executed). The builder was right not to decide it: the brief said
  "nothing else". I agree with the recommendation.
- agy's own `error` field and `ERROR` status: rightly not built.

## Boundary inventory

| Door | Far side | Provenance of the stand-in's input |
| --- | --- | --- |
| agy's transcript, a call's result | agy 1.5.3 | head and refusal words copied from the recording by `agyMcpResult`, which throws if the recording changes; the reply is this build's server's own. Derived, and says so |
| agy's PostToolUse | agy 1.5.3 | the recorded event, tool and arguments replaced (`agyCalls`) |
| a store of an earlier build | schema 54 | composed by the hook's composer, rewound; no store written by a real beta.5 |
| agy 1.6.4 | recordings of 2026-12-24 | account only, not in the repository; cited, not copied |

Who enumerated each "every": the eight treecontext tools by `FIRST_LINE_TOOLS`, import and the default branch; "every
tool result begins with the two lines" by my census.

## What ran, per rung

- **Far side first.** Census of `tests/fixtures/agy-hooks/1.5.3/transcripts`: 23 of 23 tool results begin with the exact
  two lines; the 3 results without them are system messages, no tool's. Exactly 1 step has status `ERROR`, and it
  carries the words D1794 reads. README's "a failed step is known by the words" rests on that one step.
- **Attacks on the step-over** (executed): a forged head and word in the arguments, with and without a captured
  output; the same in arguments past the preview; CRLF lines; text after the reply; an empty output. All held. The
  builder's 14 malformed shapes for a read and an import: all held.
- **Mutation.** The unit's 18 rows with `--all`: 18 RED. Nine of my own on four test files: 6 RED; N2 and N3 survived;
  one more survived and is equivalent (the head's `^` dropped: the slice still starts at 0, so the JSON never parses).
- **Stale mutant rows.** Every row of the table counted against its source at the base and at HEAD: no row this diff
  made stale is left. 13 rows do not match exactly once, the same 13 as at the base (u21's).
- **Executing the built thing.** Five recorded sessions replayed through the installed hook commands and the drain:
  each `call_mcp_tool` row ends at 19 characters, the refused export is an error, shell and file calls are as before.
- **Tests.** 71 files, 1301 tests, all green: every test file in the diff, every one naming a function, constant or
  string it changes, the agy hook's files, seven shards, feature-guards, release-notes-words. Typecheck, lint and
  release-scan clean. Docket lint: the unit's only findings are the two `[inferred]` marks.
- **Not run:** the full suite, the full mutation table, the re-aimed rows of `fx18` and `fx20` (checked only for
  matching their source once), the three-OS matrix, any live agy session.

## Counts

hollow 0, half-lit 1 (the scenario drives a search alone; the other tools are unit cases, as the builder says),
vacuous 0, narrowed 1 (N3), unlit 1 (N2), absent 1 (demotion followed by the heal, N1), mirror 0.

The builder's count of hollow agy cases (4 of 20, in 2 tests) agrees with the mutants: the step-over removed turns
exactly those two tests of `tests/read-echo-view.test.ts` red.

## Scope and privacy

Nothing outside the brief, none of u19's or u21's files. `AGENTS.md` names 053 and 054 as well as 055, which fills a
gap. No home path, host or account name in the added lines. No recording was copied in.
