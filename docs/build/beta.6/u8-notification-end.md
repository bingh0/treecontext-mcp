# beta.6 unit u8-notification-end: a task notification ends at its closing line; the client's tags as a test

Branch `b6/u8-notification-end`, from `beta.6/scoping`. Docket D1754 and D1755 (both `[V]`, the owner's ruling of
2026-12-02). The brief is `docs/build/beta.6/batch2/u8-notification-end.md`; the spec is recs-turns (the coordinator's
notes) Part 1 items 1 and 4 and Part 2 C1, C3, B, D, E (T1, T2), F (TU3).

## What was built (file:line at HEAD)

- `src/hooks/user-prompt-submit.ts`: `isClientEnvelope` is now one forward scan (it replaces `envelopesWhole`,
  `nextOf`, `notificationBoundOf`, `TASK_NOTIFICATION_OPEN_LINE`). A report ends at `\n</agent-message>` at column zero
  (D1663, unchanged). A notification ends at the first `\n</task-notification>` followed by `\n` or the prompt's end
  (`notificationEnd`, `TASK_NOTIFICATION_CLOSE_LINE`). Each piece is read whole (`agentMessageFromOf`, `readNote`),
  only whitespace between pieces, anything else makes the prompt the developer's. No reach, no bound.
- `features/DOCKET.md`: D1754 (amends D1669; `->` structural, see "Tried and rejected") and D1755 (new, structural),
  both `[V]`, `#` comments citing the ruling and the code. `features/DESIGN.md`: the envelope constraint says it, with
  `[ruled: D1754, D1755]` (needed: a structural row with no ruled tag is a `not-in-design` finding), and a change-log line.
- `features/journal-reorientation.feature`: three scenarios tagged `@D1754` (one, a scenario, an outline of three).
  Steps at the end of `tests/journal/steps/journal-reorientation.steps.ts`; stand-in `builtTaskNotifications` in
  `tests/journal/standins.ts` (shapes cited from the Claude Code 2.1.333 binary's builders, comment holds the
  constants).
- `tests/client-tag-catalogue.test.ts` (new): the three assertions of C3, the table (`LABELS`), the binary's tag lists
  as a committed constant with its version (`BINARY_TAG_LISTS`, a reference, not a pin), a named-exceptions list
  (empty, with a staleness check).
- `tests/packet-client-envelope-turns.test.ts`: the residual test (old lines 361-371) flipped and replaced by R2a-R2d,
  R1a, R1b, the whole-notification quote, end-of-prompt and no-closing-line cases; three older cases flipped
  (a quoted closing LINE now ends a notification, so what follows is the developer's); a report quoting a
  column-zero notification close; a 30,000-line shape in the performance test. The 20,000-pair and 50,000-notification
  cases are kept and pass.
- Mutants: `tests/mutants/fx21-turns.json` (rows aimed at the removed code are gone or re-aimed, new D1754/D1755 rows),
  `tests/mutants/fx19-packet.json` (rows [3], [9], [10], [13] re-aimed; [13] removed, see below).

## Tried and rejected

- Reading the notification's head on a slice up to its first closing tag (an extra step against `<task-notification>why?
  </task-notification>` typed before a whole notification). The reader's own `HEAD_ENDS` already includes the closing
  tag, so the head is read to the first closing tag anyway; the extra slice was dead code (its mutant survived). Removed.
  The case stays held by "no task id before its first closing tag".
- D1754 as `boundary` (D1669's kind). The docket lint then flags every scenario that cites it
  (`scenario-mis-kinded`: scenarios cite structural/triggered/means rows only), so D1754 is `structural`, the kind
  all 367 behaviour rows carry, and the scenarios cite D1754 alone (D1669 and D1570 are boundary rows: citing them
  adds findings). D1669 stays in `touches`.
- Mutant "a notification closed by the report's tag is read whole" (fx19 [13] and a D1754 twin): equivalent under the
  new scan plus the head read (the notification cannot end at an agent-message tag: its head slice is then empty).
  Both rows deleted rather than left as survivors.
- A first perf mutant (`slice(start).indexOf`) and a second (`toUpperCase`) were too cheap for V8 to cost 3 s;
  the row uses a bounded split.

## What surprised me

- The scenario sentence the notes give ("... followed by the developer's line "why does it end with
  </task-notification>?"") does not tell the new reader from the old: the old reader also reads it as the developer's
  because of the trailing `?`. I dropped the `?`: the line then ends in the closing tag, the R2a shape the old reader
  hid (row "R2a, through the packet" is red against it).
- The packet lists a turn cut to its first line, so "the packet lists <the developer's line> among the turns" cannot
  hold for a prompt that opens with the notification. The scenarios say instead: the packet counts 2 turns, and the
  newest listed turn is that prompt cut to its first line with its character count.
- A prompt that is only a notification leaves a packet possibly empty, so "lists none of its text" would be vacuous.
  The Givens first type "wire the login form" through the hook; the Then asserts exactly that one turn is listed and
  proves its needles (the journal holds the notification's row with both strings) before the two absences.
- The mutation runner selects every row whose target depends on `standins.ts` when that file changes: `--changed`
  selected 440 rows. I ran the rows of this unit by name instead.
- The runner writes its cache under `node_modules/.cache/mutation-check`, which here is the main checkout's (the
  worktree's `node_modules` is a link to it). I did not touch it otherwise.

## Choices a reviewer may question

1. The closing line is `\n</task-notification>` then `\n` or the end. A closing line with trailing space or `\r` before
   the newline ends nothing, so such a prompt is read as the developer's (visible, never hidden). No recording holds
   one. Marked in D1754's comment. See "For the owner".
2. R1b (a raw result that quotes the closing tag alone on a line, Claude Code 2.1.327 and 2.1.328) and a report that
   quotes a whole earlier notification now read as the developer's, as the notes say. The earlier tests that held
   them as the client's are flipped, not deleted.
3. The catalogue's `BINARY_TAG_LISTS` comes from the notes' string search of the 2.1.333 binary (I did not have the
   binary; see the wrong claims). `cross-session-message` and `teammate-message` stay "unknown".
4. The catalogue's test 2 skips prompts without a leading tag and takes the leading tag with a regex
   (`<name` followed by a space or `>`); a prompt that opens with `<tag/>` or `<tag\n` is "no tag". No recorded prompt does.
5. The notes did not give the built shapes' exact field text (`<note>` text, the push
   sentence): they are cited in structure, with my wording for the free text. A reviewer may want the sentence checked
   against the binary.
6. The three scenario Givens go through the real hook subprocess and the production drain, so each scenario takes
   1 to 2 s.

## Wrong or weak claims of the notes

- recs Part 1: "435 checked". The Claude Code fixtures hold 325 prompts (102 notifications, 16 reports). 435 is
  presumably the attacker's count with other clients' recordings. The catalogue counts only `claude-code-hooks`.
- The scenario sentences (above): the `?` ending, and "lists ... among the developer's turns" given the first-line cut.
- recs C1 names `envelopesWhole`/`notificationBoundOf` at `user-prompt-submit.ts:207-269` and the test at
  `:361-371`: the test lines are right, the source lines are not what the file holds now (the function sat at about 207-269 before this build).
- Not verified (no binary here): the 16-tag list, `Rct`, `Cns`, the builder strings. Used as given.

## Tests run (one at a time, foreground)

- `tests/packet-client-envelope-turns.test.ts`: 38 passed (about 180 s, the replays).
- `tests/client-tag-catalogue.test.ts`: 13 passed. `tests/developer-turn-forgery.test.ts`: 18 passed.
- `tests/journal/shards/journal-reorientation.test.ts` whole: 43 passed.
- `tests/feature-guards.test.ts`: 20 passed. `npm run typecheck`: held. `npm run lint`: clean.
- `npm run release-scan`: clean. `docketry lint features/DOCKET.md --corpus features`: 133 findings, the same as before
  (base 133; D1755 first showed `not-in-design`, fixed by the DESIGN.md tag; D1754 first showed 7 `scenario-mis-kinded`,
  fixed by the kind).
- Not run: the full suite (brief: related tests only), the three-OS matrix.

## Revert checks and mutant rows

Rows of `tests/mutants/fx21-turns.json` (all RED against their named tests; filters in the file):
- cut at the first closing tag anywhere -> "result quotes its closing tag is the client" and, through the packet,
  "a task notification whose report quotes its own tags";
- reach to the last closing line -> "R2a to R2d" and "R1b";
- closing line followed by text ends it -> "R1a"; end of prompt ends nowhere -> "a closing tag at the end of the prompt ends";
- head read removed -> "no task id before its first closing tag";
- a search that crosses the prompt again per closing line -> "read in one pass, well inside";
- a report cut at a notification's close too -> "quotes a task notification's closing tag" (needed a new case: a
  report with a column-zero notification close line inside);
- typed text ending in the closing tag read as the client's, through the packet -> the first scenario (red only after the
  `?` was dropped);
- the draft's usage-line rule -> the outline scenario (2 of 3 examples red), the catalogue's test 2 and test 3.
The fx19-packet rows aimed at this file, re-aimed or kept, are RED (26 rows of the two files ran RED together). Manual revert of the catalogue: removing the
`agent-message` label makes assertion 1 red.
Of the old fx21 rows aimed at `user-prompt-submit.ts`, 19, 20, 21, 34 and 35 are kept (19 and 21 re-aimed); 22, 23, 32, 33, 36, 37 and 38 (reach, bound, `nextOf`, the head read, the residual) are replaced by the D1754 rows; fx19 [13] is deleted.

Counts of the new bindings (hollow / half-lit / vacuous / narrowed / unlit / absent / mirror): 0 / 0 / 0 / 0 / 0 / 0 / 0
by my reading. Watch for: the catalogue's test 3 shapes are built by the same hand that wrote the reader's cases
(provenance "cited", not "recorded"); and the two scenario absences rest on the row proof described above.

## Not done, and why

- No peer-message kind (brief: waits on recordings).
- No change to `readTaskNotificationOf`, the hook's reader loading, or the packet's budget.
- The `\r\n` question (below) is not built.
- The docs (README, ARCHITECTURE) did not name the removed functions; none edited.

## For the owner

1. Should a closing line with `\r\n` (a Windows client) or a trailing space end a notification? I built the narrowest
   reading (a bare `\n`). Recommendation: record one Windows recording first; if its notifications end `\r\n</task-notification>`
   or have `\r` before newlines, widen the end test to `\r?\n`.
2. D1754 is `[V]` as the brief says, but its comment names the option as the coordinator's recommendation text, since the
   option's own label was not in what I was given. Please check the wording against what you chose.
3. 2.1.327 and 2.1.328 users: a subagent's raw report that quotes a closing line makes that notification a turn of the packet
   (R1b). Ruled; shown here as the one visible cost.
4. D1754 is written `structural`, where D1669, which it amends, is `boundary`, and the scenarios cite `@D1754` alone
   where the notes' section D drafted `@D1669 @D1570`. The reason is the docket lint (a scenario may not cite a boundary
   row). It is docket grammar, not behaviour, but it is a choice about a `[V]` row. Recommendation: accept, or rule how
   an amendment of a boundary row is cited.
5. The three scenario sentences differ from the notes' drafts: the developer's line lost its `?` (with it, the old
   reader passes too), a typed first turn was added so the absences are earned, and the first Then reads the packet's
   count and its newest listed line, since the packet lists a turn's first line only. Reasons are under "What surprised
   me". Recommendation: accept.
6. The quoted option labels in D1754 and D1755 match Part 1 items 1 and 4 of the notes (D1755's with a semicolon for a
   full stop), not the labels as the owner saw them. Please check the wording against what you chose.

## Fix round (a new agent, 2026-12-03; the review's notes N1 to N6 and the gate's fix items 1 to 6)

- N1 / gate 1, done. `tests/journal/standins.ts`: the log watch's shapes are built by `watchHead`: a task id and a
  summary only, as the 2.1.333 binary's call `ca({taskId, summary, body})` writes them (checked against the installed
  binary; the wrapper writes each field only when its caller sets it, in the order task-id, tool-use-id, task-type,
  output-file, status, summary). The comment says so. The agent shapes keep tool-use id, output file and status and have
  no `<task-type>`: the binary writes one only for callers that pass it, and I did not trace each caller (one
  agent-side caller I saw passes `toolUseId`, `taskType`, `status` and no task id). Reading is unchanged; catalogue test
  13 passed.
- N2 / gate 2, done. The scenario and its step now say "a recorded Claude Code 2.1.327 notification, its raw result
  edited to quote ..."; a comment in the step says the head and tail are recorded and the result is written.
- N4 / gate 3, done. The test title says "however many newlines follow"; two assertions pin the marked choice: `${note} `
  and `${note}\r\n` read as the developer's.
- N5 / gate 4, done. `tests/mutants/fx19-packet.json` has row [13] again, in a form that is not equivalent:
  `notificationEnd` falls back to the end of the first `\n</agent-message>` when it finds no closing line. A first
  form that returned the index before the tag survived (the next piece then starts with the tag and reads false, as the
  test expects), so the row returns the index after the tag. Run: RED, 1 of 1.
- N3 / gate 5, done. D1754's comment keeps "435 checked" and adds this build's own count (325 prompts, 102
  notifications, 16 reports).
- N6 / gate 6, done: the branch squashed into three commits in the repository's style, each with the trailer, and
  rebased on the current `beta.6/scoping` (c9845c8). The docket conflict was resolved by keeping every row in number
  order: D1748, D1749, D1754, D1755, D1763 (the gate's reading; mine sit before D1763, not after it).
- Not done: N7 (the catalogue constant's grouping; no behaviour depends on it, left as is; a naming nit) and the
  vacuous "a tag no recording shows" loop (harmless guard, kept).
- Tests run after the fix (one at a time): `tests/client-tag-catalogue.test.ts` 13 passed;
  `tests/packet-client-envelope-turns.test.ts` 38 passed; `tests/journal/shards/journal-reorientation.test.ts` 43
  passed; `tests/feature-guards.test.ts` 20 passed; typecheck held; lint clean; release-scan clean; docketry lint 133
  findings (base 133). Mutant row fx19 [13]: RED.
- For the owner: items 1 to 6 above; the gate's questions 3 and 4 are items 1 and 4.
