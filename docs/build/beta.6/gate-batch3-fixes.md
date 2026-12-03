# Merge gate: beta.6 batch 3, the fixes units (u14-journal-fixes)

Gate run of 2026-12-03, a fresh reader, read-only in the builder's worktree. Read: the brief
(`docs/build/beta.6/batch3/u14-journal-fixes.md`), the review (`docs/build/beta.6/review-u14-journal-fixes.md`,
MERGEABLE WITH NOTES), the hand-over (`docs/build/beta.6/u14-journal-fixes.md` on the branch) and the diff of
`b6/u14-journal-fixes` at 9db9307 against `beta.6/scoping` at 28a79e8 (3 commits, 22 files). u13-install-fixes was
not in this gate's list; it was read only for the merge check.

## u14-journal-fixes: FIX FIRST (one small fix round, then merge)

No fix round ran after the review: the branch is still at the commit the reviewer read, and the hand-over has no
"Fix round" section. The review's note N1 is therefore still open, and it is more than a note at the gate, because
it is a gap between a ruled row's words and the code.

### What must be fixed

1. **D1774's words and the code disagree (review N1; `src/door-tools.ts:205`).** The `[V]` row
   (`features/DOCKET.md`, D1774) says "a field out of the builder's order ... leaves the prompt the developer's", and
   "a summary alone" for a log watch. The reader matches the longest in-order prefix of the head and takes whatever
   follows on a new line as body, so a head field after the matched head passes. I ran the reviewer's two shapes and
   one more against the branch's reader (a probe outside the worktree); all three are read as Claude Code's:
   - `<task-notification>\n<task-type>tool_call</task-type>\n<task-id>x</task-id>\n</task-notification>`
   - `<task-notification>\n<summary>Monitor event: "a"</summary>\n<status>completed</status>\n<event>e</event>\n</task-notification>`
   - `<task-notification>\n<task-type>tool_call</task-type>\n<tool-use-id>t</tool-use-id>\n</task-notification>`

   The wrong direction is the one D1570 calls the worse error (a prompt of the developer's read as the client's and
   left out of his turns), though it takes a developer who types the tags. The fix is the reviewer's: return null
   when the text after the head opens with `\n<` and one of the six head field names (`task-id`, `tool-use-id`,
   `task-type`, `output-file`, `status`, `summary`); add the shapes above as near misses in
   `tests/client-tag-catalogue.test.ts`; add a mutant row that removes the check. Narrowing the row's words instead is
   not open to a fixer: the row is `[V]` and the brief says "only in the shapes the client's builders write".

### Notes the same fix round should take (cheap, plainly right)

2. **Review N2**: the guard `summary.length > MONITOR_SUMMARY_LEAD.length` has no test. My probe confirms the guard
   works (a summary that is only `Monitor event: "` reads as the developer's); it needs the near miss so a mutant
   that removes it turns red.
3. **Review N3**: D1774's `#` line says the shapes are cited from "its builder `ca` and every call of it".
   `artifact-room-view` is not a call the reviewer's census found: it is cited from the prefix the client tests its
   own notices by. The code comment in `src/door-tools.ts` already says so; the row's `#` line and the hand-over
   should say the same. `artifact-room-view` and `artifact-changed` have no built shape in `builtTaskNotifications`;
   say that too (the catalogue test reads every listed task type through a generated shape, so they are not unlit).
4. **Review N4** (the group printed with no "[Continuation from prior context]" line when only a peer message is
   staged): cosmetic; the fixer may leave it and say so.

### What holds

- **Built what the owner ruled.** Item 1: u7's sentence is back word for word
  (`features/journal-recall.feature`, "Then the entry is still there and the reply says the id was not found"); the
  store answers whether it held the row, inside the delete's own transaction; the server's existing not-found branch
  now fires. The one other caller of `FlatStore.delete` in `src/` (`src/server/ingestion.ts:1467`) is inside a
  `try`/`catch`. Item 2: built, apart from finding 1. Item 3: the message leaves "Recent user messages" and is listed
  in its own group under the packet's heading, which is the brief's "whichever matches how the packet treats it".
  Item 4: the fork test and its mutant row are there. Item 5: three CHANGELOG entries.
- **Nothing of the owner's decided silently.** Every choice beyond the rulings is the narrower one, marked in the
  code, in the row's `#` line and under "For the owner": "the store holds" is the file, not the caller's tree; the
  not-found reply keeps the handler's existing shape; the task-type list is closed; the group's size (3, or 5 at
  startup) and place (after the tool activity); the builder's `trailing` text left alone. The rows are `[V]` and cite
  the ruling of 2026-12-03 in chat with his words. D1775 is unused.
- **Bindings.** The delete step reads the row raw and the reply's `error`; the D1773 step earns its absence (the
  staged row of kind `peer-message` is asserted before the "not listed" check) on a recorded 2.1.335 session; the
  D1774 outline is cited, not recorded (mirror 1, as builder and reviewer both count). I agree with the reviewer's
  narrowed 1 (the near misses claim "out of order" but test one ordering); finding 1's fix closes it.
- **CHANGELOG.** The three entries read plainly without the docket: what happened before, what happens now, what
  stays the same. The D1774 entry names the client version the shapes were read from. No docket-only term is left
  unexplained.
- **Private data.** None in the diff (searched for home paths, the user name and host names; the reviewer's
  `release-scan` was clean). The sender name in the D1773 step comes from the committed recording.
- **Outside the brief.** Only the move of `PEER_MESSAGES_HEADING` to `src/door-tools.ts` (re-exported, one constant
  for both texts), the comment in `tests/helpers/echo-capture.ts`, and two stale mutant rows re-aimed. All follow
  from the brief's items.

### Merge check (`git merge-tree`)

- Onto `beta.6/scoping` (28a79e8, the branch's own base): clean.
- Beside `b6/u13-install-fixes` (d3d9a9b), in either order: **two conflicts, both of the append kind**:
  `CHANGELOG.md` (both units add entries at the top of "Unreleased") and `features/DOCKET.md` (both append rows at
  the end: u13's D1768 and D1769, u14's D1772 to D1774). Resolution is to keep both sides, the docket rows in number
  order. No other file is touched by both; `features/DESIGN.md` merges by itself. After the second merge, run the
  docket lint and `tests/release-notes-words.test.ts` again, since both files were joined by hand.

### Not run by this gate

No test suite, no mutant rows (the reviewer ran the named files and 3 of the 14 rows; the builder reports 14 of 14).
The gate ran one probe of `clientNotificationWithoutTaskIdOf` with five prompts, from the session scratchpad.

## For the owner (carried from the hand-over, not blocking)

1. Text the client's builder writes after the closing line (the check-in and stall notices of a background command
   in 2.1.333) still reads as words you typed. Visible, not hidden. The builder recommends a small unit after one
   recording of a check-in.
2. The other notifications with no task id (a summary alone that is no log watch's, a status and a summary, a body
   alone, two hand-built shapes, the session-inbox pointer) stay yours until a recording shows one.
3. A delete through one tree's server of an entry in another tree of the same file still deletes it.
4. The size and place of the group after a compaction (3, or 5 at startup; after the tool activity).
