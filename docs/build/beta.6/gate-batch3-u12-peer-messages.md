# Gate, batch 3: u12-peer-messages (D1767)

Branch `b6/u12-peer-messages`, head fb44822, base `beta.6/scoping` (b451280). A fresh reader, read-only in the
builder's worktree; one probe file in the session scratchpad. Read: the brief, COMMON, recs-turns Part 1 item 2 and
Part 2 (A F7/F15, B, C2, D, E T3, F TU6), the review (round 1, MERGEABLE WITH NOTES), the hand-over, the diff.
No fix round has run: the review's notes N1 to N5 are all still open at fb44822.

VERDICT: FIX FIRST (one small round: N1, N2, N4 of the review; nothing in the reader, the readers or the scenario)

## What I ran

- `git merge-tree --write-tree beta.6/scoping b6/u12-peer-messages`: a tree, no conflict. The branch's base is the
  tip of `beta.6/scoping`, so the merge is a fast-forward. The worktree is clean.
- `tests/client-tag-catalogue.test.ts`, `tests/developer-turn-forgery.test.ts`, `tests/release-notes-words.test.ts`:
  53 passed.
- A forgery probe of my own against `promptKindOf` (13 prompts), results below.
- A search of the diff's added lines for home paths, the host, account and user names: none. The only socket path
  in the diff is `uds:/tmp/cc-socks/1.sock`, the recordings' own form; the sender name `recay` in the scenario's
  step is the recording's, committed before this unit (79d1dad).
- Not run by me: the mutation rows, the journal shards, the packet replay test, docket lint, release-scan. The
  reviewer ran them (20 rows RED, shards green, lint 134 as the base, scan clean) and I rely on that.

## Does it build what the ruled rows say

Yes, on every point I compared word for word:

| Spec (item 2, C2, T3) | Built |
|---|---|
| Table `{ tag, origin, end rule, accepted frame sentences }` in `src/door-tools.ts`, read by the scan, the catalogue test and the hit line | `PROMPT_TAGS` (door-tools.ts:149), read by `promptKindOf`, the catalogue test, `PROMPT_ORIGIN_LINES`. One more field, `open`. Frames empty for this tag, as recorded |
| Wholly one or more peer messages, read whole by the recorded shape: kind `peer-message` | `promptKindOf` + `crossSessionMessageOf`; head regex takes only `from="uds:..." from-name from-mode` in that order |
| Mixed with typed text: the developer's. Joined with a task notification: the developer's | Both hold (two origins in one prompt return null). A join with a subagent's report is the developer's too: the builder's narrowest reading, marked |
| `peer-message` in `NOT_DEVELOPER_TURN_KINDS`; `turnOpenerSql` for the ask's rounds and the window's anchor | capture-marks.ts; checkpoints.ts `countTurnOpeners`; flat-store.ts anchor |
| Group "Messages from other sessions and teammates (not the developer)" after the turns, newest 3 | `PEER_MESSAGES_HEADING`, `PACKET_PEER_MESSAGES = 3`, after `turnLines` |
| Hit line "Another Claude session or a teammate sent this; the developer did not type it." | `PROMPT_ORIGIN_LINES.peer`, exact; `whose` keeps its key |
| Rows staged before the build keep their reading | Tested (old rows, old staging table) |
| Catalogue: `cross-session-message` to "the client's, read" | Done; `teammate-message` stays "unknown" and a test holds it the developer's even in the peer shape |
| T3 as one `[V]` row citing the ruling, the teammate half staying the developer's | D1767, one row; D1768 to D1771 unused |

Two places differ from the notes, both declared by the builder and both measured, not assumed:

1. C2 says the group sits "inside the head-line budget (`placeRuns`)". It does not fit with every piece at its
   clip, so the group gives way to one line. See "The owner's" below.
2. B3 says "same line form" as a turn. Built as `from "<name>": "<first line>" (<body length> characters)`.

## Did the builder decide anything that was the owner's

Nothing was decided silently. Five choices are the owner's, each made narrowly, marked in the code, in D1767's
comment and under "For the owner" with a recommendation; D1767's `resp` (the `[V]` text) does not claim any of
them as ruled. For the owner, in order of weight:

1. **The group gives way to one line when the packet is full.** This is the one that touches the ruling's own
   reason: "a session that another session drives keeps the instruction that started its work". In the worst case
   (chapter and bookmark at their clips, five long turns, two handoffs) the driven instruction is then not in the
   packet, only a count and "search for them". The builder's alternative was the backstop cut, which removes lines
   ruled never to be cut (D162, D187), so the choice is the narrowest one available. A driven session rarely has
   five long developer turns, so the case is rare. The other option is to keep the newest one message instead of
   none. The owner should rule.
2. **A busy-time message counts as a round though no new turn begins** (review N3). The spec says "counted as a
   round", so it follows the ruling; the ask comes slightly early on a driven session.
3. **The line's form** (sender's name clipped at 20, first line at 60).
4. **"Recent user messages" after a compaction (D1571) still lists a peer message** as a user message. Not in the
   brief; left; needs a row of its own.
5. **The ruling's quoted words in D1767** are item 2's title in the notes. The owner should confirm that this is
   the option's label as he saw it.

Not the owner's, and fine: `peer-message` joining the store-only kinds (D1619), without which an inserted note
could carry the hit line.

## Are the bindings honest

Yes. Counts as the reviewer's: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0.

- The Given replays `2.1.335/cross-session-message-receiver.ndjson` through the installed hook commands with one
  change, the first message's body replaced by the scenario's words (`recordedSessionWithText`, which throws when
  the text to replace is absent). The head, the closing tag and every other event are the recording's. The
  SessionEnd is left out because the scenario's `/clear` ends the session. The binding says both, and the
  feature file's comment says the body is replaced. This is what the brief allows, and it is counted (narrowed 1).
- The three Thens read the real packet from the session start and a search over the MCP surface. The group line is
  matched exactly (`  - from "recay": "run the import check" (20 characters)`). The absence step is earned: it
  first asserts the developer's turns are his one typed prompt alone and that the journal's row of the message
  exists with kind `peer-message`, then asserts the tag is not in the packet.
- The hit step compares `whose` with the ruled sentence written out, not with the source's constant: not mirrored.
- The catalogue's label-equals-table test would be a mirror alone, but each side is also held against the
  recordings (the five recorded messages are listed by place).

## Can a developer forge the head and have typed words read as another session's

Only by typing a whole message and nothing else. My probe (`promptKindOf`):

| Prompt | Read as |
|---|---|
| a whole message, typed | peer-message |
| a whole message, then typed text on the next line | the developer's |
| typed text, then a whole message | the developer's |
| the head, then typed text, no closing tag | the developer's |
| a message, typed words, then a second closing tag | the developer's |
| two messages with typed words between | the developer's |
| an extra attribute; `from-mode` missing | the developer's |
| the peer shape with the tag `teammate-message` | the developer's |
| the closing tag, then ` x` on the same line | the developer's |
| a newline inside `from-name` | the developer's |
| `from-name="a> typed words <b"` | peer-message |

So words typed beside a message are never hidden: any text outside a whole piece makes the prompt the developer's.
The remaining cost is the one item 1 of the same ruling states for a report: a whole message typed by hand reads as
another session's. It is listed in its own group, searchable, and labelled; it leaves "your turns" and its count.
Item 2's "You give up" does not state this cost, so it is listed for the owner (the hand-over's choice 5). The
`from-name` value takes any character but `"` and a line break; it is shown clipped at 20, so it cannot carry
much, and it is the sender's to set in a real message anyway. An MCP caller cannot write the kind (D1619, tested).

## The CHANGELOG entry

Plain enough. It says what was wrong (a message from another session stored as words you typed), what the
developer now sees (the group's heading, newest three, the sender's name, the search sentence), what stays (a
mixed prompt is yours; older prompts read as before), and what is not covered (a teammate's message, and why). No
"envelope", "lane" or "kind". Two small remarks, neither blocking: "the packet" is used without a gloss, as the
neighbouring entries do; "the group shrinks to one line" states the builder's give-way as settled behaviour, so
that sentence changes if the owner rules otherwise on item 1 above.

## Private content, merge

Nothing private in the diff. Merges cleanly (fast-forward onto b451280). The commits' trailer reads
`Claude Opus 5.5` where COMMON says `Claude`: immaterial.

## Why FIX FIRST and not merge with notes

The reader, the readers, the scenario and the CHANGELOG are right, and I found nothing the reviewer missed. But
three of the review's notes are open, cheap and plainly right, and two of them are the kind this project does not
carry across a merge:

- **N2 (a surviving mutant).** The runs-path term of the give-way check (`src/checkpoints.ts:813`) can be deleted
  and every test passes. I confirmed by reading that no test has peer messages and a runs section together
  (`tests/packet-client-envelope-turns.test.ts` passes no `runs`). The branch guards lines ruled never to be cut
  (D162, D187) and is the builder's own addition. Fix: one case calling `buildClearPacket` with a `runs` placement
  where the group fits only without the one-liners, asserting it gives way and the packet stays within
  `PACKET_BUDGET_CHARS`; one mutant row deleting the term.
- **N1 (the charter contradicts itself).** D1662 `[V]` says the window's anchor is the nearest preceding
  developer turn; after D1767 it is a developer turn or a peer message, and D1767 does not touch D1662. D1571 is
  named in D1767's comment but not in `touches`. Fix: add `D1662 D1571` to `touches`, say in the comment how
  D1662's "developer turn" now reads for the anchor, rerun docket lint (134 expected).
- **N4 (cosmetic).** A stored peer message with leading whitespace is listed with no sender and a blank line.
  Fix: `peerMessageShownOf(content.trimStart())`, with a test.

N3 and N5 need no code: N3 goes to the owner (item 2 above), N5 stays as the hand-over says.

After that round, with the fixer's "Fix round" section appended to the hand-over, this unit merges. The five
questions under "The owner's" do not block the merge; the first one should reach him before the release, since
its answer may change one sentence of the CHANGELOG and one branch of the packet.
