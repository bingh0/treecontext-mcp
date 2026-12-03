# Unit u12-peer-messages: a message from another Claude session is labelled as theirs, never as yours (ruled)

Branch `b6/u12-peer-messages`. Docket range D1767 to D1771. Base: `beta.6/scoping`.
Rules for builder, reviewer and fixer: `docs/build/beta.6/batch2/COMMON.md` (they hold for this batch unchanged).

The owner ruled 2026-12-02, by structured question, item 2 of recs-turns (the coordinator's notes): "a message from
another Claude session or from a teammate is labelled as theirs, never as yours", "after one recording of each". The
spec is recs-turns Part 1 item 2 and Part 2: A (F7, F15), C2, the peer-message scenario of section D, row T3 of
section E, unit TU6 of section F. Read those; they are the spec. In short:

- A table in `src/door-tools.ts`, `{ tag, origin, end rule, accepted frame sentences }`, read by the envelope scan, the
  catalogue test and the hit line. A prompt that is wholly one or more peer messages, read whole by the recorded shape,
  is staged with kind `peer-message`. A prompt mixing a peer message with typed text is the developer's (D1570). A peer
  message joined with a task notification was never recorded: it is the developer's.
- Readers: `peer-message` joins `NOT_DEVELOPER_TURN_KINDS`; a second predicate `turnOpenerSql` (developer turns or peer
  messages) serves the bookmark ask's rounds and the window's anchor. The packet gains a group "Messages from other
  sessions and teammates (not the developer)" after the turns, newest 3, inside the head-line budget (`placeRuns`).
  Hit line for this kind: "Another Claude session or a teammate sent this; the developer did not type it." `whose`
  keeps its key. Rows staged before the build keep their reading (D1570's last clause).
- The catalogue (`tests/client-tag-catalogue.test.ts`, D1755) moves `cross-session-message` from "unknown" to "the
  client's, read" on the recorded shape.

The recordings (Claude Code 2.1.335), committed: `tests/fixtures/claude-code-hooks/2.1.335/`
`cross-session-message-receiver.ndjson` and `cross-session-message-receiver-2.ndjson`, described in that folder's README
(last section). What they show, so the end rule is simple: the head is
`<cross-session-message from="uds:..." from-name="..." from-mode="...">` then a newline; the body is not indented; the
closing tag `\n</cross-session-message>` at column zero is the LAST thing in the prompt, with NO frame sentence after it
(the table's accepted frame sentences are empty for this tag); a closing tag quoted in the body arrives escaped as
`<\/...>`, so the first `\n</cross-session-message>` is the true end. Idle: its own prompt and turn. Busy: its own
prompt inside the running turn, after the tool call ends. Two messages are never joined in one prompt. The scenario's
words name the message "run the import check"; the recordings' message text differs: bind by replaying a recording
with only the body text changed, say so in the binding, and count it. A developer can type the head: think about
forgery (a typed head with a body and the closing tag, a typed head followed by more typed text, a head with other
attributes or a missing one). Accept only the recorded attribute set and order.

`teammate-message` was NOT recorded (the teammate feature is turned on by Claude Code's server; it is not on this
machine). As the ruling says, it stays the developer's, and a test says so. Do not build its shape.

Docket: T3 as one row, `[V]`, citing the owner's ruling of 2026-12-02 (item 2 of recs-turns, by structured question)
and saying the teammate half stays the developer's until a recording. Touches D1570, D1665, D207, D1661, D1668, D1755.
Write a CHANGELOG "Unreleased" entry in plain words a developer understands without the docket (no "envelope", "lane",
"kind" jargon; say what they will see differently).

Tests (u11's lesson: the related tests missed two guard tests that only the full suite ran; so ALSO search `tests/` for
every function, constant and reply string you change, and run each file that names them):
`tests/packet-client-envelope-turns.test.ts`, `tests/client-tag-catalogue.test.ts`, `tests/developer-turn-forgery.test.ts`,
`tests/checkpoint-cap.test.ts`, `tests/search-aside.test.ts`, `tests/references.test.ts`,
`tests/release-notes-words.test.ts`, the target rows of `tests/mutants/fx21-turns.json` plus rows you add,
`tests/journal/shards/journal-reorientation.test.ts`, `tests/feature-guards.test.ts`, typecheck, lint, docket lint
(no new finding beyond your rows), release-scan. One heavy test command at a time.

Hand-over: `docs/build/beta.6/u12-peer-messages.md`.
