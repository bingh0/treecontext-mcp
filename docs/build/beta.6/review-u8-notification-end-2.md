# Review, round 2: u8-notification-end (branch `b6/u8-notification-end`, HEAD bcbf9bd)

Reviewer: workflow subagent, round 2. Read: COMMON.md, the brief, the hand-over (with its "Fix round"), review round 1,
the u8 section of `gate-batch2-run-a.md`, and the whole diff against `beta.6/scoping` (c9845c8, which is also the
merge base: the branch is rebased). I also read the Claude Code 2.1.333 binary's notification builders again, around
the Monitor call and the artifact-room calls. Worktree left clean, HEAD unchanged; my one probe lived in the
scratchpad and is deleted.

VERDICT: MERGEABLE WITH NOTES

All six of the gate's "fix first" items are fixed, and each fix is checked below. Round 1's N7 and the vacuous loop
were left with a reason, and both reasons hold. The reader is unchanged since round 1 (`isClientEnvelope`,
`notificationEnd`), and it is what C1 rules. Three new notes. None blocks a merge. One of them (R2-N2) is a
pre-existing gap that the binary shows. It is for the owner, not for this unit.

## Earlier findings: fixed or rightly rejected

| Item | State | Checked how |
|---|---|---|
| Gate 1 / N1: Monitor stand-in shape | fixed | `tests/journal/standins.ts:1228-1229`: `watchHead` writes only the task id and the summary. Checked against the binary: `ca({taskId:t?pn(t):void 0,summary:\`${eWt}${pn(e)}"\`,body:V(...)})`. The agent shapes have no `<task-type>`. This is now stated as unchecked per caller, which is honest. See R2-N2 for the conditional task id. |
| Gate 2 / N2: "recorded" for a hand-edited result | fixed | `features/journal-reorientation.feature:265` says "its raw result edited to quote". The step comment says that the head and tail are recorded and that the result is written. |
| Gate 3 / N4: test title and trailing-space pin | fixed, one stale comment left | The title says "however many newlines follow". `${note} ` and `${note}\r\n` are pinned false, and the pin is marked as the builder's choice. The R2 comment at `:380` is still stale (R2-N1). |
| Gate 4 / N5: fx19 [13] | fixed | Restored as a fallback to the first `\n</agent-message>`, returning the index after the tag. I ran it: RED. |
| Gate 5 / N3: count in D1754's comment | fixed | "435 checked" is kept as the coordinator's count, and "325 prompts, 102 notifications and 16 reports" is added as this build's own. |
| Gate 6 / N6: commits | fixed | 3 commits in the repository's style. Each ends `Co-Authored-By: Claude <noreply@anthropic.com>`, the line COMMON.md gives. Rebased on c9845c8. The docket rows are in number order: D1748, D1749, D1754, D1755, D1763. |
| N7: tag-list grouping | rejected, rightly | No behaviour reads the grouping. It is a naming nit. |
| Vacuous "a tag no recording shows" loop | kept, rightly | It is a harmless guard. The count stays vacuous 1. |

## 1. Boundary inventory (reading only)

The table in round 1 still holds. Since then, one input has changed provenance: the log watch's two built shapes are
now cited from the binary and checked against it (task id and summary only). The rest of the stand-in's agent
shapes are cited from the notes' string search, with the builder's wording for the free text (`<note>` text, the
push sentence). Those are said in the stand-in's comment and in the hand-over. The "every recorded prompt" domain is
still enumerated by the test itself over `tests/fixtures/claude-code-hooks/*`.

## 2. Each rung's own catch

**Census against the foreign record: ran, against the 2.1.333 binary (installed on this machine; not a path for the
repo).**
- Monitor: `taskId: t ? pn(t) : void 0`. The log watch's notification carries a task id only when the caller passes
  a watch id. The stand-in comment says "a log watch's call passes only a task id and a summary". That holds for the
  watched case, but the task id is conditional (R2-N2).
- Other `ca` callers with no task id: the artifact-room lifecycle `ca({taskType: pV, summary, body: "\n<event>..."})`.
  There are also two hand-built heads, `MAd()` and `vns()`, that open `<task-notification>\n<task-type>...</task-type>\n`
  with no task id.
- The task-stopped call `ca({taskId, toolUseId, status: "stopped", summary})` has no body. It has a task id, and it is
  not in the catalogue (R2-N2).

**Mutation: ran.** With `scripts/mutation-check.mjs --all`, one at a time, by name, I ran four rows. fx19 [13] (the
restored form), "D1754: ... what follows it is hidden (R2)", "D1754: a closing line followed by text ends a
notification", and "D1755: ... a built shape is read as the developer's" (re-run because the stand-in changed): 4 RED,
0 survivors, 13 s. Not run: the other D1754/D1755 rows. The source under them is unchanged since round 1, where they
were RED.

**Executing the built thing: ran.** A tsx probe against the worktree's `src/`:

| Shape | Read |
|---|---|
| a log watch's event, task id and summary only (the fixed stand-in shape) | client |
| that event, then `\nwhy?` | developer |
| two such events joined; one after the other | client |
| a Monitor event with no `<task-id>` (watch id absent) | **developer** (R2-N2) |
| an artifact-room lifecycle notification (`<task-type>` and summary, no task id) | **developer** (R2-N2) |
| an event, then `why\n</task-notification>` joined to its closing tag | client: hidden only by typing a closing line (the ruled cost, as in round 1) |

**Tests run, one at a time, in the foreground:**

| Check | Result |
|---|---|
| `tests/client-tag-catalogue.test.ts` with `tests/developer-turn-forgery.test.ts` | 31 passed |
| `tests/packet-client-envelope-turns.test.ts` | 38 passed (82 s) |
| `journal-reorientation` shard, the five `@D1754` scenarios by name | 5 passed |
| `tests/feature-guards.test.ts` | 20 passed |
| `npm run typecheck` | held |
| `npm run lint` | clean |
| `npm run release-scan` | clean |
| docketry lint | 137 findings, and 137 on the base `beta.6/scoping` |

The docketry diff, base against head, shows no new finding. D1754 appears only in the visionary-tagged list.
The boundary count is down by one, because D1669 now resolves through its structural amendment.

## 3. Counts of the new bindings

hollow 0 / half-lit 0 / vacuous 1 / narrowed 0 / unlit 0 / absent 0 / mirror 0.

- vacuous: as in round 1, `client-tag-catalogue.test.ts` "a tag no recording shows". By construction, it cannot fail.
- narrowed: was 1 (the 2.1.327 scenario said "recorded"). Now 0: the scenario says "edited".
- The gate's "mis-cited stand-in" (one outline example and two catalogue shapes): now 0, because the log-watch shapes
  match the binary.

## 4. Findings (all notes)

**R2-N1. A stale comment in the R2 test.** `tests/packet-client-envelope-turns.test.ts:380`: "the same after a raw
result of 2.1.327, and after a notification with a trailing space". The assertion under it is
`${note}\nI typed this </task-notification>`, and there is no trailing space in it. The trailing-space pin is in the
"however many newlines follow" test. This was the second half of round 1's N4. Fix: change it to "... and after his
own line that ends in the closing tag".

**R2-N2 (pre-existing, for the owner; not this unit's to build). The client builds task notifications with no task
id, and they read as the developer's.**
- What reads that way: `readTaskNotificationOf` (unchanged) needs a `<task-id>`. 2.1.333 builds notifications
  without one in these cases:
  - a Monitor event whose caller passes no watch id (`taskId: t ? pn(t) : void 0`);
  - the artifact-room lifecycle notice (`ca({taskType: pV, summary, body})`);
  - the `<task-type>`-only heads `MAd()` (artifact-room-view) and `vns()` (queued-remote-notifications).
  My probe reads the first two shapes as the developer's turns.
- Why it does not hide anything: these turns are visible. D1570's tie says that when the reader is wrong, it is
  wrong in this direction.
- What D1755 misses: D1755's intent is "a new Claude Code tag fails a test; it does not quietly become a turn you
  typed". No fixture holds these shapes, and the catalogue's built shapes all carry a task id, so the catalogue does
  not catch them. The task-stopped call (`ca({taskId, toolUseId, status: "stopped", summary})`, no body) is not in
  the built shapes either.
- Recommendation: a small follow-up unit. Add these shapes to `builtTaskNotifications` with their builder names, and
  rule whether a notification head with a `<task-type>` or a `Monitor event:` summary, but no task id, is the client's.
- For this branch: one comment fix is cheap. In `tests/journal/standins.ts:1213`, write "passes a task id (when it
  has a watch id) and a summary".

**R2-N3. A stale count in the hand-over.** `docs/build/beta.6/u8-notification-end.md:178-179` (the fix round) says
"docketry lint 133 findings (base 133)". After the rebase on c9845c8, the count is 137 on the base and 137 on the
head. The claim that the build adds no new finding holds, but the numbers in the hand-over are from before the
rebase. Fix: write 137/137, or "no new finding over the base".

## 5. Other checks

- **Owner's choices.** No new decision since round 1. The open items in the hand-over's "For the owner" are the same
  as the gate's questions 3 and 4: the `\r\n` and trailing-space reading, and D1754 as `structural` cited alone.
  Both are still marked and not decided. R2-N2 adds one question.
- **Brief and ruled rows.** Unchanged from round 1, and they match C1 and C3. Since round 1, D1754's `#` comment has
  only had the count added.
- **Private text.** Nothing in the diff. The stand-in paths (`/tmp/probe/...`, `/probe/work/...`) are invented.
  `release-scan` is clean.
- **Outside the brief.** Only `features/DESIGN.md` and `tests/mutants/fx19-packet.json`, as in round 1. Both are
  forced by the change.
- **Merge.** The branch is rebased on the current `beta.6/scoping`, and the docket conflict the gate saw is resolved
  in the branch.
