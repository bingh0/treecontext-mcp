# Review of u25-packet-chapter, round 1

Branch `b6/u25-packet-chapter` at 0ee3b4b, against `beta.6/scoping` (merge base 08f8077). My probes were untracked test
files and temporary mutations of `src/checkpoints.ts` and `src/references.ts`, all undone. `git status` is clean and
HEAD has not moved.

VERDICT: FIX FIRST

The ruled core is built and works: the packet after a `/clear` keeps a chapter or a bookmark another session retired,
the line names the right entry, status and a fresh start are unchanged, and all 19 mutant rows are RED. Two things
stop the merge. A pointer the session has itself moved past comes back into its packet (F1), which the changelog says
cannot happen. And no test holds the ruled "what the session's own chain retired stays retired" across a `/clear`
(F2). Both are small. F3 and F4 are cheap and should go in the same round.

## Findings, worst first

### F1. A bookmark or plan the session has replaced itself comes back (important, new with this unit)

`src/checkpoints.ts:336-368`. `newestOwn` asks only who retired the row it looks at. It does not ask whether the chain
has since written, and closed, a newer one in its place.

Reproduced through the insert tool, two sessions A and B in the main checkout:

- **Bookmark.** A writes bookmark ONE. B retires it with a note. A writes bookmark TWO, then a chapter that supersedes
  TWO. A clears. The packet opens with the chapter, then shows bookmark ONE with "Read it before you resume".
  Control: with B's tidy left out, TWO retires ONE (D166, D241) and ONE never comes back. Before this unit it did not
  come back either. So here the other session's tidying makes A's packet worse, the reverse of the ruling.
- **Chapter.** A writes plan ONE. B retires it with plan B. A reads plan B as the line asks, writes plan TWO that
  supersedes plan B, and later closes TWO with a note. A clears. The packet opens with plan ONE, and the record line
  calls it "the plan to resume". Before this unit it said that no chapter summary or bookmark exists.
- **The same with no plan TWO.** A reads plan B, finishes the work and closes plan B with a note. Every later packet of
  A still opens with plan ONE, until A writes a newer chapter or thinks to supersede ONE by id.

`CHANGELOG.md`: "A plan the session itself replaced or closed does not come back." D1832's `sib` line says the same.
Neither is true in these cases, and neither the docket nor "For the owner" mentions them.

How often: in copies of 14 real stores, none of the 139 kept pointers is a case of this. But only 2 of the 139 belong
to a chain that was still working after the replacement, which is the situation the unit is for. Closing a bookmark
with a chapter is common there (126 of 825 bookmarks a chain retired itself).

Fix, tried as a prototype (my failing probes pass, the unit's 22 tests still pass):

- a bookmark is kept only if it is the chain's newest bookmark, live or retired;
- a pointer whose replacing entry the chain itself retired since counts as retired by the chain.

Add a test for each of the cases, a mutant row for each condition, and a clause in D1832.

What the fix leaves: A writes plan TWO without naming ONE or B's entry, and closes TWO. ONE comes back. It would have
come back live if nobody had tidied it, so the tidy changes nothing. It is on the gate's list below.

### F2. The ruled "its own chain" is not held across a `/clear` (binding, vacuous)

I changed the rule so that only the row's own session counts as its chain, and any other session of the `/clear` chain
counts as outside. `tests/packet-own-chapter.test.ts` stayed green (22 of 22), and so did the scenario. The test "the
chain's own later supersession" passes for another reason: the newer chapter is live, and a newer live one always wins.

The code is right: my probe (chapter by `a`, closed by a plain note of `a2`, packet of `a3`, `a2`, `a`) shows no
chapter. But it is the ordinary way a plan is closed, and nothing would catch its loss. Add that test and a mutant row.

### F3. With a labelled pointer the packet is still cut, which D1833 says cannot happen

`src/checkpoints.ts:946-949`. D1833: each line gives way "so that the line that a record authorises nothing new and
the way to leave a chapter summary are never cut for them". The measured 2983 has 16 characters to spare and is taken
with the shortest label, "Chapter summary". The same packet with other kind words on the retired chapter:

| kind of the retired pointer | result |
|---|---|
| none, or `chapter` | 2983, whole |
| `decision` | 2993, whole |
| `consolidated-ruling` (19 characters) | cut inside the line on how to leave a chapter summary |
| 32 characters | cut in the same line, earlier |

The record line survived in all of them. Without the two lines the longest ASCII label gives about 2830, so the cut is
this unit's. Fix: a shorter form at the limit (the two id forms are 94 characters each), or let the handoffs' lines
give way next. Then measure with the longest label, or correct D1833 and the hand-over's table.

### F4. "147 characters are left" under the client's cap is wrong (mostly older than this unit)

`tests/packet-worst-case.test.ts` calls its packet the worst, but it holds no developer turn after the bookmark and no
handoff. I added twelve turns, a referrer of each pointer and three handoff files, through the same recorded `/clear`:

| case | the test today | with turns and handoffs |
|---|---|---|
| chapter summary | 9233 | 10698 |
| longest label | 9299 | 10764 |
| longest label, both replaced | 9853 | 10842 (and cut at the budget) |

The client's cap is 10000. The first two rows do not touch this unit's code, so the overrun was there before it; this
unit adds 78. It takes every never-giving-way line at its longest at once, so it is remote. For this unit: correct the
hand-over's sentence and table, because a later unit is told to trust them. The overrun itself is a later unit's.

### F5. Smaller holes in the bindings (mutations that stayed green)

- **Which of two outside retirements is named.** The first in place of the last stays green. D1830 rules "the entry
  which replaced it". One test: B retires A's chapter twice, the second is named. (The code is right.)
- **A fenced entry is never the session's own** (D1832's last clause). Removing the clause from `newestOwn` stays
  green. One test, or say in the hand-over that it is not bound.

### F6. Notes

- With an open run and two handoffs both lines give way and the packet is still 3268 characters. With live pointers it
  would be about 3080, so it passed 3000 before the unit too. D1833 and the hand-over do not say so.
- `newestCheckpoint`'s comment ("the newest is never missed") is false, as the hand-over says. It was left as it is.

## The ruled words, one by one

| ruled | built |
|---|---|
| another session may tidy the lane's list; nothing is refused | yes: no write path changed, the insert's reply is unchanged |
| the packet keeps the session's own chapter | yes, and see F1 for one it should not keep |
| one line naming what replaced it: id, writer, age, first line | yes, in that order, with a label ahead of the id (the builder's, `[I]`) |
| "read it before you resume" | yes, on the whole line and on the id form |
| status and a fresh start show the newer one, as today | yes: the scenario, rows 7 to 9; the fresh start is byte for byte the same in 14 real stores |
| the chain's own later supersession stays retired (C4) | yes in the code; not bound across a `/clear` (F2); not followed one step on (F1) |
| a retirement from outside counts whatever rung resolved it (B8) | yes; the guessed session is a stamp set on a stored row (the builder says so) |
| the line names the entry and its writer, never a session (B8) | yes: row 6; none of 139 lines in real stores holds a session id |
| read at read time, nothing written (B7) | yes |
| built like `referencedByLine`, counted in the budget (C4, B9) | yes, but for F3 |
| the label as the opening line has it (brief) | yes |

"Not yours" was kept: `PACKET_RECORD_LINE`, the fresh start, status, columns, migration and retention are untouched.
Nothing private in the committed files (release-scan clean; I read the diff).

## Boundary inventory

- **The insert tool, status and the registry.** Real, in process. Sessions are placed by `registerSelf` in the unit
  tests and by the real SessionStart hook in the scenario.
- **Claude Code firing the hooks.** The scenario's and the last unit test's payloads are the harness's, written by
  hand. The worst-case test replays a recorded `/clear` (2.1.327).
- **The model that reads the packet.** Not exercised. Nobody has watched an agent follow "Read it before you resume".
- **The `/clear` link.** The real hook, from the pid beacon, which the step rewrites.
- **Who listed the domain of "never":** the readers of live pointers, by the brief. I searched `src/`: `newestOwn` has
  one caller, `buildClearPacket`, and that has one, the session-start hook at the source `clear`.

## Each rung's catch

- **Census on real stores (far side).** Copies of the 14 largest stores, opened read-only and copied by SQLite's
  backup; counts only. 401 session chains, about 90,700 entries, before and after the unit:

  | what | count |
  |---|---|
  | packets byte for byte the same | 280 |
  | packets changed | 121 |
  | a chapter where there was none | 56 |
  | a bookmark where there was none | 74 |
  | a newer retired pointer in place of a live one | 9 |
  | chains whose session had stopped before the replacement | 137 of 139 |
  | lines naming a session id | 0 |
  | packets over the limit | 0 (longest 2550) |
  | retired rows with no record that they were pointers, so never kept | 514 of 1718 |

  The two reads cost 0.8 s where the old one cost 0.5 s, over all 401 chains. No packet lost a live pointer without a
  newer one of its own in its place.
- **Mutation.** The unit's rows by name: 19 RED, 13 controls green. My own: 10 on ruled words with no row; 4 RED
  (order, the ask on the id form, `status: active`, the second line at the limit), 6 green. Of the 6, two change
  nothing (a session key is never null in the store; the statement only narrows what the loop judges), one was
  replaced by its stronger form, which is F2, and two are F5. The sixth is that stronger form itself.
- **Execution.** The reproductions of F1, F3 and F4.
- **Not run:** a driven Claude Code session; the echo heal moving a retiring entry after the packet was built; a
  forked session whose branch retired the original's chapter (read only: its chain does not hold the branch, so the
  original keeps its chapter with the line).

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 1 (F2) / narrowed 3 (the builder's two, and "every line at
its clip" with the shortest label) / unlit 2 (F5) / absent 2 (F1; the packet with turns and handoffs, F4) / mirror 0.

## Tests run

One at a time on a loaded machine (load 25 to 75), but for one stretch: a list of files passed its limit, went on in
the background and overlapped two shards. In it `session-start-outage` and `search-aside` hit a 170 s limit. Alone
they passed (27 in 368 s; 45 in 288 s of tests, after one more limit of 300 s).

- Passed whole: `packet-own-chapter` 22, `packet-worst-case` 3, `packet-runs` 29, `developer-turn-forgery` 23,
  `references` 17, `checkpoint-kinds` 1, `checkpoint-cap` 39, `client-kinds` 34, `pointer-label` 5,
  `packet-client-envelope-turns` 60, `session-registry` 55, `session-ends` 74, `field-check` 69, `background-subagent` 14,
  `fork-start-outage` 11, `workflow-brief-packet` 22, `run-by-pass` 24, `release-notes-words` 15, `feature-guards` 20,
  `mutation-table-guard` 1, `hooks/session-start` 14, `-chain` 5, `-restart` 7, `-resume-after-upgrade` 9,
  `hooks/degraded` 4, `server/instructions-drift` 20.
- Shards whole: `journal-reorientation` 51, `journal-orchestration` 70, `journal-clients` 65.
- Shards by name: `journal-forks` 2 of 40, `journal-workflow-reading` 7 of 50, `journal-workflow-continuity` 11 of 106,
  the scenarios that name a `/clear` or a packet. The merged head's full suite covers the rest.
- Typecheck, lint and release-scan clean. Docket lint with the corpus: 147, the three new ones D1831 to D1833's
  `[inferred]` marks.

## For the gate: choices that are the owner's or close to it

The hand-over puts five to him (the bookmark request, a deleted replacement, a plan closed twice, the label, what gives
way at the limit). These are not put to him there:

1. **A tidied decision hides the session's live chapter.** A has a live chapter and a newer "decision" pointer. B tidies
   the decision. A's packet now opens with the decision and its line, and A's live chapter is not in the packet at all.
   Before this unit it opened with the chapter. C4's wording gives this and D1832 states it, but only in "choices a
   reviewer is likely to question". In real stores a newer retired pointer takes a live one's place in 9 of 401
   chains, but never this way round: 2 are a chapter over a chapter, 5 a chapter over another kind, 2 another kind
   over another kind. My view: a live chapter should not give way to a retired pointer of another kind.
2. **An older plan after a newer one is closed without a link** (what F1's fix leaves). My view: keep it, it is what
   the packet would show had nobody tidied.
3. **The line does not say when the replacing entry was itself retired since.** The agent is sent to read an entry that
   may be dead, with a newer live plan elsewhere. This is in a code comment and a test, not in D1831. Both real cases
   of a session still at work were like this.
4. **The bookmark is inside the `[V]` row D1830.** The owner's item speaks of a chapter and a plan; the bookmark comes
   from the note's C4 and the brief. Probably what he meant, but he was not asked in those words.
5. **Pointers retired by an older build carry no record of having been one, and are never kept.** D1832 says so in
   general words. A developer who upgrades and resumes an old session gets no chapter and no reason.
