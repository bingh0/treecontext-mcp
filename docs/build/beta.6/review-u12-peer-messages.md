# Review, round 1: u12-peer-messages (D1767)

Branch `b6/u12-peer-messages`, head fb44822, base `beta.6/scoping` (b451280). Two commits: the work, then the
hand-over. Reviewer: a fresh agent, read-only in the builder's worktree. My probe files were in the session
scratchpad. One hand mutant was applied to `src/checkpoints.ts` and then restored from a copy. At the end
`git status` is clean and HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

No FIX FIRST finding. The reader is right on every recorded prompt (352 checked, none reads differently from the
base) and against 31 typed forgeries. All 20 new mutant rows are RED, and every related test file passes. The notes
below are docket bookkeeping, one budget branch with no test, and two small edges for the owner.

## 1. Boundary inventory (reading only)

| Door | Foreign party | Provenance of the input |
|---|---|---|
| `UserPromptSubmit` prompt, the scan `promptKindOf` (src/hooks/user-prompt-submit.ts:169) and the table `PROMPT_TAGS` (src/door-tools.ts:149) | Claude Code 2.1.335's `<cross-session-message>` delivery | **Recorded:** `tests/fixtures/claude-code-hooks/2.1.335/cross-session-message-receiver{,-2}.ndjson`, five messages, idle and busy. **Hand-written** (labelled as such): the forgeries, the two-message join, the joins with a notification or report, and the frame-sentence table. |
| The drain: staged kind to the journal's `metadata.kind` | treecontext's own staging | Recorded replay through the installed commands |
| Packet group `peerMessageLines` (src/checkpoints.ts:601) and its give-way (:814) | none (our own text) | **Hand-written:** the budget cases insert rows with `kind: peer-message` directly (a stand-in of the drained row whose shape matches the drained row) |
| Hit/window line `clientKindLine` (src/persistence/session-registry.ts:189), anchor (src/flat-store.ts:3672, :3742) | none | Recorded replay, plus hand-written rows in tests/developer-turn-forgery.test.ts |
| Insert tool `STORE_ONLY_KINDS` (session-registry.ts:111) | an MCP caller | Hand-written forgery |
| `teammate-message` | Claude Code (not recorded; turned on from Claude Code's server) | **Hand-written:** the recorded cross-session shape with only the tag renamed, asserted to be the developer's |

Who listed the cases behind each "every/never":
- "Never as yours": the 2.1.335 recordings define the accepted shape, and the head regex accepts only the recorded
  attribute set and order.
- "Every recorded prompt" (catalogue): the fixtures folder, walked by the test and walked again by me.
- "Only whitespace between pieces": D1570's rule, unchanged.

## 2. Each rung's own catch

**Census (far side): RAN.** My probe (scratchpad `census.mts`) walked every `UserPromptSubmit` in
`tests/fixtures/**` (352 prompts, every client version). For each prompt it compared head's `promptKindOf` with the
base's `isClientEnvelope`. The base's code was imported from the main checkout, which sits at the base commit.
- Result: 226 developer's, 121 `client-envelope`, 5 `peer-message`.
- 0 differences from the base on the client-envelope reading. Every prompt the base read as the developer's is
  still the developer's, except the 5 cross-session prompts.
- The 5 are exactly the 5 recorded messages: receiver.ndjson lines 3 and 12, receiver-2.ndjson lines 3, 12 and 13.
- I read each recorded prompt whole and checked the README's description against it:
  - the head is exact;
  - the body is not indented;
  - `<\/agent-message>` (first recording) and `<\/cross-session-message>` (second) arrive escaped;
  - the closing tag is the last thing in the prompt;
  - there is no frame sentence;
  - the two busy messages arrive as two prompts.

**Forgery attack on the reader: RAN.** My probe (scratchpad `forge.mts`) tried 31 typed heads and bodies. Each one
below is the developer's (`null`), as it should be:
- text typed after the close (next line, or the same line);
- text typed before the head;
- an unescaped close in the body followed by more typed text and a second close;
- no close; an indented close; an inline close; a character joined to the close (`…>x`); a doubled close;
- an extra attribute; `from-mode` missing; a different attribute order; a `tcp:` transport; an empty `from-name`;
- CRLF; no newline after the head; a space before `>`; a `from-mode` with a space;
- an uppercase tag;
- two messages with typed text between them;
- a message joined with an `<agent-message>`.

These read as a peer message:
- a whole typed message (the accepted cost, choice 5 in the hand-over, tested as such);
- trailing whitespace (newline, tab, NBSP: D1570's whitespace set);
- leading whitespace;
- two messages joined by whitespace;
- an empty body;
- a `>` or a NUL inside the `from-name` value.

None of these hides typed text the developer added beside a message.

**Mutation: RAN.**
- Every row of `tests/mutants/*.json` still finds its text. 13 rows do not find it exactly once, and the base has
  the same 13 (they belong to other units).
- `node scripts/mutation-check.mjs --keep-going --all <the 20 D1767 rows>`: 20 RED, 0 survivors, 0 unclear.
- One hand mutant of my own **survived** (see N2): I dropped the runs-path term of the give-way check (`committed`,
  src/checkpoints.ts:813). The test files that passed with it in place: packet-client-envelope-turns, packet-runs and
  workflow-brief-packet, filtered to budget/packet tests (68 passed). I restored the file from a copy.

**Executing the built thing: RAN.** The `@D1767` scenario runs the recorded session through the installed hook
commands, then the drain, then the session start's packet after `/clear`, then a search over the real MCP surface.
It passes (journal-reorientation shard). tests/packet-client-envelope-turns.test.ts replays both recordings, drained
and still staged, and passes.

**Tests run, one command at a time, in the foreground:**

| Test, or set of tests | Result |
|---|---|
| tests/client-tag-catalogue, developer-turn-forgery, client-kinds | 55 passed |
| tests/packet-client-envelope-turns.test.ts | 56 passed (62 s) |
| tests/post-compact-hook, bench/start-reads, packet-runs, search-aside, references, release-notes-words, checkpoint-cap, door-tools, hooks/hook-imports, agent-message-pointer, workflow-brief-packet | 203 passed |
| tests/journal/shards/journal-reorientation.test.ts and tests/feature-guards.test.ts | 64 passed |
| tests/journal/shards/journal-forks.test.ts (its steps name `buildClearPacket`) | 40 passed (316 s) |
| tests/journal/shards/journal-workflow-reading.test.ts: the 6 scenarios whose steps call `buildClearPacket` (the runs section, the give-way, 6 stuck runs, the never-give-way lines, "has no number of its own") | 6 passed. The whole shard passed 600 s and was killed by the timeout, so I filtered it. |
| **Not run:** tests/journal/shards/journal-workflow-continuity.test.ts | Passed 600 s twice. Its step file names `buildClearPacket` only in a step-lint comment. |
| typecheck | held (ratchet 0) |
| oxlint | clean |
| release-scan | 1336 files clean |
| docketry lint | 134 findings, the same as the base |

I searched tests/ for every changed name and string:
- functions and constants: `isClientEnvelope`, `promptKindOf`, `NOT_DEVELOPER_TURN_KINDS`, `developerTurnSql`,
  `isDeveloperTurn`, `turnOpenerSql`, `isTurnOpener`, `CLIENT_ENVELOPE_LINE`, `STORE_ONLY_KINDS`, `countUserTurns`,
  `newestUserTurns`, `countTurnOpeners`, `stagePrompt`, `clientKindLine`, `PROMPT_TAGS`, `PROMPT_ORIGIN_LINES`,
  `crossSessionMessageOf`, `peerMessageShownOf`, `STAGED_USER_TURN`, `checkpointDue`, `buildClearPacket`;
- strings: "client-envelope", "peer-message", "cross-session-message", "Claude Code delivered this".

The search found three files the builder did not list: tests/post-compact-hook.test.ts and
tests/bench/start-reads.test.ts, which I ran (they pass), and tests/mutants/fx20-fence.json. I checked fx20-fence's
rows only for whether each still finds its text, and they do.

## 3. Findings (all notes)

**N1. D1767 changes D1662's ruled words and D1571's ruled behaviour, and touches neither.**
features/DOCKET.md:9336.
- D1662 `[V]` says "the window's anchor is the nearest preceding developer turn of D1661 … and a hit that is one
  has no anchor". The anchor now reads `turnOpenerSql` (src/flat-store.ts:3742, :3672), so a peer message is an
  anchor and is not a developer turn.
- D1571 says "Recent user messages" lists "only the developer's prompts". D1767 now says a peer message is not the
  developer's, yet `getRecentStaging` (src/hooks/shared.ts:837) still lists it. D1767's comment admits this, but the
  row's `touches` leaves D1571 out.
- Both changes follow the spec (C2 names the anchor) or the brief's scope (the D1571 reader is not listed), so they
  are not bugs.
- Reproduction: read D1662's resp beside D1767's resp.
- Fix: add `D1662 D1571` to D1767's `touches`. In the comment, say that D1662's "developer turn" for the anchor now
  reads "a developer turn or a peer message", and that D1571 stays as it is until the owner rules on hand-over item 3.
  Run docketry lint again.

**N2. Nothing tests the runs-path term of the group's give-way.** src/checkpoints.ts:813,
`+ (runs !== undefined ? linesLen(oneLiners) + runs.briefs.one : 0)`.
- Reproduction: delete the term. Then run packet-client-envelope-turns, packet-runs and workflow-brief-packet
  filtered to `D1767|budget|fits|limit|packet`. All pass (68).
- The hand-over says the check covers "also … the runs path", but no case has peer messages and a runs section
  together.
- Fix: add one case to tests/packet-client-envelope-turns.test.ts. Call `buildClearPacket` with a `runs` placement
  and one-liners that leave room for the group only without them. Assert that the group gives way and that the
  packet stays at or under `PACKET_BUDGET_CHARS`. Add a mutant row that deletes the term.

**N3. A busy-time peer message counts as a round of the bookmark ask, but no new turn begins.**
- Recording: in both recordings a busy message arrives as its own `UserPromptSubmit` inside the running turn,
  before that turn's `Stop`. The two busy messages of -2 are two prompts and still only one `Stop`.
- What the code does: `countTurnOpeners` counts each such message, so `rounds` rises by one more than the number of
  stops. The test asserts this (`roundsAt … toBe(1 + messages.length)`).
- The spec says "counted as a round", so this is no defect against the ruling. The cost is that the ask comes a
  little early on a driven session. For the owner: accept this, or count a busy message as no round. The second
  choice needs a reader that knows the turn is open, which is more code.

**N4. A peer message that starts with whitespace is listed in the packet with no sender.** This shape is not
recorded; it reaches the journal only if typed. `promptKindOf` skips leading whitespace (D1570), but
`peerMessageShownOf` (src/door-tools.ts:184) anchors its regex at `^`, returns null, and the line then shows the raw
first line, which is blank. Reproduction: `peerMessageShownOf('  \n<cross-session-message from="uds:/x" from-name="a" from-mode="p">\nhi\n</cross-session-message>')`
gives `null`. The message is visible and is still in its own group, so it is cosmetic. Fix (cheap): call
`peerMessageShownOf(content.trimStart())`.

**N5. The bench's sampler counts peer messages as "developer prompts", as the hand-over says.**
bench/start-reads.ts:165 and :352. This is a benchmark and reads no journal for the developer, so I agree with
leaving it. If changed, it is a one-line `NOT IN` edit.

## 4. The checks COMMON asks for

**Does the work match the brief and the ruled rows word for word?**
- These are verbatim from the brief:
  - the hit line;
  - the group heading;
  - "newest 3";
  - `turnOpenerSql`;
  - `whose`, which keeps its key;
  - rows staged before the build keep their reading;
  - the table `{ tag, origin, end, frames }`, with no frames for this tag;
  - `cross-session-message` moves to "client's, read";
  - `teammate-message` stays the developer's, with a test.
- D1767's quoted ruling matches Part 1 item 2's title in recs-turns word for word. The owner should still confirm
  it is the option's label (hand-over item 5).
- The CHANGELOG is plain and uses no "envelope", "kind" or "lane" (release-notes-words passes).

**Owner's decisions?** The builder's own choices are marked, each with a recommendation, under "For the owner":
- the group gives way to one line (against the notes' "inside the budget", with a measure);
- the line's form;
- a join with a report is the developer's;
- D1571 is left as it is.

I agree with the builder's correction of the notes: checkpoint-cap.test.ts tests D299, not the packet's budget.

**Is anything private in a committed file?** No. Release-scan is clean, and the diff holds no home path, host or
user name. The `/tmp/cc-socks` paths are the recordings' own (the recordings were already committed) and appear in
tests as stand-ins.

**Anything outside the brief?**
- D1619 / `STORE_ONLY_KINDS`: needed so that a note cannot carry the line; it is declared in `touches`.
- The fx19/fx21 mutant re-aims: needed because the scanned text changed. I read the fx19 re-aims, and each keeps
  its row's intent.

The two commits' trailer reads `Claude Opus 5.5` where COMMON says `Claude`. This is immaterial.

## 5. Counts of the new bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0.

The one narrowed binding is the scenario's Given: the recorded idle body is replaced by the scenario's words, and
the binding says so. The busy messages and the second recording are held by unit tests. The catalogue's test that
holds the labels equal to `PROMPT_TAGS` is not counted as a mirror, because each side is also checked on its own
against the recordings (test 2 lists the five recorded peer messages by place). N2 is a code branch with no test,
not a binding, so it is not counted here.
