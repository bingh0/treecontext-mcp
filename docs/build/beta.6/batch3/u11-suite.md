# Unit u11, suite round: two tests outside the unit's named list that u11 broke

Branch `b6/u11-suite`. Base: `beta.6/scoping` (u11 and its fix round merged). No docket row. Rules:
`docs/build/beta.6/batch2/COMMON.md`, Fixer section, with the Builder's proof rules.

The full suite on the merged u11 failed these two (the third failure, the continuity shard's doctor-on-an-old-install
scenario timing out at 120 s under load, is D1713's known class; do not touch it):

1. `tests/release-notes-words.test.ts` check 12, "the hand-back promise is fenced where it does not reach (A2-1,
   B2-2, B2-3, D1583)": it expects D1583's entry under Deferred in `features/OUT-OF-SCOPE.md`, which u11 moved to the
   roads not taken (D1765 built the fix). Read what the check guards (the release notes' words about the hand-back
   promise, and where those words live). Bring the release-note text and the check to the built state: the promise
   now reaches a briefed leg sent back and a `/clear` between its two stops (D1765). Do not weaken the check into
   nothing: it must still fail if the notes over-promise or if the fence entry comes back as deferred. Say what
   promise remains fenced, if any (see D1765 and the hand-over `docs/build/beta.6/u11-sentback-leg.md`).
2. `tests/hooks/session-start-chain.test.ts:140`, the D396 guard "nothing in src sets stopped_at on a self": its
   allowlist of statements naming `stopped_at` lacks the statements u11 added (in `src/hooks/post-tool-door.ts`,
   `src/persistence/session-registry.ts` `stoppedRegistrationAlongChain`, `src/subagent-endings.ts`) and holds two
   entries u11 changed so they no longer match. For EACH new or changed statement, read it and decide whether it
   reads `stopped_at` or sets it, and if it sets it, whether it can set it on a session's own self (its main agent).
   Update the allowlist the way the file's earlier entries were added (with their reasons), and list your verdict per
   statement in the hand-over. If any statement can set `stopped_at` on a self, that is a product bug: stop, do not
   allowlist it, and write it up as FIX FIRST in the hand-over.

Tests: those two files, `tests/feature-guards.test.ts`, typecheck, lint, release-scan. Hand-over: append a
"Suite round" section to `docs/build/beta.6/u11-sentback-leg.md`.
