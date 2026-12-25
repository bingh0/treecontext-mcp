# Unit u38-docs: the documentation says what beta.6 does

Branch `b6/u38-docs`. Base: `beta.6/scoping` with every unit of beta.6 merged (batches 1 to 10, u27, u29).
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Docket range D1890 to D1894, only if a sentence
needs a row; this unit rules nothing and builds no behaviour.

## What is wrong today

The audit of 2026-12-24 read the documentation against the build: 12 findings confirmed and five more found by the
second reader, none needing a ruling. Since then units u22 to u37 and u29 were merged, and each left sentences for
this unit. The pages a developer and an agent read (README, CHANGELOG, `docs/`, the reference skill and the
instructions card in `src/server/instructions.ts`, the tools' descriptions in `src/server/server.ts`, the block
install writes into AGENTS.md) must say what the merged build does, no more and no less.

## The rule of this unit

**No sentence is written from a note.** The table below was true of the build at 08f8077 with u23 and u24 beside it;
line numbers have moved and several rows were settled or changed by later units. For every row: find the place as it
stands now, run the built thing in a throw-away home (the installed hooks and the built server, recorded payloads
where the fixtures hold them), and write the sentence that is true of what you saw. Where a row's sentence is no
longer true, write the true one and say so in the hand-over. A sentence you could not check by running is listed as
such in the hand-over, with why.

Behaviour is not changed. If a page cannot be made true without changing the build, leave the page as it is and
put the case under "For the owner".

## The audit's table (second reader, 2026-12-25)

| # | File, place | The true sentence |
| --- | --- | --- |
| 1 | README 1727 to 1730 (B1) | "A task notification ends at its closing tag alone on a line, so what you type after it stays your turn, whatever tags it holds. Two edges remain, and both show a turn and hide nothing: a report that quotes that closing tag alone on a line (Claude Code 2.1.327 and 2.1.328 pass reports on unescaped), and a closing tag followed by a space or a carriage return, read as yours." |
| 2 | README, before 181; pointer at 136 (W2) | "**Upgrading to `0.1.0-beta.6`.** Run `treecontext install`, then restart every open session. The store's schema moves from 54 to 56 the first time a beta.6 server opens it (055 re-indexes the records Antigravity CLI kept of treecontext's own calls, 056 the reports Claude Code delivered, the summaries and the store's own notices; no text changes). Every store moves, after the automatic copy `treecontext.db.pre-migration-v54.bak` beside it. `0.1.0-beta.5` then refuses the store (`SchemaVersionError`); going back means restoring that copy while nothing has the store open, without what was written since. Install adds one Claude Code hook, `Interrupt`, where `claude --version` answers 2.1.335 or later. It refreshes the reference skill, not the block in a project: run `treecontext init` again in each project whose `AGENTS.md` carries it." |
| 3 | CHANGELOG 6 (W6) | replace "a reinstall updates both" with "a reinstall updates the skill and the block in Codex CLI's and Antigravity CLI's global instruction files; run `treecontext init` again in each project whose `AGENTS.md` carries the block" |
| 4 | CHANGELOG, Unreleased (W1) | the reviewer's five entries stand, with these changes: for D1750, end "Delete, merge, `supersedes` and `refs` still take whole ids."; for D1754, row 1's sentence, and do not cite D1755; add D1766 to the D1765 entry: "If it hands back again after that, the later report is its summary." |
| 5 | README 1717 to 1726 (W3) | add: "A message another Claude session sends yours is that session's (in the shape recorded on Claude Code 2.1.335): a hit says "Another Claude session or a teammate sent this; the developer did not type it.", and the packet lists the newest three after your turns, under "Messages from other sessions and teammates (not the developer)". A teammate agent's message to its lead still reads as yours. Notifications Claude Code builds with no task id are its own, in the shapes 2.1.333 writes." The group also goes into `docs/hooks/claude-code.md` 262 onward and the skill's "After a /clear". |
| 6 | README 649, 687, new bullet (W4) | title "(beta.5, beta.6)". "**A delete says when there was nothing to delete:** "Node <id> not found". It takes whole ids only." In the `_export` bullet: "`node_id` and `session` take the first 8 or more characters of an id. One match is read and the reply gives `resolved_from`; several are listed and none is read. `session` also says where the session was registered." |
| 7 | README 612 to 614, 722 to 729; the skill; `docs/hooks/claude-code.md` 247 and 262; `docs/hooks/architecture.md` 101 (W5) | "the packet opens on the newest live resume pointer that is not a bookmark: the chapter summary, or a decision or constraint tagged for the next session where that is newer. The older chapter summary is then not in the packet; status lists it." Write it over u25's text, with u29's names. |
| 8 | `src/server/server.ts` 1385; `src/server/instructions.ts` 184 to 188 (W7) | "On Claude Code a subagent's search is read as its own from the call's own record, whatever else is running. Where no record names the caller, only while one subagent is the only live one and the session's own agent is waiting on it." The rest of both texts stays. |
| 9 | `docs/security.md` 94 (W8) | after "every tool call: tool name, input, output": "that Claude Code reports as ended. A call you stop with Esc sends no such event: from Claude Code 2.1.335 its input is kept (`interrupt.ts`), before that nothing is." README: u23's words; if u23 does not merge: "A call you stop with Esc leaves no entry and no gap: Claude Code sends no event for its end." |
| 10 | CHANGELOG, a list under the beta.6 entry; README 1093 to 1095 (W9, A1) | carry over what still stands, drop the briefed leg, and say of the exit notice "not built (D1798)". README: "What else is not built or not yet seen against a real client (the extremes of size among it) is listed in the changelog, under "Not in this build yet" of this release." |
| 11 | `docs/security.md` 39 and two rows; README 433 (W10) | the record also holds "every file install wrote, by its real path, and the SHA-256 of a file it wrote whole". New rows: "`install-state.made`: a mark that the record has existed, so a lost record reads as unknown" and "`replaced/<UTC moment>/`: your edited copy of a file a reinstall replaced; treecontext never deletes it" |
| 12 | README §7, a bullet after 1688 (W11) | "**The journal's record of treecontext's own calls** shows a reply of a search, an export or a status only where the reply says `"fence": "closed"`; any other shows what was asked and a line beginning "(not shown:". An import's record is shown only where the server read the file at the path given (`"from_file": true`); any other shows neither its arguments nor its reply. A whole export carries all of them as stored. On Antigravity CLI this holds from this release on: a search or an export recorded before stays held, and so does the record of a status call." |
| 13 | README 662 to 665 (A2) | if the key is not added: "A reply that returns entries carries ...; a session read, a file written and an error carry none." |
| 14 | README, the table after 431 (A3) | "`~/.codex/AGENTS.md` (in `$CODEX_HOME` when that is set): the instruction block of Codex CLI" |
| 15 | README 681 to 686 (A5) | after "relative to the project or absolute": "on Windows in either separator and any letter case" |
| 16 | README 433; `server.ts` 2094; README 1573 to 1576; README 22 (N5, N4, N2, N1) | "kept by both; uninstall names it, and install names a `cbm-` one"; "by its whole node_id"; the agy versions as the reviewer has them; the version at the release |

## What later units left for this one

- **u24** (columns): the reference text of `role_weights` in `src/server/instructions.ts` says what a weight covers
  as the tool's descriptions now do (D1829): a delivered report is under `tool`, a subagent's summary under
  `assistant`. The upgrade paragraph (row 2) names migration 056 and what it moves; the gate measured the first
  open after the upgrade at 6.6 s on a journal of 230 MB.
- **u26** (a report once in a lane): the reference skill says "A subagent's whole trail: treecontext_export with
  writer"; the hand-back call is now a preview where the lane's summary holds the same report.
- **u23** (interrupted turns): install writes 14 hooks for a Claude Code at or above 2.1.335; rows 2 and 9 follow
  what merged.
- **u29** (status): `other_lanes` is `other_lane_pointers`; a pointer gives its age and no moment or metadata; scope
  "all" lists each lane's newest first. Search every page for the old names and shapes. Row 7 is written over u25's
  and u29's text, with u29's names.
- **u33** (the tools' words): row 13 (A2) is settled or not by what u33 built (D1623, D1871): read
  `tests/tool-words.test.ts` and say what is true.
- **u35, u30** (install): the README's and the guidance's sentences on what install and uninstall leave alone were
  written by those units; check them once against the merged build, the Codex CLI trust sentence among them.
- **u36**: the README's sentence on `cd` and its stated limit: check once.
- **The changelog's "Unreleased" section** was joined from many merges: one blank line between entries throughout,
  the entries in an order a reader can follow (what changes for everyone first, then install, then one client,
  then Windows), no entry lost and no entry's words changed but where this brief asks. Under it, the "Not in this
  build yet" list of row 10.
- **Row 16's version** (README 22) is the release's, not yours: leave it.

## Tests that hold the pages

Each row of the audit names the test that should have caught it. Add those that are a few lines in an existing
file (`tests/release-notes-words.test.ts`, `tests/server/instructions-drift.test.ts`, `tests/readme-commands.test.ts`):
a page's sentence held against the build's own words or behaviour, never against a copy of itself. For each added
case, a mutant row that is RED where the case reads the build. Say in the hand-over which rows got a test and
which did not, and why.

## Not yours

- Any behaviour, any `.feature` text, any row marked `[V]`.
- The beta.5 entry of the changelog and every older one: history, held by `release-notes-words`.
- The version, the release date, the matrix.

## Proof

- For every row and every item above: the place, what you ran, what you saw, the sentence written. A table in the
  hand-over.
- `tests/release-notes-words.test.ts`, `tests/server/instructions-drift.test.ts`, `tests/readme-commands.test.ts`,
  `tests/tool-words.test.ts`, `tests/feature-guards.test.ts`, `tests/mutation-table-guard.test.ts`, the shards
  `journal-clients`, `journal-agent-surface` and `journal-install` whole (they read sentences of the README, the
  card and the block), and every test file that names a string you change in `src/`.
- Typecheck, lint, the docket lint with the corpus (206 on the base), release-scan.

Hand-over: `docs/build/beta.6/u38-docs.md`.
