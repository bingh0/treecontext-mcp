# Unit u8-notification-end: a task notification ends at its closing line; the client's tags as a test (ruled 2026-12-02)

Branch `b6/u8-notification-end`. Docket range D1754 to D1757. Base: `beta.6/scoping`.

The owner ruled 2026-12-02, by structured question, for the recommendations of recs-turns (the coordinator's notes):
Part 1 items 1 and 4, and Part 2 sections C1, C3, B, D (the D1669/D1570 scenarios of `journal-reorientation.feature`
ONLY; not the peer-message scenario, which waits on recordings), E rows T1 and T2, F unit TU3. Read those sections;
they are the spec. In short:

- C1: cut a prompt into pieces left to right. An `<agent-message from="...">` piece ends at `\n</agent-message>` at
  column zero (D1663, unchanged). A `<task-notification>` piece ends at the first `\n</task-notification>` followed
  by `\n` or the end of the prompt. Each piece must parse whole (`readTaskNotificationOf` or `agentMessageFromOf`);
  only whitespace between pieces; anything else makes the prompt the developer's. Replaces `envelopesWhole` and
  `notificationBoundOf` in `src/hooks/user-prompt-submit.ts` with one forward scan, no reach logic. The case at
  `tests/packet-client-envelope-turns.test.ts` near lines 361-371 flips; add R2a-R2d, R1a, R1b and the
  whole-notification quote cases the note names; keep the 20,000-pair and 50,000-notification performance cases;
  re-aim `tests/mutants/fx21-turns.json` at the new scan.
- C3: a new `tests/client-tag-catalogue.test.ts` with the three assertions of C3 (every recorded `UserPromptSubmit`
  prompt's leading tag is in the table; every "client's, read" prompt is read as the client's or is on a named list
  of exceptions with reasons; shapes built from the client's builders, each citing the binary version and builder
  constants, read as the client's). Labels as C3 lists. The binary's tag lists are a committed constant with the
  version they were read from: a reference, not a version pin. `cross-session-message` and `teammate-message` stay
  "unknown"; no peer-message kind in this unit.
- Docket: T1 (amends D1669) and T2 (new, structural), both `[V]` citing the ruling of 2026-12-02.

This parser is adversarial (D1669 took five review rounds): think about forgery by a developer who types tags.
D1570's rule (typed text mixed with an envelope is the developer's) must hold.

Tests: `tests/packet-client-envelope-turns.test.ts`, `tests/client-tag-catalogue.test.ts`,
`tests/developer-turn-forgery.test.ts`, the target rows of `tests/mutants/fx21-turns.json`, the
`journal-reorientation` scenarios you add (by name), `tests/feature-guards.test.ts`.

Hand-over: `docs/build/beta.6/u8-notification-end.md`.
