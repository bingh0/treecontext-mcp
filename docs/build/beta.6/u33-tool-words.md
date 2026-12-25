# Hand-over: u33-tool-words (beta.6 batch 10), builder

Branch `b6/u33-tool-words`, from `beta.6/scoping` (682a4a2). Docket D1869 to D1872, all `[I]`, each citing the audit's
finding (4-tools, W1 to W4). D1873 is not used. The brief is `docs/build/beta.6/batch10/u33-tool-words.md`. One commit
for each fix: 96e56cd, 74840a8, 15734ad, 4497c4f.

**Read first: fix 3 is built in part.** The brief takes D1623 for an `[I]` row. It is not: D1696 (2026-11-30, `[V]`)
ratifies it, the clause on the session read and the run's export included. By the batch's rule I left those out, and the
reply of a file written too, because of D199. They are the first question under "For the owner".

## What was built

1. **The delete tool says what it leaves (W1, D1869).** `treecontext_delete`'s description
   (`src/server/server.ts:2123`): the record of the call that wrote the entry, and of any call whose reply showed it,
   keeps the text; delete those entries too; `treecontext_export` with `writer` lists them. `docs/security.md:177`, the
   paragraph "What a delete leaves", says the same, and names the staging copy, backups, archives and handoff files. Words only: D261 and D269
   keep the record. The finding named the insert's record alone; my run found the text in a search's and an export's
   record too, so the words say "any call whose reply showed it".
2. **A delete names what it leaves retired (W2, D1870).** `FlatStore.delete` returns `DeleteResult {leftRetired}`
   (`src/core/types.ts:21`), read in the delete's own transaction (`stillRetiredBy`, `src/flat-store.ts:3949`): every
   entry that says it was superseded by the deleted one and was not made live again, newest first. The tool's reply
   gains `left_retired` (the ids) and `left_retired_note` (they stay retired; insert the text again as a new entry to
   bring one back) at `src/server/server.ts:2140`, and only where there is such an entry. Nothing is restored (D185).
3. **A refusal says the fence closed (W3 in part, D1871).** `closedReply` and `readError`
   (`src/server/server.ts:473`, `:477`), `quotesNoEntry` (`:105`), `replyFenceClause` (`:97`). The table below has every
   reply. README's paragraph on `fence`, the two tool descriptions and AGENTS.md now name the replies that carry none.
4. **`sort_by` is described as it works (W4, D1872).** The parameter's description (`src/server/server.ts:1393`) and
   the skill's section on questions of time (`src/server/instructions.ts:92`). The skill's line for "what was I working
   on recently" gives a period and the order. What a search returns is unchanged (D56). The instructions card is
   unchanged, byte for byte.

Also: `features/DESIGN.md` (the tool surface's sentence, the fence's, a change-log line), four entries in `CHANGELOG.md`
under "Unreleased", and 22 mutant rows in `tests/mutants/u33-tool-words.json`. Two rows of `tests/mutants/fx20-postcompact.json`
are re-aimed, because the text they find changed.

## Every reply of status, search and export

The list is code: `SITES` in `tests/tool-words.test.ts`, 19 places, held against the source of the three handlers, each
asked for through the real server.

| Reply | Word | Reason |
|---|---|---|
| search: hits | computed, as before | the hits went through the fence |
| search: list of lanes with no summary | none | a lane's label comes from the client's own run file; D1623 |
| search: key lookup | none | it holds checkpoints' text; D1623 |
| search: an error | **closed, new** | the server's words on the arguments |
| status | closed, as before | D1623. Its shape is u29's |
| export: an id's first characters that fit several (entry or session) | **closed, new** | ids, a kind word, ages |
| export: one entry over the reply ceiling | **closed, new** | the id and two sizes |
| export: one entry | computed, as before | opened for an entry of a fenced kind |
| export: a session read, found or not | none | D1623, ratified by D1696. For the owner |
| export: a writer's trail | computed, as before | opened for `claude-code` |
| export: a refused path | **closed, new** | the path asked for, the project's directory |
| export: a run (inline, to a file, empty, its warning) | none | D1623; the file's reply also quotes the end of a first moment's text |
| export: the whole journal's warning | **closed, new** | a warning and a count |
| export: a file written | none | D199: the name and the counts only. For the owner |
| export: inline handoff | computed, as before | the whole form says opened |
| export: an error | **closed, new** | as for a search |
| an error of the language (search, export) | none | its text can quote a stored value |
| "restart this server" (an older server, a newer store) | none | one plain line, not JSON; D265 |
| a reply shielded to a file | none | D1623 |

An error raised inside `treecontext_status`, and an argument the SDK refuses, are the SDK's own plain text and carry no
word. Status is u29's.

**Can text that Claude Code wrote reach a closed reply?** No, by what each is made of:

- The refusals, the ambiguous reply and the warnings are built from the call's own arguments, ids, kind words, ages,
  paths, sizes and counts. None reads an entry's content.
- The caller's argument repeated in an error is in the record's Input already, which every reader is shown (D1711).
- An error's text is the one open door, so `quotesNoEntry` is strict. It accepts this package's errors and plain
  `Error` objects (the server's own, SQLite's, the file system's). `JSON.parse` quotes the bytes it met, and a
  TypeError can quote a string: these are `SyntaxError` and `TypeError`, and they say nothing. The test throws each kind
  through the real server, and its control shows that the language does quote the fenced words.

## The reproduction, before and after

A throw-away home, the built package installed in it, 18 calls journaled through the installed hooks, the trail read
back: **12 of 18 records were held before, 6 of 18 after.** The six are the lane list, the key lookup, the two session
reads, the file written and the run with no rows. The delete of the newer plan said `deleted: true` alone before; now
it names the older plan. The deleted text is still in three records and in no search, as ruled.

## Tried and rejected

- **The brief's full list for fix 3.** I built and tested it: a session read, a file written and a run's empty and
  warning replies said closed, by a row that amended D1623. The docket lint named the rule it broke ("an interviewer
  may not rewrite the visionary"), and D1696 confirmed it. I took those four out before the commit.
- **Marking every error closed.** `JSON.parse` on a damaged row quotes the row.
- **A word on the key lookup or a run's export computed from what they hold.** That is a wider change to D1623.
- **`left_retired: []` on every delete.** D1772 `[V]` has the reply of a plain delete; it is as it was.
- **Passing `sort_by` to the store.** It reverses D56, as the audit's second reading found.

## What surprised me

- A delete run by the tool leaves the text in more records than the insert's: every search and export that showed it.
- The audit's second reading found that the scenario tagged D56 stays green when the order is passed to the store,
  because its strongest match is also its oldest. The D1872 scenario tells the two apart (its mutant [3]).
- The held line's reasons ("a reply that may quote...") are still not exact for a key lookup. The line is pinned in
  feature files, and I did not reword it.

## Choices a reviewer may question

- An id's first characters that fit several **sessions** say closed, although a session read says nothing. D1623 is
  older than D1750 and does not name this reply.
- The README and the descriptions list the replies with no word. If the owner accepts the first question below, those
  lists get shorter in five places (README, the export description, AGENTS.md, DESIGN.md, `SITES`).
- `SITES` fails on any new reply in the three handlers. **At the merge of u26 and u29 it will fail until each new or
  changed reply has its row.** That is its purpose, and the message names the line.

## Wrong claims of the notes

- The brief: "D1623 is an `[I]` row". Ratified by D1696, `[V]`. The audit's second reading has the same slip.
- The brief names `tests/instructions-drift.test.ts` and `tests/readme-commands.test.ts`; both are in `tests/server/`.

## Checks

| Check | Result |
|---|---|
| Docket lint with the corpus | 145 before, 153 after: 8 "inferred", two for each of my rows |
| Typecheck (three parts), lint, release-scan | clean |
| Mutants of this unit | 22 of 22 RED |
| Mutants of others that this change touches | 41 of 41 RED (u14 D1772 [1] to [3], `fx20-fence.json` on the two files, the two re-aimed rows) |
| `tests/tool-words.test.ts` | 8 passed |
| `tests/feature-guards`, `release-notes-words`, `mutation-table-guard` | 20, 15, 1 passed |
| `tests/server/`: `flat-store-server`, `export-prefix`, `instructions-drift`, `readme-commands`, `query-telemetry`, `handoff-path`, `stale-schema-reply`, `schema-write-guard`, `echo-heal` | 5, 33, 20, 30, 9, 19, 3, 44, 41 passed |
| `tests/`: `read-echo-view`, `search-placement`, `pointer-label`, `run-export`, `run-import-rule`, `key-lookup`, `session-told-by-call`, `agy-echoes` | 18, 10, 5, 24, 13, 29, 39, 7 passed |
| `tests/search-aside.test.ts` | the 4 tests that delete entries passed (81 s); **the other 41 were not run to the end** |
| Scenarios: the new ones; the delete and clear ones of `journal-storage`; the handshake and skill ones of `journal-agent-surface`; the related ones of `journal-orchestration` and `journal-handoff` | passed |
| `journal-clients` shard, whole (README changed) | 65 passed |

- `tests/search-aside.test.ts` whole was stopped twice by my time limit (100 s in a five-file run, then 280 s) at a load
  average of about 50 to 67. Its tests have limits of 240 s each; nothing in it had failed.
- No full suite was run, as the batch says. `run-manifest.ndjson` needs the coordinator's update for the new scenarios.
- Revert checks: scenarios D1869, D1870 and D1872 were red before their fix, for the finding's reason. For D1871 the
  mutants [1] to [3] put the old replies back, and are RED.

New bindings (5 scenarios, 9 cases with the outline's): hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 0, absent 0,
mirror 0, by my own reading. One limit: the PostToolUse payloads are made from the server's real replies in the
client's recorded shape. They are not recordings.

## For the owner

1. **May the record of a session read, of a handoff written to a file and of a run's export that wrote nothing be
   shown?**
   - Example: an agent writes `handoffs/plan.json`. The next day it reads its own record of that call. In place of
     "Wrote 1 entry to handoffs/plan.json." it finds "(not shown: a reply that may quote the text Claude Code writes by
     itself, ...)".
   - Why it is asked: you ratified D1623 with D1696, and it says that a session read and a run's export carry no word
     and are held. D199 says that only the file's name and the counts come back when a file is written; the word would
     be a third thing.
   - The case against: the rule "these kinds of read are held" is simple, and a reply that later gains an entry's text
     would then show it unless someone remembers the word. `SITES` in the tests guards that now.
   - Recommendation: yes for these replies, none of which can hold an entry's text. A run's export that holds rows, and
     the key lookup, stay held. The work is small: three replies, one step of `journal-handoff` that pins the exact
     keys, and the lists named above.
2. For your read, no action needed: D1869 to D1872 are `[I]`. A delete brings back nothing (D185) and leaves the
   record of the call (D269), as you ruled; the tool now says both.
