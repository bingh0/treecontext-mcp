# Merge gate: beta.6 build batch 2, run A

Gate reader: a fresh agent, read-only, 2026-12-03. Base `beta.6/scoping` at 1a94ac6. For each unit I read the brief,
the review or reviews, the builder's hand-over and the whole diff, and the ruled rows in `features/DOCKET.md`. For u8
and u10 I also read the sections of the coordinator's notes the briefs name. I ran no test file. I ran two things of
my own: a trial merge of the four branches in a scratch object store (nothing written to the repository), and one
small probe of u8's reader against the worktree's `src/` (scratchpad, not in the tree). I also read the Claude Code
2.1.333 binary's notification builders, to check review note N1 of u8.

| Unit | Branch (HEAD) | Review | Gate verdict |
|---|---|---|---|
| u5-install-links | `b6/u5-install-links` (199cd5d) | round 2: MERGEABLE WITH NOTES | **merge** |
| u6-session-read-states | `b6/u6-session-read-states` (4d4315b) | round 1: MERGEABLE WITH NOTES | **merge** |
| u8-notification-end | `b6/u8-notification-end` (69e51b1) | round 1: MERGEABLE WITH NOTES, no fix round ran | **fix first** |
| u10-start-reads-instrument | `b6/u10-start-reads-instrument` (cddd764) | round 2: MERGEABLE WITH NOTES | **merge** |

## Merging the four side by side

- Trial merge, in the order u5, u6, u8, u10: u5 and u6 merge clean. u8 and u10 each conflict in
  `features/DOCKET.md` only. All three of u6, u8 and u10 append their rows after D1743, so any two of them conflict
  there. The resolution is mechanical: keep every row, in number order (D1748, D1749, D1754, D1755, D1763).
- `features/DESIGN.md` is touched by u6 and u8 in different paragraphs and merges by itself.
- No other file is touched by two units. u5 shares no file with the other three.
- Not in this run: u7 and u9 have no branch yet. u9 (install record) will work in `src/server/installer.ts` and
  `features/journal-install.feature`, which u5 changes: build or rebase u9 on the merged u5.
- Docket lint: each unit reports its own count against base 133. Run it once on the merged docket.
- Unproven until the three-OS matrix runs on the merge batch: u5's new link tests and scenarios create symbolic
  links with no skip on Windows; u6's "ended" example runs on Windows with a client stand-in process.
- Commit trailers: u5, u6 and u10 end with `Co-Authored-By: Claude Sonnet 5.5`, not the line COMMON.md gives. 11 of
  u8's 13 commits carry no trailer and are not in the repository's style.

## u5-install-links: merge

- Ruled rows, word for word. D1740: a link to a file not made yet is written where it points and the link stays,
  where the directory exists and can be written; otherwise the link is replaced by a plain file and the line names the
  link and where it pointed. Both round 1 holes (a link loop, a relative link through a linked directory) are closed
  and each has a test a mutant turns red. I found no path in `writeThroughDanglingLink` that renames over the link
  without the line. D1741: the take-it-out branch is gone; the only callers of `removeClaudeSettingsHooks` left are in
  uninstall. The block is written and said where the file holds it.
- Owner's choices: none decided. No docket row added, which is right. The stderr `[warn]` channel follows D1440's line.
- Bindings: honest. The four scenarios run the real CLI on real links in a sandbox home. The "nothing reads that
  file" Given is earned: the mutant that restores the old branch turns its scenario red, so the old branch would have
  run there. Half-lit as counted (Claude Code and a launcher are not run), and the steps' header says so.
- Private: nothing. No home path, host or account in the diff.
- Notes, none blocking:
  1. `README.md`, the relocated-config paragraph. The new sentence says install writes the block into
     `~/.claude/settings.json` where "a Claude Code profile of its own in `~/.claude` ... is there". The code writes it
     only where the file already holds the block, or Cursor or VS Code is detected (`home.hooks ||
     home.clients.length > 0`, unchanged from D1441). The old text said "a profile of its own ... that holds them".
     The README is outside the brief and the builder said so. Correct the sentence before the release's docs pass.
  2. Hand-over, "Choices a reviewer may question": the link-loop bullet still says the write fails and the case is
     not tested. The "Fix round" section corrects it (review round 2, R2-N1).
  3. In a loop of three or more links the line names the link where the walk ended, not the link's own first
     target (R2-N2). Cosmetic.
  4. The owner-only mode of an agy file reached through a link has no test (said in the hand-over).

## u6-session-read-states: merge

- Ruled row, word for word. D1739: "in every state of the read ... in the same words and under the same key". The
  one call moved into the read's `base`, which every return spreads. Nothing else in the read changed.
- Owner's choices: none decided beyond two narrow readings, both `[I]` (D1749): the "holds none" words of D1731
  follow into every state, and a registration that cannot be read carries no `registered`. Both keep what the one
  function already did. The second is marked in the docket comment and in "Choices a reviewer may question", but it
  is not under "For the owner" in the hand-over, where COMMON.md wants it. I bring it to the owner here.
- Bindings: honest. The three new examples make their state with the real hooks and a real client stand-in process;
  no registry row is hand-edited in the charter. The Then compares with the outline's literal words and with the
  real start's own context line, so it is not a mirror. Narrowed 1, as counted: live, gone and ended are shown in a
  worktree only; the main-checkout and "holds none" wordings per state are held by the unit test.
- Private: nothing.
- Notes: the section heading at `features/journal-workflow-continuity.feature:155` still says "with no client process
  on record" (review nit 1). The "ended" example on Windows is unproven until the matrix.

## u8-notification-end: fix first

The reader itself is right. `isClientEnvelope` is the one forward scan C1 rules: a report ends at the column-zero
`</agent-message>`, a notification at the first `\n</task-notification>` followed by `\n` or the prompt's end, each
piece read whole, only whitespace between. My probe agrees with the review's: typed text before or after a
notification stays the developer's, and nothing typed is hidden short of typing a closing line of one's own. I ask
for a fix round because of what the charter and the `[V]` rows say about the tests, not because of the code. The
review found these as notes; no fix round ran, so all of them are still in the branch.

Fix first:

1. **A stand-in cited as the client's shape is not the client's shape** (review N1; I checked it against the 2.1.333
   binary). The log watch's call is `ca({taskId, summary, body})`: a task id and a summary, then the `<event>` body.
   `builtTaskNotifications` (`tests/journal/standins.ts`) gives both log-watch shapes a tool-use id, an output file and
   a status as well. The scenario example "a task notification as Claude Code 2.1.333 builds it for a log watch's
   event" and D1755's words "shapes built as the client's builders build them" rest on it. The hand-over says the
   builder had no binary; the claim was taken from the notes and not checked. My probe: the shape the client really
   builds (task id and summary only, with and without the push sentence) reads as the client's, so the behaviour
   holds and the fix is to the stand-in and its comment only. Check the agent shapes' `<task-type>` in the same pass.
2. **"Recorded" said of a hand-edited notification** (N2). `features/journal-reorientation.feature`, second `@D1754`
   scenario: "the recorded Claude Code 2.1.327 notification whose raw result quotes ...". The step replaces the
   recorded `<result>` with written text. Say "its raw result edited to quote", in the scenario or at least in the
   step.
3. **A test title that says more than the code does** (N4). `tests/packet-client-envelope-turns.test.ts`: "however
   many whitespace characters follow" holds for newlines only; a trailing space or `\r\n` makes the prompt the
   developer's. That is the builder's marked choice, waiting on the owner, so one assertion should pin it and the
   title should say newlines.
4. **A deleted mutant row has a form that is not equivalent** (N5). fx19 [13]: the reviewer's re-aimed form goes red.
   Restore it in that form.
5. **The count in D1754's comment** (N3). "No recorded prompt reads differently (435 checked)" is given as the
   coordinator's check; the builder's own count is 325 Claude Code prompts. Keep the quoted words and add the build's
   count beside them.
6. **Commits** (N6): squash or reword to the repository's style with the trailer.

For the owner (the builder chose; none is under "For the owner" in the hand-over except the first):

- A closing line that ends in `\r\n` or a trailing space ends nothing (the brief's literal rule; marked). Wait for a
  Windows recording.
- D1754 is written `structural`, where D1669, which it amends, is `boundary`, and the scenarios cite `@D1754` alone
  where the notes' section D drafted `@D1669 @D1570`. The reason is the docket lint (a scenario may not cite a
  boundary row). It is grammar, not behaviour, but it is a choice about a `[V]` row.
- The three scenario sentences differ from the notes' drafts: the developer's line lost its `?` (with it, the old
  reader passes too), a typed first turn was added so the absences are earned, and the first Then reads the packet's
  count and its newest listed line, since the packet lists a turn's first line only. The reasons are sound and are in
  the hand-over under "What surprised me".
- The quoted option labels in D1754 and D1755 match Part 1 items 1 and 4 of the notes (D1755's with a semicolon for a
  full stop).

Other checks: no private text; the binary's tag lists are a committed reference constant, not a version pin; no
peer-message kind was built; D1570's tie holds. Counts as the review has them: vacuous 1 (the "tag no recording
shows" loop cannot fail, by construction), narrowed 1 (item 2 above). I would add item 1 as a mis-cited stand-in
under one outline example and two catalogue shapes.

## u10-start-reads-instrument: merge

- Brief and ruling. A reporting tool only; nothing under `src/` changed. It copies the store from a read-only
  connection and prints counts only. The acceptance lines are Part 1 item 5's words with attack F12's numbers (10 KB
  and 40%). Both round 1 defects (the cap of 20 on the pointer list; `onPage` and `rank` untested) are fixed and each
  fix is killed by a mutant.
- The baseline committed in the hand-over and in D1763's comment: I read it line by line. Counts, kinds
  (`decision`, `bookmark`, `chapter`), ages, and one lane label `worktree#` plus six hex characters. No entry text, id,
  path, host or name. The label is an unsalted hash of the worktree's lane name; the builder marked that a reader
  who knows the name could recognise it.
- Owner's choices: none decided; four are marked under "For the owner" with recommendations.
- Private: nothing. The `/home/someone` strings in the test are invented needles for the "no path in the output" test.
- Notes, none blocking:
  1. D1763's `#` comment still ends "because a workflow's result is read from the client's run files, which the
     generator does not make". The fix round calls that reason unverified, and round 1 found code that speaks
     against it. The docket is public record: replace the clause ("not tried; open") while resolving the docket
     conflict at the merge, or in the next unit that touches the row.
  2. The brief asks for the synthetic arm "as drafted": one workflow per session, seen by `npm run bench`. Built: an
     Agent-tool subagent's hand-back, behind `--synthetic`, off by default, and by the hand-over's own account it does
     not reproduce the doubled report. Marked for the owner with a follow-up recommended. The real-store instrument,
     which is what the laptop run needs, is whole.
  3. The hand-over's body is stale in four places that only the appended "Fix round" corrects (review round 2, note
     A). `livePointersOf` leaves out status's `tree_id` (note B; every store holds one tree today). One test block is
     a mirror (note C).
  4. For R9's brief: before and after must be measured on one frozen copy; a live store moves between runs.

## Questions for the owner, gathered

1. u6: a registration that cannot be read carries no `registered` key (D1749, `[I]`). Recommendation: accept.
2. u6: is the charter enough with live, gone and ended shown in a worktree only? Recommendation: yes.
3. u8: should `\r\n</task-notification>` or a trailing space end a notification? Recommendation: wait for a Windows
   recording.
4. u8: D1754 as `structural` and cited alone by its scenarios. Recommendation: accept, or rule how an amendment of a
   boundary row is cited.
5. u10: the synthetic arm without a workflow leg. Recommendation: a small follow-up unit that tries one leg from the
   recorded workflow shapes.
6. u10: "drop off their page" and "40% of today's size" read against a saved baseline, UNMEASURED without one.
   Recommendation: accept.
7. u5: the replaced-link line on stderr beside the hooks line. Recommendation: leave.
