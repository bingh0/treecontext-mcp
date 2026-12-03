# beta.6 unit u12-peer-messages: a message from another Claude session is labelled as theirs, never as yours

Branch `b6/u12-peer-messages`, from `beta.6/scoping` (b451280). Docket D1767 (`[V]`, the owner's ruling of 2026-12-02,
item 2 of recs-turns). D1768 to D1771 are not used. The brief is `docs/build/beta.6/batch3/u12-peer-messages.md`; the
spec is recs-turns (the coordinator's notes) Part 1 item 2 and Part 2 A (F7, F15), B, C2, D, E (T3), F (TU6).

## What was built (file:line at HEAD)

- `src/door-tools.ts:149` `PROMPT_TAGS`, the table `{ tag, origin, open, end, frames }`: `task-notification` and
  `agent-message` (origin `client`), `cross-session-message` (origin `peer`). `PROMPT_ORIGIN_LINES` (:157) holds the
  hit line of each origin. `CROSS_SESSION_HEAD` (:167) is the recorded head, exactly: `from="uds:..."`,
  `from-name="..."`, `from-mode="..."`, in that order, each non-empty, then `\n`. `crossSessionMessageOf` (:174) reads a
  piece whole (head, body, `\n</cross-session-message>` as its last thing). `peerMessageShownOf` (:184) gives the
  packet the sender's name and the body. `teammate-message` is not in the table.
- `src/hooks/user-prompt-submit.ts:169` `promptKindOf` replaces the body of `isClientEnvelope` (now
  `promptKindOf(...) === 'client-envelope'`, :131). One forward scan as before, but each piece is opened, ended and
  read by the table: `pieceEnd` (:218) by the row's end rule (`close-at-column-zero` for the report and the peer message,
  `close-line` for the notification, the D1754 rule unchanged), `readsWhole` (:193) by the tag's reader, and the row's
  frame sentences after the closing tag (none today) belong to the piece. Pieces of two origins in one prompt make it the
  developer's. `stagePrompt` (:252) stages the kind the scan returns.
- `src/persistence/capture-marks.ts:45` `PEER_MESSAGE_KIND`; `NOT_DEVELOPER_TURN_KINDS` gains it (via
  `NOT_TURN_OPENER_KINDS`, :203); `turnOpenerSql` (:240) and `isTurnOpener` (:263): a developer turn or a peer message.
- `src/checkpoints.ts`: `countTurnOpeners` (:368) for the bookmark ask's rounds (:492); `countUserTurns` and
  `newestUserTurns` leave peer messages out (journal and staging); `newestPeerMessages` (:393), `countPeerMessages`
  (:398); the packet's group after the turns, `peerMessageLines` (:601), heading "Messages from other sessions and
  teammates (not the developer): the newest N of M, oldest first (K older omitted):", each line
  `  - from "<from-name, clipped at 20>": "<body's first line, clipped at 60>" (<body length> characters)`. Where the
  packet with the group whole would pass its budget, the group gives way to one line (`peerMessagesOneLine`, :618; the
  check at :814, also on the runs path).
- `src/flat-store.ts:3742` the window's anchor reads `turnOpenerSql`; :3672 a hit that is a peer message has no anchor
  (it opened its turn).
- `src/persistence/session-registry.ts:189` the hit line for `peer-message` (`PEER_MESSAGE_LINE`, :199, read from the
  table's lines; `CLIENT_ENVELOPE_LINE` now reads the same table, same words); :111 `peer-message` joins the kinds only
  the store writes (D1619), so `treecontext_insert` drops a caller's and a note never carries the line.
  `src/server/server.ts` comment only.
- `features/DOCKET.md` D1767 (`[V]`, `->` structural, touches D1570 D1665 D207 D1661 D1668 D1755 D1619). `features/DESIGN.md`
  the envelope constraint gains a sentence `[ruled: D1767]` and a change-log line. `CHANGELOG.md` "Unreleased" entry.
- `features/journal-reorientation.feature` one scenario `@D1767`; steps at the end of
  `tests/journal/steps/journal-reorientation.steps.ts`.
- Tests: `tests/packet-client-envelope-turns.test.ts` (three D1767 blocks: both recordings replayed, drained and staged;
  the rows, the hit line through a search; old rows and an old staging table; `promptKindOf` on the recorded messages and
  every forgery the brief lists; the packet's budget, worst case and with room), `tests/developer-turn-forgery.test.ts`
  (D1767 block: counts, rounds, packet, hit and window line, anchor, insert-tool forgery, old rows, sidecar tally; the
  `NOT_DEVELOPER_TURN_KINDS` equality), `tests/client-tag-catalogue.test.ts` (`cross-session-message` is "client's,
  read", assertion 2 reads `promptKindOf` against the kind of the tag's origin and lists the five recorded peer messages;
  the labels held equal to `PROMPT_TAGS`; a teammate's message, even in the peer message's own shape, is the developer's),
  `tests/client-kinds.test.ts` (the store-only list).
- Mutants: `tests/mutants/fx21-turns.json` 20 new D1767 rows; 18 rows of fx21-turns and 11 of fx19-packet re-aimed at the
  table-driven scan (their text no longer existed).

## Tried and rejected

- Keeping the old `isClientEnvelope` and adding a second scan for peer messages. Two scans would each have to read every
  piece to know the prompt is wholly theirs, and the brief asks for one table read by the scan.
- Letting the group stay whole and trusting the backstop cut. On the worst case (chapter and bookmark at their clips,
  both referenced, five long turns, three long messages, two handoffs) the packet was cut at its budget, which takes the
  how-to line and the handoffs: the turns and the how-to are ruled never to be cut (D162, D187). The group now gives way
  to one line first.
- A mutant made of `split('')` (u8's) and one of a regular expression on a slice: V8 runs both in well under 3 s on the
  perf test's shape, so the row "each closing line searched again" survived. The row now searches backwards from each
  closing line (`lastIndexOf`), about 7 s on that shape: RED.
- A scenario for the teammate's message: no recording, and a step that writes the shape by hand would be the stand-in
  the stand-in guard forbids. A unit test holds it as the developer's (catalogue test).

## What surprised me

- All five recorded messages read whole on the first try; the escaped `<\/agent-message>` and `<\/cross-session-message>`
  never end a piece.
- `isClientEnvelope`'s whitespace-only guard became redundant inside the new scan (no piece read means no kind); the
  fx19 row "a prompt of whitespace alone is read as the client's" is aimed at the scan's own end now.
- The catalogue's prompt count is 341 now (u8 counted 325): the 2.1.335 recordings added since.

## Choices a reviewer is likely to question

1. The packet's group gives way to one line ("N messages since the bookmark, not listed for the packet's room; search for
   them.") where the packet would pass its budget. The notes say the group is "inside the head-line budget (placeRuns)";
   by measure it is not, at every clip. Marked in the code and D1767's comment; see "For the owner" 1.
2. Each listed message shows the sender's `from-name` and the body's first line, clipped shorter than a turn (60, name
   20), and the body's length, not the prompt's. The notes say "same line form" as a turn; a turn's form would show the
   tag head, which says nothing. For the owner 2.
3. Two whole peer messages with only whitespace between are read as peer messages (never recorded joined; the rule every
   piece follows, and the notes' "one or more"). A peer message joined with a task notification or a report is the
   developer's (never recorded; the brief says so for the notification, I took the report the same way: narrowest).
4. The head accepts any non-empty `from-name` value, a `uds:` `from`, and a `from-mode` of letters, `_` and `-` (only
   `prompting` recorded). A `\r\n` after the head, another transport, an empty value, another attribute or order make the
   prompt the developer's.
5. A whole message typed by hand reads as another session's: listed in its group, never hidden (the cost the ruling's
   item 1 accepts for a notification typed by hand). Tested as "the accepted cost".
6. `peer-message` joins the store-only kinds (D1619). Not in the brief's list of touched rows; without it a note of that
   kind would carry the hit line. D1619 added to D1767's `touches`.
7. The scenario binds the idle message of the first recording with its body replaced by "run the import check" (the
   only change, `recordedSessionWithText`); the busy messages and the second recording are bound by unit tests. Counted
   below as narrowed.
8. `isClientEnvelope` is kept (the catalogue's test 3, the older tests and the mutants call it).

## Wrong or weak claims of the notes (and the brief)

- Brief and recs F: "the packet's budget tests (`tests/checkpoint-cap.test.ts`)". That file tests the checkpoint size cap
  (D299), not the packet's budget; the packet's budget is held by `tests/packet-runs.test.ts` and
  `tests/workflow-brief-packet.test.ts`. I ran all three, and wrote the budget cases into
  `tests/packet-client-envelope-turns.test.ts`.
- recs C2: the group "inside the head-line budget (placeRuns)". Measured: with every piece at its clip the packet passes
  its budget with the group whole (2,989 characters after the backstop cut). Built as above.
- recs A F7: line numbers drifted (window anchor `flat-store.ts:3728` is :3742 before this build; sidecar tally `:4315`
  is :4329). The facts hold.
- recs D: "(The same with "a teammate sends the lead a message", if that recording can be made.)" It could not; no
  scenario.

## Tests run (one at a time, foreground)

- `tests/client-tag-catalogue.test.ts` 15 passed. `tests/developer-turn-forgery.test.ts` 23 passed.
  `tests/packet-client-envelope-turns.test.ts` 56 passed (85 s). `tests/checkpoint-cap.test.ts` 39 passed.
  `tests/search-aside.test.ts` 45 passed. `tests/references.test.ts` 17 passed. `tests/release-notes-words.test.ts` 15
  passed. `tests/journal/shards/journal-reorientation.test.ts` 44 passed. `tests/feature-guards.test.ts` 20 passed.
- Found by searching `tests/` for the changed names: `tests/client-kinds.test.ts` 17 passed (updated: the store-only
  list), `tests/door-tools.test.ts` 4, `tests/hooks/hook-imports.test.ts` 3 (session-registry.ts now imports
  door-tools.ts, both already in every fire's list), `tests/agent-message-pointer.test.ts` 5,
  `tests/post-compact-hook.test.ts` 8, `tests/packet-runs.test.ts` 29, `tests/workflow-brief-packet.test.ts` 22.
- `npm run typecheck` held; `npm run lint` clean; `npm run release-scan` clean; `docketry lint features/DOCKET.md --corpus
  features` 134 findings, the same as the base (D1767 first showed `not-in-design`, fixed by the DESIGN.md tag).
- Not run: the full suite (brief: related tests only), the three-OS matrix.

## Revert checks and mutant rows

The 20 new rows are the revert checks, each RED against its named test: the peer message staged as the client's
envelope; the table's row removed (through the scenario); the head loosened (another attribute, another transport); the
reader taking a piece whose closing tag is not last; two origins joined; frame sentences not read; the ask's rounds
counting the developer's turns only (journal and staging); a peer message a developer turn again (journal and staging);
the anchor never a peer message; a peer message's hit given an anchor; the hit line removed (through the scenario); the
store-only kind dropped; the group not listed (through the scenario); the staged group read empty; the group never giving
way (worst case cut); giving way with room; listing the whole text; the catalogue's labels and the table differing.
All 79 rows of `fx19-packet.json` and `fx21-turns.json` ran: 79 RED (one, the perf row, needed the re-aim above).
The runner's cache is under the main checkout's `node_modules/.cache/mutation-check` (the worktree's `node_modules` is
a link), as u8 noted.

Counts of the new bindings (hollow / half-lit / vacuous / narrowed / unlit / absent / mirror): 0 / 0 / 0 / 1 / 0 / 0 / 0.
The narrowed one is the scenario's Given (the recorded body replaced by the scenario's words; the busy messages and the
second recording are held by unit tests, not the scenario). The catalogue's D1767 test holds the hand-written labels
equal to the source's table: a check that the two agree, and each is checked on its own against the recordings.

## Not done, and why

- `teammate-message`: no shape built (brief), stays the developer's; a unit test says so.
- "Recent user messages" after a compaction (D1571, `src/hooks/shared.ts` `getRecentStaging`) still lists a peer
  message: not in the brief. For the owner 3.
- `bench/start-reads.ts` samples "developer prompts" by leaving out `client-envelope` only, so it would sample a peer
  message too. A benchmark, not a reader of the journal; left.
- No migration: rows staged before this build keep no kind and read as before (D1570's last clause), tested.
- D1768 to D1771 unused.

## For the owner

1. When the packet is full, the group of messages from other sessions shrinks to one line ("N messages since the
   bookmark, not listed for the packet's room; search for them.") before anything of yours is cut. The notes assumed the
   group fits; with every piece at its longest it does not. Recommendation: accept. The other choice is to cut the
   group to its newest one message instead of none.
2. Each message is listed as `from "<the sending session's name>": "<the first line of what it said>" (<length>)`, the
   name and the line clipped shorter than your turns. Recommendation: accept; the head of the message (socket path,
   mode) is never shown.
3. After a compaction, Claude Code's "Recent user messages" text that treecontext adds still lists a peer message as a
   user message (D1571 says "only the developer's prompts"). Recommendation: leave it for beta.6's next batch with a row of
   its own, listing it there under its own heading; taking it out would lose a driven session's instruction across a
   compaction, the harm the ruling's rejected option named.
4. D1767 is written `structural`, cited alone by its scenario, as u8 did for D1754 (the docket lint refuses a scenario
   citing a boundary row such as D1570). The scenario's sentence is the notes' with "<cross-session recording>" filled
   in as "2.1.335/cross-session-message-receiver".
5. The ruling's quoted wording in D1767 is Part 1 item 2's title of the notes, not necessarily the option's label as you
   saw it. Please check it.

## Fix round

A new agent fixed the gate's three FIX FIRST items (`gate-batch3-u12-peer-messages.md`, "Why FIX FIRST"): review notes
N1, N2 and N4. Nothing else was changed. N3 goes to the owner (item 2 of the gate's list), and N5 stays as written above.

- **N1.** D1767's `touches` now names `D1662 D1571`
  (features/DOCKET.md, the D1767 row). Its comment now says three things:
  - D1662's anchor, "the nearest preceding developer turn of `D1661`", now reads "the nearest preceding developer
    turn of `D1661` or message another session sent" (`turnOpenerSql`).
  - "A hit that is one has no anchor" holds for both. I checked this in `src/flat-store.ts`: the hit's `turnOpener`
    flag comes from `isTurnOpener`.
  - D1571 stays as it is until the owner rules (item 3 above).
  - Docket lint: 134 findings, the same as the base.
- **N2.** I added the test "with a section on runs, the group gives way where it fits only without the lines that never
  give way" to tests/packet-client-envelope-turns.test.ts. How it works:
  - It first builds the packet with no runs, and checks that the group is listed whole and the packet is under the
    budget.
  - It then adds one line that never gives way, with its length sized from that packet: the group listed whole now
    passes `PACKET_BUDGET_CHARS` by 50, and the group's one line fits. It also adds a stand-in `runs` placement: one
    line, and briefs of size 0.
  - It asserts that the group gave way to its one line, that the five turns are whole, and that the packet is within
    `PACKET_BUDGET_CHARS`.
  - The stand-in is hand-written, as the other budget cases are.
  - New mutant row in tests/mutants/fx21-turns.json, "D1767: the group's give-way forgets the runs path's lines that
    never give way". It deletes the runs-path term. Result: RED, with the control GREEN.
- **N4.** The packet now calls `peerMessageShownOf(m.content.trimStart())` (src/checkpoints.ts, `peerMessageLines`).
  - New test: "a stored message that opens with whitespace still shows its sender". It expects
    `  - from "recay": "run the import check" (20 characters)`.
  - Revert check: I undid the `trimStart()` and the test went red, then I restored it. I added no mutant row; the
    gate asked only for a test.

Tests run, one at a time, in the foreground:
- tests/packet-client-envelope-turns.test.ts and tests/feature-guards.test.ts: 78 passed.
- `npm run typecheck`: held.
- `npm run lint`: clean.
- The docket lint: 134.
- The new mutant row: RED.
- `npm run release-scan`: 1336 files clean.

Binding counts are unchanged. The two new cases are unit tests, not bindings.
