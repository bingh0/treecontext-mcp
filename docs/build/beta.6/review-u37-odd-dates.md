# Review, round 1: u37-odd-dates

Branch `b6/u37-odd-dates` at 39bff98, against its base faa381f (u31). All runs were in scratch clones of the two commits, with
throw-away homes. The builder's worktree is clean and its HEAD unchanged. Load was between 3 and 15; no failure looked like load.

VERDICT: MERGEABLE WITH NOTES

The fix holds. The finding's file, through the real import tool, no longer stops any reader I ran, and an ordinary entry's moment prints
byte for byte as before. There are five notes. Note 1 is a wrong fact in the public changelog and in a docket row: correct it before
the gate. Note 2 is a sentence the docket says is written and is not. Notes 3 to 5 are small.

## The finding's file, base and branch

Both commits built, `serve --capture` over stdio, the built hooks and commands, in a real repository. The file held an entry dated
`1e18` whose id has a line break and passes 64 characters, a brief and a checkpoint, each with `1e18` in its metadata too.

| Reader | Base | Branch |
| --- | --- | --- |
| search "rework the importer", by time range, newest first | fail | work |
| export of the whole journal, inline and to a file, and by id | fail | work |
| read of the run, lookup of its key | fail | work |
| merge of a namespace, `stores merge` | fail | work |
| `treecontext export --whole`, `--run` | fail | work |
| status, import again, `stores list`, `backup`, `doctor` | work | work |
| the packet after `/clear`, a compaction, a fresh start | work (u31) | the same |
| delete by the id the search gives | no search gives it | deleted, and no longer found |

On the branch the same run also passed for `1e999` and `-9e15`.

## An ordinary entry, byte for byte

One file of 60 entries under twelve dates a calendar holds (the current ones, fractions, 0, before 1970, the years 0, 9999 and 10000,
and both ends of the calendar), then the status, five searches, 24 reads of runs, a whole export, the first message's and
the packet's moment, the compaction line, the doctor's row and what the sweep leaves. Base and branch gave the same text throughout, but
for this machine's own clock. A search over 9,000 entries took the same time on both.

## Notes

### 1. "Every release since beta.1" is wrong: the search fails since beta.3

`CHANGELOG.md` (the D1887 line) says the failed searches, exports, merges and clean-up are in "every release since `0.1.0-beta.1`", and
quotes node:sqlite's error. The comments of D1887 in `features/DOCKET.md` and the entry in `features/DESIGN.md` say the same. But the releases up
to beta.2.1 used better-sqlite3, which rounds such a number. I ran the tagged sources with one entry dated `1e18`:

| Release | Search | Whole export | Sweep |
| --- | --- | --- | --- |
| beta.1 | works | works | works |
| beta.2.1 | works | works | works |
| beta.3 | "Value is too large..." | the same | the same |

What is as old as beta.1 is the other fault, a date written as text (D1888: the status, the entry the sweep leaves), by its source. D1889's
"since beta.1" fits the source too.

Fix: "Every release since `0.1.0-beta.3`" in the D1887 sentence, and the same in the docket's comment and in DESIGN.md. No row's text changes.

### 2. The docket says a point is "For the owner" that is not there

D1889's comment says the lists that give the newest first still begin with such an entry, and that this is "under 'For the owner'" in
the hand-over. The hand-over's item 1 is about dates a calendar holds, in the ranking and the sweep. Nothing there names those
lists, and the section on the order by time names `sort_by` alone, though the brief asks what every such order does today.

It matters in the packet. Run on base and branch, through the real import tool and hook: a checkout has a real brief, then a file brings a
brief and a chapter summary dated `1e18`. A fresh start shows only the file's brief, as "0 minutes old", for good. The handoff's
line names the entry dated `1e18` as the file's newest chapter summary, ahead of one with a real date. By D1889's own reason, a date
no calendar holds says nothing of how new an entry is.

Fix: add to item 1 that the packet's brief, its pointers and its handoff line, and the status's list, take such an entry as the newest,
with this example. No code in this unit: it would touch how the packet picks its lines, and u31's item 2 already asks about the brief.

### 3. A place in the list of moments is not only this machine's own: the doctor loses its rows

The hand-over leaves the field checks and the held events, "since this machine's own clock writes them and no file does". An archive's
restore writes them too: `restoreArchivedHeldRows` (`src/persistence/held-events.ts`) takes a workflow launch's `launched_at` and `unlisted_at`
from the file. `src/field-check.ts:699` and `:700` then write `unlisted_at` with `toISOString`.

Run with the built `doctor`, after a restore whose launch has `unlisted_at` of `1e18`: the rows "Workflow runs" and "Session ends" are
gone, with no word why, on base and branch alike. With an ordinary date both are there. The status reads the same launch
well now ("unknown (no calendar holds ...)"; the base says "NaN-NaN-NaN NaN:NaN").

Only the library's plain import restores an archive, never the import tool or the command, so no teammate's file can do it. Fix: `isoMoment` for `iso`
in `field-check.ts` (one line), a test and a mutant; or correct the sentence. Everything else in that list I read and agree with.

### 4. The ranking's test cannot see the order it sets

The test for D1889 has two entries. With `newness(b) - newness(a)` turned back to `b.createdAt - a.createdAt` in `src/flat-store.ts`, all 31
tests pass, since two entries then share one rank. With three (one dated `1e18`, two real dates) that mutation puts the odd one second. The code is right:
my three-entry test passes on it in three import orders. Fix: a third, older entry in that test, and this mutation as a row.

### 5. Six moments of a run's read have no test, and two are easy to reach

Turning `isoMoment` back to `toISOString` survives for `closed_at`, `noticed_at`, `archived_at`, `launched_at`, the client's words and
`imported_at` in `src/run-read.ts`. The hand-over counts this as one unlit, honestly. A restored archive reaches `noticed_at` and
`launched_at`: I ran it and both read "unknown (no calendar holds ...)". Fix, if cheap: two launches of one run in the restored half of the test.

## Found beside it, not this unit's

A restored checkpoint whose number is `1e18` makes every later checkpoint under that key fail: on the base with "Value is too large", on the
branch with "UNIQUE constraint failed", since one past `1e18` is `1e18` again. A handoff file cannot do it (its number is a
claim; I ran that insert). D1887's words do not promise an insert. Say it under "Not done".

## My own list of places

I listed every place that turns a stored moment into text or a number, from the source, before I compared.

- **As text.** Every place a stored entry reaches is in the builder's table and uses the helper. Outside it: note 3. The two sites in `src/server/ingestion.ts`,
  those of the gap ledger, forks, leases, session ends and the install record are written by this machine alone.
- **As a number.** Read under the two ways to open a store. No other connection of `src` opens a journal (`install-state.ts` opens install's own
  record). No SQL function in JavaScript is registered, which would have been a second door for such an integer.
- **Reads run twice.** Only after `ERR_OUT_OF_RANGE`, and never for a write. All nine `RETURNING` statements of `src` match the pattern that says
  "write"; the one read that starts with `WITH` does not.
- **As an age.** `ageText` throws on no number.

## The ladder

**Boundary.** The foreign party is whoever edits a handoff file; the doors are the import tool, the command and the library's restore. The files are
written by hand, by the tests and by me, as that person would. The other far side is node:sqlite, which is the real one everywhere.

| Rung | What ran | Result |
| --- | --- | --- |
| census against the outside | my own list of places against the builder's; three tagged releases | notes 1 and 3 |
| the built thing | both commits built; server over stdio, hooks, commands, doctor | notes 2 and 3 |
| mutation | the unit's 28 rows: 28 RED. The 16 rows of other units in `node-sqlite.ts`, `heard-at.ts`, `packet-limit.ts`: 16 RED. My own 16: 8 RED, 6 are note 5, 1 is note 4, 1 gives the odd entry the oldest's rank instead of one after it, which changes no order I could make | notes 4 and 5 |
| revert | the new tests on the base's source: 27 of 31 fail; the 4 that pass are the dates a calendar holds | none |
| recorded payloads | none new; the hook test uses the harness's payloads | not needed here |
| a driven Claude Code session, Windows, macOS | not run | |

Hollow 0, half-lit 0, vacuous 0, narrowed 2 (the builder's own; note 4), unlit 1 (the builder's own, note 5), absent 1 (note 3), mirror 1 (the builder's own).

**Checks run.** `odd-dates` 31, `journal-handoff` 22 of 22, `packet-printed-fields`, `developer-turn-forgery`, `retention-archive`, `workflow-result-line`,
`hook-imports`, `release-notes-words`, `feature-guards`, `mutation-table-guard`: no failure. Typecheck, lint, release-scan: clean. Docket lint with
the corpus: 151 on the base, 154 on the branch, as the hand-over says.

**Not run.** The full suite. The other mutant rows of the other changed files, over 350, which the builder did not run either.

## Other things checked

- **What is the owner's.** No `[V]` row changed. The sweep's part of D1889 goes past the brief, is `[I]` and put to the owner. I agree
  with it: without it, this unit's own fix would send the present session to the archive.
- **At the import.** Nothing is refused or changed (D164, D165).
- **Outside the brief.** Nothing. The one re-aimed mutant follows the changed source.
- **Private names.** None in the diff.
