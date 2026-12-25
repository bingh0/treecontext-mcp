# Review of u25-packet-chapter, round 2

Branch `b6/u25-packet-chapter` at 2b496db, against `beta.6/scoping` (merge base 08f8077). A new reader. My probes were
untracked test files, a census script outside the repository and temporary mutations of `src/checkpoints.ts`, all
undone. `git status` is clean and HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

The ruled behaviour is built and holds. Every finding of round 1 is fixed, and I ran each one again. The fix for F1
brought one choice with it that is the owner's and is not under "For the owner" (N1). N2 to N4 are cheap. N5 and N6 are
exotic limits, written down and not worth another round.

## Findings, worst first

### N1. A session's own plan leaves its packet when the session closes the other session's entry (a choice, not put to the owner)

`src/checkpoints.ts`, `newestOwn`, `chainsDoing`. The fix of F1 hides a pointer once the chain has retired the entry that
replaced it. The store cannot tell why the chain did that. Three cases, run through the insert tool:

| what A does after B's entry Z replaced A's plan ONE | A's packet after the next `/clear` |
|---|---|
| tidies the lane's list as status asks, Z among the old pointers (Z was B's plan for other work) | "No chapter summary or bookmark exists for this session" |
| writes "that tidying was a mistake: plan ONE stands", superseding Z | the same |
| writes a bookmark that supersedes Z | the bookmark, and "No chapter summary exists for this session" |

A never retired ONE in any of them. The note's C4 keeps such a chapter: it leaves out only one "the chain itself
retired". The loss is silent, which is the harm the ruling is about.

The rule is still the better of the two. The ordinary road is that A goes on from Z and closes it, and there a plan ONE that
comes back is wrong. None of the real chains I read is a case of either. There is a way back: A writes ONE's text again
with the plan's flag, and it opens the packet (run). D1832 and the changelog state the rule, but neither they nor the
hand-over say what it costs. "For the owner" has only the opposite case (item 6).

Fix: one item under "For the owner" with the first row of the table as its example. No code.

### N2. The changelog now says a false thing about the search

`CHANGELOG.md`, the entry of D1776: the search's last place goes to "your own session's first (the one the packet after
`/clear` shows)". With this unit the packet may show a plan another session retired, and the search never does. Both ship
in the same release. The `[V]` row D1776 has the same words ("as the packet after a `/clear` reads its chapter"), D1830 to
D1832 do not name D1776, and only `AGENTS.md` says that the search reads live pointers.

Fix: "(your newest live one)" in the changelog, and a clause in D1831 that the search's place is unchanged, touching D1776.

### N3. The test for a guessed session uses a row the server never writes

`tests/packet-own-chapter.test.ts`, "an entry the server filed under a guessed session": it sets the marks of the
ambiguous rung on a row stamped `main` / `self`, and its comment says "the row as the server stamps one". I made the
real call, with a server that has to guess:

| the guess | the stamp | what happens |
|---|---|---|
| two live sessions (`beacon-ambiguous`) | `unregistered`, no writer | nothing is retired: the plan stays live, the new entry is its referrer, no added line |
| one live session, the wrong one (`beacon-unanimous`) | `main`, `self` | the plan is kept and the line names the new entry, as D1831 says |

So D1831 is true, by the second row. Fix: make the call through a server with one live marker, as my probe did, or
correct the comment.

### N4. Mutations of mine that stayed green (unlit)

- **The handoffs' step only where one of the two lines stands.** With `replaced.length > 0` made always true, every packet's
  handoffs give way at its limit. 38 tests of the unit and 115 of the four other packet files stay green. The brief's "Change
  no other line of the packet" hangs on this condition. One test: the full packet with live pointers, a long label and
  three handoffs is what it was.
- **A live pointer of the same moment stands** (D1832). `>` made `>=` stays green. The code is right (run).
- **The messages from other sessions give way before the two lines** (D1833), and **the briefs' one line and the kept
  lines are counted beside a run.** Green too. Low.

### N5. The walk can miss a retirement when one entry is reached twice

`chainsDoing` marks an entry as seen by its id, whatever moment it was reached from. If B retires its first tidying note
with its second one, repeated word for word after A closed the second, the walk reaches that note by the later moment
first and drops A's act: ONE comes back (run). Fix, if wanted: keep the earliest moment for each entry. Exotic.

### N6. A bookmark written again word for word

"Newest bookmark" is read by the entry's first moment. A writes X, then Y, then X again (the store keeps the one entry X
and arms it), and B tidies X: Y counts as the newest, and the packet has no bookmark (run). Before the unit it had none
either. Exotic.

## Round 1's findings

| | now |
|---|---|
| F1, a pointer moved past comes back | fixed: its three cases are tests, rows 21 to 25 RED; the wider step is right; see N1 for its cost |
| F2, "its own chain" across a `/clear` | fixed: test and row 20 RED |
| F3, the cut under a long label | fixed: 2775, 2820, 2966 and 2760 characters measured again, whole each time |
| F4, the size under the client's cap | corrected; I measured 10724, 10790 and 10751 with my own probe, the hand-over's figures exactly |
| F5, which of two is named; a fenced entry | fixed: rows 26 and 27 RED |
| F6, the notes | done: 3268 and 3334 measured again, the comment of `newestCheckpoint` is true against its statement |

## The ruled words, one by one

| ruled | built |
|---|---|
| another session may tidy the lane's list; nothing is refused | yes: no write path changed |
| it never takes a session's plan out of that session's packet | yes for what another session does alone; N1 for the two together |
| the chapter, then one line: id, writer, age, first line | yes, in that order; the label ahead of the id is the builder's `[I]` |
| "read it before you resume" | yes, on both forms |
| status and a fresh start as today | yes: the scenario, rows 7 to 9 |
| what the chain itself retired stays retired (C4) | yes, across a `/clear` too |
| a retirement from outside counts whatever rung resolved it (B8) | yes, now run with a real guess (N3) |
| an entry and its writer, never a session (B8) | yes: row 6, and 0 of 121 lines in real stores |
| read at read time (B7) | yes |
| like `referencedByLine`, counted in the budget (C4, B9) | yes |
| the label as the opening line has it (brief) | yes |

D1830 `[V]` now holds the ruled words alone. "Not yours" was kept, but for the handoffs' step, which D1833 owns up to.
Nothing private in the committed files (release-scan clean; I read the diff).

## Boundary inventory

- **The insert tool, status, the registry:** real, in process.
- **Claude Code firing the hooks:** payloads of the harness, written by hand; the worst-case test replays a recorded
  `/clear` (2.1.327).
- **The session guess:** a stamp set by hand in the unit's test (N3); real in my probe.
- **The model that reads the packet:** not exercised.
- **Who listed the domain of "never":** the brief, for the readers of live pointers. `newestOwn` has one caller,
  `buildClearPacket`, and that has one, the session-start hook at the source `clear`.

## Each rung's catch

- **Census on real stores (far side).** Copies of the 14 largest stores (opened read-only, SQLite's backup, deleted
  after); counts only. 387 chains, 92,311 entries. I wrote the rule a second time from D1830 and D1832, over the parsed
  rows, and compared: **774 of 774 reads agree.**

  | what | count |
  |---|---|
  | chapters / bookmarks kept with the line | 51 / 70 |
  | packets changed / the same | 106 / 281 |
  | packets over the limit, or cut | 0 (longest 2550) |
  | lines naming a session, or of another form | 0 |
  | kept in place of an older live pointer | 3 |
  | held back because the session had moved past it, or the retiring entry is gone | 0 / 0 |
  | the chain still wrote after the replacement | 2 of 121 |
  | **the entry the line names was itself retired since** | **104 of 121** |
  | retired rows with no record of a pointer | 514 of 1727, none retired after beta.1's date, as D1832 says |

- **Mutation.** The unit's 30 rows by name: 30 RED, 24 controls green. Mine: 7 on words with no row; 2 RED, 5 green (N4).
- **Execution.** N1, N3, N5, N6; two sessions in one linked worktree (kept, the line says `worktree:<name>`; main's
  supersession of that plan stays a reference), which no committed test holds; a packet with no chapter and a replaced
  bookmark, everything else at its clip: 2865, whole.
- **Not run:** a driven Claude Code session; an echo heal that moves the retiring entry after a packet was built; a
  branch whose original goes on.

Counts for the bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 2 (the builder's; N3 is one of them) / unlit 4 (N4) /
absent 1 (the client's cap, the hand-over's item 10) / mirror 0.

## Tests run

One at a time, load 14 to 82. `fork-start-outage` reached a limit of 280 s I had set and passed alone (149 s).

- Whole: `packet-own-chapter` 38, `packet-worst-case` 3, `packet-runs` 29, `developer-turn-forgery` 23, `references` 17,
  `checkpoint-kinds` 1, `checkpoint-cap` 39, `client-kinds` 34, `pointer-label` 5, `packet-client-envelope-turns` 60,
  `newest-plan-seat` 14, `fork-start-outage` 11, `background-subagent` 14, `workflow-brief-packet` 22,
  `hooks/session-start` 14, `-chain` 5, `-restart` 7, `release-notes-words` 15, `feature-guards` 20,
  `mutation-table-guard` 1.
- Shards whole: `journal-reorientation` 51, `journal-orchestration` 70, `journal-clients` 65.
- Shards by name (a packet or a `/clear` in the title): `journal-forks` 5 of 40, `journal-workflow-reading` 7 of 50,
  `journal-workflow-continuity` 11 of 106. The merged head's full suite covers the rest.
- Typecheck, lint, release-scan clean. Docket lint with the corpus: 147, the three new ones D1831 to D1833's
  `[inferred]` marks.
- A merge with today's `beta.6/scoping`, tried in memory: `features/DESIGN.md` and `features/DOCKET.md` conflict where both
  sides added lines at the end; the sources merge clean.

## For the gate: choices that are the owner's or close to it

Under "For the owner" in the hand-over, items 1 to 10. Two need more than it says:

1. **N1, not there at all.** My view: keep the rule and tell him what it costs.
2. **Item 8, the line does not say that the entry it names was itself replaced.** The hand-over speaks of two cases. In real
   stores it is 104 of 121 lines: mostly ended sessions, so what such a session is handed when it is resumed and cleared. The
   agent is asked to read an entry that is out of date, and the lane's live plan is not named. My view: the first follow-up
   of this unit, not a someday item.

The others I would let stand as the hand-over recommends them. On item 7 (a tidied decision ahead of a live chapter) I side
with the builder: the packet would open with the decision had nobody tidied it, so the tidy takes nothing away.
