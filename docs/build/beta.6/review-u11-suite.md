# Review: u11 suite round (branch `b6/u11-suite`, commit 960d828)

Reviewer: a new agent, read-only in the fixer's worktree. Brief: `docs/build/beta.6/batch3/u11-suite.md`.
Diff against `beta.6/scoping`: `CHANGELOG.md` (one Unreleased entry), `tests/release-notes-words.test.ts` (check 12),
`tests/hooks/session-start-chain.test.ts` (the D396 allowlist), and the hand-over's "Suite round" section. No `src`,
`features` or docket change. Probe edits were restored from scratch copies; `git status` is clean and HEAD is unchanged.

VERDICT: MERGEABLE WITH NOTES

## (1) Boundary inventory (reading only)

- No door changed. Both failures were in tests that read the source and the papers: the release notes against the
  docket and `OUT-OF-SCOPE.md`, and the D396 guard against the text of `src`.
- Foreign party: none is touched directly. The notes' claims rest on D1765 and on the two 2.1.335 recordings that
  u11 already bound. This round adds no stand-in and no binding.
- "Every/never" domains: the D396 guard lists every line in `src` that names `stopped_at`. The domain is the
  guard's own scan (`stoppedAtLinesIn` over `tsFilesUnder(src)`), not the fixer's list. I also listed every changed
  line that names `stopped_at` across all of u11 myself (`git diff 18fba32 beta.6/scoping -- src`). The result is
  the fixer's nine statements plus the lines u11 changed. Nothing else turned up.

## (2) The D396 statements, judged independently

I read each new or changed statement in the source.

- `src/hooks/post-tool-door.ts:146-148` (`sentBackHolding`): a SELECT, its type, and a comparison. This reads
  `stopped_at` and sets nothing.
- `src/persistence/session-registry.ts` `stoppedRegistrationAlongChain` (the SELECT, the `Raw` type, the return):
  reads only. It returns null for `SELF_AGENT_ID` (`''`, :51) before any read. It never returns the event's own
  session. It answers only for a registration that has stopped, is in no workflow, and has `ended` NULL or
  "retired by its own stop".
- `src/subagent-endings.ts` `recordReply`: the leg clause (`legAfterStop`) and the WHERE's second line are WHERE
  fragments of `UPDATE session_registry SET reply = ?, reply_at = ?`. The statement sets no `stopped_at`, and its
  first line keeps `agent_id != ''`.
- `src/subagent-endings.ts` `replyAtStopOf`: the widened SELECT and its type are reads.
- `src/subagent-endings.ts` `endAfterHandback`: the one setter reached here. The text is unchanged, but it now
  reaches more rows: `s` may come from `handbackRegistrationOf` along the `/clear` chain. Its WHERE still has
  `agent_id = ? AND agent_id != ''`. Even if `s` were a self's session, the self's row (agent id `''`) cannot match.
  `ended IS NULL` keeps a retired leg's first stop (W9). The guard's verdict classifies it as `sets-moment`, not
  `self-reachable`.

My verdict matches the fixer's: **no statement can set `stopped_at` on a self.** The allowlist reasons are accurate.
The two replaced entries (the reply UPDATE's WHERE now on its second line, and the stop's SELECT widened with
`kind, noticed_at`) carry their old reasons forward. The guard's `sneaky` and verdict pins are unchanged.

## (3) Each rung's own catch

- Census against the foreign record: not run. This round changes no behaviour, and u11's recordings are what
  D1765 is bound from.
- Mutation of the release-notes check (each probe restored afterwards):
  - M1: D1583's original Deferred entry (from `18fba32`) put back under Deferred, with the road entry kept: RED
    ("D1583's fence entry is back under Deferred").
  - M1, title missing (my first, slightly wrong probe, so the title line was not included): still RED, on
    `not.toContain('(D1583,')`.
  - M1b: the same entry with the title reworded ("hand its report back") and the citation reordered
    (`(D1360, D1363, D1583,`): **GREEN**. See N1.
  - M2a: the Unreleased entry's "still not held" sentence dropped: RED.
  - M2b: only its workflow clause dropped: RED. The check asserts the whole sentence.
  - M2c: the fence sentence kept, plus an added sentence "Now any subagent or leg that Claude Code sends back,
    however it ended and in a workflow's run too, has its report as its one summary.": **GREEN**. See N2.
  - M2d: "Every subagent that Claude Code sends back now has its report as summary." added: RED.
- Mutation of the D396 guard: I did not run a new mutant. The guard's own pins already do this: the `sneaky`
  concatenated setter, and the self-reachable verdicts for unit 5's withdrawn UPDATE and for an INSERT. The red is
  the suite log of the merge, at base.
- Executing: `tests/release-notes-words.test.ts` 15/15, `tests/hooks/session-start-chain.test.ts` 5/5,
  `tests/feature-guards.test.ts` 20/20, `npm run typecheck` held (ratchet 0), `npm run lint` clean,
  `npm run release-scan` clean (1330 files). I ran these one at a time, in the foreground.

## (4) Counts

No new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0. Check 12 now pins
two source strings of `recordReply`. This is mirror-like, but the hand-over discloses it and it matches check 1's
`takeCall(` pin. The behaviour is held in `tests/leg-pointer-states.test.ts`. I accept it.

## Other checks

- The notes against D1765, word for word: the Unreleased entry says what D1765's resp says. That covers the hold
  until the next stop, the one summary in its lane, the first row kept as history, D1362's equal text, the leg
  ending once at its first stop, the pointer line naming no row, and the `/clear` chain for a leg and for a plain
  subagent. Its remaining fence matches the code. `recordReply`'s leg clause requires `ended = 'retired'`, `kind =
  'subagent'`, `noticed_at IS NULL` and no workflow. A settled, cut or phantom leg, or one in or waiting on a
  workflow run, is therefore not held. The beta.5 section is unchanged, which is right.
- What remains fenced, as the hand-over says: a hand-back after a stop for a leg that was ended by something other
  than its own stop, and for a subagent in or waiting on a workflow run.
- Owner's decisions: none were taken. The fixer marked the wording of the remaining fence "For the owner" with a
  recommendation. I agree with keeping it.
- Scope: the fixer touched only what the brief names. The continuity-shard timeout was left alone.
- Privacy: release-scan is clean. I saw no private identifiers in the diff.

## Findings

**N1 (note, cheap): the Deferred guard checks only the old wording.**
`tests/release-notes-words.test.ts:182-183` asserts that Deferred does not contain the phrase
`sent back to hand back its report` or the string `(D1583,`. Reproduction: M1b above. A Deferred entry for the same
deferral with a reworded title and D1583 not cited first passes. Fix: assert
`expect(mdSection(oos, 'Deferred')).not.toMatch(/\bD1583\b/)`. Deferred has no other mention of D1583 today: in
`features/OUT-OF-SCOPE.md` it appears only at :1405 (Roads not taken) and :2109 (History).

**N2 (note): the over-promise guard catches only one phrasing.**
`tests/release-notes-words.test.ts:201` rejects only `every … subagent … sent back`. Reproduction: M2c above. An added
sentence promising the hold for "any subagent or leg … however it ended and in a workflow's run too" passes, as long
as the fence sentence stays. A word check cannot catch every over-promise, but a broader negative would cover the
obvious ones. Fix: also reject `/\b(any|all|whatever|however it ended)\b[^.]*\bsen[dt]s? back\b/i` and
`/sent back[^.]*in a workflow's run too/i` across the Unreleased section, or require that the entry's text not
mention a workflow run outside the fence sentence.

Neither note blocks the merge. Both checks fail on the brief's two named regressions: the fence entry coming back
under its old words, and the notes dropping the remaining fence or saying "every subagent sent back".
