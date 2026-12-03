# Merge gate: beta.6 build batch 2, run B

Gate reader: a fresh agent, read-only, 2026-12-03. Base `beta.6/scoping` at c9845c8, which already holds u5, u6 and
u10. All three branches below start from that commit. For each unit I read the brief, the review or reviews, the
builder's hand-over, the ruled rows in `features/DOCKET.md` and the diff of `features/`, `src/`, the scenario steps
and the mutant rows. For u8 I also read run A's gate notes. I did not read the coordinator's notes (outside the
repository) and I ran no test file.

What I ran myself: a trial merge of the three branches in a scratch object store (nothing written to the
repository), `docketry lint` and `docketry parse` on the base and on each branch (read-only), and a search of each
diff for home paths, host names, account names and the owner's name.

| Unit | Branch (HEAD) | Review | Gate verdict |
|---|---|---|---|
| u7-prefix-ids | `b6/u7-prefix-ids` (67db0ea) | round 1: MERGEABLE WITH NOTES, no fix round | **merge** |
| u9-install-record | `b6/u9-install-record` (51f6ff2) | round 1: MERGEABLE WITH NOTES, no fix round | **merge** |
| u8-notification-end | `b6/u8-notification-end` (bcbf9bd) | round 2: MERGEABLE WITH NOTES, after a fix round | **merge** |

None of the three has a blocking finding. Each carries notes no fix round took up. They are listed per unit, and the
cheap ones are gathered at the end as one follow-up.

## Merging the three side by side

- Trial merge onto c9845c8 in the order u7, u9, u8: u7 and u9 merge clean; u8 conflicts in `features/DOCKET.md` only.
  u9 and u8 both put their rows between D1749 and D1763, so whichever of the two merges second conflicts there. The
  resolution is mechanical: keep every row.
- u7 merges clean but appends D1750 after D1763. Move it while resolving, so the rows read in number order: D1748,
  D1749, D1750, D1754, D1755, D1758 to D1762, D1763. All are dated 2026-12-03, so the lint's date order holds.
- No other file is touched by two units. u7: `src/server/server.ts`, `src/flat-store.ts`, a new `src/id-prefix.ts`.
  u9: `src/server/installer.ts`, `src/server/install-state.ts`, `README.md`. u8: `src/hooks/user-prompt-submit.ts`,
  `features/DESIGN.md`, `tests/journal/standins.ts`. `tests/feature-guards.test.ts` is touched by u7 only (the Codex
  claim count, 15 to 16).
- Not run on the merged tree: typecheck, the docket lint, any test. Run the lint and the suite once after the merge.
- The docket lint's count, explained (u9's hand-over says "134 against 137; I did not look into why"). D1761
  `amends D51`, and D278 (the `node:sqlite` driver ruling) also amends D51. `docketry parse` shows D51's
  `effectiveFrom` moving from D278 to D1762, and the three `bare-digit-run` findings on D278 stop printing. They are
  not fixed, only no longer at the tip of D51's chain. Expect the merged count to be three under the sum. The docket
  holds an earlier note on exactly this (the comment that ends "since D278 already amends D51 and a second amends
  would replace the driver ruling's shape: the link is in touches"). Later rows did amend one row twice (D1440 is
  amended by D1441 and D1542 at the base), so I do not block on it; it is question 3 for the owner below.
- Unproven until the three-OS matrix: u9's shared-skills scenario and tests make symbolic links with no skip on
  Windows; u8's closing line is a bare `\n` (its own open question).
- Commit trailers: u7's two commits and three of u9's seven end `Co-Authored-By: Claude Sonnet 5.5`, as u5, u6 and
  u10 did. Four of u9's commits ("u9: the filter of the last mutant row" and three like it) have no trailer and are
  not in the repository's style. u8's three commits are in style with the line COMMON.md gives.
- Carried from u9's hand-over, not this batch's to fix: three rows of `tests/mutants/fx17-config.json` whose `find`
  text left `installer.ts` with u5 run UNCLEAR. Re-aim or delete them before the full mutation table runs.

## u7-prefix-ids: merge

- Ruled behaviour. Only `treecontext_export` takes a prefix, for `node_id` and for `session`. The entry's id is
  resolved in the server before `exportJson` and every later use (the read, the fence, the over-ceiling message)
  takes the whole id (W1). The match is `GLOB '<prefix>*'` inside the caller's tree, only for `[0-9A-Za-z-]`, at
  least eight characters not counting dashes or a leading `worker-` (W2, W3). Sessions: self rows and workers'
  client sessions in one list (W4). One match adds `resolved_from`; several give `found:false, ambiguous:true,
  given, candidates, more, message`, nothing read or counted; none is today's reply. An exact id wins: for entries
  by a lookup first, for sessions because the prefix runs only where the whole id read nothing. Delete, merge,
  `supersedes` and `refs` are untouched. No migration, keys only added.
- D1750 is `[V]`, amends D1712, touches D1712, D1719, D2, D186 and D1617, and its comment cites the ruling in the
  form COMMON.md asks. W2's speed question is answered (`+tree_id`, held by a plan test and a mutant row).
- One ruled sentence is not built, and that is right. The ruled scenario ends "and the reply says the id was not
  found". Today a delete of any id the store does not hold answers `deleted: true`. The builder cut the sentence to
  "the entry is still there", left delete alone, and put it under "For the owner". Changing what delete says of a
  missing id is a change to another door that the brief does not list, so leaving it was the narrow choice. It is
  question 1 below, and I put it first: the export tool's description now tells agents that the first characters of
  an id work, so an agent that tries them on delete is told `deleted: true` while the entry stays.
- Owner's choices: none decided. Candidates show an age and not a start time (marked, for the owner). The worker
  scenario sits in `journal-workers.feature`, on D410's recorded Given and When, and not in continuity where the
  brief put it; the provenance is the same (recorded), and the reason (the continuity world cannot start a ticketed
  worker) is in the hand-over.
- Bindings: honest. The three recall scenarios call the real server over MCP and read the count and the referrers
  with plain SQL; the whole-id fetch they compare with is made separately, so the comparison is not a mirror. The
  continuity scenario replays three recorded Codex 0.167.0 starts through the real hook. The ambiguity Given renames
  one row's id with raw SQL, and says so; ids are random, so there is no other way. Counts: I take the review's,
  vacuous 1 (the delete scenario was green before the unit and no revert turns it red), where the hand-over says 0.
- Private: nothing.
- Notes, none blocking:
  1. The `fork` label of a session candidate has no test (review note 1: the mutant survives).
  2. The hand-over's count (vacuous 0) and its "wrong claim 3" stand uncorrected (review notes 3 and 5).
  3. The merge door has no test of its own (review nit 7); the code does not touch it.
  4. An ambiguous reply does not pass through `withReplyFence`. It carries ids, kinds and ages only, no entry text,
     so nothing fenced crosses; said here so the next reader of that handler does not have to work it out.

## u9-install-record: merge

- Ruled behaviour. The install document gains `written`, entries `{real, shown, client, profile, what, sha256?}`
  with the five ruled values of `what`. Uninstall visits the places it computes and the record's, each real path
  once. A whole file goes only where the record names it and the hash matches; otherwise it is kept and named. The
  hooks-folder sweep needs an owned prefix and the `Installed by: treecontext install` line. With no record,
  uninstall behaves as before and says the skill went "without an edit check" (W8). A reinstall over an edited
  whole file replaces it and keeps the copy in a dated folder under the store's home, and says where. CLI lines
  only; no migration.
- Rows D1758 to D1762 are `[V]`, cite the ruling, and amend D1542, D1543, D1440 and D51 as the brief lists. The
  review found the four scenario sentences of section D word for word. A fifth scenario (the reinstall, D1762) holds
  a sentence the ruling does carry; its title is the builder's.
- Owner's choices: none decided unmarked. Four are under "For the owner", each narrow: an uninstall that only kept
  files still ends "Uninstall complete" with exit 0; install's own removal of `cbm-` scripts still goes by name; the
  kept copy's name; a file of the developer's beside `SKILL.md` goes with the directory. Two more are marked and I
  agree with both: the entry's key is (real path, what, client), since one `settings.json` holds a hooks block and
  approvals, and a whole file still has one fingerprint; the hash rule also applies to scripts, which follows the
  ruled whole-file rule.
- Bindings: honest. Every scenario runs the real CLI in a scratch home on real files and real links. Each absence
  is earned by a presence asserted in the same world. Counts as the hand-over and the review have them: narrowed 1,
  absent 2 (D1759 and D1760 are held by unit tests). One thing I would add: in the shared-skills scenario, the Then
  ("is gone, and uninstall does not call it edited") would also pass with one record entry per profile, since both
  installs write the same bytes. What tells the two apart is an assertion inside the Given (the record holds one
  entry for the real file). The builder says so; it is not in the counts. Call it half-lit 1.
- Private: nothing committed. The record holds real paths, in the developer's own install database, not in the
  repository.
- Notes, none blocking (review N1 to N3, all still in the branch):
  1. A dry-run uninstall prints the `~/.claude.json` line twice (N1).
  2. A skill directory that is itself a link shared by two profiles: uninstall says "removed", only the link goes,
     and the other profile's link is not reached in the same run (N2). Removing a link this way is older than the
     unit, and the ruled case (the `skills` folder linked) works. The line is still untrue in that case.
  3. `README.md`, the files table: "its name starts `tc-`"; the sweep also owns an earlier build's `cbm-` (N3).
  4. An edge the hash rule for scripts opens: a build from before the record, run over this build's install,
     rewrites the scripts and leaves the record's fingerprints stale; this build's uninstall then keeps them as
     "you edited it". It names each one, which is the ruled cost ("now and then uninstall leaves a file you expected
     gone, and names it").
  5. The docket chain of D51 (above), and the four commits out of style.

## u8-notification-end: merge

Run A asked for a fix round on six items; none was about the reader. A fix round ran and review round 2 checked
each. I checked them in the branch:

| Run A item | In the branch now |
|---|---|
| 1. The log watch's stand-in was not the client's shape | `watchHead` writes a task id and a summary only; the comment says which call was checked against the binary and that the agent callers were not traced one by one |
| 2. "Recorded" said of an edited notification | The scenario says "a recorded Claude Code 2.1.327 notification, its raw result edited to quote ..." |
| 3. A test title wider than the code | "however many newlines follow"; a trailing space and `\r\n` are pinned as the developer's, marked as the builder's choice |
| 4. fx19 [13] deleted though a live form exists | Restored; the review ran it RED |
| 5. The count in D1754's comment | "435 checked" kept as the coordinator's; the build's own 325 prompts, 102 notifications and 16 reports added |
| 6. Commits | Three commits in style, each with COMMON.md's trailer, rebased on c9845c8 |

- The reader, read again. `isClientEnvelope` is one forward scan: a report ends at the column-zero
  `</agent-message>`, a notification at the first `\n</task-notification>` followed by `\n` or the prompt's end,
  each piece read whole, only whitespace between, anything else the developer's. There is no reach and no bound.
  Text typed before or after a notification stays a turn. The only way to hide typed text is to type a whole
  envelope with a task id and its own closing line, which the ruling accepts. D1570's tie holds: every case the
  reader cannot read whole falls to the developer's side.
- Rows: D1754 `[V]` amends D1669, D1755 `[V]` new, both citing the ruling. C3's three assertions are in
  `tests/client-tag-catalogue.test.ts`; the binary's tag lists are a committed reference with its version, not a
  pin; no peer-message kind was built.
- Owner's choices: none decided since run A. Still open and marked: the `\r\n` or trailing-space closing line;
  D1754 as `structural`, cited alone by its scenarios; the three scenario sentences that differ from the notes'
  drafts; the option labels quoted in the two rows.
- Bindings: honest. vacuous 1 (the "a tag no recording shows" loop cannot fail by construction, kept as a guard);
  narrowed 0 now. The built shapes are "cited", and say so; two of the seven are checked against the binary.
- Private: nothing. The stand-in's paths are invented.
- Notes, none blocking (review round 2, all still in the branch):
  1. `tests/packet-client-envelope-turns.test.ts`, the R2 test: the comment "and after a notification with a
     trailing space" sits over an assertion that has none (R2-N1).
  2. The hand-over's fix round says the docket lint gives 133 against a base of 133; after the rebase both are 137
     (R2-N3). I ran it: 137 on the base.
  3. `tests/journal/standins.ts`: "a log watch's call passes only a task id and a summary"; the binary passes the
     task id only when it has a watch id (R2-N2's one-line fix).
  4. R2-N2 itself is older than this unit and is the owner's: Claude Code 2.1.333 builds some notifications with no
     task id (a log watch with no watch id, the artifact-room notices), and `readTaskNotificationOf` needs one, so
     they are read as turns the developer typed. Nothing is hidden, but D1755's promise ("a new Claude Code tag
     fails a test; it does not quietly become a turn you typed") does not reach them: no fixture holds one and
     every built shape carries a task id. Question 5 below.

## Questions for the owner, gathered

1. u7: a delete by a prefix, like a delete of any id the store does not hold, answers `deleted: true` and removes
   nothing. The ruled scenario said "the reply says the id was not found". Recommendation: a small unit that makes
   delete say not found for an id it does not hold, and restores the ruled sentence. Until then the scenario's
   comment says what is true.
2. u7: candidate lists show an age, not a start time; the worker scenario lives in the workers feature.
   Recommendation: accept both.
3. u9: D1761 amends D51 beside D278, so the docket tool now reads D51's chain as ending at D1762, and D278's three
   lint findings stop printing. Recommendation: accept, as with D1440; or take the relation off D1761 and keep D51
   in `touches`, which then needs a `[ruled: D1761]` tag in DESIGN.md.
4. u9: the four items under "For the owner" in its hand-over (exit 0 after only keeping files; `cbm-` removal at
   install by name; the copy's name; a developer's file beside `SKILL.md`). Recommendation: as the builder's, and
   take the last two of them (the `cbm-` rule and the directory removal) in the next install unit.
5. u8: is a notification with a `<task-type>` or a `Monitor event:` summary and no task id the client's?
   Recommendation: a small follow-up unit that adds those shapes to the built ones and rules it.
6. u8, unchanged from run A: `\r\n` or a trailing space before the closing line's newline (wait for a Windows
   recording); D1754 as `structural`, cited alone (accept, or rule how an amendment of a boundary row is cited).

## One cheap follow-up, if the coordinator wants it

None of these blocks a merge. One fixer could take them all after the merge, on `beta.6/scoping`:

- u7: a test and a mutant row for the `fork` label; the hand-over's count and "wrong claim 3".
- u9: seed `visitedFiles` so the dry run prints one line (N1); do not say "removed" of a skill whose file is still
  there (N2); the README's `cbm-` (N3).
- u8: the stale test comment, the stand-in comment, the hand-over's 133.
- The three stale fx17 rows.
