# Review, round 1: u8-notification-end (branch `b6/u8-notification-end`, HEAD 69e51b1)

Reviewer: workflow subagent, round 1. Read: COMMON.md, the brief, the hand-over, recs-turns Part 1 items 1 and 4 and
Part 2 A, B, C1, C3, D, E, F, design-turns (the binary section), design-turns-attack F8, the whole diff against
`beta.6/scoping`. Worktree left clean, HEAD unchanged (one probe mutant applied to `src/hooks/user-prompt-submit.ts`
and restored by copy; `git status` clean after).

VERDICT: MERGEABLE WITH NOTES

The scan is what C1 rules, word for word: pieces left to right, a report ends at `\n</agent-message>` (D1663), a
notification at the first `\n</task-notification>` followed by `\n` or the prompt's end, each piece read whole, only
whitespace between. No reach, no bound. D1570's tie holds in every probe below: no shape I could build hides typed
text, short of typing a whole envelope (the ruled, stated cost). No finding blocks a merge. Seven notes, each cheap.

## 1. Boundary inventory (reading only)

| Door | Foreign party | Stand-in inputs and provenance | Who enumerated the "every/never" |
|---|---|---|---|
| `UserPromptSubmit` prompt text -> `isClientEnvelope` (`src/hooks/user-prompt-submit.ts:171-192`, `notificationEnd` :202-211) | Claude Code's prompt builders (`ca` wrapper, agent body, Monitor `V`), 2.1.327 to 2.1.333 | Recorded: `2.1.332/headless-remark-reply.ndjson` (workflow notification), `2.1.327/agent-tool-background-return.ndjson` (raw result). Recorded then hand-edited: the R1/R2 cases and the 2.1.327 scenario (result text replaced). Cited: `builtTaskNotifications` (`tests/journal/standins.ts:1202-1235`), from the notes' string search of the 2.1.333 binary. Hand-written: the forgery strings. | "every recorded prompt": the fixture directory `tests/fixtures/claude-code-hooks/*` (325 prompts), enumerated by the test itself. "never hides typed text": D1570, enumerated by the R2a-R2d shapes of design-turns. |
| `readTaskNotificationOf` (unchanged, `src/workflow-runs.ts:245`) | the same | as above | reads the head only; needs a `<task-id>` before the first of `HEAD_ENDS` |
| The catalogue's tag table (`tests/client-tag-catalogue.test.ts:44-79`) | the 2.1.333 binary's tag lists | Cited from recs-turns F8 / design-turns, not re-read by the builder | the notes' string search; the table is labelled a reference |

## 2. Each rung's own catch

**Census against the foreign record: ran.** The 2.1.333 binary is on this machine (`~/.local/share/claude/versions/2.1.333`,
not a path for the repo). I read the `ca` wrapper and the Monitor call in it:

- `ca({taskId, toolUseId, taskType, outputFile, status, summary, summaryLead, body, trailing})` writes each field that
  is set, then `\n${p}` (a section the client builds from the text), the body, `\n</task-notification>`, then
  `trailing` with `<task-notification` escaped. Every `trailing` I found starts with `\n`, so the new rule ends the
  notification there and the trailing text reads as the developer's (F10 of the notes: visible, not hidden; the same
  as before this build). The claim that `ca` always writes `\n</task-notification>` holds.
- The Monitor event is `ca({taskId, summary, body: V(...)})`: no tool-use-id, no output-file, no status. The client's
  own Monitor regex (`^<task-notification>\n<task-id>[^<]+</task-id>\n<summary>Monitor event: "`) agrees. See N1.
- The agent body (`</note>${...}${...}${...}${...}`) and `<inPlace>`, `<event>${s}</event>${o}` are as the stand-in's
  comment says.
- The recorded census: `tests/client-tag-catalogue.test.ts` run, 13 passed; every recorded `task-notification` and
  `agent-message` prompt reads as the client's, exceptions list empty.

**Mutation: ran.** Five rows of `tests/mutants/fx21-turns.json` by name, `--all` (no cache): R2 reach, closing line
followed by text, end of prompt, head read removed, D1755 usage-line rule against the built shapes: 5 RED, 0
survivors, 19 s. One probe mutant of my own (the deleted fx19 [13] re-aimed, see N5): RED against "an envelope closed
by the other envelope's tag". Not run: the other D1754/D1755 rows (the builder reports them RED; not re-run to keep load
down).

**Executing the built thing: ran.** A tsx probe against the worktree's `src/` (scratchpad, deleted):

| Shape | Read |
|---|---|
| notification, then `\nwhy?` / `\nwhy </task-notification>` / `\nwhy\n</task-notification>` | developer (R2) |
| `why?\n` then notification; a typed `<task-notification>why?\n</task-notification>` before a real one | developer |
| notification + agent-message, either order; report quoting a column-zero notification close | client |
| result quoting `\n</task-notification>\ny` (R1b) | developer (ruled cost) |
| notification + a whole typed notification with a task id | client (ruled cost: a whole typed envelope) |
| notification, then `look\n</task-notification>` glued to the closing tag with no newline | client: the typed text hides, but only by typing a closing line; same class as the ruled cost |
| notification + trailing space, or + `\r\n` | developer (the builder's marked choice; visible) |
| `\r\n</task-notification>` as the closing line | client (the `\n` before the tag is still found) |
| 200,000 `\n</task-notification>X` lines | 4 ms |
| 50,000 notifications joined | client, 210 ms |

Tests run, one at a time, foreground: `tests/packet-client-envelope-turns.test.ts` 38 passed (75 s);
`tests/client-tag-catalogue.test.ts` 13 passed; `tests/developer-turn-forgery.test.ts` 18 passed;
`tests/feature-guards.test.ts` 20 passed; `journal-reorientation` shard, the five D1754 scenarios by name, 5 passed;
`npm run typecheck` held; `npm run lint` clean; docketry lint 133 findings (base 133), D1754 and D1755 appear only in
the visionary-tagged info line; `npm run release-scan` clean; no home path, host or account name in the diff.

## 3. Counts of the new bindings

hollow 0 / half-lit 0 / vacuous 1 / narrowed 1 / unlit 0 / absent 0 / mirror 0.

- vacuous: `client-tag-catalogue.test.ts:131-142` ("a tag no recording shows ... never read as the client's"):
  `isClientEnvelope` accepts only two openings by construction, so `<tag>\ntext\n</tag>` cannot read as the client's
  for any tag. Harmless as a guard; it proves nothing about the table. The label assertions below it carry the value.
- narrowed: the 2.1.327 scenario (N2).

## 4. Findings (all notes)

**N1. The cited Monitor shape is not as 2.1.333 builds it.** `tests/journal/standins.ts:1232-1233`. The stand-in's
`head()` writes tool-use-id, output-file and status for the log watch's event; the binary's call is
`ca({taskId, summary, body})`. The agent shapes also leave out `<task-type>` (`ca` writes it when a builder passes
`taskType`). The hand-over says "no binary here"; the binary is installed on this machine. Reading is unchanged today
(only `<task-id>` is required), so the stand-in still passes, but its provenance is "cited" and the shape is not the
cited one: a later reader that keys on the head's fields would be tested against a shape the client never sends.
Repro: grep the binary for `summary:\`${eWt}` and compare with `head()`. Fix: give `head()` optional fields and build
the Monitor shape with task-id and summary only; correct the comment.

**N2. The 2.1.327 scenario says "recorded" for a hand-edited result.** `features/journal-reorientation.feature:264-265`,
steps `journal-reorientation.steps.ts` (the `2\.1\.327 notification whose raw result quotes` step). The step replaces
`<result>gamma</result>` with hand-written text. The notes' sentence has the same wording, but the binding proves a
recorded head and tail around a written result. Fix: "a recorded Claude Code 2.1.327 notification, its raw result
edited to quote ...", or say so in the step's comment.

**N3. D1754's comment repeats a count the hand-over found wrong.** `features/DOCKET.md` (D1754 `#` line): "no recorded
prompt reads differently (435 checked)". The hand-over says the Claude Code fixtures hold 325 prompts. Fix: keep the
coordinator's words as quoted, and add the builder's own count ("this build's catalogue: 325 Claude Code prompts,
102 notifications, 16 reports, all read as before").

**N4. A test title and a comment say more than the code does.**
`tests/packet-client-envelope-turns.test.ts` ("a closing tag at the end of the prompt ends a notification, however
many whitespace characters follow"): only newlines follow; a trailing space makes the prompt the developer's (my
probe). The comment in the R2a-R2d case ("and after a notification with a trailing space") has no assertion with a
trailing space. Fix: "however many newlines follow", and add one assertion that `${note} ` and `${note}\r\n` read as the
developer's, marked as the builder's choice pending the owner's word, so widening it later is a visible change.

**N5. fx19 [13] was deleted as equivalent; a non-equivalent form exists.** `tests/mutants/fx19-packet.json` (old row
[13]). Mutating `notificationEnd` to fall back to the first `\n</agent-message>` when no closing line is found goes RED
against `-t "closed by the other envelope"` (probe run). Fix: restore the row in that form:
find `  }\n  return -1\n}` in `notificationEnd`, replace with a fallback to `prompt.indexOf('\n' + AGENT_MESSAGE_CLOSE, start)`.

**N6. Commit messages.** 11 of the 13 commits (`step: earned absence`, `perf mutant costs more`, ...) are not in the
repository's style and carry no `Co-Authored-By` line (COMMON.md, Builder). Fix: squash the branch into its two
named commits at merge, or reword.

**N7. The reference constant's grouping differs from the notes it cites.**
`tests/client-tag-catalogue.test.ts:72-73`: `metaTags` holds `channel` and `voice-call-talk`; the notes say `channel` is
its own pattern (`IZ`) and do not place `voice-call-talk` in `Cns`; `tick` sits in `Cns` per the attack but appears
only in `harnessEnvelopeTags`. No behaviour depends on the grouping. Fix: name the field `otherTagsNamed` or split as
the notes do.

## 5. Other checks

- **Owner's choices.** The `\n`-only end (no `\r`, no trailing space) is the brief's literal rule, marked in code,
  docket comment and "For the owner"; correct handling. D1754's kind is `structural` where D1669 and D1671 are
  `boundary`; the builder did this to keep the docket lint at its base count (a scenario may not cite a boundary row).
  It is docket grammar, not behaviour, and it is stated in the hand-over; the owner may want to see it.
- **Brief and ruled rows.** C1 and C3 are built as written. The labels match C3. `cross-session-message` and
  `teammate-message` stay "unknown"; no peer-message kind. The 20,000-pair and 50,000-notification cases are kept.
  The scenarios cite `@D1754` only (not the notes' `@D1669 @D1570`), for the lint reason above.
- **Outside the brief.** `features/DESIGN.md` (needed: the lint's `not-in-design` for a structural row) and
  `tests/mutants/fx19-packet.json` (rows aimed at removed code). Both are forced by the change.
- **Private text.** None found in the diff; release-scan clean.
- **The notes' claims.** The builder's list is right. Add: "`ca` always writes `\n</task-notification>`" holds; the
  Monitor event's head is task-id and summary only (N1).
