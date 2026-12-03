# Review, round 2 (the fix round): u12-peer-messages (D1767)

Branch `b6/u12-peer-messages`. The round is fb44822..2b51a3d, two commits: the fix, then the hand-over's "Fix round"
section. I was a fresh agent, working read-only in the builder's worktree. I ran one hand mutant, then restored the
file with `git checkout`. At the end `git status` is clean and HEAD has not moved.

VERDICT: MERGEABLE

The gate asked for three fixes: N1, N2 and N4. All three are fixed as the gate asked. The round changed nothing else,
and it found nothing new.

## The three notes

**N1 (the charter contradicts itself): fixed.**
- D1767's `touches` now ends `D1619 D1662 D1571`.
- The comment adds two things:
  - D1662's anchor now reads "the nearest preceding developer turn of `D1661` or message another session sent"
    (`turnOpenerSql`), and "a hit that is one has no anchor" holds for both.
  - D1571 stays as it is until the owner rules.
- The `resp` is unchanged, so the `[V]` text still claims none of the builder's choices as ruled.
- I checked the "holds for both" claim in src/flat-store.ts. The hit's `turnOpener` flag comes from `isTurnOpener`
  (:3672), the anchor query reads `turnOpenerSql` (:3742), and a hit that is a turn opener gets no anchor
  (:3789).

**N2 (the runs-path term had no test): fixed.**
- The new case is in tests/packet-client-envelope-turns.test.ts. It is sized from a measured packet, not a guessed
  length:
  1. It builds the packet without runs and checks that the group is listed whole and the packet is under the budget.
  2. It adds one never-cut line, sized so that the packet with the group whole passes `PACKET_BUDGET_CHARS` by 50.
     It also adds a stand-in `runs` placement.
  3. It asserts four things: the group gave way to its exact one line, the never-cut line is present, the five turns
     are whole, and the packet is within `PACKET_BUDGET_CHARS`.
- The new row in tests/mutants/fx21-turns.json deletes exactly the term the review named. Its `find` text occurs
  once, since the runner accepted the row.
- **Ran by me:**
  `node scripts/mutation-check.mjs --all "D1767: the group's give-way forgets the runs path's lines that never give way"`
  gave control GREEN (1.2 s) and mutant **RED** (1.2 s): 1 RED, 0 survivors, 0 unclear.

**N4 (a message with leading whitespace showed no sender): fixed.**
- `peerMessageLines` now calls `peerMessageShownOf(m.content.trimStart())` (src/checkpoints.ts:609). The comment
  cites D1570.
- The new test expects the exact line `  - from "recay": "run the import check" (20 characters)`.
- **Ran by me** (a hand mutant, meant to fail): I removed the `trimStart()` and the test failed (1 failed). I
  restored the file with `git checkout`.
- The gate did not ask for a table row, and the builder added none. That is fine.

## The checks

| Check | Result |
|---|---|
| The new N2 mutant row | RED, with the control GREEN |
| Hand mutant for N4 (`trimStart` removed) | the new test fails |
| tests/packet-client-envelope-turns.test.ts, tests/feature-guards.test.ts | 78 passed (67 s) |
| `docketry lint features/DOCKET.md --corpus features` | 134 findings, the same as the base. None names D1767, D1662 or D1571 |
| `npm run release-scan` | 1336 tracked files clean |
| Private content in the round's diff | none. The only path is the recordings' `uds:/tmp/cc-socks/1.sock` stand-in |
| Worktree after review | clean |

Typecheck and oxlint: the fixer reports them as held and clean. I did not rerun them. The round's only source change is
one `.trimStart()`, and vitest's type check reported no errors on the test file.

## Notes (none blocking)

- The hand-over's "Fix round" section matches the diff, item for item.
- The binding counts are unchanged: hollow 0, half-lit 0, vacuous 0, narrowed 1, unlit 0, absent 0, mirror 0. The two
  new cases are unit tests.
- Open for the owner, unchanged by this round: N3, and the gate's five owner questions. The first question, the
  give-way itself, should reach him before the release.
