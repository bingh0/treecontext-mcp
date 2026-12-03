# Hand-over: u14-journal-fixes (beta.6 batch 3), builder

Branch `b6/u14-journal-fixes`, from `beta.6/scoping` (28a79e8). Docket D1772, D1773, D1774, all `[V]`, citing the
owner's ruling of 2026-12-03 in chat. D1775 is not used. The brief is
`docs/build/beta.6/batch3/u14-journal-fixes.md`.

## What was built (file:line at HEAD)

1. **Delete of an id the store does not hold (D1772).**
   - `src/persistence/store.ts:489` `deleteNode` now returns whether the row was there (`:505`, read inside the same
     transaction as the delete, so there is no check-then-act gap).
   - `src/flat-store.ts:3880` `delete` throws `NodeNotFoundError` when nothing was deleted. The server's delete handler
     (`src/server/server.ts`, unchanged) already mapped that error to `{"error":"Node <id> not found"}` with `isError`,
     and does not count it as a delete in the session stats.
   - The scenario `features/journal-recall.feature:271` has u7's cut sentence back, word for word: "Then the entry is
     still there and the reply says the id was not found". Its step reads the row raw and the reply's `error`
     (`tests/journal/steps/journal-recall.steps.ts`, the delete steps).
   - `tests/server/export-prefix.test.ts:159` (the prefix delete now asserts the reply) and `:166` (a whole id that is
     not there, a real delete, the same id again, the delete count).
   - The comment in `tests/helpers/echo-capture.ts` that said the server answers `deleted: true` for any id.
2. **Task notifications with no task id (D1774, amends D1754).**
   - `src/door-tools.ts:169` `TASK_TYPES_WITHOUT_TASK_ID`, `:176` `MONITOR_SUMMARY_LEAD`, `:200`
     `clientNotificationWithoutTaskIdOf`. The head is the builder's fields in its order (tool-use id, task type,
     output file, status, summary), with no task id. It is the client's only with a task type from the list, or as a
     log watch's event (a summary alone that opens `Monitor event: "` and ends with `"`, and a body that holds
     `<event>...</event>`). After the head comes nothing, or text that starts on a new line, then the closing line.
   - `src/hooks/user-prompt-submit.ts:204` the scan's whole-read of a `task-notification` piece takes either reader.
     The scan (pieces, whitespace between them, D1570's tie) is unchanged, so typed text before, after or between such
     notifications stays the developer's.
   - `tests/journal/standins.ts:1212-1270` `builtTaskNotifications`: the stale comment is corrected (gate notes item 3:
     a log watch's call passes a task id only when the watch has an id). Six shapes with no task id are added, each
     cited to the builder's call in the 2.1.333 binary.
   - `tests/client-tag-catalogue.test.ts:195` (13 built shapes) and `:211` (a new describe). That describe checks:
     every listed task type is read, every built task type is on the list, ten near misses read as the developer's
     (a developer typing the tags), typed words around these notifications, and no reader loaded.
   - `features/journal-reorientation.feature:293`, a Scenario Outline with three examples (a log watch with no watch
     id, an artifact watch that ended, a call that went on running). The needle step now uses the summary where there
     is no task id.
3. **"Recent user messages" after a compaction (D1773, amends D1571).**
   - `src/hooks/shared.ts:838` `getRecentStaging` leaves out kind `peer-message` as well as `client-envelope`.
   - `:855` `getRecentPeerMessages` and `:874` `peerMessageLine`. At `:961` the text lists the messages in their own
     group, under the packet's heading, after the user messages and the tool activity, newest first. It lists as many
     as the user-message list does (3, or 5 at startup). Each line is `- from "<from-name>": <first line of body>`.
   - The heading moved to `src/door-tools.ts:243` (`PEER_MESSAGES_HEADING`). `src/checkpoints.ts` re-exports it, so
     the packet and this text use one constant. door-tools has no imports, so every hook can load it.
   - `tests/packet-client-envelope-turns.test.ts:500` (recorded 2.1.335 session -2, three messages, newest first).
   - `features/journal-reorientation.feature:325` and steps at the end of `journal-reorientation.steps.ts` (recorded
     2.1.335 session, words replaced as D1767's scenario does, `source: compact`).
4. **The `fork` label (review u7 note 1).** `tests/server/export-prefix.test.ts:249` registers a fork link with
   `recordForkLink` for one self session and asserts `fork` for it and `main` for its origin. It has a mutant row.
5. **CHANGELOG** "Unreleased": three entries, one each for 1, 2 and 3, in plain words.
6. **Docket and design.** `features/DOCKET.md:9339` (D1772), `:9347` (D1773), `:9355` (D1774).
   `features/DESIGN.md`: D1772 tagged on the tool-surface paragraph (a new structural row needs a ruled tag); D1773
   and D1774 on the envelope constraint; a change-log line.
7. **Mutant rows.** `tests/mutants/u14-journal-fixes.json`, 14 rows. Two stale rows are re-aimed at the new text:
   fx21 "D1754: a notification is opened without its head read" and fx19 "[15] the text after a compaction lists the
   client's envelopes again". Their `find` no longer matched.

## Checked against the installed client binary

I extracted the binary's strings (2.1.333, and 2.1.336 for comparison) into the session scratchpad. Nothing from them
is committed beyond the cited shapes. The builder is `ca({taskId, toolUseId, taskType, outputFile, status, summary,
summaryLead, body, trailing})`. It writes `<task-notification>`, then each field its caller sets as `\n<f>v</f>` in
that order (with `summaryLead` before the summary tag), then an optional inserted text, then the body, then
`\n</task-notification>`, then `trailing`, with any `<task-notification` in it escaped. 2.1.336 has the same builder
(renamed variables). The task-type constants resolved: `artifact-room-view` (the client tests its own notices by this
prefix), `artifact-watch-lifecycle`, `artifact-auto-react`, `artifact-changed`, `queued-remote-notifications`
(status `pending`), and `tool_call` (a detached call, which has a tool-use id and no task id). The Monitor call is
`ca({taskId: t ? pn(t) : void 0, summary: \`Monitor event: "${desc}"\`, body: V(...)})`, where
V = `\n${prefix}<event>..</event>${push sentence}`.

## Tried and rejected

- **Changing `readTaskNotificationOf` to take a notification with no id.** Its result carries `done.taskId`, which
  the door, the run close and the field check all key on. A separate reader in door-tools is narrower, and it is a
  leaf module, so the hook's lazy loading is unchanged.
- **Accepting any task type, or any id-less head with a summary.** The binary builds many id-less shapes (see "For
  the owner"). The gate's question 5 named a task type or a Monitor summary, and the ruling says "only in the shapes
  the client's builders write". So the list is closed, and every other shape stays the developer's.
- **Checking delete by the caller's tree.** That would also refuse a delete by whole id of an entry in another tree of
  the same file, which works today. It is a second behaviour change that nobody ruled on.
- **Leaving peer messages out of the text after a compaction.** The brief said to match the packet, and the packet
  lists them in a group of their own (D1767).

## What surprised me

- **The builder writes text after the closing line.** `trailing` is used by the background command's check-in
  notice ("This is a check-in, not a completion..."), the stall notice ("Last output: ..."), the cloud-review
  results, and one call with only a summary. Under D1754 the text after the closing line is a piece of its own, with
  no tag, so 2.1.333's check-in and stall notices read as turns the developer typed. They are visible, not hidden. Not
  built here (outside the brief); see "For the owner".
- **The binary also hand-builds notifications without the builder.** An orphan summary
  (`<task-notification>\n<status>..</status>\n<summary>..</summary>\n<note>..</note>\n</task-notification>`, no task id)
  and a queue overflow (`<summary>` before `<status>`, no task id). Both stay the developer's.
- **The docket lint's base is 134 findings, not 137.** I linted the base's `features/` in a scratch copy with the main
  checkout's `node_modules`. u7's hand-over and the gate say 137. With this unit it is 134: the same set, except that
  D1571 now resolves to structural through D1773.
- **The mutation runner refuses a row with an empty `replace`.** One row now replaces the line with a comment.

## Choices a reviewer is likely to question

1. **"The store holds" means the store file, not the caller's tree** (D1772, marked in the code and the row). Export
   is per tree, so a delete through one tree's server of an entry in another tree still deletes it, and still answers
   `deleted: true`.
2. **The not-found reply keeps the handler's existing shape**, `{"error":"Node <id> not found"}` with `isError`. It
   does not carry `deleted: false`. Before this unit that branch could never fire.
3. **The list of task types is closed** (D1774). A new id-less task type in a later client reads as the developer's
   until the list names it. That is visible, and it fails nothing. The catalogue's recorded-prompt test cannot see it,
   because no recording holds one.
4. **The Monitor shape is strict.** The summary must be alone (no status or other field) and end with a quote, and
   the body must hold `<event>`. A `summaryLead` before a summary is not read (no Monitor call passes one).
5. **A developer who types a whole notification in one of these shapes is read as the client.** D1754 already accepts
   this for one with a task id. The near-miss tests cover typed text in every shape no builder writes.
6. **D1773's group is read from the session's staged peer rows of that kind**, not from the newest 10 or 20 staged
   rows the other two lists read. So a message older than that window can still be listed, up to 3 (5 at startup).
   The group also comes after the tool activity, not right after the user messages. Both are marked.
7. **The D1773 line is `- from "<name>": <first line>`, clipped at 200 characters.** It uses this text's own bullet
   style, not the packet's quoted form with a character count.

## Wrong or weak claims of the notes

I did not read the coordinator's notes: their path was not in my prompt. These are claims of the gate notes and the
stand-in that I checked:

1. Gate notes item 4 and question 5 say "a `<task-type>` or a `Monitor event:` summary". That is true of the two
   named cases, but it is not all the binary builds with no task id. There are also a summary alone, a status and a
   summary, a body alone, two hand-built shapes, and the session-inbox pointer, whose task type is a local variable I
   could not resolve.
2. The stand-in's old comment said "a log watch's call passes only a task id and a summary". That is wrong for a watch
   with no id: there the call passes no task id (now corrected). The gate's R2-N2 reading is right.
3. The u8 stand-in comment says "the wrapper always ends it with \n</task-notification>". That is true of the
   wrapper's own text, but `trailing` follows the closing line (see "What surprised me").

## Tests run (one command at a time, foreground)

- `tests/server/export-prefix.test.ts` 33 of 33; `tests/client-tag-catalogue.test.ts` 34 of 34;
  `tests/packet-client-envelope-turns.test.ts` 59 of 59; `tests/developer-turn-forgery.test.ts` 23 of 23;
  `tests/post-compact-hook.test.ts` 8 of 8; `tests/release-notes-words.test.ts` 15 of 15;
  `tests/feature-guards.test.ts` 20 of 20.
- Shards: `journal-reorientation` and `journal-recall`, whole: 79 of 79. In `journal-storage`, the stale-server
  scenario only (it calls delete with a missing id on a migrated store, and still gets the restart line): passed.
- The files that name a changed function or reply (delete, `deleteNode`, `getRecentStaging`,
  `buildRehydrationPayload`, the stand-in): `flat-store-server`, `schema-write-guard`, `read-echo-view`,
  `persistence/echo-index`, `persistence/store`, `flat-store`, `dedup-rulings`, `session-registry`, `search-aside`,
  `capture-seq`, `hooks/hook-deadline`, `persistence/recovery-identity`, `server/policy`, `tool-approvals`,
  `agy-client`, `install-state`, and the three `features-design` files: all passed (two runs: 458 tests in 16 files,
  then 160 tests in 9 files that also held the named files above).
- `npm run typecheck`: held (0). `npm run lint`: clean. `npm run release-scan`: clean.
  `docketry lint features/DOCKET.md --corpus features`: 134 against a base of 134. No new finding.
- Not run: the full suite, and the `journal-workflow-continuity` shard (too slow to run whole, per u7). Its fx13 steps
  only list "Recent user messages" among the words of a re-orientation. They hold no peer message.

## Revert checks and mutant rows

Every fix has a row in `tests/mutants/u14-journal-fixes.json` that reverts or weakens it. All 14 are RED, 0
survivors:

- D1772 [1], [2] (unit, and the scenario) and [3] (the store says it held every id).
- D1773 [1] (the peer kind is back in the list), [2] (the group is never listed; scenario) and [3] (the line is raw).
- D1774 [1], [2] (the id-less read removed; catalogue and scenario), [3] (any task type), [4] (no event needed),
  [5] (text on the head's line), [6] (summary beside a status) and [7] (summary not closed by its quote).
- D1750: the `fork` label replaced by `main`.

The two re-aimed rows are RED. The 22 fx21 rows aimed at `shared.ts`, `user-prompt-submit.ts` and `door-tools.ts`
ran RED (22 of 22). The runner keeps its cache in `node_modules/.cache`, which is the main checkout's through the
link.

## Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 1.

- The mirror is D1774's outline and the catalogue's built shapes. Their provenance is "cited", not recorded. I
  transcribed them from the binary's calls, and I also wrote the reader's rules from the same reading, so a misreading
  of the binary would pass both. No recording of an id-less notification exists to break that tie.
- The u7 delete scenario was counted vacuous 1 by its reviewer. It is now earned: mutant D1772 [2] turns it red.
- The D1773 scenario replays a recorded session (the words replaced, as D1767's scenario does). Its absence is earned:
  the session's staged row of the message, kind `peer-message`, is asserted first.

## Not done, and why

- The builder's `trailing` text after the closing line (check-in, stall and cloud-review notices) is not built. It is
  outside the brief, and it is the owner's to rule: see below.
- The other id-less shapes are not read as the client's (see "For the owner").
- No change to the server's delete handler, its description, merge, `supersedes` or `refs`.

## For the owner

1. **The builder's text after the closing line** (found while building). The check-in notice of a background command
   ("This is a check-in, not a completion...") and the stall notice ("Last output: ...") in 2.1.333 put text after
   `</task-notification>`. Under D1754 that text is read as words the developer typed, so after `/clear` such a
   notification shows as a developer turn. It is visible, not hidden. Recommendation: a small unit that reads the
   builder's `trailing` as part of the piece where the builder writes it (D1767's `frames` exist for exactly this),
   with the shapes cited, after one recording of a check-in.
2. **The other shapes with no task id** (the narrowest choice, marked in D1774): a summary alone (not a log watch's),
   a status and a summary, a body alone, the hand-built orphan summary, the queue-overflow notice, and the
   session-inbox pointer (task type not resolved). They stay the developer's. Recommendation: keep them so until a
   recording shows one. These are rare notices, and reading them as the client's needs looser shapes, which a typed
   prompt could match.
3. **"The store holds"** is the file, not the caller's tree (D1772). Recommendation: keep it. A delete across trees is
   another question, and nothing has reported it.
4. **D1773's group size and place**: as many as the user messages (3, or 5 at startup), newest first, after the tool
   activity. Recommendation: accept it.

## Fix round 2

A new agent, from the review (`docs/build/beta.6/review-u14-journal-fixes.md`, MERGEABLE WITH NOTES) and the gate
(`docs/build/beta.6/gate-batch3-fixes.md`, u14: FIX FIRST). There was no earlier fix round on this branch; the
coordinator named this one round 2. All four notes taken, none rejected.

- **N1 (gate item 1).** `src/door-tools.ts`: `HEAD_FIELD_AFTER_HEAD`, and in `clientNotificationWithoutTaskIdOf`
  a return of null when the text after the matched head opens with `\n<` and one of the six head fields
  (`task-id`, `tool-use-id`, `task-type`, `output-file`, `status`, `summary`). The function's comment says so.
  Near misses in `tests/client-tag-catalogue.test.ts` (D1774 describe): a tool-use id after the task type, a status
  after a log watch's summary and before its event, a task type after a log watch's summary.
  **What surprised me:** the gate's first shape (`<task-type>tool_call</task-type>` then `<task-id>x</task-id>`)
  still reads as the client's after the fix, and correctly so by the rows: it carries a task id, and the reader of
  a notification with a task id (D1754, `readTaskNotificationOf`) finds the id anywhere in the head and accepts a
  typed one. It never was a D1774 shape. Its test asserts that the no-task-id reader turns it down and that D1754's
  reader reads the id; it does not assert the prompt is the developer's, which would contradict D1754. A reviewer
  may ask whether D1754 should demand the builder's order too: that is a change to D1754, outside this brief, and
  is listed under "For the owner" below.
- **N2.** A near miss whose summary is only `Monitor event: "`.
- **N3.** D1774's `#` line and the stand-in's comment (`tests/journal/standins.ts`, above
  `BUILT_NOTIFICATIONS_READ_FROM`) now say: `artifact-room-view` is cited from the prefix the client tests its own
  notices by, not from a builder call the string search found; `artifact-room-view` and `artifact-changed` have no
  built shape in `builtTaskNotifications` (the catalogue test reads every listed task type through a generated
  shape). Correction to "What was built" item 2 above: its list of shapes "read from the builder's calls" holds one
  that is not.
- **N4.** `src/hooks/shared.ts`: when the window holds no user or tool rows but messages from other sessions are
  staged, the group now opens with "[Continuation from prior context]" (for clear, compact and unknown, as above).
  Test in `tests/packet-client-envelope-turns.test.ts` ("only messages staged"): the recorded 2.1.335 session with
  every staged row but the messages deleted.

Mutant rows added to `tests/mutants/u14-journal-fixes.json`: D1774 [8] (the head-field check removed), D1774 [9]
(the lead-only guard removed), D1773 "a group of messages alone has no continuation line". Ran with `--all`: 3 RED,
0 survivors (D1774 [8] turns four tests red).

Tests run, one command at a time: `tests/client-tag-catalogue.test.ts` 39 of 39;
`tests/packet-client-envelope-turns.test.ts` 60 of 60; the `journal-reorientation` shard,
`tests/post-compact-hook.test.ts` and `tests/feature-guards.test.ts` 76 of 76. `npm run typecheck` held,
`npm run lint` clean, `npm run release-scan` clean, docket lint 134 (no new finding). Not run: the full suite and the
`journal-workflow-continuity` shard (its fx13 steps only name the continuation line among a re-orientation's
words; the new line appears only where no user or tool row is staged).

Counts for the new bindings: the narrowed 1 of the review is closed (the near misses now cover the out-of-order
heads that matched a prefix). hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 1
(D1774, unchanged).

For the owner (new, not blocking): a notification you type with a task id in any place of its head (even out of the
builder's order) reads as Claude Code's, by D1754, as before this unit. Recommendation: leave it; D1754 already
accepts a typed notification with a task id, and the order check would add little.
